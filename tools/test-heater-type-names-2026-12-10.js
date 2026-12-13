// Matt 2026-12-10: "why did you call the section 'Heater'? is it not a Unit Heater? Electric, hot water, gas?" A heater section is named by its type
// (cabinet unit heater, unit heater, baseboard, radiant, perimeter heat) and says "Hot Water" only when a valve or heat source supply point proves it in
// a library with a hot water plant; a name such as EUH is not proof. The lighting part is headed "Lighting Controls".
const fs = require('fs');
const vm = require('vm');
const src = fs.readFileSync(__dirname + '/../app/report-engine.js', 'utf8');
// The heater block only (the whole file needs a browser): from the kinds table to the end of _a36DetPointNames.
const start = src.indexOf('var A36_DET_HEATER_KINDS');
const endFn = src.indexOf('function _a36DetPointNames');
const end = src.indexOf('\n}', endFn) + 2;
const ctx = {};
vm.createContext(ctx);
vm.runInContext(src.slice(start, end), ctx);
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const K = (n, p) => { const k = vm.runInContext('_a36DetHeaterKind', ctx)(n, p); return k ? k.title : null; };
ok(K('Stair V1Q02 | CUH-1', {}) === 'Cabinet Unit Heater', 'CUH name -> Cabinet Unit Heater');
ok(K('Entry | UH-1', {}) === 'Unit Heater', 'UH name -> Unit Heater');
ok(K('EUH-2', {}) === 'Unit Heater', 'EUH name -> Unit Heater (no "Electric" from the name)');
ok(K('Baseboard Heaters Zone 0-1', {}) === 'Baseboard Heater', 'Baseboard name -> Baseboard Heater');
ok(K('First Floor Perimeter Heat', {}) === 'Perimeter Heat', 'Perimeter name -> Perimeter Heat');
ok(K('Book Drop Heaters', { 'Radiant Heater 1 Enable': 'Off' }) === 'Radiant Heater', 'no kind in the name: the point names give Radiant Heater');
ok(K('Heater 9', { 'Status': 'Off' }) === null, 'no kind word anywhere -> no kind');
const HW = vm.runInContext('_a36DetHeaterHotWater', ctx);
const EL = () => vm.runInContext('_a36DetHeaterElectric', ctx);
ok(HW({ 'Heating Valve Signal': '0.0', 'Heat Source Supply': '113.2' }, true) === true, 'heating valve + hot water plant -> hot water');
ok(HW({ 'Perimeter Heat 1 Valve Command': '0' }, true) === true, 'perimeter valve command -> hot water');
ok(HW({ 'Heating Valve Signal': '0.0' }, false) === false, 'no hot water plant in the library -> not hot water');
ok(HW({ 'Supply Fan Enable': 'Off', 'Heat Source Status': 'Occupied', 'Heat Request': '0' }, true) === true, 'heat source status in a library with a hot water plant -> hot water (Central CUH, Cedar Roe UH screens link to the hot water system)');
ok(HW({ 'Unit Heater Enable': 'Off', 'Unit Heater Amperage': '0.0' }, true) === false, 'enable and amps only -> not proven');
ok(EL()('EUH-1', { 'Unit Heater Enable': 'Off', 'Unit Heater Amperage': '0.0', 'Unit Heater 1 Status': 'Off' }) === true, 'Matt 2026-12-10: EUH name + heater current + no valve -> electric (Shawnee EUH-1 to EUH-3)');
ok(EL()('EUH-4', { 'Heating Valve Signal': '0', 'Supply Fan Amperage': '0.1' }) === false, 'EUH name with a valve point -> not electric');
ok(EL()('Electrical Room | UH-1', { 'Unit Heater 1 Amperage': '0.1' }) === false, 'a room name "Electrical" is not proof of electric');
ok(EL()('Entry | UH-1', { 'Unit Heater 1 Amperage': '0.1' }) === false, 'UH name with amps only -> not proven');
ok(/>Lighting Controls<\/div>/.test(src) && !/>Lighting<\/div>/.test(src), 'the lighting part is headed "Lighting Controls"');
console.log(fails ? 'FAILURES: ' + fails : 'ALL PASS');
process.exit(fails ? 1 : 0);
