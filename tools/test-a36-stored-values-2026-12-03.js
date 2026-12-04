// tools/test-a36-stored-values-2026-12-03.js - the report prints only what the stored data proves (rules 3, 4, 5 and the Service Proposal path of rule 1).
// SYNTHETIC rows only, headless bundled Chromium. Run: CH_TMP_ROOT=<scratch> node tools/test-a36-stored-values-2026-12-03.js
'use strict';
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
const src = fs.readFileSync(path.join(ROOT, 'app', 'report-engine.js'), 'utf8');
// Rule 4: no weekday label over a one-day schedule file.
ok(!/'Mon–Fri ' \+\s*\(_detailedReview/.test(src), "rule 4: the existing schedule cell prints no 'Mon–Fri' label over a one-day schedule file");
// Rule 1 (Service Proposal): the report engine reads the compliance of a unit in one place only (a36ScoreBuilding), so the proposal, the pricing and the agreement
// read the same checked result.
const direct = (src.match(/emComputeCompliance\(/g) || []).length;
ok(direct === 1, 'rule 1: the report engine calls emComputeCompliance in one place only (' + direct + ')');
ok(!/\bcons(equence)?: '/.test(src.slice(src.indexOf('var A36_DET_OVERRIDE = ['), src.indexOf('var A36_DET_OVERRIDE_KEYS'))), 'rule 2: the override table holds no consequence text');
ok(!/Cuts /.test(src.replace(/limited = true cuts the run/, '')), 'ruling 3: no "Cuts ... energy" text in the report engine');
(async () => {
  const ctx = await launchBrowser('a36-stored-values');
  try {
    const page = await ctx.newPage();
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof collectASHRAE36Data === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const out = await page.evaluate(async () => {
      const sched = (txt) => ({ existingSchedule: { rawText: txt } });
      const runs = {
        zeroToZero: _a36DetRunsAllDay(sched('Occupied from 12:00 AM to 12:00 AM')),
        toEleven59: _a36DetRunsAllDay(sched('Occupied from 12:00 AM to 11:59 PM')),
        normal: _a36DetRunsAllDay(sched('Unoccupied from 12:00 AM to 8:00 AM\nOccupied from 8:00 AM to 8:00 PM\nUnoccupied from 8:00 PM to 12:00 AM')),
        unoccupiedAllDay: _a36DetRunsAllDay(sched('Unoccupied from 12:00 AM to 12:00 AM')),
        evening: _a36DetRunsAllDay(sched('Occupied from 12:00 AM to 9:00 AM\nUnoccupied from 9:00 AM to 8:00 PM\nOccupied from 8:00 PM to 12:00 AM')),
        noSchedule: _a36DetRunsAllDay({ equipName: 'X' }),
      };
      // Rule 3: a terminal unit marked not applicable for CO2, or with a "not applicable" sequence, is still counted when it has no CO2 point.
      const eqNa = { category: 'vav', compliance: { missingPoints: [], naPoints: [{ categoryKey: 'co2' }] }, seqReadiness: { vav_dcv: { status: 'na' } } };
      const eqMiss = { category: 'vav', compliance: { missingPoints: [{ categoryKey: 'co2' }], naPoints: [] }, seqReadiness: {} };
      const eqHave = { category: 'vav', compliance: { missingPoints: [], naPoints: [] }, seqReadiness: {} };
      const terminals = [eqNa, eqMiss, eqHave];
      const lacks = terminals.filter((e) => _a36DetUnitMissing(e, 'co2_zone_standalone').length).length;
      const counted = terminals.filter((e) => _a36DcvUnitKind(e) === 'zone').length;
      // Rule 5: the occupied heating setpoint is the stored Occupied Heating Setpoint, never the Heating Set Point Limit.
      const PID = 900003;
      const mk = (id, htg, cool) => ({
        id, building: 'Delta Library', category: 'fcu', equipName: 'VRF-' + id, location: '', controllerType: 'Sample Controller',
        points: {}, pointsRaw: {
          'Occupied Heating Setpoint ANO': htg + '.0', 'Heating Set Point Limit ANO': '71.0',
          'Occupied Cooling Setpoint ANO': cool + '.0', 'Cooling Set Point Limit ANO': '69.0',
        },
      });
      const rows = [mk('a', 68, 72), mk('b', 68, 74), mk('c', 64, 72)];
      const sp = rows.map((r) => {
        const res = emComputeSetpointCompliance(r, {}, {}, {});
        const get = (k) => (res.results.find((x) => x.checkKey === k) || {}).actualValue;
        return { heat: get('occHeat'), cool: get('occCool') };
      });
      return { runs, lacks, counted, sp };
    });
    ok(out.runs.zeroToZero && out.runs.toEleven59, 'ruling 4: a stored schedule of 12:00 AM to 12:00 AM or to 11:59 PM runs around the clock');
    ok(!out.runs.normal && !out.runs.unoccupiedAllDay && !out.runs.evening && !out.runs.noSchedule, 'ruling 4: a normal, an unoccupied, an evening-only or a missing stored schedule never runs around the clock (' + JSON.stringify(out.runs) + ')');
    ok(out.lacks === 2 && out.counted === 3, 'rule 3: the count is all terminals without a CO2 point (2 of 3), with no hidden exclusion (lacks ' + out.lacks + ' of ' + out.counted + ')');
    ok(out.sp.every((s) => (s.heat === 68 || s.heat === 64)), 'rule 5: the occupied heating setpoint is the stored Occupied Heating Setpoint, not the limit of 71 (' + JSON.stringify(out.sp) + ')');
  } finally {
    await ctx.close();
  }
  console.log(fails ? '\n' + fails + ' FAILED' : '\nAll passed');
  process.exit(fails ? 1 : 0);
})();
