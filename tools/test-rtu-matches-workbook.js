// The site RTU replacement calc must give the same results as the ECM #74 RTU workbook for the same inputs.
// Expected values are the workbook's stored cell values (Savings Calculator sheet), copied as literals.
// Test inputs are the workbook's own inputs: EER 8.52 -> 10.26 (RTUkW_ton!S6, Z6), 100% replaced (J20),
// model existing cooling kWh = Q32, existing cooling kW = Q35 (the targets of calibration factors P34 and P37),
// existing gas 3289.9 therms = T93, thermal efficiency 78% -> 81% (D107, D127).
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'app/ecm-calculators.js'), 'utf8')
  .replace(/\bconst\s+ECM_TEMPLATES\b/, 'var ECM_TEMPLATES')
  .replace(/\bconst\s+ECM_MEASURE_FIELD_MAP\b/, 'var ECM_MEASURE_FIELD_MAP');
const sb = { console, window: {}, document: { getElementById: () => ({}), createElement: () => ({ style: {} }), head: { appendChild() {} }, addEventListener() {}, readyState: 'complete', body: { appendChild() {} } }, Math, Date, Object, Array, JSON, Number, String, isNaN, parseFloat, parseInt, Intl };
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(root, 'computations/physics.js'), 'utf8'), sb); // BTU_PER_THERM, BTU_PER_KWH
vm.runInContext(fs.readFileSync(path.join(root, 'computations/fan-savings.js'), 'utf8'), sb);
vm.runInContext(src + '\nthis.calculateEcm = calculateEcm; this.rtuWorkbookKwPerTon = rtuWorkbookKwPerTon; this.rtuWorkbookCoolingModel = rtuWorkbookCoolingModel;', sb);

let pass = 0, fail = 0;
function check(name, ok, detail) { if (ok) pass++; else { fail++; console.log('FAIL ' + name + ' ' + (detail || '')); } }

const inputs = {
  replaced_tons: 37.5, existing_eer: 8.52, new_eer: 10.26,
  existing_cooling_kwh: 41368, existing_cooling_kw: 207.1,
  heating_type: 'gas', existing_heat_eff: 78, new_heat_eff: 81,
  existing_heating_therms: 3289.9, pct_replaced: 100,
};
const out = sb.calculateEcm('rtu_replacement', inputs);
// Workbook stored: T9 = Q47 = 10450.757520610003, T10 = Q48 = 52.31981014272118, T11 = Q146 = 121.84814814814834,
// Q44 = 30917.24247939004, Q46 = 154.78018985727857. Shown format is #,##0 (whole numbers).
check('T9 cooling kWh saved (shown, #,##0)', out.cooling_kwh_saved === 10451, 'got ' + out.cooling_kwh_saved);
check('T10 cooling kW saved (shown, #,##0)', Math.round(out.cooling_kw_saved) === 52, 'got ' + out.cooling_kw_saved);
check('T10 cooling kW saved (one decimal)', out.cooling_kw_saved === 52.3, 'got ' + out.cooling_kw_saved);
check('T11 heating therms saved (shown, #,##0)', out.heating_therms_saved === 122, 'got ' + out.heating_therms_saved);
check('Q44 new modeled kWh (shown)', out.new_cooling_kwh === 30917, 'got ' + out.new_cooling_kwh);
check('Q46 new modeled kW (shown, #,##0 would be 155)', Math.round(out.new_cooling_kw) === 155, 'got ' + out.new_cooling_kw);

// Unrounded model vs stored values. The workbook types H8 and H25 (goal-seek, J10 within 1e-5 of D5);
// the site solves the same condition exactly, so a relative difference of about 1e-5 is expected (tolerance 2e-5).
const m = sb.rtuWorkbookCoolingModel(8.52, 10.26, 41368, 207.1, 1);
const near = (a, b, rel) => Math.abs(a - b) <= Math.abs(b) * rel;
check('Q47 unrounded', near(m.coolingKwhSaved, 10450.757520610003, 2e-5), 'got ' + m.coolingKwhSaved);
check('Q48 unrounded', near(m.coolingKwSaved, 52.31981014272118, 1e-5), 'got ' + m.coolingKwSaved);
check('Q44 unrounded', near(m.newCoolingKwh, 30917.24247939004, 1e-5), 'got ' + m.newCoolingKwh);
check('Q46 unrounded', near(m.newCoolingKw, 154.78018985727857, 1e-5), 'got ' + m.newCoolingKw);
// RTUkW_ton!H5:H8 existing and H22:H25 new (kW/ton at 100/75/50/25 % load).
const kwExisting = [1.5649452269170578, 1.4364131745769486, 1.3078811222368394, 1.1793490698967304];
const kwNew = [1.1695906432748537, 1.07353128263739, 0.977471921999926, 0.8814125613624622];
sb.rtuWorkbookKwPerTon(8.52, 0.9).forEach((v, i) => check('H' + (5 + i) + ' existing kW/ton', near(v, kwExisting[i], 1e-5), 'got ' + v));
sb.rtuWorkbookKwPerTon(10.26, 1).forEach((v, i) => check('H' + (22 + i) + ' new kW/ton', near(v, kwNew[i], 1e-5), 'got ' + v));
// Heating: exact workbook value 3289.9 x (1 - 0.78/0.81) = 121.848...
check('Q146 heating therms unrounded', near(3289.9 * (1 - 0.78 / 0.81), 121.84814814814834, 1e-12));
// A partial replacement scales cooling by the replaced share (J20).
const half = sb.rtuWorkbookCoolingModel(8.52, 10.26, 41368, 207.1, 0.5);
check('J20 scales savings', near(half.coolingKwhSaved, m.coolingKwhSaved / 2, 1e-12));

console.log((fail ? 'FAIL' : 'PASS') + ' test-rtu-matches-workbook: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
