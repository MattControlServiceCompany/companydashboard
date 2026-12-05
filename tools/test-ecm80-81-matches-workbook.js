// The site templates unit_heater_replacement and damper_replacement must give the same results as two calcs-folder workbooks
// ("workbook case 1" = ECM #80 Install New Electric Unit Heaters, "workbook case 2" = ECM #81 Motorized Damper Replacement; both one sheet, "Sheet1").
// Expected values are the workbooks' stored cell values, copied as literals. Row numbers are the workbook rows (H:S or C:N = January to December).
// Tolerance: monthly values agree to a relative 1e-9 (floating point only, the same formulas); template results are whole numbers equal to the rounded cell.
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'app/ecm-calculators.js'), 'utf8')
  .replace(/\bconst\s+ECM_TEMPLATES\b/, 'var ECM_TEMPLATES')
  .replace(/\bconst\s+ECM_MEASURE_FIELD_MAP\b/, 'var ECM_MEASURE_FIELD_MAP');
const sb = { console, window: {}, document: { getElementById: () => ({}), createElement: () => ({ style: {} }), head: { appendChild() {} }, addEventListener() {}, readyState: 'complete', body: { appendChild() {} } }, Math, Date, Object, Array, JSON, Number, String, isNaN, parseFloat, parseInt, Intl };
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(root, 'app/data/oa-workbook-weather.js'), 'utf8') + '\nthis.OA_WORKBOOK_WEATHER = OA_WORKBOOK_WEATHER;', sb);
vm.runInContext(fs.readFileSync(path.join(root, 'computations/physics.js'), 'utf8'), sb);
vm.runInContext(fs.readFileSync(path.join(root, 'computations/fan-savings.js'), 'utf8'), sb);
vm.runInContext(src + '\nthis.calculateEcm = calculateEcm; this.unitHeaterWorkbookModel = unitHeaterWorkbookModel; this.damperWorkbookModel = damperWorkbookModel; this.ECM_TEMPLATES = ECM_TEMPLATES; this.ECM_MEASURE_FIELD_MAP = ECM_MEASURE_FIELD_MAP;', sb);

let pass = 0, fail = 0;
function check(name, ok, detail) { if (ok) pass++; else { fail++; console.log('FAIL ' + name + ' ' + (detail || '')); } }
const near = (a, b, rel) => Math.abs(a - b) <= Math.max(Math.abs(b) * rel, 1e-9);
function checkMonths(name, got, expected) {
  check(name + ' has 12 months', got.length === 12);
  got.forEach((value, month) => check(name + ' month ' + (month + 1), near(value, expected[month], 1e-9), 'got ' + value + ' expected ' + expected[month]));
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthInputs = (prefix, values) => { const o = {}; MONTHS.forEach((m, i) => { o[prefix + '_' + m] = values[i]; }); return o; };

// ── Workbook case 1: Sheet1 typed inputs and stored values.
const W1 = {"oldKw1": [5.526567719557196, 4.653894287822881, 2.8595726187183645, 0.7364649988586986, 0.396, 0, 0, 0, 0, 1.9800000000000002, 2.731963201744195, 3.801444619926199], "oldKw2": [4.4240453714637145, 3.7254658819188218, 2.289102323570004, 0.5895439511065844, 0.317, 0, 0, 0, 0, 0.2985636143578914, 2.186950340790176, 3.043075617466174], "oldKwh1": [1058.282221062731, 599.9763116900369, 179.30727817716098, 10.752388983337001, 2.8908000000000005, 0, 0, 0, 0, 14.548497008845304, 320.6371466053606, 733.0426525018447], "oldKwh2": [847.1602628204183, 480.28406769126696, 143.53638177313138, 8.607341686156133, 2.3141, 0, 0, 0, 0, 2.1937635608261745, 256.67165523711947, 586.8043455633454], "addKw1": [3.5, 3, 1.5, 0.25, 0, 0, 0, 0, 0, 0.25, 1.5, 2.5], "addKw2": [3.5, 3, 1.5, 0.25, 0, 0, 0, 0, 0, 0.25, 1.5, 2.5], "hours1": [191.48995810143143, 128.91919639427593, 62.70422265321765, 14.600000000000001, 7.300000000000001, 0, 0, 0, 0, 7.3477257620430825, 117.36510447895235, 192.83265331801044], "hours2": [191.48995810143143, 128.91919639427593, 62.70422265321764, 14.6, 7.299999999999999, 0, 0, 0, 0, 7.347725762043082, 117.36510447895236, 192.83265331801044], "existingKw": [9.95061309102091, 8.379360169741704, 5.148674942288368, 1.3260089499652832, 0.7130000000000001, 0, 0, 0, 0, 2.278563614357892, 4.918913542534371, 6.8445202373923735], "newKw": [7.995061309102091, 6.8379360169741705, 3.5148674942288367, 1.1630044749826416, 0.35650000000000004, 0, 0, 0, 0, 1.639281807178946, 3.491891354253437, 5.6844520237392375], "savedKw": [1.9555517819188193, 1.541424152767533, 1.6338074480595313, 0.1630044749826416, 0.35650000000000004, 0, 0, 0, 0, 0.6392818071789459, 1.427022188280934, 1.160068213653136], "existingKwh": [1905.4424838831492, 1080.260379381304, 322.84365995029236, 19.359730669493132, 5.2049, 0, 0, 0, 0, 16.74226056967148, 577.3088018424801, 1319.84699806519], "newKwh": [1439.935837620229, 840.5500597235892, 220.39703395468217, 16.979865334746567, 2.60245, 0, 0, 0, 0, 12.044993165857282, 391.446621777132, 1032.608468963976], "savedKwh": [465.5066462629202, 239.71031965771465, 102.44662599561019, 2.3798653347465653, 2.60245, 0, 0, 0, 0, 4.697267403814198, 185.86218006534807, 287.238529101214], "newKwh1": [55.26567719557196, 37.23115430258305, 17.9307278177161, 5.3761944916685005, 1.4454000000000002, 0, 0, 0, 0, 7.274248504422652, 21.85570561395356, 38.01444619926199], "newKwh2": [44.24045371463715, 29.803727055350574, 14.353638177313139, 4.303670843078066, 1.15705, 0, 0, 0, 0, 1.0968817804130873, 17.49560272632141, 30.430756174661745], "newKwh3": [670.21485335501, 386.7575891828278, 94.05633397982648, 3.6500000000000004, 0, 0, 0, 0, 0, 1.8369314405107706, 176.04765671842853, 482.0816332950261], "newKwh4": [670.21485335501, 386.7575891828278, 94.05633397982646, 3.65, 0, 0, 0, 0, 0, 1.8369314405107704, 176.04765671842853, 482.0816332950261], "newKw1": [0.5526567719557196, 0.4653894287822882, 0.28595726187183645, 0.3682324994293493, 0.198, 0, 0, 0, 0, 0.9900000000000001, 0.2731963201744195, 0.3801444619926199], "newKw2": [0.44240453714637146, 0.3725465881918822, 0.2289102323570004, 0.2947719755532922, 0.1585, 0, 0, 0, 0, 0.1492818071789457, 0.2186950340790176, 0.30430756174661744], "totals": {"T10": 39.55965454730091, "T17": 30.68299448045936, "T20": 8.876660066841541, "T26": 5247.00921436158, "T33": 3956.565330540212, "T36": 1290.4438838213678}, "d_exist": [426.03180722891653, 292.12639156626574, 294.47514371772854, 224.85857530120495, 116.47757401032713, 0, 0, 0, 0, 85.0826191910499, 148.5125628227195, 353.502108433735], "d_new": [421.77148915662735, 289.20512765060306, 291.53039228055127, 222.60998954819289, 115.31279827022387, 0, 0, 0, 0, 84.2317929991394, 147.0274371944923, 349.9670873493976], "d_saved": [4.260318072289181, 2.921263915662678, 2.944751437177274, 2.2485857530120654, 1.1647757401032663, 0, 0, 0, 0, 0.8508261919104996, 1.4851256282271947, 3.535021084337359], "d_tot": {"O7": 1941.0667822719472, "O8": 1921.6561144492275, "O9": 19.410667822719688}};
// Typed in the workbook formulas: H13:S13 and H14:S14 = existing kW x 0.1 (Jan-Mar, Nov, Dec), x 0.5 (Apr, May, Oct), x 1 (Jun-Sep);
// H29:S30 = new kW x 100 hours (Jan, Dec), x 80 hours (Feb, Nov), else x the existing hours (rows 4 and 5; 0 here means "existing hours").
const W1_KW_PCT = [10, 10, 10, 50, 50, 100, 100, 100, 100, 50, 10, 10];
const W1_NEW_HOURS = [100, 80, 0, 0, 0, 0, 0, 0, 0, 0, 80, 100];
const w1Inputs = Object.assign({},
  monthInputs('old1_kw', W1.oldKw1), monthInputs('old1_kwh', W1.oldKwh1), monthInputs('old2_kw', W1.oldKw2), monthInputs('old2_kwh', W1.oldKwh2),
  monthInputs('new_kw_pct', W1_KW_PCT), monthInputs('new_hours', W1_NEW_HOURS), monthInputs('add1_kw', W1.addKw1), monthInputs('add2_kw', W1.addKw2));
{
  const model = sb.unitHeaterWorkbookModel({
    oldKw: [W1.oldKw1, W1.oldKw2], oldKwh: [W1.oldKwh1, W1.oldKwh2],
    newKwFraction: W1_KW_PCT.map((pct) => pct / 100), newHours: W1_NEW_HOURS, addedKw: [W1.addKw1, W1.addKw2],
  });
  checkMonths('wb1 existing hours unit 1 (row 4)', model.existingHours[0], W1.hours1);
  checkMonths('wb1 existing hours unit 2 (row 5)', model.existingHours[1], W1.hours2);
  checkMonths('wb1 existing kW (row 10)', model.existingKw, W1.existingKw);
  checkMonths('wb1 new kW total (row 17)', model.newKwTotal, W1.newKw);
  checkMonths('wb1 saved kW (row 20)', model.savedKw, W1.savedKw);
  checkMonths('wb1 existing kWh (row 26)', model.existingKwh, W1.existingKwh);
  checkMonths('wb1 new kWh total (row 33)', model.newKwhTotal, W1.newKwh);
  checkMonths('wb1 saved kWh (row 36)', model.savedKwh, W1.savedKwh);
  check('wb1 T10 existing kW sum', near(model.monthlyKwSum.existing, W1.totals.T10, 1e-9));
  check('wb1 T17 new kW sum', near(model.monthlyKwSum.new, W1.totals.T17, 1e-9));
  check('wb1 T20 saved kW sum', near(model.monthlyKwSum.saved, W1.totals.T20, 1e-9));
  check('wb1 T26 existing kWh', near(model.annualExistingKwh, W1.totals.T26, 1e-9));
  check('wb1 T33 new kWh', near(model.annualNewKwh, W1.totals.T33, 1e-9));
  check('wb1 T36 saved kWh', near(model.annualSavedKwh, W1.totals.T36, 1e-9));
  const r = sb.calculateEcm('unit_heater_replacement', w1Inputs);
  check('wb1 template existing_kwh = round(T26)', r.existing_kwh === Math.round(W1.totals.T26), r.existing_kwh);
  check('wb1 template new_kwh = round(T33)', r.new_kwh === Math.round(W1.totals.T33), r.new_kwh);
  check('wb1 template kwh_saved = round(T36)', r.kwh_saved === Math.round(W1.totals.T36), r.kwh_saved);
  check('wb1 template kw_saved_months_sum = T20 to 0.01', r.kw_saved_months_sum === Math.round(W1.totals.T20 * 100) / 100, r.kw_saved_months_sum);
  // No inputs: every month has 0 run hours (IFERROR) and no use.
  const none = sb.calculateEcm('unit_heater_replacement', {});
  check('wb1 empty inputs give zero', none.existing_kwh === 0 && none.new_kwh === 0 && none.kwh_saved === 0);
}

// ── Workbook case 2: Sheet1 row 7 typed existing therms, row 8 = row 7 x 0.99, row 9 = row 7 - row 8.
const W2 = { existing: [426.03180722891653, 292.12639156626574, 294.47514371772854, 224.85857530120495, 116.47757401032713, 0, 0, 0, 0, 85.0826191910499, 148.5125628227195, 353.502108433735], newTherms: [421.77148915662735, 289.20512765060306, 291.53039228055127, 222.60998954819289, 115.31279827022387, 0, 0, 0, 0, 84.2317929991394, 147.0274371944923, 349.9670873493976], saved: [4.260318072289181, 2.921263915662678, 2.944751437177274, 2.2485857530120654, 1.1647757401032663, 0, 0, 0, 0, 0.8508261919104996, 1.4851256282271947, 3.535021084337359], O7: 1941.0667822719472, O8: 1921.6561144492275, O9: 19.410667822719688 };
{
  const model = sb.damperWorkbookModel({ monthlyTherms: W2.existing, pctSaved: 1 });
  checkMonths('wb2 new therms (row 8)', model.newTherms, W2.newTherms);
  checkMonths('wb2 saved therms (row 9)', model.savedTherms, W2.saved);
  check('wb2 O7 existing', near(model.annualExisting, W2.O7, 1e-9));
  check('wb2 O8 new', near(model.annualNew, W2.O8, 1e-9));
  check('wb2 O9 saved', near(model.annualSaved, W2.O9, 1e-9));
  const r = sb.calculateEcm('damper_replacement', Object.assign(monthInputs('therms', W2.existing), { pct_saved: 1 })); // the form passes the default 1; calculateEcm turns a missing input into 0
  check('wb2 pct_saved default is the workbook 1', sb.ECM_TEMPLATES.damper_replacement.inputs.find((i) => i.id === 'pct_saved').default === 1);
  check('wb2 template existing_therms = round(O7)', r.existing_therms === Math.round(W2.O7), r.existing_therms);
  check('wb2 template new_therms = round(O8)', r.new_therms === Math.round(W2.O8), r.new_therms);
  check('wb2 template therms_saved = round(O9) (19)', r.therms_saved === Math.round(W2.O9) && r.therms_saved === 19, r.therms_saved);
  const r5 = sb.calculateEcm('damper_replacement', Object.assign(monthInputs('therms', W2.existing), { pct_saved: 5 }));
  check('wb2 a typed 5 percent saves 5 percent of the gas', r5.therms_saved === Math.round(W2.O7 * 0.05), r5.therms_saved);
}

// ── Measure map.
check('unit heater maps kWh to electric heating', JSON.stringify(sb.ECM_MEASURE_FIELD_MAP.unit_heater_replacement) === JSON.stringify([{ field: 'kwh_saved', kind: 'kwh', endUse: ['heatingElectric'] }]));
check('damper maps therms to gas heating', JSON.stringify(sb.ECM_MEASURE_FIELD_MAP.damper_replacement) === JSON.stringify([{ field: 'therms_saved', kind: 'gas', endUse: ['heatingGas'] }]));

console.log((fail ? 'FAIL' : 'PASS') + ' test-ecm80-81-matches-workbook: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
