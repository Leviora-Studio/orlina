import type { CashbookConfig, CashbookPayment, CashbookFile, CashbookRole, CashbookMeetingSnapshot, CashbookEntryKind } from "@/lib/cashbook-types";
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { InvoiceSummary } from "@/lib/e-invoice/summary";
import type { DefaultTopic } from "@/lib/meetings/presets";
import type { MeetingWordConfiguration } from "@/lib/meetings/word-template-types";
import type { EmailPayload } from "@/lib/email-validation";
import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  check,
  foreignKey,
  integer,
  bigint,
  index,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  unique,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// ---------------------------------------------------------------------------
// users
// ---------------------------------------------------------------------------
export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    // Systemkonto (Migration 0120): Eigentümer der Haushaltsjahr-Bestände, nie anmeldbar.
    isSystem: boolean("is_system").notNull().default(false),
    username: text("username").notNull().unique(),
    // OIDC-Subject (stabile, immutable ID des SSO); Verknüpfung zum SSO-Konto.
    sub: text("sub").unique(),
    name: text("name"), // Anzeigename aus dem SSO
    email: text("email"), // E-Mail aus dem SSO (email-Scope), optional
    // Wird seit der SSO-Umstellung nicht mehr verwendet (Login läuft über OIDC).
    passwordHash: text("password_hash"),
    // template_manager: wie user, darf zusätzlich Board-/Finanzvorlagen verwalten.
    role: text("role", { enum: ["admin", "template_manager", "user"] })
      .notNull()
      .default("user"),
    isActive: boolean("is_active").notNull().default(true),
    sessionVersion: integer("session_version").notNull().default(0),
    avatarPath: text("avatar_path"),
    // Persönliches Signatur-Zertifikat (PKCS#12 / .p12) für die PDF-Signierung.
    // p12-Bytes (base64) UND Passphrase liegen AES-256-GCM-verschlüsselt
    // (ENCRYPTION_KEY) in der DB — nie im Klartext. Metadaten nur zur Anzeige.
    certP12Enc: text("cert_p12_enc"),
    certPassEnc: text("cert_pass_enc"),
    certSubject: text("cert_subject"), // Inhaber (CN) — Anzeige
    certNotAfter: timestamp("cert_not_after", { withTimezone: true }), // Gültig bis
    certUploadedAt: timestamp("cert_uploaded_at", { withTimezone: true }),
    // Optionales Unterschriftsbild (PNG) — rein optisch in der Signatur-Box.
    signaturePath: text("signature_path"),
    createdAt: createdAt(),
  },
  (t) => ({
    roleCheck: check(
      "users_role_check",
      sql`${t.role} in ('admin','template_manager','user')`,
    ),
  }),
);

// ---------------------------------------------------------------------------
// groups + user_groups (n:m)
// ---------------------------------------------------------------------------
export const groups = pgTable("groups", {
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  description: text("description"),
  createdAt: createdAt(),
});

export const userGroups = pgTable(
  "user_groups",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    groupId: integer("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.groupId] }) }),
);

// ---------------------------------------------------------------------------
// boards (owner_id NICHT cascade — beim Löschen des Eigentümers umhängen)
// ---------------------------------------------------------------------------
export const boards = pgTable("boards", {
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  completedStatusId: integer("completed_status_id").references((): AnyPgColumn => boardStatuses.id, { onDelete: "set null" }),
  // Spalte „Verfallen“ für kontobasierte Finanzübersichten (Migration 0118).
  expiredStatusId: integer("expired_status_id").references((): AnyPgColumn => boardStatuses.id, { onDelete: "set null" }),
  // Haushaltsjahr, Spalte „Abgelehnt“ und Jahressperre (Migration 0119).
  fiscalYearId: integer("fiscal_year_id").references((): AnyPgColumn => fiscalYears.id, { onDelete: "restrict" }),
  rejectedStatusId: integer("rejected_status_id").references((): AnyPgColumn => boardStatuses.id, { onDelete: "set null" }),
  // Spalte für vom Antragsteller zurückgezogene Anträge (Migration 0121, Pflicht auf Antragsboards).
  withdrawnStatusId: integer("withdrawn_status_id").references((): AnyPgColumn => boardStatuses.id, { onDelete: "set null" }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  closedBy: integer("closed_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  isApplicationBoard: boolean("is_application_board").notNull().default(false),
  attachmentFields: jsonb("attachment_fields").$type<string[] | null>(),
  legacyFinanceFields: boolean("legacy_finance_fields").notNull().default(false),
  ownerId: integer("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "restrict" }),
  // Standardkonto: wird bei neuen Karten automatisch vorausgewählt.
  defaultAccountId: integer("default_account_id").references(() => accounts.id, {
    onDelete: "set null",
  }),
  // Öffentliches Einreichen — Gate 1 „Nachreichung": Spalte, ab der der
  // Antragsteller über den Status-Link einreichen kann. Beim Einreichen bleibt
  // die Karte in dieser Spalte liegen, wird aber farblich markiert
  // (cards.resubmitted_at) — keine eigene „Nachgereicht"-Spalte nötig.
  resubmitStatusId: integer("resubmit_status_id").references(
    (): AnyPgColumn => boardStatuses.id,
    { onDelete: "set null" },
  ),
  // Legacy source retained for migration compatibility only. Sources now live
  // on board_statuses.is_receipt_trigger; receiptToStatusId remains the target.
  receiptFromStatusId: integer("receipt_from_status_id").references(
    (): AnyPgColumn => boardStatuses.id,
    { onDelete: "set null" },
  ),
  receiptToStatusId: integer("receipt_to_status_id").references(
    (): AnyPgColumn => boardStatuses.id,
    { onDelete: "set null" },
  ),
  // „Done"-Spalte: Karten hier werden täglich zur Uhrzeit doneSweepTime
  // archiviert (ausgeblendet). NULL = Funktion aus.
  doneStatusId: integer("done_status_id").references(
    (): AnyPgColumn => boardStatuses.id,
    { onDelete: "set null" },
  ),
  doneSweepTime: text("done_sweep_time"), // "HH:MM" (lokale Zeit), NULL = aus
  // System-Board: dediziertes Leihvorgang-Board eines Inventars. NULL = normales
  // Kanban-Board. Zugriff/Freigaben spiegeln das Inventar; wird mit ihm gelöscht.
  inventoryBoardId: integer("inventory_board_id").references(
    (): AnyPgColumn => inventoryBoards.id,
    { onDelete: "cascade" },
  ),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// board_access — Freigabe an genau einen Nutzer ODER eine Gruppe
// ---------------------------------------------------------------------------
export const boardAccess = pgTable(
  "board_access",
  {
    id: serial("id").primaryKey(),
    accessLevel: text("access_level", { enum: ["read", "write"] }).notNull().default("write"),
    boardId: integer("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    userId: integer("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    groupId: integer("group_id").references(() => groups.id, {
      onDelete: "cascade",
    }),
  },
  (t) => ({
    validAccessLevel: check("board_access_access_level_check", sql`${t.accessLevel} in ('read', 'write')`),
    oneSubject: check(
      "board_access_one_subject",
      sql`(${t.userId} is null) <> (${t.groupId} is null)`,
    ),
    uqUser: uniqueIndex("board_access_board_user_uq").on(t.boardId, t.userId),
    uqGroup: uniqueIndex("board_access_board_group_uq").on(t.boardId, t.groupId),
  }),
);

// Limited settings delegation; effective board write access remains required.
export const boardManagers = pgTable("board_managers", {
  boardId: integer("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  grantedById: integer("granted_by_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, t => ({ pk: primaryKey({ columns: [t.boardId, t.userId] }) }));

// Optional per-board office role; grants remain the source of read access.
export const boardOfficeRoles = pgTable("board_office_roles", {
  boardId: integer("board_id").primaryKey().references(() => boards.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
});
export const boardOfficeStatuses = pgTable("board_office_statuses", {
  boardId: integer("board_id").notNull().references(() => boardOfficeRoles.boardId, { onDelete: "cascade" }),
  statusId: integer("status_id").notNull(),
  direction: text("direction", { enum: ["source", "target"] }).notNull(),
}, t => ({
  pk: primaryKey({ columns: [t.boardId, t.statusId, t.direction] }),
  directionCheck: check("board_office_statuses_direction_check", sql`${t.direction} in ('source', 'target')`),
  statusBoard: foreignKey({ columns: [t.boardId, t.statusId], foreignColumns: [boardStatuses.boardId, boardStatuses.id], name: "board_office_statuses_same_board_fk" }).onDelete("cascade"),
}));

// ---------------------------------------------------------------------------
// board_statuses — beliebig viele Archiv- und Quittungsquellen pro Board
// ---------------------------------------------------------------------------
export const boardStatuses = pgTable(
  "board_statuses",
  {
    id: serial("id").primaryKey(),
    boardId: integer("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    isLockColumn: boolean("is_lock_column").notNull().default(false),
    isArchiveTrigger: boolean("is_archive_trigger").notNull().default(false),
    isReceiptTrigger: boolean("is_receipt_trigger").notNull().default(false),
    // Retired date-trigger flag, kept only for historical configuration.
    isInstructionTrigger: boolean("is_instruction_trigger")
      .notNull()
      .default(false),
    // Retired date-trigger flag, kept only for historical configuration.
    isTransferTrigger: boolean("is_transfer_trigger").notNull().default(false),
    // Antragsportal (Migration 0121): Antragstellende dürfen hier eine neue Fassung einreichen.
    allowsAmendment: boolean("allows_amendment").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => ({
    boardStatusIdentity: uniqueIndex("board_statuses_board_id_id_uq").on(t.boardId, t.id),
    // Archive and receipt sources intentionally have no uniqueness constraint.
    oneInstrTrigger: uniqueIndex("board_statuses_one_instr_trigger")
      .on(t.boardId)
      .where(sql`${t.isInstructionTrigger} = true`),
    oneTransferTrigger: uniqueIndex("board_statuses_one_transfer_trigger")
      .on(t.boardId)
      .where(sql`${t.isTransferTrigger} = true`),
  }),
);

// ---------------------------------------------------------------------------
// board_archive — Nextcloud-Verbindung pro Board (1:1)
// ---------------------------------------------------------------------------
export const boardArchive = pgTable("board_archive", {
  boardId: integer("board_id")
    .primaryKey()
    .references(() => boards.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  ncUrl: text("nc_url"),
  ncUsername: text("nc_username"),
  ncPasswordEnc: text("nc_password_enc"),
  targetFolder: text("target_folder"),
  // Ordnername-Konfiguration: CSV der Feld-Keys (Reihenfolge zählt) + Trennzeichen
  // (leer = Leerzeichen).
  folderFields: text("folder_fields").notNull().default("number,title"),
  folderSeparator: text("folder_separator").notNull().default(" "),
});

// Antragsnummern-Konfiguration pro Board (1:1).
export const boardNumbering = pgTable("board_numbering", {
  boardId: integer("board_id")
    .primaryKey()
    .references(() => boards.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  prefix: text("prefix").notNull().default(""),
  year: text("year").notNull().default(""),
  code: text("code").notNull().default(""),
  separator: text("separator").notNull().default("_"),
  padding: integer("padding").notNull().default(0),
  next: integer("next").notNull().default(1), // nächste zu vergebende Nummer
});

// PDF-Vorlage für neue Anweisungen pro Board (1:1). Eine fehlende Zeile
// bedeutet: keine Vorlage hinterlegt, Funktion aus. Die Datei liegt wie andere
// lokale Uploads unter UPLOAD_DIR; die DB enthält nur Metadaten und Pfad.
export const boardInstructionForms = pgTable("board_instruction_forms", {
  boardId: integer("board_id")
    .primaryKey()
    .references(() => boards.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  filename: text("filename").notNull(),
  path: text("path").notNull(),
  size: integer("size").notNull(),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  uploadedBy: integer("uploaded_by").references(() => users.id, {
    onDelete: "set null",
  }),
});

// ---------------------------------------------------------------------------
// board_trigger_assignments — Zuweisungs-Aktionen je Board-Trigger. Löst der
// Trigger aus, werden optional alle Zuweisungen entfernt und danach die
// hinterlegten Nutzer (board_trigger_assignees) zusätzlich zugewiesen. Keine
// Zeile = keine Aktion. trigger ∈ TRIGGER_KINDS (lib/constants.ts).
// ---------------------------------------------------------------------------
export const boardTriggerAssignments = pgTable(
  "board_trigger_assignments",
  {
    boardId: integer("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    trigger: text("trigger").notNull(),
    clearAssignees: boolean("clear_assignees").notNull().default(false),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.boardId, t.trigger] }),
    triggerKind: check(
      "board_trigger_assignments_trigger",
      sql`${t.trigger} in ('instruction','transfer','resubmit','receipt','done','archive')`,
    ),
  }),
);

export const boardTriggerAssignees = pgTable(
  "board_trigger_assignees",
  {
    boardId: integer("board_id").notNull(),
    trigger: text("trigger").notNull(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.boardId, t.trigger, t.userId] }),
    config: foreignKey({
      columns: [t.boardId, t.trigger],
      foreignColumns: [boardTriggerAssignments.boardId, boardTriggerAssignments.trigger],
      name: "board_trigger_assignees_config_fk",
    }).onDelete("cascade"),
  }),
);

// ---------------------------------------------------------------------------
// locations — Standorte & Formular-Routing (target_* NICHT cascade)
// ---------------------------------------------------------------------------
export const locations = pgTable("locations", {
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  module: text("module").notNull().default("locations"),
  // Grenze für Vergleichsangebote im Antragsportal (Migration 0122, nur Modul „finance“).
  offerThresholdCents: integer("offer_threshold_cents").notNull().default(3000),
  receiptBrandingEnabled: boolean("receipt_branding_enabled").notNull().default(false),
  receiptOrganization: text("receipt_organization").notNull().default(""),
  receiptLogoPng: text("receipt_logo_png"),
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  enabled: boolean("enabled").notNull().default(false),
  position: integer("position").notNull().default(0),
  targetBoardId: integer("target_board_id").references(() => boards.id, {
    onDelete: "restrict",
  }),
  targetStatusId: integer("target_status_id").references(
    () => boardStatuses.id,
    { onDelete: "restrict" },
  ),
},table=>({moduleName:unique("locations_module_name_unique").on(table.module,table.name)}));

export const applicationFormModules = pgTable("application_form_modules", {
  id: integer("id").primaryKey().default(1),
  activeModule: text("active_module").$type<"locations" | "finance" | null>().default("locations"),
  revision: integer("revision").notNull().default(0),
});

// ---------------------------------------------------------------------------
// cards (vormals "cards") — Karten
// ---------------------------------------------------------------------------
export const cards = pgTable(
  "cards",
  {
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    id: serial("id").primaryKey(),
    boardId: integer("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    statusId: integer("status_id")
      .notNull()
      .references(() => boardStatuses.id, { onDelete: "restrict" }),
    locationId: integer("location_id").references(() => locations.id, {
      onDelete: "set null",
    }),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: integer("locked_by").references(() => users.id, { onDelete: "restrict" }),
    publicStatusId: integer("public_status_id").references(() => boardStatuses.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    applicant: text("applicant").notNull(),
    submitterEmail: text("submitter_email"),
    budgetTitle: text("budget_title"), // optionaler "Haushaltstitel"
    budgetMode: text("budget_mode").notNull().default("single"),
    budgetRevision: integer("budget_revision").notNull().default(0),
    requestedAmount: integer("requested_amount"), // Beantragter Betrag in Cent
    number: text("number"), // Antragsnummer (board-spezifisch, optional)
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    creatorUserId: integer("creator_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    // Zugewiesene Nutzer: n:m über card_assignees (mehrere möglich), NICHT als
    // Spalte hier.
    deadline: text("deadline"), // YYYY-MM-DD
    meeting: text("meeting"), // YYYY-MM-DD
    // Freitext-Referenz auf den Gremienbeschluss (z. B. "Beschluss 12/2026").
    decisionRef: text("decision_ref"),
    instructionDate: text("instruction_date"), // YYYY-MM-DD; legacy field, no automatic date trigger
    transferDate: text("transfer_date"), // YYYY-MM-DD; legacy field, no automatic date trigger
    approvedAmount: integer("approved_amount"), // Genehmigter Betrag in Cent
    actualAmount: integer("actual_amount"), // Tatsächliche Ausgaben in Cent
    priorityId: integer("priority_id").references(() => priorities.id, {
      onDelete: "set null",
    }),
    accountId: integer("account_id").references(() => accounts.id, {
      onDelete: "set null",
    }),
    notes: text("notes"),
    // Hinweis für den Antragsteller — auch öffentlich über den Status-Link sichtbar.
    applicantNote: text("applicant_note"),
    nextcloudLink: text("nextcloud_link"),
    // Gesetzt, wenn der Antragsteller über den Status-Link eine „Nachreichung"
    // eingereicht hat (Gate 1). Markiert die Karte farblich; wird bei jedem
    // Statuswechsel wieder geleert.
    resubmittedAt: timestamp("resubmitted_at", { withTimezone: true }),
    // Antragsportal (Migration 0122): Veranstaltungsdatum, Rückzug, Bescheid, neue Fassung.
    eventDate: date("event_date"),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    withdrawalReason: text("withdrawal_reason"),
    withdrawalSource: text("withdrawal_source").$type<"applicant" | "replacement" | null>(),
    applicationDecision: text("application_decision").$type<"approved" | "rejected" | null>(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedBy: integer("decided_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
    decisionDataHash: text("decision_data_hash"),
    amendedAt: timestamp("amended_at", { withTimezone: true }),
    amendmentSeenAt: timestamp("amendment_seen_at", { withTimezone: true }),
    position: integer("position").notNull().default(0), // Reihenfolge in der Spalte
    // „Done"-Archiv: gesetzt → Karte ist erledigt & ausgeblendet (nicht gelöscht).
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    // Zeitpunkt, seit dem die Karte in der Done-Spalte liegt (für den Sweep).
    doneSince: timestamp("done_since", { withTimezone: true }),
    // Nextcloud failure indicators (durable jobs live in nextcloud_archive_jobs).
    // Schlägt die Archivierung in der Trigger-Spalte fehl
    // (Nextcloud nicht erreichbar, falsches Passwort …), wird sie periodisch
    // erneut versucht, bis sie klappt. Nach >24 h Dauerfehler erscheint eine
    // Warnung auf dem Dashboard. nextcloudLink != NULL = endgültig erledigt.
    // Technical archive fields remain writable after a card lock (migration 0104);
    // frozen card contents and an existing nextcloudLink remain immutable.
    archivePending: boolean("archive_pending").notNull().default(false),
    archiveFirstFailedAt: timestamp("archive_first_failed_at", {
      withTimezone: true,
    }),
    archiveLastAttemptAt: timestamp("archive_last_attempt_at", {
      withTimezone: true,
    }),
    archiveLastError: text("archive_last_error"),
  },
);

// ---------------------------------------------------------------------------
// Independent motion planning; never used as accounting allocations or totals.
export const cardBudgetPlans = pgTable("card_budget_plans", {
  cardId: integer("card_id").primaryKey().references(() => cards.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull().default(0),
  // itemId: Antragsposition (application_items.id) bei Portal-Anträgen, Migration 0131; davonId: optionale davon-Position.
  allocations: jsonb("allocations").$type<{ amount: number; budgetTitle: string; accountId?:number|null; itemId?:number; davonId?:number }[]>().notNull().default([]),
}, (t) => ({ array: check("card_budget_plans_array", sql`jsonb_typeof(${t.allocations}) = 'array'`) }));

export const cardBudgetPlanCorrections = pgTable("card_budget_plan_corrections", {
  id:serial("id").primaryKey(), cardId:integer("card_id").notNull().references(()=>cards.id,{onDelete:"restrict"}),
  revision:integer("revision").notNull(), beforeAllocations:jsonb("before_allocations").$type<{amount:number;budgetTitle:string;accountId?:number|null;itemId?:number;davonId?:number}[]>().notNull(),
  afterAllocations:jsonb("after_allocations").$type<{amount:number;budgetTitle:string;accountId?:number|null;itemId?:number;davonId?:number}[]>().notNull(),
  reason:text("reason").notNull(),userId:integer("user_id").notNull().references(()=>users.id,{onDelete:"restrict"}),createdAt:createdAt(),
  transactionId:bigint("transaction_id",{mode:"number"}).notNull().default(sql`txid_current()`),
},t=>({revisionUnique:uniqueIndex("card_budget_plan_corrections_revision_unique").on(t.cardId,t.revision)}));

// Budget rows are authoritative in positions mode; legacy amounts are maintained totals.
export const cardBudgetPositions = pgTable("card_budget_positions", {
  id: text("id").primaryKey(),
  cardId: integer("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  budgetTitle: text("budget_title"),
  description: text("description"),
  accountId: integer("account_id").notNull().references(() => accounts.id, { onDelete: "restrict" }),
  requestedAmount: integer("requested_amount"),
  approvedAmount: integer("approved_amount"),
  actualAmount: integer("actual_amount"),
}, (t) => ({
  cardIdx: index("card_budget_positions_card_idx").on(t.cardId, t.position),
  accountIdx: index("card_budget_positions_account_idx").on(t.accountId),
  amounts: check("card_budget_positions_amounts", sql`(${t.requestedAmount} is null or ${t.requestedAmount} between 0 and 2000000000) and (${t.approvedAmount} is null or ${t.approvedAmount} between 0 and 2000000000) and (${t.actualAmount} is null or ${t.actualAmount} between 0 and 2000000000)`),
}));

// card_assignees — „Zugewiesen zu" (n:m): eine Karte kann mehreren Nutzern
// zugewiesen sein. Mitgliedschaft = Board-Zugriff prüft die App-Logik.
// ---------------------------------------------------------------------------
export const cardAssignees = pgTable(
  "card_assignees",
  {
    cardId: integer("card_id")
      .notNull()
      .references(() => cards.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.cardId, t.userId] }) }),
);

// ---------------------------------------------------------------------------
// attachments — benannte Slots (je max. 1) + "other" (unbegrenzt)
// ---------------------------------------------------------------------------
export const attachmentFolders = pgTable("attachment_folders", {
  id: serial("id").primaryKey(),
  cardId: integer("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
}, (t) => ({
  cardNameUnique: uniqueIndex("attachment_folders_card_name_uq").on(t.cardId, t.name),
  cardIdUnique: uniqueIndex("attachment_folders_card_id_uq").on(t.cardId, t.id),
}));

export const attachments = pgTable(
  "attachments",
  {
    id: serial("id").primaryKey(),
    cardId: integer("card_id")
      .notNull()
      .references(() => cards.id, { onDelete: "cascade" }),
    kind: text("kind", {
      enum: [
        "finance_request",
        "annex_a",
        "annex_b",
        "student_card",
        "other",
        // Antragsportal (Migration 0122): Bescheid und frühere Antragsfassungen.
        "decision",
        "previous_version",
      ],
    }).notNull(),
    uploadPurpose: text("upload_purpose"), // null = legacy/internal; never infer from filename
    folderId: integer("folder_id"), // null = ticket root; internal organization only
    filename: text("filename").notNull(),
    path: text("path").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    uploadedBy: integer("uploaded_by").references(() => users.id, {
      onDelete: "set null",
    }),
    // E-Rechnungen (Migration 0142): `path` ist immer das lesbare PDF; das unveränderte
    // XML-Original liegt zusätzlich unter `originalPath`, `invoice` sind die Eckdaten.
    invoice: jsonb("invoice").$type<InvoiceSummary>(),
    invoiceKey: text("invoice_key"),
    originalPath: text("original_path"),
    originalSize: integer("original_size"),
    originalSha256: text("original_sha256"),
  },
  (t) => ({
    invoiceKeyIdx: index("attachments_invoice_key_idx").on(t.invoiceKey).where(sql`${t.invoiceKey} IS NOT NULL`),
    originalComplete: check("attachments_original_complete", sql`num_nonnulls(${t.originalPath}, ${t.originalSize}, ${t.originalSha256}) IN (0, 3)`),
    originalInvoice: check("attachments_original_invoice", sql`${t.originalPath} IS NULL OR ${t.invoice} IS NOT NULL`),
    slotUnique: uniqueIndex("attachments_slot_uq")
      .on(t.cardId, t.kind)
      .where(sql`${t.kind} NOT IN ('other', 'previous_version')`),
    folderCard: foreignKey({
      columns: [t.cardId, t.folderId],
      foreignColumns: [attachmentFolders.cardId, attachmentFolders.id],
      name: "attachments_folder_card_fk",
    }),
  }),
);

// ---------------------------------------------------------------------------
// board_card_fields — Sichtbarkeit pro Board
// ---------------------------------------------------------------------------
export const boardCardFields = pgTable(
  "board_card_fields",
  {
    boardId: integer("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    fieldKey: text("field_key").notNull(),
    visible: boolean("visible").notNull().default(true),
    position: integer("position").notNull().default(0), // Reihenfolge der Felder
  },
  (t) => ({ pk: primaryKey({ columns: [t.boardId, t.fieldKey] }) }),
);

// ---------------------------------------------------------------------------
// board_templates — Vorlagen für neue Boards (vom Admin verwaltet)
// ---------------------------------------------------------------------------
export const boardTemplates = pgTable("board_templates", {
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  description: text("description"),
  createdAt: createdAt(),
});

export const boardTemplateStatuses = pgTable(
  "board_template_statuses",
  {
    id: serial("id").primaryKey(),
    templateId: integer("template_id")
      .notNull()
      .references(() => boardTemplates.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    isArchiveTrigger: boolean("is_archive_trigger").notNull().default(false),
    // Spaltenrollen für Antragsboards (Migration 0121); beim Erstellen vorbelegt.
    isLockColumn: boolean("is_lock_column").notNull().default(false),
    isReceiptTrigger: boolean("is_receipt_trigger").notNull().default(false),
    allowsAmendment: boolean("allows_amendment").notNull().default(false),
    role: text("role").$type<"rejected" | "withdrawn" | "expired" | "completed" | "receipt_target" | "resubmit" | null>(),
  },
);

// ---------------------------------------------------------------------------
// Kommentare & Aktivität pro Karte (rein intern)
// ---------------------------------------------------------------------------
export const cardComments = pgTable("card_comments", {
  id: serial("id").primaryKey(),
  cardId: integer("card_id")
    .notNull()
    .references(() => cards.id, { onDelete: "cascade" }),
  userId: integer("user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  body: text("body").notNull(),
  createdAt: createdAt(),
});

export const cardActivity = pgTable("card_activity", {
  id: serial("id").primaryKey(),
  cardId: integer("card_id")
    .notNull()
    .references(() => cards.id, { onDelete: "cascade" }),
  userId: integer("user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  type: text("type").notNull(), // created|status|assignee|attachment_added|attachment_removed
  detail: text("detail"), // vorgerenderter deutscher Text
  createdAt: createdAt(),
});
// Migration 0129: append-only (Trigger `append_only`); nur Papierkorb-Purge der
// ganzen Karte bzw. der FK-Cascade einer endgültig gelöschten Karte entfernt Zeilen.

// ---------------------------------------------------------------------------
// Unveränderliches Dateiprotokoll (Migration 0129) für Kartenanhänge und
// Inventaranhänge. Jede Dateiänderung schreibt in derselben Transaktion genau
// eine Zeile. UPDATE/DELETE weist ein Trigger ab (Ausnahmen: Papierkorb-Purge
// eines ganzen Boards/Inventars; ON DELETE SET NULL von card_id/item_id, wenn
// Karte bzw. Gegenstand endgültig gelöscht sind — die Zeile selbst bleibt).
// Datei-, Vorgangs-, Board- und Nutzer-ID sind bewusst einfache Zahlen ohne FK.
// Nie über REST/MCP ausgegeben.
// ---------------------------------------------------------------------------
export const fileAuditLog = pgTable(
  "file_audit_log",
  {
    id: serial("id").primaryKey(),
    createdAt: createdAt(),
    // FK nur, solange Karte/Gegenstand existieren (danach NULL); card_ref/item_ref
    // und die Beschriftung bleiben als Schnappschuss erhalten.
    cardId: integer("card_id").references(() => cards.id, { onDelete: "set null" }),
    cardRef: integer("card_ref"),
    cardLabel: text("card_label"), // Kartentitel zum Ereigniszeitpunkt
    cardNumber: text("card_number"), // Antragsnummer zum Ereigniszeitpunkt
    itemId: integer("item_id").references((): AnyPgColumn => inventoryItems.id, { onDelete: "set null" }),
    itemRef: integer("item_ref"),
    itemLabel: text("item_label"),
    loanId: integer("loan_id"),
    boardId: integer("board_id"), // Kanban-Board (boards.id) der Karte
    inventoryBoardId: integer("inventory_board_id"), // Inventar (inventory_boards.id) des Gegenstands
    fileTable: text("file_table", { enum: ["attachments", "inventory_attachments"] }).notNull(),
    fileId: integer("file_id"),
    action: text("action").notNull(),
    actorKind: text("actor_kind", { enum: ["user", "system", "public"] }).notNull(),
    actorUserId: integer("actor_user_id"),
    actorName: text("actor_name"),
    filename: text("filename"),
    kind: text("kind"),
    uploadPurpose: text("upload_purpose"),
    folderId: integer("folder_id"),
    folderName: text("folder_name"),
    size: bigint("size", { mode: "number" }),
    mime: text("mime"),
    sha256: text("sha256"), // null = nicht ermittelbar
    storagePath: text("storage_path"), // intern, nie angezeigt
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => ({
    cardIdx: index("file_audit_log_card_idx").on(t.cardId, t.id),
    cardRefIdx: index("file_audit_log_card_ref_idx").on(t.cardRef, t.id),
    boardIdx: index("file_audit_log_board_idx").on(t.boardId, t.id).where(sql`${t.cardId} IS NULL`),
    inventoryBoardIdx: index("file_audit_log_inventory_board_idx").on(t.inventoryBoardId, t.id).where(sql`${t.itemId} IS NULL`),
    itemIdx: index("file_audit_log_item_idx").on(t.itemId, t.id),
    fileIdx: index("file_audit_log_file_idx").on(t.fileTable, t.fileId, t.id),
  }),
);
export type FileAuditLogRow = typeof fileAuditLog.$inferSelect;

// ---------------------------------------------------------------------------
// Antragsformular-Dokumente: vom Admin verwaltete Dateien, die auf der
// öffentlichen Antragsseite unter „Wichtige Dokumente" angezeigt werden.
// ---------------------------------------------------------------------------
export const formDocuments = pgTable("form_documents", {
  id: serial("id").primaryKey(),
  filename: text("filename").notNull(),
  path: text("path").notNull(), // relativer Pfad im UPLOAD_DIR
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  position: integer("position").notNull().default(0),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Konten (frei vom Admin verwaltbare Auswahloptionen für das Kartenfeld "Konto")
// ---------------------------------------------------------------------------
export const accounts = pgTable("accounts", {
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  financeBoardId: integer("finance_board_id").references((): AnyPgColumn => financeBoards.id, { onDelete: "set null" }),
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  iban: text("iban"),
  position: integer("position").notNull().default(0),
  createdAt: createdAt(),
}, t => ({financeBoardIdx:index("accounts_finance_board_idx").on(t.financeBoardId)}));

// Haushaltsjahre (Migration 0119): je Jahr Konten mit genau einem Kassenbuch und
// einer Finanzübersicht; archivierte Jahre sind dauerhaft unveränderlich.
export const fiscalYears = pgTable("fiscal_years", {
  id: serial("id").primaryKey(),
  year: integer("year").notNull().unique(),
  createdBy: integer("created_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  archivedBy: integer("archived_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
});
export const fiscalYearAccounts = pgTable("fiscal_year_accounts", {
  fiscalYearId: integer("fiscal_year_id").notNull().references(() => fiscalYears.id, { onDelete: "restrict" }),
  accountId: integer("account_id").notNull().references(() => accounts.id, { onDelete: "restrict" }),
  createdAt: createdAt(),
}, t => ({ pk: primaryKey({ columns: [t.fiscalYearId, t.accountId] }) }));
// Lesende Archiv-Freigaben (Personen oder Gruppen) für alle archivierten Jahre.
export const archiveAccess = pgTable("archive_access", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").references((): AnyPgColumn => users.id, { onDelete: "cascade" }),
  groupId: integer("group_id").references((): AnyPgColumn => groups.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
});

// Erlaubte Konten für Einplanungen eines Antragsboards (Migration 0118).
// Keine Einträge = keine Einschränkung (Bestand).
export const boardAccounts = pgTable("board_accounts", {
  boardId: integer("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  accountId: integer("account_id").notNull().references(() => accounts.id, { onDelete: "restrict" }),
}, t => ({ pk: primaryKey({ columns: [t.boardId, t.accountId] }), accountIdx: index("board_accounts_account_idx").on(t.accountId) }));

// ---------------------------------------------------------------------------
// Prioritäten — frei im Admin-Panel verwaltbare Auswahloptionen (Anzahl,
// Bezeichnung und Farbe). cards.priority_id verweist hierauf (SET NULL).
// ---------------------------------------------------------------------------
export const priorities = pgTable("priorities", {
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  id: serial("id").primaryKey(),
  label: text("label").notNull(),
  color: text("color").notNull().default("slate"),
  position: integer("position").notNull().default(0),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Finanzübersichten ("Finanzboards")
// ---------------------------------------------------------------------------
export const financeBoards = pgTable("finance_boards", {
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  cashbookId: integer("cashbook_id").references((): AnyPgColumn => cashbooks.id, { onDelete: "set null" }),
  // true = bisherige Version mit Quell-Boards (Standard für Bestand); die
  // Admin-Anlage erzeugt neue Übersichten mit genau einem Konto und
  // Kalenderjahr (false). Migration 0118, unveränderlich.
  legacySources: boolean("legacy_sources").notNull().default(true),
  accountId: integer("account_id").references((): AnyPgColumn => accounts.id, { onDelete: "restrict" }),
  year: integer("year"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  closedBy: integer("closed_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  ownerId: integer("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "restrict" }),
  createdAt: createdAt(),
});

// Betroffene Konten (n:m): nur Karten mit EINEM dieser Konten (und aus einem
// Quell-Board, mit gesetztem Haushaltstitel) fließen in die Auswertung ein.
// Maßgeblich für die Antragsübersicht (und Default für die Ausgaben-Berechnung).
export const financeBoardAccounts = pgTable(
  "finance_board_accounts",
  {
    financeBoardId: integer("finance_board_id")
      .notNull()
      .references(() => financeBoards.id, { onDelete: "cascade" }),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.financeBoardId, t.accountId] }) }),
);

// Optionaler Konten-Override für die Ausgaben-Berechnung (Live & Tatsächlich):
// Teilmenge von finance_board_accounts. Leer = alle betroffenen Konten zählen
// (wie bisher); gesetzt = nur diese Konten fließen in die Ausgaben-Views ein.
export const financeBoardExpenseAccounts = pgTable(
  "finance_board_expense_accounts",
  {
    financeBoardId: integer("finance_board_id")
      .notNull()
      .references(() => financeBoards.id, { onDelete: "cascade" }),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.financeBoardId, t.accountId] }) }),
);

// Freigabe an genau einen Nutzer ODER eine Gruppe (wie board_access).
export const financeBoardAccess = pgTable(
  "finance_board_access",
  {
    id: serial("id").primaryKey(),
    accessLevel: text("access_level", { enum: ["read", "write"] }).notNull().default("write"),
    financeBoardId: integer("finance_board_id")
      .notNull()
      .references(() => financeBoards.id, { onDelete: "cascade" }),
    userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
    groupId: integer("group_id").references(() => groups.id, {
      onDelete: "cascade",
    }),
  },
  (t) => ({
    validAccessLevel: check("finance_board_access_access_level_check", sql`${t.accessLevel} in ('read', 'write')`),
    oneSubject: check(
      "finance_board_access_one_subject",
      sql`(${t.userId} is null) <> (${t.groupId} is null)`,
    ),
    uqUser: uniqueIndex("finance_board_access_user_uq").on(
      t.financeBoardId,
      t.userId,
    ),
    uqGroup: uniqueIndex("finance_board_access_group_uq").on(
      t.financeBoardId,
      t.groupId,
    ),
  }),
);

// Quell-Boards (n:m) — aus diesen werden Karten gezogen.
export const financeBoardSources = pgTable(
  "finance_board_sources",
  {
    financeBoardId: integer("finance_board_id")
      .notNull()
      .references(() => financeBoards.id, { onDelete: "cascade" }),
    boardId: integer("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    accountId: integer("account_id").references(() => accounts.id, { onDelete: "restrict" }),
    // Cards in this source column are excluded only from live expenses.
    expiredStatusId: integer("expired_status_id").references(
      () => boardStatuses.id,
      { onDelete: "set null" },
    ),
  },
  (t) => ({ pk: primaryKey({ columns: [t.financeBoardId, t.boardId] }) }),
);

// Haushaltsplan-Positionen: Ober-/Unterpunkte (parent_id), Beträge in Cent.
export const financePlanItems = pgTable("finance_plan_items", {
  id: serial("id").primaryKey(),
  financeBoardId: integer("finance_board_id")
    .notNull()
    .references(() => financeBoards.id, { onDelete: "cascade" }),
  parentId: integer("parent_id").references(
    (): AnyPgColumn => financePlanItems.id,
    { onDelete: "cascade" },
  ),
  // Einnahme oder Ausgabe — bestimmt die Gruppe in der Übersicht. Nur Ausgaben
  // fließen in die Ausgaben-Auswertungen ein. Für Unterpunkte = Kind des Ober-
  // punkts.
  kind: text("kind", { enum: ["income", "expense"] })
    .notNull()
    .default("expense"),
  haushaltstitel: text("haushaltstitel").notNull().default(""),
  title: text("title").notNull().default(""),
  plannedAmount: integer("planned_amount"), // Cent
  position: integer("position").notNull().default(0),
  // Restbetrag zum Jahresende (Cent, Migration 0130): nur Ausgaben-Haushaltstitel
  // (parent_id NULL, kind expense), 0 … 20 Mio. €; DB-Check
  // finance_plan_items_year_end_reserve_check.
  yearEndReserve: integer("year_end_reserve"),
});

// Finanz-Templates (Haushaltsplan-Vorlagen, vom Admin verwaltet).
export const financeTemplates = pgTable("finance_templates", {
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  createdAt: createdAt(),
});

export const financeTemplateItems = pgTable("finance_template_items", {
  id: serial("id").primaryKey(),
  templateId: integer("template_id")
    .notNull()
    .references(() => financeTemplates.id, { onDelete: "cascade" }),
  parentId: integer("parent_id").references(
    (): AnyPgColumn => financeTemplateItems.id,
    { onDelete: "cascade" },
  ),
  kind: text("kind", { enum: ["income", "expense"] })
    .notNull()
    .default("expense"),
  haushaltstitel: text("haushaltstitel").notNull().default(""),
  title: text("title").notNull().default(""),
  plannedAmount: integer("planned_amount"),
  position: integer("position").notNull().default(0),
  // Restbetrag zum Jahresende (Cent), wie finance_plan_items.year_end_reserve.
  yearEndReserve: integer("year_end_reserve"),
});

// ---------------------------------------------------------------------------
// Persönliche Board-Reihenfolge (je Nutzer frei anordnenbar)
// ---------------------------------------------------------------------------
export const userBoardOrder = pgTable(
  "user_board_order",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    boardId: integer("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.boardId] }) }),
);

export const userFinanceBoardOrder = pgTable(
  "user_finance_board_order",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    financeBoardId: integer("finance_board_id")
      .notNull()
      .references(() => financeBoards.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.financeBoardId] }) }),
);

// ---------------------------------------------------------------------------
// api_tokens — persönliche Zugriffstokens für die externe REST-API (/api/v1)
// Ein Token gehört einem Nutzer und erbt dessen Board-Zugriffe (Eigentum +
// Freigaben über Nutzer/Gruppen + Admin). Gespeichert wird nur der SHA-256-Hash;
// der Klartext wird genau einmal bei der Erstellung angezeigt.
// ---------------------------------------------------------------------------
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    prefix: text("prefix").notNull(), // Anzeige-Präfix (z.B. "orl_ab12cd")
    // Rechtestufe: 'read' = nur GET, 'write' = lesen + schreiben.
    scope: text("scope", { enum: ["read", "write"] })
      .notNull()
      .default("write"),
    // Board-Beschränkung explizit: true = nur die in api_token_boards genannten
    // Boards. Ohne dieses Flag wäre „keine Zeilen" mehrdeutig (nie beschränkt
    // vs. alle Beschränkungs-Boards gelöscht → Token würde unbeabsichtigt alle
    // Boards des Nutzers freigeben).
    restricted: boolean("restricted").notNull().default(false),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => ({
    scopeCheck: check("api_tokens_scope_check", sql`${t.scope} in ('read','write')`),
  }),
);

// Board-Beschränkung eines Tokens (n:m). Maßgeblich ist apiTokens.restricted:
// restricted=false → alle Boards des Nutzers; restricted=true → nur diese Zeilen
// (leere Menge möglich, wenn die Boards gelöscht wurden → kein Zugriff). Immer
// zusätzlich zur Live-Prüfung der Nutzer-Zugriffe — ein Token gewährt nie mehr,
// als der Nutzer selbst aktuell hat.
export const apiTokenBoards = pgTable(
  "api_token_boards",
  {
    tokenId: integer("token_id")
      .notNull()
      .references(() => apiTokens.id, { onDelete: "cascade" }),
    boardId: integer("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tokenId, t.boardId] }) }),
);

// ---------------------------------------------------------------------------
// user_task_prefs — Einstellungen der „Meine Aufgaben"-Übersicht je Nutzer.
// config (jsonb): { boards: { [boardId]: { enabled, excludedStatusIds[], fields[] } } }
// ---------------------------------------------------------------------------
export const userTaskPrefs = pgTable("user_task_prefs", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  config: jsonb("config").notNull().default({}),
});

// ---------------------------------------------------------------------------
// Idempotenz öffentlicher API-Schreibzugriffe
// ---------------------------------------------------------------------------
// Native Apps (Mobilfunk, Timeouts) müssen Requests gefahrlos wiederholen
// können. Der Client schickt je Vorgang einen `Idempotency-Key`; hier liegt
// dessen SHA-256-Hash (nie der Klartext) zusammen mit einem kanonischen
// Fingerprint des Requests und der erzeugten Karte.
//
// Bewusst generisch gehalten (`scope`), damit weitere öffentliche Endpunkte
// dieselbe Tabelle nutzen können. Der Datensatz entsteht IMMER in derselben
// Transaktion wie die Karte — es gibt weder einen Eintrag ohne Karte noch eine
// per API erzeugte Karte ohne Eintrag.
export const apiIdempotencyKeys = pgTable(
  "api_idempotency_keys",
  {
    id: serial("id").primaryKey(),
    scope: text("scope").notNull(), // z. B. 'public-application'
    keyHash: text("key_hash").notNull(), // SHA-256 des Idempotency-Key (hex)
    requestHash: text("request_hash").notNull(), // kanonischer Request-Fingerprint
    // Pseudonyme Kennung des einreichenden Clients (HMAC der IP, siehe
    // lib/client-ip.ts) — NIE die IP selbst. Ein Replay liefert den geheimen
    // Status-Link zurück; ohne diese Bindung genügte ein erratener/abgefangener
    // Idempotency-Key mit identischen Daten, um an den Vorgang eines FREMDEN
    // Clients zu kommen. Weicht die Kennung ab, wird der Schlüssel wie ein
    // Konflikt behandelt (409) statt als Replay beantwortet.
    // NULL = Altbestand aus der Zeit vor dieser Prüfung; solche Zeilen bleiben
    // replay-fähig und verfallen ohnehin nach IDEMPOTENCY_TTL_DAYS.
    clientHash: text("client_hash"),
    // Wird die Karte gelöscht, verfällt auch der Schlüssel — sonst bliebe ein
    // Eintrag zurück, der auf nichts mehr zeigt.
    cardId: integer("card_id")
      .notNull()
      .references(() => cards.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => ({
    uq: uniqueIndex("api_idempotency_keys_scope_key_uq").on(t.scope, t.keyHash),
  }),
);

// ---------------------------------------------------------------------------
// Umfragen / Feedback
// ---------------------------------------------------------------------------
// Feedback-Bereiche routen öffentliche Einreichungen — fachlich exakt wie die
// Standorte des Antragsformulars, nur für /feedback. Bewusst eine eigene
// Tabelle statt eines Flags an `locations`: die beiden Formulare haben eigene
// Bereichslisten, und ein Standort soll nicht versehentlich im Feedback
// auftauchen (oder umgekehrt).
export const feedbackAreas = pgTable("feedback_areas", {
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  receiptBrandingEnabled: boolean("receipt_branding_enabled").notNull().default(false),
  receiptOrganization: text("receipt_organization").notNull().default(""),
  receiptLogoPng: text("receipt_logo_png"),
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  enabled: boolean("enabled").notNull().default(false),
  position: integer("position").notNull().default(0),
  // Wie bei `locations` bewusst RESTRICT statt CASCADE: Ein Board/eine Spalte
  // darf nicht stillschweigend verschwinden, während ein Bereich noch darauf
  // routet — der Admin muss das Routing erst umstellen.
  targetBoardId: integer("target_board_id").references(() => boards.id, {
    onDelete: "restrict",
  }),
  targetStatusId: integer("target_status_id").references(
    () => boardStatuses.id,
    { onDelete: "restrict" },
  ),
  createdAt: createdAt(),
});

// Herkunfts-Snapshot je Feedback-Karte.
//
// Zwei Aufgaben: (1) Feedback-Karten zuverlässig von Antragskarten unterscheiden
// — auch dann noch, wenn der Bereich später gelöscht wurde; (2) die
// ursprüngliche Einreichung unveränderlich festhalten. Intern darf das Gremium
// `cards.applicant`/`cards.notes` bearbeiten; die öffentliche Statusseite und
// die PDF-Eingangsbestätigung zeigen trotzdem weiter das, was eingereicht wurde.
export const feedbackSubmissions = pgTable("feedback_submissions", {
  id: serial("id").primaryKey(),
  // Genau eine Einreichung je Karte; verschwindet die Karte, verschwindet auch
  // der Snapshot.
  cardId: integer("card_id")
    .notNull()
    .unique()
    .references(() => cards.id, { onDelete: "cascade" }),
  // SET NULL: Wird ein Bereich gelöscht, bleiben Karte und Snapshot bestehen —
  // der Name unten trägt die Herkunft weiter.
  areaId: integer("area_id").references(() => feedbackAreas.id, {
    onDelete: "set null",
  }),
  areaName: text("area_name").notNull(), // Snapshot des Bereichsnamens
  submitterName: text("submitter_name").notNull(),
  feedbackText: text("feedback_text").notNull(),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Inventar- & Entleihsystem
// ---------------------------------------------------------------------------
// Inventar-Boards: eigenständige Listen (z. B. je StuRa-Standort oder Fach-
// bereich). Zugriff intern wie bei Kanban-Boards: Eigentümer + Freigaben
// (inventory_board_access). `isPublic` (nur Admin) steuert, ob das Board im
// öffentlichen Bereich /inventar erscheint.
export const inventoryBoards = pgTable("inventory_boards", {
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  ownerId: integer("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "restrict" }),
  isPublic: boolean("is_public").notNull().default(false),
  // In die board-übergreifende Gesamtübersicht (Anlagenverzeichnis) einbeziehen.
  includeInOverview: boolean("include_in_overview").notNull().default(false),
  // Aufgabentracking: Leihvorgänge landen als Karte auf diesem Kanban-Board.
  // Der Antragsteller sieht die Spalten dieses Boards als Status. NULL = aus.
  loanBoardId: integer("loan_board_id").references(() => boards.id, {
    onDelete: "set null",
  }),
  // Erreicht die Karte diese Spalte → Gegenstand gilt als ausgeliehen (Vorgang
  // active). Erreicht sie die „zurückgegeben"-Spalte → Vorgang returned.
  loanActiveStatusId: integer("loan_active_status_id").references(
    () => boardStatuses.id,
    { onDelete: "set null" },
  ),
  loanReturnedStatusId: integer("loan_returned_status_id").references(
    () => boardStatuses.id,
    { onDelete: "set null" },
  ),
  createdAt: createdAt(),
});

// Einstellungen der Gesamtübersicht (Singleton, id=1): Mindestpreis in Cent.
export const inventoryOverviewConfig = pgTable("inventory_overview_config", {
  id: integer("id").primaryKey().default(1),
  minPrice: integer("min_price").notNull().default(0),
});

// Freigabe eines Inventar-Boards an Nutzer ODER Gruppe (read/write), wie board_access.
export const inventoryBoardAccess = pgTable(
  "inventory_board_access",
  {
    id: serial("id").primaryKey(),
    accessLevel: text("access_level", { enum: ["read", "write"] }).notNull().default("write"),
    boardId: integer("board_id")
      .notNull()
      .references(() => inventoryBoards.id, { onDelete: "cascade" }),
    userId: integer("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    groupId: integer("group_id").references(() => groups.id, {
      onDelete: "cascade",
    }),
  },
  (t) => ({
    validAccessLevel: check("inventory_board_access_access_level_check", sql`${t.accessLevel} in ('read', 'write')`),
    oneSubject: check(
      "inventory_board_access_one_subject",
      sql`(${t.userId} is null) <> (${t.groupId} is null)`,
    ),
    uqUser: uniqueIndex("inventory_board_access_board_user_uq").on(
      t.boardId,
      t.userId,
    ),
    uqGroup: uniqueIndex("inventory_board_access_board_group_uq").on(
      t.boardId,
      t.groupId,
    ),
  }),
);

// Erweiterbare Auswahloptionen je Inventar-Board: Kategorien, Standorte,
// Entleihstatus — eine Tabelle, unterschieden über `kind`. Direkt beim Erfassen
// eines Gegenstands erweiterbar (neue Option anlegen).
export const inventoryOptions = pgTable(
  "inventory_options",
  {
    id: serial("id").primaryKey(),
    boardId: integer("board_id")
      .notNull()
      .references(() => inventoryBoards.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // category | location | loan_status
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => ({
    kindCheck: check(
      "inventory_options_kind",
      sql`${t.kind} in ('category','location','loan_status')`,
    ),
    uq: uniqueIndex("inventory_options_board_kind_name_uq").on(
      t.boardId,
      t.kind,
      t.name,
    ),
  }),
);

// Gegenstände eines Inventar-Boards. Entleih-/Mängel-Historie und Belege folgen
// in einer späteren Phase (eigene Tabellen) — hier die Stammdaten.
export const inventoryItems = pgTable("inventory_items", {
  id: serial("id").primaryKey(),
  boardId: integer("board_id")
    .notNull()
    .references(() => inventoryBoards.id, { onDelete: "cascade" }),
  number: text("number"), // Inventarnummer (board-spezifisch, optional/auto)
  name: text("name").notNull().default(""), // Bezeichnung
  // „Artikel/Gruppe": Stücke mit gleichem groupName bilden eine Gruppe (Stückzahl).
  groupName: text("group_name"),
  // Stückzahl dieses EINEN Gegenstands (eine Nummer, aber mehrere physische
  // Einheiten, z. B. 100 Becher). Standard 1. Verfügbare Menge =
  // quantity − Summe der aktuell verliehenen Mengen.
  quantity: integer("quantity").notNull().default(1),
  // Ist der Gegenstand prinzipiell entleihbar? Nicht-entleihbare sind öffentlich
  // unsichtbar. Der laufende Status (verfügbar/entliehen) ergibt sich automatisch
  // aus den Entleihvorgängen.
  lendable: boolean("lendable").notNull().default(true),
  locationId: integer("location_id").references(() => inventoryOptions.id, {
    onDelete: "set null",
  }),
  // Altes manuelles „Entleihstatus"-Select — wird nicht mehr verwendet (Status
  // ist jetzt automatisch). Spalte bleibt für Bestandsdaten erhalten.
  loanStatusId: integer("loan_status_id").references(() => inventoryOptions.id, {
    onDelete: "set null",
  }),
  price: integer("price"), // Kaufpreis in Cent
  purchaseDate: text("purchase_date"), // YYYY-MM-DD
  vendor: text("vendor"), // Händler
  serialNumber: text("serial_number"), // Seriennummer (nur intern sichtbar)
  // Interner Zustand des einzelnen Stücks. defect/lost landen im Archiv und
  // sind nicht entleihbar / öffentlich unsichtbar.
  condition: text("condition").notNull().default("active"), // active|defect|lost
  conditionNote: text("condition_note"), // Grund/Notiz zum Zustand (Archiv)
  notes: text("notes"),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  creatorUserId: integer("creator_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
}, (t) => ({
  conditionCheck: check(
    "inventory_items_condition",
    sql`${t.condition} in ('active','defect','lost')`,
  ),
  quantityCheck: check("inventory_items_quantity", sql`${t.quantity} >= 1`),
}));

// n:m Gegenstand ↔ Kategorie-Option (Multiselect).
export const inventoryItemCategories = pgTable(
  "inventory_item_categories",
  {
    itemId: integer("item_id")
      .notNull()
      .references(() => inventoryItems.id, { onDelete: "cascade" }),
    optionId: integer("option_id")
      .notNull()
      .references(() => inventoryOptions.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.itemId, t.optionId] }) }),
);

// Sichtbare/konfigurierbare Felder je Inventar-Board (wie board_card_fields).
export const inventoryBoardFields = pgTable(
  "inventory_board_fields",
  {
    boardId: integer("board_id")
      .notNull()
      .references(() => inventoryBoards.id, { onDelete: "cascade" }),
    fieldKey: text("field_key").notNull(),
    visible: boolean("visible").notNull().default(true),
    position: integer("position").notNull().default(0),
  },
  (t) => ({ pk: primaryKey({ columns: [t.boardId, t.fieldKey] }) }),
);

// Auto-Inventarnummer je Board (wie board_numbering).
export const inventoryNumbering = pgTable("inventory_numbering", {
  boardId: integer("board_id")
    .primaryKey()
    .references(() => inventoryBoards.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  prefix: text("prefix").notNull().default(""),
  year: text("year").notNull().default(""),
  code: text("code").notNull().default(""),
  separator: text("separator").notNull().default("_"),
  padding: integer("padding").notNull().default(0),
  next: integer("next").notNull().default(1),
});

// Entleihvorgänge je Gegenstand (Historie). status='active' (und returnedAt
// NULL) = laufend → bestimmt „aktuell bei". 'requested' = öffentliche Anfrage,
// die intern noch geprüft wird; 'rejected' = abgelehnt; 'returned' = zurück.
export const inventoryLoans = pgTable(
  "inventory_loans",
  {
    id: serial("id").primaryKey(),
    itemId: integer("item_id")
      .notNull()
      .references(() => inventoryItems.id, { onDelete: "cascade" }),
    // requested → contract_provided → contract_signed → active → returned;
    // rejected/withdrawn sind Endzustände vor der Annahme.
    status: text("status").notNull().default("active"),
    token: text("token"), // öffentlicher Status-Link bei Anfragen (sonst NULL)
    borrower: text("borrower").notNull(), // Entleiher
    borrowerEmail: text("borrower_email"), // bei öffentlicher Anfrage Pflicht
    purpose: text("purpose"), // Verwendungsort/Zweck
    startDate: text("start_date"), // YYYY-MM-DD
    endDate: text("end_date"), // YYYY-MM-DD (entliehen bis)
    // Angefragte Stückzahl (bei Anfrage gesetzt, unveränderlich). Die bestätigte
    // Stückzahl = Anzahl der aktuell zugeordneten Stücke (inventory_loan_items).
    requestedQuantity: integer("requested_quantity").notNull().default(1),
    returnedAt: timestamp("returned_at", { withTimezone: true }), // null = laufend
    notes: text("notes"),
    // Hinweise des Verleihers an den Entleiher — über den Status-Link sichtbar.
    borrowerNote: text("borrower_note"),
    // Aufgabentracking: verknüpfte Kanban-Karte (NULL = kein Ziel-Board gesetzt).
    cardId: integer("card_id").references(() => cards.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    createdBy: integer("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (t) => ({
    statusCheck: check(
      "inventory_loans_status",
      sql`${t.status} in ('requested','contract_provided','contract_signed','active','returned','rejected','withdrawn')`,
    ),
    tokenUq: uniqueIndex("inventory_loans_token_uq").on(t.token),
  }),
);

// Ein Entleihvorgang reserviert 1..n konkrete Stücke (Stückzahl-Ausleihe).
export const inventoryLoanItems = pgTable(
  "inventory_loan_items",
  {
    loanId: integer("loan_id")
      .notNull()
      .references(() => inventoryLoans.id, { onDelete: "cascade" }),
    itemId: integer("item_id")
      .notNull()
      .references(() => inventoryItems.id, { onDelete: "cascade" }),
    // Reservierte Menge dieses Stücks im Vorgang. Einzel-/Gruppen-Stücke: 1.
    // Mengen-Gegenstand: die entliehene Anzahl (1..item.quantity).
    quantity: integer("quantity").notNull().default(1),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.loanId, t.itemId] }),
    quantityCheck: check(
      "inventory_loan_items_quantity",
      sql`${t.quantity} >= 1`,
    ),
  }),
);

// Mängel je Gegenstand (Historie). resolvedAt IS NULL = bekannter offener Mangel.
export const inventoryDefects = pgTable("inventory_defects", {
  id: serial("id").primaryKey(),
  itemId: integer("item_id")
    .notNull()
    .references(() => inventoryItems.id, { onDelete: "cascade" }),
  description: text("description").notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }), // null = offen
  createdAt: createdAt(),
  createdBy: integer("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
});

// Dateien je Gegenstand (append-only Historie): Kaufbelege, Leihanträge,
// Leihverträge. Nie automatisch gelöscht → Nachvollziehbarkeit. loanId
// verknüpft Leihantrag/-vertrag optional mit dem konkreten Entleihvorgang.
//
// AUSNAHME `student_card`: Der bei einer öffentlichen Anfrage hochgeladene
// Studierendenausweis ist ein Ausweisdokument und damit deutlich sensibler als
// die übrigen Arten. Er ist bewusst ein EIGENER kind — nicht `loan_request` —,
// weil `loan_request` über den öffentlichen Status-Token abrufbar ist. Der
// Ausweis wird ausschließlich intern (nach Board-Zugriffsprüfung) ausgeliefert
// und beim Löschen des Vorgangs mitgelöscht — auf BEIDEN Wegen: direkt über
// `deleteLoan` (lib/inventory-loans.ts) und über den FK-Cascade, wenn das
// Leit-Stück des Vorgangs gelöscht wird (`deleteInventoryItem` in
// lib/inventory-items.ts). Der zweite Weg braucht eine eigene Behandlung, weil
// `loan_id` unten ON DELETE SET NULL ist: Der Cascade nähme den Vorgang mit,
// den Ausweis aber nicht — er bliebe unzugeordnet am Gegenstand liegen, an dem
// er hängt (nicht zwingend das gelöschte Stück, siehe removeLoanItem).
export const inventoryAttachments = pgTable(
  "inventory_attachments",
  {
    id: serial("id").primaryKey(),
    itemId: integer("item_id")
      .notNull()
      .references(() => inventoryItems.id, { onDelete: "cascade" }),
    // Beim Löschen eines Vorgangs würde `set null` den Ausweis als verwaiste,
    // unzugeordnete Datei zurücklassen — deleteLoan löscht student_card-Anhänge
    // deshalb vorher explizit inkl. Datei.
    loanId: integer("loan_id").references(() => inventoryLoans.id, {
      onDelete: "set null",
    }),
    // receipt | loan_request | loan_contract | student_card | other
    kind: text("kind").notNull(),
    filename: text("filename").notNull(),
    path: text("path").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    uploadedAt: createdAt(),
    uploadedBy: integer("uploaded_by").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (t) => ({
    kindCheck: check(
      "inventory_attachments_kind",
      sql`${t.kind} in ('receipt','loan_request','loan_contract','student_card','other')`,
    ),
  }),
);

// Persönliche Reihenfolge der Inventar-Boards je Nutzer (wie user_board_order).
export const userInventoryBoardOrder = pgTable(
  "user_inventory_board_order",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    boardId: integer("board_id")
      .notNull()
      .references(() => inventoryBoards.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.boardId] }) }),
);

// ---------------------------------------------------------------------------
// Typen
// ---------------------------------------------------------------------------
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Group = typeof groups.$inferSelect;
export type Board = typeof boards.$inferSelect;
export type BoardStatus = typeof boardStatuses.$inferSelect;
export type BoardArchive = typeof boardArchive.$inferSelect;
export type BoardNumbering = typeof boardNumbering.$inferSelect;
export type BoardInstructionForm = typeof boardInstructionForms.$inferSelect;
export type Location = typeof locations.$inferSelect;
export type Card = typeof cards.$inferSelect;
export type NewCard = typeof cards.$inferInsert;
export type Attachment = typeof attachments.$inferSelect;
export type BoardCardField = typeof boardCardFields.$inferSelect;
export type BoardTemplate = typeof boardTemplates.$inferSelect;
export type BoardTemplateStatus = typeof boardTemplateStatuses.$inferSelect;
export type PriorityRow = typeof priorities.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type FormDocument = typeof formDocuments.$inferSelect;
export type CardComment = typeof cardComments.$inferSelect;
export type CardActivity = typeof cardActivity.$inferSelect;
export type FinanceBoard = typeof financeBoards.$inferSelect;
export type FinancePlanItem = typeof financePlanItems.$inferSelect;
export type FinanceTemplate = typeof financeTemplates.$inferSelect;
export type FinanceTemplateItem = typeof financeTemplateItems.$inferSelect;
export type ApiToken = typeof apiTokens.$inferSelect;
export type ApiTokenScope = ApiToken["scope"];
export type UserTaskPrefs = typeof userTaskPrefs.$inferSelect;
export type ApiIdempotencyKey = typeof apiIdempotencyKeys.$inferSelect;
export type FeedbackArea = typeof feedbackAreas.$inferSelect;
export type FeedbackSubmission = typeof feedbackSubmissions.$inferSelect;
export type InventoryBoard = typeof inventoryBoards.$inferSelect;
export type InventoryBoardAccess = typeof inventoryBoardAccess.$inferSelect;
export type InventoryOption = typeof inventoryOptions.$inferSelect;
export type InventoryItem = typeof inventoryItems.$inferSelect;
export type NewInventoryItem = typeof inventoryItems.$inferInsert;
export type InventoryBoardField = typeof inventoryBoardFields.$inferSelect;
export type InventoryNumbering = typeof inventoryNumbering.$inferSelect;
export type InventoryLoan = typeof inventoryLoans.$inferSelect;
export type InventoryDefect = typeof inventoryDefects.$inferSelect;
export type InventoryAttachment = typeof inventoryAttachments.$inferSelect;

// OAuth clients and revocable MCP grants. Only hashes of codes/tokens are stored.
export const mcpClients = pgTable("mcp_clients", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
  createdAt: createdAt(),
});
export const mcpGrants = pgTable(
  "mcp_grants",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => mcpClients.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    scope: text("scope", { enum: ["read", "write"] }).notNull(),
    restricted: boolean("restricted").notNull().default(true),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => ({
    scopeCheck: check(
      "mcp_grants_scope_check",
      sql`${t.scope} in ('read','write')`,
    ),
  }),
);
export const mcpGrantBoards = pgTable(
  "mcp_grant_boards",
  {
    grantId: text("grant_id")
      .notNull()
      .references(() => mcpGrants.id, { onDelete: "cascade" }),
    boardId: integer("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.grantId, t.boardId] }) }),
);
export const mcpCodes = pgTable("mcp_codes", {
  hash: text("hash").primaryKey(),
  grantId: text("grant_id")
    .notNull()
    .references(() => mcpGrants.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  challenge: text("challenge").notNull(),
  resource: text("resource").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
});
export const mcpTokens = pgTable(
  "mcp_tokens",
  {
    hash: text("hash").primaryKey(),
    grantId: text("grant_id")
      .notNull()
      .references(() => mcpGrants.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["access", "refresh"] }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (t) => ({
    grantIdx: index("mcp_tokens_grant_idx").on(t.grantId),
    expiryIdx: index("mcp_tokens_expiry_idx").on(t.expiresAt),
  }),
);

// Instance-wide mail transport. Credentials are encrypted and never serialized.
export const smtpSettings = pgTable("smtp_settings", {
  id: integer("id").primaryKey().default(1), enabled: boolean("enabled").notNull().default(false),
  host: text("host").notNull(), port: integer("port").notNull().default(587),
  security: text("security", { enum: ["starttls", "tls", "none"] }).notNull().default("starttls"),
  username: text("username"), passwordEnc: text("password_enc"),
  fromEmail: text("from_email").notNull(), fromName: text("from_name").notNull().default("Orlina"), replyTo: text("reply_to"),
}, t => ({ singleton: check("smtp_settings_singleton", sql`${t.id} = 1`), securityCheck: check("smtp_settings_security_check", sql`${t.security} in ('starttls','tls','none')`), portCheck: check("smtp_settings_port_check", sql`${t.port} between 1 and 65535`) }));

export const boardEmailRules = pgTable("board_email_rules", {
  statusId: integer("status_id").primaryKey().references(() => boardStatuses.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false), recipients: text("recipients").array().notNull().default(sql`'{}'::text[]`),
});
export const emailConfirmationSettings = pgTable("email_confirmation_settings", {
  id: serial("id").primaryKey(), kind: text("kind", { enum: ["application", "feedback", "inventory"] }).notNull(),
  boardId: integer("board_id").references(() => boards.id, { onDelete: "cascade" }),
  inventoryBoardId: integer("inventory_board_id").references(() => inventoryBoards.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
}, t => ({ boardKind: uniqueIndex("email_confirmation_board_kind_uq").on(t.boardId, t.kind), inventory: uniqueIndex("email_confirmation_inventory_uq").on(t.inventoryBoardId),
  subjectCheck: check("email_confirmation_subject_check", sql`(${t.kind} in ('application','feedback') and ${t.boardId} is not null and ${t.inventoryBoardId} is null) or (${t.kind} = 'inventory' and ${t.inventoryBoardId} is not null and ${t.boardId} is null)`) }));
export const emailOutbox = pgTable("email_outbox", {
  id: serial("id").primaryKey(), kind: text("kind", { enum: ["status", "application", "feedback", "inventory"] }).notNull(),
  recipient: text("recipient").notNull(), payload: jsonb("payload").$type<EmailPayload>().notNull(),
  state: text("state", { enum: ["pending", "sending", "sent", "failed"] }).notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0), nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  lockedAt: timestamp("locked_at", { withTimezone: true }), sentAt: timestamp("sent_at", { withTimezone: true }), lastErrorCode: text("last_error_code"), createdAt: createdAt(),
}, t => ({ due: index("email_outbox_due_idx").on(t.state, t.nextAttemptAt), stateCheck: check("email_outbox_state_check", sql`${t.state} in ('pending','sending','sent','failed')`), kindCheck: check("email_outbox_kind_check", sql`${t.kind} in ('status','application','feedback','inventory')`) }));

// Meeting areas own permissions; meetings never grant source-board access.
export const meetingAreaTemplates = pgTable("meeting_area_templates", {
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  id: serial("id").primaryKey(), name: text("name").notNull().unique(), description: text("description").notNull().default(""),
  topics: jsonb("topics").$type<DefaultTopic[]>().notNull().default(sql`'[]'::jsonb`),
  revision: integer("revision").notNull().default(0), createdAt: createdAt(),
});
export const meetingAreas = pgTable("meeting_areas", {
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  includeMiscellaneous: boolean("include_miscellaneous").notNull().default(false),
  defaultTopics: jsonb("default_topics").$type<DefaultTopic[]>().notNull().default(sql`'[]'::jsonb`),
  defaultTopicsRevision: integer("default_topics_revision").notNull().default(0),
  defaultTopicsTemplateId: integer("default_topics_template_id").references(() => meetingAreaTemplates.id, {onDelete:"set null"}),
  wordTemplatePath: text("word_template_path"),
  wordTemplateName: text("word_template_name"),
  wordTemplateRevision: integer("word_template_revision").notNull().default(0),
  wordConfiguration: jsonb("word_configuration").$type<MeetingWordConfiguration>(),
  publicNumbering: text("public_numbering", { enum: ["arabic", "roman"] }).notNull().default("arabic"),
  nonPublicNumbering: text("non_public_numbering", { enum: ["arabic", "roman"] }).notNull().default("roman"),
  firstSection: text("first_section", { enum: ["public", "non_public"] }).notNull().default("public"),
  id: serial("id").primaryKey(), name: text("name").notNull(), description: text("description").notNull().default(""),
  financeMotionTemplate: text("finance_motion_template").notNull().default(""),
  financeBoardId: integer("finance_board_id").references(() => boards.id, { onDelete: "set null" }),
  financeSourceStatusIds: integer("finance_source_status_ids").array().notNull().default(sql`'{}'::integer[]`),
  financeTargetStatusId: integer("finance_target_status_id").references(() => boardStatuses.id, { onDelete: "set null" }),
  ownerId: integer("owner_id").notNull().references(() => users.id), createdAt: createdAt(),
}, t => ({
  publicNumberingCheck: check("meeting_areas_public_numbering_check", sql`${t.publicNumbering} in ('arabic','roman')`),
  nonPublicNumberingCheck: check("meeting_areas_non_public_numbering_check", sql`${t.nonPublicNumbering} in ('arabic','roman')`),
  firstSectionCheck: check("meeting_areas_first_section_check", sql`${t.firstSection} in ('public','non_public')`),
}));
export const meetings = pgTable("meetings", {
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  defaultsApplied: boolean("defaults_applied").notNull().default(false),
  id: serial("id").primaryKey(),
  areaId: integer("area_id").notNull().references(() => meetingAreas.id),
  ownerId: integer("owner_id").notNull().references(() => users.id),
  title: text("title").notNull(), committee: text("committee").notNull().default(""),
  startsAt: timestamp("starts_at", { withTimezone: true }),
  location: text("location").notNull().default(""), chair: text("chair").notNull().default(""),
  submissionDeadline: timestamp("submission_deadline", { withTimezone: true }),
  state: text("state", { enum: ["planning", "invited", "held", "closed"] }).notNull().default("planning"),
  revision: integer("revision").notNull().default(0), createdAt: createdAt(),
}, t => ({ stateCheck: check("meetings_state_check", sql`${t.state} in ('planning','invited','held','closed')`) }));

export const meetingAreaAccess = pgTable("meeting_area_access", {
  id: serial("id").primaryKey(),
  areaId: integer("area_id").notNull().references(() => meetingAreas.id, { onDelete: "cascade" }),
  userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
  groupId: integer("group_id").references(() => groups.id, { onDelete: "cascade" }),
  accessLevel: text("access_level", { enum: ["read", "write"] }).notNull().default("read"),
}, t => ({ subject: check("meeting_area_access_subject_check", sql`(${t.userId} is null) <> (${t.groupId} is null)`),
  level: check("meeting_area_access_level_check", sql`${t.accessLevel} in ('read','write')`),
  person: uniqueIndex("meeting_area_access_person_uq").on(t.areaId, t.userId),
  group: uniqueIndex("meeting_area_access_group_uq").on(t.areaId, t.groupId) }));

export const meetingAreaManagers = pgTable("meeting_area_managers", {
  areaId: integer("area_id").notNull().references(() => meetingAreas.id, { onDelete: "cascade" }),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  grantedById: integer("granted_by_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, t => ({ pk: primaryKey({ columns: [t.areaId, t.userId] }) }));

export const meetingBoards = pgTable("meeting_boards", {
  meetingId: integer("meeting_id").notNull().references(() => meetings.id, { onDelete: "cascade" }),
  boardId: integer("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
}, t => ({ pk: primaryKey({ columns: [t.meetingId, t.boardId] }) }));

export const meetingTopics = pgTable("meeting_topics", {
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  isMiscellaneous: boolean("is_miscellaneous").notNull().default(false),
  id: serial("id").primaryKey(),
  resolvedAt: timestamp("resolved_at",{withTimezone:true}),
  originTopicId: integer("origin_topic_id").references((): AnyPgColumn => meetingTopics.id, {onDelete:"set null"}),
  previousTopicId: integer("previous_topic_id").references((): AnyPgColumn => meetingTopics.id, {onDelete:"set null"}),
  transferred: boolean("transferred").notNull().default(false),
  hiddenAfterTransfer: boolean("hidden_after_transfer").notNull().default(false),
  isFinanceTopic: boolean("is_finance_topic").notNull().default(false),
  isFinanceItem: boolean("is_finance_item").notNull().default(false),
  financeCardId: integer("finance_card_id").references(() => cards.id, { onDelete: "set null" }),
  parentId: integer("parent_id").references((): AnyPgColumn => meetingTopics.id, { onDelete: "set null" }),
  meetingId: integer("meeting_id").references(() => meetings.id, { onDelete: "cascade" }),
  createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
  title: text("title").notNull(), description: text("description").notNull().default(""),
  motion: text("motion").notNull().default(""), presenter: text("presenter").notNull().default(""),
  kind: text("kind", { enum: ["information", "discussion", "decision"] }).notNull().default("discussion"),
  durationMinutes: integer("duration_minutes").notNull().default(10),
  confidential: boolean("confidential").notNull().default(false),
  section: text("section", { enum: ["opening", "public", "non_public"] }).notNull().default("public"),
  state: text("state", { enum: ["proposed", "scheduled", "treated", "deferred", "withdrawn"] }).notNull().default("proposed"),
  outcome: text("outcome").notNull().default(""), position: integer("position").notNull().default(0),
  createdAt: createdAt(),
}, t => ({ miscellaneousUnique: uniqueIndex("meeting_topics_miscellaneous_uq").on(t.meetingId).where(sql`${t.isMiscellaneous} = true`), miscellaneousCheck: check("meeting_topics_miscellaneous_check", sql`not ${t.isMiscellaneous} or (${t.meetingId} is not null and ${t.parentId} is null and ${t.section} = 'public' and not ${t.isFinanceTopic} and not ${t.isFinanceItem})`), sectionCheck: check("meeting_topics_section_check", sql`${t.section} in ('opening','public','non_public')`), originIndex: index("meeting_topics_origin_idx").on(t.originTopicId), previousIndex: index("meeting_topics_previous_idx").on(t.previousTopicId), meetingOrder: index("meeting_topics_order_idx").on(t.meetingId, t.position, t.id),
  financeRoot: uniqueIndex("meeting_topics_finance_root_uq").on(t.meetingId).where(sql`${t.isFinanceTopic} = true and ${t.transferred} = false and ${t.deletedAt} is null`),
  financeCard: uniqueIndex("meeting_topics_finance_card_uq").on(t.meetingId, t.financeCardId).where(sql`${t.transferred} = false and ${t.deletedAt} is null`),
  financeRootCheck: check("meeting_topics_finance_root_check", sql`not ${t.isFinanceTopic} or (${t.parentId} is null and ${t.meetingId} is not null and not ${t.isFinanceItem})`),
  kindCheck: check("meeting_topics_kind_check", sql`${t.kind} in ('information','discussion','decision')`),
  stateCheck: check("meeting_topics_state_check", sql`${t.state} in ('proposed','scheduled','treated','deferred','withdrawn')`),
  durationCheck: check("meeting_topics_duration_check", sql`${t.durationMinutes} between 1 and 480`) }));

// Append-only lifecycle events for proposals originating in a private topic.
export const meetingTopicActivity = pgTable("meeting_topic_activity", {
  id: serial("id").primaryKey(),
  originTopicId: integer("origin_topic_id").notNull().references(() => meetingTopics.id, {onDelete:"cascade"}),
  topicId: integer("topic_id").references(() => meetingTopics.id, {onDelete:"set null"}),
  state: text("state", {enum:["proposed","scheduled","treated","deferred","withdrawn","resolved"]}).notNull(),
  baseline: boolean("baseline").notNull().default(false),
  occurredAt: timestamp("occurred_at",{withTimezone:true}).notNull().default(sql`clock_timestamp()`),
},t=>({originOrder:index("meeting_topic_activity_origin_order_idx").on(t.originTopicId,t.occurredAt,t.id),stateCheck:check("meeting_topic_activity_state_check",sql`${t.state} in ('proposed','scheduled','treated','deferred','withdrawn','resolved')`)}));

export const meetingTopicCards = pgTable("meeting_topic_cards", {
  topicId: integer("topic_id").notNull().references(() => meetingTopics.id, { onDelete: "cascade" }),
  cardId: integer("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
}, t => ({ pk: primaryKey({ columns: [t.topicId, t.cardId] }) }));

export const meetingDocuments = pgTable("meeting_documents", {
  id: serial("id").primaryKey(),
  topicId: integer("topic_id").notNull().references(() => meetingTopics.id, { onDelete: "cascade" }),
  // Datei (path/mime/size) oder Link (url); filename ist dann die Bezeichnung.
  filename: text("filename").notNull(), path: text("path"), mime: text("mime"), size: integer("size"), url: text("url"),
  uploadedBy: integer("uploaded_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

// Additional equal owners; owner_id remains one owner for existing integrations.
export const boardOwners = pgTable("board_owners", {
  boardId: integer("board_id").notNull().references(()=>boards.id,{onDelete:"cascade"}),
  userId: integer("user_id").notNull().references(()=>users.id,{onDelete:"cascade"}),
},t=>({pk:primaryKey({columns:[t.boardId,t.userId]})}));
export const financeBoardOwners = pgTable("finance_board_owners", {
  boardId: integer("board_id").notNull().references(()=>financeBoards.id,{onDelete:"cascade"}),
  userId: integer("user_id").notNull().references(()=>users.id,{onDelete:"cascade"}),
},t=>({pk:primaryKey({columns:[t.boardId,t.userId]})}));
export const inventoryBoardOwners = pgTable("inventory_board_owners", {
  boardId: integer("board_id").notNull().references(()=>inventoryBoards.id,{onDelete:"cascade"}),
  userId: integer("user_id").notNull().references(()=>users.id,{onDelete:"cascade"}),
},t=>({pk:primaryKey({columns:[t.boardId,t.userId]})}));
export const inventoryBoardManagers = pgTable("inventory_board_managers", {
  boardId: integer("board_id").notNull().references(() => inventoryBoards.id, { onDelete: "cascade" }),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  grantedById: integer("granted_by_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, t => ({ pk: primaryKey({ columns: [t.boardId, t.userId] }) }));
export const receiptBranding = pgTable("receipt_branding", {
  id: integer("id").primaryKey().default(1),
  organization: text("organization").notNull().default(""),
  logoPng: text("logo_png"),
},t=>({singleton:check("receipt_branding_singleton",sql`${t.id}=1`)}));


// Cashbook content is session-bound; no bearer API expansion.
export const cashbooks = pgTable("cashbooks", {
 year:integer("year").notNull().default(sql`extract(year from CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Berlin')::integer`),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  financeBoardId: integer("finance_board_id").references((): AnyPgColumn => financeBoards.id, { onDelete: "set null" }),
  accountId: integer("account_id").references((): AnyPgColumn => accounts.id, { onDelete: "restrict" }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  closedBy: integer("closed_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  /** Anfangsbestand zum 01.01. in Cent (Übertrag aus dem Vorjahr); keine Buchung (Migration 0138). */
  openingBalance: bigint("opening_balance", { mode: "number" }),
  /** Optionaler Einnahmetitel des Haushaltsplans, dem der Anfangsbestand zugerechnet wird. */
  openingBalanceTitle: text("opening_balance_title"),
 id: serial("id").primaryKey(), name:text("name").notNull(), ownerId:integer("owner_id").notNull().references(()=>users.id,{onDelete:"restrict"}),
 config:jsonb("config").$type<CashbookConfig>().notNull(), revision:integer("revision").notNull().default(0), nextNumber:integer("next_number").notNull().default(1), nextBookingNumber:integer("next_booking_number").notNull().default(1), createdAt:createdAt(),
}, t => ({yearCheck:check("cashbooks_year_check",sql`${t.year} between 1900 and 9998`),financeBoardIdx:index("cashbooks_finance_board_idx").on(t.financeBoardId)}));
export const cashbookAccess = pgTable("cashbook_access", {
 id:serial("id").primaryKey(),cashbookId:integer("cashbook_id").notNull().references(()=>cashbooks.id,{onDelete:"restrict"}),userId:integer("user_id").references(()=>users.id,{onDelete:"restrict"}),groupId:integer("group_id").references(()=>groups.id,{onDelete:"restrict"}),accessLevel:text("access_level").notNull(),
});
export const cashbookEntries = pgTable("cashbook_entries", {
 /** Ausgabe (Anweisung mit Unterschriften) oder direkt gebuchte Einnahme (Migration 0138). */
 kind:text("kind").$type<CashbookEntryKind>().notNull().default("expense"),
 bookingNumber:text("booking_number"),
 flagResolvedAt:timestamp("flag_resolved_at",{withTimezone:true}),flagResolvedBy:integer("flag_resolved_by").references(()=>users.id,{onDelete:"restrict"}),
 flaggedAt:timestamp("flagged_at",{withTimezone:true}),flaggedBy:integer("flagged_by").references(()=>users.id,{onDelete:"restrict"}),flagReason:text("flag_reason"),
 id:serial("id").primaryKey(),cashbookId:integer("cashbook_id").notNull().references(()=>cashbooks.id,{onDelete:"restrict"}), creatorId:integer("creator_id").notNull().references(()=>users.id,{onDelete:"restrict"}),
 state:text("state").notNull().default("draft"),revision:integer("revision").notNull().default(0),data:jsonb("data").$type<CashbookPayment>().notNull(),role:text("role").$type<CashbookRole>().notNull(),secondSignerId:integer("second_signer_id").references(()=>users.id,{onDelete:"restrict"}),
 files:jsonb("files").$type<CashbookFile[]>().notNull().default([]),firstSignedAt:timestamp("first_signed_at",{withTimezone:true}),secondSignedAt:timestamp("second_signed_at",{withTimezone:true}),
 authorizedAt:timestamp("authorized_at",{withTimezone:true}),bookingDate:text("booking_date"),officeDone:boolean("office_done").notNull().default(false),
 correctsId:integer("corrects_id").references(():AnyPgColumn=>cashbookEntries.id,{onDelete:"restrict"}),correctionReason:text("correction_reason"),createdAt:createdAt(),
},t=>({bookingNumberUnique:uniqueIndex("cashbook_booking_number_unique").on(t.cashbookId,t.bookingNumber),bookingNumberState:check("cashbook_booking_number_state",sql`(${t.state}='posted') = (${t.bookingNumber} is not null)`),flagResolutionConsistent:check("cashbook_flag_resolution_consistent",sql`(${t.flagResolvedAt} is null and ${t.flagResolvedBy} is null) or (${t.flagResolvedAt} is not null and ${t.flagResolvedBy} is not null and ${t.flaggedAt} is not null and ${t.flagResolvedAt}>=${t.flaggedAt})`),emergencyFlagConsistent:check("cashbook_emergency_flag_consistent",sql`(${t.flaggedAt} is null and ${t.flaggedBy} is null and ${t.flagReason} is null) or (${t.flaggedAt} is not null and ${t.flaggedBy} is not null and ${t.state}='posted' and ${t.correctsId} is null and (${t.flagReason} is null or length(${t.flagReason})<=4000))`)}));
export const cashbookActivity=pgTable("cashbook_activity",{
 id:serial("id").primaryKey(),cashbookId:integer("cashbook_id").notNull().references(()=>cashbooks.id,{onDelete:"restrict"}),entryId:integer("entry_id").references(()=>cashbookEntries.id,{onDelete:"restrict"}),userId:integer("user_id").notNull().references(()=>users.id,{onDelete:"restrict"}),type:text("type").notNull(),detail:jsonb("detail").$type<Record<string,unknown>>().notNull(),createdAt:createdAt(),
});

// Recycle-bin lifecycle metadata. Content/files stay in their original tables
// until an authorized whole-resource purge; no bearer API exposes this table.
export const trashEntries = pgTable("trash_entries", {
 id:serial("id").primaryKey(), kind:text("kind").notNull(), entityId:integer("entity_id").notNull(), label:text("label").notNull(),
 deletedBy:integer("deleted_by").references(()=>users.id,{onDelete:"set null"}), deletedAt:timestamp("deleted_at",{withTimezone:true}).notNull(), expiresAt:timestamp("expires_at",{withTimezone:true}).notNull(),
 state:text("state",{enum:["trashed","purging","restored","purged"]}).notNull().default("trashed"), context:jsonb("context").$type<Record<string,unknown>>().notNull().default({}),
 finishedBy:integer("finished_by").references(()=>users.id,{onDelete:"set null"}),cleanupPaths:jsonb("cleanup_paths").$type<string[]>().notNull().default([]),lastError:text("last_error"),finishedAt:timestamp("finished_at",{withTimezone:true}),
},t=>({retention:check("trash_entries_retention_check",sql`${t.state} <> 'trashed' or ${t.expiresAt} >= ${t.deletedAt} + interval '720 hours'`),cardBoard:index("trash_card_board").on(sql`(${t.context}->>'boardId')`,t.deletedAt).where(sql`${t.kind}='card' and ${t.state} in ('trashed','purging')`),attachmentBoard:index("trash_attachment_board").on(sql`(${t.context}->>'boardId')`,t.deletedAt).where(sql`${t.kind}='attachment' and ${t.state} in ('trashed','purging')`),expiry:index("trash_expiry").on(t.expiresAt).where(sql`${t.state} in ('trashed','purging')`),active:uniqueIndex("trash_active_entity").on(t.kind,t.entityId).where(sql`${t.state} in ('trashed','purging')`)}));
export const maintenanceRuns = pgTable("maintenance_runs", {name:text("name").primaryKey(),lastDate:text("last_date").notNull()});


// Pending Nextcloud work, inserted transactionally by database triggers.
// A per-card session advisory lock serializes delivery without row locks during IO.
export const nextcloudArchiveJobs = pgTable("nextcloud_archive_jobs", {
 cardId: integer("card_id").primaryKey().references(() => cards.id, { onDelete: "cascade" }),
 requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
 attempts: integer("attempts").notNull().default(0),
 lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
 lastError: text("last_error"),
}, t => ({ attempts: check("nextcloud_archive_jobs_attempts_check", sql`${t.attempts} >= 0`), order: index("nextcloud_archive_jobs_order").on(t.requestedAt, t.cardId) }));


// Owner-only Nextcloud configuration; never serialize the encrypted secret.
export const cashbookArchive = pgTable("cashbook_archive", {
 cashbookId: integer("cashbook_id").primaryKey().references(() => cashbooks.id, { onDelete: "cascade" }),
 enabled: boolean("enabled").notNull().default(false), ncUrl: text("nc_url"), ncUsername: text("nc_username"),
 ncPasswordEnc: text("nc_password_enc"), targetFolder: text("target_folder"), revision: integer("revision").notNull().default(0),
});
export const cashbookArchiveJobs = pgTable("cashbook_archive_jobs", {
 entryId: integer("entry_id").primaryKey().references(() => cashbookEntries.id, { onDelete: "cascade" }),
 cashbookId: integer("cashbook_id").notNull().references(() => cashbooks.id, { onDelete: "cascade" }),
 requestedBy: integer("requested_by").notNull().references(() => users.id, { onDelete: "restrict" }),
 requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
 attempts: integer("attempts").notNull().default(0), lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }), lastError: text("last_error"),
 archivedAt: timestamp("archived_at", { withTimezone: true }), archivePath: text("archive_path"),
}, t => ({ attempts: check("cashbook_archive_jobs_attempts_check", sql`${t.attempts}>=0`), completion:check("cashbook_archive_jobs_check",sql`(${t.archivedAt} is null)=(${t.archivePath} is null)`),pending:index("cashbook_archive_jobs_pending").on(t.requestedAt,t.entryId).where(sql`${t.archivedAt} is null`) }));

// Additional documents never rewrite the frozen accounting entry or signatures.
export const cardMeetingLinks = pgTable("card_meeting_links", {
 cardId: integer("card_id").primaryKey().references(()=>cards.id,{onDelete:"cascade"}),
 meetingId: integer("meeting_id").references(()=>meetings.id,{onDelete:"set null"}),
 revision: integer("revision").notNull().default(0), updatedBy: integer("updated_by").notNull().references(()=>users.id),
});
export const meetingResultProtocols = pgTable("meeting_result_protocols", {
 id:serial("id").primaryKey(),meetingId:integer("meeting_id").notNull().references(()=>meetings.id,{onDelete:"cascade"}),
 filename:text("filename").notNull(),path:text("path").notNull(),sha256:text("sha256").notNull(),uploadedBy:integer("uploaded_by").notNull().references(()=>users.id),createdAt:createdAt(),
});
export const cashbookSupplements = pgTable("cashbook_supplements", {
 entryId:integer("entry_id").primaryKey().references(()=>cashbookEntries.id,{onDelete:"cascade"}),
 meetingOverrideId:integer("meeting_override_id").references(()=>meetings.id,{onDelete:"set null"}),
 meeting:jsonb("meeting").$type<CashbookMeetingSnapshot|null>(),files:jsonb("files").$type<CashbookFile[]>().notNull().default([]),revision:integer("revision").notNull().default(0),
});
/** Bearbeitungshilfen: inoffizielle Arbeitsdateien eines Vorgangs (nicht Teil der Unterlagen). */
export const cashbookWorkingFiles = pgTable("cashbook_working_files", {
 id:serial("id").primaryKey(),
 entryId:integer("entry_id").notNull().references(()=>cashbookEntries.id,{onDelete:"cascade"}),
 // Datei (path/mime/size/sha256) oder Link (url); filename ist dann die Bezeichnung.
 filename:text("filename").notNull(),path:text("path"),mime:text("mime"),size:integer("size"),sha256:text("sha256"),url:text("url"),
 uploadedBy:integer("uploaded_by").references(()=>users.id,{onDelete:"set null"}),
 uploadedAt:timestamp("uploaded_at",{withTimezone:true}).notNull().defaultNow(),
});
export const cashbookDocumentJobs = pgTable("cashbook_document_jobs", {
 entryId:integer("entry_id").primaryKey().references(()=>cashbookEntries.id,{onDelete:"cascade"}),
 revision:integer("revision").notNull().default(1),completedRevision:integer("completed_revision").notNull().default(0),lastError:text("last_error"),
});
export const cashbookSupplementArchives = pgTable("cashbook_supplement_archives", {
 entryId:integer("entry_id").notNull().references(()=>cashbookEntries.id,{onDelete:"cascade"}),fileId:text("file_id").notNull(),archivedAt:timestamp("archived_at",{withTimezone:true}),
},t=>({pk:primaryKey({columns:[t.entryId,t.fileId]})}));

// ---------------------------------------------------------------------------
// Antragsportal (Migration 0122, docs/ANTRAGSPORTAL_PLAN.md)
// ---------------------------------------------------------------------------

export const applicationSettings = pgTable("application_settings", {
  id: integer("id").primaryKey().default(1),
  declarationText: text("declaration_text").notNull(),
  declarationVersion: integer("declaration_version").notNull().default(1),
  privacyUrl: text("privacy_url"),
  revision: integer("revision").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sealCertificates = pgTable("seal_certificates", {
  id: serial("id").primaryKey(),
  certPem: text("cert_pem").notNull(),
  p12Enc: text("p12_enc").notNull(),
  passEnc: text("pass_enc").notNull(),
  subject: text("subject").notNull(),
  fingerprintSha256: text("fingerprint_sha256").notNull().unique(),
  notBefore: timestamp("not_before", { withTimezone: true }).notNull(),
  notAfter: timestamp("not_after", { withTimezone: true }).notNull(),
  source: text("source").$type<"generated" | "uploaded">().notNull(),
  createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  activatedAt: timestamp("activated_at", { withTimezone: true }).notNull().defaultNow(),
  retiredAt: timestamp("retired_at", { withTimezone: true }),
  compromisedAt: timestamp("compromised_at", { withTimezone: true }),
});

export type ApplicationDraftMode = "new" | "amendment" | "replacement";
export const applicationDrafts = pgTable("application_drafts", {
  id: serial("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  mode: text("mode").$type<ApplicationDraftMode>().notNull().default("new"),
  sourceCardId: integer("source_card_id").references(() => cards.id, { onDelete: "cascade" }),
  locationId: integer("location_id").references(() => locations.id, { onDelete: "set null" }),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  revision: integer("revision").notNull().default(0),
  studentCardPath: text("student_card_path"),
  studentCardName: text("student_card_name"),
  studentCardMime: text("student_card_mime"),
  studentCardSize: integer("student_card_size"),
  studentCardSha256: text("student_card_sha256"),
  clientHash: text("client_hash").notNull(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const applicationVersions = pgTable("application_versions", {
  id: serial("id").primaryKey(),
  cardId: integer("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  declarationText: text("declaration_text").notNull(),
  declarationVersion: integer("declaration_version").notNull(),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  supersededAt: timestamp("superseded_at", { withTimezone: true }),
  clientHash: text("client_hash").notNull(),
  dataHash: text("data_hash").notNull(),
  pdfAttachmentId: integer("pdf_attachment_id"),
  pdfSha256: text("pdf_sha256"),
  pdfLength: integer("pdf_length"),
  pdfState: text("pdf_state").$type<"pending" | "ready" | "failed">().notNull().default("pending"),
  sealCertificateId: integer("seal_certificate_id").references(() => sealCertificates.id, { onDelete: "set null" }),
}, (t) => ({ versionUnique: unique("application_versions_card_id_version_key").on(t.cardId, t.version) }));

export type ApplicationOffer = { url: string; priceCents: number };
export const applicationItems = pgTable("application_items", {
  id: serial("id").primaryKey(),
  cardId: integer("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  versionId: integer("version_id").notNull().references(() => applicationVersions.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  annex: text("annex").$type<"A" | "B">().notNull(),
  label: text("label").notNull(),
  productName: text("product_name"),
  requestedCents: integer("requested_cents").notNull(),
  productUrl: text("product_url"),
  offers: jsonb("offers").$type<ApplicationOffer[]>().notNull().default([]),
  offerReason: text("offer_reason"),
  approvedCents: integer("approved_cents"),
});

/** Quittung ↔ Kostenposition (Migration 0135); Vorsortierung, intern änderbar. */
export const attachmentItems = pgTable("attachment_items", {
  attachmentId: integer("attachment_id").notNull().references(() => attachments.id, { onDelete: "cascade" }),
  itemId: integer("item_id").notNull().references(() => applicationItems.id, { onDelete: "cascade" }),
  cardId: integer("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => ({ pk: primaryKey({ columns: [t.attachmentId, t.itemId] }) }));

export const applicationPdfJobs = pgTable("application_pdf_jobs", {
  versionId: integer("version_id").primaryKey().references(() => applicationVersions.id, { onDelete: "cascade" }),
  cardId: integer("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  attempts: integer("attempts").notNull().default(0),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: createdAt(),
});

export const applicationReplacements = pgTable("application_replacements", {
  oldCardId: integer("old_card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  newCardId: integer("new_card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => ({ pk: primaryKey({ columns: [t.oldCardId, t.newCardId] }) }));

export const decisionHashes = pgTable("decision_hashes", {
  id: serial("id").primaryKey(),
  cardId: integer("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  attachmentId: integer("attachment_id").notNull(),
  sha256: text("sha256").notNull(),
  length: integer("length").notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
});

export type ApplicationVersion = typeof applicationVersions.$inferSelect;
export type ApplicationItem = typeof applicationItems.$inferSelect;
export type ApplicationDraft = typeof applicationDrafts.$inferSelect;
export type SealCertificate = typeof sealCertificates.$inferSelect;

// --- Beschlussregister (Migration 0124) -------------------------------------
export const resolutionSettings = pgTable("resolution_settings", {
  id: integer("id").primaryKey().default(1),
  publicEnabled: boolean("public_enabled").notNull().default(false),
  revision: integer("revision").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const resolutionRegisters = pgTable("resolution_registers", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  description: text("description"),
  position: integer("position").notNull().default(0),
  numberPrefix: text("number_prefix").notNull().default(""),
  numberSeparator: text("number_separator").notNull().default("-"),
  numberPadding: integer("number_padding").notNull().default(4),
  numberCode: text("number_code").notNull().default(""),
  numberNext: integer("number_next").notNull().default(1),
  revision: integer("revision").notNull().default(0),
  createdAt: createdAt(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const resolutionRegisterAccess = pgTable("resolution_register_access", {
  id: serial("id").primaryKey(),
  registerId: integer("register_id").notNull().references(() => resolutionRegisters.id, { onDelete: "cascade" }),
  userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
  groupId: integer("group_id").references(() => groups.id, { onDelete: "cascade" }),
  accessLevel: text("access_level", { enum: ["read", "write"] }).notNull().default("read"),
}, (t) => ({
  uqUser: uniqueIndex("resolution_register_access_user_uq").on(t.registerId, t.userId),
  uqGroup: uniqueIndex("resolution_register_access_group_uq").on(t.registerId, t.groupId),
}));

export const resolutions = pgTable("resolutions", {
  id: serial("id").primaryKey(),
  registerId: integer("register_id").notNull().references(() => resolutionRegisters.id, { onDelete: "cascade" }),
  number: text("number").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  decidedOn: date("decided_on"),
  meetingId: integer("meeting_id").references(() => meetings.id, { onDelete: "set null" }),
  meetingLabel: text("meeting_label"),
  votesYes: integer("votes_yes"),
  votesNo: integer("votes_no"),
  votesAbstain: integer("votes_abstain"),
  effectiveFrom: date("effective_from"),
  repealedOn: date("repealed_on"),
  repealNote: text("repeal_note"),
  isPublic: boolean("is_public").notNull().default(true),
  internalNote: text("internal_note"),
  revision: integer("revision").notNull().default(0),
  createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
  updatedBy: integer("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (t) => ({
  uqNumber: uniqueIndex("resolutions_register_number_uq").on(t.registerId, t.number),
}));

export const resolutionActivity = pgTable("resolution_activity", {
  id: serial("id").primaryKey(),
  resolutionId: integer("resolution_id").notNull().references(() => resolutions.id, { onDelete: "cascade" }),
  userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
  type: text("type").notNull(),
  detail: text("detail").notNull(),
  createdAt: createdAt(),
});

export type ResolutionRegister = typeof resolutionRegisters.$inferSelect;
export type Resolution = typeof resolutions.$inferSelect;

// ---------------------------------------------------------------------------
// Persönliche Reihenfolge der Sitzungsbereiche, Beschluss-Unterregister und
// Kassenbücher (Migration 0132, wie user_board_order; rein darstellerisch).
// ---------------------------------------------------------------------------
export const userMeetingAreaOrder = pgTable(
  "user_meeting_area_order",
  {
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    areaId: integer("area_id").notNull().references(() => meetingAreas.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.areaId] }),
    areaIdx: index("user_meeting_area_order_area_id_idx").on(t.areaId),
    positionCheck: check("user_meeting_area_order_position_check", sql`${t.position} >= 0`),
  }),
);

export const userResolutionRegisterOrder = pgTable(
  "user_resolution_register_order",
  {
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    registerId: integer("register_id").notNull().references(() => resolutionRegisters.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.registerId] }),
    registerIdx: index("user_resolution_register_order_register_id_idx").on(t.registerId),
    positionCheck: check("user_resolution_register_order_position_check", sql`${t.position} >= 0`),
  }),
);

export const userCashbookOrder = pgTable(
  "user_cashbook_order",
  {
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    cashbookId: integer("cashbook_id").notNull().references(() => cashbooks.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.cashbookId] }),
    cashbookIdx: index("user_cashbook_order_cashbook_id_idx").on(t.cashbookId),
    positionCheck: check("user_cashbook_order_position_check", sql`${t.position} >= 0`),
  }),
);

// ---------------------------------------------------------------------------
// Vorhaben (Migration 0140): längerfristige Planung mit Abschnitten, Zielen,
// Unterpunkten, Kommentaren und Verlauf. Eigenständig, keine REST-/MCP-Funktion.
// ---------------------------------------------------------------------------

export const roadmaps = pgTable("roadmaps", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  startsOn: date("starts_on"),
  endsOn: date("ends_on"),
  ownerId: integer("owner_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: createdAt(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (t) => ({ owner: index("roadmaps_owner_idx").on(t.ownerId) }));

/** Zusätzliche gleichberechtigte Eigentümer; `boardId` wie bei den übrigen Eigentümertabellen (lib/board-ownership.ts). */
export const roadmapOwners = pgTable("roadmap_owners", {
  boardId: integer("roadmap_id").notNull().references(() => roadmaps.id, { onDelete: "cascade" }),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (t) => ({ pk: primaryKey({ columns: [t.boardId, t.userId] }) }));

export const roadmapAccess = pgTable("roadmap_access", {
  id: serial("id").primaryKey(),
  roadmapId: integer("roadmap_id").notNull().references(() => roadmaps.id, { onDelete: "cascade" }),
  userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
  groupId: integer("group_id").references(() => groups.id, { onDelete: "cascade" }),
  accessLevel: text("access_level", { enum: ["read", "write"] }).notNull().default("read"),
}, (t) => ({
  uqUser: uniqueIndex("roadmap_access_user_uq").on(t.roadmapId, t.userId),
  uqGroup: uniqueIndex("roadmap_access_group_uq").on(t.roadmapId, t.groupId),
}));

export const roadmapSections = pgTable("roadmap_sections", {
  id: serial("id").primaryKey(),
  roadmapId: integer("roadmap_id").notNull().references(() => roadmaps.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  startsOn: date("starts_on"),
  endsOn: date("ends_on"),
  position: integer("position").notNull().default(0),
}, (t) => ({ order: index("roadmap_sections_roadmap_idx").on(t.roadmapId, t.position, t.id) }));

export const roadmapGoals = pgTable("roadmap_goals", {
  id: serial("id").primaryKey(),
  roadmapId: integer("roadmap_id").notNull().references(() => roadmaps.id, { onDelete: "cascade" }),
  sectionId: integer("section_id").references(() => roadmapSections.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  description: text("description"),
  status: text("status", { enum: ["planned", "active", "done", "dropped"] }).notNull().default("planned"),
  /** Von Hand eingetragen (0–100); erreichte Ziele zählen unabhängig davon als 100 % (goalPercent). */
  progress: integer("progress").notNull().default(0),
  targetDate: date("target_date"),
  /** Tag, an dem das Ziel auf „Erreicht“ gesetzt wurde (genau bei Status done gesetzt). */
  doneOn: date("done_on"),
  result: text("result"),
  position: integer("position").notNull().default(0),
  /** Nur Textänderungen (Titel, Beschreibung, Ergebnis) erhöhen die Revision. */
  revision: integer("revision").notNull().default(0),
  createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (t) => ({
  order: index("roadmap_goals_roadmap_idx").on(t.roadmapId, t.position, t.id),
  section: index("roadmap_goals_section_idx").on(t.sectionId),
}));

export const roadmapGoalAssignees = pgTable("roadmap_goal_assignees", {
  goalId: integer("goal_id").notNull().references(() => roadmapGoals.id, { onDelete: "cascade" }),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (t) => ({ pk: primaryKey({ columns: [t.goalId, t.userId] }), user: index("roadmap_goal_assignees_user_idx").on(t.userId) }));

export const roadmapGoalSteps = pgTable("roadmap_goal_steps", {
  id: serial("id").primaryKey(),
  goalId: integer("goal_id").notNull().references(() => roadmapGoals.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  done: boolean("done").notNull().default(false),
  position: integer("position").notNull().default(0),
}, (t) => ({ order: index("roadmap_goal_steps_goal_idx").on(t.goalId, t.position, t.id) }));

export const roadmapGoalComments = pgTable("roadmap_goal_comments", {
  id: serial("id").primaryKey(),
  goalId: integer("goal_id").notNull().references(() => roadmapGoals.id, { onDelete: "cascade" }),
  userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
  body: text("body").notNull(),
  createdAt: createdAt(),
}, (t) => ({ order: index("roadmap_goal_comments_goal_idx").on(t.goalId, t.createdAt, t.id) }));

export const roadmapActivity = pgTable("roadmap_activity", {
  id: serial("id").primaryKey(),
  roadmapId: integer("roadmap_id").notNull().references(() => roadmaps.id, { onDelete: "cascade" }),
  goalId: integer("goal_id").references(() => roadmapGoals.id, { onDelete: "set null" }),
  goalTitle: text("goal_title"),
  userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
  type: text("type").notNull(),
  detail: text("detail").notNull(),
  createdAt: createdAt(),
}, (t) => ({
  order: index("roadmap_activity_roadmap_idx").on(t.roadmapId, t.createdAt, t.id),
  goal: index("roadmap_activity_goal_idx").on(t.goalId),
}));

export const userRoadmapOrder = pgTable("user_roadmap_order", {
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  roadmapId: integer("roadmap_id").notNull().references(() => roadmaps.id, { onDelete: "cascade" }),
  position: integer("position").notNull().default(0),
}, (t) => ({ pk: primaryKey({ columns: [t.userId, t.roadmapId] }), roadmap: index("user_roadmap_order_roadmap_idx").on(t.roadmapId) }));

export type Roadmap = typeof roadmaps.$inferSelect;
export type RoadmapSection = typeof roadmapSections.$inferSelect;
export type RoadmapGoal = typeof roadmapGoals.$inferSelect;
