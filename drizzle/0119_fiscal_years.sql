-- Fiscal years, closing and archive (CLAUDE.md "Haushaltsjahre, Abschluss und Archiv").
-- Admins create a year, add accounts (each with exactly one cashbook and one finance
-- overview of that year) and application boards. Closing locks a board, cashbook or
-- finance overview completely, also for admins; an archived year is read-only and
-- visible only through archive grants. Existing data is not rewritten.

CREATE TABLE fiscal_years (
  id serial PRIMARY KEY,
  year integer NOT NULL UNIQUE CHECK (year BETWEEN 1900 AND 9998),
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  archived_by integer REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE fiscal_year_accounts (
  fiscal_year_id integer NOT NULL REFERENCES fiscal_years(id) ON DELETE RESTRICT,
  account_id integer NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (fiscal_year_id, account_id)
);
CREATE INDEX fiscal_year_accounts_account_idx ON fiscal_year_accounts(account_id);
CREATE TABLE archive_access (
  id serial PRIMARY KEY,
  user_id integer REFERENCES users(id) ON DELETE CASCADE,
  group_id integer REFERENCES groups(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT archive_access_subject_check CHECK ((user_id IS NULL) <> (group_id IS NULL))
);
CREATE UNIQUE INDEX archive_access_user_unique ON archive_access(user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX archive_access_group_unique ON archive_access(group_id) WHERE group_id IS NOT NULL;

ALTER TABLE boards ADD COLUMN fiscal_year_id integer REFERENCES fiscal_years(id) ON DELETE RESTRICT;
ALTER TABLE boards ADD COLUMN rejected_status_id integer REFERENCES board_statuses(id) ON DELETE SET NULL;
ALTER TABLE boards ADD COLUMN closed_at timestamptz;
ALTER TABLE boards ADD COLUMN closed_by integer REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX boards_fiscal_year_idx ON boards(fiscal_year_id);
ALTER TABLE cashbooks ADD COLUMN closed_at timestamptz;
ALTER TABLE cashbooks ADD COLUMN closed_by integer REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE finance_boards ADD COLUMN closed_at timestamptz;
ALTER TABLE finance_boards ADD COLUMN closed_by integer REFERENCES users(id) ON DELETE SET NULL;

-- Existing finance overviews and cashbooks can be assigned to an account and year.
ALTER TABLE finance_boards DROP CONSTRAINT finance_boards_account_model_check;
ALTER TABLE finance_boards ADD CONSTRAINT finance_boards_account_model_check CHECK (
  ((account_id IS NULL) = (year IS NULL)) AND (year IS NULL OR year BETWEEN 1900 AND 9998)
  AND (legacy_sources OR account_id IS NOT NULL)
);
DROP INDEX finance_boards_account_year_unique;
CREATE UNIQUE INDEX finance_boards_account_year_unique ON finance_boards(account_id, year) WHERE deleted_at IS NULL AND account_id IS NOT NULL;
CREATE OR REPLACE FUNCTION enforce_cashbook_account() RETURNS trigger AS $$
BEGIN
  IF NEW.account_id IS DISTINCT FROM OLD.account_id AND OLD.account_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM cashbook_entries WHERE cashbook_id = NEW.id AND state = 'posted') THEN
    RAISE EXCEPTION 'Das Konto eines Kassenbuchs ist nach der ersten verbindlichen Buchung unveränderlich.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Closed resources: nothing may change any more, also not for admins. Deleting
-- access rows stays possible only inside a scoped recycle-bin purge (e.g. of a group).
CREATE FUNCTION closed_resource(kind text, resource_id integer) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT CASE kind
    WHEN 'board' THEN EXISTS (SELECT 1 FROM boards WHERE id = resource_id AND closed_at IS NOT NULL)
    WHEN 'card' THEN EXISTS (SELECT 1 FROM cards c JOIN boards b ON b.id = c.board_id WHERE c.id = resource_id AND b.closed_at IS NOT NULL)
    WHEN 'cashbook' THEN EXISTS (SELECT 1 FROM cashbooks WHERE id = resource_id AND closed_at IS NOT NULL)
    WHEN 'entry' THEN EXISTS (SELECT 1 FROM cashbook_entries e JOIN cashbooks b ON b.id = e.cashbook_id WHERE e.id = resource_id AND b.closed_at IS NOT NULL)
    WHEN 'finance' THEN EXISTS (SELECT 1 FROM finance_boards WHERE id = resource_id AND closed_at IS NOT NULL)
    ELSE false
  END
$$;
CREATE FUNCTION enforce_closed_parent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; old_data jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN row_data := to_jsonb(OLD); ELSE row_data := to_jsonb(NEW); END IF;
  IF TG_OP = 'DELETE' AND trash_purge_allows(TG_TABLE_NAME, row_data) THEN RETURN OLD; END IF;
  IF TG_OP = 'UPDATE' THEN old_data := to_jsonb(OLD); END IF;
  IF closed_resource(TG_ARGV[0], (row_data->>TG_ARGV[1])::integer)
     OR (old_data IS NOT NULL AND closed_resource(TG_ARGV[0], (old_data->>TG_ARGV[1])::integer)) THEN
    RAISE EXCEPTION 'Dieser Bereich ist für das Haushaltsjahr gesperrt und kann nicht mehr geändert werden.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION enforce_closed_root() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Dieser Bereich ist für das Haushaltsjahr gesperrt und kann nicht mehr geändert werden.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER closed_root BEFORE UPDATE OR DELETE ON boards FOR EACH ROW EXECUTE FUNCTION enforce_closed_root();
CREATE TRIGGER closed_root BEFORE UPDATE OR DELETE ON cashbooks FOR EACH ROW EXECUTE FUNCTION enforce_closed_root();
CREATE TRIGGER closed_root BEFORE UPDATE OR DELETE ON finance_boards FOR EACH ROW EXECUTE FUNCTION enforce_closed_root();

CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON board_access FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON board_accounts FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON board_archive FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON board_card_fields FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON board_instruction_forms FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON board_managers FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON board_numbering FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON board_office_roles FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON board_office_statuses FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON board_owners FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON board_statuses FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON board_trigger_assignees FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON board_trigger_assignments FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON cards FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON attachment_folders FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON attachments FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON card_activity FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON card_assignees FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON card_budget_plan_corrections FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON card_budget_plans FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON card_budget_positions FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON card_comments FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON card_meeting_links FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON feedback_submissions FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON nextcloud_archive_jobs FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'card_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON cashbook_access FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('cashbook', 'cashbook_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON cashbook_activity FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('cashbook', 'cashbook_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON cashbook_archive FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('cashbook', 'cashbook_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON cashbook_archive_jobs FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('cashbook', 'cashbook_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON cashbook_entries FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('cashbook', 'cashbook_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON cashbook_document_jobs FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('entry', 'entry_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON cashbook_supplement_archives FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('entry', 'entry_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON cashbook_supplements FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('entry', 'entry_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON finance_board_access FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('finance', 'finance_board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON finance_board_accounts FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('finance', 'finance_board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON finance_board_expense_accounts FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('finance', 'finance_board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON finance_board_sources FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('finance', 'finance_board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON finance_plan_items FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('finance', 'finance_board_id');
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON finance_board_owners FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('finance', 'board_id');

-- Document jobs are queued by meeting/protocol changes; closed cashbooks receive none.
CREATE OR REPLACE FUNCTION queue_cashbook_documents(target integer) RETURNS void LANGUAGE sql AS $$
 INSERT INTO cashbook_document_jobs(entry_id) SELECT e.id FROM cashbook_entries e JOIN cashbooks b ON b.id = e.cashbook_id WHERE e.id = target AND b.closed_at IS NULL
 ON CONFLICT(entry_id) DO UPDATE SET revision=cashbook_document_jobs.revision+1,last_error=NULL;
$$;

-- An archived year is permanent.
CREATE FUNCTION enforce_fiscal_year_archive() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE archived boolean;
BEGIN
  IF TG_TABLE_NAME = 'fiscal_years' THEN
    IF OLD.archived_at IS NOT NULL OR TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Ein archiviertes Haushaltsjahr ist unveränderlich.'; END IF;
    RETURN NEW;
  END IF;
  SELECT archived_at IS NOT NULL INTO archived FROM fiscal_years WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.fiscal_year_id ELSE NEW.fiscal_year_id END;
  IF archived THEN RAISE EXCEPTION 'Ein archiviertes Haushaltsjahr ist unveränderlich.'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fiscal_year_archive BEFORE UPDATE OR DELETE ON fiscal_years FOR EACH ROW EXECUTE FUNCTION enforce_fiscal_year_archive();
CREATE TRIGGER fiscal_year_archive BEFORE INSERT OR UPDATE OR DELETE ON fiscal_year_accounts FOR EACH ROW EXECUTE FUNCTION enforce_fiscal_year_archive();

-- Cards with posted bookings cannot be moved into the expired or rejected column.
CREATE FUNCTION enforce_booked_card_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status_id IS DISTINCT FROM OLD.status_id
     AND EXISTS (SELECT 1 FROM boards b WHERE b.id = NEW.board_id AND NEW.status_id IN (b.expired_status_id, b.rejected_status_id))
     AND EXISTS (SELECT 1 FROM cashbook_entries e JOIN cashbooks k ON k.id = e.cashbook_id WHERE e.state = 'posted' AND k.deleted_at IS NULL AND e.data->>'cardId' = NEW.id::text) THEN
    RAISE EXCEPTION 'Karten mit Buchungen im Kassenbuch können nicht nach „Verfallen“ oder „Abgelehnt“ verschoben werden.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER booked_card_status BEFORE UPDATE OF status_id ON cards FOR EACH ROW EXECUTE FUNCTION enforce_booked_card_status();

-- Year carry-over: an admin may move one card to another board (gremio.year_transfer
-- = card id) and one open cashbook entry with its history to the next cashbook of the
-- same account (gremio.year_move = entry id). All other values stay unchanged.
CREATE OR REPLACE FUNCTION enforce_card_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE transferable text[] := ARRAY['status_id','position','updated_at','done_since','public_status_id','nextcloud_link','archive_pending','archive_first_failed_at','archive_last_attempt_at','archive_last_error'];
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
CREATE OR REPLACE FUNCTION cashbook_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND current_setting('gremio.year_move', true) = coalesce(to_jsonb(OLD)->>'entry_id', (to_jsonb(OLD)->>'id'))
    AND (to_jsonb(NEW)-'cashbook_id') = (to_jsonb(OLD)-'cashbook_id') THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' AND trash_purge_allows(TG_TABLE_NAME,to_jsonb(OLD)) THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' AND trash_fk_cleanup_allows(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Kassenbuchdaten dürfen nicht gelöscht werden.'; END IF;
 IF TG_TABLE_NAME='cashbook_activity' THEN RAISE EXCEPTION 'Der Kassenbuchverlauf ist unveränderlich.'; END IF;
 IF OLD.state='posted' THEN
  IF (to_jsonb(NEW)-ARRAY['office_done','booking_date','revision','flagged_at','flagged_by','flag_reason','flag_resolved_at','flag_resolved_by']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['office_done','booking_date','revision','flagged_at','flagged_by','flag_reason','flag_resolved_at','flag_resolved_by']) OR (OLD.booking_date IS NOT NULL AND NEW.booking_date IS DISTINCT FROM OLD.booking_date) THEN RAISE EXCEPTION 'Gebuchte Werte sind unveränderlich. Bitte Korrekturbuchung anlegen.'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION cashbook_submitted_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('gremio.year_move', true) = OLD.id::text AND (to_jsonb(NEW)-'cashbook_id') = (to_jsonb(OLD)-'cashbook_id') THEN RETURN NEW; END IF;
 IF OLD.state='submitted' THEN
  IF (to_jsonb(NEW)-ARRAY['state','revision','files','first_signed_at','second_signed_at','authorized_at','booking_number']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['state','revision','files','first_signed_at','second_signed_at','authorized_at','booking_number']) THEN RAISE EXCEPTION 'Vorgelegte Vorgänge sind bis zur begründeten Rückgabe gesperrt.'; END IF;
 END IF;
 IF OLD.state='submitted' AND NEW.state<>'posted' AND NEW.authorized_at IS DISTINCT FROM OLD.authorized_at THEN RAISE EXCEPTION 'Der Anweisungszeitpunkt wird erst beim Buchen gesetzt.'; END IF;
 IF NEW.state='submitted' AND (NEW.first_signed_at IS NULL OR NEW.second_signer_id IS NULL) THEN RAISE EXCEPTION 'Vorlegen erfordert erste Unterschrift und zweite Person.'; END IF;
 IF OLD.state='submitted' AND NEW.state='posted' AND (NEW.first_signed_at IS NULL OR NEW.second_signed_at IS NULL) THEN RAISE EXCEPTION 'Anweisen erfordert beide Unterschriften.'; END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER app_change_insert AFTER INSERT ON fiscal_years REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_update AFTER UPDATE ON fiscal_years REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_insert AFTER INSERT ON fiscal_year_accounts REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_delete AFTER DELETE ON fiscal_year_accounts REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_insert AFTER INSERT ON archive_access REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_delete AFTER DELETE ON archive_access REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
