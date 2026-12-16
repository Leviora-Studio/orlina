-- Bearbeitungshilfen an Kassenbuchvorgängen: frei hochgeladene Arbeitsdateien
-- (z. B. eine Berechnung als Excel) zur internen Nachvollziehbarkeit. Bewusst
-- getrennt von cashbook_entries.files: keine offiziellen Unterlagen, nicht Teil
-- von Unveränderlichkeit, Prüfsummenprüfung, ZIP, Reports, Belegen oder Nextcloud.
CREATE TABLE "cashbook_working_files" (
  "id" serial PRIMARY KEY,
  "entry_id" integer NOT NULL REFERENCES "cashbook_entries"("id") ON DELETE CASCADE,
  "filename" text NOT NULL CHECK (length("filename") BETWEEN 1 AND 255),
  "path" text NOT NULL,
  "mime" text NOT NULL,
  "size" integer NOT NULL CHECK ("size" >= 0),
  "sha256" text NOT NULL,
  "uploaded_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "uploaded_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "cashbook_working_files_entry" ON "cashbook_working_files" ("entry_id", "id");

CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON "cashbook_working_files" FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('entry', 'entry_id');

CREATE TRIGGER app_change_insert AFTER INSERT ON "cashbook_working_files" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_update AFTER UPDATE ON "cashbook_working_files" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_delete AFTER DELETE ON "cashbook_working_files" REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
