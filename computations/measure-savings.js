// computations/measure-savings.js - the ONE owner of the engineering energy of each Service Proposal savings measure (Matt 2026-11-23, 8c5bfd4a).
//
// "You need to estimate the savings using real formulas." Each measure the proposal sells has ONE owner function here. It turns the stated
// facts of a building into yearly QUANTITIES (kWh, therms, kW) with a physics formula. It never prices (the proposal prices once, at the
// building level, with the bill rates) and it never uses a judged "share saved". A measure that has no defensible formula says so
// (reason) and claims nothing.
//
// Reused formulas (no second copy of any):
//   fanResetSavingsFraction, fanSavingsForUnits inputs (computations/fan-savings.js)  duct static pressure reset on the fan model of the building
//   fanPowerFraction (computations/physics.js)                                         affinity law
//   dcvHourlySavings (app/ecm-calculators.js)                                          demand controlled ventilation
//   pumpVfdEnergySaved, vavMinFlowFanSaved (app/ecm-calculators.js)                    pump and fan affinity law (the pump_vfd and vav_reheat templates call them too)
//   ECM_TEMPLATES.occupancy_sensors (app/ecm-calculators.js)                           lighting occupancy sensors
//   BAS_WEATHER_BINS (app/data/bas-weather-bins.js)                                    typical-year hours by outdoor temperature bin
// New formulas (bin method, no function of the site did them): supply air temperature reset, economizer free cooling, terminal minimum
// airflow reheat, exterior photocell. Each is written once here.
//
// DATA LEVELS (the scheme of fan-savings.js): every input carries a level: 'trend' (a measured BAS trend), 'matrix' (a value in the Equipment
// Matrix), 'bill' (a utility bill value), 'estimate' (the item quantity of the Cost Estimate row) or 'default' (a stated assumption, written below with its source). The estimate is a projection
// from the data on hand, not a measured and verified saving. There is ONE case, the Estimated one: the stated input defaults (hours, cut, pass,
// occupancy, minimum flow, voltage, space type ...) of each measure are the value of the Estimated case.
// SOURCES, checked against the published tables on 2026-12-25: the supply air reset (55 to 65 F between 70 and 60 F outdoor air: ASHRAE Guideline 36-2021, section 5.16.2.2), the economizer
// limit (ASHRAE 90.1-2019 Table 6.5.1.1.3), the outdoor air per person and per ft2 of libraries and offices (ASHRAE 62.1, ventilation rate table), the two reheat limits (PNNL-21569, Table 9 and
// Figure 9) and the demand cut (LBNL-3643E). Not checked, because no published table was found: the vacancy shares of the occupancy sensor template.
//
// The building B that every owner reads is made by the caller (app/pricing-estimator.js, _pricingMeasureBuilding):
//   { sqft, heatFuel:'gas'|'electric', heatFuelText (the rule with the real values, _pricingHeatFuel), reheatFuel:'gas'|'electric', reheatFuelSource:{ level, text }, afue, cop, heatBalanceF,
//     counts:{ ahu, box }, fanUnits:[fanUnitModel result, ok only], fanCapKwh:number|null,
//     base:{ cool:kWh, heatEl:kWh, heatGas:therms } (the HVAC Load Estimate figure of each end use, getEndUse; _pricingEndUseBase), window:{start,stop,level,source}, bins:[{t,hours}]|null (occupied window),
//     binsByMonth:[12 x [{t,hours}]]|null (the same hours by calendar month, msOccupiedBinsByMonth: the hours each measure splits its months by), heatTargetF, coolTargetF, weatherCity (city id of BAS_WEATHER_BINS),
//     endUse:{ cool, heatEl, heatGas, fan: { annual, label, unit, sourceLabel }|null }  the HVAC Load Estimate (getEndUse, computations/end-use.js) the saving is scaled to (C-2026-12-09-2),
//     reheatEquipment:{ terminals, withReheat }|null  the terminal unit rows of the Equipment Matrix and how many show a reheat coil or heating valve point (C-2026-12-09-3),
//     satNow:{ value (F), units, source }|null  the stored supply air setpoint of an enabled override (en_auditseq), fanSpeed:{ share (0-1), units, source }|null  the supply fan speed reading }
// DECISIONS OF 2026-12-09 (Matt): C-2026-12-09-3 keeps only the savings the data supports (a reheat term only where a terminal unit shows reheat equipment; the stored supply air setpoint
// and the fan speed reading replace their defaults); C-2026-12-09-2 then scales each saving to the HVAC Load Estimate of its end use: saving x (HVAC Load Estimate use / the use the model
// itself holds for the same inputs), both ways (_msScale, the ONE place of the factor; the RTU Calc form, app/ecm-calculators.js kwhFactor). A saving whose end use has no HVAC Load Estimate
// reading, or whose model holds no existing use, stays as modeled and its steps say why.
// Every owner returns null (no floor area or no weather: no estimate), { none:true, reason } (no formula: nothing claimed) or
// { likely } (the Estimated case) where the case = { kwh, therms, kw, byUse:{use:qty}, baseByUse:{use:qty}, inputs:[...], steps:[...] }.
// A use is an end use: fan, cool, heatEl (kWh), heatGas (therms), pumpHw, pumpChw, lightInt, lightExt (kWh). A measure never saves more
// than the base of its end use (byUse <= baseByUse).

var MS_CASES = ['likely']; // ONE case, the Estimated one (the key keeps its old internal name 'likely'; Matt 2026-12-08: no Low and High anywhere)
var MS_WEATHER_CITY = 4; // THE ONE owner of the default city id of app/data/bas-weather-bins.js: the typical year of every estimate (measure savings, proposal estimates) and the default city of the BAS Savings Calc (app/calculators.js)
var MS_CFM_PER_TON = 400; // supply cfm per ton of cooling: the standard design rule of thumb (ASHRAE / ACCA)
var MS_SQFT_PER_TON = 300; // the BAS Savings Calc rule (app/calculators.js, max cooling tons = sqft / 300)
var MS_OA_CFM_PER_SQFT = 0.1; // the BAS Savings Calc rule (outside air cfm = sqft x 0.1)
var MS_HEAT_BTUH_PER_SQFT = 30; // the BAS Savings Calc rule (max heating = sqft x 30 Btu/h): hot water flow. Chilled water flow follows the cooling rule above (300 ft2 per ton)
var MS_WATER_BTUH_PER_GPM_F = 500; // Btu/h per gpm per F of water
var MS_DEFAULT_WINDOW = { start: 8, stop: 18 }; // occupied hours of a building with no BAS schedule: 70 hours a week (fanDefaultRunHours 3,640 h a year) = 10 hours a day, every day
// Reheat a measure can save, as a share of the building heating base of the reheat fuel (2026-12-04). The bin model of reheat can exceed the
// whole Rules-of-Thumb heating base of a building (a saving of all its heat). PNNL-21569 (Fernandez et al. 2012, Energy Savings Modeling of Standard
// Commercial Building Re-tuning Measures: Large Office Buildings), Baltimore post-1980 office, Table 9 and Figure 9: SAT reset on outdoor air (A03a)
// saves 6.90 of 24.6 kBtu/ft2 of heating = 28%; VAV minimum airflow 40% -> 30% (A05) saves 8.36 = 34%. Cap only; the base itself does not change.
var MS_SAT_RESET_MAX_HEAT_SHARE = 0.28;
var MS_MIN_FLOW_MAX_HEAT_SHARE = 0.34;
var MS_DAYLIGHT_HOURS = 4380; // hours of daylight in a year (12 h a day average at mid latitudes)

// The input defaults of the Estimated case (2026-12-08: the low and high cases are removed). v = [the Estimated value]. Every entry has a unit and a source. Built per call so
// the values that belong to another file (fan-savings.js, the ECM templates) are read from it, never typed again.
function _msTemplateDefault(templateId, inputId) {
  var t = typeof ECM_TEMPLATES !== 'undefined' ? ECM_TEMPLATES[templateId] : null;
  var inp = t && t.inputs ? t.inputs.find(function (i) { return i.id === inputId; }) : null;
  return inp ? inp.default : null;
}
function _msDefaults() {
  var cut = FAN_RESET_DEFAULT_PRESSURE_CUT;
  var pct = _msTemplateDefault('vav_reheat', 'pct_zones_heat') / 100;
  var mfOld = _msTemplateDefault('vav_reheat', 'min_flow_old') / 100;
  var mfNew = _msTemplateDefault('vav_reheat', 'min_flow_new') / 100;
  var tmplSrc = 'default: the value of the ECM Calculator template';
  return {
    dspCut: { v: [cut], unit: 'share of static pressure', src: 'default: the static pressure reset cut of the fan model (20 percent)' },
    dspPass: { v: [FAN_RESET_DEFAULT_PASS], unit: 'share of fans', src: 'default: the share of fans where the static pressure reset works (70 percent; no setpoint trend)' },
    fanHours: { v: [fanDefaultRunHours()], unit: 'h per year', src: 'default: 70 hours a week, the default fan run hours (no run-hours trend)' },
    avgFlow: { v: [0.6], unit: 'share of design airflow', src: 'default: average supply airflow of a variable-volume unit in its occupied hours (no airflow trend)' },
    reheatShare: { v: [pct], unit: 'share of airflow', src: tmplSrc + ' for VAV reheat: share of zones in reheat (40 percent)' },
    satOld: { v: [55], unit: 'F', src: 'default: supply air temperature held at 55 F (ASHRAE Guideline 36 minimum supply air temperature)' },
    satMax: { v: [65], unit: 'F', src: 'default: ASHRAE Guideline 36 supply air temperature reset, maximum 65 F' },
    satOatLo: { v: [60], unit: 'F', src: 'default: ASHRAE Guideline 36 reset: maximum supply air temperature at outdoor air of 60 F or colder' },
    satOatHi: { v: [70], unit: 'F', src: 'default: ASHRAE Guideline 36 reset: minimum supply air temperature at outdoor air of 70 F or warmer' },
    returnTemp: { v: [75], unit: 'F', src: 'default: return air temperature in the cooling season (cooling setpoint 72 to 76 F)' },
    ecoLimit: { v: [ECONOMIZER_HIGH_LIMIT_F], unit: 'F', src: 'default: ASHRAE 90.1-2019 Table 6.5.1.1.3, fixed dry bulb limit of climate zone 4A (Kansas City): ' + ECONOMIZER_HIGH_LIMIT_F + ' F' },
    balanceDelta: { v: [0], unit: 'F', src: 'default: the building balance point (the proposal heat balance temperature)' },
    dcvOcc: { v: [0.5], unit: 'share of design occupancy', src: 'default: average occupancy of an occupied hour as a share of the design occupancy (no people counts)' },
    dcvPerPerson: { v: [(5 * 10) / 1000 / (0.12 + (5 * 10) / 1000)], unit: 'share of outdoor air', src: 'default: ASHRAE 62.1 libraries, 5 cfm per person x 10 people per 1,000 ft2 against 0.12 cfm per ft2: the per-person share of the outdoor air (office space gives the same share; a classroom gives a higher one)' },
    mfOld: { v: [mfOld], unit: 'share of design airflow', src: tmplSrc + ' for VAV reheat: minimum airflow now (35 percent)' },
    mfNew: { v: [mfNew], unit: 'share of design airflow', src: tmplSrc + ' for VAV reheat: new minimum airflow (15 percent)' },
    reheatRise: { v: [20], unit: 'F', src: 'default: temperature rise of the reheat coil of a terminal unit at its minimum airflow (supply air 55 F to discharge 70 to 80 F)' },
    pumpCut: { v: [cut], unit: 'share of differential pressure', src: 'default: the duct static reset default (20 percent)' },
    pumpHead: { v: [60], unit: 'ft', src: tmplSrc + ' for a pump drive: system head' },
    pumpEff: { v: [0.72], unit: 'share', src: tmplSrc + ' for a pump drive: pump efficiency' },
    motorEff: { v: [0.91], unit: 'share', src: tmplSrc + ' for a pump drive: motor efficiency' },
    waterDt: { v: [20], unit: 'F', src: 'default: design water temperature difference (the heating hot water standard)' },
    waterDtChw: { v: [12], unit: 'F', src: 'default: chilled water design delta T, typical 10 to 14 F; 12 F used' },
    occSpace: { v: ['classroom'], unit: 'space type', src: 'default: the classroom space type of the ECM Calculator template for occupancy sensors (vacancy midpoint of the utility technical reference manual, 30 percent)' },
    occHours: { v: [_msTemplateDefault('occupancy_sensors', 'scheduled_hours')], unit: 'h per year', src: tmplSrc + ' for occupancy sensors: scheduled hours' },
    occWatts: { v: [_msTemplateDefault('occupancy_sensors', 'fixture_watts')], unit: 'W', src: tmplSrc + ' for occupancy sensors: watts per fixture' },
    occFixtures: { v: [_msTemplateDefault('occupancy_sensors', 'fixtures_per_space')], unit: 'fixtures per space', src: tmplSrc + ' for occupancy sensors: fixtures per space' },
    occFactor: { v: [_msTemplateDefault('occupancy_sensors', 'control_factor')], unit: 'percent', src: tmplSrc + ' for occupancy sensors: control effectiveness' },
    photoWatts: { v: [300], unit: 'W per photocell circuit', src: 'default: 4 exterior fixtures of 75 W on one photocell circuit (the Equipment Matrix holds no exterior fixture count or watts)' },
    photoHours: { v: [2000], unit: 'h per year', src: 'default: daylight hours the exterior lights stay on without a photocell (2,000 h; 4,380 h would be every daylight hour of the year)' },
  };
}
function _msPick(def) {
  return def.v[0];
}
// An input record: { name, value, unit, level, source }.
function _msIn(name, value, unit, level, source) {
  return { name: name, value: value, unit: unit, level: level, source: source };
}
function _msInDef(name, def, i) {
  return _msIn(name, _msPick(def, i), def.unit, 'default', def.src);
}
// An occupied window as clock times: "5:00 to 21:00".
function _msHourRangeText(start, stop) {
  return start + ':00 to ' + stop + ':00';
}
// Hours and number of the bins of a list of bins, as text: "3 temperature bins, 3,000 h".
function _msBinsText(bins) {
  var h = 0;
  (bins || []).forEach(function (b) { h += b.hours; });
  return (bins || []).length + ' temperature bins, ' + calcNum(h) + ' h';
}
// "<btu> Btu / (<Btu per therm> Btu per therm x AFUE <afue>) = <qty> therms per year" (gas) or "<btu> Btu / <Btu per kWh> Btu per kWh = <qty> kWh per year" (electric).
function _msBtuToQtyText(btu, qty, gas, afue) {
  return gas
    ? calcNum(btu) + ' Btu / (' + calcNum(BTU_PER_THERM) + ' Btu per therm x AFUE ' + afue + ') = ' + calcNum(qty) + ' therms per year'
    : calcNum(btu) + ' Btu / ' + calcNum(BTU_PER_KWH) + ' Btu per kWh = ' + calcNum(qty) + ' kWh per year';
}
// study = the words of the published case the limit comes from ("minimum airflow 40% to 30%"). The plain sentence says what the limit is and, when
// it binds (the capped value is below the modeled value), that the limit sets the result.
// _msCapText = the numeric line (the formula with the real values, ending in its result); _msCapNote = the plain sentence beside it (the step note, never part of the numeric line).
function _msCapText(heat, base, share, capped, unit) {
  return 'min(' + calcNum(heat) + ' ' + unit + ', ' + share + ' x heating base ' + calcNum(base || 0) + ' ' + unit + ') = ' + calcNum(capped) + ' ' + unit + ' per year';
}
function _msCapNote(heat, share, capped, study) {
  var binds = capped < heat - 1e-9;
  return (
    'The reheat saving is limited to ' + Math.round(share * 100) + '% of the building heating base, from a published study of large offices (PNNL-21569, ' + study + ').' +
    (binds ? ' The limit sets this result.' : ' The limit does not bind here.')
  );
}

// Typical-year hours by outdoor temperature bin inside the occupied window [startHour, stopHour): [{ t (bin midpoint, F), hours }].
// weather = BAS_WEATHER_BINS (app/data/bas-weather-bins.js). The ONE reader of those hours for the proposal estimates.
function msOccupiedBins(weather, cityId, startHour, stopHour) {
  var byMonth = msOccupiedBinsByMonth(weather, cityId, startHour, stopHour);
  if (!byMonth) return null;
  var out = [];
  for (var b = 0; b < weather.bins.length; b++) {
    var hours = 0;
    for (var m = 0; m < byMonth.length; m++) {
      byMonth[m].forEach(function (x) {
        if (x.t === weather.bins[b]) hours += x.hours;
      });
    }
    if (hours) out.push({ t: weather.bins[b], hours: hours });
  }
  return out;
}
// The same hours by calendar month (2026-12-14, the monthly split of each measure by its own hours): 12 lists, January to December, each [{ t (bin midpoint, F), hours }].
// msOccupiedBins is the sum of these 12 lists; there is no second reader of the weather hours.
function msOccupiedBinsByMonth(weather, cityId, startHour, stopHour) {
  var c = weather && weather.cities ? weather.cities[cityId] : null;
  if (!c) return null;
  var out = [];
  for (var m = 0; m < c.temp.length; m++) {
    var list = [];
    for (var b = 0; b < weather.bins.length; b++) {
      var hours = 0;
      for (var h = startHour; h < stopHour; h++) hours += c.temp[m][b][h] || 0;
      if (hours) list.push({ t: weather.bins[b], hours: hours });
    }
    out.push(list);
  }
  return out;
}
// The hours of each calendar month at which a part of a measure works: { hours: [12], what } (what = the words of the rule, for the page), or null when the
// building has no monthly weather hours or no hour at all (the part then splits by the building use of the month, msMonthlyQty). inBin(t) = true for a bin
// the part works in.
function _msMonthHours(B, inBin, what) {
  if (!B.binsByMonth || B.binsByMonth.length !== 12) return null;
  var hours = B.binsByMonth.map(function (list) {
    var s = 0;
    list.forEach(function (x) {
      if (inBin(x.t)) s += x.hours;
    });
    return s;
  });
  var total = hours.reduce(function (a, v) { return a + v; }, 0);
  return total > 0 ? { hours: hours, what: what } : null;
}
function _msSumBins(bins, f) {
  var s = 0;
  bins.forEach(function (x) {
    s += f(x.t, x.hours);
  });
  return s;
}
function _msClamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
// Heat energy of Btu: therms (gas, through the boiler AFUE) or kWh (electric resistance, COP 1).
function _msHeatUse(B) {
  return B.heatFuel === 'gas' ? 'heatGas' : 'heatEl';
}
function _msHeatQty(B, btu) {
  return B.heatFuel === 'gas' ? btu / (BTU_PER_THERM * B.afue) : btu / BTU_PER_KWH;
}
function _msHeatUnit(B) {
  return B.heatFuel === 'gas' ? 'therms' : 'kWh';
}
// The fuel of the ZONE REHEAT (B.reheatFuel: the reheat points of the terminal units; the bill rule only when no terminal shows one). B.heatFuel
// is the main heat of the building; a gas-heated building can have electric reheat (gas RTUs, electric SCR boxes).
function _msReheatUse(B) {
  return B.reheatFuel === 'gas' ? 'heatGas' : 'heatEl';
}
// The reheat energy saved, held at most at `maxShare` of the building heating base of that fuel (MS_SAT_RESET_MAX_HEAT_SHARE,
// MS_MIN_FLOW_MAX_HEAT_SHARE). A building with no base of that fuel keeps the modeled value (_msCase still caps it at the base).
function _msReheatCapped(heat, B, heatUse, maxShare) {
  var base = B.base[heatUse];
  return base > 0 ? Math.min(heat, maxShare * base) : heat;
}
function _msReheatFuelInput(B) {
  return _msIn('Reheat fuel', B.reheatFuel === 'gas' ? 'gas boiler, AFUE ' + B.afue : 'electric resistance, COP 1', '', B.reheatFuelSource.level, B.reheatFuelSource.text);
}
function _msHeatFuelInput(B) {
  // The fuel is read from the bills; the threshold of the rule and the boiler efficiency are stated assumptions, not bill values (review round 2, fix 15).
  return _msIn('Heating fuel', B.heatFuel === 'gas' ? 'gas boiler, AFUE ' + B.afue : 'electric resistance, COP 1', '', 'bill', B.heatFuelText + '. ' + (B.heatFuel === 'gas' ? 'The threshold of this rule and the AFUE of ' + B.afue + ' are stated assumptions' : 'The threshold of this rule is a stated assumption'));
}
// Supply airflow of the building at design: cooling tons (sqft / 300, the BAS Savings Calc rule) x 400 cfm per ton.
var MS_DEFAULT_BOX_CFM = 1000; // default design airflow of one terminal unit when the Equipment Matrix lists none (cfm)
function _msDesignCfm(B) {
  return (B.sqft / MS_SQFT_PER_TON) * MS_CFM_PER_TON;
}

// One fan unit of the fan model at the hours of a case: a unit with default hours takes the case hours, a unit with trend or matrix hours
// or sized by the national average keeps its own kWh (fan-savings.js).
function _msFanUnitKwh(u, hours) {
  if (u.sizeBasis === 'national' || u.hoursLevel !== 'default') return u.kwh;
  return u.kw * hours * u.baselineFraction;
}
// The fan base of a case: sum of the units, capped by the building total less cooling and electric heating (the rule of _fanEndUse).
function _msFanBase(B, hours) {
  var raw = 0;
  B.fanUnits.forEach(function (u) {
    raw += _msFanUnitKwh(u, hours);
  });
  var factor = B.fanCapKwh && raw > B.fanCapKwh ? B.fanCapKwh / raw : 1;
  return { raw: raw, factor: factor, kwh: raw * factor };
}
// A measure that does not apply, or has nothing to save: saving 0 with a stated reason (the 10-year rule then treats the item as over).
function _msZero(reason) {
  var o = { reason: reason };
  MS_CASES.forEach(function (k) {
    o[k] = { kwh: 0, therms: 0, kw: 0, byUse: {}, baseByUse: {}, inputs: [], steps: [calcStep('No saving', reason, 0)] };
  });
  return o;
}
// ---- C-2026-12-09-3 and C-2026-12-09-2 (Matt 2026-12-09) ----
// The reheat term of a measure counts only when the Equipment Matrix shows reheat equipment on the terminal units (a reheat coil or heating valve point). A building whose
// Matrix lists no terminal unit is treated as no reheat: the term is left out (2026-12-14, C-2026-12-14-2 decision 1; before, "unknown" kept the term).
function _msReheatGate(B) {
  var z = B.reheatEquipment;
  if (!z || !(z.terminals > 0)) return { gated: true, text: 'the Equipment Matrix lists no terminal unit, so no reheat coil or heating valve point is shown' };
  // source = the words after the level word of the input ("Equipment Matrix: ..."): the owner of the level is not named twice.
  if (z.withReheat > 0) { var shown = z.withReheat + ' of ' + z.terminals + ' terminal units show a reheat coil or heating valve point'; return { gated: false, source: shown, text: shown + ' (Equipment Matrix)' }; }
  return { gated: true, text: 'none of the ' + z.terminals + ' terminal units shows a reheat coil or heating valve point (Equipment Matrix; a dual-duct unit heats from the hot deck, not from a terminal coil)' };
}
function _msReheatEquipmentInput(B, gate) {
  var z = B.reheatEquipment;
  var listed = z && z.terminals > 0;
  return _msIn('Terminal units with a reheat coil or heating valve point', listed ? z.withReheat : 'not listed', listed ? 'of ' + z.terminals + ' units' : '', listed ? 'matrix' : 'default', gate.source || gate.text);
}
// The supply air temperature held now: the stored override setpoint of the unit data, else the default.
function _msSatNow(B, D, i) {
  var s = B.satNow;
  if (s && s.value > 0) return { v: s.value, level: 'matrix', src: s.source };
  return { v: _msPick(D.satOld, i), level: 'default', src: D.satOld.src };
}
// The average airflow share of the design airflow: the supply fan speed reading of the unit data, else the default.
function _msAvgFlow(B, D, i) {
  var f = B.fanSpeed;
  if (f && f.share > 0 && f.share <= 1) return { v: f.share, level: 'matrix', src: f.source };
  return { v: _msPick(D.avgFlow, i), level: 'default', src: D.avgFlow.src };
}
function _msAvgFlowInput(flow, D) {
  return _msIn('Average airflow', flow.v, D.avgFlow.unit, flow.level, flow.src);
}
/* _msScale(B, use, modelExisting, saving, unit, name): the ONE scale of a saving to the HVAC Load Estimate (Matt 2026-12-09, C-2026-12-09-2: "scale it based on the baseline data";
   "have it go both ways"; "the HVAC estimated load % of the baseline"). The RTU Calc form (app/ecm-calculators.js kwhFactor = existing use / model use):
     factor = HVAC Load Estimate annual use of the end use (B.endUse[use], getEndUse) / the existing use of the model for the SAME inputs (modelExisting, of the whole building)
     scaled saving = saving x factor          (no clamp: the factor lowers or raises the saving)
   partScope (optional) = the words that name the part of the end use the model covers; given = not applied (scope mismatch).
   use = 'cool', 'heatEl', 'heatGas' or 'fan'; unit = 'kWh' or 'therms'; name = the saving as the step names it.
   Not applied (the saving stays as modeled, and the step says why) when the end use has no HVAC Load Estimate reading or the model holds no existing use.
   Returns { value, factor, applied, steps }. */
function _msScale(B, use, modelExisting, saving, unit, name, partScope) {
  var e = B.endUse ? B.endUse[use] : null;
  // Scope match (Manager 2026-12-09, under C-2026-12-09-3): getEndUse is the whole building's use of the end use. A model existing use that covers only a part of it
  // (partScope = the words that name the part: the outdoor air load, the drive units, the terminal reheat) is a different scope: the saving stays as modeled.
  if (partScope) return { value: saving, factor: 1, applied: false, steps: [_msNoScaleStep(saving, unit, name, 'the model covers only ' + partScope + ', not the whole use of the building')] };
  // C-2026-12-09-5 (Matt 2026-12-09: "Measured only"): a measure is scaled only where getEndUse reports the basis 'measured' (from bills).
  // A rule of thumb or method basis (for example fans) keeps the model value, factor 1.
  var usable = !!e && e.annual > 0 && modelExisting > 0 && e.basis === 'measured';
  if (!usable) {
    var why = e && e.annual > 0 && e.basis !== 'measured' ? _msNotMeasuredWhy(e) : !e ? 'the building has no HVAC Load Estimate reading' : !(e.annual > 0) ? 'the HVAC Load Estimate has no ' + String(e.label).toLowerCase() + ' for this building. Its source reads: ' + e.sourceLabel : 'the model holds no existing use of this end use';
    return { value: saving, factor: 1, applied: false, steps: [_msNoScaleStep(saving, unit, name, why)] };
  }
  var factor = e.annual / modelExisting;
  var value = saving * factor;
  var factorText = _msFactorText(saving, factor, value);
  return {
    value: value,
    factor: factor,
    applied: true,
    steps: [
      calcStep('Baseline: ' + String(e.label).toLowerCase() + ' of the HVAC Load Estimate', 'the end use of the HVAC Load Estimate', e.annual, unit + ' per year', calcNum(e.annual) + ' ' + unit + ' per year (' + e.sourceLabel + ')'),
      calcStep('Existing use of the model, same inputs', 'the model of this measure with no change made', modelExisting, unit + ' per year', calcNum(modelExisting) + ' ' + unit + ' per year'),
      calcStep('Scale factor', 'baseline / existing use of the model', factor, '', calcNum(e.annual) + ' / ' + calcNum(modelExisting) + ' = ' + factorText),
      calcStep(name.charAt(0).toUpperCase() + name.slice(1) + ', scaled to the baseline', 'saving x scale factor', value, unit + ' per year', calcNum(saving) + ' ' + unit + ' x ' + factorText + ' = ' + calcNum(value) + ' ' + unit + ' per year'),
    ],
  };
}
// The scale factor as text for the step lines: the fewest decimals (2 to 8) at which the printed saving x the printed factor rounds to the printed
// scaled saving (the same display rounding as calcNum). Display only: the stored factor and value are not rounded.
function _msFactorText(saving, factor, value) {
  var printedSaving = Number(calcNum(saving).replace(/,/g, ''));
  var printedValue = Number(calcNum(value).replace(/,/g, ''));
  for (var digits = 2; digits <= 8; digits++) {
    var rounded = Number(factor.toFixed(digits));
    if (Number(calcNum(printedSaving * rounded).replace(/,/g, '')) === printedValue) return rounded.toLocaleString('en-US', { maximumFractionDigits: digits });
  }
  return factor.toLocaleString('en-US', { maximumFractionDigits: 8 });
}
// A kW value as text for a step line, with the fewest decimals at which the printed arithmetic is true (review round 2, fix 8): evaluate(kwText as a number) gives, after the display rounding
// of calcNum, the printed result. calcNum prints 1.2958 kW as "1.3", and 1.3 x (1 - 0.8944^3) x 2,624 is not the 969 of the line. Display only: no stored value is rounded.
function _msKwText(kw, evaluate, result) {
  var target = calcNum(result);
  var text = calcNum(kw);
  var digits = 2;
  while (calcNum(evaluate(Number(text.replace(/,/g, '')))) !== target && digits < 6) {
    digits++;
    text = kw.toLocaleString('en-US', { maximumFractionDigits: digits });
  }
  return text;
}
// The plain reason an end use of the HVAC Load Estimate is not a measured value (e.basis 'rule', 'method', 'override'): short, no nested parentheses.
function _msNotMeasuredWhy(e) {
  var use = String(e.label).toLowerCase() + ' use of the building';
  if (e.basis === 'rule') return 'the ' + use + ' is a rule-of-thumb share of the bills, not a measured value';
  if (e.basis === 'method') return 'the ' + use + ' comes from equipment size and run hours, which are estimates, not meter values';
  if (e.basis === 'override') return 'the ' + use + ' is a value set by hand, not a measured value';
  return 'the ' + use + ' is not measured from the bills';
}
// The step of a saving that has no HVAC Load Estimate end use to scale to (factor 1: the saving stays as modeled).
function _msNoScaleStep(saving, unit, name, why) {
  return calcStep('Scale of the ' + name + ' to the HVAC Load Estimate', 'not scaled: the saving stays as modeled', saving, unit + ' per year', calcNum(saving) + ' ' + unit + ' x 1 (not scaled: ' + why + ') = ' + calcNum(saving) + ' ' + unit + ' per year');
}
// Closes one case: caps each use at its base, adds the totals.
// monthly = { use: { hours: [12], what } } for the uses that follow the weather (2026-12-14: the monthly split of each measure by its own hours; _msMonthHours); a use with none
// splits by the building use of the month (msMonthlyQty).
function _msCase(byUse, baseByUse, kw, inputs, steps, monthly, signed) {
  var out = { kwh: 0, therms: 0, kw: kw || 0, byUse: {}, baseByUse: baseByUse, inputs: inputs, steps: steps, monthly: monthly || {} };
  Object.keys(byUse).forEach(function (u) {
    // signed (the setpoint and schedule measure only): a change that raises the use of an end use keeps its negative value, held at minus the base of that end use
    var cap = baseByUse[u] === undefined ? byUse[u] : baseByUse[u];
    var v = signed ? Math.max(-cap, Math.min(byUse[u], cap)) : Math.max(0, Math.min(byUse[u], cap));
    out.byUse[u] = v;
    if (u === 'heatGas') out.therms += v;
    else out.kwh += v;
  });
  return out;
}
function _msEach(f) {
  var out = {};
  MS_CASES.forEach(function (k, i) {
    out[k] = f(i, k);
  });
  return out;
}
function _msLevelCounts(list, field) {
  var n = {};
  list.forEach(function (u) {
    n[u[field]] = (n[u[field]] || 0) + 1;
  });
  return Object.keys(n)
    .sort()
    .map(function (l) {
      return n[l] + ' ' + l;
    })
    .join(', ');
}
function _msWorstLevel(list, field) {
  var order = ['default', 'matrix', 'trend'];
  var worst = 2;
  list.forEach(function (u) {
    worst = Math.min(worst, Math.max(0, order.indexOf(u[field])));
  });
  return order[worst];
}

// The fan run hours of the duct static pressure reset (Matt 2026-12-09, decision C-2026-12-09-1): the BAS occupied window of the building, every day,
// = (stop - start) x the days of the default (fanDefaultRunHours / the MS_DEFAULT_WINDOW span = 364). A building with no BAS schedule has the default
// window, so it gets the 3,640 h default. A unit with trend run hours keeps its own (_msFanUnitKwh). Returns { v, level, src }.
function _msWindowFanHours(B, D, i) {
  var w = B.window;
  var span = w ? w.stop - w.start : 0;
  if (!w || w.level === 'default' || !(span > 0)) return { v: _msPick(D.fanHours, i), level: 'default', src: D.fanHours.src };
  var days = fanDefaultRunHours() / (MS_DEFAULT_WINDOW.stop - MS_DEFAULT_WINDOW.start);
  return { v: span * days, level: w.level, src: 'the BAS occupied window ' + w.start + ' to ' + w.stop + ' h (' + w.source + ') x ' + days + ' days' };
}
/* msDspReset(B, qty): duct static pressure reset (ahu_dsp_reset; spOverride is the same saving, qty null = every unit).
   Per unit of the fan model that has a variable-speed drive (driveStatus 'has': the rule of fanSavingsForUnits):
     saving = unit fan kWh x fanResetSavingsFraction(cut) x pass,    fanResetSavingsFraction = 1 - (fixed + (1 - fixed) x sqrt(1 - cut)^3)
   (affinity law, fixed = 10 percent: physics.js FAN_FIXED_POWER_SHARE). Unit fan kWh = kW x hours x part-load fraction (fanUnitModel).
   The item covers `qty` units: the mean saving of the counted units x min(qty, counted units). The item itself shows the unit controls duct static
   pressure: the Equipment Matrix terminal unit count is NOT a gate (missing input is unknown, never a gap). A building with no sized fan unit takes
   the fan model's default unit (fanBuildingUnitModels, national ventilation share). */
function msDspReset(B, qty) {
  // A unit with a drive counts; a unit whose drive is not in the data counts too (the reset needs a drive, unknown is not "none"); a unit known
  // to have no drive does not count.
  var anyDrive = B.fanUnits.filter(function (u) {
    return u.driveStatus === 'has' || u.driveStatus === 'unknown';
  });
  if (!B.fanUnits.length) return null; // no utility electricity use: the fan model has no default either (unknown, kept)
  if (!anyDrive.length) return _msZero('every fan of the building is known to have no variable-speed drive');
  var D = _msDefaults();
  return _msEach(function (i) {
    var units = anyDrive;
    var cut = _msPick(D.dspCut, i);
    var fanHours = _msWindowFanHours(B, D, i);
    var hours = fanHours.v;
    var fb = _msFanBase(B, hours);
    var covered = qty > 0 ? Math.min(qty, units.length) : units.length;
    var frac = fanResetSavingsFraction(cut);
    var sum = 0;
    var kwSum = 0;
    var baseSum = 0;
    units.forEach(function (u) {
      var pass = u.reset && u.reset.level === 'trend' ? u.reset.pass : _msPick(D.dspPass, i);
      var base = _msFanUnitKwh(u, hours) * fb.factor;
      baseSum += base;
      sum += base * frac * pass;
      kwSum += u.kw * u.baselineFraction * fb.factor * frac * pass;
    });
    // the one default unit stands for every fan of the building: the item covers qty of the building's air handlers
    var whole = units.length === 1 && units[0].id === FAN_BUILDING_DEFAULT_ID;
    var scale = whole ? (qty > 0 ? Math.min(1, qty / Math.max(1, B.counts.ahu)) : 1) : covered / units.length;
    var scaledFan = _msScale(B, 'fan', baseSum, sum, 'kWh', 'fan energy saved of the counted units', 'the fan units with a drive'); // the model existing use of the fan = the baseline fan energy of the counted units above
    var kwhSaved = scaledFan.value * scale;
    var unknown = units.filter(function (u) {
      return u.driveStatus !== 'has';
    }).length;
    var inputs = [
      _msInDef('Static pressure cut', D.dspCut, i),
      _msInDef('Share of fans the reset works on', D.dspPass, i),
      _msIn('Fan run hours (units with no run-hours trend)', hours, 'h per year', fanHours.level, fanHours.src),
      _msIn('Fan kW of the ' + units.length + (units.length === 1 ? ' unit counted' : ' units counted'), units.reduce(function (s, u) { return s + u.kw; }, 0), 'kW', _msWorstLevel(units, 'kwLevel'), 'fan model: ' + _msLevelCounts(units, 'kwLevel')),
      _msIn('Units with a drive not in the data', unknown, 'units', 'default', 'counted: the drive status of the Equipment Matrix is unknown, and unknown is not none'),
      _msIn('Units covered by the item', covered, 'units', 'estimate', 'at most the units counted'),
    ];
    var steps = [
      calcStep('Fan power saved by the cut', '1 - (0.10 + 0.90 x sqrt(1 - cut)^3)', frac, 'share of fan power', '1 - (0.10 + 0.90 x sqrt(1 - ' + calcNum(cut) + ')^3) = ' + calcNum(frac)),
      calcStep('Baseline fan energy of the counted units', 'sum of kW x hours x part-load fraction', baseSum, 'kWh per year', 'sum over the ' + units.length + ' counted units of kW x hours x part-load fraction = ' + calcNum(baseSum) + ' kWh per year'),
      calcStep('Fan energy saved of the counted units', 'baseline x fraction saved x share of fans', sum, 'kWh per year', calcNum(baseSum) + ' kWh x ' + calcNum(frac) + ' x share of fans ' + calcNum(_msPick(D.dspPass, i)) + ' = ' + calcNum(sum) + ' kWh per year'),
    ].concat(scaledFan.steps, [
      calcStep('Energy saved', 'fan energy saved (scaled) x covered / counted', kwhSaved, 'kWh per year', calcNum(scaledFan.value) + ' kWh x ' + calcNum(scale) + ' (covered ' + calcNum(covered) + ' / counted ' + units.length + ') = ' + calcNum(kwhSaved) + ' kWh per year'),
    ]);
    return _msCase({ fan: kwhSaved }, { fan: fb.kwh }, kwSum * scale, inputs, steps);
  });
}

/* msSatResetCooling(bins, cfmAvg, cop, d): the cooling part of the supply air temperature reset, the ONE formula (2026-11-27). msSatReset and the
   vav_reheat template of the ECM Calculator both call it. d = { satOld, satMax, lo, hi } (F): supply air now, supply air at the top of the reset,
   and the outdoor temperatures where the reset is at its maximum (lo or colder) and at its minimum (hi or warmer). In each bin (outdoor t, hours h):
     coil load saved = SENSIBLE_HEAT_FACTOR x cfmAvg x ( max(0, t - satOld) - max(0, t - satNew) ) x h     (mixed air = outdoor air: an economizer holds the supply air)
   Returns { coilBtu, kwh, existingBtu, existingKwh } with kwh = coilBtu / (cop x Btu per kWh); existing = the coil load of the same model at the supply air now (no reset), the
   base the Service Proposal scales its saving to (_msScale). Un-rounded. */
function msSatResetCooling(bins, cfmAvg, cop, d) {
  var coilBtu = _msSumBins(bins, function (t, h) {
    var satNew = d.satOld + (d.satMax - d.satOld) * _msClamp((d.hi - t) / (d.hi - d.lo), 0, 1);
    return SENSIBLE_HEAT_FACTOR * cfmAvg * (Math.max(0, t - d.satOld) - Math.max(0, t - satNew)) * h;
  });
  var existingBtu = _msSumBins(bins, function (t, h) {
    return SENSIBLE_HEAT_FACTOR * cfmAvg * Math.max(0, t - d.satOld) * h;
  });
  return { coilBtu: coilBtu, kwh: coilBtu / (cop * BTU_PER_KWH), existingBtu: existingBtu, existingKwh: existingBtu / (cop * BTU_PER_KWH) };
}
// The same with the stated defaults (likely case), the typical year of the default city in the default occupied window, and the average airflow
// share of the design airflow: for the ECM Calculator template, which has no weather of its own. systemCfm = the design supply airflow.
function msSatResetCoolingDefault(systemCfm, cop) {
  var D = _msDefaults();
  var bins = msOccupiedBins(BAS_WEATHER_BINS, MS_WEATHER_CITY, MS_DEFAULT_WINDOW.start, MS_DEFAULT_WINDOW.stop);
  var d = { satOld: _msPick(D.satOld, 1), satMax: _msPick(D.satMax, 1), lo: _msPick(D.satOatLo, 1), hi: _msPick(D.satOatHi, 1) };
  return msSatResetCooling(bins || [], systemCfm * _msPick(D.avgFlow, 1), cop, d);
}

/* msSatReset(B, qty): supply air temperature reset (ahu_sat_reset; satOverride = same saving, qty null = every unit). Bin method on the
   typical year of the occupied window. Now: supply air held at satOld (55 F). Reset (ASHRAE Guideline 36): the supply air is satMax (65 F) at
   outdoor air of 60 F or colder, falls linearly to satOld at 70 F. In each bin (outdoor temperature t, hours h):
     dSAT      = satNew(t) - satOld
     reheat    = 1.08 x reheat cfm x dSAT x h,   reheat cfm = design airflow x share of zones in reheat x their minimum airflow   (heat: gas / AFUE or electric)
     cooling   = 1.08 x average cfm x ( max(0, t - satOld) - max(0, t - satNew) ) x h / (COP x Btu per kWh)   (coil load, mixed air = outdoor air:
                 an economizer holds the supply air)
   Fan: 0. Raising the supply air temperature raises airflow only in zones at their maximum airflow; at outdoor temperatures below 70 F in
   the occupied hours the zones sit at their minimum airflow (Guideline 36), so the fan penalty is taken as 0 and no fan saving is credited. */
function msSatReset(B, qty) {
  if (!B.bins || !(B.sqft > 0)) return null;
  var D = _msDefaults();
  var n = Math.max(1, B.counts.ahu);
  var share = qty > 0 ? Math.min(1, qty / n) : 1;
  var hu = _msReheatUse(B);
  var gate = _msReheatGate(B); // C-2026-12-09-3: the reheat term acts on terminal reheat coils
  return _msEach(function (i) {
    var sat = _msSatNow(B, D, i); // C-2026-12-09-3: the stored override setpoint replaces the default supply air now
    var satOld = sat.v;
    var satMax = Math.max(_msPick(D.satMax, i), satOld); // a setpoint held at or above the top of the reset leaves no reset range
    var lo = _msPick(D.satOatLo, i);
    var hi = _msPick(D.satOatHi, i);
    var flow = _msAvgFlow(B, D, i); // C-2026-12-09-3: the supply fan speed reading replaces the default average airflow
    var cfmAvg = _msDesignCfm(B) * share * flow.v;
    var cfmReheat = _msDesignCfm(B) * share * _msPick(D.reheatShare, i) * _msPick(D.mfOld, i); // zones in reheat sit at their minimum airflow
    var reheatBtu = 0;
    var heat = 0;
    if (!gate.gated) {
      B.bins.forEach(function (b) {
        var dSat = (satMax - satOld) * _msClamp((hi - b.t) / (hi - lo), 0, 1);
        var r = reheatEnergySaved({ cfm: cfmReheat, dT: dSat, hours: b.hours, electric: B.reheatFuel !== 'gas', afue: B.afue }); // app/ecm-calculators.js: the one reheat energy
        reheatBtu += r.btu;
        heat += r.qty;
      });
    }
    var coolPlan = { satOld: satOld, satMax: satMax, lo: lo, hi: hi };
    var cr = msSatResetCooling(B.bins, cfmAvg, B.cop, coolPlan); // the one cooling part (the vav_reheat template calls it too)
    var crBuilding = msSatResetCooling(B.bins, _msDesignCfm(B) * flow.v, B.cop, coolPlan); // the same model for the whole building: its existing use is the base of the scale
    var coilBtu = cr.coilBtu;
    var cool = cr.kwh;
    var inputs = [
      _msIn('Floor area', B.sqft, 'ft2', 'bill', 'the building floor area (utility data)'),
      _msIn('Design supply airflow', _msDesignCfm(B) * share, 'cfm', 'default', 'floor area / 300 ft2 per ton x 400 cfm per ton (BAS Savings Calculator cooling rule)'),
      _msAvgFlowInput(flow, D),
    ];
    if (!gate.gated) inputs.push(_msInDef('Share of zones in reheat', D.reheatShare, i), _msInDef('Minimum airflow of the zones in reheat', D.mfOld, i), _msReheatEquipmentInput(B, gate));
    inputs.push(
      _msIn('Supply air now', satOld, D.satOld.unit, sat.level, sat.src),
      _msIn('Supply air at the top of the reset', satMax, D.satMax.unit, 'default', D.satMax.src),
      _msIn('Typical year hours in the occupied window', _msSumBins(B.bins, function (t, h) { return h; }), 'h', 'default', 'BAS weather bins of the proposal city; occupied window of the BAS schedules')
    );
    if (!gate.gated) inputs.push(_msReheatFuelInput(B));
    inputs.push(_msIn('Cooling COP', B.cop, '', 'default', 'the proposal cooling plant efficiency'));
    var heatCapped = _msReheatCapped(heat, B, hu, MS_SAT_RESET_MAX_HEAT_SHARE);
    var heatUnit = hu === 'heatGas' ? 'therms per year' : 'kWh per year';
    var steps = gate.gated
      ? [calcStep('Reheat term left out', 'a terminal reheat term counts only when the data shows reheat equipment', 0, heatUnit, gate.text + ', so the reheat term is left out = 0 ' + heatUnit)]
      : [
          calcStep('Reheat saved', '1.08 x reheat cfm x dSAT x hours, summed over the bins', reheatBtu, 'Btu per year', '1.08 x ' + calcNum(cfmReheat) + ' cfm x dSAT (0 to ' + calcNum(satMax - satOld) + ' F) x hours, summed over ' + _msBinsText(B.bins) + ' = ' + calcNum(reheatBtu) + ' Btu per year'),
          calcStep('Reheat energy saved', hu === 'heatGas' ? 'Btu / (Btu per therm x AFUE)' : 'Btu / Btu per kWh', heat, heatUnit, _msBtuToQtyText(reheatBtu, heat, hu === 'heatGas', B.afue)),
          calcStep('Reheat energy saved, at most ' + Math.round(MS_SAT_RESET_MAX_HEAT_SHARE * 100) + '% of the heating base', 'min(reheat energy saved, ' + MS_SAT_RESET_MAX_HEAT_SHARE + ' x heating base) (PNNL-21569: SAT reset saves ' + Math.round(MS_SAT_RESET_MAX_HEAT_SHARE * 100) + '% of heating)', heatCapped, heatUnit, _msCapText(heat, B.base[hu], MS_SAT_RESET_MAX_HEAT_SHARE, heatCapped, hu === 'heatGas' ? 'therms' : 'kWh'), _msCapNote(heat, MS_SAT_RESET_MAX_HEAT_SHARE, heatCapped, 'supply air temperature reset')),
          _msNoScaleStep(heatCapped, hu === 'heatGas' ? 'therms' : 'kWh', 'reheat energy saved', 'the model holds only the difference the reset makes, no existing reheat energy'),
        ];
    var scaledCool = _msScale(B, 'cool', crBuilding.existingKwh, cool, 'kWh', 'cooling energy saved');
    steps = steps.concat([
      calcStep('Cooling coil load saved', '1.08 x cfm x (max(0, t - old supply air temperature) - max(0, t - new supply air temperature)) x hours', coilBtu, 'Btu per year', '1.08 x ' + calcNum(cfmAvg) + ' cfm x (max(0, t - ' + calcNum(satOld) + ' F) - max(0, t - new supply air temperature)) x hours, summed over ' + _msBinsText(B.bins) + ' = ' + calcNum(coilBtu) + ' Btu per year'),
      calcStep('Cooling energy saved', 'Btu / (COP x Btu per kWh)', cool, 'kWh per year', calcNum(coilBtu) + ' Btu / (COP ' + B.cop + ' x ' + calcNum(BTU_PER_KWH) + ' Btu per kWh) = ' + calcNum(cool) + ' kWh per year'),
    ], scaledCool.steps, [calcStep('Fan energy', '0: zones are at minimum airflow below 70 F outdoor, so no airflow penalty and no fan saving', 0, 'kWh per year', '0 kWh per year')]);
    var by = { cool: scaledCool.value };
    by[hu] = heatCapped;
    var base = { cool: B.base.cool };
    base[hu] = B.base[hu];
    // the months follow the hours in which each term works: the reheat term below the top of the reset, the cooling term between the supply air now and the top of the reset
    var monthly = {};
    var reheatHours = gate.gated ? null : _msMonthHours(B, function (t) { return t < hi; }, 'hours of the typical year with outdoor temperature below ' + hi + ' F');
    if (reheatHours) monthly[hu] = reheatHours;
    var coolHours = _msMonthHours(B, function (t) { return t > satOld && t < hi; }, 'hours of the typical year with outdoor temperature from ' + calcNum(satOld) + ' F to ' + hi + ' F');
    if (coolHours) monthly.cool = coolHours;
    return _msCase(by, base, 0, inputs, steps, monthly);
  });
}

/* msEconomizer(B, qty): economizer (ahu_economizer). Free cooling, bin method. Now: the unit mixes the minimum outdoor air (no free cooling).
   With an economizer the unit uses outdoor air up to the high limit (ASHRAE 90.1-2019 Table 6.5.1.1.3). In each bin from the balance point to the
   high limit (outdoor t, hours h; the building needs cooling above the balance point):
     mixed air at minimum outdoor air  Tmix = Treturn - f_oa x (Treturn - t),   f_oa = outdoor air cfm / supply cfm
     coil load removed = 1.08 x average cfm x ( (Tmix - SAT) - max(0, t - SAT) ) x h     (SAT = supply air now)
     kWh = coil load / (COP x Btu per kWh) */
function msEconomizer(B, qty) {
  if (!B.bins || !(B.sqft > 0)) return null;
  var D = _msDefaults();
  var n = Math.max(1, B.counts.ahu);
  var share = qty > 0 ? Math.min(1, qty / n) : 1;
  return _msEach(function (i) {
    var supply = _msSatNow(B, D, i); // C-2026-12-09-3: the stored override setpoint replaces the default supply air now
    var sat = supply.v;
    var tRa = _msPick(D.returnTemp, i);
    var limit = _msPick(D.ecoLimit, i);
    var balance = B.heatBalanceF + _msPick(D.balanceDelta, i);
    var fOa = (MS_OA_CFM_PER_SQFT * B.sqft) / _msDesignCfm(B);
    var flow = _msAvgFlow(B, D, i); // C-2026-12-09-3: the supply fan speed reading replaces the default average airflow
    var cfmAvg = _msDesignCfm(B) * share * flow.v;
    // The coil load of the bins from the balance point up: saved = the load at minimum outdoor air minus the load with the economizer (bins below the high limit);
    // existing = the load at minimum outdoor air in every bin from the balance point up (the model of the unit with no economizer; the base of the scale, _msScale).
    var coilLoad = function (cfm, existingUse) {
      return _msSumBins(B.bins, function (t, h) {
        if (t < balance || (!existingUse && t >= limit)) return 0;
        var tMix = tRa - fOa * (tRa - t);
        return SENSIBLE_HEAT_FACTOR * cfm * Math.max(0, existingUse ? tMix - sat : tMix - sat - Math.max(0, t - sat)) * h;
      });
    };
    var coilBtu = coilLoad(cfmAvg, false);
    var cool = coilBtu / (B.cop * BTU_PER_KWH);
    var existingKwh = coilLoad(_msDesignCfm(B) * flow.v, true) / (B.cop * BTU_PER_KWH);
    var ecoBins = B.bins.filter(function (b) { return b.t >= balance && b.t < limit; }); // display only: the bins the sum covers
    var inputs = [
      _msIn('Floor area', B.sqft, 'ft2', 'bill', 'the building floor area (utility data)'),
      _msIn('Design supply airflow', _msDesignCfm(B) * share, 'cfm', 'default', 'floor area / 300 ft2 per ton x 400 cfm per ton (BAS Savings Calculator cooling rule)'),
      _msAvgFlowInput(flow, D),
      _msIn('Outdoor air share of the supply air', fOa, 'share', 'default', 'outdoor air 0.1 cfm per ft2 (BAS Savings Calculator rule) / design supply airflow'),
      _msInDef('Return air temperature', D.returnTemp, i),
      _msIn('Supply air now', sat, D.satOld.unit, supply.level, supply.src),
      _msInDef('Economizer high limit', D.ecoLimit, i),
      _msIn('Cooling starts at outdoor temperature', balance, 'F', 'default', 'the proposal building balance point'),
      _msIn('Cooling COP', B.cop, '', 'default', 'the proposal cooling plant efficiency'),
    ];
    var scaled = _msScale(B, 'cool', existingKwh, cool, 'kWh', 'cooling energy saved');
    var steps = [
      calcStep('Coil load removed', '1.08 x cfm x ((Tmix - SAT) - max(0, t - SAT)) x hours, bins from the balance point to the high limit', coilBtu, 'Btu per year', '1.08 x ' + calcNum(cfmAvg) + ' cfm x ((Tmix - ' + calcNum(sat) + ' F) - max(0, t - ' + calcNum(sat) + ' F)) x hours, Tmix = ' + tRa + ' F - ' + calcNum(fOa) + ' x (' + tRa + ' F - t), summed over the ' + _msBinsText(ecoBins) + ' from ' + calcNum(balance) + ' F to ' + limit + ' F = ' + calcNum(coilBtu) + ' Btu per year'),
      calcStep('Cooling energy saved', 'Btu / (COP x Btu per kWh)', cool, 'kWh per year', calcNum(coilBtu) + ' Btu / (COP ' + B.cop + ' x ' + calcNum(BTU_PER_KWH) + ' Btu per kWh) = ' + calcNum(cool) + ' kWh per year'),
    ].concat(scaled.steps);
    var ecoHours = _msMonthHours(B, function (t) { return t >= balance && t < limit; }, 'hours of the typical year with outdoor temperature from ' + calcNum(balance) + ' F to ' + limit + ' F');
    return _msCase({ cool: scaled.value }, { cool: B.base.cool }, 0, inputs, steps, ecoHours ? { cool: ecoHours } : {});
  });
}

/* msOutdoorAirMonthly(B, heatUse): the hours of each calendar month in which the outdoor air of a building must be heated (outdoor temperature below B.heatBalanceF) or
   cooled (above B.coolTargetF), in its occupied window: the monthly split of a saving that cuts outdoor air (2026-12-14, C-2026-12-14-2 decision 2; Manager, review round 2,
   M2). The ONE owner of these hours: the air handler CO2 measure (msDemandCtrl) and the room CO2 sensor estimate (_pricingZoneCo2SavingsEstimate) both call it.
   B = { binsByMonth, heatBalanceF, coolTargetF }; heatUse = 'heatGas' or 'heatEl'. Returns { <heatUse>: { hours[12], what }, cool: { hours[12], what } } (a part with no hour is left out). */
function msOutdoorAirMonthly(B, heatUse) {
  var monthly = {};
  var heatHoursByMonth = _msMonthHours(B, function (t) { return t < B.heatBalanceF; }, 'hours of the typical year with outdoor temperature below ' + B.heatBalanceF + ' F');
  if (heatHoursByMonth) monthly[heatUse] = heatHoursByMonth;
  var coolHoursByMonth = _msMonthHours(B, function (t) { return t > B.coolTargetF; }, 'hours of the typical year with outdoor temperature above ' + B.coolTargetF + ' F');
  if (coolHoursByMonth) monthly.cool = coolHoursByMonth;
  return monthly;
}

/* msDemandCtrl(B, qty): air handler CO2 demand controlled ventilation (demandCtrl) = dcvHourlySavings (app/ecm-calculators.js): the workbook hourly
   outdoor air model on the typical year in bins of the proposal weather city (B.weatherCity), heating and cooling load of the outdoor air, the moisture
   load counted. Outside air at design = floor area x 0.1 cfm per ft2 (the BAS Savings Calc rule) x the share of the air handlers the item covers.
   The occupied window is the building window (B.window); heat counts below the balance point to the heating target, cooling above the cooling target. */
function msDemandCtrl(B, qty) {
  if (typeof BAS_WEATHER_BINS === 'undefined' || !oaCityBinWeather(BAS_WEATHER_BINS, B.weatherCity) || !(B.sqft > 0)) return null;
  var D = _msDefaults();
  var n = Math.max(1, B.counts.ahu);
  var share = qty > 0 ? Math.min(1, qty / n) : 1;
  var hu = _msHeatUse(B);
  return _msEach(function (i) {
    var oa = MS_OA_CFM_PER_SQFT * B.sqft * share;
    var dcvInput = {
      oa_cfm_design: oa,
      per_person_frac: _msPick(D.dcvPerPerson, i),
      avg_occ_frac: _msPick(D.dcvOcc, i),
      window: B.window,
      heat_cutoff_f: B.heatBalanceF,
      heat_setpoint_f: B.heatTargetF,
      cool_cutoff_f: B.coolTargetF,
      afue: B.afue,
      cop: B.cop,
      weather: BAS_WEATHER_BINS,
      city_id: B.weatherCity,
    };
    var r = dcvHourlySavings(dcvInput);
    var heatBtu = r.therms_saved * BTU_PER_THERM * B.afue;
    var heat = _msHeatQty(B, heatBtu);
    // The existing use of the same model for the whole building (the base of the scale, _msScale): one more run at the outdoor air of every air handler when the item covers a part
    var rBuilding = share < 1 ? dcvHourlySavings(Object.assign({}, dcvInput, { oa_cfm_design: MS_OA_CFM_PER_SQFT * B.sqft })) : r;
    var heatExisting = _msHeatQty(B, rBuilding.existing.therms * BTU_PER_THERM * B.afue);
    var scaledHeat = _msScale(B, hu, heatExisting, heat, _msHeatUnit(B), 'heating energy saved', 'the outdoor air ventilation load');
    var scaledCool = _msScale(B, 'cool', rBuilding.existing.cool_kwh, r.cool_kwh_saved, 'kWh', 'cooling energy saved', 'the outdoor air ventilation load');
    var dcvBins = msOccupiedBins(BAS_WEATHER_BINS, B.weatherCity, B.window.start, B.window.stop) || []; // display only: the hours the hourly model covers
    var hoursHeat = 0;
    var hoursCool = 0;
    dcvBins.forEach(function (b) {
      if (b.t < B.heatBalanceF) hoursHeat += b.hours;
      if (b.t > B.coolTargetF) hoursCool += b.hours;
    });
    var inputs = [
      _msIn('Outdoor air at design', oa, 'cfm', 'default', 'floor area x 0.1 cfm per ft2 (BAS Savings Calculator rule) x air handlers covered / air handlers'),
      _msInDef('Per-person share of the outdoor air', D.dcvPerPerson, i),
      _msInDef('Average occupancy', D.dcvOcc, i),
      _msIn('Heating setpoint (indoor target)', B.heatTargetF, 'F', 'default', 'the outdoor air is heated to this temperature'),
      _msIn('Heating cutoff (outdoor temperature)', B.heatBalanceF, 'F', 'default', 'heating counts only when the outdoor temperature is below this value, in the occupied window of the typical year'),
      _msIn('Cooling cutoff (outdoor temperature)', B.coolTargetF, 'F', 'default', 'cooling counts only above this outdoor temperature, when the outdoor enthalpy is above the workbook target enthalpy, to the base enthalpy (moisture load counted)'),
      _msHeatFuelInput(B),
      _msIn('Cooling COP', B.cop, '', 'default', 'the proposal cooling plant efficiency'),
    ];
    var steps = [
      calcStep('Outdoor air saved', 'design outdoor air x per-person share x (1 - occupancy)', r.cfm_saved, 'cfm', calcNum(oa) + ' cfm x ' + calcNum(_msPick(D.dcvPerPerson, i)) + ' x (1 - ' + calcNum(_msPick(D.dcvOcc, i)) + ') = ' + calcNum(r.cfm_saved) + ' cfm'),
      calcStep('Heating energy saved', 'hourly model, existing minus new: 1.08 x cfm x (heating target - outdoor temperature) x ventilation fraction x hours, / (Btu per therm x AFUE)', heat, B.heatFuel === 'gas' ? 'therms per year' : 'kWh per year', '1.08 x ' + calcNum(r.cfm_saved) + ' cfm x (' + B.heatTargetF + ' F - outdoor temperature) x ventilation fraction x hours, summed over the ' + calcNum(hoursHeat) + ' h below ' + B.heatBalanceF + ' F = ' + _msBtuToQtyText(heatBtu, heat, B.heatFuel === 'gas', B.afue)),
      calcStep('Cooling energy saved', 'hourly model, existing minus new: 4.5 x cfm x |base enthalpy - outdoor enthalpy| x ventilation fraction x hours / 12,000 x kW per ton', r.cool_kwh_saved, 'kWh per year', '4.5 x ' + calcNum(r.cfm_saved) + ' cfm x |base enthalpy - outdoor enthalpy| x ventilation fraction x hours, summed over the ' + calcNum(hoursCool) + ' h above ' + B.coolTargetF + ' F, / 12,000 x kW per ton (COP ' + B.cop + ') = ' + calcNum(r.cool_kwh_saved) + ' kWh per year'),
    ].concat(scaledHeat.steps, scaledCool.steps);
    var by = { cool: scaledCool.value };
    by[hu] = scaledHeat.value;
    var base = { cool: B.base.cool };
    base[hu] = B.base[hu];
    return _msCase(by, base, 0, inputs, steps, msOutdoorAirMonthly(B, hu));
  });
}

/* msTerminalMinFlow(B, qty): terminal unit minimum airflow (terminalStandard), the minimum airflow part of the vav_reheat template.
   Box design airflow = supply cfm of the building / terminal units (no box cfm is in the Equipment Matrix). Heating bins (outdoor below the
   balance point, occupied window): the boxes sit at their minimum airflow.
     delta cfm = boxes covered x box cfm x (old minimum - new minimum) x share of the boxes in reheat (the others are above their minimum)
     reheat    = 1.08 x delta cfm x reheat rise x hours / (Btu per therm x AFUE)   (or / Btu per kWh for electric reheat)
     fan       = vavMinFlowFanSaved: fan kW x (power fraction at the old minimum - at the new minimum) x hours, fan kW of the building units x
                 boxes covered / boxes x share in reheat
   Cooling: 0. The air the boxes stop delivering at minimum airflow is cooled only in free-cooling hours below the balance point, so no
   mechanical cooling energy is credited. */
function msTerminalMinFlow(B, qty) {
  if (!B.bins || !(B.sqft > 0)) return null;
  var D = _msDefaults();
  var design = _msDesignCfm(B);
  // The item quantity is the terminal units. The Equipment Matrix count is used when it lists terminals; a Matrix with none is missing input,
  // so the stated default box airflow stands in (never a gap).
  var matrixBoxes = B.counts.box > 0;
  var boxes = matrixBoxes ? B.counts.box : Math.max(1, design / MS_DEFAULT_BOX_CFM);
  var covered = qty > 0 ? Math.min(qty, boxes) : boxes;
  var hu = _msReheatUse(B);
  // C-2026-12-09-3: the measure acts on the reheat coils of the terminal units (the reheat term, and the airflow of the boxes in reheat the fan term follows): no reheat equipment in the data, nothing claimed
  var gate = _msReheatGate(B);
  if (gate.gated) return _msZero('The measure lowers the minimum airflow of terminal units with reheat; ' + gate.text + ', so no saving is claimed.');
  return _msEach(function (i) {
    var hours = _msSumBins(B.bins, function (t, h) {
      return t < B.heatBalanceF ? h : 0;
    });
    var boxCfm = matrixBoxes ? design / boxes : MS_DEFAULT_BOX_CFM;
    var mOld = _msPick(D.mfOld, i);
    var mNew = _msPick(D.mfNew, i);
    var inReheat = _msPick(D.reheatShare, i); // share of the boxes at their minimum airflow in these hours
    // 2026-12-14 (C-2026-12-14-2, decision 1): the reheat term counts only the terminal units with a reheat coil or heating valve point (the gate shows how many); the fan term keeps every box
    var reheatBoxShare = B.reheatEquipment && B.reheatEquipment.terminals > 0 ? Math.min(1, B.reheatEquipment.withReheat / B.reheatEquipment.terminals) : 1;
    var reheatCovered = covered * reheatBoxShare;
    var dCfm = reheatCovered * boxCfm * (mOld - mNew) * inReheat;
    var rise = _msPick(D.reheatRise, i);
    var rh = reheatEnergySaved({ cfm: dCfm, dT: rise, hours: hours, electric: B.reheatFuel !== 'gas', afue: B.afue }); // app/ecm-calculators.js: the one reheat energy
    var heatBtu = rh.btu;
    var heat = rh.qty;
    var fanKw = B.fanUnits.reduce(function (s, u) { return s + u.kw * u.baselineFraction; }, 0) * (covered * boxCfm / design) * inReheat;
    var fan = vavMinFlowFanSaved({ fan_kw_design: fanKw, min_flow_old: mOld, min_flow_new: mNew, hours: hours });
    // The existing use of the same model for the whole building (the base of the scale, _msScale): the reheat of every box at the minimum airflow now, and the fan energy of the building units
    var heatExisting = reheatEnergySaved({ cfm: boxes * reheatBoxShare * boxCfm * mOld * inReheat, dT: rise, hours: hours, electric: B.reheatFuel !== 'gas', afue: B.afue }).qty;
    var fanExisting = _msFanBase(B, _msWindowFanHours(B, D, i).v).kwh;
    var inputs = [
      _msIn('Floor area', B.sqft, 'ft2', 'bill', 'the building floor area (utility data)'),
      _msIn('Terminal units in the building', boxes, 'units', matrixBoxes ? 'matrix' : 'default', matrixBoxes ? 'Equipment Matrix terminal unit rows' + (B.counts.fcu > 0 && B.counts.fcu < boxes ? ' (' + (boxes - B.counts.fcu) + ' airflow boxes and ' + B.counts.fcu + (B.counts.fcu === 1 ? ' fan coil unit' : ' fan coil units') + ')' : '') : 'building supply cfm / ' + MS_DEFAULT_BOX_CFM + ' cfm per terminal unit (the Matrix lists none)'),
      _msIn('Design airflow of one terminal unit', boxCfm, 'cfm', 'default', 'building supply cfm (floor area / 300 x 400 cfm per ton) / terminal units: the matrix holds no box cfm'),
      _msInDef('Minimum airflow now', D.mfOld, i),
      _msInDef('Minimum airflow after', D.mfNew, i),
      _msInDef('Share of the boxes in reheat at minimum airflow', D.reheatShare, i),
      _msInDef('Reheat temperature rise', D.reheatRise, i),
      _msIn('Terminal units covered by the item', covered, 'units', 'estimate', ''),
      _msReheatEquipmentInput(B, gate),
      _msIn('Terminal units counted in the reheat term', reheatCovered, 'units', 'matrix', 'the units covered x the share of terminal units with a reheat coil or heating valve point (' + calcNum(reheatBoxShare) + '); the fan term counts all covered units'),
      _msIn('Hours at minimum airflow', hours, 'h', 'default', 'typical year hours below the balance point of ' + B.heatBalanceF + ' F in the occupied window'),
      _msIn('Fan kW of the units that serve the boxes', fanKw, 'kW', B.fanUnits.length ? _msWorstLevel(B.fanUnits, 'kwLevel') : 'default', 'fan model, share of the covered boxes'),
      _msReheatFuelInput(B),
    ];
    var scaledHeat = _msScale(B, hu, heatExisting, heat, hu === 'heatGas' ? 'therms' : 'kWh', 'reheat energy saved', 'the terminal unit reheat');
    var scaledFan = _msScale(B, 'fan', fanExisting, fan, 'kWh', 'fan energy saved');
    var heatCapped = _msReheatCapped(scaledHeat.value, B, hu, MS_MIN_FLOW_MAX_HEAT_SHARE);
    var steps = [
      calcStep('Reheat airflow no longer delivered', 'boxes with a reheat point x box cfm x (old minimum - new minimum) x share in reheat', dCfm, 'cfm', calcNum(reheatCovered) + ' boxes with a reheat point x ' + calcNum(boxCfm) + ' cfm x (' + calcNum(mOld) + ' - ' + calcNum(mNew) + ') x ' + calcNum(inReheat) + ' = ' + calcNum(dCfm) + ' cfm'),
      calcStep('Reheat saved', '1.08 x delta cfm x rise x hours', heatBtu, 'Btu per year', '1.08 x ' + calcNum(dCfm) + ' cfm x ' + calcNum(rise) + ' F x ' + calcNum(hours) + ' h = ' + calcNum(heatBtu) + ' Btu per year'),
      calcStep('Reheat energy saved', hu === 'heatGas' ? 'Btu / (Btu per therm x AFUE)' : 'Btu / Btu per kWh', heat, hu === 'heatGas' ? 'therms per year' : 'kWh per year', _msBtuToQtyText(heatBtu, heat, hu === 'heatGas', B.afue)),
    ].concat(scaledHeat.steps, [
      calcStep('Reheat energy saved, at most ' + Math.round(MS_MIN_FLOW_MAX_HEAT_SHARE * 100) + '% of the heating base', 'min(reheat energy saved (scaled), ' + MS_MIN_FLOW_MAX_HEAT_SHARE + ' x heating base) (PNNL-21569: minimum airflow 40% to 30% saves ' + Math.round(MS_MIN_FLOW_MAX_HEAT_SHARE * 100) + '% of heating)', heatCapped, hu === 'heatGas' ? 'therms per year' : 'kWh per year', _msCapText(scaledHeat.value, B.base[hu], MS_MIN_FLOW_MAX_HEAT_SHARE, heatCapped, hu === 'heatGas' ? 'therms' : 'kWh'), _msCapNote(scaledHeat.value, MS_MIN_FLOW_MAX_HEAT_SHARE, heatCapped, 'minimum airflow 40% to 30%')),
      calcStep('Fan energy saved', 'fan kW x (fan power fraction at old minimum - at new minimum) x hours', fan, 'kWh per year', calcNum(fanKw) + ' kW x (fan power fraction at ' + calcNum(mOld) + ' minus at ' + calcNum(mNew) + (fanKw * hours > 0 ? ' = ' + calcNum(fan / (fanKw * hours)) : '') + ') x ' + calcNum(hours) + ' h = ' + calcNum(fan) + ' kWh per year'),
    ], scaledFan.steps, [
      calcStep('Cooling energy', '0: the air is cooled only in free-cooling hours, no mechanical cooling credited', 0, 'kWh per year', '0 kWh per year'),
    ]);
    var by = { fan: scaledFan.value };
    by[hu] = heatCapped;
    var base = { fan: _msFanBase(B, _msPick(D.fanHours, i)).kwh };
    base[hu] = B.base[hu];
    // both terms work in the hours below the balance point (the hours of the model above)
    var monthly = {};
    var minFlowHours = _msMonthHours(B, function (t) { return t < B.heatBalanceF; }, 'hours of the typical year with outdoor temperature below ' + B.heatBalanceF + ' F');
    if (minFlowHours) {
      monthly.fan = minFlowHours;
      monthly[hu] = minFlowHours;
    }
    return _msCase(by, base, 0, inputs, steps, monthly);
  });
}

/* msPumpDpReset(B, plant): hot water (plant 'hw': hwp_pump_dp_reset, hwDpOverride) or chilled water (plant 'chw': chwp_pump_dp_reset,
   chwDpOverride) pump differential pressure reset = pumpVfdEnergySaved (app/ecm-calculators.js) at speed = sqrt(1 - cut) (pressure varies as
   speed squared). gpm = floor area x design load / (500 x water delta T): hot water 30 Btu/h per ft2 and 20 F (the BAS Savings Calc heating rule); chilled water
   300 ft2 per ton = 40 Btu/h per ft2 (the cooling rule of the design airflow, 2026-12-25) and 12 F. Head, pump and motor efficiency are
   the pump_vfd template defaults. Hours = typical year occupied hours below (hot water) or above (chilled water) the balance point. */
function msPumpDpReset(B, plant) {
  if (!B.bins || !(B.sqft > 0)) return null;
  var D = _msDefaults();
  var use = plant === 'hw' ? 'pumpHw' : 'pumpChw';
  return _msEach(function (i) {
    var hours = _msSumBins(B.bins, function (t, h) {
      return plant === 'hw' ? (t < B.heatBalanceF ? h : 0) : t >= B.heatBalanceF ? h : 0;
    });
    var dtDef = plant === 'hw' ? D.waterDt : D.waterDtChw; // 2026-12-14 (C-2026-12-14-2, decision 4): chilled water flow uses its own delta T, not the heating water value
    var dt = _msPick(dtDef, i);
    var loadPerSqft = plant === 'hw' ? MS_HEAT_BTUH_PER_SQFT : BTUH_PER_TON / MS_SQFT_PER_TON; // the cooling capacity rule is the one of the design airflow (_msDesignCfm)
    var gpm = (B.sqft * loadPerSqft) / (MS_WATER_BTUH_PER_GPM_F * dt);
    var cut = _msPick(D.pumpCut, i);
    var speed = pressureCutSpeedRatio(cut);
    var r = pumpVfdEnergySaved({
      gpm: gpm,
      head_ft: _msPick(D.pumpHead, i),
      pump_eff: _msPick(D.pumpEff, i),
      motor_eff: _msPick(D.motorEff, i),
      avg_speed_ratio: speed,
      op_hours: hours,
    });
    var inputs = [
      _msIn('Floor area', B.sqft, 'ft2', 'bill', 'the building floor area (utility data)'),
      _msIn('Pump flow', gpm, 'gpm', 'default', 'floor area x ' + calcNum(loadPerSqft) + ' Btu/h per ft2 / (500 x water temperature difference): the BAS Savings Calculator ' + (plant === 'hw' ? 'heating rule' : 'cooling rule (300 ft2 per ton)') + '; the matrix holds no pump gpm'),
      _msInDef(plant === 'hw' ? 'Water temperature difference' : 'Chilled water temperature difference', dtDef, i),
      _msInDef('System head', D.pumpHead, i),
      _msInDef('Pump efficiency', D.pumpEff, i),
      _msInDef('Motor efficiency', D.motorEff, i),
      _msInDef('Differential pressure cut', D.pumpCut, i),
      _msIn('Pump run hours', hours, 'h', 'default', 'typical year occupied hours ' + (plant === 'hw' ? 'below' : 'at or above') + ' the balance point of ' + B.heatBalanceF + ' F'),
    ];
    var pumpHoursText = Number(calcNum(hours).replace(/,/g, ''));
    var kwText = _msKwText(r.kw_design, function (v) { return v * r.saved_fraction * pumpHoursText; }, r.savings_kwh);
    var steps = [
      calcStep('Pump power at design', 'gpm x head / (pump constant x pump efficiency) x kW per hp / motor efficiency', r.kw_design, 'kW', calcNum(gpm) + ' gpm x ' + calcNum(_msPick(D.pumpHead, i)) + ' ft / (3,960 x ' + calcNum(_msPick(D.pumpEff, i)) + ') x ' + calcNum(KW_PER_HP) + ' kW per hp / ' + calcNum(_msPick(D.motorEff, i)) + ' = ' + calcNum(r.kw_design) + ' kW'),
      calcStep('Speed after the reset', 'sqrt(1 - cut)', speed, 'share of full speed', 'sqrt(1 - ' + calcNum(cut) + ') = ' + calcNum(speed)),
      calcStep('Energy saved', 'kW x (1 - speed^3) x hours', r.savings_kwh, 'kWh per year', kwText + ' kW x (1 - ' + calcNum(speed) + '^3) x ' + calcNum(hours) + ' h = ' + calcNum(r.savings_kwh) + ' kWh per year'),
      _msNoScaleStep(r.savings_kwh, 'kWh', 'pump energy saved', 'the HVAC Load Estimate has no pump end use'),
    ];
    var by = {};
    by[use] = r.savings_kwh;
    var base = {};
    base[use] = r.kwh_existing;
    var pumpHours = _msMonthHours(B, function (t) { return plant === 'hw' ? t < B.heatBalanceF : t >= B.heatBalanceF; }, 'hours of the typical year with outdoor temperature ' + (plant === 'hw' ? 'below ' : 'at or above ') + B.heatBalanceF + ' F');
    var monthly = {};
    if (pumpHours) monthly[use] = pumpHours;
    return _msCase(by, base, r.kw_design * (1 - r.kwh_new / r.kwh_existing), inputs, steps, monthly);
  });
}

/* msHotWaterReset(B): hot water supply temperature reset released (hwOverride). No formula is claimed: the saving of a lower supply water
   temperature depends on the boiler type (a condensing boiler gains efficiency, a non-condensing boiler saves only a little distribution
   and standby loss) and the site holds no boiler make, model, type or efficiency. A judged share would not be an engineering projection. */
function msHotWaterReset() {
  return { none: true, reason: 'No boiler type, make, model or efficiency is on file. The efficiency gain of a lower supply water temperature cannot be calculated, so no saving is claimed.' };
}

/* msPowerMeter(B): the building power meter lets the building automation system limit the peak electric demand (demand limiting). Estimated saving per year (Manager 2026-12-15, Matt: "Building
   Power Meters gives us the ability to do demand limiting ... how is that not a savings?"):
     for each of the newest 12 complete bill months: Actual kW (getMonthSavingsKw, the kW of every saving) x 0.05 x demand rate of the month (getMonthKwRate), added over the 12 months.
   B.demand = { months: 12 x { kw (the Actual kW of the month), charge (kW x $/kW of the month, added over the meters) } } (app/utility-data.js buildingMonthDemand), or null with no billed kW or no
   demand rate: then no estimate is claimed (the line stays a dash under Other work).
   Source of the 5 percent: Kiliccote S, Piette MA, Mathieu JL, Parrish K, "Findings from Seven Years of Field Performance Data for Automated Demand Response in Commercial Buildings",
   Lawrence Berkeley National Laboratory, LBNL-3643E, 2010: commercial buildings reduce their peak demand by 5 to 15 percent (average 13 percent). The low end is used because the study measured
   demand response events, not a monthly limit.
   The result is dollars of demand, not energy: kwh and therms stay 0 and the dollars are in demandUsd (a year) and demandUsd12 (the 12 calendar months, January to December). The roll-up
   (psRollUp) and the monthly table (psMonthlyTable) add them without the overlap rule: a kW charge does not share a base with the kWh and therms of the other measures. */
var MS_DEMAND_LIMIT_SHARE = 0.05;
function msPowerMeter(B) {
  var d = B && B.demand && B.demand.months ? B.demand.months : null;
  var usd12 = d ? d.map(function (mo) { return (mo.charge || 0) * MS_DEMAND_LIMIT_SHARE; }) : null;
  var total = usd12 ? usd12.reduce(function (s, v) { return s + v; }, 0) : 0;
  if (!(total > 0)) return { none: true, reason: 'The bills of the building hold no demand (kW) or no demand rate. The demand limiting saving of a power meter cannot be calculated, so no saving is claimed.' };
  var actualKw = d.reduce(function (s, mo) { return s + (mo.kw || 0); }, 0);
  var charge = d.reduce(function (s, mo) { return s + (mo.charge || 0); }, 0);
  return _msEach(function (i) {
    var inputs = [
      _msIn('Actual kW, 12 months added', actualKw, 'kW', 'bill', 'the electric bills of the building: the Actual kW of each of the newest 12 bill months'),
      _msIn('Demand cost at the full kW, 12 months', charge, '$', 'bill', 'the electric bills of the building: Actual kW x the demand rate of each month'),
      _msIn('Share of the demand cut', MS_DEMAND_LIMIT_SHARE, 'share', 'default', 'LBNL-3643E (Kiliccote, Piette, Mathieu, Parrish, 2010): commercial buildings reduce peak demand 5 to 15 percent; the low end, because the study measured events, not a monthly limit'),
    ];
    var steps = [calcStep('Demand limiting saving', 'sum over the 12 months of (Actual kW x demand rate) x share cut', total, '$ per year', calcNum(charge) + ' x ' + calcNum(MS_DEMAND_LIMIT_SHARE) + ' = ' + calcNum(total))];
    var out = _msCase({}, {}, 0, inputs, steps, {});
    out.demandUsd = total;
    out.demandUsd12 = usd12.slice();
    out.demandInputs = { kw12: d.map(function (mo) { return mo.kw || 0; }), charge12: d.map(function (mo) { return mo.charge || 0; }), share: MS_DEMAND_LIMIT_SHARE }; // what demandUsd12 is made from (the Excel file and the formula view show it)
    return out;
  });
}

/* msLightingOccupancy(B, qty): interior lighting occupancy sensors = ECM_TEMPLATES.occupancy_sensors (app/ecm-calculators.js). The item quantity
   is the number of spaces. Fixtures, watts, hours and control factor are the template defaults; the space type (vacancy share) varies by case. */
function msLightingOccupancy(B, qty) {
  var D = _msDefaults();
  var spaces = Math.max(1, qty || 0);
  var t = ECM_TEMPLATES.occupancy_sensors;
  return _msEach(function (i) {
    var inp = {
      space_type: _msPick(D.occSpace, i),
      fixture_watts: _msPick(D.occWatts, i),
      fixtures_per_space: _msPick(D.occFixtures, i),
      qty_spaces: spaces,
      scheduled_hours: _msPick(D.occHours, i),
      control_factor: _msPick(D.occFactor, i),
    };
    var r = t.calculate(inp);
    var inputs = [
      _msInDef('Space type', D.occSpace, i),
      _msIn('Vacancy share', r.vacancy_pct_used / 100, 'share', 'default', 'ECM Calculator vacancy table for occupancy sensors (midpoint of the space type in the utility technical reference manual)'),
      _msInDef('Fixtures per space', D.occFixtures, i),
      _msInDef('Watts per fixture', D.occWatts, i),
      _msInDef('Scheduled hours', D.occHours, i),
      _msInDef('Control effectiveness', D.occFactor, i),
      _msIn('Spaces', spaces, 'spaces', 'estimate', ''),
    ];
    var occKwText = _msKwText(r.total_kw, function (v) { return v * inp.scheduled_hours * (r.vacancy_pct_used / 100) * (inp.control_factor / 100); }, r.savings_kwh);
    var steps = [
      calcStep('Controlled load', 'watts x fixtures x spaces / 1,000', r.total_kw, 'kW', calcNum(inp.fixture_watts) + ' W x ' + calcNum(inp.fixtures_per_space) + ' fixtures x ' + calcNum(spaces) + ' spaces / 1,000 = ' + calcNum(r.total_kw) + ' kW'),
      calcStep('Energy saved', 'controlled kW x scheduled hours x vacancy x control factor', r.savings_kwh, 'kWh per year', occKwText + ' kW x ' + calcNum(inp.scheduled_hours) + ' h x vacancy ' + calcNum(r.vacancy_pct_used) + '% x control effectiveness ' + calcNum(inp.control_factor) + '% = ' + calcNum(r.savings_kwh) + ' kWh per year'),
      _msNoScaleStep(r.savings_kwh, 'kWh', 'lighting energy saved', 'the HVAC Load Estimate has no lighting end use, because non-HVAC electric holds lighting, plug loads and other loads together'),
    ];
    return _msCase({ lightInt: r.savings_kwh }, { lightInt: r.total_kw * inp.scheduled_hours }, r.demand_savings_kw, inputs, steps);
  });
}

/* msLightingPhotocell(B, qty): exterior lighting photocell (lightingPhotocell). A circuit of exterior lights on a clock stays on for some
   daylight hours. A photocell turns it off. kWh saved = watts x photocells / 1,000 x daylight hours the clock leaves the lights on.
   The base is the circuit on all night (8,760 - 4,380 h) plus those daylight hours. */
function msLightingPhotocell(B, qty) {
  var D = _msDefaults();
  var n = Math.max(1, qty || 0);
  return _msEach(function (i) {
    var w = _msPick(D.photoWatts, i);
    var h = _msPick(D.photoHours, i);
    var kw = (w * n) / 1000;
    var inputs = [_msInDef('Watts of one photocell circuit', D.photoWatts, i), _msInDef('Daylight hours the lights stay on', D.photoHours, i), _msIn('Photocells', n, 'circuits', 'estimate', '')];
    var steps = [
      calcStep('Energy saved', 'watts x photocells / 1,000 x daylight hours left on', kw * h, 'kWh per year', calcNum(w) + ' W x ' + calcNum(n) + ' photocells / 1,000 x ' + calcNum(h) + ' h = ' + calcNum(kw * h) + ' kWh per year'),
      _msNoScaleStep(kw * h, 'kWh', 'lighting energy saved', 'the HVAC Load Estimate has no lighting end use, because non-HVAC electric holds lighting, plug loads and other loads together'),
    ];
    return _msCase({ lightExt: kw * h }, { lightExt: kw * (8760 - MS_DAYLIGHT_HOURS + h) }, 0, inputs, steps);
  });
}

/* msZoneConditioning(B, which): zone setpoints (which = 'setpoint', MS_OWNERS key zoneSetpoints) and occupied schedules (which = 'schedule', key schedules). ONE function for both
   (Manager decision 2026-12-14). The variable-base degree-hour method (ASHRAE Handbook of Fundamentals, energy estimating methods: heating and cooling energy follow the
   degree-hours from the balance point, and the balance point moves with the indoor setpoint). For each calendar month of the typical year (BAS_WEATHER_BINS, city
   B.weatherCity, the bins and hours of the other measures; every day of the week alike):
     heating degree-hours  = sum over the hours of (heating setpoint - heating offset - outdoor temperature)+
     cooling degree-hours  = sum over the hours of (outdoor temperature - (cooling setpoint - cooling offset))+
   in the occupied hours (occupied setpoints) and in the other hours (unoccupied setpoints), the CURRENT setpoints and schedule against the PROPOSED ones. The heating offset is
   the one of the other measures (B.heatTargetF - B.heatBalanceF: the balance point of the building is below the setpoint by its internal gains); the cooling offset is the same
   idea (proposed occupied cooling setpoint - B.coolTargetF), so that the proposed occupied setpoints give exactly the balance points the other measures use.
     saving of an end use = base of the HVAC Load Estimate x share of the zones or units affected x (1 - proposed degree-hours / current degree-hours)
   The sign stays: a setpoint change that raises the heating use shows a negative saving. B.zoneConditioning (pricing-estimator.js _pricingZoneConditioning) carries the
   current and proposed setpoints and windows and the shares. A 'setpoint' change keeps the current schedule; a 'schedule' change keeps the current setpoints. */
function _msWindowHours(start, stop) {
  return stop > start ? [[start, stop]] : [];
}
function _msOtherHours(start, stop) {
  return _msWindowHours(0, start).concat(_msWindowHours(stop, 24));
}
// Degree-hours by calendar month of a setpoint set in a schedule: { heat: [12], cool: [12] }.
function _msDegreeHoursByMonth(B, sp, win, heatOffset, coolOffset) {
  var out = { heat: new Array(12).fill(0), cool: new Array(12).fill(0) };
  [[_msWindowHours(win.start, win.stop), sp.occHeat, sp.occCool], [_msOtherHours(win.start, win.stop), sp.unoccHeat, sp.unoccCool]].forEach(function (part) {
    part[0].forEach(function (w) {
      var byMonth = msOccupiedBinsByMonth(BAS_WEATHER_BINS, B.weatherCity, w[0], w[1]) || [];
      byMonth.forEach(function (bins, m) {
        bins.forEach(function (x) {
          out.heat[m] += x.hours * Math.max(0, part[1] - heatOffset - x.t);
          out.cool[m] += x.hours * Math.max(0, x.t - (part[2] - coolOffset));
        });
      });
    });
  });
  return out;
}
function _msSum12(list) {
  return list.reduce(function (a, v) { return a + v; }, 0);
}
function msZoneConditioning(B, which) {
  var zc = B.zoneConditioning;
  if (typeof BAS_WEATHER_BINS === 'undefined' || !zc || !(B.weatherCity >= 0) || !BAS_WEATHER_BINS.cities || !BAS_WEATHER_BINS.cities[B.weatherCity]) return null;
  var isSetpoint = which === 'setpoint';
  var share = isSetpoint ? zc.setpointShare : zc.scheduleShare;
  if (!share || !(share.of > 0)) return null;
  var frac = Math.min(1, share.n / share.of);
  var curSp = zc.current;
  var propSp = isSetpoint ? zc.proposed : zc.current;
  var curWin = isSetpoint ? zc.currentWindow : zc.scheduleCurrentWindow;
  var propWin = isSetpoint ? zc.currentWindow : zc.proposedWindow;
  var heatOffset = B.heatTargetF - B.heatBalanceF;
  var coolOffset = zc.proposed.occCool - B.coolTargetF;
  var hu = _msHeatUse(B);
  return _msEach(function () {
    var cur = _msDegreeHoursByMonth(B, curSp, curWin, heatOffset, coolOffset);
    var prop = _msDegreeHoursByMonth(B, propSp, propWin, heatOffset, coolOffset);
    var heatCur = _msSum12(cur.heat);
    var coolCur = _msSum12(cur.cool);
    var heatRatio = heatCur > 0 ? _msSum12(prop.heat) / heatCur : 1;
    var coolRatio = coolCur > 0 ? _msSum12(prop.cool) / coolCur : 1;
    var heatBase = B.base[hu] || 0;
    var coolBase = B.base.cool || 0;
    var heatSaved = heatBase * frac * (1 - heatRatio);
    var coolSaved = coolBase * frac * (1 - coolRatio);
    // The month shape of each end use: the hours the HVAC load of the month uses (msOutdoorAirMonthly: occupied-window hours below the heating balance point and above the cooling
    // target), the same weights as the other weather measures, so the saving never lands in a month with no HVAC use of that end use (v453). Where the building has no monthly
    // weather hours the shape is the change of the degree-hours of the month (signed so the weights add to a positive total).
    var shape = function (c, p, total) {
      var dir = total >= 0 ? 1 : -1;
      var w = c.map(function (v, m) { return dir * (v - p[m]); });
      return _msSum12(w) > 0 ? { hours: w, what: 'change of the degree-hours of the month, current against proposed setpoints and schedule' } : null;
    };
    var hvacMonths = msOutdoorAirMonthly(B, hu);
    var monthly = {};
    var hs = hvacMonths[hu] || shape(cur.heat, prop.heat, heatSaved);
    var cs = hvacMonths.cool || shape(cur.cool, prop.cool, coolSaved);
    if (hs) monthly[hu] = hs;
    if (cs) monthly.cool = cs;
    var winText = function (w) { return w.stop - w.start >= 24 ? 'around the clock' : _msHourRangeText(w.start, w.stop); };
    var spText = function (s) { return 'heat ' + calcNum(s.occHeat) + ' F, cool ' + calcNum(s.occCool) + ' F occupied; heat ' + calcNum(s.unoccHeat) + ' F, cool ' + calcNum(s.unoccCool) + ' F unoccupied'; };
    var inputs = [
      _msIn('Setpoints now', spText(curSp), '', 'matrix', 'the average setpoints of the zone programs (Audit Report)'),
      _msIn('Setpoints proposed', spText(propSp), '', 'matrix', isSetpoint ? 'the Control Service Company standard setpoints (Audit Report)' : 'unchanged'),
      _msIn('Occupied hours now', winText(curWin), '', 'matrix', isSetpoint ? 'the average stored schedule of the units' : 'the units with a schedule that runs around the clock or holds no occupied period'),
      _msIn('Occupied hours proposed', winText(propWin), '', 'matrix', isSetpoint ? 'unchanged' : 'the Control Service Company standard schedule (Audit Report)'),
      _msIn(isSetpoint ? 'Zones changed' : 'Units changed', share.n + ' of ' + share.of, '', 'matrix', isSetpoint ? 'zones with setpoints that differ from the standard / zones of the library' : 'units with a schedule that runs around the clock / scheduled units of the library'),
      _msIn('Heating balance offset', heatOffset, 'F', 'default', 'the setpoint less the heating balance point of the other measures (' + B.heatTargetF + ' F less ' + B.heatBalanceF + ' F)'),
      _msIn('Cooling balance offset', coolOffset, 'F', 'default', 'the proposed occupied cooling setpoint less the cooling balance point of the other measures (' + zc.proposed.occCool + ' F less ' + B.coolTargetF + ' F)'),
      _msHeatFuelInput(B),
    ];
    var steps = [
      calcStep('Heating degree-hours', 'sum over the hours of (heating setpoint - offset - outdoor temperature), now and proposed', heatCur, 'F h', calcNum(heatCur) + ' F h now, ' + calcNum(_msSum12(prop.heat)) + ' F h proposed'),
      calcStep('Cooling degree-hours', 'sum over the hours of (outdoor temperature - (cooling setpoint - offset)), now and proposed', coolCur, 'F h', calcNum(coolCur) + ' F h now, ' + calcNum(_msSum12(prop.cool)) + ' F h proposed'),
      calcStep('Heating energy saved', 'heating base x share changed x (1 - proposed / now degree-hours)', heatSaved, _msHeatUnit(B) + ' per year', calcNum(heatBase) + ' x ' + calcNum(frac) + ' x (1 - ' + calcNum(heatRatio) + ') = ' + calcNum(heatSaved)),
      calcStep('Cooling energy saved', 'cooling base x share changed x (1 - proposed / now degree-hours)', coolSaved, 'kWh per year', calcNum(coolBase) + ' x ' + calcNum(frac) + ' x (1 - ' + calcNum(coolRatio) + ') = ' + calcNum(coolSaved)),
    ];
    var by = { cool: coolSaved };
    by[hu] = heatSaved;
    var base = { cool: coolBase };
    base[hu] = heatBase;
    var out = _msCase(by, base, 0, inputs, steps, monthly, true);
    out.degreeHours = { heatNow: heatCur, heatProposed: _msSum12(prop.heat), coolNow: coolCur, coolProposed: _msSum12(prop.cool), heatRatio: heatRatio, coolRatio: coolRatio, share: frac };
    return out;
  });
}

// The owner of each key the proposal claims. releases = the sequence an override item frees (counted once with it in the same set).
// qty: the item quantity (null for an override: it covers the whole building).
var MS_OWNERS = {
  ahu_dsp_reset: { fn: function (B, q) { return msDspReset(B, q); } },
  spOverride: { fn: function (B) { return msDspReset(B, null); }, releases: 'ahu_dsp_reset' },
  ahu_sat_reset: { fn: function (B, q) { return msSatReset(B, q); } },
  satOverride: { fn: function (B) { return msSatReset(B, null); }, releases: 'ahu_sat_reset' },
  ahu_economizer: { fn: function (B, q) { return msEconomizer(B, q); } },
  demandCtrl: { fn: function (B, q) { return msDemandCtrl(B, q); } },
  terminalStandard: { fn: function (B, q) { return msTerminalMinFlow(B, q); } },
  hwp_pump_dp_reset: { fn: function (B) { return msPumpDpReset(B, 'hw'); } },
  hwDpOverride: { fn: function (B) { return msPumpDpReset(B, 'hw'); }, releases: 'hwp_pump_dp_reset' },
  chwp_pump_dp_reset: { fn: function (B) { return msPumpDpReset(B, 'chw'); } },
  chwDpOverride: { fn: function (B) { return msPumpDpReset(B, 'chw'); }, releases: 'chwp_pump_dp_reset' },
  hwOverride: { fn: function (B) { return msHotWaterReset(B); }, releases: 'hwp_supply_reset' },
  // noWindow: the model does not read the occupied window of the building (lighting hours are inputs of their own), so the input row "Occupied hours of the day" is not printed.
  lightingPhotocell: { fn: function (B, q) { return msLightingPhotocell(B, q); }, noWindow: true },
  lightingOccupancy: { fn: function (B, q) { return msLightingOccupancy(B, q); }, noWindow: true },
  // noWindow: the model reads its own current and proposed schedule (B.zoneConditioning), not the building window
  // powerMeter: demand limiting, dollars of billed kW (msPowerMeter); the model reads no occupied window
  powerMeter: { fn: function (B) { return msPowerMeter(B); }, noWindow: true },
  zoneSetpoints: { fn: function (B) { return msZoneConditioning(B, 'setpoint'); }, noWindow: true },
  schedules: { fn: function (B) { return msZoneConditioning(B, 'schedule'); }, noWindow: true },
};
function msClaims(key) {
  return Object.prototype.hasOwnProperty.call(MS_OWNERS, key);
}
function msReleases(key) {
  return msClaims(key) ? MS_OWNERS[key].releases || null : null;
}
// The estimate of one item: { low, likely, high } | { none, reason } | null (no data). qty = the item quantity.
function msEstimate(key, B, qty) {
  var e = msClaims(key) ? MS_OWNERS[key].fn(B, qty) : null;
  if (e && !e.none && B.window && !MS_OWNERS[key].noWindow) {
    MS_CASES.forEach(function (k) {
      if (e[k].inputs.length) e[k].inputs.push(_msIn('Occupied hours of the day', _msHourRangeText(B.window.start, B.window.stop), '', B.window.level, B.window.source));
    });
  }
  return e;
}
/* msMonthlySplit(annualQty, monthUse): the ONE monthly split of a yearly quantity (Matt 2026-12-09, the method of the reference savings workbook:
   yearly quantity x (use of the month / use of the year)). annualQty = a yearly kWh or therms of msEstimate (or of an overlap result);
   monthUse = 12 values, January to December: the use of the building in each calendar month of the same commodity. Returns 12 values that add up
   to annualQty. No other arithmetic: no weather, no rate. Returns null when the quantity is not 0 and the year of use is 0 (no month to put it in). */
function msMonthlySplit(annualQty, monthUse) {
  var q = parseFloat(annualQty) || 0;
  var use = [];
  var total = 0;
  for (var i = 0; i < 12; i++) {
    var u = parseFloat(monthUse && monthUse[i]) || 0;
    use.push(u);
    total += u;
  }
  if (q === 0) return use.map(function () { return 0; });
  if (!(total > 0)) return null;
  return use.map(function (u) { return (q * u) / total; });
}

/* msMonthlyQty(slices, useKwh12, useTherms12): the ONE monthly split of the yearly savings of a measure, of a building after the overlap, or of a part that is no measure
   (2026-12-14, C-2026-12-14-2 decision 2: each measure by its own hours). A slice = { fuel: 'kwh' | 'therms', qty (yearly quantity), hours (12 values or null) }.
     a slice with hours (the part of the measure follows the weather: the hours of each month in which it works, _msMonthHours)   month = qty x hours of the month / hours of the year
     a slice with none (no weather dependence, or a part that is not a measure, the room CO2 sensors)                              month = qty x use of the building in the month / use of the year (msMonthlySplit)
   useKwh12, useTherms12 = the use of the building in each calendar month, January to December. Returns { kwh12, therms12 } (each adds up to the sum of the slice quantities
   of its fuel) or null when a slice cannot be split (no hour and no use to split by). */
function msMonthlyQty(slices, useKwh12, useTherms12) {
  var out = { kwh12: new Array(12).fill(0), therms12: new Array(12).fill(0) };
  for (var s = 0; s < slices.length; s++) {
    var slice = slices[s];
    var q = parseFloat(slice.qty) || 0;
    if (Math.abs(q) < 1e-9) continue;
    var therms = slice.fuel === 'therms';
    var hoursTotal = (slice.hours || []).reduce(function (a, v) { return a + (parseFloat(v) || 0); }, 0);
    var split = msMonthlySplit(q, hoursTotal > 0 ? slice.hours : therms ? useTherms12 : useKwh12);
    if (!split) return null;
    var dst = therms ? out.therms12 : out.kwh12;
    for (var m = 0; m < 12; m++) dst[m] += split[m];
  }
  return out;
}
/* msUseFuel(use): the fuel of an end use of msEstimate: gas heating is therms, every other end use is kWh. */
function msUseFuel(use) {
  return use === 'heatGas' ? 'therms' : 'kwh';
}
/* msCaseSlices(c): the slices of a case of msEstimate (c = ms.likely): one per end use it saves, with the hours of that use when the model has them. */
function msCaseSlices(c) {
  return Object.keys(c.byUse || {}).map(function (u) {
    var mo = c.monthly && c.monthly[u] ? c.monthly[u] : null;
    return { use: u, fuel: msUseFuel(u), qty: c.byUse[u], hours: mo ? mo.hours : null, what: mo ? mo.what : null };
  });
}

/* msWeatherMonthShare(fuel, months): the weather-normalized monthly SHARE of an annual bill (Matt 2026-11-10: "weather and date normalize the annual data so we
   have monthly data"). It is the pooled library model that made the monthly rows of the library project: share of a month = (a x days + b x CDD + c x HDD)
   / the same sum over the months, degree days base 60 F. Coefficients (pooled NNLS fit over the library years, 2026-11-10; the electric fit has all three
   terms, the gas fit has no cooling term):
     elec: a = 0.001237212035, b = 0.0001023555626, c = 0.00008641684589
     gas:  a = 0.001622919458, b = 0,               c = 0.0001173023506
   fuel = 'elec' or 'gas'. months = [{ days (days of the bill in the month), monthDays (days of the calendar month), hdd, cdd }] (the degree days of the whole
   calendar month; a part month is scaled by days / monthDays). Returns the shares (they add up to 1), or null when a month has no number or the sum is 0.
   Only the shape of the months changes: the caller keeps the total of the bill. */
var MS_WEATHER_SHARE_COEF = {
  elec: { a: 0.001237212035, b: 0.0001023555626, c: 0.00008641684589 },
  gas: { a: 0.001622919458, b: 0, c: 0.0001173023506 },
};
function msWeatherMonthShare(fuel, months) {
  var k = MS_WEATHER_SHARE_COEF[fuel];
  if (!k || !months || !months.length) return null;
  var w = [];
  var total = 0;
  for (var i = 0; i < months.length; i++) {
    var m = months[i];
    var days = Number(m.days);
    var dim = Number(m.monthDays);
    var hdd = Number(m.hdd);
    var cdd = Number(m.cdd);
    if (!(days > 0) || !(dim > 0) || !isFinite(hdd) || !isFinite(cdd)) return null;
    var v = ((k.a * dim + k.b * cdd + k.c * hdd) * days) / dim;
    w.push(v);
    total += v;
  }
  if (!(total > 0)) return null;
  return w.map(function (v) { return v / total; });
}
