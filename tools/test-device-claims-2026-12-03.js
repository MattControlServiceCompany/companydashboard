// tools/test-device-claims-2026-12-03.js - the Audit Report and the Service Proposal make no device claim the raw BAS points do not prove.
// Known-value rules (Matt 2026-12-03, library audit recheck). SYNTHETIC project (point names copied from the recheck, nothing else), headless bundled Chromium.
// Run: CH_TMP_ROOT=<scratch> node tools/test-device-claims-2026-12-03.js   (exit 0 = all pass)
//   1. A unit with CO2 setpoints or a CO2 alarm in a building with a zone CO2 sensor is not called "lacks the CO2 sensor" (held back: not printed,
//      not scored, not priced). With no zone CO2 sensor in the building the claim stays.
//   2. A unit that serves only exempt space types (restroom, corridor ...) is no "N of M have no CO2 sensor" opportunity.
//   3. A fan drive is priced on a supply fan with an enable or status and no speed, VFD or speed command point (single speed; fan amps are NOT drive
//      evidence for a fan, Matt 2026-11-14 A36-7); a damper actuator only where the unit has no damper or economizer point.
//   4. The proposal states the rule behind the number of power meters (counts from the same reader as the audit).
//   5. A pump with only a current (amps) point is not called a variable frequency drive pump; a pump with a speed point is.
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
  const ctx = await launchBrowser('device-claims');
  try {
    const page = await ctx.newPage();
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof collectASHRAE36Data === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const out = await page.evaluate(async () => {
      const PID = 900003;
      const projects = JSON.parse(localStorage.getItem('en_projects') || '[]');
      let n = 0;
      const mk = (building, category, subtype, name, pts) => ({ id: 'd' + ++n, building, category, subtype, equipName: name, equipType: name, location: '', controllerType: 'Sample Controller', points: Object.assign({}, pts), pointsRaw: Object.assign({}, pts) });
      const air = { 'Supply Air Temperature': '60.6 F', 'Return Air Temperature': '71.6 F', 'Mixed  Air Temperature': '72.3 F', 'Supply Duct Static Pressure': '0.45 in H2O', 'Outside Air Dry Bulb': '77.8' };
      const co2Own = { 'CO2 Max': '850.0', 'CO2 High Level': '850.0', 'High Carbon Dioxide Level': 'Normal' };
      const fanStatus = { 'Fan Status': 'On', 'Supply Fan Enable': 'On' };
      const rows = [
        // Delta Library: a VAV air handler with CO2 setpoints and an alarm, and a zone with a CO2 reading
        mk('Delta Library', 'ahu', 'vav', 'AHU-1 & ERV-1', Object.assign({}, air, co2Own)),
        mk('Delta Library', 'monitoring', '', 'Large Meeting Room 101 | Zone 1', { 'Zone Temperature': '72 F', 'Zone CO2': '852.0' }),
        // Echo Library: the same air handler, no CO2 reading anywhere in the building
        mk('Echo Library', 'ahu', 'vav', 'AHU-E', Object.assign({}, air, co2Own)),
        // Foxtrot Library: single-zone air handlers; the first reads fan amps and has an economizer damper, the second has neither; neither has a speed point
        mk('Foxtrot Library', 'ahu', 'sz', 'AHU-AMPS', Object.assign({}, air, fanStatus, { 'Supply Fan Amperage': '4.1 A', 'Economizer Damper': '40.0 %' })),
        mk('Foxtrot Library', 'ahu', 'sz', 'AHU-BARE', Object.assign({}, air, fanStatus)),
        // An exhaust damper only (Leawood RTU shape): not evidence of the outside/return damper actuator
        mk('Foxtrot Library', 'ahu', 'sz', 'AHU-EXH', Object.assign({}, air, fanStatus, { 'Exhaust Damper Position': '0.0 %' })),
        // Golf Library: a hot water plant with pumps that show amps only (a pump amps point, no speed or drive point)
        mk('Golf Library', 'hwp', '', 'Hot Water Plant', { 'Boiler 1 Status': 'On', 'Boiler 2 Status': 'On', 'Hot Water Pump 1 Status': 'On', 'Hot Water Pump 1 Amps': '3.2 A', 'Hot Water Pump 2 Status': 'On', 'Hot Water Pump 2 Amps': '3.1 A', 'Hot Water Supply Temperature': '120 F' }),
        // Hotel Library: the same plant with a pump speed point
        mk('Hotel Library', 'hwp', '', 'Hot Water Plant', { 'Boiler 1 Status': 'On', 'Boiler 2 Status': 'On', 'Hot Water Pump 1 Status': 'On', 'Hot Water Pump 1 Speed': '60 %', 'Hot Water Pump 2 Status': 'On', 'Hot Water Pump 2 Speed': '60 %', 'Hot Water Supply Temperature': '120 F' }),
        // India Library: one electric meter; Juliet Library: a plant and nothing else (a meter is worth it); Kilo Library: one heater (too small)
        mk('India Library', 'meter', 'electric', 'Building Electric Meter', { 'Demand kW': '41.0', 'Energy kWh': '10000' }),
        mk('India Library', 'ahu', 'vav', 'AHU-I', air),
        mk('Juliet Library', 'hwp', '', 'Hot Water Plant', { 'Boiler 1 Status': 'On', 'Hot Water Pump 1 Status': 'On', 'Hot Water Supply Temperature': '120 F' }),
        mk('Kilo Library', 'heater', '', 'Heater-1', { 'Heater Status': 'On', 'Space Temperature': '70 F' }),
        // Lima Library: two VAV terminal units, one in a restroom (CO2 not applicable by space type) and one in a conference room (CO2 sensor present)
        mk('Lima Library', 'vav', '', 'Restroom 101 | VAV-1', { 'Zone Temperature': '71 F', 'Damper Position': '30 %', 'Airflow': '120 cfm' }),
        mk('Lima Library', 'vav', '', 'Conference Room 104 | VAV-2', { 'Zone Temperature': '71 F', 'Damper Position': '30 %', 'Airflow': '220 cfm', 'Zone CO2': '640' }),
      ];
      projects.push({ id: PID, name: 'Synthetic Claims District', client: 'Synthetic', type: 'Library', start: '2025-01-01' });
      await DB.set('en_eqmatrix_' + PID, { rows, importedAt: null, buildings: ['Delta Library', 'Echo Library', 'Foxtrot Library', 'Golf Library', 'Hotel Library', 'India Library', 'Juliet Library', 'Kilo Library', 'Lima Library'] });
      const d = collectASHRAE36Data(PID, '2026-12-03', null);
      const unit = (bName, eqName) => d.buildings.find((b) => b.name === bName).equipResults.find((e) => e.name === eqName);
      const missingKeys = (bName, eqName) => unit(bName, eqName).compliance.missingPoints.map((m) => m.categoryKey);
      const scoreRows = {};
      ['Delta Library', 'Echo Library'].forEach((bName) => {
        a36ScoreBuilding(PID, rows.filter((r) => r.building === bName && r.category === 'ahu'), [], (row, terms) => {
          scoreRows[bName] = { required: terms.ptsRequired, matched: terms.ptsMatched, held: (terms.result.heldBackPoints || []).length, missing: terms.result.missingPoints.length };
        });
      });
      const lima = d.buildings.find((x) => x.name === 'Lima Library');
      const limaRestroom = lima.equipResults.find((e) => /Restroom/.test(e.name));
      const proposal = buildFullScopeRows(PID) || [];
      const proposalFor = (bName) => JSON.stringify(proposal.filter((r) => String(r.building || r.lib || '') === bName || String(r.id || '').indexOf(bName) > -1));
      // exempt space types: the check function on synthetic compliance objects
      const exemptOnly = _a36DetUnitCo2Exempt({ compliance: { missingPoints: [], naPoints: [{ categoryKey: 'co2', source: 'spaceType' }] } });
      const exemptAndMissing = _a36DetUnitCo2Exempt({ compliance: { missingPoints: [{ categoryKey: 'co2' }], naPoints: [{ categoryKey: 'co2', source: 'spaceType' }] } });
      const notExempt = _a36DetUnitCo2Exempt({ compliance: { missingPoints: [{ categoryKey: 'co2' }], naPoints: [] } });
      const model = _a36DetContext(d).model;
      const allExemptCo2Findings = model.findings.filter((f) => f.lib === 'Lima Library' && /carbon dioxide|CO2/.test((f.headline || '') + ' ' + (f.label || '')));
      const unitOf = (bName, eqName) => unit(bName, eqName);
      const damper = (bName, eqName) => _pricingDriveIsPriced(unitOf(bName, eqName), 'raDampCmd');
      const fanDrive = (bName, eqName) => _pricingDriveIsPriced(unitOf(bName, eqName), 'sfSpeedCmd');
      const ruleText = _rptA36PowerMeterRuleText(d);
      const counts = _a36PowerMeterCounts(d);
      const plantText = (bName) => {
        const row = rows.find((r) => r.building === bName && r.category === 'hwp');
        const cfg = emPlantConfig(Object.assign({}, row.pointsRaw));
        return { speed: cfg.pumpSpeed, phrase: _a36DetPumpPhrase(cfg, 'hot water').join(' ') };
      };
      return {
        deltaCo2Missing: missingKeys('Delta Library', 'AHU-1 & ERV-1').indexOf('co2') > -1,
        echoCo2Missing: missingKeys('Echo Library', 'AHU-E').indexOf('co2') > -1,
        held: d.pointChecks.contradicted.filter((c) => c.key === 'co2').map((c) => c.unit + ': ' + c.candidates.join(' | ')),
        scoreRows,
        deltaProposal: proposalFor('Delta Library'),
        exemptOnly, exemptAndMissing, notExempt, limaExemptNa: limaRestroom.compliance.naPoints.filter((np) => np.categoryKey === 'co2').map((np) => np.source),
        allExemptCo2Findings: allExemptCo2Findings.map((f) => f.headline),
        ampsDamperPriced: damper('Foxtrot Library', 'AHU-AMPS'),
        bareDamperPriced: damper('Foxtrot Library', 'AHU-BARE'),
        exhaustOnlyDamperPriced: damper('Foxtrot Library', 'AHU-EXH'),
        fanDiagnosticOnly: emFanDriveEvidence(['Supply Fan Enable', 'Supply Fan Status', 'Diagnostic: DCV Min Position at Minimum Fan Speed Fail']),
        fanVfdNamedInAlarm: emFanDriveEvidence(['Supply Fan VFD Disabled, Status Is On']),
        fanSpeedPoint: emFanDriveEvidence(['Supply Fan Speed']),
        damperEconomizerSelectionOnly: emAirDamperEvidence(['Air Source Economizer Ready', 'Air Source Return Air Enthalpy Control Selection - Economizer']),
        damperEconomizerDamper: emAirDamperEvidence(['Economizer Damper']),
        ampsFanPriced: fanDrive('Foxtrot Library', 'AHU-AMPS'),
        bareFanPriced: fanDrive('Foxtrot Library', 'AHU-BARE'),
        golfPumpDrivePriced: _pricingDriveIsPriced(d.buildings.find((x) => x.name === 'Golf Library').equipResults[0], 'hwPumpSpeed'),
        juliet: _pricingDriveIsPriced(d.buildings.find((x) => x.name === 'Juliet Library').equipResults.find((e) => e.category === 'hwp'), 'hwPumpSpeed'),
        foxtrotRows: proposal.filter((r) => /Foxtrot/.test(JSON.stringify(r))).map((r) => r.item + ' x' + r.qty),
        ruleText, counts,
        golf: plantText('Golf Library'), hotel: plantText('Hotel Library'),
      };
    });
    // Round 2 (2026-12-03), items 1-8. Synthetic findings and the report source; no raw data of a client.
    const r2 = await page.evaluate(() => {
      const realList = window._a36OpportunityList;
      const realCollect = window.collectASHRAE36Data;
      const overrideKey = A36_DET_OVERRIDE_KEYS[0];
      window.collectASHRAE36Data = () => ({ buildings: [{ name: 'Mike Library' }] });
      const laborFor = (units) => {
        window._a36OpportunityList = () => [{ key: overrideKey, bName: 'Mike Library', label: 'Override', units }];
        return buildOpportunityLaborRows(900003, null).filter((r) => r.id === 'opp_' + overrideKey + '_Mike Library')[0];
      };
      const two = laborFor(2);
      const one = laborFor(1);
      window._a36OpportunityList = realList;
      window.collectASHRAE36Data = realCollect;
      // item 3: the control points on the counted units never exceed the points on all rows
      const d = collectASHRAE36Data(900003, '2026-12-03', null);
      const inv = d.pointInventory;
      return { two: two && { qty: two.qty, hrs: two.hrsPerUnit, equipment: two.equipment }, one: one && { qty: one.qty, equipment: one.equipment }, onUnits: inv.totalOnUnits, all: inv.totalAll };
    });
    const engineSrc = require('fs').readFileSync(path.join(ROOT, 'app', 'report-engine.js'), 'utf8');
    ok(!/CSV needed/.test(engineSrc), 'item 1: no "CSV needed" text anywhere in the report code (a client document never prints it)');
    ok(!/'Opportunities in '/.test(engineSrc) && !/'Included in '/.test(engineSrc), 'item 8: the itemized option lists are gone (Service Proposal by opportunity type, 2026-12-13): option names are the column heads of the by-type tables');
    ok(r2.two && r2.two.qty === 2 && r2.one && r2.one.qty === 1, 'item 2: the override release quantity is the number of held places (2 places: qty ' + (r2.two && r2.two.qty) + ', 1 place: qty ' + (r2.one && r2.one.qty) + ')');
    ok(r2.two && r2.two.hrs === 1 && /2 manual overrides/.test(r2.two.equipment || ''), 'item 2: the line says "2 manual overrides" at one hour each (' + JSON.stringify(r2.two) + ')');
    ok(typeof r2.onUnits === 'number' && r2.onUnits > 0, 'item 3: BAS points on the counted units (' + r2.onUnits + ', the Equipment Matrix rule, emUnitPointCount) are what the report reads; the Point Inventory total (' + r2.all + ') is the same rule over all rows');
    ok(/pointInventory\.totalOnUnits|inventory\.totalOnUnits|totalOnUnits/.test(engineSrc) && !/the ' \+ rptCount\([^)]*totalAll/.test(engineSrc), 'item 3: the cover and the Executive Summary read totalOnUnits, not totalAll');
    // 1. CO2
    ok(!out.deltaCo2Missing, 'rule 1: the AHU with CO2 setpoints and a CO2 alarm, in a building with a zone CO2 sensor, is not listed as lacking the CO2 sensor');
    ok(out.held.some((h) => /Delta Library \| AHU-1 & ERV-1/.test(h) && /CO2 Max/.test(h) && /Zone CO2/.test(h)), 'rule 1: the held-back claim names the unit CO2 points and the zone sensor (' + out.held.join(' ; ') + ')');
    ok(out.echoCo2Missing, 'rule 1: the same AHU with no zone CO2 sensor in its building keeps its "lacks" claim');
    ok(out.scoreRows['Delta Library'].held === 1 && out.scoreRows['Echo Library'].held === 0, 'rule 1: only the Delta unit is held back (held ' + out.scoreRows['Delta Library'].held + ' / ' + out.scoreRows['Echo Library'].held + ')');
    ok(!/co2_ahu|CO2|Carbon/i.test(out.deltaProposal) || !/Delta Library.*(Carbon Dioxide Sensor|CO2 sensor)/i.test(out.deltaProposal), 'rule 1: no Delta AHU duct CO2 sensor in the proposal rows');
    // 2. exempt space types
    ok(out.exemptOnly === true && out.exemptAndMissing === false && out.notExempt === false, 'rule 2: _a36DetUnitCo2Exempt is true only for a unit whose CO2 point is not applicable by space type and not missing');
    ok(out.limaExemptNa.indexOf('spaceType') > -1, 'rule 2: precondition: the restroom VAV unit has its CO2 point not applicable by space type (' + out.limaExemptNa.join(',') + ')');
    ok(out.allExemptCo2Findings.length === 0, 'rule 2: no CO2 sensor finding for the library whose only unit without a CO2 sensor is in a restroom (' + out.allExemptCo2Findings.join(' ; ') + ')');
    // 3. devices
    ok(out.ampsFanPriced === true && out.bareFanPriced === true, 'rule 3: fan drive priced on every single-zone unit with a fan enable/status and no speed or VFD point, fan amps or not (amps unit ' + out.ampsFanPriced + ', bare unit ' + out.bareFanPriced + ')');
    ok(out.golfPumpDrivePriced === false && out.juliet === true, 'rule 3: a pump with amps is drive evidence (no pump drive priced; amps rule is for pumps only); a pump with no amps and no speed is priced (' + out.golfPumpDrivePriced + ' / ' + out.juliet + ')');
    ok(out.ampsDamperPriced === false, 'rule 3: no damper actuator priced on a unit with an Economizer Damper point');
    ok(out.bareDamperPriced === true, 'rule 3: a damper actuator is priced on a unit with no damper or economizer point');
    ok(out.exhaustOnlyDamperPriced === true, 'rule 3: an exhaust damper point is not evidence of the outside/return damper actuator');
    ok(out.fanDiagnosticOnly === false, 'rule 2: a diagnostic text that mentions a fan speed is not drive evidence');
    ok(out.fanVfdNamedInAlarm === true, 'rule 2: a point that names the supply fan VFD is drive evidence');
    ok(out.fanSpeedPoint === true, 'rule 2: a supply fan speed point is drive evidence');
    ok(out.damperEconomizerSelectionOnly === false, 'rule 3: an economizer control selection is not a damper point');
    ok(out.damperEconomizerDamper === true, 'rule 3: an Economizer Damper point is damper evidence');
    // 4. power meters
    ok(out.counts && out.counts.have === 1 && out.counts.total === 9, 'rule 4: the meter counts come from one reader (have ' + (out.counts && out.counts.have) + ' of ' + (out.counts && out.counts.total) + ')');
    ok(/1 of the 9 buildings already have a power meter/.test(out.ruleText) && /large enough/.test(out.ruleText), 'rule 4: the proposal states the meter rule (' + out.ruleText.trim() + ')');
    // 5. pump drive
    ok(out.golf.speed.plain === 'amps' && !/variable frequency/.test(out.golf.phrase), 'rule 5: pumps with amps only are not called variable frequency drive pumps (' + out.golf.speed.plain + ': ' + out.golf.phrase + ')');
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(out.hotel.speed.plain === 'variable' && /whose speed the building automation system commands/.test(out.hotel.phrase) && !/variable frequency/.test(out.hotel.phrase), 'rule 5: pumps with a speed point say the system commands the speed, no drive claim (' + out.hotel.speed.plain + ': ' + out.hotel.phrase + ')');
    console.log('INFO Foxtrot proposal rows: ' + JSON.stringify(out.foxtrotRows));
  } finally {
    await ctx.close();
  }
  console.log(fails ? '\n' + fails + ' FAILED' : '\nAll passed');
  process.exit(fails ? 1 : 0);
})();
