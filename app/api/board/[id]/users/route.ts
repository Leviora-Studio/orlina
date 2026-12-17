// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { canConfigureBoardSettings, canEditBoard, getBoardById, getBoardMemberUsers } from "@/lib/authz";
import { viewableAvatarIds } from "@/lib/avatar-visibility";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { parseApiId } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

// Mitgliederlisten nie in Browser-/Proxy-Caches.
const headers = { "Cache-Control": "private, no-store" };

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ users: [] }, { status: 401, headers });
  if (!rateLimit(`board-users:${user.id}`, 120, 60_000)) {
    return NextResponse.json({ users: [] }, { status: 429, headers: { ...headers, "Retry-After": "60" } });
  }

  const boardId = parseApiId((await params).id);
  const board = boardId == null ? null : await getBoardById(boardId);
  if (!board) {
    return NextResponse.json({ users: [] }, { status: 403, headers });
  }
  const canConfigure = await canConfigureBoardSettings(user, board);
  if (!canConfigure) {
    const canEdit = await canEditBoard(user, board);
    const visible = canEdit ? await getVisibleFieldKeys(board.id) : null;
    if (!canEdit || (!visible?.has("assignee") && !visible?.has("creator"))) {
      return NextResponse.json({ users: [] }, { status: 403, headers });
    }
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
  const page = members.slice(0, 10);
  const viewableAvatars = await viewableAvatarIds(
    user,
    page.filter((m) => !!m.avatarPath).map((m) => m.id),
  );
  // Kein Speicherpfad und kein Existenzorakel: hasAvatar nur, wenn canViewAvatar das Bild erlaubt.
  return NextResponse.json(
    { users: page.map(({ avatarPath, ...member }) => ({ ...member, hasAvatar: !!avatarPath && viewableAvatars.has(member.id) })) },
    { headers },
  );
}
