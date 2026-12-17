// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { isIP } from "node:net";

/**
 * SSRF-Schutz: erlaubt nur http(s) auf öffentlich erreichbare Hosts.
 * Blockt Loopback, private/Link-Local/CGNAT- und reservierte Bereiche (inkl.
 * Cloud-Metadata 169.254.169.254), einlabelige Hostnamen (Docker-Service-Namen,
 * auch mit abschließendem Punkt), IPv4-mapped IPv6 in jeder Schreibweise sowie
 * nicht-globale IPv6 (inkl. 6to4, Teredo und Dokumentationsbereiche).
 *
 * `isPublicHost` prüft Hostnamen UND aufgelöste IPs und wird daher auch im
 * verbindungszeitlichen DNS-Lookup des Nextcloud-Clients wiederverwendet
 * (dort wird die IP zusätzlich gepinnt → echter Anti-Rebinding-Schutz).
 */

/** Streng gepunktete Dezimal-IPv4 → vier Oktette (sonst null). */
function ipv4Octets(host: string): number[] | null {
  if (isIP(host) !== 4) return null;
  return host.split(".").map(Number);
}

function isPublicIpv4([a, b, c]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127) return false; // this-network / privat / loopback
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT 100.64/10
  if (a === 169 && b === 254) return false; // link-local / Metadata
  if (a === 172 && b >= 16 && b <= 31) return false; // privat
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF-Protokoll / TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false; // 6to4-Relay (veraltet)
  if (a === 192 && b === 168) return false; // privat
  if (a === 198 && (b === 18 || b === 19)) return false; // Benchmarking 198.18/15
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a >= 224) return false; // multicast / reserviert / broadcast
  return true;
}

/** Gültige IPv6 → acht 16-bit-Gruppen, auch mit eingebetteter IPv4 (sonst null). */
function ipv6Hextets(host: string): number[] | null {
  if (isIP(host) !== 6) return null;
  let text = host.split("%")[0];
  const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (tail) {
    const octets = ipv4Octets(tail[1]);
    if (!octets) return null;
    text = `${text.slice(0, -tail[1].length)}${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`;
  }
  const [head, rest] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = rest === undefined ? [] : rest ? rest.split(":") : [];
  const fill = rest === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array<string>(Math.max(0, fill)).fill("0"), ...right];
  if (groups.length !== 8) return null;
  return groups.map((g) => parseInt(g, 16));
}

function isPublicIpv6(h: number[]): boolean {
  // IPv4-mapped (::ffff:a.b.c.d) → eingebettete IPv4 prüfen.
  if (h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff) {
    return isPublicIpv4([h[6] >> 8, h[6] & 255, h[7] >> 8, h[7] & 255]);
  }
  // Nur global unicast 2000::/3; ::, ::1, IPv4-kompatible, NAT64, ULA, Link-Local … nicht.
  if (h[0] < 0x2000 || h[0] > 0x3fff) return false;
  if (h[0] === 0x2001 && h[1] === 0) return false; // Teredo 2001::/32
  if (h[0] === 0x2001 && h[1] === 0x0db8) return false; // Dokumentation 2001:db8::/32
  if (h[0] === 0x2001 && h[1] === 0x0002 && h[2] === 0) return false; // Benchmarking 2001:2::/48
  if (h[0] === 0x2001 && (h[1] & 0xfff0) === 0x0010) return false; // ORCHID 2001:10::/28
  if (h[0] === 0x2001 && (h[1] & 0xfff0) === 0x0020) return false; // ORCHIDv2 2001:20::/28
  if (h[0] === 0x2002) return false; // 6to4 (kann beliebige IPv4 einbetten)
  if (h[0] === 0x3fff && h[1] < 0x1000) return false; // Dokumentation 3fff::/20
  return true;
}

/**
 * Hostname, dessen letztes Label wie eine Zahl aussieht (dezimal, hex, oktal,
 * verkürzt wie „127.1“), ohne gültige gepunktete IPv4 zu sein. Browser und
 * URL-Parser deuten solche Namen als IPv4 — sie sind nie ein gültiger DNS-Name.
 */
function isAmbiguousNumericHost(host: string): boolean {
  if (isIP(host) !== 0) return false;
  const last = host.split(".").pop() ?? "";
  return /^(?:\d+|0x[0-9a-f]*)$/i.test(last);
}

export function normalizeHost(rawHost: string): string {
  // URL.hostname liefert IPv6 in Klammern ("[::1]") — entfernen. Ein
  // abschließender Punkt (FQDN „localhost.“) ändert das Ziel nicht.
  return rawHost.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
}

/**
 * Hostname oder IP-Literal in üblicher Schreibweise (DNS-Name mit Buchstaben im
 * letzten Label, gepunktete IPv4 oder IPv6). Für frei eingegebene Hosts ohne
 * URL-Parser, z. B. SMTP.
 */
export function isCanonicalHost(rawHost: string): boolean {
  const host = normalizeHost(rawHost);
  if (!host) return false;
  if (isIP(host) !== 0) return true;
  return !isAmbiguousNumericHost(host);
}

/** true = öffentlicher Host/IP; false = intern/privat/reserviert/einlabelig. */
export function isPublicHost(rawHost: string): boolean {
  const host = normalizeHost(rawHost);
  if (!host) return false;

  const v4 = ipv4Octets(host);
  if (v4) return isPublicIpv4(v4);
  const v6 = ipv6Hextets(host);
  if (v6) return isPublicIpv6(v6);
  if (host.includes(":")) return false; // ungültiges IPv6-Literal

  if (host === "localhost" || host.endsWith(".localhost")) return false;
  // Einlabelige Hostnamen (Docker-Service-Namen „db", „sso", „app") blocken.
  if (!host.includes(".")) return false;
  // Nicht-kanonische Zahlen-Hosts (0x7f000001, 127.1 …) nie als öffentlich werten.
  if (isAmbiguousNumericHost(host)) return false;
  return true;
}

/** Validiert eine komplette URL (Schema + Host). Kein DNS-Lookup. */
export function isSafeExternalUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  return isPublicHost(u.hostname);
}

/** Link-Local inkl. Cloud-Metadata (169.254/16, fe80::/10, auch IPv4-mapped). */
export function isLinkLocalAddress(rawHost: string): boolean {
  const host = normalizeHost(rawHost);
  const v4 = ipv4Octets(host);
  if (v4) return v4[0] === 169 && v4[1] === 254;
  const v6 = ipv6Hextets(host);
  if (!v6) return false;
  if (v6.slice(0, 5).every((x) => x === 0) && v6[5] === 0xffff) return v6[6] >> 8 === 169 && (v6[6] & 255) === 254;
  return (v6[0] & 0xffc0) === 0xfe80;
}

type AddressLookup = (host: string) => Promise<{ address: string }[]>;

/**
 * Prüft ein frei eingegebenes SMTP-Ziel anhand der aufgelösten Adressen:
 * Link-Local/Metadata nie; ohne Verschlüsselung nur, wenn alle Adressen intern
 * sind (ein einlabeliger Name kann per DNS-Suchdomäne öffentlich auflösen).
 * Liefert eine Fehlermeldung oder null.
 */
export async function smtpTargetError(host: string, security: "starttls" | "tls" | "none", lookup?: AddressLookup): Promise<string | null> {
  const result = await resolveSmtpTarget(host, security, lookup);
  return "error" in result ? result.error : null;
}

/**
 * Wie `smtpTargetError`, liefert aber die geprüfte Adresse, mit der die Verbindung
 * aufgebaut werden muss: Der Transport verbindet sich nur mit dieser IP (kein zweites
 * Auflösen durch nodemailer, kein DNS-Rebinding zwischen Prüfung und Verbindung).
 */
export async function resolveSmtpTarget(host: string, security: "starttls" | "tls" | "none", lookup?: AddressLookup): Promise<{ address: string } | { error: string }> {
  const resolve: AddressLookup = lookup ?? (async (name) => (await import("node:dns")).promises.lookup(name, { all: true, verbatim: true }));
  let addresses: { address: string }[];
  try { addresses = await resolve(normalizeHost(host)); } catch { addresses = []; }
  if (!addresses.length) return { error: "Der SMTP-Host konnte nicht aufgelöst werden." };
  if (addresses.some((a) => isLinkLocalAddress(a.address))) return { error: "Link-Local-Adressen sind als SMTP-Host nicht erlaubt." };
  if (security === "none" && (isPublicHost(host) || addresses.some((a) => isPublicHost(a.address)))) return { error: "Für öffentliche SMTP-Server ist TLS oder STARTTLS erforderlich." };
  return { address: addresses[0].address };
}
