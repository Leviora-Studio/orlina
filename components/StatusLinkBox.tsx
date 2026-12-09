// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { toast } from "@/components/ui/Toaster";
import { useEffect, useRef, useState } from "react";

/**
 * Auffälliger roter Kasten ganz oben auf der Statusseite: Der Status-Link ist
 * das EINZIGE, womit der Antragsteller seinen Antrag wiederfindet — er wird
 * nicht per Mail verschickt. Deshalb steht er vor allem anderen, der Link ist
 * größer gesetzt als der Hinweistext und direkt kopierbar.
 */
export function StatusLinkBox({
  link,
  pdfHref,
  subject = "deinen Antrag",
}: {
  link: string;
  /** Optionaler Button oben rechts (z. B. Eingangsbestätigung als PDF). */
  pdfHref?: string;
  /** Wovon der Link der einzige Zugang ist — im Akkusativ, z. B. „deine Anfrage". */
  subject?: string;
}) {
  // idle → copied (Haken) bzw. failed (Hinweis „bitte manuell markieren").
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const copied = status === "copied";
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  /** Fallback ohne Clipboard-API: unsichtbares Textfeld + execCommand. */
  function copyViaTextarea(): boolean {
    try {
      const ta = document.createElement("textarea");
      ta.value = link;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "0";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, link.length); // iOS braucht den expliziten Bereich
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  async function copy() {
    // navigator.clipboard EXISTIERT auch dort, wo es abgewiesen wird (fehlende
    // Berechtigung, unsicherer Kontext, iframe ohne clipboard-write) — die
    // Existenzprüfung allein reicht deshalb nicht. Bei jedem Fehlschlag wird
    // auf execCommand zurückgefallen.
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) ok = copyViaTextarea();

    // Blockiert der Browser das Kopieren (Berechtigung/Kontext), KEINE falsche
    // Erfolgsmeldung zeigen, sondern auf manuelles Markieren hinweisen.
    setStatus(ok ? "copied" : "failed");
    if (ok) toast("Link kopiert");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus("idle"), ok ? 2000 : 4000);
  }

  return (
    <div className="card overflow-hidden border-brand-200">
      <div className="bg-brand-50 px-4 py-4 sm:px-5">
        <p className="flex items-center gap-2 text-sm font-semibold text-brand-900">
          <KeyIcon />
          Bitte speichere diesen Link:
        </p>

        {/* Der Link bekommt die volle Kastenbreite — er ist lang, und je weniger
            er umbricht, desto leichter lässt er sich lesen und markieren. Nur das
            Kopiericon steht daneben. */}
        <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-brand-200 bg-surface p-2.5">
          <a
            href={link}
            className="min-w-0 flex-1 break-all tabular-nums text-sm font-medium leading-relaxed text-primary underline decoration-brand-300 underline-offset-2 hover:decoration-brand-600"
          >
            {link}
          </a>
          <button
            type="button"
            onClick={copy}
            aria-label={copied ? "Link kopiert" : "Link kopieren"}
            title={copied ? "Kopiert!" : "Link kopieren"}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-strong bg-surface text-secondary transition-colors duration-fast hover:bg-neutral-50 hover:text-primary focus:outline-none focus-visible:shadow-focus"
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
          </button>
        </div>

        {/* Erfolg signalisiert sichtbar der grüne Haken im Button; hier nur fürs
            Screenreader-Publikum (sr-only → reserviert keine Leerzeile). Ein
            Fehlschlag braucht dagegen sichtbaren Text. */}
        <p aria-live="polite" className="sr-only">
          {status === "copied" ? "Link kopiert." : ""}
        </p>
        {status === "failed" && (
          <p className="mt-2 text-sm font-medium text-red-800">
            Dein Browser erlaubt kein automatisches Kopieren — bitte markiere den
            Link von Hand.
          </p>
        )}
      </div>

      {/* Hinweistext und PDF-Button teilen sich die Fußzeile. flex-wrap: auf
          schmalen Bildschirmen rutscht der Button unter den Text. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-brand-200 px-4 py-3 sm:px-5">
        <p className="min-w-[14rem] flex-1 text-small text-warning-800">
          Ohne diesen Link kommst du nicht mehr an {subject} — er wird nicht per
          E-Mail verschickt.
        </p>
        {pdfHref && (
          <a href={pdfHref} className="btn-primary shrink-0 whitespace-nowrap">
            <DownloadIcon />
            Eingangsbestätigung (PDF)
          </a>
        )}
      </div>
    </div>
  );
}

function KeyIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-brand-600">
      <path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4" />
      <path d="m21 2-9.6 9.6" />
      <circle cx="7.5" cy="15.5" r="5.5" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 15V3" />
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="text-success-600"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}
