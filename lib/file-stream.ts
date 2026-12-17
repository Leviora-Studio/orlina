// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { createHash } from "node:crypto";
import { open, type FileHandle } from "node:fs/promises";

const DEFAULT_CHUNK_SIZE = 64 * 1024;

export type VerifiedFileStreamResult =
  | { ok: true; size: number; stream: ReadableStream<Uint8Array> }
  | { ok: false; reason: "not_found" | "checksum_mismatch" };

/**
 * Opens a file once, optionally verifies its SHA-256 in bounded 64 KiB chunks
 * against the same open descriptor, and returns a ReadableStream that holds
 * `release` until transmission finishes, errors, cancels, or `signal` aborts.
 */
export async function openVerifiedFileStream(
  filePath: string,
  options: {
    expectedSha256?: string;
    release?: () => void;
    signal?: AbortSignal;
    chunkSize?: number;
  } = {},
): Promise<VerifiedFileStreamResult> {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  let released = false;
  const releaseOnce = () => {
    if (released) return;
    released = true;
    options.release?.();
  };

  let fh: FileHandle;
  try {
    fh = await open(filePath, "r");
  } catch {
    releaseOnce();
    return { ok: false, reason: "not_found" };
  }

  let closed = false;
  const closeHandle = async () => {
    if (closed) return;
    closed = true;
    try {
      await fh.close();
    } catch {
      // Ignore already-closed descriptor.
    }
  };

  let size: number;
  try {
    const info = await fh.stat();
    if (!info.isFile()) {
      await closeHandle();
      releaseOnce();
      return { ok: false, reason: "not_found" };
    }
    size = info.size;

    if (options.expectedSha256 !== undefined) {
      const hash = createHash("sha256");
      const buf = Buffer.allocUnsafe(Math.min(chunkSize, Math.max(size, 1)));
      let pos = 0;
      while (pos < size) {
        if (options.signal?.aborted) {
          await closeHandle();
          releaseOnce();
          return { ok: false, reason: "not_found" };
        }
        const toRead = Math.min(buf.length, size - pos);
        const { bytesRead } = await fh.read(buf, 0, toRead, pos);
        if (bytesRead === 0) break;
        hash.update(buf.subarray(0, bytesRead));
        pos += bytesRead;
      }
      if (pos !== size || hash.digest("hex") !== options.expectedSha256) {
        await closeHandle();
        releaseOnce();
        return { ok: false, reason: "checksum_mismatch" };
      }
    }
  } catch {
    await closeHandle();
    releaseOnce();
    return { ok: false, reason: "not_found" };
  }

  let offset = 0;
  let cleaned = false;
  const onAbort = () => {
    void cleanup();
  };
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    options.signal?.removeEventListener("abort", onAbort);
    await closeHandle();
    releaseOnce();
  };

  options.signal?.addEventListener("abort", onAbort, { once: true });
  if (options.signal?.aborted) {
    await cleanup();
    return {
      ok: true,
      size,
      stream: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.close();
        },
      }),
    };
  }

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cleaned || offset >= size) {
        await cleanup();
        controller.close();
        return;
      }
      const len = Math.min(chunkSize, size - offset);
      const buf = new Uint8Array(len);
      try {
        const { bytesRead } = await fh.read(buf, 0, len, offset);
        if (bytesRead === 0) {
          await cleanup();
          controller.close();
          return;
        }
        offset += bytesRead;
        controller.enqueue(bytesRead === len ? buf : buf.subarray(0, bytesRead));
        if (offset >= size) {
          await cleanup();
          controller.close();
        }
      } catch (err) {
        await cleanup();
        controller.error(err);
      }
    },
    async cancel() {
      await cleanup();
    },
  });

  return { ok: true, size, stream };
}
