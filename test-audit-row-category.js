// Row category for the audit count: heating / plant equipment is equipment; monitors, detectors and
// water meters are points / meters, never units. Loads the REAL emParseEquipBaseName. SYNTHETIC names only.
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const src = fs.readFileSync(__dirname + '/app/equipment-matrix.js', 'utf8');
function fnSource(name) {
  const start = src.indexOf('function ' + name + '(');
  let i = src.indexOf('{', start), depth = 0, end = i;
  for (; end < src.length; end++) { if (src[end] === '{') depth++; else if (src[end] === '}' && --depth === 0) break; }
  return src.slice(start, end + 1);
}
// emParseEquipBaseName calls emDamperCategory (the one damper rule): load both real functions
const ctx = {}; vm.createContext(ctx); vm.runInContext(src.slice(src.indexOf('var EM_PROGRAM_NAME_TYPES'), src.indexOf('];', src.indexOf('var EM_PROGRAM_NAME_TYPES')) + 2) + '\n' + fnSource('emProgramNameType') + '\n' + fnSource('emDamperCategory') + '\n' + fnSource('emParseEquipBaseName'), ctx);
const cat = (n) => ctx.emParseEquipBaseName(n);
// the name rule of the Equipment Matrix (2026-12-29: a baseboard heater is typed by its name; the other names say no type)
assert.strictEqual(cat('Baseboard Heaters Zone 1-1'), 'heater');
assert.strictEqual(cat('Area 7 Baseboard Heat'), 'heater');
assert.strictEqual(cat('Area 7 BB Heat 101'), 'heater');
assert.strictEqual(cat('Furnace-A/C 1 East Locker Room'), 'furnace');
assert.strictEqual(cat('Furnace Room 12'), null);
assert.strictEqual(cat('Site 1 Electric Meter'), 'meter');
['Book Drop Heaters', 'First Floor Perimeter Heat', 'Aerco Integration', 'Hot Water - Site 1']
  .forEach((n) => assert.strictEqual(cat(n), null, n));
// audit-only unit rule: heating / plant rows are counted with the closest category
const unit = require('./tools/lib/em-point-kind.js');
assert.strictEqual(unit('Baseboard Heaters Zone 1-1', 'monitoring'), 'heater');
assert.strictEqual(unit('Book Drop Heaters', 'monitoring'), 'heater');
assert.strictEqual(unit('First Floor Perimeter Heat', 'other'), 'heater');
assert.strictEqual(unit('Aerco Integration', 'other'), 'hwp');
assert.strictEqual(unit('Glycol Feeder', 'other'), 'plumbing');
assert.strictEqual(unit('Hot Water - Site 1', 'other'), 'plumbing');
assert.strictEqual(unit('Hot Water Plant A Boiler 1', 'boiler'), 'boiler');
assert.strictEqual(unit('Glycol Feeder Monitor', 'plumbing'), 'monitoring');
assert.strictEqual(unit('VRF-02 CO2 Monitoring', 'vrf'), 'monitoring');
assert.strictEqual(unit('AHU-1', 'ahu'), 'ahu');
// points and meters on a unit: one rule, emPointOrMeterKind (does not change the stored category)
const kind = require('./tools/lib/em-point-kind.js').kind;
assert.strictEqual(kind('VRF-02 CO2 Monitoring'), 'monitoring');
assert.strictEqual(kind('AC-1A Monitor'), 'monitoring');
assert.strictEqual(kind('Glycol Feeder Monitor'), 'monitoring');
assert.strictEqual(kind('Sump Pump Pit Leak Detector'), 'monitoring');
assert.strictEqual(kind('Domestic Water Meter - Central'), 'meter');
assert.strictEqual(kind('Hot Water Makeup Water Meter'), 'meter');
assert.strictEqual(kind('Baseboard Heaters Zone 1-1'), null);
assert.strictEqual(kind('VRF Outdoor Unit 3'), null);
// real units untouched
assert.strictEqual(cat('VRF Outdoor Unit 3'), 'vrf');
assert.strictEqual(cat('AC-2'), 'ac');
console.log('audit row category tests ok');
