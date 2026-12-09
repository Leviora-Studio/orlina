-- Umbenennung der App in Orlina: Standard-Absendername der System-E-Mails. Ersetzt wird
-- nur der bisherige Standardwert 'Gremio'; selbst gewählte Absendernamen bleiben unverändert.
ALTER TABLE "smtp_settings" ALTER COLUMN "from_name" SET DEFAULT 'Orlina';--> statement-breakpoint
UPDATE "smtp_settings" SET "from_name" = 'Orlina' WHERE "from_name" = 'Gremio';
