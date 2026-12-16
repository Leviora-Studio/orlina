// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Kartenfelder, die auf Portal-Karten aus dem eingereichten Antrag stammen. Die
// Einreichung schreibt sie, jede neue Fassung überschreibt sie wieder; intern sind
// sie deshalb nicht änderbar (sonst wiche die Karte vom gesiegelten Antrags-PDF ab).
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { applicationVersions } from "@/lib/db/schema";

type Reader = Pick<typeof db, "select">;

export { PORTAL_SUBMISSION_API_KEYS, PORTAL_SUBMISSION_FIELD_KEYS, PORTAL_SUBMISSION_LOCKED_MESSAGE, PORTAL_SUBMISSION_VALUE_KEYS } from "@/lib/application-portal/field-keys";

/** Portal-Karten: Den Finanzantrag-Slot belegt ausschließlich das erzeugte, gesiegelte Antrags-PDF. */
export const PORTAL_FINANCE_REQUEST_MESSAGE = "Der Finanzantrag stammt aus dem Antragsportal und wird automatisch erzeugt. Er kann nicht hochgeladen oder ersetzt werden.";
export class PortalFinanceRequestError extends Error {
  constructor() { super(PORTAL_FINANCE_REQUEST_MESSAGE); }
}

/** Ob die Karte über das Antragsportal eingereicht wurde (mindestens eine Antragsfassung). */
export async function isPortalCard(cardId: number, reader: Reader = db): Promise<boolean> {
  const [row] = await reader.select({ id: applicationVersions.id }).from(applicationVersions).where(eq(applicationVersions.cardId, cardId)).limit(1);
  return !!row;
}

/** Gesperrte Schlüssel, die eine Änderung auf einer Portal-Karte enthält. */
export function lockedSubmissionKeys(input: object, keys: readonly string[]): string[] {
  return keys.filter((key) => key in input);
}
