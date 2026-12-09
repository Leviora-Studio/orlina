-- Transaction-local settings used by the recycle bin and fiscal year guards are renamed from
-- gremio.* to orlina.* (gremio.trash_move/_restore/_purge, gremio.year_transfer/_move/_remove).
-- They exist only inside a single transaction (set_config(..., true)), so nothing is stored
-- under the old names. This migration recreates every function that reads them with the
-- definition it had after migration 0126, changing only the setting names. The application
-- code sets the new names from this release on.
CREATE OR REPLACE FUNCTION public.cashbook_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
 IF TG_OP='DELETE' AND TG_TABLE_NAME='cashbook_activity' AND current_setting('orlina.year_remove', true) = OLD.cashbook_id::text
    AND NOT EXISTS (SELECT 1 FROM cashbook_entries WHERE cashbook_id = OLD.cashbook_id) THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' AND current_setting('orlina.year_move', true) = coalesce(to_jsonb(OLD)->>'entry_id', (to_jsonb(OLD)->>'id'))
    AND (to_jsonb(NEW)-'cashbook_id') = (to_jsonb(OLD)-'cashbook_id') THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' AND trash_purge_allows(TG_TABLE_NAME,to_jsonb(OLD)) THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' AND trash_fk_cleanup_allows(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Kassenbuchdaten dürfen nicht gelöscht werden.'; END IF;
 IF TG_TABLE_NAME='cashbook_activity' THEN RAISE EXCEPTION 'Der Kassenbuchverlauf ist unveränderlich.'; END IF;
 IF OLD.state='posted' THEN
  IF (to_jsonb(NEW)-ARRAY['office_done','booking_date','revision','flagged_at','flagged_by','flag_reason','flag_resolved_at','flag_resolved_by']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['office_done','booking_date','revision','flagged_at','flagged_by','flag_reason','flag_resolved_at','flag_resolved_by']) OR (OLD.booking_date IS NOT NULL AND NEW.booking_date IS DISTINCT FROM OLD.booking_date) THEN RAISE EXCEPTION 'Gebuchte Werte sind unveränderlich. Bitte Korrekturbuchung anlegen.'; END IF;
 END IF;
 RETURN NEW;
END $function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cashbook_submitted_freeze()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
 IF current_setting('orlina.year_move', true) = OLD.id::text AND (to_jsonb(NEW)-'cashbook_id') = (to_jsonb(OLD)-'cashbook_id') THEN RETURN NEW; END IF;
 IF OLD.state='submitted' THEN
  IF (to_jsonb(NEW)-ARRAY['state','revision','files','first_signed_at','second_signed_at','authorized_at','booking_number']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['state','revision','files','first_signed_at','second_signed_at','authorized_at','booking_number']) THEN RAISE EXCEPTION 'Vorgelegte Vorgänge sind bis zur begründeten Rückgabe gesperrt.'; END IF;
 END IF;
 IF OLD.state='submitted' AND NEW.state<>'posted' AND NEW.authorized_at IS DISTINCT FROM OLD.authorized_at THEN RAISE EXCEPTION 'Der Anweisungszeitpunkt wird erst beim Buchen gesetzt.'; END IF;
 IF NEW.state='submitted' AND (NEW.first_signed_at IS NULL OR NEW.second_signer_id IS NULL) THEN RAISE EXCEPTION 'Vorlegen erfordert erste Unterschrift und zweite Person.'; END IF;
 IF OLD.state='submitted' AND NEW.state='posted' AND (NEW.first_signed_at IS NULL OR NEW.second_signed_at IS NULL) THEN RAISE EXCEPTION 'Anweisen erfordert beide Unterschriften.'; END IF;
 RETURN NEW;
END $function$
;
--> statement-breakpoint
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
  ELSE NEW.public_status_id:=OLD.public_status_id; END IF;
 ELSE NEW.public_status_id:=NEW.status_id;
 END IF;
 RETURN NEW;
END $function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.enforce_trash_root()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE entry trash_entries; parameter text; matching boolean;
BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.deleted_at IS NOT NULL AND NOT trash_purge_allows(TG_TABLE_NAME,to_jsonb(OLD)) THEN RAISE EXCEPTION 'Dieser Eintrag liegt im Papierkorb. Bitte endgültig über den Papierkorb löschen.'; END IF;
  RETURN OLD;
 END IF;
 IF trash_fk_cleanup_allows(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NULL THEN RETURN NEW; END IF;
 IF (to_jsonb(OLD)-'deleted_at') IS DISTINCT FROM (to_jsonb(NEW)-'deleted_at') THEN RAISE EXCEPTION 'Einträge im Papierkorb dürfen nicht verändert werden.'; END IF;
 parameter:=current_setting(CASE WHEN NEW.deleted_at IS NULL THEN 'orlina.trash_restore' ELSE 'orlina.trash_move' END,true);
 IF parameter IS NULL OR parameter !~ '^[0-9]+$' THEN RAISE EXCEPTION 'Papierkorb-Aktion erforderlich.'; END IF;
 SELECT * INTO entry FROM trash_entries WHERE id=parameter::integer AND state='trashed';
 matching:=FOUND AND ((trash_kind_table(entry.kind)=TG_TABLE_NAME AND entry.entity_id=OLD.id) OR (entry.kind='inventory' AND TG_TABLE_NAME='boards' AND (entry.context->'boards') @> jsonb_build_array(OLD.id)));
 IF NOT matching OR (NEW.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM entry.deleted_at) THEN RAISE EXCEPTION 'Ungültige Papierkorb-Aktion.'; END IF;
 RETURN NEW;
END $function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.trash_fk_cleanup_allows(relation_name text, old_row jsonb, new_row jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE entry trash_entries; parameter text; fk record; allowed_columns text[]:=ARRAY[]::text[];
BEGIN
 parameter:=current_setting('orlina.trash_purge',true);
 IF parameter IS NULL OR parameter !~ '^[0-9]+$' THEN RETURN false; END IF;
 SELECT * INTO entry FROM trash_entries WHERE id=parameter::integer AND state='trashed';
 IF NOT FOUND THEN RETURN false; END IF;
 FOR fk IN SELECT a.attname AS column_name,target.relname AS target_table FROM pg_constraint c JOIN pg_class target ON target.oid=c.confrelid JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1] WHERE c.conrelid=to_regclass(relation_name) AND c.contype='f' AND (c.confdeltype='n' OR (relation_name IN ('locations','feedback_areas') AND old_row->>'deleted_at' IS NOT NULL AND c.confdeltype='r')) AND cardinality(c.conkey)=1 LOOP
  IF old_row->>fk.column_name IS NOT NULL AND new_row->fk.column_name='null'::jsonb AND trash_scope_contains(entry,fk.target_table,(old_row->>fk.column_name)::integer) THEN allowed_columns:=array_append(allowed_columns,fk.column_name); END IF;
 END LOOP;
 IF relation_name='meeting_topics' AND old_row->>'parent_id' IS NOT NULL AND trash_scope_contains(entry,'meeting_topics',(old_row->>'parent_id')::integer) AND old_row->'confidential'='false'::jsonb AND new_row->'confidential'='true'::jsonb AND old_row-'confidential'=new_row-'confidential' THEN RETURN true; END IF;
 RETURN cardinality(allowed_columns)>0 AND (old_row-allowed_columns)=(new_row-allowed_columns);
END $function$
;
--> statement-breakpoint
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
 IF old_row ? 'id' AND trash_scope_contains(entry,relation_name,(old_row->>'id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'card_id' AND trash_scope_contains(entry,'cards',(old_row->>'card_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'cashbook_id' AND trash_scope_contains(entry,'cashbooks',(old_row->>'cashbook_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'board_id' AND (trash_scope_contains(entry,'boards',(old_row->>'board_id')::integer) OR relation_name LIKE 'inventory_%' AND trash_scope_contains(entry,'inventory_boards',(old_row->>'board_id')::integer)) THEN RETURN true; END IF;
 IF old_row ? 'item_id' AND trash_scope_contains(entry,'inventory_items',(old_row->>'item_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'group_id' AND trash_scope_contains(entry,'groups',(old_row->>'group_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'topic_id' AND trash_scope_contains(entry,'meeting_topics',(old_row->>'topic_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'area_id' AND trash_scope_contains(entry,'meeting_areas',(old_row->>'area_id')::integer) THEN RETURN true; END IF;
 IF old_row ? 'meeting_id' AND trash_scope_contains(entry,'meetings',(old_row->>'meeting_id')::integer) THEN RETURN true; END IF;
 RETURN false;
END $function$
;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE prosrc ~ 'gremio\.(trash|year)_') THEN
    RAISE EXCEPTION 'A function still reads a gremio.* setting';
  END IF;
END $$;
