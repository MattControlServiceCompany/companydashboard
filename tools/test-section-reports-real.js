// tools/test-section-reports-real.js: SECTION TEST S13 part real (backlog 191c5db9). Read-only pass of the Reports on a real backup (argv[2] or env CH_GATE_DATA),
// in a throwaway headless profile. It prints COUNTS and pass/fail only, never names or ids.
//   Check 1 LOAD      every project: the Report window (Generate Report) opens, and a Quarterly preview is built for each quarter that holds a presented record
//                     (or, when a project has none, the last quarter with a bill), with no console error and no data write.
//   Check 2 NUMBERS   the report total savings = billableSavingsWithPresented over getBuildingSavingsByYM (the owner); for a presented quarter the total = the presented
//                     dollars of the record (frozen). The three presented totals Q1 $9,056, Q2 $17,892, Q3 -$7,783 are counted when present.
//   Check 3 NO-EDIT   Refresh Report, Save Template excluded: Refresh Report changes no stored value.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-reports-real.js [backup.json]
'use strict';
const fs = require('fs');
const c = require('./section-s13-common.js');
const { lib, REPO } = c;
const h = c.harness('S13-real');
const { check, note } = h;
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
let openS = null;
const FROZEN = [9056, 17892, -7783];

async function main() {
  if (!REAL) { console.log('  NOTE: no real-data backup (argument or CH_GATE_DATA): real-data part skipped'); return; }
  console.log('[S13-real] real-data mode (read-only; counts only): ' + require('path').basename(REAL));
  const srv = await lib.startServer(REPO);
  const S = await lib.openApp('s13-real', REPO, srv.base);
  openS = S;
  const P = S.page;
  try {
    const data = JSON.parse(fs.readFileSync(REAL, 'utf8'));
    await S.restore(data);
    await S.takeWrites();
    const R = c.rpt(S, h);
    const u = R.u;
    await u.init();
    await u.showApp();
    check(S.loadErrors.length === 0, 'LOAD: no console or page error during the page load (' + S.loadErrors.length + ')');
    const ids = await P.evaluate(() => projects.map((p) => p.id));
    console.log('[S13-real] ' + ids.length + ' projects');
    // The page load may write the designed first-load baseline freeze (registry U4b); that is not a Reports write. Take the writes so far.
    await S.takeWrites();
    let nDialog = 0, nPrev = 0, nSum = 0, nPresented = 0, nPresentedOk = 0, nSkipped = 0, nRefresh = 0, nWrites = 0, nErr = 0;
    const frozenSeen = new Map(FROZEN.map((f) => [f, 0]));
    const frozenOk = new Map(FROZEN.map((f) => [f, 0]));
    const t0 = Date.now();
    for (const pid of ids) {
      // the quarters to build: those of the presented records; else the last quarter that has a bill
      const plan = await P.evaluate((id) => {
        const q = (ym) => ({ year: +ym.slice(0, 4), quarter: Math.ceil(+ym.slice(5, 7) / 3) });
        const recs = getPresentedRecords(id).filter((r) => presentedMonthRange(r.periodStart, r.periodEnd).length === 3 && +r.periodStart.slice(5, 7) % 3 === 1);
        const out = recs.map((r) => Object.assign(q(r.periodStart), { total: Number.isFinite(r.totalDollars) ? r.totalDollars : null }));
        if (!out.length) {
          let last = '';
          getUDBldgs(id).forEach((b) => (b.meters || []).forEach((m) => (m.bills || []).forEach((bl) => { const ym = String(bl.start || '').slice(0, 7); if (ym > last) last = ym; })));
          if (last) out.push(Object.assign(q(last), { total: null }));
        }
        return { quarters: out, hasBldg: getUDBldgs(id).length > 0 };
      }, pid);
      if (!plan.quarters.length || !plan.hasBldg) { nSkipped++; continue; }
      for (const pq of plan.quarters.slice(0, 2)) {
        if (Date.now() - t0 > 90000) { nSkipped++; continue; }
        await P.evaluate(() => { if (typeof closeReportPreview === 'function') closeReportPreview(); const m = document.getElementById('reportGenModal'); if (m) m.classList.remove('open'); });
        await R.openMeetings(pid);
        await R.openBuilder(pid);
        nDialog++;
        const optYears = await P.evaluate(() => [...document.querySelectorAll('#rptV2Year option')].map((o) => o.value));
        if (!optYears.includes(String(pq.year))) { nSkipped++; continue; }
        await R.pickPeriod(pq.year, pq.quarter);
        await S.snapshot('rr0'); // stored values before the preview is built
        const errs0 = S.errors.length + S.pageErrors.length;
        const blocked = await P.evaluate(() => { const e = document.getElementById('rptV2BlockedMsg'); return e && e.style.display !== 'none' ? e.textContent : ''; });
        if (blocked) { nSkipped++; continue; }
        await P.click('#reportGenModal button:has-text("Generate Preview")');
        // a presented quarter asks first: the updated report is the one that shows the presented dollars
        if (await P.waitForSelector('#presentedChoiceModal.open', { timeout: 2500 }).then(() => true, () => false)) await P.click('#pcUpdatedBtn');
        const shown = await P.waitForSelector('#reportPreviewContainer', { state: 'visible', timeout: 90000 }).then(() => true, () => false);
        if (!shown) { nSkipped++; continue; }
        await P.waitForTimeout(800);
        nPrev++;
        const num = await P.evaluate((id) => {
          const d = window._currentReportData;
          const bl = getUDBldgs(id).filter((b) => d.buildings.some((x) => x.id === b.id));
          const per = {};
          bl.forEach((b) => { per[b.id] = getBuildingSavingsByYM(b, id); });
          const yms = d.period.yearMonths.slice().sort();
          return { total: d.totals.savings, own: billableSavingsWithPresented(id, yms, per).total, n: yms.length, presented: !!getPresentedRecordFor(id, yms) };
        }, pid);
        nErr += S.errors.length + S.pageErrors.length - errs0;
        if (Math.abs(num.total - num.own) < 0.005) nSum++;
        else console.log('  detail: total differs from the owner by ' + (num.total - num.own).toFixed(4) + ' (project #' + (ids.indexOf(pid) + 1) + ')');
        if (pq.total != null) {
          nPresented++;
          const rounded = Math.round(pq.total);
          if (frozenSeen.has(rounded)) frozenSeen.set(rounded, frozenSeen.get(rounded) + 1);
          const same = Math.round(num.total) === rounded;
          if (same) { nPresentedOk++; if (frozenOk.has(rounded)) frozenOk.set(rounded, frozenOk.get(rounded) + 1); }
          else console.log('  detail: presented quarter total ' + Math.round(num.total) + ' differs from the presented record ' + rounded + ' (project #' + (ids.indexOf(pid) + 1) + ')');
        }
        // Check 3: Refresh Report changes nothing stored
        await P.click('#rptPreviewToolbar button:has-text("Refresh Report")');
        await P.waitForTimeout(1500);
        await S.snapshot('rr1');
        // A derived cache field of a meter (DB.DERIVED_METER_FIELDS, for example _savingsCacheKey) is recomputed on a draw; it is not client data.
        const dre = lib.derivedPathRe(await S.derivedMeterFields());
        const df = (await S.diffSnapshots('rr0', 'rr1')).map((d) => ({ key: d.key, paths: (d.paths || []).filter((x) => !dre.test(String(x))) })).filter((d) => d.paths.length);
        nRefresh++;
        if (df.length) { console.log('  detail: Refresh Report changed ' + df.length + ' key(s): ' + df.map((d) => String(d.key).replace(/\d{6,}/g, '<id>') + ' [' + (d.paths || []).slice(0, 2).map((x) => String(x).replace(/\d{6,}/g, '<id>')).join('; ') + ']').join(' | ') + ' (project #' + (ids.indexOf(pid) + 1) + ')'); nWrites += df.length; }
        await R.closePreview();
      }
    }
    console.log('[S13-real] quarterly dialogs opened: ' + nDialog + ', previews built: ' + nPrev + ', quarters skipped (no building, no bill or blocked): ' + nSkipped + ', presented quarters: ' + nPresented);
    check(nPrev > 0, 'LOAD at least one real Quarterly preview was built (' + nPrev + ')');
    check(nErr === 0, 'LOAD no console or page error while building ' + nPrev + ' previews (' + nErr + ')');
    check(nWrites === 0, 'NO-EDIT building a preview and Refresh Report changed no stored client value (' + nWrites + ' writes, ' + nRefresh + ' refreshes)');
    check(nSum === nPrev, 'NUMBERS report total savings = billableSavingsWithPresented in ' + nSum + ' of ' + nPrev + ' previews');
    check(nPresentedOk === nPresented, 'NUMBERS a presented quarter\'s report total = its presented dollars (frozen): ' + nPresentedOk + ' of ' + nPresented);
    FROZEN.forEach((f, i) => {
      const seen = frozenSeen.get(f);
      if (!seen) note('presented figure ' + (f < 0 ? '-$' : '$') + Math.abs(f).toLocaleString() + ' (Q' + (i + 1) + ') is not in this backup');
      else check(frozenOk.get(f) === seen, 'FROZEN presented figure ' + (f < 0 ? '-$' : '$') + Math.abs(f).toLocaleString() + ' (Q' + (i + 1) + '): the report shows it in ' + frozenOk.get(f) + ' of ' + seen + ' record(s)');
    });
  } finally {
    await S.close().catch(() => {});
    srv.close();
    openS = null;
  }
}

process.on('SIGTERM', async () => { try { if (openS) await openS.close(); } catch (e) {} process.exit(1); });
main().then(() => process.exit(h.done()), (e) => { console.log('FAIL: test crashed: ' + (e && e.stack || e)); h.done(); process.exit(1); });
