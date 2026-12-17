-- ORL-SEC-16: Prevent the automatic public "Sonstiges" TOP from being marked confidential.
UPDATE meeting_topics SET confidential = false WHERE is_miscellaneous AND confidential;
ALTER TABLE meeting_topics DROP CONSTRAINT meeting_topics_miscellaneous_check;
ALTER TABLE meeting_topics ADD CONSTRAINT meeting_topics_miscellaneous_check CHECK (not is_miscellaneous or (meeting_id is not null and parent_id is null and section = 'public' and not confidential and not is_finance_topic and not is_finance_item));
--> statement-breakpoint
-- ORL-SEC-28: Guard nullable group_id in trash_parent_live and enforce group trash parent on archive_access.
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
 END CASE;
 RETURN active;
END $$;
--> statement-breakpoint
CREATE TRIGGER trash_parent BEFORE INSERT OR UPDATE OR DELETE ON archive_access FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent('group');
