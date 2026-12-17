-- Security hardening, audit round 10.

-- ORL-AUD-05: Enforce at DB level that cards.status_id always belongs to cards.board_id.
ALTER TABLE "cards" ADD CONSTRAINT "cards_status_same_board_fk" FOREIGN KEY ("board_id", "status_id") REFERENCES "public"."board_statuses"("board_id", "id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint

-- ORL-AUD-26: Cache Word template metadata on meeting_areas so settings page GET does not synchronously decompress/parse .docx files.
ALTER TABLE "meeting_areas" ADD COLUMN "word_template_info" jsonb;
--> statement-breakpoint

-- ORL-AUD-19 & ORL-AUD-20: Extend trash_purge_allows and trash_parent_live for cashbook_working_files,
-- email_confirmation_settings, and application_replacements; replace cashbook_working_files trigger;
-- enforce closed_parent/trash_parent on email_confirmation_settings and application_replacements;
-- check OLD.fiscal_year_id in enforce_fiscal_year_archive; and enforce group trash parent on grant tables.
CREATE OR REPLACE FUNCTION public.trash_purge_allows(relation_name text, old_row jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE entry trash_entries; parameter text; parent_id integer;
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
 IF old_row ? 'old_card_id' AND trash_scope_contains(entry,'cards',(old_row->>'old_card_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'new_card_id' AND trash_scope_contains(entry,'cards',(old_row->>'new_card_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'cashbook_id' AND trash_scope_contains(entry,'cashbooks',(old_row->>'cashbook_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'entry_id' AND relation_name IN ('cashbook_supplements', 'cashbook_working_files') THEN
  IF trash_scope_contains(entry,'cashbook_entries',(old_row->>'entry_id')::integer) THEN RETURN true; END IF;
  SELECT cashbook_id INTO parent_id FROM cashbook_entries WHERE id=(old_row->>'entry_id')::integer;
  IF parent_id IS NOT NULL AND trash_scope_contains(entry,'cashbooks',parent_id) THEN RETURN true; END IF;
 END IF;
 IF old_row ? 'board_id' AND (
  (relation_name NOT LIKE 'inventory_%' AND relation_name <> 'finance_board_owners' AND trash_scope_contains(entry,'boards',(old_row->>'board_id')::integer))
  OR (relation_name LIKE 'inventory_%' AND trash_scope_contains(entry,'inventory_boards',(old_row->>'board_id')::integer))
  OR (relation_name = 'finance_board_owners' AND trash_scope_contains(entry,'finance_boards',(old_row->>'board_id')::integer))
 ) THEN RETURN true; END IF;
 IF old_row ? 'inventory_board_id' AND trash_scope_contains(entry,'inventory_boards',(old_row->>'inventory_board_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'finance_board_id' AND trash_scope_contains(entry,'finance_boards',(old_row->>'finance_board_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'item_id' AND trash_scope_contains(entry,'inventory_items',(old_row->>'item_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'group_id' AND trash_scope_contains(entry,'groups',(old_row->>'group_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'topic_id' AND trash_scope_contains(entry,'meeting_topics',(old_row->>'topic_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'area_id' AND trash_scope_contains(entry,'meeting_areas',(old_row->>'area_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'meeting_id' AND trash_scope_contains(entry,'meetings',(old_row->>'meeting_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'register_id' AND trash_scope_contains(entry,'resolution_registers',(old_row->>'register_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'resolution_id' AND trash_scope_contains(entry,'resolutions',(old_row->>'resolution_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'resolution_id' THEN
  SELECT register_id INTO parent_id FROM resolutions WHERE id=(old_row->>'resolution_id')::integer;
  IF parent_id IS NOT NULL AND trash_scope_contains(entry,'resolution_registers',parent_id) THEN RETURN true; END IF;
 END IF;
 RETURN false;
END $function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION trash_parent_live(kind text, row_data jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE active boolean := true;
BEGIN
 CASE kind
 WHEN 'board' THEN active:=trash_live_board((row_data->>'board_id')::integer);
 WHEN 'card' THEN active:=trash_live_card((row_data->>'card_id')::integer);
 WHEN 'inventory' THEN SELECT deleted_at IS NULL INTO active FROM inventory_boards WHERE id=(row_data->>'board_id')::integer FOR SHARE;
 WHEN 'item' THEN SELECT b.deleted_at IS NULL INTO active FROM inventory_items i JOIN inventory_boards b ON b.id=i.board_id WHERE i.id=(row_data->>'item_id')::integer FOR SHARE OF b;
 WHEN 'cashbook' THEN SELECT deleted_at IS NULL INTO active FROM cashbooks WHERE id=(row_data->>'cashbook_id')::integer FOR SHARE;
 WHEN 'entry' THEN SELECT b.deleted_at IS NULL INTO active FROM cashbook_entries e JOIN cashbooks b ON b.id=e.cashbook_id WHERE e.id=(row_data->>'entry_id')::integer FOR SHARE OF b;
 WHEN 'finance' THEN SELECT deleted_at IS NULL INTO active FROM finance_boards WHERE id=(row_data->>'finance_board_id')::integer FOR SHARE;
 WHEN 'finance_owner' THEN SELECT deleted_at IS NULL INTO active FROM finance_boards WHERE id=(row_data->>'board_id')::integer FOR SHARE;
 WHEN 'meeting_area' THEN SELECT deleted_at IS NULL INTO active FROM meeting_areas WHERE id=(row_data->>'area_id')::integer FOR SHARE;
 WHEN 'meeting' THEN IF row_data->>'meeting_id' IS NOT NULL THEN active:=trash_live_meeting((row_data->>'meeting_id')::integer); END IF;
 WHEN 'topic' THEN active:=trash_live_topic((row_data->>'topic_id')::integer);
 WHEN 'group' THEN IF row_data->>'group_id' IS NOT NULL THEN SELECT deleted_at IS NULL INTO active FROM groups WHERE id=(row_data->>'group_id')::integer FOR SHARE; END IF;
 WHEN 'board_template' THEN SELECT deleted_at IS NULL INTO active FROM board_templates WHERE id=(row_data->>'template_id')::integer FOR SHARE;
 WHEN 'finance_template' THEN SELECT deleted_at IS NULL INTO active FROM finance_templates WHERE id=(row_data->>'template_id')::integer FOR SHARE;
 WHEN 'email_confirmation' THEN
  IF row_data->>'board_id' IS NOT NULL THEN active:=trash_live_board((row_data->>'board_id')::integer);
  ELSIF row_data->>'inventory_board_id' IS NOT NULL THEN SELECT deleted_at IS NULL INTO active FROM inventory_boards WHERE id=(row_data->>'inventory_board_id')::integer FOR SHARE;
  ELSE active:=false;
  END IF;
 WHEN 'replacement' THEN active:=trash_live_card((row_data->>'old_card_id')::integer) AND trash_live_card((row_data->>'new_card_id')::integer);
 END CASE;
 RETURN active;
END $$;
--> statement-breakpoint
DROP TRIGGER trash_parent ON cashbook_working_files;
DROP FUNCTION enforce_working_file_parent();
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON cashbook_working_files FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('entry');
--> statement-breakpoint
CREATE TRIGGER closed_parent BEFORE INSERT OR UPDATE OR DELETE ON email_confirmation_settings FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('board', 'board_id');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON email_confirmation_settings FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('email_confirmation');
--> statement-breakpoint
CREATE TRIGGER closed_parent_old BEFORE INSERT OR UPDATE OR DELETE ON application_replacements FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'old_card_id');
CREATE TRIGGER closed_parent_new BEFORE INSERT OR UPDATE OR DELETE ON application_replacements FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent('card', 'new_card_id');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON application_replacements FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('replacement');
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enforce_fiscal_year_archive() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE archived boolean;
BEGIN
  IF TG_TABLE_NAME = 'fiscal_years' THEN
    IF OLD.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Ein archiviertes Haushaltsjahr ist unveränderlich.'; END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.fiscal_year_id IS NOT NULL THEN
    SELECT archived_at IS NOT NULL INTO archived FROM fiscal_years WHERE id = OLD.fiscal_year_id;
    IF archived THEN RAISE EXCEPTION 'Ein archiviertes Haushaltsjahr ist unveränderlich.'; END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.fiscal_year_id IS NOT NULL THEN
    SELECT archived_at IS NOT NULL INTO archived FROM fiscal_years WHERE id = NEW.fiscal_year_id;
    IF archived THEN RAISE EXCEPTION 'Ein archiviertes Haushaltsjahr ist unveränderlich.'; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER trash_parent_group BEFORE INSERT OR UPDATE OR DELETE ON cashbook_access FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('group');
CREATE TRIGGER trash_parent_group BEFORE INSERT OR UPDATE OR DELETE ON finance_board_access FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('group');
CREATE TRIGGER trash_parent_group BEFORE INSERT OR UPDATE OR DELETE ON resolution_register_access FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('group');
CREATE TRIGGER trash_parent_group BEFORE INSERT OR UPDATE OR DELETE ON board_access FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('group');
CREATE TRIGGER trash_parent_group BEFORE INSERT OR UPDATE OR DELETE ON inventory_board_access FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('group');
CREATE TRIGGER trash_parent_group BEFORE INSERT OR UPDATE OR DELETE ON meeting_area_access FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('group');
