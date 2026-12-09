-- An annual cashbook owns its reporting and booking-date year.
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM cashbook_entries WHERE booking_date IS NOT NULL GROUP BY cashbook_id HAVING count(DISTINCT left(booking_date,4))>1) THEN
  RAISE EXCEPTION 'Ein bestehendes Kassenbuch enthält Buchungstage mehrerer Jahre. Bitte die Jahreszuordnung vor dem Update klären; Buchungen werden nicht automatisch verändert.';
 END IF;
END $$;
ALTER TABLE cashbooks ADD COLUMN year integer;
ALTER TABLE cashbooks DISABLE TRIGGER trash_root;
UPDATE cashbooks b SET year=coalesce(
 (SELECT min(left(e.booking_date,4)::integer) FROM cashbook_entries e WHERE e.cashbook_id=b.id AND e.booking_date IS NOT NULL),
 CASE WHEN (b.config->'bookingNumbering'->>'year') ~ '^[1-9][0-9]{3}$' THEN CASE WHEN (b.config->'bookingNumbering'->>'year')::integer BETWEEN 1900 AND 9998 THEN (b.config->'bookingNumbering'->>'year')::integer END END,
 extract(year from b.created_at AT TIME ZONE 'Europe/Berlin')::integer
);
UPDATE cashbooks SET config=jsonb_set(config,'{bookingNumbering,year}',to_jsonb(year::text)) WHERE nullif(config->'bookingNumbering'->>'year','') IS NOT NULL;
UPDATE cashbooks SET config=jsonb_set(config,'{numbering,year}',to_jsonb(year::text)) WHERE nullif(config->'numbering'->>'year','') IS NOT NULL;
ALTER TABLE cashbooks ENABLE TRIGGER trash_root;
ALTER TABLE cashbooks ALTER COLUMN year SET NOT NULL;
ALTER TABLE cashbooks ALTER COLUMN year SET DEFAULT (extract(year from CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Berlin')::integer);
ALTER TABLE cashbooks ADD CONSTRAINT cashbooks_year_check CHECK(year BETWEEN 1900 AND 9998);
--> statement-breakpoint
CREATE FUNCTION protect_cashbook_year() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.year IS DISTINCT FROM OLD.year AND EXISTS(SELECT 1 FROM cashbook_entries WHERE cashbook_id=OLD.id AND state='posted') THEN
  RAISE EXCEPTION 'Das Kassenbuchjahr ist nach der ersten verbindlichen Buchung unveränderlich.';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER cashbook_year_guard BEFORE UPDATE OF year ON cashbooks FOR EACH ROW EXECUTE FUNCTION protect_cashbook_year();
CREATE FUNCTION enforce_cashbook_booking_year() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE book_year integer;
BEGIN
 SELECT year INTO book_year FROM cashbooks WHERE id=NEW.cashbook_id FOR SHARE;
 IF NEW.booking_date IS NOT NULL THEN
  IF NEW.booking_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'Bitte einen gültigen Buchungstag angeben.'; END IF;
  IF left(NEW.booking_date,4)::integer<>book_year THEN RAISE EXCEPTION 'Der Buchungstag muss im Kassenbuchjahr % liegen.',book_year; END IF;
  IF (NEW.booking_date::date)::text<>NEW.booking_date THEN RAISE EXCEPTION 'Bitte einen gültigen Buchungstag angeben.'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER cashbook_year_guard BEFORE INSERT OR UPDATE OF booking_date,cashbook_id ON cashbook_entries FOR EACH ROW EXECUTE FUNCTION enforce_cashbook_booking_year();

--> statement-breakpoint
CREATE OR REPLACE FUNCTION allocate_cashbook_booking_number() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE counter integer; prefix text; digits integer; booking_year text; code text;
BEGIN
 IF TG_OP='UPDATE' AND OLD.state='posted' THEN
  IF NEW.booking_number IS DISTINCT FROM OLD.booking_number THEN RAISE EXCEPTION 'Die Buchungsnummer ist unveränderlich.'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.state='posted' THEN
  UPDATE cashbooks SET next_booking_number=next_booking_number+1 WHERE id=NEW.cashbook_id
   RETURNING next_booking_number-1,coalesce(config->'bookingNumbering'->>'prefix','B'),coalesce((config->'bookingNumbering'->>'digits')::integer,4),CASE WHEN nullif(trim(config->'bookingNumbering'->>'year'),'') IS NOT NULL THEN year::text END,nullif(trim(config->'bookingNumbering'->>'code'),'') INTO counter,prefix,digits,booking_year,code;
  NEW.booking_number:=trim(prefix)||'-'||lpad(counter::text,greatest(digits,length(counter::text)),'0')||coalesce('-'||booking_year,'')||coalesce('-'||code,'');
 ELSIF NEW.booking_number IS NOT NULL THEN RAISE EXCEPTION 'Buchungsnummern werden erst beim verbindlichen Buchen vergeben.';
 END IF;
 RETURN NEW;
END $$;
