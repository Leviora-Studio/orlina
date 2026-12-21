-- Einnahmen im Kassenbuch: Ein Vorgang ist eine Ausgabe (bisher, Standard) oder eine
-- Einnahme. Einnahmen werden direkt verbindlich und mit Buchungstag gebucht (kein
-- Entwurf, keine Anweisung, keine Unterschriften). Bestehende Vorgänge bleiben Ausgaben.
ALTER TABLE "cashbook_entries" ADD COLUMN "kind" text NOT NULL DEFAULT 'expense';
--> statement-breakpoint
ALTER TABLE "cashbook_entries" ADD CONSTRAINT "cashbook_entries_kind_check" CHECK ("kind" IN ('expense','income'));
--> statement-breakpoint
ALTER TABLE "cashbook_entries" ADD CONSTRAINT "cashbook_entries_income_posted" CHECK (
  "kind" = 'expense' OR ("state" = 'posted' AND "booking_date" IS NOT NULL AND "office_done" = false AND "flagged_at" IS NULL)
);
--> statement-breakpoint
-- Anfangsbestand zum 01.01. (Übertrag aus dem Vorjahr): keine Buchung, sondern der
-- Startwert des Kontostands. Optional einem Einnahmetitel des Haushaltsplans zugeordnet.
ALTER TABLE "cashbooks" ADD COLUMN "opening_balance" bigint;
--> statement-breakpoint
ALTER TABLE "cashbooks" ADD COLUMN "opening_balance_title" text;
--> statement-breakpoint
ALTER TABLE "cashbooks" ADD CONSTRAINT "cashbooks_opening_balance_check" CHECK (
  ("opening_balance" IS NULL OR "opening_balance" BETWEEN -2000000000000 AND 2000000000000)
  AND ("opening_balance_title" IS NULL OR ("opening_balance" IS NOT NULL AND length("opening_balance_title") BETWEEN 1 AND 200))
);
--> statement-breakpoint
-- Eine Korrekturbuchung behält die Art ihrer Originalbuchung.
CREATE OR REPLACE FUNCTION cashbook_entry_kind_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE original_kind text;
BEGIN
 IF NEW.corrects_id IS NOT NULL THEN
  SELECT kind INTO original_kind FROM cashbook_entries WHERE id = NEW.corrects_id;
  IF original_kind IS DISTINCT FROM NEW.kind THEN RAISE EXCEPTION 'Eine Korrekturbuchung behält die Art der Originalbuchung.'; END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cashbook_entry_kind_guard BEFORE INSERT ON "cashbook_entries" FOR EACH ROW EXECUTE FUNCTION cashbook_entry_kind_guard();
