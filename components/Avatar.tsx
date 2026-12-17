// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useState } from "react";
import { clsx } from "clsx";

function initials(username: string): string {
  const parts = username
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return username.slice(0, 2).toUpperCase();
}

// Kuratierte, ruhige Farbtöne harmonisiert mit warmem Naturpapier und Executive Navy.
const PALETTE = [
  "#1E4D8C",
  "#2B6CB0",
  "#1B6B5C",
  "#2F7A52",
  "#8C5A2B",
  "#A64B2A",
  "#8F3448",
  "#5B4486",
  "#3B5B6E",
  "#6B632E",
];

function colorFor(username: string): string {
  let hash = 0;
  for (let i = 0; i < username.length; i++) {
    hash = username.charCodeAt(i) + ((hash << 5) - hash);
  }
  return PALETTE[Math.abs(hash) % PALETTE.length];
}

export function Avatar({
  username,
  src,
  size = 32,
  className,
}: {
  username: string;
  src?: string | null;
  size?: number;
  className?: string;
}) {
  // Nicht abrufbare Profilbilder (z. B. ohne gemeinsame Gruppe/Ressource) zeigen die Initialen.
  const [failed, setFailed] = useState<string | null>(null);
  if (src && failed !== src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        onError={() => setFailed(src)}
        // Vor der Hydration fehlgeschlagene Bilder lösen kein onError mehr aus.
        ref={(img) => { if (img?.complete && img.naturalWidth === 0) setFailed(src); }}
        alt={username}
        width={size}
        height={size}
        className={clsx("shrink-0 rounded-full object-cover", className)}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={clsx(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold text-white",
        className,
      )}
      style={{
        width: size,
        height: size,
        backgroundColor: colorFor(username),
        fontSize: size * 0.4,
      }}
      title={username}
    >
      {initials(username)}
    </span>
  );
}
