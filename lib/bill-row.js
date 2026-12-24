// lib/bill-row.js — the ONE builder of the bill row saved on a meter (item 37a70523, defect H5).
//
// Before this file, nine save paths each built the row by hand (the PDF save paths, the Saved Bills
// assign paths in app/core.js, the Edit Billing Period form). They disagreed: the two app/core.js
// paths wrote 22 keys and no component lines, so the same bill gave a different kW rate than the
// same bill saved from the PDF panel. Now every path calls billRowFromExtracted (a bill read from a
// PDF) or billRowFromFields (a row already keyed by BILL_SCHEMA names, the manual form). A path keeps
// only what is its own: where the row is stored, duplicate handling, the screen.
//
// No rate, baseline or savings rule lives here. The cost and usage mapping is
// _extractedToBillRowCosts (app/bill-analysis.js); every dollar and rate reader is in
// computations/rates.js. This file only maps extracted field names to stored field names.
//
// Needs, at call time (all loaded before any save runs): billValueOrBlank (lib/formatting.js),
// gasBillSaveTherms and resolveGasUsageTherms (computations/savings.js), extractedDateToISO
// (computations/bill-repair.js), readCorrectionMarkers (computations/bill-flags.js),
// billChargePartsOf, kgsGasSavedEntries and _extractedToBillRowCosts (app/bill-analysis.js).

// A dollar amount the reader gave as text with a thousands comma ("1,234.56") is stored as a number (RC2, backlog
// 2ec9cb32): a reader that used parseFloat on the text got 4. Every other value is stored exactly as read (a rate
// keeps its printed digits). The number comes from the ONE parser, parseBillNumber (lib/formatting.js).
function billMoneyValue() {
  const v = billValueOrBlank.apply(null, arguments);
  if (typeof v !== 'string' || v.indexOf(',') === -1) return v;
  const amount = parseBillNumber(v);
  return amount === null ? v : amount; // a text that is no number stays as read, never dropped
}
// The storage key of a stored PDF in the one form every reader loads: "en_pdf_shared_<id>" for a shared blob id,
// any key that already starts with "en_pdf_" unchanged, null for none (RC7). The save paths of app/bill-analysis.js
// hand over the id with or without the prefix; a key without it points at no stored file.
function billPdfStorageKey(key) {
  if (key === null || key === undefined || key === '') return null;
  const text = String(key);
  return text.indexOf('en_pdf_') === 0 ? text : 'en_pdf_shared_' + text;
}

const BILL_SUMMARY_PAGE_TEXT = 'This is a summary page, not a bill. It is not saved.';
// billRowFromExtracted(extracted, meter, opts) -> the row object. Pure: it stores nothing.
//   extracted: the bill as the extractor read it (PascalCase keys), or a Saved Bills record.
//   meter:     the target meter. Not read today: the row holds only what the bill says, and the
//              commodity of the row is the bill's own label. Kept in the signature so a caller
//              never has to change when a meter-dependent rule is added.
//   opts.id:         row id (default 'r' + time + random).
//   opts.start/end:  period dates that replace the bill's own (the manual "create new period" mode).
//   opts.pdf:        { pdfBillId, hasPDF, pdfKey } to link a stored PDF. Omit it and the row has NO
//                    PDF link keys, so a merge into an existing row never clears its PDF link.
function billRowFromExtracted(extracted, meter, opts) {
  if (extracted._notABill) throw new Error(BILL_SUMMARY_PAGE_TEXT); // every save path builds its row here, so a statement summary is never saved
  opts = opts || {};
  const bill = extracted;
  // F1 (21b4e21f): shared cost/usage mapper — see _extractedToBillRowCosts.
  const { kwh, totalCost } = _extractedToBillRowCosts(bill);
  const billRow = {
    id: opts.id || 'r' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
    start: opts.start != null ? opts.start : extractedDateToISO(bill.BillingPeriodStart || bill.DeliveryDate),
    end: opts.end != null ? opts.end : extractedDateToISO(bill.BillingPeriodEnd || bill.DeliveryDate),
    // Metadata (Update 84)
    utilityCompany: bill.UtilityCompany || '',
    customerName: bill.CustomerName || '',
    serviceAddress: bill.ServiceAddress || '',
    accountNumber: bill.AccountNumber || '',
    meterNumber: bill.MeterNumber || '',
    numberOfDays: billValueOrBlank(bill.NumberOfDays),
    meterReadStart: bill.MeterReadStart || '',
    meterReadEnd: bill.MeterReadEnd || '',
    startRead: bill.StartRead || '',
    ...readCorrectionMarkers(bill),
    endRead: bill.EndRead || '',
    readDifference: billValueOrBlank(bill.ReadDifference),
    meterMultiplier: billValueOrBlank(bill.MeterMultiplier),
    billDate: bill.BillDate || '',
    commodity: bill.Commodity || '',
    kwh,
    demandKW: billValueOrBlank(bill.ActualKW),
    actualRKVA: billValueOrBlank(bill.ActualRKVA),
    billedKW: billValueOrBlank(bill.BilledKW),
    facKW: billValueOrBlank(bill.FacilitiesKW),
    tdcKW: billValueOrBlank(bill.TDCkW),
    totalCost,
    rateSchedule: bill.RateSchedule || '',
    onPeakKwh: billValueOrBlank(bill.OnPeakKWh, bill.EnergyOnPeakKWh),
    offPeakKwh: billValueOrBlank(bill.OffPeakKWh, bill.EnergyOffPeakKWh),
    onPeakCost: billMoneyValue(bill.EnergyOnPeakCharge),
    offPeakCost: billMoneyValue(bill.EnergyOffPeakCharge),
    customerCharge: billMoneyValue(bill.CustomerCharge),
    demandCharge: billMoneyValue(bill.BilledKWCharge),
    facilitiesCharge: billMoneyValue(bill.FacilitiesCharge),
    ecaCharge: billMoneyValue(bill.ECACharge),
    eerCharge: billMoneyValue(bill.EERCharge),
    ptsCharge: billMoneyValue(bill.PTSCharge),
    tdcCharge: billMoneyValue(bill.TDCCharge),
    rkvaCharge: billMoneyValue(bill.RkVACharge),
    taxExemptDelivery: billMoneyValue(bill.TaxExemptDelivery),
    billOffset: billMoneyValue(bill.BillOffset),
    miscellaneousCharge: billMoneyValue(bill.MiscellaneousCharge),
    renewableCharge: billMoneyValue(bill.RenewableCharge),
    franchiseFee: billMoneyValue(bill.FranchiseFee),
    // KGS prints two Franchise Fee lines; stored individually so the saved bill re-renders both.
    franchiseFee1: billMoneyValue(bill.FranchiseFee1),
    franchiseFee2: billMoneyValue(bill.FranchiseFee2),
    solarCredit: billMoneyValue(bill.SolarCredit),
    generationKwh: billValueOrBlank(bill.GenerationKwh),
    facilitiesRate: billValueOrBlank(bill.FacilitiesRate),
    demandRate: billValueOrBlank(bill.DemandRate),
    tdcRate: billValueOrBlank(bill.TDCRate),
    onPeakRate: billValueOrBlank(bill.OnPeakRate),
    offPeakRate: billValueOrBlank(bill.OffPeakRate),
    ecaRate: billValueOrBlank(bill.ECARate),
    eerRate: billValueOrBlank(bill.EERRate),
    ptsRate: billValueOrBlank(bill.PTSRate),
    rkvaRate: billValueOrBlank(bill.RkVARate),
    // Non-electric commodity fields: blank when the extractor does not emit them, so the Edit modal's
    // per-commodity layout renders cleanly.
    naturalGasCCF: billValueOrBlank(bill.NaturalGasCCF),
    thermFactor: billValueOrBlank(bill.ThermFactor),
    naturalGasTherms: billValueOrBlank(bill.NaturalGasTherms),
    naturalGasMMbtu: billValueOrBlank(bill.NaturalGasMMbtu, bill.naturalGasMMbtu),
    // WRE per-site charge components and printed rates
    _wreTriggerCharge: billValueOrBlank(bill._wreTriggerCharge),
    _wreIndexCharge: billValueOrBlank(bill._wreIndexCharge),
    _wreSWECharge: billValueOrBlank(bill._wreSWECharge),
    _wreTriggerMMbtu: billValueOrBlank(bill._wreTriggerMMbtu),
    _wreIndexMMbtu: billValueOrBlank(bill._wreIndexMMbtu),
    _wreSWEMMbtu: billValueOrBlank(bill._wreSWEMMbtu),
    _wreTriggerFuelMMbtu: billValueOrBlank(bill._wreTriggerFuelMMbtu),
    _wreIndexFuelMMbtu: billValueOrBlank(bill._wreIndexFuelMMbtu),
    _wreTriggerRate: billValueOrBlank(bill._wreTriggerRate),
    _wreIndexRate: billValueOrBlank(bill._wreIndexRate),
    // Extractor review markers: a bill flagged for manual review keeps the flag on the saved row.
    _manualReview: bill._manualReview || undefined,
    _manualReviewLabel: bill._manualReviewLabel || '',
    _mmbtuRateMismatch: bill._mmbtuRateMismatch || undefined,
    _mmbtuUnverified: bill._mmbtuUnverified || undefined,
    _mmbtuMissingWithCharge: bill._mmbtuMissingWithCharge || undefined,
    // Fix [therms-unit-2026-06-22]: canonicalize therms to Therms at save time (Therms > CCF > MMBtu).
    therms: gasBillSaveTherms(bill),
    gasCharge: billMoneyValue(bill.GasCharge),
    fuelAdjustment: billMoneyValue(bill.FuelAdjustment),
    waterUsage: billValueOrBlank(bill.WaterUsage),
    waterCharge: billMoneyValue(bill.WaterCharge),
    waterProtectionFee: billMoneyValue(bill.WaterProtectionFee),
    waterDebtPayment: billMoneyValue(bill.WaterDebtPayment),
    waterFranchiseFee: billMoneyValue(bill.WaterFranchiseFee),
    sewerUsage: billValueOrBlank(bill.SewerUsage),
    sewerCharge: billMoneyValue(bill.SewerCharge),
    sewerFranchiseFee: billMoneyValue(bill.SewerFranchiseFee),
    stormWaterCharge: billMoneyValue(bill.StormWaterCharge),
    invoiceNumber: bill.InvoiceNumber || '',
    saleNumber: bill.SaleNumber || '',
    deliveryDate: bill.DeliveryDate || '',
    fuelType: bill.FuelType || '',
    gallonsDelivered: billValueOrBlank(bill.GallonsDelivered),
    unitPrice: billValueOrBlank(bill.UnitPrice),
    subtotal: billMoneyValue(bill.Subtotal),
    tax: billMoneyValue(bill.Tax),
    Meter1_ReadStart: bill.Meter1_ReadStart || '',
    Meter1_ReadEnd: bill.Meter1_ReadEnd || '',
    Meter1_StartRead: bill.Meter1_StartRead || '',
    Meter1_EndRead: bill.Meter1_EndRead || '',
    Meter1_ReadDiff: billValueOrBlank(bill.Meter1_ReadDiff),
    Meter1_Multiplier: billValueOrBlank(bill.Meter1_Multiplier),
    Meter1_kWh: billValueOrBlank(bill.Meter1_kWh),
    Meter1_KW: billValueOrBlank(bill.Meter1_KW),
    Meter1_RKVA: billValueOrBlank(bill.Meter1_RKVA),
    Meter2_ReadStart: bill.Meter2_ReadStart || '',
    Meter2_ReadEnd: bill.Meter2_ReadEnd || '',
    Meter2_StartRead: bill.Meter2_StartRead || '',
    Meter2_EndRead: bill.Meter2_EndRead || '',
    Meter2_ReadDiff: billValueOrBlank(bill.Meter2_ReadDiff),
    Meter2_Multiplier: billValueOrBlank(bill.Meter2_Multiplier),
    Meter2_kWh: billValueOrBlank(bill.Meter2_kWh),
    Meter2_KW: billValueOrBlank(bill.Meter2_KW),
    Meter2_RKVA: billValueOrBlank(bill.Meter2_RKVA),
    // KGS / Constellation gas detail lines and statement facts
    ...kgsGasSavedEntries(bill, extractedDateToISO),
  };
  // The link to the stored PDF: only when the caller has one (see opts.pdf above).
  if (opts.pdf) {
    billRow.pdfBillId = opts.pdf.pdfBillId || null;
    billRow.hasPDF = !!opts.pdf.hasPDF;
    billRow.pdfKey = billPdfStorageKey(opts.pdf.pdfKey);
    billRow.pdfPageStart = bill._pageStart || bill.pdfPageStart || null;
    billRow.pdfPageEnd = bill._pageEnd || bill.pdfPageEnd || null;
  }
  const cp = billChargePartsOf(bill._rates);
  if (cp) billRow._chargeParts = cp;
  return billRow;
}

// billRowFromFields(fields) -> the row for fields that already carry stored (BILL_SCHEMA) names:
// the Edit Billing Period form (saveBillRow in app/csv-import.js). The field list is BILL_SCHEMA; the
// form writes only those keys. This function adds the one rule a typed row needs: the canonical
// `therms` (resolveGasUsageTherms: Therms, then CCF, then MMBtu). It returns a new object and writes
// no key the form did not give, so an edit never blanks a field that is not on the form.
function billRowFromFields(fields) {
  const row = Object.assign({}, fields);
  const therms = resolveGasUsageTherms({
    naturalGasTherms: row.naturalGasTherms,
    naturalGasCCF: row.naturalGasCCF,
    naturalGasMMbtu: row.naturalGasMMbtu,
    thermFactor: row.thermFactor,
  });
  if (therms) row.therms = String(therms);
  return row;
}
