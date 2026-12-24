// Test: the Monthly Estimated Savings of the Service Proposal (backlog e1dfbd12, Matt 2026-12-09; the layout of the reference savings workbook ("Savings" sheet)).
// SYNTHETIC fixture, hand-computed values (no client names). Run: node tools/test-monthly-estimated-savings-2026-12-09.js   (exit 0 = all pass)
// Owners under test: msMonthlySplit (computations/measure-savings.js), psMonthlyTable / psMonthlyDollars / psQuarters (computations/project-savings.js, priced by
// calcMeasureDollars), svMonthlyGrid (app/energy-savings.js), EstimateWorkbookExport.exportMonthlySavings (app/estimate-workbook-export.js).
// ROOT can be set (env SAVINGS_ROOT) to run the same test against another checkout (the fail-first run uses the base commit).
// Fixture: two buildings.
//   Alpha Hall: kWh used by month 100 x 6, 200 x 3 (Jul, Aug, Sep), 100 x 3 (year 1,500); therms used 300 300 200 100 0 0 0 0 0 100 200 300 (year 1,500); cost $1,000 a month; $0.10 per kWh, $0.80 per therm.
//   Beta Hall:  kWh used 100 a month (year 1,200); therms used 200 in Jan to Jun, 0 after (year 1,200); cost $500 a month; $0.20 per kWh, $1.00 per therm.
//   Measure One: Alpha 12,000 kWh + 600 therms; Beta 3,000 kWh + 1,200 therms.   Measure Two: Alpha 6,000 kWh.
//   After the overlap rule: Alpha 17,000 kWh + 600 therms; Beta 3,000 kWh + 1,200 therms.
// Hand values:
//   Alpha Measure One, Jan: kWh 12,000 x 100/1,500 = 800 -> $80; therms 600 x 300/1,500 = 120 -> $96; $176. Jul: kWh 12,000 x 200/1,500 = 1,600 -> $160; therms 0; $160. Year 12,000 x 0.10 + 600 x 0.80 = $1,680.
//   Beta Measure One, Jan: kWh 3,000 x 100/1,200 = 250 -> $50; therms 1,200 x 200/1,200 = 200 -> $200; $250. Year 3,000 x 0.20 + 1,200 x 1.00 = $1,800.
//   Measure One, Jan = 176 + 250 = $426; year $3,480. Measure Two year 6,000 x 0.10 = $600 (Jan 6,000 x 100/1,500 = 400 -> $40).
//   Total, Jan: Alpha 17,000 x 100/1,500 = 1,133.333 kWh -> $113.3333 + $96 = $209.3333; Beta $250; total $459.3333. Year: Alpha 17,000 x 0.10 + 600 x 0.80 = $2,180; Beta $1,800; total $3,980.
//   Overlap = total - measures = 3,980 - (3,480 + 600) = -$100 for the year. Utility cost: Jan $1,500, year $18,000. Projected Jan = 1,500 minus 459.3333 = $1,040.6667. Savings % Jan = 459.3333 / 1,500 = 30.6%. Q1 total = Jan + Feb + Mar.
const vm = require('vm'),
  fs = require('fs'),
  path = require('path'),
  assert = require('assert');
const ROOT = process.env.SAVINGS_ROOT || path.join(__dirname, '..');
const { loadSavingsOwners } = require('./savings-sandbox.js');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let n = 0;
const ok = (m) => {
  n++;
  console.log('PASS ' + m);
};
const near = (a, b, m, tol) => assert.ok(Math.abs(a - b) <= (tol || 1e-6), m + ': ' + a + ' vs ' + b);

const sb = {
  console, Math, JSON, Object, Array, String, Number, isFinite, parseFloat, parseInt, Date, window: {},
  document: { getElementById: () => ({}), createElement: () => ({ style: {} }), head: { appendChild() {} }, addEventListener() {}, readyState: 'complete', body: { appendChild() {} } },
};
vm.createContext(sb);
['computations/physics.js', 'computations/fan-savings.js', 'app/ecm-calculators.js', 'computations/cost-lines.js', 'computations/measure-savings.js'].forEach((f) => vm.runInContext(read(f), sb, { filename: f }));
sb.fanReadUnits = () => ({ units: [], note: '' });
sb.getUDBldg = () => ({ id: 'b', name: 'x', type: '', sqft: 1000 });
sb.sget = () => [];
loadSavingsOwners(sb, vm, ROOT);
sb._escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const es = read('app/energy-savings.js');
const a = es.indexOf('// formula view begin');
const b = es.indexOf('// formula view end');
vm.runInContext(es.slice(a, b), sb, { filename: 'app/energy-savings.js (formula view)' });
const run = (code) => vm.runInContext(code, sb);
const J = (v) => JSON.parse(JSON.stringify(v));

// 1. The split: 12 values, in the share of the use of each month; they add up to the yearly quantity.
const aKwh = [100, 100, 100, 100, 100, 100, 200, 200, 200, 100, 100, 100];
sb._u = aKwh;
const sp = J(run('msMonthlySplit(12000, _u)'));
assert.strictEqual(sp.length, 12);
near(sp[0], 800, 'Jan share');
near(sp[6], 1600, 'Jul share');
near(sp.reduce((x, y) => x + y, 0), 12000, 'the 12 months add up to the yearly kWh', 1e-9);
ok('msMonthlySplit: 800 in Jan, 1,600 in Jul, 12 values add up to 12,000');
assert.deepStrictEqual(J(run('msMonthlySplit(0, [0,0,0,0,0,0,0,0,0,0,0,0])')), new Array(12).fill(0));
assert.strictEqual(run('msMonthlySplit(5, [0,0,0,0,0,0,0,0,0,0,0,0])'), null);
ok('msMonthlySplit: a yearly 0 gives 12 zeros; a quantity with no use gives null (no month to put it in)');

// 2. The table.
const use = {
  'Alpha Hall': { label: '2025', kwh: aKwh, therms: [300, 300, 200, 100, 0, 0, 0, 0, 0, 100, 200, 300], cost: new Array(12).fill(1000) },
  'Beta Hall': { label: '2025', kwh: new Array(12).fill(100), therms: [200, 200, 200, 200, 200, 200, 0, 0, 0, 0, 0, 0], cost: new Array(12).fill(500) },
};
const rate = { 'Alpha Hall': { elec: 0.1, gas: 0.8 }, 'Beta Hall': { elec: 0.2, gas: 1.0 } };
const z = () => ({ likely: 0 });
const it = (label, building, kwh, therms) => ({ key: label, label, building, claimed: true, exempt: false, hasData: true, kwh: { likely: kwh }, therms: { likely: therms }, unitCost: rate[building] });
const est = {
  items: [it('Measure One', 'Alpha Hall', 12000, 600), it('Measure Two', 'Alpha Hall', 6000, 0), it('Measure One', 'Beta Hall', 3000, 1200)],
  co2: [],
  buildings: [
    { building: 'Alpha Hall', hasData: true, kwh: { likely: 17000 }, therms: { likely: 600 }, usd: { likely: 2180 } },
    { building: 'Beta Hall', hasData: true, kwh: { likely: 3000 }, therms: { likely: 1200 }, usd: { likely: 1800 } },
  ],
  total: { usd: { likely: 3980 } },
};
sb._est = est;
sb._use = use;
const T = J(run('psMonthlyTable(_est, function (name) { return _use[name]; })'));
assert.ok(T.complete, 'complete: ' + T.reason);
assert.strictEqual(T.measures.length, 2);
assert.strictEqual(T.measures[0].label, 'Measure One');
near(T.measures[0].usd12[0], 426, 'Measure One, Jan');
near(T.measures[0].total, 3480, 'Measure One, year');
near(T.measures[1].usd12[0], 40, 'Measure Two, Jan');
near(T.measures[1].total, 600, 'Measure Two, year');
ok('measure rows: Measure One Jan $426, year $3,480; Measure Two Jan $40, year $600 (both buildings added)');
const alphaOne = T.lines[0];
near(alphaOne.usd12[0], 176, 'Alpha Measure One Jan');
near(alphaOne.usd12[6], 160, 'Alpha Measure One Jul');
near(alphaOne.kwh12.reduce((x, y) => x + y, 0), 12000, 'Alpha Measure One: monthly kWh add up', 1e-9);
near(alphaOne.therms12.reduce((x, y) => x + y, 0), 600, 'Alpha Measure One: monthly therms add up', 1e-9);
ok('line values: Alpha Measure One Jan $176, Jul $160; the 12 monthly kWh add up to 12,000 and the 12 monthly therms to 600');
near(T.total[0], 459.3333333, 'total Jan', 1e-6);
near(T.annual.total, 3980, 'total year', 1e-9);
near(T.annual.total, T.annual.estimate, 'the 12 months add up to the yearly estimate of the option', 1e-9);
near(T.overlap.reduce((x, y) => x + y, 0), -100, 'overlap year', 1e-9);
near(T.cost[0], 1500, 'cost Jan');
near(T.annual.cost, 18000, 'cost year');
near(T.projected[0], 1040.6666667, 'projected Jan', 1e-6);
near(T.share[0], 0.30622222, 'share Jan', 1e-6);
ok('totals: Jan $459.33, year $3,980 = the yearly estimate; overlap -$100; utility cost Jan $1,500, year $18,000; projected Jan $1,040.67; share Jan 30.6%');
sb._tot = T.total;
const q = J(run('psQuarters(_tot)'));
near(q[0], T.total[0] + T.total[1] + T.total[2], 'Q1');
near(q.reduce((x, y) => x + y, 0), 3980, 'the quarters add up to the year', 1e-9);
ok('psQuarters: Q1 = Jan + Feb + Mar; the 4 quarters add up to $3,980');

// 3. The grid every view prints (whole dollars, 17 cells: 12 months, Total, Q1 to Q4).
sb._T = T;
const G = J(run('svMonthlyGrid(_T)'));
assert.deepStrictEqual(G.head.slice(1, 3), ['Jan', 'Feb']);
assert.strictEqual(G.head.length, 18);
assert.deepStrictEqual(G.rows.map((r) => r.label), ['Measure One', 'Measure Two', 'Overlap of measures (each end use counts once)', 'Total Estimated Savings', 'Utility Cost (2025 bills)', 'Projected Utility Cost', 'Savings %']);
G.rows.forEach((r) => assert.strictEqual(r.cells.length, 17, r.label));
assert.strictEqual(G.rows[0].cells[0], '426');
assert.strictEqual(G.rows[0].cells[12], '3,480');
assert.strictEqual(G.rows[3].cells[0], '459');
assert.strictEqual(G.rows[3].cells[12], '3,980');
assert.strictEqual(G.rows[3].kind, 'total');
assert.strictEqual(G.rows[4].cells[12], '18,000');
assert.strictEqual(G.rows[6].cells[0], '30.6%');
ok('svMonthlyGrid: 18 headers, 7 rows of 17 cells; Measure One Jan 426, year 3,480; total Jan 459, year 3,980; utility cost year 18,000; Savings % Jan 30.6%');
// a missing building use or a missing rate: no table, with the reason
sb._use2 = { 'Alpha Hall': use['Alpha Hall'] };
const T2 = J(run('psMonthlyTable(_est, function (name) { return _use2[name]; })'));
assert.strictEqual(T2.complete, false);
assert.ok(/Beta Hall/.test(T2.reason));
ok('a building with no bill months: no table (complete false), the reason names the building');
// a building with a net cost (setpoints that cost heating) is in the yearly total, so it is in the 12 months too (2026-12-24)
//   Beta Hall with -600 kWh a year at $0.20 = -$120; year 3,980 + (-1,800) + (-120) = 2,060; both buildings stay in the utility cost (12 x 1,500 = 18,000).
const estN = J(est);
estN.items[2] = it('Measure One', 'Beta Hall', -600, 0);
estN.buildings[1] = { building: 'Beta Hall', hasData: true, kwh: { likely: -600 }, therms: { likely: 0 }, usd: { likely: -120 } };
estN.total.usd.likely = 2060;
sb._estN = estN;
const TN = J(run('psMonthlyTable(_estN, function (name) { return _use[name]; })'));
assert.ok(TN.complete, 'complete: ' + TN.reason);
near(TN.annual.total, 2060, 'the 12 months hold the net cost', 1e-6);
near(TN.annual.cost, 18000, 'the utility cost holds both buildings', 1e-6);
ok('a building with a net cost counts in the 12 months: 2,180 - 120 = 2,060');
// a yearly estimate that does not match the 12 months is not shown
const estBad = J(est);
estBad.total.usd.likely = 5000;
sb._estBad = estBad;
assert.strictEqual(J(run('psMonthlyTable(_estBad, function (name) { return _use[name]; })')).complete, false);
ok('12 months that do not add up to the yearly estimate: no table');

// A building with no gas meter and a therms saving takes the gas months of the other buildings of the option (the same convention as its gas rate).
//   Gamma Hall: kWh used 100 a month, no gas use, $0.10 per kWh and $0.80 per therm; Measure One saves 1,200 kWh and 150 therms there.
//   The other buildings use 2,700 therms in all: Alpha 1,500 (300 300 200 100 0 0 0 0 0 100 200 300) + Beta 1,200 (200 x 6). Jan = 500 of 2,700: 150 x 500 / 2,700 = 27.7778 therms -> $22.2222; kWh 1,200 / 12 = 100 -> $10; Jan $32.2222.
const estG = J(est);
estG.items.push({ key: 'g1', label: 'Measure One', building: 'Gamma Hall', claimed: true, exempt: false, hasData: true, kwh: { likely: 1200 }, therms: { likely: 150 }, unitCost: { elec: 0.1, gas: 0.8 } });
estG.buildings.push({ building: 'Gamma Hall', hasData: true, kwh: { likely: 1200 }, therms: { likely: 150 }, usd: { likely: 240 } });
estG.total.usd.likely = 3980 + 240;
sb._estG = estG;
sb._useG = Object.assign({}, use, { 'Gamma Hall': { label: '2025', kwh: new Array(12).fill(100), therms: new Array(12).fill(0), cost: new Array(12).fill(400) } });
const TG = J(run('psMonthlyTable(_estG, function (name) { return _useG[name]; })'));
assert.ok(TG.complete, 'complete with a no-gas building: ' + TG.reason);
const gl = TG.lines[TG.lines.length - 1];
near(gl.usd12[0], 32.2222222, 'Gamma Measure One Jan', 1e-6);
near(gl.therms12.reduce((x, y) => x + y, 0), 150, 'Gamma therms add up', 1e-9);
assert.ok(/no gas meter/.test(TG.buildings[2].thermsFrom));
ok('a building with no gas meter takes the gas months of the other buildings: Jan $32.22, the 12 months add up to 150 therms, the source is named');

// 4. The Excel file: every number of the Savings sheet is a formula; the results kept in the file are the numbers of the table.
let ExcelJS = null;
try {
  ExcelJS = require('exceljs');
} catch (e) {
  console.log('SKIP the Excel part: exceljs is not installed (set NODE_PATH)');
}
(async () => {
  if (ExcelJS) {
    const { checkWorkbook } = require('./xlsx-formula-check.js');
    const EW = require(path.join(ROOT, 'app', 'estimate-workbook-export.js'));
    const buf = await EW.exportMonthlySavings(T, { title: 'Monthly Estimated Savings', project: 'Synthetic', option: 'Recommended' }, { ExcelJS });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    assert.deepStrictEqual(wb.worksheets.map((w) => w.name), ['Inputs', 'Savings']);
    const sv = wb.getWorksheet('Savings');
    const inp = wb.getWorksheet('Inputs');
    let formulas = 0;
    let numbers = 0;
    sv.eachRow((row) =>
      row.eachCell((c) => {
        if (c.value && typeof c.value === 'object' && c.value.formula) formulas++;
        else if (typeof c.value === 'number') numbers++;
      }),
    );
    assert.strictEqual(numbers, 0, 'the Savings sheet holds no typed number');
    assert.ok(formulas > 300, 'formulas on the Savings sheet: ' + formulas);
    let inFormulas = 0;
    inp.eachRow((row) => row.eachCell((c) => { if (c.value && typeof c.value === 'object' && c.value.formula) inFormulas++; }));
    ok('Excel: the Savings sheet holds ' + formulas + ' formulas and no typed number; the Inputs sheet holds values (' + inFormulas + ' year sums)');
    // header row and the Total Estimated Savings row
    assert.deepStrictEqual([3, 4, 14, 15, 16, 17, 20].map((c) => sv.getRow(3).getCell(c).value), ['Jan', 'Feb', 'Dec', 'Total', 'Savings %', 'Q1', 'Q4']);
    let totRow = 0;
    sv.eachRow((row, i) => { if (row.getCell(1).value === 'Total Estimated Savings') totRow = i; });
    assert.ok(totRow > 0);
    near(sv.getRow(totRow).getCell(3).value.result, T.total[0], 'the result kept in the Jan total cell');
    near(sv.getRow(totRow).getCell(15).value.result, 3980, 'the result kept in the year total cell', 1e-9);
    ok('Excel: layout Estimated | Building | Jan to Dec | Total | Savings % | Q1 to Q4; Total Estimated Savings Jan and year results = the table');
    const again = await checkWorkbook(buf);
    assert.deepStrictEqual(again.wrong, []);
    ok('Excel: each of the ' + again.checked + ' formulas, calculated again, gives the result kept in the file');

    // A demand limiting line (building power meter): no kWh, dollars only = 5 percent of the demand cost of each month. Alpha Hall, 100 kW in Jan to Jun and 200 kW in Jul to Dec at $8.50 per kW:
    //   Jan 100 x 8.50 x 0.05 = $42.50, Jul $85.00, year 6 x 42.50 + 6 x 85.00 = $765.00. Option total 3,980 + 765 = $4,745; total Jan 459.3333 + 42.50 = $501.8333.
    const kw12 = [100, 100, 100, 100, 100, 100, 200, 200, 200, 200, 200, 200];
    const charge12 = kw12.map((kw) => kw * 8.5);
    const demandUsd12 = charge12.map((charge) => charge * 0.05);
    const estD = J(est);
    estD.items.push(Object.assign(it('Building power meter', 'Alpha Hall', 0, 0), { ms: { likely: { demandUsd12, demandInputs: { kw12, charge12, share: 0.05 } } } }));
    estD.buildings[0].demandUsd12 = demandUsd12;
    estD.buildings[0].usd.likely = 2180 + 765;
    estD.total.usd.likely = 4745;
    sb._estD = estD;
    const TD = J(run('psMonthlyTable(_estD, function (name) { return _use[name]; })'));
    assert.ok(TD.complete, 'complete with a demand line: ' + TD.reason);
    near(TD.total[0], 501.8333333, 'total Jan with the demand line', 1e-6);
    near(TD.annual.total, 4745, 'total year with the demand line', 1e-9);
    const demandFile = await EW.exportMonthlySavings(TD, { title: 'Monthly Estimated Savings', project: 'Synthetic', option: 'Recommended' }, { ExcelJS });
    const demandBook = new ExcelJS.Workbook();
    await demandBook.xlsx.load(demandFile);
    const demandCheck = await checkWorkbook(demandFile);
    assert.deepStrictEqual(demandCheck.wrong, []);
    const cellsOf = (label) => { let found = null; demandBook.getWorksheet('Savings').eachRow((row) => { if (!found && row.getCell(1).value === label) found = [3, 9, 15].map((c) => row.getCell(c).value.result); }); return found; };
    cellsOf('Building power meter').forEach((value, i) => near(value, [42.5, 85, 765][i], 'the power meter row', 1e-9));
    near(cellsOf('Total Estimated Savings')[2], 4745, 'the year total cell with the demand line', 1e-9);
    ok('Excel: a building power meter (dollars of demand, no kWh) shows $42.50 in Jan, $85.00 in Jul and $765.00 a year, and each of the ' + demandCheck.checked + ' formulas gives the result kept in the file');
  }
  console.log('\nALL PASS (' + n + ' checks)');
})().catch((e) => {
  console.log('FAIL ' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
