// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Serverseitig erzeugte Anweisungsanordnung für das Kassenbuch.
 * Einheitliches Orlina-Brieflayout (DESIGN.md §9): optionales Instanz-Logo,
 * klare Faktenliste (ein Wert pro Zeile) und zwei Unterschriftsbereiche für
 * sachliche Richtigkeit (zuständige Sprecher*in) und rechnerische Richtigkeit
 * (zuständige Finanzreferent*in).
 *
 * Die Position des Ort-/Datumsfeldes der zweiten Unterschrift wird zusammen mit
 * dem PDF zurückgegeben, damit `generateCashbookPdf` dort ein schreibgeschütztes
 * AcroForm-Feld anlegen kann, das bei der zweiten Unterschrift inkrementell
 * gefüllt wird, ohne die erste kryptografische Signatur zu brechen.
 */
import { PDFDocument, StandardFonts, rgb, type PDFImage } from "pdf-lib";
import { renderPdfWithBoxes, withPdfFallback, type MeasuredPdfBox } from "@/lib/pdf-render/chromium";
import { FOOTER_LIFT_MM, PDF_COLORS, esc, escLines, htmlDocument, pdfRgb, pngDataUrl } from "@/lib/pdf-render/document";
import { embedSignatureSlots } from "@/lib/pdf-render/signature-slots";
import { PDF_TEMPLATE_FONT_FACES } from "@/lib/pdf-render/fonts.generated";
import { formatCents } from "@/lib/money";
import { groupIban } from "@/lib/application-portal/model";
import { winAnsiSafe, wrapText, type ReceiptBranding } from "@/lib/pdf";
import type { SignatureSlot } from "@/lib/pdf-signature-slots";
import type { CashbookRole } from "@/lib/cashbook-types";

export type InstructionOrderPdfData = {
  accountName: string;
  accountIban: string | null;
  cashbookName: string;
  number: string;
  budgetTitleLabel: string;
  amount: number;
  holder: string;
  iban: string;
  bank: string;
  purpose: string;
  firstRole: CashbookRole;
  firstPlaceDate: string;
  branding: ReceiptBranding;
};

export type RenderedInstructionOrder = {
  bytes: Uint8Array;
  secondPlaceDate: MeasuredPdfBox[];
  signatureSlots: SignatureSlot[];
};

const CSS = `
  .intro{margin-top:14pt;font-size:10pt;line-height:1.55;color:${PDF_COLORS.ink}}
  .intro strong{font-weight:600}
  .facts.transfer{grid-template-columns:42mm 1fr}
  .facts.transfer .amount-val{font-size:12pt;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
  .sig-intro{font-size:9pt;line-height:1.48;color:${PDF_COLORS.secondary};margin-bottom:12pt}
  .sig-grid{display:grid;grid-template-columns:1fr 1fr;gap:12mm;align-items:start}
  .sig-box{border:.5pt solid ${PDF_COLORS.hairline};border-radius:6pt;padding:10pt 12pt;background:#fff}
  .sig-box .eyebrow{margin-bottom:8pt}
  .place-date-slot{min-height:20pt;height:20pt;display:flex;align-items:flex-end;padding:2pt 2pt 3pt;border-bottom:.5pt solid ${PDF_COLORS.rule};font-size:9.5pt;color:${PDF_COLORS.ink}}
  .field-caption{margin-top:3pt;font-size:7.5pt;color:${PDF_COLORS.muted}}
  .sig-space{height:54pt;margin:5pt 0 5pt}
  .sig-line{border-top:.75pt solid ${PDF_COLORS.ink};padding-top:4pt}
  .sig-role{font-size:9pt;font-weight:600;color:${PDF_COLORS.ink}}
  .sig-sub{font-size:7.5pt;color:${PDF_COLORS.muted}}
`;

function letterhead(branding: ReceiptBranding): string {
  const logo = pngDataUrl(branding.logoPng);
  return `<div class="letterhead"><div class="org">${esc(branding.organization?.trim() || "Orlina")}</div>${logo ? `<img src="${logo}" alt="">` : ""}</div>`;
}

function footer(left: string, marginX = 18): string {
  return `<style>${PDF_TEMPLATE_FONT_FACES}</style><div style="width:100%;margin:0 ${marginX}mm ${FOOTER_LIFT_MM}mm;padding-top:2.5mm;border-top:0.5pt solid ${PDF_COLORS.rule};display:flex;justify-content:space-between;font-family:'IBM Plex Sans',Helvetica,Arial,sans-serif;font-size:7pt;color:${PDF_COLORS.muted}"><span>${esc(left)}</span><span>Seite <span class="pageNumber"></span> von <span class="totalPages"></span></span></div>`;
}

function formatFromAccountText(accountName: string, accountIban: string | null): string {
  const iban = accountIban?.trim() ? groupIban(accountIban) : "";
  return iban ? `${accountName}\nIBAN: ${iban}` : accountName;
}

/** HTML der Anweisungsanordnung (einheitlich mit den übrigen Orlina-Formularen). */
export function instructionOrderHtml(data: InstructionOrderPdfData): string {
  const accountDisplay = data.accountName.trim() || data.cashbookName;
  const fromAccountHtml = data.accountIban?.trim()
    ? `${esc(accountDisplay)}<br><span class="mono secondary">IBAN: ${esc(groupIban(data.accountIban))}</span>`
    : esc(accountDisplay);

  const speakerPlaceDate = data.firstRole === "speaker" ? data.firstPlaceDate : "";
  const financePlaceDate = data.firstRole === "finance" ? data.firstPlaceDate : "";
  const speakerId = data.firstRole === "speaker" ? "first-place-date" : "second-place-date";
  const financeId = data.firstRole === "finance" ? "first-place-date" : "second-place-date";

  const rows: [string, string][] = [
    ["Betrag", `<span class="amount-val">${esc(formatCents(data.amount))}</span>`],
    ["An (Kontoinhaber)", esc(data.holder || "—")],
    ["IBAN", `<span class="mono">${esc(data.iban ? groupIban(data.iban) : "—")}</span>`],
    ["Bank", esc(data.bank.trim() || "—")],
    ["Vom Konto", fromAccountHtml],
    ["Verwendungszweck", escLines(data.purpose.trim() || "—")],
  ];

  const body = `
    ${letterhead(data.branding)}
    <div class="doc-top">
      <div>
        <h1 style="margin-top:0">Anweisungsanordnung</h1>
        <p class="lede" style="margin-top:4pt">Zahlungsanweisung an die Bürokraft</p>
      </div>
      <dl class="infoblock card paper">
        <dt>Antrag / Geschäftsbedarf</dt><dd class="mono">${esc(data.number || "—")}</dd>
        <dt>Haushaltstitel</dt><dd>${esc(data.budgetTitleLabel || "—")}</dd>
        <dt>Kassenbuch</dt><dd>${esc(data.cashbookName)}</dd>
      </dl>
    </div>

    <p class="intro">Hiermit weisen die unterzeichnenden Personen die Bürokraft an, folgende Überweisung durchzuführen. Das Geld wird vom Konto <strong>${esc(accountDisplay)}</strong> gezahlt.</p>

    <div class="section-title"><h2>Informationen zur Überweisung</h2></div>
    <dl class="facts transfer">
      ${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`).join("")}
    </dl>

    <div class="avoid">
      <div class="section-title"><h2>Unterschriften</h2></div>
      <p class="sig-intro">Die Unterschriften werden für die sachliche Richtigkeit und die rechnerische Richtigkeit geleistet.</p>
      <div class="sig-grid">
        <div class="sig-box">
          <div class="eyebrow">Sachliche Richtigkeit</div>
          <div id="${speakerId}" class="place-date-slot">${esc(speakerPlaceDate)}</div>
          <div class="field-caption">Ort, Datum</div>
          <div id="sig-slot-speaker" class="sig-space"></div>
          <div class="sig-line">
            <div class="sig-role">zuständige Sprecher*in</div>
            <div class="sig-sub">Unterschrift</div>
          </div>
        </div>
        <div class="sig-box">
          <div class="eyebrow">Rechnerische Richtigkeit</div>
          <div id="${financeId}" class="place-date-slot">${esc(financePlaceDate)}</div>
          <div class="field-caption">Ort, Datum</div>
          <div id="sig-slot-finance" class="sig-space"></div>
          <div class="sig-line">
            <div class="sig-role">zuständige Finanzreferent*in</div>
            <div class="sig-sub">Unterschrift</div>
          </div>
        </div>
      </div>
    </div>
  `;

  return htmlDocument({
    title: `Anweisungsanordnung ${data.number || ""}`.trim(),
    css: CSS,
    body,
  });
}

/** pdf-lib-Ausweichweg (z. B. ohne Chromium oder bei PDF_RENDERER=legacy). */
async function legacyRenderInstructionOrderPdf(data: InstructionOrderPdfData): Promise<RenderedInstructionOrder> {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28;
  const H = 841.89;
  const left = 51;
  const right = W - 51;
  const width = right - left;
  const ink = rgb(...pdfRgb("ink"));
  const secondary = rgb(...pdfRgb("secondary"));
  const muted = rgb(...pdfRgb("muted"));
  const rule = rgb(...pdfRgb("rule"));
  const hairline = rgb(...pdfRgb("hairline"));
  const strong = rgb(...pdfRgb("strong"));
  const paper = rgb(...pdfRgb("paper"));

  let page = doc.addPage([W, H]);
  let pageIndex = 0;
  let y = H - 54;

  // Briefkopf
  const organization = winAnsiSafe(data.branding.organization?.trim() || "Orlina");
  let logo: PDFImage | undefined;
  if (data.branding.logoPng) {
    try {
      logo = await doc.embedPng(Buffer.from(data.branding.logoPng, "base64"));
    } catch {
      logo = undefined;
    }
  }
  const nameLines = wrapText(organization, bold, 12, logo ? width - 125 : width);
  let nameY = H - 62;
  for (const line of nameLines) {
    page.drawText(line, { x: left, y: nameY, size: 12, font: bold, color: ink });
    nameY -= 15;
  }
  if (logo) {
    const size = logo.scaleToFit(105, 48);
    page.drawImage(logo, { x: right - size.width, y: H - 52 - size.height, width: size.width, height: size.height });
  }
  const headerBottom = Math.min(H - 108, nameY - 12);
  page.drawLine({ start: { x: left, y: headerBottom }, end: { x: right, y: headerBottom }, thickness: 0.6, color: rule });

  // Titel + Infoblock
  y = headerBottom - 28;
  page.drawText("Anweisungsanordnung", { x: left, y, size: 20, font: bold, color: ink });
  page.drawText(winAnsiSafe("Zahlungsanweisung an die Bürokraft"), { x: left, y: y - 16, size: 10, font: regular, color: secondary });

  const infoW = 180;
  const infoX = right - infoW;
  const infoTop = headerBottom - 12;
  const infoRows: [string, string][] = [
    ["Antrag / Geschäftsbedarf", data.number || "—"],
    ["Haushaltstitel", data.budgetTitleLabel || "—"],
    ["Kassenbuch", data.cashbookName],
  ];
  let infoH = 12;
  const wrappedInfo = infoRows.map(([k, v]) => {
    const lines = wrapText(winAnsiSafe(v), regular, 8.5, infoW - 18);
    infoH += 10 + lines.length * 11 + 6;
    return [k, lines] as const;
  });
  page.drawRectangle({ x: infoX, y: infoTop - infoH, width: infoW, height: infoH, color: paper, borderColor: hairline, borderWidth: 0.6 });
  let iy = infoTop - 13;
  for (const [k, lines] of wrappedInfo) {
    page.drawText(winAnsiSafe(k), { x: infoX + 9, y: iy, size: 7.5, font: regular, color: muted });
    iy -= 10;
    for (const line of lines) {
      page.drawText(line, { x: infoX + 9, y: iy, size: 8.5, font: regular, color: ink });
      iy -= 11;
    }
    iy -= 5;
  }

  // Einleitungstext
  const accountDisplay = data.accountName.trim() || data.cashbookName;
  y = Math.min(y - 38, infoTop - infoH - 18);
  const intro = `Hiermit weisen die unterzeichnenden Personen die Bürokraft an, folgende Überweisung durchzuführen. Das Geld wird vom Konto ${accountDisplay} gezahlt.`;
  for (const line of wrapText(winAnsiSafe(intro), regular, 9.5, width)) {
    page.drawText(line, { x: left, y, size: 9.5, font: regular, color: ink });
    y -= 14;
  }

  // Abschnitt: Informationen zur Überweisung
  y -= 12;
  page.drawText(winAnsiSafe("Informationen zur Überweisung"), { x: left, y, size: 12, font: bold, color: ink });
  y -= 6;
  page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 0.75, color: strong });
  y -= 14;

  const labelW = 125;
  const valueX = left + labelW;
  const valueW = width - labelW;
  const transferRows: [string, string, boolean][] = [
    ["Betrag", formatCents(data.amount), true],
    ["An (Kontoinhaber)", data.holder || "—", false],
    ["IBAN", data.iban ? groupIban(data.iban) : "—", false],
    ["Bank", data.bank.trim() || "—", false],
    ["Vom Konto", formatFromAccountText(accountDisplay, data.accountIban), false],
    ["Verwendungszweck", data.purpose.trim() || "—", false],
  ];

  for (const [label, rawValue, emphasize] of transferRows) {
    const font = emphasize ? bold : regular;
    const size = emphasize ? 11 : 9.5;
    const lines = winAnsiSafe(rawValue, { keepNewlines: true })
      .split("\n")
      .flatMap((paragraph) => wrapText(paragraph, font, size, valueW));
    const rowH = Math.max(18, lines.length * (size * 1.4) + 6);
    if (y - rowH < 90) {
      page = doc.addPage([W, H]);
      pageIndex++;
      y = H - 60;
    }
    page.drawText(winAnsiSafe(label), { x: left, y, size: 8, font: regular, color: muted });
    let vy = y;
    for (const line of lines) {
      page.drawText(line, { x: valueX, y: vy, size, font, color: ink });
      vy -= size * 1.4;
    }
    const lineY = Math.min(y - 10, vy + 4);
    page.drawLine({ start: { x: left, y: lineY }, end: { x: right, y: lineY }, thickness: 0.5, color: hairline });
    y = lineY - 14;
  }

  // Unterschriftenbereich (bei Bedarf auf Folgeseite, bleibt zusammen)
  const sigSectionH = 185;
  if (y - sigSectionH < 64) {
    page = doc.addPage([W, H]);
    pageIndex++;
    y = H - 60;
  }
  y -= 6;
  page.drawText("Unterschriften", { x: left, y, size: 12, font: bold, color: ink });
  y -= 6;
  page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 0.75, color: strong });
  y -= 14;
  page.drawText(winAnsiSafe("Die Unterschriften werden für die sachliche Richtigkeit und die rechnerische Richtigkeit geleistet."), {
    x: left,
    y,
    size: 8.5,
    font: regular,
    color: secondary,
  });
  y -= 16;

  const gap = 24;
  const colW = (width - gap) / 2;
  const boxH = 132;
  const boxBottom = y - boxH;
  const cols: { role: CashbookRole; x: number; heading: string; caption: string }[] = [
    { role: "speaker", x: left, heading: "SACHLICHE RICHTIGKEIT", caption: "zuständige Sprecher*in" },
    { role: "finance", x: left + colW + gap, heading: "RECHNERISCHE RICHTIGKEIT", caption: "zuständige Finanzreferent*in" },
  ];

  let secondBox: MeasuredPdfBox | null = null;
  const signatureSlots: SignatureSlot[] = [];
  for (const col of cols) {
    page.drawRectangle({ x: col.x, y: boxBottom, width: colW, height: boxH, borderColor: hairline, borderWidth: 0.6 });
    const innerX = col.x + 10;
    const innerW = colW - 20;
    page.drawText(col.heading, { x: innerX, y: y - 16, size: 7, font: bold, color: secondary });

    const pdBottom = y - 42;
    const pdHeight = 18;
    page.drawLine({ start: { x: innerX, y: pdBottom }, end: { x: innerX + innerW, y: pdBottom }, thickness: 0.5, color: rule });
    if (col.role === data.firstRole) {
      if (data.firstPlaceDate) {
        page.drawText(winAnsiSafe(data.firstPlaceDate), { x: innerX + 1, y: pdBottom + 4, size: 9.5, font: regular, color: ink });
      }
    } else {
      secondBox = {
        page: pageIndex,
        xRatio: innerX / W,
        yRatio: (H - (pdBottom + pdHeight)) / H,
        wRatio: innerW / W,
        hRatio: pdHeight / H,
      };
    }
    page.drawText("Ort, Datum", { x: innerX, y: pdBottom - 10, size: 7.5, font: regular, color: muted });

    const sigLineY = boxBottom + 26;
    const sigSlotBottom = sigLineY + 4;
    const sigSlotHeight = Math.max(36, pdBottom - 16 - sigSlotBottom);
    signatureSlots.push({
      id: col.role,
      label: col.caption,
      page: pageIndex,
      xRatio: innerX / W,
      yRatio: (H - (sigSlotBottom + sigSlotHeight)) / H,
      wRatio: innerW / W,
      hRatio: sigSlotHeight / H,
    });
    page.drawLine({ start: { x: innerX, y: sigLineY }, end: { x: innerX + innerW, y: sigLineY }, thickness: 0.75, color: ink });
    page.drawText(winAnsiSafe(col.caption), { x: innerX, y: sigLineY - 12, size: 8.5, font: bold, color: ink });
    page.drawText("Unterschrift", { x: innerX, y: sigLineY - 22, size: 7.5, font: regular, color: muted });
  }

  // Fußzeile
  const totalPages = doc.getPageCount();
  doc.getPages().forEach((p, idx) => {
    p.drawLine({ start: { x: left, y: 48 }, end: { x: right, y: 48 }, thickness: 0.5, color: rule });
    p.drawText(winAnsiSafe(`Anweisungsanordnung ${data.number || ""}`.trim()), { x: left, y: 32, size: 7.5, font: regular, color: muted });
    const label = `Seite ${idx + 1} von ${totalPages}`;
    p.drawText(label, { x: right - regular.widthOfTextAtSize(label, 7.5), y: 32, size: 7.5, font: regular, color: muted });
  });

  doc.setTitle(`Anweisungsanordnung ${data.number || ""}`.trim());
  doc.setAuthor(data.branding.organization?.trim() || "Orlina");
  doc.setCreator("Orlina");
  doc.setProducer("Orlina");
  embedSignatureSlots(doc, signatureSlots);
  return {
    bytes: await doc.save({ useObjectStreams: false }),
    secondPlaceDate: secondBox ? [secondBox] : [],
    signatureSlots,
  };
}

/** Erzeugt die Anweisungsanordnung (Chromium, mit pdf-lib-Ausweichweg). */
export async function renderInstructionOrderPdf(data: InstructionOrderPdfData): Promise<RenderedInstructionOrder> {
  const title = `Anweisungsanordnung ${data.number || ""}`.trim();
  return withPdfFallback(
    async () => {
      const { pdf, boxes } = await renderPdfWithBoxes(
        instructionOrderHtml(data),
        ["#second-place-date", "#sig-slot-speaker", "#sig-slot-finance"],
        {
          margin: { top: 18, right: 18, bottom: 20, left: 18 },
          headerTemplate: "<span></span>",
          footerTemplate: footer(title),
          metadata: { title, author: data.branding.organization?.trim() || "Orlina" },
        },
      );
      const box = boxes["#second-place-date"];
      if (!box) throw new Error("Das Ort-/Datumsfeld der zweiten Unterschrift konnte nicht vermessen werden.");
      const signatureSlots: SignatureSlot[] = [];
      if (boxes["#sig-slot-speaker"]) signatureSlots.push({ id: "speaker", label: "zuständige Sprecher*in", ...boxes["#sig-slot-speaker"] });
      if (boxes["#sig-slot-finance"]) signatureSlots.push({ id: "finance", label: "zuständige Finanzreferent*in", ...boxes["#sig-slot-finance"] });
      const doc = await PDFDocument.load(pdf, { updateMetadata: false });
      embedSignatureSlots(doc, signatureSlots);
      return {
        bytes: await doc.save({ useObjectStreams: false }),
        secondPlaceDate: [box],
        signatureSlots,
      };
    },
    () => legacyRenderInstructionOrderPdf(data),
    "Anweisungsanordnung",
  );
}
