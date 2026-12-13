// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useId, useState } from "react";
import { DatePicker } from "./DatePicker";
import { Select } from "./Select";

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * Datum + Uhrzeit im In-App-Design (DESIGN.md §6.3): DatePicker und zwei
 * Selects für Stunde/Minute statt des nativen `datetime-local`. Übermittelt
 * wie das native Feld `YYYY-MM-DDTHH:MM` (leer, solange kein Datum gewählt ist).
 */
export function DateTimeField({
  name,
  label,
  defaultValue = "",
  defaultHour = "10",
  minuteStep = 15,
}: {
  name: string;
  label: string;
  defaultValue?: string;
  defaultHour?: string;
  minuteStep?: number;
}) {
  const labelId = useId();
  const [date, setDate] = useState(defaultValue.slice(0, 10));
  const [hour, setHour] = useState(defaultValue.slice(11, 13) || defaultHour);
  const [minute, setMinute] = useState(defaultValue.slice(14, 16) || "00");
  const plainLabel = label.replace(/\s*\*$/, "");

  return (
    <div role="group" aria-labelledby={labelId} className="min-w-0">
      <span id={labelId} className="label">
        {label}
      </span>
      <input type="hidden" name={name} value={date ? `${date}T${hour}:${minute}` : ""} />
      <div className="flex flex-wrap items-center gap-2">
        <DatePicker portal value={date} onChange={setDate} ariaLabel={`${plainLabel}: Datum`} className="min-w-[10rem] flex-1" />
        <TimeSelects
          label={plainLabel}
          value={`${hour}:${minute}`}
          onChange={(next) => {
            setHour(next.slice(0, 2));
            setMinute(next.slice(3, 5));
          }}
          minuteStep={minuteStep}
        />
      </div>
    </div>
  );
}

/** Uhrzeit (`HH:MM`) als zwei Selects für Stunde und Minute statt `<input type="time">`. */
export function TimeSelects({
  label,
  value,
  onChange,
  minuteStep = 15,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  minuteStep?: number;
}) {
  const hour = value.slice(0, 2) || "00";
  const minute = value.slice(3, 5) || "00";
  const hours = Array.from({ length: 24 }, (_, i) => ({ value: pad(i), label: pad(i) }));
  const minuteValues = Array.from({ length: Math.ceil(60 / minuteStep) }, (_, i) => pad(i * minuteStep));
  // Ein vorhandener Wert außerhalb des Rasters bleibt auswählbar.
  if (!minuteValues.includes(minute)) minuteValues.push(minute);
  const minutes = minuteValues.sort().map((entry) => ({ value: entry, label: entry }));
  return (
    <div className="flex items-center gap-1.5">
      <Select portal ariaLabel={`${label}: Stunde`} value={hour} onChange={(next) => onChange(`${next}:${minute}`)} options={hours} className="w-[4.75rem]" />
      <span className="text-muted" aria-hidden="true">:</span>
      <Select portal ariaLabel={`${label}: Minute`} value={minute} onChange={(next) => onChange(`${hour}:${next}`)} options={minutes} className="w-[4.75rem]" />
      <span className="text-sm text-muted">Uhr</span>
    </div>
  );
}
