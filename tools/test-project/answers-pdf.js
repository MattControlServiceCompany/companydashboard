// tools/test-project/answers-pdf.js: the KNOWN ANSWERS of part "pdf" (tools/test-project/part-pdf.js).
// Every value below is PRINTED on a fake bill (the lines of `pages`) and is the value the bill reader must show. The values are typed here by hand;
// this file does not call app/, computations/ or lib/ (only the company names come from the rule list of the site, through bill-companies.js; one place for the fake bills and their answers).
// Fake names, fake addresses, accounts of the form 10000NN or a number of the approved list of fake numbers. `printed` = reader field -> printed value; `usage` = the stored row field that holds the usage.
'use strict';
const { ELECTRIC_COMPANY, GAS_SUPPLIER, CITY_WITH_GAS } = require('./bill-companies.js');

// the stored row field that the row builder (lib/bill-row.js) fills from each reader field: the contract of the Saved Bill row
const ROW_FIELD = {
  UtilityCompany: 'utilityCompany', CustomerName: 'customerName', ServiceAddress: 'serviceAddress', AccountNumber: 'accountNumber', MeterNumber: 'meterNumber',
  NumberOfDays: 'numberOfDays', MeterReadStart: 'meterReadStart', MeterReadEnd: 'meterReadEnd', StartRead: 'startRead', EndRead: 'endRead', ReadDifference: 'readDifference',
  MeterMultiplier: 'meterMultiplier', BillDate: 'billDate', Commodity: 'commodity', kWhConsumed: 'kwh', ActualKW: 'demandKW', ActualRKVA: 'actualRKVA', BilledKW: 'billedKW',
  FacilitiesKW: 'facKW', TDCkW: 'tdcKW', TotalCurrentCharges: 'totalCost', RateSchedule: 'rateSchedule', EnergyOnPeakCharge: 'onPeakCost', EnergyOffPeakCharge: 'offPeakCost',
  CustomerCharge: 'customerCharge', BilledKWCharge: 'demandCharge', FacilitiesCharge: 'facilitiesCharge', ECACharge: 'ecaCharge', EERCharge: 'eerCharge', PTSCharge: 'ptsCharge',
  TDCCharge: 'tdcCharge', TaxExemptDelivery: 'taxExemptDelivery', BillOffset: 'billOffset', FranchiseFee: 'franchiseFee', FacilitiesRate: 'facilitiesRate', DemandRate: 'demandRate',
  TDCRate: 'tdcRate', OnPeakRate: 'onPeakRate', OffPeakRate: 'offPeakRate', EERRate: 'eerRate', PTSRate: 'ptsRate', OnPeakKWh: 'onPeakKwh', OffPeakKWh: 'offPeakKwh',
  NaturalGasTherms: 'naturalGasTherms', NaturalGasMMbtu: 'naturalGasMMbtu', GasCharge: 'gasCharge', FuelAdjustment: 'fuelAdjustment', WaterUsage: 'waterUsage', WaterCharge: 'waterCharge',
  WaterProtectionFee: 'waterProtectionFee', SewerUsage: 'sewerUsage', SewerCharge: 'sewerCharge', StormWaterCharge: 'stormWaterCharge', InvoiceNumber: 'invoiceNumber',
  SaleNumber: 'saleNumber', DeliveryDate: 'deliveryDate', FuelType: 'fuelType', GallonsDelivered: 'gallonsDelivered', UnitPrice: 'unitPrice', Subtotal: 'subtotal', Tax: 'tax',
  _wreTriggerCharge: '_wreTriggerCharge', _wreIndexCharge: '_wreIndexCharge', _wreTriggerMMbtu: '_wreTriggerMMbtu', _wreIndexMMbtu: '_wreIndexMMbtu', _wreTriggerRate: '_wreTriggerRate', _wreIndexRate: '_wreIndexRate',
};

const electricBillLines = (account, address, from, to, readLine, total) => [
  ELECTRIC_COMPANY, 'Customer Name : TEST BUILDING ONE', 'Account Number : ' + account, 'Billing Date: 02/10/2026', address,
  'MGS Commercial - 2MGSE   Billing Details - service from ' + from + ' to ' + to,
  'Customer Chg ..........      $50.00', 'Facilities Chg 100.0000 kW at $2.500 per kW ..            $250.00', 'Demand Chg 90.0000 kW at $3.000 per kW ....            $270.00',
  'Energy Chg On Pk Win 1,000.0000 kWh at', '$0.03000 per kWh...             $30.00', 'Energy Chg Off Pk Win 9,000.0000 kWh at', '$0.02000 per KWH ....          $180.00',
  'Tax exempt delivery cost from bill ...................           $100.00', 'ECA Chg 01-05-2026-01-31-2026 for', '6,000.0000 kWh at $0.01500 per kWh ..........           $90.00',
  'ECA Chg 02-01-2026-02-03-2026 for', '4,000.0000 kWh at $0.02000 per kWh ..........           $80.00', 'EER Chg 01-05-2026-02-03-2026 for',
  '10,000.0000 kWh at $0.00100 per kWh ..........              $10.00', 'PTS Chg 01-05-2026-02-03-2026 for', '10,000.0000 kWh at $0.00100 per kWh ..........            $10.00',
  'TDC Chg 01-05-2026-02-03-2026 for 90.0000', 'kW at $2.00000 per kW ..........         $180.00', 'Bill OffSet       -$100.00', 'Subtotal ..........     $1,150.00',
  'Current Charges ..........      $' + total,
  'Start          End                       End             Start            Read            Meter',
  'Read Date     Read Date      Days        Read (9)       Read (=)    Difference (x)     Multiplier . (=)    kWh Used        KW Used        RKVA Used', readLine,
];

const BILLS = [
  { key: 'electric', rule: ELECTRIC_COMPANY, commodity: 'Electric', account: '1000011', usageField: 'kwh',
    pages: [electricBillLines('1000011', '100 TEST ST TESTVILLE KS', '01/05/2026', '02/03/2026', '01/06   02/04   29   20,010.1254   20,000.1254   10.0000   1,000.0000   10,000.0000   90.0000   10.0000', '1,150.00')],
    printed: { UtilityCompany: ELECTRIC_COMPANY, Commodity: 'Electric', CustomerName: 'TEST BUILDING ONE', AccountNumber: '1000011', ServiceAddress: '100 TEST ST TESTVILLE KS', RateSchedule: '2MGSE',
      BillingPeriodStart: '01/05/2026', BillingPeriodEnd: '02/03/2026', NumberOfDays: 29, MeterReadStart: '01/06', MeterReadEnd: '02/04', StartRead: 20000.1254, EndRead: 20010.1254,
      ReadDifference: 10, MeterMultiplier: 1000, kWhConsumed: 10000, ActualKW: 90, ActualRKVA: 10, CustomerCharge: 50, FacilitiesKW: 100, FacilitiesCharge: 250, BilledKW: 90,
      BilledKWCharge: 270, EnergyOnPeakCharge: 30, EnergyOffPeakCharge: 180, ECACharge: 170, EERCharge: 10, PTSCharge: 10, TDCkW: 90, TDCCharge: 180, TaxExemptDelivery: 100,
      BillOffset: -100, TotalCurrentCharges: 1150, FacilitiesRate: 2.5, DemandRate: 3, TDCRate: 2, OnPeakRate: 0.03, OffPeakRate: 0.02, EERRate: 0.001, PTSRate: 0.001,
      OnPeakKWh: 1000, OffPeakKWh: 9000 },
    start: '2026-01-05', end: '2026-02-03' },
  { key: 'woodriver', rule: GAS_SUPPLIER, commodity: 'Gas', account: '900123', usageField: 'naturalGasMMbtu',
    pages: [[
      'Natural Gas Invoice', 'Customer #: 10001', 'Test Building Two Invoice #: 90001', 'Attn: Test Contact Production Month: February 2026', '100 Test Road Acct Rep: Test Rep',
      'Testville, KS 66000 Bill Date: 03/10/2026', 'Pmt Due Date: 03/25/2026', 'Item Mmbtu Fuel Rate $', 'Service Address: Test Building Two - 200 Test St Acct/Meter: 900123/M0001X',
      'Testville, KS 66000 Pipeline: Test Pipe', 'Utility: Test Utility', 'Trigger - Fixed 4.00 0.04 $5.1700 $20.89', 'Index (FOM) 9.00 0.09 $3.7000 $33.63',
      'Sub-Total: 13.00 0.13 $54.52', 'Mmbtu Fuel $', 'Total Natural Gas: 13.00 0.13 $54.52', 'Total Fees: $0.00', 'Total Tax: $0.00', 'Total Current Charges: $54.52', 'Page: 1']],
    printed: { UtilityCompany: GAS_SUPPLIER, Commodity: 'Gas', InvoiceNumber: '90001', CustomerName: 'Test Building Two', AccountNumber: '900123', MeterNumber: 'M0001X',
      ServiceAddress: 'Test Building Two - 200 Test St', BillingPeriodStart: '02/01/2026', BillingPeriodEnd: '02/28/2026', BillDate: '03/10/2026', NaturalGasMMbtu: 13,
      GasCharge: 54.52, TotalCurrentCharges: 54.52, TotalAmountDue: 54.52, _wreTriggerCharge: 20.89, _wreIndexCharge: 33.63, _wreTriggerMMbtu: 4, _wreIndexMMbtu: 9, _wreTriggerRate: 5.17, _wreIndexRate: 3.7 },
    start: '2026-02-01', end: '2026-02-28' },
  { key: 'gasutility', rule: 'Gas Utility (Spire / Kansas Gas Service / Atmos / Laclede / Black Hills)', commodity: 'Gas', account: '900456', usageField: 'naturalGasTherms',
    pages: [['Spire Energy', 'Customer Name: TEST BUILDING THREE', 'Account: 900456', 'Service Address: 100 Sample Street', 'Service from 02/01/2026 to 02/28/2026 (28 days)', 'Therms used: 450',
      'Gas charge 315.00', 'Customer charge 25.00', 'Total current charges 340.00', 'Amount due 340.00']],
    printed: { UtilityCompany: 'Spire Energy', Commodity: 'Gas', CustomerName: 'TEST BUILDING THREE', AccountNumber: '900456', ServiceAddress: '100 Sample Street', BillingPeriodStart: '02/01/2026',
      BillingPeriodEnd: '02/28/2026', NumberOfDays: 28, NaturalGasTherms: 450, GasCharge: 315, CustomerCharge: 25, TotalCurrentCharges: 340, TotalAmountDue: 340 },
    start: '2026-02-01', end: '2026-02-28' },
  { key: 'propane', rule: 'Propane / Fuel Oil Delivery', commodity: 'Propane', account: '1000014', usageField: 'gallonsDelivered',
    pages: [['SALE 9001 DATE 02/05/26 09:15:00', 'NET DELIVERY 100.5 GALLONS', 'TEST PROPANE CO - TESTVILLE, MO', '100 Example Road', 'Customer# 1000014 Invoice #: 1000001',
      'TEST BUILDING FOUR Date: 02/05/2026', 'Delivery Address:', '400 TEST ROAD TESTVILLE, KS', 'Driver: TEST DRIVER', '100.5 G PROPANE COMMERCIAL 2.0000 201.00', 'Invoice Sub 201.00', 'Tax 10.00', 'Net Due 211.00']],
    printed: { Commodity: 'Propane', AccountNumber: '1000014', InvoiceNumber: '1000001', SaleNumber: '9001', ServiceAddress: '400 TEST ROAD TESTVILLE, KS', DeliveryDate: '02/05/2026',
      FuelType: 'PROPANE', GallonsDelivered: 100.5, UnitPrice: 2, Subtotal: 201, Tax: 10, TotalCurrentCharges: 211, TotalAmountDue: 211 },
    start: '2026-02-05', end: '2026-02-05' },
  { key: 'constellation', rule: 'Constellation NewEnergy (Gas Supplier)', commodity: 'Gas', account: 'RG1000015', usageField: 'naturalGasTherms',
    pages: [['Monthly Invoice', 'Constellation   Invoice Date: 03/10/26   Account ID: BG-10001', 'Invoice Number: 7001', 'Test Customer', '100 Test St, Testville, KS 66000', 'Customer ID: RG-1000015',
      'Service for Feb-2026 - Actual', 'Incremental Costs  65.00 MMBtu  4.00000  260.00', 'CRM Charge  65.00 MMBtu  0.00720  0.47', 'Total Current Site Charges 260.47', 'Total Amount Due 260.47']],
    printed: { UtilityCompany: 'Constellation', Commodity: 'Gas', AccountNumber: 'RG1000015', ServiceAddress: '100 Test St, Testville, KS 66000', BillingPeriodStart: '02/01/2026',
      BillingPeriodEnd: '02/28/2026', StatementDate: '03/10/2026', NaturalGasTherms: 650, TotalCurrentCharges: 260.47, TotalAmountDue: 260.47 },
    start: '2026-02-01', end: '2026-02-28' },
  { key: 'citywithgas', rule: CITY_WITH_GAS, commodity: 'Gas', account: '01-100016-00', usageField: 'naturalGasTherms', multiCommodity: ['Gas', 'Water', 'Sewer', 'Stormwater'],
    pages: [[CITY_WITH_GAS + '   Utility Bill', '100 S. Broadway   01-100016-00', 'Utility Bill   3/5/2026', 'Scan to pay After Due Date Pay 252.00', 'Customer Account Information - Retain for your records',
      '100 TEST DR 01-100016-00', '2/1/2026 2/28/2026 3/5/2026 3/25/2026 3/24/2026', 'Water Utility Bill Previous Balance: 0.00', 'Payments: (0.00)', 'Current Adjustments: 0.00', 'Penalty: 0.00',
      'Account Balance 0.00', 'Previous Current', 'Reading Reading Usage', '10,000 30,000 20,000 WATER 60.00', '100 200 100 GAS 103.14', 'FUEL ADJUSTMENT -3.14', 'WATER PROTECTION 1.00', 'SEWER 40.00',
      'STORMWATER 5.00', 'Current Bill 206.00', 'Total Amount Due 206.00', 'Amount Due After 3/25/2026 216.00']],
    // one page = four bills (one for each commodity): printed values by commodity
    printedBy: {
      Gas: { UtilityCompany: CITY_WITH_GAS, AccountNumber: '01-100016-00', BillDate: '3/5/2026', BillingPeriodStart: '2/1/2026', BillingPeriodEnd: '2/28/2026', Commodity: 'Gas', StartRead: 100, EndRead: 200, NaturalGasTherms: 100, FuelAdjustment: -3.14, TotalCurrentCharges: 100 },
      Water: { UtilityCompany: CITY_WITH_GAS, AccountNumber: '01-100016-00', BillingPeriodStart: '2/1/2026', BillingPeriodEnd: '2/28/2026', Commodity: 'Water', StartRead: 10000, EndRead: 30000, WaterUsage: 20000, WaterCharge: 60, WaterProtectionFee: 1, TotalCurrentCharges: 61 },
      Sewer: { UtilityCompany: CITY_WITH_GAS, AccountNumber: '01-100016-00', BillingPeriodStart: '2/1/2026', BillingPeriodEnd: '2/28/2026', Commodity: 'Sewer', SewerCharge: 40, TotalCurrentCharges: 40 },
      Stormwater: { UtilityCompany: CITY_WITH_GAS, AccountNumber: '01-100016-00', BillingPeriodStart: '2/1/2026', BillingPeriodEnd: '2/28/2026', Commodity: 'Stormwater', StormWaterCharge: 5, TotalCurrentCharges: 5 },
    },
    start: '2026-02-01', end: '2026-02-28' },
  { key: 'baldwin', rule: 'City of Baldwin City', commodity: 'Electric', account: '123456789', usageField: 'kwh', multiCommodity: ['Electric', 'Water', 'Sewer'],
    pages: [['City of Baldwin City, KS', '2/10/26 ACCOUNT NUMBER', 'TEST UNIVERSITY/TEST GYM', 'ACCOUNT #: 123456789     DUE DATE AFTER DUE DATE', 'SERVICE', 'ADDRESS: 100 TEST ST       2/25/26  300.00  290.00',
      'SERVICE FROM 01/01/2026 TO 01/31/2026', 'Current Reading Previous Reading', 'EL - ELECTRIC 20500 20000 500 60.00', 'EL - FUEL ADJ 5.50', 'EL - FRANCHISE FEE 3.00', 'WA - WATER 502000 500000 2000 40.00',
      'SW - SEWER 3000 1000 2000 12.34', 'AMOUNT DUE NOW 120.84']],
    printedBy: {
      Electric: { UtilityCompany: 'City of Baldwin City', AccountNumber: '123456789', ServiceAddress: '100 TEST ST', BillDate: '2/10/26', BillingPeriodStart: '01/01/2026', BillingPeriodEnd: '01/31/2026', Commodity: 'Electric', StartRead: 20000, EndRead: 20500, kWh: 500, ElectricCharge: 60, FranchiseFee: 3, FuelAdjustment: 5.5, TotalCurrentCharges: 68.5 },
      Water: { UtilityCompany: 'City of Baldwin City', AccountNumber: '123456789', ServiceAddress: '100 TEST ST', BillingPeriodStart: '01/01/2026', BillingPeriodEnd: '01/31/2026', Commodity: 'Water', StartRead: 500000, EndRead: 502000, WaterUsage: 2000, WaterCharge: 40, TotalCurrentCharges: 40 },
      Sewer: { UtilityCompany: 'City of Baldwin City', AccountNumber: '123456789', ServiceAddress: '100 TEST ST', BillingPeriodStart: '01/01/2026', BillingPeriodEnd: '01/31/2026', Commodity: 'Sewer', StartRead: 1000, EndRead: 3000, SewerUsage: 2000, SewerCharge: 12.34, TotalCurrentCharges: 12.34 },
    },
    start: '2026-01-01', end: '2026-01-31' },
  { key: 'generic', rule: 'Generic Utility', commodity: 'Electric', account: '999000', usageField: 'kwh',
    pages: [['Test Electric Cooperative', 'Account Number: 999000', 'Service Address: 900 Test Avenue Testville', 'Billing from 01/01/2026 to 01/31/2026', '31 days', 'Usage 1,500 kWh', 'Meter Number: M100200300', 'Total Due $ 205.50']],
    printed: { UtilityCompany: 'Test Electric Cooperative', Commodity: 'Electric', AccountNumber: '999000', ServiceAddress: '900 Test Avenue Testville', BillingPeriodStart: '01/01/2026', BillingPeriodEnd: '01/31/2026', NumberOfDays: 31, kWhConsumed: 1500, TotalCurrentCharges: 205.5, TotalAmountDue: 205.5, MeterNumber: 'M100200300' },
    start: '2026-01-01', end: '2026-01-31' },
];

// the multi-building file: two electric pages, two accounts, two buildings
const MULTI = {
  pages: [
    electricBillLines('1000011', '100 TEST ST TESTVILLE KS', '02/04/2026', '03/05/2026', '02/05   03/06   29   20,020.1254   20,010.1254   10.0000   1,000.0000   10,000.0000   90.0000   10.0000', '1,150.00'),
    electricBillLines('1000021', '200 TEST ST TESTVILLE KS', '02/04/2026', '03/05/2026', '02/05   03/06   29   30,020.1254   30,010.1254   10.0000   1,000.0000   10,000.0000   90.0000   10.0000', '1,150.00'),
  ],
  rows: [{ account: '1000011', start: '2026-02-04', end: '2026-03-05', kwh: 10000, totalCost: 1150 }, { account: '1000021', start: '2026-02-04', end: '2026-03-05', kwh: 10000, totalCost: 1150 }],
};

// the fake buildings and meters of the layer (one meter for each account above)
const BUILDINGS = [
  { id: 'bPdfOne', name: 'Test Bills Building 1', addr: '100 Test St, Testville, TS 66000', meters: [
    { id: 'mPdfElectric', commodity: 'Electric', unit: 'kWh', provider: ELECTRIC_COMPANY, account: '1000011' },
    { id: 'mPdfWood', commodity: 'Gas', unit: 'Therms', provider: GAS_SUPPLIER, account: '900123' },
    { id: 'mPdfSpire', commodity: 'Gas', unit: 'Therms', provider: 'Spire Energy', account: '900456' },
    { id: 'mPdfPropane', commodity: 'Propane', unit: 'Gallons', provider: 'Test Propane Co', account: '1000014' },
    { id: 'mPdfConst', commodity: 'Gas', unit: 'Therms', provider: 'Constellation', account: 'RG1000015' },
    { id: 'mPdfCityGas', commodity: 'Gas', unit: 'Therms', provider: CITY_WITH_GAS, account: '01-100016-00' },
    { id: 'mPdfCityWater', commodity: 'Water', unit: 'Gallons', provider: CITY_WITH_GAS, account: '01-100016-00' },
    { id: 'mPdfCitySewer', commodity: 'Sewer', unit: 'Gallons', provider: CITY_WITH_GAS, account: '01-100016-00' },
    { id: 'mPdfCityStorm', commodity: 'Stormwater', unit: 'Gallons', provider: CITY_WITH_GAS, account: '01-100016-00' },
    { id: 'mPdfBaldElec', commodity: 'Electric', unit: 'kWh', provider: 'City of Baldwin City', account: '123456789' },
    { id: 'mPdfBaldWater', commodity: 'Water', unit: 'Gallons', provider: 'City of Baldwin City', account: '123456789' },
    { id: 'mPdfBaldSewer', commodity: 'Sewer', unit: 'Gallons', provider: 'City of Baldwin City', account: '123456789' },
    { id: 'mPdfGeneric', commodity: 'Electric', unit: 'kWh', provider: 'Test Electric Cooperative', account: '999000' },
  ] },
  { id: 'bPdfTwo', name: 'Test Bills Building 2', addr: '200 Test St, Testville, TS 66000', meters: [
    { id: 'mPdfElectric2', commodity: 'Electric', unit: 'kWh', provider: ELECTRIC_COMPANY, account: '1000021' },
  ] },
];

// the corrections review: a March bill after a missing February, with its stored PDF printing "Previously Billed"
const CORRECTION = { meterId: 'mPdfCorr', account: '1000031', pdfKey: 'en_pdf_shared_tpcorr1', previouslyBilled: 123.45 };

module.exports = { ROW_FIELD, BILLS, MULTI, BUILDINGS, CORRECTION };


// NEGATIVE CONTROL: with TP_BREAK set, one printed answer is planted wrong (electric kWh +1, Generic total +1). The run must then FAIL (proof that the checks have teeth).
if (process.env.TP_BREAK) {
  BILLS[0].printed.kWhConsumed += 1;
  BILLS[7].printed.TotalAmountDue += 1;
}
