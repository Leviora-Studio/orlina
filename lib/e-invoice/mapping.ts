// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Zuordnung der Rechnungsfelder der EN 16931 (BT = Feld, BG = Gruppe) zu den
 * beiden XML-Schreibweisen UBL 2.1 und UN/CEFACT CII. Die Tests vergleichen das
 * Ergebnis feldweise mit der KoSIT-Visualisierung der XRechnung-Testsuite.
 */
export type GroupSpec = { id: string; path: string; fields?: Record<string, string>; groups?: GroupSpec[]; recursive?: { id: string; path: string } };

const ublAddress = (one: string, two: string, city: string, zip: string, region: string, country: string, three: string) => ({ [one]: "StreetName", [two]: "AdditionalStreetName", [three]: "AddressLine/Line", [city]: "CityName", [zip]: "PostalZone", [region]: "CountrySubentity", [country]: "Country/IdentificationCode" });
const ciiAddress = (one: string, two: string, city: string, zip: string, region: string, country: string, three: string) => ({ [one]: "LineOne", [two]: "LineTwo", [three]: "LineThree", [city]: "CityName", [zip]: "PostcodeCode", [region]: "CountrySubDivisionName", [country]: "CountryID" });
const SELLER_ADDRESS = ["BT-35", "BT-36", "BT-37", "BT-38", "BT-39", "BT-40", "BT-162"] as const;
const BUYER_ADDRESS = ["BT-50", "BT-51", "BT-52", "BT-53", "BT-54", "BT-55", "BT-163"] as const;
const REPRESENTATIVE_ADDRESS = ["BT-64", "BT-65", "BT-66", "BT-67", "BT-68", "BT-69", "BT-164"] as const;
const DELIVERY_ADDRESS = ["BT-75", "BT-76", "BT-77", "BT-78", "BT-79", "BT-80", "BT-165"] as const;

const ublLineAllowance = (id: string, charge: boolean, ids: string[]): GroupSpec => ({ id, path: `AllowanceCharge[ChargeIndicator=${charge ? "true,1" : "false,0"}]`, fields: { [ids[0]]: "Amount", [ids[1]]: "BaseAmount", [ids[2]]: "MultiplierFactorNumeric", [ids[3]]: "AllowanceChargeReason", [ids[4]]: "AllowanceChargeReasonCode" } });
const ublAllowance = (id: string, charge: boolean, ids: string[]): GroupSpec => {
  const base = ublLineAllowance(id, charge, [ids[0], ids[1], ids[2], ids[5], ids[6]]);
  return { ...base, fields: { ...base.fields, [ids[3]]: "TaxCategory/ID", [ids[4]]: "TaxCategory/Percent" } };
};
const ALLOWANCE = ["BT-92", "BT-93", "BT-94", "BT-95", "BT-96", "BT-97", "BT-98"], CHARGE = ["BT-99", "BT-100", "BT-101", "BT-102", "BT-103", "BT-104", "BT-105"];
const LINE_ALLOWANCE = ["BT-136", "BT-137", "BT-138", "BT-139", "BT-140"], LINE_CHARGE = ["BT-141", "BT-142", "BT-143", "BT-144", "BT-145"];

const quantity = "InvoicedQuantity || CreditedQuantity";
export const UBL: GroupSpec = {
  id: "INVOICE", path: ".",
  fields: {
    "BT-1": "ID", "BT-2": "IssueDate", "BT-3": "InvoiceTypeCode || CreditNoteTypeCode", "BT-5": "DocumentCurrencyCode", "BT-6": "TaxCurrencyCode", "BT-7": "TaxPointDate", "BT-8": "InvoicePeriod/DescriptionCode",
    "BT-9": "DueDate || PaymentMeans/PaymentDueDate", "BT-10": "BuyerReference", "BT-11": "ProjectReference/ID || AdditionalDocumentReference[DocumentTypeCode=50]/ID", "BT-12": "ContractDocumentReference/ID", "BT-13": "OrderReference/ID", "BT-14": "OrderReference/SalesOrderID",
    "BT-15": "ReceiptDocumentReference/ID", "BT-16": "DespatchDocumentReference/ID", "BT-17": "OriginatorDocumentReference/ID", "BT-18": "AdditionalDocumentReference[DocumentTypeCode=130]/ID", "BT-19": "AccountingCost", "BT-20": "PaymentTerms/Note",
  },
  groups: [
    { id: "BG-1", path: "Note", fields: { "BT-22": "." } },
    { id: "BG-2", path: ".", fields: { "BT-23": "ProfileID", "BT-24": "CustomizationID" } },
    { id: "BG-3", path: "BillingReference/InvoiceDocumentReference", fields: { "BT-25": "ID", "BT-26": "IssueDate" } },
    { id: "BG-4", path: "AccountingSupplierParty/Party", fields: { "BT-27": "PartyLegalEntity/RegistrationName", "BT-28": "PartyName/Name", "BT-29": "PartyIdentification/ID[@schemeID!=SEPA]", "BT-30": "PartyLegalEntity/CompanyID", "BT-31": "PartyTaxScheme[TaxScheme/ID=VAT]/CompanyID", "BT-32": "PartyTaxScheme[TaxScheme/ID!=VAT]/CompanyID", "BT-33": "PartyLegalEntity/CompanyLegalForm", "BT-34": "EndpointID" },
      groups: [{ id: "BG-5", path: "PostalAddress", fields: ublAddress(...SELLER_ADDRESS) }, { id: "BG-6", path: "Contact", fields: { "BT-41": "Name", "BT-42": "Telephone", "BT-43": "ElectronicMail" } }] },
    { id: "BG-7", path: "AccountingCustomerParty/Party", fields: { "BT-44": "PartyLegalEntity/RegistrationName", "BT-45": "PartyName/Name", "BT-46": "PartyIdentification/ID", "BT-47": "PartyLegalEntity/CompanyID", "BT-48": "PartyTaxScheme[TaxScheme/ID=VAT]/CompanyID", "BT-49": "EndpointID" },
      groups: [{ id: "BG-8", path: "PostalAddress", fields: ublAddress(...BUYER_ADDRESS) }, { id: "BG-9", path: "Contact", fields: { "BT-56": "Name", "BT-57": "Telephone", "BT-58": "ElectronicMail" } }] },
    { id: "BG-10", path: "PayeeParty", fields: { "BT-59": "PartyName/Name", "BT-60": "PartyIdentification/ID[@schemeID!=SEPA]", "BT-61": "PartyLegalEntity/CompanyID" } },
    { id: "BG-11", path: "TaxRepresentativeParty", fields: { "BT-62": "PartyName/Name", "BT-63": "PartyTaxScheme[TaxScheme/ID=VAT]/CompanyID" }, groups: [{ id: "BG-12", path: "PostalAddress", fields: ublAddress(...REPRESENTATIVE_ADDRESS) }] },
    { id: "BG-13", path: ".", fields: { "BT-70": "Delivery/DeliveryParty/PartyName/Name", "BT-71": "Delivery/DeliveryLocation/ID", "BT-72": "Delivery/ActualDeliveryDate" }, groups: [
      { id: "BG-14", path: "InvoicePeriod", fields: { "BT-73": "StartDate", "BT-74": "EndDate" } }, { id: "BG-15", path: "Delivery/DeliveryLocation/Address", fields: ublAddress(...DELIVERY_ADDRESS) }] },
    { id: "BG-16", path: ".", fields: { "BT-81": "PaymentMeans/PaymentMeansCode", "BT-82": "PaymentMeans/PaymentMeansCode/@name", "BT-83": "PaymentMeans/PaymentID" }, groups: [
      { id: "BG-17", path: "PaymentMeans/PayeeFinancialAccount", fields: { "BT-84": "ID", "BT-85": "Name", "BT-86": "FinancialInstitutionBranch/ID" } },
      { id: "BG-18", path: "PaymentMeans/CardAccount", fields: { "BT-87": "PrimaryAccountNumberID", "BT-88": "HolderName" } },
      { id: "BG-19", path: ".", fields: { "BT-89": "PaymentMeans/PaymentMandate/ID", "BT-90": "AccountingSupplierParty/Party/PartyIdentification/ID[@schemeID=SEPA] || PayeeParty/PartyIdentification/ID[@schemeID=SEPA]", "BT-91": "PaymentMeans/PaymentMandate/PayerFinancialAccount/ID" } }] },
    ublAllowance("BG-20", false, ALLOWANCE), ublAllowance("BG-21", true, CHARGE),
    { id: "BG-22", path: ".", fields: { "BT-106": "LegalMonetaryTotal/LineExtensionAmount", "BT-107": "LegalMonetaryTotal/AllowanceTotalAmount", "BT-108": "LegalMonetaryTotal/ChargeTotalAmount", "BT-109": "LegalMonetaryTotal/TaxExclusiveAmount", "BT-110": "TaxTotal/TaxAmount[@currencyID=$currency]", "BT-111": "TaxTotal/TaxAmount[@currencyID=$taxCurrency]", "BT-112": "LegalMonetaryTotal/TaxInclusiveAmount", "BT-113": "LegalMonetaryTotal/PrepaidAmount", "BT-114": "LegalMonetaryTotal/PayableRoundingAmount", "BT-115": "LegalMonetaryTotal/PayableAmount" } },
    { id: "BG-23", path: "TaxTotal/TaxSubtotal", fields: { "BT-116": "TaxableAmount", "BT-117": "TaxAmount", "BT-118": "TaxCategory/ID", "BT-119": "TaxCategory/Percent", "BT-120": "TaxCategory/TaxExemptionReason", "BT-121": "TaxCategory/TaxExemptionReasonCode" } },
    { id: "BG-24", path: "AdditionalDocumentReference[DocumentTypeCode!=130,50]", fields: { "BT-122": "ID", "BT-123": "DocumentDescription", "BT-124": "Attachment/ExternalReference/URI", "BT-125": "Attachment/EmbeddedDocumentBinaryObject" } },
    { id: "BG-DEX-09", path: "PrepaidPayment", fields: { "BT-DEX-001": "ID", "BT-DEX-002": "PaidAmount", "BT-DEX-003": "InstructionID" } },
    { id: "BG-25", path: "InvoiceLine || CreditNoteLine", recursive: { id: "BG-DEX-01", path: "SubInvoiceLine || SubCreditNoteLine" },
      fields: { "BT-126": "ID", "BT-127": "Note", "BT-128": "DocumentReference[DocumentTypeCode=130,]/ID", "BT-129": quantity, "BT-130": "InvoicedQuantity/@unitCode || CreditedQuantity/@unitCode", "BT-131": "LineExtensionAmount", "BT-132": "OrderLineReference/LineID", "BT-133": "AccountingCost" },
      groups: [
        { id: "BG-26", path: "InvoicePeriod", fields: { "BT-134": "StartDate", "BT-135": "EndDate" } },
        ublLineAllowance("BG-27", false, LINE_ALLOWANCE), ublLineAllowance("BG-28", true, LINE_CHARGE),
        { id: "BG-29", path: "Price", fields: { "BT-146": "PriceAmount", "BT-147": "AllowanceCharge/Amount", "BT-148": "AllowanceCharge/BaseAmount", "BT-149": "BaseQuantity", "BT-150": "BaseQuantity/@unitCode" } },
        { id: "BG-30", path: "Item/ClassifiedTaxCategory", fields: { "BT-151": "ID", "BT-152": "Percent" } },
        { id: "BG-31", path: "Item", fields: { "BT-153": "Name", "BT-154": "Description", "BT-155": "SellersItemIdentification/ID", "BT-156": "BuyersItemIdentification/ID", "BT-157": "StandardItemIdentification/ID", "BT-158": "CommodityClassification/ItemClassificationCode", "BT-159": "OriginCountry/IdentificationCode" },
          groups: [{ id: "BG-32", path: "AdditionalItemProperty", fields: { "BT-160": "Name", "BT-161": "Value" } }] },
      ] },
  ],
};

const T = "SupplyChainTradeTransaction", AGREEMENT = `${T}/ApplicableHeaderTradeAgreement`, DELIVERY = `${T}/ApplicableHeaderTradeDelivery`, SETTLEMENT = `${T}/ApplicableHeaderTradeSettlement`, SUM = `${SETTLEMENT}/SpecifiedTradeSettlementHeaderMonetarySummation`, MEANS = `${SETTLEMENT}/SpecifiedTradeSettlementPaymentMeans`;
const ciiLineAllowance = (id: string, path: string, charge: boolean, ids: string[]): GroupSpec => ({ id, path: `${path}[ChargeIndicator/Indicator=${charge ? "true,1" : "false,0"}]`, fields: { [ids[0]]: "ActualAmount", [ids[1]]: "BasisAmount", [ids[2]]: "CalculationPercent", [ids[3]]: "Reason", [ids[4]]: "ReasonCode" } });
const ciiAllowance = (id: string, charge: boolean, ids: string[]): GroupSpec => {
  const base = ciiLineAllowance(id, `${SETTLEMENT}/SpecifiedTradeAllowanceCharge`, charge, [ids[0], ids[1], ids[2], ids[5], ids[6]]);
  return { ...base, fields: { ...base.fields, [ids[3]]: "CategoryTradeTax/CategoryCode", [ids[4]]: "CategoryTradeTax/RateApplicablePercent" } };
};
const contact = (name: string, phone: string, mail: string) => ({ [name]: "PersonName || DepartmentName", [phone]: "TelephoneUniversalCommunication/CompleteNumber", [mail]: "EmailURIUniversalCommunication/URIID" });
export const CII: GroupSpec = {
  id: "INVOICE", path: ".",
  fields: {
    "BT-1": "ExchangedDocument/ID", "BT-2": "ExchangedDocument/IssueDateTime/DateTimeString", "BT-3": "ExchangedDocument/TypeCode", "BT-5": `${SETTLEMENT}/InvoiceCurrencyCode`, "BT-6": `${SETTLEMENT}/TaxCurrencyCode`, "BT-7": `${SETTLEMENT}/ApplicableTradeTax/TaxPointDate/DateString`, "BT-8": `${SETTLEMENT}/ApplicableTradeTax/DueDateTypeCode`,
    "BT-9": `${SETTLEMENT}/SpecifiedTradePaymentTerms/DueDateDateTime/DateTimeString`, "BT-10": `${AGREEMENT}/BuyerReference`, "BT-11": `${AGREEMENT}/SpecifiedProcuringProject/ID`, "BT-12": `${AGREEMENT}/ContractReferencedDocument/IssuerAssignedID`, "BT-13": `${AGREEMENT}/BuyerOrderReferencedDocument/IssuerAssignedID`, "BT-14": `${AGREEMENT}/SellerOrderReferencedDocument/IssuerAssignedID`,
    "BT-15": `${DELIVERY}/ReceivingAdviceReferencedDocument/IssuerAssignedID`, "BT-16": `${DELIVERY}/DespatchAdviceReferencedDocument/IssuerAssignedID`, "BT-17": `${AGREEMENT}/AdditionalReferencedDocument[TypeCode=50]/IssuerAssignedID`, "BT-18": `${AGREEMENT}/AdditionalReferencedDocument[TypeCode=130]/IssuerAssignedID`, "BT-19": `${SETTLEMENT}/ReceivableSpecifiedTradeAccountingAccount/ID`, "BT-20": `${SETTLEMENT}/SpecifiedTradePaymentTerms/Description`,
  },
  groups: [
    { id: "BG-1", path: "ExchangedDocument/IncludedNote", fields: { "BT-21": "SubjectCode", "BT-22": "Content" } },
    { id: "BG-2", path: "ExchangedDocumentContext", fields: { "BT-23": "BusinessProcessSpecifiedDocumentContextParameter/ID", "BT-24": "GuidelineSpecifiedDocumentContextParameter/ID" } },
    { id: "BG-3", path: `${SETTLEMENT}/InvoiceReferencedDocument`, fields: { "BT-25": "IssuerAssignedID", "BT-26": "FormattedIssueDateTime/DateTimeString" } },
    { id: "BG-4", path: `${AGREEMENT}/SellerTradeParty`, fields: { "BT-27": "Name", "BT-28": "SpecifiedLegalOrganization/TradingBusinessName", "BT-29": "GlobalID && ID", "BT-30": "SpecifiedLegalOrganization/ID", "BT-31": "SpecifiedTaxRegistration/ID[@schemeID=VA]", "BT-32": "SpecifiedTaxRegistration/ID[@schemeID=FC]", "BT-33": "Description", "BT-34": "URIUniversalCommunication/URIID" },
      groups: [{ id: "BG-5", path: "PostalTradeAddress", fields: ciiAddress(...SELLER_ADDRESS) }, { id: "BG-6", path: "DefinedTradeContact", fields: contact("BT-41", "BT-42", "BT-43") }] },
    { id: "BG-7", path: `${AGREEMENT}/BuyerTradeParty`, fields: { "BT-44": "Name", "BT-45": "SpecifiedLegalOrganization/TradingBusinessName", "BT-46": "GlobalID && ID", "BT-47": "SpecifiedLegalOrganization/ID", "BT-48": "SpecifiedTaxRegistration/ID[@schemeID=VA]", "BT-49": "URIUniversalCommunication/URIID" },
      groups: [{ id: "BG-8", path: "PostalTradeAddress", fields: ciiAddress(...BUYER_ADDRESS) }, { id: "BG-9", path: "DefinedTradeContact", fields: contact("BT-56", "BT-57", "BT-58") }] },
    { id: "BG-10", path: `${SETTLEMENT}/PayeeTradeParty`, fields: { "BT-59": "Name", "BT-60": "GlobalID && ID", "BT-61": "SpecifiedLegalOrganization/ID" } },
    { id: "BG-11", path: `${AGREEMENT}/SellerTaxRepresentativeTradeParty`, fields: { "BT-62": "Name", "BT-63": "SpecifiedTaxRegistration/ID[@schemeID=VA]" }, groups: [{ id: "BG-12", path: "PostalTradeAddress", fields: ciiAddress(...REPRESENTATIVE_ADDRESS) }] },
    { id: "BG-13", path: ".", fields: { "BT-70": `${DELIVERY}/ShipToTradeParty/Name`, "BT-71": `${DELIVERY}/ShipToTradeParty/GlobalID && ${DELIVERY}/ShipToTradeParty/ID`, "BT-72": `${DELIVERY}/ActualDeliverySupplyChainEvent/OccurrenceDateTime/DateTimeString` }, groups: [
      { id: "BG-14", path: `${SETTLEMENT}/BillingSpecifiedPeriod`, fields: { "BT-73": "StartDateTime/DateTimeString", "BT-74": "EndDateTime/DateTimeString" } }, { id: "BG-15", path: `${DELIVERY}/ShipToTradeParty/PostalTradeAddress`, fields: ciiAddress(...DELIVERY_ADDRESS) }] },
    { id: "BG-16", path: ".", fields: { "BT-81": `${MEANS}/TypeCode`, "BT-82": `${MEANS}/Information`, "BT-83": `${SETTLEMENT}/PaymentReference` }, groups: [
      { id: "BG-17", path: MEANS, fields: { "BT-84": "PayeePartyCreditorFinancialAccount/IBANID || PayeePartyCreditorFinancialAccount/ProprietaryID", "BT-85": "PayeePartyCreditorFinancialAccount/AccountName", "BT-86": "PayeeSpecifiedCreditorFinancialInstitution/BICID" } },
      { id: "BG-18", path: `${MEANS}/ApplicableTradeSettlementFinancialCard`, fields: { "BT-87": "ID", "BT-88": "CardholderName" } },
      { id: "BG-19", path: SETTLEMENT, fields: { "BT-89": "SpecifiedTradePaymentTerms/DirectDebitMandateID", "BT-90": "CreditorReferenceID", "BT-91": "SpecifiedTradeSettlementPaymentMeans/PayerPartyDebtorFinancialAccount/IBANID" } }] },
    ciiAllowance("BG-20", false, ALLOWANCE), ciiAllowance("BG-21", true, CHARGE),
    { id: "BG-22", path: ".", fields: { "BT-106": `${SUM}/LineTotalAmount`, "BT-107": `${SUM}/AllowanceTotalAmount`, "BT-108": `${SUM}/ChargeTotalAmount`, "BT-109": `${SUM}/TaxBasisTotalAmount`, "BT-110": `${SUM}/TaxTotalAmount[@currencyID=$currency,]`, "BT-111": `${SUM}/TaxTotalAmount[@currencyID=$taxCurrency]`, "BT-112": `${SUM}/GrandTotalAmount`, "BT-113": `${SUM}/TotalPrepaidAmount`, "BT-114": `${SUM}/RoundingAmount`, "BT-115": `${SUM}/DuePayableAmount` } },
    { id: "BG-23", path: `${SETTLEMENT}/ApplicableTradeTax`, fields: { "BT-116": "BasisAmount", "BT-117": "CalculatedAmount", "BT-118": "CategoryCode", "BT-119": "RateApplicablePercent", "BT-120": "ExemptionReason", "BT-121": "ExemptionReasonCode" } },
    { id: "BG-24", path: `${AGREEMENT}/AdditionalReferencedDocument[TypeCode!=130,50]`, fields: { "BT-122": "IssuerAssignedID", "BT-123": "Name", "BT-124": "URIID", "BT-125": "AttachmentBinaryObject" } },
    { id: "BG-25", path: `${T}/IncludedSupplyChainTradeLineItem`, fields: { "BT-126": "AssociatedDocumentLineDocument/LineID", "BT-127": "AssociatedDocumentLineDocument/IncludedNote/Content", "BT-128": "SpecifiedLineTradeSettlement/AdditionalReferencedDocument[TypeCode=130,]/IssuerAssignedID", "BT-129": "SpecifiedLineTradeDelivery/BilledQuantity", "BT-130": "SpecifiedLineTradeDelivery/BilledQuantity/@unitCode", "BT-131": "SpecifiedLineTradeSettlement/SpecifiedTradeSettlementLineMonetarySummation/LineTotalAmount", "BT-132": "SpecifiedLineTradeAgreement/BuyerOrderReferencedDocument/LineID", "BT-133": "SpecifiedLineTradeSettlement/ReceivableSpecifiedTradeAccountingAccount/ID" },
      groups: [
        { id: "BG-26", path: "SpecifiedLineTradeSettlement/BillingSpecifiedPeriod", fields: { "BT-134": "StartDateTime/DateTimeString", "BT-135": "EndDateTime/DateTimeString" } },
        ciiLineAllowance("BG-27", "SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge", false, LINE_ALLOWANCE), ciiLineAllowance("BG-28", "SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge", true, LINE_CHARGE),
        { id: "BG-29", path: "SpecifiedLineTradeAgreement", fields: { "BT-146": "NetPriceProductTradePrice/ChargeAmount", "BT-147": "GrossPriceProductTradePrice/AppliedTradeAllowanceCharge/ActualAmount", "BT-148": "GrossPriceProductTradePrice/ChargeAmount", "BT-149": "NetPriceProductTradePrice/BasisQuantity || GrossPriceProductTradePrice/BasisQuantity", "BT-150": "NetPriceProductTradePrice/BasisQuantity/@unitCode || GrossPriceProductTradePrice/BasisQuantity/@unitCode" } },
        { id: "BG-30", path: "SpecifiedLineTradeSettlement/ApplicableTradeTax", fields: { "BT-151": "CategoryCode", "BT-152": "RateApplicablePercent" } },
        { id: "BG-31", path: "SpecifiedTradeProduct", fields: { "BT-153": "Name", "BT-154": "Description", "BT-155": "SellerAssignedID", "BT-156": "BuyerAssignedID", "BT-157": "GlobalID", "BT-158": "DesignatedProductClassification/ClassCode", "BT-159": "OriginTradeCountry/ID" },
          groups: [{ id: "BG-32", path: "ApplicableProductCharacteristic", fields: { "BT-160": "Description", "BT-161": "Value" } }] },
      ] },
  ],
};
