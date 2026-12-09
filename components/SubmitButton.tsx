// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useFormStatus } from "react-dom";
import { clsx } from "clsx";
import { Loader2 } from "lucide-react";
import { Icon } from "./ui/Icon";

export function SubmitButton({
  children,
  className,
  disabled,
}: {
  children: React.ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      aria-busy={pending || undefined}
      className={clsx(className)}
    >
      {pending && <Icon icon={Loader2} className="animate-spin" />}
      {children}
    </button>
  );
}
