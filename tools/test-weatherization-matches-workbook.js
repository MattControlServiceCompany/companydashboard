// The site weatherization template must give the same results as the weatherization workbook of the calcs folder for the same
// inputs. Workbook: "ECM #51-69 Weatherization Savings Calc 2025.05.09.xlsx" (the .05.09(1) copy is identical).
// Expected values are the stored cell values, copied as literals. One case = one building row of sheet "Weatherization Calibration"
// (rows 10 to 28, workbook cases 1 to 19). Inputs D, E (audit), F, G, H (model) are the typed cells; thresholds M5 = 0.045, M6 = 0.0666.
//   Calibration I, J, K, L, M, N, Q, R, T, U, V, W per case; months K36:V54 (kWh) and W36:AH54 (therms) for the cases flagged "Included"
//   (H36:H54 = x); Output!D42:P60 and D64:P82 are the same cells; Output!D61:P61 and D83:P83 are the sums.
// Tolerance: relative 1e-9 (floating point only, same formulas); the template results are whole numbers equal to the rounded cell.
// Workbook problems not copied (the site does the correct thing; checked below):
//   Calibration!M10 = K10 and N10 = J10 (case 1): every other row uses K x 4/6 and J + K x 2/6; the site uses the rule of the other rows.
//   Calibration!R25 is the typed number 12130 (case 16): entered as model gas heating G.
//   Calibration!I29:N29 total only rows 10 to 14: not copied.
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
vm.runInContext(src + '\nthis.calculateEcm = calculateEcm; this.ECM_TEMPLATES = ECM_TEMPLATES; this.ECM_MEASURE_FIELD_MAP = ECM_MEASURE_FIELD_MAP;', sb);

let pass = 0, fail = 0;
function check(name, ok, detail) { if (ok) pass++; else { fail++; console.log('FAIL ' + name + ' ' + (detail || '')); } }
const near = (a, b) => Math.abs(a - b) <= Math.max(Math.abs(b) * 1e-9, 1e-9);
function checkNear(name, got, expected) { check(name, near(got, expected), 'got ' + got + ' expected ' + expected); }

const CASES = [{"cal_row":10,"D":0,"E":3724.96,"F":21591,"G":0,"H":16463.4,"I":0,"J":1437.9606,"K":740.8530000000001,"L":0,"M":740.8530000000001,"N":1437.9606,"Q":1,"R":736.8941979522184,"T":0,"U":0.22625703074699027,"V":0,"W":0.045},{"cal_row":11,"D":494.55,"E":1178.49,"F":76528,"G":15826,"H":183302.29568280844,"I":494.55,"J":2052.672448502471,"K":1178.49,"L":424.49291984633203,"M":785.66,"N":2445.502448502471,"Q":0.14165823506959446,"R":18437.8771331058,"T":0.026822502201840775,"U":0.00642921571500279,"V":0.026822502201840775,"W":0.00642921571500279,"monthly_kwh":[305.6878060628089,305.6878060628089,305.6878060628089,305.6878060628089,305.6878060628089,196.415,196.415,196.415,196.415,305.6878060628089,305.6878060628089,305.6878060628089],"monthly_therms":[53.061614980791504,53.061614980791504,53.061614980791504,53.061614980791504,53.061614980791504,0,0,0,0,53.061614980791504,53.061614980791504,53.061614980791504],"p_kwh":3231.1624485024704,"p_therms":424.492919846332},{"cal_row":12,"D":0,"E":0,"F":10751.769334999997,"G":0,"H":0,"I":0,"J":716.0678377109999,"K":0,"L":0,"M":0,"N":716.0678377109999,"Q":1,"R":366.9545848122866,"T":0,"U":0,"V":0,"W":0},{"cal_row":13,"D":0,"E":0,"F":13694.975818566845,"G":0,"H":0,"I":0,"J":912.0853895165519,"K":0,"L":0,"M":0,"N":912.0853895165519,"Q":1,"R":467.40531803982407,"T":0,"U":0,"V":0,"W":0},{"cal_row":14,"D":0,"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":0,"M":0,"N":0,"Q":0,"R":0,"T":0,"U":0,"V":0,"W":0},{"cal_row":15,"D":1070.39,"E":2125.58,"F":2878,"G":2187,"H":41571.55642042759,"I":152.19600204778158,"J":191.6748,"K":1870.7200389192412,"L":145.6542,"M":1247.1466926128273,"N":815.2481463064137,"Q":0.0429827456684952,"R":2285.2252559726962,"T":0.4683958385294465,"U":0.05113063313057782,"V":0.0666,"W":0.045},{"cal_row":16,"D":1040.59,"E":2066.39,"F":1270,"G":4230,"H":21864.616434139836,"I":284.6047576791809,"J":84.58200000000001,"K":983.9077395362926,"L":281.718,"M":655.938493024195,"N":412.5512465120975,"Q":0.01014304083572267,"R":4273.344709897611,"T":0.2435071520417861,"U":0.09450840385077593,"V":0.0666,"W":0.045},{"cal_row":17,"D":0,"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":0,"M":0,"N":0,"Q":0,"R":0,"T":0,"U":0,"V":0,"W":0},{"cal_row":18,"D":0,"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":0,"M":0,"N":0,"Q":0,"R":0,"T":0,"U":0,"V":0,"W":0},{"cal_row":19,"D":0,"E":6437.98,"F":191036.3870242385,"G":0,"H":77237.50292534457,"I":0,"J":12723.023375814286,"K":3475.6876316405055,"L":0,"M":2317.125087760337,"N":13881.585919694455,"Q":1,"R":6520.013209018379,"T":0,"U":0.08335303131462907,"V":0,"W":0.045,"monthly_kwh":[1735.1982399618068,1735.1982399618068,1735.1982399618068,1735.1982399618068,1735.1982399618068,579.2812719400843,579.2812719400843,579.2812719400843,579.2812719400843,1735.1982399618068,1735.1982399618068,1735.1982399618068],"monthly_therms":[0,0,0,0,0,0,0,0,0,0,0,0],"p_kwh":16198.71100745479,"p_therms":0},{"cal_row":20,"D":1025.35,"E":635.58,"F":0,"G":2662.979605,"H":2836.488895532816,"I":177.354441693,"J":0,"K":127.64200029897671,"L":177.354441693,"M":85.09466686598446,"N":42.54733343299223,"Q":0,"R":2662.979605,"T":0.38503862293004676,"U":0.22407279683025533,"V":0.0666,"W":0.045},{"cal_row":21,"D":0,"E":3915.16,"F":43157.06577147028,"G":0,"H":1518.166824221247,"I":0,"J":2874.260580379921,"K":68.31750708995611,"L":0,"M":45.5450047266374,"N":2897.03308274324,"Q":1,"R":1472.9373983436956,"T":0,"U":2.5788733738193135,"V":0,"W":0.045},{"cal_row":22,"D":756.05,"E":1801.63,"F":16457.611644416946,"G":4670.04535,"H":46966.938188973094,"I":348.433789440313,"J":1096.0769355181685,"K":1801.63,"L":311.02502031000006,"M":1201.0866666666666,"N":1696.6202688515018,"Q":0.10736263320042065,"R":5231.738580184879,"T":0.14451219005160665,"U":0.03835953693108714,"V":0.0666,"W":0.03835953693108714},{"cal_row":23,"D":0,"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":0,"M":0,"N":0,"Q":0,"R":0,"T":0,"U":0,"V":0,"W":0},{"cal_row":24,"D":0,"E":6661.31,"F":125724.34753988123,"G":15890.497475,"H":366680.91519404616,"I":0,"J":8373.24154615609,"K":6661.31,"L":0,"M":4440.873333333333,"N":10593.678212822757,"Q":0.2126178960030677,"R":20181.43083813588,"T":0,"U":0.018166503147497765,"V":0,"W":0.018166503147497765,"monthly_kwh":[1324.2097766028446,1324.2097766028446,1324.2097766028446,1324.2097766028446,1324.2097766028446,1110.2183333333332,1110.2183333333332,1110.2183333333332,1110.2183333333332,1324.2097766028446,1324.2097766028446,1324.2097766028446],"monthly_therms":[0,0,0,0,0,0,0,0,0,0,0,0],"p_kwh":15034.551546156094,"p_therms":0},{"cal_row":25,"D":2593.36,"E":1607.53,"F":0,"G":12130,"H":0,"I":807.8580000000001,"J":0,"K":1607.53,"L":807.8580000000001,"M":1071.6866666666665,"N":535.8433333333332,"Q":0,"R":12130,"T":0.2137971970321517,"U":0,"V":0.0666,"W":0,"note":"Cal!R25 is typed 12130 (F25=0, G25 blank): entered as G"},{"cal_row":26,"D":0,"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":0,"M":0,"N":0,"Q":0,"R":0,"T":0,"U":0,"V":0,"W":0},{"cal_row":27,"D":473.24,"E":586.69,"F":30149.32033704564,"G":2506.1328900000026,"H":3249.8253119894607,"I":235.43898748585136,"J":2007.9447344472396,"K":146.24213903952574,"L":166.90845047400018,"M":97.49475935968383,"N":2056.6921141270814,"Q":0.2910755680002638,"R":3535.11993221999,"T":0.13386815980039862,"U":0.18052970349992237,"V":0.0666,"W":0.045000000000000005,"monthly_kwh":[257.08651426588517,257.08651426588517,257.08651426588517,257.08651426588517,257.08651426588517,24.373689839920957,24.373689839920957,24.373689839920957,24.373689839920957,257.08651426588517,257.08651426588517,257.08651426588517],"monthly_therms":[20.863556309250022,20.863556309250022,20.863556309250022,20.863556309250022,20.863556309250022,0,0,0,0,20.863556309250022,20.863556309250022,20.863556309250022],"p_kwh":2154.186873486765,"p_therms":166.90845047400015},{"cal_row":28,"D":0,"E":0,"F":6276.90903087018,"G":0,"H":9174.565583563153,"I":0,"J":418.042141455954,"K":0,"L":0,"M":0,"N":418.042141455954,"Q":1,"R":214.22897716280477,"T":0,"U":0,"V":0,"W":0}];
const TOTALS = {"kwh":[3622.1823368933456,3622.1823368933456,3622.1823368933456,3622.1823368933456,3622.1823368933456,1910.2882951133383,1910.2882951133383,1910.2882951133383,1910.2882951133383,3622.1823368933456,3622.1823368933456,3622.1823368933456],"kwhP":36618.61187560012,"th":[73.92517129004153,73.92517129004153,73.92517129004153,73.92517129004153,73.92517129004153,0,0,0,0,73.92517129004153,73.92517129004153,73.92517129004153],"thP":591.4013703203321};

function run(c, extra) {
  return sb.calculateEcm('weatherization', Object.assign({
    proposal_source: 'audit', audit_heat_therms: c.D, audit_cool_kwh: c.E,
    model_elec_heat_kwh: c.F, model_gas_heat_therms: c.G, model_cool_kwh: c.H,
    cool_cap_pct: 4.5, heat_cap_pct: 6.66, summer_first_month: 6, heat_fuel: 'gas',
  }, extra || {}));
}
const sumKwh = new Array(12).fill(0), sumTh = new Array(12).fill(0);
CASES.forEach((c, i) => {
  const tag = 'case ' + (i + 1) + ' (Calibration row ' + c.cal_row + ') ';
  const res = run(c);
  const w = res.workbook;
  checkNear(tag + 'R model heating therms', w.model_heat_therms, c.R);
  checkNear(tag + 'Q electric share', w.elec_share, c.Q);
  checkNear(tag + 'T', w.audit_heat_share, c.T);
  checkNear(tag + 'U', w.audit_cool_share, c.U);
  checkNear(tag + 'I', w.heat_therms_capped, c.I);
  checkNear(tag + 'J', w.elec_heat_kwh, c.J);
  checkNear(tag + 'K', w.cool_kwh, c.K);
  checkNear(tag + 'L', w.gas_heat_therms, c.L);
  checkNear(tag + 'V', w.adj_heat_share, c.V);
  checkNear(tag + 'W', w.adj_cool_share, c.W);
  if (c.cal_row === 10) {
    check(tag + 'workbook M10 = K10 (workbook problem)', c.M === c.K && c.N === c.J);
    checkNear(tag + 'M site rule K x 4/6', w.summer_kwh, c.K * 4 / 6);
    checkNear(tag + 'N site rule J + K x 2/6', w.winter_kwh, c.J + c.K * 2 / 6);
  } else {
    checkNear(tag + 'M', w.summer_kwh, c.M);
    checkNear(tag + 'N', w.winter_kwh, c.N);
  }
  // template result ids: whole numbers equal to the rounded cell
  check(tag + 'heat_qty (gas) = round L', res.heat_qty === Math.round(c.L), res.heat_qty);
  check(tag + 'heat_qty (electric) = round J', run(c, { heat_fuel: 'electric' }).heat_qty === Math.round(c.J));
  check(tag + 'cool_kwh_saved = round K', res.cool_kwh_saved === Math.round(c.K));
  check(tag + 'gas_heat_therms_saved = round L', res.gas_heat_therms_saved === Math.round(c.L));
  check(tag + 'elec_heat_kwh_saved = round J', res.elec_heat_kwh_saved === Math.round(c.J));
  if (c.monthly_kwh) {
    for (let m = 0; m < 12; m++) {
      checkNear(tag + 'Output kWh month ' + (m + 1), w.monthly_kwh[m], c.monthly_kwh[m]);
      checkNear(tag + 'Output therms month ' + (m + 1), w.monthly_therms[m], c.monthly_therms[m]);
      sumKwh[m] += w.monthly_kwh[m]; sumTh[m] += w.monthly_therms[m];
    }
    checkNear(tag + 'Output P kWh', w.monthly_kwh.reduce((a, b) => a + b, 0), c.p_kwh);
    checkNear(tag + 'Output P therms', w.monthly_therms.reduce((a, b) => a + b, 0), c.p_therms);
  }
});
for (let m = 0; m < 12; m++) {
  checkNear('Output row 61 kWh month ' + (m + 1), sumKwh[m], TOTALS.kwh[m]);
  checkNear('Output row 83 therms month ' + (m + 1), sumTh[m], TOTALS.th[m]);
}
checkNear('Output!P61 total kWh', sumKwh.reduce((a, b) => a + b, 0), TOTALS.kwhP);
checkNear('Output!P83 total therms', sumTh.reduce((a, b) => a + b, 0), TOTALS.thP);

// Envelope source with no modelled energy: no cap, so the proposed savings are the envelope physics (the template before the workbook cap).
const BTU_THERM = vm.runInContext('BTU_PER_THERM', sb), BTU_KWH = vm.runInContext('BTU_PER_KWH', sb);
const env = sb.calculateEcm('weatherization', { area: 5000, r_old: 11, r_new: 30, hdd: 5000, cdd: 1500, heat_eff: 82, heat_fuel: 'gas', cooling_cop: 3.5 });
const du = 1 / 11 - 1 / 30;
check('envelope heat_qty (gas, no model) = area x dU x HDD x 24 / (therm x 0.82)', env.heat_qty === Math.round(du * 5000 * 5000 * 24 / (BTU_THERM * 0.82)), env.heat_qty);
check('envelope cool_kwh_saved (no model)', env.cool_kwh_saved === Math.round(du * 5000 * 1500 * 24 / (3.5 * BTU_KWH)), env.cool_kwh_saved);
// Field map still reads the same ids
check('field map reads heat_qty and cool_kwh_saved', JSON.stringify(sb.ECM_MEASURE_FIELD_MAP.weatherization).includes('heat_qty') && JSON.stringify(sb.ECM_MEASURE_FIELD_MAP.weatherization).includes('cool_kwh_saved'));
// Every output id of the template is a result key
sb.ECM_TEMPLATES.weatherization.outputs.forEach((o) => check('output id ' + o.id + ' is returned', o.id in env));

console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
