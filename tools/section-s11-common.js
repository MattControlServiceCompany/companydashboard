// tools/section-s11-common.js: shared code of SECTION TEST S11 (Home calendar and tasks, Dashboard overview, Contacts, Hours, Documents;
// backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2). Used by
//   tools/test-section-dashboard-home-hours.js   (Home, Dashboard overview, Contacts, Hours)
//   tools/test-section-dashboard-docs.js         (Documents: Approved Changes, Meetings, Agreement, the downloads)
//   tools/test-section-dashboard-docs-real.js    (read-only pass on a real backup: counts only)
// It builds on tools/section-test-lib.js (server, browser, write recorder, snapshots) and tools/section-seed.js (the synthetic backup);
// nothing is copied from them. All data is synthetic and has no client names.
'use strict';
const path = require('path');
const fs = require('fs');
const lib = require('./section-test-lib.js');
const seed = require('./section-seed.js');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const ID = { A: seed.IDS.A, B: seed.IDS.B, C: seed.IDS.C };
const stripUid = (k) => String(k).replace(/^[0-9a-f-]{36}::/, '');
const pathOf = (s) => String(s).split(': ')[0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- test counters ----
function harness(tag) {
  const T0 = Date.now();
  const h = { passed: 0, failed: 0, defects: [], tag };
  h.check = (cond, msg) => {
    if (cond) h.passed++;
    else h.failed++;
    console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
    return cond;
  };
  // A defect of the site: the check stays red until the site code is fixed. Counted as a failure.
  h.defect = (cond, msg) => {
    if (!cond) h.defects.push(msg);
    return h.check(cond, (cond ? '' : 'KNOWN DEFECT ') + msg);
  };
  h.note = (msg) => console.log('  NOTE: ' + msg);
  h.done = () => {
    console.log('[' + tag + '] ' + h.passed + ' passed, ' + h.failed + ' failed (' + h.defects.length + ' known defects), ' + Math.round((Date.now() - T0) / 1000) + ' s');
    return h.failed ? 1 : 0;
  };
  return h;
}

// ---- dates (the machine's own time zone: the page reads the same clock) ----
const pad2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
const addDays = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0); x.setDate(x.getDate() + n); return x; };
// Monday of the week of a YYYY-MM-DD string (Monday to Sunday weeks), computed in node without the page's code.
function mondayOf(s) {
  const d = new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), 12, 0, 0);
  const wd = d.getDay();
  d.setDate(d.getDate() + (wd === 0 ? -6 : 1 - wd));
  return ymd(d);
}

// ---- the synthetic backup of S11: tools/section-seed.js plus the records these sections show ----
const csvOf = (rows) => rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n');
function meeting(id, type, date, nick, topics) {
  return {
    id, type, linkedAgendaId: type === 'minutes' ? 101 : null, date, projectNickname: nick, sectionHeading: 'Energy Management Services Program',
    contactTables: [
      { label: 'Control Service Company Key Contacts', contacts: [{ name: 'Synth Csc One', phone: '555-0201', email: 'csc1@example.test' }] },
      { label: nick + ' Key Contacts', contacts: [{ name: 'Synth Client One', phone: '555-0202', email: 'c1@example.test' }, { name: 'Synth Client Two', phone: '555-0203', email: 'c2@example.test' }] },
    ],
    topics, history: [{ timestamp: '2026-11-01T10:00:00.000Z', action: 'created', snapshot: null }], createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:00:00.000Z',
  };
}
function makeBackup(opts) {
  opts = opts || {};
  const b = seed.buildBackup();
  const now = opts.now || new Date();
  const today = ymd(now);
  const A = b.en_projects[0];
  const B = b.en_projects[1];
  A.contacts = [
    { id: 'cA1', title: 'Facilities Director', first: 'Synth', last: 'Alpha', phone: '555-0101', email: 'alpha@example.test' },
    { id: 'cA2', title: 'Other', first: 'Synth', last: 'Beta', phone: '555-0102', email: '' },
  ];
  A.contact = 'Synth Alpha'; A.phone = '555-0101'; A.email = 'alpha@example.test';
  A.notes = 'Synth note';
  const T = (t, w) => Object.assign({ id: t.id, text: t.text, due: t.due, projId: t.projId, pri: t.pri, done: !!t.done }, w || {});
  b.en_tasks = [
    { id: 900301, due: '2026-12-31', pri: 'normal', done: false, text: 'Synth task', projId: null },
    T({ id: 900311, text: 'S11 task today A', due: today, projId: ID.A, pri: 'normal' }),
    T({ id: 900312, text: 'S11 high task today', due: today, projId: null, pri: 'high' }),
    T({ id: 900313, text: 'S11 task in 2 days A', due: ymd(addDays(now, 2)), projId: ID.A, pri: 'low' }),
    T({ id: 900314, text: 'S11 done this week', due: today, projId: ID.A, pri: 'normal', done: true }, { doneAt: now.toISOString() }),
    T({ id: 900315, text: 'S11 overdue B', due: ymd(addDays(now, -10)), projId: ID.B, pri: 'normal' }),
    T({ id: 900317, text: 'S11 week Sunday', due: ymd(addDays(now, -now.getDay())), projId: null, pri: 'normal' }),
    T({ id: 900318, text: 'S11 week Saturday', due: ymd(addDays(now, 6 - now.getDay())), projId: null, pri: 'normal' }),
    { id: 900316, text: ' S11 odd task ', due: ymd(addDays(now, 1)) }, // an older record: no priority, no project, no done flag, spaces at the ends
  ];
  b['en_hours_' + ID.A] = {
    projId: ID.A,
    entries: [
      { id: 7001, date: '2026-12-02', hours: 2, category: 'Engineering', note: 'Synth e1', createdAt: '2026-12-02T15:00:00.000Z', updatedAt: '2026-12-02T15:00:00.000Z' },
      { id: 7002, date: '2026-12-05', hours: 1.5, category: 'Data Entry', note: '', createdAt: '2026-12-05T15:00:00.000Z', updatedAt: '2026-12-05T15:00:00.000Z' },
      { id: 7003, date: '2026-11-30', hours: 18.5, category: 'Reporting', note: 'Synth week', createdAt: '2026-12-01T15:00:00.000Z', updatedAt: '2026-12-01T15:00:00.000Z', weekEntry: true, weekEnd: '2026-12-06' },
      { id: 7004, date: '2026-10-20', hours: 3, category: 'Site Visit', note: 'Synth e4', createdAt: '2026-10-20T15:00:00.000Z', updatedAt: '2026-10-20T15:00:00.000Z' },
      { id: 7005, date: '2026-11-30', hours: 4, category: 'Client Meeting', note: '', createdAt: '2026-11-30T15:00:00.000Z', updatedAt: '2026-11-30T15:00:00.000Z' },
      { id: 7006, date: '2026-09-15', hours: '2', category: 'Legacy Cat', note: 'Legacy "quoted" note', createdAt: '2026-09-15T15:00:00.000Z', updatedAt: '2026-09-15T15:00:00.000Z' },
      { id: 7007, date: '2026-09-07', hours: 30, category: 'Programming', note: 'Synth long week', createdAt: '2026-09-14T15:00:00.000Z', updatedAt: '2026-09-14T15:00:00.000Z', weekEntry: true, weekEnd: '2026-09-13' },
      { id: 7008, date: today, hours: 1, category: 'Other', note: 'Synth today', createdAt: now.toISOString(), updatedAt: now.toISOString() },
    ],
  };
  const topics1 = [{ text: 'Welcome', subItems: ['Synth sub a', 'Synth sub b'] }, { text: 'Budget review', subItems: [] }, { text: 'Questions?', subItems: [] }];
  const topics2 = [{ text: 'Second agenda topic', subItems: ['Second sub'] }, { text: 'Questions?', subItems: [] }];
  A.meetings = [
    meeting(101, 'agenda', '2026-11-10T09:00', 'Synth District A', topics1),
    meeting(102, 'agenda', '2026-12-15T09:00', 'Synth District A', topics2),
    meeting(103, 'minutes', '2026-10-13T09:00', 'Synth District A', topics1),
  ];
  A.approvedChanges = [
    { id: 7101, building: 'Synth Hall', equipment: 'AHU-1', proposedChange: 'Reset supply air', existingState: 'Fixed 55F', approvalStatus: 'Ok', completedDate: '2026-02-03', approvedBy: 'Synth', source: 'Manual', importedAt: '2026-02-01T00:00:00.000Z' },
    { id: 7102, building: 'Synth Annex', equipment: 'VAV-2', proposedChange: 'Lower minimum flow', existingState: '50 percent', approvalStatus: 'Pending', completedDate: '', approvedBy: '', source: 'Manual', importedAt: '2026-02-02T00:00:00.000Z' },
  ];
  // A saved spreadsheet for the "From Saved Docs" list (en_pdf_bills record with its file inline) and one that is not a spreadsheet.
  const ac = [['Building', 'Equipment', 'Proposed Change', 'Existing State', 'Status', 'Completed'], ['Synth Hall', 'RTU-1', 'Add economizer lockout', 'None', 'Ok', '2026-03-04'], ['Synth Annex', 'AHU-2', 'Reset static pressure', 'Fixed', 'Pending', ''], ['Synth Hall', 'VAV-9', 'Change heat setpoint', '70', 'No', '']];
  b.en_pdf_bills = [
    { id: 'pbS11a', projId: ID.A, fileName: 'Synth changes approved by Tester.csv', pdfData: 'data:text/csv;base64,' + Buffer.from(csvOf(ac)).toString('base64') },
    { id: 'pbS11b', projId: ID.A, fileName: 'Synth bill.pdf', pdfData: '' },
  ];
  // Project B has a recurring meeting whose next date is two days away at 23:00: the page load makes its agenda once (app/csv-import.js checkRecurringMeetings).
  const tgt = addDays(now, 2);
  B.recurringMeetings = [{ id: 8001, pattern: 'nthWeekday', nthWeek: Math.ceil(tgt.getDate() / 7), weekday: tgt.getDay(), time: '23:00', timezone: 'America/Chicago', autoGenerateDaysBefore: 7, active: !opts.noRecurring, carryForward: false }];
  Object.defineProperty(b, '__recurDate', { value: ymd(tgt), enumerable: false }); // read by the test; not part of the backup
  return b;
}

// ---- the page helpers (real clicks, typing, selecting) ----
function ui(S, h) {
  const P = S.page;
  const u = {};
  let k = 0;
  const dialogs = [];
  let dialogMode = 'accept';
  P.on('dialog', (d) => { dialogs.push(d.message()); return dialogMode === 'dismiss' ? d.dismiss() : d.accept(); });
  u.dialogs = dialogs;
  u.dialogMode = (m) => { dialogMode = m; };
  u.derivedRe = null;
  u.init = async () => { u.derivedRe = lib.derivedPathRe(await S.derivedMeterFields()); };
  u.snap = async () => { const n = 'x' + ++k; await S.snapshot(n); return n; };
  u.diff = async (a, b) => S.diffSnapshots(a, b, u.derivedRe);
  u.flat = (ds) => ds.flatMap((d) => d.paths.map((p) => stripUid(d.key) + ' ' + pathOf(p)));
  u.showApp = () => P.evaluate(() => { const a = document.getElementById('app'); if (a) a.classList.add('visible'); const l = document.getElementById('loginScreen'); if (l) l.style.display = 'none'; });
  u.proj = async (idx) => { const ps = await P.evaluate(() => JSON.parse(JSON.stringify(DB.get('en_projects', [])))); return idx == null ? ps : ps[idx]; };
  u.key = (key) => P.evaluate((k2) => JSON.parse(JSON.stringify(DB.get(k2, null))), key);
  // Wait until the page has finished the writes of an action (backlog e14dbf08; this was a fixed 350 ms sleep that could end before a
  // late write under load). In the page: (1) wait minMs on the PAGE timers (a timer of the app that is due earlier runs before this one),
  // (2) wait until the database has no queued or running write, (3) wait until the write log has the same length for 3 checks 100 ms apart.
  u.quiet = (minMs) => P.evaluate(async (min) => {
    const nap = (t) => new Promise((r) => setTimeout(r, t));
    await nap(min);
    let same = 0, last = -1;
    const t0 = performance.now();
    while (same < 3 && performance.now() - t0 < 30000) {
      await nap(100);
      const pending = typeof DB !== 'undefined' && DB.hasPendingWrites && DB.hasPendingWrites();
      const n = (window.__wlog || []).length;
      same = !pending && n === last ? same + 1 : 0;
      last = n;
    }
  }, minMs);
  // Run an action (a function that clicks or types) and report what it wrote: { paths, writes, same }
  u.act = async (fn, ms) => {
    await u.showApp();
    const a = await u.snap();
    await S.takeWrites();
    await fn();
    await u.quiet(ms || 350);
    const w = await S.takeWrites();
    const b = await u.snap();
    const d = await u.diff(a, b);
    return { paths: u.flat(d), diffs: d, writes: w.data, sameWrites: w.data.filter((x) => x.same).length, a, b };
  };
  // paths: strings are exact, RegExp is tested; every changed path must match one expectation and every expectation must match one path.
  u.match = (got, expect) => ({
    extra: got.filter((g) => !expect.some((e) => (e instanceof RegExp ? e.test(g) : e === g))),
    missing: expect.filter((e) => !got.some((g) => (e instanceof RegExp ? e.test(g) : e === g))),
  });
  u.expectPaths = (label, r, expect) => {
    const m = u.match(r.paths, expect);
    return h.check(!m.extra.length && !m.missing.length, label + ': changed paths = ' + JSON.stringify(expect.map(String)) + (m.extra.length || m.missing.length ? ' | extra: ' + JSON.stringify(m.extra.slice(0, 6)) + ' missing: ' + JSON.stringify(m.missing) : ' (' + r.paths.length + ')'));
  };
  u.expectNoChange = (label, r) => h.check(!r.paths.length, label + ': stored data unchanged' + (r.paths.length ? ' | changed: ' + JSON.stringify(r.paths.slice(0, 6)) : '') + (r.writes.length ? ' (' + r.writes.length + ' write call' + (r.writes.length === 1 ? '' : 's') + ', ' + r.sameWrites + ' of an equal value)' : ' (no write call)'));
  // navigation
  u.goHome = async () => { await u.showApp(); await P.click('.sidebar .s-item[onclick*="\'home\'"]'); await P.waitForSelector('#view-home.active', { timeout: 5000 }); await P.waitForTimeout(150); };
  u.goProjects = async () => {
    await u.showApp();
    await P.evaluate(() => { const d = document.getElementById('projDetailView'); if (d && getComputedStyle(d).display !== 'none' && typeof showList === 'function') showList(); });
    await P.click('.sidebar .s-item[onclick*="\'projects\'"]');
    await P.waitForSelector('#projTableBody tr', { timeout: 10000 });
  };
  u.openProject = async (pid) => {
    await u.goProjects();
    await P.click('#projTableBody tr[onclick="openDetail(' + pid + ')"]');
    await P.waitForSelector('#projDetailContent #ptab-dashboard', { timeout: 10000 });
    await P.waitForTimeout(600);
  };
  // the Dashboard tab of the open project and one of its section pills (overview, contacts, hours, docs)
  u.section = async (sub) => {
    await P.evaluate(() => { const t = document.querySelector('#pdTabBar button[data-tab="dashboard"]'); if (t && !t.classList.contains('active')) t.click(); });
    await P.click('#ptab-dashboard .ptab-subbar button[data-sub="' + sub + '"]');
    await P.waitForTimeout(500);
  };
  u.docsPill = async (name) => { await P.click('#docsSubTabs button[data-dsub="' + name + '"]'); await P.waitForTimeout(350); };
  u.toastText = () => P.evaluate(() => { const t = document.querySelector('#toast, .toast, [id*="oast"]'); return t ? t.textContent : ''; });
  u.visible = (sel) => P.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; const cs = getComputedStyle(e); const r = e.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0; }, sel);
  u.text = (sel) => P.evaluate((s) => { const e = document.querySelector(s); return e ? e.innerText : null; }, sel);
  return u;
}

// Download a file from a click: returns { name, buf }.
async function downloadOf(S, clickFn, ms) {
  // The meeting editor shows a live PDF preview in an iframe (mtgRenderPreview, 500 ms after typing). Headless Chromium has no PDF
  // viewer, so it saves that preview as a download named by the blob uuid. That is the browser's own download, not a button's: skip it.
  const isPreview = (d) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.pdf)?$/.test(d.suggestedFilename());
  const [dl] = await Promise.all([S.page.waitForEvent('download', { timeout: ms || 30000, predicate: (d) => !isPreview(d) }), clickFn()]);
  const p = await dl.path();
  return { name: dl.suggestedFilename(), buf: fs.readFileSync(p) };
}

module.exports = { REPO, ID, lib, seed, harness, makeBackup, ui, downloadOf, ymd, addDays, mondayOf, pad2, stripUid, pathOf, sleep, csvOf };
