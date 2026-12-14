-- Persönliche Reihenfolge für Sitzungsbereiche, Beschluss-Unterregister und
-- Kassenbücher (wie user_board_order). Rein darstellerisch: keine Rechte, keine
-- Papierkorb-/Abschluss-Sperren (wie bei den bestehenden Reihenfolge-Tabellen);
-- die Zeilen verschwinden per Kaskade mit Nutzer oder Ressource.
CREATE TABLE "user_meeting_area_order" (
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "area_id" integer NOT NULL REFERENCES "meeting_areas"("id") ON DELETE CASCADE,
  "position" integer NOT NULL DEFAULT 0 CHECK ("position" >= 0),
  CONSTRAINT "user_meeting_area_order_user_id_area_id_pk" PRIMARY KEY ("user_id","area_id")
);
--> statement-breakpoint
CREATE TABLE "user_resolution_register_order" (
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "register_id" integer NOT NULL REFERENCES "resolution_registers"("id") ON DELETE CASCADE,
  "position" integer NOT NULL DEFAULT 0 CHECK ("position" >= 0),
  CONSTRAINT "user_resolution_register_order_user_id_register_id_pk" PRIMARY KEY ("user_id","register_id")
);
--> statement-breakpoint
CREATE TABLE "user_cashbook_order" (
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "cashbook_id" integer NOT NULL REFERENCES "cashbooks"("id") ON DELETE CASCADE,
  "position" integer NOT NULL DEFAULT 0 CHECK ("position" >= 0),
  CONSTRAINT "user_cashbook_order_user_id_cashbook_id_pk" PRIMARY KEY ("user_id","cashbook_id")
);
--> statement-breakpoint
CREATE INDEX "user_meeting_area_order_area_id_idx" ON "user_meeting_area_order" ("area_id");
--> statement-breakpoint
CREATE INDEX "user_resolution_register_order_register_id_idx" ON "user_resolution_register_order" ("register_id");
--> statement-breakpoint
CREATE INDEX "user_cashbook_order_cashbook_id_idx" ON "user_cashbook_order" ("cashbook_id");
--> statement-breakpoint
CREATE TRIGGER app_change_insert AFTER INSERT ON "user_meeting_area_order" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_update AFTER UPDATE ON "user_meeting_area_order" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_delete AFTER DELETE ON "user_meeting_area_order" REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_insert AFTER INSERT ON "user_resolution_register_order" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_update AFTER UPDATE ON "user_resolution_register_order" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_delete AFTER DELETE ON "user_resolution_register_order" REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_insert AFTER INSERT ON "user_cashbook_order" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_update AFTER UPDATE ON "user_cashbook_order" REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
--> statement-breakpoint
CREATE TRIGGER app_change_delete AFTER DELETE ON "user_cashbook_order" REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION notify_app_change();
