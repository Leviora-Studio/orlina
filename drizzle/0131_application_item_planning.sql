-- Haushaltstitel je Antragsposition: Einplanungszeilen eines Portal-Antrags tragen
-- optional `itemId` (application_items.id). Beträge, Titel, Konten und Revision
-- bleiben unverändert; Finanzauswertung, Kassenbuch und Sitzungsvariablen lesen
-- die Zeilen wie bisher.
CREATE FUNCTION enforce_budget_plan_items() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
       SELECT 1 FROM jsonb_array_elements(NEW.allocations) e
       WHERE e.value ? 'itemId' AND (
         jsonb_typeof(e.value->'itemId') <> 'number'
         OR NOT EXISTS (SELECT 1 FROM application_items i WHERE i.id::text = e.value->>'itemId' AND i.card_id = NEW.card_id)))
     OR (SELECT count(*) <> count(DISTINCT e.value->>'itemId') FROM jsonb_array_elements(NEW.allocations) e WHERE e.value ? 'itemId') THEN
    RAISE EXCEPTION 'Einplanungen je Position müssen auf unterschiedliche Positionen dieses Antrags verweisen.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER card_budget_plan_items BEFORE INSERT OR UPDATE OF allocations ON card_budget_plans FOR EACH ROW EXECUTE FUNCTION enforce_budget_plan_items();
--> statement-breakpoint
-- Der eingeplante Betrag einer Position folgt dem genehmigten (sonst beantragten) Betrag.
-- Genehmigte Beträge sind nach der Kartensperre unveränderlich, daher keine Korrektur nötig.
-- Die Revision bleibt unverändert: Beträge von Positionszeilen werden nie im Editor gesetzt.
CREATE FUNCTION sync_item_plan_amount() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.approved_cents IS NOT DISTINCT FROM OLD.approved_cents THEN RETURN NEW; END IF;
  UPDATE card_budget_plans p SET allocations = (
    SELECT jsonb_agg(CASE WHEN e.value->>'itemId' = NEW.id::text THEN e.value || jsonb_build_object('amount', coalesce(NEW.approved_cents, NEW.requested_cents)) ELSE e.value END ORDER BY e.ord)
    FROM jsonb_array_elements(p.allocations) WITH ORDINALITY e(value, ord))
  WHERE p.card_id = NEW.card_id AND p.allocations @> jsonb_build_array(jsonb_build_object('itemId', NEW.id));
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER application_item_plan_amount AFTER UPDATE OF approved_cents ON application_items FOR EACH ROW EXECUTE FUNCTION sync_item_plan_amount();
--> statement-breakpoint
-- Verlustfreie Zuordnung bestehender Einplanungen von Portal-Anträgen: nur wenn die
-- Zeilen genau den Positionen der aktuellen Fassung entsprechen (gleiche Anzahl,
-- gleiche Reihenfolge, Betrag = genehmigt, sonst beantragt). Beträge, Titel, Konten
-- und Revision bleiben unverändert; gesperrte Karten erhalten nur den zusätzlichen
-- Positionsbezug. Papierkorb und gesperrte Haushaltsjahre bleiben unberührt.
ALTER TABLE card_budget_plans DISABLE TRIGGER card_budget_plans_freeze;
WITH cand AS (
  SELECT p.card_id, v.id AS version_id
  FROM card_budget_plans p
  JOIN application_versions v ON v.card_id = p.card_id AND v.superseded_at IS NULL
  WHERE trash_live_card(p.card_id) IS TRUE AND NOT closed_resource('card', p.card_id)
    AND jsonb_array_length(p.allocations) > 0
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p.allocations) e WHERE e.value ? 'itemId')
    AND jsonb_array_length(p.allocations) = (SELECT count(*) FROM application_items i WHERE i.version_id = v.id)
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(p.allocations) WITH ORDINALITY e(value, ord)
      JOIN LATERAL (SELECT i.approved_cents, i.requested_cents, row_number() OVER (ORDER BY i.position) AS rn FROM application_items i WHERE i.version_id = v.id) it ON it.rn = e.ord
      WHERE jsonb_typeof(e.value->'amount') <> 'number' OR (e.value->>'amount')::numeric <> coalesce(it.approved_cents, it.requested_cents))
)
UPDATE card_budget_plans p SET allocations = (
  SELECT jsonb_agg(e.value || jsonb_build_object('itemId', it.id) ORDER BY e.ord)
  FROM jsonb_array_elements(p.allocations) WITH ORDINALITY e(value, ord)
  JOIN LATERAL (SELECT i.id, row_number() OVER (ORDER BY i.position) AS rn FROM application_items i WHERE i.version_id = cand.version_id) it ON it.rn = e.ord)
FROM cand WHERE cand.card_id = p.card_id;
ALTER TABLE card_budget_plans ENABLE TRIGGER card_budget_plans_freeze;
