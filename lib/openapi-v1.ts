// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { extraPaths, extraSchemas, cardSearchParameters, paginationSchema } from "@/lib/openapi-v1-extras";
import { API_RATE_LIMIT, API_TOKEN_PREFIX } from "@/lib/api-token";
import { CARD_FIELD_KEYS } from "@/lib/constants";
import { MAX_AMOUNT_CENTS } from "@/lib/money";

/**
 * OpenAPI 3.1 der INTERNEN API (`/api/v1`) — EINZIGE Quelle.
 *
 * `GET /api/v1/openapi.json` liefert dieses Dokument aus (nur mit Web-Session);
 * `docs/openapi-v1.yaml` wird daraus per `npm run openapi:internal:yaml`
 * erzeugt.
 *
 * Bewusst STRIKT getrennt von `lib/openapi-public.ts`: Die öffentliche
 * Spezifikation beschreibt die unauthentifizierten Endpunkte für native Apps,
 * diese hier die token-geschützte interne API. Kein Pfad steht in beiden
 * Dokumenten, und öffentliche Clients sehen keine internen Modelle.
 *
 * Die Angaben sind aus dem Code abgeleitet (Route-Handler, `lib/api.ts`,
 * `lib/api-cards.ts`, `lib/api-token.ts`); es werden weder Endpunkte erfunden
 * noch Berechtigungen beschönigt.
 */

// Kartenfeld-Schlüssel, wie sie `visibleFields` ausgibt — direkt aus der
// Implementierung, damit die Doku nicht veraltet.
const FIELD_KEYS = [...CARD_FIELD_KEYS];

const AUTH_DESCRIPTION = `Alle Endpunkte verlangen einen persönlichen API-Token:

\`\`\`
Authorization: Bearer ${API_TOKEN_PREFIX}…
\`\`\`

Tokens werden unter **Mein Konto → API-Tokens** (\`/intern/konto\`) erstellt. Ein Token ist an **einen Nutzer** gebunden und erbt dessen Rechte — er ist **keine** pauschale Administratorberechtigung.

**Rechtestufe (\`scope\`)**: \`write\` erlaubt lesende und schreibende Zugriffe, \`read\` nur \`GET\` (sonst \`403\`).

**Board-Beschränkung**: Ein Token kann auf bestimmte Boards begrenzt werden. Die Beschränkung wirkt **zusätzlich** zur Live-Zugriffsprüfung des Nutzers und kann nur einschränken, nie erweitern. Nicht erlaubte Boards verhalten sich wie nicht vorhanden (\`404\`).

**Anfragegrenzen**: höchstens ${API_RATE_LIMIT.perIp} Anfragen pro Minute je Client-IP (vor der Tokenprüfung) und ${API_RATE_LIMIT.perToken} pro Minute je Token. Darüber antwortet jeder Endpunkt mit \`429\` und \`Retry-After\` (Sekunden). Einzelne Endpunkte haben zusätzliche, engere Grenzen.`;

/** 429 — Anfragegrenze überschritten (gilt für alle Operationen, siehe authApi). */
const rateLimited = {
  description: "Zu viele Anfragen (Grenze je Client-IP bzw. je Token oder eine engere Grenze des Endpunkts). `Retry-After` nennt die Wartezeit in Sekunden.",
  headers: { "Retry-After": { description: "Wartezeit in Sekunden.", schema: { type: "integer", minimum: 1 } } },
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorResponse" },
      example: { error: "Zu viele Anfragen. Bitte später erneut versuchen." },
    },
  },
} as const;

/** Ergänzt jede Operation ohne eigene 429-Antwort um die allgemeine Anfragegrenze. */
function withRateLimitResponses<T extends { paths: object }>(spec: T): T {
  for (const item of Object.values(spec.paths) as Record<string, unknown>[]) {
    for (const operation of Object.values(item)) {
      const responses = (operation as { responses?: Record<string, unknown> } | null)?.responses;
      if (responses && !("429" in responses)) responses[429] = rateLimited;
    }
  }
  return spec;
}

/** 401 — kein/ungültiger Token. */
const unauthorized = {
  description:
    "Kein oder ungültiger API-Token. Der Header `Authorization: Bearer …` fehlt, ist fehlerhaft, der Token wurde widerrufen oder das Konto ist deaktiviert.",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorResponse" },
      example: {
        error: "Ungültiger oder fehlender API-Token.",
        hint: `Header 'Authorization: Bearer ${API_TOKEN_PREFIX}…' setzen.`,
      },
    },
  },
} as const;

/** 404 — auch bei fehlendem Zugriff (die Existenz wird nicht preisgegeben). */
const notFoundBoard = {
  description:
    "Board nicht gefunden — **oder** der Nutzer hat keinen Zugriff darauf, **oder** der Token ist auf andere Boards beschränkt. Bewusst identisch, damit die Existenz fremder Boards nicht preisgegeben wird.",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorResponse" },
      example: { error: "Board nicht gefunden." },
    },
  },
} as const;

const notFoundCard = {
  description:
    "Karte nicht gefunden — **oder** kein Zugriff auf ihr Board, **oder** der Token ist auf andere Boards beschränkt.",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorResponse" },
      example: { error: "Karte nicht gefunden." },
    },
  },
} as const;

/** 403 — Token or live board grant is read-only. */
const forbiddenWrite = {
  description:
    "Schreibzugriff verweigert: Der Token hat nur Lese-Rechte (`scope=read`) oder dem Nutzer fehlt live das Board-Schreibrecht.",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorResponse" },
      examples: {
        readOnly: {
          summary: "Token nur lesend",
          value: { error: "Dieser Token hat nur Lese-Rechte (scope=read)." },
        },
      },
    },
  },
} as const;

const badRequest = {
  description:
    "Ungültige Eingabe: kaputtes JSON, unbekanntes Body-Feld, Schema-Verstoß, ein am Board **deaktiviertes** Feld, eine nicht zum Board gehörende `statusId`, eine unbekannte `priorityId`/`accountId`, ein für das Board nicht freigegebenes neues `accountId`, ein Nutzer ohne Board-Zugriff oder `archived: true` (manuelles Archivieren gibt es nicht).",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ValidationError" },
      examples: {
        schema: {
          summary: "Schema-Verstoß",
          value: {
            error: "Ungültige Eingabe.",
            issues: [{ path: "title", message: "String must contain at least 1 character(s)" }],
          },
        },
        fieldDisabled: {
          summary: "Feld am Board deaktiviert",
          value: { error: "Feld 'budgetTitle' ist auf diesem Board nicht aktiviert." },
        },
      },
    },
  },
} as const;

const payloadTooLarge = {
  description:
    "Request-Body größer als 1 MB (1.000.000 Byte). Die Grenze gilt beim Lesen, auch ohne `Content-Length` (chunked/HTTP-2).",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorResponse" },
      example: { error: "Request-Body zu groß." },
    },
  },
} as const;

const conflictLoanBoard = {
  description:
    "Leihvorgang-Board: Dessen Karten werden ausschließlich über das Inventar verwaltet, die API ist dort nur lesend.",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorResponse" },
      example: {
        error:
          "Leihvorgang-Board: Karten werden über das Inventar verwaltet (API nur lesend).",
      },
    },
  },
} as const;

/** 409 beim Ändern: Leihvorgang-Board, dauerhaft gesperrte Karte, Antragsportal-Felder, gebuchte Karte. */
const conflictCardUpdate = {
  description:
    "Konflikt: Leihvorgang-Board (Karten werden über das Inventar verwaltet, API nur lesend), die Karte ist dauerhaft gesperrt (nur `statusId`/`position` bleiben änderbar), die Felder eines Antragsportal-Antrags stammen aus dem Antrag selbst, oder eine Karte mit verbindlichen Kassenbuchbuchungen soll nach „Verfallen“, „Abgelehnt“ oder „Zurückgezogen“ verschoben werden.",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorResponse" },
      example: {
        error:
          "Leihvorgang-Board: Karten werden über das Inventar verwaltet (API nur lesend).",
      },
    },
  },
} as const;

/** 409 beim Löschen: Leihvorgang-Board, dauerhaft gesperrte Karte oder Papierkorb-Konflikt. */
const conflictCardDelete = {
  description:
    "Konflikt: Leihvorgang-Board (Karten werden über das Inventar verwaltet, API nur lesend), die Karte ist dauerhaft gesperrt und nicht löschbar, oder der Papierkorb lehnt das Verschieben mit einer Meldung ab.",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorResponse" },
      example: { error: "Diese Karte ist dauerhaft gesperrt." },
    },
  },
} as const;

const boardIdParam = {
  name: "id",
  in: "path",
  required: true,
  description: "Board-ID.",
  schema: { type: "integer", format: "int32", minimum: 1 },
} as const;

const archivedParam = {
  name: "archived",
  in: "query",
  required: false,
  description:
    "Archivierte (weggeräumte) Karten. Ohne Angabe werden **nur aktive** Karten geliefert; `true` liefert **nur** archivierte, `all` beide.",
  schema: { type: "string", enum: ["false", "true", "all"] },
} as const;

const cardExample = {
  id: 42,
  budgetMode: "single",
  budgetRevision: 0,
  boardId: 1,
  statusId: 10,
  statusName: "Eingegangen",
  lockedAt: null,
  lockedBy: null,
  publicStatusId: 10,
  position: 0,
  title: "Grillabend am FB5",
  locationId: 4,
  archivedAt: null,
  createdAt: "2026-01-02T10:15:00.000Z",
  updatedAt: "2026-01-02T10:15:00.000Z",
  applicant: "Max Mustermann",
  number: "A_0042_2026",
  priorityId: 3,
  assigneeUserIds: [7],
  deadline: "2026-02-01",
  approvedAmountCents: 25000,
  notes: null,
};

// POST/PATCH laden die Karte nach dem Schreiben FRISCH und ohne Join —
// `statusName` (und `boardName`) fehlen dort. Eigenes Antwort-Beispiel, damit
// Clients diese Felder nicht aus dem Beispiel „lernen" und dann vermissen.
const { statusName: _nurInListenAntworten, ...cardWriteResponseExample } =
  cardExample;

export const openApiV1Spec = withRateLimitResponses({
  openapi: "3.1.0",
  info: {
    title: "Orlina Internal API",
    // Version des DOKUMENTS (semver) — gleiche Konvention wie in
    // lib/openapi-public.ts. NICHT die Pfad-Version: die steckt im Namespace
    // `/api/v1` und im Feld `version` der Discovery-Antwort und bleibt `v1`.
    version: "1.0.0",
    summary: "Token-geschützte API für Boards und Karten.",
    description: `Interne REST-API von Orlina für **eigene Werkzeuge und Integrationen**.

${AUTH_DESCRIPTION}

**Diese Dokumentation und die Spezifikation sind selbst anmeldepflichtig** (Orlina-Web-Session). Die Anmeldung dient nur dem Öffnen der Doku — für „Try it out" wird zusätzlich ein API-Token über **Authorize** benötigt, und die aufgerufene Route prüft ihn unabhängig davon erneut.

Die **öffentliche** API für native Apps ist getrennt dokumentiert unter \`/api/public/docs\`.`,
    license: { name: "AGPL-3.0-only" },
  },
  servers: [{ url: "/", description: "Diese Instanz" }],
  tags: [
    { name: "Allgemein", description: "Token prüfen und Endpunkte entdecken." },
    { name: "Boards", description: "Zugängliche Boards, Spalten und Feldkonfiguration." },
    { name: "Karten", description: "Karten lesen, anlegen, ändern, verschieben und löschen." },
    { name: "Kommentare", description: "Kommentare an Karten lesen, anlegen, bearbeiten und löschen." },
    { name: "Anhänge", description: "Sichtbare Kartenanhänge auflisten, herunterladen, hochladen und als Text lesen." },
  ],
  // Gilt für ALLE Operationen; keine Ausnahme, jeder /api/v1-Endpunkt
  // authentifiziert über authApi().
  security: [{ BearerAuth: [] }],
  paths: {
    ...extraPaths,
    "/api/v1": {
      get: {
        tags: ["Allgemein"],
        operationId: "getApiInfo",
        summary: "API-Information",
        description:
          "Bestätigt den Token und listet die verfügbaren Endpunkte. Nützlich, um Token, Rechtestufe und Board-Beschränkung zu prüfen.\n\n**Berechtigung:** jeder gültige Token.",
        responses: {
          200: {
            description: "Token gültig.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiInfo" },
              },
            },
          },
          401: unauthorized,
        },
      },
    },
    "/api/v1/boards": {
      get: {
        tags: ["Boards"],
        operationId: "listBoards",
        summary: "Zugängliche Boards auflisten",
        description:
          "Alle Boards, die der Token-Nutzer sehen darf: eigene Boards, direkte Freigaben, Freigaben über eine Gruppe und — bei Administratoren — alle Boards. Ein auf bestimmte Boards beschränkter Token sieht nur die Schnittmenge.\n\n**Berechtigung:** Board-Zugriff des Nutzers (`canAccessBoard`).",
        responses: {
          200: {
            description: "Liste der zugänglichen Boards.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["boards"],
                  properties: {
                    boards: {
                      type: "array",
                      items: { $ref: "#/components/schemas/Board" },
                    },
                  },
                },
              },
            },
          },
          401: unauthorized,
        },
      },
    },
    "/api/v1/boards/{id}": {
      get: {
        tags: ["Boards"],
        operationId: "getBoard",
        summary: "Board mit Spalten und sichtbaren Feldern",
        description:
          "Board, seine Status-Spalten (nach `position`) und die am Board **aktivierten** Kartenfelder.\n\n**Berechtigung:** Board-Zugriff. `isInstructionTrigger`, `isTransferTrigger`, `isReceiptTrigger` an den Spalten sowie `ownerId`, `receiptToStatusId`, `resubmitStatusId` am Board erscheinen nur für Board-Verwalter (Eigentümer oder Administrator). Mehrere Spalten können Quittungs-Auslöser sein. Nextcloud-Archiv-Trigger stehen auf normalen Boards und Antragsboards zur Verfügung. Die Done-Spalte ist ausschließlich auf normalen Boards verfügbar; Antragsboards liefern `doneStatusId: null`. Die kompatiblen Datums-Trigger-Metadaten sind nur für Eigentümer/Admins enthalten und immer false.",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "Board-ID.",
            schema: { type: "integer", format: "int32", minimum: 1 },
          },
        ],
        responses: {
          200: {
            description: "Board, Spalten und aktivierte Kartenfelder.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/BoardDetail" },
              },
            },
          },
          401: unauthorized,
          404: notFoundBoard,
        },
      },
    },
    "/api/v1/boards/{id}/cards": {
      get: {
        tags: ["Karten"],
        operationId: "listBoardCards",
        summary: "Karten eines Boards auflisten",
        description:
          "Karten des Boards, sortiert nach Spalten- und Kartenposition. Immer paginiert (`limit` Standard 50, höchstens 100). Am Board **deaktivierte** Felder werden nicht ausgeliefert — die API zeigt nie mehr als die Weboberfläche.\n\n**Berechtigung:** Board-Zugriff.",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "Board-ID.",
            schema: { type: "integer", format: "int32", minimum: 1 },
          },
          {
            name: "statusId",
            in: "query",
            required: false,
            description: "Nur Karten dieser Spalte. Ungültige oder außerhalb des int32-Bereichs liegende Werte ergeben 400.",
            schema: { type: "integer", format: "int32", minimum: 1 },
          },
          archivedParam,
          ...cardSearchParameters.filter(p => !["archived", "statusId"].includes(p.name)),
        ],
        responses: {
          200: {
            description: "Karten des Boards.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/CardList" },
                example: { cards: [cardExample], pagination: { limit: 50, offset: 0, hasMore: false } },
              },
            },
          },
          400: badRequest,
          401: unauthorized,
          404: notFoundBoard,
        },
      },
      post: {
        tags: ["Karten"],
        operationId: "createCard",
        summary: "Karte auf einem Board anlegen",
        parameters: [boardIdParam],
        description:
          "Legt eine Karte an. Pflichtfeld ist `title`. Ohne `statusId` landet sie in der **ersten** Spalte, ohne `position` am Ende der Spalte. Ist die Board-Nummerierung aktiv, wird automatisch eine Antragsnummer vergeben.\n\n**Berechtigung:** Board-Schreibrecht **und** Token mit `scope=write`. Alle aktivierten Kartenfelder einschließlich `number`, `instructionDate` und `transferDate` dürfen geschrieben werden. Am Board deaktivierte Felder werden abgelehnt.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/CardCreate" },
              examples: {
                minimal: {
                  summary: "Nur Titel",
                  value: { title: "Grillabend am FB5" },
                },
                mitFeldern: {
                  summary: "Mit weiteren Feldern",
                  value: {
                    title: "Grillabend am FB5",
                    applicant: "Max Mustermann",
                    priorityId: 3,
                    deadline: "2026-02-01",
                    approvedAmountCents: 25000,
                  },
                },
              },
            },
          },
        },
        responses: {
          201: {
            description: "Karte angelegt.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/CardEnvelope" },
                example: { card: cardWriteResponseExample, budgetPositions: [] },
              },
            },
          },
          400: badRequest,
          401: unauthorized,
          403: forbiddenWrite,
          404: notFoundBoard,
          409: conflictLoanBoard,
          413: payloadTooLarge,
        },
      },
    },
    "/api/v1/me/cards": {
      get: {
        tags: ["Karten"],
        operationId: "listMyCards",
        summary: "Mir zugewiesene Karten auflisten",
        description:
          "Alle dem Token-Nutzer **zugewiesenen** Karten board-übergreifend, inklusive `boardName` und `statusName`. Immer paginiert (`limit` Standard 50, höchstens 100). Beschränkt auf die zugänglichen (und vom Token erlaubten) Boards; deaktivierte Felder werden je Board ausgeblendet.\n\n**Berechtigung:** jeder gültige Token; die Ergebnismenge folgt den Board-Zugriffen des Nutzers.",
        parameters: cardSearchParameters,
        responses: {
          200: {
            description: "Zugewiesene Karten.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/CardList" },
                example: {
                  cards: [{ ...cardExample, boardName: "Antragsboard" }],
                  pagination: { limit: 50, offset: 0, hasMore: false },
                },
              },
            },
          },
          400: badRequest,
          401: unauthorized,
          404: {
            ...notFoundBoard,
            description:
              "Der Filter `boardId` verweist auf ein Board, das nicht existiert, für den Nutzer nicht zugänglich ist oder vom Token ausgeschlossen wird.",
          },
        },
      },
    },
    "/api/v1/cards/{id}": {
      get: {
        tags: ["Karten"],
        operationId: "getCard",
        summary: "Karte abrufen",
        description:
          "Einzelne Karte inklusive `statusName` und `boardName`.\n\n**Berechtigung:** Zugriff auf das Board der Karte.",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "Karten-ID.",
            schema: { type: "integer", format: "int32", minimum: 1 },
          },
        ],
        responses: {
          200: {
            description: "Karte.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/CardEnvelope" },
                example: { card: { ...cardExample, boardName: "Antragsboard" }, budgetPositions: [] },
              },
            },
          },
          401: unauthorized,
          404: notFoundCard,
        },
      },
      patch: {
        tags: ["Karten"],
        operationId: "updateCard",
        summary: "Karte ändern oder verschieben",
        description:
          "Ändert die übergebenen Felder; nicht übergebene bleiben unberührt, `null` löscht ein Feld.\n\n**Verschieben:** `statusId` setzen — die Karte landet am Ende der Zielspalte, ein Aktivitätseintrag entsteht und die weiterhin verfügbaren Trigger greifen wie in der Oberfläche (Nextcloud-Archiv auf normalen Boards und Antragsboards; Done nur auf normalen Boards; keine automatische Datumssetzung). Ein Statuswechsel setzt Nachreichungsmarkierung und Done-Archivierungsfrist entsprechend zurück. Mit zusätzlichem `position` wird an eine bestimmte Stelle einsortiert.\n\n**Wiederherstellen:** `archived: false` holt eine weggeräumte Karte zurück. `archived: true` wird mit `400` abgelehnt — manuelles Archivieren gibt es auch im Web nicht.\n\n**Berechtigung:** Board-Schreibrecht **und** `scope=write`; alle aktivierten Kartenfelder einschließlich `number`, `instructionDate` und `transferDate` dürfen geändert werden. Alternativ erlaubt eine konfigurierte Bürokraft-Regel mit bestehendem Leserecht und `scope=write` ausschließlich einen Body mit genau `statusId`, wenn die aktive Karte aus einer erlaubten Ausgangsspalte in eine erlaubte andere Zielspalte wechselt. Schreibfreigaben haben Vorrang; Misch-Patches, Positionsänderungen und Wiederherstellungen sind für reine Bürokraft-Berechtigungen gesperrt.",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "Karten-ID.",
            schema: { type: "integer", format: "int32", minimum: 1 },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/CardWrite" },
              examples: {
                verschieben: {
                  summary: "In Spalte 12 an zweite Position",
                  value: { statusId: 12, position: 1 },
                },
                feldLoeschen: {
                  summary: "Deadline entfernen",
                  value: { deadline: null },
                },
                wiederherstellen: {
                  summary: "Archivierte Karte zurückholen",
                  value: { archived: false },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Karte geändert.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/CardEnvelope" },
                example: { card: cardWriteResponseExample, budgetPositions: [] },
              },
            },
          },
          400: badRequest,
          401: unauthorized,
          403: forbiddenWrite,
          404: notFoundCard,
          409: conflictCardUpdate,
          413: payloadTooLarge,
        },
      },
      delete: {
        tags: ["Karten"],
        operationId: "deleteCard",
        summary: "Karte löschen",
        description:
          "Verschiebt die ungesperrte Karte mit ihren Inhalten und Anhängen für 30 Tage in den Papierkorb des Boards. Erfordert den JSON-Body `{\"confirmation\":\"LÖSCHEN\"}`. Wiederherstellung und endgültige Löschung erfolgen über die Oberfläche.\n\n**Berechtigung:** Board-Schreibrecht **und** `scope=write`. Jeder Nutzer mit Board-Schreibrecht darf löschen; reine Lesefreigaben erlauben keine Änderungen. Direkte und Gruppenfreigaben werden kombiniert, die höchste Stufe gilt.",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "Karten-ID.",
            schema: { type: "integer", format: "int32", minimum: 1 },
          },
        ],
        requestBody: { required:true, content:{ "application/json":{ schema:{ type:"object", required:["confirmation"],properties:{confirmation:{type:"string",const:"LÖSCHEN"}},additionalProperties:false}, example:{confirmation:"LÖSCHEN"} } } },
        responses: {
          200: {
            description: "Karte in den Board-Papierkorb verschoben.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["ok"],
                  properties: { ok: { type: "boolean", const: true } },
                },
                example: { ok: true },
              },
            },
          },
          400: badRequest,
          401: unauthorized,
          403: forbiddenWrite,
          404: notFoundCard,
          409: conflictCardDelete,
          413: payloadTooLarge,
        },
      },
    },
  },
  components: {
    securitySchemes: {
      BearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "API-Token",
        description: `Persönlicher API-Token aus **Mein Konto → API-Tokens**, gesendet als \`Authorization: Bearer ${API_TOKEN_PREFIX}…\`.

Der Token gilt nur im Rahmen der Rechte seines Nutzers. Die Anmeldung an dieser Dokumentationsseite ersetzt ihn **nicht**.`,
      },
    },
    schemas: {
      ...extraSchemas,
      ErrorResponse: {
        type: "object",
        required: ["error"],
        properties: {
          error: { type: "string", description: "Lesbare Fehlermeldung." },
          hint: {
            type: "string",
            description: "Optionaler Hinweis zur Behebung (nur bei 401).",
          },
        },
      },
      ValidationError: {
        type: "object",
        required: ["error"],
        properties: {
          error: { type: "string" },
          issues: {
            type: "array",
            description: "Feldbezogene Verstöße (nur bei Schema-Fehlern).",
            items: {
              type: "object",
              required: ["path", "message"],
              properties: {
                path: {
                  type: "string",
                  description: "Punktnotation des Feldes, z. B. `title`.",
                },
                message: { type: "string" },
              },
            },
          },
        },
      },
      ApiInfo: {
        type: "object",
        required: ["api", "version", "authenticatedAs", "token", "endpoints"],
        properties: {
          api: { type: "string", examples: ["Orlina API"] },
          version: { type: "string", examples: ["v1"] },
          authenticatedAs: {
            type: "object",
            required: ["id", "username", "role"],
            properties: {
              id: { type: "integer", format: "int32" },
              username: { type: "string" },
              role: {
                type: "string",
                enum: ["admin", "template_manager", "user"],
              },
            },
          },
          token: {
            type: "object",
            required: ["scope", "boards"],
            properties: {
              scope: {
                type: "string",
                enum: ["read", "write"],
                description: "Rechtestufe des Tokens.",
              },
              boards: {
                description:
                  "Board-Beschränkung: Liste der erlaubten IDs oder der Text `all`.",
                oneOf: [
                  { type: "array", items: { type: "integer", format: "int32" } },
                  { type: "string", const: "all" },
                ],
              },
            },
          },
          endpoints: {
            type: "object",
            description: "Pfad → Kurzbeschreibung.",
            additionalProperties: { type: "string" },
          },
        },
      },
      Board: {
        type: "object",
        required: ["id", "name", "description", "role", "doneStatusId", "isApplicationBoard", "completedStatusId", "createdAt"],
        properties: {
          id: { type: "integer", format: "int32" },
          name: { type: "string" },
          description: { type: ["string", "null"] },
          ownerId: {
            type: "integer",
            format: "int32",
            description:
              "Nur für Board-Verwalter (Eigentümer/Administrator) enthalten — sonst fehlt das Feld ganz.",
          },
          role: {
            type: "string",
            enum: ["owner", "admin", "member"],
            description: "Rolle des Token-Nutzers bezogen auf dieses Board.",
          },
          isApplicationBoard: { type: "boolean" },
          completedStatusId: { type: ["integer", "null"], description: "Spalte vollständig abgeschlossener Anträge." },
          doneStatusId: {
            type: ["integer", "null"],
            format: "int32",
            description: "Spalte, die vom Done-Sweep archiviert wird (null = aus). Auf Antragsboards immer null; dort gibt es kein automatisches Erledigt-Archiv.",
          },
          receiptToStatusId: {
            type: ["integer", "null"], format: "int32",
            description: "Zielspalte nach Quittungseinreichung; null = aus. Nur für Board-Verwalter enthalten.",
          },
          resubmitStatusId: {
            type: ["integer", "null"], format: "int32",
            description: "Spalte für Nachreichungen; null = aus. Nur für Board-Verwalter enthalten.",
          },
          createdAt: { type: "string", format: "date-time" },
        },
      },
      BoardStatus: {
        type: "object",
        required: ["id", "name", "position", "isArchiveTrigger", "isLockColumn"],
        properties: {
          id: { type: "integer", format: "int32" },
          name: { type: "string" },
          position: { type: "integer", format: "int32" },
          isLockColumn: { type: "boolean", description: "Öffentlicher Status wird bei ungesperrten Anträgen erst nach ausdrücklicher Sperre bestätigt." },
          isArchiveTrigger: {
            type: "boolean",
            description: "Beim Erreichen greift die optionale Nextcloud-Archivierung auf normalen Boards und Antragsboards.",
          },
          isInstructionTrigger: {
            type: "boolean",
            description:
              "Veraltetes Kompatibilitätsfeld, immer false. Nur für Eigentümer/Admins enthalten; keine automatische Datumssetzung.",
            deprecated: true,
          },
          isTransferTrigger: {
            type: "boolean",
            description: "Veraltetes Kompatibilitätsfeld, immer false. Nur für Eigentümer/Admins enthalten; keine automatische Datumssetzung.",
            deprecated: true,
          },
          isReceiptTrigger: {
            type: "boolean",
            description: "Quittungs-Quellspalte; mehrere erlaubt. Benötigt receiptToStatusId, Archiv-Sperre hat Vorrang. Nur für Board-Verwalter enthalten.",
          },
        },
      },
      BoardDetail: {
        type: "object",
        required: ["board", "statuses", "visibleFields"],
        properties: {
          board: { $ref: "#/components/schemas/Board" },
          statuses: {
            type: "array",
            items: { $ref: "#/components/schemas/BoardStatus" },
          },
          visibleFields: {
            type: "array",
            description:
              "Am Board aktivierte Kartenfelder (bei eingerichtetem Quittungsbereich auch `receipts`). Nicht enthaltene Felder werden weder gelesen noch geschrieben. Ausnahmen: `event_date` und `submitter_email` sind reine UI-Felder und werden über REST/MCP weder ausgegeben noch geschrieben.",
            items: { type: "string", enum: FIELD_KEYS },
          },
        },
      },
      Card: {
        type: "object",
        description:
          "Karte. **Optionale Felder erscheinen nur, wenn sie am Board aktiviert sind** — die Liste unten zeigt alle möglichen. Beträge sind Integer in **Cent**, Datumsfelder `YYYY-MM-DD`.",
        required: [
          "id",
          "budgetMode",
          "budgetRevision",
          "boardId",
          "statusId",
          "lockedAt",
          "lockedBy",
          "publicStatusId",
          "position",
          "title",
          "locationId",
          "archivedAt",
          "createdAt",
          "updatedAt",
        ],
        properties: {
          id: { type: "integer", format: "int32" },
          boardId: { type: "integer", format: "int32" },
          statusId: { type: "integer", format: "int32" },
          lockedAt: { type: ["string", "null"], format: "date-time", description: "Dauerhaft eingefroren; nur statusId/position und neue Quittungen bleiben schreibbar." },
          lockedBy: { type: ["integer", "null"] },
          publicStatusId: { type: ["integer", "null"], description: "Zuletzt bestätigter öffentlicher Status; null bedeutet Bestätigung ausstehend." },
          statusName: { type: "string" },
          boardName: {
            type: "string",
            description: "Bei Kartenlisten und Kartendetails mit Boardbezug (`GET /cards`, `GET /boards/{id}/cards`, `GET /cards/{id}`, `GET /me/cards`).",
          },
          position: { type: "integer", format: "int32" },
          title: { type: "string" },
          locationId: {
            type: ["integer", "null"],
            format: "int32",
            description:
              "Herkunfts-Standort aus dem öffentlichen Antragsformular; null bei manuell angelegten Karten.",
          },
          archivedAt: {
            type: ["string", "null"],
            format: "date-time",
            description: "Zeitpunkt der Archivierung; null = aktiv.",
          },
          createdAt: { type: "string", format: "date-time" },
          updatedAt: { type: "string", format: "date-time" },
          applicant: { type: ["string", "null"] },
          number: { type: ["string", "null"], description: "Antragsnummer." },
          budgetTitle: { type: ["string", "null"] },
          budgetMode: { type: "string", enum: ["single", "positions"], description: "In positions mode accountId/budgetTitle are null and card amounts are automatically computed totals." },
          budgetRevision: { type: "integer", minimum: 0, description: "Optimistic revision required when replacing budgetPositions." },
          priorityId: { type: ["integer", "null"], format: "int32" },
          accountId: { type: ["integer", "null"], format: "int32" },
          assigneeUserIds: {
            type: "array",
            items: { type: "integer", format: "int32" },
          },
          creatorUserId: { type: ["integer", "null"], format: "int32" },
          deadline: { type: ["string", "null"], format: "date" },
          meeting: {
            type: ["string", "null"],
            format: "date",
            description: "Auf Antragsboards aus verknüpften Sitzungen abgeleitet und dort über REST/MCP nicht direkt schreibbar.",
          },
          decisionRef: { type: ["string", "null"] },
          instructionDate: { type: ["string", "null"], format: "date" },
          transferDate: { type: ["string", "null"], format: "date" },
          requestedAmountCents: { type: ["integer", "null"] },
          approvedAmountCents: { type: ["integer", "null"] },
          actualAmountCents: { type: ["integer", "null"] },
          notes: { type: ["string", "null"] },
          applicantNote: {
            type: ["string", "null"],
            description: "Öffentlicher Hinweis, sichtbar auf der Statusseite des Antragstellers.",
          },
        },
      },
      CardEnvelope: {
        type: "object",
        required: ["card", "budgetPositions"],
        properties: { card: { $ref: "#/components/schemas/Card" }, budgetPositions: { type: "array", description: "GET/PATCH detail and POST response: stable ordered positions from the same snapshot as card totals/revision, only board-visible fields. Empty in single mode. List responses contain card totals only; request detail for allocations.", items: { $ref: "#/components/schemas/BudgetPosition" } } },
      },
      BudgetPosition: {
        type: "object", additionalProperties: false,
        required: ["id", "position"],
        description: "Read-only projection. Amounts are nullable integer cents. Board-hidden fields are omitted. Strip position before writing; cardId is never exposed.",
        properties: {
          id: { type: "string", format: "uuid" },
          position: { type: "integer", readOnly: true },
          budgetTitle: { type: ["string", "null"], maxLength: 60 },
          description: { type: ["string", "null"], maxLength: 1000 },
          accountId: { type: "integer", minimum: 1, description: "Required existing account for each stored position." },
          requestedAmount: { type: ["integer", "null"], minimum: 0, maximum: MAX_AMOUNT_CENTS },
          approvedAmount: { type: ["integer", "null"], minimum: 0, maximum: MAX_AMOUNT_CENTS },
          actualAmount: { type: ["integer", "null"], minimum: 0, maximum: MAX_AMOUNT_CENTS },
        },
      },
      CardList: {
        type: "object",
        required: ["cards", "pagination"],
        properties: {
          cards: { type: "array", items: { $ref: "#/components/schemas/Card" } },
          pagination: paginationSchema,
        },
      },
      BudgetPositionWrite: {
        type: "object", additionalProperties: false,
        required: ["id", "budgetTitle", "description", "accountId"],
        description: "Stable, unique UUID per row; array order determines stored order. Omitted amounts remain unchanged (new rows: null; initial first row: previous card value). Hidden amount fields MUST be omitted from the payload (sending any hidden amount key returns 400). Each amount and its total are limited to 2,000,000,000 cents.",
        properties: {
          id: { type: "string", format: "uuid" },
          budgetTitle: { type: ["string", "null"], maxLength: 60 },
          description: { type: ["string", "null"], maxLength: 1000 },
          accountId: { type: "integer", format: "int32", minimum: 1 },
          requestedAmount: { type: ["integer", "null"], minimum: 0, maximum: MAX_AMOUNT_CENTS },
          approvedAmount: { type: ["integer", "null"], minimum: 0, maximum: MAX_AMOUNT_CENTS },
          actualAmount: { type: ["integer", "null"], minimum: 0, maximum: MAX_AMOUNT_CENTS },
        },
      },
      CardCreate: {
        allOf: [{ $ref: "#/components/schemas/CardWrite" }],
        required: ["title"],
        description: "Create with optional budgetPositions in one atomic transaction. budgetRevision may be omitted or 0 when positions are supplied. Without positions it must be omitted.",
        properties: { budgetRevision: { const: 0 } },
      },
      CardWrite: {
        type: "object",
        description:
          "Schreibbare Kartenfelder. **Unbekannte Felder werden mit `400` abgelehnt** (Tippfehler-Schutz). Bei `PATCH` sind alle Felder optional; bei `POST` ist `title` erforderlich. `null` löscht ein Feld.",
        additionalProperties: false,
        properties: {
          budgetPositions: { type: "array", minItems: 1, maxItems: 100, items: { $ref: "#/components/schemas/BudgetPositionWrite" }, description: "Atomic full replacement; PATCH requires the last read budgetRevision. POST supports positions directly. Cannot combine with top-level budgetTitle/accountId/amounts. Board fields budget_title and account must be enabled. Visible prefilled values may be changed on the first transition. A single row returns to single mode only if its description is empty." },
          budgetRevision: { type: "integer", minimum: 0, maximum: 2147483647, description: "Only with budgetPositions. Required for PATCH; on POST omit or set 0. Stale revisions return 400 without changing the card." },
          title: { type: "string", minLength: 1, maxLength: 200 },
          applicant: { type: ["string", "null"], maxLength: 200 },
          budgetTitle: {
            type: ["string", "null"],
            maxLength: 60,
            description:
              "Verknüpfungs-Schlüssel zur Finanzübersicht (max. 60 Zeichen, wie im Haushaltsplan-Editor).",
          },
          number: {
            type: ["string", "null"],
            maxLength: 100,
            description: "Für jeden Nutzer mit Board-Schreibrecht schreibbar, sofern das Feld am Board aktiviert ist.",
          },
          statusId: {
            type: "integer",
            format: "int32",
            minimum: 1,
            description: "Zielspalte; muss zum Board der Karte gehören.",
          },
          position: {
            type: "integer",
            format: "int32",
            minimum: 0,
            description: "0-basierte Position in der Spalte.",
          },
          priorityId: { type: ["integer", "null"], format: "int32", minimum: 1 },
          accountId: { type: ["integer", "null"], format: "int32", minimum: 1 },
          assigneeUserIds: {
            type: "array",
            maxItems: 50,
            items: { type: "integer", format: "int32", minimum: 1 },
            description: "Ersetzt die Zuweisungen vollständig. Alle Nutzer brauchen Board-Zugriff.",
          },
          creatorUserId: {
            type: ["integer", "null"],
            format: "int32",
            minimum: 1,
            description: "Muss Board-Zugriff haben.",
          },
          deadline: { type: ["string", "null"], format: "date" },
          meeting: {
            type: ["string", "null"],
            format: "date",
            description: "Auf Antragsboards (`isApplicationBoard=true`) nicht direkt schreibbar (`400`); das Sitzungsdatum wird dort ausschließlich über Sitzungsverknüpfungen gepflegt.",
          },
          decisionRef: { type: ["string", "null"], maxLength: 200 },
          instructionDate: {
            type: ["string", "null"],
            format: "date",
            description: "Für jeden Nutzer mit Board-Schreibrecht schreibbar, sofern das Feld am Board aktiviert ist.",
          },
          transferDate: {
            type: ["string", "null"],
            format: "date",
            description: "Für jeden Nutzer mit Board-Schreibrecht schreibbar, sofern das Feld am Board aktiviert ist.",
          },
          requestedAmountCents: {
            type: ["integer", "null"],
            minimum: 0,
            maximum: MAX_AMOUNT_CENTS,
          },
          approvedAmountCents: {
            type: ["integer", "null"],
            minimum: 0,
            maximum: MAX_AMOUNT_CENTS,
          },
          actualAmountCents: {
            type: ["integer", "null"],
            minimum: 0,
            maximum: MAX_AMOUNT_CENTS,
          },
          notes: { type: ["string", "null"], maxLength: 20000 },
          applicantNote: { type: ["string", "null"], maxLength: 20000 },
          archived: {
            type: "boolean",
            description:
              "Nur `false` (Wiederherstellen) ist zulässig; `true` wird mit `400` abgelehnt.",
          },
        },
      },
    },
  },
} as const);
