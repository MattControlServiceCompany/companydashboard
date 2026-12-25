/**
 * test-report-missing-values.js
 *
 * Energy use intensity page of a report: a value that is not known prints as a dash.
 *  1. A building with no current intensity (no area, or no bills) has no rank and no percent against CBECS, and stands after the others.
 *     It printed rank 1 and "-100.0%" in green.
 *  2. A presented report keeps the order and the values it printed.
 * The real page function runs here with stubs. SYNTHETIC data only. Usage: node tools/test-report-missing-values.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { fnSource } = require('./bill-flags-sandbox.js');
const ROOT = path.join(__dirname, '..');
let failed = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)));
}

const context = {
  console,
  _rptQFloorOn: true,
  _rptPresentedExtraBuildings: () => [],
  _rptPresentedLook: () => false,
  _rptYtdKicker: () => '',
  _rptPV: () => undefined,
  _rptPVn: (d, section, row, commodity, month, column, fallback) => fallback,
  rptPage: (n, title, body) => body,
};
vm.createContext(context);
for (const file of ['lib/formatting.js', 'computations/savings.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context);
vm.runInContext(fnSource('app/report-engine.js', 'rptPageEUI'), context);

const building = (name, sqft, baseline, current) => ({ id: name, name, type: 'Office', sqft, curCost: 1000, eui: { baseline, current, cbecs: 50 } });
const report = (printed) => ({
  printed,
  period: { type: 'annual', year: 2026 },
  contract: {},
  totals: {},
  project: {},
  buildings: [building('Synth No Area', 0, 0, 0), building('Synth High', 1000, 80, 60), building('Synth No Bills', 2000, 70, 0), building('Synth Low', 1000, 40, 45)],
});
// The body rows of table number `index` of the page, as arrays of cell texts (table 0 = the ranking, table 1 = the trend).
function rowsOf(html, index) {
  return html
    .split('<table')[index + 1]
    .split('</table>')[0]
    .split('<tbody>')[1]
    .split('</tr>')
    .map((row) => row.split('</td>').slice(0, -1).map((cell) => cell.replace(/<[^>]*>/g, '').trim()))
    .filter((cells) => cells.length);
}
const pageHtml = (d) => { const page = context.rptPageEUI(5, d); return typeof page === 'string' ? page : page.html; };

const html = pageHtml(report(null));
const ranks = rowsOf(html, 0).map((cells) => [cells[0], cells[1], cells[3], cells[4], cells[5], cells[7]]);
check('ranking: rank, building, area, baseline, current, against CBECS', ranks, [
  ['1', 'Synth Low', '1,000', '40.0', '45.0', '-10.0%'],
  ['2', 'Synth High', '1,000', '80.0', '60.0', '20.0%'],
  ['—', 'Synth No Area', '—', '—', '—', '—'],
  ['—', 'Synth No Bills', '2,000', '70.0', '—', '—'],
]);
check('trend: no change without a current value', rowsOf(html, 1).map((cells) => [cells[0], cells[3]]), [
  ['Synth No Area', '—'],
  ['Synth High', '25.0%'],
  ['Synth No Bills', '—'],
  ['Synth Low', '-12.5%'],
]);
const presented = rowsOf(pageHtml(report({})), 0).map((cells) => [cells[0], cells[1], cells[3], cells[7]]);
check('a presented report prints as before', presented, [
  ['1', 'Synth No Area', '0', '-100.0%'],
  ['2', 'Synth No Bills', '2,000', '-100.0%'],
  ['3', 'Synth Low', '1,000', '-10.0%'],
  ['4', 'Synth High', '1,000', '20.0%'],
]);
console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
process.exit(failed ? 1 : 0);
