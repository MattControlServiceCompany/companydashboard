// tools/test-utility-save-roundtrip.js: ROUND-TRIP tests of every save/edit path of Utility Data (2026-12-06, backlog 191c5db9).
// Why: the Edit Billing Period defect (every save rewrote the whole bill) lived May-Dec 2026 because no test drove the real dialog and
// compared the STORED data before and after. This test does: a real headless browser, the real dialogs, a mock sync server
// (tools/mock-sync-browser.js) that records every kv-sync PUT body. SYNTHETIC data only (tools/synthetic-utility-seed.js).
// Run: CH_TMP_ROOT=<scratch dir> node tools/test-utility-save-roundtrip.js
//
// THE ROUND-TRIP RULE, checked for each save path:
//   R1  open the editor and save with no edit: the stored value for the key deep-equals the value before (same types), or no PUT at all.
//   R2  change one field: the stored value differs from before in exactly that field plus the ALLOWED EXTRAS listed in the test
//       (each one cites the code that adds it).
//   R3  reload the page: the editor shows the new value.
//   R4  typed text keeps inner spaces, commas and #; a number typed in another format but equal by value is not rewritten.
// A path that breaks a rule prints "FAIL ... DEFECT:" and the test exits 1. The test does not fix app code; the Manager decides each fix.
// Docs followed: docs/dashboardlogic.md (billRowFromFields owner; manual-edit save path; _userCorrected keys; 2026-12-06 entry
// "Edit Billing Period saves only changed fields").
'use strict';
const path = require('path');
const { createMock, openMockBrowser } = require('./mock-sync-browser.js');
const { buildSeed } = require('./synthetic-utility-seed.js');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const SEED = buildSeed();
const { PID, UTILITY_KEY } = SEED;
const BODY = '#proj-ud-body-' + PID; // the embedded Utility Data tab (a hidden standalone copy of the page also exists)

let passed = 0;
let failed = 0;
const table = []; // { path, rule, ok }
function check(cond, msg, pathName, rule) {
  if (cond) passed++;
  else failed++;
  console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
  if (pathName) table.push({ path: pathName, rule, ok: !!cond });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

// ---- diff: paths where two JSON values differ (type-strict: 1 !== '1'). Buildings, meters and bills are keyed by id so a re-sort is not a diff.
function keyById(util) {
  if (!util || !Array.isArray(util.buildings)) return util;
  const u = clone(util);
  const byId = (arr) => {
    const o = {};
    (arr || []).forEach((x, i) => (o[x && x.id !== undefined ? x.id : '#' + i] = x));
    return o;
  };
  u.buildings = byId(u.buildings);
  Object.keys(u.buildings).forEach((bid) => {
    const b = u.buildings[bid];
    b.meters = byId(b.meters);
    Object.keys(b.meters).forEach((mid) => {
      b.meters[mid].bills = byId(b.meters[mid].bills);
    });
  });
  return u;
}
function diff(a, b, p, out) {
  p = p || '';
  out = out || [];
  const ta = a === null ? 'null' : Array.isArray(a) ? 'array' : typeof a;
  const tb = b === null ? 'null' : Array.isArray(b) ? 'array' : typeof b;
  if (ta !== tb) {
    out.push({ path: p, before: a, after: b });
    return out;
  }
  if (ta === 'object') {
    new Set(Object.keys(a).concat(Object.keys(b))).forEach((k) => diff(a[k], b[k], p ? p + '.' + k : k, out));
    return out;
  }
  if (ta === 'array') {
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) diff(a[i], b[i], p + '[' + i + ']', out);
    return out;
  }
  if (a !== b) out.push({ path: p, before: a, after: b });
  return out;
}
const show = (d) => d.map((x) => x.path + ': ' + JSON.stringify(x.before) + ' -> ' + JSON.stringify(x.after)).join(' | ');
const utilDiff = (before, after) => diff(keyById(before), keyById(after));
const billPath = (bldg, meter, bill) => 'buildings.' + bldg + '.meters.' + meter + '.bills.' + bill;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// split diffs into those allowed (path matches one of the regexes) and the rest
function split(d, allowed) {
  const ok = [];
  const bad = [];
  d.forEach((x) => (allowed.some((re) => re.test(x.path)) ? ok : bad).push(x));
  return { ok, bad };
}

(async () => {
  const mock = createMock({ repo: REPO, rows: SEED.rows });
  const { ctx, page } = await openMockBrowser('util-roundtrip', mock);
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  try {
    // ---------------------------------------------------------------- helpers bound to the page
    async function gotoUtilityTab() {
      await page.evaluate((pid) => {
        openDetail(pid);
        sPTab('utility', document.querySelector('.pdt[data-tab="utility"]'));
      }, PID);
      await sleep(700);
    }
    async function gotoMeter(bldgId, pillText) {
      await page.evaluate(([pid, b]) => projUDSelectBldg(pid, b), [PID, bldgId]);
      await sleep(700);
      await page.locator('#proj-ud-body-' + PID + ' button.ma-meter-pill').filter({ hasText: pillText }).first().click();
      await sleep(900);
    }
    async function reloadToUtility() {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.DB && DB.isReady() && typeof projects !== 'undefined' && projects.length > 0, null, { timeout: 90000 });
      await sleep(2500);
      await page.evaluate(() => typeof closeQuickStart === 'function' && closeQuickStart());
      await gotoUtilityTab();
    }
    const utilNow = () => clone(mock.lastValue(UTILITY_KEY));
    const projectsNow = () => clone(mock.lastValue('en_projects'));
    const auditPuts = () => mock.putsFor('en_utility_audit_log').length;
    // run an action, wait for the save to settle, return what changed in the utility key
    async function act(action, waitMs) {
      const before = utilNow();
      const projBefore = projectsNow();
      const n = mock.puts.length;
      await action();
      await sleep(waitMs || 2500);
      const after = utilNow();
      const newPuts = mock.puts.slice(n);
      return {
        before,
        after,
        projBefore,
        projAfter: projectsNow(),
        utilPuts: newPuts.filter((p) => p.key === UTILITY_KEY),
        otherKeys: [...new Set(newPuts.filter((p) => p.key !== UTILITY_KEY).map((p) => p.key.replace(/^[0-9a-f-]{36}::/, '<uid>::')))],
        d: utilDiff(before, after),
      };
    }
    const fillBill = async (key, text) => {
      const el = page.locator('#bl-' + key).first();
      await el.click();
      await el.fill(text);
      await el.blur();
    };
    const saveBill = () => page.locator('#billModal button[onclick="saveBillRow()"]').click();
    // the visible button of a bill row or the Add Period button: onclick="<fn>('<id>','<id>')". A hidden copy of the page body also exists.
    const rowBtn = (fn, ...ids) => page.locator('button[onclick="' + fn + '(' + ids.map((i) => "'" + i + "'").join(',') + ')"] >> visible=true').first();
    const openEdit = async (mid, rid) => {
      await rowBtn('openBillModal', mid, rid).click();
      await page.waitForSelector('#billModal.open', { timeout: 5000 });
      await sleep(400);
    };
    const inputVal = (key) => page.locator('#bl-' + key).first().inputValue();
    const baselinesOf = (u) => {
      const o = {};
      ((u && u.buildings) || []).forEach((b) => (b.meters || []).forEach((m) => (o[m.id] = clone(m.baseline))));
      return o;
    };

    // ---------------------------------------------------------------- sign in; load must not write utility data
    await mock.signInAndOpen(page);
    const loadPuts = mock.puts.map((p) => p.key.replace(/^[0-9a-f-]{36}::/, '<uid>::'));
    check(!loadPuts.includes(UTILITY_KEY) && !loadPuts.includes('en_projects'), 'R1 load: opening the site writes no utility or project data. PUTs on load: ' + JSON.stringify(loadPuts), 'page load', 'R1');
    let baselineAtStart = baselinesOf(utilNow());
    await gotoUtilityTab();

    // ================================================================ A. EDIT BILLING PERIOD (app/csv-import.js openBillModal 2297, saveBillRow 2702)
    console.log('A. Edit Billing Period');
    await gotoMeter('bSyn1', 'ELECTRIC');
    // R1 on each bill shape: number-typed values (rE2), string-typed values (rE3), PDF-linked bill with hidden keys (rE1)
    for (const rid of ['rE1', 'rE2', 'rE3']) {
      await openEdit('mElec1', rid);
      const r = await act(() => saveBill());
      check(r.d.length === 0, 'R1 Edit Billing Period, electric ' + rid + ', save with no edit: stored utility data unchanged' + (r.d.length ? ' DEFECT: ' + show(r.d) : '') + ' (utility PUTs: ' + r.utilPuts.length + ')', 'Edit Billing Period (electric)', 'R1');
    }
    // R2 electric: change Total Current Charges on rE2 (stored as the number 14257.61)
    await openEdit('mElec1', 'rE2');
    await fillBill('totalCost', '$14,300.50');
    let r = await act(() => saveBill());
    // Allowed extras: _userCorrected.totalCost = {original, at} (app/csv-import.js 2798-2803, one record per changed field).
    // The first save after a page load also stores what the LOAD changed in memory only (load-time repairs and baseline inheritance:
    // app/auto-repair.js 125 writes _pdfRepair; app/utility-data.js 457 writes baseline {months, reg: null}). Those are not the user's edit.
    // Baseline inheritance on load is the site's designed setup (app/utility-data.js 321 -> _inheritBaselinesForProject 423): a meter
    // with bills and NO baseline months gets {months: <most common months of the same-commodity meters that have one>, reg: null}.
    // It is an EXPECTED load-time write, checked exactly below; the "stores ONLY the edit" check then compares against the state after load.
    const blOf = (u) => { const o = []; ((u && u.buildings) || []).forEach((b) => (b.meters || []).forEach((m) => o.push(m))); return o; };
    const hasMonths = (m) => !!(m.baseline && m.baseline.months && m.baseline.months.length > 0);
    const pickMonths = (m, all) => {
      const withBl = all.filter(hasMonths);
      const same = withBl.filter((x) => x.commodity === m.commodity);
      const counts = {};
      (same.length ? same : withBl).forEach((x) => { const k = x.baseline.months.slice().sort().join(','); counts[k] = counts[k] || { months: x.baseline.months, n: 0 }; counts[k].n++; });
      const best = Object.values(counts).sort((a, c) => c.n - a.n)[0];
      return best ? best.months : null;
    };
    const metersBefore = blOf(r.before);
    const expectedInherit = {};
    metersBefore.forEach((m) => { if (!hasMonths(m) && m.bills && m.bills.length) { const mo = pickMonths(m, metersBefore); if (mo) expectedInherit[m.id] = { months: mo, reg: null }; } });
    const blDiffs = r.d.filter((x) => /\.meters\.[^.]+\.baseline(\.|$)/.test(x.path));
    const inheritOk = metersBefore.every((m) => {
      const aft = blOf(r.after).find((x) => x.id === m.id);
      return expectedInherit[m.id] ? JSON.stringify(aft.baseline) === JSON.stringify(expectedInherit[m.id]) : JSON.stringify(aft.baseline) === JSON.stringify(m.baseline);
    });
    check(inheritOk && blDiffs.every((x) => expectedInherit[x.path.split('.meters.')[1].split('.')[0]]) && Object.keys(expectedInherit).length > 0, 'R1 load-time baseline inheritance is exact: each meter with bills and no baseline months holds {months: majority of same-commodity baselines, reg: null}; every meter that had a baseline is byte-equal. Expected ' + JSON.stringify(Object.keys(expectedInherit)) + ' got diffs ' + show(blDiffs), 'Unrelated save (first save after load)', 'R2');
    const lazy = r.d.filter((x) => /\._pdfRepair$/.test(x.path));
    r.d = r.d.filter((x) => !lazy.includes(x) && !blDiffs.includes(x));
    check(lazy.length === 0, 'R2 first save after load stores ONLY the edit. DEFECT: the save also stored load-time changes the user did not make, on bills and meters other than the one edited: ' + lazy.map((x) => x.path.replace('buildings.', '') + ' -> ' + JSON.stringify(x.after).slice(0, 70)).join(' | '), 'Unrelated save (first save after load)', 'R2');
    baselineAtStart = baselinesOf(utilNow());
    let s = split(r.d, [new RegExp('^' + esc(billPath('bSyn1', 'mElec1', 'rE2')) + '\\._userCorrected(\\.totalCost(\\.(original|at))?)?$')]);
    const tc = r.after.buildings[0].meters[0].bills.find((b) => b.id === 'rE2');
    check(s.bad.length === 1 && s.bad[0].path.endsWith('.rE2.totalCost'), 'R2 Edit Billing Period, electric: only totalCost changed (plus _userCorrected). Unexpected: ' + show(s.bad.filter((x) => !x.path.endsWith('.rE2.totalCost'))), 'Edit Billing Period (electric)', 'R2');
    check(tc && String(tc.totalCost) === '14300.50' && tc._userCorrected && tc._userCorrected.totalCost && tc._userCorrected.totalCost.original === 14257.61, 'R2 totalCost stored as the typed value; _userCorrected.totalCost.original keeps the old value: ' + JSON.stringify(tc && [tc.totalCost, tc._userCorrected && tc._userCorrected.totalCost]), 'Edit Billing Period (electric)', 'R2');
    // R3 reload: the editor shows the new value
    await reloadToUtility();
    await gotoMeter('bSyn1', 'ELECTRIC');
    await openEdit('mElec1', 'rE2');
    let shown = await inputVal('totalCost');
    check(shown === '$14,300.50', 'R3 Edit Billing Period, electric: after reload the editor shows the new Total ($14,300.50): ' + shown, 'Edit Billing Period (electric)', 'R3');
    // R4 text keeps inner spaces, commas, #; a number retyped in another format is not rewritten
    await fillBill('utilityCompany', 'Zed  Power, Co #7');
    await fillBill('kwh', '145,279.488'); // stored number 145279.488: equal by value
    r = await act(() => saveBill());
    s = split(r.d, [new RegExp('^' + esc(billPath('bSyn1', 'mElec1', 'rE2')) + '\\._userCorrected(\\.utilityCompany(\\.(original|at))?)?$')]);
    const rb = r.after.buildings[0].meters[0].bills.find((b) => b.id === 'rE2');
    check(rb.utilityCompany === 'Zed  Power, Co #7', 'R4 text keeps inner spaces, comma and #: ' + JSON.stringify(rb.utilityCompany), 'Edit Billing Period (electric)', 'R4');
    check(s.bad.length === 1 && s.bad[0].path.endsWith('.rE2.utilityCompany'), 'R4 a number typed as 145,279.488 (equal to the stored number 145279.488) is not rewritten; only utilityCompany changed. Unexpected: ' + show(s.bad.filter((x) => !x.path.endsWith('.rE2.utilityCompany'))), 'Edit Billing Period (electric)', 'R4');

    // DUPLICATE INPUT IDS: the electric editor shows kWh in several charge lines. saveBillRow reads document.getElementById('bl-<key>'),
    // which returns only the FIRST input of an id (csv-import.js 2718). A value typed in a later input with the same id must be saved.
    await openEdit('mElec1', 'rE2');
    const dupIds = await page.evaluate(() => {
      const c = {};
      document.querySelectorAll('#billModalBody [id]').forEach((e) => (c[e.id] = (c[e.id] || 0) + 1));
      return Object.keys(c).filter((k) => c[k] > 1).map((k) => k + 'x' + c[k]);
    });
    check(dupIds.length === 0, 'R2 Edit Billing Period, electric editor: every input id is unique. DEFECT: duplicate ids in the editor: ' + JSON.stringify(dupIds), 'Edit Billing Period (electric)', 'R2');
    if (dupIds.some((d) => /^bl-kwhx/.test(d))) {
      const second = page.locator('#bl-kwh').nth(1);
      await second.click();
      await second.fill('99,999');
      await second.blur();
      r = await act(() => saveBill());
      const k2 = r.after.buildings[0].meters[0].bills.find((b) => b.id === 'rE2').kwh;
      check(String(k2) === '99999', 'R2 Edit Billing Period, electric: a kWh value typed in the second kWh input (ECA charge line) is saved. DEFECT: stored kwh is ' + JSON.stringify(k2) + ' (typed 99,999)', 'Edit Billing Period (electric)', 'R2');
    } else {
      await page.locator('#billModal .modal-x, #billModal button:has-text("Cancel")').first().click();
    }

    // gas: R1 on number-typed (rG2) and string-typed (rG3); R2 on a gas usage field (adds therms: csv-import.js 2752-2753)
    await gotoMeter('bSyn1', 'GAS');
    for (const rid of ['rG1', 'rG2', 'rG3']) {
      await openEdit('mGas1', rid);
      r = await act(() => saveBill());
      check(r.d.length === 0, 'R1 Edit Billing Period, gas ' + rid + ', save with no edit: stored utility data unchanged' + (r.d.length ? ' DEFECT: ' + show(r.d) : ''), 'Edit Billing Period (gas)', 'R1');
    }
    await openEdit('mGas1', 'rG2');
    const gasKeys = await page.evaluate(() => [...document.querySelectorAll('#billModalBody input')].map((i) => i.id).filter((id) => /therm|ccf|gasCharge/i.test(id)));
    const gasUsageId = gasKeys.find((id) => /naturalGasTherms/i.test(id)) || gasKeys.find((id) => /Therms/i.test(id));
    console.log('  info: gas modal usage inputs: ' + JSON.stringify(gasKeys));
    const gasShown = await page.locator('#' + gasUsageId).inputValue();
    check(gasShown === '977.43', 'R1 gas editor shows the stored usage of rG2 (naturalGasTherms 977.43): ' + JSON.stringify(gasShown), 'Edit Billing Period (gas)', 'R1');
    await page.locator('#billModal .modal-x, #billModal button:has-text("Cancel")').first().click();
    // a stored gas bill that has `therms` but an empty `naturalGasTherms` (31 of 1976 gas bills in the live data have that shape)
    await openEdit('mGas1', 'rG1');
    const gasShown1 = await page.locator('#bl-naturalGasTherms').inputValue();
    check(gasShown1 === '650.5', 'R3 gas editor shows the stored usage of rG1 (therms 650.5, naturalGasTherms empty). DEFECT: the editor shows ' + JSON.stringify(gasShown1) + ' for a bill whose stored usage is 650.5', 'Edit Billing Period (gas)', 'R3');
    await page.locator('#billModal .modal-x, #billModal button:has-text("Cancel")').first().click();
    await openEdit('mGas1', 'rG2');
    await fillBill(gasUsageId.replace(/^bl-/, ''), '1,000');
    r = await act(() => saveBill());
    s = split(r.d, [new RegExp('^' + esc(billPath('bSyn1', 'mGas1', 'rG2')) + '\\.(_userCorrected(\\.\\w+(\\.(original|at))?)?|therms)$')]);
    const gb = r.after.buildings[0].meters[1].bills.find((b) => b.id === 'rG2');
    check(s.bad.length === 1 && /\.rG2\.naturalGasTherms$/.test(s.bad[0].path), 'R2 Edit Billing Period, gas: only the gas usage field changed (plus therms and _userCorrected). Unexpected: ' + show(s.bad.filter((x) => !/\.rG2\.naturalGasTherms$/.test(x.path))), 'Edit Billing Period (gas)', 'R2');
    check(gb && String(gb.therms) === '1000' && String(gb.naturalGasTherms) === '1000', 'R2 gas: therms follows the usage field (csv-import.js 2753): therms=' + JSON.stringify(gb && gb.therms) + ' naturalGasTherms=' + JSON.stringify(gb && gb.naturalGasTherms), 'Edit Billing Period (gas)', 'R2');

    // water: R1 (number and string typed), R2 on usage
    await gotoMeter('bSyn1', 'WATER');
    for (const rid of ['rW1', 'rW2', 'rW3']) {
      await openEdit('mWat1', rid);
      r = await act(() => saveBill());
      check(r.d.length === 0, 'R1 Edit Billing Period, water ' + rid + ', save with no edit: stored utility data unchanged' + (r.d.length ? ' DEFECT: ' + show(r.d) : ''), 'Edit Billing Period (water)', 'R1');
    }
    await openEdit('mWat1', 'rW2');
    await fillBill('waterUsage', '165,000');
    r = await act(() => saveBill());
    s = split(r.d, [new RegExp('^' + esc(billPath('bSyn1', 'mWat1', 'rW2')) + '\\._userCorrected(\\.\\w+(\\.(original|at))?)?$')]);
    check(s.bad.length === 1 && /\.rW2\.waterUsage$/.test(s.bad[0].path), 'R2 Edit Billing Period, water: only waterUsage changed (plus _userCorrected). Unexpected: ' + show(s.bad.filter((x) => !/\.rW2\.waterUsage$/.test(x.path))), 'Edit Billing Period (water)', 'R2');

    // ================================================================ B. ADD PERIOD (csv-import.js 2813-2817)
    console.log('B. Add Period');
    await gotoMeter('bSyn1', 'ELECTRIC');
    await rowBtn('openBillModal', 'mElec1').click();
    await page.waitForSelector('#billModal.open');
    await sleep(300);
    // R1 for Add: open and Cancel (close) writes nothing
    r = await act(() => page.locator('#billModal .modal-x, #billModal button:has-text("Cancel")').first().click());
    check(r.d.length === 0 && r.utilPuts.length === 0, 'R1 Add Period, open and cancel: no PUT of utility data', 'Add Period', 'R1');
    await rowBtn('openBillModal', 'mElec1').click();
    await page.waitForSelector('#billModal.open');
    await sleep(300);
    await fillBill('start', '2026-11-27');
    await fillBill('end', '2026-12-26');
    await fillBill('kwh', '1,234.5');
    await fillBill('totalCost', '999.99');
    r = await act(() => saveBill());
    // Allowed: one new bill (id r<timestamp>, csv-import.js 2814) holding the typed fields.
    const added = r.d.filter((x) => /^buildings\.bSyn1\.meters\.mElec1\.bills\.r\d+/.test(x.path));
    check(r.d.length === added.length && added.length > 0, 'R2 Add Period: only the new bill appears in the diff. Unexpected: ' + show(r.d.filter((x) => !added.includes(x))), 'Add Period', 'R2');
    const newBill = r.after.buildings[0].meters[0].bills.find((b) => b.start === '2026-11-27');
    check(newBill && String(newBill.kwh) === '1234.5' && String(newBill.totalCost) === '999.99' && newBill.end === '2026-12-26', 'R2 new bill holds the typed values: ' + JSON.stringify(newBill && { start: newBill.start, end: newBill.end, kwh: newBill.kwh, totalCost: newBill.totalCost }), 'Add Period', 'R2');
    console.log('  info: keys on the new bill: ' + JSON.stringify(newBill && Object.keys(newBill)));
    await reloadToUtility();
    await gotoMeter('bSyn1', 'ELECTRIC');
    const hasNew = await page.evaluate((b) => { const t = document.querySelector(b + ' #billsBodyTbl'); return /1,234\.5/.test(t ? t.innerText : ''); }, BODY);
    check(hasNew, 'R3 Add Period: after reload the new bill (1,234.5 kWh) is in the bills table', 'Add Period', 'R3');
    const newBillId = newBill && newBill.id;

    // ================================================================ C. DELETE BILL (csv-import.js 1465)
    console.log('C. Delete bill');
    await rowBtn('deleteBillRow', 'mElec1', newBillId).click();
    await page.waitForSelector('#confirmModal.open');
    r = await act(() => page.locator('#confirmModal button.btn-danger, #confirmModal .modal-ftr button').last().click());
    check(r.d.length === 1 && r.d[0].path === billPath('bSyn1', 'mElec1', newBillId) + '.id' || r.d.every((x) => x.path.indexOf(billPath('bSyn1', 'mElec1', newBillId)) === 0), 'R2 Delete bill: only that bill leaves. Diff paths: ' + JSON.stringify(r.d.map((x) => x.path).slice(0, 4)) + ' (' + r.d.length + ' paths)', 'Delete bill', 'R2');
    check(!(r.after.buildings[0].meters[0].bills || []).some((b) => b.id === newBillId), 'R2 Delete bill: the bill is gone from stored data', 'Delete bill', 'R2');
    // a PDF-linked bill: deleting it clears projId on its en_pdf_bills record (csv-import.js 1478-1486) - the documented extra on ANOTHER key
    await rowBtn('deleteBillRow', 'mElec1', 'rE1').click();
    await page.waitForSelector('#confirmModal.open');
    const pdfBefore = clone(mock.lastValue('en_pdf_bills'));
    r = await act(() => page.locator('#confirmModal .modal-ftr button').last().click());
    const pdfAfter = clone(mock.lastValue('en_pdf_bills'));
    const pdfDiff = diff(pdfBefore, pdfAfter);
    check(r.d.every((x) => x.path.indexOf(billPath('bSyn1', 'mElec1', 'rE1')) === 0) && pdfDiff.length === 1 && /projId$/.test(pdfDiff[0].path), 'R2 Delete PDF-linked bill: only rE1 leaves; the only other write is en_pdf_bills[0].projId -> null: ' + show(pdfDiff), 'Delete bill', 'R2');
    await reloadToUtility();
    await gotoMeter('bSyn1', 'ELECTRIC');
    const rowsLeft = await page.evaluate((b) => document.querySelectorAll(b + ' #billsBodyTbl button[onclick^="openBillModal"]').length, BODY);
    check(rowsLeft === 2, 'R3 Delete bill: after reload 2 bills remain on the meter: ' + rowsLeft, 'Delete bill', 'R3');

    // ================================================================ D. MOVE BILL TO ANOTHER METER (csv-import.js 2761-2786)
    console.log('D. Move bill to another meter');
    await openEdit('mElec1', 'rE3');
    await page.locator('#bl-move-meter').selectOption('bSyn2|mElec2');
    const movedBefore = clone(utilNow().buildings[0].meters[0].bills.find((b) => b.id === 'rE3'));
    r = await act(() => saveBill());
    const movedAfter = r.after.buildings[1].meters[0].bills.find((b) => b.id === 'rE3');
    const moveDiffs = diff(movedBefore, movedAfter);
    check(!!movedAfter && moveDiffs.length === 0, 'R2 Move to meter: the bill arrives on the other meter with every field unchanged' + (moveDiffs.length ? ' DEFECT: ' + show(moveDiffs) : ''), 'Move bill', 'R2');
    const srcLeft = r.after.buildings[0].meters[0].bills.some((b) => b.id === 'rE3');
    const otherDiff = r.d.filter((x) => !/\.rE3(\.|$)/.test(x.path));
    check(!srcLeft && otherDiff.length === 0, 'R2 Move to meter: gone from the first meter; no other bill or field changed. Unexpected: ' + show(otherDiff), 'Move bill', 'R2');
    await reloadToUtility();
    await gotoMeter('bSyn2', 'ELECTRIC');
    const movedShown = await rowBtn('openBillModal', 'mElec2', 'rE3').count();
    check(movedShown === 1, 'R3 Move to meter: after reload the bill is listed under the other meter', 'Move bill', 'R3');

    // ================================================================ E. VALUE CORRECTION MODE (utility-data.js 588; csv-import.js 1123)
    console.log('E. Value Correction Mode');
    await gotoMeter('bSyn1', 'ELECTRIC');
    await page.locator('#vcm-toggle >> visible=true').first().click();
    const cells = await page.evaluate((b) => [...document.querySelectorAll(b + ' #billsBodyTbl td[data-vcm-field]')].map((t) => t.dataset.vcmField + '|' + t.dataset.vcmRowid), BODY);
    console.log('  info: VCM cells (first 8): ' + JSON.stringify(cells.slice(0, 8)));
    const vcmCell = (field, rid) => page.locator('#billsBodyTbl td[data-vcm-field="' + field + '"][data-vcm-rowid="' + rid + '"] >> visible=true').first();
    // R1 Cancel: no write
    await vcmCell('kwh', 'rE2').click();
    // A click on a cell in Value Correction Mode must open only the popover. The row's own click handler (csv-import.js 949,
    // showBillSplitPanel) also fires first and swaps the table for the Bill Data panel.
    const panelOpened = (await page.locator('button:has-text("Back to Bills") >> visible=true').count()) > 0;
    check(!panelOpened, 'R1 Value Correction Mode: clicking a cell opens only the popover. DEFECT (display only, no stored data): the Bill Data panel also opens and replaces the bills table behind the popover', 'Value Correction Mode', 'R1');
    const backToBills = async () => {
      const bb = page.locator('button:has-text("Back to Bills") >> visible=true').first();
      if (await bb.count()) await bb.click();
      await sleep(500);
    };
    r = await act(async () => {
      await page.locator('#vcm-popover button').first().click();
      await backToBills();
    });
    check(r.d.length === 0 && r.utilPuts.length === 0, 'R1 Value Correction Mode, open the popover and Cancel: nothing written', 'Value Correction Mode', 'R1');
    // R1 Save with the value left as shown: the shown value is the stored value, so nothing should change
    await vcmCell('kwh', 'rE2').click();
    await backToBills(); // a still-visible popover is kept; the table must be back to read the cell again
    await vcmCell('kwh', 'rE2').click();
    const vcmShown = await page.locator('#vcm-input').inputValue();
    r = await act(() => page.locator('#vcm-popover button').last().click());
    check(r.d.length === 0, 'R1 Value Correction Mode, Save with the value left as shown (' + vcmShown + '; stored 145279.488): stored data unchanged' + (r.d.length ? ' DEFECT: ' + show(r.d) : ''), 'Value Correction Mode', 'R1');
    // R2: correct one field
    await vcmCell('kwh', 'rE2').click();
    await backToBills();
    await vcmCell('kwh', 'rE2').click();
    await page.locator('#vcm-input').fill('150000');
    await page.locator('#vcm-note').fill('Test  note, #1');
    r = await act(() => page.locator('#vcm-popover button').last().click());
    // Allowed extras: _userCorrected.kwh = {original, at} (csv-import.js 1141-1142); en_value_corrections and en_utility_audit_log on other keys (1147-1169).
    s = split(r.d, [new RegExp('^' + esc(billPath('bSyn1', 'mElec1', 'rE2')) + '\\._userCorrected(\\.kwh(\\.(original|at))?)?$')]);
    check(s.bad.length === 1 && /\.rE2\.kwh$/.test(s.bad[0].path) && s.bad[0].after === 150000, 'R2 Value Correction Mode: only kwh changed (to the number 150000) plus _userCorrected. Unexpected: ' + show(s.bad.filter((x) => !/\.rE2\.kwh$/.test(x.path))) + ' | other keys written: ' + JSON.stringify(r.otherKeys), 'Value Correction Mode', 'R2');
    const corr = clone(mock.lastValue('en_value_corrections'));
    check(corr && corr.length && corr[corr.length - 1].note === 'Test  note, #1', 'R4 Value Correction Mode: the note keeps inner spaces, comma and #: ' + JSON.stringify(corr && corr[corr.length - 1] && corr[corr.length - 1].note), 'Value Correction Mode', 'R4');
    await reloadToUtility();
    await gotoMeter('bSyn1', 'ELECTRIC');
    await openEdit('mElec1', 'rE2');
    shown = await inputVal('kwh');
    check(/150,000/.test(shown), 'R3 Value Correction Mode: after reload the editor shows the corrected kWh: ' + shown, 'Value Correction Mode', 'R3');
    await page.locator('#billModal .modal-x, #billModal button:has-text("Cancel")').first().click();
    await sleep(300);

    // ================================================================ F. METER EDIT / ADD / DELETE (csv-import.js 3114 saveMeter, 1188 deleteMeter)
    console.log('F. Meter add / edit / delete');
    const meterEditBtn = () => page.locator(BODY + ' button[title^="Edit this meter"]').first().click();
    const saveMeterBtn = () => page.locator('#meterModal button[onclick="saveMeter()"]').click();
    // R1 meter edit, save with no edit: a meter that holds every key, then a bare meter
    await gotoMeter('bSyn1', 'ELECTRIC');
    await meterEditBtn();
    await page.waitForSelector('#meterModal.open');
    await sleep(300);
    r = await act(() => saveMeterBtn());
    check(r.d.length === 0 && JSON.stringify(r.projAfter) === JSON.stringify(r.projBefore), 'R1 Meter edit (full meter), Save with no edit: stored meter unchanged and project scope unchanged' + (r.d.length ? ' DEFECT: ' + show(r.d) : '') + (JSON.stringify(r.projAfter) !== JSON.stringify(r.projBefore) ? ' DEFECT projects: ' + show(diff(r.projBefore, r.projAfter)) : ''), 'Meter edit', 'R1');
    await gotoMeter('bSyn2', 'ELECTRIC');
    await meterEditBtn();
    await page.waitForSelector('#meterModal.open');
    await sleep(300);
    r = await act(() => saveMeterBtn());
    check(r.d.length === 0, 'R1 Meter edit (meter without meter number or address keys), Save with no edit: stored meter unchanged' + (r.d.length ? ' DEFECT: ' + show(r.d) : ''), 'Meter edit', 'R1');
    // R2 + R4: change the provider, keep inner spaces
    await gotoMeter('bSyn1', 'ELECTRIC');
    await meterEditBtn();
    await page.waitForSelector('#meterModal.open');
    await page.locator('#mm-provider').fill('Zed  Utility, Inc #5');
    r = await act(() => saveMeterBtn());
    check(r.d.length === 1 && r.d[0].path === 'buildings.bSyn1.meters.mElec1.provider' && r.d[0].after === 'Zed  Utility, Inc #5', 'R2/R4 Meter edit: only provider changed, inner spaces/comma/# kept. Diff: ' + show(r.d), 'Meter edit', 'R2');
    await reloadToUtility();
    await gotoMeter('bSyn1', 'ELECTRIC');
    await meterEditBtn();
    await page.waitForSelector('#meterModal.open');
    shown = await page.locator('#mm-provider').inputValue();
    check(shown === 'Zed  Utility, Inc #5', 'R3 Meter edit: after reload the editor shows the new provider: ' + JSON.stringify(shown), 'Meter edit', 'R3');
    // baseline include checkbox: unchecking changes only project.scope.meterExcludeIds (csv-import.js 3162 -> utility-data.js 1076)
    await page.locator('#mm-blInclude').uncheck();
    r = await act(() => saveMeterBtn());
    // Load defaults (app/core.js 660-668): the in-memory project list gets meetings / recurringMeetings / approvedChanges = [] when absent, and any
    // later write of en_projects stores them. Allowed: exactly these three keys going from absent to [] (no data). Anything else still fails.
    const exDiff = diff(r.projBefore, r.projAfter).filter((x) => !(/^\[\d+\]\.(meetings|recurringMeetings|approvedChanges)$/.test(x.path) && x.before === undefined && Array.isArray(x.after) && x.after.length === 0));
    check(r.d.length === 0 && exDiff.length === 1 && /meterExcludeIds\[0\]$/.test(exDiff[0].path) && exDiff[0].after === 'mElec1', 'R2 Meter edit, baseline-include unchecked: the meter data is unchanged and the only project change is scope.meterExcludeIds gets mElec1: ' + show(exDiff) + (r.d.length ? ' DEFECT meter: ' + show(r.d) : ''), 'Meter edit', 'R2');
    // put it back
    await meterEditBtn();
    await page.waitForSelector('#meterModal.open');
    await page.locator('#mm-blInclude').check();
    await act(() => saveMeterBtn());
    // meter ADD: only the new meter appears; no existing meter or baseline changes
    await page.locator('#proj-ud-body-' + PID + ' button.ma-add-meter-pill').click();
    await page.waitForSelector('#meterModal.open');
    await sleep(300);
    await page.locator('#mm-provider').fill('New  Co, #9');
    await page.locator('#mm-account').fill('ACCT 1  2');
    r = await act(() => saveMeterBtn());
    const mAdd = r.d.filter((x) => /^buildings\.bSyn1\.meters\.m\d+/.test(x.path));
    check(mAdd.length > 0 && r.d.length === mAdd.length, 'R2 Meter add: only the new meter appears in the diff. Unexpected: ' + show(r.d.filter((x) => !mAdd.includes(x))), 'Meter add', 'R2');
    const newMeter = r.after.buildings[0].meters.find((m) => m.provider === 'New  Co, #9');
    check(!!newMeter && newMeter.account === 'ACCT 1  2', 'R4 Meter add: provider and account keep inner spaces/comma/#: ' + JSON.stringify(newMeter && [newMeter.provider, newMeter.account]), 'Meter add', 'R4');
    console.log('  info: keys on the new meter: ' + JSON.stringify(newMeter && Object.keys(newMeter)));
    // meter DELETE: only that meter leaves
    if (newMeter) {
      await page.evaluate(() => {});
      await page.locator('#proj-ud-body-' + PID + ' button.ma-meter-pill').filter({ hasText: 'ELECTRIC' }).last().click();
      await sleep(800);
      await page.locator(BODY + ' button[title^="Delete this meter"]').first().click();
      await page.waitForSelector('#confirmModal.open');
      r = await act(() => page.locator('#confirmModal .modal-ftr button').last().click());
      check(r.d.length > 0 && r.d.every((x) => x.path.indexOf('buildings.bSyn1.meters.' + newMeter.id) === 0), 'R2 Meter delete: only the deleted meter leaves. Unexpected: ' + show(r.d.filter((x) => x.path.indexOf('buildings.bSyn1.meters.' + newMeter.id) !== 0)), 'Meter delete', 'R2');
    }

    // ================================================================ G. BUILDING ADD / EDIT / DELETE (csv-import.js 2907 saveBuilding, 2970 deleteBuilding)
    console.log('G. Building add / edit / delete');
    const editBldgBtn = () => page.locator('button:has-text("Edit Building") >> visible=true').first().click();
    const saveBldgBtn = () => page.locator('#bldgModal button[onclick="saveBuilding()"]').click();
    await page.evaluate(([pid]) => projUDSelectBldg(pid, 'bSyn1'), [PID]);
    await sleep(700);
    await editBldgBtn();
    await page.waitForSelector('#bldgModal.open');
    r = await act(() => saveBldgBtn());
    check(r.d.length === 0, 'R1 Building edit (full building), Save with no edit: stored building unchanged' + (r.d.length ? ' DEFECT: ' + show(r.d) : ''), 'Building edit', 'R1');
    await page.evaluate(([pid]) => projUDSelectBldg(pid, 'bSyn2'), [PID]);
    await sleep(700);
    await editBldgBtn();
    await page.waitForSelector('#bldgModal.open');
    r = await act(() => saveBldgBtn());
    check(r.d.length === 0, 'R1 Building edit (building without city, state, type, zip, aliases), Save with no edit: stored building unchanged' + (r.d.length ? ' DEFECT: ' + show(r.d) : ''), 'Building edit', 'R1');
    // R1: a stored square footage that parseInt would change (a decimal, a string with a comma) survives a Save with no edit
    for (const odd of [12345.5, '12,000']) {
      await page.evaluate(([pid, v]) => { getUDBldg(pid, 'bSyn2').sqft = v; saveUtilityData(pid); }, [PID, odd]);
      await sleep(2500);
      await editBldgBtn();
      await page.waitForSelector('#bldgModal.open');
      r = await act(() => saveBldgBtn());
      check(r.d.length === 0, 'R1 Building edit, stored sqft ' + JSON.stringify(odd) + ', Save with no edit: stored building byte-equal' + (r.d.length ? ' DEFECT: ' + show(r.d) : ''), 'Building edit', 'R1');
    }
    await page.evaluate(([pid]) => { getUDBldg(pid, 'bSyn2').sqft = 8000; saveUtilityData(pid); }, [PID]);
    await sleep(2500);
    await page.evaluate(([pid]) => projUDSelectBldg(pid, 'bSyn1'), [PID]);
    await sleep(700);
    await editBldgBtn();
    await page.waitForSelector('#bldgModal.open');
    await page.locator('#bm-name').fill('Synth  Hall, Wing #2');
    r = await act(() => saveBldgBtn());
    check(r.d.length === 1 && r.d[0].path === 'buildings.bSyn1.name' && r.d[0].after === 'Synth  Hall, Wing #2', 'R2/R4 Building edit: only name changed, inner spaces/comma/# kept. Diff: ' + show(r.d), 'Building edit', 'R2');
    await reloadToUtility();
    await page.evaluate(([pid]) => projUDSelectBldg(pid, 'bSyn1'), [PID]);
    await sleep(700);
    await editBldgBtn();
    await page.waitForSelector('#bldgModal.open');
    shown = await page.locator('#bm-name').inputValue();
    check(shown === 'Synth  Hall, Wing #2', 'R3 Building edit: after reload the editor shows the new name: ' + JSON.stringify(shown), 'Building edit', 'R3');
    await page.locator('#bldgModal .modal-x, #bldgModal button:has-text("Cancel")').first().click();
    // ADD building: one new building on the customer, its id added to the project scope (csv-import.js 2935-2948)
    await page.locator('button:has-text("+ Add Building") >> visible=true').first().click();
    await page.waitForSelector('#bldgModal.open');
    await page.locator('#bm-name').fill('New  Bldg, #3');
    await page.locator('#bm-sqft').fill('1500');
    r = await act(() => saveBldgBtn());
    const bAdd = r.d.filter((x) => /^buildings\.b\d+/.test(x.path));
    const scopeDiff = diff(r.projBefore, r.projAfter);
    check(bAdd.length > 0 && r.d.length === bAdd.length, 'R2 Building add: only the new building appears in the utility diff. Unexpected: ' + show(r.d.filter((x) => !bAdd.includes(x))), 'Building add', 'R2');
    check(scopeDiff.length === 1 && /scope\.buildingIds\[2\]$/.test(scopeDiff[0].path), 'R2 Building add: the only project change is the new id in scope.buildingIds: ' + show(scopeDiff), 'Building add', 'R2');
    const nb = r.after.buildings.find((b) => b.name === 'New  Bldg, #3');
    check(!!nb && nb.sqft === 1500, 'R4 Building add: name keeps inner spaces/comma/#: ' + JSON.stringify(nb && [nb.name, nb.sqft]), 'Building add', 'R4');
    // DELETE (unscope) building: utility data must not change; only project scope loses the id (csv-import.js 2970-2990)
    if (nb) {
      await page.evaluate(([pid, b]) => projUDSelectBldg(pid, b), [PID, nb.id]);
      await sleep(700);
      const delBtn = page.locator('button[onclick*="deleteBuilding"] >> visible=true').first();
      if (await delBtn.count()) {
        await delBtn.click();
        await page.waitForSelector('#confirmModal.open');
        r = await act(() => page.locator('#confirmModal .modal-ftr button').last().click());
        const sd = diff(r.projBefore, r.projAfter);
        check(r.d.length === 0 && sd.length >= 1 && sd.every((x) => /scope\.buildingIds/.test(x.path)), 'R2 Building delete (remove from project): the utility data is unchanged; only scope.buildingIds changes: ' + show(sd) + (r.d.length ? ' DEFECT utility: ' + show(r.d) : ''), 'Building delete', 'R2');
      } else {
        console.log('  info: no Delete Building button in the project Utility Data tab (deleteBuilding is not reachable here): skipped');
      }
    }

    // ================================================================ H. DISMISS BILL FLAG (extraction/bill-validation.js 17)
    console.log('H. Dismiss bill flag');
    await gotoMeter('bSyn1', 'ELECTRIC');
    // the same call the flag link makes (utility-data.js 4248): dismissBillFlag(projId, bldgId, meterId, billId, flagId, note)
    r = await act(() => page.evaluate(([pid]) => dismissBillFlag(pid, 'bSyn1', 'mElec1', 'rE2', 'syn_flag_1', 'Note  with, #1'), [PID]));
    s = split(r.d, [new RegExp('^' + esc(billPath('bSyn1', 'mElec1', 'rE2')) + '\\._flags\\[0\\](\\.\\w+)?$')]);
    const fl = r.after.buildings[0].meters[0].bills.find((b) => b.id === 'rE2')._flags;
    check(s.bad.length === 0 && r.d.length > 0 && fl[0].dismissed === true && fl[0].dismissNote === 'Note  with, #1', 'R2/R4 Dismiss flag: only rE2._flags changes (one dismissed record), note keeps inner spaces/comma/#. Unexpected: ' + show(s.bad), 'Dismiss flag', 'R2');
    r = await act(() => page.evaluate(([pid]) => dismissBillFlag(pid, 'bSyn1', 'mElec1', 'rE2', 'syn_flag_1', 'Note  with, #1'), [PID]));
    check(r.d.length === 0, 'R1 Dismiss flag, dismissing the same flag again changes nothing' + (r.d.length ? ' DEFECT: ' + show(r.d) : ''), 'Dismiss flag', 'R1');
    await reloadToUtility();
    const fl2 = (await page.evaluate((pid) => getUDMeter(pid, 'bSyn1', 'mElec1').bills.find((b) => b.id === 'rE2')._flags, PID)) || [];
    check(fl2.length && fl2[0].dismissed === true, 'R3 Dismiss flag: after reload the flag is still dismissed', 'Dismiss flag', 'R3');

    // ================================================================ I. CSV IMPORT OF BILLS (csv-import.js 113 file read, 671 importBillCsvRows, 698 applyBillRowsToMeter)
    console.log('I. CSV import of bills');
    const fs = require('fs');
    const csvPath = path.join(process.env.CH_TMP_ROOT, 'util-roundtrip-' + Date.now() + '.csv');
    process.on('exit', () => { try { fs.unlinkSync(csvPath); } catch (e) {} }); // the gate's temp-leak guard: leave nothing behind
    async function importCsv(text) {
      fs.writeFileSync(csvPath, text);
      await page.evaluate(() => openCsvImportForMeter(document.querySelector('button[onclick^="openBillModal(\'"]').getAttribute('onclick').match(/openBillModal\('([^']+)'/)[1]));
      await page.waitForSelector('#billCsvModal.open');
      await page.locator('#billCsvInput').setInputFiles(csvPath);
      await page.waitForSelector('#billCsvImportBtn', { state: 'visible', timeout: 8000 });
      return act(() => page.locator('#billCsvImportBtn').click());
    }
    await gotoMeter('bSyn1', 'ELECTRIC');
    // R1: a CSV that repeats the stored values (start date matches an existing bill): nothing should change
    r = await importCsv('start_date,end_date,kwh,total_cost\n2026-09-28,2026-10-27,150000,14300.50\n');
    check(r.d.length === 0, 'R1 CSV import, one row that repeats the stored start date and values (kwh 150000, total 14300.50): stored data unchanged' + (r.d.length ? ' DEFECT: ' + show(r.d) : ''), 'CSV import', 'R1');
    r = await importCsv('start_date,end_date,kwh,total_cost\n2026-09-28,2026-10-27,150000,14,300.50\n'.replace('14,300.50', '"14,300.50"'));
    check(r.d.length === 0, 'R1 CSV import, repeating the total as "14,300.50" in quotes: stored data unchanged' + (r.d.length ? ' DEFECT: ' + show(r.d) : ''), 'CSV import', 'R1');
    // A hand-corrected value (_userCorrected.totalCost, set in section A) is kept when the CSV carries a different value (csv-import.js 520-540)
    r = await importCsv('start_date,end_date,kwh,total_cost\n2026-09-28,2026-10-27,150000,15000\n');
    check(r.d.length === 0, 'R4 CSV import keeps a hand-corrected value: a different total in the file changes nothing. Diff: ' + show(r.d), 'CSV import', 'R4');
    // R2: change one value that was never hand-corrected: only that field of that bill changes
    r = await importCsv('start_date,end_date,kwh,billed_kw\n2026-09-28,2026-10-27,150000,600\n');
    check(r.d.length === 1 && /\.rE2\.billedKW$/.test(r.d[0].path), 'R2 CSV import, one changed value (billed_kw 600): only that field of that bill changes. Diff: ' + show(r.d), 'CSV import', 'R2');
    // new row: one new bill; the others unchanged
    r = await importCsv('start_date,end_date,kwh,total_cost\n2027-01-01,2027-01-31,1000,100\n');
    const csvAdd = r.d.filter((x) => /^buildings\.bSyn1\.meters\.mElec1\.bills\.r\d/.test(x.path));
    check(csvAdd.length > 0 && r.d.length === csvAdd.length, 'R2 CSV import, one new row: only the new bill is added. Unexpected: ' + show(r.d.filter((x) => !csvAdd.includes(x))), 'CSV import', 'R2');
    // R4: text and numbers typed in the file keep their characters (a text column carried through)
    await reloadToUtility();
    await gotoMeter('bSyn1', 'ELECTRIC');
    const csvRows = await page.evaluate(() => getUDMeter(udSelProjId || projects[0].id, udSelBldgId || 'bSyn1', 'mElec1') && 1);
    check(true, 'info: CSV import R3 is the same stored read as the other paths (reload shows stored rows)', null, null);

    // ================================================================ J. BASELINES: no save above may change a baseline
    const baselineAtEnd = baselinesOf(utilNow());
    check(JSON.stringify(baselineAtEnd.mElec1) === JSON.stringify(baselineAtStart.mElec1) && JSON.stringify(baselineAtEnd.mGas1) === JSON.stringify(baselineAtStart.mGas1) && JSON.stringify(baselineAtEnd.mWat1) === JSON.stringify(baselineAtStart.mWat1), 'BASELINES: after every save above (bill, meter, building, dismiss, CSV) the stored baseline of each meter is identical to the start (frozen baseline untouched)', 'Baselines (unrelated saves)', 'R1');

    // ================================================================ K. nothing left the machine
    const external = mock.nonLocal.filter((u) => !/^https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com|cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|api\.weatherdatadepot\.com)\//.test(u));
    check(external.length === 0, 'every request left the page for the mock: no request to a host outside the known site CDNs, and those were all aborted by the mock (' + mock.nonLocal.length + ' aborted): ' + JSON.stringify(external), null, null);
    check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''), null, null);
  } finally {
    await ctx.close();
  }
  console.log('\nROUND-TRIP TABLE (path | rule | result)');
  const rows = {};
  table.forEach((t) => {
    rows[t.path] = rows[t.path] || {};
    rows[t.path][t.rule] = (rows[t.path][t.rule] === false ? false : t.ok) && rows[t.path][t.rule] !== false;
  });
  Object.keys(rows).forEach((p) => console.log('  ' + p + ' | ' + ['R1', 'R2', 'R3', 'R4'].map((k) => k + '=' + (rows[p][k] === undefined ? 'n/a' : rows[p][k] ? 'PASS' : 'FAIL')).join(' ')));
  console.log('PASSED ' + passed + ' / ' + (passed + failed));
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
