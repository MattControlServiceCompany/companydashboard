// The site VFD calc, with its DEFAULT method, must give the same results as the VFD workbook
// (VFD_Energy_Savings_Template draft.xlsx, sheet "VFD Energy Savings") for the workbook's own inputs:
// 15 HP, 90% motor efficiency, 500 h/yr, load factor 100% -> 75% (B2:B6).
// Workbook stored values: E2 6216.666..., E3 4662.5, E4 1554.1666... (kWh/yr, linear load factor).
// Dollars (E5) and payback (E6) are not template outputs: ECM templates carry no dollars
// (tools/gate-ecm-templates-no-dollars.js); the Energy Savings matrix prices the kWh.
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'app/ecm-calculators.js'), 'utf8')
  .replace(/\bconst\s+ECM_TEMPLATES\b/, 'var ECM_TEMPLATES')
  .replace(/\bconst\s+ECM_MEASURE_FIELD_MAP\b/, 'var ECM_MEASURE_FIELD_MAP');
const sb = { console, window: {}, document: { getElementById: () => ({}), createElement: () => ({ style: {} }), head: { appendChild() {} }, addEventListener() {}, readyState: 'complete' }, localStorage: { getItem: () => null, setItem() {} } };
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(root, 'computations/physics.js'), 'utf8'), sb);
vm.runInContext(fs.readFileSync(path.join(root, 'computations/fan-savings.js'), 'utf8'), sb);
vm.runInContext(src + '\nthis.calculateEcm = calculateEcm; this.ECM_TEMPLATES = ECM_TEMPLATES;', sb);

let pass = 0, fail = 0;
function check(name, ok, detail) { if (ok) pass++; else { fail++; console.log('FAIL ' + name + ' ' + (detail || '')); } }

const tpl = sb.ECM_TEMPLATES.vfd_savings;
const defaults = {};
tpl.inputs.forEach((input) => { defaults[input.id] = input.default; });
check('default method is the workbook linear load factor', defaults.use_affinity === 'linear', 'got ' + defaults.use_affinity);
const out = sb.calculateEcm('vfd_savings', Object.assign({}, defaults, { hp: 15, motor_eff: 90, hours: 500, load_before: 100, load_after: 75 }));
check('E2 baseline kWh', Math.abs(out.baseline_kwh - 6216.666666666666) <= 0.5, 'got ' + out.baseline_kwh);
check('E3 post-VFD kWh', Math.abs(out.post_vfd_kwh - 4662.5) <= 0.5, 'got ' + out.post_vfd_kwh);
check('E4 kWh saved', Math.abs(out.savings_kwh - 1554.1666666666667) <= 0.5, 'got ' + out.savings_kwh);
console.log((fail ? 'FAIL' : 'PASS') + ' test-vfd-matches-workbook: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
