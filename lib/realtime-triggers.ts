// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/** Minimal queryable interface (pg.Pool or pg.PoolClient), free of app env imports so CLI migrations work standalone. */
export type TriggerQueryClient = {
  query: (sql: string) => Promise<unknown>;
};

export const CARD_CHANGE_TRIGGER_SQL = `
  CREATE OR REPLACE FUNCTION notify_card_change() RETURNS trigger AS $fn$
  DECLARE
    rec record;
    v_board int;
    v_card int;
    v_public boolean := false;
    v_is_feedback boolean := false;
    v_locked boolean := false;
    v_has_lock_col boolean := false;
    v_att_field text;
    v_att_fields jsonb;
  BEGIN
    IF (TG_OP = 'DELETE') THEN rec := OLD; ELSE rec := NEW; END IF;
    IF TG_TABLE_NAME = 'cards' THEN
      v_board := rec.board_id;
      v_card := rec.id;
      v_is_feedback := EXISTS (SELECT 1 FROM feedback_submissions fs WHERE fs.card_id = v_card);
      IF TG_OP = 'UPDATE' THEN
        IF v_is_feedback THEN
          v_public :=
            OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
            OR OLD.public_status_id IS DISTINCT FROM NEW.public_status_id;
          IF NOT v_public AND OLD.number IS DISTINCT FROM NEW.number THEN
            v_public := EXISTS (SELECT 1 FROM board_card_fields f WHERE f.board_id = NEW.board_id AND f.field_key = 'number' AND f.visible);
          END IF;
          IF NOT v_public AND OLD.applicant_note IS DISTINCT FROM NEW.applicant_note THEN
            v_public := EXISTS (SELECT 1 FROM board_card_fields f WHERE f.board_id = NEW.board_id AND f.field_key = 'applicant_note' AND f.visible);
          END IF;
        ELSE
          v_public :=
            OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
            OR OLD.public_status_id IS DISTINCT FROM NEW.public_status_id
            OR OLD.locked_at IS DISTINCT FROM NEW.locked_at
            OR OLD.title IS DISTINCT FROM NEW.title
            OR OLD.resubmitted_at IS DISTINCT FROM NEW.resubmitted_at
            OR OLD.withdrawn_at IS DISTINCT FROM NEW.withdrawn_at
            OR OLD.withdrawal_reason IS DISTINCT FROM NEW.withdrawal_reason
            OR OLD.amended_at IS DISTINCT FROM NEW.amended_at
            OR OLD.archived_at IS DISTINCT FROM NEW.archived_at;
          IF NOT v_public AND OLD.applicant IS DISTINCT FROM NEW.applicant THEN
            v_public := EXISTS (SELECT 1 FROM board_card_fields f WHERE f.board_id = NEW.board_id AND f.field_key = 'applicant' AND f.visible);
          END IF;
          IF NOT v_public AND OLD.number IS DISTINCT FROM NEW.number THEN
            v_public := EXISTS (SELECT 1 FROM board_card_fields f WHERE f.board_id = NEW.board_id AND f.field_key = 'number' AND f.visible);
          END IF;
          IF NOT v_public AND OLD.applicant_note IS DISTINCT FROM NEW.applicant_note THEN
            v_public := EXISTS (SELECT 1 FROM board_card_fields f WHERE f.board_id = NEW.board_id AND f.field_key = 'applicant_note' AND f.visible);
          END IF;
          IF NOT v_public AND OLD.application_decision IS DISTINCT FROM NEW.application_decision THEN
            v_public := (OLD.locked_at IS NOT NULL OR NEW.locked_at IS NOT NULL);
          END IF;
          IF NOT v_public AND OLD.approved_amount IS DISTINCT FROM NEW.approved_amount THEN
            IF EXISTS (SELECT 1 FROM board_card_fields f WHERE f.board_id = NEW.board_id AND f.field_key = 'approved_amount' AND f.visible) THEN
              IF OLD.locked_at IS NOT NULL OR NEW.locked_at IS NOT NULL THEN
                v_public := true;
              ELSE
                SELECT EXISTS (
                  SELECT 1 FROM board_statuses s JOIN boards b ON b.id = s.board_id
                  WHERE s.board_id = NEW.board_id AND b.is_application_board AND s.is_lock_column
                ) INTO v_has_lock_col;
                v_public := NOT v_has_lock_col;
              END IF;
            END IF;
          END IF;
        END IF;
      ELSE
        v_public := true;
      END IF;
    ELSIF TG_TABLE_NAME = 'attachments' THEN
      v_card := rec.card_id;
      SELECT c.board_id, c.locked_at IS NOT NULL, b.attachment_fields
        INTO v_board, v_locked, v_att_fields
        FROM cards c JOIN boards b ON b.id = c.board_id
        WHERE c.id = rec.card_id;
      IF v_board IS NULL THEN RETURN rec; END IF;
      v_is_feedback := EXISTS (SELECT 1 FROM feedback_submissions fs WHERE fs.card_id = v_card);
      IF NOT v_is_feedback AND (
        TG_OP <> 'UPDATE'
        OR OLD.filename IS DISTINCT FROM NEW.filename
        OR OLD.kind IS DISTINCT FROM NEW.kind
        OR OLD.upload_purpose IS DISTINCT FROM NEW.upload_purpose
        OR OLD.path IS DISTINCT FROM NEW.path
        OR OLD.size IS DISTINCT FROM NEW.size
      ) THEN
        IF rec.kind <> 'student_card' AND rec.upload_purpose IS DISTINCT FROM 'instruction' THEN
          IF rec.kind IN ('finance_request', 'annex_a', 'annex_b', 'previous_version') THEN
            v_att_field := CASE WHEN rec.kind = 'previous_version' THEN 'finance_request' ELSE rec.kind END;
            v_public := EXISTS (SELECT 1 FROM board_card_fields f WHERE f.board_id = v_board AND f.field_key = v_att_field AND f.visible);
          ELSIF rec.kind = 'decision' THEN
            v_public := v_locked AND EXISTS (SELECT 1 FROM board_card_fields f WHERE f.board_id = v_board AND f.field_key = 'finance_request' AND f.visible);
          ELSIF rec.kind = 'other' THEN
            IF rec.upload_purpose = 'receipt' THEN
              v_public := v_att_fields IS NULL OR v_att_fields ? 'receipts';
            ELSE
              v_public := EXISTS (SELECT 1 FROM board_card_fields f WHERE f.board_id = v_board AND f.field_key = 'other_pdfs' AND f.visible);
            END IF;
          END IF;
        END IF;
      END IF;
    END IF;
    PERFORM pg_notify(
      'card_change',
      json_build_object('boardId', v_board, 'cardId', v_card, 'publicCard', coalesce(v_public, false))::text
    );
    RETURN rec;
  END;
  $fn$ LANGUAGE plpgsql;
`;

export const INVENTORY_CHANGE_TRIGGER_SQL = `
  CREATE OR REPLACE FUNCTION notify_inventory_change() RETURNS trigger AS $fn$
  DECLARE rec record; v_board int; v_loan int; v_loan_status text;
    v_public_board boolean := false;
    v_public_loan boolean := false;
    internal_item text[] := ARRAY['number','location_id','loan_status_id','price','purchase_date','vendor','serial_number','condition_note','notes','updated_at','creator_user_id'];
    internal_loan text[] := ARRAY['notes','created_by','borrower_email'];
  BEGIN
    IF (TG_OP = 'DELETE') THEN rec := OLD; ELSE rec := NEW; END IF;
    v_board := NULL; v_loan := NULL; v_loan_status := NULL;
    IF TG_TABLE_NAME = 'inventory_defects' THEN
      v_public_board := false;
      v_public_loan := false;
    ELSIF TG_TABLE_NAME = 'inventory_attachments' THEN
      v_public_board := false;
      v_public_loan := rec.kind = 'loan_contract';
    ELSIF TG_TABLE_NAME = 'inventory_items' THEN
      v_public_loan := false;
      IF TG_OP = 'UPDATE' THEN
        v_public_board := (OLD.lendable AND OLD.condition = 'active' OR NEW.lendable AND NEW.condition = 'active')
          AND (to_jsonb(OLD) - internal_item) IS DISTINCT FROM (to_jsonb(NEW) - internal_item);
      ELSE
        v_public_board := rec.lendable AND rec.condition = 'active';
      END IF;
    ELSIF TG_TABLE_NAME = 'inventory_loans' THEN
      IF TG_OP = 'UPDATE' THEN
        v_public_loan := (to_jsonb(OLD) - internal_loan) IS DISTINCT FROM (to_jsonb(NEW) - internal_loan);
        v_public_board := (OLD.status = 'active' OR NEW.status = 'active')
          AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.start_date IS DISTINCT FROM NEW.start_date OR OLD.end_date IS DISTINCT FROM NEW.end_date);
      ELSE
        v_public_loan := true;
        v_public_board := rec.status = 'active';
      END IF;
    ELSIF TG_TABLE_NAME = 'inventory_loan_items' THEN
      SELECT status INTO v_loan_status FROM inventory_loans WHERE id = rec.loan_id;
      v_public_loan := true;
      v_public_board := v_loan_status = 'active';
    END IF;
    IF TG_TABLE_NAME = 'inventory_items' THEN
      v_board := rec.board_id;
    ELSIF TG_TABLE_NAME = 'inventory_loans' THEN
      SELECT board_id INTO v_board FROM inventory_items WHERE id = rec.item_id;
      v_loan := rec.id;
    ELSIF TG_TABLE_NAME IN ('inventory_attachments', 'inventory_loan_items') THEN
      -- rec.loan_id nur hier referenzieren: nur diese Tabellen haben die Spalte.
      SELECT board_id INTO v_board FROM inventory_items WHERE id = rec.item_id;
      v_loan := rec.loan_id;
    ELSE
      -- inventory_defects u. a.: nur item_id vorhanden, KEIN loan_id.
      SELECT board_id INTO v_board FROM inventory_items WHERE id = rec.item_id;
    END IF;
    PERFORM pg_notify(
      'inventory_change',
      json_build_object(
        'boardId', v_board,
        'loanId', v_loan,
        'publicBoard', coalesce(v_public_board, false),
        'publicLoan', coalesce(v_public_loan, false)
      )::text
    );
    RETURN rec;
  END;
  $fn$ LANGUAGE plpgsql;
`;

export const INVENTORY_TRIGGER_TABLES = [
  "inventory_items",
  "inventory_loans",
  "inventory_loan_items",
  "inventory_defects",
  "inventory_attachments",
] as const;

export async function installCardChangeTrigger(client: TriggerQueryClient): Promise<void> {
  await client.query(CARD_CHANGE_TRIGGER_SQL);
  await client.query(`DROP TRIGGER IF EXISTS cards_notify_change ON cards;`);
  await client.query(`
    CREATE TRIGGER cards_notify_change
    AFTER INSERT OR UPDATE OR DELETE ON cards
    FOR EACH ROW EXECUTE FUNCTION notify_card_change();
  `);
  await client.query(`DROP TRIGGER IF EXISTS attachments_notify_change ON attachments;`);
  await client.query(`
    CREATE TRIGGER attachments_notify_change
    AFTER INSERT OR UPDATE OR DELETE ON attachments
    FOR EACH ROW EXECUTE FUNCTION notify_card_change();
  `);
}

export async function installInventoryChangeTrigger(client: TriggerQueryClient): Promise<void> {
  await client.query(INVENTORY_CHANGE_TRIGGER_SQL);
  for (const t of INVENTORY_TRIGGER_TABLES) {
    await client.query(`DROP TRIGGER IF EXISTS ${t}_notify_change ON ${t};`);
    await client.query(`
      CREATE TRIGGER ${t}_notify_change
      AFTER INSERT OR UPDATE OR DELETE ON ${t}
      FOR EACH ROW EXECUTE FUNCTION notify_inventory_change();
    `);
  }
}

/** Single canonical entrypoint used by both app bootstrap and `npm run db:migrate`. */
export async function ensureRealtimeTriggers(client: TriggerQueryClient): Promise<void> {
  await installCardChangeTrigger(client);
  await installInventoryChangeTrigger(client);
}
