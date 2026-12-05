// The site RTU replacement calc must give the same results as the calcs-folder workbooks that use the same
// "Savings Calculator" layout: workbook case 1 (split-system air handlers), case 2 (ground source heat pumps),
// case 3 (dedicated outdoor air units). Expected values are stored cell values (sheet!cell) copied as literals.
// Cooling kW/ton values RTUkW_ton!H5:H8 / H22:H25 are typed (goal seek) in the workbooks. Part 1 runs the site model on those typed
// values (exact match). Part 2 runs the site's own exact solve (the shown whole numbers can differ by the goal-seek residual).
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'app/ecm-calculators.js'), 'utf8')
  .replace(/\bconst\s+ECM_TEMPLATES\b/, 'var ECM_TEMPLATES')
  .replace(/\bconst\s+ECM_MEASURE_FIELD_MAP\b/, 'var ECM_MEASURE_FIELD_MAP');
const sb = { console, window: {}, document: { getElementById: () => ({}), createElement: () => ({ style: {} }), head: { appendChild() {} }, addEventListener() {}, readyState: 'complete', body: { appendChild() {} } }, Math, Date, Object, Array, JSON, Number, String, isNaN, parseFloat, parseInt, Intl };
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(root, 'computations/physics.js'), 'utf8'), sb);
vm.runInContext(fs.readFileSync(path.join(root, 'computations/fan-savings.js'), 'utf8'), sb);
vm.runInContext(src + '\nthis.calculateEcm = calculateEcm; this.cool = rtuWorkbookCoolingFromKwPerTon; this.coolSolve = rtuWorkbookCoolingModel; this.heat = rtuWorkbookHeatingModel; this.heatEff = rtuWorkbookHeatingEfficiencies;', sb);

let pass = 0, fail = 0;
function check(name, ok, detail) { if (ok) pass++; else { fail++; console.log('FAIL ' + name + ' ' + (detail || '')); } }
const near = (a, b, rel) => Math.abs(a - b) <= Math.abs(b) * rel;

const cases = [
  {
    name: 'case 1 split-system AHUs',
    // inputs: RTUkW_ton!D2 = 11.35 existing EER, D21 = 11.95 new EER, Savings Calculator!Q32 = 17394, Q35 = 79.8, J20 = 1.
    // heating E100 = 1 (electric), D107 = D127 = 1, Q111 = 68500, S113 = 152.1.
    kwTonExisting: [1.1747430249632893, 1.078270098090344, 0.9817971712173986, 0.8853242443444533],
    kwTonNew: [1.00418410041841, 0.9217128079027436, 0.8392415153870771, 0.7567702228714107],
    cooling: { existingEer: 11.35, newEer: 11.95, kwh: 17394, kw: 79.8, fraction: 1 },
    heating: { fuel: 'electric', eff: [1, 1], newEff: [1, 1], use: 68500, kw: 152.1 },
    expect: { Q44: 14868.384710743761, Q46: 68.21362857423311, Q47: 2525.6152892562386, Q48: 11.586371425766893, Q144: 0, Q145: 0, T9: 2525.6152892562386, T10: 11.586371425766893, T11: 0 },
    tolSolve: 1e-4,
  },
  {
    name: 'case 2 ground source heat pumps',
    // inputs: D2 = 15.26, D21 = 15.25, Q32 = 130169, Q35 = 479.7, J20 = 1. Heating E100 = 1: D107 = D127 = 0.8, D110 = 4.41 (RTUkW_ton!V83), D130 = 5.42 (AE83),
    // Q111 = 89587, S113 = 189.9.
    kwTonExisting: [0.8737439930100477, 0.801981419523319, 0.7302188460365904, 0.6584562725498617],
    kwTonNew: [0.7868852459016392, 0.7222722666594174, 0.6576592874171955, 0.5930463081749735],
    cooling: { existingEer: 15.26, newEer: 15.25, kwh: 130169, kw: 479.7, fraction: 1 },
    heating: { fuel: 'electric', eff: [0.8, 4.41], newEff: [0.8, 5.42], use: 89587, kw: 189.9 },
    expect: { Q44: 117235.42371491114, Q46: 432.0217045974443, Q47: 12933.576285088842, Q48: 47.67829540255575, Q131: 75360.42566426592, Q133: 183.25692762792494, Q144: 6.643072372075057, Q145: 14226.574335734173, T9: 27160.150620823013, T10: 54.3213677746308, T11: 0 },
    tolSolve: 1e-3,
  },
  {
    name: 'case 3 dedicated outdoor air units',
    // inputs: D2 = 11.05, D21 = 18.2, Q32 = 156691.3687995909, Q35 = 406, J20 = F20/C20 = 100/101. No heating (T93 = 0).
    kwTonExisting: [1.2066365007541477, 1.1075568737675119, 1.0084772467808762, 0.9093976197942405],
    kwTonNew: [0.6593406593406593, 0.6051871269064588, 0.5510335944722583, 0.4968800620380579],
    cooling: { existingEer: 11.05, newEer: 18.2, kwh: 156691.3687995909, kw: 406, fraction: 100 / 101 },
    heating: null,
    expect: { Q44: 85615.72995396557, Q46: 221.84543177220095, Q47: 70371.919649134, Q48: 182.33125567108806, Q144: 0, Q145: 0, T9: 70371.919649134, T10: 182.33125567108806, T11: 0 },
    tolSolve: 1e-3,
  },
];

for (const c of cases) {
  const k = c.cooling;
  // Part 1: typed kW/ton values. Q44 and Q46 are all-units-replaced values, so the fraction does not enter them.
  const m = sb.cool(c.kwTonExisting, c.kwTonNew, k.kwh, k.kw, k.fraction);
  check(c.name + ' Q44', near(m.newCoolingKwh, c.expect.Q44, 1e-9), 'got ' + m.newCoolingKwh);
  check(c.name + ' Q46', near(m.newCoolingKw, c.expect.Q46, 1e-9), 'got ' + m.newCoolingKw);
  check(c.name + ' Q47', near(m.coolingKwhSaved, c.expect.Q47, 1e-9), 'got ' + m.coolingKwhSaved);
  check(c.name + ' Q48', near(m.coolingKwSaved, c.expect.Q48, 1e-9), 'got ' + m.coolingKwSaved);
  // Part 2: the exact solve of the typed goal seek.
  const s = sb.coolSolve(k.existingEer, k.newEer, k.kwh, k.kw, k.fraction);
  check(c.name + ' Q47 solved', near(s.coolingKwhSaved, c.expect.Q47, c.tolSolve), 'got ' + s.coolingKwhSaved);
  check(c.name + ' Q48 solved', near(s.coolingKwSaved, c.expect.Q48, c.tolSolve), 'got ' + s.coolingKwSaved);
  check(c.name + ' Q44 solved', near(s.newCoolingKwh, c.expect.Q44, 1e-4), 'got ' + s.newCoolingKwh);
  // Heating.
  let kwhSaved = 0, kwSaved = 0;
  if (c.heating) {
    const h = c.heating;
    const heat = sb.heat(h.fuel, sb.heatEff(h.fuel, h.eff[0], h.eff[1]), sb.heatEff(h.fuel, h.newEff[0], h.newEff[1]), h.use, h.kw, k.fraction);
    kwhSaved = heat.useSaved; kwSaved = heat.kwSaved;
    if (c.expect.Q131 !== undefined) check(c.name + ' Q131', near(heat.newUse, c.expect.Q131, 1e-9), 'got ' + heat.newUse);
    if (c.expect.Q133 !== undefined) check(c.name + ' Q133', near(heat.newKw, c.expect.Q133, 1e-9), 'got ' + heat.newKw);
  }
  check(c.name + ' Q145', Math.abs(kwhSaved - c.expect.Q145) <= 1e-6 * Math.max(1, Math.abs(c.expect.Q145)), 'got ' + kwhSaved);
  check(c.name + ' Q144', Math.abs(kwSaved - c.expect.Q144) <= 1e-9 * Math.max(1, Math.abs(c.expect.Q144)), 'got ' + kwSaved);
  check(c.name + ' T9 = Q47 + Q145', near(m.coolingKwhSaved + kwhSaved, c.expect.T9, 1e-9), 'got ' + (m.coolingKwhSaved + kwhSaved));
  check(c.name + ' T10 = Q48 + Q144', near(m.coolingKwSaved + kwSaved, c.expect.T10, 1e-9), 'got ' + (m.coolingKwSaved + kwSaved));

  // Through the template (what the site shows): same inputs, whole numbers as the workbook shows them.
  const inputs = {
    replaced_tons: 100, existing_eer: k.existingEer, new_eer: k.newEer, existing_cooling_kwh: k.kwh, existing_cooling_kw: k.kw,
    heating_type: c.heating ? 'electric' : 'none', existing_heat_eff: c.heating ? c.heating.eff[0] * 100 : 80, new_heat_eff: c.heating ? c.heating.newEff[0] * 100 : 92,
    existing_heat_eff_low: c.heating ? c.heating.eff[1] * 100 : 80, new_heat_eff_low: c.heating ? c.heating.newEff[1] * 100 : 92,
    existing_heating_therms: 0, existing_heating_kwh: c.heating ? c.heating.use : 0, existing_heating_kw: c.heating ? c.heating.kw : 0, pct_replaced: k.fraction * 100,
  };
  const out = sb.calculateEcm('rtu_replacement', inputs);
  check(c.name + ' template total kWh within 0.1% of T9', near(out.total_kwh_saved, c.expect.T9, 1e-3), 'got ' + out.total_kwh_saved);
  check(c.name + ' template total kW within 0.05 of T10 (shown to one decimal)', Math.abs(out.total_kw_saved - c.expect.T10) <= 0.05, 'got ' + out.total_kw_saved);
  check(c.name + ' template T11 therms', out.heating_therms_saved === 0, 'got ' + out.heating_therms_saved);
}

// The saving is not clamped: a new unit that is worse than the existing one gives a negative saving, as in the workbook.
const worse = sb.calculateEcm('rtu_replacement', {
  replaced_tons: 50, existing_eer: 10, new_eer: 8, existing_cooling_kwh: 50000, existing_cooling_kw: 100, heating_type: 'none',
  existing_heat_eff: 80, new_heat_eff: 92, existing_heat_eff_low: 80, new_heat_eff_low: 92, existing_heating_therms: 0, existing_heating_kwh: 0, existing_heating_kw: 0, pct_replaced: 100,
});
check('no clamp: cooling kWh saved negative', worse.cooling_kwh_saved < 0, 'got ' + worse.cooling_kwh_saved);

console.log((fail ? 'FAIL' : 'PASS') + ' test-ecm72-81-matches-workbook: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
