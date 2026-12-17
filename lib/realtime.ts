// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Client } from "pg";
import { EventEmitter } from "node:events";
import { pool } from "@/lib/db";
import { env } from "@/lib/env";

/** Bewusst OHNE öffentlichen Status-Token: Der Emitter ist interner und öffentlicher Streams gemeinsam. */
export type CardChange = { boardId: number | null; cardId: number | null };

/**
 * Installiert (idempotent) einen Postgres-Trigger, der bei JEDER Änderung an
 * `cards` (INSERT/UPDATE/DELETE) ein NOTIFY auf dem Kanal `card_change`
 * auslöst — mit board_id und Karten-ID im Payload (nie dem Status-Token). Da alle Karten-Änderungen
 * `updated_at` bumpen (auch Anhänge & öffentliches Einreichen), deckt das den
 * gesamten Live-Update-Bedarf ab. Wird beim Start nach den Migrationen
 * aufgerufen.
 */
export async function ensureCardChangeTrigger(): Promise<void> {
  await pool.query(`
    CREATE OR REPLACE FUNCTION notify_card_change() RETURNS trigger AS $fn$
    DECLARE rec record;
    BEGIN
      IF (TG_OP = 'DELETE') THEN rec := OLD; ELSE rec := NEW; END IF;
      PERFORM pg_notify(
        'card_change',
        json_build_object('boardId', rec.board_id, 'cardId', rec.id)::text
      );
      RETURN rec;
    END;
    $fn$ LANGUAGE plpgsql;
  `);
  await pool.query(`DROP TRIGGER IF EXISTS cards_notify_change ON cards;`);
  await pool.query(`
    CREATE TRIGGER cards_notify_change
    AFTER INSERT OR UPDATE OR DELETE ON cards
    FOR EACH ROW EXECUTE FUNCTION notify_card_change();
  `);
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
export async function ensureInventoryChangeTrigger(): Promise<void> {
  await pool.query(`
    CREATE OR REPLACE FUNCTION notify_inventory_change() RETURNS trigger AS $fn$
    DECLARE rec record; v_board int; v_loan int; v_loan_status text;
      v_public_board boolean := false;
      v_public_loan boolean := false;
      internal_item text[] := ARRAY['number','location_id','loan_status_id','price','purchase_date','vendor','serial_number','condition_note','notes','updated_at','creator_user_id'];
      internal_loan text[] := ARRAY['notes','created_by','borrower_email'];
    BEGIN
      IF (TG_OP = 'DELETE') THEN rec := OLD; ELSE rec := NEW; END IF;
      v_board := NULL; v_loan := NULL; v_loan_status := NULL;
      IF TG_TABLE_NAME = 'inventory_defects' THEN
        v_public_board := false;
        v_public_loan := false;
      ELSIF TG_TABLE_NAME = 'inventory_attachments' THEN
        v_public_board := false;
        v_public_loan := rec.kind = 'loan_contract';
      ELSIF TG_TABLE_NAME = 'inventory_items' THEN
        v_public_loan := false;
        IF TG_OP = 'UPDATE' THEN
          v_public_board := (OLD.lendable AND OLD.condition = 'active' OR NEW.lendable AND NEW.condition = 'active')
            AND (to_jsonb(OLD) - internal_item) IS DISTINCT FROM (to_jsonb(NEW) - internal_item);
        ELSE
          v_public_board := rec.lendable AND rec.condition = 'active';
        END IF;
      ELSIF TG_TABLE_NAME = 'inventory_loans' THEN
        IF TG_OP = 'UPDATE' THEN
          v_public_loan := (to_jsonb(OLD) - internal_loan) IS DISTINCT FROM (to_jsonb(NEW) - internal_loan);
          v_public_board := (OLD.status = 'active' OR NEW.status = 'active')
            AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.start_date IS DISTINCT FROM NEW.start_date OR OLD.end_date IS DISTINCT FROM NEW.end_date);
        ELSE
          v_public_loan := true;
          v_public_board := rec.status = 'active';
        END IF;
      ELSIF TG_TABLE_NAME = 'inventory_loan_items' THEN
        SELECT status INTO v_loan_status FROM inventory_loans WHERE id = rec.loan_id;
        v_public_loan := true;
        v_public_board := v_loan_status = 'active';
      END IF;
      IF TG_TABLE_NAME = 'inventory_items' THEN
        v_board := rec.board_id;
      ELSIF TG_TABLE_NAME = 'inventory_loans' THEN
        SELECT board_id INTO v_board FROM inventory_items WHERE id = rec.item_id;
        v_loan := rec.id;
      ELSIF TG_TABLE_NAME IN ('inventory_attachments', 'inventory_loan_items') THEN
        -- rec.loan_id nur hier referenzieren: nur diese Tabellen haben die Spalte.
        SELECT board_id INTO v_board FROM inventory_items WHERE id = rec.item_id;
        v_loan := rec.loan_id;
      ELSE
        -- inventory_defects u. a.: nur item_id vorhanden, KEIN loan_id.
        SELECT board_id INTO v_board FROM inventory_items WHERE id = rec.item_id;
      END IF;
      PERFORM pg_notify(
        'inventory_change',
        json_build_object(
          'boardId', v_board,
          'loanId', v_loan,
          'publicBoard', coalesce(v_public_board, false),
          'publicLoan', coalesce(v_public_loan, false)
        )::text
      );
      RETURN rec;
    END;
    $fn$ LANGUAGE plpgsql;
  `);
  for (const t of [
    "inventory_items",
    "inventory_loans",
    "inventory_loan_items",
    "inventory_defects",
    "inventory_attachments",
  ]) {
    await pool.query(`DROP TRIGGER IF EXISTS ${t}_notify_change ON ${t};`);
    await pool.query(`
      CREATE TRIGGER ${t}_notify_change
      AFTER INSERT OR UPDATE OR DELETE ON ${t}
      FOR EACH ROW EXECUTE FUNCTION notify_inventory_change();
    `);
  }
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
