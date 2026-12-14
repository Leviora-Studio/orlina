// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Spaltenauswahl für interne Ansichten OHNE öffentliche Geheimnisse. Der
// öffentliche Status-Token einer Karte (cards.token) darf intern nie geladen,
// angezeigt oder an Client-Komponenten weitergereicht werden: Sonst könnte das
// Gremium im Namen der antragstellenden Person handeln.

import { getTableColumns } from "drizzle-orm";
import { cards, type Card } from "@/lib/db/schema";

const { token: _publicCardToken, ...columns } = getTableColumns(cards);
/** Alle Kartenspalten außer `token`. */
export const internalCardColumns = columns;
export type InternalCard = Omit<Card, "token">;
