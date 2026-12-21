# Hinweise für Updates bestehender Installationen

Neue Installationen können dieses Dokument überspringen. Es beschreibt, wie sich
Migrationen auf **vorhandene** Daten auswirken und an welchen Stellen
Betreibende oder API-Clients handeln müssen.

## Allgemein

- Im Produktionsbetrieb wendet der Container beim Start automatisch alle
  ausstehenden Migrationen aus `drizzle/` an. Im Entwicklungsmodus geschieht das
  nur mit `npm run db:migrate`.
- Migrationen wirken nur vorwärts. Vor jedem Update Datenbank und `./uploads`
  sichern (siehe README, „Datensicherung“).
- Migrationen verändern vorhandene Inhalte nur dort, wo es unten ausdrücklich
  beschrieben ist. Insbesondere werden bestehende Karten nicht nachträglich
  gesperrt, und Buchungen sowie Signaturen werden nicht umgeschrieben.

## Änderungen mit Handlungsbedarf

| Migration | Änderung | Was zu tun ist |
|-----------|----------|----------------|
| `0078`, `0079` | Live-Aktualisierung über eine gemeinsame SSE-Verbindung je Tab (`/api/app/stream`) | Der Reverse-Proxy muss lange Verbindungen zulassen; die App setzt `X-Accel-Buffering: no` (siehe `deploy/nginx.conf.example`). |
| `0113` | Gelöschte Karten kommen in den Board-Papierkorb. | **API-Clients:** `DELETE /api/v1/cards/{id}` verlangt jetzt den JSON-Body `{"confirmation":"LÖSCHEN"}`, das MCP-Werkzeug `delete_card` das Argument `confirmation`. |
| `0116` | Jedes Kassenbuch erhält ein Kalenderjahr, abgeleitet aus Buchungstagen, Buchungsnummer oder Erstellungsjahr. | Enthält ein Kassenbuch Buchungstage aus mehreren Jahren, bricht das Update mit einer Meldung ab. Die Jahreszuordnung muss dann vorher geklärt werden. |
| `0121` | Pflichtspalten für Antragsboards | Bestehende Antragsboards erhalten keine automatische Zuordnung, nur einen Hinweis. Bis die Zuordnung in den Board-Einstellungen vollständig ist, sind Portal-Routing, Rückzug, Änderungseinreichung und Jahresabschluss für dieses Board gesperrt. |
| – | System-E-Mails | Nach dem Update sind SMTP-Versand und alle Empfangsbestätigungen ausgeschaltet und müssen unter *Admin → E-Mail / SMTP* bzw. je Board eingeschaltet werden. |

## Übernahme bestehender Daten

| Migration | Verhalten |
|-----------|-----------|
| `0070` | Alle vorhandenen Personen- und Gruppenfreigaben auf Boards, Finanzübersichten und Inventaren erhalten **Schreibzugriff**. Neue Freigaben beginnen mit „Lesend“. |
| `0071` | Die Bürokraft-Konfiguration ist zunächst inaktiv; es entstehen keine zusätzlichen Rechte. |
| `0074` | Jede vorhandene Sitzung erhält einen eigenen Sitzungsbereich mit genau ihren bisherigen Freigaben. Gleichnamige Sitzungen werden aus Gründen des Zugriffsschutzes nicht zusammengeführt. |
| `0087` | Das Kartenfeld „E-Mail“ (`submitter_email`) wird für bestehende Boards aktiviert. |
| `0094` | Bestehende Karten werden nicht gesperrt; ihr bisheriger Status bleibt öffentlich sichtbar. |
| `0096` | Bereits gebuchte Kassenbuchvorgänge erhalten in der Reihenfolge ihrer Anweisung nachträglich Buchungsnummern (`B-0001`, `B-0002`, …). |
| `0099`, `0100` | Bestehende Boards behalten dauerhaft die früheren Einzelfelder (Konto, Haushaltstitel, genehmigter Betrag, tatsächliche Ausgaben, Anweisungs- und Überweisungsdatum). Neue Boards bieten sie nicht mehr an. |
| `0101` | Boardtypen und Anhangseinstellungen bleiben erhalten. Nach dem Update ist das bisherige Standortformular als Antragsformular aktiv. |
| `0102`, `0103`, `0112` | Delegierte Verwaltungsrechte für Boards, Inventare und Sitzungsbereiche. Niemand wird automatisch ernannt. |
| `0106`, `0108`, `0111` | 30-Tage-Papierkorb. Vorhandene Einträge werden auf mindestens 30 Tage Aufbewahrung verlängert. Inhalte bleiben unverändert. |
| `0109` | Dauerhafte Warteschlange für Nextcloud-Archive. Karten, die bereits archiviert werden müssten, es aber noch nicht sind, werden vorgemerkt. |
| `0110` | Nextcloud-Archivierung für Kassenbücher. Sie ist standardmäßig ausgeschaltet, und alte Buchungen werden nicht nachträglich exportiert. |
| `0117` | Für alle gebuchten, datierten Vorgänge in aktiven Kassenbüchern wird einmalig ein Buchungsbeleg im neuen Layout erzeugt. Frühere Belege bleiben als frühere Stände erhalten. |
| `0118`, `0119` | Bestehende Finanzübersichten rechnen weiter über Quell-Boards, betroffene Konten und ein manuell verknüpftes Kassenbuch. Bestehende Kassenbücher ohne Konto behalten ihre bisherige Titelkatalog-Zuordnung. Neue Finanzübersichten und Kassenbücher entstehen nur noch je Konto in der Jahre-Übersicht. |

Bestehende Eigentümer bleiben bei der Einführung mehrerer Eigentümer unverändert.
