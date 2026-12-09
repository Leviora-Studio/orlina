-- Antragsportal (docs/ANTRAGSPORTAL_PLAN.md, Phasen 2–9): Entwürfe, Antragsfassungen mit
-- Positionen, gesiegeltes Antrags-PDF, Antragsbescheid, Rückzug und Siegelzertifikate.
-- Bestand bleibt unverändert; alle neuen Spalten sind optional bzw. haben Standardwerte.

-- Formulareinstellungen des Antragsportals (Singleton).
CREATE TABLE application_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  declaration_text text NOT NULL,
  declaration_version integer NOT NULL DEFAULT 1,
  privacy_url text,
  revision integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
INSERT INTO application_settings (id, declaration_text) VALUES (1, E'**Verbindliche Einreichung**\n\nIch versichere, dass alle Angaben in diesem Antrag vollständig und wahrheitsgemäß sind.\n\nMir ist bewusst, dass die beantragten Mittel aus den Beiträgen aller Studierenden stammen. Ich verwende sie ausschließlich für das hier beschriebene Vorhaben und gehe sparsam damit um.\n\nIch reiche alle Quittungen und Rechnungen vollständig über meinen Status-Link ein. Nicht oder nicht zweckgemäß verwendete Mittel zahle ich zurück. Ändert sich mein Vorhaben wesentlich, teile ich das dem StuRa mit, bevor ich Geld ausgebe.\n\n[Anlage B] Ich bestätige, dass das angegebene Konto mir gehört oder ich zur Angabe dieses Kontos berechtigt bin.\n\nMit dem Absenden reiche ich diesen Antrag verbindlich ein. Dies gilt als meine Unterschrift.');
--> statement-breakpoint
-- Grenze für Vergleichsangebote je Standort (nur Modul „finance“), Standard 30,00 €.
ALTER TABLE locations ADD COLUMN offer_threshold_cents integer NOT NULL DEFAULT 3000 CHECK (offer_threshold_cents >= 0 AND offer_threshold_cents <= 100000000);
--> statement-breakpoint
-- Siegelzertifikate der Instanz. Genau eines ist aktiv; frühere bleiben zur Prüfung erhalten.
CREATE TABLE seal_certificates (
  id serial PRIMARY KEY,
  cert_pem text NOT NULL,
  p12_enc text NOT NULL,
  pass_enc text NOT NULL,
  subject text NOT NULL,
  fingerprint_sha256 text NOT NULL UNIQUE,
  not_before timestamptz NOT NULL,
  not_after timestamptz NOT NULL,
  source text NOT NULL CHECK (source IN ('generated', 'uploaded')),
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz,
  compromised_at timestamptz
);
--> statement-breakpoint
CREATE UNIQUE INDEX seal_certificates_single_active ON seal_certificates ((true)) WHERE retired_at IS NULL;
--> statement-breakpoint
CREATE FUNCTION protect_seal_certificate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Siegelzertifikate werden zur Prüfung dauerhaft aufbewahrt.' USING ERRCODE = '23514'; END IF;
  IF (to_jsonb(NEW) - ARRAY['retired_at', 'compromised_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['retired_at', 'compromised_at'])
     OR (OLD.retired_at IS NOT NULL AND NEW.retired_at IS DISTINCT FROM OLD.retired_at)
     OR (OLD.compromised_at IS NOT NULL AND NEW.compromised_at IS DISTINCT FROM OLD.compromised_at) THEN
    RAISE EXCEPTION 'Ein Siegelzertifikat ist unveränderlich.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER seal_certificate_immutable BEFORE UPDATE OR DELETE ON seal_certificates FOR EACH ROW EXECUTE FUNCTION protect_seal_certificate();
--> statement-breakpoint
-- Karten: Veranstaltungsdatum, Rückzug, Bescheid, Kennzeichnung neuer Fassungen.
ALTER TABLE cards
  ADD COLUMN event_date date,
  ADD COLUMN withdrawn_at timestamptz,
  ADD COLUMN withdrawal_reason text,
  ADD COLUMN withdrawal_source text CHECK (withdrawal_source IN ('applicant', 'replacement')),
  ADD COLUMN application_decision text CHECK (application_decision IN ('approved', 'rejected')),
  ADD COLUMN decided_at timestamptz,
  ADD COLUMN decided_by integer REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN decision_data_hash text,
  ADD COLUMN amended_at timestamptz,
  ADD COLUMN amendment_seen_at timestamptz;
--> statement-breakpoint
-- Frühere Antragsfassungen gibt es beliebig oft je Karte, alle übrigen Slots höchstens einmal.
DROP INDEX attachments_slot_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX attachments_slot_uq ON attachments (card_id, kind) WHERE kind NOT IN ('other', 'previous_version');
--> statement-breakpoint
-- Entwürfe des Antragsassistenten (öffentlich, nur über den Entwurfslink erreichbar).
CREATE TABLE application_drafts (
  id serial PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  mode text NOT NULL DEFAULT 'new' CHECK (mode IN ('new', 'amendment', 'replacement')),
  source_card_id integer REFERENCES cards(id) ON DELETE CASCADE,
  location_id integer REFERENCES locations(id) ON DELETE SET NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  revision integer NOT NULL DEFAULT 0,
  student_card_path text,
  student_card_name text,
  student_card_mime text,
  student_card_size integer,
  student_card_sha256 text,
  client_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CHECK ((mode = 'new') = (source_card_id IS NULL))
);
--> statement-breakpoint
CREATE INDEX application_drafts_expires ON application_drafts (expires_at);
--> statement-breakpoint
CREATE INDEX application_drafts_client_day ON application_drafts (client_hash, created_at);
--> statement-breakpoint
-- Eingereichte Antragsfassungen: unveränderlicher Schnappschuss je Fassung.
CREATE TABLE application_versions (
  id serial PRIMARY KEY,
  card_id integer NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version >= 1),
  payload jsonb NOT NULL,
  declaration_text text NOT NULL,
  declaration_version integer NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  superseded_at timestamptz,
  client_hash text NOT NULL,
  data_hash text NOT NULL,
  pdf_attachment_id integer,
  pdf_sha256 text,
  pdf_length integer,
  pdf_state text NOT NULL DEFAULT 'pending' CHECK (pdf_state IN ('pending', 'ready', 'failed')),
  seal_certificate_id integer REFERENCES seal_certificates(id) ON DELETE SET NULL,
  UNIQUE (card_id, version)
);
--> statement-breakpoint
CREATE UNIQUE INDEX application_versions_current ON application_versions (card_id) WHERE superseded_at IS NULL;
--> statement-breakpoint
CREATE INDEX application_versions_pdf_sha ON application_versions (pdf_sha256);
--> statement-breakpoint
CREATE INDEX application_versions_pdf_attachment ON application_versions (pdf_attachment_id);
--> statement-breakpoint
CREATE TABLE application_items (
  id serial PRIMARY KEY,
  card_id integer NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  version_id integer NOT NULL REFERENCES application_versions(id) ON DELETE CASCADE,
  position integer NOT NULL,
  annex text NOT NULL CHECK (annex IN ('A', 'B')),
  label text NOT NULL,
  product_name text,
  requested_cents integer NOT NULL CHECK (requested_cents > 0),
  product_url text,
  offers jsonb NOT NULL DEFAULT '[]'::jsonb,
  offer_reason text,
  approved_cents integer CHECK (approved_cents >= 0),
  UNIQUE (version_id, position)
);
--> statement-breakpoint
CREATE INDEX application_items_card ON application_items (card_id);
--> statement-breakpoint
-- Dauerhafte Warteschlange für Rendern und Siegeln der Antrags-PDFs.
CREATE TABLE application_pdf_jobs (
  version_id integer PRIMARY KEY REFERENCES application_versions(id) ON DELETE CASCADE,
  card_id integer NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  attempts integer NOT NULL DEFAULT 0,
  last_attempt_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- „Zurückziehen und neu stellen“: Verknüpfung alter und neuer Anträge.
CREATE TABLE application_replacements (
  old_card_id integer NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  new_card_id integer NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (old_card_id, new_card_id)
);
--> statement-breakpoint
-- Prüfsummen des Antragsbescheids nach Erzeugen, Signatur und Sperre (Prüffunktion).
CREATE TABLE decision_hashes (
  id serial PRIMARY KEY,
  card_id integer NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  attachment_id integer NOT NULL,
  sha256 text NOT NULL,
  length integer NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX decision_hashes_sha ON decision_hashes (sha256);
--> statement-breakpoint
-- Unveränderlichkeit der Antragsfassungen. Erlaubt sind nur die PDF-Verarbeitung,
-- einmalig das Ersetzen durch eine neue Fassung und die genehmigten Beträge.
CREATE FUNCTION protect_application_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF trash_purge_allows(TG_TABLE_NAME, to_jsonb(OLD)) OR NOT EXISTS (SELECT 1 FROM cards WHERE id = OLD.card_id) THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Eingereichte Anträge sind unveränderlich.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND trash_fk_cleanup_allows(TG_TABLE_NAME, to_jsonb(OLD), to_jsonb(NEW)) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'application_versions' THEN
    IF (to_jsonb(NEW) - ARRAY['pdf_attachment_id', 'pdf_sha256', 'pdf_length', 'pdf_state', 'seal_certificate_id', 'superseded_at'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['pdf_attachment_id', 'pdf_sha256', 'pdf_length', 'pdf_state', 'seal_certificate_id', 'superseded_at'])
       OR (OLD.superseded_at IS NOT NULL AND NEW.superseded_at IS DISTINCT FROM OLD.superseded_at)
       OR (OLD.pdf_sha256 IS NOT NULL AND (NEW.pdf_sha256 IS DISTINCT FROM OLD.pdf_sha256 OR NEW.pdf_length IS DISTINCT FROM OLD.pdf_length OR NEW.seal_certificate_id IS DISTINCT FROM OLD.seal_certificate_id))
       OR (OLD.pdf_attachment_id IS NOT NULL AND NEW.pdf_attachment_id IS NOT NULL AND NEW.pdf_attachment_id <> OLD.pdf_attachment_id) THEN
      RAISE EXCEPTION 'Eingereichte Anträge sind unveränderlich.' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF (to_jsonb(NEW) - 'approved_cents') IS DISTINCT FROM (to_jsonb(OLD) - 'approved_cents') THEN
      RAISE EXCEPTION 'Eingereichte Antragspositionen sind unveränderlich. Nur genehmigte Beträge können eingetragen werden.' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER application_version_immutable BEFORE UPDATE OR DELETE ON application_versions FOR EACH ROW EXECUTE FUNCTION protect_application_version();
--> statement-breakpoint
CREATE TRIGGER application_item_immutable BEFORE UPDATE OR DELETE ON application_items FOR EACH ROW EXECUTE FUNCTION protect_application_version();
--> statement-breakpoint
-- Genehmigte Beträge folgen der Kartensperre.
CREATE TRIGGER application_items_card_freeze BEFORE INSERT OR UPDATE OR DELETE ON application_items FOR EACH ROW EXECUTE FUNCTION enforce_frozen_card_child();
--> statement-breakpoint
-- Das vom Portal erzeugte Antrags-PDF lässt sich weder ändern, umbenennen noch löschen,
-- auch nicht von Admins. Erlaubt ist nur der Artwechsel zur „Früheren Fassung“.
CREATE FUNCTION protect_application_pdf() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM application_versions v WHERE v.pdf_attachment_id = OLD.id) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF trash_purge_allows(TG_TABLE_NAME, to_jsonb(OLD)) OR NOT EXISTS (SELECT 1 FROM cards WHERE id = OLD.card_id) THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Das eingereichte Antrags-PDF ist unveränderlich.' USING ERRCODE = '23514';
  END IF;
  IF trash_fk_cleanup_allows(TG_TABLE_NAME, to_jsonb(OLD), to_jsonb(NEW)) THEN RETURN NEW; END IF;
  IF OLD.kind = 'finance_request' AND NEW.kind = 'previous_version'
     AND (to_jsonb(NEW) - 'kind') = (to_jsonb(OLD) - 'kind') THEN RETURN NEW; END IF;
  IF to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD) THEN
    RAISE EXCEPTION 'Das eingereichte Antrags-PDF ist unveränderlich.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER application_pdf_immutable BEFORE UPDATE OR DELETE ON attachments FOR EACH ROW EXECUTE FUNCTION protect_application_pdf();
--> statement-breakpoint
-- Das Gesehen-Kennzeichen einer neuen Fassung bleibt auch auf gesperrten Karten setzbar.
CREATE OR REPLACE FUNCTION enforce_card_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE transferable text[] := ARRAY['status_id','position','updated_at','done_since','public_status_id','nextcloud_link','archive_pending','archive_first_failed_at','archive_last_attempt_at','archive_last_error','amendment_seen_at'];
BEGIN
 IF TG_OP='DELETE' AND trash_purge_allows(TG_TABLE_NAME,to_jsonb(OLD)) THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' AND trash_fk_cleanup_allows(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' THEN
  IF OLD.locked_at IS NOT NULL THEN RAISE EXCEPTION 'Diese Karte ist dauerhaft gesperrt.' USING ERRCODE='23514'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND current_setting('gremio.year_transfer', true) = OLD.id::text THEN transferable := array_append(transferable, 'board_id'); END IF;
 IF TG_OP='UPDATE' AND OLD.locked_at IS NOT NULL THEN
  IF (to_jsonb(NEW)-transferable) IS DISTINCT FROM (to_jsonb(OLD)-transferable) THEN
   RAISE EXCEPTION 'Diese Karte ist dauerhaft gesperrt.' USING ERRCODE='23514';
  END IF;
  IF OLD.nextcloud_link IS NOT NULL AND NEW.nextcloud_link IS DISTINCT FROM OLD.nextcloud_link THEN
   RAISE EXCEPTION 'Der Archivverweis einer gesperrten Karte ist unveränderlich.' USING ERRCODE='23514';
  END IF;
 END IF;
 IF NEW.locked_at IS NOT NULL THEN
  NEW.public_status_id:=NEW.status_id;
 ELSIF EXISTS(SELECT 1 FROM board_statuses s JOIN boards b ON b.id=s.board_id WHERE s.id=NEW.status_id AND s.is_lock_column AND b.is_application_board) THEN
  IF TG_OP='INSERT' THEN NEW.public_status_id:=NULL;
  ELSE NEW.public_status_id:=OLD.public_status_id; END IF;
 ELSE NEW.public_status_id:=NEW.status_id;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- Papierkorb und Jahresabschluss gelten auch für die neuen Kartendaten.
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON application_versions FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('card');
--> statement-breakpoint
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON application_items FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('card');
--> statement-breakpoint
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON decision_hashes FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('card');
--> statement-breakpoint
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON application_versions FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
--> statement-breakpoint
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON application_items FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
--> statement-breakpoint
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON decision_hashes FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
--> statement-breakpoint
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON application_pdf_jobs FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
--> statement-breakpoint
-- Live-Aktualisierung (inhaltsfreie Benachrichtigung) für die internen Ansichten.
CREATE TRIGGER app_change_insert AFTER INSERT ON application_versions REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_update AFTER UPDATE ON application_versions REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_insert AFTER INSERT ON application_items REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_update AFTER UPDATE ON application_items REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_insert AFTER INSERT ON seal_certificates REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_update AFTER UPDATE ON seal_certificates REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_update AFTER UPDATE ON application_settings REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
-- Neues Kartenfeld „Veranstaltungsdatum“ für bestehende Antragsboards (ausgeblendet; im Portal gesetzt).
INSERT INTO board_card_fields (board_id, field_key, visible, position)
SELECT b.id, 'event_date', false, 100 FROM boards b
WHERE NOT EXISTS (SELECT 1 FROM board_card_fields f WHERE f.board_id = b.id AND f.field_key = 'event_date')
  AND b.closed_at IS NULL AND b.deleted_at IS NULL;
