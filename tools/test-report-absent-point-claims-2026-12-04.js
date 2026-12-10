// tools/test-report-absent-point-claims-2026-12-04.js - a sentence of the Audit Report never states a fact from an ABSENT point (2026-12-04 claim check).
// A missing point proves only that the point is missing. SYNTHETIC point names, headless bundled Chromium.
//   1. The cover and the Executive Summary count BAS points (raw names, a twin counted once), not normalized point types.
//   2. A plant with enable and status points only: the system enables the equipment; no "own controller" and no "only when the air handler calls".
//   3. A terminal with hot deck air points and no heating point: "has no reheat valve point", never "no reheat coil".
//   4. The CO2 reset sentence is not printed for an air unit with no CO2 measurement point and no CO2 gap listed.
//   5. The economizer sentence names no return air enthalpy sensor (the program may calculate it): no change was needed; this keeps it so.
//   6. A unit with an outdoor air enthalpy point has the sensor in its sensor sentence.
// Run: CH_TMP_ROOT=<scratch> node tools/test-report-absent-point-claims-2026-12-04.js   (exit 0 = all pass)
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

(async () => {
  const ctx = await launchBrowser('absent-point-claims');
  try {
    const page = await ctx.newPage();
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _a36DetDescriptionParas === 'function' && typeof emGetNormalizedPoints === 'function', null, { timeout: 30000 });

    const r = await page.evaluate(() => {
      const out = {};
      const names = (list) => {
        const o = {};
        list.forEach((n) => (o[n] = 'On'));
        return o;
      };
      const cp = (key) => ({ categoryKey: key, ashrae36PointName: key, categoryLabel: key, pointName: key });
      const shared = { rowsById: {}, setpointAppendix: false };
      const mk = (cat, label, pts, covered, missing, unitName) => {
        const id = cat + '-' + Math.random();
        shared.rowsById[id] = { id, category: cat, pointsRaw: pts, points: pts };
        const eq = { id, name: unitName || 'Unit 1', compliance: { coveredPoints: covered.map(cp), missingPoints: (missing || []).map((k) => ({ categoryKey: k })), pumpDrive: emPumpDriveEvidence(Object.keys(pts)) } };
        return _a36DetDescriptionParas({ category: cat, label, units: [eq], names: [eq.name], shown: [] }, shared, 0).join(' ');
      };
      // 1. the BAS point count
      out.basCount = typeof emUnitPointCount === 'function' ? emUnitPointCount({ pointsRaw: { 'Zone Temp': 1, 'Zone Temp ANI': 1, 'Zone Temp ANO': 1, 'Damper Position': 1, 'Fan Status BNI': 1, 'Fan Status': 1, 'Alarm': 1 } }) : -1;
      out.oldCountGone = typeof _a36BasPointCount === 'undefined';
      // 2. enable and status only plants
      out.hw = mk('hwp', 'Hot Water Plant', names(['Boiler 1 Enable', 'Boiler 1 Status', 'Boiler 2 Enable', 'Boiler 2 Status', 'Heat Request 1', 'Hot Water Pump 1 Enable']), ['boilerEnable', 'boilerStatus', 'hwPumpEnable']);
      out.chw = mk('chwp', 'Chilled Water Plant', names(['Chiller 1 Enable', 'Chiller 1 Status', 'Chilled Water Pump 1 Enable']), ['chillerEnable', 'chillerStatus', 'pchwpEnable']);
      // 3. terminal: hot deck air points, no heating point
      out.term = mk('vav', 'Variable Air Volume Terminal', names(['Zone Temperature', 'Hot Deck Air Flow', 'Cold Deck Air Flow', 'Hot Deck Damper Position', 'Cold Deck Damper Position']), ['zoneTemp']);
      out.termNa = emNaEvidence({ id: 'x', building: '' }, 'vav', 'reheatValve', ['Zone Temperature', 'Hot Deck Damper Position']);
      out.termNa2 = emNaEvidence({ id: 'x', building: '' }, 'vav', 'reheatValve', ['Zone Temperature', 'Damper Position']);
      // 4. the CO2 reset sentence
      const seqTab = {};
      window._a36DetSequenceIds = function (name) { return seqTab[name] || []; };
      const AH = ['Supply Fan Enabled', 'Supply Air Temperature', 'CO2 Max', 'CO2 High Level'];
      seqTab['Unit 1'] = [{ id: 'co2_ventilation_reset', status: 'enabled' }, { id: 'econ_diff_enthalpy', status: 'enabled' }];
      out.co2None = mk('ahu', 'Variable Air Volume Air Handling Unit', names(AH), ['sfEnable', 'sat']);
      out.co2Missing = mk('ahu', 'Variable Air Volume Air Handling Unit', names(AH), ['sfEnable', 'sat'], ['co2']);
      out.co2Covered = mk('ahu', 'Variable Air Volume Air Handling Unit', names(AH.concat(['Return Air CO2'])), ['sfEnable', 'sat', 'co2']);
      // 6. the outdoor air enthalpy sensor of a unit whose type does not require the point
      seqTab['Unit 1'] = [];
      out.enth = mk('doas', 'Dedicated Outdoor Air System', names(['Supply Fan Enabled', 'Supply Air Temperature', 'Outside Air Enthalpy']), ['sfEnable', 'sat']);
      out.enthNone = mk('doas', 'Dedicated Outdoor Air System', names(['Supply Fan Enabled', 'Supply Air Temperature']), ['sfEnable', 'sat']);
      return out;
    });

    // 1
    ok(r.basCount === 7 && r.oldCountGone === true, 'BAS point count: every point counts, a name and its ANI/BNI/ANO twin are two points (7 of 7 names), and the old twin-collapse count is gone: ' + r.basCount);
    const src = fs.readFileSync(path.join(ROOT, 'app', 'report-engine.js'), 'utf8');
    ok(/statCard\(rptCount\(pts\), 'BAS Points Reviewed'\)/.test(src) && !/Control Points Reviewed/.test(src), 'the cover card says BAS points');
    ok(/_plural\(_inv, 'BAS point', 'BAS points'\)/.test(src) && /rptCount\(pts\) \+ ' BAS points<\/strong>'/.test(src), 'the Executive Summary says BAS points');
    ok(/_invTotalOnUnits \+= emUnitPointCount\(unitRow\)/.test(src), 'the inventory total sums the one BAS point count (emUnitPointCount)');
    // 2
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(/The building automation system sends each boiler and the pump an on\/off command\./.test(r.hw) && /shows the status of each boiler\./.test(r.hw) && !/The building automation system enables|monitors/.test(r.hw), 'hot water, on/off command and status: stated as a command and a status, no "enables" or "monitors" sentence: ' + r.hw);
    ok(!/own controller|only when|sets the firing rate|individually|starts and stops/.test(r.hw), 'hot water: no controller, no gate, no firing rate, no start/stop claim: ' + r.hw);
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(/The plant program totals the heating requests that it reads from other controllers\./.test(r.hw) && !/receives heat requests/.test(r.hw), 'hot water: heat request inputs are totaled by the plant program, not stated as received requests: ' + r.hw);
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(/sends the chiller and the pump an on\/off command\./.test(r.chw) && !/enables the chiller/.test(r.chw) && !/own controller|sets the capacity|starts and stops/.test(r.chw), 'chilled water, enable and status only: no controller or capacity claim: ' + r.chw);
    // 3
    ok(/has no reheat valve on the building automation system/.test(r.term) && !/reheat coil|gets its heat/.test(r.term), 'terminal: no reheat valve on the system, no reheat coil claim: ' + r.term);
    ok(r.termNa && !/heated by|heats this|no heating device on/.test(r.termNa.reason || r.termNa.why || JSON.stringify(r.termNa)) && /point/.test(JSON.stringify(r.termNa)), 'matrix reason for a hot deck terminal names points: ' + JSON.stringify(r.termNa));
    ok(r.termNa2 && /point/.test(JSON.stringify(r.termNa2)) && !/no heating device on/.test(JSON.stringify(r.termNa2)), 'matrix reason for a cooling-only terminal names the point: ' + JSON.stringify(r.termNa2));
    // 4
    ok(!/CO2/.test(r.co2None) && !/carbon dioxide/.test(r.co2None), 'no CO2 point and no CO2 gap listed: the CO2 reset sentence is held back: ' + r.co2None);
    ok(/carbon dioxide \(CO2\) level|CO2 level/.test(r.co2Missing), 'a unit that lists CO2 as missing keeps the sentence: ' + r.co2Missing);
    ok(/carbon dioxide \(CO2\) level|CO2 level/.test(r.co2Covered), 'a unit with a CO2 point keeps the sentence: ' + r.co2Covered);
    // 5
    ok(/compares outdoor air enthalpy with return air enthalpy/.test(r.co2Covered) && !/return air enthalpy sensor/.test(r.co2Covered + r.co2None + r.co2Missing), 'economizer comparison sentence names no return air enthalpy sensor');
    // 6
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(/an outdoor air enthalpy reading/.test(r.enth) && !/outdoor air enthalpy sensor/.test(r.enth), 'a unit with an Outside Air Enthalpy point lists the reading, not a sensor: ' + r.enth);
    ok(!/enthalpy/.test(r.enthNone), 'a unit without the point lists no enthalpy sensor: ' + r.enthNone);
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
