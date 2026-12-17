// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { generateSealCertificate, markSealCompromised, SealError, uploadSealCertificate } from "@/lib/seal";
import { MAX_P12_PASSPHRASE_LENGTH } from "@/lib/cert";
import { rateLimit } from "@/lib/rate-limit";

/** Schlüsselerzeugung und .p12-Prüfung sind teuer: höchstens fünf Versuche je Person und Minute. */
const allowSeal = (userId: number) => rateLimit(`seal:${userId}`, 5, 60_000);
const RATE_LIMITED: State = { error: "Zu viele Versuche. Bitte kurz warten." };

type State = { error?: string; success?: string };
const done = (success: string): State => { revalidatePath("/admin/siegel"); revalidatePath("/antragssiegel"); return { success }; };
const fail = (error: unknown): State => ({ error: error instanceof SealError ? error.message : "Das Siegelzertifikat konnte nicht gespeichert werden." });

/** Siegelzertifikat erzeugen (Tippwort ERZEUGEN). Das bisherige gilt nur noch für alte Anträge. */
export async function generateSealAction(_previous: State, form: FormData): Promise<State> {
  const user = await requireAdmin();
  if (String(form.get("confirmation") ?? "").trim() !== "ERZEUGEN") return { error: "Bitte zur Bestätigung ERZEUGEN eingeben." };
  if (!allowSeal(user.id)) return RATE_LIMITED;
  try { await generateSealCertificate(user, String(form.get("organization") ?? "")); return done("Neues Siegelzertifikat erzeugt und aktiviert."); }
  catch (error) { return fail(error); }
}

export async function uploadSealAction(_previous: State, form: FormData): Promise<State> {
  const user = await requireAdmin();
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Bitte eine .p12-Datei auswählen." };
  // Größe vor dem Einlesen prüfen: keine 150-MB-Puffer für eine höchstens 1 MB große Datei.
  if (file.size > 1024 * 1024) return { error: "Bitte eine .p12-Datei bis 1 MB hochladen." };
  if (String(form.get("confirmation") ?? "").trim() !== "ERSETZEN") return { error: "Bitte zur Bestätigung ERSETZEN eingeben." };
  const passphrase = form.get("passphrase") ?? "";
  if (typeof passphrase !== "string" || passphrase.length > MAX_P12_PASSPHRASE_LENGTH) return { error: "Das Passwort ist zu lang." };
  if (!allowSeal(user.id)) return RATE_LIMITED;
  try { await uploadSealCertificate(user, Buffer.from(await file.arrayBuffer()), passphrase); return done("Siegelzertifikat hochgeladen und aktiviert."); }
  catch (error) { return fail(error); }
}

export async function compromiseSealAction(id: number, _previous: State, form: FormData): Promise<State> {
  const user = await requireAdmin();
  if (String(form.get("confirmation") ?? "").trim() !== "KOMPROMITTIERT") return { error: "Bitte zur Bestätigung KOMPROMITTIERT eingeben." };
  try { await markSealCompromised(user, id); return done("Zertifikat als kompromittiert markiert."); }
  catch (error) { return fail(error); }
}
