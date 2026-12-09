// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import {FEEDBACK_REQUIRED_CARD_FIELD_KEYS,CARD_FIELD_LABELS,type CardFieldKey} from "@/lib/constants";
import {ReceiptBrandingForm} from "@/components/admin/ReceiptBrandingForm";
import {logoVersion} from "@/lib/receipt-branding";
import { isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { boardCardFields, boards, boardStatuses, feedbackAreas } from "@/lib/db/schema";
import { FeedbackAreaEditor } from "@/components/admin/FeedbackAreaEditor";
import { CreateFeedbackAreaForm } from "@/components/admin/CreateFeedbackAreaForm";

export const metadata = { title: "Umfragen — Orlina" };

export default async function UmfragenPage() {
  // Nicht nur im Layout: Guard in JEDEM Handler (CLAUDE.md) — Layout-Guards
  // greifen bei segmentgenauen RSC-Navigationsrequests nicht zwingend.
  await requireAdmin();

  const allAreas = await db
    .select()
    .from(feedbackAreas).where(activeRows.feedbackAreas)
    .orderBy(feedbackAreas.position, feedbackAreas.id);

  // Leih-System-Boards sind kein zulässiges Ziel (siehe
  // setFeedbackAreaTargetAction) — gar nicht erst anbieten.
  const allBoards = await db
    .select()
    .from(boards)
    .where(trashAnd(activeRows.boards, isNull(boards.inventoryBoardId)))
    .orderBy(boards.name);
  const allStatuses = await db
    .select()
    .from(boardStatuses).where(activeRows.boardStatuses)
    .orderBy(boardStatuses.position);

  const fieldRows=await db.select().from(boardCardFields);
  const boardsWithStatuses = allBoards.map((b) => ({
    id: b.id,
    name: b.name,
    missingRequiredFields:FEEDBACK_REQUIRED_CARD_FIELD_KEYS.filter(key=>!fieldRows.some(field=>field.boardId===b.id&&field.fieldKey===key&&field.visible)).map(key=>CARD_FIELD_LABELS[key as CardFieldKey]),
    statuses: allStatuses
      .filter((s) => s.boardId === b.id)
      .map((s) => ({ id: s.id, name: s.name })),
  }));

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Umfragen &amp; Feedback-Routing</h2>
        <p className="text-sm text-slate-500">
          Pro Bereich Ziel-Board und Spalte festlegen. Nur aktivierte Bereiche
          erscheinen im öffentlichen Feedback-Formular unter <code>/feedback</code>;
          aktivieren ist erst mit gültigem Ziel möglich.
        </p>
      </div>

      <CreateFeedbackAreaForm />

      {allBoards.length === 0 && (
        <p className="rounded-lg border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800">
          Es gibt noch keine Boards. Lege zuerst ein Board an, um Bereiche darauf
          zu routen.
        </p>
      )}
      {allAreas.length === 0 && allBoards.length > 0 && (
        <p className="card px-6 py-12 text-center text-sm text-muted">
          Noch keine Bereiche angelegt.
        </p>
      )}
      {allAreas.map((area) => (
        <FeedbackAreaEditor
          key={area.id}
          area={{
            id: area.id,
            name: area.name,
            enabled: area.enabled,
            targetBoardId: area.targetBoardId,
            targetStatusId: area.targetStatusId,
          }}
          boards={boardsWithStatuses}
          receiptSettings={<ReceiptBrandingForm scope={{kind:"feedback",id:area.id}} enabled={area.receiptBrandingEnabled} organization={area.receiptOrganization} hasLogo={!!area.receiptLogoPng} version={logoVersion(area.receiptLogoPng)} resourceName={area.name}/>}
        />
      ))}
    </div>
  );
}
