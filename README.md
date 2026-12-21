# Orlina

**Orlina** (Gremienmanagement) ist eine selbst gehostete Web-App für die Arbeit
von Gremien, etwa Studierendenvertretungen, Vereinen, Verbänden oder Ausschüssen.
Über öffentliche Formulare gehen Anträge, Feedback und Ausleihanfragen ein. Intern
bearbeitet das Gremium sie auf Kanban-Boards und verwaltet dort auch Finanzen,
Kassenbücher, Inventar, Sitzungen und Beschlüsse.

Die Anmeldung läuft ausschließlich über einen externen OIDC-Provider (SSO);
Orlina speichert keine Passwörter. Die Oberfläche ist deutschsprachig, Zeiten
gelten in Europe/Berlin. Lizenz: GNU AGPL, ausschließlich Version 3 ([Lizenz](#lizenz)).

**Inhalt:** [Funktionen](#funktionen) · [Architektur](#architektur) · [Schnellstart](#schnellstart) ·
[Konfiguration](#konfiguration) · [Deployment](#deployment) · [Betrieb](#betrieb) · [Sicherheit](#sicherheit) ·
[Projektstruktur](#projektstruktur) · [Dokumentation](#dokumentation) · [Mitwirken und Tests](#mitwirken-und-tests)

## Funktionen

| Modul | Pfade | Kurzbeschreibung |
|-------|-------|------------------|
| Boards und Anträge | `/intern/boards` | Kanban-Boards mit eigenen Spalten und Kartenfeldern, Ansichten Kanban, Liste, Tabelle und Kalender, Kommentare, Verlauf, Anhänge, Live-Aktualisierung |
| Öffentliche Eingänge | `/`, `/antrag/neu`, `/feedback`, `/status/{token}` | Antragsformular mit Standortauswahl oder geführtes Antragsportal mit gesiegeltem Antrags-PDF, Feedback, Statusseite über einen geheimen Link |
| Finanzen | `/finanzen`, `/intern/kassenbuch`, `/admin/jahre` | Haushaltspläne, Live- und Ist-Ausgaben, Kassenbücher mit zwei digitalen Unterschriften, Haushaltsjahre mit Abschluss und Archiv |
| Inventar und Ausleihe | `/intern/inventar`, `/inventar` | Gegenstände, über Karten geführte Leihvorgänge, öffentliche Ausleihanfrage, Anlagenverzeichnis |
| Sitzungen | `/intern/sitzungen` | Sitzungsbereiche, Themenspeicher, Tagesordnung mit Unter-TOPs, Export als PDF und Word |
| Beschlussregister | `/intern/beschlussregister`, `/beschlussregister` | Beschlüsse in Unterregistern mit automatischer Nummer, auf Wunsch öffentlich |
| Vorlagen | `/vorlagen` | Vorlagen für Boards, Haushaltspläne und Sitzungsbereiche |

Modulübergreifend gibt es:

- **Rollen und Freigaben:** die Rollen `admin`, `template_manager` und `user`, lesende oder schreibende Freigaben an Personen und Gruppen, mehrere Eigentümer je Ressource und delegierbare Einstellungsrechte.
- **PDF-Viewer und -Editor** in der App, mit serverseitiger PAdES-Signatur über das persönliche `.p12`-Zertifikat.
- **Nextcloud-Archivierung** (optional) pro Board und pro Kassenbuch über WebDAV.
- **System-E-Mails** über SMTP mit dauerhafter Warteschlange und einen **Papierkorb**, aus dem sich Inhalte 30 Tage lang wiederherstellen lassen.
- **Schnittstellen:** REST-API mit persönlichen Tokens (`/api/v1`), MCP-Server mit OAuth (`/api/mcp`) und eine öffentliche Einreichungs-API ohne Anmeldung (`/api/public/v1`).

Ausführliche Beschreibung: [docs/FEATURES.md](docs/FEATURES.md).

## Architektur

- **Next.js 15** (App Router), React 19 und TypeScript. Server Actions und Route Handlers laufen auf Node.js 22 im Standalone-Server.
- **PostgreSQL 16** über `pg` und Drizzle ORM. Das Schema steht in `lib/db/schema.ts`, die Migrationen in `drizzle/`.
- **Live-Updates:** PostgreSQL `LISTEN/NOTIFY` wird per Server-Sent Events an die Browser verteilt.
- **PDF:** Chromium (über `playwright-core`) erzeugt Dokumente aus HTML-Vorlagen; bearbeitet und signiert wird mit `pdf-lib`, `@signpdf` und `node-forge`.
- Weitere Bausteine: Tailwind CSS, dnd-kit, zod, iron-session, jose, sharp, webdav, nodemailer, react-pdf.

```
Browser ──HTTPS──> nginx (TLS) ──HTTP──> App-Container (Next.js, Node 22) ──> PostgreSQL-Container
                                                └── ./uploads (Volume)
```

## Schnellstart

### Voraussetzungen

| Komponente | Hinweis |
|------------|---------|
| Node.js 22 und npm | Version wie im `Dockerfile` und in der CI |
| Docker mit Compose v2 | für PostgreSQL 16 und den Betrieb |
| OIDC-Provider | siehe [SSO-Anforderungen](#sso-anforderungen) |
| Chromium | Im Docker-Image enthalten. Lokal optional: `npx playwright-core install chromium` oder `PDF_CHROMIUM_PATH` setzen. Ohne Chromium nutzen die meisten Dokumente ein einfacheres Ersatzlayout; die PDFs des Antragsportals brauchen Chromium zwingend. |

### Variante A: Lokale Testumgebung mit SSO und Beispieldaten

`bash docker/local-test/start.sh` baut den aktuellen Quellstand und startet ihn
in einem eigenständigen Compose-Stack mit lokalem OIDC-Provider, eigenen
Datenbanken und fiktiven Beispieldaten. Orlina ist danach unter
<http://localhost:3010> erreichbar. Voraussetzungen und Zugangsdaten stehen in
[docker/local-test/README.md](docker/local-test/README.md).

### Variante B: Entwicklung aus dem Quellstand

1. `npm ci` und `cp .env.example .env` ausführen. In `.env` mindestens
   `AUTH_SECRET`, `ENCRYPTION_KEY`, `OIDC_*`, `ADMIN_USER` und
   `POSTGRES_PASSWORD` setzen und dasselbe Passwort in `DATABASE_URL` eintragen
   (siehe [Konfiguration](#konfiguration)). `OIDC_INTERNAL_ISSUER` leeren, wenn
   Orlina direkt auf dem Host läuft; die Vorlage ist für den Container gedacht.
2. Den Datenbank-Port nur lokal freigeben. `docker-compose.yml` veröffentlicht
   ihn bewusst nicht. Dafür eine `docker-compose.override.yml` anlegen (sie wird
   von Git ignoriert):
   ```yaml
   services:
     db:
       ports:
         - "127.0.0.1:5432:5432"
   ```
3. Die Datenbank starten, die Migrationen anwenden und den optionalen
   Startbestand anlegen. Danach den Entwicklungsserver auf dem Port aus
   `APP_BASE_URL` starten (`.env.example` verwendet `http://localhost:3010`):
   ```bash
   docker compose up -d db
   npm run db:setup
   npm run dev -- -p 3010
   ```
4. Mit dem SSO-Benutzer aus `ADMIN_USER` anmelden. Dieses Konto wird beim
   Anlegen, also bei der ersten Anmeldung, Admin. Alle anderen Konten entstehen
   bei ihrer ersten Anmeldung als normale Nutzer.

Im Entwicklungsmodus laufen Migrationen nicht automatisch, und von den
Hintergrundaufgaben läuft nur der E-Mail-Versand. Nach jedem Update des
Quellstands deshalb `npm run db:migrate` ausführen.

**Erste Schritte** im Admin Panel (`/admin`): Gruppen und Antragsboards anlegen,
Standorte einem Ziel-Board zuordnen und ein Antragsformular aktivieren. Für
Finanzen in der Jahre-Übersicht ein Haushaltsjahr mit Konten anlegen. Optional
SMTP einrichten. Vor dem Antragsportal unter „Antragssiegel“ ein
Siegelzertifikat erzeugen.

### npm-Skripte

| Skript | Zweck |
|--------|-------|
| `npm run dev` | Entwicklungsserver (Turbopack, Standardport 3000) |
| `npm run build` / `npm start` | Produktions-Build und Start |
| `npm run lint` | ESLint |
| `npm test` | Regressionstests mit dem Node-Test-Runner über `tsx` (siehe [Tests](#mitwirken-und-tests)) |
| `npm run db:generate` | Drizzle-Migration aus dem Schema erzeugen |
| `npm run db:migrate` | Migrationen und Realtime-Trigger anwenden |
| `npm run db:seed` | Startbestand anlegen: vier Standorte, Prioritäten und die Board-Vorlage „Antragsboard“ (kein Admin, wiederholbar) |
| `npm run db:setup` | `db:migrate` und danach `db:seed` |
| `npm run openapi:yaml` | `docs/openapi-*.yaml` aus den TypeScript-Quellen erzeugen (einzeln: `openapi:public:yaml`, `openapi:internal:yaml`) |

## Konfiguration

Konfiguriert wird über Umgebungsvariablen bzw. die Datei `.env`. Vorlagen sind
[`.env.example`](.env.example) und die ausführlich kommentierte Fassung
[`.env.example.read`](.env.example.read). `lib/env.ts` prüft die Werte;
ungültige Werte verhindern den Start. Im Produktionsbetrieb lehnt die App
zusätzlich die Platzhalter-Secrets aus den Vorlagen ab.

| Variable | Pflicht | Beschreibung |
|----------|---------|--------------|
| `APP_BASE_URL` | ja | Origin des internen Bereichs ohne Pfad, zum Beispiel `https://orlina.example.org`. Daraus entstehen die OIDC-Redirect-URI und die Links in E-Mails. Standard: `http://localhost:3000`. |
| `PUBLIC_BASE_URL` | – | Eigene Origin für öffentliche Status-, PDF- und Download-Links. Standard: `APP_BASE_URL`. |
| `RESOLUTIONS_BASE_URL` | – | Eigene Origin für das öffentliche Beschlussregister. Ohne Wert liegt es unter `PUBLIC_BASE_URL/beschlussregister`. |
| `AUTH_SECRET` | ja | Mindestens 32 Zeichen (`openssl rand -base64 48`). Verschlüsselt das Session-Cookie; daraus werden HMAC-Schlüssel für einzelne Zwecke abgeleitet. Eine Änderung beendet alle Sitzungen. |
| `ENCRYPTION_KEY` | ja | 64 Hex-Zeichen (`openssl rand -hex 32`). AES-256-GCM-Schlüssel für gespeicherte Geheimnisse (Nextcloud- und SMTP-Passwörter, Signaturzertifikate, Siegelschlüssel). Geht er verloren, sind diese Daten nicht mehr lesbar. |
| `OIDC_ISSUER` | ja | Öffentlicher Issuer des SSO; muss exakt dem `issuer` der Discovery entsprechen. In Produktion bei öffentlichen Hosts `https`. |
| `OIDC_INTERNAL_ISSUER` | – | Issuer-Adresse für Aufrufe vom Server aus (Token, JWKS, UserInfo, Introspection), wenn sie sich von `OIDC_ISSUER` unterscheidet, etwa innerhalb von Docker. |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | ja | Zugangsdaten des vertraulichen OIDC-Clients. |
| `ADMIN_USER` | empfohlen | SSO-Benutzername (`preferred_username`), der beim Anlegen seines Kontos Admin wird. Standard: `admin`. Unbedingt auf den gewünschten Benutzernamen setzen. |
| `DATABASE_URL` | ja | PostgreSQL-Verbindung. Im Compose-Betrieb setzt `docker-compose.yml` den Wert selbst. Für eine externe Datenbank TLS aktivieren, etwa mit `?sslmode=require`. |
| `POSTGRES_PASSWORD` | Compose | Passwort des Datenbank-Containers; ohne Wert bricht `docker compose` ab. Gilt nur bei der ersten Initialisierung von `./pgdata`. |
| `POSTGRES_USER`, `POSTGRES_DB` | – | Nutzer- und Datenbankname des Containers (Standard `orlina`, nur bei der ersten Initialisierung wirksam). |
| `UPLOAD_DIR` | – | Verzeichnis für Anhänge und Profilbilder. Standard: `./uploads`, im Container `/app/uploads`. |
| `CORS_ALLOWED_ORIGINS` | – | Exakte Browser-Origins, getrennt durch Komma oder Leerzeichen, die `/api/public/v1` und `/api/v1` von fremden Domains aufrufen dürfen. Leer bedeutet: keine CORS-Header. `*` und Muster werden abgewiesen. |
| `PDF_CHROMIUM_PATH` | – | Pfad zu Chromium. Im Image ist `/usr/bin/chromium` gesetzt; ohne Wert nutzt `playwright-core` seinen eigenen Browser-Cache. |
| `PDF_CHROMIUM_NO_SANDBOX` | – | Mit `1` startet Chromium ohne Namespace-Sandbox (im Image gesetzt, siehe [Sicherheit](#sicherheit)). |
| `PDF_CHROMIUM_IDLE_MS` | – | Leerlaufzeit in Millisekunden, nach der Chromium beendet wird. Standard: 60000. |
| `PDF_RENDERER` | – | Mit `legacy` werden PDFs immer im einfacheren pdf-lib-Layout erzeugt, ohne Chromium. Gilt nicht für die PDFs des Antragsportals. |
| `ORLINA_TAG` | – | Image-Tag für `docker compose`. Standard: `latest`. |
| `AUTH_TRUST_HOST` | – | Wird akzeptiert, hat aber keine Wirkung. Die App wertet Proxy-Header immer aus, siehe [Sicherheit](#sicherheit). |

### SSO-Anforderungen

- Ein vertraulicher Client mit Authorization-Code-Flow und PKCE (`S256`). Orlina fragt die Scopes `openid profile email offline_access` an.
- Redirect-URI `<APP_BASE_URL>/api/auth/callback`, Post-Logout-Redirect `<APP_BASE_URL>/`.
- Die Discovery liefert `end_session_endpoint` und `introspection_endpoint`. Orlina prüft laufende Sitzungen spätestens alle fünf Minuten per Introspection; ist sie nicht erreichbar, wird der Zugriff gesperrt.
- Der Provider muss `preferred_username` eindeutig und unveränderlich vergeben. `offline_access` ist optional und ermöglicht Anmeldungen von bis zu 14 Tagen.

Details, auch zu Keycloak: [docs/FEATURES.md](docs/FEATURES.md#sso-sitzungen-und-lokale-nutzersperre).

## Deployment

Empfohlen ist Docker Compose hinter genau einem nginx, der TLS terminiert:
`.env` aus `.env.example` mit echten Werten anlegen, dann `docker compose up -d`.
Das startet die Dienste `db` (PostgreSQL 16) und `app`.

- **Image:** `ghcr.io/leviora-studio/orlina`, gebaut von der CI. Tags: `latest` (Stand von `main`), Versions-Tags aus Git-Tags `v*` (zum Beispiel `0.9.0`) und `sha-<commit>`. Für Produktion einen festen Tag setzen, etwa `ORLINA_TAG=0.9.0`. Zum Bauen aus dem Quellstand in `docker-compose.override.yml` beim Dienst `app` die Einträge `build: .`, `image: orlina:local` und `pull_policy: build` ergänzen.
- **Ports und Daten:** Der Container lauscht auf 3000 und ist nur unter `127.0.0.1:3010` erreichbar; die Datenbank hat keinen Host-Port. `./pgdata` (PostgreSQL) und `./uploads` (Dateien) liegen außerhalb des Images und müssen erhalten und gesichert werden.
- **Umgebung:** Compose setzt im App-Container `NODE_ENV=production`, `TZ=Europe/Berlin`, `DATABASE_URL` (Dienst `db`) und `UPLOAD_DIR=/app/uploads`. Diese Werte haben Vorrang vor der `.env`.
- **Start:** Beim Start werden die Migrationen automatisch angewendet, ein Startbestand wird nicht angelegt. Den optionalen Startbestand erzeugt `npm run db:seed` aus einem Quellstand (Datenbank-Port dafür vorübergehend wie im Schnellstart freigeben); alternativ legt man die Daten in der Oberfläche an.
- **Härtung:** Der App-Container läuft ohne root-Rechte, mit schreibgeschütztem Dateisystem (beschreibbar sind nur Uploads und tmpfs), ohne Linux-Capabilities, mit `no-new-privileges` und mit Grenzen für Speicher und Prozesse.
- **nginx:** Vorlage in [`deploy/nginx.conf.example`](deploy/nginx.conf.example). Sie weist unbekannte Host-Header ab, reicht `Host`, `X-Forwarded-*` und `X-Real-IP` weiter und begrenzt Request-Bodies auf 2 MB, mit Ausnahmen für Upload-Pfade (bis 105 MB für das Antragsformular mit vier Dateien). Außerdem erlaubt sie lange SSE-Verbindungen. Hostnamen und Zertifikatspfade sind an die eigene Installation anzupassen.

## Betrieb

**Updates:** `docker compose pull && docker compose up -d`, bei festem
`ORLINA_TAG` nach dem Anpassen des Tags. Neue Migrationen laufen beim Start
automatisch und wirken nur vorwärts. Deshalb vor jedem Update sichern; für die
Rückkehr zu einer älteren Version die Sicherung zurückspielen. Hinweise zu
älteren Installationen: [docs/UPGRADE_NOTES.md](docs/UPGRADE_NOTES.md).

**Datensicherung:**

- Datenbank, zum Beispiel: `docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > orlina-$(date +%F).dump`
- Das Verzeichnis `./uploads`, möglichst zeitgleich mit der Datenbank.
- Die `.env`, vor allem `ENCRYPTION_KEY`. Ohne ihn lassen sich gespeicherte Zugangsdaten, Zertifikate und der Siegelschlüssel nicht mehr entschlüsseln.
- Nextcloud-Archive liegen außerhalb von Orlina und werden dort gesichert.

**Hintergrundaufgaben** laufen im Produktionsbetrieb im App-Prozess; ein separater Worker ist nicht nötig.

| Aufgabe | Takt |
|---------|------|
| E-Mail-Warteschlange | alle 15 Sekunden (auch im Entwicklungsmodus) |
| Nextcloud-Archive, Kassenbuch-Dokumente und -Archive | 30 Sekunden nach dem Start, danach alle 10 Minuten |
| Antrags-PDFs wiederholen, abgelaufene Antragsentwürfe löschen | alle 2 Minuten; gelöscht wird einmal täglich ab 03:00 Uhr |
| Papierkorb nach 30 Tagen leeren | Prüfung jede Minute, Lauf einmal täglich ab 03:00 Uhr (nach einem späteren Start nachgeholt) |
| Done-Spalten archivieren | jede Minute, zur eingestellten Uhrzeit des Boards |
| Abgelaufene Idempotenz-Schlüssel und MCP-/OAuth-Zugangsdaten | täglich bzw. stündlich |

**Grenzen:** Orlina ist für **eine App-Instanz** ausgelegt. Rate-Limits liegen
im Arbeitsspeicher, Live-Updates werden prozessintern verteilt und
Hintergrundaufgaben laufen pro Prozess. Mehrere Instanzen bräuchten einen
geteilten Speicher, etwa Redis. Uploads sind auf 25 MB pro Datei begrenzt. Der
Healthcheck `GET /api/health` kommt ohne Datenbankzugriff aus.

## Sicherheit

Sicherheitslücken bitte **nicht** öffentlich melden, sondern wie in
[SECURITY.md](SECURITY.md) beschrieben.

Umgesetzte Maßnahmen (Auswahl):

- Anmeldung nur per OIDC mit PKCE, `state` und `nonce`, Prüfung des ID-Tokens und regelmäßiger Introspection. Das Session-Cookie ist verschlüsselt, `HttpOnly`, `SameSite=Lax` und über HTTPS `Secure` mit `__Host-`-Präfix.
- Berechtigungen werden in jedem Handler serverseitig geprüft. REST und MCP erlauben nie mehr als die Weboberfläche, und ausgeblendete Felder werden nicht ausgeliefert.
- Gespeicherte Geheimnisse sind mit AES-256-GCM verschlüsselt. Rate-Limits und Idempotenz arbeiten mit HMAC-Werten; die App speichert keine IP-Adressen im Klartext.
- Öffentliche Formulare haben einen Honeypot, eine signierte Zeitfalle und eigene Rate-Limits. Status-Links sind zufällige Tokens und erscheinen nie im internen Bereich.
- Uploads werden über Dateiendung, MIME-Typ und die ersten Bytes geprüft und mit festem Content-Type und `nosniff` ausgeliefert. Ein Virenscan findet nicht statt.
- Verbindungen zu Nextcloud laufen nur über `https` zu öffentlichen Hosts, mit Prüfung der DNS-Auflösung und ohne Weiterleitungen.

Pflichten im Betrieb und bekannte Kompromisse:

- Für `AUTH_SECRET` und `ENCRYPTION_KEY` echte Zufallswerte verwenden. HSTS setzt der Reverse-Proxy.
- Die App vertraut `X-Forwarded-*` und `X-Real-IP`. Sie darf deshalb nur über **genau einen** vertrauenswürdigen Reverse-Proxy erreichbar sein, der fremde Host-Header abweist. Port 3010 darf nicht öffentlich erreichbar sein.
- Chromium läuft im Container ohne eigene Sandbox; es rendert nur serverseitig erzeugte Vorlagen, ohne Skripte und ohne Netzwerkzugriff. Die CSP enthält keine strikte `script-src`-Regel. Im Compose-Netz läuft die Datenbankverbindung ohne TLS.

Bewusste Sicherheits- und Designentscheidungen sind im Abschnitt
„Sicherheits-/Design-Entscheidungen“ von [`CLAUDE.md`](CLAUDE.md) begründet.

## Projektstruktur

```
app/                Seiten und Route Handlers (App Router)
components/         React-Komponenten
lib/                Fachlogik, Berechtigungen, Datenzugriff (Schema: lib/db/schema.ts)
drizzle/            SQL-Migrationen
scripts/            Migration, Seed, OpenAPI-Erzeugung, Hilfsprozesse
tests/              Regressionstests (tests/*.test.ts) und Browser-Prüfungen (tests/browser/)
docs/               API- und Fachdokumentation
deploy/             nginx-Vorlage, Demo-Daten für Staging
docker/local-test/  lokale Testumgebung mit SSO
public/, app/fonts/ statische Dateien, eingebettete Schriften
orlina-assets/      Quelldateien der Marke (Logos, Icons)
```

## Dokumentation

| Dokument | Inhalt |
|----------|--------|
| [docs/FEATURES.md](docs/FEATURES.md) | Funktionen im Detail |
| [docs/UPGRADE_NOTES.md](docs/UPGRADE_NOTES.md) | Hinweise für Updates bestehender Installationen |
| [docs/API.md](docs/API.md) | REST-API `/api/v1` (Tokens, Scopes, Endpunkte); Swagger UI nach Anmeldung unter `/api/v1/docs` |
| [docs/PUBLIC_API.md](docs/PUBLIC_API.md) | Öffentliche API `/api/public/v1`; Swagger UI unter `/api/public/docs` |
| [docs/MCP.md](docs/MCP.md) | MCP-Server und OAuth-Freigaben |
| [docs/openapi-v1.yaml](docs/openapi-v1.yaml), [docs/openapi-public.yaml](docs/openapi-public.yaml) | OpenAPI-Spezifikationen (generiert) |
| [docs/ANTRAGSPORTAL_PLAN.md](docs/ANTRAGSPORTAL_PLAN.md) | Konzept des Antragsportals |
| [docs/CASHBOOK_IMPLEMENTATION.md](docs/CASHBOOK_IMPLEMENTATION.md) | Umsetzungsplan Kassenbuch (englisch) |
| [docs/CONFIRMATION_AUDIT.md](docs/CONFIRMATION_AUDIT.md) | Übersicht der Bestätigungsdialoge (englisch) |
| [`CLAUDE.md`](CLAUDE.md) | Fachkonzept, Datenmodell und Architekturentscheidungen; die ausführliche, maßgebliche Referenz |
| [DESIGN.md](DESIGN.md) | Gestaltungsvorgaben für Oberfläche und PDFs |
| [tests/browser/README.md](tests/browser/README.md) | Browser- und HTTP-Prüfungen (englisch) |
| [orlina-assets/README.md](orlina-assets/README.md) | Markenpaket |

## Mitwirken und Tests

Beiträge über Issues und Pull Requests sind willkommen. Grundregeln:

- Fachliche Änderungen in [`CLAUDE.md`](CLAUDE.md) mitpflegen, API-Änderungen in `docs/API.md` bzw. `docs/PUBLIC_API.md`. Die OpenAPI-YAML-Dateien nur mit `npm run openapi:yaml` erzeugen, nie von Hand bearbeiten.
- Vorhandene Helfer für Berechtigungen, Validierung und Datenzugriff verwenden. Neue Produktionsabhängigkeiten vorher abstimmen.
- Keine Netzwerk- oder Dateioperationen, während Datenbanksperren gehalten werden. Tests nie gegen Produktions- oder normale Entwicklungsdaten laufen lassen.

Vor einem Pull Request `npx tsc --noEmit`, `npm run lint` und `git diff --check`
ausführen. `npm test` braucht eine vollständige Konfiguration wie in
`.env.example` und eine **isolierte, migrierte** Testdatenbank; viele Tests
schlagen ohne Datenbank fehl. Die CI führt jede Testdatei einzeln mit eigenem
Upload-Verzeichnis aus:

```bash
export DATABASE_URL=postgres://orlina:PASSWORT@localhost:5432/orlina_workflows_test_local
npm run db:migrate
for f in tests/*.test.ts; do UPLOAD_DIR="$(mktemp -d)" npx tsx --test "$f"; done
```

Einige Migrations- und Browser-Tests brauchen eigene leere Datenbanken oder einen
separaten Produktions-Build ([tests/browser/README.md](tests/browser/README.md)).
Die CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) führt Lint,
Typprüfung, `npm audit` und die Tests aus. Bei Pushes auf `main` und bei
Versions-Tags baut sie außerdem das Image und lädt es hoch.

## Lizenz

Copyright (C) 2026 Leviora Studio

Orlina ist freie Software unter der **GNU Affero General Public License,
Version 3** (`AGPL-3.0-only`); der Volltext steht in [`LICENSE`](LICENSE). Es
gilt ausschließlich Version 3. Spätere Versionen der AGPL gelten nur, wenn der
Rechteinhaber sie ausdrücklich freigibt.

Wer eine veränderte Version über ein Netzwerk anbietet, zum Beispiel als
gehostete Web-App, muss den Nutzern den vollständigen Quellcode dieser Version
zugänglich machen. Die Software wird ohne jede Gewährleistung bereitgestellt.
