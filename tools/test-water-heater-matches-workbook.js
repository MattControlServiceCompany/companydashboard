// The site gas domestic water heater template (water_heater_replacement) must give the same results as the calcs-folder workbook
// "Gas Domestic Water Heater Replacements" for the same inputs. Expected values are the workbook's stored cell values, copied as literals.
// Workbook case 1 inputs: Savings Calculator!C9:N9 (9.855 therms Jan-Jun and Sep-Dec, 8.76 Jul and Aug), D13:D16 = 0.9, F13:F16 = 0.98,
// Back-end!B1 = 7 (location 7), bin groups Back-end!F44:G47 = 37-37, 35-36, 33-34, 1-32.
// Outputs compared: Savings Calculator!C24:O24, C25:O25, P25, C38:O38 (O38 differs by the unit factor, see below).
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'app/ecm-calculators.js'), 'utf8')
  .replace(/\bconst\s+ECM_TEMPLATES\b/, 'var ECM_TEMPLATES')
  .replace(/\bconst\s+ECM_MEASURE_FIELD_MAP\b/, 'var ECM_MEASURE_FIELD_MAP');
const sb = { console, window: {}, document: { getElementById: () => ({}), createElement: () => ({ style: {} }), head: { appendChild() {} }, addEventListener() {}, readyState: 'complete', body: { appendChild() {} } }, Math, Date, Object, Array, JSON, Number, String, isNaN, parseFloat, parseInt, Intl };
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(root, 'app/data/water-heater-workbook-bins.js'), 'utf8') + '\nthis.WATER_HEATER_WORKBOOK_BINS = WATER_HEATER_WORKBOOK_BINS;', sb);
vm.runInContext(fs.readFileSync(path.join(root, 'computations/physics.js'), 'utf8'), sb);
vm.runInContext(fs.readFileSync(path.join(root, 'computations/fan-savings.js'), 'utf8'), sb);
vm.runInContext(src + '\nthis.calculateEcm = calculateEcm; this.waterHeaterWorkbookModel = waterHeaterWorkbookModel; this.waterHeaterWorkbookHours = waterHeaterWorkbookHours; this.WATER_HEATER_LOCATIONS = WATER_HEATER_LOCATIONS; this.ECM_TEMPLATES = ECM_TEMPLATES;', sb);

let pass = 0, fail = 0;
function check(name, ok, detail) { if (ok) pass++; else { fail++; console.log('FAIL ' + name + ' ' + (detail || '')); } }
const near = (a, b, rel) => Math.abs(a - b) <= Math.max(Math.abs(b) * rel, 1e-9);
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// ── Location table: Back-end!I3:T3 (bin 1), I10:T10 (bin 8), I20:T20 (bin 18), I38:T39 (bins 36 and 37) for location 7.
const bins = sb.WATER_HEATER_WORKBOOK_BINS;
check('template location list equals the data file list', JSON.stringify(sb.WATER_HEATER_LOCATIONS) === JSON.stringify(bins.names));
check('template select has 37 locations', sb.ECM_TEMPLATES.water_heater_replacement.inputs.find((i) => i.id === 'location').options.length === 37);
check('37 locations', bins.names.length === 37 && bins.names[6] === 'Kansas City, MO');
const kc = bins.hours[6];
const expectBin = { 1: [0, 0, 12, 24, 55, 51, 6, 32, 76, 44, 4, 0], 8: [4, 14, 33, 42, 21, 4, 0, 0, 12, 54, 41, 25], 18: [49, 56, 51, 3, 0, 0, 0, 0, 0, 0, 34, 52], 36: new Array(12).fill(0), 37: new Array(12).fill(0) };
// bin n of Back-end rows 3..39 is row n + 2: row 3 = bin 1, row 10 = bin 8, row 20 = bin 18, rows 38 and 39 = bins 36 and 37
Object.keys(expectBin).forEach((bin) => check('Back-end bin ' + bin + ' hours', JSON.stringify(kc[bin - 1]) === JSON.stringify(expectBin[bin]), JSON.stringify(kc[bin - 1])));

// ── Hours of the four groups: Back-end!I44:T47 (rows 44 = bin 37, 45 = bins 35-36, 46 = bins 33-34, 47 = bins 1-32).
const hours = sb.waterHeaterWorkbookHours(7, 37, 35, 33);
const exp46 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8];
const exp47 = [744, 672, 719, 492, 421, 133, 8, 116, 302, 492, 708, 736];
check('Back-end row 44 (bin 37)', hours[0].every((v) => v === 0));
check('Back-end row 45 (bins 35-36)', hours[1].every((v) => v === 0));
check('Back-end row 46 (bins 33-34)', JSON.stringify(hours[2]) === JSON.stringify(exp46), JSON.stringify(hours[2]));
check('Back-end row 47 (bins 1-32)', JSON.stringify(hours[3]) === JSON.stringify(exp47), JSON.stringify(hours[3]));

// ── Workbook case 1 through the template.
const therms = [9.854999999999999, 9.854999999999999, 9.854999999999999, 9.854999999999999, 9.854999999999999, 9.854999999999999, 8.76, 8.76, 9.854999999999999, 9.854999999999999, 9.854999999999999, 9.854999999999999];
const inputs = { location: '7', first_bin_180: 37, first_bin_155: 35, first_bin_130: 33 };
months.forEach((m, i) => { inputs['therms_' + m] = therms[i]; });
['180', '155', '130', '110'].forEach((t) => { inputs['eff_old_' + t] = 90; inputs['eff_new_' + t] = 98; });
const out = sb.calculateEcm('water_heater_replacement', inputs);
// Savings Calculator values are shown as #,##0 (P25 as 0.0%): O24 = 11,607, O25 = 10,659, P25 = 8.2%, O38 = 9.
check('O24 existing (shown)', out.existing_kbtu === 11607, 'got ' + out.existing_kbtu);
check('O25 new (shown)', out.new_kbtu === 10659, 'got ' + out.new_kbtu);
check('P25 savings % (shown)', out.pct_savings === 8.2, 'got ' + out.pct_savings);
check('O38 therms saved (shown)', out.therms_saved === 9, 'got ' + out.therms_saved);
check('O9 existing therms', out.existing_therms === 116, 'got ' + out.existing_therms);

const model = sb.waterHeaterWorkbookModel({
  monthlyTherms: therms, locationIndex: 7, firstBin180: 37, firstBin155: 35, firstBin130: 33,
  effExisting: [0.9, 0.9, 0.9, 0.9], effNew: [0.98, 0.98, 0.98, 0.98],
});
const wbExisting = [985.4999999999999, 985.4999999999999, 985.4999999999999, 985.4999999999999, 985.4999999999999, 985.4999999999999, 876, 876, 985.4999999999999, 985.4999999999999, 985.4999999999999, 985.4999999999999]; // C24:N24
const wbNew = [905.0510204081633, 905.0510204081633, 905.0510204081633, 905.0510204081633, 905.0510204081633, 905.0510204081633, 804.4897959183673, 804.4897959183673, 905.0510204081633, 905.0510204081633, 905.0510204081633, 905.0510204081631]; // C25:N25
const wbSavedMbtu = [0.8039266530612236, 0.8039266530612236, 0.8039266530612236, 0.8039266530612236, 0.8039266530612236, 0.8039266530612236, 0.7146014693877552, 0.7146014693877552, 0.8039266530612236, 0.8039266530612236, 0.8039266530612236, 0.8039266530612247]; // C38:N38
const kbtu = (therm) => therm * sb.KBTU_PER_THERM;
months.forEach((m, i) => {
  check('C24:N24 existing ' + m, near(kbtu(model.existingTherms[i]), wbExisting[i], 1e-9), 'got ' + kbtu(model.existingTherms[i]));
  check('C25:N25 new ' + m, near(kbtu(model.newTherms[i]), wbNew[i], 1e-9), 'got ' + kbtu(model.newTherms[i]));
  // C38:N38 = 9.993 x (existing - new) / 1000 in the workbook (D21 = 2, therms). The site returns therms: (existing - new) kBtu / 100.
  check('C38:N38 saved ' + m + ' (workbook value / 9.993 x 10)', near(model.savedTherms[i], (wbSavedMbtu[i] / 9.993) * 10, 1e-9), 'got ' + model.savedTherms[i]);
});
check('O24 unrounded', near(kbtu(model.annualExisting), 11606.999999999998, 1e-12));
check('O25 unrounded', near(kbtu(model.annualNew), 10659.489795918367, 1e-12), 'got ' + kbtu(model.annualNew));
check('P25 unrounded', near((model.annualExisting - model.annualNew) / model.annualExisting, 0.08163265306122436, 1e-12));
// Workbook problem not copied: O38 = 9.468469469387749 uses 9.993 therms per MMBtu where the same sheet turned therms into
// MMBtu with 10 (C10 = therms x 100 kBtu, W44 = kBtu / 1000). The site gives therms saved = (O24 - O25) / 100 = 9.4751...
check('therms saved unrounded (O24 - O25) / 100', near(model.annualExisting - model.annualNew, (11606.999999999998 - 10659.489795918367) / 100, 1e-12), 'got ' + (model.annualExisting - model.annualNew));
check('O38 differs from the site by the 9.993 factor only', near(model.annualExisting - model.annualNew, 9.468469469387749 * 10 / 9.993, 1e-9));

// ── Workbook case 2: different efficiencies per supply temperature, evaluated with the workbook formulas written out
// (Back-end!I56:T59 existing = hours/sum(hours) x gas x H/H, I69:T72 new = same x H(existing)/H(new)) on the cached hours of rows 44-47.
// December has hours in two groups (row 46 = 8 h at 130 F, row 47 = 736 h at 110 F), so a mixed month is covered.
const effOld = [0.86, 0.88, 0.9, 0.92], effNew = [0.94, 0.95, 0.97, 0.99]; // D13:D16 and F13:F16: 180, 155, 130, 110 F
const rows = [hours[0], hours[1], hours[2], hours[3]];
let wbNewAnnual = 0, wbExistingAnnual = 0;
for (let month = 0; month < 12; month++) {
  const total = rows.reduce((s, r) => s + r[month], 0);
  rows.forEach((r, t) => {
    wbExistingAnnual += (r[month] / total) * (therms[month] * 100) * effOld[t] / effOld[t];
    wbNewAnnual += (r[month] / total) * (therms[month] * 100) * effOld[t] / effNew[t];
  });
}
const m2 = sb.waterHeaterWorkbookModel({ monthlyTherms: therms, locationIndex: 7, firstBin180: 37, firstBin155: 35, firstBin130: 33, effExisting: effOld, effNew: effNew });
check('case 2 existing kBtu', near(kbtu(m2.annualExisting), wbExistingAnnual, 1e-12), 'got ' + kbtu(m2.annualExisting));
check('case 2 new kBtu', near(kbtu(m2.annualNew), wbNewAnnual, 1e-12), 'got ' + kbtu(m2.annualNew));
// The 8 cold hours of December use the 130 F efficiencies, the rest the 110 F ones.
const decExpected = therms[11] * 100 * ((8 / 744) * (0.9 / 0.97) + (736 / 744) * (0.92 / 0.99));
check('case 2 December new kBtu by hand', near(kbtu(m2.newTherms[11]), decExpected, 1e-12), 'got ' + kbtu(m2.newTherms[11]));

// ── Another location and moved bin limits give a different split; a month without gas is 0 (I69: IF(gas = 0, 0, ...)).
const zeroGas = Object.assign({}, inputs, { therms_jul: 0 });
const outZero = sb.waterHeaterWorkbookModel({ monthlyTherms: therms.map((v, i) => (i === 6 ? 0 : v)), locationIndex: 7, firstBin180: 37, firstBin155: 35, firstBin130: 33, effExisting: [0.9, 0.9, 0.9, 0.9], effNew: [0.98, 0.98, 0.98, 0.98] });
check('zero gas month is 0', outZero.existingTherms[6] === 0 && outZero.newTherms[6] === 0);
check('template with a zero month: gas used drops by that month', sb.calculateEcm('water_heater_replacement', zeroGas).existing_therms === Math.round(model.annualExisting - therms[6]));
const wide = sb.waterHeaterWorkbookHours(7, 30, 25, 10);
check('moved bin limits cover every hour', wide[0].map((v, i) => v + wide[1][i] + wide[2][i] + wide[3][i]).every((v, i) => v === kc.reduce((s, row) => s + row[i], 0)));

console.log((fail ? 'FAIL' : 'PASS') + ' test-water-heater-matches-workbook: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
