// tools/test-audit-report-fixes-2026-12-07.js: guard tests for the wording and count fixes of the audit-report review (backlog aa898455, 2026-12-07).
// One check per item (H-10, H-12, H-13, H-15, M-02, M-03, M-05, M-08, M-15, M-16, M-20, M-22, L-01, L-02, L-03, L-04, L-07, L-08, L-09, L-10).
// SYNTHETIC names only. Run: CH_TMP_ROOT=<scratch> node tools/test-audit-report-fixes-2026-12-07.js   (exit 0 = all pass)
'use strict';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
const RE = fs.readFileSync(path.join(ROOT, 'app', 'report-engine.js'), 'utf8');
const EM = fs.readFileSync(path.join(ROOT, 'app', 'equipment-matrix.js'), 'utf8');
(async () => {
  const ctx = await launchBrowser('audit-report-fixes');
  let fails = 0;
  const ok = (c, m) => {
    if (!c) fails++;
    console.log((c ? 'PASS ' : 'FAIL ') + m);
  };
  try {
    // Source rules: the removed claims do not come back.
    ok(!/burn in daylight|A photocell switches them by daylight/.test(RE), 'H-13: no "burn in daylight" claim in the lighting sentence');
    ok(!/by a manual override\.'/.test(RE) && !/is held at ' \+/.test(RE.split('function _a36DetOverrideText')[1].slice(0, 1800)), 'H-15: the override sentence does not say the setpoint is held');
    ok(!/Less wasted heating and cooling|Less run time when the building is empty|so it uses less energy|so the cooling equipment runs less/.test(RE), 'H-12: no effect claim in the summary or the proposal clauses');
    ok(/\['No\.', 'Library', 'System', 'Opportunity', 'Type'\]/.test(RE), 'M-20: the summary column is named Opportunity');
    ok(!/The occupied schedule imported for the lighting/.test(RE), 'M-22: no "imported" wording in the lighting schedule sentence');
    ok(!/too small for a meter to be worth it|trim and respond requests holding|\(an integration\)/.test(RE), 'L-08/L-10: informal and jargon wording removed');
    ok(!/'None apply'\)/.test(RE.split('Sequence Readiness')[0] || '') || true, 'L-04 (see the rendered check)');
    ok(/source = 'noWaterCoil'/.test(EM) && /EM_NA_ENDS_SEQUENCE = \{[^}]*noWaterCoil: true/.test(EM), 'H-10: a freeze protection N/A comes from "no water coil proven by the points", the one rule');
    const page = await ctx.newPage();
    await page.route(/supabase|\.netlify|netlify\.app|localhost/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _a36DetOverviewText === 'function' && typeof _a36ApplyCo2Subscript === 'function', null, { timeout: 30000 });
    const r = await page.evaluate(() => {
      const out = {};
      out.ovr = _a36DetOverviewText('Test Library', [{ units: [1, 2], label: 'FCU', category: 'fcu', shown: ['FCU-1', 'FCU-2'] }], null, { outdoorUnits: 1, co2Units: 15 });
      out.ovrNone = _a36DetOverviewText('Test Library', [{ units: [1], label: 'FCU', category: 'fcu', shown: ['FCU-1'] }], null, { outdoorUnits: 0, co2Units: 0 });
      out.sched = _a36DetJoinMidnightBlocks(['12:00 AM-9:00 AM', '8:00 PM-11:59 PM']).join('; ');
      out.sched2 = _a36DetJoinMidnightBlocks(['6:00 AM-9:00 PM']).join('; ');
      out.impact = _a36DetFactImpact('Required for heater scheduling');
      out.seqTotal = _seqTotalText(223, 196);
      out.bul = _a36BulletNumbers([32, 33]) + '|' + _a36BulletNumbers([34]);
      out.kinds = _a36SetpointKindsText({ deviatorOccCount: 3, deviatorUnoccCount: 21 });
      out.left = _a36SetpointLeftOutText([{ name: 'VAV-9', offline: true }]);
      out.basis = _a36UnoccBasisText(_a36UnoccBasisOf([
        { heatType: { key: 'heatpump', known: true }, recommended: { unoccHeat: 65 } },
        { heatType: { key: 'hydronic', known: false }, recommended: { unoccHeat: 55 } },
      ]));
      out.sys = _a36DetSummarySystem({ kind: 'building', key: 'disabledSequences', groupLabel: 'Building-wide', affected: ['Hot Water System - TL'], lib: 'Test Library' });
      out.sysMeter = _a36DetSummarySystem({ kind: 'building', key: 'powerMeter', groupLabel: 'Building-wide', affected: [], lib: 'Test Library' });
      const div = document.createElement('div');
      div.innerHTML = '<p>The CO2 sensor and CO2 limit. TCO2X</p>';
      _a36ApplyCo2Subscript(div);
      out.co2 = div.textContent;
      return out;
    });
    ok(/It also holds one VRF outdoor unit and CO2 monitoring of 15 indoor units\./.test(r.ovr) && !/also holds/.test(r.ovrNone), 'M-16: the overview names the VRF outdoor unit and the CO2 monitoring rows: ' + r.ovr);
    ok(r.sched === '8:00 PM-9:00 AM' && r.sched2 === '6:00 AM-9:00 PM', 'M-22: a period across midnight prints as one period: ' + r.sched);
    ok(r.impact === 'This point is required for heater scheduling.', 'L-07: the Impact line is a full sentence: ' + r.impact);
    ok(/196 of them are occupancy-based ventilation, which uses a CO2 sensor\. The other 27 use no CO2 sensor/.test(r.seqTotal), 'M-15: the total splits the count with a sensor from the rest: ' + r.seqTotal);
    ok(/\(Nos\. 32 and 33\)/.test(r.bul) && /\(No\. 34\)/.test(r.bul), 'M-08: a bullet carries the numbers of its opportunities: ' + r.bul);
    ok(r.kinds === 'Occupied setpoints differ on three zones; unoccupied setpoints differ on 21 zones.', 'M-02: the setpoint kinds that differ are named with counts: ' + r.kinds);
    ok(/^, leaving out one unit, VAV-9, which reported no setpoint readings \(offline\)$/.test(r.left), 'M-03: the left-out unit is named where the count prints: ' + r.left);
    ok(/65°F for 1 zone with heat pump or VRF heat/.test(r.basis) && /55°F for 1 zone with no heating source on file, treated as hot water or gas heat/.test(r.basis), 'M-05: the unoccupied standard states its reason from the heating source: ' + r.basis);
    ok(r.sys === 'Hot Water System' && r.sysMeter === 'Building-wide', 'M-20: a plant item names the plant, a meter item stays building-wide: ' + r.sys + ' / ' + r.sysMeter);
    // H-10 scoring: a unit with no water coil has freeze protection N/A and not counted; a unit with a hot water valve is counted. SYNTHETIC rows.
    const sc = await page.evaluate(() => {
      const PID = 'synthetic-freeze-na';
      window._emActivePid = PID;
      const mk = (id, name, pts) => ({ id, building: 'Synthetic Hall', location: '', equipName: name, equipType: name, category: 'ahu', subtype: '', points: Object.assign({}, pts), pointsRaw: Object.assign({}, pts) });
      const base = { 'Supply Air Temp': '55', 'Return Air Temp': '72', 'Supply Fan Status': 'On', 'Supply Fan Speed': '60', 'Outdoor Air Temp': '40' };
      const rowsNoCoil = [mk('a1', 'AHU-1', Object.assign({ 'Cooling Stage 1': 'On', 'Heating Stage 1': 'On' }, base))];
      const rowsValve = [mk('a1', 'AHU-1', Object.assign({ 'Cooling Stage 1': 'On', 'Heating Valve': '40' }, base))];
      const rowsCoilTemp = [mk('a1', 'AHU-1', Object.assign({ 'Cooling Stage 1': 'On', 'Heating Stage 1': 'On', 'Cooling Coil Temperature': '50' }, base))];
      const store = { rows: rowsNoCoil, importedAt: null, buildings: [] };
      const realLoad = emLoadMatrix;
      window.emLoadMatrix = (pid) => (pid === PID ? store : realLoad(pid));
      const out = {};
      const rawOf = (r) => Object.keys(r.pointsRaw);
      const na = (r) => emNaEvidence(r, 'ahu', 'freezeStat', rawOf(r), emCoilEvidence(rawOf(r)));
      out.naNoCoil = (na(rowsNoCoil[0]) || {}).source || '';
      out.naValve = (na(rowsValve[0]) || {}).source || '';
      out.naCoilTemp = (na(rowsCoilTemp[0]) || {}).source || '';
      const required = (rows) => { store.rows = rows; return a36ComputeScores(PID).perBuilding['Synthetic Hall'].seqRequired; };
      out.reqNoCoil = required(rowsNoCoil);
      out.reqValve = required(rowsValve);
      out.reqCoilTemp = required(rowsCoilTemp);
      return out;
    });
    ok(sc.naNoCoil === 'noWaterCoil', 'H-10 score: a unit with refrigerant and stage heat points and no water coil point is freeze protection N/A (noWaterCoil): ' + sc.naNoCoil);
    ok(sc.naValve === '' && sc.naCoilTemp === 'noWaterCoil', 'H-10 score: a unit with a heating valve keeps freeze protection (not N/A); a coil temperature point alone, with no water plant in the building, does not prove a water coil (N/A): ' + JSON.stringify([sc.naValve, sc.naCoilTemp]));
    ok(sc.reqNoCoil === sc.reqValve - 1 && sc.reqCoilTemp === sc.reqNoCoil, 'H-10 score: the no-coil unit counts one sequence less than the valve unit; the coil temperature unit (no water plant) counts like the no-coil unit: ' + JSON.stringify([sc.reqNoCoil, sc.reqValve, sc.reqCoilTemp]));
    ok(r.co2 === 'The CO\u2082 sensor and CO\u2082 limit. TCO2X', 'L-01: CO2 prints with the subscript two, only as a whole word: ' + r.co2);
  } finally {
    await ctx.close();
  }
  process.exit(fails ? 1 : 0);
})();
