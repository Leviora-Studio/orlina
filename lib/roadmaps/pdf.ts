// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { degrees, PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { User } from "@/lib/db/schema";
import { todayInBerlin } from "@/lib/dates";
import { winAnsiSafe, wrapText } from "@/lib/pdf";
import { withPdfFallback } from "@/lib/pdf-render/chromium";
import { chunkPdf, stampRunningElements, uniquifyFontSubsets, type RunningElements } from "@/lib/pdf-render/compose";
import { esc, escLines, formatDateTimeDe, htmlDocument, PDF_COLORS, pdfRgb } from "@/lib/pdf-render/document";
import { formatDay, formatPeriod, GOAL_STATUS_LABELS, goalPercent, isOverdue, progressOf, progressShares, progressText, type GoalStatus, type GoalView, type SectionView } from "./model";
import { loadRoadmap } from "./query";
import { barPosition, dayPosition, isInRange, lookLabel, lookOf, timelineRange, timelineRows, type GoalLook, type TimelineRange } from "./timeline";

export type RoadmapPdfData = { name: string; description: string | null; startsOn: string | null; endsOn: string | null; sections: SectionView[]; goals: GoalView[]; today: string };
/** Inhalt des PDFs: Zieleliste, Zeitstrahl oder beides. */
export type RoadmapPdfContent = "alles" | "ziele" | "zeitstrahl";
export const isRoadmapPdfContent = (value: string): value is RoadmapPdfContent => value === "alles" || value === "ziele" || value === "zeitstrahl";
type Group = { section: SectionView | null; title: string; goals: GoalView[] };

function groups(data: RoadmapPdfData): Group[] {
  const known = new Set(data.sections.map((section) => section.id));
  const rest = data.goals.filter((goal) => goal.sectionId == null || !known.has(goal.sectionId));
  return [
    ...data.sections.map((section) => ({ section, title: section.name, goals: data.goals.filter((goal) => goal.sectionId === section.id) })),
    ...(rest.length ? [{ section: null, title: data.sections.length ? "Ohne Abschnitt" : "Ziele", goals: rest }] : []),
  ];
}
function meta(goal: GoalView): string[] {
  return [
    ...(goal.status === "dropped" ? [] : [`Fortschritt: ${goalPercent(goal)} %`]),
    ...(goal.targetDate ? [`Termin: ${formatDay(goal.targetDate)}`] : []),
    ...(goal.doneOn ? [`Erreicht am ${formatDay(goal.doneOn)}`] : []),
    ...(goal.stepsTotal ? [`Unterpunkte: ${goal.stepsDone} von ${goal.stepsTotal}`] : []),
    ...(goal.assignees.length ? [`Verantwortlich: ${goal.assignees.map((person) => person.name || person.username).join(", ")}`] : []),
  ];
}
const CHIP: Record<GoalStatus, string> = { planned: "", active: "info", done: "success", dropped: "" };

/** Farben wie im Zeitstrahl der App (components/roadmaps/Timeline.tsx). */
const LOOK_COLORS: Record<GoalLook, string> = { planned: "#999590", active: PDF_COLORS.brand, done: PDF_COLORS.success, overdue: PDF_COLORS.danger, dropped: "#c6c2bb" };
const hexRgb = (hex: string) => rgb(...([1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number]));
const percentLabel = (progress: ReturnType<typeof progressOf>) => (progress.total ? `${progress.percent} % · ${progressText(progress)}` : progressText(progress));

/** Übersicht aller Ziele mit Stand, Beschreibung und Ergebnis und/oder Zeitstrahl; ohne Kommentare und Verlauf. */
export async function buildRoadmapPdf(user: User, id: number, content: RoadmapPdfContent = "alles"): Promise<{ name: string; bytes: Uint8Array }> {
  const { roadmap, sections, goals } = await loadRoadmap(user, id);
  const { name, description, startsOn, endsOn } = roadmap;
  return { name, bytes: await renderRoadmapPdf({ name, description, startsOn, endsOn, sections, goals, today: todayInBerlin() }, content) };
}
export async function renderRoadmapPdf(data: RoadmapPdfData, content: RoadmapPdfContent = "alles"): Promise<Uint8Array> {
  // Ohne jedes Datum gibt es keinen Zeitstrahl; dann bleibt es bei der Zieleliste.
  const range = content === "ziele" ? null : timelineRange(data, data.sections, data.goals);
  const withGoals = content !== "zeitstrahl" || !range;
  return withPdfFallback(() => chromiumRoadmap(data, withGoals, range), () => legacyRoadmap(data, withGoals, range), "Vorhaben");
}

async function chromiumRoadmap(data: RoadmapPdfData, withGoals: boolean, range: TimelineRange | null): Promise<Uint8Array> {
  const out = await PDFDocument.create(), stamps: { index: number; elements: RunningElements }[] = [];
  const parts = [...(withGoals ? [{ html: goalsHtml(data), landscape: false }] : []), ...(range ? [{ html: timelineHtml(data, range, !withGoals), landscape: true }] : [])];
  for (const { html, landscape } of parts) {
    const part = await PDFDocument.load(await chunkPdf(html, { landscape }));
    for (const page of await out.copyPages(part, part.getPageIndices())) {
      out.addPage(page);
      stamps.push({ index: out.getPageCount() - 1, elements: { organization: "Orlina", documentType: "Vorhaben", footerTitle: data.name } });
    }
  }
  await stampRunningElements(out, stamps, formatDateTimeDe());
  uniquifyFontSubsets(out);
  out.setTitle(data.name); out.setAuthor("Orlina"); out.setCreator("Orlina"); out.setProducer("Orlina"); out.setLanguage("de-DE");
  return out.save();
}

/** Querformat: eine Zeile je Abschnitt und Ziel; der Kopf mit Jahren und Monaten wiederholt sich auf Folgeseiten. */
function timelineHtml(data: RoadmapPdfData, range: TimelineRange, standalone: boolean): string {
  const { groups: rows, loose, legend } = timelineRows(data.sections, data.goals, data.today), period = formatPeriod(data.startsOn, data.endsOn);
  const at = (value: number) => value.toFixed(3), today = isInRange(range, data.today);
  const grid = range.ticks.map((tick) => `<i class="tick${tick.major ? " major" : ""}" style="left:${at(tick.left)}%"></i>`).join("") + (today ? `<i class="today" style="left:${at(dayPosition(range, data.today))}%"></i>` : "");
  const css = `
    .period{margin-top:3pt;color:${PDF_COLORS.secondary}}
    .legend{display:flex;flex-wrap:wrap;gap:4pt 18pt;margin-top:9pt;font-size:8pt;color:${PDF_COLORS.secondary}}
    .legend div{display:flex;flex-wrap:wrap;gap:4pt 10pt}
    .legend b{font-weight:600;color:${PDF_COLORS.ink}}
    .legend span{display:inline-flex;align-items:center;gap:4pt}
    .legend i{display:block;box-sizing:border-box}
    .dot{width:6pt;height:6pt;border-radius:50%}
    .shape{border:1pt solid ${PDF_COLORS.muted}}
    .shape.diamond{width:6pt;height:6pt;transform:rotate(45deg);border-radius:1pt}
    .shape.line{width:16pt;height:5pt;border-radius:3pt}
    .now{width:1.2pt;height:8pt;background:${PDF_COLORS.danger}}
    table{width:calc(100% - 6pt);table-layout:fixed;border-collapse:separate;border-spacing:0;margin-top:10pt;font-size:8.5pt;line-height:1.35}
    thead{display:table-header-group}
    tr{break-inside:avoid}
    tr.section{break-after:avoid}
    th,td{padding:0;text-align:left;font-weight:400;border-bottom:.5pt solid ${PDF_COLORS.hairline}}
    thead th{background:${PDF_COLORS.head};height:28pt;border-bottom-color:${PDF_COLORS.rule}}
    .lane{position:relative}
    .lane>*{position:absolute}
    .year{top:3pt;font-size:8pt;font-weight:600;padding-left:3pt;white-space:nowrap}
    .month{bottom:2.5pt;font-size:6.5pt;color:${PDF_COLORS.muted};padding-left:3pt}
    td.name{padding:4pt 8pt 4pt 0;vertical-align:middle}
    td.name div{display:flex;justify-content:space-between;align-items:baseline;gap:8pt}
    td.name .num{font-size:7.5pt;color:${PDF_COLORS.muted}}
    td.name.dropped{color:${PDF_COLORS.muted};text-decoration:line-through}
    tr.section td{background:${PDF_COLORS.fill}}
    tr.section td.name{padding-left:6pt;font-weight:600}
    tr.section small{display:block;font-size:7.5pt;font-weight:400;color:${PDF_COLORS.muted}}
    tr.goal td.name{padding-left:6pt}
    .tick{top:0;bottom:0;width:.4pt;background:${PDF_COLORS.hairline}}
    .tick.major{background:${PDF_COLORS.rule}}
    .today{top:0;bottom:0;width:1.2pt;background:${PDF_COLORS.danger}}
    .band{top:0;bottom:0;background:${PDF_COLORS.sunken}}
    .bar{top:50%;height:4.5pt;margin-top:-2.25pt;border-radius:3pt}
    .mark{top:50%;width:7pt;height:7pt;margin:-3.5pt 0 0 -3.5pt;transform:rotate(45deg);border-radius:1pt;outline:1pt solid #fff}
    .date{top:50%;margin-top:-4.5pt;line-height:9pt;padding:0 2pt;font-size:7pt;white-space:nowrap;background:#fff;color:${PDF_COLORS.muted}}
    .date.overdue{color:${PDF_COLORS.danger};font-weight:600}
    .loose{margin-top:14pt}
    .loose ul{margin:4pt 0 0;padding-left:12pt}`;
  const goalRow = (goal: GoalView, section: SectionView | null) => {
    const look = lookOf(goal, section, data.today), color = LOOK_COLORS[look];
    const bar = goal.targetDate ? null : barPosition(range, section?.startsOn ?? null, section?.endsOn ?? null);
    const left = goal.targetDate ? dayPosition(range, goal.targetDate) : 0;
    const mark = bar ? `<span class="bar" style="left:${at(bar.left)}%;width:${at(bar.width)}%;background:${color}"></span>`
      : `<span class="date${look === "overdue" ? " overdue" : ""}" style="${left > 85 ? `right:calc(${at(100 - left)}% + 6pt)` : `left:calc(${at(left)}% + 6pt)`}">${formatDay(goal.targetDate!)}</span><span class="mark" style="left:${at(left)}%;background:${color}"></span>`;
    return `<tr class="goal"><td class="name${goal.status === "dropped" ? " dropped" : ""}"><div><span>${esc(goal.title)}</span>${goal.status === "dropped" ? "" : `<span class="num">${goalPercent(goal)} %</span>`}</div></td><td class="lane">${grid}${mark}</td></tr>`;
  };
  const body = `<h1>${standalone ? esc(data.name) : "Zeitstrahl"}</h1><p class="period">${esc([standalone ? "Zeitstrahl" : data.name, period, percentLabel(progressOf(data.goals))].filter(Boolean).join(" · "))}</p>
    <div class="legend">${legend.looks.length ? `<div><b>Farbe</b>${legend.looks.map((look) => `<span><i class="dot" style="background:${LOOK_COLORS[look]}"></i>${lookLabel(look)}</span>`).join("")}</div>` : ""}<div>${legend.looks.length ? "<b>Form</b>" : ""}${legend.exact ? `<span><i class="shape diamond"></i>Genauer Termin</span>` : ""}${legend.open ? `<span><i class="shape line"></i>Irgendwann im Abschnitt</span>` : ""}${today ? `<span><i class="now"></i>Heute (${formatDay(data.today)})</span>` : ""}</div></div>
    <table><colgroup><col style="width:68mm"><col></colgroup>
      <thead><tr><th></th><th class="lane">${range.years.map((year) => `<span class="year" style="left:${at(year.left)}%">${year.width > 3 ? year.label : ""}</span>`).join("")}${range.ticks.map((tick) => `<span class="month" style="left:${at(tick.left)}%">${tick.label}</span>`).join("")}${grid}</th></tr></thead>
      <tbody>${rows.map((group) => {
        const band = barPosition(range, group.section?.startsOn ?? null, group.section?.endsOn ?? null), dates = group.section && formatPeriod(group.section.startsOn, group.section.endsOn);
        return `<tr class="section"><td class="name">${esc(group.title)}${dates ? `<small>${esc(dates)}</small>` : ""}</td><td class="lane">${band ? `<span class="band" style="left:${at(band.left)}%;width:${at(band.width)}%"></span>` : ""}${grid}</td></tr>${group.goals.map((goal) => goalRow(goal, group.section)).join("")}`;
      }).join("")}</tbody></table>
    ${loose.length ? `<div class="loose"><h3>Ohne Datum</h3><ul>${loose.map((goal) => `<li>${esc(goal.title)} <span class="muted small">· ${goal.status === "dropped" ? GOAL_STATUS_LABELS.dropped : `${GOAL_STATUS_LABELS[goal.status]} · ${goalPercent(goal)} %`}</span></li>`).join("")}</ul></div>` : ""}`;
  return htmlDocument({ title: data.name, css, body });
}

function goalsHtml(data: RoadmapPdfData): string {
  const progress = progressOf(data.goals), shares = progressShares(progress);
  const css = `
    .period{margin-top:3pt;color:${PDF_COLORS.secondary}}
    .intro{margin-top:9pt}
    .progress{margin-top:13pt;padding:9pt 12pt;border:.5pt solid ${PDF_COLORS.hairline};border-radius:6pt;background:${PDF_COLORS.paper}}
    .progress .bar{display:flex;height:6pt;margin-top:6pt;border-radius:3pt;overflow:hidden;background:${PDF_COLORS.rule}}
    .progress .bar span{display:block}
    .goal{padding:7pt 0;border-bottom:.5pt solid ${PDF_COLORS.hairline}}
    .goal .top{display:flex;justify-content:space-between;align-items:baseline;gap:12pt;break-after:avoid}
    .goal .chips{white-space:nowrap}
    .goal .meta{margin-top:1.5pt;font-size:8pt;color:${PDF_COLORS.muted};break-after:avoid}
    .goal .text{margin-top:4pt;color:${PDF_COLORS.secondary}}
    .goal .result{margin-top:5pt;padding-left:8pt;border-left:1.5pt solid ${PDF_COLORS.brand}}
    .goal.dropped h3{color:${PDF_COLORS.muted}}`;
  const goalHtml = (goal: GoalView, section: SectionView | null) => `<div class="goal ${goal.status}"><div class="top"><h3>${esc(goal.title)}</h3><span class="chips">${isOverdue(goal, section, data.today) ? `<span class="chip danger">Überfällig</span> ` : ""}<span class="chip ${CHIP[goal.status]}">${GOAL_STATUS_LABELS[goal.status]}</span></span></div>${meta(goal).length ? `<p class="meta">${meta(goal).map(esc).join(" · ")}</p>` : ""}${goal.description ? `<p class="text">${escLines(goal.description)}</p>` : ""}${goal.result ? `<div class="result"><p class="label">Ergebnis</p><p>${escLines(goal.result)}</p></div>` : ""}</div>`;
  const period = formatPeriod(data.startsOn, data.endsOn);
  const body = `<h1>${esc(data.name)}</h1>${period ? `<p class="period">${esc(period)}</p>` : ""}${data.description ? `<p class="intro">${escLines(data.description)}</p>` : ""}
    <div class="progress avoid"><strong>${esc(percentLabel(progress))}</strong>${progress.total ? ` <span class="muted small">· ${progress.active} in Arbeit · ${progress.planned} geplant${progress.dropped ? ` · ${progress.dropped} verworfen` : ""}</span><div class="bar"><span style="width:${shares.done}%;background:${PDF_COLORS.success}"></span><span style="width:${shares.open}%;background:${PDF_COLORS.brand}"></span></div>` : ""}</div>
    ${groups(data).map((group) => {
      const info = [group.section && formatPeriod(group.section.startsOn, group.section.endsOn), group.goals.length ? percentLabel(progressOf(group.goals)) : ""].filter(Boolean).join(" · ");
      return `<h2 class="section-title"><span>${esc(group.title)}</span><span class="meta">${esc(info)}</span></h2>${group.goals.length ? group.goals.map((goal) => goalHtml(goal, group.section)).join("") : `<p class="muted">Noch keine Ziele in diesem Abschnitt.</p>`}`;
    }).join("")}`;
  return htmlDocument({ title: data.name, css, body });
}

async function legacyRoadmap(data: RoadmapPdfData, withGoals: boolean, range: TimelineRange | null): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(data.name);
  const regular = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  if (withGoals) legacyGoals(pdf, data, regular, bold);
  if (range) legacyTimeline(pdf, data, range, regular, bold);
  return pdf.save();
}

function legacyGoals(pdf: PDFDocument, data: RoadmapPdfData, regular: PDFFont, bold: PDFFont) {
  const W = 595.28, H = 841.89, M = 51;
  let page = pdf.addPage([W, H]), y = H - M - 11;
  const ink = rgb(...pdfRgb("ink")), secondary = rgb(...pdfRgb("secondary")), muted = rgb(...pdfRgb("muted"));
  const write = (value: string, { size = 10, strong = false, color = ink, x = M, gap = 0 }: { size?: number; strong?: boolean; color?: typeof ink; x?: number; gap?: number } = {}) => {
    const font = strong ? bold : regular;
    y -= gap;
    for (const paragraph of winAnsiSafe(value, { keepNewlines: true }).split("\n")) {
      for (const part of wrapText(paragraph, font, size, W - M - x)) {
        if (y < 76) { page = pdf.addPage([W, H]); y = H - M - 11; }
        page.drawText(part, { x, y, size, font, color });
        y -= size * 1.4;
      }
    }
  };
  write(data.name, { size: 20, strong: true });
  const period = formatPeriod(data.startsOn, data.endsOn);
  if (period) write(period, { color: secondary });
  if (data.description) write(data.description, { gap: 6 });
  write(percentLabel(progressOf(data.goals)), { strong: true, gap: 8 });
  for (const group of groups(data)) {
    write(group.title, { size: 13, strong: true, gap: 14 });
    const dates = group.section && formatPeriod(group.section.startsOn, group.section.endsOn);
    if (dates) write(dates, { size: 8.5, color: muted });
    if (!group.goals.length) write("Noch keine Ziele in diesem Abschnitt.", { color: muted });
    for (const goal of group.goals) {
      write(goal.title, { size: 11, strong: true, gap: 6 });
      write([GOAL_STATUS_LABELS[goal.status], ...(isOverdue(goal, group.section, data.today) ? ["Überfällig"] : []), ...meta(goal)].join(" · "), { size: 8.5, color: muted });
      if (goal.description) write(goal.description, { color: secondary });
      if (goal.result) write(`Ergebnis: ${goal.result}`, { x: M + 10 });
    }
  }
}

/** Einfacher Zeitstrahl ohne Chromium: gleiche Zeilen, Farben und Formen. */
function legacyTimeline(pdf: PDFDocument, data: RoadmapPdfData, range: TimelineRange, regular: PDFFont, bold: PDFFont) {
  const W = 841.89, H = 595.28, M = 51, X = M + 200, LANE = W - M - X;
  const ink = rgb(...pdfRgb("ink")), muted = rgb(...pdfRgb("muted")), rule = rgb(...pdfRgb("rule")), danger = rgb(...pdfRgb("danger"));
  const at = (percent: number) => X + (percent / 100) * LANE;
  const { groups: rows, loose, legend } = timelineRows(data.sections, data.goals, data.today);
  let page: PDFPage, y = 0;
  const text = (value: string, x: number, at: number, size = 8, strong = false, color = ink) => page.drawText(winAnsiSafe(value), { x, y: at, size, font: strong ? bold : regular, color });
  const next = (header: boolean) => {
    page = pdf.addPage([W, H]); y = H - M;
    if (!header) return;
    for (const year of range.years) if (year.width > 3) text(year.label, at(year.left) + 2, y - 8, 8, true);
    for (const tick of range.ticks) text(tick.label, at(tick.left) + 2, y - 18, 6.5, false, muted);
    y -= 24; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.75, color: rule });
  };
  const row = (label: string, strong: boolean, side: string, draw: (middle: number) => void) => {
    const lines = wrapText(winAnsiSafe(label), strong ? bold : regular, 8, X - M - 40), height = lines.length * 11 + 6;
    if (y - height < 60) next(true);
    for (const tick of range.ticks) page.drawLine({ start: { x: at(tick.left), y }, end: { x: at(tick.left), y: y - height }, thickness: 0.4, color: rule });
    draw(y - height / 2);
    if (isInRange(range, data.today)) { const x = at(dayPosition(range, data.today)); page.drawLine({ start: { x, y }, end: { x, y: y - height }, thickness: 1, color: danger }); }
    lines.forEach((line, index) => text(line, M, y - 11 - index * 11, 8, strong));
    if (side) text(side, X - 8 - regular.widthOfTextAtSize(side, 7.5), y - 11, 7.5, false, muted);
    y -= height; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: rule });
  };
  const block = (left: number, width: number, middle: number, height: number, color: string) => page.drawRectangle({ x: at(left), y: middle - height / 2, width: (width / 100) * LANE, height, color: hexRgb(color) });
  next(false);
  for (const line of wrapText(winAnsiSafe(`${data.name} – Zeitstrahl`), bold, 16, W - 2 * M)) { text(line, M, y - 14, 16, true); y -= 21; }
  text(percentLabel(progressOf(data.goals)), M, y - 10, 9, false, muted); y -= 24;
  let x = M;
  for (const look of legend.looks) { page!.drawCircle({ x: x + 3, y: y + 3, size: 3, color: hexRgb(LOOK_COLORS[look]) }); text(lookLabel(look), x + 10, y); x += 20 + regular.widthOfTextAtSize(winAnsiSafe(lookLabel(look)), 8); }
  text("Raute: genauer Termin · Balken: irgendwann im Abschnitt · rote Linie: heute", x + 8, y, 8, false, muted); y -= 14;
  for (const year of range.years) if (year.width > 3) text(year.label, at(year.left) + 2, y - 8, 8, true);
  for (const tick of range.ticks) text(tick.label, at(tick.left) + 2, y - 18, 6.5, false, muted);
  y -= 24;
  for (const group of rows) {
    const band = barPosition(range, group.section?.startsOn ?? null, group.section?.endsOn ?? null);
    row(group.title, true, "", (middle) => { if (band) block(band.left, band.width, middle, 10, PDF_COLORS.sunken); });
    for (const goal of group.goals) row(goal.title, false, goal.status === "dropped" ? "" : `${goalPercent(goal)} %`, (middle) => {
      const color = LOOK_COLORS[lookOf(goal, group.section, data.today)];
      if (!goal.targetDate) { if (band) block(band.left, band.width, middle, 4, color); return; }
      const position = dayPosition(range, goal.targetDate), center = at(position), label = formatDay(goal.targetDate);
      page.drawRectangle({ x: center, y: middle - 4.2, width: 6, height: 6, rotate: degrees(45), color: hexRgb(color) });
      text(label, position > 85 ? center - 8 - regular.widthOfTextAtSize(label, 7) : center + 8, middle - 2.5, 7, false, muted);
    });
  }
  if (!loose.length) return;
  if (y < 100) next(false);
  text("Ohne Datum", M, y - 22, 10, true); y -= 30;
  for (const goal of loose) for (const line of wrapText(winAnsiSafe(goal.title), regular, 8, W - 2 * M)) { if (y < 70) next(false); text(line, M, y - 10); y -= 12; }
}
