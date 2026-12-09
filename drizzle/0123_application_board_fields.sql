-- Antragsboards: Antragsteller, E-Mail, Veranstaltungsdatum und beantragter Betrag füllt das
-- Antragsportal mit jedem Antrag; die Felder sind dort immer aktiv und nicht abschaltbar.
-- Bestehende offene Antragsboards erhalten sie aktiviert. Gespeicherte Werte bleiben unverändert;
-- gesperrte (Jahresabschluss) und gelöschte Boards bleiben unangetastet.
INSERT INTO board_card_fields (board_id, field_key, visible, position)
SELECT b.id, k.field_key, true,
       COALESCE((SELECT max(f.position) FROM board_card_fields f WHERE f.board_id = b.id), 0) + k.ord
FROM boards b
CROSS JOIN (VALUES ('applicant', 1), ('submitter_email', 2), ('event_date', 3), ('requested_amount', 4)) AS k(field_key, ord)
WHERE b.is_application_board AND b.deleted_at IS NULL AND b.closed_at IS NULL AND b.inventory_board_id IS NULL
ON CONFLICT (board_id, field_key) DO UPDATE SET visible = true WHERE NOT board_card_fields.visible;
