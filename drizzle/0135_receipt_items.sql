-- Quittungen je Antragsgegenstand: Beim Hochladen einer Quittung wählen Antragstellende
-- die betroffenen Positionen (Vorsortierung). Intern bleibt die Zuordnung änderbar, auch
-- auf gesperrten Karten (eigene Tabelle, keine Kartensperre). card_id dient den
-- Haushaltsjahr-Sperren; Quittung, Position und Karte gehören zusammen.
CREATE TABLE "attachment_items" (
  "attachment_id" integer NOT NULL REFERENCES "attachments"("id") ON DELETE CASCADE,
  "item_id" integer NOT NULL REFERENCES "application_items"("id") ON DELETE CASCADE,
  "card_id" integer NOT NULL REFERENCES "cards"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("attachment_id", "item_id")
);
CREATE INDEX "attachment_items_card" ON "attachment_items" ("card_id");
CREATE INDEX "attachment_items_item" ON "attachment_items" ("item_id");

CREATE FUNCTION enforce_attachment_item_card() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM attachments WHERE id = NEW.attachment_id AND card_id = NEW.card_id)
     OR NOT EXISTS (SELECT 1 FROM application_items WHERE id = NEW.item_id AND card_id = NEW.card_id) THEN
    RAISE EXCEPTION 'Quittung und Antragsgegenstand müssen zur selben Karte gehören.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER attachment_item_card BEFORE INSERT OR UPDATE ON "attachment_items" FOR EACH ROW EXECUTE FUNCTION enforce_attachment_item_card();
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON "attachment_items" FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');

CREATE TRIGGER app_change_insert AFTER INSERT ON "attachment_items" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_update AFTER UPDATE ON "attachment_items" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_delete AFTER DELETE ON "attachment_items" REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
