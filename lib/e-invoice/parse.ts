// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { CII, UBL, type GroupSpec } from "./mapping";
import { cutText, EInvoiceError, readXml, selectNodes, selectValues, type PathContext, type XmlNode } from "./xml";

export type InvoiceValue = { value: string; scheme?: string; currency?: string; mime?: string; filename?: string };
export type InvoiceGroup = { id: string; fields: Record<string, InvoiceValue[]>; groups: InvoiceGroup[] };
/** Angaben der XML-Datei, die keinem Feld der EN 16931 zugeordnet sind. */
export type ExtraValue = { path: string; value: string };
export type ParsedInvoice = { syntax: "ubl" | "cii"; creditNote: boolean; root: InvoiceGroup; extras: ExtraValue[] };

const UBL_NAMESPACE = "urn:oasis:names:specification:ubl:schema:xsd:", CII_NAMESPACE = "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100";
/** Reine Schalter/Kennungen, deren Bedeutung bereits in der Zuordnung steckt. */
const TECHNICAL = new Set(["ChargeIndicator/Indicator", "ChargeIndicator", "TaxScheme/ID", "ApplicableTradeTax/TypeCode", "CategoryTradeTax/TypeCode", "AdditionalReferencedDocument/TypeCode", "AdditionalDocumentReference/DocumentTypeCode", "DocumentReference/DocumentTypeCode", "AdditionalReferencedDocument/ReferenceTypeCode", "UBLVersionID", "TaxTotal/TaxAmount", "TestIndicator/Indicator"]);

/** CII-Datum (Format 102: JJJJMMTT) → JJJJ-MM-TT; UBL-Datum ohne Zeitzonenzusatz. */
function normalize(name: string, node: XmlNode, value: string): string {
  if ((name === "DateTimeString" || name === "DateString") && /^\d{8}$/.test(value) && (!node.attrs.format || node.attrs.format === "102")) return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`;
  return name.endsWith("Date") ? value.replace(/^(\d{4}-\d{2}-\d{2})(?:Z|[+-]\d{2}:\d{2})$/, "$1") : value;
}
function build(node: XmlNode, spec: GroupSpec, context: PathContext): InvoiceGroup {
  const group: InvoiceGroup = { id: spec.id, fields: {}, groups: [] };
  for (const [id, path] of Object.entries(spec.fields ?? {})) {
    const values = selectValues(node, path, context).map(({ value, node: source, attribute }): InvoiceValue => {
      if (attribute) return { value };
      const { schemeID, listID, currencyID, mimeCode, filename } = source.attrs;
      return { value: normalize(source.name, source, value), ...(schemeID || listID ? { scheme: schemeID || listID } : {}), ...(currencyID ? { currency: currencyID } : {}), ...(mimeCode ? { mime: mimeCode } : {}), ...(filename ? { filename } : {}) };
    });
    // Mehrere Zahlungswege wiederholen z. B. Zahlungsart und Verwendungszweck; gleiche Angaben zählen einmal.
    const seen = new Set<string>();
    const unique = values.filter((entry) => { const key = `${entry.scheme ?? ""}\n${entry.value}`; return !seen.has(key) && !!seen.add(key); });
    if (unique.length) group.fields[id] = unique;
  }
  for (const child of spec.groups ?? []) group.groups = group.groups.concat(buildAll(node, child, context));
  if (spec.recursive) group.groups = group.groups.concat(buildAll(node, { ...spec, id: spec.recursive.id, path: spec.recursive.path }, context));
  return group;
}
const buildAll = (node: XmlNode, spec: GroupSpec, context: PathContext) => selectNodes(node, spec.path, context).map((entry) => build(entry, spec, context)).filter((group) => Object.keys(group.fields).length || group.groups.length);

function collectExtras(node: XmlNode, trail: string[], used: Set<XmlNode>, out: ExtraValue[]) {
  const path = [...trail, node.name];
  if (node.children.length) { for (const child of node.children) collectExtras(child, path, used, out); return; }
  if (!node.text || used.has(node) || TECHNICAL.has(node.name) || TECHNICAL.has(path.slice(-2).join("/"))) return;
  if (node.name === "Name" && node.text === "Project reference") return; // fester Fülltext der Norm neben BT-11
  out.push({ path: path.slice(1).join(" / "), value: cutText(normalize(node.name, node, node.text), 2000) });
}

/** Liest eine E-Rechnung (UBL Invoice/CreditNote oder CII); wirft `EInvoiceError` mit verständlicher Meldung. */
export function parseInvoiceXml(bytes: Uint8Array): ParsedInvoice {
  const { node, namespace } = readXml(bytes);
  const ubl = (node.name === "Invoice" || node.name === "CreditNote") && namespace === `${UBL_NAMESPACE}${node.name}-2`;
  const cii = node.name === "CrossIndustryInvoice" && namespace === CII_NAMESPACE;
  if (!ubl && !cii) {
    if (node.name === "CrossIndustryDocument") throw new EInvoiceError("Diese Datei verwendet das veraltete Format ZUGFeRD 1.0. Bitte eine aktuelle XRechnung oder ZUGFeRD-Rechnung (ab Version 2.0.1) anfordern.");
    throw new EInvoiceError("Diese XML-Datei ist keine E-Rechnung im Format XRechnung oder ZUGFeRD.");
  }
  const context: PathContext = { variables: {}, used: new Set() }, spec = ubl ? UBL : CII;
  const code = (path: string) => selectValues(node, path, context)[0]?.value ?? "";
  context.variables = { currency: code(spec.fields!["BT-5"]), taxCurrency: code(spec.fields!["BT-6"]) };
  // Ohne abweichende Buchungswährung darf der Steuerbetrag nicht doppelt erscheinen.
  if (!context.variables.taxCurrency || context.variables.taxCurrency === context.variables.currency) context.variables.taxCurrency = "\u0000";
  const root = build(node, spec, context);
  const extras: ExtraValue[] = [];
  collectExtras(node, [], context.used, extras);
  return { syntax: ubl ? "ubl" : "cii", creditNote: node.name === "CreditNote", root, extras };
}

// ---------------------------------------------------------------------------
// Zugriff auf die Felder
// ---------------------------------------------------------------------------
export const groupsOf = (group: InvoiceGroup, id: string): InvoiceGroup[] => group.groups.flatMap((child) => (child.id === id ? [child] : []));
/** Erste Gruppe dieser Art in beliebiger Tiefe, ohne in Rechnungspositionen zu suchen. */
export function findGroup(group: InvoiceGroup, id: string): InvoiceGroup | undefined {
  for (const child of group.groups) {
    if (child.id === id) return child;
    if (child.id === "BG-25") continue;
    const found = findGroup(child, id);
    if (found) return found;
  }
  return undefined;
}
export const valuesOf = (group: InvoiceGroup | undefined, id: string): InvoiceValue[] => group?.fields[id] ?? [];
export const valueOf = (group: InvoiceGroup | undefined, id: string): string => valuesOf(group, id)[0]?.value ?? "";
