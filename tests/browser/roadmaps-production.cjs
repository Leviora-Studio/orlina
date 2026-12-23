// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Vorhaben mit synthetischen Personen gegen einen separaten Produktionsbuild: anlegen, Ziele,
// Ziehen (Zeiger und Tastatur), Zeitstrahl, Zieldetails, Freigabe, Lesesicht, PDF, Duplizieren, Löschen.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { Pool } = require('pg');
const { sealData } = require('iron-session');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const assert = require('node:assert/strict');

(async () => {
  assert.match(new URL(process.env.DATABASE_URL).pathname, /^\/orlina_workflows_test_/);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL }), q = async (sql, args = []) => (await pool.query(sql, args)).rows;
  const output = mkdtempSync(join(tmpdir(), 'orlina-roadmaps-browser-'));
  const reservation = createServer(); await new Promise((r) => reservation.listen(0, '127.0.0.1', r));
  const port = reservation.address().port; await new Promise((r) => reservation.close(r));
  const base = `http://127.0.0.1:${port}`, sso = await require('./synthetic-sso.cjs').startSyntheticSso();
  const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '-p', String(port), '-H', '127.0.0.1'], { cwd: process.env.ORLINA_TEST_BUILD_DIR, env: { ...process.env, APP_BASE_URL: base, PUBLIC_BASE_URL: base, OIDC_ISSUER: sso.issuer, UPLOAD_DIR: join(output, 'uploads'), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '', browser; child.stdout.on('data', (b) => (log += b)); child.stderr.on('data', (b) => (log += b));
  const until = async (check, label) => { for (let i = 0; i < 60; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`Timeout: ${label}`); };
  const users = [];
  try {
    let ready = false; for (let i = 0; i < 100 && !ready; i++) { try { ready = (await fetch(base + '/api/health')).ok; } catch { /* startet noch */ } if (!ready) await new Promise((r) => setTimeout(r, 200)); }
    assert.ok(ready, log);
    const suffix = randomUUID().slice(0, 8);
    for (const [key, name] of [['owner', 'Alex Beispiel'], ['reader', 'Kim Muster']]) { const [{ id }] = await q("insert into users(username,name,role) values($1,$2,'user') returning id", [`${key}-${suffix}`, name]); users.push(id); await q('update users set sub=$1 where id=$2', ['synthetic:' + id, id]); }
    const [owner, reader] = users;
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
    for (const width of [1400, 390]) {
      const problems = [];
      const open = async (id) => {
        const context = await browser.newContext({ viewport: { width, height: 1000 }, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
        await context.addCookies([{ name: 'orlina_session', value: await sealData(sso.session(id), { password: process.env.AUTH_SECRET }), url: base, httpOnly: true, sameSite: 'Lax' }]);
        const page = await context.newPage(); page.on('pageerror', (e) => problems.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) problems.push(m.text()); }); return page;
      };
      const page = await open(owner);
      const shot = async (name, target = page) => { await target.waitForTimeout(250); await target.screenshot({ path: join(output, `${name}-${width}.png`), fullPage: true }); assert.ok(await target.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Horizontaler Überlauf: ${name} ${width}`); };
      const pick = async (label, option, scope = page) => { await scope.getByRole('button', { name: label, exact: true }).click(); await page.getByRole('option', { name: option, exact: true }).click(); };

      await page.goto(base + '/intern/vorhaben'); await shot('01-leer');
      await page.goto(base + '/intern/vorhaben/neu');
      const name = `Legislatur ${width} ${suffix}`;
      await page.getByLabel('Name', { exact: true }).fill(name);
      await page.getByLabel('Beschreibung (optional)').fill('Was wir in dieser Amtszeit erreichen wollen.');
      await pick('Abschnitte vorschlagen', 'Semester'); await shot('02-neu');
      await page.getByRole('button', { name: 'Vorhaben erstellen' }).click(); await page.getByText('Für vorgeschlagene Abschnitte bitte Beginn und Ende angeben.').waitFor();
      await pick('Abschnitte vorschlagen', 'Keine, ich lege sie selbst an');
      await page.getByRole('button', { name: 'Vorhaben erstellen' }).click(); await page.waitForURL(/\/intern\/vorhaben\/\d+$/);
      const id = Number(page.url().split('/').pop()); await shot('03-start');
      await page.getByRole('button', { name: 'Erstes Ziel anlegen' }).click(); let dialog = page.getByRole('dialog', { name: 'Neues Ziel' });
      await dialog.getByLabel('Was soll erreicht werden?').fill('Neue Website veröffentlichen'); await shot('04-ziel-dialog');
      await dialog.getByRole('button', { name: 'Ziel anlegen' }).click(); await dialog.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Abschnitt', exact: true }).click(); dialog = page.getByRole('dialog', { name: 'Neuer Abschnitt' }); await dialog.getByLabel('Name').fill('Vorbereitung'); await dialog.getByRole('button', { name: 'Abschnitt anlegen' }).click(); await dialog.waitFor({ state: 'hidden' });

      // Rest über die Datenbank: ein realistischer Plan mit Zeiträumen rund um heute.
      const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
      await q('update roadmaps set starts_on=$1, ends_on=$2 where id=$3', [day(-120), day(240), id]);
      const [{ id: first }] = await q('update roadmap_sections set starts_on=$1, ends_on=$2 where roadmap_id=$3 returning id', [day(-120), day(-5), id]);
      const [{ id: second }] = await q("insert into roadmap_sections(roadmap_id,name,starts_on,ends_on,position) values($1,'Umsetzung im Sommersemester',$2,$3,1) returning id", [id, day(-4), day(150)]);
      const goal = async (title, section, status, target, position) => (await q('insert into roadmap_goals(roadmap_id,section_id,title,status,target_date,done_on,position,created_by) values($1,$2,$3,$4,$5,$6,$7,$8) returning id', [id, section, title, status, target, status === 'done' ? day(-20) : null, position, owner]))[0].id;
      const survey = await goal('Umfrage unter Studierenden auswerten', first, 'active', null, 1);
      await goal('Haushaltsplan beschließen', first, 'done', day(-30), 2); await goal('Kooperation mit dem Studierendenwerk', second, 'active', day(60), 3); await goal('Lange Nacht des Lernens mit Unterstützung der Bibliothek und aller Fachschaftsräte organisieren', second, 'planned', day(120), 4); await goal('Eigene App', second, 'dropped', null, 5);
      await q("insert into roadmap_goal_steps(goal_id,title,done,position) values($1,'Fragen festlegen',true,0),($1,'Ergebnisse veröffentlichen',false,1)", [survey]); await q('insert into roadmap_goal_assignees(goal_id,user_id) values($1,$2)', [survey, owner]);
      await page.reload(); await page.getByText('Eigene App').waitFor(); await shot('05-liste');

      // Schnellerfassung: Enter legt an, das Feld bleibt für das nächste Ziel offen.
      await page.getByRole('button', { name: 'Ziel hinzufügen: Vorbereitung' }).click(); const quick = page.getByLabel('Neues Ziel: Vorbereitung');
      for (const title of ['Schnell eins', 'Schnell zwei']) { await quick.fill(title); await quick.press('Enter'); await page.getByRole('link', { name: title, exact: true }).waitFor(); await until(async () => (await quick.inputValue()) === '', 'Feld geleert'); }
      await page.getByRole('button', { name: 'Fertig', exact: true }).click();

      // Zeiger: „Schnell eins“ in den zweiten Abschnitt ziehen.
      const sectionOf = async (title) => (await q('select section_id, position, id from roadmap_goals where roadmap_id=$1 and title=$2', [id, title]))[0];
      const grip = page.getByRole('button', { name: 'Verschieben: Schnell eins' }), target = page.getByRole('link', { name: 'Kooperation mit dem Studierendenwerk' });
      await grip.scrollIntoViewIfNeeded(); let from = await grip.boundingBox(), to = await target.boundingBox();
      await page.mouse.move(from.x + 10, from.y + 10); await page.mouse.down(); await page.mouse.move(from.x + 14, from.y + 24, { steps: 4 }); await page.mouse.move(from.x + 14, to.y + 6, { steps: 15 }); await page.waitForTimeout(150); await page.mouse.up();
      await until(async () => (await sectionOf('Schnell eins')).section_id === second, 'Zeiger-Verschiebung');
      // Tastatur: „Schnell zwei“ innerhalb seines Abschnitts nach oben.
      const before = (await sectionOf('Schnell zwei')).position; const key = page.getByRole('button', { name: 'Verschieben: Schnell zwei' }); await key.focus(); await page.keyboard.press('Space'); await page.waitForTimeout(150); await page.keyboard.press('ArrowUp'); await page.waitForTimeout(250); await page.keyboard.press('Space');
      await until(async () => (await sectionOf('Schnell zwei')).position < before, 'Tastatur-Verschiebung');

      await pick('Status: Schnell zwei', 'Erreicht'); await until(async () => (await q('select done_on from roadmap_goals where title=$1 and roadmap_id=$2', ['Schnell zwei', id]))[0].done_on, 'Status');
      await pick('Ziele filtern', 'Überfällige Ziele'); await page.getByRole('link', { name: 'Umfrage unter Studierenden auswerten' }).waitFor(); assert.equal(await page.getByRole('link', { name: 'Eigene App' }).count(), 0); await pick('Ziele filtern', 'Alle Ziele');
      await page.getByRole('button', { name: 'Zeitstrahl', exact: true }).click(); await shot('06-zeitstrahl'); await page.reload(); await page.getByRole('group', { name: 'Zeitstrahl', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Verlauf', exact: true }).click(); await page.getByText('Status: Geplant → Erreicht.').waitFor(); await shot('07-verlauf'); await page.getByRole('button', { name: 'Liste', exact: true }).click();

      await page.goto(`${base}/intern/vorhaben/${id}/ziel/${survey}`);
      const step = page.getByLabel('Neuer Unterpunkt'); await step.fill('Bericht schreiben'); await step.press('Enter'); await page.getByText('1 von 3 erledigt').waitFor();
      await page.getByRole('checkbox', { name: 'Erledigt: Ergebnisse veröffentlichen' }).click(); await page.getByText('2 von 3 erledigt').waitFor();
      await page.getByRole('button', { name: 'Bearbeiten', exact: true }).click(); dialog = page.getByRole('dialog', { name: 'Ziel bearbeiten' }); await dialog.getByLabel('Beschreibung').fill('312 Rückmeldungen auswerten.\nErgebnisse vorstellen.'); await dialog.getByRole('button', { name: 'Speichern' }).click(); await dialog.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Ergebnis eintragen' }).click(); dialog = page.getByRole('dialog', { name: 'Ergebnis eintragen' }); await dialog.getByLabel('Was wurde daraus?').fill('Vorgestellt und veröffentlicht.'); await dialog.getByRole('button', { name: 'Speichern' }).click(); await dialog.waitFor({ state: 'hidden' }); await page.getByRole('button', { name: 'Ergebnis bearbeiten' }).waitFor();
      // Fortschritt: ungültige Eingabe bleibt mit Hinweis stehen, Enter speichert.
      const percent = page.getByLabel('Fortschritt', { exact: true }); await percent.fill('140'); await percent.press('Enter'); await page.getByText('Bitte eine ganze Zahl zwischen 0 und 100 eingeben.').waitFor();
      await percent.fill('45 %'); await percent.press('Enter'); await until(async () => (await q('select progress from roadmap_goals where id=$1', [survey]))[0].progress === 45, 'Fortschritt'); await page.getByText('Fortschritt: 0 % → 45 %.').first().waitFor({ state: 'attached' });
      await page.getByLabel('Kommentar', { exact: true }).fill('Entwurf liegt vor.'); await page.getByRole('button', { name: 'Kommentieren' }).click(); await page.getByText('Entwurf liegt vor.', { exact: true }).last().waitFor(); await until(async () => (await q('select 1 from roadmap_goal_comments where goal_id=$1', [survey])).length === 1, 'Kommentar'); await shot('08-ziel');

      await page.goto(`${base}/intern/vorhaben/${id}`); await page.getByTitle('Fortschritt').filter({ hasText: '45 %', visible: true }).first().waitFor(); await shot('08b-liste-prozent');
      // Seitenkopf wie bei Boards: unter 1024 px nur Icons, zugängliche Namen bleiben.
      for (const box of await Promise.all([page.getByRole('button', { name: 'PDF', exact: true }), page.getByRole('button', { name: 'Duplizieren', exact: true }), page.getByRole('main').getByRole('link', { name: 'Einstellungen', exact: true })].map((l) => l.boundingBox()))) { assert.equal(box.height, 36); assert.ok(width < 1024 ? box.width <= 44 : box.width > 60, `Kopfbutton ${box.width} bei ${width}`); }
      await page.getByRole('button', { name: 'PDF', exact: true }).click(); dialog = page.getByRole('dialog', { name: 'Als PDF speichern' }); await shot('08c-pdf-dialog');
      const link = dialog.getByRole('link', { name: 'PDF herunterladen' }); assert.match(await link.getAttribute('href'), /inhalt=alles$/);
      await dialog.getByRole('checkbox', { name: /^Ziele/ }).uncheck(); assert.match(await link.getAttribute('href'), /inhalt=zeitstrahl$/);
      await dialog.getByRole('checkbox', { name: /^Zeitstrahl/ }).uncheck(); assert.ok(await dialog.getByRole('button', { name: 'PDF herunterladen' }).isDisabled());
      await dialog.getByRole('checkbox', { name: /^Ziele/ }).check(); assert.match(await link.getAttribute('href'), /inhalt=ziele$/); await dialog.getByRole('button', { name: 'Abbrechen' }).click();
      await page.goto(`${base}/intern/vorhaben/${id}/einstellungen`); await pick('Person freigeben', `Kim Muster (reader-${suffix})`); await page.getByRole('button', { name: 'Freigeben', exact: true }).first().click(); await page.getByRole('button', { name: 'Freigabe entfernen: Kim Muster' }).waitFor(); await shot('09-einstellungen');
      const guest = await open(reader); await guest.goto(`${base}/intern/vorhaben/${id}`); await guest.getByText('Nur lesend').waitFor(); assert.equal(await guest.getByRole('button', { name: 'Neues Ziel' }).count(), 0); assert.equal(await guest.getByRole('link', { name: 'Einstellungen' }).count(), 0); await shot('10-lesend', guest);
      assert.equal((await guest.request.get(`${base}/intern/vorhaben/${id}/einstellungen`)).status(), 404);
      const pdf = await guest.request.get(`${base}/api/roadmaps/${id}/pdf`); assert.equal(pdf.status(), 200); assert.equal(pdf.headers()['referrer-policy'], 'no-referrer'); writeFileSync(join(output, `vorhaben-${width}.pdf`), await pdf.body()); assert.equal((await guest.request.get(`${base}/api/roadmaps/${id}/pdf?inhalt=zeitstrahl`)).status(), 200); assert.equal((await guest.request.get(`${base}/api/roadmaps/${id}/pdf?inhalt=falsch`)).status(), 400);
      await q('delete from roadmap_access where roadmap_id=$1', [id]); assert.equal((await guest.request.get(`${base}/intern/vorhaben/${id}`)).status(), 404); assert.equal((await guest.request.get(`${base}/api/roadmaps/${id}/pdf`)).status(), 404); await guest.context().close();

      await page.goto(base + '/intern/aufgaben'); await page.getByRole('link', { name: /Umfrage unter Studierenden/ }).waitFor(); await shot('11-aufgaben'); await page.goto(base + '/intern'); await page.getByRole('heading', { name: 'Deine Vorhaben' }).waitFor(); await shot('12-startseite');
      await page.goto(`${base}/intern/vorhaben/${id}`); await page.getByRole('button', { name: 'Duplizieren' }).click(); dialog = page.getByRole('dialog', { name: 'Vorhaben duplizieren' }); await shot('13-duplizieren'); await dialog.getByLabel('Name').fill(`Kopie ${width} ${suffix}`); await dialog.getByRole('button', { name: 'Duplizieren' }).click(); await page.waitForURL((url) => /\/vorhaben\/\d+$/.test(url.pathname) && !url.pathname.endsWith(`/${id}`)); await page.getByText(/^0 % · 0 von \d+ Zielen erreicht$/).first().waitFor();
      await page.goto(base + '/intern/vorhaben'); await shot('14-uebersicht');

      await page.goto(`${base}/intern/vorhaben/${id}/ziel/${survey}`); await page.getByPlaceholder('LÖSCHEN').fill('LÖSCHEN').catch(() => page.locator('section', { hasText: 'Ziel löschen' }).last().getByRole('textbox').fill('LÖSCHEN')); await page.getByRole('button', { name: 'Ziel löschen', exact: true }).click(); await page.getByRole('dialog').getByRole('button', { name: /löschen/i }).last().click(); await page.waitForURL(`${base}/intern/vorhaben/${id}`); assert.ok((await q('select deleted_at from roadmap_goals where id=$1', [survey]))[0].deleted_at);
      assert.deepEqual(problems, []); await page.context().close();
    }
    console.log('Vorhaben: Browser-Durchlauf erfolgreich');
  } finally {
    if (browser) await browser.close(); child.kill(); await new Promise((r) => (child.exitCode !== null ? r() : child.once('exit', r)));
    writeFileSync(join(output, 'server.log'), log); await pool.end(); await sso.close(); console.log(`Browser artifacts: ${output}`);
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
