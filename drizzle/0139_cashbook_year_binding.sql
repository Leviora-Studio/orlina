-- Kassenbücher eines Haushaltsjahres (Konto + Jahr in fiscal_year_accounts) behalten
-- Konto und Jahr. Sie entfallen nur mit „Konto aus dem Jahr entfernen“ (DELETE).
CREATE FUNCTION protect_year_bound_cashbook() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.account_id IS DISTINCT FROM OLD.account_id OR NEW.year IS DISTINCT FROM OLD.year)
    AND OLD.account_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM fiscal_years y JOIN fiscal_year_accounts a ON a.fiscal_year_id = y.id
                WHERE y.year = OLD.year AND a.account_id = OLD.account_id) THEN
  RAISE EXCEPTION 'Konto und Jahr eines Kassenbuchs eines Haushaltsjahres sind unveränderlich.';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cashbook_year_binding BEFORE UPDATE OF account_id, year ON cashbooks FOR EACH ROW EXECUTE FUNCTION protect_year_bound_cashbook();
