// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { useState } from "react";
import { Copy } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { DuplicateRoadmapDialog } from "./RoadmapForms";

export function DuplicateButton({ roadmap }: { roadmap: { id: number; name: string; startsOn: string | null; endsOn: string | null } }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" className="btn-secondary px-3 lg:px-4" aria-label="Duplizieren" title="Duplizieren" onClick={() => setOpen(true)}><Icon icon={Copy} /><span className="hidden lg:inline">Duplizieren</span></button>{open && <DuplicateRoadmapDialog roadmap={roadmap} open onClose={() => setOpen(false)} />}</>;
}
