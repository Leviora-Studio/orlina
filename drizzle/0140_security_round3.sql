-- Security hardening, audit round 3.

-- ORL-SEC-012: A finance overview is closed after comparing live and actual expenses in one
-- transaction that holds its row FOR UPDATE. Every change below a finance overview first waits
-- for that row (FOR KEY SHARE) and then re-reads its closed state, so no plan item, source or
-- account change can slip in between the comparison and the commit of closed_at.
CREATE OR REPLACE FUNCTION enforce_closed_parent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; old_data jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN row_data := to_jsonb(OLD); ELSE row_data := to_jsonb(NEW); END IF;
  IF TG_OP = 'DELETE' AND trash_purge_allows(TG_TABLE_NAME, row_data) THEN RETURN OLD; END IF;
  IF TG_OP = 'UPDATE' THEN old_data := to_jsonb(OLD); END IF;
  IF TG_ARGV[0] = 'finance' THEN
    PERFORM 1 FROM finance_boards
      WHERE id = (row_data->>TG_ARGV[1])::integer OR id = (old_data->>TG_ARGV[1])::integer
      ORDER BY id FOR KEY SHARE;
  END IF;
  IF closed_resource(TG_ARGV[0], (row_data->>TG_ARGV[1])::integer)
     OR (old_data IS NOT NULL AND closed_resource(TG_ARGV[0], (old_data->>TG_ARGV[1])::integer)) THEN
    RAISE EXCEPTION 'Dieser Bereich ist für das Haushaltsjahr gesperrt und kann nicht mehr geändert werden.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- ORL-SEC-013: Working files of a cashbook in the recycle bin cannot be added or changed.
-- Deletion is left to the existing cascades (entry/cashbook purge) and the app checks.
CREATE FUNCTION enforce_working_file_parent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE active boolean;
BEGIN
  SELECT b.deleted_at IS NULL INTO active
    FROM cashbook_entries e JOIN cashbooks b ON b.id = e.cashbook_id
    WHERE e.id = NEW.entry_id
    FOR SHARE OF b;
  IF active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Die zugehörige Ressource liegt im Papierkorb oder ist nicht verfügbar.';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE ON cashbook_working_files FOR EACH ROW EXECUTE FUNCTION enforce_working_file_parent();
--> statement-breakpoint

-- ORL-SEC-004: A withdrawn application can never be locked (approved/rejected for good).
ALTER TABLE cards ADD CONSTRAINT cards_locked_not_withdrawn CHECK (locked_at IS NULL OR withdrawn_at IS NULL);
--> statement-breakpoint

-- ORL-SEC-015: Document verification looks up candidate prefixes by length and the current
-- decision hash per attachment; without indexes every check scanned the whole history.
CREATE INDEX application_versions_pdf_length ON application_versions (pdf_length);
--> statement-breakpoint
CREATE INDEX decision_hashes_length ON decision_hashes (length);
--> statement-breakpoint
CREATE INDEX decision_hashes_attachment ON decision_hashes (attachment_id, id);
--> statement-breakpoint

-- Found while testing round 3: rows with non-integer primary keys (card_budget_positions uses
-- UUIDs) made the scoped purge cast fail, so whole boards with budget positions could not be
-- purged. Only integer IDs are compared against the purge scope; nested IFs keep the cast guarded.
CREATE OR REPLACE FUNCTION public.trash_purge_allows(relation_name text, old_row jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE entry trash_entries; parameter text;
BEGIN
 parameter:=current_setting('orlina.trash_purge',true);
 IF parameter IS NULL OR parameter !~ '^[0-9]+$' THEN RETURN false; END IF;
 SELECT * INTO entry FROM trash_entries WHERE id=parameter::integer AND state='trashed';
 IF NOT FOUND THEN RETURN false; END IF;
 IF jsonb_typeof(old_row->'id') = 'number' THEN
  IF (old_row->>'id')::numeric BETWEEN 1 AND 2147483647 THEN
   IF trash_scope_contains(entry,relation_name,(old_row->>'id')::integer) THEN RETURN true; END IF;
  END IF;
 END IF;
 IF old_row ? 'card_id' AND trash_scope_contains(entry,'cards',(old_row->>'card_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'cashbook_id' AND trash_scope_contains(entry,'cashbooks',(old_row->>'cashbook_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'board_id' AND (trash_scope_contains(entry,'boards',(old_row->>'board_id')::integer) OR relation_name LIKE 'inventory_%' AND trash_scope_contains(entry,'inventory_boards',(old_row->>'board_id')::integer)) THEN RETURN true; END IF;
 IF old_row ? 'item_id' AND trash_scope_contains(entry,'inventory_items',(old_row->>'item_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'group_id' AND trash_scope_contains(entry,'groups',(old_row->>'group_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'topic_id' AND trash_scope_contains(entry,'meeting_topics',(old_row->>'topic_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'area_id' AND trash_scope_contains(entry,'meeting_areas',(old_row->>'area_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'meeting_id' AND trash_scope_contains(entry,'meetings',(old_row->>'meeting_id')::integer) THEN RETURN true; END IF;
 RETURN false;
END $function$;
