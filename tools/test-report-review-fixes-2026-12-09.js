// tools/test-report-review-fixes-2026-12-09.js: fail-first tests of the Audit Report review fixes of 2026-12-09 (items A1-A4, A6-A10, B1-B4, B6, B7, B9).
//   A1 duct static alarm is not a building static alarm       A2 a pump needs status/enable/speed evidence      A3 points of a one-fan program belong to that fan
//   A4 "marked Active" only with a stored Active flag         A6 heater kinds named, shared enable said          A7 "Exterior Lighting n Enable" is a command point
//   A8 domestic hot water with an Enable point                A9 averages use the zones the count judges         A10 units left out of the zone count are named
//   B1 no recommendation in the Audit Report                  B2 no "Not an ASHRAE 36 item" note, "calls for" only in its own section
//   B3 unoccupied standard by heating source (from EM_SP_DEFAULTS)   B4 outdoor air values come from the building program   B6 no "standard sequence includes" claim
//   B7 "point entries"                                         B9 summary override rows use the chapter words
//   D1 flag CSV import (audit-sequences.js)   A5 warm-up / cool-down cycle not enabled (flag fields)   B5 override names its own point   D2 CO2 no range   D3 low-limit actions   D4 economizer high limit
//   D5 proposal wording   D6 power meter guard   C1 monthly table: months estimated from annual totals
// SYNTHETIC names only (no client or library names). Headless bundled Chromium.
// Run: CH_TMP_ROOT=<scratch> node tools/test-report-review-fixes-2026-12-09.js   (exit 0 = all pass; APP_ROOT = the repo to test)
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
  const ctx = await launchBrowser('report-review-fixes');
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
      // A7: lighting relay count
      const lrow = (id, name, pts) => ({ id, building: 'X', category: 'lighting', equipName: name, location: '', points: pts, pointsRaw: pts });
      const lf = a36LightingFacts([lrow('l1', 'Exterior Lighting', { 'Exterior Lighting 1 Enable': 'On', 'Exterior Lighting 2 Enable': 'On', Schedule: 'On' }), lrow('l2', 'Interior Lighting', { 'Load 1 CMD': 'On', Schedule: 'On' })]);
      out.lightControl = lf.cnt.control;
      out.lightCount = lf.count;
      // 2026-12-10: the lighting occupancy sentence states points, not "follow the schedule alone"
      const ld = { portfolio: { totalLighting: 9 }, buildings: [{ name: 'Alpha', lighting: { exterior: [] } }], _a36AuditCtx: { model: { findings: [{ key: 'lightingOccupancy', lib: 'Alpha Library', units: 9, total: 9 }, { key: 'lightingOccupancy', lib: 'Beta Library', units: 2, total: 3 }] } } };
      out.lightOcc = _a36ExecLightingSentence(ld, true);
      // 2026-12-10: the terminal unit offline detector's text says what the point list holds
      out.epEco = (EM_SEQUENCE_DEFS.find((s) => s.key === 'ahu_economizer') || {}).ashrae36;
      return out;
    });
    ok(!/alone|follow/.test(f.lightOcc) && /At Alpha Library, all nine interior lighting units have a building automation system schedule, with no occupancy mode, occupancy sensor or override\./.test(f.lightOcc) && /At Beta Library, two of the three interior lighting units have a building automation system schedule, with no occupancy mode/.test(f.lightOcc), 'lighting occupancy sentence states the points, no "alone": ' + f.lightOcc);
    ok(f.epEco === '§5.16.2.3 and 5.16.4 to 5.16.6', 'economizer cites 5.16.2.3 and 5.16.4 to 5.16.6: ' + f.epEco);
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
    // r4 trace 2026-12-09: Appendix A prints "The count and the averages" once (one sentence for the room and the other unit).
    ok(/and one other unit that reports setpoints: UH[-\u2011]5\./.test(T) && /one mechanical, electrical or network room, which has limits of its own, and one other unit that reports setpoints: UH[-\u2011]5\./.test(S) && (S.match(/The count and the averages/g) || []).length === 1, 'A10: the chapter opportunity and Appendix A name the unit left out of the zone count');
    { const ov = (/Beta Library includes[^.]*\./.exec(T) || [''])[0]; ok(/one baseboard heater \(Baseboard Program\), one radiant heater \(Book Drop Heaters\) and two unit heaters/.test(ov) && !/four unit heaters/.test(ov) && !/ and [^,]* and /.test(ov), 'A6 (one program = one unit, Matt 2026-12-09): each heater program is one heater (UH-1 & UH-2 is one; the Baseboard Program and the Book Drop Heaters program are one each by R13): ' + ov); }
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(/The (building automation system|BAS) sends the pump an on\/off command and monitors the rest of this equipment\./.test(T) && !/The building automation system enables the pump/.test(T) && !/only monitors this equipment\. [^]*Domestic Hot Water Pump/.test(T), 'A8: domestic hot water with an Enable point is not "only monitored"');
    ok(/a load command[^.;]* on one of the/.test(T) && /an exterior lighting enable on one of the/.test(T), 'A7 (r4 trace 2026-12-09): the lighting sentence names the real command of each unit');
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(/gives an alarm for [^.]*building static pressure/.test(T) && !/building static pressure is too high or too low|duct static pressure is too high or too low|gives an alarm for [^.]*duct static pressure/.test(T), 'A1: the report states the building static pressure alarm, not a duct static pressure alarm and no "too high or too low" claim');
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(/outdoor air temperature and enthalpy readings/.test(T) && !/outdoor air enthalpy sensor|from the building outdoor air program/.test(T), 'B4: the outdoor air temperature and enthalpy are listed as readings, not a sensor of the unit and not a claim of the building program');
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
      // 2026-12-10: the readiness score text says what the audit checks, not what ASHRAE 36 calls for; no "factory" controller (the screen shows "Standalone Control Module").
      const calls = text.match(/ASHRAE 36 calls for/g) || [];
      ok(calls.length === 0, 'B2 guard (' + label + '): "ASHRAE 36 calls for" does not appear in the Audit Report text: ' + calls.length);
      const newScore = (text.match(/own readiness measure\. It counts the sensors and sequences that the audit checks for each type of equipment\./g) || []).length;
      ok(newScore >= 1, 'B2 guard (' + label + '): the readiness score definition says "that the audit checks for each type of equipment": ' + newScore);
      ok(!/factory controller/.test(text), 'B2 guard (' + label + '): no "factory controller" in the Audit Report text');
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
    // A10: a left-out unit name drops the library tag of the BAS name ("UH-5 - Alpha" in Alpha Library prints "UH-5").
    const taggedName = await page.evaluate(() => {
      const PID = 900909;
      emLoadMatrix(PID).rows.forEach((r) => {
        if (/^UH-5\b/.test(r.equipName)) r.equipName = 'UH-5 - Alpha';
      });
      const row = _a36SetpointBuildingRows(collectASHRAE36Data(PID, '2026-12-09', null)).buildingRows.filter((x) => x.name === 'Alpha Library')[0];
      return row && row.otherUnits.map((u) => u.name).join(',');
    });
    ok(taggedName === 'UH-5' || taggedName === 'UH‑5', 'A10: the left-out unit name has no library tag: ' + taggedName);
    // A10 / C5: a left-out name with its own room in parentheses keeps every bracket (the list follows a colon, so no outer bracket is removed).
    const parenText = await page.evaluate(() => _a36DetNormalizeText(_a36SetpointOtherUnitsText({ otherUnits: [{ name: 'DOAS-1', count: 1 }, { name: 'CUH-1 (Entry 020)', count: 1 }] })));
    ok(/report setpoints: DOAS[-\u2011]1 and CUH[-\u2011]1 \(Entry 020\)\.$/.test(parenText) && !/\(\(|\)\)/.test(parenText), 'A10: the list of left-out units keeps the room in parentheses: ' + parenText);
    // Matt 2026-12-09 (Blue Valley): a hot water plant with no pump speed point says that the system only starts and stops its pumps.
    const pumpHead = await page.evaluate(() => _a36DetHeadline({ label: 'Hot Water Pump Differential Pressure Reset', missing: ['Hot Water Differential Pressure', 'Hot Water Pump Speed'], missingKeys: ['hwdp', 'hwPumpSpeed'], total: 1 }, { label: 'Hot Water Plant', category: 'hwp' }, 1, 'seq', {}));
    ok(/^The hot water plant lacks the hot water differential pressure and hot water pump speed points for hot water pump differential pressure reset: the building automation system only starts and stops its pumps\.$/.test(pumpHead), 'pump sentence names the start/stop fact: ' + pumpHead);

    // ---------------- D1 / A4 / A5 / B5 / D2 / D3 / D4: the flag CSV and the sentences it changes (second synthetic project) ----------------
    const G = await page.evaluate(async () => {
      const PID = 900910;
      const projects = JSON.parse(localStorage.getItem('en_projects') || '[]');
      const L = 'Gamma Library';
      const ahu = { 'Supply Air Temp': '55 F', 'Return Air Temp': '72 F', 'Duct Static Pressure': '1.1 in H2O', 'Outside Air Dry Bulb': '61 F' };
      const row = (id, name) => ({ id, building: L, category: 'ahu', equipName: name, location: '', controllerType: 'Sample Controller', points: ahu, pointsRaw: ahu });
      projects.push({ id: PID, name: 'Synthetic Flag Libraries', client: 'Synthetic', type: 'Library', start: '2025-01-01' });
      localStorage.setItem('en_projects', JSON.stringify(projects));
      await DB.set('en_eqmatrix_' + PID, { rows: [row('g1', 'AHU-1'), row('g2', 'AHU-2'), row('g3', 'AHU-3')], importedAt: null, buildings: [L] });
      await DB.set('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      const base = (id, name, extra) => Object.assign({ id, status: 'enabled', library: L, equipName: name, source: 'Screenshot 1' }, extra || {});
      const stored = {
        rows: [
          base('mode_fixed_setpoints', 'AHU-1'), base('mode_fixed_setpoints', 'AHU-2'), base('mode_fixed_setpoints', 'AHU-3'),
          base('sat_fixed_override', 'AHU-1', { value: 60 }),
          base('co2_ventilation_reset', 'AHU-1'), base('co2_ventilation_reset', 'AHU-2'),
          base('low_limit_safety', 'AHU-1'), base('low_limit_safety', 'AHU-2'),
          base('econ_dry_bulb', 'AHU-3'), base('econ_enthalpy', 'AHU-3'), base('econ_diff_enthalpy', 'AHU-3'),
        ],
        updated: '2026-12-09',
      };
      const head = 'library,equipment_name,sequence_id,field,field_value,source_file';
      const line = (n, id, field, value) => [L, n, id, field, value, 'Screenshot 9'].join(',');
      const csv = [head,
        line('AHU-1', 'mode_fixed_setpoints', 'warmup_cycle_enabled', 'no'), line('AHU-1', 'mode_fixed_setpoints', 'cooldown_cycle_enabled', 'no'),
        line('AHU-1', 'mode_fixed_setpoints', 'warmup_fix', 'yes'), line('AHU-1', 'mode_fixed_setpoints', 'cooldown_fix', 'yes'),
        line('AHU-2', 'mode_fixed_setpoints', 'warmup_cycle_enabled', 'yes'), line('AHU-2', 'mode_fixed_setpoints', 'cooldown_cycle_enabled', 'yes'),
        line('AHU-3', 'mode_fixed_setpoints', 'warmup_cycle_enabled', 'no'), line('AHU-3', 'mode_fixed_setpoints', 'cooldown_cycle_enabled', 'yes'),
        line('AHU-1', 'sat_fixed_override', 'override_active', 'no'), line('AHU-1', 'sat_fixed_override', 'override_point', 'cold deck setpoint'),
        line('AHU-1', 'co2_ventilation_reset', 'co2_range_none', 'yes'),
        line('AHU-1', 'low_limit_safety', 'low_limit_opens_heating_valve', 'no'), line('AHU-2', 'low_limit_safety', 'low_limit_opens_heating_valve', 'yes'),
        line('AHU-3', 'econ_dry_bulb', 'econ_high_limit_dry_bulb', 'no'),
      ].join('\n');
      const out = {};
      const parsed = AuditSequences.readSequenceRows(csv);
      out.parsedRows = parsed.csvRows ? parsed.csvRows.length : parsed.error;
      const pv = AuditSequences.preview(parsed.csvRows, stored);
      out.canImport = pv.canImport;
      out.blockers = pv.blockers;
      // blockers: a flag for a unit with no stored row, an unknown field, a bad value, a field of another sequence
      const bad = (n, id, field, value) => AuditSequences.preview(AuditSequences.readSequenceRows(head + '\n' + line(n, id, field, value)).csvRows, stored);
      out.noRow = bad('AHU-9', 'mode_fixed_setpoints', 'warmup_fix', 'yes').canImport;
      out.unknownField = bad('AHU-1', 'mode_fixed_setpoints', 'warmup_color', 'yes').canImport;
      out.badValue = bad('AHU-1', 'mode_fixed_setpoints', 'warmup_fix', 'maybe').canImport;
      out.wrongId = bad('AHU-1', 'low_limit_safety', 'warmup_fix', 'yes').canImport;
      const built = AuditSequences.buildRecord(parsed.csvRows, stored, '2026-12-09T10:00:00.000Z').record;
      out.rowCount = built.rows.length;
      const find = (id, n) => built.rows.filter((r) => r.id === id && r.equipName === n)[0];
      out.flagRow1 = JSON.stringify(find('mode_fixed_setpoints', 'AHU-1'));
      out.activeFalse = find('sat_fixed_override', 'AHU-1').active === false;
      // a normal re-import of the same unit keeps the flags (mergeRecord carries them)
      const reimport = [{ library: L, equipment_name: 'AHU-1', sequence_id: 'sat_fixed_by_mode', status: 'enabled', description: '', source_file: 'Screenshot 1' }];
      let kept = null;
      try {
        const r2 = AuditSequences.buildRecord(reimport.map((x) => Object.assign({}, x)), built, '2026-12-09T11:00:00.000Z').record;
        const k = r2.rows.filter((r) => r.id === 'mode_fixed_setpoints' && r.equipName === 'AHU-1')[0];
        kept = k ? k.warmupCycle : 'no row';
      } catch (e) {
        kept = 'error ' + e.message;
      }
      out.reimportKept = kept;
      await DB.set('en_auditseq_' + PID, built);
      const d = collectASHRAE36Data(PID, '2026-12-09', null);
      const plain = (html) => new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html').body.textContent.replace(/\s+/g, ' ');
      out.text = plain(generateASHRAE36AuditHTML(d, { cover: true, executive: true, detailed: true })).replace(/\u00a0/g, ' ');
      // the same records without the flags (a record that holds no flag field says no more than before)
      await DB.set('en_auditseq_' + PID, stored);
      out.textNoFlags = plain(generateASHRAE36AuditHTML(collectASHRAE36Data(PID, '2026-12-09', null), { cover: true, executive: true, detailed: true })).replace(/\u00a0/g, ' ');
      return out;
    });
    if (process.env.DUMP_G) require('fs').writeFileSync(process.env.DUMP_G, JSON.stringify(G, null, 1));
    ok(G.parsedRows === 14 && G.canImport === true && G.blockers.length === 0, 'D1: the flag CSV (14 rows) reads and its preview can import: ' + G.parsedRows + ' ' + JSON.stringify(G.blockers));
    ok(G.noRow === false && G.unknownField === false && G.badValue === false && G.wrongId === false, 'D1: a flag with no stored row, an unknown field, a bad value or a field of another sequence blocks the import: ' + [G.noRow, G.unknownField, G.badValue, G.wrongId].join(','));
    ok(G.rowCount === 11 && G.activeFalse === true && /"warmupCycle":false/.test(G.flagRow1) && /"cooldownFix":true/.test(G.flagRow1), 'D1: the import writes the flags onto the stored rows and adds no row: ' + G.rowCount + ' ' + G.flagRow1);
    ok(G.reimportKept === false, 'D1: a normal sequence re-import keeps the flags of the same unit: ' + G.reimportKept);
    const GT = G.text;
    const GN = G.textNoFlags;
    // A4 / B5: the override with a stored "not active" flag and its own point name
    ok(!/marked Active/.test(GT) && /manual override of the cold deck setpoint/.test(GT), 'A4/B5: stored Active = no and point = cold deck setpoint: no "marked Active"; the sentence names the cold deck setpoint');
    ok(!/manual override of the cold deck setpoint/.test(GN), 'B5: with no stored point the sentence keeps the general noun (no invented point name)');
    // A5: warm-up and cool-down by cycle
    ok(/not enabled/.test(GT) && /warm-up and cool-down cycles are not enabled|warm-up cycle is not enabled|cool-down cycle is not enabled/.test(GT), 'A5: a cycle that is not enabled is said as not enabled: ' + (GT.match(/[^.]*cycles? (?:is|are) not enabled[^.]*\./g) || []).join(' | ').slice(0, 400));
    ok(!/Fixed supply air setpoints apply during warm-up and cool-down[^.]*AHU-1/.test(GT), 'A5: no fixed-setpoint claim for the unit whose cycles are not enabled');
    ok(/Fixed supply air setpoints/.test(GN), 'A5: a record with no flag field keeps the earlier sentence (no invented cycle fact)');
    // D2
    ok(/set with no range, so the minimum outdoor air does not change/.test(GT), 'D2: a CO2 reset with no range says so and does not claim a reset');
    ok(/minimum outdoor air (?:is reset|resets)/i.test(GT) || /reset on carbon dioxide/i.test(GT), 'D2: the unit with a range keeps the reset sentence');
    // D3
    ok(/stops the supply fan\./.test(GT) && /opens the heating valve/.test(GT), 'D3: low-limit sentences differ by unit: the stop-fan-only unit says only that, the valve unit says it opens the heating valve');
    // D4
    const dryHigh = (GT.match(/[^.]*high limit on[^.]*\./g) || []).join(' | ');
    ok(/above a high limit on outdoor air enthalpy\./.test(GT) && /above a high limit on outdoor air temperature or enthalpy\./.test(GN), 'D4: the high limit names enthalpy only when the dry bulb box is unchecked, and both with no flag: ' + dryHigh.slice(0, 300));

    // ---------------- D5 / D6 / C1: Service Proposal wording, the power meter guard, the monthly table note (synthetic) ----------------
    const P = await page.evaluate(async () => {
      const out = {};
      // D5 (a): a line whose root sequence folded another one is named by its own work
      const rootOpp = { key: 'ahu_sat_reset', kind: 'seq', label: 'Supply air temperature reset', lib: 'Delta Library', foldedKeys: ['ahu_min_oa'] };
      const progRow = { id: 'p1', phase: 2, seqKey: 'ahu_min_oa', item: 'Minimum Outdoor Air', qty: 1, lineTotal: 500, oppKey: 'ahu_min_oa' };
      const sd = { perTier: { recommended: [progRow] }, opps: [rootOpp] };
      const od = _rptA36OppDetail(sd, { rowToggles: {} }, 'recommended', null);
      out.foldLine = od.lines.map((l) => l.item + ' || ' + l.desc);
      const ownOpp = { key: 'ahu_sat_reset', kind: 'seq', label: 'Supply air temperature reset', lib: 'Delta Library' };
      const ownRow = { id: 'p2', phase: 2, seqKey: 'ahu_sat_reset', item: 'Supply Air Temperature Reset', qty: 1, lineTotal: 500 };
      out.ownLine = _rptA36OppDetail({ perTier: { recommended: [ownRow] }, opps: [ownOpp] }, { rowToggles: {} }, 'recommended', null).lines.map((l) => l.item);
      // D5 (c): a sensor line whose only device is another thing
      const sOpp = { key: 'discFlow', kind: 'sensor', label: 'Terminal Airflow Sensors', lib: 'Delta Library' };
      const sRow = { id: 's1', phase: 1, _pointKey: 'discFlow', item: 'Zone Controllers', deviceLabel: 'Zone Controllers', qty: 10, lineTotal: 900 };
      out.sensorLine = _rptA36OppDetail({ perTier: { recommended: [sRow] }, opps: [sOpp] }, { rowToggles: {} }, 'recommended', null).lines.map((l) => l.item + ' || ' + l.desc);
      const s2Row = { id: 's2', phase: 1, _pointKey: 'discFlow', item: 'Terminal Airflow Sensor', deviceLabel: 'Terminal Airflow Sensors', qty: 4, lineTotal: 400 };
      out.sensorSame = _rptA36OppDetail({ perTier: { recommended: [s2Row] }, opps: [sOpp] }, { rowToggles: {} }, 'recommended', null).lines.map((l) => l.item);
      // D5 (b): one name for the CO2 work of the air handlers in the monthly table and the install detail
      out.co2Name = _rptA36MeasureRowName('Occupancy-Based Ventilation (Air Handling Units)');
      out.co2Scope = _rptA36ScopeFirstUpper(_rptA36ScopeKeyName('demandCtrl'));
      out.otherName = _rptA36MeasureRowName('A label no sequence has');
      // D5 (g): the control point count says its two parts
      out.points = [_rptA36ExistingPointsLine(42, 9), _rptA36ExistingPointsLine(33, 0), _rptA36ExistingPointsLine(1, 0)];
      // C1: the monthly table says when the months are estimated from annual totals
      const saved = [window.svMonthlyEstimatedSavings, window._pricingUtilityBuildingId, window.buildingAnnualMonthsEstimated];
      const z = () => Array(12).fill(10);
      window.svMonthlyEstimatedSavings = () => ({ measures: [{ label: 'Economizer', usd12: z() }], overlap: Array(12).fill(0), total: z(), cost: z(), projected: z(), share: Array(12).fill(0.1), annual: { share: 0.1 }, year: 2025, buildings: [{ building: 'Delta Library' }, { building: 'Echo Library' }] });
      window._pricingUtilityBuildingId = (p, n) => (n === 'Delta Library' ? 'bd' : 'be');
      window.buildingAnnualMonthsEstimated = (p, b) => b === 'bd';
      try {
        out.monthly = _rptA36MonthlySavingsBlock({ option: { recommended: {} } }, 1, 'recommended', 'Recommended', 0).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
        window.buildingAnnualMonthsEstimated = () => true;
        out.monthlyAll = _rptA36MonthlySavingsBlock({ option: { recommended: {} } }, 1, 'recommended', 'Recommended', 0).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
        window.buildingAnnualMonthsEstimated = () => false;
        out.monthlyNone = _rptA36MonthlySavingsBlock({ option: { recommended: {} } }, 1, 'recommended', 'Recommended', 0).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      } finally {
        window.svMonthlyEstimatedSavings = saved[0];
        window._pricingUtilityBuildingId = saved[1];
        window.buildingAnnualMonthsEstimated = saved[2];
      }
      // D6 guard: a building with no power or electric meter row prints "Not installed"; a building with one prints "Installed"
      const PID = 900909;
      const d = collectASHRAE36Data(PID, '2026-12-09', null);
      out.power = d.buildings.map((b) => b.name + ':' + b.hasPowerMonitoring);
      return out;
    });
    if (process.env.DUMP_P) require('fs').writeFileSync(process.env.DUMP_P, JSON.stringify(P, null, 1));
    ok(P.foldLine.length === 1 && /^Delta Library: Minimum outdoor air$/.test(P.foldLine[0].split(' || ')[0]) && !/Programming: Minimum outdoor air\./.test(P.foldLine[0]), 'D5: a line of a folded sequence is named by its own work (Minimum outdoor air), not by the root (Supply air temperature reset), and the programming clause does not repeat the title: ' + P.foldLine.join(' | '));
    ok(P.ownLine.length === 1 && P.ownLine[0] === 'Delta Library: Supply air temperature reset', 'D5: a line of the root sequence keeps its name: ' + P.ownLine.join(' | '));
    ok(P.sensorLine.length === 1 && /^Delta Library: Terminal Airflow Sensors: zone controllers$/.test(P.sensorLine[0].split(' || ')[0]), 'D5: a sensor line whose only device is another thing says both: ' + P.sensorLine.join(' | '));
    ok(P.sensorSame.length === 1 && P.sensorSame[0] === 'Delta Library: Terminal Airflow Sensors', 'D5: a sensor line with its own sensor keeps the plain title: ' + P.sensorSame.join(' | '));
    ok(P.co2Name === P.co2Scope && P.co2Name === 'Occupancy-based ventilation (CO2)' && P.otherName === 'A label no sequence has', 'D5: the CO2 work has one name in the monthly table and the install detail, and other labels are unchanged: ' + P.co2Name + ' | ' + P.co2Scope + ' | ' + P.otherName);
    ok(/42 control points are not in the BAS point list and need programming only \(no device is priced\): 33 standalone and 9 inside device lines\./.test(P.points[0]) && !/standalone/.test(P.points[1]) && !/standalone/.test(P.points[2]), 'D5: the control point count says 33 standalone and 9 inside device lines when both exist, and nothing more when not: ' + P.points.join(' | '));
    ok(/Delta Library: the months are estimated from the annual total of the utility bills/.test(P.monthly) && !/Echo Library: the months are estimated/.test(P.monthly), 'C1: the note names the building whose months are estimated from an annual total: ' + (P.monthly.match(/[^.]*estimated from the annual total[^.]*\./) || ['none'])[0]);
    ok(/annual totals of the utility bills of 2025/.test(P.monthlyAll) && !/estimated from the annual total/.test(P.monthlyNone) && /utility bills of 2025/.test(P.monthlyNone), 'C1: the intro says "annual totals of the utility bills of 2025" when every building is estimated, and says nothing about it when none is');
    ok(P.power.join(',') === 'Alpha Library:false,Beta Library:false', 'D6 guard: a building with no power or electric meter row has no power monitoring ("Not installed"): ' + P.power.join(','));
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
