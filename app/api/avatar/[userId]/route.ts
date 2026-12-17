// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { readFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { avatarAbsPath } from "@/lib/avatar";
import { canViewAvatar } from "@/lib/avatar-visibility";
import { parseApiId } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  const me = await getCurrentUser();
  if (!me) return new Response("Unauthorized", { status: 401 });
  // Boards zeigen viele Profilbilder auf einmal; ein Durchprobieren aller IDs wird gebremst.
  if (!rateLimit(`avatar:${me.id}`, 600, 60_000)) return new Response("Zu viele Abrufe.", { status: 429, headers: { "Retry-After": "60" } });

  const { userId } = await params;
  const uid = parseApiId(userId);
  if (uid == null) return new Response("Not found", { status: 404 });
  // Nur bei gemeinsamer Gruppe oder Ressource (fehlend und fremd antworten gleich).
  if (!(await canViewAvatar(me, uid))) return new Response("Not found", { status: 404 });
  // Das Systemkonto ist keine Person (kein Profilbild). Deaktivierte Konten
  // bleiben abrufbar: Nutzerverwaltung und Verläufe zeigen sie weiter mit Bild.
  const [u] = await db
    .select({ avatarPath: users.avatarPath })
    .from(users)
    .where(and(eq(users.id, uid), eq(users.isSystem, false)))
    .limit(1);
  if (!u?.avatarPath) return new Response("Not found", { status: 404 });

  try {
    const buf = await readFile(avatarAbsPath(u.avatarPath));
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "private, max-age=60",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
