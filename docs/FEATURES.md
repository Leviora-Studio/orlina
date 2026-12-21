# Orlina: Funktionen im Detail

Dieses Dokument beschreibt die Funktionen aus Sicht von Nutzenden und Betreibenden.
Installation und Betrieb stehen in der [README](../README.md). Die ausführliche,
maßgebliche Fachreferenz mit Datenmodell und allen Regeln ist
[`CLAUDE.md`](../CLAUDE.md); Hinweise für Updates bestehender Installationen
stehen in [UPGRADE_NOTES.md](UPGRADE_NOTES.md).

**Inhalt**

1. [Rollen, Freigaben und Eigentum](#rollen-freigaben-und-eigentum)
2. [Öffentliche Bereiche](#öffentliche-bereiche)
3. [Antragsportal für Finanzanträge](#antragsportal-für-finanzanträge)
4. [Boards und Karten](#boards-und-karten)
5. [Finanzen, Kassenbuch und Haushaltsjahre](#finanzen-kassenbuch-und-haushaltsjahre)
6. [Inventar und Ausleihe](#inventar-und-ausleihe)
7. [Sitzungen und Tagesordnungen](#sitzungen-und-tagesordnungen)
8. [Beschlussregister](#beschlussregister)
9. [PDF-Viewer, -Editor und digitale Signatur](#pdf-viewer--editor-und-digitale-signatur)
10. [Nextcloud-Archivierung](#nextcloud-archivierung)
11. [System-E-Mails und Empfangsbestätigungen](#system-e-mails-und-empfangsbestätigungen)
12. [SSO-Sitzungen und lokale Nutzersperre](#sso-sitzungen-und-lokale-nutzersperre)
13. [Live-Aktualisierung](#live-aktualisierung)
14. [Papierkorb und Bestätigungseingaben](#papierkorb-und-bestätigungseingaben)
15. [Schnittstellen](#schnittstellen)

## Rollen, Freigaben und Eigentum

- **Globale Rollen:** `admin` darf alles und hat als einzige Rolle Zugang zum
  Admin Panel. `template_manager` verwaltet zusätzlich Vorlagen. `user` sieht
  freigegebene Inhalte und darf eigene Boards, Inventare und Sitzungsbereiche anlegen.
  Rollenwechsel nimmt nur ein Admin vor, bestätigt mit den Wörtern `ADMIN`,
  `TEMPLATE` bzw. `ENTZIEHEN`. Der letzte Admin und das eigene Konto lassen sich
  nicht herabstufen.
- **Gruppen** legt nur ein Admin an. Eine Person kann mehreren Gruppen angehören.
- **Freigaben** an Personen oder Gruppen sind *lesend* oder *lesend und
  schreibend*. Direkte und Gruppenfreigaben werden kombiniert; jede passende
  Schreibfreigabe hat Vorrang. Lesende können Inhalte ansehen, suchen und
  herunterladen, aber nichts verändern.
- **Mehrere Eigentümer:** Boards, Finanzübersichten und Inventare können mehrere
  gleichberechtigte Eigentümer haben. Unter *Einstellungen → Eigentum & Löschen*
  ernennt man weitere aktive Personen mit `ERNENNEN`. Eigentümer können mit
  `ENTZIEHEN` selbst austreten; anderen die Eigentümerschaft entziehen darf nur ein
  Admin. Der letzte Eigentümer ist auch gegenüber Admins geschützt.
- **Begrenzte Verwaltungsrechte:** Auf normalen Boards, Antragsboards,
  Inventaren und Sitzungsbereichen können Eigentümer und Admins Personen mit
  Schreibzugriff einzelne Einstellungsbereiche übertragen (*Verwaltungsrechte
  vergeben*). Ohne aktuellen Schreibzugriff ruhen diese Rechte sofort. Löschen,
  Eigentümerschaft und das Ernennen weiterer Personen bleiben Eigentümern und
  Admins vorbehalten.
- **Bürokraft auf einem Board:** Unter *Board-Einstellungen → Bürokraft
  aktivieren* lässt sich eine bereits lesend berechtigte, aktive Person
  auswählen, mit getrennt festgelegten Ausgangs- und Zielspalten. Ohne normales
  Schreibrecht darf sie ausschließlich diese Statuswechsel vornehmen; die Inhalte
  der Karten bleiben schreibgeschützt. Direkte oder Gruppen-Schreibrechte haben
  Vorrang. Die Funktion erteilt selbst keine Board-Freigabe.

## Öffentliche Bereiche

- **Antragsformular mit Standortauswahl** (`/`): Pflichtfeld Standort, dazu
  Uploads (Finanzantrag, Studierendenausweis, Anlage A/B). Je Standort legt der
  Admin unter *Admin → Standorte* das Ziel-Board und die Zielspalte fest; nur
  Standorte mit gültigem Ziel lassen sich aktivieren. Vor der Zuordnung müssen die
  benötigten Kartenfelder des Ziel-Boards aktiviert sein. Schutz gegen Spam:
  Honeypot, signierte Zeitfalle und Rate-Limits. Alternativ zum Standortformular
  lässt sich das [Antragsportal](#antragsportal-für-finanzanträge) aktivieren;
  es ist immer höchstens eines der beiden Module aktiv.
- **Eingangsbestätigung als PDF** mit einem zufälligen, geheimen Status-Link.
  Orlina verschickt den Link nicht von selbst per E-Mail, außer eine
  E-Mail-Bestätigung ist aktiviert.
- **Statusseite** (`/status/{token}`): aktuellen Status ansehen, Dokumente
  herunterladen (der Studierendenausweis bleibt intern) und weitere PDFs
  nachreichen. Nachgereichte Dateien lassen sich nicht ändern oder löschen. In
  Archiv-Trigger-Spalten und in den Abschlussspalten von Antragsboards sind
  allgemeine Nachreichungen gesperrt.
- **Feedback** (`/feedback`): ein Formular wie für Anträge, nur ohne Dateien.
  Statt Standorten gibt es Feedback-Bereiche (*Admin → Umfragen*), die ebenfalls
  auf ein Board und eine Spalte verweisen. Name und E-Mail sind optional; ohne
  Namen wird „Anonym“ gespeichert. Jede Einreichung erzeugt eine normale Karte und
  einen unveränderlichen Schnappschuss. Die öffentliche Statusseite
  (`/feedback/status/{token}`) zeigt deshalb immer die ursprüngliche Einreichung.
- **Inventar und Ausleihe** (`/inventar`): vom Admin freigegebene Inventare
  durchsuchen und Gegenstände zur Ausleihe anfragen. Öffentlich sichtbar ist nur
  eine feste Auswahl: Bezeichnung, Kategorie, Verfügbarkeit und gegebenenfalls
  „entliehen bis“, ohne Person. Über `/inventar/status/{token}` lässt sich der
  Vertrag herunterladen, unterschrieben hochladen oder die Anfrage zurückziehen.
- **Beschlussregister** (`/beschlussregister`) und **Antragssiegel**
  (`/antragssiegel`, Prüfung von Antrags-PDFs und Bescheiden), siehe unten.

## Antragsportal für Finanzanträge

Das Modul „Finanzanträge-Formular“ nimmt Anträge über einen geführten Assistenten
an (`/antrag/neu`). Antragstellende laden zuerst den Studierendenausweis hoch und
erhalten einen **Entwurfslink**, der 30 Tage nach der letzten Änderung abläuft.
Danach füllen sie Schritt für Schritt aus:

1. Angaben zur Person
2. Veranstaltung
3. Kostenaufstellung
4. Anlage A (Kauf auf Rechnung, mit Produktlink und Vergleichsangeboten ab einer
   je Standort einstellbaren Grenze)
5. Anlage B (Kauf auf Quittung, mit Bankdaten)

Orlina erzeugt daraus ein gebündeltes, **gesiegeltes** Antrags-PDF, das sich nach
der Einreichung nicht mehr ändert. Für dieses Modul gibt es weder einen
Upload-Weg noch eine öffentliche API.

Intern legt das Gremium je Antragsposition Konto und Haushaltstitel fest,
erfasst genehmigte Beträge und erzeugt einen Antragsbescheid (Annahme oder
Ablehnung), der signiert werden kann. Ein Antrag wird dauerhaft gesperrt, sobald
er eine Sperrspalte erreicht und die Sperre bestätigt wird. Bis dahin können
Antragstellende über den Status-Link eine Änderung einreichen (in dafür
freigegebenen Spalten) oder den Antrag zurückziehen.

Hinweise für den Betrieb:

- **Chromium ist Voraussetzung** für Antrags-PDF, Bescheid und das PDF zum
  Entwurfslink; ein Ersatzlayout gibt es hier nicht. Fehlt Chromium, scheitern
  Vorschau und PDF-Erzeugung mit einer Meldung. Für bereits eingereichte Anträge
  holt ein Hintergrundauftrag die PDF-Erzeugung nach.
- **Siegelzertifikat:** Vor dem Start unter *Admin → Antragssiegel* ein
  Zertifikat erzeugen (RSA 3072, zehn Jahre gültig) oder als `.p12` hochladen.
  Ohne Zertifikat werden Anträge ungesiegelt angenommen; nachträglich siegeln
  lassen sie sich nicht. Schlüssel und Passwort liegen mit `ENCRYPTION_KEY`
  verschlüsselt in der Datenbank. Fingerabdrücke und die Prüffunktion stehen
  öffentlich unter `/antragssiegel`.
- Ein Hintergrundlauf wiederholt ausstehende PDF-Aufträge alle zwei Minuten und
  löscht abgelaufene Entwürfe samt Ausweisdatei einmal täglich ab 03:00 Uhr
  (Europe/Berlin).
- **Pflichtspalten:** Antragsboards brauchen eine vollständige Zuordnung der
  Pflichtspalten: Sperrspalte, Abgelehnt (selbst eine Sperrspalte),
  Zurückgezogen, Verfallen, Zahlungen abgeschlossen und bei aktivem
  Quittungsbereich auch Quittungsquelle und -ziel. Solange die Zuordnung
  unvollständig ist, zeigt das Board einen Hinweis, und Portal-Routing, Rückzug,
  Änderungseinreichung und Jahresabschluss sind gesperrt. `npm run db:seed` legt
  die Vorlage „Antragsboard“ mit bereits zugeordneten Rollen an.
- Vor dem Produktivbetrieb die Finanzordnung um die Einreichung über das Portal
  ergänzen und unter *Admin → Finanzanträge-Formular* den Link zur
  Datenschutzerklärung eintragen.

Konzept und Entscheidungen: [ANTRAGSPORTAL_PLAN.md](ANTRAGSPORTAL_PLAN.md).

## Boards und Karten

- **Mehrere Kanban-Boards** mit je Board festgelegten Spalten, Sortierung per
  Drag-and-drop, Kommentaren und einem Aktivitäts- und Statusverlauf je Karte.
  Ein Board ist unabhängig vom öffentlichen Formular nutzbar.
- **Ansichten:** Kanban, gruppierte Liste, Tabelle (Spalten wählbar und
  sortierbar) und Kalender nach Deadline oder Sitzung. Suche und Filter bleiben
  beim Wechsel der Ansicht erhalten. Die gewählte Ansicht wird im Browser für
  jede Person und jedes Board gespeichert.
- **Boardtypen:** Normale Boards kann jede Person anlegen; sie haben einen
  allgemeinen Dateibereich. **Antragsboards** legt nur die Administration an
  (*Admin → Antragsboards* oder im Haushaltsjahr). Bei der Anlage werden die
  festen Anhangsbereiche gewählt (Finanzantrag, Anlage A/B, Studierendenausweis,
  Quittungen); danach sind Boardtyp und Bereiche unveränderlich.
- **Kartenfelder** lassen sich je Board ein- und ausblenden, zum Beispiel
  Antragsteller, E-Mail, Priorität, Deadline, Sitzung, Beschlussreferenz,
  beantragter Betrag, automatische Antragsnummer und Notizen. Aktivierte Felder
  dürfen leer bleiben. Ausgeblendete Werte bleiben gespeichert, werden aber an
  keiner Stelle ausgeliefert. Ältere Boards bieten zusätzlich die früheren
  Einzelfelder für Konto, Haushaltstitel, genehmigten Betrag, tatsächliche
  Ausgaben, Anweisungs- und Überweisungsdatum. Neue Boards nutzen dafür die
  Einplanung von Haushaltstiteln. Erstellen und Bearbeiten speichern automatisch.
- **Haushaltstitel einplanen** (Antragsboards): Betrag, Konto und Haushaltstitel
  je Zeile; die Auswahl stammt aus dem Haushaltsplan des Kontos. Wer die
  Finanzübersicht lesen darf, wird vor dem Speichern gewarnt, wenn eine
  Einplanung den Ansatz eines Titels übersteigt.
- **Dauerhafte Sperre** (Antragsboards): Eine bestätigte Sperre lässt sich nicht
  aufheben. Danach sind nur noch Spaltenwechsel, Quittungen und begründete
  Korrektureinträge der Einplanung möglich.
- **Anweisungsformular je Board:** Eigentümer und Admins hinterlegen in den
  Board-Einstellungen eine PDF-Vorlage. Wer Schreibzugriff hat, öffnet sie auf
  einer Karte im PDF-Editor. Beim Speichern entsteht ein interner Anhang
  `<Antragsnummer>_Anweisung1.pdf`, `<Antragsnummer>_Anweisung2.pdf` usw. (ohne
  Antragsnummer `Anweisung1.pdf`). Anweisungen sind nie über den Status-Link sichtbar.
- **Interne Dateiordner** an der Karte: Ordner anlegen, Anhänge umbenennen und verschieben.
- **Meine Aufgaben** (`/intern/aufgaben`): eigene und zugewiesene Karten über
  alle Boards hinweg. Je Board einstellbar sind Sichtbarkeit, ausgeschlossene
  Spalten und angezeigte Felder.
- **Startseite** (`/intern`): Abschnitte für Aufgaben, Boards,
  Finanzübersichten, Inventare, Sitzungsbereiche, Beschlussregister und
  Kassenbücher. Über *Startseite anpassen* lassen sie sich ein- und ausblenden
  und umsortieren.
- **Statistik** (`/intern/board/{id}/statistik`) und **Board-Archiv**: Auf
  normalen Boards räumt eine Done-Spalte erledigte Karten täglich zur
  eingestellten Uhrzeit ins Archiv. Gelöscht wird dabei nichts.
- **Trigger-Spalten:** Nachreichung, Rückmeldung bzw. Quittungen, Done (nur
  normale Boards) und Nextcloud-Archiv. Beim Auslösen können sie optional alle
  Zuweisungen entfernen und weitere Personen zuweisen.
- **Dateiprotokoll:** Jede Dateiaktion an Karten und Inventargegenständen wird
  unveränderlich protokolliert, mit Person, Zeitpunkt und SHA-256.

## Finanzen, Kassenbuch und Haushaltsjahre

- **Haushaltsjahre** (*Admin → Jahre-Übersicht*): Für jedes Konto eines Jahres
  entstehen genau ein Kassenbuch und eine Finanzübersicht. Antragsboards werden
  einem Jahr zugeordnet. Diese Bestände gehören dem Systemkonto und werden von
  allen Admins verwaltet. Ein Jahr wird in fester Reihenfolge abgeschlossen:
  erst die Antragsboards, dann die Kassenbücher, dann die Finanzübersichten.
  Offene Anträge lassen sich ins Folgejahr übertragen. Abgeschlossene Jahre
  werden archiviert und stehen danach nur noch lesend unter `/archiv` zur
  Verfügung, für Admins und Personen mit Archiv-Freigabe.
- **Finanzübersichten** (`/finanzen`): Haushaltsplan mit Einnahmen und Ausgaben,
  Haushaltstiteln und „davon“-Positionen, optionalem Restbetrag zum Jahresende,
  Live-Ausgaben (Buchungen plus offene Einplanungen), tatsächliche Ausgaben und
  eine Antragsübersicht. Export als Excel (blattgeschützt) und als PDF.
  Finanz-Schreibrechte erlauben die Bearbeitung des Haushaltsplans.
  Finanzübersichten, die vor der Einführung der Haushaltsjahre angelegt wurden,
  rechnen weiter über ausgewählte Quell-Boards. Dort kann je Quelle eine Spalte
  „Verfallen“ gewählt werden, deren Karten aus den Live-Ausgaben herausfallen.
- **Kassenbuch** (`/intern/kassenbuch`): Erfasst werden Auszahlungen zu einem
  gesperrten Antrag (mit ausgewählten Quittungen) oder für Geschäftsbedarf. Eine
  Buchung braucht zwei Unterschriften: Die erste Person unterschreibt die von
  Orlina erzeugte Anweisungsanordnung digital, die zweite Person unterschreibt
  ebenfalls und weist an. Gebuchte Vorgänge sind unveränderlich; Fehler werden
  über Korrekturbuchungen mit Begründung behoben. Jede Buchung erhält eine
  eindeutige Buchungsnummer und später einen Buchungstag. Unterlagen werden als
  eigenständige, prüfsummengesicherte Kopien abgelegt. Eine optionale Bürokraft
  sieht erteilte Anweisungen und hakt sie ab. Weitere Funktionen: Reports als
  PDF, Export und Arbeitsdateien („Bearbeitungshilfen“). Für das Kassenbuch gibt
  es keine REST- oder MCP-Funktionen.

## Inventar und Ausleihe

`/intern/inventar` ist ein eigenes Modul mit eigenen Listen und Feldern, aber
demselben Zugriffsmodell wie Boards. Es verwaltet Gegenstände mit Stückzahlen,
Gruppen, Mängelhistorie, Belegen und Inventarnummern; defekte oder verlorene
Stücke landen im Archiv. **Leihvorgänge laufen über Karten:** Jedes Inventar
kann ein automatisch angelegtes Board erhalten, auf dem jeder Vorgang als Karte
liegt, und die Spalte der Karte bestimmt den Status des Vorgangs. Das
**Gesamtinventar** (`/intern/inventar/gesamt`) listet als Anlagenverzeichnis über
alle einbezogenen Inventare hinweg alle Gegenstände ab einem einstellbaren
Mindestpreis, mit CSV-Export. Welche Inventare öffentlich sind und ins
Gesamtinventar einfließen, entscheidet der Admin.

## Sitzungen und Tagesordnungen

Unter **Sitzungen** (`/intern/sitzungen`, mobil unter „Mehr“) legt man zuerst
einen **Sitzungsbereich** an und gibt ihn Personen oder Gruppen lesend bzw.
schreibend frei. Die Freigaben gelten automatisch für alle Sitzungen des
Bereichs. Innerhalb des Bereichs entstehen Sitzungen mit Termin und
Einreichungsfrist. Termine gelten in Europe/Berlin.

- **Tagesordnung:** Lesende können bis zur Frist TOPs vorschlagen. Schreibende
  planen die Tagesordnung, sortieren per Drag-and-drop und halten fest, ob Punkte
  behandelt, vertagt oder zurückgezogen wurden. Es gibt drei Teile: „Begrüßung
  und Regularien“, einen öffentlichen und einen nicht öffentlichen Teil, jeweils
  mit Unter-TOPs (zum Beispiel 2, 2.1, 2.2). Die Nummerierung und die Reihenfolge
  der Teile sind einstellbar. Vertagte und zurückgezogene TOPs bleiben rot
  gekennzeichnet sichtbar. Vertrauliche TOPs sehen nur Eigentümer und Admins.
  Abgeschlossene Sitzungen lassen sich zum Bearbeiten wieder öffnen.
- **Themenspeicher:** Persönliche Themen werden angelegt und per „Zur Sitzung
  vorschlagen“ eingereicht. Ihr Verlauf (vorgeschlagen, eingeplant, vertagt,
  behandelt) bleibt erhalten. Behandelte oder als erledigt markierte Themen
  erscheinen unter „Vergangene Themen“.
- **Boards anbinden:** Die Anbindung an Boards erleichtert die Auswahl von
  Karten und vergibt **keine** Board-Rechte. Kartendetails erscheinen nur mit
  Board-Rechten. Dateikopien aus Karten müssen ausdrücklich freigegeben werden;
  Studierendenausweise sind ausgeschlossen.
- **Finanzanträge einplanen:** Unter *Bereichseinstellungen → Finanzanträge*
  wird ein Antragsboard mit Quell- und Zielspalten verknüpft. Ein als
  Finanzanträge-TOP markierter Haupt-TOP plant Karten als Unter-TOPs ein und
  verschiebt sie in die Zielspalte. Ein optionaler Beschlussvorschlag mit
  Platzhaltern wie `{{requested_amount}}` oder `{{title}}` wird bei jeder Anzeige
  mit den aktuell freigegebenen Kartenwerten gefüllt.
- **Standard-TOPs:** Unter *Vorlagen → Sitzungsbereichsvorlagen* entstehen
  wiederverwendbare TOPs. Bereiche übernehmen eine Vorlage als eigene Kopie, und
  neue Sitzungen erhalten diese TOPs automatisch. Optional wird „Sonstiges“
  automatisch als letzter öffentlicher TOP angelegt.
- **Exporte** (nur Eigentümer und Admins, nur in der angemeldeten Weboberfläche, nicht per API-Token):
  „Tagesordnung als PDF“ (nur nummerierte Titel), „Protokollvorlage als PDF“ und
  optional „Protokollvorlage als Word“. Beide Protokollvorlagen enthalten auch
  vertrauliche TOPs.
- **Wordvorlage:** Unter *Bereichseinstellungen → Wordexport* lässt sich eine
  `.dotx`- oder `.docx`-Vorlage hochladen (höchstens 25 MB). Anschließend ordnet
  man die Absatzformatvorlagen zu und wählt einen Musterbereich oder einen Absatz
  `{{TAGESORDNUNG}}`. Logos, Kopf- und Fußzeilen und Stile bleiben erhalten.
  Abgewiesen werden Vorlagen mit Makros, ActiveX- oder OLE-Objekten,
  eingebetteten Office-Paketen, externen Ressourcen oder aktiven Feldern. Das
  Inhaltsverzeichnis aktualisiert man in Word selbst („Felder aktualisieren“).
  Exportierte Dateien vor dem offiziellen Einsatz prüfen.
- **Ergebnisprotokoll:** Ein Protokoll lässt sich als PDF hochladen, auch nach
  dem Abschluss der Sitzung. Es wird zu den passenden Kassenbuchvorgängen kopiert.
- PDF-Sitzungsunterlagen öffnen sich im PDF-Viewer der App (nur Lesen).
- Nicht enthalten sind Einladungsversand, Kalenderexport und ein Protokolleditor.

## Beschlussregister

Unter *Admin → Beschlussregister* legt die Administration Unterregister an (etwa
je Standort und für das Gesamtgremium) und legt das Format der Beschlussnummer
fest: Präfix, Trennzeichen, Stellenzahl, Kürzel und nächste Zahl, zum Beispiel
`Beschluss-0001-KÖT`. Außerdem vergibt sie dort Freigaben an Personen oder
Gruppen. Ein Schalter macht das Gesamtregister öffentlich unter
`/beschlussregister` sichtbar (Bestätigung mit `ÖFFENTLICH` bzw. `VERBERGEN`).

Intern pflegen Schreibberechtigte die Beschlüsse: Titel, Text, Datum, Sitzung,
Abstimmungsergebnis, „In Kraft ab“, „Außer Kraft ab“, öffentlich ja/nein und
eine interne Notiz. Öffentlich erscheinen nur öffentliche Beschlüsse. Das interne
Gesamtregister zeigt zusätzlich die nicht öffentlichen Beschlüsse der eigenen
Unterregister. Beide Ansichten zeigen standardmäßig die gültigen Beschlüsse und
bieten Suche, Filter nach Gültigkeit, Unterregister und Jahr sowie Sortierung.
Für eine eigene Domain siehe `RESOLUTIONS_BASE_URL` in der README.

## PDF-Viewer, -Editor und digitale Signatur

Anhänge öffnen sich **in der App** statt in einem neuen Browser-Tab. Wer
Schreibzugriff hat, kann Freitext platzieren und vorhandene AcroForm-Felder
ausfüllen. Mit dem persönlichen `.p12`-Zertifikat (hinterlegt unter *Mein
Konto*) lassen sich Dokumente **kryptografisch signieren** (PAdES). Das
geschieht serverseitig; der private Schlüssel verlässt den Server nicht. Weitere
Unterschriften werden inkrementell angehängt, sodass vorhandene Signaturen
gültig bleiben. Speichern ist als neue Datei oder als Ersatz des Originals
möglich. Auf öffentlichen Statusseiten ist der Viewer nur zum Lesen.

## Nextcloud-Archivierung

Die Archivierung ist eine optionale Einstellung je Board (normale Boards und
Antragsboards), mit eigener Nextcloud-Verbindung pro Board: `https`-URL,
Benutzername, App-Passwort und Zielordner. Erreicht ein Antrag eine
Archiv-Trigger-Spalte, lädt Orlina seine aktuellen Anhänge samt Ordnerstruktur in
einen Unterordner hoch. Bei Sperrspalten geschieht das erst nach der bestätigten
Sperre. Die Aufträge liegen dauerhaft in der Datenbank und werden nach Abbrüchen
oder Fehlern wiederholt (30 Sekunden nach dem Start, danach alle zehn Minuten).
Bleibt ein Fehler länger als 24 Stunden bestehen, erscheint ein Hinweis auf der
Startseite. Vorhandene Dateien in der Nextcloud werden nie überschrieben; bei
abweichendem Inhalt legt Orlina die eigene Datei als `Name_Orlina.ext` daneben.

**Kassenbücher** können unter *Kassenbuch-Einstellungen →
Nextcloud-Archivierung* eine eigene Verbindung erhalten. Wenn die zweite Person
eine Anweisung erteilt, archiviert Orlina die Unterlagen des Vorgangs in einen
Unterordner `<Buchungsnummer> <Antrags- bzw. Geschäftsbedarfsnummer>`. Später
ergänzte Unterlagen wie Buchungsbeleg oder Ergebnisprotokoll werden nachgeliefert.
Korrekturbuchungen und Buchungen, die vor dem Einschalten entstanden sind, werden
nicht exportiert. Ist die Archivierung ausgeschaltet, ruhen offene Aufträge.

Zugangsdaten werden verschlüsselt gespeichert, und das Passwortfeld zeigt nur
„gesetzt“. Ändern sich URL oder Benutzername, muss das Passwort neu eingegeben
werden. Ausschließlich öffentliche `https`-Ziele sind erlaubt, und
Weiterleitungen werden nicht verfolgt.

## System-E-Mails und Empfangsbestätigungen

- **SMTP** (*Admin → E-Mail / SMTP*): Host, Port, TLS/STARTTLS, optional
  Anmeldung, Absender und Antwortadresse. SMTP ist anfangs deaktiviert. Das
  Passwort wird mit `ENCRYPTION_KEY` verschlüsselt. Wer Host, Port oder
  Verschlüsselung ändert, muss es erneut eingeben. Unverschlüsselter Versand ist
  nur für interne Relays vorgesehen. „Verbindung prüfen“ testet die Verbindung,
  ohne eine Mail zu senden.
- **Benachrichtigungen je Spalte** (*Board-Einstellungen → Email-Settings*): bis
  zu 50 Adressen je Spalte. Neue Karten und Statuswechsel in diese Spalte lösen
  eine Mail mit Kartentitel, Board, Status und internem Link aus; Notizen,
  Beträge und Anhänge sind nie enthalten.
- **Empfangsbestätigungen** für öffentliche Anträge, Feedback und
  Inventaranfragen schaltet der Admin je Board und Art ein. Sie enthalten den
  persönlichen Status-Link und das Eingangs-PDF, nie Ausweise oder andere Uploads.
  Ohne angegebene E-Mail-Adresse wird keine Bestätigung verschickt.
- **Gestaltung** (*Admin → Empfangsbestätigungen*): Organisationsname und Logo
  (PNG/JPEG bis 2 MB) für PDFs und E-Mails. Unter *Admin → Standorte* bzw.
  *Admin → Umfragen* lässt sich je Eintrag eine eigene Gestaltung aktivieren.
- **Versand:** Die Warteschlange liegt in PostgreSQL und wird alle 15 Sekunden
  abgearbeitet. Nach Fehlern folgen bis zu fünf Versuche mit wachsenden
  Abständen (2, 4, 8 und 16 Minuten). Endgültig fehlgeschlagene Aufträge sind im
  Admin-Bereich 14 Tage lang erneut anstoßbar. Nach erfolgreichem Versand werden
  Empfänger und Inhalt sofort gelöscht, die Versandmetadaten nach sieben Tagen.
  Stürzt der Server nach der Annahme durch den SMTP-Server, aber vor der
  Bestätigung in der Datenbank ab, kann eine Mail doppelt ankommen
  (Wiederholungen nutzen dieselbe Message-ID).

## SSO-Sitzungen und lokale Nutzersperre

Unter *Admin → Nutzer* können Admins Konten mit `DEAKTIVIEREN` bzw.
`REAKTIVIEREN` sperren und wieder freigeben. Eine Deaktivierung sperrt weitere
Anfragen sofort und macht alle bisherigen Browsersitzungen ungültig. Auch
bestehende API- und MCP-Tokens gewähren dann keinen Zugriff mehr. Inhalte und
Freigaben bleiben erhalten, und am SSO-Konto ändert sich nichts. Das eigene Konto
und der letzte aktive Admin sind geschützt.

Browser-Anmeldungen werden beim Login und danach bei aktiver Nutzung spätestens
alle fünf Minuten über den Introspection-Endpunkt des SSO bestätigt. Eine nur im
SSO vorgenommene Sperre kann daher bis zu fünf Minuten unbemerkt bleiben. Ist
das SSO nicht erreichbar, gibt es nach Ablauf dieser Frist keinen weiteren
Zugriff. Offene Live-Verbindungen werden bei Ablehnung geschlossen.

Browser-Anmeldungen gelten **höchstens 14 Tage** und zusätzlich nur so lange, wie
das vom SSO ausgestellte Token gültig ist. `offline_access` wird angefragt, ist
aber keine Voraussetzung. Mit einem normalen Refresh-Token kann das Ende der
zentralen SSO-Sitzung eine neue Anmeldung erfordern. Ohne Refresh-Token endet die
Orlina-Sitzung mit der Laufzeit des Access-Tokens (`expires_in`). Beim Abmelden
widerruft Orlina die gespeicherten Tokens.

**Konfiguration des SSO:** Der vertrauliche Client muss Introspection
unterstützen. Für volle 14 Tage müssen die Fristen für Offline-Leerlauf und
Offline-Maximum mindestens 14 Tage abdecken; bei Keycloak dafür `offline_access`
als Rolle bzw. optionalen Client-Scope freigeben. Ein normaler Web-Logout im SSO
beendet eine erteilte Offline-Berechtigung üblicherweise nicht. Die Discovery
muss `introspection_endpoint` unter derselben Origin wie der Issuer liefern. Die
Introspection muss `active`, `client_id` und gegebenenfalls `exp` liefern und bei
Sperrung, Löschung oder Widerruf `active: false` melden. Keycloaks Offline-Wert
`exp: 0` wird unterstützt. Andere Provider sind auf diese Semantik zu prüfen.

## Live-Aktualisierung

Angemeldete Bereiche aktualisieren sich automatisch, ohne Polling. Jeder Tab
hält eine gemeinsame SSE-Verbindung (`/api/app/stream`). Der Reverse-Proxy muss
lange Verbindungen zulassen; die App deaktiviert die Pufferung selbst per
`X-Accel-Buffering: no`. Offene Dialoge und ungespeicherte Eingaben werden dabei
nicht verworfen. Trifft währenddessen eine fremde Änderung ein, erscheint ein
Hinweis. Öffentliche Statusseiten haben eigene Live-Verbindungen, die an ihren
Token gebunden sind.

## Papierkorb und Bestätigungseingaben

- Löschungen mit Worteingabe (`LÖSCHEN`) verschieben ganze Ressourcen für
  **30 Tage** in den Papierkorb. Das gilt für Boards, Finanzübersichten,
  Inventare, Kassenbücher, Gruppen, Konten, Standorte, Vorlagen, Sitzungsbereiche,
  Sitzungen, TOPs und Beschlüsse. Admins verwalten ihn unter *Admin →
  Papierkorb*: wiederherstellen mit `WIEDERHERSTELLEN`, sofort endgültig löschen
  mit `ENDGÜLTIG`.
- Antragsboards, Finanzübersichten und Kassenbücher löschen nur Admins über das
  Admin Panel. Bei Boards, Kassenbüchern, Sitzungsbereichen, Inventaren, Gruppen
  und benannten Vorlagen folgt auf `LÖSCHEN` die Eingabe des vollständigen
  aktuellen Namens. Alle Eingaben werden serverseitig geprüft.
- **Board-Papierkorb** (Schaltfläche in der Kopfzeile des Boards): Einzelne
  ungesperrte Karten und gelöschte oder ersetzte Dateien bleiben 30 Tage
  erhalten. Wer Schreibzugriff hat, kann sie wiederherstellen oder endgültig
  löschen.
- Inventargegenstände, Leihvorgänge, Inventardateien und Sitzungsunterlagen
  werden sofort gelöscht, ebenfalls erst nach der Eingabe von `LÖSCHEN`.
- Einmal täglich ab 03:00 Uhr (Europe/Berlin) entfernt die App abgelaufene
  Einträge endgültig, samt lokalen Dateien. Nextcloud-Archive und eigenständige
  Kassenbuchkopien bleiben erhalten.

Vollständige Übersicht der Dialoge: [CONFIRMATION_AUDIT.md](CONFIRMATION_AUDIT.md).

## Schnittstellen

- **REST-API** (`/api/v1`) mit persönlichen Bearer-Tokens (Scope `read` oder
  `write`, optional auf bestimmte Boards beschränkt). Sie erlaubt nie mehr als die
  Weboberfläche. Das Löschen einer Karte verlangt den JSON-Body
  `{"confirmation":"LÖSCHEN"}`. Siehe [API.md](API.md).
- **MCP-Server** unter `<APP_BASE_URL>/api/mcp` mit OAuth-Freigaben (lesen oder
  schreiben, ausgewählte Boards), verwaltet unter *Mein Konto → Verbindungen*.
  Das MCP-Werkzeug `delete_card` verlangt das Argument `confirmation`. Siehe
  [MCP.md](MCP.md).
- **Öffentliche API** (`/api/public/v1`) für native Apps: Standorte und
  Feedback-Bereiche abrufen sowie Anträge (Standortformular) und Feedback ohne
  Anmeldung einreichen. Ein `Idempotency-Key` ist Pflicht. Siehe
  [PUBLIC_API.md](PUBLIC_API.md).
- Nicht über die Schnittstellen erreichbar sind unter anderem Kassenbücher,
  Finanz- und Inventarverwaltung, PDF-Bearbeitung, Board-Einstellungen und der
  Papierkorb.
