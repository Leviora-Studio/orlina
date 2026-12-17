// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Suche, Filter, Sortierung und Seiten des Beschlussregisters. Öffentliche Ansicht,
// internes Gesamtregister und Unterregister-Ansicht verwenden dieselbe Abfrage; die
// öffentliche zeigt nur als öffentlich markierte Beschlüsse aktiver Unterregister.
import { and, asc, count, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { resolutionRegisters, resolutions, type Resolution } from "@/lib/db/schema";
import { todayInBerlin } from "@/lib/dates";

export const RESOLUTION_PAGE_SIZE = 25;

export const STATUS_FILTERS = [
  { value: "active", label: "In Kraft" },
  { value: "repealed", label: "Außer Kraft" },
  { value: "all", label: "Alle" },
] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number]["value"];

export const SORT_OPTIONS = [
  { value: "decided_desc", label: "Beschlussdatum: neueste zuerst" },
  { value: "decided_asc", label: "Beschlussdatum: älteste zuerst" },
  { value: "number_desc", label: "Beschlussnummer: absteigend" },
  { value: "number_asc", label: "Beschlussnummer: aufsteigend" },
  { value: "title_asc", label: "Titel: A–Z" },
] as const;
export type SortKey = (typeof SORT_OPTIONS)[number]["value"];

export type VisibilityFilter = "all" | "public" | "internal";

/**
 * Welche Beschlüsse eine Ansicht zeigt: `publicOnly` beschränkt auf öffentliche;
 * `internalRegisterIds` nimmt zusätzlich die nicht öffentlichen Beschlüsse dieser
 * Unterregister auf (internes Gesamtregister: Unterregister mit eigener Freigabe).
 */
export type ResolutionScope = { registerIds: number[]; publicOnly: boolean; internalRegisterIds?: number[] };

function visibilityCondition(scope: ResolutionScope): SQL | undefined {
  if (!scope.publicOnly) return undefined;
  const internal = scope.internalRegisterIds ?? [];
  return internal.length ? or(eq(resolutions.isPublic, true), inArray(resolutions.registerId, internal)) : eq(resolutions.isPublic, true);
}

export type ResolutionFilters = {
  q: string;
  /** null = alle verfügbaren Unterregister. */
  registerIds: number[] | null;
  status: StatusFilter;
  sort: SortKey;
  year: number | null;
  page: number;
  visibility: VisibilityFilter;
};

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const all = (value: string | string[] | undefined) => (Array.isArray(value) ? value : value ? [value] : []);

/** Liest die Filter aus der URL. `r` darf nur verfügbare Unterregister enthalten; `rf=1` heißt „Auswahl getroffen“. */
export function parseResolutionFilters(params: Params, available: number[]): ResolutionFilters {
  const status = STATUS_FILTERS.some((option) => option.value === first(params.status)) ? (first(params.status) as StatusFilter) : "active";
  const sort = SORT_OPTIONS.some((option) => option.value === first(params.sort)) ? (first(params.sort) as SortKey) : "decided_desc";
  const yearValue = Number(first(params.jahr));
  const year = Number.isInteger(yearValue) && yearValue >= 1900 && yearValue <= 9999 ? yearValue : null;
  const pageValue = Number(first(params.seite));
  const page = Number.isInteger(pageValue) && pageValue >= 1 && pageValue <= 100000 ? pageValue : 1;
  const visibilityValue = first(params.sichtbarkeit);
  const visibility: VisibilityFilter = visibilityValue === "public" || visibilityValue === "internal" ? visibilityValue : "all";
  const chosen = all(params.r).map(Number).filter((id) => available.includes(id));
  const registerIds = first(params.rf) === "1" || chosen.length ? [...new Set(chosen)] : null;
  return { q: first(params.q).trim().slice(0, 200), registerIds: registerIds && registerIds.length === available.length ? null : registerIds, status, sort, year, page, visibility };
}

/** Gültigkeit eines Beschlusses zum heutigen Tag (Europe/Berlin), anhand der eingetragenen Daten. */
export function resolutionState(row: { effectiveFrom: string | null; repealedOn: string | null }, today = todayInBerlin()): "active" | "upcoming" | "repealed" | "expiring" {
  if (row.repealedOn && row.repealedOn <= today) return "repealed";
  if (row.effectiveFrom && row.effectiveFrom > today) return "upcoming";
  return row.repealedOn ? "expiring" : "active";
}

export type ResolutionListRow = {
  id: number;
  number: string;
  title: string;
  body: string;
  decidedOn: string | null;
  meetingLabel: string | null;
  effectiveFrom: string | null;
  repealedOn: string | null;
  isPublic: boolean;
  registerId: number;
  registerName: string;
};

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/**
 * Beschlüsse der angegebenen Unterregister. `publicOnly` beschränkt auf öffentliche
 * Beschlüsse (öffentliche Seite und internes Gesamtregister).
 */
export async function listResolutions(scope: ResolutionScope, filters: ResolutionFilters) {
  const registers = filters.registerIds ?? scope.registerIds;
  const today = todayInBerlin();
  const conditions: (SQL | undefined)[] = [
    isNull(resolutions.deletedAt),
    isNull(resolutionRegisters.deletedAt),
    inArray(resolutions.registerId, registers.length ? registers.filter((id) => scope.registerIds.includes(id)) : [-1]),
    visibilityCondition(scope),
    filters.visibility === "public" ? eq(resolutions.isPublic, true) : filters.visibility === "internal" ? eq(resolutions.isPublic, false) : undefined,
    filters.status === "active" ? sql`(${resolutions.repealedOn} is null or ${resolutions.repealedOn} > ${today}::date)` : filters.status === "repealed" ? sql`${resolutions.repealedOn} <= ${today}::date` : undefined,
    filters.year ? sql`extract(year from ${resolutions.decidedOn}) = ${filters.year}` : undefined,
  ];
  if (filters.q) {
    const pattern = `%${escapeLike(filters.q)}%`;
    conditions.push(sql`(${resolutions.number} ilike ${pattern} or ${resolutions.title} ilike ${pattern} or ${resolutions.body} ilike ${pattern} or coalesce(${resolutions.meetingLabel}, '') ilike ${pattern})`);
  }
  const where = and(...conditions);
  const order = {
    decided_desc: [sql`${resolutions.decidedOn} desc nulls last`, desc(resolutions.id)],
    decided_asc: [sql`${resolutions.decidedOn} asc nulls last`, asc(resolutions.id)],
    number_desc: [asc(resolutionRegisters.position), asc(resolutionRegisters.name), desc(resolutions.id)],
    number_asc: [asc(resolutionRegisters.position), asc(resolutionRegisters.name), asc(resolutions.id)],
    title_asc: [sql`lower(${resolutions.title}) asc`, asc(resolutions.id)],
  }[filters.sort];
  const [{ total }] = await db.select({ total: count() }).from(resolutions).innerJoin(resolutionRegisters, eq(resolutionRegisters.id, resolutions.registerId)).where(where);
  const pages = Math.max(1, Math.ceil(total / RESOLUTION_PAGE_SIZE));
  const page = Math.min(filters.page, pages);
  const rows: ResolutionListRow[] = await db
    .select({
      id: resolutions.id, number: resolutions.number, title: resolutions.title, body: resolutions.body,
      decidedOn: resolutions.decidedOn, meetingLabel: resolutions.meetingLabel, effectiveFrom: resolutions.effectiveFrom,
      repealedOn: resolutions.repealedOn, isPublic: resolutions.isPublic, registerId: resolutions.registerId, registerName: resolutionRegisters.name,
    })
    .from(resolutions)
    .innerJoin(resolutionRegisters, eq(resolutionRegisters.id, resolutions.registerId))
    .where(where)
    .orderBy(...order)
    .limit(RESOLUTION_PAGE_SIZE)
    .offset((page - 1) * RESOLUTION_PAGE_SIZE);
  return { rows, total, page, pages };
}

/** Jahre mit Beschlüssen (für den Jahresfilter). */
export async function resolutionYears(scope: ResolutionScope): Promise<number[]> {
  if (!scope.registerIds.length) return [];
  const rows = await db
    .selectDistinct({ year: sql<number>`extract(year from ${resolutions.decidedOn})::integer` })
    .from(resolutions)
    .innerJoin(resolutionRegisters, eq(resolutionRegisters.id, resolutions.registerId))
    .where(and(isNull(resolutions.deletedAt), isNull(resolutionRegisters.deletedAt), inArray(resolutions.registerId, scope.registerIds), visibilityCondition(scope), sql`${resolutions.decidedOn} is not null`));
  return rows.map((row) => Number(row.year)).sort((a, b) => b - a);
}

/**
 * Spalten der öffentlichen Fassung (Whitelist): keine interne Notiz, keine Sitzungsverknüpfung,
 * keine Bearbeitenden. Neue Spalten sind damit automatisch nicht öffentlich.
 */
const publicResolutionColumns = {
  id: resolutions.id, registerId: resolutions.registerId, number: resolutions.number, title: resolutions.title, body: resolutions.body,
  decidedOn: resolutions.decidedOn, meetingLabel: resolutions.meetingLabel, votesYes: resolutions.votesYes, votesNo: resolutions.votesNo,
  votesAbstain: resolutions.votesAbstain, effectiveFrom: resolutions.effectiveFrom, repealedOn: resolutions.repealedOn, repealNote: resolutions.repealNote,
};
export type PublicResolution = Pick<Resolution, keyof typeof publicResolutionColumns>;

/** Ein öffentlich sichtbarer Beschluss eines aktiven Unterregisters. */
export async function getPublicResolution(id: number): Promise<{ resolution: PublicResolution; registerName: string } | null> {
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) return null;
  const [row] = await db
    .select({ resolution: publicResolutionColumns, registerName: resolutionRegisters.name })
    .from(resolutions)
    .innerJoin(resolutionRegisters, eq(resolutionRegisters.id, resolutions.registerId))
    .where(and(eq(resolutions.id, id), isNull(resolutions.deletedAt), isNull(resolutionRegisters.deletedAt), eq(resolutions.isPublic, true)));
  return row ?? null;
}

const hasPublicResolution = sql`exists (select 1 from ${resolutions} where ${resolutions.registerId} = ${resolutionRegisters.id} and ${resolutions.isPublic} and ${resolutions.deletedAt} is null)`;

/**
 * Aktive Unterregister für die Filterauswahl: mit mindestens einem öffentlichen Beschluss,
 * im internen Gesamtregister zusätzlich die eigenen freigegebenen (`readableIds`).
 * Namen von Unterregistern ohne öffentliche Beschlüsse erscheinen nie öffentlich.
 */
export async function publicRegisters(readableIds: number[] = []) {
  return db.select({ id: resolutionRegisters.id, name: resolutionRegisters.name }).from(resolutionRegisters)
    .where(and(isNull(resolutionRegisters.deletedAt), readableIds.length ? or(hasPublicResolution, inArray(resolutionRegisters.id, readableIds)) : hasPublicResolution))
    .orderBy(asc(resolutionRegisters.position), asc(resolutionRegisters.name));
}
