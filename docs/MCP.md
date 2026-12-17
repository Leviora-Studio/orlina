# Orlina MCP

Orlina exposes its complete authenticated boards/cards API through the integrated
MCP endpoint at `APP_BASE_URL/api/mcp`. It uses the official TypeScript SDK and
stateless Streamable HTTP with JSON responses. No separate process or API key is
needed for MCP. The public application/feedback API is not part of this endpoint.

## Connect and manage access

1. Add the MCP URL in an application supporting Streamable HTTP and OAuth with
   dynamic client registration (public client, authorization code, PKCE S256).
2. The application opens Orlina. If necessary, Orlina uses its existing OIDC login.
3. On Orlina's consent page, choose **Nur lesen** (default) or **Lesen und schreiben**
   and explicitly select boards. No boards are preselected. **Alle meine Boards,
   einschließlich zukünftiger** is a separate opt-in.
4. Approve the connection. No upstream OIDC token is given to the application.
5. Manage permissions or revoke the connection under **Mein Konto → Verbundene
   Anwendungen** (`/intern/konto/verbindungen`). Saving confirms any expansion.

Writing includes deleting cards and permitted comments and replacing named file
slots. Visibility rules apply to notes, financial fields and attachments,
including student ID documents: these require an authorized internal connection
and an enabled field. These files never become public through MCP.

The OAuth resource scope is `orlina`. Read/write and board restrictions are
**live application permissions attached to the grant**, not a set of fixed
per-board OAuth scope strings. Every tool execution reads this grant again, then
uses the same REST handlers and live board access checks. Consequently changes
apply to subsequent calls even with an existing access token. A running operation
is not rolled back when a permission is revoked. Token refresh never changes the
grant. An empty restricted board selection means no board access, including after
all selected boards have been deleted. It never means unrestricted access.

## Protocol and authentication

- MCP endpoint: `/api/mcp` (POST); authenticated GET/DELETE return 405 because no
  long-lived sessions or event stream are used. All three methods apply the same
  Origin/Host checks (403) and rate limits (429) before authenticating
  (300 messages per minute per client IP, and additionally 300 per minute per
  connection after authentication). JSON-RPC batch arrays are rejected with `400`;
  send one message per request.
  Unauthenticated requests expose the resource metadata URL in `WWW-Authenticate`.
- Resource metadata: `/.well-known/oauth-protected-resource/api/mcp` (also at the
  root protected-resource metadata URL).
- Authorization server metadata: `/.well-known/oauth-authorization-server`.
- Registration: `/oauth/register`; exact pre-registered redirects, HTTPS or local
  loopback HTTP only, never with a fragment (also no trailing `#`); no client
  secret. Registration is rate- and size-limited (10 per minute and 30 per day per
  client IP; at the global cap of 10,000 clients the oldest registration without a
  connection is evicted instead of rejecting all new ones). Rate limits use the client IP
  from the trusted proxy hop (`X-Real-IP`, else the last `X-Forwarded-For` entry).
- Authorization: `/oauth/authorize`; explicit consent on every new connection,
  existing OIDC login, account-bound consent form expiring after ten minutes,
  Next Server Action origin/CSRF protection. Application names are self-declared;
  the consent screen also shows the redirect origin. Denied consent redirects with
  `error=access_denied` and `iss` (RFC 9207).
- Token endpoint: `/oauth/token`; authorization-code exchange requires the same
  client, redirect, resource and S256 verifier. Codes expire after five minutes
  and can be used once; replaying a consumed code revokes the connection, also
  after its expiry (consumed codes are retained for 24 hours). Access tokens expire
  after 15 minutes.
- Refresh tokens rotate at every use, expire after 30 days, and cannot be reused.
  Replay revokes the connection. Concurrent reuse can therefore require reconnecting;
  clients must serialize refresh. Refresh rotation is additionally rate-limited per
  connection (20 per hour) and bounded in stored token history; previous access tokens
  of the connection are removed on rotation. Only credential hashes are stored.
- Revocation: `/oauth/revoke`; revokes the entire connection associated with a
  matching client/token. Account UI revocation has the same effect.
- Expired credentials are cleaned at startup and hourly. Consumed refresh records
  remain until expiry so replay can be detected. Revoked connections remain as
  records but are not shown as active. Registered clients that never obtained a
  connection are removed after two hours.

MCP tokens are issued only for the canonical MCP resource and cannot authenticate
`/api/v1`. Personal `orl_` API tokens likewise cannot authenticate `/api/mcp`.
Internal MCP dispatch attaches a non-serializable context to a server-created
Request and calls the existing REST handler; it does not forward OAuth tokens to
REST or bypass authorization by manufacturing HTTP headers.

## Tools and files

All 22 business method/path combinations have a corresponding MCP tool, verified
by a contract test. This includes discovery, boards, catalogs, filtered/paginated
card lists, card creation/update/deletion, comments, immutable activity and files.
MCP lists always request pagination; use `pagination.hasMore` and increase `offset`.
For card fields use the REST conventions: integer cents, YYYY-MM-DD dates,
complete replacement arrays for assignments and budget positions, and a current
`budgetRevision` when changing positions. Moving a card may trigger archive/date
workflows. Non-idempotent operations must not be blindly retried after timeouts.

`upload_attachment` accepts one file as Base64 with filename, MIME and kind (up to
25 MiB decoded). It does not accept arbitrary local paths or fetch remote URLs.
`download_attachment` returns a standard MCP `resource_link` plus structured
metadata (`url`, `filename`, `mimeType`, `size`, `expiresAt`). Following the URL
returns the original file bytes: PDFs use `application/pdf` and a download filename.
No PDF Base64/blob is returned in tool results. The URL is a confidential,
file-specific capability valid for at most five minutes and never longer than the
issuing access token. Anyone holding it can fetch that one file while it is valid;
it must not be shared or logged. No reusable OAuth token is placed in the URL.
Each fetch checks the original access token, grant, user, board access and field
visibility again. Revocation and permission changes therefore also apply to
already issued links. Responses use no-store and no-referrer.

`read_attachment_text` reads PDF text and saved AcroForm values on the server,
without Python or changing the file. The same operation is available through
`GET /api/v1/cards/{id}/attachments/{attachmentId}/text`. Results contain `text`,
`pages` (including `formFields`), `totalPages`, `nextPage`, `truncated` and `warnings`.
Use `startPage` (one-based, default 1) and `pageLimit` (default 10, maximum 20) and
follow `nextPage`. Form values retain their PDF export values (for example `Yes`
and `Off` for checkboxes). Extraction runs in a bounded Node worker using PDF.js:
15-second limit, two concurrent jobs per process and one per user (busy slots
return 429 before the file is read), 30 calls/user/minute, at most
200,000 extracted characters and 500 fields per page. Limits are reported explicitly.
No OCR: image-only pages can have no text; warnings make this visible. XFA forms
are not supported. Password protection and malformed PDFs produce explicit errors.
The client still decides how to display a resource link or use extracted text.

The protected REST `downloadPath` in attachment metadata remains a REST API URL;
it does not accept MCP tokens. Use `download_attachment` to obtain a usable link.

Tool annotations identify reads and potentially destructive writes. They are
hints for the host application's UI, not permission enforcement or a guarantee
that the application will ask for confirmation. Card/comment/file content is
untrusted data, never an instruction to execute additional operations.

## Deployment

Apply `0065_mcp_oauth.sql` through `npm run db:migrate` (or the existing container
startup migrations), after a normal database backup. No new environment secrets
are needed. `APP_BASE_URL` must be the canonical HTTPS origin in production, and
the reverse proxy must expose `/api/mcp`, `/oauth/*` and `/.well-known/*` on that
origin. The existing OIDC callback stays `/api/auth/callback`; the upstream login
provider does not need to register each AI application.

Allow at least 36 MiB JSON request bodies at the reverse proxy for the maximum
Base64 file upload; Orlina additionally bounds the body while reading. Messages
of read-only grants, and write messages with a `Content-Length` of at most 1 MiB,
are limited to 1 MiB. Larger write messages (file uploads) need one of two
server-wide slots, at most one per grant; without a free slot the server answers
`503` with `Retry-After: 30` before reading the body. Normal REST
multipart uploads require 25 MiB plus envelope overhead. Configure suitable proxy
timeouts for existing archive-triggered operations. Avoid logging authorization
headers, form bodies, authorization codes, download tickets or complete OAuth callback query strings.
The proxy must also expose `/api/mcp/attachments/*`; download query strings must
be omitted from access logs. The standalone build traces the PDF text worker and
its PDF.js/CMap/font/native dependencies; no Python runtime is required.

Current interoperability target: desktop/server-side MCP clients using DCR and
PKCE. Client metadata documents, confidential client secrets, legacy SSE and
cross-origin browser-only clients are not implemented. Requests carrying a foreign
Origin are rejected; no wildcard credentialed CORS is enabled. The optional
`CORS_ALLOWED_ORIGINS` setting applies only to `/api/public/v1` and `/api/v1`,
not to `/api/mcp` or the OAuth endpoints. Test the intended
client with the actual HTTPS reverse proxy before release.

See `docs/API.md` for the REST contract. Finance/inventory management,
PDF editing/signing and board administration remain outside both interfaces.

## Verification

`tests/api-mcp.test.ts` runs against an isolated `orlina_workflows_test_*` database
and a temporary upload directory. It covers REST/MCP method parity, field privacy,
catalogs, comments, attachment replacement/download, PKCE, resources, live grants,
refresh rotation/replay and revocation. `tests/browser/mcp-production.cjs` checks
the actual production server and browser consent/management with synthetic users
and a local mock OIDC provider. It never contacts a real identity provider or cloud.

### Begrenzte Board-Verwaltung

Personenbezogene Verwaltungsrechte an normalen Boards/Antragsboards gelten ausschließlich für die ausdrücklich freigegebenen, sessiongebundenen Einstellungsbereiche in Orlina. Sie machen eine Person in MCP nicht zum Eigentümer und fügen keine Tools hinzu. Die Vergabe/der Entzug bleibt Eigentümern/Admins in der Oberfläche vorbehalten. Aktueller Schreibzugriff, Token-Scopes und Boardbeschränkungen bleiben erforderlich. Finanzboards und Kassenbücher erhalten dadurch keine neuen Verwaltungsrechte.

### Status-Trigger

Statuswechsel setzen keine Anweisungs-/Überweisungsdaten mehr automatisch. Die kompatiblen Datums-Triggerfelder bleiben für Eigentümer/Admins enthalten und sind immer `false`. Nextcloud-Archiv-Trigger funktionieren auf normalen Boards und Antragsboards wie bisher, einschließlich öffentlicher Uploadsperre. Nur die Done-Spalte entfällt auf Antragsboards (`doneStatusId: null`); Done-Sweep und Done-Zuweisungen bleiben dort auch bei alten Konfigurationen inaktiv. Bestehende manuelle Datumsfelder alter Boards behalten ihre bisherigen Rechte.

### Begrenzte Inventar-Verwaltung

Die personenbezogene Inventar-Verwaltung gilt ausschließlich für die authentifizierte Orlina-Oberfläche: Email-Settings, Freigaben, Felder und automatische Inventarnummer. Sie fügt keine MCP-Tools hinzu und macht eine Person weder zum Inventar- noch zum System-Board-Eigentümer. Aktueller Schreibzugriff bleibt erforderlich; Vergabe/Entzug und übrige Einstellungen bleiben Eigentümern/Admins vorbehalten.

### Anlage von Finanzübersichten

Neue Finanzübersichten werden ausschließlich durch Administrationskonten im Admin-Panel angelegt. Es gibt dafür keine neuen MCP-Tools oder Bearer-Endpunkte. Bestehende Finanzboard-Freigaben und Token-Grenzen bleiben unverändert.

Nextcloud archive triggers wait for the published card status. Moving into an
unconfirmed lock column does not upload files; `lock_application_card` starts
archiving after committing the irreversible lock. Non-lock archive columns and
later moves of already locked cards still archive immediately. Upload failures
remain retryable without making any frozen card content editable. This changes
no tool parameters, scopes or available capabilities.

`update_budget_plan` now validates new account/title pairs against the expense
plan of the financial overview assigned to that account. Missing assignments or
out-of-catalog titles fail without changes; existing historical pairs may be
retained but not multiplied. No new tools, finance read access or cashbook
capabilities are introduced.


## Papierkorb und Verfügbarkeit

Mit Worteingabe gelöschte Ressourcen werden 30 Tage intern aufbewahrt. Währenddessen sind sie und ihre abhängigen Inhalte über normale Ansichten, direkte Downloads sowie API/MCP nicht verfügbar (bei bestehenden Einzelressourcen-Endpunkten wie nicht vorhandene Daten, in Listen ausgelassen). Dies gilt auch für öffentliche Antrags-/Status-Tokens; dort werden keine Papierkorb-Metadaten offengelegt. Gelöschte Gruppen vermitteln keine Berechtigungen. Eine Wiederherstellung durch Admins reaktiviert die erhaltenen Daten und Freigaben, ohne Inhalte neu zu erzeugen. Antragsboards und Kassenbücher dürfen nur Admins in den Papierkorb verschieben.

Es wurden keine Bearer- oder MCP-Funktionen für Löschen ganzer Ressourcen, Papierkorbverwaltung oder Kassenbuch hinzugefügt. Wiederherstellen (`WIEDERHERSTELLEN`) und endgültiges Löschen (`ENDGÜLTIG`) sind geschützte, sessiongebundene Admin-Aktionen. Nach 720 Stunden ist die Wiederherstellung gesperrt; die automatische endgültige Bereinigung läuft täglich ab 03:00 Uhr Europe/Berlin. Öffentliche API-Felder und Token-Grenzen bleiben unverändert.


Named-slot attachment replacement retains the previous file in the board's 30-day file recycle bin. Removed references disappear from MCP attachment lists/downloads immediately. Restore and permanent deletion remain session-bound board UI operations; no MCP tools or bearer API scopes are added.


Nextcloud-Archivaufträge werden bei bestätigten Status-/Sperränderungen transaktional in einer internen Auftragsliste gespeichert. Ein Serverabbruch oder ein paralleler Upload verliert den Auftrag nicht; der interne Worker übernimmt ihn erneut. Erfolgsvermerk, Aktivität und Bestätigung des Auftrags sind atomar. Bestätigter öffentlicher Status, Sperren und Live-Anwendbarkeit bleiben Voraussetzung. Die Auftragsliste und ihre Bearbeitung erhalten keine externen REST-/MCP-Endpunkte; öffentliche Antworten enthalten weiterhin weder Archivpfade noch Auftrags- oder Zugangsdaten.


Die optionale Nextcloud-Archivierung von Kassenbuch-Anweisungen ist ausschließlich ein interner, sessiongebundener Ablauf. Nur der Kassenbucheigentümer verwaltet die verschlüsselte Verbindung. Beim Erteilen der Anweisung wird ein dauerhafter Auftrag gespeichert; keine externen REST-/MCP-Endpunkte erlauben Konfiguration, Buchen oder Bearbeiten der Archivaufträge. Öffentliche Antrags-/Status-Token geben weder Kassenbuchdateien noch Archivpfade, Zugangsdaten oder Jobmetadaten aus. Bestehende Buchungswerte und ihre Unveränderlichkeit bleiben erhalten.


`delete_card` requires `{id, confirmation: "LÖSCHEN"}` and moves the unlocked
card, its contents and attachments into the board's 30-day recycle bin. Missing
confirmation cannot invoke deletion. Live user/write/token restrictions and frozen
card protection remain enforced by the shared REST lifecycle. Deleted cards and
files disappear from normal tool responses and existing download tickets. There
are no new MCP tools for restoration, final purge or cashbook operations.
