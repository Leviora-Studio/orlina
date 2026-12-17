# Umsetzungsplan: Antragsportal für Finanzanträge

Stand: 28.11.2026 · Status: **umgesetzt** (Migrationen 0121–0122, Abschnitt „Antragsportal für Finanzanträge“ in `CLAUDE.md`)

Dieser Plan ersetzt den bisherigen Upload-Weg des Moduls **Finanzanträge-Formular**
durch einen geführten Assistenten. Orlina erzeugt den Finanzantrag selbst als
gesiegeltes PDF, das sich nach der Einreichung nie mehr ändert. Die Entscheidung des
Gremiums steht in einem eigenen, signierten **Antragsbescheid**.

Bei der Umsetzung sind `CLAUDE.md`, `README.md` und `docs/PUBLIC_API.md`
mitzupflegen. Migrationen beginnen bei `0121`.

---

## 1. Entscheidungen im Überblick

| Thema | Entscheidung |
|---|---|
| Geltungsbereich | Nur Modul `finance` (Finanzanträge-Formular). Das Modul `locations` bleibt unverändert. |
| Alter Upload-Weg | Wird für das Finanzmodul **vollständig entfernt**. Bestehende Karten bleiben unverändert. |
| Öffentliche API | **Keine** API für diesen Weg. Finanzmodul-Standorte erscheinen nicht in `GET /api/public/v1/locations`, `POST /applications` lehnt sie ab. |
| Bestätigung | Haken unter einem versionierten Erklärungstext plus Studierendenausweis. Keine Unterschrift und keine E-Mail-Verifikation. |
| Entwürfe | Entwurfslink (kein Code), 30 Tage ab letzter Änderung, danach endgültig gelöscht. Kein Mailversand des Links. Höchstens **20** neue Entwürfe pro Client und Tag. |
| Antrags-PDF | Ein gebündeltes Dokument im Slot **Finanzantrag**: Antrag, Gesamtübersicht, Anlage A, Anlage B. Nur Chromium, kein pdf-lib-Ersatz. |
| Unveränderlichkeit | Nach der Einreichung **nie mehr geändert**. In Orlina gesperrt und zusätzlich **gesiegelt** (Zertifizierung ohne erlaubte Änderungen). |
| Siegelzertifikat | Instanzweit im Admin-Panel. Wird von Orlina **erzeugt** oder optional **hochgeladen**. Fingerabdruck steht auf dem PDF und auf der öffentlichen Seite **Antragssiegel**. |
| Prüfen | Öffentlich unter „Antragssiegel → Antrag prüfen“, intern automatisch und über das Werkzeug „Datei prüfen“. |
| Vergleichsangebote | Ab einer **je Standort einstellbaren** Grenze (Standard 30,00 €, einschließlich). Zwei Angebote mit Link **und** Preis. Ist ein Angebot günstiger, ist eine Begründung Pflicht. |
| Positionen | Gegenstand + Betrag, höchstens **50** je Antrag. |
| Kauf auf Rechnung (Anlage A) | Produktlink Pflicht, Produktname optional, Preis änderbar und mit der Kostenaufstellung abgeglichen. |
| Kauf auf Quittung (Anlage B) | Kontoinhaber (mit Name vorbelegt), IBAN (SEPA, geprüft), Bank, Begründung (Pflicht). |
| Genehmigte Beträge | Je Position. „Alle beantragten übernehmen“ füllt leere Felder und fragt vor dem Überschreiben. |
| Haushaltstitel | Abweichung zwischen genehmigt und eingeplant wird **rot** angezeigt, aber nicht verhindert. |
| Bescheid | Slot **Antragsbescheid**, Dateien `<Nr>_Antragsannahme.pdf` / `<Nr>_Antragsablehnung.pdf`. Beliebig oft wechselbar, der alte wird endgültig gelöscht (mit Aktivitätseintrag). Nur signierbar, nicht bearbeitbar. |
| Kartensperre | Setzt einen **aktuellen Bescheid** voraus. Fehlt die Signatur, erscheint eine **bestätigbare Warnung**. |
| Öffentliche Sicht | Eingereichte Angaben sind immer sichtbar (IBAN gekürzt). Genehmigte Beträge und Bescheid erst **nach der Sperre**. |
| Änderungen | In ausdrücklich gewählten **Änderungsspalten** (0..n) als neue Fassung, höchstens **10** Fassungen. Kartendaten wechseln auf den neuen Stand, das alte PDF bleibt als „veraltet“. |
| Rückzug | Von der Einreichung bis zur Kartensperre. Begründung freiwillig. Keine Reaktivierung. Offene, unbehandelte Finanz-TOPs werden automatisch „Zurückgezogen“. |
| Neu stellen | „Zurückziehen und neuen Antrag mit diesen Daten anlegen“: Der alte Antrag wird erst **bei verbindlicher Einreichung des neuen** zurückgezogen. E-Mail, IBAN und Studierendenausweis werden neu eingegeben/hochgeladen (kein Board-Übergang fremder Ausweise). |
| Pflichtspalten | Sperrspalte(n), Abgelehnt (muss Sperrspalte sein), Zurückgezogen, Verfallen, Zahlungen abgeschlossen, Quittungsquellen und -ziel (bei aktivem Quittungsbereich). |
| Kassenbuch | Bescheid wird mitkopiert. Button „Überweisungsdaten aus Anlage B übernehmen“ füllt **nur** Kontoinhaber, IBAN und Bank. |
| Exporte und Reports | Reihenfolge: Antragsdeckblatt → Bescheid → eingereichter Antrag. Im Kassenbuch-Report steht der Buchungsbeleg davor. Ungesperrte Bescheide sind als Entwurf gekennzeichnet. |
| Veranstaltungsdatum | Neues, pro Board schaltbares **Kartenfeld** `event_date`. |

### Voraussetzungen vor dem Produktivbetrieb (außerhalb des Codes)

- Die Finanzordnung erlaubt die Einreichung über das Antragsportal ausdrücklich, sinngemäß:
  „Der Antrag gilt mit dem Absenden über das Antragsportal und der Bestätigung der
  Versicherung als gestellt.“
- Eine **Datenschutzerklärung** wird nachgereicht. Das Formular bekommt dafür eine vorbereitete Link-Einstellung.
- Das Siegelzertifikat ist erzeugt oder hochgeladen. Ohne Zertifikat werden Anträge ungesiegelt angenommen, und das lässt sich später nicht nachholen.

---

## 2. Ablauf für Antragstellende

| Schritt | Inhalt |
|---|---|
| **Start** | Zwei Kacheln: **Neuen Antrag stellen** / **Antragsentwurf fortsetzen** (Entwurfslink einfügen) |
| **1. Studierendenausweis** | Upload (PDF/PNG/JPG). Erst danach entsteht der Entwurf. Anschließend erscheinen der Entwurfslink, ein Kopier-Button, das PDF „Entwurfslink speichern“ und ein Hinweistext. |
| **2. Angaben zu dir** | Name, E-Mail, Standort (Studiengang entfällt) |
| **3. Veranstaltung** | Veranstaltungstitel, Datum, Ort, erwartete Teilnehmerzahl, Beschreibung (großes Freitextfeld) |
| **4. Kostenaufstellung** | Tabelle *Antragsgegenstand / Kosten*, Zeilen hinzufügen und entfernen, Live-Summe |
| **5. Kauf auf Rechnung** | „Welche Gegenstände soll der StuRa auf Rechnung kaufen?“, Checkboxen |
| **6. Anlage A** | Je ausgewählter Position: Gegenstand, Produktname (optional), Preis (abgeglichen mit Schritt 4), Produktlink (Pflicht). Ab der Standort-Grenze zwei Vergleichsangebote mit Link und Preis. Ist eines günstiger, ist eine Begründung Pflicht. |
| **7. Kauf auf Quittung** | „Diese Gegenstände werden auf Quittung beantragt“. Buttons **Weiter** / **Auswahl für Rechnungskauf ändern** |
| **8. Anlage B** | Kontoinhaber (mit Name vorbelegt), IBAN, Bank, Begründung (Platzhalter „z. B. Einkauf im stationären Handel“). Der Betrag wird berechnet. |
| **9. Gesamtübersicht** | Alles auf einen Blick, Button **Antrag prüfen** |
| **10. PDF-Vorschau** | Das gerenderte PDF mit **Angaben ändern** (springt zum passenden Schritt) und **Angaben sind korrekt** |
| **11. Einreichen** | Erklärungstext, Pflicht-Haken, danach ist **Verbindlich einreichen** aktiv |
| **Danach** | Die bestehende Eingangsseite mit Status-Link, die Empfangsmail wie bisher (falls aktiviert), die Statusseite |

- Schritt 6 entfällt ohne Rechnungskauf, Schritte 7 und 8 entfallen ohne verbleibende Positionen.
- **Navigation:** Seitenleiste mit allen Schritten und ihrem Zustand (erledigt / offen / Fehler), jeder Schritt anklickbar. Auf dem Handy wird daraus eine aufklappbare Schrittliste oben.
- **Preisabgleich:** Kostenaufstellung und Anlage A greifen auf dasselbe Positionsmodell zu. Eine Änderung an einer Stelle gilt sofort an beiden. Entfernte Positionen fallen aus Anlage A heraus, die Pflicht zu Vergleichsangeboten wird neu bewertet.
- **Wechsel des Standorts** ändert die Grenze. Die Pflicht zu Vergleichsangeboten wird sofort neu bewertet und beim Speichern geprüft.

### Erklärungstext (Startfassung, vom Admin änderbar und versioniert)

> **Verbindliche Einreichung**
>
> Ich versichere, dass alle Angaben in diesem Antrag vollständig und wahrheitsgemäß sind.
>
> Mir ist bewusst, dass die beantragten Mittel aus den Beiträgen aller Studierenden stammen.
> Ich verwende sie ausschließlich für das hier beschriebene Vorhaben und gehe sparsam damit um.
>
> Ich reiche alle Quittungen und Rechnungen vollständig über meinen Status-Link ein. Nicht oder
> nicht zweckgemäß verwendete Mittel zahle ich zurück. Ändert sich mein Vorhaben wesentlich,
> teile ich das dem StuRa mit, bevor ich Geld ausgebe.
>
> *(nur bei Anlage B)* Ich bestätige, dass das angegebene Konto mir gehört oder ich zur Angabe
> dieses Kontos berechtigt bin.
>
> Mit dem Absenden reiche ich diesen Antrag verbindlich ein. Dies gilt als meine Unterschrift.

---

## 3. Phasen

Jede Phase endet mit eigenen Tests (siehe Abschnitt 4) und kann als eigener Commit bzw. PR landen.

### Phase 1: Pflichtspalten und Zurückgezogen-Spalte

Unabhängig vom Portal und Grundlage für die späteren Phasen.

**Datenmodell**
- `boards.withdrawn_status_id` (FK auf `board_statuses`, bei Löschung NULL setzen, zusätzlich Löschschutz, siehe unten)
- `board_statuses.allows_amendment` (Spalten-Flag „Änderungseinreichung möglich“)
- Rollen an `board_template_statuses`: Sperrspalte, Abgelehnt, Zurückgezogen, Verfallen, Zahlungen abgeschlossen, Quittungsquelle, Quittungsziel, Nachreichung, Änderung möglich

**Pflichtrollen auf Antragsboards**

| Rolle | Regel |
|---|---|
| Sperrspalte(n) | mindestens 1 |
| Abgelehnt | Pflicht, muss selbst Sperrspalte sein |
| Zurückgezogen | Pflicht, weder Sperr-, Änderungs- noch Quittungsspalte |
| Verfallen | Pflicht |
| Zahlungen abgeschlossen | Pflicht |
| Quittungsquelle(n) und Quittungsziel | Pflicht, wenn der Quittungsbereich aktiv ist |
| Änderung möglich | optional (0..n). Die Nachreichungsspalte zählt automatisch dazu. |
| Nachreichung, Nextcloud-Trigger, Zuweisungen, Bürokraft, E-Mail-Regeln | optional |

- Zahlungen abgeschlossen, Verfallen, Abgelehnt und Zurückgezogen sind paarweise verschieden.
- Eine Spalte mit Pflichtrolle lässt sich erst löschen, wenn die Rolle neu vergeben ist.
- Rollen sind änderbar, dürfen aber nie leer werden. Bereits zurückgezogene Karten bleiben dabei, wo sie liegen.

**Erstellen** (Admin → Antragsboards und Jahre-Übersicht)
- Nach der Vorlagenauswahl folgt der Schritt „Spaltenrollen zuordnen“. Vorlagenrollen und passende Spaltennamen werden vorgeschlagen.
- Ohne vollständige Zuordnung kein Erstellen.

**Standardvorlage „Antragsboard“** (nur für neue Boards, per `db:seed`):

| Spalte | Rollen |
|---|---|
| Eingegangen | Änderung möglich |
| Warten auf Nachreichung | Nachreichung (damit auch Änderung möglich) |
| Geplant für Sitzung | – |
| Angenommen | Sperrspalte, Quittungsquelle |
| Abgelehnt | Sperrspalte, Abgelehnt |
| Quittungen erhalten | Quittungsziel |
| Anweisung erfolgt | – |
| Zahlungen abgeschlossen | Zahlungen abgeschlossen |
| Verfallen | Verfallen |
| Zurückgezogen | Zurückgezogen |

**Bestandsboards**
- Keine automatische Zuordnung. Die Einstellungen zeigen „Pflichtspalten fehlen: …“.
- Gesperrt bis zur Zuordnung: Routing aus dem Antragsportal, Rückzug, Änderungseinreichung, Jahresabschluss.

**Folgeanpassungen**
- Karten in der Zurückgezogen-Spalte zählen nicht in Live-Ausgaben (wie Abgelehnt und Verfallen).
- Jahresabschluss: Karten müssen in einer von vier Abschlussspalten liegen (Zahlungen abgeschlossen, Verfallen, Abgelehnt, Zurückgezogen).
- Verschieben nach „Zurückgezogen“ ist bei verbindlichen Kassenbuchbuchungen gesperrt (Trigger wie bei Abgelehnt und Verfallen).

### Phase 2: Datenmodell des Portals

| Tabelle / Feld | Inhalt |
|---|---|
| `application_drafts` | `token_hash`, `location_id`, `data` (jsonb), `revision`, Ausweisdatei (Pfad, MIME, Größe, SHA-256), `source_card_id` (bei Änderung bzw. Neu stellen), `mode` (`new` / `amendment` / `replacement`), `client_hash`, `created_at`, `updated_at`, `expires_at` |
| `application_versions` | `card_id`, `version` (eindeutig je Karte), `payload` (Person, Veranstaltung, Beschreibung, Anlage-B-Daten), `declaration_text`, `declaration_version`, `submitted_at`, `superseded_at`, `client_hash`, `data_hash`, `pdf_attachment_id`, `pdf_sha256`, `pdf_length`, `pdf_state` (`pending` / `ready` / `failed`), `seal_certificate_id` |
| `application_items` | `version_id`, `position`, `annex` (`A` / `B`), `label`, `product_name`, `requested_cents`, `product_url`, `offers` (jsonb: zwei Angebote mit URL und Cent), `offer_reason`, `approved_cents` (nullable) |
| `application_pdf_jobs` | dauerhafte Warteschlange für Rendern und Siegeln |
| `application_replacements` | `old_card_id` → `new_card_id` (Neu stellen) |
| `seal_certificates` | `cert_der` (öffentlich), `p12_enc`, `pass_enc`, `subject`, `fingerprint_sha256`, `not_before`, `not_after`, `activated_at`, `retired_at`, `compromised_at`, `source` (`generated` / `uploaded`) |
| `decision_hashes` | `card_id`, `attachment_id`, `sha256`, `length`, `recorded_at` (Prüfsummen des Bescheids nach Erzeugen, Signatur und Sperre) |
| `cards` | `event_date`, `withdrawn_at`, `withdrawal_reason`, `withdrawal_source`, `application_decision` (`approved` / `rejected` / NULL), `decided_at`, `decided_by`, `decision_data_hash`, `amendment_seen_at` |
| `locations` | `offer_threshold_cents` (Standard 3000), nur für Modul `finance` |
| Formulareinstellungen | Erklärungstext und -version, Link zur Datenschutzerklärung |
| Anhangsarten | `decision` („Antragsbescheid“), `previous_version` („Frühere Fassung“) |
| Kartenfeld | `event_date` („Veranstaltungsdatum“) in `CARD_FIELDS` und in den Board-Ansichten einschließlich Kalender |

**Unveränderlichkeit** (DB-Trigger, ausgenommen nur der Purge des ganzen Containers)
- `application_versions` und `application_items` sind unveränderlich. Ausnahmen:
  - `approved_cents` bis zur Kartensperre
  - `pdf_*` während der PDF-Verarbeitung
  - einmalig `superseded_at`
- Das Antrags-PDF (`finance_request` bzw. später `previous_version` mit Bezug in `application_versions`) lässt sich nicht ändern, ersetzen, umbenennen, löschen oder in den Datei-Papierkorb verschieben, auch nicht von Admins. Die einzige erlaubte Änderung ist der Artwechsel `finance_request` → `previous_version` beim Einreichen einer neuen Fassung.
- `seal_certificates`: Schlüsselmaterial und Fingerabdruck sind unveränderlich. Gesetzt werden dürfen nur `retired_at` und `compromised_at`.

### Phase 3: Siegelzertifikat und Seite „Antragssiegel“

**Admin-Panel → Siegelzertifikat**
- **„Zertifikat erzeugen“**: RSA 3072, 10 Jahre gültig, Inhaber „⟨Organisation⟩ – Orlina Antragssiegel“, erzeugt mit `node-forge`. Bestätigung per Tippwort.
- **„Zertifikat hochladen“**: .p12 plus Passwort, geprüft mit `inspectP12`.
- Anzeige: Inhaber, Gültigkeit, SHA-256-Fingerabdruck, Verlauf früherer Zertifikate.
- Ein neues Zertifikat aktiviert sich nur für neue Anträge. Das alte wird `retired`. „Als kompromittiert markieren“ setzt `compromised_at`.
- Schlüssel und Passwort werden mit `ENCRYPTION_KEY` verschlüsselt.
- Ohne aktives Zertifikat erscheint eine deutliche Warnung im Admin-Bereich.

**Signaturcode** (`lib/sign.ts`)
- Unsichtbares Siegel als **Zertifizierungssignatur ohne erlaubte Änderungen** (DocMDP P=1)
- Grund z. B. „Eingangssiegel Orlina“

**Öffentliche Seite `/antragssiegel`**
- Aktuelles Zertifikat und frühere Zertifikate mit Zeitraum und gegebenenfalls „ab ⟨Datum⟩ nicht mehr gültig“
- kurze Anleitung zur Siegelprüfung in Acrobat, einschließlich Erklärung des gelben Hinweises bei selbst erzeugten Zertifikaten
- Die Prüffunktion selbst kommt in Phase 9.

### Phase 4: Entwürfe und Assistent

**Einstieg und Routen**
- Startseite des Finanzmoduls mit den Kacheln Neu / Fortsetzen
- `/antrag/entwurf/[token]` öffnet den Entwurf direkt. „Fortsetzen“ nimmt den ganzen Link oder nur den Token an.

**Entwürfe**
- Anlage beim Ausweis-Upload, mit Honeypot, signierter Zeitfalle, eigenem Rate-Limit-Scope und höchstens 20 neuen Entwürfen pro Client und Tag.
- Speichern bei „Weiter“, beim Sprung über die Seitenleiste und verzögert während der Eingabe. Die Revision schützt vor sich gegenseitig überschreibenden Tabs. Jede Speicherung setzt `expires_at` auf jetzt + 30 Tage.
- **Entwurfslink-PDF** im Stil der Empfangsbestätigung mit Standort-Briefkopf:
  - „Dein Antragsentwurf“, klickbarer Link
  - Hinweis auf die Löschung 30 Tage nach der letzten Änderung und darauf, den Link nicht weiterzugeben
- Antworten erhalten `no-store` und `no-referrer`.
- Der tägliche Wartungslauf um 03:00 Uhr löscht abgelaufene Entwürfe samt Ausweisdatei endgültig (Dateien nach dem Commit).

**Assistent**
- Client-Komponente mit Schrittlogik, Seitenleiste und gemeinsamem Positionsmodell, gestaltet nach `DESIGN.md` mit den vorhandenen Formularkomponenten
- Der Live-Refresh-Schutz markiert offene Entwürfe.

**Validierung**
- Client nur als Hinweis. Server beim Speichern auf Format, bei Vorschau und Einreichung **vollständig**:
  - Pflichtfelder, Teilnehmerzahl ≥ 1, Datum
  - Beträge > 0 und unter der Obergrenze, höchstens 50 Positionen
  - Links nur `http(s)` mit Längenbegrenzung
  - Vergleichsangebote ab der Standort-Grenze: zwei Angebote, beide mit Link und Preis, Links voneinander und vom Produktlink verschieden, Begründung, wenn ein Angebot günstiger ist
  - IBAN über `validIban`, Begründung bei Anlage B
- Texte über `sanitizeSingleLine` / `sanitizeMultiLine`, Arrays über `limitArrayLength`
- Fehler markieren den betroffenen Schritt in der Seitenleiste rot.

### Phase 5: Antrags-PDF und Einreichung

**PDF-Template** (`lib/pdf-render/`, eigenständig gestaltet, Logo bzw. Standort-Briefkopf)
1. Kopf: Antragsnummer, Fassung, Eingang (nur in der Endfassung)
2. Antragsteller (Name, E-Mail), Veranstaltung (Titel, Datum, Ort, Teilnehmerzahl), Beschreibung
3. Gesamtübersicht: Gegenstand, Betrag, Spalte Anlage A/B. Summen für A, B und gesamt.
4. Anlage A: Gegenstand, Produktname, Preis, Produktlink, Vergleichsangebote mit Preis, gegebenenfalls Begründung, Summe
5. Anlage B: Positionen, Summe, Kontoinhaber, IBAN, Bank, Begründung
6. Studierendenausweis: „hochgeladen, SHA-256 …“ (nur die Prüfsumme, kein Inhalt)
7. Bestätigungsvermerk:
   - „Verbindlich eingereicht am … mit Bestätigung der Richtigkeit (Erklärung Version X)“
   - Siegel-Fingerabdruck und Hinweis auf `/antragssiegel`
   - ab Fassung 2: „Ersetzt Fassung N vom … (SHA-256 …)“

**Vorschau**
- Kopf bzw. Wasserzeichen „Entwurf, noch nicht eingereicht“, sonst inhaltsgleich
- wird nur aus gespeicherten Daten gerendert, mit eigenem Rate-Limit und Zwischenspeicher je `data_hash`

**Einreichung** (`submitApplicationDraft`)
1. Entwurf per Token unter Zeilensperre laden, vollständig validieren, Erklärungsversion und `data_hash` (Stand der Vorschau) prüfen.
2. Standort-Routing wie bisher prüfen (`listPublicLocations`, Board-Sperren), außerdem Pflichtspalten und Pflichtfelder am Ziel-Board (`applicant`, `submitter_email`, `requested_amount`, Slots `finance_request` und `student_card`).
3. In einer Transaktion:
   - Karte anlegen: Nummer, Token, `title`, `applicant`, `submitter_email`, `requested_amount`, `event_date`, `location_id`
   - Fassung 1 und Positionen anlegen
   - Ausweis als `student_card`
   - Aktivitätseintrag, Empfangsbestätigung über die Outbox
   - PDF-Job einreihen
4. Nach dem Commit: rendern, siegeln, als gesperrtes `finance_request` ablegen, `pdf_sha256` und `pdf_length` speichern. Bei Fehlern wiederholt der Job. Die Statusseite zeigt bis dahin „Antrags-PDF wird erstellt“.
5. Entwurf löschen, Weiterleitung auf die bestehende Eingangsseite.

**Entfernen des alten Wegs**
- `PublicAntragForm` und `submitPublicApplication` verlieren den Finanzmodul-Zweig.
- Die Upload-Felder für das Finanzmodul entfallen.
- Bei den öffentlichen API-Routen wird das Finanzmodul ausgeschlossen.

### Phase 6: Interne Ansicht, genehmigte Beträge, Einplanungshinweis

**Abschnitt „Antragsinformationen“** in den Kartendetails, aufklappbar:
- Antragsteller und Veranstaltung, Beschreibung
- Gesamtübersicht: Gegenstand, Anlage, beantragt, genehmigt
- Anlage A (aufklappbar): Gegenstand, Produktname, Links, Angebote, beantragt, genehmigt, Zwischensumme
- Anlage B (aufklappbar): Positionen, Zwischensummen, Kontoinhaber, IBAN, Bank, Begründung
- Summenleiste A/B/gesamt, beantragt und genehmigt, Abweichungen hervorgehoben
- Hinweis auf frühere Fassungen (nur deren PDFs, die Daten zeigt Orlina ausschließlich für die aktuelle Fassung)

**Genehmigte Beträge**
- Eingabe je Position mit automatischem Speichern und Revision, Schreibrecht erforderlich
- **„Alle beantragten Beträge übernehmen“**: füllt leere Felder, fragt bei schon befüllten, ob sie überschrieben werden sollen
- Leer heißt „noch nicht entschieden“, 0 € heißt „nicht genehmigt“
- Nach der Kartensperre eingefroren (Freeze-Trigger)

**Haushaltstitel-Einplanung**
- „Genehmigt gesamt“ neben „Eingeplant gesamt“, bei Abweichung **rot** mit Hinweis, keine Sperre
- gilt auch im Korrekturdialog gesperrter Karten

**Kartenfeld `event_date`** in Editor, neuer Karte, Board-Ansichten, Kalender, Suche und Feldprojektion (ausgeblendet bedeutet auch nicht in Client-Props).

### Phase 7: Antragsbescheid, Sperre, Statusseite

**Buttons** in den Kartendetails für alle mit Schreibrecht, nur vor der Sperre:
- **Antrag annehmen** (grün), **Antrag ablehnen** (rot)

**Erzeugen**
- Chromium-Template, Slot `decision`, Dateinamen `<Nr>_Antragsannahme.pdf` bzw. `<Nr>_Antragsablehnung.pdf`
- `application_decision`, `decided_*` und `decision_data_hash` setzen, Prüfsumme in `decision_hashes`, Aktivitätseintrag

**Inhalt Annahme**
- „Hiermit bestätigen wir die Annahme des Antrags …“, Nummer, Titel, Antragsteller, Datum
- Gesamttabelle Gegenstand / beantragt / genehmigt
- je eine Seite Anlage A und Anlage B
- Zusammenfassung A/B/gesamt, beantragt und genehmigt
- Hinweis für Antragstellende (`applicantNote`)
- Unterschriftszeile „Für das Gremium“

**Inhalt Ablehnung**
- „Leider müssen wir dir mitteilen …“, Nummer, Titel, Hinweis, Unterschriftszeile, keine Tabelle

**Wechseln**
- Gibt es schon einen Bescheid, fragt ein Dialog, ob er ersetzt werden soll. Der alte wird endgültig gelöscht (Datei nach dem Commit), mit Aktivitätseintrag.

**Veraltet**
- Ändern sich genehmigte Beträge, `applicantNote` oder die aktuelle Fassung, zeigt die Karte „Bescheid veraltet, bitte neu erzeugen“.

**Signieren**
- Vorhandener Viewer im Modus `signOnly`. Freitext und Formularfelder sind auch serverseitig gesperrt (`savePdfEditsAction` lehnt sie für `decision` ab).
- Die Signatur wird inkrementell angehängt, die neue Prüfsumme in `decision_hashes` gespeichert.

**Sperre** (`lockApplicationCard`)
- Voraussetzung: Bescheid vorhanden und aktuell
- Ohne Signatur: Warnung mit ausdrücklicher Bestätigung (Parameter `acknowledgeUnsigned`)
- danach gilt der Freeze für Bescheid und genehmigte Beträge
- REST/MCP-Sperre: dieselbe Prüfung, die fehlende Signatur muss ausdrücklich bestätigt werden (bestehender Vertrag plus optionales Feld)

**Statusseite**
- Immer:
  - Status, eingereichte Angaben (beantragt), IBAN gekürzt (`DE12 •••• •••• 3456`)
  - Antrags-PDF und frühere Fassungen als „veraltet“
  - Dateien wie bisher, Ausweis nie
- Erst nach der Sperre: Genehmigt-Spalten, Bescheid als Download
- Die bisherige Anzeige des genehmigten Gesamtbetrags folgt bei Portal-Karten derselben Regel.
- Die öffentliche Anhangsroute liefert `decision` erst nach der Sperre aus.

### Phase 8: Änderungsfassung, Rückzug, Neu stellen

**Änderungsfassung**
- Statusseite: **„Änderung einreichen“** in einer Änderungsspalte, nicht gesperrt, nicht zurückgezogen, weniger als 10 Fassungen. Daraus entsteht ein vorausgefüllter Entwurf (`mode='amendment'`) mit eigenem Entwurfslink. Der Assistent ist derselbe, der Ausweis wird übernommen.
- Einreichung unter Kartensperre (Advisory-Lock) mit frischer Prüfung der Bedingungen:
  - neue Fassung und Positionen anlegen
  - alte Fassung `superseded_at`, altes PDF wird `previous_version`
  - Kartenfelder auf den neuen Stand
  - genehmigte Beträge starten leer
  - Bescheid veraltet
  - Aktivitätseintrag, Board-Kennzeichnung „Neue Fassung“ bis `amendment_seen_at`
  - in der Nachreichungsspalte zusätzlich die bisherige Markierung `resubmitted_at` mit den Nachreichungs-Triggern
- Außerhalb der Änderungsspalten steht auf der Statusseite: „Dein Antrag wird bereits vom Gremium bearbeitet. Du kannst ihn nur noch zurückziehen und einen neuen Antrag stellen.“

**Rückzug**
- Statusseite: „Antrag zurückziehen“, bis zur Kartensperre in jeder Spalte, Begründung freiwillig, Pflicht-Haken
- `withdrawn_at`, `withdrawal_reason`, `withdrawal_source='applicant'`, Aktivitätseintrag
- Die Statusseite zeigt sofort „Zurückgezogen am …“. Keine Änderungen und Uploads mehr.
- Board: rote Markierung „Zurückgezogen: ⟨Grund bzw. ohne Begründung⟩“ in Kanban, Liste, Tabelle und Kalender
- Kartendetails: rotes Banner mit **„In Spalte ‚Zurückgezogen‘ verschieben“** (normale Verschiebung mit Triggern). In der Zurückgezogen-Spalte keine rote Markierung mehr, nur ein dezenter Vermerk.
- **Sitzung:** Bei offener Sitzung und noch nicht behandeltem Finanz-Unter-TOP wird der TOP-Status über den bestehenden Status-Writer als System auf `withdrawn` gesetzt, mit Verlaufseintrag. Sonst bleibt er unverändert, und an der Karte erscheint ein Hinweis.
- Keine Reaktivierung.

**Neu stellen**
- Außerhalb der Änderungsspalten, nicht gesperrt, nicht zurückgezogen: **„Zurückziehen und neuen Antrag mit diesen Daten anlegen“**
- Daraus entsteht ein vorausgefüllter Entwurf (`mode='replacement'`, `source_card_id`) mit Kopie des Ausweises.
- Bei verbindlicher Einreichung, in einer Transaktion: neue Karte mit neuer Nummer **und** Rückzug der alten (`withdrawal_reason = "Ersetzt durch Antrag ⟨Nr.⟩"`, `withdrawal_source='replacement'`), Eintrag in `application_replacements`, gegenseitige Links in Orlina, TOP-Kopplung wie beim Rückzug.
- Ist die alte Karte inzwischen gesperrt oder zurückgezogen, wird die Einreichung mit Erklärung abgewiesen. Der Entwurf bleibt erhalten.
- Verfällt der Entwurf, bleibt der alte Antrag unverändert.

### Phase 9: Prüfen

**Öffentlich: `/antragssiegel` → „Antrag prüfen“**
- Upload bis 25 MB, Verarbeitung nur im Arbeitsspeicher, keine Speicherung
- eigener Rate-Limit-Scope und Zeitfalle
- Ergebnisse:
  - **Echt**, wenn die Prüfsumme einer Antragsfassung entspricht: „Antrag ⟨Nr.⟩, Fassung ⟨n⟩, eingereicht am …“ mit „aktuell“, „durch neuere Fassung ersetzt“ oder „zurückgezogen“
  - **Echter Antragsbescheid**, wenn die Prüfsumme einem Bescheid einer gesperrten Karte entspricht
  - **Verändert**, wenn die Datei mit einer bekannten Fassung beginnt (`pdf_length` und Prüfsumme), danach aber ergänzt wurde
  - **Nicht bekannt**
- Die Ausgabe enthält nur Angaben, die ohnehin im Dokument stehen.

**Intern**
- Prüfsummenvergleich bei jedem Download von Antrags-PDF, früheren Fassungen und Bescheid. Bei Abweichung Fehler statt Datei.
- An der Karte: „Gesiegelt ✓“ mit Zertifikat, Fingerabdruck und Zeitpunkt. Beim Bescheid die Signaturen.
- Werkzeug **„Datei prüfen“** für angemeldete Nutzer: dieselbe Prüfung, zusätzlich Link zur Karte bei Board-Lesezugriff. Bescheide ungesperrter Karten werden nur bei Board-Lesezugriff erkannt.

### Phase 10: Kassenbuch, Exporte, Reports

**Kassenbuch**
- `source-files.ts` kopiert zusätzlich den Bescheid (`cashbooks/<Buch>/decisions/<Karte>/<Anhang>/<SHA256>.pdf`) mit Prüfsumme. Bei gesperrten Karten ist er endgültig.
- ZIP, Nextcloud-Archiv und Nachlieferungen schließen ihn ein.
- Buchungseditor: **„Überweisungsdaten aus Anlage B übernehmen“** füllt Kontoinhaber, IBAN und Bank der aktuellen Fassung. Alles bleibt änderbar und erscheint im Verlauf. Rechte wie bei der Antragsauswahl im Kassenbuch.

**Antragsdeckblatt** (Ausbau der bisherigen „Übersicht pro Antrag“)
- Nummer, Fassung, Titel, Antragsteller, Veranstaltung mit Datum, Ort und Teilnehmerzahl
- Summen A/B/gesamt, beantragt und genehmigt
- Entscheidung samt Datum oder „Bescheid: Entwurf, noch nicht freigegeben“

**Reihenfolge**

| Export | Reihenfolge |
|---|---|
| Sitzungs- und Finanz-Antragsexport | Deckblatt → Bescheid → Antrag → gegebenenfalls Studierendenausweis (nach Feld- und Boardrechten) |
| Kassenbuch-Report „Buchungsvorgänge“ | Buchungsbeleg → Deckblatt → Bescheid → Antrag → Quittungen |
| Karten-ZIP / Nextcloud | Bescheid als normaler Anhang |

- Ungesperrte Bescheide in internen Exporten: Kennzeichnung auf dem Deckblatt und im Lesezeichen „Antragsbescheid (Entwurf)“.

### Phase 11: Abschluss

- Öffentliche API: Finanzmodul ausgeschlossen, dokumentiert in `docs/PUBLIC_API.md` und OpenAPI, Vertragstests angepasst
- `CLAUDE.md`: neue Abschnitte zu Antragsportal, Bescheid, Siegel, Pflichtspalten, Rückzug
- README: Siegelzertifikat, Entwurfs-Wartungslauf, Chromium als Voraussetzung für das Portal
- Link zur Datenschutzerklärung eintragen, sobald vorhanden

---

## 4. Tests

Alle DB- und Browsertests laufen ausschließlich gegen isolierte, migrierte Testdatenbanken mit temporären Upload-Verzeichnissen und synthetischen Zertifikaten.

| Bereich | Prüfungen |
|---|---|
| Pflichtspalten | Erstellen ohne Rollen abgewiesen, Löschschutz, Abgelehnt muss Sperrspalte sein, paarweise verschieden, Bestandsboards gesperrt bis zur Zuordnung, Jahresabschluss mit vier Spalten |
| Entwürfe | Anlegen nur mit Ausweis, Revision, Verlängerung der Frist, Ablauf und Löschung samt Datei, 20er-Grenze, Token nur gehasht |
| Validierung | Grenze je Standort und Standortwechsel, Angebote mit Preis, Begründung bei günstigerem Angebot, IBAN, 50 Positionen, Links, Steuerzeichen |
| Einreichung | atomar, keine Dateireste bei Rollback, `data_hash` gegen Vorschau, PDF-Job mit Wiederholung, Routing- und Pflichtfeldprüfung |
| Siegel | pyHanko: Siegel gültig, jede Änderung bricht es (P=1). Zertifikat erzeugen und hochladen, Wechsel, alte Siegel bleiben gültig. |
| Sperre der Datei | Antrags-PDF über UI, Server Actions, REST und MCP weder ersetzbar noch löschbar, PDF-Editor gesperrt |
| Genehmigte Beträge | Übernehmen mit und ohne Überschreiben, Revision, Freeze nach Sperre |
| Einplanung | Rote Anzeige bei Abweichung, Speichern bleibt möglich |
| Bescheid | Erzeugen, Wechseln mit endgültiger Löschung, veraltet, `signOnly` serverseitig, Signatur inkrementell, Sperre ohne bzw. mit veraltetem Bescheid abgewiesen, Warnung ohne Signatur, vor der Sperre nicht öffentlich |
| Änderungsfassung | nur in Änderungsspalten, Höchstzahl 10, Artwechsel des alten PDFs, Kartenfelder aktualisiert, Konkurrenz zweier Einreichungen |
| Rückzug | bis zur Sperre, Markierung, Verschieben, TOP-Kopplung nur bei offener Sitzung und unbehandeltem TOP, Finanzauswertung |
| Neu stellen | Rückzug erst bei Einreichung, Abweisung bei inzwischen gesperrter alter Karte, Ausweis-Kopie, Verknüpfung |
| Prüfen | echt / verändert / unbekannt, Bescheid nur bei gesperrten Karten öffentlich, keine Speicherung, Rate-Limit |
| Kassenbuch | Bescheid-Kopie mit Prüfsumme, Anlage-B-Übernahme nur Kontoinhaber, IBAN und Bank |
| Exporte | Reihenfolge, Entwurfskennzeichnung, Rechtefilter |
| Migration | Bestand bleibt byte-gleich, keine automatischen Rollen, Finanzmodul-Standorte bleiben erhalten |
| Browser (Desktop + Mobil) | kompletter Assistent einschließlich Fortsetzen per Link und Seitenleiste, Vorschau, Einreichen, interne Bearbeitung, Bescheid mit Signatur, Sperre, Statusseite, Änderung, Rückzug, Neu stellen, Antragssiegel-Prüfung |

---

## 5. Reihenfolge und Umfang

| Phase | Inhalt | Umfang | hängt ab von |
|---|---|---|---|
| 1 | Pflichtspalten, Zurückgezogen-Spalte | mittel | – |
| 2 | Datenmodell Portal | mittel | 1 |
| 3 | Siegelzertifikat, Seite Antragssiegel | mittel | 2 |
| 4 | Entwürfe, Assistent | **groß** | 2 |
| 5 | Antrags-PDF, Einreichung, alter Weg entfernt | groß | 3, 4 |
| 6 | Antragsinformationen, genehmigte Beträge, Einplanung, `event_date` | mittel | 5 |
| 7 | Bescheid, Sperre, Statusseite | mittel | 6 |
| 8 | Änderungsfassung, Rückzug, Neu stellen | mittel | 1, 7 |
| 9 | Prüfen (öffentlich und intern) | klein bis mittel | 3, 7 |
| 10 | Kassenbuch, Exporte, Reports | mittel | 7 |
| 11 | API-Ausschluss, Doku | klein | alle |

Ab Phase 5 können Anträge über das Portal eingereicht werden. Für den Produktivbetrieb sollten mindestens die Phasen 1 bis 7 abgeschlossen sein.

---

## 6. Umsetzungsnotizen

- Migrationen: `0121_application_board_roles` (Pflichtspalten), `0122_application_portal`
  (Portal, Siegel, Bescheid, Rückzug). Fachlogik in `lib/application-portal/`.
- Abweichung zu Abschnitt 2: Der Standort wird im Schritt „Angaben zu dir“ gewählt,
  weil die Grenze für Vergleichsangebote je Standort gilt.
- Bescheide werden über den vorhandenen PDF-Viewer im Modus „nur signieren“ signiert;
  die Signatur wird wie bisher inkrementell angehängt.
- Das neue Kartenfeld „Veranstaltungsdatum“ ist bei Bestandsboards zunächst
  ausgeblendet (Migration), bei neuen Boards sichtbar.
- Für Portal-Karten bleibt der REST/MCP-Vertrag unverändert; ergänzt ist nur das
  optionale Feld `acknowledgeUnsigned` beim Sperren.
