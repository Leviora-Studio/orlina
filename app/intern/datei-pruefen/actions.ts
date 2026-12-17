// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { eq } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { allowRequest } from "@/lib/rate-limit";
import { canAccessBoard, getBoardById } from "@/lib/authz";
import { db } from "@/lib/db";
import { cards } from "@/lib/db/schema";
import { compromisedSealWarning, looksLikePdf, MAX_VERIFY_BYTES, verifyDocument, VerifyBusyError, withVerifySlot, type VerifyResult } from "@/lib/application-portal/verify";

type State = { error?: string; result?: { status: string; text: string; detail?: string; warning?: string; link?: string } };
const dateTime = (value: Date) => value.toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "long", timeStyle: "short" });

/** Interne Prüfung: wie öffentlich, zusätzlich Kartenlink und Bescheide ungesperrter Karten bei Board-Lesezugriff. */
export async function verifyInternalDocumentAction(_previous: State, form: FormData): Promise<State> {
  const user = await requireUser();
  if (!(await allowRequest(`verify:${user.id}`, 30, 60_000))) return { error: "Zu viele Prüfungen. Bitte kurz warten." };
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Bitte eine PDF-Datei auswählen." };
  if (file.size > MAX_VERIFY_BYTES) return { error: "Die Datei ist größer als 25 MB." };
  const access = async (cardId: number) => {
    const [card] = await db.select({ boardId: cards.boardId }).from(cards).where(eq(cards.id, cardId));
    const board = card ? await getBoardById(card.boardId) : null;
    return !!board && await canAccessBoard(user, board);
  };
  if (!looksLikePdf(new Uint8Array(await file.slice(0, 1024).arrayBuffer()))) return { result: { status: "unknown", text: "Nicht bekannt: Diese Datei ist kein PDF aus Orlina." } };
  let result: VerifyResult;
  try { result = await withVerifySlot("internal", `user:${user.id}`, async () => verifyDocument(Buffer.from(await file.arrayBuffer()), access)); }
  catch (error) { if (error instanceof VerifyBusyError) return { error: error.message }; throw error; }
  if (result.status === "unknown") return { result: { status: "unknown", text: "Nicht bekannt: Diese Datei stammt nicht aus Orlina oder wurde verändert." } };
  const link = (await access(result.cardId)) ? `/intern/card/${result.cardId}` : undefined;
  // Interne Karten-ID nur mit Board-Lesezugriff (sonst nur eine allgemeine Angabe).
  const label = result.number ?? (link ? `#${result.cardId}` : "ohne Antragsnummer");
  if (result.status === "application") return { result: { status: "valid", text: `Echt: Antrag ${label}, Fassung ${result.version}, eingereicht am ${dateTime(result.submittedAt)}.`, detail: result.withdrawn ? "Der Antrag wurde zurückgezogen." : result.current ? "Aktuelle Fassung." : "Durch eine neuere Fassung ersetzt.", warning: compromisedSealWarning(result.sealCompromisedAt), link } };
  if (result.status === "decision") return { result: { status: "valid", text: `Echter Antragsbescheid zu Antrag ${label}.`, detail: `Stand vom ${dateTime(result.recordedAt)}.`, link } };
  return { result: { status: "modified", text: `Verändert: Die Datei beginnt mit einem echten ${result.kind === "decision" ? "Antragsbescheid" : "Antrag"} (${label}), wurde danach aber verändert oder ergänzt.`, link } };
}
