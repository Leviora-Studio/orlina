CREATE TABLE card_meeting_links (
 card_id integer PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
 meeting_id integer REFERENCES meetings(id) ON DELETE SET NULL,
 revision integer NOT NULL DEFAULT 0, updated_by integer NOT NULL REFERENCES users(id)
);
CREATE TABLE meeting_result_protocols (
 id serial PRIMARY KEY,meeting_id integer NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
 filename text NOT NULL,path text NOT NULL,sha256 text NOT NULL,uploaded_by integer NOT NULL REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX meeting_result_protocols_latest ON meeting_result_protocols(meeting_id,id DESC);
CREATE TABLE cashbook_supplements (
 entry_id integer PRIMARY KEY REFERENCES cashbook_entries(id) ON DELETE CASCADE,
 meeting_override_id integer REFERENCES meetings(id) ON DELETE SET NULL,
 meeting jsonb, files jsonb NOT NULL DEFAULT '[]',revision integer NOT NULL DEFAULT 0
);
CREATE TABLE cashbook_document_jobs (
 entry_id integer PRIMARY KEY REFERENCES cashbook_entries(id) ON DELETE CASCADE,
 revision integer NOT NULL DEFAULT 1,completed_revision integer NOT NULL DEFAULT 0,last_error text
);
CREATE TABLE cashbook_supplement_archives (
 entry_id integer NOT NULL REFERENCES cashbook_entries(id) ON DELETE CASCADE,file_id text NOT NULL,archived_at timestamptz,PRIMARY KEY(entry_id,file_id)
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION allocate_cashbook_booking_number() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE counter integer; prefix text; digits integer; booking_year text; code text;
BEGIN
 IF TG_OP='UPDATE' AND OLD.state='posted' THEN
  IF NEW.booking_number IS DISTINCT FROM OLD.booking_number THEN RAISE EXCEPTION 'Die Buchungsnummer ist unveränderlich.'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.state='posted' THEN
  UPDATE cashbooks SET next_booking_number=next_booking_number+1 WHERE id=NEW.cashbook_id
   RETURNING next_booking_number-1,coalesce(config->'bookingNumbering'->>'prefix','B'),coalesce((config->'bookingNumbering'->>'digits')::integer,4),nullif(trim(config->'bookingNumbering'->>'year'),''),nullif(trim(config->'bookingNumbering'->>'code'),'') INTO counter,prefix,digits,booking_year,code;
  NEW.booking_number:=trim(prefix)||'-'||lpad(counter::text,greatest(digits,length(counter::text)),'0')||coalesce('-'||booking_year,'')||coalesce('_'||code,'');
 ELSIF NEW.booking_number IS NOT NULL THEN RAISE EXCEPTION 'Buchungsnummern werden erst beim verbindlichen Buchen vergeben.';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION queue_cashbook_documents(target integer) RETURNS void LANGUAGE sql AS $$
 INSERT INTO cashbook_document_jobs(entry_id) SELECT id FROM cashbook_entries WHERE id=target
 ON CONFLICT(entry_id) DO UPDATE SET revision=cashbook_document_jobs.revision+1,last_error=NULL;
$$;
CREATE FUNCTION notify_cashbook_document_source() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
 IF TG_TABLE_NAME='cashbook_entries' THEN
  PERFORM queue_cashbook_documents(NEW.id);
 ELSIF TG_TABLE_NAME='card_meeting_links' THEN
  FOR r IN SELECT id FROM cashbook_entries WHERE data->>'cardId'=NEW.card_id::text LOOP PERFORM queue_cashbook_documents(r.id); END LOOP;
 ELSE
  FOR r IN SELECT e.id FROM cashbook_entries e LEFT JOIN card_meeting_links l ON l.card_id=(e.data->>'cardId')::integer LEFT JOIN cashbook_supplements s ON s.entry_id=e.id WHERE coalesce(s.meeting_override_id,l.meeting_id)=NEW.meeting_id LOOP PERFORM queue_cashbook_documents(r.id); END LOOP;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER cashbook_document_insert AFTER INSERT ON cashbook_entries FOR EACH ROW EXECUTE FUNCTION notify_cashbook_document_source();
CREATE TRIGGER cashbook_document_update AFTER UPDATE OF booking_date,state,data,files ON cashbook_entries FOR EACH ROW EXECUTE FUNCTION notify_cashbook_document_source();
CREATE TRIGGER cashbook_document_link AFTER INSERT OR UPDATE ON card_meeting_links FOR EACH ROW EXECUTE FUNCTION notify_cashbook_document_source();
CREATE TRIGGER cashbook_document_protocol AFTER INSERT ON meeting_result_protocols FOR EACH ROW EXECUTE FUNCTION notify_cashbook_document_source();
-- Existing accounting values and signatures stay untouched; only additional copies are prepared.
INSERT INTO cashbook_document_jobs(entry_id) SELECT id FROM cashbook_entries;
--> statement-breakpoint
DROP TRIGGER cashbook_archive_outbox ON cashbook_entries;
CREATE OR REPLACE FUNCTION queue_cashbook_archive() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.state='posted' AND NEW.booking_date IS NOT NULL AND NEW.corrects_id IS NULL
  AND NEW.booking_number IS NOT NULL AND NEW.authorized_at IS NOT NULL
  AND NEW.first_signed_at IS NOT NULL AND NEW.second_signed_at IS NOT NULL AND NEW.second_signer_id IS NOT NULL
  AND EXISTS(SELECT 1 FROM cashbooks b JOIN cashbook_archive a ON a.cashbook_id=b.id WHERE b.id=NEW.cashbook_id AND b.deleted_at IS NULL AND a.enabled) THEN
  INSERT INTO cashbook_archive_jobs(entry_id,cashbook_id,requested_by) VALUES(NEW.id,NEW.cashbook_id,NEW.second_signer_id) ON CONFLICT(entry_id) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER cashbook_archive_outbox AFTER INSERT OR UPDATE OF booking_date,state ON cashbook_entries FOR EACH ROW EXECUTE FUNCTION queue_cashbook_archive();
--> statement-breakpoint
CREATE TRIGGER app_change_insert AFTER INSERT ON card_meeting_links REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_update AFTER UPDATE ON card_meeting_links REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_insert AFTER INSERT ON meeting_result_protocols REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_insert AFTER INSERT ON cashbook_supplements REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_update AFTER UPDATE ON cashbook_supplements REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
