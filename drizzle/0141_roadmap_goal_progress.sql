-- Vorhaben: von Hand eingetragener Fortschritt je Ziel in Prozent. Bestehende Ziele beginnen bei 0 %.
ALTER TABLE roadmap_goals ADD COLUMN progress integer NOT NULL DEFAULT 0 CONSTRAINT roadmap_goals_progress_range CHECK (progress BETWEEN 0 AND 100);
