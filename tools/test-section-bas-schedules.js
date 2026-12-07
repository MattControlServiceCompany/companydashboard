// tools/test-section-bas-schedules.js: SECTION TEST S10 part 3 (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S10).
// Project tab "District Calendar" > card "BAS schedules" (app/bas-schedules.js): Import schedules (Effective Schedules CSV), the saved dates, the
// differences from the previous saved day, the view (date, building, search, Show more), Import scheduling groups (members file). Real UI in
// headless Chromium on the synthetic seed; the CSV files are made here from made-up names, so every count is known before the page reads them.
//   LOAD / NUMBERS / NO-EDIT / ONE EDIT / RELOAD as in the other S10 files; UNDO SCOPE: a second import on another date keeps the first date.
// NOT repeated: test-bas-diff (BasDiff in vm), test-bas-audit-log, test-bas-baseline, test-calendar-bas-changes. NOT covered here: the Import
// audit log and Import baseline buttons (their readers are tested in those files; their UI buttons need real WebCTRL audit files).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-bas-schedules.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, bare, PID, openProject, actDump, keysOf, short } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const P = (S) => S.page;
const L = (S, sel) => S.page.locator(sel).filter({ visible: true });
const SNAP = 'en_bas_snap_' + PID, HIST = 'en_bas_hist_' + PID, GRP = 'en_bas_groups_' + PID;
const q = (v) => '"' + String(v).replace(/"/g, '""') + '"';

// n Hall programs and m Annex programs; occupied from `open` to 6:00 PM
function schedCsv(nHall, nAnnex, o) {
  o = o || {};
  const lines = ['Location,Control Program,Effective Schedule'];
  const row = (b, i) => {
    const open = o.change && o.change.includes(b + i) ? '7:30 AM' : '6:00 AM';
    lines.push([q('/Synth District/' + b + '/AHU-' + i), q('AHU-' + i + ' Control'), q('Occupied from ' + open + ' to 6:00 PM')].join(','));
  };
  for (let i = 1; i <= nHall; i++) if (!(o.drop && o.drop.includes('Synth Hall' + i))) row('Synth Hall', i);
  for (let i = 1; i <= nAnnex; i++) if (!(o.drop && o.drop.includes('Synth Annex' + i))) row('Synth Annex', i);
  (o.extra || []).forEach((x) => lines.push(x));
  return lines.join('\r\n') + '\r\n';
}
const text = async (S, sel) => P(S).evaluate((s) => (document.querySelector(s) || { innerText: '' }).innerText.replace(/\s+/g, ' '), sel);

async function main(srv) {
  const S = await lib.openApp('s10-sched', REPO, srv.base);
  try {
    P(S).setDefaultTimeout(8000);
    await S.restore(seed.buildBackup());
    await c.enter(S);
    const card = '#bas-panel-' + PID;
    const msg = '#bas-msg-' + PID;
    const goCal = async () => { await openProject(S, PID); await P(S).click('.pdt[data-tab="district"]'); await sleep(700); };
    const pick = async (inputId, name, body) => { await P(S).setInputFiles('#' + inputId + '-' + PID, { name, mimeType: 'text/csv', buffer: Buffer.from(body) }); await sleep(600); };

    // ===== ROW 1: open =====
    console.log('[row 1] open the card with nothing saved');
    let r = await actDump(S, async () => { await goCal(); });
    let t = await text(S, card);
    check(/BAS schedules/.test(t) && /No schedules are saved yet/.test(t) && /No WebCTRL schedules are saved yet/.test(t), 'empty card: "No schedules are saved yet" and "No WebCTRL schedules are saved yet"');
    const btns = await P(S).evaluate((sel) => [...document.querySelectorAll(sel + ' button')].map((b) => b.innerText.trim()), card);
    check(['Import schedules', 'Import scheduling groups', 'Import audit log', 'Import baseline (Set Points sheet)'].every((b) => btns.includes(b)), 'the 4 import buttons are there (' + btns.join(' | ') + ')');
    check(r.writes.length === 0 && r.changed.length === 0, 'opening writes nothing (' + short(r) + ')');
    check(S.loadErrors.length === 0, 'no console or page error on load (' + S.loadErrors.slice(0, 2).join(' | ') + ')');

    // ===== ROW 2: pick a file, the preview, Cancel =====
    console.log('[row 2] pick the schedules file, preview, cancel');
    const f1 = schedCsv(150, 55);
    r = await actDump(S, async () => {
      await pick('bas-file', 'effective-day1.csv', f1);
      t = await text(S, card);
      check(/Import schedules/.test(t) && /effective-day1\.csv/.test(t) && /Synth Hall \(150\)/.test(t) && /Synth Annex \(55\)/.test(t) && /Save 205 programs/.test(t), 'preview lists the file with Synth Hall (150), Synth Annex (55) and the button "Save 205 programs" (' + t.slice(t.indexOf('Import schedules', 30), t.indexOf('Import schedules', 30) + 200) + ')');
      const dv = await P(S).evaluate((id) => document.getElementById(id).value, 'bas-for-' + PID);
      const today = new Date(); const iso = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
      check(dv === iso, 'the date field starts at today (' + dv + ')');
      await L(S, card + ' button:has-text("Cancel")').click(); await sleep(300);
    });
    check(!/Save 205/.test(await text(S, card)) && r.writes.length === 0 && r.changed.length === 0, 'Cancel clears the preview and writes nothing (' + short(r) + ')');
    await pick('bas-file', 'not-schedules.csv', 'a,b,c\r\n1,2,3\r\n');
    t = await text(S, card);
    check(/No schedules found\. This is not an Effective Schedules file/.test(t) && !/Save \d+ program/.test(t), 'a file that is not an Effective Schedules export is named and has no Save button');
    await L(S, card + ' button:has-text("Cancel")').click(); await sleep(300);

    // ===== ROW 3: save day 1 =====
    console.log('[row 3] save day 1');
    await pick('bas-file', 'effective-day1.csv', f1);
    await P(S).fill('#bas-for-' + PID, '2026-02-03'); await P(S).dispatchEvent('#bas-for-' + PID, 'change'); await sleep(300);
    r = await actDump(S, async () => { await L(S, card + ' button:has-text("Save 205 programs")').click(); }, 900);
    const wkeys = keysOf(r);
    check(wkeys.includes(SNAP) && wkeys.includes(HIST), 'the save changes ' + SNAP + ' and ' + HIST + ' (' + wkeys.join(', ') + ')');
    const extra = wkeys.filter((k) => ![SNAP, HIST].includes(k));
    check(extra.every((k) => /^en_(sact|bas_acthist|eqmatrix)/.test(k)) , 'any other key written by the save is a schedule-action or Equipment Matrix key (' + (extra.join(', ') || 'none') + ')');
    const snap = c.pick(r.after, SNAP);
    check(snap && Object.keys(snap).join() === '2026-02-03' && Object.keys(snap['2026-02-03'].rows).length === 205, 'stored: one date 2026-02-03 with 205 programs (' + Object.keys(snap || {}).join() + ' ' + (snap && Object.keys(snap['2026-02-03'].rows).length) + ')');
    const blk = snap['2026-02-03'].rows['/Synth District/Synth Hall/AHU-7|AHU-7 Control'];
    check(JSON.stringify(blk) === JSON.stringify([[360, 1080, 'occ']]), 'a stored program is one occupied block 360-1080 minutes (6:00 AM-6:00 PM) (' + JSON.stringify(blk) + ')');
    const hist = c.pick(r.after, HIST);
    check(Array.isArray(hist) && hist.length === 1 && hist[0].forDate === '2026-02-03' && hist[0].kind, 'history: one record for 2026-02-03 (' + (hist && hist.length) + ')');
    t = await text(S, card);
    check(/Tue Feb 3, 2026/.test(t) && /205 programs in 2 buildings/.test(t), 'Saved dates shows the date and "205 programs in 2 buildings" (BasDiff.dateText, buildingCounts)');
    check(/Saved 205 programs for Tue Feb 3,? 2026\./.test(await text(S, msg)), 'the message says "Saved 205 programs for Tue Feb 3 2026." (' + (await text(S, msg)).slice(0, 120) + ')');

    // ===== ROW 4: view, building filter, search, show more =====
    console.log('[row 4] view, building filter, search, show more');
    r = await actDump(S, async () => {
      await P(S).evaluate((id) => { const d = document.getElementById('bas-view-' + id).parentElement; d.open = true; }, PID);
      await sleep(200);
      const rowsShown = async () => P(S).evaluate((id) => document.querySelectorAll('#bas-view-' + id + ' tbody tr:not(.pcal-day)').length, PID);
      check(await rowsShown() === 200, 'the view shows the first 200 programs (' + (await rowsShown()) + ')');
      check(/Showing 200 of 205/.test(await text(S, '#bas-view-' + PID)), '"Showing 200 of 205." is on screen');
      await L(S, card + ' button:has-text("Show more")').click(); await sleep(400);
      check(await rowsShown() === 205, 'Show more lists all 205 (' + (await rowsShown()) + ')');
      await P(S).selectOption(card + ' select[aria-label="Building"]', 'Synth Annex'); await sleep(400);
      check(await rowsShown() === 55, 'building filter Synth Annex lists 55 (' + (await rowsShown()) + ')');
      await P(S).selectOption(card + ' select[aria-label="Building"]', ''); await sleep(300);
      await P(S).fill('#bas-q-' + PID, 'AHU-12 '); await sleep(400);
      const n12 = await rowsShown();
      // the search is trimmed and matches inside the text: AHU-12 and AHU-120..129 in Hall (11) and AHU-12 in Annex (1) = 12
      check(n12 === 12, 'search "AHU-12 " (trimmed) finds 12 programs: AHU-12, AHU-120 to AHU-129 in Hall and AHU-12 in Annex (' + n12 + ')');
      await P(S).fill('#bas-q-' + PID, 'nomatch-zzz'); await sleep(400);
      check(await rowsShown() === 0 && /No programs found/.test(await text(S, '#bas-view-' + PID)), 'a search with no match shows "No programs found."');
      await P(S).fill('#bas-q-' + PID, ''); await sleep(300);
    });
    check(r.writes.length === 0 && r.changed.length === 0, 'view, filter, search and Show more write nothing (' + short(r) + ')');

    // ===== ROW 5: day 2 with changes =====
    console.log('[row 5] save day 2: 3 changed, 2 removed, 1 added');
    const f2 = schedCsv(150, 55, { change: ['Synth Hall1', 'Synth Hall2', 'Synth Annex3'], drop: ['Synth Hall150', 'Synth Annex55'], extra: [[q('/Synth District/Synth Annex/AHU-99'), q('AHU-99 Control'), q('Occupied from 6:00 AM to 6:00 PM')].join(',')] });
    await pick('bas-file', 'effective-day2.csv', f2);
    await P(S).fill('#bas-for-' + PID, '2026-02-04'); await P(S).dispatchEvent('#bas-for-' + PID, 'change'); await sleep(300);
    r = await actDump(S, async () => { await L(S, card + ' button:has-text("Save 204 programs")').click(); }, 900);
    const snap2 = c.pick(r.after, SNAP);
    check(Object.keys(snap2).sort().join() === '2026-02-03,2026-02-04', 'two dates stored; day 1 is kept (' + Object.keys(snap2).join() + ')');
    check(JSON.stringify(snap2['2026-02-03']) === JSON.stringify(snap['2026-02-03']), 'UNDO SCOPE: the day 1 copy is byte-equal after the day 2 import');
    const h2 = c.pick(r.after, HIST);
    check(h2.length === 2 && h2[0].forDate === '2026-02-04' && h2[0].counts.added === 1 && h2[0].counts.removed === 2 && h2[0].counts.changed === 3, 'history record of day 2: added 1, removed 2, changed 3 (' + JSON.stringify(h2[0].counts) + ')');
    t = await text(S, card);
    check(/Differences from the previous saved day \(2\)/.test(t), 'the differences list has 2 records');

    // ===== ROW 6: same date again =====
    console.log('[row 6] same date again');
    await pick('bas-file', 'effective-day2b.csv', f2);
    await P(S).fill('#bas-for-' + PID, '2026-02-04'); await P(S).dispatchEvent('#bas-for-' + PID, 'change'); await sleep(300);
    check(/A copy for this date is already saved/.test(await text(S, card)), 'the preview warns that a copy for 2026-02-04 is already saved');
    await L(S, card + ' button:has-text("Cancel")').click(); await sleep(300);

    // ===== ROW 7: groups file =====
    console.log('[row 7] scheduling groups (members file)');
    const gcsv = ['building,group,member,kind', 'Synth Hall,Hall Lights,Hall Lobby,equipment', 'Synth Hall,Hall Lights,Hall Gym,equipment', 'Synth Hall,Hall All,Hall Lights,group'].join('\r\n') + '\r\n';
    r = await actDump(S, async () => { await pick('bas-gfile', 'members.csv', gcsv); });
    t = await text(S, card);
    check(r.writes.length === 0 && r.changed.length === 0, 'picking the groups file writes nothing until Save (' + short(r) + ')');
    const saveG = await P(S).evaluate((sel) => [...document.querySelectorAll(sel + ' button')].map((b) => b.innerText.trim()).filter((x) => /Save/.test(x)), card);
    check(saveG.length === 1, 'a Save button for the groups file is shown (' + saveG.join('|') + ')');
    r = await actDump(S, async () => { await L(S, card + ' button:has-text("' + saveG[0] + '")').click(); }, 900);
    const wk = keysOf(r);
    check(wk.includes(GRP) && wk.includes(HIST) && wk.every((k) => [GRP, HIST].includes(k)), 'the groups save changes only ' + GRP + ' and ' + HIST + ' (' + wk.join(', ') + ')');
    const g = c.pick(r.after, GRP);
    check(g && Object.keys(g.groups).length === 2, 'stored: 2 groups (' + (g && Object.keys(g.groups).join('; ')) + ')');
    t = await text(S, card);
    check(/Hall Lights/.test(t) && /Hall All/.test(t) && /2 members|2 member/.test(t), 'the groups table lists Hall Lights (2 members) and Hall All');

    // ===== ROW 8: reload =====
    console.log('[row 8] reload');
    await S.reload(); await c.enter(S); await goCal();
    t = await text(S, card);
    check(/Tue Feb 3, 2026/.test(t) && /Wed Feb 4, 2026/.test(t) && /Hall Lights/.test(t), 'after a reload both dates and the groups are there (' + t.slice(0, 200) + ')');
    r = await actDump(S, async () => { await sleep(300); });
    check(r.writes.length === 0 && r.changed.length === 0, 'no write after the reload settles (' + short(r) + ')');
    console.log('[schedules] requests to other hosts aborted: ' + S.blockedRequests.length);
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
  console.log('[S10 schedules] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
