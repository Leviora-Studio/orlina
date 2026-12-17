// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { AttachmentKind } from "@/lib/constants";

export const CARD_ATTACHMENT_FIELD: Record<AttachmentKind, string> = {
  finance_request: "finance_request",
  annex_a: "annex_a",
  annex_b: "annex_b",
  student_card: "student_card",
  other: "other_pdfs",
  // Antragsportal: Bescheid und frühere Fassungen folgen dem Finanzantrag.
  decision: "finance_request",
  previous_version: "finance_request",
};

/**
 * Dateibereiche, die Board-Schreibende selbst hochladen dürfen. Antragsbescheid
 * und frühere Fassungen entstehen ausschließlich im Antragsportal-Ablauf
 * (Bescheid erzeugen/signieren, neue Fassung) und sind weder hochlad- noch
 * lösch-, organisier- oder wiederherstellbar.
 */
export const USER_UPLOAD_KINDS = ["finance_request", "annex_a", "annex_b", "student_card", "other"] as const satisfies readonly AttachmentKind[];

export function isUserManagedAttachment(attachment: { kind: string }): boolean {
  return (USER_UPLOAD_KINDS as readonly string[]).includes(attachment.kind);
}

type CardAttachmentVisibility = {
  kind: string;
  uploadPurpose?: string | null;
};

/**
 * Hidden card fields are a server-side data boundary, not just a UI toggle.
 * Generated instructions remain independently visible because the board's
 * instruction workflow deliberately exposes them even when `other_pdfs` is
 * disabled; all other attachments follow their configured card field.
 */
export function isCardAttachmentVisible(
  attachment: CardAttachmentVisibility,
  visible: ReadonlySet<string>,
): boolean {
  if (
    attachment.kind === "other" &&
    attachment.uploadPurpose === "instruction"
  ) {
    return true;
  }
  if (attachment.kind === "other" && attachment.uploadPurpose === "receipt") return visible.has("receipts");
  const field = CARD_ATTACHMENT_FIELD[attachment.kind as AttachmentKind];
  return !!field && visible.has(field);
}

/** Dateibereiche einer Karte, deren Dateien in Ordnern organisiert werden können. */
export const FOLDER_ATTACHMENT_AREAS: readonly CardAttachmentVisibility[] = [
  { kind: "other", uploadPurpose: null },
  { kind: "other", uploadPurpose: "receipt" },
  { kind: "finance_request", uploadPurpose: null },
  { kind: "annex_a", uploadPurpose: null },
  { kind: "annex_b", uploadPurpose: null },
  { kind: "student_card", uploadPurpose: null },
];

/** Ist mindestens ein Dateifeld der Karte sichtbar (relevant für Ordner-Anzeige und -Anlage)? */
export function hasVisibleAttachmentField(visible: ReadonlySet<string>): boolean {
  return FOLDER_ATTACHMENT_AREAS.some((area) => isCardAttachmentVisible(area, visible));
}
