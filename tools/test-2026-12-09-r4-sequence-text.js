// tools/test-2026-12-09-r4-sequence-text.js - Audit Report sentences that the round 4 trace of 2026-12-09 proved wrong or not proven (backlog b3ae81b7).
// #1 principle: a sentence states only what a primary source (the WebCTRL screen, the raw point export) proves; no word made from a point name.
// SYNTHETIC data only (no client names). Each rule has a positive and a negative case:
//   1. exhaust_occupancy_run: the screen says the occupancy status of the area served decides the automatic operation (not "the occupied schedule").
//   2. Lighting: the sentence names the point kind the unit has (lighting group vacant, occupancy sensor, occupancy status), never a made-up label.
//   3. return_fan_tracking: no "follows the supply fan"; the stored screen value prints (speed offset or multiplier), a row with no value prints nothing,
//      and the points sentence keeps the return fan speed command for a unit with no sentence.
//   4. hotdeck_oa_limit / hotdeck_oa_reset: "high limit" only where the screen says so; the other screen prints its own reset limit; the owner maps the text.
//   5. "different control programs" is gone: the raw export proves a different list of points (the text says "different equipment").
//   6. plant_run_timers and 7. min_airflow_by_mode state only that the settings exist.
// Run: CH_TMP_ROOT=<scratch> node tools/test-2026-12-09-r4-sequence-text.js   (exit 0 = all pass)
'use strict';
const fs = require('fs');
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
  const ctx = await launchBrowser('r4-sequence-text');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _a36DetDescriptionParas === 'function' && typeof _a36DetLightingParas === 'function' && typeof AuditSequences === 'object', null, { timeout: 30000 });

    const r = await page.evaluate(() => {
      const out = {};
      const names = (list) => {
        const o = {};
        list.forEach((n) => (o[n] = 'On'));
        return o;
      };
      const cp = (key) => ({ categoryKey: key, ashrae36PointName: key, categoryLabel: key, pointName: key });
      let seqTab = {};
      // 4b. the real reader: a stored hotdeck_oa_limit row that holds the screen's reset limit (oaBelow) reads as the reset below that limit (Cedar Roe AHU-1).
      {
        const realSget = window.sget;
        window.sget = (key, def) => (key === 'en_auditseq_P1' ? { rows: [{ library: 'Lib', equipName: 'AHU', id: 'hotdeck_oa_limit', status: 'enabled', source: 's.png', oaBelow: 50 }, { library: 'Lib', equipName: 'AHU2', id: 'hotdeck_oa_limit', status: 'enabled', source: 's.png' }] } : realSget(key, def));
        out.readLimitBelow = window._a36DetSequenceIds('AHU', 'Lib', 'P1').map((x) => x.id + ':' + x.flags.oaBelow);
        out.readLimitOnly = window._a36DetSequenceIds('AHU2', 'Lib', 'P1').map((x) => x.id);
        window.sget = realSget;
      }
      window._a36DetSequenceIds = (name) => seqTab[name] || [];
      const row = (id, flags) => ({ id, status: 'enabled', value: undefined, reset: undefined, active: false, flags: flags || {} });
      const mk = (cat, label, units, keys) => {
        const rowsById = {};
        const eqs = units.map((pts, i) => {
          const id = cat + '-u' + i;
          rowsById[id] = { id, pointsRaw: pts, points: pts };
          return { id, name: 'Unit ' + (i + 1), compliance: { coveredPoints: keys.map(cp), missingPoints: [], pumpDrive: emPumpDriveEvidence(Object.keys(pts)) } };
        });
        return _a36DetDescriptionParas({ category: cat, label, units: eqs, names: eqs.map((e) => e.name), shown: [] }, { rowsById, setpointAppendix: false }, 0).join(' ');
      };
      const AH = () => names(['Supply Fan Enabled', 'Supply Air Temperature', 'Supply Fan Speed Command', 'Return Fan Speed Command']);
      const AHK = ['sfEnable', 'sat', 'sfSpeedCmd', 'rfSpeedCmd'];

      // 1. exhaust fans
      seqTab = { 'Unit 1': [row('exhaust_occupancy_run')] };
      out.efOne = mk('ef', 'Exhaust Fan', [names(['Exhaust Fan Enable'])], ['schedule']);
      seqTab = { 'Unit 1': [row('exhaust_occupancy_run')], 'Unit 2': [row('exhaust_occupancy_run')] };
      out.efAll = mk('ef', 'Exhaust Fan', [names(['Exhaust Fan Enable']), names(['Exhaust Fan Enable'])], ['schedule']);

      // 3. return fan
      seqTab = { 'Unit 1': [row('return_fan_tracking', { returnFanOffset: 15 })] };
      out.rfOffset = mk('ahu', 'Variable Air Volume Air Handling Unit', [AH()], AHK);
      seqTab = { 'Unit 1': [row('return_fan_tracking', { returnFanRatio: 0.65 })], 'Unit 2': [] };
      out.rfRatioTwo = mk('ahu', 'Variable Air Volume Air Handling Unit', [AH(), AH()], AHK);
      seqTab = { 'Unit 1': [row('return_fan_tracking')] };
      out.rfNoValue = mk('ahu', 'Variable Air Volume Air Handling Unit', [AH()], AHK);
      seqTab = {};
      out.rfNone = mk('ahu', 'Variable Air Volume Air Handling Unit', [AH()], AHK);

      // 4. hot deck
      seqTab = { 'Unit 1': [row('hotdeck_oa_reset', { oaBelow: 50 })] };
      out.hdBelow = mk('ahu', 'Variable Air Volume Air Handling Unit', [AH()], AHK);
      seqTab = { 'Unit 1': [row('hotdeck_oa_reset')] };
      out.hdNoValue = mk('ahu', 'Variable Air Volume Air Handling Unit', [AH()], AHK);
      seqTab = { 'Unit 1': [row('hotdeck_oa_limit')] };
      out.hdLimit = mk('ahu', 'Variable Air Volume Air Handling Unit', [AH()], AHK);

      // 6, 7
      seqTab = { 'Unit 1': [row('plant_run_timers')] };
      out.timers = mk('hwp', 'Hot Water Plant', [names(['Boiler 1 Enable', 'Hot Water Pump 1 Enable'])], ['boilerEnable', 'hwPumpEnable']);
      seqTab = { 'Unit 1': [row('min_airflow_by_mode')] };
      out.minAir = mk('ahu', 'Variable Air Volume Air Handling Unit', [AH()], AHK);
      seqTab = {};

      // 2. lighting: the point kind the unit has
      const light = (id, pts) => ({ id, building: 'B', equipName: id, category: 'lighting', points: pts, pointsRaw: pts, bacnetLocation: '' });
      const lp = (rows) => _a36DetLightingParas(a36LightingFacts(rows), { rowsById: {} }).join(' ');
      const vac = { Schedule: 'On', 'Lighting Group Status': 'On', 'Lighting Group Vacant': 'Off' };
      out.lightVacant = lp([light('L1', vac), light('L2', vac), light('L3', { Schedule: 'On', 'Lighting Group Status': 'On' })]);
      out.lightVacantOne = lp([light('L1', vac)]);
      out.lightSensor = lp([light('L1', { Schedule: 'On', 'Occupancy Sensor': 'On', 'Load 1 CMD': '1' })]);
      out.lightStatus = lp([light('L1', { Schedule: 'On', 'Occupancy Status': 'On', 'Load 1 CMD': '1' })]);
      out.lightNone = lp([light('L1', { Schedule: 'On', 'Load 1 CMD': '1' })]);

      // 4 and the flag fields: the owner
      const csvRow = (id, desc) => ({ library: 'Lib', equipment_name: 'AHU', sequence_id: id, status: 'enabled', description: desc, source_file: 's.png' });
      out.mapCedar = AuditSequences.mapRows([csvRow('sat_oa_reset', 'Hot deck supply air setpoint resets with outdoor air temperature; manual override is unchecked.')]).rows.map((x) => x.id);
      out.mapBv = AuditSequences.mapRows([csvRow('sat_oa_reset', 'Hot deck OA reset acts as a high limit on the request setpoint.')]).rows.map((x) => x.id);
      out.mapCold = AuditSequences.mapRows([csvRow('sat_oa_reset', 'Cold deck OA reset acts as a low limit on the request setpoint.')]).rows.map((x) => x.id);
      const rec = { rows: [
        { library: 'Lib', equipName: 'AHU', id: 'return_fan_tracking', status: 'enabled', source: 'a' },
        { library: 'Lib', equipName: 'AHU', id: 'hotdeck_oa_reset', status: 'enabled', source: 'a' },
        { library: 'Lib', equipName: 'AHU', id: 'plant_run_timers', status: 'enabled', source: 'a' },
      ] };
      const flag = (id, field, value) => ({ library: 'Lib', equipment_name: 'AHU', sequence_id: id, field, field_value: value, source_file: 's.png' });
      const applied = AuditSequences.applyFlags(rec, [flag('return_fan_tracking', 'return_fan_offset', '15'), flag('return_fan_tracking', 'return_fan_ratio', '0.65'), flag('hotdeck_oa_reset', 'hotdeck_oa_below', '50')], '2026-12-09T00:00:00Z');
      out.flagged = applied.rows.map((x) => x.id + ':' + (x.returnFanOffset === undefined ? '' : 'off=' + x.returnFanOffset) + (x.returnFanRatio === undefined ? '' : ',ratio=' + x.returnFanRatio) + (x.oaBelow === undefined ? '' : 'below=' + x.oaBelow));
      let wrongId = '';
      try {
        AuditSequences.applyFlags(rec, [flag('plant_run_timers', 'return_fan_ratio', '0.65')], 'x');
      } catch (e) {
        wrongId = e.message;
      }
      out.wrongId = wrongId;
      return out;
    });

    // 1
    ok(/In automatic mode, the occupancy status of the area that the exhaust fan serves starts and stops it\./.test(r.efOne), '1. one exhaust fan: the screen wording: ' + r.efOne);
    ok(/In automatic mode, the occupancy status of the area that each exhaust fan serves starts and stops it\./.test(r.efAll), '1. every exhaust fan of a group: "each exhaust fan": ' + r.efAll);
    ok(!/occupied schedule|on a schedule/.test(r.efOne + r.efAll), '1. no "occupied schedule" claim');
    // 3
    ok(/The return fan has a speed offset of 15%\./.test(r.rfOffset) && !/follows|times/.test(r.rfOffset), '3. offset from the stored screen value, no "follows": ' + r.rfOffset);
    ok(/On Unit 1 the return fan speed command is the supply fan speed command times 0\.65\./.test(r.rfRatioTwo) && !/follows/.test(r.rfRatioTwo), '3. multiplier from the stored value, the unit named: ' + r.rfRatioTwo);
    ok((r.rfRatioTwo.match(/return fan speed/g) || []).length === 2, '3. the unit with no sentence keeps its return fan speed in the commands sentence (2 mentions: sentence + commands): ' + r.rfRatioTwo);
    ok(!/return fan has a speed|return fan speed command is|follows/.test(r.rfNoValue) && !/return fan has a speed|return fan speed command is|follows/.test(r.rfNone), '3. a row with no stored value, or no row, prints no return fan sequence sentence: ' + r.rfNoValue + ' // ' + r.rfNone);
    ok((r.rfOffset.match(/return fan speed command/g) || []).length === 0, '3. a unit whose sentence prints does not repeat its return fan speed command in the points sentence: ' + r.rfOffset);
    // 4
    ok(/The hot deck setpoint resets when the outdoor air temperature is below 50°F\./.test(r.hdBelow) && !/high limit/.test(r.hdBelow), '4. the reset below N degrees, no high limit: ' + r.hdBelow);
    ok(!/hot deck/.test(r.hdNoValue), '4. no stored limit, no sentence: ' + r.hdNoValue);
    ok(JSON.stringify(r.readLimitBelow) === '["hotdeck_oa_reset:50"]' && JSON.stringify(r.readLimitOnly) === '["hotdeck_oa_limit"]', '4b. a stored high-limit row with the screen reset limit reads as the reset: ' + JSON.stringify([r.readLimitBelow, r.readLimitOnly]));
    ok(/The outdoor air temperature sets a high limit on the hot deck setpoint\./.test(r.hdLimit), '4. the screen that says high limit keeps it: ' + r.hdLimit);
    ok(JSON.stringify(r.mapCedar) === '["hotdeck_oa_reset"]' && JSON.stringify(r.mapBv) === '["hotdeck_oa_limit"]' && JSON.stringify(r.mapCold) === '["colddeck_oa_limit"]', '4. the owner maps a hot deck description by its own words: ' + JSON.stringify([r.mapCedar, r.mapBv, r.mapCold]));
    ok(JSON.stringify(r.flagged) === '["return_fan_tracking:off=15,ratio=0.65","hotdeck_oa_reset:below=50","plant_run_timers:"]', '3/4. the flag CSV stores the three screen values on their rows: ' + JSON.stringify(r.flagged));
    ok(/does not belong to/.test(r.wrongId), '3/4. a flag on the wrong sequence id is refused: ' + r.wrongId);
    // 6, 7
    ok(/The plant has start delay, stop delay and minimum on and off time settings\./.test(r.timers) && !/apply to the plant equipment/.test(r.timers), '6. plant timers: the settings exist: ' + r.timers);
    ok(/The minimum airflow has separate setpoints for fan only, cooling and heating\./.test(r.minAir) && !/depends on the operating mode/.test(r.minAir), '7. minimum airflow: separate setpoints: ' + r.minAir);
    // 2
    ok(/a lighting group vacant status on two of the three units/.test(r.lightVacant) && /shows [^.]*a lighting group vacant status/.test(r.lightVacantOne), '2. "Lighting Group Vacant" is named as a lighting group vacant status: ' + r.lightVacant + ' // ' + r.lightVacantOne);
    ok(!/occupancy status/.test(r.lightVacant + r.lightVacantOne + r.lightSensor), '2. no "occupancy status" label where no point has that name');
    ok(/an occupancy sensor reading/.test(r.lightSensor) && /an occupancy status\b/.test(r.lightStatus) && !/vacant/.test(r.lightSensor + r.lightStatus + r.lightNone), '2. each real point kind keeps its own label (sensor reading, status): ' + r.lightSensor + ' // ' + r.lightStatus);
    ok(!/occupancy sensor point|occupancy status point|vacant point/.test(r.lightNone), '2. a unit with no occupancy point states none: ' + r.lightNone);
    // 5
    const src = fs.readFileSync(path.join(ROOT, 'app', 'report-engine.js'), 'utf8');
    const printed = src.split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join('\n');
    ok(!/different control programs?/.test(printed), '5. no printed text says "different control program(s)"; the raw export proves only a different list of points');
    ok((printed.match(/has a different setup on the building automation system|have a different setup on the building automation system/g) || []).length >= 4, '5. the four texts say "a different setup on the building automation system"');
    ok(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
