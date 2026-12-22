-- Bestandsboards (vor Migration 0101 angelegt, attachment_fields IS NULL) dürfen genau einmal
-- in ein Antragsboard umgewandelt werden, damit sie einem Haushaltsjahr zugeordnet, gesperrt
-- und archiviert werden können (lib/board-conversion.ts). Der Boardtyp bleibt sonst
-- unveränderlich: Die Ausnahme gilt nur innerhalb der Admin-Aktion (transaktionslokal
-- orlina.board_convert = Board-ID), nur von „normal“ zu „Antragsboard“, nie zurück, nie für
-- Leih-System-Boards oder Boards im Papierkorb und nie für die Anhangsbereiche.
CREATE OR REPLACE FUNCTION enforce_board_attachment_configuration() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE configured jsonb; parent_id integer;
BEGIN
 IF TG_TABLE_NAME='boards' THEN
  IF NEW.attachment_fields IS DISTINCT FROM OLD.attachment_fields THEN RAISE EXCEPTION 'Boardtyp und Anhangsbereiche werden beim Erstellen festgelegt.'; END IF;
  IF NEW.is_application_board IS DISTINCT FROM OLD.is_application_board AND NOT (
   coalesce(current_setting('orlina.board_convert', true), '') = OLD.id::text
   AND NEW.is_application_board AND OLD.attachment_fields IS NULL
   AND OLD.inventory_board_id IS NULL AND NEW.inventory_board_id IS NULL AND OLD.deleted_at IS NULL
  ) THEN RAISE EXCEPTION 'Boardtyp und Anhangsbereiche werden beim Erstellen festgelegt.'; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='DELETE' THEN parent_id:=OLD.board_id; ELSE parent_id:=NEW.board_id; END IF;
 SELECT attachment_fields INTO configured FROM boards WHERE id=parent_id;
 IF configured IS NOT NULL THEN
  IF TG_OP='UPDATE' AND OLD.field_key IN ('finance_request','annex_a','annex_b','student_card','receipts') AND (NEW.field_key IS DISTINCT FROM OLD.field_key OR NEW.board_id IS DISTINCT FROM OLD.board_id) THEN RAISE EXCEPTION 'Feste Anhangsbereiche können nicht umgewidmet werden.'; END IF;
  IF TG_OP='DELETE' THEN
   IF OLD.field_key IN ('finance_request','annex_a','annex_b','student_card','receipts') AND configured ? OLD.field_key THEN RAISE EXCEPTION 'Feste Anhangsbereiche können nicht entfernt werden.'; END IF;
   RETURN OLD;
  END IF;
  IF NEW.field_key IN ('finance_request','annex_a','annex_b','student_card','receipts') AND NEW.visible IS DISTINCT FROM (configured ? NEW.field_key) THEN RAISE EXCEPTION 'Anhangsbereiche werden beim Erstellen festgelegt.'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
