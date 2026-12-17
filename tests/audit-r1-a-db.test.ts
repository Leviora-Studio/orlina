// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Security audit round 1 (fork A): portal decision/application PDF integrity, student
// ID privacy, upload content checks, archive restore and card recycle-bin rights.
// Only against an isolated, migrated test database with a temporary upload directory.
import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { and, eq } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { env } from "../lib/env";
import { boardAttachmentTrash, restoreBoardAttachment, stageAttachmentTrash } from "../lib/attachment-trash";
import { authorizeCardTrash } from "../lib/card-trash";
import { verifyDocument, verifyStoredApplicationPdf } from "../lib/application-portal/verify";
import { attachmentsApi } from "../lib/api-card-extras";
import { generateApiToken } from "../lib/api-token";

after(() => pool.end());

type Loaded = Record<string, (...args: never[]) => Promise<unknown>>;
const context = globalThis as unknown as { __auditAUser?: s.User };

/** Bundles a server module with a test session (same pattern as the other action tests). */
async function load(entryPoint: string, output: string): Promise<Loaded> {
  const outfile = join(output, `${randomUUID()}.cjs`);
  await build({ entryPoints: [entryPoint], outfile, platform: "node", format: "cjs", bundle: true, packages: "external", plugins: [{ name: "test-context", setup(builder) {
    builder.onResolve({ filter: /^@\/lib\/auth$/ }, () => ({ path: "auth", namespace: "test" }));
    builder.onResolve({ filter: /^next\/(navigation|cache|headers)$/ }, ({ path }) => ({ path, namespace: "test" }));
    builder.onLoad({ filter: /.*/, namespace: "test" }, ({ path }) => ({ loader: "js", contents: path === "auth"
      ? 'export async function requireUser(){if(!globalThis.__auditAUser)throw Error("login");return globalThis.__auditAUser;} export async function getCurrentUser(){return globalThis.__auditAUser??null;}'
      : path === "next/headers" ? "export async function headers(){return new Headers();} export async function cookies(){return {get(){return undefined;}};}"
      : 'export function notFound(){throw Error("not-found")} export function redirect(){throw Error("redirect")} export function revalidatePath(){}' }));
  } }] });
  const require = createRequire(import.meta.url), Module = require("node:module"), loaded = new Module(outfile, module);
  loaded.filename = outfile; loaded.paths = module.paths; loaded._compile(await readFile(outfile, "utf8"), outfile);
  return loaded.exports as Loaded;
}

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const form = (file: File) => { const data = new FormData(); data.set("file", file); return data; };

test("fork A audit fixes: portal documents, student IDs, uploads, archive restore and card trash", { timeout: 120_000 }, async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  await mkdir(env.UPLOAD_DIR, { recursive: true });
  const output = await mkdtemp(join(tmpdir(), "orlina-audit-a-"));
  const suffix = randomUUID();
  const [owner, reader] = await db.insert(s.users).values(["owner", "reader"].map((name) => ({ username: `audit-a-${name}-${suffix}` }))).returning();
  const [board] = await db.insert(s.boards).values({ name: `Audit A ${suffix}`, ownerId: owner.id, isApplicationBoard: true }).returning();
  await db.insert(s.boardAccess).values({ boardId: board.id, userId: reader.id, accessLevel: "read" });
  await db.insert(s.boardCardFields).values(["finance_request", "student_card", "other_pdfs", "number"].map((fieldKey) => ({ boardId: board.id, fieldKey, visible: true })));
  const [first, second] = await db.insert(s.boardStatuses).values([{ boardId: board.id, name: "Eingang", position: 0 }, { boardId: board.id, name: "Prüfung", position: 1 }]).returning();
  const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: second.id, title: "Portal", number: `A-${suffix.slice(0, 6)}`, applicant: "Synthetic", token: randomUUID().replace(/-/g, "") }).returning();
  // A portal card: one submitted version whose PDF is still being generated.
  await db.insert(s.applicationVersions).values({ cardId: card.id, version: 1, payload: {}, declarationText: "x", declarationVersion: 1, clientHash: "x", dataHash: "x" });
  const stored = async (kind: s.Attachment["kind"], bytes: Buffer, mime = "application/pdf") => {
    const path = `audit-a-${randomUUID()}.pdf`; await writeFile(join(env.UPLOAD_DIR, path), bytes);
    return (await db.insert(s.attachments).values({ cardId: card.id, kind, filename: `${kind}.pdf`, path, mime, size: bytes.length, uploadedBy: owner.id }).returning())[0];
  };
  const active = async (id: number) => (await db.select().from(s.attachments).where(eq(s.attachments.id, id)))[0];
  try {
    const cardActions = await load("app/intern/card/[id]/actions.ts", output);
    const pdfActions = await load("app/intern/card/[id]/pdf-actions.ts", output);
    const organizeActions = await load("app/intern/card/[id]/attachment-actions.ts", output);
    const archiveActions = await load("app/intern/board/[id]/archiv/actions.ts", output);
    const zipRoute = await load("app/api/card/[id]/zip/route.ts", output);
    context.__auditAUser = owner;

    // ORL-003: decisions and earlier versions are never uploaded directly.
    for (const kind of ["decision", "previous_version"]) {
      const result = await cardActions.uploadAttachmentAction(card.id as never, kind as never, {} as never, form(new File(["%PDF-1.4 forged"], "b.pdf", { type: "application/pdf" })) as never) as { error?: string };
      assert.match(result.error ?? "", /nicht hochgeladen/);
    }
    // ORL-026: the portal generates the application PDF itself (web and REST/MCP).
    const portalUpload = await cardActions.uploadAttachmentAction(card.id as never, "finance_request" as never, {} as never, form(new File(["%PDF-1.4 x"], "a.pdf", { type: "application/pdf" })) as never) as { error?: string };
    assert.match(portalUpload.error ?? "", /Antragsportal/);
    const token = generateApiToken();
    await db.insert(s.apiTokens).values({ userId: owner.id, name: "audit-a", tokenHash: token.hash, prefix: token.prefix, scope: "write" });
    const apiForm = new FormData(); apiForm.set("kind", "finance_request"); apiForm.set("file", new File(["%PDF-1.4 x"], "a.pdf", { type: "application/pdf" }));
    const api = await attachmentsApi(new Request(`http://localhost/api/v1/cards/${card.id}/attachments`, { method: "POST", headers: { authorization: `Bearer ${token.token}` }, body: apiForm }), String(card.id));
    assert.equal(api.status, 409);
    assert.equal((await db.select().from(s.attachments).where(and(eq(s.attachments.cardId, card.id), eq(s.attachments.kind, "finance_request")))).length, 0);
    // ORL-030: content must match the type; the stored name gets the matching extension.
    const html = await cardActions.uploadAttachmentAction(card.id as never, "other" as never, {} as never, form(new File(["<html><script>1</script>"], "x.pdf", { type: "application/pdf" })) as never) as { error?: string };
    assert.match(html.error ?? "", /passt nicht/);
    assert.equal((await cardActions.uploadAttachmentAction(card.id as never, "other" as never, {} as never, form(new File(["%PDF-1.4 ok"], "bericht.html", { type: "application/pdf" })) as never) as { error?: string }).error, undefined);
    assert.ok((await db.select().from(s.attachments).where(eq(s.attachments.cardId, card.id))).some((file) => file.filename === "bericht.html.pdf"));

    // ORL-003: decisions cannot be deleted, renamed/moved or restored from the bin.
    const decisionBytes = Buffer.from(`%PDF-1.4 decision ${suffix}`);
    const decision = await stored("decision", decisionBytes);
    await db.insert(s.decisionHashes).values({ cardId: card.id, attachmentId: decision.id, sha256: sha(decisionBytes), length: decisionBytes.length });
    await cardActions.deleteAttachmentAction(card.id as never, decision.id as never);
    assert.ok(await active(decision.id));
    const renameForm = new FormData(); renameForm.set("filename", "anders"); renameForm.set("folderId", "");
    assert.match(((await organizeActions.organizeAttachmentAction(card.id as never, decision.id as never, {} as never, renameForm as never)) as { error?: string }).error ?? "", /nicht verfügbar/);
    assert.equal((await active(decision.id)).filename, "decision.pdf");
    await db.transaction((tx) => stageAttachmentTrash(tx, card.id, decision.id, owner.id));
    const trashed = (await pool.query("select id from trash_entries where kind='attachment' and entity_id=$1 and state='trashed'", [decision.id])).rows[0];
    assert.equal((await boardAttachmentTrash(owner, board.id)).find((row) => row.id === trashed.id)?.restorable, false);
    await assert.rejects(restoreBoardAttachment(owner, board.id, trashed.id, "WIEDERHERSTELLEN"), /nicht wiederhergestellt/);
    assert.equal(await active(decision.id), undefined);

    // ORL-011: only the latest hash of a live decision verifies; fail closed without hash.
    // Gespeicherte PDFs enden mit %%EOF; nur an diesen Stellen wird nach Präfixen gesucht (Runde 4).
    const draftBytes = Buffer.from(`%PDF-1.4 unsigned draft ${suffix}\n%%EOF\n`);
    const signedBytes = Buffer.concat([draftBytes, Buffer.from(`signed ${suffix}\n%%EOF\n`)]);
    const live = await stored("decision", signedBytes);
    assert.equal(await verifyStoredApplicationPdf(live.id, signedBytes), false, "no recorded hash → not genuine");
    await db.insert(s.decisionHashes).values([{ cardId: card.id, attachmentId: live.id, sha256: sha(draftBytes), length: draftBytes.length }, { cardId: card.id, attachmentId: live.id, sha256: sha(signedBytes), length: signedBytes.length }]);
    assert.equal(await verifyStoredApplicationPdf(live.id, signedBytes), true);
    assert.equal(await verifyStoredApplicationPdf(live.id, draftBytes), false);
    const canSee = async () => true;
    assert.equal((await verifyDocument(signedBytes, canSee)).status, "decision");
    assert.equal((await verifyDocument(draftBytes, canSee)).status, "unknown", "superseded unsigned draft no longer verifies");
    assert.equal((await verifyDocument(decisionBytes, canSee)).status, "unknown", "a discarded decision no longer verifies");
    assert.equal((await verifyDocument(Buffer.concat([decisionBytes, Buffer.from("x")]), canSee)).status, "unknown", "nor its prefix");
    assert.equal((await verifyDocument(Buffer.concat([signedBytes, Buffer.from("x")]), canSee)).status, "modified");

    // ORL-048: the card ZIP refuses tampered stored portal documents.
    const zipRequest = () => zipRoute.GET(new Request("http://localhost") as never, { params: Promise.resolve({ id: String(card.id) }) } as never) as Promise<Response>;
    assert.equal((await zipRequest()).status, 200);
    await writeFile(join(env.UPLOAD_DIR, live.path), Buffer.concat([signedBytes, Buffer.from(" tampered")]));
    assert.equal((await zipRequest()).status, 409);

    // ORL-004 / ORL-038: student IDs are never edited or copied; non-writers learn nothing.
    const studentCard = await stored("student_card", Buffer.from("%PDF-1.4 student id"));
    context.__auditAUser = reader;
    assert.deepEqual(await pdfActions.savePdfEditsAction({ attachmentId: studentCard.id, mode: "new", edits: { texts: [], fields: [] } } as never), { ok: false, error: "Anhang nicht gefunden." });
    context.__auditAUser = owner;
    const edit = await pdfActions.savePdfEditsAction({ attachmentId: studentCard.id, mode: "new", edits: { texts: [], fields: [] } } as never) as { ok: boolean; error?: string };
    assert.equal(edit.ok, false); assert.match(edit.error ?? "", /Studierendenausweis/);
    assert.equal((await db.select().from(s.attachments).where(and(eq(s.attachments.cardId, card.id), eq(s.attachments.kind, "other")))).length, 1, "only the earlier upload");

    // ORL-029: only archived cards are restored, with an activity entry; loan boards are excluded.
    const activities = async (id: number) => (await db.select().from(s.cardActivity).where(eq(s.cardActivity.cardId, id))).map((row) => row.detail ?? "");
    await archiveActions.restoreCardAction(board.id as never, card.id as never);
    assert.equal((await db.select().from(s.cards).where(eq(s.cards.id, card.id)))[0].statusId, second.id, "an active card stays in its column");
    const [archived] = await db.insert(s.cards).values({ boardId: board.id, statusId: second.id, title: "Archiviert", applicant: "", token: randomUUID().replace(/-/g, ""), archivedAt: new Date() }).returning();
    await archiveActions.restoreCardAction(board.id as never, archived.id as never);
    const restored = (await db.select().from(s.cards).where(eq(s.cards.id, archived.id)))[0];
    assert.equal(restored.archivedAt, null); assert.equal(restored.statusId, first.id);
    assert.ok((await activities(archived.id)).some((detail) => /Aus dem Archiv wiederhergestellt: Prüfung → Eingang/.test(detail)));
    await archiveActions.restoreCardAction(board.id as never, 2 ** 40 as never);
    const [inventory] = await db.insert(s.inventoryBoards).values({ name: `Audit A inv ${suffix}`, ownerId: owner.id }).returning();
    const [loanBoard] = await db.insert(s.boards).values({ name: `Audit A loans ${suffix}`, ownerId: owner.id, inventoryBoardId: inventory.id }).returning();
    const [loanStatus, loanFirst] = await db.insert(s.boardStatuses).values([{ boardId: loanBoard.id, name: "in Ausleihe", position: 1 }, { boardId: loanBoard.id, name: "Eingegangen", position: 0 }]).returning();
    const [loanCard] = await db.insert(s.cards).values({ boardId: loanBoard.id, statusId: loanStatus.id, title: "Leihe", applicant: "", token: randomUUID().replace(/-/g, ""), archivedAt: new Date() }).returning();
    await archiveActions.restoreCardAction(loanBoard.id as never, loanCard.id as never);
    const loanAfter = (await db.select().from(s.cards).where(eq(s.cards.id, loanCard.id)))[0];
    assert.notEqual(loanAfter.archivedAt, null); assert.notEqual(loanAfter.statusId, loanFirst.id);

    // ORL-047 (1): card recycle-bin actions use the shared write check (closed boards are read-only).
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await authorizeCardTrash(client, owner, { boardId: board.id });
      await assert.rejects(authorizeCardTrash(client, reader, { boardId: board.id }), /Schreibzugriff/);
      await client.query("ROLLBACK");
      await pool.query("update boards set closed_at=now() where id=$1", [board.id]);
      await client.query("BEGIN");
      await assert.rejects(authorizeCardTrash(client, owner, { boardId: board.id }), /nicht gelöscht werden/);
      await client.query("ROLLBACK");
    } finally { client.release(); }
  } finally {
    delete context.__auditAUser;
    await rm(output, { recursive: true, force: true });
  }
});
