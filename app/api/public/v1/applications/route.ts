// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { cards } from "@/lib/db/schema";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { visibleCardNumber } from "@/lib/card-field-projection";
import { MAX_UPLOAD_BYTES } from "@/lib/constants";
import { createSlotLimiter } from "@/lib/concurrency";
import {
  enforceRateLimits,
  publicApiError,
  publicApplicationLinks,
  readLimitedBody,
  RL_SUBMIT_BURST,
  RL_SUBMIT_DAY,
  withPublicApi500,
} from "@/lib/public-api";
import { submitPublicApplication } from "@/lib/public-application-submission";
import {
  computeRequestFingerprint,
  findIdempotencyRecordTx,
  hashIdempotencyKey,
  idempotencyClientHash,
  insertIdempotencyRecordTx,
  isValidIdempotencyKey,
  lockIdempotencyKeyTx,
  MAX_IDEMPOTENCY_KEY_LENGTH,
  SCOPE_PUBLIC_APPLICATION,
} from "@/lib/public-api-idempotency";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Grobe Obergrenze für den GESAMTEN Request: 4 Slots à MAX_UPLOAD_BYTES plus
// Multipart-Overhead. Schützt davor, einen absurd großen Body überhaupt erst
// zu parsen. Die verbindliche Grenze pro Datei prüft der gemeinsame Service.
const MAX_REQUEST_BYTES = 4 * MAX_UPLOAD_BYTES + 1024 * 1024;
/** Der gesamte Body muss in dieser Zeit ankommen (langsam tröpfelnde Uploads halten sonst Plätze). */
const READ_TIMEOUT_MS = 120_000;
/**
 * Eine Einreichung hält bis zu ~100 MiB Body, die geparsten Dateien und deren Puffer gleichzeitig
 * im Speicher: höchstens zwei gleichzeitig, je Client (IP-HMAC) eine. Sonst sofort 503.
 */
const submissionSlots = createSlotLimiter({ global: 2, perKey: 1 });

/** Liest und parst den Body; der Rohpuffer ist danach nicht mehr erreichbar. */
async function readForm(req: Request, contentType: string): Promise<FormData | Response> {
  const raw = await readLimitedBody(req, MAX_REQUEST_BYTES, READ_TIMEOUT_MS);
  if (!raw.ok) {
    return raw.reason === "too_large"
      ? publicApiError(413, "Die Anfrage ist zu groß.")
      : publicApiError(400, "Der Request-Body konnte nicht gelesen werden.");
  }
  try {
    return await new Response(raw.body, {
      headers: { "content-type": contentType },
    }).formData();
  } catch {
    return publicApiError(400, "Der multipart/form-data-Body ist ungültig.");
  }
}

/** Was `preflightTx` als Abbruchgrund zurückgeben kann. */
type Preflight =
  | { kind: "replay"; cardId: number }
  | { kind: "conflict" };

/**
 * Öffentliche Antragseinreichung für native Android-/iOS-Clients.
 *
 * Ohne Authentifizierung, ohne eigene CORS-Header (native Clients brauchen
 * keine; optional zentral über `middleware.ts` / `CORS_ALLOWED_ORIGINS`).
 * Die Fachlogik teilt sich diese Route mit dem Browserformular
 * (`lib/public-application-submission.ts`) — beide können nicht auseinander-
 * laufen. Zusätzlich hier: verpflichtende Idempotenz und eigene Rate-Limits.
 */
export const POST = withPublicApi500(async function POST(req: Request) {
  // --- Rate-Limits (eigene Buckets, unabhängig vom Formular) ---------------
  const limited = await enforceRateLimits([RL_SUBMIT_BURST, RL_SUBMIT_DAY]);
  if (limited) return limited;

  // --- Transport prüfen ---------------------------------------------------
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    return publicApiError(
      415,
      "Content-Type muss multipart/form-data sein.",
    );
  }
  // Angekündigte Länge zuerst prüfen — das spart das Lesen offensichtlich zu
  // großer Anfragen. Verlassen darf man sich darauf NICHT: Bei
  // `Transfer-Encoding: chunked` fehlt der Header per Definition, bei HTTP/2
  // regelmäßig. `Number(null)` ist 0 und `Number.isFinite(0)` true — die
  // Prüfung lief dann folgenlos durch. Die verbindliche Grenze setzt deshalb
  // `readLimitedBody` beim tatsächlichen Lesen durch.
  const declaredRaw = req.headers.get("content-length");
  if (declaredRaw != null) {
    const declared = Number(declaredRaw);
    if (Number.isFinite(declared) && declared > MAX_REQUEST_BYTES) {
      return publicApiError(413, "Die Anfrage ist zu groß.");
    }
  }

  // --- Idempotency-Key ----------------------------------------------------
  const rawKey = req.headers.get("idempotency-key");
  if (!isValidIdempotencyKey(rawKey)) {
    return publicApiError(
      400,
      `Header 'Idempotency-Key' fehlt oder ist ungültig (druckbares ASCII ohne Leerzeichen, 16–${MAX_IDEMPOTENCY_KEY_LENGTH} Zeichen; empfohlen: UUID v4).`,
    );
  }
  const keyHash = hashIdempotencyKey(rawKey);
  // Pseudonyme Client-Kennung EINMAL vor der Transaktion bestimmen (liest
  // Request-Header). Sie bindet den Schlüssel an den Einreicher: Ein Replay
  // gibt den geheimen Status-Link zurück und darf deshalb nur an denselben
  // Client gehen.
  const clientHash = await idempotencyClientHash();

  const release = submissionSlots.tryAcquire(clientHash);
  if (!release) {
    return publicApiError(503, "Gerade werden zu viele Anträge übertragen. Bitte kurz warten und erneut versuchen.", { headers: { "Retry-After": "30" } });
  }
  try {
    return await submit(req, contentType, keyHash, clientHash);
  } finally {
    release();
  }
}, "Beim Einreichen ist ein Fehler aufgetreten. Bitte versuche es erneut.");

async function submit(req: Request, contentType: string, keyHash: string, clientHash: string): Promise<Response> {
  // --- Body lesen (mit harter Grenze und Frist) ----------------------------
  // Erst vollständig unter Aufsicht lesen, dann parsen: `req.formData()` würde
  // den Body sonst ungebremst puffern.
  const form = await readForm(req, contentType);
  if (form instanceof Response) return form;

  const fields = {
    locationId: form.get("locationId"),
    title: form.get("title"),
    applicant: form.get("applicant"),
    email: form.get("email"),
  };

  // Wird in preflightTx aus den bereits gelesenen Dateibytes berechnet und in
  // withinTx erneut gebraucht (gleiche Transaktion, gleicher Wert).
  let requestHash = "";

  const result = await submitPublicApplication<Preflight>(
    {
      ...fields,
      files: {
        finance_request: form.get("finance_request"),
        student_card: form.get("student_card"),
        annex_a: form.get("annex_a"),
        annex_b: form.get("annex_b"),
      },
    },
    {
      activityDetail: "Antrag über die öffentliche API eingereicht",
      // Ungesperrter Vorabcheck vor Dateispeicherung und ID-Reservierung: Replays und
      // Konflikte schreiben so keine Dateien. Verbindlich bleibt preflightTx.
      preflightRead: async (prepared, validated) => {
        const hit = await db.transaction(tx => findIdempotencyRecordTx(
          tx,
          SCOPE_PUBLIC_APPLICATION,
          keyHash,
          computeRequestFingerprint(validated, prepared),
          clientHash,
          { deleteExpired: false },
        ));
        if (!hit) return null;
        return hit.conflict ? { kind: "conflict" } : { kind: "replay", cardId: hit.cardId };
      },
      // Läuft als Erstes in der Transaktion — vor jedem Schreibzugriff.
      preflightTx: async (tx, prepared, validated) => {
        // Serialisiert parallele Requests mit demselben Key: der zweite wartet
        // hier, sieht anschließend den Datensatz des ersten und antwortet als
        // Replay. So kann nie eine zweite Karte entstehen.
        await lockIdempotencyKeyTx(tx, SCOPE_PUBLIC_APPLICATION, keyHash);
        // Über die GEPRÜFTEN Felder, nicht über die Rohwerte aus dem Formular.
        requestHash = computeRequestFingerprint(validated, prepared);
        const hit = await findIdempotencyRecordTx(
          tx,
          SCOPE_PUBLIC_APPLICATION,
          keyHash,
          requestHash,
          clientHash,
        );
        if (!hit) return null; // neuer Key → normal anlegen
        return hit.conflict
          ? { kind: "conflict" }
          : { kind: "replay", cardId: hit.cardId };
      },
      // Läuft am Ende derselben Transaktion: Karte und Idempotenz-Datensatz
      // sind damit immer gemeinsam da oder gemeinsam weg.
      withinTx: async (tx, ctx) => {
        await insertIdempotencyRecordTx(
          tx,
          SCOPE_PUBLIC_APPLICATION,
          keyHash,
          requestHash,
          ctx.cardId,
          clientHash,
        );
      },
    },
  );

  // --- Idempotenz-Ausgänge ------------------------------------------------
  if (!result.ok && result.reason === "aborted") {
    if (result.value.kind === "conflict") {
      // Bewusst EINE Meldung für „andere Daten" und „anderer Client" — die
      // Antwort verrät damit nicht, ob ein fremder Einreicher denselben
      // Schlüssel benutzt. Beides behebt derselbe Schritt: neuen Key erzeugen.
      return publicApiError(
        409,
        "Der Idempotency-Key wurde bereits für eine andere Einreichung oder von einem anderen Client verwendet.",
      );
    }
    // Replay: nichts wurde erneut geschrieben — keine Karte, keine Datei,
    // keine Aktivität, keine Antragsnummer. Dieselbe Antwort wie beim Original.
    const [card] = await db
      .select({ token: cards.token, number: cards.number, boardId: cards.boardId })
      .from(cards)
      .where(trashAnd(activeRows.cards, eq(cards.id, result.value.cardId)))
      .limit(1);
    if (!card?.token) {
      // Karte zwischenzeitlich gelöscht (Papierkorb oder endgültig) — der Schlüssel
      // bleibt verbraucht; generisch bleiben, nichts Internes preisgeben.
      return publicApiError(
        409,
        "Die Einreichung zu diesem Idempotency-Key ist nicht mehr verfügbar. Bitte einen neuen Schlüssel verwenden.",
      );
    }
    return NextResponse.json(
      { ...publicApplicationLinks(card.token), number: visibleCardNumber(card.number, await getVisibleFieldKeys(card.boardId)) },
      {
        status: 200,
        headers: {
          "Idempotency-Replayed": "true",
          "Cache-Control": "no-store",
        },
      },
    );
  }

  // --- Fachliche Fehler ---------------------------------------------------
  if (!result.ok) {
    switch (result.reason) {
      case "location":
        return publicApiError(404, result.message, { issues: result.issues });
      case "file_too_large":
        return publicApiError(413, result.message, { issues: result.issues });
      case "validation":
      case "file":
        return publicApiError(400, result.message, { issues: result.issues });
      default:
        // Generisch — keine Stacktraces, SQL-Fehler oder Pfade nach außen.
        return publicApiError(
          500,
          "Beim Einreichen ist ein Fehler aufgetreten. Bitte versuche es erneut.",
        );
    }
  }

  // --- Erfolg -------------------------------------------------------------
  // Bewusst NUR die öffentlichen Links und die Antragsnummer: keine Karten-ID,
  // kein /intern/card/{id}, kein Board, keine Spalte, keine Dateipfade.
  return NextResponse.json(
    { ...publicApplicationLinks(result.token), number: result.number },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
