-- Beschlussregister: Unterregister (vom Admin angelegt), Beschlüsse, Freigaben, Verlauf und
-- die instanzweite Einstellung, ob das Gesamtregister öffentlich sichtbar ist. Neue Tabellen,
-- keine Änderung an bestehenden Daten.
CREATE TABLE resolution_settings (
 id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
 public_enabled boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 0,
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO resolution_settings DEFAULT VALUES;

CREATE TABLE resolution_registers (
 id serial PRIMARY KEY,
 name text NOT NULL UNIQUE CHECK (length(btrim(name)) BETWEEN 1 AND 120),
 description text,
 position integer NOT NULL DEFAULT 0,
 number_prefix text NOT NULL DEFAULT '' CHECK (length(number_prefix) <= 30),
 number_separator text NOT NULL DEFAULT '-' CHECK (length(number_separator) <= 3),
 number_padding integer NOT NULL DEFAULT 4 CHECK (number_padding BETWEEN 0 AND 12),
 number_code text NOT NULL DEFAULT '' CHECK (length(number_code) <= 20),
 number_next integer NOT NULL DEFAULT 1 CHECK (number_next BETWEEN 1 AND 999999999),
 revision integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz
);

CREATE TABLE resolution_register_access (
 id serial PRIMARY KEY,
 register_id integer NOT NULL REFERENCES resolution_registers(id) ON DELETE CASCADE,
 user_id integer REFERENCES users(id) ON DELETE CASCADE,
 group_id integer REFERENCES groups(id) ON DELETE CASCADE,
 access_level text NOT NULL DEFAULT 'read' CHECK (access_level IN ('read', 'write')),
 CONSTRAINT resolution_register_access_one_subject CHECK ((user_id IS NULL) <> (group_id IS NULL))
);
CREATE UNIQUE INDEX resolution_register_access_user_uq ON resolution_register_access (register_id, user_id);
CREATE UNIQUE INDEX resolution_register_access_group_uq ON resolution_register_access (register_id, group_id);

CREATE TABLE resolutions (
 id serial PRIMARY KEY,
 register_id integer NOT NULL REFERENCES resolution_registers(id) ON DELETE CASCADE,
 number text NOT NULL,
 title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
 body text NOT NULL CHECK (length(body) <= 50000),
 decided_on date,
 meeting_id integer REFERENCES meetings(id) ON DELETE SET NULL,
 meeting_label text CHECK (length(meeting_label) <= 300),
 votes_yes integer CHECK (votes_yes BETWEEN 0 AND 100000),
 votes_no integer CHECK (votes_no BETWEEN 0 AND 100000),
 votes_abstain integer CHECK (votes_abstain BETWEEN 0 AND 100000),
 effective_from date,
 repealed_on date,
 repeal_note text CHECK (length(repeal_note) <= 2000),
 is_public boolean NOT NULL DEFAULT true,
 internal_note text CHECK (length(internal_note) <= 10000),
 revision integer NOT NULL DEFAULT 0,
 created_by integer REFERENCES users(id) ON DELETE SET NULL,
 updated_by integer REFERENCES users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz,
 CONSTRAINT resolutions_repeal_note_needs_date CHECK (repeal_note IS NULL OR repealed_on IS NOT NULL)
);
CREATE UNIQUE INDEX resolutions_register_number_uq ON resolutions (register_id, number);
CREATE INDEX resolutions_register_idx ON resolutions (register_id, decided_on DESC, id DESC);

CREATE TABLE resolution_activity (
 id serial PRIMARY KEY,
 resolution_id integer NOT NULL REFERENCES resolutions(id) ON DELETE CASCADE,
 user_id integer REFERENCES users(id) ON DELETE SET NULL,
 type text NOT NULL,
 detail text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX resolution_activity_resolution_idx ON resolution_activity (resolution_id, created_at, id);
--> statement-breakpoint
-- Papierkorb: Unterregister (nur Admin) und einzelne Beschlüsse verwenden die gemeinsame
-- 30-Tage-Aufbewahrung.
ALTER TABLE trash_entries DROP CONSTRAINT trash_entries_kind_check;
ALTER TABLE trash_entries ADD CONSTRAINT trash_entries_kind_check CHECK(kind in ('board','finance','inventory','cashbook','group','account','priority','location','feedback','board_template','finance_template','meeting_template','meeting','topic','attachment','meeting_area','card','resolution_register','resolution'));
CREATE OR REPLACE FUNCTION trash_kind_table(kind text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE kind
 WHEN 'card' THEN 'cards'
 WHEN 'board' THEN 'boards'
 WHEN 'finance' THEN 'finance_boards'
 WHEN 'inventory' THEN 'inventory_boards'
 WHEN 'cashbook' THEN 'cashbooks'
 WHEN 'group' THEN 'groups'
 WHEN 'account' THEN 'accounts'
 WHEN 'priority' THEN 'priorities'
 WHEN 'location' THEN 'locations'
 WHEN 'feedback' THEN 'feedback_areas'
 WHEN 'board_template' THEN 'board_templates'
 WHEN 'finance_template' THEN 'finance_templates'
 WHEN 'meeting_template' THEN 'meeting_area_templates'
 WHEN 'meeting_area' THEN 'meeting_areas'
 WHEN 'meeting' THEN 'meetings'
 WHEN 'topic' THEN 'meeting_topics'
 WHEN 'resolution_register' THEN 'resolution_registers'
 WHEN 'resolution' THEN 'resolutions'
 END $$;
CREATE TRIGGER trash_root BEFORE UPDATE OR DELETE ON resolution_registers FOR EACH ROW EXECUTE FUNCTION enforce_trash_root();
CREATE TRIGGER trash_root BEFORE UPDATE OR DELETE ON resolutions FOR EACH ROW EXECUTE FUNCTION enforce_trash_root();

-- Inhalte eines Registers im Papierkorb (bzw. eines gelöschten Beschlusses) sind unveränderlich.
-- Löschungen laufen als Kaskade der endgültigen Papierkorb-Löschung.
CREATE FUNCTION enforce_resolution_parent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; active boolean;
BEGIN
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 row_data := to_jsonb(NEW);
 IF TG_OP = 'UPDATE' AND trash_fk_cleanup_allows(TG_TABLE_NAME, to_jsonb(OLD), row_data) THEN RETURN NEW; END IF;
 IF TG_ARGV[0] = 'register' THEN
  SELECT deleted_at IS NULL INTO active FROM resolution_registers WHERE id = (row_data->>'register_id')::integer FOR SHARE;
 ELSE
  SELECT r.deleted_at IS NULL AND g.deleted_at IS NULL INTO active FROM resolutions r JOIN resolution_registers g ON g.id = r.register_id WHERE r.id = (row_data->>'resolution_id')::integer;
 END IF;
 IF active IS DISTINCT FROM true THEN RAISE EXCEPTION 'Das Beschlussregister bzw. der Beschluss liegt im Papierkorb oder ist nicht verfügbar.'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER resolution_parent BEFORE INSERT OR UPDATE ON resolutions FOR EACH ROW EXECUTE FUNCTION enforce_resolution_parent('register');
CREATE TRIGGER resolution_parent BEFORE INSERT OR UPDATE ON resolution_register_access FOR EACH ROW EXECUTE FUNCTION enforce_resolution_parent('register');
CREATE TRIGGER resolution_parent BEFORE INSERT OR UPDATE ON resolution_activity FOR EACH ROW EXECUTE FUNCTION enforce_resolution_parent('resolution');
-- Beschlussnummer und Register sind nach der Vergabe unveränderlich.
CREATE FUNCTION enforce_resolution_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.number IS DISTINCT FROM OLD.number OR NEW.register_id IS DISTINCT FROM OLD.register_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
  RAISE EXCEPTION 'Beschlussnummer und Register eines Beschlusses können nicht geändert werden.';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER resolution_identity BEFORE UPDATE ON resolutions FOR EACH ROW EXECUTE FUNCTION enforce_resolution_identity();
--> statement-breakpoint
CREATE TRIGGER app_change_insert AFTER INSERT ON "resolution_settings" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_update AFTER UPDATE ON "resolution_settings" REFERENCING OLD TABLE AS previous_rows NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_insert AFTER INSERT ON "resolution_registers" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_update AFTER UPDATE ON "resolution_registers" REFERENCING OLD TABLE AS previous_rows NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_delete AFTER DELETE ON "resolution_registers" REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_insert AFTER INSERT ON "resolution_register_access" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_update AFTER UPDATE ON "resolution_register_access" REFERENCING OLD TABLE AS previous_rows NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_delete AFTER DELETE ON "resolution_register_access" REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_insert AFTER INSERT ON "resolutions" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_update AFTER UPDATE ON "resolutions" REFERENCING OLD TABLE AS previous_rows NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
CREATE TRIGGER app_change_delete AFTER DELETE ON "resolutions" REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
