// tools/test-calendar-badge-redraw-2026-12-30.js: after an import the count badges (Calendar tab, sidebar project row) and the To do card follow at once.
// Defect (2026-12-30): after "Save" of an import (groups, audit log) the badges kept the old count until a reload, because only basSave asked for a refresh.
// Real UI in headless Chromium on the synthetic seed; the import goes through the real buttons (pick a CSV, press Save); writes to the database are
// recorded, not sent. No reload between the import and the check. SYNTHETIC data only.
// Run (needs the browser lock): CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-calendar-badge-redraw-2026-12-30.js
'use strict';
const path = require('path');
const CD = require('../app/calendar-diff.js');
const c = require('./section-s10-common.js');
const { lib, sleep, actDump, keysOf, short, PID } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const { st, check } = c.makeChecker();
const TZ = 'America/Chicago';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const d = (n) => CD.addDays(today, n);
function chicagoIso(day, h) {
  for (const off of ['-05:00', '-06:00']) {
    const t = new Date(day + 'T' + String(h).padStart(2, '0') + ':00:00' + off);
    const back = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(t);
    const g = (k) => back.find((x) => x.type === k).value;
    if (g('year') + '-' + g('month') + '-' + g('day') === day && +g('hour') === h) return t.toISOString();
  }
  throw new Error('no Chicago time for ' + day);
}
const LOC = '/Test District/Test Alpha Hall/Area 1';
const PROG = LOC + '|AHU-1 - Room';
const occ = (a, b) => [[0, a, 'unocc'], [a, b, 'occ'], [b, 0, 'unocc']];
// Two events on different days, 6 PM to 9 PM; the saved BAS copies run until 6 PM: both are short, with different hours (two to-do lines, count 2).
const EVENT_DAYS = [d(1), d(2)];
const events = {
  'syn-1': ['Game - Alpha Room', chicagoIso(EVENT_DAYS[0], 18), chicagoIso(EVENT_DAYS[0], 21), 0, ''],
  'syn-2': ['Meet - Alpha Room', chicagoIso(EVENT_DAYS[1], 20), chicagoIso(EVENT_DAYS[1], 23), 0, ''],
};
const snaps = {};
for (let n = 1; n <= 7; n++) snaps[d(-n)] = { importedAt: chicagoIso(today, 0), rows: { [PROG]: occ(300, 1080) } };
const q = (v) => '"' + String(v).replace(/"/g, '""') + '"';
const schedCsv = (open, close) => ['Location,Control Program,Effective Schedule', [q(LOC), q('AHU-1 - Room'), q('Occupied from ' + open + ' to ' + close)].join(',')].join('\r\n') + '\r\n';
const badges = (pid) => {
  const t = document.querySelector('.pdt[data-tab="district"] .sact-due-badge');
  const s = document.querySelector('.spfi[data-pid="' + pid + '"] .sact-due-badge');
  const num = (e) => (e ? +e.textContent.replace(/\D/g, '') : 0);
  const rows = window.sactView(pid).tv.todo.length; // the list of the card (the one reader of the shown period)
  return { tab: num(t), side: num(s), rows };
};

async function main(srv) {
  const S = await lib.openApp('badge-redraw', REPO, srv.base);
  try {
    S.page.setDefaultTimeout(8000);
    await S.restore(Object.assign(require('./section-seed.js').buildBackup(), {
      ['en_cal_snap_' + PID]: { fetchedAt: today + 'T12:00:00.000Z', count: 2, window: { from: today, to: d(30) }, events },
      ['en_space_map_' + PID]: { spaces: { 'alpha room': { space: 'Alpha Room', programs: [PROG], confirmed: true } } },
      ['en_bas_snap_' + PID]: snaps,
    }));
    await c.enter(S);
    await S.page.evaluate((pid) => { openDetail(pid); sPTab('district'); }, PID);
    await S.page.waitForSelector('.spfi .sact-due-badge', { state: 'attached', timeout: 30000 });
    await sleep(1500);
    let b = await S.page.evaluate(badges, PID);
    console.log('  todo lines: ' + JSON.stringify(await S.page.evaluate((pid) => window.sactView(pid).tv.todo.map((n) => n.doThis), PID)));
    check(b.tab === 2 && b.side === 2 && b.rows === 2, 'before the import: tab badge, sidebar badge and to-do rows are all 2 (' + JSON.stringify(b) + ')');

    // import schedules through the real buttons: a copy for the weekday of the first event, occupied until 10 PM (covers event 1)
    const forDate = CD.addDays(EVENT_DAYS[0], -7);
    await S.page.setInputFiles('#bas-file-' + PID, { name: 'effective.csv', mimeType: 'text/csv', buffer: Buffer.from(schedCsv('5:00 AM', '10:00 PM')) });
    await sleep(700);
    await S.page.fill('#bas-for-' + PID, forDate);
    await S.page.dispatchEvent('#bas-for-' + PID, 'change');
    await sleep(300);
    const r = await actDump(S, async () => { await S.page.locator('#bas-panel-' + PID + ' button:has-text("Save 1 program")').filter({ visible: true }).click(); }, 400);
    check(keysOf(r).includes('en_bas_snap_' + PID), 'Save wrote the BAS copy (' + keysOf(r).join(', ') + ')');
    // no reload and no wait for the idle refresh beyond its own limit: poll for up to 3 seconds
    let after = null;
    for (let i = 0; i < 15; i++) {
      after = await S.page.evaluate(badges, PID);
      if (after.tab === 1 && after.side === 1 && after.rows === 1) break;
      await sleep(200);
    }
    check(after.tab === 1 && after.side === 1 && after.rows === 1, 'right after Save schedules (no reload): tab badge, sidebar badge and to-do rows are all 1 (' + JSON.stringify(after) + ')');

    // the groups import writes en_bas_groups_<pid> with DB.set (basSaveGroups, app/bas-schedules.js; its Save button did not appear for a synthetic file here,
    // so this step calls DB.set with the same key and shape, in memory). It must redraw the badges and the card with the new group import day.
    const allDay = { name: 'All day', priority: 'Normal', type: 'weekly', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], dates: [], from: '', to: '', recur: null, periods: [{ mode: 'occ', from: 0, to: 1440 }], raw: '' };
    const groupStore = { importedAt: new Date().toISOString(), importedBy: 'Test', groups: { 'Test Alpha Hall|Alpha': { building: 'Test Alpha Hall', group: 'Alpha', schedules: [allDay], members: ['Area 1 / AHU-1 - Room'] } }, locations: [] };
    await S.page.evaluate((a) => DB.set('en_bas_groups_' + a.pid, a.store), { pid: PID, store: groupStore });
    let g = null;
    for (let i = 0; i < 15; i++) {
      g = await S.page.evaluate(badges, PID);
      if (g.tab === 0 && g.side === 0 && g.rows === 0) break;
      await sleep(200);
    }
    check(g.tab === 0 && g.side === 0 && g.rows === 0, 'right after the groups import (a group schedule covers the second event): no badge, no to-do rows (' + JSON.stringify(g) + ')');

    // another person's change arrives by sync: the data changes in memory (the cache object), then the page announces it with dbRemoteApplied
    const changed = await S.page.evaluate((a) => {
      const store = DB.get('en_bas_groups_' + a.pid, null);
      store.groups['Test Alpha Hall|Alpha'].schedules = [];
      const ok = DB.get('en_bas_groups_' + a.pid, null).groups['Test Alpha Hall|Alpha'].schedules.length === 0;
      window.dispatchEvent(new CustomEvent('dbRemoteApplied', { detail: { keys: ['en_bas_groups_' + a.pid] } }));
      return ok;
    }, { pid: PID });
    check(changed, 'the in-memory data of the project changed (the cache is the object DB.get returns)');
    let rm = null;
    for (let i = 0; i < 25; i++) {
      rm = await S.page.evaluate(badges, PID);
      if (rm.tab === 1 && rm.side === 1 && rm.rows === 1) break;
      await sleep(200);
    }
    check(rm.tab === 1 && rm.side === 1 && rm.rows === 1, 'after another person\'s change (dbRemoteApplied): the badges and the rows are back at 1 (' + JSON.stringify(rm) + ')');
    check(S.loadErrors.length === 0, 'no console or page error (' + S.loadErrors.slice(0, 2).join(' | ') + ')');
  } finally { await S.close(); }
}

(async () => {
  const srv = await lib.startServer(REPO);
  try { await main(srv); } catch (e) { st.failed++; console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e)); } finally { srv.close(); }
  console.log('[badge redraw] ' + st.passed + ' passed, ' + st.failed + ' failed');
  process.exit(st.failed ? 1 : 0);
})();
