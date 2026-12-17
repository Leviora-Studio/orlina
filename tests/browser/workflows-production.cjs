// Real Next production server + isolated database and local synthetic OIDC.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { Pool } = require('pg');
const { sealData } = require('iron-session');
const { randomUUID } = require('node:crypto');
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const { inflateRawSync } = require('node:zlib');
const assert = require('node:assert/strict');

function readZipEntries(buffer) {
  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = buffer.subarray(nameStart, nameStart + nameLength).toString('utf8');
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    entries.set(name, method === 8 ? inflateRawSync(compressed) : compressed);
    offset = dataStart + compressedSize;
  }
  return entries;
}
(async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.match(url.pathname, /^\/orlina_workflows_test_/, 'use isolated workflow test DB only');
  const pool = new Pool({ connectionString: url.toString() });
  const output = mkdtempSync(join(tmpdir(), 'orlina-workflows-production-'));
  const uploadDir = join(output, 'uploads');
  const reservation = createServer(); await new Promise(resolve => reservation.listen(0,'127.0.0.1',resolve));
  const port = reservation.address().port; await new Promise(resolve => reservation.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const sso = await require('./synthetic-sso.cjs').startSyntheticSso();
  const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'),'start','-p',String(port),'-H','127.0.0.1'], { cwd: process.env.ORLINA_TEST_BUILD_DIR || process.cwd(), env: { ...process.env, APP_BASE_URL: base, PUBLIC_BASE_URL: base, OIDC_ISSUER: sso.issuer, UPLOAD_DIR: uploadDir, NODE_ENV:'production' }, stdio:['ignore','pipe','pipe'] });
  let log=''; child.stdout.on('data',data=>{log+=data.toString();}); child.stderr.on('data',data=>{log+=data.toString();});
  let browser, ownerId, boardId; const accountIds=[];
  const query = (sql,args=[])=>pool.query(sql,args);
  try {
    let ready=false;
    for(let i=0;i<100;i++) { try { if((await fetch(base+'/api/health')).ok) {ready=true;break;} } catch {} await new Promise(resolve=>setTimeout(resolve,200)); }
    assert.ok(ready,`production server should start\n${log}`);
    const suffix=`browser-${randomUUID()}`;
    ownerId=(await query("insert into users(username,role) values ($1,'admin') returning id",[suffix])).rows[0].id;
    await query('update users set sub=$1 where id=$2',['synthetic:'+ownerId,ownerId]);
    const accs=(await query("insert into accounts(name) values ($1),($2) returning id",[suffix+'-A',suffix+'-B'])).rows; accountIds.push(...accs.map(a=>a.id));
    boardId=(await query("insert into boards(name,owner_id,default_account_id,legacy_finance_fields) values ($1,$2,$3,true) returning id",[suffix,ownerId,accs[1].id])).rows[0].id;
    const statuses=(await query("insert into board_statuses(board_id,name,is_receipt_trigger,position) values ($1,'Quittungen offen',true,0),($1,'Eingereicht',false,1) returning id",[boardId])).rows;
    await query('update boards set resubmit_status_id=$1,receipt_to_status_id=$2 where id=$3',[statuses[0].id,statuses[1].id,boardId]);
    for(const key of ['budget_title','account','requested_amount','approved_amount','actual_amount','other_pdfs']) await query('insert into board_card_fields(board_id,field_key,visible) values ($1,$2,true)',[boardId,key]);
    const token=randomUUID().replaceAll('-','').slice(0,30);
    const card=(await query("insert into cards(board_id,status_id,title,applicant,token,number,budget_title,account_id,requested_amount,approved_amount,actual_amount) values ($1,$2,'Browser-Antrag','Test',$3,'TEST_1','12345',$4,20000,15000,13000) returning id",[boardId,statuses[0].id,token,accs[0].id])).rows[0];
    const hiddenNote = `hidden-note-${randomUUID()}`;
    const hiddenApplicant = `hidden-applicant-${randomUUID()}`;
    await query('update cards set notes=$1,applicant=$2 where id=$3',[hiddenNote,hiddenApplicant,card.id]);
    await query('insert into card_assignees(card_id,user_id) values ($1,$2)',[card.id,ownerId]);
    const hiddenPath = join('cards', String(card.id), 'hidden-student-card.pdf');
    const instructionPath = join('cards', String(card.id), 'generated-instruction.pdf');
    const hiddenBytes = Buffer.from(`hidden-student-card-${randomUUID()}`);
    const instructionBytes = Buffer.from(`generated-instruction-${randomUUID()}`);
    mkdirSync(join(uploadDir, 'cards', String(card.id)), { recursive: true });
    writeFileSync(join(uploadDir, hiddenPath), hiddenBytes);
    writeFileSync(join(uploadDir, instructionPath), instructionBytes);
    const hiddenAttachment=(await query("insert into attachments(card_id,kind,filename,path,mime,size,uploaded_by) values ($1,'student_card','Hidden-student-card.pdf',$2,'application/pdf',$3,$4) returning id",[card.id,hiddenPath,hiddenBytes.length,ownerId])).rows[0];
    const instructionAttachment=(await query("insert into attachments(card_id,kind,upload_purpose,filename,path,mime,size,uploaded_by) values ($1,'other','instruction','Anweisung 1.pdf',$2,'application/pdf',$3,$4) returning id",[card.id,instructionPath,instructionBytes.length,ownerId])).rows[0];
    browser=await chromium.launch({ executablePath:process.env.CHROME_PATH || undefined,headless:true });
    const page=await browser.newPage({viewport:{width:1400,height:1000}});
    await page.context().addCookies([{name:'__Host-orlina_session',secure:true,value:await sealData(sso.session(ownerId),{password:process.env.AUTH_SECRET}),url:base,httpOnly:true,sameSite:'Lax'}]);
    for (const route of ['/intern/protokolle', '/intern/protokolle/neu', '/intern/protokolle/1', '/intern/protokolle/1/einstellungen', '/intern/protokolle/1/sitzung/1', '/vorlagen/protokolle', '/dokumente/1/1', '/dokumente/1/1/ergebnis', '/api/protokolle/1/logos/1', '/api/protokolle/1/sitzung/1/image', '/api/protokolle/1/sitzung/1/pdf', '/api/protokolle/1/sitzung/1/pdf/fields']) {
      assert.equal((await page.request.get(base + route)).status(), 404, `${route}: removed minutes route must not exist`);
    }
    for (const route of ['/intern', '/vorlagen/boards', '/finanzen', '/intern/inventar']) {
      const response = await page.request.get(base + route);
      assert.equal(response.status(), 200, `${route}: remaining module remains accessible`);
      assert.doesNotMatch(await response.text(), /href=["'](?:\/intern\/protokolle|\/vorlagen\/protokolle)/);
    }
    for(const route of [`/intern/card/${card.id}`, `/intern/board/${boardId}`, '/intern/aufgaben']) {
      const response = await page.request.get(base+route);
      assert.equal(response.status(),200);
      const html = await response.text();
      assert.equal(html.includes(hiddenNote),false,`${route}: hidden notes leaked in HTML/client props`);
      assert.equal(html.includes(hiddenApplicant),false,`${route}: hidden applicant leaked in HTML/client props`);
    }
    assert.equal((await page.request.get(`${base}/api/attachment/${hiddenAttachment.id}`)).status(),404,'hidden attachment bytes must not be reachable directly');
    assert.equal((await page.request.get(`${base}/api/attachment/${hiddenAttachment.id}/fields`)).status(),404,'hidden attachment fields must not be reachable directly');
    assert.equal((await page.request.get(`${base}/api/attachment/${instructionAttachment.id}`)).status(),200,'generated instructions remain a deliberate visibility exception');
    const malformedFields=await page.request.get(`${base}/api/attachment/${instructionAttachment.id}/fields`);
    assert.equal(malformedFields.status(),200,'malformed historical PDFs remain a controlled empty-form response');
    assert.deepEqual(await malformedFields.json(),{fields:[]});
    for(const route of ['/api/attachment/2147483648','/api/attachment/2147483648/fields','/api/card/2147483648/zip',`/api/board/2147483648/instruction-template`,`/api/board/2147483648/instruction-template/fields`]) {
      assert.equal((await page.request.get(base+route)).status(),404,`${route}: oversized PostgreSQL IDs are rejected before querying`);
    }
    const zipResponse = await page.request.get(`${base}/api/card/${card.id}/zip`);
    assert.equal(zipResponse.status(),200);
    assert.equal(zipResponse.headers()['content-disposition'].includes('TEST_1'),false,'hidden card number must not leak through the ZIP filename');
    const zipEntries = readZipEntries(Buffer.from(await zipResponse.body()));
    assert.equal(zipEntries.has('Hidden-student-card.pdf'),false,'hidden attachment must not be bundled');
    assert.deepEqual(zipEntries.get('Anweisung 1.pdf'),instructionBytes,'generated instruction must remain bundled');
    await page.goto(`${base}/intern/card/${card.id}`);
    for (const name of ['Belege', 'Leer']) {
      await page.getByRole('textbox', {name:'Neuer Ordnername'}).fill(name);
      await page.getByRole('button', {name:'Ordner erstellen',exact:true}).click();
      for(let i=0;i<40;i++){if((await query('select id from attachment_folders where card_id=$1 and name=$2',[card.id,name])).rowCount)break;await new Promise(resolve=>setTimeout(resolve,100));}
      await page.reload();
    }
    const folderRows=(await query('select * from attachment_folders where card_id=$1 order by id',[card.id])).rows;
    assert.equal(folderRows.length,2,'real folder actions create both folders');
    await page.getByRole('textbox', {name:'Neuer Ordnername'}).fill('belege');
    await page.getByRole('button', {name:'Ordner erstellen',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'existiert bereits'}).waitFor();
    const editor = page.locator('details').filter({has:page.locator('input[name=filename]')}).first();
    await editor.locator('summary').click();
    await editor.getByRole('textbox',{name:'Dateiname',exact:true}).fill('Anweisung neu.pdf');
    await editor.getByRole('combobox',{name:'Zielordner',exact:true}).selectOption(String(folderRows[0].id));
    await editor.getByRole('button',{name:'Speichern',exact:true}).click();
    for(let i=0;i<40;i++){if((await query('select folder_id from attachments where id=$1',[instructionAttachment.id])).rows[0].folder_id===folderRows[0].id)break;await new Promise(resolve=>setTimeout(resolve,100));}
    const organized=(await query('select * from attachments where id=$1',[instructionAttachment.id])).rows[0];
    assert.equal(organized.filename,'Anweisung neu.pdf'); assert.equal(organized.folder_id,folderRows[0].id);
    assert.equal(organized.path,instructionPath,'organization preserves storage path');
    const organizedDownload=await page.request.get(`${base}/api/attachment/${instructionAttachment.id}`);
    assert.deepEqual(Buffer.from(await organizedDownload.body()),instructionBytes,'renaming preserves bytes');
    const organizedZip=readZipEntries(Buffer.from(await (await page.request.get(`${base}/api/card/${card.id}/zip`)).body()));
    assert.deepEqual(organizedZip.get('Belege/Anweisung neu.pdf'),instructionBytes,'ZIP preserves subfolder');
    assert.equal([...organizedZip.keys()].some(name=>name.includes('Hidden-student-card')),false);
    await page.reload();
    await page.setViewportSize({width:390,height:1000});
    const attachmentSection=page.locator('section').filter({has:page.getByRole('heading',{name:'Anhänge',exact:true})});
    const mobileEditor=attachmentSection.locator('details').filter({has:page.locator('input[name=filename]')}).last();
    await mobileEditor.locator('summary').click();
    assert.equal(await mobileEditor.getByRole('textbox',{name:'Dateiname',exact:true}).isVisible(),true);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'folder controls must fit mobile width');
    await attachmentSection.screenshot({path:join(output,'attachments-mobile.png')});
    await page.setViewportSize({width:1400,height:1000});
    assert.equal(await page.getByRole('button',{name:'Weiteren Haushaltstitel hinzufügen',exact:true}).count(),0);
    await page.goto(`${base}/intern/board/${boardId}/einstellungen`);
    await page.getByText('Allgemein',{exact:true}).click();
    const applicationToggle = page.getByRole('checkbox',{name:'Antragsboard: Haushaltstitel auf Karten einplanen',exact:true});
    await applicationToggle.check();
    const generalForm = page.locator('form').filter({has:applicationToggle});
    await generalForm.getByRole('button',{name:'Speichern',exact:true}).click();
    await generalForm.getByText('Gespeichert.',{exact:true}).waitFor();
    assert.equal(await applicationToggle.isChecked(),true,'successful action must not reset board toggle');
    assert.equal((await query('select is_application_board from boards where id=$1',[boardId])).rows[0].is_application_board,true);
    await page.goto(`${base}/intern/card/${card.id}`);
    const plan = page.locator('section').filter({has:page.getByRole('heading',{name:'Haushaltstitel einplanen',exact:true})});
    await plan.getByRole('button',{name:'Haushaltstitel einplanen',exact:true}).click();
    await plan.getByLabel('Betrag (€)',{exact:true}).fill('100');
    await plan.getByLabel('Haushaltstitel',{exact:true}).fill('Planning-1200');
    await plan.getByRole('button',{name:'Weiteren Titel hinzufügen',exact:true}).click();
    await plan.getByLabel('Betrag (€)',{exact:true}).nth(1).fill('250,50');
    await plan.getByLabel('Haushaltstitel',{exact:true}).nth(1).fill('Planning-1300');
    await plan.getByRole('button',{name:'Einplanung speichern',exact:true}).click();
    await plan.getByRole('status').filter({hasText:'Gespeichert.'}).waitFor();
    assert.deepEqual((await query('select allocations from card_budget_plans where card_id=$1',[card.id])).rows[0].allocations,[{amount:10000,budgetTitle:'Planning-1200'},{amount:25050,budgetTitle:'Planning-1300'}]);
    const originalAmounts=(await query('select budget_title,account_id,requested_amount,approved_amount,actual_amount from cards where id=$1',[card.id])).rows[0];
    assert.deepEqual(originalAmounts,{budget_title:'12345',account_id:accs[0].id,requested_amount:20000,approved_amount:15000,actual_amount:13000});
    await page.reload();
    await page.getByText('100,00 € aus Titel Planning-1200 und 250,50 € aus Titel Planning-1300',{exact:true}).waitFor();
    // Synthetic legacy rows simulate an upgraded instance; ordinary app data is untouched.
    await query("insert into card_budget_positions(id,card_id,position,budget_title,account_id,requested_amount,approved_amount,actual_amount) values ($1,$2,0,'12345',$3,20000,15000,13000),($4,$2,1,null,$5,null,null,null)",[randomUUID(),card.id,accs[0].id,randomUUID(),accs[1].id]);
    await query("update cards set budget_mode='positions',budget_title=null,account_id=null,budget_revision=budget_revision+1 where id=$1",[card.id]);
    await page.reload();
    const first=page.getByRole('group',{name:'Position 1',exact:true}), second=page.getByRole('group',{name:'Position 2',exact:true});
    await first.getByLabel('Bezeichnung',{exact:true}).fill('Gegenstand A');
    await second.getByLabel('Haushaltstitel',{exact:true}).fill('12344');
    await second.getByLabel('Bezeichnung',{exact:true}).fill('Gegenstand B');
    await second.getByLabel('Beantragter Betrag (€)',{exact:true}).fill('200');
    await second.getByLabel('Genehmigter Betrag (€)',{exact:true}).fill('200');
    await second.getByLabel('Tatsächliche Ausgaben (€)',{exact:true}).fill('180');
    for(let i=0;i<40;i++){const c=(await query('select approved_amount from cards where id=$1',[card.id])).rows[0];if(c.approved_amount===35000)break;await new Promise(resolve=>setTimeout(resolve,150));}
    const stored=(await query('select * from cards where id=$1',[card.id])).rows[0]; assert.equal(stored.approved_amount,35000); assert.equal(stored.actual_amount,31000);
    assert.equal((await query('select * from card_budget_positions where card_id=$1',[card.id])).rowCount,2);
    await page.screenshot({path:join(output,'card-desktop.png'),fullPage:true});
    await page.setViewportSize({width:390,height:1000});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'real card editor must not overflow on mobile');
    await page.screenshot({path:join(output,'card-mobile.png'),fullPage:true});
    const publicPage=await browser.newPage({viewport:{width:390,height:1000}});
    await publicPage.goto(`${base}/status/${token}`);
    assert.doesNotMatch(await publicPage.content(), /Planning-1200|Planning-1300/, 'motion planning stays private');
    assert.equal(await publicPage.getByRole('button',{name:'Ordner erstellen',exact:true}).count(),0);
    assert.equal(await publicPage.getByRole('textbox',{name:'Dateiname',exact:true}).count(),0);
    await publicPage.getByText('350,00 €',{exact:true}).waitFor();
    const statusApi = (statusUrl=`${base}/status/${token}`) => fetch(base+'/api/public/v1/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({statusUrl})});
    const overlapping = await statusApi();
    assert.equal(overlapping.status,200);
    assert.equal(overlapping.headers.get('cache-control'),'no-store');
    assert.equal(overlapping.headers.get('referrer-policy'),'no-referrer');
    const overlap = await overlapping.json();
    assert.doesNotMatch(JSON.stringify(overlap), /Planning-1200|Planning-1300|planned_budget|allocations/);
    assert.deepEqual(overlap.availableActions,{canResubmit:true,canReceipt:true,canUploadDocuments:true,submitMode:'resubmission'});
    assert.equal(overlap.application.approvedAmountCents,35000);
    assert.equal((await statusApi(`https://foreign.invalid/status/${token}`)).status,400);
    assert.equal((await statusApi(`${base}/feedback/status/${token}`)).status,404);
    for(const endpoint of ['locations','feedback-areas']) {
      const catalog=await fetch(`${base}/api/public/v1/${endpoint}`);
      assert.equal(catalog.status,200); assert.match(catalog.headers.get('content-type'),/application\/json/);
    }
    assert.equal(await publicPage.getByText('Genehmigter Betrag',{exact:true}).count(),1);
    const inputs=publicPage.locator('input[type=file]'); assert.equal(await inputs.count(),3,'general, resubmission and receipt coexist');
    const pdf=name=>({name,mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nlocal test fixture')});
    await inputs.nth(0).setInputFiles([pdf('Original.pdf'),pdf('Nachtrag.pdf')]);
    await publicPage.getByText('Hinzugefügt: Nachtrag.pdf',{exact:true}).waitFor();
    await inputs.nth(2).setInputFiles([pdf('one.pdf'),pdf('two.pdf'),pdf('three.pdf')]);
    assert.equal(await publicPage.getByRole('button',{name:'Quittung einreichen',exact:true}).isDisabled(),true);
    await publicPage.getByText('Hinzugefügt: TEST_1_Q3.pdf',{exact:true}).waitFor();
    const files=(await query('select filename,upload_purpose from attachments where card_id=$1 and uploaded_by is null order by id',[card.id])).rows;
    assert.deepEqual(files.map(f=>f.filename),['Original.pdf','Nachtrag.pdf','TEST_1_Q1.pdf','TEST_1_Q2.pdf','TEST_1_Q3.pdf']);
    assert.equal((await query('select status_id from cards where id=$1',[card.id])).rows[0].status_id,statuses[0].id);
    await publicPage.screenshot({path:join(output,'public-mobile.png'),fullPage:true});
    await publicPage.getByRole('button',{name:'Quittung einreichen',exact:true}).click();
    await publicPage.getByText('Eingereicht. Vielen Dank!',{exact:true}).waitFor();
    assert.equal((await query('select status_id from cards where id=$1',[card.id])).rows[0].status_id,statuses[1].id);
    // The public API adds only the total, not account/position data.
    const response=await statusApi();
    assert.equal(response.status,200,'public status API should accept the generated test status link');
    const json=await response.json(); assert.equal(json.application.approvedAmountCents,35000); assert.equal(JSON.stringify(json).includes('accountId'),false); assert.equal(JSON.stringify(json).includes('budgetPositions'),false);
    assert.deepEqual(json.availableActions,{canResubmit:false,canReceipt:false,canUploadDocuments:true,submitMode:null});
    assert.equal(JSON.stringify(json).includes('folderId'),false,'public API keeps folder metadata internal');
    assert.equal(JSON.stringify(json).includes('Belege'),false,'public API keeps folder names internal');
    assert.equal(json.documents.length,6,'public workflow files and the generated instruction appear in the existing status contract');
    assert.equal(json.documents.filter(d=>d.filename.startsWith('TEST_1_Q')).length,3);
    assert.equal(json.documents.some(d=>d.filename==='Anweisung neu.pdf'),true);
    assert.equal(json.documents.some(d=>d.filename==='Hidden-student-card.pdf'),false);
    await query('update board_statuses set is_archive_trigger=true,is_receipt_trigger=true where id=$1',[statuses[1].id]);
    const archived=await (await statusApi()).json();
    assert.equal(archived.status.archived,true);
    assert.deepEqual(archived.availableActions,{canResubmit:false,canReceipt:false,canUploadDocuments:false,submitMode:null});
    console.log(`Real production workflow smoke passed: ${output}`);
  } finally {
    if(browser)await browser.close(); child.kill('SIGTERM');
    await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));
    if(boardId)await query('delete from boards where id=$1',[boardId]);
    if(accountIds.length)await query('delete from accounts where id=any($1::int[])',[accountIds]);
    if(ownerId)await query('delete from users where id=$1',[ownerId]);
    await pool.end();await sso.close();
  }
})().catch(error=>{console.error(error.message);process.exitCode=1;});
