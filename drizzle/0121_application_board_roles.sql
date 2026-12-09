-- Antragsportal, Phase 1 (docs/ANTRAGSPORTAL_PLAN.md): Pflichtspalten auf Antragsboards.
-- Neue Rolle „Zurückgezogen“, Spalten-Flag „Änderungseinreichung möglich“ und Rollen an
-- Vorlagenspalten. Bestehende Boards erhalten keine automatische Zuordnung.
ALTER TABLE boards ADD COLUMN withdrawn_status_id integer REFERENCES board_statuses(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE board_statuses ADD COLUMN allows_amendment boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE board_template_statuses
  ADD COLUMN is_lock_column boolean NOT NULL DEFAULT false,
  ADD COLUMN is_receipt_trigger boolean NOT NULL DEFAULT false,
  ADD COLUMN allows_amendment boolean NOT NULL DEFAULT false,
  ADD COLUMN role text CHECK (role IN ('rejected', 'withdrawn', 'expired', 'completed', 'receipt_target', 'resubmit'));
--> statement-breakpoint
-- Karten mit verbindlichen Buchungen dürfen auch nicht nach „Zurückgezogen“.
CREATE OR REPLACE FUNCTION enforce_booked_card_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status_id IS DISTINCT FROM OLD.status_id
     AND EXISTS (SELECT 1 FROM boards b WHERE b.id = NEW.board_id AND NEW.status_id IN (b.expired_status_id, b.rejected_status_id, b.withdrawn_status_id))
     AND EXISTS (SELECT 1 FROM cashbook_entries e JOIN cashbooks k ON k.id = e.cashbook_id WHERE e.state = 'posted' AND k.deleted_at IS NULL AND e.data->>'cardId' = NEW.id::text) THEN
    RAISE EXCEPTION 'Karten mit Buchungen im Kassenbuch können nicht nach „Verfallen“, „Abgelehnt“ oder „Zurückgezogen“ verschoben werden.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Eine Spalte mit Pflichtrolle lässt sich erst löschen, wenn die Rolle neu vergeben ist.
-- Das Löschen ganzer Boards (kaskadierend, Papierkorb) bleibt möglich.
CREATE FUNCTION protect_application_role_status() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE b boards;
BEGIN
  IF trash_purge_allows(TG_TABLE_NAME, to_jsonb(OLD)) THEN RETURN OLD; END IF;
  SELECT * INTO b FROM boards WHERE id = OLD.board_id;
  IF NOT FOUND OR NOT b.is_application_board THEN RETURN OLD; END IF;
  IF OLD.id IN (b.completed_status_id, b.expired_status_id, b.rejected_status_id, b.withdrawn_status_id)
     OR (OLD.id = b.receipt_to_status_id AND (b.attachment_fields IS NULL OR b.attachment_fields ? 'receipts'))
     OR (OLD.is_lock_column AND NOT EXISTS (SELECT 1 FROM board_statuses s WHERE s.board_id = OLD.board_id AND s.id <> OLD.id AND s.is_lock_column))
     OR (OLD.is_receipt_trigger AND (b.attachment_fields IS NULL OR b.attachment_fields ? 'receipts') AND NOT EXISTS (SELECT 1 FROM board_statuses s WHERE s.board_id = OLD.board_id AND s.id <> OLD.id AND s.is_receipt_trigger)) THEN
    RAISE EXCEPTION 'Diese Spalte hat eine Pflichtrolle. Bitte die Rolle zuerst einer anderen Spalte zuordnen.' USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
CREATE TRIGGER application_role_status BEFORE DELETE ON board_statuses FOR EACH ROW EXECUTE FUNCTION protect_application_role_status();
