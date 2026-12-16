-- Bearbeitungshilfen können statt einer Datei auch ein Link sein (z. B. ein
-- interner Nextcloud-Dateilink). Links haben keine Datei, Dateien keinen Link.
ALTER TABLE "cashbook_working_files" ADD COLUMN "url" text;
ALTER TABLE "cashbook_working_files" ALTER COLUMN "path" DROP NOT NULL;
ALTER TABLE "cashbook_working_files" ALTER COLUMN "mime" DROP NOT NULL;
ALTER TABLE "cashbook_working_files" ALTER COLUMN "size" DROP NOT NULL;
ALTER TABLE "cashbook_working_files" ALTER COLUMN "sha256" DROP NOT NULL;
ALTER TABLE "cashbook_working_files" ADD CONSTRAINT "cashbook_working_files_file_or_link" CHECK (
  ("url" IS NULL AND "path" IS NOT NULL AND "mime" IS NOT NULL AND "size" IS NOT NULL AND "sha256" IS NOT NULL)
  OR ("url" IS NOT NULL AND "path" IS NULL AND "mime" IS NULL AND "size" IS NULL AND "sha256" IS NULL
      AND "url" ~* '^https?://' AND length("url") <= 2000)
);
