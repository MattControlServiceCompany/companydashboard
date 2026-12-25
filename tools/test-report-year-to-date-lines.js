// tools/test-report-year-to-date-lines.js - the Year-to-Date table and the Environmental Impact page of a savings report. SYNTHETIC numbers only.
// Run: node tools/test-report-year-to-date-lines.js
//   1. Each closing line names only the quarters that are in its amount, and the lines add up (rptPageYearToDate).
//   2. A quarterly report prints the months of an earlier, presented quarter as the newest presented report printed them.
//   3. A pollutant with the other sign than CO2 is in its own list, never a positive amount under the wrong heading.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const engine = read('app/report-engine.js');
const savings = read('computations/savings.js');
const grab = (name, source) => {
  const found = source.match(new RegExp('^function ' + name + '\\([\\s\\S]*?^}', 'm'));
  assert.ok(found, name + ' exists');
  return found[0];
};
const PROJECT = 900001;
let records = [];
const ctx = {
  console,
  PRESENTED_SAVINGS_KEY: 'presented',
  sget: () => records,
  // what the test does not look at: page frame, notes, words of the contract
  rptPage: (n, title, body) => body,
  _weatherSplit: (projId, yms) => ({ open: yms, waiting: {} }),
  quarterMissingBills: () => [],
  _rptBuildingMonthMap: (b) => b.months,
  _rptPresentedLook: () => false,
  _rptPresentedLineHTML: () => '',
  _rptHasContract: () => true,
  _rptMeasuredTotal: (d) => Math.round(d.period.yearMonths.reduce((sum, ym) => sum + d.buildings.reduce((s, b) => s + ((b.months[ym] || {}).trueSav || 0), 0), 0)),
  _rptCostHeads: () => ({ bl: 'Baseline', cur: 'Actual', sav: 'Savings' }),
  _rptBilledToDateWords: () => 'Billed to date',
  _rptClientShareName: () => 'Client',
  _rptQMonthSpan: (a, z) => a + '-' + z,
  _rptQSavTd: (v) => '<td>' + Math.round(v) + '</td>',
  _rptQProjectSavTd: (d, v) => '<td>' + Math.round(v) + '</td>',
  _fmtUSD: (v) => String(Math.round(v)),
  _rptPluralize: (n, words) => words,
  _escHtml: String,
  _rptUnpresentedPeriod: () => true,
  _rptUnpresentedQuarter: () => true,
  _rptFullYear: () => false,
  emissionsSourceLine: () => 'EPA',
  EQUIV_SOURCE: 'EPA',
};
vm.createContext(ctx);
vm.runInContext(grab('_rptApportion', read('lib/formatting.js')), ctx);
['_presentedRecordsOf', 'getPresentedRecords', 'presentedMonthRange', 'getPresentedRecordFor', '_presentedApplied', 'presentedPrintedKey', 'getPresentedPrintedValue', 'totalSavingsWithPresented', 'floorQuarterSavings', 'quarterKeyOfYM', 'billableSavingsWithPresented', 'savingsNotBilledWithPresented'].forEach((name) =>
  vm.runInContext(grab(name, savings), ctx),
);
['_rptPV', '_rptPVn'].forEach((name) => vm.runInContext(grab(name, read('app/report-printed.js')), ctx));
['_rptYtdQuarterGroups', '_rptMonthsShown', 'rptPageYearToDate', 'rptPageEnvironmentalImpact'].forEach((name) => vm.runInContext(grab(name, engine), ctx));

const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const rowsOf = (d) => vm.runInContext('rptPageYearToDate', ctx)(1, d).split('<tr').slice(2).map((row) => text('<tr' + row));
// monthly savings of the one building, 2026-01 onward; baseline cost 1000 and actual cost 900 each month
const reportOf = (type, quarter, monthly) => {
  const months = {};
  monthly.forEach((sav, i) => (months['2026-' + String(i + 1).padStart(2, '0')] = { bl: 1000, cur: 900, sav, trueSav: sav }));
  const all = Object.keys(months);
  const own = quarter ? all.slice((quarter - 1) * 3, quarter * 3) : all;
  return { project: { id: PROJECT }, period: { type, quarter, year: 2026, yearMonths: own, lastYm: all[all.length - 1] }, buildings: [{ id: 'b1', months }] };
};
const presented = (quarter, total, printed) => ({
  projectId: PROJECT,
  periodStart: '2026-' + String(quarter * 3 - 2).padStart(2, '0'),
  periodEnd: '2026-' + String(quarter * 3).padStart(2, '0'),
  presentedAt: '2026-0' + (quarter + 5) + '-01T12:00:00.000Z',
  totalDollars: total,
  buildings: { b1: { dollars: total } },
  printed: printed || null,
});
let passed = 0;
const check = (name, run) => {
  run();
  passed++;
  console.log('ok   ' + name);
};

// Q1 measured 300 (presented at 280), Q2 measured 600 (presented at 610), Q3 a loss of 150, Q4 a gain of 90
const Q1 = [100, 100, 100], Q2 = [200, 200, 200], Q3 = [-50, -50, -50], Q4 = [30, 30, 30];

check('A loss in the report quarter: measured, not billed, total, difference and billed name their own quarters', () => {
  records = [presented(1, 280), presented(2, 610)];
  assert.deepStrictEqual(rowsOf(reportOf('quarterly', 3, [].concat(Q1, Q2, Q3))).slice(-5), [
    'Measured Q1+Q2 900',
    'Measured Q3 -150',
    'Total measured, Jan-Sep 9000 8100 750',
    'Difference (measured minus billed), Q1+Q2 10',
    'Billed to date (Q1+Q2, presented to the client) 890',
  ]);
});
check('A gain after a loss quarter: the loss quarter is the one not billed, and the new quarter is not called presented', () => {
  records = [presented(1, 280), presented(2, 610), presented(3, -150)];
  const rows = rowsOf(reportOf('quarterly', 4, [].concat(Q1, Q2, Q3, Q4))).slice(-5);
  assert.deepStrictEqual(rows, [
    'Measured Q1+Q2+Q4 990',
    'Measured Q3 -150',
    'Total measured, Jan-Dec 12000 10800 840',
    'Difference (measured minus billed), Q1+Q2 10',
    'Billed to date (Q1+Q2+Q4) 980',
  ]);
  const last = (row) => Number(row.match(/-?\d+$/)[0]);
  assert.strictEqual(last(rows[2]) - last(rows[1]) - last(rows[3]), last(rows[4]), 'total measured - not billed - difference = billed');
});
check('Two loss quarters are one line; no quarter that has no month in the table is named', () => {
  records = [presented(1, 280), presented(2, 610), presented(3, -150)];
  assert.deepStrictEqual(rowsOf(reportOf('quarterly', 4, [].concat(Q1, Q2, Q3, [-10, -10]))).slice(-5, -3), ['Measured Q1+Q2 900', 'Measured Q3+Q4 -170']);
  const custom = rowsOf(reportOf('custom', null, [].concat(Q1, Q2)));
  assert.deepStrictEqual(custom.slice(-2), ['Difference (measured minus billed), Q1+Q2 10', 'Billed to date (Q1+Q2, presented to the client) 890']);
  assert.ok(!/Q3|Q4/.test(rowsOf(reportOf('custom', null, Q1)).join()), 'January to March names Q1 only');
});
check('A quarterly report prints earlier months as the newest presented report printed them; the live values stay for its own months', () => {
  const cells = { 'quarterly table|quarter|||savings': -147 };
  ['01', '02', '03', '04', '05', '06'].forEach((month, i) => {
    cells['ytd trend|Portfolio||2026-' + month + '|savings'] = 101 + i;
    cells['ytd trend|Portfolio||2026-' + month + '|baseline_cost'] = 1100 + i;
    cells['ytd trend|Portfolio||2026-' + month + '|actual_cost'] = 950 + i;
  });
  ['07', '08', '09'].forEach((month) => {
    cells['monthly cost|Portfolio||2026-' + month + '|baseline_cost'] = 1200;
    cells['monthly cost|Portfolio||2026-' + month + '|actual_cost'] = 1250;
  });
  records = [presented(1, 280, { 'monthly cost|Portfolio||2026-01|baseline_cost': 5 }), presented(2, 610), presented(3, -147, cells)];
  const rows = rowsOf(reportOf('quarterly', 4, [].concat(Q1, Q2, Q3, Q4)));
  assert.deepStrictEqual(rows.slice(0, 12), [
    'Dec 2026 1000 900 30', 'Nov 2026 1000 900 30', 'Oct 2026 1000 900 30',
    'Sep 2026 1200 1250 -49', 'Aug 2026 1200 1250 -49', 'Jul 2026 1200 1250 -49',
    'Jun 2026 1105 955 106', 'May 2026 1104 954 105', 'Apr 2026 1103 953 104', 'Mar 2026 1102 952 103', 'Feb 2026 1101 951 102', 'Jan 2026 1100 950 101',
  ]);
  assert.strictEqual(rowsOf(reportOf('custom', null, [].concat(Q1, Q2, Q3, Q4)))[11], 'Jan 2026 1000 900 100', 'a custom report calculates its own months on every page');
  assert.strictEqual(rowsOf(reportOf('quarterly', 2, [].concat(Q1, Q2)))[5], 'Jan 2026 5 900 100', 'a later report is never the source of an earlier one');
});
check('Pollutants of both signs: two lists, each with its own heading', () => {
  const page = (pollutants) => text(vm.runInContext('rptPageEnvironmentalImpact', ctx)(1, { period: { type: 'annual', label: '2026' }, pollution: { pollutants, equivalents: {} } })).replace(/Real-World.*/, '');
  assert.ok(/Pollutants Avoided 500 total pounds of CO₂ .* 7 total pounds of NOₓ .* Pollutants Added 3 total pounds of SO₂/.test(page({ co2: 500, so2: -3, nox: 7 })), page({ co2: 500, so2: -3, nox: 7 }));
  assert.ok(/Pollutants Added 500 total pounds of CO₂ .* Pollutants Avoided 3 total pounds of SO₂/.test(page({ co2: -500, so2: 3 })));
  assert.ok(!/Pollutants Added/.test(page({ co2: 500, so2: 3, nox: -0.2 })), 'no second list for an amount that prints as 0');
});
check('An error in an earlier quarter or in the emissions is not hidden: collectReportData has no catch that turns it into $0', () => {
  const collect = grab('collectReportData', engine);
  assert.ok(!/quarterlyActuals\[[^\]]*\] = 0/.test(collect), 'no quarter is set to 0');
  assert.ok(!/catch \(e\) \{\s*\/\* pollution/.test(collect), 'the emissions error is not hidden');
});
console.log(passed + ' passed, 0 failed');
