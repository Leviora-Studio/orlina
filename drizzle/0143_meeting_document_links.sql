-- Sitzungsunterlagen können statt einer Datei auch ein Link sein (z. B. ein
-- interner Nextcloud-Dateilink). Links haben keine Datei, Dateien keinen Link.
ALTER TABLE "meeting_documents" ADD COLUMN "url" text;
ALTER TABLE "meeting_documents" ALTER COLUMN "path" DROP NOT NULL;
ALTER TABLE "meeting_documents" ALTER COLUMN "mime" DROP NOT NULL;
ALTER TABLE "meeting_documents" ALTER COLUMN "size" DROP NOT NULL;
ALTER TABLE "meeting_documents" ADD CONSTRAINT "meeting_documents_file_or_link" CHECK (
  ("url" IS NULL AND "path" IS NOT NULL AND "mime" IS NOT NULL AND "size" IS NOT NULL)
  OR ("url" IS NOT NULL AND "path" IS NULL AND "mime" IS NULL AND "size" IS NULL
      AND "url" ~* '^https?://' AND length("url") <= 2000)
);
