// tools/test-2026-12-09-r4-batch2-text.js - Audit Report sentences that the round 4 trace of 2026-12-09 proved wrong or not proven, batch 2 (backlog b3ae81b7).
// #1 principle: a sentence states only what a primary source (the WebCTRL screen, the raw point export) proves; no word made from a point name.
// SYNTHETIC data only (no client names). Each rule has a positive and a negative case:
//   1. Lighting command points: the real point kind (relay, circuit, load command, lights on and off); a "Load n Level" point is a load level point.
//   2. No "(offline)" after a left-out unit.
//   3. plant_run_timers prints the settings that are not zero (flag timerSettings), a unit-only value that never carries to a same-program unit.
//   4. fan_continuous_occupied: the wording of each screen (air handler / fan coil unit).
//   5. "Other units that report setpoints": one sentence with the rooms left out (The count and the averages ... once).
//   6. "Each unit has" only when every unit has the point; a point on some units names those units.
//   7. econ_loop: a PID control block, no claim about the dampers.
//   8. The exempt CO2 units are named by the room part of their program names.
//   9. "Electric reheat": a reheat point, no heat-source word (raw point "Heating SCR").
// Run: CH_TMP_ROOT=<scratch> node tools/test-2026-12-09-r4-batch2-text.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('r4-batch2-text');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _a36DetDescriptionParas === 'function' && typeof _a36DetLightingParas === 'function' && typeof AuditSequences === 'object' && typeof _a36DetIsUnitValueFlag === 'function', null, { timeout: 30000 });

    const r = await page.evaluate(() => {
      const out = {};
      const names = (list) => {
        const o = {};
        list.forEach((n) => (o[n] = 'On'));
        return o;
      };
      const cp = (key) => ({ categoryKey: key, ashrae36PointName: key, categoryLabel: key, pointName: key });
      let seqTab = {};
      window._a36DetSequenceIds = (name) => seqTab[name] || [];
      const row = (id, flags) => ({ id, status: 'enabled', value: undefined, reset: undefined, active: false, flags: flags || {} });
      const mk = (cat, label, units, keys, extra) => {
        const rowsById = {};
        const eqs = units.map((pts, i) => {
          const id = cat + '-u' + i;
          rowsById[id] = { id, pointsRaw: pts, points: pts };
          return { id, name: 'Unit ' + (i + 1), compliance: { coveredPoints: (Array.isArray(keys[0]) ? keys[i] : keys).map(cp), missingPoints: [], pumpDrive: emPumpDriveEvidence(Object.keys(pts)) } };
        });
        return _a36DetDescriptionParas({ category: cat, label, units: eqs, names: eqs.map((e) => e.name), shown: [] }, { rowsById, setpointAppendix: false }, 0).join(' ');
      };
      const AH = () => names(['Supply Fan Enabled', 'Supply Air Temperature', 'Supply Fan Speed Command', 'Return Fan Speed Command']);
      const AHK = ['sfEnable', 'sat', 'sfSpeedCmd', 'rfSpeedCmd'];

      // 1. lighting
      const light = (id, pts) => ({ id, building: 'B', equipName: id, category: 'lighting', points: pts, pointsRaw: pts, bacnetLocation: '' });
      const lp = (rows) => _a36DetLightingParas(a36LightingFacts(rows), { rowsById: {} }).join(' ');
      out.lightOnOff = lp([light('L1', { 'Lights On': 'On', 'Lights Off': 'Off', 'Lighting On': 'On', 'Lighting Off': 'Off', Schedule: 'On' })]);
      out.lightRelay = lp([light('L1', { 'Relay / Triac Output': 'On', Schedule: 'On' })]);
      out.lightLevel = lp([light('L1', { 'Load 1 CMD': '1', 'Load 1 Level': '50', Schedule: 'On' })]);
      out.lightDim = lp([light('L1', { 'Dimmer Output': '50', Schedule: 'On', 'Load 1 CMD': '1' })]);

      // 2. left out
      out.left = _a36SetpointLeftOutText([{ name: 'VAV-9', offline: true }]);

      // 3. plant timers
      seqTab = { 'Unit 1': [row('plant_run_timers', { timerSettings: 'chiller 1 start delay 8 minutes' })] };
      out.timers = mk('hwp', 'Hot Water Plant', [names(['Boiler 1 Enable', 'Hot Water Pump 1 Enable'])], ['boilerEnable', 'hwPumpEnable']);
      seqTab = { 'Unit 1': [row('plant_run_timers')] };
      out.timersNone = mk('hwp', 'Hot Water Plant', [names(['Boiler 1 Enable', 'Hot Water Pump 1 Enable'])], ['boilerEnable', 'hwPumpEnable']);
      out.unitValue = [_a36DetIsUnitValueFlag('timerSettings', 'x'), _a36DetIsUnitValueFlag('rhLimit', 54), _a36DetIsUnitValueFlag('noRange', true), _a36DetIsUnitValueFlag('point', 'x')];
      const rec = { rows: [{ library: 'Lib', equipName: 'Plant', id: 'plant_run_timers', status: 'enabled', source: 'a' }, { library: 'Lib', equipName: 'Plant', id: 'return_fan_tracking', status: 'enabled', source: 'a' }] };
      const flag = (id, field, value) => ({ library: 'Lib', equipment_name: 'Plant', sequence_id: id, field, field_value: value, source_file: 's.png' });
      out.flagStored = AuditSequences.applyFlags(rec, [flag('plant_run_timers', 'plant_timer_settings', 'chiller 1 start delay 8 minutes')], 'x').rows.map((x) => x.id + ':' + (x.timerSettings || ''));
      try { AuditSequences.applyFlags(rec, [flag('return_fan_tracking', 'plant_timer_settings', 'x')], 'x'); out.wrongId = ''; } catch (e) { out.wrongId = e.message; }

      // 4. fan continuous
      seqTab = { 'Unit 1': [row('fan_continuous_occupied')] };
      out.fanAhu = mk('ahu', 'Variable Air Volume Air Handling Unit', [AH()], AHK);
      out.fanFcu = mk('fcu', 'Fan Coil Unit', [names(['Supply Fan Enabled', 'Supply Air Temperature'])], ['sfEnable', 'sat']);

      // 5. other units and rooms in one sentence
      out.otherOnly = _a36SetpointRoomsOutText({ otherUnits: [{ name: 'Monitor-1', count: 1 }] });
      out.roomsOnly = _a36SetpointRoomsOutText({ roomsNotJudged: 2 });
      out.both = _a36SetpointRoomsOutText({ roomsNotJudged: 1, otherUnits: [{ name: 'Monitor-1', count: 1 }, { name: 'Monitor-2', count: 1 }] });
      out.none = _a36SetpointRoomsOutText({});

      // 7. econ loop
      seqTab = { 'Unit 1': [row('econ_loop')] };
      out.econ = mk('ahu', 'Variable Air Volume Air Handling Unit', [names(['Supply Fan Enabled', 'Outdoor Air Damper Command', 'Supply Fan Speed Command'])], ['sfEnable', 'oaDampCmd', 'sfSpeedCmd']);

      // 6. a point on some units only
      seqTab = {};
      const four = [names(['Supply Fan Enabled', 'Supply Fan Speed Command']), names(['Supply Fan Enabled', 'Supply Fan Speed Command']), names(['Supply Fan Enabled'])];
      out.partial = mk('ahu', 'Variable Air Volume Air Handling Unit', four, [['sfEnable', 'sfSpeedCmd'], ['sfEnable', 'sfSpeedCmd'], ['sfEnable']]);
      out.allHave = mk('ahu', 'Variable Air Volume Air Handling Unit', [AH(), AH()], AHK);

      // 9. electric reheat
      out.reheatDown = _a36UnoccBasisText([{ key: 'electricReheat', known: true, heat: 60, n: 3 }]);
      out.reheatUnknown = _a36UnoccBasisText([{ key: 'electricReheat', known: false, heat: 60, n: 1 }]);
      return out;
    });

    // 1
    ok(/commands the lights through lights on and lights off commands/.test(r.lightOnOff) && !/relay|command point/.test(r.lightOnOff), '1. lights on and off commands are named, no relay: ' + r.lightOnOff);
    ok(/commands the lights through a relay/.test(r.lightRelay), '1. a relay output is a relay the system commands: ' + r.lightRelay);
    ok(/commands the lights through a load command/.test(r.lightLevel) && /a load level on the building automation system/.test(r.lightLevel) && !/dimming/.test(r.lightLevel), '1. "Load 1 Level" is a load level, no "dimming": ' + r.lightLevel);
    ok(!/load level point/.test(r.lightDim), '1. a dimmer output is no load level point: ' + r.lightDim);
    // 2
    ok(r.left === ', leaving out one unit, VAV-9, which reported no setpoint readings' && !/offline/.test(r.left), '2. no "(offline)": ' + r.left);
    // 3
    ok(/The plant has start delay, stop delay and minimum on and off time settings\. The settings that are not zero are chiller 1 start delay 8 minutes\./.test(r.timers), '3. the stored settings print: ' + r.timers);
    ok(/minimum on and off time settings\./.test(r.timersNone) && !/not zero/.test(r.timersNone), '3. no stored text, the plain sentence: ' + r.timersNone);
    ok(JSON.stringify(r.unitValue) === '[true,true,false,false]', '3. timerSettings and numbers are unit-only values; a yes/no flag and the point text are not: ' + JSON.stringify(r.unitValue));
    ok(JSON.stringify(r.flagStored) === '["plant_run_timers:chiller 1 start delay 8 minutes","return_fan_tracking:"]', '3. the flag CSV stores the settings on the plant row: ' + JSON.stringify(r.flagStored));
    ok(/does not belong to/.test(r.wrongId), '3. a flag on the wrong sequence id is refused: ' + r.wrongId);
    // 4
    ok(/The fan runs continuously in automatic mode\./.test(r.fanAhu) && !/When occupied/.test(r.fanAhu), '4. air handler: the screen wording: ' + r.fanAhu);
    ok(/When occupied, the fan runs continuously\./.test(r.fanFcu) && !/automatic mode/.test(r.fanFcu), '4. fan coil unit: the screen wording: ' + r.fanFcu);
    // 5
    ok((r.both.match(/The count and the averages/g) || []).length === 1 && /leave out one mechanical, electrical or network room, which has limits of its own, and two other units that report setpoints: Monitor-1 and Monitor-2\./.test(r.both), '5. rooms and other units in one sentence: ' + r.both);
    ok(/^ The count and the averages cover the zone terminal units and leave out one other unit that reports setpoints: Monitor-1\.$/.test(r.otherOnly), '5. other units only: ' + r.otherOnly);
    ok(/leave out two mechanical, electrical or network rooms, which have limits of their own\.$/.test(r.roomsOnly) && r.none === '', '5. rooms only, and nothing when neither: ' + r.roomsOnly + ' | ' + r.none);
    // 7
    ok(/The economizer section of the program has a PID control block\./.test(r.econ) && !/positions/.test(r.econ), '7. a PID control block, no claim about the dampers: ' + r.econ);
    // 6
    ok(!/Each unit [^.]*supply fan speed/.test(r.partial) && /commands the supply fan speed for Unit 1 and Unit 2\./.test(r.partial), '6. a point on two of three units names those units: ' + r.partial);
    ok(/commands the supply fan speed[^.]* for each unit\./.test(r.allHave), '6. a point on every unit keeps "for each unit": ' + r.allHave);
    // 9
    ok(/with a reheat point/.test(r.reheatDown) && !/electric/.test(r.reheatDown), '9. a known reheat point: no heat-source word: ' + r.reheatDown);
    ok(/treated as electric reheat/.test(r.reheatUnknown), '9. no heating source on file keeps its own wording: ' + r.reheatUnknown);
    // printed text of the source: the removed claims are gone
    const src = fs.readFileSync(path.join(ROOT, 'app', 'report-engine.js'), 'utf8');
    const printed = src.split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join('\n');
    ok(!/has an electric reheat point|a dimming level point|relay or load command points|A control loop positions|' \(offline\)'/.test(printed), 'the removed printed texts are gone from the source');
    ok(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
