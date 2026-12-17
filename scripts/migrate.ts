// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import "dotenv/config";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { ensureRealtimeTriggers } from "../lib/realtime-triggers";

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool);
  await migrate(db, { migrationsFolder: "./drizzle" });

  // Single source of truth for realtime NOTIFY triggers (same as lib/bootstrap.ts).
  await ensureRealtimeTriggers(pool);

  console.log("✅ Migrationen + Realtime-Trigger angewendet.");
  await pool.end();
}

main().catch((err) => {
  console.error("❌ Migration fehlgeschlagen:", err);
  process.exit(1);
});
