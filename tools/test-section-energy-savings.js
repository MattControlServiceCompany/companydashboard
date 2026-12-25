// tools/test-section-energy-savings.js: SECTION TEST S5 (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S5).
// Project tab "Energy Savings": the measure matrix. Every edit saves at once (change / focusout, no Save button) and every save rewrites the
// WHOLE en_projects array, so each one-edit check diffs the whole array: exactly the edited JSON paths change, every other project and every
// other key is byte-equal (map 12.1 checks 3, 4, 5 and 7).
//   Actions covered, each driven through the real UI (click, type, select, Tab) on a synthetic project:
//     svUpdateMsrField (desc, msrNum, sqft, notes, building), svUpdateMsrVal + svAutoSave (a usage cell), svUpdateMsrSel (the check box),
//     svUpdateMsrRate (row cell, detail input, the rate-guard "Cancel"), svResetMsrRates, svRemoveMeasure, _svAddMeasureFrom, _svRecalcFrom,
//     msrCostLineAdd / msrCostLineSet / msrCostLineDel, svToggleDetail / svToggleColGroup / svToggleAllColGroups (no write).
//   Numbers (map 12.1 check 2, registry S5, S12, B8, B9): the project savings total has ONE owner (projMatrixSavings, app/energy-savings.js).
//     The Energy Savings footer, its summary card, every row, the Energy Graphics "Projected Savings" tile, the Dashboard Projected Savings
//     quarters and the Quarterly Targets row of the report (collectReportData + generateReportHTML) must show that owner's number: one
//     number, several places. The cost line stats equal msrCostSummary (S12).
//   Designed rate method (Matt, 65c77961, tested as it is): a measure with rateSource 'owner' takes the owner's CURRENT rates when the
//     matrix renders (followOwnerMeasureRates; in memory, saved with the next edit); a typed (manual) rate is never touched by it; a contract
//     project follows nothing. Nothing here changes a method.
//   Project B (seed): contract type fixedProject, rates locked. Project D (added by this test, no contract): owner-follow and rate edits.
// Real-data mode (read-only, counts only): node tools/test-section-energy-savings.js <backup.json>  or env CH_GATE_DATA. Checks 1, 2 and 3
//   (open the tab, numbers equal their owner in every place, focus and leave every field with no edit: stored data unchanged).
// KNOWN DEFECT (reported, not fixed here: this test never changes app code): svSelProjId is set only by svSelectProj, which no page calls
//   any more (the sidebar Energy Savings view is gone), so svUpdateMsrField, svUpdateMsrSel, svUpdateMsrVal and svAutoSave do nothing
//   on the project tab. The checks that name "KNOWN DEFECT" fail until that is fixed.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-energy-savings.js [backup.json]
//      (part 'a': groups 1 and 2 and the real-data pass) and the same for tools/test-section-energy-savings-edits.js (part 'b': group 3).
// APP_ROOT=<tree> runs the test against another copy of the app (used to prove the checks pass on a fixed copy and fail on this one).
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./section-test-lib.js');
const seed = require('./section-seed.js');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
const SYNTH_ONLY = process.env.CH_S5_NO_REAL === '1';
const T0 = Date.now();
let passed = 0;
let failed = 0;
const check = (cond, msg) => {
  if (cond) passed++;
  else failed++;
  console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
};
const note = (msg) => console.log('  NOTE: ' + msg);
const clone = (o) => JSON.parse(JSON.stringify(o));
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const PID_B = seed.IDS.B; // contract type fixedProject: rates locked
const PID_D = 900204; // added here: projected savings, NO contract
const B_BLDG1 = seed.BLDG.B1;
const B_BLDG2 = 'bSynC2';
const D_BLDG1 = 'bSynD';
const D_BLDG2 = 'bSynD2';
const MB = ['mSynMsr1', 'mSynMsr2', 'mSynMsr3'];
const MD = ['mSynDMsr1', 'mSynDMsr2', 'mSynDMsr3'];

// ---- synthetic data: the shared seed plus project D and a second building for B and D (additions here only; section-seed.js is not changed) ----
function buildSeed() {
  const b = seed.buildBackup();
  const gasClone = (from, oldId, newId, factor) => {
    const m = JSON.parse(JSON.stringify(from).split(oldId).join(newId));
    (m.bills || []).forEach((bill) => {
      bill.gasCharge = Math.round(bill.gasCharge * factor * 100) / 100;
      bill.totalCost = Math.round((bill.gasCharge + 23.33) * 100) / 100;
    });
    return m;
  };
  const utilA = b['en_utility_' + seed.CUST.A];
  const gasA = utilA.buildings[0].meters[1];
  const elecA = utilA.buildings[0].meters[0];
  // B: a baseline on its meter (so the Dashboard and Energy Graphics show their tiles) and a second building with a dearer gas meter
  const utilB = b['en_utility_' + seed.CUST.B];
  utilB.buildings[0].meters[0].baseline = clone(elecA.baseline);
  utilB.buildings.push({ id: B_BLDG2, name: 'Synth Library Annex', addr: '5 Test St', zip: '66000', sqft: 30000, meters: [gasClone(gasA, 'mSynGasA', 'mSynGasC2', 1.25)] });
  b.en_projects[1].scope.buildingIds = [B_BLDG1, B_BLDG2];
  // D: no contract. Two buildings, an electric and a gas meter in the first, a gas meter (dearer) in the second.
  const elecD = JSON.parse(JSON.stringify(utilB.buildings[0].meters[0]).split('mSynElecC').join('mSynElecD'));
  b['en_utility_cust_900204'] = { buildings: [
    { id: D_BLDG1, name: 'Synth Dept', addr: '4 Test St', zip: '66000', sqft: 20000, meters: [elecD, gasClone(gasA, 'mSynGasA', 'mSynGasD', 1)] },
    { id: D_BLDG2, name: 'Synth Dept Annex', addr: '6 Test St', zip: '66000', sqft: 30000, meters: [gasClone(gasA, 'mSynGasA', 'mSynGasD2', 1.25)] },
  ] };
  b.en_customers.push({ id: 'cust_900204', name: 'Synth Client D' });
  const pd = clone(b.en_projects[1]);
  pd.id = PID_D;
  pd.name = 'SYNTH NoContract';
  pd.customerId = 'cust_900204';
  pd.contractType = 'none';
  pd.scope = { buildingIds: [D_BLDG1, D_BLDG2], meterExcludeIds: [] };
  pd.savingsData.measures.forEach((m, i) => {
    m.id = MD[i];
    m.bldgId = D_BLDG1;
    m.costLines = [];
  });
  // measure 1: follows the owner, saved rates are stale; measure 2: typed (manual) rates; measure 3: saved before rateSource existed (follows the owner)
  pd.savingsData.measures[0].rateSource = 'owner';
  pd.savingsData.measures[0].rates = { kwhSummer: 0.05, kwhWinter: 0.05, kwSummer: 5, kwWinter: 5, thermRate: 0.5, gallonRate: 0 };
  pd.savingsData.measures[0].totalDollar = 111;
  pd.savingsData.measures[1].rateSource = 'manual';
  pd.savingsData.measures[1].rates = { kwhSummer: 0.08, kwhWinter: 0.07, kwSummer: 11, kwWinter: 9, thermRate: 0.9, gallonRate: 0 };
  pd.savingsData.measures[1].totalDollar = 222;
  b.en_projects.push(pd);
  return b;
}

// ---- page-side functions (run in the page, call the owners) ----
function ownerInPage(pid) {
  const sd = getProjSavingsData(pid);
  const sel = sd.measures.filter((m) => m.selected !== false);
  const own = projMatrixSavings(pid, sel);
  const per = {};
  sd.measures.forEach((m) => { per[m.id] = msrAnnualSavings(pid, m); });
  return { total: own.total, quarters: own.quarters, perMeasure: per, matrixTotal: getProjMatrixSavingsTotal(pid), selected: sel.length };
}
function readTabInPage(pid) {
  const txt = (el) => (el ? el.textContent.trim() : null);
  const item = [...document.querySelectorAll('#ptab-savings .bl-item')].find((i) => txt(i.querySelector('.bl-lbl')) === 'Projected Savings $');
  const rows = {};
  document.querySelectorAll('#ptab-savings td.sv-total-cell[id^="sv-pg-total-"]').forEach((td) => { rows[td.id.replace('sv-pg-total-', '')] = td.textContent.trim(); });
  return { foot: txt(document.querySelector('#ptab-savings .sv-foot-total')), summary: item ? txt(item.querySelector('.bl-val')) : null, rows };
}
function readDashInPage() {
  const el = [...document.querySelectorAll('#ptab-dashboard div')].find((d) => d.children.length === 0 && d.textContent.trim() === 'Projected Savings' && /Q1/.test(d.parentElement.innerText));
  if (!el) return null;
  const lines = el.parentElement.innerText.split('\n').map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (let q = 1; q <= 4; q++) { const i = lines.indexOf('Q' + q); out.push(i >= 0 ? lines[i + 1] : null); }
  return out;
}
function reportInPage(pid) {
  const ids = getUDBldgs(pid).map((b) => b.id);
  const d = collectReportData(pid, ids, '2026-12-06', 'annual', null, null);
  const doc = new DOMParser().parseFromString(generateReportHTML(d, null), 'text/html');
  const td = [...doc.querySelectorAll('td')].find((t) => t.textContent.trim() === 'Projected Savings' && t.querySelector('strong'));
  const cells = td ? [...td.parentElement.querySelectorAll('td')].slice(1, 6).map((c) => c.textContent.trim()) : null;
  const sd = getProjSavingsData(pid);
  const own = projMatrixSavings(pid, sd.measures.filter((m) => m.selected !== false));
  const expected = own.quarters.map((v) => _fmtUSD(v, '$0')).concat([_fmtUSD(own.quarters.reduce((s, v) => s + v, 0), '$0')]);
  return { annualTarget: d.contract.annualTarget, quarterlyTargets: d.contract.quarterlyTargets, cells, expected };
}
const usd0 = (v) => (v > 0 ? '$' + Math.round(v).toLocaleString('en-US') : '—');
const usd2 = (v) => (v !== 0 ? '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—');

// ---- driving the page ----
async function openTab(S, pid, tab) {
  await S.page.evaluate((id) => { if (String(window._activeProjId) !== String(id)) openDetail(id); }, pid);
  await S.page.waitForTimeout(350);
  await S.page.click('#pdTabBar button[data-tab="' + tab + '"]');
  await S.page.waitForTimeout(tab === 'energygfx' ? 1600 : tab === 'dashboard' ? 1300 : 700);
}
const rowSel = (mid) => '#sv-pg-msr-row-' + mid;
const detSel = (mid) => '#sv-detail-' + mid;
async function typeInto(S, selector, text) {
  await S.page.fill(selector, String(text));
  await S.page.press(selector, 'Tab'); // leaving the field: change + focusout
  await S.page.waitForTimeout(150);
}
async function openDetail(S, mid) {
  if (await S.page.isVisible(detSel(mid))) return;
  await S.page.click('#sv-dtog-' + mid);
  await S.page.waitForTimeout(120);
}
async function readProjects(S) { return S.page.evaluate(() => JSON.parse(JSON.stringify(DB.get('en_projects', [])))); }
const idxOf = (projects, id) => projects.findIndex((p) => String(p.id) === String(id));
const msrOf = (projects, pid, mid) => { const p = projects[idxOf(projects, pid)]; return p.savingsData.measures.find((m) => m.id === mid); };
const mpath = (projects, pid, mid, rest) => '[' + idxOf(projects, pid) + '].savingsData.measures[' + projects[idxOf(projects, pid)].savingsData.measures.findIndex((m) => m.id === mid) + ']' + rest;

// act(): one user action, the stored data before and after (all keys, as a copy), the writes recorded.
async function act(S, action, settleMs) {
  await S.takeWrites();
  const before = await S.dump();
  await action();
  await S.page.waitForTimeout(settleMs || 450);
  const w = await S.takeWrites();
  const after = await S.dump();
  const dd = lib.diffDumps(before, after, S.derivedRe);
  const pr = dd.find((d) => d.key === 'en_projects');
  return { before, after, writes: w.data, otherKeys: dd.map((d) => d.key).filter((k) => k !== 'en_projects'), paths: pr ? pr.paths : [], pBefore: before.en_projects, pAfter: after.en_projects };
}
// checks 3 and 4: exactly these JSON paths of en_projects changed, no other key changed, every write was en_projects, other projects byte-equal
function expectPaths(name, r, expected, targetPid) {
  const exp = expected.slice().sort();
  const got = r.paths.slice().sort();
  const ok = sameJson(exp, got);
  check(ok, name + ': changed paths = ' + JSON.stringify(exp) + (ok ? '' : ' | got ' + JSON.stringify(got.slice(0, 12))));
  check(r.otherKeys.length === 0 && r.writes.every((w) => w.k === 'en_projects'), name + ': no other key changed or written (' + r.otherKeys.concat(r.writes.map((w) => w.k).filter((k) => k !== 'en_projects')).join(', ') + ')');
  if (targetPid != null) {
    const ti = idxOf(r.pBefore, targetPid);
    const others = r.pBefore.every((p, i) => i === ti || sameJson(p, r.pAfter[i])) && r.pBefore.length === r.pAfter.length;
    check(others, name + ': every other project is byte-equal');
  }
}
function expectNoChange(name, r) {
  check(r.paths.length === 0 && r.otherKeys.length === 0, name + ': stored data unchanged (' + r.paths.slice(0, 3).join('; ') + ' ' + r.otherKeys.join(',') + ')');
}

// ---- the number places ----
async function places(S, pid, label, expectRows) {
  const w0 = await S.takeWrites();
  await openTab(S, pid, 'savings');
  const o = await S.page.evaluate(ownerInPage, pid);
  const t = await S.page.evaluate(readTabInPage, pid);
  check(t.foot === usd0(o.total), label + ' Energy Savings footer ' + t.foot + ' = owner projMatrixSavings ' + usd0(o.total) + ' (' + o.total.toFixed(2) + ')');
  check(o.selected === 0 ? t.summary === null : t.summary === usd0(o.total), label + ' Selected Measures card "Projected Savings $" ' + t.summary + ' = owner');
  check(o.matrixTotal === null ? o.total <= 0 : Math.abs(o.matrixTotal - o.total) < 0.005, label + ' getProjMatrixSavingsTotal (' + o.matrixTotal + ') = projMatrixSavings total (' + o.total.toFixed(2) + ')');
  const rowIds = Object.keys(t.rows);
  const rowsOk = (expectRows || rowIds).every((mid) => t.rows[mid] === usd0(o.perMeasure[mid]));
  check(rowIds.length > 0 && rowsOk, label + ' each measure row $ = owner msrAnnualSavings (' + rowIds.map((m) => t.rows[m]).join(', ') + ')');
  await openTab(S, pid, 'energygfx');
  const eg = await S.page.evaluate((id) => (document.getElementById('egfx-projSav-' + id) || {}).textContent, pid);
  check(eg === (o.total > 0 ? usd0(o.total) : '—'), label + ' Energy Graphics "Projected Savings" tile ' + eg + ' = owner ' + usd0(o.total));
  await openTab(S, pid, 'dashboard');
  const dq = await S.page.evaluate(readDashInPage);
  check(!!dq && sameJson(dq, o.quarters.map(usd2)), label + ' Dashboard Projected Savings quarters ' + JSON.stringify(dq) + ' = owner quarters ' + JSON.stringify(o.quarters.map(usd2)));
  const rp = await S.page.evaluate(reportInPage, pid);
  check(Math.abs(rp.annualTarget - o.total) < 0.005 && rp.quarterlyTargets.every((v, i) => Math.abs(v - o.quarters[i]) < 0.005), label + ' report data annual target ' + rp.annualTarget + ' and quarterly targets = owner (' + o.total.toFixed(2) + ')');
  check(!!rp.cells && sameJson(rp.cells, rp.expected), label + ' report page Quarterly Targets row ' + JSON.stringify(rp.cells) + ' = owner ' + JSON.stringify(rp.expected));
  const w1 = await S.takeWrites();
  check(w1.data.length === 0, label + ' opening the tab, Energy Graphics, Dashboard and building the report wrote no data (' + w1.data.map((w) => w.k).join(', ') + ')');
  return o;
}

// cost line stats on screen = owner (S12 msrCostSummary)
async function costStatsOk(S, pid, mid, label) {
  const r = await S.page.evaluate(({ id, m }) => {
    const money = (n) => (n > 0 ? '$' + Math.round(n).toLocaleString() : '—');
    const meas = getProjSavingsData(id).measures.find((x) => x.id === m);
    const s = msrCostSummary(id, meas);
    const host = document.querySelector('.sv-fin-host[data-msr="' + m + '"]');
    const stats = {};
    host.querySelectorAll('.sv-cl-stat').forEach((e) => { const sp = e.querySelectorAll('span'); stats[sp[0].textContent.trim()] = sp[1].textContent.trim(); });
    const foot = host.querySelector('tfoot td.sv-cl-num').textContent.trim();
    return { stats, foot, exp: { total: money(s.gross), inc: money(s.incentive), net: money(s.net), ann: money(s.annual), pay: (() => { const y = (v) => (v == null ? '—' : v.toFixed(1) + ' years'); return s.incentive > 0 ? { 'Payback before incentives': y(s.yearsBeforeIncentive), 'Payback after incentives': y(s.years) } : { 'Payback': y(s.years) }; })() } };
  }, { id: pid, m: mid });
  check(r.foot === r.exp.total && r.stats['Total cost'] === r.exp.total && r.stats['Incentive / rebate'] === r.exp.inc && r.stats['Net cost'] === r.exp.net && r.stats['Matrix savings per year'] === r.exp.ann && Object.keys(r.exp.pay).every((k) => r.stats[k] === r.exp.pay[k]) && Object.keys(r.stats).filter((k) => /^Payback/.test(k)).length === Object.keys(r.exp.pay).length,
    label + ' cost line totals on screen ' + JSON.stringify(r.stats) + ' = owner msrCostSummary ' + JSON.stringify(r.exp));
}

// the rates the owner gives a building now (the RATE_WRITE_FIELDS that are set), as writeRateSet stores them
function ownerRatesInPage(a) {
  const base = computeSeasonalBldgRates(a.pid, a.bldg);
  const out = {};
  RATE_WRITE_FIELDS.forEach((k) => { if (base[k] !== undefined) out[k] = base[k]; });
  return out;
}

async function syntheticRun(srv, parts) {
  console.log('[S5] synthetic data (tools/section-seed.js + project D without a contract)');
  const S = await lib.openApp('s5-synth', REPO, srv.base);
  try {
    // The app shows its sign-in page until a user is set (the demo user, as the other browser tests do)
    await S.page.addInitScript(() => {
      const u = JSON.stringify({ name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false });
      try { localStorage.setItem('ch_user', u); sessionStorage.setItem('ch_user', u); } catch (e) { /* ignore */ }
    });
    const fresh = async () => { await S.restore(buildSeed()); S.derivedRe = lib.derivedPathRe(await S.derivedMeterFields()); await S.takeWrites(); };

    if (parts.includes('a')) {
    // =============== GROUP 1: load, numbers in every place (checks 1, 2) ===============
    console.log('[S5] group 1: load and numbers (B contract, D no contract)');
    await fresh();
    const oB0 = await places(S, PID_B, 'B', MB);
    check(Math.abs(oB0.total - 13289.94) < 0.005, 'B known value: the three measures of the seed total $13,289.94 (' + oB0.total.toFixed(2) + ')');
    const oD0 = await places(S, PID_D, 'D', MD);
    check(oD0.total > 0, 'D has a projected total (' + oD0.total.toFixed(2) + ')');

    // =============== GROUP 2: the designed owner-rate method (render follows the owner; manual never touched) ===============
    console.log('[S5] group 2: owner rates follow on render; a typed rate is never touched; contract follows nothing');
    await fresh();
    const stored0 = await readProjects(S);
    const own1 = await S.page.evaluate(ownerRatesInPage, { pid: PID_D, bldg: D_BLDG1 });
    check(own1.thermRate > 0 && own1.thermRate !== 0.5, 'D owner rates exist and differ from the stale saved ones (thermRate ' + own1.thermRate + ' vs 0.5)');
    await S.takeWrites();
    await openTab(S, PID_D, 'savings');
    const wRender = await S.takeWrites();
    check(wRender.data.length === 0, 'rendering the matrix writes nothing (the follow lives in memory): ' + wRender.data.map((w) => w.k).join(', '));
    const mem = await readProjects(S);
    const m1 = msrOf(mem, PID_D, MD[0]);
    const m2 = msrOf(mem, PID_D, MD[1]);
    const m3 = msrOf(mem, PID_D, MD[2]);
    check(sameJson(m1.rates, own1) && m1.rateSource === 'owner', 'owner measure 1 holds the owner rates after the render (thermRate ' + m1.rates.thermRate + ')');
    check(m1.totalDollar !== 111 && m1.totalDollar > 0, 'owner measure 1 saved dollars follow the new rates (' + m1.totalDollar + ', was 111)');
    check(sameJson(m3.rates, own1) && m3.rateSource === 'owner', 'a measure saved before rateSource existed follows the owner and gets rateSource owner');
    check(sameJson(m2, msrOf(stored0, PID_D, MD[1])), 'manual measure 2 (typed rates) is byte-equal: never touched by the follow');
    const bOwn = await S.page.evaluate((id) => getProjSavingsData(id).measures.map((m) => ownerMeasureRates(id, m)), PID_B);
    check(bOwn.every((x) => x === null), 'contract project B: the owner follows nothing (ownerMeasureRates null for all ' + bOwn.length + ' measures)');
    // Not saved by the render: leave the tab (a reload re-opens the last tab and renders it again) and reload, then read what is STORED
    await openTab(S, PID_D, 'dashboard');
    await S.reload();
    const persisted = await readProjects(S);
    check(sameJson(msrOf(persisted, PID_D, MD[0]).rates, msrOf(stored0, PID_D, MD[0]).rates) && msrOf(persisted, PID_D, MD[0]).totalDollar === 111 && msrOf(persisted, PID_D, MD[2]).rateSource === undefined, 'after the render and a reload (tab left first) the STORED measures 1 and 3 still have the OLD rates, $111 and no rateSource (the follow is not saved by itself)');
    check(sameJson(persisted, stored0), 'after the render and a reload the whole stored en_projects array equals the restored one (byte-equal)');
    // the next edit saves them: add a cost line to measure 2 (a working save path), leave the tab, reload, read what is stored
    await openTab(S, PID_D, 'savings');
    await openDetail(S, MD[1]);
    const rF = await act(S, () => S.page.click(detSel(MD[1]) + ' button:has-text("+ Parts")'));
    check(rF.writes.length > 0 && rF.writes.every((w) => w.k === 'en_projects'), 'the next edit (add a cost line) writes en_projects (' + rF.writes.length + ' write)');
    await openTab(S, PID_D, 'dashboard');
    await S.reload();
    const after2 = await readProjects(S);
    const pdi = idxOf(stored0, PID_D);
    const diff2 = lib.jsonDiff(stored0, after2);
    const isFollow = (p) => [0, 2].some((k) => p.startsWith('[' + pdi + '].savingsData.measures[' + k + '].') && /^(rates|totalDollar|rateSource|rateFlag)/.test(p.slice(('[' + pdi + '].savingsData.measures[' + k + '].').length)));
    const isLine = (p) => p.startsWith('[' + pdi + '].savingsData.measures[1].costLines[0]');
    check(diff2.length > 0 && diff2.every((p) => isFollow(p) || isLine(p)), 'what the next edit stored: only the followed owner rates of measures 1 and 3 and the new cost line of measure 2 (' + diff2.filter((p) => !isFollow(p) && !isLine(p)).slice(0, 3).join('; ') + ')');
    check(sameJson(msrOf(after2, PID_D, MD[0]).rates, own1) && sameJson(msrOf(after2, PID_D, MD[2]).rates, own1) && msrOf(after2, PID_D, MD[0]).rateSource === 'owner' && msrOf(after2, PID_D, MD[2]).rateSource === 'owner', 'stored after the next edit: measures 1 and 3 hold the owner rates and rateSource owner');
    check(sameJson(msrOf(after2, PID_D, MD[1]).rates, msrOf(stored0, PID_D, MD[1]).rates) && msrOf(after2, PID_D, MD[1]).rateSource === 'manual' && msrOf(after2, PID_D, MD[1]).totalDollar === 222, 'stored after the next edit: manual measure 2 rates, rateSource and $222 are byte-equal to before');
    check(after2.every((p, i) => i === pdi || sameJson(p, stored0[i])), 'stored after the next edit: every other project is byte-equal');

    // owner rates move with the bills; a typed rate does not
    await openTab(S, PID_D, 'savings');
    await S.page.evaluate(([pid, bl]) => {
      const bldg = getUDBldg(pid, bl);
      bldg.meters.forEach((m) => (m.bills || []).forEach((b) => { if (b.gasCharge) { b.gasCharge = Math.round(b.gasCharge * 1.5 * 100) / 100; b.totalCost = Math.round((b.gasCharge + 23.33) * 100) / 100; } }));
      saveUtilityData();
    }, [PID_D, D_BLDG1]);
    await S.page.waitForTimeout(500);
    const own1b = await S.page.evaluate(ownerRatesInPage, { pid: PID_D, bldg: D_BLDG1 });
    check(own1b.thermRate > own1.thermRate, 'setup: the building gas bills went up, the owner gas rate follows (' + own1.thermRate + ' -> ' + own1b.thermRate + ')');
    await S.takeWrites();
    await openTab(S, PID_D, 'energygfx');
    await openTab(S, PID_D, 'savings');
    const memB = await readProjects(S);
    check(sameJson(msrOf(memB, PID_D, MD[0]).rates, own1b), 'owner measure 1 moved to the new owner rates on the render (thermRate ' + msrOf(memB, PID_D, MD[0]).rates.thermRate + ')');
    check(msrOf(memB, PID_D, MD[1]).rates.thermRate === 0.9 && sameJson(msrOf(memB, PID_D, MD[1]).rates, msrOf(stored0, PID_D, MD[1]).rates), 'manual measure 2 typed rates unchanged after the owner rate moved (thermRate 0.9)');
    const wB = await S.takeWrites();
    check(wB.data.every((w) => w.k !== 'en_projects'), 'the render after the bill change did not write en_projects');

    check(S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, 'no console or page error in groups 1 and 2 (' + S.loadErrors.concat(S.errors, S.pageErrors).slice(0, 2).join(' | ') + ')');
    }
    if (parts.includes('b')) {
    // =============== GROUP 3: edits, one at a time (checks 3, 4, 5, 7) ===============
    console.log('[S5] group 3: one edit at a time on project D (no contract) and B (contract)');
    await fresh();
    // prime: store the followed owner rates once (setup, not under test) so each later diff is exactly the edit
    await openTab(S, PID_D, 'savings');
    await S.page.evaluate(() => sset('en_projects', projects));
    await S.page.waitForTimeout(300);
    await S.takeWrites();
    let P = await readProjects(S);
    const D = (rest, mid) => mpath(P, PID_D, mid || MD[0], rest);
    const Bp = (rest, mid) => mpath(P, PID_B, mid || MB[0], rest);
    const jsDefect = ' (KNOWN DEFECT: svSelProjId is null on the project tab, the handler does nothing)';
    const edited = {}; // what must be stored after the final reload

    // --- toggles: no write ---
    let r = await act(S, async () => {
      await S.page.click('#sv-dtog-' + MD[0]);
      await S.page.click('#sv-cg-hdr-kwh');
      await S.page.click('button:has-text("Expand All")');
      await S.page.click('button:has-text("Collapse All")');
    });
    expectNoChange('D toggles (svToggleDetail, svToggleColGroup, svToggleAllColGroups)', r);
    check(r.writes.length === 0, 'D toggles write nothing (' + r.writes.length + ')');
    check(await S.page.isVisible(detSel(MD[0])), 'D detail row opened by the toggle');
    await S.page.click('#sv-cg-hdr-kwh'); // leave the kWh month columns open for the usage edit
    await openDetail(S, MD[0]);

    // --- no-edit autosave: focus and leave every field of measure 1 (check 3) ---
    r = await act(S, async () => {
      const sels = [rowSel(MD[0]) + ' input.sv-msr-txt', rowSel(MD[0]) + ' input.sv-sqft-inp', detSel(MD[0]) + ' textarea', rowSel(MD[0]) + ' input.sv-rate-inp'];
      for (const s of sels) { const el = (await S.page.$$(s))[0]; if (el) { await el.focus(); await S.page.press(s, 'Tab'); } }
    });
    expectNoChange('D focus and leave the fields, no edit (svAutoSave)', r);
    note('focus-and-leave wrote en_projects ' + r.writes.length + ' time(s) (the same value goes to the sync queue)');

    // --- svUpdateMsrField: desc, msrNum, sqft, notes ---
    r = await act(S, () => typeInto(S, rowSel(MD[0]) + ' input.sv-msr-txt[placeholder^="e.g."]', 'Edited measure one'));
    expectPaths('D desc' + jsDefect, r, [D('.desc')], PID_D);
    edited.desc = 'Edited measure one';
    r = await act(S, () => typeInto(S, rowSel(MD[0]) + ' input.sv-msr-txt[title^="Measure number"]', '7'));
    expectPaths('D msrNum' + jsDefect, r, [D('.msrNum')], PID_D);
    r = await act(S, () => typeInto(S, rowSel(MD[0]) + ' input.sv-sqft-inp', '21000'));
    expectPaths('D sqft (a number field)' + jsDefect, r, [D('.sqft')], PID_D);
    check(r.pAfter && msrOf(r.pAfter, PID_D, MD[0]).sqft === 21000, 'D sqft stored as the number 21000' + jsDefect + ' (' + JSON.stringify(msrOf(r.pAfter, PID_D, MD[0]).sqft) + ')');
    r = await act(S, () => typeInto(S, detSel(MD[0]) + ' textarea', 'A note for measure one'));
    expectPaths('D notes' + jsDefect, r, [D('.notes')], PID_D);

    // --- the check box (svUpdateMsrSel) ---
    r = await act(S, () => S.page.click(rowSel(MD[2]) + ' input.sv-sel-cb'));
    expectPaths('D select box off (measure 3)' + jsDefect, r, [D('.selected', MD[2])], PID_D);

    // --- a usage cell (svUpdateMsrVal + svAutoSave) ---
    r = await act(S, () => typeInto(S, rowSel(MD[1]) + ' input.kwh-col >> nth=0', '1234'));
    expectPaths('D usage cell kWh January of measure 2' + jsDefect, r, [D('.kwh[0]', MD[1])], PID_D);

    // --- building change: sqft and (no contract) the owner rates of the new building ---
    r = await act(S, () => S.page.selectOption(rowSel(MD[0]) + ' select.sv-msr-sel', D_BLDG2));
    const own2 = await S.page.evaluate(ownerRatesInPage, { pid: PID_D, bldg: D_BLDG2 });
    const mAfter = r.pAfter ? msrOf(r.pAfter, PID_D, MD[0]) : null;
    check(!!mAfter && mAfter.bldgId === D_BLDG2 && mAfter.sqft === 30000 && sameJson(mAfter.rates, own2) && mAfter.rateSource === 'owner', 'D building change (measure 1): bldgId, sqft 30000 and the new building owner rates are stored' + jsDefect);
    check(r.paths.every((p) => p.startsWith(D('', MD[0]))) && r.otherKeys.length === 0 && r.pBefore.every((p, i) => i === idxOf(r.pBefore, PID_D) || sameJson(p, r.pAfter[i])), 'D building change touches only measure 1 of project D, no other key (' + r.paths.length + ' paths)');

    // --- rates: a typed rate (svUpdateMsrRate), the detail input, the rate guard, reset ---
    await openTab(S, PID_D, 'savings'); // re-render: the rows show what is stored
    await openDetail(S, MD[0]);
    await openDetail(S, MD[1]);
    P = await readProjects(S);
    const typedKwh = Math.round(own2.kwhSummer * 1.1 * 10000) / 10000 || 0.0733;
    const mrow = msrOf(P, PID_D, MD[0]);
    r = await act(S, () => typeInto(S, rowSel(MD[0]) + ' input.sv-rate-inp >> nth=0', typedKwh));
    {
      const a = msrOf(r.pAfter, PID_D, MD[0]);
      const bf = msrOf(r.pBefore, PID_D, MD[0]);
      const changed = r.paths.every((p) => /\.rates(\.|\[|$)|\.rateSource$/.test(p) && p.startsWith(D('', MD[0])));
      check(a.rateSource === 'manual' && a.rates.kwhSummer === typedKwh && a.rates.kwhMonthly === undefined && changed && a.totalDollar === bf.totalDollar, 'D typed kWh summer rate (row cell, measure 1): rateSource manual, rate stored, the monthly kWh array replaced, only rates/rateSource changed (' + r.paths.join('; ') + ')');
      check(r.otherKeys.length === 0 && r.pBefore.every((p, i) => i === idxOf(r.pBefore, PID_D) || sameJson(p, r.pAfter[i])), 'D typed rate: no other key, every other project byte-equal');
      check(Object.keys(bf.rates).filter((k) => !/kwh/.test(k)).every((k) => sameJson(bf.rates[k], a.rates[k])), 'D typed kWh rate: the kW, gas and propane rates are byte-equal');
    }
    r = await act(S, () => typeInto(S, detSel(MD[1]) + ' .sv-rate-field:has(label:text-is("Gas $/Therm")) input', '0.95'));
    {
      const a = msrOf(r.pAfter, PID_D, MD[1]);
      check(a.rates.thermRate === 0.95 && a.rateSource === 'manual' && r.paths.every((p) => /\.rates\.thermRate$/.test(p) && p.startsWith(D('', MD[1]))), 'D typed Gas $/Therm in the detail panel (manual measure 2): only rates.thermRate changed (' + r.paths.join('; ') + ')');
    }
    // the rate guard: an absurd rate, then Cancel in the popup: nothing saved, the field shows the saved value again
    r = await act(S, async () => {
      await S.page.fill(rowSel(MD[1]) + ' input.sv-rate-inp >> nth=2', '99');
      await S.page.press(rowSel(MD[1]) + ' input.sv-rate-inp >> nth=2', 'Tab');
      await S.page.waitForSelector('#confirmModal.open', { timeout: 5000 });
      await S.page.click('#confirmModal button:has-text("Cancel")');
    });
    expectNoChange('D rate guard "Cancel" on $99/kW', r);
    check((await S.page.inputValue(rowSel(MD[1]) + ' input.sv-rate-inp >> nth=2')) === String(msrOf(r.pAfter, PID_D, MD[1]).rates.kwSummer), 'D rate guard "Cancel": the field shows the saved rate again');
    // reset: measure 1 (typed) back to the owner rates of its building
    r = await act(S, () => S.page.click(detSel(MD[0]) + ' button:has-text("Reset to Building Defaults")'));
    {
      const a = msrOf(r.pAfter, PID_D, MD[0]);
      const ownNow = await S.page.evaluate(ownerRatesInPage, { pid: PID_D, bldg: a.bldgId });
      check(sameJson(a.rates, ownNow) && a.rateSource === 'owner', 'D Reset to Building Defaults (measure 1): rates = owner rates of its building (' + a.bldgId + '), rateSource owner');
      check(r.paths.every((p) => /\.(rates|rateSource|rateFlag)(\.|\[|$)/.test(p) && p.startsWith(D('', MD[0]))) && r.otherKeys.length === 0 && r.pBefore.every((p, i) => i === idxOf(r.pBefore, PID_D) || sameJson(p, r.pAfter[i])), 'D Reset: only measure 1 rates/rateSource changed, others byte-equal (' + r.paths.length + ' paths)');
    }
    await openTab(S, PID_D, 'savings');
    await openDetail(S, MD[0]);

    // --- contract project B: rates are locked ---
    P = await readProjects(S);
    await openTab(S, PID_B, 'savings');
    await openDetail(S, MB[0]);
    const lock = await S.page.evaluate((m) => ({ ro: [...document.querySelectorAll('#sv-pg-msr-row-' + m + ' input.sv-rate-inp')].map((i) => i.readOnly), dis: document.querySelector('#sv-detail-' + m + ' button[onclick^="svResetMsrRates"]').disabled }), MB[0]);
    check(lock.ro.length === 6 && lock.ro.every(Boolean) && lock.dis, 'B contract: the six rate cells are read-only and Reset to Building Defaults is disabled');
    r = await act(S, async () => {
      await S.page.evaluate(async (m) => { await svUpdateMsrRate(m, 'kwhSummer', 0.09, null); svResetMsrRates(m); }, MB[0]); // no UI exists for a locked field: the handlers are called directly
    });
    expectNoChange('B contract: svUpdateMsrRate and svResetMsrRates called directly', r);
    check(r.writes.length === 0, 'B contract: svUpdateMsrRate and svResetMsrRates write nothing');
    // contract rates stay when the building changes
    r = await act(S, () => S.page.selectOption(rowSel(MB[0]) + ' select.sv-msr-sel', B_BLDG2));
    {
      const a = msrOf(r.pAfter, PID_B, MB[0]);
      const bf = msrOf(r.pBefore, PID_B, MB[0]);
      check(a.bldgId === B_BLDG2 && a.sqft === 30000 && sameJson(a.rates, bf.rates), 'B building change (measure 1): bldgId and sqft 30000 stored, the contract rates stay byte-equal' + jsDefect);
      check(r.paths.every((p) => /\.(bldgId|sqft)$/.test(p) && p.startsWith(Bp(''))) && r.pBefore.every((p, i) => i === idxOf(r.pBefore, PID_B) || sameJson(p, r.pAfter[i])), 'B building change: only bldgId and sqft changed (' + r.paths.join('; ') + ')');
    }

    // --- cost lines: B measure 1 has one line (set), every kind (add), delete ---
    await openTab(S, PID_B, 'savings');
    await openDetail(S, MB[0]);
    P = await readProjects(S);
    const clRow = detSel(MB[0]) + ' tr[data-line]';
    await costStatsOk(S, PID_B, MB[0], 'B measure 1 before an edit:');
    r = await act(S, () => typeInto(S, clRow + ' input[placeholder="$0"]', '15000'));
    expectPaths('B cost line amount 12000 -> 15000', r, [Bp('.costLines[0].amount')], PID_B);
    await costStatsOk(S, PID_B, MB[0], 'B after the amount edit:');
    r = await act(S, () => typeInto(S, clRow + ' input[placeholder="Description"]', 'Edited line'));
    expectPaths('B cost line label', r, [Bp('.costLines[0].label')], PID_B);
    r = await act(S, () => typeInto(S, clRow + ' input[placeholder="Vendor (optional)"]', 'Synth Vendor 2'));
    expectPaths('B cost line vendor', r, [Bp('.costLines[0].vendor')], PID_B);
    r = await act(S, () => typeInto(S, clRow + ' input[placeholder="Note"]', 'A line note'));
    expectPaths('B cost line note', r, [Bp('.costLines[0].note')], PID_B);
    const kinds = [['Third-party price', 'thirdParty'], ['Internal labor', 'labor'], ['Parts', 'parts'], ['Incentive / rebate', 'incentive']];
    for (let k = 0; k < kinds.length; k++) {
      r = await act(S, () => S.page.click(detSel(MB[0]) + ' button:has-text("+ ' + kinds[k][0] + '")'));
      const msr = msrOf(r.pAfter, PID_B, MB[0]);
      const n = msr.costLines.length;
      check(n === k + 2 && msr.costLines[n - 1].kind === kinds[k][1] && r.paths.length > 0 && r.paths.every((p) => p.startsWith(Bp('.costLines[' + (n - 1) + ']'))), 'B add cost line "' + kinds[k][0] + '": one new line (kind ' + kinds[k][1] + ') appended, only costLines[' + (n - 1) + '] changed');
      check(r.otherKeys.length === 0 && r.pBefore.every((p, i) => i === idxOf(r.pBefore, PID_B) || sameJson(p, r.pAfter[i])), 'B add cost line "' + kinds[k][0] + '": no other key, every other project byte-equal');
    }
    // type hours on the labor line and an amount on the incentive line (the numbers must follow the owner)
    r = await act(S, () => typeInto(S, clRow + ':has(input[placeholder="Hours"]) input[placeholder="Hours"]', '8'));
    expectPaths('B labor line hours', r, [Bp('.costLines[2].hours')], PID_B);
    r = await act(S, () => typeInto(S, '#sv-detail-' + MB[0] + ' tr[data-line]:nth-of-type(5) input[placeholder="$0"]', '500'));
    expectPaths('B incentive line amount', r, [Bp('.costLines[4].amount')], PID_B);
    await costStatsOk(S, PID_B, MB[0], 'B after labor hours and incentive:');
    // delete the parts line (index 3): only that line goes
    r = await act(S, () => S.page.click(clRow + ':nth-of-type(4) button.btn-del'));
    {
      const a = msrOf(r.pAfter, PID_B, MB[0]);
      const bf = msrOf(r.pBefore, PID_B, MB[0]);
      const gone = bf.costLines[3].id;
      check(a.costLines.length === 4 && !a.costLines.some((l) => l.id === gone) && a.costLines.every((l) => sameJson(l, bf.costLines.find((x) => x.id === l.id))), 'B delete cost line: exactly that line is gone, the other four are byte-equal');
      const others = r.pBefore.every((p, i) => { if (i === idxOf(r.pBefore, PID_B)) return true; return sameJson(p, r.pAfter[i]); });
      const sameMsr = r.pBefore[idxOf(r.pBefore, PID_B)].savingsData.measures.every((m, j) => j === 0 || sameJson(m, r.pAfter[idxOf(r.pAfter, PID_B)].savingsData.measures[j]));
      check(others && sameMsr && r.otherKeys.length === 0, 'B delete cost line (undo scope): other measures, other projects and other keys byte-equal');
    }
    await costStatsOk(S, PID_B, MB[0], 'B after the delete:');
    // the same on D (no contract): add a line on measure 2
    await openTab(S, PID_D, 'savings');
    await openDetail(S, MD[1]);
    r = await act(S, () => S.page.click(detSel(MD[1]) + ' button:has-text("+ Third-party price")'));
    check(msrOf(r.pAfter, PID_D, MD[1]).costLines.length === 1 && r.paths.every((p) => p.startsWith(mpath(r.pBefore, PID_D, MD[1], '.costLines[0]'))) && r.otherKeys.length === 0, 'D add cost line on measure 2: one line, only costLines[0] changed');

    // --- Add Measure and Recalc ---
    await openTab(S, PID_D, 'savings');
    P = await readProjects(S);
    r = await act(S, () => S.page.click('button:has-text("+ Add Measure")'));
    {
      const bf = r.pBefore[idxOf(r.pBefore, PID_D)].savingsData.measures;
      const af = r.pAfter[idxOf(r.pAfter, PID_D)].savingsData.measures;
      const nm = af[af.length - 1];
      const ownA = await S.page.evaluate(ownerRatesInPage, { pid: PID_D, bldg: D_BLDG1 });
      check(af.length === bf.length + 1 && bf.every((m, i) => sameJson(m, af[i])), 'D + Add Measure: one measure appended, the others byte-equal');
      check(nm.selected === true && nm.msrNum === String(bf.length + 1) && nm.bldgId === D_BLDG1 && nm.sqft === 20000 && nm.totalDollar === 0 && nm.rateSource === 'owner' && sameJson(nm.rates, ownA) && nm.kwh.length === 12 && nm.kwh.every((v) => v === 0) && Array.isArray(nm.costLines) && /^m\d+$/.test(nm.id), 'D + Add Measure: the new measure has the designed defaults (first building, its sqft, owner rates, 12 zero months, no cost lines)');
      check(r.otherKeys.length === 0 && r.pBefore.every((p, i) => i === idxOf(r.pBefore, PID_D) || sameJson(p, r.pAfter[i])) && r.paths.every((p) => p.startsWith('[' + idxOf(r.pBefore, PID_D) + '].savingsData.measures[' + bf.length + ']')), 'D + Add Measure: only the new measure path changed, other projects and keys byte-equal');
    }
    await openTab(S, PID_B, 'savings');
    r = await act(S, () => S.page.click('button:has-text("+ Add Measure")'));
    {
      const bf = r.pBefore[idxOf(r.pBefore, PID_B)].savingsData.measures;
      const af = r.pAfter[idxOf(r.pAfter, PID_B)].savingsData.measures;
      check(af.length === bf.length + 1 && bf.every((m, i) => sameJson(m, af[i])) && r.otherKeys.length === 0 && r.pBefore.every((p, i) => i === idxOf(r.pBefore, PID_B) || sameJson(p, r.pAfter[i])), 'B + Add Measure: one measure appended, the others and every other project byte-equal');
    }
    // Recalc on the contract project: dollars are frozen, nothing changes (a check 3 on the Recalc button)
    r = await act(S, () => S.page.click('button:has-text("Recalculate $ Savings")'));
    expectNoChange('B Recalculate $ Savings (contract: frozen, no edit)', r);
    // Recalc on D: every measure total = owner calcMeasureDollars at its rates; only totalDollar paths change
    await openTab(S, PID_D, 'savings');
    r = await act(S, () => S.page.click('button:has-text("Recalculate $ Savings")'));
    {
      const exp = await S.page.evaluate((id) => getProjSavingsData(id).measures.map((m) => ({ id: m.id, total: calcMeasureDollars(m, measureRatesNow(id, m, (getProjSavingsData(id).blRates || {})[m.bldgId])).total })), PID_D);
      const af = r.pAfter[idxOf(r.pAfter, PID_D)].savingsData.measures;
      check(exp.every((e) => Math.abs(af.find((m) => m.id === e.id).totalDollar - e.total) < 0.005), 'D Recalc: every measure saved dollars = owner calcMeasureDollars (' + exp.map((e) => e.total.toFixed(2)).join(', ') + ')');
      check(r.paths.every((p) => /\.totalDollar$/.test(p)) && r.otherKeys.length === 0 && r.pBefore.every((p, i) => i === idxOf(r.pBefore, PID_D) || sameJson(p, r.pAfter[i])), 'D Recalc: only totalDollar paths changed (' + r.paths.length + '), others byte-equal');
    }

    // --- remove (undo scope, check 7) ---
    await openTab(S, PID_D, 'savings');
    r = await act(S, () => S.page.click(rowSel(MD[2]) + ' button.btn-del'));
    {
      const bf = r.pBefore[idxOf(r.pBefore, PID_D)];
      const af = r.pAfter[idxOf(r.pAfter, PID_D)];
      const goneOnly = af.savingsData.measures.length === bf.savingsData.measures.length - 1 && !af.savingsData.measures.some((m) => m.id === MD[2]) && af.savingsData.measures.every((m) => sameJson(m, bf.savingsData.measures.find((x) => x.id === m.id)));
      check(goneOnly, 'D remove measure 3: exactly that measure is gone, the others are byte-equal');
      check(sameJson(af.savingsData._userDeletedIds, [MD[2]]), 'D remove measure 3: its id is recorded in savingsData._userDeletedIds (' + JSON.stringify(af.savingsData._userDeletedIds) + ')');
      const noSd = (p) => { const c = clone(p); delete c.savingsData; return c; };
      const sdRest = (p) => { const c = clone(p.savingsData); delete c.measures; delete c._userDeletedIds; return c; };
      check(sameJson(noSd(bf), noSd(af)) && sameJson(sdRest(bf), sdRest(af)) && r.pBefore.every((p, i) => i === idxOf(r.pBefore, PID_D) || sameJson(p, r.pAfter[i])) && r.otherKeys.length === 0, 'D remove (undo scope): everything else of the project, every other project and every other key is byte-equal');
    }
    await openTab(S, PID_B, 'savings');
    r = await act(S, () => S.page.click(rowSel(MB[2]) + ' button.btn-del'));
    {
      const bf = r.pBefore[idxOf(r.pBefore, PID_B)].savingsData.measures;
      const af = r.pAfter[idxOf(r.pAfter, PID_B)].savingsData.measures;
      check(!af.some((m) => m.id === MB[2]) && af.length === bf.length - 1 && af.every((m) => sameJson(m, bf.find((x) => x.id === m.id))) && r.pBefore.every((p, i) => i === idxOf(r.pBefore, PID_B) || sameJson(p, r.pAfter[i])) && r.otherKeys.length === 0, 'B remove measure 3: only that measure is gone, other measures, projects and keys byte-equal');
    }

    // --- check 5: reload shows every edit; numbers in every place still equal the owner ---
    console.log('[S5] group 3: reload (check 5)');
    const beforeReload = await readProjects(S);
    await S.reload();
    const afterReload = await readProjects(S);
    check(sameJson(beforeReload, afterReload), 'after a reload the stored projects equal what the edits left (whole array byte-equal)');
    const dm = msrOf(afterReload, PID_D, MD[0]);
    check(dm.desc === 'Edited measure one' && dm.msrNum === '7' && dm.notes === 'A note for measure one' && dm.bldgId === D_BLDG2 && dm.rateSource === 'owner' && msrOf(afterReload, PID_D, MD[1]).costLines.length === 1, 'reload: edited description, number, notes, building, rate source and cost line are stored' + jsDefect);
    check(msrOf(afterReload, PID_D, MD[2]) === undefined && msrOf(afterReload, PID_B, MB[2]) === undefined, 'reload: the removed measures are still gone');
    await openTab(S, PID_D, 'savings');
    const shown = await S.page.evaluate((m) => ({ desc: document.querySelector('#sv-pg-msr-row-' + m + ' input.sv-msr-txt[placeholder^="e.g."]').value, sqft: document.querySelector('#sv-pg-msr-row-' + m + ' input.sv-sqft-inp').value }), MD[0]);
    check(shown.desc === 'Edited measure one', 'reload: the tab shows the edited description' + jsDefect);
    note('Sq Ft: the tab shows ' + shown.sqft + ' (the building value) because every render re-syncs a measure Sq Ft from its building (energy-savings.js _renderSavingsContent, by design: a typed Sq Ft survives in storage but not on screen)');
    await places(S, PID_B, 'B after the edits and a reload:', null);
    await places(S, PID_D, 'D after the edits and a reload:', null);
    check(S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, 'no console or page error in group 3 (' + S.loadErrors.concat(S.errors, S.pageErrors).slice(0, 2).join(' | ') + ')');
    }
  } finally {
    await S.close();
  }
}

async function realRun(srv) {
  console.log('[S5] real-data mode (read-only; counts only): ' + path.basename(REAL));
  const S = await lib.openApp('s5-real', REPO, srv.base);
  try {
    await S.page.addInitScript(() => {
      const u = JSON.stringify({ name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false });
      try { localStorage.setItem('ch_user', u); sessionStorage.setItem('ch_user', u); } catch (e) { /* ignore */ }
    });
    const data = JSON.parse(fs.readFileSync(REAL, 'utf8'));
    await S.restore(data);
    await S.takeWrites(); // the load itself is S0's check (designed baseline freeze)
    S.derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    const withMsr = await S.page.evaluate(() => DB.get('en_projects', []).map((p) => ({ id: p.id, n: ((p.savingsData && p.savingsData.measures) || []).length, owner: ((p.savingsData && p.savingsData.measures) || []).filter((m) => m.rateSource === 'owner').length })).filter((x) => x.n > 0));
    const counts = { projects: await S.page.evaluate(() => DB.get('en_projects', []).length), withMeasures: withMsr.length, measures: withMsr.reduce((s, x) => s + x.n, 0), ownerRate: withMsr.reduce((s, x) => s + x.owner, 0) };
    console.log('[S5] real data: ' + JSON.stringify(counts));
    await S.snapshot('beforeReal');
    let pi = 0;
    for (const x of withMsr) {
      pi++;
      const label = 'real P' + pi + ':';
      await S.takeWrites();
      await openTab(S, x.id, 'savings');
      const o = await S.page.evaluate(ownerInPage, x.id);
      const t = await S.page.evaluate(readTabInPage, x.id);
      check(t.foot === usd0(o.total), label + ' footer = owner projMatrixSavings');
      check(Object.keys(t.rows).length === x.n && Object.keys(t.rows).every((mid) => t.rows[mid] === usd0(o.perMeasure[mid])), label + ' each of the ' + x.n + ' measure rows = owner msrAnnualSavings');
      check(o.matrixTotal === null ? o.total <= 0 : Math.abs(o.matrixTotal - o.total) < 0.005, label + ' getProjMatrixSavingsTotal = projMatrixSavings total');
      await openTab(S, x.id, 'energygfx');
      const eg = await S.page.evaluate((id) => (document.getElementById('egfx-projSav-' + id) || {}).textContent, x.id);
      const egOk = eg === (o.total > 0 ? usd0(o.total) : '—');
      check(egOk, label + ' Energy Graphics tile = owner' + (egOk ? '' : ' (tile ' + eg + ', owner ' + usd0(o.total) + ')'));
      await openTab(S, x.id, 'dashboard');
      const dq = await S.page.evaluate(readDashInPage);
      if (dq) check(sameJson(dq, o.quarters.map(usd2)), label + ' Dashboard Projected Savings quarters = owner quarters');
      else note(label + ' no Projected Savings tile on the Dashboard (no building bills or baseline): not compared');
      let rp = null;
      try { rp = await S.page.evaluate(reportInPage, x.id); } catch (e) { check(false, label + ' the report data could not be built: ' + String(e.message).slice(0, 120)); }
      if (rp) {
        const rpOk = Math.abs(rp.annualTarget - o.total) < 0.005 && rp.quarterlyTargets.every((v, i) => Math.abs(v - o.quarters[i]) < 0.005);
        check(rpOk, label + ' report data targets = owner' + (rpOk ? '' : ' (report ' + rp.annualTarget + ', owner ' + o.total.toFixed(2) + ')'));
        if (rp.cells) check(sameJson(rp.cells, rp.expected), label + ' report page Quarterly Targets row = owner');
        else note(label + ' the report page has no Quarterly Targets row for this project: not compared');
      }
      // check 3: focus and leave every text and number field of the matrix, no edit
      await openTab(S, x.id, 'savings');
      await S.page.evaluate((id) => { const g = document.querySelector('#ptab-savings'); g.querySelectorAll('input.sv-msr-txt, input.sv-sqft-inp, textarea').forEach((el) => { el.focus(); el.blur(); }); }, x.id);
      await S.page.waitForTimeout(300);
    }
    const late = await S.takeWrites();
    check(late.data.filter((w) => w.k !== 'en_projects').length === 0, 'real data: nothing but en_projects was written while opening and leaving fields (' + late.data.map((w) => w.k.replace(/_?\d{6,}.*$/, '_<id>')).filter((k, i, a) => a.indexOf(k) === i).join(', ') + ')');
    await S.snapshot('afterReal');
    const d = await S.diffSnapshots('beforeReal', 'afterReal', S.derivedRe); // the designed owner-rate follow paths are skipped by the library
    check(d.length === 0, 'real data: stored data unchanged by opening the tab and leaving fields (' + d.length + ' keys changed' + (d.length ? ': ' + d.map((x) => x.key.replace(/_?\d{6,}.*$/, '_<id>') + ' ' + x.paths.slice(0, 2).join('; ')).join(' | ') : '') + ')');
    check(S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, 'real data: no console or page error (' + S.loadErrors.length + S.errors.length + S.pageErrors.length + ')');
  } finally {
    await S.close();
  }
}

// parts: 'a' = load, numbers, owner-rate method (groups 1 and 2) plus the real-data pass; 'b' = one edit at a time (group 3).
// Two files share this code so each stays well inside the 240 s gate limit: this file runs 'a', test-section-energy-savings-edits.js runs 'b'.
async function main(parts, withReal) {
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await syntheticRun(srv, parts);
    if (withReal && REAL && !SYNTH_ONLY) await realRun(srv);
  } catch (e) {
    failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
  }
  console.log('[S5' + parts + '] ' + passed + ' passed, ' + failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(failed ? 1 : 0);
}
module.exports = { main };
if (require.main === module) main('a', true);
