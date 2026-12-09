-- Buchungsbeleg layout 2 (DESIGN.md §13): queue one document job per posted,
-- dated entry of an active cashbook. The existing document worker then renders
-- the new voucher; earlier vouchers stay as former versions and archived
-- original bookings receive the new voucher as a Nextcloud supplement.
-- No booking value, signature or stored file is changed by this migration.
SELECT queue_cashbook_documents(e.id)
FROM cashbook_entries e
JOIN cashbooks b ON b.id = e.cashbook_id
WHERE e.state = 'posted' AND e.booking_date IS NOT NULL AND b.deleted_at IS NULL;
