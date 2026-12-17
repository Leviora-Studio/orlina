// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { defaultCashbookConfig } from "../lib/cashbook-types";
import { absPath } from "../lib/attachments";
import { moveToTrash, purgeTrashEntry } from "../lib/trash";
import { addWorkingFile, addWorkingLink, listWorkingFiles, parseWorkingLink, removeWorkingFile } from "../lib/cashbook/working-files";

after(() => pool.end());
const exists = (path: string | null) => access(absPath(path!)).then(() => true, () => false);
const file = (name: string, body = "Betrag;Summe\n10;10\n") => new File([Buffer.from(body)], name);

test("working files are informal attachments separate from the official documents", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const [admin, writer, reader, office] = await db.insert(s.users).values([{ username: randomUUID(), role: "admin" }, { username: randomUUID() }, { username: randomUUID() }, { username: randomUUID() }]).returning();
  const [book] = await db.insert(s.cashbooks).values({ name: `Arbeitsdateien ${randomUUID()}`, ownerId: admin.id, config: { ...defaultCashbookConfig, officeId: office.id } }).returning();
  await db.insert(s.cashbookAccess).values([{ cashbookId: book.id, userId: writer.id, accessLevel: "write" }, { cashbookId: book.id, userId: reader.id, accessLevel: "read" }]);
  const data = { cardId: null, business: true, number: "G1", receiptIds: [], amount: 1234, budgetTitle: "1200", holder: "Muster", iban: "DE89370400440532013000", bank: "Bank", purpose: "", place: "", date: "" };
  const [draft] = await db.insert(s.cashbookEntries).values({ cashbookId: book.id, creatorId: writer.id, role: "speaker", data }).returning();
  const [posted] = await db.insert(s.cashbookEntries).values({ cashbookId: book.id, creatorId: writer.id, state: "posted", role: "speaker", authorizedAt: new Date(), data: { ...data, number: "G2" } }).returning();
  const row = async (id: number) => (await db.select().from(s.cashbookEntries).where(eq(s.cashbookEntries.id, id)))[0];
  let purged = false;
  try {
    await addWorkingFile(writer, draft.id, file("Berechnung Ü.xlsx"));
    const [first] = await listWorkingFiles(draft.id);
    assert.equal(first.filename, "Berechnung Ü.xlsx");
    assert.equal(first.mime, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    assert.ok(await exists(first.path));
    assert.deepEqual((await row(draft.id)).files, [], "not part of the official documents");
    assert.equal((await row(draft.id)).revision, draft.revision, "no new entry revision");
    assert.equal((await pool.query("select count(*)::int as n from cashbook_activity where entry_id=$1 and type='working_file_added'", [draft.id])).rows[0].n, 1);

    await assert.rejects(addWorkingFile(reader, draft.id, file("x.xlsx")), /keine Bearbeitungshilfen/);
    await assert.rejects(addWorkingFile(office, draft.id, file("x.xlsx")), /Rechte/, "office only sees posted entries");
    await assert.rejects(addWorkingFile(writer, draft.id, file("tool.exe")), /Dateityp/);
    await assert.rejects(addWorkingFile(writer, draft.id, file("leer.csv", "")), /Datei auswählen/);

    // Gebuchte Vorgänge bleiben unverändert, Bearbeitungshilfen sind trotzdem möglich.
    await assert.rejects(addWorkingFile(office, posted.id, file("Überweisung.pdf")), /Dateiinhalt/, "PDF content must match the extension");
    await addWorkingFile(office, posted.id, file("Überweisung.pdf", "%PDF-1.4\n%%EOF\n"));
    await addWorkingFile(writer, posted.id, file("Notiz.txt"));
    assert.deepEqual(await row(posted.id), posted);
    const [officeFile, writerFile] = await listWorkingFiles(posted.id);
    await assert.rejects(removeWorkingFile(office, posted.id, writerFile.id, "LÖSCHEN"), /nicht löschen/);
    await assert.rejects(removeWorkingFile(writer, posted.id, officeFile.id, ""), /LÖSCHEN/);
    await assert.rejects(removeWorkingFile(reader, posted.id, officeFile.id, "LÖSCHEN"), /nicht löschen/);
    await assert.rejects(removeWorkingFile(writer, draft.id, officeFile.id, "LÖSCHEN"), /nicht mehr vorhanden/, "file id must belong to the entry");
    await removeWorkingFile(writer, posted.id, officeFile.id, "LÖSCHEN");
    assert.equal(await exists(officeFile.path), false);
    await removeWorkingFile(office, posted.id, (await addWorkingFile(office, posted.id, file("eigene.csv")), (await listWorkingFiles(posted.id)).at(-1)!.id), "LÖSCHEN");
    assert.deepEqual((await listWorkingFiles(posted.id)).map(f => f.filename), ["Notiz.txt"]);

    // Links statt Dateien, z. B. ein interner Nextcloud-Dateilink.
    await addWorkingLink(writer, posted.id, " https://cloud.example.org/apps/files/?dir=/Kasse&openfile=42 ", "Berechnung in der Nextcloud");
    await addWorkingLink(office, posted.id, "https://cloud.example.org/remote.php/dav/files/kasse/Fahrtkosten%20Mai.xlsx", "");
    const [, ...links] = await listWorkingFiles(posted.id);
    assert.deepEqual(links.map(l => [l.filename, l.url, l.path, l.mime, l.size, l.sha256]), [
      ["Berechnung in der Nextcloud", "https://cloud.example.org/apps/files/?dir=/Kasse&openfile=42", null, null, null, null],
      ["Fahrtkosten Mai.xlsx", "https://cloud.example.org/remote.php/dav/files/kasse/Fahrtkosten%20Mai.xlsx", null, null, null, null],
    ]);
    assert.deepEqual(await row(posted.id), posted, "links do not change the booking");
    assert.equal(parseWorkingLink("http://nextcloud.local/f/1"), "http://nextcloud.local/f/1");
    for (const bad of ["javascript:alert(1)", "ftp://cloud.example.org/x", "https://user:pw@cloud.example.org/x", "cloud.example.org/x", "", `https://x.org/${"a".repeat(2000)}`]) {
      await assert.rejects(addWorkingLink(writer, posted.id, bad, ""), /Link/, bad);
    }
    await assert.rejects(addWorkingLink(reader, posted.id, "https://cloud.example.org/f/1", ""), /keine Bearbeitungshilfen/);
    await assert.rejects(addWorkingLink(office, draft.id, "https://cloud.example.org/f/1", ""), /Rechte/);
    await assert.rejects(pool.query("insert into cashbook_working_files(entry_id,filename,url) values($1,'x','javascript:alert(1)')", [posted.id]), /check/i);
    await assert.rejects(pool.query("insert into cashbook_working_files(entry_id,filename,url,path,mime,size,sha256) values($1,'x','https://x.org','p','text/plain',1,'x')", [posted.id]), /check/i);
    await assert.rejects(removeWorkingFile(office, posted.id, links[0].id, "LÖSCHEN"), /nicht löschen/);
    await removeWorkingFile(office, posted.id, links[1].id, "LÖSCHEN");
    assert.equal((await pool.query("select count(*)::int as n from cashbook_activity where entry_id=$1 and type in ('working_link_added','working_link_removed')", [posted.id])).rows[0].n, 3);
    assert.deepEqual((await listWorkingFiles(posted.id)).map(f => f.filename), ["Notiz.txt", "Berechnung in der Nextcloud"]);

    // Gesperrte Kassenbücher: Datenbank weist Änderungen ab.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("update cashbooks set closed_at=now() where id=$1", [book.id]);
      await assert.rejects(client.query("insert into cashbook_working_files(entry_id,filename,path,mime,size,sha256) values($1,'x.txt','x','text/plain',1,'x')", [draft.id]), /gesperrt|abgeschlossen|closed/i);
    } finally { await client.query("ROLLBACK"); client.release(); }

    // Endgültige Löschung des Kassenbuchs entfernt auch die Arbeitsdateien.
    const trashId = await moveToTrash(admin, "cashbook", book.id, "LÖSCHEN", { cashbookName: book.name });
    await purgeTrashEntry(admin, trashId, "ENDGÜLTIG");
    purged = true;
    assert.equal(await exists(first.path), false);
    assert.equal(await exists(writerFile.path), false);
  } finally {
    if (!purged) { const id = await moveToTrash(admin, "cashbook", book.id, "LÖSCHEN", { cashbookName: book.name }); await purgeTrashEntry(admin, id, "ENDGÜLTIG"); }
    for (const user of [admin, writer, reader, office]) await db.delete(s.users).where(eq(s.users.id, user.id));
  }
});
