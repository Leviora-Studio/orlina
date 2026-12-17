// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";
import { typedConfirmationError } from "@/lib/confirmation";

import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { apiTokenBoards, apiTokens, users } from "@/lib/db/schema";
import { reloadLiveUser, requireUser } from "@/lib/auth";
import { refreshIdentity } from "@/lib/auth/session-identity";
import { getSession, saveSession } from "@/lib/auth/session";
import { provisionUser } from "@/lib/auth/provision";
import { invalidateSsoTokens, isSsoTokenEnded } from "@/lib/auth/sso";
import { getAccessibleBoards } from "@/lib/authz";
import { generateApiToken } from "@/lib/api-token";
import { fetchUserInfo, refreshAccessToken, revokeToken } from "@/lib/oidc";
import { rateLimit } from "@/lib/rate-limit";
import { CertError, encryptCert, inspectP12Isolated, MAX_P12_PASSPHRASE_LENGTH } from "@/lib/cert";
import { CERTIFICATE_EXT, MAX_CERTIFICATE_BYTES } from "@/lib/constants";
import {
  deleteSignatureFile,
  processAndSaveSignature,
} from "@/lib/signature";

const MAX_TOKENS_PER_USER = 20;

export type CreateTokenInput = {
  name: string;
  scope: "read" | "write";
  /** Leer = alle Boards des Nutzers. */
  boardIds: number[];
};

export type CreateTokenResult =
  | { ok: true; token: string; name: string }
  | { ok: false; error: string };

/** Erstellt einen neuen API-Token; gibt den Klartext genau einmal zurück. */
export async function createApiTokenAction(
  input: CreateTokenInput,
): Promise<CreateTokenResult> {
  const user = await requireUser();
  // Defensiv: die Objektform ist nur TypeScript — ein manipuliertes RPC-Payload
  // darf nicht beim Feldzugriff werfen (500), sondern kontrolliert ablehnen.
  if (
    !input ||
    typeof input.name !== "string" ||
    (input.scope !== "read" && input.scope !== "write") ||
    !Array.isArray(input.boardIds) ||
    input.boardIds.length > 1000 ||
    input.boardIds.some((id) => !Number.isSafeInteger(id) || id < 1 || id > 2_147_483_647)
  ) {
    return { ok: false, error: "Ungültige Eingabe." };
  }
  const clean = input.name.trim().slice(0, 80);
  if (!clean) return { ok: false, error: "Bitte einen Namen angeben." };

  const scope = input.scope === "read" ? "read" : "write";

  // Board-Beschränkung nur auf Boards zulassen, auf die der Nutzer Zugriff hat.
  const accessibleIds = new Set(
    (await getAccessibleBoards(user)).map((b) => b.id),
  );
  const boardIds = [...new Set(input.boardIds)];
  if (boardIds.some((id) => !accessibleIds.has(id))) {
    return { ok: false, error: "Die Board-Auswahl ist nicht mehr verfügbar. Bitte neu laden und erneut auswählen." };
  }

  const { token, hash, prefix } = generateApiToken();
  const result = await db.transaction(async (tx): Promise<CreateTokenResult> => {
    // Serialize this account's quota without conflicting with board-owner locks.
    await tx.execute(sql`select pg_advisory_xact_lock(${0x4154}, ${user.id})`);
    const [current] = await tx.select().from(users).where(eq(users.id, user.id)).for("share");
    if (!current?.isActive || current.sessionVersion !== user.sessionVersion) {
      return { ok: false, error: "Die Sitzung ist nicht mehr gültig. Bitte erneut anmelden." };
    }
    const existing = await tx.select({ id: apiTokens.id }).from(apiTokens).where(eq(apiTokens.userId, user.id));
    if (existing.length >= MAX_TOKENS_PER_USER) {
      return { ok: false, error: `Maximal ${MAX_TOKENS_PER_USER} Tokens. Bitte zuerst eines widerrufen.` };
    }
    const [row] = await tx
      .insert(apiTokens)
      .values({
        userId: user.id,
        name: clean,
        tokenHash: hash,
        prefix,
        scope,
        // Beschränkung explizit festhalten — damit ein späteres Löschen der
        // Beschränkungs-Boards das Token NICHT unbeabsichtigt auf alle Boards
        // ausweitet (es bliebe beschränkt auf eine dann leere Menge).
        restricted: boardIds.length > 0,
      })
      .returning({ id: apiTokens.id });
    if (boardIds.length) {
      await tx
        .insert(apiTokenBoards)
        .values(boardIds.map((boardId) => ({ tokenId: row.id, boardId })));
    }
    return { ok: true, token, name: clean };
  });

  revalidatePath("/intern/konto");
  return result;
}

/**
 * Profil (Name, Anzeige-Mail, Avatar) aus dem SSO neu ziehen — über den
 * UserInfo-Endpoint. Ein kurzlebiges Access-Token wird bei Bedarf über die
 * bestehende Refresh-Berechtigung geholt; die ursprüngliche Frist bleibt unverändert.
 */
export async function resyncProfileAction(): Promise<{
  ok: boolean;
  error?: string;
}> {
  const user = await requireUser();
  // Je Konto (nicht je IP): Hinter gemeinsamem NAT sperrt eine Person sonst alle anderen aus.
  if (!rateLimit(`resync:${user.id}`, 5, 60_000)) {
    return { ok: false, error: "Zu viele Versuche. Bitte kurz warten." };
  }
  const session = await getSession();
  const oldRefresh = session.refreshToken;
  const oldAccess = session.accessToken;
  let accessToken = oldAccess;
  let rotated: string | null = null;
  if (oldRefresh) {
    const refreshed = await refreshAccessToken(oldRefresh);
    if (!refreshed) {
      return { ok: false, error: "Das Profil konnte beim SSO nicht aktualisiert werden. Bitte später erneut versuchen." };
    }
    accessToken = refreshed.access_token;
    if (refreshed.refresh_token && refreshed.refresh_token !== oldRefresh) {
      rotated = refreshed.refresh_token;
    }
  }
  const rejectRotated = async () => {
    if (!rotated) return;
    invalidateSsoTokens([rotated], session.authExpiresAt);
    await revokeToken(rotated, "refresh_token");
  };
  // Erst Subject und Live-Sitzungsstand prüfen, dann Profil aktualisieren und erst danach
  // ein rotiertes Refresh-Token ins Cookie schreiben (kein Wiederbeleben abgemeldeter Sitzungen).
  const claims = await fetchUserInfo(accessToken);
  if (!claims || claims.sub !== user.sub) {
    await rejectRotated();
    return {
      ok: false,
      error: "SSO-Sitzung abgelaufen — bitte ab- und wieder anmelden.",
    };
  }
  if (isSsoTokenEnded(oldRefresh) || isSsoTokenEnded(oldAccess) || !(await reloadLiveUser(user))) {
    await rejectRotated();
    return {
      ok: false,
      error: "Die Sitzung ist nicht mehr gültig. Bitte erneut anmelden.",
    };
  }
  const res = await provisionUser(claims);
  if (!res.ok) {
    await rejectRotated();
    return { ok: false, error: "Aktualisierung fehlgeschlagen." };
  }
  // Nach eventuellem Profilbild-Download in provisionUser erneut prüfen, bevor ein neues
  // Session-Cookie geschrieben wird.
  if (isSsoTokenEnded(oldRefresh) || isSsoTokenEnded(oldAccess) || !(await reloadLiveUser(user))) {
    await rejectRotated();
    return {
      ok: false,
      error: "Die Sitzung ist nicht mehr gültig. Bitte erneut anmelden.",
    };
  }
  if (rotated && oldRefresh) {
    // The rotated token replaces the old one; copies of the previous cookie end locally and upstream.
    invalidateSsoTokens([oldRefresh], session.authExpiresAt);
    await revokeToken(oldRefresh, "refresh_token");
    session.refreshToken = rotated;
    Object.assign(session, refreshIdentity(user.sub!, rotated));
    await saveSession(session);
  }
  revalidatePath("/intern/konto");
  return { ok: true };
}

/** Widerruft (löscht) einen eigenen API-Token. */
export async function revokeApiTokenAction(tokenId: number): Promise<void> {
  const user = await requireUser();
  await db
    .delete(apiTokens)
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, user.id)));
  revalidatePath("/intern/konto");
}

// --- Signatur-Zertifikat (.p12) ----------------------------------------
export type CertState = { error?: string; success?: string };

/**
 * Lädt das persönliche Signatur-Zertifikat hoch. Die .p12 wird mit der
 * Passphrase geöffnet (Validierung), Inhaber/Gültigkeit ausgelesen, und .p12
 * + Passphrase AES-verschlüsselt in der DB gespeichert. „Einmal hinzufügen".
 */
async function lockLiveAccountUser(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  user: { id: number; sessionVersion: number },
) {
  const [live] = await tx.select().from(users).where(eq(users.id, user.id)).for("update");
  if (!live?.isActive || live.isSystem || live.sessionVersion !== user.sessionVersion) return null;
  return live;
}

export async function uploadCertificateAction(
  _prev: CertState,
  formData: FormData,
): Promise<CertState> {
  const user = await requireUser();
  if (!rateLimit(`cert-upload:${user.id}`, 10, 60_000)) {
    return { error: "Zu viele Versuche. Bitte kurz warten." };
  }
  const file = formData.get("file");
  const rawPassphrase = formData.get("passphrase") ?? "";
  if (typeof rawPassphrase !== "string" || rawPassphrase.length > MAX_P12_PASSPHRASE_LENGTH) {
    return { error: "Das Passwort ist zu lang." };
  }
  const passphrase = rawPassphrase;
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Keine Datei ausgewählt." };
  }
  if (file.size > MAX_CERTIFICATE_BYTES) {
    return {
      error: `Datei zu groß (max. ${Math.round(MAX_CERTIFICATE_BYTES / 1024 / 1024)} MB).`,
    };
  }
  const lower = file.name.toLowerCase();
  if (!CERTIFICATE_EXT.some((e) => lower.endsWith(e))) {
    return { error: "Bitte eine .p12- oder .pfx-Datei wählen." };
  }
  const buf = Buffer.from(await file.arrayBuffer());

  let info;
  try {
    info = await inspectP12Isolated(buf, passphrase, `user:${user.id}`);
  } catch (e) {
    return {
      error:
        e instanceof CertError
          ? e.message
          : "Zertifikat konnte nicht gelesen werden.",
    };
  }
  if (info.notAfter <= new Date()) {
    return {
      error: `Zertifikat ist abgelaufen (gültig bis ${info.notAfter.toLocaleDateString("de-DE")}).`,
    };
  }

  const { p12Enc, passEnc } = encryptCert(buf, passphrase);
  // Langsame Worker-Prüfung (bis 60 s): Konto und Sitzungsversion in der Transaktion neu prüfen.
  const saved = await db.transaction(async (tx) => {
    if (!(await lockLiveAccountUser(tx, user))) return false;
    await tx
      .update(users)
      .set({
        certP12Enc: p12Enc,
        certPassEnc: passEnc,
        certSubject: info.subjectCN,
        certNotAfter: info.notAfter,
        certUploadedAt: new Date(),
      })
      .where(eq(users.id, user.id));
    return true;
  });
  if (!saved) return { error: "Sitzung abgelaufen — bitte erneut anmelden." };
  revalidatePath("/intern/konto");
  return { success: "Zertifikat gespeichert." };
}

/** Entfernt das gespeicherte Signatur-Zertifikat. */
export async function removeCertificateAction(confirmation?:unknown): Promise<{error?:string}|void> {
  const user = await requireUser();
  const invalid=typedConfirmationError(confirmation,"ENTFERNEN");if(invalid)return invalid;
  const ok = await db.transaction(async (tx) => {
    if (!(await lockLiveAccountUser(tx, user))) return false;
    await tx
      .update(users)
      .set({
        certP12Enc: null,
        certPassEnc: null,
        certSubject: null,
        certNotAfter: null,
        certUploadedAt: null,
      })
      .where(eq(users.id, user.id));
    return true;
  });
  if (!ok) return { error: "Sitzung abgelaufen — bitte erneut anmelden." };
  revalidatePath("/intern/konto");
}

// --- Unterschriftsbild (optional, rein optisch) -------------------------
export type SignatureState = { error?: string; success?: string };

const MAX_SIGNATURE_BYTES = 5 * 1024 * 1024;

export async function uploadSignatureAction(
  _prev: SignatureState,
  formData: FormData,
): Promise<SignatureState> {
  const user = await requireUser();
  if (!rateLimit(`sig-upload:${user.id}`, 10, 60_000)) {
    return { error: "Zu viele Versuche. Bitte kurz warten." };
  }
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Keine Datei ausgewählt." };
  }
  if (file.size > MAX_SIGNATURE_BYTES) {
    return { error: "Datei zu groß (max. 5 MB)." };
  }
  let rel: string;
  try {
    rel = await processAndSaveSignature(user.id, Buffer.from(await file.arrayBuffer()));
  } catch {
    return { error: "Bild konnte nicht verarbeitet werden (PNG/JPG)." };
  }
  let old: string | null = null;
  try {
    const outcome = await db.transaction(async (tx) => {
      const live = await lockLiveAccountUser(tx, user);
      if (!live) return null;
      await tx
        .update(users)
        .set({ signaturePath: rel })
        .where(eq(users.id, user.id));
      return { old: live.signaturePath };
    });
    if (!outcome) {
      await deleteSignatureFile(rel);
      return { error: "Sitzung abgelaufen — bitte erneut anmelden." };
    }
    old = outcome.old;
  } catch (error) {
    await deleteSignatureFile(rel);
    throw error;
  }
  if (old && old !== rel) await deleteSignatureFile(old);
  revalidatePath("/intern/konto");
  return { success: "Unterschriftsbild gespeichert." };
}

export async function removeSignatureAction(confirmation?:unknown): Promise<{error?:string}|void> {
  const user = await requireUser();
  const invalid=typedConfirmationError(confirmation,"ENTFERNEN");if(invalid)return invalid;
  const outcome = await db.transaction(async (tx) => {
    const live = await lockLiveAccountUser(tx, user);
    if (!live) return null;
    await tx
      .update(users)
      .set({ signaturePath: null })
      .where(eq(users.id, user.id));
    return { old: live.signaturePath };
  });
  if (!outcome) return { error: "Sitzung abgelaufen — bitte erneut anmelden." };
  if (outcome.old) await deleteSignatureFile(outcome.old);
  revalidatePath("/intern/konto");
}
