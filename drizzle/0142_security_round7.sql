-- Security hardening, audit round 7.

-- SEC-16: An unlocked card carried across boards must never land in a lock column (which would
-- leave public_status_id pointing to a status row of the previous board).
CREATE OR REPLACE FUNCTION public.enforce_card_freeze()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE transferable text[] := ARRAY['status_id','position','updated_at','done_since','public_status_id','nextcloud_link','archive_pending','archive_first_failed_at','archive_last_attempt_at','archive_last_error','amendment_seen_at'];
BEGIN
 IF TG_OP='DELETE' AND trash_purge_allows(TG_TABLE_NAME,to_jsonb(OLD)) THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' AND trash_fk_cleanup_allows(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' THEN
  IF OLD.locked_at IS NOT NULL THEN RAISE EXCEPTION 'Diese Karte ist dauerhaft gesperrt.' USING ERRCODE='23514'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND current_setting('orlina.year_transfer', true) = OLD.id::text THEN transferable := array_append(transferable, 'board_id'); END IF;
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
  ELSIF NEW.board_id IS DISTINCT FROM OLD.board_id THEN
   RAISE EXCEPTION 'Eine ungesperrte Karte kann nicht in eine Sperrspalte eines anderen Boards übertragen werden.' USING ERRCODE='23514';
  ELSE NEW.public_status_id:=OLD.public_status_id; END IF;
 ELSE NEW.public_status_id:=NEW.status_id;
 END IF;
 RETURN NEW;
END $function$;
--> statement-breakpoint

-- SEC-18: Sub-TOPs under a confidential main TOP always inherit confidential=true, and marking a
-- main TOP confidential propagates to its active sub-TOPs.
UPDATE meeting_topics c
SET confidential = true
FROM meeting_topics p
WHERE c.parent_id = p.id
  AND p.confidential
  AND NOT c.confidential
  AND c.deleted_at IS NULL
  AND p.deleted_at IS NULL
  AND (c.meeting_id IS NULL OR EXISTS (
    SELECT 1 FROM meetings m JOIN meeting_areas a ON a.id = m.area_id
    WHERE m.id = c.meeting_id AND m.deleted_at IS NULL AND a.deleted_at IS NULL
  ));
--> statement-breakpoint
CREATE FUNCTION inherit_meeting_topic_confidential() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND (OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NOT NULL OR trash_fk_cleanup_allows(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW))) THEN RETURN NEW; END IF;
 IF NEW.parent_id IS NOT NULL AND NOT NEW.confidential THEN
  IF EXISTS(SELECT 1 FROM meeting_topics p WHERE p.id=NEW.parent_id AND p.confidential) THEN
   NEW.confidential:=true;
  END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER meeting_topic_confidential_inherit BEFORE INSERT OR UPDATE ON meeting_topics FOR EACH ROW EXECUTE FUNCTION inherit_meeting_topic_confidential();
--> statement-breakpoint
CREATE FUNCTION propagate_meeting_topic_confidential() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.confidential AND NOT OLD.confidential THEN
  UPDATE meeting_topics SET confidential=true WHERE parent_id=NEW.id AND deleted_at IS NULL AND NOT confidential;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER meeting_topic_confidential_propagate AFTER UPDATE OF confidential ON meeting_topics FOR EACH ROW EXECUTE FUNCTION propagate_meeting_topic_confidential();
--> statement-breakpoint

-- SEC-34: Extend trash_purge_allows for finance_board_owners, cashbook_supplements and resolution
-- tables, validate both OLD and NEW parents on UPDATE in enforce_trash_parent, attach missing
-- trash_parent triggers on child tables, and enforce DELETE in enforce_resolution_parent.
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
 IF old_row ? 'cashbook_id' AND trash_scope_contains(entry,'cashbooks',(old_row->>'cashbook_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'entry_id' AND relation_name = 'cashbook_supplements' THEN
  IF trash_scope_contains(entry,'cashbook_entries',(old_row->>'entry_id')::integer) THEN RETURN true; END IF;
  SELECT cashbook_id INTO parent_id FROM cashbook_entries WHERE id=(old_row->>'entry_id')::integer;
  IF parent_id IS NOT NULL AND trash_scope_contains(entry,'cashbooks',parent_id) THEN RETURN true; END IF;
 END IF;
 IF old_row ? 'board_id' AND (
  (relation_name NOT LIKE 'inventory_%' AND relation_name <> 'finance_board_owners' AND trash_scope_contains(entry,'boards',(old_row->>'board_id')::integer))
  OR (relation_name LIKE 'inventory_%' AND trash_scope_contains(entry,'inventory_boards',(old_row->>'board_id')::integer))
  OR (relation_name = 'finance_board_owners' AND trash_scope_contains(entry,'finance_boards',(old_row->>'board_id')::integer))
 ) THEN RETURN true; END IF;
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
CREATE FUNCTION trash_parent_live(kind text, row_data jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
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
 WHEN 'group' THEN SELECT deleted_at IS NULL INTO active FROM groups WHERE id=(row_data->>'group_id')::integer FOR SHARE;
 WHEN 'board_template' THEN SELECT deleted_at IS NULL INTO active FROM board_templates WHERE id=(row_data->>'template_id')::integer FOR SHARE;
 WHEN 'finance_template' THEN SELECT deleted_at IS NULL INTO active FROM finance_templates WHERE id=(row_data->>'template_id')::integer FOR SHARE;
 END CASE;
 RETURN active;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enforce_trash_parent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; old_data jsonb; active boolean; old_active boolean;
BEGIN
 IF TG_OP='DELETE' THEN row_data:=to_jsonb(OLD); ELSE row_data:=to_jsonb(NEW); END IF;
 IF TG_OP='DELETE' AND trash_purge_allows(TG_TABLE_NAME,row_data) THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' THEN
  old_data:=to_jsonb(OLD);
  IF trash_fk_cleanup_allows(TG_TABLE_NAME,old_data,row_data) THEN RETURN NEW; END IF;
  old_active:=trash_parent_live(TG_ARGV[0],old_data);
  IF old_active IS DISTINCT FROM true THEN RAISE EXCEPTION 'Die zugehörige Ressource liegt im Papierkorb oder ist nicht verfügbar.'; END IF;
 END IF;
 active:=trash_parent_live(TG_ARGV[0],row_data);
 IF TG_OP='DELETE' AND active IS NULL THEN RETURN OLD; END IF;
 IF active IS DISTINCT FROM true THEN RAISE EXCEPTION 'Die zugehörige Ressource liegt im Papierkorb oder ist nicht verfügbar.'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON inventory_defects FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('item');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON inventory_options FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('inventory');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON inventory_numbering FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('inventory');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON inventory_loan_items FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('item');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON inventory_item_categories FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('item');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON inventory_board_owners FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('inventory');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON board_numbering FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('board');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON board_office_statuses FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('board');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON board_owners FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('board');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON board_trigger_assignments FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('board');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON board_trigger_assignees FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('board');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON card_meeting_links FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('card');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON cashbook_supplements FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('entry');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON meeting_result_protocols FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('meeting');
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON finance_board_owners FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('finance_owner');
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enforce_resolution_parent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; old_data jsonb; active boolean; old_active boolean;
BEGIN
 IF TG_OP='DELETE' THEN row_data:=to_jsonb(OLD); ELSE row_data:=to_jsonb(NEW); END IF;
 IF TG_OP='DELETE' AND trash_purge_allows(TG_TABLE_NAME,row_data) THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' THEN
  old_data:=to_jsonb(OLD);
  IF trash_fk_cleanup_allows(TG_TABLE_NAME,old_data,row_data) THEN RETURN NEW; END IF;
  IF TG_ARGV[0]='register' THEN
   SELECT deleted_at IS NULL INTO old_active FROM resolution_registers WHERE id=(old_data->>'register_id')::integer FOR SHARE;
  ELSE
   SELECT r.deleted_at IS NULL AND g.deleted_at IS NULL INTO old_active FROM resolutions r JOIN resolution_registers g ON g.id=r.register_id WHERE r.id=(old_data->>'resolution_id')::integer FOR SHARE OF g;
  END IF;
  IF old_active IS DISTINCT FROM true THEN RAISE EXCEPTION 'Das Beschlussregister bzw. der Beschluss liegt im Papierkorb oder ist nicht verfügbar.'; END IF;
 END IF;
 IF TG_ARGV[0]='register' THEN
  SELECT deleted_at IS NULL INTO active FROM resolution_registers WHERE id=(row_data->>'register_id')::integer FOR SHARE;
 ELSE
  SELECT r.deleted_at IS NULL AND g.deleted_at IS NULL INTO active FROM resolutions r JOIN resolution_registers g ON g.id=r.register_id WHERE r.id=(row_data->>'resolution_id')::integer FOR SHARE OF g;
 END IF;
 IF TG_OP='DELETE' AND active IS NULL THEN RETURN OLD; END IF;
 IF active IS DISTINCT FROM true THEN RAISE EXCEPTION 'Das Beschlussregister bzw. der Beschluss liegt im Papierkorb oder ist nicht verfügbar.'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER resolution_parent ON resolutions;
DROP TRIGGER resolution_parent ON resolution_register_access;
DROP TRIGGER resolution_parent ON resolution_activity;
CREATE TRIGGER resolution_parent BEFORE INSERT OR UPDATE OR DELETE ON resolutions FOR EACH ROW EXECUTE FUNCTION enforce_resolution_parent('register');
CREATE TRIGGER resolution_parent BEFORE INSERT OR UPDATE OR DELETE ON resolution_register_access FOR EACH ROW EXECUTE FUNCTION enforce_resolution_parent('register');
CREATE TRIGGER resolution_parent BEFORE INSERT OR UPDATE OR DELETE ON resolution_activity FOR EACH ROW EXECUTE FUNCTION enforce_resolution_parent('resolution');
