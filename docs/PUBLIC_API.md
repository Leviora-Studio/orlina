# Orlina — Öffentliche API (`/api/public/v1`)

## Ergänzungen zum Antragsstatus

`POST /api/public/v1/status` liefert bei Anträgen zusätzlich
`application.approvedAmountCents`: den genehmigten Gesamtbetrag in ganzzahligen
Cent, unabhängig von der Quittungsfreigabe. `null` bedeutet „Noch nicht eingetragen“,
`0` bedeutet ausdrücklich 0,00 €. Bei mehreren Haushaltspositionen ist dies die
vollständige genehmigte Kartensumme. Konten und Einzelpositionen bleiben intern.
Der Wert ist auch `null`, wenn das Board das Kartenfeld „Genehmigter Betrag“
ausgeblendet hat, der Antrag abgelehnt wurde (Bescheid oder bestätigte Spalte
„Abgelehnt“) oder ein Antragsboard mit Sperrspalten den Antrag noch nicht
dauerhaft gesperrt hat (keine unbestätigten Entscheidungen).

`documents` und die Download-Links enthalten nur Dateien aus Bereichen, die das
Board sichtbar geschaltet hat (wie intern). Ist der Bereich „Dateien (PDF)“
ausgeblendet, ist `canUploadDocuments` `false` und der Status-Link nimmt keine
allgemeinen Dateien oder Nachreichungsdateien an.

`availableActions.canResubmit` und `availableActions.canReceipt` bilden die zwei
unabhängigen Freigaben ab und können gleichzeitig wahr sein. Das bestehende
`submitMode` bleibt rückwärtskompatibel (Nachreichung hat dort Vorrang). Quittungen
sind vor einer dauerhaften Sperre nur in aktuell ausgewählten Quellspalten mit
gültiger gemeinsamer Zielspalte freigeschaltet, nicht historisch. Nach dauerhafter
Sperre bleiben ausschließlich Quittungen ergänzbar; `canResubmit` und
`canUploadDocuments` sind dann false, `canReceipt` bleibt außerhalb des Archivs true. Eine Archiv-Trigger-Spalte sperrt alle öffentlichen
Uploads und abschließenden Einreichungen.

Die beiden Freigabefelder und der Gesamtbetrag sind bei Antragsantworten immer
vorhanden. Feedback bleibt unverändert: keine Beträge, `documents: []`,
`canUploadDocuments: false` und `submitMode: null`; dort werden `canResubmit`
und `canReceipt` nicht geliefert. Clients sollen nach `type` unterscheiden.

Die Weboberfläche trennt allgemeine Dateien, nachgeforderte Unterlagen und
Quittungen ausdrücklich. Allgemeine Dateien behalten ihre bereinigten Originalnamen;
nur Quittungen erhalten das fortlaufende Q-Schema. Mehrfachauswahl lädt sofort hoch,
ohne automatisch abschließend einzureichen. Es gibt weiterhin keine öffentliche
REST-Schreibschnittstelle für diese Status-Uploads; sie laufen über die Weboberfläche.


Öffentliche, **nicht authentifizierte** API zum Einreichen von **Anträgen** und
**Feedback**. Sie ist für **direkte native Android-/iOS-Clients** gedacht: kein
zwischengeschalteter Backend-Server, kein API-Token.

> **Abgrenzung:** Die authentifizierte Bearer-Token-API für interne Werkzeuge
> liegt unter `/api/v1` und ist in [API.md](API.md) beschrieben. Sie hat mit
> dieser hier nichts zu tun.

**Interaktive Doku:** `/api/public/docs` (Swagger UI, Assets lokal, kein CDN)
**Maschinenlesbar:** `GET /api/public/v1/openapi.json` (OpenAPI 3.1)
**Versionierte Spezifikation:** [`openapi-public.yaml`](openapi-public.yaml)
(generiert aus `lib/openapi-public.ts` via `npm run openapi:yaml`)

---

## CORS

Standardmäßig setzt diese API **keine CORS-Header**. Native Clients unterliegen
keinem Browser-CORS und brauchen sie nicht. Aus einem Browser ist die API dann
nicht cross-origin nutzbar.

Soll eine eigene Webseite die API direkt aus dem Browser aufrufen, trägt der
Betreiber deren Origin in der `.env` ein:

```bash
CORS_ALLOWED_ORIGINS="https://www.example.org,https://app.example.org"
```

- Nur exakt gelistete Origins (Schema + Host + ggf. Port, ohne Pfad) erhalten
  `Access-Control-Allow-Origin`; `*` und Muster sind nicht erlaubt.
- Preflight-Anfragen (`OPTIONS`) werden beantwortet: Methoden `GET, POST`,
  Header `Content-Type, Idempotency-Key`, Cache 600 Sekunden.
- `Retry-After` ist für Skripte lesbar (`Access-Control-Expose-Headers`).
- `Access-Control-Allow-Credentials` wird nie gesetzt; die API verwendet keine
  Cookies.
- Alle Antworten unter `/api/public/v1` tragen dann `Vary: Origin`.
- Die Variable wird zur Laufzeit gelesen (Containerneustart genügt). Ein
  ungültiger Eintrag verhindert den Start.

Rate-Limits, Idempotenz und alle übrigen Regeln gelten unverändert; CORS ist
keine Zugriffskontrolle, sondern erlaubt nur dem Browser, die Antwort an die
Seite weiterzugeben.

---

## `GET /api/public/v1/locations`

Liefert genau die Standorte, die auch im öffentlichen Formular zur Auswahl
stehen: **aktiviert** und **vollständig geroutet** (Ziel-Board und Zielspalte
gesetzt, Zielspalte gehört zum Ziel-Board). Reihenfolge wie im Formular.

```bash
curl "https://orlina.example/api/public/v1/locations"
```

```json
{
  "locations": [
    { "id": 1, "name": "Standort A" },
    { "id": 4, "name": "Zentrale" }
  ]
}
```

| Code | Bedeutung |
|------|-----------|
| 200  | OK |
| 429  | Rate-Limit |
| 500  | Interner Fehler |

---

## `POST /api/public/v1/applications`

Reicht einen Antrag ein. **Nur `multipart/form-data`** — andere Content-Types
werden mit `415` abgelehnt.

### Felder

Dieselben Feldnamen wie im öffentlichen Formular:

| Feld | Typ | Pflicht | Erlaubt |
|------|-----|---------|---------|
| `locationId` | Text/Zahl | ✅ | ID aus `GET /locations` |
| `title` | Text | ✅ | max. 200 Zeichen |
| `applicant` | Text | ✅ | max. 200 Zeichen |
| `email` | Text | ✅ | gültige E-Mail-Adresse, max. 254 Zeichen; bleibt intern |
| `finance_request` | Datei | Laut `requiredAttachmentFields`, im bisherigen Modul immer | PDF |
| `student_card` | Datei | Laut `requiredAttachmentFields`, im bisherigen Modul immer | PDF, PNG, JPG |
| `annex_a` | Datei | ❌ | PDF |
| `annex_b` | Datei | ❌ | PDF |

**Uploadlimit:** 25 MB pro Datei. Größere Dateien → `413`.

### `Idempotency-Key` (Pflicht)

```
Idempotency-Key: 550e8400-e29b-41d4-a716-446655440000
```

Druckbares ASCII **ohne Leerzeichen**, 16–128 Zeichen; empfohlen ist eine
**UUID v4**. Fehlt der Header oder ist er ungültig → `400`. Gespeichert wird
nur ein SHA-256-Hash, nie der Klartext.

Der Schlüssel ist zusätzlich an den **einreichenden Client** gebunden (siehe
[Idempotenz](#idempotenz--so-muss-die-app-es-machen)) — von einer anderen
Adresse ergibt derselbe Schlüssel `409`.

### Beispiel

```bash
curl -X POST "https://orlina.example/api/public/v1/applications" \
  -H "Idempotency-Key: 550e8400-e29b-41d4-a716-446655440000" \
  -F "locationId=1" \
  -F "title=Grillabend am FB5" \
  -F "applicant=Max Mustermann" \
  -F "email=person@example.org" \
  -F "finance_request=@finanzantrag.pdf;type=application/pdf" \
  -F "student_card=@ausweis.jpg;type=image/jpeg"
```

```json
{
  "statusUrl": "https://orlina.example/status/abc123",
  "receiptPdfUrl": "https://orlina.example/status/abc123/pdf",
  "number": "A_0042_2026"
}
```

`number` ist `null`, wenn die Nummerierung des Ziel-Boards deaktiviert oder das
Kartenfeld „Antragsnummer“ ausgeblendet ist (gilt auch für Idempotenz-Replays).

Die Antwort enthält **bewusst nicht**: interne Karten-ID, `/intern/card/{id}`,
Ziel-Board, Zielspalte, Dateipfade oder Nextcloud-Informationen. `statusUrl` und
`receiptPdfUrl` werden ausschließlich aus der kanonischen `PUBLIC_BASE_URL`
gebildet — nie aus `Host` oder `X-Forwarded-Host`. Ist keine eigene öffentliche
Basis konfiguriert, gilt rückwärtskompatibel `APP_BASE_URL`.

### Statuscodes

| Code | Bedeutung |
|------|-----------|
| 201  | Antrag neu angelegt |
| 200  | Idempotenz-Replay (zusätzlich `Idempotency-Replayed: true`) |
| 400  | Ungültige Eingabe, fehlende Pflichtdatei, deaktivierter optionaler Dateislot (`annex_a`/`annex_b`), unzulässiger Dateityp, fehlender/ungültiger `Idempotency-Key` |
| 404  | Standort nicht verfügbar |
| 409  | `Idempotency-Key` bereits für eine **andere** Einreichung oder von einem **anderen Client** verwendet |
| 413  | Datei oder Request zu groß |
| 415  | Content-Type ist nicht `multipart/form-data` |
| 429  | Rate-Limit (mit `Retry-After`) |
| 500  | Interner Fehler (generische Meldung) |
| 503  | Upload-Slots vorübergehend erschöpft (mit `Retry-After`) |

### Fehlerformat

```json
{ "error": "Der gewählte Standort ist nicht verfügbar." }
```

Bei Feldvalidierungen zusätzlich:

```json
{
  "error": "Bitte einen Antragsgegenstand angeben.",
  "issues": [
    { "field": "title", "message": "Bitte einen Antragsgegenstand angeben." }
  ]
}
```

Fehlermeldungen enthalten nie Stacktraces, SQL-Fehler, Dateipfade,
Status-Tokens, interne URLs oder Secrets.

---

## `GET /api/public/v1/feedback-areas`

Liefert genau die Feedback-Bereiche, die auch im öffentlichen Formular unter
`/feedback` zur Auswahl stehen: **aktiviert** und **vollständig geroutet**
(Ziel-Board und Zielspalte vorhanden, Zielspalte gehört zum Ziel-Board).
Sortiert nach `position` aufsteigend.

```json
{ "areas": [ { "id": 1, "name": "Bibliothek" } ] }
```

Statuscodes: `200`, `429`, `500`.

---

## `POST /api/public/v1/feedback`

Nimmt **ausschließlich `application/json`** entgegen (anders als der
Antrags-Endpunkt, der Dateien überträgt). Body-Grenze: **32 KiB**.

### Felder

| Feld | Typ | Pflicht | Regeln |
|------|-----|---------|--------|
| `areaId` | integer | ✅ | ID aus `GET /feedback-areas` |
| `email` | string | optional | falls angegeben gültige E-Mail-Adresse, max. 254 Zeichen; bleibt intern. Ohne Adresse keine E-Mail-Bestätigung. |
| `submitterName` | string | — | getrimmt, max. 200 Zeichen. **Optional:** fehlt das Feld oder ist es leer, wird `Anonym` gespeichert |
| `feedback` | string | ✅ | getrimmt, 1–10.000 Zeichen |

Name und E-Mail sind optional. Eine freiwillig angegebene E-Mail bleibt intern; ohne Adresse wird keine E-Mail-Bestätigung versendet. Für die Idempotenz gelten ein
fehlender Name und ein explizites `"Anonym"` als **derselbe** Request — ein
Retry, der das Feld einmal weglässt und einmal mitsendet, ergibt also einen
Replay (`200`) und keinen Konflikt.

Zeilenenden werden auf `\n` normalisiert; **innere** Absätze bleiben erhalten.
Der Kartentitel entsteht automatisch aus den ersten 120 Zeichen des Feedbacks
(mit `…` gekürzt) — der vollständige Text steht im Kartenfeld „Notizen" und
unverändert in der öffentlichen Statusansicht.

### Beispiel

```bash
curl -X POST "https://orlina.example/api/public/v1/feedback" \
  -H "Idempotency-Key: 550e8400-e29b-41d4-a716-446655440000" \
  -H "Content-Type: application/json" \
  -d '{"email":"person@example.org","areaId":1,"submitterName":"Max Mustermann","feedback":"Die Öffnungszeiten sollten verlängert werden."}'
```

Ohne Namensangabe — `submitterName` einfach weglassen:

```bash
curl -X POST "https://orlina.example/api/public/v1/feedback" \
  -H "Idempotency-Key: 550e8400-e29b-41d4-a716-446655440000" \
  -H "Content-Type: application/json" \
  -d '{"email":"person@example.org","areaId":1,"feedback":"Die Öffnungszeiten sollten verlängert werden."}'
```

```json
{
  "statusUrl": "https://orlina.example/feedback/status/abc123",
  "receiptPdfUrl": "https://orlina.example/feedback/status/abc123/pdf",
  "number": "F_0042_2026"
}
```

`number` ist `null`, wenn die Board-Nummerierung deaktiviert oder das Kartenfeld
„Antragsnummer“ ausgeblendet ist. Die Antwort
enthält bewusst **nichts Internes**: keine Karten-ID, kein Board, keine Spalte,
keine Notizen.

> **Eigene Statusrouten:** Feedback nutzt `/feedback/status/{token}` — die
> Antragsroute `/status/{token}` liefert für einen Feedback-Token `404` (und
> umgekehrt). Beide Seiten zeigen unterschiedliche Dinge; eine Verwechslung
> würde Feedback als Antrag darstellen.

### Statuscodes

| Code | Bedeutung |
|------|-----------|
| `201` | Feedback neu angelegt |
| `200` | Idempotenz-Replay (Header `Idempotency-Replayed: true`) |
| `400` | Ungültige oder unbekannte Felder, fehlender/ungültiger `Idempotency-Key` |
| `404` | Bereich nicht verfügbar |
| `409` | `Idempotency-Key` mit anderen Daten oder von einem anderen Client wiederverwendet |
| `413` | Body größer als 32 KiB |
| `415` | Content-Type ist nicht `application/json` |
| `429` | Rate-Limit (siehe unten) |
| `500` | Unerwarteter interner Fehler (generische Meldung) |

---

## `POST /api/public/v1/status`

Liefert den aktuellen Stand eines Antrags oder Feedbacks anhand des
Status-Links. **Keine Anmeldung, kein API-Token, kein `Idempotency-Key`** — der
Endpunkt ist ausschließlich lesend.

### Warum POST für einen lesenden Abruf?

Der Status-Link ist ein Geheimnis. Als Query-Parameter (`?statusUrl=…`) landete
er in Browser-Historien, Proxy- und Access-Logs, Monitoring-URLs und
Referrer-Headern. Im JSON-Body bleibt er davon verschont.

Der Aufruf **verändert nichts**: keine Karte, kein Zeitstempel, keine Aktivität,
keine Datei. Er ist beliebig oft wiederholbar.

### Unterstützte Links

| Form | Typ |
|------|-----|
| `{PUBLIC_BASE_URL}/status/{token}` | Antrag |
| `{PUBLIC_BASE_URL}/feedback/status/{token}` | Feedback |

Bereits ausgegebene Links unter `APP_BASE_URL` bleiben als Legacy-Origin
zulässig. Erfolgreiche Antworten geben den Link immer kanonisch unter
`PUBLIC_BASE_URL` zurück.

**Nicht unterstützt** (ergibt `400`): Ausleih-/Inventarstatus
(`/inventar/status/…`), PDF-Links, Attachment- und Stream-URLs, interne
Kartenlinks, fremde Hosts, Links mit Query-Parametern, Fragment oder
Zugangsdaten.

Der Server ruft den übergebenen Link **niemals** ab. Er wird nur lokal geparst,
strukturell gegen `PUBLIC_BASE_URL` oder den bisherigen `APP_BASE_URL`-Origin
geprüft und dann als Token gegen die eigene Datenbank verwendet.

### Anfrage

```bash
curl -X POST "https://orlina.example/api/public/v1/status" \
  -H "Content-Type: application/json" \
  -d '{"statusUrl":"https://orlina.example/status/abc123"}'
```

Nur `application/json`, Body maximal 8 KiB, nur das Feld `statusUrl`.

### Antwort — Antrag

```json
{
  "type": "application",
  "statusUrl": "https://orlina.example/status/abc123",
  "receiptPdfUrl": "https://orlina.example/status/abc123/pdf",
  "number": "A_0042_2026",
  "submittedAt": "2026-08-04T10:15:00.000Z",
  "updatedAt": "2026-08-05T08:30:00.000Z",
  "application": {
    "title": "Grillabend am FB5",
    "applicant": "Max Mustermann",
    "approvedAmountCents": 35000
  },
  "status": {
    "name": "In Bearbeitung",
    "resubmittedAt": null,
    "archived": false
  },
  "publicNote": "Bitte reiche noch eine Quittung nach.",
  "documents": [
    {
      "kind": "finance_request",
      "label": "Finanzantrag",
      "filename": "Finanzantrag.pdf",
      "mimeType": "application/pdf",
      "downloadUrl": "https://orlina.example/api/status/abc123/attachment/12"
    }
  ],
  "availableActions": {
    "canUploadDocuments": true,
    "canResubmit": false,
    "canReceipt": true,
    "submitMode": "receipt"
  }
}
```

`availableActions` spiegelt, was die Webansicht gerade anbietet:
`submitMode` ist `resubmission` (Nachreichung), `receipt` (Quittung) oder
`null` (kein Einreichen-Knopf). Bei archivierten Anträgen ist
`canUploadDocuments` `false` und `submitMode` `null`. Die Aktionen selbst laufen
über die Weboberfläche — dieser Endpunkt stellt nur den Status bereit.

### Antwort — Feedback

```json
{
  "type": "feedback",
  "statusUrl": "https://orlina.example/feedback/status/xyz789",
  "receiptPdfUrl": "https://orlina.example/feedback/status/xyz789/pdf",
  "number": "F_0042_2026",
  "submittedAt": "2026-08-04T10:15:00.000Z",
  "updatedAt": "2026-08-05T08:30:00.000Z",
  "feedback": {
    "area": "Bibliothek",
    "submitterName": "Max Mustermann",
    "text": "Die Öffnungszeiten sollten verlängert werden."
  },
  "status": { "name": "In Bearbeitung" },
  "publicNote": null,
  "documents": [],
  "availableActions": { "canUploadDocuments": false, "submitMode": null }
}
```

Bereich, Name und Text stammen aus dem **Snapshot** der Einreichung — bearbeitet
das Gremium intern, ändert sich die Antwort nicht. Feedback hat keine Anhänge
und keine öffentlichen Aktionen.

### Was NICHT ausgegeben wird

Karten-, Board- und Status-IDs, Positionen, interne Notizen, Kommentare,
Aktivitätsverlauf, Zuweisungen, Prioritäten, Dateisystem- oder Nextcloud-Pfade,
der hochladende interne Nutzer — und der **Studierendenausweis**, weder als
Eintrag noch als Download-Link.

Der Token erscheint nicht als eigenes Feld; er steckt bereits in `statusUrl`.

### Fehler

| Code | Bedeutung |
|------|-----------|
| `400` | Fehlender oder ungültiger Link, fremder Origin, nicht unterstützter Pfad, ungültiges JSON, unbekanntes Feld |
| `404` | Vorgang nicht gefunden |
| `413` | Body größer als 8 KiB |
| `415` | Content-Type ist nicht `application/json` |
| `429` | Rate-Limit — `Retry-After` beachten |
| `500` | Unerwarteter interner Fehler (generische Meldung) |

`404` ist bewusst **identisch** für unbekannten Token, gelöschten Vorgang und
Token des falschen Typs (Feedback-Token auf dem Antragspfad und umgekehrt).
Fehlermeldungen enthalten weder Token noch Link.

### Polling

Die App darf regelmäßig abfragen — das Limit von 600 Anfragen pro IP und Minute
ist dafür ausgelegt. Bei `429` den Header `Retry-After` beachten. Antworten
tragen `Cache-Control: no-store` und `Referrer-Policy: no-referrer` und dürfen
nicht zwischengespeichert werden.

---

## Idempotenz — so muss die App es machen

Mobile Netze brechen Verbindungen ab. Ohne Idempotenz entstünde bei jedem Retry
ein **weiterer Antrag** bzw. ein weiteres Feedback. Deshalb ist der Header bei
`POST /applications` **und** `POST /feedback` Pflicht. Beide nutzen dieselbe
Mechanik, aber **getrennte Scopes** (`public-application` bzw. `public-feedback`)
— derselbe Key kann also einmal für einen Antrag und einmal für ein Feedback
verwendet werden, ohne zu kollidieren.

> `POST /status` braucht **keinen** `Idempotency-Key`: Der Endpunkt ist rein
> lesend und legt nichts an. Er ist beliebig oft wiederholbar.

1. Für einen neuen Entwurf **eine UUID** als `Idempotency-Key` erzeugen.
2. Key und Entwurf **lokal auf dem Gerät speichern**.
3. Antrag absenden.
4. Bei **Timeout oder Netzwerkfehler denselben Key und dieselben Daten** erneut
   senden.
5. **Erst nach erfolgreicher Antwort** den Status-Link speichern und den lokalen
   Entwurf als abgeschlossen markieren.
6. Für einen wirklich neuen Antrag bzw. ein neues Feedback einen **neuen** Key
   erzeugen.
7. **Niemals** denselben Key für unterschiedliche Einreichungen verwenden.

### Verhalten im Detail

| Fall | Ergebnis |
|------|----------|
| Neuer Key | Antrag wird angelegt → `201` |
| Bekannter Key, **identische** Daten | Nichts wird erneut angelegt → `200` + `Idempotency-Replayed: true`, dieselbe `statusUrl`/`receiptPdfUrl`/`number` |
| Bekannter Key, **veränderte** Daten | `409 Conflict` |
| Bekannter Key, **anderer Client** | `409 Conflict` |
| Bekannter Key, Einreichung inzwischen **gelöscht** | `409 Conflict` (neuen Key verwenden) |

Ein Replay legt **keine** zweite Karte an, speichert **keine** Dateien erneut
(bekannte Schlüssel werden vor dem Speichern der Uploads geprüft),
schreibt **keinen** weiteren Aktivitätseintrag und verbraucht **keine** weitere
Antragsnummer.

Zwei wirklich parallele Requests mit demselben Key erzeugen genau **eine** Karte
(serialisiert über einen PostgreSQL-Transaktions-Advisory-Lock).

Nach einem fehlgeschlagenen und vollständig zurückgerollten Request ist derselbe
Key **weiterhin verwendbar** — es bleibt kein blockierender Datensatz zurück.

### Bindung an den Client

Ein Replay gibt den **geheimen Status-Link** der ursprünglichen Einreichung
zurück. Damit ein erratener oder abgefangener Schlüssel nicht den Vorgang eines
fremden Einreichers preisgibt, wird zum Schlüssel eine **pseudonyme
Client-Kennung** gespeichert (HMAC der Adresse — nie die Adresse selbst, kein
Cookie, kein Login). Passt sie beim Replay nicht, antwortet die API mit `409`
statt mit dem Status-Link.

Die Fehlermeldung unterscheidet **nicht** zwischen „andere Daten" und „anderer
Client" — sonst ließe sich damit prüfen, ob ein bestimmter Schlüssel bereits
vergeben ist.

**Für die App heißt das:** Wechselt das Netz zwischen Absenden und Retry (WLAN →
Mobilfunk, Zellwechsel), kann derselbe Schlüssel `409` ergeben, obwohl der
Antrag noch nicht angekommen ist. Richtige Reaktion auf `409`: **einen neuen
Schlüssel erzeugen** und erneut senden. Ob die erste Einreichung durchkam, lässt
sich anschließend über den zurückgelieferten Status-Link prüfen.

> Grenze: Die Kennung ist eine Adresse, kein Gerät. Hinter demselben NAT
> (Hochschulnetz, Mobilfunk-Carrier) teilen sich viele Clients eine Kennung —
> dort schützt die Bindung nicht. Sie hebt die Hürde, sie ersetzt keinen
> zufälligen Schlüssel: **UUID v4 verwenden.**

### Aufbewahrungsfrist: 30 Tage

Ein Idempotenz-Datensatz wird **30 Tage** nach seiner Anlage automatisch
entfernt. Danach verhält sich derselbe Key wie ein neuer: Ein Retry **nach**
Ablauf der Frist legt eine **zweite** Einreichung an und liefert `201` statt
`200`. Für den vorgesehenen Zweck — Wiederholung nach Timeout, Netzabbruch oder
Offline-Phase — ist die Frist mehr als ausreichend; ein Client sollte einen
Entwurf ohnehin nicht wochenlang unabgeschlossen liegen lassen.

Der Wert ist absichtlich endlich: Ohne Frist wüchse die Schlüsseltabelle
unbegrenzt mit.

### Was zählt als „identisch"?

Verglichen wird ein kanonischer SHA-256-Fingerprint aus den **geprüften** Werten
— also genau denen, die in der Karte landen (bereinigt und getrimmt):

* `locationId`, `title`, `applicant`, `email`,
* Vorhandensein jedes der vier Datei-Slots,
* serverseitig ermitteltem MIME-Typ und **Inhalts-Hash** jeder vorhandenen Datei.

Bewusst **nicht** enthalten sind Dateiname, Multipart-Boundary und Feld-
reihenfolge. Ein logisch identischer Retry ergibt also denselben Fingerprint,
auch wenn der HTTP-Client die Multipart-Kodierung anders zusammensetzt.

---

## Rate-Limits

Bewusst großzügig, weil native Geräte hinter gemeinsam genutzten
Mobilfunk-/Carrier-NAT-Adressen erscheinen (viele Nutzer teilen sich eine IP).

| Endpunkt | Grenze |
|----------|--------|
| `POST /applications` (Burst) | 60 pro IP und Minute |
| `POST /applications` (Backstop) | 500 pro IP und Stunde |
| `GET /locations` | 300 pro IP und Minute |
| `POST /feedback` (Burst) | 100 pro IP und Minute |
| `POST /feedback` (Backstop) | 500 pro IP und Stunde |
| `GET /feedback-areas` | 300 pro IP und Minute |
| `POST /status` | 600 pro IP und Minute (kein Tageslimit) |

Anträge und Feedback haben **eigene Buckets**: Ein Ansturm auf die
Feedback-API verbraucht nichts vom Kontingent der Antrags-API und umgekehrt.

Burst und Backstop haben **getrennte Buckets** — ein Treffer des einen ersetzt
den anderen nicht. Bei Überschreitung: `429` als JSON mit `Retry-After`.

Die API-Limits sind **vollständig getrennt** vom Limit des Browserformulars: Ein
Treffer hier lässt das Formular unberührt und umgekehrt. Idempotenz ersetzt das
Rate-Limit nicht.

IP-Adressen werden nicht im Klartext gespeichert, sondern nur als HMAC
pseudonymisiert (siehe `lib/rate-limit.ts`).

---

## Sicherheit des Status-Links

`statusUrl` ist ein **geheimer öffentlicher Bearer-Link**: Wer ihn hat, sieht die
öffentliche Statusansicht des Antrags. Er nutzt denselben kryptografisch
zufälligen 30-stelligen Token wie das Browserformular — es gibt keinen
zusätzlichen, schwächeren API-Token.

Für die App bedeutet das:

* Den Link **lokal und vertraulich** speichern.
* **Nicht loggen**, nicht in Absturzberichte oder Analytics geben, nicht teilen.
* Bei aktivierter Empfangsbestätigung wird der Link zusätzlich an die angegebene E-Mail-Adresse gesendet. Ohne diese Bestätigung kann ein verlorener Link nicht wiederhergestellt werden.

Öffentlich abrufbar sind über den Token nur Finanzantrag, Anlage A/B und
nachgereichte Dateien. Der **Studierendenausweis bleibt intern** und wird über
keine token-basierte Route ausgeliefert.

Beim **Feedback** gilt dasselbe für den Link. Die Feedback-Statusseite zeigt den
**Snapshot der Einreichung** (`feedback_submissions`), nicht die womöglich
später intern bearbeiteten Kartendaten — interne Notizen werden dadurch nicht
versehentlich öffentlich. Ausnahme ist `applicantNote`, der bewusst öffentliche
Hinweis des Gremiums.

---

## Betrieb

Bei großen Uploads muss der Reverse-Proxy mitspielen. Die Beispielkonfiguration
[`deploy/nginx.conf.example`](../deploy/nginx.conf.example) setzt
`client_max_body_size 105m` (4 × 25 MB + Overhead) — dieselbe Grenze gilt für
diese API. Ohne passende Einstellung antwortet **nginx** mit `413`, bevor die
Anwendung den Request überhaupt sieht. Für `POST /feedback` (reines JSON, 32 KiB)
spielt das keine Rolle.

**Migrationen:** Die Feedback-Tabellen kommen mit Migration `0054`; sie wird beim
Containerstart automatisch angewendet und ist rein additiv.


## E-Mail-Empfangsbestätigungen

**Client-Anpassung erforderlich:** Neue Antragseinreichungen benötigen `email`, auch wenn Bestätigungen ausgeschaltet sind; fehlende oder ungültige Adressen ergeben `400`. Bei Feedback ist `email` optional, eine angegebene Adresse muss aber gültig sein (sonst `400`). Die Adresse gehört zum Idempotenz-Fingerprint; eine geänderte Adresse mit demselben Schlüssel ergibt `409`. Bestehende Einreichungen behalten ihre Links und benötigen keine nachträgliche Adresse.

Der Admin aktiviert Bestätigungen unter `/admin/email` je öffentlichem Ziel-Board und Einreichungsart (Finanzantrag, Feedback oder Inventaranfrage). SMTP muss ebenfalls aktiviert sein. Die Einreichungsantwort bleibt unverändert. Versand erfolgt nach dem Commit aus einer dauerhaften Warteschlange; SMTP-Ausfälle verhindern keine Einreichung. Die Mail enthält den persönlichen Status-Link und ausschließlich die erzeugte Eingangsbestätigung als PDF, keine hochgeladenen Dateien oder internen Notizen. Die Kontaktadresse erscheint in keiner öffentlichen Antwort. Ein E-Mail-Empfang beweist keine Berechtigung an anderen Anträgen.

### Bestätigter Status und gesperrte Anträge

Bei konfigurierten Sperrspalten veröffentlicht ein noch unbestätigter interner
Spaltenwechsel keinen neuen öffentlichen Status. Erst die endgültige Sperrbestätigung
übernimmt ihn. Weitere Spaltenwechsel bereits gesperrter Karten werden sofort
sichtbar. Die bestehenden `availableActions`-Felder berücksichtigen die Sperre:
Allgemeine Nachträge sind nicht mehr möglich, Quittungen bleiben außerhalb von
Archivstatus zulässig. Ohne Receipt-Zielspalte wird ihre Einreichung ohne weiteren
Statuswechsel bestätigt. Interne Sperrmetadaten, Kassenbuchdaten, Bankverbindungen
und Buchungsunterlagen werden nicht in den öffentlichen Vertrag aufgenommen.

## Alternative Formularmodule und Datei-Slots

Die Administration kann zwischen „Standorte“ und „Finanzanträge-Formular“ wechseln.
Es ist höchstens eines aktiv. `/locations` liefert ausschließlich Standorte des
aktiven Moduls; während beide deaktiviert sind, ist die Liste leer und neue
Einreichungen werden abgewiesen. Gespeicherte Statuslinks und bestehende Anträge
bleiben davon unabhängig nutzbar. Nach einem Modulwechsel müssen Clients die
Standortliste neu laden; alte Standort-IDs dürfen nicht weiterverwendet werden.

**Finanzanträge-Modul:** Finanzanträge werden ausschließlich über das
Antragsportal im Browser gestellt (Assistent mit Entwurfslink, gesiegeltes
Antrags-PDF). Die öffentliche API bietet dafür keine Funktion: Standorte dieses
Moduls erscheinen nicht in `/locations`, und `POST /applications` lehnt aktiv im
Portal angebotene Standorte mit „Finanzanträge werden ausschließlich über das
Antragsportal gestellt.“ ab. Deaktivierte oder nicht angebotene Standorte erhalten
dieselbe allgemeine Meldung wie unbekannte („Der gewählte Standort ist nicht
verfügbar.“), damit die Antwort ihre Existenz nicht verrät. Ist das
Finanzanträge-Modul aktiv, ist die Standortliste der API deshalb leer.
`attachmentFields` und `requiredAttachmentFields` bleiben aus Kompatibilitätsgründen
im Schema, werden aber nicht mehr geliefert; beim Standort-Modul gilt unverändert:
alle vier Slots sind verfügbar, Finanzantrag und Studierendenausweis sind Pflicht.

Für Portal-Anträge liefert `POST /api/public/v1/status` den bisherigen Vertrag ohne neue
Felder: keine Positionen, keine Bankdaten, keine Fassungen und keinen Bescheid.
Zurückgezogene Anträge melden `canUploadDocuments`, `canResubmit` und `canReceipt`
als `false`.

### Archiv-Trigger bei Antragsboards

Nextcloud-Archiv-Trigger funktionieren auf normalen Boards und Antragsboards wie bisher. Eine Archiv-Spalte setzt `archived: true` und sperrt öffentliche Uploads einschließlich Quittungen; Statusabfrage und Uploadvalidierung verwenden dieselbe Regel. Ohne Archiv-Sperre erlaubt eine gesperrte Karte weiterhin ausschließlich Quittungen im freigegebenen Quittungsbereich. Ausschließlich die interne Done-Spalte und ihr automatisches Erledigt-Archiv entfallen auf Antragsboards. Bestehende Token und Antwortstrukturen ändern sich nicht.

Bei einer noch unbestätigten Sperrspalte bleibt der bisherige öffentliche Status
einschließlich seiner Uploadregeln bestehen. Der Nextcloud-Upload für die neue
Archivspalte beginnt ebenfalls erst nach der internen Sperrbestätigung. Danach
greifen deren Archivregeln unmittelbar, auch wenn der externe Upload fehlschlägt
und wiederholt werden muss. Die öffentliche API erhält keine Sperr- oder
Archivierungsaktion und keine zusätzlichen Daten.


## Papierkorb und Verfügbarkeit

Mit Worteingabe gelöschte Ressourcen werden 30 Tage intern aufbewahrt. Währenddessen sind sie und ihre abhängigen Inhalte über normale Ansichten, direkte Downloads sowie API/MCP nicht verfügbar (bei bestehenden Einzelressourcen-Endpunkten wie nicht vorhandene Daten, in Listen ausgelassen). Dies gilt auch für öffentliche Antrags-/Status-Tokens; dort werden keine Papierkorb-Metadaten offengelegt. Gelöschte Gruppen vermitteln keine Berechtigungen. Eine Wiederherstellung durch Admins reaktiviert die erhaltenen Daten und Freigaben, ohne Inhalte neu zu erzeugen. Antragsboards und Kassenbücher dürfen nur Admins in den Papierkorb verschieben.

Es wurden keine Bearer- oder MCP-Funktionen für Löschen ganzer Ressourcen, Papierkorbverwaltung oder Kassenbuch hinzugefügt. Wiederherstellen (`WIEDERHERSTELLEN`) und endgültiges Löschen (`ENDGÜLTIG`) sind geschützte, sessiongebundene Admin-Aktionen. Nach 720 Stunden ist die Wiederherstellung gesperrt; die automatische endgültige Bereinigung läuft täglich ab 03:00 Uhr Europe/Berlin. Öffentliche API-Felder und Token-Grenzen bleiben unverändert.


Dateien im Board-Papierkorb sind keine aktiven Kartenanhänge. Sie fehlen sofort in öffentlichen Dateilisten, Statusabfragen und Downloads (404); eine interne Wiederherstellung macht sie nach den bisherigen Sichtbarkeitsregeln wieder verfügbar. Die öffentliche API erhält keine Papierkorb-Endpunkte oder zusätzliche Metadaten.


Nextcloud-Archivaufträge werden bei bestätigten Status-/Sperränderungen transaktional in einer internen Auftragsliste gespeichert. Ein Serverabbruch oder ein paralleler Upload verliert den Auftrag nicht; der interne Worker übernimmt ihn erneut. Erfolgsvermerk, Aktivität und Bestätigung des Auftrags sind atomar. Bestätigter öffentlicher Status, Sperren und Live-Anwendbarkeit bleiben Voraussetzung. Die Auftragsliste und ihre Bearbeitung erhalten keine externen REST-/MCP-Endpunkte; öffentliche Antworten enthalten weiterhin weder Archivpfade noch Auftrags- oder Zugangsdaten.


Die optionale Nextcloud-Archivierung von Kassenbuch-Anweisungen ist ausschließlich ein interner, sessiongebundener Ablauf. Nur der Kassenbucheigentümer verwaltet die verschlüsselte Verbindung. Beim Erteilen der Anweisung wird ein dauerhafter Auftrag gespeichert; keine externen REST-/MCP-Endpunkte erlauben Konfiguration, Buchen oder Bearbeiten der Archivaufträge. Öffentliche Antrags-/Status-Token geben weder Kassenbuchdateien noch Archivpfade, Zugangsdaten oder Jobmetadaten aus. Bestehende Buchungswerte und ihre Unveränderlichkeit bleiben erhalten.


Im Board-Papierkorb liegende Karten gelten auch für öffentliche Statusabfragen
und zugehörige Dokumentabrufe als nicht verfügbar. Nach berechtigter
Wiederherstellung über die interne Oberfläche funktioniert der ursprüngliche
Status-Link wieder. Es gibt keine öffentliche Lösch-/Wiederherstellungsfunktion.
