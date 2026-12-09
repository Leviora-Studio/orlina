# Orlina – Offizielles Web-App Icon- & Marken-Paket

Dieses Paket enthält sämtliche produktionsfertigen Vektor-Logos (`SVG`, Schrift vollständig in Vektorpfade gewandelt – keine Font-Abhängigkeit), Retina-`PNG`-Grafiken, App-Icons, Favicons, PWA-Assets und OpenGraph-Vorschaubilder für **Orlina – Gremienmanagement**.

---

## 1. Ordnerstruktur

```text
orlina-assets/
├── 01-logos/
│   ├── mit-claim/              # Voll-Logo wie Vorlage (Signet | Orlina + GREMIENMANAGEMENT)
│   ├── kompakt-navbar/         # Kompakt-Logo für App-Header & Top-Navbar (Signet + Orlina)
│   ├── vertikal-stacked/       # Gestapeltes Logo für Login-Screens, Splash & Deckblätter
│   └── wortmarke/              # Reine Wortmarke ("Orlina", inkl. currentColor-Variante)
├── 02-signet/                  # Freigestellte Bildmarke (SVG: Light, Dark, Mono, currentColor + 1024/2048 PNG)
├── 03-web-pwa/                 # Drop-in Web- & PWA-Assets (favicon.svg/.ico, apple-touch-icon, Manifest, HTML-Snippet)
├── 04-app-icons/               # 1024×1024 & 512×512 App-Kacheln (Vollfläche 24-Bit & Squircle, Light & Executive Navy)
└── 05-social-opengraph/        # 1200×630 OpenGraph- / Link-Preview-Karten (Light & Dark, SVG + PNG)
```

---

## 2. Varianten & Einsatzempfehlung in der Web-App

* **Navigation / App-Header (`01-logos/kompakt-navbar/`):**
  Für typische Header-Höhen (`28 px` – `44 px`) empfiehlt sich `orlina-logo-navbar-light.svg` bzw. im Dark Mode `orlina-logo-navbar-dark.svg` (ohne den kleinteiligen Untertitel und ohne Trennstrich).
* **Eingeklappte Sidebar / Inline-UI-Icon (`02-signet/`):**
  `orlina-mark-light.svg` / `orlina-mark-dark.svg` für vollfarbige Darstellung oder `orlina-mark-currentcolor.svg` zur dynamischen Einfärbung per CSS (`color`). Alle Zwischenräume sind echter transparenter Negativraum (keine weißen Hilfslinien) – funktioniert somit auch auf getönten oder Glasmorphism-Oberflächen fehlerfrei.
* **Login, Hero, E-Mail & PDF-Exporte (`01-logos/mit-claim/` & `vertikal-stacked/`):**
  `orlina-logo-claim-light.svg` (horizontal) und `orlina-logo-stacked-light.svg` (zentriert gestapelt); für einfarbige Protokoll-/PDF-Köpfe `orlina-logo-claim-mono-navy.svg`.
* **Favicons & PWA (`03-web-pwa/`):**
  Alle Dateien aus `03-web-pwa/` direkt in das `public/`-Verzeichnis der Web-App kopieren und die Zeilen aus `head-snippet.html` in `<head>` übernehmen:
  * `favicon.svg` wechselt dank integriertem `@media (prefers-color-scheme: dark)` automatisch zwischen Light- und Dark-Mode-Farben im Browser-Tab.
  * `favicon.ico` bündelt `16×16`, `32×32` und `48×48` in einer Datei.
  * `apple-touch-icon.png` (`180×180`) ist strikt nach Apple-Vorgabe als **24-Bit sRGB ohne Alpha-Kanal** gerendert (optional liegt `apple-touch-icon-dark.png` als dunkle Navy-Variante bei).
  * `icon-192-maskable.png` und `icon-512-maskable.png` halten die `80 %` W3C-Safe-Zone für Android/ChromeOS/Windows-Zuschnitte exakt ein.
* **Enterprise-SSO / App-Kataloge (`04-app-icons/`):**
  Für Microsoft Entra ID, Okta, Keycloak, App-Stores oder Workspace-Kacheln stehen `orlina-icon-light-1024.png` und `orlina-icon-navy-1024.png` (jeweils 24-Bit ohne Alpha sowie als fertig abgerundete `squircle`-PNGs) bereit.

---

## 3. Marken-Farbwerte (Design Tokens)

| Rolle | Light Mode | Dark Mode | Verwendung |
| :--- | :--- | :--- | :--- |
| **Brand Navy (Wortmarke)** | `#0B1D3A` | `#F8FAFC` | Wortmarke „Orlina“, Primärtext |
| **Royal Indigo (Signet Primär)** | `#1D3580` | `#3B68D9` | Hauptachsen-Figuren (12/9/6 Uhr), Balken-Basis |
| **Cerulean Blue (Signet Sekundär)** | `#1468AC` | `#2698EC` | Diagonal-Figuren, mittlerer Diagrammverlauf |
| **Claim Royal** | `#2858C4` | `#6BA6FF` | Subline „GREMIENMANAGEMENT“ |
| **Chart Highlight** | `#0E7CC2` | `#38AEFA` | Aufsteigende Diagrammspitze |
| **Interlock Sky** | `#84B7E2` | `#A3D5FC` | Verschränkte Schulterbögen im Gremienring |
| **Divider / Border** | `#CBD2D9` | `#334155` | Vertikale Trennlinie im Voll-Logo |
| **Executive Navy Surface** | `#FFFFFF` | `#0B1730` | App-Icon-Kacheln & Dark-Mode-Hintergrund |

---

## 4. Typografie & Lizenzhinweis

* **Rechte & Lizenzen:** Das Signet ist eine vollständig eigenständige prozedurale Vektorkonstruktion ohne fremde Stock- oder Clipart-Elemente. Sämtliche in Bézier-Pfade konvertierten Schriftzüge basieren ausschließlich auf der gemeinfreien Schriftfamilie **Aileron** (`CC0 1.0 Universal – Public Domain`, ergänzt um eigenständig konstruierte geometrische `l`-/`i`-Glyphen) und sind damit frei von proprietären Systemschrift-Lizenzen sowie uneingeschränkt kommerziell und in Open-Source-Projekten nutzbar.
