// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Migration 0142: vorhandene Anhänge (auch gesperrter Karten) bleiben unverändert und gelten nicht
// als E-Rechnung. Benötigt eine leere Datenbank über TEST_E_INVOICE_MIGRATION_DATABASE_URL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const url = process.env.TEST_E_INVOICE_MIGRATION_DATABASE_URL;

test("e-invoice upgrade keeps every existing attachment untouched", { skip: !url }, async () => {
  assert.match(new URL(url!).pathname, /^\/orlina_workflows_upgrade_test_/);
  const pool = new Pool({ connectionString: url }), temporary = await mkdtemp(join(tmpdir(), "orlina-e-invoice-upgrade-"));
  try {
    assert.equal((await pool.query("select count(*) from information_schema.tables where table_schema='public'")).rows[0].count, "0");
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8")) as { entries: { idx: number; tag: string }[] };
    journal.entries = journal.entries.filter((entry) => entry.idx < 142);
    await mkdir(join(temporary, "meta"));
    await writeFile(join(temporary, "meta/_journal.json"), JSON.stringify(journal));
    for (const { tag } of journal.entries) await copyFile(`drizzle/${tag}.sql`, join(temporary, `${tag}.sql`));
    await migrate(drizzle(pool), { migrationsFolder: temporary });

    const insert = async (sql: string, values: unknown[]) => (await pool.query(`${sql} returning id`, values)).rows[0].id as number;
    const owner = await insert("insert into users(username) values($1)", ["e-invoice-upgrade"]);
    const board = await insert("insert into boards(name,owner_id,is_application_board) values('Bestand',$1,true)", [owner]);
    const status = await insert("insert into board_statuses(board_id,name,is_lock_column) values($1,'Gesperrt',true)", [board]);
    const card = await insert("insert into cards(board_id,status_id,title,applicant,token) values($1,$2,'Alter Antrag','Test','e-invoice-upgrade')", [board, status]);
    for (const [kind, purpose, name] of [["finance_request", null, "Antrag.pdf"], ["other", "receipt", "A1_Q1.pdf"]]) await pool.query("insert into attachments(card_id,kind,upload_purpose,filename,path,mime,size) values($1,$2,$3,$4,$5,'application/pdf',10)", [card, kind, purpose, name, `alt/${name}`]);
    await pool.query("update cards set locked_at=now(), locked_by=$2 where id=$1", [card, owner]);
    const before = (await pool.query("select * from attachments order by id")).rows, cards = (await pool.query("select * from cards")).rows;

    await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
    const empty = { invoice: null, invoice_key: null, original_path: null, original_size: null, original_sha256: null };
    assert.deepEqual((await pool.query("select * from attachments order by id")).rows, before.map((row) => ({ ...row, ...empty })));
    assert.deepEqual((await pool.query("select * from cards")).rows, cards);
    // Quittungen gesperrter Karten bleiben unveränderlich, einschließlich der neuen Spalten.
    await assert.rejects(pool.query("update attachments set invoice='{}' where id=$1", [before[1].id]));
    await assert.rejects(pool.query("insert into attachments(card_id,kind,upload_purpose,filename,path,mime,size,original_path,original_size,original_sha256) values($1,'other','receipt','x.pdf','x','application/pdf',1,'x.xml',1,'y')", [card]), /attachments_original_invoice/);
  } finally { await pool.end(); await rm(temporary, { recursive: true, force: true }); }
});
