// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { test } from "node:test";
import assert from "node:assert/strict";
import forge from "node-forge";
import { PDFDocument, StandardFonts, degrees } from "pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { instructionOrderHtml, renderInstructionOrderPdf, type InstructionOrderPdfData } from "../lib/cashbook/instruction-pdf";
import { renderDecisionPdf } from "../lib/application-portal/pdf";
import { CASHBOOK_SECOND_PLACE_DATE_FIELD } from "../lib/cashbook-types";
import { placeVisibleBox } from "../lib/pdf-edit";
import { mergeSinglePdfWidget } from "../lib/pdf-widget-compat";
import { appendPdfSignatureDetails, signPdf, signPdfIncremental } from "../lib/sign";
import { extractPdfText } from "../lib/pdf-text";
import { parseBudgetPlan } from "../lib/card-budget-plan";
import { embedSignatureSlots } from "../lib/pdf-render/signature-slots";
import { isSignatureSlotOccupied, ORLINA_SIGNATURE_SLOTS_KEY, parseSignatureSlots } from "../lib/pdf-signature-slots";

function makeTestP12(): { p12: Buffer; passphrase: string } {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 60_000);
  cert.validity.notAfter = new Date(Date.now() + 86_400_000);
  cert.setSubject([{ name: "commonName", value: "Test Signer" }]);
  cert.setIssuer(cert.subject.attributes);
  cert.sign(keys.privateKey);
  const p12Der = forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], "secret", { algorithm: "3des" })).getBytes();
  return { p12: Buffer.from(p12Der, "binary"), passphrase: "secret" };
}

const sampleData: InstructionOrderPdfData = {
  accountName: "StuRa Hauptkonto",
  accountIban: "DE89370400440532013000",
  cashbookName: "Kassenbuch StuRa 2026",
  number: "AN-2026-0042",
  budgetTitleLabel: "1200 — Veranstaltungen",
  amount: 12345,
  holder: "Erika Musterfrau",
  iban: "DE44500105175407324931",
  bank: "ING-DiBa",
  purpose: "Materialkosten AN-2026-0042 HT1200",
  firstRole: "speaker",
  firstPlaceDate: "Köthen, 14.11.2026",
  branding: { organization: "StuRa Hochschule Anhalt", logoPng: null },
};

test("instructionOrderHtml renders all required transfer details, wording, roles and optional logo", () => {
  const withoutLogo = instructionOrderHtml(sampleData);
  assert.match(withoutLogo, /Anweisungsanordnung/);
  assert.match(withoutLogo, /Hiermit weisen die unterzeichnenden Personen die Bürokraft an, folgende Überweisung durchzuführen\. Das Geld wird vom Konto <strong>StuRa Hauptkonto<\/strong> gezahlt\./);
  assert.match(withoutLogo, /Informationen zur Überweisung/);
  assert.match(withoutLogo, /123,45\s*€/);
  assert.match(withoutLogo, /Erika Musterfrau/);
  assert.match(withoutLogo, /DE44 5001 0517 5407 3249 31/);
  assert.match(withoutLogo, /<dt>Bank<\/dt><dd>ING-DiBa<\/dd>/);
  assert.doesNotMatch(withoutLogo, /\bBIC\b/);
  assert.match(withoutLogo, /DE89 3704 0044 0532 0130 00/);
  assert.match(withoutLogo, /Materialkosten AN-2026-0042 HT1200/);
  assert.match(withoutLogo, /sachliche Richtigkeit/i);
  assert.match(withoutLogo, /rechnerische Richtigkeit/i);
  assert.match(withoutLogo, /zuständige Sprecher\*in/);
  assert.match(withoutLogo, /zuständige Finanzreferent\*in/);
  assert.match(withoutLogo, /Köthen, 14\.11\.2026/);
  assert.match(withoutLogo, /id="second-place-date"/);
  assert.doesNotMatch(withoutLogo, /<img /);

  const withLogo = instructionOrderHtml({
    ...sampleData,
    branding: { organization: "StuRa Hochschule Anhalt", logoPng: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" },
  });
  assert.match(withLogo, /<img src="data:image\/png;base64,/);
});

test("renderInstructionOrderPdf supports incremental second place/date and double cryptographic signatures", async () => {
  const rendered = await renderInstructionOrderPdf(sampleData);
  assert.equal(rendered.secondPlaceDate.length, 1);
  assert.equal(rendered.signatureSlots.length, 2);
  const speakerSlot = rendered.signatureSlots.find((s) => s.id === "speaker")!;
  const financeSlot = rendered.signatureSlots.find((s) => s.id === "finance")!;
  assert.ok(speakerSlot && financeSlot);
  const pos = rendered.secondPlaceDate[0];
  assert.ok(pos.xRatio >= 0 && pos.xRatio < 1 && pos.yRatio >= 0 && pos.yRatio < 1);
  assert.ok(pos.wRatio > 0.05 && pos.hRatio > 0.01);

  const doc = await PDFDocument.load(rendered.bytes, { updateMetadata: false });
  embedSignatureSlots(doc, rendered.signatureSlots);
  const form = doc.getForm();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const field = form.createTextField(CASHBOOK_SECOND_PLACE_DATE_FIELD);
  const page = doc.getPages()[pos.page];
  const { rect } = placeVisibleBox(page, pos, { width: 1, height: 1 });
  field.addToPage(page, { ...rect, font, borderWidth: 0, rotate: degrees(page.getRotation().angle) });
  field.setFontSize(9.5);
  field.setText("");
  field.enableReadOnly();
  field.updateAppearances(font);
  mergeSinglePdfWidget(doc, field);
  const formBytes = Buffer.from(await doc.save({ useObjectStreams: false }));

  const textBefore = (await extractPdfText(formBytes)).text;
  assert.match(textBefore, /Anweisungsanordnung/);
  assert.match(textBefore, /StuRa Hauptkonto/);
  assert.match(textBefore, /Köthen, 14\.11\.2026/);

  const cert = makeTestP12();
  const signedFirst = await signPdf(formBytes, {
    ...cert,
    signerName: "Sprecherin Test",
    dateLabel: "14.11.2026 10:00",
    placement: { page: speakerSlot.page, xRatio: speakerSlot.xRatio, yRatio: speakerSlot.yRatio, wRatio: speakerSlot.wRatio, hRatio: speakerSlot.hRatio },
  });
  // Metadaten bleiben nach der ersten Signatur erhalten und nur das erste Feld ist belegt.
  const loadedAfterFirst = await pdfjs.getDocument({ data: new Uint8Array(signedFirst) }).promise;
  const metaAfterFirst = await loadedAfterFirst.getMetadata();
  const parsedSlots = parseSignatureSlots((metaAfterFirst.info as { Custom?: Record<string, unknown> })?.Custom?.[ORLINA_SIGNATURE_SLOTS_KEY]);
  assert.equal(parsedSlots.length, 2);
  const firstPage = await loadedAfterFirst.getPage(speakerSlot.page + 1);
  const vp = firstPage.getViewport({ scale: 1 });
  const sigRects = (await firstPage.getAnnotations())
    .filter((a: { fieldType?: string; rect?: number[] }) => a.fieldType === "Sig" && Array.isArray(a.rect))
    .map((a: { rect: number[] }) => {
      const [x1, y1, x2, y2] = vp.convertToViewportRectangle(a.rect);
      return { page: speakerSlot.page, xRatio: Math.min(x1, x2) / vp.width, yRatio: Math.min(y1, y2) / vp.height, wRatio: Math.abs(x2 - x1) / vp.width, hRatio: Math.abs(y2 - y1) / vp.height };
    });
  assert.equal(isSignatureSlotOccupied(parsedSlots.find((s) => s.id === "speaker")!, sigRects), true);
  assert.equal(isSignatureSlotOccupied(parsedSlots.find((s) => s.id === "finance")!, sigRects), false);

  const preparedSecond = await appendPdfSignatureDetails(signedFirst, CASHBOOK_SECOND_PLACE_DATE_FIELD, "Berlin, 15.11.2026");
  assert.ok(preparedSecond.subarray(0, signedFirst.length).equals(signedFirst), "incremental update preserves first signature bytes");
  const signedBoth = await signPdfIncremental(preparedSecond, {
    ...cert,
    signerName: "Finanzreferent Test",
    dateLabel: "15.11.2026 11:00",
    placement: { page: financeSlot.page, xRatio: financeSlot.xRatio, yRatio: financeSlot.yRatio, wRatio: financeSlot.wRatio, hRatio: financeSlot.hRatio },
  });
  assert.ok(signedBoth.subarray(0, signedFirst.length).equals(signedFirst), "second signature preserves first signature bytes");

  const finalText = (await extractPdfText(signedBoth)).text;
  assert.match(finalText, /Köthen, 14\.11\.2026/);
  assert.match(finalText, /Berlin, 15\.11\.2026/);
});

async function findCaptionPosition(
  pdfBytes: Uint8Array,
  needle: string,
): Promise<{ page: number; xRatio: number; topRatio: number; pageCount: number }[]> {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(pdfBytes) }).promise;
  const matches: { page: number; xRatio: number; topRatio: number; pageCount: number }[] = [];
  for (let p = 0; p < pdf.numPages; p++) {
    const page = await pdf.getPage(p + 1);
    const vp = page.getViewport({ scale: 1 });
    const text = await page.getTextContent();
    for (const raw of text.items) {
      if (!("str" in raw) || !raw.str.includes(needle)) continue;
      const [, , , height, x, baselineY] = raw.transform;
      matches.push({
        page: p,
        xRatio: x / vp.width,
        topRatio: (vp.height - (baselineY + Math.abs(height || raw.height || 8))) / vp.height,
        pageCount: pdf.numPages,
      });
    }
  }
  return matches;
}

async function assertNoMeasureLinks(pdfBytes: Uint8Array) {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(pdfBytes) }).promise;
  for (let p = 0; p < pdf.numPages; p++) {
    const page = await pdf.getPage(p + 1);
    const annots = await page.getAnnotations();
    for (const ann of annots as { url?: string }[]) {
      assert.ok(!ann.url?.includes("orlina-measure.invalid"), `unexpected measure link on page ${p + 1}: ${ann.url}`);
    }
  }
}

test("renderDecisionPdf places the committee signature slot directly above its caption on both approved (multi-page) and rejected forms", async (t) => {
  if (!process.env.PDF_CHROMIUM_PATH) {
    t.skip("PDF_CHROMIUM_PATH not set");
    return;
  }

  // 1) Antragsannahme mit Anlage A + B (mehrseitig durch expliziten .page-break)
  const approvedBytes = await renderDecisionPdf({
    decision: "approved",
    number: "AN-2026-0099",
    title: "Sommerfest",
    applicant: "Alex Beispiel",
    decidedAt: new Date("2026-11-15T12:00:00Z"),
    items: [
      { position: 0, annex: "A", label: "Bühnentechnik", productName: "PA-Set", requestedCents: 25000, approvedCents: 25000, productUrl: "https://example.org/pa", offers: [], offerReason: null, budgetTitle: "1200 — Veranstaltungen" },
      { position: 1, annex: "B", label: "Getränke", productName: null, requestedCents: 5000, approvedCents: 5000, productUrl: null, offers: [], offerReason: null, budgetTitle: "1200 — Veranstaltungen" },
    ],
    applicantNote: "Bitte Quittungen je Titel trennen.",
    branding: { organization: "StuRa", logoPng: null },
  });
  await assertNoMeasureLinks(approvedBytes);
  const approvedPdf = await pdfjs.getDocument({ data: new Uint8Array(approvedBytes) }).promise;
  assert.ok(approvedPdf.numPages >= 2, "approved decision with annexes spans multiple pages");
  const approvedMeta = await approvedPdf.getMetadata();
  const approvedSlots = parseSignatureSlots((approvedMeta.info as { Custom?: Record<string, unknown> })?.Custom?.[ORLINA_SIGNATURE_SLOTS_KEY]);
  assert.equal(approvedSlots.length, 1);
  const approvedSlot = approvedSlots[0];
  assert.equal(approvedSlot.id, "committee");
  assert.equal(approvedSlot.label, "Unterschrift für das Gremium");
  const approvedCaptions = await findCaptionPosition(approvedBytes, "Unterschrift für das Gremium");
  assert.equal(approvedCaptions.length, 1);
  assert.equal(approvedSlot.page, approvedCaptions[0].page, "approved slot must sit on the exact page of its caption");
  assert.ok(Math.abs(approvedSlot.xRatio - approvedCaptions[0].xRatio) < 0.01, `approved slot x (${approvedSlot.xRatio}) must align with caption x (${approvedCaptions[0].xRatio})`);
  const approvedGap = approvedCaptions[0].topRatio - (approvedSlot.yRatio + approvedSlot.hRatio);
  assert.ok(approvedGap >= 0.002 && approvedGap <= 0.025, `approved slot must sit directly above caption line (gap=${approvedGap})`);

  // 2) Antragsablehnung (einseitig)
  const rejectedBytes = await renderDecisionPdf({
    decision: "rejected",
    number: "AN-2026-0100",
    title: "Abgelehnter Antrag",
    applicant: "Alex Beispiel",
    decidedAt: new Date("2026-11-15T12:00:00Z"),
    items: [],
    applicantNote: "Leider außerhalb der Förderkriterien.",
    branding: { organization: "StuRa", logoPng: null },
  });
  await assertNoMeasureLinks(rejectedBytes);
  const rejectedPdf = await pdfjs.getDocument({ data: new Uint8Array(rejectedBytes) }).promise;
  const rejectedMeta = await rejectedPdf.getMetadata();
  const rejectedSlots = parseSignatureSlots((rejectedMeta.info as { Custom?: Record<string, unknown> })?.Custom?.[ORLINA_SIGNATURE_SLOTS_KEY]);
  assert.equal(rejectedSlots.length, 1);
  const rejectedSlot = rejectedSlots[0];
  const rejectedCaptions = await findCaptionPosition(rejectedBytes, "Unterschrift für das Gremium");
  assert.equal(rejectedCaptions.length, 1);
  assert.equal(rejectedSlot.page, rejectedCaptions[0].page);
  assert.ok(Math.abs(rejectedSlot.xRatio - rejectedCaptions[0].xRatio) < 0.01);
  const rejectedGap = rejectedCaptions[0].topRatio - (rejectedSlot.yRatio + rejectedSlot.hRatio);
  assert.ok(rejectedGap >= 0.002 && rejectedGap <= 0.025, `rejected slot must sit directly above caption line (gap=${rejectedGap})`);
});

test("renderInstructionOrderPdf places speaker, finance and secondPlaceDate boxes accurately on single-page and multi-page forms", async (t) => {
  if (!process.env.PDF_CHROMIUM_PATH) {
    t.skip("PDF_CHROMIUM_PATH not set");
    return;
  }

  for (const variant of [
    { name: "single-page", data: sampleData },
    { name: "multi-page", data: { ...sampleData, purpose: Array.from({ length: 28 }, (_, i) => `Zeile ${i + 1}: Ausführlicher Verwendungszweck für die mehrseitige Anweisungsanordnung.`).join("\n") } },
  ]) {
    const rendered = await renderInstructionOrderPdf(variant.data);
    await assertNoMeasureLinks(rendered.bytes);
    const speakerSlot = rendered.signatureSlots.find((s) => s.id === "speaker")!;
    const financeSlot = rendered.signatureSlots.find((s) => s.id === "finance")!;
    const secondDate = rendered.secondPlaceDate[0]!;
    assert.ok(speakerSlot && financeSlot && secondDate, `${variant.name}: all slots present`);

    const speakerCaptions = await findCaptionPosition(rendered.bytes, "zuständige Sprecher*in");
    const financeCaptions = await findCaptionPosition(rendered.bytes, "zuständige Finanzreferent*in");
    const dateCaptions = await findCaptionPosition(rendered.bytes, "Ort, Datum");
    assert.equal(speakerCaptions.length, 1);
    assert.equal(financeCaptions.length, 1);
    assert.equal(dateCaptions.length, 2);
    if (variant.name === "multi-page") {
      assert.ok(speakerCaptions[0].page >= 1, "multi-page instruction order pushes signatures to page 2+");
    }

    // Sprecher*in
    assert.equal(speakerSlot.page, speakerCaptions[0].page, `${variant.name}: speaker page`);
    assert.ok(Math.abs(speakerSlot.xRatio - speakerCaptions[0].xRatio) < 0.01, `${variant.name}: speaker x`);
    const speakerGap = speakerCaptions[0].topRatio - (speakerSlot.yRatio + speakerSlot.hRatio);
    assert.ok(speakerGap >= 0.002 && speakerGap <= 0.025, `${variant.name}: speaker gap=${speakerGap}`);

    // Finanzreferent*in
    assert.equal(financeSlot.page, financeCaptions[0].page, `${variant.name}: finance page`);
    assert.ok(Math.abs(financeSlot.xRatio - financeCaptions[0].xRatio) < 0.01, `${variant.name}: finance x`);
    const financeGap = financeCaptions[0].topRatio - (financeSlot.yRatio + financeSlot.hRatio);
    assert.ok(financeGap >= 0.002 && financeGap <= 0.025, `${variant.name}: finance gap=${financeGap}`);

    // Zweites Ort-/Datumsfeld (in sampleData ist firstRole="speaker", also rechts bei finance)
    const rightDateCaption = dateCaptions.slice().sort((a, b) => a.xRatio - b.xRatio)[1];
    assert.equal(secondDate.page, rightDateCaption.page, `${variant.name}: secondDate page`);
    assert.ok(Math.abs(secondDate.xRatio - rightDateCaption.xRatio) < 0.01, `${variant.name}: secondDate x`);
    const dateGap = rightDateCaption.topRatio - (secondDate.yRatio + secondDate.hRatio);
    assert.ok(dateGap >= 0.0 && dateGap <= 0.02, `${variant.name}: secondDate gap=${dateGap}`);
  }
});

test("parseBudgetPlan handles optional davonId", () => {
  const parsed = parseBudgetPlan([
    { amount: "10,00", budgetTitle: "1200", accountId: 1, davonId: 42 },
    { amount: "5,00", budgetTitle: "1300", accountId: 1, davonId: null },
  ]);
  assert.deepEqual(parsed, [
    { amount: 1000, budgetTitle: "1200", accountId: 1, davonId: 42 },
    { amount: 500, budgetTitle: "1300", accountId: 1 },
  ]);
  assert.throws(() => parseBudgetPlan([{ amount: "10,00", budgetTitle: "1200", davonId: 0 }]), /davon/);
});
