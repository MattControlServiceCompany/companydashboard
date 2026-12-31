// The kept summary of _pricingComputeSummaryData (app/pricing-estimator.js) must equal the summary computed with the keep switched off,
// after every kind of change to the data. SYNTHETIC data only. Real app/db.js and real app/pricing-estimator.js in one node vm; a fake sync server for the remote change.
// The tier rows are built from the store (stubs of the row builders), so a change of the store changes the result.
// Also proves the test can fail: the same scenarios run on a db.js with no version bump, and on a build that hands out the kept object itself.
// Run: node tools/test-pricing-summary-cache.js   (exit 0 = all pass)
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\r').join('');
const { loadSavingsOwners } = require('./savings-sandbox.js');

function makeServer(initial) {
  const rows = {};
  Object.keys(initial).forEach((k) => (rows[k] = { value: initial[k], version: 1, hash: 'h' + k + '1' }));
  const ok = (body) => ({ ok: true, status: 200, json: async () => body });
  const fetchImpl = async (u, o) => {
    if (o && o.method === 'PUT') {
      const b = JSON.parse(o.body);
      const cur = rows[b.key];
      const version = cur ? cur.version + 1 : 1;
      rows[b.key] = { value: b.value, version, hash: 'h' + b.key + version };
      return ok({ version, hash: rows[b.key].hash, deleted: false });
    }
    if (/manifest=1/.test(u)) return ok(Object.keys(rows).map((k) => ({ key: k, version: rows[k].version, hash: rows[k].hash, deleted: false })));
    const keys = decodeURIComponent(String(u).split('keys=')[1] || '').split(',').filter(Boolean);
    return ok(keys.filter((k) => rows[k]).map((k) => Object.assign({ key: k, deleted: false }, rows[k])));
  };
  return { rows, fetchImpl };
}

const el = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} }, innerHTML: '' });
const RATE = 170;
// One browser: real db.js + real pricing-estimator.js. Row builders are stubs that read the store.
function browser(server, dbSrc, peSrc) {
  dbSrc = dbSrc.replace('  return {\n    warmCache,', '  return {\n    __t: { _hydrate },\n    warmCache,');
  const store = {};
  const win = {
    addEventListener() {},
    dispatchEvent() {},
    location: { hostname: 'x' },
    CH_AUTH: { backendMode: () => 'on', isSyncHost: () => true, getToken: () => 'tok', ready: () => Promise.resolve(), getUserId: () => 'u1', getEmail: () => 'u1@example.invalid' },
    SyncClassification: require(path.join(ROOT, 'app', 'sync-classification.js')),
  };
  const sb = Object.assign(win, {
    console: process.env.DBG ? console : { log() {}, warn() {}, error() {} },
    Math, JSON, Object, Array, String, Number, parseFloat, parseInt, isNaN, isFinite, Date, Set, Map, WeakMap, RegExp, Error, Promise, structuredClone,
    TextEncoder, crypto: globalThis.crypto, URL, AbortController,
    CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
    Event: function (t) { this.type = t; },
    navigator: {},
    indexedDB: undefined,
    fetch: server.fetchImpl,
    showToast() {},
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => (store[k] = String(v)),
      removeItem: (k) => delete store[k],
      key: (i) => Object.keys(store)[i] || null,
      get length() { return Object.keys(store).length; },
    },
    document: { getElementById: () => null, createElement: el, head: el(), body: el(), addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: el(), visibilityState: 'visible' },
  });
  sb.window = sb;
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(dbSrc + '\n;this.DB = DB;', sb);
  const DB = sb.DB;
  sb.sget = (k, d) => {
    const v = DB.get(k);
    return v === null || v === undefined ? (d === undefined ? null : d) : v;
  };
  sb.sset = (k, v) => DB.set(k, v);
  vm.runInContext(read('computations/cost-lines.js'), sb);
  loadSavingsOwners(sb, vm, ROOT);
  vm.runInContext(peSrc, sb);
  vm.runInContext(read('app/estimate-workbook.js'), sb);
  vm.runInContext(read('app/audit-estimate.js'), sb);
  // Row builders: every row reads the store (en_budget_synmatrix = the equipment rows, en_pricing_catalog = the price of each part).
  sb.__builds = 0;
  const rowsOf = (tier) => {
    sb.__builds++;
    const matrix = DB.get('en_budget_synmatrix', []);
    const catalog = DB.get('en_pricing_catalog', {});
    const out = [];
    matrix.forEach((m) => {
      if (tier === 'compliance' && m.scope !== 'all') return;
      const price = (catalog['S-' + m.id] || { list: 0 }).list;
      out.push({ id: 'h' + m.id, building: m.building, phase: 1, qty: m.qty, sku: 'S-' + m.id, ioOnly: false, noSku: false, engReview: false, partsLineTotal: +(price * m.qty).toFixed(2), installHours: 1, installLaborRate: RATE, installLaborTotal: m.qty * RATE, lineTotal: +(price * m.qty + m.qty * RATE).toFixed(2) });
      out.push({ id: 's' + m.id, building: m.building, phase: 2, qty: m.qty, seqKey: 'k' + m.id, hrsPerUnit: 2, ioOnly: false, noSku: false, engReview: false, lineTotal: +(m.qty * 2 * RATE).toFixed(2) });
    });
    return out;
  };
  sb.buildComplianceRows = () => rowsOf('compliance');
  sb.buildRecommendedRows = () => rowsOf('recommended');
  sb.buildFullScopeRows = () => rowsOf('full-scope');
  sb._pricingTierRowsSplit = (p, t) => ({ base: rowsOf(t), optional: [] });
  sb._pricingApplyLaborOverrides = (p, r) => r;
  sb._pricingApplyQtyOverrides = (p, r) => r;
  sb.DB.__sb = sb;
  return { sb, DB };
}

// Same value, ignoring the realm of the objects (structuredClone here is the node one, the page is one realm). undefined, NaN and Infinity are kept apart from null.
const canon = (v) => JSON.stringify(v, (k, x) => (x === undefined ? '__undefined' : typeof x === 'number' && !isFinite(x) ? '__' + String(x) : x));
const plainEstimate = (over) => Object.assign({ rowToggles: {}, manualPrices: {}, laborOverrides: {}, installHoursOverrides: {}, qtyOverrides: {}, noteOverrides: {}, tier: 'compliance' }, over || {});
const SEED = {
  en_budget_synmatrix: [{ id: 'a', building: 'Alpha', qty: 3, scope: 'all' }, { id: 'b', building: 'Beta', qty: 5, scope: 'all' }, { id: 'c', building: 'Gamma', qty: 2, scope: 'full' }],
  en_pricing_catalog: { 'S-a': { list: 41.37 }, 'S-b': { list: 12.99 }, 'S-c': { list: 88.2 } },
  en_pricing_estimate_p: plainEstimate(),
};

// Runs every scenario; returns the list of problems (empty = the kept summary always equals the computed one).
async function run(dbSrc, peSrc) {
  const problems = [];
  const server = makeServer(JSON.parse(JSON.stringify(SEED)));
  const { sb, DB } = browser(server, dbSrc, peSrc);
  await DB.warmCache();
  await DB.__t._hydrate();
  const P = 'p';
  // The three kept functions, each read twice (first read after a change, second read from the keep) and once with the keep off.
  const reads = {
    summary: () => sb._pricingComputeSummaryData(P, sb._pricingGetEstimate(P)),
    tierTotals: () => sb._pricingBuildTierTotals(P, sb._pricingGetEstimate(P)),
    optionSavings: () => {
      const est = sb._pricingGetEstimate(P);
      // rows and totals of Recommended from the owner build (keep off, so this read does not use the keep under test)
      const off = sb._pricingKeepOff;
      sb._pricingKeepOff = true;
      const b2 = sb._pricingBuildTierTotals(P, est);
      sb._pricingKeepOff = off;
      return sb._pricingOptionSavingsEstimate(P, b2.perTier.recommended, est, b2.tierTotals.recommended);
    },
  };
  const summary = (off) => {
    sb._pricingKeepOff = off;
    return reads.summary();
  };
  const check = (label) => {
    let grand = null;
    Object.keys(reads).forEach((name) => {
      sb._pricingKeepOff = false;
      const kept1 = reads[name]();
      const kept2 = reads[name]();
      sb._pricingKeepOff = true;
      const fresh = reads[name]();
      sb._pricingKeepOff = false;
      try {
        assert.strictEqual(canon(kept1), canon(fresh));
        assert.strictEqual(canon(kept2), canon(fresh));
      } catch (e) {
        problems.push(label + ' / ' + name + ': kept result differs from the computed one');
      }
      if (name === 'summary') grand = fresh.tierTotals.recommended.grand;
    });
    return grand;
  };
  const totals = {};
  totals.first = check('first load');
  DB.set('en_budget_synmatrix', DB.get('en_budget_synmatrix').map((m) => (m.id === 'a' ? Object.assign({}, m, { qty: 9 }) : m))); // matrix edit
  totals.matrix = check('matrix edit');
  DB.set('en_pricing_estimate_p', plainEstimate({ rowToggles: { hb: false }, laborOverrides: { ha: 1 } })); // estimate edit
  totals.estimate = check('estimate edit');
  DB.set('en_pricing_catalog', Object.assign({}, DB.get('en_pricing_catalog'), { 'S-a': { list: 99.5 } })); // catalog / price change
  totals.catalog = check('catalog price change');
  DB.set('en_pricing_estimate_p', plainEstimate({ rowToggles: { hb: true, sc: false }, tier: 'recommended' })); // option toggle
  totals.toggle = check('option toggle');
  // remote change through the db.js hydrate path: another browser wrote a new matrix to the server
  server.rows.en_budget_synmatrix = { value: [{ id: 'a', building: 'Alpha', qty: 1, scope: 'all' }, { id: 'd', building: 'Delta', qty: 4, scope: 'all' }], version: 50, hash: 'hremote' };
  server.rows.en_pricing_catalog = { value: { 'S-a': { list: 10 }, 'S-d': { list: 20 } }, version: 50, hash: 'hremotecat' };
  await DB.__t._hydrate();
  totals.remote = check('remote change (hydrate)');
  if (new Set(Object.values(totals)).size < 6) problems.push('scenarios did not move the total: ' + JSON.stringify(totals));
  // the keep is used: nothing changed, the rows are not built again
  summary(false);
  const before = sb.__builds;
  summary(false);
  reads.tierTotals();
  if (sb.__builds !== before) problems.push('an unchanged read built the rows again');
  // the site event log is written at any moment and holds no input of a calculation: it must not empty the keep
  summary(false);
  const beforeEv = sb.__builds;
  DB.set('en_site_events_2026-12', [{ id: 'ev1', t: 'x' }]);
  summary(false);
  if (sb.__builds !== beforeEv) problems.push('a write of the site event log emptied the keep');
  // the active matrix project is part of the key
  sb._emActivePid = 'other';
  summary(false);
  if (sb.__builds === before) problems.push('a change of window._emActivePid did not recompute');
  // warm-up: after a change, the idle warm-up computes the summary; the next read builds no rows and equals the computed one
  DB.set('en_budget_synmatrix', DB.get('en_budget_synmatrix').map((m) => (m.id === 'b' ? Object.assign({}, m, { qty: 6 }) : m)));
  // the sync record that the site writes a moment after the save is no data change: the counter stays (else each kept result is built again after every save)
  const verOfSave = DB.dataVersion();
  const markOfSave = JSON.stringify(DB.get('ch_rv::en_budget_synmatrix') || null);
  for (let i = 0; i < 100 && JSON.stringify(DB.get('ch_rv::en_budget_synmatrix') || null) === markOfSave; i++) await new Promise((r) => setTimeout(r, 10));
  if (JSON.stringify(DB.get('ch_rv::en_budget_synmatrix') || null) === markOfSave) problems.push('no sync record was written after the save: this check proves nothing');
  if (DB.dataVersion() !== verOfSave) problems.push('the sync record of a save counted as a data change');
  sb._pricingKeepOff = false;
  sb._pricingWarmKeep(P);
  await new Promise((r) => setTimeout(r, 50));
  const afterWarm = sb.__builds;
  const warmRead = reads.summary();
  if (sb.__builds !== afterWarm) problems.push('the read after the warm-up built the rows again');
  sb._pricingKeepOff = true;
  const warmFresh = reads.summary();
  sb._pricingKeepOff = false;
  if (canon(warmRead) !== canon(warmFresh)) problems.push('the read after the warm-up differs from the computed one');
  // a pending write holds the warm-up back
  const realPending = sb.DB.hasPendingWrites;
  sb.DB.hasPendingWrites = () => true;
  DB.set('en_budget_synmatrix', DB.get('en_budget_synmatrix').map((m) => (m.id === 'b' ? Object.assign({}, m, { qty: 7 }) : m)));
  const b4 = sb.__builds;
  sb._pricingWarmKeep(P);
  await new Promise((r) => setTimeout(r, 50));
  if (sb.__builds !== b4) problems.push('the warm-up ran while a write was pending');
  sb.DB.hasPendingWrites = realPending;
  // a caller changes what it received (report-engine.js adds fields): the next read must not see it
  sb._pricingKeepOff = false;
  const mine = summary(false);
  mine.opps = ['written by a caller'];
  mine.tierTotals.recommended.grand = -1;
  mine.perTier.recommended.length = 0;
  const next = summary(false);
  if (next.opps !== undefined || next.tierTotals.recommended.grand === -1 || next.perTier.recommended.length === 0) problems.push('a caller change leaked into the next read');
  const fresh = summary(true);
  try {
    assert.strictEqual(canon(next), canon(fresh));
  } catch (e) {
    problems.push('after a caller change the kept summary differs from the computed one');
  }
  return problems;
}

(async () => {
  const dbSrc = read('app/db.js');
  const peSrc = read('lib/calc-trace.js') + read('computations/measure-savings.js') + read('app/pricing-estimator.js');
  let failed = 0;
  const t = (name, ok, detail) => {
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n     ' + detail));
    if (!ok) failed++;
  };
  const real = await run(dbSrc, peSrc);
  t('kept summary equals the computed summary after first load, matrix edit, estimate edit, catalog change, option toggle, remote change; key + copy checks', real.length === 0, real.join(' | '));
  // The test must be able to fail:
  const noBump = await run(dbSrc.split('_dataVer++').join('0'), peSrc);
  t('MUTATION: db.js without the version bump is caught', noBump.length > 0, 'no problem found');
  const noCopy = await run(dbSrc, peSrc.split('structuredClone(hit.v)').join('hit.v').split('{ v: structuredClone(result) }').join('{ v: result }'));
  t('MUTATION: handing out the kept object itself is caught', noCopy.length > 0, 'no problem found');
  const noPid = await run(dbSrc, peSrc.split("String(window._emActivePid || '') + '|' + ").join(''));
  t('MUTATION: a key without the active matrix project is caught', noPid.length > 0, 'no problem found');
  const noWarm = await run(dbSrc, peSrc.split("      _pricingComputeSummaryData(projId, _pricingGetEstimate(projId));\r\n    } catch").join('    } catch').split("      _pricingComputeSummaryData(projId, _pricingGetEstimate(projId));\n    } catch").join('    } catch'));
  t('MUTATION: a warm-up that computes nothing is caught', noWarm.length > 0, 'no problem found');
  const noWait = await run(dbSrc, peSrc.split('window.DB.hasPendingWrites()').join('false'));
  t('MUTATION: a warm-up that ignores a pending write is caught', noWait.length > 0, 'no problem found');
  const BUMP = 'if (!_isEventKey(key) && !String(key).startsWith(RV_PREFIX)) _dataVer++;';
  t('the line of app/db.js that counts a data change is found', dbSrc.split(BUMP).length === 2, 'the two mutations below change nothing');
  const evBump = await run(dbSrc.replace(BUMP, 'if (!String(key).startsWith(RV_PREFIX)) _dataVer++;'), peSrc);
  t('MUTATION: a version bump for the site event log is caught', evBump.length > 0, 'no problem found');
  const rvBump = await run(dbSrc.replace(BUMP, 'if (!_isEventKey(key)) _dataVer++;'), peSrc);
  t('MUTATION: a version bump for the sync record of a key is caught', rvBump.length > 0, 'no problem found');
  if (noBump.length) console.log('     (no-bump build: ' + noBump.join(' | ') + ')');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log('FAIL error\n' + (e && e.stack));
  process.exit(1);
});
