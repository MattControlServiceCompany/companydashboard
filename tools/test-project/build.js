// tools/test-project/build.js: the ONE fake project "Test Project" (no live data, no client name). It EXTENDS tools/section-seed.js
// (project A of the seed becomes the Test Project; the seed's other projects are removed) and adds the data of every page.
// Layers (each one is a function; a part of tools/verify-test-project.js asks for the layers it needs):
//   measures  one Energy Savings measure (the report targets)
//   utility   buildings, meters, 12 baseline months (2025) and 12 contract months (2026), weather, planted utility cases
// Every number is made by a plain formula below, so tools/test-project/answers.py can recompute it from the saved JSON
// (node tools/test-project/build.js --out <file.json>) without any site code.
// PLANTED CASES (answers.json repeats them): E2 2026-03 bill is Estimated; G2 2026-05 bill is missing (so Q2 and the year are blocked);
// E1 demand kW steps up from 2026-08 (demand change); kWh rate steps from 0.060 to 0.066 at 2026-07 (rate change).
// Weather of 2026 is equal to the weather of 2025 month by month, so the expected kW is the same whichever weather the fit reads.
'use strict';
const fs = require('fs');
const path = require('path');
const seed = require('../section-seed.js');

const PROJECT_ID = seed.IDS.A;
const CUSTOMER_ID = seed.CUST.A;
const ZIP = '66000';
const HDD = [800, 650, 450, 200, 50, 0, 0, 0, 40, 220, 480, 720];
const CDD = [0, 0, 5, 30, 120, 280, 380, 340, 150, 25, 0, 0];
const MONTHS = []; // 2025-01 .. 2026-12
for (let i = 0; i < 24; i++) MONTHS.push((i < 12 ? '2025-' : '2026-') + String((i % 12) + 1).padStart(2, '0'));
const BASELINE = MONTHS.slice(0, 12);
const CONTRACT = MONTHS.slice(12);
const daysIn = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
const mo0 = (ym) => +ym.slice(5, 7) - 1;
const span = (ym) => ({ start: ym + '-01', end: ym + '-' + String(daysIn(ym)).padStart(2, '0'), numberOfDays: String(daysIn(ym)) });
const money = (x) => Math.round(x * 100) / 100;

// ---- the formulas of the planted use (answers.py repeats these ONLY for the baseline year; the contract months are read from the bills) ----
const BASE = {
  // E1: kWh = 100 per day + 20 per CDD; kW = 150 + 0.4 CDD.  E2 = 40 percent of E1 kWh.
  e1kwh: (ym) => 100 * daysIn(ym) + 20 * CDD[mo0(ym)],
  e1kw: (ym) => 150 + 0.4 * CDD[mo0(ym)],
  // gas: therms = 10 per day + 1.2 per HDD (G2 = 50 percent of G1)
  g1: (ym) => Math.round(10 * daysIn(ym) + 1.2 * HDD[mo0(ym)]),
  // propane: gallons = 2 per day + 0.5 per HDD
  p1: (ym) => 2 * daysIn(ym) + 0.5 * HDD[mo0(ym)],
  // water: 2000 gallons per day
  w1: (ym) => 2000 * daysIn(ym),
};
// contract-month use = baseline value x factor of the meter (so the saved share is a known number)
const FACTOR = { e1: 0.9, e2: 0.85, g1: 0.8, g2: 0.9, p1: 0.75, w1: 1 };
const kwhRate = (ym) => (ym >= '2026-07' ? 0.066 : ym >= '2026-01' ? 0.06 : 0.055);
const gasRate = (ym) => (ym >= '2026-07' ? 0.9 : ym >= '2026-01' ? 0.8 : 0.75);
const propPrice = (ym) => (ym >= '2026-07' ? 1.9 : ym >= '2026-01' ? 1.8 : 1.7);
const DEMAND_RATE = 6.0;
const FAC_RATE = 2.5;
// E1 actual kW in contract months: baseline kW minus 10, but from 2026-08 the kW is baseline plus 20 (the demand change)
const e1kwActual = (ym) => (ym >= '2026-08' ? BASE.e1kw(ym) + 20 : BASE.e1kw(ym) - 10);
// the Billed kW of E1 is 10 percent above the Actual kW from 2026-07 (so the kW basis rule is tested: savings read Actual kW)
const e1kwBilled = (ym) => (ym >= '2026-07' ? money(e1kwActual(ym) * 1.1) : e1kwActual(ym));

function electricBill(tag, ym, share, planted) {
  const contract = ym >= '2026-01';
  const kwh = Math.round(BASE.e1kwh(ym) * share * (contract ? FACTOR[tag] : 1));
  const kw = contract ? e1kwActual(ym) * share : BASE.e1kw(ym) * share;
  const billed = contract && ym >= '2026-07' ? money(kw * 1.1) : money(kw);
  const rate = kwhRate(ym);
  const b = Object.assign({ id: 'r' + tag + ym, commodity: 'Electric', kwh, kwhCost: money(kwh * rate), demandKW: money(kw), billedKW: billed, facKW: money(kw),
    demandCharge: money(billed * DEMAND_RATE), facilitiesCharge: money(kw * FAC_RATE), customerCharge: 100, utilityCompany: 'Test Power Co', accountNumber: '1000001' }, span(ym));
  b.totalCost = money(b.kwhCost + b.demandCharge + b.facilitiesCharge + b.customerCharge);
  if (planted && planted.estimated === ym) b.estimated = true;
  return b;
}
function gasBill(tag, ym, share) {
  const contract = ym >= '2026-01';
  const therms = Math.round(BASE.g1(ym) * share * (contract ? FACTOR[tag] : 1));
  const gasCharge = money(therms * gasRate(ym));
  return Object.assign({ id: 'r' + tag + ym, commodity: 'Gas', therms, gasCharge, customerCharge: 20, totalCost: money(gasCharge + 20), utilityCompany: 'Test Gas Co', accountNumber: '1000002' }, span(ym));
}
// Propane bills are DELIVERIES (start = end = the delivery date, the 1st of the month). The gallons of the delivery of month M are the
// use of the month before M (the site spreads a delivery over the days since the previous one, weighted by HDD: M-PRO, computations/
// normalization.js normalizePropaneDeliveries). So the use of calendar month pm sits on the delivery of the 1st of the next month.
const prevYm = (ym) => { const y = +ym.slice(0, 4), m = +ym.slice(5, 7); return m === 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0'); };
function propaneBill(ym) {
  const pm = prevYm(ym); // the month the delivery pays for
  const gal = Math.round(BASE.p1(pm) * (pm >= '2026-01' ? FACTOR.p1 : 1));
  return { id: 'rp1' + ym, commodity: 'Propane', start: ym + '-01', end: ym + '-01', numberOfDays: '1', gallonsDelivered: gal, unitPrice: propPrice(ym).toFixed(4), totalCost: money(gal * propPrice(ym)), utilityCompany: 'Test Propane Co', accountNumber: '1000003' };
}
function waterBill(ym) {
  const usage = BASE.w1(ym);
  const charge = money((usage / 1000) * 8);
  return Object.assign({ id: 'rw1' + ym, commodity: 'Water', waterUsage: usage, waterCharge: charge, totalCost: money(charge + 5), utilityCompany: 'Test Water Co', accountNumber: '1000004' }, span(ym));
}
function meter(id, commodity, unit, provider, bills) {
  return { id, commodity, provider, account: '100000' + id.length, meter: '', maddr: '1 Test Street', billUnit: unit, displayUnit: unit, inclusive: true, bills,
    baseline: { start: BASELINE[0], end: BASELINE[11], months: BASELINE.slice(), reg: null, overrides: {} } };
}

const PLANTED = { estimatedMeter: 'mTpElec2', estimatedYm: '2026-03', missingMeter: 'mTpGas2', missingYm: '2026-05', rateChangeYm: '2026-07', demandChangeYm: '2026-08' };

function utilityLayer(out, opts) {
  const bills = {
    e1: MONTHS.map((ym) => electricBill('e1', ym, 1)),
    e2: MONTHS.map((ym) => electricBill('e2', ym, 0.4, { estimated: PLANTED.estimatedYm })).map((b) => (b.start.slice(0, 7) === PLANTED.estimatedYm ? Object.assign(b, { estimated: true }) : b)),
    g1: MONTHS.map((ym) => gasBill('g1', ym, 1)),
    g2: MONTHS.filter((ym) => (opts && opts.fillMissingBill) || ym !== PLANTED.missingYm).map((ym) => gasBill('g2', ym, 0.5)),
    p1: ["2024-12"].concat(MONTHS).map(propaneBill), // 2024-12-01 is the orphan first delivery (the site spreads a first delivery backwards)
    w1: MONTHS.map(waterBill),
  };
  // E2 kW: share 0.4 of E1 kW (kW is not scaled by FACTOR above because FACTOR applies to kWh only)
  const util = { buildings: [
    { id: 'bTpOne', name: 'Test Building 1', addr: '1 Test Street, Testville, TS 66000', zip: ZIP, sqft: 50000, meters: [
      meter('mTpElec1', 'Electric', 'kWh', 'Test Power Co', bills.e1), meter('mTpGas1', 'Gas', 'Therms', 'Test Gas Co', bills.g1),
      meter('mTpProp1', 'Propane', 'Gallons', 'Test Propane Co', bills.p1), meter('mTpWater1', 'Water', 'Gallons', 'Test Water Co', bills.w1) ] },
    { id: 'bTpTwo', name: 'Test Building 2', addr: '2 Test Street, Testville, TS 66000', zip: ZIP, sqft: 20000, meters: [
      meter('mTpElec2', 'Electric', 'kWh', 'Test Power Co', bills.e2), meter('mTpGas2', 'Gas', 'Therms', 'Test Gas Co', bills.g2) ] },
  ] };
  out['en_utility_' + CUSTOMER_ID] = util;
  const wx = [];
  for (let y = 2024; y <= 2026; y++) for (let m = 1; m <= 12; m++) wx.push({ ym: y + '-' + String(m).padStart(2, '0'), hdd: HDD[m - 1], cdd: CDD[m - 1], avgTemp: 50 });
  out['en_wdd_' + ZIP] = wx;
}

// One selected Energy Savings measure: its dollars are the quarterly TARGETS of the reports (app/report-engine.js: targets come from measures only).
function measuresLayer(proj) {
  proj.savingsData = { blRates: {}, measures: [{ id: 'mTpMsr1', selected: true, msrNum: '1', bldgId: 'bTpOne', desc: 'Test measure 1', notes: '', sqft: 50000, rateSource: 'manual',
    costLines: [{ id: 'cl1', kind: 'thirdParty', label: 'Test controls upgrade', vendor: 'Test Vendor', amount: 12000, hours: null, quoteNumber: 'TQ-1', quoteDate: '2026-01-15', validUntil: '2099-12-31', lifeYears: 15 }],
    kwh: Array(12).fill(1000), kw: Array(12).fill(0), gas: Array(12).fill(100), propane: Array(12).fill(0),
    rates: { kwSummer: 0, kwWinter: 0, kwhSummer: 0.1, kwhWinter: 0.08, thermRate: 0.8, gallonRate: 0 }, totalDollar: 0 }] };
}

function buildTestProject(opts) {
  opts = opts || {};
  const out = seed.buildBackup();
  const proj = out.en_projects[0];
  Object.assign(proj, { name: 'Test Project', client: 'Test Client', addr: '1 Test Street, Testville, TS 66000', zip: ZIP, customerId: CUSTOMER_ID,
    contacts: [{ name: 'Test Contact', role: 'Owner', email: 'contact@example.test', phone: '555-0100' }],
    scope: { buildingIds: ['bTpOne', 'bTpTwo'], meterExcludeIds: [] }, calcCommodities: ['Electric', 'Gas', 'Propane'], shownCommodities: ['Electric', 'Gas', 'Propane', 'Water'] });
  if (!opts.noMeasures) measuresLayer(proj); // noMeasures: a project with no Energy Savings measure has no target
  out.en_projects = [proj];
  out.en_customers = [{ id: CUSTOMER_ID, name: 'Test Client' }];
  ['en_utility_' + seed.CUST.B, 'en_utility_' + seed.CUST.C].forEach((k) => delete out[k]);
  utilityLayer(out, opts); // opts.fillMissingBill: the planted missing bill (G2 2026-05) is present, so every quarter can be made
  return out;
}

module.exports = { buildTestProject, PROJECT_ID, CUSTOMER_ID, MONTHS, BASELINE, CONTRACT, PLANTED, ZIP };

if (require.main === module) {
  const i = process.argv.indexOf('--out');
  const target = i > 0 ? process.argv[i + 1] : null;
  const json = JSON.stringify(buildTestProject(), null, 1);
  if (target) fs.writeFileSync(target, json);
  else process.stdout.write(json);
}
