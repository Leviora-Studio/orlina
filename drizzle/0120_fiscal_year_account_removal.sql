-- Fiscal year follow-ups. Removing an account from a fiscal year (CLAUDE.md "Haushaltsjahre, Abschluss und Archiv")
-- deletes its empty cashbook. The cashbook history stays immutable; only inside that admin
-- action (gremio.year_remove = cashbook id) and only while the cashbook has no entry at all
-- may its setup history rows be deleted together with the cashbook.
CREATE OR REPLACE FUNCTION cashbook_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' AND TG_TABLE_NAME='cashbook_activity' AND current_setting('gremio.year_remove', true) = OLD.cashbook_id::text
    AND NOT EXISTS (SELECT 1 FROM cashbook_entries WHERE cashbook_id = OLD.cashbook_id) THEN RETURN OLD; END IF;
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

-- Year resources belong to the system, not to an admin account. A dedicated system
-- user (never able to sign in: fixed subject, inactive, is_system) is their owner;
-- admins manage them and may delegate management rights where available.
ALTER TABLE users ADD COLUMN is_system boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX users_single_system ON users(is_system) WHERE is_system;
INSERT INTO users (username, name, sub, role, is_active, is_system)
VALUES ('gremio-system', 'System', 'gremio:system', 'user', false, true)
ON CONFLICT DO NOTHING;

-- Existing open year resources move to the system owner; additional owners end.
DELETE FROM board_owners WHERE board_id IN (SELECT id FROM boards WHERE fiscal_year_id IS NOT NULL AND closed_at IS NULL);
UPDATE boards SET owner_id = (SELECT id FROM users WHERE is_system) WHERE fiscal_year_id IS NOT NULL AND closed_at IS NULL;
UPDATE cashbooks c SET owner_id = (SELECT id FROM users WHERE is_system)
WHERE c.closed_at IS NULL AND EXISTS (SELECT 1 FROM fiscal_years y JOIN fiscal_year_accounts a ON a.fiscal_year_id = y.id WHERE y.year = c.year AND a.account_id = c.account_id);
DELETE FROM finance_board_owners WHERE board_id IN (SELECT f.id FROM finance_boards f WHERE f.closed_at IS NULL AND EXISTS (SELECT 1 FROM fiscal_years y JOIN fiscal_year_accounts a ON a.fiscal_year_id = y.id WHERE y.year = f.year AND a.account_id = f.account_id));
UPDATE finance_boards f SET owner_id = (SELECT id FROM users WHERE is_system)
WHERE f.closed_at IS NULL AND EXISTS (SELECT 1 FROM fiscal_years y JOIN fiscal_year_accounts a ON a.fiscal_year_id = y.id WHERE y.year = f.year AND a.account_id = f.account_id);

-- System ownership is permanent: no ownership transfer away and no additional owners.
CREATE FUNCTION enforce_system_ownership() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE system_id integer; parent_owner integer;
BEGIN
  SELECT id INTO system_id FROM users WHERE is_system;
  IF system_id IS NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME IN ('boards', 'cashbooks', 'finance_boards') THEN
    IF OLD.owner_id = system_id AND NEW.owner_id IS DISTINCT FROM system_id THEN
      RAISE EXCEPTION 'Dieser Bereich gehört dem System; der Eigentümer kann nicht geändert werden.';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'board_owners' THEN SELECT owner_id INTO parent_owner FROM boards WHERE id = NEW.board_id;
  ELSE SELECT owner_id INTO parent_owner FROM finance_boards WHERE id = NEW.board_id; END IF;
  IF parent_owner = system_id THEN RAISE EXCEPTION 'Dieser Bereich gehört dem System und hat keine weiteren Eigentümer.'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER system_ownership BEFORE UPDATE OF owner_id ON boards FOR EACH ROW EXECUTE FUNCTION enforce_system_ownership();
CREATE TRIGGER system_ownership BEFORE UPDATE OF owner_id ON cashbooks FOR EACH ROW EXECUTE FUNCTION enforce_system_ownership();
CREATE TRIGGER system_ownership BEFORE UPDATE OF owner_id ON finance_boards FOR EACH ROW EXECUTE FUNCTION enforce_system_ownership();
CREATE TRIGGER system_ownership BEFORE INSERT OR UPDATE ON board_owners FOR EACH ROW EXECUTE FUNCTION enforce_system_ownership();
CREATE TRIGGER system_ownership BEFORE INSERT OR UPDATE ON finance_board_owners FOR EACH ROW EXECUTE FUNCTION enforce_system_ownership();

-- An open, still empty year may be deleted by an admin (lib/fiscal-years.ts deleteFiscalYear);
-- an archived year stays permanent.
CREATE OR REPLACE FUNCTION enforce_fiscal_year_archive() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE archived boolean;
BEGIN
  IF TG_TABLE_NAME = 'fiscal_years' THEN
    IF OLD.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Ein archiviertes Haushaltsjahr ist unveränderlich.'; END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  SELECT archived_at IS NOT NULL INTO archived FROM fiscal_years WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.fiscal_year_id ELSE NEW.fiscal_year_id END;
  IF archived THEN RAISE EXCEPTION 'Ein archiviertes Haushaltsjahr ist unveränderlich.'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
