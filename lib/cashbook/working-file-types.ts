// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Ohne Datenbankzugriff, damit Client-Komponenten die erlaubten Endungen kennen.

/** Erlaubte Endungen; die ausgelieferte MIME folgt der Endung, nie dem Browser-Typ. */
export const WORKING_FILE_TYPES: Record<string, string> = {
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xls": "application/vnd.ms-excel",
  ".ods": "application/vnd.oasis.opendocument.spreadsheet",
  ".csv": "text/csv; charset=utf-8",
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".doc": "application/msword",
  ".odt": "application/vnd.oasis.opendocument.text",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};
export const WORKING_FILE_ACCEPT = Object.keys(WORKING_FILE_TYPES).join(",");
export const MAX_WORKING_FILES = 20;
