// tools/test-em-vav-point-rule.js: the VAV point rule (emVerifyTypeByPoints rule 8) must not type an air handler
// as a VAV terminal (item 143b0aa2). Run: node tools/test-em-vav-point-rule.js
// Loads the real app/equipment-matrix.js into a vm sandbox. SYNTHETIC fixture only.
// Cause: a combined AHU/ERV unit has airflow (cfm), a damper position and Air Source Mode, so rule 8 fired;
// a VAV terminal never has its own supply fan or VFD.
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

const sandbox = {
  console,
  window: {},
  document: undefined,
  sget: (k, fb) => fb,
  sset: () => Promise.resolve(),
  DB: { get() {}, set() {}, isReady: () => true },
  getUDBldgs: () => [],
  getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }),
  showToast() {},
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8'), sandbox, { filename: 'app/equipment-matrix.js' });
const verify = sandbox.emVerifyTypeByPoints;

const ahuErv = verify({
  category: 'erv',
  equipName: 'SYN AHU-9 & ERV-9',
  pointValues: {
    'Air Source Mode': '1',
    'ERV Outside Air CFM': '800',
    'Supply Fan VFD Speed': '60 %',
    'ERV Supply Fan Status': 'On',
    'EF Isolation Damper Position': '100 %',
    'Supply Duct Static Pressure': '1.1 inWC',
  },
});
check(ahuErv.category !== 'vav', 'air handler with supply fan, VFD, cfm, damper position and Air Source Mode is not a VAV terminal (got ' + ahuErv.category + ', rule ' + ahuErv.rule + ')');

// Rule 6b (item 56d45c6a): cold deck airflow + hot deck airflow = dual-duct terminal. SYNTHETIC.
const ddPair = verify({
  category: 'vav',
  equipName: 'SYN VAV-2',
  pointValues: { 'Cold Deck Flow Control / Flow Input': '100', 'Hot Deck Flow Control / Flow Input': '50', 'Zone Temp': '72' },
});
check(ddPair.category === 'ddvav' && ddPair.rule === '6b', 'cold + hot deck flow pair is ddvav (got ' + ddPair.category + ', rule ' + ddPair.rule + ')');
const ddPair2 = verify({ category: 'vav', equipName: 'SYN VAV-3', pointValues: { 'Cold Deck Air Flow': '100', 'Hot Deck Air Flow': '50' } });
check(ddPair2.category === 'ddvav', 'cold + hot deck "Air Flow" names are ddvav (got ' + ddPair2.category + ')');
const ddOne = verify({ category: 'vav', equipName: 'SYN VAV-4', pointValues: { 'Cold Deck Air Flow': '100', 'Zone Temp': '72' } });
check(ddOne.rule !== '6b' && ddOne.category !== 'ddvav', 'one deck flow point alone is not ddvav (got ' + ddOne.category + ', rule ' + ddOne.rule + ')');
// Rule 7 (backlog 08a8e979): a fan powered box that also starts an exhaust fan of its room keeps its type; an exhaust fan point alone is not a box fan. SYNTHETIC.
const boxPoints = { 'Air Flow': '320', 'Zone Temp': '73', 'Zone Damper Position': '40', 'Air Source Mode': '2', 'Heating Valve': '0.0 V' };
const fanBox = verify({ category: 'vav', equipName: 'SYN Room 101 - VAV-6/EF-1', pointValues: Object.assign({ Fan: 'On', 'Exhaust Fan Enable': 'On' }, boxPoints) });
check(fanBox.category === 'fpb' && fanBox.rule === '7', 'a box with its own Fan point and an exhaust fan point is fan powered (got ' + fanBox.category + ', rule ' + fanBox.rule + ')');
const exhaustOnly = verify({ category: 'vav', equipName: 'SYN Room 102 - VAV-7', pointValues: Object.assign({ 'Exhaust Fan Enable': 'On' }, boxPoints) });
check(exhaustOnly.category === 'vav' && exhaustOnly.rule === '8', 'a box with only an exhaust fan point is a VAV box (got ' + exhaustOnly.category + ', rule ' + exhaustOnly.rule + ')');
const airHandler = verify({ category: 'ahu', equipName: 'SYN AHU-8', pointValues: Object.assign({ 'Supply Fan Status': 'On', 'Exhaust Fan Status': 'On' }, boxPoints) });
check(airHandler.category !== 'fpb', 'an air handler with a supply fan and an exhaust fan is not a fan powered box (got ' + airHandler.category + ', rule ' + airHandler.rule + ')');
const ddTemps = verify({
  category: 'vav',
  equipName: 'SYN VAV-5',
  pointValues: { 'Cold Deck Supply Temp': '55', 'Hot Deck Supply Temp': '90', 'Cold Deck Duct Static': '1', 'Hot Deck Duct Static': '1' },
});
check(ddTemps.rule !== '6b' && ddTemps.category !== 'ddvav', 'deck temps and duct static only is not ddvav (got ' + ddTemps.category + ', rule ' + ddTemps.rule + ')');
const ddDx = verify({
  category: 'vav',
  equipName: 'SYN VAV-6',
  pointValues: { 'Cold Deck Flow Control / Flow Input': '100', 'Hot Deck Flow Control / Flow Input': '50', 'Compressor Status': 'On' },
});
check(ddDx.rule !== '6b' && ddDx.category !== 'ddvav', 'DX signal blocks the deck flow rule (got ' + ddDx.category + ', rule ' + ddDx.rule + ')');

const box = verify({
  category: 'vav',
  equipName: 'SYN VAV-1',
  pointValues: { 'Air Flow': '300', 'Damper Position': '50 %', 'Air Source Mode': '1', 'Zone Temp': '72' },
});
check(box.category === 'vav' && box.rule === '8', 'a plain VAV terminal is still typed VAV by rule 8 (got ' + box.category + ', rule ' + box.rule + ')');

// ── 848ba9b2 defect 2: a lighting controller named "Rooftop" is not an RTU (point evidence wins) ──
const lightingRoof = verify({
  category: 'rtu',
  equipName: 'SYN Mechanical Rooftop Space 201',
  pointValues: {
    Mode: '1', PanelXXX: '', Schedule: 'On', relayXXX: '', circuitXXX: '',
    'Load 1-3 FB': '0', 'Load 1-3 CMD': '0', 'Digital Inputs': '', 'COMM / Outside PC': '',
    'Exterior Photocell': 'Off', 'Lighting Panel Alarm': 'Normal',
  },
});
check(lightingRoof.category === 'lighting', 'lighting-only unit with a "Rooftop" name is lighting, not rtu (got ' + lightingRoof.category + ', rule ' + lightingRoof.rule + ')');
const realRtu = verify({
  category: 'rtu',
  equipName: 'SYN Rooftop Unit 1',
  pointValues: { 'Supply Fan Status': 'On', 'Supply Air Temp': '55', 'Zone Temp': '72', 'Cooling Stage 1': 'Off' },
});
check(realRtu.category === 'rtu', 'a real rooftop unit with supply fan and SAT points stays rtu (got ' + realRtu.category + ')');
const realRtuLoadPt = verify({
  category: 'rtu',
  equipName: 'SYN Rooftop Unit 2',
  pointValues: { 'Supply Fan Status': 'On', 'Supply Air Temp': '55', 'Load 1-3 CMD': '0' },
});
check(realRtuLoadPt.category === 'rtu', 'a rooftop unit with a supply fan and one load point stays rtu (got ' + realRtuLoadPt.category + ')');

// ── an air handler with a fan speed drive, a return air temperature, no zone temperature and no duct static pressure (2026-12-30) ──
// Its missing duct static pressure sensor is an opportunity; read as a single zone unit it would disappear from the Audit and the estimate.
const driveNoStatic = { 'Supply Air Temp': '55', 'Return Air Temp': '72', 'Mixed Air Temp': '60', 'Supply Fan Status': 'On', 'Supply Fan VFD Speed Command': '60', 'OA Damper Command': '30', 'Cooling Valve': '20' };
const driveUnit = verify({ category: 'ahu', equipName: 'SYN AHU-2', pointValues: driveNoStatic });
check(driveUnit.category === 'ahu' && driveUnit.subtype === 'vav', 'a fan speed drive with no zone temperature is a variable air volume air handler (got ' + driveUnit.category + ' ' + driveUnit.subtype + ')');
const noDrive = Object.assign({}, driveNoStatic);
delete noDrive['Supply Fan VFD Speed Command'];
const noDriveUnit = verify({ category: 'ahu', equipName: 'SYN AHU-3', pointValues: noDrive });
check(noDriveUnit.subtype === 'sz', 'the same unit with no fan speed point stays a single zone air handler (got ' + noDriveUnit.subtype + ')');

// ── 848ba9b2 defect 3: emLoadMatrix Pass A must not turn "EF-n | VAV x" into a VAV ──
let loadSeq = 0;
function loadRows(rows) {
  sandbox.sget = (k, fb) => (/^en_eqmatrix_/.test(k) ? { rows, importedAt: null, buildings: [] } : fb);
  sandbox.window.DB = undefined;
  return sandbox.emLoadMatrix('syn' + loadSeq++).rows;
}
const efPts = { Schedule: 'On', 'Exhaust Fan Enable': 'On', 'System Run Control': 'On' };
const out = loadRows([
  { equipName: 'SYN Bathroom EF-3 | VAV 1-10', equipType: 'SYN Bathroom EF-3 | VAV 1-10', category: 'ef', points: efPts },
  { equipName: 'SYN VAV 1-10', equipType: 'SYN VAV 1-10', category: 'vav', points: { 'Zone Temp': '72' } },
]);
check(out[0].category === 'ef', 'stored ef "Bathroom EF-3 | VAV 1-10" stays ef after load (got ' + out[0].category + ')');
check(out[1].category === 'vav', '"VAV 1-10" stays vav (got ' + out[1].category + ')');

// ── A36-3 (item c8e86985): a single-zone ahu/rtu is scored on the single-zone sequence set ──
function seqFor(row) {
  const comp = sandbox.emComputeCompliance(row, {});
  return { comp, seq: sandbox.emComputeSequenceReadiness(row, comp) };
}
const szPts = {
  'Supply Fan Status': 'On', 'Supply Fan Enable': 'On', 'Cooling Stage 1': 'Off', 'Heating Stage 1': 'Off',
  'Discharge Air Temp': '60', 'Zone Temp': '72', 'Outside Air Temp': '50',
};
const szBase = { category: 'rtu', subtype: 'sz', equipName: 'SYN RTU-1', equipType: 'SYN RTU-1' };
const szA = seqFor(Object.assign({ id: 'syn-sz-a', points: szPts }, szBase));
const missA = szA.comp.missingPoints.map((p) => p.categoryKey);
const naA = szA.comp.naPoints.map((p) => p.categoryKey);
check(szA.seq.ahu_sat_reset.status !== 'na', 'sz rtu: SAT reset applies (got ' + szA.seq.ahu_sat_reset.status + ')');
check(szA.seq.ahu_dsp_reset.status === 'na', 'sz rtu: duct static pressure reset is na (got ' + szA.seq.ahu_dsp_reset.status + ')');
check(missA.indexOf('dsp') === -1 && naA.indexOf('dsp') !== -1, 'sz rtu: duct static pressure point is not required');
check(missA.indexOf('clgValve') === -1 && missA.indexOf('htgValve') === -1, 'sz rtu with stage points: coil valves are not required (missing: ' + missA.join(',') + ')');
check(szA.seq.ahu_economizer.status === 'na' && szA.seq.ahu_min_oa.status === 'na', 'sz rtu without OA damper: economizer and minimum OA are na');
check(szA.seq.ahu_freeze_prot.status === 'na' && szA.seq.demandCtrl.status === 'na', 'sz rtu without freeze or mixed-air or OA damper points: freeze and demand control are na');
check(missA.indexOf('oaDampCmd') === -1 && missA.indexOf('freezeStat') === -1 && missA.indexOf('mat') === -1 && missA.indexOf('co2') === -1, 'sz rtu without those parts: damper, freeze, mixed-air and CO2 points are not required');
const szNoStage = seqFor(Object.assign({ id: 'syn-sz-b', points: { 'Supply Fan Status': 'On', 'Zone Temp': '72' } }, szBase));
check(szNoStage.comp.missingPoints.map((p) => p.categoryKey).indexOf('clgValve') !== -1, 'sz rtu with NO stage points: cooling coil valve is still required');
const szOa = seqFor(Object.assign({ id: 'syn-sz-c', points: Object.assign({ 'Outside Air Damper Command': '20' }, szPts) }, szBase));
check(szOa.seq.ahu_economizer.status !== 'na' && szOa.seq.ahu_min_oa.status !== 'na', 'sz rtu WITH OA damper: economizer and minimum OA apply (got ' + szOa.seq.ahu_economizer.status + ', ' + szOa.seq.ahu_min_oa.status + ')');
check(szOa.seq.ahu_dsp_reset.status === 'na', 'sz rtu WITH OA damper: duct static pressure reset is still na');
const szFreeze = seqFor(Object.assign({ id: 'syn-sz-d', points: Object.assign({ 'Freeze Stat': 'Normal' }, szPts) }, szBase));
check(szFreeze.seq.ahu_freeze_prot.status !== 'na', 'sz rtu WITH freeze stat: freeze protection applies (got ' + szFreeze.seq.ahu_freeze_prot.status + ')');
// 2026-11-14 (round 1 item 12): stage points on ANY air handler are DX or gas/electric evidence and make the coil valve N/A, so the
// multi-zone water-coil case uses the same points without the stage points.
const mzBase = Object.assign({}, szPts);
delete mzBase['Cooling Stage 1'];
delete mzBase['Heating Stage 1'];
const mzPts = Object.assign({ 'Duct Static Pressure': '1.1', 'Supply Fan Speed': '60', 'Outside Air Damper Command': '20' }, mzBase);
const mz = seqFor({ id: 'syn-mz-a', category: 'ahu', subtype: 'vav', equipName: 'SYN AHU-1', equipType: 'SYN AHU-1', points: mzPts });
const mzNoSub = seqFor({ id: 'syn-mz-b', category: 'ahu', subtype: '', equipName: 'SYN AHU-2', equipType: 'SYN AHU-2', points: { 'Supply Fan Status': 'On' } });
const SIX = ['ahu_sat_reset', 'ahu_dsp_reset', 'ahu_economizer', 'ahu_freeze_prot', 'ahu_min_oa', 'demandCtrl'];
check(SIX.every((k) => mz.seq[k].status !== 'na') && mz.seq.ahu_rf_control.status === 'na', 'multi-zone ahu: the same 6 sequences apply as before');
check(SIX.every((k) => mzNoSub.seq[k].status !== 'na'), 'ahu with no subtype: the same 6 sequences apply as before');
check(mz.comp.missingPoints.map((p) => p.categoryKey).indexOf('clgValve') !== -1 && mz.comp.naPoints.map((p) => p.categoryKey).indexOf('dsp') === -1, 'multi-zone ahu: coil valves still required, duct static pressure not na');

// ── Task 2: "VRF Outdoor Unit" stored as fcu is vrf; a VRF indoor unit stays fcu ──
const vrfRows = loadRows([
  { equipName: 'SYN VRF Outdoor Unit', equipType: 'SYN VRF Outdoor Unit', category: 'fcu', points: { 'S1 EV Position 1': '0', 'Gas Pipe Temperature': '40', 'Fan Speed': '1' } },
  { equipName: 'SYN Room 3| VRF-03', equipType: 'SYN Room 3| VRF-03', category: 'fcu', points: { 'Gas Pipe Temperature': '40', 'Fan Speed': '1', 'Zone Temp': '72' } },
]);
check(vrfRows[0].category === 'vrf', 'stored fcu "VRF Outdoor Unit" resolves to vrf on load (got ' + vrfRows[0].category + ')');
check(vrfRows[1].category === 'fcu', 'VRF indoor unit stays fcu (got ' + vrfRows[1].category + ')');

// ── 2026-12-30: a compressor is the cooling stage of a furnace; airflow valves stand in the place of a zone damper ──
const furnacePoints = { 'Supply Fan Enable': 'On', 'Fan Status': 'On', 'Zone Temp': '71', 'Gas Heating Stage 1': 'Off', 'Supply Air Temperature': '80' };
const missingKeys = (row) => seqFor(row).comp.missingPoints.map((p) => p.categoryKey);
const heatPumpFurnace = { id: 'syn-fu-a', category: 'furnace', subtype: 'sz', equipName: 'SYN FU-1', equipType: 'SYN FU-1', points: Object.assign({ 'Reversing Valve': 'Off', 'Compressor Enable': 'Off' }, furnacePoints) };
check(missingKeys(heatPumpFurnace).indexOf('clgStage') === -1, 'furnace with a compressor enable point: no cooling stage is reported missing');
check(missingKeys(Object.assign({}, heatPumpFurnace, { id: 'syn-fu-b', points: Object.assign({ 'Compressor Alarm': 'Off' }, furnacePoints) })).indexOf('clgStage') !== -1, 'furnace with only a compressor alarm: the cooling stage is still required');
const labRoom = { id: 'syn-lab-a', category: 'zone', equipName: 'SYN Lab Control', equipType: 'SYN Lab Control', points: { 'Zone Temp': '70', 'SAV-1 Valve Flow Feedback': '400', 'SAV-1 Valve Flow Set Point': '400' } };
check(missingKeys(labRoom).indexOf('zoneDamper') === -1, 'zone unit with airflow control valves: no zone damper is reported missing');
check(missingKeys(Object.assign({}, labRoom, { id: 'syn-lab-b', points: { 'Zone Temp': '70', 'Zone Airflow': '400' } })).indexOf('zoneDamper') !== -1, 'zone unit with no valve point: the zone damper is still required');

// ── 2026-12-30: points with a vendor name cover their category; a packaged unit with its own controller has no coil valve ──
const lacks = (category, points, key, extra) => missingKeys(Object.assign({ id: 'syn-' + category + '-' + key + '-' + Object.keys(points)[0], category: category, equipName: 'SYN ' + category, equipType: 'SYN ' + category, points: points }, extra)).indexOf(key) !== -1;
check(!lacks('ct', { 'Leaving Tower Temperature': '80', 'Fan Enable': 'On' }, 'cwst') && lacks('ct', { 'Leaving Tower Temperature': '80', 'Fan Enable': 'On' }, 'cwrt'), 'tower: the leaving temperature is the supply; the return is still required');
check(!lacks('chwp', { 'Remote Start/Stop Input': 'On', 'Chiller Status': 'On' }, 'chillerEnable') && lacks('chwp', { 'Compressor Starts': '12', 'Chiller Status': 'On' }, 'chillerEnable'), 'chiller: a remote start is the enable; a count of starts is not');
check(!lacks('ef', { 'SP01 Hi Spd Amps': '4', 'SP01 Hi Spd Enable': 'On' }, 'fanStatus') && lacks('ef', { 'SP01 Hi Spd Enable': 'On' }, 'fanStatus'), 'two-speed exhaust fan: the motor current is the status; the enable is not');
check(!lacks('fcu', { 'Temperature': '70', 'Humidity': '40' }, 'zoneTemp') && lacks('fcu', { 'Temperature Setpoint': '70', 'Humidity': '40' }, 'zoneTemp'), 'computer room unit: "Temperature" is the zone temperature; a set point is not');
const packagedPoints = { 'Supply Fan Enable': 'On', 'Supply Air Temperature': '60', 'Zone Temp': '70', 'Cooling Enable': 'On' };
check(!lacks('rtu', packagedPoints, 'clgValve', { subtype: 'sz' }) && lacks('rtu', packagedPoints, 'htgValve', { subtype: 'sz' }), 'packaged unit with a cooling enable: no cooling valve is missing; heating is still required');

// ── 2026-12-30: one point shows the fan speed (the command or the reading); no false gap and no blocked reset sequence ──
const airPoints = { 'Supply Fan Enable': 'On', 'Supply Fan Status': 'On', 'Supply Air Temperature': '60', 'Outside Air Temperature': '50', 'Duct Static Pressure': '1.1' };
const airUnit = (id, extra) => seqFor({ id: 'syn-speed-' + id, category: 'ahu', subtype: 'vav', equipName: 'SYN AHU-7', equipType: 'SYN AHU-7', points: Object.assign({}, airPoints, extra) });
const speedGaps = (unit) => unit.comp.missingPoints.map((p) => p.categoryKey).filter((key) => /^sfSpeed/.test(key));
const speedCommand = airUnit('a', { 'Supply Fan VFD Speed': '60 %' });
const speedReading = airUnit('b', { 'Supply Fan Speed Feedback': '60 %' });
const noSpeed = airUnit('c', {});
check(!speedGaps(speedCommand).length && speedCommand.seq.ahu_sat_reset.status === 'ready' && speedCommand.seq.ahu_dsp_reset.status === 'ready', 'air handler with a fan speed command: no speed point is missing and both resets are ready (got ' + speedGaps(speedCommand) + ', ' + speedCommand.seq.ahu_sat_reset.status + ', ' + speedCommand.seq.ahu_dsp_reset.status + ')');
check(!speedGaps(speedReading).length, 'air handler with a fan speed reading: no speed point is missing (got ' + speedGaps(speedReading) + ')');
check(speedGaps(noSpeed).length === 2 && noSpeed.seq.ahu_sat_reset.status !== 'ready', 'air handler with no fan speed point: the speed is still missing (got ' + speedGaps(noSpeed) + ')');

// ── 2026-12-30: a selector or an alarm named "Chilled Water Pump 1" is no proof of a primary pump; a pump permissive is the pump command ──
const secondaryOnly = { 'Chiller Status': 'On', 'Chiller 1 Enable': 'On', 'Secondary CHW Pump 1 VFD Status': 'On', 'Secondary CHW Pump 1 VFD Enable': 'On', 'Chilled Water Pump 1 H-O-A': 'Auto', 'Chilled Water Pump 1 VFD Fault': 'Off' };
check(!lacks('chwp', secondaryOnly, 'pchwpStatus') && lacks('chwp', Object.assign({ 'Chilled Water Pump 1 Enable': 'On' }, secondaryOnly), 'pchwpStatus'), 'chilled water plant: only a real primary pump point makes its status required');
const pumpCommand = (name) => seqFor({ id: 'syn-dhw-' + name, category: 'dhw', equipName: 'SYN DHW', equipType: 'SYN DHW', points: { [name]: 'On', 'Supply Temperature': '120' } }).comp.coveredPoints.some((p) => p.categoryKey === 'dhwPumpEnable');
check(pumpCommand('Domestic Hot Water Pump Permissive') && pumpCommand('Circulation Pump Enable') && !pumpCommand('Water Heater Enable'), 'hot water pump: a permissive or a circulation pump enable is the pump command; a heater enable is not');

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
