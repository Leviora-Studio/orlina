# Testdaten für E-Rechnungen

Nur für automatische Tests. Nichts davon wird von der Anwendung geladen; der Ordner ist über `.dockerignore` vom Image ausgeschlossen.

| Inhalt | Herkunft |
| --- | --- |
| `kosit/standard`, `kosit/extension`, `kosit/technical-cases` (86 XML-Dateien) | Unveränderte Beispielrechnungen der [XRechnung Test Suite](https://github.com/itplr-kosit/xrechnung-testsuite), Release 2026-08-31 (XRechnung 3.0.2) |
| `kosit/expected.json` | Vergleichswerte je Datei als `[Feldkennung, Wert]`. Einmalig mit der [XRechnung Visualization](https://github.com/itplr-kosit/xrechnung-visualization) (Release 2026-12-03, Zwischenformat `xr`) aus den Beispielrechnungen erzeugt; eingebettete Anlagen (BT-125) stehen als SHA-256 ihres Base64-Inhalts ohne Leerraum |

Herausgeberin beider Projekte ist die Koordinierungsstelle für IT-Standards (KoSIT). Beide stehen unter der Apache-Lizenz 2.0, siehe `kosit/LICENSE`. Die Beispielrechnungen enthalten ausschließlich erfundene Angaben.

Neue Vergleichswerte braucht es nur für ein neues Release der Test Suite. Dafür wird die Visualization mit einem XSLT-Prozessor ausgeführt; das Ergebnis wird hier abgelegt. Die Tests selbst benötigen weder Java noch Internet.
