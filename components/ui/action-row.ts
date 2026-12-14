// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Aktionszeile für Buttons (DESIGN.md §6.1): nebeneinander mit 8 px Abstand.
 * Bricht die Zeile auf schmalen Bildschirmen um, füllen die Buttons ihre Zeile,
 * damit untereinander stehende Buttons gleich breit sind. Reine Icon-Buttons
 * (mit `aria-label`) behalten ihre quadratische Breite.
 */
export const ACTION_ROW = "flex flex-wrap items-center gap-2 max-sm:[&>*]:grow max-sm:[&>[aria-label]]:grow-0";

/**
 * Upload-Zeile: `FileInput` und Absenden nebeneinander (Absenden `shrink-0`).
 * Auf schmalen Bildschirmen stehen beide untereinander in voller Breite,
 * damit der Dateiauswahl-Button und der Absenden-Button gleich breit sind.
 */
export const UPLOAD_ROW = "flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch max-sm:[&>div>button:first-child]:w-full";

/**
 * Listenzeile mit Aktionen rechts (z. B. Vorlagen, Gruppen). Mobil steht der
 * Text oben und die Aktionen darunter in einem zweispaltigen Raster: Buttons
 * sind gleich breit, eine Lösch-Bestätigung (`DeleteConfirm` mit Eingabe)
 * belegt eine eigene Zeile aus Eingabe und Button.
 */
export const LIST_ROW = "card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between";
export const LIST_ROW_ACTIONS = "grid grid-cols-2 gap-2 sm:flex sm:shrink-0 sm:items-center max-sm:[&>form>button]:w-full max-sm:[&>div]:col-span-2 max-sm:[&>div]:grid max-sm:[&>div]:grid-cols-[minmax(0,1fr)_auto] max-sm:[&>div>span]:w-auto";
