// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Links als Sitzungsunterlagen (Migration 0143), z. B. ein interner Nextcloud-Dateilink.
import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from "pdf-lib";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { absPath } from "../lib/attachments";
import { MeetingError, requireMeeting } from "../lib/meetings/access";
import { exportDocuments } from "../lib/meetings/documents";
import { buildMeetingAgendaPdf } from "../lib/meetings/pdf";
import * as service from "../lib/meetings/service";
import * as word from "../lib/meetings/word";
import { unzipOffice } from "../lib/zip";
import { extractPdfText } from "../lib/pdf-text";
import { wordTemplateFixture } from "./word-template-fixture";
import { purgeTestMeetings, purgeTestResource } from "./helpers/trash-cleanup";

after(() => pool.end());
const url = "https://cloud.example.org/index.php/f/4711?dir=/Sitzung&x=1";
const values = { title: "TOP mit Link", description: "", motion: "", presenter: "", kind: "discussion", durationMinutes: 10, confidential: false, state: "scheduled", outcome: "" };
const exists = (path: string) => access(absPath(path)).then(() => true, () => false);

/** Alle Linkziele eines PDFs. */
async function pdfLinks(bytes: Buffer) {
  const targets: string[] = [];
  for (const page of (await PDFDocument.load(bytes)).getPages()) {
    const annotations = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    for (let i = 0; i < (annotations?.size() ?? 0); i++) {
      const uri = annotations!.lookup(i, PDFDict).lookupMaybe(PDFName.of("A"), PDFDict)?.lookup(PDFName.of("URI"));
      if (uri instanceof PDFString || uri instanceof PDFHexString) targets.push(Buffer.from(uri.asBytes()).toString("latin1"));
    }
  }
  return targets;
}

test("links are session documents without a file and follow the TOP permissions", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const [owner, writer, reader, outsider] = await db.insert(s.users).values(["owner", "writer", "reader", "outsider"].map(name => ({ username: `${name}-${randomUUID()}` }))).returning();
  const areaId = await service.saveArea(owner, null, "Links", "");
  const meeting = { areaId, title: "Sitzung", startsAt: "", submissionDeadline: "", location: "", chair: "", state: "planning" };
  let personalId: number | undefined;
  try {
    await service.saveAreaGrant(owner, areaId, "user", writer.id, "write");
    await service.saveAreaGrant(owner, areaId, "user", reader.id, "read");
    const meetingId = await service.saveMeeting(owner, null, meeting), targetId = await service.saveMeeting(owner, null, { ...meeting, title: "Folgesitzung" });
    const top = await service.createTopic(owner, meetingId, values);

    const before = (await requireMeeting(owner, meetingId)).revision;
    await service.addMeetingLink(writer, top, ` ${url} `, " Entwurf\nHaushaltsplan ");
    assert.ok((await requireMeeting(owner, meetingId)).revision > before, "open TOP forms become stale");
    const [link] = await service.topicDocuments(reader, top);
    assert.deepEqual({ ...link, id: 0 }, { id: 0, filename: "Entwurf Haushaltsplan", mime: null, size: null, url });
    await assert.rejects(service.topicDocuments(outsider, top));

    for (const user of [reader, outsider]) await assert.rejects(service.addMeetingLink(user, top, url, "x"));
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://cloud.example.org/x", "https://user:pw@cloud.example.org/x", "cloud.example.org/x", "", null, `https://x.org/${"a".repeat(2000)}`]) await assert.rejects(service.addMeetingLink(writer, top, bad, "x"), (error: unknown) => error instanceof MeetingError && /Link/.test(error.message), String(bad));
    for (const label of ["", "  ", null, "a".repeat(256)]) await assert.rejects(service.addMeetingLink(writer, top, url, label), /Bezeichnung/);
    assert.equal((await service.topicDocuments(owner, top)).length, 1);
    await assert.rejects(pool.query("insert into meeting_documents(topic_id,filename,url) values($1,'x','javascript:alert(1)')", [top]), /file_or_link/);
    await assert.rejects(pool.query("insert into meeting_documents(topic_id,filename,url,path,mime,size) values($1,'x','https://x.org','p','text/plain',1)", [top]), /file_or_link/);
    await assert.rejects(pool.query("insert into meeting_documents(topic_id,filename) values($1,'x')", [top]), /file_or_link/);

    // Vertrauliche TOPs verbergen auch ihre Links.
    const secret = await service.createTopic(owner, meetingId, { ...values, title: "Vertraulich", confidential: true });
    await service.addMeetingLink(owner, secret, "https://cloud.example.org/f/1", "Geheim");
    for (const user of [reader, writer]) await assert.rejects(service.topicDocuments(user, secret));
    await assert.rejects(service.addMeetingLink(writer, secret, url, "x"));

    // Exporte nennen die Bezeichnung und verlinken sie anklickbar.
    const pdf = await PDFDocument.create(); pdf.addPage();
    const bytes = Buffer.from(await pdf.save());
    await service.addMeetingDocument(owner, top, new File([new Uint8Array(bytes)], "Datei.pdf", { type: "application/pdf" }), true);
    assert.deepEqual(await exportDocuments(top), [{ text: "Entwurf Haushaltsplan (Link)", href: url }, { text: "Datei.pdf" }]);
    const special = "https://cloud.example.org/f/9?name=Plan)(1&a=%C3%BC";
    await service.addMeetingLink(owner, top, special, "Sonderzeichen");
    // Beide PDF-Wege: Chromium und der Ausweich-Renderer.
    const renderer = process.env.PDF_RENDERER;
    for (const mode of [undefined, "legacy"]) {
      if (mode) process.env.PDF_RENDERER = mode;
      try {
        const exported = Buffer.from(await buildMeetingAgendaPdf(owner, meetingId));
        assert.match((await extractPdfText(exported)).text, /Entwurf Haushaltsplan \(Link\)/);
        const targets = await pdfLinks(exported);
        for (const expected of [url, special, "https://cloud.example.org/f/1"]) assert.ok(targets.includes(expected), `${mode ?? "chromium"}: ${expected} in ${targets}`);
      } finally { if (renderer == null) delete process.env.PDF_RENDERER; else process.env.PDF_RENDERER = renderer; }
    }
    await word.uploadWordTemplate(owner, areaId, new File([new Uint8Array(wordTemplateFixture())], "Vorlage.dotx"), 0);
    const parts = unzipOffice(await word.buildMeetingAgendaWord(owner, meetingId)), part = (name: string) => parts.find(entry => entry.name === name)!.data.toString("utf8");
    const relation = part("word/_rels/document.xml.rels").match(/<Relationship [^>]*Target="https:\/\/cloud\.example\.org\/index\.php\/f\/4711\?dir=\/Sitzung&amp;x=1"[^>]*>/)?.[0];
    assert.ok(relation); assert.match(relation, /TargetMode="External"/);
    assert.match(part("word/document.xml"), new RegExp(`<w:hyperlink r:id="${relation.match(/ Id="([^"]+)"/)![1]}"[^>]*>(?:(?!</w:hyperlink>).)*Entwurf Haushaltsplan \\(Link\\)`));
    await service.removeMeetingDocument(owner, (await service.topicDocuments(owner, top)).find(doc => doc.url === special)!.id);

    // Übernahme in eine andere Sitzung: Datei als eigene Kopie, Link unverändert, Reihenfolge bleibt.
    const [source] = await db.select().from(s.meetingDocuments).where(eq(s.meetingDocuments.filename, "Datei.pdf")).then(rows => rows.filter(row => row.topicId === top));
    const copied = await service.transferTopic(owner, top, targetId, true);
    const rows = await db.select().from(s.meetingDocuments).where(eq(s.meetingDocuments.topicId, copied)).orderBy(s.meetingDocuments.id);
    assert.deepEqual(rows.map(row => [row.filename, row.url, row.path != null]), [["Entwurf Haushaltsplan", url, false], ["Datei.pdf", null, true]]);
    assert.notEqual(rows[1].path, source.path);
    assert.deepEqual(await readFile(absPath(rows[1].path!)), bytes);

    // Entfernen löscht nur den Eintrag.
    await assert.rejects(service.removeMeetingDocument(reader, rows[0].id));
    await service.removeMeetingDocument(writer, rows[0].id);
    assert.deepEqual((await service.topicDocuments(owner, copied)).map(doc => doc.filename), ["Datei.pdf"]);

    // Zurückgezogenes eigenes Thema landet samt Link und Datei im Themenspeicher.
    const own = await service.createTopic(writer, meetingId, { ...values, title: "Eigenes Thema" });
    await service.addMeetingLink(writer, own, url, "Mein Link");
    await service.setTopicStatus(writer, own, "withdrawn", (await requireMeeting(owner, meetingId)).revision);
    personalId = await service.personalTopicForAction(writer, own);
    assert.notEqual(personalId, own);
    assert.deepEqual((await service.topicDocuments(writer, personalId)).map(doc => [doc.filename, doc.url]), [["Mein Link", url]]);
    // Auch im persönlichen Themenspeicher ohne Sitzung.
    await service.addMeetingLink(writer, personalId, url, "Zweiter Link");

    // Abgeschlossene Sitzungen bleiben unverändert.
    await service.saveMeeting(owner, meetingId, { ...meeting, state: "closed" }, (await requireMeeting(owner, meetingId)).revision);
    await assert.rejects(service.addMeetingLink(owner, secret, url, "x"));

    // Papierkorb: endgültiges Löschen einer Sitzung mit Datei und Links.
    await purgeTestResource("meeting", meetingId);
    assert.equal(await exists(source.path!), false);
    assert.equal(await exists(rows[1].path!), true, "the copy in the other session stays");
  } finally {
    if (personalId) await purgeTestResource("topic", personalId);
    await purgeTestMeetings(areaId);
    await db.delete(s.meetingAreas).where(eq(s.meetingAreas.id, areaId));
    for (const user of [owner, writer, reader, outsider]) await db.delete(s.users).where(eq(s.users.id, user.id));
  }
});
