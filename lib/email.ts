// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import nodemailer from "nodemailer";
import { isIP } from "node:net";
import { and, asc, eq, gt, inArray, lte, not, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { cards, emailConfirmationSettings, emailOutbox, inventoryLoans, smtpSettings } from "@/lib/db/schema";
import { decryptSecret } from "@/lib/crypto";
import { emailAddressSchema, type EmailPayload } from "@/lib/email-validation";
import { publicBaseUrl } from "@/lib/public-api";
import { buildConfirmationPdf, buildFeedbackConfirmationPdf } from "@/lib/pdf";
import { env } from "@/lib/env";
import { PDF_COLORS } from "@/lib/pdf-render/document";
import { normalizeHost, resolveSmtpTarget } from "@/lib/url-guard";

import { receiptCopy } from "@/lib/receipt-copy";
import { getReceiptBranding } from "@/lib/receipt-branding";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type SmtpConfig = typeof smtpSettings.$inferSelect;
const smtpSecurity = (config: SmtpConfig) => (config.security === "tls" || config.security === "starttls" ? config.security : "none");

function smtpConfigFingerprint(config: SmtpConfig): string {
  return JSON.stringify([
    config.enabled,
    config.host,
    config.port,
    config.security,
    config.username,
    config.passwordEnc,
    config.fromEmail,
    config.fromName,
    config.replyTo,
  ]);
}
/**
 * Transport an genau die vorher geprüfte Adresse. SNI und Zertifikatsprüfung verwenden
 * weiter den konfigurierten Hostnamen (`servername`).
 */
function mailTransport(config: SmtpConfig, address: string) {
  return nodemailer.createTransport({ host: address, servername: isIP(normalizeHost(config.host)) ? undefined : config.host, port: config.port, secure: config.security === "tls", requireTLS: config.security === "starttls", ignoreTLS: config.security === "none",
    auth: config.username ? { user: config.username, pass: config.passwordEnc ? decryptSecret(config.passwordEnc) : "" } : undefined,
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 30000, disableFileAccess: true, disableUrlAccess: true, logger: false, debug: false,
  });
}

/**
 * Löst das SMTP-Ziel unmittelbar vor jeder Verbindung auf, prüft es (Link-Local/Metadata
 * nie, unverschlüsselt nur intern) und bindet den Transport an die geprüfte IP.
 */
export async function checkedMailTransport(config: SmtpConfig): Promise<{ transport: ReturnType<typeof mailTransport> } | { error: string }> {
  const target = await resolveSmtpTarget(config.host, smtpSecurity(config));
  if ("error" in target) return target;
  return { transport: mailTransport(config, target.address) };
}

/** Queue in the submission transaction; replay/rollback cannot create another mail. */
export async function queueConfirmation(tx: Tx, kind: "application" | "feedback" | "inventory", resourceId: number, recipient: string, payload: EmailPayload): Promise<void> {
  const [smtp] = await tx.select({ enabled: smtpSettings.enabled }).from(smtpSettings).where(eq(smtpSettings.id, 1));
  if (!smtp?.enabled) return;
  const [setting] = await tx.select({ enabled: emailConfirmationSettings.enabled }).from(emailConfirmationSettings).where(and(eq(emailConfirmationSettings.kind, kind), kind === "inventory" ? eq(emailConfirmationSettings.inventoryBoardId, resourceId) : eq(emailConfirmationSettings.boardId, resourceId)));
  if (setting?.enabled) await tx.insert(emailOutbox).values({ kind, recipient, payload });
}

export async function renderEmail(job: typeof emailOutbox.$inferSelect) {
  const p = job.payload;
  const subject = (job.kind === "status" ? `Orlina: ${p.statusName} – ${p.title}` : `Orlina: Empfangsbestätigung – ${p.title}`).replace(/[\r\n]/g, " ").slice(0, 400);
  if (job.kind === "status") return { subject, text: `Eine Karte hat die Spalte „${p.statusName}“ auf dem Board „${p.boardName}“ erreicht.\n\n${p.title}\n\nKarte öffnen (Anmeldung erforderlich): ${env.APP_BASE_URL}/intern/card/${p.cardId}`, attachments: [] };
  const prefix = job.kind === "feedback" ? "/feedback/status/" : job.kind === "inventory" ? "/inventar/status/" : "/status/";
  // Only application-generated public URLs of the correct token type are used.
  const statusLink = `${publicBaseUrl()}${prefix}${p.statusLink}`;
  const branding=await getReceiptBranding(p.receiptScope);
  const pdf = job.kind === "feedback" ? await buildFeedbackConfirmationPdf({ areaName: p.areaName!, submitterName: p.applicant!, feedbackText: p.feedbackText!, eingang: new Date(p.receivedAt!), statusLink, number: p.number,branding })
    : await buildConfirmationPdf({ kind: job.kind === "inventory" ? "inventory" : "application", title: p.title, applicant: p.applicant!, eingang: new Date(p.receivedAt!), statusLink, number: p.number,branding });
  const copy=receiptCopy(job.kind as "application"|"inventory"|"feedback");
  const text=`${copy.greeting}\n\n${copy.introduction}\n\n${p.title}${p.number?`\nVorgangsnummer: ${p.number}`:""}\n\n${copy.statusText}\n${statusLink}\n\n${copy.attachmentText} ${copy.privacyText}\n\n${copy.closing}\n${branding.organization}\n\n${copy.disclaimer}`;
  const escape=(value:string)=>value.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
  // Farben = App-Tokens (warme Tinte, Steinlinien, Royal Cobalt); Aufbau und Texte unverändert.
  const c=PDF_COLORS,font="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const html=`<!doctype html><html lang="de"><body style="margin:0;background:${c.paper};color:${c.ink};font-family:${font}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:32px 16px"><table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:640px;margin:auto;background:#fff;border:1px solid ${c.hairline};border-radius:12px;border-collapse:separate;overflow:hidden"><tr><td style="padding:28px 32px;border-bottom:1px solid ${c.hairline}">${branding.logoPng?'<img src="cid:receipt-logo" alt="" style="display:block;max-width:160px;max-height:70px;margin-bottom:20px"/>':""}<strong style="font-size:16px;font-weight:700;letter-spacing:-0.01em;color:${c.ink}">${escape(branding.organization)}</strong></td></tr><tr><td style="padding:32px;line-height:1.6;font-size:15px;color:${c.ink}"><p style="margin:0 0 8px;color:${c.muted};font-size:12px;font-weight:500;letter-spacing:0.04em">EMPFANGSBESTÄTIGUNG</p><h1 style="margin:0 0 24px;font-size:23px;font-weight:700;letter-spacing:-0.02em;line-height:1.3;color:${c.ink}">${escape(copy.headline)}</h1><p>${escape(copy.greeting)}</p><p>${escape(copy.introduction)}</p><p style="padding:12px 16px;background:${c.paper};border:1px solid ${c.hairline};border-radius:8px"><strong>${escape(p.title)}</strong>${p.number?`<br/>Vorgangsnummer: ${escape(p.number)}`:""}</p><p style="color:${c.secondary}">${escape(copy.statusText)}</p><p><a href="${escape(statusLink)}" style="display:inline-block;padding:10px 18px;background:${c.brand};color:#fff;font-weight:600;text-decoration:none;border-radius:8px">Bearbeitungsstand ansehen</a></p><p style="color:${c.secondary}">${escape(copy.attachmentText)} ${escape(copy.privacyText)}</p><p>${escape(copy.closing)}<br/><strong style="font-weight:600">${escape(branding.organization)}</strong></p><p style="margin-top:28px;padding-top:16px;border-top:1px solid ${c.hairline};color:${c.muted};font-size:12px">${escape(copy.disclaimer)}</p></td></tr></table></td></tr></table></body></html>`;
  const attachments:{filename:string;content:Buffer;contentType:string;cid?:string;contentDisposition?:"inline"}[]=[{filename:"eingangsbestaetigung.pdf",content:Buffer.from(pdf),contentType:"application/pdf"}];
  if(branding.logoPng)attachments.push({filename:"logo.png",content:Buffer.from(branding.logoPng,"base64"),contentType:"image/png",cid:"receipt-logo",contentDisposition:"inline"});
  return {subject,text,html,attachments};
}

/** Claim briefly, send without DB locks, then finalize. Stable Message-ID across retries. */
export async function processEmailQueue(limit = 10): Promise<number> {
  const [config] = await db.select().from(smtpSettings).where(eq(smtpSettings.id, 1));
  if (!config?.enabled) return 0;
  const initialFingerprint = smtpConfigFingerprint(config);
  await db.update(emailOutbox).set({ state: "pending", lockedAt: null }).where(and(eq(emailOutbox.state, "sending"), lte(emailOutbox.lockedAt, new Date(Date.now() - 10 * 60_000))));
  let sent = 0;
  const checked = await checkedMailTransport(config);
  if ("error" in checked) {
    // Aufträge bleiben unverändert in der Warteschlange; der nächste Lauf prüft erneut.
    console.error("[email] SMTP-Ziel abgelehnt:", checked.error);
    return 0;
  }
  const transport = checked.transport;
  try {
    for (let i = 0; i < Math.min(limit, 50); i++) {
      const job = await db.transaction(async tx => {
        const [currentConfig] = await tx.select().from(smtpSettings).where(eq(smtpSettings.id, 1));
        if (!currentConfig?.enabled || smtpConfigFingerprint(currentConfig) !== initialFingerprint) return null;
        for (;;) {
          const [next] = await tx.select().from(emailOutbox).where(and(eq(emailOutbox.state, "pending"), lte(emailOutbox.nextAttemptAt, new Date()))).orderBy(asc(emailOutbox.id)).limit(1).for("update", { skipLocked: true });
          if (!next) return null;
          const [stillActive] = await tx.select({ id: emailOutbox.id }).from(emailOutbox).where(and(eq(emailOutbox.id, next.id), outboxResourceActive)).limit(1);
          if (!stillActive) {
            await tx.delete(emailOutbox).where(eq(emailOutbox.id, next.id));
            continue;
          }
          await tx.update(emailOutbox).set({ state: "sending", lockedAt: new Date(), attempts: next.attempts + 1 }).where(eq(emailOutbox.id, next.id));
          return { ...next, attempts: next.attempts + 1 };
        }
      });
      if (!job) break;
      try {
        const recipient = emailAddressSchema.parse(job.recipient);
        const message = await renderEmail(job);
        const [liveConfig] = await db.select().from(smtpSettings).where(eq(smtpSettings.id, 1));
        if (!liveConfig?.enabled || smtpConfigFingerprint(liveConfig) !== initialFingerprint) {
          await db.update(emailOutbox).set({ state: "pending", lockedAt: null, attempts: Math.max(0, job.attempts - 1) }).where(and(eq(emailOutbox.id, job.id), eq(emailOutbox.state, "sending")));
          break;
        }
        const [resourceStillActive] = await db.select({ id: emailOutbox.id }).from(emailOutbox).where(and(eq(emailOutbox.id, job.id), outboxResourceActive)).limit(1);
        if (!resourceStillActive) {
          await db.delete(emailOutbox).where(eq(emailOutbox.id, job.id));
          continue;
        }
        const info = await transport.sendMail({ from: { name: config.fromName, address: config.fromEmail }, replyTo: config.replyTo || undefined, to: recipient, messageId: `<orlina-mail-${job.id}@${new URL(env.APP_BASE_URL).hostname}>`, ...message });
        if (!info.accepted?.length) throw Object.assign(new Error("Rejected"), { code: "ERECIPIENT" });
        await db.update(emailOutbox).set({ state: "sent", sentAt: new Date(), lockedAt: null, lastErrorCode: null, recipient: "", payload: { title: "" } }).where(eq(emailOutbox.id, job.id));
        sent++;
      } catch (error) {
        const rawCode = (error as { code?: unknown })?.code;
        const code = typeof rawCode === "string" && /^[A-Z0-9_]{1,40}$/.test(rawCode) ? rawCode : "EMAIL_FAILED";
        await db.update(emailOutbox).set({ state: job.attempts >= 5 ? "failed" : "pending", lockedAt: null, lastErrorCode: code, nextAttemptAt: new Date(Date.now() + Math.min(60, 2 ** job.attempts) * 60_000) }).where(eq(emailOutbox.id, job.id));
      }
    }
    return sent;
  } finally { transport.close(); }
}

/**
 * Unversendete Aufträge enthalten Status-Link und Kontaktdaten. Sie bleiben höchstens
 * {@link FAILED_EMAIL_RETENTION_DAYS} Tage erhalten (unabhängig davon, ob SMTP aktiv ist).
 */
export const FAILED_EMAIL_RETENTION_DAYS = 14;
const failedCutoff = (now: Date) => new Date(now.getTime() - FAILED_EMAIL_RETENTION_DAYS * 86400_000);

/** Läuft unabhängig davon, ob SMTP aktiv ist. */
export async function pruneEmailOutbox(now = new Date()): Promise<void> {
  await db.delete(emailOutbox).where(and(eq(emailOutbox.state, "sent"), lte(emailOutbox.sentAt, new Date(now.getTime() - 7 * 86400_000))));
  await db.delete(emailOutbox).where(and(inArray(emailOutbox.state, ["failed", "pending", "sending"]), lte(emailOutbox.createdAt, failedCutoff(now))));
  await db.delete(emailOutbox).where(and(eq(emailOutbox.state, "pending"), not(outboxResourceActive)));
}

/** Karte/Vorgang des Auftrags existiert noch und liegt nicht im Papierkorb. */
const outboxResourceActive = sql`(
  (${emailOutbox.kind} in ('application','feedback') and exists(select 1 from cards c join boards b on b.id=c.board_id where c.token=${emailOutbox.payload}->>'statusLink' and c.deleted_at is null and b.deleted_at is null and (b.inventory_board_id is null or exists(select 1 from inventory_boards ib where ib.id=b.inventory_board_id and ib.deleted_at is null))))
  or (${emailOutbox.kind}='inventory' and exists(select 1 from inventory_loans l join inventory_items i on i.id=l.item_id join inventory_boards ib on ib.id=i.board_id where l.token=${emailOutbox.payload}->>'statusLink' and ib.deleted_at is null))
  or (${emailOutbox.kind}='status' and exists(select 1 from cards c join boards b on b.id=c.board_id where c.id::text=${emailOutbox.payload}->>'cardId' and c.deleted_at is null and b.deleted_at is null and (b.inventory_board_id is null or exists(select 1 from inventory_boards ib where ib.id=b.inventory_board_id and ib.deleted_at is null))))
)`;

/** Admin-Retry: nur junge Fehlschläge, deren Karte bzw. Vorgang noch aktiv ist. */
export async function retryFailedEmails(now = new Date()): Promise<number> {
  const rows = await db.update(emailOutbox).set({ state: "pending", attempts: 0, nextAttemptAt: now, lastErrorCode: null })
    .where(and(eq(emailOutbox.state, "failed"), gt(emailOutbox.createdAt, failedCutoff(now)), outboxResourceActive)).returning({ id: emailOutbox.id });
  return rows.length;
}

/** Endgültig gelöschte Karten: zugehörige Bestätigungs- und Statusaufträge verwerfen. */
export async function discardOutboxForCards(tx: Tx, cardIds: number[]): Promise<void> {
  if (!cardIds.length) return;
  await tx.delete(emailOutbox).where(or(
    and(inArray(emailOutbox.kind, ["application", "feedback"]), inArray(sql`${emailOutbox.payload}->>'statusLink'`, tx.select({ token: cards.token }).from(cards).where(inArray(cards.id, cardIds)))),
    and(eq(emailOutbox.kind, "status"), inArray(sql`${emailOutbox.payload}->>'cardId'`, cardIds.map(String))),
  ));
}

/** Gelöschte Leihvorgänge: Bestätigungsaufträge mit ihrem Status-Link verwerfen. */
export async function discardOutboxForLoans(tx: Tx, loanIds: number[]): Promise<void> {
  if (!loanIds.length) return;
  await tx.delete(emailOutbox).where(and(eq(emailOutbox.kind, "inventory"), inArray(sql`${emailOutbox.payload}->>'statusLink'`, tx.select({ token: sql<string>`${inventoryLoans.token}` }).from(inventoryLoans).where(inArray(inventoryLoans.id, loanIds)))));
}

const globalMail = globalThis as unknown as { __emailWorkerStarted?: boolean; __emailWorkerRunning?: boolean };
export function startEmailWorker(): void {
  if (globalMail.__emailWorkerStarted) return;
  globalMail.__emailWorkerStarted = true;
  const tick = async () => {
    if (globalMail.__emailWorkerRunning) return;
    globalMail.__emailWorkerRunning = true;
    try { await pruneEmailOutbox(); await processEmailQueue(); } catch { console.error("[email] Versandwarteschlange derzeit nicht verfügbar."); }
    finally { globalMail.__emailWorkerRunning = false; }
  };
  void tick();
  setInterval(() => void tick(), 15_000).unref();
}
