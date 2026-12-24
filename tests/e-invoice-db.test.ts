// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// E-Rechnungen an Karten und im Kassenbuch (Migration 0142): Upload über Status-Link und intern,
// Downloads, ZIP, Papierkorb, eigenständige Kassenbuchkopien und Hinweise auf doppelte Rechnungen.
// Nur gegen eine isolierte, migrierte Testdatenbank mit temporärem Upload-Verzeichnis.
import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { and, eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { env } from "../lib/env";
import { restoreBoardAttachment } from "../lib/attachment-trash";
import { purgeTrashEntry } from "../lib/trash";
import { defaultCashbookConfig, type CashbookPayment } from "../lib/cashbook-types";
import { cashbookCandidates } from "../lib/cashbook/projection";
import { saveCashbookDraft } from "../lib/cashbook/service";
import { verifyCashbookFiles } from "../lib/cashbook/source-files";
import { generateCashbookPdf } from "../lib/cashbook/files";
import { cardInvoiceDuplicates, cashbookInvoiceDuplicates } from "../lib/e-invoice/duplicates";
import { EInvoiceError } from "../lib/e-invoice/upload";
import { getVisibleFieldKeys } from "../lib/board-fields";
import { cardFileAuditView } from "../lib/file-audit";
import { getApplicationStatusByToken } from "../lib/public-status";
import { assertPublicUploadAllowed, storePublicAttachment } from "../lib/public-workflow";
import { invoiceXml, zugferdPdf } from "./helpers/e-invoice";
import { budgetTitleFixture } from "./helpers/budget-title-fixtures";
after(() => pool.end());

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const stored = (path: string) => join(env.UPLOAD_DIR, path);
const exists = (path: string) => access(stored(path)).then(() => true, () => false);
const xmlFile = (xml: string, name = "Rechnung Büromarkt.xml") => new File([xml], name, { type: "text/xml" });
const pdfFile = (bytes: Buffer, name: string) => new File([new Uint8Array(bytes)], name, { type: "application/pdf" });
const form = (file: File) => { const data = new FormData(); data.set("file", file); return data; };
const context = globalThis as unknown as { __invoiceUser?: s.User };

/** Bundles actions/routes with a stubbed session (pattern of the other DB tests). */
async function load(entryPoint: string, output: string) {
  const outfile = join(output, `${randomUUID()}.cjs`);
  await build({ entryPoints: [entryPoint], outfile, platform: "node", format: "cjs", bundle: true, packages: "external", plugins: [{ name: "test-context", setup(builder) {
    builder.onResolve({ filter: /^@\/lib\/auth$/ }, () => ({ path: "auth", namespace: "test" }));
    builder.onResolve({ filter: /^next\/(navigation|cache|headers)$/ }, ({ path }) => ({ path, namespace: "test" }));
    builder.onLoad({ filter: /.*/, namespace: "test" }, ({ path }) => ({ loader: "js", contents: path === "auth" ? "export async function requireUser(){return globalThis.__invoiceUser;} export const getCurrentUser=requireUser,requireAdmin=requireUser;"
      : path === "next/headers" ? "export async function headers(){return new Headers();} export async function cookies(){return {get(){return undefined;}};}"
      : 'export function notFound(){throw Error("not-found")} export function redirect(){throw Error("redirect")} export function revalidatePath(){}' }));
  } }] });
  const require = createRequire(import.meta.url), Module = require("node:module"), loaded = new Module(outfile, module);
  loaded.filename = outfile; loaded.paths = module.paths; loaded._compile(await readFile(outfile, "utf8"), outfile);
  return loaded.exports;
}

test("e-invoices: one receipt entry with readable PDF and untouched original, from upload to cashbook and recycle bin", { timeout: 240_000 }, async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  assert.match(env.UPLOAD_DIR, /^\/(private\/)?tmp\/orlina-cashbook-test-/);
  await mkdir(env.UPLOAD_DIR, { recursive: true });
  const output = await mkdtemp(join(tmpdir(), "orlina-e-invoice-"));
  try {
    const people = await db.insert(s.users).values(["owner", "writer", "reader", "foreign"].map((name) => ({ username: `invoice-${name}-${randomUUID()}` }))).returning();
    const [owner, writer, reader, foreign] = people;
    const [board, hiddenBoard] = await db.insert(s.boards).values([{ name: "Rechnungen", ownerId: owner.id, isApplicationBoard: true }, { name: "Fremd", ownerId: foreign.id, isApplicationBoard: true }]).returning();
    await db.insert(s.boardAccess).values([{ boardId: board.id, userId: writer.id, accessLevel: "write" }, { boardId: board.id, userId: reader.id, accessLevel: "read" }]);
    await db.insert(s.boardCardFields).values(["finance_request", "other_pdfs", "number"].flatMap((fieldKey) => [board, hiddenBoard].map(({ id }) => ({ boardId: id, fieldKey, visible: true }))));
    const [accepted, hiddenStatus] = await db.insert(s.boardStatuses).values([{ boardId: board.id, name: "Angenommen", isReceiptTrigger: true }, { boardId: hiddenBoard.id, name: "Offen", isReceiptTrigger: true }]).returning();
    const [target, hiddenTarget] = await db.insert(s.boardStatuses).values([{ boardId: board.id, name: "Quittungen erhalten" }, { boardId: hiddenBoard.id, name: "Erhalten" }]).returning();
    await db.update(s.boards).set({ receiptToStatusId: target.id }).where(eq(s.boards.id, board.id));
    await db.update(s.boards).set({ receiptToStatusId: hiddenTarget.id }).where(eq(s.boards.id, hiddenBoard.id));
    const [card, hiddenCard] = await db.insert(s.cards).values([
      { boardId: board.id, statusId: accepted.id, publicStatusId: accepted.id, title: "Papier", applicant: "Test", token: randomUUID(), number: "A03" },
      { boardId: hiddenBoard.id, statusId: hiddenStatus.id, title: "Geheimer Antrag", applicant: "Test", token: randomUUID(), number: "X99" },
    ]).returning();
    const rows = () => db.select().from(s.attachments).where(eq(s.attachments.cardId, card.id)).orderBy(s.attachments.id);
    const row = async (id: number) => (await rows()).find((file) => file.id === id);

    // --- Status-Link ---------------------------------------------------------------------------
    const xml = invoiceXml();
    const message = await storePublicAttachment(card.id, "receipt", xmlFile(xml));
    assert.match(message, /^A03_Q1/);
    const [first] = await rows();
    assert.equal((await rows()).length, 1, "invoice and original are one receipt");
    assert.deepEqual([first.filename, first.mime, first.uploadPurpose, first.uploadedBy], ["A03_Q1.pdf", "application/pdf", "receipt", null]);
    assert.equal((await PDFDocument.load(await readFile(stored(first.path)))).getPageCount() >= 1, true);
    assert.equal(await readFile(stored(first.originalPath!), "utf8"), xml, "original stays byte-identical");
    assert.equal(first.originalSha256, sha(Buffer.from(xml)));
    assert.equal(first.originalSize, Buffer.byteLength(xml));
    assert.deepEqual([first.invoice?.number, first.invoice?.dueCents, first.invoice?.embedded], ["RE-2027-001", 11900, false]);
    const audit = (await pool.query("select details from file_audit_log where file_table='attachments' and file_id=$1", [first.id])).rows;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].details.originalInvoice.sha256, first.originalSha256);
    assert.ok(JSON.stringify(await cardFileAuditView(card.id, await getVisibleFieldKeys(board.id))).includes(first.originalSha256!), "the file protocol names the original's checksum");

    // Unlesbare Dateien hinterlassen weder Anhang noch Datei.
    for (const bad of [xmlFile("<Rechnung>1</Rechnung>"), xmlFile(xml.slice(0, 700)), xmlFile("")]) await assert.rejects(storePublicAttachment(card.id, "receipt", bad), EInvoiceError);
    assert.equal((await rows()).length, 1);

    // Gekürzte Texte mit halbierten Zeichen würde PostgreSQL ablehnen; die Rechnung muss trotzdem ankommen.
    await storePublicAttachment(hiddenCard.id, "receipt", xmlFile(invoiceXml({ number: "RE-EMOJI", seller: `${"a".repeat(199)}😀` })));
    // Nicht freigeschaltete Bereiche werden schon vor dem Aufbereiten der Datei abgewiesen.
    await assertPublicUploadAllowed(card.id, "receipt");
    await assert.rejects(assertPublicUploadAllowed(card.id, "resubmission"), /nicht freigeschaltet/);
    await assert.rejects(assertPublicUploadAllowed(-1, "receipt"), /nicht gefunden/);

    // Dieselbe Rechnung noch einmal: angenommen, aber mit Hinweis (nur auf den eigenen Antrag).
    await storePublicAttachment(hiddenCard.id, "receipt", xmlFile(xml));
    const second = await storePublicAttachment(card.id, "receipt", xmlFile(xml));
    assert.match(second, /A03_Q2.*Dieselbe Rechnung liegt an diesem Antrag bereits vor \(A03_Q1\.pdf\)/);
    assert.doesNotMatch(second, /X99|Geheim/);

    // Öffentliche Sicht: nur Kennzeichen, keine Rechnungsdaten.
    const status = await getApplicationStatusByToken(card.token), publicText = JSON.stringify(status);
    assert.ok(publicText.includes('"hasOriginal":true'));
    for (const secret of ["RE-2027-001", "DE89370400440532013000", first.originalPath!, first.path]) assert.equal(publicText.includes(secret), false, secret);
    const publicRoute = await load("app/api/status/[token]/attachment/[id]/route.ts", output);
    const publicGet = (id: number, token = card.token, query = "?original=1") => publicRoute.GET(new Request(`http://localhost/x${query}`), { params: Promise.resolve({ token, id: String(id) }) }) as Promise<Response>;
    const download = await publicGet(first.id);
    assert.equal(download.status, 200);
    assert.equal(await download.text(), xml);
    assert.match(download.headers.get("content-disposition")!, /^attachment.*A03_Q1\.xml/);
    assert.equal(download.headers.get("x-content-type-options"), "nosniff");
    assert.match((await publicGet(first.id, card.token, "")).headers.get("content-type")!, /application\/pdf/);
    assert.equal((await publicGet(first.id, hiddenCard.token)).status, 404, "a foreign token opens nothing");

    // --- Intern --------------------------------------------------------------------------------
    const lockActions = await load("app/intern/card/[id]/lock-actions.ts", output);
    context.__invoiceUser = reader;
    assert.ok((await lockActions.uploadReceiptAction(card.id, {}, form(xmlFile(invoiceXml({ number: "R-3" })))).catch(() => ({ error: "x" }))).error, "readers cannot upload");
    context.__invoiceUser = writer;
    assert.match((await lockActions.uploadReceiptAction(card.id, {}, form(xmlFile("<html/>")))).error, /keine E-Rechnung/);
    assert.equal((await lockActions.uploadReceiptAction(card.id, {}, form(xmlFile(invoiceXml({ number: "R-3" }))))).error, undefined);
    const hybrid = await zugferdPdf(xml), hybridResult = await lockActions.uploadReceiptAction(card.id, {}, form(pdfFile(hybrid, "Händler.pdf")));
    assert.equal(hybridResult.error, undefined);
    const plainPdf = await PDFDocument.create();
    plainPdf.addPage();
    assert.equal((await lockActions.uploadReceiptAction(card.id, {}, form(pdfFile(Buffer.from(await plainPdf.save()), "Kassenbon.pdf")))).error, undefined);
    const [, , third, zugferd, bon] = await rows();
    assert.equal((await readFile(stored(zugferd.path))).equals(hybrid), true, "the dealer's PDF is not rewritten");
    assert.deepEqual([zugferd.originalPath, zugferd.invoice?.embedded, zugferd.invoice?.number], [null, true, "RE-2027-001"]);
    assert.deepEqual([bon.invoice, bon.invoiceKey, bon.originalPath], [null, null, null]);
    await assert.rejects(pool.query("update attachments set original_size=null where id=$1", [third.id]), /attachments_original_complete/);

    const route = await load("app/api/attachment/[id]/route.ts", output);
    const get = (id: number) => route.GET(new Request("http://localhost/x?original=1"), { params: Promise.resolve({ id: String(id) }) }) as Promise<Response>;
    context.__invoiceUser = reader;
    assert.equal(await (await get(first.id)).text(), xml);
    assert.equal((await get(bon.id)).status, 404);
    context.__invoiceUser = foreign;
    assert.notEqual((await get(first.id)).status, 200);
    context.__invoiceUser = writer;
    const zip = await load("app/api/card/[id]/zip/route.ts", output);
    const names = Buffer.from(await (await zip.GET(new Request("http://localhost/x"), { params: Promise.resolve({ id: String(card.id) }) }) as Response).arrayBuffer()).toString("latin1");
    for (const name of ["A03_Q1.pdf", "A03_Q1.xml", "A03_Q2.xml", "A03_Q4.pdf"]) assert.ok(names.includes(name), name);
    assert.equal(names.includes("A03_Q4.xml"), false);

    // Hinweise nennen nur Karten, die die Person öffnen darf.
    const hints = await cardInvoiceDuplicates(writer, card.id, await rows());
    assert.deepEqual(hints.get(first.id)?.map((entry) => entry.label), ["A03_Q2.pdf", "A03_Q4.pdf"]);
    assert.equal(hints.has(third.id), false);
    await db.insert(s.boardAccess).values({ boardId: hiddenBoard.id, userId: writer.id, accessLevel: "read" });
    assert.ok((await cardInvoiceDuplicates(writer, card.id, await rows())).get(first.id)?.some((entry) => entry.href === `/intern/card/${hiddenCard.id}`));

    // Der PDF-Editor darf eine E-Rechnung nicht ersetzen.
    const pdfActions = await load("app/intern/card/[id]/pdf-actions.ts", output);
    const replaced = await pdfActions.savePdfEditsAction({ attachmentId: first.id, mode: "replace" });
    assert.equal(replaced.ok, false);
    assert.match(replaced.error, /E-Rechnung/);

    // --- Papierkorb: beide Dateien gehören zusammen ----------------------------------------------
    const actions = await load("app/intern/card/[id]/actions.ts", output), trash = async (id: number) => (await pool.query("select * from trash_entries where kind='attachment' and entity_id=$1 and state='trashed'", [id])).rows[0];
    await actions.deleteAttachmentAction(card.id, third.id);
    assert.equal(await row(third.id), undefined);
    assert.equal(await exists(third.originalPath!), true);
    await restoreBoardAttachment(writer, board.id, (await trash(third.id)).id, "WIEDERHERSTELLEN");
    assert.deepEqual(await row(third.id), third);
    await actions.deleteAttachmentAction(card.id, third.id);
    await purgeTrashEntry(writer, (await trash(third.id)).id, "ENDGÜLTIG", new Date(), board.id);
    assert.deepEqual([await exists(third.path), await exists(third.originalPath!)], [false, false]);
    assert.equal(await exists(first.originalPath!), true);

    // --- Kassenbuch -----------------------------------------------------------------------------
    const [account] = await db.insert(s.accounts).values({ name: `Rechnungskonto ${randomUUID()}`, iban: "DE89370400440532013000" }).returning();
    const [book] = await db.insert(s.cashbooks).values({ name: "Rechnungsbuch", year: 2027, ownerId: writer.id, config: { ...defaultCashbookConfig, speakerId: writer.id, sourceBoardIds: [board.id] } }).returning();
    const catalog = await budgetTitleFixture(owner.id, ["1200"], [account.id], [book.id]);
    const request = Buffer.from(await plainPdf.save());
    await writeFile(stored(`invoice-request-${card.id}.pdf`), request);
    await db.insert(s.attachments).values({ cardId: card.id, kind: "finance_request", filename: "Antrag.pdf", path: `invoice-request-${card.id}.pdf`, mime: "application/pdf", size: request.length });
    await db.insert(s.cardBudgetPlans).values({ cardId: card.id, allocations: [{ amount: 20000, budgetTitle: "1200", accountId: account.id }] });
    await db.update(s.boardStatuses).set({ isLockColumn: true }).where(eq(s.boardStatuses.id, accepted.id));
    await db.update(s.cards).set({ lockedAt: new Date(), lockedBy: owner.id }).where(eq(s.cards.id, card.id));
    const candidate = (await cashbookCandidates(writer, book)).find((entry) => entry.id === card.id);
    assert.equal(candidate?.receipts.find((file) => file.id === first.id)?.invoice?.number, "RE-2027-001");
    assert.equal(JSON.stringify(candidate).includes("/receipts/"), false);
    const payment: CashbookPayment = { cardId: card.id, business: false, number: "", receiptIds: [first.id], amount: 11900, budgetTitle: "1200", holder: "Büromarkt Beispiel GmbH", iban: "DE89370400440532013000", bank: "Testbank", purpose: "RE-2027-001", place: "", date: "" };
    const entryRow = async (id: number) => (await db.select().from(s.cashbookEntries).where(eq(s.cashbookEntries.id, id)))[0];
    const id = await saveCashbookDraft(writer, book.id, null, 0, payment, "speaker");
    let entry = await entryRow(id);
    const receipt = entry.files.find((file) => file.kind === "receipt")!, original = entry.files.find((file) => file.kind === "invoice_original")!;
    assert.deepEqual([original.originalOf, original.filename, original.mime, original.sha256, receipt.invoice?.dueCents], [receipt.id, "A03_Q1.xml", "application/xml", first.originalSha256, 11900]);
    assert.match(original.path, new RegExp(`^cashbooks/${book.id}/receipts/`));
    // Kopien sind unabhängig von der Karte.
    const kept = await readFile(stored(first.originalPath!));
    await unlink(stored(first.originalPath!));
    await verifyCashbookFiles(entry.files);
    await writeFile(stored(first.originalPath!), kept);
    const fileRoute = await load("app/api/cashbook/[id]/file/route.ts", output);
    const cashbookFile = (fileId: string) => fileRoute.GET(new Request(`http://localhost/x?file=${encodeURIComponent(fileId)}`), { params: Promise.resolve({ id: String(id) }) }) as Promise<Response>;
    const originalDownload = await cashbookFile(original.id);
    assert.equal(await originalDownload.text(), xml);
    assert.match(originalDownload.headers.get("content-disposition")!, /^attachment/);
    context.__invoiceUser = reader;
    assert.notEqual((await cashbookFile(original.id).catch(() => ({ status: 404 }))).status, 200, "board readers have no cashbook access");
    context.__invoiceUser = writer;
    await generateCashbookPdf(writer, id, entry.revision, { place: "Köthen", date: "2027-01-20" });
    assert.equal((await entryRow(id)).files.some((file) => file.kind === "invoice_original" && !file.obsolete), true);
    // Andere Quittung gewählt: Rechnung und Original gelten gemeinsam als früherer Stand.
    entry = await entryRow(id);
    await saveCashbookDraft(writer, book.id, id, entry.revision, { ...payment, receiptIds: [bon.id] }, "speaker");
    assert.deepEqual((await entryRow(id)).files.filter((file) => ["receipt", "invoice_original"].includes(file.kind)).map((file) => [file.filename, !!file.obsolete]).sort(), [["A03_Q1.pdf", true], ["A03_Q1.xml", true], ["A03_Q5.pdf", false]]);

    // Geschäftsbedarf und doppelte Rechnung innerhalb des Kassenbuchs.
    const cashbookActions = await load("app/intern/kassenbuch/actions.ts", output);
    const business = await saveCashbookDraft(writer, book.id, null, 0, { ...payment, cardId: null, business: true, receiptIds: [] }, "speaker");
    assert.equal((await cashbookActions.uploadBusinessReceiptAction(business, (await entryRow(business)).revision, {}, form(xmlFile(xml)))).error, undefined);
    assert.match((await cashbookActions.uploadBusinessReceiptAction(business, (await entryRow(business)).revision, {}, form(xmlFile("kaputt")))).error, /./);
    entry = await entryRow(business);
    assert.deepEqual(entry.files.map((file) => file.kind), ["receipt", "invoice_original"]);
    const again = await saveCashbookDraft(writer, book.id, null, 0, { ...payment, cardId: null, business: true, receiptIds: [] }, "speaker");
    await cashbookActions.uploadBusinessReceiptAction(again, (await entryRow(again)).revision, {}, form(pdfFile(hybrid, "Noch einmal.pdf")));
    assert.deepEqual([...(await cashbookInvoiceDuplicates(entry)).values()].flat().map((hint) => hint.href), [`/intern/kassenbuch/vorgang/${again}`]);
    await cashbookActions.removeBusinessReceiptAction(business, entry.revision, entry.files[0].id);
    assert.deepEqual((await entryRow(business)).files.map((file) => !!file.obsolete), [true, true], "removing a receipt also retires its original");
    assert.equal((await cashbookInvoiceDuplicates(await entryRow(again))).size, 0);

    // Einnahme mit E-Rechnung als Beleg.
    await db.insert(s.financePlanItems).values({ financeBoardId: catalog, kind: "income", haushaltstitel: "100", title: "Einnahmen" });
    const income = new FormData(), outgoing = invoiceXml({ number: "AUS-1" });
    for (const [key, value] of Object.entries({ amount: "119,00", budgetTitle: "100", holder: "Fachschaft", purpose: "", bookingDate: "2027-01-20", confirmation: "BESTÄTIGEN" })) income.set(key, value);
    income.append("files", xmlFile(outgoing, "Ausgangsrechnung.xml"));
    assert.equal((await cashbookActions.postIncomeAction(book.id, {}, income)).error, undefined);
    const [posted] = await db.select().from(s.cashbookEntries).where(and(eq(s.cashbookEntries.cashbookId, book.id), eq(s.cashbookEntries.kind, "income")));
    assert.deepEqual(posted.files.map((file) => [file.kind, file.filename]), [["receipt", "Einnahmebeleg1_Ausgangsrechnung.pdf"], ["invoice_original", "Einnahmebeleg1_Ausgangsrechnung.xml"]]);
    assert.equal(await readFile(stored(posted.files[1].path), "utf8"), outgoing);
    assert.equal((await db.select().from(s.attachments).where(and(eq(s.attachments.cardId, card.id), eq(s.attachments.kind, "other")))).length, 4);
  } finally { await rm(output, { recursive: true, force: true }); }
});
