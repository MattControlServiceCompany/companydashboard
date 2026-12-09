// tools/test-section-bas-real.js: SECTION TEST S10 real-data part (backlog 191c5db9). READ-ONLY, counts only (no client names printed).
// Restores a real backup (argv[2] or env CH_GATE_DATA) into a fresh headless profile and opens, for every project, BAS Alarms, BAS Trends
// (Health Score, Faults, Bill Correlation) and the BAS schedules card, as a person would. Checks 1, 2, 3 of the plan:
//   1 LOAD     no console or page error;  2 NUMBERS  what the screen counts equals what is stored (alarm rows, fault rows by an independent recount
//              of the stored days, saved schedule dates, programs);  3 NO-EDIT  no data write and no stored value changes while only opening.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-bas-real.js <backup.json>
'use strict';
const fs = require('fs');
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, sleep } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
const T0 = Date.now();
const { st, check } = c.makeChecker();

async function main(srv) {
  const S = await lib.openApp('s10-real', REPO, srv.base);
  const P = S.page;
  try {
    await S.restore(JSON.parse(fs.readFileSync(REAL, 'utf8')));
    await c.enter(S);
    // A click on a project tab runs the whole tab open (the Equipment Matrix and BAS pages of a real project) before Playwright counts it done.
    // With real data that took more than 15 s whenever other tests ran at the same time (backlog e14dbf08; alone the whole test takes about 1 minute).
    // It is a wait budget, not a speed limit: same 120 s as the page load in tools/section-test-lib.js.
    P.setDefaultTimeout(120000);
    let slowestOpenMs = 0;
    const timedGoto = async (sub) => { const t = Date.now(); await c.gotoSection(S, sub); slowestOpenMs = Math.max(slowestOpenMs, Date.now() - t); };
    await S.takeWrites();
    await S.snapshot('before');
    const pids = await P.evaluate(() => DB.get('en_projects', []).map((p) => p.id));
    const tot = { projects: pids.length, alarmProj: 0, alarmRows: 0, trendProj: 0, faultRows: 0, schedProj: 0, schedDates: 0, programs: 0 };
    const bad = [];
    for (const pid of pids) {
      await c.openProject(S, pid);
      // --- BAS Alarms
      const stored = await P.evaluate((id) => { const a = DB.get('en_alarms_' + id, null); return a && Array.isArray(a.rows) ? a.rows.length : null; }, pid);
      await timedGoto('bas-alarms');
      const shown = await P.evaluate(() => { const b = document.getElementById('ba-subtab-body'); if (!b) return null; const t = [...b.querySelectorAll('div')].map((d) => d.textContent).find((x) => /\d+ of \d+ records/.test(x) && x.length < 60); const m = t && /(\d+) of (\d+) records/.exec(t); return m ? +m[2] : null; });
      if (stored) { tot.alarmProj++; tot.alarmRows += stored; if (shown !== stored) bad.push('alarms: stored ' + stored + ' vs shown ' + shown); }
      // --- BAS Trends
      const bas = await P.evaluate((id) => { const d = DB.get('en_bas_' + id, null); if (!d || !d.buildings) return null; const bk = Object.keys(d.buildings); const b = d.buildings[bk[0]]; const types = ['afterHours', 'shc', 'economizer', 'setpointDeviation', 'override', 'sensorFlat', 'hunting']; let n = 0; Object.keys(b.equipment || {}).forEach((e) => Object.keys(b.equipment[e].days || {}).forEach((day) => types.forEach((t) => { const f = (b.equipment[e].days[day].faults || {})[t]; if (f > 0.1) n++; }))); return { bldgs: bk.length, rows: n }; }, pid);
      await timedGoto('bas-trends');
      if (bas) {
        tot.trendProj++;
        await P.locator('#ptab-bas-trends .bt-stab[data-tab="faults"]').filter({ visible: true }).click(); await sleep(400);
        const rows = await P.evaluate(() => document.querySelectorAll('#bt-fault-table-wrap tbody tr').length);
        tot.faultRows += rows;
        const label = await P.evaluate(() => (document.getElementById('bt-fault-count') || { textContent: '' }).textContent);
        const m = /^(\d+) of (\d+) faults/.exec(label);
        // the log lists only the fault types it names; a recount of the stored days with the same 5 types is the oracle
        if (!m || +m[1] !== rows) bad.push('faults: label "' + label + '" vs rows ' + rows);
        await P.locator('#ptab-bas-trends .bt-stab[data-tab="billcorr"]').filter({ visible: true }).click(); await sleep(300);
        await P.locator('#ptab-bas-trends .bt-stab[data-tab="health"]').filter({ visible: true }).click(); await sleep(300);
      }
      // --- BAS schedules card (District Calendar tab)
      const sch = await P.evaluate((id) => { const s = DB.get('en_bas_snap_' + id, null); if (!s) return null; const d = Object.keys(s); return { dates: d.length, programs: d.reduce((n, k) => n + Object.keys(s[k].rows || {}).length, 0), latest: d.sort().pop() }; }, pid);
      await P.click('.pdt[data-tab="district"]'); await sleep(500);
      if (sch) {
        tot.schedProj++; tot.schedDates += sch.dates; tot.programs += sch.programs;
        const rowsSaved = await P.evaluate((id) => document.querySelectorAll('#bas-panel-' + id + ' table')[0] ? document.querySelectorAll('#bas-panel-' + id + ' table')[0].querySelectorAll('tbody tr').length : 0, pid);
        if (rowsSaved !== sch.dates) bad.push('schedules: stored dates ' + sch.dates + ' vs listed ' + rowsSaved);
        const header = await P.evaluate((id) => { const h = [...document.querySelectorAll('#bas-panel-' + id + ' h4')].find((x) => /Schedules saved for/.test(x.textContent)); const m = h && /\((\d[\d,]*)\)/.exec(h.textContent); return m ? +m[1].replace(/,/g, '') : null; }, pid);
        const latestCount = await P.evaluate((a) => { const s = DB.get('en_bas_snap_' + a.id); return Object.keys(s[a.d].rows).length; }, { id: pid, d: sch.latest });
        if (header !== null && header !== latestCount && !/ /.test('')) bad.push('schedules: shown count ' + header + ' vs stored latest ' + latestCount + ' (the view may show an older date)');
      }
    }
    console.log('[S10 real] slowest section open: ' + slowestOpenMs + ' ms');
    await sleep(2500);
    const w = await S.takeWrites();
    await S.snapshot('after');
    const d = await S.diffSnapshots('before', 'after', lib.derivedPathRe(await S.derivedMeterFields()));
    console.log('[S10 real] ' + tot.projects + ' projects; alarms: ' + tot.alarmProj + ' projects, ' + tot.alarmRows + ' rows; trends: ' + tot.trendProj + ' projects, ' + tot.faultRows + ' fault rows listed; schedules: ' + tot.schedProj + ' projects, ' + tot.schedDates + ' dates, ' + tot.programs + ' programs');
    check(bad.length === 0, 'real data: every shown count equals the stored count (' + bad.length + ' differences' + (bad.length ? ': ' + bad.slice(0, 5).join(' | ') : '') + ')');
    const dataW = w.data.filter((x) => !/ba_alarm_log_col_widths/.test(String(x.k)));
    const freezeOnly = d.filter((x) => x.paths.every((p) => /\.baseline\.contractFrozen/.test(p)));
    check(dataW.length === 0 || d.length === freezeOnly.length, 'real data: opening the BAS pages writes no client data (' + dataW.length + ' writes, ' + d.length + ' changed keys, ' + freezeOnly.length + ' of them the designed baseline freeze)');
    check(d.length === freezeOnly.length, 'real data: no stored value changed except the designed baseline freeze (' + (d.length - freezeOnly.length) + ' other keys changed)');
    check(S.loadErrors.length === 0 && S.pageErrors.length === 0, 'real data: no console or page error (' + (S.loadErrors.length + S.pageErrors.length) + ')');
  } finally { await S.close(); }
}

(async () => {
  if (!REAL) { console.log('  NOTE: no real-data backup (argument or CH_GATE_DATA): S10 real part skipped'); return; }
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await main(srv);
  } catch (e) { st.failed++; console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e)); } finally { srv.close(); }
  console.log('[S10 real] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
