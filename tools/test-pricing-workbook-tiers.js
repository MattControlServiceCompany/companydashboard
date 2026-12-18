// WP4 test: Cost Estimate tiers priced by the workbook engine - SYNTHETIC data only.
// Run: node tools/test-pricing-workbook-tiers.js   (exit 0 = all pass)
// Hourly mode is compared with app/pricing-estimator.js before WP4 (git 587fd84).
const vm = require('vm'),
  fs = require('fs'),
  path = require('path'),
  assert = require('assert'),
  cp = require('child_process');
const ROOT = path.join(__dirname, '..');
const { loadSavingsOwners } = require('./savings-sandbox.js'); // project savings owners (2026-11-27)
const EW = require(path.join(ROOT, 'app/estimate-workbook.js'));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const oldPE = cp.execFileSync('git', ['show', '587fd84:app/pricing-estimator.js'], {
  cwd: ROOT,
  encoding: 'utf8',
  maxBuffer: 1 << 26,
});

function make(peSrc, store, tiers) {
  const el = () => ({
    style: {},
    appendChild() {},
    setAttribute() {},
    addEventListener() {},
    classList: { add() {}, remove() {} },
    innerHTML: '',
  });
  const sb = {
    console,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    parseFloat,
    parseInt,
    isNaN,
    isFinite,
    Date,
    Set,
    Map,
    RegExp,
    Error,
    document: {
      getElementById: () => null,
      createElement: el,
      head: el(),
      body: el(),
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      documentElement: el(),
    },
    sget: (k, d) => (k in store ? JSON.parse(JSON.stringify(store[k])) : d),
    sset: (k, v) => {
      store[k] = JSON.parse(JSON.stringify(v));
    },
    showToast() {},
    setTimeout,
    clearTimeout,
    localStorage: { getItem: () => null, setItem() {} },
    navigator: {},
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(read('computations/cost-lines.js'), sb); // simplePayback: the option estimate (Matt 2026-11-19) reads it
  loadSavingsOwners(sb, vm, ROOT);
  vm.runInContext(peSrc, sb);
  vm.runInContext(read('app/estimate-workbook.js'), sb);
  vm.runInContext(read('app/audit-estimate.js'), sb);
  if (tiers) {
    sb.buildComplianceRows = () => tiers.compliance;
    sb.buildRecommendedRows = () => tiers.recommended;
    sb.buildFullScopeRows = () => tiers['full-scope'];
    // The tier summary reads each tier through _pricingTierRowsSplit (base rows + optional zone CO2 rows). Synthetic tiers have no optional rows.
    sb._pricingTierRowsSplit = (p, t) => ({ base: tiers[t], optional: [] });
    sb._pricingApplyLaborOverrides = (p, r) => r;
    sb._pricingApplyQtyOverrides = (p, r) => r;
  }
  return sb;
}

// Synthetic rows: hardware (parts + install labor) and sequence labor.
function hw(id, b, qty, part, instH, rate) {
  const inst = +(instH * qty * rate).toFixed(2);
  return {
    id,
    building: b,
    phase: 1,
    qty,
    sku: 'S-' + id,
    ioOnly: false,
    noSku: false,
    engReview: false,
    partsLineTotal: +(part * qty).toFixed(2),
    installHours: instH,
    installLaborRate: rate,
    installLaborTotal: inst,
    lineTotal: +(part * qty + inst).toFixed(2),
  };
}
function sq(id, b, qty, hrs, rate) {
  return {
    id,
    building: b,
    phase: 2,
    qty,
    seqKey: 'k' + id,
    hrsPerUnit: hrs,
    ioOnly: false,
    noSku: false,
    engReview: false,
    lineTotal: +(qty * hrs * rate).toFixed(2),
  };
}
const RATE = 170;
function tiers() {
  const a = [
    hw('h1', 'Alpha', 3, 41.37, 1.5, RATE),
    hw('h2', 'Beta', 7, 12.99, 0.75, RATE),
    sq('s1', 'Alpha', 2, 2.5, RATE),
    sq('s2', 'Beta', 5, 1.25, RATE),
    sq('s3', 'Gamma', 1, 3.4, RATE),
  ];
  const b = a.concat([hw('h3', 'Gamma', 11, 88.2, 2, RATE), sq('s4', 'Gamma', 4, 2, RATE)]);
  return { compliance: a.slice(0, 3), recommended: a, 'full-scope': b };
}
const catalog = { 'S-h1': { list: 1 }, 'S-h2': { list: 1 }, 'S-h3': { list: 1 } };
const est = {
  rowToggles: { s3: false },
  manualPrices: {},
  laborOverrides: {},
  installHoursOverrides: {},
  qtyOverrides: {},
  noteOverrides: {},
  tier: 'compliance',
};
let n = 0;
const ok = (name) => {
  n++;
  console.log('PASS ' + name);
};
// the Service Proposal measure formulas + the estimator, as the page loads them (Matt 2026-11-23 8c5bfd4a)
const PEJS = () => read('lib/calc-trace.js') + read('computations/measure-savings.js') + read('app/pricing-estimator.js');
const plain = (x) => JSON.parse(JSON.stringify(x));
const noPending = (x) => { const c = plain(x); delete c.pendingRows; return c; };

// 1. Hourly mode == old code (totals per tier, with and without projId, and summary data)
{
  const T = tiers();
  const oldC = make(oldPE, { en_pricing_catalog: catalog }, T);
  const newC = make(
    PEJS(),
    { en_pricing_catalog: catalog, en_pricing_workbook_p: { method: 'hourly' } },
    T,
  );
  for (const t of Object.keys(T)) {
    const o = oldC._pricingComputeTotals(T[t], est);
    assert.deepStrictEqual(noPending(newC._pricingComputeTotals(T[t], est, 'p')), plain(o), 'totals ' + t); // pendingRows (2026-12-18 X1, the Generate block list) is new; main has none
    assert.deepStrictEqual(noPending(newC._pricingComputeTotals(T[t], est)), plain(o), 'totals no projId ' + t);
  }
  ok('hourly totals identical to main (3 tiers, with and without projId)');
  // `optional` (Optional: Zone CO2 Sensors, 2026-11-13) is new; main has no such key. Compare the rest.
  const newSd = plain(newC._pricingComputeSummaryData('p', est));
  delete newSd.optional;
  delete newSd.option; // the estimated savings of each option and the items Recommended does not hold are new (Matt 2026-11-19)
  delete newSd.notNow;
  delete newSd.recommendedNone; // new (Matt 2026-11-19)
  delete newSd.baseline; // new (v446: _pricingProposalBaseline, the one baseline of the proposal)
  delete newSd.optionalSensorReplacement; // new (2026-12-18 X1: the optional replacement after a sensor check)
  Object.keys(newSd.tierTotals || {}).forEach((k) => { if (newSd.tierTotals[k]) delete newSd.tierTotals[k].pendingRows; }); // new (2026-12-18 X1)
  assert.deepStrictEqual(newSd, plain(oldC._pricingComputeSummaryData('p', est)));
  ok('hourly summary data identical to main');
}

// 2. Workbook mode (method absent): totals == compute() on the same input; phases sum to the total.
{
  const T = tiers();
  const store = { en_pricing_catalog: catalog };
  const c = make(PEJS(), store, T);
  const r = c._pricingComputeTotals(T.recommended, est, 'p');
  assert.strictEqual(r.method, 'workbook');
  // included rows: h1, h2, s1, s2 (s3 is toggled off)
  const parts = Math.round((3 * 41.37 + 7 * 12.99) * 100) / 100;
  const instH = 3 * 1.5 + 7 * 0.75,
    seqH = 2 * 2.5 + 5 * 1.25;
  const exp = EW.compute({ hours: { EI: instH, SE: seqH }, parts: [{ qty: 1, unit: parts }] });
  assert.strictEqual(r.grand, exp.summary.total);
  assert.strictEqual(r.phase1 + r.phase2, r.grand);
  assert.ok(Number.isInteger(r.grand) && Number.isInteger(r.phase1) && Number.isInteger(r.phase2));
  ok('workbook tier total == compute() (' + r.grand + '), phases ' + r.phase1 + ' + ' + r.phase2);

  store.en_pricing_workbook_p = {
    roles: { install_per_point: 'SC', bas_programming: 'DE' },
    ot: 'x1.5',
    state: 'Missouri',
    taxRate: 0.0875,
    bond: true,
  };
  const r2 = c._pricingComputeTotals(T.recommended, est, 'p');
  const exp2 = EW.compute({
    hours: { SC: instH, DE: seqH },
    ot: 'x1.5',
    state: 'Missouri',
    taxRate: 0.0875,
    bond: true,
    parts: [{ qty: 1, unit: parts }],
  });
  assert.strictEqual(r2.grand, exp2.summary.total);
  assert.strictEqual(r2.phase1 + r2.phase2, r2.grand);
  ok('workbook with roles/OT/tax/bond == compute() (' + r2.grand + ')');

  assert.ok(r.grand % 100 !== 0 || r2.grand % 100 !== 0);
  ok('no round-up to $100');

  delete store.en_pricing_workbook_p;
  const sd = c._pricingComputeSummaryData('p', est);
  for (const t of Object.keys(T)) {
    const tt = sd.tierTotals[t];
    const sum = sd.buildings.reduce((s, b) => s + b.tiers[t].total, 0);
    assert.strictEqual(sum, tt.grand, 'buildings sum ' + t);
    assert.strictEqual(tt.phase1 + tt.phase2, tt.grand);
  }
  ok('summary: per-building totals add up to each tier total');

  const mr = {
    id: 'm1',
    building: 'Alpha',
    phase: 1,
    qty: 2,
    sku: null,
    noSku: true,
    ioOnly: false,
    engReview: false,
    installHours: 1,
    installLaborTotal: 340,
    installLaborRate: RATE,
    lineTotal: null,
  };
  const rm = c._pricingComputeTotals([mr], { rowToggles: {}, manualPrices: { m1: '55.5' } }, 'p');
  const em = EW.compute({ hours: { EI: 2 }, parts: [{ qty: 1, unit: 111 }] });
  assert.strictEqual(rm.grand, em.summary.total);
  ok('manual-price row: parts = typed price x qty, install hours to EI');

  assert.strictEqual(c._pricingComputeTotals([], est, 'p').grand, null);
  ok('no priced rows -> grand null');
}
// 3. Proposal output in workbook mode (report-engine.js): no round-up to $100, itemized lines add up
//    to the workbook subtotals, no "Rounding" line. Hourly keeps the old rule.
{
  const REP = read('app/report-engine.js');
  function fnSrc(src, name) {
    const m = new RegExp('function ' + name + '[ ]*[(]').exec(src);
    let d = 0,
      e = src.indexOf('(', m.index);
    for (; e < src.length; e++) {
      if (src[e] === '(') d++;
      else if (src[e] === ')' && --d === 0) break;
    }
    let j = src.indexOf('{', e);
    d = 0;
    for (; j < src.length; j++) {
      if (src[j] === '{') d++;
      else if (src[j] === '}' && --d === 0) break;
    }
    return src.slice(m.index, j + 1);
  }
  const rsb = { console, Math, Object, Array, String, Number, JSON, isFinite, isNaN };
  vm.createContext(rsb);
  vm.runInContext(
    [
      'function _escHtml(s){ return String(s == null ? "" : s); }',
      'var _RPT_A36_POINT_CATEGORY_LABEL = {};',
      (function(){var t=REP;var a=t.indexOf('var A36_SCOPE_PROGRAM');var b=t.indexOf('/**',t.indexOf('function _rptA36ScopeRowKey'));var c=t.indexOf('var A36_DET_OVERRIDE = [');var d=t.indexOf('var A36_DET_OVERRIDE_KEYS');return t.slice(a,b)+'\n'+t.slice(c,d);})(),
      'var SEQUENCE_BLOCKING_SENSORS = {};',
      ...['_pricingRowOpportunity', '_pricingOpportunityLines', '_hwRowKeyMatchesBlocking'].map((f) => fnSrc(read('app/pricing-estimator.js'), f)),
      fnSrc(read('app/audit-estimate.js'), '_auditEstAllocate'),
      fnSrc(read('app/audit-estimate.js'), '_auditEstShareLines'),
      fnSrc(read('app/audit-estimate.js'), 'auditEstRoundProposalPrice'),
    ]
      .concat(
        [
          '_rptHasTierTotal',
          '_rptTierTotal',
          '_rptFootTier',
          '_rptItemizedLine',
          '_rptItemizedLineText',
          '_rptRoundingDelta',
          '_rptA36PlainName',
          '_rptA36ScopeFirstUpper',
          '_rptA36ScopeKeyName',
          '_rptA36ScopeRowKey',
          '_rptA36PlainRowLabel',
          '_rptA36TierDetailAggByPhase',
          '_rptA36HardwareCategoryAgg',
          '_rptA36HardwareLabel',
          '_rptA36OppLineName',
          '_rptA36OneDevice',
          '_rptA36OppDetail',
        ].map((f) => fnSrc(REP, f)),
      )
      .join('\n'),
    rsb,
  );
  const ev = (e) => vm.runInContext(e, rsb);
  rsb.__fmt = (v) => '$' + Math.round(v).toLocaleString('en-US');
  // grand 5489
  assert.strictEqual(ev("_rptTierTotal({ grand: 5489, method: 'workbook' })"), 5489);
  assert.strictEqual(ev('_rptTierTotal({ grand: 5489 })'), 5500);
  assert.deepStrictEqual(plain(ev('_rptFootTier(5489, 4303, 1186, true)')), { totalR: 5489, p1r: 4303, p2r: 1186 });
  assert.strictEqual(ev('_rptFootTier(5489, 4303, 1186).totalR'), 5500);
  ok('proposal: workbook grand 5489 prints 5489; Hourly still rounds up to 5500');

  // 3700 hardware / 1020 sequence rows, workbook subtotals 4303 / 1186. One opportunity = one line (Matt 2026-11-18): the sensor row is the
  // line of one opportunity and each sequence row is the line of its own.
  const rows = [
    { id: 'h', item: 'Zone Sensor', phase: 1, qty: 4, lineTotal: 3700, building: 'Lib', oppKey: 'oS' },
    { id: 'q', item: 'Seq A', phase: 2, qty: 2, lineTotal: 600, building: 'Lib', oppKey: 'oA' },
    { id: 'r', item: 'Seq B', phase: 2, qty: 1, lineTotal: 420, building: 'Lib', oppKey: 'oB' },
  ];
  const opps = [
    { bName: 'Lib', lib: 'Lib', key: 'oS', kind: 'sensor', label: 'Zone Sensor' },
    { bName: 'Lib', lib: 'Lib', key: 'oA', kind: 'seq', label: 'Seq A' },
    { bName: 'Lib', lib: 'Lib', key: 'oB', kind: 'seq', label: 'Seq B' },
  ];
  rsb.__tt = { compliance: { grand: 5489, phase1: 4303, phase2: 1186, method: 'workbook' }, recommended: null };
  rsb.__sd = { perTier: { compliance: rows }, opps: opps };
  // The Itemized Measures lines of the Service Proposal are the whole-dollar prices of the cost lines of _rptA36OppDetail and its Rounding line.
  const det = ev("_rptA36OppDetail(__sd, {rowToggles:{}}, 'compliance', __tt)");
  assert.strictEqual(det.rounding, null, 'no Rounding line in workbook mode');
  const printed = det.lines.concat(det.included).filter((l) => l.lineTotal > 0).map((l) => Math.round(l.lineTotal));
  assert.strictEqual(det.lines.length, 3, 'one line for each of the 3 opportunities');
  assert.strictEqual(printed.reduce((a, b) => a + b, 0), 4303 + 1186);
  ok('proposal: the 3 opportunity lines add up to the workbook subtotals (4303 + 1186 = 5489), no Rounding line');

  // Hourly: the same rows keep the rounded subtotals and a Rounding line (the printed lines add up to the Devices + Programming parts)
  rsb.__tt = { compliance: { grand: 4720, phase1: 3700, phase2: 1020 }, recommended: null };
  const hd = ev("_rptA36OppDetail(__sd, {rowToggles:{}}, 'compliance', __tt)");
  const hl = hd.lines.concat(hd.included).filter((l) => l.lineTotal > 0).map((l) => Math.round(l.lineTotal));
  assert.strictEqual(hl.reduce((a, b) => a + b, 0) + (hd.rounding || 0), 3700 + 1020 + (ev('_rptFootTier(4720, 3700, 1020)').totalR - 4720));
  ok('proposal: Hourly lines foot (lines + Rounding = the rounded Devices and Programming parts)');
}

// 3b. Phase split (workbook): Phase 2 = the programming labor priced alone (its labor + tools + OH + profit);
// Phase 1 = everything else. Phase 2 is the same with hardware on or off; grand total unchanged.
{
  const T = tiers();
  const c = make(PEJS(), { en_pricing_catalog: catalog }, T);
  const seqH = 2 * 2.5 + 5 * 1.25;
  const own = EW.compute({ hours: { SE: seqH } }).summary.total;
  const on = c._pricingComputeTotals(T.recommended, est, 'p');
  assert.strictEqual(on.phase2, own, 'phase 2 == programming priced alone');
  assert.strictEqual(on.phase1 + on.phase2, on.grand);
  const off = c._pricingComputeTotals(
    T.recommended.filter((r) => r.phase === 2),
    est,
    'p',
  );
  assert.strictEqual(off.phase2, own);
  assert.strictEqual(off.phase1, 0);
  assert.strictEqual(off.grand, own);
  ok('workbook phase split: phase 2 = own programming cost (' + own + ') with hardware on or off');
}

// 4. Budget Fit in workbook mode: after-total <= target and equals the footer total of the kept rows.
{
  // Six buildings, each one sensor row paired with one supply-air-reset sequence row (one unit each).
  const U = [];
  ['A', 'B', 'C', 'D', 'E', 'F'].forEach((b, i) => {
    const h = hw('h' + b, 'Bldg ' + b, 1 + (i % 3), 30 + i * 11.5, 1.25, RATE);
    h._pointKey = 'sat';
    const q = sq('s' + b, 'Bldg ' + b, 1 + (i % 2), 1.5 + i * 0.5, RATE);
    q.seqKey = 'ahu_sat_reset';
    U.push(h, q);
  });
  const T = { compliance: U, recommended: U, 'full-scope': U };
  const store = { en_pricing_catalog: catalog };
  const c = make(PEJS(), store, T);
  // The Fit plan reads the owner totals of the Recommended option (_pricingBuildTierTotals, one price per item), like the footer (2026-12-17).
  const ownerGrand = (toggles) => c._pricingBuildTierTotals('p', { rowToggles: toggles, manualPrices: {}, laborOverrides: {}, tier: 'recommended' }).tierTotals.recommended.grand;
  const full = ownerGrand({});
  for (const frac of [0.9, 0.75, 0.5, 0.3]) {
    const target = Math.round(full * frac);
    store.en_pricing_budget_p = { mode: 'recurring', amount: target, denomination: 'lump', termMonths: 12 };
    store.en_pricing_estimate_p = { rowToggles: {}, manualPrices: {}, laborOverrides: {}, tier: 'recommended' };
    const plan = c._pricingComputeBudgetFitPlan('p');
    assert.ok(plan, 'plan');
    assert.ok(plan.afterTotal <= target, 'after ' + plan.afterTotal + ' <= ' + target);
    const tg = {};
    plan.excludeKeys.forEach((k) => (tg[k] = false));
    const footerGrand = ownerGrand(tg);
    assert.strictEqual(plan.afterTotal, footerGrand === null ? 0 : footerGrand, 'after == footer');
    assert.strictEqual(plan.beforeTotal, full);
    assert.ok(plan.excludedCount > 0 && plan.excludedCount < plan.totalCount + 1, 'some rows dropped');
  }
  ok('budget fit (workbook): after-total <= target and equals the footer total');
}

// 9. Compare tab "Rec. Total" column: workbook mode foots to the recommended footer hardware subtotal;
// Hourly mode shows each matched row's own line total.
{
  const T = tiers();
  const rec = T.recommended.filter((r) => r.phase === 1);
  const e = { rowToggles: {}, manualPrices: {}, laborOverrides: {}, installHoursOverrides: {}, qtyOverrides: {} };
  const wbC = make(PEJS(), { en_pricing_catalog: catalog }, T);
  const tot = wbC._pricingComputeTotals(T.recommended, e, 'p');
  assert.strictEqual(tot.method, 'workbook');
  const colSum = rec.reduce((sum, r) => sum + Math.round(wbC._pricingBothRecAmount(r, tot) * 100), 0);
  assert.strictEqual(colSum, Math.round(tot.phase1 * 100), 'workbook Rec. Total column == footer hardware');
  const hC = make(
    PEJS(),
    { en_pricing_catalog: catalog, en_pricing_workbook_p: { method: 'hourly' } },
    T,
  );
  const ht = hC._pricingComputeTotals(T.recommended, e, 'p');
  rec.forEach((r) => assert.strictEqual(hC._pricingBothRecAmount(r, ht), r.lineTotal, 'hourly == lineTotal'));
  assert.strictEqual(hC._pricingBothRecAmount(null, ht), null);
  ok('Compare Rec. Total column: workbook foots to footer; hourly = line total');
}

// 10. One building split: in workbook mode a building shows the same amount in the row table (sum of its
// rows' shares), the Recommended timeline (phase amounts = sum of the building amounts in that phase) and
// Summary; phases add up to the tier total.
{
  const T = tiers();
  const e = { rowToggles: {}, manualPrices: {}, laborOverrides: {}, installHoursOverrides: {}, qtyOverrides: {} };
  const wb = make(PEJS(), { en_pricing_catalog: catalog, en_pricing_estimate_p: e }, T);
  // fixed envelope per phase so the timeline spreads the rows over several phases
  wb._pricingComputeProgramCostModel = (p, k) => {
    const ph = [];
    for (let i = 0; i < k; i++)
      ph.push({ measuresAvailable: 150, allowanceTotal: 1150, emLaborTotal: 1000, overCommitted: false });
    return { phases: ph, programAllowanceTotal: 1, programEmLaborTotal: 1, monthlyAllowance: 1 };
  };
  // v472 (Matt 2026-12-15): the owner total of an option carries one price per item (the highest over the options), so the row shares come from the owner, not from the rows priced alone
  const sd = wb._pricingComputeSummaryData('p', e);
  const tot = sd.tierTotals.recommended;
  assert.strictEqual(tot.method, 'workbook');
  const key = (r) => r._baseId || r.id;
  const rowB = {};
  T.recommended.forEach((r) => (rowB[r.building] = (rowB[r.building] || 0) + (tot.rowShares[key(r)] || 0)));
  const tl = wb._pricingComputeRecommendedTimeline('p');
  assert.ok(tl && tl.phases.length >= 2, 'timeline has several phases');
  const tlB = {};
  let phaseSum = 0;
  tl.phases.forEach((p) => {
    const perB = {};
    p.rows.forEach((r) => (perB[r.building] = (perB[r.building] || 0) + (tot.rowShares[key(r)] || 0)));
    assert.strictEqual(
      p.measuresTotal,
      Object.keys(perB).reduce((a, b) => a + perB[b], 0),
      'phase amount == sum of its building amounts',
    );
    Object.keys(perB).forEach((b) => (tlB[b] = (tlB[b] || 0) + perB[b]));
    phaseSum += p.measuresTotal;
  });
  assert.strictEqual(phaseSum, tot.grand, 'phases sum to tier total');
  sd.buildings.forEach((b) => {
    assert.strictEqual(b.tiers.recommended.total, rowB[b.building] || 0, 'summary == row table ' + b.building);
    if (rowB[b.building]) assert.strictEqual(tlB[b.building], rowB[b.building], 'timeline == row table ' + b.building);
  });
  assert.strictEqual(sd.buildings.reduce((a, b) => a + b.tiers.recommended.total, 0), tot.grand);
  ok('workbook: building amount equal in row table, timeline and Summary; phases sum to ' + tot.grand);
}

// 10. Building filter (workbook): the filtered amounts are the sum of the chosen buildings' shares from the
// full estimate - equal to those buildings' amounts in Summary and the timeline, for ANY subset of
// buildings. Hourly: filtered totals deep-equal the main-branch compute on the same subset.
{
  const mainPE = cp.execFileSync('git', ['show', '12a6614:app/pricing-estimator.js'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  });
  const plain = (x) => JSON.parse(JSON.stringify(x));
  let seed = 4242;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed / 0x7fffffff);
  const BL = ['Alpha', 'Beta', 'Gamma', 'Delta'];
  const key = (r) => r._baseId || r.id;
  let subsets = 0;
  for (let it = 0; it < 60; it++) {
    const rows = [];
    const cnt = 4 + Math.floor(rnd() * 8);
    for (let i = 0; i < cnt; i++) {
      const b = BL[Math.floor(rnd() * BL.length)];
      rows.push(hw('x' + i, b, 1 + Math.floor(rnd() * 9), +(rnd() * 200 + 0.37).toFixed(2), [0.25, 0.5, 1, 1.5][i % 4], RATE));
      rows.push(sq('y' + i, b, 1 + Math.floor(rnd() * 4), [0.5, 1.25, 2.5, 3.4][i % 4], RATE));
    }
    const T = { compliance: rows, recommended: rows, 'full-scope': rows };
    const cat = {};
    rows.forEach((r) => r.sku && (cat[r.sku] = { list: 1 }));
    const e = { rowToggles: {}, manualPrices: {}, laborOverrides: {}, installHoursOverrides: {}, qtyOverrides: {} };
    rows.forEach((r) => rnd() < 0.1 && (e.rowToggles[r.id] = false));
    const store = () => ({ en_pricing_catalog: cat, en_pricing_estimate_p: e });
    const wb = make(PEJS(), store(), T);
    wb._pricingComputeProgramCostModel = (p, k) => ({
      phases: Array.from({ length: k }, () => ({ measuresAvailable: 150, allowanceTotal: 1150, emLaborTotal: 1000, overCommitted: false })),
      programAllowanceTotal: 1,
      programEmLaborTotal: 1,
      monthlyAllowance: 1,
    });
    const hr = make(PEJS(), Object.assign(store(), { en_pricing_workbook_p: { method: 'hourly' } }), T);
    const mn = make(mainPE, Object.assign(store(), { en_pricing_workbook_p: { method: 'hourly' } }), T);
    // v472 (Matt 2026-12-15): the owner total of an option carries one price per item; the footer reads it with its option key (the 5th argument)
    const sd = wb._pricingComputeSummaryData('p', e);
    const tot = sd.tierTotals.recommended;
    if (tot.grand === null) continue;
    const tl = wb._pricingComputeRecommendedTimeline('p');
    const tlB = {};
    if (tl)
      tl.phases.forEach((p) =>
        p.rows.forEach((r) => (tlB[r.building] = (tlB[r.building] || 0) + (tot.rowShares[key(r)] || 0))),
      );
    const names = BL.filter((b) => rows.some((r) => r.building === b));
    for (let mask = 1; mask < 1 << names.length; mask++) {
      const pickB = names.filter((_, i) => mask & (1 << i));
      const sub = rows.filter((r) => pickB.indexOf(r.building) >= 0);
      subsets++;
      const f = wb._pricingComputeFilteredTotals(rows, sub, e, 'p', 'recommended');
      const sumSummary = sd.buildings
        .filter((b) => pickB.indexOf(b.building) >= 0)
        .reduce((a, b) => a + Math.round(b.tiers.recommended.total * 100), 0);
      // No `_all` cache (condensed tab path): totals built on demand equal the cached-path/footer total.
      const fNoAll = wb._pricingComputeFilteredTotals(null, sub, e, 'p', 'recommended');
      assert.strictEqual(fNoAll.grand, f.grand, 'condensed (no _all) == footer filtered total ' + pickB);
      assert.deepStrictEqual(plain(fNoAll.rowShares), plain(f.rowShares), 'no-_all rowShares == footer ' + pickB);
      if (f.grand !== null) {
        assert.strictEqual(Math.round(fNoAll.grand * 100), sumSummary, 'no-_all total == Summary sum ' + pickB);
        assert.strictEqual(Math.round(f.grand * 100), sumSummary, 'filtered total == Summary sum ' + pickB);
        assert.strictEqual(Math.round((f.phase1 + f.phase2) * 100), Math.round(f.grand * 100), 'phases foot');
        const sumRows = Object.keys(f.rowShares).reduce((a, k) => a + Math.round(f.rowShares[k] * 100), 0);
        assert.strictEqual(sumRows, Math.round(f.grand * 100), 'filtered rowShares foot');
        if (tl) {
          const sumTl = pickB.reduce((a, b) => a + Math.round((tlB[b] || 0) * 100), 0);
          assert.strictEqual(Math.round(f.grand * 100), sumTl, 'filtered total == timeline sum ' + pickB);
        }
        sub.forEach((r) => {
          if (!r.ioOnly && f.rowShares[key(r)] != null)
            assert.strictEqual(f.rowShares[key(r)], tot.rowShares[key(r)], 'row share unchanged by filter');
        });
      }
      assert.deepStrictEqual(
        noPending(hr._pricingComputeFilteredTotals(rows, sub, e, 'p')), // pendingRows is new (2026-12-18 X1)
        plain(mn._pricingComputeTotals(sub, e, 'p')),
        'hourly filtered == main ' + pickB,
      );
    }
    // no filter: the footer total is the owner total (the plain compute of the same rows can only be lower: one price per item is the highest)
    const fAll = wb._pricingComputeFilteredTotals(rows, rows, e, 'p', 'recommended');
    assert.deepStrictEqual(plain([fAll.grand, fAll.phase1, fAll.phase2, fAll.rowShares, fAll.method]), plain([tot.grand, tot.phase1, tot.phase2, tot.rowShares, tot.method]));
    assert.ok(fAll.grand >= wb._pricingComputeTotals(rows, e, 'p').grand);
  }
  assert.ok(subsets > 200, 'enough subsets ran: ' + subsets);
  ok('building filter (workbook): any subset == sum of those buildings in Summary/timeline; Hourly == main (' + subsets + ' subsets)');
}

// 12. A fixed-price row (the building power meter, Matt 2026-11-19): 5000 x qty in both methods, never in the workbook input, never re-shared.
{
  const meter = (id, b, qty) => ({
    id,
    building: b,
    item: 'Building power meter',
    phase: 1,
    qty,
    ioOnly: false,
    noSku: false,
    engReview: false,
    unitPrice: 5000,
    partsUnitPrice: 5000,
    partsLineTotal: 5000 * qty,
    installHours: 0,
    installLaborRate: RATE,
    installLaborTotal: 0,
    lineTotal: 5000 * qty,
    fixedPrice: true,
    oppKey: 'powerMeter',
  });
  const T0 = tiers();
  const T = { compliance: T0.compliance, recommended: T0.recommended.concat([meter('m1', 'Alpha', 1), meter('m2', 'Beta', 2)]), 'full-scope': T0['full-scope'] };
  const wbc = make(PEJS(), { en_pricing_catalog: catalog }, T);
  const base = wbc._pricingComputeTotals(T0.recommended, est, 'p');
  const withM = wbc._pricingComputeTotals(T.recommended, est, 'p');
  assert.strictEqual(withM.method, 'workbook');
  assert.strictEqual(withM.grand, base.grand + 15000, 'workbook: tier total = other rows + 5000 x 3 meters');
  assert.strictEqual(withM.phase1, base.phase1 + 15000);
  assert.strictEqual(withM.phase2, base.phase2);
  assert.strictEqual(withM.rowShares.m1, 5000);
  assert.strictEqual(withM.rowShares.m2, 10000);
  ['h1', 'h2', 's1', 's2'].forEach((k) => assert.strictEqual(withM.rowShares[k], base.rowShares[k], 'other row share unchanged ' + k));
  assert.deepStrictEqual(plain(withM.workbook.input), plain(base.workbook.input), 'workbook input has no meter parts or hours');
  const sumRows = Object.keys(withM.rowShares).reduce((a, k) => a + withM.rowShares[k], 0);
  assert.strictEqual(sumRows, withM.grand, 'row shares foot to the tier total');
  const ch = withM.workbook.chain;
  assert.strictEqual(ch[ch.length - 1].amount, withM.grand, 'the steps of "how this total is built" end at the tier total');
  assert.strictEqual(ch.filter((c) => c.key === 'fixed')[0].amount, 15000);
  // a typed part price on a fixed row changes nothing
  const store2 = { en_pricing_catalog: catalog, en_pricing_workbook_p: { partPrices: { m1: 1 } } };
  const wb2 = make(PEJS(), store2, T);
  assert.strictEqual(wb2._pricingComputeTotals(T.recommended, est, 'p').grand, withM.grand, 'typed part price ignored for a fixed row');
  // hourly: the meter is 5000 x qty on top
  const hrc = make(PEJS(), { en_pricing_catalog: catalog, en_pricing_workbook_p: { method: 'hourly' } }, T);
  const hb = hrc._pricingComputeTotals(T0.recommended, est, 'p');
  const hm = hrc._pricingComputeTotals(T.recommended, est, 'p');
  assert.strictEqual(hm.grand, hb.grand + 15000, 'hourly: tier total = other rows + 5000 x 3 meters');
  // summary data: tier totals and the per-building amounts
  const sd = wbc._pricingComputeSummaryData('p', est);
  // v472 (Matt 2026-12-15): the owner total has one price per item over the options, so it is at least the rows priced alone; the meters stay at 5000 each (one price already)
  const ownRec = sd.tierTotals.recommended;
  assert.ok(ownRec.grand >= withM.grand, 'owner total is at least the plain total of the rows');
  assert.strictEqual(ownRec.rowShares.m1, 5000, 'the fixed meter keeps its price in the owner total');
  assert.strictEqual(ownRec.rowShares.m2, 10000);
  const bsum = sd.buildings.reduce((a, b) => a + b.tiers.recommended.total, 0);
  assert.strictEqual(Math.round(bsum * 100), Math.round(ownRec.grand * 100), 'per-building amounts foot to the tier total');
  // a tier with only meters
  const only = wbc._pricingComputeTotals([meter('m1', 'Alpha', 1)], est, 'p');
  assert.strictEqual(only.grand, 5000, 'only meters: 5000');
  // sharing a subtotal over lines keeps a fixed line
  const lines = wbc._auditEstShareLines(
    [{ item: 'a', lineTotal: 300 }, { item: 'b', lineTotal: 100 }, { item: 'm', lineTotal: 5000, fixedPrice: true }],
    5800,
  );
  assert.deepStrictEqual(lines.map((l) => l.lineTotal), [600, 200, 5000], 'shared lines: the fixed line keeps 5000, the rest share 800');
  // condensed rows carry the flag
  const cond = wbc._pricingComputeCondensedRows(T.recommended, est);
  assert.strictEqual(cond.hw.filter((x) => x.fixedPrice).length, 1);
  ok('fixed-price row (power meter, Matt 2026-11-19): 5000 x qty in both methods, outside the workbook, totals and shares foot');
}

// 13. Fit to Budget with a fixed-price row (2026-12-17, 0fc1dcd8 Q5): the plan reads the owner totals (_pricingBuildTierTotals), and when the ceiling is below the
// fixed-price rows (the building power meters are never unchecked) the plan says the ceiling cannot be met (fits false); it is never shown as a fit.
{
  const meter = (id, b, qty) => ({
    id, building: b, item: 'Building power meter', phase: 1, qty, ioOnly: false, noSku: false, engReview: false,
    unitPrice: 5000, partsUnitPrice: 5000, partsLineTotal: 5000 * qty, installHours: 0, installLaborRate: RATE, installLaborTotal: 0,
    lineTotal: 5000 * qty, fixedPrice: true, oppKey: 'powerMeter',
  });
  // The same six sensor-and-sequence units as check 4, plus three fixed-price meters (15000).
  const U = [];
  ['A', 'B', 'C', 'D', 'E', 'F'].forEach((b, i) => {
    const h = hw('h' + b, 'Bldg ' + b, 1 + (i % 3), 30 + i * 11.5, 1.25, RATE);
    h._pointKey = 'sat';
    const q = sq('s' + b, 'Bldg ' + b, 1 + (i % 2), 1.5 + i * 0.5, RATE);
    q.seqKey = 'ahu_sat_reset';
    U.push(h, q);
  });
  const T = { compliance: U, recommended: U.concat([meter('m1', 'Bldg A', 1), meter('m2', 'Bldg B', 2)]), 'full-scope': U };
  const store = { en_pricing_catalog: catalog, en_pricing_estimate_p: { rowToggles: {}, manualPrices: {}, laborOverrides: {}, tier: 'recommended' } };
  const c = make(PEJS(), store, T);
  const ownerGrand = (toggles) => c._pricingBuildTierTotals('p', { rowToggles: toggles, manualPrices: {}, laborOverrides: {}, tier: 'recommended' }).tierTotals.recommended.grand;
  const full = ownerGrand({});
  // ceiling 8000 is below the 15000 of the three fixed-price meters: it cannot be met
  store.en_pricing_budget_p = { mode: 'recurring', amount: 8000, denomination: 'lump', termMonths: 12 };
  const low = c._pricingComputeBudgetFitPlan('p');
  assert.strictEqual(low.beforeTotal, full, 'before = the owner total');
  assert.strictEqual(low.fits, false, 'a ceiling below the fixed-price rows is not met: the plan says so');
  assert.ok(low.afterTotal > low.ceiling && low.afterTotal >= 15000, 'after total ' + low.afterTotal + ' stays above the ceiling');
  // a ceiling that can be met: fits true, after total at or under the ceiling
  store.en_pricing_budget_p = { mode: 'recurring', amount: Math.round(full * 0.9), denomination: 'lump', termMonths: 12 };
  const high = c._pricingComputeBudgetFitPlan('p');
  assert.strictEqual(high.fits, true);
  assert.ok(high.afterTotal <= high.ceiling, 'after ' + high.afterTotal + ' <= ceiling ' + high.ceiling);
  ok('budget fit: the plan says plainly when the ceiling cannot be met (fixed-price rows); a reachable ceiling still fits');
}

// 14. Fit to Budget calls the owner a bounded number of times (2026-12-17): at most 8 builds of _pricingBuildTierTotals for 60 units, a plan that fits is a checked owner total.
{
  const U = [];
  for (let i = 0; i < 30; i++) {
    const h = hw('h' + i, 'Bldg ' + i, 1 + (i % 3), 30 + i * 11.5, 1.25, RATE);
    h._pointKey = 'sat';
    const q = sq('s' + i, 'Bldg ' + i, 1 + (i % 2), 1.5 + i * 0.5, RATE);
    q.seqKey = 'ahu_sat_reset';
    U.push(h, q);
  }
  const T = { compliance: U, recommended: U, 'full-scope': U };
  const store = { en_pricing_catalog: catalog, en_pricing_estimate_p: { rowToggles: {}, manualPrices: {}, laborOverrides: {}, tier: 'recommended' } };
  const c = make(PEJS(), store, T);
  const ownerOf = c._pricingBuildTierTotals;
  let calls = 0;
  c._pricingBuildTierTotals = function () {
    calls++;
    return ownerOf.apply(this, arguments);
  };
  const full = ownerOf('p', { rowToggles: {}, manualPrices: {}, laborOverrides: {}, tier: 'recommended' }).tierTotals.recommended.grand;
  for (const frac of [0.9, 0.6, 0.3]) {
    store.en_pricing_budget_p = { mode: 'recurring', amount: Math.round(full * frac), denomination: 'lump', termMonths: 12 };
    calls = 0;
    const plan = c._pricingComputeBudgetFitPlan('p');
    assert.ok(calls <= 8, 'owner builds ' + calls + ' <= 8 at ' + frac);
    assert.strictEqual(plan.fits, true);
    const tg = {};
    plan.excludeKeys.forEach((k) => (tg[k] = false));
    assert.strictEqual(plan.afterTotal, ownerOf('p', { rowToggles: tg, manualPrices: {}, laborOverrides: {}, tier: 'recommended' }).tierTotals.recommended.grand, 'after = the owner total of the plan');
    assert.ok(plan.afterTotal <= plan.ceiling);
  }
  ok('budget fit: at most 8 owner builds for 60 units, the after total is the checked owner total');
}

console.log('\n' + n + ' checks passed');
