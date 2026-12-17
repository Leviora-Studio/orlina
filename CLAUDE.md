# Orlina — Projektkontext für Claude Code

## Projektübersicht
Web-App zur Verwaltung von Anträgen in Gremien (z. B. Studierendenvertretungen, Vereinen, Ausschüssen).

Zwei Bereiche:
- **Öffentlich** — Studierende reichen Anträge über ein Formular ein, sehen Statusseite; außerdem öffentliches **Feedback** (siehe „Umfragen & Feedback") und öffentliches **Inventar** mit Ausleih-Anfrage (siehe „Inventar- & Entleihsystem")
- **Intern** — das Gremium verwaltet Anträge auf **mehreren Kanban-Boards** (Login erforderlich)

Öffentlich außerdem das **Beschlussregister** (`/beschlussregister`, optional eigene Domain), siehe „Beschlussregister“.

Die Boards sind **allgemeine Kanban-Boards** und auch **unabhängig vom öffentlichen Formular** nutzbar. Das öffentliche Formular ist nur *eine* Quelle: Eingaben werden je nach gewähltem **Standort** automatisch in ein vom Admin festgelegtes Board + Spalte eingespeist (siehe „Standorte & Formular-Routing").

**Sechs Module** teilen sich Nutzer, Gruppen und das Freigabemodell:
1. **Kanban/Anträge** — Boards, Karten, Anhänge (Kern)
2. **Finanzen** (`/finanzen`) — Haushaltsplan + Ausgabenauswertung über Quell-Boards
3. **Inventar & Ausleihe** (`/intern/inventar`) — Gegenstände, Leihvorgänge, Anlagenverzeichnis
4. **Vorlagen** (`/vorlagen`) — Board- und Finanzvorlagen
5. **Sitzungen** (`/intern/sitzungen`) — eigenständige Sitzungsplanung, Themenspeicher und Tagesordnung
6. **Beschlussregister** (`/intern/beschlussregister`, öffentlich `/beschlussregister`) — Beschlüsse in vom Admin angelegten Unterregistern

### Name und Marke

Die App heißt **Orlina** (Claim „Gremienmanagement“). Das vollständige Markenpaket liegt in `orlina-assets/`, die verwendeten Logos unter `public/brand/`, Favicons/Icons in `app/favicon.ico`, `app/icon.svg`, `app/apple-icon.png` und `public/icons/`, das Vorschaubild in `public/og-image.png` (Einsatzregeln: DESIGN.md §2.6). Sichtbare Texte, Seitentitel, PDF-Metadaten und -Kopfzeilen, Signatur-App-Name, Siegelname neuer Zertifikate, E-Mail-Betreff und Message-ID, OpenAPI-Titel, MCP-Servername und Doku verwenden „Orlina“. Der Standard-Absendername der System-E-Mails ist „Orlina“.

**Technische Kennungen:**
- PDF-Markierungen `OrlinaFreeText` (Freitextfelder des Editors) und `OrlinaSecondSignerPlaceDate` (zweites Ort-/Datumsfeld im Kassenbuch). Ältere, teils bereits signierte PDFs tragen frühere Namen (`LEGACY_APP_TEXT_KEY` in `lib/pdf-edit.ts`, `LEGACY_CASHBOOK_SECOND_PLACE_DATE_FIELD` in `lib/cashbook-types.ts`). Sie werden weiter erkannt, weil eine Umbenennung in vorhandenen Dokumenten Signaturen bräche; ein bearbeitetes altes Freitextfeld erhält die neue Markierung.
- Session-Cookie `__Host-orlina_session` in Produktion, lokal (http) `orlina_session` (`lib/auth/session.ts`); der OIDC-Login-State liegt getrennt im kurzlebigen Cookie `__Host-orlina_oidc` bzw. `orlina_oidc` (10 Minuten), damit ein Aufruf von `/api/auth/login` eine bestehende Anmeldung nicht verändert. Ein Cookie mit früherem Namen (`LEGACY_SESSION_COOKIE`) wird nie gelesen, nur beim nächsten Schreiben (Anmeldung, Profilabgleich, Abmeldung) gelöscht. Diese Bereinigung kann 14 Tage (maximale Sitzungsdauer) nach dem Update einer bestehenden Installation entfallen.
- Seitenleisten-Cookie `orlina_sidebar` und localStorage-Schlüssel `orlina:*` (Board-Ansicht, Tabellenspalten, Dichte, eingeklappte Tagesordnung).
- PostgreSQL-Sitzungsvariablen `orlina.trash_*` und `orlina.year_*` (nur transaktionslokal; gesetzt in `lib/trash.ts`, `lib/card-trash.ts`, `lib/fiscal-years.ts`). Migrationen vor `0127` und die Upgrade-Tests, die einen Stand davor nachstellen, verwenden frühere Namen.
- HKDF-Salt `orlina-key-derivation` (`lib/crypto.ts`): leitet aus `AUTH_SECRET` nur Schlüssel für kurzlebige HMACs ab (Zeitfalle 6 h, Rate-Limit, Entwurfslimit je Client und Tag, Idempotenz-Bindung 30 Tage, MCP-Downloadlinks 5 min). Gespeicherte Geheimnisse hängen an `ENCRYPTION_KEY`.
- Token-Kürzel: persönliche API-Tokens `orl_…` (`API_TOKEN_PREFIX`, `lib/api-token.ts`), MCP-Zugangs-/Refresh-Tokens `omcp_a_…`/`omcp_r_…`. Refresh-Tokens werden über ihren Hash gefunden, unabhängig vom Kürzel.
- OAuth-Scope `orlina` der MCP-Verbindungen (beworben in den Metadaten; andere Scopes werden abgewiesen, der Scope wird nicht gespeichert).
- Word-Textmarke `ORLINA_AGENDA_END` (neben „Ende“) begrenzt beim Hochladen einer Vorlage den vorgeschlagenen Musterbereich.
- Datenbankname/-nutzer: Standard `orlina` in `docker-compose.yml`, einstellbar über `POSTGRES_USER`/`POSTGRES_DB`.
- Systemkonto `orlina-system` / Subject `orlina:system` (erkannt über `is_system`).
- Lokale Testumgebung `docker/local-test` (Projekt `orlina-local-test`, Datenbank `orlina_local_test`, OIDC-Client `orlina-local-test`, Schlüssel `ORLINA_*` in `.env.local`). Test-Umgebungsvariablen heißen `ORLINA_*`, Testdatenbanken `orlina_workflows_*`, temporäre Upload-Ordner `orlina-cashbook-test-*`.

Das GitHub-Repository heißt `Leviora-Studio/orlina`; die CI pusht das Image nach `ghcr.io/leviora-studio/orlina` (`docker-compose.yml`, Version über `ORLINA_TAG`). Nextcloud-Ausweichdateien heißen `Name_Orlina.ext`.

---

## Tech-Stack
- **Framework:** **Next.js (App Router) + React + TypeScript** — Full-Stack (Frontend + Backend in einem Codebase). Server-Logik via Route Handlers / Server Actions, läuft auf Node.js.
- **Datenbank:** **PostgreSQL** über `pg` (node-postgres), Schema/Queries mit **Drizzle ORM** (CHECK-Constraints & partielle Indizes). Läuft als eigener Container (docker-compose).
- **Styling/UI:** Tailwind CSS (o.ä.); Kanban-Drag&Drop mit React-Lib (z.B. `dnd-kit`)
- **Validierung:** `zod` für Formular-/API-Eingaben
- **Auth:** **ausschließlich SSO/OIDC** — eigener OIDC-Client (`jose`, PKCE, `state`/`nonce`, `iss`/`aud`/`exp`-Prüfung) in `lib/oidc.ts`, Session als verschlüsseltes Cookie via `iron-session`. **Kein lokales Passwort** in dieser App (`users.password_hash` ist eine Altlast und wird nirgends gelesen).
- **PDF-Generierung:** erzeugte Dokumente (Empfangsbestätigung mit QR-Code, Tabellenexporte, Reports, Buchungsbelege, Protokollvorlage, Tagesordnung) als HTML-Templates, serverseitig mit Chromium über `playwright-core` gerendert (`lib/pdf-render/`); Zusammenführen, Lesezeichen und Fallback mit `pdf-lib`. PDF-Bearbeitung und Signatur bleiben reines `pdf-lib`.
- **UI-Gestaltung:** verbindliche Vorgaben in `DESIGN.md` (Tokens, Shell, Komponenten, PDF-Design); Optik bewusst nah an der ursprünglichen Oberfläche (Slate, fette Titel, Orlina-Blau aus den Logofarben, DESIGN.md §2.4, Marke §2.6) mit der Ordnung des Redesigns; App in System-Schrift, PDFs mit eingebettetem IBM Plex (OFL, `app/fonts/`), Icons `lucide-react`.
- **Live-Updates:** Postgres-Trigger auf `cards` → `pg_notify`; eine dedizierte LISTEN-Verbindung verteilt die Events über einen In-Process-EventEmitter an **SSE**-Streams (`lib/realtime.ts`, `lib/sse.ts`) — kein Polling.
- **Secrets:** Node-`crypto` (AES-256-GCM) zum Verschlüsseln der board-eigenen Nextcloud-Zugangsdaten (Schlüssel aus `.env`)
- **Bilder:** `sharp` zum Zuschneiden/Verkleinern der Profilbilder
- **Nextcloud:** `webdav`-Client (npm)
- **PDF-Viewer/Editor:** `react-pdf` (pdf.js) rendert Anhänge **in-app** (Modal) statt im Browser-Tab; Bearbeitung (Freitext, Formularfelder) + Signatur werden serverseitig mit `pdf-lib` ins PDF geschrieben.
- **PDF-Signatur (PAdES):** kryptografische, prüfbare Signatur über `@signpdf/signpdf` + `@signpdf/signer-p12` + `@signpdf/placeholder-pdf-lib` (CMS/PKCS#7 detached). `.p12`-Parsing mit `node-forge`. Läuft ausschließlich serverseitig (Privatschlüssel verlässt den Server nicht).
- **Deployment:** Docker (Next.js Standalone-Server auf Node, persistente Volumes für DB + Uploads) — siehe „Deployment (Docker)"

---

## Nutzerverwaltung & Berechtigungen

Drei Konzepte: **globale Rolle**, **Board-Eigentümer** und **Board-Freigabe**.

1. **Globale Rolle** (`admin` / `template_manager` / `user`)
   - **Admin:** darf in der App **alles** — alle Boards sehen/verwalten, Gruppen verwalten, Nutzer anlegen/verwalten und **andere Nutzer zu Admin oder Template-Verwalter ernennen** (Admin = vollwertig). Einziger Zugang zum Admin Panel.
   - **Template-Verwalter** (`template_manager`): wie ein normaler User, darf **zusätzlich** Board- **und** Finanz-Templates verwalten (`/vorlagen/...`). Kein Zugang zum Admin Panel.
   - **User:** sieht nur Boards, für die er berechtigt ist; darf **eigene Boards erstellen** und dort Nutzer/Gruppen einladen.

> **Rollenwechsel** macht nur der Admin (geschützt durch Tipp-Wörter: `ADMIN` zum Befördern zum Admin, `TEMPLATE` zum Template-Verwalter, `ENTZIEHEN` zum Herabstufen). Der letzte Admin und man selbst können nicht degradiert werden.
2. **Board-Eigentümer** — `owner_id` und zusätzliche Einträge in `board_owners`, `finance_board_owners` bzw. `inventory_board_owners` bilden gleichberechtigte Eigentümer. Wer ein Board erstellt, bleibt zunächst dessen einziger Eigentümer. Alle Eigentümer dürfen es vollständig verwalten; Admins dürfen unabhängig davon jedes Board verwalten.
3. **Board-Freigabe** (`board_access`) — Eigentümer/Admin geben ein Board **an einen Nutzer oder eine Gruppe** mit **Lesend** (`read`) oder **Lesend und schreibend** (`write`) frei. Direkte und Gruppenfreigaben werden kombiniert; jede passende Schreibfreigabe hat Vorrang. Vollständige Verwaltung bleibt Eigentümern/Admins vorbehalten; normale Boards und Antragsboards können zusätzlich die unten beschriebenen begrenzten Verwaltungsrechte vergeben.

> **Gruppen erstellen/verwalten darf nur der Admin.** User können vorhandene Gruppen nur zu ihren eigenen Boards einladen, aber keine Gruppen anlegen/ändern.

### Entscheidungen
- **Login ausschließlich über SSO/OIDC.** Konten entstehen per **JIT-Provisioning** beim ersten Login; die App legt selbst keine Konten an und kennt keine Passwörter.
- **Login-Kennung:** `preferred_username` aus dem SSO (System-E-Mails über instanzweites SMTP). Verknüpfung zum SSO-Konto über `users.sub` (OIDC-Subject).
- **Benutzername unveränderlich:** kommt vom SSO, in dieser App von niemandem änderbar
- **Passwort/Anzeigename/E-Mail:** werden **zentral im SSO** gepflegt, nicht in Orlina. `/intern/konto` zeigt sie nur an und bietet „Profil neu abgleichen" (`resyncProfileAction`). Es gibt **keine** Passwort-Ändern- oder Passwort-Reset-Funktion.
- **Konten:** `/admin/users` vergibt Rollen und kann Konten lokal deaktivieren/reaktivieren. Die Sperre wird bei jeder Anfrage geprüft, ändert das SSO-Konto nicht, widerruft über `users.session_version` alle bisherigen Browsersitzungen. Reaktivierung erfordert eine neue Anmeldung. Selbstdeaktivierung und das Deaktivieren des letzten aktiven Admins werden verhindert. Eine endgültige Kontolöschung erfolgt weiterhin im SSO.
- **Profilbild:** optional je Nutzer (Upload/Ersetzen/Entfernen unter `/intern/konto`). Ohne Bild → generierter Avatar aus den **Initialen des Benutzernamens** (z.B. deterministische Farbe). Bild wird quadratisch zugeschnitten/verkleinert gespeichert.
- **Board-Stati:** pro Board konfigurierbar (siehe Workflow); Nextcloud-Archiv-Trigger auf normalen Boards und Antragsboards wählbar; Done nur auf normalen Boards
- **Board-Zugriff:** Lesen oder Lesen und Schreiben; vollständige Verwaltung bleibt Eigentümern/Admins vorbehalten. Bei normalen Boards und Antragsboards sind ausdrücklich delegierte Teilbereiche möglich
- Ein Nutzer kann in **mehreren Gruppen** sein (n:m)
- **Mehrere Eigentümer:** Eigentümer und Admins dürfen aktive Personen zusätzlich ernennen. Nur Admins dürfen andere Eigentümer entfernen; jede Person darf selbst austreten. Alle Änderungen verlangen serverseitig `ERNENNEN` bzw. `ENTZIEHEN`. Der letzte Eigentümer kann auch von Admins nicht entfernt werden.
- **Eigentümer deaktiviert:** Das Board bleibt bestehen. Es gibt keine automatische Ernennung eines Admins; ein Admin muss sich bei Bedarf ausdrücklich zum Eigentümer machen, bevor er den letzten anderen entfernt. `owner_id` bleibt als kompatibler Verweis auf genau einen tatsächlichen Eigentümer erhalten. Beim Austritt dieser Person wird unter Ressourcensperre ein verbleibender Eigentümer eingetragen. Zusätzliche Eigentümer erzeugen keine impliziten Quell-Board-Freigaben für Finanzboards.

### Begrenzte Verwaltungsrechte für Boards

Eigentümer/Admins vergeben am Ende der normalen Board-Einstellungen im Bereich **„Verwaltungsrechte vergeben“** zusätzliche personenbezogene Rechte (`board_managers`, Migration `0102_board_managers`). Auswählbar sind ausschließlich aktive Personen mit bereits bestehendem Schreibzugriff, direkt oder über eine Gruppe. Bestehende Boards erhalten beim Update keine automatischen Verwaltungsfreigaben. Eigentümer und Admins brauchen keine zusätzliche Ernennung.

Die Delegation erlaubt genau **Pflichtspalten** (Antragsboards) bzw. **Trigger-Spalten** (normale Boards), **Email-Settings**, **Freigaben**, **Spalten**, **Kartenfelder**, **Automatische Antragsnummer**, **Konten/Standard-Konto** und **Nextcloud-Archiv**. Jede zugehörige Server Action prüft `requireBoardSettingsAccess`; der Einstellungsbutton und die Seite verwenden dieselbe Live-Berechtigung. Ohne aktuellen Schreibzugriff oder bei deaktiviertem Konto ruht die Delegation sofort, auch nach Gruppenänderungen; bei erneutem Schreibzugriff wird sie wieder wirksam. Eigentümer/Admins können sie unabhängig davon vollständig entziehen.

`canManageBoard`/`requireBoardManage` bleiben bewusst auf vollständige Verwaltung beschränkt. **Allgemein/Umbenennen**, **Bürokraft**, **Anweisungsformular**, **Eigentümerschaft/Löschen** und die **Vergabe/der Entzug von Verwaltungsrechten** sind nicht delegiert; direkte Aufrufe der betreffenden Aktionen werden ebenfalls abgewiesen. Die Delegation gilt nur für normale Boards und Antragsboards, nicht für Leih-System-Boards, Finanzboards oder Kassenbücher. Inventare haben eine separate, auf vier Bereiche begrenzte Delegation (siehe unten). Vollständige Verwaltungsprüfungen bleiben unverändert. Delegierte Personen sind in REST/MCP weiterhin Mitglieder, keine Eigentümer. Es gibt keine neuen Bearer-/MCP-Endpunkte für Einstellungen oder die Ernennung; öffentliche API und Status-Token bleiben unverändert.

### Datenmodell (PostgreSQL)

> Konzeptionelle Spezifikation. Umgesetzt wird das Schema in **Drizzle ORM** (TypeScript, pg-core); die folgende SQL-Notation beschreibt Tabellen, Beziehungen und Constraints. Die Karten-Tabelle heißt `cards`.

```sql
users          (id, username UNIQUE,                     -- preferred_username aus dem SSO
                sub UNIQUE NULL, name NULL, email NULL,  -- OIDC-Subject + Profil aus dem SSO
                password_hash NULL,                      -- ALTLAST: seit der SSO-Umstellung nie gelesen
                role TEXT CHECK(role IN ('admin','template_manager','user')), is_active, session_version,
                avatar_path NULL, signature_path NULL, created_at)  -- avatar_path leer → Initialen-Fallback
-- Signatur-Zertifikat (verschlüsselt): cert_p12_enc, cert_pass_enc, cert_subject,
-- cert_not_after, cert_uploaded_at — siehe „PDF-Viewer, -Editor & digitale Signatur"

groups         (id, name UNIQUE, description, created_at)        -- z.B. "Gremium A"

user_groups    (user_id FK→users, group_id FK→groups,            -- n:m
                PRIMARY KEY(user_id, group_id))

boards         (id, name, description, owner_id FK→users, created_at)  -- Eigentümer = Ersteller

board_access   (id, board_id FK→boards ON DELETE CASCADE,
                user_id  FK→users  NULL ON DELETE CASCADE,
                group_id FK→groups NULL ON DELETE CASCADE,
                CHECK ((user_id IS NULL) != (group_id IS NULL)), -- genau EINES gesetzt
                UNIQUE(board_id, user_id), UNIQUE(board_id, group_id))

board_statuses (id, board_id FK→boards ON DELETE CASCADE, name,
                position INTEGER, is_archive_trigger INTEGER DEFAULT 0, created_at)
-- Archiv-Trigger: beliebig viele Spalten je Board möglich. Erreicht ein Antrag
-- EINE der Trigger-Spalten und ist
-- die Nextcloud-Archivierung aktiv, wird archiviert.

-- Nextcloud-Archiv pro Board (1:1), eigene Verbindung je Board:
board_archive  (board_id PK FK→boards ON DELETE CASCADE,
                enabled INTEGER DEFAULT 0,
                nc_url, nc_username, nc_password_enc,   -- Passwort verschlüsselt (AES-256-GCM)
                target_folder)

-- Antragsnummern pro Board (1:1). Format: {prefix}{zähler}{sep?}{year}{sep?}{code},
-- leere Blöcke werden übersprungen. Zähler `next` erhöht sich automatisch.
board_numbering (board_id PK FK→boards ON DELETE CASCADE,
                 enabled, prefix, year, code, separator DEFAULT '_', padding DEFAULT 0,
                 next INTEGER DEFAULT 1)
-- cards.number = vergebene Antragsnummer (Text, NULL = keine).
--   Vergabe atomar (UPDATE … next=next+1 … RETURNING) beim Formular-Eingang und
--   beim BEHALTEN einer manuellen Karte (Verwerfen verbraucht keine Nummer).
--   Bei aktiviertem Feld durch jeden Board-Nutzer mit Schreibrecht editierbar; Zähler bleibt davon unberührt.
--   Keine Eindeutigkeitsgarantie (Dubletten durch Reset/leere Blöcke bewusst erlaubt).

board_instruction_forms (board_id PK FK→boards ON DELETE CASCADE,
                         enabled DEFAULT false,
                         filename, path, size, uploaded_at, uploaded_by NULL)
-- Board-Eigentümer/Admin hinterlegen genau eine PDF-Vorlage. Aktivierung ist
-- nur mit einer unverschlüsselten, lesbaren Vorlage mit mindestens einer Seite
-- möglich. Board-Nutzer mit Schreibrecht erstellen daraus im Karten-PDF-Editor neue Anhänge:
-- <Antragsnummer>_Anweisung1.pdf, <Antragsnummer>_Anweisung2.pdf, ... .
-- Die aktuelle Antragsnummer wird unter Kartensperre übernommen; ohne Nummer
-- heißen die Dateien Anweisung1.pdf usw. Die nächste Nummer folgt auch auf
-- passend benannte manuelle Uploads und alte Namen wie Anweisung 1.pdf,
-- auch nach Änderung der Antragsnummer. Ersetzen/Deaktivieren/Löschen
-- wird gegen parallele Erstellung versioniert und unter Board-Sperre gespeichert.

-- Karte gehört zu genau einem Board und steht in einer Status-Spalte dieses Boards:
-- location_id = Herkunft aus dem öffentlichen Formular (NULL bei manuell angelegten Karten)
cards          (id, board_id FK→boards, status_id FK→board_statuses, location_id FK→locations NULL,
                title, applicant, token UNIQUE,
                created_at, updated_at,            -- updated_at = "Letzte Änderung", auto bei jeder Änderung/Statuswechsel
                creator_user_id  FK→users NULL,   -- "Ersteller"
                assignee_user_id FK→users NULL,   -- "Zugewiesen zu"
                deadline NULL,
                meeting  NULL,                     -- frei wählbares Datum "Sitzung"
                decision_ref NULL,                 -- Freitext "Beschlussreferenz"
                requested_amount NULL,             -- beantragter Betrag in Cent
                priority TEXT NULL CHECK(priority IN ('low','middle','high')),
                notes NULL,                        -- Freitext "Notizen"
                position INTEGER DEFAULT 0)        -- Reihenfolge in der Spalte (Drag&Drop sortierbar)
-- Dokumente/Anhänge separat in attachments (siehe "Karten — Felder & Anhänge")

-- Kommentare & Aktivität pro Karte (rein intern, NIE öffentlich):
card_comments  (id, card_id FK→cards ON DELETE CASCADE,
                user_id FK→users NULL, body, created_at)
card_activity  (id, card_id FK→cards ON DELETE CASCADE, user_id FK→users NULL,
                type,    -- created|status|assignee|attachment_added|attachment_removed
                detail, created_at)               -- vorgerenderter deutscher Text
```

### Board-Ansicht
- **Ansichten:** Kanban, gruppierte Liste, Tabelle und Kalender auf demselben Board. Suche und Filter bleiben beim Wechsel erhalten; alle Ansichten beachten die aktivierten Kartenfelder und zeigen nur nicht archivierte Karten.
- **Liste:** Board-Spalten erscheinen in ihrer bestehenden Reihenfolge als aufklappbare Kategorien mit Trefferanzahl. Einzelne oder alle Kategorien auf-/zuklappen; unter „Gruppen auswählen“ persönlich ausblenden, unten im Bereich „Ausgeblendet“ mit Trefferanzahl wieder einblenden. Suche/Filter zeigen passende ausgeblendete Gruppen vorübergehend, ohne die gespeicherte Auswahl zu ändern; Karten öffnen und Status über die vorhandene Verschiebeaktion ändern (einschließlich Status-Triggern).
- **Tabelle:** Titel und Status sowie auswählbare aktivierte Metadaten-/Betragsspalten; Sortierung über Spaltenüberschriften (Beträge numerisch, leere Werte zuletzt). Die Reihenfolge aller Tabellenspalten einschließlich Titel und Status ist per Drag-and-drop am Griff direkt in der Tabellenüberschrift oder in „Tabellenspalten auswählen“ persönlich änderbar und zurücksetzbar. Status direkt auswählbar. Anhänge und längere Notizfelder bleiben in der Kartendetailansicht.
- **Kalender:** Monatsraster oder Terminliste nach Deadline bzw. Sitzung, nur wenn das jeweilige Feld aktiviert ist; Monatsnavigation, Heute und separater Bereich für Karten ohne Datum. Auf kleinen Bildschirmen wird die Terminliste angezeigt. Kalenderdaten werden nicht per Drag&Drop verändert.
- **Suchnavigation:** Bei aktiver Suche oder Filtern scrollt Kanban horizontal zur ersten Treffer-Spalte; die Liste zeigt nur Treffergruppen und öffnet sie vorübergehend, ohne gespeicherte Klappzustände zu überschreiben. Die Tabelle setzt ihren horizontalen Ausschnitt auf den Titel zurück. Der Kalender behält einen Monat mit Treffern bei oder springt zum frühesten Treffer-Monat; reine Treffer ohne Datum erscheinen ohne leeres Monatsraster. Manuelle Monatsnavigation bleibt möglich, der Suchfokus bleibt erhalten.
- **Persönliche Anzeige:** Gewählte Ansicht, eingeklappte Kategorien und Reihenfolge/Sichtbarkeit der Tabellenspalten werden lokal im Browser pro Nutzer und Board gespeichert. Keine zusätzlichen API-Endpunkte oder Datenbankmigrationen.
- **Filter** (clientseitig): Textsuche (Titel/Antragsteller), Priorität, Zugewiesen, „nur überfällig" (Deadline < heute).
- **Karten sortierbar** per Drag&Drop innerhalb/zwischen Spalten (`cards.position`); Reihenfolge wird persistiert.
- **Kommentare** und **Aktivitäts-/Statushistorie** je Karte — nur in der internen Detailansicht, nicht auf der öffentlichen Statusseite.
- **Ausgeblendete Felder:** Auch Archiv und Statistik beachten die aktuellen Kartenfelder. Die Historie zeigt keine alten Deadlines/Zuweisungen ausgeblendeter Felder und verwendet für Datei-/Archivereignisse allgemeine Texte ohne historische Dateinamen oder Pfade. Gespeicherte Werte und Historieneinträge bleiben erhalten.

### Zugriff & Verwaltung (Logik)
- **Sehen** (`canAccessBoard`): `role='admin'` **oder** Eigentümer **oder** `board_access` mit eigener `user_id` **oder** mit einer `group_id` aus seinen Gruppen.
- **Verwalten** (`canManageBoard` — umbenennen, Stati, Freigaben, löschen): `role='admin'` **oder** Eigentümer.
- **Guards** (Server-Funktionen, werfen `notFound()`/`redirect()` — in *jedem* Handler aufrufen, nie nur im UI ausblenden):
  - `requireUser` / `requireAdmin` / `requireTemplateManager` (`lib/auth`)
  - `requireBoardAccess` / `requireBoardManage` (`lib/authz`)
  - `requireFinanceAccess` / `requireFinanceManage` (`lib/finance`)
  - `requireInventoryBoardAccess` / `requireInventoryBoardManage` (`lib/inventory`)
- Alle drei Board-Arten (Kanban, Finanzen, Inventar) benutzen dasselbe Muster: `canAccess*` erlaubt Lesen über jede passende Freigabe; `canEdit*` verlangt mindestens eine passende direkte oder Gruppenfreigabe mit `access_level='write'`. Admin/Eigentümer haben volle Rechte. `canManage*` bleibt Admin/Eigentümer vorbehalten. Leihvorgangsboards spiegeln auch die Schreibrechte des Inventars.
- **Bürokraft (normale Kanban-Boards):** In den Einstellungen einen bereits berechtigten aktiven Nutzer auswählen und Ausgangs-/Zielspalten getrennt freigeben. `board_office_roles` und `board_office_statuses` (Migration 0071) sind standardmäßig inaktiv und erteilen selbst keinerlei Leserecht. Direkte/Gruppen-Schreibrechte sowie Eigentümer/Admin-Rechte haben Vorrang und bleiben unverändert. Ohne Schreibrecht darf die Person ausschließlich aktive Karten von erlaubten Ausgangsspalten in erlaubte, andere Zielspalten bewegen; Karteninhalte, Kommentare, Anhänge, Anlage/Löschen, Wiederherstellung und reine Umsortierung bleiben gesperrt. Bewegte Karten werden ans Zielende angehängt. Normale Status-Automatismen laufen weiterhin. Entzogene Leserechte heben die Zusatzberechtigung sofort auf.
- **Bürokraft-Durchsetzung:** Kanban, Liste/Tabelle und Kartendetail bieten nur passende Ziele; Server Actions prüfen die aktuellen Spalten unter Kartensperre erneut. Die DB erzwingt, dass konfigurierte Spalten zum Board gehören. REST/MCP erlauben alternativ zu vollem Schreibrecht ausschließlich `PATCH /cards/{id}` mit genau `statusId` bei passender Bürokraft-Regel und weiterhin erforderlichem `scope=write`; Misch-Patches und andere Schreibaktionen bleiben gesperrt. Keine zusätzlichen externen Endpunkte.
- **Migration 0070:** Alle vorhandenen Personen- und Gruppenfreigaben in `board_access`, `finance_board_access` und `inventory_board_access` erhalten `access_level='write'` (`NOT NULL DEFAULT 'write'`, DB-Constraint für `read|write`). Neue UI-Freigaben starten mit Lesend; die Auswahl ist serverseitig validiert. Freigaben können geändert oder entfernt werden; die effektiven Rechte werden bei jedem Aufruf live geprüft.
- **Nur lesend:** keine Kartenanlage/-änderung/-löschung, Statuswechsel, Wiederherstellung, Kommentare, Uploads, PDF-Bearbeitung/Signierung, Datei-/Ordnerorganisation, Inventaränderungen, Mängel- oder Leihaktionen. Lesen, Suche, Filter und Downloads bleiben möglich. Status-Links mit öffentlichen Bearbeitungsmöglichkeiten werden nur Schreibern angezeigt.
- **Finanz-Schreibrecht:** Haushaltsplan über `/finanzen/{id}/plan` bearbeiten (Bestätigungsdialog vor Anzeige der Eingabefelder, auch bei Direktaufruf); Einstellungen, Konten/Quellen und Freigaben bleiben Eigentümer/Admin vorbehalten. Die Bearbeitung in den Einstellungen verwendet denselben Planeditor. Er weist auf automatisches Speichern hin; jede Position zeigt ausstehende Änderungen, laufendes Speichern, erfolgreichen Abschluss oder einen Fehler mit Wiederholungsmöglichkeit an. Fehler erhalten den Eingabeentwurf.
- **Hinweis bei Finanz-Freigaben:** Der Freigabebereich erklärt ausdrücklich, dass Schreibzugriff das Anlegen, Ändern und Löschen von Haushaltstiteln und ihren davon-Positionen einschließlich Titelnummern, Bezeichnungen und Beträgen erlaubt. Boardverwaltung bleibt Eigentümern/Admins vorbehalten; Rechte auf Antragsboards oder Kassenbücher werden dadurch nicht erweitert. Leserechte einschließlich Ansichts- und Exportfunktionen werden ebenfalls erläutert.
- **API/MCP:** Schreiben benötigt zugleich live Schreibrecht am Board und Token-/Grant-`scope=write`; reine Lesefreigaben ergeben bei Schreibaufrufen `403`. Externe Endpunkte und öffentliche Token-Verträge bleiben unverändert.

### Typed confirmations

Every in-app dialog that asks the user to type a confirmation word sends the actual
input to its Server Action. The server validates it before mutations, in addition
to the existing live authorization checks. `DeleteConfirm` forwards its input only
when `requireWord` is enabled; click-only dialogs keep their existing behavior.
`lib/confirmation.ts` shares deletion and role-change word rules. Role changes
select the expected word from the locked, current target role, not from client
state. Legacy exported deletion form actions also require the `confirmation`
field, so their former checkbox cannot bypass the typed confirmation.
See `docs/CONFIRMATION_AUDIT.md` for the complete dialog inventory and regression
coverage. These are session-bound safeguards; REST/MCP contracts and permissions
are unchanged. Confirmation words express intent and do not replace authorization.

### Bootstrap & Sicherheit
- Erst-Admin via SSO: der in `.env` als `ADMIN_USER` gesetzte SSO-Benutzer wird beim **ersten Login** automatisch Admin (JIT-Provisioning; kein Passwort in dieser App, kein Admin-Seed)
- Secrets aus `.env`: `AUTH_SECRET` (Session/Cookies), `ENCRYPTION_KEY` (AES für Nextcloud-Credentials)
- Schutz: letzten Admin und sich selbst nicht entfernen/degradieren
- Cookie-Flags `HttpOnly`/`Secure`/`SameSite`, CSRF-Schutz (Server Actions prüfen Origin; Route Handlers entsprechend absichern), einfaches Rate-Limit am Login

---

## Nextcloud-Integration

> **WICHTIG — Abgrenzung:** Die App ist eigenständig. Anträge/Karten und Kanban-Boards leben **ausschließlich in PostgreSQL**, nicht in Nextcloud Deck. Nextcloud dient ausschließlich der optionalen, abschließenden Archivierung von Kartenanhängen.

- **Archivierung ist eine reine Board-Einstellung** (an/aus pro Board, Default: **aus**). **Keine globale Verbindung** — jedes Board bringt seine **eigene Nextcloud** mit: URL + Zugangsdaten + Zielordner.
- **Nextcloud-Trigger-Status pro Board (normale Boards und Antragsboards)** (Status-Spalte mit `is_archive_trigger`). Erreicht ein Antrag diese Spalte **und** ist die Archivierung für das Board aktiv, werden die aktuell am Antrag hängenden Dateien automatisch in einen Unterordner des board-eigenen Zielordners hochgeladen. Maßgeblich ist der bestätigte öffentliche Status: In einer noch unbestätigten Sperrspalte findet kein Upload statt. Das dauerhafte Sperren speichert den Archivauftrag in derselben Transaktion; die Übertragung startet nach dem Commit; normale Archivspalten und weitere Spaltenwechsel bereits gesperrter Karten lösen sie unmittelbar aus. Erfolgreiche Archive bleiben einmalig je Karte.
- Konfiguriert wird das in den **Board-Einstellungen** (Eigentümer/Admin oder ausdrücklich ernannte Board-Verwalter), nicht im globalen Admin Panel.
- Zugriff über WebDAV / Nextcloud-API; keine weitere Nextcloud-Funktionalität.
- **Sicherheit:** Zugangsdaten **verschlüsselt** in der DB (AES-256-GCM via Node-`crypto`, Schlüssel aus `.env`). Empfehlung: Nextcloud-**App-Passwort** statt Hauptpasswort. Passwortfeld im UI nur schreibend („gesetzt"-Anzeige, ersetzen statt anzeigen); ändern sich URL oder Benutzername, muss das Passwort neu eingegeben werden (wie bei SMTP), damit ein gespeichertes Passwort nie an ein neues Ziel geht. Gespeichert werden nur öffentliche `https://`-URLs ohne Steuerzeichen; der Zielordner darf keine `.`/`..`-Segmente (auch prozentkodiert), Backslashes, `?`, `#` oder Steuerzeichen enthalten (geprüft beim Speichern und in `normalizeBase()`, `lib/nextcloud-config.ts`). Der Verbindungstest meldet nur einen allgemeinen Fehler.
- Archivordner verwenden den konfigurierten, bereinigten Namen ohne automatisch ergänzte Karten-ID. Gleichnamige Ordner werden wiederverwendet. Uploads verwenden bedingtes Anlegen: Bereits vorhandene identische Dateien werden bei Wiederholungen wiederverwendet. Bei anderem Inhalt wird die Orlina-Datei daneben als `Name_Orlina.ext` abgelegt; weitere Konflikte verwenden `Name_Orlina_2.ext`, `Name_Orlina_3.ext` usw. Auch identische Ausweichdateien werden bei Wiederholungen wiederverwendet. Ausweichnamen respektieren die UTF-8-Bytegrenze und reservieren die Pfade anderer Anhänge; vorhandene Dateien werden nie überschrieben. Der Inhaltsvergleich liest höchstens bis zur ersten Abweichung und hat eine Zeitgrenze. Vorhandene abgeschlossene Archive werden nicht umbenannt.


---

## Workflow

> Stati sind **pro Board konfigurierbar** (anlegen/umbenennen/sortieren/löschen, Archiv-Trigger setzen — in den **Board-Einstellungen** durch Eigentümer/Admin oder ausdrücklich ernannte Board-Verwalter). Beim Erstellen eines Boards werden die Spalten aus einem **Template** kopiert (von Admin **oder** Template-Verwalter unter `/vorlagen/boards` verwaltet, siehe „Board-Templates"). Das per `db:seed` angelegte Default-Template heißt **„Antragsboard"** und hat **7 Spalten**: *Eingegangen · Geplant für Sitzung · Abgelehnt · Warten auf Nachreichung · Angenommen · Quittungen erhalten · Anweisung erfolgt* (letztere = Archiv-Trigger). Der folgende Ablauf beschreibt den fachlichen Gremien-Prozess dahinter (Spaltennamen müssen damit nicht 1:1 übereinstimmen).
>
> **Grundsatz — keine Schritt-Automatismen:** Der fachliche Ablauf unten besteht aus **manuellen** Tätigkeiten des Gremiums. Insbesondere werden **nie Anhänge automatisch gelöscht**, und Statuswechsel ziehen keine inhaltliche Bearbeitung nach sich.
>
> Die **vollständige Liste** der Automatismen — alle an eine pro Board konfigurierte Spalte oder Uhrzeit gebunden, alle standardmäßig **aus**:
> 1. **Nextcloud-Archivierung** — Archiv-Trigger-Spalte erreicht **und** Archivierung am Board aktiv → Dateien werden hochgeladen (bei Fehlschlag automatischer Retry).
> 2. **Anweisungsdatum** (`instruction_date`) — altes Kartenfeld bleibt erhalten und manuell bearbeitbar; keine automatische Datumssetzung mehr.
> 3. **Überweisungsdatum** (`transfer_date`) — altes Kartenfeld bleibt erhalten und manuell bearbeitbar; keine automatische Datumssetzung mehr.
> 4. **Done-Sweep (nur normale Boards)** — Karten in der „Done"-Spalte werden täglich zur eingestellten Uhrzeit archiviert (nur ausgeblendet, nichts gelöscht).
> 5. **Quittungs-Gate** — erst beim abschließenden öffentlichen Einreichen wandert die Karte aus einer aktuell ausgewählten Quellspalte in die gemeinsame Zielspalte. Beliebig viele Quellen, keine historische Freigabe.
> 6. **Antragsnummer** — wird bei aktiver Board-Nummerierung automatisch vergeben.
> 7. **Leihvorgang-Sync** (Inventar) — die Spalte der Leihkarte setzt den Vorgangsstatus (siehe „Inventar- & Entleihsystem").
> 8. **Trigger-Zuweisungen** — jeder verfügbare Board-Trigger (Nachreichung, Rückmeldung, Nextcloud-Archiv; Done-Spalte nur auf normalen Boards) kann beim Auslösen optional **alle Zuweisungen entfernen** und/oder **zusätzlich Nutzer zuweisen** (siehe „Trigger-Zuweisungen").
> 9. **Rückzug über das Antragsportal** — zieht Antragstellende ihren Antrag zurück, werden offene, noch nicht behandelte Finanz-Unter-TOPs offener Sitzungen auf „Zurückgezogen“ gesetzt (siehe „Antragsportal für Finanzanträge“).

### Trigger-Zuweisungen

Trigger-Spalten, Trigger-Zuweisungen und Bürokraft-Einstellungen behalten ihre aktuelle Formularauswahl nach dem Speichern und bei Validierungsfehlern. Ein nativer Reset-Listener verhindert, dass React beim Abschluss einer Server Action Häkchen auf veraltete Anfangswerte zurücksetzt.
In den Board-Einstellungen hat jeder Trigger zwei optionale Zuweisungs-Aktionen:
**„Alle Zuweisungen entfernen"** (Haken) und **„Zusätzlich zuweisen zu"**
(Nutzer mit Board-Zugriff; leer = niemand zusätzlich). Reihenfolge: erst
entfernen, dann zuweisen. Ausgelöst wird
- bei **Done-Spalte (nur normale Boards) und Nextcloud-Archiv** durch
  das **Erreichen** der jeweiligen Spalte per Verschieben (Board, Kartendetail,
  REST/MCP, öffentliche Rückmeldung) — Nextcloud auch bei deaktivierter
  Archivierung, Done nicht erst beim Sweep. Neu angelegte Karten lösen nicht aus.
- bei **Nachreichung** durch das öffentliche Einreichen der Nachreichung,
- bei **Rückmeldung** durch das abschließende öffentliche Einreichen; danach
  folgen die Trigger der erreichten Zielspalte.

Lösen mehrere Trigger gleichzeitig aus, laufen sie in der Reihenfolge von
`TRIGGER_KINDS` (`lib/constants.ts`). Nutzer, die inzwischen keinen
Board-Zugriff mehr haben, werden übersprungen. Ist „Zugewiesen zu" am Board
ausgeblendet, passiert nichts. Jede tatsächliche Änderung erscheint als
Aktivität „Automatisch (Trigger „…")" ohne Nutzer (System). Bei einem
REST-PATCH mit Spaltenwechsel **und** `assigneeUserIds` gilt die explizite Liste.
Logik: `lib/trigger-assignments.ts`; Daten: `board_trigger_assignments`
(`board_id`, `trigger`, `clear_assignees`) + `board_trigger_assignees`
(`board_id`, `trigger`, `user_id` FK→users CASCADE), Migration 0069.

### 1. Eingegangen
- Studierender reicht Formular ein (inkl. Pflichtfeld **Standort**)
- App erstellt internen Antrag (Karte) im **Ziel-Board + Ziel-Spalte des gewählten Standorts** (siehe „Standorte & Formular-Routing") — typischerweise eine „Eingegangen"-Spalte, aber pro Standort konfigurierbar
- Anhänge werden lokal am Antrag gespeichert: Finanzantrag, Studierendenausweis, ggf. Anlage A/B
- Studierender erhält Status-Link + downloadbare PDF-Eingangsbestätigung

### 2. Geprüft → Geplant für Sitzung
- Das Gremium prüft intern, verschiebt die Karte im eigenen Board

### 3. Angenommen / Abgelehnt
- Das Gremium entfernt bei Bedarf alte Anhänge (Originalantrag etc.) **manuell** und lädt den unterschriebenen Antrag als neuen Anhang hoch (kein Automatismus)

### 4. Wartend auf Auflagen
- Warten auf Quittung vom Antragsteller

### 5. Warten auf Antwort
- Quittung wird als Anhang hochgeladen

### 6. Anweisung erfolgt ← **Archivierungs-Trigger (einziger Nextcloud-Kontakt)**
- Das Gremium lädt die Anweisung manuell als Anhang hoch oder erstellt sie aus
  der optionalen Board-Vorlage über **Neue Anweisung erstellen**. Das ausgefüllte
  PDF wird als fortlaufend nummerierter normaler Kartenanhang gespeichert.
- Diese Spalte ist (in der Default-Vorlage) der **Archiv-Trigger**: Ist die Nextcloud-Archivierung des Boards aktiv, legt die App **automatisch** einen Nextcloud-Ordner an (Verbindung/Zielordner aus den **Board-Einstellungen**), lädt alle aktuellen Anhänge des Antrags hoch und vermerkt den internen Nextcloud-Link am Antrag
- Ein weiterer Nutzer prüft abschließend anhand des Nextcloud-Ordners

---

## Antragsformular — Felder

| Feld | Typ | Pflicht | Format |
|------|-----|---------|--------|
| Standort | Auswahl | ✅ | Einfachauswahl, nur **aktivierte** Standorte: Standort A, Standort B, Standort C, Zentrale |
| Antragsgegenstand | Text | ✅ | Freitext, z.B. "Grillabend am FB5" |
| Antragsteller | Text | ✅ | Freitext, z.B. "Max Mustermann" |
| E-Mail-Adresse | E-Mail | ✅ | Kontaktadresse, ausschließlich intern sichtbar |
| Finanzantrag | Upload | ✅ | PDF (entspricht dem Karten-Slot „Finanzantrag") |
| Studierendenausweis | Upload | ✅ | PDF, PNG, JPG |
| Anlage A | Upload | ❌ | PDF |
| Anlage B | Upload | ❌ | PDF |

---

## Standorte & Formular-Routing

Das öffentliche Formular enthält ein Pflicht-Auswahlfeld **Standort**. Pro Standort legt der **Admin** fest, in welches **Board** und in welche **Spalte (Status)** ein eingereichter Antrag landet.

- **Vier Standorte** (Startbestand): Standort A, Standort B, Standort C, Zentrale
- Jeder Standort ist **aktivierbar/deaktivierbar** — nur aktivierte erscheinen im öffentlichen Formular
- Ein Standort ist erst auswählbar/aktivierbar, wenn ihm ein **Ziel-Board + Ziel-Spalte** zugewiesen wurde (sonst gäbe es kein Ziel)
- Die Ziel-Spalte muss zum Ziel-Board gehören (App-seitig geprüft). Öffentliches Formular, `GET /api/public/v1/locations` und die Einreichungslogik benutzen dafür **dieselbe** Abfrage (`listPublicLocations`) — ein Standort mit unvollständigem/falschem Routing erscheint nirgends zur Auswahl, statt erst beim Absenden abgewiesen zu werden
- **Leih-System-Boards sind kein zulässiges Ziel** (`boards.inventory_board_id`): Sie tragen nur die Tracking-Karten der Leihvorgänge, und die öffentlichen Antrags-/Feedback-Routen weisen Karten von dort mit 404 ab — der Status-Link führte also ins Leere. Die Admin-Auswahl bietet sie nicht an, `setLocationTargetAction` lehnt sie ab, und Auswahlliste wie Einreichungslogik filtern sie zusätzlich heraus (gilt für Feedback-Bereiche genauso)
- **Löschschutz:** Ein Board/eine Spalte kann **nicht gelöscht** werden, solange ein Standort darauf zeigt — der Admin muss das Routing vorher umstellen (daher `locations.target_*` **nicht** `ON DELETE CASCADE`)
- Beim Zuweisen eines Ziel-Boards sowie beim Aktivieren eines Standorts müssen `applicant`, `submitter_email`, `finance_request` und `student_card` bereits aktiviert sein. Fehlende Pflichtfelder werden namentlich gemeldet; optionale `annex_a`/`annex_b` bleiben konfigurierbar. Solange mindestens ein Standort (auch deaktiviert) auf das Board zeigt, sperren Oberfläche und Server das Deaktivieren dieser Pflichtfelder. Routing und Feldkonfiguration werden über dieselbe Board-Sperre serialisiert. Erst nach Entfernen aller entsprechenden Zuordnungen sind die Felder wieder frei konfigurierbar; ihre Werte bleiben erhalten. Migration `0087` korrigierte zuvor bereits aktive Zuordnungen.
- Konfiguration im Admin Panel unter `/admin/standorte`

### Datenmodell (Ergänzung)
```sql
locations  (id, name UNIQUE, enabled INTEGER DEFAULT 1, position,
            target_board_id  FK→boards         NULL,
            target_status_id FK→board_statuses NULL)
-- target_status_id muss zu target_board_id gehören (App-Logik)
-- Startbestand: Standort A, Standort B, Standort C, Zentrale

-- cards bekommt zusätzlich location_id (Herkunft); NULL = manuell auf Board angelegt
```

Bei Einreichung: App erzeugt den Antrag auf `target_board_id` in Spalte `target_status_id` des gewählten Standorts und setzt `antraege.location_id`. Manuell direkt auf einem Board angelegte Karten haben kein `location_id`.

---

## App-Struktur

```
/                        → Antragsformular (öffentlich)
/status/{token}          → Statusseite für Antragsteller (öffentlich, nur per Token): Status ansehen, Dokumente ansehen, PDFs nachreichen; bei Portal-Anträgen zusätzlich Angaben, Fassungen, Bescheid (nach Sperre), Änderung/Rückzug
/antrag/neu              → Antragsportal: neuen Finanzantrag beginnen (Studierendenausweis hochladen)
/antrag/fortsetzen       → Antragsentwurf über den Entwurfslink fortsetzen
/antrag/entwurf/{token}  → Antragsassistent (nur per Entwurfslink); /vorschau (PDF-Vorschau), /entwurfslink (PDF)
/beschlussregister       → Öffentliches Gesamtregister der Beschlüsse (nur wenn der Admin es freigeschaltet hat): Suche, Gültigkeits-, Unterregister- und Jahresfilter, Sortierung
/beschlussregister/{id}  → Öffentliche Fassung eines Beschlusses
/antragssiegel           → Fingerabdrücke der Siegelzertifikate und öffentliche Prüfung von Antrags-PDFs/Bescheiden
/status/{token}/pdf      → Eingangsbestätigung als PDF (öffentlich, nur per Token)
/feedback                → Öffentliches Feedback-Formular (Bereichsauswahl, Name, Freitext)
/feedback/status/{token} → Statusseite eines Feedbacks (öffentlich, nur per Token)
/feedback/status/{token}/pdf → Feedback-Eingangsbestätigung als PDF
/inventar                → Öffentliche Inventare (nur vom Admin freigegebene) — Einstieg
/inventar/{id}           → Öffentliche Inventarliste: suchen/filtern + Ausleihe anfragen
/inventar/status/{token} → Statusseite eines Leihvorgangs (öffentlich, nur per Token)
/api/status/{token}/attachment/{id} → Öffentlicher Datei-Abruf per Token (nur finance_request/annex_a/annex_b/other; KEIN Studierendenausweis)
/api/attachment/{id}/fields → Ausfüllbare AcroForm-Felder eines PDF-Anhangs (für den In-App-Editor; Board-Zugriff)
/api/v1/...              → REST-API mit persönlichen Bearer-Tokens — siehe docs/API.md
/login                   → Login-Seite (SSO)
/finanzen                → Liste der zugänglichen Finanzübersichten; kein Anlegen außerhalb des Admin-Panels
/finanzen/{id}           → Finanzansicht: 1) Haushaltsplan 2) Live-Ausgaben 3) tatsächliche Ausgaben 4) Antragsübersicht
/finanzen/{id}/einstellungen → Name, Freigaben, Haushaltsplan-Editor (Eigentümer/Admin); kontobasierte Übersichten zeigen Konto und Haushaltsjahr (festgelegt in der Jahre-Übersicht), bisherige Übersichten zusätzlich betroffene Konten, Ausgaben-Konten-Override, Quell-Boards mit Verfallen-Spalte und Kassenbuch
/finanzen/{id}/export    → XLSX/CSV-Export der Finanzübersicht
/intern                  → Startseite: Dashboard + Navigations-Buttons zu den Bereichen
/intern/boards           → Alle zugänglichen Kanban-Boards (persönlich sortierbar)
/intern/aufgaben         → „Meine Aufgaben": board-übergreifend die eigenen/zugewiesenen Karten
/intern/datei-pruefen    → Antrags-PDFs und Antragsbescheide auf Echtheit prüfen
/intern/konto            → Eigenes Konto: Profilbild, Signatur-Zertifikat + Unterschriftsbild, API-Tokens, „Profil neu abgleichen". Benutzername/Anzeigename/Passwort kommen aus dem SSO
/intern/board/neu        → Board erstellen (jeder eingeloggte Nutzer)
/intern/board/{id}       → Kanban-Board (Board-Zugriff erforderlich)
/intern/board/{id}/archiv → Erledigte (weggeräumte) Karten des Boards + wiederherstellen
/intern/board/{id}/statistik → Auswertung des Boards (Kennzahlen, Verteilungen)
/intern/board/{id}/einstellungen → Board verwalten: Stati + Freigaben + Kartenfelder + Nextcloud-Archiv (Eigentümer/Admin oder begrenzte Verwaltungsrechte für die freigegebenen Bereiche)
/intern/card/{id}      → Detailansicht eines Antrags
/intern/beschlussregister → Freigegebene Unterregister + Einstieg ins Gesamtregister
/intern/beschlussregister/gesamt → Gesamtregister: öffentliche Beschlüsse + nicht öffentliche der eigenen Unterregister; /gesamt/{id} öffentliche Fassung
/intern/beschlussregister/{id} → Unterregister: alle Beschlüsse einschl. nicht öffentlicher; /neu (Schreibrecht)
/intern/beschlussregister/beschluss/{id} → Beschluss: Angaben, Gültigkeit, Verlauf; /bearbeiten (Schreibrecht)
/intern/inventar         → Zugängliche Inventar-Boards (persönlich sortierbar)
/intern/inventar/neu     → Inventar-Board erstellen (jeder eingeloggte Nutzer)
/intern/inventar/gesamt  → Gesamtinventar (Anlagenverzeichnis) — Nur-Ansicht für alle eingeloggten Nutzer
/intern/inventar/{id}    → Inventarliste: Gegenstände + laufende Leihvorgänge (Board-Zugriff)
/intern/inventar/{id}/archiv → Defekte/verlorene Gegenstände
/intern/inventar/{id}/einstellungen → volle Verwaltung durch Eigentümer/Admin; delegierte Verwaltung nur für Email-Settings, Freigaben, Felder und automatische Inventarnummer
/intern/inventar/item/{itemId} → Detailansicht eines Gegenstands (Vorgänge, Mängel, Belege)
/intern/inventar/loan/{loanId} → Detailansicht eines Leihvorgangs
/vorlagen                → Vorlagen-Bereich (Admin ODER Template-Verwalter): Einstieg zu Board- und Finanzvorlagen
/vorlagen/boards         → Board-Templates: Liste + anlegen/umbenennen/löschen/duplizieren
/vorlagen/boards/{id}    → Board-Template bearbeiten: Spalten anlegen/umbenennen/per Drag&Drop sortieren/löschen
/vorlagen/finanzen       → Finanz-Templates: Liste + anlegen/umbenennen/löschen/duplizieren
/vorlagen/finanzen/{id}  → Finanz-Template bearbeiten: Haushaltsplan-Positionen (Auto-Speichern)
/admin                   → Admin Panel (nur für Admins sichtbar)
/admin/users             → Nutzerverwaltung (Rollen, lokale Deaktivierung/Reaktivierung; endgültiges Löschen im SSO)
/admin/groups            → Gruppenverwaltung (anlegen, Mitglieder) — nur Admin
/admin/boards            → Übersicht/Verwaltung ALLER Boards (Admin-Aufsicht)
/admin/finanzboards      → alle Finanzboards verwalten (nur Admin); neue Finanzübersichten entstehen in der Jahre-Übersicht
/admin/jahre             → Jahre-Übersicht: Haushaltsjahre anlegen (nur Admin)
/admin/jahre/{id}        → Haushaltsjahr: Konten mit je einem Kassenbuch und einer Finanzübersicht, Antragsboards, Übertrag ins Folgejahr, Sperren und Archivieren (nur Admin)
/admin/archiv            → Lesende Archiv-Freigaben an Personen/Gruppen (nur Admin)
/archiv                  → Archiv: archivierte Haushaltsjahre (Admins und Archiv-Freigaben, nur lesend)
/archiv/{jahr}           → Archiviertes Jahr mit den Ordnern Antragsboards, Kassenbücher, Finanzübersichten
/admin/beschlussregister → Beschlussregister: öffentliche Sichtbarkeit, Unterregister anlegen/sortieren; /{id} Name, Beschlussnummer, Freigaben, Löschen (nur Admin)
/admin/inventar          → Inventare: öffentliche Sichtbarkeit je Inventar-Board schalten (nur Admin)
/admin/inventar/gesamt   → Gesamtinventar konfigurieren: einbezogene Boards + Mindestpreis (nur Admin)
/admin/standorte         → Standorte: anlegen/umbenennen/löschen + aktivieren/deaktivieren + Ziel-Board/-Spalte (nur Admin)
/admin/umfragen          → Feedback-Bereiche: wie Standorte, aber fürs Feedback-Formular (nur Admin)
/admin/priorities        → Prioritäten: Bezeichnung + Farbe je Stufe anpassen (nur Admin)
/admin/accounts          → Konten: Auswahloptionen für das Kartenfeld „Konto" verwalten (nur Admin)
/admin/siegel            → Siegelzertifikat des Antragsportals erzeugen/hochladen, Verlauf, Kompromittiert-Markierung (nur Admin)
/admin/formular          → Antragsformular: Dateien („Wichtige Dokumente") verwalten, die öffentlich auf der Antragsseite erscheinen (nur Admin)
```

> Pfade = Next.js-App-Router-Routen (z.B. `app/status/[token]`, `app/intern`, `app/admin/...`). Interne APIs (z.B. Nutzer-Typeahead für Ersteller/Zugewiesen, Upload-Endpunkte) als Route Handlers unter `app/api/...` bzw. via Server Actions.

### Navigation (nach Login)
Desktop: einklappbare Seitenleiste (`components/shell/Sidebar.tsx`) mit Logo, Schnellsuche (⌘K/Strg K, nur bereits geladene Navigationsziele, kein neuer Endpunkt), den gruppierten Bereichen (Startseite · Aufgaben · Arbeit: Boards, Sitzungen, Beschlussregister · Finanzen: Finanzen, Kassenbuch · Ressourcen: Inventar, Archiv, Datei prüfen · Verwaltung: Vorlagen, Admin Panel; Kassenbuch/Finanzen nur bei Zugriff, Archiv nur für Admins und Archiv-Freigaben) und unten Einklappen sowie Kontomenü (Mein Konto, Verbindungen, Abmelden). Eingeklappt bleibt eine 60 px schmale, schwebende Icon-Leiste (abgerundet, mit Abstand und Schatten wie eine Karte) mit Tooltips. Die Wahl liegt im reinen Darstellungs-Cookie `orlina_sidebar` (`expanded`/`collapsed`), damit der Server ohne Flackern die richtige Breite rendert; ohne Wahl ist die Leiste unter 1280 px eingeklappt und darüber ausgeklappt. Der interne Bereich unterbindet elastisches Überscrollen, damit die Leiste nie mitrutscht. Einstellungsseiten halten auf großen Bildschirmen ihren Seitenkopf oben fest; die Abschnittsnavigation steht direkt darunter. Kopf und Navigation stehen ab dem ersten Pixel still; die Navigationsspalte ist schon vor dem Laden der Seitenskripte reserviert. Alle öffentlichen Seiten verwenden denselben Rahmen (Logo, Bereiche und Überschrift an fester Stelle, Inhalte in voller Rahmenbreite). Mobil: Kopfleiste mit Suche und Konto sowie untere Tab-Leiste (Start · Aufgaben · Boards · Finanzen bei Zugriff · Mehr). Das Admin Panel nutzt eine gruppierte Bereichsnavigation statt einzelner Tabs; Kopf und Navigation bleiben dort wie bei Einstellungsseiten stehen.

**Persönliche Reihenfolge weiterer Übersichten (Migration 0132):** Wie Boards, Finanzübersichten und Inventare lassen sich auch Sitzungsbereiche (`/intern/sitzungen`), Beschluss-Unterregister (`/intern/beschlussregister`) und Kassenbücher (`/intern/kassenbuch`) am Griff persönlich sortieren, per Zeiger und Tastatur (Leertaste, Pfeiltasten, Leertaste; `components/SortableCardGrid.tsx`). `user_meeting_area_order`, `user_resolution_register_order` und `user_cashbook_order` (Nutzer- und Ressourcen-FK mit Kaskade, `position ≥ 0`) speichern nur die Darstellung und vergeben keine Rechte. Die Server Actions in `app/intern/actions.ts` übernehmen ausschließlich Einträge, die die Person beim Speichern live sehen darf (`accessibleAreas`/`accessibleRegisters`/`accessibleCashbooks`); unbekannte, fremde, doppelte oder ungültige IDs werden ignoriert. Speichervorgänge einer Person werden per Advisory-Lock serialisiert und sind idempotent. Noch nicht einsortierte Einträge folgen der Standardreihenfolge: Bereiche nach Name, Unterregister nach der Admin-Reihenfolge, Kassenbücher nach Kalenderjahr absteigend und Name. Die Admin-Reihenfolge der Unterregister und das öffentliche Beschlussregister bleiben unberührt. Wie bei den bisherigen Reihenfolge-Tabellen gibt es keine Papierkorb-Sperren: Zeilen gelöschter Ressourcen werden nicht angezeigt und verschwinden mit der endgültigen Löschung. Keine REST-/MCP-Erweiterung.

Nach dem Login landet jeder Nutzer auf der **Startseite** (`/intern`): Dashboard plus Buttons zu den Bereichen, eingeblendet nach Rolle/Rechten:
- **Boards** (`/intern/boards`), **Finanzen** (`/finanzen`), **Inventar** (`/intern/inventar`), **Meine Aufgaben** (`/intern/aufgaben`) — jeder Nutzer
- **Neues Board erstellen** — jeder Nutzer
- **Mein Konto** (`/intern/konto`) — jeder Nutzer; Benutzername/Anzeigename kommen aus dem SSO und sind hier nicht änderbar
- **Vorlagen** (`/vorlagen`) — nur für Admin **und** Template-Verwalter sichtbar
- **Admin Panel** (`/admin`) — nur für Admins sichtbar
- **Logout**

Die Startseite zeigt standardmäßig **Meine Aufgaben**, **Boards**,
**Finanzübersichten**, **Inventare**, **Sitzungsbereiche**, **Beschlussregister**
und **Kassenbücher**. Die letzten drei sind nur verfügbar (Abschnitt und Auswahl),
wenn die Person mindestens einen Sitzungsbereich, ein Unterregister bzw. ein
Kassenbuch sehen darf; ihre Kacheln sind dieselben wie auf den Übersichtsseiten
(`MeetingAreaGrid`, `RegisterGrid`, `CashbookGrid`) und nutzen deren persönliche
Reihenfolge. Über „Startseite anpassen“ kann jeder Nutzer die Abschnitte unabhängig
ein- oder ausblenden und ihre Reihenfolge per Drag-and-drop am Ziehgriff festlegen. Die Einstellung
liegt im vorhandenen `user_task_prefs.config`-JSONB; bei älteren Einstellungen
werden fehlende Abschnitte ergänzt und entfernte Abschnitte ignoriert, ohne
zuvor ausgeblendete Abschnitte wieder einzuschalten.

**Board-Einstellungen** erreicht man **am jeweiligen Board** (Button in der Board-Ansicht, für Eigentümer/Admin und berechtigte Board-Verwalter sichtbar) → `/intern/board/{id}/einstellungen`, **nicht** über die Startseite.

### Status-Token
- Wird bei Einreichung zufällig generiert (30-stellig, ~175 bit)
- Wird nicht per Mail verschickt — wird am Ende der Einreichung angezeigt
- Antragsteller sieht: aktuellen Status + Datum der letzten Änderung
- **Dokumente ansehen:** Finanzantrag, Anlage A/B und „weitere Dateien" sind über den Token herunterladbar (so sieht man z.B. später die unterschriebene Version). Der **Studierendenausweis bleibt intern** (nicht öffentlich).
- **Dateien einreichen (append-only):** Allgemeine PDFs behalten ihren Namen; Quittungen werden ausschließlich im zusätzlich freigeschalteten Quittungsbereich hochgeladen. Öffentlich kann **nichts bearbeitet/gelöscht/überschrieben** werden. Max. Anzahl begrenzt (Missbrauchsschutz); Archiv-Trigger sperren Uploads.
- **Intern nie sichtbar:** Kein interner Bereich zeigt Status-Links oder -Tokens an (Anträge, Feedback, Leihanfragen) — weder Seiten noch Client-Props, Downloads, Archive, E-Mail-Regeln, REST/MCP-Antworten oder Live-Updates. Sonst könnte das Gremium im Namen der Antragstellenden handeln. Interne Abfragen verwenden `internalCardColumns` (`lib/db/internal-columns.ts`) bzw. `internalLoanColumns`; `getLoanById`/`listLoans` liefern `InternalInventoryLoan` ohne Token. `pg_notify` überträgt nur `boardId` und `cardId` bzw. `loanId`; öffentliche Streams lösen ihren Token einmal beim Abonnieren auf und filtern dann nach der ID. Statusseiten und ihre Token-Routen werden mit `Referrer-Policy: no-referrer` und `Cache-Control: private, no-store` ausgeliefert (Streams nur `no-referrer`). Verliert jemand seinen Link, hat er keinen Zugriff mehr; im Notfall kann das Gremium das erzeugte PDF zusenden. Bewusst verbleibende Restrisiken: Bestätigungsaufträge in `email_outbox` enthalten den Link bis zum Versand (fehlgeschlagene höchstens 14 Tage; wer SMTP kontrolliert, erhält diese Mails ohnehin), und ein Idempotenz-Replay der öffentlichen API gibt `statusUrl` an denselben Client-Hash zurück. Interne Uploads, Ersetzungen und Löschungen bleiben erlaubt (z. B. von Hand angehängte Quittungen) und werden unveränderlich protokolliert (siehe „Unveränderliches Dateiprotokoll“).

### Eingangsbestätigung (PDF, downloadbar)
Enthält:
- Antragsgegenstand
- Antragsteller
- Eingangsdatum + Uhrzeit
- Status-Link (`https://deine-app.de/status/{token}`)
- Hinweis: "Bitte speichere diesen Link"

---

## Karten — Felder & Anhänge

Eine Karte (= Antrag) hat die folgenden Felder. **Welche Felder auf den Karten eines Boards sichtbar sind, ist pro Board einstellbar** (Board-Eigentümer + Admin).

| Feld | Typ | Quelle / Verhalten |
|------|-----|--------------------|
| Ersteller | Nutzer-Auswahl | Typeahead (tippen → Vorschläge) über Nutzer **mit Zugriff auf das Board** |
| Zugewiesen zu | Nutzer-Auswahl | Typeahead über Nutzer mit Board-Zugriff |
| Erstellungszeitpunkt | Datum/Zeit | **automatisch** bei Erstellung gesetzt (nicht editierbar) |
| Letzte Änderung | Datum/Zeit | **automatisch** aktualisiert bei jeder Änderung an der Karte **oder** Statuswechsel (nicht editierbar) |
| Deadline | Datum | Kalender-Auswahl |
| Sitzung | Datum | frei wählbares Datum (Kalender-Auswahl), z.B. Termin der Gremiensitzung |
| Beschlussreferenz | Text | optionales Freitextfeld (Spalte `decision_ref`), pro Board ab-/anschaltbar; z.B. „Beschluss 12/2026". Die Finanz-Antragsübersicht und ihre PDF-/Excel-Tabellenexporte lassen dieses Feld weg |
| Priority | Auswahl | drei feste Stufen low / middle / high; **Bezeichnung + Farbe je Stufe im Admin-Panel anpassbar** (`/admin/priorities`, Tabelle `priorities`) |
| Antragsnummer | Text (auto) | board-spezifische, automatisch vergebene Nummer (Spalte `number`); Konfiguration in den Board-Einstellungen (`board_numbering`). Anzeige-Toggle ist „nur optisch"; für alle Nutzer mit Board-Zugriff editierbar |
| Haushaltstitel | Text | optionales Freitextfeld (Spalte `budget_title`), pro Board ab-/anschaltbar; Verknüpfungs-Schlüssel zur Finanzübersicht |
| Beantragter Betrag | Euro | `requested_amount` (Cent) |
| Genehmigter Betrag | Euro | `approved_amount` (Cent); Eingabe in Euro, Anzeige „… €" |
| Tatsächliche Ausgaben | Euro | `actual_amount` (Cent); überschreibt in den Ausgaben-Views den genehmigten Betrag, sobald gesetzt |
| Anweisungsdatum | Datum | `instruction_date`; altes Kartenfeld, manuell mit Schreibzugriff editierbar, keine automatische Datumssetzung |
| Überweisungsdatum | Datum | `transfer_date`; altes Kartenfeld, manuell mit Schreibzugriff editierbar, keine automatische Datumssetzung |
| Konto | Auswahl | optionales Auswahlfeld; **Optionen frei vom Admin verwaltbar** (`/admin/accounts`, Tabelle `accounts`); `cards.account_id` FK→accounts (ON DELETE SET NULL) |
| Finanzantrag | PDF | Dokument-Slot (= der per Formular hochgeladene Finanzantrag) |
| Anlage A | PDF | Dokument-Slot |
| Anlage B | PDF | Dokument-Slot |
| Studierendenausweis | PDF/PNG/JPG | Dokument-Slot |
| Weitere PDFs | PDF (mehrere) | **beliebig viele** zusätzliche PDF-Anhänge — **nur intern** (nicht im öffentlichen Formular) |
| Notizen | Freitext | mehrzeiliger Textbereich |

- **Nutzer-Auswahl (Ersteller / Zugewiesen zu):** Tippen liefert Vorschläge aus den Nutzern, die Zugriff auf das jeweilige Board haben (Eigentümer + direkte Freigaben + Gruppen + Admins). Dafür ein gefilterter Such-Endpoint.
- **Anhänge — einheitliches Modell:** Die benannten Slots sind Anhänge mit festem `kind` (je max. 1, ersetzbar), „Weitere PDFs" sind `kind='other'` und **unbegrenzt**.
- **Interne Dateiordner:** Board-Nutzer mit Schreibrecht können direkt am Ticket Ordner erstellen,
  sichtbare Anhänge umbenennen (Dateiendung bleibt erhalten) und zwischen diesen
  Ordnern und dem Ticket-Hauptordner verschieben. Eine Ebene von Unterordnern;
  die Dokument-Slots und ihre Sichtbarkeitsregeln bleiben erhalten. Die Zuordnung
  ist DB-Metadatum, der lokale Speicherpfad bleibt unverändert. Slotersatz und
  PDF-Kopien übernehmen die Ordnerzuordnung. Öffentliche Antragsteller und
  Bearer-/MCP-APIs erhalten keine Ordnerverwaltung oder Ordner-Metadaten.
  Nextcloud archiviert die Struktur einschließlich leerer Ordner; das interne
  ZIP enthält die Ordner der sichtbaren Dateien. Kollisionen von Archivnamen
  erhalten deterministische ID-Suffixe, damit keine Datei überschrieben wird.
  Bereits erfolgte Nextcloud-Archivierungen bleiben Momentaufnahmen.
- **Ausgeblendete Anhangfelder sind eine serverseitige Grenze:** Die interne
  Download-/Formularfeld-Route, das Karten-ZIP sowie Bearbeiten und Löschen
  liefern bzw. verändern nur aktuell sichtbare Anhänge. Automatisch erstellte
  Anweisungen bleiben als ausdrücklich eigenständiger Workflow sichtbar, auch
  wenn „Weitere PDFs" ausgeblendet ist. Das bestehende öffentliche Statusmodell
  bleibt davon getrennt: Der Studierendenausweis ist dort immer ausgeschlossen.
- **PDF-Dateiänderungen sind konfliktgeschützt:** Ersetzen und Kopieren prüfen
  unter Kartensperre, ob der Quellanhang noch unverändert existiert; parallele
  Änderungen werden abgewiesen und neu geschriebene Dateien aufgeräumt. Auch
  bearbeitete/signierte Ergebnisse unterliegen der Grenze von 25 MB.
- **Titel**, **Erstellungszeitpunkt** und **Letzte Änderung** sind immer sichtbar (nicht abschaltbar).
- **Aktivierte Felder sind optional:** Aktiviert ein Board ein Feld, erscheint es auf allen Karten des Boards, **darf aber leer bleiben** (keine Pflichteingabe). Ausnahme bleiben die automatisch gesetzten Werte (Titel, Erstellungszeitpunkt, Letzte Änderung).

### Datenmodell (Ergänzung)
```sql
attachments       (id, card_id FK→cards ON DELETE CASCADE,
                   kind TEXT,   -- finance_request|annex_a|annex_b|student_card|other
                   folder_id NULL, -- composite FK (card_id, folder_id) → attachment_folders
                   filename, path, mime, size, uploaded_at, uploaded_by FK→users NULL)
attachment_folders (id, card_id FK→cards ON DELETE CASCADE, name,
                    UNIQUE(card_id, name), UNIQUE(card_id, id))
-- benannte Slots: max. 1 je (card_id, kind); 'other': beliebig viele

board_card_fields (board_id FK→boards ON DELETE CASCADE, field_key TEXT,
                   visible INTEGER DEFAULT 1, PRIMARY KEY(board_id, field_key))
-- field_key: number|applicant|budget_title|requested_amount|approved_amount|actual_amount|creator|assignee|
--            deadline|meeting|decision_ref|instruction_date|transfer_date|priority|account|
--            finance_request|annex_a|annex_b|student_card|other_pdfs|notes
-- "title" (Spalte title) ist IMMER sichtbar und NICHT abschaltbar.
```

---

## Board-Templates

Beim Erstellen eines Boards wählt man ein **Template** (Spalten-Vorlage). Die Spalten des Templates werden in das neue Board **kopiert** — danach ist das Board unabhängig (Template-Änderungen wirken nicht rückwirkend). Es gibt **keine** fest verdrahteten Default-Spalten mehr; das per `db:seed` angelegte Template **„Antragsboard"** (7 Spalten) ist nur der Startbestand.

- **Verwaltung durch Admin oder Template-Verwalter** unter `/vorlagen/boards` (anlegen, umbenennen, löschen, **duplizieren** → Kopie heißt „{Name} - copy"; Spalten anlegen/umbenennen/**per Drag&Drop sortieren**/löschen). Lösch-Bestätigungen laufen als **In-App-Modal** (kein Browser-Dialog).
- **Kein Archiv-Trigger im Template-Editor:** Die Nextcloud-/Archiv-Trigger-Spalte wird **nicht** mehr im Template gewählt, sondern erst **pro Board** in den Board-Einstellungen gesetzt. Das Schemafeld `is_archive_trigger` (s. u.) existiert weiter und wird beim Duplizieren mitkopiert, ist im Template-UI aber nicht mehr wählbar.
- Board löschen/Template löschen sind unabhängig (Boards kopieren die Spalten, kein FK auf Templates).

> **Finanz-Templates** (`/vorlagen/finanzen`) funktionieren analog: Haushaltsplan-Vorlagen mit Haushaltstiteln (Titelnummer, Bezeichnung, Art, Ansatz) und „davon“-Positionen (nur Bezeichnung und Betrag, ohne eigene Titelnummer), **anlegen/umbenennen/löschen/duplizieren**; der Haushaltsplan-Editor **speichert automatisch** (kein Speichern-Button). Haben davon-Positionen Beträge, ist der Ansatz des Titels deren Summe (serverseitig synchron gehalten, nur angezeigt); sonst wird er von Hand eingetragen.


```sql
board_templates        (id, name UNIQUE, description, created_at)

board_template_statuses(id, template_id FK→board_templates ON DELETE CASCADE, name,
                        position INTEGER, is_archive_trigger INTEGER DEFAULT 0)
-- beliebig viele Archiv-Trigger; beim Kopieren vollständig übernehmen
```

---

## Haushaltspositionen und öffentliche Einreichung (Migration 0062)

Bestehende Karten bleiben `budget_mode='single'`: bisherige Felder und optionale
Kontozuordnung bleiben unverändert. Je Karte sind höchstens 100 Positionen
zulässig (`MAX_BUDGET_POSITIONS`, Web, REST und MCP). `card_budget_positions` speichert im Modus
`positions` UUID, Karten-FK (CASCADE), Reihenfolge, Haushaltstitel, Bezeichnung,
verpflichtende Konto-FK (RESTRICT) und drei nullable Centbeträge. `cards.account_id`
und `cards.budget_title` sind dann NULL; die drei Kartenbeträge sind atomar mit den
Positionen gespeicherte Gesamtsummen. Es gibt keine zweite Kontozuordnung.
Je Betragsart gilt: ausschließlich vorhandene Werte summieren, alle leer → NULL,
echte Null → 0; Positionswerte und Gesamtsummen maximal 2.000.000.000 Cent.
Die Live-Ausgabe verwendet je Position tatsächlich, sonst genehmigt, sonst 0.
Pro Finanzübersicht und Quell-Board kann optional eine **Spalte für Verfallen**
(`finance_board_sources.expired_status_id`) gewählt werden. Karten, die aktuell
in dieser Spalte stehen, werden vollständig aus den Live-Ausgaben ausgeschlossen
(Einzelbetrag und Budgetpositionen, einschließlich Export). Mit verknüpftem Kassenbuch
entfällt nur ihre Einplanung; vorhandene Buchungen zählen weiter (siehe „Kassenbuch“). Antragsübersicht und
tatsächliche Ausgaben bleiben unverändert. Ohne Auswahl gilt die normale
Berechnung; beim Verlassen der Spalte zählt die Karte wieder. Die Spalte muss
zum Quell-Board gehören. Eigentümer/Admin der Finanzübersicht verwalten diese
Einstellung; Quell-Boards ohne aktuellen Zugriff des Finanzboard-Eigentümers
bleiben ausgeblendet. Beim Löschen der Spalte wird die Auswahl zurückgesetzt.
Kartenbeträge, Positionszeilen und Budgetrevision werden beim Öffnen des Editors
und beim Start einer Mehrfachzuordnung aus demselben Datenbanksnapshot gelesen.

Der erste Wechsel füllt Position 1 mit den bisherigen Kartenwerten vor; sichtbare
Felder können bereits vor dem ersten Speichern geändert werden. Neue Positionen
haben leere Beträge. Interne Datenbankfelder (`cardId`, `position`) werden nicht
in den bearbeitbaren Entwurf oder das Schreibobjekt übernommen.
Beim Autosave-/Live-Abgleich bleibt der eingegebene Betragstext erhalten, wenn
der Centwert unverändert ist; kein Ergänzen von Nachkommastellen während der
Bearbeitung. Tatsächlich geänderte Serverwerte werden in saubere Entwürfe übernommen.
Fehlende Konten blockieren den gesamten Speichervorgang und
lassen den lokalen Entwurf stehen. `budget_revision` erkennt konkurrierende
Budgetänderungen. Einzelne befüllte Positionen werden nur nach Bestätigung entfernt.
Eine verbleibende Position kehrt erst bei leerer Bezeichnung verlustfrei in den
Einzelmodus zurück. Im Editor müssen Haushaltstitel und Konto aktiviert sein.
Ausgeblendete Betragsfelder bleiben ausgeblendet und werden beim Speichern erhalten;
Positionen mit ausgeblendeten befüllten Feldern dürfen nicht indirekt gelöscht werden.
REST und Server Actions prüfen dieselben Regeln und sperren direkte Änderungen an
Mehrfach-Kartengesamtsummen und globalem Konto. Löschen verwendeter Positionskonten
ist gesperrt; Einzelkarten behalten die bisherige SET-NULL-Regel.

Die Finanz-Antragsliste zeigt jede Karte einmal mit vollständigen Kartensummen
und deduplizierten, kommagetrennten Haushaltstiteln. Aufnahme bei mindestens einem
passenden Positionskonto; Ausgaben werden dagegen ausschließlich aus den Positionen
der ausgewählten Konten berechnet, inklusive Ausgaben-Konten-Override. Leere Titel
bleiben wie bisher ohne Plan-Zuordnung. Antragslistenexporte sind flach, sortiert nach
Nummer oder Titelanzeige; keine irreführenden Zwischensummen nach Titelkombinationen.
Archivpfad, Kanban-Suche und Aufgabenübersicht verwenden bei
Bedarf eine separate Titel-/Kontenanzeige; niemals als Schlüssel für die Auswertung.

Quittungsquellen stehen in `board_statuses.is_receipt_trigger`; die Altspalte
`boards.receipt_from_status_id` wird nur migrationsbedingt aufbewahrt und nicht mehr
ausgewertet. Migration übernimmt die bisherige Quelle. Zielspalte bleibt erhalten.
Archiv- und Quittungstrigger erlauben jeweils beliebig viele Quellen desselben Boards.
Archiv-Trigger sperren öffentlich Uploads und Einreichen unabhängig von anderen Gates.
Nachreichung und Quittung dürfen gleichzeitig angeboten werden; jede Aktion benennt
ihren Zweck ausdrücklich. Allgemeine Uploads bleiben unabhängig davon möglich.

Öffentliche Uploads starten nach Mehrfachauswahl sofort, einzeln in einer Warteschlange
mit Dateistatus und gezieltem Retry. Kein Upload löst die abschließende Einreichung aus;
während Uploads laufen sind beide Einreichen-Aktionen blockiert. `upload_purpose`
unterscheidet general/resubmission/receipt (Altdateien bleiben NULL). Nur receipt
erhält die vorhandene Q-Nummerierung; allgemeine Dateinamen bleiben sicher bereinigt
erhalten. Quittungsnummer und 30-Dateien-Grenze werden unter Kartensperre vergeben;
Status und Board-Gates werden innerhalb derselben Transaktion frisch geprüft. Bei
fehlgeschlagener DB-Zuordnung wird die neu gespeicherte Datei entfernt. Interne
Mehrfach-PDF-Anhänge nutzen dieselbe Warteschlange; Einzeldokument-Slots bleiben einzeln.
Die öffentliche Statusseite und API zeigen ausschließlich den genehmigten Karten-
Gesamtbetrag zusätzlich an (NULL und 0 unterscheidbar), keine Konten oder Positionen;
nur bei sichtbarem Kartenfeld `approved_amount` und auf Antragsboards mit Sperrspalten
erst nach der Kartensperre.

## Card-Titel Format
```
{Titel}
Beispiel: "Grillabend am FB5"
```
- **Titel** (Spalte `title`) ist der Kartentitel — immer sichtbar, **nicht abschaltbar** (jede Karte braucht einen Titel).
- **Antragsteller** ist ein **eigenes, optionales Feld** (Spalte `applicant`, field_key `applicant`), das pro Board ein-/ausgeschaltet werden kann. Vom öffentlichen Formular wird es befüllt; manuell angelegte Karten können es leer lassen.
- **Neue Karte (intern):** Button öffnet ein **Popup** mit allen sichtbaren Feldern. Karte wird sofort angelegt; **Erstellen und Bearbeiten speichern automatisch** (kein Speicher-Button). „Verwerfen" löscht die Karte wieder.

---

## Inventar- & Entleihsystem

Interne Gegenstandslisten und -details filtern optionale ausgeblendete Metadaten vor der Übergabe an Client-Komponenten, einschließlich Suchdaten. Das betrifft Nummer, Seriennummer, Gruppen-/Kategorien-/Standortzuordnung, Zustandsnotiz, aktuelle Person/Frist, Preis, Kaufdatum, Händler und Notizen. Im Inventararchiv bleiben ausgeblendete Nummern und Zustandsnotizen ebenfalls verborgen. Operative Bestands-, Zustands- und Verfügbarkeitsdaten bleiben für die Ausleihsteuerung verfügbar; eigenständige Vorgangs- und Mängelhistorien behalten ihr bestehendes Rechtemodell.

Ausgeblendete Kategorien und Standorte entfernen auch ihre Auswahlkataloge aus internen Client-Props. Die öffentliche Inventarliste enthält bei deaktivierter Kategorie weder Kategorienamen/-IDs noch Kategorieoptionen oder Suchwerte. Bei aktivierter Kategorie werden ausschließlich Optionen öffentlich sichtbarer Gegenstände übertragen; interne und ungenutzte Kategorien bleiben verborgen. Gespeicherte Zuordnungen bleiben erhalten.

Eigenständiges Modul zur Verwaltung von Gegenständen und deren Ausleihe. **Inventar-Boards sind keine Kanban-Boards** — eigene Tabellen, eigene Listenansicht. Sie teilen sich mit den Kanban-Boards nur Nutzer, Gruppen und das **identische Zugriffsmodell**: Zugriff = Admin ∨ Eigentümer ∨ Freigabe an Nutzer/Gruppe (read/write, höchste Stufe gilt); Verwalten = Admin ∨ Eigentümer (`lib/inventory.ts`, gleiche Struktur wie `lib/authz/index.ts`). Jeder eingeloggte Nutzer darf ein Inventar-Board erstellen und ist dann dessen Eigentümer.

Zwei Schalter bleiben **dem Admin vorbehalten**:
- **Öffentlich** (`is_public`, `/admin/inventar`) — das Inventar erscheint unter `/inventar`
- **Im Gesamtinventar** (`include_in_overview`, `/admin/inventar/gesamt`) — fließt ins Anlagenverzeichnis ein

### Gegenstände
- **Felder pro Board konfigurierbar** (`inventory_board_fields`, exakt wie `board_card_fields` bei Karten). Feld-Keys: `group`, `number`, `serial_number`, `category`, `location`, `condition`, `lendable`, `current_holder`, `availability`, `price`, `purchase_date`, `vendor`, `notes`. Die **Bezeichnung** (`name`) ist immer sichtbar und nicht abschaltbar (sie ist die Identität des Gegenstands).
- **`current_holder` und `availability` sind abgeleitet** (read-only) — sie ergeben sich aus den laufenden Vorgängen und stehen nicht im Bearbeiten-Formular.
- **Auswahloptionen** (`inventory_options`, unterschieden über `kind`): Kategorien (Multiselect), Standorte — **direkt beim Erfassen erweiterbar**. `kind='loan_status'` ist eine Altlast: der Entleihstatus wird nicht mehr manuell gesetzt, sondern aus den Vorgängen abgeleitet.
- **Stückzahl:** `quantity` ≥ 1 — ein Gegenstand (eine Inventarnummer) kann mehrere physische Einheiten haben (z.B. 100 Becher). Verfügbare Menge = `quantity` − Summe der aktuell verliehenen Mengen. Über `group_name` („Artikel/Gruppe") lassen sich mehrere gleichartige **Einzelstücke** zu einer Gruppe zusammenfassen.
- **Zustand** (`condition`): `active` | `defect` | `lost`. Defekte/verlorene Stücke landen im **Archiv** (`/intern/inventar/{id}/archiv`), sind nicht entleihbar und öffentlich unsichtbar.
- **Inventarnummern** (`inventory_numbering`) funktionieren wie die Antragsnummern der Boards (Präfix/Jahr/Code/Zähler, atomare Vergabe).
- **Mängel** (`inventory_defects`) je Gegenstand mit Historie; `resolved_at IS NULL` = offener Mangel.
- **Dateien** (`inventory_attachments`): Kaufbelege, Leihanträge, Leihverträge, weitere Dateien — **append-only**, werden nie automatisch gelöscht (Nachvollziehbarkeit). Optional mit einem konkreten Vorgang verknüpft (`loan_id`).

### Leihvorgänge — kartengeführt über ein System-Board

> **Kernidee:** Ein Leihvorgang hat keinen eigenen Statusautomaten. Jedes Inventar bekommt ein **automatisch angelegtes Kanban-Board** („System-Board", `boards.inventory_board_id`), auf dem jeder Vorgang als Karte liegt — und **die Spalte der Karte definiert den Vorgangsstatus** (`syncLoanFromCard` in `lib/inventory-loans.ts`). Das Gremium arbeitet also im gewohnten Kanban, das Inventar zieht automatisch nach.

- **Feste Spaltenstruktur** des Leihboards (`LOAN_BOARD_COLUMNS` in `lib/boards.ts`): *Eingegangen · In Prüfung · Vertrag bereitgestellt · Vertrag unterschrieben · Ausleihe bestätigt · in Ausleihe · Zurückgegeben*.
- **Zwei Trigger-Spalten** am Inventar (`loan_active_status_id` / `loan_returned_status_id`, per Default „in Ausleihe" / „Zurückgegeben"): Karte erreicht „in Ausleihe" → Vorgang `active`, Gegenstand gilt als entliehen. Karte erreicht „Zurückgegeben" → Vorgang `returned`, Menge wieder verfügbar.
- **Rückwärts korrigierbar:** Wird die Karte aus „in Ausleihe" wieder herausgezogen, fällt der Vorgang auf `contract_provided` zurück — der Entleiher kann den Vertrag weiter einreichen. Der normale Vertragsfortschritt wird dabei nicht angefasst.
- **Vorgangsstatus** (`inventory_loans.status`): `requested` → `contract_provided` → `contract_signed` → `active` → `returned`; `rejected` und `withdrawn` sind Endzustände **vor** der Annahme.
- **Ein Vorgang reserviert 1..n konkrete Stücke** (`inventory_loan_items` mit Menge je Stück) — angefragte Menge (`requested_quantity`, unveränderlich) vs. bestätigte Menge (Summe der zugeordneten Stücke), in der UI als „A von B".
- **Nebenläufigkeit:** Gegenläufige Kartenbewegungen derselben Karte werden per `pg_advisory_xact_lock(ns, cardId)` serialisiert; innerhalb der Sperre wird der Kartenstatus **frisch gelesen** statt dem übergebenen Wert zu vertrauen.
- **Keine Überbuchung:** Eine öffentliche Anfrage sperrt **alle** von ihr reservierten Stücke (`loanRequestLockIds`, aufsteigend sortiert → deadlock-frei) und prüft die freie Menge **innerhalb** der Sperren erneut. Nur das Leit-Stück zu sperren reichte nicht: Eine Obergruppen-Anfrage und eine gleichzeitige Einzel-Anfrage auf dasselbe Gruppenmitglied nahmen sonst verschiedene Sperren und buchten denselben Bestand doppelt.

**System-Boards sind gesperrt:** `requireBoardManage` weist Boards mit gesetztem `inventory_board_id` **hart mit 404 ab** (nicht nur per Redirect). Sonst ließen sich dort Done-Spalte, Archiv-Trigger oder Nextcloud scharfschalten — beides würde Leihkarten wegräumen. Verwaltet wird das Leihboard ausschließlich über `/intern/inventar/{id}/einstellungen`. Zugriff und Mitgliederliste des System-Boards **spiegeln das Inventar** (siehe `canAccessBoard` / `getBoardMemberUsers`).

### Öffentlicher Ausleih-Ablauf

1. `/inventar` listet die vom Admin freigegebenen Inventare, `/inventar/{id}` die verfügbaren Gegenstände (suchen, nach Kategorie filtern).
2. Anfrage absenden → Vorgang `requested` + **Status-Token**; falls ein Leihboard existiert, entsteht die Karte in der ersten Spalte. Das Formular hat denselben Spam-Schutz wie Antrag und Feedback — **Honeypot, signierte Zeitfalle** und einen eigenen Rate-Limit-Scope (`inventory-request`); geprüft wird vor jedem Datei- und Datenbankzugriff, damit eine verworfene Einsendung weder eine Ausweis-Datei schreibt noch einen Vorgang anlegt.
3. `/inventar/status/{token}` zeigt den Fortschritt **anhand der Kartenspalten** (Stepper) plus die Hinweise des Verleihers (`borrower_note`). Dort kann der Entleiher den bereitgestellten Vertrag herunterladen, den unterschriebenen hochladen und **„Vertrag einsenden"** — das bewegt die Karte von „Vertrag bereitgestellt" nach „Vertrag unterschrieben", aber **nur aus dieser Quell-Spalte** (nie rückwärts, kein Überspringen; gleiches Von→Nach-Prinzip wie der Quittungs-Zug auf normalen Boards). Außerdem kann er die Anfrage zurückziehen.

**Öffentlich sichtbar ist eine bewusste Whitelist** (`PUBLIC_INVENTORY_FIELD_KEYS` in `lib/inventory-public.ts`): nur **Bezeichnung, Kategorie, Stückzahl/Verfügbarkeit** und ggf. „entliehen bis \<Datum\>" — **ohne Person**. **Nicht öffentlich:** Inventar-/Seriennummer, Standort, Kaufpreis, Händler, Kaufdatum, Belege, „aktuell bei" und Verträge. Gezeigt werden ausschließlich Gegenstände mit `lendable = true` **und** `condition = 'active'`.

### Gesamtinventar (Anlagenverzeichnis)
Board-übergreifende Liste aller Artikel aus den einbezogenen Inventaren mit **Preis ≥ Mindestpreis**, einzeln gelistet (keine Zwischensummen) plus Gesamtsumme — für gesetzliche Nachweise. `/intern/inventar/gesamt` ist **Nur-Ansicht für jeden eingeloggten Nutzer**; die Konfiguration (einbezogene Boards, Mindestpreis) macht nur der Admin unter `/admin/inventar/gesamt`. CSV-Export in verschiedenen Sortierungen.

### Datenmodell (Ergänzung)
```sql
inventory_boards       (id, name, description, owner_id FK→users ON DELETE RESTRICT,
                        is_public, include_in_overview,
                        loan_board_id        FK→boards         NULL ON DELETE SET NULL,
                        loan_active_status_id   FK→board_statuses NULL,  -- „in Ausleihe"
                        loan_returned_status_id FK→board_statuses NULL,  -- „Zurückgegeben"
                        created_at)
-- boards.inventory_board_id FK→inventory_boards ON DELETE CASCADE markiert das
-- System-Board (Leihvorgänge) und löscht es mit dem Inventar mit.

inventory_board_access (id, board_id FK→inventory_boards ON DELETE CASCADE,
                        user_id FK→users NULL, group_id FK→groups NULL,
                        CHECK ((user_id IS NULL) != (group_id IS NULL)),
                        UNIQUE(board_id,user_id), UNIQUE(board_id,group_id))

inventory_options      (id, board_id FK→inventory_boards ON DELETE CASCADE,
                        kind CHECK(kind IN ('category','location','loan_status')),
                        name, position, created_at, UNIQUE(board_id,kind,name))

inventory_items        (id, board_id FK→inventory_boards ON DELETE CASCADE,
                        number NULL, name, group_name NULL,
                        quantity CHECK(quantity >= 1) DEFAULT 1, lendable,
                        location_id FK→inventory_options NULL, loan_status_id NULL,  -- loan_status_id = Altlast
                        price NULL, purchase_date NULL, vendor NULL, serial_number NULL,
                        condition CHECK(condition IN ('active','defect','lost')),
                        condition_note NULL, notes NULL,
                        created_at, updated_at, creator_user_id FK→users NULL)

inventory_item_categories (item_id FK→inventory_items, option_id FK→inventory_options,
                           PRIMARY KEY(item_id, option_id))          -- n:m Multiselect

inventory_board_fields (board_id FK→inventory_boards ON DELETE CASCADE, field_key,
                        visible DEFAULT 1, position, PRIMARY KEY(board_id, field_key))
inventory_numbering    (board_id PK FK→inventory_boards ON DELETE CASCADE,
                        enabled, prefix, year, code, separator, padding, next)

inventory_loans        (id, item_id FK→inventory_items ON DELETE CASCADE,
                        status CHECK(status IN ('requested','contract_provided',
                          'contract_signed','active','returned','rejected','withdrawn')),
                        token UNIQUE NULL,       -- öffentlicher Status-Link (nur bei Anfragen)
                        borrower, borrower_email NULL, purpose NULL,
                        start_date NULL, end_date NULL,
                        requested_quantity DEFAULT 1,   -- angefragt (unveränderlich)
                        returned_at NULL,               -- NULL = laufend
                        notes NULL, borrower_note NULL, -- borrower_note: über Status-Link sichtbar
                        card_id FK→cards NULL ON DELETE SET NULL,  -- Tracking-Karte
                        created_at, created_by FK→users NULL)

inventory_loan_items   (loan_id FK→inventory_loans ON DELETE CASCADE,
                        item_id FK→inventory_items ON DELETE CASCADE,
                        quantity CHECK(quantity >= 1), PRIMARY KEY(loan_id, item_id))

inventory_defects      (id, item_id FK→inventory_items ON DELETE CASCADE, description,
                        resolved_at NULL, created_at, created_by FK→users NULL)

inventory_attachments  (id, item_id FK→inventory_items ON DELETE CASCADE,
                        loan_id FK→inventory_loans NULL ON DELETE SET NULL,
                        kind CHECK(kind IN ('receipt','loan_request','loan_contract','other')),
                        filename, path, mime, size, uploaded_at, uploaded_by FK→users NULL)

inventory_overview_config  (id PK DEFAULT 1, min_price)   -- Singleton, Cent
user_inventory_board_order (user_id, board_id, position, PRIMARY KEY(user_id, board_id))
```

---

## Umfragen & Feedback

Öffentliches Feedback unter `/feedback` — fachlich wie das Antragsformular, nur ohne Dateien. Statt **Standorten** gibt es **Feedback-Bereiche** (`feedback_areas`), die der Admin unter `/admin/umfragen` („Umfragen & Feedback-Routing") verwaltet: anlegen, umbenennen, löschen, Ziel-Board + Ziel-Spalte setzen, aktivieren/deaktivieren. Es gelten dieselben Regeln wie bei Standorten — nur aktivierte und **vollständig geroutete** Bereiche erscheinen öffentlich, die Zielspalte muss zum Ziel-Board gehören, **Leih-System-Boards scheiden als Ziel aus**, und Board/Spalte sind gegen Löschen geschützt (`ON DELETE RESTRICT` + verständliche Meldung).

Eine Einreichung erzeugt eine **normale Kanban-Karte**:
- `cards.applicant` = Name des Einreichers — **optional**; ohne Angabe wird `Anonym` gespeichert (`normalizeSubmitterName`, gilt für Formular und API). `cards.notes` = **vollständiger** Feedbacktext
- `cards.title` = automatisch aus dem Text abgeleitet (auf 120 Zeichen gekürzt, mit `…`)
- `cards.location_id` = NULL (Feedback läuft nicht über das Standort-Routing)
- Status-Token, Aktivitätseintrag und Kartennummer wie bei Anträgen

Dazu entsteht in **derselben Transaktion** ein unveränderlicher Snapshot in `feedback_submissions`. Er hat zwei Aufgaben: Feedback-Karten zuverlässig von Antragskarten unterscheiden (auch nachdem der Bereich gelöscht wurde) und die **Originaleinreichung** festhalten. Die öffentliche Statusseite und das PDF zeigen deshalb den Snapshot — bearbeitet das Gremium intern `applicant`/`notes`, ändert das die öffentliche Ansicht nicht.

**Getrennte Statusrouten:** `/status/{token}` und `/feedback/status/{token}` weisen den jeweils fremden Token-Typ mit **404** ab (inklusive der PDF-Routen). Intern zeigt die Kartendetailansicht „Herkunft: Feedback" samt Bereichsnamen und beschriftet `applicant` als **„Einreicher"** statt „Antragsteller" (nur die Anzeige — Spalte und API-Feld heißen weiter `applicant`).

Die Fachlogik liegt in `lib/public-feedback-submission.ts` und wird von **beiden** Wegen genutzt: der Server-Action des Formulars und dem API-Handler `POST /api/public/v1/feedback`. Das Formular hat zusätzlich Honeypot, signierte Zeitfalle und einen eigenen Rate-Limit-Scope (`feedback-submit`, 100/min — `FEEDBACK_FORM_RATE_LIMIT`); die API stattdessen verpflichtende Idempotenz (Scope `public-feedback`) und eigene Limits.

```sql
feedback_areas       (id, name UNIQUE, enabled DEFAULT false, position,
                      target_board_id  FK→boards         NULL ON DELETE RESTRICT,
                      target_status_id FK→board_statuses NULL ON DELETE RESTRICT,
                      created_at)

feedback_submissions (id, card_id UNIQUE FK→cards ON DELETE CASCADE,
                      area_id FK→feedback_areas NULL ON DELETE SET NULL,
                      area_name, submitter_name, feedback_text, created_at)
-- area_name/submitter_name/feedback_text = Snapshot der Einreichung; bleibt auch
-- nach Umbenennen oder Löschen des Bereichs erhalten.
```

---

## Deployment (Docker)

Bereitstellung am Ende **containerisiert** via `Dockerfile` + `docker-compose.yml`.

- **Zwei Services** (docker-compose): `db` (**PostgreSQL 16**) und `app` (Next.js).
- **App-Server:** Next.js im **Standalone-Output** (`output: 'standalone'`), im Container mit `node server.js` gestartet — kein separater WSGI-/App-Server nötig, Node bringt den Server mit. Multi-Stage-Build (Build → schlankes Runtime-Image).
- **Persistente Volumes** (zwingend, sonst Datenverlust beim Rebuild) — liegen **außerhalb** des Images:
  - Postgres-Datenverzeichnis (`pgdata`)
  - Upload-Verzeichnis (Anhänge + Profilbilder)
- **Konfiguration über Umgebungsvariablen / `.env`** (nicht ins Image gebaut): `DATABASE_URL` (Postgres), `AUTH_SECRET` (Session), `ENCRYPTION_KEY` (AES für Nextcloud-Credentials), `OIDC_ISSUER`/`OIDC_INTERNAL_ISSUER`/`OIDC_CLIENT_ID`/`OIDC_CLIENT_SECRET` (SSO), `ADMIN_USER`, `POSTGRES_PASSWORD`, optional `CORS_ALLOWED_ORIGINS` (siehe „CORS nur per exakter Allowlist").
- **Reverse-Proxy (nginx):** Der Container liefert **nur HTTP** aus; **SSL/TLS terminiert nginx** davor. Kein HTTPS im Container.
  - nginx muss `X-Forwarded-Proto`, `X-Forwarded-For` und `Host` durchreichen, damit die App das echte Schema/den Host erkennt (für `Secure`-Cookies, Redirects, Auth-Callback-URLs).
  - In Next.js den Proxy als vertrauenswürdig behandeln (`AUTH_TRUST_HOST=true` bzw. Auth.js `trustHost`).
- **DB beim ersten Start:** nur Drizzle-Migrationen (Tabellen anlegen) — **kein** Auto-Seed. Startwerte optional und manuell via `npm run db:seed` (4 Standorte, Prioritäten, Board-Template „Antragsboard") bzw. `npm run db:setup` (= migrate + seed). Kein Admin im Seed — Admin kommt via SSO (`ADMIN_USER`).

---

## Sicherheits-/Design-Entscheidungen (bewusst, kein Bug)

Aus einem externen Security-Review bewusst so belassene Punkte — damit klar ist, dass sie geprüft und gewollt sind:

- **Finanz-Sichtbarkeit am Eigentümer:** Welche Quell-Boards in eine Finanzübersicht einfließen, entscheidet der **Finanzboard-Eigentümer** (Spec „Freigabe wie Boards"). Wer eine Übersicht freigegeben bekommt, sieht damit Karten-Finanzdaten auch von Boards ohne eigenen Zugriff — bewusste Informations-Freigabe. Am Quell-Board deaktivierte beschreibende Kartenfelder (Nummer, Antragsteller, Beschlussreferenz, Anweisungs-/Überweisungsdatum) bleiben dabei maskiert (`maskHiddenFinanceCardFields`), auch in Exporten, Antragsdeckblättern, Kassenbuch-Reports und Ersatzantrag-Verweisen; Beträge, Titel und Konten bleiben sichtbar.
- **Inventar als Finanzquelle:** Bei Leih-System-Boards wird der vollständige Board-Kontext geprüft. Maßgeblich sind ausschließlich die aktuellen Inventarfreigaben und Inventareigentümer, auch bei zusätzlichen Eigentümern. Alte normale Board-Freigaben/-Eigentümer gewähren weder Finanzquellenzugriff noch einen Eintrag in Board-Listen oder boardübergreifenden API-Suchen.
- **Archivierte Karten zählen in der Finanzauswertung mit** (Done-Archiv blendet nur die Board-/Aufgaben-Ansicht aus). Für „tatsächliche Ausgaben" sollen abgeschlossene Anträge mitzählen.
- **„Weitere PDFs" (`other`) sind über den Status-Token öffentlich** herunterladbar (Spec) — dort **keine** vertraulichen internen Dokumente ablegen. Der **Studierendenausweis** bleibt intern, ebenso aus der Board-Vorlage erzeugte Anweisungen (`upload_purpose='instruction'`, `isPublicStatusAttachment` in `lib/public-status.ts`).
- **Board-Zugriffsmodell:** Leser sehen Inhalte; Nutzer mit Schreibrecht dürfen Karten/Anhänge bearbeiten und löschen sowie aktivierte Nummern und Triggerdaten ändern. Vollständige Verwaltung bleibt Eigentümern/Admins vorbehalten; ausdrücklich ernannte Board-Verwalter erhalten nur die oben genannten Einstellungsbereiche. Manuelles Archivieren bleibt ausgeschlossen; Wiederherstellen erfordert Schreibrecht.
- **REST-API ⊆ Web-App (nie mehr Rechte):** Board-Lese-/Schreibrecht via `canAccessBoard`/`canEditBoard`, Token-`scope` (read/write) und Board-Beschränkung schränken nur **ein**. Deaktivierte Board-Felder (`board_card_fields`) werden über die API **weder gelesen noch geschrieben** — exakt wie die Web-Oberfläche sie ausblendet; auch mitgeschickte ausgeblendete Betragsschlüssel in Haushaltspositionen ergeben immer `400` (kein Vergleichsorakel). Nur `Authorization: Bearer …` wird akzeptiert. Anfragegrenzen: 1200/min je Client-IP vor der Tokenprüfung und 600/min je Token (`API_RATE_LIMIT`, `429` mit `Retry-After`); MCP hat eigene Grenzen.
- **REST-Vertragsabgleich:** Die interne API umfasst Boards/Karten einschließlich Katalogen, Suche, Kommentaren, Verlauf und Anhängen (siehe `docs/API.md` und `docs/MCP.md`). Die öffentliche API bleibt auf Anträge/Feedback begrenzt. `POST` kann Haushaltspositionen atomar anlegen, `PATCH` ersetzt sie mit `budgetRevision`; `lib/api-card-response.ts` liest Summen/Revision/Positionen im selben Snapshot. Reine Zuständigen-PATCHes einschließlich `[]` werden gespeichert. Trigger-Metadaten für Quittungen/Überweisungen sind für Board-Verwalter vollständig; Listen liefern Summen, Details die Positionen.
- **Öffentliche allgemeine Uploads sind append-only**, unabhängig vom Quittungs-Gate (bis 30 PDFs je Karte) — gewollt; Archiv-Trigger sperren sie, gegen Missbrauch zusätzlich ratenbegrenzt.
- **Öffentliches Inventar ist eine Whitelist, keine Blacklist:** `PUBLIC_INVENTORY_FIELD_KEYS` listet auf, was *nach außen darf* (Bezeichnung, Kategorie, Verfügbarkeit) — neue Item-Felder sind damit automatisch **nicht** öffentlich. Standort, Preis, Seriennummer, Belege und „aktuell bei" bleiben intern; öffentlich erscheint nur die Ausleihfrist ohne Person.
- **Leih-System-Boards sind serverseitig gegen Verwaltung gesperrt:** `requireBoardManage` weist Boards mit `inventory_board_id` mit 404 ab — sonst ließen sich Done-Spalte/Archiv-Trigger/Nextcloud darauf aktivieren und würden laufende Leihkarten wegräumen. Ihre Zugriffs- und Mitgliederliste spiegelt bewusst das Inventar statt eigener Freigaben (eine Freigabequelle, kein Auseinanderlaufen).
- **Drei öffentliche Status-Wege, drei getrennte Tokens:** Antrag → `/status/{cards.token}`, Feedback → `/feedback/status/{cards.token}` (getrennt über den `feedback_submissions`-Snapshot), Ausleihe → `/inventar/status/{inventory_loans.token}` — ein **eigener** Token an der Vorgangszeile. Die Tracking-Karte eines Leihvorgangs hat zwangsläufig auch ein `cards.token` (die Spalte ist NOT NULL UNIQUE), das aber **kein** Status-Link ist: Alle Antrags-Einstiege (`/status/{token}`, dessen PDF, Anhang-Route, SSE-Stream und die öffentlichen Server Actions) weisen es mit 404 ab, und die interne Kartenansicht zeigt dafür keinen Link mehr. Sonst gäbe es zu einem Leihvorgang eine zweite, ungewollte öffentliche Seite samt PDF-Upload. Die Sperre sitzt in `lib/public-status.ts` (`resolveApplicationCardId` / `getApplicationStatusByToken` / `isPublicCardStreamToken`) — der Feedback-Weg und der Ausleih-Weg bleiben unberührt.
- **Leihvorgänge sind kartengeführt:** Die Kartenspalte ist die *einzige* Quelle des Vorgangsstatus (auch rückwärts). Wer das Leihboard sehen darf, kann damit den Ausleihstatus ändern — bewusst, weil das Gremium ohnehin im Kanban arbeitet und zwei getrennte Statusquellen auseinanderliefen. **Ausnahme sind die Endzustände `rejected`/`withdrawn`:** Sie erreicht `syncLoanFromCard` nicht mehr, ihre Tracking-Karte bleibt aber liegen — solche Vorgänge belegen deshalb nie Bestand, egal in welcher Spalte ihre Karte landet.
- **Proxy-Header werden vertraut:** Hinter **genau einem** vertrauenswürdigen nginx werden `X-Forwarded-*`/`X-Real-IP` direkt genutzt (Schema/Host/Client-IP). `AUTH_TRUST_HOST` ist bei der eigenen iron-session-Auth ein No-op.
- **SSO-Vertrauensannahme (JIT):** `preferred_username` muss vom SSO autoritativ/unveränderlich vergeben werden (das muss der eingesetzte OIDC-Provider garantieren); darauf basieren Konto-Adoption und die `ADMIN_USER`-Beförderung.
- **Rate-Limiting ist in-memory** (ein Container = eine Instanz). Bei horizontaler Skalierung → geteilter Speicher (Redis) nötig. Der Speicher ist **nach Scope-Familie getrennt** (`lib/rate-limit.ts`): Jede Familie hat einen eigenen Deckel, und läuft einer voll, werden die **ältesten Zähler verdrängt** statt neue Schlüssel abzuweisen. Ein gefluteter öffentlicher Scope kann damit die Anmeldung nicht mehr aussperren — im Ausnahmefall wirkt das Limit dort kurzzeitig schwächer, was der bessere Ausfallmodus ist.
- **DB-Verbindung ohne TLS** ist im privaten Docker-Netz ok; bei **externem** Postgres `ssl` aktivieren.
- **CSP** setzt `frame-ancestors 'none'; object-src 'self'; base-uri 'self'` (+ `X-Frame-Options`, `nosniff`); **HSTS** terminiert nginx. Eine strikte `script-src`-CSP (Nonces) ist bewusst zurückgestellt.
- **CORS nur per exakter Allowlist:** Standardmäßig setzt keine Route CORS-Header. `CORS_ALLOWED_ORIGINS` (exakte HTTP(S)-Origins, getrennt durch Komma/Leerzeichen; Validierung in `lib/env.ts`, ungültig = kein Start) gibt ausschließlich `/api/public/v1` und `/api/v1` für diese Origins frei. `middleware.ts` läuft in der Node-Runtime und liest die Variable zur Laufzeit (kein Rebuild des Images); Logik in `lib/cors.ts`. Erlaubte Preflights erhalten 204 mit festen Methoden/Headern je API (öffentlich `GET, POST` + `Content-Type, Idempotency-Key`; Bearer-API `GET, POST, PATCH, DELETE` + `Authorization, Content-Type`), normale Antworten `Access-Control-Allow-Origin` und `Access-Control-Expose-Headers`. Bei aktiver Liste tragen alle Antworten dieser Präfixe `Vary: Origin`. Kein `*`, keine Muster, `null`-Origins nie und **nie `Access-Control-Allow-Credentials`** — beide APIs nutzen keine Cookies; Bearer-Token, Scopes, Rate-Limits und Idempotenz bleiben unverändert maßgeblich. Sessionrouten, Server Actions, Statusseiten/Downloads, SSE sowie MCP/OAuth erhalten nie CORS-Header; die MCP-Origin-Prüfung gegen `APP_BASE_URL` bleibt bestehen. Prüfung: `tests/cors.test.ts`.
- **Upload-Validierung** prüft MIME/Endung und zusätzlich die ersten Bytes (`validateUploadContent`/`uploadContentError` in `lib/attachments.ts`: PDF-Kopf in den ersten 1 KiB, PNG-/JPEG-Signatur) für Karten-, Portal-, Status-, Inventar-, Kassenbuch-Quittungs- und Sitzungsunterlagen-Uploads. Gespeicherte Anzeigenamen von PDF/PNG/JPEG enden immer auf eine passende Endung (`canonicalUploadName`, z. B. „bericht.html“ → „bericht.html.pdf“), weil Karten-ZIP und Nextcloud-Archiv den Namen übernehmen. Ausgeliefert wird mit erzwungenem Content-Type + `nosniff`. Kein Virenscan, keine vollständige Formatprüfung.
- **Dependencies (Audit 29.11.2026, ergänzt 16.12.2026):** Per `npm audit fix` ohne Major-Sprünge aktualisiert und als Mindestversionen festgeschrieben: `next` ^15.5.29, `node-forge` ^1.4.4, `fast-xml-parser` ^5.12.1 (quadratische CPU-Last beim Parsen hochgeladener Wordvorlagen), `sharp` ^0.35.5 (auch als Override), `@modelcontextprotocol/sdk` ^1.32.2 (transitives `hono`/`@hono/node-server` aktualisiert). `npm audit` meldet danach keine Befunde, auch nicht im Entwicklungsbaum. `zod` ist auf Version 4 (^4.6.7); `limitArrayLength` in `lib/zod-limits.ts` weist übergroße Arrays weiterhin vor der Elementprüfung ab, REST-Karten-Bodies sind auf 1 MB begrenzt, öffentliche API und MCP begrenzen Bodies beim Lesen; Server Actions erlauben bis 150 MB. `@esbuild-kit/core-utils` verwendet über einen gezielten Override esbuild ^0.25.12; kein Drizzle-Downgrade. Am 16.12.2026 per `npm audit fix` transitiv aktualisiert: `minimatch` 11.0.13 (Overrides für `webdav` und `@typescript-eslint/typescript-estree` auf ^11.0.13), `cross-spawn` 7.1.2 (Override ^7.1.2), `semver` 7.8.6/6.3.2; `npm audit` meldet danach keine Befunde. Der Stand ist zeitgebunden.
- **Eingangsbereinigung freier Texte** (`lib/text.ts`): `sanitizeSingleLine` für Titel/Namen, `sanitizeMultiLine` für Freitext. Entfernt NUL (das PostgreSQL ablehnt) und C0-Steuerzeichen (an denen der WinAnsi-Encoder der PDF-Bestätigung wirft) an der **Eingangsgrenze** — Formular, REST-API und öffentliche API laufen alle darüber. `winAnsiSafe` in `lib/pdf.ts` bleibt als zweite Verteidigungslinie.
- **Öffentliche Zeitfalle ist an den Client gebunden** (`lib/antispam.ts`): Das signierte Token deckt Zeitstempel, eine pseudonyme Client-Kennung **und** das Formular (je öffentliches Formular ein eigener Scope: Antrag, Feedback, Ausleihanfrage, Antragsentwurf, Dokumentprüfung) ab und gilt **6 Stunden**. Abgelaufen/fremd ist KEIN stiller Verwurf mehr, sondern eine sichtbare Meldung samt frischem Token — die stille Fake-Bestätigung bleibt Honeypot und „zu schnell ausgefüllt" vorbehalten (dort soll der Bot nicht lernen, woran er scheitert); Honeypot-, Zu-schnell- und Rate-Limit-Antworten geben nie ein frisches Token aus.
- **Idempotenz-Schlüssel der öffentlichen API verfallen nach 30 Tagen** (`IDEMPOTENCY_TTL_DAYS`, Tages-Sweeper aus `runStartupBootstrap`). Ein Retry NACH Ablauf legt eine zweite Einreichung an — so in `docs/PUBLIC_API.md` und in der OpenAPI-Beschreibung zugesichert.
- **Idempotenz-Schlüssel sind an den Client gebunden** (`api_idempotency_keys.client_hash`, HMAC der Client-IP wie beim Rate-Limit — nie die IP selbst). Ein Replay liefert den geheimen Status-Link zurück; ohne diese Bindung genügte ein erratener Schlüssel samt identischer Daten, um an einen fremden Vorgang zu kommen (beim Feedback besteht der Fingerprint nur aus Bereich, Name und Text). Abweichende Kennung → 409 mit **derselben** Meldung wie bei abweichenden Daten (die Antwort soll nicht verraten, ob ein Schlüssel schon vergeben ist). Bewusster Trade-off: Ein Client, der zwischen Absenden und Retry das Netz wechselt, bekommt 409 statt eines Replays und muss einen neuen Schlüssel erzeugen — besser als eine stille Dublette. Hinter gemeinsamem NAT wirkt die Bindung nicht; sie ersetzt kein zufälliges UUID-v4-Schlüsselmaterial. Altbestand ohne `client_hash` bleibt replay-fähig und verfällt über die TTL.
- **Body-Grenzen der öffentlichen API greifen beim Lesen** (`readLimitedBody`), nicht über `Content-Length`: Der Header fehlt bei `Transfer-Encoding: chunked` und oft bei HTTP/2.
- **Signatur-Zertifikate liegen verschlüsselt am Nutzer:** `.p12` (Privatschlüssel) **und** Passphrase werden AES-256-GCM-verschlüsselt (ENCRYPTION_KEY) in `users` gespeichert, damit „einmal hinzufügen" genügt. Trade-off: Wer DB **und** `ENCRYPTION_KEY` hat, kann als der Nutzer signieren — bewusst gewählt für die Bequemlichkeit (Alternative wäre Passphrase je Signatur). Signiert wird nur serverseitig.

---

## PDF-Viewer, -Editor & digitale Signatur

Anhänge werden **in-app** in einem Modal geöffnet (kein Browser-Tab). Der Viewer ist zugleich Editor:
- **Anzeigen:** `react-pdf` (pdf.js) rendert PDF-Seiten; Bilder (Studierendenausweis) werden als `<img>` gezeigt. Auf der **öffentlichen Statusseite** ist der Viewer **read-only**.
- **Bearbeiten (intern, Board-Nutzer mit Schreibrecht):** Freitext per Klick platzieren und vorhandene **AcroForm-Formularfelder** über ein Seitenpanel ausfüllen. Beim Speichern werden die Änderungen serverseitig mit `pdf-lib` ins PDF geschrieben (`lib/pdf-edit.ts`).
- **Alte Formularstruktur:** `lib/pdf-widget-compat.ts` ordnet getrennte Kopien in
  `AcroForm/Fields` und Seiten-`Annots` anhand vollständigem Feldnamen, Feldtyp,
  Wert, Rechteck und Optionszustand zu. Mehrfachplatzierungen werden zusätzlich
  über Seitenreferenz/Appearance unterschieden. Native Verknüpfungen haben Vorrang;
  widersprüchliche oder mehrdeutige Zuordnungen bleiben im Seitenpanel. Das Öffnen
  schreibt keine PDF-Bytes um (auch keine vorhandenen Signaturen). Erst beim
  ausdrücklichen Bearbeiten werden Werte und Appearances eindeutig zugeordneter
  Seitenkopien synchronisiert. Alte Radiogruppen ohne Radio-Flag werden an ihren
  unterschiedlichen Widget-On-Zuständen erkannt; wiederholte Checkboxen bleiben Checkboxen.
- **Text & Zeichensatz:** Werte laufen durch `sanitizeWinAnsi` (Helvetica/WinAnsi).
  Zeilenumbrüche bleiben in Freitext und mehrzeiligen Feldern erhalten; in
  einzeiligen Feldern werden sie zu Leerzeichen (der Editor verhindert Enter dort).
  Zerlegte Umlaute werden zusammengesetzt, typografische WinAnsi-Zeichen
  (`„" – … • ™ €`) bleiben, Zeichen ohne Glyphe werden auf den Grundbuchstaben
  zurückgeführt (`Ł`→`L`); nur der Rest (z. B. Emoji) wird zu „?". Freitext-Boxen
  werden mit der echten Schrift vermessen; geleerte/entfernte Freitexte löschen
  ihr Feld samt Widget. Der Editor sendet nur neue, geänderte und entfernte
  Freitexte und fragt vor dem Verwerfen ungespeicherter Änderungen nach. Alle
  Speicherpfade (Karte, Inventar, Anweisungsvorlage) nutzen `applyEditsAndSign`.
- **Freitext setzen:** Klick setzt einen leeren, fokussierten Text (12 pt,
  unabhängig vom Zoom; A−/A+ ändert die Größe, 6–64 pt). Leer gelassen
  verschwindet er wieder. Die Vorschau folgt dem pdf-lib-Layout (Maße,
  Zeilenabstand, Grundlinie), die Box bleibt vollständig auf der Seite.
  Positionen beziehen sich wie in pdf.js auf die **CropBox** (auch die Signatur).
- **Signatur-Box auf gedrehten Seiten:** `placeVisibleBox` (`lib/pdf-edit.ts`)
  bildet die im Browser aufgezogene Box über Seitenrotation und CropBox ins PDF
  ab; `drawSignatureBox` (`lib/sign.ts`) zeichnet Rahmen, Bild, Name und Datum in
  einem lokalen, aufrechten Koordinatensystem. Die Box bleibt auf der Seite.
- **Signieren:** sichtbare Signatur-Box platzieren → serverseitige **PAdES-Signatur** mit dem persönlichen `.p12` des Nutzers (`lib/sign.ts`, `@signpdf`). Verlangt ein in den Konto-Einstellungen hinterlegtes Zertifikat (`lib/cert.ts`, `inspectP12`).
- **Speichern:** „neue Datei" (zusätzlicher `other`-Anhang, Original bleibt) **oder** „Original ersetzen" — Server-Action `savePdfEditsAction` (`app/intern/card/[id]/pdf-actions.ts`), Board-Schreibrecht erforderlich, Aktivitätseintrag.
- **Feld-Metadaten:** `GET /api/attachment/{id}/fields` liefert die ausfüllbaren Felder fürs Seitenpanel.
- **Zertifikatsverwaltung:** `/intern/konto` → Abschnitt „Signatur-Zertifikat" (`.p12` + Passwort hochladen/ersetzen/entfernen; Inhaber/Gültigkeit werden angezeigt). Spalten an `users`: `cert_p12_enc`, `cert_pass_enc`, `cert_subject`, `cert_not_after`, `cert_uploaded_at`.

> Hinweis: pdf.js (v5) benötigt `Promise.withResolvers` (moderne Browser ≥ 2024). Der pdf.js-Worker wird als statisches Asset ausgeliefert (kein CDN).

---

## Ausgeblendete Kartenfelder in Client-Props

Ausgeblendete Kartenfelder werden vor der Übergabe von Client-Props entfernt,
auch in Karteneditor, Kanban-Suchtext und Aufgabenübersicht. Die Feldsichtbarkeit gilt damit ebenfalls für Werte, die
nicht als sichtbares Formularelement gerendert würden; gespeicherte Werte bleiben erhalten.

## Hinweise

### Dokumentation im Repo
- **`AGENTS.md`** — Arbeitsregeln und Einstieg für Coding-Agenten; verweist auf die kanonischen Fach-/API-Dokumente.
- **`CLAUDE.md`** (diese Datei) — Fachkonzept, Datenmodell, bewusste Entscheidungen. Bei fachlichen Änderungen **mitpflegen**.
- **`README.md`** — Betrieb: Setup, `.env`, Deployment, Backups. Aktuell.
- **`docs/API.md`** — REST-API `/api/v1` (Tokens, Scopes, Endpunkte).
- **`docs/PUBLIC_API.md`** — öffentliche API `/api/public/v1` (ohne Anmeldung, Idempotenz, Limits).
- **`lib/db/schema.ts`** — die **maßgebliche** Schemaquelle (Drizzle). Die SQL-Blöcke hier sind konzeptionelle Beschreibung; im Zweifel gilt das Schema.
- **`tests/`** — Regressionstests, ausgeführt mit `npm test` (Node-Test-Runner über `tsx`, **keine** zusätzliche Test-Abhängigkeit). DB-Tests nur gegen eine isolierte, migrierte Testdatenbank ausführen; neuere Suiten schlagen ohne DB bewusst fehl, ältere überspringen sich teilweise. Migrationstest benötigt zusätzlich eine explizite leere Upgrade-Testdatenbank. `api-parity.test.ts` prüft echte Route Handler und Rechte, `api-contract.test.ts` sichert Schemas, Beispiele, Routeninventar und generierte YAML-Dateien ab.

### Sonstiges
- Credentials nicht in den Code committen → `.env`-Datei verwenden
- Board-eigene Nextcloud-Zugangsdaten werden **verschlüsselt** in der DB gespeichert (AES-256-GCM, Schlüssel aus `.env`), nie im Klartext
- Signatur-Zertifikate (`.p12` + Passphrase) werden ebenfalls **verschlüsselt** gespeichert (gleicher `ENCRYPTION_KEY`)
- DSGVO: Token nur lokal anzeigen
- Öffentliche Einreichungen benötigen eine interne Kontakt-E-Mail; Bestätigung optional pro Board/Art durch den Admin.


## Interne API-Erweiterungen und MCP

Die authentifizierte REST-API umfasst jetzt zusätzlich boardgebundene Nutzer-,
Konten- und Prioritätskataloge, feldsichtbare Suche/Filter/Pagination, Kommentare
(lesen/anlegen, eigene bearbeiten, Autor/Verwalter löschen), unveränderlichen
Aktivitätsverlauf und sichtbare Kartenanhänge (Liste/Download/Upload). Datei-Uploads
verwenden dieselben Größen-/MIME-/Sichtbarkeitsregeln und sperren die Karte bei
Dateizuordnung/Slotersatz; Dateisystemoperationen laufen außerhalb der Transaktion.
Die API-Kartenlöschung sperrt ebenfalls die Karte gegen parallele Uploads.

`/api/mcp` bildet alle 22 internen API-Methoden auf Werkzeuge ab (Vertragstest).
Der MCP-Server verwendet dieselben Handler über einen nicht über HTTP setzbaren
Request-Kontext. OAuth-Zugangstokens sind ausschließlich für MCP gültig; REST
behält persönliche API-Tokens. Beide prüfen die aktuellen Boardrechte und
sichtbaren Felder. Keine öffentlichen Status-Tokens oder Speicherpfade werden
über neue Antworten ausgegeben. Historische Datei-/Archivdetails sind im Verlauf
bewusst verallgemeinert, ausgeblendete Feldwerte werden dort nicht ausgegeben.

Orlina bleibt OIDC-Client des bestehenden SSO und ist zusätzlich OAuth-Server für
MCP. Public Clients registrieren exakte Redirects und verwenden PKCE S256. Auf der
Freigabeseite werden standardmäßig Lesen und keine Boards ausgewählt. Alle Boards
(einschließlich künftiger) müssen ausdrücklich gewählt werden. Der OAuth-Scope
`orlina` bezeichnet die Verbindung; konkrete Rechte (`read`/`write`, ausgewählte
Boards) liegen in einer live geprüften Freigabe. Dadurch greifen Änderungen und
Widerruf unter `/intern/konto/verbindungen` ab dem nächsten Aufruf. Ein leerer
beschränkter Board-Satz bedeutet keinen Zugriff, niemals alle Boards.

Migration 0065 ergänzt `mcp_clients`, `mcp_grants`, `mcp_grant_boards`, `mcp_codes`
und `mcp_tokens`. Codes/Tokens werden nur gehasht gespeichert. Codes: 5 Minuten,
Access: 15 Minuten, rotierende Refresh-Tokens: 30 Tage. Erneute Verwendung eines
bereits verbrauchten Refresh-Tokens widerruft die Verbindung. Der Bootstrap räumt
abgelaufene Credentials stündlich auf. Bestehende OIDC-Tokens verlassen die
Web-Session nicht. Finanz-/Inventarverwaltung, PDF-Bearbeitung und
Board-Verwaltung bleiben außerhalb der API/MCP-Freigabe.

Verträge und Betriebsgrenzen: `docs/API.md`, `docs/MCP.md`.

## Entferntes Protokoll-Feature

Sitzungs- und Ergebnisprotokolle sowie deren Vorlagen, Editor, Server Actions,
Dateiproxys und Python-PDF-Renderer sind entfernt. Alte URLs unter
`/intern/protokolle`, `/vorlagen/protokolle`, `/api/protokolle` und `/dokumente`
liefern 404. Migration 0066 löscht ausschließlich die neun `protocol_*`-Tabellen.
Vorhandene Karten einschließlich Beschlussreferenzen bleiben unverändert;
Nextcloud-Dateien und lokale Logo-Reste werden nicht gelöscht. Veraltete
`protocols`-Einträge in persönlichen Startseiten-Einstellungen werden von
`normalizeHomePref` ignoriert, die übrige Reihenfolge und Sichtbarkeit bleibt erhalten.
Die Nextcloud-Archivierung von Karten und der PDF-Editor für Anhänge bleiben bestehen.

## MCP-Dateidownload und PDF-Textextraktion

`download_attachment` liefert einen `resource_link` auf die unveränderte Datei,
keinen Base64-Blob. Signierte, an Anhang/Karte und ursprünglichen Zugriffstoken
gebundene Tickets gelten höchstens fünf Minuten. Der Download unter
`/api/mcp/attachments/{cardId}/{attachmentId}` prüft Tokenablauf, Widerruf,
Nutzer, Boardrechte und Anhangsichtbarkeit erneut. Tickets nicht protokollieren.
`read_attachment_text` und die entsprechende interne REST-Route `/text` lesen
Seitentext und gespeicherte Formularwerte mit PDF.js in einem begrenzten
Node-Worker. Keine Python-Laufzeit, keine OCR, keine Änderung der Originaldatei.
Seitenauswahl und Grenzen sowie Fehlerverhalten stehen in `docs/MCP.md`.


## System-E-Mails und öffentliche Kontaktadressen

`lib/email.ts` verwendet Nodemailer, verschlüsselte `smtp_settings` und eine dauerhafte `email_outbox`. Der Worker startet nach Produktionsmigration bzw. in der Dev-Instrumentierung. SMTP bleibt initial deaktiviert. SMTP- und Bestätigungseinstellungen sind adminpflichtig, Spaltenregeln erfordern Board-/Inventarverwaltung. Keine neuen REST- oder MCP-Konfigurationsendpunkte.

`board_email_rules` sind statusgebunden; ein transaktionaler PostgreSQL-Trigger auf Kartenanlage und echten `status_id`-Wechsel erfasst UI, Server Actions, REST und MCP. Er schreibt je Empfänger einen Outbox-Eintrag mit Titel, Board-/Spaltenname und interner Karten-ID; niemals Notizen, Budgets oder Anhänge. SMTP findet außerhalb von DB-Sperren statt; Claims verwenden `FOR UPDATE SKIP LOCKED`. Nach Absturz werden nach zehn Minuten verwaiste Claims wiederholt.

`email_confirmation_settings` schaltet je normalem Board und Art (`application`/`feedback`) bzw. Inventarboard (`inventory`) Bestätigungen. Gemeinsame Einreichungsfunktionen validieren Pflicht-E-Mail für Standort-Anträge und Inventar; Umfragen akzeptieren eine fehlende/leer gelassene Adresse, validieren aber jede angegebene Adresse. Ohne Adresse wird kein Bestätigungsauftrag erzeugt. Sie speichern `cards.submitter_email` bzw. die vorhandene Inventar-Kontaktadresse und schreiben Bestätigung plus Karte/Vorgang in derselben Transaktion. Replay/Rollback erzeugen keine zusätzliche Bestätigung. Die E-Mail gehört zum Idempotenz-Fingerprint. Das konfigurierbare interne Kartenfeld `submitter_email` verwendet dieselbe Spalte: Board-Schreiber können eine gültige Adresse setzen, ändern oder leeren; Leser können sie nur bei aktiviertem Feld sehen. Das Feld erscheint in Karteneditor, neuer Karte, Board-Suche und Board-Ansichten. Ausblenden entfernt den Wert aus Client-Props und Suchtexten, ohne ihn zu löschen. Migration `0087` aktiviert das neue Feld für bestehende Boards. REST-/MCP-Karten liefern weiterhin keine Kontaktadresse und nehmen sie nicht als Schreibfeld an. Legacy-Karten dürfen NULL behalten. Öffentliche Statusansichten und API-Serializer geben Kontaktadressen nicht aus. Feedback-Name und E-Mail bleiben optional. Nur freiwillig angegebene Kontaktadressen sind intern bekannt.

Bestätigungen nutzen eingefrorene Einreichungsdaten und die vorhandenen PDF-Builder, `PUBLIC_BASE_URL` sowie den korrekten Token-Typ. Studierendenausweise und Uploads werden nie angehängt. Erfolgreiche Outbox-Inhalte werden gelöscht, nach sieben Tagen auch Metadaten. Terminal fehlgeschlagene Aufträge verbleiben 14 Tage (ab Eingang) für einen Admin-Retry, der nur Aufträge zu noch aktiven Karten bzw. Leihvorgängen erneut einreiht; danach werden sie gelöscht, auch bei deaktiviertem SMTP. Endgültig gelöschte Karten, Boards, Inventare, Gegenstände und Leihvorgänge nehmen ihre Outbox-Aufträge mit. Zustellung ist mindestens einmal mit stabiler Message-ID; SMTP-Annahme und DB-Abschluss sind nicht atomar. Details und Betrieb: README, öffentlicher Vertrag: docs/PUBLIC_API.md.


## Eigenständige Sitzungen und Tagesordnungen

Für manuelle lokale Tests gibt es `docker/local-test/compose.yml` mit eigenem
Compose-Projekt, getrennten Orlina-/Limen-Datenbanken und benannten Upload-Volumes.
`start.sh` erzeugt ignorierte lokale Secrets, baut Orlina und nutzt das Limen-GHCR-Image.
Der Limen-Seed registriert ausschließlich den lokalen OIDC-Client; `scripts/seed-local-demo.ts`
ergänzt ein Demo-Antragsboard und eine Beispielsitzung mit Wordvorlage. Der Demo-Seed
verlangt den Docker-Host `orlina-db`, die Datenbank `orlina_local_test` und die lokale
App-Origin. Docker-/SSO-Laufzeitprüfung erfordert Docker-Socket- und Registry-Zugriff.

Sitzungen liegen in eigenständigen Sitzungsbereichen (`meeting_areas`). `meetings.area_id` ist verpflichtend. Der Bereich hält Bezeichnung, Beschreibung und Eigentümer. `meetings` hält Titel, Beginn, Ort/Videokonferenz, Sitzungsleitung, Einreichungsfrist, Status und Revision. Das bisherige manuelle Gremium-Feld entfällt: Bereichsname und Eigentümer werden bei jedem Laden aus dem Bereich abgeleitet; die alten Spalten sind ausschließlich Kompatibilitätskopien. Termine werden in Europe/Berlin eingegeben/angezeigt und als UTC-Zeitstempel gespeichert; ungültige Kalenderdaten und Sommerzeit-Lücken werden abgelehnt. `meeting_area_access` kombiniert Personen-/Gruppenfreigaben mit read/write; jede passende Schreibfreigabe gewinnt. Diese Rechte gelten unmittelbar für sämtliche bestehenden und zukünftigen Sitzungen des Bereichs, TOPs, PDFs und Unterlagen. Eigentümer/Admin verwalten den Bereich und Freigaben; Bereichsschreiber dürfen Sitzungen anlegen und deren Rahmen/Tagesordnung bearbeiten. Es gibt keine separaten Sitzungsfreigaben.

`meeting_topics` hält eigenständige, ausdrücklich eingegebene TOP-Inhalte: Titel, Beschreibung, Beschlussvorschlag, Vortragende, Art, Dauer, Status und Ergebnisnotiz. Ohne `meeting_id` bleibt ein Thema im persönlichen Themenspeicher (Autor/Admin). Sitzungsleser dürfen bis zur Einreichungsfrist Vorschläge einreichen; der Server erzwingt dabei proposed und kein Ergebnis; vertrauliche Vorschläge ohne Verwaltungsrecht werden abgewiesen. Schreiber bearbeiten die Tagesordnung. Vertrauliche TOPs und deren Dateien sind ausschließlich Eigentümer/Admin sichtbar. Abgeschlossene Sitzungen sperren TOP-Änderungen; die Verwaltung kann sie wieder öffnen.

Die Tagesordnung besteht aus scheduled/treated/deferred/withdrawn TOPs. Vertagte und zurückgezogene TOPs bleiben mit roter Statuskennzeichnung in der Tagesordnung und zusätzlich im jeweiligen Reiter sichtbar. Auch nach Weitergabe bleiben sie in beiden Quellansichten enthalten. Die PDF-Protokollvorlage enthält sie ebenfalls mit roter Statuszeile. Drag-and-drop ist mit Pointer und Tastatur bedienbar; Revisionen verhindern veraltete Reihenfolgen und TOP-Edits. Schreiber ohne Verwaltungsrecht können keine vertraulichen TOPs einsortieren oder deren Position überschreiben. Angezeigte Nummern und Zeiten beziehen sich ausschließlich auf sichtbare TOPs. Haupt-TOPs mit Unter-TOPs lassen sich in der Tagesordnung einklappen (einzeln oder „Alle Unter-TOPs ausblenden“); das ist eine reine Anzeige-Vorliebe je Sitzung im Browser, Zeiten zählen ausgeblendete Unter-TOPs weiter mit. Themenspeicher-Einträge bleiben privat erhalten; Vorschläge an Sitzungen sind über `origin_topic_id` verknüpfte eigenständige Einträge. Übernahmen aus früheren Sitzungen verwenden Dateikopien und die unten beschriebenen zustandsabhängigen Verlaufsregeln. Der neue Teilnehmerkreis muss ausdrücklich bestätigt werden.

**Zugriffsgrenze:** `meeting_boards` darf nur jemand mit Verwaltungsrecht an Sitzung UND Board anlegen/entfernen. Die Anbindung vergibt keine Board-Rechte. `meeting_topic_cards` darf nur jemand mit TOP-Schreibrecht und aktuellem Lesezugriff auf die Karte setzen. Gewöhnliche Kartenverknüpfungen verschieben keine Karten und verändern deren `meeting`-Feld nicht. Die ausdrückliche Finanzanträge-Einplanung ist der unten beschriebene gesonderte Schreibablauf. Sichtbare Referenzen werden bei jeder Anfrage anhand der bestehenden Board-/Inventarrechte gefiltert; ohne Board-Recht werden weder ID, Titel, Nummer noch Board-Name oder Quellanhänge serialisiert. Keine persistente Kopie von Kartentiteln in TOP-Titel; Finanz-Unter-TOPs zeigen eine aktuelle, berechtigungsgefilterte Projektion.

`meeting_documents` speichert eigenständige Sitzungsunterlagen mit neuen Dateipfaden. Upload und Übernahme erfordern TOP-Schreibrecht und eine ausdrückliche Freigabe. Quellübernahme zusätzlich nur mit Board-Schreibrecht, vorhandener Kartenverknüpfung und sichtbarem Anhang; student_card ist ausgeschlossen. PDFs/PNG/JPEG bis zum bestehenden Uploadlimit sind zugelassen. Eine freigegebene Kopie bleibt nach Entzug der Board-Rechte oder Löschen der Quelldatei eigenständig verfügbar; TOP-/Sitzungsrechte werden bei jedem Download geprüft. Ändern von vertraulich auf offen erfordert eine zusätzliche Bestätigung für Inhalt UND Dateien. Dateiverarbeitung findet außerhalb von DB-Sperren statt.

Dokument- und Kartenverknüpfungsänderungen sperren vor dem DB-Schreiben zuerst die offene Sitzung und anschließend den TOP, prüfen den Zugriff erneut und erhöhen dieselbe Sitzungsrevision wie Inhaltsänderungen. Dadurch werden alte TOP-Formulare nach einer Unterlagenänderung abgewiesen; ein paralleler Sitzungsabschluss, eine Weitergabe oder Löschung verhindert nachträgliche Uploads. Fehlgeschlagene Uploads entfernen ausschließlich ihre neu angelegte Datei. TOPs und Sitzungen werden zunächst 30 Tage im Papierkorb aufbewahrt; erst bei der endgültigen Löschung werden Dateipfade unter DB-Sperren ermittelt und nach dem Commit lokal entfernt.

PDF-Export `/api/meetings/[id]/pdf` ist sitzungsgebunden und ausschließlich Eigentümern/Admins zugänglich: sämtliche sichtbaren Tagesordnungs-TOPs einschließlich vertraulicher Inhalte, deren eigene Texte und freigegebene Dateinamen. Die Darstellung bleibt unabhängig von der optionalen Wordvorlage. Gewöhnliche Kartenreferenzen werden nicht expandiert; Finanz-Unter-TOPs ergänzen die unten beschriebenen Finanzangaben nach aktuellen Board-/Feldrechten des Exportierenden. Downloads `/api/meeting-document/[id]` und PDF-Export sind ausschließlich sessiongebunden, mit no-store/no-referrer; keine Erweiterung der Bearer-API oder MCP-Scopes. Neue Kernlogik: `lib/meetings/`; Migrationen `0073_standalone_meetings.sql` und `0074_meeting_areas.sql`. Die Bereichsmigration legt für jede bestehende Sitzung einen eigenen Bereich mit exakt ihren bisherigen Freigaben an; gleiche Bezeichnungen werden niemals automatisch zusammengeführt. TOPs, Dokumentpfade und IDs bleiben erhalten.

Prüfungen: `tests/meetings-db.test.ts` und `tests/browser/meetings-production.cjs`, ausschließlich mit isolierter migrierter PostgreSQL-Testdatenbank und temporärem Upload-Verzeichnis. Einladungsversand, Kalenderexport und Protokolleditor gehören nicht zu dieser ersten Version.


Sitzungs-UI verwendet dieselben Komponenten wie Boards: `DatePicker` (Kalender) mit den vorhandenen `Select`-Feldern für Uhrzeiten, `FileInput`, `Avatar`, `ACCESS_LEVEL_OPTIONS`, `CollapsibleSection` und `DeleteConfirm`. Bereichsfreigaben haben dieselbe Nutzer-/Gruppenauswahl sowie direkte Rechteänderungs- und Entfernen-Zeilen wie Board-Freigaben. Prüfen mit `tests/meeting-areas-migration.test.ts` (zusätzliche leere Upgrade-Testdatenbank über `TEST_MEETING_AREA_MIGRATION_DATABASE_URL`) und `tests/browser/meetings-production.cjs`.

Sitzungsunterlagen verwenden `MeetingDocumentLink`: PDFs öffnen den vorhandenen `AttachmentLink`/`PdfViewerModal` mit `editable=false` ohne kartenbezogene Editor-Endpunkte. Andere MIME-Typen sind normale Downloads, einschließlich Bildern. Der sessiongebundene Datei-Endpunkt behält seine bisherigen Berechtigungen und Download-Header.


### Unter-TOPs

Migration `0075_meeting_subtopics.sql` ergänzt `meeting_topics.parent_id`. Unterstützt wird genau eine Ebene: Haupt-TOP und Unter-TOP. Nur Bereichsschreiber/Verwaltung können Unter-TOPs neu anlegen oder vorhandene Vorschläge beim Einplanen zuordnen. Lesende Vorschlagende können auch mit manipulierten Requests ausschließlich normale TOPs einreichen. Ein Haupt-TOP mit Kindern kann nicht selbst untergeordnet werden. Selbstbezüge, andere Sitzungen und weitere Ebenen werden auch durch einen DB-Trigger abgewiesen.

Gemeinsame Reihenfolge/Nummerierung über `lib/meetings/agenda.ts`: 1, 1.1, 1.2, 2. Haupt-TOPs bewegen ihre sichtbaren Unter-TOPs als Gruppe; Unter-TOPs werden innerhalb ihrer Gruppe sortiert, die Zuordnung wird im TOP geändert. Die eigene Dauer des Haupt-TOPs und die Dauern seiner Unter-TOPs werden addiert. Ein Unter-TOP erscheint nur in der Tagesordnung, wenn er und sein Haupt-TOP eingeplant/behandelt sind. Der PDF-Export verwendet dieselbe Hierarchie und Nummerierung.

Vertraulichkeit eines Haupt-TOPs schützt auch seine Unter-TOPs und Dateien. Loslösen aus einem vertraulichen Haupt-TOP erfordert eine ausdrückliche Freigabe. Beim Löschen eines Haupt-TOPs bleiben Unter-TOPs eigenständig erhalten; geerbte Vertraulichkeit wird dabei als eigene Vertraulichkeit festgeschrieben. Übernahme in spätere Sitzungen kopiert einen Haupt-TOP mit den zugänglichen Unter-TOPs samt Dateien; der Quell-TOP bleibt als historischer Datensatz erhalten und wird bei bisherigem Status `scheduled` aus der Quellübersicht ausgeblendet.

## Laufende SSO-Prüfung und lokale Nutzersperren

Die gemeinsamen Board-, Finanz- und Inventar-Berechtigungshelfer weisen deaktivierte
Konten einschließlich Eigentümern und Admins ab. Das gilt auch bei stellvertretender
Prüfung für Finanzquellen: Ein deaktivierter Finanzboard-Eigentümer vermittelt keine
Quellrechte. Rollenänderungen prüfen nach Erwerb der Admin-Sperren erneut die aktuelle
Rolle und Aktivierung der handelnden Person; zwischenzeitlich entzogene Rechte können
nicht durch eine bereits gestartete Anfrage wiederhergestellt werden.

`resolveSessionUser` prüft für jede Browser-Anfrage die aktuelle lokale Aktivierung und `session_version` aus der DB. Das Cookie enthält dieselbe Versionsnummer; alte Cookies ohne Nummer gelten als Version 0. Eine lokale Deaktivierung/Reaktivierung erhöht die Version. Die serverseitige Admin-Action sperrt aktive Admins und Zielkonto transaktional, schützt das eigene/letzte Admin-Konto. Inhalte, Eigentum und Freigaben bleiben erhalten. Lokale Deaktivierung greift auch für bestehende API-/MCP-Tokens über deren bestehende `isActive`-Prüfung. Ihre unabhängigen Token-Verträge werden nicht erweitert.

Neue Browser-Anmeldungen fordern `openid profile email offline_access` mit Zustimmung an. Offline-Zugriff ist optional: Der Login-Callback akzeptiert auch normale Refresh-Tokens und reine Access-Token-Anmeldungen. Er prüft das ID-Token und bindet dessen Subject an den Hash eines erhaltenen Refresh-Tokens im verschlüsselten Cookie. Das Cookie enthält eine feste Ablaufzeit von höchstens 14 Tagen. Ohne Refresh-Token muss `expires_in` eine positive, endliche Zahl sein; die lokale Frist wird zusätzlich auf diese Laufzeit ab Beginn des Code-Austauschs begrenzt. Vorhandene Token-/Bindungsfelder einer früheren Anmeldung werden vollständig ersetzt. Profilaktionen verlängern diese Frist nicht. Access-Tokens werden nur bei Anmeldungen ohne Refresh-Token gespeichert; „Profil neu abgleichen“ bezieht bei Bedarf über den Refresh-Grant ein neues Access-Token. Ein ID-Token dient nur als Logout-Hinweis und kann bei großen Cookies entfallen. SSO-Tokens werden nicht in der DB gespeichert.

`lib/auth/sso.ts` prüft bei aktiver Nutzung spätestens alle fünf Minuten über den Discovery-`introspection_endpoint` den aktuellen Status des Refresh-Tokens oder, falls keines ausgestellt wurde, des Access-Tokens. Der vertrauliche Client authentifiziert sich mit Client-ID/Secret. `active`, `client_id`, ein vorhandenes `sub` und ein positiver `exp` müssen passen. Keycloaks Offline-Token mit `token_type:Offline` und `exp:0` wird bis zur festen Orlina-Ablaufzeit akzeptiert. Fehlt das optionale `sub`, gilt die beim verifizierten Code-Austausch versiegelte Subject-/Token-Bindung; bei älteren Sitzungen ohne Bindung ist ein passender Live-UserInfo-Nachweis nötig. Ein expliziter Widerspruch wird niemals überschrieben. Ergebnisse werden höchstens fünf Minuten ab Prüfbeginn und nie über die Orlina-/Tokenfrist hinaus gecacht. Nur Hashes und Ergebnisse liegen im begrenzten Prozesscache; parallele Prüfungen werden zusammengefasst. Fehler/negative Ergebnisse werden fünf Sekunden gecacht und berechtigen nicht zum Zugriff. Auch der Callback verlangt eine erfolgreiche Live-Prüfung.

Der Provider muss Introspection unterstützen und bei Nutzerlöschung, Deaktivierung oder Tokenwiderruf `active:false` liefern. `offline_access` ist nur für länger gültige Anmeldungen nötig; Offline-Leerlauf-/Maximalfristen müssen für volle 14 Tage mindestens 14 Tage erlauben. Normale Refresh-Tokens unterliegen der zentralen SSO-Sitzungsfrist; reine Access-Token-Anmeldungen enden spätestens mit deren Laufzeit. Normale SSO-Web-Logouts und das Ende der normalen SSO-Sitzung widerrufen eine erteilte Offline-Berechtigung nicht: Mit dieser bleibt Orlina bis zu 14 Tage angemeldet. Orlina-Logout widerruft sein Refresh-Token. Provider ohne diese Semantik müssen separat geprüft werden. Das Introspection-Ziel liegt unter derselben Origin wie der konfigurierte interne Issuer. Netzwerkfehler und fehlende Unterstützung sperren nach Ablauf der letzten Bestätigung den Zugriff.

Geschützte Board- und Inventar-SSE-Verbindungen prüfen bei jeder Änderungsnachricht und alle 25 Sekunden beim Heartbeat dieselbe SSO-/lokale Sitzungsprüfung und aktuelle Board-Rechte erneut. Bei Ablehnung/Fehler werden sie geschlossen. Öffentliche Status-Streams (Antrag/Feedback, öffentliches Inventar, Leihvorgang) prüfen bei jeder Meldung und jedem Heartbeat erneut, ob Token bzw. Freigabe noch gilt (Karte nicht im Papierkorb und keine Leihkarte, Vorgang vorhanden, Inventar weiterhin öffentlich), und schließen sonst. Bereits ausgelieferte Inhalte und bereits zugelassene Aktionen werden nicht zurückgenommen. Separate Bearer-API-/MCP-Anmeldungen erhalten keine neue SSO-Token-Abhängigkeit; sie werden durch lokale Deaktivierung gesperrt.

Sitzungsoberfläche: Bereichsübersicht mit getrennten anstehenden/vergangenen Sitzungen, kompakte Termindaten, Tagesordnung als Standardansicht und separate Reiter für Vorschläge, vertagte und zurückgezogene Themen. Lesende reichen TOPs über einen Dialog ein; bei abgelaufener Frist oder abgeschlossener Sitzung entfällt die Einreichung. Schreibende können Vorschläge/vertagte TOPs über `scheduleTopicAction` mit aktueller Sitzungsrevision direkt einplanen; die bestehende `saveTopic`-Berechtigungs-/Vertraulichkeitsprüfung bleibt maßgeblich und Inhalte werden unverändert übernommen. TOP-Seiten zeigen zunächst Inhalte/Unterlagen; Bearbeitung erfolgt im Dialog. Kartenverknüpfungen und Übernahmefunktionen werden nur bei Bedarf aufgeklappt. Alle Zähler/Client-Daten basieren auf aktuell sichtbaren TOPs.

## Mehrfacheigentümer und Empfangsbestätigungen

`lib/board-ownership.ts` ist der gemeinsame Writer für Ernennung, Austritt und Admin-Entzug für alle drei Boardarten. Die Ressource wird transaktional gesperrt; aktive Rolle, tatsächliche Eigentümerliste, Texteingabe und mindestens ein verbleibender Eigentümer werden live geprüft. `owner_id` bleibt für bestehende Integrationen und die bisherige Finanz-Quellfreigabe als ein tatsächlicher Eigentümer erhalten. Die übrigen Eigentümer stehen in FK-gesicherten Zuordnungstabellen. Inventar und Leih-Systemboard verwenden dieselben Eigentümer. Eigentümerrechte werden zentral auch für Boardlisten, Mitgliederlisten, Karten-/Dateiverwaltung, API und MCP ausgewertet; Bearer-Scopes und Boardbeschränkungen bleiben einschränkend. Es gibt keine neue externe API zur Eigentümerverwaltung.

Unter `/admin/empfangsbestaetigung` verwalten ausschließlich Admins `receipt_branding` (Organisation, normalisiertes PNG-Logo). PNG/JPEG bis 2 MB werden geprüft, begrenzt dekodiert und ohne Metadaten als PNG gespeichert. Die private sessiongebundene Vorschau `/api/receipt-logo` ist nur Admins zugänglich. `buildConfirmationPdf` und `buildFeedbackConfirmationPdf` erhalten das Branding für öffentliche Downloads und E-Mail-Anhänge gleichermaßen; die PDF-Builder selbst benötigen keine DB. Das gemeinsame A4-Brieflayout enthält Vorgangsnummer, Eingangsdatum, Absender, vertraulichen klickbaren Status-Link sowie Seitenzahlen und wiederholten Briefkopf auf Folgeseiten. Die Empfangs-E-Mail erhält zusätzlich eine maskierte HTML-Version und ein optionales eingebettetes CID-Logo; Statusbenachrichtigungen und SMTP-Transportregeln bleiben unverändert. Das originäre geometrische Testlogo in `tests/fixtures/receipt-logo.svg` ist CC0.

## Appweite Live-Aktualisierung

`components/AppLiveRefresh.tsx` koordiniert im Root-Layout Live-Aktualisierungen. In `/intern`, `/finanzen`, `/admin` und `/vorlagen` wird genau eine cookiegebundene SSE-Verbindung pro Tab zu `/api/app/stream` gehalten; einzelne interne Board-Subscriptions entfallen. Öffentliche Status-/Inventarstreams bleiben unverändert berechtigt und reichen ihre Aktualisierung an denselben Eingabeschutz weiter.

Migrationen 0078/0079 installieren Statement-Trigger mit Transition Tables auf fachlichen Tabellen einschließlich Freigaben, Eigentümern, Sitzungen, Vorlagen, Kontoeinstellungen und Versandstatus. Leere Schreibanweisungen melden nichts, PostgreSQL liefert nur nach Commit. Rein technische OAuth-/Idempotenzdaten und reine `last_used_at`-Updates von API-Tokens/MCP-Grants lösen keine Neuabfrage aus. Die Benachrichtigung ist vollständig inhaltsfrei: keine Tabellen, IDs, Namen, Tokens, Datensätze oder Zähler werden übertragen. `lib/app-realtime.ts` verwendet eine LISTEN-Verbindung je Prozess und bündelt Meldungen. Nach Reconnect wird nachgezogen. SSE-Verbindungen haben getrennte Budgets (`lib/sse.ts`: 500 angemeldet, 250 öffentlich) und Kontingente je Schlüssel (20 je Nutzer, 50 je Client-IP als HMAC, 10 je Status-Token als Hash; Kontingent voll → 429, Budget voll → 503); öffentliche Streams erlauben zusätzlich 120 Verbindungsversuche je IP und Minute und prüfen das Tokenformat vor jeder DB-Abfrage (`lib/sse-public.ts`). Aktive lokale Sitzung/Version und SSO werden pro Meldung und Heartbeat erneut geprüft. Jeder RSC-Refresh prüft die aktuellen Ressourcenrechte unabhängig vom Stream. `/api/app/stream` ist keine Bearer-/MCP-API.

`LiveRefreshGuard` erfasst Formulardaten ausschließlich flüchtig im aktuellen Browser-Tab, ohne Übertragung oder persistente Speicherung. Refreshes warten bei aktiven Eingaben, geänderten Formularen, Dialogen, Popovers, Drag-and-drop, PDF-/Haushaltsentwürfen und laufendem Autosave. Nach Speichern, Zurücksetzen oder Schließen werden vorgemerkte Änderungen nachgezogen. Unveränderte fokussierte Felder, offene Dialoge und laufende Aktionen verzögern Updates still. Der Hinweis „Neue Änderungen verfügbar“ erscheint erst, wenn eine **fremde** Änderung eintrifft, während bereits ein ungespeicherter Entwurf besteht; Fokus, Wiederverbindung, Tab-Wechsel sowie das Echo eigener Schreibvorgänge (Server Actions / `POST`/`PUT`/`PATCH`/`DELETE`-Requests im selben Browser) lösen ihn nicht aus. Vorübergehend deaktivierte Formularfelder beim Speichern verändern den Entwurfsvergleich nicht. Filter/Suchzustände werden von Entwürfen unterschieden; React-Zustände/Scrollposition bleiben beim `router.refresh()` erhalten. Spezielle Editoren markieren `data-live-refresh-block` bzw. `data-live-refresh-dirty`; neue Editoren müssen diesen Schutz für außerhalb nativer Formulare verwaltete Entwürfe ebenfalls setzen. Hintergrundtabs und Offline-Zeiten lösen keine automatischen RSC-Abfragen aus; Fokus, Sichtbarkeit und Wiederverbindung holen den aktuellen Stand nach.

## Finanzanträge in der Tagesordnung

Sitzungsbereiche können ein reguläres Antragsboard (`meeting_areas.finance_board_id`), mehrere Quellspalten (leere Auswahl = alle) und eine Zielspalte verknüpfen. Die Konfiguration erfordert Bereichsverwaltung und Verwaltungsrechte auf dem Quellboard. Ein Haupt-TOP je Sitzung wird ausdrücklich als Finanzanträge-TOP markiert; ein partieller Unique-Index schützt diese Eindeutigkeit. `lib/meetings/finance.ts` plant nicht archivierte Karten aus den konfigurierten Spalten mit Schreibrechten sowohl für Sitzung als auch Board als Entscheidungs-Unter-TOPs ein. Ein Sitzungsdatum ist erforderlich. Sitzungsrevision, Doppel-Einplanung, Unter-TOP, Kartenverknüpfung, Statuswechsel und das aktivierte Kartenfeld `meeting` (Sitzungsdatum in Europe/Berlin) werden gemeinsam transaktional geschrieben. Bei unveränderter Zielspalte bleibt die Kartenposition bestehen. Statuswechsel führen anschließend die bestehenden Datums-/Zuweisungs-/Archivtrigger aus. Haushaltspositionen, Beträge und Budgetrevision bleiben unberührt. Entfernen eines Unter-TOPs löscht/verschiebt die Karte nicht zurück und löscht ihr Sitzungsdatum nicht.

Finanz-Unter-TOPs speichern ausschließlich einen neutralen Titel und eine FK-gesicherte Kartenreferenz, keine Kopie geschützter Kartendaten. `finance-projection.ts` löst Antragsnummer + Kartentitel sowie Antragsteller, Konto, Haushaltstitel und beantragten Betrag bei jedem Lesen mit aktuellen Board-/Feldrechten auf. Mehrere Haushaltspositionen werden mit ihren Konten/Titeln und der kanonischen beantragten Gesamtsumme angezeigt. Fehlender Boardzugriff oder gelöschte Karten ergeben einen neutralen Platzhalter ohne Kartenlink. Der PDF-Export enthält diese Finanzprojektion einschließlich klickbarem internem Kartenlink nur für den berechtigten Exportierenden; gewöhnliche Kartenverknüpfungen werden weiterhin nicht expandiert, vertrauliche TOPs sind für Eigentümer/Admins enthalten. Ein Export kann daher je nach Boardrechten unterschiedliche Angaben enthalten. Bereichsfreigaben erweitern niemals Kartenrechte. Finanz-TOPs können als Vorschläge in spätere Sitzungen übernommen werden. Ein eigenständiger Finanz-Unter-TOP benötigt dort einen bestehenden Finanz-Haupt-TOP, ein übernommener Haupt-TOP darf nicht mit einem anderen aktiven Finanz-Haupt-TOP kollidieren. Erst erneutes Einplanen aktualisiert die Karte über den gemeinsamen Finanz-Writer mit aktuellen Board-Schreibrechten. Umhängen von Finanz-Unter-TOPs und Entfernen der Finanzmarkierung/des Haupt-TOPs mit noch eingeplanten Finanzanträgen werden weiterhin abgewiesen. Die externen Bearer-/MCP-Verträge werden nicht erweitert. Migration 0080 ergänzt die Felder/Constraints; vorhandene Live-Trigger auf Bereichen und TOPs erfassen die Änderungen automatisch.

### Standort- und umfragebezogene Empfangsbestätigungen

Migration 0081 ergänzt auf `locations` und `feedback_areas` jeweils `receipt_branding_enabled`, `receipt_organization` und `receipt_logo_png`. In `/admin/standorte` und `/admin/umfragen` gibt es pro Eintrag einen zunächst zugeklappten Bereich „Empfangsbestätigung gestalten“. Die gemeinsame `ReceiptBrandingForm` und der gemeinsame Admin-Writer verwenden dieselbe Namens-/Bildvalidierung wie der instanzweite Standard (PNG/JPEG bis 2 MB, normalisiertes PNG ohne Metadaten). Die eigene Gestaltung ist ausdrücklich aktivierbar; ausgeschaltet bleibt der globale Standard maßgeblich. Gespeicherte eigene Werte bleiben beim Ausschalten für spätere Wiederverwendung erhalten. Eine aktive eigene Gestaltung erbt kein globales Logo; ohne eigenen Gremiennamen gilt der Standort-/Umfragenname. Inventaranfragen und nicht angepasste Standorte/Umfragen verwenden weiterhin den instanzweiten Standard.

`getReceiptBranding(scope)` löst die tatsächliche Formularquelle auf, nicht das Ziel-Board. Zwei Standorte/Umfragen auf demselben Board können dadurch unterschiedliche Briefköpfe haben. Die Bestätigungswarteschlange speichert dazu eine interne `receiptScope` mit Typ und Quell-ID. Der PDF-Download für Anträge nutzt `cards.location_id`, für Feedback die unveränderliche Zuordnung in `feedback_submissions.area_id`. Bei gelöschter Quelle oder alten Jobs ohne Quellangabe gilt der globale Standard. PDF-Downloads und E-Mail-Anhänge verwenden dieselbe Auflösung zum jeweiligen Erzeugungszeitpunkt; keine zusätzlichen Logo-Kopien in den Versanddaten. Globale SMTP-Konfiguration, Versandaktivierung und Statusmails bleiben unverändert. Öffentliche Listen-/API-Projektionen enthalten keine neuen Einstellungs- oder Bildfelder. Die vorhandenen Live-Trigger erfassen die Einstellungsänderungen.

Die private Admin-Logovorschau `/api/receipt-logo` unterstützt zusätzlich `?kind=location|feedback&id=...`; sie zeigt nur das gespeicherte eigene Logo und ist weiterhin ausschließlich Admin-Sessions zugänglich. `lib/receipt-copy.ts` bündelt die persönliche Du-Ansprache für PDF, Text- und HTML-E-Mail, getrennt nach Antrag, Inventaranfrage und Feedback, einschließlich Status-Link, Vertraulichkeitshinweis und Hinweis auf die noch ausstehende inhaltliche Entscheidung.

## TOP-Verlauf und persönliche Vorschläge

Migrationen 0082/0083 ergänzen `meeting_topics.origin_topic_id` (privater Ursprung), `previous_topic_id` (unmittelbarer Vorgänger), `transferred` und `hidden_after_transfer`. Es werden keine früheren Verläufe erfunden. Der private Ursprung bleibt bei Vorschlägen mit `meeting_id = NULL` bestehen; ein neuer Teilnehmerkreis erhält einen eigenständigen vorgeschlagenen TOP samt bewusst freigegebener Dateikopien und weiterhin geschützter Kartenreferenzen. Lesende dürfen eigene Themenspeicher-Einträge bis zur Einreichungsfrist vorschlagen. Ein privates Thema hat höchstens einen aktiven, nicht weitergegebenen vorgeschlagenen/eingeplanten Sitzungseintrag. Ursprungssperre, Sitzungsrevisionen und erneute Statusprüfung verhindern parallele Doppel-Einplanungen. Eine weitere Einreichung nach Vertagung/Zurückziehen hängt im Verlauf am letzten Sitzungseintrag.

`setTopicStatus` ändert ausschließlich den Status, ohne Inhalt, Dateien oder Vertraulichkeit zu ersetzen. Die Sitzungsübersicht bietet dafür eine direkte Auswahl bei jedem bearbeitbaren TOP. „Vertagt“ ersetzt den bisherigen gemischten Reiter „Zurückgestellt“; „Zurückgezogen“ hat einen eigenen Reiter. Unter-TOPs, deren Haupt-TOP nicht eingeplant ist, bleiben in dessen Statusgruppe sichtbar. Vertagte Unter-TOPs bleiben zusätzlich in der Tagesordnung; falls ihr Eltern-TOP dort nicht enthalten ist, werden sie für die Darstellung eigenständig nummeriert. Historisch weitergegebene Einträge sind schreibgeschützt. Bei Übernahme in eine andere Sitzung wird die Quelle nur dann aus der Übersicht ausgeblendet, wenn ihr bisheriger Status `scheduled` war; alle anderen Zustände bleiben mit ihrem ursprünglichen Status und einem berechtigungsgefilterten Zielverweis sichtbar. Bei gemischten Haupt-/Unter-TOP-Gruppen gilt dies je Eintrag; verbleibende Unter-TOPs unter ausgeblendeten Eltern werden in der Übersicht eigenständig dargestellt, ohne den Vertraulichkeitsschutz zu verlieren. Auch abgeschlossene Quellsitzungen können in offene Zielsitzungen weitergeben; ihre Inhalte bleiben gesperrt.

`syncPersonalCompletion` verschiebt den privaten Ursprung nach Behandlung einer Sitzungsausprägung aus den aktuellen in die vergangenen persönlichen Themen; der Datensatz wird nicht gelöscht. Wird die Behandlung zurückgenommen und gibt es keine andere behandelte Ausprägung, erscheint er wieder. `history.ts` gibt Sitzungsnamen, Status und Links nur nach aktueller TOP-/Sitzungsberechtigung aus; eine private Ursprungsreferenz verleiht keine zusätzlichen Sitzungsrechte. Vertrauliche Inhalte und Karten bleiben getrennt geschützt. Bei Finanz-Unter-TOPs aktualisiert erneutes Einplanen Status und Sitzungsdatum über `finance-status.ts` in derselben Transaktion; Board-Schreibrechte und aktiviertes Datumsfeld bleiben maßgeblich. Aktive Finanz-Unique-Indizes ignorieren historische weitergegebene Einträge. Die Finanzantragsauswahl hat keine Suche und keine willkürliche 100-Karten-Abschneidung mehr. Der Sitzungsstatus `closed` heißt in der Oberfläche „Abgeschlossen (Protokoll veröffentlicht)“; der gespeicherte Wert bleibt kompatibel. Keine Erweiterung von Bearer-API oder MCP. Vorhandene App-Live-Trigger erfassen sämtliche Änderungen.

### Dauerhaftes Aktivitätsprotokoll im Themenspeicher

Migration 0084 ergänzt `meeting_topic_activity` mit privatem Ursprung, referenzierter Sitzungsausprägung, Status, Ereigniszeitpunkt und einer Kennzeichnung für übernommene Altstände. Datenbanktrigger protokollieren die Erstellung einer Sitzungsausprägung sowie tatsächliche Änderungen von Status bzw. Zuordnung innerhalb derselben Transaktion. Dadurch bleiben „Vorgeschlagen“, „Eingeplant“, „Vertagt“, erneutes Vorschlagen, Behandlung und spätere Rücknahmen als getrennte Ereignisse erhalten. Gleicher Status oder reine Inhalts-/Weitergabemarkierungsänderungen erzeugen keine doppelten Ereignisse. Rollbacks verwerfen auch das Ereignis. Es gibt keine UI-/API-Funktion zum Bearbeiten einzelner Ereignisse. Die bisherigen App-Live-Benachrichtigungen werden auch für die neue Tabelle eingerichtet.

`personalTopicHistory` liest diese Ereignisse chronologisch nach Ereigniszeit und ID, statt den jeweils aktuellen Status der Sitzungseinträge zu einer vermeintlichen Historie umzudeuten. `TopicTrail` zeigt jeden Schritt mit Sitzung und Zeitpunkt. Namen und Links werden weiterhin nur nach aktuellen TOP-/Sitzungsrechten aufgelöst; gelöschte oder nicht mehr zugängliche Ausprägungen werden nicht offengelegt. Fremde persönliche Ursprünge bleiben gesperrt. Normale Zielverweise in Sitzungsübersichten zeigen dagegen weiterhin den aktuellen Zustand der Zielsitzungsausprägung. Bei endgültigem Löschen eines persönlichen Ursprungs werden auch dessen Ereignisse entfernt; beim endgültigen Löschen einer Sitzungsausprägung bleiben die Ereignisdatensätze mit leerer Referenz erhalten, werden aber nicht als zugänglicher Verlauf ausgegeben. Während der 30 Tage im Papierkorb bleiben die Originalreferenzen gespeichert und werden in normalen Ansichten nicht aufgelöst.

Vorhandene Sitzungsausprägungen erhalten ausschließlich einen als solchen gekennzeichneten bekannten Altstand. Überschriebene frühere Zustände werden nicht rekonstruiert oder mit erfundenen Zeitpunkten versehen. Die Oberfläche zeigt dafür „Bisheriger Stand“ und einen Hinweis auf den unbekannten früheren Änderungszeitpunkt. Ab der Migration ist jede tatsächliche Zustandsänderung ein zusätzliches Ereignis. Das Einsortieren behandelter Themen unter „Vergangene Themen“ und die Aufbewahrung vertagter TOPs bleiben unverändert.

### Vergangene persönliche Themen

`personalTopics(user, "active" | "past")` trennt die eigenen privaten Ursprünge nach Behandlung, ohne sie zu löschen oder den Zugriff zu erweitern. Der persönliche Themenspeicher zeigt aktuelle Themen und einen zugeklappten Bereich „Vergangene Themen“ mit eigenem Zähler, Titel/Detail-Link, Behandelt-Markierung und demselben vollständigen, berechtigungsgefilterten Aktivitätsprotokoll. Vergangene Einträge bieten keine erneute Vorschlagsaktion an. Wird die Behandlung der Sitzungsausprägung zurückgenommen und der private Ursprung wieder aktiv, wechselt er automatisch aus dem vergangenen in den aktuellen Bereich zurück. Der Gesamtzähler enthält beide Bereiche. Es sind keine Schema- oder API-/MCP-Vertragsänderungen erforderlich.

### Zurückgezogene TOPs und privates Erledigen

Zurückgezogene TOPs bleiben wie vertagte in Tagesordnung, PDF und eigenem Reiter erhalten und tragen dieselbe rote Statusdarstellung. Anders als vertagte TOPs werden sie nicht in andere Sitzungen übernommen, auch nicht als Kind eines weitergegebenen Haupt-TOPs. Der Status einer zurückgezogenen Sitzungsausprägung bleibt sowohl über die schnelle Auswahl als auch im vollständigen TOP-Formular nach den normalen Schreibrechten und Revisionsregeln änderbar. Die einreichende Person kann stattdessen ihr persönliches Thema als neuen Vorschlag einreichen. Bei einem neuen Vorschlag oder privaten Abschluss bleibt der zurückgezogene Quell-TOP unverändert. Wird er über die Statusauswahl wieder aktiv eingeplant oder vorgeschlagen, wird ein privater Erledigt-Vermerk aufgehoben, damit das Thema wieder im aktuellen Themenspeicher erscheint.

Migration 0085 ergänzt `meeting_topics.resolved_at` für einen persönlichen Abschluss und den Aktivitätstyp `resolved`. `resolvePersonalTopic` ist ausschließlich für die eigene private Herkunft zulässig, wenn die letzte Sitzungsausprägung zurückgezogen ist, aktuell zugänglich ist und kein aktiver Vorschlag/eingeplanter Eintrag existiert. Abschlusszeitpunkt und zusätzlicher Aktivitätseintrag werden gemeinsam gespeichert. Der persönliche Ursprung erscheint danach unter „Vergangene Themen“ als „Erledigt“; die Sitzungsausprägung bleibt weiterhin „Zurückgezogen“. Wiederholter Abschluss ist idempotent. Erledigte private Themen können nicht erneut vorgeschlagen werden.

Eigene direkt in Sitzungen eingereichte zurückgezogene TOPs ohne privaten Ursprung erscheinen ebenfalls im aktiven persönlichen Speicher, jedoch nur mit aktuellem Zugriff auf den Quell-TOP. `personalTopicForAction` übernimmt sie bei Neu-Vorschlag oder Abschluss in einen privaten Ursprung, ohne ihren Sitzungsstatus zu ändern. Inhalte, zugängliche Kartenreferenzen und Dateikopien werden unter erneuter Berechtigungsprüfung übernommen; Vertraulichkeit einschließlich Elternschutz bleibt gewahrt. Dateioperationen liegen außerhalb der DB-Sperren, Fehler und verlorene Parallelrennen räumen nur die neu angelegten Kopien auf. Die bestehende Zurückziehung wird als bekannter Altstand mit unbekanntem früherem Zeitpunkt markiert, nicht als erfundenes neues Ereignis. Ab dann bleibt die vollständige Aktivität chronologisch erhalten. Die persönlichen Aktionen bleiben sessiongebundene Server Actions; keine Erweiterung der externen APIs oder MCP-Rechte.

Weitergaben erhalten `created_by` als ursprüngliche einreichende Person statt die aktuell planende Person einzutragen. Migration 0086 stellt diese Zuordnung für vorhandene Kopien anhand der gespeicherten Vorgängerkette wieder her; Zyklen werden abgefangen, gelöschte/unbekannte ursprüngliche Personen werden nicht geraten. Die Sitzungsberechtigung bleibt unabhängig davon unverändert und wird für persönliche direkte Zurückziehungen weiterhin geprüft.

Der Themenspeicher ordnet seine Inhalte als „Thema anlegen“, aktuelle Themen und vergangene Themen. Jeder aktuelle und vergangene Themeneintrag verwendet eigene, standardmäßig geschlossene native Details mit Titel/Status in der Zusammenfassung; Verlauf, Detail-Link und gegebenenfalls Aktionen werden erst beim Aufklappen sichtbar. Native Tastaturbedienung und offene Zustände bei Live-Aktualisierungen bleiben erhalten.

Die Löschaktion eines privaten Themas heißt in Button und Bestätigungsdialog „Thema löschen“. Der Dialog erläutert, dass das persönliche Thema samt Unterlagen und Verlauf gelöscht wird, während bereits vorgeschlagene oder eingeplante Sitzungsausprägungen erhalten bleiben. Bei Sitzungs-TOPs lautet die Aktion weiterhin „TOP löschen“; maßgeblich ist der geöffnete Datensatz, unabhängig von zusätzlichen Schreibrechten der Person.

Sitzungsoberflächen verwenden für Status-/Formularauswahlen und Datumspicker die vorhandenen portalierten `AnchoredPopover`-Menüs. Diese verlassen abgeschnittene Listen und scrollbare Dialogkörper, öffnen bei wenig Platz nach oben und bleiben innerhalb des Viewports. Die Tagesordnung ordnet Griff/Nummer auf schmalen Bildschirmen oberhalb des Inhalts an, damit Unter-TOPs und ihre Aktionen die verfügbare Breite nutzen. Bereichsfreigaben begrenzen flexible Formulare und Auswahlfelder auf die Containerbreite; Avatare behalten ihre Größe, lange Namen, Sitzungsorte und Verlaufstitel umbrechen. Aktionsbuttons dürfen bei wenig Platz oder vergrößerter Schrift mehrzeilig werden, ohne Text abzuschneiden. Die Rechte und Speicherabläufe bleiben unverändert.

Sitzungsaktionen verwenden einheitlich die normale Kontrollhöhe (`min-h-9`, 36 px) und Textgröße statt einer Mischung mit kleinen Buttons. Aktionszeilen richten Controls am oberen Rand aus, damit Speicher- oder Fehlerhinweise unter der Statusauswahl die benachbarten Buttons nicht vergrößern. Reicht die Breite für eine vollständige Aktionszeile nicht, wechseln Controls in die nächste Zeile; lange Beschriftungen bleiben mehrzeilig lesbar. Kompakte Freigabeformulare behalten die Ausrichtung am unteren Feldrand und verwenden ebenfalls die normale Buttonhöhe.

## Öffentliche und nicht öffentliche Tagesordnungsbereiche

Migration `0088_meeting_agenda_sections.sql` ergänzt `meeting_topics.section` (`public` / `non_public`). Jede Sitzung zeigt beide Bereiche, auch wenn einer leer ist. Bestehende TOPs bleiben öffentlich eingeordnet; der separate Vertraulichkeitsschutz bleibt unverändert. Beide Bereiche sind für die nach bisherigen Regeln berechtigten Sitzungsteilnehmer sichtbar. Nicht öffentlich bedeutet keine zusätzliche Zugriffsbeschränkung und wird niemals automatisch als vertraulich behandelt.

Vorschlagende erhalten keine zusätzliche Auswahl; lesende Einreichungen und persönliche Themen starten mit `public`. Die Sitzungsplanung entscheidet beim Einplanen über „Einplanen: öffentlich“ / „Einplanen: nicht öffentlich“ und kann den Bereich im TOP-Formular ändern. Unter-TOPs einschließlich Finanzanträgen übernehmen den Bereich ihres Haupt-TOPs; DB-Trigger erzwingen und aktualisieren diese Zuordnung auch für nicht sichtbare Kinder. Beim Loslösen oder Löschen des Haupt-TOPs bleibt die zuletzt gespeicherte Einordnung erhalten. Vertagung, Zurückziehen, erneutes Einplanen und Weitergabe bewahren den Bereich und verwenden die bestehenden Status-, Rechte-, Unterlagen- und Verlaufsregeln.

Unter Bereichseinstellungen → Tagesordnung verwalten Eigentümer/Admin `public_numbering`, `non_public_numbering` (`arabic` / `roman`) und `first_section`. Standard: öffentlich zuerst, öffentliche Haupt-TOPs 1, 2, 3; nicht öffentliche Haupt-TOPs I, II, III. Regularien und öffentlicher Teil teilen sich eine fortlaufende Nummerierung; der nicht öffentliche Teil beginnt unabhängig bei eins. Unter-TOPs erhalten beispielsweise 1.1 oder I.1. Die Einstellungen gelten unmittelbar für sämtliche Sitzungen im Bereich und erhöhen deren Revisionen. `agenda.ts` steuert Reihenfolge und Nummerierung in Übersicht, TOP-Details und PDF; Zeiten laufen über beide Bereiche weiter. Drag-and-drop sortiert innerhalb eines Bereichs und der bisherigen Haupt-/Unter-TOP-Gruppen. Der sitzungsgebundene PDF-Export enthält beide gekennzeichneten Teile einschließlich vertraulicher Inhalte und ist ausschließlich Eigentümern/Admins zugänglich. Keine Erweiterung externer APIs/MCP.

Prüfungen: `tests/agenda-deferred.test.ts`, `tests/meeting-sections-db.test.ts` und `tests/browser/meetings-production.cjs`; DB-/HTTP-Prüfungen ausschließlich gegen eine isolierte migrierte Testdatenbank.

## Wordexport aus Sitzungsbereichsvorlagen

Migration `0089_meeting_word_templates.sql` ergänzt optionale Vorlagenmetadaten, die Formatvorlagen-/Einfügekonfiguration und eine eigene Vorlagenrevision an `meeting_areas`. Eigentümer/Admins laden unter Bereichseinstellungen → Wordexport eine makrofreie `.docx` oder `.dotx` hoch (max. 25 MB). Die Originaldatei bleibt unter einem eigenen UUID-Pfad unverändert erhalten und ist ausschließlich über den sessiongebundenen Download `/api/meeting-areas/[id]/word-template` für die Bereichsverwaltung abrufbar. Ersetzen/Entfernen sowie Konfigurationsänderungen prüfen die Vorlagenrevision, erhöhen die Sitzungsrevisionen und entfernen alte Dateien erst nach dem Commit. Dateioperationen liegen außerhalb der DB-Sperren.

Die Zuordnung verwendet vorhandene **Absatzformatvorlagen** für Fließtext, Bereichsüberschriften, öffentliche TOPs erster/zweiter Ordnung und nicht öffentliche TOPs erster/zweiter Ordnung. Erkannte Namen (z. B. TOP 1, TOP 2, NÖ TOP 1, NÖ TOP 2) sind nur überprüfbare Vorauswahlen. Ein Musterbereich kann anhand der Absätze/Tabellen begrenzt werden; das gewählte Endelement bleibt erhalten (z. B. Unterschriften). Alternativ wird ein alleinstehender, auch über mehrere Runs verteilter Absatz `{{TAGESORDNUNG}}` ersetzt oder am Dokumentende eingefügt. Bei der mitgelieferten StuRa-Struktur werden Formalien und Unterschriften erhalten und die vorhandenen Seitenabschnitte ihren öffentlichen/nicht öffentlichen Bereichen entsprechend angeordnet; geerbte Kopf-/Fußzeilenreferenzen werden vor dem Umordnen aufgelöst. Andere nicht sicher zuordenbare komplexe Abschnittsstrukturen werden ausdrücklich abgewiesen und erfordern eine vorbereitete Platzhaltervorlage. Die Vorschauauswahl und die exportierte Datei müssen vor offiziellem Einsatz geprüft werden.

`word-template.ts` bearbeitet das bestehende OOXML-Paket gezielt: Originalstile, Themen, Schriftdefinitionen, Kopf-/Fußzeilendateien, Bilder, Beziehungen und andere unveränderte Bestandteile bleiben bytegleich. Neue Nummerierungsinstanzen nutzen die Geometrie der zugeordneten Vorlagenstile und die Bereichseinstellungen; dadurch entsteht keine doppelte manuelle/automatische Nummerierung. DOTX wird durch den Haupt-Content-Type zu einer normalen DOCX. Übernommene Inhaltsverzeichnisse erhalten neue zwischengespeicherte Einträge statt alter Muster-TOPs; `updateFields=false` unterbindet die vom Export angeforderte automatische Feldaktualisierung beim Öffnen, die in Word eine allgemeine Rückfrage zu möglichen externen Dateien auslösen kann. Auch eine aktivierte Vorgabe aus der Vorlage wird überschrieben, unabhängig vom XML-Präfix. Das Inhaltsverzeichnis bleibt ein editierbares Word-Feld und wird nach dem Öffnen manuell über „Felder aktualisieren“ / „Gesamtes Verzeichnis aktualisieren“ mit den korrekten Seitenzahlen gefüllt. Der Server berechnet keine Seitenzahlen und rät keine Werte; es gibt keine neue Laufzeitabhängigkeit. Der Export speichert die Datei nicht durch LibreOffice neu.

Bekannte Textplatzhalter `{{SITZUNGSTITEL}}`, `{{GREMIUM}}`, `{{DATUM}}`, `{{BEGINN}}`, `{{ORT}}`, `{{SITZUNGSLEITUNG}}` werden in ihren Text-Runs ersetzt. Gleichnamige einfache Inhaltssteuerelemente für Datum, Beginn, Ort und Sitzungsleitung werden ohne Neubau ihrer Struktur befüllt; Platzhalterformatierung wird beim Befüllen entfernt. Gebundene/komplexe Steuerelemente werden unverändert belassen. Anwesenheit, Stimmen und unbekannte Protokollangaben werden nicht erfunden. TOP-Beschreibung, Beschlussvorschlag, vorhandene Ergebnisnotiz, Status, Dauer, Vortragende und Unterlagen-Dateinamen sowie berechtigungsgefilterte Finanzangaben werden übernommen; Quelldateien werden nicht eingebettet. Die TOP-Metadaten zeigen „Angesetzte Dauer: … Minuten“ und gegebenenfalls „Verantwortlich für TOP: …“. Der Status „Eingeplant“, berechnete TOP-Uhrzeiten und die TOP-Art entfallen im Wordexport ohne leeren Ersatzabsatz; andere Status sowie Weitergabe- und Vertraulichkeitshinweise bleiben sichtbar.

`/api/meetings/[id]/word` liefert den optionalen Wordexport ausschließlich an Eigentümer/Admins. Die Oberfläche zeigt den Link nur bei vorhandener Vorlage/Konfiguration. **PDF- und Wordexport enthalten vertrauliche TOPs**, der Zugriff von Lesenden und gewöhnlichen Schreibenden ist serverseitig gesperrt. Die PDF-Formatierung bleibt erhalten, einschließlich der bestehenden Finanzfeldfilterung; das bisherige Ausschließen vertraulicher TOPs entfällt. Beide Exporte sind sessiongebunden, mit `private, no-store`, `no-referrer` und `nosniff`, ohne Bearer-/MCP-Erweiterung. Parser validieren ZIP-Struktur/CRC, Größen und XML und lehnen DTDs, Makros und signierte Pakete ab. `fast-xml-parser` ist dafür als direkte, bereits transitiv vorhandene Abhängigkeit deklariert.

Prüfungen: `tests/word-template.test.ts` (synthetische alternative Vorlagen; optional `ORLINA_WORD_TEMPLATE_FIXTURE` für ein lokales Original), `tests/meeting-word-db.test.ts` sowie `tests/browser/meeting-word-production.cjs`. Visuelle Vergleiche werden ausschließlich mit temporären Exporten durchgeführt; Originaldateien bleiben unverändert.

## Sitzungsbereichsvorlagen und Standard-TOPs

Migration `0090_meeting_area_templates.sql` ergänzt zentrale `meeting_area_templates`, die unabhängige JSON-Kopie `meeting_areas.default_topics` samt Quelle und Revision sowie `meetings.defaults_applied`. Unter `/vorlagen/sitzungsbereiche` verwalten Admins und Vorlagenverwalter benannte Vorlagen mit Haupt-/Unter-TOPs, Beschreibung, Beschlussvorschlag, Vortragenden, Art, Dauer, Bereich und optionaler Vertraulichkeit. Bereichseigentümer/Admins wählen unter Bereichseinstellungen → Standard-TOPs eine zentrale Vorlage aus und bearbeiten die übernommene Kopie. Änderungen oder Löschung der zentralen Vorlage ändern keine Bereichskopie oder Sitzung. Die Quellenreferenz bleibt während der Papierkorbfrist erhalten und wird erst bei endgültiger Löschung auf NULL gesetzt. Revisionsprüfungen verhindern veraltete Änderungen. Neue Vorlagen lösen die bestehende inhaltsfreie App-Live-Benachrichtigung aus.

`saveMeeting` sperrt den Bereich beim Anlegen und kopiert dessen aktuelle Standard-TOPs in derselben Transaktion als normale `scheduled`-TOPs mit neuen IDs und Elternbezügen. Für Sitzungen, die noch keine Defaults übernommen haben, gibt es die ausdrückliche Aktion „Standard-TOPs übernehmen“; Sitzungsrevision und `defaults_applied` verhindern parallele oder wiederholte Übernahme. Automatische Nachträge in vorhandene Sitzungen gibt es nicht. Standard-TOPs sind in der Sitzung nach denselben Regeln bearbeitbar, sortierbar, vertagbar und löschbar wie andere TOPs. Leser können weder Vorlagenkonfiguration ändern noch Defaults übernehmen. Vertrauliche Defaults sind nach der Übernahme weiterhin nur für Eigentümer/Admins sichtbar.

`opening` ist der dritte TOP-Bereich für „Begrüßung und Regularien“. Die Übersicht zeigt immer Regularien zuerst, danach öffentlich/nicht öffentlich entsprechend `first_section`. Regularien und öffentliche TOPs verwenden dieselbe fortlaufende Nummerierung gemäß `public_numbering`, z. B. Regularien 1 / 1.1 und später öffentliche TOPs 2, 3; nicht öffentliche TOPs I, II bleiben unabhängig. Unter-TOPs erben auch `opening` durch die bestehenden DB-Trigger. Die bisherige Reihenfolgeoption umfasst weiterhin ausschließlich öffentlich/nicht öffentlich. Word und PDF verwenden dieselbe gemeinsame Agenda-Reihenfolge. In Word werden Regularien ohne doppelte Bereichsüberschrift vor dem ersten vorhandenen Abschnittswechsel eingefügt; die beiden übrigen Seitenabschnitte bleiben ihren Bereichen zugeordnet.

Der Wordexport erzeugt keinen zusätzlichen Dokumenttitel und keinen separaten Block mit Gremium, Beginn oder Sitzungsleitung mehr. Feste Vorlagentitel bleiben erhalten; Sitzungsdaten befüllen nur ausdrücklich vorgesehene Steuerelemente oder Textplatzhalter der Vorlage. Die bisherige Titel-Formatvorlagenrolle entfällt, alte gespeicherte Zuordnungen bleiben ohne Migration lesbar. Finanzkarten erhalten echte externe OOXML-Hyperlink-Beziehungen zu den internen HTTP(S)-Kartenadressen, mit kollisionsfreien Relationship-IDs und vorhandener Hyperlink-Zeichenformatvorlage (sonst Unterstreichung). Es werden ausschließlich aktuell berechtigte Finanzprojektionen verlinkt; normale Text-URLs werden nicht automatisch umgewandelt. Die PDF-Gestaltung bleibt davon unberührt.

Die zentrale Beispielvorlage „StuRa – Begrüßung und Regularien“ kann mit `regularitiesDefaults` aus der gelieferten DOTX angelegt werden. Sie enthält den Haupt-TOP und die fünf Unterpunkte Beschlussfähigkeit, Tagesordnung, fristgemäße Einladung, Protokollbestätigung und Beschlusskontrolle. Enthaltene Platzhalter sind bewusst manuell zu vervollständigender Vorlagentext, keine erfundenen Sitzungsergebnisse. Die Anlage in einer lokalen Instanz erfolgt nur ausdrücklich, nicht automatisch in Migrationen.

Prüfungen: `tests/meeting-area-templates-db.test.ts`, zusätzliche Agenda-/Word-/Finanzregressionen und `tests/browser/meeting-templates-production.cjs`, ausschließlich mit isolierter migrierter Testdatenbank. Kein Ausbau der Bearer- oder MCP-Verträge.


Die Bereichsoption `include_miscellaneous` (Migration `0091_meeting_miscellaneous_topic.sql`) ergänzt bei Übernahme der Standard-TOPs einen öffentlichen Haupt-TOP „Sonstiges“ mit `is_miscellaneous=true`. Enthält die Vorgabe bereits einen öffentlichen Haupt-TOP dieses Namens, wird dieser verwendet statt ein Duplikat anzulegen. Der Haken ist unabhängig von der zentralen Vorlagenauswahl und gilt für neue bzw. ausdrücklich ergänzte Sitzungen. Die Agenda sortiert diesen TOP unabhängig von gespeicherten Positionen immer ans Ende des öffentlichen Teils; weitere öffentliche TOPs werden davor einsortiert. Der TOP besitzt keinen Verschiebegriff. Die serverseitige Reihenfolgeprüfung schützt auch manipulierte Requests. Er kann nicht untergeordnet, in einen anderen Bereich versetzt, als Finanz-Haupt-TOP verwendet oder an andere Sitzungen weitergegeben werden. DB-Constraint und partieller Unique-Index sichern Form und Eindeutigkeit pro Sitzung. Unter-TOPs und Inhalts-/Statusänderungen folgen den normalen Regeln; die Bereichsoption ändert keine schon erzeugten Sitzungen.

PDF- und Word-Tagesordnungsexporte ergänzen direkt unter jedem nicht leeren Beschlussvorschlag die vollständig fett gedruckte Zeile „Abstimmung: Dafür / Dagegen / Enthaltung“. TOPs ohne Beschlussvorschlag erhalten keine Abstimmungszeile.

Beide Exporte enthalten erfasste Ergebnisse/Notizen. Die Wordprüfung weist neben Makros und DTDs auch ActiveX-/OLE-Objekte, eingebettete Office-Pakete, HTML-Importe (`altChunk`), DDE-/externe Datenfelder und externe Ressourcenbeziehungen ab. Externe Hyperlinks sind auf HTTP(S), `mailto` und `tel` ohne URL-Zugangsdaten beschränkt. Auch umbenannte Objektdateien werden anhand ihrer Content-Types und Relationship-Typen erkannt. Die Prüfung läuft beim Hochladen und erneut beim Export; eingebettete Bilder, interne Kopf-/Fußzeilen und sichere Links bleiben erhalten. Dies ist keine allgemeine Antivirusprüfung.

Bekannte Word-Metadatenfelder werden auch bei leeren Sitzungsangaben geleert und bei selbstschließenden Textknoten korrekt befüllt. Veraltete `fullDate`-Werte werden ersetzt oder entfernt. Unbekannte Felder wie Anwesenheit bleiben manuell. XML-unzulässige Unicode-Zeichen werden an der Ausgabegrenze entfernt; gültige ergänzende Unicode-Zeichen bleiben erhalten. Beim Umordnen von Seitenabschnitten werden geerbte Kopf-/Fußzeilen auch in zuvor selbstschließende `sectPr`-Elemente eingefügt.

`touchMeeting` und Änderungen vorhandener Sitzungen sperren den Bereich vor der Sitzung. Damit verwenden TOP-/Finanzplanung, Default-Übernahme und Bereichs-/Wordeinstellungen dieselbe Sperrreihenfolge. Konflikte werden über die Sitzungsrevision abgewiesen statt durch eine Datenbankverklemmung; Dateioperationen bleiben außerhalb der Sperren. `tests/meeting-area-concurrency-db.test.ts` prüft dies mit konkurrierenden echten Speichervorgängen.

`next.config.mjs` setzt nach der allgemeinen Headerregel ausdrücklich `Referrer-Policy: no-referrer` für `/api/meetings/*`, `/api/meeting-areas/*` und `/api/meeting-document/*`. Sonst überschreibt Next.js die gleichlautenden Route-Handler-Header. Der Browser-Exporttest prüft die tatsächlich ausgelieferten Header für erlaubte und abgelehnte Zugriffe.

## Financial agenda motion templates

`meeting_areas.finance_motion_template` (migration `0092_meeting_finance_motion.sql`) stores an optional motion template next to the finance board/status configuration. The settings editor offers visible card fields as insertion buttons and shows a sample-data preview. `finance-motion.ts` defines the explicit placeholder allowlist (`{{requested_amount}}`, `{{title}}`, etc.); unknown or hidden field placeholders are rejected when saving. Amounts use the shared Euro formatter, dates use German day/month/year presentation, and account/budget title fields support multiple budget positions.

Planning copies the template into the new finance child TOP's `motion` in the existing atomic transaction; later changes to area settings affect future planning only. The stored motion retains placeholders, never resolved card data. `projectFinanceTopics` resolves them for each viewer and export using current board access and visible fields; inaccessible values become `Nicht freigegeben`, missing values `—`. This also applies after card deletion or board access revocation. Resolved motions appear in the agenda and TOP details; TOP editing retains the editable placeholder source. Ordinary manually entered text is unchanged. PDF/Word therefore include the resolved proposal and the existing bold voting line.

Area settings opt into `MeetingActionForm.preserveValues` to prevent React's automatic successful-action reset from clearing native input/checkbox state. Finance board drafts use controlled checkboxes, target selection and template text; changing boards retains each board's draft. Saving no longer remounts the finance panel, Word style selects or default-topic editor. The default-topic editor synchronizes changed saved content without remounting; Word style controls reset only when the uploaded file changes; the upload confirmation remains mounted. Upload/create forms keep their existing reset behavior.

Public routing checks the explicitly required card fields before assigning or enabling a location/feedback area. It never silently enables fields. Locations require applicant, submitter_email, finance_request and student_card; optional annex_a/annex_b remain configurable. Feedback requires notes, not email or applicant. Inventory tracking boards require applicant, submitter_email and notes; tracking cards copy the existing borrower contact to the private card email field. Inventory date/quantity/ID requirements stay in the inventory request model. Any linked route (also disabled) locks its required fields until detached. Routing and field updates serialize on the board row; activation rechecks the same target and mandatory fields. Admin editors name missing fields and link to board settings; field settings show locked controls and explain the association. Existing inconsistent boards show a named warning and can be repaired by saving the required fields. No schema migration is needed.

Die bisherigen ausführlichen Downloads heißen „Protokollvorlage als PDF“ (`/api/meetings/[id]/pdf`) und „Protokollvorlage als Word“ (`/api/meetings/[id]/word`), mit entsprechend benannten Download-Dateien. Zusätzlich liefert „Tagesordnung als PDF“ über `/api/meetings/[id]/agenda-pdf` nur die Überschrift „Tagesordnungspunkte“ und eine Liste der nummerierten TOP-Titel einschließlich eingerückter Unter-TOPs in der bestehenden Tagesordnungsreihenfolge. Keine Sitzungsmetadaten, TOP-Details, Status, Zeiten oder Finanzangaben werden ergänzt. Auch dieser Export enthält vertrauliche TOP-Titel, verlangt Verwaltungsrecht und eine aktive Session und setzt private/no-store, no-referrer und nosniff; Bearer-API und MCP bleiben unverändert. `agenda-pdf.ts` rendert ausschließlich Nummer, Titel und Hierarchie und unterstützt Zeilen- und Seitenumbrüche.

## Antragsboards: Haushaltstitel für Beschlüsse einplanen

Migration `0093_application_board_budget_plans.sql` ergänzt `boards.is_application_board`
(Standard aus) und `card_budget_plans` mit einer geordneten Liste aus Centbetrag und
Haushaltstitel sowie einer eigenen Revision. Seit Migration 0101 erstellt ausschließlich
die Administration Antragsboards direkt unter Admin → Antragsboards; der Boardtyp
ist anschließend unveränderlich. Auf jeder Karte dieses Boards öffnet
„Haushaltstitel einplanen“ einen Editor mit Betrag und Haushaltstitel pro Zeile,
„Weiteren Titel hinzufügen“, bestätigtem Entfernen und ausdrücklichem gemeinsamen
Speichern. Wie bei bisherigen Haushaltspositionen sind bis zu 100 Zeilen möglich.
Null Euro ist zulässig; unvollständige Zeilen werden nicht stillschweigend verworfen.
Lesende sehen gespeicherte Einplanungen ohne Schreibaktionen. Schreiben erfordert
live Board-Schreibrecht und ein aktives Antragsboard; veraltete Revisionen werden
abgewiesen, der lokale Entwurf bleibt erhalten. Leihboards unterstützen diese Option nicht.

Diese **Beschlussplanung ist unabhängig von der Finanzbuchhaltung**: Sie verändert
weder beantragte/genehmigte/tatsächliche Kartenbeträge noch Kontozuordnungen oder
`card_budget_positions`. Die Migration löscht oder konvertiert keine Bestandswerte.
Der bisherige Web-Einstieg „Weiteren Haushaltstitel hinzufügen“ entfällt vollständig,
auch in vorhandenen Positionslisten. Bereits gespeicherte Finanzpositionen bleiben
sichtbar und mit dem bisherigen revisionssicheren Budget-Writer bearbeitbar.
Einzelwerte und bestehende REST-/MCP-Verträge bleiben erhalten.

Unter Sitzungsbereichseinstellungen → Finanzanträge bietet die Beschlussvorlage bei
aktivem Antragsboard drei zusätzliche Einfügevariablen an:
`{{planned_budget}}` (alle Betrag/Titel-Paare in Reihenfolge, z. B.
„100,00 € aus Titel 1200 und 250,50 € aus Titel 1300“),
`{{planned_budget_total}}` (Gesamtsumme) und `{{planned_budget_titles}}` (Titelliste).
Wiederholte Titel bleiben als getrennte Paare erhalten. Die Boardoption gibt diese
eigenständigen Planungsdaten frei; die Sichtbarkeit vorhandener Finanzfelder wird
dadurch nicht verändert. Wie bisher bleiben im TOP nur Platzhalter gespeichert;
Anzeige und PDF-/Wordexport lösen aktuelle Werte nach erneuter Board-Zugriffsprüfung
auf. Fehlender Zugriff oder deaktivierte Option liefert „Nicht freigegeben“, eine
leere Einplanung „—“. Öffentliche APIs/Statusseiten und Bearer-/MCP-Schnittstellen
erhalten keine neuen Planungsdaten oder Schreibmöglichkeiten.

Prüfungen: `tests/application-board-migration.test.ts` benötigt eine leere isolierte
Datenbank über `TEST_APPLICATION_BOARD_MIGRATION_DATABASE_URL` und vergleicht
vollständige Bestandszeilen vor/nach dem Update. `tests/card-budget-plan-db.test.ts`
prüft Rechte, konkurrierende Revisionen, Deaktivieren/Reaktivieren, unveränderte
Kartenwerte und berechtigungsgefilterte Beschlüsse. `tests/card-budget-plan.test.ts`
prüft Eingaben und Textvariablen. `tests/browser/workflows.cjs` prüft den neuen Editor
und die Bearbeitung bestehender Positionen auf Desktop und Mobilgeräten.

## Dauerhafte Kartensperren und Zahlungsabschluss

Migration `0094_irreversible_card_locks.sql` ergänzt mehrere `is_lock_column`-Spalten
je Antragsboard, `boards.completed_status_id` sowie `cards.locked_at`, `locked_by`
und `public_status_id`. Die neue Einstellung „Sperrspalten und Zahlungsabschluss“
ist nur für aktivierte Antragsboards verfügbar. Der Zahlungsabschluss ist von der
bisherigen automatischen Done-Archivierung unabhängig.

Ein interner Wechsel in eine Sperrspalte bleibt zunächst ein ausstehender Wechsel:
Kanban, Liste, Tabelle, Kalender und Kartendetail kennzeichnen die fehlende
Bestätigung rot. Öffentlich bleibt der bisher bestätigte Status sichtbar. Auf der
Kartendetailseite können Schreibberechtigte über einen In-App-Bestätigungsdialog
endgültig sperren. Erst diese Transaktion veröffentlicht den aktuellen Status.
Neue Karten direkt in einer Sperrspalte haben bis zur Bestätigung keinen
bestätigten öffentlichen Status. Alte Karten werden beim Update nicht gesperrt;
ihr bisheriger Status bleibt unverändert öffentlich.

Die Sperre ist nicht aufhebbar, auch nicht durch Eigentümer/Admins oder einen
Spaltenwechsel. Datenbanktrigger schützen Kartenfelder, Haushaltspositionen,
Einplanungen, Zuweisungen, Kommentare, bestehende Dateien und Ordner einschließlich
Löschung. Spaltenwechsel samt Reihenfolge und technischem Änderungszeitpunkt bleiben
möglich. Bereits gesperrte Karten veröffentlichen weitere Spaltenwechsel unmittelbar.
Automatische Feld-/Zuweisungstrigger und Done-Archivierung verändern eingefrorene
Karten nicht. Migration `0104_frozen_card_archiving.sql` erlaubt ausschließlich die
technischen Nextcloud-Archivmetadaten (Archivlink und Retry-Zustand) zusätzlich zu
den bestehenden Spaltenwechseln. Ein gesetzter Archivlink einer gesperrten Karte
kann weder ersetzt noch entfernt werden. Ein Datenbanktrigger speichert den Auftrag
mit dem Status-/Sperr-Commit; `lockApplicationCard` beschleunigt die Übertragung nach dem Commit, gemeinsam für Oberfläche, REST und MCP. Der Archiver
prüft bestätigten öffentlichen Status und eine ausstehende Sperre erneut; auch
Retries können vor der Bestätigung keine Dateien übertragen. Fehler bleiben nach
der Sperre wiederholbar, Inhalte und Sperre bleiben unverändert. Neue Dateien dürfen
ausschließlich als Quittung hinzukommen. Der eigene Quittungsbereich verwendet intern dasselbe fortlaufende
`<Antragsnummer>_Q<n>.pdf`-Namensschema wie öffentlich. Bestehende öffentlich als
Quittung markierte Anhänge erscheinen dort ohne Änderung ihrer Bytes. Gesperrte
öffentliche Anträge erlauben keine allgemeinen Nachträge; Quittungen bleiben nach
den Archivierungsregeln möglich. Ohne Receipt-Zielspalte bestätigt die öffentliche
Quittungseinreichung den Upload ohne Statuswechsel. Dasselbe gilt für gesperrte Karten
außerhalb einer Quittungs-Quellspalte (z. B. „Abgelehnt“, „Verfallen“, „Zahlungen
abgeschlossen“): Die Quittung wird angenommen, die Karte bleibt in ihrer Spalte. Nur aus
einer aktuell gewählten Quellspalte wandert sie in die Zielspalte.

## Kassenbuch

Migration `0095_cashbooks.sql` ergänzt eigenständige Kassenbücher, Nutzer-/Gruppen-
Freigaben, Vorgänge und einen unveränderlichen Aktivitätsverlauf. Nur aktive Admins
können ein Kassenbuch erstellen. Der Navigationspunkt erscheint nur bei eigener
Zuweisung, Lese-/Schreibfreigabe oder Bürozuweisung; die Erstellung ist zusätzlich
vom Adminbereich aus erreichbar. Schreibende Gruppenfreigaben gewinnen gegenüber
lesenden direkten Freigaben. Eigentümer verwalten Einstellungen und Freigaben.
Bürozugriff allein erlaubt ausschließlich das Lesen bereits gebuchter Vorgänge
und die organisatorische Erledigt-Markierung. Keine externe API-/MCP-Erweiterung.

Einstellungen enthalten je eine schreibberechtigte Person für Sprecher/in und
Finanzreferent/in, optional genau eine Bürokraft, mehrere zugängliche Antragsboards,
eine eigene atomare Geschäftsbedarfsnummerierung nach dem bestehenden
Antragsnummernformat sowie eine PDF-Vorlage mit Feldzuordnung. Geschäftsbedarfsnummern
werden erst beim Speichern verbindlich reserviert; die vorherige Anzeige ist eine
Vorschau. PDF-Felder für Betrag, Kontoinhaber, IBAN, Bank, Verwendungszweck und beide
rollenabhängigen Ort-/Datumsfelder werden zugeordnet. Die Verwendungszweckvorlage
kombiniert Freitext mit ausdrücklich erlaubten Variablen und einer Live-Vorschau;
leere optionale Zwecke hinterlassen keine zusätzlichen Leerzeichen.

Vorgänge erfassen ausschließlich Auszahlungen. Eine Buchung bezieht sich auf einen
bereits gesperrten Antrag mit ausgewählten vorhandenen Quittungen oder auf
Geschäftsbedarf mit eigenen fortlaufend benannten Quittungsuploads. Daten umfassen
Betrag in Cent, Haushaltstitel, Kontoinhaber, geprüfte IBAN, Bank, optionalen
Verwendungszweck. Ort/Datum werden erst unmittelbar vor der jeweiligen Unterschrift erfasst; alte Buchungsdaten bleiben unverändert gespeichert. Pflichtangaben werden serverseitig geprüft.
Bei hinterlegter eigener Rolle entfällt die Rollenfrage; andernfalls muss sie
gewählt werden. Quellenrechte werden bei Auswahl und Speicherung erneut geprüft.
Die Quittungsauswahl zeigt jede Datei mit fest ausgerichteter Checkbox und separatem
„Ansehen“-Button. Die geschützte, schreibgeschützte In-App-PDF-Vorschau lässt sich
vor der Auswahl öffnen; das Ansehen verändert die Auswahl nicht.

Beim Speichern eines antragsbezogenen Entwurfs werden das Antrags-PDF, vorhandene freigegebene Anlagen A/B und die
ausgewählten Quittungen in den eigenen Kassenbuchbereich kopiert. Die
Formularerstellung ergänzt ein ausgefülltes, geglättetes PDF. Frühere Formulare und Unterschriften bleiben als frühere Stände
erhalten. Änderungen oder Regenerierung entwerten die bisherigen Unterschrifts-
Freigaben. Der In-App-PDF-Viewer erlaubt nur Ansicht und Signatur; Freitext-/Feld-
Änderungen werden zusätzlich serverseitig abgewiesen. Die zweite Signatur hängt eine
inkrementelle PDF-Revision an, ohne die Bytes der ersten Signatur umzuschreiben.
Die zweite Person muss vorher ihren eigenen Ort und ihr Datum eingeben. Eine
separate Vorbereitung ergänzt ausschließlich dieses rollenabhängige PDF-Feld an
den bei Formularerstellung gespeicherten Positionen, ebenfalls inkrementell.
Diese vorbereitete Version ist vor der zweiten Unterschrift sichtbar. Die Angaben
werden als Signaturmetadaten an den PDF-Ständen und im Aktivitätsverlauf gespeichert;
die eingefrorenen Buchungsdaten und die erste Unterschrift bleiben unverändert.
Erneutes Vorbereiten vor der Unterschrift verwendet immer die erste signierte Datei,
sodass frühere Ort-/Datumsangaben nicht übereinander gedruckt werden. Nach der zweiten
Unterschrift können diese Angaben nicht mehr bearbeitet werden. Beide digitalen
Signaturen bleiben kryptografisch prüfbar. Dateien tragen SHA-256-Prüfsummen und
werden bei geschütztem Download sowie ZIP-Download überprüft.

`draft` → `submitted` erfordert die erste Unterschrift und eine andere aktuell
schreibberechtigte Person. Eine gültige hinterlegte zweite Rolle wird vorausgewählt.
Mit „Anderer Person zuweisen“ kann beim Vorlegen auch eine andere aktuell
schreibberechtigte Person gewählt werden. Die ausdrückliche Auswahl hat Vorrang;
Selbstzuweisungen, lesende oder entzogene Freigaben werden serverseitig abgewiesen. Vorgelegte Inhalte sind eingefroren; nur die
zugewiesene zweite Person kann unterschreiben, nach beiden Unterschriften
verbindlich anweisen oder mit Pflichtkommentar zurückgeben. Rückgabe öffnet den
Entwurf für die ursprüngliche Person und entwertet beide Signaturfreigaben.
Jede Änderung und Übergabe schreibt in derselben Transaktion ein Ereignis mit
Person, Zeitpunkt und Vorher-/Nachher-Werten. Revisionen verhindern verlorene
Paralleländerungen; Dateioperationen liegen außerhalb der Datenbanksperren.

`posted`-Vorgänge erscheinen in der Tabelle und bleiben durch Datenbanktrigger
unveränderlich. Ein Buchungstag kann genau einmal ergänzt werden. Der unabhängige
Bürostatus kann beliebig zwischen offen/erledigt wechseln, ohne Buchungswerte zu
ändern. Schreib-/Leseberechtigte sehen die Unterschriftsbereiche sowie offene und erledigte erteilte
Anweisungen; die reine Bürokraft sieht offene und erledigte Anweisungen. Diese Bereiche
erscheinen als kompakte Kacheln mit Anzahl; ein Klick öffnet die Einträge in einem
In-App-Dialog wie „Entwürfe“.
Korrekturbuchungen erscheinen in keiner Büro-Aufgabenliste, auch nicht unter
„Anweisung erteilt“ für die übrigen Berechtigten. Sie erhalten keine Büroaufgabe;
das Abhaken einer Korrektur wird auch serverseitig abgewiesen. Die Tabelle
hat feste fachliche Spalten mit lokaler, nutzerbezogener Sichtbarkeit, Reihenfolge
und Sortierung. Korrekturen entstehen nach Warnung, Pflichtbegründung, Vorher-/Nachher-
Prüfung und Eingabe von `BESTÄTIGEN` direkt als neue gebuchte Datensätze; keine erneute
Unterschriftsrunde. `corrects_id` verkettet jeden Folgestand eindeutig. Originale,
frühere Korrekturen und deren Unterlagen bleiben erhalten. Die Summierung verwendet
nur den jeweils jüngsten Stand einer Kette, während die Tabelle alle Stände zeigt.

Finanzübersichten können ein Kassenbuch und je Quell-Antragsboard ein Konto zuordnen.
Der Eigentümer benötigt weiterhin Kassenbuch-Lesezugriff. Tatsächliche Ausgaben
verwenden die effektiven Buchungen des Kassenbuchs einschließlich Geschäftsbedarf.
Die Live-Ansicht beginnt mit allen effektiven Buchungen des Kassenbuchs (ohne
Kontofilter, da ein Kassenbuch genau ein Konto abbildet). Für noch nicht abgeschlossene
Anträge der Quell-Boards zählt je eingeplantem Titel der höhere Wert aus Einplanung und
bisherigen Buchungen: Fehlende Beträge werden bis zur Einplanung ergänzt, Überzahlungen
bleiben sichtbar. Nach Zahlungsabschluss gelten nur die Buchungen. Anträge in der
Verfallen-Spalte verlieren ihre Einplanung, ihre Buchungen zählen in Live und
Tatsächlich weiter. Frühere Einzel-/Positionswerte bleiben als Rückfall erhalten,
wenn keine neue Einplanung vorhanden ist. Die Antragsübersicht und Exporte zeigen
je Titel gezahlte und maximal noch offene Beträge (Einplanung minus Buchungen;
negative Werte weisen auf eine Überschreitung hin). Ohne Kassenbuchverknüpfung
bleibt die bisherige Ausgabenberechnung erhalten. Die Kartenansicht zeigt
zugehörige gebuchte Vorgänge auch für Board-Lesende; das Öffnen des Kassenbuch-
Vorgangs und seiner Dateien erfordert weiterhin eigene Kassenbuchrechte.

Prüfungen: `tests/cashbook-validation.test.ts`, `tests/cashbook-signatures.test.ts`
(kryptografische Prüfung beider CMS-Signaturen mit synthetischen Zertifikaten),
`tests/cashbook-db.test.ts`, der erweiterte Bestandsschutztest
`tests/application-board-migration.test.ts` sowie
`tests/browser/cashbook-production.cjs` mit separatem Build, isolierter Datenbank,
synthetischem SSO und temporären Dateien. App-Live-Updates übertragen keine
Kassenbuchdaten, IDs oder Kontoinformationen und schützen offene Eingabeentwürfe.

## Bearbeitungshilfen an Kassenbuchvorgängen (Migration 0136)

Unter den Unterlagen eines Vorgangs gibt es den getrennten Bereich **Bearbeitungshilfen** („Keine offiziellen Unterlagen“) für frei hochgeladene Arbeitsdateien, z. B. eine Berechnung als Excel, damit zweite Unterschrift und Bürokraft den Vorgang nachvollziehen können. `cashbook_working_files` (`lib/cashbook/working-files.ts`) liegt bewusst außerhalb von `cashbook_entries.files`: keine Rechtsgültigkeit, keine neue Vorgangsrevision, keine Prüfsummenprüfung der Unterlagen, nicht im ZIP, in Reports, im Buchungsbeleg oder in der Nextcloud-Archivierung. Erlaubt sind Tabellen, Textdokumente, PDF und Bilder (`.xlsx .xls .ods .csv .pdf .docx .doc .odt .txt .png .jpg`), bis 25 MB und höchstens 20 je Vorgang; die MIME folgt der Endung, ausgeliefert wird immer als Download (`/api/cashbook/[id]/working-file/[fileId]`, `nosniff`, `no-store`). Hochladen dürfen Schreibberechtigte in jedem Vorgangsstand, auch nach der Buchung, sowie die Bürokraft bei gebuchten Vorgängen; Lesende sehen und laden herunter. Löschen (Eingabe `LÖSCHEN`, sofort endgültig) dürfen Schreibberechtigte und die hochladende Person. Hochladen und Löschen stehen im Aktivitätsverlauf. Gesperrte Kassenbücher weisen Änderungen per Trigger ab; die endgültige Löschung des Kassenbuchs entfernt auch diese Dateien.

Statt einer Datei kann eine Bearbeitungshilfe auch ein **Link** sein (Migration `0137_cashbook_working_links`), z. B. der interne Dateilink einer Nextcloud: `url` statt `path/mime/size/sha256` (DB-Check: genau eines von beiden), `filename` ist die Bezeichnung (optional, sonst aus Dateiname im Pfad bzw. Host abgeleitet). Erlaubt sind nur `http(s)`-Links ohne Zugangsdaten, höchstens 2.000 Zeichen (`parseWorkingLink`). Links öffnen sich in einem neuen Tab (`noopener noreferrer`); Orlina ruft das Ziel nie selbst ab, die Sichtbarkeit regelt das Ziel (z. B. die Nextcloud-Freigabe). Rechte, Höchstzahl (20 zusammen mit Dateien), Verlauf (`working_link_added`/`working_link_removed` mit Bezeichnung und Link) und Ausschluss aus allen offiziellen Ausgaben wie bei Dateien; Entfernen löscht nur den Eintrag. Keine REST-/MCP-Funktion. Prüfung: `tests/cashbook-working-files-db.test.ts`.

## Eindeutige Kassenbuch-Buchungsnummern

Migration `0096_cashbook_booking_numbers.sql` ergänzt eine unabhängige
Buchungsnummer je verbindlich gebuchtem Vorgang. Kassenbucheinstellungen →
Buchungsnummer enthält Präfix (auch Umlaute), Mindeststellenzahl (1–12), optional ein vierstelliges Jahr und ein Standortkürzel, mit
Live-Vorschau, z. B. `B-0001-2026-KÖT`. Alle Bestandteile werden durch Minuszeichen getrennt (Migration `0115_cashbook_booking_number_separators`). Bereits vergebene Nummern bleiben unverändert. Der Zähler läuft auch beim Jahreswechsel fort. Die Antrags- und Geschäftsbedarfsnummern bleiben
davon unabhängig. Die Vergabe erfolgt atomar beim Übergang zu `posted` bzw. beim
Anlegen einer direkten Korrekturbuchung. Entwürfe reservieren keine Buchungsnummer.
Der eigene Kassenbuchzähler wird nie durch Einstellungsänderungen zurückgesetzt;
bei Überschreiten der Stellenzahl wächst die Nummer, ohne Ziffern abzuschneiden.
Ein Unique-Index sichert die Eindeutigkeit innerhalb des Kassenbuchs. Einmal
vergebene Nummern bleiben unveränderlich, auch wenn Kürzel oder Stellenzahl später
geändert werden. Jede Korrektur erhält eine eigene Nummer und behält ihre
Verknüpfung zum Original.

Die Buchungsnummer erscheint als sortierbare Tabellenspalte sowie in Vorgangsdetails,
gebuchten Warteschlangeneinträgen und Buchungsreferenzen an Karten. Bereits vorhandene
gebuchte Einträge werden beim Update in der Reihenfolge Anweisungszeitpunkt/ID
nachnummeriert (`B-0001`, `B-0002`, …); bestehende Buchungsdaten, Zeitpunkte und
Unterlagen werden dabei nicht verändert. Der Zähler setzt hinter diesen Nummern
fort. Die Migration läuft vollständig transaktional. Nach der Ergänzung schützen
die normalen Unveränderlichkeitstrigger auch die vergebenen Nummern.

`tests/cashbook-number-migration.test.ts` prüft Bestandsschutz, Nachnummerierung,
Kürzelwechsel und parallele Vergaben mit einer leeren isolierten Datenbank über
`TEST_CASHBOOK_NUMBER_MIGRATION_URL`. Ergänzte Validierungs-, Datenbank- und
Browserprüfungen decken `KÖT` mit vier Stellen, eigene Korrekturbuchungsnummern und
die Anzeige in der Buchungsübersicht ab.


## Eigenständige Kassenbuch-Dateiablage

`lib/cashbook/source-files.ts` archiviert beim Speichern eines antragsbezogenen
Entwurfs die Datei aus dem sichtbaren Feld `finance_request` und ausschließlich die
ausgewählten sichtbaren Quittungen sowie vorhandene sichtbare Anlagen A/B. Fehlt ein freigegebenes Antrags-PDF, wird der
Speichervorgang mit einer verständlichen Meldung abgewiesen. Studierendenausweise werden nicht ins Kassenbuch übernommen. Ergebnisprotokolle werden als gesonderte, versionierte Kopien ergänzt (siehe unten).

Alle folgenden Pfade sind relativ zu `UPLOAD_DIR` (lokaler Docker-Stack:
`/app/uploads`, Volume `orlina-local-test_orlina-uploads`):

- Antrags-PDF: `cashbooks/<Kassenbuch-ID>/applications/<Karten-ID>/<Anhang-ID>/<SHA256>.pdf`
- Ausgewählte Quittung: `cashbooks/<Kassenbuch-ID>/receipts/<Karten-ID>/<Anhang-ID>/<SHA256>.pdf`
- Aktuelles Anweisungsformular und direkt hochgeladene
  Geschäftsbedarfsquittungen: `cashbooks/<Kassenbuch-ID>/<Vorgangs-ID>/<UUID>-<Dateiname>`
- Anweisungsformularvorlage: `cashbooks/<Kassenbuch-ID>/templates/<UUID>-Anweisungsvorlage.pdf`

Die Antragsboard-Originale verbleiben unverändert in ihrer bisherigen Ablage unter
`cards/`. Archivdateien bestehen aus neu geschriebenen Bytes mit eigenem Inode;
es gibt keine symbolischen oder harten Verknüpfungen zu den Board-Originalen.
Ein temporärer, vollständig geschriebener und synchronisierter Kassenbuch-Inode
wird atomar unter dem endgültigen Namen veröffentlicht; die temporäre Bezeichnung
wird danach entfernt. Vorhandene Ziele werden niemals überschrieben. Parallele
Erstkopien verifizieren dieselbe SHA-256-Datei und erzeugen keine doppelten Ziele.

Buchungen desselben Kassenbuchs dürfen dieselbe bereits archivierte Anhang-ID
wiederverwenden. Dabei wird die archivierte Prüfsumme geprüft; die Board-Datei
muss nicht erneut gelesen werden. Andere Kassenbücher erhalten eigene physische
Kopien. Kopien werden dem Vorgang sofort zugeordnet und über dessen geschützte
Dateiansicht und ZIP bereitgestellt. Der ZIP-Download heißt `<Buchungsnummer>.zip`;
vor Vergabe der Buchungsnummer bleibt `Vorgang-<ID>.zip` der Ersatzname.
Umlaute in der Buchungsnummer bleiben im Downloadnamen erhalten. Formular-Regenerierung verwendet diese
Kassenbuchkopien, statt die Originaldateien erneut zu kopieren. Vor Vorlage und
Anweisung werden alle aktuellen Unterlagen geprüft. Frühere Quellunterlagen bleiben
bei geänderter Auswahl als früherer Stand erhalten. Das Anweisungsformular wird
bei Generierung, Vorbereitung und Unterschrift dagegen ersetzt: Es bleibt genau
ein aktuelles Formular am Vorgang, mit unverändertem Anzeigenamen
`<Antrags-/Geschäftsbedarfsnummer>_Anweisung.pdf`. Neue Bytes werden zuerst unter
einem neuen UUID-Pfad geschrieben und revisionsgeprüft zugeordnet; erst nach
dem Commit werden ersetzte Formulardateien ohne weitere Vorgangsreferenz
entfernt. Änderungen am Entwurf, Quittungen oder eine Rückgabe verwerfen das
ungültige Formular ebenso. Aktivitäten mit Zeitpunkten, Akteuren und Prüfsummen
bleiben erhalten. Bereits gebuchte Altbestände werden nicht umgeschrieben. Gemeinsame Archivdateien werden
bei einem fehlgeschlagenen Speicherversuch nicht gelöscht, da parallele Vorgänge
sie bereits verwenden könnten. Sämtliche Dateioperationen erfolgen außerhalb von
Datenbanksperren.

Der erweiterte `tests/cashbook-db.test.ts` prüft sofortiges Anhängen, identische
Bytes bei unterschiedlichen Original-/Archiv-Inodes, parallele Erstkopien,
Wiederverwendung im selben Kassenbuch, getrennte Ablagen verschiedener Kassenbücher,
Prüfsummenfehler und erfolgreiche Buchungen nach physischem Entfernen der
synthetischen Board-Originale. Echte Antragsdateien werden in Tests nicht verändert.

### Application API / MCP freeze enforcement

The internal API/MCP expose irreversible application-card locking (explicit confirm
and expected lock-column ID), revisioned budget planning, and receipt uploads via
`kind=other, uploadPurpose=receipt`. Lock metadata is read-only. Frozen content,
comments, assignments, accounting rows, existing files and card deletion are rejected.
Explicit assignment replacements commit atomically with card changes. Database
triggers remain the final race protection. A card created in a lock column keeps a
null public status through subsequent edits until explicitly locked.

Cashbooks have no Bearer API or MCP tools, including read operations. Only
session-bound UI actions and file/ZIP delivery with live cashbook authorization
exist. Do not register cashbook services with internal/public API or MCP discovery.

Administrators can create cashbooks from the dedicated **Kassenbücher** tab at
`/admin/kassenbuecher`; the admin overview tile points to the same page. This page
requires the admin role in its own handler and lists only cashbooks already
accessible to that account. Creation reuses the existing session-bound action.

## Notfallmarkierung offener Anweisungen

Migration `0097_cashbook_emergency_flags.sql` ergänzt ausschließlich optionale
Markierungsmetadaten. Bestehende Buchungen, Unterlagen und Signaturen bleiben
unverändert; vorhandene Datensätze erhalten keine Markierung. Schreibberechtigte
können eine bereits erteilte Originalanweisung nur vor ihrer Büro-Erledigung und
nach exakter Eingabe von `MARKIEREN` einmal als falsch kennzeichnen. Ein Hinweis
an die Bürokraft ist optional. Korrekturbuchungen und Entwürfe sind ausgeschlossen.

Die Warnung erscheint rot und mit „Rücksprache erforderlich“ in Aufgabenlisten,
Buchungsübersicht und Vorgangsdetails. Zeit, Person und Hinweis werden gemeinsam
mit einem unveränderlichen Aktivitätsereignis gespeichert. Buchungswerte, Summen
und Dateien werden nicht geändert oder storniert. Nach Rücksprache kann die
Bürokraft ihren normalen Ablauf fortsetzen. Migration
`0098_cashbook_flag_resolution.sql` ergänzt eine einmalige Klärung mit Zeitpunkt
und Person: Schreibberechtigte sowie die aktuell zugewiesene Bürokraft können über
„Rücksprache geklärt“ und einen In-App-Bestätigungsdialog den roten Hinweis in
Aufgabenlisten, Tabelle und Vorgangsdetails ausblenden. Die ursprüngliche
Markierung und die Klärung bleiben unveränderlich im Aktivitätsverlauf erhalten.
Lesende Freigaben allein erlauben keine Klärung; die Bürozuweisung erlaubt sie auch
bei zusätzlicher Lesefreigabe. Buchungsdaten und Büro-Erledigung bleiben unverändert. Datenbanktrigger verhindern das Entfernen/Ändern einer bestehenden
Markierung und das erstmalige Markieren bereits erledigter Anweisungen. Markierung
und Büro-Erledigung prüfen dieselbe Revision unter derselben Zeilensperre.
Die Funktion ist ausschließlich sessiongebundene Oberfläche, keine API-/MCP-Funktion.

The cashbook header contains an **Entwürfe** button with the live count beside
**Buchung anlegen**. It opens the existing drafts in an In-App modal and replaces
the collapsible draft queue. Read access remains sufficient to view drafts;
office-only accounts do not receive the button or any draft data.

The cashbook ledger uses plain text headers without sort icons, subtle row dividers,
right-aligned tabular amounts, compact German date display, and grouped IBAN text.
These are display-only formats. The current sorting is stated in text above the
table; clicking a header still toggles sorting. **Ansicht einstellen** opens the
In-App modal with separate sorting controls and a sortable column list with six-dot drag handles for
visibility/order, plus show-all and reset actions. Existing per-user/per-book
local view preferences are retained and validated when loaded. Column ordering
uses the existing dnd-kit pointer/keyboard sensors, not numeric position inputs. Emergency warning
rows remain visibly red and labeled. No booking data or API contract changes.

Receipt selection displays **available** and **selected** counts separately; zero
selected receipts does not mean zero files were found. No selected application
and an application without selectable receipts have distinct explanations. The
candidate list uses the same board-field visibility boundary as source archiving
and lists only explicitly categorized PDF receipts, without inferring from names.

Cashbook ledger rows open the corresponding entry across the full row, including
cell padding. Values have no individual link hover/underline styling. One plain
anchor in the first visible cell retains native keyboard/link navigation; keyboard
focus outlines the row. Selecting text for copying does not navigate.

Kassenbuch-Verlaufstabellen unterscheiden tatsächliche Änderungen (Vorher/Nachher)
von neu erfassten Angaben (Angabe/Wert). Fehlende Felder in einem gespeicherten
Änderungsausschnitt bedeuten unverändert und werden niemals als Löschung angezeigt;
das gilt auch rückwirkend für bestehende Ereignisse, ohne den Verlauf umzuschreiben.
Leere Zeichenfolgen, null und leere Listen erzeugen keine scheinbaren Änderungen.
Echte Leerungen werden als „Nicht angegeben“ angezeigt; fehlt ein früherer Wert im
Protokoll tatsächlich, wird er nicht als leer behauptet. Der Bürostatus heißt
„Noch zu erledigen“ bzw. „Erledigt“; Datumswerte erscheinen im deutschen Format.

## Konten je Einplanung und Korrekturen gesperrter Anträge

Migration `0099_accounted_budget_plan_corrections.sql` ergänzt je Planungszeile
`accountId`, ohne Beträge, Titel, Reihenfolge oder Revision zu ändern. Altwerte
bekommen ihr bisheriges Kartenkonto, ersatzweise das damalige Standardkonto;
fehlende Konten bleiben als unbekannt erhalten und müssen vor neuen Änderungen
explizit ausgewählt werden. Alle bestehenden Boards erhalten unveränderlich
`legacy_finance_fields=true`; neue Boards haben den Wert false und bieten die
optional sichtbaren Kartenfelder Konto, Haushaltstitel, genehmigter Betrag, tatsächliche
Ausgaben, Anweisungsdatum und Überweisungsdatum nicht mehr an.
Standardkonten bleiben unabhängig davon in den Boardeinstellungen verfügbar.

Der Planungseditor zeigt Betrag, Konto und Haushaltstitel. Neue Zeilen verwenden
das Standardkonto. Jede Kontoänderung verlangt einen In-App-Bestätigungsdialog;
der gemeinsame Writer validiert vorhandene Konten und die Bestätigung erneut.
Bei gesperrten Karten erfordert die Planung einen Korrektureintrag: Info-Dialog,
zweispaltiger alter/neuer Stand, Begründung, abschließende Änderungsübersicht und
exakte Eingabe BESTÄTIGEN. Alle anderen Kartendetails bleiben gesperrt.
`card_budget_plan_corrections` enthält die vollständigen unveränderlichen Stände
mit Person, Zeit, Revision und Begründung. Ein DB-Trigger erlaubt die Aktualisierung
der gesperrten Einplanung nur mit dem passenden, in derselben Transaktion angelegten
Korrektureintrag. Aktivitätseinträge zeigen die Kontonamen und Vorher/Nachher-Werte.
Konten mit Referenzen aus Plänen oder Korrekturen sind gegen Löschung geschützt.
Interne API und MCP verwenden denselben Writer; die öffentliche API bleibt gleich.

Die Finanz-Antragsübersicht zeigt die Vereinigung zugänglicher konfigurierter
Quellkarten und aller mit Buchungen des verknüpften Kassenbuchs verbundenen Anträge,
auch außerhalb der Quellboards, mit genau einer Zeile pro Antrag. Die Live-Prognose filtert eingeplante
Beträge nach Konto. In der Antragsübersicht werden bei kassenbuchverknüpften Anträgen
alle genehmigten Titel berücksichtigt und je Haushaltstitel um die effektiven Zahlungen
(unter Berücksichtigung von Korrekturketten) vermindert; der maximal offene Betrag
fällt nicht unter null. Fehlende Boardrechte erlauben nur Nummer/Zahlungsdaten
aus dem Kassenbuch, keine zusätzlichen internen Angaben der Quellkarte. Fehlt die
Quellkarte, bleibt der Antrag anhand der archivierten Buchungsnummer zugeordnet.
Nur konfigurierte Quellkarten ersetzen tatsächliche Ausgaben durch ihre Planung
in der Live-Prognose; Buchungen außerhalb dieser Quellen bleiben tatsächlich.

## Einheitlicher Unterschriftsablauf im Kassenbuch

Ort und Datum gehören zur Unterschrift. Sie erscheinen weder im Buchungseditor,
noch in Buchungsdetails oder im Korrekturbuchungseditor. Vor beiden Unterschriften
werden sie separat abgefragt. Der Button Signieren bereitet das jeweilige PDF vor
und öffnet es direkt im vorhandenen In-App-Signaturviewer; es gibt keinen separaten
Übernehmen-Schritt. Erste Vorbereitung erzeugt ein neues Formular mit den eigenen
Angaben (einschließlich Ort-/Datumsvariablen im Verwendungszweck); zweite Vorbereitung
ergänzt ausschließlich das rollenabhängige Ort-/Datumsfeld inkrementell. Die erste
Signatur bleibt dabei kryptografisch gültig. Signaturdaten liegen an den PDF-Ständen
und im Aktivitätsverlauf, ohne die Buchungswerte zu ändern. Ohne vorherige gültige
Vorbereitung lässt der Server keine neue Signatur zu. Bereits gespeicherte
Altbuchungen und Signaturen bleiben unverändert erhalten. Korrekturverweise in der
Kassenbuchtabelle und den verknüpften Detailständen zeigen die Buchungsnummer.

## Kassenbuch- und Finanzexporte

Kassenbuch sowie alle fünf Finanzansichten verwenden denselben In-App-Exportdialog.
Excel enthält stets alle Einträge und Spalten der jeweiligen Ansicht, unabhängig
von ausgeblendeten Spalten oder Tabellenfiltern. Im Kassenbuch sind das sämtliche
verbindlich gebuchten Original- und Korrekturbuchungen, keine Entwürfe oder nur
vorgelegten Anweisungen. Mehrstufiges Sortieren erfolgt vor dem Export in Orlina;
Finanzabschnitte, Summen und zugehörige davon-Positionen bleiben zusammen.

Jeder XLSX-Export erhält ein neues kryptografisch zufälliges 32-stelliges Passwort
für Blatt- und Strukturenschutz (SHA-512, zufälliges Salz, 100.000 Iterationen).
Das Passwort wird verworfen, weder gespeichert noch ausgegeben. Der Verifier wird je
Export einmal berechnet (für Blätter und Struktur gemeinsam) und gibt die
Ereignisschleife regelmäßig frei; Finanz- und Kassenbuchexporte sind auf 20 je
Person und Minute begrenzt (danach `429`). Alle Zellen sind
gesperrt; AutoFilter bleibt nutzbar. Die Datei benötigt kein Öffnungspasswort.
Excel erlaubt das direkte Sortieren gesperrter Datenzellen nicht; deshalb wählt
man die Sortierung vorher in Orlina. Blattschutz verhindert normale Bearbeitung,
ist jedoch kein kryptografischer Manipulationsnachweis der weitergegebenen Datei.

PDF erlaubt Textsuche, bis zu zehn kombinierte typgerechte Filter, drei
Sortierkriterien und eine Spaltenauswahl. Dokumentkopf und Folgeseiten nennen
Erstellzeit, Filter, Sortierung, Datenzeilenzahl und ausgewählte Spalten. Lange
Inhalte werden umgebrochen. Bei gefilterten oder neu sortierten Finanzlisten
entfallen Abschnitts-/Gesamtsummen mit ausdrücklichem Hinweis, damit unveränderte
Summen nicht fälschlich als Summe der Auswahl erscheinen.

Downloads sind rein lesende, sessiongebundene Routen: Finanzansichten unter
`/finanzen/[id]/export`, Kassenbuch unter `/intern/kassenbuch/[id]/export`.
Mindestens eigener Lesezugriff ist erforderlich; die Bürozuweisung allein reicht
nicht für den vollständigen Kassenbuchexport. Finanzexporte verwenden dieselbe
Rechteprojektion wie die Ansicht. Bearer-API und MCP bleiben ohne Export- oder
andere Kassenbuchfunktionen. Exporte ändern keine Buchung und speichern keine
Dateikopie auf dem Server. Antworten sind privat und nicht cachebar.

## Übersichtliche Antragskorrekturen und Historie

Die Korrektur gesperrter Einplanungen verwendet einen breiten In-App-Dialog: links
der unveränderliche Ausgangsstand, rechts neue Positionen mit Betrag, Titel und
Konto. Auf kleinen Bildschirmen stehen die Bereiche untereinander. Begründung und
Prüfschritt bleiben Pflicht; die abschließende Übersicht zeigt ausschließlich
geänderte Angaben vor der Eingabe BESTÄTIGEN. Die Schreib- und Sperrlogik bleibt
unverändert.

Der Karten-Aktivitätsverlauf trennt Ereignis, Person und Zeitpunkt. Einplanungen
zeigen ihre Begründung und einen aufklappbaren Vorher-/Nachher-Vergleich. Auch
bestehende Textprotokolle werden so dargestellt, ohne gespeicherte Ereignisse
umzuschreiben. Die aktuelle Feld-/Datenschutzprojektion wird vor der Darstellung
angewandt; ausgeblendete Details werden nicht in Überschriften verraten.

Migration 0100 entfernt irrtümlich angelegte Konfigurationen der drei alten
Einzelfelder ausschließlich bei Boards mit `legacy_finance_fields=false`. Alte
Boards behalten Konfiguration und Werte. Auch bei neuen Boards bleiben gespeicherte
Kartenwerte, Einplanungen und Korrekturen unverändert erhalten. Erstellung,
Einstellungsformular, Schreibaktion und DB-Trigger schließen die drei Felder
für neue Boards aus. Das Standardkonto und die neue Einplanung bleiben verfügbar.

## PDF-Layout für Finanz- und Kassenbuchexporte

> Seit dem Redesign (DESIGN.md §9) rendert Chromium die erzeugten Seiten aus HTML/CSS mit eingebetteter Plex-Schrift; Seitenformate, Datenumfang, Hinweise und Zugriffsregeln unten gelten unverändert. Teile werden einzeln gerendert, mit pdf-lib zusammengeführt und erhalten eine gestempelte Kopf-/Fußzeile mit „Seite X von Y“ über das Gesamtdokument; angehängte Originale werden nicht gestempelt. Gleichnamige Schrift-Subsets werden beim Zusammensetzen eindeutig benannt. Reports erhalten ab drei Abschnitten ein Inhaltsverzeichnis. Fehlt Chromium, fallen alle Generatoren automatisch auf die bisherigen pdf-lib-Renderer zurück (`PDF_RENDERER=legacy` erzwingt das). Konfiguration: `PDF_CHROMIUM_PATH`, `PDF_CHROMIUM_NO_SANDBOX`, `PDF_CHROMIUM_IDLE_MS`.

Die gemeinsame PDF-Ausgabe verwendet feste Papierformate: bis vier Spalten A4
hochkant, fünf/sechs Spalten A4 quer und ab sieben Spalten A3 quer. Kopfbereich mit
Orlina-Kennung, Titel, Untertitel und Erstellzeit; ein abgesetzter Auswahlbereich
ordnet Filter, Sortierung, Datenumfang und Spalten. Tabellenköpfe und Auswahl
werden auf Folgeseiten wiederholt. Dezente Zeilenhintergründe und Trennlinien,
rechtsbündige Geldbeträge, hervorgehobene Summen und eingerückte Unterpositionen
verbessern die Lesbarkeit. IBANs werden nur für die Darstellung gruppiert.

Normale mehrzeilige Einträge bleiben beim Seitenwechsel zusammen; große
Einzelzeilen haben ausdrücklich markierte Fortsetzungen. Lange Freitexte in
schmalen Spalten erscheinen vollständig als beschrifteter Detailtext direkt
unter dem zugehörigen Eintrag statt als extrem hohe schmale Zelle. Es werden
keine Werte gekürzt oder aus dem Export entfernt. Fußzeilen enthalten Titel und
Seitenzählung. Excel, Datenumfang und Zugriffsregeln bleiben unverändert.

## Boardtypen, feste Anhangsbereiche und alternative Formularmodule

Migration 0101 erhält alle bestehenden Boardtypen und Anhangseinstellungen
(`attachment_fields=null` als Bestandsmodus). Neue normale Boards kann jedes
aktive Konto erstellen; sie haben ausschließlich den allgemeinen Dateibereich.
Neue Antragsboards erstellt nur die Administration unter `/admin/antragsboards`.
Dabei werden Finanzantrag, Anlage A, Anlage B, Studierendenausweis und Quittungen
einmalig ausgewählt, zunächst alle vorausgewählt. `attachment_fields` und Boardtyp
sind danach per DB-Trigger unveränderlich. Konfiguration und Datei-Writer schützen
nicht eingerichtete Typen auch bei direkten API-/MCP-Schreibversuchen. In den
Kartenfeldern ist ausschließlich „Dateien (PDF)“ als Anhang umschaltbar; besondere
Anhangsbereiche bleiben unverändert. Quittungen folgen ihrem eigenen Bereich und
sind unabhängig vom allgemeinen Dateischalter. Neue Boards haben zudem keine
sechs alten Finanz-/Zahlungsfelder; gespeicherte Werte und Altboardfelder bleiben.

`locations.module` trennt die bisherigen Standorte (`locations`) vom neuen
Finanzanträge-Formular (`finance`). Beide Module haben eigene Standortlisten,
Routing und Empfangsbestätigungs-Gestaltung; identische Standortnamen sind zwischen
den Modulen zulässig. Im neuen Modul sind ausschließlich Antragsboards als Ziele
zulässig. Die Standortauswahl bleibt öffentlich vorhanden. Beide Konfigurationen
können unabhängig vorbereitet werden und bleiben bei Modulwechseln erhalten.

Der Singleton `application_form_modules` enthält genau einen aktiven Modulwert
oder null sowie eine Revision. Das Update startet mit dem bisherigen Modul aktiv.
Admin → Standorte und Admin → Finanzanträge-Formular bieten den Modulschalter:
Deaktivieren erfordert DEAKTIVIEREN, Aktivieren BESTÄTIGEN. Aktivierung erfordert
zuvor explizites Deaktivieren des anderen Moduls und mindestens einen aktiven
Standort mit gültigem Ziel. Revisionsprüfung und Zeilensperre verhindern parallele
Doppelaktivierung. Während beide aus sind, werden keine neuen Anträge angenommen.
Bestehende Statuslinks, Anhänge und Nachreichungsabläufe bleiben verfügbar.

Browserformular und öffentliche API verwenden dieselbe aktive Standortauswahl und
Einreichungsprüfung. Neue Modul-Standorte liefern zusätzlich die verfügbaren und
erforderlichen Datei-Slots, damit das Formular nur eingerichtete Typen zeigt.
Finanzantrag/Studierendenausweis sind nur Pflicht, wenn für das neue Antragsboard
ausgewählt; beim bisherigen Modul bleibt der alte Vertrag bestehen. Nicht
eingerichtete Uploads werden abgewiesen. Die Einreichung prüft Modul und Routing
unter Sperren erneut, nachdem Dateien außerhalb der Transaktion vorbereitet wurden.
Ein Wechsel währenddessen legt keine Karte an und räumt ausschließlich neue
Dateikopien auf. Keine neuen öffentlichen oder Bearer-/MCP-Endpunkte.

### Verfügbare Board-Trigger

Die Einstellungsoptionen **Anweisungsdatum setzen** und **Überweisungsdatum setzen** entfallen auf sämtlichen Boards einschließlich zugehöriger Trigger-Zuweisungen. Die automatische Datumssetzung wurde aus allen Statuswegen (Oberfläche, Sitzungen, öffentliche Einreichung, REST/MCP) entfernt. Bereits gespeicherte Datumswerte bleiben erhalten; alte Kartenfelder bleiben nach ihren bisherigen Sichtbarkeits-/Schreibrechten nutzbar.

Der **Nextcloud-Archiv-Trigger** bleibt auf normalen Boards **und Antragsboards** wie bisher verfügbar: Auswahl, Ausführung, Trigger-Zuweisungen, öffentliche Archiv-Uploadsperre und Übernahme aus Board-Vorlagen. Vorhandene Konfigurationen, Dateien und Nextcloud-Links bleiben erhalten. Die Kartensperre und ihre bisherigen Schutzregeln ändern sich nicht.

Nur die **Done-Spalte (automatisches Erledigt-Archiv)** entfällt auf Antragsboards. `lib/board-trigger-policy.ts` behandelt dort alte Done-Konfigurationen und zugehörige Zuweisungen als inaktiv; der Setter lehnt auch direkte Änderungen ab. Sämtliche Statuswege setzen für Antragsboards keinen Done-Zeitpunkt mehr, und der periodische Sweep überspringt sie unabhängig von alten Zeitstempeln. REST/MCP liefern `doneStatusId: null`; Suchfilter und Statistiken behandeln eine alte Done-Spalte als gewöhnliche Spalte. Bereits archivierte Karten bleiben über das Archiv erreichbar und werden nicht automatisch wiederhergestellt. Zahlungsabschluss (`completedStatusId`) bleibt unabhängig davon erhalten. Normale Boards behalten Done und Nextcloud.

REST/MCP behalten ihre Antwortstruktur: alte Datums-Triggerfelder für Eigentümer/Admins sind stets `false`, Archiv-Trigger werden unverändert entsprechend der tatsächlichen Einstellung ausgegeben. Öffentliche Statusabfrage und Uploadvalidierung nutzen dieselbe wirksame Archivregel. Für diese Änderung ist keine zusätzliche Migration oder Datenbereinigung erforderlich.

### Begrenzte Verwaltungsrechte für Inventare

Am Ende der Inventar-Einstellungen vergeben Eigentümer/Admins im Bereich **„Verwaltungsrechte vergeben“** personenbezogene Verwaltungsrechte an aktive Personen mit bereits bestehendem direktem oder Gruppen-Schreibzugriff. `inventory_board_managers` (Migration `0103_inventory_board_managers`) ist unabhängig von normalen Board-Verwaltungsrechten; beim Update wird niemand automatisch ernannt. Die Auswahl, Prüfung und mobile Darstellung verwenden dieselbe gemeinsame Logik wie bei Boards (`lib/board-management.ts`, `ManagementGrantSettings`).

Delegierte Personen sehen und bearbeiten ausschließlich **Email-Settings**, **Freigaben**, **Felder** und **Automatische Inventarnummer**. E-Mail-Regeln betreffen das tatsächlich zugeordnete Leihvorgangsboard und sind nur bei eingerichtetem Aufgabentracking verfügbar; die Zuordnung wird serverseitig geprüft. Ohne aktuellen Schreibzugriff bzw. bei deaktiviertem Konto ruhen die Verwaltungsrechte sofort; bei erneutem Schreibzugriff gelten sie wieder. Eigentümer/Admins können sie jederzeit vollständig entziehen. Eigene Schreibrechte dürfen über Freigaben ebenfalls entzogen werden, wodurch der Verwaltungszugriff endet.

`canManageInventoryBoard`/`requireInventoryBoardManage` bleiben unverändert auf Eigentümer/Admin beschränkt. Umbenennen/Beschreibung, Aufgabentracking/Leihboard, Eigentümerschaft, Löschen sowie Vergabe/Entzug der Verwaltungsrechte sind nicht delegiert. Die vier erlaubten Bereiche prüfen separat `canConfigureInventorySettings`/`requireInventorySettingsAccess`. Die Einstellungslinks im Inventar und verknüpften System-Board berücksichtigen diese Teilrechte; normale Board-Einstellungen auf System-Boards bleiben gesperrt. REST/MCP gewinnen keine neuen Endpunkte, Eigentümerrollen oder Verwaltungsmetadaten. Finanzboards, Kassenbücher und öffentliche Rechte bleiben unverändert.

### Finanzübersichten: Admin-Anlage und Navigation nach Zugriff

Finanzübersichten werden ausschließlich von aktiven Administrationskonten unter **Admin-Panel → Finanzboards** angelegt. Der vorhandene Anlege-Dialog einschließlich optionaler Haushaltsplan-Vorlage steht dort; `createFinanceBoardAction` verlangt serverseitig `requireAdmin`, auch bei direkten Aufrufen oder alten geöffneten Formularen. Die Anlege-Buttons auf Startseite und Finanzliste entfallen. Der alte Pfad `/finanzen/neu` verlangt ebenfalls Adminrechte und leitet dann auf `/admin/finanzboards` weiter. Vorlage und ihre Unterpositionen werden weiterhin atomar übernommen; der angemeldete Admin wird zunächst Eigentümer. Bestehende Eigentümerschaften, Freigaben, Daten und Verwaltungs-/Planbearbeitungsrechte ändern sich nicht.

Der Reiter **Finanzen** wird im Desktop-Header und in der mobilen Tab-Leiste nur angezeigt, wenn `getAccessibleFinanceBoards(user)` mindestens eine Übersicht liefert. Direkte und Gruppen-Lesefreigaben, Schreibfreigaben und zusätzliche Eigentümer werden berücksichtigt; entfallene Rechte/deaktivierte Konten wirken bei der nächsten Aktualisierung. Admins behalten ihren bisherigen Lesezugriff auf alle vorhandenen Finanzboards, sehen den Reiter aber bei einer leeren Instanz ebenfalls nicht. Das Admin-Panel bleibt zum Anlegen unabhängig davon zugänglich. Direkte Aufrufe der Finanzliste ohne Freigaben zeigen nur den leeren Hinweis, keine Anlegefunktion und keine fremden Übersichten. Keine neuen API-/MCP-Endpunkte oder Datenbankmigrationen.

### Leihvorgangsboard entfernen

Das Entfernen des Aufgabentrackingboards in den Inventar-Einstellungen verlangt im In-App-Bestätigungsdialog die Eingabe **`LÖSCHEN`**. `ConfirmButton` übergibt die tatsächlich eingegebene Bestätigung; `deactivateLoanTrackingAction` prüft Eigentümer/Admin und das Wort serverseitig vor jeder Änderung. Fehlende/falsche Bestätigung sowie reine Schreib-/Verwaltungsrechte reichen nicht zum Löschen.

Das System-Board samt Karten, Kommentaren, Aktivitäten und Kartenanhängen bleibt 30 Tage im Papierkorb erhalten. Laufende und abgeschlossene `inventory_loans`, Stückzuordnungen und `inventory_attachments` einschließlich echter Dateien bleiben am Gegenstand sichtbar; ihre Kartenverknüpfung und die Tracking-Konfiguration werden beim Verschieben gelöst und im Papierkorb zur Wiederherstellung gespeichert. Ein zwischenzeitlich neu eingerichtetes Trackingboard wird nicht überschrieben: vor der Wiederherstellung muss es entfernt werden. Erst die endgültige Löschung entfernt das alte Board und seine lokalen Kartendateien. Inventardateien, Vorgangsstatus und übrige Leihdaten bleiben erhalten.

## Household title catalogs

Migration `0105_budget_title_sources.sql` adds nullable, restricted foreign keys
`accounts.finance_board_id` and `cashbooks.finance_board_id`. Existing accounts,
books, allocations, corrections and posted entries are unchanged. Admins assign
an account's catalog in `/admin/accounts`, including during creation. Cashbook
owners/admins assign a readable financial overview in the cashbook settings.
This is a catalog association only: it does not add access grants, change the
financial overview's cashbook/source configuration or change any totals.

`lib/budget-title-catalog.ts` exposes only expense title codes and names, excluding
empty codes, incomes and plan amounts. Duplicate codes form a single option with
the distinct names. The existing searchable in-app `Select` displays
`code — name`. Application planning uses each row's account association; a
confirmed account change resets the title. Cashbook drafts and corrections use
the cashbook association, including business expenses. Account/catalog access is
not financial-overview read access: authorized application/cashbook writers may
select the configured codes/names without receiving financial-overview access.

The shared planning writer validates UI, REST and MCP writes against the selected
account's live catalog inside the transaction. Cashbook draft and correction
writers likewise validate the book's live catalog, including a check before
source-file copying. Missing associations and empty catalogs block new titles.
Existing persisted titles/pairs can be retained when they disappear from a plan;
this never adds options to new entries and cannot multiply historical allocation
rows. Existing amounts, codes and audit history are not migrated or rewritten.
A referenced financial overview cannot be deleted until its catalog assignments
are removed; the UI returns an explanation. No cashbook bearer API or MCP tools
and no public API/catalog endpoints are added.

`budget-title-catalog-db.test.ts` checks admin/owner guards, account-specific
catalogs, incomes/amount privacy, invalid values, catalog changes, retained
historical entries and corrections. The production cashbook browser test covers
account assignment, book assignment and searchable title selection at desktop
and mobile widths, followed by the existing signature/payment workflow.


## Haushaltsplan: Haushaltstitel und davon-Positionen

Eine Planposition ohne `parent_id` ist ein **Haushaltstitel** (Titelnummer `haushaltstitel`, Bezeichnung, Art, Ansatz). Kinder sind **„davon“-Positionen**: nur Bezeichnung und Betrag, eingerückt als „davon …“, ohne eigene Titelnummer und ohne eigene Ausgaben (Ausgaben laufen über die Titelnummer). Sobald mindestens eine davon-Position einen Betrag hat (auch 0), ist der Ansatz des Titels die Summe der davon-Beträge (`lib/finance-plan.ts`): Der Editor zeigt sie schreibgeschützt („Summe der davon-Positionen“), die Server Actions sperren den Titel und speichern die Summe in derselben Transaktion bei jedem Anlegen/Ändern/Löschen einer davon-Position und ignorieren dann eine manuelle Eingabe (Obergrenze 20 Mio. €). Bleibt nach dem Entfernen der davon-Beträge kein Betrag übrig, behält der Titel den zuletzt gespeicherten Ansatz, der dann wieder von Hand änderbar ist. Es gibt nur eine Ebene.

Keine Migration: Ältere Unterpunkte mit eigener Titelnummer behalten diese in der DB; sie erscheint nur als Hinweis „bisherige Titelnummer …“, darauf gebuchte Ausgaben zählen unverändert (in der Zeile, einmal im Titel und in der Summe), und diese Nummern bleiben in den Titelkatalogen auswählbar, damit bestehende Buchungen zugeordnet bleiben. Neue oder bearbeitete davon-Positionen erhalten nie eine Nummer (gesendete Nummern werden ignoriert); das Kopieren einer Finanz-Vorlage in eine neue Übersicht übernimmt den wirksamen Ansatz und legt davon-Positionen ohne Nummer an. Haushaltsplan-Ansicht, Live-/Tatsächliche Ausgaben, PDF/Excel (Titel als `top`-, davon als `sub`-Zeilen) und der HHP-Teil des Kassenbuch-Reports folgen diesem Modell. Die frühere Abweichungswarnung zwischen Ober- und Unterpunkten entfällt. Prüfung: `tests/finance-plan.test.ts`.

## Restbetrag zum Jahresende (Migration 0130)

`finance_plan_items.year_end_reserve` und `finance_template_items.year_end_reserve` (Cent, nullable) halten je Ausgaben-Haushaltstitel einen optionalen Betrag, der am Jahresende übrig bleiben soll. Ein DB-Check erlaubt ihn nur an Haushaltstiteln (`parent_id IS NULL`, `kind='expense'`) mit 0 … 20 Mio. €; davon-Positionen und Einnahmen tragen nie einen. Mehrere Titel können einen Restbetrag haben. Im Haushaltsplan-Editor (`/finanzen/{id}/plan`, Einstellungen) und in der Finanz-Vorlage legt der Abschnitt „Restbetrag zum Jahresende“ ihn fest: Titel wählen, Betrag eingeben, automatisch gespeichert mit Status je Zeile. Ein Titelwechsel leert den bisherigen Titel in derselben Transaktion; beide Titelzeilen werden gesperrt, ein Titel kann nicht doppelt belegt werden. Rechte wie bei den Planpositionen (`requireFinanceWrite` bzw. Vorlagenverwaltung); gesperrte und archivierte Übersichten bleiben schreibgeschützt. Vorlagen-Kopie und Duplizieren übernehmen den Restbetrag. Ein Restbetrag über dem Ansatz ist zulässig und wird nur gewarnt.

Auswertungen (`summarizeExpenses`, `lib/finance-plan.ts`): Je Titel „Restbetrag (Ziel)“ und „frei verfügbar“ = wirksamer Ansatz − Ausgaben − Restbetrag, in Live- und tatsächlichen Ausgaben samt Kennzahlen (Summe der Restbeträge, frei verfügbar gesamt), im Haushaltsplan-Reiter, in PDF/XLSX-Exporten und im HHP-Teil des Kassenbuch-Reports. Ist „frei verfügbar“ bei einem Titel mit Restbetrag negativ, erscheint eine rote Warnung am Titel und in der Zusammenfassung bzw. als Exporthinweis. Die Spalten erscheinen nur, wenn mindestens ein Restbetrag festgelegt ist. Ausgaben werden dadurch nicht verändert; die Sperrprüfung live == tatsächlich bleibt unberührt. Titelkataloge für Antrags- und Kassenbuchauswahlen enthalten weiterhin keine Beträge. Keine REST-/MCP-Erweiterung. Prüfung: `tests/finance-plan.test.ts`, `tests/finance-year-end-reserve-db.test.ts`.

## Kontobasierte Finanzübersichten (Migration 0118)

Jede **neu** angelegte Finanzübersicht gehört genau einem **Konto** und einem **Haushaltsjahr** (angelegt in der Jahre-Übersicht, siehe „Haushaltsjahre, Abschluss und Archiv“) (`finance_boards.legacy_sources=false`, `account_id`, `year`; je Konto und Jahr höchstens eine aktive Übersicht). Bestehende Übersichten behalten unverändert ihr bisheriges Modell mit betroffenen Konten, Ausgaben-Konten, Quell-Boards (inkl. Verfallen-Spalte je Quelle) und manuell verknüpftem Kassenbuch (`legacy_sources=true`, auch DB-Standard). Die Version ist per Trigger unveränderlich; kontobasierte Übersichten können weder Quell-Boards, zusätzliche Konten noch eine manuelle Kassenbuchverknüpfung erhalten. Konto und Jahr werden in der Jahre-Übersicht festgelegt und in den Einstellungen nur angezeigt.

Kassenbücher entstehen in der Jahre-Übersicht mit Konto (`cashbooks.account_id`, je Konto und Jahr höchstens ein aktives Kassenbuch); nach der ersten verbindlichen Buchung ist es unveränderlich, ein Bestand ohne Konto kann einmalig zugeordnet werden. Ein Konto binden (oder ein gebundenes Kassenbuch in ein anderes Jahr verschieben) dürfen nur aktive Admins; Konto und Jahr eines systemeigenen oder einem Haushaltsjahr zugeordneten Kassenbuchs sind unveränderlich (`saveCashbookConfig` und DB-Trigger, Migration 0139). Bestehende Kassenbücher ohne Konto behalten ihre bisherige Titelkatalog-Zuordnung (`cashbooks.finance_board_id`). Mit Konto liefert die Finanzübersicht desselben Kontos und Jahres die Haushaltstitel; ohne sie sind keine neuen Buchungstitel wählbar.

Antragsboards wählen in den Board-Einstellungen unter „Konten“ die für Einplanungen erlaubten Konten (`board_accounts`) und das Standardkonto daraus. Ohne Auswahl bleiben alle Konten möglich (Bestand); bereits gespeicherte Konten einer Einplanung bleiben zulässig. Ein standortübergreifendes Gremium kann so die Konten mehrerer Standorte zulassen. Die Spalte „Verfallen“ wird für kontobasierte Übersichten am Antragsboard neben dem Zahlungsabschluss eingestellt (`boards.expired_status_id`).

**Haushaltsjahr einer Einplanung** = Haushaltsjahr des Antragsboards der Karte; Boards ohne Jahr: Jahr (Europe/Berlin) der verknüpften aktiven Sitzung, sonst Eingangsjahr (`cardPlanYear`, `lib/finance-accounts.ts`). Der Titelkatalog einer Einplanung stammt aus der kontobasierten Übersicht des Kontos für dieses Jahr, ersatzweise aus der bisherigen Zuordnung `accounts.finance_board_id`. Der Editor zeigt das Haushaltsjahr an.

**Auswertung** (`lib/finance-account-data.ts`): Die Antragsübersicht zeigt jede Karte (beliebiges Board, keine Leih-Systemboards) mit Einplanung auf dem Konto im Haushaltsjahr oder mit Buchungen im Kassenbuch dieses Kontos und Jahres; Altkarten mit Positionen oder Einzelkonto werden wie bisher als Rückfall berücksichtigt. „Gezahlt“ und „maximal offen“ je Titel berücksichtigen Buchungen aller Kassenbücher des Kontos, damit eine Zahlung im Folgejahr den Plan nicht doppelt offen lässt. Tatsächliche Ausgaben = effektive Buchungen des Kassenbuchs dieses Jahres. Live = diese Buchungen plus für offene Anträge des Jahres je eingeplantem Titel der noch fehlende Betrag bis zur Einplanung; Überzahlungen bleiben sichtbar, Zahlungsabschluss, Verfallen und Abgelehnt zählen nur die Buchungen. Kartendetails erscheinen nur bei Lesezugriff des Übersichtseigentümers auf das Board, sonst nur Nummer und Beträge; Buchungen werden nur bei dessen Kassenbuch-Lesezugriff berücksichtigt (sonst Hinweis). Kassenbuch-Reports bieten den Haushaltsplan der kontobasierten Übersicht desselben Kontos und Jahres an.

**Antragsübersicht und Kassenbuch:** Die Antragsübersicht zeigt eingeplante Beträge sofort, auch für noch nicht gesperrte Karten. Ein Kassenbuch mit Konto bietet genau die gesperrten Anträge dieser Liste zum Buchen an: Karten beliebiger Antragsboards mit Einplanung auf dem Konto im Kassenbuchjahr (`lib/cashbook/eligibility.ts`). Weil alles dem System gehört, sind dabei die eigenen Board- und Finanzrechte der buchenden Person bewusst unerheblich — das gilt ausschließlich für systemeigene Kassenbücher (`isSystemOwned`); personeneigene Kassenbücher mit Konto verlangen weiterhin Boardzugriff, und Boards archivierter Haushaltsjahre sind nie buchbar: Wer im systemeigenen Kassenbuch schreiben darf, kann einen solchen Antrag auswählen, und Antrags-PDF, Anlagen und ausgewählte Quittungen werden in den Speicherbereich des Kassenbuchs kopiert (nach den Feldeinstellungen des Boards, Studierendenausweise nie). Auswahl, Speicherprüfung und Kopie verwenden dieselbe Regel. Die Kassenbuch-Einstellung „Antragsboards“ gilt nur noch für Kassenbücher ohne Konto, die weiterhin zusätzlich Boardzugriff der Person verlangen. Ebenso brauchen Einplanende auf einem Antragsboard keine Rechte an der Finanzübersicht, um deren Haushaltstitel auszuwählen (nur Titelnummer und Bezeichnung, keine Beträge). Umgekehrt zeigt die Antragsübersicht Finanzlesenden alle Anträge des Kontos; die verlinkte Karte selbst öffnet sich aber nur mit mindestens lesendem Zugriff auf das Antragsboard (sonst „nicht gefunden“).

Konten mit Finanzübersicht, Kassenbuch oder Board-Zuordnung sind gegen Löschen geschützt; Wiederherstellungen aus dem Papierkorb scheitern mit Hinweis, wenn Konto und Jahr inzwischen belegt sind. Keine neuen REST-/MCP-Funktionen. Prüfung: `tests/finance-account-model-db.test.ts`, `tests/finance-creation-db.test.ts`.

## Haushaltsjahre, Abschluss und Archiv (Migration 0119)

Admin → **Jahre-Übersicht** (`/admin/jahre`, `lib/fiscal-years.ts`): Ein Haushaltsjahr (`fiscal_years`) erhält Konten (`fiscal_year_accounts`). Beim Hinzufügen eines Kontos entstehen in einer Transaktion genau ein Kassenbuch („Kassenbuch {Konto} {Jahr}“) und eine kontobasierte Finanzübersicht („{Konto} {Jahr}“, optional mit Haushaltsplan-Vorlage); alternativ wird ein vorhandener Bestand ohne Konto zugeordnet. Zugeordnete bisherige Finanzübersichten behalten ihre Quell-Board-Berechnung. Antragsboards werden im Jahr erstellt (`boards.fiscal_year_id`) oder ein vorhandenes Antragsboard ohne Jahr wird zugeordnet. Die Board-Einstellung „Konten“ bietet bei Boards eines Jahres nur dessen Konten an; ohne Auswahl gelten alle Konten des Jahres. Eigenständige Anlageformulare für Finanzübersichten und Kassenbücher gibt es nicht mehr.

**Eigentümer ist das System (Migration 0120):** Kassenbücher, Finanzübersichten und Antragsboards eines Haushaltsjahres gehören dem Systemkonto (`users.is_system`, „System“, inaktiv, feste Kennung, nie anmeldbar; Session-Auflösung und JIT-Provisioning weisen es ab, die Nutzerverwaltung blendet es aus). Das gilt beim Anlegen im Jahr und beim Zuordnen von Bestand; bisherige zusätzliche Eigentümer enden. Trigger verhindern jeden Eigentümerwechsel und weitere Eigentümer; die Eigentümerverwaltung zeigt „System“. Alle aktiven Admins verwalten diese Bestände (auch Kassenbuch-Nextcloud-Archivierung und Rollen), Verwaltungsrechte an Boards können wie gewohnt vergeben werden. Finanzauswertungen lesen bei System-Eigentum alle Quellen (`asResourceViewer`). Antragsboards eines Jahres sind nicht über den Papierkorb löschbar. Ein vollständig leeres Antragsboard (neu erstellt oder zugeordnet) lässt sich in der Jahre-Übersicht mit **„Board löschen“** (Eingabe LÖSCHEN, nur Admins, nur offenes Jahr) wieder löschen: erlaubt, solange es nicht gesperrt ist, keine Karte trägt (auch nicht im Papierkorb), kein Anweisungsformular hinterlegt ist und kein öffentliches Formular darauf leitet; das Board wird dann samt Spalten, Feldern, Freigaben und Einstellungen endgültig gelöscht, auch ein zugeordneter Bestand (`removeYearBoard`). Sonst nur mit **„Jahr löschen“** (Eingabe LÖSCHEN, nur Admins, nur offenes Jahr): erlaubt, solange auf keinem Antragsboard des Jahres eine Karte existiert (auch nicht im Papierkorb), kein Antragsboard und kein Kassenbuch ein Anweisungsformular hat, kein Kassenbuch einen Vorgang hat, keine Finanzübersicht Haushaltstitel enthält, nichts gesperrt ist, keine zugeordnete bisherige Finanzübersicht dabei ist und kein öffentliches Formular auf ein Board des Jahres leitet. Dann werden Boards, Kassenbücher, Finanzübersichten, Kontozuordnungen und das Jahr in einer Transaktion endgültig gelöscht.

Kassenbuch und Finanzübersicht eines Jahreskontos lassen sich nicht einzeln löschen. Sie verschwinden nur mit „Konto aus dem Jahr entfernen“ (Eingabe ENTFERNEN, nur Admins), und das nur, solange nichts daran hängt: keine Kassenbuchvorgänge (auch keine Entwürfe), kein Anweisungsformular, kein Haushaltsplan, nichts gesperrt, keine zugeordnete bisherige Finanzübersicht, keine Kontofreigabe an Antragsboards des Jahres und keine Einplanungen darauf. Dann werden Zuordnung, Kassenbuch (einschließlich seiner Einrichtungshistorie, über die auf diese Aktion begrenzte Ausnahme `orlina.year_remove`, Migration 0120) und Finanzübersicht in einer Transaktion endgültig gelöscht; danach kann das Konto neu hinzugefügt werden. Sonst bleibt das Konto dauerhaft im Jahr. Alle Jahresaktionen sind sessiongebundene Admin-Aktionen; keine REST-/MCP-Erweiterung.

**Spalten am Antragsboard:** „Zahlungen abgeschlossen“, „Verfallen“ und neu „Abgelehnt“ (`boards.rejected_status_id`, paarweise verschieden). Verfallene und abgelehnte Anträge zählen nicht in Live-Ausgaben. Karten mit verbindlichen Kassenbuchbuchungen können weder nach „Verfallen“ noch nach „Abgelehnt“ verschoben werden: Board und Liste melden das direkt, Server Actions und REST/MCP lehnen ab (409), ein DB-Trigger sichert zusätzlich ab; die Kartendetails bieten diese Spalten dann nicht an.

**Übertrag ins Folgejahr (nur Admins):** Offene Karten (nicht abgeschlossen, verfallen oder abgelehnt) werden einzeln auf ein offenes Antragsboard eines anderen Jahres verschoben. Die Karte behält ID, Nummer, Status-Link, Felder, Dateien, Einplanung, Kommentare und Verlauf (auch gesperrte Karten, über die transaktionslokale Ausnahme `orlina.year_transfer`); ihre Einplanung zählt danach im Zieljahr, bereits gezahlte Beträge aller Kassenbücher des Kontos werden angerechnet. Hinweis, wenn die Einplanung Konten nutzt, die das Zielboard nicht freigibt. Kassenbuchvorgänge ohne Buchungstag (auch Entwürfe und vorgelegte) werden mit ihrer vollständigen Korrekturkette und ihrem Verlauf unverändert (Buchungsnummer, Daten, Unterschriften, Dateien) in ein späteres offenes Kassenbuch desselben Kontos verschoben (`orlina.year_move`); Ketten mit bereits datierter Buchung bleiben im alten Jahr. Kollidierende Buchungsnummern verhindern das Verschieben. Fehlt der Haushaltstitel im Haushaltsplan des Zieljahres, warnt die Auswahl und der aktuelle Stand bleibt in Kassenbuch und Vorgang rot markiert, bis eine Korrekturbuchung auf einen vorhandenen Titel erfolgt.

**Sperren (Eingabe SPERREN, nur Admins), in dieser Reihenfolge:** (1) Antragsboard: Jahreszuordnung, „Zahlungen abgeschlossen“ festgelegt, alle Karten in einer der drei Abschlussspalten, Board-Papierkorb leer, keine laufende Nextcloud-Archivierung. (2) Kassenbuch: alle Antragsboards des Jahres gesperrt, keine Entwürfe/vorgelegten Vorgänge, keine Buchung ohne Buchungstag, Belege erzeugt, Nextcloud-Archivierung abgeschlossen. (3) Finanzübersicht: alle Kassenbücher des Jahres gesperrt und Live- gleich tatsächlichen Ausgaben für jeden Haushaltstitel (keine offenen Einplanungen), sonst verständliche Liste der Abweichungen. Gesperrt (`closed_at`) ist endgültig: DB-Trigger weisen jede Änderung an der Ressource und allen abhängigen Tabellen ab (Karten, Spalten, Felder, Freigaben, Dateien, Kommentare, Einplanungen, Kassenbuchvorgänge, Belege, Haushaltsplan usw.), auch für Admins; nur ein scoped Papierkorb-Purge (z. B. einer Gruppe) darf Freigabezeilen entfernen. Keine Belegaufträge für gesperrte Kassenbücher. Öffentliche Status-Links bleiben lesbar, Uploads sind gesperrt. Gesperrtes bleibt bis zur Archivierung für die bisherigen Freigaben lesbar und ist nicht löschbar.

**Archivieren (Eingabe ARCHIVIEREN, nur Admins):** erst wenn alle Antragsboards, Kassenbücher und Finanzübersichten des Jahres gesperrt sind. Das Jahr ist danach unveränderlich (Trigger). Archivierte Inhalte verschwinden aus allen normalen Listen und stehen im Reiter **Archiv** (`/archiv` → Jahr → Ordner Antragsboards, Kassenbücher, Finanzübersichten). Das Archiv gehört dem System (kein Eigentümer). Lesend sehen es ausschließlich Admins und Inhaber einer Archiv-Freigabe (`archive_access`, Person oder Gruppe, nur lesend, verwaltet unter Admin → Archiv-Freigaben); bisherige Board-, Kassenbuch- und Finanzfreigaben gelten für archivierte Inhalte nicht mehr. Aus dem Archiv kann nichts gelöscht werden; Admin-Listen zeigen gesperrte Inhalte ohne Lösch- oder Eigentümeraktionen.

Prüfung: `tests/fiscal-years-db.test.ts` (Ablauf, Reihenfolge, Sperren auf DB-Ebene, Übertrag, Archivrechte), `tests/fiscal-year-account-removal-db.test.ts` (Konten und Antragsboards nur im leeren Zustand entfernen), `tests/fiscal-year-system-owner-db.test.ts` (System-Eigentum, Jahr löschen).

## 30-day recycle bin (migration 0106)

Alle Löschaktionen mit Worteingabe `LÖSCHEN` verwenden `lib/trash.ts`: Boards und Leih-System-Boards, Finanzübersichten, Inventare, Kassenbücher, Gruppen, Konten, Prioritäten, Standorte beider Formularmodule, Feedback-Bereiche, Board-/Finanz-/Sitzungsbereichsvorlagen, Sitzungen sowie persönliche Themen und TOPs. Klickbestätigungen ohne Worteingabe behalten ihr bisheriges Verhalten. Antragsboards und Kassenbücher dürfen ausschließlich aktive Admins löschen; für andere Typen bleiben die bisherigen Eigentümer-/Vorlagenverwaltungsrechte erforderlich. Auch Legacy-Server-Actions prüfen das tatsächlich eingegebene Wort. Kassenbuch-Löschen steht Admins in der Verwaltung und bei entsprechendem Zugriff in den Einstellungen zur Verfügung.

`deleted_at` blendet den Eintrag mitsamt abhängigen Daten in normalen Listen, direkten Links, Downloads, Exporten, öffentlichen Formularen/Status-Tokens und REST/MCP aus. Gelöschte Gruppen vermitteln keine Zugriffsrechte. Daten, Freigaben, eingefrorene Werte und lokale Dateien bleiben unverändert gespeichert; Datenbank-Trigger verhindern weitere Inhaltsänderungen im Papierkorb. Katalog-/Quellenverknüpfungen bleiben bis zur endgültigen Löschung erhalten. Aktives Standort-/Feedback-Routing blockiert weiterhin das Löschen seines Zielboards. Namen können während der Aufbewahrung weiterhin reserviert sein.

Unter `/admin/papierkorb` sehen ausschließlich Admins Name/Typ, löschende Person, Löschzeit und Ablauf. `WIEDERHERSTELLEN` stellt vor Ablauf von exakt 720 Stunden die Originaldaten einschließlich Dateien und Freigaben wieder her; `ENDGÜLTIG` entfernt sie sofort unwiderruflich. Beide Wörter werden serverseitig geprüft (getrimmt, Groß-/Kleinschreibung relevant). Fehlende Eltern oder inzwischen neu belegte Verknüpfungen verhindern die Wiederherstellung mit einem Hinweis, statt bestehende Daten zu überschreiben. Beim Löschen eines Haupt-TOPs bleiben aktive Unter-TOPs eigenständig und erben nötigenfalls dessen Vertraulichkeit; Wiederherstellung verbindet unveränderte Kinder wieder. Neue Finanz-TOPs dürfen Papierkorb-Slots ersetzen; ein solcher Konflikt muss vor Wiederherstellung behoben werden.

Ein beim Produktionsstart gestarteter Scheduler prüft minütlich, ob der tägliche Lauf ab **03:00 Europe/Berlin** fällig ist; `maintenance_runs` speichert den letzten lokalen Tag, sodass Neustarts keinen zusätzlichen Tageslauf verursachen. Nach einem späteren Start wird die Prüfung nachgeholt. Der Lauf entfernt Einträge mit mindestens 30 vollen Tagen Aufbewahrung. Ab Ablauf ist auch bis zum nächsten Tageslauf keine Wiederherstellung mehr möglich.

Die endgültige Löschung eines ganzen Boards/Inventars/Kassenbuchs umfasst auch darin gesperrte Karten, Haushaltsplan-Korrekturhistorien und unveränderliche Buchungen. Die Ausnahme in den bestehenden DB-Schutzfunktionen ist auf die konkrete Papierkorb-ID und deren aufgezeichnete Nachkommen innerhalb derselben Transaktion begrenzt; normale Einzeländerungen und Einzellöschungen bleiben geschützt. Kein globales Abschalten von Triggern. Korrekturketten werden geordnet gelöscht; überlebende Fremdschlüssel werden nur im zulässigen Umfang gelöst. Bereits separat gelöschte Kinder desselben Containers werden im Papierkorb mit abgeschlossen.

Vor dem DB-Commit wird eine dauerhafte Liste lokaler Dateipfade gespeichert (`state=purging`). Dateizugriffe erfolgen danach ohne DB-Sperren. Weiterhin referenzierte Dateien bleiben erhalten. Fehlgeschlagene lokale Bereinigung bleibt im Papierkorb sichtbar und wird erneut versucht; eine nach begonnenem Purge gelöschte Ressource lässt sich nicht mehr wiederherstellen. Entfernte **Nextcloud-Archive bleiben unberührt**. Es gibt keine neuen externen API- oder MCP-Funktionen für Papierkorb oder Kassenbuch; Wiederherstellung und endgültige Löschung sind ausschließlich sessiongebundene Admin-Aktionen.


## Unveränderliches Dateiprotokoll (Migration 0129)

Jede interne und öffentliche Dateiaktion an Karten- und Inventardateien schreibt in derselben Transaktion genau eine Zeile in `file_audit_log` (`lib/file-audit.ts`): Hochladen, Slot-Ersatz, Papierkorb, Wiederherstellen, endgültiges Löschen (manuell oder durch Fristablauf, Akteur „System“), Umbenennen/Verschieben, Ordner anlegen, PDF bearbeiten/signieren (neue Datei oder Ersatz), Anweisungsformular, Bescheid, Antrags-PDF und Umklassifizierung, öffentliche Uploads, REST-/MCP-Uploads (Quelle wird vermerkt), Inventardateien, Leihverträge und das Löschen von Studierendenausweisen. Gespeichert werden Person (bzw. öffentlich/System), Zeitpunkt, Datei, Feld, Größe, MIME-Typ, SHA-256 und vorher/nachher bei Ersatz, Umbenennung und Verschiebung. Prüfsummen werden **vor** Transaktion bzw. Sperre berechnet (`prehashStoredFiles`); darin werden nur das Protokoll oder dieser vorab berechnete Wert verwendet, ein nicht lesbarer Bestand erscheint als „nicht ermittelbar“. Trigger weisen UPDATE, DELETE und TRUNCATE auf `file_audit_log` und auf `card_activity` ab.

`card_id` und `item_id` sind `ON DELETE SET NULL`: Wird eine Karte oder ein Gegenstand gelöscht (auch endgültig aus dem Board-Papierkorb, beim Löschen eines Leihvorgangs oder direkt), bleibt das Protokoll mit `card_ref`/`card_label`/`card_number` bzw. `item_ref`/`item_label` erhalten, und für jede verbliebene Datei entsteht eine abschließende `delete`- bzw. `purge`-Zeile. Nur die endgültige Löschung eines **ganzen Boards** oder **Inventars** entfernt Protokollzeilen, begrenzt auf diese Ressource. `board_id` ist immer ein Kanban-Board, `inventory_board_id` ein Inventar. `card_activity` bleibt unveränderlich, wird aber mit ihrer Karte gelöscht.

Anzeige: „Dateiprotokoll“ an Karte und Gegenstand, „Dateiprotokoll endgültig gelöschter Karten“ im Board-Papierkorb (Board-Leserecht) und „Dateiprotokoll gelöschter Gegenstände“ im Inventararchiv. Ausgeblendete Dateifelder, auch eine ausgeblendete Quell- oder Vorgängerdatei einer PDF-Bearbeitung, erscheinen nur als allgemeiner Text; Speicherpfade werden nie angezeigt. Keine REST-/MCP-Erweiterung. Prüfung: `tests/file-audit-db.test.ts`.

## Board file recycle bin (migration 0107)

Jedes Board einschließlich Antragsboards hat rechts neben den bisherigen Kopfaktionen den Button **Papierkorb** (`/intern/board/{id}/papierkorb`). Board-Leserechte erlauben das Einsehen; Wiederherstellung und endgültige Löschung benötigen aktuellen Schreibzugriff. Ausgeblendete Anhangsfelder bleiben auch im Papierkorb unsichtbar. Pfade und interne JSON-Metadaten werden nicht an den Browser ausgegeben.

`stageAttachmentTrash` schreibt bei ausdrücklichem Löschen und beim Ersetzen benannter Slots atomar einen `trash_entries`-Eintrag mit `kind=attachment`, vollständigen Anhangsmetadaten, ursprünglicher Board-/Karten-ID und Kartenbezeichnung, Löschperson, Löschzeit und 720-Stunden-Frist. Anschließend wird nur die aktive Anhangsreferenz entfernt. Die echte Datei bleibt unverändert am bisherigen lokalen Pfad. Web-Uploads und Bearer-/MCP-Uploads verwenden beim Ersetzen dieselbe Routine. PDF-Bearbeitung ohne Löschen bleibt unverändert; es wird keine allgemeine Dateiversionierung eingeführt.

Die boardgebundenen Server Actions prüfen die tatsächlich eingegebenen Wörter **WIEDERHERSTELLEN** / **ENDGÜLTIG** serverseitig (getrimmt, case-sensitive) und erneut aktive Person, Board, Schreibrechte, Zugehörigkeit und Anhangsfeld. Wiederherstellung behält ID, Dateiname, Uploaddatum, Pfad und ursprüngliche Kartenzuordnung. Ein inzwischen entfernter Ordner führt zur Ablage direkt an der Karte. Belegte Slots werden niemals überschrieben. Gelöschte oder inzwischen dauerhaft gesperrte Karten erlauben keine Wiederherstellung; eine Sperre wird nicht umgangen. Die Datei kann trotzdem endgültig entfernt werden, da sie bereits vor der Sperre kein aktiver Karteninhalt mehr war. Löschung, Wiederherstellung und manuelle endgültige Löschung stehen im internen Kartenverlauf.

Der bestehende tägliche Lauf ab 03:00 Europe/Berlin entfernt Datei-Papierkorbeinträge ab 720 Stunden. Dieselbe dauerhafte Nach-Commit-Dateibereinigung wie beim globalen Papierkorb schützt weiter referenzierte Dateien und erlaubt Wiederholungen bei IO-Fehlern. Beim Löschen einer Karte bleiben zuvor in den Papierkorb verschobene Dateien bis zur Frist dort sichtbar, können aber mangels Karte nicht zurückgeholt werden. Wird das ganze Board/Inventar endgültig gelöscht, umfasst der Datei-Snapshot auch dessen Papierkorbdateien; die zugehörigen Papierkorbeinträge werden mit abgeschlossen. Die globale Admin-Papierkorbseite listet ganze Ressourcen, Dateien erscheinen ausschließlich beim zugehörigen Board. Eigenständige Kassenbuchkopien und Nextcloud-Archive bleiben unberührt. Keine zusätzlichen Bearer-/MCP-Endpunkte für Papierkorbverwaltung.


### 30-day retention upgrade (0108)

`lib/trash-retention.ts` defines one shared 30-full-day (720-hour) retention for resources and attachments. Migration `0108` extends every existing `trashed` entry to at least `deleted_at + 720 hours`, retaining any longer deadline. This includes entries whose previous five-day restore window elapsed but whose data has not yet been purged. Original deletion timestamps, content, permissions and paths stay unchanged. Completed/restored/purging history is preserved; a purge already begun remains irreversible and is retried. The DB enforces the 30-day minimum for recoverable entries. Manual `ENDGÜLTIG` deletion remains available immediately with the existing confirmation/authorization checks. The daily 03:00 Europe/Berlin schedule is unchanged.


## Durable Nextcloud archive outbox (migration 0109)

`nextcloud_archive_jobs` stores one pending job per card (FK cascade), request time, attempt count, last attempt and a generic error. It contains no credentials or public API metadata. An AFTER trigger on card insertion and status/public-status/lock changes runs after the existing freeze trigger and inserts the job in the same transaction. Rollback also rolls back the job. The shared SQL eligibility predicate requires an active ordinary/application board, configured/enabled Nextcloud archive, confirmed public status equal to the current archive-trigger column and the irreversible lock when that column requires it. System boards and unconfirmed lock columns never queue. Board archive configuration/status changes and restoration also queue eligible cards. Migration backfills already-eligible, unarchived cards without rewriting any stored content, flags, locks, links or activities.

`maybeArchive` idempotently ensures a job before acquiring the nonblocking per-card advisory lock. Lock contention leaves the job pending. The worker starts 30 seconds after production startup and retries all pending jobs every ten minutes, including requests that never reached their first attempt and legacy failure flags. A process exit releases its session advisory lock; no expiring lease or in-memory queue is required to recover the durable request. All delivery DB work uses that same checked-out client, preventing pool starvation under parallel uploads. File/network IO occurs outside row-lock transactions.

On success the recorded Nextcloud folder, cleared failure flags, single success activity and outbox acknowledgement commit atomically. If the process dies after remote upload but before this commit, the job remains and is retried. Delivery is **at least once**, not a distributed exactly-once transaction: existing conditional WebDAV PUT/content comparison keeps identical retries from overwriting archives. Failures retain the job; `archive_pending` remains a failure indicator rather than being set merely because a fresh job is waiting. No bearer/MCP operation can alter job/link bookkeeping.

Every attempt rechecks current applicability. Leaving/disabling a trigger cancels pending work under a fresh card lock; moving back or re-enabling queues again. Trashed boards pause pending delivery and restoration resumes it; final card/container deletion cascades the corresponding jobs. Already recorded successful archives are not uploaded again. These rules apply to ordinary moves, locks, public workflows, meeting financial moves, REST and MCP because enqueueing is below the individual call sites.

`archive-outbox-db.test.ts` uses a synthetic upload, kills a separate worker mid-upload, holds the advisory lock to force a skipped call, rolls back status changes, rejects a local success acknowledgement after remote success, and drives more concurrent uploads than the connection pool size. `archive-outbox-migration.test.ts` verifies backfill and exact preservation of historical content, locked cards, failed and successful archive metadata. Tests never contact a real Nextcloud or touch normal app storage.


## Optional Nextcloud archiving for cashbooks (migration 0110)

The current cashbook owner configures an independent WebDAV connection under cashbook settings → Nextcloud-Archivierung: enabled, HTTPS URL, username, encrypted app password and root folder. `cashbook_archive` is separate from the general cashbook JSON so ciphertext never appears in client props, PDF config or audit snapshots. Blank passwords retain the existing secret only while URL and username stay unchanged; changing either requires re-entering the password. Only public `https://` URLs and root folders without dot segments, backslashes, `?`, `#` or control characters are accepted; the connection test returns a generic error. The configuration uses its own revision; current owner/active-user checks are repeated under the cashbook lock. Read/write/office grants and an additional admin read grant do not grant this setting. A saved connection can be tested with the existing SSRF/TLS-protected Nextcloud helper. No cashbook operation is added to REST/MCP.

Only the transition from submitted to posted when the assigned second signer authorizes the instruction inserts `cashbook_archive_jobs`, in the same transaction and after booking-number assignment. The trigger requires the enabled complete connection, both signatures and an original instruction (`corrects_id IS NULL`). Old posted entries are not backfilled, enabling the feature does not export historical entries, and correction INSERTs do not create new archive requests. Booking-date/office/flag updates do not queue again.

After commit the service attempts delivery immediately; the durable worker also runs 30 seconds after production startup and every ten minutes together with board archives. Nonblocking per-entry advisory locks serialize uploads and skipped/interrupted calls stay pending. The same checked-out client handles all delivery DB operations. Disabled or trashed cashbooks pause requests rather than deleting them; re-enabling/restoration resumes on the next worker pass. Local file/network IO occurs outside row-lock transactions.

The folder is **`<booking number> <application/business number>`** under the configured root; `data.number` is the immutable request/business reference. Existing Nextcloud sanitization handles unsafe path characters. Every file in the posted entry's `files` array is included. New workflows retain only the current instruction PDF with both signatures; replaced intermediate forms are not attached or archived. Legacy posted entries retain their original file arrays, including historical/obsolete forms and signature versions. All included checksums are verified, including legacy historical files. The shared archive layout deterministically separates equal filenames; conditional PUT/content comparison protects existing files and retry data. Uploads use the cashbook's real independent file copies, not application-board originals.

A success path/timestamp and append-only `nextcloud_archived` activity commit atomically in the separate job table; posted payment fields and revision are untouched. Failed attempts retain the job and a generic error, and the first failure has a `nextcloud_archive_failed` history entry. The entry view shows queued/paused/retrying/completed status and the resulting internal folder path. Successful archive metadata and job assignment are immutable; only scoped whole-cashbook purge can delete them. The activity actor is the instruction authorizer while the UI labels these automated events as System. Credentials are never in activity details. Nextcloud copies survive local recycle-bin/final deletion.

`cashbook-archive-db.test.ts` covers permissions (including nonowner admin readers), encrypted/retained secrets, no history export, both number variants, all file versions, raw-commit queueing, lock contention, failed uploads/acknowledgements, checksum errors, pause/restore, corrections and unchanged accounting. `cashbook-archive-migration.test.ts` verifies untouched old books/corrections/files, default-disabled behavior and queue creation only for a newly authorized instruction. Browser checks use synthetic users and do not contact a real Nextcloud.


### Resource deletion: admin-only containers and typed names

Financial overviews, application boards and cashbooks expose deletion **only in the admin panel**, never in their settings (including for admins). Finance/cashbook/application-board deletion rechecks the active admin role in `moveToTrash` under the deletion lock. The former finance settings action is removed; the generic board settings action and its legacy form alias reject application boards even for admins. The dedicated admin board action is shared by the Boards and Antragsboards admin tabs. Ownership management remains available in settings with its existing permissions.

Normal boards remain deletable by owners/admins in board settings and by admins in the admin list. Every board/application-board, finance and cashbook deletion first requires `LÖSCHEN`, then the exact, case-sensitive full current name in the warning modal before `Löschen` becomes available. Reopening clears the name input. `DeleteConfirm` forwards both actual inputs; actions pass `boardName`, `financeName` or `cashbookName` to `moveToTrash`, which compares the name against the current locked row after live authorization. Missing, non-string, wrong, case-changed, whitespace-modified and stale names cannot bypass the confirmation through direct action calls. Legacy board form actions read the actual `boardName` form input. The separate inventory tracking-removal flow retains its existing `LÖSCHEN` confirmation and inventory ownership checks.

The 30-day retention, admin-only restoration, `ENDGÜLTIG` purge and all preserved contents remain unchanged. No bearer API/MCP deletion function is introduced. `board-delete-name-db.test.ts`, `finance-delete-name-db.test.ts` and `cashbook-delete-name-db.test.ts` cover current names, authorization and preserved contents; the recycle-bin production browser test checks the admin dialogs, absent settings buttons and normal-owner deletion at desktop/mobile widths.


### Meeting area and inventory deletion with two typed confirmations

Owners/admins delete inventories and meeting areas in their settings using the existing in-app `DeleteConfirm`: first `LÖSCHEN`, then the exact current full name in the warning dialog. Inventory coowners retain equal rights; delegated inventory managers and read/write grants grant no deletion rights. Both actual inputs are checked server-side under the resource lock (`inventoryName` / `areaName`), including stale-name rejection.

Migration `0111_meeting_area_recycle_bin` adds only nullable `meeting_areas.deleted_at` and registers `meeting_area` in the existing 30-day recycle bin. Deletion preserves the area's settings, grants, Word template, sessions, TOPs, histories and documents without changing children. Normal reads and authorization hide all descendants for every user, including admins; database parent guards reject further edits. Admin restoration reactivates the area with exact original contents; independently trashed child sessions/TOPs stay trashed and cannot be restored until the area is active. Final manual/daily purge removes contained sessions/TOPs and local documents/Word template via the scoped purge and durable post-commit file cleanup, while independent personal topics and linked source cards remain. No REST/MCP scope is added. Migration and workflow tests use isolated PostgreSQL databases and synthetic files only.


### Delegated settings rights for meeting areas (migration 0112)

Owners/admins appoint active writers under **Bereichseinstellungen → Verwaltungsrechte vergeben**. `meeting_area_managers` stores separate personal delegations; direct/group write access is still required at every check. Any write grant wins over read grants. Losing write access, leaving a writing group, a trashed group/area or account deactivation suspends the delegation; restored write access reactivates it. Existing areas receive no automatic delegates. The shared candidate/appointment logic in `lib/board-management.ts` and the existing in-app `ManagementGrantSettings` are reused. Only owners/admins can appoint/remove delegates, with current identity/ownership checked under the area lock.

Delegates can change all current area settings: **Allgemein, Tagesordnung, Standard-TOPs, Wordexport, Finanzanträge, Freigaben**, and session board bindings. Session settings also permit reopening closed sessions; source-board permissions stay independent. Settings mutations serialize on the area, then recheck live identity and delegation. Original Word-template inspection/download is available through the session-bound route with the same settings guard. Template-file operations remain outside row locks; revisions and post-commit cleanup remain enforced. Updating settings skips independently trashed sessions.

`requireArea(...,"settings")` / `canConfigureAreaSettings` deliberately remain separate from full `manage`/`canManageMeeting`. Delegation grants no ownership, deletion, appointment rights, confidential-TOP access or confidential session exports. The settings page renders deletion and appointment controls only for owners/admins and contains one deletion section. Individual session settings use the same settings/deletion distinction. No REST/MCP operations or bearer scope are added. The new table participates in the area recycle-bin guards/cascade purge and app refresh notifications.

`meeting-area-management-db.test.ts` covers direct/group grants, all settings groups and original-template download, denied deletion/appointment, independent board rights, self-downgrade, queued-save revocation and recycle-bin restoration. Production browser tests cover owner appointment, delegate settings, absent protected controls, live revocation and admin access on desktop/mobile. The upgrade test verifies all original rows remain unchanged and no delegates are automatically appointed.


### Typed content deletion, card bin and extended confirmations (migration 0113)

Deleting an individual card requires actual `LÖSCHEN` and moves it into **Board → Papierkorb → Gelöschte Karten** for 30 days. Discarding an autosaved new card uses the same typed flow and bin without consuming a request number. Readers can view sanitized bin metadata; current board writers/owners/admins can restore with `WIEDERHERSTELLEN` or purge with `ENDGÜLTIG`. Locked cards remain undeletable for everyone. Inventory tracking cards are still managed through inventory operations.

`cards.deleted_at` preserves identity, status, token, fields, budgets, comments, assignments and attachment records/bytes. Shared visibility filters hide cards and descendants from boards, finance calculations, status tokens, REST, MCP and file downloads; database root/parent guards reject edits to trashed cards/children. Restoring a card preserves its original contents and records an activity event. Independently trashed files stay in the file bin and can be restored after their card returns. Existing parent-board deletion/restoration preserves individual card-bin states; whole-board purge includes card-bin entries and orphaned file-bin content. Daily 30-day cleanup uses the same scoped purge, with file IO only after commit and reference checks protecting independent copies. Board done sweeps/settings skip trashed cards. Nextcloud jobs pause for trashed cards; eligibility excludes them and restoration queues eligible work. No automatic migration of card contents or existing archives takes place.

REST `DELETE /api/v1/cards/{id}` now requires a strict JSON body `{ "confirmation": "LÖSCHEN" }`; MCP `delete_card` requires the same explicit `confirmation` argument. Both use the shared lifecycle and existing live user/write/token/board restrictions. Restore/purge remain session-bound UI actions. The public API adds no operation: deleted status tokens/documents return unavailable.

Inventory item deletion, individual loan deletion, inventory attachment removal (including loan contracts) and meeting-document removal require actual `LÖSCHEN` in their existing in-app flow and server actions, including legacy form aliases. These remain immediate deletions, not new recycle bins. Typed immediate-delete dialogs display the immediate-removal message instead of the generic 30-day text.

Admin account deactivation/reactivation requires exact uppercase `DEAKTIVIEREN` / `REAKTIVIEREN`, retaining live-admin, self-protection, last-admin and session-version rules. Profile certificate and signature-image removal requires `ENTFERNEN`; existing signed documents remain unaffected. Admin inventory publication/hiding requires `ÖFFENTLICH` / `VERBERGEN`, and inclusion/exclusion from the overview requires `EINBEZIEHEN` / `AUSSCHLIESSEN`. Visibility mutations recheck the active admin under the resource lock.

Group deletion and named board/finance/meeting-area template deletion additionally require the exact current full name in the second dialog after `LÖSCHEN`; the shared lifecycle checks it under the row lock. Existing 30-day behavior and template revisions stay intact. Removing stored Word/PDF form templates requires `LÖSCHEN` plus the current filename; removal remains immediate, protected by existing settings rights and revision/row locks. Instantiated copies remain unchanged.

`card-trash-db.test.ts` covers full retention, privacy, scoped rights, frozen cards, REST/MCP confirmation, restoration and expiry/file cleanup. `extended-confirmations-db.test.ts` checks missing/wrong/malformed inputs and current/legacy mutation paths. `card-trash-migration.test.ts` verifies unchanged historical rows. The typed-deletions production browser test drives all new dialog families at desktop/mobile widths with synthetic users/files.


## Ein aktuelles Anweisungsformular

`lib/cashbook/instruction-files.ts` ersetzt ausschließlich Formulare (`form`,
`prepared`, `signed`); Antragskopien und Quittungen bleiben unabhängig davon
erhalten. Signaturaktionen übernehmen Positionen für das zweite Ort-/Datumsfeld.
Nach der ersten Unterschrift enthalten die Metadaten Länge und SHA-256 des exakt
signierten PDF-Präfixes. Wiederholtes Vorbereiten der zweiten Unterschrift baut
aus diesem unveränderten Präfix auf, sodass frühere Ort-/Datumsangaben ersetzt
werden und die erste CMS-Signatur erhalten bleibt. Die zweite Signatur wird
inkrementell angehängt. Offene Altvorgänge mit kompatiblem Formular werden beim nächsten Schritt auf
eine aktuelle Datei reduziert. Enthält eine bereits erstsignierte Altvorlage kein
vorbereitetes zweites Signaturdatumsfeld, muss sie begründet zurückgegeben und
neu erstellt werden; die vorhandene Unterschrift wird nicht still beschädigt. Gebuchte Dateien und vorhandene Nextcloud-Archive
bleiben unverändert. Keine Migration oder neue API-/MCP-Funktion.

Die Workflowprüfung in `tests/cashbook-db.test.ts` kontrolliert konkurrierende
Generierung, physische Entfernung der Zwischenstände, Vorbereitung mit geänderten
Signaturangaben, offene Altvorgänge und beide CMS-Signaturen per OpenSSL.


Kassenbuch-Verlaufsangaben zu Anträgen zeigen die im jeweiligen Ereignis gespeicherte
Antragsnummer statt der internen Karten-ID. Ausgewählte Quittungen erscheinen
zeilenweise mit ihren Dateinamen aus den eigenständigen Kassenbuchkopien, auch
aus früheren Quittungsauswahlen. Vorher/Nachher verwendet jeweils den zugehörigen
Stand; aktuelle Karten- oder Anhangsdaten werden dafür nicht abgefragt. Das gilt
auch für bestehende Ereignisse, ohne diese umzuschreiben. Fehlen bei Altbeständen
Nummer oder Dateiname, wird dies ausdrücklich benannt statt eine interne ID als
Antrags-/Quittungsnummer auszugeben. Kassenbuchrechte bleiben die Zugriffsgrenze.


## Mehrfachunterschriften ohne beschädigte PDF-Revisionen

`signPdf` erkennt vorhandene Signaturwörterbücher und verwendet für weitere
Unterschriften automatisch `signPdfIncremental`. Das gilt über den gemeinsamen
`applyEditsAndSign`-Kern für Kartenanhänge, Inventardateien und Anweisungsformulare
sowie für das Kassenbuch. `lib/pdf-incremental.ts` hängt nur geänderte/neue Objekte
mit korrektem `/Prev` an; bereits signierte Bytes und Signaturwörterbücher dürfen
nicht neu geschrieben werden. Keine Änderung der Zertifikats- oder Zugriffsrechte.

Der Upstream-Platzhalter wird nach Anlage auf einen eindeutigen freien Feldnamen
`Signature1`, `Signature2`, … umbenannt. Die sichtbare Signatur liegt vollständig
im Appearance-Stream des neuen Widgets, einschließlich Unterschriftsbild,
Seitenrotation und CropBox. Signieren zeichnet nicht mehr in bereits signierte
Seiteninhalte. Explizite spätere PDF-Bearbeitungen speichern ebenfalls inkrementell;
sie sind weiterhin inhaltliche Änderungen, die Prüfprogramme entsprechend bewerten
können, keine unveränderte Folgesignatur.

Beim Kassenbuch bleiben nach dem Flatten ausschließlich schreibgeschützte
`OrlinaSecondSignerPlaceDate`-Felder (in älteren Formularen der frühere Name aus `LEGACY_CASHBOOK_SECOND_PLACE_DATE_FIELD`, der weiter erkannt wird) an den vorbereiteten Positionen bestehen.
Überzählige/verwaiste Widget-Verweise des pdf-lib-Flatten werden vor dem ersten
Signieren entfernt. Jedes Datums-Widget ist mit seinem Feldwörterbuch vereinigt;
die serverseitige Vorbereitung ergänzt nur dessen Wert und Appearance. Beim
Neuvorbereiten wird weiterhin vom exakt erstsignierten Präfix ausgegangen.
Der Sign-only-Viewer rendert diese schreibgeschützten Angaben in die Canvas;
er bietet keine PDF-Text- oder Feldbearbeitung an.

Bereits beschädigte signierte PDFs werden nicht nachträglich verändert oder als
repariert ausgegeben. Dafür ist ein unbeschädigtes Ausgangsdokument mit erneuter
Unterschrift nötig. Fehlendes Zertifikatsvertrauen ist von beschädigten
Signaturbytes zu unterscheiden und wird durch diese Änderung nicht umgangen.

Prüfungen: `cashbook-signatures.test.ts` (zwei/drei Signaturen, eigene Contents-Lücke,
eindeutige Felder, unveränderte Seiten), der reale Kassenbuch-Datenbankablauf und
der Produktionsbrowserablauf für Kassenbuch und normale Kartenanhänge. Mit
`ORLINA_SIGNATURE_VALIDATOR_PYTHON` führen sie zusätzlich den unabhängigen
pyHanko-Prüfer aus `tests/helpers/pdf-signature-validation.py` aus: Signaturintegrität,
Revisionsabdeckung und zulässige Folgeänderungen werden offline geprüft.
Nur synthetische Testzertifikate werden dort als vertrauenswürdig gesetzt; dies
ist ausdrücklich keine Vertrauensrichtlinie für produktive Dokumente. Keine neue
Produktionsabhängigkeit und keine Datenbankmigration.


## Verknüpfte Sitzungen, Buchungsbelege und modulare PDF-Reports

Migration `0114_linked_meetings_and_reports.sql` ergänzt eigenständige
`card_meeting_links`, versionierte `meeting_result_protocols`,
`cashbook_supplements`, eine dauerhafte Dokumentenwarteschlange und getrennte
Nachlieferungen für bereits archivierte Vorgänge. Die eingefrorenen Buchungswerte,
Signaturen und ursprünglichen Dateilisten werden nicht umgeschrieben.

Auf Antragsboards ersetzt eine durchsuchbare In-App-Sitzungsauswahl den freien
Datumseingang. Jede Auswahl erfordert aktuellen Board-Schreibzugriff und mindestens
Sitzungsleserecht. Diese ausdrücklich erlaubte, eng begrenzte Automatik legt bei
Bedarf einen als Finanzanträge-TOP markierten Haupt-TOP und den Finanz-Unter-TOP an.
Allgemeine TOP-Schreibrechte werden dadurch nicht vergeben. Vertrauliche Haupt-TOPs
bleiben der Verwaltung vorbehalten. Abgeschlossene Sitzungen müssen vor einer
neuen Einplanung wieder geöffnet werden; vorhandene Finanzanträge können weiter
referenziert werden. Beim Wechsel wird der bisherige offene Finanz-Unter-TOP
zurückgezogen; abgeschlossene historische Tagesordnungen bleiben erhalten.
Konfigurierte Statuswechsel beachten die bisherige Quellspalten- und Sperrlogik.
Die Planung aus dem Sitzungsbereich schreibt dieselbe Kartenverknüpfung. Das alte
Karten-Datumsfeld bleibt für bestehende REST/MCP-Verträge erhalten; neue
Sitzungsverknüpfungen sind ausschließlich sessiongebunden. Gesperrte Kartenwerte
bleiben unverändert, ihre Sitzungszuordnung liegt separat.

Sitzungsschreibende dürfen ein Ergebnisprotokoll als lesbares, unverschlüsseltes
PDF (bis 25 MB) hochladen oder ersetzen, auch nach Sitzungsabschluss. Der Upload
prüft die aktuelle Sitzungsrevision; frühere Versionen bleiben gespeichert.
Der Download prüft aktuelle Sitzungsrechte. Im Kassenbuch hat eine ausdrücklich
manuell ausgewählte Sitzung Vorrang; sonst folgt die Zuordnung dem Antrag.
Nur lesbare Sitzungen werden zur Auswahl angeboten. Fehlen Sitzung oder Protokoll,
erscheinen Hinweise, die keine Buchung blockieren. Eine spätere Auswahl am Antrag
oder ein Protokollupload ergänzt bestehende Buchungen automatisch. Die
Einfüge-Transaktion legt die betreffenden Dokumentenaufträge dauerhaft ab.
Fehlgeschlagene Ergänzungen werden vom Hintergrundlauf erneut versucht.

Protokolle liegen als physisch unabhängige, SHA-256-geprüfte Kopien unter
`cashbooks/<Buch-ID>/protocols/<Sitzung-ID>/<Protokoll-ID>/<SHA256>.pdf`.
Mehrere Vorgänge desselben Kassenbuchs verwenden dieselbe Kassenbuchkopie.
Die Zugriffsgrenze dieser Kopien ist das Kassenbuch; ein später entzogener
Sitzungszugriff entzieht keine bereits übernommenen Buchungsunterlagen.
Neue Versionen und erzeugte Buchungsbelege stehen in `cashbook_supplements`;
frühere Stände bleiben nachvollziehbar. Dateivorbereitung und Kopieren finden
außerhalb von DB-Zeilensperren statt; Auftrags-, Vorgangs- und Ergänzungsrevision
verhindern die Veröffentlichung veralteter Stände. Papierkorbbereinigung beachtet
auch die ergänzenden Dateien und ihre weiterhin bestehenden Referenzen.

Ein Buchungsbeleg wird für jede verbindliche, datierte Buchung einschließlich
Korrektur erzeugt. Er enthält Buchungsnummer, Buchungstag, Betrag, Haushaltstitel,
Antrags-/Geschäftsbedarfsnummer, Zahlungsempfänger, Bankdaten, Zweck,
Sitzung, Korrekturbezug/-grund, Anweisungs-/Unterschriftsmetadaten und Unterlagen.
Ohne Buchungstag gibt es keinen Beleg und keine neue Nextcloud-Archivierung. Der Beleg ist ein einseitiges Dokument; seine Layout-Version (`VOUCHER_LAYOUT`) gehört zum Beleg-Schlüssel. Migration `0117_voucher_layout_refresh` reiht alle gebuchten, datierten Vorgänge aktiver Kassenbücher einmalig ein: Der Dokument-Worker erzeugt den neuen Beleg, frühere Belege bleiben als frühere Stände erhalten, archivierte Originalbuchungen erhalten ihn als Nextcloud-Nachlieferung. Buchungswerte, Signaturen und vorhandene Dateien bleiben unverändert.
Die Erstarchivierung einer Anweisung enthält den Beleg. Später ergänzte Protokolle,
Anlagen und aktualisierte Belege werden separat in denselben Archivordner geliefert;
bereits erfolgreiche Archivvermerke und entfernte Dateien bleiben unverändert.
Korrekturbuchungen erhalten weiterhin keine Büroaufgabe oder eigene
Nextcloud-Erstarchivierung. Im lokalen Demo-Stack ist Nextcloud nicht eingerichtet.

`/intern/kassenbuch/[id]/buchungstage` ist eine eigene Seite mit ausschließlich
verbindlichen Buchungen ohne Buchungstag. Schreibende tragen dort mit dem
In-App-DatePicker Datum und ausdrückliche Bestätigung pro Zeile ein. Auch im
Buchungsvorgang folgt nach der Datumsauswahl ein eigener In-App-Bestätigungsdialog
mit Buchungsnummer, gewähltem Datum und Hinweis auf die Unveränderlichkeit. Erst
„Buchungstag speichern“ führt den Schreibvorgang aus; Abbrechen erlaubt die erneute
Datumsauswahl, ohne bereits zu speichern. Fehler bleiben im Bestätigungsdialog sichtbar. Die Hauptansicht
zeigt auch erledigte Anweisungen; die frühere Spalte „Korrektur“ heißt „Buchungsstand“.
Die Sitzung erscheint in der Buchungstabelle, den Details und im Buchungsbeleg.

Jedes Kassenbuch besitzt ein eigenes Kalenderjahr (`cashbooks.year`, 1900–9998).
Beim Anlegen und in den Einstellungen kann es vor der ersten verbindlichen Buchung
gewählt werden; danach bleibt es unveränderlich. Datumsauswahl, Server-Validierung
und Datenbank-Trigger erlauben ausschließlich Buchungstage vom 01.01. bis 31.12.
dieses Jahres. Das Erfassungsdatum ist unabhängig: Auch am 02.01.2027 ist der
30.12.2026 im Kassenbuch 2026 zulässig. Die In-App-Kalender begrenzen die Navigation
und deaktivieren „Heute“, wenn es außerhalb des Kassenbuchjahrs liegt.
Der optionale Jahresbestandteil der Buchungs-/Geschäftsbedarfsnummer wird aus dem
Kassenbuchjahr übernommen; bestehende Nummern bleiben unverändert.
Migration `0116_cashbook_calendar_year` leitet das Jahr vorhandener Bücher zuerst
aus ihren Buchungstagen, dann aus der konfigurierten Buchungsnummer und sonst aus
dem Erstellungsjahr (Berlin) ab. Sie erhält auch Bücher im Papierkorb und verändert
keine Buchungen oder Signaturen. Bestehende mehrjährige Bücher brechen das Update
mit einem Klärungshinweis ab, statt Buchungswerte umzuschreiben.

`/intern/kassenbuch/[id]/report` übernimmt das Kassenbuchjahr ohne Jahresabfrage und
konfiguriert Monats- oder Jahresauswertung und fünf einzeln
wählbare, frei sortierbare Module: Buchungstabelle, Ausgaben je Haushaltstitel,
HHP-Stand, Buchungsvorgänge und Ergebnisprotokolle. Ein PDF ist über die
untergeordnete sessiongebundene `/pdf`-Route erhältlich. Jeder Abschnitt hat ein
Deckblatt; Abschnitte, einzelne Vorgänge und Dokumente haben PDF-Lesezeichen.
Belege erscheinen je Vorgang vor den übrigen Unterlagen. Protokolle stehen
getrennt und dedupliziert je Sitzung an ihrer frei wählbaren Abschnittsposition.

Ausschließlich der Buchungstag bestimmt den Zeitraum. Eine im März angelegte und
im April datierte Buchung steht nur im April und erzeugt im März keinen Hinweis.
Die Buchungstabelle zeigt alle datierten Original-/Korrekturstände des Zeitraums.
Hinweise am Tabellenende nennen ausschließlich im Zeitraum angelegte, weiterhin
undatierte verbindliche Buchungen; Erstellzeiten werden in Europe/Berlin zugeordnet.
Der Jahresreport nennt alle noch undatierten Buchungen des Kassenbuchs, einschließlich
später angelegter Nachträge. Ein abweichendes Jahr im Exportaufruf wird abgewiesen.
Summen und Diagramme lösen Korrekturketten global auf und verwenden nur den aktuell
letzten Stand. Der HHP-Verbrauch ist vom Jahresbeginn bis Monats-/Jahresende
kumuliert, ausschließlich aus datierten Buchungen. Der auswählbare HHP stammt aus
einer aktuell lesbaren, mit dem Kassenbuch verbundenen Finanzübersicht.
Geplante/offene Anträge fließen nicht in den Verbrauch ein. Verteilungsdiagramme
zeigen Titelanteile; Verbrauchsbalken vergleichen Ansatz und Ausgaben mit einer
als Orientierung gekennzeichneten linearen Zeitmarke (Juni: 50 %).
Der HHP-Ansatz ist der aktuelle Planstand, kein historischer Plan-Snapshot.

`/intern/sitzungen/[id]/antragsexport` bietet Finanzanträge sowie optional das
aktuelle Ergebnisprotokoll in frei wählbarer Reihenfolge. Nur aktuell zugängliche,
eingeplante/behandelte Finanz-TOPs werden in Tagesordnungsreihenfolge exportiert.
`/finanzen/[id]/antragsexport` exportiert alle Anträge der Finanz-Antragsübersicht.
Beide verwenden Live-Dateien aus dem Antragsboard: Übersicht pro Antrag,
Finanzantrag, Anlage A, Anlage B, Studierendenausweis. Bilder werden als PDF-Seiten
aufgenommen. Board- und Dateifeldrechte werden für die exportierende Person erneut
geprüft. Fehlende Quellrechte erlauben keinen Dateizugriff. Diese Exporte erstellen
keine Kassenbuchkopien. Originaldateien und Originalsignaturen bleiben erhalten;
zusammengeführte PDFs sind Darstellungsexporte. Die vorhandenen Tabellen-/Excel-
Exporte bleiben verfügbar. Es gibt keine neuen Bearer-/MCP-Scopes.

Prüfungen: `tests/report-period.test.ts`, `tests/cashbook-reports-db.test.ts`,
`tests/cashbook-archive-db.test.ts` sowie die bestehenden Kassenbuch-, Sitzungs-
und Exportregressionen. `scripts/seed-showcase.ts` läuft ausschließlich auf
`orlina_local_test` im lokalen Docker-Stack und erzeugt 48 fiktive Anträge mit
PDFs, zwölf Sitzungen, einen HHP, gebuchte/offene Vorgänge, eine Korrektur und
Entwürfe. Es simuliert keine echten Unterschriften. Der Seed ergänzt seine eigenen
Demo-Ressourcen idempotent und verwendet keine produktiven Daten.

## Antragsportal für Finanzanträge (Migrationen 0121–0122)

Vollständiger Entwurf und Entscheidungen: `docs/ANTRAGSPORTAL_PLAN.md`. Fachlogik in
`lib/application-portal/`, Pflichtspalten in `lib/application-board-roles.ts`,
Siegel in `lib/seal.ts`.

**Pflichtspalten auf Antragsboards (0121).** Sperrspalte(n) (mind. eine), „Abgelehnt“
(selbst Sperrspalte), „Zurückgezogen“ (`boards.withdrawn_status_id`, weder Sperr-,
Änderungs-, Nachreichungs- noch Quittungsspalte), „Verfallen“, „Zahlungen
abgeschlossen“ sowie bei aktivem Quittungsbereich Quittungsquelle(n) und -ziel. Die
vier Abschlussspalten sind paarweise verschieden. Optional sind Änderungsspalten
(`board_statuses.allows_amendment`, keine Sperr- oder Abschlussspalten; die
Nachreichungsspalte zählt automatisch dazu). `applicationRoleIssues` ist die eine
Prüfung für Einstellungen („Pflichtspalten“), Erstell-Dialog, Portal-Routing,
Rückzug, Änderung und Jahresabschluss. Ein DB-Trigger verhindert das Löschen einer
Spalte mit Pflichtrolle; Rollen sind änderbar, aber nie leer (auch Quittungsquelle und
-ziel). Board-Vorlagen tragen Rollen (`board_template_statuses.role`, Flags); der
Erstell-Dialog für Antragsboards verlangt die vollständige Zuordnung. Antragsboards
haben keinen eigenen Bereich „Trigger-Spalten“ mehr: Quittungsquellen und -ziel, die
optionale Nachreichungsspalte und deren automatische Zuweisungen stehen unter
„Pflichtspalten“ und werden mit allen übrigen Rollen gemeinsam geprüft und gespeichert
(`saveLockColumnsAction`). Normale Boards behalten „Trigger-Spalten“ (Nachreichung,
Rückmeldung, Done-Spalte). Bestandsboards
erhalten keine automatische Zuordnung, nur einen Hinweis. Zurückgezogen zählt wie
Abgelehnt/Verfallen nicht in Live-Ausgaben, gilt als vierte Abschlussspalte im
Jahresabschluss/Übertrag und ist bei Kassenbuchbuchungen als Ziel gesperrt.

**Assistent und Entwürfe.** Ist das Modul „Finanzanträge-Formular“ aktiv, zeigt `/`
die Kacheln „Neuen Antrag stellen“/„Antragsentwurf fortsetzen“. Der Entwurf entsteht
mit dem Ausweis-Upload (`application_drafts`, nur `token_hash`, Revision, 30 Tage ab
letzter Änderung, höchstens 20 neue Entwürfe pro Client und Tag, Honeypot/Zeitfalle).
`/antrag/entwurf/{token}` ist der Entwurfslink; das Entwurfslink-PDF wird nie per
Mail verschickt. Schritte: Ausweis · Angaben zu dir (Name, E-Mail,
Standort; kein Studiengang) · Veranstaltung (Titel, Datum, Ort, Teilnehmerzahl, Beschreibung) ·
Kostenaufstellung (Gegenstand + Betrag, max. 50) · Kauf auf Rechnung · Anlage A
(Produktlink Pflicht, ab `locations.offer_threshold_cents` zwei Vergleichsangebote mit
Link und Preis, Begründung bei günstigerem Angebot) · Kauf auf Quittung · Anlage B
(Kontoinhaber, SEPA-IBAN, Bank, Begründung) · Gesamtübersicht · PDF-Vorschau ·
Versicherung + „Verbindlich einreichen“. `lib/application-portal/model.ts` enthält die
gemeinsame Validierung für Browser und Server. Der Erklärungstext ist versioniert
(`application_settings`); ein Absatz „[Anlage B] …“ erscheint nur mit Quittungskäufen.
Die Einreichung prüft Revision, Daten-Hash der zuletzt gespeicherten Fassung und
Erklärungsversion. Erst beim verbindlichen Einreichen laufen Namen, Titel und Freitexte durch die gemeinsame Eingangsbereinigung (`sanitizeDraftForSubmission`, `lib/text.ts`); das automatische Speichern verändert Eingaben während des Tippens nicht. Der alte Upload-Weg des Finanzmoduls ist entfernt:
`listPublicLocations()` liefert Finanzmodul-Standorte nur mit `includeFinance`
(Portal), `submitPublicApplication` und die öffentliche API weisen sie ab.

**Antrags-PDF und Siegel.** Nach dem Commit rendert Chromium den gebündelten
Finanzantrag (Antrag, Gesamtübersicht, Anlage A, Anlage B, Erklärung, Ausweis-Hash,
Bestätigungsvermerk); `application_pdf_jobs` wiederholt Fehlschläge. Das aktive
Siegelzertifikat (`seal_certificates`, erzeugt oder hochgeladen, ASCII-Name, genau eins
aktiv, frühere bleiben, Kompromittiert-Markierung) setzt eine Zertifizierungssignatur
ohne erlaubte Änderungen (DocMDP P=1). Das PDF liegt als `finance_request` und ist per
Trigger unveränderlich, unlöschbar und nicht editierbar (auch nicht über den
PDF-Editor); erlaubt ist nur der Artwechsel zu `previous_version`. Fassungen
(`application_versions`) und Positionen (`application_items`) sind unveränderlich bis
auf `approved_cents` (folgt der Kartensperre) und die PDF-Verarbeitung. Downloads prüfen
die gespeicherte SHA-256. Neues Kartenfeld `event_date` (Veranstaltungsdatum).

**Interne Bearbeitung.** Auf Portal-Karten (mindestens eine Antragsfassung) sind Titel,
Antragsteller, E-Mail, Veranstaltungsdatum und beantragter Betrag intern nicht änderbar:
Sie stammen aus dem Antrag und ändern sich nur mit einer neuen Fassung. Der Bereich
„Felder“ zeigt dort nur die internen Arbeitsfelder nach Kartenfelder-Einstellung und den
Hinweis für den Antragsteller; Web-Speichern, Haushaltspositionen und REST/MCP-PATCH
weisen Änderungen ab (`lib/application-portal/locked-fields.ts`). Manuell angelegte
Karten behalten alle Felder. Auf jedem Antragsboard sind diese vier Kartenfelder (Antragsteller,
E-Mail, Veranstaltungsdatum, beantragter Betrag) fest aktiv und in „Kartenfelder“ nicht
abschaltbar (`APPLICATION_BOARD_CARD_FIELD_KEYS`, gemeinsame Sperre mit dem Standort-Routing);
Migration 0123 hat sie auf offenen Antragsboards aktiviert. Der beantragte Betrag bleibt als
automatische Summe für Board-Tabelle, Finanz-Unter-TOPs, Beschlussvorlage und Antragsdeckblatt. Kartendetails zeigen „Antragsinformationen“ (verknüpfte Ersatzanträge nur bei Lesezugriff auf deren Board) mit genehmigten
Beträgen je Position („Alle beantragten übernehmen“ füllt leere Felder, überschreibt
nur nach Rückfrage), Anlagen A/B, Fassungen samt Siegelstatus und den Bereich
„Antragsbescheid“. Die Einplanung zeigt „Genehmigt gesamt“ neben „Eingeplant gesamt“
und markiert Abweichungen rot, ohne sie zu verhindern. „Antrag annehmen“/„Antrag
ablehnen“ erzeugt den Slot `decision` (`<Nr>_Antragsannahme.pdf` bzw.
`<Nr>_Antragsablehnung.pdf`; Annahme mit Tabellen, Ablehnung nur Text und Hinweis);
Ersetzen löscht den alten Bescheid endgültig mit Aktivitätseintrag. Der Bescheid ist
nur signierbar (Viewer `signOnly`, serverseitig erzwungen) und gilt als veraltet, wenn
sich Entscheidung, Fassung, genehmigte Beträge oder Hinweis ändern
(`decision_data_hash`). `lockApplicationCard` verlangt für Portal-Karten ein fertiges
Antrags-PDF und einen aktuellen Bescheid; ohne Signatur nur mit ausdrücklicher
Bestätigung (UI-Dialog, REST/MCP `acknowledgeUnsigned: true`). `decision_hashes`
speichert Prüfsummen nach Erzeugen, Signatur und Sperre.

**Öffentliche Sicht.** Die Startseite des Portals verlinkt zusätzlich auf `/antragssiegel`
(„Antrag oder Bescheid prüfen“, auch wenn gerade keine Antragstellung möglich ist). Die
Statusseite zeigt eingereichte Angaben (vom Antragsteller nur den Namen, keine E-Mail; IBAN gekürzt),
Antrags-PDF und frühere Fassungen als „veraltet“; genehmigte Beträge und den Bescheid
erst nach der Kartensperre. Die öffentliche Status-API bleibt unverändert.

**Änderung, Rückzug, Neu stellen.** In Änderungsspalten (nicht gesperrt, nicht
zurückgezogen, höchstens 10 Fassungen) reicht „Änderung einreichen“ über einen
vorausgefüllten Entwurf eine neue Fassung ein: altes PDF → `previous_version`,
Kartenfelder auf den neuen Stand, genehmigte Beträge leer, Bescheid veraltet,
Kennzeichnung „Neue Fassung“ bis „gesehen“, in der Nachreichungsspalte zusätzlich
`resubmitted_at` und Nachreichungs-Trigger. Eine neue Fassung bleibt beim Gremium: Der
Entwurf bietet nur Standorte desselben Antragsboards an, die Einreichung prüft das unter
Kartensperre erneut und übernimmt den Standort in `cards.location_id`. Rückzug ist bis
zur Kartensperre möglich und wie Änderung/Neu stellen nur für Anträge mit Portal-Fassung
(`withdrawn_at`, freiwillige Begründung, keine Reaktivierung, keine Uploads mehr). Die
Karte ist rot markiert, bis sie in die Zurückgezogen-Spalte verschoben wird. Offene,
unbehandelte Finanz-Unter-TOPs offener Sitzungen werden dabei auf „Zurückgezogen“
gesetzt (neunter Automatismus; abgeschlossene Sitzungen und behandelte TOPs bleiben).
„Zurückziehen und neuen Antrag mit diesen Daten anlegen“ zieht den alten Antrag erst
mit der verbindlichen Einreichung des neuen zurück (`application_replacements`); ist der
alte inzwischen gesperrt oder zurückgezogen, wird die Einreichung abgewiesen. Wie E-Mail
und IBAN wird auch der Studierendenausweis für einen Ersatzantrag nie aus dem alten Antrag
kopiert (er kann auf ein anderes Antragsboard wechseln), sondern neu hochgeladen.

**Prüfen, Kassenbuch, Exporte.** `/antragssiegel` zeigt Fingerabdrücke und prüft
hochgeladene PDFs nur im Arbeitsspeicher (echt / echter Bescheid gesperrter Karten /
verändert per Präfix-Prüfsumme / nicht bekannt). Stammt das Siegel eines echten Antrags von einem
inzwischen als kompromittiert markierten Zertifikat, zeigen öffentliche und interne Prüfung
sowie die Fassungsliste auf der Karte einen Hinweis; maßgeblich bleibt die gespeicherte
Prüfsumme. Bewusst so: Ohne aktives Zertifikat werden neue Anträge ungesiegelt angenommen. Admin → Siegel erklärt aufklappbar, dass die Markierung nur bei möglichem Schlüsselverlust gedacht ist (normaler Wechsel = neues Zertifikat) und vorher ein neues Zertifikat aktiv sein sollte. Intern: „Datei prüfen“
(`/intern/datei-pruefen`) mit Kartenlink bei Board-Lesezugriff. Das Kassenbuch kopiert
den Bescheid gesperrter Karten mit (`cashbooks/<Buch>/decisions/…`); „Überweisungsdaten
aus Anlage B übernehmen“ füllt nur Kontoinhaber, IBAN und Bank. Exporte/Reports:
Antragsdeckblatt → Bescheid → Antrag; im Kassenbuch-Report steht der Buchungsbeleg
davor; ungesperrte Bescheide sind als Entwurf gekennzeichnet. REST/MCP liefern weder
Bescheid noch frühere Fassungen, Positionen oder Portal-Daten.

Prüfungen: `tests/application-portal-db.test.ts`, `tests/application-portal-review-db.test.ts`,
`tests/application-portal-seal-db.test.ts` (optional pyHanko über
`ORLINA_SIGNATURE_VALIDATOR_PYTHON`, nur synthetische Zertifikate).

### Haushaltstitel je Antragsposition (Migration 0131)

Portal-Anträge planen Konto und Haushaltstitel **je Position** statt pauschal je Antrag; Antragsteller dürfen die Titel sehen. Gespeichert wird weiterhin in `card_budget_plans.allocations`; eine Positionszeile trägt zusätzlich `itemId` (`application_items.id` der aktuellen Fassung, `lib/application-portal/item-plan.ts`) und optional `davonId` (`finance_plan_items.id`), sofern der gewählte Haushaltstitel im Haushaltsplan mehrere davon-Positionen besitzt (wählbar sowohl bei Portal-Anträgen als auch im pauschalen Planeditor; Validierung mit historischer Beibehaltung in `lib/budget-title-catalog.ts`). Der eingeplante Betrag einer Position ist ihr genehmigter, sonst ihr beantragter Betrag; ein DB-Trigger gleicht ihn bei Änderung des genehmigten Betrags ohne neue Revision an. Ein weiterer Trigger erlaubt nur Positionen derselben Karte, je Position höchstens eine Zeile. Finanzauswertung, Kassenbuch, Sitzungsvariablen und Korrekturen lesen die Zeilen unverändert. `writeBudgetPlan` erzwingt Positionsbezug und Betrag; REST/MCP kennen `itemId` nicht und übernehmen den Bezug aus dem gespeicherten Stand (gleicher Inhalt, sonst gleiche Stelle). Unveränderte Einplanungen werden abgewiesen. Bei einer neuen Fassung wandern Konto und Titel (inkl. `davonId`) auf Positionen mit gleicher Anlage, Bezeichnung und gleichem Produktnamen; andere Positionszeilen entfallen, Revision und Aktivität werden fortgeschrieben. Die Migration verknüpft bestehende Einplanungen nur bei exakter Entsprechung (Anzahl, Reihenfolge, Betrag), auch auf gesperrten Karten (nur der Positionsbezug wird ergänzt). Manuelle Karten behalten den pauschalen Editor; bisherige pauschale Zeilen auf Portal-Karten bleiben sichtbar und können entfernt werden. Gesperrte Karten ändern Konto/Titel nur per begründetem Korrektureintrag mit BESTÄTIGEN.

### Kassenbuch-Anweisungsanordnung & Konten-IBAN (Migration `0133_account_iban`)

Die Anweisungsanordnung im Kassenbuch wird direkt von Orlina erzeugt (`lib/cashbook/instruction-pdf.ts`, einheitliches Orlina-Brieflayout mit optionalem Instanz-Logo); der manuelle Upload einer PDF-Vorlage samt Feldzuordnung in den Kassenbuch-Einstellungen entfällt. Enthalten sind Überschrift „Anweisungsanordnung“, Anweisungstext an die Bürokraft mit Kontoname, „Informationen zur Überweisung“ (Betrag, An/Kontoinhaber, IBAN, Bank, Vom Konto mit Name + Konten-IBAN, Verwendungszweck) sowie zwei Unterschriftsbereiche (Ort, Datum und Unterschrift für sachliche Richtigkeit / zuständige Sprecher*in und rechnerische Richtigkeit / zuständige Finanzreferent*in). Das Ort-/Datumsfeld der zweiten Unterschrift wird als schreibgeschütztes AcroForm-Feld (`OrlinaSecondSignerPlaceDate`) auf die erzeugte Seite gesetzt, sodass beide kryptografischen Signaturen weiterhin gültig bleiben. Konten erhalten in `/admin/accounts` eine Pflicht-IBAN (`accounts.iban`, Migration `0133`; Bestandskonten bleiben `NULL` und können nachgetragen werden).

### Ein-Klick-Signaturfelder in erzeugten Formularen

Von Orlina erzeugte signierbare Formulare (Kassenbuch-Anweisungsanordnung mit Feldern `speaker`/`finance` und Antragsbescheid mit Feld `committee`) betten ihre einheitlichen Signaturbereiche als normierte Koordinaten im PDF-Info-Feld `OrlinaSignatureSlots` ein (`lib/pdf-signature-slots.ts`, `lib/pdf-render/signature-slots.ts`). `PdfEditor` liest diese beim Öffnen aus den PDF-Metadaten, blendet bereits durch `/Sig`-Annotationen belegte Felder aus und zeigt offene Felder als anklickbare Signaturbereiche an (im Kassenbuch per `activeSignatureSlotId` gezielt für die aktuell unterschreibende Rolle). Ein Klick übernimmt exakt die einheitliche Feldgröße und -position; der „Signieren“-Button in der Werkzeugleiste bleibt für Sonderfälle (freies Aufziehen) zusätzlich erhalten.

Antragstellende sehen auf der Statusseite je Position Titelnummer und Bezeichnung (ohne Konto) und den Hinweis „Gegenstände aus verschiedenen Haushaltstiteln dürfen niemals auf derselben Quittung stehen.“, ebenso im Assistenten beim Kauf auf Quittung, beim Quittungsupload und in der Antragsannahme (Spalte Haushaltstitel). Der Bescheid-Fingerabdruck einer Annahme enthält die Titel; eine Titeländerung macht den Bescheid veraltet. Der Bescheid gesperrter Karten gilt nie als veraltet. Öffentliche Status-API und REST/MCP-Verträge bleiben unverändert.

### Reste-Hinweis, Quittungen je Antragsgegenstand und Einplanungswarnungen (Migrationen 0134–0135)

**Reste-Hinweis.** `REMAINDER_NOTICE` (`lib/application-portal/model.ts`) steht rot und fett direkt vor der Bestätigung „Verbindlich einreichen“, im Antrags-PDF unter der Erklärung und in der Antragsannahme unter der Gesamtübersicht. Fester Text, unabhängig vom versionierten Erklärungstext; ändert weder Erklärungsversion noch Bescheid-Fingerabdruck.

**Quittungen je Antragsgegenstand.** `attachment_items` (Anhang, Position, Karte; Trigger: Quittung und Position gehören zur selben Karte; Haushaltsjahr-Sperre; Live-Trigger) ordnet Quittungen Positionen der aktuellen Fassung zu (`lib/application-portal/receipt-items.ts`). Beim öffentlichen Quittungsupload eines Portal-Antrags wählen Antragstellende vorher mindestens einen Gegenstand (Anlage B, ohne solche alle Positionen; mehrere möglich); die Auswahl gilt je Datei zum Zeitpunkt des Hinzufügens und wird serverseitig unter Kartensperre geprüft. Intern ändern Board-Schreibende die Zuordnung im Quittungsbereich, auch auf gesperrten Karten (die Tabelle unterliegt keiner Kartensperre; Aktivität `receipt_items`). Neue Fassungen übertragen Zuordnungen wie die Einplanung (gleiche Anlage, Bezeichnung, Produktname), sonst entfallen sie. Quittungen ohne Portal-Fassung, interne Uploads sowie REST/MCP brauchen keine Zuordnung; die APIs geben sie nicht aus.

**Einplanungswarnungen.** Vor dem Speichern einer Einplanung (pauschaler Editor, Positionseinplanung, Korrektureinträge) prüft `checkBudgetPlanAction` → `budgetPlanWarnings` (`lib/budget-plan-warnings.ts`) je Konto die kontobasierte Finanzübersicht des Plan-Jahres: **Überplanung**, wenn Live-Ausgaben (Buchungen + alle offenen Einplanungen) nach der Einplanung den wirksamen Ansatz des Titels übersteigen; **Überbuchung**, wenn bereits gebuchte Ausgaben zuzüglich des noch offenen Betrags dieser Einplanung ihn übersteigen; mildere Stufe **Restbetrag unterschritten**, wenn der Ansatz eingehalten wird, die Live-Ausgaben danach aber in den Restbetrag zum Jahresende hineinreichen (frei verfügbar = Ansatz − Live-Ausgaben − Restbetrag < 0). Sortierung Überbuchung vor Überplanung vor Restbetrag; Text, Farbe und Bestätigungsbutton richten sich nach der schwersten Stufe. Geprüft werden nur Titel, deren offener Betrag durch die Änderung wächst; Anträge in Abschlussspalten und bisherige Übersichten (`legacy_sources`) nicht. Der Dialog „Möchtest du das sicher einplanen?“ bietet „Trotzdem einplanen“ (speichert normal) oder „Abbrechen“; er blockiert nie. Hinweise und Beträge nur mit Lesezugriff auf die Finanzübersicht; ohne ihn erscheinen keine Hinweise, da schon die Einstufung den Spielraum verriete. Geprüft werden nur aktive Konten, die der gemeinsame Writer für das Board annähme (Board-Auswahl, sonst Konten des Haushaltsjahres, sonst alle; bereits gespeicherte Konten der Einplanung bleiben zulässig); die Prüfung ist auf 20 je Person und Minute bzw. 200 je Stunde begrenzt, danach erscheinen keine Warnungen. `writeBudgetPlan`, REST und MCP bleiben unverändert.

**Verwendungszweck.** Standardvorlage `{{purpose}} {{number}} / HT{{budgetTitle}}`; Migration 0134 stellt offene Kassenbücher mit unveränderter alter Standardvorlage um. `renderPurpose` entfernt Schrägstriche ohne Inhalt auf einer Seite. Erzeugte Formulare und Buchungen bleiben unverändert.

Prüfung: `tests/receipt-items-plan-warnings-db.test.ts`, `tests/cashbook-validation.test.ts`.

**Kartenansicht:** Antragsinhalt bzw. Kartenfelder links in voller Breite, rechts (nicht sticky) Status, Sitzung, Herkunft, bei Portal-Anträgen interne Felder und Fassungen sowie Buchungen; darunter getrennt Anhänge/Quittungen, Kommentare/Aktivitätsverlauf mit Dateiprotokoll und Gefahrenzone. Prüfung: `tests/application-item-plan.test.ts`, `tests/application-item-planning-db.test.ts`.

## Beschlussregister (Migration 0124)

Fachlogik in `lib/resolutions/` (`access.ts`, `service.ts`, `query.ts`, `numbering.ts`, `hosts.ts`). Tabellen: `resolution_settings` (Singleton: `public_enabled`), `resolution_registers` (Unterregister mit Nummernformat und Zähler), `resolution_register_access` (Person/Gruppe, read/write), `resolutions`, `resolution_activity`.

**Rechte.** Nur aktive Admins legen Unterregister an, benennen, sortieren und löschen sie, legen das Nummernformat fest und vergeben Freigaben (ausschließlich unter `/admin/beschlussregister`; Server prüft die Rolle erneut). Freigaben wirken wie bei Boards: direkte und Gruppenfreigaben, höchste gewinnt, gelöschte Gruppen zählen nicht. **Lesend** sieht alle Beschlüsse des Unterregisters einschließlich nicht öffentlicher und interner Notizen; **schreibend** legt zusätzlich an, bearbeitet, setzt außer Kraft/wieder in Kraft und löscht (Papierkorb). Admins haben überall Schreibrecht. Es gibt keine Eigentümer und keine delegierte Verwaltung. Das interne Gesamtregister sieht jede angemeldete Person: alle öffentlichen Beschlüsse (auch wenn die öffentliche Seite ausgeschaltet ist) und zusätzlich die nicht öffentlichen Beschlüsse der Unterregister mit eigener Lese- oder Schreibfreigabe (Admins: alle), gekennzeichnet als „Nicht öffentlich“ und mit Sichtbarkeitsfilter; diese verlinken auf die interne Beschlussseite. Keine REST-/MCP-/öffentliche-API-Funktionen.

**Öffentlichkeit.** Der Admin-Schalter (Eingabe `ÖFFENTLICH` / `VERBERGEN`) zeigt `/beschlussregister`, den Eintrag „Beschlüsse“ in der öffentlichen Navigation und die Kachel im Antragsportal; ausgeschaltet liefern die öffentlichen Seiten 404. Öffentlich sind nur Beschlüsse mit `is_public` aus nicht gelöschten Unterregistern, ohne interne Notiz und ohne Sitzungsverknüpfung (nur die gespeicherte Sitzungsangabe). Ohne Unterregister erscheint „Aktuell sind keine Beschlüsse veröffentlicht“.

**Beschlussnummer.** Je Unterregister: Präfix, Trennzeichen, Stellenzahl (0–12), Kürzel, nächste Zahl; Format `[Präfix, Zahl mit führenden Nullen, Kürzel]` ohne leere Teile, verbunden mit dem Trennzeichen (z. B. `Beschluss-0001-KÖT`, Umlaute erlaubt). Vergabe beim Anlegen unter Zeilensperre des Unterregisters; bereits belegte Nummern werden übersprungen (eindeutig je Unterregister per Index). Formatänderungen gelten ab dem nächsten Beschluss; ein Trigger verhindert Änderungen an Nummer und Unterregister vergebener Beschlüsse. Gelöschte Beschlüsse geben ihre Nummer nicht frei.

**Beschluss.** Titel, Beschlusstext, Beschlussdatum, Sitzung, Abstimmung (dafür/dagegen/Enthaltungen), „In Kraft ab“, „Außer Kraft ab“ mit optionalem öffentlichem Hinweis, öffentlich ja/nein, interne Notiz, Revision. Sitzung: Auswahl aus Sitzungen mit eigenem Lesezugriff (gespeichert als `meeting_id` plus Anzeigetext „Bereich · Titel · Datum“ zum Auswahlzeitpunkt) oder freie Angabe; eine bestehende, für die bearbeitende Person nicht lesbare Verknüpfung bleibt unverändert erhalten. Die Auswahl übernimmt das Sitzungsdatum als Beschlussdatum, wenn noch keines eingetragen ist. Alle Daten trägt die Person ein, nichts wird automatisch gesetzt. Gültigkeit nach Datum (Europe/Berlin): außer Kraft, sobald „Außer Kraft ab“ erreicht ist; davor „Außer Kraft ab …“; vor „In Kraft ab“ „In Kraft ab …“. Filter: „In Kraft“ (Standard, alles noch nicht außer Kraft Getretene), „Außer Kraft“ und „Alle“. Jede Änderung schreibt einen Verlaufseintrag.

**Suche/Filter.** GET-Parameter (`q`, `status`, `rf`+`r` für Unterregister, `jahr`, `sort`, intern zusätzlich `sichtbarkeit`, `seite`), 25 je Seite; dieselbe Abfrage für öffentliche Seite, internes Gesamtregister und Unterregister.

**Papierkorb.** `resolution_register` (nur Admin, `LÖSCHEN` + exakter Name) samt Beschlüssen und Freigaben; `resolution` (Schreibrecht, `LÖSCHEN`). 30 Tage, Wiederherstellung durch Admins im globalen Papierkorb; ein Beschluss nur bei aktivem Unterregister. DB-Trigger sperren Inhalte gelöschter Register/Beschlüsse; die endgültige Löschung eines Registers schließt einzeln gelöschte Beschlüsse mit ab.

**Domain.** Optional `RESOLUTIONS_BASE_URL` (eigene Origin, z. B. `https://beschlussregister.example.org`). `middleware.ts` leitet dann per GET: „/“ dieser Domain → `/beschlussregister`, Portalpfade (`/antrag`, `/status`, `/feedback`, `/inventar`, `/antragssiegel`) dort → `PUBLIC_BASE_URL`, `/beschlussregister` der Portal-Domain → Register-Domain. Links „Beschlüsse“/„Antrag stellen“ verwenden `resolutionsHref`/`portalHref`. Ohne Wert liegt alles unter einer Origin. Der lokale Docker-Stack verwendet `antrag.localhost:3010` und `beschlussregister.localhost:3010` (Next.js schreibt Weiterleitungen auf den eigenen `localhost`-Host um; deshalb getrennte Hostnamen). nginx-Beispiel: `deploy/nginx.conf.example`.

Prüfung: `tests/resolution-register-db.test.ts` (isolierte Testdatenbank).

## Sicherheits-Härtung (Audit Runde 1, Migrationen 0138–0139)

Ergänzt die obigen Abschnitte; bei Widerspruch gilt diese Beschreibung.

- **Systemkonto:** `users_system_inactive_check` (Migration 0138) erzwingt `role='user'` und `is_active=false` für `is_system`. Rollen- und Aktivierungsaktionen weisen das Systemkonto ab; Admin-Zählungen (letzter Admin), Nutzer-/Gruppen-/Archiv-/Bereichsauswahlen und das Avatar-Bild schließen es aus. JIT-Provisioning übernimmt beim Rennen um denselben Benutzernamen nur ein Konto mit passendem oder leerem Subject. Der Logout-Rücksprung kommt ausschließlich aus `APP_BASE_URL`.
- **Kassenbücher:** Nicht-eigentümende Admins haben an personeneigenen Kassenbüchern nur ihre ausdrückliche Freigabe (keine Verwaltung). Konto binden nur durch aktive Admins; Konto/Jahr systemeigener oder jahresgebundener Kassenbücher sind auch per Trigger unveränderlich (Migration 0139). Der Verzicht auf eigene Boardrechte bei der Antragsauswahl, der Anlage-B-Übernahme und der Dateikopie gilt nur für systemeigene Kassenbücher; Boards archivierter Jahre sind ausgeschlossen. Kassenbuch-Reports lesen keine Karten im Papierkorb.
- **Finanzen:** Ausgeblendete beschreibende Kartenfelder sind in allen Finanzprojektionen, Exporten, Antragsdeckblättern und Ersatzantrag-Verweisen maskiert. Das Sperren einer Finanzübersicht berechnet live/tatsächlich erneut unter den Sperren. Report-Bilder werden begrenzt dekodiert (höchstens 64 MP), auf A4 bei etwa 300 dpi verkleinert und auf die 300-MB-Importgrenze angerechnet.
- **Karten und Dateien:** Hochladbar sind nur `finance_request`, `annex_a`, `annex_b`, `student_card` und `other` (`USER_UPLOAD_KINDS`); `decision` und `previous_version` lassen sich weder hochladen noch löschen, verschieben oder aus dem Papierkorb wiederherstellen. Auf Portal-Karten ist kein `finance_request`-Upload möglich (Web, REST/MCP `409`), auch nicht während das Antrags-PDF noch erzeugt wird. Studierendenausweise sind nicht im PDF-Editor bearbeitbar, und PDF-Kopien landen nie aus nicht öffentlichen Bereichen in `other`. Die Echtheitsprüfung akzeptiert nur die jeweils letzte Prüfsumme eines noch vorhandenen Bescheids; das Karten-ZIP liefert `409` bei veränderten Portal-PDFs. Die Signaturprüfung des Bescheids beim Sperren läuft vor der Transaktion. Das Karten-Löschen prüft Schreibrecht über `canAccessBoard`; Karten gesperrter Boards sind nicht löschbar. Die Wiederherstellung aus dem Done-Archiv gilt nur für archivierte Karten normaler Boards und schreibt einen Aktivitätseintrag.
- **Kartenfelder:** „Meine Karten“ (REST/MCP) und die Aufgabenübersicht zeigen Zuweisungen nur auf Boards mit sichtbarem Feld „Zugewiesen zu“. Ausgeblendete Betragsschlüssel in Haushaltspositionen ergeben immer `400`.
- **Antragsportal:** Vergleichsangebote werden nur gespeichert, wenn sie erforderlich sind; Links in der internen Ansicht nur mit `http(s)`. Die Einreichung prüft die bereinigten Daten erneut (einschließlich doppelter Angebots-Links) und verwendet das gemeinsame E-Mail-Schema. Der Entwurfsstandort muss ein angebotener Portal-Standort sein; das Entwurfslink-PDF verwendet sonst die Standardgestaltung. Ausweis-Ersatz im Entwurf sperrt die Entwurfszeile und entfernt genau die ersetzte Datei. Rückzug, Änderung und Neu-Stellen prüfen Board-Rollen und `closed_at` innerhalb der Transaktion.
- **Öffentliche Formulare und Streams:** siehe Zeitfalle und SSE oben. Der öffentliche Anhang-Download prüft Tokenformat und ID-Bereich vor der DB und ist auf 120 je IP und Minute begrenzt.
- **REST/MCP/OAuth:** Nur `Bearer`-Header; 1200/min je IP und 600/min je Token (`429`, `Retry-After`). PDF-Textextraktion: global zwei, je Person eine gleichzeitige Extraktion; die Datei wird erst nach Erhalt des Platzes gelesen. `GET`/`DELETE /api/mcp` prüfen Origin, Host und Rate-Limit wie `POST`. OAuth-Rate-Limits nutzen die vertrauenswürdige Client-IP (`lib/client-ip.ts`); Clients ohne Freigabe werden nach 2 Stunden entfernt; `access_denied` trägt `iss`; ein erneut verwendeter Code widerruft die Freigabe auch nach Ablauf (Aufbewahrung 24 Stunden); Redirect-URIs dürfen kein `#` enthalten. Die Kontoseite zeigt bei Tokens nur sichtbare Boards und kennzeichnet beschränkte Tokens ohne Boards.
- **Inventar:** CSV-Export, Gesamtinventar und dessen Export maskieren ausgeblendete Felder; der Gesamtwert summiert nur sichtbare Preise (Hinweis auf die Anzahl ohne sichtbaren Preis). Öffentliche Gruppennamen und Gruppenanfragen nur bei sichtbarem Feld „Gruppe“; Leihvorgangsseiten maskieren ausgeblendete Nummern; Anhang-Props enthalten keine Speicherpfade. Optionen (Standort, Kategorien) müssen zum Inventar und zur Art gehören. Aktivieren (Freigeben oder Karte nach „in Ausleihe“) prüft unter denselben aufsteigenden Stück-Sperren wie die öffentliche Anfrage den freien Bestand sowie aktive, entleihbare Stücke; `approveLoan` verlangt `contract_signed` und keine Tracking-Karte. Eine Karte in der Leihspalte zählt unabhängig vom Vorgangsstatus als entliehen. `rejected`/`withdrawn` sind auch für Kartenbewegungen endgültig; Rückgabe nur aktiver Vorgänge ohne Karte. Öffentliche Anfragen begrenzen Name (200), Zweck (500), E-Mail (320) und melden unbekannte, private und nicht entleihbare Gegenstände einheitlich als nicht verfügbar. Sortierparameter der Exporte sind auf bekannte Werte beschränkt. Datenbank-IDs werden über `isDbId` (`lib/db-id.ts`, int4) geprüft.
- **Sitzungen:** Wordvorlagen: ZIP-Namen und OPC-Teilnamen werden ohne Beachtung der Groß-/Kleinschreibung und prozentdekodiert verglichen; jedes XML-Teil wird geprüft. Abgewiesen werden zusätzlich `attachedTemplate`, `subDoc`, `frameset`, `control`, `object`, OLE-Objekte, Serienbriefquellen, `r:link`/`r:href`, externe VML-Bildquellen und alle nicht passiven Feldbefehle; externe Beziehungen sind nur Hyperlinks aus Inhaltsteilen. Persönliche Themen und Weitergaben lesender Personen bleiben im öffentlichen Teil. Finanz-Unter-TOPs übernehmen Vertraulichkeit und Bereich des Haupt-TOPs. Das Zurückziehen eines Finanz-TOPs in einer bisher verknüpften Sitzung erfordert Zugriff auf diese Sitzung (vertrauliche nur mit Verwaltungsrecht); Fehlermeldungen verraten keine vertraulichen TOPs. Finanzkonfigurationen prüfen das Board-Recht vor jeder Feldprüfung.
- **Board-Einstellungen:** Das Standardkonto von Antragsboards wird ausschließlich unter „Konten“ gesetzt.
- **Uploads:** Siehe Upload-Validierung oben (Magic Bytes, kanonische Endung).
- **Betrieb:** Das Runtime-Image gehört `root`; nur `/app/uploads` und `/app/.next/cache` sind für `nextjs` beschreibbar. Basisimage und GitHub Actions sind per Digest/SHA gepinnt, CI hat `permissions: contents: read`, Dependabot aktualisiert die Pins. `docker-compose.yml` setzt `cap_drop: [ALL]` (App), `no-new-privileges` und PID-Limits. Nicht umgesetzt: schreibgeschütztes Root-Dateisystem, Speicherlimits, Digest-Pin des Postgres-Images.

Prüfungen: `tests/audit-r1-*.test.ts` (Datenbankteile nur gegen eine isolierte migrierte Testdatenbank).

## Sicherheits-Härtung (Audit Runde 2)

Ergänzt die obigen Abschnitte; bei Widerspruch gilt diese Beschreibung. Keine Migration.

- **Anmeldung:** Der OIDC-Login-State liegt im eigenen 10-Minuten-Cookie (siehe Technische Kennungen); ein Aufruf von `/api/auth/login` oder ein gefälschter `/api/auth/callback?error=…` verändert eine bestehende Sitzung nicht, `state` wird vor dem Fehlerparameter geprüft. ID-Tokens brauchen `exp`, `iat`, `sub` und bei mehreren Zielgruppen `azp`; Discovery muss den konfigurierten `issuer` und Endpunkte unter den Issuer-Origins liefern; Token-Austausch und Widerruf haben Zeitgrenzen und folgen keinen Weiterleitungen. Abmelden, Profilabgleich und erneute Anmeldung verwerfen den 5-Minuten-Cache der SSO-Prüfung für die ersetzten Tokens sofort (`invalidateSsoTokens`), ersetzte Tokens werden widerrufen.
- **Zertifikate:** `.p12`-Dateien werden in einem Worker mit Zeitgrenze geöffnet; MAC-, PKCS#12-PBE- und PBES2-Iterationen sind auf 100.000 je Ableitung und 300.000 insgesamt begrenzt (`lib/cert.ts`).
- **Wordvorlagen:** Feldbefehle ohne erkennbares Schlüsselwort, `HYPERLINK`-Felder mit unsicherem Ziel, `w:delInstrText` und externe VML-Quellen (`src`/`href` an `imagedata`, `fill`, `stroke`, auch mit Präfix) werden abgewiesen; externe Hyperlink-Beziehungen dürfen nur von Hyperlinks verwendet werden.
- **Öffentliche Statusansichten:** Erzeugte Anweisungen sind nie öffentlich (Liste und Download). Der genehmigte Betrag erscheint nur wie oben beschrieben. Feedback-Status, Änderungs- und Rückzugsmöglichkeiten richten sich nach dem bestätigten öffentlichen Status (`public_status_id`), nicht nach einer unbestätigten Sperrspalte; Änderung und Rückzug sind in Abschluss- und Archivspalten gesperrt (`isPublicFinalStatus`). Eine Quittung bei ausstehender Sperre wird angenommen, ohne die Karte zu verschieben. Entwürfe aus dem Status-Link (Änderung, Neu stellen) übernehmen weder E-Mail noch IBAN; beides steht nur im Antrags-PDF hinter dem Status-Link (Hinweis auf `/antrag/neu`).
- **Antragsportal und Prüfung:** Entwürfe nur bei aktivem Portal mit angebotenem Standort; höchstens 20 neue Entwürfe je Client und 24 Stunden, vor jeder Dateiarbeit reserviert und unter Advisory-Lock gezählt; Speichernamen auf 120 Bytes gekürzt. Die PDF-Vorschau wird je Entwurfsstand fünf Minuten zwischengespeichert. `/antragssiegel` und „Datei prüfen“ prüfen nur Dateien mit PDF-Kopf, mit getrennten Plätzen: öffentlich eine, intern zwei Prüfungen gleichzeitig (eine je Person; sonst sofortige Absage). Der Hinweis „Finanzanträge werden ausschließlich über das Antragsportal gestellt“ erscheint nur für Standorte, die das Portal anbietet. Öffentliche Formulare leiten nie auf gesperrte Boards.
- **Öffentliche API:** Bekannte Idempotenz-Schlüssel werden vor Dateispeicherung und ID-Reservierung geprüft (verbindlich bleibt die gesperrte Prüfung); ein Replay auf eine inzwischen gelöschte Einreichung ergibt `409`.
- **REST/MCP/OAuth:** JSON-RPC-Batches an `/api/mcp` ergeben `400`; zusätzlich 300 Aufrufe je Freigabe und Minute. Dynamische Registrierung: 10/min und 30/Tag je IP; nie freigegebene Clients werden nach 2 Stunden entfernt; bei vollem Bestand (10.000) werden nur dann die ältesten nie freigegebenen Clients (älter als 15 Minuten) verdrängt, wenn genug Platz frei wird, sonst `503`. Seitenparameter (`limit`/`offset`) sind strikt; unbekannte Parameter ergeben `400`. Auf Leih-Systemboards ist nur Inventareigentum „owner“. Ein neues `accountId` muss zur Kontenauswahl des Boards passen (wie im Web, `boardAllowedAccountIds`).
- **Kassenbuch:** Sitzungsprotokolle werden nur übernommen, wenn der Kassenbuch-Eigentümer die Sitzung lesen darf; Reports zeigen Live-Kartendaten nur bei Boardzugriff; Anlage-B-Zahlungsdaten und Antragsnummern nur bei sichtbarem Feld. Vorgangs-ZIPs sind auf `ZIP_MAX_TOTAL_BYTES` begrenzt. Fehlermeldungen der Dokumentaufträge sind allgemein.
- **Rechenlast:** Chromium rendert höchstens zwei Aufträge gleichzeitig, öffentliche nur auf einem Platz mit eigener Warteschlange (8, intern 24); volle Warteschlangen ergeben `503` mit `Retry-After` (`publicPdfResponse`). Interne Reports, Protokollvorlagen, Antragsexporte, Karten- und Vorgangs-ZIPs: 20 je Person und Minute (`lib/reports/limits.ts`). Chromium rendert ohne JavaScript und lädt nur Bild-/Schrift-`data:`-URLs. Nextcloud-Aufrufe haben Zeitgrenzen, Zustellungen höchstens drei gleichzeitig (`lib/archive-delivery-slots.ts`). Reorder-Aktionen deduplizieren und begrenzen IDs, Aufgaben-Einstellungen sind in Größe und Umfang begrenzt.
- **Netzwerkziele:** `lib/url-guard.ts` zerlegt IP-Literale vollständig (abschließender Punkt, IPv4-mapped in jeder Schreibweise, 6to4, Teredo, Dokumentations- und Benchmark-Bereiche, nicht kanonische Zahlen-Hosts); Nextcloud-URLs nur `https` ohne Zugangsdaten, Query oder Fragment; SMTP-Hosts müssen kanonisch sein.
- **Downloads und Header:** Inline nur PDF/PNG/JPEG, alles andere als Download (`fileResponseHeaders`); Formulardokumente werden auf Magic Bytes geprüft. Pfade bleiben unter `UPLOAD_DIR`. `next.config.mjs` setzt `Referrer-Policy: no-referrer` für alle Datei-, Export- und internen API-Routen; Swagger UI läuft unter strikter CSP ohne Inline-Skript und speichert keine Tokens.
- **Rechteprüfung zuerst:** Papierkorb-, Karten-, Dokument-, Arbeitsdatei- und Beschlussaktionen prüfen Board bzw. Elternressource vor jedem Lesen von Dateien oder Kindern und antworten einheitlich; Leihkarten leiten erst nach Boardzugriff weiter. Abgeschlossene Sitzungen ändert nur, wer Bereichseinstellungen verwalten darf; Lesende übertragen keine Kartenverknüpfungen; Finanz-TOPs entstehen nur aus dem im Bereich hinterlegten Antragsboard. Inventar-Studierendenausweise sind weder bearbeitbar noch hochladbar.
- **Betrieb:** `docker-compose.yml` startet die App mit schreibgeschütztem Root-Dateisystem (tmpfs für `/tmp`, `/app/.next/cache`, `/home/nextjs`) und `mem_limit: 2g`; `.env.example` enthält kein Datenbankpasswort mehr. CI führt `npm audit` und die Testsuite gegen eine eigene Postgres-Instanz vor dem Image-Build aus; Dependabot überwacht npm. Demo-Nutzer in `deploy/demo-data.sql` sind inaktiv und nicht übernehmbar. Weiterhin offen: Chromium-Sandbox im Container (`PDF_CHROMIUM_NO_SANDBOX=1`); das Postgres-Image ist seit Runde 4 per Digest gepinnt.

Prüfungen: `tests/audit-r2*.test.ts`, `tests/sso-login.test.ts`, `tests/api-mcp.test.ts` (Datenbankteile nur gegen eine isolierte migrierte Testdatenbank).

## Sicherheits-Härtung (Audit Runde 3)

Ergänzt die obigen Abschnitte; bei Widerspruch gilt diese Beschreibung. Migration `0140_security_round3`.

- **Anweisungen bleiben intern:** Kopien aus dem PDF-Editor („neue Datei“) übernehmen `upload_purpose` der Quelle; eine bearbeitete oder signierte Anweisung wird nie über den Status-Link sichtbar, eine Quittungskopie bleibt Quittung.
- **Zurückgezogene Anträge:** werden nie gesperrt (Prüfung vor und unter der Kartensperre, Sperrprüfung des Portals, DB-Check `cards_locked_not_withdrawn`) und sind nicht im Kassenbuch buchbar.
- **Wordvorlagen:** Medientypen werden ohne Parameter verglichen, doppelte `Override`-/`Default`-Einträge abgewiesen, und XML wird auch hinter beliebig langem Leerraum erkannt. Ohne XML-Prüfung bleiben nur Teile mit erlaubtem Binärtyp (Bilder, Schriften, Druckereinstellungen); nicht deklarierte oder unbekannte Teile werden abgewiesen. Unter `customXml/` gilt ein Teil nur als Kundendaten, wenn er `application/xml` ist und ausschließlich über customXml-Beziehungen erreicht wird. Word-, VML- und Beziehungsnamensräume werden auch dort geprüft. Externe Beziehungs-IDs dürfen auch nicht über VML-/Office-Attribute wie `o:relid` gebunden werden.
- **Haushaltspositionen** prüfen die Kontenauswahl des Boards wie Einzelkonto und Einplanung (`boardAllowedAccountIds`, gespeicherte Konten bleiben zulässig). Bei der Einplanung dient das Kartenkonto nur als Vorgabe, wenn das Feld „Konto“ sichtbar ist.
- **Archivierte Haushaltsjahre:** Bisherige Kassenbücher und Finanzübersichten können Antragsboards oder Kassenbücher archivierter Jahre weder als Quelle verknüpfen noch daraus buchen; archivierte Quellboards bleiben in offenen Übersichten ausgeblendet.
- **Öffentlicher Status:** Antragsnummer und Hinweis an Antragstellende erscheinen auf Statusseite, Feedback-Status und Eingangsbestätigung nur bei sichtbarem Kartenfeld. Genehmigte Beträge des Portals werden nur bei einer Annahme übertragen. Eine Änderung in der Nachreichungsspalte richtet sich nach dem bestätigten öffentlichen Status. Bewusst unverändert: Anhangsbereiche folgen dem eigenen öffentlichen Statusmodell, und Live-Meldungen des Status-Streams kommen bei jeder Kartenänderung, da der Zeitpunkt der letzten Änderung ohnehin öffentlich ist. Das gesiegelte Antrags-PDF enthält E-Mail und vollständige IBAN; es ist bewusst unverändert über den Status-Link abrufbar. Die Maskierung auf der Statusseite ist nur Darstellung, der Status-Link bleibt das Geheimnis der Antragstellenden.
- **Siegelupload:** Die Dateigröße wird vor dem Einlesen geprüft (1 MB). Zertifikat und Schlüssel werden in einem einzigen Worker-Durchlauf gelesen, der Name wird bereinigt, und nur fachliche Fehlermeldungen erreichen die Oberfläche.
- **Sperren und Live-Rechte:** Änderungen unter einer Finanzübersicht warten im Trigger `enforce_closed_parent` auf deren Zeile (`FOR KEY SHARE`), damit nichts zwischen Live-/Ist-Vergleich und Sperre gelangt. Kassenbuchvorgänge, Unterschriften und Bearbeitungshilfen lesen die handelnde Person in der Transaktion neu (`liveCashbookActor`, `FOR SHARE`). Bearbeitungshilfen sperren zusätzlich das Kassenbuch; ein Trigger verhindert sie an Kassenbüchern im Papierkorb. REST-/MCP-Änderungen, Kommentare und Uploads brechen mit `409` ab, wenn die Karte inzwischen auf einem anderen Board liegt.
- **Sitzungsverknüpfung:** Das Lösen einer Karte aus einer Sitzung eines anderen Antragsboards erfordert Schreibzugriff auf diese Sitzung. Vertrauliche Finanz-TOPs bleiben für Nicht-Verwaltende unverändert und unerwähnt.
- **Rechenlast:** Karten-ZIP mit Rate-Limit, Größenprüfung vor dem Lesen (`413`) und asynchroner Kompression. Karten- und Vorgangs-ZIPs teilen zwei Plätze (einer je Person, sonst `503`). MCP-Nachrichten ohne Upload: höchstens 1 MiB. Upload-Nachrichten brauchen einen von zwei Plätzen (einer je Freigabe, sonst `503`). Formularfelder-Routen: 60 je Person und Minute. Inventar-CSV: 20 je Person und Minute. Nextcloud-Verbindungstests: 5 je Person und Minute, höchstens drei gleichzeitig. Inventar-PDF-Bearbeitungen sind wie bei Karten auf 25 MB begrenzt.
- **Einheitliche Antworten:** Interne Anhang-, Formularfeld- und Karten-ZIP-Routen antworten auch ohne Berechtigung mit `404`. Anweisungsvorlage und deren Felder gibt es nur mit Schreib- (aktivierte Vorlage) oder Verwaltungsrecht. Der öffentliche Anhang-Download nutzt `fileResponseHeaders`. Konten werden an Client-Komponenten nur als `{ id, name }` übergeben, Ergebnisprotokolle ohne Pfad und Prüfsumme.
- **API-Verträge:** Board- und Meine-Kartenlisten sind immer paginiert (Standard 50). `visibleFields` enthält auch `receipts`. Die öffentliche Feedback-API verlangt eine ganzzahlige `areaId` und eine `email` als Zeichenkette. OAuth-Registrierungen lehnen Steuerzeichen in Redirect-URIs ab und entfernen Bidi-Steuerzeichen aus `client_name`; die Kartensuche `q` wird bereinigt.
- **Kleinere Härtungen:** CSV-Zellen neutralisieren auch `|`, Zeilenumbrüche und Formeln nach Leerraum. Fehlermeldungen von Reports geben nur fachliche Hinweise weiter. `getFinanceBoardById` prüft den ID-Bereich.
- **SMTP:** Gespeicherte und geprüfte Ziele werden aufgelöst. Link-Local-/Metadata-Adressen sind nie erlaubt; unverschlüsselt nur, wenn alle Adressen intern sind. Verbindungstests: 5 je Person und Minute.
- **Papierkorb (beim Testen gefunden):** `trash_purge_allows` vergleicht nur ganzzahlige IDs mit dem Purge-Umfang. Boards mit Haushaltspositionen (UUID-Schlüssel) ließen sich sonst nicht endgültig löschen.

Prüfungen: `tests/audit-r3.test.ts`, `tests/audit-r3-db.test.ts` (Datenbankteile nur gegen eine isolierte migrierte Testdatenbank).

## Sicherheits-Härtung (Audit Runde 4)

Ergänzt die obigen Abschnitte; bei Widerspruch gilt diese Beschreibung. Keine Migration.

- **Wordvorlagen:** Numerische Zeichenreferenzen (`&#69;`, `&#x45;`) werden vor der Prüfung dekodiert (wie Word), andere nicht deklarierte Entitäten abgewiesen. Feldbefehle in Änderungsverfolgung (`w:del`, `w:moveFrom`) zählen mit; ein `fldSimple` oder verschachteltes Feld in einer noch nicht getrennten Feldanweisung macht das äußere Feld zu einem verschachtelten (unsichere `HYPERLINK`-Ziele). Abgewiesen werden zusätzlich `webVideoPr` (eingebettetes HTML) und Office-Web-Add-ins (`webextension`/`webextensiontaskpanes` als Beziehung, Pfad oder Inhaltstyp).
- **Signaturzertifikate:** `.p12`-Dateien werden nur noch im Worker geöffnet, auch beim Signieren (CMS-Signatur im Worker, `signCmsIsolated`); höchstens zwei Signaturen gleichzeitig, 16 wartend, eine je Person, 30 Sekunden Frist. RSA-Schlüssel über 4096 Bit und Nicht-RSA-Schlüssel werden beim Hochladen und Signieren abgewiesen (`MAX_RSA_KEY_BITS`).
- **SSO:** `toInternal` schreibt den öffentlichen Issuer nur an einer Pfadgrenze um; `fetchPicture` prüft die Origin nach dem Umschreiben erneut und lehnt URL-Zugangsdaten ab. Der OIDC-Callback ist auf 30 je IP und Minute begrenzt, und jeder `state` gilt nur einmal (Prozessspeicher der Hashes, 10 Minuten).
- **SMTP:** Versand und Verbindungstest lösen das Ziel unmittelbar vor der Verbindung auf, prüfen es (`resolveSmtpTarget`) und verbinden sich mit genau dieser Adresse; TLS prüft weiterhin den konfigurierten Hostnamen (`servername`).
- **Öffentliche Anträge:** `submitPublicApplication` nimmt nur Standorte des Moduls `locations` an, prüft wie `listPublicLocations` die erforderlichen sichtbaren Kartenfelder (auch unter Sperre) und nennt den Portal-Hinweis nur für Standorte, die das Portal tatsächlich anbietet. Feedback prüft Bereich, Board und Zielspalte zusätzlich in der anlegenden Transaktion (`FOR SHARE`).
- **Ausgeblendete Felder öffentlich:** Antragsnummer erscheint in Siegelprüfung, Entwurf, Antrags-PDF, Bescheid (auch Dateiname), Antworten und Replays der öffentlichen API sowie Bestätigungs-E-Mails nur bei sichtbarem Feld „Antragsnummer“; der Hinweis an Antragstellende im Bescheid nur bei sichtbarem Feld, der Antragsteller auf Statusseite und Eingangsbestätigung nur bei sichtbarem Feld „Antragsteller“.
- **REST/MCP-Board-Identität:** `DELETE /cards/{id}`, `PATCH /cards/{id}/budget-plan` und `POST /cards/{id}/lock` prüfen unter der Kartensperre, dass die Karte noch auf dem geprüften Board liegt (`expectedBoardId`); `GET /cards/{id}` und `GET /budget-plan` ebenso. Das Sperren prüft Spalte und Sperrspalte vor allen Portal-Prüfungen, damit Rückzug, PDF-, Bescheid- und Signaturstand nicht per Fehlermeldung erkennbar sind; die Bescheid-Prüfsumme wird vor dem Sperren und Signieren verifiziert (keine neue Prüfsumme für veränderte Bytes). Datei-Uploads prüfen unter der Kartensperre Konto, Schreibrecht und Feldsichtbarkeit erneut. Kartenänderungen prüfen die Board-Identität vor Sperr-/Modusmeldungen; Umsortieren verwendet die frische Spalte und lässt archivierte Karten aus; Anlage, Zuweisungen und Nummer laufen in einer Transaktion. Trigger-Zuweisungen entfallen für inzwischen übertragene Karten. Der Verlauf in REST/MCP nennt bei Einplanungen keine Bezeichnungen von Antrags- oder davon-Positionen.
- **Leihsystem-Boards:** Interne Karten-, Anhang-, PDF- und Anlage-Aktionen weisen Karten von Leih-System-Boards ab; Statuswechsel dort setzen `archivedAt` nicht zurück.
- **Archiv:** Offene Finanzübersichten lesen weder Karten archivierter Antragsboards noch ein archiviertes verknüpftes Kassenbuch (Fehlermeldung).
- **Leihvorgänge:** Aktivieren sperrt auch den Vorgang (`LOAN_ITEMS_LOCK_NS`) und bricht ab, wenn inzwischen ungesperrte Stücke hinzukamen. Zurückgegebene, abgelehnte und zurückgezogene Vorgänge nehmen keine Stücke mehr an oder ab. Der öffentliche Rückzug läuft unter der Kartensperre und ist ausgeschlossen, sobald die Karte in „in Ausleihe“ oder „Zurückgegeben“ steht. Öffentliche Anfragen prüfen `is_public` und Papierkorb des Inventars unter Sperre; Vertragsupload und -einsendung prüfen den Vorgang unter Sperre. Ohne sichtbares Feld „Gruppe“ werden keine Gruppenmitglieder angeboten oder ergänzt. Das Aktivieren des Aufgabentrackings sperrt die Inventarzeile (kein zweites System-Board).
- **Sitzungen:** Weitergaben aus abgeschlossenen Sitzungen erfordern Bereichseinstellungsrechte. TOP-Änderungen prüfen Konto und Bereichsrecht unter der Bereichssperre erneut (`touchMeeting` mit Akteur). Je TOP höchstens 30 Unterlagen (auch Weitergaben mit Dateikopien von Lesenden). Konflikte mit vertraulichen TOPs (Finanz-TOP, Karten-Einplanung, Weitergabe, Löschen) melden Nicht-Verwaltenden einheitlich „Kein Zugriff.“; die Finanzantragsauswahl blendet nur nicht vertrauliche Einplanungen aus. Der Download des Ergebnisprotokolls prüft die Rechte nach dem Lesen erneut.
- **Kassenbuch:** Übergangsoptionen sind streng geprüft (Kommentar nur bei Rückgabe, bereinigt, höchstens 4000 Zeichen). Geschäftsbedarfsquittungen und Entwürfe prüfen die live gelesene Person unter Sperre. Fehlermeldungen von Kassenbuch- und Archivaktionen laufen über `reportErrorMessage`. Freigaben nur an aktive Konten ohne Systemkonto (auch Bereichsfreigaben von Sitzungen); die Bereichseinstellungen zeigen deaktivierte Konten nur bei bestehender Freigabe und übergeben keinen Speicherpfad der Wordvorlage an den Browser.
- **Rechenlast:** Kassenbuch-Report und beide Antragsexporte belegen einen von zwei Plätzen (einer je Person, sonst `503`) vor dem Lesen der Anhänge. Große MCP-Uploads: zwei Plätze, einer je Person (nicht je Freigabe), Lesefrist 120 s (kleine Nachrichten 30 s); fehlende `Content-Length` zählt als groß. `/antragssiegel`: zwei öffentliche Plätze, einer je Client; Präfixe bekannter Dokumente werden nur an `%%EOF`-Grenzen (höchstens 256) gesucht. `consentAction`: 20 je Person und Minute.
- **MCP/OAuth:** Widerrufene Freigaben werden nach 24 Stunden samt Codes/Tokens gelöscht; bei vollem Registrierungsdeckel dürfen Registrierungen ohne aktive Freigabe verdrängt werden. Rate-Limit-Familien `oidc-callback` und `mcp-register-day` haben eigene Deckel.
- **Status-Links:** `publicGates` bietet ohne bestätigten Status keine Nachreichung an. In Abschlussspalten von Antragsboards (Abgelehnt, Zurückgezogen, Verfallen, Zahlungen abgeschlossen) sind allgemeine öffentliche Uploads gesperrt; Quittungen folgen weiter ihren Regeln.
- **Kleinere Härtungen:** Nummernvergabe sperrt die Kartenzeile und vergibt nur auf dem aktuellen Board. Änderungen über das Portal lesen den Ausweis unter Sperre erneut; `lockedRoutingTx` nutzt dieselbe Verbindung. Vorlagenspalten höchstens 120 Zeichen; die Quittungs-Zielspalte wird unter Board-Sperre geprüft. int4-Grenzen für öffentliche `locationId`/`areaId` und weitere IDs in Server Actions. Suchfehler der REST-API liefern `{ path, message }`; `/text`-429 tragen `Retry-After`; zu große Kommentar-Bodies ergeben `413`; `allocations` werden vor der Elementprüfung begrenzt und `accountId: null` ist beim Schreiben nicht mehr zulässig.
- **Betrieb:** Postgres-Image per Digest gepinnt (Compose, CI, lokaler Teststack; Dependabot `docker-compose`), `mem_limit: 1g` für die Datenbank. Das nginx-Beispiel drosselt auf dem internen vhost OIDC-, OAuth-, REST- und MCP-Pfade (`orlina_auth`).
- **Bewusst unverändert:** Leih-System-Boards bleiben als Finanzquelle zulässig (siehe „Inventar als Finanzquelle“). Ruhende Board-Verwaltungsrechte werden bei erneutem Schreibzugriff wieder wirksam (siehe „Begrenzte Verwaltungsrechte für Boards“). Chromium läuft weiter ohne Sandbox im App-Container; `host.docker.internal` bleibt in `docker-compose.yml` (nur ein Name für das ohnehin erreichbare Host-Gateway; private Ziele sperrt `url-guard`).

Prüfungen: `tests/audit-r4.test.ts`, `tests/audit-r4-db.test.ts` (Datenbankteile nur gegen eine isolierte migrierte Testdatenbank).

## Sicherheits-Härtung (Audit Runde 5)

Ergänzt die obigen Abschnitte; bei Widerspruch gilt diese Beschreibung. Keine Migration.

- **Nextcloud/WebDAV:** Zielordner mit den internen Platzhaltern des `webdav`-Clients (`__PATH_SEPARATOR_POSIX__`/`__PATH_SEPARATOR_WINDOWS__`) werden abgewiesen, `sanitizeSegment` entfernt sie aus Karten-, Ordner- und Dateinamen. Jede Anfrage läuft in einem Verbindungskontext (`withConnection`, AsyncLocalStorage) und muss auf derselben Origin unterhalb des konfigurierten WebDAV-Pfads bleiben (`withinWebdavBase`), auch nach Weiterleitungen. Antworten werden ohne transparente Dekomprimierung gelesen und auf 1 MiB begrenzt (`MAX_WEBDAV_RESPONSE_BYTES`).
- **Wordvorlagen:** `mc:AlternateContent` wird je Zweig auf einer eigenen Kopie des Feldstapels geprüft; Zweige mit unterschiedlichem Ergebnis werden abgewiesen. Ein verschachteltes Feld vor dem vollständigen Schlüsselwort macht das Feld unzulässig. Feldmarkierungen (`fldChar`, `fldSimple`, `instrText`) in Änderungsverfolgung (`w:ins`, `w:del`, `w:moveTo`, `w:moveFrom`) oder in ignorierbaren fremden Elementen werden abgewiesen. Zusätzlich abgewiesen: RibbonX (`ui/extensibility`, `customUI/`), `attachedToolbars`, `keyMapCustomizations`, `wordVbaData` und VBA-Signaturen.
- **REST/MCP-Schreibaufrufe:** JSON-Bodies müssen in 30 Sekunden, Uploads in 120 Sekunden vollständig sein. Nach dem Lesen prüft `revalidateApiWrite` Token bzw. MCP-Freigabe, Konto, Scope und Board-Beschränkung erneut (`401` bei Widerruf/Deaktivierung). Unter der Kartensperre lesen `lockLiveBoardWriter` (`lib/authz`) Person und Board (`FOR SHARE`) und prüfen Schreibrecht und Board-Identität; Feldsichtbarkeit und erlaubte Konten werden dort erneut gelesen. Das gilt auch für Kommentare, Sperren und Einplanungen.
- **Web-Kartenaktionen:** Felder, Zuweisungen, Uploads, Anhangsorganisation, PDF-Bearbeitung/-Signatur, Anweisungsformulare, Quittungszuordnung und Sperren lesen unter der Kartensperre Person, Board, Schreibrecht, Board-Identität und `locked_at` neu; Zuweisungen laufen in derselben Transaktion. Anweisungsformulare verwenden die sichtbare Antragsnummer und sind auf Leih-Systemboards gesperrt.
- **Kassenbuch:** Vorgangsänderungen sperren den Vorgang nur zusammen mit seinem Kassenbuch (`lockEntryInBook`); ein zwischenzeitlich in ein späteres Jahr verschobener Vorgang wird abgewiesen. `moveCashbookEntries` erhöht die Revision. Die Sitzungsauswahl prüft die live gelesene Person. Dokumentsynchronisation kopiert aus Boards archivierter Jahre nichts in offene Kassenbücher. Bearbeitungshilfen werden auf Magic Bytes geprüft und beim Download gegen ihre SHA-256 verglichen (`409`).
- **Finanzen:** Kontobasierte Übersichten zählen Einplanungen und zeigen Kartennummern nur für Boards, die der Eigentümer lesen darf (auch nicht aus archivierten Jahren); sonst nur Buchungsdaten. Einplanungswarnungen nutzen das Kartenkonto nur bei sichtbarem Feld „Konto“.
- **Antragsportal und Status-Link:** Öffentliche Status-Ansicht, Status-API und Anhang-Download zeigen nur sichtbare Anhangsfelder (`isCardAttachmentVisible`); allgemeine öffentliche Uploads und Nachreichungen nur bei sichtbarem Feld „Dateien (PDF)“. Abgelehnte Anträge zeigen keinen genehmigten Betrag, abgelehnte und zurückgezogene Portal-Anträge keine Haushaltstitel. Der Ersatz-Hinweis nennt nie die interne Karten-ID; Ausweis-Dateinamen in Entwürfen und Änderungen verwenden die sichtbare bzw. keine Antragsnummer. Interne Kartenansicht: Anlage-B-Zahlungsdaten nur bei sichtbarem Feld „Anlage B“, Fassungs-PDFs und Bescheid nur bei sichtbarem Feld „Finanzantrag“, keine Ausweis-Metadaten in Client-Props. Antragsdeckblätter (Reports, Exporte) nennen Antragsteller, Veranstaltungsdatum und beantragte Beträge nur bei sichtbarem Feld. REST/MCP-Download, Textextraktion und Kassenbuchkopie prüfen die gespeicherte Prüfsumme gesiegelter Antrags-PDFs (`409`).
- **Sitzungen:** Vertrauliche Standard-TOPs (und deren Änderung) legt nur die vollständige Bereichsverwaltung fest; „Sonstiges“ kann nicht vertraulich sein. Weitergegebene Finanz-Unter-TOPs und Standard-Unter-TOPs übernehmen die Vertraulichkeit des Haupt-TOPs; Word-Export und TOP-Seite kennzeichnen geerbte Vertraulichkeit.
- **Rechenlast und PDF:** Chromium erhält nur eine Allowlist an Umgebungsvariablen (`chromiumEnv`, keine Geheimnisse). Jeder Render hat eine harte Frist (`withRenderDeadline`); bei Ablauf werden Kontext und notfalls der Browser verworfen und der Platz freigegeben. Inkrementelle PDF-Revisionen lesen `startxref` nur am Dateiende, schreiben bei Querverweis-Streams wieder einen Stream (ISO 32000-1 §7.5.8.4) und vergeben neue Objektnummern oberhalb der bisherigen `/Size`. `/api/form-document/[id]` ist auf 60 Abrufe je IP und Minute begrenzt, `/api/avatar/[userId]` auf 600 je Person und Minute.
- **E-Mail-Outbox:** siehe „System-E-Mails“ (14 Tage für fehlgeschlagene Aufträge, eingeschränkter Retry, Löschung mit der Ressource).
- **Papierkorb:** Die endgültige Löschung einer Karte entfernt auch Ausweiskopien ihrer Änderungs- und Ersatzentwürfe. Wiederhergestellte Standorte und Feedback-Bereiche sind deaktiviert. Mitgliedschaften gelöschter Gruppen sind unveränderlich.
- **Admin-Aktionen:** Siegelzertifikate, SMTP-Einstellungen, Empfangsbestätigungs-Gestaltung und alle Haushaltsjahr-Aktionen prüfen die Admin-Rolle in der schreibenden Transaktion erneut (`isLiveAdmin`). Noch nicht gültige Siegelzertifikate werden abgewiesen und nie verwendet. Das Aktivieren eines Formularmoduls verlangt ein offenes Ziel mit Pflichtfeldern, im Finanzanträge-Formular zusätzlich vollständige Pflichtspalten; Standortziele dieses Moduls ebenso.
- **Konten und Freigaben:** `GET /api/v1/boards/{id}/accounts` liefert nur die auf dem Board erlaubten Konten; das Standardkonto gilt beim Anlegen über die API nur, wenn es erlaubt ist, und nie zusammen mit Haushaltspositionen. Konten mit Board-Standardkonto lassen sich nicht aus dem Jahr entfernen; die Jahreszuordnung löscht ein unzulässiges Standardkonto. Board-, Inventar- und Finanzfreigaben nur an aktive Konten ohne Systemkonto.
- **Kleinere Härtungen:** Inventar-CSV: Verfügbarkeit wie in der Ansicht, Zustand und Entleihbarkeit nur bei sichtbarem Feld. Client-Props enthalten keine Avatar-Speicherpfade (`hasAvatar`) und keine alten Kassenbuch-Vorlagenpfade. Einheitliche `404` für Sitzungsunterlagen. Die Beschluss-Löschung leitet auf das serverseitig ermittelte Register weiter. Die 307-Weiterleitung zwischen Portal- und Register-Domain setzt `no-store`/`no-referrer` und wertet nur den letzten `X-Forwarded-Host`-Eintrag aus. Fehlerprotokolle der Archivierung und Hintergrundläufe enthalten nur Fehlerart, HTTP-Status oder SQLSTATE (`logSafeError`), keine Ordnernamen; der PDF-Editor protokolliert keine Feldnamen. Ausleihanfragen verlangen echte Kalenderdaten und „Bis“ nicht vor „Von“. ID-Grenzen (`isDbId`) und Eingangsbereinigung in Finanz-, Vorlagen-, Inventar-, Karten- und Kassenbuchaktionen; Anmeldung vor jeder Eingabeprüfung.

Prüfungen: `tests/audit-r5.test.ts`, `tests/audit-r5-db.test.ts` (Datenbankteile nur gegen eine isolierte migrierte Testdatenbank).

## Sicherheits-Härtung (Audit Runden 6–7, Migrationen 0141–0142)

Ergänzt die obigen Abschnitte; bei Widerspruch gilt diese Beschreibung.

- **Wordvorlagen:** Doppelte Attribut-Lokalnamen je Element sowie qualifizierte Attribute an OPC-Metadaten werden abgewiesen; `smartTagType`-URLs nur noch `http(s)` ohne Zugangsdaten; `userCustomization`/`transform`-Beziehungen blockiert; `customXml/` gilt nur bei vorhandenen `customXml`-Beziehungen als Kundendaten. `mc:AlternateContent` weist Feldmarkierungen, ungültige Zweige, doppelte `Fallback`s und abweichende Zweige ohne `Fallback` ab. Feldmarkierungen (`fldChar`, `fldSimple`, `instrText`, `delInstrText`) und ihre Attribute (`w:fldCharType`, `w:instr`) erfordern den WordprocessingML-Namensraum; `mc:Ignorable` prüft auch das Element selbst. Verarbeitung läuft auf zwei Plätzen (einer je Person) mit gemeinsamem Export-Limit und einmaligem Parsen.
- **Antragsportal und Einplanung:** `normalizeItemAllocations` erzwingt die Pauschalen-Prüfung auch bei `explicitItems: true` (keine neuen/veränderten pauschalen Zeilen auf Portal-Karten, auch nicht per Korrektureintrag). Antragsbescheide maskieren ausgeblendete `applicant`- und `annex_a`-Felder, prüfen alle gerenderten Felder live in der Transaktion und nehmen sichtbare Nummer, Titel, Hinweis sowie `annex_a`/`applicant`-Sichtbarkeit in `decisionFingerprint`/`decisionStale` auf. Änderungs- und Ersatzentwürfe prüfen aktives Portal/Standort vor jeder Dateikopie und maskieren ausgeblendete Felder (inkl. `finance_request`); `submitAmendment` und `lockedRoutingTx` sperren `application_form_modules` und `locations` `FOR SHARE`; `draftLocations` schließt gelöschte Karten aus. Genehmigte Beträge lassen sich bei zurückgezogenen Anträgen nicht mehr ändern. `verifyStoredApplicationPdf` prüft fail-closed.
- **Nextcloud-Archivierung und Dateinamen:** `archiveLocked` exportiert nur sichtbare Anhänge (`isCardAttachmentVisible`) und deren Ordner, maskiert den Ordnernamen mit `maskHiddenCardFields` und prüft gesiegelte Portal-PDFs vor dem Upload (`verifyStoredApplicationPdf`). `sanitizeArchiveFilename` (ZIP/Nextcloud) und `withPdfSuffix` (PDF-Editor-Kopien für Karten und Inventar) erhalten beim Kürzen die `.pdf`-Endung.
- **Haushaltsjahre, Kassenbücher und Papierkorb:** `addYearAccount` und `moveCashbookEntries` (inkl. Admin-UI) verlangen eigene oder System-Eigentümerschaft (kein Übernehmen/Auslesen fremder personeneigener Kassenbücher, ORL-013); `moveCashbookEntries` sperrt beide Kassenbücher aufsteigend. `transferCards` verbietet Abschlussspalten sowie Sperrspalten für ungesperrte Karten (zusätzlich per Trigger `enforce_card_freeze` und `board_statuses.board_id = cards.board_id` im Status-Join) und überträgt `trash_entries` (`kind='attachment'`) der Karte atomar mit; `authorizeAttachmentTrash` und `purgeTrashEntry` prüfen `cards.board_id`. `moveToTrash("account")` prüft zusätzlich `finance_board_accounts`, `finance_board_expense_accounts`, `cards.account_id` und `boards.default_account_id`. `restoreTrashEntry` sperrt das Wiederherstellen von TOPs in abgeschlossene Sitzungen. `syncCashbookDocuments` übernimmt bei systemeigenen Kassenbüchern manuelle Sitzungsverknüpfungen nur mit aktuellem Lesezugriff von `meeting_override_by` und vererbte Kartenverknüpfungen nur bei an das Kartenboard angebundenen Sitzungsbereichen. `cashbookFinanceProjection` prüft `cashbookPermission` auch für systemeigene Übersichten.
- **Sitzungen:** Delegierte Bereichseinstellungs-Verwalter erhalten keine vertraulichen Standard-TOPs in der Oberfläche; serverseitig werden übermittelte `confidential: true`-Einträge abgewiesen und bestehende vertrauliche Standard-TOPs (samt Elternbindung) unverändert erhalten. `validateParent`, `financeCandidates`, `planFinanceCard` und `transferTopic` berücksichtigen geerbte Vertraulichkeit und antworten bei rein vertraulichen Unter-TOPs einheitlich mit „Kein Zugriff.“; `createTopic`/`saveTopic` sowie DB-Trigger (Migration 0142) propagieren `confidential=true` auf Unter-TOPs.
- **Profilbilder, Sichtbarkeit und Orakel:** `/api/avatar/[userId]` prüft aktive Gruppen, aktive/nicht archivierte Ressourcen, schließt alte Leihboard-Freigaben und ausgeblendete `creator`/`assignee`-Felder aus und verlangt auf persönlichen (selbst erstellbaren) Ressourcen echte Beteiligung bzw. fremde Erstellung (`lib/avatar-visibility.ts`). `/intern/card/[id]` begrenzt `getAccountBudgetCatalogs` auf die erlaubten Plankonten, filtert/maskiert Kassenbuch-Buchungszusammenfassungen nach Feldsichtbarkeit/Kassenbuch-/Archivzugriff und blendet Anhangsordner bei vollständig deaktivierten Dateifeldern aus (auch serverseitig bei der Ordneranlage). `GET /api/board/[id]/users` erfordert Verwaltungsrecht oder Schreibrecht mit sichtbarem `assignee`/`creator` plus Rate-Limit. `writeBudgetPositions` verweigert das Entfernen von Positionen unabhängig vom gespeicherten Wert, sobald ein Betragsfeld ausgeblendet ist. Kontofehler (Web/REST/MCP) und `changeOwnership` (inkl. `isDbId` und `sessionVersion`) antworten einheitlich ohne Existenz- oder Systemeigentums-Orakel. `addInventoryOptionAction` authentifiziert vor der Eingabeprüfung und beschränkt sich auf sichtbare `category`/`location`-Felder. Inventar-Studierendenausweise sind nicht mehr einzeln löschbar. `/intern/konto` und `/admin/users` geben keine internen Speicherpfade (`avatarPath`/`signaturePath`) an den Browser weiter.
- **Ratenbegrenzung, Streams, PDF-Signaturen und Live-Prüfungen:** `POST /oauth/token` begrenzt Refresh-Rotationen je Freigabe (20/h, Deckel 1000 Zeilen) und entfernt ersetzte Access-Tokens. Sechs interne Server Actions (`cert-upload`, `sig-upload`, `pdf-save`, `verify`) nutzen `rateLimit` je Person statt IP-partitioniertem `allowRequest`. `notify_inventory_change()` trennt `publicBoard` (nur Katalog und aktive Ausleihen) von `publicLoan`; SSE-Streams begrenzen Verbindungsversuche, fassen Rechteprüfungen zusammen und trennen öffentliche Inventare in ein eigenes Budget. `.p12`-Prüfung verlangt 2048–4096 Bit RSA, genau ein zum Schlüssel passendes Zertifikat und begrenzt Passphrasen (1024 Zeichen); `hasCompletedSignature` prüft verknüpfte AcroForm-Signaturen und `ByteRange`, `signatureText` kodiert UTF-16BE-Hex-Strings. Konto-, MCP-, Board-Template-, Portal-Einstellungs-, Formularmodul- und Inventardatei-Schreibaktionen sowie Post-Render-Prüfungen der Reports/Exporte (inkl. Quellantragsboards und Kassenbuch-Report) prüfen Konto, Sitzungsversion, Admin-Rolle und Freigaben live.
- **DB-Unveränderlichkeit (Migrationen 0141–0142):** `application_versions` und `decision_hashes` sind zusätzlich geschützt; Schließen von Boards/Kassenbüchern serialisiert über geteilte Advisory-Locks in `enforce_closed_parent`; `board_email_rules` folgt Papierkorb und Jahressperre; `enforce_trash_parent` prüft bei `UPDATE` `OLD` und `NEW` und deckt die übrigen Kindtabellen ab; `enforce_resolution_parent` prüft auch `DELETE`; `file_audit_log` darf nur bei vollständiger Board-/Inventarlöschung entfernt werden.

Prüfungen: `tests/audit-r7.test.ts` (reine Logik; Datenbankteile nur gegen eine isolierte migrierte Testdatenbank).

## Sicherheits-Härtung (Audit Runde 9)

Ergänzt die obigen Abschnitte; bei Widerspruch gilt diese Beschreibung. Keine Migration.

- **Antragsportal:** Ersatzentwürfe (`mode="replacement"`) kopieren keinen gespeicherten `student_card`-Anhang mehr (verhindert Cross-Board-Exfiltration über andere Zielstandorte); Änderungsentwürfe (`mode="amendment"`) kopieren nur aktive Ausweise bei sichtbarem `student_card`-Feld und blenden ausgeblendete Ausweise in der Vorschau aus.
- **Sitzungen:** `saveTopic` prüft neue `{{…}}`-Platzhalter in Beschlussvorschlägen von `isFinanceItem`-TOPs gegen Live-Lesezugriff und Feldsichtbarkeit des Kartenboards (`validFinanceMotionEdit`). `mergeConfidentialDefaults` prüft die Sonstiges-Invariante nach dem Zusammenführen, und `insertMeetingDefaults` markiert vertrauliche „Sonstiges“-TOPs nie als öffentlichen automatischen Sonstiges-TOP. PDF-/Word-Exporte prüfen Revisionsstand und Live-Lesezugriff auf alle eingebetteten Quellantragsboards nach dem Rendern (`recheckFinanceSourceBoards`). `copyCardDocument` prüft gesiegelte Portal-PDFs (`verifyStoredApplicationPdf`). `transferTopic` blendet vertrauliche Finanz-Haupt-TOPs für Nicht-Verwaltende konsistent aus. Alle Sitzungs- und TOP-Mutationen mit Versionsparameter validieren `requireMeetingRevision` und übergeben den gesperrten Live-Sitzungsstand an `scheduleFinancialCard`. `uploadResultProtocol` bereinigt Dateinamen mit `displayFileName` (auch defensiv in `canonicalUploadName`) und begrenzt Uploads je Person (`15/min`).
- **Inventar, Leihvorgänge und Eigentümerschaft:** `deleteInventoryItem` und `deleteLoan` prüfen `lockLiveInventoryWriter` (inkl. `sessionVersion`) innerhalb der Transaktion; `deleteInventoryItem` sperrt in globaler Ordnung (`LOAN_REQUEST_LOCK_NS` → `LOAN_ITEMS_LOCK_NS` → `LOAN_SYNC_LOCK_NS` → Zeilen) und liest Leit- und überlebende Vorgänge erst unter Sperren. `rejectLoan` serialisiert wie `withdrawLoan` über `LOAN_SYNC_LOCK_NS` und Kartensperre. `changeOwnership` aktualisiert bei Inventaren nur aktive Leihboards (`isNull(boards.deletedAt)`), und `restoreTrashEntry` gleicht `boards.owner_id` aus `inventory_boards.owner_id` ab. Inventar-Archiv, -Liste und -Detail maskieren ausgeblendete `condition`-, `lendable`- und `availability`-Werte.
- **Sichtbarkeit, Orakel und Freigaben:** `/intern/board/[id]` und `/intern/card/[id]` filtern `hasAvatar` über `viewableAvatarIds`; `canViewAvatar` zählt `cashbook_entries.second_signer_id` erst nach tatsächlicher zweiter Unterschrift (`second_signed_at IS NOT NULL`). `/intern/card/[id]` blendet `card_activity` ausgeblendeter `assignee`-/`deadline`-Felder vollständig aus. `GET /api/card/[id]/zip` prüft Konto, Karte, Board und Anhangsichtbarkeit nach der Kompression live neu. `notify_card_change()` meldet für Feedback-Karten nur öffentliche Status-/Nummern-/Hinweis-/Löschänderungen und nie Anhänge. `moveCardAction` meldet fehlende und unzulässige Karten einheitlich. Die vier `update*AccessLevel`-Aktionen sowie `updateRegisterAccess` verweigern Änderungen an Freigaben deaktivierter Konten oder gelöschter Gruppen. `setResolutionsPublic` prüft `typeof enabled === "boolean"`. `createAccountAction` läuft transaktional mit `isLiveAdmin`, `finance_boards FOR SHARE` und sauberer Fehlerbehandlung.
- **Ratenbegrenzung, OAuth, REST und OpenAPI:** Kassenbuch-Anweisungserzeugung nutzt `allowReport` + 2-Slot-Limiter (1 je Person), Signaturvorbereitung/-signatur nutzt `pdf-save`-Limit. `POST/GET /api/v1/cards/{id}/attachments` begrenzen gleichzeitige Uploads/Downloads (`503` + `Retry-After`), geben Rohpuffer vor dem Speichern frei und nutzen Zero-Copy-Views. `storePendingAuthorization` begrenzt je Client-IP (`mcp-pending-auth`), verdrängt nie fremde gültige Einträge; `OAUTH_CLIENT_ID_RE` weist ungültige `client_id` (inkl. NUL-Bytes) vor DB-Queries ab. `readLimitedBody` setzt eine 15-s-Inaktivitätsfrist je Chunk; `deploy/nginx.conf.example` setzt `proxy_request_buffering on;`. OpenAPI v1/Public-Specs und YAML-Dateien wurden an Laufzeitverhalten und `docs/API.md` angeglichen.

Prüfungen: `tests/audit-r9.test.ts` (reine Logik; Datenbankteile nur gegen eine isolierte migrierte Testdatenbank).

## Sicherheits-Härtung (Audit Runde 10, Migration 0144)

Ergänzt die obigen Abschnitte; bei Widerspruch gilt diese Beschreibung.

- **Wordvorlagen und Sitzungen:** `validatePassivePart` erkennt Wort-/Zeilen-/Absatz-/Tabellen-Trenner (`w:tab`, `w:br`, `w:cr`, `w:ptab`, `w:p`, `w:tc` …) in Feldanweisungen und weist `HYPERLINK`-Felder mit Trennern, unausgeglichenen Anführungszeichen oder zusätzlichen Schalter-Tokens ab; VML-`o:gfxdata`-Attribute (eingebettete OPC-ZIP-Pakete) werden vollständig abgewiesen. Die extrahierten Vorlagen-Metadaten werden beim Hochladen in `meeting_areas.word_template_info` zwischengespeichert (Migration 0144), damit `GET .../einstellungen` keine 64-MiB-Dekomprimierung auf dem Event-Loop auslöst (Fallback über `withWordSlot`). Ungebundene Sitzungsbereiche (`financeBoardId == null`) erlauben keine nicht-öffentlichen Kartenplatzhalter in neuen Finanz-Beschlussvorlagen; `linkCardMeeting` übernimmt die Bereichsvorlage nur bei passender `financeBoardId` und gegen die Live-Feldsichtbarkeit des Kartenboards. `transferTopic` prüft bei persönlichen TOPs Eigentum/Admin-Status sowie alle kopierten Kartenverknüpfungen erneut unter Sperre. `linkCardMeeting` prüft Lesezugriff auf die alte Sitzung vor Status-/TOP-Zustandsmeldungen und verwendet den gesperrten `FOR UPDATE`-Stand. `canViewAvatar` schließt vertrauliche TOPs (und deren Unter-TOPs/Dokumente) für Nicht-Eigentümer aus. Meeting-Papierkorb-Aktionen melden fehlende, gelöschte und fremde Bereiche/Sitzungen/TOPs einheitlich ohne Existenzorakel.
- **PDF, Streaming und Rechenlast:** `extractPdfText` läuft statt im `worker_threads.Worker` in einem kurzlebigen Subprozess (`child_process.spawn`, `env: {}`, `--permission`, `--max-old-space-size=192`, 15 s Zeitgrenze, `/proc/<pid>/status` `VmRSS`-Watchdog bei 256 MiB → sauber 422). REST-Anhang-Downloads (`GET /api/v1/cards/{id}/attachments/{attachmentId}`) und Kassenbuch-Beleg-/Bearbeitungshilfen-Downloads streamen dateibasiert in 64-KiB-Blöcken (`lib/file-stream.ts`) und halten ihre Concurrency-Slots bis Stream-Ende/-Abbruch; Kassenbuch-Uploads nutzen einen eigenen Slot-Limiter. `ReportPdf.render` läuft unter einer kumulativen 120-s-Zeitgrenze in einem geteilten Chromium-`BrowserContext` und bricht bei Client-Trennung (`request.signal` → `AbortSignal`) sofort ab. Öffentliche Portal-PDF-Generierungen laufen unter `withPublicPdfPriority`, und `.p12`-Signier-Worker reservieren Kapazität/Warteschlange für interne Signaturen (`P12Priority`). Öffentliche Browser-Upload-Actions (`submitAntragAction`, `addPublicFileAction`, `createDraftAction`, `replaceStudentCardAction`, `uploadSignedContractAction`) nutzen Concurrency-Slot-Limiter (plus Tages-Cap für `submitAntragAction` und Vorab-Prüfung vor dem Disk-Write in `storePublicAttachment`). `PdfEditor` deaktiviert `eval` in `pdf.js` (`options={{ isEvalSupported: false }}`). `eofBoundaries` bei der Siegelprüfung verlangt zeilenbegrenzte `%%EOF`-Marker von Ende und Anfang (Schutz gegen `%%EOF`-Padding in URLs).
- **Öffentliche Workflows, Status-Streams und Migration:** `lockedWorkflow` prüft `card.boardId === board.id` in einer Wiederholungsschleife unter Sperren sowie `validReceiptTarget`; `transferCards` sperrt Karten in einheitlicher Ordnung (`pg_advisory_xact_lock(0x5055, cardId)`), und `cards` erzwingt per zusammengesetztem FK `(board_id, status_id) -> board_statuses(board_id, id)` die Board-Zugehörigkeit (Migration 0144). `scripts/migrate.ts` installiert dieselben gehärteten Trigger wie `lib/realtime.ts` über das gemeinsame Modul `lib/realtime-triggers.ts`. `/api/status/[token]/stream` prüft Karte, Board und `inventoryBoardId IS NULL` in einem atomaren `INNER JOIN`; alle öffentlichen Token-Loader validieren `isValidStatusToken` vor DB-Abfragen (kein 500 bei NUL-Bytes).
- **REST/MCP, Konten, Portal-Ersatz und Archiv:** `GET /api/v1/boards/{id}/users` liefert das volle Board-Mitgliederverzeichnis nur für Schreib-Tokens mit Live-Schreib-/Einstellungsrecht auf offenen Boards (sonst nur bereits sichtbare Karten-Ersteller/-Zuständige). `PATCH /api/v1/cards/{id}` verbietet Spaltenwechsel gesperrter archivierter Karten (`409`), stellt ungesperrte archivierte Karten beim Spaltenwechsel sauber wieder her, protokolliert `archived: false` im Verlauf und schützt `doneSince` aktiver Karten; `POST /api/v1/cards/{id}/lock` weist archivierte Karten ab (`409`). `/intern/card/[id]` und `/intern/board/[id]` nutzen `boardAllowedAccountIds`, filtern Konten/Haushaltskataloge nach Feldsichtbarkeit und blenden „Neue Karte“ auf Leih-Systemboards aus. Ersatz-Anträge speichern einen neutralen `withdrawalReason` und leiten die Ersatznummer erst beim Lesen unter Live-Zugriffs- und Feldsichtbarkeitsprüfung ab. `saveCardAction` und `saveBoardAccountsAction` prüfen Konten transaktional mit einheitlicher Fehlermeldung.
- **Inventar, Leihvorgänge und E-Mail-Outbox:** Manuelle interne Leihvorgänge (`createLoan`) legen Tracking-Karten direkt in `loanActiveStatusId` an, sodass Bestandsreservierung und Kartenstatus atomar übereinstimmen. `uploadSignedContractAction` prüft `locked.itemId === loan.itemId` unter Sperre. `maskInventoryItemDetail` maskiert `lentQuantity` bei ausgeblendetem `availability` und entfernt die veralteten Felder `loanStatusId`/`loanStatusName` (inkl. leerer `loan_status`-Optionen). Inventar-PDF-Bearbeitungen verbieten das Überschreiben von Entleiher-Verträgen (`uploadedBy === null`) und das Bearbeiten von Dateien abgelehnter/zurückgezogener Vorgänge (auch transaktional unter `FOR SHARE`). `processEmailQueue` prüft `outboxResourceActive` und Live-SMTP-Konfigurationsänderungen je Nachricht (verwirft Aufträge gelöschter Ressourcen); `pruneEmailOutbox` bereinigt auch veraltete `pending`/`sending`-Aufträge nach 14 Tagen.
- **SSO, Transaktionen, Live-Auth (`sessionVersion`) und DB-Trigger:** `resyncProfileAction` widerruft rotierte/abgelehnte Refresh-Tokens am IdP, prüft `isSsoTokenEnded` und `reloadLiveUser` vor dem Speichern und führt `provisionUser` vor `saveSession` aus. `fetchPicture` prüft die Origin strikt gegen `publicIssuer()`; optionale OIDC-Discovery-Endpunkte werden sicher geprüft; `provisionUser` prüft `isSystem`/`isActive` vor der Sub-Übernahme. `/intern/konto/verbindungen` filtert `mcpGrantBoards` auf lesbare Boards. Alle fünf verschachtelten Pool-Abfragen in sperrenden Transaktionen (`trash`, `meetings/word`, `cashbook/documents`, `cashbook/archive`, `resolutions/service`) wurden auf den laufenden Transaktions-Handle umgestellt. Alle transaktionalen Live-Akteur-Prüfungen (Boards, Einstellungen, Karten, Inventar, Kassenbuch, Finanzen, Sitzungen, Beschlüsse, Vorlagen, Papierkorb, Admin-Aktionen) prüfen `sessionVersion`, und `closeFinanceBoardLocked` sperrt/prüft auch Nicht-Antragsboards und offene Boards desselben Haushaltsjahres; `moveCashbookEntries` aktualisiert `cashbook_archive_jobs.cashbook_id`. `buildMeetingApplications` prüft Vertraulichkeit und Sichtbarkeit exportierter TOPs nach dem Rendern erneut. `setConfirmedInventoryFlag` und `moveToTrash` prüfen Eingaben vor Tippbestätigungen. `addMemberAction` und `/admin/groups/[id]` schließen Systemkonten und deaktivierte Nutzer aus. Migration 0144 ergänzt `closed_parent`/`trash_parent` auf `email_confirmation_settings` und `application_replacements`, ersetzt den `cashbook_working_files`-Trigger auf `INSERT OR UPDATE OR DELETE`, prüft `OLD.fiscal_year_id` in `enforce_fiscal_year_archive` und ergänzt `trash_parent_group` auf den Freigabetabellen.
- **Betrieb und OpenAPI:** `deploy/nginx.conf.example` drosselt alle Locations (inkl. interner vhost, `/login`, `/api/v1`), setzt `client_max_body_size 2m` als Standard mit gezielten Upload-Ausnahmen und loggt mit redigiertem Format (`orlina_redacted`, ohne Query-Strings, ohne `Referer`, redigierte Status-/Entwurfs-Tokens). `.dockerignore` schließt `.env*`, `uploads-local` und Schlüssel-/Zertifikatsdateien (`*.p12`, `*.pfx`, `*.pem`, `*.key`) aus. OpenAPI v1 dokumentiert `503`+`Retry-After` auf Anhangs-Routen, die `/boards/{id}/users`-Einschränkung und die Auslassungspflicht ausgeblendeter Betragsfelder in `BudgetPositionWrite`.

Prüfungen: `tests/audit-r10.test.ts` (reine Logik; Datenbankteile nur gegen eine isolierte migrierte Testdatenbank).
