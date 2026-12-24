// Test: the card "Service Proposal Measures" says why an option has no estimate (2026-12-24). SYNTHETIC data, real code of app/energy-savings.js and computations/project-savings.js.
// Run: node tools/test-proposal-measures-missing-2026-12-24.js   (exit 0 = all pass)
// Before: an option with a building without utility bills showed "$0", its monthly table counted only a part of the buildings with no word about it, its Excel file could be saved,
// and an option with no monthly table showed nothing at all.
const vm = require('vm'),
  fs = require('fs'),
  path = require('path'),
  assert = require('assert');
const ROOT = path.join(__dirname, '..');
const { loadSavingsOwners } = require('./savings-sandbox.js');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const ok = (m) => console.log('PASS ' + m);
const toasts = [];
const sb = {
  console, Math, JSON, Object, Array, String, Number, isFinite, parseFloat, parseInt, Date, window: {},
  document: { getElementById: () => ({}), createElement: () => ({ style: {} }), head: { appendChild() {} }, addEventListener() {}, readyState: 'complete', body: { appendChild() {} } },
  showToast: (text) => toasts.push(text),
};
vm.createContext(sb);
['lib/formatting.js', 'computations/physics.js', 'computations/fan-savings.js', 'app/ecm-calculators.js', 'computations/cost-lines.js', 'computations/measure-savings.js'].forEach((f) => vm.runInContext(read(f), sb, { filename: f }));
loadSavingsOwners(sb, vm, ROOT);
const source = read('app/energy-savings.js');
const cut = (name) => {
  const start = source.search(new RegExp('^(async )?function ' + name + '\\(', 'm'));
  assert.ok(start >= 0, 'not found: ' + name);
  return source.slice(start, source.indexOf('\n}\n', start) + 3);
};
vm.runInContext(['_svProposalMeasuresHtml', 'svDownloadMonthlySavings', 'svMonthlyEstimatedSavings', 'svMonthlyEstimate'].map(cut).join('\n'), sb, { filename: 'app/energy-savings.js (cut)' });
// The readers of other owners: the formula views and the table are not under test.
vm.runInContext(
  `
  function calcTraceHtml() { return ''; }
  function svMeasureTrace() { return {}; }
  function svOptionTrace() { return {}; }
  function svMonthlyFormulaHtml() { return ''; }
  function svMonthlyTableHtml(T, title) { return '<h4>' + title + '</h4>'; }
  function _pricingUtilityBuildingId(p, name) { return name; }
  function buildingAnnualMonths(p, name) { return _use[name] || null; }
  function _pricingGetEstimate() { return {}; }
  function _pricingComputeSummaryData() { return _summary; }
  function getProjSavings() { return _savings; }
`,
  sb,
);

// 1. The roll-up names the buildings that keep the option without an estimate, one sentence for each reason.
const item = (building, over) => Object.assign({ key: 'k', label: 'Measure', building, price: 100, claimed: true, exempt: false, hasData: true, bldOk: true, unitCost: { elec: 0.1, gas: 1 }, useLabel: '2025', gap: null,
  ms: { likely: { kwh: 1200, therms: 0, byUse: { cool: 1200 }, baseByUse: { cool: 12000 } } }, kwh: { likely: 1200 }, therms: { likely: 0 }, usd: { likely: 120 } }, over);
const noBills = (building) => item(building, { hasData: false, bldOk: false, unitCost: null, useLabel: null, gap: 'no utility bills in the site', ms: null });
sb._items = [item('Alpha Hall'), noBills('Beta Hall'), noBills('Gamma Hall'), { co2: true, building: 'Alpha Hall', hasData: false, gap: 'no floor area in Utility Data' }];
const partial = vm.runInContext('psRollUp(_items, {})', sb);
assert.strictEqual(partial.complete, false);
assert.strictEqual(partial.display, null);
const words = vm.runInContext('psMissingText', sb)(partial.missing);
assert.strictEqual(words, '1 building has no floor area in Utility Data: Alpha Hall. 2 buildings have no utility bills in the site: Beta Hall, Gamma Hall.');
assert.strictEqual(vm.runInContext('psMissingText([])', sb), '');
sb._items = [item('Alpha Hall')];
const whole = vm.runInContext('psRollUp(_items, {})', sb);
assert.strictEqual(whole.complete, true);
assert.strictEqual(JSON.stringify(whole.missing), '[]');
ok('psRollUp lists the buildings with no estimate and psMissingText says the reason of each');

// 2. The card.
sb._use = { 'Alpha Hall': { label: '2025', kwh: new Array(12).fill(1000), therms: new Array(12).fill(0), cost: new Array(12).fill(100) } };
sb._items = [item('Alpha Hall'), noBills('Beta Hall')];
const recommended = Object.assign(vm.runInContext('psRollUp(_items, {})', sb), { items: sb._items, co2: [] });
const full = Object.assign({}, whole, { items: [item('Alpha Hall')], co2: [] });
sb._summary = { option: { recommended: recommended, 'full-scope': full } };
const measure = Object.assign(item('Alpha Hall'), { options: { recommended: true, fullScope: true } });
sb._savings = { options: { compliance: recommended, recommended: recommended, fullScope: full }, derived: { measures: [measure], optionalSections: [], summaryData: sb._summary } };
const html = vm.runInContext("_svProposalMeasuresHtml('p')", sb);
const text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
assert.ok(!/\$0\b/.test(text), 'an option with no estimate shows a dash, never $0: ' + (text.match(/.{0,60}\$0\b/) || [''])[0]);
assert.ok(text.includes('No estimate yet: Compliance, Recommended. 1 building has no utility bills in the site: Beta Hall.'), text.slice(0, 900));
assert.ok(html.includes('<h4>Monthly Estimated Savings: Recommended (1 of 2 buildings)</h4>'), 'the title says that the table holds a part of the buildings');
assert.ok(html.includes('<h4>Monthly Estimated Savings: Full Scope</h4>'), 'a complete option keeps its title');
assert.ok(!html.includes("svDownloadMonthlySavings('p','recommended')") && html.includes("svDownloadMonthlySavings('p','full-scope')"), 'the Excel file is there only for a complete option');
ok('card: dash, the reason with the building names, the part named in the title, no Excel file of a part');

// 3. No monthly table: the reason, not an empty place.
sb._use = {};
const noTable = vm.runInContext("_svProposalMeasuresHtml('p')", sb).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
assert.ok(noTable.includes('Monthly Estimated Savings: Full Scope. No table: no bill months or no rate for Alpha Hall.'), noTable.slice(0, 900));
ok('no monthly table: the card says why');

// 4. The Excel file of an option with missing buildings is refused with the reason.
sb._use = { 'Alpha Hall': { label: '2025', kwh: new Array(12).fill(1000), therms: new Array(12).fill(0), cost: new Array(12).fill(100) } };
vm.runInContext("svDownloadMonthlySavings('p', 'recommended')", sb).then(() => {
  assert.deepStrictEqual(toasts, ['No file: this option has no complete estimate. 1 building has no utility bills in the site: Beta Hall.']);
  ok('Excel file of a part: refused with the reason');
}).catch((e) => { console.error('FAIL ' + (e.stack || e)); process.exit(1); });
