// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// PDFs des Antragsportals (docs/ANTRAGSPORTAL_PLAN.md): gebündelter Finanzantrag
// (Vorschau und Endfassung), Antragsbescheid und Entwurfslink. Nur Chromium.
import QRCode from "qrcode";
import { PDFDocument } from "pdf-lib";
import { renderPdf, renderPdfWithBoxes } from "@/lib/pdf-render/chromium";
import { FOOTER_LIFT_MM, PDF_COLORS, esc, escLines, htmlDocument, pngDataUrl, safeHref } from "@/lib/pdf-render/document";
import { embedSignatureSlots } from "@/lib/pdf-render/signature-slots";
import { PDF_TEMPLATE_FONT_FACES } from "@/lib/pdf-render/fonts.generated";
import { formatCents } from "@/lib/money";
import { REMAINDER_NOTICE, groupIban } from "@/lib/application-portal/model";
import { RECEIPT_TITLE_NOTICE } from "@/lib/application-portal/item-plan";
import type { ReceiptBranding } from "@/lib/pdf";

/** `budgetTitle`: eingeplanter Haushaltstitel der Position („Nummer — Bezeichnung“), nur im Annahmebescheid. */
export type PdfItem = { position: number; annex: "A" | "B"; label: string; productName: string | null; requestedCents: number; approvedCents?: number | null; productUrl: string | null; offers: { url: string; priceCents: number }[]; offerReason: string | null; budgetTitle?: string | null };
export type ApplicationPdfData = {
  preview: boolean;
  number: string | null;
  version: number;
  submittedAt: Date | null;
  locationName: string;
  applicant: { name: string; email: string };
  event: { title: string; date: string; place: string; participants: number | null; description: string };
  items: PdfItem[];
  payee: { holder: string; iban: string; bank: string; reason: string } | null;
  declaration: string[];
  declarationVersion: number;
  studentCard: { name: string; sha256: string } | null;
  sealFingerprint: string | null;
  verifyUrl: string;
  supersedes: { version: number; submittedAt: Date; sha256: string | null } | null;
  branding: ReceiptBranding;
};

const dateDe = (value: string) => { const [y, m, d] = value.split("-"); return y && m && d ? `${d}.${m}.${y}` : value; };
const dateTimeDe = (value: Date) => value.toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "long", timeStyle: "short" });
const link = (url: string | null) => { if (!url) return "—"; const href = safeHref(url); return href ? `<a href="${esc(href)}">${esc(url)}</a>` : esc(url); };
const sum = (items: PdfItem[], key: "requestedCents" | "approvedCents" = "requestedCents") => items.reduce((total, item) => total + (item[key] ?? 0), 0);

const CSS = `
  /* Briefkopf (.letterhead), Titelzeile (.doc-top) und Infoblock (.infoblock) aus BASE_CSS, gemeinsam mit der Empfangsbestätigung. */
  .description{white-space:pre-wrap;font-size:9.5pt;line-height:1.55;margin-top:4pt}
  table.data td.amount,table.data th.amount{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
  table.data td.title-cell{font-size:8.5pt;line-height:1.4;color:${PDF_COLORS.secondary};max-width:48mm}
  table.data td.idx{width:9mm;color:${PDF_COLORS.muted};font-variant-numeric:tabular-nums}
  table.data tr.subtotal td{font-weight:600;color:${PDF_COLORS.ink}}
  table.data tr.subtotal,table.data tr.total{break-before:avoid}
  table.data tr.total td{color:${PDF_COLORS.ink}}
  /* Bei kollabierten Rahmen gewinnt sonst die Haarlinie der Zeile darüber. */
  table.data tr:not(.subtotal):has(+tr.subtotal) td{border-bottom:.75pt solid ${PDF_COLORS.strong}}
  table.data tr:has(+tr.total) td{border-bottom:1pt solid ${PDF_COLORS.ink}}
  .item{break-inside:avoid;border:.5pt solid ${PDF_COLORS.hairline};border-radius:6pt;padding:9pt 12pt;margin-top:8pt}
  table.data+.item{margin-top:14pt}
  .item h3{display:flex;justify-content:space-between;align-items:baseline;gap:10pt}
  .item h3 .num{font-weight:700;letter-spacing:-.01em}
  .item .links{margin-top:6pt;padding-top:6pt;border-top:.5pt solid ${PDF_COLORS.hairline};font-size:8.5pt;word-break:break-all}
  .item .links div+div{margin-top:4pt}
  .subhead{margin-top:16pt;margin-bottom:6pt}
  .stamp{margin-top:16pt;padding:10pt 12pt;border:.5pt solid ${PDF_COLORS.brandLight};background:${PDF_COLORS.brandWash};color:${PDF_COLORS.brandInk};border-radius:6pt;break-inside:avoid;font-size:9pt;line-height:1.5}
  .stamp strong{font-weight:600}
  .stamp.preview{border-color:${PDF_COLORS.warningRule};background:${PDF_COLORS.warningWash};color:${PDF_COLORS.warningInk}}
  .watermark{position:fixed;top:45%;left:0;right:0;text-align:center;font-size:72pt;font-weight:700;letter-spacing:-.02em;color:${PDF_COLORS.warning};opacity:.09;transform:rotate(-30deg);z-index:-1}
  .declaration p{margin-top:6pt;font-size:9pt;line-height:1.5}
  .declaration p:first-child{margin-top:0}
  .remainder{margin-top:10pt;font-size:10pt;line-height:1.45;font-weight:700;color:${PDF_COLORS.danger};break-inside:avoid}
  .fingerprint{font-size:7pt;letter-spacing:.02em;font-variant-numeric:tabular-nums;color:${PDF_COLORS.secondary};word-break:break-all}
  .signature-block{margin-top:20pt;width:82mm}
  .signature-slot{height:54pt;margin-bottom:5pt}
  .signature-caption{border-top:.75pt solid ${PDF_COLORS.ink};padding-top:4pt;font-size:8pt;color:${PDF_COLORS.muted}}
  .decision{margin-top:16pt;padding:11pt 14pt;border-radius:6pt;font-size:12.5pt;font-weight:700;letter-spacing:-.012em;display:flex;align-items:center;gap:9pt}
  .decision::before{content:"";flex:none;width:8pt;height:8pt;border-radius:99pt;background:currentColor}
  .decision.approved{background:${PDF_COLORS.successWash};border:.5pt solid ${PDF_COLORS.successRule};color:${PDF_COLORS.successInk}}
  .decision.approved::before{background:${PDF_COLORS.success}}
  .decision.rejected{background:${PDF_COLORS.dangerWash};border:.5pt solid ${PDF_COLORS.dangerRule};color:${PDF_COLORS.dangerInk}}
  .decision.rejected::before{background:${PDF_COLORS.danger}}
  .note{white-space:pre-wrap;margin-top:4pt}
  .qr{width:30mm;padding:2mm;background:#fff;border:.5pt solid ${PDF_COLORS.hairline};border-radius:4pt}
  .qr svg{width:100%;height:auto;display:block}
`;

function letterhead(branding: ReceiptBranding) {
  const logo = pngDataUrl(branding.logoPng);
  return `<div class="letterhead"><div class="org">${esc(branding.organization?.trim() || "Orlina")}</div>${logo ? `<img src="${logo}" alt="">` : ""}</div>`;
}

function footer(left: string, marginX = 18) {
  return `<style>${PDF_TEMPLATE_FONT_FACES}</style><div style="width:100%;margin:0 ${marginX}mm ${FOOTER_LIFT_MM}mm;padding-top:2.5mm;border-top:0.5pt solid ${PDF_COLORS.rule};display:flex;justify-content:space-between;font-family:'IBM Plex Sans',Helvetica,Arial,sans-serif;font-size:7pt;color:${PDF_COLORS.muted}"><span>${esc(left)}</span><span>Seite <span class="pageNumber"></span> von <span class="totalPages"></span></span></div>`;
}

function overviewTable(items: PdfItem[], withApproved: boolean, withTitles = false) {
  const a = items.filter((item) => item.annex === "A"), b = items.filter((item) => item.annex === "B");
  const head = `<tr><th>Nr.</th><th>Kostenposition</th><th>Anlage</th>${withTitles ? "<th>Haushaltstitel</th>" : ""}<th class="amount">${withApproved ? "Beantragt" : "Betrag"}</th>${withApproved ? `<th class="amount">Genehmigt</th>` : ""}</tr>`;
  const approved = (item: PdfItem) => item.approvedCents == null ? "—" : formatCents(item.approvedCents);
  const title = (item: PdfItem) => `<td class="title-cell">${item.budgetTitle ? esc(item.budgetTitle) : "—"}</td>`;
  const rows = items.map((item, index) => `<tr><td class="idx">${index + 1}</td><td>${esc(item.label)}</td><td>Anlage ${item.annex}</td>${withTitles ? title(item) : ""}<td class="amount">${formatCents(item.requestedCents)}</td>${withApproved ? `<td class="amount">${approved(item)}</td>` : ""}</tr>`).join("");
  const total = (label: string, list: PdfItem[], kind = "subtotal") => `<tr class="${kind}"><td></td><td colspan="${withTitles ? 3 : 2}">${esc(label)}</td><td class="amount">${formatCents(sum(list))}</td>${withApproved ? `<td class="amount">${formatCents(sum(list, "approvedCents"))}</td>` : ""}</tr>`;
  return `<table class="data"><thead>${head}</thead><tbody>${rows}${a.length ? total("Summe Anlage A (Kauf auf Rechnung)", a) : ""}${b.length ? total("Summe Anlage B (Kauf auf Quittung)", b) : ""}${total("Gesamtsumme", items, "total")}</tbody></table>`;
}

function annexTable(items: PdfItem[], withApproved: boolean) {
  const head = `<tr><th>Nr.</th><th>Kostenposition</th><th class="amount">${withApproved ? "Beantragt" : "Betrag"}</th>${withApproved ? `<th class="amount">Genehmigt</th>` : ""}</tr>`;
  const rows = items.map((item, index) => `<tr><td class="idx">${index + 1}</td><td>${esc(item.label)}${item.productName ? `<div class="small muted">${esc(item.productName)}</div>` : ""}</td><td class="amount">${formatCents(item.requestedCents)}</td>${withApproved ? `<td class="amount">${item.approvedCents == null ? "—" : formatCents(item.approvedCents)}</td>` : ""}</tr>`).join("");
  return `<table class="data"><thead>${head}</thead><tbody>${rows}<tr class="total"><td></td><td>Summe</td><td class="amount">${formatCents(sum(items))}</td>${withApproved ? `<td class="amount">${formatCents(sum(items, "approvedCents"))}</td>` : ""}</tr></tbody></table>`;
}

/** Gebündelter Finanzantrag: Antrag, Gesamtübersicht, Anlage A, Anlage B, Erklärung. */
export async function renderApplicationPdf(data: ApplicationPdfData): Promise<Uint8Array> {
  const label = data.preview ? "Entwurf eines Finanzantrags" : `Finanzantrag ${data.number ?? ""} · Fassung ${data.version}`;
  return renderPdf(applicationHtml(data), {
    margin: { top: 18, right: 18, bottom: 20, left: 18 }, headerTemplate: "<span></span>", footerTemplate: footer(label),
    metadata: { title: data.preview ? "Entwurf Finanzantrag" : `Finanzantrag ${data.number ?? ""}`.trim(), author: data.branding.organization || "Orlina" },
  });
}

/** HTML des Finanzantrags (auch für visuelle Prüfungen). */
export function applicationHtml(data: ApplicationPdfData): string {
  const a = data.items.filter((item) => item.annex === "A"), b = data.items.filter((item) => item.annex === "B");
  const facts = (rows: [string, string][]) => `<dl class="facts">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`).join("")}</dl>`;
  const annexA = a.length ? `<div class="page-break"></div><div class="section-title"><h2>Anlage A – Kauf auf Rechnung durch den StuRa</h2><span class="meta">${a.length} Position(en)</span></div>
    ${annexTable(a, false)}
    ${a.map((item, index) => `<div class="item"><h3><span>${index + 1}. ${esc(item.label)}</span><span class="num">${formatCents(item.requestedCents)}</span></h3>
      ${item.productName ? `<p class="small">Produkt: ${esc(item.productName)}</p>` : ""}
      <div class="links"><div><span class="label">Produktlink</span><br>${link(item.productUrl)}</div>
      ${item.offers.map((offer, offerIndex) => `<div><span class="label">Vergleichsangebot ${offerIndex + 1} · ${formatCents(offer.priceCents)}</span><br>${link(offer.url)}</div>`).join("")}</div>
      ${item.offerReason ? `<p class="small" style="margin-top:4pt"><span class="label">Begründung der Auswahl</span><br>${escLines(item.offerReason)}</p>` : ""}</div>`).join("")}` : "";
  const annexB = b.length && data.payee ? `<div class="page-break"></div><div class="section-title"><h2>Anlage B – Kauf auf Quittung</h2><span class="meta">${b.length} Position(en)</span></div>
    ${annexTable(b, false)}
    <h3 class="subhead">Überweisung der Erstattung</h3>
    ${facts([["Kontoinhaber", esc(data.payee.holder)], ["IBAN", `<span class="mono">${esc(groupIban(data.payee.iban))}</span>`], ["Bank", esc(data.payee.bank)], ["Betrag", formatCents(sum(b))], ["Begründung", escLines(data.payee.reason)]])}` : "";
  const stamp = data.preview
    ? `<div class="stamp preview"><strong>Entwurf – noch nicht eingereicht.</strong> Prüfe alle Angaben. Erst mit „Verbindlich einreichen“ wird der Antrag gestellt; dann erhält er eine Antragsnummer und das Siegel.</div>`
    : `<div class="stamp"><strong>Verbindlich eingereicht${data.submittedAt ? ` am ${esc(dateTimeDe(data.submittedAt))}` : ""}</strong> mit Bestätigung der Richtigkeit (Erklärung Version ${data.declarationVersion}).
      ${data.supersedes ? `<p style="margin-top:4pt">Ersetzt Fassung ${data.supersedes.version} vom ${esc(dateTimeDe(data.supersedes.submittedAt))}${data.supersedes.sha256 ? ` (SHA-256 <span class="fingerprint">${esc(data.supersedes.sha256)}</span>)` : ""}.</p>` : ""}
      ${data.sealFingerprint ? `<p style="margin-top:4pt">Dieses Dokument ist mit einem Siegel gegen Änderungen geschützt. Fingerabdruck des Siegelzertifikats (SHA-256): <span class="fingerprint">${esc(data.sealFingerprint)}</span>. Prüfen unter ${link(data.verifyUrl)}.</p>` : `<p style="margin-top:4pt">Prüfen unter ${link(data.verifyUrl)}.</p>`}</div>`;
  const body = `${data.preview ? `<div class="watermark">ENTWURF</div>` : ""}
    ${letterhead(data.branding)}
    <div class="doc-top"><div><h1 style="margin-top:0">Finanzantrag</h1><p class="lede" style="margin-top:4pt">${esc(data.event.title)}</p></div>
      <dl class="infoblock card paper"><dt>Antragsnummer</dt><dd class="mono">${esc(data.number ?? (data.preview ? "wird bei Einreichung vergeben" : "—"))}</dd><dt>Fassung</dt><dd>${data.version}</dd><dt>Eingegangen am</dt><dd>${data.submittedAt ? esc(dateTimeDe(data.submittedAt)) : "—"}</dd><dt>Standort</dt><dd>${esc(data.locationName)}</dd></dl></div>
    <div class="section-title"><h2>Antragsteller/in</h2></div>
    ${facts([["Name", esc(data.applicant.name)], ["E-Mail", esc(data.applicant.email)]])}
    <div class="section-title"><h2>Antragsgegenstand</h2></div>
    ${facts([["Name", esc(data.event.title)], ...(data.event.date ? [["Datum der Veranstaltung", esc(dateDe(data.event.date))] as [string, string]] : []), ["Ort", esc(data.event.place)], ...(data.event.participants ? [["Erwartete Teilnehmerzahl", esc(data.event.participants)] as [string, string]] : [])])}
    <h3 class="subhead" style="margin-top:12pt;margin-bottom:0">Beschreibung</h3><div class="description">${esc(data.event.description)}</div>
    <div class="section-title"><h2>Gesamtübersicht</h2><span class="meta">${data.items.length} Position(en)</span></div>
    ${overviewTable(data.items, false)}
    ${annexA}${annexB}
    <div class="section-title"><h2>Erklärung</h2></div>
    <div class="declaration">${data.declaration.map((paragraph) => paragraph.startsWith("**") ? `<p><strong>${escLines(paragraph.replace(/\*\*/g, ""))}</strong></p>` : `<p>${escLines(paragraph)}</p>`).join("")}</div>
    <p class="remainder">${esc(REMAINDER_NOTICE)}</p>
    ${data.studentCard ? `<p class="small muted" style="margin-top:8pt">Studierendenausweis hochgeladen (${esc(data.studentCard.name)}), SHA-256 <span class="fingerprint">${esc(data.studentCard.sha256)}</span></p>` : ""}
    ${stamp}`;
  return htmlDocument({ title: "Finanzantrag", css: CSS, body });
}

export type DecisionPdfData = {
  decision: "approved" | "rejected";
  number: string | null;
  title: string;
  applicant: string;
  decidedAt: Date;
  items: PdfItem[];
  applicantNote: string | null;
  branding: ReceiptBranding;
};

/** Antragsbescheid: Annahme mit Tabellen oder Ablehnung mit Text und Hinweis. */
export async function renderDecisionPdf(data: DecisionPdfData): Promise<Uint8Array> {
  const label = `${data.decision === "approved" ? "Antragsannahme" : "Antragsablehnung"} ${data.number ?? ""}`.trim();
  const { pdf, boxes } = await renderPdfWithBoxes(decisionHtml(data), ["#sig-slot-committee"], {
    margin: { top: 18, right: 18, bottom: 20, left: 18 }, headerTemplate: "<span></span>", footerTemplate: footer(label),
    metadata: { title: label, author: data.branding.organization || "Orlina" },
  });
  const slot = boxes["#sig-slot-committee"];
  if (!slot) return pdf;
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  embedSignatureSlots(doc, [{ id: "committee", label: "Unterschrift für das Gremium", ...slot }]);
  return doc.save({ useObjectStreams: false });
}

/** HTML des Antragsbescheids (auch für visuelle Prüfungen). */
export function decisionHtml(data: DecisionPdfData): string {
  const approved = data.decision === "approved";
  const a = data.items.filter((item) => item.annex === "A"), b = data.items.filter((item) => item.annex === "B");
  const summary = `<table class="data"><thead><tr><th>Bereich</th><th class="amount">Beantragt</th><th class="amount">Genehmigt</th></tr></thead><tbody>
    ${a.length ? `<tr><td>Anlage A (Kauf auf Rechnung)</td><td class="amount">${formatCents(sum(a))}</td><td class="amount">${formatCents(sum(a, "approvedCents"))}</td></tr>` : ""}
    ${b.length ? `<tr><td>Anlage B (Kauf auf Quittung)</td><td class="amount">${formatCents(sum(b))}</td><td class="amount">${formatCents(sum(b, "approvedCents"))}</td></tr>` : ""}
    <tr class="total"><td>Gesamt</td><td class="amount">${formatCents(sum(data.items))}</td><td class="amount">${formatCents(sum(data.items, "approvedCents"))}</td></tr></tbody></table>`;
  const body = `${letterhead(data.branding)}
    <div class="doc-top"><div><h1 style="margin-top:0">${approved ? "Antragsannahme" : "Antragsablehnung"}</h1><p class="lede" style="margin-top:4pt">${esc(data.title)}</p></div>
      <dl class="infoblock card paper"><dt>Antragsnummer</dt><dd class="mono">${esc(data.number ?? "—")}</dd><dt>Antragsteller/in</dt><dd>${esc(data.applicant)}</dd><dt>Datum</dt><dd>${esc(data.decidedAt.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "long" }))}</dd></dl></div>
    <div class="decision ${approved ? "approved" : "rejected"}">${approved ? "Der Antrag ist angenommen." : "Der Antrag ist abgelehnt."}</div>
    <div style="margin-top:12pt;font-size:10pt;line-height:1.55">${approved
      ? `<p>Hiermit bestätigen wir die Annahme deines Antrags ${data.number ? `Nr. ${esc(data.number)} ` : ""}„${esc(data.title)}“ mit den folgenden genehmigten Beträgen.</p>`
      : `<p>Hiermit müssen wir dir leider mitteilen, dass dein Antrag ${data.number ? `Nr. ${esc(data.number)} ` : ""}„${esc(data.title)}“ abgelehnt ist.</p>`}</div>
    ${data.applicantNote?.trim() ? `<div class="callout info" style="margin-top:12pt"><strong>Hinweis für dich</strong><div class="note">${esc(data.applicantNote)}</div></div>` : ""}
    ${approved ? `<div class="section-title"><h2>Gesamtübersicht</h2></div>${overviewTable(data.items, true, data.items.some((item) => item.budgetTitle))}
      <p class="remainder">${esc(REMAINDER_NOTICE)}</p>
      ${b.length ? `<div class="callout info" style="margin-top:10pt"><strong>Wichtig für deine Quittungen</strong><div class="note">${esc(RECEIPT_TITLE_NOTICE)}</div></div>` : ""}
      ${a.length ? `<div class="page-break"></div><div class="section-title"><h2>Anlage A – Kauf auf Rechnung</h2></div>${annexTable(a, true)}` : ""}
      ${b.length ? `${a.length ? "" : `<div class="page-break"></div>`}<div class="section-title"><h2>Anlage B – Kauf auf Quittung</h2></div>${annexTable(b, true)}` : ""}
      <div class="section-title"><h2>Zusammenfassung</h2></div>${summary}` : ""}
    <div class="signature-block avoid"><div id="sig-slot-committee" class="signature-slot"></div><div class="signature-caption">Unterschrift für das Gremium</div></div>`;
  return htmlDocument({ title: `${approved ? "Antragsannahme" : "Antragsablehnung"} ${data.number ?? ""}`.trim(), css: CSS, body });
}

/** Kurzes PDF mit dem Entwurfslink zum Abspeichern. */
export async function renderDraftLinkPdf(data: { link: string; expiresAt: Date; branding: ReceiptBranding }): Promise<Uint8Array> {
  const qr = await QRCode.toString(data.link, { type: "svg", errorCorrectionLevel: "M", margin: 0, color: { dark: PDF_COLORS.ink, light: "#ffffff" } });
  const href = safeHref(data.link);
  const body = `${letterhead(data.branding)}
    <div class="doc-top"><div><h1 style="margin-top:0">Dein Antragsentwurf</h1><p class="lede" style="margin-top:4pt">Entwurfslink</p></div>
      <dl class="infoblock card paper"><dt>Gespeichert bis mindestens</dt><dd>${esc(data.expiresAt.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "long" }))}</dd></dl></div>
    <div style="margin-top:14pt;font-size:10pt;line-height:1.55"><p>Mit diesem Link setzt du deinen Finanzantrag fort. Öffne ihn einfach im Browser oder füge ihn auf der Antragsseite unter „Antragsentwurf fortsetzen“ ein.</p>
      <p style="margin-top:8pt">Der Entwurf wird 30 Tage nach der letzten Änderung automatisch gelöscht. Jede Änderung verlängert die Frist.</p></div>
    <div class="stamp" style="display:grid;grid-template-columns:1fr 30mm;gap:14pt;align-items:center">
      <div><strong>Entwurfslink</strong><div style="margin-top:4pt;word-break:break-all;font-size:9pt">${href ? `<a href="${esc(href)}">${esc(data.link)}</a>` : esc(data.link)}</div>
      <p class="small" style="margin-top:6pt">Wer diesen Link kennt, kann deinen Entwurf mit allen Angaben sehen und ändern. Bitte gib ihn nicht weiter.</p></div>
      <div class="qr">${qr}</div></div>`;
  return renderPdf(htmlDocument({ title: "Antragsentwurf", css: CSS, body }), {
    margin: { top: 18, right: 18, bottom: 20, left: 18 }, headerTemplate: "<span></span>", footerTemplate: footer("Entwurfslink – bitte vertraulich behandeln"),
    metadata: { title: "Antragsentwurf", author: data.branding.organization || "Orlina" },
  });
}
