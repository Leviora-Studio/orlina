// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useId, useRef, useState } from "react";
import { clsx } from "clsx";
import { CircleCheck, Upload } from "lucide-react";
import { Icon } from "./ui/Icon";

export function FileInput({
  name,
  accept,
  required,
  className,
  label = "Datei auswählen",
  disabled,
  onSelect,
  hideStatus,
  triggerClassName,
  multiple = false,
  onFiles,
}: {
  name?: string;
  accept?: string;
  required?: boolean;
  className?: string;
  label?: string;
  disabled?: boolean;
  onSelect?: () => void;
  hideStatus?: boolean;
  triggerClassName?: string;
  multiple?: boolean;
  onFiles?: (files: File[]) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const id = useId();
  const [fileName, setFileName] = useState("");

  return (
    <div className={clsx("flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2", className)}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => ref.current?.click()}
        className={triggerClassName ?? "btn-secondary btn-sm shrink-0"}
      >
        {!triggerClassName && <Icon icon={Upload} />}
        {fileName ? "Andere Datei" : label}
      </button>
      {hideStatus ? null : fileName ? (
        <span className="inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-md bg-success-50 px-2.5 text-small font-medium text-success-800 ring-1 ring-inset ring-success-200">
          <Icon icon={CircleCheck} size={14} className="text-success-600" />
          <span className="truncate">{fileName}</span>
        </span>
      ) : (
        <span className="text-small text-muted">Keine Datei ausgewählt</span>
      )}
      <input
        ref={ref}
        id={id}
        type="file"
        multiple={multiple}
        name={name}
        accept={accept}
        required={required}
        disabled={disabled}
        className="sr-only"
        onChange={(e) => {
          if (onFiles) {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) onFiles(files);
            return;
          }
          const file = e.target.files?.[0];
          setFileName(file?.name ?? "");
          if (file) onSelect?.();
        }}
      />
    </div>
  );
}
