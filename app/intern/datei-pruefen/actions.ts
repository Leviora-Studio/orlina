// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { eq } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { allowRequest } from "@/lib/rate-limit";
import { canAccessBoard, getBoardById } from "@/lib/authz";
import { db } from "@/lib/db";
import { cards } from "@/lib/db/schema";
import { compromisedSealWarning, MAX_VERIFY_BYTES, verifyDocument } from "@/lib/application-portal/verify";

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
  const result = await verifyDocument(Buffer.from(await file.arrayBuffer()), access);
  if (result.status === "unknown") return { result: { status: "unknown", text: "Nicht bekannt: Diese Datei stammt nicht aus Orlina oder wurde verändert." } };
  const link = (await access(result.cardId)) ? `/intern/card/${result.cardId}` : undefined;
  if (result.status === "application") return { result: { status: "valid", text: `Echt: Antrag ${result.number ?? `#${result.cardId}`}, Fassung ${result.version}, eingereicht am ${dateTime(result.submittedAt)}.`, detail: result.withdrawn ? "Der Antrag wurde zurückgezogen." : result.current ? "Aktuelle Fassung." : "Durch eine neuere Fassung ersetzt.", warning: compromisedSealWarning(result.sealCompromisedAt), link } };
  if (result.status === "decision") return { result: { status: "valid", text: `Echter Antragsbescheid zu Antrag ${result.number ?? `#${result.cardId}`}.`, detail: `Stand vom ${dateTime(result.recordedAt)}.`, link } };
  return { result: { status: "modified", text: `Verändert: Die Datei beginnt mit einem echten ${result.kind === "decision" ? "Antragsbescheid" : "Antrag"} (${result.number ?? `#${result.cardId}`}), wurde danach aber verändert oder ergänzt.`, link } };
}
