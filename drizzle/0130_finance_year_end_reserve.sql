-- Restbetrag zum Jahresende: optionaler Betrag (Cent) je Ausgaben-Haushaltstitel,
-- der am Jahresende übrig bleiben soll. Nur Haushaltstitel (parent_id IS NULL) der
-- Art „expense“ dürfen ihn tragen, davon-Positionen und Einnahmen nie. Gilt für den
-- Haushaltsplan einer Finanzübersicht und für Finanz-Vorlagen (wird beim Anlegen
-- kopiert). Bestehende Positionen bleiben unverändert (NULL = kein Restbetrag).
-- Die vorhandenen Trigger (Papierkorb, Sperre, Live-Aktualisierung) greifen
-- unverändert auch für die neue Spalte.
ALTER TABLE "finance_plan_items" ADD COLUMN "year_end_reserve" integer;
--> statement-breakpoint
ALTER TABLE "finance_plan_items" ADD CONSTRAINT "finance_plan_items_year_end_reserve_check" CHECK (
  "year_end_reserve" IS NULL OR (
    "parent_id" IS NULL AND "kind" = 'expense'
    AND "year_end_reserve" >= 0 AND "year_end_reserve" <= 2000000000
  )
);
--> statement-breakpoint
ALTER TABLE "finance_template_items" ADD COLUMN "year_end_reserve" integer;
--> statement-breakpoint
ALTER TABLE "finance_template_items" ADD CONSTRAINT "finance_template_items_year_end_reserve_check" CHECK (
  "year_end_reserve" IS NULL OR (
    "parent_id" IS NULL AND "kind" = 'expense'
    AND "year_end_reserve" >= 0 AND "year_end_reserve" <= 2000000000
  )
);
