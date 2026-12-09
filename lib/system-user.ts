// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// The system account (Migration 0120) owns the resources of fiscal years. It never
// signs in (fixed subject, inactive, rejected by session resolution and JIT provisioning).
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users, type User } from "@/lib/db/schema";

type Reader = Pick<typeof db, "select">;
let cached: number | null = null;

export async function systemUserId(reader: Reader = db): Promise<number> {
  if (cached != null) return cached;
  const [row] = await reader.select({ id: users.id }).from(users).where(eq(users.isSystem, true));
  if (!row) throw new Error("Das Systemkonto fehlt. Bitte die Datenbankmigrationen ausführen.");
  cached = row.id;
  return row.id;
}

export async function isSystemOwned(resource: { ownerId: number }, reader: Reader = db): Promise<boolean> {
  return resource.ownerId === (await systemUserId(reader));
}

/**
 * Views that previously relied on the owner's own rights (finance projections) treat
 * the system owner like an admin: it may read every source of its own resources.
 */
export function asResourceViewer(owner: User): User {
  return owner.isSystem ? { ...owner, role: "admin", isActive: true } : owner;
}
