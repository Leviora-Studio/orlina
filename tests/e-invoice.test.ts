// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// E-Rechnungen lesen und darstellen: Vergleich mit den Ergebnissen der KoSIT für alle 86
// Beispielrechnungen (siehe tests/fixtures/e-invoice/README.md), Fehlerfälle und ZUGFeRD-PDFs.
// Ohne Datenbank, ohne Java, ohne Netzwerk.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { AFRelationship, PDFDocument } from "pdf-lib";
import { deflateSync } from "node:zlib";
import sharp from "sharp";
import { readEmbeddedInvoice, readEmbeddedPages } from "../lib/e-invoice/embedded";
import { originalInvoiceName, withOriginals } from "../lib/e-invoice/files";
import { parseInvoiceXml, type InvoiceGroup } from "../lib/e-invoice/parse";
import { invoicePayment } from "../lib/e-invoice/payment";
import { invoiceHtml, renderInvoicePdf } from "../lib/e-invoice/pdf";
import { dateDe, decimalDe, presentInvoice } from "../lib/e-invoice/present";
import { asInvoiceSummary, decimalToCents, invoiceKey, summarizeInvoice, type InvoiceSummary } from "../lib/e-invoice/summary";
import { EInvoiceError } from "../lib/e-invoice/xml";
import { invoiceXml, zugferdPdf } from "./helpers/e-invoice";

const ROOT = join(process.cwd(), "tests/fixtures/e-invoice/kosit");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : [join(dir, name)]));
const FILES = walk(ROOT).filter((file) => file.endsWith(".xml")).sort();
const EXPECTED = JSON.parse(readFileSync(join(ROOT, "expected.json"), "utf8")) as Record<string, [string, string][]>;
const spaces = (value: string) => value.replace(/\s+/g, " ").trim();
const read = (xml: string | Buffer) => parseInvoiceXml(typeof xml === "string" ? Buffer.from(xml) : xml);
const summary = (xml: string) => summarizeInvoice(read(xml), false);

function flatten(group: InvoiceGroup): [string, string][] {
  return [
    ...Object.entries(group.fields).flatMap(([id, values]) => values.map(({ value }): [string, string] => [id, id === "BT-125" ? `sha256:${createHash("sha256").update(value.replace(/\s/g, "")).digest("hex")}` : value])),
    ...group.groups.flatMap(flatten),
  ];
}

test("all 86 KoSIT example invoices yield the same values as the KoSIT visualization", () => {
  assert.equal(FILES.length, 86);
  assert.equal(Object.keys(EXPECTED).length, 86);
  let compared = 0, deliberate = 0;
  for (const file of FILES) {
    const name = basename(file), actual = flatten(read(readFileSync(file)).root).map(([id, value]) => `${id}=${spaces(value)}`);
    for (const [id, value] of EXPECTED[name]) {
      compared++;
      const index = actual.indexOf(`${id}=${spaces(value)}`);
      if (index >= 0) { actual.splice(index, 1); continue; }
      // Einzige bewusste Abweichung: Die KoSIT führt das abgerechnete Objekt (BT-18, Typ 130) in
      // UBL zusätzlich als Anlage auf. Orlina zeigt es nur als „Abgerechnetes Objekt“.
      assert.equal(id, "BT-122", `${name}: ${id}=${value} fehlt`);
      assert.ok(EXPECTED[name].some(([other, reference]) => other === "BT-18" && reference === value), `${name}: Anlage ${value} fehlt`);
      deliberate++;
    }
    assert.deepEqual(actual, [], `${name}: zusätzliche Werte`);
  }
  assert.deepEqual({ compared, deliberate }, { compared: 9562, deliberate: 6 });
});

test("the readable version shows every value of all example invoices", () => {
  const compact = (value: string) => value.replace(/\s+/g, "").toLowerCase();
  for (const file of FILES) {
    const name = basename(file), invoice = read(readFileSync(file)), view = presentInvoice(invoice, summarizeInvoice(invoice, false));
    const shown = compact(JSON.stringify({ ...view, files: view.files.map((entry) => ({ ...entry, base64: "" })) }).replace(/\\n/g, " ").replace(/\\"/g, '"'));
    for (const [id, raw] of EXPECTED[name]) {
      if (id === "BT-125") continue; // Anlagen werden als Seiten angefügt
      if (id === "BT-130" || id === "BT-150" || id === "BT-21") continue; // Codes erscheinen übersetzt („Stück“, „Zusatzbedingungen“)
      const value = id === "BT-22" ? raw.replace(/^#[A-Z]{3}#/, "") : raw, number = /^-?[\d.]+$/.test(value);
      const forms = [value, dateDe(value), ...(number ? [decimalDe(value), decimalDe(value.replace("-", ""), 2)] : [])];
      assert.ok(forms.some((form) => shown.includes(compact(form))), `${name}: ${id}=${value} ist nicht sichtbar`);
    }
  }
});

test("summary, warnings and amounts come from the XML without rounding", () => {
  const plain = summary(invoiceXml());
  assert.deepEqual({ number: plain.number, issueDate: plain.issueDate, dueDate: plain.dueDate, seller: plain.seller, buyer: plain.buyer, total: plain.totalCents, due: plain.dueCents, format: plain.format, warnings: plain.warnings, accounts: plain.accounts },
    { number: "RE-2027-001", issueDate: "2027-01-15", dueDate: "2027-02-14", seller: "Büromarkt Beispiel GmbH", buyer: "Studierendenschaft Beispiel", total: 11900, due: 11900, format: "XRechnung", warnings: [], accounts: [{ iban: "DE89370400440532013000", holder: "Büromarkt Beispiel GmbH", bic: "" }] });
  assert.equal(decimalToCents("1234.5"), 123450);
  assert.equal(decimalToCents("0.10"), 10);
  assert.equal(decimalToCents("-5.00"), -500);
  assert.equal(decimalToCents("12.3400"), 1234);
  for (const value of ["12.345", "1,50", "1e3", "", "abc", "999999999999.00"]) assert.equal(decimalToCents(value), null, value);
  assert.match(summary(invoiceXml({ number: "" })).warnings.join(" "), /fehlt: Rechnungsnummer/);
  assert.match(summary(invoiceXml({ due: "100.00" })).warnings.join(" "), /passt rechnerisch nicht/);
  assert.match(summary(invoiceXml({ iban: "DE00370400440532013000" })).warnings.join(" "), /IBAN ist ungültig/);
  assert.match(summary(invoiceXml({ currency: "CHF" })).warnings.join(" "), /CHF/);
  assert.equal(summary(invoiceXml({ type: "381" })).credit, true);
  // Gleicher Rechnungssteller und gleiche Nummer, unabhängig von Schreibweise und Leerzeichen.
  assert.equal(invoiceKey(plain), invoiceKey(summary(invoiceXml({ number: "re 2027/001" }))));
  assert.notEqual(invoiceKey(plain), invoiceKey(summary(invoiceXml({ number: "RE-2027-002" }))));
  assert.equal(invoiceKey(summary(invoiceXml({ number: "" }))), null);
  assert.deepEqual(asInvoiceSummary(JSON.parse(JSON.stringify(plain))), plain);
  assert.equal(asInvoiceSummary({ version: 2 }), null);
  assert.equal(asInvoiceSummary(null), null);
});

test("damaged, foreign and dangerous files are rejected with an understandable message", () => {
  const rejects = (input: string | Buffer, pattern: RegExp) => assert.throws(() => read(input), (error: unknown) => error instanceof EInvoiceError && pattern.test(error.message), String(input).slice(0, 80));
  rejects("", /./);
  rejects("Das ist keine XML-Datei", /./);
  rejects(invoiceXml().slice(0, 900), /./);
  rejects(invoiceXml().replace("</Invoice>", "</Rechnung>"), /./);
  rejects("<html><body>Rechnung</body></html>", /keine E-Rechnung/);
  rejects('<Invoice xmlns="urn:example:fremd"><ID>1</ID></Invoice>', /keine E-Rechnung/);
  rejects('<rsm:CrossIndustryDocument xmlns:rsm="urn:ferd:CrossIndustryDocument:invoice:1p0"/>', /ZUGFeRD 1\.0/);
  // Kein DTD: weder Datei-/Netzwerkzugriffe noch exponentiell wachsende Entitäten.
  rejects(`<!DOCTYPE Invoice [<!ENTITY datei SYSTEM "file:///etc/passwd">]>${invoiceXml().replace("RE-2027-001", "&datei;")}`, /./);
  rejects(invoiceXml().replace(/^<\?xml[^>]*\?>/, '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]>'), /./);
  rejects("<a>".repeat(5000) + "</a>".repeat(5000), /./);
  rejects(readFileSync(FILES[0]).subarray(0, 2000), /./);
});

test("encodings, byte order marks and prefixes do not matter", () => {
  const xml = invoiceXml(), expected = summary(xml);
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml.replace('encoding="UTF-8"', 'encoding="UTF-16"'), "utf16le")]);
  const latin1 = Buffer.from(xml.replace('encoding="UTF-8"', 'encoding="ISO-8859-1"'), "latin1");
  for (const bytes of [Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(xml)]), utf16, latin1]) assert.deepEqual(summarizeInvoice(read(bytes), false), expected);
  assert.deepEqual(summary(xml.replace(/cbc:/g, "a1:").replace("xmlns:cbc", "xmlns:a1")), expected);
});

test("payment suggestion only offers a clear transfer in euro", () => {
  const invoice = (changes: Partial<InvoiceSummary> = {}) => ({ ...summary(invoiceXml()), ...changes });
  assert.equal(invoicePayment([]), null);
  assert.deepEqual(invoicePayment([invoice()])?.transfer, { amount: 11900, holder: "Büromarkt Beispiel GmbH", iban: "DE89370400440532013000", bic: "", purpose: "RE-2027-001" });
  const both = invoicePayment([invoice(), invoice({ number: "RE-2027-002", dueCents: 100, totalCents: 300 })]);
  assert.deepEqual([both?.transfer?.amount, both?.total, both?.transfer?.purpose], [12000, 12200, "RE-2027-001, RE-2027-002"]);
  assert.match(both!.notes.join(" "), /120,00 € von insgesamt 122,00 €/);
  const other = [{ iban: "DE02120300000000202051", holder: "Andere Firma", bic: "" }];
  for (const [list, pattern] of [
    [[invoice({ currency: "USD" })], /nicht in Euro/], [[invoice({ credit: true })], /Gutschrift/], [[invoice({ directDebit: true })], /abgebucht/],
    [[invoice({ dueCents: 0 })], /nichts mehr zu zahlen/], [[invoice({ dueCents: null })], /nicht eindeutig/], [[invoice({ accounts: [] })], /keine gültige IBAN/],
    [[invoice(), invoice({ number: "RE-2027-003", accounts: other })], /verschiedene Konten/], [[invoice(), invoice()], /mehrfach ausgewählt/],
  ] as const) {
    const result = invoicePayment(list);
    assert.equal(result?.transfer, null);
    assert.match(result!.reason, pattern);
  }
  assert.equal(invoicePayment([invoice({ dueCents: 0 })])?.total, 11900, "paid invoices still offer the total, e.g. for a reimbursement");
});

test("hybrid PDFs (ZUGFeRD) are recognized, every other PDF stays an ordinary PDF", { timeout: 60_000 }, async () => {
  const cii = readFileSync(FILES.find((file) => file.endsWith("standard/01.01a-INVOICE_uncefact.xml"))!, "utf8");
  const direct = summarizeInvoice(read(cii), true);
  for (const name of ["factur-x.xml", "zugferd-invoice.xml", "xrechnung.xml", "ZUGFeRD-invoice.xml"]) assert.deepEqual(await readEmbeddedInvoice(await zugferdPdf(cii, name)), direct, name);
  assert.equal(direct.embedded, true);
  const profile = (id: string) => cii.replace(/urn:cen\.eu:en16931:2017#compliant#urn:xeinkauf\.de:kosit:xrechnung_[\d.]+/, id);
  assert.notEqual(profile("x"), cii);
  assert.equal((await readEmbeddedInvoice(await zugferdPdf(profile("urn:cen.eu:en16931:2017"))))?.format, "ZUGFeRD (EN 16931)");
  const minimum = await readEmbeddedInvoice(await zugferdPdf(profile("urn:factur-x.eu:1p0:minimum")));
  assert.equal(minimum?.format, "ZUGFeRD (MINIMUM)");
  assert.match(minimum!.warnings.join(" "), /nicht als vollständige E-Rechnung/);
  // Normales PDF, fremder Anhang, unlesbare bzw. veraltete Rechnungsdatei, beschädigtes PDF.
  const plain = await PDFDocument.create();
  plain.addPage();
  assert.equal(await readEmbeddedInvoice(Buffer.from(await plain.save())), null);
  await plain.attach(Buffer.from("Notiz"), "notiz.txt", { mimeType: "text/plain", afRelationship: AFRelationship.Data });
  assert.equal(await readEmbeddedInvoice(Buffer.from(await plain.save())), null);
  assert.equal(await readEmbeddedInvoice(await zugferdPdf("<kaputt")), null);
  assert.equal(await readEmbeddedInvoice(await zugferdPdf('<rsm:CrossIndustryDocument xmlns:rsm="urn:ferd:CrossIndustryDocument:invoice:1p0"/>')), null);
  assert.equal(await readEmbeddedInvoice(Buffer.from("%PDF-1.7 /EmbeddedFile kaputt")), null);
});

test("readable PDF: attachments become pages, markup from the invoice stays text", { timeout: 120_000 }, async () => {
  const invoice = read(readFileSync(FILES.find((file) => file.endsWith("cius/01.01_comprehensive_test_ubl.xml"))!)), view = presentInvoice(invoice, summarizeInvoice(invoice, false));
  assert.equal(view.files.filter((file) => file.base64).length, 2);
  const complete = await PDFDocument.load(await renderInvoicePdf(view)), without = await PDFDocument.load(await renderInvoicePdf({ ...view, files: [] }));
  assert.ok(complete.getPageCount() >= without.getPageCount() + 2, "both embedded PDFs are appended");
  const evil = '<script src="https://example.org/x.js"></script><img src=x onerror=alert(1)>';
  const hostile = read(invoiceXml({ seller: evil.replace(/&/g, "&amp;").replace(/</g, "&lt;"), link: "javascript:alert(1)" }));
  const html = invoiceHtml(presentInvoice(hostile, summarizeInvoice(hostile, false)), presentInvoice(hostile, summarizeInvoice(hostile, false)).files.map((file) => ({ file, note: "Verweis" })));
  assert.ok(html.includes("&lt;script"));
  assert.doesNotMatch(html, /<script|<img src=x|href="javascript/i);
  // Ohne Chromium entsteht dieselbe Rechnung über den Rückfallweg.
  const previous = process.env.PDF_RENDERER;
  process.env.PDF_RENDERER = "legacy";
  try { assert.ok((await PDFDocument.load(await renderInvoicePdf(view))).getPageCount() >= 3); }
  finally { if (previous == null) delete process.env.PDF_RENDERER; else process.env.PDF_RENDERER = previous; }
});

test("archive and ZIP receive the original next to its readable version", () => {
  assert.equal(originalInvoiceName("A03_Q1.pdf"), "A03_Q1.xml");
  const file = { id: 1, path: "cards/1/a.pdf", filename: "A03_Q1.pdf", originalPath: "cards/1/a.xml" }, plain = { id: 2, path: "cards/1/b.pdf", filename: "A03_Q2.pdf", originalPath: null };
  assert.deepEqual(withOriginals([file, plain]).map(({ path, filename }) => [filename, path]), [["A03_Q1.pdf", "cards/1/a.pdf"], ["A03_Q1.xml", "cards/1/a.xml"], ["A03_Q2.pdf", "cards/1/b.pdf"]]);
});

// ---------------------------------------------------------------------------
// Präparierte Dateien: Über den Status-Link kann jede Person mit einem Antrag hochladen.
// ---------------------------------------------------------------------------
const inUbl = (body: string) => Buffer.from(`<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><ID>1</ID><DocumentCurrencyCode>EUR</DocumentCurrencyCode>${body}</Invoice>`);
const viewOf = (bytes: Buffer) => { const parsed = parseInvoiceXml(bytes); return presentInvoice(parsed, summarizeInvoice(parsed, false)); };

test("crafted XML files cannot block the server or blow up the readable version", { timeout: 60_000 }, () => {
  const repeat = (count: number, entry: (index: number) => string) => Array.from({ length: count }, (_, index) => entry(index)).join("");
  const total = (value: string) => `<LegalMonetaryTotal><PayableAmount currencyID="EUR">${value}</PayableAmount></LegalMonetaryTotal>`;
  const files = { digits: total("1".repeat(2_000_000)), zeros: total(`1.${"0".repeat(2_000_000)}1`), fields: repeat(150_000, (i) => `<AccountingCost>x${i}</AccountingCost>`), notes: repeat(150_000, (i) => `<Note>x${i}</Note>`), extras: repeat(150_000, (i) => `<Foo>x${i}</Foo>`), lines: repeat(3_000, (i) => `<InvoiceLine><ID>${i}</ID><Item><Description>${"Text ".repeat(100)}</Description><Name>A</Name></Item></InvoiceLine>`) };
  for (const [name, body] of Object.entries(files)) {
    const started = performance.now(), view = viewOf(inUbl(body));
    // Vor der Korrektur: Minuten bis Stunden. Großzügig bemessen, damit langsame Rechner nicht scheitern.
    assert.ok(performance.now() - started < 10_000, `${name} took ${Math.round(performance.now() - started)} ms`);
    assert.ok(JSON.stringify(view).length < 1_500_000, `${name} is bounded`);
    assert.match(view.warnings.at(-1)!, /lesbare Fassung ist deshalb gekürzt/, name);
    assert.ok(view.info.some((row) => row.label === "Rechnungsnummer" && row.value === "1"), `${name} keeps the key facts`);
  }
});

test("shortened texts never split a character", () => {
  const seller = `${"a".repeat(199)}😀 GmbH`, summary = summarizeInvoice(parseInvoiceXml(Buffer.from(invoiceXml({ seller }))), false);
  assert.equal(summary.seller, "a".repeat(199));
  assert.doesNotMatch(JSON.stringify(summary), /\\ud[89ab]/i, "PostgreSQL would reject half a character");
});

test("direct debit wins over an account that is merely mentioned", () => {
  const summary = (code: string) => summarizeInvoice(parseInvoiceXml(Buffer.from(invoiceXml().replace("<cbc:PaymentMeansCode>58<", `<cbc:PaymentMeansCode>${code}<`))), false);
  for (const code of ["59", "49", "48"]) {
    const payment = invoicePayment([summary(code)])!;
    assert.equal(payment.transfer, null, code);
    assert.match(payment.reason, /abgebucht/);
    assert.equal(payment.total, 11900);
  }
  for (const code of ["58", "30"]) assert.equal(invoicePayment([summary(code)])!.transfer?.amount, 11900, code);
  // Wahlweise Überweisung oder Lastschrift: Die Überweisung bleibt möglich.
  const both = summarizeInvoice(parseInvoiceXml(Buffer.from(invoiceXml().replace("<cac:PaymentMeans>", "<cac:PaymentMeans><cbc:PaymentMeansCode>59</cbc:PaymentMeansCode></cac:PaymentMeans><cac:PaymentMeans>"))), false);
  assert.ok(invoicePayment([both])!.transfer);
  assert.ok(invoicePayment([{ ...summary("58"), embedded: true }])!.notes.some((note) => /sichtbaren PDF/.test(note)));
});

/** Kleines PDF mit einem Strom, der beim Entpacken auf `size` Bytes wächst. */
function bombPdf(kind: "attachment" | "objects", size: number): Buffer {
  const data = deflateSync(Buffer.alloc(size, 32)), names = kind === "attachment" ? "/Names<</EmbeddedFiles<</Names[(factur-x.xml) 4 0 R]>>>>" : "";
  const head = `%PDF-1.7\n1 0 obj\n<</Type/Catalog/Pages 2 0 R${names}>>\nendobj\n2 0 obj\n<</Type/Pages/Kids[3 0 R]/Count 1>>\nendobj\n3 0 obj\n<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>\nendobj\n4 0 obj\n<</Type/Filespec/F(factur-x.xml)/EF<</F 5 0 R>>>>\nendobj\n5 0 obj\n<<${kind === "attachment" ? "/Type/EmbeddedFile" : "/Type/ObjStm/N 1/First 10"}/Filter/FlateDecode/Length ${data.length}>>\nstream\n`;
  return Buffer.concat([Buffer.from(head), data, Buffer.from("\nendstream\nendobj\ntrailer<</Size 6/Root 1 0 R>>\n%%EOF")]);
}
test("decompression bombs in PDFs and images are contained", { timeout: 120_000 }, async () => {
  const size = 400_000_000, attachment = bombPdf("attachment", size), objects = bombPdf("objects", size);
  assert.ok(attachment.length < 1_000_000);
  let peak = 0;
  const base = process.memoryUsage().rss, timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 20);
  try {
    assert.equal(await readEmbeddedInvoice(attachment), null);
    assert.equal(await readEmbeddedPages(objects, 10), null);
  } finally { clearInterval(timer); }
  assert.ok(peak - base < 700_000_000, `memory grew by ${Math.round((peak - base) / 1e6)} MB`);

  const plain = await PDFDocument.create();
  plain.addPage(); plain.addPage();
  const pdf = Buffer.from(await plain.save());
  assert.equal((await readEmbeddedPages(pdf, 10))?.pages, 2);
  assert.equal(await readEmbeddedPages(pdf, 1), null, "page limit");

  const huge = await sharp({ create: { width: 9_000, height: 9_000, channels: 3, background: "#000" } }).png().toBuffer();
  const small = await sharp({ create: { width: 30, height: 20, channels: 3, background: "#0a7" } }).png().toBuffer();
  const file = (bytes: Buffer, mime: string, name: string) => `<AdditionalDocumentReference><ID>${name}</ID><Attachment><EmbeddedDocumentBinaryObject mimeCode="${mime}" filename="${name}">${bytes.toString("base64")}</EmbeddedDocumentBinaryObject></Attachment></AdditionalDocumentReference>`;
  const pages = async (body: string) => (await PDFDocument.load(await renderInvoicePdf(viewOf(inUbl(body))))).getPageCount();
  const alone = await pages("");
  assert.equal(await pages(file(huge, "image/png", "riesig.png") + file(objects, "application/pdf", "bombe.pdf")), alone, "oversized files are only named");
  assert.equal(await pages(file(small, "image/png", "klein.png") + file(pdf, "application/pdf", "lieferschein.pdf")), alone + 3);
});
