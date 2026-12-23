// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import test from "node:test";
import assert from "node:assert/strict";
import { normalizeHomePref } from "../lib/home-dashboard";

test("new and existing users see all home sections by default", () => {
  assert.deepEqual(normalizeHomePref(undefined), {
    tasks: true,
    boards: true,
    roadmaps: true,
    finances: true,
    inventories: true,
    meetings: true,
    resolutions: true,
    cashbooks: true,
    order: ["tasks", "boards", "roadmaps", "finances", "inventories", "meetings", "resolutions", "cashbooks"],
  });
  assert.deepEqual(normalizeHomePref({ tasks: false, finances: false }), {
    tasks: false,
    boards: true,
    roadmaps: true,
    finances: false,
    inventories: true,
    meetings: true,
    resolutions: true,
    cashbooks: true,
    order: ["tasks", "boards", "roadmaps", "finances", "inventories", "meetings", "resolutions", "cashbooks"],
  });
});

test("saved home order is validated, deduplicated and completed", () => {
  assert.deepEqual(
    normalizeHomePref({ order: ["protocols", "tasks", "protocols", "invalid", "boards"] }).order,
    ["tasks", "boards", "roadmaps", "finances", "inventories", "meetings", "resolutions", "cashbooks"],
  );
});

test("retired home sections are ignored without changing remaining preferences", () => {
  assert.deepEqual(normalizeHomePref({
    protocols: true,
    tasks: false,
    boards: false,
    inventories: false,
    order: ["protocols", "inventories", "boards", "tasks", "finances"],
  }), {
    tasks: false, boards: false, roadmaps: true, finances: true, inventories: false,
    meetings: true, resolutions: true, cashbooks: true,
    order: ["inventories", "boards", "tasks", "finances", "roadmaps", "meetings", "resolutions", "cashbooks"],
  });
});

test("sections added later are appended to a saved order and stay hidden only when switched off", () => {
  assert.deepEqual(normalizeHomePref({ cashbooks: false, order: ["cashbooks", "boards"] }).order,
    ["cashbooks", "boards", "tasks", "roadmaps", "finances", "inventories", "meetings", "resolutions"]);
  assert.equal(normalizeHomePref({ cashbooks: false }).cashbooks, false);
});
