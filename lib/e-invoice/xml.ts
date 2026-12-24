// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Gehärtetes Einlesen der XML-Datei einer E-Rechnung in einen einfachen Baum
 * ohne Namensraum-Präfixe. Die Datei stammt von außen: DTDs/Entitäten, übergroße
 * und beschädigte Dateien werden abgewiesen; Werte bleiben unveränderte Texte
 * (keine Zahlen-/Datumsumwandlung durch den Parser).
 */
import { XMLParser, XMLValidator } from "fast-xml-parser";

/** Verständliche Ablehnung einer hochgeladenen E-Rechnung. */
export class EInvoiceError extends Error {}

export const MAX_INVOICE_XML_BYTES = 10 * 1024 * 1024;
const MAX_ELEMENTS = 200_000;
const DAMAGED = "Die XML-Datei ist beschädigt oder unvollständig und kann nicht gelesen werden.";

export type XmlNode = { name: string; attrs: Record<string, string>; children: XmlNode[]; text: string };
export type XmlRoot = { node: XmlNode; namespace: string };

const ENCODINGS: Record<string, string> = { "utf-8": "utf-8", utf8: "utf-8", "us-ascii": "utf-8", ascii: "utf-8", "iso-8859-1": "windows-1252", latin1: "windows-1252", "windows-1252": "windows-1252", "iso-8859-15": "iso-8859-15", "utf-16": "utf-16le", "utf-16le": "utf-16le", "utf-16be": "utf-16be" };

/** Zeichensatz aus BOM, sonst aus der XML-Deklaration, sonst UTF-8. */
export function decodeXml(bytes: Uint8Array): string {
  let encoding: string | undefined;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
  else if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) encoding = "utf-8";
  else if (bytes[0] === 0x3c && bytes[1] === 0) encoding = "utf-16le";
  else if (bytes[0] === 0 && bytes[1] === 0x3c) encoding = "utf-16be";
  else {
    const declared = /^\s*<\?xml[^>]*?encoding\s*=\s*["']([^"']+)["']/i.exec(Buffer.from(bytes.subarray(0, 300)).toString("latin1"))?.[1];
    encoding = ENCODINGS[(declared ?? "utf-8").trim().toLowerCase()];
    if (!encoding) throw new EInvoiceError("Der Zeichensatz der XML-Datei wird nicht unterstützt.");
  }
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new EInvoiceError(DAMAGED);
  }
}

/** Nur die fünf XML-Standardentitäten und Zeichenreferenzen; genau ein Durchlauf. */
function decodeEntities(value: string): string {
  if (!value.includes("&")) return value;
  return value.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (match, hex, dec, name) => {
    if (name) return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[name] ?? match;
    const code = parseInt(hex ?? dec, hex ? 16 : 10);
    return code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
  });
}
/** Steuerzeichen haben in Rechnungstexten nichts zu suchen (PostgreSQL lehnt NUL ab). */
const clean = (value: string) => value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
/** Kürzt, ohne ein Zeichen aus zwei Hälften (z. B. Emoji) zu zerteilen: PostgreSQL lehnt halbe Zeichen in JSON ab. */
export const cutText = (value: string, max: number) => value.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
const local = (name: string) => name.slice(name.indexOf(":") + 1);

type Raw = Record<string, unknown>;
function convert(raw: Raw): XmlNode | null {
  const name = Object.keys(raw).find((key) => key !== ":@");
  if (!name || name === "#text" || name === "#cdata" || name.startsWith("?")) return null;
  const attrs: Record<string, string> = {};
  for (const [key, value] of Object.entries((raw[":@"] ?? {}) as Record<string, unknown>)) if (!key.startsWith("xmlns")) attrs[local(key)] = clean(decodeEntities(String(value)));
  const children: XmlNode[] = [];
  let text = "";
  for (const child of raw[name] as Raw[]) {
    if ("#text" in child) text += decodeEntities(String(child["#text"]));
    else if ("#cdata" in child) text += ((child["#cdata"] as Raw[]) ?? []).map((part) => String(part["#text"] ?? "")).join("");
    else { const node = convert(child); if (node) children.push(node); }
  }
  return { name: local(name), attrs, children, text: children.length ? "" : clean(text).trim() };
}

export function readXml(bytes: Uint8Array): XmlRoot {
  if (!bytes.length) throw new EInvoiceError("Die XML-Datei ist leer.");
  if (bytes.length > MAX_INVOICE_XML_BYTES) throw new EInvoiceError("Die XML-Datei ist größer als 10 MB.");
  const xml = decodeXml(bytes).replace(/^\uFEFF/, "");
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new EInvoiceError("Die XML-Datei enthält nicht erlaubte Bestandteile (DTD) und wurde deshalb abgelehnt.");
  let elements = 0;
  for (let at = xml.indexOf("<"); at >= 0; at = xml.indexOf("<", at + 1)) if (++elements > MAX_ELEMENTS * 2) throw new EInvoiceError("Die XML-Datei ist zu umfangreich.");
  try {
    if (XMLValidator.validate(xml) !== true) throw new Error("invalid");
    const parsed = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", parseTagValue: false, parseAttributeValue: false, trimValues: false, processEntities: false, cdataPropName: "#cdata", maxNestedTags: 100 }).parse(xml) as Raw[];
    const raw = parsed.find((entry) => { const key = Object.keys(entry).find((k) => k !== ":@"); return !!key && !key.startsWith("?") && !key.startsWith("#"); });
    const node = raw && convert(raw);
    if (!raw || !node) throw new Error("empty");
    const qualified = Object.keys(raw).find((key) => key !== ":@")!, prefix = qualified.includes(":") ? qualified.split(":")[0] : "";
    const namespace = String(((raw[":@"] ?? {}) as Record<string, unknown>)[prefix ? `xmlns:${prefix}` : "xmlns"] ?? "").trim();
    return { node, namespace };
  } catch {
    throw new EInvoiceError(DAMAGED);
  }
}

// ---------------------------------------------------------------------------
// Kleine Pfadsprache für die Feldzuordnung (mapping.ts)
// ---------------------------------------------------------------------------
type Predicate = { path: string[]; not: boolean; values: string[] };
type Step = { name: string; predicates: Predicate[] };
/** " && " = alle Fundstellen, " || " = erste nicht leere Alternative; Schritte "A/B[C/D=x,y]/@attr", "." = Knoten selbst. */
export type PathContext = { variables: Record<string, string>; used: Set<XmlNode> };
export type XmlValue = { value: string; node: XmlNode; attribute?: string };

const cache = new Map<string, Step[][]>();
function compile(path: string): Step[][] {
  let compiled = cache.get(path);
  if (!compiled) {
    compiled = path.split(" || ").map((alternative) => (alternative.match(/(?:[^/[]|\[[^\]]*\])+/g) ?? []).map((step) => {
      const [name] = step.split("[");
      return { name, predicates: [...step.matchAll(/\[([^\]=!]+)(!?=)([^\]]*)\]/g)].map((m) => ({ path: m[1].split("/"), not: m[2] === "!=", values: m[3].split(",") })) };
    }));
    cache.set(path, compiled);
  }
  return compiled;
}
function valuesAt(node: XmlNode, path: string[]): { value: string; node: XmlNode }[] {
  let nodes = [node];
  for (const step of path) {
    if (step.startsWith("@")) return nodes.map((n) => ({ value: n.attrs[step.slice(1)] ?? "", node: n }));
    nodes = nodes.flatMap((n) => n.children.filter((child) => child.name === step));
  }
  return nodes.map((n) => ({ value: n.text, node: n }));
}
function matches(node: XmlNode, predicate: Predicate, context: PathContext): boolean {
  const found = valuesAt(node, predicate.path);
  const expected = predicate.values.map((value) => (value.startsWith("$") ? context.variables[value.slice(1)] ?? "" : value).toLowerCase());
  // Ein fehlendes Feld entspricht dem leeren Wert, z. B. [DocumentTypeCode=,916].
  const hit = (found.length ? found.map((entry) => entry.value) : [""]).some((value) => expected.includes(value.toLowerCase()));
  if (!predicate.path.some((step) => step.startsWith("@"))) for (const entry of found) context.used.add(entry.node);
  return hit !== predicate.not;
}
export function selectNodes(start: XmlNode, path: string, context: PathContext): XmlNode[] {
  if (path === ".") return [start];
  for (const steps of compile(path)) {
    let nodes = [start];
    for (const step of steps) nodes = nodes.flatMap((n) => n.children.filter((child) => child.name === step.name)).filter((n) => step.predicates.every((p) => matches(n, p, context)));
    if (nodes.length) return nodes;
  }
  return [];
}
export function selectValues(start: XmlNode, path: string, context: PathContext): XmlValue[] {
  if (path.includes(" && ")) return path.split(" && ").flatMap((part) => selectValues(start, part, context));
  for (const alternative of path.split(" || ")) {
    const at = alternative.lastIndexOf("@"), attribute = at >= 0 && !alternative.slice(at).includes("]") ? alternative.slice(at + 1) : undefined;
    const elementPath = attribute ? alternative.slice(0, at).replace(/\/$/, "") || "." : alternative;
    const values: XmlValue[] = [];
    for (const node of selectNodes(start, elementPath, context)) {
      const value = attribute ? (node.attrs[attribute] ?? "").trim() : node.text;
      if (!attribute) context.used.add(node);
      if (value) values.push({ value, node, attribute });
    }
    if (values.length) return values;
  }
  return [];
}
