// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Archivläufe halten für Sperre und Quittierung eine Datenbankverbindung. Ihre
// Zahl ist begrenzt, damit langsame Nextcloud-Server den Pool nicht erschöpfen.
const MAX_ARCHIVE_DELIVERIES = 3;
const MAX_ARCHIVE_WAITERS = 100;
const ARCHIVE_SLOT_WAIT_MS = 60_000;
let activeDeliveries = 0;
const deliveryWaiters: (() => void)[] = [];

/**
 * Führt eine Archivzustellung in einem von wenigen Plätzen aus. Ist keiner
 * rechtzeitig frei, liefert sie `undefined`: Der dauerhafte Auftrag bleibt
 * bestehen und wird vom Worker erneut versucht.
 */
export async function withArchiveDeliverySlot<T>(run: () => Promise<T>): Promise<T | undefined> {
  if (activeDeliveries >= MAX_ARCHIVE_DELIVERIES) {
    if (deliveryWaiters.length >= MAX_ARCHIVE_WAITERS) return undefined;
    const granted = await new Promise<boolean>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        const index = deliveryWaiters.indexOf(wake);
        if (index >= 0) deliveryWaiters.splice(index, 1);
        resolve(false);
      }, ARCHIVE_SLOT_WAIT_MS);
      deliveryWaiters.push(wake);
    });
    if (!granted) return undefined;
  } else {
    activeDeliveries++;
  }
  try {
    return await run();
  } finally {
    // Den Platz direkt weiterreichen, sonst geben ihn Nachzügler frei.
    const next = deliveryWaiters.shift();
    if (next) next();
    else activeDeliveries--;
  }
}
