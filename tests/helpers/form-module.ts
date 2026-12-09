// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { Client } from "pg";

/**
 * Das aktive öffentliche Formularmodul ist ein instanzweiter Singleton. Tests, die
 * davon abhängen, laufen in parallelen Prozessen gegen dieselbe Testdatenbank und
 * würden sich gegenseitig umschalten. Eine Session-Advisory-Sperre serialisiert sie;
 * danach gilt wieder der Ausgangszustand einer frisch migrierten Datenbank.
 *
 * Die Sperre läuft über eine eigene Verbindung außerhalb des App-Pools, damit Tests
 * innerhalb des Callbacks `pool.end()` aufrufen können, ohne sich zu verklemmen.
 */
export async function withFormModule<T>(module: "locations" | "finance", fn: () => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL!;
  if (!/^\/orlina_workflows_test_/.test(new URL(url).pathname)) throw Error("isolated test database required");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("select pg_advisory_lock(hashtext('orlina-test-form-module'))");
    await client.query("update application_form_modules set active_module = $1 where id = 1", [module]);
    try {
      return await fn();
    } finally {
      await client.query("update application_form_modules set active_module = 'locations' where id = 1");
      await client.query("select pg_advisory_unlock(hashtext('orlina-test-form-module'))");
    }
  } finally {
    await client.end();
  }
}
