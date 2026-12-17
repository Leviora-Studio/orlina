// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { isLiveAdmin } from "@/lib/authz";
import { isFiscalYearArchived } from "@/lib/archive-access";
import { db } from "@/lib/db";
import { boards, inventoryBoards, smtpSettings, emailConfirmationSettings } from "@/lib/db/schema";
import { encryptSecret } from "@/lib/crypto";
import { emailAddressSchema } from "@/lib/email-validation";
import { checkedMailTransport, retryFailedEmails } from "@/lib/email";
import { isCanonicalHost, isPublicHost, smtpTargetError } from "@/lib/url-guard";
import { rateLimit } from "@/lib/rate-limit";
import { sanitizeSingleLine } from "@/lib/text";
export type EmailState = { error?: string; success?: string };

export async function saveSmtpAction(_previous: EmailState, form: FormData): Promise<EmailState> {
  const user = await requireAdmin();
  const parsed = z.object({ host: z.string().trim().min(1).max(253).regex(/^[A-Za-z0-9_.:\-]+$/), port: z.coerce.number().int().min(1).max(65535), security: z.enum(["starttls", "tls", "none"]), fromEmail: emailAddressSchema, replyTo: z.union([emailAddressSchema, z.literal("")]), username: z.string().trim().max(254), password: z.string().max(2000) }).safeParse({ host: form.get("host"), port: form.get("port"), security: form.get("security"), fromEmail: form.get("fromEmail"), replyTo: form.get("replyTo") ?? "", username: form.get("username") ?? "", password: form.get("password") ?? "" });
  if (!parsed.success) return { error: "Bitte SMTP-Host, Port und gültige Absender-/Antwortadresse prüfen." };
  const data = parsed.data;
  // Zahlen-Hosts wie 2130706433 oder 0x8.8.8.8 würden die TLS-Pflicht unterlaufen.
  if (!isCanonicalHost(data.host)) return { error: "Bitte den SMTP-Host als Namen oder als IP-Adresse in üblicher Schreibweise angeben." };
  if (data.security === "none" && isPublicHost(data.host)) return { error: "Für öffentliche SMTP-Server ist TLS oder STARTTLS erforderlich." };
  const [old] = await db.select().from(smtpSettings).where(eq(smtpSettings.id, 1));
  if (data.username && data.username !== old?.username && !data.password) return { error: "Bei neuem Benutzernamen bitte auch das Passwort eingeben." };
  // Das gespeicherte Passwort nie ungefragt an einen anderen Server oder über eine schwächere Verbindung senden.
  if (data.username && !data.password && old?.passwordEnc && (data.host.toLowerCase() !== old.host.toLowerCase() || data.port !== old.port || data.security !== old.security)) return { error: "Bei geändertem Server, Port oder Verschlüsselung bitte das SMTP-Passwort erneut eingeben." };
  const passwordEnc = !data.username ? null : data.password ? encryptSecret(data.password) : old?.passwordEnc ?? null;
  if (data.username && !passwordEnc) return { error: "Für SMTP-Anmeldung ist ein Passwort erforderlich. Für ein Relay ohne Anmeldung Benutzername leer lassen." };
  // Aufgelöste Adressen prüfen: Link-Local/Metadata nie, unverschlüsselt nur intern.
  // Versand und Verbindungstest prüfen das Ziel unmittelbar vor jeder Verbindung erneut.
  const targetError = await smtpTargetError(data.host, data.security);
  if (targetError) return { error: targetError };
  const values = { enabled: form.get("enabled") === "on", host: data.host, port: data.port, security: data.security, username: data.username || null, passwordEnc, fromEmail: data.fromEmail, fromName: sanitizeSingleLine(form.get("fromName")).slice(0, 100) || "Orlina", replyTo: data.replyTo || null };
  // Die DNS-Prüfung lief ohne Sperren; vor dem Schreiben die handelnde Person live prüfen.
  const saved = await db.transaction(async (tx) => {
    if (!await isLiveAdmin(tx, user.id, user.sessionVersion)) return false;
    await tx.insert(smtpSettings).values(values).onConflictDoUpdate({ target: smtpSettings.id, set: values });
    return true;
  });
  if (!saved) return { error: "Kein Zugriff." };
  revalidatePath("/admin/email");
  return { success: "SMTP-Einstellungen gespeichert." };
}
export async function verifySmtpAction(_previous: EmailState): Promise<EmailState> {
  const user = await requireAdmin();
  if (!rateLimit(`smtp-verify:${user.id}`, 5, 60_000)) return { error: "Zu viele Verbindungstests. Bitte kurz warten." };
  const [config] = await db.select().from(smtpSettings).where(eq(smtpSettings.id, 1));
  if (!config) return { error: "Bitte zuerst SMTP speichern." };
  const checked = await checkedMailTransport(config);
  if ("error" in checked) return { error: checked.error };
  const transport = checked.transport;
  try { await transport.verify(); return { success: "Verbindung und Anmeldung erfolgreich geprüft. Es wurde keine E-Mail versendet." }; }
  catch { return { error: "SMTP-Verbindung oder Anmeldung fehlgeschlagen. Bitte Einstellungen prüfen." }; }
  finally { transport.close(); }
}
export async function saveEmailConfirmationAction(kind: "application" | "feedback" | "inventory", resourceId: number, form: FormData): Promise<void> {
  const user = await requireAdmin();
  if (!["application", "feedback", "inventory"].includes(kind) || !Number.isSafeInteger(resourceId) || resourceId < 1 || resourceId > 2147483647) return;
  const enabled = form.get("enabled") === "on";
  const saved = await db.transaction(async (tx) => {
    if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return false;
    if (kind === "inventory") {
      const [resource] = await tx
        .select({ id: inventoryBoards.id })
        .from(inventoryBoards)
        .where(trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.id, resourceId)))
        .for("share");
      if (!resource) return false;
      await tx.insert(emailConfirmationSettings).values({ kind, inventoryBoardId: resourceId, enabled }).onConflictDoUpdate({ target: emailConfirmationSettings.inventoryBoardId, set: { enabled } });
      return true;
    }
    const [board] = await tx
      .select({
        id: boards.id,
        closedAt: boards.closedAt,
        inventoryBoardId: boards.inventoryBoardId,
        fiscalYearId: boards.fiscalYearId,
      })
      .from(boards)
      .where(trashAnd(activeRows.boards, eq(boards.id, resourceId)))
      .for("share");
    if (!board || board.closedAt != null || board.inventoryBoardId != null || (await isFiscalYearArchived(board.fiscalYearId, tx))) {
      return false;
    }
    await tx.insert(emailConfirmationSettings).values({ kind, boardId: resourceId, enabled }).onConflictDoUpdate({ target: [emailConfirmationSettings.boardId, emailConfirmationSettings.kind], set: { enabled } });
    return true;
  });
  if (saved) revalidatePath("/admin/email");
}
export async function retryFailedEmailsAction(): Promise<void> {
  const user = await requireAdmin();
  const allowed = await db.transaction(async (tx) => isLiveAdmin(tx, user.id, user.sessionVersion));
  if (!allowed) return;
  await retryFailedEmails();
  revalidatePath("/admin/email");
}
