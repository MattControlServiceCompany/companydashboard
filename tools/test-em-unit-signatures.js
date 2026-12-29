// tools/test-em-unit-signatures.js: units whose raw points prove a unit type are typed (emVerifyTypeByPoints rules 8, 11b, 12b, 12c, 12d, 12e).
// Run: node tools/test-em-unit-signatures.js
// Loads the real app/equipment-matrix.js into a vm sandbox. SYNTHETIC fixtures only (no client data, no client names).
//   rule 8:   VAV terminal with electric reheat (air flow, "Damper Signal", Heating SCR, Air Source Mode) -> vav
//   rule 12c: unit ventilator (fan, economizer damper or mixed air temp, heating + cooling valve, zone temp, no speed point) -> fcu
//   rule 12b: zone heat pump (fan, compressor, reversing valve, zone temp, no coil valve, no mixed air, no duct static) -> fcu, NOT ahu
//   rule 12d: fan coil (fan + heating + cooling valve, or fan + heating valve + supply air temperature) -> fcu
//   rule 12e: ductless split indoor unit (unit enable/status + supply air temp, or start/stop + operating mode + fan speed) -> fcu
//   rule 11b: unit / cabinet heater (fan + zone temp, no cooling valve, no damper) -> heater
// Only rows typed other or monitoring change; a row already typed (ahu, rtu, fcu, vav ...) is never re-typed by these rules.
// Also: the heater enable point pattern accepts "Heat Enable"; the CO2 zone-type list is one constant that holds fcu and not heater.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = path.join(__dirname, '..');
let passed = 0,
  failed = 0;
function check(cond, msg) {
  if (cond) {
    passed++;
    console.log('PASS ' + msg);
  } else {
    failed++;
    console.log('FAIL ' + msg);
  }
}

const store = {};
const sandbox = {
  console,
  window: { DB: { isReady: () => true } },
  document: undefined,
  sget: (k, fb) => (k in store ? store[k] : fb),
  sset: () => Promise.resolve(),
  DB: { get() {}, set() {}, isReady: () => true },
  getUDBldgs: () => [],
  getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }),
  showToast() {},
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8'), sandbox, { filename: 'app/equipment-matrix.js' });
const verify = sandbox.emVerifyTypeByPoints;

function pts(names) {
  const o = {};
  names.forEach((n) => (o[n] = '1'));
  return o;
}
const COMMON = ['Zone Temp', 'Zone Status', 'Schedule', 'Outside Air Dry Bulb'];
const UV = ['Supply Fan Enable', 'Supply Fan Status', 'Economizer Damper', 'Heating Valve Signal', 'Cooling Valve', 'Supply Air Temperature', 'Mixed Air Temperature'].concat(COMMON);
const HP = ['Supply Fan Enable', 'Supply Fan Amperage', 'Compressor 1', 'Reversing Valve', 'Ventilation Damper', 'Supply Air Temperature'].concat(COMMON);
const VAVSCR = ['Air Flow', 'Air Flow Set Point', 'Damper Signal', 'Heating SCR', 'Air Source Mode', 'Air Source Status'].concat(COMMON);

// ---- rule 8: VAV with electric reheat ----
let r = verify({ category: 'monitoring', equipName: 'Commons 100', pointValues: pts(VAVSCR) });
check(r.category === 'vav' && r.rule === '8', 'air flow + Damper Signal + Heating SCR + Air Source Mode is vav by rule 8 (got ' + r.category + ', ' + r.rule + ')');
r = verify({ category: 'monitoring', equipName: 'Commons 101', pointValues: pts(VAVSCR.filter((p) => p !== 'Air Flow' && p !== 'Air Flow Set Point')) });
check(r.category !== 'vav', 'Damper Signal without any air flow point is not vav (got ' + r.category + ')');
r = verify({ category: 'monitoring', equipName: 'Commons 102', pointValues: pts(VAVSCR.filter((p) => p !== 'Air Source Mode')) });
check(r.category !== 'vav', 'no Air Source Mode: not vav by rule 8 (got ' + r.category + ')');
r = verify({ category: 'monitoring', equipName: 'Commons 103', pointValues: pts(VAVSCR.concat(['Supply Fan Status'])) });
check(r.category !== 'vav', 'a unit with its own supply fan is not a VAV terminal (got ' + r.category + ')');

// ---- negative: zone-temp-only room stays monitoring (rule 16) ----
r = verify({
  category: 'other',
  equipName: 'Room 140',
  pointValues: pts(['Zone Temp', 'Zone Status', 'Zone Sensor Communications Alarm', 'Setpoint / Cooling Occupied Setpoint', 'Setpoint / Heating Occupied Setpoint']),
});
// 2026-12-29: the own points of the unit (own-room-monitor) type the room before rule 16; the type stays monitoring.
check(r.category === 'monitoring' && (r.rule === '16' || r.rule === 'own-room-monitor'), 'zone-temp-only room stays monitoring (got ' + r.category + ', ' + r.rule + ')');

// ---- fixtures for the zone-unit rules ----
const UVP = ['Supply Fan Enable', 'Supply Fan Status', 'Supply Fan High Speed', 'Supply Fan VFD Disabled, Status Is On', 'Economizer Damper', 'Mixed  Air Temperature', 'Heating Valve Signal', 'Cooling Valve', 'Supply Air Temperature', 'BSDP X 1000'].concat(COMMON);
const HPP = ['Supply Fan Enable', 'Fan Status', 'Supply Fan Amperage', 'Compressor 1', 'Reversing Valve', 'Reversing Valve Position (Heating)', 'Auxiliary Heat Enable', 'Ventilation Damper', 'Supply Air Temperature'].concat(COMMON);
const FC4 = ['Supply Fan Enable', 'Supply Fan Status', 'Heating Valve Signal', 'Cooling Valve', 'Supply Air Temperature'].concat(COMMON);
const FC2SPD = ['Fan Hi Spd Enable', 'Fan Lo Spd Enable', 'Supply Fan Status', 'Heating Valve Signal', 'Cooling Valve', 'Supply Air Temperature'].concat(COMMON);
const FCH = ['Supply Fan Enable', 'Supply Fan Status', 'Heating Valve Signal', 'Supply Air Temperature'].concat(COMMON);
const UH = ['Supply Fan Enable', 'Heating Valve Signal'].concat(COMMON);
const UHNOVALVE = ['Supply Fan Enable', 'Supply Fan Status', 'Supply Air Temperature'].concat(COMMON);
const UHHEATEN = ['Heat Enable', 'East Unit Status', 'Supply Fan 1 Disabled, Status Is On', 'Supply Fan 2 Enabled, Status Is Off'].concat(COMMON);
const SPLIT1 = ['Unit Enable', 'Unit Status', 'Supply Air Temperature', 'Condensate Alarm'].concat(COMMON);
const SPLIT2 = ['Start / Stop BNO', 'Start / Stop Feedback BNI', 'Operating Mode', 'Fan Speed Command ANO', 'Fan Speed Feedback', 'Air Source Mode', 'Zone Temperature ANI'];
function t(cat, names, name) {
  return verify({ category: cat, equipName: name || 'Room X', pointValues: pts(names) });
}
function without(list, re) {
  return list.filter((p) => !re.test(p));
}

// ---- 12c unit ventilator ----
r = t('other', UVP);
check(r.category === 'fcu' && r.rule === '12c', 'unit ventilator signature (other) is fcu by rule 12c (got ' + r.category + ', ' + r.rule + ')');
check(t('monitoring', UVP).category === 'fcu', 'unit ventilator signature filed as monitoring is fcu');
r = t('other', without(UVP, /Economizer/));
check(r.category === 'fcu', 'mixed air temperature alone (double space in the name) is enough for the outdoor air proof (got ' + r.category + ')');
r = t('other', without(UVP, /Economizer|Mixed/));
check(r.rule !== '12c', 'no outdoor air damper and no mixed air temperature: not a unit ventilator (got ' + r.rule + ')');
check(t('other', without(UVP, /Cooling Valve/)).rule !== '12c', 'no cooling valve: not rule 12c');
check(t('other', without(UVP, /Heating Valve/)).rule !== '12c', 'no heating valve: not rule 12c');
check(t('other', without(UVP, /Supply Fan/)).rule !== '12c', 'no supply fan: not rule 12c');
check(t('other', without(UVP, /Zone Temp/)).rule !== '12c', 'no zone temperature: not rule 12c');
check(t('other', UVP.concat(['Supply Fan Speed Command'])).rule !== '12c', 'a fan speed command point (variable speed) blocks rule 12c');
check(t('other', UVP.concat(['Hot Deck Temperature', 'Cold Deck Temperature'])).rule !== '12c', 'hot and cold deck points block rule 12c');
check(t('other', UVP.concat(['Compressor 1'])).rule !== '12c', 'a refrigerant circuit blocks rule 12c');
check(t('other', UVP.concat(['Duct Static Pressure'])).rule !== '12c', 'duct static pressure blocks rule 12c');
r = t('ahu', UVP);
check(r.category === 'ahu' && r.rule !== '12c', 'a row already typed ahu is not re-typed by rule 12c (got ' + r.category + ', ' + r.rule + ')');
r = t('vav', UVP);
check(r.category !== 'fcu', 'a row already typed vav is not re-typed to fcu (got ' + r.category + ')');

// ---- 12b zone heat pump (fcu, never ahu) ----
r = t('other', HPP);
check(r.category === 'fcu' && r.rule === '12b', 'zone heat pump (other) is fcu by rule 12b, not ahu (got ' + r.category + ', ' + r.rule + ')');
check(t('monitoring', HPP).category === 'fcu', 'zone heat pump filed as monitoring is fcu');
check(t('other', without(HPP, /Reversing Valve/)).rule !== '12b', 'compressor without a reversing valve is not a heat pump');
check(t('other', without(HPP, /Compressor/)).rule !== '12b', 'reversing valve without a compressor is not a heat pump');
check(t('other', without(HPP, /Supply Fan|Fan Status/)).category !== 'fcu', 'no fan: not a zone heat pump');
check(t('other', HPP.concat(['Cooling Valve'])).rule !== '12b', 'a coil valve blocks rule 12b');
check(t('other', HPP.concat(['Mixed Air Temperature'])).rule !== '12b', 'mixed air temperature (a central unit) blocks rule 12b');
check(t('other', HPP.concat(['Duct Static Pressure'])).rule !== '12b', 'duct static pressure blocks rule 12b');
r = t('ahu', HPP.concat(['Economizer Damper', 'Mixed Air Temperature', 'Duct Static Pressure']));
check(r.category === 'ahu' && r.rule !== '12b', 'an AHU heat pump with economizer and static pressure stays as typed (got ' + r.category + ', ' + r.rule + ')');
r = t('rtu', HPP.concat(['Economizer Damper', 'Mixed Air Temperature', 'Duct Static Pressure']));
check(r.category === 'rtu' && r.rule !== '12b', 'an RTU heat pump with economizer and static pressure stays rtu (got ' + r.category + ', ' + r.rule + ')');
r = t('ahu', HPP);
check(r.category === 'ahu' && r.rule !== '12b', 'a heat pump the name pass typed ahu is not re-typed by rule 12b (got ' + r.category + ', ' + r.rule + ')');
r = t('other', HPP.concat(['Economizer Damper', 'Mixed Air Temperature', 'Duct Static Pressure']));
check(r.category !== 'fcu', 'an untyped heat pump WITH economizer, mixed air and duct static is not a zone unit (got ' + r.category + ')');

// ---- 12d fan coil ----
r = t('other', FC4);
check(r.category === 'fcu' && r.rule === '12d', 'four-pipe fan coil (other) is fcu by rule 12d (got ' + r.category + ', ' + r.rule + ')');
r = t('other', FC2SPD);
check(r.category === 'fcu' && r.rule === '12d', 'two-speed fan coil (Fan Hi/Lo Spd Enable + Supply Fan Status) is fcu by rule 12d (got ' + r.category + ', ' + r.rule + ')');
r = t('other', FCH);
check(r.category === 'fcu' && r.rule === '12d', 'heating-only fan coil (fan + heating valve + supply air temperature) is fcu (got ' + r.category + ', ' + r.rule + ')');
check(t('other', without(FC4, /Supply Fan/)).rule !== '12d', 'no fan point: not rule 12d');
check(t('other', without(FC4, /Heating Valve/)).rule !== '12d', 'no heating valve: not rule 12d');
check(t('other', without(FCH, /Supply Air Temp/)).rule !== '12d', 'heating valve + fan with no supply air temperature and no cooling valve is not rule 12d (it is a heater)');
check(t('other', FC4.concat(['Economizer Damper'])).rule !== '12d', 'an outdoor air damper blocks rule 12d');
check(t('other', FC4.concat(['Compressor 1'])).rule !== '12d', 'a refrigerant circuit blocks rule 12d');
check(t('other', FC4.concat(['Supply Fan Speed'])).rule !== '12d', 'a fan speed point blocks rule 12d');
check(t('other', FC4.concat(['Air Flow'])).rule !== '12d', 'an air flow point blocks rule 12d');
r = t('ahu', FC4);
check(r.category === 'ahu', 'a row typed ahu is not re-typed by rule 12d (got ' + r.category + ')');

// ---- 12e ductless split indoor unit ----
r = t('monitoring', SPLIT1);
check(r.category === 'fcu' && r.rule === '12e', 'split indoor unit (unit enable + unit status + supply air temp + zone temp) is fcu (got ' + r.category + ', ' + r.rule + ')');
r = t('monitoring', SPLIT2);
check(r.category === 'fcu' && r.rule === '12e', 'split gateway (start/stop + operating mode + fan speed command) is fcu (got ' + r.category + ', ' + r.rule + ')');
check(t('monitoring', without(SPLIT1, /Unit Status/)).rule !== '12e', 'unit enable without unit status: not rule 12e');
check(t('monitoring', without(SPLIT2, /Operating Mode/)).rule !== '12e', 'no operating mode: not rule 12e');
check(t('monitoring', SPLIT1.concat(['Heating Valve Signal'])).rule !== '12e', 'a coil valve blocks rule 12e');
check(t('monitoring', SPLIT1.concat(['Air Source Mode'])).rule !== '12e', 'Air Source Mode (a terminal box) blocks the unit enable / status form of rule 12e');
check(t('ahu', SPLIT1).rule !== '12e', 'a row typed ahu is not re-typed by rule 12e');

// ---- 11b unit / cabinet heater ----
r = t('other', UH);
check(r.category === 'heater' && r.rule === '11b', 'fan enable + heating valve + zone temp (no cooling valve) is heater by rule 11b (got ' + r.category + ', ' + r.rule + ')');
check(t('other', UHNOVALVE).category === 'heater', 'fan + zone temp with no valve is heater');
r = t('other', UHHEATEN);
check(r.category === 'heater' && r.rule === '11b', 'fans + Heat Enable + zone temp is heater (got ' + r.category + ', ' + r.rule + ')');
check(t('monitoring', UH).category === 'heater', 'heater signature filed as monitoring is heater');
check(t('other', UH.concat(['Cooling Valve'])).category !== 'heater', 'a cooling valve means a fan coil, not a heater');
check(t('other', UH.concat(['Economizer Damper'])).category !== 'heater', 'an outdoor air damper blocks the heater rule');
check(t('other', UH.concat(['Compressor 1'])).category !== 'heater', 'a compressor blocks the heater rule');
check(t('other', UH.concat(['Cooling Stage 1'])).category !== 'heater', 'a cooling stage blocks the heater rule');
check(t('other', without(UH, /Supply Fan/)).category !== 'heater', 'no fan point: not a heater by rule 11b');
check(t('other', without(UH, /Zone Temp/)).category !== 'heater', 'no zone temperature: not a heater by rule 11b');
check(t('ahu', UH).category === 'ahu', 'a row typed ahu is not re-typed to heater');
check(t('fcu', UH).category === 'fcu', 'a row typed fcu is not re-typed to heater');

// ---- the heater required point "enable" accepts Heat Enable ----
{
  const enableDef = sandbox.EM_POINT_CATEGORIES.heater.find((d) => d.key === 'enable');
  check(enableDef.patterns.some((re) => re.test('Heat Enable')), 'heater enable pattern matches "Heat Enable"');
  check(enableDef.patterns.some((re) => re.test('Supply Fan Enable')), 'heater enable pattern still matches "Supply Fan Enable"');
  check(enableDef.patterns.some((re) => re.test('Heating Valve Signal')), 'the heating valve command enables a hot water heater (2026-12-29)');
  check(!enableDef.patterns.some((re) => re.test('Heating Valve Status')), 'heater enable pattern does not match "Heating Valve Status"');
}

// ---- the stored-row path (emLoadMatrix self-heal) ----
function row(id, name, category, names) {
  return { id: 'Bldg||' + id, building: 'Bldg', equipName: name, equipType: name, category: category, points: pts(names) };
}
store['en_eqmatrix_p1'] = {
  rows: [
    row('a', 'Room 119', 'other', UVP),
    row('b', 'Room 130', 'other', HPP),
    row('c', 'Commons 100', 'monitoring', VAVSCR),
    row('d', 'Room 140', 'other', ['Zone Temp', 'Zone Sensor Communications Alarm', 'Setpoint / Cooling Occupied Setpoint']),
    row('e', 'Room 150', 'other', FC4),
    row('f', 'Room 151', 'other', UH),
    row('g', 'Room 152', 'monitoring', SPLIT1),
    row('h', 'Gym AHU-2', 'ahu', UVP),
  ],
  buildings: [],
  importedAt: null,
};
const loaded = sandbox.emLoadMatrix('p1').rows;
check(loaded[0].category === 'fcu', 'stored other row with unit ventilator points loads as fcu (got ' + loaded[0].category + ')');
check(loaded[1].category === 'fcu', 'stored other row with heat pump points loads as fcu, not ahu (got ' + loaded[1].category + ')');
check(loaded[2].category === 'vav', 'stored monitoring row with VAV electric reheat points loads as vav (got ' + loaded[2].category + ')');
check(loaded[3].category === 'monitoring', 'stored zone-temp-only row loads as monitoring (got ' + loaded[3].category + ')');
check(loaded[4].category === 'fcu', 'stored other fan coil row loads as fcu (got ' + loaded[4].category + ')');
check(loaded[5].category === 'heater', 'stored other heater row loads as heater (got ' + loaded[5].category + ')');
check(loaded[6].category === 'fcu', 'stored monitoring split row loads as fcu (got ' + loaded[6].category + ')');
check(loaded[7].category === 'ahu', 'stored ahu row with the same points as a unit ventilator stays ahu (got ' + loaded[7].category + ')');

// ---- CO2 zone types: one constant, fan coil in, heater out, no second copy ----
{
  const src = fs.readFileSync(path.join(REPO, 'app/pricing-estimator.js'), 'utf8');
  const m = /var PRICING_ZONE_CO2_CATS = (\[[^\]]*\]);/.exec(src);
  check(!!m, 'pricing-estimator.js defines PRICING_ZONE_CO2_CATS');
  const cats = m ? JSON.parse(m[1].replace(/'/g, '"')) : [];
  check(['vav', 'fpb', 'ddvav', 'zone', 'fcu'].every((c) => cats.indexOf(c) >= 0) && cats.length === 5, 'the CO2 zone types are vav, fpb, ddvav, zone and fcu (got ' + cats.join(',') + ')');
  check(cats.indexOf('heater') < 0, 'heater is not a CO2 zone type');
  check(!/zoneTypes\s*=/.test(src), 'no local zoneTypes copy remains in pricing-estimator.js');
  check((src.match(/PRICING_ZONE_CO2_CATS\.indexOf\(/g) || []).length === 2, 'the two CO2 remaps (catalog rows, readiness count) both read PRICING_ZONE_CO2_CATS (buildOptionalPointRows was removed in 69e8203e)');
}

// ---- space type of a fan coil named by its room (no separator): the whole name is the room label ----
{
  const st = (cat, name, extra) => {
    const c = sandbox.emClassifySpaceType(Object.assign({ category: cat, equipName: name }, extra || {}), {});
    return c ? c.spaceType : null;
  };
  check(st('fcu', 'Stair G115') === 'stairwell', 'fcu "Stair G115" (no separator) is a stairwell (got ' + st('fcu', 'Stair G115') + ')');
  check(st('fcu', 'Restrooms G109') === 'restroom', 'fcu "Restrooms G109" is a restroom (got ' + st('fcu', 'Restrooms G109') + ')');
  check(st('fcu', 'Math 114') === null, 'fcu "Math 114" (a classroom) is not classified');
  check(st('fcu', 'FCU-1') === null, 'fcu "FCU-1" (an equipment tag) is not classified');
  check(st('fcu', 'FCU-1', { floor: 'Penthouse' }) === 'penthouse', 'fcu "FCU-1" on the penthouse floor is still penthouse');
  check(st('vav', 'Stair G115') === null, 'vav "Stair G115" without a separator stays unclassified (the separator rule is unchanged)');
  check(st('fpb', 'Restrooms G109') === null && st('zone', 'Restrooms G109') === null, 'fpb and zone without a separator stay unclassified');
  check(st('vav', 'Stair G115 | VAV-1') === 'stairwell' && st('fcu', 'Stair G115 | FCU-1') === 'stairwell', 'the separator form still classifies for vav and fcu');
  check(st('ahu', 'Stair G115') === null, 'ahu never classifies');
  check(sandbox.emRoomUseClass('Stair G115') === 'public', 'emRoomUseClass reads the separator rule only (unchanged)');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
