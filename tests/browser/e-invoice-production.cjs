// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// E-Rechnungen mit synthetischen Personen gegen einen separaten Produktionsbuild: Upload über den
// Status-Link und intern, Anzeige, Originaldownload, Hinweis auf Dubletten, Übernahme ins Kassenbuch.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { Pool } = require('pg');
const { sealData } = require('iron-session');
const { randomUUID } = require('node:crypto');
const { mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const assert = require('node:assert/strict');
const { PDFDocument, AFRelationship } = require('pdf-lib');

(async () => {
  assert.match(new URL(process.env.DATABASE_URL).pathname, /^\/orlina_workflows_test_/);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL }), q = async (sql, args = []) => (await pool.query(sql, args)).rows;
  const output = mkdtempSync(join(tmpdir(), 'orlina-e-invoice-browser-')), uploads = join(output, 'uploads');
  mkdirSync(uploads);
  const reservation = createServer(); await new Promise((r) => reservation.listen(0, '127.0.0.1', r));
  const port = reservation.address().port; await new Promise((r) => reservation.close(r));
  const base = `http://127.0.0.1:${port}`, sso = await require('./synthetic-sso.cjs').startSyntheticSso();
  const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '-p', String(port), '-H', '127.0.0.1'], { cwd: process.env.ORLINA_TEST_BUILD_DIR, env: { ...process.env, APP_BASE_URL: base, PUBLIC_BASE_URL: base, OIDC_ISSUER: sso.issuer, UPLOAD_DIR: uploads, NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '', browser; child.stdout.on('data', (b) => (log += b)); child.stderr.on('data', (b) => (log += b));
  try {
    let ready = false; for (let i = 0; i < 100 && !ready; i++) { try { ready = (await fetch(base + '/api/health')).ok; } catch { /* startet noch */ } if (!ready) await new Promise((r) => setTimeout(r, 200)); }
    assert.ok(ready, log);
    const example = (name) => join(__dirname, '../fixtures/e-invoice/kosit/standard', name);
    const xmlPath = example('01.01a-INVOICE_ubl.xml'), xml = readFileSync(xmlPath);
    const number = /<cbc:ID>([^<]+)<\/cbc:ID>/.exec(xml.toString('utf8'))[1];
    const hybrid = await PDFDocument.create(); hybrid.addPage([595, 842]).drawText('Rechnung des Haendlers', { x: 60, y: 760 });
    await hybrid.attach(readFileSync(example('01.02a-INVOICE_uncefact.xml')), 'factur-x.xml', { mimeType: 'text/xml', afRelationship: AFRelationship.Alternative });
    const hybridPath = join(output, 'Haendler.pdf'); writeFileSync(hybridPath, await hybrid.save());
    const brokenPath = join(output, 'Kaputt.xml'); writeFileSync(brokenPath, '<html/>');
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });

    for (const width of [1400, 390]) {
      const suffix = randomUUID().slice(0, 8), problems = [], one = async (sql, args) => (await q(sql, args))[0].id;
      const owner = await one("insert into users(username,name,role) values($1,'Alex Beispiel','user') returning id", [`e-invoice-${suffix}`]);
      await q('update users set sub=$1 where id=$2', ['synthetic:' + owner, owner]);
      const board = await one('insert into boards(name,owner_id,is_application_board) values($1,$2,true) returning id', [`Anträge ${suffix}`, owner]);
      const status = await one("insert into board_statuses(board_id,name,position,is_receipt_trigger) values($1,'Angenommen',0,true) returning id", [board]);
      const target = await one("insert into board_statuses(board_id,name,position) values($1,'Quittungen erhalten',1) returning id", [board]);
      await q('update boards set receipt_to_status_id=$1 where id=$2', [target, board]);
      for (const key of ['number', 'applicant', 'finance_request', 'other_pdfs']) await q('insert into board_card_fields(board_id,field_key,visible) values($1,$2,true) on conflict do nothing', [board, key]);
      const token = randomUUID().replace(/-/g, ''), card = await one("insert into cards(board_id,status_id,public_status_id,title,applicant,token,number) values($1,$2,$2,'Bücher für die Fachbibliothek','Erika Muster',$3,'A03') returning id", [board, status, token]);
      const request = await PDFDocument.create(); request.addPage(); const requestName = `antrag-${card}.pdf`; writeFileSync(join(uploads, requestName), await request.save());
      await q("insert into attachments(card_id,kind,filename,path,mime,size) values($1,'finance_request','Antrag.pdf',$2,'application/pdf',100)", [card, requestName]);
      const context = await browser.newContext({ viewport: { width, height: 1000 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', acceptDownloads: true });
      const watch = (page) => { page.on('pageerror', (e) => problems.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) problems.push(m.text()); }); return page; };
      const shot = async (page, name) => { await page.waitForTimeout(300); await page.screenshot({ path: join(output, `${name}-${width}.png`), fullPage: true }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Horizontaler Überlauf: ${name} ${width}`); };

      // Antragstellende ohne Anmeldung
      const publicPage = watch(await context.newPage());
      await publicPage.goto(`${base}/status/${token}`);
      const inputs = publicPage.locator('input[type="file"]'), receiptInput = inputs.last();
      assert.match(await receiptInput.getAttribute('accept'), /\.xml/);
      await receiptInput.setInputFiles(brokenPath); await publicPage.getByText(/keine E-Rechnung/).first().waitFor(); await shot(publicPage, '01-status-fehler');
      await receiptInput.setInputFiles(xmlPath); await publicPage.getByText(/A03_Q1/).first().waitFor();
      await publicPage.reload(); await publicPage.getByRole('link', { name: 'Originalrechnung (XML)' }).waitFor(); await shot(publicPage, '02-status');
      const [saved] = await Promise.all([publicPage.waitForEvent('download'), publicPage.getByRole('link', { name: 'Originalrechnung (XML)' }).click()]);
      assert.equal(saved.suggestedFilename(), 'A03_Q1.xml'); assert.ok(readFileSync(await saved.path()).equals(xml), 'Das Original bleibt unverändert');
      assert.equal((await publicPage.content()).includes(number), false, 'Rechnungsdaten erscheinen nicht öffentlich');

      // Intern
      await context.addCookies([{ name: 'orlina_session', value: await sealData(sso.session(owner), { password: process.env.AUTH_SECRET }), url: base, httpOnly: true, sameSite: 'Lax' }]);
      const page = watch(await context.newPage());
      await page.goto(`${base}/intern/card/${card}`);
      const receipts = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Quittungen', exact: true }) });
      for (const [path, name] of [[xmlPath, 'A03_Q2.pdf'], [hybridPath, 'A03_Q3.pdf']]) { await receipts.locator('input[type="file"]').setInputFiles(path); await receipts.getByRole('button', { name: 'Neue Quittung hinzufügen', exact: true }).click(); await receipts.getByText(name).first().waitFor(); }
      await receipts.getByText('Diese Rechnung ist auch hier hinterlegt').first().waitFor();
      assert.equal(await receipts.getByRole('link', { name: 'Originalrechnung (XML)' }).count(), 2);
      await receipts.getByText('Rechnungsdaten anzeigen').first().click(); await receipts.getByText('Rechnungssteller', { exact: true }).first().waitFor();
      await receipts.scrollIntoViewIfNeeded(); await shot(page, '03-karte');
      await receipts.getByText('A03_Q1.pdf', { exact: true }).first().click(); await page.locator('canvas').first().waitFor(); await shot(page, '04-pdf'); await page.keyboard.press('Escape');

      // Kassenbuch: gesperrter Antrag, Rechnung auswählen und Angaben übernehmen
      const finance = await one('insert into finance_boards(name,owner_id) values($1,$2) returning id', [`Plan ${suffix}`, owner]);
      await q("insert into finance_plan_items(finance_board_id,kind,haushaltstitel,title,planned_amount) values($1,'expense','1200','Bücher',100000)", [finance]);
      const account = await one("insert into accounts(name,iban,finance_board_id) values($1,'DE89370400440532013000',$2) returning id", [`Konto ${suffix}`, finance]);
      await q('insert into card_budget_plans(card_id,allocations) values($1,$2)', [card, JSON.stringify([{ amount: 40000, budgetTitle: '1200', accountId: account }])]);
      await q('update board_statuses set is_lock_column=true where id=$1', [status]); await q('update cards set locked_at=now(),locked_by=$2 where id=$1', [card, owner]);
      const book = await one("insert into cashbooks(name,year,owner_id,finance_board_id,config) values($1,2026,$2,$3,$4) returning id", [`Kassenbuch ${suffix}`, owner, finance, JSON.stringify({ speakerId: owner, financeId: null, officeId: null, bookingNumbering: { prefix: 'B', digits: 4 }, numbering: { prefix: 'G', year: '', code: '', separator: '_', padding: 3 }, sourceBoardIds: [board], templatePath: null, mapping: {}, purposeTemplate: '{{purpose}} {{number}} / HT{{budgetTitle}}' })]);
      await page.goto(`${base}/intern/kassenbuch/${book}/neu`);
      await page.getByRole('button', { name: 'Bitte Antrag auswählen', exact: true }).click(); await page.getByRole('option').filter({ hasText: 'A03' }).click();
      await page.getByRole('checkbox', { name: /A03_Q1\.pdf/ }).check();
      await page.getByRole('button', { name: /^Rechnungsdaten übernehmen/ }).click();
      assert.equal(await page.getByLabel(/^IBAN/).inputValue().then((value) => value.replace(/\s/g, '')), 'DE79000000001234567890');
      await shot(page, '05-kassenbuch-neu');
      await page.getByRole('checkbox', { name: /A03_Q3\.pdf/ }).check(); await shot(page, '06-zwei-rechnungen'); await page.getByRole('checkbox', { name: /A03_Q3\.pdf/ }).uncheck();
      assert.deepEqual(problems, []);
      await context.close();
    }
    console.log('OK', output);
  } catch (error) { console.error(log.slice(-3000), output); throw error; }
  finally { await browser?.close(); child.kill('SIGTERM'); await sso.close?.(); await pool.end(); }
  process.exit(0);
})().catch((error) => { console.error(error); process.exit(1); });
