// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { Config } from "tailwindcss";

/**
 * Design-Tokens gemäß DESIGN.md §3. Die Rohpaletten (neutral, brand, success,
 * warning, danger, locked) sind die einzige Farbquelle; semantische Namen
 * (surface, sunken, text-primary …) zeigen auf CSS-Variablen in globals.css.
 *
 * Übergang: Die bisher verwendeten Tailwind-Paletten slate/green/emerald/
 * amber/red/blue werden auf die Orlina-Paletten abgebildet, damit noch nicht
 * migrierter Code sofort im neuen Farbsystem erscheint (DESIGN.md §11.2).
 */
const neutral = {
  // Tailwind-Slate wie vor dem Redesign (kühles, leicht bläuliches Grau);
  // 25 und 150 sind Zwischenstufen.
  0: "#ffffff",
  25: "#fbfcfe",
  50: "#f8fafc",
  100: "#f1f5f9",
  150: "#e9eef5",
  200: "#e2e8f0",
  300: "#cbd5e1",
  400: "#94a3b8",
  500: "#64748b",
  600: "#475569",
  700: "#334155",
  800: "#1e293b",
  900: "#0f172a",
  950: "#020617",
};

// Orlina-Blau: aus den Markenfarben abgeleitet (DESIGN.md §3.1). 600 = „Claim Royal“
// #2858C4 als Aktionsfarbe, 800 = „Royal Indigo“ #1D3580, 950 = „Brand Navy“ #0B1D3A.
const brand = {
  50: "#eef3fc",
  100: "#dce6f9",
  200: "#bdd0f3",
  300: "#8eaee8",
  400: "#5c87dc",
  500: "#3a6ad3",
  600: "#2858c4",
  700: "#2147a3",
  800: "#1d3580",
  900: "#142a5e",
  950: "#0b1d3a",
};

const success = {
  50: "#ecfdf5",
  100: "#d1fae5",
  200: "#a7f3d0",
  300: "#6ee7b7",
  400: "#34d399",
  500: "#10b981",
  600: "#059669",
  700: "#047857",
  800: "#065f46",
  900: "#064e3b",
  950: "#022c22",
};

const warning = {
  50: "#fffbeb",
  100: "#fef3c7",
  200: "#fde68a",
  300: "#fcd34d",
  400: "#fbbf24",
  500: "#f59e0b",
  600: "#d97706",
  700: "#b45309",
  800: "#92400e",
  900: "#78350f",
  950: "#451a03",
};

const danger = {
  50: "#fef2f2",
  100: "#fee2e2",
  200: "#fecaca",
  300: "#fca5a5",
  400: "#f87171",
  500: "#ef4444",
  600: "#dc2626",
  700: "#b91c1c",
  800: "#991b1b",
  900: "#7f1d1d",
  950: "#450a0a",
};

// Dauerhaft gesperrt erscheint wie vor dem Redesign grün (bestätigt,
// eingefroren); das Schloss-Icon unterscheidet es von Erfolgsmeldungen.
const locked = success;

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        neutral,
        brand,
        success,
        warning,
        danger,
        locked,
        // Übergangs-Aliase für Bestandscode (später durch Tokens ersetzt).
        slate: neutral,
        green: success,
        emerald: success,
        amber: warning,
        red: danger,
        blue: brand,
        // Semantische Flächen
        app: "var(--bg-app)",
        surface: {
          DEFAULT: "var(--bg-surface)",
          hover: "var(--bg-surface-hover)",
        },
        sunken: "var(--bg-sunken)",
        sidebar: "var(--bg-sidebar)",
        selected: "var(--bg-selected)",
        overlay: "var(--bg-overlay)",
      },
      textColor: {
        primary: "var(--text-primary)",
        secondary: "var(--text-secondary)",
        muted: "var(--text-muted)",
        disabled: "var(--text-disabled)",
        inverse: "var(--text-inverse)",
        link: "var(--text-link)",
        "link-hover": "var(--text-link-hover)",
      },
      borderColor: {
        subtle: "var(--border-subtle)",
        DEFAULT: "var(--border-default)",
        strong: "var(--border-strong)",
        focus: "var(--border-focus)",
      },
      divideColor: {
        subtle: "var(--border-subtle)",
        DEFAULT: "var(--border-default)",
      },
      fontFamily: {
        sans: ["var(--font-sans)"],
        mono: ["var(--font-mono)"],
      },
      fontSize: {
        "2xs": ["0.6875rem", { lineHeight: "0.875rem", letterSpacing: "0.02em" }],
        xs: ["0.75rem", { lineHeight: "1rem" }],
        small: ["0.8125rem", { lineHeight: "1.125rem" }],
        sm: ["0.875rem", { lineHeight: "1.375rem" }],
        base: ["1rem", { lineHeight: "1.5rem" }],
        lg: ["1.125rem", { lineHeight: "1.625rem", letterSpacing: "-0.01em" }],
        xl: ["1.25rem", { lineHeight: "1.75rem", letterSpacing: "-0.01em" }],
        "2xl": ["1.5rem", { lineHeight: "2rem", letterSpacing: "-0.015em" }],
        "3xl": ["1.875rem", { lineHeight: "2.25rem", letterSpacing: "-0.02em" }],
      },
      boxShadow: {
        xs: "var(--shadow-xs)",
        sm: "var(--shadow-sm)",
        DEFAULT: "var(--shadow-sm)",
        md: "var(--shadow-md)",
        lg: "var(--shadow-lg)",
        xl: "var(--shadow-xl)",
        focus: "var(--focus-ring)",
        "focus-danger": "var(--focus-ring-danger)",
      },
      transitionDuration: {
        fast: "120ms",
        base: "180ms",
        slow: "260ms",
      },
      transitionTimingFunction: {
        out: "cubic-bezier(0.16, 1, 0.3, 1)",
        in: "cubic-bezier(0.4, 0, 1, 1)",
      },
      keyframes: {
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        "dialog-in": {
          from: { opacity: "0", transform: "translateY(8px) scale(0.98)" },
          to: { opacity: "1", transform: "translateY(0) scale(1)" },
        },
        "sheet-in": { from: { transform: "translateY(100%)" }, to: { transform: "translateY(0)" } },
        "pop-in": {
          from: { opacity: "0", transform: "translateY(-4px) scale(0.98)" },
          to: { opacity: "1", transform: "translateY(0) scale(1)" },
        },
        "rise-in": { from: { opacity: "0", transform: "translateY(12px)" }, to: { opacity: "1", transform: "translateY(0)" } },
        "skeleton-pulse": { "0%, 100%": { opacity: "1" }, "50%": { opacity: "0.55" } },
        "ring-fade": {
          from: { boxShadow: "0 0 0 3px rgba(143, 184, 251, 0.9)" },
          to: { boxShadow: "0 0 0 3px rgba(143, 184, 251, 0)" },
        },
      },
      animation: {
        "fade-in": "fade-in 180ms cubic-bezier(0.16, 1, 0.3, 1)",
        "dialog-in": "dialog-in 260ms cubic-bezier(0.16, 1, 0.3, 1)",
        "sheet-in": "sheet-in 260ms cubic-bezier(0.16, 1, 0.3, 1)",
        "pop-in": "pop-in 180ms cubic-bezier(0.16, 1, 0.3, 1)",
        "rise-in": "rise-in 260ms cubic-bezier(0.16, 1, 0.3, 1)",
        "skeleton-pulse": "skeleton-pulse 1.4s ease-in-out infinite",
        "ring-fade": "ring-fade 1.2s ease-out forwards",
      },
      maxWidth: {
        form: "40rem",
        public: "45rem",
        settings: "64rem",
        detail: "72rem",
        wide: "90rem",
      },
      zIndex: {
        topbar: "30",
        sidebar: "40",
        popover: "50",
        modal: "60",
        live: "65",
        toast: "70",
      },
    },
  },
  plugins: [],
};

export default config;
