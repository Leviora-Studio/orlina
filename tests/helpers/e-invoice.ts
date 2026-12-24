// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { AFRelationship, PDFDocument } from "pdf-lib";

type Options = { number?: string; type?: string; currency?: string; seller?: string; iban?: string; due?: string; link?: string };

/** Kleine, vollständig erfundene XRechnung (UBL) über 119,00 €. Werte werden unmaskiert eingesetzt. */
export function invoiceXml({ number = "RE-2027-001", type = "380", currency = "EUR", seller = "Büromarkt Beispiel GmbH", iban = "DE89370400440532013000", due = "119.00", link = "" }: Options = {}): string {
  const amount = (name: string, value: string) => `<cbc:${name} currencyID="${currency}">${value}</cbc:${name}>`;
  const party = (name: string, tax: string) => `<cac:Party><cac:PostalAddress><cbc:StreetName>Testweg 1</cbc:StreetName><cbc:CityName>Musterstadt</cbc:CityName><cbc:PostalZone>12345</cbc:PostalZone><cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode></cac:Country></cac:PostalAddress>${tax ? `<cac:PartyTaxScheme><cbc:CompanyID>${tax}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : ""}<cac:PartyLegalEntity><cbc:RegistrationName>${name}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
<cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</cbc:CustomizationID>
${number ? `<cbc:ID>${number}</cbc:ID>` : ""}<cbc:IssueDate>2027-01-15</cbc:IssueDate><cbc:DueDate>2027-02-14</cbc:DueDate><cbc:InvoiceTypeCode>${type}</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>${currency}</cbc:DocumentCurrencyCode><cbc:BuyerReference>Vorgang 1</cbc:BuyerReference>
${link ? `<cac:AdditionalDocumentReference><cbc:ID>Anlage</cbc:ID><cac:Attachment><cac:ExternalReference><cbc:URI>${link}</cbc:URI></cac:ExternalReference></cac:Attachment></cac:AdditionalDocumentReference>` : ""}
<cac:AccountingSupplierParty>${party(seller, "DE123456789")}</cac:AccountingSupplierParty><cac:AccountingCustomerParty>${party("Studierendenschaft Beispiel", "")}</cac:AccountingCustomerParty>
<cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode><cac:PayeeFinancialAccount><cbc:ID>${iban}</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans>
<cac:TaxTotal>${amount("TaxAmount", "19.00")}<cac:TaxSubtotal>${amount("TaxableAmount", "100.00")}${amount("TaxAmount", "19.00")}<cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>19</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>
<cac:LegalMonetaryTotal>${amount("LineExtensionAmount", "100.00")}${amount("TaxExclusiveAmount", "100.00")}${amount("TaxInclusiveAmount", "119.00")}${amount("PayableAmount", due)}</cac:LegalMonetaryTotal>
<cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="C62">2</cbc:InvoicedQuantity>${amount("LineExtensionAmount", "100.00")}<cac:Item><cbc:Name>Papier</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>19</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item><cac:Price>${amount("PriceAmount", "50.00")}</cac:Price></cac:InvoiceLine>
</Invoice>
`;
}

/** PDF mit eingebetteter Rechnungsdatei, wie es Händler als ZUGFeRD/Factur-X verschicken. */
export async function zugferdPdf(xml: string, filename = "factur-x.xml"): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Rechnung des Händlers");
  await pdf.attach(Buffer.from(xml), filename, { mimeType: "text/xml", afRelationship: AFRelationship.Alternative });
  return Buffer.from(await pdf.save());
}
