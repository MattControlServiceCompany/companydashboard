// tools/test-point-recognition-2026-12-03.js - the audit says a unit lacks a point ONLY when no raw point name on the unit matches it.
// WebCTRL-style names, SYNTHETIC rows only. Run: node tools/test-point-recognition-2026-12-03.js   (exit 0 = all pass)
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.join(__dirname, '..');
let failed = 0;
function check(cond, msg) {
  console.log((cond ? 'PASS ' : 'FAIL ') + msg);
  if (!cond) failed++;
}
const em = {
  console, window: {}, document: undefined, sget: (k, fb) => fb, sset: () => Promise.resolve(),
  DB: { get: (k, fb) => fb, set() {}, isReady: () => true }, getUDBldgs: () => [],
  getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }), showToast() {}, _escHtml: (s) => String(s),
};
vm.createContext(em);
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8'), em, { filename: 'app/equipment-matrix.js' });
em.window._emActivePid = 'synthetic';
let seq = 0;
const mkRow = (name, category, names) => {
  const pointsRaw = {};
  names.forEach((n) => { pointsRaw[n] = '1'; });
  return { id: 'r' + ++seq, building: 'Synthetic Hall', location: '', equipName: name, equipType: name, category, subtype: '', points: Object.assign({}, pointsRaw), pointsRaw, checks: {}, schema: 2 };
};
const comp = (name, category, names) => em.emComputeCompliance(mkRow(name, category, names), {}, []);
const covered = (c, key) => c.coveredPoints.some((p) => p.categoryKey === key);
const missing = (c, key) => c.missingPoints.some((p) => p.categoryKey === key);
const na = (c, key) => c.naPoints.some((p) => p.categoryKey === key);
// a raw name means the point: the point is covered and is NOT in the missing list (the Audit Report writes "lacks" from missingPoints only)
function recognised(label, category, names, key) {
  const c = comp('Synthetic Unit', category, names);
  check(covered(c, key) && !missing(c, key), label + ' -> ' + category + '.' + key);
}

// Manager 2026-12-03: a name with a word of another subject does not cover a key through the category of the unit (a wrong match hides a missing point).
// notRequired: the point is not scored (v472, Matt 2026-12-15: the domestic hot water temperature is a monitoring point, not an opportunity), so a wrong name must still not cover it, and it is not listed as missing either.
function notRecognised(label, category, names, key, notRequired) {
  const c = comp('Synthetic Unit', category, names);
  check(!covered(c, key) && (notRequired ? !missing(c, key) : missing(c, key)), label + ' does NOT cover ' + category + '.' + key);
}
notRecognised('"Zone Supply Air Temperature"', 'hwp', ['Zone Supply Air Temperature'], 'hwst');
notRecognised('"Natural Gas Pressure"', 'hwp', ['Natural Gas Pressure'], 'hwdp');
notRecognised('"Ph A DP ANI" (electrical phase)', 'hwp', ['Ph A DP ANI'], 'hwdp');
notRecognised('"Inverter Heater"', 'ahu', ['Inverter Heater'], 'sfStatus');
notRecognised('"Unit State AV"', 'ahu', ['Unit State AV'], 'sfStatus');
notRecognised('"Chiller room Ventilation"', 'chwp', ['Chiller room Ventilation'], 'chillerStatus');
notRecognised('"oaWetBulb" on a Domestic Hot Water unit', 'dhw', ['oaWetBulb'], 'dhwTemp', true);
notRecognised('"oaDewpoint" on a Domestic Hot Water unit', 'dhw', ['oaDewpoint'], 'dhwTemp', true);
// the bare names the rule allows
recognised('"Supply Temperature" on a hot water plant', 'hwp', ['Supply Temperature'], 'hwst');
recognised('"Supply Water Temperature" on a hot water plant', 'hwp', ['Supply Water Temperature'], 'hwst');
recognised('"Return Temperature" on a hot water plant', 'hwp', ['Return Temperature'], 'hwrt');
recognised('"Differential Pressure" on a hot water plant', 'hwp', ['Differential Pressure'], 'hwdp');
recognised('"Loop Differential Pressure" on a chilled water plant', 'chwp', ['Loop Differential Pressure'], 'chwdp');

// hot water plant
recognised('"HWP-1 Status"', 'hwp', ['HWP-1 Status'], 'hwPumpStatus');
recognised('"Heating Water Pump 1 Status"', 'hwp', ['Heating Water Pump 1 Status'], 'hwPumpStatus');
recognised('"Secondary Pump 1 Status"', 'hwp', ['Secondary Pump 1 Status'], 'hwPumpStatus');
recognised('"Pump 1 Status"', 'hwp', ['Pump 1 Status'], 'hwPumpStatus');
recognised('"Hot Water Pump 1 Amperage" (run proof by current)', 'hwp', ['Hot Water Pump 1 Amperage'], 'hwPumpStatus');
recognised('"Hot Water Pump 2 Amps"', 'hwp', ['Hot Water Pump 2 Amps'], 'hwPumpStatus');
recognised('"Heating Water Pump 1 Enable"', 'hwp', ['Heating Water Pump 1 Enable'], 'hwPumpEnable');
recognised('"Pump 1 Enable"', 'hwp', ['Pump 1 Enable'], 'hwPumpEnable');
recognised('"Hot Water Pump Enable"', 'hwp', ['Hot Water Pump Enable'], 'hwPumpEnable');
recognised('"HWP-1 Speed"', 'hwp', ['HWP-1 Speed'], 'hwPumpSpeed');
recognised('"Hot Water Pump 1 VFD Signal"', 'hwp', ['Hot Water Pump 1 VFD Signal'], 'hwPumpSpeed');
recognised('"Secondary Pump 1 Speed"', 'hwp', ['Secondary Pump 1 Speed'], 'hwPumpSpeed');
recognised('"Boiler 1 Stage 1"', 'hwp', ['Boiler 1 Stage 1'], 'boilerEnable');
recognised('"Burner Control Status"', 'hwp', ['Burner Control Status'], 'boilerStatus');
recognised('"Boiler 1 Status"', 'hwp', ['Boiler 1 Status'], 'boilerStatus');
recognised('"Hot Water Supply Temperature"', 'hwp', ['Hot Water Supply Temperature'], 'hwst');
recognised('"Hot Water Return Temperature"', 'hwp', ['Hot Water Return Temperature'], 'hwrt');
// chilled water plant
recognised('"Meter Supply Temperature"', 'chwp', ['Meter Supply Temperature'], 'chwst');
recognised('"Meter Return Temperature"', 'chwp', ['Meter Return Temperature'], 'chwrt');
recognised('"Differential Pressure"', 'chwp', ['Differential Pressure'], 'chwdp');
recognised('"Chiller 1 Run Enabled"', 'chwp', ['Chiller 1 Run Enabled'], 'chillerEnable');
recognised('"Chilled Water Pump 1 Amps"', 'chwp', ['Chilled Water Pump 1 Amps'], 'pchwpStatus');
// air handlers and rooftop units
recognised('"Supply Fan Amps"', 'ahu', ['Supply Fan Amps'], 'sfStatus');
recognised('"Supply Fan VFD Amps"', 'rtu', ['Supply Fan VFD Amps'], 'sfStatus');
notRecognised('"Unit Running" (no fan word; Manager 2026-12-03: sfStatus needs a fan subject)', 'rtu', ['Unit Running'], 'sfStatus');
recognised('"Supply Fan Speed Analog Output" is the speed command', 'ahu', ['Supply Fan Speed Analog Output'], 'sfSpeedCmd');
recognised('"Supply Fan Control Signal" is the speed command', 'ahu', ['Supply Fan Control Signal'], 'sfSpeedCmd');
recognised('"Heating Signal" is the heating output', 'rtu', ['Heating Signal'], 'htgValve');
recognised('"Heating Output Signal" is the heating output', 'ahu', ['Heating Output Signal'], 'htgValve');
recognised('"Outside Temperature"', 'ahu', ['Outside Temperature'], 'oat');
// one lone speed point covers one key: a command never counts as its own feedback (2026-12-29)
{
  const c = comp('Synthetic RTU', 'rtu', ['Supply Fan Speed']);
  check(covered(c, 'sfSpeed') && !covered(c, 'sfSpeedCmd'), 'a lone "Supply Fan Speed" covers the speed feedback, not the command: ' + JSON.stringify(c.coveredPoints.map((one) => one.categoryKey)));
  const c2 = comp('Synthetic RTU', 'rtu', ['Supply Fan Speed ANI']);
  check(covered(c2, 'sfSpeed') && !covered(c2, 'sfSpeedCmd'), 'a lone "Supply Fan Speed ANI" (a network input) covers the speed feedback, not the command: ' + JSON.stringify(c2.coveredPoints.map((one) => one.categoryKey)));
  const c3 = comp('Synthetic RTU', 'rtu', ['Supply Fan VFD Speed']);
  check(covered(c3, 'sfSpeedCmd') && !covered(c3, 'sfSpeed') && !missing(c3, 'sfSpeed'), 'a command-only "Supply Fan VFD Speed" stays a command: it is not counted as the feedback, and no speed point is reported missing (2026-12-30)');
}
// exhaust and terminal units
recognised('"Exhaust Fan Amps"', 'ef', ['Exhaust Fan Amps'], 'fanStatus');
recognised('"Exhaust Fan 1 Amperage"', 'ef', ['Exhaust Fan 1 Amperage'], 'fanStatus');
recognised('"Unit Enable" on a heater', 'heater', ['Unit Enable'], 'enable');
recognised('"Radiant Panel Enable" on a heater', 'heater', ['Radiant Panel Enable'], 'enable');

// a real status point wins over the current point
{
  const c = comp('Synthetic Plant', 'hwp', ['Hot Water Pump 1 Amperage', 'HWP-1 VFD Status']);
  const p = c.coveredPoints.find((x) => x.categoryKey === 'hwPumpStatus');
  check(p && p.pointName === 'HWP-1 VFD Status', 'a status point is kept when the pump also has a current point');
}

// NOT recognised: the names that say something else must still be reported as missing
{
  const c = comp('Synthetic Plant', 'hwp', ['HWP-1 Enabled, Status Is Off', 'Latched HWP-1 Run Status Failure', 'HWP-1 Disabled, Status Is On']);
  check(missing(c, 'hwPumpStatus'), 'alarm names ("Enabled, Status Is Off", "Run Status Failure") are not the pump status');
  const c2 = comp('Synthetic RTU', 'rtu', ['Exhaust Fan Amps', 'Relief Fan Amps', 'Return Fan Amps']);
  check(missing(c2, 'sfStatus'), 'an exhaust, relief or return fan current is not the supply fan status');
  const c3 = comp('Synthetic EF', 'ef', ['Exhaust Fan Enable']);
  check(missing(c3, 'fanStatus'), 'an exhaust fan enable is a command, not the fan status');
  const c4 = comp('Synthetic RTU', 'rtu', ['Supply Fan Feedback Speed Setpoint']);
  check(missing(c4, 'sfSpeedCmd') || !EM_LONE(c4), 'a name that is not the lone speed point does not fill the command');
}
function EM_LONE(c) { return covered(c, 'sfSpeedCmd'); }
// a unit that has none of the points is still reported as lacking them
{
  const c = comp('Synthetic Plant', 'hwp', ['Outside Air Dry Bulb']);
  check(missing(c, 'hwPumpStatus') && missing(c, 'hwPumpEnable') && missing(c, 'boilerStatus'), 'a plant with no pump or boiler point still lacks them');
}
// no water coil: electric (SCR), gas and refrigerant units never get a coil valve opportunity
{
  const scr = comp('Synthetic AHU', 'ahu', ['ERV SCR Heat', 'Supply Air Temperature']);
  check(!missing(scr, 'htgValve') && na(scr, 'htgValve'), 'electric (SCR) heat: no heating coil valve opportunity (N/A)');
  const gas = comp('Synthetic RTU', 'rtu', ['Heating Gas Valve']);
  check(!missing(gas, 'htgValve'), 'gas heat: no heating coil valve opportunity');
  const dx = comp('Synthetic RTU', 'rtu', ['Compressor 1 Status', 'Cooling Stage 1']);
  check(!missing(dx, 'clgValve') && na(dx, 'clgValve'), 'refrigerant (DX) cooling: no cooling coil valve opportunity (N/A)');
  const none = comp('Synthetic AHU', 'ahu', ['Supply Air Temperature']);
  check(missing(none, 'htgValve'), 'a unit with no heating evidence at all still lacks the heating coil valve');
}

// ── the parts classifier (emClassifyPoint): one type from the parts of the name, never a list of labels ─────────────────────────────────────
const cls = (n, v) => em.emClassifyPoint(n, v);
check(cls('Virtual Zone Temperature').subject === 'virtualZone' && cls('Zone Temp').subject === 'zone', '"Virtual Zone Temperature" and "Zone Temp" stay distinct subjects');
check(cls('Cooling Occupied Setpoint').measure === 'setpoint' && cls('Cooling Occupied Setpoint').mode === 'occupied', '"Cooling Occupied Setpoint" = setpoint, occupied mode');
check(cls('Setpoint / Cooling Occupied Setpoint').measure === 'setpoint', '"Setpoint / Cooling Occupied Setpoint" = setpoint');
check(cls('Zone Temperature Setpoint Adjust').measure === 'setpointAdjust', 'a setpoint adjust is its own measure');
check(cls('Hot Water Pump 1 Amps').measure === 'amps' && cls('Hot Water Pump 1 Amps').subject === 'hwPump', 'pump amps = amps of a hot water pump');
check(cls('Supply Fan Speed').measure === 'speed' && cls('Supply Fan Speed').subject === 'supplyFan', 'fan speed = speed of the supply fan');
check(cls('Economizer Position').subject === 'oaDamper', 'economizer position belongs to the outside air damper');
check(cls('Heating SCR Signal').subject === 'heatingCoil', 'SCR electric heat belongs to the heating coil');
check(cls('Latched HWP-1 Run Status Failure').measure === 'alarm', 'a latched failure is an alarm, not a status');
check(cls('Heat Request 1').measure === 'request', 'a request count is a request');
check(cls('ZN-T', '72.1 F').measure === 'temperature' && cls('XYZ 1', '4.5 A').measure === 'amps', 'a bare name is typed from its value unit');
// ── no "lacks" when a raw point matches ──────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const c = comp('Synthetic Plant', 'hwp', ['Heating Water Pump 1 Status', 'Hot Water System Supply Temp']);
  const v = em.emValidateUnitOpportunities(mkRow('Synthetic Plant', 'hwp', ['Heating Water Pump 1 Status']), c);
  check(!missing(c, 'hwPumpStatus') && !v.contradicted.some((x) => x.key === 'hwPumpStatus'), 'validation: a covered pump status is not a contradicted opportunity');
  const forced = em.emValidateUnitOpportunities(mkRow('Synthetic Plant', 'hwp', ['Hot Water Pump 1 Setting']), { missingPoints: [{ categoryKey: 'hwPumpStatus', categoryLabel: 'Primary Hot Water Pump Status' }], coveredPoints: [], naPoints: [] });
  check(forced.contradicted.length === 1 && forced.contradicted[0].candidates[0] === 'Hot Water Pump 1 Setting', 'validation: a "lacks" claim with a possible matching raw point is listed as contradicted');
}
// ── category from points; domestic hot water is its own type; name vs points conflict ─────────────────────────────────────────────────────────
{
  const plant = mkRow('Hot Water System - X', 'plumbing', ['Boiler 1 Status', 'Boiler 1 Enable', 'Hot Water Pump 1 Status', 'Hot Water Supply Temperature']);
  check(em.emPlantCategory(plant) === 'hwp', 'a row named "Hot Water System" whose points show boilers and pumps is a hot water plant');
  const cf = em.emCategoryConflict(plant);
  check(cf && cf.nameCategory === 'plumbing' && cf.pointsCategory === 'hwp' && cf.evidence.length > 0, 'name vs points conflict is recorded with the point evidence');
  const nameOnly = mkRow('Hot Water System - Y', 'plumbing', ['Status']);
  check(em.emPlantCategory(nameOnly) === 'plumbing' && em.emCategoryConflict(nameOnly) === null, 'a plant name alone (no plant points) does not make a plant, and records no conflict');
  const dhw = mkRow('Domestic Hot Water', 'plumbing', ['Domestic Hot Water Supply Temperature', 'Domestic Hot Water Pump Status', 'Domestic Hot Water Pump Enable']);
  check(em.emPlantCategory(dhw) === 'dhw', 'domestic hot water points = Domestic Hot Water type (not plumbing, not a plant)');
  const dhwPump = mkRow('Domestic Hot Water Pump', 'hwp', ['Domestic Hot Water Pump Status', 'Domestic Hot Water Pump Enable']);
  check(em.emPlantCategory(dhwPump) === 'dhw', 'a domestic hot water pump filed as a hot water plant is Domestic Hot Water');
  const rtuName = mkRow('RTU-1', 'rtu', ['Supply Air Temperature']);
  check(em.emCategoryConflict(rtuName) === null, 'an air unit with air points has no conflict');
  const cd = comp('Domestic Hot Water', 'dhw', ['Domestic Hot Water Supply Temperature', 'Domestic Hot Water Pump Status']);
  check(covered(cd, 'dhwTemp') && !missing(cd, 'dhwTemp'), 'a Domestic Hot Water unit with a temperature point does not lack it');
  const cl = comp('Domestic Hot Water', 'dhw', ['Domestic Hot Water Pump Status']);
  check(!covered(cl, 'dhwTemp') && !missing(cl, 'dhwTemp'), 'a Domestic Hot Water unit with no temperature point is not listed as missing it (v472: not a required point)');
  // Ruling 2026-12-03: when both exist, the supply temperature is the one named, not the return temperature.
  const cs = comp('Domestic Hot Water', 'dhw', ['Domestic Hot Water Return Temperature', 'Domestic Hot Water Supply Temperature']);
  const dhwTempCover = cs.coveredPoints.find((p) => p.categoryKey === 'dhwTemp');
  check(dhwTempCover && /supply/i.test(dhwTempCover.pointName), 'dhwTemp takes the Supply Temperature when a Return Temperature is listed first (' + (dhwTempCover && dhwTempCover.pointName) + ')');
  const cr = comp('Domestic Hot Water', 'dhw', ['Domestic Hot Water Return Temperature']);
  check(covered(cr, 'dhwTemp'), 'dhwTemp falls back to the Return Temperature when no supply exists');
}
// ── coverage of the classifier on a row ─────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const cv = em.emPointClassCoverage({ pointsRaw: { 'Supply Air Temperature': '', 'Zzq Qxw': '' } });
  // 2026-12-25: a point that only the Points panel can type is not "untyped" (the summary and the panel gave two answers for one point).
  const panelTyped = em.emPointClassCoverage({ category: 'ahu', pointsRaw: { 'Winter End Month': '"March" sensor', 'Response Time': '5 sec' } });
  check(panelTyped.unclassified.length === 0 && panelTyped.panelOnly === 2 && panelTyped.pct === 100, 'a point with a type in the Points panel counts as typed (' + JSON.stringify(panelTyped) + ')');
  check(cv.total === 2 && cv.classified === 1 && cv.unclassified[0] === 'Zzq Qxw' && cv.pct === 50, 'class coverage lists the unclassified names (' + JSON.stringify(cv) + ')');
}

// ── Manager 2026-12-03: an alarm limit is not a measured value; a hot water coil valve is not missing where the building has no hot water plant ──
notRecognised('"Low Supply Water Temperature" (an alarm limit)', 'dhw', ['Low Supply Water Temperature'], 'dhwTemp', true);
notRecognised('"High Supply Water Temperature" (an alarm limit)', 'dhw', ['High Supply Water Temperature'], 'dhwTemp', true);
notRecognised('"Low Supply Water Temperature" on a hot water plant', 'hwp', ['Low Supply Water Temperature'], 'hwst');
notRecognised('"High Supply Water Temperature" on a chilled water plant', 'chwp', ['High Supply Water Temperature'], 'chwst');
notRecognised('"Supply Water Temperature Limit" on a hot water plant', 'hwp', ['Supply Water Temperature Limit'], 'hwst');
recognised('"Supply Water Temperature" next to the limit', 'hwp', ['Low Supply Water Temperature', 'Supply Water Temperature'], 'hwst');
check(!covered(comp('Synthetic Unit', 'rtu', ['Low Return Air Humidity']), 'rhReturn'), '"Low Return Air Humidity" (an alarm limit) does NOT cover rtu.rhReturn');
// 2026-12-29 round 3: "CP / HP / PP Low Limit Run" is the run input of a pump low limit (chilled, hot, preheat water pump), not freeze protection.
notRecognised('"CP Low Limit Run" is a pump low limit run, not the freeze stat', 'ahu', ['CP Low Limit Run', 'HP Low Limit Run', 'PP Low Limit Run'], 'freezeStat');
recognised('"Low Limit Safety" is the freeze stat', 'ahu', ['Low Limit Safety'], 'freezeStat');
notRecognised('"Indoor RH Setpoint Low Limit" is not a freeze stat', 'ahu', ['Indoor RH Setpoint Low Limit'], 'freezeStat');
{
  // two buildings of one project: A has no plant at all, B has a hot water plant. The row-lookup cache is the one the app builds in emLoadMatrix.
  const rowA = mkRow('AHU-1', 'ahu', ['Supply Air Temperature', 'Supply Fan Status']);
  const rowB = mkRow('AHU-1', 'ahu', ['Supply Air Temperature', 'Supply Fan Status']);
  rowA.building = 'Hall A';
  rowB.building = 'Hall B';
  const plantB = mkRow('Boiler Plant', 'hwp', ['Hot Water Supply Temperature', 'Boiler 1 Status']);
  plantB.building = 'Hall B';
  const store = { rows: [rowA, rowB, plantB], importedAt: null, buildings: ['Hall A', 'Hall B'] };
  const em2 = Object.assign({}, { console, window: {}, document: undefined, sset: () => Promise.resolve(), DB: { get: (k, fb) => fb, set() {}, isReady: () => true }, getUDBldgs: () => [], getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }), showToast() {}, _escHtml: (s) => String(s) });
  em2.sget = (k, fb) => (k === 'en_eqmatrix_np' ? JSON.parse(JSON.stringify(store)) : fb);
  vm.createContext(em2);
  vm.runInContext(fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8'), em2, { filename: 'app/equipment-matrix.js' });
  em2.window._emActivePid = 'np';
  const loaded = em2.emLoadMatrix('np');
  const a = loaded.rows.find((r) => r.id === rowA.id);
  const b = loaded.rows.find((r) => r.id === rowB.id);
  const ca = em2.emComputeCompliance(a, {}, []);
  const cb = em2.emComputeCompliance(b, {}, []);
  check(!ca.missingPoints.some((m) => m.categoryKey === 'htgValve') && ca.naPoints.some((m) => m.categoryKey === 'htgValve' && m.source === 'noPlant'), 'an air handler in a building with no hot water plant: the heating coil valve is N/A, not missing');
  check(cb.missingPoints.some((m) => m.categoryKey === 'htgValve'), 'an air handler in a building WITH a hot water plant and no heating output point still lacks the heating coil valve');
}

console.log(failed ? '\n' + failed + ' FAILED' : '\nAll passed');
process.exit(failed ? 1 : 0);
