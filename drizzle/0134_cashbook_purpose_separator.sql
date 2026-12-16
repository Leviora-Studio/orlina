-- Verwendungszweck der Anweisungsanordnung: Schrägstrich vor dem Haushaltstitel.
-- Nur offene, aktive Kassenbücher mit unveränderter bisheriger Standardvorlage;
-- angepasste Vorlagen, gesperrte und gelöschte Kassenbücher bleiben unverändert.
-- Bereits erzeugte Formulare und Buchungen werden nicht verändert.
UPDATE "cashbooks"
SET "config" = jsonb_set("config", '{purposeTemplate}', to_jsonb('{{purpose}} {{number}} / HT{{budgetTitle}}'::text))
WHERE "config"->>'purposeTemplate' = '{{purpose}} {{number}} HT{{budgetTitle}}'
  AND "closed_at" IS NULL
  AND "deleted_at" IS NULL;
