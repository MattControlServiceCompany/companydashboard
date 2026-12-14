// tools/test-co2-exempt-count-2026-12-04.js - the CO2 sentence "N of M ... lack the CO2 sensor point" is true when some units serve exempt rooms (2026-12-04).
// r4 trace 2026-12-09: the exempt units are named by the room part of their program names (no claim about a room type).
// Cause it guards against: a unit that serves a room type the audit exempts from a CO2 sensor (restroom) was left out of N but stayed in M, so "N of M lack" said
// the other units have the sensor. Now the base of the count leaves the exempt unit out, the sentence counts against the whole group and the note after it
// says what the other units are (_a36DetDcvBase, _a36DetDcvNote, one owner _a36DetUnitCo2Exempt). SYNTHETIC data only.
// Run: CH_TMP_ROOT=<scratch> node tools/test-co2-exempt-count-2026-12-04.js   (exit 0 = all pass)
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
(async () => {
  const ctx = await launchBrowser('co2-exempt-count');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof generateASHRAE36AuditHTML === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const res = await page.evaluate(() => {
      const exemptUnit = (name) => ({ name, category: 'vav', compliance: { missingPoints: [], coveredPoints: [], naPoints: [{ categoryKey: 'co2', source: 'spaceType' }] } });
      const lacksUnit = (name) => ({ name, category: 'vav', compliance: { missingPoints: [{ categoryKey: 'co2' }], coveredPoints: [], naPoints: [] } });
      const hasUnit = (name) => ({ name, category: 'vav', compliance: { missingPoints: [], coveredPoints: [{ categoryKey: 'co2', ashrae36PointName: 'Zone CO2' }], naPoints: [] } });
      const group = { label: 'Variable Air Volume Terminal Unit', category: 'vav', singleZone: false, units: [lacksUnit('V-1'), lacksUnit('V-2'), lacksUnit('V-3'), hasUnit('V-4'), exemptUnit('V-5'), exemptUnit('V-6')] };
      const allExempt = { label: 'Variable Air Volume Terminal Unit', category: 'vav', singleZone: false, units: [exemptUnit('V-1'), exemptUnit('V-2')] };
      const base = _a36DetDcvBase(group);
      const note = _a36DetDcvNote(group, 3, ['V-1', 'V-2', 'V-3']);
      const noteExemptOnly = _a36DetDcvNote({ label: group.label, category: 'vav', units: [lacksUnit('V-1'), exemptUnit('V-2'), exemptUnit('V-3')] }, 1, ['V-1']);
      return { base, note, noteExemptOnly, baseAllExempt: _a36DetDcvBase(allExempt) };
    });
    ok(res.base === 4, 'base of the CO2 count leaves the two exempt units out (6 units, 2 exempt = 4): ' + res.base);
    ok(res.baseAllExempt === 2, 'a group whose units are all exempt keeps its own count (fallback): ' + res.baseAllExempt);
    ok(/^Of the other three, one has a CO2 sensor point and two are named V-5 or V-6, where occupancy-based ventilation does not apply\.$/.test(res.note), 'note names the exempt units: ' + res.note);
    ok(/^The other two are named V-2 or V-3, where occupancy-based ventilation does not apply\.$/.test(res.noteExemptOnly), 'note when the other units are all exempt: ' + res.noteExemptOnly);
    // End to end: the printed sentence of the finding counts against the whole group and the note follows it.
    const e2e = await page.evaluate(async () => {
      let n = 0;
      const mk = (name, pts) => ({ id: 'c' + ++n, building: 'Lima Library', category: 'vav', equipName: name, location: '', controllerType: 'Sample Controller', points: Object.assign({}, pts), pointsRaw: Object.assign({}, pts) });
      const zone = { 'Zone Temperature': '71 F', 'Damper Position': '30 %', 'Airflow': '120 cfm', 'Zone Heating Setpoint': '70', 'Zone Cooling Setpoint': '74' };
      const rows = [mk('Restroom 101 | VAV-1', zone), mk('Office 102 | VAV-2', zone), mk('Office 103 | VAV-3', zone), mk('Office 104 | VAV-4', zone), mk('Conference Room 105 | VAV-5', Object.assign({ 'Zone CO2': '640' }, zone))];
      const pid = 900208;
      projects.push({ id: pid, name: 'Synthetic CO2 Count', client: 'Synthetic CO2 Count', type: 'Library', start: '2025-01-01' });
      await sset('en_eqmatrix_' + pid, { rows, importedAt: null, buildings: ['Lima Library'] });
      const d = collectASHRAE36Data(pid, '2026-12-03', null);
      const ctx = _a36DetContext(d);
      const f = ctx.model.findings.filter((x) => A36_DET_DCV_KEYS.indexOf(x.key) > -1 || /CO2|carbon dioxide/i.test(x.label || ''));
      return f.map((x) => ({ key: x.key, units: x.units, total: x.total, groupTotal: x.groupTotal, narrow: x.dcvNarrow, head: x.headline }));
    });
    const bad = e2e.filter((x) => x.units > 0 && x.groupTotal === 5 && x.narrow === false);
    ok(e2e.length > 0, 'the synthetic library has a CO2 finding: ' + JSON.stringify(e2e));
    ok(e2e.every((x) => x.narrow === true && /^Three of the five /.test(x.head) && /The other two: |Of the other two, one has a CO2 sensor point and one is named Restroom 101, where occupancy-based ventilation does not apply\./.test(x.head)), 'headline: "3 of the 5 ... lack ..." then the note about the other 2: ' + e2e.map((x) => x.head).join(' || '));
    ok(bad.length === 0, 'no CO2 finding counts against a group that holds exempt units without the note');
    ok(errs.length === 0, 'no page errors: ' + errs.slice(0, 2).join(' | '));
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
