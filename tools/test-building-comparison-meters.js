// The building comparison table is about energy USE: a meter that is not in the savings baseline still counts for use and cost,
// and never counts for Savings %. Synthetic building only.
// Run: node tools/test-building-comparison-meters.js
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'app/utility-data.js'), 'utf8');
const from = src.indexOf('function renderBldgComparisonPanel('), to = src.indexOf('  // ── Normalise to 0–100 per axis', from);
if (from < 0 || to < 0) { console.log('FAIL: renderBldgComparisonPanel not found'); process.exit(1); }
const excluded = new Set(['m2', 'm3']);
const savingsAsked = [];
const month = (n) => '2026-' + String(n).padStart(2, '0');
const rows = Array.from({ length: 12 }, (_, i) => ({ ym: month(i + 1), usage: 1000, cost: 100 }));
const ctx = vm.createContext({
  isBaselineExcluded: (pid, id) => excluded.has(id),
  getNormRows: () => rows, getWeatherForBuilding: () => ({ byYm: {} }), billMonth: (b) => b.ym,
  _parseISO: (s) => new Date(s), parseBillNumberOrZero: (v) => Number(v) || 0, eaLoadFactor: (k, kw, h) => k / (kw * h),
  computeKBtu: (kwh, therms) => kwh * 3.412 + therms * 100, computePeriodEUI: (kbtu, n, sqft) => (kbtu * 12) / n / sqft,
  isCalcCommodity: () => true, getProjectCostBasis: () => ({}), getMeterBaselineMonths: () => ({ byMo: Array.from({ length: 12 }, () => ({ cost: 200 })) }),
  getMeterSavings: (m) => { savingsAsked.push(m.id); return { byYM: { '2026-01': 60 } }; },
  billableSavingsWithPresented: (pid, yms, by) => ({ byBldg: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, Object.values(v).reduce((a, c) => a + c, 0)])) }),
  sget: () => [], energyStarEstimate: () => ({ kind: 'none' }),
});
vm.runInContext(src.slice(from, to) + '  return rawMetrics;\n}', ctx);
const bl = { months: [1, 2, 3] };
const meter = (id, commodity) => ({ id, commodity, bills: [{ start: '2026-01-01', ym: '2026-01' }], baseline: bl });
let fail = 0;
const near = (got, want, text) => { if (!(Math.abs(got - want) < 1e-9)) { fail++; console.log('FAIL: ' + text + ': ' + got + ', not ' + want); } };
const run = (meters) => ctx.renderBldgComparisonPanel({}, [{ id: 'b', name: 'Test Building 1', sqft: 10000, meters }], 'Test', 'p')[0];

// one meter in the baseline, two not: use and cost of all three, savings of the first only
const r = run([meter('m1', 'Electric'), meter('m2', 'Electric'), meter('m3', 'Gas')]);
near(r.eui, (24000 * 3.412 + 12000 * 100) / 10000, 'energy use intensity counts every meter');
near(r.costPerSqft, 3600 / 10000, 'cost per square foot counts every meter');
near(r.savingsPct, (60 / 2400) * 100, 'savings percent counts only the meter of the baseline');
if (savingsAsked.join() !== 'm1') { fail++; console.log('FAIL: savings read for ' + savingsAsked.join()); }
// every meter outside the baseline: the building still shows its use, and no savings
const none = run([meter('m2', 'Electric')]);
near(none.eui, (12000 * 3.412) / 10000, 'a building with no meter in the baseline still shows its use');
if (none.savingsPct !== null) { fail++; console.log('FAIL: savings percent must be empty'); }
console.log(fail ? fail + ' FAILED' : 'PASSED: building comparison counts every meter for use, only baseline meters for savings');
process.exit(fail ? 1 : 0);
