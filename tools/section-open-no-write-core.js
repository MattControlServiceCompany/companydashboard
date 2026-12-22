// tools/section-open-no-write-core.js (run by tools/test-section-open-no-write.js = synthetic part and tools/test-section-open-no-write-real.js = real-data part): SECTION TEST S0 (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2).
// OPENING a page must not change client data. Opens every sidebar view, every project tab and section, every Utility Data building
// panel and meter tab, for each synthetic project (tools/section-seed.js), and fails on:
//   - any console error, page error or thrown exception
//   - any data write (DB.set / DB.remove / DB.clear / localStorage) except ch_* prefs and en_site_events_* (the event log)
//   - visible error text on the page (undefined, NaN, [object Object], Infinity, an error pane, a thrown message)
//   - any difference between the stored data before and after the whole sweep (the safety net for a late or hidden write)
// Part 5b: a contracted project WITHOUT frozen baselines. The first page load writes `baseline.contractFrozen` once (app/utility-data.js:345-347,
// the approved freeze, registry U4b); the second load writes nothing; a meter that is already frozen is not rewritten; the frozen record
// matches the stored baseline months.
// Real-data mode (read-only, counts only, no names; part 'real'): node tools/test-section-open-no-write-real.js <backup.json>   or env CH_GATE_DATA.
// The two test files set CH_S0_PART ('synth' or 'real'); each file stays under the 150 s the gate allows (240 s limit, 6 parallel jobs).
//   The backup is restored into a fresh headless profile through the real restore engine (as scripts/regression-gate.js does).
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-open-no-write.js   and   ... test-section-open-no-write-real.js [backup.json]
// APP_ROOT=<tree> runs the test against another copy of the app (used to prove the test fails on an injected write or error).
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./section-test-lib.js');
const seed = require('./section-seed.js');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
const PART = process.env.CH_S0_PART || 'synth';
let openApp = null; // the app that is open now; closed on SIGTERM so its profile folder is deleted
const T0 = Date.now();
let passed = 0;
let failed = 0;
const check = (cond, msg) => {
  if (cond) passed++;
  else failed++;
  console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
};
const SECTIONS = ['matrix', 'facility-audit', 'setpoints', 'bas-trends', 'bas-alarms', 'overview', 'contacts', 'hours', 'docs', 'estimate', 'budget'];
const VIEWS = ['home', 'projects', 'utility', 'pdf', 'drawings', 'specs', 'webctrl', 'trendgraphs', 'vavcheck', 'ems'];
const METER_TABS = ['bills', 'norm', 'baseline', 'stats', 'perf', 'pipeline'];
const PANELS = ['toggleBldgStatsPanel', 'toggleBldgPerfPanel', 'toggleBldgSavProjPanel'];
const counts = { views: 0, projects: 0, tabs: 0, sections: 0, buildings: 0, panels: 0, meters: 0, meterTabs: 0, embeddedMeters: 0 };

// The stored values (what DB.get returns) before and after a sweep. Any change fails: a changed value, and a key that gained an
// empty container ({} or []) or lost one. An open never attaches a default to stored data (backlog 191c5db9).
function reportStoreDiff(diffs, what) {
  diffs.slice(0, 30).forEach((d) => console.log('  FAIL: a value in memory was changed by an open: ' + d.key.replace(/_\d{6,}.*$/, '_<id>') + ' ' + d.paths.slice(0, 3).join('; ')));
  check(diffs.length === 0, 'stored data (every key except ch_* and the event log) is unchanged by ' + what + ' (' + diffs.length + ' keys changed)');
}

// ---- the sweep: every open is one S.open record; a failed open prints its own line ----
async function sweep(S, label, limit) {
  const page = S.page;
  const lim = limit || { bldgs: 99, meters: 99, embedded: true };
  for (const v of VIEWS) {
    await S.open(label + 'view:' + v, (id) => sv(id, document.querySelector(`.s-item[onclick*="'${id}'"]`)), v);
    counts.views++;
  }
  const projs = await page.evaluate(() => DB.get('en_projects', []).map((p) => p.id));
  let pi = 0;
  for (const pid of projs) {
    pi++;
    counts.projects++;
    await S.open(label + 'P' + pi + ' openDetail', (id) => openDetail(id), pid);
    const tabs = await page.evaluate(() => [...document.querySelectorAll('#pdTabBar button[data-tab]')].map((b) => b.dataset.tab));
    for (const t of tabs) {
      await S.open(label + 'P' + pi + ' tab:' + t, (tab) => sPTab(tab, document.querySelector(`#pdTabBar button[data-tab="${tab}"]`)), t);
      counts.tabs++;
    }
    for (const sub of SECTIONS) {
      await S.open(label + 'P' + pi + ' section:' + sub, (s) => { const r = projTabResolve(s); sPTab(r.tab, null, s); }, sub);
      counts.sections++;
    }
    // Utility Data inside the project tab: each building, each meter pill, each meter tab
    if (lim.embedded === false) continue;
    await S.open(label + 'P' + pi + ' tab:utility again', (tab) => sPTab(tab, document.querySelector(`#pdTabBar button[data-tab="${tab}"]`)), 'utility');
    const blds = await page.evaluate((id) => getUDBldgs(id).map((b) => b.id), pid);
    for (const b of blds.slice(0, lim.bldgs)) {
      await S.open(label + 'P' + pi + ' embedded building ' + b, (a) => projUDSelectBldg(a.pid, a.b), { pid, b });
      const n = await page.evaluate((id) => document.querySelectorAll('#proj-ud-body-' + id + ' button.ma-meter-pill').length, pid);
      for (let i = 0; i < Math.min(n, lim.meters); i++) {
        await S.open(label + 'P' + pi + ' embedded meter pill ' + i, (a) => { const el = document.querySelectorAll('#proj-ud-body-' + a.pid + ' button.ma-meter-pill')[a.i]; if (el) el.click(); }, { pid, i });
        counts.embeddedMeters++;
        for (const tab of METER_TABS) { await S.open(label + 'P' + pi + ' embedded meter ' + i + ' tab:' + tab, (tb) => maSetTab(tb), tab); counts.meterTabs++; }
      }
    }
  }
  // The standalone Utility Data view: project, building, three building panels, meter, six meter tabs
  await S.open(label + 'view:utility (workspace)', () => sv('utility', document.querySelector(`.s-item[onclick*="'utility'"]`)));
  pi = 0;
  for (const pid of projs) {
    pi++;
    await S.open(label + 'P' + pi + ' udSelectProj', (id) => udSelectProj(id), pid);
    const blds = await page.evaluate((id) => getUDBldgs(id).filter((b) => (b.meters || []).some((m) => (m.bills || []).length)).map((b) => ({ id: b.id, meters: b.meters.filter((m) => (m.bills || []).length).map((m) => m.id) })), pid);
    let bi = 0;
    for (const b of blds.slice(0, lim.bldgs)) {
      bi++;
      counts.buildings++;
      await S.open(label + 'P' + pi + 'B' + bi + ' udSelectBldg', (id) => udSelectBldg(id), b.id);
      for (const fn of PANELS) { await S.open(label + 'P' + pi + 'B' + bi + ' ' + fn, (n) => window[n](), fn); counts.panels++; }
      let mi = 0;
      for (const mid of b.meters.slice(0, lim.meters)) {
        mi++;
        counts.meters++;
        await S.open(label + 'P' + pi + 'B' + bi + 'M' + mi + ' udSelectMeter', (id) => udSelectMeter(id), mid);
        for (const tab of METER_TABS) { await S.open(label + 'P' + pi + 'B' + bi + 'M' + mi + ' tab:' + tab, (tb) => maSetTab(tb), tab); counts.meterTabs++; }
      }
    }
  }
}

function reportSweep(S, from, what) {
  const recs = S.results.slice(from);
  const bad = recs.filter((r) => !r.ok);
  bad.slice(0, 25).forEach((r) => console.log('  FAIL: ' + lib.describe(r)));
  if (bad.length > 25) console.log('  ... and ' + (bad.length - 25) + ' more failing opens');
  check(bad.length === 0, what + ': ' + recs.length + ' opens, ' + bad.length + ' with an error, a data write or visible error text');
  return recs;
}

async function syntheticRun(srv) {
  console.log('[S0] synthetic data (tools/section-seed.js)');
  const S = await lib.openApp('s0-synth', REPO, srv.base);
  openApp = S;
  try {
    const A = seed.CUST.A;
    const utilKey = 'en_utility_' + A;
    const bldgA1 = seed.BLDG.A1;
    const bldgA2 = seed.BLDG.A2;
    // ---------------- 5b step 1: nothing frozen -> the first load freezes, once
    const plain = seed.buildBackup();
    await S.restore(plain);
    const w1 = await S.takeWrites();
    const utilWrites1 = w1.data.filter((w) => w.k === utilKey);
    console.log('[5b] first load data writes: ' + w1.data.map((w) => w.k + (w.same ? '(same)' : '')).join(', '));
    check(utilWrites1.length === 1, '5b first load writes the contracted customer data exactly once (writes: ' + utilWrites1.length + ')');
    check(w1.data.every((w) => w.k === utilKey), '5b first load writes nothing else but that key (others: ' + w1.data.filter((w) => w.k !== utilKey).map((w) => w.k).join(', ') + ')');
    const stored1 = await S.page.evaluate((k) => JSON.parse(JSON.stringify(DB.get(k))), utilKey);
    // Derived caches (DB.DERIVED_METER_FIELDS: _reg, _savingsCache ...) are stored but are not client data (never in a backup); ignore them.
    const derived = await S.derivedMeterFields();
    const derivedRe = lib.derivedPathRe(derived);
    const diffs = lib.jsonDiff(plain[utilKey], stored1).filter((p) => !derivedRe.test(p));
    check(diffs.length > 0 && diffs.every((p) => /\.baseline\.contractFrozen/.test(p)), '5b the only changes are inside baseline.contractFrozen (' + diffs.length + ' paths; others: ' + diffs.filter((p) => !/\.baseline\.contractFrozen/.test(p)).slice(0, 3).join(', ') + ')');
    const allMeters = stored1.buildings.flatMap((b) => b.meters.map((m) => ({ b: b.id, m })));
    check(allMeters.length === 6 && allMeters.every((x) => x.m.baseline && x.m.baseline.contractFrozen), '5b all ' + allMeters.length + ' meters of the contracted project are frozen');
    // the frozen record equals the stored baseline: same months; each electric month has the stored bills' kWh
    check(allMeters.every((x) => JSON.stringify(x.m.baseline.contractFrozen.months) === JSON.stringify(x.m.baseline.months)), '5b frozen months equal the stored baseline months for every meter');
    const el = allMeters.find((x) => x.m.id === seed.METER.elec).m;
    const fz = el.baseline.contractFrozen;
    const mo = fz.moMap || {};
    console.log('[5b] frozen record keys: ' + Object.keys(fz).join(',') + ' | moMap keys: ' + Object.keys(mo).join(','));
    const eMap = mo.elecByMo || mo.kwhByMo || mo.byMo;
    const billKwhByMo = {};
    el.bills.forEach((b) => { if (seed.BASELINE_MONTHS.includes(b.start.slice(0, 7))) billKwhByMo[b.start.slice(0, 7)] = b.kwh; });
    // moMap is keyed by calendar month (1-12) of the baseline year
    const frozenKwh = [];
    if (eMap) Object.keys(eMap).forEach((k) => { const r = eMap[k]; frozenKwh.push(r && typeof r === 'object' ? r.kwh : r); });
    const storedKwh = seed.BASELINE_MONTHS.map((ym) => billKwhByMo[ym]);
    check(eMap && frozenKwh.length === 12 && storedKwh.every((v, i) => Math.abs(Number(frozenKwh[i]) - v) < 0.01), '5b frozen electric kWh by month equal the stored baseline-year bills (' + frozenKwh.length + ' months)');
    // second load: nothing written, stored data byte-equal
    const dump1 = await S.dump();
    await S.reload();
    const w2 = await S.takeWrites();
    check(w2.data.length === 0, '5b second load writes nothing (' + w2.data.map((w) => w.k).join(', ') + ')');
    const d12 = lib.diffDumps(dump1, await S.dump(), derivedRe);
    check(d12.length === 0, '5b stored data after the second load equals the first (' + d12.map((d) => d.key + ' ' + d.paths.join('; ')).join(' | ') + ')');

    // ---------------- 5b step 2: building 1 frozen (records the app made), building 2 not
    const overlay = {};
    stored1.buildings.filter((b) => b.id === bldgA1).forEach((b) => b.meters.forEach((m) => (overlay[m.id] = m.baseline.contractFrozen)));
    const mixed = seed.buildBackup({ frozenOverlay: overlay });
    await S.restore(mixed);
    const w3 = await S.takeWrites();
    const stored3 = await S.page.evaluate((k) => JSON.parse(JSON.stringify(DB.get(k))), utilKey);
    const a1 = stored3.buildings.find((b) => b.id === bldgA1);
    const a2 = stored3.buildings.find((b) => b.id === bldgA2);
    check(a1.meters.every((m) => JSON.stringify(m.baseline.contractFrozen) === JSON.stringify(overlay[m.id])), '5b an already frozen meter is not rewritten (building 1: ' + a1.meters.length + ' meters byte-equal)');
    check(a2.meters.every((m) => m.baseline.contractFrozen), '5b the unfrozen building is frozen on load (building 2: ' + a2.meters.length + ' meters)');
    check(w3.data.filter((w) => w.k === utilKey).length === 1 && w3.data.every((w) => w.k === utilKey), '5b mixed project: one write of the customer data, no other data key (' + w3.data.map((w) => w.k).join(', ') + ')');
    await S.reload();
    const w4 = await S.takeWrites();
    check(w4.data.length === 0, '5b mixed project, second load writes nothing (' + w4.data.map((w) => w.k).join(', ') + ')');

    // ---------------- the sweep
    console.log('[S0] sweep: open every view, tab, section, building panel and meter tab (3 synthetic projects)');
    await S.snapshot('beforeSweep');
    const from = S.results.length;
    await sweep(S, '');
    await S.page.waitForTimeout(2500); // late debounced saves
    const lateWrites = await S.takeWrites();
    await S.snapshot('afterSweep');
    reportSweep(S, from, 'synthetic sweep');
    check(lateWrites.data.length === 0, 'no data write after the sweep settled (' + lateWrites.data.map((w) => w.k).join(', ') + ')');
    const dsw = await S.diffSnapshots('beforeSweep', 'afterSweep', derivedRe);
    reportStoreDiff(dsw, 'the whole sweep');
    check(S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, 'no console or page error during the page loads or between opens (' + S.loadErrors.concat(S.errors, S.pageErrors).slice(0, 2).join(' | ') + ')');
    console.log('[S0] requests to other hosts aborted: ' + S.blockedRequests.length + (S.blockedRequests.length ? ' (' + [...new Set(S.blockedRequests.map((u) => u.replace(/^https?:\/\//, '').split('/')[0]))].join(', ') + ')' : ''));
  } finally {
    await S.close();
  }
}

async function realRun(srv) {
  console.log('[S0] real-data mode (read-only; counts only): ' + path.basename(REAL));
  const S = await lib.openApp('s0-real', REPO, srv.base);
  openApp = S;
  try {
    const data = JSON.parse(fs.readFileSync(REAL, 'utf8'));
    await S.restore(data);
    const w = await S.takeWrites();
    // The one designed write at page load: a contracted project whose baselines are not yet frozen gets baseline.contractFrozen
    // once (app/utility-data.js:345-347, registry U4b; part 5b proves it on synthetic data). Allowed only when every changed
    // path of that key is inside baseline.contractFrozen. Any other write fails.
    const derivedReal = lib.derivedPathRe(await S.derivedMeterFields());
    const bare = (k) => String(k).replace(/^[0-9a-f-]{36}::/, '');
    const freezeOnly = [];
    const badWrites = [];
    for (const k of [...new Set(w.data.map((x) => bare(x.k)))]) {
      const stored = await S.page.evaluate((key) => JSON.parse(JSON.stringify(DB.get(key))), k);
      const diffs = k in data ? lib.jsonDiff(data[k], stored).filter((pth) => !derivedReal.test(pth)) : ['(not in the backup)'];
      if (diffs.length && diffs.every((pth) => /\.baseline\.contractFrozen/.test(pth))) freezeOnly.push(k);
      else badWrites.push(k.replace(/_?\d{6,}.*$/, '_<id>') + (diffs.length ? ' ' + diffs.slice(0, 2).join('; ') : ' (same value)'));
    }
    if (freezeOnly.length) console.log('  NOTE: real data: first-load contract baseline freeze (designed, U4b) in ' + freezeOnly.length + ' key(s)');
    check(badWrites.length === 0, 'real data: the page load writes no client data except the designed baseline freeze (' + badWrites.length + ' other writes' + (badWrites.length ? ': ' + badWrites.join(' | ') : '') + ')');
    const n = await S.page.evaluate(() => ({ projects: DB.get('en_projects', []).length, keys: DB.getAllKeys().length }));
    console.log('[S0] real data: ' + n.projects + ' projects, ' + n.keys + ' keys');
    await S.snapshot('beforeReal');
    const from = S.results.length;
    // Explicit file (argv[2]): the full sweep, about 220 s. CH_GATE_DATA alone (the gate, 240 s per test): the short sweep, every view, tab and section, one building and one meter per project.
    await sweep(S, 'real ', process.argv[2] ? { bldgs: 2, meters: 2, embedded: true } : { bldgs: 1, meters: 1, embedded: false });
    await S.page.waitForTimeout(2500);
    const late = await S.takeWrites();
    await S.snapshot('afterReal');
    reportSweep(S, from, 'real-data sweep');
    check(late.data.length === 0, 'real data: no data write after the sweep settled (' + late.data.length + ')');
    const d = await S.diffSnapshots('beforeReal', 'afterReal', lib.derivedPathRe(await S.derivedMeterFields()));
    reportStoreDiff(d, 'the real-data sweep');
    check(S.loadErrors.length === 0, 'real data: no console or page error during the page load (' + S.loadErrors.length + ')');
  } finally {
    await S.close();
  }
}

process.on('SIGTERM', () => {
  Promise.resolve(openApp && openApp.close()).catch(() => {}).finally(() => process.exit(143));
});

(async () => {
  const srv = await require('./section-test-lib.js').startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    if (PART === 'synth') await syntheticRun(srv);
    else if (REAL) await realRun(srv);
    else console.log('  NOTE: no real-data backup (argument or CH_GATE_DATA): real-data part skipped');
  } catch (e) {
    failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
  }
  console.log('[S0] opened: ' + JSON.stringify(counts));
  console.log('[S0] ' + passed + ' passed, ' + failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(failed ? 1 : 0);
})();
