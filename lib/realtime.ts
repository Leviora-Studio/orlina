// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Client } from "pg";
import { EventEmitter } from "node:events";
import { pool } from "@/lib/db";
import { env } from "@/lib/env";
import {
  ensureRealtimeTriggers as installAllRealtimeTriggers,
  installCardChangeTrigger,
  installInventoryChangeTrigger,
  type TriggerQueryClient,
} from "@/lib/realtime-triggers";

/**
 * Bewusst OHNE öffentlichen Status-Token: Der Emitter ist interner und öffentlicher Streams gemeinsam.
 * `publicCard` = true nur, wenn sich ein öffentlich sichtbares Feld, der bestätigte öffentliche Status
 * oder ein sichtbarer öffentlicher Anhang geändert hat — interne Notizen, unbestätigte Sperrspalten-
 * Züge, Entwurfsentscheidungen vor der Sperre, Positionsänderungen und `amendment_seen_at` melden false.
 */
export type CardChange = { boardId: number | null; cardId: number | null; publicCard?: boolean };

/**
 * Installiert (idempotent) Postgres-Trigger auf `cards` und `attachments`, die bei
 * Änderungen ein NOTIFY auf dem Kanal `card_change` auslösen — mit board_id, Karten-ID
 * und `publicCard`-Flag im Payload (nie dem Status-Token). Wird beim Start nach den
 * Migrationen aufgerufen.
 */
export async function ensureCardChangeTrigger(client: TriggerQueryClient = pool): Promise<void> {
  await installCardChangeTrigger(client);
}

export async function ensureRealtimeTriggers(client: TriggerQueryClient = pool): Promise<void> {
  await installAllRealtimeTriggers(client);
}

// --- LISTEN-Singleton (eine dedizierte Verbindung je App-Instanz) ----------
// Eine eigene pg-Verbindung (nicht aus dem Pool, da dauerhaft im LISTEN-Modus).
// Notifications werden über einen In-Process-EventEmitter an alle offenen
// SSE-Streams verteilt. Über globalThis abgesichert gegen Dev-HMR-Duplikate.
const g = globalThis as unknown as {
  __cardEmitter?: EventEmitter;
  __cardListenerStarted?: boolean;
};

const emitter: EventEmitter = (g.__cardEmitter ??= new EventEmitter());
emitter.setMaxListeners(0); // unbegrenzt viele SSE-Clients

function startListener(): void {
  if (g.__cardListenerStarted) return;
  g.__cardListenerStarted = true;

  const connect = (): void => {
    const client = new Client({ connectionString: env.DATABASE_URL });
    let downed = false;
    const down = () => {
      if (downed) return;
      downed = true;
      try {
        client.removeAllListeners();
        void client.end().catch(() => {});
      } catch {
        /* ignore */
      }
      setTimeout(connect, 2000); // Reconnect mit Backoff
    };

    client.on("notification", (msg) => {
      if (msg.channel !== "card_change" || !msg.payload) return;
      try {
        emitter.emit("change", JSON.parse(msg.payload) as CardChange);
      } catch {
        /* ignore */
      }
    });
    client.on("error", down);
    client.on("end", down);

    client
      .connect()
      .then(() => client.query("LISTEN card_change"))
      .catch(down);
  };

  connect();
}

/** Abonniert Karten-Änderungen; gibt eine Abmelde-Funktion zurück. */
export function subscribeCardChanges(cb: (c: CardChange) => void): () => void {
  startListener();
  emitter.on("change", cb);
  return () => {
    emitter.off("change", cb);
  };
}

// ===========================================================================
// Inventar-Realtime (analog zu den Karten) — Kanal `inventory_change`.
// Änderungen an Gegenständen, Vorgängen, Mängeln und Dateien lösen ein NOTIFY
// mit boardId (+ ggf. ID des Vorgangs, nie dessen Status-Token) aus.
// ===========================================================================

/**
 * `publicBoard` = die Änderung betrifft das öffentliche Inventarverzeichnis (Katalog oder
 * Verfügbarkeit/Rückgabefrist aktiver Ausleihen).
 * `publicLoan` = die Änderung betrifft die tokengebundene Statusseite einer Leihanfrage.
 * Interne Mängel, Belege, interne Notizen, private Leihanfragen und interne Gegenstandsfelder
 * melden `false`, damit öffentliche Streams keinen Zeitpunkt interner Bearbeitung verraten.
 */
export type InventoryChange = {
  boardId: number | null;
  loanId: number | null;
  publicBoard?: boolean;
  publicLoan?: boolean;
};

/**
 * Installiert (idempotent) Trigger auf allen Inventar-Tabellen, die bei jeder
 * Änderung ein NOTIFY auf `inventory_change` auslösen. boardId/loanId werden je
 * Tabelle aufgelöst (Vorgänge/Mängel/Dateien hängen über item_id am Board).
 */
export async function ensureInventoryChangeTrigger(client: TriggerQueryClient = pool): Promise<void> {
  await installInventoryChangeTrigger(client);
}

const gi = globalThis as unknown as {
  __invEmitter?: EventEmitter;
  __invListenerStarted?: boolean;
};
const invEmitter: EventEmitter = (gi.__invEmitter ??= new EventEmitter());
invEmitter.setMaxListeners(0);

function startInventoryListener(): void {
  if (gi.__invListenerStarted) return;
  gi.__invListenerStarted = true;

  const connect = (): void => {
    const client = new Client({ connectionString: env.DATABASE_URL });
    let downed = false;
    const down = () => {
      if (downed) return;
      downed = true;
      try {
        client.removeAllListeners();
        void client.end().catch(() => {});
      } catch {
        /* ignore */
      }
      setTimeout(connect, 2000);
    };
    client.on("notification", (msg) => {
      if (msg.channel !== "inventory_change" || !msg.payload) return;
      try {
        invEmitter.emit("change", JSON.parse(msg.payload) as InventoryChange);
      } catch {
        /* ignore */
      }
    });
    client.on("error", down);
    client.on("end", down);
    client
      .connect()
      .then(() => client.query("LISTEN inventory_change"))
      .catch(down);
  };

  connect();
}

/** Abonniert Inventar-Änderungen; gibt eine Abmelde-Funktion zurück. */
export function subscribeInventoryChanges(
  cb: (c: InventoryChange) => void,
): () => void {
  startInventoryListener();
  invEmitter.on("change", cb);
  return () => {
    invEmitter.off("change", cb);
  };
}
