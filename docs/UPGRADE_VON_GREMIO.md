# Upgrade von Gremio auf Orlina

Orlina ist die Weiterentwicklung von Gremio unter neuem Namen. Eine laufende
Gremio-Installation lässt sich direkt aktualisieren: Datenbank, Uploads und `.env`
bleiben, die Migrationen laufen beim ersten Start automatisch in einer Transaktion.
Geprüft ist der Weg ab Gremio 4.6.x mit synthetischen Daten. Teste ihn vor dem
Produktivsystem trotzdem mit einer Kopie der eigenen Daten.

**Es gibt keinen Weg zurück ohne Backup.** Die alte Gremio-Version kann eine bereits
migrierte Datenbank nicht mehr verwenden.

Inhalt: [1. Was sich ändert](#1-was-sich-ändert) ·
[2. Probelauf](#2-probelauf-mit-einer-kopie) · [3. Update](#3-update-durchführen) ·
[4. Zurück zu Gremio](#4-zurück-zu-gremio) · [5. Alte Boards und Jahreswechsel](#5-alte-boards-und-jahreswechsel) ·
[6. Optionale Umbenennungen](#6-optionale-umbenennungen)

## 1. Was sich ändert

Unverändert bleiben Boards, Karten, Nummern, Dateien, Freigaben, Finanzübersichten,
Kassenbücher und öffentliche Status-Links. Das bisherige öffentliche Formular bleibt
aktiv, bis du auf das Modul „Finanzanträge-Formular“ umschaltest.

- **Einmal neu anmelden:** Das Sitzungs-Cookie heißt jetzt `orlina_session`. Jede
  Person meldet sich nach dem Update einmal über das SSO neu an. Seitenleiste und
  Board-Ansichten starten einmal in der Standarddarstellung.
- **Gespeicherte Geheimnisse** (Nextcloud, SMTP, Zertifikate) bleiben lesbar, solange
  `ENCRYPTION_KEY` gleich bleibt.
- **Offene Formulare:** Wer ein öffentliches Formular vor dem Update geöffnet hat,
  sieht beim Absenden „abgelaufen“ und sendet erneut ab. API-Clients, die eine
  Einreichung von vor dem Update mit demselben `Idempotency-Key` wiederholen, erhalten
  409 und verwenden einen neuen Schlüssel.
- **API-Tokens neu erstellen:** Persönliche API-Tokens beginnen jetzt mit `orl_`. Alte
  `grm_`-Tokens werden beim Update gelöscht. Neue gibt es unter „Mein Konto → API-Tokens“.
- **MCP:** Der OAuth-Scope heißt `orlina`, `gremio` wird nicht mehr akzeptiert.
  Betroffene Verbindungen enden spätestens nach 15 Minuten und müssen im MCP-Client
  neu eingerichtet werden.
- **Anweisungs- und Überweisungsdatum** werden nicht mehr automatisch gesetzt. Die
  Felder und ihre Werte bleiben auf alten Boards erhalten und von Hand änderbar.
- **Wordvorlagen:** Beim Hochladen begrenzt die Textmarke `ORLINA_AGENDA_END` (oder
  „Ende“) den Musterbereich, `GREMIO_AGENDA_END` nicht mehr. Bereits gespeicherte
  Einstellungen der Sitzungsbereiche bleiben.
- **E-Mail-Absender:** Nur der bisherige Standardname „Gremio“ wird zu „Orlina“, ein
  selbst gewählter Name bleibt.
- **Siegel und Nextcloud:** Vorhandene Zertifikate bleiben gültig. Neue Ausweichdateien
  im Nextcloud-Archiv heißen `Name_Orlina.ext`, vorhandene `_Gremio`-Dateien bleiben.
- **Installierte App (PWA):** Das neue Icon kommt mit dem Service-Worker-Update; auf iOS
  muss die App dafür neu zum Home-Bildschirm hinzugefügt werden.

## 2. Probelauf mit einer Kopie

Spiele das Backup aus Abschnitt 3 in einem **getrennten Ordner** mit eigener Datenbank,
eigener Adresse und eigenem Port ein. Die Kopie enthält echte personenbezogene Daten:
nicht öffentlich erreichbar machen und danach löschen.

Die Kopie kennt auch die echten SMTP- und Nextcloud-Zugänge. Starte deshalb zuerst nur
die Datenbank (`docker compose up -d db`), spiele den Dump ein und schalte beides ab,
**bevor** die App startet (Nutzer- und Datenbankname an die Kopie anpassen):

```bash
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U gremio -d gremio \
  -c "UPDATE smtp_settings SET enabled = false" \
  -c "UPDATE board_archive SET enabled = false"
```

`.env` der Kopie: gleicher `ENCRYPTION_KEY`, aber eigene `APP_BASE_URL` und
`PUBLIC_BASE_URL`. Die Test-Adresse muss im SSO als Redirect-Adresse eingetragen sein.

Prüfe danach mindestens: Anmeldung, alte Boards und Karten mit Dateien, alte
Status-Links, die Summen der Finanzübersichten und den Ablauf aus Abschnitt 5.

## 3. Update durchführen

Alle Befehle im Installationsordner.

1. **App stoppen und sichern.** Datenbank, Uploads, `.env` und die alte
   `docker-compose.yml` gehören zusammen:

   ```bash
   docker compose stop app
   docker compose exec -T db pg_dump -U gremio -d gremio -Fc > vor-orlina.dump
   tar czf vor-orlina-uploads.tar.gz uploads
   cp .env vor-orlina.env
   cp docker-compose.yml vor-orlina-compose.yml
   ```

   Die Dateien enthalten Geheimnisse und personenbezogene Daten: geschützt ablegen,
   auch außerhalb des Servers.
2. **Neue `docker-compose.yml` übernehmen.** Sie zeigt auf
   `ghcr.io/leviora-studio/orlina`. Das alte Paket `ghcr.io/leviora-studio/gremio`
   bekommt keine Updates mehr. Eine eigene `docker-compose.override.yml` bleibt.
3. **Datenbanknamen festlegen.** Die neue Datei verwendet als Standard `orlina`, die
   vorhandene Datenbank heißt `gremio`. PostgreSQL übernimmt die Namen nur beim
   allerersten Start; ohne diesen Schritt kann sich die App nicht verbinden (die Daten
   bleiben unberührt). In die `.env`:

   ```
   POSTGRES_USER=gremio
   POSTGRES_DB=gremio
   ```

   Das kann dauerhaft so bleiben. Umbenennen geht auch später (Abschnitt 6).
4. **Version festlegen.** Statt `GREMIO_TAG` gilt `ORLINA_TAG`. Fehlt die Variable, wird
   ohne Rückfrage `:latest` geladen. `ENCRYPTION_KEY`, `AUTH_SECRET`,
   `POSTGRES_PASSWORD` und die `OIDC_*`-Werte unverändert lassen.
5. **Domain vorerst behalten.** `APP_BASE_URL` und `PUBLIC_BASE_URL` stecken in
   Status-Links, E-Mails und der SSO-Redirect-Adresse. Eine neue Domain ist ein eigener
   Schritt; die alte muss dann dauerhaft weiterleiten, damit alte Status-Links gehen.
6. **Starten und Protokoll ansehen:**

   ```bash
   docker compose pull
   docker compose up -d
   docker compose logs -f app
   ```

   Schlägt eine Migration fehl, wird sie vollständig zurückgerollt. Dann die Meldung
   sichern und nach Abschnitt 4 zurückgehen.
7. **Kurz prüfen:** anmelden, ein altes Board, eine Karte mit Datei, einen alten
   Status-Link und eine Finanzübersicht öffnen. Danach API-Tokens und
   MCP-Verbindungen neu einrichten.

## 4. Zurück zu Gremio

App stoppen, alte `docker-compose.yml` und `.env` zurücklegen, die Datenbank aus
`vor-orlina.dump` in eine **leere** Datenbank einspielen und `uploads` aus dem Backup
wiederherstellen. Alles, was seit dem Update eingegeben wurde, geht dabei verloren.

## 5. Alte Boards und Jahreswechsel

Alte Boards laufen nach dem Update unverändert weiter. Sie gelten aber als normale
Boards und lassen sich so keinem Haushaltsjahr zuordnen, nicht sperren und nicht
archivieren. Dafür gibt es die einmalige Umwandlung in ein Antragsboard.

### Altes Board umwandeln

Admin → **Antragsboards** → „Alte Boards umwandeln“, Eingabe `UMWANDELN` (nur Admins).
**Das lässt sich nicht rückgängig machen.** Wandle nur Boards um, auf denen
Finanzanträge liegen.

- Es bleiben: Karten samt Nummer, Status-Link, Dateien und Beträgen, Spalten,
  Freigaben und Eigentümer.
- Es ändert sich:
  - Antragsteller, E-Mail, Veranstaltungsdatum und beantragter Betrag sind fest
    eingeblendet.
  - Das automatische Wegräumen über die Done-Spalte entfällt.
  - Statt des freien Sitzungsdatums zeigt die Karte die verknüpfte Sitzung; der alte
    Wert bleibt gespeichert.
- Danach in den Board-Einstellungen unter **Pflichtspalten** alle Rollen zuordnen.
  Fehlende Spalten (oft „Zurückgezogen“ und „Verfallen“) vorher unter „Spalten“
  anlegen. Orlina rät hier bewusst nichts.

### Neues Jahr vorbereiten

1. Admin → **Jahre-Übersicht**: das neue Haushaltsjahr anlegen und die Konten
   hinzufügen. Je Konto entstehen ein Kassenbuch und eine Finanzübersicht.
2. Im neuen Jahr die Antragsboards mit allen Pflichtspalten anlegen.
3. Admin → **Antragssiegel**: das Siegelzertifikat erzeugen. Ohne Zertifikat werden
   Anträge ungesiegelt angenommen; Nachsiegeln geht nicht.
4. Admin → **Finanzanträge-Formular**: Standorte mit den neuen Antragsboards verknüpfen
   und den Link zur Datenschutzerklärung eintragen.
5. Zum Stichtag das bisherige Modul unter Admin → **Standorte** deaktivieren und das
   neue aktivieren. Dazwischen werden keine Anträge angenommen, also beides direkt
   nacheinander. Über das neue Modul gibt es **keine öffentliche API** für Anträge;
   Websites, die Anträge darüber einreichen, müssen auf `/antrag/neu` verlinken.
   Alte Status-Links und Nachreichungen laufen weiter.

### Altes Jahr abschließen

1. Das alte Haushaltsjahr anlegen und jedes Konto mit der **vorhandenen**
   Finanzübersicht (und, falls vorhanden, dem Kassenbuch) hinzufügen, statt neue
   anlegen zu lassen. Eine Übersicht gehört dabei zu genau einem Konto.
2. **Alle** alten Boards umwandeln, aus denen diese Finanzübersicht rechnet, und dem
   alten Jahr zuordnen.
3. Offene Karten in der Jahre-Übersicht unter „Übertrag ins Folgejahr“ auf ein neues
   Antragsboard verschieben. Nummer, Status-Link, Dateien, Kommentare und Verlauf
   ziehen mit.
4. Die übrigen Karten in „Zahlungen abgeschlossen“, „Verfallen“ oder „Abgelehnt“
   stellen. Das gilt auch für Karten, die früher über die Done-Spalte weggeräumt
   wurden. Den Papierkorb des Boards leeren.
5. Sperren in dieser Reihenfolge: Antragsboards, Kassenbücher, Finanzübersichten.
   Danach das Jahr archivieren. Sperren und Archivieren sind endgültig.

Darauf achten:

- **Kein Quell-Board vergessen.** Eine alte Finanzübersicht liest ihre Beträge weiter
  live aus den Quell-Boards. Bleibt eines davon nicht umgewandelt und nicht gesperrt,
  ändern spätere Bearbeitungen dort auch die bereits archivierte Übersicht.
- **Alte Boards nicht löschen.** Im Papierkorb zählen ihre Karten in der alten
  Finanzübersicht nicht mehr.
- **Alte Finanzübersichten kennen keine Einplanung.** Auf umgewandelten Boards deshalb
  die Beträge bis zum Abschluss in den bisherigen Kartenfeldern pflegen.
- **Übertragene Karten neu einplanen.** Auf neuen Antragsboards sind die alten Felder
  für Betrag, Konto und Haushaltstitel ausgeblendet. Ihre Werte zählen weiter, bis auf
  der Karte „Haushaltstitel einplanen“ ausgefüllt ist.

## 6. Optionale Umbenennungen

Nichts davon ist für den Betrieb nötig. Am besten erst, wenn Orlina stabil läuft.

### Datenbank umbenennen

Wenige Minuten Ausfall. Zuerst sichern und die App stoppen; die Datenbank läuft weiter.

```bash
docker compose exec -T db pg_dump -U gremio -d gremio -Fc > vor-umbenennung.dump
docker compose stop app
```

Prüfen, wie das Passwort gespeichert ist. Bei `t` (SCRAM, Standard ab PostgreSQL 14)
bleibt es beim Umbenennen erhalten:

```bash
docker compose exec -T db psql -U gremio -d postgres -Atc "SELECT rolpassword LIKE 'SCRAM-SHA-256%' FROM pg_authid WHERE rolname = 'gremio'"
```

Umbenennen über eine kurzlebige Hilfsrolle, weil sich die angemeldete Rolle nicht
selbst umbenennen kann:

```bash
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U gremio -d postgres -c "CREATE ROLE orlina_rename SUPERUSER LOGIN"
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U orlina_rename -d postgres -c "ALTER ROLE gremio RENAME TO orlina" -c "ALTER DATABASE gremio RENAME TO orlina"
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U orlina -d postgres -c "DROP ROLE orlina_rename"
```

Stand dort `f`, danach einmal das Passwort aus der `.env` neu setzen:
`ALTER ROLE orlina PASSWORD '…'`. Zum Schluss `POSTGRES_USER` und `POSTGRES_DB` aus der
`.env` entfernen und `docker compose up -d`. Backup-Skripte mit `-U gremio -d gremio`
auf `orlina` umstellen.

### Installationsordner umbenennen

`./pgdata` und `./uploads` ziehen mit dem Ordner um. Docker Compose leitet den
Projektnamen aber aus dem Ordnernamen ab: Im neuen Ordner gehören die laufenden
`gremio-*`-Container nicht mehr zum Projekt und belegen weiter Port 3010. Deshalb:

1. Im alten Ordner `docker compose down` (**ohne** `-v`; die Daten bleiben erhalten).
2. Ordner umbenennen, z. B. `mv /opt/gremio /opt/orlina`. Bei einem neuen Klon
   stattdessen `.env`, `pgdata/`, `uploads/` und eine vorhandene
   `docker-compose.override.yml` hinüberkopieren.
3. Im neuen Ordner `docker compose pull` und `docker compose up -d`.

Pfade in Backup-Skripten, Cronjobs und systemd-Units anpassen. Wer den Projektnamen
behalten will, setzt in der `.env` `COMPOSE_PROJECT_NAME=gremio`.

### Git-Klon

GitHub leitet die alte Adresse weiter. Dauerhaft umstellen:
`git remote set-url origin https://github.com/Leviora-Studio/orlina.git`.
