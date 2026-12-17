-- Security hardening, audit round 6.

-- SEC-03: A manual cashbook meeting override records its author. Protocol versions uploaded later
-- are copied only while the author (or the book owner) can still read the meeting.
ALTER TABLE cashbook_supplements ADD COLUMN meeting_override_by integer REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint

-- SEC-09: A sealed application PDF stays bound to its version: the attachment reference cannot be
-- cleared or re-pointed and a finished PDF state cannot be reverted.
CREATE OR REPLACE FUNCTION protect_application_version() RETURNS trigger LANGUAGE plpgsql AS $$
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
       OR (OLD.pdf_attachment_id IS NOT NULL AND NEW.pdf_attachment_id IS DISTINCT FROM OLD.pdf_attachment_id)
       OR (OLD.pdf_state = 'ready' AND NEW.pdf_state IS DISTINCT FROM 'ready') THEN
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
CREATE TRIGGER application_versions_card_freeze BEFORE INSERT OR UPDATE OR DELETE ON application_versions FOR EACH ROW EXECUTE FUNCTION enforce_frozen_card_child();
--> statement-breakpoint

-- SEC-09: Decision checksums are append-only and follow the card lock (the lock transaction records
-- its checksum before it sets locked_at). Deleting is left to the card cascade and scoped purges.
CREATE FUNCTION protect_decision_hash() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF trash_purge_allows(TG_TABLE_NAME, to_jsonb(OLD)) OR NOT EXISTS (SELECT 1 FROM cards WHERE id = OLD.card_id) THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Prüfsummen von Antragsbescheiden sind unveränderlich.' USING ERRCODE = '23514';
  END IF;
  IF trash_fk_cleanup_allows(TG_TABLE_NAME, to_jsonb(OLD), to_jsonb(NEW)) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Prüfsummen von Antragsbescheiden sind unveränderlich.' USING ERRCODE = '23514';
END $$;
--> statement-breakpoint
CREATE TRIGGER decision_hash_immutable BEFORE UPDATE OR DELETE ON decision_hashes FOR EACH ROW EXECUTE FUNCTION protect_decision_hash();
--> statement-breakpoint
CREATE TRIGGER decision_hashes_card_freeze BEFORE INSERT OR UPDATE OR DELETE ON decision_hashes FOR EACH ROW EXECUTE FUNCTION enforce_frozen_card_child();
--> statement-breakpoint
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON attachment_items FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('card');
--> statement-breakpoint

-- SEC-09: Closing an application board or cashbook used to race with concurrent child changes
-- under READ COMMITTED (only finance overviews waited for their root). Every change below a board or
-- cashbook now takes a shared transaction advisory lock on the root; closing takes the exclusive
-- lock before evaluating its blockers, so changes either commit first (and are seen) or fail after
-- the close. Shared advisory locks do not conflict with ordinary row locks on the board.
CREATE FUNCTION closed_resource_wait(kind text, first_id integer, second_id integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE roots integer[] := ARRAY[]::integer[]; root integer; candidate integer;
BEGIN
  FOREACH candidate IN ARRAY ARRAY[first_id, second_id] LOOP
    CONTINUE WHEN candidate IS NULL;
    root := NULL;
    CASE kind
      WHEN 'board', 'cashbook', 'finance' THEN root := candidate;
      WHEN 'card' THEN SELECT board_id INTO root FROM cards WHERE id = candidate;
      WHEN 'entry' THEN SELECT cashbook_id INTO root FROM cashbook_entries WHERE id = candidate;
      ELSE root := NULL;
    END CASE;
    IF root IS NOT NULL AND NOT root = ANY(roots) THEN roots := array_append(roots, root); END IF;
  END LOOP;
  FOREACH root IN ARRAY (SELECT coalesce(array_agg(r ORDER BY r), ARRAY[]::integer[]) FROM unnest(roots) r) LOOP
    IF kind = 'finance' THEN PERFORM 1 FROM finance_boards WHERE id = root FOR KEY SHARE;
    ELSIF kind IN ('board', 'card') THEN PERFORM pg_advisory_xact_lock_shared(17218, root);
    ELSIF kind IN ('cashbook', 'entry') THEN PERFORM pg_advisory_xact_lock_shared(17227, root);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enforce_closed_parent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; old_data jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN row_data := to_jsonb(OLD); ELSE row_data := to_jsonb(NEW); END IF;
  IF TG_OP = 'DELETE' AND trash_purge_allows(TG_TABLE_NAME, row_data) THEN RETURN OLD; END IF;
  IF TG_OP = 'UPDATE' THEN
    old_data := to_jsonb(OLD);
    -- ON DELETE SET NULL of a scoped whole-resource purge (e.g. a location) must not jam the purge.
    IF trash_fk_cleanup_allows(TG_TABLE_NAME, old_data, row_data) THEN RETURN NEW; END IF;
  END IF;
  PERFORM closed_resource_wait(TG_ARGV[0], (row_data->>TG_ARGV[1])::integer, (old_data->>TG_ARGV[1])::integer);
  IF closed_resource(TG_ARGV[0], (row_data->>TG_ARGV[1])::integer)
     OR (old_data IS NOT NULL AND closed_resource(TG_ARGV[0], (old_data->>TG_ARGV[1])::integer)) THEN
    RAISE EXCEPTION 'Dieser Bereich ist für das Haushaltsjahr gesperrt und kann nicht mehr geändert werden.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enforce_closed_root() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND trash_fk_cleanup_allows(TG_TABLE_NAME, to_jsonb(OLD), to_jsonb(NEW)) THEN RETURN NEW; END IF;
  IF OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Dieser Bereich ist für das Haushaltsjahr gesperrt und kann nicht mehr geändert werden.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- SEC-09: E-mail rules hang off a status (no board_id column). They follow the board's recycle bin
-- and fiscal-year close like the other board settings; a status cascade may always remove them.
CREATE FUNCTION enforce_email_rule_parent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE new_board integer; old_board integer; live boolean;
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM board_statuses WHERE id = OLD.status_id) THEN RETURN OLD; END IF;
  IF TG_OP <> 'INSERT' THEN SELECT board_id INTO old_board FROM board_statuses WHERE id = OLD.status_id; END IF;
  IF TG_OP <> 'DELETE' THEN SELECT board_id INTO new_board FROM board_statuses WHERE id = NEW.status_id; END IF;
  IF TG_OP = 'DELETE' AND trash_purge_allows('board_email_rules', jsonb_build_object('board_id', old_board)) THEN RETURN OLD; END IF;
  PERFORM closed_resource_wait('board', new_board, old_board);
  IF closed_resource('board', new_board) OR closed_resource('board', old_board) THEN
    RAISE EXCEPTION 'Dieser Bereich ist für das Haushaltsjahr gesperrt und kann nicht mehr geändert werden.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP <> 'INSERT' THEN live := trash_live_board(old_board); IF live IS DISTINCT FROM true THEN RAISE EXCEPTION 'Die zugehörige Ressource liegt im Papierkorb oder ist nicht verfügbar.'; END IF; END IF;
  IF TG_OP <> 'DELETE' THEN live := trash_live_board(new_board); IF live IS DISTINCT FROM true THEN RAISE EXCEPTION 'Die zugehörige Ressource liegt im Papierkorb oder ist nicht verfügbar.'; END IF; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER board_parent BEFORE INSERT OR UPDATE OR DELETE ON board_email_rules FOR EACH ROW EXECUTE FUNCTION enforce_email_rule_parent();
--> statement-breakpoint

-- SEC-09: The file log survives single-card and single-item purges; only the final deletion of a
-- whole board or inventory may remove its rows (lib/trash.ts deletes them in exactly that case).
CREATE OR REPLACE FUNCTION file_audit_purge_allows(old_row jsonb) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE entry trash_entries; parameter text;
BEGIN
 parameter:=current_setting('orlina.trash_purge',true);
 IF parameter IS NULL OR parameter !~ '^[0-9]+$' THEN RETURN false; END IF;
 SELECT * INTO entry FROM trash_entries WHERE id=parameter::integer AND state='trashed';
 IF NOT FOUND OR entry.kind NOT IN ('board','inventory') THEN RETURN false; END IF;
 IF old_row->>'inventory_board_id' IS NOT NULL AND trash_scope_contains(entry,'inventory_boards',(old_row->>'inventory_board_id')::integer) THEN RETURN true; END IF;
 RETURN trash_purge_allows('file_audit_log', old_row);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enforce_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE spec text; mode text; col text; tbl text; ref text; gone boolean; cleared text[]:=ARRAY[]::text[];
BEGIN
 IF TG_OP='DELETE' THEN
  IF TG_TABLE_NAME='file_audit_log' THEN
   IF file_audit_purge_allows(to_jsonb(OLD)) THEN RETURN OLD; END IF;
  ELSIF trash_purge_allows(TG_TABLE_NAME,to_jsonb(OLD)) THEN RETURN OLD;
  END IF;
  IF pg_trigger_depth()>1 THEN
   FOREACH spec IN ARRAY TG_ARGV LOOP
    mode:=split_part(spec,':',1); col:=split_part(spec,':',2); tbl:=split_part(spec,':',3);
    ref:=to_jsonb(OLD)->>col;
    IF mode='cascade' AND ref IS NOT NULL THEN
     EXECUTE format('SELECT NOT EXISTS (SELECT 1 FROM %I WHERE id=$1)',tbl) INTO gone USING ref::integer;
     IF gone THEN RETURN OLD; END IF;
    END IF;
   END LOOP;
  END IF;
  RAISE EXCEPTION '%', CASE TG_TABLE_NAME WHEN 'file_audit_log' THEN 'Das Dateiprotokoll ist unveränderlich.' ELSE 'Der Aktivitätsverlauf ist unveränderlich.' END USING ERRCODE='23514';
 END IF;
 IF trash_fk_cleanup_allows(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 FOREACH spec IN ARRAY TG_ARGV LOOP
  mode:=split_part(spec,':',1); col:=split_part(spec,':',2); tbl:=split_part(spec,':',3);
  ref:=to_jsonb(OLD)->>col;
  IF mode='setnull' AND ref IS NOT NULL AND to_jsonb(NEW)->col='null'::jsonb THEN
   EXECUTE format('SELECT NOT EXISTS (SELECT 1 FROM %I WHERE id=$1)',tbl) INTO gone USING ref::integer;
   IF gone THEN cleared:=array_append(cleared,col); END IF;
  END IF;
 END LOOP;
 IF cardinality(cleared)>0 AND (to_jsonb(OLD)-cleared)=(to_jsonb(NEW)-cleared) THEN RETURN NEW; END IF;
 RAISE EXCEPTION '%', CASE TG_TABLE_NAME WHEN 'file_audit_log' THEN 'Das Dateiprotokoll ist unveränderlich.' ELSE 'Der Aktivitätsverlauf ist unveränderlich.' END USING ERRCODE='23514';
END $$;
