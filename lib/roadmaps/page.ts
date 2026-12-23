// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { notFound } from "next/navigation";
import { RoadmapError } from "./access";

/** Fehlende Vorhaben und fehlende Rechte sehen auf Seiten gleich aus: „nicht gefunden“. */
export async function orNotFound<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof RoadmapError) notFound();
    throw error;
  }
}
