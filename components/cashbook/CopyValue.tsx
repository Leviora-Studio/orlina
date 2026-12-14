// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Icon } from "@/components/ui/Icon";

/** Copy button for a single value (DESIGN.md §6.8), e.g. the IBAN of a booking. */
export function CopyValue({ value, label }: { value: string; label: string }) {
    const [copied, setCopied] = useState(false);
    async function copy() {
        try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* Zwischenablage nicht verfügbar: Wert bleibt markierbar. */ }
    }
    return <button type="button" aria-label={copied ? "Kopiert" : label} title={copied ? "Kopiert" : label} onClick={() => void copy()} className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors duration-fast hover:bg-neutral-100 hover:text-primary focus:outline-none focus-visible:shadow-focus">
        <Icon icon={copied ? Check : Copy} size={14} className={copied ? "text-success-700" : undefined}/>
    </button>;
}
