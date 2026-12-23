// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { CreateRoadmapForm } from "@/components/roadmaps/RoadmapForms";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/lib/auth";

export const metadata = { title: "Neues Vorhaben — Orlina" };

export default async function NewRoadmapPage() {
  await requireUser();
  return <><PageHeader breadcrumbs={[{ label: "Vorhaben", href: "/intern/vorhaben" }, { label: "Neues Vorhaben" }]} title="Neues Vorhaben" /><CreateRoadmapForm /></>;
}
