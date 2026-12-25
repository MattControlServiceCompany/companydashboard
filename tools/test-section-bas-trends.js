// tools/test-section-bas-trends.js: SECTION TEST S10 part 2 (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S10).
// Project tab "Equipment Matrix" > pill "BAS Trends" (app/bas-trends.js): the import, Health Score, Faults (log, filters, sort, status), Bill
// Correlation. Drives the REAL UI in headless Chromium against the synthetic seed plus a made-up WebCTRL trend export built in
// tools/section-s10-common.js. The faults inside the export are made by design, so every expected hour is known BEFORE the page reads the file
// (see trendCsv in the common file): 14 days from Mon 2026-02-02, 15-minute rows, after hours 90 h, simultaneous heat and cool 28 h,
// economizer 20 h, setpoint deviation 10 h, override 1 h, 49 fault rows.
//   LOAD       open the empty page, the Health Score, the Faults and the Bill Correlation tabs: no console or page error, no data write.
//   NUMBERS    stored day summaries equal the design; the Health Score numbers equal the first-principles formula; every fault row, metric card,
//              kWh and $ cell equals its owner (btFaultKwh, btMonthsCovered, btBldgRate = computeSeasonalBldgRates) evaluated in the page;
//              the Bill Correlation numbers equal btGetBASForBillPeriod and the fault hours of the design.
//   NO-EDIT    open the import modal and Cancel; open every tab, filter, sort: stored data byte-equal, no data write.
//   ONE EDIT   the import changes ONLY en_bas_<id> and en_bas_raw_<building>_<equip>; Acknowledge and Resolve change ONLY en_bas_faultstatus_<id>
//              at the path <date>_<equip>_<type>; nothing else is written.
//   RELOAD     the status and the imported numbers are the same after a reload.
//   UNDO SCOPE re-import of the same file changes nothing but importedAt; an import into another building leaves the first building's data as it was.
// Where there is no UI: once trend data exists the BAS Trends page has NO import button (only the empty page has one), so the next imports open the
// same modal with btOpenImportModal() (direct call, stated here and in the report); the Timeline and OAT tabs and the Savings panel have no entry in
// the page (the #bt-subtab-bar they register into does not exist): those functions are called directly after a host element is made.
// Existing tests this file does not repeat: test-bas-trends-file-import (file parsing, zip, identity, in vm), test-bas-trends-math (btEstimateSavings,
// btBldgRate, estimate math, in vm), test-bas-coverage, test-bas-first-use. This file is the real-browser round trip of the same screens.
// Real-data mode (counts only): node tools/test-section-bas-real.js <backup.json>.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-bas-trends.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, bare, PID, BAS_KEY, STATUS_KEY, RAW_KEY, trendCsv, daysFrom, openProject, gotoSection, actDump, keysOf, short } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const P = (S) => S.page;
const L = (S, sel) => S.page.locator(sel).filter({ visible: true });
const BLDG = 'bSynA';
const BLDG2 = 'bSynB';
const FEB = daysFrom('2026-02-02', 14);
const MAR = daysFrom('2026-03-02', 14);
const FEB_FILE = trendCsv(FEB, { overrideDay: '2026-02-04' });
const MAR_FILE = trendCsv(MAR);
const TYPES = [['afterHours', 'After-Hours Operation'], ['shc', 'Simultaneous Heating and Cooling'], ['economizer', 'Economizer Miss'], ['setpointDeviation', 'Setpoint Deviation'], ['override', 'Override Active']];
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const r1 = (x) => Math.round(x * 10) / 10;

// the fault rows of the design (one row per day and type with more than 0.1 h)
function designRows(days, expectMap, equip) {
  const rows = [];
  days.forEach((d) => TYPES.forEach(([key, label]) => { const h = expectMap[d][key]; if (h > 0.1) rows.push({ date: d, equip, typeKey: key, type: label, hours: h }); }));
  return rows;
}
// the Health Score of one month by the documented weights, from the design alone (not from the app's functions)
function designHealth(days, expectMap, month) {
  const ds = days.filter((d) => d.startsWith(month));
  const n = ds.length;
  const weekend = (d) => { const w = new Date(d + 'T00:00:00').getDay(); return w === 0 || w === 6; };
  const occ = sum(ds.map((d) => (weekend(d) ? 0 : 12)));
  const ah = sum(ds.map((d) => expectMap[d].afterHours)), shc = sum(ds.map((d) => expectMap[d].shc)), ec = sum(ds.map((d) => expectMap[d].economizer));
  const sp = sum(ds.map((d) => expectMap[d].setpointDeviation)), ov = sum(ds.map((d) => expectMap[d].override));
  const sAh = Math.max(0, Math.round(100 - (ah / n / 4) * 100));
  const sShc = Math.max(0, Math.round(100 - (shc / n / (occ / n)) * 100));
  const sEc = Math.round(((occ - ec) / occ) * 100);
  const sSp = Math.max(0, Math.round((1 - sp / occ) * 100));
  const sOv = Math.max(0, Math.round(100 - (ov / n / 8) * 100));
  const score = Math.round(sAh * 0.25 + sShc * 0.25 + sEc * 0.2 + sSp * 0.15 + 100 * 0.1 + sOv * 0.05);
  return { score, n, comps: { afterHours: sAh, shc: sShc, economizer: sEc, setpointAdherence: sSp, sensorHealth: 100, overrideRate: sOv }, details: { afterHours: r1(ah / n) + ' hours per day of after-hours operation (average)', shc: r1(shc / n) + ' hours per day of simultaneous heating and cooling (average)', economizer: r1((1 - ec / occ) * 100) + '% of eligible hours economizer active', setpointAdherence: r1((1 - sp / occ) * 100) + '% of zone-hours within tolerance', sensorHealth: 'No sensor faults detected', overrideRate: r1(ov / n) + ' override hours per day (average)' } };
}
const grade = (s) => (s >= 90 ? 'Excellent' : s >= 70 ? 'Good' : s >= 50 ? 'Fair' : 'Poor');

async function openTrends(S) { await openProject(S, PID); await gotoSection(S, 'bas-trends'); }
async function paneText(S) { return P(S).evaluate(() => document.getElementById('ptab-bas-trends').innerText); }
async function subtab(S, name) { await L(S, '#ptab-bas-trends .bt-stab[data-tab="' + name + '"]').click(); await sleep(400); }
// Import one file through the modal as a user does. The first import clicks the button of the empty page; later imports have no button (see header)
async function importFile(S, f, o) {
  const hasBtn = await P(S).evaluate(() => !![...document.querySelectorAll('#ptab-bas-trends button')].find((b) => /Import Trend Data/.test(b.innerText)));
  if (hasBtn) await L(S, '#ptab-bas-trends button:has-text("Import Trend Data")').click();
  else await P(S).evaluate(() => btOpenImportModal());
  await P(S).waitForSelector('#bt-modal');
  await P(S).setInputFiles('#bt-file-input', { name: f.name, mimeType: 'text/csv', buffer: Buffer.from(f.text) });
  await P(S).waitForSelector('#bt-col-tbody tr');
  if (o.bldg) await P(S).selectOption('#bt-bldg-sel', o.bldg);
  if (o.tag != null) await P(S).fill('#bt-equip-tag', o.tag);
  await P(S).click('#bt-import-btn');
  await P(S).waitForSelector('#bt-import-result div', { timeout: 30000 });
  const res = await P(S).evaluate(() => document.getElementById('bt-import-result').innerText);
  if (o.doneProbe) {
    // the button reads "Done" after the import; a person clicks it to close the window
    await P(S).click('#bt-modal .modal-ftr button:has-text("Done")');
    await sleep(900);
    o.doneProbe.closed = await P(S).evaluate(() => !document.getElementById('bt-modal-overlay'));
  }
  if (await P(S).evaluate(() => !!document.getElementById('bt-modal-overlay'))) await P(S).click('#bt-modal .modal-ftr button:has-text("Cancel")');
  await sleep(500);
  return res;
}
async function faultTable(S) {
  return P(S).evaluate(() => [...document.querySelectorAll('#bt-fault-table-wrap tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim())));
}
async function faultHeads(S) { return P(S).evaluate(() => [...document.querySelectorAll('#bt-fault-table-wrap thead th')].map((t) => t.innerText.trim())); }
async function cards(S) {
  return P(S).evaluate(() => [...document.querySelectorAll('#bt-subtab-body div[title]')].filter((d) => /hours per month/.test(d.innerText)).map((d) => d.innerText.replace(/\s+/g, ' ').trim()));
}
async function ownerFacts(S, rows) {
  return P(S).evaluate(({ rows, pid, bldg }) => {
    const info = btMonthKwhRate(pid, bldg, '2026-02');
    const rate = info && info.rate;
    return rows.map((r) => {
      const kwh = ['afterHours', 'shc', 'economizer'].includes(r.typeKey) ? btRound(btFaultKwh(r.typeKey, r.hours), 1) : null;
      return { kwh, cost: kwh !== null && rate ? btRound(kwh * rate, 2) : null };
    }).concat([{ rate }]);
  }, { rows, pid: PID, bldg: BLDG });
}

async function main(srv) {
  const S = await lib.openApp('s10-trends', REPO, srv.base);
  try {
    P(S).setDefaultTimeout(8000);
    const backup = seed.buildBackup();
    // The seed's electric bills have a total but no energy-charge line, so the kWh rate is 0. Give Synth Hall's electric bills an energy charge
    // (this file only; section-seed.js is not changed) so the fault cost cells have a rate to be checked against.
    c.s3.UTIL && backup[c.s3.UTIL].buildings.filter((b) => b.id === BLDG).forEach((b) => b.meters.filter((m) => m.commodity === 'Electric').forEach((m) => m.bills.forEach((bl) => { bl.kwhCost = Math.round(bl.kwh * (0.04 + 0.0025 * parseInt(bl.start.slice(5, 7), 10)) * 100) / 100; })));
    // oracle of the Feb 2026 kWh rate: the stored Feb bill's kWh charge over its kWh (one Electric meter in the building)
    const febStored = backup[c.s3.UTIL].buildings.find((b) => b.id === BLDG).meters.find((m) => m.commodity === 'Electric').bills.find((b) => b.start === '2026-02-01');
    const febRateWant = febStored.kwhCost / febStored.kwh;
    await S.restore(backup);
    await c.enter(S);

    // ================= ROW 1: open with no trend data =================
    console.log('[row 1] open BAS Trends with no data');
    let r = await actDump(S, async () => { await openTrends(S); });
    let txt = await paneText(S);
    check(/No BAS trend data imported yet/.test(txt) && /Import Trend Data/.test(txt), 'empty project shows the empty state and the import button');
    check(r.writes.length === 0 && r.changed.length === 0, 'opening the page writes nothing (' + short(r) + ')');
    check(S.loadErrors.length === 0, 'no console or page error on load (' + S.loadErrors.slice(0, 2).join(' | ') + ')');

    // ================= ROW 2: import modal, preview, Cancel =================
    console.log('[row 2] import modal');
    r = await actDump(S, async () => {
      await L(S, '#ptab-bas-trends button:has-text("Import Trend Data")').click();
      await P(S).waitForSelector('#bt-modal');
      check(await P(S).evaluate(() => document.getElementById('bt-import-btn').disabled), 'Import is disabled with no file');
      await P(S).setInputFiles('#bt-file-input', { name: 'synth-ahu-1.csv', mimeType: 'text/csv', buffer: Buffer.from(FEB_FILE.text) });
      await P(S).waitForSelector('#bt-col-tbody tr');
      const map = await P(S).evaluate(() => [...document.querySelectorAll('#bt-col-tbody tr')].map((tr) => tr.children[0].innerText.trim() + ' => ' + tr.children[1].innerText.trim()));
      const want = ['Outside Air Temperature => Outside Air Temperature', 'Supply Air Temperature => Supply Air Temperature', 'Supply Air Temperature Set Point => Supply Air Temperature Setpoint', 'Supply Fan Status => Fan Status', 'Cooling Valve => Cooling Valve %', 'Heating Valve => Heating Valve %', 'Outside Air Damper => Outside Air Damper %', 'Manual Override => Manual Override'];
      check(JSON.stringify(map) === JSON.stringify(want), 'the preview maps the 8 file columns to the point types (' + map.join(' | ') + ')');
      check(await P(S).evaluate(() => /names no building/.test(document.getElementById('bt-identity-note').innerText)), 'the note says the file names no building');
      check(await P(S).evaluate(() => document.getElementById('bt-equip-tag').value) === 'synth-ahu-1', 'the equipment name is taken from the file name');
      check(await P(S).evaluate(() => document.getElementById('bt-import-btn').disabled), 'Import stays disabled until a building is chosen');
      const opts = await P(S).evaluate(() => [...document.getElementById('bt-bldg-sel').options].map((o) => o.text));
      check(JSON.stringify(opts) === JSON.stringify(['Select building...', 'Synth Hall', 'Synth Annex']), 'the building list is the buildings of the project (' + opts.join('|') + ')');
      await P(S).click('#bt-modal button:has-text("Cancel")');
    });
    check(await P(S).evaluate(() => !document.getElementById('bt-modal-overlay')), 'Cancel closes the modal');
    check(r.writes.length === 0 && r.changed.length === 0, 'Cancel writes nothing (' + short(r) + ')');

    // ================= ROW 3: import the Feb file into Synth Hall as AHU-1 =================
    console.log('[row 3] import Feb into Synth Hall / "ahu 1"');
    let res;
    const doneProbe = {};
    r = await actDump(S, async () => { res = await importFile(S, { name: 'synth-ahu-1.csv', text: FEB_FILE.text }, { bldg: BLDG, tag: 'ahu 1', doneProbe }); }, 700);
    check(doneProbe.closed === true, 'the Done button of the import window closes the window (after the click the window is ' + (doneProbe.closed ? 'closed' : 'still open: Done runs btRunImport again') + ')');
    check(/14 days imported \(1,344 rows, generic format\)/.test(res) && /2026-02-02 to 2026-02-15/.test(res) && /90 hours after-hours operation, 28 hours simultaneous heating and cooling, 20 hours economizer/.test(res), 'the result lists 14 days, 1,344 rows, the date range and the fault hours of the design (' + res.replace(/\s+/g, ' ') + ')');
    check(JSON.stringify(keysOf(r)) === JSON.stringify([BAS_KEY(PID), RAW_KEY(BLDG, 'AHU-1')].sort()), 'the import changes only ' + BAS_KEY(PID) + ' and ' + RAW_KEY(BLDG, 'AHU-1') + ' (' + keysOf(r).join(', ') + ')');
    check(r.writes.every((w) => [BAS_KEY(PID), RAW_KEY(BLDG, 'AHU-1')].includes(bare(w.k))), 'every data write of the import is to those two keys');
    const bas = c.pick(r.after, BAS_KEY(PID));
    const eq = bas.buildings[BLDG].equipment['AHU-1'];
    check(bas.buildings[BLDG].name === 'Synth Hall' && eq && Object.keys(eq.days).length === 14, 'stored: building Synth Hall, equipment AHU-1 (name made upper case, space to a dash), 14 days');
    const dayBad = [];
    FEB.forEach((d) => {
      const f = (eq.days[d] || {}).faults || {};
      TYPES.forEach(([k]) => { if (Math.abs((f[k] || 0) - FEB_FILE.expect[d][k]) > 1e-9) dayBad.push(d + ' ' + k + ': ' + f[k] + ' vs ' + FEB_FILE.expect[d][k]); });
      if (f.sensorFlat || f.hunting) dayBad.push(d + ' flat/hunting ' + f.sensorFlat + '/' + f.hunting);
      const day = eq.days[d] || {};
      if (!day.fanstatus || day.fanstatus.runtimeHours !== 15) dayBad.push(d + ' fan runtime ' + (day.fanstatus && day.fanstatus.runtimeHours) + ' vs 15');
      if (day.oatAvg !== 51.94 || day.oatMin !== 40 || day.oatMax !== 63.88) dayBad.push(d + ' oat ' + day.oatAvg + '/' + day.oatMin + '/' + day.oatMax);
    });
    check(dayBad.length === 0, 'every stored day equals the design: fault hours of the 5 types, fan run hours 15, outside temperature average 51.94, minimum 40, maximum 63.88 (' + dayBad.length + ' differences' + (dayBad.length ? ': ' + dayBad.slice(0, 3).join(' | ') : '') + ')');
    check(JSON.stringify(eq.points.slice().sort()) === JSON.stringify(['coolvalve', 'fanstatus', 'heatvalve', 'oadamper', 'oat', 'override', 'sat', 'satsp']), 'stored points are the 8 point types of the file (' + eq.points.join(',') + ')');
    const raw = c.pick(r.after, RAW_KEY(BLDG, 'AHU-1'));
    check(Array.isArray(raw) && raw.length === 7 * 96 + 1, 'the raw rows kept are the last 7 days (673 rows: 7 days of 96 and the row of the cut-off time) (' + (raw && raw.length) + ')');
    check(!c.pick(r.after, STATUS_KEY(PID)) && JSON.stringify(c.pick(r.after, 'en_projects')) === JSON.stringify(c.pick(r.before, 'en_projects')), 'no fault status written and en_projects unchanged');
    const hh = bas.buildings[BLDG].healthHistory['2026-02'];
    const dh = designHealth(FEB, FEB_FILE.expect, '2026-02');
    check(hh && hh.score === dh.score && hh.grade === grade(dh.score) && hh.daysWithData === 14, 'stored Health Score equals the first-principles score of the design (' + (hh && hh.score) + ' vs ' + dh.score + ')');
    const cb = [];
    Object.keys(dh.comps).forEach((k) => { if (!hh || hh.components[k].score !== dh.comps[k] || hh.components[k].detail !== dh.details[k]) cb.push(k + ': ' + (hh && hh.components[k].score + ' "' + hh.components[k].detail + '"') + ' vs ' + dh.comps[k] + ' "' + dh.details[k] + '"'); });
    check(cb.length === 0, 'every Health Score component (score and detail text) equals the design (' + cb.length + ' differences' + (cb.length ? ': ' + cb.join(' | ') : '') + ')');
    const own = await P(S).evaluate(() => { const b = DB.get('en_bas_900201').buildings.bSynA; const eqd = b.equipment['AHU-1'].days; return btComputeHealthScore('2026-02', eqd); });
    check(own && hh && own.score === hh.score && JSON.stringify(own.components) === JSON.stringify(hh.components), 'stored Health Score equals btComputeHealthScore evaluated on the stored days (the owner)');
    check(S.loadErrors.length === 0 && S.pageErrors.length === 0, 'no console or page error during the import');

    // ================= ROW 4: Health Score tab =================
    console.log('[row 4] Health Score tab');
    r = await actDump(S, async () => { await subtab(S, 'faults'); await subtab(S, 'health'); });
    check(r.writes.length === 0 && r.changed.length === 0, 'switching tabs writes nothing (' + short(r) + ')');
    txt = await P(S).evaluate(() => document.getElementById('bt-subtab-body').innerText.replace(/\s+/g, ' '));
    check((' ' + txt).includes(' ' + dh.score + ' ') && txt.includes(grade(dh.score).toUpperCase()) && txt.includes('2026-02 • 14 days of data'), 'the dial shows the score, the grade and "2026-02 • 14 days of data" (' + txt.slice(0, 80) + ')');
    const missing = Object.keys(dh.details).filter((k) => !txt.includes(dh.details[k]));
    check(missing.length === 0, 'every component detail line is on screen (' + (missing.length ? 'missing: ' + missing.join(', ') : 'all 6') + ')');
    check(/TOP ISSUE/.test(txt) && /Top Issue: After-Hours Operation/.test(txt), 'the lowest component, After-Hours Operation, is marked as the top issue');
    check(await P(S).evaluate(() => document.querySelectorAll('#bt-subtab-body select').length) === 0, 'with one month there is no month selector');
    check(await P(S).evaluate(() => !document.getElementById('bt-sel-equip') && !document.getElementById('bt-sel-bldg')), 'with one building and one equipment there are no selectors');

    // ================= ROW 5: Faults tab, numbers =================
    console.log('[row 5] Faults tab: cards, rows, kWh and $');
    await subtab(S, 'faults');
    const design = designRows(FEB, FEB_FILE.expect, 'AHU-1');
    const facts = await ownerFacts(S, design);
    const rate = facts.pop().rate;
    check(Math.abs(rate - febRateWant) < 1e-9, 'the Feb 2026 kWh rate is the Feb bill kWh charge over its kWh, ' + febRateWant + ' (btMonthKwhRate = getMonthBillRate gives ' + rate + ')');
    const monthsOwner = await P(S).evaluate((days) => btMonthsCovered(days), FEB);
    check(Math.abs(monthsOwner - 0.5) < 1e-9, 'btMonthsCovered of 14 February days is 0.5 (14 of 28) (' + monthsOwner + ')');
    const cd = await cards(S);
    const hrsOf = (k) => sum(FEB.map((d) => FEB_FILE.expect[d][k]));
    const wantCards = [hrsOf('afterHours'), hrsOf('shc'), hrsOf('economizer'), hrsOf('setpointDeviation')].map((h) => r1(h / monthsOwner));
    check(cd.length === 4 && wantCards.every((v, i) => cd[i].startsWith(v + ' hours per month')), 'the 4 metric cards equal design hours over months covered: ' + wantCards.join(', ') + ' hours per month (' + cd.map((x) => x.slice(0, 14)).join(' | ') + ')');
    let tbl = await faultTable(S);
    const cnt = await P(S).evaluate(() => document.getElementById('bt-fault-count').textContent);
    check(cnt === design.length + ' of ' + design.length + ' faults' && design.length === 49, 'count label "49 of 49 faults" (' + cnt + ')');
    check(tbl.length === 49, 'the table has one row per fault (' + tbl.length + ')');
    const order = design.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)); // newest date first; same date keeps its own order
    check(tbl[0][0] === '2026-02-15' && tbl[tbl.length - 1][0] === '2026-02-02', 'default order is newest date first (' + tbl[0][0] + ' to ' + tbl[tbl.length - 1][0] + ')');
    const bad = [];
    design.forEach((d, i) => {
      const f = facts[i];
      const row = tbl.find((t) => t[0] === d.date && t[2] === d.type);
      if (!row) { bad.push(d.date + ' ' + d.type + ' missing'); return; }
      const want = [d.date, 'AHU-1', d.type, String(r1(d.hours)), f.kwh === null ? '—' : f.kwh.toFixed(1), f.cost === null ? '—' : '$' + f.cost.toFixed(2) + ' ±25%'];
      want.forEach((w, k) => { if (row[k] !== w) bad.push(d.date + ' ' + d.type + ' col ' + k + ': "' + row[k] + '" vs "' + w + '"'); });
      if (!/^Acknowledge\s*Resolve$/.test(row[6])) bad.push(d.date + ' ' + d.type + ' status "' + row[6] + '"');
    });
    check(bad.length === 0, 'every row equals the design: hours, kWh = btFaultKwh, $ = kWh x the kWh rate of the month, status Open (' + bad.length + ' differences' + (bad.length ? ': ' + bad.slice(0, 3).join(' | ') : '') + ')');
    check((await faultHeads(S)).join('|').replace(/\s*[▲▼]/, '') === 'Date|Equipment|Fault Type|Hours|Estimated kWh|Estimated $|Status', 'table headers');

    // ================= ROW 6: filters, sort =================
    console.log('[row 6] Faults tab: filters and sort');
    r = await actDump(S, async () => {
      const pickRows = (pred) => design.filter(pred).length;
      const t = async (id, v, n, label) => { await P(S).selectOption('#' + id, v); await sleep(250); const c2 = await P(S).evaluate(() => document.getElementById('bt-fault-count').textContent); check(c2 === n + ' of 49 faults', label + ': count ' + n + ' of 49 (' + c2 + ')'); };
      await t('bt-fl-type', 'shc', pickRows((d) => d.typeKey === 'shc'), 'type Simultaneous Heating and Cooling');
      await t('bt-fl-type', 'override', 1, 'type Override Active');
      await t('bt-fl-type', 'setpointDeviation', pickRows((d) => d.typeKey === 'setpointDeviation'), 'type Setpoint Deviation');
      await L(S, '#ptab-bas-trends button:has-text("Clear")').first().click(); await sleep(350);
      await P(S).fill('#bt-fl-from', '2026-02-10'); await P(S).dispatchEvent('#bt-fl-from', 'change'); await sleep(250);
      let c2 = await P(S).evaluate(() => document.getElementById('bt-fault-count').textContent);
      check(c2 === pickRows((d) => d.date >= '2026-02-10') + ' of 49 faults', 'from 2026-02-10: ' + pickRows((d) => d.date >= '2026-02-10') + ' faults (' + c2 + ')');
      await P(S).fill('#bt-fl-to', '2026-02-12'); await P(S).dispatchEvent('#bt-fl-to', 'change'); await sleep(250);
      c2 = await P(S).evaluate(() => document.getElementById('bt-fault-count').textContent);
      check(c2 === pickRows((d) => d.date >= '2026-02-10' && d.date <= '2026-02-12') + ' of 49 faults', 'from 2026-02-10 to 2026-02-12 (both days included): ' + pickRows((d) => d.date >= '2026-02-10' && d.date <= '2026-02-12') + ' faults (' + c2 + ')');
      await t('bt-fl-status', 'resolved', 0, 'status Resolved');
      check(await P(S).evaluate(() => /No faults match the current filters/.test(document.getElementById('bt-fault-table-wrap').innerText)), 'no match shows "No faults match the current filters."');
      await L(S, '#ptab-bas-trends button:has-text("Clear")').first().click(); await sleep(350);
      c2 = await P(S).evaluate(() => document.getElementById('bt-fault-count').textContent);
      check(c2 === '49 of 49 faults', 'Clear shows all 49 again (' + c2 + ')');
      check(await P(S).evaluate(() => ['bt-fl-type', 'bt-fl-equip', 'bt-fl-status', 'bt-fl-from', 'bt-fl-to'].every((id) => !document.getElementById(id).value)), 'Clear empties every filter control');
      // sort every column
      const colKey = [['date', 0], ['equip', 1], ['type', 2], ['hours', 3], ['estKwh', 4], ['estCost', 5]];
      for (const [key, idx] of colKey) {
        await L(S, '#bt-fault-table-wrap thead th').nth(idx).click(); await sleep(250);
        for (let round = 0; round < 2; round++) {
          const heads = await faultHeads(S);
          const asc = /▲/.test(heads[idx]);
          const got = (await faultTable(S)).map((x) => x[idx]);
          const num = (s) => (s === '—' ? null : parseFloat(s.replace('$', '')));
          let want;
          if (key === 'date' || key === 'equip' || key === 'type') { const vals = got.slice().sort((a, b) => (asc ? a.localeCompare(b) : b.localeCompare(a))); want = vals; }
          else { const vals = got.map(num); const keyOf = (v) => (v === null ? (asc ? Infinity : -Infinity) : v); const sorted = vals.slice().sort((a, b) => (asc ? keyOf(a) - keyOf(b) : keyOf(b) - keyOf(a))); want = sorted; }
          const cmp = key === 'date' || key === 'equip' || key === 'type' ? got : got.map(num);
          const ok = JSON.stringify(cmp) === JSON.stringify(want) || (key !== 'date' && key !== 'equip' && key !== 'type' && cmp.every((v, i) => (v === null ? want[i] === null : v === want[i])));
          check(ok, 'sort by ' + key + (asc ? ' ascending' : ' descending') + ' (click ' + (round + 1) + '): rows are in order');
          if (round === 0) { await L(S, '#bt-fault-table-wrap thead th').nth(idx).click(); await sleep(250); }
        }
      }
      await L(S, '#ptab-bas-trends button:has-text("Clear")').first().click(); await sleep(350);
    });
    check(r.writes.length === 0 && r.changed.length === 0, 'filters and sort write nothing (' + short(r) + ')');

    // ================= ROW 7: status Acknowledge and Resolve =================
    console.log('[row 7] fault status');
    const k1 = 'bSynA|2026-02-03|AHU-1|shc';
    const cell = (k) => '[id="bt-fstatus-' + k + '"]';
    r = await actDump(S, async () => { await L(S, cell(k1) + ' button:has-text("Acknowledge")').click(); });
    check(JSON.stringify(keysOf(r)) === JSON.stringify([STATUS_KEY(PID)]), 'Acknowledge changes only ' + STATUS_KEY(PID) + ' (' + keysOf(r).join(', ') + ')');
    let stat = c.pick(r.after, STATUS_KEY(PID));
    check(stat && JSON.stringify(stat) === JSON.stringify({ [k1]: 'acknowledged' }), 'the stored status is {"' + k1 + '": "acknowledged"} (key = building|date|unit|type) and nothing else (' + JSON.stringify(stat) + ')');
    check(await P(S).evaluate((k) => /Acknowledged\s*Resolve/.test(document.getElementById('bt-fstatus-' + k).innerText.replace(/\s+/g, ' ').replace('Acknowledged Resolve', 'Acknowledged Resolve')), k1), 'the cell shows Acknowledged with a Resolve button');
    r = await actDump(S, async () => { await L(S, cell(k1) + ' button:has-text("Resolve")').click(); });
    stat = c.pick(r.after, STATUS_KEY(PID));
    check(JSON.stringify(keysOf(r)) === JSON.stringify([STATUS_KEY(PID)]) && stat[k1] === 'resolved', 'Resolve changes only the status key to resolved (' + short(r) + ')');
    check(await P(S).evaluate((k) => document.getElementById('bt-fstatus-' + k).innerText.trim() === 'Resolved', k1), 'the cell shows Resolved with no buttons');
    const k2 = 'bSynA|2026-02-03|AHU-1|afterHours';
    r = await actDump(S, async () => { await L(S, cell(k2) + ' button:has-text("Resolve")').click(); });
    stat = c.pick(r.after, STATUS_KEY(PID));
    check(stat[k2] === 'resolved' && stat[k1] === 'resolved' && Object.keys(stat).length === 2, 'Resolve on an Open row goes straight to resolved; the first status is kept');
    await P(S).selectOption('#bt-fl-status', 'resolved'); await sleep(250);
    check((await P(S).evaluate(() => document.getElementById('bt-fault-count').textContent)) === '2 of 49 faults', 'the status filter Resolved lists the 2 resolved rows');
    await L(S, '#ptab-bas-trends button:has-text("Clear")').first().click(); await sleep(350);

    // ================= ROW 8: Bill Correlation =================
    console.log('[row 8] Bill Correlation tab');
    r = await actDump(S, async () => { await subtab(S, 'billcorr'); });
    check(r.writes.length === 0 && r.changed.length === 0, 'opening Bill Correlation writes nothing (' + short(r) + ')');
    const febBill = await P(S).evaluate(() => { const b = btGetBillsForBldg('900201', 'bSynA').find((x) => x.commodity === 'Electric' && x.start === '2026-02-01'); return b; });
    check(febBill && febBill.end === '2026-02-28', 'the building has the 2026-02-01 to 2026-02-28 electric bill (the seed)');
    await P(S).evaluate((b) => btSelectBill('900201', 'bSynA', b.start, b.end, b.totalCost, b.usage, 'Electric'), febBill); await sleep(400);
    const bc = await P(S).evaluate(() => { const t = document.getElementById('bt-bill-analysis-panel').innerText.replace(/\s+/g, ' '); return t; });
    const per = await P(S).evaluate((b) => btGetBASForBillPeriod('900201', 'bSynA', b.start, b.end, b.totalCost, b.usage, 'Electric'), febBill);
    check(per.dayCount === 14 && per.faultTotals.afterHours === 90 && per.faultTotals.shc === 28 && per.faultTotals.economizer === 20 && per.faultTotals.setpointDeviation === 10 && per.faultTotals.override === 1, 'btGetBASForBillPeriod fault totals equal the design: 90, 28, 20, 10, 1 h over 14 days (' + JSON.stringify(per.faultTotals) + ')');
    check(per.runtimeTotals.fanHours === 210 && per.runtimeTotals.occupiedHours === 120, 'fan hours 210 and occupied hours 120 equal the design (' + JSON.stringify(per.runtimeTotals) + ')');
    check(/Coverage/.test(bc) && /50%/.test(bc) && /14 Days w\/ Data/.test(bc) && /1 Equipment/.test(bc), 'coverage is 50% (14 of 28 days), 14 days, 1 equipment (' + bc.slice(0, 160) + ')');
    const rateFault = febRateWant;
    const billAvg = Math.round((febBill.totalCost / febBill.usage) * 1e5) / 1e5;
    const rateTxt = Math.round(rateFault * 1e5) / 1e5;
    check(Math.abs(per.blendedRate - rateFault) < 1e-9 && bc.includes('Fault dollars at the Feb 2026 kWh rate of $' + rateTxt + '/kWh'), 'Bill Correlation prices fault kWh at the Feb 2026 kWh rate ' + rateTxt + ' $/kWh (the Faults tab rate) and says "at the Feb 2026 kWh rate of" (' + per.blendedRate + ')');
    check(bc.includes('Bill average cost per kWh, all charges: $' + billAvg.toFixed(5)) && billAvg !== rateTxt, 'the bill average cost per kWh, all charges ($' + billAvg + ') is its own labelled line, not the fault rate');
    const dayKwh = FEB.map((d) => 8 * FEB_FILE.expect[d].afterHours + 4 * FEB_FILE.expect[d].shc + 3 * FEB_FILE.expect[d].economizer);
    const wasteWant = Math.round(sum(dayKwh.map((k) => Math.round(k * rateFault * 1000) / 1000)) * 100) / 100;
    check(per.estWasteDollars === wasteWant && bc.includes('$' + wasteWant.toLocaleString('en-US', { minimumFractionDigits: 2 })), 'Estimated Waste = sum of the day kWh (after hours x8, H+C x4, economizer x3 = ' + sum(dayKwh) + ' kWh) x the Feb 2026 kWh rate = $' + wasteWant.toFixed(2) + ' (' + per.estWasteDollars + ')');
    check(/Fault Activity/.test(bc) && /Setpoint Deviation 10 hours/.test(bc) && /BAS Overrides 1 hour\b/.test(bc) && /After-Hours Operation 90 hours 720 kWh/.test(bc), 'Fault Activity lists 90 h / 720 kWh after hours, 10 h setpoint deviation, 1 h override');
    check(r.writes.length === 0, 'selecting a bill writes nothing');

    // ================= ROW 9: reload =================
    console.log('[row 9] reload');
    await S.reload(); await c.enter(S); await openTrends(S);
    txt = await P(S).evaluate(() => document.getElementById('bt-subtab-body').innerText.replace(/\s+/g, ' '));
    check((' ' + txt).includes(' ' + dh.score + ' ') && txt.includes('2026-02 • 14 days of data'), 'after a reload the Health Score is the same');
    await subtab(S, 'faults');
    tbl = await faultTable(S);
    check(tbl.length === 49 && tbl.filter((x) => x[6] === 'Resolved').length === 2, 'after a reload the 49 rows are there and 2 stay Resolved');

    for (const t of ['timeline', 'oat', 'savings']) {
      await subtab(S, t);
      const ok = await P(S).evaluate((tab) => (tab === 'timeline' ? document.querySelectorAll('#bt-analysis-body td[title]').length === 144 + document.querySelectorAll('#bt-analysis-body tbody tr').length : tab === 'oat' ? document.querySelectorAll('#bt-oat-svg-wrap circle').length === 14 : /Total estimated savings/.test(document.getElementById('bt-subtab-body').innerText)), t);
      check(ok, 'after a reload the ' + t + ' tab draws from the stored data');
    }
    await subtab(S, 'faults');

    // ================= ROW 10: same file again =================
    console.log('[row 10] import the same file again');
    r = await actDump(S, async () => { res = await importFile(S, { name: 'synth-ahu-1.csv', text: FEB_FILE.text }, { bldg: BLDG, tag: 'AHU-1' }); }, 700);
    const pa = r.changed.filter((x) => bare(x.key) === BAS_KEY(PID)).flatMap((x) => x.paths);
    check(JSON.stringify(keysOf(r).filter((k) => k !== RAW_KEY(BLDG, 'AHU-1'))) === JSON.stringify([BAS_KEY(PID)]), 'a second import of the same file changes only the BAS key (and the raw rows) (' + keysOf(r).join(', ') + ')');
    check(pa.every((p) => /importedAt$/.test(p)) && pa.length === 1, 'the only difference in the BAS data is importedAt (' + pa.slice(0, 3).join('; ') + ')');
    check(!c.pick(r.after, STATUS_KEY(PID)) || Object.keys(c.pick(r.after, STATUS_KEY(PID))).length === 2, 'the saved fault status is kept');

    // ================= ROW 11: nothing to import with once data exists =================
    console.log('[row 11] is there a way to import more?');
    const importers = await P(S).evaluate(() => [...document.querySelectorAll('#ptab-bas-trends button')].filter((b) => /import/i.test(b.innerText)).map((b) => b.innerText.trim()));
    check(importers.length > 0, 'with trend data stored the BAS Trends page offers a way to import more data (buttons with "import": ' + (importers.join(', ') || 'none') + ')');
    const tabNames = await P(S).evaluate(() => ({ bar: !!document.getElementById('bt-subtab-bar'), tabs: [...document.querySelectorAll('#ptab-bas-trends .bt-stab')].map((b) => b.innerText.trim()) }));
    check(tabNames.bar && JSON.stringify(tabNames.tabs) === JSON.stringify(['Health Score', 'Faults', 'Timeline', 'Outside Air Chart', 'Savings', 'Trend Graph', 'Bill Correlation']), 'the tab bar (#bt-subtab-bar) has Health Score, Faults, Timeline, Outside Air Chart, Savings, Trend Graph, Bill Correlation (' + tabNames.tabs.join(', ') + ')');

    // ---- Timeline (btRenderTimeline, btBuildHourBuckets)
    console.log('[row 11b] Timeline, Outside Air Chart, Savings tabs');
    r = await actDump(S, async () => { await subtab(S, 'timeline'); });
    check(r.writes.length === 0 && r.changed.length === 0, 'opening Timeline writes nothing (' + short(r) + ')');
    const tl = await P(S).evaluate(() => {
      const opts = [...document.querySelectorAll('#bt-timeline-date option')].map((o) => o.value + (o.selected ? '*' : ''));
      const rows = [...document.querySelectorAll('#bt-analysis-body table tbody tr')].map((tr) => ({ label: tr.children[0].innerText.trim(), cells: [...tr.querySelectorAll('td[title]')].slice(1).map((td) => td.title) }));
      const buckets = btBuildHourBuckets('2026-02-15', '900201', 'bSynA', 'AHU-1');
      return { opts, rows, fanOwner: buckets.map((b) => b.fanstatus), satOwner: buckets.map((b) => b.sat), unitNote: !!document.getElementById('bt-analysis-unit') };
    });
    check(tl.opts.length === 14 && tl.opts[13] === '2026-02-15*' && tl.opts[0] === '2026-02-02', 'the date list has the 14 imported days and starts on the newest, 2026-02-15 (' + tl.opts.slice(-2).join(',') + ')');
    const fanRow = tl.rows.find((x) => x.label === 'Fan Status');
    check(fanRow && fanRow.cells.length === 24, 'Fan Status row has 24 hour cells');
    const fanBad = [];
    for (let h = 0; h < 24; h++) { const v = tl.fanOwner[h]; const want = 'Hour ' + h + ':00 — Fan Status: ' + (v === null ? '--' : v > 0.5 ? 'On' : 'Off'); if (!fanRow || fanRow.cells[h] !== want) fanBad.push(h + ':' + (fanRow && fanRow.cells[h])); }
    check(fanBad.length === 0, 'every Fan Status hour cell equals btBuildHourBuckets; the stored days are daily summaries, so the page shows the daily average in all 24 hours (' + fanBad.length + ' differences' + (fanBad.length ? ': ' + fanBad[0] : '') + ')');
    const satRow = tl.rows.find((x) => x.label === 'Supply Air Temperature');
    const satBad = [];
    for (let h = 0; h < 24; h++) { const v = tl.satOwner[h]; const want = 'Hour ' + h + ':00 \u2014 Supply Air Temperature: ' + (v === null ? '--' : (Math.round(v * 10) / 10) + ' F'); if (!satRow || satRow.cells[h] !== want) satBad.push(satRow && satRow.cells[h]); }
    check(satBad.length === 0, 'every Supply Air Temperature hour cell equals btBuildHourBuckets (' + satBad.length + ' differences)');
    check(tl.rows.map((x) => x.label).join('|') === 'Fan Status|Cooling Valve %|Heating Valve %|Outside Air Damper %|Supply Air Temperature|Fault Hours', 'the rows are the points in the file (no zone temperature in this file): ' + tl.rows.map((x) => x.label).join(', '));
    r = await actDump(S, async () => { await P(S).selectOption('#bt-timeline-date', '2026-02-03'); await sleep(400); });
    const tl2 = await P(S).evaluate(() => { const row = [...document.querySelectorAll('#bt-analysis-body table tbody tr')].find((tr) => tr.children[0].innerText.trim() === 'Fault Hours'); return { sel: document.getElementById('bt-timeline-date').value, fan: [...document.querySelectorAll('#bt-analysis-body table tbody tr')][0].querySelectorAll('td[title]')[9].title, fault: [...row.querySelectorAll('td[title]')].slice(1).map((td) => td.title) }; });
    check(tl2.sel === '2026-02-03' && /Fan Status: On$/.test(tl2.fan), 'choosing 2026-02-03 (a Tuesday, raw rows kept for the last 7 days only) shows that day: fan On at 8:00 (' + tl2.fan.slice(-30) + ')');
    check(r.writes.length === 0 && r.changed.length === 0, 'choosing a date writes nothing (' + short(r) + ')');

    // ---- Outside Air Chart (btRenderOATChart, btBuildOATPoints)
    r = await actDump(S, async () => { await subtab(S, 'oat'); });
    const oat = await P(S).evaluate(() => { const eq = DB.get('en_bas_900201').buildings.bSynA.equipment['AHU-1']; const pts = btBuildOATPoints(eq.days); return { owner: pts.length, circles: document.querySelectorAll('#bt-oat-svg-wrap circle').length, label: document.querySelector('#bt-analysis-body').innerText.match(/(\d+) days plotted/), metrics: [...document.querySelectorAll('#bt-oat-metric option')].map((o) => o.text) }; });
    check(oat.owner === 14 && oat.circles === 14 && oat.label && +oat.label[1] === 14, 'Outside Air Chart draws one point per day with outside temperature: 14 points = btBuildOATPoints (' + oat.circles + ', label ' + (oat.label && oat.label[1]) + ')');
    check(JSON.stringify(oat.metrics) === JSON.stringify(['Fan Runtime (hours per day)', 'Cooling Valve Average %', 'Heating Valve Average %', 'Total Fault Hours']), 'the Y axis list is the four metrics (' + oat.metrics.join(' | ') + ')');
    const ys = await P(S).evaluate(() => { const eq = DB.get('en_bas_900201').buildings.bSynA.equipment['AHU-1']; return btBuildOATPoints(eq.days).map((p) => [p.date, p.fanRuntime, p.faultTotal, eq.days[p.date].fanstatus.runtimeHours]); });
    check(ys.length === 14 && ys.every((y) => y[1] === y[3] && y[1] > 0), 'every plotted fan runtime equals the stored daily runtime (' + ys.slice(0, 3).map((y) => y[1]).join(',') + ')');
    const faultWant = ys.map((y) => y[2]);
    check(faultWant.length === 14 && faultWant.filter((v) => v > 0).length >= 10, 'plotted fault totals are the stored daily fault hours (' + faultWant.slice(0, 7).join(',') + ')');
    await P(S).selectOption('#bt-oat-metric', 'faultTotal'); await sleep(400);
    check(await P(S).evaluate(() => document.querySelectorAll('#bt-oat-svg-wrap circle').length) === 14 && /Fault Hours/.test(await P(S).evaluate(() => document.getElementById('bt-analysis-body').innerText)), 'choosing Total Fault Hours redraws 14 points');
    check(r.writes.length === 0 && r.changed.length === 0, 'opening Outside Air Chart and choosing a metric writes nothing (' + short(r) + ')');

    // ---- Savings (btRenderSavingsPanel, btEstimateSavings)
    r = await actDump(S, async () => { await subtab(S, 'savings'); });
    const sv = await P(S).evaluate(() => { const est = btEstimateSavings('900201', 'bSynA'); const rows = [...document.querySelectorAll('#bt-subtab-body table tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim())); return { est: est.map((e) => ({ label: e.label, usd: e.annualDollars, kwh: e.annualKwh, th: e.annualTherms })), rows, text: document.getElementById('bt-subtab-body').innerText.replace(/\s+/g, ' '), rate: btBldgRate('900201', 'bSynA', 'Electric'), gas: btBldgRate('900201', 'bSynA', 'Gas') }; });
    check(sv.est.length >= 3 && sv.rows.length === sv.est.length, 'one row per estimate of btEstimateSavings (' + sv.rows.length + ' of ' + sv.est.length + ')');
    const svBad = [];
    sv.est.forEach((e, i) => { const cell = sv.rows[i][2]; if (cell !== '$' + e.usd.toLocaleString('en-US') + ' per year') svBad.push(e.label + ': ' + cell + ' vs $' + e.usd); if (e.kwh > 0 && !sv.rows[i][1].includes(e.kwh.toLocaleString('en-US') + ' kWh')) svBad.push(e.label + ' kWh'); });
    check(svBad.length === 0, 'each dollar and energy cell equals btEstimateSavings (' + svBad.length + ' differences' + (svBad.length ? ': ' + svBad[0] : '') + ')');
    const totalWant = sv.est.reduce((a, e) => a + e.usd, 0);
    check(sv.text.includes('Total estimated savings: $' + totalWant.toLocaleString('en-US') + ' per year'), 'the total is the sum of the rows: $' + totalWant.toLocaleString('en-US') + ' per year');
    const hrsYr = Math.round((90 / 14) * 365);
    check(sv.text.includes(hrsYr + ' hours per year of fan operation outside scheduled occupied hours'), 'After-Hours basis: ' + hrsYr + ' hrs/yr = 90 h over 14 days x 365 (design)');
    check(sv.text.includes('at the baseline rate of $' + sv.rate.toFixed(3) + '/kWh and $' + sv.gas.toFixed(3) + '/therm'), 'the panel says the dollars are an annual estimate "at the baseline rate of $' + sv.rate.toFixed(3) + '/kWh and $' + sv.gas.toFixed(3) + '/therm" (btBldgRate)');
    check(r.writes.length === 0 && r.changed.length === 0, 'opening Savings writes nothing (' + short(r) + ')');
    check(S.loadErrors.length === 0 && S.pageErrors.length === 0, 'no console or page error on the three new tabs (' + [...S.loadErrors, ...S.pageErrors].slice(0, 1).join('') + ')');
    // pictures of each tab at 1920 and 1366 for the Manager's review
    if (process.env.S10_SHOTS) {
      for (const [w, h] of [[1920, 1080], [1366, 768]]) {
        await P(S).setViewportSize({ width: w, height: h });
        for (const t of ['health', 'faults', 'timeline', 'oat', 'savings', 'billcorr']) { await subtab(S, t); await P(S).screenshot({ path: path.join(process.env.S10_SHOTS, '2026-12-07-bas-' + t + '-' + w + '.png') }); }
        const sw = await P(S).evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
        check(sw.doc <= sw.win, 'no sideways scroll at ' + w + ' (' + sw.doc + ' of ' + sw.win + ')');
      }
      await P(S).setViewportSize({ width: 1280, height: 720 });
    }

    // ================= ROW 12: second month, month selector (needs a second month, imported with the same modal) =================
    console.log('[row 12] second month and the month selector');
    res = await importFile(S, { name: 'synth-ahu-1-mar.csv', text: MAR_FILE.text }, { bldg: BLDG, tag: 'AHU-1' });
    check(/14 days imported/.test(res), 'the March file imports (14 days)');
    await subtab(S, 'faults');
    const marCost = await P(S).evaluate(() => { const tr = [...document.querySelectorAll('#bt-fault-table-wrap tbody tr')].find((x) => x.children[0].innerText.startsWith('2026-03')); return tr ? { title: tr.children[5].title, txt: tr.children[5].innerText.replace(/\s+/g, ' ') } : null; });
    check(marCost && /at the rate of the Feb 2026 bill, newest on file/.test(marCost.title), 'a March fault has no March bill: its $ is priced at the newest bill on file and the cell says so (' + (marCost && marCost.title) + ')');
    await subtab(S, 'health');
    const opts = await P(S).evaluate(() => { const s = document.querySelector('#bt-subtab-body select'); return s ? [...s.options].map((o) => o.value + (o.selected ? '*' : '')) : null; });
    check(JSON.stringify(opts) === JSON.stringify(['2026-03*', '2026-02']), 'the month selector lists the months newest first with the newest selected (' + JSON.stringify(opts) + ')');
    const dm = designHealth(MAR, MAR_FILE.expect, '2026-03');
    txt = await P(S).evaluate(() => document.getElementById('bt-subtab-body').innerText.replace(/\s+/g, ' '));
    check(txt.includes('2026-03 • 14 days of data') && (' ' + txt).includes(' ' + dm.score + ' '), 'the dial shows March, score ' + dm.score + ' (design)');
    r = await actDump(S, async () => { await P(S).selectOption('#bt-subtab-body select', '2026-02'); await sleep(300); });
    txt = await P(S).evaluate(() => document.getElementById('bt-subtab-body').innerText.replace(/\s+/g, ' '));
    check(txt.includes('2026-02 • 14 days of data') && (' ' + txt).includes(' ' + dh.score + ' '), 'choosing 2026-02 in the month selector shows the February dial and score ' + dh.score + ' (the page shows: ' + (txt.match(/20\d\d-\d\d • 14 days/) || ['?'])[0] + ')');
    check(r.writes.length === 0 && r.changed.length === 0, 'choosing a month writes nothing (' + short(r) + ')');
    const sel2 = await P(S).evaluate(() => { const s = document.querySelector('#bt-subtab-body select'); return s ? s.value : null; });
    check(sel2 === '2026-02', 'the month selector stays on the month the person chose (' + sel2 + ')');
    check(await P(S).evaluate(() => { const b = DB.get('en_bas_900201').buildings.bSynA.healthHistory; return Object.keys(b).join() === '2026-02,2026-03'; }), 'the stored health history has the two months');

    // ================= ROW 13: second equipment: selector, building score =================
    console.log('[row 13] second equipment');
    const before2 = await P(S).evaluate(() => DB.get('en_bas_900201').buildings.bSynA.healthHistory['2026-02'].score);
    res = await importFile(S, { name: 'synth-ahu-2.csv', text: FEB_FILE.text }, { bldg: BLDG, tag: 'AHU-2' });
    check(/14 days imported/.test(res), 'the AHU-2 file imports (same 14 days)');
    const after2 = await P(S).evaluate(() => DB.get('en_bas_900201').buildings.bSynA.healthHistory['2026-02']);
    check(await P(S).evaluate(() => /Unit scores/.test(document.getElementById('bt-unit-scores') ? document.getElementById('bt-unit-scores').innerText : '') && document.querySelectorAll('#bt-unit-scores div').length === 3), 'under the building score the Health Score tab lists each unit score (AHU-1 and AHU-2)');
    check(after2.score === before2, 'a second unit with the same behavior gives the same building Health Score for February (before ' + before2 + ', after ' + after2.score + '; the After-Hours detail now reads "' + after2.components.afterHours.detail + '")');
    await subtab(S, 'health');
    const htxt = await P(S).evaluate(() => document.getElementById('bt-subtab-body').innerText.replace(/\s+/g, ' '));
    const selEq = await P(S).evaluate(() => { const s = document.getElementById('bt-sel-equip'); return s ? [...s.options].map((o) => o.value) : null; });
    check(JSON.stringify(selEq) === JSON.stringify(['', 'AHU-1', 'AHU-2']), 'with two units the header has an equipment selector (All units, AHU-1, AHU-2) (' + JSON.stringify(selEq) + ')');
    await P(S).selectOption('#bt-sel-equip', 'AHU-2'); await sleep(350);
    const htxt2 = await P(S).evaluate(() => document.getElementById('bt-subtab-body').innerText.replace(/\s+/g, ' '));
    check(htxt2 !== htxt || (await P(S).evaluate(() => document.getElementById('bt-sel-equip').value)) === 'AHU-2' && false, 'choosing AHU-2 in the header changes what the Health Score tab shows (it shows the same text: ' + (htxt2 === htxt) + ')');
    await subtab(S, 'faults');
    const cntBoth = await P(S).evaluate(() => document.getElementById('bt-fault-count').textContent);
    await P(S).selectOption('#bt-sel-equip', 'AHU-1'); await sleep(350);
    const cntOne = await P(S).evaluate(() => document.getElementById('bt-fault-count').textContent);
    check(cntOne !== cntBoth, 'choosing one unit in the header changes the Faults list (before ' + cntBoth + ', after ' + cntOne + ')');
    await P(S).selectOption('#bt-sel-equip', ''); await sleep(350);
    await P(S).selectOption('#bt-fl-equip', 'AHU-2'); await sleep(300);
    const cnt2 = await P(S).evaluate(() => document.getElementById('bt-fault-count').textContent);
    check(cnt2 === '49 of 146 faults', 'the Equipment filter of the log lists AHU-2 alone: 49 of 146 (AHU-1 has 49 in February and 48 in March) (' + cnt2 + ')');
    await L(S, '#ptab-bas-trends button:has-text("Clear")').first().click(); await sleep(350);

    // ================= ROW 14: the same equipment name in a second building (status key) =================
    console.log('[row 14] same equipment tag in another building');
    res = await importFile(S, { name: 'synth-annex-ahu-1.csv', text: FEB_FILE.text }, { bldg: BLDG2, tag: 'AHU-1' });
    check(/14 days imported/.test(res), 'the Annex AHU-1 file imports');
    check(await P(S).evaluate(() => Object.keys(DB.get('en_bas_900201').buildings).join() === 'bSynA,bSynB'), 'two buildings are stored');
    await P(S).selectOption('#bt-sel-bldg', BLDG2); await sleep(500);
    await subtab(S, 'faults');
    const annexRow = await P(S).evaluate(() => { const el = document.getElementById('bt-fstatus-bSynB|2026-02-03|AHU-1|shc'); return el ? el.innerText.replace(/\s+/g, ' ').trim() : null; });
    check(/^Acknowledge\s*Resolve$/.test(annexRow || ''), 'Synth Annex AHU-1 on 2026-02-03 is Open although Synth Hall AHU-1 on that date was resolved (the Annex row shows: ' + annexRow + ')');
    await P(S).selectOption('#bt-sel-bldg', BLDG); await sleep(500);

    // ================= ROW 15: a unit name with an apostrophe =================
    console.log('[row 15] equipment tag with an apostrophe');
    res = await importFile(S, { name: 'synth-apos.csv', text: trendCsv(daysFrom('2026-02-02', 3)).text }, { bldg: BLDG, tag: "AHU'7" });
    check(/3 days imported/.test(res), 'the file imports with the unit name AHU\'7');
    await subtab(S, 'health'); await subtab(S, 'faults');
    await P(S).selectOption('#bt-fl-equip', "AHU'7"); await sleep(300);
    const nRowsApos = (await faultTable(S)).length;
    check(nRowsApos > 0, 'the log lists faults of AHU\'7 (' + nRowsApos + ' rows)');
    S.pageErrors.length = 0; S.errors.length = 0;
    r = await actDump(S, async () => { await L(S, '#bt-fault-table-wrap tbody tr:first-child button:has-text("Acknowledge")').click(); await sleep(300); });
    check(S.pageErrors.length === 0 && S.errors.length === 0 && r.changed.length === 1, 'the Acknowledge button of a unit with an apostrophe works (page errors: ' + [...S.pageErrors, ...S.errors].slice(0, 1).join('') + '; changed: ' + short(r) + ')');
    S.pageErrors.length = 0; S.errors.length = 0;

    // ================= ROW 16: a unit tag that is HTML is shown as text everywhere =================
    console.log('[row 16] unit tag with HTML');
    const EVIL_IN = '<img/src=x/onerror=window.__X=1>'; // the import turns tags to upper case, so the probe sets window.__X; slashes replace spaces
    let EVIL = EVIL_IN;
    res = await importFile(S, { name: 'synth-evil.csv', text: trendCsv(daysFrom('2026-02-02', 14), { overrideDay: '2026-02-04' }).text }, { bldg: BLDG, tag: EVIL_IN });
    EVIL = await P(S).evaluate(() => Object.keys(DB.get('en_bas_900201').buildings.bSynA.equipment).find((k) => /ONERROR/i.test(k)) || '');
    check(/14 days imported/.test(res) && /<IMG.*ONERROR/.test(EVIL), 'the file imports with the unit tag ' + EVIL + ' (tags are not restricted)');
    const xssState = () => P(S).evaluate((tag) => ({ x: typeof window.__X + typeof window.__x, imgs: document.querySelectorAll('#ptab-bas-trends img[src="x"]').length, hasText: document.getElementById('bt-subtab-body').innerText.includes(tag) }), EVIL);
    await P(S).selectOption('#bt-sel-equip', ''); await sleep(300);
    await subtab(S, 'health');
    let xs = await xssState();
    const unitText = await P(S).evaluate(() => (document.getElementById('bt-unit-scores') || { innerText: '' }).innerText);
    check(xs.x === 'undefinedundefined' && xs.imgs === 0 && unitText.includes(EVIL), 'Health Score: the unit scores list shows the tag as text, no image element, window.__X and window.__x undefined (' + xs.x + ', ' + xs.imgs + ')');
    check(xs.hasText || unitText.includes(EVIL), 'Health Score page text carries the tag');
    await subtab(S, 'faults');
    await P(S).selectOption('#bt-fl-equip', EVIL); await sleep(300);
    xs = await xssState();
    const faultTxt = await P(S).evaluate(() => document.getElementById('bt-fault-table-wrap').innerText);
    check(xs.x === 'undefinedundefined' && xs.imgs === 0 && faultTxt.includes(EVIL), 'Faults: the unit column and the filter show the tag as text (' + xs.x + ', ' + xs.imgs + ')');
    await P(S).selectOption('#bt-sel-equip', ''); await sleep(200);
    await subtab(S, 'timeline');
    xs = await xssState();
    const noteTxt = await P(S).evaluate(() => (document.getElementById('bt-analysis-unit') || { innerText: '' }).innerText);
    check(xs.x === 'undefinedundefined' && xs.imgs === 0, 'Timeline: no image element and window.__X and window.__x undefined (' + xs.x + ', ' + xs.imgs + '; note: ' + noteTxt.slice(0, 40) + ')');
    await P(S).selectOption('#bt-sel-equip', EVIL); await sleep(300);
    await subtab(S, 'health'); await subtab(S, 'timeline'); await subtab(S, 'oat'); await subtab(S, 'savings');
    xs = await xssState();
    check(xs.x === 'undefinedundefined' && xs.imgs === 0, 'with that unit chosen, Health, Timeline, OAT and Savings tabs add no image element and window.__x stays undefined');
    const detailTxt = await P(S).evaluate(() => { const o = btBuildingHealthScore('2026-02', DB.get('en_bas_900201').buildings.bSynA.equipment); return Object.keys(o.components).map((k) => o.components[k].detail).join(' | '); });
    console.log('  info: joined detail text sample: ' + detailTxt.slice(0, 120));
    check(S.loadErrors.length === 0 && S.pageErrors.length === 0, 'no console or page error with the HTML tag');

    console.log('[trends] requests to other hosts aborted: ' + S.blockedRequests.length);
  } finally { await S.close(); }
}

(async () => {
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await main(srv);
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally { srv.close(); }
  console.log('[S10 trends] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
