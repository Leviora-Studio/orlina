// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { test } from "node:test";
import assert from "node:assert/strict";
import { appOriginSchema } from "../lib/env";

test("app and public base URLs are pure HTTP(S) origins", () => {
  for (const valid of [
    "https://orlina.example",
    "https://orlina.example/",
    "http://localhost:3000",
  ]) {
    assert.equal(appOriginSchema.safeParse(valid).success, true, valid);
  }
  for (const invalid of [
    "javascript:alert(1)",
    "file:///tmp/orlina",
    "https://user:secret@orlina.example",
    "https://orlina.example/intern",
    "https://orlina.example/?from=test",
    "https://orlina.example/#fragment",
  ]) {
    assert.equal(appOriginSchema.safeParse(invalid).success, false, invalid);
  }
});
