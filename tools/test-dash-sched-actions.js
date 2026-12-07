// tools/test-dash-sched-actions.js: the Dashboard tab card "Calendar: what needs to change" (backlog 443a5748).
// One reader: SchedActions list view in app/sched-actions.js (window.sactView); the Calendar tab card and the Dashboard card both draw from it.
//   1  CALENDAR WITH OPEN ITEMS: the card count equals the open count of SchedActions.reconcile (independent oracle: stored.actions with
//      status open and a date in the shown period) and equals the rows of the Calendar tab card; the lines are the same text as the
//      Calendar card rows; a long list shows 3 lines and "And N more".
//   2  OPEN WRITES NOTHING: opening the project and the Dashboard tab writes no data; stored data is equal before and after; the card
//      has no Done / Open again button; the link opens the Calendar tab.
//   3  NO CALENDAR: a project with no calendar (plain seed, and the seeded projects B and C) has no card.
//   4  NOTHING TO CHANGE: a calendar with only covered events shows the one-line "Nothing to change" card with the same headline text.
//   6  DONE BUTTON (backlog 4143a16f): a Done event shows "Done, not yet verified in the BAS" in the Calendar rows, the To do card, the Dashboard card and the
//      headline counts; it survives a reload; Open again returns Not covered.
//   5  LAYOUT: no sideways scroll at 1920 and 1366 wide; screenshots when CH_DASH_SHOTS=<folder>.
// SYNTHETIC data only (tools/section-seed.js, buildBackup({ calendar })). Run (under 150 s):
//   CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-dash-sched-actions.js
'use strict';
const path = require('path');
const lib = require('./section-test-lib.js');
const seed = require('./section-seed.js');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const SHOTS = process.env.CH_DASH_SHOTS || '';
const T0 = Date.now();
let passed = 0;
let failed = 0;
const check = (cond, msg) => {
  if (cond) passed++;
  else failed++;
  console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
};
const PID = seed.IDS.A;
const chicagoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// Runs in the page: what the Dashboard card and the Calendar card show, and the independent open count.
function readPage(pid) {
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const dash = document.getElementById('dash-sact-' + pid);
  const card = dash && dash.querySelector('.card');
  const dashLines = card ? [...card.querySelectorAll('li.sact-dash-line')].map((li) => ({ head: txt(li.querySelector('b')), what: txt(li.querySelector('span')) })) : [];
  const calHost = document.getElementById('sact-panel-' + pid);
  const calTable = calHost && calHost.querySelector('table');
  const calRows = calTable ? [...calTable.querySelectorAll('tbody tr')].map((tr) => ({ head: txt(tr.children[0].querySelector('b')), what: txt(tr.children[1]) })) : [];
  const calHead = calHost ? txt(calHost.querySelector('.pcal-sum, .sact-ok')) : '';
  // the independent oracle: SchedActions.reconcile on the same saved data; actions with status open in the shown period
  const w = window.sactView(pid);
  const stored = SchedActions.reconcile(w.inp).stored.actions;
  const oracle = Object.keys(stored).filter((k) => stored[k].status === 'open' && stored[k].date >= w.per.from && stored[k].date <= w.per.to).length;
  return {
    hasCard: !!card,
    title: txt(card && card.querySelector('.card-title')),
    headline: txt(card && card.querySelector('.pcal-sum, .sact-ok')),
    isOk: !!(card && card.querySelector('.sact-ok')),
    dashLines,
    more: txt(card && [...card.querySelectorAll('.pcal-chg')].find((e) => /^And \d+ more/.test(txt(e)))),
    buttons: card ? [...card.querySelectorAll('button')].map((b) => txt(b)) : [],
    calRows,
    calHead,
    todoCount: w.tv.todo.length,
    oracle,
    scrollX: (() => { const t = document.getElementById('ptab-dashboard'); return t ? t.scrollWidth - t.clientWidth : -1; })(),
  };
}

async function run() {
  const srv = await lib.startServer(REPO);
  let S = null;
  const today = chicagoToday();
  try {
    // ---- 3: no calendar (plain seed) ----
    S = await lib.openApp('dash-sact-plain', REPO, srv.base);
    await S.restore(seed.buildBackup());
    console.log('[3] no calendar: plain synthetic seed');
    for (const [name, id] of [['A (feed address empty, no saved copy)', seed.IDS.A], ['B', seed.IDS.B], ['C', seed.IDS.C]]) {
      const rec = await S.open('open ' + name, (x) => { openDetail(x); sPTab('dashboard'); }, id);
      const r = await S.page.evaluate(readPage, id);
      check(rec.ok, name + ': opening the Dashboard tab: no error, no data write, no visible error text' + (rec.ok ? '' : ' (' + lib.describe(rec) + ')'));
      check(!r.hasCard, name + ': no "what needs to change" card (project has no calendar)');
    }
    await S.close();

    // ---- 4: calendar with only a covered event ----
    S = await lib.openApp('dash-sact-ok', REPO, srv.base);
    await S.restore(seed.buildBackup({ calendar: { today, todo: 0 } }));
    console.log('[4] calendar, nothing to change');
    const rec4 = await S.open('open A covered only', (x) => { openDetail(x); sPTab('dashboard'); }, PID);
    const r4 = await S.page.evaluate(readPage, PID);
    check(rec4.ok, 'covered-only calendar: opening the Dashboard tab writes nothing' + (rec4.ok ? '' : ' (' + lib.describe(rec4) + ')'));
    check(r4.hasCard && r4.isOk && /^Nothing to change in WebCTRL/.test(r4.headline), 'one-line "Nothing to change in WebCTRL" card: "' + r4.headline + '"');
    check(r4.todoCount === 0 && r4.oracle === 0 && r4.dashLines.length === 0, 'no lines listed (open count ' + r4.oracle + ')');
    await S.close();

    // ---- 1, 2, 5: calendar with open items ----
    S = await lib.openApp('dash-sact-open', REPO, srv.base);
    await S.restore(seed.buildBackup({ calendar: { today, todo: 4 } }));
    console.log('[1] calendar with open items (today ' + today + ')');
    await S.snapshot('before');
    const rec = await S.open('open A dashboard', (x) => { openDetail(x); sPTab('dashboard'); }, PID);
    check(rec.ok, 'opening the project and the Dashboard tab: no error, no data write, no visible error text' + (rec.ok ? '' : ' (' + lib.describe(rec) + ')'));
    // The Calendar card needs the Calendar tab to draw: open it, read it, then go back (opening writes nothing either)
    const recCal = await S.open('open A calendar tab', () => sPTab('district'), null);
    check(recCal.ok, 'opening the Calendar tab: no data write' + (recCal.ok ? '' : ' (' + lib.describe(recCal) + ')'));
    await S.open('back to dashboard', () => sPTab('dashboard'), null);
    const r = await S.page.evaluate(readPage, PID);
    check(r.hasCard, 'the card is on the Dashboard tab: "' + r.title + '"');
    check(r.oracle >= 4, 'the independent open count (SchedActions.reconcile, shown period) is ' + r.oracle + ' (seed has 4 uncovered events)');
    const m = /^(\d+) changes? to make in WebCTRL/.exec(r.headline);
    check(!!m && +m[1] === r.oracle, 'card count "' + (m ? m[1] : r.headline) + '" equals the SchedActions open count ' + r.oracle);
    check(r.calRows.length === r.oracle, 'the Calendar tab card lists ' + r.calRows.length + ' rows = ' + r.oracle);
    check(r.headline === r.calHead, 'headline equals the Calendar card headline: "' + r.headline + '"');
    check(r.dashLines.length === Math.min(3, r.oracle), 'the card shows ' + r.dashLines.length + ' lines (3 at most)');
    check(r.dashLines.every((l, i) => l.head && l.head === r.calRows[i].head && l.what === r.calRows[i].what), 'each line has the same text as the Calendar card row (event and "what to do")');
    if (r.oracle > 3) check(r.more === 'And ' + (r.oracle - 3) + ' more in the Calendar tab.', 'the rest is one line: "' + r.more + '"');
    check(r.buttons.length === 1 && /View all in Calendar/.test(r.buttons[0]), 'the card has one button only, and it is the link: ' + JSON.stringify(r.buttons));
    check(!/Done|Open again/.test(r.buttons.join(' ')), 'no button on the card changes a status');
    // 2: the link opens the Calendar tab, no write
    const recLink = await S.open('click View all', () => { [...document.querySelectorAll('#dash-sact-' + 900201 + ' button')].find((b) => /View all/.test(b.textContent)).click(); }, null);
    const calActive = await S.page.evaluate(() => document.getElementById('ptab-district').classList.contains('active'));
    check(calActive && recLink.ok, 'the link opens the Calendar tab and writes nothing');
    await S.open('back to dashboard', () => sPTab('dashboard'), null);
    await S.snapshot('after');
    const diffs = await S.diffSnapshots('before', 'after');
    check(diffs.length === 0, 'stored data is equal before and after opening the Dashboard and Calendar tabs (' + diffs.length + ' keys changed)');
    const stored = await S.page.evaluate((id) => DB.get('en_sched_actions_' + id, null), PID);
    check(stored === null, 'no en_sched_actions_<id> saved by the opens (value ' + JSON.stringify(stored) + ')');

    // 5: layout, both widths
    for (const [w, h] of [[1920, 2400], [1366, 2400]]) {
      await S.page.setViewportSize({ width: w, height: h });
      await S.page.waitForTimeout(400);
      const rr = await S.page.evaluate(readPage, PID);
      check(rr.scrollX <= 0, w + ' wide: no sideways scroll on the Dashboard tab (' + rr.scrollX + ')');
      const dupes = await S.page.evaluate(() => document.querySelectorAll('[id^="dash-sact-"] .card').length);
      check(dupes === 1, w + ' wide: the card is on the page once');
      if (SHOTS) {
        await S.page.evaluate(() => { const l = document.getElementById('loginScreen'); if (l) l.style.display = 'none'; ['qsOverlay', 'rnOverlay'].forEach((id) => { const o = document.getElementById(id); if (o) o.style.display = 'none'; }); const a = document.getElementById('app'); if (a) a.classList.add('visible'); }); // the test has no sign-in; hide the sign-in cover and show the app for the picture only
        const f = path.join(SHOTS, '2026-12-07-dash-sched-actions-' + w + '.png');
        await S.page.screenshot({ path: f, fullPage: false });
        console.log('  screenshot ' + f);
      }
    }
    await S.close();

    // ---- 6: Done button: the status shows Done, not yet verified, in every view; it survives a reload; Open again undoes it ----
    S = await lib.openApp('dash-sact-done', REPO, srv.base);
    await S.restore(seed.buildBackup({ calendar: { today, todo: 4 } }));
    console.log('[6] Done button (backlog 4143a16f)');
    await S.open('open A calendar tab', (x) => { openDetail(x); sPTab('district'); }, PID);
    const readDone = (pid) => {
      const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
      const calHost = document.getElementById('sact-panel-' + pid);
      const evHost = document.getElementById('pcal-panel-' + pid);
      const dash = document.querySelector('#dash-sact-' + pid + ' .card');
      const badges = evHost ? [...evHost.querySelectorAll('.pcal-ev-tbl td:last-child .pcal-badge')].map((b) => ({ text: txt(b), done: b.classList.contains('pcal-done'), title: b.getAttribute('title') || '' })) : [];
      return {
        calHead: txt(calHost && calHost.querySelector('.pcal-sum, .sact-ok')),
        todoRows: calHost ? [...calHost.querySelectorAll('table')][0] && !/Event/.test('') ? (calHost.querySelectorAll('table')[0] ? calHost.querySelectorAll('table')[0].querySelectorAll('tbody tr').length : 0) : 0 : 0,
        doneSummary: txt(calHost && [...calHost.querySelectorAll('summary')].find((e) => /Done, not yet verified/.test(e.textContent))),
        doneOpen: !!(calHost && [...calHost.querySelectorAll('details')].find((d) => /Done, not yet verified/.test(d.textContent) && d.open)),
        notCovered: badges.filter((b) => /^Not covered/.test(b.text)).length,
        doneBadges: badges.filter((b) => b.done && b.text === 'Done, not yet verified in the BAS').length,
        doneTitle: (badges.find((b) => b.done) || {}).title || '',
        dashHead: txt(dash && dash.querySelector('.pcal-sum, .sact-ok')),
        dashDoneLines: dash ? dash.querySelectorAll('li.sact-dash-done').length : 0,
        dashTodoLines: dash ? dash.querySelectorAll('li.sact-dash-line').length : 0,
        marksCount: Object.keys(window.sactDoneMarks(pid)).length,
        store: Object.values((DB.get('en_sched_actions_' + pid, null) || { actions: {} }).actions).filter((a) => a.status === 'done').length,
      };
    };
    const r0 = await S.page.evaluate(readDone, PID);
    check(r0.notCovered === 4 && r0.doneBadges === 0 && /^4 changes to make in WebCTRL/.test(r0.calHead), 'before Done: 4 events Not covered, no Done badge (' + r0.notCovered + ', "' + r0.calHead + '")');
    await S.page.evaluate(() => { const l = document.getElementById('loginScreen'); if (l) l.style.display = 'none'; ['qsOverlay', 'rnOverlay'].forEach((id) => { const o = document.getElementById(id); if (o) o.style.display = 'none'; }); const a = document.getElementById('app'); if (a) a.classList.add('visible'); }); // the test has no sign-in; hide the sign-in cover so the buttons can be clicked
    await S.page.click('#sact-panel-' + PID + ' button.btn-em'); // the first Done button
    await S.page.waitForTimeout(600);
    const r1 = await S.page.evaluate(readDone, PID);
    check(r1.doneBadges === 1 && r1.notCovered === 3, 'Calendar rows: the Done event shows "Done, not yet verified in the BAS" (' + r1.doneBadges + '), the other 3 stay Not covered (' + r1.notCovered + ')');
    check(/Marked done/.test(r1.doneTitle) && /Not covered\./.test(r1.doneTitle), 'the Done badge hover says who and when, and keeps the Not covered detail');
    check(/^3 changes to make in WebCTRL\. .* 3 to do\. 1 change is marked done, not yet verified in the BAS\./.test(r1.calHead), 'headline: 3 to do and 1 done counted apart: "' + r1.calHead + '"');
    check(r1.doneSummary === 'Done, not yet verified in the BAS (1)' && r1.doneOpen, 'the Done list is open on the card: "' + r1.doneSummary + '"');
    check(r1.dashHead === r1.calHead, 'the Dashboard card headline equals the Calendar card headline');
    check(r1.dashDoneLines === 1 && r1.dashTodoLines === 3, 'the Dashboard card lists 3 to-do lines and 1 Done line (' + r1.dashTodoLines + ', ' + r1.dashDoneLines + ')');
    check(r1.marksCount === 1 && r1.store === 1, 'one SchedActions.doneMarks entry and one stored Done action');
    await S.reload();
    await S.open('open A calendar tab again', (x) => { openDetail(x); sPTab('district'); }, PID);
    const r2 = await S.page.evaluate(readDone, PID);
    check(r2.doneBadges === 1 && r2.notCovered === 3 && r2.store === 1, 'after a reload the Done status is still shown (' + r2.doneBadges + ' Done, ' + r2.notCovered + ' Not covered)');
    check(r2.dashHead === r1.dashHead, 'after the reload the Dashboard headline is the same');
    if (SHOTS) {
      for (const [w, h] of [[1920, 1300], [1366, 1300]]) {
        await S.page.setViewportSize({ width: w, height: h });
        await S.page.waitForTimeout(400);
        await S.page.evaluate(() => { const l = document.getElementById('loginScreen'); if (l) l.style.display = 'none'; ['qsOverlay', 'rnOverlay'].forEach((id) => { const o = document.getElementById(id); if (o) o.style.display = 'none'; }); const a = document.getElementById('app'); if (a) a.classList.add('visible'); });
        const f = path.join(SHOTS, '2026-12-07-sched-done-calendar-' + w + '.png');
        await S.page.screenshot({ path: f, fullPage: true });
        console.log('  screenshot ' + f);
      }
      await S.page.evaluate(() => sPTab('dashboard'));
      await S.page.waitForTimeout(400);
      for (const [w, h] of [[1920, 1300], [1366, 1300]]) {
        await S.page.setViewportSize({ width: w, height: h });
        await S.page.waitForTimeout(400);
        const f = path.join(SHOTS, '2026-12-07-sched-done-dashboard-' + w + '.png');
        await S.page.screenshot({ path: f, fullPage: true });
        console.log('  screenshot ' + f);
      }
      await S.page.evaluate(() => sPTab('district'));
    }
    await S.page.evaluate(() => { const l = document.getElementById('loginScreen'); if (l) l.style.display = 'none'; const a = document.getElementById('app'); if (a) a.classList.add('visible'); }); // the test has no sign-in; show the app after the reload so the button can be clicked
    await S.page.click('#sact-panel-' + PID + ' button.btn-ghost'); // Open again (the only ghost button of the card)
    await S.page.waitForTimeout(600);
    const r3 = await S.page.evaluate(readDone, PID);
    check(r3.doneBadges === 0 && r3.notCovered === 4 && r3.store === 0 && /^4 changes to make/.test(r3.calHead), 'Open again returns the old status: 4 Not covered, no Done (' + r3.notCovered + ', "' + r3.calHead + '")');
    await S.close();
    S = null;
  } finally {
    if (S) await S.close().catch(() => {});
    srv.close();
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error('ERROR', e); process.exit(2); });
