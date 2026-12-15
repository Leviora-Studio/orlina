-- Konten-IBAN für die serverseitig erzeugte Anweisungsanordnung im Kassenbuch.
-- Bestehende Konten bleiben kompatibel (NULL) und können in den Admin-Einstellungen ergänzt werden.
ALTER TABLE "accounts" ADD COLUMN "iban" text;
