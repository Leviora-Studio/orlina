# Orlina — DESIGN.md

> **Status:** Verbindliche Vorgabe für das UI/UX-Redesign (Web-App **und** erzeugte PDFs).
> **Zielgruppe:** das umsetzende Entwickler-Modell. Jede Regel ist als Anweisung formuliert.
> Wo „MUSS“ steht, gibt es keinen Spielraum. „SOLL“ heißt: nur mit nachvollziehbarem Grund abweichen.
> Fachlogik, Rechte, Server Actions und Datenmodell aus `CLAUDE.md` bleiben **unverändert**. Dieses
> Dokument ändert ausschließlich Darstellung, Struktur der Oberfläche und Gestaltung der PDF-Ausgaben.
>
> **Umsetzungsstand:** Phasen 0–6 sind umgesetzt. Abweichungen von der ursprünglichen Planung sind in
> [§13](#13-umsetzungsentscheidungen) festgehalten und gehen den älteren Abschnitten vor.

---

## Inhalt

1. [Bestandsaufnahme](#1-bestandsaufnahme)
2. [Design-Philosophie & visuelle Richtung](#2-design-philosophie--visuelle-richtung)
3. [Design-Tokens](#3-design-tokens)
4. [Layout- & Navigationskonzept](#4-layout---navigationskonzept)
5. [Seitentypen (Templates)](#5-seitentypen-templates)
6. [Regeln für Kernkomponenten](#6-regeln-für-kernkomponenten)
7. [Zustände, Feedback & Mikro-Interaktionen](#7-zustände-feedback--mikro-interaktionen)
8. [Redesign pro Hauptseite](#8-redesign-pro-hauptseite)
9. [PDF- & Report-Design](#9-pdf---report-design)
10. [Barrierefreiheit & Browser-Oberflächen](#10-barrierefreiheit--browser-oberflächen)
11. [Umsetzungsplan & Abnahmekriterien](#11-umsetzungsplan--abnahmekriterien)
12. [Unantastbare Leitplanken](#12-unantastbare-leitplanken)
13. [Umsetzungsentscheidungen](#13-umsetzungsentscheidungen)

---

## 1. Bestandsaufnahme

### 1.1 Technik (aus `package.json`)

| Bereich | Bestand | Folge fürs Redesign |
|---|---|---|
| Framework | Next.js 15 (App Router), React 19, TypeScript | Server Components bleiben Standard; Client-Komponenten nur wo Interaktion nötig ist |
| Styling | Tailwind CSS **3.4**, `autoprefixer`, `clsx` | Tokens als CSS-Variablen + `tailwind.config.ts`-Erweiterung, **kein** Tailwind-4-Upgrade in diesem Projekt |
| Drag & Drop | `@dnd-kit/core`, `/sortable`, `/utilities` | Bleibt für Kanban, Tabellenspalten, Startseite, Agenda, Report-Module |
| PDF (Anzeige) | `react-pdf` 10, `pdfjs-dist` 5.4 | Viewer wird nur umgestaltet, Rendering bleibt |
| PDF (Erzeugung) | `pdf-lib` (StandardFonts Helvetica/WinAnsi) | Neues gemeinsames PDF-Layout-Modul, Schrift-Einbettung (siehe §9) |
| Signatur | `@signpdf/*`, `node-forge` | **Nicht anfassen** (Byte-Stabilität der Signaturen) |
| Validierung | `zod` 4 | unverändert |
| Icons | **keine Bibliothek**: Emojis (🗄 📊 ⚙ 📅 ⏱ 📝 💬 📦 ⚠ 📄), Unicode (← → ⠿ ✓ ✕ ▾) und einzelne Inline-SVGs | Durch ein einheitliches Icon-System ersetzen |
| Schrift | keine definiert → Systemschrift | Eigene, selbst gehostete Schrift |

### 1.2 Visueller Ist-Zustand (gemessen im Code)

- **Farben:** Tailwind-`slate` als Neutralton (≈1.100 Verwendungen), `brand` nur mit den Stufen 50/100/500/600/700, dazu verstreut `red`, `amber`, `green`, `emerald`, `blue`, `teal` ohne semantische Regel (z. B. `green` *und* `emerald` für „Erfolg“, `blue-50` *und* `brand-50` für Info).
- **Typografie:** `text-sm` (822×) dominiert, `text-xs` (282×), Überschriften `text-2xl font-bold`, vereinzelt `text-[10px]`/`text-[11px]`. Keine definierte Hierarchie zwischen Seiten-, Abschnitts- und Kartenüberschrift.
- **Radien:** `rounded` (128×), `rounded-lg` (81×), `rounded-md` (58×), `rounded-xl` (12×) gemischt — sogar innerhalb einer Seite (Sitzungsseite: `rounded-xl`, Board: `rounded-lg`/`rounded-md`).
- **Schatten:** kaum genutzt, `shadow-sm` auf `.card`, `shadow-lg` für Popover.
- **Komponenten-Klassen** in `app/globals.css`: `.btn`, `.btn-sm`, `.btn-primary`, `.btn-secondary`, `.btn-danger`, `.btn-success`, `.input`, `.label`, `.card`, `details.collapsible`.

### 1.3 Struktur & Flows (Ist)

- **Navigation Desktop:** eine Kopfzeile mit bis zu 11 Text-Links + Avatar + Logout, die bei kleinerer Breite **umbricht**. Kein aktiver Zustand und keine Breadcrumbs. Zurück-Links verwenden das Unicode-Zeichen „← Alle Boards“.
- **Navigation Mobil:** `BottomNav` (Start, Aufgaben, Boards, Finanzen, Mehr-Sheet). Gutes, gewohntes Muster → **bleibt**.
- **Admin:** 17 Tabs in einer umbrechenden Tab-Leiste (`AdminTabs`). Unübersichtlichster Ort der App.
- **Einstellungsseiten** (Board, Inventar, Kassenbuch, Sitzungsbereich, Finanzen): lange Stapel einheitlicher, eingeklappter `<details class="collapsible card">`. Ohne Aufklappen ist nicht erkennbar, *was* aktiv ist.
- **Seitenköpfe:** jede Seite baut Kopf, Titel und Aktionen selbst. Bis zu 5 gleich gewichtete `btn-secondary` mit Emojis (Board: Neue Karte, 🗄 Archiv, 📊 Statistik, ⚙ Einstellungen, Papierkorb).
- **Kernflows:** Öffentliche Einreichung → Statusseite · Kanban (Drag & Drop, 4 Ansichten, Filter) · Kartendetail (Felder mit Autosave, Anhänge, Quittungen, Kommentare, Verlauf, Sperre) · Sitzung (Agenda, Vorschläge, TOP-Detail, Exporte) · Finanzen (5 Ansichten, Exporte) · Kassenbuch (Entwurf → zwei Unterschriften → Anweisung → Buchungstag → Büro, Report-Builder) · Inventar (Liste, Gegenstand, Leihvorgang) · Admin.
- **PDFs:** sieben Generatoren mit drei verschiedenen Bildsprachen:
  `lib/pdf.ts` (Empfangsbestätigung, Brief), `lib/export.ts` (Tabellen), `lib/reports/pdf.ts` (Reports: blauer Balken + **türkiser** Akzent, der sonst nirgends vorkommt), `lib/meetings/pdf.ts` (Protokollvorlage, reiner Fließtext), `lib/meetings/agenda-pdf.ts`, `lib/cashbook/documents.ts` (Buchungsbeleg), Antragsexporte. Alle verwenden Helvetica/WinAnsi → Zeichen außerhalb von Latin-1 werden zu „?“, „€“ teilweise zu „EUR“.

### 1.4 Testrelevante Fakten

Die Browser-Tests (`tests/browser/*.cjs`) selektieren überwiegend über **Rollen und zugängliche Namen** (`getByRole` ≈950×, `getByLabel` ≈120×, `getByText` ≈130×), zusätzlich über `summary`/`details`, `.card`, `section.card`, `tbody tr`, `p.text-red-700`. Daraus folgen die Leitplanken in §12.

---

## 2. Design-Philosophie & visuelle Richtung

### 2.1 Leitbild: **„Ruhige Geschäftsstelle“**

Orlina ist das Arbeitszimmer eines Gremiums: Anträge, Geld, Sitzungen, Unterschriften. Nutzer arbeiten konzentriert, oft ehrenamtlich, oft abends und am Handy, und tragen Verantwortung für Geld und Beschlüsse. Die Oberfläche soll sich anfühlen wie eine **gut geführte Geschäftsstelle**: aufgeräumt, verlässlich, präzise, nie verspielt, aber freundlich (Du-Ansprache bleibt).

Die **Grundphilosophie bleibt**: Kanban als Herz, helle Oberfläche, Orlina-Blau, gleiche Begriffe, gleiche Abläufe, untere Tab-Leiste auf dem Handy, Karten-/Board-Metapher. Neu ist **Ordnung**: klare Hierarchie, weniger gleich laute Elemente, sichtbarer Zustand.

### 2.2 Fünf Gestaltungsprinzipien

1. **Eine Sache ist laut.** Pro Ansicht genau **eine** primäre Aktion (blau gefüllt). Alles andere ist sekundär, ghost oder im „Mehr“-Menü.
2. **Zustand vor Dekoration.** Farbe trägt Bedeutung (gesperrt, überfällig, nachgereicht, gebucht), nie Schmuck. Wer eine Ansicht öffnet, erkennt den Zustand ohne Aufklappen.
3. **Struktur durch Fläche und Linie, nicht durch Kästen.** Wenige Karten, keine verschachtelten Karten, feine 1-px-Linien, zwei Flächenebenen (App-Hintergrund, Oberfläche) plus eine vertiefte (Kanban-Spalte, Tabellenkopf, Seitenleiste).
4. **Daten sind lesbar.** Beträge rechtsbündig mit tabellarischen Ziffern; Kennungen (Antragsnummer, Buchungsnummer, IBAN, Inventarnummer) mit gleich breiten Ziffern in der normalen Schrift; Datum immer deutsch (`21.11.2026`).
5. **Unumkehrbares fühlt sich unumkehrbar an.** Sperren, Anweisen, Buchungstag setzen und endgültig Löschen haben eine eigene, ruhige, aber unmissverständliche Gestaltung (Gefahrenzone, Bestätigungsdialoge, Schloss-Symbolik).

### 2.3 Visuelle Richtung in einem Satz

*Das vertraute Erscheinungsbild von früher (kühles Slate-Grau, kräftiges Markenblau, fette Titel, flache weiße Karten mit feinem Rahmen, System-Schrift), nur aufgeräumter: klare Seitenköpfe, Icons statt Emojis, weniger gleich laute Elemente.*

### 2.4 Mittelweg: alte Sprache, neue Ordnung (verbindlich)

Nach Rückmeldung ging mit dem ersten Redesign zu viel vom ursprünglichen Charakter verloren. Die Oberfläche spricht deshalb wieder die Sprache von vor dem Redesign und behält nur dessen Ordnung.

**Aus der ursprünglichen Oberfläche (wieder verbindlich):**
- Tailwind-Slate als Grau (App-Hintergrund `slate-50`, Rahmen `slate-200`, Eingaberahmen `slate-300`, Text `slate-900`/`slate-600`/`slate-500`).
- Seitentitel `text-2xl font-bold`; Abschnitte auf Seitenebene (z. B. „Meine Aufgaben“, „Deine Boards“) `text-xl font-bold`.
- Blau als Erkennungsfarbe: Hauptaktionen blau gefüllt, aktive Ansicht im Ansichtsumschalter blau gefüllt, aktive Reiter und Navigation in Blau, Brotkrumen- und Zurück-Links blau, Kartennummern im Kanban blau, Kennzeichnungen wie „Eigentümer“ blau getönt.
- Buttons und Eingaben `rounded-md`, Karten `rounded-lg` mit `shadow-sm`; Badges flach getönt ohne Ring.
- Kräftige Initialen-Avatare (deterministischer Farbton, weiße Schrift).
- Kanban-Spalten mit feinem Rahmen auf hellem Slate.
- „Dauerhaft gesperrt“ in Grün (bestätigt, eingefroren) statt Violett; das Schloss-Symbol unterscheidet es von Erfolgsmeldungen.

**Aus dem Redesign (bleibt):** Navigation mit Schnellsuche und Kontomenü (seit §13.3 als einklappbare Seitenleiste), Brotkrumen und einheitlicher Seitenkopf, lucide-Icons statt Emojis, Zweispalten-Detailseiten, Einstellungsnavigation, kompaktere Abstände, Zustandsfarben mit fester Bedeutung, untere Tab-Leiste auf dem Handy.

Wo spätere Abschnitte dieses Dokuments davon abweichende Werte nennen, gilt dieser Abschnitt.

### 2.5 Was ausdrücklich **nicht** passiert

- Kein Dark Mode in diesem Schritt (Tokens werden aber als CSS-Variablen angelegt, damit er später möglich ist).
- Keine Verläufe, kein Glas/Blur, keine Verlaufsschrift, keine farbigen Seitenstreifen (`border-left` > 1 px) an Karten, Listen oder Hinweisen.
- Keine Emojis oder Unicode-Glyphen als Icons.
- Keine „Kicker“/Überzeilen über Überschriften.
- Keine Kachelwände aus gleich großen Icon-Karten als Seitenstruktur.
- Keine Hero-Kennzahlen-Templates (große Zahl + kleines Label + Deko) auf Arbeitsseiten. Kennzahlen erscheinen nur, wenn sie eine Handlung auslösen oder eine Frage beantworten (siehe §8).
- Keine neue Fachlogik, keine neuen API-/MCP-Endpunkte, keine Migrationen für reine Darstellung.

---


### 2.6 Marke & Logo (Orlina)

Die App heißt **Orlina** (Claim „Gremienmanagement“). Das vollständige Markenpaket (alle Logovarianten, Hell/Dunkel, Farbtabelle in der README) liegt unverändert in `orlina-assets/`; die App verwendet Kopien daraus. Alle Logos sind Vektordateien mit in Pfade gewandelter Schrift (Aileron, CC0) und liegen unter `public/brand/`:

| Datei | Einsatz |
|---|---|
| `orlina-mark.svg` | Signet: eingeklappte Seitenleiste, Login (mobil), Verbindungsdialog, PDF-Kopf |
| `orlina-wordmark.svg` | Wortmarke neben dem Signet in der ausgeklappten Seitenleiste |
| `orlina-logo.svg` | Kompaktlogo (Signet + Wortmarke): Mobilkopf, öffentliche Kopfzeile |
| `orlina-logo-white.svg` | Kompaktlogo weiß auf `brand-800` (Login, linke Fläche) |

- Favicons und App-Icons folgen der Next.js-Dateikonvention: `app/favicon.ico` (16/32/48), `app/icon.svg` (schaltet per `prefers-color-scheme` selbst auf Dunkel um), `app/apple-icon.png` (180 × 180, ohne Alpha). PWA-Icons unter `public/icons/` (192/512, je normal und maskable), Vorschaubild `public/og-image.png` (1200 × 630). Weil `app/layout.tsx` zusätzlich das Safari-`mask-icon` setzt, verlinkt Next.js nur noch `favicon.ico` automatisch; SVG- und Apple-Icon stehen deshalb ausdrücklich in den Metadaten. Next.js liefert sie ein Jahr unveränderlich aus: Beim Austausch einer Icon-Datei die Versionsangabe `?v=` in `app/layout.tsx` und `app/manifest.ts` erhöhen.
- Logos nie umfärben, verzerren oder mit Schatten versehen; Mindesthöhe des Kompaktlogos 28 px. Das Signet nicht auf getönte Flächen unter `brand-100` setzen, dort die weiße Variante verwenden.
- `theme-color` hell `#FFFFFF`, dunkel `#0B1730`; Manifest-`theme_color` `#1D3580`.

**Markenfarben des Logos** (nur im Logo; die UI nutzt die `brand`-Skala aus §3.1):

| Rolle | Wert |
|---|---|
| Brand Navy (Wortmarke) | `#0B1D3A` |
| Royal Indigo (Signet primär) | `#1D3580` |
| Cerulean Blue (Signet sekundär) | `#1468AC` |
| Claim Royal (Subline) | `#2858C4` |
| Chart Highlight | `#0E7CC2` |
| Interlock Sky | `#84B7E2` |
| Executive Navy (dunkle Fläche) | `#0B1730` |
## 3. Design-Tokens

Alle Tokens MÜSSEN als CSS-Variablen in `app/globals.css` (`:root`) definiert und in `tailwind.config.ts` auf Tailwind-Namen abgebildet werden. Komponenten verwenden **nur** die semantischen Namen (`bg-surface`, `text-secondary`, `border-subtle` …), Rohstufen (`neutral-500`) nur in Ausnahmefällen innerhalb von `components/ui/*`.

### 3.1 Farben — Primitive

**Neutral (= Tailwind-Slate wie vor dem Redesign; `25` und `150` sind Zwischenstufen)**

| Token | Hex | Verwendung |
|---|---|---|
| `neutral-0` | `#FFFFFF` | Oberfläche |
| `neutral-25` | `#FBFCFE` | Tabellen-Zebra (nur Exporte) |
| `neutral-50` | `#F8FAFC` | App-Hintergrund, Hover auf Oberfläche |
| `neutral-100` | `#F1F5F9` | vertiefte Flächen: Kanban-Spalte, Tabellenkopf, Kbd |
| `neutral-150` | `#E9EEF5` | Trennlinien innerhalb von Flächen |
| `neutral-200` | `#E2E8F0` | Kartenrahmen, Standard-Rahmen |
| `neutral-300` | `#CBD5E1` | Eingaberahmen, sekundäre Buttons |
| `neutral-400` | `#94A3B8` | Platzhalter-Icons, deaktivierte Icons (nicht für Text) |
| `neutral-500` | `#64748B` | gedämpfter Text |
| `neutral-600` | `#475569` | Sekundärtext |
| `neutral-700` | `#334155` | Labels, Button-Text sekundär |
| `neutral-800` | `#1E293B` | starke Beschriftung |
| `neutral-900` | `#0F172A` | Primärtext |

**Brand („Orlina-Blau“, aus den Farben des Orlina-Logos abgeleitet — `600` ist „Claim Royal“ `#2858C4`)**

| Token | Hex |
|---|---|
| `brand-50` | `#EEF3FC` |
| `brand-100` | `#DCE6F9` |
| `brand-200` | `#BDD0F3` |
| `brand-300` | `#8EAEE8` |
| `brand-400` | `#5C87DC` |
| `brand-500` | `#3A6AD3` |
| `brand-600` | `#2858C4` |
| `brand-700` | `#2147A3` |
| `brand-800` | `#1D3580` („Royal Indigo“) |
| `brand-900` | `#142A5E` |
| `brand-950` | `#0B1D3A` („Brand Navy“, Wortmarke) |

**Semantik**

| Rolle | 50 | 100 | 200 | 600 | 700 | 800 |
|---|---|---|---|---|---|---|
| `success` (erledigt, gebucht, signiert, verfügbar) | `#ECFDF5` | `#D1FAE5` | `#A7F3D0` | `#059669` | `#047857` | `#065F46` |
| `warning` (ausstehend, nachgereicht, Entwurf, Frist naht) | `#FFFBEB` | `#FEF3C7` | `#FDE68A` | `#D97706` | `#B45309` | `#92400E` |
| `danger` (Fehler, überfällig, Sperrbestätigung ausstehend, Rücksprache, vertagt/zurückgezogen, löschen) | `#FEF2F2` | `#FEE2E2` | `#FECACA` | `#DC2626` | `#B91C1C` | `#991B1B` |
| `locked` (dauerhaft gesperrt/eingefroren, vertraulich) | = `success` (Grün wie vor dem Redesign, immer mit Schloss-Icon) | | | | | |
| `info` | = `brand` | | | | | |

> `green-*`, `emerald-*`, `blue-*`, `teal-*` und `amber-*` werden im gesamten Code durch diese Rollen ersetzt. Regel: **Text auf getönter Fläche = Stufe 800, Icon = 600/700, Fläche = 50, Rahmen = 200.**

### 3.2 Farben — Semantische Aliase (Pflicht in Komponenten)

```css
:root {
  color-scheme: light;
  /* Flächen */
  --bg-app: #F5F7FA;            /* neutral-50  */
  --bg-surface: #FFFFFF;        /* neutral-0   */
  --bg-surface-hover: #FAFBFC;  /* neutral-25  */
  --bg-sunken: #EDF0F4;         /* neutral-100 */
  --bg-sidebar: #F0F3F7;        /* eigene, minimal kühlere Ebene */
  --bg-selected: #EEF3FC;       /* brand-50 */
  --bg-overlay: rgba(21, 27, 36, 0.45);
  /* Linien */
  --border-subtle: #E3E7ED;
  --border-default: #D5DBE3;
  --border-strong: #B9C2CE;
  --border-focus: #3A6AD3;
  /* Text */
  --text-primary: #151B24;
  --text-secondary: #4C5767;
  --text-muted: #5F6B7C;
  --text-disabled: #8E99A8;
  --text-inverse: #FFFFFF;
  --text-link: #2858C4;
  --text-link-hover: #2147A3;
  /* Aktion */
  --action-primary: #2858C4;
  --action-primary-hover: #2147A3;
  --action-primary-active: #1D3580;
  --action-danger: #DC2626;
  --action-danger-hover: #B91C1C;
  /* Fokus */
  --focus-ring: 0 0 0 3px rgba(37, 99, 235, 0.28);
}
```

Tailwind-Mapping (Ausschnitt, MUSS so heißen):

```ts
colors: {
  neutral: {/* Primitive aus 3.1 */}, brand: {/* … */},
  success: {/* … */}, warning: {/* … */}, danger: {/* … */}, locked: {/* … */},
  app: "var(--bg-app)", surface: { DEFAULT: "var(--bg-surface)", hover: "var(--bg-surface-hover)" },
  sunken: "var(--bg-sunken)", sidebar: "var(--bg-sidebar)", selected: "var(--bg-selected)",
},
textColor: { primary: "var(--text-primary)", secondary: "var(--text-secondary)",
  muted: "var(--text-muted)", disabled: "var(--text-disabled)", link: "var(--text-link)" },
borderColor: { subtle: "var(--border-subtle)", DEFAULT: "var(--border-default)", strong: "var(--border-strong)" },
```

### 3.3 Prioritäten-Farben

Die Admin-konfigurierbaren Prioritätsfarben bleiben erhalten. `priorityBadgeClass` MUSS jede gespeicherte Farbe auf das **weiche Badge-Schema** abbilden (`bg-{c}-50 text-{c}-800 ring-1 ring-inset ring-{c}-200`) plus einen 6-px-Punkt (`bg-{c}-600`) vor dem Text. Grundlage sind die Tailwind-Paletten, die der Admin bisher auswählen konnte.

### 3.4 Typografie

**Schriften:** Die App verwendet die **System-Schrift** wie vor dem Redesign (auf dem Mac SF Pro, unter Windows Segoe UI). Sie wirkt dezenter als eine Hausschrift und bleibt den Nutzerinnen und Nutzern vertraut.

- `--font-sans`: `ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"` (Tailwind-Standard).
- `--font-mono`: zeigt bewusst auf `var(--font-sans)`. **Keine Monospace-Schrift** in App und PDFs; Kennungen und Messwerte (Antragsnummer, Buchungsnummer, Geschäftsbedarfsnummer, Inventarnummer, IBAN, Token-Ausschnitte, Bestätigungswörter, Tastenkürzel) stehen in der normalen Schrift mit `tabular-nums`.
- `font-feature-settings: "tnum" 1` NICHT global; stattdessen Utility `tabular-nums` auf allen Beträgen, Datumsspalten, Zählern.
- **PDFs** betten weiterhin **IBM Plex** (SIL OFL 1.1, Quellen unter `app/fonts/`, generiert nach `lib/pdf-render/fonts.generated.ts`) ein, weil Chromium im Container keine verlässliche System-Schrift hat und Dokumente überall gleich aussehen müssen.

**Skala** (fest in rem, keine fluiden Größen; Tailwind-Standardnamen bleiben in ihrer Bedeutung, ergänzt um `small` und `2xs`):

| Rolle | Tailwind | Größe / Zeilenhöhe | Gewicht | Tracking | Verwendung |
|---|---|---|---|---|---|
| Display | `text-3xl` | 30 / 36 | 600 | -0.02em | nur Login, öffentliche Formularköpfe |
| Seitentitel (h1) | `text-2xl` | 24 / 32 | 700 | -0.015em | genau einmal pro Seite |
| Seitenabschnitt (h2) | `text-xl` | 20 / 28 | 700 | -0.01em | Abschnitte auf Seitenebene außerhalb von Karten |
| Card-Abschnitt (h2) | `text-lg` | 18 / 26 | 600 | -0.01em | Card-Titel großer Bereiche |
| Card-Titel (h3) | `text-base` | 16 / 24 | 600 | 0 | Karten, Dialogtitel |
| Untertitel (h4) | `text-sm` | 14 / 20 | 600 | 0 | Gruppen innerhalb einer Card |
| Fließtext | `text-sm` | 14 / 22 | 400 | 0 | Standard |
| Fließtext betont | `text-sm` | 14 / 22 | 500 | 0 | Tabellen-Primärspalte, Kartentitel im Kanban |
| Klein / Hilfe | `text-small` | 13 / 18 | 400 | 0 | Hilfetexte, Metadaten, Beschreibungen |
| Caption | `text-xs` | 12 / 16 | 500 | 0.01em | Badges, Tabellenkopf, Zeitstempel |
| Mikro | `text-2xs` | 11 / 14 | 600 | 0.02em | **nur** Zähler-Pills; nie für Inhalte |
| Kennung | `tabular-nums text-small` | 13 / 18 | 500 | 0 | Nummern, IBAN |

Regeln:
- `font-bold` (700) für Seitentitel, Seitenabschnitte, Beträge in Summenzeilen und PDFs; Card-Überschriften sind 600.
- Kein Text unter 11 px. `text-[10px]` und `text-[11px]` werden entfernt.
- Fließtextbreite für Prosa (Beschreibungen, Hinweise, Notizen, öffentliche Texte): `max-w-prose` (≈ 65–70 Zeichen).
- Mehr Abstand über einer Überschrift als darunter (Verhältnis ≈ 2:1).
- Großschreibung von Labels: Satzschreibung („Letzte Änderung“), **keine** Versalien-Labels mit Sperrung (das bisherige `uppercase text-slate-400` auf der Statusseite entfällt).

### 3.5 Abstände

4-px-Raster (Tailwind-Standard). Verbindliche Rollen:

| Token | Wert | Tailwind | Verwendung |
|---|---|---|---|
| `space-page-x` | 16 / 24 / 32 px | `px-4 md:px-6 xl:px-8` | horizontaler Seitenrand (mobil / md / xl) |
| `space-page-top` | 24 px | `pt-6` | Abstand unter Topbar |
| `space-section` | 32 px | `space-y-8` / `gap-8` | zwischen Seitenabschnitten |
| `space-stack` | 16 px | `space-y-4` / `gap-4` | zwischen Cards / Formularfeldern |
| `space-inline` | 8 px | `gap-2` | zwischen Buttons, Chips, Icon+Text (Icon+Text: 6 px = `gap-1.5`) |
| `space-card` | 20 px | `p-5` | Card-Innenabstand Standard |
| `space-card-compact` | 16 px | `p-4` | dichte Cards, Seitenleisten-Panels, Mobil |
| `space-field` | 6 px | `mt-1.5` | Label → Feld, Feld → Hilfetext |
| `space-row` | 12 px vertikal | `py-3` | Listenzeilen (komfortabel) / 8 px kompakt |

Maximalbreiten:

| Name | Wert | Verwendung |
|---|---|---|
| `max-w-form` | 40rem (640 px) | einzelne Formulare, Dialog-Inhalte |
| `max-w-public` | 45rem (720 px) | schmale Inhaltsspalten (öffentliche Seiten nutzen den Rahmen `max-w-5xl`, §4.4) |
| `max-w-detail` | 72rem (1152 px) | Detailseiten mit Seitenleiste |
| `max-w-settings` | 64rem (1024 px) | Einstellungsseiten (inkl. Abschnittsnavigation) |
| `max-w-wide` | 90rem (1440 px) | Tabellen, Kassenbuch, Finanzen |
| voll | — | Kanban |

### 3.6 Radien

| Token | Wert | Tailwind | Verwendung |
|---|---|---|---|
| `radius-xs` | 4 px | `rounded` | Badges, Kbd, Segment im Segmented Control, Checkbox |
| `radius-sm` | 6 px | `rounded-md` | Buttons, Inputs, Selects, Segmented, Menüeinträge |
| `radius-md` | 8 px | `rounded-lg` | Cards, Panels, Kanban-Spalten und -Karten, Dropzones |
| `radius-lg` | 12 px | `rounded-xl` | Popover, Menüs, Toasts |
| `radius-xl` | 16 px | `rounded-2xl` | Modals, Bottom-Sheets |
| `radius-full` | 9999 px | `rounded-full` | Avatare, Zähler, Status-Pills, Segment-Indikator |

Regel: Innenradius = Außenradius − Innenabstand (z. B. Segment-Button in 4-px-gepolsterter Gruppe mit `rounded-lg` → innen `rounded-md`).

### 3.7 Schatten & Ebenen

Flach wie vor dem Redesign: Karten, Buttons und Eingaben tragen den schlichten Tailwind-`shadow-sm`; tiefere Stufen nur für echte Erhebung.

```css
--shadow-xs: 0 1px 2px rgba(15, 23, 42, 0.05);
--shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.06);
--shadow-md: 0 4px 10px -2px rgba(15, 23, 42, 0.08), 0 2px 4px -2px rgba(15, 23, 42, 0.05);
--shadow-lg: 0 12px 24px -6px rgba(15, 23, 42, 0.12), 0 4px 8px -4px rgba(15, 23, 42, 0.06);
--shadow-xl: 0 24px 48px -12px rgba(15, 23, 42, 0.22);
```

| Element | Schatten |
|---|---|
| Card, Kanban-Karte, Button, Eingabe (Ruhe) | `sm` |
| Kachel-Hover, gezogene Elemente | `md` |
| Gezogene Kanban-Karte, Sticky-Toolbar beim Scrollen | `md` |
| Popover, Dropdown, Menü, DatePicker, Toast | `lg` |
| Modal, Bottom-Sheet | `xl` |

**Z-Index-Skala:** mobile Kopfleiste 30 · Seitenleiste/untere Tab-Leiste 40 · Dropdown/Popover 50 · Modal 60 · Live-Update-Hinweis 65 · Toast 70.

### 3.8 Bewegung

| Token | Wert | Verwendung |
|---|---|---|
| `duration-fast` | 120 ms | Hover, Farbe, Fokus |
| `duration-base` | 180 ms | Menüs, Popover, Akkordeon, Tabs |
| `duration-slow` | 260 ms | Modal, Sheet, Sidebar ein/aus |
| `ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)` | Eintritt (exponentiell) |
| `ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | Austritt |

`@media (prefers-reduced-motion: reduce)` → alle Transitionen auf 0 ms, nur Opazität bleibt (≤ 80 ms).

### 3.9 Breakpoints

Tailwind-Standard bleibt (`sm 640`, `md 768`, `lg 1024`, `xl 1280`, `2xl 1536`). Verhalten siehe §4.

### 3.10 Icons

- **Bibliothek:** `lucide-react` (einzige neue Laufzeitabhängigkeit für die UI; tree-shakeable, ISC-Lizenz). Import einzeln (`import { Lock } from "lucide-react"`).
- **Größen:** 16 px in Buttons, Badges, Tabellen und Inline · 18 px in Navigation · 20 px in Seitenleisten-Kopfzeilen · 24 px in Empty States. `strokeWidth={1.75}` überall (Wrapper `components/ui/Icon.tsx` setzt den Standard).
- Icons sind dekorativ (`aria-hidden`), sofern ein Text daneben steht. Reine Icon-Buttons MÜSSEN `aria-label` **und** einen Tooltip (`title`) haben.

**Verbindliche Zuordnung (ersetzt die Emojis/Glyphen):**

| Bedeutung | Bisher | Neu (lucide) |
|---|---|---|
| Startseite | – | `House` |
| Aufgaben | – | `ListChecks` |
| Boards | – | `SquareKanban` |
| Vorhaben | – | `Milestone` |
| Sitzungen | – | `CalendarDays` |
| Finanzen | – | `ChartPie` |
| Kassenbuch | – | `BookOpenText` |
| Inventar | 📦 | `Package` |
| Vorlagen | – | `LayoutTemplate` |
| Administration | – | `ShieldCheck` |
| Archiv | 🗄 | `Archive` |
| Statistik | 📊 | `ChartColumn` |
| Einstellungen | ⚙ | `Settings` |
| Papierkorb | – | `Trash2` |
| Zurück | ← | `ArrowLeft` (nur mobil; Desktop nutzt Breadcrumbs) |
| Ziehen | ⠿ | `GripVertical` |
| Deadline | ⏱ | `Clock` |
| Sitzung/Datum | 📅 | `CalendarDays` |
| Warnung | ⚠ | `TriangleAlert` |
| Datei/PDF | 📄 | `FileText` |
| Anhang | 📎 | `Paperclip` |
| Gesperrt | – | `Lock` |
| Sperre ausstehend | – | `LockKeyhole` |
| Vertraulich | – | `EyeOff` |
| Nachgereicht | ● | `FilePlus2` |
| Archiv-Trigger (Nextcloud) | – | `CloudUpload` |
| Done-Spalte | – | `CircleCheckBig` |
| Quittung | – | `Receipt` |
| Signatur | – | `PenLine` |
| Export | – | `Download` |
| Mehr-Menü | – | `Ellipsis` |
| Antrag (öffentlich) | 📝 | `FileSignature` |
| Feedback (öffentlich) | 💬 | `MessageSquareText` |
| Suchen | – | `Search` |
| Hinzufügen | „+“ im Text | `Plus` |
| Bearbeiten | ✎ | `Pencil` |
| Erfolg | ✓ | `Check` |
| Schließen | ✕ | `X` |
| Aufklappen | ▾ ▸ | `ChevronDown` / `ChevronRight` |

---

## 4. Layout- & Navigationskonzept

### 4.1 App-Shell (intern, `/intern`, `/finanzen`, `/vorlagen`, `/admin`, `/archiv`)

```
┌──────────────┬──────────────────────────────────────────────┐
│ ▣ Orlina     │ Brotkrumen                                   │
│ [⌕ Suchen ⌘K]│ PageHeader                       [Aktionen]  │
│ ⌂ Startseite │ ──────────────────────────────────────────── │
│ ☑ Aufgaben   │ Inhalt (volle Höhe, Seiten begrenzen über    │
│ Arbeit       │ max-w-*)                                     │
│ ▥ Boards     │                                              │
│ …            │                                              │
│ ⇤ Einklappen │                                              │
│ ◉ Name     ⇕ │                                              │
└──────────────┴──────────────────────────────────────────────┘
  224 px ausgeklappt · 56 px als Icon-Leiste
```

**Seitenleiste** (`components/shell/Sidebar.tsx`, ersetzt die frühere Kopfleiste `TopBar.tsx`):

- Sichtbar ab `md`, `sticky top-0 h-screen`, Executive Navy; eingeklappt als schwebende, abgerundete Icon-Leiste (§13.16). Es gibt auf dem Desktop **keine** Kopfleiste mehr; der Inhalt nutzt die volle Höhe.
- Zwei Breiten: **ausgeklappt 224 px** (`14rem`) mit Beschriftungen und Gruppennamen, **eingeklappt 56 px** (`3.5rem`) als Icon-Leiste. Gruppen werden eingeklappt durch feine Trennlinien statt Namen getrennt. Breitenwechsel mit `duration-slow`.
- Von oben nach unten: Orlina-Signet + Wortmarke (eingeklappt nur das Signet, §2.6) → **Schnellsuche** (Feld „Suchen…“ mit `⌘K`/`Strg K`, eingeklappt nur Lupe) → **Bereiche** in Gruppen (ohne Name: Startseite, Aufgaben · Arbeit: Boards, Vorhaben, Sitzungen · Finanzen: Finanzen *(nur bei Zugriff)*, Kassenbuch *(nur bei Zugriff)* · Ressourcen: Inventar, Archiv *(Admins/Archiv-Freigaben)* · Verwaltung: Vorlagen *(Admin/Template-Verwalter)*, Admin Panel *(Admin)*) → unten **Einklappen** und **Kontomenü** (Avatar + Name; „Mein Konto“, „Verbindungen“, Trenner, „Abmelden“).
- Einträge 36 px hoch und lückenlos klickbar (der Link umfasst den 1-px-Abstand ober- und unterhalb, der Hintergrund liegt auf einem inneren Element; sonst flackert der Cursor beim Überfahren zwischen Pfeil und Hand), Icon 18 px, Text 14/500 `text-neutral-700`, Hover `bg-neutral-100`. **Aktiv:** `bg-selected text-brand-700`, Icon `text-brand-600`, `aria-current="page"`. Der mittlere Bereich scrollt bei geringer Fensterhöhe; Kopf und Fuß bleiben stehen.
- **Eingeklappt** bleiben alle Beschriftungen als `sr-only` im Barrierefreiheitsbaum (gleiche zugänglichen Namen). Bei Mauszeiger und Tastaturfokus erscheint rechts ein Tooltip (dunkle Pille, `fixed`, damit der Scrollbereich ihn nicht abschneidet); das Kontomenü öffnet dann rechts neben dem Avatar, ausgeklappt oberhalb.
- **Zustand:** reines Darstellungs-Cookie `orlina_sidebar` (`expanded`/`collapsed`, ein Jahr). Der Server liest es in `AppShell`, damit die Breite ohne Flackern stimmt. Ohne gespeicherte Wahl (`auto`) ist die Leiste unter `xl` eingeklappt und ab `xl` ausgeklappt, rein per CSS (`.app-sidebar[data-sidebar]` in `app/globals.css`).
- Icons (§3.10): Boards `SquareKanban` (auch im Archiv), Kassenbuch `BookOpenText` (wie im Archiv), übrige wie bisher.
- Die Befehlspalette (`components/shell/CommandPalette.tsx`) existiert genau einmal (in der Seitenleiste) und durchsucht clientseitig **nur bereits geladene Navigationsziele** (zugängliche Boards, Finanzübersichten, Kassenbücher, Inventare, Sitzungsbereiche, feste Seiten) und bietet Schnellaktionen. **Keine** Kartensuche und kein neuer Endpunkt. Der Mobilkopf öffnet dieselbe Instanz über das Fensterereignis `orlina:open-search`.
- **Brotkrumen** stehen im Seitenkopf (§13).
- Sticky-Elemente im Inhalt (Einstellungsnavigation, Admin-Navigation, Kartendetail-Seitenspalte, Report-Baukasten) kleben ab `lg` bei `top-6`; Sprungziele verwenden `scroll-mt-20 md:scroll-mt-6`, weil nur mobil eine Kopfleiste darüber liegt.
- `html` reserviert den Platz der Bildlaufleiste immer (`scrollbar-gutter: stable`): kurze und lange Seiten sowie geöffnete Dialoge verschieben den Inhalt nicht seitlich.
- Der interne Bereich unterbindet elastisches Überscrollen des Dokuments (`overscroll-behavior-y: none` auf `html`/`body`, solange die App-Shell geladen ist), damit die Seitenleiste nie mitrutscht. Öffentliche Seiten behalten das Browserverhalten.

**Hauptbereich:** `bg-app`, Inhalt in `<main id="main">` mit Seitenrändern aus §3.5. Ein „Zum Inhalt springen“-Link ist das erste fokussierbare Element.

### 4.2 Mobil (< `md`)

- **Kopfleiste** 56 px: links das Orlina-Kompaktlogo (Signet + Wortmarke), rechts Suche (Lupe, öffnet die Befehlspalette) und Avatar → Konto. Sticky, `bg-surface`, `border-b border-subtle`.
- **BottomNav bleibt** in Form und Verhalten (inkl. Ausblenden bei offener Tastatur, Safe-Area). Neue Belegung: **Start · Aufgaben · Boards · Sitzungen · Mehr**. Finanzen und Kassenbuch wandern in „Mehr“ (Sitzungen sind für alle Nutzer verfügbar, Finanzen nur bedingt).
- Tab: Icon 22 px, Label 11/600. Aktiv: Icon gefüllt dargestellt durch `text-brand-600` + 3-px-Pill-Indikator (24×3 px, `rounded-full bg-brand-600`) über dem Icon.
- **Mehr-Sheet:** Bottom-Sheet (`rounded-t-2xl`, Griff 36×4 px), Inhalt = Navigationsgruppen als Liste (48 px Zeilenhöhe), unten Konto + Abmelden.

### 4.3 Admin-Navigation

Die 17 Tabs entfallen. `/admin/*` verwendet das **Einstellungs-Layout** (§5.4) mit einer gruppierten Abschnittsnavigation links. Wie bei den Einstellungsseiten bleibt der Seitenkopf „Admin Panel“ auf großen Bildschirmen oben stehen (`PageHeader sticky`), die Bereichsnavigation (`settings-nav`) direkt darunter; ihre Höhe ist so begrenzt, dass Kopf, Navigation und unterer Seitenabstand ins Fenster passen, längere Listen scrollen in der Navigation selbst. Gruppen:

| Gruppe | Einträge |
|---|---|
| Überblick | Übersicht |
| Personen | Nutzer · Gruppen |
| Boards & Ressourcen | Boards · Antragsboards · Finanzboards · Kassenbücher · Inventar · Gesamtinventar |
| Öffentliche Formulare | Antragsformular (Dokumente) · Standorte · Finanzanträge-Formular · Umfragen · Empfangsbestätigungen |
| Stammdaten | Prioritäten · Konten |
| System | E-Mail / SMTP · Papierkorb |

Mobil: die Abschnittsnavigation wird zu einem `Select` („Bereich wählen“) oberhalb des Inhalts. Der Seitentitel lautet weiterhin „Admin Panel“ (Testkompatibilität), die Sidebar zeigt „Administration“.

### 4.4 Öffentliche Shell (`/`, `/feedback`, `/inventar`, Statusseiten)

- Eigene `PublicShell`: schlanke Kopfzeile 64 px (`bg-surface`, `border-b border-subtle`), links das Orlina-Kompaktlogo, rechts **Segment-Navigation** „Antrag stellen · Feedback geben · Inventar & Ausleihe“ (ersetzt die Emoji-Buttons von `PublicNav`; mobil als horizontal scrollbare Segmente unter der Kopfzeile).
- **Ein Rahmen für alle öffentlichen Seiten:** `main` ist immer `mx-auto max-w-5xl px-4 pt-8 sm:pt-10 pb-16` (auch Statusseiten, Ausleih-Anfrage und Antragsassistent). Logo, Bereichs-Segmente und Seitenüberschrift stehen dadurch auf jeder Seite an derselben Stelle und springen beim Wechsel zwischen den Bereichen nicht seitlich. Alle Inhalte, auch Formulare, Statusseiten und Startkacheln, nutzen wie das Beschlussregister die **volle Rahmenbreite** und stehen damit zentriert; nur Einleitungstexte bleiben mit `max-w-prose` gut lesbar.
- Öffentliche Kacheln heben sich beim Hover nicht an (kein `translate`), sie zeigen nur Rahmen und Schatten. Auf öffentlichen Seiten bewegt sich nichts von selbst.
- Fußzeile: 13 px `text-muted`, Links „Wichtige Dokumente“ (falls vorhanden) und Hinweis auf Status-Links.
- Kein Login-Link in der Kopfzeile (bewusst: öffentliche Seiten sind getrennt).

---

## 5. Seitentypen (Templates)

Jede Seite MUSS einem dieser Templates folgen. Neue Layout-Bausteine unter `components/shell/` und `components/ui/`.

### 5.1 PageHeader (für alle internen Seiten)

```
Breadcrumbs (in der Topbar, nicht hier)
┌──────────────────────────────────────────────────────────────────────┐
│ Titel (h1 24/600)  [Badge] [Badge]               [Sek.] [Sek.] [⋯] [Primär] │
│ Beschreibung (14, text-secondary, max-w-prose)                        │
│ Meta-Zeile (13, text-muted): Eigentümer · 42 Karten · Live ●          │
├──────────────────────────────────────────────────────────────────────┤
│ Tabs (optional, Unterstrich)                                          │
└──────────────────────────────────────────────────────────────────────┘
```

- Komponente `PageHeader({ title, badges, description, meta, actions, tabs })`.
- **Aktionen:** max. **1 Primär** (ganz rechts), max. **2 sichtbare Sekundär**-/Ghost-Buttons, alles weitere im „Mehr“-Menü (`Ellipsis`, `IconButton`). Mobil: Primär bleibt sichtbar (Icon + kurzes Label), alle Sekundären ins Menü.
- Abstand unter dem Header: 24 px; mit Tabs: Tabs schließen den Header ab (`border-b border-subtle`).

### 5.2 Übersichtsseite (Listen/Grids: Boards, Inventare, Sitzungsbereiche, Kassenbücher, Finanzen, Vorlagen)

PageHeader → Toolbar (Suche links, Sortiermodus/Filter rechts) → Raster `grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4` aus **ResourceTiles** (§6.10) oder Tabelle. Empty State gemäß §7.4.

### 5.3 Arbeitsfläche (Board, Kassenbuch-Hauptbuch, Inventarliste, Finanzansicht)

Kompakter PageHeader (Beschreibung als einzeilige Meta-Zeile), darunter **sticky Toolbar** (`top-14`, `bg-app`, beim Scrollen `shadow-md` + `border-b`), Inhalt nutzt die volle Breite bzw. `max-w-wide`.

### 5.4 Einstellungsseite (Board, Inventar, Kassenbuch, Sitzungsbereich, Sitzung, Finanzen, Konto, Admin)

```
PageHeader („Board-Einstellungen“, Board-Name als Meta)
┌───────────────┬───────────────────────────────────────────┐
│ Allgemein     │ ┌ Allgemein ───────────────────────────┐  │
│ Struktur      │ │ Card                                 │  │
│ · Spalten   ● │ └──────────────────────────────────────┘  │
│ · Kartenfelder│ ┌ Spalten ─────────────────────────────┐  │
│ Automatik     │ │                                      │  │
│ · Nummer   An │ └──────────────────────────────────────┘  │
│ · Trigger  2  │                                           │
│ Zugriff       │                                           │
│ · Freigaben 5 │                                           │
│ Integrationen │                                           │
│ · Nextcloud Aus│                                          │
│ Gefahrenzone  │                                           │
└───────────────┴───────────────────────────────────────────┘
```

- Ruhe beim Laden und Scrollen: Die Navigationsspalte ist schon im Server-HTML reserviert (`AutoSettingsLayout` liest die Bereiche erst im Browser, der Inhalt steht trotzdem sofort in der rechten Spalte). Der Seitenkopf hat oben keinen zusätzlichen Abstand, damit Kopf und Navigation beim ersten Scrollen nicht erst ein Stück mitlaufen. Ladeplatzhalter (`loading.tsx`) gelten nur für die Seite, deren Gerüst sie zeigen (Route-Gruppe, z. B. `inventar/[id]/(liste)`), nie für Unterseiten wie Einstellungen.
- Linke Spalte 220 px, `sticky top-20`, Gruppen mit Label (12/500 muted), Einträge 34 px hoch. Jeder Eintrag zeigt rechts einen **Zustands-Hinweis** (12 px): `An`/`Aus`, eine Anzahl (Freigaben, Trigger) oder einen Warnpunkt (`danger-600`, z. B. Nextcloud-Fehler, fehlende Pflichtfelder bei verknüpftem Standort). **Das ist die wichtigste Übersichtlichkeitsverbesserung der Einstellungen.**
- Rechte Spalte max. 720 px: jeder Bereich ist eine `SettingsSection` = `<details open>`-basierte Card mit Kopf (Titel 16/600, Beschreibung 13 muted, Zustandsbadge rechts). **Desktop:** alle Bereiche standardmäßig **offen**, Klick in der Navigation scrollt hin (Anker `#spalten`) und hebt die Section 1,2 s mit `ring-2 ring-brand-200` hervor. **Mobil:** Navigation entfällt, Bereiche sind eingeklappt (bisheriges Verhalten). Die `<details>/<summary>`-Struktur bleibt erhalten (Tests!).
- Bereiche, für die der Nutzer keine Rechte hat (delegierte Verwaltung), erscheinen **nicht** in der Navigation (Logik unverändert).
- **Gefahrenzone** ist immer letzter Bereich, Card mit `border-danger-200`, Titel in `text-danger-800`, Beschreibung, Aktion rechts als `danger-outline`-Button.

**Gruppierung der Board-Einstellungen (verbindlich):**

| Gruppe | Bereiche (bestehende Inhalte, nur neu geordnet) |
|---|---|
| Allgemein | Allgemein (Name, Beschreibung) |
| Struktur | Spalten · Kartenfelder |
| Automatik | Automatische Antragsnummer · Trigger-Spalten (inkl. Done, Archiv, Zuweisungen) · Sperrspalten und Zahlungsabschluss · Standard-Konto |
| Zugriff | Freigaben · Bürokraft aktivieren · Verwaltungsrechte vergeben · Eigentümer |
| Integrationen | Email-Settings · Nextcloud-Archiv · Anweisungsformular |
| Gefahrenzone | Board löschen |

Inventar-, Kassenbuch-, Sitzungsbereichs- und Finanz-Einstellungen folgen derselben Gruppenlogik (Allgemein · Struktur · Automatik · Zugriff · Integrationen · Gefahrenzone; leere Gruppen entfallen).

### 5.5 Detailseite (Karte, TOP, Kassenbuch-Vorgang, Gegenstand, Leihvorgang)

```
PageHeader (Titel, Status-Badges, Aktionen)
┌──────────────────────────────────────┬────────────────────┐
│ Hauptspalte (min 0, 1fr)             │ Seitenleiste 320px │
│ Cards: Inhalt, Anhänge, Verlauf …    │ Status, Metadaten, │
│                                      │ Personen, Links,   │
│                                      │ Gefahrenzone       │
└──────────────────────────────────────┴────────────────────┘
```

- Raster `grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]`, `max-w-detail mx-auto`.
- Seitenleiste ist `sticky top-20` (nur wenn kürzer als Viewport), besteht aus **einem** Panel (`card`) mit durch `divide-y divide-subtle` getrennten Gruppen — keine Card-Stapel.
- Mobil: Seitenleiste wandert **über** die Hauptspalte, eingeklappt auf die wichtigsten 3 Zeilen (Status, Zuständige, Termin) mit „Alle Details“-Schalter.

### 5.6 Öffentliches Formular

Einspaltig in voller Breite des öffentlichen Rahmens (§4.4), nummerierte Formular-Schritte als **Gruppen auf einer Seite** (kein Wizard mit Seitenwechsel): jede Gruppe = Überschrift 16/600 + kurzer Hilfetext + Felder. Abschluss-Card mit Absenden-Button `size=lg`, volle Breite mobil.

---

## 6. Regeln für Kernkomponenten

Alle Komponenten liegen unter `components/ui/`. Bestehende globale Klassen werden **beibehalten und umgemappt** (§11.2), damit die Migration schrittweise erfolgen kann.

### 6.1 Buttons (`components/ui/Button.tsx`)

| Variante | Klassen (Kern) | Verwendung |
|---|---|---|
| `primary` | `bg-brand-600 text-white shadow-xs hover:bg-brand-700 active:bg-brand-800` | genau eine Hauptaktion pro Ansicht |
| `secondary` | `bg-surface text-primary border border-strong shadow-xs hover:bg-surface-hover hover:border-neutral-400` | Nebenaktionen |
| `ghost` | `text-secondary hover:bg-neutral-100 hover:text-primary` | Toolbars, Tabellenzeilen, Navigation |
| `danger` | `bg-danger-600 text-white hover:bg-danger-700` | **nur** im Bestätigungsdialog für Löschen/Unumkehrbares |
| `danger-outline` | `bg-surface text-danger-700 border border-danger-200 hover:bg-danger-50` | Auslöser in Gefahrenzonen |
| `success` | entfällt → `primary` verwenden; „Anweisen“, „Sperren“, „Buchen“ sind Primäraktionen mit Icon | – |
| `link` | `text-link underline-offset-[3px] hover:underline` | Inline-Aktionen im Text |

| Größe | Höhe | Padding | Text | Icon |
|---|---|---|---|---|
| `sm` | 28 px | `px-2.5` | 13/500 | 16 |
| `md` (Standard) | 36 px | `px-3.5` | 14/500 | 16 |
| `lg` | 48 px | `px-5` | 16/500 | 18 |

- Gemeinsam: `inline-flex items-center justify-center gap-2 rounded-lg whitespace-nowrap transition-colors duration-[120ms] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)] disabled:opacity-50 disabled:cursor-not-allowed`.
- **Ladezustand:** `loading`-Prop ersetzt das führende Icon durch einen 16-px-Spinner (`Loader2` + `animate-spin`), Breite bleibt stabil, `aria-busy="true"`. `SubmitButton` nutzt das via `useFormStatus`.
- **Mehrzeilige Buttons** (Sitzungsseite) bleiben erlaubt über `wrap`-Prop (`h-auto min-h-9 py-2 whitespace-normal text-left`).
- Icon-only: `IconButton` (32/40 px quadratisch, `ghost` als Standard), immer `aria-label` + `title`.
- Button-Reihenfolge in Dialogen und Formular-Fußzeilen: **Abbrechen links, Primär rechts**; mobil gestapelt, Primär oben.
- **Gestapelte Buttons:** Stehen Buttons untereinander, sind sie gleich breit (`w-full` in dieser Spalte); sonst stehen sie in einer Zeile. Aktionszeilen verwenden `ACTION_ROW` (`components/ui/action-row.ts`), Seitenköpfe `HEADER_ACTIONS`: Bricht die Zeile mobil um, füllen die Buttons ihre Zeile; reine Icon-Buttons (mit `aria-label`) bleiben quadratisch. Neben 36-px-Feldern keine `btn-sm`. Dialog-Fußzeilen immer `ConfirmFooter` (rechtsbündig, mobil gestapelt in voller Breite, Hauptaktion oben). Gleichwertige Aktionen einer Liste (z. B. Freigabe Speichern/Entfernen) verwenden dieselbe Variante und Größe.
- **Upload- und Listenzeilen:** Upload-Zeilen verwenden `UPLOAD_ROW` (Dateiauswahl und Absenden nebeneinander, mobil untereinander in voller Breite). Listenzeilen mit Aktionen rechts verwenden `LIST_ROW`/`LIST_ROW_ACTIONS`: mobil Text oben, Buttons darunter als gleich breite Hälften, eine Lösch-Bestätigung mit Eingabe als eigene Zeile. Zeilen aus Name + Umbenennen + Löschen: mobil Name in der ersten Zeile, beide Buttons darunter gleich breit. Zeilen mit Auswahlfeld plus zwei Aktionen: mobil Auswahlfeld über zwei gleich breiten Buttons.
- Formulare mit Fieldset oder einspaltigem Grid setzen `min-w-0` bzw. `grid-cols-1`, damit lange Select-Beschriftungen die Seite mobil nicht verbreitern.

### 6.2 Segmented Control (`components/ui/SegmentedControl.tsx`)

Für Ansichtswechsel (Kanban · Liste · Tabelle · Kalender), Monat/Jahr im Report, Inventar-Ansichten. Ersetzt die bisherige Primär/Sekundär-Button-Gruppe.
- Container `inline-flex p-0.5 rounded-md border border-strong bg-surface shadow-sm`, Segment `h-8 px-3 rounded text-sm font-medium text-neutral-700 hover:bg-neutral-100`, aktiv **blau gefüllt** `bg-brand-600 text-white` (wie die frühere Primär-Button-Gruppe). Gilt auch für die öffentliche Bereichsnavigation und die Admin-Reiter auf dem Handy. Icon 16 px + Label (Label ab `sm`).
- `role="radiogroup"`/`role="radio"` mit `aria-checked`, Pfeiltasten-Navigation. **Wenn Tests `getByRole("button", { name: "Tabelle" })` nutzen, Buttons mit `aria-pressed` verwenden** — die zugänglichen Namen bleiben identisch.

### 6.3 Formulare

**Input / Select / Textarea** (`.input` bleibt als Klasse):
- Höhe 40 px (auch mobil, passend zur Buttonhöhe), `rounded-lg`, `bg-surface`, `border border-strong`, `px-3`, Text 14 (mobil 16 — bestehende iOS-Regel bleibt), Platzhalter `text-disabled`.
- Hover `border-neutral-400`. Fokus in Textfeldern nur `border-brand-500`, ohne Halo und ohne `ring-1`. Select- und Datumsauslöser bekommen im geöffneten Zustand `border-neutral-400`, keinen blauen Rahmen; der Fokusring erscheint dort nur bei `focus-visible`.
- Fehler `border-danger-600` (auch im Fokus), `aria-invalid="true"`, `aria-describedby` auf die Fehlermeldung.
- Deaktiviert/schreibgeschützt (Lesende): `bg-neutral-50 text-secondary border-subtle cursor-not-allowed`. **Lesende sehen Werte als Text**, nicht als graue Felder, wenn ein ganzes Formular gesperrt ist (`fieldset disabled` → Darstellung über `DescriptionList`, §6.8).
- Präfix/Suffix (€, %, Suche): Icon/Text 16 px in `text-muted`, `pl-9` bzw. `pr-9`.
- Beträge: `text-right tabular-nums`, Suffix „€“.

**Label & Hilfe:**
- `.label`: 13/500 `text-primary`, `mb-1.5`. Optional-Kennzeichnung „(optional)“ in `text-muted` 400 — Pflichtfelder bekommen **kein** Sternchen; im öffentlichen Formular wird stattdessen über der Gruppe „Alle Felder sind Pflicht, außer …“ angegeben.
- Hilfetext 13 `text-muted` `mt-1.5`. Fehlermeldung 13 `text-danger-700` mit `CircleAlert` 14 px, beginnt mit dem Problem, endet mit der Lösung.

**Checkbox / Radio / Switch:**
- Checkbox 16 px, `rounded`, `accent-color: var(--action-primary)` als Basis, gestaltet über `appearance-none` + Check-Icon. Klickfläche ≥ 32 px durch das umschließende `<label>`.
- **Switch** (`components/ui/Switch.tsx`) für An/Aus-Einstellungen (Nextcloud aktiv, Kartenfeld sichtbar, Standort aktiv): 36×20 px, Knopf 16 px, An = `bg-brand-600`. Darunter liegt ein natives `<input type="checkbox" role="switch">` — Formular-Submit und Tests bleiben unverändert.

**Select (bestehende `Select.tsx`, nur Optik):** Auslöser wie Input mit `ChevronsUpDown` rechts; Menü `rounded-xl border border-subtle bg-surface shadow-lg p-1`, Optionen `h-9 px-2.5 rounded-md`, aktiv `bg-neutral-100`, ausgewählt `text-brand-700 font-medium` + `Check`-Icon rechts. Suchfeld oben 32 px. „Keine Treffer“ als Empty-Text 13 muted.

**Mehrfachauswahl (`MultiSelect.tsx`):** identischer Auslöser und identisches Menü wie Select (Doppelpfeil, Haken rechts, optionales Suchfeld); das Menü bleibt beim Umschalten offen, die Auswahl steht kommagetrennt im Feld, ab zwei Einträgen mit Anzahl. Keine eigenen Auswahlfelder mit abweichendem Pfeil oder Haken links bauen.

**Datum und Uhrzeit:** Datum immer über den `DatePicker`; Datum + Uhrzeit über `DateTimeField` (DatePicker plus Stunde/Minute als Select, Minuten im 15-Minuten-Raster, übermittelt `YYYY-MM-DDTHH:MM`), reine Uhrzeit über `TimeSelects`. Keine nativen `date`-, `datetime-local`- oder `time`-Felder.

**DatePicker:** Popover `rounded-xl shadow-lg p-3`, Tage 36 px Raster, heute = Ring `ring-1 ring-brand-300`, Auswahl `bg-brand-600 text-white rounded-lg`, außerhalb des Kassenbuchjahrs `text-disabled line-through`-frei, nur ausgegraut + `aria-disabled`.

**FileInput / Uploads → Dropzone:** gestrichelter Rahmen `border-2 border-dashed border-strong rounded-lg bg-surface`, Icon `Upload` 20 px, Text „Datei hierher ziehen oder **auswählen**“, erlaubte Typen und Maximalgröße 13 muted. Drag-over: `border-brand-500 bg-brand-50`. Die vorhandene `UploadQueue` zeigt je Datei eine Zeile: Dateityp-Icon, Name (gekürzt), Größe, Zustand (Warteschlange · Lädt hoch mit Fortschrittsbalken 2 px · Fertig `Check` success · Fehler mit „Erneut versuchen“).

**Formular-Layout:**
- Felder vertikal mit `space-y-4`. Zwei Spalten (`sm:grid-cols-2 gap-4`) nur für kurze, zusammengehörige Felder (Datum + Uhrzeit, Betrag + Konto).
- **Autosave-Formulare** (Karte, Haushaltsplan, Vorlagen) haben keinen Speichern-Button, sondern den `SaveState`-Indikator (§7.2) im Card-Kopf.
- Explizit gespeicherte Formulare haben eine Fußzeile `flex justify-end gap-2 border-t border-subtle pt-4 mt-6`.

### 6.4 Cards & Panels (`components/ui/Card.tsx`, `.card` bleibt)

- `.card` = `rounded-xl border border-subtle bg-surface shadow-xs`. Kein Hover-Effekt, außer die ganze Card ist ein Link (dann `hover:border-neutral-300 hover:shadow-sm`, 120 ms).
- Aufbau: `CardHeader` (`px-5 pt-5 pb-3`, Titel h3 16/600 oder h2 18/600 bei Seitenabschnitten, Beschreibung 13 muted, Aktionen rechts als `sm`-Buttons/`IconButton`) · `CardBody` (`px-5 pb-5`) · optional `CardFooter` (`border-t border-subtle px-5 py-3 bg-neutral-25 rounded-b-xl`).
- **Keine verschachtelten Cards.** Innerhalb einer Card wird mit `divide-y divide-subtle`, Untertiteln oder `bg-neutral-50 rounded-lg p-3`-Feldern (für Ausgangs-/Vergleichswerte) gegliedert.
- **Ton-Varianten** (selten): `tone="danger"` (Gefahrenzone, Archivfehler) `border-danger-200`, Titel `text-danger-800`; `tone="locked"` (gesperrte Karte) `border-locked-200` + Kopfzeile mit `Lock`-Icon. Nie farbige Seitenstreifen.

### 6.5 Badges, Status-Pills, Chips

| Typ | Aussehen | Verwendung |
|---|---|---|
| `Badge` | `inline-flex items-center gap-1 h-6 px-2 rounded text-xs font-medium`, flach ohne Ring, Tonfarben 50/700 (Warnung 50/800); Rollen wie „Eigentümer“ in `brand` | Zustände: „Nachgereicht“, „Gesperrt“, „Entwurf“, „Gebucht“, „Vertraulich“, „System-Board“ |
| `StatusPill` | `h-6 px-2.5 rounded-full text-xs font-medium bg-neutral-100 text-secondary` + 6-px-Punkt | Spaltenstatus einer Karte, TOP-Status, Sitzungsstatus |
| `CountPill` | `min-w-5 h-5 px-1.5 rounded-full text-2xs font-semibold tabular-nums` neutral oder danger | Zähler in Sidebar, Spaltenköpfen, Tabs |
| `FilterChip` | `h-8 px-3 rounded-full border border-strong text-small`, aktiv `bg-brand-50 border-brand-200 text-brand-800` + `X` zum Entfernen | aktive Filter in Toolbars |
| `MetaTag` | `inline-flex gap-1 text-xs text-muted` + 14-px-Icon, ohne Fläche | Deadline, Sitzung, Anhänge-Anzahl auf Kanban-Karten |

**Verbindliche Zuordnung fachlicher Zustände:**

| Zustand | Ton | Icon |
|---|---|---|
| Sperrbestätigung ausstehend | `danger` | `LockKeyhole` |
| Dauerhaft gesperrt | `locked` | `Lock` |
| Nachgereicht | `warning` | `FilePlus2` |
| Überfällig (Deadline < heute) | `danger` (MetaTag-Text `text-danger-700`) | `Clock` |
| Vertraulich (TOP) | `locked` | `EyeOff` |
| Vertagt / Zurückgezogen (TOP) | `danger` (Pflicht laut Fachkonzept) | `CalendarX2` / `Undo2` |
| Eingeplant / Behandelt (TOP) | `neutral` / `success` | `CalendarCheck` / `CheckCheck` |
| Kassenbuch Entwurf / Vorgelegt / Angewiesen / Erledigt | `neutral` / `warning` / `brand` / `success` | `FilePen` / `Send` / `Stamp` / `Check` |
| Rücksprache erforderlich | `danger` | `TriangleAlert` |
| Nextcloud: wartet / Fehler / archiviert | `neutral` / `danger` / `success` | `Cloud` / `CloudAlert` / `CloudCheck` |
| Inventar verfügbar / entliehen / nicht entleihbar / defekt | `success` / `warning` / `neutral` / `danger` | `CircleCheck` / `ArrowRightLeft` / `Ban` / `Wrench` |

### 6.6 Tabellen (`components/ui/Table.tsx`)

Betrifft: Board-Tabellenansicht, Kassenbuch-Hauptbuch, Finanz-Antragsübersicht, Inventarliste, Gesamtinventar, Admin-Listen, Papierkorb.

- Container `card overflow-hidden`; bei breiten Tabellen `overflow-x-auto` mit **sticky erster Spalte** (`sticky left-0 bg-surface` + rechter Schatten-Verlauf nur beim horizontalen Scrollen, 8 px, `from-neutral-900/5`).
- **Kopf:** `bg-neutral-50 border-b border-default`, Zellen `h-10 px-4 text-xs font-medium text-secondary text-left`, Satzschreibung, **sticky** (`top-0` innerhalb des Scrollcontainers bzw. `top-14` unter der Topbar). Sortierbare Spalten: ganzer Kopf ist ein Button, Sortierrichtung als `ArrowUp`/`ArrowDown` 14 px nach dem Text; unsortiert kein Icon (bestehende Vorgabe „keine Sortiersymbole“ im Kassenbuch bleibt bis Hover: Icon erscheint dort erst bei Hover/Fokus in `text-disabled`).
- **Zeilen:** komfortabel `h-12` (`py-3`), kompakt `h-9` (`py-2`) über einen **Dichte-Schalter** in der Toolbar (lokal gespeichert wie die übrigen Tabellenpräferenzen). Trennung `border-b border-subtle`, letzte Zeile ohne Linie. Hover `bg-surface-hover`. Ausgewählt `bg-selected`.
- **Ganzzeilen-Links** (Kassenbuch, bestehende Vorgabe): Zeile `cursor-pointer`, ein echter `<a>` in der ersten Zelle, Fokusrahmen `outline-2 outline-brand-500 -outline-offset-2` auf der Zeile nur bei Tastaturfokus (`has-[:focus-visible]:`), nie nach einem Mausklick.
- **Zahlen:** rechtsbündig, `tabular-nums`, Summenzeile `bg-neutral-50 font-semibold border-t-2 border-default`. Negative Werte `text-danger-700` mit echtem Minus (−).
- **Kennungen:** `tabular-nums text-small` (keine Monospace-Schrift). IBAN in 4er-Gruppen (Anzeige).
- **Status-Spalte:** `StatusPill`, nie farbiger Text allein.
- **Leere Zellen:** `—` in `text-disabled`.
- **Notzustände** (Rücksprache erforderlich) markieren die Zeile mit `bg-danger-50` + Badge in der ersten Spalte (keine Seitenstreifen).
- Mobil (< `md`): Tabellen mit mehr als 4 Spalten werden zu **Listenkarten** (`divide-y`, je Zeile Titel 14/500, darunter 2 Metazeilen 13 muted, Betrag rechts oben). Kassenbuch und Finanzen behalten horizontales Scrollen mit sticky erster Spalte, weil Vergleichbarkeit wichtiger ist.
- Spaltenkonfiguration („Ansicht einstellen“, „Tabellenspalten auswählen“): Popover bzw. Modal `md` mit sortierbarer Liste (`GripVertical`), Switch je Spalte, Fußzeile „Alle anzeigen“ · „Zurücksetzen“.

### 6.7 Modals, Dialoge, Sheets (`components/Modal.tsx` restylen)

| Größe | Breite | Verwendung |
|---|---|---|
| `sm` | 400 px | Bestätigungen, einfache Fragen |
| `md` | 560 px | Formulare (Neue Karte, Thema einreichen, Rolle ändern) |
| `lg` | 720 px | Spaltenkonfiguration, Entwürfe, Vorschau |
| `xl` | 960 px | Korrektur-Vergleich (zweispaltig), Gegenstand bearbeiten |
| `full` | `100vw−48 px` × `100vh−48 px` | PDF-Viewer/Editor |

- Overlay `bg-[var(--bg-overlay)]`, Eintritt Opazität 0→1 (180 ms); Dialog `rounded-2xl bg-surface shadow-xl`, Eintritt `translateY(8px) scale(.98)` → 0 (260 ms, `ease-out`).
- Aufbau: Kopf `px-6 pt-5 pb-4` (Titel 16/600, optional Beschreibung 13 muted, Schließen-`IconButton` rechts oben) · Körper `px-6 pb-6`, scrollt intern (`max-h-[calc(100vh-10rem)] overflow-y-auto`) · Fuß `px-6 py-4 border-t border-subtle flex justify-end gap-2`, sticky.
- Mobil (< `sm`): alle Dialoge außer `full` werden **Bottom-Sheets** (`rounded-t-2xl`, volle Breite, max. 92 vh, Griff oben).
- Fokusfalle, `Escape` schließt (außer während laufender Aktion), Fokus kehrt zum Auslöser zurück. Portale bleiben (`AnchoredPopover`-Regeln unverändert).
- **Modal ist nicht die erste Wahl:** Inline-Bearbeitung, Popover oder eigene Seite bevorzugen. Modals nur für: Bestätigungen, kurze fokussierte Formulare, Vorschau/PDF, Spaltenkonfiguration.

**Bestätigungsdialoge mit Tippwort (`DeleteConfirm`, `ConfirmButton`, `ConfirmDialog`) — einheitliches Muster:**

```
┌─────────────────────────────────────────────┐
│ ⚠  Board „Haushalt 2026“ löschen?        ✕ │
│ Das Board kommt für 30 Tage in den          │
│ Papierkorb. Danach wird es endgültig …      │
│                                             │
│ Zum Bestätigen LÖSCHEN eingeben             │
│ ┌─────────────────────────────────────────┐ │
│ │ LÖSCHEN                               ✓ │ │  ← Mono, Check erscheint bei Treffer
│ └─────────────────────────────────────────┘ │
├─────────────────────────────────────────────┤
│                    [Abbrechen] [Löschen]    │
└─────────────────────────────────────────────┘
```

- Größe `sm`. Icon im Kopf in 32-px-Kreis (`bg-danger-50 text-danger-600`; für nicht destruktive Tippwörter wie `BESTÄTIGEN`, `ERNENNEN`, `ÖFFENTLICH`: `bg-brand-50 text-brand-600`).
- Erwartetes Wort im Fließtext als `Kbd`-Chip (`text-small px-1.5 py-0.5 rounded bg-neutral-100 border border-subtle`).
- Eingabefeld in normaler Schrift, kein Autokorrektur-/Autocomplete-Verhalten (`autoComplete="off" autoCapitalize="characters" spellCheck={false}`). Bei exakter Übereinstimmung erscheint `Check` (success-600) rechts im Feld (120 ms Fade).
- Zweistufige Namensbestätigung: Schritt 2 im **selben** Dialog (Inhalt wechselt mit 180 ms Crossfade), Schrittanzeige „Schritt 2 von 2“ 12 muted.
- Bestätigungsknopf: `danger` für Löschen/Entziehen/Deaktivieren, `primary` für alles andere. Disabled bis zur Übereinstimmung. Fehler des Servers erscheinen **im Dialog** über dem Fuß (Callout danger).

### 6.8 DescriptionList (Schlüssel/Wert)

Für Metadaten (Kartendetail-Seitenleiste, Vorgangsdetails, Statusseite, Gegenstandsdetail):
- Seitenleiste: gestapelt — Label 12/500 `text-muted`, Wert 14 `text-primary`, `space-y-3`.
- Hauptspalte breit: zweispaltig `grid grid-cols-[10rem_1fr] gap-x-4 gap-y-2.5`.
- Kopierbare Werte (Status-Link, IBAN, Token-Ausschnitt): `IconButton` `Copy` rechts, nach Klick 1,5 s `Check` + Tooltip „Kopiert“.

### 6.9 Callouts / Hinweise (`components/ui/Callout.tsx`)

- `rounded-lg border px-4 py-3 text-sm flex gap-3`, Icon 16 px `mt-0.5`. Ton: `info` (brand-50/200/800), `warning`, `danger`, `success`. Optional Titel 14/600 und Aktion(en) rechts bzw. unten.
- Ersetzt alle ad-hoc `rounded bg-amber-50 p-3 text-sm text-amber-700`, `bg-blue-50 text-blue-700`, `card border-red-300 bg-red-50` usw.
- Seitenweite, dauerhafte Warnungen (Nextcloud-Fehler > 24 h) als `Callout tone="danger"` **oberhalb** des PageHeaders mit kompakter Liste und Link „Einstellungen prüfen“.

### 6.10 ResourceTile (Board-, Inventar-, Finanz-, Kassenbuch-, Sitzungsbereichs-Kacheln)

Ersetzt die Kacheln in `SortableBoardGrid`.

```
┌──────────────────────────────────────┐
│ ▥  Haushalt 2026          Eigentümer │  ← Icon 20 in 36px-Quadrat bg-brand-50, Name 16/600, Badge rechts
│ Anträge des AStA für das Haushalts…  │  ← Beschreibung 13 muted, max. 2 Zeilen
│                                      │
│ 12 Karten · 3 dir zugewiesen · ⚠ 1   │  ← Metazeile 12 muted (nur vorhandene Daten)
└──────────────────────────────────────┘
```

- `card p-4 hover:border-neutral-300 hover:shadow-sm`, ganze Kachel ist Link. Höhe gleich innerhalb einer Zeile (`h-full flex flex-col`), Metazeile `mt-auto`.
- Das Icon-Quadrat trägt die **Ressourcenart** (Board `Columns3`, Antragsboard `FileSignature`, System-Board `ArrowRightLeft` in `warning`-Tönung, Finanz `ChartPie`, Inventar `Package`, Kassenbuch `BookOpenText`, Sitzungsbereich `CalendarDays`).
- **Sortiermodus:** Statt jederzeit ziehbarer Kacheln gibt es in der Toolbar den Schalter „Reihenfolge ändern“; im Modus erscheint je Kachel `GripVertical` links, Kacheln wackeln **nicht**, Fußleiste „Fertig“. Speichern wie bisher über die bestehende Action.
- Metazeilen-Daten nur, wenn sie ohne neue Abfragen-Last verfügbar sind; sonst nur Beschreibung. (Kartenanzahl und Zuweisungen dürfen über eine aggregierte Abfrage ergänzt werden — reine Leseabfrage, keine Migration.)
- **Persönlich sortierbare Kachellisten** außerhalb der Boards (Sitzungsbereiche, Unterregister, Kassenbücher) verwenden `components/SortableCardGrid.tsx`: Die Seite übergibt ihre unveränderte Karte (Link mit `.card`, Hover-Effekte als `group-hover:`, `h-full`, `pr-8` in der Titelzeile), der Griff (`GripVertical`, 32 px, rechts oben) liegt darüber und ist mobil immer, ab `sm` bei Hover/Fokus sichtbar. Ohne DragOverlay: Die Karte selbst folgt Zeiger bzw. Pfeiltasten (Ring + Schatten), Verschiebung nur per Translate, damit die Tastatur im Raster keine Positionen überspringt.

### 6.11 Tabs (`components/ui/Tabs.tsx`)

- Unterstrich-Tabs: `flex gap-6 border-b border-subtle`, Tab `h-10 text-sm font-medium text-secondary -mb-px border-b-2 border-transparent hover:text-primary`, aktiv `text-brand-700 border-brand-600`. Optional `CountPill`. Horizontal scrollbar auf Mobil (`overflow-x-auto`, keine Umbrüche).
- Link-Tabs (Routen) und State-Tabs (FinanceTabs) teilen die Optik.

### 6.12 Menüs & Popover

`rounded-xl border border-subtle bg-surface shadow-lg p-1 min-w-48`, Einträge `h-9 px-2.5 rounded-md text-sm gap-2.5` mit Icon 16 px `text-muted`; destruktive Einträge `text-danger-700`, durch Trenner (`my-1 h-px bg-neutral-150`) abgesetzt. Tastaturbedienung (Pfeile, Enter, Escape) Pflicht.

### 6.13 Avatar & AvatarStack

- Avatar rund, Größen 20/24/28/32/40. Initialen-Fallback wie vor dem Redesign: deterministischer Farbton aus dem Benutzernamen (`hsl(h 55% 45%)`) mit weißen Initialen.
- `AvatarStack` (Kanban, Listen): max. 3 Avatare 24 px, `-space-x-1.5`, `ring-2 ring-surface`, danach `+N`-Pill. Namen im Tooltip.

### 6.14 Stepper (`components/ui/Stepper.tsx`)

Horizontal (Desktop) / vertikal (Mobil). Schritt: Kreis 24 px (erledigt `bg-brand-600` + `Check`; aktuell `ring-2 ring-brand-600 bg-surface` + Nummer; offen `bg-neutral-100 text-muted`), Linie 2 px (`bg-brand-600` bis zum aktuellen Schritt, sonst `bg-neutral-200`), Label 13/500, optional Zeitstempel 12 muted. Verwendet für Kassenbuch-Vorgänge, öffentliche Leihstatusseite, öffentlichen Antragsstatus (nur bestätigter Status, siehe §8.15).

### 6.15 ProgressBar & Budget-Balken

`h-2 rounded-full bg-neutral-100`, Füllung `bg-brand-500`; ab 85 % `bg-warning-600`, über 100 % `bg-danger-600` mit überstehendem Teil schraffiert (`repeating-linear-gradient` 45°, 4 px). Optional Zeitmarke (lineare Jahresorientierung): 2 px breite, 12 px hohe Linie `bg-neutral-900/60` mit Tooltip „Zeitanteil 50 %“. Prozentwert daneben `text-xs tabular-nums`.

---

## 7. Zustände, Feedback & Mikro-Interaktionen

### 7.1 Pflichtzustände jeder interaktiven Komponente

default · hover · focus-visible · active · disabled · loading · error · (selected, falls auswählbar). Keine Komponente geht ohne diese Zustände in die Umsetzung.

### 7.2 Speichern & Autosave (`components/ui/SaveState.tsx`)

Einheitlicher Indikator für alle Autosave-Stellen (Karteneditor, Haushaltsplan, Finanz-/Board-Vorlagen, Startseiten-Einstellungen):

| Zustand | Darstellung |
|---|---|
| unverändert | nichts |
| ausstehend | `Circle` 8 px `text-warning-600` + „Nicht gespeichert“ 12 muted |
| speichert | `Loader2` 14 px spin + „Speichert…“ |
| gespeichert | `Check` 14 px `text-success-600` + „Gespeichert“, blendet nach 2 s auf 50 % Deckkraft aus |
| Fehler | `CircleAlert` `text-danger-600` + Fehlertext + Link-Button „Erneut versuchen“ |

Position: rechts im Card-Kopf bzw. im PageHeader-Meta. Pro Zeile (Haushaltsplan) als 16-px-Icon mit Tooltip. Die bestehende Logik (Entwurf erhalten bei Fehlern) bleibt.

### 7.3 Toasts (`components/ui/Toaster.tsx`, ohne neue Abhängigkeit)

- Für **bestätigende Rückmeldungen nach expliziten Aktionen**, die keine sichtbare Änderung an Ort und Stelle erzeugen (z. B. „Freigabe gespeichert“, „Link kopiert“, „Export wird erstellt“).
- Position unten rechts (Desktop) bzw. oben mittig (Mobil, über der BottomNav-freien Zone), `rounded-xl bg-neutral-900 text-white shadow-lg px-4 py-3 text-sm`, Icon in Tönung, Auto-Ausblenden 4 s, `role="status"`. Fehler bleiben, bis sie geschlossen werden (`role="alert"`).
- Fehler aus Formularen bleiben **zusätzlich** inline am Formular (bestehendes Verhalten, Tests prüfen `p.text-red-700` → die Klasse `text-red-700` wird als Alias erhalten, siehe §11.2).

### 7.4 Leer-, Lade- und Fehlerzustände

- **EmptyState** (`components/ui/EmptyState.tsx`): zentriert in der Fläche, Icon 24 px in 48-px-Kreis `bg-neutral-100 text-muted`, Titel 14/600, ein Satz 13 muted (erklärt, *wozu* der Bereich dient), eine Aktion (`secondary` oder `primary`, wenn es die Hauptaktion der Seite ist). Beispiele:
  - Boards: „Noch keine Boards“ · „Boards sammeln Anträge und Aufgaben in Spalten. Lege dein erstes Board an oder lass dir eines freigeben.“ · [Neues Board]
  - Kanban-Spalte leer: nur gestrichelte Fläche 64 px „Karten hierher ziehen“ (12 muted), sichtbar nur während eines Drag-Vorgangs; sonst leere Spalte ohne Text.
  - Gefilterte Ergebnisse leer: „Keine Karten für diese Auswahl“ + [Filter zurücksetzen].
- **Skeletons** statt Spinner in Inhalten: `bg-neutral-100 rounded-md`, Puls-Opazität 1 → .55 → 1 in 1,4 s (bei reduced motion statisch). Für `loading.tsx` von Board, Kassenbuch, Finanzen, Sitzung, Kartendetail jeweils ein Skeleton in der Form des Layouts.
- **Fehlerseiten** (`error.tsx`, `not-found.tsx`): EmptyState-Muster mit Icon `CircleAlert`/`FileQuestion`, Text in Produktsprache, Aktionen „Neu laden“ / „Zur Startseite“.

### 7.5 Live-Aktualisierung

Der Hinweis „Neue Änderungen verfügbar“ wird ein **schwebender Pill** unten mittig (`bottom-6`, mobil über der BottomNav): `rounded-full bg-neutral-900 text-white shadow-lg h-10 px-4 text-sm` mit `RefreshCw` und Button „Aktualisieren“ (`text-brand-200`). Eintritt `translateY(12px)` → 0, 260 ms. Logik (`LiveRefreshGuard`) unverändert. Optional: Verbindungszustand als 8-px-Punkt im PageHeader-Meta („Live“ success / „Offline“ neutral), nur auf Board und Kassenbuch.

### 7.6 Mikro-Interaktionen (abschließende Liste — nichts darüber hinaus)

1. **Kanban-Drag:** gegriffene Karte `shadow-md`, `rotate-[1deg]`, `ring-2 ring-brand-400`, Ursprungsplatz als gestrichelter Platzhalter (`border-2 border-dashed border-brand-300 bg-brand-50/50 rounded-lg`) statt `opacity-40`. Ziel-Spalte: `bg-brand-50/60 ring-1 ring-brand-200`. Ablegen: Karte rastet mit 180 ms `ease-out` ein.
2. **Zähler-Änderung** (Spaltenzähler, Sidebar-Pill): Zahl wechselt mit 120 ms vertikalem Slide (nur `transform`).
3. **Kopieren:** Icon `Copy` → `Check` (1,5 s).
4. **Tippwort-Treffer:** Check-Icon blendet ein, Bestätigungsknopf wird aktiv (Farbübergang 120 ms).
5. **Einstellungs-Navigation:** Sprung zur Section + kurzer Ring (1,2 s Ausblenden).
6. **Sidebar ein-/ausklappen:** Breite 260 ms, Labels blenden 120 ms verzögert ein.
7. **Akkordeon/`details`:** Chevron dreht 180 ms; Inhalt erscheint ohne Höhenanimation (native `<details>` — kein JS).
8. **Erfolgreiche Unterschrift / Anweisung / Sperre:** Stepper-Schritt füllt sich (Linie wächst 260 ms), Badge wechselt — **keine** Konfetti, kein Sound.

---

## 8. Redesign pro Hauptseite

Für jede Seite gilt: Template aus §5, Komponenten aus §6, bestehende Inhalte/Funktionen/Bezeichnungen bleiben. Aufgeführt sind die **verbindlichen Änderungen**.

### 8.1 Login (`/login`)

- Zweigeteilt ab `lg`: links (5/12) Fläche `bg-brand-800` („Royal Indigo“) mit dem weißen Orlina-Kompaktlogo (`orlina-logo-white.svg`) und einem Satz „Anträge, Sitzungen und Finanzen deines Gremiums an einem Ort.“ (18/500 weiß). Rechts zentrierte Anmelde-Card `max-w-sm`: „Anmelden“ (h1 24/600), Hinweistext 14 secondary, Button `primary lg` volle Breite „Mit SSO anmelden“ (bestehender Text bleibt, falls Tests ihn nutzen), Fehler als `Callout danger`. Mobil: nur die Card, Logo darüber.

### 8.2 Startseite (`/intern`)

- PageHeader: „Startseite“ + Meta „Guten Abend, {Vorname}“ (Tageszeit Berlin) · Aktionen: „Startseite anpassen“ (`ghost`, Icon `SlidersHorizontal`).
- **Neu: „Heute“-Panel** ganz oben (eine Card, keine Kennzahlenkacheln): Liste von **handlungsrelevanten** Zeilen, jede mit Icon, Satz, Anzahl und Link — nur Zeilen mit Wert > 0 werden gezeigt:
  - „{n} Aufgaben überfällig“ → Aufgaben (Filter überfällig)
  - „{n} Anweisungen warten auf deine Unterschrift“ → Kassenbuch
  - „{n} Buchungen ohne Buchungstag“ → Buchungstage-Seite
  - „Nächste Sitzung: {Titel}, {Datum} · Einreichungsfrist {Datum}“ → Sitzung
  - „{n} Anträge mit Sperrbestätigung ausstehend“ → Board
  Leer: „Alles erledigt. Keine offenen Punkte für heute.“ mit `CircleCheckBig` success. Daten nur aus bereits existierenden Abfragen bzw. reinen Leseabfragen.
- Nextcloud-Dauerfehler: `Callout danger` über allem (§6.9).
- Die vier konfigurierbaren Abschnitte bleiben (Aufgaben, Boards, Finanzübersichten, Inventare; Ein-/Ausblenden + Reihenfolge). „Startseite anpassen“ öffnet ein **Popover** statt einer eingeschobenen Card. Abschnittsüberschriften h2 18/600 mit „Alle anzeigen →“-Link (`link`) rechts statt eines Primär-Buttons; „Neues Board“/„Neues Inventar“ als `secondary sm` mit `Plus`.
- Kacheln: ResourceTile (§6.10), max. 6 pro Abschnitt, Rest über „Alle anzeigen“.

### 8.3 Meine Aufgaben (`/intern/aufgaben`, `TaskOverview`)

- Toolbar: Suche, FilterChips (Board, Priorität, Status, „Nur überfällig“), Gruppierung als SegmentedControl („Nach Board · Nach Termin · Nach Priorität“, sofern bestehende Präferenzen das abbilden; sonst nur vorhandene Optionen).
- Darstellung als **Liste**, nicht als Kartenraster: Gruppenkopf (Board-Name 14/600 + CountPill, einklappbar), Zeilen 48 px: Titel 14/500, darunter Board · Spalte als 12 muted; rechts MetaTags (Deadline, Sitzung), Prioritäts-Badge, AvatarStack. Überfällige Zeilen: Deadline-MetaTag in `danger`. Ausgeblendete Gruppen am Ende im Bereich „Ausgeblendet · {n}“ (bestehende Logik).

### 8.4 Boards-Übersicht (`/intern/boards`)

Übersichtsseite (§5.2). PageHeader „Boards“, Primär „Neues Board“. Toolbar: Suche (clientseitig über Namen/Beschreibung), Filter „Alle · Eigene · Antragsboards · Leihvorgänge“, Schalter „Reihenfolge ändern“. ResourceTiles.

### 8.5 Board / Kanban (`/intern/board/[id]`) — Herzstück

**Kopf (kompakt):**
- Titel 24/600 + Badges (`System-Board · Leihvorgänge` in warning, `Antragsboard` neutral). Beschreibung als Meta-Zeile (einzeilig, gekürzt, voller Text im Tooltip) + Mitgliederzahl + Live-Punkt.
- Aktionen: **Primär „Neue Karte“** (`Plus`). Sichtbare Icon-Buttons mit Tooltip: Statistik (`ChartColumn`), Archiv (`Archive`, nur wenn vorhanden), Papierkorb (`Trash2`), Einstellungen (`Settings`, nur mit Recht). Mobil: alles außer Neue Karte ins Mehr-Menü. Die zugänglichen Namen bleiben „Archiv“, „Statistik“, „Papierkorb“, „Einstellungen“/„Inventar-Einstellungen“.

**Sticky Toolbar** (eine Zeile ab `lg`, zweizeilig darunter):
- Links: SegmentedControl „Kanban · Liste · Tabelle · Kalender“ (Kalender nur bei aktivem Datumsfeld).
- Mitte: Suchfeld (Icon, 280 px, `Strg F`-Hinweis nicht nötig), FilterChips/Selects „Zugewiesen“, „Priorität“, Toggle-Chip „Nur überfällig“. Aktive Filter als FilterChips mit `X`; Link-Button „Filter zurücksetzen“ erscheint nur bei aktiven Filtern.
- Rechts: Trefferzähler „{n} von {m} Karten“ (12 muted) bei aktiven Filtern; in Tabelle zusätzlich Dichte-Schalter und „Spalten“.

**Spalten:**
- Breite 296 px, `rounded-xl bg-sunken p-2`, Abstand 12 px, Spaltenhöhe füllt Viewport (`h-[calc(100vh-12rem)]`), Karten scrollen **innerhalb** der Spalte (Kopf bleibt sichtbar). Horizontales Scrollen des Boards bleibt; zusätzlich Schatten-Kanten links/rechts, wenn weitere Spalten verborgen sind.
- **Spaltenkopf** 36 px: Name 14/600 `text-primary`, CountPill neutral, rechts **Spaltenmarker** als 16-px-Icons mit Tooltip — `CloudUpload` (Nextcloud-Archiv-Trigger), `Lock` (Sperrspalte), `CircleCheckBig` (Done), `Receipt` (Quittungsquelle/-ziel), `Banknote` (Zahlungsabschluss), `FilePlus2` (Nachreichung). Marker zeigen sofort, welche Spalten etwas auslösen — bisher nur in den Einstellungen sichtbar. Daten aus vorhandenen `board_statuses`-Flags und Board-Feldern.
- Bürokraft: unzulässige Zielspalten werden während des Ziehens auf 50 % Deckkraft gedimmt mit `not-allowed`-Cursor.

**Kanban-Karte:**

```
┌────────────────────────────────┐
│ A-0042_2026                 ⋮  │  ← Kennung mono 12 muted (falls Feld aktiv)
│ Grillabend am FB5              │  ← Titel 14/500, max. 3 Zeilen
│ Max Mustermann                 │  ← Antragsteller 13 secondary
│ [Nachgereicht] [Hoch]          │  ← Zustands-/Prioritäts-Badges
│ ⏱ 24.11.  📅 02.12.     ◉◉+1  │  ← MetaTags links, AvatarStack rechts
└────────────────────────────────┘
```

- `rounded-lg bg-surface border border-subtle shadow-xs p-3 space-y-2`, Hover `border-neutral-300 shadow-sm`. Klick öffnet Kartendetail (wie bisher).
- Reihenfolge der Inhalte fest: Kennung → Titel → Antragsteller/E-Mail → Badges → Meta-Zeile. Leere Bereiche entfallen ohne Lücken.
- **Zustand über Rahmen + Badge** (kein vollflächiges Einfärben mehr, kein Seitenstreifen):
  - Sperrbestätigung ausstehend: `border-danger-600 ring-1 ring-danger-600/30` + Badge `danger` „Sperrbestätigung ausstehend“ als erste Zeile (Text bleibt für Tests).
  - Nachgereicht: Badge `warning` „Nachgereicht“, Rahmen `border-warning-200`.
  - Gesperrt: `Lock`-Icon 14 px `text-locked-600` neben der Kennung + Tooltip „Dauerhaft gesperrt“.
- Datumsangaben in MetaTags als `TT.MM.` (Jahr nur, wenn ≠ aktuelles Jahr), voller Wert im Tooltip.
- Beträge (falls Feld aktiv) rechtsbündig in der Meta-Zeile, `tabular-nums`, 13/500.

**Liste:** Gruppen = Spalten als einklappbare Abschnitte mit Kopfzeile (Name + CountPill + Marker), Zeilen wie §8.3. **Tabelle:** §6.6, Status direkt als kompaktes Select in der Zelle. **Kalender:** Monatsraster mit 7 Spalten, Tageszelle min. 112 px, Karten als `h-6 rounded-md bg-brand-50 text-brand-800 text-xs px-1.5 truncate`-Chips, „+{n} weitere“-Link; Kopf mit Monat (h2), `ChevronLeft/Right`, „Heute“; Bereich „Ohne Datum“ als einklappbare Liste unter dem Raster.

**Neue Karte (Modal `md`):** Titel-Feld zuerst und fokussiert; SaveState im Kopf; Fußzeile „Verwerfen“ (`ghost`, löst Tippwort-Dialog aus) links, „Fertig“ (`primary`) rechts.

### 8.6 Kartendetail (`/intern/card/[id]`)

Detailseite (§5.5).

- **PageHeader:** Titel (inline editierbar bleibt im Feldbereich, nicht im Kopf) + Badges (Status-Pill der Spalte, Gesperrt/Sperre ausstehend, Nachgereicht, Herkunft „Feedback“). Meta: „{Board} · erstellt {Datum} · geändert {relative Zeit}“ + SaveState. Aktionen: „Status-Link kopieren“ (`secondary`, nur Schreibende, wie bisher), Mehr-Menü (Für eine Sitzung vorschlagen, Neue Anweisung erstellen, ZIP herunterladen, Karte löschen…).
- **Seitenleiste (ein Panel, Gruppen getrennt):**
  1. *Status*: Status-Select (bzw. Text für Lesende), darunter bei Antragsboards die **Sperr-Steuerung** (`CardLockControls`) als eigene Box `bg-locked-50 rounded-lg p-3` mit Erklärung und Button „Endgültig sperren“ (`primary`, `Lock`).
  2. *Personen*: Ersteller, Zugewiesen (AvatarStack + Bearbeiten).
  3. *Termine*: Deadline, Sitzung (`MeetingLinkSelect`), Anweisungs-/Überweisungsdatum (Altboards).
  4. *Herkunft*: Standort/Feedback-Bereich, Status-Link (kopierbar).
  5. *Kassenbuch*: verknüpfte Buchungen als kompakte Zeilen (Buchungsnummer mono, Betrag, Buchungstag).
  6. *Archiv*: Nextcloud-Zustand (Badge) + interner Link.
- **Hauptspalte:**
  1. **Felder** (Card): logische Gruppen mit Untertiteln 14/600 — *Antrag* (Titel, Antragsteller, E-Mail, Nummer, Priorität), *Beträge & Haushalt* (Beträge, Konto, Haushaltstitel, „Haushaltstitel einplanen“ als eigener Unterbereich mit Tabelle Betrag/Konto/Titel), *Beschluss* (Beschlussreferenz), *Notizen*. Nur aktivierte Felder. Lesende sehen eine DescriptionList.
  2. **Unterlagen** (Card): Dokument-Slots als **Slot-Liste** (Zeile je Slot: Icon `FileText`, Slot-Name 13 muted, Dateiname 14/500 als Link zum Viewer, Größe/Datum 12 muted, Aktionen Ersetzen/Löschen als `IconButton`; leerer Slot = kleine Dropzone-Zeile „Finanzantrag hochladen“). Darunter „Dateien“ mit Ordnern als aufklappbare Gruppen (`Folder`/`FolderOpen`), Mehrfach-Upload-Dropzone, Aktionen „Ordner anlegen“, „Alle als ZIP“.
  3. **Quittungen** (Card): eigene Liste mit Q-Nummern (mono), Upload-Dropzone.
  4. **Verlauf & Kommentare** (Card mit Tabs „Kommentare · Aktivität“, Kommentar-Tab Standard, CountPill): Kommentare als Thread (Avatar 32, Name 14/600, Zeit 12 muted, Text 14 `whitespace-pre-wrap`), Eingabefeld unten mit `AutoTextarea` und „Kommentieren“ (`primary sm`). Aktivität als vertikale Zeitleiste (Punkt 8 px + 1-px-Linie), Ereignis 14, Person · Zeit 12 muted, Vorher/Nachher aufklappbar als zweispaltige Mini-Tabelle (rot durchgestrichen → grün ist **nicht** erlaubt; stattdessen Spalten „Vorher“/„Nachher“ in neutral).
  5. **Gefahrenzone** (nur Schreibende): Card `tone=danger` mit „Karte löschen“.
- **Stand nach Überarbeitung:** `max-w-wide`, zweispaltig ab lg (Hauptspalte links mit einheitlichem `space-y-4`-Rhythmus: Antragsinformationen, Felder/Interne Felder zweispaltig, Einplanung, Anhänge, Quittungen, Kommentare, Aktivität mit Dateiprotokoll, Gefahrenzone | 20–22 rem kompakte Metadaten rechts: Status/Sitzung/Herkunft, Fassungen, Kassenbuch-Buchungen, Sperr-Steuerung; nicht sticky, damit Typeahead-Menüs nicht abgeschnitten werden). E-Mail-Adressen im Antragskopf nutzen ein zweispaltiges Metadatenraster (`sm:grid-cols-2`) mit Umbruchmöglichkeiten vor `@` und nach `.` statt `break-all`. Positionslisten mit Zusatzauswahlen je Zeile (Konto, Haushaltstitel, ggf. davon-Position bei mehreren davon-Einträgen) verwenden das Raster `[Nr | Inhalt | Betrag | Betrag]`, Auswahlen in der zweiten Zeile unter dem Inhalt; mobil Beträge als beschriftete Zeile. Ungespeicherte Mehrfachänderungen zeigen eine schwebende Speicherleiste (`sticky bottom-3`, Verwerfen/Speichern). Hinweise für Antragstellende (z. B. Quittungen nur je Haushaltstitel) als Callout `warning`.

### 8.7 Board-Unterseiten

- **Archiv / Papierkorb:** Tabellen (§6.6) mit Spalten Titel, gelöscht/archiviert am, von, Ablauf (Papierkorb: „noch {n} Tage“ als Badge, < 3 Tage `warning`), Aktionen „Wiederherstellen“ (`secondary sm`), „Endgültig löschen“ (`danger-outline sm`). Papierkorb mit Tabs „Gelöschte Karten · Gelöschte Dateien“.
- **Statistik:** zweispaltiges Raster aus Diagramm-Cards; horizontale Balken für Verteilungen (Spalte, Priorität, Zuständige) in `brand-500`, Kennzahlen als DescriptionList (nicht als Hero-Kacheln). Diagramme als einfache SVG/HTML-Balken, keine Chart-Bibliothek.
- **Einstellungen:** §5.4 mit der verbindlichen Gruppierung.

### 8.8 Sitzungen

**Übersicht `/intern/sitzungen`:** PageHeader „Sitzungsbereiche“, Primär „Sitzungsbereich anlegen“ (nur mit Recht). Je Bereich eine Card: Kopf (Name 16/600, Beschreibung 13 muted, Einstellungen-Icon), darunter **„Nächste Sitzung“-Zeile** mit **Datumsblock** (48×52 px, `rounded-lg border border-subtle`, Monat 11/600 brand, Tag 20/600) + Titel + Uhrzeit/Ort + Frist-Badge („Einreichung bis 28.11.“, `warning` wenn < 3 Tage). Darunter max. 3 weitere anstehende als einfache Zeilen, Link „Alle Sitzungen“. „Mein Themenspeicher“ als eigene Card rechts (ab `xl` zweispaltig `grid-cols-[1fr_22rem]`).

**Bereich `/intern/sitzungen/bereich/[id]`:** Tabs „Anstehend · Vergangen“, Sitzungen als Liste mit Datumsblock, Status-Pill (Geplant/Offen/„Abgeschlossen (Protokoll veröffentlicht)“).

**Sitzung `/intern/sitzungen/[id]`:**
- PageHeader: Titel, Status-Pill, Bereichsname als Meta. Aktionen: Primär abhängig von Rolle („TOP einreichen“ für Lesende innerhalb der Frist; „Vorschläge einplanen“-Anker für Schreibende), Mehr-Menü mit Exporten („Tagesordnung als PDF“, „Protokollvorlage als PDF“, „Protokollvorlage als Word“, „Antragsexport“), „Standard-TOPs übernehmen“, Einstellungen.
- **Fakten-Leiste** unter dem Header statt drei separater Boxen: eine Zeile `flex flex-wrap gap-x-8 gap-y-2` mit Icon + Wert (Beginn, Ort/Video, Sitzungsleitung, Einreichungsfrist) — 14, Label nur als Tooltip/`sr-only`.
- **Hauptspalte: Tagesordnung** (Tab „Tagesordnung“ Standard; weitere Tabs „Vorschläge {n}“, „Vertagt {n}“, „Zurückgezogen {n}“):
  - Bereichsbänder: „Begrüßung und Regularien“, „Öffentlicher Teil“, „Nicht öffentlicher Teil“ als Abschnittskopf (14/600 + CountPill + Summe der Dauer rechts, 12 muted), `border-b border-subtle`, sticky innerhalb der Agenda.
  - TOP-Zeile (Raster `grid-cols-[2.5rem_3.5rem_1fr_auto]`): Griff (`GripVertical`, nur bei Hover/Fokus sichtbar, für Schreibende) · Nummer (`1`, `1.1`, `I`, mono 13/500, rechtsbündig) · Titel 14/500 + Zeile darunter (Vortragende · Art · Dauer, 12 muted; Badges Vertraulich/Finanzanträge) · rechts Zeit (`18:15`, tabular, 13 muted) + Status-Select kompakt. Unter-TOPs eingerückt (Nummer-Spalte versetzt), dünnere Trennlinie.
  - Vertagte/zurückgezogene TOPs: Status-Pill `danger` + Titel in `text-secondary` (kein Durchstreichen).
  - „Sonstiges“ ohne Griff, immer letzter öffentlicher Eintrag (Logik besteht).
  - Haupt-TOPs mit Unter-TOPs haben links vom Titel einen Aufklapp-Pfeil (`ChevronRight`, aufgeklappt um 90° gedreht); eingeklappt zeigt die Meta-Zeile „· n Unter-TOPs ausgeblendet“ (klickbar). Über der Liste schaltet „Alle Unter-TOPs aus-/einblenden“ alle Gruppen. Standard ist aufgeklappt; der Zustand ist eine Anzeige-Vorliebe je Sitzung im Browser (`localStorage`), Zeiten und Ende zählen ausgeblendete Unter-TOPs weiter mit. Eigenständig dargestellte Unter-TOPs (Haupt-TOP nicht auf der Tagesordnung) klappen nicht weg.
  - Finanz-Unter-TOPs zeigen die Projektion kompakt: Antragsnummer (mono) · Antragsteller · Betrag rechts.
- **Seitenleiste:** „Rund um die Sitzung“ (Ergebnisprotokoll mit Upload/Version, Unterlagen, Links) und die Einreichungs-Box (`bg-brand-50 rounded-xl p-4`, wie bisher, Text bleibt).
- Mobil: Fakten-Leiste zweispaltig, Agenda-Zeilen zweizeilig (Nummer + Zeit oben, Titel darunter), Griff links bleibt.

**TOP-Detail `/intern/sitzungen/top/[id]`:** Detailseite: Hauptspalte Inhalt (Beschreibung, Beschlussvorschlag in `bg-neutral-50 rounded-lg p-4` mit fetter Abstimmungszeile-Vorschau, Ergebnisnotiz), Unterlagen, Kartenverknüpfungen (aufklappbar). Seitenleiste: Status, Bereich, Vortragende, Dauer, Verlauf (`TopicTrail` als Zeitleiste). Bearbeiten im Modal `lg` (wie bisher).
- **Stand nach Überarbeitung:** Tagesordnungszeile: Griff · Nummer (mono, darunter Startzeit) · Titel mit Klapp-Chevron bei Haupt-TOPs · eine Metazeile (Dauer, Art, Vortrag, Unterlagen, Vertraulich). Status-Pill nur bei abweichendem Status (Eingeplant ist Normalfall; Vertagt/Zurückgezogen rot). Zeilenaktionen: Statusauswahl (13 rem) plus quadratischer Icon-Button `Forward` „In andere Sitzung übernehmen“ (`aria-label`); fehlt er, hält ein 36-px-Platzhalter die Spalte. Mobil stehen die Aktionen in einer eigenen vollbreiten Zeile unter dem Inhalt. Abschnitte als eine umrandete, geteilte Liste je Bereich mit Überschrift, CountPill und Minuten. Sitzungsseite: Kopf mit Statuspill, vier Fakten (Termin, Ort, Leitung, Einreichungsfrist) und Aktionen in der Reihenfolge Standard-TOPs · Einstellungen · Primär „TOP anlegen“; Seitenleiste eine Karte mit Ergebnisprotokoll und Exporten (vollbreite, gleich große Buttons). TOP-Seite: Aktionen im Kopf, Seitenleiste mit Sitzung/Vortrag/Bereich, Verlauf und Gefahrenzone. Gestapelte Kopf- und Themenaktionen sind mobil gleich breit und einzeilig. Aufklappbereiche verwenden Plus-Icon (Anlegen) bzw. Chevron (Ein-/Ausklappen), keine Browser-Dreiecke. Die Tab-Leiste der Sitzung bricht um statt horizontal zu scrollen. Bereichskacheln zählen nur anstehende Sitzungen.

### 8.9 Finanzen

**Übersicht `/finanzen`:** ResourceTiles mit Metazeile „Plan {Summe} · ausgegeben {x} %“ + ProgressBar 4 px am Kachelfuß.

**Finanzansicht `/finanzen/[id]`:**
- PageHeader mit Aktionen „Exportieren“ (`secondary`, `Download`, öffnet bestehenden Exportdialog), „Antragsexport“, Mehr-Menü (Haushaltsplan bearbeiten, Einstellungen).
- **Budget-Leiste** (eine Card unter dem Header, kein Kachelraster): vier Werte nebeneinander als DescriptionList-Zeile — Plan Ausgaben · Live-Ausgaben · Tatsächliche Ausgaben · Verbleibend —, Werte 20/600 tabular, Labels 12 muted; darunter **ein** gestapelter Balken (tatsächlich `brand-600`, live zusätzlich `brand-300`, Rest `neutral-100`), Zeitmarke Jahresanteil. Einnahmen analog in einer zweiten Zeile, wenn vorhanden.
- Tabs (Unterstrich): Haushaltsplan · Live-Ausgaben · Tatsächliche Ausgaben · Antragsübersicht (+ weitere vorhandene Ansicht).
- **Ausgabenbaum (`ExpenseTree`)** als Tabelle: Spalten Titel (mono Code + Name), Plan, Ist, Rest, Auslastung (ProgressBar 80 px + %). Oberpunkte 14/600 mit `bg-neutral-50`, Unterpunkte eingerückt 24 px. Überschreitung: Rest in `text-danger-700`, Balken `danger`. Einnahmen/Ausgaben als getrennte Abschnitte mit Summenzeile.
- **Antragsübersicht:** Tabelle §6.6 (eine Zeile pro Antrag), Spalten Nummer (mono), Titel, Antragsteller, Haushaltstitel, genehmigt, gezahlt, max. offen; Zeilen ohne Board-Zugriff mit `EyeOff`-Hinweis „Nur Zahlungsdaten“.
- Hinweise (z. B. Kassenbuch-Verknüpfung) als `Callout info`.

**Haushaltsplan-Editor (`/finanzen/[id]/plan`, Vorlagen):** Tabelle mit Inline-Eingaben (Titel-Code mono 96 px, Bezeichnung flexibel, Betrag 140 px rechtsbündig), Zeilen-SaveState-Icon rechts, „Unterpunkt hinzufügen“ als `ghost sm` unter jedem Oberpunkt, Summen-Warnungen als `Callout warning` oben. Bestätigungsdialog vor Anzeige der Eingabefelder bleibt (Modal `sm`).
- **Haushaltsplan: Haushaltstitel und davon-Positionen.** davon-Positionen erscheinen eingerückt als „davon …“ ohne Titelnummer; ohne eigene Ausgaben zeigen Ausgegeben/Rest „—“ und keine Auslastung. Im Editor steht der aus davon-Beträgen summierte Ansatz in einem schreibgeschützten, abgesetzten Feld (`bg-sunken`, Label „Ansatz“ mit Hinweis „Summe der davon-Positionen“). Mobil steht die Bezeichnung in eigener Zeile, damit eingerückte davon-Zeilen nicht unter den Löschen-Button laufen.

### 8.10 Kassenbuch

**Kassenbuch `/intern/kassenbuch/[id]`:**
- PageHeader: Name + Badge Kalenderjahr („2026“, neutral). Aktionen: Primär „Buchung anlegen“; sekundär „Entwürfe {n}“ (CountPill, öffnet Modal `lg`); Mehr-Menü: Buchungstage nachtragen ({n}), Report, Exportieren, Einstellungen.
- **Arbeitskorb** (`components/cashbook/QueueTiles.tsx`, ersetzt die Aufklapp-Stapel): kompakte Kacheln (ab `xl` vier in einer Reihe) mit Titel, CountPill und Pfeil — „Zur Unterschrift vorgelegt“ · „Zur Unterschrift vorliegend“ · „Anweisung erteilt“ · „Erledigte Anweisungen“ (für Bürokraft „Noch zu erledigende Anweisungen“ · „Erledigte Anweisungen“, Logik unverändert). Ein Klick öffnet die Einträge in einem zentrierten In-App-Dialog wie „Entwürfe“. Einträge als Zeilen: Buchungs-/Antragsnummer (mono), Empfänger, Betrag rechts, Zustand-Badge, Alter („seit 3 Tagen“, 12 muted). Notfallmarkierte Einträge: Zeile `bg-danger-50`, Badge „Rücksprache erforderlich“ zuerst, Tab-CountPill in `danger`.
- **Hauptbuch** (LedgerTable, §6.6): Toolbar mit Text „Sortiert nach …“ links, rechts „Ansicht einstellen“ und Dichte. Spalten mono für Buchungsnummer/IBAN, Betrag rechts. Korrekturstände: Badge „Korrektur“ + Verweis „zu B-0003-2026“ (mono, Link). Summenzeile sticky unten (`sticky bottom-0 bg-neutral-50`).

**Vorgang `/intern/kassenbuch/vorgang/[id]`:** Detailseite.
- Oben (volle Breite unter dem PageHeader) **Stepper** mit den Phasen: Entwurf → Erste Unterschrift → Vorgelegt → Zweite Unterschrift → Angewiesen → Buchungstag → Erledigt (Büro). Jeder Schritt mit Person und Datum, soweit vorhanden. Korrekturbuchungen zeigen einen verkürzten Stepper (Gebucht → Buchungstag).
- Hauptspalte: „Zahlung“ (Betrag groß 24/600 tabular, Haushaltstitel, Empfänger, IBAN mono mit Kopieren, Bank, Verwendungszweck), „Bezug“ (Antrag/Geschäftsbedarf, Sitzung, Korrekturgrund), „Unterlagen“ (Liste wie Kartendetail, aktuelles Anweisungsformular hervorgehoben mit Badge „Aktuell“, Signaturstatus je Unterschrift als Zeile mit `PenLine` + Name + Ort/Datum + `success`-Badge „Signiert“), „Verlauf“ (Zeitleiste; Vorher/Nachher-Tabellen gemäß bestehender Regeln).
- Seitenleiste: nächste Aktion als **Aufgaben-Box** oben (`bg-brand-50 rounded-xl p-4`: „Du bist dran: zweite Unterschrift“ + Primär-Button „Signieren“), darunter Zuständigkeiten (Erste/zweite Person, Bürokraft), Nextcloud-Archivstatus, Gefahrenzone (Notfallmarkierung „Als falsch markieren“ als `danger-outline`).
- Buchungstag: DatePicker → Bestätigungsdialog (bestehend), Dialog zeigt Buchungsnummer (mono) und Datum groß.

**Buchung anlegen / Entwurf bearbeiten (`/neu`, `PaymentEditor`):** Formularseite `max-w-form`, Gruppen: *Art* (SegmentedControl „Antrag · Geschäftsbedarf“), *Bezug* (Antrag-Select bzw. Nummernvorschau), *Quittungen* (ReceiptPicker als Checkliste mit fester Checkbox-Spalte, Dateiname, „Ansehen“-`ghost sm`; Zähler „{a} verfügbar · {s} ausgewählt“ als 13 muted), *Zahlung* (Betrag, Haushaltstitel-Select mit Suche, Kontoinhaber, IBAN mono mit Live-Prüfung ✓/✕, Bank, Verwendungszweck mit Live-Vorschau in `bg-neutral-50` Box), *Sitzung* (optional). Fußzeile sticky: „Abbrechen“ · „Entwurf speichern“ (`primary`).

**Buchungstage `/buchungstage`:** Tabelle mit Inline-DatePicker je Zeile und Zeilenaktion „Buchungstag speichern…“ (öffnet Bestätigung). Kopfhinweis `Callout info` zum Kalenderjahr.

**Report `/report`:** Zweispaltig ab `lg`: links Konfiguration (Zeitraum: SegmentedControl Monat/Jahr + Monatsauswahl; HHP-Auswahl; **Module als sortierbare Liste** mit Switch, Griff, Modulname 14/500, Beschreibung 12 muted), rechts **Gliederungsvorschau**: eine papierartige Fläche (`bg-surface border shadow-sm rounded-lg aspect-[1/1.414] max-w-sm`) mit dem Inhaltsverzeichnis des zu erzeugenden PDFs (Deckblatt, Inhalt, Module in gewählter Reihenfolge) — spiegelt §9.5. Primär „PDF erstellen“ unter der Konfiguration.

**Einstellungen:** §5.4; Gruppen: Allgemein (Name, Jahr) · Rollen (Sprecher/in, Finanzreferent/in, Bürokraft) · Nummern (Buchungs-, Geschäftsbedarfsnummer mit Live-Vorschau als mono-Chip) · Anweisungsformular (Vorlage, Feldzuordnung, Verwendungszweck) · Quellen (Antragsboards, Haushaltstitel-Katalog) · Zugriff (Freigaben) · Integrationen (Nextcloud) · Gefahrenzone (nur Admin, siehe Fachkonzept).
- **Vorgang (`/intern/kassenbuch/vorgang/[id]`):** Kopf mit Buchungsnummer (sonst Antrags-/Geschäftsbedarfsnummer) und Status-Pills (Entwurf/Vorgelegt/Angewiesen bzw. Gebucht, Korrektur, Originalstand, Geschäftsbedarf, rot „Rücksprache erforderlich“). Eine offene Notfallmarkierung erscheint als roter Hinweis oberhalb des Steppers. Der Stepper zeigt je Schritt Person und Datum (Korrekturen: Gebucht → Buchungstag), mobil als kompakte Fortschrittsleiste. Hauptspalte: „Zahlung“ (Betrag groß und tabellarisch, Haushaltstitel, Buchungstag, dann Kontoinhaber, gruppierte IBAN mit Kopierknopf, Bank, Verwendungszweck), „Bezug“ (Antrag/Geschäftsbedarf, Kassenbuch, Korrekturkette, Sitzung), „Unterlagen“ gruppiert nach Anweisungsformular (nur der jüngste Stand „Aktuell“), Buchungsbeleg, Antrag und Bescheid, Quittungen, Ergebnisprotokoll und weitere; frühere Stände eingeklappt; „Aktivitätsverlauf“ mit aufklappbaren Vorher-/Nachher-Tabellen. Seitenleiste (mobil oben): Box „Nächster Schritt“ mit genau einer Hauptaktion und gruppierten Nebenaktionen, darunter „Beteiligte“, Beleg-/Archivstatus und die Gefahrenzone „Notfall“. Korrekturbuchungen entstehen in einem zweistufigen Dialog (Bearbeiten, dann Prüfen mit BESTÄTIGEN).

### 8.11 Inventar

**Übersicht:** ResourceTiles; zusätzlich Link-Kachel „Gesamtinventar“ (Anlagenverzeichnis) als `secondary`-Button im PageHeader statt als Kachel.

**Inventarliste `/intern/inventar/[id]`:** Arbeitsfläche. Toolbar: Suche, Filter Kategorie/Standort/Verfügbarkeit als Selects, SegmentedControl „Gegenstände · Leihvorgänge“ (falls bestehende Ansicht so getrennt; sonst Tabs). Tabelle: Bezeichnung (14/500 + Gruppe 12 muted), Inv.-Nr. (mono), Kategorie (Badges neutral), Standort, Verfügbarkeit (Badge mit „A von B“ tabular), Aktuell bei/Frist. Primär „Gegenstand hinzufügen“. Laufende Leihvorgänge als zweite Card unterhalb mit Stepper-Mini (Punktreihe 7 Stufen) je Vorgang.

**Gegenstand:** Detailseite; Hauptspalte: Angaben (DescriptionList), Leihvorgänge (Liste), Mängel (offene zuerst, `warning`-Badge „offen“), Dateien (Liste, append-only — keine Löschen-Icons außer gemäß Fachkonzept mit Tippwort). Seitenleiste: Zustand, Verfügbarkeit, Standort, Preis/Kaufdatum (falls sichtbar).

**Leihvorgang:** Stepper (Eingegangen → … → Zurückgegeben, aus Spalten abgeleitet) oben, darunter Entleiher, Zeitraum, Stücke (Tabelle mit Menge), Vertrag, Hinweis für Entleiher.

**Gegenstand anlegen/bearbeiten (`ItemFormModal`):** Modal `max-w-4xl` mit festem Raster; Abschnitte Allgemein · Einordnung · Zustand & Ausleihe · Kauf · Notizen als leise Untertitel (11/600 uppercase muted) mit Trennlinie statt verschachtelter Boxen. Kurze Felder (Stückzahl, Preis, Kaufdatum, Zustand) schmal, Bezeichnung und Notizen breit. „+ Neu“ für Obergruppe, Kategorie und Standort als dezenter Textlink rechts neben der Beschriftung. „Entleihbar“ als Schalter mit Erläuterung, Kaufdatum über den `DatePicker`. Fuß sticky: „Löschen“ links (nur beim Bearbeiten), „Abbrechen“ und Primäraktion rechts.

### 8.12 Vorlagen (`/vorlagen/*`)

Einstellungs-Layout mit Navigation „Board-Vorlagen · Finanz-Vorlagen · Sitzungsbereichsvorlagen“ (ersetzt `VorlagenTabs`). Listen als Tabelle (Name, Spalten/Positionen/TOPs als Anzahl, zuletzt geändert, Aktionen Duplizieren/Umbenennen/Löschen im Zeilen-Menü). Editor-Seiten: sortierbare Listen mit `GripVertical`, Inline-Umbenennen, Autosave mit SaveState.

### 8.13 Konto (`/intern/konto`, `/verbindungen`)

Einstellungs-Layout, Navigation: Profil · Signatur (Zertifikat + Unterschriftsbild) · API-Tokens · Verbindungen (MCP). Profil: Avatar 64 px mit „Bild ändern/entfernen“, SSO-Werte als DescriptionList mit Hinweis „Wird im SSO gepflegt“ (`Callout info`) und „Profil neu abgleichen“ (`secondary`). Zertifikat: Status-Card (Inhaber, gültig bis — `warning`-Badge wenn < 30 Tage, `danger` wenn abgelaufen). Tokens: Tabelle; neu erzeugter Token einmalig in einer `bg-neutral-50`-Box mit mono Text + Kopieren und `Callout warning` „Nur jetzt sichtbar“.

### 8.14 Administration (`/admin/*`)

- Layout §4.3. **Übersicht** `/admin`: keine Kachelwand. Stattdessen drei Abschnitte:
  1. *Handlungsbedarf* (Liste, nur bei Werten > 0): „{n} fehlgeschlagene E-Mails“, „Papierkorb: {n} Einträge laufen in < 3 Tagen ab“, „Standorte mit unvollständigem Routing“, „SMTP deaktiviert“ (info).
  2. *Bestand* als DescriptionList in zwei Spalten: Nutzer (aktiv/deaktiviert), Gruppen, Boards, Antragsboards, Finanzboards, Kassenbücher, Inventare — jeweils mit Link.
  3. *Öffentliche Formulare*: aktives Antragsformular-Modul (Badge „Standorte aktiv“ / „Finanzanträge aktiv“ / „Keines aktiv“ in `warning`), Anzahl aktiver Standorte/Umfragen.
- **Nutzer:** Tabelle (Avatar + Name/Benutzername, Rolle als Badge, Status aktiv/deaktiviert, letzte Anmeldung falls vorhanden), Zeilenmenü: Rolle ändern…, Deaktivieren… (Tippwort-Dialoge bestehen).
- **Standorte / Finanzanträge-Formular / Umfragen:** Modulschalter oben als Card „Formularmodul“ mit Zustand groß (Badge) und Button „Aktivieren…/Deaktivieren…“. Darunter Liste der Einträge als Zeilen: Name, Ziel („Board › Spalte“ mit `ChevronRight`), Switch „aktiv“, Warn-Icon bei fehlenden Pflichtfeldern (Tooltip mit Feldnamen + Link). „Empfangsbestätigung gestalten“ bleibt zugeklappt.
- **Papierkorb:** Tabelle mit Typ-Icon, Name, gelöscht von/am, Ablauf-Badge, Aktionen.

### 8.15 Öffentliche Seiten

**Antrag stellen `/`:**
- Kopf: h1 Display 30/600 „Antrag einreichen“, Einleitung 16 secondary `max-w-prose`.
- „Wichtige Dokumente“ **vor** dem Formular als kompakte Card mit Datei-Zeilen (`FileText`, Name, Größe, `Download`).
- Formular-Gruppen: **1 Standort** (Radio-Karten statt Select bei ≤ 6 Standorten: je `rounded-lg border p-3`, ausgewählt `border-brand-600 bg-brand-50 ring-1 ring-brand-600`) · **2 Angaben** (Antragsgegenstand, Antragsteller, E-Mail mit Hilfetext „Nur intern sichtbar“) · **3 Unterlagen** (Dropzones je Slot, Pflicht-Slots zuerst, „optional“ markiert) · **4 Absenden** (Datenschutzhinweis 13 muted, Button `primary lg`). Die Nummerierung trägt hier Information (Reihenfolge), daher erlaubt.
- **Erfolgszustand:** eigene Card `border-success-200`: Icon `CircleCheckBig` 32 px success, „Dein Antrag ist eingegangen“ (h2), dann die **Status-Link-Box** (`StatusLinkBox`): Link in `bg-neutral-50 rounded-lg p-3 font-mono text-small break-all` + „Link kopieren“ (`secondary`) + „Eingangsbestätigung (PDF)“ (`primary`, `Download`), darunter `Callout warning` „Bitte speichere diesen Link …“.

**Statusseite `/status/[token]`:**
- Hero-Card: Antragsgegenstand (h1 24/600), darunter **aktueller Status als große Status-Pill** (h-8, 14/600, brand), „Zuletzt geändert {Datum}“ 13 muted; genehmigter Betrag (falls vorhanden) als DescriptionList-Zeile. Labels in Satzschreibung (keine Versalien).
- Hinweis des Gremiums (`borrower_note`-Pendant/Nachreichungshinweis) als `Callout warning` mit Titel.
- Danach Cards: „Dokumente“ (Datei-Zeilen mit Viewer-Link), „Unterlagen nachreichen“ (Zweck-Erklärung + Dropzone + UploadQueue + Einreichen-Button), „Quittungen einreichen“ (eigene Card, `Receipt`-Icon), „Dateien einreichen“. Jede Aktion benennt ihren Zweck im Titel. Gesperrte Uploads: Card mit `Lock`-Icon und Erklärung statt ausgeblendeter Bereiche.

**Feedback `/feedback` + Status:** wie Antrag, ohne Unterlagen-Gruppe; Textarea mit Zeichenzähler (12 muted, rechts unten).

**Inventar öffentlich `/inventar`, `/inventar/[id]`:** Liste der Inventare als ResourceTiles; Inventarliste mit Suche + Kategorie-FilterChips, Gegenstände als **Zeilen** (Bezeichnung, Kategorie-Badges, Verfügbarkeit-Badge „3 von 10 verfügbar“ / „entliehen bis 02.12.“) mit Mengenauswahl (Stepper-Input −/+) und Sammelkorb-Leiste sticky unten („{n} Gegenstände ausgewählt · Anfrage stellen“, `primary`). Anfrageformular und Status mit Stepper (§6.14).

### 8.16 PDF-Viewer/-Editor (`PdfViewerModal`, `PdfEditor`)

- Modal `full`, dunkle Bühne `bg-neutral-800` für Seiten (Seiten `shadow-lg` auf der Bühne), Toolbar oben `bg-surface border-b h-14`: Dateiname (14/500, gekürzt), Seitenanzeige „3 / 12“ (tabular), Zoom (−/Prozent/+), Werkzeuge als SegmentedControl („Ansehen · Text · Felder · Signieren“, nur erlaubte), rechts „Speichern…“ (`primary`, öffnet Auswahl „Als neue Datei · Original ersetzen“) und Schließen.
- Feld-Seitenpanel rechts 320 px, `bg-surface border-l`, Felder als Formular (§6.3). Ungespeicherte Änderungen: SaveState „Nicht gespeichert“ in der Toolbar + bestehender Verwerfen-Dialog.
- Sign-only-Modus (Kassenbuch, Antragsbescheid): Werkzeuge nur „Ansehen · Signieren“, Hinweisleiste `Callout info` unter der Toolbar. In von Orlina erzeugten Formularen erscheinen vorgesehene Unterschriftsbereiche direkt auf der Seite als anklickbare, gestrichelte Ein-Klick-Signaturfelder (`border-dashed border-brand-500/80 bg-brand-50/45`) für einheitliche Signaturgrößen; über den „Signieren“-Button bleibt das freie Aufziehen jederzeit als Ausweichweg verfügbar.

---

## 9. PDF- & Report-Design

### 9.1 Ziel

Alle erzeugten Dokumente teilen **ein** Dokumentsystem („Orlina-Dokument“), das typografisch zur App passt, nüchtern-amtlich wirkt, gut druckt (Schwarzweiß-tauglich) und Umlaute sowie Sonderzeichen korrekt darstellt. Inhalte, Reihenfolgen, Pflichtangaben und Zugriffsregeln aus `CLAUDE.md` bleiben unverändert — nur die Gestaltung ändert sich.

### 9.2 Technische Grundlage (verbindlich)

- Neues Modul **`lib/pdf-design/`** mit: `tokens.ts` (Farben, Maße, Schriftgrößen), `fonts.ts` (Laden/Einbetten), `layout.ts` (Seitenrahmen, Kopf/Fuß, Umbruch, Textfluss), `blocks.ts` (Überschriften, Absätze, Faktenraster, Tabelle, Callout, Balken, Signaturzeile, Verzeichnis). Alle Generatoren (`lib/pdf.ts`, `lib/export.ts`, `lib/reports/pdf.ts`, `lib/meetings/pdf.ts`, `lib/meetings/agenda-pdf.ts`, `lib/cashbook/documents.ts`, Antragsexport-Deckblätter) verwenden dieses Modul.
- **Schrift:** IBM Plex Sans (Regular, Medium, SemiBold, Bold) und IBM Plex Mono (Regular) als TTF unter `lib/pdf-design/fonts/` einbetten mit **`@pdf-lib/fontkit`** (neue Abhängigkeit, MIT) und `subset: true`. Damit entfallen `winAnsiSafe`/`pdfSafe`-Ersetzungen für Satzzeichen („ “ – … €) — echte deutsche Anführungszeichen „…“, Gedankenstriche und das Euro-Zeichen werden korrekt gesetzt. Nur Zeichen ohne Glyphe (Emoji) werden ersetzt. Fallback auf Helvetica, falls das Laden fehlschlägt (mit unveränderter WinAnsi-Bereinigung).
- **Ausgenommen:** `lib/pdf-edit.ts`, `lib/sign.ts`, `lib/pdf-incremental.ts`, `lib/pdf-widget-compat.ts` und das Kassenbuch-Anweisungsformular (Formularfelder, Signatur-Appearance) — **keine Änderung**, Signatur-Bytes müssen identisch bleiben.
- Seitenformate der Tabellenexporte (A4 hoch ≤ 4 Spalten, A4 quer 5–6, A3 quer ≥ 7) bleiben.

### 9.3 PDF-Tokens

Quelle: `PDF_COLORS` in `lib/pdf-render/document.ts` (Chromium-CSS und `pdfRgb()` für die pdf-lib-Ausweichrenderer).

| Token | Wert |
|---|---|
| Seite | A4 595,28 × 841,89 pt; Tabellenexporte A4 hoch ≤ 4 Spalten, A4 quer 5–6, A3 quer ≥ 7 |
| Ränder (Chromium) | links/rechts **18 mm** in allen Dokumenten; Briefe (Empfangsbestätigung, Antragsportal, Entwurfslink) und Tagesordnung oben 18 / unten 20 mm; Seiten mit laufendem Kopf oben 24 mm (Exporte mit Auswahl-Kopfzeile ab Seite 2: 30 mm, `@page:first` 24 mm), unten 20 mm |
| Ränder (pdf-lib-Ausweichweg) | **51 pt** links/rechts in Reports, Exporten, Sitzungsdokumenten, Tagesordnung und Empfangsbestätigung |
| Laufender Kopf | Oberkante 9 mm, Linie ≈ 15,7 mm vom Seitenrand (Chromium-Vorlage und gestempelte Seiten gleich) |
| Laufender Fuß | Linie ≈ 14 mm über der Unterkante (`FOOTER_LIFT_MM = 3` für Chromium-Fußvorlagen); Ausweichweg Linie y = 48 pt, Text y = 30 pt |
| Tinte / sekundär / gedämpft | `#171411` / `#4a4742` / `#64615b` |
| Linien | stark `#c6c2bb` (0,75 pt), Linie `#d9d6d0` (0,5 pt), Haarlinie `#e6e4df` (0,5 pt) |
| Flächen | Papier `#f6f6f3`, Zeile hervorgehoben `#f9f9f7`, Tabellenkopf `#f1f0ec`, vertieft `#eeede9` |
| Akzent | `#204ec4` (Orlina-Blau), hell `#dbe8fe`, Hauch `#eef4ff`, Tinte `#162f7a` |
| Gefahr | `#c8322b` (Hauch `#fef3f2`, Rahmen `#fccac7`, Tinte `#87201b`) |
| Warnung | `#c26f0a` (Hauch `#fef9ec`, Rahmen `#fadc95`, Tinte `#7e430f`) |
| Erfolg | `#0e7c56` (Hauch `#edf8f3`, Rahmen `#a8e0c7`, Tinte `#0b4f38`) |
| Radius | Karten, Callouts, Faktenraster 6 pt; Chips vollrund |

| Schriftrolle (IBM Plex Sans) | Größe / Zeilenhöhe | Schnitt |
|---|---|---|
| Deckblatt-Titel (Report) | 28 pt | Bold |
| Abschnittsdeckblatt-Titel | 22 pt | Bold |
| Dokumenttitel H1 (alle übrigen Dokumente, Beleg, Verzeichnis, Diagramm, Brief) | **20 pt / 1,25**, −0,022 em | Bold |
| Abschnitt H2 | 12,5 pt / 1,38 | Bold |
| Unterabschnitt H3 | 10,5 pt / 1,4 | SemiBold |
| Fließtext | 9,5 pt / 1,47 | Regular |
| Lede/Untertitel | 10,5 pt | Regular, sekundär |
| Tabelle | 8,5 pt / 1,4; Kopf 7,5 pt | Regular; Kopf Medium, sekundär |
| Faktenlabel | 7,5 pt | Medium, gedämpft |
| Faktenwert | 10 pt (Infoblock 9,5 pt) | Regular |
| Große Beträge (Kennzahlen, Belegleiste) | 18 pt (Faktenraster 15 pt) | Bold, `tabular-nums` |
| Eyebrow (Auswahl-, Inhalts-, Listenköpfe) | 7 pt, Versalien, +0,08 em | SemiBold, sekundär |
| Kopf/Fuß | 7–8 pt | Kopf: Organisation SemiBold Tinte, Dokumentart gedämpft; Fuß gedämpft |

### 9.4 Seitenrahmen (alle generierten Seiten)

- **Kopf:** links Orlina-Signet bzw. Organisationsname (8 pt **SemiBold**, Tinte), rechts Dokumentart (7–7,5 pt gedämpft), darunter 0,5-pt-Linie mit 2,5 mm Abstand. Chromium-Kopfvorlage (`headerTemplate`) und gestempelter Kopf zusammengesetzter PDFs (`stampRunningElements`) liegen auf derselben Höhe. Optionale zweite Kopfzeile (Exportauswahl) nur auf Folgeseiten.
- **Fuß:** links Dokumenttitel (gekürzt), Mitte „Erstellt am …“ (wo vorhanden), rechts **„Seite X von Y“** — in allen Dokumenten und beiden Renderwegen; 0,5-pt-Linie darüber.
- Angehängte Original-PDFs bleiben unverändert; Lesezeichen-Struktur wie in §9.5.
- **Ausweichweg (pdf-lib):** gleiche Geometrie mit 51 pt Rand: Kopf „Orlina“ bzw. Gremium 10 pt fett links, Dokumentart 7,5 pt gedämpft in Versalien rechts, Linie 10 pt darunter; Fuß Linie y = 48, Text y = 30 (8 pt gedämpft, „Seite X von Y“). Titel 20 pt; Report-Deckblatt 28 pt, Abschnittsdeckblätter 22 pt. Faktenlisten (Beleg, Antragsübersicht) als **eine** weiße Karte mit Haarlinienrahmen und Haarlinien zwischen den Zeilen (Label 8,5 gedämpft, Wert 10) statt Einzelkästen; der Buchungsbeleg passt auf eine Seite.

#### Gemeinsame PDF-Bausteine (`BASE_CSS`)

- `.letterhead` — Briefkopf: Organisation 13 pt Bold links, Logo rechts (max. 39 × 18 mm), 10 pt Abstand, 0,5-pt-Linie.
- `.doc-top` — Titelzeile der Briefe: Raster `1fr 64 mm`, 18 pt Spaltenabstand, 20 pt Abstand zum Briefkopf; rechts der `.infoblock card paper` (Labels 7,5 Medium gedämpft, Werte 9,5; Chips weiß).
- `.eyebrow` — kleine Versalien-Überschrift für Exportauswahl, „Inhaltsübersicht“ und „Enthält … Einträge“.
- `.card` (weiß, Haarlinie, 6 pt) / `.card.paper`; `.callout.info|warning|danger|success` (Fläche Hauch, Rahmen, Text Tinte der Tonfarbe).
- `.chip` 7,5 pt Medium, Varianten info/success/warning in der Tinte der Tonfarbe; **`.chip.danger` in der Gefahrfarbe `#c8322b`, Gewicht 500** (z. B. „Vertagt“, „Zurückgezogen“, „Abgelehnt“).
- `factsHtml(rows, {mono, mutedValues})` — Faktenliste; Platzhalterwerte wie „Nicht freigegeben“ werden gedämpft gesetzt.
- Tabellen `table.data`: Kopf Tabellenkopf-Fläche, Haarlinien, `top` SemiBold auf hervorgehobener Fläche, `sub` eingerückt, `section` Bold mit starker Linie, `total` SemiBold mit 1-pt-Linie darüber und doppelter Linie darunter; negative Beträge in Gefahrrot.

### 9.5 Kassenbuch-Report (`lib/reports/pdf.ts`, `lib/cashbook/report.ts`)

Reihenfolge (Module frei sortierbar wie bisher):

1. **Deckblatt:** obere Hälfte frei; ab 45 % Seitenhöhe: Kassenbuchname (28 SemiBold), Zeitraum („Monatsbericht März 2026“ / „Jahresbericht 2026“, 14 sekundär), 24 pt Abstand, **Faktenraster 2×2** in feinen Rahmen (`#D5DBE3`, Fläche dezent): „Ausgaben im Zeitraum“, „Buchungen“, „davon Korrekturen“, „ohne Buchungstag“ — Werte 16 SemiBold tabular. Unten: „Erstellt von {Name} am {Datum}“ 8 gedämpft. Kein Deko-Akzentbalken.
2. **Inhaltsverzeichnis (neu):** Titel „Inhalt“, Einträge = Module und deren Unterpunkte (Vorgänge, Protokolle) mit Punktführung und rechtsbündiger Seitenzahl; Einträge sind klickbare interne Links. Technisch: nach dem Aufbau aller Seiten in `finish()` mit `insertPage(1, …)` einfügen und alle Seitenverweise/Lesezeichen um die Zahl der Verzeichnisseiten verschieben.
3. **Abschnitts-Deckblätter** (Fachvorgabe „jeder Abschnitt hat ein Deckblatt“) werden **informativ**: Abschnittsnummer klein (9 gedämpft, „Abschnitt 2“), Titel (22 SemiBold), Beschreibung des Umfangs (9,5), darauf eine **Liste der enthaltenen Einträge** (z. B. alle Buchungsvorgänge mit Nummer, Empfänger, Betrag, Seite) im Tabellenstil. Damit ist keine Seite leer.
4. **Buchungstabelle:** Tabellenblock §9.7, Hinweise zu undatierten Buchungen als Callout-Block (Fläche Warnung hell `#FFFBEB`, Rahmen `#FDE68A`, Text `#92400E`, 0,5 pt) am Tabellenende.
5. **Ausgaben je Haushaltstitel / HHP-Stand (Diagramme):** horizontale Balken: Label-Spalte 40 % (Titelcode mono + Name, max. 2 Zeilen), Balkenspalte 44 % (Spur `#EDF0F4`, Füllung `#2858C4`, Höhe 7 pt), Wertspalte 16 % rechtsbündig tabular. Überschreitung: Füllung `#B91C1C`, Wert fett + „(+12 %)“. Zeitmarke als gestrichelte Linie (0,75 pt, `#4C5767`, Strich 2/2) über alle Balken mit Beschriftung oben „Zeitanteil 50 %“ (7,5 gedämpft). Unter dem Diagramm Legende und die bestehende Erläuterung „lineare Orientierung“.
6. **Buchungsvorgänge:** je Vorgang zuerst der **Buchungsbeleg** (§9.6), dann die Unterlagen.
7. **Ergebnisprotokolle:** Originalseiten bleiben unverändert (es wird nichts auf sie gedruckt). Enthält der Abschnitt mehr als ein Protokoll, erhält jedes eine kompakte Vorschaltseite (Sitzungstitel H1, Datum, Protokollversion, Seitenzahl im Original); bei genau einem Protokoll genügt der Eintrag im Abschnitts-Deckblatt.

### 9.6 Buchungsbeleg (`lib/cashbook/documents.ts`)

```
┌──────────────────────────────────────────────────────────────┐
│ [Logo] Kassenbuch AStA 2026            Buchungsbeleg          │
│──────────────────────────────────────────────────────────────│
│ Buchungsbeleg                              B-0042-2026-KÖT   │ ← H1 + Nummer mono 14 rechts
│ Buchungstag 14.03.2026 · Anweisung 12.03.2026                │
│                                                              │
│ ┌────────────────────────────┐                               │
│ │ Betrag          1.250,00 € │  ← Box Fläche dezent, Wert 20 SemiBold
│ │ Haushaltstitel  1200 Veran…│                               │
│ └────────────────────────────┘                               │
│ Zahlung                                                      │ ← H2 + Linie
│   Empfänger        Max Mustermann                            │
│   IBAN             DE89 3704 0044 0532 0130 00               │ ← mono
│   Bank / Zweck …                                             │
│ Bezug                                                        │
│   Antrag  A-0017_2026 · Sitzung 05.03.2026 …                 │
│ Unterschriften                                               │
│   1  Erika Muster (Sprecherin)   Kiel, 11.03.2026   ✓ signiert│
│   2  Max Beispiel (Finanzref.)   Kiel, 12.03.2026   ✓ signiert│
│ Unterlagen                                                   │
│   • A-0017_2026_Anweisung.pdf  • Q1.pdf  • Protokoll v2.pdf  │
│ [Korrektur-Hinweis, falls zutreffend: Box Warnung]           │
└──────────────────────────────────────────────────────────────┘
```

- Faktenraster zweispaltig: Label-Spalte 120 pt (7,5 Medium gedämpft), Wert-Spalte Rest (10 Regular). Keine Flächen hinter jeder Zeile mehr (bisher grauer Kasten je Fakt), sondern Haarlinien zwischen Gruppen.
- Korrekturbuchungen: Callout-Block Warnung oben „Korrektur zu B-0003-2026 · Grund: …“.
- Signaturzeilen: „✓“ wird als gezeichnetes Häkchen (Pfad) in Erfolgsgrün gesetzt, nicht als Glyphe.

### 9.7 Tabellenexporte (`lib/export.ts`: Finanzen, Kassenbuch)

- Kopfblock erste Seite: Dokumenttitel H1, Untertitel 10 sekundär, darunter **Auswahlzeile** als Faktenraster in einer Zeile mit vier Spalten: „Filter“, „Sortierung“, „Zeilen“, „Spalten“ (Werte 8,5, mehrzeilig erlaubt), Fläche dezent, 0,5-pt-Rahmen. Folgeseiten wiederholen eine **einzeilige** Kurzfassung (7,5 gedämpft) + Tabellenkopf.
- Tabellenkopf: Fläche `#EDF0F4`, Text 7,5 Medium sekundär, Höhe ≥ 20 pt, linksbündig (Beträge rechtsbündig), keine Versalien.
- Zeilen: 0,5-pt-Haarlinie unten, **kein** Zebra mehr (stattdessen Haarlinien — druckt sauberer). Zellabstand 6 pt horizontal, 5 pt vertikal.
- `top`-Zeilen (Oberpunkte): SemiBold, Fläche dezent. `sub`-Zeilen: Einzug 12 pt. `section`: H3-Stil mit 12 pt Abstand darüber, Linie Akzent 0,75 pt darunter. `total`: SemiBold, Linie 1 pt Tinte darüber, doppelte Haarlinie darunter (buchhalterischer Abschluss).
- Beträge: tabular (Plex hat tabellarische Ziffern via Fontkit-Feature `tnum`; falls Feature nicht anwendbar, rechtsbündig per Breitenmessung — wie bisher), negative Werte mit echtem Minuszeichen in Gefahrrot.
- Lange Freitexte als Detailtext unter der Zeile (bestehende Regel) mit Label „Verwendungszweck:“ 7,5 Medium.
- Hinweis bei gefilterten Summen (bestehend) als Callout-Block Info.
- Die Auswahlkarte (Eyebrow „EXPORTAUSWAHL“, Kriterien in Spalten, Hinweise als Callout Info) steht auf der ersten Seite; die einzeilige Kurzfassung erscheint als zweite Kopfzeile **nur auf Folgeseiten**. Ohne Kriterien entfällt die Karte um den Hinweis (`.xsel.bare`), die Eyebrow bleibt.
- Ausweichweg: gruppierte IBANs bleiben möglichst einzeilig (Spaltenminimum = gemessene Breite, höchstens 180 pt).

### 9.8 Empfangsbestätigung (`lib/pdf.ts`, Brief)

- Brieflayout nach DIN-5008-Proportionen: Briefkopf (Organisation 13 SemiBold links, Logo rechts max. 110×52 pt), Linie; rechts oben **Infoblock** (Breite 170 pt) mit „Vorgangsnummer“ (mono), „Eingegangen am“, „Art“ (Antrag/Feedback/Inventaranfrage) — Labels 7,5 gedämpft, Werte 9,5.
- Betreff (H1 16 SemiBold, = bisherige Headline aus `receiptCopy`), Anrede und Text 10 / 15.
- Faktenblock „Antragsgegenstand“ / „Eingereicht von“ als Faktenraster.
- **Status-Link-Box:** Rahmen 0,75 pt Akzent hell, Fläche `#EEF3FC`, links Titel „Dein Status-Link“ 9,5 SemiBold, Link 9 mono klickbar, darunter Vertraulichkeitshinweis 8 gedämpft. **Rechts in der Box ein QR-Code** (72 × 72 pt, Ruhezone ≥ 4 Module, Fehlerkorrektur `M`, Tinte `#151B24` auf Weiß) mit Bildunterschrift „Status mit dem Handy öffnen“ (7,5 gedämpft). Erzeugt serverseitig mit `qrcode` (`QRCode.create` → Module als Vektorrechtecke über pdf-lib gezeichnet, kein Rasterbild). Gilt für Download und E-Mail-Anhang aller drei Bestätigungsarten (Antrag, Feedback, Inventaranfrage). Der QR-Code enthält ausschließlich den ohnehin gedruckten Status-Link.
- Grußformel + Organisation; Folgeseiten mit Kopf „Empfangsbestätigung – Fortsetzung“ (bestehend) im neuen Seitenrahmen.
- Empfangsbestätigung, Antrags-PDF, Bescheid und Entwurfslink verwenden dieselben Bausteine `.letterhead`, `.doc-top` und `.infoblock`, 18-mm-Ränder und H1 20 pt. Die Dokumentart-Chip steht optisch über dem Titel.

### 9.9 Sitzungsdokumente

**Protokollvorlage (PDF):**
- Titelblock: „Protokollvorlage“ (9 gedämpft, *keine* Überzeile über dem Titel — als Dokumentart im Kopf rechts), Sitzungstitel H1 18, darunter Faktenraster (Gremium, Beginn, Ort/Video, Sitzungsleitung), Hinweis auf Vertraulichkeit als Callout Info.
- Bereichsüberschriften („Öffentlicher Teil“ …) als H2 mit 0,75-pt-Akzentlinie darunter und Summe der Dauer rechts (8 gedämpft).
- **TOP-Block mit hängendem Einzug:** Nummernspalte 36 pt (Haupt-TOP 11 SemiBold, Unter-TOP 10 Medium mit 12 pt zusätzlichem Einzug), Titel daneben; darunter (eingezogen) Metazeile 8 gedämpft („18:15 Uhr · 20 Minuten · Diskussion · Verantwortlich: …“), Status-Zeile nur bei vertagt/zurückgezogen in Gefahrrot (Pflicht), Beschreibung 9,5, Beschlussvorschlag in Fläche dezent mit Label „Beschlussvorschlag“, darunter die **fett gesetzte** Abstimmungszeile „Abstimmung: Dafür / Dagegen / Enthaltung“ mit Schreiblinien (0,5 pt) hinter jeder Kategorie. Ergebnis-Notiz, Unterlagen als Liste, Finanzangaben als Mini-Faktenraster, interne Kartenlinks klickbar (Akzentfarbe, unterstrichen 0,5 pt).
- TOP-Blöcke werden nach Möglichkeit nicht zwischen Titel und Metazeile umbrochen (keep-with-next).

**Tagesordnung (PDF, `agenda-pdf.ts`):** Inhalt laut Fachvorgabe **nur** Überschrift „Tagesordnungspunkte“ und nummerierte Titel. Gestaltung: H1 18, danach Liste mit Nummernspalte 40 pt rechtsbündig (11 SemiBold für Haupt-TOPs, 10 Regular für Unter-TOPs mit 20 pt Einzug), Titel 11 / 16, 6 pt Abstand zwischen Haupt-TOPs, 2 pt zwischen Unter-TOPs, hängender Einzug bei Umbruch. Keine weiteren Angaben.

**Wordexport:** vorlagengesteuert — **keine** Gestaltungsänderung (Formatvorlagen kommen aus der hochgeladenen Vorlage).
- Protokollvorlage: H1 20 pt; Statuschips vertagt/zurückgezogen als `.chip.danger`; Finanzfakten mit gedämpftem „Nicht freigegeben“. Tagesordnung (`agenda-pdf.ts`): H1 20 pt, Ränder 18/18/20/18 mm; Ausweichweg 51 pt Rand, Titel 20 pt.
- Ausweichweg der Protokollvorlage mit laufendem Kopf (Gremium | PROTOKOLLVORLAGE) und Fuß (Titel gekürzt mit „…“ | Erstellt am | Seite X von Y).

### 9.10 Antragsexporte (Sitzung, Finanzen)

- Gesamtdokument erhält Deckblatt (wie Report, Faktenraster: Anzahl Anträge, Summe beantragt/genehmigt, Sitzung bzw. Finanzübersicht) und Inhaltsverzeichnis.
- **Antrags-Übersichtsseite** je Antrag (bisher „Übersicht pro Antrag“): Kopf mit Antragsnummer (mono 14) und Titel (H1), Faktenraster (Antragsteller, Board, Status, Beträge, Haushaltstitel/Konten, Sitzung), Liste der folgenden Unterlagen mit Seitenzahlen. Bilder (Studierendenausweis) auf generierter Seite zentriert mit Bildunterschrift.

### 9.11 Lesbare Fassung einer E-Rechnung (`lib/e-invoice/pdf.ts`)

- A4 hochkant im gemeinsamen Seitenrahmen, Kopfzeile „E-Rechnung (lesbare Fassung)“. Titel „Rechnung {Nummer}“, darunter der Hinweis, dass die XML-Datei maßgeblich ist; rechts die Kerndaten im abgesetzten Kasten.
- Reihenfolge: Rechnungssteller/-empfänger, Positionen und Summen, Umsatzsteuer, Zahlung, Hinweise, weitere Angaben, Anlagen. Leere Abschnitte entfallen, kein Wert der Rechnung wird weggelassen.
- Eingebettete PDFs folgen ungestempelt am Ende.

### 9.12 Excel

Keine Gestaltungsänderung über Kopfzeilen-Formatierung hinaus: Kopfzeile fett, Hintergrund `#EDF0F4`, fixierte erste Zeile. Schutzlogik unverändert.

---

## 10. Barrierefreiheit & Browser-Oberflächen

- **Kontrast:** Text ≥ 4,5:1 (auch Platzhalter und `text-muted` — deshalb `neutral-500 = #5F6B7C`), große Schrift/Icons ≥ 3:1. Text auf getönten Flächen nutzt die Stufe 800 derselben Farbe, nie Grau.
- **Fokus:** sichtbarer Fokus auf **allen** interaktiven Elementen über `focus-visible` (Ring `--focus-ring` bzw. `outline-2 outline-brand-500 outline-offset-2` für Elemente ohne Rundung). Nie `outline-none` ohne Ersatz. **Keine Fokusrahmen nach Mausklicks:** Ringe/Outlines ausschließlich über `focus-visible` (bzw. `has-[:focus-visible]` für Container), nie über `focus:` oder `focus-within:`; eine Basisregel `:focus:not(:focus-visible) { outline: none }` unterdrückt Browser-Rahmen bei Maus- und programmatischem Fokus. Einzige Ausnahme sind Textfelder (dünne `border-brand-500`, zeigt die Eingabeposition).
- **Tastatur:** Kanban-Drag über dnd-kit-KeyboardSensor (vorhanden) beibehalten; Menüs, Tabs, SegmentedControl, Select, Befehlspalette vollständig per Tastatur. `Escape` schließt Overlays.
- **Semantik:** genau eine `h1` pro Seite, Überschriften ohne Sprünge. Landmarks: `nav` (Sidebar, BottomNav), `header` (Topbar), `main`. Tabellen mit `<th scope>`.
- **Live-Regionen:** SaveState `aria-live="polite"`, Toasts `role="status"`/`role="alert"`.
- **Zielgrößen:** mindestens 40×40 px auf Desktop, 44×44 px auf Touch (Icon-Buttons im Kanban-Kopf mobil 44 px).
- **Reduzierte Bewegung:** §3.8.
- **Browser-Oberflächen gestalten:**
  - `::selection { background: #DCE6F9; color: #151B24; }`
  - `caret-color: #2858C4` auf Eingaben.
  - Scrollbalken in scrollenden Bereichen (Kanban, Spalten, Tabellen, Modals): `scrollbar-width: thin; scrollbar-color: #B9C2CE transparent;` plus WebKit-Pendant (8 px, `rounded-full`).
  - Links: `text-underline-offset: 3px; text-decoration-thickness: 1px`.
  - Zahlen in Tabellen: `tabular-nums`.
  - `accent-color: #2858C4` als Basis für native Steuerelemente.
- `userScalable: false` im Viewport bleibt (bewusste Produktentscheidung, siehe `app/layout.tsx`); deshalb dürfen keine Inhalte unter 13 px (außer Zähler) gesetzt werden.

---

## 11. Umsetzungsplan & Abnahmekriterien

### 11.1 Phasen (in dieser Reihenfolge, jede Phase einzeln lauffähig und testbar)

| Phase | Inhalt | Dateien (Schwerpunkt) |
|---|---|---|
| **0 Fundament** | Fonts (`@font-face`, `app/fonts/`), Tokens in `globals.css` + `tailwind.config.ts`, `lucide-react` + `components/ui/Icon.tsx`, Remapping der bestehenden Klassen (§11.2), Browser-Oberflächen (§10) | `app/layout.tsx`, `app/globals.css`, `tailwind.config.ts`, `app/fonts/*` |
| **1 Shell** | Sidebar, Topbar, Breadcrumbs, Befehlspalette, mobile Kopfleiste, BottomNav-Neubelegung, PublicShell, Admin-/Einstellungs-Layout | `components/shell/*`, `components/Nav.tsx`, `components/BottomNav.tsx`, `app/*/layout.tsx`, `components/AdminTabs.tsx` (ersetzen), `components/PublicNav.tsx` |
| **2 Bausteine** | Button, IconButton, SegmentedControl, Badge/StatusPill/CountPill/FilterChip, Card, Callout, EmptyState, Skeleton, Table, Tabs, Menu, DescriptionList, Stepper, ProgressBar, Switch, Dropzone, SaveState, Toaster, Kbd, AvatarStack, PageHeader, SettingsLayout/-Section; Restyle von Modal, Select, DatePicker, DeleteConfirm, ConfirmButton | `components/ui/*` |
| **3 Kernansichten** | Board/Kanban (inkl. Liste/Tabelle/Kalender), Kartendetail, Startseite, Aufgaben, Boards-Übersicht | `components/kanban/*`, `components/antrag/*`, `app/intern/*` |
| **4 Module** | Sitzungen, Kassenbuch, Finanzen, Inventar, Vorlagen, Konto, Admin, Einstellungsseiten aller Ressourcen | jeweilige `components/*`, `app/*` |
| **5 Öffentlich** | Antrag, Feedback, Inventar, Statusseiten, Login | `app/page.tsx`, `app/status`, `app/feedback`, `app/inventar`, `app/login`, `components/Public*` |
| **6 PDF** | `lib/pdf-design/*`, `@pdf-lib/fontkit`, Umstellung aller Generatoren (§9) | `lib/pdf.ts`, `lib/export.ts`, `lib/reports/pdf.ts`, `lib/meetings/*pdf*.ts`, `lib/cashbook/documents.ts` |
| **7 Feinschliff** | Leer-/Lade-/Fehlerzustände, Mikro-Interaktionen (§7.6), Detector-/a11y-Durchlauf, Entfernen aller Emojis und Altfarben | gesamt |

### 11.2 Kompatibilitäts-Mapping der bestehenden Klassen (Phase 0)

Die globalen Klassen bleiben bestehen und werden auf die neuen Tokens umgestellt, damit nicht migrierte Seiten sofort im neuen Stil erscheinen:

| Klasse | Neue Definition |
|---|---|
| `.btn` | Basis aus §6.1 (`rounded-lg`, Fokusring, `h-10`) |
| `.btn-sm` | `h-8 px-3 text-[13px]` |
| `.btn-primary` | Variante `primary` |
| `.btn-secondary` | Variante `secondary` |
| `.btn-danger` | Variante `danger` |
| `.btn-success` | **gleich** `primary` (Variante entfällt fachlich) |
| `.input` | §6.3 |
| `.label` | §6.3 (13/500) |
| `.card` | §6.4 (`rounded-xl border-subtle shadow-xs`) |
| `details.collapsible` | bleibt; Optik der `SettingsSection` |
| `text-red-700` (Formularfehler) | bleibt als Utility gültig (Tests), visuell identisch zu `text-danger-700` |

Danach werden `slate-*` → semantische Tokens, `green/emerald` → `success`, `amber/yellow` → `warning`, `red` → `danger`, `blue` → `brand` Datei für Datei ersetzt (Suchen/Ersetzen mit Sichtprüfung, nicht blind).

### 11.3 Abnahmekriterien (pro Phase prüfen)

1. `npm run lint`, `npx tsc --noEmit`, `npm test` grün; die Browser-Tests (`tests/browser/*.cjs`) grün bzw. bewusst angepasst, mit Begründung im Commit.
2. Keine Emojis/Unicode-Glyphen als Icons mehr im UI (`grep -rP "[\x{1F300}-\x{1FAFF}⚙⚠⠿✓✕✎▾▸]" app components` → nur Texte in Copy erlaubt, keine Icons).
3. Keine Rohfarben außerhalb von `components/ui/*` (`grep -rE "(slate|gray|green|emerald|amber|blue|teal)-[0-9]" app components` → 0 Treffer nach Phase 7).
4. Pro Seite genau eine Primäraktion; PageHeader-Muster eingehalten.
5. Desktop (1440 px), Laptop (1280 px), Tablet (768 px) und Mobil (375 px) geprüft: keine horizontalen Überläufe außer Kanban/breiten Tabellen, BottomNav verdeckt keinen Inhalt.
6. Kontrast und Fokus gemäß §10 (Stichprobe je Komponente).
7. PDFs: Umlaute, „€“, „–“, „„…““ korrekt; Signaturen von Kassenbuch- und Kartenanhängen unverändert gültig (bestehende Signaturtests, optional pyHanko-Validator); Seitenzahlen und Lesezeichen korrekt nach Einfügen des Inhaltsverzeichnisses.
8. Impeccable-Detector einmal über die geänderten UI-Dateien laufen lassen und Befunde beheben:
   `node ~/.claude/plugins/cache/impeccable/impeccable/4.0.4/skills/impeccable/scripts/detect.mjs --json <geänderte Dateien>`.

---

## 12. Unantastbare Leitplanken

1. **Keine Änderung an Fachlogik, Berechtigungen, Server Actions, Route Handlern, Datenbank, REST/MCP oder öffentlicher API.** Reine Leseabfragen für neue Anzeigen (Zähler, Heute-Panel, Spaltenmarker) sind erlaubt, sofern sie die bestehenden Rechte- und Feldsichtbarkeitsfilter verwenden (`maskHiddenCardFields`, `activeRows`, `canAccess*`).
2. **Zugängliche Namen bleiben:** Button-, Link-, Label- und Überschriftentexte, die in Tests oder Fachkonzept vorkommen („Neue Karte“, „Archiv“, „Statistik“, „Einstellungen“, „Admin Panel“, „Sperrbestätigung ausstehend“, „Rücksprache erforderlich“, „Entwürfe“, Tippwörter `LÖSCHEN`, `ENDGÜLTIG`, `WIEDERHERSTELLEN`, `BESTÄTIGEN`, `MARKIEREN` …). Werden Icons hinzugefügt, bleibt der Text als sichtbares Label oder `aria-label`.
3. **Struktur-Selektoren erhalten:** `<details>/<summary>` in Einstellungsbereichen, `.card`/`section.card` auf Bereichs-Cards, `tbody tr` in Tabellen, `form`-Elemente für Server Actions, `data-live-refresh-*`-Attribute, `data-status-id`, `data-personal-topic`, `react-pdf`-Klassen.
4. **Typed confirmations:** Jeder Dialog sendet weiterhin die tatsächliche Eingabe an die Server Action; das neue Design darf den Wert nicht vorbefüllen oder clientseitig ersetzen.
5. **Datenschutz-Projektion:** Ausgeblendete Felder dürfen auch in neuen Darstellungen (Tooltips, Suchtexte, Befehlspalette, Kachel-Metadaten, Heute-Panel) nicht auftauchen.
6. **Signierte PDFs und Formularfelder** werden nicht durch das neue PDF-Layout verarbeitet (§9.2).
7. **Live-Refresh-Schutz** (`LiveRefreshGuard`, `data-live-refresh-block`/`-dirty`) gilt auch für neue Editoren, Popover und die Befehlspalette.
8. **Begriffe & Ansprache:** deutsche Fachbegriffe aus `CLAUDE.md` unverändert, Du-Ansprache, keine Anglizismen in sichtbarer Copy, wo es deutsche Begriffe gibt.
9. **Neue Abhängigkeiten** ausschließlich: `lucide-react` (UI-Icons, ISC), `playwright-core` (PDF-Erzeugung, Apache-2.0, siehe §13) und `qrcode` (QR-Code auf Empfangsbestätigungen, MIT). Schriftdateien IBM Plex (SIL OFL 1.1) liegen mit Lizenztext im Repository. Alles andere (Toasts, Befehlspalette, Diagramme, Stepper) wird ohne zusätzliche Bibliothek gebaut.
10. **Lizenz (AGPL-3.0-only):** Jede neue Abhängigkeit und jedes eingebundene Asset MUSS mit AGPL-3.0 vereinbar sein (permissive Lizenzen wie MIT, ISC, BSD, Apache-2.0; Schriften unter OFL 1.1). Copyleft-inkompatible oder proprietäre Pakete, Icon-/Schriftdienste mit Nutzungsbeschränkungen und CDN-Einbindungen sind ausgeschlossen. Lizenz vor dem Einbinden prüfen und Lizenztexte für gebündelte Assets mitliefern.
11. **`CLAUDE.md` mitpflegen:** Wo das Redesign dort beschriebene UI-Details ändert (z. B. Admin-Tabs, „eingeklappte Einstellungsbereiche“, PDF-Optik), wird `CLAUDE.md` im selben Commit aktualisiert.

---

## 13. Umsetzungsentscheidungen

Diese Punkte ersetzen die entsprechenden Vorgaben weiter oben.

1. **Brotkrumen** stehen im Seitenkopf (`PageHeader`, `Breadcrumbs`), weil nur die Seite die Namen ihrer Ressourcen kennt. Mobil zeigen die Brotkrumen nur den übergeordneten Eintrag als Zurück-Link.
2. **Untere Tab-Leiste:** Start · Aufgaben · Boards · Finanzen (nur bei Zugriff) · Mehr. Sitzungen und Kassenbuch liegen im Mehr-Sheet. Grund: gewohnte Belegung und die Browser-Tests erwarten den Finanzen-Tab bei 390 px.
3. **Navigation seitlich, einklappbar:** Nach erneuter Rückmeldung ersetzt eine einklappbare Seitenleiste die Kopfleiste (§4.1). Sie nimmt eingeklappt nur 56 px Breite und keine Höhe weg, gruppiert die Bereiche und zeigt aussagekräftige Icons; Beschriftungen („Admin Panel“ usw.) und Sichtbarkeitsregeln bleiben. Die kompakteren Inhaltsbereiche (Einstellungsnavigation, dichtere Tabellen, Kopfbereiche) bleiben.
4. **Einstellungsbereiche** bleiben auch auf dem Desktop eingeklappt (`<details>`), weil Tests und Gewohnheit sie per Klick öffnen. Die Abschnittsnavigation öffnet und markiert den gewählten Bereich und zeigt Zustände (An/Aus, Anzahl). Board-Einstellungen bauen die Navigation explizit auf. Kassenbuch, Finanzübersicht, Inventar, Sitzungsbereich und Konto verwenden `AutoSettingsLayout`, das die Navigation aus den `data-settings-*`-Attributen der Bereiche (`CollapsibleSection` mit `id`, `group`, `status`, `hint`) erzeugt und bei Änderungen per MutationObserver aktualisiert.
5. **Vorlagen** verwenden Reiter (`NavTabs`) statt eines Einstellungs-Layouts, da nur drei Bereiche existieren.
6. **Schriften** werden per `@font-face` in `app/globals.css` geladen (getrennt nach `latin`/`latin-ext` mit `unicode-range`), nicht über `next/font/local`.
7. **Eingabefelder** sind wie die Buttons 36 px hoch (auch Auswahlfelder und DatePicker, `rounded-md`), kleine Buttons 28 px; Labels 13/500. Die 16-px-Schrift gegen iOS-Zoom bleibt mobil. Grund: Rückmeldung „kompakter, professioneller“. Überschriften `h1`–`h3` sind global um −0,011 em gesperrt, Seitentitel zusätzlich `tracking-tight`. Das Admin Panel nutzt eine 12-rem-Bereichsnavigation mit 32-px-Einträgen.
8. **PDF-Erzeugung:** HTML/CSS-Templates, gerendert mit Chromium über `playwright-core` (Apache-2.0), statt eines reinen pdf-lib-Layoutmoduls; dadurch echte Typografie (Kerning, Umbruch, wiederholte Tabellenköpfe). `@pdf-lib/fontkit` entfällt. Struktur: `lib/pdf-render/` (Renderer, Dokument-Tokens, Zusammensetzen mit gestempelter Kopf-/Fußzeile, generierte Schrift-Einbettung). Fallback auf die bisherigen pdf-lib-Generatoren, falls Chromium fehlt. Text der TOP-Nummern bleibt ein zusammenhängender Textlauf, damit Suche und Textextraktion „TOP 1: Titel“ finden.
9. **Rückmeldungen:** Ein globaler `Toaster` (`components/ui/Toaster.tsx`, im Root-Layout) zeigt flüchtige Bestätigungen (z. B. „Link kopiert“, „Token kopiert“). Ergebnisse von Server Actions bleiben inline neben dem auslösenden Formular, weil Tests und Bildschirmleser sie dort erwarten. Autosave zeigt einheitlich `SaveState` (Karteneditor, Haushaltsplan) mit den bisherigen Texten. Schalter verwenden die CSS-Klasse `.switch` auf nativen Checkboxen, damit Formulardaten und Server Actions unverändert bleiben. Tabellen (Board-Tabelle, Kassenbuch) bieten eine lokal gespeicherte Dichte-Umschaltung (`useDensity`/`DensityToggle`). Routen erhalten bewusst keine `loading.tsx`: Eine Suspense-Grenze lässt Next.js vor `notFound()`/`redirect()` mit Status 200 streamen, die HTTP-Status 404 und Weiterleitungen sind aber Teil der Zugriffsgrenzen. Einstellungsnavigationen rendern ihre Beschriftungen als generierten Inhalt mit `aria-label`, damit Bereichsnamen im Seitentext eindeutig bleiben.
10. **Neue Abhängigkeiten** (alle mit AGPL-3.0 vereinbar): `lucide-react` (ISC), `playwright-core` (Apache-2.0), `qrcode` (MIT); Schriften IBM Plex (SIL OFL 1.1). Das Docker-Image installiert Debian-`chromium`.
11. **Report-Deckblätter** listen die Einträge ihres Abschnitts (höchste Gliederungsebene bis zum nächsten Deckblatt, höchstens 14 und „… und N weitere“). Die Übersichtsseite je Antrag in den Antragsexporten hat ein eigenes Layout wie der Buchungsbeleg: Antragsnummer, Betragskacheln, Angaben, Haushaltstitel und die Liste der folgenden Unterlagen. Beides wird nur aus den bereits erfassten Bausteinen abgeleitet; Datenumfang und Rechteprüfung bleiben unverändert.
12. **Excel-Kopfzeile:** fett, Hintergrund `#EDF0F4`, dünne Linie unten, erste Zeile fixiert. Blattschutz und AutoFilter bleiben wie bisher.
13. **Keine Monospace-Schrift.** Nach Rückmeldung stehen Kennungen (Vorgangs-, Buchungs-, Antragsnummer, IBAN, Token, Bestätigungswörter, Tastenkürzel) überall in der normalen, neutralen Schrift mit gleich breiten Ziffern (`tabular-nums`). Wo weiter oben „mono“ oder „Plex Mono“ steht, gilt dies. `--font-mono` verweist auf die System-Schrift; die PDFs betten nur noch IBM Plex Sans ein.
14. **Buchungsbeleg** als einseitiges Dokument: Kopf mit Beleg-Nr., Buchungstag und Buchungsstand, ggf. Korrekturhinweis, Betragsleiste (Betrag, Haushaltstitel, Antrag/Geschäftsbedarf), Zahlungsempfänger, Bezug, Freigabe-Tabelle (Schritt · Person · Zeitpunkt) und zweispaltige Unterlagenliste. `VOUCHER_LAYOUT` in `lib/cashbook/documents.ts` versioniert das Layout; Migration `0117_voucher_layout_refresh` reiht einmalig alle gebuchten, datierten Vorgänge zur Neuerzeugung ein.
15. **Mittelweg nach Rückmeldung:** §2.4 setzt die Sprache von vor dem Redesign wieder in Kraft (Slate, fette Titel, Blau als Erkennungsfarbe, `rounded-md`-Buttons, `rounded-lg`-Karten mit `shadow-sm`, flache Badges, kräftige Avatare, gerahmte Kanban-Spalten, Grün für „Dauerhaft gesperrt“). Ordnung, Icons, Kopfleiste und Seitenaufbau des Redesigns bleiben. Rein darstellerisch: keine Änderung an Logik, Daten, Props oder Event-Handlern.
16. **Studio-Anpassung (Dezember 2026), nach Rückmeldung:**
    - **Papierton zurückgenommen:** Die Neutralskala (`tailwind.config.ts`) und die Flächen-/Linien-Variablen in `app/globals.css` sind nur noch ein Hauch warm (App-Hintergrund `#F6F6F3`, vertiefte Fläche `#EEEDE9`, Linien `#E6E4DF`/`#D9D6D0`/`#C6C2BB`). Weiße Oberflächen, Executive-Navy-Seitenleiste und Blau als Aktionsfarbe bleiben.
    - **Schwebende Icon-Leiste:** Eingeklappt (auch `auto` unter `xl`) ist die Seitenleiste 60 px breit und schwebt mit 12 px Abstand zu Rand, oben und unten, `border-radius` 18 px, feinem Rand und weichem Navy-Schatten wie eine Karte. Ausgeklappt (240 px) bleibt sie bündig angedockt. Übergänge von Breite, Abstand, Höhe und Radius mit `duration-slow`; Tooltips positionieren sich am rechten Rand der Leiste.
    - **Einheitliche Kontrollhöhen:** Buttons, Eingabe- und Auswahlfelder, DatePicker, Suchfelder und Segmente in einer Zeile sind 36 px hoch; 30 px (`btn-sm`) nur, wenn die ganze Zeile kompakt ist. Buttons, die mehrzeilig umbrechen dürfen, verwenden `.btn-wrap` (einzeilig exakt 36 px) statt `h-auto min-h-9 py-2`.
    - **Einstellungsseiten mit stehendem Kopf:** Ab `lg` und mindestens 640 px Fensterhöhe bleibt der Seitenkopf (`PageHeader sticky`, Brotkrumen, Titel, Meta) oben stehen; Inhalte verschwinden an seiner Trennlinie. Die Abschnittsnavigation klebt direkt darunter (24 px Abstand), scrollt bei vielen Einträgen eigenständig, und Sprungziele landen unter dem Kopf (Höhe als `--page-header-h`). Mobil scrollt der Kopf wie bisher mit.
    - **Schrift:** IBM Plex Sans steht unter der SIL Open Font License 1.1 ohne reservierten Schriftnamen (`app/fonts/OFL.txt`) und darf kommerziell genutzt, eingebettet und als Webfont ausgeliefert werden; der Lizenztext liegt bei.
