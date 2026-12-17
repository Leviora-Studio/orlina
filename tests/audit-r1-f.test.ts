// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Regression tests for security audit round 1 (ORL-001, ORL-006, ORL-028).
import { test } from "node:test";
import assert from "node:assert/strict";
import { unzipOffice, zip } from "../lib/zip";
import { inspectWordTemplate } from "../lib/meetings/word-template";
import { invalidNextcloudFolder, nextcloudConfigError, retainedNextcloudPassword, NEXTCLOUD_PASSWORD_REENTRY } from "../lib/nextcloud-config";
import { wordTemplateFixture } from "./word-template-fixture";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const unsafe = /aktive Inhalte|DOCX- oder DOTX|Invalid or unsupported Office ZIP/;

type Files = { name: string; data: Buffer }[];
function edit(change: (files: Files) => Files): Buffer {
  return zip(change(unzipOffice(wordTemplateFixture())));
}
const replaceIn = (files: Files, name: string, from: string, to: string) =>
  files.map(file => file.name === name ? { ...file, data: Buffer.from(file.data.toString("utf8").replace(from, to)) } : file);
const withBody = (xml: string) => edit(files => replaceIn(
  replaceIn(files, "word/document.xml", `<w:document xmlns:w="${W}">`, `<w:document xmlns:w="${W}" xmlns:r="${R}">`),
  "word/document.xml", "<w:tbl>", `${xml}<w:tbl>`));

test("ORL-006: ZIP entries differing only in case are duplicates", () => {
  assert.throws(() => unzipOffice(zip([{ name: "word/settings.xml", data: Buffer.from("<a/>") }, { name: "word/SETTINGS.XML", data: Buffer.from("<b/>") }])));
  const bytes = edit(files => [...files, { name: "WORD/Settings.xml", data: Buffer.from(`<w:settings xmlns:w="${W}"><w:updateFields w:val="true"/></w:settings>`) }]);
  assert.throws(() => inspectWordTemplate(bytes), unsafe);
});

test("ORL-006: XML parts are validated regardless of extension or part-name case/encoding", () => {
  const header = `<w:hdr xmlns:w="${W}" xmlns:r="${R}"><w:altChunk r:id="x"/></w:hdr>`;
  // Content type declared with a case-varied, percent-encoded PartName on a non-.xml part.
  const declared = edit(files => replaceIn([...files, { name: "word/header2.bin", data: Buffer.from(header) }],
    "[Content_Types].xml", "</Types>",
    '<Override PartName="/WORD/%68eader2.BIN" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>'));
  assert.throws(() => inspectWordTemplate(declared), unsafe);
  // No content type at all, but parseable as XML.
  const undeclared = edit(files => [...files, { name: "word/media/part.dat", data: Buffer.from("\uFEFF  " + header) }]);
  assert.throws(() => inspectWordTemplate(undeclared), unsafe);
  // Declared binary media stay accepted; undeclared binary parts fail closed (round 3, ORL-SEC-002).
  const png = { name: "word/media/image1.png", data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) };
  const image = edit(files => replaceIn([...files, png], "[Content_Types].xml", "</Types>", '<Default Extension="png" ContentType="image/png"/></Types>'));
  assert.doesNotThrow(() => inspectWordTemplate(image));
  assert.throws(() => inspectWordTemplate(edit(files => [...files, png])));
});

test("ORL-006: only passive Word fields are allowed, including keywords built from nested fields", () => {
  const run = (inner: string) => `<w:r>${inner}</w:r>`;
  const complex = (instruction: string) => run('<w:fldChar w:fldCharType="begin"/>') + run(`<w:instrText xml:space="preserve">${instruction}</w:instrText>`) + run('<w:fldChar w:fldCharType="separate"/>') + run("<w:t>x</w:t>") + run('<w:fldChar w:fldCharType="end"/>');
  for (const instruction of ["INCLUDETEXT \"C:\\\\x.docx\"", " DDEAUTO cmd \"/c calc\"", "IMPORT \"http://x/y.png\"", "RD \"a.docx\"", "DATA \"a\"", "MACROBUTTON Run Click", "LINK Excel.Sheet \"a\"", "INCLUDEPICTURE \"https://tracker.example/p.png\""]) {
    assert.throws(() => inspectWordTemplate(withBody(`<w:p>${complex(instruction)}</w:p>`)), unsafe, instruction);
    assert.throws(() => inspectWordTemplate(withBody(`<w:p><w:fldSimple w:instr="${instruction.replace(/"/g, "&quot;")}"><w:r><w:t>x</w:t></w:r></w:fldSimple></w:p>`)), unsafe, instruction);
  }
  // Outer keyword assembled from a nested QUOTE field result.
  const nested = run('<w:fldChar w:fldCharType="begin"/>') + run('<w:fldChar w:fldCharType="begin"/>') + run('<w:instrText>QUOTE "INCLUDETEXT"</w:instrText>') + run('<w:fldChar w:fldCharType="end"/>') + run('<w:instrText xml:space="preserve"> "x.docx"</w:instrText>') + run('<w:fldChar w:fldCharType="end"/>');
  assert.throws(() => inspectWordTemplate(withBody(`<w:p>${nested}</w:p>`)), unsafe);
  // Ordinary passive fields keep working.
  assert.doesNotThrow(() => inspectWordTemplate(withBody(`<w:p>${complex("TOC \\o \"1-3\" \\h")}${complex("PAGE")}</w:p><w:p><w:fldSimple w:instr=" NUMPAGES "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>`)));
});

test("ORL-006: elements and attributes that load external or embedded content are rejected", () => {
  for (const xml of [
    '<w:p><w:subDoc r:id="s"/></w:p>',
    '<w:p><w:r><w:object><w:control r:id="c"/></w:object></w:r></w:p>',
    `<w:p><w:r><w:drawing><a:blip xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" r:link="img"/></w:drawing></w:r></w:p>`,
    '<w:p><w:r><w:pict><v:imagedata xmlns:v="urn:schemas-microsoft-com:vml" src="https://tracker.example/p.png"/></w:pict></w:r></w:p>',
  ]) assert.throws(() => inspectWordTemplate(withBody(xml)), unsafe, xml);
  const attached = edit(files => replaceIn(files, "word/settings.xml", "<w:compat/>", `<w:attachedTemplate xmlns:r="${R}" r:id="t"/><w:compat/>`));
  assert.throws(() => inspectWordTemplate(attached), unsafe);
});

test("ORL-006: external relationships are only allowed as hyperlinks from content parts, with trimmed attributes", () => {
  const rel = (type: string, target: string, mode = "External") => `<Relationship Id="x" Type="${R}/${type}" Target="${target}" TargetMode="${mode}"/>`;
  const settingsRels = (body: string) => edit(files => [...files, { name: "word/_rels/settings.xml.rels", data: Buffer.from(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`) }]);
  assert.throws(() => inspectWordTemplate(settingsRels(rel("hyperlink", "https://attacker.example/template.dotm"))), unsafe);
  const documentRel = (body: string) => edit(files => replaceIn(files, "word/_rels/document.xml.rels", "</Relationships>", `${body}</Relationships>`));
  assert.throws(() => inspectWordTemplate(documentRel(rel("image", " https://tracker.example/p.png", " External "))), unsafe);
  assert.throws(() => inspectWordTemplate(documentRel(rel("hyperlink", "https://user:pw@example.org/"))), unsafe);
  assert.doesNotThrow(() => inspectWordTemplate(documentRel(rel("hyperlink", "https://example.org/info"))));
});

test("ORL-006: the processed parts must be the ones the package relationships point to", () => {
  const redirected = edit(files => replaceIn([...files, { name: "word/other.xml", data: Buffer.from(`<w:document xmlns:w="${W}"><w:body/></w:document>`) }],
    "_rels/.rels", 'Target="word/document.xml"', 'Target="word/other.xml"'));
  assert.throws(() => inspectWordTemplate(redirected), /DOCX- oder DOTX/);
  const settings = edit(files => replaceIn(files, "word/_rels/document.xml.rels", 'Target="settings.xml"', 'Target="settings2.xml"'));
  assert.throws(() => inspectWordTemplate(settings), /DOCX- oder DOTX/);
  assert.doesNotThrow(() => inspectWordTemplate(edit(files => replaceIn(files, "_rels/.rels", 'Target="word/document.xml"', 'Target="/word/document.xml"'))));
});

test("ORL-028: Nextcloud target folders cannot leave the configured collection", () => {
  for (const ok of ["", "Archiv", "/Archiv/2026/Anträge", "Ordner mit Leerzeichen", "a%20b"]) assert.equal(invalidNextcloudFolder(ok), false, ok);
  for (const bad of ["../x", "/Archiv/../../Privat", "a/./b", "a/ .. /b", "%2e%2e/x", "%2E%2E%2Fx", "a\\b", "a?b", "a#b", "a%3Fb", "a\nb", "%zz"]) assert.equal(invalidNextcloudFolder(bad), true, bad);
  assert.match(nextcloudConfigError({ ncUrl: "https://cloud.example.org/remote.php/dav/files/u", ncUsername: "u", targetFolder: "/a/../b" }) ?? "", /Zielordner/);
});

test("ORL-001: connections need public https URLs; stored passwords are not sent to a changed destination", () => {
  const base = { ncUrl: "https://cloud.example.org/remote.php/dav/files/u", ncUsername: "u", targetFolder: "Archiv" };
  assert.equal(nextcloudConfigError(base), null);
  assert.match(nextcloudConfigError({ ...base, ncUrl: "http://cloud.example.org/" }) ?? "", /https/);
  assert.match(nextcloudConfigError({ ...base, ncUrl: "https://127.0.0.1/" }) ?? "", /https/);
  assert.match(nextcloudConfigError({ ...base, ncUsername: "u\r\nX-Injected: 1" }) ?? "", /Steuerzeichen/);

  const stored = { ncUrl: base.ncUrl, ncUsername: "u", ncPasswordEnc: "enc-old" };
  assert.deepEqual(retainedNextcloudPassword(stored, { ncUrl: base.ncUrl, ncUsername: "u" }, null), { passwordEnc: "enc-old" });
  assert.deepEqual(retainedNextcloudPassword({ ...stored, ncUrl: "https://cloud.example.org" }, { ncUrl: "https://cloud.example.org/", ncUsername: "u" }, null), { passwordEnc: "enc-old" });
  assert.deepEqual(retainedNextcloudPassword(stored, { ncUrl: "https://attacker.example/", ncUsername: "u" }, null), { error: NEXTCLOUD_PASSWORD_REENTRY });
  assert.deepEqual(retainedNextcloudPassword(stored, { ncUrl: base.ncUrl, ncUsername: "other" }, null), { error: NEXTCLOUD_PASSWORD_REENTRY });
  assert.deepEqual(retainedNextcloudPassword(stored, { ncUrl: "https://attacker.example/", ncUsername: "u" }, "enc-new"), { passwordEnc: "enc-new" });
  assert.deepEqual(retainedNextcloudPassword(stored, { ncUrl: null, ncUsername: null }, null), { passwordEnc: null });
  assert.deepEqual(retainedNextcloudPassword(null, { ncUrl: base.ncUrl, ncUsername: "u" }, null), { passwordEnc: null });
});
