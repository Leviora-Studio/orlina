// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { Icon } from "@/components/ui/Icon";
import { FileText } from "lucide-react";
import { useState } from "react";
import { clsx } from "clsx";
import { PdfViewerModal, type PdfViewerModalProps } from "./PdfViewerModal";

export type AttachmentLinkProps = {
  id: number;
  filename: string;
  mime: string;
  /** Abruf-URL (intern: /api/attachment/{id}, öffentlich: /api/status/{token}/attachment/{id}). */
  src: string;
  /** Bearbeiten/Signieren erlaubt (intern, eingeloggt). Öffentlich = false. */
  editable?: boolean;
  signOnly?: boolean;
  /** Hat der Nutzer ein Signatur-Zertifikat hinterlegt? */
  hasCert?: boolean;
  /** Anzeigetext (Standard: Dateiname). */
  label?: string;
  className?: string;
  /** Abweichende Editor-Endpunkte (z. B. Inventar statt Karten-Anhang). */
  fieldsUrl?: string;
  saveAction?: PdfViewerModalProps["saveAction"];
  activeSignatureSlotId?: string;
};

/**
 * Öffnet einen Anhang im integrierten Viewer/Editor statt im Browser-Tab.
 * Nicht darstellbare Typen fallen auf einen normalen Download-Link zurück.
 */
export function AttachmentLink({
  id,
  filename,
  mime,
  src,
  editable = false,
  signOnly = false,
  hasCert = false,
  label,
  className,
  fieldsUrl,
  saveAction,
  activeSignatureSlotId,
}: AttachmentLinkProps) {
  const [open, setOpen] = useState(false);
  const viewable = mime === "application/pdf" || mime.startsWith("image/");
  const text = label ?? filename;

  if (!viewable) {
    return (
      <a href={src} target="_blank" rel="noopener" className={className}>
        <Icon icon={FileText} className="mr-1 inline-block align-[-0.2em] text-muted" />{text}
      </a>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={clsx(!className?.includes("btn") && "inline text-left", className)}
        title="Im Viewer öffnen"
      >
        <Icon icon={FileText} className={clsx("inline-block text-muted", !className?.includes("btn") && "mr-1 align-[-0.2em]")} />{text}
      </button>
      <PdfViewerModal
        open={open}
        onClose={() => setOpen(false)}
        src={src}
        filename={filename}
        mime={mime}
        attachmentId={id}
        signOnly={signOnly}
        editable={editable}
        hasCert={hasCert}
        fieldsUrl={fieldsUrl}
        saveAction={saveAction}
        activeSignatureSlotId={activeSignatureSlotId}
      />
    </>
  );
}
