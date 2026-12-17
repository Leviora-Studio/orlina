/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  poweredByHeader: false, // kein "X-Powered-By: Next.js"-Leak
  // node-forge / @signpdf NICHT bundlen: gebündelt bricht node-forge zur
  // Laufzeit (Signieren schlägt fehl), obwohl der Build durchläuft. Als externe
  // Pakete werden sie im Standalone-Server normal aus node_modules geladen.
  serverExternalPackages: [
    "pg",
    "nodemailer",
    "node-forge",
    // pdf-lib MUSS extern sein: @signpdf/placeholder-pdf-lib nutzt sein eigenes
    // pdf-lib aus node_modules. Würde unser pdf-lib gebündelt, gäbe es ZWEI
    // pdf-lib-Instanzen → der Signatur-Platzhalter passt nicht zusammen
    // ("No ByteRangeStrings found"). Extern = eine gemeinsame Instanz.
    "pdf-lib",
    "@signpdf/signpdf",
    "@signpdf/signer-p12",
    "@signpdf/placeholder-pdf-lib",
    "@signpdf/utils",
  ],
  // Swagger-UI-Assets werden zur Laufzeit aus node_modules gelesen (Route
  // /api/public/docs/assets/[file]). Ohne diesen Hinweis nimmt der
  // Standalone-Output sie nicht mit, weil sie nirgends importiert werden.
  outputFileTracingIncludes: {
    // Worker threads load the PDF parser and bundled font/CMap assets at runtime.
    "/api/mcp": ["./scripts/pdf-text-worker.mjs", "./node_modules/pdfjs-dist/legacy/build/*.mjs", "./node_modules/pdfjs-dist/package.json", "./node_modules/pdfjs-dist/cmaps/**/*", "./node_modules/pdfjs-dist/standard_fonts/**/*", "./node_modules/@napi-rs/canvas*/**/*"],
    "/api/v1/cards/*/attachments/*/text": ["./scripts/pdf-text-worker.mjs", "./node_modules/pdfjs-dist/legacy/build/*.mjs", "./node_modules/pdfjs-dist/package.json", "./node_modules/pdfjs-dist/cmaps/**/*", "./node_modules/pdfjs-dist/standard_fonts/**/*", "./node_modules/@napi-rs/canvas*/**/*"],
    // Swagger-Assets stehen nicht im Import-Graph (werden zur Laufzeit gelesen)
    // — beide Asset-Routen brauchen sie deshalb explizit im Standalone-Output.
    "/api/docs/assets/[file]": [
      "./node_modules/swagger-ui-dist/swagger-ui.css",
      "./node_modules/swagger-ui-dist/swagger-ui-bundle.js",
      "./node_modules/swagger-ui-dist/swagger-ui-standalone-preset.js",
    ],
    "/api/public/docs/assets/[file]": [
      "./node_modules/swagger-ui-dist/swagger-ui.css",
      "./node_modules/swagger-ui-dist/swagger-ui-bundle.js",
      "./node_modules/swagger-ui-dist/swagger-ui-standalone-preset.js",
    ],
  },
  experimental: {
    serverActions: {
      // Einzige bewusste Grenze ist MAX_UPLOAD_BYTES (25 MB pro Datei). Das
      // öffentliche Formular sendet bis zu 4 Dateien in EINER Server-Action;
      // das Body-Limit muss die Summe großzügig abdecken, sonst würde Next.js
      // die Anfrage VOR dem Action-Code abweisen (generischer Abbruch statt
      // freundlicher Pro-Datei-Meldung). Bewusst hoch gewählt (≫ 4×25 MB), damit
      // praktisch kein Gesamtlimit greift.
      bodySizeLimit: "150mb",
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Clickjacking-Schutz (interne Seiten mit sensiblen Daten).
          { key: "X-Frame-Options", value: "DENY" },
          // Keine Plugins außer eigenen PDF-Vorschauen und keine fremde <base>-URL.
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'self'; base-uri 'self'" },
          // Kein MIME-Sniffing (greift auch für ausgelieferte Anhänge).
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
      // Swagger-UIs: strikte CSP (nur eigene Skripte, kein Inline-Skript; lib/swagger-ui.ts).
      // Muss nach der Sammelregel stehen, sonst gewinnt deren frame-ancestors-Wert.
      ...["/api/v1/docs", "/api/public/docs"].map(source => ({
        source,
        headers: [{ key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" }],
      })),
      { source: "/oauth/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "no-store" }] },
      { source: "/api/auth/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "no-store" }] },
      { source: "/api/v1/:path*", headers: [{ key: "Cache-Control", value: "no-store" }] },
      { source: "/api/mcp", headers: [{ key: "Cache-Control", value: "no-store" }] },
      { source: "/api/mcp/:path*", headers: [{ key: "Cache-Control", value: "no-store" }, { key: "Referrer-Policy", value: "no-referrer" }] },
      // NACH der Sammelregel, damit dieser Wert gewinnt: Beim Statusabruf wird
      // ein geheimer Status-Link übertragen — hier soll gar kein Referrer
      // hinausgehen, nicht bloß die Origin. Header aus dem Route-Handler
      // reichen nicht, weil die Konfiguration sie überschreibt.
      {
        source: "/api/public/v1/status",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      // Keep the session-bound document routes' privacy contract. The global
      // rule otherwise overrides the no-referrer value set by their handlers.
      // Gleiches gilt für alle internen Datei-, Export- und Berichtsrouten (inline geöffnete
      // PDFs mit externen Links sollen keinen Referrer mitsenden).
      ...[
        "/api/meetings/:path*", "/api/meeting-areas/:path*", "/api/meeting-document/:path*",
        "/api/v1/:path*", "/api/attachment/:path*", "/api/card/:path*", "/api/cashbook/:path*",
        "/api/inventory/:path*", "/api/signature", "/api/receipt-logo", "/api/avatar/:path*",
        "/api/form-document/:path*", "/api/board/:path*",
        "/finanzen/:id/export", "/finanzen/:id/antragsexport/:path*",
        "/intern/kassenbuch/:id/export", "/intern/kassenbuch/:id/report/:path*",
        "/intern/sitzungen/:id/antragsexport/:path*",
      ].map(source => ({
        source,
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      })),
      // Antragsportal: Der Entwurfslink ist geheim (Token im Pfad) und darf nie als Referrer
      // an verlinkte Shops oder Vergleichsangebote gehen.
      { source: "/antrag/entwurf/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "private, no-store" }] },
      // Öffentliche Statusseiten tragen den geheimen Status-Token im Pfad: kein
      // Referrer (auch nicht an die eigene Origin) und kein Zwischenspeichern.
      // SSE-Streams behalten ihr eigenes Cache-Control (no-transform, sonst puffert die Kompression).
      ...["/status/:path*", "/feedback/status/:path*", "/inventar/status/:path*", "/api/status/:token/attachment/:path*", "/api/inventar/status/:token/attachment/:path*"].map(source => ({
        source,
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "private, no-store" }],
      })),
      ...["/api/status/:token/stream", "/api/inventar/status/:token/stream"].map(source => ({
        source,
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      })),
      // Die PDF-Vorschau wird im Assistenten eingebettet (nur gleiche Origin).
      { source: "/antrag/entwurf/:token/vorschau", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'self'" }, { key: "X-Frame-Options", value: "SAMEORIGIN" }] },
    ];
  },
};

export default nextConfig;
