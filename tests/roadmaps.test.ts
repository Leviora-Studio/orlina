// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Vorhaben: reine Fachregeln (Fortschritt, Fälligkeit, Abschnittsvorschläge, Datumsverschiebung), Zeitstrahl und PDF.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { addMonths, dateShifter, dueDate, formatPeriod, goalPercent, isDay, isOverdue, progressOf, progressShares, progressText, suggestSections, type GoalView } from "../lib/roadmaps/model";
import { barPosition, dayPosition, timelineRange, timelineRows } from "../lib/roadmaps/timeline";
import { renderRoadmapPdf, type RoadmapPdfContent, type RoadmapPdfData } from "../lib/roadmaps/pdf";

const goal = (overrides: Partial<GoalView>): GoalView => ({ id: 1, sectionId: null, title: "Ziel", description: null, status: "planned", progress: 0, targetDate: null, doneOn: null, result: null, stepsDone: 0, stepsTotal: 0, comments: 0, assignees: [], ...overrides });

test("progress ignores dropped goals and averages the entered percentages", () => {
  const progress = progressOf([goal({ status: "done", progress: 20 }), goal({ status: "active", progress: 45 }), goal({ status: "dropped", progress: 90 }), goal({})]);
  assert.deepEqual(progress, { total: 3, done: 1, active: 1, planned: 1, dropped: 1, openWork: 45, percent: 48 });
  assert.equal(goalPercent({ status: "done", progress: 20 }), 100);
  const shares = progressShares(progress);
  assert.equal(Math.floor(shares.done + shares.open), 48);
  assert.equal(progressOf([goal({ status: "done" }), goal({ progress: 99 })]).percent, 99);
  assert.equal(progressText(progress), "1 von 3 Zielen erreicht");
  assert.equal(progressText(progressOf([goal({ status: "done" })])), "1 von 1 Ziel erreicht");
  assert.deepEqual([progressText(progressOf([])), progressOf([]).percent, progressShares(progressOf([]))], ["Noch keine Ziele", 0, { done: 0, open: 0 }]);
  assert.equal(progressText(progressOf([goal({ status: "dropped" })])), "Alle Ziele verworfen");
});

test("a goal is due on its own date, otherwise at the end of its section", () => {
  const section = { endsOn: "2027-03-31" };
  assert.equal(dueDate({ targetDate: "2027-05-01" }, section), "2027-05-01");
  assert.equal(dueDate({ targetDate: null }, section), "2027-03-31");
  assert.equal(isOverdue(goal({}), section, "2027-03-31"), false);
  assert.equal(isOverdue(goal({}), section, "2027-04-01"), true);
  assert.equal(isOverdue(goal({ targetDate: "2027-05-01" }), section, "2027-04-01"), false);
  assert.equal(isOverdue(goal({ status: "done" }), section, "2028-01-01"), false);
  assert.equal(isOverdue(goal({}), null, "2028-01-01"), false);
});

test("section suggestions follow the calendar and are clipped to the period", () => {
  assert.deepEqual(suggestSections("semester", "2026-10-15", "2027-09-30"), [
    { name: "Wintersemester 2026/27", startsOn: "2026-10-15", endsOn: "2027-03-31" },
    { name: "Sommersemester 2027", startsOn: "2027-04-01", endsOn: "2027-09-30" },
  ]);
  assert.equal(suggestSections("semester", "2027-01-10", "2027-02-10")[0].name, "Wintersemester 2026/27");
  assert.deepEqual(suggestSections("quarter", "2027-02-01", "2027-06-30").map((s) => s.name), ["1. Quartal 2027", "2. Quartal 2027"]);
  assert.deepEqual(suggestSections("year", "2026-07-01", "2028-06-30").map((s) => s.endsOn), ["2026-12-31", "2027-12-31", "2028-06-30"]);
  assert.deepEqual(suggestSections("year", null, "2028-06-30"), []);
  assert.equal(suggestSections("quarter", "1950-01-01", "2050-01-01").length, 60);
});

test("shifting keeps month boundaries and falls back to days", () => {
  assert.equal(addMonths("2027-02-28", 1), "2027-03-31");
  assert.equal(addMonths("2027-01-30", 1), "2027-02-28");
  const year = dateShifter("2026-10-01", "2027-10-01");
  assert.equal(year("2027-03-31"), "2028-03-31");
  assert.equal(year("2027-02-28"), "2028-02-29");
  assert.equal(dateShifter("2026-10-01", "2026-10-15")("2027-03-31"), "2027-04-14");
  assert.equal(isDay("2027-02-29"), false);
  assert.equal(isDay("2028-02-29"), true);
  assert.equal(formatPeriod("2026-10-01", null), "ab 01.10.2026");
});

test("the timeline spans whole months and stays bounded", () => {
  assert.equal(timelineRange({ startsOn: null, endsOn: null }, [], [goal({})]), null);
  const range = timelineRange({ startsOn: "2026-10-01", endsOn: "2027-09-30" }, [], [])!;
  assert.deepEqual([range.startsOn, range.endsOn, range.ticks.length], ["2026-10-01", "2027-10-01", 12]);
  assert.equal(dayPosition(range, "2026-10-01"), 0);
  assert.equal(dayPosition(range, "2030-01-01"), 100);
  const bar = barPosition(range, "2026-10-01", "2027-09-30")!;
  assert.deepEqual([bar.left, bar.width], [0, 100]);
  assert.equal(barPosition(range, null, null), null);
  const wide = timelineRange({ startsOn: "2026-01-01", endsOn: "2926-01-01" }, [], [])!;
  assert.equal(wide.endsOn, "2046-01-01");
});

test("timeline rows separate undated goals and only list what is visible", () => {
  const sections = [{ id: 1, name: "Winter", startsOn: "2026-10-01", endsOn: "2027-03-31" }, { id: 2, name: "Leer", startsOn: null, endsOn: null }];
  const rows = timelineRows(sections, [goal({ id: 1, sectionId: 1 }), goal({ id: 2, sectionId: 2 }), goal({ id: 3, targetDate: "2027-05-01", status: "done" })], "2027-04-02");
  assert.deepEqual(rows.groups.map((group) => [group.title, group.goals.map((entry) => entry.id)]), [["Winter", [1]], ["Ohne Abschnitt", [3]]]);
  assert.deepEqual(rows.loose.map((entry) => entry.id), [2]);
  assert.deepEqual(rows.legend, { looks: ["done", "overdue"], exact: true, open: true });
});

test("the PDF renders sections, special characters and long lists in both renderers", async () => {
  const before = process.env.PDF_RENDERER;
  const data = { name: "Legislatur <2026/27> „Köthen“", description: "Zeile 1\nZeile 2", startsOn: "2026-10-01", endsOn: "2027-09-30", today: "2027-01-01",
    sections: [{ id: 1, name: "Wintersemester 2026/27", startsOn: "2026-10-01", endsOn: "2027-03-31" }, { id: 2, name: "Leer", startsOn: null, endsOn: null }],
    goals: Array.from({ length: 40 }, (_, i) => goal({ id: i + 1, sectionId: i < 30 ? 1 : null, title: `Ziel ${i + 1} & mehr 🎉`, description: "Text ".repeat(20), status: i % 4 === 0 ? "done" : "planned", doneOn: i % 4 === 0 ? "2026-12-01" : null, result: i % 4 === 0 ? "Geschafft" : null, stepsDone: 1, stepsTotal: 3 })) };
  try {
    for (const renderer of [undefined, "legacy"]) {
      if (renderer) process.env.PDF_RENDERER = renderer; else delete process.env.PDF_RENDERER;
      const orientation = async (input: RoadmapPdfData, content?: RoadmapPdfContent) => {
        const pdf = await PDFDocument.load(await renderRoadmapPdf(input, content));
        assert.equal(pdf.getTitle(), data.name);
        return pdf.getPages().map((page) => page.getWidth() > page.getHeight());
      };
      const all = await orientation(data);
      assert.ok(all.filter((landscape) => !landscape).length > 1 && all.filter(Boolean).length > 1 && all.at(-1));
      assert.ok((await orientation(data, "ziele")).every((landscape) => !landscape));
      assert.ok((await orientation(data, "zeitstrahl")).every(Boolean));
      // Ohne jedes Datum bleibt es bei der Zieleliste.
      const undated = { ...data, startsOn: null, endsOn: null, sections: [], goals: data.goals.slice(0, 2).map((entry) => ({ ...entry, sectionId: null })) };
      assert.deepEqual(await orientation(undated, "zeitstrahl"), [false]);
    }
  } finally {
    if (before === undefined) delete process.env.PDF_RENDERER; else process.env.PDF_RENDERER = before;
  }
});
