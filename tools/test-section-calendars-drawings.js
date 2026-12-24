// tools/test-section-calendars-drawings.js: SECTION TEST S16 (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md row S16).
// Real UI actions in headless Chromium on synthetic data (tools/section-seed.js). The feed function (calendar-fetch) is answered by a mock in the test; every other host is blocked.
//   District calendar, manual events (app/district-calendar.js): Add, edit each field, Remove, import (paste, URL, PDF), preview edit/delete/cancel/approve, Delete All.
//   Project calendar feed (app/project-calendar.js): Save address, Save and sync, Sync now, history, failure, no sign-in.
//   Drawings, Specs, WebCTRL views: the AI helper is off by design (app/core.js claude() returns fixed text): fixed text, no request, no write.
// Checks: LOAD (open writes nothing), NO-EDIT (a change with the same value changes nothing), ONE EDIT (the diff is exactly that path), RELOAD, UNDO SCOPE (delete/import touch only the named records), NUMBERS (panel counts = stored data).
// These sections have no Download button, so check 6 (OUTPUTS) has nothing to open.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-calendars-drawings.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, clone, bare, pick, makeChecker, enter, actDump, short, openProject } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = makeChecker();
const A = seed.IDS.A, B = seed.IDS.B, C = seed.IDS.C; // A: manual events + import; B: calendar feed; C: no districtCalendar field
const SACT = new RegExp('^en_(sched_actions|bas_acthist)_' + A + '$'); // the "What needs to change" store and its history follow a manual event edit (sactPersist)
const FEED_URL = 'https://calendar.google.com/' + 'calendar/ical/example.test_fake/private-x/basic.ics';
const NOFEED = 'AI features are not available';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
const ev = (n, loc, h) => ['Feed Event ' + n, '2099-11-0' + n + 'T' + h + ':00:00.000Z', '2099-11-0' + n + 'T' + (h + 1) + ':00:00.000Z', 0, loc];
const snapOf = (events) => ({ fetchedAt: new Date().toISOString(), count: Object.keys(events).length, window: { start: '2099-01-01T00:00:00.000Z', end: '2099-12-31T00:00:00.000Z' }, leftOut: [], events });
const FEED0 = snapOf({ e1: ev(1, 'Room 1', 15), e2: ev(2, 'Room 2', 15), e3: ev(3, 'Room 3', 15) });
const FEED1 = snapOf({ e2: ev(2, 'Room 9', 15), e3: ev(3, 'Room 3', 15), e4: ev(4, 'Room 4', 15) }); // e1 gone, e2 moved, e4 new
// only en_projects changed, only under project index idx, every changed path matches re; other changed keys (extra) must match the allowed regex
const only = (r, idx, re, extra) => { const p = r.changed.find((x) => bare(x.key) === 'en_projects'); return !!p && p.paths.length > 0 && p.paths.every((q) => q.startsWith('[' + idx + '].') && re.test(q.slice(('[' + idx + '].').length))) && r.changed.every((x) => bare(x.key) === 'en_projects' || (extra && extra.test(bare(x.key)))); };
// every changed path is inside project idx's districtCalendar (order may change: the table sorts by date)
const onlyProj = (r, idx) => r.changed.length === 1 && bare(r.changed[0].key) === 'en_projects' && r.changed[0].paths.every((q) => q.startsWith('[' + idx + '].districtCalendar'));
// the events that were stored before are all still stored, byte-equal, and the list grew by n
const keptEqual = (r, idx, n) => { const b = evOf(r.before, idx).map((e) => JSON.stringify(e)), a = evOf(r.after, idx).map((e) => JSON.stringify(e)); return b.every((x) => a.includes(x)) && a.length - b.length === n; };
const noDiff = (r) => r.changed.length === 0;
const setIn = (S, sel, v) => S.page.evaluate((a) => { const e = document.querySelector(a.sel); e.value = a.v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, { sel, v });
const toast = (S) => S.page.evaluate(() => (document.getElementById('toastMsg') || {}).textContent || '');
const clearToast = (S) => S.page.evaluate(() => { const m = document.getElementById('toastMsg'); if (m) m.textContent = ''; });
const rowsOf = (S, pid) => S.page.evaluate((id) => [...document.querySelectorAll('#distcal-table-' + id + ' tbody tr')].map((tr) => [...tr.querySelectorAll('input.fi')].map((i) => i.value).concat([tr.querySelector('select').value])), pid);
const evOf = (d, i) => ((pick(d, 'en_projects') || [])[i].districtCalendar) || [];
const text = (S, sel) => S.page.evaluate((s) => document.querySelector(s).innerText.replace(/\s+/g, ' ').trim(), sel);
const textAll = (S, sel) => S.page.evaluate((s) => document.querySelector(s).textContent.replace(/\s+/g, ' ').trim(), sel); // includes closed <details>
async function tab(S, pid) { await openProject(S, pid); await S.page.click('.pdt[data-tab="district"]'); await sleep(700); }
async function view(S, name) { await S.page.evaluate((n) => sv(n, document.querySelector('.s-item[onclick*="\'' + n + '\'"]')), name); await sleep(300); }
async function main(base) {
  const S = await lib.openApp('s16', REPO, base);
  const P = S.page;
  let feed = { ok: true, snapshot: FEED0 }, feedCalls = [];
  await P.route('**/.netlify/functions/calendar-fetch', (route) => { // the mock of the feed function: no Google Calendar call is made
    feedCalls.push({ auth: route.request().headers().authorization, body: JSON.parse(route.request().postData() || '{}') });
    return route.fulfill({ status: feed.ok ? 200 : 502, contentType: 'application/json', body: JSON.stringify(feed) });
  });
  S.dialogs = []; S.dlgAnswer = 'accept';
  P.on('dialog', (d) => { S.dialogs.push(d.type() + ': ' + d.message()); return S.dlgAnswer === 'dismiss' ? d.dismiss() : d.accept(); });
  const token = (on) => P.evaluate((x) => { window.CH_AUTH.getToken = () => (x ? 'synthetic-token' : ''); }, on);
  try {
    P.setDefaultTimeout(10000);
    await S.restore(seed.buildBackup({ calendar: { today } }));
    await enter(S);
    console.log('LOAD');
    await S.takeWrites();
    let rec = await S.open('open project A district tab', () => { openDetail(900201); document.querySelector('.pdt[data-tab="district"]').click(); }, null, { waitMs: 900 });
    check(rec.ok, 'opening the Calendar tab of project A: no error, no data write, no error text (' + (rec.ok ? 'ok' : JSON.stringify(rec).slice(0, 200)) + ')');
    rec = await S.open('open project C district tab', () => { openDetail(900203); document.querySelector('.pdt[data-tab="district"]').click(); }, null, { waitMs: 900 });
    check(rec.ok && !('districtCalendar' in pick(await S.dump(), 'en_projects')[2]), 'opening the Calendar tab of project C (no manual-event field) writes nothing and adds no districtCalendar field');
        await tab(S, A);
    // ---- manual events ----
    console.log('MANUAL EVENTS');
    let r = await actDump(S, async () => { await P.locator('button[onclick^="distCalAddRow"]').click(); });
    let list = evOf(r.after, 0);
    check(only(r, 0, /^districtCalendar\[0\]/) && list.length === 1 && list[0].type === 'Holiday' && list[0].name === '' && (await rowsOf(S, A)).length === 1, 'Add Event: one blank Holiday row is added to project A only (' + short(r) + ')');
    const F = [['td:nth-child(4) input', 'name', 'Manual Game - Omega Room'], ['td:nth-child(1) input', 'date', today], ['td:nth-child(2) input', 'start', '18:00'], ['td:nth-child(3) input', 'end', '21:00'], ['td:nth-child(5) input', 'space', 'Omega Room']];
    for (const [sel, f, v] of F) {
      r = await actDump(S, async () => { await setIn(S, '#distcal-table-' + A + ' ' + sel, v); }, 700);
      check(only(r, 0, new RegExp('^districtCalendar\\[0\\]\\.' + f + '$'), SACT) && evOf(r.after, 0)[0][f] === v, 'ONE EDIT ' + f + ': only districtCalendar[0].' + f + ' changes to "' + v + '"' + (r.changed.length > 1 ? ' (and the actions store of project A, by design)' : ''));
    }
    r = await actDump(S, async () => { await setIn(S, '#distcal-table-' + A + ' td:nth-child(4) input', 'Manual Game - Omega Room'); });
    check(noDiff(r), 'NO-EDIT: a change event with the same value changes no stored key (the actions store exists after the first edit) (' + short(r) + ')');
    r = await actDump(S, async () => { await setIn(S, '#distcal-table-' + A + ' select', 'Break'); });
    check(only(r, 0, /^districtCalendar\[0\]\.type$/) && evOf(r.after, 0)[0].type === 'Break', 'ONE EDIT type: only districtCalendar[0].type changes to Break');
    const panel = await text(S, '#sact-panel-' + A);
    const mm = /(\d+) changes? to make in WebCTRL\. (\d+) events? w?e?r?e? ?checked: (\d+) covered, (\d+) to do/.exec(panel);
    check(!!mm && +mm[2] === 6 && +mm[4] === 5 && /Manual Game - Omega Room/.test(panel) && +mm[2] === +mm[3] + +mm[4], 'NUMBERS: the What needs to change card counts the manual event (6 events, 1 covered, 5 to do) and lists it (' + (mm ? mm[0] : panel.slice(0, 120)) + ')');
    const stored = evOf(await S.dump(), 0);
    await S.reload(); await enter(S); await tab(S, A);
    const rr = await rowsOf(S, A);
    check(rr.length === 1 && rr[0][0] === today && rr[0][1] === '18:00' && rr[0][2] === '21:00' && rr[0][3] === 'Manual Game - Omega Room' && rr[0][4] === 'Omega Room' && rr[0][5] === 'Break' && stored.length === 1, 'RELOAD: the edited row shows the stored values (' + rr[0].join(' | ') + ')');
    r = await actDump(S, async () => { await P.locator('button[onclick^="distCalToggleView"]').click(); await sleep(250); await P.locator('button[onclick^="distCalToggleView"]').click(); });
    check(noDiff(r) && r.writes.length === 0, 'the List/Calendar view toggle writes nothing');
    await P.locator('button[onclick^="distCalAddRow"]').click(); await sleep(400);
    r = await actDump(S, async () => { await P.locator('#distcal-table-' + A + ' button.btn-del').last().click(); }, 700);
    check(only(r, 0, /^districtCalendar\[1\]/, SACT) && evOf(r.after, 0).length === 1 && evOf(r.after, 0)[0].name === 'Manual Game - Omega Room', 'Remove: the new blank row is removed; the first event is byte-equal');
    // ---- import ----
    console.log('IMPORT');
    const thisYear = new Date().getFullYear(); // a date without a year gets the current year
    const TXT = 'August 5-7\nNew Teachers on Duty\nAugust 10\nNo Classes - Staff Day\nOctober 9\nEarly Release - Test Day\n';
    await P.locator('button[onclick^="distCalShowImport"]').click();
    await P.locator('#distcal-import-' + A + ' button:has-text("Paste Text")').click();
    await P.fill('#distcal-text-' + A, TXT);
    r = await actDump(S, async () => { await P.locator('button[onclick^="distCalRunParse"]').click(); });
    const owner = await P.evaluate((t) => dcExtractCalendarEvents(t), TXT); // the one parser
    const prev = await P.evaluate((id) => [...document.querySelectorAll('#distcal-preview-' + id + ' tbody tr')].map((tr) => [tr.querySelector('input[type=date]').value, tr.querySelector('input:not([type=date])').value, tr.querySelector('select').value]), A);
    check(noDiff(r) && r.writes.length === 0 && owner.length === 5 && prev.length === 5 && owner.every((e, i) => prev[i][0] === e.date && prev[i][1] === e.name && prev[i][2] === e.type), 'import preview: 5 events equal the parser result, nothing is stored yet');
    await P.evaluate((id) => { const tr = document.querySelectorAll('#distcal-preview-' + id + ' tbody tr'); const n = tr[3].querySelector('input:not([type=date])'); n.value = 'No Classes - Staff Day (edited)'; n.dispatchEvent(new Event('change', { bubbles: true })); tr[0].querySelector('button.btn-del').click(); }, A);
    check(/Approve & Save \(4\)/.test(await text(S, '#distcal-preview-' + A)) && (await P.evaluate((id) => document.querySelectorAll('#distcal-preview-' + id + ' tbody tr').length, A)) === 4, 'preview: deleting a row and editing a name works in the preview (4 left)');
    r = await actDump(S, async () => { await P.locator('#distcal-preview-' + A + ' button:has-text("Cancel")').click(); });
    check(noDiff(r) && (await text(S, '#distcal-preview-' + A)) === '' && /Import cancelled/.test(await toast(S)), 'preview Cancel: nothing stored, preview gone');
    await P.locator('button[onclick^="distCalShowImport"]').click();
    await P.locator('button[onclick^="distCalRunParse"]').click(); await sleep(200);
    await P.evaluate((id) => { const tr = document.querySelectorAll('#distcal-preview-' + id + ' tbody tr'); const n = tr[3].querySelector('input:not([type=date])'); n.value = 'No Classes - Staff Day (edited)'; n.dispatchEvent(new Event('change', { bubbles: true })); tr[0].querySelector('button.btn-del').click(); }, A);
    r = await actDump(S, async () => { await P.locator('#distcal-preview-' + A + ' button:has-text("Approve")').click(); });
    list = evOf(r.after, 0);
    const added = list.filter((e) => e.name !== 'Manual Game - Omega Room');
    const first = list.find((e) => e.name === 'Manual Game - Omega Room');
    check(onlyProj(r, 0) && keptEqual(r, 0, 4) && added.length === 4 && added.some((e) => e.name === 'No Classes - Staff Day (edited)' && e.date === thisYear + '-08-10') && !added.some((e) => e.name === 'New Teachers on Duty' && e.date === thisYear + '-08-05') && JSON.stringify(first) === JSON.stringify(evOf(r.before, 0)[0]) && /4 events imported/.test(await toast(S)), 'UNDO SCOPE: Approve adds exactly the 4 kept events (edited name kept, deleted row absent); the first event is byte-equal (' + short(r) + ', ' + list.length + ' stored, toast ' + await toast(S) + ')');
    await P.locator('button[onclick^="distCalShowImport"]').click();
    await P.locator('button[onclick^="distCalRunParse"]').click(); await sleep(200);
    r = await actDump(S, async () => { await P.locator('#distcal-preview-' + A + ' button:has-text("Approve")').click(); });
    list = evOf(r.after, 0);
    check(onlyProj(r, 0) && keptEqual(r, 0, 2) && list.length === 7 && list.some((e) => e.date === thisYear + '-08-05' && e.name === 'New Teachers on Duty') && /2 events imported/.test(await toast(S)), 'import again: events with the same date and name are skipped; only the 2 new events (the deleted row and the original name of the edited one) are added (' + short(r) + ', ' + list.length + ' stored, toast ' + await toast(S) + ')');
    await P.locator('button[onclick^="distCalShowImport"]').click();
    await P.locator('#distcal-import-' + A + ' button:has-text("URL")').click();
    const urlTry = async (v) => { await clearToast(S); await P.fill('#distcal-url-' + A, v); const b = S.blockedRequests.length; r = await actDump(S, async () => { await P.locator('button[onclick^="distCalLoadURL"]').click(); await sleep(400); }); return { t: await toast(S), blocked: S.blockedRequests.length - b }; };
    let u = await urlTry('');
    check(noDiff(r) && /Paste a URL first/.test(u.t) && u.blocked === 0, 'URL load with an empty address: message, no request, no write');
    u = await urlTry('calendar.example.test/c.pdf');
    check(noDiff(r) && /must start with https/.test(u.t) && u.blocked === 0, 'URL load with an address that has no https: message, no request, no write (' + u.t + ', ' + u.blocked + ')');
    u = await urlTry('https://calendar.example.test/c.pdf');
    check(noDiff(r) && r.writes.length === 0 && /Fetch failed/.test(await text(S, '#distcal-import-status-' + A)) && u.blocked <= 1, 'URL load of an address that cannot be read (blocked, no real call): "Fetch failed" shown, no write (' + short(r) + ', ' + (await text(S, '#distcal-import-status-' + A)) + ', ' + u.blocked + ')');
    await P.locator('#distcal-import-' + A + ' button:has-text("PDF Upload")').click();
    r = await actDump(S, async () => { await P.setInputFiles('#distcal-file-' + A, { name: 'synthetic.pdf', mimeType: 'application/pdf', buffer: Buffer.from('this is not a pdf') }); await sleep(1500); });
    const stat = await text(S, '#distcal-import-status-' + A);
    check(noDiff(r) && r.writes.length === 0 && !/^Reading: |Extracting text/.test(stat) && S.pageErrors.length === 0, 'PDF upload of a file that is not a PDF: no write, no page error, the status is not left on "' + stat.slice(0, 40) + '" (' + short(r) + ' ' + S.pageErrors.join(' ').slice(0, 100) + ')');
    // ---- Delete All ----
    console.log('DELETE ALL');
    const n0 = evOf(await S.dump(), 0).length;
    S.dlgAnswer = 'dismiss';
    r = await actDump(S, async () => { await P.locator('#distcal-delall-' + A).click(); });
    check(noDiff(r) && S.dialogs.some((d) => d.includes('delete all ' + n0 + ' calendar events')), 'UNDO SCOPE: Delete All with Cancel changes nothing; the question names the count (' + n0 + ')');
    S.dlgAnswer = 'accept';
    r = await actDump(S, async () => { await P.locator('#distcal-delall-' + A).click(); }, 800);
    check(only(r, 0, /^districtCalendar(\[\d+\])?$/, SACT) && evOf(r.after, 0).length === 0 && pick(r.after, 'en_projects').length === 3 && /No manual events/.test(await text(S, '#distcal-table-' + A)) && (await P.evaluate((id) => document.getElementById('distcal-delall-' + id).style.display, A)) === 'none', 'UNDO SCOPE: Delete All with Confirm empties only districtCalendar of project A; projects B and C are byte-equal; the button hides');
    const panel2 = await text(S, '#sact-panel-' + A);
    const m2 = /(\d+) changes? to make in WebCTRL\. (\d+) events? w?e?r?e? ?checked: (\d+) covered, (\d+) to do/.exec(panel2);
    check(!!m2 && +m2[2] === 5 && +m2[4] === 4 && !/Manual Game - Omega Room/.test(panel2), 'NUMBERS: after Delete All the What needs to change card no longer lists the deleted manual event (5 events, 4 to do) (' + (m2 ? m2[0] : panel2.slice(0, 100)) + ')');
    await clearToast(S);
    r = await actDump(S, async () => { await P.evaluate((id) => distCalDeleteAll(id), A); });
    check(noDiff(r) && /No calendar events to delete/.test(await toast(S)), 'Delete All with no events: message, no write');
    await S.reload(); await enter(S); await tab(S, A);
    check((await rowsOf(S, A)).length === 0 && evOf(await S.dump(), 0).length === 0, 'RELOAD: no manual event after Delete All');
    // ---- calendar feed (project B) ----
    console.log('CALENDAR FEED');
    await tab(S, B);
    const keysB = new RegExp('^en_cal_(cfg|snap|hist)_' + B + '$|^en_(sched_actions|bas_acthist)_' + B + '$');
    const onlyKeys = (r2, re) => r2.changed.length > 0 && r2.changed.every((x) => re.test(bare(x.key)));
    const msg = () => P.evaluate((id) => document.getElementById('pcal-msg-' + id).textContent, B);
    const save = (url, tz) => actDump(S, async () => { await P.evaluate((id) => { document.getElementById('pcal-url-' + id).closest('details').open = true; }, B); await P.fill('#pcal-url-' + B, url); if (tz) await P.selectOption('#pcal-tz-' + B, tz); await P.locator('#pcal-panel-' + B + ' button:has-text("Save")').click(); await sleep(900); }, 600);
    await token(true);
    r = await save('');
    check(noDiff(r) && /Enter the feed address first/.test(await msg()) && feedCalls.length === 0, 'Save with an empty address: message, no write, no feed call');
    r = await save('https://example.com/district');
    check(noDiff(r) && /not a Google Calendar feed/.test(await msg()) && feedCalls.length === 0, 'Save with a wrong address: message, no write, no feed call');
    r = await save(FEED_URL);
    const bd = r.after;
    const hist = pick(bd, 'en_cal_hist_' + B) || [];
    check(onlyKeys(r, keysB) && JSON.stringify(pick(bd, 'en_cal_cfg_' + B)) === JSON.stringify({ icsUrl: FEED_URL, timezone: 'America/Chicago' }) && JSON.stringify(pick(bd, 'en_cal_snap_' + B)) === JSON.stringify(FEED0) && feedCalls.length === 1 && feedCalls[0].auth === 'Bearer synthetic-token' && feedCalls[0].body.icsUrl === FEED_URL, 'Save and sync (first use): cfg, snap and history are stored; the stored copy equals the mock feed; one call with the token and the address (' + short(r) + ')');
    check(hist.length === 1 && hist[0].first && hist[0].counts.total === 3 && /Sync history \(1\)/.test(await textAll(S, '#pcal-panel-' + B)) && /First copy saved, 3 events/.test(await textAll(S, '#pcal-panel-' + B)), 'NUMBERS: the history shows "First copy saved, 3 events" = the 3 events of the stored copy');
    r = await save(FEED_URL);
    check(noDiff(r) && /Feed address saved/.test(await msg()) && feedCalls.length === 1, 'NO-EDIT: Save address with nothing changed: stored keys byte-equal, no new feed call');
    r = await save(FEED_URL, 'America/New_York');
    check(onlyKeys(r, /^en_cal_cfg_/) && r.changed[0].paths.join() === 'timezone' && feedCalls.length === 1, 'ONE EDIT: another time zone changes only cfg.timezone (' + short(r) + ')');
    feed = { ok: true, snapshot: FEED1 };
    r = await actDump(S, async () => { await P.locator('#pcal-sync-' + B).click(); await sleep(1000); }, 600);
    const h2 = pick(r.after, 'en_cal_hist_' + B) || [];
    check(onlyKeys(r, keysB) && JSON.stringify(pick(r.after, 'en_cal_snap_' + B)) === JSON.stringify(FEED1) && h2.length === 2 && h2[0].counts.added === 1 && h2[0].counts.removed === 1 && h2[0].counts.changed === 1 && h2[1].first, 'Sync now with a changed feed: the copy is replaced; the history record counts 1 new, 1 canceled, 1 changed (' + short(r) + ' ' + JSON.stringify(h2[0] && h2[0].counts) + ' ' + h2.length + ' ' + feedCalls.length + ')');
    check(/1 new, 1 canceled, 1 changed/.test(await textAll(S, '#pcal-panel-' + B)) && /Sync history \(2\)/.test(await textAll(S, '#pcal-panel-' + B)), 'NUMBERS: the history list shows "1 new, 1 canceled, 1 changed" and 2 records');
    r = await actDump(S, async () => { await P.locator('#pcal-sync-' + B).click(); await sleep(1000); }, 600);
    const h3 = pick(r.after, 'en_cal_hist_' + B) || [];
    check(onlyKeys(r, keysB) && h3.length === 3 && h3[0].counts.added + h3[0].counts.removed + h3[0].counts.changed === 0 && h3[0].counts.total === 3, 'Sync now with an unchanged feed: one more history record with 0 changes (' + short(r) + ')');
    feed = { ok: false, error: 'Synthetic feed error' };
    const calls = feedCalls.length;
    r = await actDump(S, async () => { await P.locator('#pcal-sync-' + B).click(); await sleep(900); });
    check(noDiff(r) && r.writes.length === 0 && feedCalls.length === calls + 1 && /Synthetic feed error/.test(await msg()) && (await P.evaluate((id) => document.getElementById('pcal-sync-' + id).disabled, B)) === false, 'Sync now when the feed fails: the message is shown, the saved copy is kept, no write, the button is usable again');
    await token(false);
    r = await actDump(S, async () => { await P.locator('#pcal-sync-' + B).click(); await sleep(500); });
    check(noDiff(r) && /Sign in first/.test(await msg()) && feedCalls.length === calls + 1, 'Sync now with no sign-in: "Sign in first" and no feed call');
    await S.reload(); await enter(S); await tab(S, B);
    const pn = await textAll(S, '#pcal-panel-' + B);
    check(/Sync history \(3\)/.test(pn) && (await P.evaluate((id) => document.getElementById('pcal-url-' + id).value, B)) === FEED_URL && (await P.evaluate((id) => document.getElementById('pcal-tz-' + id).value, B)) === 'America/New_York', 'RELOAD: the address, the time zone and the 3 history records are shown from storage');
    // ---- Drawings, Specs, WebCTRL ----
    console.log('DRAWINGS, SPECS, WEBCTRL');
    for (const n of ['drawings', 'specs', 'webctrl']) {
      rec = await S.open('open ' + n, (x) => sv(x, document.querySelector('.s-item[onclick*="\'' + x + '\'"]')), n, { waitMs: 400 });
      check(rec.ok, 'open the ' + n + ' view: no error, no data write, no error text');
    }
    const nb = S.blockedRequests.length;
    await view(S, 'drawings');
    check(/Upload a drawing PDF to analyze/.test(await text(S, '#dwgBox')), 'Drawings: the box starts with the upload hint');
    r = await actDump(S, async () => { await P.setInputFiles('#dwgInput', { name: 'synthetic-plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 synthetic') }); await sleep(900); });
    check(noDiff(r) && r.writes.length === 0 && (await text(S, '#dwgBox')).startsWith(NOFEED) && S.blockedRequests.length === nb, 'handleDrawingUpload: shows the fixed text "' + NOFEED + '...", sends no request, writes nothing');
    await view(S, 'specs');
    await P.evaluate(() => document.querySelectorAll('.schip.sel').forEach((b) => b.classList.remove('sel')));
    await clearToast(S);
    r = await actDump(S, async () => { await P.locator('button[onclick="writeSpec()"]').click(); await sleep(300); });
    check(noDiff(r) && /Select at least one system type/.test(await toast(S)) && /Select system types/.test(await text(S, '#specOut')), 'writeSpec with no system selected: message, output unchanged, no write');
    await P.locator('.schip[data-sys="VAV"]').click();
    await P.fill('#sp-proj', 'Synthetic Project');
    r = await actDump(S, async () => { await P.locator('button[onclick="writeSpec()"]').click(); await sleep(500); });
    check(noDiff(r) && r.writes.length === 0 && (await text(S, '#specOut')).startsWith(NOFEED) && S.blockedRequests.length === nb, 'writeSpec: fixed text, no request, no write');
    await P.locator('#view-specs button:has-text("Clear")').click();
    check((await text(S, '#specOut')) === '', 'Clear empties the specification box');
    await view(S, 'webctrl');
    const wc = [['guide', 'wc-g-q', 'wc-g-out', 'Enter a question', 'How does Occupied mode work?', 'Ask any WebCTRL'], ['diagnose', 'wc-d-logic', 'wc-d-out', 'Paste logic first', 'if a then b', 'Paste logic above'], ['write', 'wc-w-desc', 'wc-w-out', 'Describe the sequence', 'Start the fan at 7 AM', '']];
    for (const [mode, inp, out, empty, val, hint] of wc) {
      await P.evaluate((m) => setWCMode(m, document.getElementById('wcm-' + m)), mode);
      await clearToast(S);
      r = await actDump(S, async () => { await P.locator('#wc-' + mode + ' button.btn-em').click(); await sleep(250); });
      const o0 = await text(S, '#' + out);
      check(noDiff(r) && new RegExp(empty).test(await toast(S)) && (!hint || o0.startsWith(hint)), 'runWC ' + mode + ' with an empty input: "' + empty + '", output unchanged, no write');
      await P.fill('#' + inp, val);
      r = await actDump(S, async () => { await P.locator('#wc-' + mode + ' button.btn-em').click(); await sleep(500); });
      check(noDiff(r) && r.writes.length === 0 && (await text(S, '#' + out)).startsWith(NOFEED) && S.blockedRequests.length === nb, 'runWC ' + mode + ': fixed text, no request, no write');
    }
    check(S.blockedRequests.length === nb, 'drawings, specs and WebCTRL sent no request (' + (S.blockedRequests.length - nb) + ' blocked since they opened)');
    const errs = S.loadErrors.concat(S.errors, S.pageErrors).filter((e) => !/Content Security Policy|Fetch API cannot load/.test(e)); // the page's own CSP refuses the test URL: expected
    check(errs.length === 0, 'no console or page error in the run (' + errs.slice(0, 2).join(' | ') + ')');
  } finally { await S.close(); }
}
(async () => {
  const srv = await lib.startServer(REPO);
  try { await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {}); await main(srv.base); }
  catch (e) { st.failed++; console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e)); }
  finally { srv.close(); }
  console.log('[S16 calendars, drawings, specs, WebCTRL] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
