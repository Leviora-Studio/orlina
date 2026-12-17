// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { createSlotLimiter } from "@/lib/concurrency";

/** Begrenzt gleichzeitige bis zu 25 MiB große Kassenbuch-Downloads und -Uploads im Arbeitsspeicher. */
export const cashbookDownloadSlots = createSlotLimiter({ global: 4, perKey: 2 });
export const cashbookUploadSlots = createSlotLimiter({ global: 2, perKey: 1 });
