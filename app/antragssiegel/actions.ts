// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { checkFormTiming, FORM_GUARD_EXPIRED_MESSAGE, isHoneypotFilled, makeFormGuard } from "@/lib/antispam";
import { allowFormRequest, clientKey } from "@/lib/rate-limit";
import { compromisedSealWarning, looksLikePdf, MAX_VERIFY_BYTES, verifyDocument, VerifyBusyError, withVerifySlot, type VerifyResult } from "@/lib/application-portal/verify";

export type PublicVerifyState = { error?: string; guard?: { ts: string; sig: string }; result?: { status: string; text: string; detail?: string; warning?: string } };
const dateTime = (value: Date) => value.toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "long", timeStyle: "short" });

/** Öffentliche Prüfung: Datei wird nur im Arbeitsspeicher verarbeitet, nichts gespeichert. */
export async function verifyPublicDocumentAction(_previous: PublicVerifyState, form: FormData): Promise<PublicVerifyState> {
  if (!(await allowFormRequest("application-verify", { limit: 10, windowMs: 60_000 }))) return { error: "Zu viele Prüfungen. Bitte versuche es in einer Minute erneut." };
  const timing = await checkFormTiming("document-verify", form.get("ts"), form.get("sig"));
  // Honeypot/„zu schnell“: kein frisches Token (lib/antispam.ts); das bisherige bleibt gültig.
  if (isHoneypotFilled(form.get("website")) || timing === "too_fast") return { error: "Bitte versuche es erneut." };
  const guard = await makeFormGuard("document-verify");
  if (timing === "invalid") return { error: FORM_GUARD_EXPIRED_MESSAGE, guard };
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Bitte eine PDF-Datei auswählen.", guard };
  if (file.size > MAX_VERIFY_BYTES) return { error: "Die Datei ist größer als 25 MB.", guard };
  // Kein PDF-Kopf: nie ein bekanntes Dokument, die Datei wird gar nicht erst vollständig gelesen.
  if (!looksLikePdf(new Uint8Array(await file.slice(0, 1024).arrayBuffer()))) return { guard, result: { status: "unknown", text: "Nicht bekannt: Diese Datei ist kein PDF aus Orlina." } };
  let result: VerifyResult;
  try { result = await withVerifySlot("public", await clientKey("application-verify-slot"), async () => verifyDocument(Buffer.from(await file.arrayBuffer()))); }
  catch (error) { if (error instanceof VerifyBusyError) return { error: error.message, guard }; throw error; }
  switch (result.status) {
    case "application": return { guard, result: { status: "valid", text: `Echt: Antrag ${result.number ?? ""}, Fassung ${result.version}, eingereicht am ${dateTime(result.submittedAt)}.`.replace("Antrag ,", "Antrag,"), detail: result.withdrawn ? "Der Antrag wurde inzwischen zurückgezogen." : result.current ? "Das ist die aktuelle Fassung." : "Diese Fassung wurde durch eine neuere Fassung ersetzt.", warning: compromisedSealWarning(result.sealCompromisedAt) } };
    case "decision": return { guard, result: { status: "valid", text: `Echter Antragsbescheid zu Antrag ${result.number ?? ""}${result.decision === "approved" ? " (Antragsannahme)" : result.decision === "rejected" ? " (Antragsablehnung)" : ""}.`, detail: `Stand vom ${dateTime(result.recordedAt)}.` } };
    case "modified": return { guard, result: { status: "modified", text: `Verändert: Die Datei beginnt mit einem echten ${result.kind === "decision" ? "Antragsbescheid" : "Antrag"}${result.number ? ` (Antrag ${result.number})` : ""}, wurde danach aber verändert oder ergänzt.` } };
    default: return { guard, result: { status: "unknown", text: "Nicht bekannt: Diese Datei stammt nicht aus Orlina oder wurde verändert." } };
  }
}
