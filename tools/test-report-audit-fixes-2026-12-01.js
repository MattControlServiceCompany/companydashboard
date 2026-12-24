// tools/test-report-audit-fixes-2026-12-01.js - the site audit of 2026-12-01 (report and page defects). SYNTHETIC data only.
// Run: node tools/test-report-audit-fixes-2026-12-01.js   Exit 1 on any FAIL.
// Checks:
//  1  the Year-to-Date Monthly Trend of a presented quarterly report stops at the quarter end, adds no adjustment row, names no wrong quarter,
//     and its month rows add to the presented total; the cost cells are the printed monthly cost
//  2  the percent-saved basis of a presented report is the baseline cost the table prints (rptApplyPrintedToData sets pctBase)
//  3  one building count (_rptBuildingCounts) for the cover and the observations page; printed cover figures win
//  4  the presented-figures line has no judgment word ("slightly")
//  5  getProjectBuildingCounts.withBaselineMeters counts only buildings with a meter in the baseline
//  6  static checks: dashboard total = owner total, energy graphics basis labels, Generate Preview reason, approved-changes page rule
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { fnSource } = require('./bill-flags-sandbox.js');
const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let fails = 0;
const ok = (m) => console.log('  ok   ' + m);
const fail = (m) => {
  fails++;
  console.log('  FAIL ' + m);
};
const check = (c, m) => (c ? ok(m) : fail(m));

const store = {};
const ctx = {
  console: { log() {}, warn() {}, error() {} },
  sget: (k, d) => (store[k] !== undefined ? JSON.parse(JSON.stringify(store[k])) : d),
  sset: (k, v) => {
    store[k] = JSON.parse(JSON.stringify(v));
  },
  _escHtml: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;'),
  getUDBldgs: () => [],
  projects: [],
  isBaselineExcluded: () => false,
  isCalcCommodity: () => true,
  DELIVERY_COMMODITIES: new Set(['Propane']),
};
ctx.window = ctx;
vm.createContext(ctx);
['lib/formatting.js', 'computations/savings.js', 'app/report-printed.js', 'app/presented-savings.js'].forEach((f) => {
  try {
    vm.runInContext(read(f), ctx, { filename: f });
  } catch (e) {
    fail('load ' + f + ': ' + e.message);
  }
});
const RE = 'app/report-engine.js';
[
  '_rptYtdQuarterGroups',
  '_rptYtdPrintedCost',
  'rptPageYearToDate',
  '_rptMonthsShown',
  '_rptMeasuredTotal',
  '_rptQuarterLabel',
  '_rptQSavTd',
  '_rptQProjectSavTd',
  '_rptSumOfMonths',
  '_rptQMonthSpan',
  '_rptQSavCls',
  '_rptCostHeads',
  '_rptPresentedFact',
  '_rptPluralize',
  '_rptBuildingCounts',
  '_rptResultOf',
  '_rptUnpresentedQuarter',
  '_rptNoTarget',
  '_rptResultKind',
  '_rptBuildingTarget',
  '_rptUnpresentedPeriod',
  '_rptFullYear',
  '_rptPeriodName',
  '_rptPeriodTarget',
  '_rptSavingsContract',
  '_rptHasContract',
  '_rptNotBilled',
  '_rptCostWords',
  '_rptNoContractCost',
  '_rptEnergyUseLine',
  '_rptQSavingsFormula',
  '_rptQMonthYear',
  '_rptQMonthName',
].forEach((n) => {
  try {
    vm.runInContext(fnSource(RE, n), ctx);
  } catch (e) {
    fail('cut ' + n + ': ' + e.message);
  }
});
// rptPage returns the body so the test reads the table; the month map is a fixture (one building, Jan to Nov 2026).
vm.runInContext(
  [
    'function rptPage(n, title, body){ return body; }',
    'var SAV = { "2026-01": 3000, "2026-02": 3500, "2026-03": 4363.66, "2026-04": 2000, "2026-05": 4487, "2026-06": 12293, "2026-07": 8498, "2026-08": -5877, "2026-09": -10404, "2026-10": -47, "2026-11": 595 };',
    'function _rptBuildingMonthMap(b){ var o = {}; Object.keys(SAV).forEach(function(ym){ o[ym] = { bl: 40000, cur: 40000 - SAV[ym], sav: SAV[ym], trueSav: SAV[ym] }; }); return o; }',
  ].join('\n'),
  ctx,
);

// ---- presented records: Q1 9,056 and Q2 17,892, with the printed monthly cost of each ----
const printedQ1 = {
  'monthly cost|Portfolio||2026-01|baseline_cost': 50617,
  'monthly cost|Portfolio||2026-02|baseline_cost': 48143,
  'monthly cost|Portfolio||2026-03|baseline_cost': 37729,
  'monthly cost|Portfolio||Total|baseline_cost': 136488,
  'monthly cost|Portfolio||2026-01|actual_cost': 52323,
  'monthly cost|Portfolio||2026-02|actual_cost': 39410,
  'monthly cost|Portfolio||2026-03|actual_cost': 31974,
  'monthly cost|Portfolio||Total|actual_cost': 123708,
  'cover|Portfolio|||buildings_exceeding': 3,
  'cover|Portfolio|||buildings_total': 7,
};
const printedQ2 = {
  'monthly cost|Portfolio||2026-04|baseline_cost': 34439,
  'monthly cost|Portfolio||2026-05|baseline_cost': 34887,
  'monthly cost|Portfolio||2026-06|baseline_cost': 46749,
  'monthly cost|Portfolio||2026-04|actual_cost': 32406,
  'monthly cost|Portfolio||2026-05|actual_cost': 29817,
  'monthly cost|Portfolio||2026-06|actual_cost': 40273,
};
store.en_presented_savings = [
  { projectId: 7, periodStart: '2026-01', periodEnd: '2026-03', presentedAt: '2026-05-11T17:00:00.000Z', documentName: 'Q1', totalDollars: 9056, buildings: { b1: { dollars: 9056 } }, printed: printedQ1 },
  { projectId: 7, periodStart: '2026-04', periodEnd: '2026-06', presentedAt: '2026-09-11T17:00:00.000Z', documentName: 'Q2', totalDollars: 17892, buildings: { b1: { dollars: 17892 } }, printed: printedQ2 },
];
const ytd = (quarter) => {
  const d = {
    project: { id: 7 },
    period: { type: 'quarterly', quarter, year: 2026, yearMonths: quarter === 1 ? ['2026-01', '2026-02', '2026-03'] : ['2026-04', '2026-05', '2026-06'], lastYm: quarter === 1 ? '2026-03' : '2026-06' },
    buildings: [{ id: 'b1' }],
    printed: null,
  };
  d.printed = ctx.getPresentedPrintedMap(7, d.period.yearMonths);
  ctx.__d = d;
  return vm.runInContext('rptPageYearToDate(1, __d)', ctx);
};
const cells = (html) => (html.match(/<tr[\s\S]*?<\/tr>/g) || []).map((r) => r.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'));

// ---- 1: Year-to-Date Monthly Trend, Q1 report ----
const q1 = ytd(1);
const q1rows = cells(q1);
check(!/Apr 2026|May 2026|Jun 2026|Jul 2026|Nov 2026/.test(q1), '1: a Q1 report shows no month after March');
check(/Jan 2026/.test(q1) && /Feb 2026/.test(q1) && /Mar 2026/.test(q1), '1: a Q1 report shows January, February and March');
check(!/Presented quarters|figures locked|not billed/.test(q1), '1: no adjustment row and no "not billed" row for a presented quarter');
const q1total = q1rows.filter((r) => /Total/.test(r))[0] || '';
check(/\$136,488/.test(q1total) && /\$123,708/.test(q1total), '1: the Q1 total row prints the presented baseline and actual cost: ' + q1total);
check(!/Savings \$/.test(q1), '1: the Q1 page has no Savings column (the presented document printed none: Month, Baseline Cost, Actual Cost)');
check(/\$50,617/.test(q1) && /\$52,323/.test(q1), '1: the Jan cost cells are the printed $50,617 and $52,323');
check(/\$136,488/.test(q1total) && /\$123,708/.test(q1total), '1: the cost totals are the printed $136,488 and $123,708: ' + q1total);

// ---- 1: Q2 report: January to June, each quarter at its presented figure, no adjustment row ----
const q2 = ytd(2);
const q2rows = cells(q2);
check(!/Jul 2026|Aug 2026|Sep 2026|Oct 2026|Nov 2026/.test(q2), '1: a Q2 report shows no month after June');
check(!/Presented quarters|figures locked|not billed/.test(q2), '1: Q2 report has no adjustment row and no "not billed" row');
const q2total = q2rows.filter((r) => /Total/.test(r))[0] || '';
check(/\$26,948/.test(q2total), '1: the Q2 total is $9,056 + $17,892 = $26,948: ' + q2total);
const q2months = q2rows.filter((r) => /^\|(Jan|Feb|Mar|Apr|May|Jun) 2026/.test(r)).map((r) => Number(((r.split('|')[4] || '').replace(/[^0-9-]/g, '')) || 0));
check(q2months.length === 6 && q2months.reduce((a, b) => a + b, 0) === 26948, '1: the six month rows add to $26,948: ' + JSON.stringify(q2months));
check(/\$34,439/.test(q2) && /\$50,617/.test(q2), '1: Q1 months in the Q2 report use the Q1 printed cost, Q2 months the Q2 printed cost');

// ---- 2: the percent basis of a presented report ----
const dp = {
  printed: printedQ1,
  period: { quarter: 1 },
  project: {},
  contract: { quarterlyTargets: [0, 0, 0, 0] },
  pollution: { pollutants: {}, equivalents: {}, inputs: {} },
  totals: { blCost: 129685, pctBase: 129685, savings: 0 },
  buildings: [{ id: 'b1', blCost: 100, pctBase: 100, electric: {}, gas: {}, propane: {}, eui: {} }],
};
printedQ1['building table|Total Portfolio|||baseline_cost'] = 136488;
printedQ1['building table|b1|||baseline_cost'] = 136488;
ctx.__dp = dp;
vm.runInContext('rptApplyPrintedToData(__dp)', ctx);
check(dp.totals.pctBase === 136488 && dp.totals.pctBase === dp.totals.blCost, '2: the percent basis equals the printed table baseline ($136,488, not $129,685): ' + dp.totals.pctBase);
check(dp.buildings[0].pctBase === dp.buildings[0].blCost, '2: a building percent basis equals its printed baseline cost');

// ---- 3: one building count ----
ctx.__c1 = { printed: printedQ1, buildings: new Array(6).fill({ status: 'on_track' }) };
const c1 = vm.runInContext('_rptBuildingCounts(__c1)', ctx);
check(c1.onTrack === 3 && c1.total === 7, '3: a presented report counts its printed cover figures (3 of 7): ' + JSON.stringify(c1));
ctx.__c2 = { printed: null, buildings: [{ status: 'on_track' }, { status: 'on_track' }, { status: 'below_target' }], period: { type: 'annual' }, contract: {}, totals: {} };
vm.runInContext('var _rptResultKind = function(){ return { key: "met" }; };', ctx);
const c2 = vm.runInContext('_rptBuildingCounts(__c2)', ctx);
check(c2.total === 3, '3: a report not presented counts the buildings in the report: ' + JSON.stringify(c2));
const eng = read(RE);
check(/const _bCounts = _rptBuildingCounts\(d\)/.test(eng) && /const _obsCounts = _rptBuildingCounts\(d\)/.test(eng), '3: the cover and the observations page read _rptBuildingCounts');

// ---- 4: no judgment word ----
const line = ctx._rptPresentedLineHTML('Presented to client on May 11, 2026. Figures are locked; monthly detail is recalculated and may differ slightly.');
check(!/slight/i.test(line) && /can differ from the presented figures/.test(line), '4: the presented line states the fact: ' + line.replace(/<[^>]+>/g, ''));

// ---- 5: buildings with a meter in the baseline ----
const bctx = { console, sget: (k, d) => d, _resolveCustomerId: () => 'c1' };
vm.createContext(bctx);
const bldgs = [
  { id: 'a', name: 'A', meters: [{ id: 'ma', commodity: 'Electric' }] },
  { id: 'b', name: 'B', meters: [{ id: 'mb', commodity: 'Electric' }] },
  { id: 'c', name: 'C', meters: [] },
];
Object.assign(bctx, { getUDBldgs: () => bldgs, isUnmatchedSentinelBldg: () => false, isCalcCommodity: () => true, isBaselineExcluded: (pid, id) => id === 'mb' });
vm.runInContext(['getIncludedBldgs', 'getProjectBuildingCounts'].map((n) => fnSource('app/utility-data.js', n)).join('\n'), bctx);
const bc = vm.runInContext('getProjectBuildingCounts(1)', bctx);
check(bc.listed === 3 && bc.inBaseline === 2 && bc.withBaselineMeters === 1, '5: listed 3, inBaseline 2 (a building with no meter yet), withBaselineMeters 1: ' + JSON.stringify(bc));

// ---- 6: static checks ----
const core = read('app/core.js');
check(/bpOwnerTotal = periodOwner.measured;/.test(core), '6: the Dashboard Building Performance total is the owner total (billableSavingsWithPresented measured)');
check(/const _curNone = useNormalized && !savPeriodYMs\.length/.test(core), '6: Current $ shows a dash when no savings month exists yet');
check(/getBuildingAllBillsCost\(projId, b\)/.test(core), '6: the header and the rows read the one all-bills cost');
const gfx = read('app/graphics-setpoints.js');
check(/billed basis: /.test(gfx) && /Commodity cards/.test(gfx) && /: the savings of each commodity, month by month/.test(gfx), '6: Energy Graphics names both bases');
const prev = read('app/report-preview.js');
check(/withBaselineMeters === 0/.test(prev) && /rptV2BlockedMsg/.test(prev.slice(prev.indexOf('config.buildingIds.length'), prev.indexOf('config.buildingIds.length') + 900)), '6: Generate Preview with no building shows the reason in the dialog');
check(/function _rptNoApprovedText/.test(eng) && /!changes\.length && d && d\.period && \(d\.period\.type === 'quarterly' \|\| !d\.printed\)/.test(eng), '6: a report with no approved change prints the statement, not empty tables');
check(/_manyBldgs/.test(eng), '6: many-building Financial Summary keeps the status on one line');

console.log(fails ? '\nFAILED: ' + fails : '\nALL PASSED');
process.exit(fails ? 1 : 0);
