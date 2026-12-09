// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Kartenfelder, die auf Portal-Karten aus dem eingereichten Antrag stammen (ohne DB-Import,
// damit auch Client-Komponenten sie verwenden können). Prüfung: locked-fields.ts.

/** Feldschlüssel (board_card_fields), die auf Portal-Karten gesperrt sind; der Titel kommt hinzu. */
export const PORTAL_SUBMISSION_FIELD_KEYS = ["applicant", "submitter_email", "event_date", "requested_amount"] as const;

/** Werte des Web-Editors (CardValues), die auf Portal-Karten gesperrt sind. */
export const PORTAL_SUBMISSION_VALUE_KEYS = ["title", "applicant", "submitterEmail", "eventDate", "requestedAmount"] as const;

/** Schreibfelder der REST-/MCP-Kartenschnittstelle, die auf Portal-Karten gesperrt sind. */
export const PORTAL_SUBMISSION_API_KEYS = ["title", "applicant", "requestedAmountCents", "budgetPositions", "budgetRevision"] as const;

export const PORTAL_SUBMISSION_LOCKED_MESSAGE = "Titel, Antragsteller, E-Mail, Veranstaltungsdatum und beantragter Betrag stammen aus dem eingereichten Antrag und ändern sich nur mit einer neuen Fassung.";
