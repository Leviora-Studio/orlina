// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/** Apply before serializing client props or building searchable text. */
export function maskHiddenCardFields<T extends object>(value: T, visible: ReadonlySet<string>): T {
  const result = { ...value } as Record<string, unknown>;
  const fields: Record<string, string[]> = {
    applicant: ["applicant"], submitter_email: ["submitterEmail"], budget_title: ["budgetTitle"], number: ["number"],
    creator: ["creatorUserId", "creator"], assignee: ["assigneeUserIds", "assignees"],
    deadline: ["deadline"], meeting: ["meeting"], event_date: ["eventDate"], decision_ref: ["decisionRef"],
    instruction_date: ["instructionDate"], transfer_date: ["transferDate"],
    requested_amount: ["requestedAmount"], approved_amount: ["approvedAmount"],
    actual_amount: ["actualAmount"], priority: ["priorityId"],
    account: ["accountId", "accountName"], notes: ["notes"], applicant_note: ["applicantNote"],
  };
  for (const [field, keys] of Object.entries(fields)) {
    if (visible.has(field)) continue;
    for (const key of keys) if (key in result) {
      result[key] = key === "applicant" ? "" : key === "assigneeUserIds" || key === "assignees" ? [] : null;
    }
  }
  return result as T;
}

/** Disclosed deliberately in finance views (CLAUDE.md „Finanz-Sichtbarkeit am Eigentümer“); they drive the calculations. */
const FINANCE_DISCLOSED_FIELDS = ["budget_title", "requested_amount", "approved_amount", "actual_amount", "account"];

/** Finance lists and exports: amounts, titles and accounts stay, other disabled card fields are masked. */
export function maskHiddenFinanceCardFields<T extends object>(value: T, visible: ReadonlySet<string>): T {
  return maskHiddenCardFields(value, new Set([...visible, ...FINANCE_DISCLOSED_FIELDS]));
}

/**
 * Antragsnummer für generierte Dateinamen (z. B. `<Nr>_Q<n>.pdf`): bei ausgeblendetem
 * Feld `number` entfällt der Präfix, damit der Name die verborgene Nummer nicht verrät.
 */
export function visibleCardNumber(number: string | null, visible: ReadonlySet<string>): string | null {
  return visible.has("number") ? number : null;
}

/**
 * Erstellungs-/Statustexte sind Momentaufnahmen. Verweise auf andere Karten (Ersatzantrag)
 * oder Boards (Jahresübertrag) werden verallgemeinert: Der Leser der Karte hat dort
 * nicht zwingend Zugriff, und die Nummer folgt der Feldsichtbarkeit des anderen Boards.
 */
function projectLifecycleDetail(detail: string | null): string | null {
  if (detail == null) return null;
  const replaced = /^(Antrag über das Antragsportal eingereicht) \(ersetzt Antrag [^\n]*\)$/.exec(detail);
  if (replaced) return `${replaced[1]} (ersetzt einen früheren Antrag)`;
  const transferred = /^In das Haushaltsjahr (\d{4}) übertragen: /.exec(detail);
  if (transferred) return `In das Haushaltsjahr ${transferred[1]} übertragen`;
  return detail;
}

/**
 * Externe API: Antragspositionen (Bezeichnungen) und davon-Positionen des Haushaltsplans gehören
 * nicht zum Vertrag; Beträge, Konten und Haushaltstitel bleiben (wie unter /budget-plan). Nur die
 * bekannte Struktur (Kopfzeile, Begründung, Vorher/Nachher-Listen) wird ausgegeben; andere
 * Zusammenfassungen (z. B. die Übernahme auf eine neue Portal-Fassung) werden verallgemeinert.
 */
export function apiBudgetPlanDetail(detail: string | null): string | null {
  if (detail == null) return null;
  const lines = detail.split("\n");
  const out = [lines[0] === "Korrektureintrag" ? "Korrektureintrag" : "Haushaltstitel-Einplanung aktualisiert"];
  let section: "reason" | "list" | null = null;
  for (const line of lines.slice(1)) {
    if (section === null && line.startsWith("Begründung: ")) { section = "reason"; out.push(line); continue; }
    if (line === "Vorher:" || line === "Nachher:") { section = "list"; out.push(line); continue; }
    if (section === "reason") { out.push(line); continue; }
    if (/^\d+\. /.test(line)) out.push(line.replace(/( · HT )(.*)$/, (_match, prefix: string, rest: string) =>
      prefix + rest.replace(/ · Position (?:\d+: .*|einer früheren Fassung)$/, "").replace(/ \(.*\)$/, "")));
    else if (section === "list" && line === "Keine Einplanung") out.push(line);
  }
  return out.join("\n");
}

/** Aktivitätsarten ausgeblendeter Kartenfelder (entfallen in Web-UI und API vollständig). */
export function hiddenFieldActivityTypes(visible: ReadonlySet<string>): string[] {
  const hidden: string[] = [];
  if (!visible.has("assignee")) hidden.push("assignee");
  if (!visible.has("deadline")) hidden.push("deadline");
  return hidden;
}

/**
 * Ereignisarten, die die externe API nicht ausgibt: Antragsportal (Bescheid, genehmigte Beträge,
 * Fassungen, Rückzug, Quittungszuordnung) und sessiongebundene Sitzungsverknüpfungen gehören nicht
 * zum Vertrag; Zuständigen-/Deadline-Ereignisse entfallen bei ausgeblendetem Feld vollständig.
 */
export function apiHiddenActivityTypes(visible: ReadonlySet<string>): string[] {
  return ["decision", "approved_amounts", "amendment", "withdrawn", "receipt_items", "meeting", ...hiddenFieldActivityTypes(visible)];
}

/** Historical free-form details can retain disabled values and private paths. */
export function visibleActivityDetail(event: { type: string; detail: string | null }, visible: ReadonlySet<string>, applicationBoard = false, forApi = false): string | null {
  if (event.type === "budget_plan" || event.type === "budget_plan_correction") return applicationBoard ? (forApi ? apiBudgetPlanDetail(event.detail) : event.detail) : event.type === "budget_plan" ? "Haushaltstitel-Einplanung aktualisiert" : "Korrektureintrag der Einplanung";
  if (event.type === "status" || event.type === "created") return projectLifecycleDetail(event.detail);
  if (event.type === "assignee") return visible.has("assignee") ? event.detail : null;
  if (event.type === "deadline") return visible.has("deadline") ? event.detail : null;
  const labels: Record<string, string> = {
    locked: "Karte dauerhaft gesperrt",
    budget_plan: "Haushaltstitel-Einplanung aktualisiert",
    attachment_added: "Datei hinzugefügt",
    attachment_removed: "Datei entfernt",
    attachment_trashed: "Datei in den Papierkorb verschoben",
    attachment_restored: "Datei aus dem Papierkorb wiederhergestellt",
    attachment_purged: "Datei endgültig aus dem Papierkorb gelöscht",
    attachment_folder_created: "Ordner erstellt",
    attachment_organized: "Datei organisiert",
    receipt_items: "Quittung Antragsgegenständen zugeordnet",
    archive: "Archivierung abgeschlossen",
    archive_failed: "Archivierung fehlgeschlagen",
  };
  return Object.hasOwn(labels, event.type) ? labels[event.type] : null;
}
