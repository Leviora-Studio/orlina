-- Account-based finance model (CLAUDE.md "Kontobasierte Finanzübersichten").
-- Existing finance overviews keep their source-board calculation unchanged
-- (legacy_sources = true, also the column default); the admin creation flow
-- creates every new finance overview with legacy_sources = false, exactly one
-- account and one calendar year. Cashbooks may name their account;
-- application boards may restrict planning to selected accounts and name an
-- expired column. No existing value, booking, plan or card is rewritten.
ALTER TABLE finance_boards ADD COLUMN legacy_sources boolean NOT NULL DEFAULT true;
ALTER TABLE finance_boards ADD COLUMN account_id integer REFERENCES accounts(id) ON DELETE RESTRICT;
ALTER TABLE finance_boards ADD COLUMN year integer;
ALTER TABLE finance_boards ADD CONSTRAINT finance_boards_account_model_check CHECK (
  (legacy_sources AND account_id IS NULL AND year IS NULL)
  OR (NOT legacy_sources AND account_id IS NOT NULL AND year BETWEEN 1900 AND 9998)
);
CREATE UNIQUE INDEX finance_boards_account_year_unique ON finance_boards(account_id, year) WHERE deleted_at IS NULL AND NOT legacy_sources;
CREATE INDEX finance_boards_account_idx ON finance_boards(account_id);

CREATE OR REPLACE FUNCTION enforce_finance_board_model() RETURNS trigger AS $$
BEGIN
  IF NEW.legacy_sources IS DISTINCT FROM OLD.legacy_sources THEN
    RAISE EXCEPTION 'Die Version einer Finanzübersicht ist unveränderlich.';
  END IF;
  IF NOT NEW.legacy_sources AND NEW.cashbook_id IS NOT NULL THEN
    RAISE EXCEPTION 'Kontobasierte Finanzübersichten verwenden das Kassenbuch ihres Kontos und Jahres.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER finance_board_model BEFORE UPDATE ON finance_boards FOR EACH ROW EXECUTE FUNCTION enforce_finance_board_model();

CREATE OR REPLACE FUNCTION enforce_account_finance_children() RETURNS trigger AS $$
BEGIN
  IF TG_TABLE_NAME = 'finance_board_sources' OR TG_TABLE_NAME = 'finance_board_accounts' OR TG_TABLE_NAME = 'finance_board_expense_accounts' THEN
    IF NOT (SELECT legacy_sources FROM finance_boards WHERE id = NEW.finance_board_id) THEN
      RAISE EXCEPTION 'Kontobasierte Finanzübersichten haben keine Quell-Boards oder zusätzlichen Konten.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER account_finance_children BEFORE INSERT OR UPDATE ON finance_board_sources FOR EACH ROW EXECUTE FUNCTION enforce_account_finance_children();
CREATE TRIGGER account_finance_children BEFORE INSERT OR UPDATE ON finance_board_accounts FOR EACH ROW EXECUTE FUNCTION enforce_account_finance_children();
CREATE TRIGGER account_finance_children BEFORE INSERT OR UPDATE ON finance_board_expense_accounts FOR EACH ROW EXECUTE FUNCTION enforce_account_finance_children();

ALTER TABLE cashbooks ADD COLUMN account_id integer REFERENCES accounts(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX cashbooks_account_year_unique ON cashbooks(account_id, year) WHERE deleted_at IS NULL AND account_id IS NOT NULL;

CREATE OR REPLACE FUNCTION enforce_cashbook_account() RETURNS trigger AS $$
BEGIN
  IF NEW.account_id IS DISTINCT FROM OLD.account_id
     AND EXISTS (SELECT 1 FROM cashbook_entries WHERE cashbook_id = NEW.id AND state = 'posted') THEN
    RAISE EXCEPTION 'Das Konto eines Kassenbuchs ist nach der ersten verbindlichen Buchung unveränderlich.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER cashbook_account BEFORE UPDATE OF account_id ON cashbooks FOR EACH ROW EXECUTE FUNCTION enforce_cashbook_account();

CREATE TABLE board_accounts (
  board_id integer NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  account_id integer NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  PRIMARY KEY (board_id, account_id)
);
CREATE INDEX board_accounts_account_idx ON board_accounts(account_id);
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON board_accounts FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('board');
CREATE TRIGGER app_change_insert AFTER INSERT ON board_accounts REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_delete AFTER DELETE ON board_accounts REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();

ALTER TABLE boards ADD COLUMN expired_status_id integer REFERENCES board_statuses(id) ON DELETE SET NULL;
