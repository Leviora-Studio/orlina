// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { canAccessBoard, getBoardById, getBoardMemberUsers } from "@/lib/authz";
import { parseApiId } from "@/lib/api";

export const dynamic = "force-dynamic";

// Mitgliederlisten nie in Browser-/Proxy-Caches.
const headers = { "Cache-Control": "private, no-store" };

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ users: [] }, { status: 401, headers });

  const boardId = parseApiId((await params).id);
  const board = boardId == null ? null : await getBoardById(boardId);
  if (!board || !(await canAccessBoard(user, board))) {
    return NextResponse.json({ users: [] }, { status: 403, headers });
  }

  const q = (new URL(request.url).searchParams.get("q") ?? "")
    .trim()
    .toLowerCase();
  let members = await getBoardMemberUsers(board);
  if (q) {
    members = members.filter(
      (m) =>
        m.username.toLowerCase().includes(q) ||
        (m.name ?? "").toLowerCase().includes(q),
    );
  }
  // Kein Speicherpfad im Client: nur, ob ein Profilbild existiert (/api/avatar/{id}).
  return NextResponse.json(
    { users: members.slice(0, 10).map(({ avatarPath, ...member }) => ({ ...member, hasAvatar: !!avatarPath })) },
    { headers },
  );
}
