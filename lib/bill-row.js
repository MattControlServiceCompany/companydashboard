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
// It also holds the ONE rule for a bill that is read again while its billing period is already stored
// (mergeBillRow), and the ONE list of the values a read bill gives a stored row (BILL_READ_FIELDS).
//
// Needs, at call time (all loaded before any save runs): parseBillNumber and billValueOrBlank
// (lib/formatting.js), gasBillSaveTherms, resolveGasUsageThermsOrNull and resolveGasUsageTherms
// (computations/savings.js), extractedDateToISO (computations/bill-repair.js), readCorrectionMarkers,
// billFieldUserOwned and releaseBillHandValue (computations/bill-flags.js), billChargePartsOf,
// kgsGasSavedEntries and _extractedToBillRowCosts (app/bill-analysis.js).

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

// Every value a read bill gives a stored row, once: [name of the reader, name on the stored row, label on the compare
// screens, 'detail']. The compare of a read bill with a stored bill, the per-field choice and the hand marks all read
// this list, in this order. 'detail': printed rates, meter lines, statement facts and second units. Older readers did not
// store them, so a stored blank there is no difference on the compare screens (Merge and Overwrite still fill it).
// tools/test-bill-reread.js proves that no value of billRowFromExtracted is missing here.
const BILL_READ_FIELDS = [
  ['AccountNumber', 'accountNumber', 'Account Number'],
  ['MeterNumber', 'meterNumber', 'Meter Number'],
  ['UtilityCompany', 'utilityCompany', 'Utility Company', 'detail'],
  ['CustomerName', 'customerName', 'Customer Name'],
  ['ServiceAddress', 'serviceAddress', 'Service Address'],
  ['Commodity', 'commodity', 'Commodity', 'detail'],
  ['RateSchedule', 'rateSchedule', 'Rate Schedule'],
  ['BillingPeriodStart', 'start', 'Billing Period Start'],
  ['BillingPeriodEnd', 'end', 'Billing Period End'],
  ['NumberOfDays', 'numberOfDays', 'Number of Days'],
  ['BillDate', 'billDate', 'Bill Date', 'detail'],
  ['MeterReadStart', 'meterReadStart', 'Meter Read Start'],
  ['MeterReadEnd', 'meterReadEnd', 'Meter Read End'],
  ['StartRead', 'startRead', 'Start Read'],
  ['EndRead', 'endRead', 'End Read'],
  ['ReadDifference', 'readDifference', 'Read Difference'],
  ['MeterMultiplier', 'meterMultiplier', 'Meter Multiplier'],
  ['kWhConsumed', 'kwh', 'kWh Consumed'],
  ['OnPeakKWh', 'onPeakKwh', 'On-Peak kWh'],
  ['OffPeakKWh', 'offPeakKwh', 'Off-Peak kWh'],
  ['GenerationKwh', 'generationKwh', 'Generation kWh', 'detail'],
  ['NaturalGasTherms', 'naturalGasTherms', 'Therms'],
  ['NaturalGasCCF', 'naturalGasCCF', 'Natural Gas (CCF)', 'detail'],
  ['NaturalGasMMbtu', 'naturalGasMMbtu', 'Natural Gas (MMBtu)', 'detail'],
  ['McfBilled', 'mcfBilled', 'Usage (Mcf)', 'detail'],
  ['ThermFactor', 'thermFactor', 'Therm Factor', 'detail'],
  ['ActualKW', 'demandKW', 'Actual kW'],
  ['ActualRKVA', 'actualRKVA', 'Actual RKVA', 'detail'],
  ['BilledKW', 'billedKW', 'Billed kW'],
  ['FacilitiesKW', 'facKW', 'Facilities kW'],
  ['TDCkW', 'tdcKW', 'TDC kW'],
  ['CustomerCharge', 'customerCharge', 'Customer Charge'],
  ['FacilitiesCharge', 'facilitiesCharge', 'Facilities Charge'],
  ['BilledKWCharge', 'demandCharge', 'Billed kW Charge'],
  ['TDCCharge', 'tdcCharge', 'TDC Charge'],
  ['RkVACharge', 'rkvaCharge', 'RkVA Charge'],
  ['EnergyOnPeakCharge', 'onPeakCost', 'On-Peak Charge'],
  ['EnergyOffPeakCharge', 'offPeakCost', 'Off-Peak Charge'],
  ['ECACharge', 'ecaCharge', 'ECA Charge'],
  ['EERCharge', 'eerCharge', 'EER Charge'],
  ['PTSCharge', 'ptsCharge', 'PTS Charge'],
  ['RenewableCharge', 'renewableCharge', 'Renewable Charge'],
  ['SolarCredit', 'solarCredit', 'Solar Credit'],
  ['MiscellaneousCharge', 'miscellaneousCharge', 'Miscellaneous Charge'],
  ['GasCharge', 'gasCharge', 'Gas Charge'],
  ['FuelAdjustment', 'fuelAdjustment', 'Fuel Adjustment'],
  ['_wreTriggerMMbtu', '_wreTriggerMMbtu', 'Trigger MMBtu', 'detail'],
  ['_wreTriggerFuelMMbtu', '_wreTriggerFuelMMbtu', 'Trigger Fuel MMBtu', 'detail'],
  ['_wreTriggerCharge', '_wreTriggerCharge', 'Trigger Charge', 'detail'],
  ['_wreIndexMMbtu', '_wreIndexMMbtu', 'Index MMBtu', 'detail'],
  ['_wreIndexFuelMMbtu', '_wreIndexFuelMMbtu', 'Index Fuel MMBtu', 'detail'],
  ['_wreIndexCharge', '_wreIndexCharge', 'Index Charge', 'detail'],
  ['_wreSWEMMbtu', '_wreSWEMMbtu', 'Special Weather Event MMBtu', 'detail'],
  ['_wreSWECharge', '_wreSWECharge', 'Special Weather Event Charge', 'detail'],
  ['DeliveryCharge', 'deliveryCharge', 'Delivery Charge'],
  ['GasSystemReliability', 'gasSystemReliability', 'Gas System Reliability Surcharge'],
  ['WeatherNormalization', 'weatherNormalization', 'Weather Normalization'],
  ['WinterEventCost', 'winterEventCost', 'Winter Event Securitized Cost'],
  ['DelayedPaymentCharge', 'delayedPaymentCharge', 'Delayed Payment Charge'],
  ['WaterUsage', 'waterUsage', 'Water Usage'],
  ['WaterCharge', 'waterCharge', 'Water Charge'],
  ['WaterProtectionFee', 'waterProtectionFee', 'Water Protection Fee'],
  ['WaterDebtPayment', 'waterDebtPayment', 'Water Debt Payment'],
  ['WaterFranchiseFee', 'waterFranchiseFee', 'Water Franchise Fee'],
  ['SewerUsage', 'sewerUsage', 'Sewer Usage'],
  ['SewerCharge', 'sewerCharge', 'Sewer Charge'],
  ['SewerFranchiseFee', 'sewerFranchiseFee', 'Sewer Franchise Fee'],
  ['StormWaterCharge', 'stormWaterCharge', 'Stormwater Charge'],
  ['InvoiceNumber', 'invoiceNumber', 'Invoice Number'],
  ['SaleNumber', 'saleNumber', 'Sale Number'],
  ['DeliveryDate', 'deliveryDate', 'Delivery Date'],
  ['FuelType', 'fuelType', 'Fuel Type'],
  ['GallonsDelivered', 'gallonsDelivered', 'Gallons Delivered'],
  ['UnitPrice', 'unitPrice', '$/gal'],
  ['Subtotal', 'subtotal', 'Subtotal'],
  ['Tax', 'tax', 'Tax'],
  ['SalesTax', 'salesTax', 'Sales Tax'],
  ['FranchiseFee', 'franchiseFee', 'Franchise Fee'],
  ['FranchiseFee1', 'franchiseFee1', 'Franchise Fee (1)', 'detail'],
  ['FranchiseFee2', 'franchiseFee2', 'Franchise Fee (2)', 'detail'],
  ['TaxExemptDelivery', 'taxExemptDelivery', 'Tax Exempt Delivery'],
  ['BillOffset', 'billOffset', 'Bill Offset'],
  ['TotalCurrentCharges', 'totalCost', 'Total Current Charges'],
  ['StatementDate', 'statementDate', 'Statement Date', 'detail'],
  ['PreviouslyBilled', 'previouslyBilled', 'Previously Billed (last bill total)', 'detail'],
  ['PreviousBalance', 'previousBalance', 'Previous Balance', 'detail'],
  ['PaymentsReceived', 'paymentsReceived', 'Payments Received', 'detail'],
  ['FacilitiesRate', 'facilitiesRate', 'Facilities Rate', 'detail'],
  ['DemandRate', 'demandRate', 'Demand Rate', 'detail'],
  ['TDCRate', 'tdcRate', 'TDC Rate', 'detail'],
  ['RkVARate', 'rkvaRate', 'RkVA Rate', 'detail'],
  ['OnPeakRate', 'onPeakRate', 'On-Peak Rate', 'detail'],
  ['OffPeakRate', 'offPeakRate', 'Off-Peak Rate', 'detail'],
  ['ECARate', 'ecaRate', 'ECA Rate', 'detail'],
  ['EERRate', 'eerRate', 'EER Rate', 'detail'],
  ['PTSRate', 'ptsRate', 'PTS Rate', 'detail'],
  ['_wreTriggerRate', '_wreTriggerRate', 'Trigger Rate ($/MMBtu)', 'detail'],
  ['_wreIndexRate', '_wreIndexRate', 'Index Rate ($/MMBtu)', 'detail'],
]
  .concat(
    ...[1, 2].map((meter) =>
      [
        ['ReadStart', 'Read Start'],
        ['ReadEnd', 'Read End'],
        ['StartRead', 'Start Read'],
        ['EndRead', 'End Read'],
        ['ReadDiff', 'Read Difference'],
        ['Multiplier', 'Multiplier'],
        ['kWh', 'kWh Used'],
        ['KW', 'kW Used'],
        ['RKVA', 'RKVA Used'],
      ].map(([name, label]) => ['Meter' + meter + '_' + name, 'Meter' + meter + '_' + name, 'Meter ' + meter + ' ' + label, 'detail']),
    ),
  )
  .map(([read, field, label, detail]) => ({ read, field, label, detail: !!detail }));
const BILL_FIELD_OF_READ_NAME = Object.fromEntries(BILL_READ_FIELDS.map((entry) => [entry.read, entry.field]));
const BILL_LABEL_OF_READ_NAME = Object.fromEntries(BILL_READ_FIELDS.map((entry) => [entry.read, entry.label]));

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
    billRow.pdfKey = opts.pdf.hasPDF ? billPdfStorageKey(opts.pdf.pdfKey) : null; // a file that was not stored is no link
    billRow.pdfPageStart = bill._pageStart || bill.pdfPageStart || null;
    billRow.pdfPageEnd = bill._pageEnd || bill.pdfPageEnd || null;
  }
  const cp = billChargePartsOf(bill._rates);
  if (cp) billRow._chargeParts = cp;
  const typed = _billHandMarksOf(bill);
  if (typed) billRow._userCorrected = typed;
  return billRow;
}
// The values the user typed on the extraction screen (_userCorrected_<Field>, _userCorrected__chg_<Field>_<line>), as the
// stored row keeps every hand value: { field: { original, at } }. A total that follows from a typed charge line has no
// original (derivedFrom names the line). null when the user typed nothing.
function _billHandMarksOf(bill) {
  const marks = {};
  Object.keys(bill).forEach((key) => {
    const mark = /^_userCorrected_(.+)$/.exec(key);
    if (!mark || !bill[key]) return;
    const line = /^_chg_(.+)_\d+$/.exec(mark[1]);
    const readName = line ? line[1] : mark[1];
    const field = BILL_FIELD_OF_READ_NAME[readName];
    if (!field || (line && marks[field])) return;
    const record = bill[key];
    marks[field] = { at: new Date(record.ts || Date.now()).toISOString() };
    if (!line && record.original !== undefined) marks[field].original = record.original;
    if (record.derivedFrom) marks[field].derivedFrom = record.derivedFrom;
  });
  return Object.keys(marks).length ? marks : null;
}

// ── A bill that is read again while its billing period is stored ────────────────────────────────────────────────
// billHasValue(value): the ONE blank test of this rule. Nothing, blank text and false are no value; 0 is a value.
function billHasValue(value) {
  return value !== undefined && value !== null && value !== false && String(value).trim() !== '';
}
// sameBillValue(a, b): two bill values say the same: both blank, the same number ("1,234.50" and 1234.5), the same date
// ("01/31/2026" and "2026-01-31") or the same text without case, spaces, commas and dollar signs.
function sameBillValue(a, b) {
  if (!billHasValue(a) || !billHasValue(b)) return billHasValue(a) === billHasValue(b);
  if (typeof a === 'object' || typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b);
  const numberA = parseBillNumber(a);
  const numberB = parseBillNumber(b);
  if (numberA !== null && numberB !== null) return numberA === numberB;
  const plain = (value) => extractedDateToISO(String(value).trim()).replace(/[$,\s]/g, '').toLowerCase();
  return plain(a) === plain(b);
}
// Values that say the same quantity in more than one way. They change together or not at all: `therms` is read before
// the other gas fields, and a propane row holds its gallons also in `kwh`.
// leader: the one of them that the compare screens show.
const BILL_SAME_QUANTITY = [
  {
    fields: ['therms', 'naturalGasTherms', 'naturalGasCCF', 'naturalGasMMbtu', 'thermFactor'],
    leader: 'naturalGasTherms',
    use: (row) => resolveGasUsageThermsOrNull(row),
  },
  {
    fields: ['gallonsDelivered', 'kwh'],
    leader: 'gallonsDelivered',
    use: (row) => parseBillNumber(billHasValue(row.gallonsDelivered) ? row.gallonsDelivered : row.kwh),
  },
];
const BILL_READ_CHECK_FIELDS = ['startRead', 'endRead', 'readDifference', 'meterMultiplier', 'kwh'];
const BILL_REVIEW_MARKS = ['_manualReview', '_manualReviewLabel', '_mmbtuRateMismatch', '_mmbtuUnverified', '_mmbtuMissingWithCharge'];
const BILL_PDF_LINK = ['pdfBillId', 'hasPDF', 'pdfKey', 'pdfPageStart', 'pdfPageEnd'];
// The keys of a row that are no read value: mergeBillRow gives each of them its own rule.
function _billRowKeyIsNoValue(key) {
  return (
    key === 'id' ||
    key === '_chargeParts' ||
    key === '_printedReadCheck' ||
    key.indexOf('_userCorrected') === 0 ||
    key.indexOf('_auto_corrected_') === 0 ||
    BILL_REVIEW_MARKS.includes(key) ||
    BILL_PDF_LINK.includes(key)
  );
}

// mergeBillRow(stored, readRow, how) -> { keptByHand: [fields] }. The ONE rule that writes a newly read bill over the
// stored row of the same billing period; every save path calls it. readRow comes from billRowFromExtracted.
//   how 'overwrite'         every value of the new read replaces the stored one
//   how 'merge'             only blank stored values are filled
//   how { fields: [...] }   the user chose these stored fields on the compare screen: only they are replaced
// In every mode a blank new value never replaces a stored value (except a copy of a replaced quantity, see
// BILL_SAME_QUANTITY), and the stored row keeps its id. In the first two modes a value that the user corrected (or
// emptied) by hand on the stored row stays (Matt 2026-10-05, billFieldUserOwned) and is named in keptByHand, unless the
// user also typed the new value on the extraction screen. In the third mode the hand mark of a chosen field goes with
// the old value.
function mergeBillRow(stored, readRow, how) {
  const chosen = how && how.fields ? new Set(how.fields) : null;
  const overwrite = how === 'overwrite' || !!chosen;
  const keptByHand = [];
  const locked = new Set();
  const keepsHandValue = (field) => billFieldUserOwned(stored, field) && !billFieldUserOwned(readRow, field);

  BILL_SAME_QUANTITY.forEach((quantity) => {
    const storedUse = quantity.use(stored);
    const readUse = quantity.use(readRow);
    if (readUse === null || storedUse === readUse) return;
    if (chosen) {
      if (!chosen.has(quantity.leader)) return;
      quantity.fields.forEach((field) => chosen.add(field));
    } else {
      const byHand = quantity.fields.find((field) => billFieldUserOwned(stored, field));
      const typedNow = quantity.fields.some((field) => billFieldUserOwned(readRow, field));
      const keepsHand = !!byHand && !typedNow;
      if (keepsHand || (!overwrite && storedUse !== null)) {
        if (keepsHand && (overwrite || storedUse === null)) keptByHand.push(byHand);
        quantity.fields.forEach((field) => locked.add(field));
        return;
      }
    }
    // The new read gives the quantity: a stored copy that the new read does not have would still say the old one.
    quantity.fields.forEach((field) => {
      if (billHasValue(stored[field]) && !billHasValue(readRow[field])) stored[field] = '';
    });
  });

  const replaced = new Set();
  Object.keys(readRow).forEach((field) => {
    if (_billRowKeyIsNoValue(field) || locked.has(field) || (chosen && !chosen.has(field))) return;
    if (!billHasValue(readRow[field])) return;
    if (!overwrite && billHasValue(stored[field])) return;
    if (!chosen && keepsHandValue(field)) {
      if (!sameBillValue(stored[field], readRow[field])) keptByHand.push(field);
      return;
    }
    if (!sameBillValue(stored[field], readRow[field])) replaced.add(field);
    stored[field] = readRow[field];
  });
  const isRead = (field) => billHasValue(readRow[field]) && sameBillValue(stored[field], readRow[field]);

  // The records that go with a value: the printed lines of a charge, the hand mark, the automatic correction.
  const parts = Object.assign({}, stored._chargeParts);
  const readParts = readRow._chargeParts || {};
  new Set(Object.keys(parts).concat(Object.keys(readParts))).forEach((charge) => {
    const field = BILL_FIELD_OF_READ_NAME[charge];
    if (readParts[charge] && (!field || isRead(field))) parts[charge] = readParts[charge];
    else if (replaced.has(field)) delete parts[charge];
  });
  if (Object.keys(parts).length) stored._chargeParts = parts;
  else delete stored._chargeParts;
  replaced.forEach((field) => releaseBillHandValue(stored, field));
  Object.keys(readRow).forEach((key) => {
    const field = key.indexOf('_auto_corrected_') === 0 ? key.slice('_auto_corrected_'.length) : '';
    if (field && isRead(field) && !billFieldUserOwned(stored, field)) stored[key] = readRow[key];
  });
  const marks = Object.assign({}, stored._userCorrected);
  Object.entries(readRow._userCorrected || {}).forEach(([field, mark]) => {
    if (isRead(field) && !marks[field]) marks[field] = mark;
  });
  if (Object.keys(marks).length) stored._userCorrected = marks;
  else delete stored._userCorrected;

  // The printed read check belongs to the reads and the kWh together.
  if (BILL_READ_CHECK_FIELDS.every((field) => sameBillValue(stored[field], readRow[field]))) {
    if (readRow._printedReadCheck) stored._printedReadCheck = readRow._printedReadCheck;
    else delete stored._printedReadCheck;
  } else if (BILL_READ_CHECK_FIELDS.some((field) => replaced.has(field))) {
    if (!stored._printedReadCheck && readRow._printedReadCheck) stored._printedReadCheck = readRow._printedReadCheck;
    _rcRefreshPrintedCheck(stored, READ_CHAIN_FIELDS.stored);
  }
  // The review marks say something about the whole read: an overwrite takes them all, a merge only with a new value.
  if (how === 'overwrite' || (how === 'merge' && replaced.size)) {
    BILL_REVIEW_MARKS.forEach((mark) => {
      if (billHasValue(readRow[mark])) stored[mark] = readRow[mark];
      else if (how === 'overwrite') delete stored[mark];
    });
  }
  linkBillPdf(stored, readRow, how === 'merge' ? 'fill' : 'replace');
  return { keptByHand };
}

// mergeBillRecord(record, readBill, how): the same rule for a bill that waits in Saved Bills without a meter. That record
// keeps the names of the reader, so the rule runs on the rows of both bills and its result goes back by name.
function mergeBillRecord(record, readBill, how) {
  const rowOf = (bill) => billRowFromExtracted(bill, null, { id: record.id });
  const before = rowOf(record);
  const after = rowOf(record);
  const readRow = rowOf(readBill);
  const { keptByHand } = mergeBillRow(after, readRow, how);
  const goWithField = (name) => (key) =>
    ['_userCorrected_', '_auto_corrected_', '_auto_recovered_'].some((mark) => key === mark + name) ||
    key.indexOf('_userCorrected__chg_' + name + '_') === 0;
  BILL_READ_FIELDS.forEach(({ read: name, field }) => {
    if (!billHasValue(readBill[name]) || !sameBillValue(after[field], readRow[field])) return;
    if (billHasValue(record[name]) && sameBillValue(before[field], after[field])) return;
    record[name] = readBill[name];
    Object.keys(record).filter(goWithField(name)).forEach((key) => delete record[key]);
    Object.keys(readBill).filter(goWithField(name)).forEach((key) => (record[key] = readBill[key]));
    ['_rates', '_chargeLines'].forEach((lines) => {
      if (record[lines]) delete record[lines][name];
      if (readBill[lines] && readBill[lines][name]) record[lines] = Object.assign({}, record[lines], { [name]: readBill[lines][name] });
    });
  });
  // What the reader gives beside the values of a row (text only; its own marks start with an underscore).
  Object.keys(readBill).forEach((name) => {
    if (name[0] === '_' || BILL_FIELD_OF_READ_NAME[name] || !billHasValue(readBill[name])) return;
    if (how === 'overwrite' || (how === 'merge' && !billHasValue(record[name]))) record[name] = readBill[name];
  });
  BILL_REVIEW_MARKS.concat('_printedReadCheck').forEach((mark) => {
    if (billHasValue(after[mark])) record[mark] = after[mark];
    else delete record[mark];
  });
  return { keptByHand };
}

// linkBillPdf(stored, readRow, how) -> 'attached' | 'already-had-pdf' | 'no-pdf'. The ONE writer of the PDF link of a
// stored row. The link moves as a whole and only to a PDF that is stored (hasPDF and a key).
//   how 'replace'   the row gets the PDF of the new read
//   how 'fill'      a row that has a PDF keeps it ("Attach PDFs only", "Merge")
function linkBillPdf(stored, readRow, how) {
  if (!readRow.hasPDF || !readRow.pdfKey) return 'no-pdf';
  const samePdf = stored.pdfKey === readRow.pdfKey;
  if (stored.pdfKey && how === 'fill') {
    if (samePdf && !stored.pdfPageStart && readRow.pdfPageStart) {
      stored.pdfPageStart = readRow.pdfPageStart;
      stored.pdfPageEnd = readRow.pdfPageEnd;
    }
    if (!stored.pdfBillId && readRow.pdfBillId) stored.pdfBillId = readRow.pdfBillId; // the Bills table needs it for the PDF button
    return 'already-had-pdf';
  }
  if (!samePdf || readRow.pdfPageStart) {
    stored.pdfPageStart = readRow.pdfPageStart || null;
    stored.pdfPageEnd = readRow.pdfPageEnd || null;
  }
  stored.pdfKey = readRow.pdfKey;
  stored.hasPDF = true;
  // A replaced PDF needs a new id: the viewer looks for an old file under the id before it reads the key.
  if (readRow.pdfBillId && (how === 'replace' || !stored.pdfBillId)) stored.pdfBillId = readRow.pdfBillId;
  return 'attached';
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
