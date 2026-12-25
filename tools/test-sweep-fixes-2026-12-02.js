// tools/test-sweep-fixes-2026-12-02.js - SYNTHETIC values only (fake ids, no client names). Pins the sweep display fixes of 2026-12-02.
// Run: node tools/test-sweep-fixes-2026-12-02.js (exit 0 = pass)
//   D-04  Project Baseline panel: the 12 month Total $ cells add up to the Annual Total $ (a propane meter gets Propane columns).
//   D-05  Energy Graphics Benchmarking row: Baseline Site EUI reads getProjectBaselineTotals (no second calculation); per building rows add to the project.
//   D-06  Energy Savings measures footer: a dash when the Full Scope is not complete.
//   D-09  Savings Projection escalation: 3.5000000000000004 reads as 3.5 (getBspCfg) and bspSave stores 3.5.
//   D-01  renderProjUDBody hands the panes the STORED (number) project id when it is called with a text id.
'use strict';
const fs = require('fs'),
  path = require('path'),
  vm = require('vm'),
  assert = require('assert');
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\u0000/g, '');
let n = 0;
const ok = (m) => {
  n++;
  console.log('PASS ' + m);
};
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, m + ': ' + a + ' vs ' + b);
// the source text of one top-level function
const fnSrc = (src, name) => {
  const a = src.indexOf('function ' + name + '(');
  assert.ok(a >= 0, name + ' found');
  const end = /\r?\n}\r?\n/.exec(src.slice(a));
  return src.slice(a, a + end.index + end[0].length);
};

// ---- sandbox: the real files, a small in-memory store ----
const PID = 7001;
const CID = 'cust_7001';
const MONTHS = ['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'];
const bills = (mk) =>
  MONTHS.map((ym, i) => {
    const last = new Date(Date.UTC(2025, i + 1, 0)).getUTCDate();
    return Object.assign({ id: 'b' + i, start: ym + '-01', end: ym + '-' + String(last).padStart(2, '0') }, mk(i));
  });
const elecBills = bills((i) => ({ kwh: String(1000 + i * 10), kwhCost: String(100 + i), totalCost: String(110 + i) }));
const gasBills = bills((i) => ({ therms: String(100 + i), gasCharge: String(300 + i), totalCost: String(320 + i) }));
const propBills = bills((i) => ({ gallonsDelivered: String(50 + i), totalCost: String(150 + i * 2) }));
const store = {
  en_projects: [{ id: PID, name: 'Synthetic', customerId: CID, scope: { buildingIds: ['b1', 'b2'] }, calcCommodities: ['Electric', 'Gas', 'Propane'] }],
  en_customers: [{ id: CID, name: 'Synthetic' }],
};
const mkMeter = (id, commodity, b) => ({ id, commodity, bills: b, baseline: { months: MONTHS } });
store['en_utility_' + CID] = {
  buildings: [
    { id: 'b1', name: 'Building 1', sqft: 1000, meters: [mkMeter('mE1', 'Electric', elecBills), mkMeter('mG1', 'Gas', gasBills), mkMeter('mP1', 'Propane', propBills)] },
    { id: 'b2', name: 'Building 2', sqft: 2000, meters: [mkMeter('mE2', 'Electric', elecBills), mkMeter('mG2', 'Gas', gasBills)] },
  ],
};
const sb = { console, TextEncoder, TextDecoder, __store: store };
sb.window = sb;
sb.addEventListener = () => {};
sb.document = { body: { contains: () => false }, getElementById: () => null };
vm.createContext(sb);
vm.runInContext(
  `function sget(k, fb) { return Object.prototype.hasOwnProperty.call(__store, k) ? JSON.parse(JSON.stringify(__store[k])) : fb; }
   function sset(k, v) { __store[k] = JSON.parse(JSON.stringify(v)); return Promise.resolve(); }
   var DB = { get: sget, set: sset, remove: function (k) { delete __store[k]; }, isReady: function () { return false; } };
   var showToast = function () {};
   var projects = sget('en_projects', []);
   var requestAnimationFrame = function () {};`,
  sb,
);
['computations/physics.js', 'lib/date-helpers.js', 'lib/formatting.js', 'computations/rates.js', 'computations/regression.js', 'computations/normalization.js', 'computations/savings.js', 'computations/csc.js', 'computations/eui.js', 'app/utility-data.js'].forEach((f) =>
  vm.runInContext(read(f), sb, { filename: f }),
);
const core = read('app/core.js');
vm.runInContext(fnSrc(core, 'isCalcCommodity'), sb, { filename: 'app/core.js (isCalcCommodity)' });
vm.runInContext("utilityData = {}; utilityData['" + CID + "'] = sget('en_utility_" + CID + "', null);", sb);
const run = (code) => vm.runInContext(code, sb);
// the panels that are not under test are stubbed after the real files are loaded
run(`_udProjPanel = 'baseline';
   renderBaselineChangeNotice = function () { return ''; };
   renderBaselineCalcEntry = function () { return ''; };
   _udBlChangedMeters = function () { return []; };
   _udRenderAllBuildingsBaselineSection = function () { return ''; };`);
const reload = () => vm.runInContext("utilityData['" + CID + "'] = sget('en_utility_" + CID + "', null);", sb);

// ---- D-04: month Total $ adds up to the Annual Total $ ----
{
  run('udSelProjId = ' + PID + ';');
  const content = { innerHTML: '' };
  sb.__content = content;
  run('renderUDProjAggPanel(__content)');
  const html = content.innerHTML;
  const tbl = html.slice(html.indexOf('<table'), html.indexOf('</table>'));
  assert.ok(/Propane gal/.test(tbl) && /Propane \$/.test(tbl), 'Propane columns are in the table header');
  const cellsOf = (rowHtml) => [...rowHtml.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
  const num = (t) => parseFloat(t.replace(/[$,]/g, ''));
  const headCount = (tbl.match(/<th[ >]/g) || []).length;
  const tbody = tbl.slice(tbl.indexOf('<tbody>'), tbl.indexOf('</tbody>'));
  const rows = tbody.split('</tr>').filter((r) => /<tr/.test(r));
  assert.strictEqual(rows.length, 12, '12 month rows');
  let sum = 0;
  rows.forEach((r) => {
    const c = cellsOf(r);
    assert.strictEqual(c.length, headCount, 'month row has one cell per header column');
    sum += num(c[c.length - 1]);
  });
  const annual = cellsOf(tbl.slice(tbl.indexOf('<tfoot>')));
  assert.strictEqual(annual.length, headCount, 'annual row has one cell per header column');
  const annTotal = num(annual[annual.length - 1]);
  near(sum, annTotal, 0.05 * 12, 'month Total $ sum vs Annual Total $');
  // the Annual total is the electric + gas + propane dollars of the Annual row
  near(num(annual[2]) + num(annual[4]) + num(annual[6]), annTotal, 0.05, 'Annual Total $ = Elec $ + Gas $ + Propane $');
  assert.ok(num(annual[6]) > 0, 'propane dollars are not zero');
  ok('D-04 month Total $ (' + sum.toFixed(2) + ') = Annual Total $ (' + annTotal.toFixed(2) + ') with a propane meter');
  // a project without a propane meter keeps the old columns
  const saved = store['en_utility_' + CID].buildings[0].meters.pop();
  reload();
  run('renderUDProjAggPanel(__content)');
  assert.ok(!/Propane gal/.test(content.innerHTML), 'no Propane columns without a propane meter');
  ok('D-04 no propane meter: no Propane columns');
  store['en_utility_' + CID].buildings[0].meters.push(saved);
  reload();
}

// ---- D-05: one baseline EUI source ----
{
  const proj = JSON.parse(run('JSON.stringify(getProjectBaselineTotals(' + PID + '))'));
  const b1 = JSON.parse(run('JSON.stringify(getProjectBaselineTotals(' + PID + ", 'b1'))"));
  const b2 = JSON.parse(run('JSON.stringify(getProjectBaselineTotals(' + PID + ", 'b2'))"));
  assert.ok(proj.eui > 0 && b1.eui > 0 && b2.eui > 0, 'EUI values are set');
  near(b1.kBtu + b2.kBtu, proj.kBtu, 0.001, 'building kBtu add up to the project kBtu');
  near(b1.sqft + b2.sqft, proj.sqft, 0, 'building sq ft add up to the project sq ft');
  near(((b1.kBtu / b1.monthCount) * 12) / b1.sqft, b1.eui, 0.001, 'building EUI = computeBaselineEUI of its own totals');
  ok('D-05 getProjectBaselineTotals(pid, bid) slices the one owner: ' + b1.eui.toFixed(2) + ' / ' + b2.eui.toFixed(2) + ' of project ' + proj.eui.toFixed(2));
  const gfx = read('app/graphics-setpoints.js');
  assert.ok(!/totalBlKbtu/.test(gfx), 'no local baseline kBtu sum left in graphics-setpoints.js');
  assert.strictEqual((gfx.match(/getProjectBaselineTotals\(projId, b\.id\)\.eui/g) || []).length, 2, 'both Benchmarking readers call the owner');
  ok('D-05 graphics-setpoints.js has no second baseline EUI calculation');
}

// ---- D-06: footer dash when the Full Scope is incomplete ----
{
  const es = read('app/energy-savings.js');
  const sbx = { _escHtml: (s) => String(s), psRound100: (v) => Math.round(v / 100) * 100, PS_OPTIONS: ['compliance', 'recommended', 'fullScope'] };
  vm.createContext(sbx);
  vm.runInContext(read('lib/calc-trace.js'), sbx);
  const opt = { complete: true, members: [], buildings: [], total: { price: 0, kwh: { likely: 0 }, therms: { likely: 0 }, usd: { likely: 0 }, years: { likely: null } }, display: { likely: 0, years: null } };
  const mk = (complete) => ({
    derived: {
      measures: [{ claimed: true, hasData: true, label: 'M', building: 'B', options: {}, kwh: { likely: 1 }, therms: { likely: 1 }, usd: { likely: 1 }, source: 's' }],
      optionalSections: [],
    },
    options: {
      compliance: opt,
      recommended: opt,
      fullScope: { complete, members: [], buildings: [], total: { price: 0, kwh: { likely: complete ? 1234 : 0 }, therms: { likely: complete ? 56 : 0 }, usd: { likely: complete ? 7800 : 0 }, years: { likely: null } }, display: { likely: 0, years: null } },
    },
  });
  vm.runInContext(es.slice(es.indexOf('// formula view begin'), es.indexOf('// formula view end')), sbx);
  vm.runInContext(fnSrc(es, 'svToggleFormula'), sbx);
  vm.runInContext(fnSrc(read('computations/project-savings.js'), 'psMissingText'), sbx);
  vm.runInContext(fnSrc(es, '_svProposalMeasuresHtml'), sbx);
  const footer = (complete) => {
    sbx.getProjSavings = () => mk(complete);
    const html = vm.runInContext('_svProposalMeasuresHtml(1)', sbx);
    const f = html.slice(html.indexOf('<tfoot>'), html.indexOf('</tfoot>'));
    return [...f.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
  };
  const inc = footer(false);
  assert.deepStrictEqual(inc.slice(1, 4), ['—', '—', '—'], 'incomplete: three dashes, got ' + JSON.stringify(inc));
  const done = footer(true);
  assert.deepStrictEqual(done.slice(1, 4), ['1,234', '56', '$7,800'], 'complete: the totals, got ' + JSON.stringify(done));
  ok('D-06 footer prints a dash when incomplete and the totals when complete');
}

// ---- D-09: escalation rounding ----
{
  store['bldgsavproj_cfg_b1'] = { escPct: 3.5000000000000004, _customEsc: true };
  const cfg = JSON.parse(run("JSON.stringify(getBspCfg({ id: 'b1' }, projects[0]))"));
  assert.strictEqual(cfg.escPct, 3.5, 'getBspCfg reads 3.5');
  run("_bspPane = { b: { id: 'b1' }, projId: " + PID + " }; _bspView = 'monthly';");
  const vals = { 'bsp-savpct': '11', 'bsp-clipct': '5', 'bsp-years': '3', 'bsp-escpct': '3.5000000000000004' };
  sb.document.getElementById = (id) => (id in vals ? { value: vals[id] } : null);
  run('bspSave()');
  assert.strictEqual(store['bldgsavproj_cfg_b1'].escPct, 3.5, 'bspSave stores 3.5, got ' + store['bldgsavproj_cfg_b1'].escPct);
  assert.strictEqual(run('_udRoundEsc(3)'), 3);
  assert.strictEqual(run('_udRoundEsc(2.25)'), 2.3);
  ok('D-09 escalation reads and stores at one decimal (3.5000000000000004 -> 3.5)');
}

// ---- D-01 (fixed in d31e86d3): renderProjUDBody gives the panes the stored number id ----
{
  const seen = {};
  const sbp = {
    projects: [{ id: 42 }],
    projUDSelPanel: { 42: 'savproj' },
    udSelProjId: null,
    udSelBldgId: null,
    getUDBldg: (p, b) => ({ id: b }),
    renderBldgSavProjPane: () => (seen.sav = sbp.udSelProjId),
    renderBuildingStatsPane: () => {},
    renderBldgPerfPane: () => {},
    renderBuildingScorecardPane: () => {},
    bpRecalc: () => {},
    bspRecalc: () => {},
    requestAnimationFrame: (f) => f(),
  };
  const bodyEl = { innerHTML: '' };
  const panelEl = { appendChild: () => {} };
  sbp.document = { getElementById: (id) => (id === 'proj-ud-body-42' ? bodyEl : id === 'proj-ud-panel-42' ? panelEl : null), createElement: () => ({ style: {} }) };
  vm.createContext(sbp);
  vm.runInContext(fnSrc(core, 'renderProjUDBody'), sbp);
  vm.runInContext("renderProjUDBody('42', 'b1')", sbp);
  assert.strictEqual(seen.sav, 42, 'the pane got ' + JSON.stringify(seen.sav));
  assert.strictEqual(typeof seen.sav, 'number', 'the id is a number');
  ok('D-01 renderProjUDBody("42") gives the panes the stored number id 42');
}

console.log('\n' + n + ' checks passed');
