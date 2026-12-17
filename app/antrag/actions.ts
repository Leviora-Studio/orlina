// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";

// Server Actions des Antragsportals (docs/ANTRAGSPORTAL_PLAN.md). Alle Aktionen
// sind öffentlich; Zugriff auf einen Entwurf gibt ausschließlich sein Entwurfslink,
// Zugriff auf einen Antrag ausschließlich sein Status-Link.
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { boards, cards } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { checkFormTiming, FORM_GUARD_EXPIRED_MESSAGE, isHoneypotFilled, makeFormGuard } from "@/lib/antispam";
import { allowFormRequest, clientKey } from "@/lib/rate-limit";
import { PUBLIC_UPLOAD_BUSY_MESSAGE, publicSingleUploadSlots } from "@/lib/public-upload-limits";
import { publicBaseUrl } from "@/lib/public-api";
import { resolveApplicationCardId } from "@/lib/public-status";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { listPortalLocations } from "@/lib/application-portal/settings";
import { createDraft, createDraftFromCard, draftTokenFromInput, DraftError, loadDraft, replaceDraftStudentCard, saveDraft } from "@/lib/application-portal/drafts";
import { amendmentGateTx, draftState, submitDraft, SubmissionError, type SubmitInput } from "@/lib/application-portal/submission";
import { withdrawApplication, withdrawalGate, WithdrawalError } from "@/lib/application-portal/withdrawal";
import { currentVersion, publicDraftFromVersion, versionItems, versionPayload } from "@/lib/application-portal/versions";
import { stepIssues, type StepKey } from "@/lib/application-portal/model";

type State = { error?: string; guard?: { ts: string; sig: string } };
const message = (error: unknown, fallback: string) => error instanceof DraftError || error instanceof SubmissionError || error instanceof WithdrawalError ? error.message : fallback;

/** Schritt 1: Studierendenausweis hochladen; erst danach entsteht der Entwurf. */
export async function createDraftAction(_previous: State, form: FormData): Promise<State> {
  if (!(await allowFormRequest("application-draft"))) return { error: "Zu viele Anfragen. Bitte versuche es in einer Minute erneut." };
  const timing = await checkFormTiming("application-draft", form.get("ts"), form.get("sig"));
  // Honeypot/„zu schnell“: kein frisches Token (lib/antispam.ts); das bisherige bleibt gültig.
  if (isHoneypotFilled(form.get("website")) || timing === "too_fast") return { error: "Bitte versuche es erneut." };
  const guard = await makeFormGuard("application-draft");
  if (timing === "invalid") return { error: FORM_GUARD_EXPIRED_MESSAGE, guard };
  const file = form.get("student_card");
  if (!(file instanceof File) || !file.size) return { error: "Bitte wähle deinen Studierendenausweis aus (PDF, PNG oder JPG).", guard };
  const release = publicSingleUploadSlots.tryAcquire(await clientKey("application-draft-upload-slot"));
  if (!release) return { error: PUBLIC_UPLOAD_BUSY_MESSAGE, guard };
  let token: string;
  try { token = await createDraft(file); }
  catch (error) { return { error: message(error, "Der Entwurf konnte nicht angelegt werden."), guard }; }
  finally { release(); }
  redirect(`/antrag/entwurf/${token}?neu=1`);
}

/** Entwurf über den eingefügten Entwurfslink fortsetzen. */
export async function continueDraftAction(_previous: State, form: FormData): Promise<State> {
  if (!(await allowFormRequest("application-draft-continue"))) return { error: "Zu viele Anfragen. Bitte versuche es in einer Minute erneut." };
  const token = draftTokenFromInput(String(form.get("link") ?? ""));
  if (!token || !(await loadDraft(token))) return { error: "Zu diesem Link gibt es keinen Entwurf. Entwürfe werden 30 Tage nach der letzten Änderung gelöscht." };
  redirect(`/antrag/entwurf/${token}`);
}

export type SaveResult = { revision?: number; error?: string; issues?: Record<StepKey, string[]>; hash?: string };

/** Automatisches Speichern des Entwurfs. */
export async function saveDraftAction(token: string, revision: number, data: unknown, locationId: number | null): Promise<SaveResult> {
  if (!(await allowFormRequest("application-draft-save", { limit: 240, windowMs: 60_000 }))) return { error: "Zu viele Speichervorgänge. Bitte kurz warten." };
  try {
    const saved = await saveDraft(token, revision, data, Number.isSafeInteger(locationId) ? locationId : null);
    const state = await draftState(token);
    return { revision: saved.revision, hash: state.hash, issues: stepIssues(state.data, { hasStudentCard: !!state.draft.studentCardPath, locationValid: !!state.location, thresholdCents: state.location?.thresholdCents ?? 3000 }) };
  } catch (error) { return { error: message(error, "Der Entwurf konnte nicht gespeichert werden.") }; }
}

export async function replaceStudentCardAction(token: string, _previous: State, form: FormData): Promise<State & { success?: string }> {
  if (!(await allowFormRequest("application-draft-upload"))) return { error: "Zu viele Anfragen. Bitte versuche es in einer Minute erneut." };
  const file = form.get("student_card");
  if (!(file instanceof File) || !file.size) return { error: "Bitte wähle eine Datei aus." };
  const release = publicSingleUploadSlots.tryAcquire(await clientKey("application-draft-upload-slot"));
  if (!release) return { error: PUBLIC_UPLOAD_BUSY_MESSAGE };
  try { await replaceDraftStudentCard(token, file); return { success: "Studierendenausweis ersetzt." }; }
  catch (error) { return { error: message(error, "Die Datei konnte nicht gespeichert werden.") }; }
  finally { release(); }
}

/** Verbindliche Einreichung; danach Weiterleitung auf die Statusseite. */
export async function submitDraftAction(token: string, input: SubmitInput): Promise<{ error?: string }> {
  if (!(await allowFormRequest("application-submit"))) return { error: "Zu viele Anfragen. Bitte versuche es in einer Minute erneut." };
  let statusToken: string;
  try { ({ statusToken } = await submitDraft(token, input)); }
  catch (error) { return { error: message(error, "Der Antrag konnte nicht eingereicht werden. Bitte versuche es erneut.") }; }
  redirect(`${publicBaseUrl()}/status/${statusToken}?eingereicht=1`);
}

async function portalCard(statusToken: string) {
  const cardId = await resolveApplicationCardId(statusToken);
  if (!cardId) return null;
  const [card] = await db.select().from(cards).where(and(activeRows.cards, eq(cards.id, cardId)));
  if (!card) return null;
  const version = await currentVersion(card.id);
  return version ? { card, version } : null;
}

/** Status-Link: vorausgefüllten Entwurf für eine neue Fassung anlegen. */
export async function startAmendmentAction(statusToken: string): Promise<{ error?: string }> {
  if (!(await allowFormRequest("application-draft"))) return { error: "Zu viele Anfragen. Bitte versuche es in einer Minute erneut." };
  const found = await portalCard(statusToken);
  if (!found) return { error: "Für diesen Antrag ist keine Änderung über das Antragsportal möglich." };
  const [board] = await db.select().from(boards).where(eq(boards.id, found.card.boardId));
  const gate = await amendmentGateTx(db, found.card, board);
  if (!gate.allowed) return { error: gate.reason };
  const locations = await listPortalLocations();
  if (!locations.some((loc) => loc.boardId === found.card.boardId)) {
    return { error: "Änderungen über das Antragsportal sind derzeit nicht möglich." };
  }
  const visible = await getVisibleFieldKeys(found.card.boardId);
  let token: string;
  try { token = await createDraftFromCard(found.card.id, "amendment", publicDraftFromVersion(found.version, await versionItems(found.version.id), visible), versionPayload(found.version).locationId); }
  catch (error) { return { error: message(error, "Der Entwurf konnte nicht angelegt werden.") }; }
  redirect(`/antrag/entwurf/${token}?neu=1`);
}

/** Status-Link: „Zurückziehen und neuen Antrag mit diesen Daten anlegen“. */
export async function startReplacementAction(statusToken: string): Promise<{ error?: string }> {
  if (!(await allowFormRequest("application-draft"))) return { error: "Zu viele Anfragen. Bitte versuche es in einer Minute erneut." };
  const found = await portalCard(statusToken);
  if (!found) return { error: "Für diesen Antrag ist das nicht möglich." };
  const gate = await withdrawalGate(found.card);
  if (!gate.allowed) return { error: gate.reason };
  if (!(await listPortalLocations()).length) {
    return { error: "Anträge können derzeit nicht gestellt werden." };
  }
  const visible = await getVisibleFieldKeys(found.card.boardId);
  let token: string;
  try { token = await createDraftFromCard(found.card.id, "replacement", publicDraftFromVersion(found.version, await versionItems(found.version.id), visible), versionPayload(found.version).locationId); }
  catch (error) { return { error: message(error, "Der Entwurf konnte nicht angelegt werden.") }; }
  redirect(`/antrag/entwurf/${token}?neu=1`);
}

/** Status-Link: Antrag zurückziehen. */
export async function withdrawAction(statusToken: string, _previous: { error?: string; success?: string }, form: FormData): Promise<{ error?: string; success?: string }> {
  if (!(await allowFormRequest("application-withdraw"))) return { error: "Zu viele Anfragen. Bitte versuche es in einer Minute erneut." };
  try { await withdrawApplication(statusToken, { reason: form.get("reason"), accepted: form.get("accepted") === "on" }); }
  catch (error) { return { error: message(error, "Der Antrag konnte nicht zurückgezogen werden.") }; }
  redirect(`/status/${statusToken}`);
}
