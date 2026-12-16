-- Das Systemkonto (Eigentümer der Haushaltsjahre) ist nie anmeldbar und nie Admin:
-- Es zählte sonst als „aktiver Admin“ für den Letzter-Admin-Schutz und tauchte in
-- Auswahllisten aktiver Personen auf.
UPDATE "users" SET "role" = 'user', "is_active" = false WHERE "is_system";
ALTER TABLE "users" ADD CONSTRAINT "users_system_inactive_check" CHECK (NOT "is_system" OR ("role" = 'user' AND NOT "is_active"));
