-- E-Rechnungen: Eine Quittung/Rechnung bleibt EINE Anhangszeile. `path` zeigt immer auf das
-- lesbare PDF. Bei einer XML-Rechnung liegt das unveränderte Original zusätzlich unter
-- `original_path`; `invoice` hält die ausgelesenen Eckdaten (auch bei ZUGFeRD-PDFs).
-- Vorhandene Anhänge bleiben unverändert.
ALTER TABLE attachments
  ADD COLUMN invoice jsonb,
  ADD COLUMN invoice_key text,
  ADD COLUMN original_path text,
  ADD COLUMN original_size integer,
  ADD COLUMN original_sha256 text,
  ADD CONSTRAINT attachments_original_complete CHECK (num_nonnulls(original_path, original_size, original_sha256) IN (0, 3)),
  ADD CONSTRAINT attachments_original_invoice CHECK (original_path IS NULL OR invoice IS NOT NULL);
--> statement-breakpoint
CREATE INDEX attachments_invoice_key_idx ON attachments (invoice_key) WHERE invoice_key IS NOT NULL;
