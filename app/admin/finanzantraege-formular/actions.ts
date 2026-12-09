// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { parseEuroToCents } from "@/lib/money";
import { PortalSettingsError, saveApplicationSettings, setOfferThreshold } from "@/lib/application-portal/settings";

type State = { error?: string; success?: string };

/** Erklärungstext und Link zur Datenschutzerklärung des Antragsportals. */
export async function savePortalSettingsAction(revision: number, _previous: State, form: FormData): Promise<State> {
  const user = await requireAdmin();
  try { await saveApplicationSettings(user, { revision, declarationText: form.get("declarationText"), privacyUrl: form.get("privacyUrl") }); }
  catch (error) { return { error: error instanceof PortalSettingsError ? error.message : "Konnte nicht gespeichert werden." }; }
  revalidatePath("/admin/finanzantraege-formular");
  return { success: "Gespeichert." };
}

/** Grenze für Vergleichsangebote je Standort. */
export async function saveOfferThresholdAction(locationId: number, _previous: State, form: FormData): Promise<State> {
  const user = await requireAdmin();
  const cents = parseEuroToCents(String(form.get("threshold") ?? ""));
  if (cents == null) return { error: "Bitte einen Betrag eingeben, z. B. 30,00." };
  try { await setOfferThreshold(user, locationId, cents); }
  catch (error) { return { error: error instanceof PortalSettingsError ? error.message : "Konnte nicht gespeichert werden." }; }
  revalidatePath("/admin/finanzantraege-formular");
  return { success: "Gespeichert." };
}
