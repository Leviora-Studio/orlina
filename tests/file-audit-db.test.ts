// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { env } from "../lib/env";
import { restoreBoardAttachment } from "../lib/attachment-trash";
import { moveToTrash, purgeTrashEntry, sweepTrash } from "../lib/trash";
import { storeApiAttachment } from "../lib/api-card-extras";
import { insertPublicAttachment } from "../lib/public-workflow";
import { addInventoryAttachment, deleteInventoryAttachment } from "../lib/inventory-attachments";
import { cardFileAuditView, deletedCardsFileAuditView, deletedItemsFileAuditView, inventoryFileAuditView, logFileEvent, userActor } from "../lib/file-audit";
import { deleteLoan, getLoanById, listLoans } from "../lib/inventory-loans";
import { deleteInventoryItem } from "../lib/inventory-items";
import { loadBudgetSnapshot } from "../lib/card-budget-db";
import { ensureCardChangeTrigger } from "../lib/realtime";
import { projectFileAudit } from "../lib/file-audit-display";
import { callMcpTool } from "../lib/mcp-tools";
import { generateApiToken } from "../lib/api-token";
import { GET as getCard } from "../app/api/v1/cards/[id]/route";
import { GET as listCards } from "../app/api/v1/boards/[id]/cards/route";
after(() => pool.end());

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
async function pdf(label: string) {
  const doc = await PDFDocument.create(); doc.addPage().drawText(label);
  return Buffer.from(await doc.save());
}
const pdfFile = (name: string, bytes: Buffer) => new File([new Uint8Array(bytes)], name, { type: "application/pdf" });
const form = (entries: Record<string, string | File>) => { const data = new FormData(); for (const [key, value] of Object.entries(entries)) data.set(key, value); return data; };

/** Bundles a server-action module with a stubbed session (pattern of the other DB tests). */
async function loadActions(entryPoint: string, output: string) {
  const outfile = join(output, `${randomUUID()}.cjs`);
  await build({ entryPoints: [entryPoint], outfile, platform: "node", format: "cjs", bundle: true, packages: "external", plugins: [{ name: "test-context", setup(builder) {
    builder.onResolve({ filter: /^@\/lib\/auth$/ }, () => ({ path: "auth", namespace: "test" }));
    builder.onResolve({ filter: /^next\/(navigation|cache)$/ }, ({ path }) => ({ path, namespace: "test" }));
    builder.onResolve({ filter: /^next\/headers$/ }, () => ({ path: "headers", namespace: "test" }));
    builder.onLoad({ filter: /.*/, namespace: "test" }, ({ path }) => ({ contents: path === "auth" ? "export async function requireUser(){return globalThis.__fileAuditUser;}" : path === "headers" ? "export async function headers(){return new Headers();} export async function cookies(){return {get(){return undefined;}};}" : 'export function notFound(){throw Error("not-found")} export function redirect(){throw Error("redirect")} export function revalidatePath(){}', loader: "js" }));
  } }] });
  const require = createRequire(import.meta.url), Module = require("node:module"), loaded = new Module(outfile, module);
  loaded.filename = outfile; loaded.paths = module.paths; loaded._compile(await readFile(outfile, "utf8"), outfile);
  return loaded.exports;
}

test("public status tokens never reach internal pages, loan lists, REST or MCP card responses", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  for (const page of ["app/intern/card/[id]/page.tsx", "app/intern/inventar/loan/[loanId]/page.tsx", "app/intern/inventar/item/[itemId]/page.tsx", "components/inventory/ItemDetail.tsx"]) {
    const source = await readFile(page, "utf8");
    assert.doesNotMatch(source, /publicBaseUrl|statusLink|\/status\/\$\{|\/inventar\/status\/|\bcard\.token\b|\bloan\.token\b|token: null/, page);
  }

  const [owner] = await db.insert(s.users).values({ username: `token-leak-${randomUUID()}` }).returning();
  const [inventory] = await db.insert(s.inventoryBoards).values({ name: "Token leak inventory", ownerId: owner.id }).returning();
  const [item] = await db.insert(s.inventoryItems).values({ boardId: inventory.id, name: "Beamer" }).returning();
  const loanToken = `loan-${randomUUID()}`;
  const [tokenLoan] = await db.insert(s.inventoryLoans).values({ itemId: item.id, status: "requested", token: loanToken, borrower: "Synthetic" }).returning();
  await db.insert(s.inventoryLoanItems).values({ loanId: tokenLoan.id, itemId: item.id, quantity: 1 });
  const loans = await listLoans(item.id);
  assert.equal(loans.length, 1); assert.equal("token" in loans[0], false); assert.equal(JSON.stringify(loans).includes(loanToken), false);
  const singleLoan = await getLoanById(tokenLoan.id);
  assert.ok(singleLoan); assert.equal("token" in singleLoan, false); assert.equal(JSON.stringify(singleLoan).includes(loanToken), false);

  const [board] = await db.insert(s.boards).values({ name: "Token leak board", ownerId: owner.id }).returning();
  const [status] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Open" }).returning();
  const cardToken = `card-${randomUUID()}`;
  const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: status.id, title: "Token card", applicant: "", token: cardToken }).returning();
  await db.insert(s.boardCardFields).values({ boardId: board.id, fieldKey: "assignee", visible: true });
  await db.insert(s.cardAssignees).values({ cardId: card.id, userId: owner.id });
  const snapshot = await loadBudgetSnapshot(card.id);
  assert.equal("token" in snapshot.card, false); assert.equal(JSON.stringify(snapshot).includes(cardToken), false);
  // Realtime notifications carry ids only, never the public token.
  await ensureCardChangeTrigger();
  const listener = await pool.connect();
  const payloads: string[] = [];
  try {
    listener.on("notification", (message) => { if (message.channel === "card_change" && message.payload) payloads.push(message.payload); });
    await listener.query("LISTEN card_change");
    await db.update(s.cards).set({ updatedAt: new Date() }).where(eq(s.cards.id, card.id));
    for (let i = 0; i < 40 && !payloads.some((payload) => JSON.parse(payload).cardId === card.id); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    await listener.query("UNLISTEN card_change");
  } finally { listener.removeAllListeners("notification"); listener.release(); }
  assert.ok(payloads.some((payload) => JSON.parse(payload).cardId === card.id));
  assert.equal(payloads.join("").includes(cardToken), false);
  const api = generateApiToken(); await db.insert(s.apiTokens).values({ userId: owner.id, name: "token-leak", tokenHash: api.hash, prefix: api.prefix, scope: "read" });
  const headers = { authorization: `Bearer ${api.token}` };
  const single = await (await getCard(new Request(`http://localhost/api/v1/cards/${card.id}`, { headers }), { params: Promise.resolve({ id: String(card.id) }) })).text();
  const list = await (await listCards(new Request(`http://localhost/api/v1/boards/${board.id}/cards`, { headers }), { params: Promise.resolve({ id: String(board.id) }) })).text();
  assert.match(single, /Token card/); assert.match(list, /Token card/);
  for (const body of [single, list]) { assert.equal(body.includes(cardToken), false); assert.doesNotMatch(body, /"token"|\/status\//); }
  const grant = { user: owner, scope: "read" as const, boardIds: null, accessTokenHash: "test", accessTokenExpiresAt: new Date(Date.now() + 60_000) };
  for (const [tool, args] of [["get_card", { id: card.id }], ["search_cards", { q: "Token card" }], ["list_board_cards", { id: board.id }], ["list_my_cards", {}]] as const) {
    const mcp = await callMcpTool(grant, tool, args);
    assert.equal(mcp.isError, false, tool); assert.match(JSON.stringify(mcp), /Token card/, tool);
    assert.equal(JSON.stringify(mcp).includes(cardToken), false, tool);
  }
});

test("file audit log: every file action writes exactly one immutable row in the same transaction", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  assert.match(env.UPLOAD_DIR, /^\/(private\/)?tmp\/orlina-cashbook-test-/);
  await mkdir(env.UPLOAD_DIR, { recursive: true });
  const output = await mkdtemp(join(tmpdir(), "orlina-file-audit-"));
  try {
    const people = await db.insert(s.users).values(["owner", "writer", "reader"].map((role) => ({ username: `file-audit-${role}-${randomUUID()}`, name: `Audit ${role}` }))).returning();
    const [owner, writer, reader] = people;
    const [admin] = await db.insert(s.users).values({ username: `file-audit-admin-${randomUUID()}`, name: "Audit admin", role: "admin" }).returning();
    const [board] = await db.insert(s.boards).values({ name: "File audit", ownerId: owner.id, isApplicationBoard: true }).returning();
    await db.insert(s.boardAccess).values([{ boardId: board.id, userId: writer.id, accessLevel: "write" }, { boardId: board.id, userId: reader.id, accessLevel: "read" }]);
    await db.insert(s.boardCardFields).values(["other_pdfs", "finance_request", "student_card", "number"].map((fieldKey) => ({ boardId: board.id, fieldKey, visible: true })));
    const [status] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Open" }).returning();
    const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: status.id, title: "Audited card", applicant: "Synthetic", number: "A-7", token: randomUUID() }).returning();
    const actions = await loadActions("app/intern/card/[id]/actions.ts", output);
    const organize = await loadActions("app/intern/card/[id]/attachment-actions.ts", output);
    const pdfActions = await loadActions("app/intern/card/[id]/pdf-actions.ts", output);
    const lockActions = await loadActions("app/intern/card/[id]/lock-actions.ts", output);
    const context = globalThis as unknown as { __fileAuditUser?: s.User };
    context.__fileAuditUser = writer;
    let seen = 0;
    /** Asserts exactly one new log row since the last call and returns it. */
    const next = async () => {
      const rows = (await pool.query("select * from file_audit_log where card_ref=$1 order by id", [card.id])).rows;
      assert.equal(rows.length, seen + 1, `expected exactly one new audit row, got ${rows.length - seen}`);
      seen = rows.length;
      return rows.at(-1);
    };
    const attachment = async (id: number) => (await db.select().from(s.attachments).where(eq(s.attachments.id, id)))[0];
    const diskSha = async (path: string) => sha(await readFile(join(env.UPLOAD_DIR, path)));
    const activityDetail = async () => (await pool.query("select detail from card_activity where card_id=$1 order by id desc limit 1", [card.id])).rows[0].detail as string;

    // 1. Web upload of a slot
    const first = await pdf("Erster Antrag");
    assert.deepEqual(await actions.uploadAttachmentAction(card.id, "finance_request", {}, form({ file: pdfFile("Antrag.pdf", first) })), { success: "Datei hochgeladen." });
    const upload = await next();
    assert.equal(upload.action, "upload"); assert.equal(upload.actor_kind, "user"); assert.equal(upload.actor_user_id, writer.id); assert.equal(upload.actor_name, "Audit writer");
    assert.equal(upload.kind, "finance_request"); assert.equal(Number(upload.size), first.length); assert.equal(upload.mime, "application/pdf"); assert.equal(upload.sha256, sha(first));
    assert.equal(upload.board_id, board.id); assert.equal(upload.details.source, "web");
    assert.match(await activityDetail(), /Datei hinzugefügt: .*Antrag\.pdf \(Finanzantrag, /);
    const firstId = upload.file_id as number;

    // 2. Slot replace = one replace row with before → after
    const second = await pdf("Zweiter Antrag");
    await actions.uploadAttachmentAction(card.id, "finance_request", {}, form({ file: pdfFile("Antrag-neu.pdf", second) }));
    const replace = await next();
    assert.equal(replace.action, "replace"); assert.equal(replace.sha256, sha(second));
    assert.equal(replace.details.before.fileId, firstId); assert.equal(replace.details.before.sha256, sha(first)); assert.ok(replace.details.before.trashEntryId);
    assert.match(await activityDetail(), /^Datei ersetzt: .*vorher: /);

    // 3. Folder create, 4. rename + move
    await actions.uploadAttachmentAction(card.id, "other", {}, form({ file: pdfFile("Beleg.pdf", await pdf("Beleg")) }));
    const otherUpload = await next(); const otherId = otherUpload.file_id as number;
    await organize.createAttachmentFolderAction(card.id, {}, form({ name: "Belege" }));
    const folderRow = await next(); assert.equal(folderRow.action, "folder_create"); assert.equal(folderRow.folder_name, "Belege");
    await organize.organizeAttachmentAction(card.id, otherId, {}, form({ filename: "Beleg-2026.pdf", folderId: String(folderRow.folder_id) }));
    const moved = await next();
    assert.equal(moved.action, "rename_move"); assert.equal(moved.details.filenameBefore, "Beleg.pdf"); assert.equal(moved.details.filenameAfter, "Beleg-2026.pdf");
    assert.equal(moved.details.folderBefore, null); assert.equal(moved.details.folderAfter.name, "Belege"); assert.equal(moved.folder_name, "Belege"); assert.equal(moved.sha256, otherUpload.sha256);

    // 5. PDF editor: save as new and replace
    const edit = { edits: { texts: [{ page: 0, xRatio: 0.2, yRatio: 0.2, text: "Geprüft" }] } };
    const asNew = await pdfActions.savePdfEditsAction({ attachmentId: otherId, mode: "new", ...edit });
    assert.equal(asNew.ok, true);
    const editNew = await next(); assert.equal(editNew.action, "edit_new"); assert.equal(editNew.sha256, await diskSha((await attachment(asNew.attachmentId)).path)); assert.equal(editNew.details.sourceFile.fileId, otherId);
    const beforeReplace = await attachment(otherId);
    const replaced = await pdfActions.savePdfEditsAction({ attachmentId: otherId, mode: "replace", ...edit });
    assert.equal(replaced.ok, true);
    const editReplace = await next();
    assert.equal(editReplace.action, "edit_replace"); assert.equal(editReplace.details.before.sha256, otherUpload.sha256); assert.equal(Number(editReplace.details.before.size), beforeReplace.size);
    assert.equal(editReplace.sha256, await diskSha((await attachment(otherId)).path));

    // 6. Delete → file bin, 7. restore, 8. manual purge, 9. daily expiry
    await actions.deleteAttachmentAction(card.id, otherId);
    const trashed = await next(); assert.equal(trashed.action, "trash"); assert.equal(trashed.sha256, editReplace.sha256);
    assert.match(await activityDetail(), /In den Papierkorb verschoben: Beleg-2026\.pdf \(Weitere Dateien, /);
    await restoreBoardAttachment(writer, board.id, trashed.details.trashEntryId, "WIEDERHERSTELLEN");
    const restored = await next(); assert.equal(restored.action, "restore"); assert.equal(restored.sha256, editReplace.sha256); assert.equal(restored.folder_name, "Belege");
    await actions.deleteAttachmentAction(card.id, otherId); const trashedAgain = await next();
    await purgeTrashEntry(writer, trashedAgain.details.trashEntryId, "ENDGÜLTIG", new Date(), board.id, "attachment");
    const purged = await next(); assert.equal(purged.action, "purge"); assert.equal(purged.details.trigger, "manual"); assert.equal(purged.actor_user_id, writer.id); assert.equal(purged.sha256, editReplace.sha256);
    await actions.deleteAttachmentAction(card.id, asNew.attachmentId); const expiring = await next();
    await pool.query("update trash_entries set deleted_at=now()-interval '744 hours',expires_at=now()-interval '24 hours' where id=$1", [expiring.details.trashEntryId]);
    await sweepTrash();
    const expired = await next(); assert.equal(expired.action, "purge"); assert.equal(expired.actor_kind, "system"); assert.equal(expired.actor_user_id, null); assert.equal(expired.details.trigger, "expiry");
    assert.match(await activityDetail(), /Aufbewahrungsfrist abgelaufen/);

    // Legacy file without any log row (pre-0129): the hash is computed from disk before the lock.
    const legacyBytes = await pdf("Altbestand");
    const { saveAntragBuffer: saveLegacy } = await import("../lib/attachments");
    const legacySaved = await saveLegacy(card.id, "alt.pdf", legacyBytes, "application/pdf");
    const [legacy] = await db.insert(s.attachments).values({ cardId: card.id, kind: "other", filename: "alt.pdf", path: legacySaved.relPath, mime: "application/pdf", size: legacyBytes.length }).returning();
    await actions.deleteAttachmentAction(card.id, legacy.id);
    const legacyTrash = await next(); assert.equal(legacyTrash.action, "trash"); assert.equal(legacyTrash.sha256, sha(legacyBytes));

    // 10. Internal receipt upload, 11. public upload, 12. REST and MCP uploads
    const receipt = await pdf("Quittung");
    assert.deepEqual(await lockActions.uploadReceiptAction(card.id, {}, form({ file: pdfFile("kasse.pdf", receipt) })), { success: "Quittung hinzugefügt." });
    const receiptRow = await next(); assert.equal(receiptRow.upload_purpose, "receipt"); assert.equal(receiptRow.sha256, sha(receipt)); assert.equal(receiptRow.details.originalFilename, "kasse.pdf");
    const publicBytes = await pdf("Öffentlich");
    const { saveAntragBuffer } = await import("../lib/attachments");
    const savedPublic = await saveAntragBuffer(card.id, "nachreichung.pdf", publicBytes, "application/pdf");
    await insertPublicAttachment(card.id, "general", savedPublic);
    const publicRow = await next(); assert.equal(publicRow.actor_kind, "public"); assert.equal(publicRow.actor_user_id, null); assert.equal(publicRow.sha256, sha(publicBytes)); assert.equal(publicRow.details.source, "public");
    const apiBytes = await pdf("API");
    await storeApiAttachment(card.id, writer.id, "other", pdfFile("api.pdf", apiBytes));
    const apiRow = await next(); assert.equal(apiRow.details.source, "api"); assert.equal(apiRow.sha256, sha(apiBytes));
    const mcpBytes = await pdf("MCP");
    const mcp = await callMcpTool({ user: writer, scope: "write", boardIds: null, accessTokenHash: "test", accessTokenExpiresAt: new Date(Date.now() + 60_000) }, "upload_attachment", { id: card.id, kind: "other", filename: "mcp.pdf", mime: "application/pdf", dataBase64: mcpBytes.toString("base64") });
    assert.equal(mcp.isError, false);
    const mcpRow = await next(); assert.equal(mcpRow.details.source, "mcp"); assert.equal(mcpRow.sha256, sha(mcpBytes));
    const studentBytes = await pdf("Ausweis");
    await actions.uploadAttachmentAction(card.id, "student_card", {}, form({ file: pdfFile("Ausweis.pdf", studentBytes) }));
    const studentRow = await next();

    // Rollback: a failed transaction leaves no audit row behind.
    await assert.rejects(db.transaction(async (tx) => {
      await logFileEvent(tx, { action: "upload", actor: userActor(writer.id), cardId: card.id, fileTable: "attachments", fileId: 999999, filename: "rolled-back.pdf" });
      throw new Error("synthetic rollback");
    }), /synthetic rollback/);
    assert.equal((await pool.query("select count(*)::int as n from file_audit_log where filename='rolled-back.pdf'")).rows[0].n, 0);

    // Display: precise for visible fields, generic for hidden fields, never storage paths.
    const visibleView = await cardFileAuditView(card.id, new Set(["other_pdfs", "finance_request", "student_card", "receipts"]));
    assert.equal(visibleView.length, seen); assert.equal(visibleView.find((row) => row.id === studentRow.id)?.filename, "Ausweis.pdf");
    const hiddenView = await cardFileAuditView(card.id, new Set(["other_pdfs", "finance_request", "receipts"]));
    const hiddenStudent = hiddenView.find((row) => row.id === studentRow.id)!;
    assert.equal(hiddenStudent.hidden, true); assert.equal(hiddenStudent.filename, null); assert.equal(hiddenStudent.sha256, "");
    assert.equal(JSON.stringify(hiddenView).includes(studentRow.storage_path), false);
    for (const row of [upload, replace, apiRow]) assert.equal(JSON.stringify(visibleView).includes(row.storage_path), false);
    assert.equal(visibleView.find((row) => row.id === publicRow.id)?.actor, "Antragsteller (öffentlich)");

    // A "new file" PDF edit made from a now-hidden field never reveals the source filename.
    const editNewHidden = projectFileAudit({ ...editNew, createdAt: new Date(), actorKind: "user", actorName: "x", fileTable: "attachments", fileId: 1, filename: "a.pdf", kind: "other", uploadPurpose: null, folderName: null, size: 1, mime: "application/pdf", sha256: null, details: { sourceFile: { fileId: 2, filename: "Ausweis-geheim.pdf", kind: "student_card" }, before: { kind: "student_card", filename: "Ausweis-alt.pdf" } } },
      { publicActor: "", isVisible: (file) => file.kind !== "student_card" });
    assert.equal(JSON.stringify(editNewHidden).includes("Ausweis-geheim.pdf"), false); assert.equal(JSON.stringify(editNewHidden).includes("Ausweis-alt.pdf"), false);
    assert.ok(editNewHidden.lines.includes("Quelle: Datei in einem ausgeblendeten Feld"));
    const legacySource = projectFileAudit({ ...editNew, createdAt: new Date(), actorKind: "user", actorName: "x", fileTable: "attachments", fileId: 1, filename: "a.pdf", kind: "other", uploadPurpose: null, folderName: null, size: 1, mime: "application/pdf", sha256: null, details: { sourceFile: { fileId: 2, filename: "ohne-art.pdf" } } },
      { publicActor: "", isVisible: () => true });
    assert.equal(JSON.stringify(legacySource).includes("ohne-art.pdf"), false);
    const visibleSource = visibleView.find((row) => row.id === editNew.id)!;
    assert.ok(visibleSource.lines.some((line) => line.startsWith("Quelle: Beleg")));

    // Append-only: UPDATE, DELETE and TRUNCATE are rejected for both logs.
    await assert.rejects(pool.query("update file_audit_log set filename='forged.pdf' where id=$1", [upload.id]), /unveränderlich/);
    await assert.rejects(pool.query("delete from file_audit_log where id=$1", [upload.id]), /unveränderlich/);
    await assert.rejects(pool.query("truncate file_audit_log"), /unveränderlich/);
    const activityId = (await pool.query("select id from card_activity where card_id=$1 order by id limit 1", [card.id])).rows[0].id;
    await assert.rejects(pool.query("update card_activity set detail='forged' where id=$1", [activityId]), /unveränderlich/);
    await assert.rejects(pool.query("delete from card_activity where id=$1", [activityId]), /unveränderlich/);
    // Deleting a user still clears card_activity.user_id (ON DELETE SET NULL), the log keeps the name snapshot.
    const [temp] = await db.insert(s.users).values({ username: `file-audit-temp-${randomUUID()}`, name: "Temporär" }).returning();
    await db.insert(s.cardActivity).values({ cardId: card.id, userId: temp.id, type: "comment", detail: "temp" });
    await logFileEvent(db, { action: "folder_create", actor: userActor(temp.id), cardId: card.id, fileTable: "attachments", folderName: "Temp" }); seen++;
    await db.delete(s.users).where(eq(s.users.id, temp.id));
    assert.equal((await pool.query("select user_id from card_activity where card_id=$1 and detail='temp'", [card.id])).rows[0].user_id, null);
    assert.equal((await pool.query("select actor_name from file_audit_log where actor_user_id=$1", [temp.id])).rows[0].actor_name, "Temporär");

    // Inventory attachments: upload (user and public), deletion and item-page view.
    const [inventory] = await db.insert(s.inventoryBoards).values({ name: "Audit inventory", ownerId: owner.id }).returning();
    const [item] = await db.insert(s.inventoryItems).values({ boardId: inventory.id, name: "Kamera" }).returning();
    const [loan] = await db.insert(s.inventoryLoans).values({ itemId: item.id, status: "contract_provided", token: randomUUID(), borrower: "Synthetic" }).returning();
    const inventoryRows = async () => (await pool.query("select * from file_audit_log where item_id=$1 order by id", [item.id])).rows;
    const receiptBytes = await pdf("Kaufbeleg");
    const receiptId = await addInventoryAttachment(item.id, "receipt", pdfFile("kaufbeleg.pdf", receiptBytes), writer.id);
    const contractBytes = await pdf("Vertrag");
    await addInventoryAttachment(item.id, "loan_contract", pdfFile("vertrag.pdf", contractBytes), null, loan.id, { publicContract: "Unterschriebener Leihvertrag über den Status-Link" });
    await deleteInventoryAttachment(receiptId, writer.id);
    const inv = await inventoryRows();
    assert.deepEqual(inv.map((row) => [row.action, row.actor_kind]), [["upload", "user"], ["upload", "public"], ["delete", "user"]]);
    assert.equal(inv[0].sha256, sha(receiptBytes)); assert.equal(inv[1].sha256, sha(contractBytes)); assert.equal(inv[1].loan_id, loan.id); assert.equal(inv[2].sha256, sha(receiptBytes));
    assert.equal(inv[2].file_id, receiptId); assert.equal(inv[0].inventory_board_id, inventory.id); assert.equal(inv[0].board_id, null); assert.equal(inv[0].item_label, "Kamera");
    const invView = await inventoryFileAuditView(item.id);
    assert.equal(invView.length, 3); assert.equal(invView[1].actor, "Entleiher (öffentlich)"); assert.equal(JSON.stringify(invView).includes(inv[0].storage_path), false);

    // Deleting an inventory item keeps its file history (item_id → NULL) and logs every removed file.
    const ownBytes = await pdf("Eigener Beleg");
    const ownId = await addInventoryAttachment(item.id, "receipt", pdfFile("eigen.pdf", ownBytes), writer.id);
    await deleteInventoryItem(item.id, writer.id);
    const orphanItemRows = (await pool.query("select * from file_audit_log where item_ref=$1 order by id", [item.id])).rows;
    assert.ok(orphanItemRows.every((row) => row.item_id === null && row.inventory_board_id === inventory.id));
    const itemDeletes = orphanItemRows.filter((row) => row.action === "delete" && row.details.reason === "Gegenstand gelöscht");
    assert.deepEqual(itemDeletes.map((row) => row.file_id).sort(), [ownId, ...inv.filter((row) => row.action === "upload" && row.file_id !== receiptId).map((row) => row.file_id)].sort());
    assert.equal(itemDeletes.find((row) => row.file_id === ownId).sha256, sha(ownBytes));
    const deletedItems = await deletedItemsFileAuditView(inventory.id);
    assert.equal(deletedItems.length, 1); assert.equal(deletedItems[0].label, "Kamera"); assert.equal(deletedItems[0].entries.length, orphanItemRows.length);
    await assert.rejects(pool.query("delete from file_audit_log where id=$1", [orphanItemRows[0].id]), /unveränderlich/);

    // Deleting a loan deletes its tracking card directly: the card's earlier history survives,
    // active files get a "delete" row and files in the card's file bin a final "purge" row.
    const [item2] = await db.insert(s.inventoryItems).values({ boardId: inventory.id, name: "Stativ" }).returning();
    const [trackingBoard] = await db.insert(s.boards).values({ name: "Leihvorgänge", ownerId: owner.id, inventoryBoardId: inventory.id }).returning();
    const [trackingStatus] = await db.insert(s.boardStatuses).values({ boardId: trackingBoard.id, name: "Eingegangen" }).returning();
    await db.insert(s.boardCardFields).values({ boardId: trackingBoard.id, fieldKey: "other_pdfs", visible: true });
    const [trackingCard] = await db.insert(s.cards).values({ boardId: trackingBoard.id, statusId: trackingStatus.id, title: "Leihe Stativ", applicant: "", token: randomUUID() }).returning();
    const [loan2] = await db.insert(s.inventoryLoans).values({ itemId: item2.id, status: "requested", token: randomUUID(), borrower: "Synthetic", cardId: trackingCard.id }).returning();
    await db.insert(s.inventoryLoanItems).values({ loanId: loan2.id, itemId: item2.id, quantity: 1 });
    // Uploads prüfen unter der Kartensperre live das Schreibrecht: auf dem Leihboard hat es nur `owner` (Eigentum am Inventar).
    const keptFile = await storeApiAttachment(trackingCard.id, owner.id, "other", pdfFile("bleibt.pdf", await pdf("bleibt")));
    const trashedBytes = await pdf("Papierkorb");
    const trashedFile = await storeApiAttachment(trackingCard.id, owner.id, "other", pdfFile("papierkorb.pdf", trashedBytes));
    const { stageAttachmentTrash } = await import("../lib/attachment-trash");
    const trackingTrashId = await db.transaction((tx) => stageAttachmentTrash(tx, trackingCard.id, trashedFile.id, writer.id));
    const historyBefore = (await pool.query("select count(*)::int as n from file_audit_log where card_ref=$1", [trackingCard.id])).rows[0].n;
    assert.equal(historyBefore, 3);
    await deleteLoan(loan2.id, writer.id);
    const trackingRows = (await pool.query("select * from file_audit_log where card_ref=$1 order by id", [trackingCard.id])).rows;
    assert.equal(trackingRows.length, historyBefore + 2); assert.ok(trackingRows.every((row) => row.card_id === null && row.card_label === "Leihe Stativ"));
    const loanDelete = trackingRows.find((row) => row.action === "delete"), loanPurge = trackingRows.find((row) => row.action === "purge");
    assert.equal(loanDelete.file_id, keptFile.id); assert.equal(loanDelete.item_id, item2.id); assert.equal(loanDelete.board_id, trackingBoard.id);
    assert.equal(loanPurge.file_id, trashedFile.id); assert.equal(loanPurge.item_id, item2.id); assert.equal(loanPurge.sha256, sha(trashedBytes)); assert.equal(loanPurge.details.trigger, "card_deleted");
    assert.equal((await pool.query("select state from trash_entries where id=$1", [trackingTrashId])).rows[0].state, "purged");
    const item2View = await inventoryFileAuditView(item2.id);
    assert.equal(item2View.length, trackingRows.length);

    // Purging a single card from the board bin keeps its history (card_id → NULL) and logs every file.
    const activeCount = (await pool.query("select count(*)::int as n from attachments where card_id=$1", [card.id])).rows[0].n;
    const binCount = (await pool.query("select count(*)::int as n from trash_entries where kind='attachment' and state='trashed' and context->>'cardId'=$1", [String(card.id)])).rows[0].n;
    assert.ok(activeCount > 0 && binCount > 0);
    const entry = await moveToTrash(writer, "card", card.id, "LÖSCHEN");
    const entryId = typeof entry === "number" ? entry : (await pool.query("select id from trash_entries where kind='card' and entity_id=$1 and state='trashed'", [card.id])).rows[0].id;
    await purgeTrashEntry(writer, entryId, "ENDGÜLTIG", new Date(), board.id, "card");
    assert.equal((await pool.query("select count(*)::int as n from cards where id=$1", [card.id])).rows[0].n, 0);
    const kept = (await pool.query("select * from file_audit_log where card_ref=$1 order by id", [card.id])).rows;
    assert.equal(kept.length, seen + activeCount + binCount);
    assert.ok(kept.every((row) => row.card_id === null && row.board_id === board.id && row.card_label === "Audited card" && row.card_number === "A-7"));
    assert.equal(kept.slice(seen).filter((row) => row.action === "purge" && row.details.cardTrashEntryId === entryId).length, activeCount + binCount);
    const deletedCards = await deletedCardsFileAuditView(board.id, new Set(["other_pdfs", "finance_request", "number", "receipts"]));
    const group = deletedCards.find((row) => row.ref === card.id)!;
    assert.equal(group.label, "A-7 · Audited card"); assert.equal(group.entries.length, kept.length);
    assert.ok(group.entries.filter((row) => row.hidden).length > 0, "student card stays generic while hidden");
    await assert.rejects(pool.query("update file_audit_log set card_ref=null where id=$1", [kept[0].id]), /unveränderlich/);
    await assert.rejects(pool.query("delete from file_audit_log where id=$1", [kept[0].id]), /unveränderlich/);

    // Only purging the whole board (admin) or the whole inventory removes the remaining log rows.
    const boardEntry = await moveToTrash(admin, "board", board.id, "LÖSCHEN", { boardName: board.name });
    await purgeTrashEntry(admin, boardEntry, "ENDGÜLTIG");
    assert.equal((await pool.query("select count(*)::int as n from file_audit_log where card_ref=$1", [card.id])).rows[0].n, 0);
    const inventoryEntry = await moveToTrash(admin, "inventory", inventory.id, "LÖSCHEN", { inventoryName: inventory.name });
    await purgeTrashEntry(admin, inventoryEntry, "ENDGÜLTIG");
    assert.equal((await pool.query("select count(*)::int as n from file_audit_log where inventory_board_id=$1 or card_ref=$2 or board_id=$3", [inventory.id, trackingCard.id, trackingBoard.id])).rows[0].n, 0);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});
