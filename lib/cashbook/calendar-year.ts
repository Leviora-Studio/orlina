// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { todayInBerlin } from "@/lib/dates";

export const currentCashbookYear = () => Number(todayInBerlin().slice(0, 4));
export const validCashbookYear = (year: number) => Number.isInteger(year) && year >= 1900 && year <= 9998;
export function cashbookDateBounds(year: number) {
  return { minDate: `${year}-01-01`, maxDate: `${year}-12-31` };
}
/** The accounting year, not today's year, bounds late booking-date entries. */
export function defaultCashbookDate(year: number, today = todayInBerlin()) {
  const { minDate, maxDate } = cashbookDateBounds(year);
  return today < minDate ? minDate : today > maxDate ? maxDate : today;
}
