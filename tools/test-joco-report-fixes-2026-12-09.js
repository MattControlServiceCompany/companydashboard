// tools/test-joco-report-fixes-2026-12-09.js: fail-first tests of the JOCO Audit Report fixes of 2026-12-09 (items A1-A4, A6-A10, B1-B4, B6, B7, B9).
//   A1 duct static alarm is not a building static alarm       A2 a pump needs status/enable/speed evidence      A3 points of a one-fan program belong to that fan
//   A4 "marked Active" only with a stored Active flag         A6 heater kinds named, shared enable said          A7 "Exterior Lighting n Enable" is a command point
//   A8 domestic hot water with an Enable point                A9 averages use the zones the count judges         A10 units left out of the zone count are named
//   B1 no recommendation in the Audit Report                  B2 no "Not an ASHRAE 36 item" note, "calls for" only in its own section
//   B3 unoccupied standard by heating source (from EM_SP_DEFAULTS)   B4 outdoor air values come from the building program   B6 no "standard sequence includes" claim
//   B7 "point entries"                                         B9 summary override rows use the chapter words
// A5 (warm-up / cool-down cycle not enabled) is a GAP: the stored sequence rows have no such field, so there is no test.
// SYNTHETIC names only (no client or library names). Headless bundled Chromium.
// Run: CH_TMP_ROOT=<scratch> node tools/test-joco-report-fixes-2026-12-09.js   (exit 0 = all pass; APP_ROOT = the repo to test)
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
  const ctx = await launchBrowser('joco-report-fixes');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof generateASHRAE36AuditHTML === 'function' && typeof emPlantConfig === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    // ---------------- function-level rules ----------------
    const f = await page.evaluate(() => {
      const names = (list) => {
        const o = {};
        list.forEach((n) => (o[n] = 'On'));
        return o;
      };
      const out = {};
      // A1
      out.bldgOnly = emAirConfig(names(['Supply Air Temp', 'High Building Static Pressure Alarm', 'Low Building Static Pressure Alarm'])).alarms;
      out.ductAlarm = emAirConfig(names(['Supply Air Temp', 'High Supply Duct Static Pressure Alarm', 'Low Supply Duct Static Pressure Alarm'])).alarms;
      out.plainAlarm = emAirConfig(names(['Supply Air Temp', 'High Static Pressure Alarm', 'Low Static Pressure Alarm'])).alarms;
      // A2: the shape of a chilled water plant with one real pump and a second name that holds only H-O-A, fault and alarm points
      out.pumpOne = emPlantConfig(names(['Secondary CHW Pump 1 VFD Status', 'Secondary CHW Pump 1 VFD Speed', 'Secondary CHW Pump 1 Enable', 'Chilled Water Pump 1 H-O-A', 'Chilled Water Pump 1 VFD Fault', 'Chilled Water Pump 1 Disabled, Status Is On', 'Chilled Water Supply Temperature']));
      out.pumpTwo = emPlantConfig(names(['Secondary CHW Pump 1 VFD Status', 'Secondary CHW Pump 2 VFD Status', 'Secondary CHW Pump 1 Enable', 'Secondary CHW Pump 2 Enable']));
      out.pumpHoaOnly = emPlantConfig(names(['Chilled Water Pump 1 H-O-A', 'Chilled Water Pump 2 H-O-A']));
      // A3
      out.ef = emExhaustFanConfig(names(['Schedule', 'Exhaust Fan 1 Status', 'Exhaust Fan 2 Enable', 'Exhaust Fan 2 Amperage', 'Exhaust Fan 1 Disabled, Status Is On', 'Exhaust Fan 1 Runtime Hours Exceeded']), 'EF-2');
      // A4: the sentence of one override
      const ov = A36_DET_OVERRIDE.filter((o) => o.key === 'chwDpOverride')[0];
      out.ovNoFlag = _a36DetOverrideText(ov, [{ name: 'Plant', dual: false, values: [15], active: false }], 'Alpha Library');
      out.ovFlag = _a36DetOverrideText(ov, [{ name: 'Plant', dual: false, values: [15], active: true }], 'Alpha Library');
      const satOv = A36_DET_OVERRIDE.filter((o) => o.key === 'spOverride')[0];
      out.ovMany = _a36DetOverrideText(satOv, [{ name: 'RTU-1', dual: false, values: [1], active: false }, { name: 'RTU-2', dual: false, values: [1.2], active: false }], 'Alpha Library');
      out.ovImpact = A36_DET_OVERRIDE.map((o) => o.impact + '|' + o.effect).join(' ');
      // A6: the count phrase of a heater group and the shared enable of a program
      const unit = (name) => ({ name: name });
      const phrase = typeof _a36DetGroupCountPhrase === 'function' ? _a36DetGroupCountPhrase : () => 'missing function';
      out.kinds = phrase({ category: 'heater', label: 'Heater', units: [unit('UH-1 & UH-2'), unit('UH-1 & UH-2'), unit('UH-3 & UH-4'), unit('UH-3 & UH-4'), unit('Radiant Heater 1'), unit('Radiant Heater 2'), unit('First Floor Perimeter Heat'), unit('Second Floor Perimeter Heat')] });
      out.kindsOne = phrase({ category: 'heater', label: 'Heater', units: [unit('CUH-1'), unit('CUH-2')] });
      out.kindsOther = phrase({ category: 'vav', label: 'VAV Terminal Unit', units: [unit('VAV-1'), unit('VAV-2')] });
      const pr = (id, name, pts) => ({ id, building: 'X', category: 'monitoring', equipName: name, points: pts, pointsRaw: pts });
      out.twoPrograms = emPointHeaterUnits([pr('p1', 'North Program', { 'Unit Heater 1 Enable': 'On', 'Unit Heater 1 Status': 'On' }), pr('p2', 'South Program', { 'Unit Heater 1 Enable': 'On', 'Unit Heater 1 Status': 'On' })], []).map((u) => u.name);
      out.shared = emPointHeaterUnits([pr('p3', 'Baseboard Program', { 'Baseboard Heaters Enable': 'On', 'Baseboard Heater 1 Status': 'On', 'Baseboard Heater 2 Status': 'On' })], []).map((u) => u.name + ':' + !!u.sharedEnable);
      // A7: lighting relay count
      const lrow = (id, name, pts) => ({ id, building: 'X', category: 'lighting', equipName: name, location: '', points: pts, pointsRaw: pts });
      const lf = a36LightingFacts([lrow('l1', 'Exterior Lighting', { 'Exterior Lighting 1 Enable': 'On', 'Exterior Lighting 2 Enable': 'On', Schedule: 'On' }), lrow('l2', 'Interior Lighting', { 'Load 1 CMD': 'On', Schedule: 'On' })]);
      out.lightControl = lf.cnt.control;
      out.lightCount = lf.count;
      return out;
    });
    ok(f.bldgOnly.ductPressure === false && f.bldgOnly.buildingPressure === true, 'A1: a unit with only High/Low Building Static Pressure Alarm has no duct static alarm, and has a building static alarm: ' + JSON.stringify(f.bldgOnly));
    ok(f.ductAlarm.ductPressure === true && f.ductAlarm.buildingPressure === false, 'A1: a supply duct static alarm is a duct static alarm: ' + JSON.stringify(f.ductAlarm));
    ok(f.plainAlarm.ductPressure === true, 'A1: a plain High/Low Static Pressure Alarm stays a duct static alarm');
    ok(f.pumpOne.pumpTotal === 1, 'A2: "Chilled Water Pump 1 H-O-A / VFD Fault / Disabled, Status Is On" is not a second pump beside "Secondary CHW Pump 1 VFD Status/Speed/Enable": ' + f.pumpOne.pumpTotal);
    ok(f.pumpTwo.pumpTotal === 2, 'A2: two pumps with status and enable points stay two: ' + f.pumpTwo.pumpTotal);
    ok(f.pumpHoaOnly.pumpTotal === 2, 'A2: when no name has any real point, the names count as before (no silent loss): ' + f.pumpHoaOnly.pumpTotal);
    ok(f.ef.status && f.ef.enable && f.ef.current && f.ef.failureAlarm && f.ef.runtimeAlarm && f.ef.schedulePoint, 'A3: program EF-2 with "Exhaust Fan 1 Status" and "Exhaust Fan 2 Enable/Amperage": status, enable, current, alarms all true: ' + JSON.stringify(f.ef));
    ok(!/marked Active/.test(f.ovNoFlag) && /is set to 15 psi\.$/.test(f.ovNoFlag.replace(/ /g, ' ')), 'A4: no stored Active flag: no "marked Active": ' + f.ovNoFlag);
    ok(/marked Active and set to 15/.test(f.ovFlag.replace(/ /g, ' ')), 'A4: stored Active flag: "marked Active" prints: ' + f.ovFlag);
    ok(!/marked Active/.test(f.ovMany) && /set to different values/.test(f.ovMany), 'A4: several units, no flag: no "marked Active": ' + f.ovMany);
    ok(!/Active/.test(f.ovImpact), 'A4: the impact and effect words of the override opportunities hold no "Active": ' + f.ovImpact.slice(0, 120));
    ok(f.kinds === 'two perimeter heat zones, two radiant heaters and four unit heaters', 'A6: the Lenexa shape names its kinds (two perimeter heat zones, two radiant heaters and four unit heaters), never a bare "eight heaters": ' + f.kinds);
    ok(f.kindsOne === 'two heaters' && f.kindsOther === 'two VAV terminal units', 'A6: a group of one kind, or other equipment, keeps the count and the type: ' + f.kindsOne + ' | ' + f.kindsOther);
    ok(f.twoPrograms.length === 2, 'A6: "Unit Heater 1" in two programs is two heaters: ' + f.twoPrograms.join(','));
    ok(f.shared.every((s) => /:true$/.test(s)) && f.shared.length === 2, 'A6: heaters that share one Enable point carry sharedEnable: ' + f.shared.join(','));
    ok(f.lightControl === 2 && f.lightCount === 2, 'A7: "Exterior Lighting n Enable" counts as a relay or load command point: both units have command points: ' + f.lightControl + ' of ' + f.lightCount);

    // ---------------- report-level rules (synthetic project) ----------------
    const R = await page.evaluate(async () => {
      const PID = 900909;
      const projects = JSON.parse(localStorage.getItem('en_projects') || '[]');
      const pts = (o) => Object.assign({ 'Zone Temp': '71' }, o);
      const sp = (h, c, uh, uc) => pts({ 'Setpoint / Heating Occupied Setpoint': String(h), 'Setpoint / Cooling Occupied Setpoint': String(c), 'Setpoint / Heating Unoccupied Setpoint': String(uh), 'Setpoint / Cooling Unoccupied Setpoint': String(uc) });
      const row = (id, building, name, cat, p) => ({ id, building, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: p });
      const A = 'Alpha Library';
      const B = 'Beta Library';
      const ahuPts = { 'Supply Air Temp': '55 F', 'Return Air Temp': '72 F', 'Duct Static Pressure': '1.1 in H2O', 'Outside Air Dry Bulb': '61 F', 'Outside Air Enthalpy': '25', 'Building Static Pressure': '0.05', 'High Building Static Pressure Alarm': 'Off', 'Low Building Static Pressure Alarm': 'Off' };
      const rows = [
        row('a1', A, 'AHU-1', 'ahu', ahuPts),
        row('a2', A, 'AHU-2', 'ahu', ahuPts),
        row('av1', A, 'VAV-101', 'vav', sp(70, 74, 55, 85)),
        row('av2', A, 'VAV-102', 'vav', sp(70, 75, 55, 85)),
        row('av3', A, 'VAV-103', 'vav', sp(68, 74, 60, 90)),
        row('av4', A, 'Electrical Room VAV-104', 'vav', sp(65, 85, 50, 95)),
        row('ah1', A, 'UH-5', 'heater', pts({ 'Setpoint / Heating Occupied Setpoint': '66', 'Unit Heater 1 Status': 'On', 'Unit Heater 1 Enable': 'On' })),
        row('as1', A, 'Outside Air Conditions', 'sensor', { 'Outside Air Dry Bulb': '61 F', 'Outside Air Enthalpy': '25' }),
        row('adhw', A, 'Domestic Hot Water Pump', 'dhw', { 'Domestic Hot Water Pump Enable': 'On', 'Domestic Hot Water Pump Status': 'On', 'Domestic Hot Water Temperature': '120 F' }),
        row('ael', A, 'Exterior Lighting', 'lighting', { 'Exterior Lighting 1 Enable': 'On', 'Exterior Lighting 2 Enable': 'On', Schedule: 'On' }),
        row('ail', A, 'Interior Lighting 1', 'lighting', { 'Load 1 CMD': 'On', 'Load 1 Status': 'On', Schedule: 'On' }),
        row('b1', B, 'AHU-1', 'ahu', { 'Supply Air Temp': '55 F' }),
        row('bh1', B, 'UH-1 & UH-2', 'heater', { 'Unit Heater 1 Status': 'On', 'Unit Heater 2 Status': 'On', 'Unit Heater 1 Amperage': '1', 'Unit Heater 2 Amperage': '1' }),
        row('bh2', B, 'UH-3 & UH-4', 'heater', { 'Unit Heater 1 Status': 'On', 'Unit Heater 2 Status': 'On', 'Unit Heater 3 Amperage': '1', 'Unit Heater 4 Amperage': '1' }),
        row('bh3', B, 'Book Drop Heaters', 'monitoring', { 'Radiant Heater 1 Enable': 'On', 'Radiant Heater 1 Status': 'On', 'Radiant Heater 2 Enable': 'On', 'Radiant Heater 2 Status': 'On' }),
        row('bh4', B, 'First Floor Perimeter Heat', 'heater', { 'Heating Enable': 'On', 'Perimeter Heat 1 Valve Command': '0' }),
        row('bh5', B, 'Second Floor Perimeter Heat', 'heater', { 'Heating Enable': 'On', 'Perimeter Heat 1 Valve Command': '0' }),
        row('bb1', B, 'Baseboard Program', 'monitoring', { 'Baseboard Heaters Enable': 'On', 'Baseboard Heater 1 Status': 'On', 'Baseboard Heater 2 Status': 'On' }),
      ];
      projects.push({ id: PID, name: 'Synthetic Check Libraries', client: 'Synthetic', type: 'Library', start: '2025-01-01' });
      localStorage.setItem('en_projects', JSON.stringify(projects));
      await DB.set('en_eqmatrix_' + PID, { rows, importedAt: null, buildings: [A, B] });
      await DB.set('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      await DB.set('en_auditseq_' + PID, {
        rows: [
          { id: 'sat_fixed_override', status: 'enabled', value: 60, library: A, equipName: 'AHU-1', source: 'Screenshot 1' },
          { id: 'sp_fixed', status: 'enabled', value: 1, library: A, equipName: 'AHU-2', source: 'Screenshot 2' },
          { id: 'terminal_dat_control', status: 'available_not_enabled', library: A, equipName: 'VAV-101', source: 'Screenshot 3' },
        ],
        updated: '2026-12-09',
      });
      const d = collectASHRAE36Data(PID, '2026-12-09', null);
      const plain = (html) => new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html').body.textContent.replace(/\s+/g, ' ');
      const all = { cover: true, executive: true, costEstimate: true, setpointReview: true, pointInventory: true, detailed: true, building: true };
      const detailed = plain(generateASHRAE36AuditHTML(d, { cover: true, executive: true, costEstimate: true, setpointReview: true, pointInventory: true, detailed: true }));
      const simple = plain(generateASHRAE36AuditHTML(d, { cover: true, executive: true, costEstimate: true, building: true, setpointReview: true, pointInventory: true }));
      const sb = _a36SetpointBuildingRows(d).buildingRows.filter((r) => r.name === A)[0];
      return { detailed, simple, avgHeat: sb.avgHeat, avgCool: sb.avgCool, avgUnoccHeat: sb.avgUnoccHeat, otherUnits: sb.otherUnits, defaults: JSON.stringify(EM_SP_DEFAULTS.unocc) };
    });
    const T = R.detailed;
    if (process.env.DUMP) require('fs').writeFileSync(process.env.DUMP, R.detailed + String.fromCharCode(10) + '=== SIMPLE ===' + String.fromCharCode(10) + R.simple);
    const S = R.simple;
    ok(Math.abs(R.avgHeat - 69.3333) < 0.01 && Math.abs(R.avgCool - 74.3333) < 0.01, 'A9: the average occupied setpoints use the 3 judged zones (the electrical room is left out of the average as it is of the count): ' + R.avgHeat + ' / ' + R.avgCool);
    ok(/The count and the averages leave out one mechanical, electrical or network room/.test(S), 'A9: the Appendix A text says the averages leave the room out');
    ok(R.otherUnits.length === 1 && R.otherUnits[0].name === 'UH-5', 'A10: the heater UH-5 reports setpoints and is no zone terminal unit: it is named as left out: ' + JSON.stringify(R.otherUnits));
    ok(/leave out one other unit that reports setpoints \(UH[-\u2011]5\)/.test(T) && /leave out one other unit that reports setpoints \(UH[-\u2011]5\)/.test(S), 'A10: the chapter opportunity and Appendix A name the unit left out of the zone count');
    ok(/two radiant heaters, two baseboard heaters and four unit heaters/.test(T) && !/(?:eight|nine) heaters/.test(T.split('System Overview')[1] || ''), 'A6: the chapter and the overview name the kinds of heaters');
    ok(/enables the \w+ heaters that share an enable point together with the other heaters of their program|enables the heaters of each program together/.test(T), 'A6: the shared Enable point is said as "together"');
    ok(/The building automation system enables the pump\. The other points of this equipment are monitoring points\./.test(T) && !/This equipment has monitoring points only\. [^]*Domestic Hot Water Pump/.test(T), 'A8: domestic hot water with an Enable point is not "monitoring points only"');
    ok(/both have relay or load command points/.test(T), 'A7: the lighting sentence names relay or load command points');
    ok(/building static pressure is too high or too low/.test(T) && !/duct static pressure is too high or too low/.test(T), 'A1: the report says the building static pressure alarm, not a duct static pressure alarm');
    ok(/outdoor air temperature and enthalpy values from the building outdoor air program/.test(T) && !/outdoor air enthalpy sensor/.test(T), 'B4: the outdoor air values are from the building program, not a sensor of the unit');
    ok(!/The Control Service Company standard terminal unit sequence includes/.test(T) && !/standard terminal unit sequence includes/.test(S), 'B6: no "standard terminal unit sequence includes" claim');
    ok(/point entries in all/.test(T) || !/ points in all\./.test(T), 'B7: the total says "point entries"');
    ok(/Standard|standard/.test(T) && new RegExp('unoccupied, by heating source: 55°F heating / 85°F cooling for hot water or gas heat; 60°F heating / 85°F cooling for electric reheat; 65°F heating / 85°F cooling for electric heat, heat pump or VRF heat').test(S), 'B3: the Appendix A header gives the unoccupied standard by heating source, from EM_SP_DEFAULTS (' + R.defaults + ')');
    ok(/Supply air temperature setpoint override|Duct static pressure setpoint override/.test(T), 'B9: the summary row uses the chapter words "setpoint override"');
    ok(!/reset overridden/.test(T), 'B9: no "reset overridden" in the Audit Report');

    // ---- B1 / B2 guard tests: the Audit Report text holds no recommendation and no ASHRAE 36 note outside its section ----
    for (const [label, text] of [['Detailed', T], ['Simple', S]]) {
      const stripped = text.replace(/The Service Proposal that follows this audit recommends work on \d+ of them\./g, '');
      const hits = stripped.match(/\brecommend(?:s|ed|ing)?\b|The opportunity is to|Enable the disabled sequences/gi) || [];
      ok(hits.length === 0, 'B1 guard (' + label + '): no "recommend", "opportunity is to" or "Enable the disabled sequences" outside the sentence that names the Service Proposal: ' + hits.slice(0, 3).join(' | '));
      ok(!/Not an ASHRAE 36 item/.test(text), 'B2 guard (' + label + '): no "Not an ASHRAE 36 item" note');
      const calls = text.match(/ASHRAE 36 calls for/g) || [];
      const inReadiness = (text.match(/own readiness measure\. It counts the sensors and sequences that ASHRAE 36 calls for/g) || []).length;
      ok(calls.length === inReadiness, 'B2 guard (' + label + '): "ASHRAE 36 calls for" appears only in the ASHRAE 36 readiness text: ' + calls.length + ' of which ' + inReadiness + ' in it');
    }
    ok(/The Control Service Company standard zone setpoints are /.test(T), 'B1: "The Control Service Company standard zone setpoints are ..." replaces "recommends zone setpoints"');
    // D8: a unit name left out of the zone count is escaped where Appendix A prints it as HTML (the name is client data).
    const rawHtml = await page.evaluate(async () => {
      const PID = 900909;
      const em = emLoadMatrix(PID); // the matrix the report reads (cached in memory)
      em.rows.forEach((r) => {
        if (r.equipName === 'UH-5') r.equipName = 'UH-5 <b>X</b>';
      });
      return generateASHRAE36AuditHTML(collectASHRAE36Data(PID, '2026-12-09', null), { setpointReview: true });
    });
    if (process.env.DUMP_D8) require('fs').writeFileSync(process.env.DUMP_D8, rawHtml);
    ok(rawHtml.indexOf('<b>X</b>') < 0 && /UH[-‑]5 &lt;b&gt;X&lt;\/b&gt;/.test(rawHtml), 'D8: the left-out unit name is escaped in the Appendix A HTML');
    ok(errs.length === 0, 'no page error: ' + errs.slice(0, 2).join(' | '));
  } finally {
    await ctx.close();
  }
  console.log(fails ? 'FAILURES: ' + fails : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
