// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Antragssiegel: Zertifikat erzeugen, Zertifizierungssignatur ohne erlaubte Änderungen,
// Stilllegen, Kompromittiert-Markierung und Unveränderlichkeit. Optional unabhängige
// Prüfung mit pyHanko (ORLINA_SIGNATURE_VALIDATOR_PYTHON), nur synthetische Zertifikate.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { eq } from "drizzle-orm";
import { PDFDict, PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { activeSealCertificate, generateSealCertificate, markSealCompromised, sealPdf } from "../lib/seal";
import { appendPdfRevision } from "../lib/pdf-incremental";

after(() => pool.end());

test("application seal: generated certificate certifies PDFs without allowed changes", { timeout: 120_000 }, async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const [admin] = await db.insert(s.users).values({ username: `seal-${randomUUID()}`, role: "admin" }).returning();
  const [member] = await db.insert(s.users).values({ username: `seal-member-${randomUUID()}`, role: "user" }).returning();
  await assert.rejects(generateSealCertificate(member, "Test"), /Administrationskonten/);
  const first = await generateSealCertificate(admin, "StuRa Köthen – Test");
  assert.equal(first.subject, "StuRa Koethen Test - Orlina Antragssiegel", "names stay ASCII for interoperable CMS signatures");
  assert.match(first.fingerprintSha256, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Antrag", { x: 50, y: 700, font: await doc.embedFont(StandardFonts.Helvetica) });
  const sealed = await sealPdf(Buffer.from(await doc.save()), first);
  const parsed = await PDFDocument.load(sealed);
  assert.ok(parsed.catalog.lookupMaybe(PDFName.of("Perms"), PDFDict)?.has(PDFName.of("DocMDP")), "the seal is a certification signature");
  const changed = await appendPdfRevision(sealed, async (pdf) => { pdf.getPage(0).drawText("Manipuliert", { x: 50, y: 600 }); });
  const python = process.env.ORLINA_SIGNATURE_VALIDATOR_PYTHON;
  if (python) {
    const dir = await mkdtemp(join(tmpdir(), "orlina-seal-"));
    await writeFile(join(dir, "sealed.pdf"), sealed); await writeFile(join(dir, "changed.pdf"), changed);
    const ok = spawnSync(python, ["tests/helpers/pdf-signature-validation.py", join(dir, "sealed.pdf"), "1"], { encoding: "utf8", timeout: 30000 });
    assert.equal(ok.status, 0, ok.stderr || ok.stdout);
    const broken = spawnSync(python, ["tests/helpers/pdf-signature-validation.py", join(dir, "changed.pdf"), "1"], { encoding: "utf8", timeout: 30000 });
    assert.notEqual(broken.status, 0, "any later change breaks the certification");
  }
  // Ein neues Zertifikat legt das bisherige still; Schlüsselmaterial bleibt unveränderlich.
  const second = await generateSealCertificate(admin, "StuRa Test 2");
  const [retired] = await db.select().from(s.sealCertificates).where(eq(s.sealCertificates.id, first.id));
  assert.ok(retired.retiredAt);
  assert.equal((await activeSealCertificate())?.id, second.id);
  await assert.rejects(db.update(s.sealCertificates).set({ subject: "x" }).where(eq(s.sealCertificates.id, first.id)), (error: unknown) => /unveränderlich/.test(`${(error as Error).message} ${(error as { cause?: Error }).cause?.message ?? ""}`));
  await assert.rejects(db.delete(s.sealCertificates).where(eq(s.sealCertificates.id, first.id)), (error: unknown) => /aufbewahrt/.test(`${(error as Error).message} ${(error as { cause?: Error }).cause?.message ?? ""}`));
  await markSealCompromised(admin, second.id);
  const [compromised] = await db.select().from(s.sealCertificates).where(eq(s.sealCertificates.id, second.id));
  assert.ok(compromised.compromisedAt && compromised.retiredAt);
  assert.equal(await activeSealCertificate(), null);
});
