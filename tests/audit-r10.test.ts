// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Pure-logic regression tests for Security Audit Round 10 (ORL-AUD-01 through ORL-AUD-48).
 * Does not require PostgreSQL.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipOffice, zip } from "../lib/zip";
import { inspectWordTemplate } from "../lib/meetings/word-template";
import { wordTemplateFixture } from "./word-template-fixture";
import { openVerifiedFileStream } from "../lib/file-stream";
import { createSlotLimiter } from "../lib/concurrency";
import { parseVmRssBytes, PDF_TEXT_MAX_RSS_BYTES } from "../lib/pdf-text";
import { CARD_CHANGE_TRIGGER_SQL, INVENTORY_CHANGE_TRIGGER_SQL } from "../lib/realtime-triggers";
import { eofBoundaries } from "../lib/application-portal/verify";
import { maskInventoryItemDetail } from "../lib/inventory-field-projection";
import { acquireP12Slot } from "../lib/cert";
import { PdfRenderAborted, PdfRenderTimeout, withRenderDeadline } from "../lib/pdf-render/chromium";
import { validFinanceMotion } from "../lib/meetings/finance-motion";
import { setConfirmedInventoryFlag } from "../lib/inventory-visibility";

const ROOT = join(import.meta.dirname, "..");

function patchDocumentXml(template: Buffer, injectInsideBody: string): Buffer {
  const files = unzipOffice(template).map((f) => {
    if (f.name !== "word/document.xml") return f;
    const xml = f.data.toString("utf8");
    const next = xml.replace("</w:body>", `${injectInsideBody}</w:body>`);
    return { ...f, data: Buffer.from(next, "utf8") };
  });
  return zip(files);
}

test("ORL-AUD-01: Word template rejects HYPERLINK fields split by break/tab/paragraph elements or extra tokens", () => {
  const base = wordTemplateFixture();

  // Safe HYPERLINK remains allowed.
  const safeUrl = patchDocumentXml(
    base,
    `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> HYPERLINK "https://example.org" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>Link</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`,
  );
  assert.ok(inspectWordTemplate(safeUrl));

  const safeBookmark = patchDocumentXml(
    base,
    `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> HYPERLINK \\l "section1" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>Jump</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`,
  );
  assert.ok(inspectWordTemplate(safeBookmark));

  // Break element (<w:tab/>, <w:br/>, <w:cr/>, <w:ptab/>) splitting switch argument from UNC/file target MUST fail.
  for (const breakEl of ["<w:tab/>", "<w:br/>", "<w:cr/>", "<w:ptab/>"]) {
    const crafted = patchDocumentXml(
      base,
      `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> HYPERLINK \\l bm</w:instrText>${breakEl}<w:instrText>file://evil.example/share</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>x</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`,
    );
    assert.throws(() => inspectWordTemplate(crafted), /aktive Inhalte/);
  }

  // Paragraph boundary splitting instruction across two <w:p> MUST fail.
  const paraSplit = patchDocumentXml(
    base,
    `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> HYPERLINK \\l bm</w:instrText></w:r></w:p><w:p><w:r><w:instrText>\\\\attacker\\share</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>x</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`,
  );
  assert.throws(() => inspectWordTemplate(paraSplit), /aktive Inhalte/);

  // Unbalanced quotes MUST fail.
  const unbalanced = patchDocumentXml(
    base,
    `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> HYPERLINK "https://example.org </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>x</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`,
  );
  assert.throws(() => inspectWordTemplate(unbalanced), /aktive Inhalte/);
});

test("ORL-AUD-02: Word template rejects VML o:gfxdata nested OPC archive smuggling", () => {
  const base = wordTemplateFixture();
  const smuggled = patchDocumentXml(
    base,
    `<w:p><w:r><w:pict xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><v:shape id="s1" o:gfxdata="UEsDBBQAAAAIAAAAIQAAAAAAAAAAAAAAAAsAAABkcnMvZG9jLnhtbFBLAQIUAxQAAAAIAAAAIQAAAAAAAAAAAAAAAAsAAAAAAAAAAAAAAIABAAAAAGRycy9kb2MueG1sUEsFBgAAAAABAAEAOTAAAAAkAAAAAAA="/></w:pict></w:r></w:p>`,
  );
  assert.throws(() => inspectWordTemplate(smuggled), /gfxdata|eingebettete|VML|Office/i);
});

test("ORL-AUD-03: PDF text extraction uses isolated subprocess with VmRSS cap (256 MiB)", async () => {
  assert.equal(PDF_TEXT_MAX_RSS_BYTES, 256 * 1024 * 1024);
  assert.equal(parseVmRssBytes("Name:\tnode\nVmSize:\t512000 kB\nVmRSS:\t65536 kB\n"), 65536 * 1024);
  assert.equal(parseVmRssBytes("Name:\tnode\n"), null);

  const src = await readFile(join(ROOT, "lib/pdf-text.ts"), "utf8");
  assert.match(src, /from "node:child_process"/);
  assert.doesNotMatch(src, /from "node:worker_threads"/);
  assert.match(src, /--permission/);
  assert.match(src, /--max-old-space-size=/);
  assert.match(src, /VmRSS|readChildRssBytes/);
});

test("ORL-AUD-04: openVerifiedFileStream holds concurrency slot until stream completes, cancels, or aborts and verifies SHA-256", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orlina-r10-stream-"));
  try {
    const filePath = join(dir, "sample.bin");
    const payload = Buffer.alloc(192 * 1024, 0x41); // 3 × 64 KiB chunks
    await writeFile(filePath, payload);
    const sha = createHash("sha256").update(payload).digest("hex");

    const limiter = createSlotLimiter({ global: 1, perKey: 1 });

    // 1. Slot stays held while stream is open, released after EOF.
    const r1 = limiter.tryAcquire("k");
    assert.ok(r1);
    const opened = await openVerifiedFileStream(filePath, { expectedSha256: sha, release: r1 });
    assert.equal(opened.ok, true);
    assert.equal(limiter.tryAcquire("k"), null, "slot must remain held while streaming");
    const reader = opened.stream.getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    assert.equal(Buffer.concat(chunks).length, payload.length);
    const rAfter = limiter.tryAcquire("k");
    assert.ok(rAfter, "slot must be released once stream finishes");
    rAfter();

    // 2. Slot released on stream cancel.
    const r2 = limiter.tryAcquire("k");
    assert.ok(r2);
    const opened2 = await openVerifiedFileStream(filePath, { release: r2 });
    assert.equal(opened2.ok, true);
    assert.equal(limiter.tryAcquire("k"), null);
    await opened2.stream.cancel();
    const rAfterCancel = limiter.tryAcquire("k");
    assert.ok(rAfterCancel, "slot must be released on stream cancel");
    rAfterCancel();

    // 3. Slot released on AbortSignal abort.
    const controller = new AbortController();
    const r3 = limiter.tryAcquire("k");
    assert.ok(r3);
    const opened3 = await openVerifiedFileStream(filePath, { signal: controller.signal, release: r3 });
    assert.equal(opened3.ok, true);
    controller.abort();
    await new Promise((r) => setTimeout(r, 20));
    const rAfterAbort = limiter.tryAcquire("k");
    assert.ok(rAfterAbort, "slot must be released on signal abort");
    rAfterAbort();

    // 4. SHA-256 mismatch rejects and releases slot immediately.
    const r4 = limiter.tryAcquire("k");
    assert.ok(r4);
    const mismatch = await openVerifiedFileStream(filePath, { expectedSha256: "0".repeat(64), release: r4 });
    assert.deepEqual(mismatch, { ok: false, reason: "checksum_mismatch" });
    const rAfterCorrupt = limiter.tryAcquire("k");
    assert.ok(rAfterCorrupt, "slot must be released on checksum mismatch");
    rAfterCorrupt();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ORL-AUD-06: scripts/migrate.ts shares hardened realtime triggers with lib/realtime.ts", async () => {
  const migrateSrc = await readFile(join(ROOT, "scripts/migrate.ts"), "utf8");
  assert.match(migrateSrc, /ensureRealtimeTriggers/);
  assert.match(migrateSrc, /realtime-triggers/);
  assert.doesNotMatch(migrateSrc, /CREATE OR REPLACE FUNCTION notify_card_change/);

  assert.match(CARD_CHANGE_TRIGGER_SQL, /TG_TABLE_NAME = 'attachments'/);
  assert.match(CARD_CHANGE_TRIGGER_SQL, /'publicCard'/);
  assert.match(INVENTORY_CHANGE_TRIGGER_SQL, /'publicBoard'/);
  assert.match(INVENTORY_CHANGE_TRIGGER_SQL, /'publicLoan'/);
});

test("ORL-AUD-14: finance motion template validation rejects hidden placeholders", () => {
  // Always-public fields allowed with empty visible set; hidden card fields rejected.
  assert.equal(validFinanceMotion("Antrag {{title}} wird behandelt.", new Set()), true);
  assert.equal(validFinanceMotion("Notiz: {{notes}}", new Set()), false);
  assert.equal(validFinanceMotion("Hinweis: {{applicant_note}}", new Set()), false);
  assert.equal(validFinanceMotion("Betrag: {{approved_amount}}", new Set(["approved_amount"])), true);
});

test("ORL-AUD-23: P12 signing pool reserves worker and queue capacity for internal staff over public portal sealing", async () => {
  const pub1 = await acquireP12Slot(undefined, "public");
  // Public may use at most 1 of 2 workers; a second public request queues while internal still runs immediately!
  let pub2Resolved = false;
  const pub2Promise = acquireP12Slot(undefined, "public").then((rel) => {
    pub2Resolved = true;
    return rel;
  });
  // Internal immediately gets the reserved second worker even though pub2 is waiting.
  const internal = await acquireP12Slot("staff:1", "internal");
  assert.equal(pub2Resolved, false, "public request must not consume the reserved internal worker");
  internal();
  pub1();
  const pub2 = await pub2Promise;
  assert.equal(pub2Resolved, true);
  pub2();
});

test("ORL-AUD-25: withRenderDeadline aborts immediately on AbortSignal and invokes cleanup", async () => {
  const ac = new AbortController();
  let cleaned = false;
  const never = new Promise<string>(() => {});
  const p = withRenderDeadline(never, 30_000, () => { cleaned = true; }, ac.signal);
  ac.abort();
  await assert.rejects(() => p, (err: unknown) => err instanceof PdfRenderAborted);
  assert.equal(cleaned, true);

  let cleanedTimeout = false;
  await assert.rejects(
    () => withRenderDeadline(never, 0, () => { cleanedTimeout = true; }),
    (err: unknown) => err instanceof PdfRenderTimeout,
  );
  assert.equal(cleanedTimeout, true);
});

test("ORL-AUD-27 & ORL-AUD-28: nginx.conf.example redacts secret tokens in logs, fixes rate-limit regexes, and bounds default body size", async () => {
  const nginx = await readFile(join(ROOT, "deploy/nginx.conf.example"), "utf8");
  assert.match(nginx, /log_format orlina_redacted/);
  assert.match(nginx, /access_log\s+\S+\s+orlina_redacted;/);
  assert.match(nginx, /map \$uri \$orlina_log_uri/);
  for (const prefix of ["/status/", "/feedback/status/", "/inventar/status/", "/api/status/", "/api/inventar/status/", "/antrag/entwurf/"]) {
    assert.ok(nginx.includes(prefix), `nginx map must redact ${prefix}`);
  }
  const logFormatBlock = nginx.match(/log_format orlina_redacted[\s\S]*?;/)?.[0] ?? "";
  assert.ok(logFormatBlock.includes("$orlina_log_uri"));
  assert.doesNotMatch(logFormatBlock, /\$http_referer|\$request\b|\$request_uri/);
  assert.match(nginx, /api\/v1\|api\/mcp\|login\)\(\/\|\$\)/);
  assert.match(nginx, /client_max_body_size 2m;/);
  assert.match(nginx, /zone=orlina_internal/);
});

test("ORL-AUD-29: .dockerignore excludes .env* and key/cert artifacts while preserving .env.example", async () => {
  const ignore = await readFile(join(ROOT, ".dockerignore"), "utf8");
  const lines = ignore.split(/\r?\n/).map((l) => l.trim());
  for (const entry of [".env*", "**/.env*", "!.env.example", "uploads-local", "*.p12", "*.pfx", "*.pem", "*.key"]) {
    assert.ok(lines.includes(entry), `.dockerignore must include ${entry}`);
  }
});

test("ORL-AUD-33: eofBoundaries resists >=300 URL-embedded and appended %%EOF padding markers", () => {
  // Simulate 300 URL-embedded %%EOF tokens inside an uncompressed PDF object BEFORE the genuine sealed %%EOF.
  const prefix = Buffer.from(
    "%PDF-1.7\n1 0 obj\n<< /URI (https://example.org/?" + "%%EOF".repeat(300) + ") >>\nendobj\n",
    "latin1",
  );
  const sealedTrailer = Buffer.from("xref\n0 1\ntrailer\n<< /Size 1 >>\nstartxref\n0\n%%EOF\n", "latin1");
  const sealedLen = prefix.length + sealedTrailer.length;
  const tampered = Buffer.concat([prefix, sealedTrailer, Buffer.from("\n% forged update\n%%EOF\n", "latin1")]);

  const found = eofBoundaries(tampered);
  assert.ok(found.includes(sealedLen), `sealed boundary ${sealedLen} must be found despite 300 embedded %%EOF strings`);

  // Also test attacker appending 300 fake line-delimited %%EOF markers after the genuine sealed PDF.
  const paddedTail = Buffer.concat([prefix, sealedTrailer, Buffer.from("\n%%EOF\n".repeat(300), "latin1")]);
  const foundPadded = eofBoundaries(paddedTail);
  assert.ok(foundPadded.includes(sealedLen), `sealed boundary ${sealedLen} must be found despite 300 appended %%EOF lines`);
});

test("ORL-AUD-36: maskInventoryItemDetail masks lentQuantity when availability is hidden and strips retired loanStatus fields", () => {
  const item = {
    id: 1,
    name: "Kamera",
    condition: "active" as const,
    lendable: true,
    availability: "available" as const,
    availableQuantity: 2,
    lentQuantity: 3,
    loanStatusId: 7,
    loanStatusName: "Alt-Status",
  };

  const readerHidden = maskInventoryItemDetail(item, new Set(), false);
  assert.equal(readerHidden.lentQuantity, null);
  assert.equal("loanStatusId" in readerHidden, false);
  assert.equal("loanStatusName" in readerHidden, false);

  const readerVisible = maskInventoryItemDetail(item, new Set(["availability"]), false);
  assert.equal(readerVisible.lentQuantity, 3);
  assert.equal("loanStatusId" in readerVisible, false);

  const writerHidden = maskInventoryItemDetail(item, new Set(), true);
  assert.equal(writerHidden.lentQuantity, 3);
  assert.equal("loanStatusId" in writerHidden, false);
});

test("ORL-AUD-46: setConfirmedInventoryFlag validates boardId and boolean enabled before typed confirmation", async () => {
  const fakeAdmin = { id: 1, role: "admin", isActive: true, isSystem: false, sessionVersion: 1 } as never;
  const badId = await setConfirmedInventoryFlag(fakeAdmin, 0, "isPublic", true, "WRONG");
  assert.deepEqual(badId, { error: "Ungültige Änderung." });
  const badBool = await setConfirmedInventoryFlag(fakeAdmin, 1, "isPublic", "false" as never, "WRONG");
  assert.deepEqual(badBool, { error: "Ungültige Änderung." });
});

test("ORL-AUD-47 & ORL-AUD-48 & Migration 0144: PdfEditor disables eval, OpenAPI documents 503 and BudgetPositionWrite, migration 0144 is registered", async () => {
  const pdfEditor = await readFile(join(ROOT, "components/pdf/PdfEditor.tsx"), "utf8");
  assert.match(pdfEditor, /isEvalSupported:\s*false/);
  assert.match(pdfEditor, /options=\{PDF_DOCUMENT_OPTIONS\}/);

  const openapiYaml = await readFile(join(ROOT, "docs/openapi-v1.yaml"), "utf8");
  assert.match(openapiYaml, /"503":/);
  assert.match(openapiYaml, /Retry-After:/);
  assert.match(openapiYaml, /Hidden amount\s+fields MUST be omitted/);

  const migration = await readFile(join(ROOT, "drizzle/0144_security_round10.sql"), "utf8");
  assert.match(migration, /cards_status_same_board_fk/);
  assert.match(migration, /word_template_info/);
  assert.match(migration, /ON cashbook_working_files FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent\('entry'\)/);
  assert.match(migration, /ON email_confirmation_settings FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent/);
  assert.match(migration, /ON email_confirmation_settings FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent\('email_confirmation'\)/);
  assert.match(migration, /ON application_replacements FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent\('card', 'old_card_id'\)/);
  assert.match(migration, /ON application_replacements FOR EACH ROW EXECUTE FUNCTION enforce_closed_parent\('card', 'new_card_id'\)/);
  assert.match(migration, /ON application_replacements FOR EACH ROW EXECUTE FUNCTION enforce_trash_parent\('replacement'\)/);
  assert.match(migration, /OLD\.fiscal_year_id/);
  assert.match(migration, /trash_parent_group BEFORE INSERT OR UPDATE OR DELETE ON cashbook_access/);
  assert.match(migration, /trash_parent_group BEFORE INSERT OR UPDATE OR DELETE ON finance_board_access/);
  assert.match(migration, /trash_parent_group BEFORE INSERT OR UPDATE OR DELETE ON resolution_register_access/);

  const journal = JSON.parse(await readFile(join(ROOT, "drizzle/meta/_journal.json"), "utf8")) as {
    entries: { idx: number; tag: string }[];
  };
  const last = journal.entries.at(-1);
  assert.equal(last?.idx, 144);
  assert.equal(last?.tag, "0144_security_round10");
});
