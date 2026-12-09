// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Umbenennung in Orlina: Das alte Session-Cookie wird nicht mehr gelesen, nur noch
// gelöscht.
import { test } from "node:test";
import assert from "node:assert/strict";
import { getIronSession, sealData } from "iron-session";
import {
  LEGACY_SESSION_COOKIE,
  SESSION_COOKIE,
  withLegacySessionCleanup,
} from "../lib/auth/session";

function cookieJar(initial: Record<string, string>) {
  const jar = new Map(Object.entries(initial));
  const store = {
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => {
      jar.set(name, value);
      return store;
    },
    delete: (name: string) => {
      jar.delete(name);
      return store;
    },
  };
  return { jar, store: withLegacySessionCleanup(store as never) };
}

test("session cookie: only the new name is read", () => {
  const both = cookieJar({ [SESSION_COOKIE]: "neu", [LEGACY_SESSION_COOKIE]: "alt" });
  assert.equal(both.store.get(SESSION_COOKIE)?.value, "neu");
  const legacy = cookieJar({ [LEGACY_SESSION_COOKIE]: "alt" });
  assert.equal(legacy.store.get(SESSION_COOKIE), undefined);
});

test("session cookie: an old session is not adopted, and the next login removes it", async () => {
  const password = "x".repeat(40);
  const seal = await sealData({ userId: 7, sessionVersion: 2 }, { password });
  const { jar, store } = cookieJar({ [LEGACY_SESSION_COOKIE]: seal });
  const session = await getIronSession<{ userId?: number; sessionVersion?: number }>(store, {
    password,
    cookieName: SESSION_COOKIE,
  });
  assert.equal(session.userId, undefined, "the old cookie no longer signs anybody in");
  session.userId = 9;
  await session.save();
  assert.ok(jar.has(SESSION_COOKIE), "saved under the new name");
  assert.equal(jar.has(LEGACY_SESSION_COOKIE), false, "old cookie removed");
});

test("session cookie: logout removes the legacy cookie as well", async () => {
  const password = "y".repeat(40);
  const seal = await sealData({ userId: 3 }, { password });
  const { jar, store } = cookieJar({ [LEGACY_SESSION_COOKIE]: seal });
  const session = await getIronSession<{ userId?: number }>(store, { password, cookieName: SESSION_COOKIE });
  session.destroy();
  assert.equal(jar.has(LEGACY_SESSION_COOKIE), false);
  assert.equal(jar.get(SESSION_COOKIE), "");
});
