// tools/test-section-utility-structure.js: SECTION TEST S2 (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S2).
// Utility Data STRUCTURE: the actions that add, edit, import or delete buildings, meters and bills in bulk. Real headless Chromium, the real
// dialogs (click, type, choose a file), SYNTHETIC data (tools/section-seed.js plus additions made here). Checks of map 12.1:
//   3 NO-EDIT SAVE   open the editor, change nothing, Save: the stored data (every key but ch_* and the event log) is unchanged.
//   4 ONE EDIT       change one field: exactly that JSON path changes; en_projects and every other key are equal.
//   5 RELOAD         reload the page (new page, same profile): the stored data and the editor show the edit.
//   7 UNDO SCOPE     a delete or an import touches only the named records; every other record is byte-equal.
//   (1 LOAD: no console error, page error or thrown error in the whole run. 2 NUMBERS: where a number is on screen: the day count, the
//    flag count, the bill count: it equals its owner function evaluated in the page.)
// Actions (owner function, app file): Building modal saveBuilding (csv-import.js), Meter modal saveMeter (csv-import.js: open + Save with no edit
//   leaves billUnit and displayUnit as stored; also the baseline checkbox and the Inclusive / Exclusive buttons inside the modal; move to another
//   building), setMeterIncl (the "Day calc" buttons; the map names it "include in baseline", but the baseline checkbox is saveMeter's
//   setBaselineExcluded call: both are tested), deleteMeter, deleteAllBills, importBuildingList, importBillsMulti, importBillCsvRows (including a
//   partial re-import and the ERASE marker), confirmMeterAutoCreate (meter-autocreate.js), viewProjectFromUtility and udGoToFlagged (utility-data.js).
// Not duplicated: tools/test-utility-save-roundtrip.js already covers Edit Billing Period, Add Period, delete bill, value correction, a meter edit of
// provider, the baseline checkbox, meter add / delete, building edit / add / unscope, flag dismiss and a one-meter CSV import on its own seed.
//   This file covers what that one lacks: units, the Day calc buttons, move meter, auto-create, deleteAllBills, the two list imports, partial re-import.
// Where no UI exists the file says so; every action here is driven by its real button or input.
// Real-data mode (read-only, counts only, no names): node tools/test-section-utility-structure.js <backup.json>   or env CH_GATE_DATA.
//   Restored into a throwaway headless profile through the real restore engine. Checks 1, 2 and 3 only (nothing is changed).
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-utility-structure.js [backup.json]
// APP_ROOT=<tree> runs the test against another copy of the app.
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./section-test-lib.js');
const seed = require('./section-seed.js');
const { tmpPath, rmTmp } = require('./tmp-root.js');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
const SYNTH_ONLY = process.env.CH_S2_NO_REAL === '1';
const T0 = Date.now();
let passed = 0;
let failed = 0;
const check = (cond, msg) => {
  if (cond) passed++;
  else failed++;
  console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
  return !!cond;
};

const PID = seed.IDS.A;
const UK = 'en_utility_' + seed.CUST.A;
const HALL = seed.BLDG.A1;
const ANNEX = seed.BLDG.A2;
const M = seed.METER;
const bare = (k) => String(k).replace(/^[0-9a-f-]{36}::/, '');
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- the synthetic data of this test (additions only; section-seed.js is not changed)
function prepBackup() {
  const b = seed.buildBackup();
  const util = b[UK];
  const meter = (id) => util.buildings.flatMap((x) => x.meters).find((m) => m.id === id);
  // Units as stored by earlier saves: bill unit and display unit differ; a unit the list does not offer; no unit keys at all.
  meter(M.gas).billUnit = 'CCF';
  meter(M.gas).displayUnit = 'Therms';
  meter(M.water).billUnit = 'Gallons';
  meter(M.water).displayUnit = 'kGal';
  meter(M.gasB).billUnit = 'Therms';
  meter(M.gasB).displayUnit = 'Dth-odd';
  delete meter(M.propane).billUnit;
  delete meter(M.propane).displayUnit;
  meter(M.gasB).meter = 'KM-9'; // the roster below names this meter number with another account: the "possible duplicate" case
  // Saved bills (en_pdf_bills): unassigned ones for the roster auto-create, one assigned to a project (must stay as it is).
  const sb = (id, acct, comm, utilName, extra) => Object.assign({ id, CustomerName: 'Synth District A', UtilityCompany: utilName, AccountNumber: acct, Commodity: comm, ServiceAddress: '1 Test St', BillingPeriodStart: '03/01/2026', BillingPeriodEnd: '03/31/2026', TotalCurrentCharges: '123.45', savedAt: '2026-04-01T00:00:00.000Z' }, extra || {});
  b.en_pdf_bills = [
    sb('sbS2e1', '4410100', 'Electric', 'Synth Power Co', { TotalKWh: '1000' }),
    sb('sbS2w1', '4410100', 'Water', 'Synth Water Co'),
    sb('sbS2g1', '5520200', 'Gas', 'Kansas Gas Service', { TotalTherms: '50' }),
    sb('sbS2g2', '5520300', 'Gas', 'Kansas Gas Service', { TotalTherms: '60' }),
    sb('sbS2x1', '9990001', 'Electric', 'Synth Power Co'),
    Object.assign(sb('sbS2a1', 'ASSIGNED-1', 'Electric', 'Synth Power Co'), { projId: PID, bldgId: HALL, meterId: M.elec }),
  ];
  return b;
}
const ROSTER_CSV =
  'Name,SQFT,Address,Baldwin svc,Baldwin acct,KGS svc,KGS acct,KGS meter,Const svc,Const acct\n' +
  'Synth Hall,60000,1 Test St,1 Test St,4410100,1 Test St,5520200,KM-1,,\n' +
  'Synth Annex,20000,2 Test St,,,2 Test St,5520300,KM-9,,\n';

// ---------------------------------------------------------------- diff helpers
let derivedRe = /$^/;
// Changed keys between two dumps: {bareKey: [paths]}; ch_* and the event log are dropped by the library.
function changed(before, after) {
  const o = {};
  lib.diffDumps(before, after, derivedRe).forEach((d) => (o[bare(d.key)] = d.paths));
  return o;
}
const show = (c) => Object.keys(c).map((k) => k.replace(/_\d{6,}.*$/, '_<id>') + ': ' + c[k].slice(0, 4).join('; ') + (c[k].length > 4 ? ' (+' + (c[k].length - 4) + ')' : '')).join(' | ') || '(nothing)';
// Does `c` hold exactly the expected paths? spec = { key: [exact path strings] }. Returns '' when equal, else the reason.
function expectExactly(c, spec) {
  const bad = [];
  new Set(Object.keys(c).concat(Object.keys(spec))).forEach((k) => {
    const got = (c[k] || []).slice().sort();
    const want = (spec[k] || []).slice().sort();
    if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(k.replace(/_\d{6,}.*$/, '_<id>') + ' expected [' + want.join('; ') + '] got [' + got.slice(0, 6).join('; ') + (got.length > 6 ? ' +' + (got.length - 6) : '') + ']');
  });
  return bad.join(' | ');
}
const util = (dump) => dump[UK];
const allMeters = (u) => u.buildings.flatMap((b) => b.meters.map((m) => ({ b, m })));
const findMeter = (u, id) => (allMeters(u).find((x) => x.m.id === id) || {}).m;
function meterPath(u, id) {
  for (let i = 0; i < u.buildings.length; i++) for (let j = 0; j < u.buildings[i].meters.length; j++) if (u.buildings[i].meters[j].id === id) return 'buildings[' + i + '].meters[' + j + ']';
  return '';
}
const bldgIdx = (u, id) => u.buildings.findIndex((b) => b.id === id);
// Bills of a meter compared by start date (stable under a re-sort): {added:[start], removed:[start], changed:{start:[field]}}
function billDelta(mb, ma) {
  const key = (m) => { const o = {}; (m.bills || []).forEach((b) => (o[b.start] = b)); return o; };
  const A = key(mb || { bills: [] }), B = key(ma || { bills: [] });
  const out = { added: [], removed: [], changed: {} };
  Object.keys(B).forEach((s) => { if (!A[s]) out.added.push(s); });
  Object.keys(A).forEach((s) => {
    if (!B[s]) { out.removed.push(s); return; }
    const f = lib.jsonDiff(A[s], B[s]);
    if (f.length) out.changed[s] = f;
  });
  return out;
}
const deltaText = (d) => 'added ' + JSON.stringify(d.added) + ' removed ' + JSON.stringify(d.removed) + ' changed ' + JSON.stringify(d.changed);
// Every meter except `except` (ids) is byte-equal between the two stores, and so is every building field except its meters.
// Two stores of one meter are equal when only the derived caches differ (those are recomputed on every load).
const sameMeter = (a, b) => lib.jsonDiff({ m: a }, { m: b }).filter((p) => !derivedRe.test(p)).length === 0;
function othersEqual(ua, ub, except) {
  const bad = [];
  allMeters(ua).forEach((x) => {
    if (except.includes(x.m.id)) return;
    const y = findMeter(ub, x.m.id);
    if (!y || !sameMeter(x.m, y)) bad.push(x.m.id);
  });
  return bad;
}

// ---------------------------------------------------------------- page driving
let CSV_DIR = '';
const csvFile = (name, text) => { fs.mkdirSync(CSV_DIR, { recursive: true }); const f = path.join(CSV_DIR, name); fs.writeFileSync(f, text); return f; };

async function enter(S) {
  const p = S.page;
  if (await p.locator('#chDemoBtn').isVisible().catch(() => false)) {
    await p.locator('#chDemoBtn').click(); // "Continue as Demo": the real sign-in screen path, no live sign-in
    await sleep(2500);
  }
  await p.evaluate(() => { if (typeof closeQuickStart === 'function' && document.getElementById('qsOverlay')) closeQuickStart(); if (typeof closeReleaseNotes === 'function' && document.getElementById('rnOverlay')) closeReleaseNotes(true); }).catch(() => {});
  await sleep(300);
}
async function gotoUtility(S, bldgName) {
  const p = S.page;
  await p.locator('.s-item[onclick*="\'utility\'"] >> visible=true').first().click();
  await sleep(500);
  await p.locator('.ud-nav-proj-item').filter({ hasText: 'SYNTH Contracted' }).locator('visible=true').first().click();
  await sleep(500);
  if (bldgName) {
    await p.locator('.ud-nav-bldg-item').filter({ hasText: bldgName }).locator('visible=true').first().click();
    await sleep(600);
  }
}
async function pickMeter(S, mid) {
  const el = S.page.locator('#udDetailWrap button.ma-meter-pill[onclick^="udSelectMeter(\'' + mid + '\'"]').first();
  await el.click();
  await sleep(500);
}
async function settleSave(S) {
  await S.page.waitForFunction(() => !DB.hasPendingWrites(), null, { timeout: 15000 }).catch(() => {});
  await sleep(700);
}
// Run one UI action; return what it changed in stored data.
async function act(S, fn) {
  const before = await S.dump();
  await S.takeWrites();
  await fn();
  await settleSave(S);
  const after = await S.dump();
  const w = await S.takeWrites();
  return { before, after, c: changed(before, after), writes: w.data, ub: util(before), ua: util(after) };
}
const modalOpen = (S, id) => S.page.waitForSelector('#' + id + '.open', { timeout: 8000 });
async function clickConfirm(S, yes) {
  await S.page.waitForSelector('#confirmModal.open', { timeout: 8000 });
  const btns = S.page.locator('#confirmModal .modal-ftr button');
  await (yes ? btns.last() : btns.first()).click();
}
// the Edit Meter dialog of the active meter (standalone page)
async function openEditMeter(S) {
  await S.page.locator('#udDetailWrap button[title^="Edit this meter"]').first().click();
  await modalOpen(S, 'meterModal');
  await sleep(250);
}
const saveMeterClick = (S) => S.page.locator('#meterModal button[onclick="saveMeter()"]').click();
async function openEditBldg(S) {
  await S.page.locator('#ud-edit-bldg-btn').click();
  await modalOpen(S, 'bldgModal');
  await sleep(250);
}
const saveBldgClick = (S) => S.page.locator('#bldgModal button[onclick="saveBuilding()"]').click();
const stored = (S, fn, arg) => S.page.evaluate(fn, arg);

// ================================================================ SYNTHETIC RUN
async function syntheticRun(srv, part) {
  console.log('[S2] synthetic data (tools/section-seed.js + saved bills, units and roster made here)');
  const S = await lib.openApp('s2-synth', REPO, srv.base);
  const page = S.page;
  try {
    await S.restore(prepBackup());
    await enter(S);
    derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    await gotoUtility(S, 'Synth Hall');
    check(S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, 'LOAD: no console or page error while the site loads and the Utility Data page opens (' + S.loadErrors.concat(S.errors, S.pageErrors).slice(0, 2).join(' | ') + ')');
    const start = await S.dump();
    const start0 = clone(util(start)); // the store before any action of this test (after the designed first-load baseline freeze)

    let r;
    if (part.includes('a')) {
    // ============================================================ G. viewProjectFromUtility, udGoToFlagged (read-only: they only navigate)
    console.log('G. viewProjectFromUtility, udGoToFlagged');
    const flagOwner = await page.evaluate((pid) => { const s = computeProjectFlagSummary(getUDBldgs(pid), (m) => isBaselineExcluded(pid, m.id)); return { n: s.flaggedBills, first: s.firstFlagged, byB: Object.keys(s.byBuilding).map((k) => [k, s.byBuilding[k].flaggedBills, s.byBuilding[k].firstFlaggedMeterId]) }; }, PID);
    check(flagOwner.n > 0 && !!flagOwner.first, 'G the synthetic project has flagged bills for the badge test (owner computeProjectFlagSummary: ' + flagOwner.n + ' flagged, first on a meter)');
    // NUMBERS: the badge text equals the owner count
    const projBadge = page.locator('.ud-nav-proj-item .ud-flag-badge >> visible=true').first();
    const badgeTxt = (await projBadge.innerText()).replace(/\D/g, '');
    check(String(flagOwner.n) === badgeTxt, 'G NUMBERS: the project flag badge (' + badgeTxt + ') equals computeProjectFlagSummary().flaggedBills (' + flagOwner.n + ')');
    r = await act(S, async () => {
      await projBadge.click(); // standalone udGoToFlagged(evt, pid, bldg, meter)
      await sleep(600);
    });
    const sel1 = await page.evaluate(() => ({ b: udSelBldgId, m: udActiveMid, tab: udActiveTab }));
    check(sel1.b === flagOwner.first.bldgId && sel1.m === flowMeter(flagOwner.first) && Object.keys(r.c).length === 0, 'G udGoToFlagged (project badge, standalone): opens the first flagged meter on its Bills tab (building ' + sel1.b + ', meter ' + sel1.m + ', tab ' + sel1.tab + ') and changes no stored data (' + show(r.c) + ')');
    check(r.writes.length === 0, 'G udGoToFlagged writes nothing to storage (' + r.writes.length + ' writes)');
    // a building badge
    const bBadge = page.locator('.ud-nav-bldg-item .ud-flag-badge >> visible=true').first();
    const bOwner = await page.evaluate(() => { const o = []; document.querySelectorAll('.ud-nav-bldg-item .ud-flag-badge').forEach((e) => o.push(e.innerText.replace(/\D/g, ''))); return o[0] || ''; });
    r = await act(S, async () => { await bBadge.click(); await sleep(500); });
    const ownerB = flagOwner.byB.find((x) => x[1] > 0);
    check(String(ownerB[1]) === bOwner && (await page.evaluate(() => udSelBldgId)) === ownerB[0] && (await page.evaluate(() => udActiveMid)) === ownerB[2] && Object.keys(r.c).length === 0, 'G udGoToFlagged (building badge): count ' + bOwner + ' equals the owner (' + ownerB[1] + '), opens meter ' + ownerB[2] + ', no stored change');
    // viewProjectFromUtility: the button opens the project page
    r = await act(S, async () => {
      await page.locator('#ud-view-proj-btn').click();
      await sleep(900);
    });
    const vp = await page.evaluate(() => ({ active: window._activeProjId, vis: !!(document.getElementById('projDetailView') && document.getElementById('projDetailView').style.display !== 'none') }));
    check(String(vp.active) === String(PID) && vp.vis && Object.keys(r.c).length === 0 && r.writes.length === 0, 'G viewProjectFromUtility: the project page of the selected project opens (active ' + vp.active + ') and nothing is written (' + r.writes.length + ' writes; ' + show(r.c) + ')');
    // embedded udGoToFlagged(.., embed=true): the Utility tab of the project page
    await page.locator('.pdt[data-tab="utility"] >> visible=true').first().click();
    await sleep(900);
    const embBadge = page.locator('#proj-ud-bldg-nav-' + PID + ' .ud-flag-badge[onclick*="udGoToFlagged"] >> visible=true').first();
    if (await embBadge.count()) {
      r = await act(S, async () => { await embBadge.click(); await sleep(900); });
      const emb = await page.evaluate((pid) => ({ tabOn: document.getElementById('ptab-utility').classList.contains('active'), pills: document.querySelectorAll('#proj-ud-body-' + pid + ' .ma-meter-pill.active').length }), PID);
      check(emb.tabOn && Object.keys(r.c).length === 0 && r.writes.length === 0, 'G udGoToFlagged (embedded in the project page): the Utility tab stays on, a meter is open (' + emb.pills + ' active pill), no stored change (' + show(r.c) + ')');
    } else check(false, 'G udGoToFlagged (embedded): no flag badge with udGoToFlagged found in the project Utility tab');

    // ============================================================ K. confirmMeterAutoCreate (Saved Bills tab, roster file, review, confirm)
    console.log('K. Meter auto-create from a roster');
    await page.locator('#saved-bills-btn-' + PID).click(); // the project's Utility tab: "Bills" opens the Saved Bills panel
    await sleep(900);
    const resolveBtn = page.locator('button:has-text("Resolve Missing Meters from Roster") >> visible=true').first();
    const showResolve = async () => {
      if (!(await resolveBtn.isVisible().catch(() => false))) { await page.locator('#saved-bills-btn-' + PID).click(); await sleep(900); }
    };
    check((await resolveBtn.count()) === 1, 'K the Saved Bills tab shows "Resolve Missing Meters from Roster" while unassigned bills exist');
    const rosterPath = csvFile('s2-roster.csv', ROSTER_CSV);
    // K1 cancel: open, read the roster, close: nothing changes
    r = await act(S, async () => {
      await showResolve();
      await resolveBtn.click();
      await modalOpen(S, 'macModal');
      await page.locator('#macInput').setInputFiles(rosterPath);
      await page.waitForSelector('#macCreateBtn', { state: 'visible', timeout: 8000 });
      await page.locator('#macModal .modal-x').first().click();
      await sleep(300);
    });
    check(Object.keys(r.c).length === 0, 'K confirmMeterAutoCreate not called (modal closed after review): stored data unchanged (' + show(r.c) + ')');
    // K2 confirm
    await showResolve();
    await resolveBtn.click();
    await modalOpen(S, 'macModal');
    await page.locator('#macInput').setInputFiles(rosterPath);
    await page.waitForSelector('#macCreateBtn', { state: 'visible', timeout: 8000 });
    const planTxt = await page.locator('#macPreviewWrap').innerText();
    check(/Will create \(3 meters\)/.test(planTxt) && /Possible duplicate[^\n]*\(1\)/.test(planTxt) && /Could not resolve \(1\)/.test(planTxt), 'K the review lists 3 meters to create, 1 possible duplicate, 1 unresolved bill: ' + JSON.stringify(planTxt.split('\n').filter((l) => /Will create|Possible|Could not/.test(l))));
    r = await act(S, async () => {
      await page.locator('#macCreateBtn').click();
      // the bill assignment (autoAssignAllSavedBills) is asynchronous: wait until the modal is closed and the saved bills are assigned
      await page.waitForFunction(() => !document.querySelector('#macModal.open') && DB.get('en_pdf_bills', []).filter((b) => b.meterId).length >= 5, null, { timeout: 15000 }).catch(() => {});
      await sleep(800);
    });
    const hallB = r.ub.buildings.find((b) => b.id === HALL), hallA = r.ua.buildings.find((b) => b.id === HALL);
    const newMeters = hallA.meters.filter((m) => !hallB.meters.some((x) => x.id === m.id));
    const gasBb = findMeter(r.ub, M.gasB), gasBa = findMeter(r.ua, M.gasB);
    check(newMeters.length === 3 && newMeters.every((m) => m.bills.length === 1) && ['Electric', 'Water', 'Gas'].every((c) => newMeters.some((m) => m.commodity === c)), 'K7 confirm: 3 meters are created on the building named by the roster (Electric, Water, Gas), each with its one matching bill (' + newMeters.map((m) => m.commodity + ':' + m.bills.length).join(', ') + ')');
    check(newMeters.every((m) => m.billUnit === '' && m.displayUnit === '' && m.inclusive === true), 'K new meters hold billUnit "" and displayUnit "" (designed: the unit follows the commodity) and inclusive true');
    const aliasDelta = lib.jsonDiff({ m: gasBb }, { m: gasBa }).filter((p) => !derivedRe.test(p)).map((p) => p.replace(/^m\./, '')).filter((p) => !/^bills/.test(p));
    check(JSON.stringify(aliasDelta) === JSON.stringify(['accountAliases']) && gasBa.accountAliases.join() === '5520300' && billDelta(gasBb, gasBa).added.length === 1, 'K7 the possible duplicate is merged: the existing meter only gets accountAliases ["5520300"] and its one bill (other changed paths: ' + aliasDelta.join(',') + ')');
    // undo scope: the other meters and other buildings are byte-equal
    const kBad = othersEqual(r.ua, r.ub, [M.gasB].concat(newMeters.map((m) => m.id)));
    check(kBad.length === 0, 'K7 every other meter is byte-equal after the auto-create (changed: ' + kBad.join(',') + ')');
    const projDiff = lib.jsonDiff(r.before.en_projects, r.after.en_projects);
    const exclAdded = (r.after.en_projects[0].scope.meterExcludeIds || []).filter((i) => !(r.before.en_projects[0].scope.meterExcludeIds || []).includes(i));
    check(projDiff.every((p) => /^\[0\]\.scope\.meterExcludeIds\[\d+\]$/.test(p)) && exclAdded.length === 3 && newMeters.every((m) => exclAdded.includes(m.id)), 'K7 en_projects changes only scope.meterExcludeIds: the 3 new meters are left out of the baseline (designed, 2026-09-10 rule): ' + projDiff.join(','));
    const pbB = r.before.en_pdf_bills, pbA = r.after.en_pdf_bills;
    const pbChanged = pbA.filter((b, i) => JSON.stringify(b) !== JSON.stringify(pbB[i])).map((b) => b.id).sort();
    check(JSON.stringify(pbChanged) === JSON.stringify(['sbS2e1', 'sbS2g1', 'sbS2g2', 'sbS2w1']) && pbA.length === pbB.length, 'K7 en_pdf_bills: only the 4 matched saved bills are marked assigned; the unresolved bill and the bill already assigned are byte-equal (changed: ' + pbChanged.join(',') + ')');
    const kOther = Object.keys(r.c).filter((k) => !['en_projects', UK, 'en_pdf_bills'].includes(k));
    check(kOther.length === 0, 'K7 no other stored key changed (' + kOther.join(', ') + ')');
    // RELOAD
    await S.reload();
    await enter(S);
    const wReload = await S.takeWrites();
    const afterReload = await S.dump();
    const rl = changed(r.after, afterReload);
    check(Object.keys(rl).filter((k) => k !== UK).length === 0 && newMeters.every((m) => findMeter(util(afterReload), m.id)), 'K5 after a reload the 3 created meters are still stored and no other key changed (' + show(rl) + ')');
    const rlU = rl[UK] || [];
    console.log('  info: K reload: stored paths changed by the load itself: ' + (rlU.length ? rlU.slice(0, 3).join('; ') : 'none') + '; data writes at load: ' + wReload.data.map((w) => bare(w.k)).join(',') );
    // Designed write at load (app/utility-data.js:457 _inheritBaselinesForProject): a meter that has bills and no baseline months takes the months of its siblings once.
    const inheritedOnly = rlU.every((p) => /^buildings\[\d+\]\.meters\[\d+\]\.baseline$/.test(p) || /\.baseline\.contractFrozen/.test(p));
    check(inheritedOnly, 'K5 the load after the auto-create changes nothing but the designed baseline-months inheritance of the new meters (' + rlU.length + ' paths: ' + rlU.slice(0, 3).join('; ') + ')');
    console.log('  info: K5 the 3 new meters are left out of the baseline (scope.meterExcludeIds) yet the load stores baseline.months on them (utility-data.js:457, designed inherit; a page-open write of client data, for the Manager to judge against "Opening a page never changes stored data")');
    await S.takeWrites();

    // ============================================================ B. saveBuilding
    console.log('B. Building modal (saveBuilding)');
    await gotoUtility(S, 'Synth Hall');
    // B3 no-edit Save: both buildings
    for (const [bname, bid] of [['Synth Hall', HALL], ['Synth Annex', ANNEX]]) {
      if (bid === ANNEX) { await page.locator('.ud-nav-bldg-item').filter({ hasText: bname }).locator('visible=true').first().click(); await sleep(500); }
      await openEditBldg(S);
      r = await act(S, () => saveBldgClick(S));
      check(Object.keys(r.c).length === 0, 'B3 Edit Building ' + bname + ', Save with no edit: stored data unchanged (' + show(r.c) + ')');
    }
    await page.locator('.ud-nav-bldg-item').filter({ hasText: 'Synth Hall' }).locator('visible=true').first().click();
    await sleep(500);
    const hi = () => 'buildings[' + bldgIdx(start0, HALL) + ']';
    // B4 one edit each: number, absent key (added), text, alias list
    const oneEdit = async (label, fill, spec, extraKeyRe) => {
      await openEditBldg(S);
      await fill();
      const rr = await act(S, () => saveBldgClick(S));
      if (extraKeyRe) Object.keys(rr.c).forEach((k) => { if (extraKeyRe.test(k)) delete rr.c[k]; });
      const why = expectExactly(rr.c, spec);
      check(!why, 'B4 Edit Building, one edit (' + label + '): exactly that field changes' + (why ? ' DEFECT: ' + why : ''));
      return rr;
    };
    await oneEdit('sqft 60000 -> 61000', () => page.locator('#bm-sqft').fill('61000'), { [UK]: [hi() + '.sqft'] });
    await oneEdit('city added, key was absent', () => page.locator('#bm-city').fill('Test  City, #1'), { [UK]: [hi() + '.city'] });
    await oneEdit('address alias added', async () => { await page.locator('#bm-alias-input').fill('1 Test Street'); await page.locator('#bldgModal button[onclick="bmAddAlias()"]').click(); }, { [UK]: [hi() + '.addrAliases'] });
    await oneEdit('ZIP 66000 -> 66001 (weather is fetched for a new ZIP)', () => page.locator('#bm-zip').fill('66001'), { [UK]: [hi() + '.zip'] }, /^en_wdd_/);
    const cityNow = await stored(S, (id) => getUDBldg(udSelProjId, id).city, HALL);
    check(cityNow === 'Test  City, #1', 'B4 text keeps inner spaces, comma and # (' + JSON.stringify(cityNow) + ')');
    // B5 reload
    await S.reload();
    await enter(S);
    await gotoUtility(S, 'Synth Hall');
    await openEditBldg(S);
    const shownB = await page.evaluate(() => ({ sqft: document.getElementById('bm-sqft').value, city: document.getElementById('bm-city').value, zip: document.getElementById('bm-zip').value, alias: document.getElementById('bm-alias-tags').innerText }));
    check(shownB.sqft === '61000' && shownB.city === 'Test  City, #1' && shownB.zip === '66001' && /1 Test Street/.test(shownB.alias), 'B5 after a reload Edit Building shows the edits (' + JSON.stringify(shownB) + ')');
    r = await act(S, () => saveBldgClick(S));
    check(Object.keys(r.c).length === 0, 'B5 Save with no edit after the reload: stored data unchanged (' + show(r.c) + ')');
    // B7 add building: a new building on the customer and its id in the project scope
    await page.locator('button:has-text("+ Add Building") >> visible=true').first().click();
    await modalOpen(S, 'bldgModal');
    await page.locator('#bm-name').fill('Synth Gym');
    await page.locator('#bm-sqft').fill('1500');
    r = await act(S, () => saveBldgClick(S));
    const ni = r.ua.buildings.findIndex((b) => b.name === 'Synth Gym');
    const newId = ni >= 0 ? r.ua.buildings[ni].id : '';
    check(ni === r.ub.buildings.length && Object.keys(r.c[UK] || []).length === 1 && r.c[UK][0] === 'buildings[' + ni + ']' && JSON.stringify(Object.keys(r.c).filter((k) => k !== UK)) === '["en_projects"]' && r.c.en_projects.length === 1 && r.c.en_projects[0] === '[0].scope.buildingIds[' + r.before.en_projects[0].scope.buildingIds.length + ']', 'B7 Add Building: one new building appears; the only project change is the new id at the end of scope.buildingIds (' + show(r.c) + ')');

    // ============================================================ C. saveMeter
    console.log('C. Meter modal (saveMeter)');
    await page.locator('.ud-nav-bldg-item').filter({ hasText: 'Synth Hall' }).locator('visible=true').first().click();
    await sleep(500);
    // C3 no-edit Save on every meter of both buildings (units as stored: differing, unlisted, absent, empty)
    let c3 = 0;
    for (const bname of ['Synth Hall', 'Synth Annex']) {
      await page.locator('.ud-nav-bldg-item').filter({ hasText: bname }).locator('visible=true').first().click();
      await sleep(500);
      const ids = await page.evaluate(() => getUDBldg(udSelProjId, udSelBldgId).meters.map((m) => m.id));
      for (const mid of ids) {
        await pickMeter(S, mid);
        const before = clone(findMeter(util(await S.dump()), mid));
        await openEditMeter(S);
        const shown = await page.evaluate(() => ({ b: document.getElementById('mm-billUnit').value, d: document.getElementById('mm-displayUnit').value }));
        r = await act(S, () => saveMeterClick(S));
        const after = findMeter(r.ua, mid);
        c3++;
        const unitsSame = after.billUnit === before.billUnit && after.displayUnit === before.displayUnit && ('billUnit' in after) === ('billUnit' in before) && ('displayUnit' in after) === ('displayUnit' in before);
        check(Object.keys(r.c).length === 0 && unitsSame, 'C3 Edit Meter ' + mid + ' (' + before.commodity + '), Save with no edit: stored meter unchanged; billUnit ' + JSON.stringify(before.billUnit) + ' -> ' + JSON.stringify(after.billUnit) + ', displayUnit ' + JSON.stringify(before.displayUnit) + ' -> ' + JSON.stringify(after.displayUnit) + ' (dialog showed ' + shown.b + ' / ' + shown.d + ')' + (Object.keys(r.c).length ? ' DEFECT: ' + show(r.c) : ''));
      }
    }
    check(c3 === 9, 'C3 every meter of both buildings was opened and saved with no edit (' + c3 + ' meters: 6 seed + 3 auto-created)');
    // C4 one edit each
    await page.locator('.ud-nav-bldg-item').filter({ hasText: 'Synth Hall' }).locator('visible=true').first().click();
    await sleep(500);
    const meterOneEdit = async (mid, label, fill, specFn, extraKeyRe) => {
      await pickMeter(S, mid);
      await openEditMeter(S);
      await fill();
      const rr = await act(S, () => saveMeterClick(S));
      if (extraKeyRe) Object.keys(rr.c).forEach((k) => { if (extraKeyRe.test(k)) delete rr.c[k]; });
      const why = expectExactly(rr.c, specFn(rr));
      check(!why, 'C4 Edit Meter ' + mid + ', one edit (' + label + '): exactly that field changes' + (why ? ' DEFECT: ' + why : ''));
      return rr;
    };
    await meterOneEdit(M.elec, 'provider', () => page.locator('#mm-provider').fill('Zed  Utility, Inc #5'), (rr) => ({ [UK]: [meterPath(rr.ua, M.elec) + '.provider'] }));
    await meterOneEdit(M.gas, 'account', () => page.locator('#mm-account').fill('ACCT 1  2'), (rr) => ({ [UK]: [meterPath(rr.ua, M.gas) + '.account'] }));
    await meterOneEdit(M.propane, 'meter number, key was absent', () => page.locator('#mm-meter').fill('PM-77'), (rr) => ({ [UK]: [meterPath(rr.ua, M.propane) + '.meter'] }));
    await meterOneEdit(M.elec, 'bill unit kWh -> MWh', () => page.locator('#mm-billUnit').selectOption('MWh'), (rr) => ({ [UK]: [meterPath(rr.ua, M.elec) + '.billUnit'] }));
    await meterOneEdit(M.elec, 'bill unit back to kWh', () => page.locator('#mm-billUnit').selectOption('kWh'), (rr) => ({ [UK]: [meterPath(rr.ua, M.elec) + '.billUnit'] }));
    await meterOneEdit(M.gas, 'display unit Therms -> MMBtu', () => page.locator('#mm-displayUnit').selectOption('MMBtu'), (rr) => ({ [UK]: [meterPath(rr.ua, M.gas) + '.displayUnit'] }));
    await meterOneEdit(M.gas, 'display unit back to Therms', () => page.locator('#mm-displayUnit').selectOption('Therms'), (rr) => ({ [UK]: [meterPath(rr.ua, M.gas) + '.displayUnit'] }));
    await meterOneEdit(M.water, 'Exclusive button inside the dialog (inclusive true -> false)', () => page.locator('#mm-excl-btn').click(), (rr) => ({ [UK]: [meterPath(rr.ua, M.water) + '.inclusive'] }));
    await meterOneEdit(M.water, 'Inclusive button inside the dialog (back to true)', () => page.locator('#mm-incl-btn').click(), (rr) => ({ [UK]: [meterPath(rr.ua, M.water) + '.inclusive'] }));
    const midNow = await S.dump();
    check(findMeter(util(midNow), M.elec).provider === 'Zed  Utility, Inc #5' && findMeter(util(midNow), M.gas).account === 'ACCT 1  2', 'C4 text keeps inner spaces, comma and # (provider, account)');
    // C4 include in baseline: the checkbox writes only project scope.meterExcludeIds (setBaselineExcluded)
    await pickMeter(S, M.elec);
    await openEditMeter(S);
    await page.locator('#mm-blInclude').uncheck();
    r = await act(S, () => saveMeterClick(S));
    const exB = r.before.en_projects[0].scope.meterExcludeIds || [], exA = r.after.en_projects[0].scope.meterExcludeIds || [];
    check(Object.keys(r.c).length === 1 && JSON.stringify(r.c.en_projects) === JSON.stringify(['[0].scope.meterExcludeIds[' + exB.length + ']']) && exA[exB.length] === M.elec, 'C4 baseline checkbox unchecked: the meter data is unchanged; the only change is scope.meterExcludeIds gets the meter (' + show(r.c) + ')');
    check(JSON.stringify(findMeter(r.ua, M.elec).baseline) === JSON.stringify(findMeter(r.ub, M.elec).baseline), 'C4 the frozen baseline record of the left-out meter is untouched (byte-equal)');
    await openEditMeter(S);
    await page.locator('#mm-blInclude').check();
    r = await act(S, () => saveMeterClick(S));
    check(Object.keys(r.c).length === 1 && JSON.stringify(r.c.en_projects) === JSON.stringify(['[0].scope.meterExcludeIds[' + (exA.length - 1) + ']']) && (r.after.en_projects[0].scope.meterExcludeIds || []).length === exB.length, 'C4 baseline checkbox checked again: the id leaves scope.meterExcludeIds and nothing else changes (' + show(r.c) + ')');
    // C7 move to another building: that meter leaves Synth Hall and arrives at Synth Annex, unchanged
    await pickMeter(S, M.propane);
    await openEditMeter(S);
    await page.locator('#mm-move-bldg').selectOption(ANNEX);
    r = await act(S, () => saveMeterClick(S));
    const movedB = findMeter(r.ub, M.propane), movedA = findMeter(r.ua, M.propane);
    const annexA = r.ua.buildings.find((b) => b.id === ANNEX), hallA2 = r.ua.buildings.find((b) => b.id === HALL);
    check(sameMeter(movedB, movedA) && annexA.meters.some((m) => m.id === M.propane) && !hallA2.meters.some((m) => m.id === M.propane), 'C7 Move to another building: the meter (with its ' + movedA.bills.length + ' bills) arrives at the other building byte-equal and leaves the first');
    check(othersEqual(r.ua, r.ub, [M.propane]).length === 0 && Object.keys(r.c).filter((k) => k !== UK).length === 0, 'C7 Move to another building: every other meter is byte-equal and no other key changed (' + Object.keys(r.c).join(', ') + ')');
    // C9 add meter (on Synth Hall: after a move the page may show the other building)
    await page.locator('.ud-nav-bldg-item').filter({ hasText: 'Synth Hall' }).locator('visible=true').first().click();
    await sleep(500);
    await page.locator('#udDetailWrap button.ma-add-meter-pill').click();
    await modalOpen(S, 'meterModal');
    await page.locator('#mm-provider').fill('New  Co, #9');
    await page.locator('#mm-account').fill('SYN-NEW-1');
    r = await act(S, () => saveMeterClick(S));
    const addedM = (r.ua.buildings.find((b) => b.id === HALL).meters || []).find((m) => m.account === 'SYN-NEW-1');
    const addPath = addedM ? meterPath(r.ua, addedM.id) : '';
    check(!!addedM && addedM.provider === 'New  Co, #9' && expectExactly(r.c, { [UK]: [addPath] }) === '', 'C9 Add Meter: exactly one new meter appears and nothing else changes (' + show(r.c) + '); provider keeps inner spaces, comma and #');
    // C5 reload shows
    await S.reload();
    await enter(S);
    await gotoUtility(S, 'Synth Hall');
    const afterC = await S.dump();
    check(findMeter(util(afterC), M.elec).provider === 'Zed  Utility, Inc #5' && !!findMeter(util(afterC), addedM.id) && util(afterC).buildings.find((b) => b.id === ANNEX).meters.some((m) => m.id === M.propane), 'C5 after a reload the stored meters show the edits, the added meter and the moved meter');
    await pickMeter(S, M.elec);
    await openEditMeter(S);
    const shownM = await page.evaluate(() => ({ p: document.getElementById('mm-provider').value, bu: document.getElementById('mm-billUnit').value }));
    check(shownM.p === 'Zed  Utility, Inc #5' && shownM.bu === 'kWh', 'C5 after a reload Edit Meter shows the provider and the stored bill unit (' + JSON.stringify(shownM) + ')');
    r = await act(S, () => saveMeterClick(S));
    check(Object.keys(r.c).length === 0, 'C5 Save with no edit after the reload: stored data unchanged (' + show(r.c) + ')');

    // ============================================================ D. setMeterIncl (Day calc buttons)
    console.log('D. Day calc buttons (setMeterIncl)');
    await pickMeter(S, M.elec);
    const dayCheck = async (incl) => page.evaluate((flag) => {
      const m = getUDMeter(udSelProjId, udSelBldgId, udActiveMid);
      const rows = [...document.querySelectorAll('#udDetailWrap button[onclick^="openBillModal(\'"][onclick*=",\'"]')];
      const th = [...document.querySelectorAll('#udDetailWrap #billsBodyTbl thead th, #udDetailWrap table thead th')].map((x) => x.innerText.trim());
      const col = th.findIndex((t) => /^days$/i.test(t));
      let n = 0, bad = 0;
      rows.forEach((btn) => {
        const rid = btn.getAttribute('onclick').match(/,'([^']+)'/)[1];
        const b = m.bills.find((x) => x.id === rid);
        const tr = btn.closest('tr');
        if (!b || !tr || col < 0) return;
        const shown = (tr.children[col] && tr.children[col].innerText.trim()) || '';
        if (shown !== String(calcDays(b.start, b.end, flag))) bad++;
        n++;
      });
      return { n, bad, col };
    }, incl);
    let dc = await dayCheck(true);
    check(dc.col >= 0 && dc.n > 0 && dc.bad === 0, 'D2 NUMBERS: the Days column equals calcDays(start, end, inclusive=true) on all ' + dc.n + ' rows');
    r = await act(S, () => page.locator('#udDetailWrap button.ud-incl-btn', { hasText: 'Inclusive' }).click());
    check(Object.keys(r.c).length === 0, 'D3 setMeterIncl: pressing the button that is already selected (Inclusive) changes nothing (' + show(r.c) + ')');
    r = await act(S, () => page.locator('#udDetailWrap button.ud-incl-btn', { hasText: 'Exclusive' }).click());
    check(expectExactly(r.c, { [UK]: [meterPath(r.ua, M.elec) + '.inclusive'] }) === '' && findMeter(r.ua, M.elec).inclusive === false, 'D4 setMeterIncl: Exclusive changes exactly meter.inclusive (' + show(r.c) + ')');
    dc = await dayCheck(false);
    check(dc.n > 0 && dc.bad === 0, 'D2 NUMBERS: after Exclusive the Days column equals calcDays(start, end, false) on all ' + dc.n + ' rows');
    await S.reload();
    await enter(S);
    await gotoUtility(S, 'Synth Hall');
    await pickMeter(S, M.elec);
    const selTxt = await page.locator('#udDetailWrap button.ud-incl-btn.sel').first().innerText();
    check(selTxt.trim() === 'Exclusive', 'D5 after a reload the Exclusive button is the selected one (' + selTxt.trim() + ')');
    r = await act(S, () => page.locator('#udDetailWrap button.ud-incl-btn', { hasText: 'Inclusive' }).click());
    check(expectExactly(r.c, { [UK]: [meterPath(r.ua, M.elec) + '.inclusive'] }) === '' && findMeter(r.ua, M.elec).inclusive === true, 'D4 setMeterIncl: Inclusive restores meter.inclusive (' + show(r.c) + ')');

    }
    if (part.includes('b')) {
    // ============================================================ H. importBuildingList
    console.log('H. Import building list (importBuildingList)');
    const aElecAcct = findMeter(util(await S.dump()), M.elecB).account;
    const listCsv =
      'Building Name,Building SQFT,Address,Commodity,Provider,Account #,Meter #,Bill file\n' +
      'Synth Pool,"2,400",9 Test St Test City TS 66000,Electric,Synth Power Co,POOL-100,PM-1,pool-electric.csv\n' +
      'Synth Annex,,,Gas,Synth Gas Co,ANX-GAS-9,AG-9,\n' +
      'Synth Annex,,,Electric,Synth Power Co,' + aElecAcct + ',,annex-electric.csv\n' +
      'Synth Hall,,,Fusion,Nobody,X-1,,\n' +
      'Synth Hall,,,,,,,\n';
    const listPath = csvFile('s2-building-list.csv', listCsv);
    const openList = async () => {
      await page.locator('.ud-add-import-row button:has-text("Import List") >> visible=true').first().click();
      await modalOpen(S, 'bldgImportModal');
      await page.locator('#bldgImportInput').setInputFiles(listPath);
      await page.waitForSelector('#bldgImportBtn', { state: 'visible', timeout: 8000 });
      await sleep(300);
    };
    // H1 cancel
    r = await act(S, async () => { await openList(); await page.locator('#bldgImportModal .modal-x').first().click(); });
    check(Object.keys(r.c).length === 0, 'H importBuildingList not called (modal closed after the preview): stored data unchanged (' + show(r.c) + ')');
    await openList();
    const prev = await page.locator('#bldgImportPreviewTable').innerText();
    check(/Not imported: Commodity "Fusion"/.test(prev) && (prev.match(/new meter/g) || []).length === 2, 'H the preview marks the bad commodity as not imported and 2 rows as new meters (' + (prev.match(/new meter/g) || []).length + ')');
    r = await act(S, () => page.locator('#bldgImportBtn').click());
    const ub = r.ub, ua = r.ua;
    const poolI = ua.buildings.findIndex((b) => b.name === 'Synth Pool');
    const annexI = bldgIdx(ua, ANNEX);
    const annexNew = ua.buildings[annexI].meters.filter((m) => !ub.buildings[annexI].meters.some((x) => x.id === m.id));
    const annexPaths = (r.c[UK] || []).filter((p) => p.indexOf('buildings[' + annexI + ']') === 0);
    const billFilePath = meterPath(ua, M.elecB) + '.billFile';
    const wantAnnex = [meterPath(ua, annexNew[0] ? annexNew[0].id : 'none'), billFilePath, 'buildings[' + annexI + '].addrAliases'].sort(); // addrAliases: the importer creates the empty list on a building that had none (csv-import.js:5430)
    check(poolI === ub.buildings.length && annexNew.length === 1 && annexNew[0].account === 'ANX-GAS-9', 'H7 importBuildingList: the new building (Synth Pool) and the new meter on the existing building arrive (' + (poolI >= 0 ? 'pool at ' + poolI : 'no pool') + ', ' + annexNew.length + ' new Annex meter)');
    check(JSON.stringify(annexPaths.slice().sort()) === JSON.stringify(wantAnnex), 'H7 the existing building changes only by its new meter, the Bill file of the listed meter and an empty addrAliases list (' + JSON.stringify(ua.buildings[annexI].addrAliases) + ') DEFECT? other paths: ' + annexPaths.filter((p) => !wantAnnex.includes(p)).join('; '));
    const hallI = bldgIdx(ua, HALL);
    const hallDiff = lib.jsonDiff(ub.buildings[hallI], ua.buildings[hallI]).filter((p) => !derivedRe.test(p) && !(p === 'addrAliases' && JSON.stringify(ua.buildings[hallI].addrAliases) === '[]')); // the importer creates an empty addrAliases list on a building that had none (csv-import.js:5430)
    check(hallDiff.length === 0, 'H7 the building whose rows only repeat stored data (Synth Hall: a bad row and a row with no meter) is unchanged DEFECT? ' + hallDiff.join('; '));
    const wantProj = ['[0].scope.buildingIds[' + (r.before.en_projects[0].scope.buildingIds.length) + ']'];
    check(JSON.stringify(r.c.en_projects || []) === JSON.stringify(wantProj), 'H7 en_projects changes only by the new building id in scope.buildingIds (' + JSON.stringify(r.c.en_projects) + ')');
    const hOther = Object.keys(r.c).filter((k) => ![UK, 'en_projects'].includes(k) && !/^en_wdd_/.test(k));
    check(hOther.length === 0, 'H7 no other stored key changed (' + hOther.join(', ') + ')');
    // H partial re-import: the same file again. Every meter is there now, the bill files are equal: nothing is new.
    await page.locator('.ud-add-import-row button:has-text("Import List") >> visible=true').first().click();
    await modalOpen(S, 'bldgImportModal');
    await page.locator('#bldgImportInput').setInputFiles(listPath);
    await page.waitForSelector('#bldgImportBtn', { state: 'visible', timeout: 8000 });
    await sleep(300);
    const nothingNew = await page.locator('#bldgImportBtn').evaluate((el) => ({ disabled: el.disabled, text: el.textContent }));
    check(nothingNew.disabled && /Nothing new/.test(nothingNew.text), 'H3 re-importing the same list: the button reads "Nothing new to import" and is disabled (' + JSON.stringify(nothingNew) + ')');
    r = await act(S, async () => { await page.locator('#bldgImportModal .modal-x').first().click(); await sleep(300); });
    check(Object.keys(r.c).length === 0, 'H3 re-importing the same list (nothing new): stored data unchanged' + (Object.keys(r.c).length ? ' DEFECT: ' + show(r.c) : ''));
    // H5 reload
    await S.reload();
    await enter(S);
    await gotoUtility(S, null);
    const names = await page.locator('.ud-nav-bldg-item .ud-nav-bldg-name').allInnerTexts();
    check(names.includes('Synth Pool'), 'H5 after a reload the imported building is listed (' + names.join(', ') + ')');

    // ============================================================ I. importBillsMulti
    console.log('I. Import bills from many files (importBillsMulti)');
    await page.locator('.ud-nav-bldg-item').filter({ hasText: 'Synth Pool' }).locator('visible=true').first().click();
    await sleep(500);
    const poolMeterId = findMeter(util(await S.dump()), 'x') || (util(await S.dump()).buildings.find((b) => b.name === 'Synth Pool').meters[0] || {}).id;
    const gasBAcct = findMeter(util(await S.dump()), M.gasB).account;
    const poolCsv = 'start_date,end_date,kwh,total_cost\n2026-01-01,2026-01-31,3000,300.50\n2026-02-01,2026-02-28,2800,280.25\n';
    const gasStored = findMeter(util(await S.dump()), M.gasB).bills.find((b) => b.start === '2026-02-01');
    const byNumbers = 'Account #,Commodity,start_date,end_date,therms,total_cost\n' + gasBAcct + ',Gas,2026-02-01,2026-02-28,' + gasStored.naturalGasTherms + ',' + gasStored.totalCost + '\n' + gasBAcct + ',Gas,2026-04-01,2026-04-30,150,130\n';
    const stray = 'start_date,end_date,kwh\n2026-01-01,2026-01-31,5\n';
    const files = [csvFile('pool-electric.csv', poolCsv), csvFile('by-numbers.csv', byNumbers), csvFile('stray-file.csv', stray)];
    const openMulti = async () => {
      if (await page.locator('#billsMultiModal.open').count()) { await page.locator('#billsMultiModal .modal-x').first().click(); await sleep(300); }
      await page.locator('.ud-add-import-row button:has-text("Import Bills") >> visible=true').first().click();
      await modalOpen(S, 'billsMultiModal');
      await page.locator('#billsMultiInput').setInputFiles(files);
      await page.waitForSelector('#billsMultiBtn', { state: 'visible', timeout: 8000 });
      await sleep(400);
    };
    r = await act(S, async () => { await openMulti(); await page.locator('#billsMultiModal .modal-x').first().click(); });
    check(Object.keys(r.c).length === 0, 'I importBillsMulti not called (modal closed after the preview): stored data unchanged (' + show(r.c) + ')');
    await openMulti();
    const multiPrev = await page.locator('#billsMultiPreviewTable').innerText();
    check(/Not imported: No meter lists this file name/.test(multiPrev) && /pool-electric\.csv/.test(multiPrev), 'I the preview lists the stray file as not imported and the two matched files');
    // the gas row for 2026-02 repeats stored values? record the stored 2026-02 gas bill first
    const gasBefore = clone(findMeter(util(await S.dump()), M.gasB));
    r = await act(S, () => page.locator('#billsMultiBtn').click());
    const dPool = billDelta(findMeter(r.ub, poolMeterId), findMeter(r.ua, poolMeterId));
    const dGas = billDelta(findMeter(r.ub, M.gasB), findMeter(r.ua, M.gasB));
    check(JSON.stringify(dPool.added) === JSON.stringify(['2026-01-01', '2026-02-01']) && !dPool.removed.length && !Object.keys(dPool.changed).length, 'I7 importBillsMulti (file named by Bill file): the Pool meter gets its 2 new bills (' + deltaText(dPool) + ')');
    check(JSON.stringify(dGas.added) === JSON.stringify(['2026-04-01']) && !dGas.removed.length && !Object.keys(dGas.changed).length, 'I7 importBillsMulti (file with Account # and Commodity columns): the gas meter gets its 1 new bill; the row that repeats the stored 2026-02 bill changes nothing (' + deltaText(dGas) + ')');
    console.log('  info: I changed fields of the existing gas bill 2026-02-01 by the row therms 0 / total 0: ' + JSON.stringify(dGas.changed));
    const iBad = othersEqual(r.ua, r.ub, [poolMeterId, M.gasB]);
    check(iBad.length === 0, 'I7 every other meter is byte-equal (changed: ' + iBad.join(',') + ')');
    const iOther = Object.keys(r.c).filter((k) => k !== UK);
    check(iOther.length === 0, 'I7 no other stored key changed (' + iOther.join(', ') + ')');
    // I partial re-import: the same three files again
    await openMulti();
    r = await act(S, async () => { await page.locator('#billsMultiBtn').click(); await sleep(300); });
    check(Object.keys(r.c).length === 0, 'I3 importing the same files again: the stored bills are matched by start date and nothing changes' + (Object.keys(r.c).length ? ' DEFECT: ' + show(r.c) : ''));
    await page.locator('#billsMultiModal .modal-x').first().click();

    // ============================================================ J. importBillCsvRows (one meter), partial re-import, ERASE
    console.log('J. Import bills CSV for one meter (importBillCsvRows)');
    await page.locator('.ud-nav-bldg-item').filter({ hasText: 'Synth Hall' }).locator('visible=true').first().click();
    await sleep(500);
    await pickMeter(S, M.elec);
    const elecNow = clone(findMeter(util(await S.dump()), M.elec));
    const b2026_02 = elecNow.bills.find((b) => b.start === '2026-02-01');
    const csvOne =
      'start_date,end_date,kwh,billed_kw\n' +
      '2026-02-01,2026-02-28,' + b2026_02.kwh + ',ERASE\n' + // erase one stored value
      '2026-01-01,2026-01-31,' + elecNow.bills.find((b) => b.start === '2026-01-01').kwh + ',777\n' + // change one value
      '2026-03-01,2026-03-31,5000,600\n'; // new period
    const oneImport = async (text, doImport) => {
      const f = csvFile('s2-one-' + Date.now() + '.csv', text);
      await page.locator('#udDetailWrap button:has-text("Import more periods via CSV")').first().click();
      await modalOpen(S, 'billCsvModal');
      await page.locator('#billCsvInput').setInputFiles(f);
      await page.waitForSelector('#billCsvImportBtn', { state: 'visible', timeout: 8000 });
      if (!doImport) { await page.locator('#billCsvModal .modal-x').first().click(); return; }
      await page.locator('#billCsvImportBtn').click();
    };
    r = await act(S, () => oneImport(csvOne, false));
    check(Object.keys(r.c).length === 0, 'J importBillCsvRows not called (dialog closed after the preview): stored data unchanged (' + show(r.c) + ')');
    r = await act(S, () => oneImport(csvOne, true));
    const dOne = billDelta(findMeter(r.ub, M.elec), findMeter(r.ua, M.elec));
    check(JSON.stringify(dOne.added) === JSON.stringify(['2026-03-01']) && !dOne.removed.length, 'J7 importBillCsvRows: the new period 2026-03-01 is added and no bill leaves (' + deltaText(dOne) + ')');
    check(JSON.stringify(Object.keys(dOne.changed).sort()) === JSON.stringify(['2026-01-01', '2026-02-01']) && JSON.stringify(dOne.changed['2026-01-01']) === '["billedKW"]' && JSON.stringify(dOne.changed['2026-02-01']) === '["billedKW"]', 'J4 partial re-import: the row that repeats stored values changes nothing; the row with 777 changes only billedKW of its bill; ERASE clears only billedKW of its bill (' + JSON.stringify(dOne.changed) + ')');
    const afterOne = findMeter(r.ua, M.elec);
    check(afterOne.bills.find((b) => b.start === '2026-02-01').billedKW === null && String(afterOne.bills.find((b) => b.start === '2026-01-01').billedKW) === '777', 'J4 ERASE stores null, the typed 777 is stored (' + JSON.stringify([afterOne.bills.find((b) => b.start === '2026-02-01').billedKW, afterOne.bills.find((b) => b.start === '2026-01-01').billedKW]) + ')');
    const jBad = othersEqual(r.ua, r.ub, [M.elec]);
    check(jBad.length === 0 && Object.keys(r.c).filter((k) => k !== UK).length === 0, 'J7 every other meter and every other key is byte-equal (' + jBad.join(',') + ' ' + Object.keys(r.c).join(',') + ')');
    // the same file again: nothing changes (the new period is matched by its start date now)
    r = await act(S, () => oneImport(csvOne, true));
    check(Object.keys(r.c).length === 0, 'J3 importing the same file a second time: stored data unchanged' + (Object.keys(r.c).length ? ' DEFECT: ' + show(r.c) : ''));
    // NUMBERS: the pill shows the stored bill count
    const pill = await page.locator('#udDetailWrap button.ma-meter-pill[onclick^="udSelectMeter(\'' + M.elec + '\'"]').first().innerText();
    const nNow = findMeter(r.ua, M.elec).bills.length;
    check(new RegExp('\\b' + nNow + ' bills\\b').test(pill), 'J2 NUMBERS: the meter pill shows the stored bill count (' + nNow + ') : ' + JSON.stringify(pill.replace(/\s+/g, ' ').slice(0, 50)));
    await S.reload();
    await enter(S);
    await gotoUtility(S, 'Synth Hall');
    await pickMeter(S, M.elec);
    const pill2 = await page.locator('#udDetailWrap button.ma-meter-pill[onclick^="udSelectMeter(\'' + M.elec + '\'"]').first().innerText();
    const reDump = await S.dump();
    check(new RegExp('\\b' + nNow + ' bills\\b').test(pill2) && findMeter(util(reDump), M.elec).bills.some((b) => b.start === '2026-03-01'), 'J5 after a reload the imported period is stored and the pill shows ' + nNow + ' bills');

    // ============================================================ F. deleteAllBills
    console.log('F. Clear Bills (deleteAllBills)');
    await pickMeter(S, M.gas);
    const clearBtn = page.locator('#udDetailWrap button:has-text("Clear Bills")').first();
    r = await act(S, async () => { await clearBtn.click(); await clickConfirm(S, false); });
    check(Object.keys(r.c).length === 0, 'F deleteAllBills, Cancel: stored data unchanged (' + show(r.c) + ')');
    const gasMeterBefore = clone(findMeter(util(await S.dump()), M.gas));
    r = await act(S, async () => { await clearBtn.click(); await clickConfirm(S, true); });
    const gasMeterAfter = findMeter(r.ua, M.gas);
    const keysChanged = lib.jsonDiff({ m: gasMeterBefore }, { m: gasMeterAfter }).filter((p) => !derivedRe.test(p)).map((p) => p.replace(/^m\./, '')).map((p) => p.split(/[.[]/)[0]).filter((v, i, a) => a.indexOf(v) === i).sort();
    check(JSON.stringify(keysChanged) === JSON.stringify(['bills']) && gasMeterAfter.bills.length === 0, 'F7 deleteAllBills: the meter keeps every field except bills (now empty); the frozen contract baseline stays (changed fields: ' + keysChanged.join(',') + ')');
    check(othersEqual(r.ua, r.ub, [M.gas]).length === 0, 'F7 every other meter is byte-equal');
    const auditB = (r.before.en_utility_audit_log || []).length, auditA = (r.after.en_utility_audit_log || []).length;
    const fOther = Object.keys(r.c).filter((k) => ![UK, 'en_utility_audit_log'].includes(k));
    check(fOther.length === 0 && auditA === auditB + 1, 'F7 the only other key written is the audit log: one "delete_all" entry (' + auditB + ' -> ' + auditA + '; other keys: ' + fOther.join(',') + ')');
    // Foundation rule 2: a contracted meter's frozen baseline is the contract record and never changes without Matt's approval.
    // Clear Bills keeps a contracted meter's frozen baseline (record and months) byte-equal (foundation rule 2; fixed 2026-12-07, was S2-D1).
    const hadFrozen = !!(gasMeterBefore.baseline && gasMeterBefore.baseline.contractFrozen);
    check(hadFrozen && JSON.stringify(gasMeterAfter.baseline) === JSON.stringify(gasMeterBefore.baseline), 'F7 Clear Bills keeps the frozen contract baseline of a contracted meter byte-equal (frozen before=' + hadFrozen + ')');
    await S.reload();
    await enter(S);
    await gotoUtility(S, 'Synth Hall');
    await pickMeter(S, M.gas);
    const pillG = await page.locator('#udDetailWrap button.ma-meter-pill[onclick^="udSelectMeter(\'' + M.gas + '\'"]').first().innerText();
    check(/\b0 bills\b/.test(pillG) && findMeter(util(await S.dump()), M.gas).bills.length === 0, 'F5 after a reload the meter shows 0 bills');

    // ============================================================ E. deleteMeter
    console.log('E. Delete meter (deleteMeter)');
    await pickMeter(S, M.water);
    const delBtn = page.locator('#udDetailWrap button.btn-del[onclick^="deleteMeter("]').first();
    r = await act(S, async () => { await delBtn.click(); await clickConfirm(S, false); });
    check(Object.keys(r.c).length === 0, 'E deleteMeter, Cancel: stored data unchanged (' + show(r.c) + ')');
    r = await act(S, async () => { await delBtn.click(); await clickConfirm(S, true); });
    const expectedAfter = clone(r.ub);
    expectedAfter.buildings.forEach((b) => (b.meters = b.meters.filter((m) => m.id !== M.water)));
    const stripDerived = (u) => JSON.stringify(u).replace(/"_(reg|savingsCache)":\{[^}]*\},?/g, '');
    check(JSON.stringify(r.ua) === JSON.stringify(expectedAfter) || lib.jsonDiff(expectedAfter, r.ua).filter((p) => !derivedRe.test(p)).length === 0, 'E7 deleteMeter: the store is the same without that one meter and its bills (' + lib.jsonDiff(expectedAfter, r.ua).filter((p) => !derivedRe.test(p)).slice(0, 3).join('; ') + ')');
    const eOther = Object.keys(r.c).filter((k) => k !== UK && k !== 'en_utility_audit_log');
    const eNew = (r.after.en_utility_audit_log || [])[0] || {};
    const eAdded = (r.after.en_utility_audit_log || []).length - (r.before.en_utility_audit_log || []).length;
    check(eOther.length === 0 && eAdded === 1 && eNew.action === 'delete_meter' && eNew.meterId === M.water, 'E7 the only other stored key is the history: one "delete_meter" entry (+' + eAdded + '; other keys: ' + eOther.join(', ') + ')');
    await S.reload();
    await enter(S);
    await gotoUtility(S, 'Synth Hall');
    check(!findMeter(util(await S.dump()), M.water) && (await page.locator('#udDetailWrap button.ma-meter-pill[onclick*="' + M.water + '"]').count()) === 0, 'E5 after a reload the meter is gone from the store and from the page');

    }
    check(S.errors.length === 0 && S.pageErrors.length === 0, 'LOAD/ALL: no console or page error during the whole run (' + S.errors.concat(S.pageErrors).slice(0, 2).join(' | ') + ')');
    console.log('[S2] requests to other hosts aborted: ' + S.blockedRequests.length);
  } finally {
    await S.close();
  }
}
function flowMeter(f) { return f && f.meterId; }

// ================================================================ REAL DATA (read-only): checks 1, 2, 3 and counts
async function realRun(srv) {
  console.log('[S2] real-data mode (read-only; counts only): ' + path.basename(REAL));
  const S = await lib.openApp('s2-real', REPO, srv.base);
  const page = S.page;
  const full = !!process.argv[2];
  const lim = full ? { bldgs: 3, meters: 4 } : { bldgs: 1, meters: 2 };
  try {
    const data = JSON.parse(fs.readFileSync(REAL, 'utf8'));
    await S.restore(data);
    await enter(S);
    derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    const projs = await page.evaluate(() => DB.get('en_projects', []).filter((p) => getUDBldgs(p.id).some((b) => (b.meters || []).length)).map((p) => p.id));
    console.log('[S2] real data: ' + projs.length + ' projects with utility data');
    let nB = 0, nM = 0, badB = 0, badM = 0, badUnits = 0, badNum = 0;
    await page.locator('.s-item[onclick*="\'utility\'"] >> visible=true').first().click();
    await sleep(500);
    for (const pid of projs) {
      await page.evaluate((id) => udSelectProj(id), pid);
      await sleep(400);
      const blds = await page.evaluate((id) => getUDBldgs(id).filter((b) => (b.meters || []).length).map((b) => b.id), pid);
      for (const bid of blds.slice(0, lim.bldgs)) {
        await page.evaluate((id) => udSelectBldg(id), bid);
        await sleep(300);
        await S.takeWrites();
        await S.snapshot('r0');
        await openEditBldg(S);
        await saveBldgClick(S);
        await settleSave(S);
        await S.snapshot('r1');
        const d = await S.diffSnapshots('r0', 'r1', derivedRe);
        nB++;
        if (d.length) { badB++; console.log('  FAIL: real data: Edit Building + Save with no edit changed ' + d.map((x) => x.key.replace(/_?\d{6,}.*$/, '_<id>') + ' ' + x.paths.slice(0, 2).join('; ')).join(' | ')); }
        const mids = await page.evaluate(() => getUDBldg(udSelProjId, udSelBldgId).meters.map((m) => m.id));
        for (const mid of mids.slice(0, lim.meters)) {
          await page.evaluate((id) => udSelectMeter(id), mid);
          await sleep(300);
          const pre = await page.evaluate((id) => { const m = getUDMeter(udSelProjId, udSelBldgId, id); return { b: m.billUnit, d: m.displayUnit, hasB: 'billUnit' in m, hasD: 'displayUnit' in m, n: (m.bills || []).length }; }, mid);
          await page.waitForSelector('#udDetailWrap button.ma-meter-pill.active[onclick^="udSelectMeter(\'' + mid + '\'"]', { timeout: 5000 }).catch(() => {});
          const pillTxt = await page.locator('#udDetailWrap button.ma-meter-pill[onclick^="udSelectMeter(\'' + mid + '\'"]').first().innerText().catch(() => '');
          if (!new RegExp('\\b' + pre.n + ' bills?\\b').test(pillTxt)) badNum++;
          await S.snapshot('r0');
          await openEditMeter(S);
          await saveMeterClick(S);
          await settleSave(S);
          await S.snapshot('r1');
          const dm = await S.diffSnapshots('r0', 'r1', derivedRe);
          const post = await page.evaluate((id) => { const m = getUDMeter(udSelProjId, udSelBldgId, id); return { b: m.billUnit, d: m.displayUnit, hasB: 'billUnit' in m, hasD: 'displayUnit' in m }; }, mid);
          nM++;
          if (JSON.stringify([pre.b, pre.d, pre.hasB, pre.hasD]) !== JSON.stringify([post.b, post.d, post.hasB, post.hasD])) badUnits++;
          if (dm.length) { badM++; console.log('  FAIL: real data: Edit Meter + Save with no edit changed ' + dm.map((x) => x.key.replace(/_?\d{6,}.*$/, '_<id>') + ' ' + x.paths.slice(0, 2).join('; ')).join(' | ')); }
        }
      }
    }
    console.log('[S2] real data: ' + nB + ' buildings and ' + nM + ' meters opened and saved with no edit');
    check(nB > 0 && badB === 0, 'real data check 3: Edit Building, Save with no edit: ' + badB + ' of ' + nB + ' buildings changed stored data');
    check(nM > 0 && badM === 0, 'real data check 3: Edit Meter, Save with no edit: ' + badM + ' of ' + nM + ' meters changed stored data');
    check(badUnits === 0, 'real data check 3: billUnit and displayUnit as stored after Save with no edit: ' + badUnits + ' of ' + nM + ' meters changed');
    check(badNum === 0, 'real data check 2: the meter pill bill count equals the stored bill count: ' + badNum + ' of ' + nM + ' meters differ');
    check(S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, 'real data check 1: no console or page error (' + S.loadErrors.concat(S.errors, S.pageErrors).length + ')');
  } finally {
    await S.close();
  }
}

async function run(part) {
  CSV_DIR = tmpPath('s2-files-' + Date.now() + '-' + process.pid);
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await syntheticRun(srv, part);
    if (REAL && !SYNTH_ONLY && part.includes('b')) await realRun(srv);
  } catch (e) {
    failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
    try { rmTmp(CSV_DIR); } catch (e) {}
  }
  console.log('[S2 part ' + part + '] ' + passed + ' passed, ' + failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(failed ? 1 : 0);
}
module.exports = { run };
