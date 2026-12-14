-- Immutable file audit log (card attachments and inventory attachments) and an
-- append-only card activity history. Every internal or public file mutation writes
-- one row in the same transaction as the file change. Rows can never be updated or
-- deleted, except
--  * through the existing scoped recycle-bin purge (orlina.trash_purge) of a whole
--    board or inventory (admin-level containers), and
--  * ON DELETE SET NULL of card_id / item_id when the card or item row is finally
--    deleted (only that column, only when the parent row is gone). The log row
--    itself survives with card_ref/item_ref, a label snapshot and the board ids, so
--    deleting a single card or item never erases its file history, and
--  * for card_activity: the FK cascade of its finally deleted card and
--    ON DELETE SET NULL of a user row that no longer exists.
-- The file id, loan id, board ids and acting user are stored as plain integers, so
-- deleting a file, loan, board or user never changes a log row.
CREATE TABLE "file_audit_log" (
  "id" serial PRIMARY KEY,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "card_id" integer REFERENCES "cards"("id") ON DELETE SET NULL,
  "card_ref" integer,
  "card_label" text,
  "card_number" text,
  "item_id" integer REFERENCES "inventory_items"("id") ON DELETE SET NULL,
  "item_ref" integer,
  "item_label" text,
  "loan_id" integer,
  "board_id" integer,
  "inventory_board_id" integer,
  "file_table" text NOT NULL,
  "file_id" integer,
  "action" text NOT NULL,
  "actor_kind" text NOT NULL,
  "actor_user_id" integer,
  "actor_name" text,
  "filename" text,
  "kind" text,
  "upload_purpose" text,
  "folder_id" integer,
  "folder_name" text,
  "size" bigint,
  "mime" text,
  "sha256" text,
  "storage_path" text,
  "details" jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT "file_audit_log_file_table" CHECK ("file_table" IN ('attachments','inventory_attachments')),
  CONSTRAINT "file_audit_log_actor_kind" CHECK ("actor_kind" IN ('user','system','public')),
  CONSTRAINT "file_audit_log_actor_user" CHECK (("actor_kind" = 'user') = ("actor_user_id" IS NOT NULL)),
  CONSTRAINT "file_audit_log_sha256" CHECK ("sha256" IS NULL OR "sha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "file_audit_log_action" CHECK ("action" IN (
    'upload','replace','trash','restore','purge','delete','rename','move','rename_move','folder_create',
    'edit_new','edit_replace','sign_new','sign_replace','instruction_create',
    'decision_create','decision_replace','generate','reclassify'))
);
--> statement-breakpoint
CREATE INDEX "file_audit_log_card_idx" ON "file_audit_log" ("card_id","id");
--> statement-breakpoint
CREATE INDEX "file_audit_log_card_ref_idx" ON "file_audit_log" ("card_ref","id");
--> statement-breakpoint
CREATE INDEX "file_audit_log_board_idx" ON "file_audit_log" ("board_id","id") WHERE "card_id" IS NULL;
--> statement-breakpoint
CREATE INDEX "file_audit_log_inventory_board_idx" ON "file_audit_log" ("inventory_board_id","id") WHERE "item_id" IS NULL;
--> statement-breakpoint
CREATE INDEX "file_audit_log_item_idx" ON "file_audit_log" ("item_id","id");
--> statement-breakpoint
CREATE INDEX "file_audit_log_file_idx" ON "file_audit_log" ("file_table","file_id","id");
--> statement-breakpoint
-- Whole-inventory purge: log rows only carry the inventory board id as a plain
-- snapshot (inventory_board_id), which trash_purge_allows does not know.
CREATE FUNCTION file_audit_purge_allows(old_row jsonb) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE entry trash_entries; parameter text;
BEGIN
 IF old_row->>'inventory_board_id' IS NULL THEN RETURN false; END IF;
 parameter:=current_setting('orlina.trash_purge',true);
 IF parameter IS NULL OR parameter !~ '^[0-9]+$' THEN RETURN false; END IF;
 SELECT * INTO entry FROM trash_entries WHERE id=parameter::integer AND state='trashed';
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN trash_scope_contains(entry,'inventory_boards',(old_row->>'inventory_board_id')::integer);
END $$;
--> statement-breakpoint
-- TG_ARGV entries: 'cascade:<column>:<table>' (parent whose final deletion may cascade)
-- and 'setnull:<column>:<table>' (FK whose ON DELETE SET NULL may clear the column).
CREATE FUNCTION enforce_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE spec text; mode text; col text; tbl text; ref text; gone boolean; cleared text[]:=ARRAY[]::text[];
BEGIN
 IF TG_OP='DELETE' THEN
  IF trash_purge_allows(TG_TABLE_NAME,to_jsonb(OLD)) THEN RETURN OLD; END IF;
  IF TG_TABLE_NAME='file_audit_log' AND file_audit_purge_allows(to_jsonb(OLD)) THEN RETURN OLD; END IF;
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
--> statement-breakpoint
CREATE FUNCTION enforce_append_only_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION '% ist unveränderlich.', TG_TABLE_NAME USING ERRCODE='23514';
END $$;
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON "file_audit_log" FOR EACH ROW EXECUTE FUNCTION enforce_append_only('setnull:card_id:cards','setnull:item_id:inventory_items');
--> statement-breakpoint
CREATE TRIGGER append_only_truncate BEFORE TRUNCATE ON "file_audit_log" FOR EACH STATEMENT EXECUTE FUNCTION enforce_append_only_truncate();
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON "card_activity" FOR EACH ROW EXECUTE FUNCTION enforce_append_only('cascade:card_id:cards','setnull:user_id:users');
--> statement-breakpoint
CREATE TRIGGER append_only_truncate BEFORE TRUNCATE ON "card_activity" FOR EACH STATEMENT EXECUTE FUNCTION enforce_append_only_truncate();
--> statement-breakpoint
CREATE TRIGGER app_change_insert AFTER INSERT ON "file_audit_log" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_delete AFTER DELETE ON "file_audit_log" REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
