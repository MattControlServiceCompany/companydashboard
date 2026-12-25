// Unit test (2026-12-23): a quarterly report prints "Savings billed to date", the sum of the quarters of the year. A bill missing in an EARLIER
// quarter makes that figure incomplete, so the report is blocked like the quarter itself (reportMissingInputs, computations/report-data.js), and
// the Generate Report dialog names the month and meter. A quarter with a presented record is settled and never blocks.
// Uses the REAL getReportCoverage and reportMissingInputs; only the project data and the presented lookup are stubs. SYNTHETIC data only.
// Run: node tools/test-report-to-date-coverage-2026-12-23.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const sb = { console, Set, Map, WeakMap, Date, Math, Number, String, Array, Object, JSON, RegExp, parseInt, parseFloat };
sb.window = sb;
sb.DELIVERY_COMMODITIES = new Set(['Propane']);
const ctx = vm.createContext(sb);
const ud = fs.readFileSync(path.join(REPO, 'app/utility-data.js'), 'utf8');
['_fixISO', '_parseISO', 'calcDays'].forEach((n) => {
  const i = ud.indexOf('function ' + n + '(');
  new vm.Script(ud.slice(i, ud.indexOf('\n}', i) + 2)).runInContext(ctx);
});
['lib/date-helpers.js', 'computations/normalization.js', 'computations/report-data.js'].forEach((f) =>
  new vm.Script(fs.readFileSync(path.join(REPO, f), 'utf8'), { filename: f }).runInContext(ctx),
);
// The month words come from computations/savings.js weatherWaitingLabel: load just that function.
const sv = fs.readFileSync(path.join(REPO, 'computations/savings.js'), 'utf8');
{ const i = sv.indexOf('function weatherWaitingLabel('); new vm.Script(sv.slice(i, sv.indexOf('\n}', i) + 2)).runInContext(ctx); }
let fail = 0;
const eq = (name, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b)));
};
const baseline = { months: ['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'] };
const monthBills = (months) => months.map((ym) => ({ start: ym + '-01', end: ym + '-28' }));
const ALL = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'];
let presented = []; // the presented lookup stub: [{ months: [...] }]
sb.getUDBldgs = () => [
  { id: 'b1', name: 'Test Building 1', meters: [{ id: 'e1', commodity: 'Electric', baseline, bills: monthBills(ALL) }, { id: 'g1', commodity: 'Gas', baseline, bills: monthBills(ALL) }] },
  { id: 'b2', name: 'Test Building 2', meters: [{ id: 'g2', commodity: 'Gas', baseline, bills: monthBills(ALL.filter((ym) => ym !== '2026-05')) }] },
];
sb._rptMeterEligible = () => '';
sb._presentedApplied = (proj, yms) => presented.filter((a) => a.months.every((m) => yms.indexOf(m) >= 0));
sb.getWeatherForBuilding = () => ({ byYm: Object.assign({}, ...baseline.months.concat(ALL).map((ym) => ({ [ym]: { hdd: 10, cdd: 10 } }))) });
const range = (q) => ctx.reportRequestRange({ quarter: q, year: 2026 });
const gaps = (...args) => (typeof ctx.reportEarlierQuarterGaps === 'function' ? ctx.reportEarlierQuarterGaps(...args) : null); // null before the function exists: every check on it fails
const gate = (q) => { const r = range(q); return ctx.reportMissingInputs('p', [], [], r.startYm, r.endYm); };

console.log('--- the planted gap: Gas Test Building 2, May 2026 (Q2) ---');
eq('Q1 is not blocked (no earlier quarter)', gate(1).ok, true);
eq('Q2 is blocked by its own gap', gate(2).ok, false);
let g3 = gate(3);
eq('Q3 has every bill of its own months', ctx.getReportCoverage('p', null, '2026-07', '2026-09', null).complete, true);
eq('Q3 is blocked: the earlier quarter Q2 has a gap', g3.ok, false);
eq('the earlier gap names the meter and the month', (g3.earlierBills || []).map((x) => x.commodity + ' ' + x.building + ' ' + x.ym), ['Gas Test Building 2 2026-05']);
eq('the line says it in plain words', g3.lines.filter((l) => /earlier quarters/.test(l)).length, 1);
eq('the line names May 2026 and the meter', /Gas Test Building 2 May 2026/.test(g3.lines.join(' ')), true);
eq('Q3 own-period bills are not listed as missing', g3.bills, []);

console.log('--- a presented record settles the earlier quarter ---');
presented = [{ months: ['2026-04', '2026-05', '2026-06'] }];
eq('Q2 presented: Q3 is not blocked', gate(3).ok, true);
presented = [{ months: ['2026-04', '2026-05'] }];
eq('Q2 presented for two months only: Q3 is still blocked', gate(3).ok, false);
presented = [];

console.log('--- a complete project ---');
const full = sb.getUDBldgs;
sb.getUDBldgs = () => full().map((b) => ({ id: b.id, name: b.name, meters: b.meters.map((m) => Object.assign({}, m, { bills: monthBills(ALL) })) }));
eq('no gap: Q3 is not blocked', gate(3).ok, true);
eq('no gap: no earlier line', gate(3).lines, []);
sb.getUDBldgs = full;

console.log('--- other requests ---');
const ann = ctx.reportMissingInputs('p', [], [], '2026-01', '2026-12');
eq('an annual request has no earlier-quarter check of its own', ann.earlierBills || [], []);
eq('a custom range of 3 months that is not a calendar quarter has none', gaps('p', [], [], '2026-05', '2026-07'), []);
eq('Q1 range has none', gaps('p', [], [], '2026-01', '2026-03'), []);
eq('a quarter with no bills at all (before the first bill) is not a gap', (() => { sb.getUDBldgs = () => [{ id: 'b', name: 'B', meters: [{ id: 'e', commodity: 'Electric', baseline, bills: monthBills(['2026-07', '2026-08', '2026-09']) }] }]; return gaps('p', [], [], '2026-07', '2026-09'); })(), []);
sb.getUDBldgs = full;
eq('the meter selection is honoured: only the complete meters selected, no gap', gaps('p', ['e1', 'g1'], [], '2026-07', '2026-09'), []);
eq('the building selection is honoured: only the complete building, no gap', gaps('p', [], ['b1'], '2026-07', '2026-09'), []);

console.log('--- the dialog line: the report builder names the earlier gap ---');
const re = fs.readFileSync(path.join(REPO, 'app/report-engine.js'), 'utf8');
eq('_rptV2RefreshCoverageWarning calls reportEarlierQuarterGaps and earlierQuarterGapsText', /reportEarlierQuarterGaps\(_rptV2ProjId, cfg\.meterIds, cfg\.buildingIds, req\.startYm, req\.endYm\)/.test(re) && /earlierQuarterGapsText\(earlier\)/.test(re), true);

console.log('\n' + (fail ? fail + ' FAILED' : 'All passed'));
process.exit(fail ? 1 : 0);
