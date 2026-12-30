// tools/test-audit-comp-memo-row-2026-12-30.js: the Audit render memo of the compliance result (emAuditCompliance) is keyed by row id.
// Two row objects with ONE id (the audit score works on a consolidated copy of a plant row) must each get their own result, so the Audit pills,
// the Summary pills and the Audit Report give one score. SYNTHETIC rows only. Run: CH_TMP_ROOT=<scratch> node tools/test-audit-comp-memo-row-2026-12-30.js
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
(async () => {
  const ctx = await launchBrowser('audit-comp-memo-row');
  let fails = 0;
  const ok = (c, m) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
  const watchdog = setTimeout(() => { console.log('FAIL time limit'); process.exit(1); }, 120000); watchdog.unref();
  try {
    const page = await ctx.newPage();
    await page.route(/supabase|\.netlify|netlify\.app|localhost/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof emAuditCompliance === 'function' && typeof emWithComplianceMemo === 'function', null, { timeout: 30000 });
    const r = await page.evaluate(() => {
      const PID = '100200300';
      const mk = (id, pts) => ({ id, building: 'Synthetic Hall', location: '', equipName: 'AHU-1', equipType: 'AHU-1', category: 'ahu', subtype: '', points: Object.assign({}, pts), pointsRaw: Object.assign({}, pts) });
      const few = { 'Supply Air Temp': '55' };
      const many = { 'Supply Air Temp': '55', 'Return Air Temp': '72', 'Supply Fan Status': 'On', 'Supply Fan Speed': '60' };
      const first = mk('same-id', few), copy = mk('same-id', many);
      const freshCopy = emComputeCompliance(copy, {}, []);
      const freshFirst = emComputeCompliance(first, {}, []);
      let a, b, a2;
      emWithComplianceMemo(PID, () => {
        a = emAuditCompliance(first, PID, [], {});
        b = emAuditCompliance(copy, PID, [], {});
        a2 = emAuditCompliance(first, PID, [], {});
      });
      return { differ: freshCopy.totalMatched !== freshFirst.totalMatched, firstOk: a.totalMatched === freshFirst.totalMatched, copyOk: b.totalMatched === freshCopy.totalMatched, firstAgain: a2 === a, m: [freshFirst.totalMatched, freshCopy.totalMatched, b.totalMatched] };
    });
    ok(r.differ, 'the two synthetic rows score differently on their own: ' + JSON.stringify(r.m));
    ok(r.firstOk, 'first row: memo result equals the fresh result');
    ok(r.copyOk, 'second row object with the same id: its own result, not the first row result');
    ok(r.firstAgain, 'the same row object read again: the memo result is reused');
  } catch (e) { fails++; console.log('FAIL ' + e.message); } finally { await ctx.close(); }
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
