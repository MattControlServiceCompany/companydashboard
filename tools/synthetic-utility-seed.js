// tools/synthetic-utility-seed.js: SYNTHETIC utility data for browser round-trip tests (2026-12-06, backlog 191c5db9).
// One project, one customer, two buildings, electric/gas/water meters. The bill rows copy the SHAPE of stored bills (mixed numbers and
// strings, empty-string fields, hidden keys such as _chargeParts and pdfBillId) with made-up values and no client names.
// Text fields hold inner double spaces, commas and # on purpose (rule R4). Used by tools/test-utility-save-roundtrip.js.
'use strict';

const PID = 555101;
const CID = 'cust_' + PID;
const UTILITY_KEY = 'en_utility_' + CID;

function electricBill(id, start, end, kwh, total) {
  return {
    id,
    start,
    end,
    commodity: 'Electric',
    kwh,
    totalCost: total,
    facKW: '651.8880',
    demandKW: '527.0400',
    billedKW: '527.0400',
    demandRate: 6.114965517241379,
    ecaRate: 0.017168275862222058,
    eerRate: 0.0014631034482067919,
    ecaCharge: '2494.20',
    eerCharge: '212.56',
    demandCharge: '3222.84',
    customerCharge: '102.86',
    onPeakKwh: '25901.4480',
    offPeakKwh: '119378.0640',
    startRead: '62452.5933',
    endRead: '63360.5901',
    readDifference: '907.9968',
    meterMultiplier: '160.0000',
    billOffset: '-1967.39',
    salesTax: null,
    tax: '',
    therms: '',
    mcfBilled: null,
    utilityCompany: 'Syn  Power, Co #1',
    customerName: 'Synth #416',
    serviceAddress: '1  Test St,NEW HS TS',
    accountNumber: '5550001111',
    numberOfDays: '29',
    rateSchedule: '2LGSF',
    meterReadEnd: '10/28',
    meterReadStart: '09/29',
    hasPDF: true,
    pdfKey: 'en_pdf_shared_syn' + id,
    pdfBillId: 'pb' + id,
    pdfPageStart: 2,
    pdfPageEnd: 2,
    _flags: [],
    _chargeParts: { ECACharge: [{ to: '2026-09-30', qty: 10019.2767, from: '2026-09-29', rate: 0.01917, unit: 'kWh', charge: 192.07 }] },
  };
}
function gasBill(id, start, end, therms, gasCharge, total, withUsageField) {
  return {
    id,
    start,
    end,
    commodity: 'Gas',
    therms,
    gasCharge,
    totalCost: total,
    startRead: 49180,
    endRead: 50110,
    thermFactor: '',
    naturalGasCCF: '',
    naturalGasTherms: withUsageField ? therms : '',
    naturalGasMMbtu: '',
    customerName: 'Synth Gas  Customer #2',
    accountNumber: '09-005551-00',
    numberOfDays: '30',
    billDate: '10/20/2026',
    hasPDF: false,
    pdfKey: null,
    _flags: [],
  };
}
function waterBill(id, start, end, usage, charge, total) {
  return {
    id,
    start,
    end,
    commodity: 'Water',
    waterUsage: usage,
    waterCharge: charge,
    totalCost: total,
    startRead: 5476330,
    endRead: 5640719,
    sewerUsage: '',
    sewerCharge: '',
    customerName: 'Synth Water Customer',
    accountNumber: '09-005551-00',
    numberOfDays: '30',
    hasPDF: false,
    pdfKey: null,
    _flags: [],
  };
}

function buildSeed() {
  const baseline = {
    start: '2025-01',
    end: '2025-12',
    months: ['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'],
    overrides: { '2025-01': 100394, '2025-02': 93050 },
    contractFrozen: { kw: { frozenAt: '2026-12-01T20:07:30.385Z', normByYm: { '2025-01': 429.67838454339096 }, fits: { actual: { n: 12, r2: 0.46, slope: 0.246, intercept: 429.678 } } } },
  };
  const utility = {
    buildings: [
      {
        id: 'bSyn1',
        name: 'Synth Hall',
        addr: '1 Test St, Test City, TS 66000',
        zip: '66000',
        sqft: 37054,
        hvacLoad: 'Electric',
        addrAliases: ['1 Test Street, Test City, TS 66000'],
        meters: [
          {
            id: 'mElec1',
            commodity: 'Electric',
            provider: 'Syn  Power, Co #1',
            account: '5550001111',
            meter: '',
            maddr: '1 Test St',
            billUnit: 'kWh',
            displayUnit: 'kWh',
            inclusive: true,
            baseline,
            bills: [
              electricBill('rE1', '2026-08-29', '2026-09-27', 150123.5, 14000.1),
              electricBill('rE2', '2026-09-28', '2026-10-27', 145279.488, 14257.61),
              electricBill('rE3', '2026-10-28', '2026-11-26', '139900.2500', '13500.00'),
            ],
          },
          {
            id: 'mGas1',
            commodity: 'Gas',
            provider: 'Synth Gas Co',
            account: '09-005551-00',
            meter: '',
            maddr: '1 Test St',
            billUnit: 'Therms',
            displayUnit: 'Therms',
            inclusive: true,
            bills: [gasBill('rG1', '2026-08-15', '2026-09-14', 650.5, 520, 540.25, false), gasBill('rG2', '2026-09-15', '2026-10-14', 977.43, 780, 774.01, true), gasBill('rG3', '2026-10-15', '2026-11-14', '1100.250', '850.00', '861.12', true)],
          },
          {
            id: 'mWat1',
            commodity: 'Water',
            provider: 'Synth Water Co',
            account: '09-005551-00',
            meter: '',
            maddr: '1 Test St',
            billUnit: 'Gallons',
            displayUnit: 'Gallons',
            inclusive: true,
            bills: [waterBill('rW1', '2026-08-15', '2026-09-14', 150000, 1350.5, 1360.5), waterBill('rW2', '2026-09-15', '2026-10-14', 164389, 1480.76, 1486.02), waterBill('rW3', '2026-10-15', '2026-11-14', '170100', '1500.00', '1510.00')],
          },
        ],
      },
      {
        // bare building: no city/state/type/zip/addrAliases keys (many stored buildings look like this)
        id: 'bSyn2',
        name: 'Synth Annex',
        addr: '2 Test St',
        sqft: 8000,
        meters: [{ id: 'mElec2', commodity: 'Electric', provider: 'Syn  Power, Co #1', account: '5550002222', billUnit: 'kWh', displayUnit: 'kWh', inclusive: true, bills: [electricBill('rE9', '2026-09-28', '2026-10-27', 72026.1, 7465.63)] }],
      },
    ],
  };
  const project = {
    id: PID,
    name: 'SYNTH ROUNDTRIP',
    client: 'Synth',
    customerId: CID,
    addr: '',
    type: 'Test',
    status: 'active',
    phase: '',
    contacts: [],
    pm: '',
    tech: '',
    notes: '',
    scope: { buildingIds: ['bSyn1', 'bSyn2'], meterExcludeIds: [] },
    savingsData: { measures: [] },
  };
  return {
    PID,
    CID,
    UTILITY_KEY,
    rows: [
      { key: 'en_projects', value: [project], version: 1 },
      { key: 'en_customers', value: [{ id: CID, name: 'Synth Customer' }], version: 1 },
      { key: UTILITY_KEY, value: utility, version: 1 },
      { key: 'en_pdf_bills', value: [{ id: 'pbrE1', projId: PID, name: 'syn.pdf' }], version: 1 },
    ],
  };
}

module.exports = { buildSeed, PID, CID, UTILITY_KEY };
