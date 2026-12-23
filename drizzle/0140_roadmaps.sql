-- Vorhaben: längerfristige Planung (z. B. einer Legislatur) mit Abschnitten, Zielen und
-- Unterpunkten. Eigenständiges Modul mit neuen Tabellen; bestehende Daten bleiben unverändert.
CREATE TABLE roadmaps (
 id serial PRIMARY KEY,
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
 description text CHECK (length(description) <= 2000),
 starts_on date,
 ends_on date,
 owner_id integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz,
 CONSTRAINT roadmaps_period_order CHECK (starts_on IS NULL OR ends_on IS NULL OR starts_on <= ends_on)
);
CREATE INDEX roadmaps_owner_idx ON roadmaps (owner_id);

CREATE TABLE roadmap_owners (
 roadmap_id integer NOT NULL REFERENCES roadmaps(id) ON DELETE CASCADE,
 user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 PRIMARY KEY (roadmap_id, user_id)
);

CREATE TABLE roadmap_access (
 id serial PRIMARY KEY,
 roadmap_id integer NOT NULL REFERENCES roadmaps(id) ON DELETE CASCADE,
 user_id integer REFERENCES users(id) ON DELETE CASCADE,
 group_id integer REFERENCES groups(id) ON DELETE CASCADE,
 access_level text NOT NULL DEFAULT 'read' CHECK (access_level IN ('read', 'write')),
 CONSTRAINT roadmap_access_one_subject CHECK ((user_id IS NULL) <> (group_id IS NULL))
);
CREATE UNIQUE INDEX roadmap_access_user_uq ON roadmap_access (roadmap_id, user_id);
CREATE UNIQUE INDEX roadmap_access_group_uq ON roadmap_access (roadmap_id, group_id);

CREATE TABLE roadmap_sections (
 id serial PRIMARY KEY,
 roadmap_id integer NOT NULL REFERENCES roadmaps(id) ON DELETE CASCADE,
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
 starts_on date,
 ends_on date,
 position integer NOT NULL DEFAULT 0,
 CONSTRAINT roadmap_sections_period_order CHECK (starts_on IS NULL OR ends_on IS NULL OR starts_on <= ends_on)
);
CREATE INDEX roadmap_sections_roadmap_idx ON roadmap_sections (roadmap_id, position, id);

CREATE TABLE roadmap_goals (
 id serial PRIMARY KEY,
 roadmap_id integer NOT NULL REFERENCES roadmaps(id) ON DELETE CASCADE,
 section_id integer REFERENCES roadmap_sections(id) ON DELETE SET NULL,
 title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
 description text CHECK (length(description) <= 10000),
 status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'done', 'dropped')),
 target_date date,
 done_on date,
 result text CHECK (length(result) <= 10000),
 position integer NOT NULL DEFAULT 0,
 revision integer NOT NULL DEFAULT 0,
 created_by integer REFERENCES users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz,
 CONSTRAINT roadmap_goals_done_on_state CHECK ((status = 'done') = (done_on IS NOT NULL))
);
CREATE INDEX roadmap_goals_roadmap_idx ON roadmap_goals (roadmap_id, position, id);
CREATE INDEX roadmap_goals_section_idx ON roadmap_goals (section_id);

CREATE TABLE roadmap_goal_assignees (
 goal_id integer NOT NULL REFERENCES roadmap_goals(id) ON DELETE CASCADE,
 user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 PRIMARY KEY (goal_id, user_id)
);
CREATE INDEX roadmap_goal_assignees_user_idx ON roadmap_goal_assignees (user_id);

CREATE TABLE roadmap_goal_steps (
 id serial PRIMARY KEY,
 goal_id integer NOT NULL REFERENCES roadmap_goals(id) ON DELETE CASCADE,
 title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
 done boolean NOT NULL DEFAULT false,
 position integer NOT NULL DEFAULT 0
);
CREATE INDEX roadmap_goal_steps_goal_idx ON roadmap_goal_steps (goal_id, position, id);

CREATE TABLE roadmap_goal_comments (
 id serial PRIMARY KEY,
 goal_id integer NOT NULL REFERENCES roadmap_goals(id) ON DELETE CASCADE,
 user_id integer REFERENCES users(id) ON DELETE SET NULL,
 body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 5000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX roadmap_goal_comments_goal_idx ON roadmap_goal_comments (goal_id, created_at, id);

-- goal_id bleibt bei endgültig gelöschten Zielen leer; goal_title hält die Bezeichnung zum Zeitpunkt fest.
CREATE TABLE roadmap_activity (
 id serial PRIMARY KEY,
 roadmap_id integer NOT NULL REFERENCES roadmaps(id) ON DELETE CASCADE,
 goal_id integer REFERENCES roadmap_goals(id) ON DELETE SET NULL,
 goal_title text,
 user_id integer REFERENCES users(id) ON DELETE SET NULL,
 type text NOT NULL,
 detail text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX roadmap_activity_roadmap_idx ON roadmap_activity (roadmap_id, created_at DESC, id DESC);
CREATE INDEX roadmap_activity_goal_idx ON roadmap_activity (goal_id);

CREATE TABLE user_roadmap_order (
 user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 roadmap_id integer NOT NULL REFERENCES roadmaps(id) ON DELETE CASCADE,
 position integer NOT NULL DEFAULT 0 CHECK (position >= 0),
 PRIMARY KEY (user_id, roadmap_id)
);
CREATE INDEX user_roadmap_order_roadmap_idx ON user_roadmap_order (roadmap_id);
--> statement-breakpoint
-- Papierkorb: ganze Vorhaben und einzelne Ziele verwenden die gemeinsame 30-Tage-Aufbewahrung.
ALTER TABLE trash_entries DROP CONSTRAINT trash_entries_kind_check;
ALTER TABLE trash_entries ADD CONSTRAINT trash_entries_kind_check CHECK(kind in ('board','finance','inventory','cashbook','group','account','priority','location','feedback','board_template','finance_template','meeting_template','meeting','topic','attachment','meeting_area','card','resolution_register','resolution','roadmap','roadmap_goal'));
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
 WHEN 'roadmap' THEN 'roadmaps'
 WHEN 'roadmap_goal' THEN 'roadmap_goals'
 END $$;
CREATE TRIGGER trash_root BEFORE UPDATE OR DELETE ON roadmaps FOR EACH ROW EXECUTE FUNCTION enforce_trash_root();
CREATE TRIGGER trash_root_delete BEFORE DELETE ON roadmap_goals FOR EACH ROW EXECUTE FUNCTION enforce_trash_root();
-- Einzige Ausnahme im Papierkorb: Wird ein Abschnitt gelöscht, verliert auch ein gelöschtes Ziel
-- nur diesen Verweis (ON DELETE SET NULL) und steht nach dem Wiederherstellen unter „Ohne Abschnitt“.
CREATE TRIGGER trash_root BEFORE UPDATE ON roadmap_goals FOR EACH ROW
 WHEN (NOT (NEW.section_id IS NULL AND (to_jsonb(OLD) - 'section_id') = (to_jsonb(NEW) - 'section_id')))
 EXECUTE FUNCTION enforce_trash_root();

-- Inhalte eines Vorhabens bzw. Ziels im Papierkorb sind unveränderlich; Löschungen laufen als
-- Kaskade der endgültigen Papierkorb-Löschung.
CREATE FUNCTION enforce_roadmap_parent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; active boolean;
BEGIN
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 row_data := to_jsonb(NEW);
 IF TG_OP = 'UPDATE' THEN
  IF trash_fk_cleanup_allows(TG_TABLE_NAME, to_jsonb(OLD), row_data) THEN RETURN NEW; END IF;
  -- Kaskaden (gelöschter Abschnitt bzw. endgültig gelöschtes Ziel) lösen nur den Verweis.
  IF TG_TABLE_NAME = 'roadmap_goals' AND row_data->>'section_id' IS NULL AND to_jsonb(OLD) - 'section_id' = row_data - 'section_id' THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'roadmap_activity' AND row_data->>'goal_id' IS NULL AND to_jsonb(OLD) - 'goal_id' = row_data - 'goal_id' THEN RETURN NEW; END IF;
 END IF;
 IF TG_ARGV[0] = 'roadmap' THEN
  SELECT deleted_at IS NULL INTO active FROM roadmaps WHERE id = (row_data->>'roadmap_id')::integer FOR SHARE;
 ELSE
  SELECT r.deleted_at IS NULL AND g.deleted_at IS NULL INTO active FROM roadmap_goals g JOIN roadmaps r ON r.id = g.roadmap_id WHERE g.id = (row_data->>'goal_id')::integer;
 END IF;
 IF active IS DISTINCT FROM true THEN RAISE EXCEPTION 'Das Vorhaben bzw. das Ziel liegt im Papierkorb oder ist nicht verfügbar.'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER roadmap_parent BEFORE INSERT OR UPDATE ON roadmap_owners FOR EACH ROW EXECUTE FUNCTION enforce_roadmap_parent('roadmap');
CREATE TRIGGER roadmap_parent BEFORE INSERT OR UPDATE ON roadmap_access FOR EACH ROW EXECUTE FUNCTION enforce_roadmap_parent('roadmap');
CREATE TRIGGER roadmap_parent BEFORE INSERT OR UPDATE ON roadmap_sections FOR EACH ROW EXECUTE FUNCTION enforce_roadmap_parent('roadmap');
CREATE TRIGGER roadmap_parent BEFORE INSERT OR UPDATE ON roadmap_goals FOR EACH ROW EXECUTE FUNCTION enforce_roadmap_parent('roadmap');
CREATE TRIGGER roadmap_parent BEFORE INSERT OR UPDATE ON roadmap_activity FOR EACH ROW EXECUTE FUNCTION enforce_roadmap_parent('roadmap');
CREATE TRIGGER roadmap_parent BEFORE INSERT OR UPDATE ON roadmap_goal_assignees FOR EACH ROW EXECUTE FUNCTION enforce_roadmap_parent('goal');
CREATE TRIGGER roadmap_parent BEFORE INSERT OR UPDATE ON roadmap_goal_steps FOR EACH ROW EXECUTE FUNCTION enforce_roadmap_parent('goal');
CREATE TRIGGER roadmap_parent BEFORE INSERT OR UPDATE ON roadmap_goal_comments FOR EACH ROW EXECUTE FUNCTION enforce_roadmap_parent('goal');

-- Ein Ziel bleibt in seinem Vorhaben und kann nur in dessen Abschnitten liegen.
CREATE FUNCTION enforce_roadmap_goal_section() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND NEW.roadmap_id IS DISTINCT FROM OLD.roadmap_id THEN RAISE EXCEPTION 'Ein Ziel kann nicht in ein anderes Vorhaben verschoben werden.'; END IF;
 IF NEW.section_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM roadmap_sections WHERE id = NEW.section_id AND roadmap_id = NEW.roadmap_id) THEN
  RAISE EXCEPTION 'Der Abschnitt gehört nicht zu diesem Vorhaben.';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER roadmap_goal_section BEFORE INSERT OR UPDATE OF roadmap_id, section_id ON roadmap_goals FOR EACH ROW EXECUTE FUNCTION enforce_roadmap_goal_section();
--> statement-breakpoint
DO $$ DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['roadmaps','roadmap_owners','roadmap_access','roadmap_sections','roadmap_goals','roadmap_goal_assignees','roadmap_goal_steps','roadmap_goal_comments','roadmap_activity','user_roadmap_order'] LOOP
  EXECUTE format('CREATE TRIGGER app_change_insert AFTER INSERT ON %I REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change()', t);
  EXECUTE format('CREATE TRIGGER app_change_update AFTER UPDATE ON %I REFERENCING OLD TABLE AS previous_rows NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change()', t);
  EXECUTE format('CREATE TRIGGER app_change_delete AFTER DELETE ON %I REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change()', t);
 END LOOP;
END $$;
