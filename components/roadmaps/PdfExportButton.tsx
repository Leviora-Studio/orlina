// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { Modal } from "@/components/Modal";
import { ConfirmFooter } from "@/components/ui/ConfirmParts";
import { Icon } from "@/components/ui/Icon";

export function PdfExportButton({ roadmapId, hasTimeline }: { roadmapId: number; hasTimeline: boolean }) {
  const [open, setOpen] = useState(false), [goals, setGoals] = useState(true), [timeline, setTimeline] = useState(true);
  const withTimeline = hasTimeline && timeline, content = goals ? (withTimeline ? "alles" : "ziele") : "zeitstrahl";
  const option = "flex items-start gap-3 rounded-lg border border-subtle p-3 has-[:checked]:border-brand-300 has-[:checked]:bg-brand-50/50";
  return <>
    <button type="button" className="btn-secondary px-3 lg:px-4" aria-label="PDF" title="PDF" onClick={() => setOpen(true)}><Icon icon={Download} /><span className="hidden lg:inline">PDF</span></button>
    {open && <Modal portal manageFocus open onClose={() => setOpen(false)} title="Als PDF speichern">
      <div className="space-y-2">
        <label className={option}><input type="checkbox" className="mt-0.5" checked={goals} onChange={(event) => setGoals(event.target.checked)} /><span className="text-sm"><span className="block font-medium text-primary">Ziele</span><span className="text-small text-muted">Alle Ziele mit Stand, Beschreibung und Ergebnis.</span></span></label>
        <label className={option}><input type="checkbox" className="mt-0.5" checked={withTimeline} disabled={!hasTimeline} onChange={(event) => setTimeline(event.target.checked)} /><span className="text-sm"><span className="block font-medium text-primary">Zeitstrahl</span><span className="text-small text-muted">{hasTimeline ? "Im Querformat auf eigenen Seiten." : "Verfügbar, sobald ein Zeitraum oder Termin eingetragen ist."}</span></span></label>
      </div>
      <ConfirmFooter>
        <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>Abbrechen</button>
        {goals || withTimeline
          ? <a href={`/api/roadmaps/${roadmapId}/pdf?inhalt=${content}`} className="btn-primary" onClick={() => setOpen(false)}>PDF herunterladen</a>
          : <button type="button" className="btn-primary" disabled>PDF herunterladen</button>}
      </ConfirmFooter>
    </Modal>}
  </>;
}
