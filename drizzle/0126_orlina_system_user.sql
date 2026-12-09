-- Umbenennung in Orlina: Benutzername und Subject des Systemkontos (Migration 0120).
-- Das Konto bleibt inaktiv, ist nie anmeldbar und wird über is_system erkannt; nur die
-- Kennung ändert sich. Ist einer der neuen Werte schon vergeben, bleibt alles unverändert.
UPDATE "users" SET "username" = 'orlina-system', "sub" = 'orlina:system'
WHERE "is_system" AND "username" = 'gremio-system' AND "sub" = 'gremio:system'
  AND NOT EXISTS (
    SELECT 1 FROM "users" WHERE "username" = 'orlina-system' OR "sub" = 'orlina:system'
  );
