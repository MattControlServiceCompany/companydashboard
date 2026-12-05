// The site outdoor air templates (oa_dampers, dcv, oa_erw) must give the same results as the three outdoor air workbooks of the calcs
// folder for the same inputs. Expected values are the workbooks' stored cell values (sheet "Savings Calculator"), copied as literals.
//   "OA Calc"                                      -> oa_dampers   rows 41-43 (existing) and 48-50 (new), January to December
//   "Outdoor Air Calc - New Units with DCV"        -> dcv          rows 41-43, 48-50, fan rows 60 and 64
//   "Outdoor Air Calc with Energy Recovery"        -> oa_erw       rows 40-42, 47-49, fan rows 59 and 63
//   "Energy Recovery Wheel - Effectiveness Calcs"  -> ervWorkbookEffectiveness (C12, C22)
// Tolerance: monthly values must agree to a relative 1e-9 (floating point only, the same formulas); the template results are whole numbers
// that must equal the rounded workbook cell.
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
vm.runInContext(src + '\nthis.calculateEcm = calculateEcm; this.oaWorkbookHourlyModel = oaWorkbookHourlyModel; this.oaWorkbookSavings = oaWorkbookSavings; this.ervWorkbookEffectiveness = ervWorkbookEffectiveness; this.oaWorkbookWeatherHours = oaWorkbookWeatherHours;', sb);

let pass = 0, fail = 0;
function check(name, ok, detail) { if (ok) pass++; else { fail++; console.log('FAIL ' + name + ' ' + (detail || '')); } }
const near = (a, b, rel) => Math.abs(a - b) <= Math.max(Math.abs(b) * rel, 1e-9);
function checkMonths(name, got, expected) {
  check(name + ' has 12 months', got.length === 12);
  got.forEach((value, month) => check(name + ' month ' + (month + 1), near(value, expected[month], 1e-9), 'got ' + value + ' expected ' + expected[month]));
}

// ── Weather: 8,760 hours; first and last row of "Bin Data" TData (B32 = 19 F, 6.24 Btu/lb; B8791 = 37.9 F, 12.78 Btu/lb).
const weather = sb.oaWorkbookWeatherHours();
check('weather has 8760 hours', weather.length === 8760, weather.length);
check('first hour dry bulb 19', weather[0].dryBulb === 19 && weather[0].enthalpy === 6.24);
check('last hour dry bulb 37.9', weather[8759].dryBulb === 37.9 && weather[8759].enthalpy === 12.78 && weather[8759].monthIndex === 11 && weather[8759].hourOfDay === 24);

// ── Energy Recovery Wheel - Effectiveness Calcs: Existing Wheel Info C12 and C22 (HRU-1, 2,670 CFM OA, 2,650 CFM EA).
check('C12 winter effectiveness', near(sb.ervWorkbookEffectiveness(2670, 2650, 0, 59, 72), 0.82562893081761, 1e-12));
check('C22 summer effectiveness', near(sb.ervWorkbookEffectiveness(2670, 2650, 39, 30.4, 20), 0.4560476663356505, 1e-12));
// Outdoor Air Calc with Energy Recovery: Wheel Info H14 and H24 (32,400 CFM OA, 31,100 CFM EA), and 0 with no air flow (C14, C24).
check('H14 winter effectiveness', near(sb.ervWorkbookEffectiveness(32400, 31100, 0, 59, 72), 0.8536977491961415, 1e-12));
check('H24 summer effectiveness', near(sb.ervWorkbookEffectiveness(32400, 31100, 39, 30.4, 20), 0.47155187002876975, 1e-12));
check('C14 no air flow gives 0', sb.ervWorkbookEffectiveness(0, 0, 0, 59, 72) === 0);

// ── Workbook 1 "OA Calc": Savings Calculator B6:B30 (existing) and G6:G30 (new), kW_ton F5:F8 and F15:F18.
// Existing and New have the same inputs except the typed day of week of the first hour (Existing!M33 = 7, New!M33 = 1) and the kW/ton.
const WB1 = {
  e_cool: [0, 0, 33.6695625, 228.00318750000002, 1125.2021249999998, 3501.6928124999986, 5068.360687499995, 4960.703812500004, 1928.1266250000008, 128.62612499999997, 0, 0],
  e_heat_kwh: [15861.554999999998, 14375.236319999998, 8752.57218, 4140.775619999999, 1098.67968, 38.28924, 61.705799999999996, 36.54882, 407.25828, 4002.0166799999997, 10633.649759999998, 14453.55522],
  e_fuel: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  n_cool: [0, 0, 23.464875, 167.7856875, 1130.2888124999995, 3487.3664999999987, 5184.464999999998, 4905.428437499999, 1765.9466249999994, 94.42012499999998, 0, 0],
  n_heat_kwh: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  n_fuel: [684.4095, 617.8004999999999, 368.52975, 159.57675, 54.03374999999999, 0, 0, 1.5592499999999998, 19.73025, 187.43399999999997, 442.314, 606.0825]
};
const wb1Building = (firstWeekday) => ({ heatingSetpoint: 70, heatingCutoff: 60, coolingCutoff: 65, targetEnthalpy: 29.7, baseEnthalpy: 23.6,
  schedule: { weekday: { on: 6, off: 16 }, saturday: { on: 6, off: 12 }, sunday: { on: 0, off: 0 } }, firstWeekday: firstWeekday });
{
  const existing = sb.oaWorkbookHourlyModel({ oaCfm: 5000, dcvFraction: 1, kwPerTon: [1.1, 1.0, 0.95, 0.88], wheel: null }, wb1Building(7));
  const replacement = sb.oaWorkbookHourlyModel({ oaCfm: 5000, dcvFraction: 1, kwPerTon: [1.2, 1.0, 0.98, 0.89], wheel: null }, wb1Building(1));
  checkMonths('wb1 existing cooling kWh (row 41)', existing.coolingKwh, WB1.e_cool);
  checkMonths('wb1 existing heating kWh, electric COP 1 (row 42 = MBtu / 1 x 0.293)', existing.heatingMbtu.map((m) => (m / 1) * 0.293), WB1.e_heat_kwh);
  checkMonths('wb1 new cooling kWh (row 48)', replacement.coolingKwh, WB1.n_cool);
  checkMonths('wb1 new heating therms, gas AFUE 0.8 (row 50 = MBtu / 0.8 x 0.01)', replacement.heatingMbtu.map((m) => (m / 0.8) * 0.01), WB1.n_fuel);
}
// Template, new side only (existing outdoor air 0): savings = minus the new energy (N48 = 16,759.17 kWh, N50 = 3,141.47 therms).
const wb1Inputs = (extra) => Object.assign({
  existing_oa_cfm: 5000, existing_dcv_fraction: 1, existing_kw_ton_95f: 1.1, existing_kw_ton_85f: 1.0, existing_kw_ton_75f: 0.95, existing_kw_ton_65f: 0.88,
  new_oa_cfm: 5000, new_dcv_fraction: 1, new_kw_ton_95f: 1.2, new_kw_ton_85f: 1.0, new_kw_ton_75f: 0.98, new_kw_ton_65f: 0.89,
  heating_setpoint: 70, heating_cutoff: 60, cooling_cutoff: 65, target_enthalpy: 29.7, base_enthalpy: 23.6,
  weekday_on: 6, weekday_off: 16, saturday_on: 6, saturday_off: 12, sunday_on: 0, sunday_off: 0, first_weekday: 1,
  heating_source: 'gas', boiler_afue: 80, electric_cop: 1 }, extra);
{
  const r = sb.calculateEcm('oa_dampers', wb1Inputs({ existing_oa_cfm: 0 }));
  check('wb1 template, new side only: cooling kWh = -N48', r.kwh_saved === -16759, r.kwh_saved);
  check('wb1 template, new side only: therms = -N50', r.therms_saved === -3141, r.therms_saved);
  check('wb1 template, new side only: electric heating 0 for a gas building', r.heating_kwh_saved === 0, r.heating_kwh_saved);
  const e = sb.calculateEcm('oa_dampers', wb1Inputs({ new_oa_cfm: 0, first_weekday: 7, heating_source: 'electric' }));
  check('wb1 template, existing side only: cooling kWh = N41 (16,974.38)', e.kwh_saved === 16974, e.kwh_saved);
  check('wb1 template, existing side only: electric heating = N42 (73,861.84)', e.heating_kwh_saved === 73862, e.heating_kwh_saved);
  check('wb1 template, existing side only: no therms for electric heating', e.therms_saved === 0, e.therms_saved);
  check('wb1 template: outside air removed = 5,000 - 0', e.excess_cfm === 5000, e.excess_cfm);
  // Same equipment, same weekday, same schedule: nothing to save.
  const same = sb.calculateEcm('oa_dampers', wb1Inputs({ new_kw_ton_95f: 1.1, new_kw_ton_85f: 1.0, new_kw_ton_75f: 0.95, new_kw_ton_65f: 0.88 }));
  check('wb1 template: identical existing and new give 0', same.kwh_saved === 0 && same.therms_saved === 0, JSON.stringify(same));
}

// ── Workbook 2 "Outdoor Air Calc - New Units with DCV": existing OA 0 CFM, new OA 52,770 CFM with DCV 0.33, fan kW 1.6 (Outdoor Air Values Q13).
const WB2 = {
  n_cool: [0, 0, 64.02178779001298, 456.43334104973246, 3097.1123047305996, 9625.721501537546, 14600.888230879253, 13597.324440553733, 4922.345637412729, 256.0559813553047, 0, 0],
  n_fuel: [2383.6750947900014, 2151.68793741, 1283.522783895003, 555.7770964350008, 188.1898251749999, 0, 0, 5.430587085, 68.71690930500002, 652.7988838800012, 1540.5000454800052, 2110.876252650002],
  n_fan: [406.40000000000003, 358.40000000000003, 400, 374.40000000000003, 406.40000000000003, 384, 390.40000000000003, 406.40000000000003, 368, 406.40000000000003, 390.40000000000003, 384]
};
const wb2NewTons = [0.9186097668279812, 0.8431664247531044, 0.7677230826782276, 0.6922797406033508]; // kW_ton F15:F18 (cached from RTUkW_ton H22:H25)
{
  const building = { heatingSetpoint: 70, heatingCutoff: 60, coolingCutoff: 65, targetEnthalpy: 29.7, baseEnthalpy: 23.6,
    schedule: { weekday: { on: 6, off: 16 }, saturday: { on: 6, off: 12 }, sunday: { on: 0, off: 0 } }, firstWeekday: 1 };
  const m = sb.oaWorkbookHourlyModel({ oaCfm: 52770, dcvFraction: 0.33, kwPerTon: wb2NewTons, wheel: null }, building);
  checkMonths('wb2 new cooling kWh (row 48)', m.coolingKwh, WB2.n_cool);
  checkMonths('wb2 new heating therms (row 50)', m.heatingMbtu.map((v) => (v / 0.8) * 0.01), WB2.n_fuel);
  checkMonths('wb2 new fan kWh (row 64 = hours on x 1.6)', m.fanHours.map((h) => h * 1.6), WB2.n_fan);
  check('wb2 hours on = 2,922 (New!S13)', m.fanHours.reduce((a, b) => a + b, 0) === 2922);
}
{
  const r = sb.calculateEcm('dcv', Object.assign(wb1Inputs({}), {
    existing_oa_cfm: 0, new_oa_cfm: 52770, new_dcv_fraction: 0.33,
    new_kw_ton_95f: wb2NewTons[0], new_kw_ton_85f: wb2NewTons[1], new_kw_ton_75f: wb2NewTons[2], new_kw_ton_65f: wb2NewTons[3], fan_kw: 1.6 }));
  check('wb2 template cooling kWh = N34 (-46,619.90)', r.cool_kwh_saved === -46620, r.cool_kwh_saved);
  check('wb2 template therms = N36 (-10,941.18)', r.therms_saved === -10941, r.therms_saved);
  check('wb2 template fan kWh = N56 (-4,675.20)', r.fan_kwh_saved === -4675, r.fan_kwh_saved);
  check('wb2 template electric heating 0 (gas)', r.heating_kwh_saved === 0, r.heating_kwh_saved);
  check('wb2 template flow reduced = 0 - 52,770 x 0.33 (L6 = 17,414.1)', r.cfm_saved === -17414, r.cfm_saved);
}

// ── Workbook 3 "Outdoor Air Calc with Energy Recovery": existing wheel 0 CFM, new wheel 32,400 CFM OA and 31,100 CFM EA, wheel reduced by 35% (Wheel Info J13).
const WB3 = {
  n_cool: [0, 0, 110.03446405519007, 660.4920262380057, 5453.337069618545, 16739.450207482438, 26608.822328108323, 23805.924479619105, 8384.27196103338, 474.46667758997074, 0, 0],
  n_fuel: [1861.1650968749996, 1694.4530636250004, 898.6402743749999, 362.1545336249998, 123.21157050000012, 6.215818500000008, 0, 8.370712125000008, 60.68943225000004, 406.930473, 1131.2034243750008, 1589.2690556249986],
  n_fan: [4529.16, 3938.4, 4332.24, 4135.32, 4529.16, 4135.32, 4332.24, 4529.16, 3938.4, 4529.16, 4332.24, 4135.32]
};
const wb3Tons = [1.1915767847971241, 1.0936837790635554, 0.9957907733299866, 0.8978977675964177]; // kW_ton F5:F8 and F15:F18
const wb3Building = { heatingSetpoint: 68, heatingCutoff: 60, coolingCutoff: 65, targetEnthalpy: 29.7, baseEnthalpy: 22.5,
  schedule: { weekday: { on: 5, off: 17 }, saturday: { on: 0, off: 0 }, sunday: { on: 0, off: 0 } }, firstWeekday: 1 };
{
  const winter = 0.8536977491961415 * (1 - 0.35); // Wheel Info I14
  const summer = 0.47155187002876975 * (1 - 0.35); // Wheel Info I24
  const m = sb.oaWorkbookHourlyModel({ oaCfm: 32400, dcvFraction: 1, kwPerTon: wb3Tons,
    wheel: { winterEffectiveness: winter, summerEffectiveness: summer, lowCfm: 31100, returnTemp: 72, returnEnthalpy: 20 } }, wb3Building);
  checkMonths('wb3 new cooling kWh (row 47)', m.coolingKwh, WB3.n_cool);
  checkMonths('wb3 new heating therms (row 49)', m.heatingMbtu.map((v) => (v / 0.8) * 0.01), WB3.n_fuel);
  checkMonths('wb3 new fan kWh (row 63 = hours on x 16.41)', m.fanHours.map((h) => h * 16.41), WB3.n_fan);
  check('wb3 hours on = 3,132 (New!S13)', m.fanHours.reduce((a, b) => a + b, 0) === 3132);
}
{
  const inputs = Object.assign(wb1Inputs({}), {
    existing_oa_cfm: 0, existing_ea_cfm: 0, new_oa_cfm: 32400, new_ea_cfm: 31100,
    existing_oa_winter_temp: 0, existing_sa_winter_temp: 59, existing_ra_winter_temp: 72, existing_oa_summer_enthalpy: 39, existing_sa_summer_enthalpy: 30.4, existing_ra_summer_enthalpy: 20,
    new_oa_winter_temp: 0, new_sa_winter_temp: 59, new_ra_winter_temp: 72, new_oa_summer_enthalpy: 39, new_sa_summer_enthalpy: 30.4, new_ra_summer_enthalpy: 20,
    existing_kw_ton_95f: wb3Tons[0], existing_kw_ton_85f: wb3Tons[1], existing_kw_ton_75f: wb3Tons[2], existing_kw_ton_65f: wb3Tons[3],
    new_kw_ton_95f: wb3Tons[0], new_kw_ton_85f: wb3Tons[1], new_kw_ton_75f: wb3Tons[2], new_kw_ton_65f: wb3Tons[3],
    erw_derate: 35, heating_setpoint: 68, base_enthalpy: 22.5, weekday_on: 5, weekday_off: 17, saturday_on: 0, saturday_off: 0, fan_kw: 16.41 });
  const r = sb.calculateEcm('oa_erw', inputs);
  check('wb3 template cooling kWh = N33 (-82,236.80)', r.cooling_savings_kwh === -82237, r.cooling_savings_kwh);
  check('wb3 template therms = N35 (-8,142.30)', r.heating_savings_therms === -8142, r.heating_savings_therms);
  check('wb3 template fan kWh = N55 (-51,396.12)', r.fan_kwh_saved === -51396, r.fan_kwh_saved);
  check('wb3 template electric heating 0 (gas)', r.heating_savings_kwh === 0, r.heating_savings_kwh);
  check('wb3 new winter effectiveness = I14 = 55.5%', r.erw_winter_eff_derated === 55.5, r.erw_winter_eff_derated);
  check('wb3 new summer effectiveness = I24 = 30.7%', r.erw_summer_eff_derated === 30.7, r.erw_summer_eff_derated);
  check('wb3 existing wheel with no air flow = 0%', r.existing_erw_winter_eff === 0 && r.existing_erw_summer_eff === 0);
}

console.log((fail ? 'FAIL' : 'PASS') + ' test-oa-matches-workbook: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
