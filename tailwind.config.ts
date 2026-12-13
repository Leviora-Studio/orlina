// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { Config } from "tailwindcss";

/**
 * Orlina Studio — Warm Architectural Paper + Executive Ink Design System.
 *
 * Zurückhaltend warme Papier-Neutrals (nur ein Hauch Beige), tiefes Orlina-Executive-Navy als
 * Navigationsanker, leuchtendes Royal Cobalt als Aktionsfarbe und harmonisierte
 * redaktionelle Semantiktöne (Waldgrün, Ocker, Terrakotta-Karmin).
 *
 * Übergangs-Aliase (slate/green/emerald/amber/red/blue) bilden bestehenden Code
 * direkt auf das neue System ab.
 */
const neutral = {
  0: "#ffffff",
  25: "#fcfcfb",
  50: "#f6f6f3",
  100: "#eeede9",
  150: "#e6e4df",
  200: "#dbd8d2",
  300: "#c6c2bb",
  400: "#999590",
  500: "#64615b",
  600: "#4a4742",
  700: "#35332f",
  800: "#23211e",
  900: "#171614",
  950: "#0d0c0b",
};

const brand = {
  50: "#eef4ff",
  100: "#dbe8fe",
  200: "#bbd3fd",
  300: "#8bb4fa",
  400: "#568bf5",
  500: "#336ae6",
  600: "#204ec4",
  700: "#193da0",
  800: "#162f7a",
  900: "#112257",
  950: "#0a1636",
};

const success = {
  50: "#edf8f3",
  100: "#d4f0e3",
  200: "#a8e0c7",
  300: "#6fc9a4",
  400: "#36ad80",
  500: "#179266",
  600: "#0e7c56",
  700: "#0b6345",
  800: "#0b4f38",
  900: "#09412f",
  950: "#04241a",
};

const warning = {
  50: "#fef9ec",
  100: "#fdefcd",
  200: "#fadc95",
  300: "#f5c259",
  400: "#efa62c",
  500: "#df8a12",
  600: "#c26f0a",
  700: "#9b540a",
  800: "#7e430f",
  900: "#683710",
  950: "#3b1b05",
};

const danger = {
  50: "#fef3f2",
  100: "#fde3e1",
  200: "#fccac7",
  300: "#f8a49f",
  400: "#f07069",
  500: "#e04840",
  600: "#c8322b",
  700: "#a4231d",
  800: "#87201b",
  900: "#701f1b",
  950: "#3d0d0b",
};

// Dauerhaft gesperrt bleibt in Waldgrün (bestätigt, eingefroren) mit Schloss-Icon.
const locked = success;

// Tiefes Executive Navy für Navigationsleiste, Login-Fassade und dunkle Akzente.
const chrome = {
  bg: "var(--chrome-bg)",
  deep: "var(--chrome-bg-deep)",
  elevated: "var(--chrome-bg-elevated)",
  hover: "var(--chrome-hover)",
  active: "var(--chrome-active)",
  border: "var(--chrome-border)",
  text: "var(--chrome-text)",
  muted: "var(--chrome-text-muted)",
  accent: "var(--chrome-accent)",
};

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
        chrome,
        // Übergangs-Aliase für Bestandscode.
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
        "2xs": ["0.6875rem", { lineHeight: "0.9375rem", letterSpacing: "0.02em" }],
        xs: ["0.75rem", { lineHeight: "1.05rem" }],
        small: ["0.8125rem", { lineHeight: "1.1875rem" }],
        sm: ["0.875rem", { lineHeight: "1.4rem" }],
        base: ["1rem", { lineHeight: "1.55rem" }],
        lg: ["1.125rem", { lineHeight: "1.625rem", letterSpacing: "-0.014em" }],
        xl: ["1.25rem", { lineHeight: "1.75rem", letterSpacing: "-0.018em" }],
        "2xl": ["1.625rem", { lineHeight: "2.05rem", letterSpacing: "-0.025em" }],
        "3xl": ["2rem", { lineHeight: "2.35rem", letterSpacing: "-0.03em" }],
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
        fast: "130ms",
        base: "200ms",
        slow: "280ms",
      },
      transitionTimingFunction: {
        out: "cubic-bezier(0.16, 1, 0.3, 1)",
        in: "cubic-bezier(0.4, 0, 1, 1)",
      },
      keyframes: {
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        "dialog-in": {
          from: { opacity: "0", transform: "translateY(10px) scale(0.975)" },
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
          from: { boxShadow: "0 0 0 3px rgba(86, 139, 245, 0.75)" },
          to: { boxShadow: "0 0 0 3px rgba(86, 139, 245, 0)" },
        },
      },
      animation: {
        "fade-in": "fade-in 180ms cubic-bezier(0.16, 1, 0.3, 1)",
        "dialog-in": "dialog-in 260ms cubic-bezier(0.16, 1, 0.3, 1)",
        "sheet-in": "sheet-in 280ms cubic-bezier(0.16, 1, 0.3, 1)",
        "pop-in": "pop-in 180ms cubic-bezier(0.16, 1, 0.3, 1)",
        "rise-in": "rise-in 260ms cubic-bezier(0.16, 1, 0.3, 1)",
        "skeleton-pulse": "skeleton-pulse 1.4s ease-in-out infinite",
        "ring-fade": "ring-fade 1.2s ease-out forwards",
      },
      maxWidth: {
        form: "40rem",
        public: "46rem",
        settings: "66rem",
        detail: "74rem",
        wide: "92rem",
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
