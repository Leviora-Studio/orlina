// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Regression tests for security audit round 9 (pure logic & contracts, no database).
import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stringify } from "yaml";

after(async () => {
  try {
    const { pool } = await import("../lib/db");
    await pool.end();
  } catch {
    // Ignore when DB pool was never initialized.
  }
});

test("SEC-02: finance motion edits forbid injecting new placeholders without live board read access or field visibility", async () => {
  const { financeMotionPlaceholders, validFinanceMotion, validFinanceMotionEdit } = await import("../lib/meetings/finance-motion");

  const stored = "Das Gremium bewilligt {{requested_amount}} für {{title}}.";
  // Without board access (visible = null): plain text edits keeping or removing existing placeholders stay allowed.
  assert.equal(validFinanceMotionEdit("Bewilligung von {{requested_amount}}.", stored, null), true);
  assert.equal(validFinanceMotionEdit("Pauschaler Beschluss ohne Platzhalter.", stored, null), true);
  // Without board access: injecting any new placeholder (including notes/applicant/decision_ref) is blocked.
  assert.equal(validFinanceMotionEdit(`${stored} Hinweis: {{notes}}`, stored, null), false);
  assert.equal(validFinanceMotionEdit(`${stored} {{applicant}}`, stored, null), false);
  // With board access: visible fields may be added, hidden or unknown fields are blocked.
  assert.equal(validFinanceMotionEdit(`${stored} ({{applicant}})`, stored, new Set(["applicant", "requested_amount"])), true);
  assert.equal(validFinanceMotionEdit(`${stored} ({{notes}})`, stored, new Set(["applicant", "requested_amount"])), false);
  assert.equal(validFinanceMotionEdit(`${stored} ({{unknown_field}})`, stored, new Set(["notes"])), false);
  // Malformed or nested braces are always rejected.
  assert.equal(financeMotionPlaceholders("{{{notes}}}"), null);
  assert.equal(financeMotionPlaceholders("{{a{{notes}}b}}"), null);
  assert.equal(validFinanceMotion("{{{title}}}", new Set(["title"])), false);
  assert.equal(validFinanceMotionEdit("{{{notes}}}", stored, new Set(["notes"])), false);
});

test("SEC-03: delegated area settings manager cannot enable includeMiscellaneous while a hidden confidential Sonstiges default exists", async () => {
  const { mergeConfidentialDefaults, visibleDefaultTopics } = await import("../lib/meetings/templates");
  const { newDefaultTopic } = await import("../lib/meetings/presets");

  const confidentialMisc = {
    ...newDefaultTopic("Sonstiges"),
    section: "public" as const,
    confidential: true,
    description: "Vertraulicher Inhalt",
    children: [],
  };
  const publicTopic = {
    ...newDefaultTopic("Berichte"),
    section: "public" as const,
    confidential: false,
    children: [],
  };
  const stored = [publicTopic, confidentialMisc];
  const visibleToDelegate = visibleDefaultTopics(stored, false);
  assert.equal(visibleToDelegate.length, 1);

  // Keeping includeMiscellaneous=false preserves the hidden confidential Sonstiges default.
  const preserved = mergeConfidentialDefaults(visibleToDelegate, stored, false, false);
  assert.equal(preserved.length, 2);
  assert.equal(preserved[1].confidential, true);

  // Turning includeMiscellaneous=true as a delegate must fail post-merge validation.
  assert.throws(
    () => mergeConfidentialDefaults(visibleToDelegate, stored, false, true),
    /Sonstiges-TOP kann nicht vertraulich sein/,
  );
});

test("SEC-09: REST attachment upload and download slot limiters cap concurrency globally and per user", async () => {
  const { apiAttachmentUploadSlots, apiAttachmentDownloadSlots } = await import("../lib/api-card-extras");

  const up1 = apiAttachmentUploadSlots.tryAcquire("user:1");
  assert.ok(up1);
  // Same user cannot hold 2 upload slots concurrently.
  assert.equal(apiAttachmentUploadSlots.tryAcquire("user:1"), null);
  const up2 = apiAttachmentUploadSlots.tryAcquire("user:2");
  assert.ok(up2);
  // Global cap (2) blocks a third user until a slot is released.
  assert.equal(apiAttachmentUploadSlots.tryAcquire("user:3"), null);
  up1();
  const up3 = apiAttachmentUploadSlots.tryAcquire("user:3");
  assert.ok(up3);
  up2();
  up3();

  const dl1 = apiAttachmentDownloadSlots.tryAcquire("user:1");
  const dl2 = apiAttachmentDownloadSlots.tryAcquire("user:1");
  assert.ok(dl1 && dl2);
  assert.equal(apiAttachmentDownloadSlots.tryAcquire("user:1"), null);
  const dl3 = apiAttachmentDownloadSlots.tryAcquire("user:2");
  const dl4 = apiAttachmentDownloadSlots.tryAcquire("user:2");
  assert.ok(dl3 && dl4);
  assert.equal(apiAttachmentDownloadSlots.tryAcquire("user:3"), null);
  dl1(); dl2(); dl3(); dl4();
});

test("SEC-12: hiddenFieldActivityTypes omits disabled assignee and deadline events consistently for web and API", async () => {
  const { hiddenFieldActivityTypes, apiHiddenActivityTypes } = await import("../lib/card-field-projection");

  assert.deepEqual(hiddenFieldActivityTypes(new Set()), ["assignee", "deadline"]);
  assert.deepEqual(hiddenFieldActivityTypes(new Set(["assignee"])), ["deadline"]);
  assert.deepEqual(hiddenFieldActivityTypes(new Set(["deadline"])), ["assignee"]);
  assert.deepEqual(hiddenFieldActivityTypes(new Set(["assignee", "deadline"])), []);
  assert.ok(apiHiddenActivityTypes(new Set()).includes("assignee"));
  assert.ok(apiHiddenActivityTypes(new Set()).includes("deadline"));
  assert.ok(!apiHiddenActivityTypes(new Set(["assignee", "deadline"])).includes("assignee"));
});

test("SEC-13: inventory client projection masks hidden condition, lendable, and availability fields", async () => {
  const { maskInventoryItemDetail, projectDisplayAvailability } = await import("../lib/inventory-field-projection");

  const base = {
    id: 1,
    name: "Beamer",
    condition: "active" as const,
    conditionNote: "Kratzer",
    lendable: false,
    availability: "not_lendable" as const,
    availableQuantity: 0,
    quantity: 3,
    notes: "Intern",
  };

  // When availability is hidden: reader sees null availability & availableQuantity, null condition & lendable.
  const hiddenAllReader = maskInventoryItemDetail(base, new Set(), false);
  assert.equal(hiddenAllReader.condition, null);
  assert.equal(hiddenAllReader.lendable, null);
  assert.equal(hiddenAllReader.availability, null);
  assert.equal(hiddenAllReader.availableQuantity, null);

  // Writer keeps availableQuantity for loan controls, while hidden condition/lendable stay null.
  const hiddenAllWriter = maskInventoryItemDetail(base, new Set(), true);
  assert.equal(hiddenAllWriter.condition, null);
  assert.equal(hiddenAllWriter.lendable, null);
  assert.equal(hiddenAllWriter.availability, null);
  assert.equal(hiddenAllWriter.availableQuantity, 0);

  // When availability is visible but lendable is hidden: not_lendable maps to neutral "unavailable".
  assert.equal(projectDisplayAvailability(base, new Set(["availability"])), "unavailable");
  assert.equal(projectDisplayAvailability(base, new Set(["availability", "lendable"])), "not_lendable");

  // Defect/lost item with hidden condition maps to neutral "unavailable" instead of leaking condition via missing badge.
  const defectItem = { ...base, condition: "defect" as const, lendable: true, availability: "not_lendable" as const };
  assert.equal(projectDisplayAvailability(defectItem, new Set(["availability"])), "unavailable");
  assert.equal(projectDisplayAvailability(defectItem, new Set(["availability", "condition"])), null);
});

test("SEC-19: setResolutionsPublic rejects non-boolean enabled arguments before confirmation checks", async () => {
  const { setResolutionsPublic } = await import("../lib/resolutions/service");
  const { ResolutionError } = await import("../lib/resolutions/access");
  const fakeUser = { id: 1, role: "admin", isActive: true, isSystem: false, sessionVersion: 1 } as never;

  for (const bad of ["false", "0", 0, 1, null, undefined, {}]) {
    await assert.rejects(
      () => setResolutionsPublic(fakeUser, bad as never, "ÖFFENTLICH"),
      (err: unknown) => err instanceof ResolutionError && /Ungültige Änderung/.test(err.message),
    );
  }
});

test("SEC-20: requireMeetingRevision rejects missing, negative, non-integer, and overflowing revisions", async () => {
  const { requireMeetingRevision } = await import("../lib/meetings/service");
  const { MeetingError } = await import("../lib/meetings/access");

  assert.equal(requireMeetingRevision(0), 0);
  assert.equal(requireMeetingRevision(42), 42);
  for (const bad of [null, undefined, -1, 1.5, NaN, Infinity, "0", 2_147_483_648]) {
    assert.throws(() => requireMeetingRevision(bad), MeetingError);
  }
});

test("SEC-22: canonicalUploadName sanitizes path separators, NUL bytes, and bidi controls even for .pdf filenames", async () => {
  const { canonicalUploadName } = await import("../lib/attachments");

  const malicious = "../../etc/\0passwd\u202E\u2066.pdf";
  const cleaned = canonicalUploadName(malicious, "application/pdf");
  assert.ok(!cleaned.includes("/"), `path slash remained: ${cleaned}`);
  assert.ok(!cleaned.includes("\\"), `backslash remained: ${cleaned}`);
  assert.ok(!cleaned.includes("\0"), `NUL byte remained: ${cleaned}`);
  assert.ok(!/[\u202A-\u202E\u2066-\u2069]/.test(cleaned), `bidi control remained: ${cleaned}`);
  assert.ok(cleaned.endsWith(".pdf"));
});

test("SEC-23 & SEC-24: pending OAuth store resists cross-client eviction and OAuth client_id rejects NUL bytes", async () => {
  const {
    authorizationSchema,
    OAUTH_CLIENT_ID_RE,
    storePendingAuthorization,
    readPendingAuthorization,
    __resetPendingAuthorizationStoreForTests,
  } = await import("../lib/mcp-oauth");

  // SEC-24: client_id charset & NUL-byte rejection.
  assert.equal(OAUTH_CLIENT_ID_RE.test("client-1_abc.2"), true);
  assert.equal(OAUTH_CLIENT_ID_RE.test("bad\0id"), false);
  assert.equal(OAUTH_CLIENT_ID_RE.test("bad id"), false);
  assert.equal(OAUTH_CLIENT_ID_RE.test("a".repeat(201)), false);
  const badAuth = authorizationSchema.safeParse({
    response_type: "code",
    client_id: "client\0evil",
    redirect_uri: "http://127.0.0.1:4321/cb",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
    scope: "orlina",
    resource: "https://app.example/api/mcp",
  });
  assert.equal(badAuth.success, false);

  // SEC-23: per-client cap evicts only own entries and never evicts another client's entries.
  __resetPendingAuthorizationStoreForTests();
  const payload = {
    response_type: "code" as const,
    client_id: "client-1",
    redirect_uri: "http://127.0.0.1:4321/cb",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256" as const,
    state: "s".repeat(1500),
    scope: "orlina" as const,
    resource: "https://app.example/api/mcp",
  };
  const victim = storePendingAuthorization(payload, "mcp-pending-auth:victim");
  assert.ok(victim);
  // Attacker inserts 25 entries from same IP -> capped at 16, victim remains intact.
  for (let i = 0; i < 25; i++) {
    assert.ok(storePendingAuthorization(payload, "mcp-pending-auth:attacker"));
  }
  assert.deepEqual(readPendingAuthorization(victim), payload);

  // Fill global store across distinct clients up to 1000; 1001st must return null without evicting victim.
  for (let i = 0; i < 1000; i++) {
    storePendingAuthorization(payload, `mcp-pending-auth:bot-${i}`);
  }
  assert.equal(storePendingAuthorization(payload, "mcp-pending-auth:overflow"), null);
  assert.deepEqual(readPendingAuthorization(victim), payload);
  __resetPendingAuthorizationStoreForTests();
});

test("SEC-25: readLimitedBody aborts stalled streams on per-chunk idle timeout and nginx config enables request buffering", async () => {
  const { readLimitedBody } = await import("../lib/public-api");

  // Stalled body never yields chunks -> aborted quickly by idleTimeoutMs (50ms) even with long total timeout (10s).
  let cancelled = false;
  const stalled = new ReadableStream<Uint8Array>({
    cancel() {
      cancelled = true;
    },
  });
  const started = Date.now();
  const stalledRes = await readLimitedBody(new Request("https://example.org/upload", { method: "POST", body: stalled, duplex: "half" } as RequestInit), 1024, 10_000, 50);
  const elapsed = Date.now() - started;
  assert.equal(stalledRes.ok, false);
  assert.equal(cancelled, true);
  assert.ok(elapsed < 2_000, `expected fast idle abort, took ${elapsed}ms`);

  // Healthy chunked body completes cleanly.
  const healthy = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("hello "));
      controller.enqueue(new TextEncoder().encode("world"));
      controller.close();
    },
  });
  const okRes = await readLimitedBody(new Request("https://example.org/upload", { method: "POST", body: healthy, duplex: "half" } as RequestInit), 1024, 5_000, 500);
  assert.equal(okRes.ok, true);
  if (okRes.ok) assert.equal(new TextDecoder().decode(okRes.body), "hello world");

  const nginx = readFileSync("deploy/nginx.conf.example", "utf8");
  assert.match(nginx, /proxy_request_buffering\s+on;/);
});

test("SEC-27: OpenAPI v1 and public specs match runtime behavior and generated YAML byte-for-byte", async () => {
  const { openApiV1Spec } = await import("../lib/openapi-v1");
  const { openApiPublicSpec } = await import("../lib/openapi-public");

  // 1. budget-plan accountId omission documents defaultAccountId (not stored row account).
  const budgetPlanSchema = openApiV1Spec.paths["/api/v1/cards/{id}/budget-plan"].patch.requestBody.content["application/json"].schema as {
    properties: { allocations: { items: { properties: { accountId: { description: string } } } } };
  };
  const allocAccountDesc = budgetPlanSchema.properties.allocations.items.properties.accountId.description;
  assert.match(allocAccountDesc, /Standardkonto des Boards/);
  assert.match(allocAccountDesc, /nicht das zuvor gespeicherte Konto/);

  // 2. visibleFields documents both event_date and submitter_email as UI-only.
  const visibleDesc = openApiV1Spec.components.schemas.BoardDetail.properties.visibleFields.description;
  assert.match(visibleDesc, /event_date/);
  assert.match(visibleDesc, /submitter_email/);

  // 3. lockApplicationCard mentions post-lock reasoned budget-plan corrections.
  const lockDesc = openApiV1Spec.paths["/api/v1/cards/{id}/lock"].post.description;
  assert.match(lockDesc, /budget-plan/i);

  // 4. POST /api/public/v1/feedback 404 uses ValidationError schema.
  const fb404 = openApiPublicSpec.paths["/api/public/v1/feedback"].post.responses["404"];
  assert.equal(fb404.content["application/json"].schema.$ref, "#/components/schemas/ValidationError");

  // YAML parity.
  const v1Header = "# GENERIERT — nicht von Hand bearbeiten.\n# Quelle: lib/openapi-v1.ts · neu erzeugen mit `npm run openapi:yaml`\n";
  const pubHeader = "# GENERIERT — nicht von Hand bearbeiten.\n# Quelle: lib/openapi-public.ts · neu erzeugen mit `npm run openapi:yaml`\n";
  const v1Yaml = readFileSync("docs/openapi-v1.yaml", "utf8");
  const pubYaml = readFileSync("docs/openapi-public.yaml", "utf8");
  assert.equal(v1Yaml, v1Header + stringify(openApiV1Spec, { lineWidth: 100 }));
  assert.equal(pubYaml, pubHeader + stringify(openApiPublicSpec, { lineWidth: 100 }));
});
