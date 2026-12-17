// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { revalidatePath } from "next/cache";
import { eq, max } from "drizzle-orm";
import { db } from "@/lib/db";
import { formDocuments } from "@/lib/db/schema";
import { requireAdmin } from "@/lib/auth";
import { FORM_DOC_EXT, MAX_UPLOAD_BYTES } from "@/lib/constants";
import { deleteStoredFile, displayFileName, formDocMime, saveNamedBuffer, uploadContentError } from "@/lib/attachments";

export type State = { error?: string; success?: string };

export async function uploadFormDocumentAction(
  _prev: State,
  formData: FormData,
): Promise<State> {
  await requireAdmin();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Keine Datei ausgewählt." };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return {
      error: `Datei zu groß (max. ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB).`,
    };
  }
  const lower = file.name.toLowerCase();
  if (!FORM_DOC_EXT.some((e) => lower.endsWith(e))) {
    return {
      error: `Dateityp nicht erlaubt. Zulässig: ${FORM_DOC_EXT.join(", ")}`,
    };
  }

  // MIME und Endung allein aus dem (whitelisted) Originalnamen, nie aus dem
  // Browser-Typ; die ersten Bytes müssen zum Typ passen, weil Bilder und PDFs
  // öffentlich inline ausgeliefert werden.
  const mime = formDocMime(file.name);
  const buf = Buffer.from(await file.arrayBuffer());
  if (formDocContentError(buf, mime)) return { error: "Der Dateiinhalt passt nicht zum Dateityp." };
  const saved = await saveNamedBuffer("form-documents", displayFileName(file.name), buf, mime);
  const [row] = await db.select({ m: max(formDocuments.position) }).from(formDocuments);
  await db.insert(formDocuments).values({
    filename: saved.filename,
    path: saved.relPath,
    mime,
    size: saved.size,
    position: (row?.m ?? -1) + 1,
  });
  revalidatePath("/admin/formular");
  revalidatePath("/");
  return { success: `„${saved.filename}" hinzugefügt.` };
}

/** Inhaltsprüfung der inline ausgelieferten Typen (PDF/PNG/JPEG wie Kartenanhänge, dazu GIF/WebP). */
function formDocContentError(buf: Buffer, mime: string): string | null {
  if (mime === "image/gif") return /^GIF8[79]a/.test(buf.subarray(0, 6).toString("latin1")) ? null : "mismatch";
  if (mime === "image/webp") return buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP" ? null : "mismatch";
  return uploadContentError(buf, mime);
}

export async function deleteFormDocumentAction(id: number): Promise<void> {
  await requireAdmin();
  const [doc] = await db
    .select()
    .from(formDocuments)
    .where(eq(formDocuments.id, id))
    .limit(1);
  if (!doc) return;
  await db.delete(formDocuments).where(eq(formDocuments.id, id));
  await deleteStoredFile(doc.path);
  revalidatePath("/admin/formular");
  revalidatePath("/");
}
