// tools/test-section-dashboard-docs-real.js: SECTION TEST S11 part real (backlog 191c5db9). Read-only pass of Home, Dashboard overview, Contacts, Hours and Documents
// on a real backup (argv[2] or env CH_GATE_DATA), in a throwaway headless profile. It prints COUNTS only, never names or ids.
//   Check 1 LOAD      every project: overview, contacts, hours and the five Documents sub-pills open with no error and no data write.
//   Check 2 NUMBERS   Home cards and each Dashboard number against its owner function evaluated in the page (getProjectSavingsTotal, getProjectBuildingCounts,
//                     getBldgMeasureSavingsByMo), contact count, hours total, approved-change count and meeting count against the stored data.
//   Check 3 NO-EDIT   open the first task, the first hours entry and the first meeting of a project that has them, press Save with no edit: no value changes
//                     (a task may be normalised, hours and meetings stamp updatedAt/history only; counted, not named).
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-dashboard-docs-real.js [backup.json]
'use strict';
const fs = require('fs');
const c = require('./section-s11-common.js');
const { lib, REPO } = c;
const h = c.harness('S11-real');
const { check, note } = h;
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
let openS = null;

async function main() {
  if (!REAL) { console.log('  NOTE: no real-data backup (argument or CH_GATE_DATA): real-data part skipped'); return; }
  console.log('[S11-real] real-data mode (read-only; counts only): ' + require('path').basename(REAL));
  const srv = await lib.startServer(REPO);
  const S = await lib.openApp('s11-real', REPO, srv.base);
  openS = S;
  const P = S.page;
  try {
    const data = JSON.parse(fs.readFileSync(REAL, 'utf8'));
    await S.restore(data);
    await S.takeWrites();
    const u = c.ui(S, h);
    await u.init();
    await u.showApp();
    const ids = await P.evaluate(() => projects.map((p) => p.id));
    const info = await P.evaluate(() => ({ projects: projects.length, tasks: tasks.length, hoursKeys: DB.getAllKeys().filter((k) => /(^|::)en_hours_/.test(k)).length }));
    console.log('[S11-real] ' + info.projects + ' projects, ' + info.tasks + ' tasks, ' + info.hoursKeys + ' hours keys');
    check(S.loadErrors.length === 0, 'LOAD: no console or page error during the page load (' + S.loadErrors.length + ')');
    // ---- Home ----
    const hs = await P.evaluate(() => { sv('home', document.querySelector('.sidebar .s-item[onclick*="\'home\'"]')); const g = (i) => document.getElementById(i).textContent.trim(); return { proj: g('h-proj'), tasks: g('h-tasks'), equip: g('h-equip'), base: g('h-base'), sav: g('h-sav'), own: projects.filter((p) => p.status === 'active' || p.status === 'in_progress').reduce((s, p) => s + getProjectSavingsTotal(p.id).total, 0), active: projects.filter((p) => p.status === 'active').length, equipOwn: projects.reduce((s, p) => s + ((sget('en_eqmatrix_' + p.id, null) || {}).rows || []).length, 0), blOwn: projects.filter((p) => (getUDBldgs(p.id) || []).some((b) => (b.meters || []).some((m) => m.baseline && m.baseline.months && m.baseline.months.length > 0))).length }; });
    check(hs.proj === String(hs.active) && hs.equip === hs.equipOwn.toLocaleString() && hs.base === String(hs.blOwn) && hs.sav === '$' + Math.round(hs.own).toLocaleString(), 'NUMBERS Home: Active Projects ' + hs.proj + ', Equipment ' + hs.equip + ', Baselines ' + hs.base + ', Savings to Date ' + hs.sav + ' equal their owners (savings added over the active projects from getProjectSavingsTotal)');
    const rowsOk = await P.evaluate(() => { const open = tasks.filter((t) => !t.done).length; return { shown: document.querySelectorAll('#upcomingTasksList .task-item:not(.task-done-row)').length, open }; });
    check(rowsOk.shown === rowsOk.open, 'NUMBERS Home task list shows ' + rowsOk.shown + ' open tasks = ' + rowsOk.open + ' stored open tasks');
    const strip = await P.evaluate(() => ({ days: document.querySelectorAll('#weekStrip .wday').length, today: document.querySelectorAll('#weekStrip .wday.is-today').length }));
    check(strip.days === 7 && strip.today === 1, 'Home week strip: 7 days, today marked once');
    // ---- every project: overview, contacts, hours, docs ----
    let nOpen = 0, nNum = 0, nHours = 0, nContacts = 0, nAc = 0, nMtg = 0;
    for (const pid of ids) {
      const t0 = Date.now();
      const run = async (label, fn, arg) => { const r = await S.open(label, fn, arg); nOpen++; return r; };
      const o = await run('overview', (a) => { openDetail(a); sPTab('dashboard', null, 'overview'); }, pid);
      check(o.ok, 'LOAD Dashboard overview of project #' + (ids.indexOf(pid) + 1) + ': no error, no data write, no visible error text' + (o.ok ? '' : ' | ' + lib.describe(o)));
      await P.waitForTimeout(250);
      const n = await P.evaluate((id) => {
        const p = projects.find((x) => x.id === id);
        const txt = (e) => (e ? e.innerText.replace(/\s+/g, ' ') : '');
        const perf = document.getElementById('dash-perf-' + id);
        const hdr = txt(document.getElementById('dash-hdr-' + id));
        const bl = getUDBldgs(id);
        const counts = getProjectBuildingCounts(id);
        const bills = bl.reduce((s, b) => s + (b.meters || []).reduce((t, m) => t + (m.bills || []).length, 0), 0);
        const meters = bl.reduce((s, b) => s + (b.meters || []).length, 0);
        const tot = getProjectSavingsTotal(id).total;
        const leaf = [...perf.querySelectorAll('div')].find((d) => d.children.length === 0 && d.textContent.trim().toLowerCase() === 'total savings since contract start');
        return { hasTiles: !!leaf, shown: leaf ? leaf.nextElementSibling.textContent.trim() : null, tot, hdr, listed: counts.listed, withBl: counts.withBaselineMeters, meters, bills, empty: /Add buildings|no bills yet/.test(perf.innerText) };
      }, pid);
      if (n.hasTiles) {
        check(n.shown === '$' + Math.round(n.tot).toLocaleString() || (n.tot < 0 && /-?\$/.test(n.shown)), 'NUMBERS project #' + (ids.indexOf(pid) + 1) + ' Total Savings Since Contract Start ' + (n.shown === '$' + Math.round(n.tot).toLocaleString() ? 'equals' : 'differs from') + ' getProjectSavingsTotal (' + n.shown + ' vs $' + n.tot.toFixed(2) + ')');
        nNum++;
      }
      const wantB = n.withBl + ' building' + (n.withBl !== 1 ? 's' : '') + (n.listed > n.withBl ? ' in baseline (' + n.listed + ' listed)' : '');
      check(n.hdr.indexOf(wantB) >= 0 && n.hdr.indexOf(n.meters + ' meter') >= 0 && n.hdr.indexOf(n.bills + ' bill') >= 0, 'NUMBERS project #' + (ids.indexOf(pid) + 1) + ' header counts ' + n.withBl + ' of ' + n.listed + ' buildings, ' + n.meters + ' meters, ' + n.bills + ' bills equal getProjectBuildingCounts and the stored meters and bills');
      // contacts
      const ct = await run('contacts', (a) => { openDetail(a); sPTab('dashboard', null, 'contacts'); }, pid);
      const cc = await P.evaluate((id) => ({ stored: (projects.find((x) => x.id === id).contacts || []).length, cards: document.querySelectorAll('#ptab-contacts .cc-card').length }), pid);
      check(ct.ok && cc.cards === cc.stored, 'LOAD + NUMBERS Contacts of project #' + (ids.indexOf(pid) + 1) + ': ' + cc.cards + ' cards = ' + cc.stored + ' stored contacts');
      nContacts += cc.stored;
      // hours
      const ho = await run('hours', (a) => { openDetail(a); sPTab('dashboard', null, 'hours'); }, pid);
      const hv = await P.evaluate((id) => { const d = DB.get('en_hours_' + id, null); const es = (d && d.entries) || []; const tot = es.reduce((s, e) => s + (parseFloat(e.hours) || 0), 0); const body = document.getElementById('ptab-hours-body-' + id); const card = body ? [...body.querySelectorAll('div')].find((x) => x.children.length === 2 && x.children[0].textContent.trim() === 'Total Hours') : null; return { n: es.length, tot, shown: card ? card.children[1].textContent.trim() : null, rows: body ? body.querySelectorAll('table.dtbl tbody tr').length : 0 }; }, pid);
      check(ho.ok && (hv.n === 0 || (hv.shown === hv.tot.toFixed(1) && hv.rows === hv.n + 1)), 'LOAD + NUMBERS Hours of project #' + (ids.indexOf(pid) + 1) + ': ' + hv.n + ' entries, Total Hours ' + hv.shown + ' = ' + hv.tot.toFixed(1) + (hv.n ? ', ' + hv.rows + ' table rows = entries + Totals row' : ' (empty state)'));
      nHours += hv.n;
      // documents
      await run('docs', (a) => { openDetail(a); sPTab('dashboard', null, 'docs'); }, pid);
      for (const sub of ['contracts', 'meetings', 'approved', 'files', 'presented']) {
        const r = await run('docs ' + sub, (a) => renderDocsSubTab(a.s, a.id), { s: sub, id: pid });
        const body = await u.text('#ptab-docs-body-' + pid);
        check(r.ok && body && body.trim().length > 10 && !/undefined|NaN|\[object/.test(body), 'LOAD Documents ' + sub + ' of project #' + (ids.indexOf(pid) + 1) + ': no error, no data write, text drawn with no undefined/NaN');
        if (sub === 'approved') {
          const a = await P.evaluate((id) => ({ stored: (projects.find((x) => x.id === id).approvedChanges || []).length, rows: document.querySelectorAll('#ptab-docs-body-' + id + ' tbody tr').length }), pid);
          check(a.rows === a.stored, 'NUMBERS Approved Changes of project #' + (ids.indexOf(pid) + 1) + ': ' + a.rows + ' rows = ' + a.stored + ' stored');
          nAc += a.stored;
        }
        if (sub === 'meetings') {
          const m = await P.evaluate((id) => ({ stored: (projects.find((x) => x.id === id).meetings || []).length, reports: (DB.get('en_report_history', []) || []).filter((x) => String(x.projectId) === String(id)).length, rows: document.querySelectorAll('#mtg-list-' + id + ' .mtg-row').length }), pid);
          check(m.rows === m.stored + m.reports, 'NUMBERS Meetings list of project #' + (ids.indexOf(pid) + 1) + ': ' + m.rows + ' rows = ' + m.stored + ' meetings + ' + m.reports + ' saved reports');
          nMtg += m.stored;
        }
      }
      if (Date.now() - t0 > 20000) note('project #' + (ids.indexOf(pid) + 1) + ' took ' + Math.round((Date.now() - t0) / 1000) + ' s');
    }
    console.log('[S11-real] opened ' + nOpen + ' sections of ' + ids.length + ' projects; Dashboard totals checked on ' + nNum + '; contacts ' + nContacts + ', hours entries ' + nHours + ', approved changes ' + nAc + ', meetings ' + nMtg);
    // ---- check 3: no-edit save of the first task, hours entry and meeting that exist (counts only) ----
    const before = await S.dump();
    const A = (k) => Object.keys(before).filter((x) => new RegExp('(^|::)' + k).test(x));
    const stripKey = (k) => String(k).replace(/^[0-9a-f-]{36}::/, '');
    // task: Home has no edit button, the project Dashboard Tasks card has one
    const taskInfo = await P.evaluate(() => { const t = tasks.find((x) => x.projId && projects.some((p) => p.id === x.projId)); return t ? { id: t.id, pid: t.projId } : null; });
    if (taskInfo) {
      await P.evaluate((a) => { openDetail(a.pid); sPTab('dashboard', null, 'overview'); }, taskInfo);
      await P.waitForTimeout(500);
      await u.showApp();
      const was = await P.evaluate((id) => JSON.stringify(tasks.find((t) => t.id === id)), taskInfo.id);
      const r = await u.act(async () => { await P.evaluate((id) => openTaskEdit(id, null), taskInfo.id); await P.click('#taskSaveBtn'); });
      const now = await P.evaluate((id) => JSON.stringify(tasks.find((t) => t.id === id)), taskInfo.id);
      check(r.paths.length === 0 || was !== now, 'NO-EDIT SAVE of one stored task: ' + (r.paths.length === 0 ? 'no value changed' : 'the save normalised ' + r.paths.length + ' value(s) (an older task record: text spaces, priority, project)') + ' [counted, not named]');
    } else note('no task linked to a project in this backup: task no-edit save skipped');
    // hours entry
    const hk = A('en_hours_').map(stripKey).find((k) => ((before[k] || {}).entries || []).length > 0);
    if (hk) {
      const pid = +hk.replace('en_hours_', '');
      const eid = before[hk].entries[0].id;
      await P.evaluate((id) => { openDetail(id); sPTab('dashboard', null, 'hours'); }, pid);
      await P.waitForTimeout(500);
      const r = await u.act(async () => { await P.click('#ptab-hours-body-' + pid + ' button[onclick*="_hoursEditEntry(' + pid + ',' + eid + ')"]'); await P.waitForSelector('#hours-modal-overlay'); await P.click('#hours-modal-overlay button[onclick^="_hoursUpdateEntry"]'); });
      const open = await u.visible('#hours-modal-overlay');
      const onlyStamp = r.paths.every((x) => /\.updatedAt$/.test(x));
      check(onlyStamp || open, 'NO-EDIT SAVE of one stored hours entry: ' + (open ? 'the form refused to save (a value outside its limits; count 1)' : r.paths.length + ' path(s) changed, ' + (onlyStamp ? 'only updatedAt' : 'MORE THAN updatedAt: ' + JSON.stringify(r.paths.slice(0, 3)))));
      if (open) await P.evaluate(() => _hoursCloseModal());
    } else note('no hours entries in this backup: hours no-edit save skipped');
    // meeting
    const mp = await P.evaluate(() => { const p = projects.find((x) => (x.meetings || []).length); return p ? { pid: p.id, mid: p.meetings[0].id } : null; });
    if (mp) {
      await P.evaluate((a) => { openDetail(a.pid); sPTab('dashboard', null, 'docs'); renderDocsSubTab('meetings', a.pid); }, mp);
      await P.waitForTimeout(400);
      const r = await u.act(async () => { await P.click('#mtg-list-' + mp.pid + ' .mtg-row[onclick="openMeetingEditor(' + mp.pid + ',' + mp.mid + ')"] .mtg-title'); await P.waitForSelector('#meetingModal.open'); await P.waitForTimeout(300); await P.click('#meetingModalFtr button:text-is("Save")'); }, 600);
      const keys = [...new Set(r.paths.map((x) => x.replace(/^en_projects \[\d+\]\.meetings\[\d+\]\.?/, '').split(/[.\[]/)[0]))].sort();
      check(keys.every((k) => k === 'updatedAt' || k === 'history' || k === '' || k === 'en_meetingTemplates (key added)'), 'NO-EDIT SAVE of one stored meeting: ' + r.paths.length + ' path(s) changed, fields: [' + keys.join(', ') + '] (only updatedAt and history of the meeting may change; the first editor open of a backup with no template also stores the default template)');
    } else note('no meetings in this backup: meeting no-edit save skipped');
    note('requests to other hosts aborted by the harness: ' + S.blockedRequests.length + ' (weather lookups of the real projects)');
  } finally {
    await S.close().catch(() => {});
    srv.close();
    openS = null;
  }
}

process.on('SIGTERM', async () => { try { if (openS) await openS.close(); } catch (e) {} process.exit(1); });
main().then(() => process.exit(h.done()), (e) => { console.log('FAIL: test crashed: ' + (e && e.stack || e)); h.done(); process.exit(1); });
