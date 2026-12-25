/* ══════════════════════════════════════════════════════
   ECM CALCULATOR LIBRARY — the calc templates of the Energy Savings page
   A template turns its inputs into yearly QUANTITIES (kWh, Therms, kW) only. It never prices them and never
   spreads them over the year: the monthly shape comes from the building's HVAC Load Estimate (getEndUse,
   computations/end-use.js) and the dollars from the Energy Savings matrix pricing (calcMeasureDollars).
   tools/gate-ecm-templates-no-dollars.js fails on a dollar, a payback or a divide-by-12 inside a template.
   ══════════════════════════════════════════════════════ */

/* ─── Template Registry ──────────────────────────────── */

// Formula labels print the physics constants (computations/physics.js), never a typed copy.
const THERM_LABEL = BTU_PER_THERM.toLocaleString('en-US');
const KWH_LABEL = BTU_PER_KWH.toLocaleString('en-US', { maximumFractionDigits: 2 });

/* pumpVfdEnergySaved(p) - the ONE pump affinity-law physics (Matt 2026-11-23, 8c5bfd4a). The pump_vfd template below and the
   Service Proposal pump pressure reset (computations/measure-savings.js) both call it.
   p = { gpm, head_ft, pump_eff, motor_eff (fractions 0-1), avg_speed_ratio (0-1), op_hours }.
   BHP = gpm x head / (pump constant x pump_eff); kW = hpToKw(BHP, motor_eff); saved = kW x (1 - speed^3) x hours. Un-rounded. Quantities only. */
function pumpVfdEnergySaved(p) {
  const bhp_design = (p.gpm * p.head_ft) / (3960 * p.pump_eff);
  const kw_design = hpToKw(bhp_design, p.motor_eff);
  const kwh_existing = kw_design * p.op_hours;
  const power_fraction = fanPowerFraction(p.avg_speed_ratio); // the affinity law
  const saved_fraction = 1 - power_fraction; // share of the design power saved at the reduced speed
  const kwh_new = kw_design * power_fraction * p.op_hours;
  return { bhp_design: bhp_design, kw_design: kw_design, saved_fraction: saved_fraction, kwh_existing: kwh_existing, kwh_new: kwh_new, savings_kwh: kwh_existing - kwh_new };
}

/* vavMinFlowFanSaved(p) - the ONE fan physics of a lower terminal minimum airflow (Matt 2026-11-23, 8c5bfd4a). The vav_reheat template
   (minimum airflow part) and the Service Proposal terminal minimum airflow estimate both call it.
   p = { fan_kw_design, min_flow_old, min_flow_new (fractions of design airflow), hours }. kWh = fan kW x (power fraction at the old
   minimum - power fraction at the new minimum) x hours. Never below 0. Un-rounded. Quantities only. */
function vavMinFlowFanSaved(p) {
  return Math.max(0, p.fan_kw_design * (fanPowerFraction(p.min_flow_old) - fanPowerFraction(p.min_flow_new)) * p.hours);
}

/* reheatEnergySaved(p) - the ONE sensible reheat energy (2026-11-27). The vav_reheat template (reheat part) and the Service Proposal
   (supply air temperature reset and terminal minimum airflow, computations/measure-savings.js) both call it.
   p = { cfm, dT (F), hours, electric (true = electric resistance, COP 1), afue (fraction, gas only) }.
   Btu = SENSIBLE_HEAT_FACTOR x cfm x dT x hours; qty = therms through the boiler AFUE (gas) or kWh (electric). Un-rounded. Quantities only. */
function reheatEnergySaved(p) {
  const btu = SENSIBLE_HEAT_FACTOR * p.cfm * p.dT * p.hours;
  return { btu: btu, qty: p.electric ? btu / BTU_PER_KWH : btu / (BTU_PER_THERM * p.afue) };
}

/* RTU replacement model: copied from the ECM #74 RTU workbook (sheets "Savings Calculator" and "RTUkW_ton").
   Each constant names its source cell. The old fixed-weight ARI curve is gone. */
// Savings Calculator C28:C31 (and D51:D54): load fractions of the four part-load bins.
const RTU_WORKBOOK_LOAD_FRACTIONS = [1, 0.75, 0.5, 0.25];
// Savings Calculator E51:P54: cooling run hours per load bin (rows) and month (Jan..Dec).
// 100% = rows 57-58 summed, 75% = rows 59-60, 50% = rows 61-63, 25% = rows 64-66 (Kansas City weather bins).
// E54, F54 and P54 are typed 0 in the workbook (25% bin in Jan, Feb, Dec is not counted); copied as 0.
const RTU_WORKBOOK_COOLING_RUN_HOURS = [
  [0, 0, 0, 0, 0, 0, 10, 5, 0, 0, 0, 0],
  [0, 0, 0, 0, 1, 26, 87, 65, 14, 1, 0, 0],
  [0, 0, 9, 44, 128, 318, 414, 362, 189, 47, 2, 0],
  [0, 0, 95, 230, 401, 340, 228, 299, 357, 254, 71, 0],
];
// RTUkW_ton!J10 and J27: weights of kW/ton at 100%, 75%, 50%, 25% load. They fix the 25% point (H8, H25).
const RTU_WORKBOOK_SEER_WEIGHTS = [0.02, 0.617, 0.238, 0.125];
// RTUkW_ton!D3: SEER = EER / 0.875.
const RTU_WORKBOOK_EER_PER_SEER = 0.875;
// RTUkW_ton!D4 (=D2*0.9) and D5 (=D3*0.9): the existing unit runs at 90% of its rated EER and SEER.
const RTU_WORKBOOK_EXISTING_EER_DERATE = 0.9;
// RTUkW_ton!D21 (=Z6) and D22 (=E22): the new unit runs at its rated EER and SEER (no derate).
const RTU_WORKBOOK_NEW_EER_DERATE = 1;

// RTUkW_ton!H5:H8 (existing) and H22:H25 (new): kW/ton at 100, 75, 50 and 25% load for one EER.
// H5 = 12/(EER*0.9) existing, H22 = 12/EER new (the derate argument); H6 = H5-(H5-H8)/3; H7 = H6-(H5-H8)/3. H8 and H25 are typed values in the workbook
// (goal-seek so that J10 / J27 equals D5 / D22). Here the same condition is solved by bisection.
function rtuWorkbookKwPerTon(eer, derate) {
  const kwTon100 = 12 / (eer * derate);
  const targetSeer = (eer / RTU_WORKBOOK_EER_PER_SEER) * derate;
  const weightedSeer = (step) =>
    RTU_WORKBOOK_SEER_WEIGHTS.reduce((sum, weight, i) => sum + (weight * 12) / (kwTon100 - step * i), 0);
  let low = 0;
  let high = kwTon100 / 3 - 1e-12;
  for (let iteration = 0; iteration < 200; iteration++) {
    const mid = (low + high) / 2;
    if (weightedSeer(mid) < targetSeer) low = mid;
    else high = mid;
  }
  const step = (low + high) / 2;
  return RTU_WORKBOOK_SEER_WEIGHTS.map((_, i) => kwTon100 - step * i);
}

// Savings Calculator rows 28-48. Calibration factors P34 and P37 are typed values in the workbook
// ("Adj Factor to match exist kWh / kW"). Here they are existing_cooling_kwh / sum(hours x load x kW/ton)
// and existing_cooling_kw / sum(monthly peak), so the model reproduces those two inputs exactly.
// Tons (C20) multiply every cell and cancel in the factor, so they are not carried.
function rtuWorkbookCoolingModel(existingEer, newEer, existingCoolingKwh, existingCoolingKw, fractionReplaced) {
  return rtuWorkbookCoolingFromKwPerTon(
    rtuWorkbookKwPerTon(existingEer, RTU_WORKBOOK_EXISTING_EER_DERATE),
    rtuWorkbookKwPerTon(newEer, RTU_WORKBOOK_NEW_EER_DERATE),
    existingCoolingKwh,
    existingCoolingKw,
    fractionReplaced,
  );
}

// Same model with the kW/ton values at the four load bins given (RTUkW_ton!H5:H8 existing, H22:H25 new).
// The workbooks type H8 and H25 by goal seek; rtuWorkbookKwPerTon solves the same condition exactly.
function rtuWorkbookCoolingFromKwPerTon(kwTonExisting, kwTonNew, existingCoolingKwh, existingCoolingKw, fractionReplaced) {
  const modelKwh = (kwTon) => {
    let total = 0;
    RTU_WORKBOOK_LOAD_FRACTIONS.forEach((load, bin) => {
      RTU_WORKBOOK_COOLING_RUN_HOURS[bin].forEach((hours) => {
        total += hours * load * kwTon[bin];
      });
    });
    return total;
  };
  // Row 35 / 46: monthly peak = kW at the highest load bin that has run hours in the month; summed over 12 months.
  const modelPeakKw = (kwTon) => {
    let total = 0;
    for (let month = 0; month < 12; month++) {
      for (let bin = 0; bin < RTU_WORKBOOK_LOAD_FRACTIONS.length; bin++) {
        if (RTU_WORKBOOK_COOLING_RUN_HOURS[bin][month] > 0) {
          total += RTU_WORKBOOK_LOAD_FRACTIONS[bin] * kwTon[bin];
          break;
        }
      }
    }
    return total;
  };
  const kwhFactor = existingCoolingKwh / modelKwh(kwTonExisting); // P34
  const kwFactor = existingCoolingKw / modelPeakKw(kwTonExisting); // P37
  return {
    kwTonExisting: kwTonExisting,
    kwTonNew: kwTonNew,
    newCoolingKwh: modelKwh(kwTonNew) * kwhFactor, // Q44 (all units replaced, before the % replaced)
    newCoolingKw: modelPeakKw(kwTonNew) * kwFactor, // Q46 (all units replaced, before the % replaced)
    coolingKwhSaved: (modelKwh(kwTonExisting) - modelKwh(kwTonNew)) * kwhFactor * fractionReplaced, // Q47 = T9
    coolingKwSaved: (modelPeakKw(kwTonExisting) - modelPeakKw(kwTonNew)) * kwFactor * fractionReplaced, // Q48 = T10
  };
}

/* Heating part of the same workbook layout (Savings Calculator rows 96-146). */
// Savings Calculator E70:P82: heating run hours per outdoor temperature bin (rows) and month (Jan..Dec), Kansas City weather bins.
// Rows 70 to 82 are the bins 40/44 down to -20/-16 F. All workbooks of the layout hold the same values.
const RTU_WORKBOOK_HEATING_BIN_HOURS = [
  [68, 76, 107, 68, 11, 0, 0, 0, 4, 62, 113, 78],
  [92, 97, 96, 38, 1, 0, 0, 0, 1, 36, 122, 125],
  [127, 107, 96, 18, 0, 0, 0, 0, 0, 9, 90, 161],
  [105, 88, 54, 5, 0, 0, 0, 0, 0, 2, 53, 109],
  [83, 64, 29, 2, 0, 0, 0, 0, 0, 0, 25, 70],
  [65, 45, 12, 0, 0, 0, 0, 0, 0, 0, 9, 41],
  [51, 33, 3, 0, 0, 0, 0, 0, 0, 0, 4, 22],
  [42, 15, 3, 0, 0, 0, 0, 0, 0, 0, 2, 13],
  [23, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9],
  [10, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2],
  [6, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
];
// Savings Calculator E119:E122 (gas, SUM(E81:E82), SUM(E78:E80), SUM(E75:E77), SUM(E70:E74)) and the electric rows
// (SUM(E79:E82), SUM(E76:E78), SUM(E73:E75), SUM(E70:E72)): the first and last bin row of each load bin, as indexes of the table above (row - 70).
const RTU_WORKBOOK_HEATING_BIN_ROWS = {
  gas: [[11, 12], [8, 10], [5, 7], [0, 4]],
  electric: [[9, 12], [6, 8], [3, 5], [0, 2]],
};

// Heating hours per load bin (100, 75, 50, 25 %) and month for one fuel.
function rtuWorkbookHeatingHours(fuel) {
  return RTU_WORKBOOK_HEATING_BIN_ROWS[fuel].map((range) => {
    const months = [];
    for (let month = 0; month < 12; month++) {
      let hours = 0;
      for (let row = range[0]; row <= range[1]; row++) hours += RTU_WORKBOOK_HEATING_BIN_HOURS[row][month];
      months.push(hours);
    }
    return months;
  });
}

// Savings Calculator D107:D110 and D127:D130: efficiency at the four load bins. A gas unit has one efficiency for all bins (D108 = D107).
// An electric unit gives its full-load value (D107) and its 25 % value (D110); D108 and D109 lie 2/4 and 3/4 of the way from D107 to D110.
function rtuWorkbookHeatingEfficiencies(fuel, efficiencyFull, efficiencyLow) {
  if (fuel !== 'electric') return [efficiencyFull, efficiencyFull, efficiencyFull, efficiencyFull];
  const step = efficiencyLow - efficiencyFull;
  return [efficiencyFull, (step / 4) * 2 + efficiencyFull, (step / 4) * 3 + efficiencyFull, efficiencyLow];
}

// Savings Calculator rows 107-146 for the gas to gas (type 2) and electric to electric (type 1) heating types.
// The workbook factors P115, P116 (use) and Q115 (kW) are typed values ("Adj Factor to match kWh & kW / therms"). Here they are
// existing use / sum(hours x load / efficiency) and existing kW / sum(monthly peak load / efficiency), so the model reproduces
// the existing use and kW inputs exactly. The unit size (C97) multiplies every cell and cancels in the factor.
// Row 113 / 133: monthly peak = (load / efficiency) at the highest load bin with run hours in the month; summed over 12 months.
function rtuWorkbookHeatingModel(fuel, existingEfficiencies, newEfficiencies, existingUse, existingKw, fractionReplaced) {
  const hours = rtuWorkbookHeatingHours(fuel);
  const modelUse = (efficiencies) => {
    let total = 0;
    RTU_WORKBOOK_LOAD_FRACTIONS.forEach((load, bin) => {
      hours[bin].forEach((binHours) => {
        total += (binHours * load) / efficiencies[bin];
      });
    });
    return total;
  };
  const modelPeakKw = (efficiencies) => {
    let total = 0;
    for (let month = 0; month < 12; month++) {
      for (let bin = 0; bin < RTU_WORKBOOK_LOAD_FRACTIONS.length; bin++) {
        if (hours[bin][month] > 0) {
          total += RTU_WORKBOOK_LOAD_FRACTIONS[bin] / efficiencies[bin];
          break;
        }
      }
    }
    return total;
  };
  const useFactor = existingUse / modelUse(existingEfficiencies); // P115 or P116
  const kwFactor = existingKw / modelPeakKw(existingEfficiencies); // Q115
  return {
    newUse: modelUse(newEfficiencies) * useFactor, // Q131 (all units replaced, before the % replaced)
    newKw: fuel === 'electric' ? modelPeakKw(newEfficiencies) * kwFactor : 0, // Q133
    useSaved: (existingUse - modelUse(newEfficiencies) * useFactor) * fractionReplaced, // Q145 (electric kWh) or Q146 (gas therms)
    kwSaved: fuel === 'electric' ? (existingKw - modelPeakKw(newEfficiencies) * kwFactor) * fractionReplaced : 0, // Q144
  };
}

/* Outdoor air workbook model. Copied from the three outdoor air workbooks of the calcs folder, so the oa_dampers, dcv and oa_erw
   templates give the same numbers as the workbooks for the same inputs. Sheet and cell names are in the comments.
   "OA Calc" = oa_dampers. "Outdoor Air Calc - New Units with DCV" = dcv. "Outdoor Air Calc with Energy Recovery" = oa_erw.
   "Energy Recovery Wheel - Effectiveness Calcs" = ervWorkbookEffectiveness. All three calculators share one hourly model:
   sheets "Existing" and "New" (one row per hour of the year) and "Savings Calculator" (monthly sums, existing minus new). */

// Weather: OA_WORKBOOK_WEATHER (app/data/oa-workbook-weather.js, made by tools/generate-oa-weather-data.py from sheet "Bin Data", table TData B31:H8791):
// 8,760 hourly rows, identical in the three workbooks. dryBulb = column "DB (°F)", enthalpy = column "h (BTU/lb)". Hour 0 = Jan 1 hour 1.
const OA_WORKBOOK_DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
// Existing!K33 / New!K33: sensible heat of outdoor air, Btu/h = 1.08 x CFM x temperature difference (F).
const OA_WORKBOOK_SENSIBLE_FACTOR = 1.08;
// Existing!L33 / New!L33: total heat of outdoor air, Btu/h = 4.5 x CFM x enthalpy difference (Btu/lb).
const OA_WORKBOOK_TOTAL_HEAT_FACTOR = 4.5;
// Existing!Y33: 1 ton of cooling = 12,000 Btu/h.
const OA_WORKBOOK_BTUH_PER_TON = 12000;
// Existing!P15 (heating kWh = MBtu / COP x 0.293) and Existing!Q15 (therms = MBtu / AFUE x 0.01). The workbook rounds 1,000 Btu to 0.293 kWh.
const OA_WORKBOOK_KWH_PER_MBTU = 0.293;
const OA_WORKBOOK_THERMS_PER_MBTU = 0.01;
// Savings Calculator B20 / B21 (typed defaults): cooling counts above this outdoor enthalpy, and the air is cooled to the base enthalpy, Btu/lb.
const OA_WORKBOOK_TARGET_ENTHALPY = 29.7;
const OA_WORKBOOK_BASE_ENTHALPY = 23.6;

let _oaWorkbookHoursCache = null;
// The 8,760 hours of the weather year, each with month, day number (0 = Jan 1), hour of day (1..24), dry bulb and enthalpy.
function oaWorkbookWeatherHours() {
  if (_oaWorkbookHoursCache) return _oaWorkbookHoursCache;
  const hours = [];
  let dayNumber = 0;
  OA_WORKBOOK_DAYS_IN_MONTH.forEach((daysInMonth, monthIndex) => {
    for (let dayInMonth = 0; dayInMonth < daysInMonth; dayInMonth++, dayNumber++) {
      for (let hourOfDay = 1; hourOfDay <= 24; hourOfDay++) {
        hours.push({
          monthIndex: monthIndex,
          dayNumber: dayNumber,
          hourOfDay: hourOfDay,
          dryBulb: OA_WORKBOOK_WEATHER.dryBulb[hours.length],
          enthalpy: OA_WORKBOOK_WEATHER.enthalpy[hours.length],
        });
      }
    }
  });
  _oaWorkbookHoursCache = hours;
  return hours;
}

/* ERW effectiveness: "Wheel Info" C14 / H14 (winter, from temperatures) and C24 / H24 (summer, from enthalpies);
   the file "Energy Recovery Wheel - Effectiveness Calcs", sheet "Existing Wheel Info", C12 (winter) and C22 (summer).
   effectiveness = OA CFM x (OA - SA) / (lower of OA and EA CFM x (OA - RA)). OA = outdoor air state, SA = state leaving the wheel on the
   supply side, RA = return air state. Winter uses dry bulb (F). Summer uses enthalpy (Btu/lb). 0 when there is no air flow (the workbook's IF(OA CFM > 0, ..., 0)). */
function ervWorkbookEffectiveness(oaCfm, eaCfm, oaState, supplyState, returnState) {
  const lowCfm = Math.min(oaCfm, eaCfm);
  if (!(oaCfm > 0) || !(lowCfm > 0) || oaState === returnState) return 0;
  return (oaCfm * (oaState - supplyState)) / (lowCfm * (oaState - returnState));
}

/* Weather records of the hourly model. The model reads a list of weighted records, so one physics serves two weather sources:
     { dryBulb (F), enthalpy (Btu/lb), hours (how many hours the record stands for), hourOfDay (1..24), monthIndex (0..11),
       dayOfWeek (1 = Monday ... 7 = Sunday) or null }.
   1. The workbook year: 8,760 records of 1 hour, each with its day of week (oaWorkbookWeatherRecords).
   2. A city typical year in bins (oaCityBinWeather): one record per month, temperature bin and hour of day, with its hours of the year and dayOfWeek null. */
function oaWorkbookWeatherRecords(firstWeekday) {
  return oaWorkbookWeatherHours().map((hour) => ({
    dryBulb: hour.dryBulb,
    enthalpy: hour.enthalpy,
    hours: 1,
    hourOfDay: hour.hourOfDay,
    monthIndex: hour.monthIndex,
    dayOfWeek: ((firstWeekday - 1 + hour.dayNumber) % 7) + 1, // column M / Q "Day of Week": 1..5 Monday to Friday, 6 Saturday, 7 Sunday
  }));
}

/* City typical year in bins (BAS_WEATHER_BINS, app/data/bas-weather-bins.js): temp[month][bin][hour] = hours of the year, humidity[month][bin][hour] =
   grains of moisture per lb of dry air. One record per month x bin x hour with hours > 0. dryBulb = the bin midpoint; enthalpy = moistAirEnthalpy
   (computations/physics.js) of the midpoint and the bin humidity. hourOfDay = clock hour + 1, so the model's "after the on hour, up to and including the
   off hour" rule counts clock hours on to off - 1. dayOfWeek is null: the bins do not say which weekday an hour fell on, so the model counts the weekly
   schedule as (number of occupied days / 7) x hours for a record inside the daily window (an approximation: it spreads the hours evenly over the days).
   Returns null when the city or its humidity table is missing (no humidity = no moisture load, never a silent 0). */
const _oaCityBinWeatherCache = new WeakMap();
function oaCityBinWeather(weather, cityId) {
  const city = weather && weather.cities ? weather.cities[cityId] : null;
  if (!city || !city.temp || !city.humidity) return null;
  let byCity = _oaCityBinWeatherCache.get(weather);
  if (!byCity) {
    byCity = {};
    _oaCityBinWeatherCache.set(weather, byCity);
  }
  if (byCity[cityId]) return byCity[cityId];
  const records = [];
  for (let monthIndex = 0; monthIndex < city.temp.length; monthIndex++) {
    for (let bin = 0; bin < weather.bins.length; bin++) {
      for (let clockHour = 0; clockHour < 24; clockHour++) {
        const hours = city.temp[monthIndex][bin][clockHour] || 0;
        if (!(hours > 0)) continue;
        const dryBulb = weather.bins[bin];
        records.push({
          dryBulb: dryBulb,
          enthalpy: moistAirEnthalpy(dryBulb, (city.humidity[monthIndex][bin][clockHour] || 0) / GRAINS_PER_LB),
          hours: hours,
          hourOfDay: clockHour + 1,
          monthIndex: monthIndex,
          dayOfWeek: null,
        });
      }
    }
  }
  byCity[cityId] = records;
  return records;
}

/* One side (existing or new) of the hourly model, for the 12 months. Sheets "Existing" / "New", columns I to AB (OA Calc, DCV) and H to AF (Energy Recovery).
   side = { oaCfm, dcvFraction, kwPerTon: [kW/ton at 95F and above, 85-95F, 75-85F, below 75F],
            wheel: { winterEffectiveness, summerEffectiveness, lowCfm, returnTemp, returnEnthalpy } or null }
   building = { heatingSetpoint, heatingCutoff, coolingCutoff, targetEnthalpy, baseEnthalpy,
                schedule: { weekday, saturday, sunday } each { on, off }, firstWeekday (1 = Monday ... 7 = Sunday) }
   weather = the weather records (see above). Omitted = the workbook year of the building firstWeekday.
   Returns { coolingKwh[12], heatingMbtu[12], fanHours[12] }. */
function oaWorkbookHourlyModel(side, building, weather) {
  const coolingKwh = new Array(12).fill(0);
  const heatingMbtu = new Array(12).fill(0);
  const fanHours = new Array(12).fill(0);
  if (!(side.oaCfm > 0)) return { coolingKwh: coolingKwh, heatingMbtu: heatingMbtu, fanHours: fanHours };
  const wheel = side.wheel || { winterEffectiveness: 0, summerEffectiveness: 0, lowCfm: 0, returnTemp: 0, returnEnthalpy: 0 };
  const inWindow = (window, hourOfDay) => hourOfDay > window.on && hourOfDay <= window.off;
  (weather || oaWorkbookWeatherRecords(building.firstWeekday)).forEach((hour) => {
    // Columns N, O, P "Included": the hour counts when it is after the turn-on hour and up to and including the turn-off hour.
    // weight = the hours the record stands for that count. A record with a day of week uses the window of that day. A record without one
    // (city bins) counts every day whose window holds the hour: weekday window x 5 days, Saturday, Sunday, all divided by the 7 days of the week.
    let weight;
    if (hour.dayOfWeek === null) {
      const days = (inWindow(building.schedule.weekday, hour.hourOfDay) ? 5 : 0) + (inWindow(building.schedule.saturday, hour.hourOfDay) ? 1 : 0) + (inWindow(building.schedule.sunday, hour.hourOfDay) ? 1 : 0);
      weight = (hour.hours * days) / 7;
    } else {
      const window = hour.dayOfWeek < 6 ? building.schedule.weekday : hour.dayOfWeek === 6 ? building.schedule.saturday : building.schedule.sunday;
      weight = inWindow(window, hour.hourOfDay) ? hour.hours : 0;
    }
    if (!(weight > 0)) return;
    fanHours[hour.monthIndex] += weight; // column AB / AF "Hours On"
    // Columns I, J "Heating / Cooling (Yes=1)".
    const heating = hour.dryBulb < building.heatingCutoff;
    const cooling = hour.dryBulb > building.coolingCutoff && hour.enthalpy > building.targetEnthalpy;
    // Energy recovery sheets, columns L and M: the air leaving the wheel replaces the outdoor air state (no wheel = outdoor air).
    if (heating) {
      const supplyTemp = hour.dryBulb - (side.wheel ? (wheel.winterEffectiveness * wheel.lowCfm * (hour.dryBulb - wheel.returnTemp)) / side.oaCfm : 0);
      heatingMbtu[hour.monthIndex] += OA_WORKBOOK_SENSIBLE_FACTOR * side.oaCfm * (building.heatingSetpoint - supplyTemp) * side.dcvFraction * weight; // K, W
    }
    if (cooling) {
      const supplyEnthalpy = hour.enthalpy - (side.wheel ? (wheel.summerEffectiveness * wheel.lowCfm * (hour.enthalpy - wheel.returnEnthalpy)) / side.oaCfm : 0);
      const coolingBtuh = OA_WORKBOOK_TOTAL_HEAT_FACTOR * side.oaCfm * Math.abs(building.baseEnthalpy - supplyEnthalpy) * side.dcvFraction; // L, X
      // Column Z "Cooling Eff": kW/ton by outdoor dry bulb (below 75F, 75-85F, 85-95F, 95F and above).
      const tonKw = hour.dryBulb < 75 ? side.kwPerTon[3] : hour.dryBulb < 85 ? side.kwPerTon[2] : hour.dryBulb < 95 ? side.kwPerTon[1] : side.kwPerTon[0];
      coolingKwh[hour.monthIndex] += (coolingBtuh / OA_WORKBOOK_BTUH_PER_TON) * tonKw * weight; // Y, AA
    }
  });
  // Heating is summed in Btu/h and shown as MBtu (sheet "Existing" M15: SUMIF(...) / 1000).
  return { coolingKwh: coolingKwh, heatingMbtu: heatingMbtu.map((btuh) => btuh / 1000), fanHours: fanHours };
}

/* "Savings Calculator" rows 33 to 63: existing minus new, month by month and for the year.
   building also carries { heatingSource: 'gas' | 'electric', gasAfue (fraction), electricCop, fanKw }.
   Heating: electric = MBtu / COP x 0.293 kWh (Existing!P15), gas = MBtu / AFUE x 0.01 therms (Existing!Q15). Fans: hours on x fan kW (T15). */
function oaWorkbookSavings(existingSide, newSide, building, weather) {
  const toQuantities = (hourly) => ({
    coolingKwh: hourly.coolingKwh,
    heatingKwh: hourly.heatingMbtu.map((mbtu) => (building.heatingSource === 'electric' ? (mbtu / building.electricCop) * OA_WORKBOOK_KWH_PER_MBTU : 0)),
    heatingTherms: hourly.heatingMbtu.map((mbtu) => (building.heatingSource === 'electric' ? 0 : (mbtu / building.gasAfue) * OA_WORKBOOK_THERMS_PER_MBTU)),
    fanKwh: hourly.fanHours.map((hoursOn) => hoursOn * building.fanKw),
  });
  const records = weather || oaWorkbookWeatherRecords(building.firstWeekday); // one weather list for both sides
  const existing = toQuantities(oaWorkbookHourlyModel(existingSide, building, records));
  const replacement = toQuantities(oaWorkbookHourlyModel(newSide, building, records));
  const total = (months) => months.reduce((sum, value) => sum + value, 0);
  const saved = {};
  Object.keys(existing).forEach((key) => {
    saved[key] = total(existing[key]) - total(replacement[key]);
  });
  return { existing: existing, new: replacement, saved: saved };
}

/* Input lists shared by the three outdoor air templates (one definition of each workbook input).
   Building inputs: sheet "Savings Calculator" B9 to B30 and G9 to G30 (the same values apply to both sides here). Side inputs: B6 to B9 (existing), G6 to G9 (new). */
function oaWorkbookBuildingInputs() {
  const number = (id, label, unit, def, min, max, help) => ({ id: id, label: label, unit: unit, type: 'number', default: def, min: min, max: max, help: help });
  return [
    number('heating_setpoint', 'Heating Occupied Setpoint', '°F', 70, 55, 85),
    number('heating_cutoff', 'Heating Cutoff (heating counts below this outdoor temperature)', '°F', 60, 0, 80),
    number('cooling_cutoff', 'Cooling Cutoff (cooling counts above this outdoor temperature)', '°F', 65, 40, 90),
    number('target_enthalpy', 'Target Enthalpy (cooling counts above this outdoor enthalpy)', 'BTU/lb', OA_WORKBOOK_TARGET_ENTHALPY, 15, 45),
    number('base_enthalpy', 'Base Enthalpy (the enthalpy the air is cooled to)', 'BTU/lb', OA_WORKBOOK_BASE_ENTHALPY, 10, 40),
    number('weekday_on', 'Monday to Friday: Hour the System Turns On (hour counts from the start of the hour after this one)', 'hour', 6, 0, 24),
    number('weekday_off', 'Monday to Friday: Hour the System Turns Off (included to the end of this hour)', 'hour', 16, 0, 24),
    number('saturday_on', 'Saturday: Hour the System Turns On', 'hour', 6, 0, 24),
    number('saturday_off', 'Saturday: Hour the System Turns Off', 'hour', 12, 0, 24),
    number('sunday_on', 'Sunday: Hour the System Turns On', 'hour', 0, 0, 24),
    number('sunday_off', 'Sunday: Hour the System Turns Off', 'hour', 0, 0, 24),
    number('first_weekday', 'Weekday of January 1 in the Weather Year (1 = Monday ... 7 = Sunday)', '', 1, 1, 7),
    {
      id: 'heating_source',
      label: 'Heating Source',
      unit: '',
      type: 'select',
      options: [
        { value: 'gas', label: 'Gas (therms)' },
        { value: 'electric', label: 'Electric (kWh)' },
      ],
      default: 'gas',
    },
    number('boiler_afue', 'Gas Heating Equipment Efficiency (Annual Fuel Utilization Efficiency)', '%', 80, 50, 99),
    number('electric_cop', 'Electric Heating Coefficient of Performance', '', 1, 0.5, 6),
  ];
}

// The inputs of one side. prefix = 'existing' or 'new'. dcvDefault = the Demand Control Ventilation fraction (B9 / G9: 1 = ventilation runs at full flow).
function oaWorkbookSideInputs(prefix, title, oaDefault, dcvDefault) {
  return [
    { id: prefix + '_oa_cfm', label: title + ': Outdoor Air (Cubic Feet per Minute)', unit: 'CFM', type: 'number', default: oaDefault, min: 0, max: 500000 },
    { id: prefix + '_dcv_fraction', label: title + ': Demand Control Ventilation Fraction (1 = full outdoor air)', unit: '0-1', type: 'number', default: dcvDefault, min: 0, max: 1 },
  ];
}

// Cooling kW/ton at the four outdoor temperature steps: sheet "kW_ton" F5:F8 (existing) and F15:F18 (new).
function oaWorkbookKwPerTonInputs(prefix, title) {
  const steps = [['95f', '95°F and above'], ['85f', '85 to 95°F'], ['75f', '75 to 85°F'], ['65f', 'below 75°F']];
  const defaults = [1.1, 1.0, 0.95, 0.88];
  return steps.map((step, i) => ({ id: prefix + '_kw_ton_' + step[0], label: title + ': Cooling kW per Ton, Outdoor ' + step[1], unit: 'kW/ton', type: 'number', default: defaults[i], min: 0.2, max: 3 }));
}

function oaWorkbookBuildingFromInputs(inp) {
  return {
    heatingSetpoint: inp.heating_setpoint,
    heatingCutoff: inp.heating_cutoff,
    coolingCutoff: inp.cooling_cutoff,
    targetEnthalpy: inp.target_enthalpy,
    baseEnthalpy: inp.base_enthalpy,
    schedule: {
      weekday: { on: inp.weekday_on, off: inp.weekday_off },
      saturday: { on: inp.saturday_on, off: inp.saturday_off },
      sunday: { on: inp.sunday_on, off: inp.sunday_off },
    },
    firstWeekday: Math.min(7, Math.max(1, Math.round(inp.first_weekday) || 1)),
    heatingSource: inp.heating_source === 'electric' ? 'electric' : 'gas',
    gasAfue: inp.boiler_afue / 100,
    electricCop: inp.electric_cop,
    fanKw: inp.fan_kw || 0,
  };
}

function oaWorkbookKwPerTonFromInputs(inp, prefix) {
  return [inp[prefix + '_kw_ton_95f'], inp[prefix + '_kw_ton_85f'], inp[prefix + '_kw_ton_75f'], inp[prefix + '_kw_ton_65f']];
}

/* dcvHourlySavings(p) - the ONE estimate of the energy saved by demand controlled ventilation of a building (Matt 2026-12-05; replaces dcvEnergySaved).
   The Service Proposal room CO2 estimate (_pricingZoneCo2SavingsEstimate, app/pricing-estimator.js) and the air handler CO2 measure (msDemandCtrl,
   computations/measure-savings.js) call it. It runs the workbook hourly model above (oaWorkbookSavings, sheet "Savings Calculator" method, the dcv template),
   with the heating AND the cooling load of the outdoor air (the moisture load is counted: cooling = 4.5 x cfm x enthalpy difference), on the typical year in bins
   of a city (oaCityBinWeather).
   Only the per-person share of the outdoor air follows occupancy: existing = design outdoor air at full flow (fraction 1); new = the same air at the fraction
   1 - per_person_frac x (1 - avg_occ_frac).
   p = { oa_cfm_design, per_person_frac, avg_occ_frac (0-1), window: { start, stop } occupied clock hours (whole hours, every day of the week),
         heat_cutoff_f, heat_setpoint_f, cool_cutoff_f (F), afue, cop, weather (BAS_WEATHER_BINS), city_id }.
   Inputs the callers do not hold, taken from the workbook: target and base enthalpy (OA_WORKBOOK_TARGET_ENTHALPY / OA_WORKBOOK_BASE_ENTHALPY), first weekday 1 (no
   effect on bins), fan kW 0 (both sides run the same fan hours, so fan savings are 0). kW per ton = 12,000 / (COP x Btu per kWh) at all four outdoor steps
   (the callers know one COP).
   Returns un-rounded { avgOaReduction, cfm_saved, therms_saved (gas heating, through AFUE), cool_kwh_saved, existing: { therms, cool_kwh } (the model's own existing use) }, or null when the city has no weather. Quantities only. */
function dcvHourlySavings(p) {
  const weather = oaCityBinWeather(p.weather, p.city_id);
  if (!weather) return null;
  const avgOaReduction = p.per_person_frac * (1 - p.avg_occ_frac);
  const kwPerTon = OA_WORKBOOK_BTUH_PER_TON / (p.cop * BTU_PER_KWH);
  const hours = { on: p.window.start, off: p.window.stop };
  const building = {
    heatingSetpoint: p.heat_setpoint_f,
    heatingCutoff: p.heat_cutoff_f,
    coolingCutoff: p.cool_cutoff_f,
    targetEnthalpy: OA_WORKBOOK_TARGET_ENTHALPY,
    baseEnthalpy: OA_WORKBOOK_BASE_ENTHALPY,
    schedule: { weekday: hours, saturday: hours, sunday: hours },
    firstWeekday: 1,
    heatingSource: 'gas',
    gasAfue: p.afue,
    electricCop: 1,
    fanKw: 0,
  };
  const side = (fraction) => ({ oaCfm: p.oa_cfm_design, dcvFraction: fraction, kwPerTon: [kwPerTon, kwPerTon, kwPerTon, kwPerTon], wheel: null });
  const model = oaWorkbookSavings(side(1), side(1 - avgOaReduction), building, weather);
  const saved = model.saved;
  const sumYear = (months) => months.reduce((sum, value) => sum + value, 0);
  return {
    avgOaReduction: avgOaReduction,
    cfm_saved: p.oa_cfm_design * avgOaReduction,
    therms_saved: saved.heatingTherms,
    cool_kwh_saved: saved.coolingKwh,
    // The existing use of the same model (design outdoor air at full flow): the base the Service Proposal scales its saving to (computations/measure-savings.js _msScale).
    existing: { therms: sumYear(model.existing.heatingTherms), cool_kwh: sumYear(model.existing.coolingKwh) },
  };
}

// Rounded result fields that every outdoor air template reports (existing minus new).
function oaWorkbookSavedFields(saved) {
  return {
    cooling_kwh: Math.round(saved.coolingKwh),
    heating_kwh: Math.round(saved.heatingKwh),
    heating_therms: Math.round(saved.heatingTherms),
    fan_kwh: Math.round(saved.fanKwh),
  };
}

// The wheel inputs of one side: sheet "Wheel Info" C5:E11 (existing) and H5:J11 (new) and the air flows C18:C19, H18:H19.
// Winter states are dry bulb (F), summer states are enthalpy (Btu/lb). The supply state of the existing side defaults to the outdoor air state (no wheel).
function oaWorkbookWheelInputs(prefix, title, eaDefault, supplyWinterDefault, supplySummerDefault) {
  const state = (id, label, unit, def, min, max) => ({ id: prefix + '_' + id, label: title + ': ' + label, unit: unit, type: 'number', default: def, min: min, max: max });
  return [
    state('ea_cfm', 'Exhaust Air (Cubic Feet per Minute)', 'CFM', eaDefault, 0, 500000),
    state('oa_winter_temp', 'Outdoor Air Winter Temperature', '°F', 0, -30, 60),
    state('sa_winter_temp', 'Supply Air Winter Temperature Leaving the Wheel', '°F', supplyWinterDefault, -30, 100),
    state('ra_winter_temp', 'Return Air Winter Temperature', '°F', 72, 50, 90),
    state('oa_summer_enthalpy', 'Outdoor Air Summer Enthalpy', 'BTU/lb', 39, 10, 60),
    state('sa_summer_enthalpy', 'Supply Air Summer Enthalpy Leaving the Wheel', 'BTU/lb', supplySummerDefault, 10, 60),
    state('ra_summer_enthalpy', 'Return Air Summer Enthalpy', 'BTU/lb', 20, 10, 40),
  ];
}

/* Weatherization workbook model. Copied from the workbook "ECM #51-69 Weatherization Savings Calc 2025.05.09" (calcs folder), so
   the weatherization template and the workbook give the same numbers. The workbook caps the savings proposed by an audit at a
   share of the modelled building energy (sheet "Weatherization Calibration", columns I to N, Q, R, T to W; months K36:AH54).
   p = { audit_heat_therms (D), audit_cool_kwh (E), model_elec_heat_kwh (F), model_gas_heat_therms (G), model_cool_kwh (H),
         cool_cap (M5, fraction), heat_cap (M6, fraction), summer_first_month (1-9; 4 summer months, the other 8 are winter) }.
   Returns un-rounded { heat_therms_capped (I), elec_heat_kwh (J), cool_kwh (K), gas_heat_therms (L), summer_kwh (M), winter_kwh (N),
   elec_share (Q), model_heat_therms (R), audit_heat_share (T), audit_cool_share (U), adj_heat_share (V), adj_cool_share (W),
   monthly_kwh[12], monthly_therms[12] }. Quantities only: no dollars. */
const WEATHERIZATION_WORKBOOK_KWH_PER_THERM = 29.3; // Calibration R, Q and J use 29.3 (the shared exact value is 29.31)
const WEATHERIZATION_WORKBOOK_SUMMER_MONTHS = 4; // Calibration Q32 (Jun to Sep)
const WEATHERIZATION_WORKBOOK_WINTER_MONTHS = 8; // Calibration Q33
const WEATHERIZATION_WORKBOOK_SUMMER_COOLING_SHARE = 4 / 6; // Calibration M11 = K11 x (4/6); N11 = J11 + K11 x (2/6)
const WEATHERIZATION_WORKBOOK_WINTER_COOLING_SHARE = 2 / 6;
function weatherizationWorkbookCalibrate(p) {
  const ratio = (a, b) => (b === 0 ? 0 : a / b); // Excel IFERROR(a/b, 0) on a divide by zero
  const D = p.audit_heat_therms;
  const E = p.audit_cool_kwh;
  const F = p.model_elec_heat_kwh;
  const G = p.model_gas_heat_therms;
  const H = p.model_cool_kwh;
  const kwhPerTherm = WEATHERIZATION_WORKBOOK_KWH_PER_THERM;
  const R = F / kwhPerTherm + G;
  const Q = R < 0.1 ? 0 : F / kwhPerTherm / R;
  const T = ratio(D, R);
  const U = ratio(E, H);
  const I = T > p.heat_cap ? R * p.heat_cap : D;
  let J = 0;
  if (Q > 0) J = T > 0 ? (T > p.heat_cap ? p.heat_cap : T) * Q * R * kwhPerTherm : p.heat_cap * Q * R * kwhPerTherm;
  const K = U > p.cool_cap ? H * p.cool_cap : E;
  const L = (1 - Q) * I;
  const M = K * WEATHERIZATION_WORKBOOK_SUMMER_COOLING_SHARE;
  const N = J + K * WEATHERIZATION_WORKBOOK_WINTER_COOLING_SHARE;
  const monthly_kwh = [];
  const monthly_therms = [];
  for (let month = 0; month < 12; month++) {
    const summer = month >= p.summer_first_month - 1 && month < p.summer_first_month - 1 + WEATHERIZATION_WORKBOOK_SUMMER_MONTHS;
    monthly_kwh.push(summer ? M / WEATHERIZATION_WORKBOOK_SUMMER_MONTHS : N / WEATHERIZATION_WORKBOOK_WINTER_MONTHS);
    monthly_therms.push(summer ? 0 : L / WEATHERIZATION_WORKBOOK_WINTER_MONTHS);
  }
  return {
    heat_therms_capped: I, elec_heat_kwh: J, cool_kwh: K, gas_heat_therms: L, summer_kwh: M, winter_kwh: N,
    elec_share: Q, model_heat_therms: R, audit_heat_share: T, audit_cool_share: U,
    adj_heat_share: ratio(I, R), adj_cool_share: ratio(K, H),
    monthly_kwh: monthly_kwh, monthly_therms: monthly_therms,
  };
}

// Lighting replacement, sheet "LxL" of the LSI lighting workbooks (one row = one fixture group). Unrounded, no clamp: a row whose new fixture
// uses more power than the old one gives a negative saving, as in the workbook.
//   Pre kW  = qty x existing W / 1000 x coincidence factor     (2024 workbook Q = H*I/1000*coincidence factor; 2023 workbook R has no factor)
//   Post kW = new qty x new W / 1000 x coincidence factor      (R = L*M/1000*coincidence factor)
//   kW saved = Pre - Post                                      (S = Q-R)
//   Pre kWh = qty x existing W x hours / 1000                  (T = H*I*J/1000)
//   Post kWh = new qty x new W x hours / 1000                  (U = L*M*J/1000; the new hours equal the existing hours, N = J)
//   kWh saved = Pre - Post (V = T-U); controls saving = pct x Post kWh when the row has an occupancy sensor (X = IF(O="-",0,W*U))
// proposedQuantity 0 means the same number of fixtures as before. The roadway workbooks use the same rows with annual hours = the sum of the monthly hours.
function lightingWorkbookRow(existingWatts, proposedWatts, quantity, proposedQuantity, annualHours, coincidenceFraction, sensorFraction) {
  const newQuantity = proposedQuantity > 0 ? proposedQuantity : quantity;
  const existingKwh = (existingWatts * quantity * annualHours) / 1000;
  const proposedKwh = (proposedWatts * newQuantity * annualHours) / 1000;
  const baseSavingsKwh = existingKwh - proposedKwh;
  const sensorSavingsKwh = proposedKwh * sensorFraction;
  const existingKw = ((existingWatts * quantity) / 1000) * coincidenceFraction;
  const proposedKw = ((proposedWatts * newQuantity) / 1000) * coincidenceFraction;
  return {
    existingKwh: existingKwh,
    proposedKwh: proposedKwh,
    baseSavingsKwh: baseSavingsKwh,
    sensorSavingsKwh: sensorSavingsKwh,
    totalSavingsKwh: baseSavingsKwh + sensorSavingsKwh,
    demandSavingsKw: existingKw - proposedKw,
  };
}

/* Gas domestic water heater workbook model. Copied from the calcs-folder workbook "Gas Domestic Water Heater Replacements"
   so the water_heater_replacement template gives the same numbers as the workbook for the same inputs.
   Sheet "Savings Calculator" holds the inputs (C9:N9 monthly gas use, D13:D16 existing and F13:F16 new efficiency at the four
   hot water supply temperatures) and the outputs (rows 24-25, 38). Sheet "Back-end" does the work (rows 44-47 hours, 56-60 existing, 69-73 new).
   The outdoor temperature bins: WATER_HEATER_WORKBOOK_BINS (app/data/water-heater-workbook-bins.js, made by
   tools/generate-water-heater-bins.py from sheet "Location Data" and "Back-end" A5:B41). Bin 1 = 65 F ... bin 37 = -7 F, 2 F steps.
   The hot water supply temperature follows the outdoor bin: the cold bins use 180 F, the warm bins 110 F. Back-end!G44:G47 and
   H44:H47 label the hour rows with the temperatures in the opposite order, but H56:H59 and H69:H72 take the efficiency of the
   opposite temperature, so each outdoor bin meets the efficiency of its own supply temperature (180 F cold ... 110 F warm). */
// The location list of Back-end!A5:B41 (location number = position + 1). The hours table itself is loaded lazily from WATER_HEATER_WORKBOOK_BINS.
const WATER_HEATER_LOCATIONS = ["Dodge City, KS", "Goodland, KS", "Topeka, KS", "Wichita, KS", "Baltimore, MD", "Columbia, MO", "Kansas City, MO", "Springfield, MO", "St. Louis, MO", "Newark, NJ", "Buffalo, NY", "Massena, NY", "New York City, NY", "Rochester, NY", "Syracuse, NY", "Bradford, PA", "Harrisburg, PA", "Philadelphia, PA", "Pittsburg, PA", "Wilkes-Barre, PA", "Williamsport, PA", "Lynchburg, VA", "Norfolk, VA", "Richmond, VA", "Roanoke, VA", "Sterling, VA", "Scottsbluff, NE", "Colorado Springs, CO", "Phoenix, AZ", "Brownsville, TX", "Amarillo, TX", "Fort Worth, TX", "San Antonio, TX", "Belmar, NJ", "Chicago, IL", "Minneapolis, MN", "St. Joseph, MO"];
const WATER_HEATER_LAST_BIN = 37; // Back-end!G44 (the coldest bin of the table)

// Hours of the location in each of the four supply temperature groups, per month (order 180, 155, 130, 110 F). The 180 F group
// is the coldest bins (firstBin180 to the last bin), the 110 F group the warmest (bin 1 up to the bin before firstBin130).
// Back-end!I44:T47 = SUMIF(bin number <= last bin of the group) - SUMIF(bin number < first bin of the group).
function waterHeaterWorkbookHours(locationIndex, firstBin180, firstBin155, firstBin130) {
  const table = WATER_HEATER_WORKBOOK_BINS.hours[locationIndex - 1];
  const ranges = [
    [firstBin180, WATER_HEATER_LAST_BIN], // 180 F  (Back-end row 44: F44:G44)
    [firstBin155, firstBin180 - 1], // 155 F  (row 45)
    [firstBin130, firstBin155 - 1], // 130 F  (row 46)
    [1, firstBin130 - 1], // 110 F  (row 47)
  ];
  return ranges.map((range) => {
    const months = new Array(12).fill(0);
    for (let bin = range[0]; bin <= range[1]; bin++) {
      for (let month = 0; month < 12; month++) months[month] += table[bin - 1][month];
    }
    return months;
  });
}

// p.monthlyTherms (12), p.locationIndex (1..37), p.firstBin180/155/130, p.effExisting and p.effNew = fractions at [180, 155, 130, 110] F.
// Back-end rows 56-60 (existing) and 69-73 (new): bin share of the month's hours x the month's gas, existing and new.
function waterHeaterWorkbookModel(p) {
  const hours = waterHeaterWorkbookHours(p.locationIndex, p.firstBin180, p.firstBin155, p.firstBin130);
  const existing = new Array(12).fill(0);
  const modeled = new Array(12).fill(0);
  for (let month = 0; month < 12; month++) {
    const gas = p.monthlyTherms[month];
    const totalHours = hours.reduce((sum, group) => sum + group[month], 0);
    if (gas === 0 || totalHours === 0) continue; // I69: IF(gas = 0, 0, ...). No hours: the workbook shows #DIV/0!; the site gives 0.
    hours.forEach((group, t) => {
      const share = (group[month] / totalHours) * gas;
      existing[month] += share; // Back-end row 59: share x gas x existing efficiency / existing efficiency
      modeled[month] += (share * p.effExisting[t]) / p.effNew[t]; // Back-end row 72
    });
  }
  const sum = (months) => months.reduce((a, b) => a + b, 0);
  return { hours: hours, existingTherms: existing, newTherms: modeled, savedTherms: existing.map((v, i) => v - modeled[i]), annualExisting: sum(existing), annualNew: sum(modeled) };
}

/* Electric unit heater workbook model. Copied from the calcs-folder workbook "ECM #80 Install New Electric Unit Heaters" (one sheet, "Sheet1"),
   so the unit_heater_replacement template gives the same numbers as the workbook for the same inputs. Cell names are in the comments.
   Two replaced units (rows 8-9 existing kW, rows 24-25 existing kWh) and two added heaters (rows 15-16 new kW). Every value is a month (Jan..Dec).
   Existing run hours of a replaced unit (rows 4-5) = existing kWh / existing kW, 0 when the kW is 0 (IFERROR).
   New kW of a replaced unit (rows 13-14) = existing kW x a typed fraction of the month (the workbook types 0.1, 0.5 or 1 in each formula).
   New kWh of a replaced unit (rows 29-30) = new kW x new run hours; the workbook types 100 or 80 hours in some months and uses the existing
   hours (rows 4-5) in the others. The added heaters (rows 31-32) = typed kW of the month x the existing hours of unit 1 (row 4) and unit 2 (row 5).
   p = { oldKw: [unit1[12], unit2[12]], oldKwh: [unit1[12], unit2[12]], newKwFraction[12], newHours[12] (0 = the existing hours), addedKw: [heater1[12], heater2[12]] }. */
function unitHeaterWorkbookModel(p) {
  const months = Array.from({ length: 12 }, (_, month) => month);
  const existingHours = p.oldKw.map((kw, unit) => months.map((month) => (kw[month] > 0 ? p.oldKwh[unit][month] / kw[month] : 0))); // rows 4-5
  const newKw = p.oldKw.map((kw) => months.map((month) => kw[month] * p.newKwFraction[month])); // rows 13-14
  const newKwh = newKw.map((kw, unit) => months.map((month) => kw[month] * (p.newHours[month] > 0 ? p.newHours[month] : existingHours[unit][month]))); // rows 29-30
  const addedKwh = p.addedKw.map((kw, unit) => months.map((month) => kw[month] * existingHours[unit][month])); // rows 31-32
  const sumUnits = (rows) => months.map((month) => rows.reduce((total, row) => total + row[month], 0));
  const existingKw = sumUnits(p.oldKw); // row 10
  const newKwTotal = sumUnits(newKw.concat(p.addedKw)); // row 17
  const existingKwh = sumUnits(p.oldKwh); // row 26
  const newKwhTotal = sumUnits(newKwh.concat(addedKwh)); // row 33
  const savedKw = months.map((month) => existingKw[month] - newKwTotal[month]); // row 20
  const savedKwh = months.map((month) => existingKwh[month] - newKwhTotal[month]); // row 36
  const total = (values) => values.reduce((a, b) => a + b, 0);
  return {
    existingHours: existingHours, newKwTotal: newKwTotal, existingKw: existingKw, existingKwh: existingKwh, newKwhTotal: newKwhTotal,
    savedKw: savedKw, savedKwh: savedKwh,
    // The workbook "Total kW" columns (T10, T17, T20) add the 12 monthly kW values; they are kept for the cell-for-cell match.
    annualExistingKwh: total(existingKwh), annualNewKwh: total(newKwhTotal), annualSavedKwh: total(savedKwh),
    monthlyKwSum: { existing: total(existingKw), new: total(newKwTotal), saved: total(savedKw) },
  };
}

/* Motorized damper workbook model. Copied from the calcs-folder workbook "ECM #81 Motorized Damper Replacement" (one sheet, "Sheet1").
   Row 7 = existing gas use per month (typed therms), row 8 = New = existing x 0.99 (C8:N8), row 9 = Savings = existing - new (C9:O9).
   The 0.99 is a typed constant inside each formula of the workbook: a fixed 1% saving. Here the 1% is the input pct_saved (default 1, as in
   the workbook), so new = existing x (1 - pct_saved / 100). p = { monthlyTherms[12], pctSaved }. */
function damperWorkbookModel(p) {
  const newTherms = p.monthlyTherms.map((existing) => existing * (1 - p.pctSaved / 100)); // row 8
  const savedTherms = p.monthlyTherms.map((existing, month) => existing - newTherms[month]); // row 9
  const total = (values) => values.reduce((a, b) => a + b, 0);
  return { newTherms: newTherms, savedTherms: savedTherms, annualExisting: total(p.monthlyTherms), annualNew: total(newTherms), annualSaved: total(savedTherms) }; // O7, O8, O9
}

// The 12 month ids and names shared by the two templates above (one input per month, as the workbooks have one cell per month).
const ECM_MONTH_FIELDS = [
  ['jan', 'January'], ['feb', 'February'], ['mar', 'March'], ['apr', 'April'], ['may', 'May'], ['jun', 'June'],
  ['jul', 'July'], ['aug', 'August'], ['sep', 'September'], ['oct', 'October'], ['nov', 'November'], ['dec', 'December'],
];
function ecmMonthlyInputs(idPrefix, labelPrefix, unit, def, min, max) {
  return ECM_MONTH_FIELDS.map((month) => ({ id: idPrefix + '_' + month[0], label: labelPrefix + ' in ' + month[1], unit: unit, type: 'number', default: def, min: min, max: max }));
}
function ecmMonthlyValues(inp, idPrefix) {
  return ECM_MONTH_FIELDS.map((month) => inp[idPrefix + '_' + month[0]]);
}

const ECM_TEMPLATES = {
  /* ── 1. OA DAMPERS ──────────────────────────────────── */
  // Equals the workbook "OA Calc" (calcs folder): the outdoor air heating and cooling load of an existing and a new outdoor air flow, hour by hour.
  oa_dampers: {
    id: 'oa_dampers',
    name: 'OA Dampers',
    category: 'HVAC Controls',
    description:
      'Stuck or leaking outside air dampers bring in more outdoor air than the building needs. This calculator takes the existing and the new outdoor air flow and the schedule, and finds the heating and cooling load of the outdoor air for each of the 8,760 hours of a weather year (the OA Calc workbook method). Savings are the existing energy minus the new energy.',
    icon: '🌬️',
    inputs: [].concat(
      oaWorkbookSideInputs('existing', 'Existing', 8000, 1),
      oaWorkbookKwPerTonInputs('existing', 'Existing'),
      oaWorkbookSideInputs('new', 'New', 5000, 1),
      oaWorkbookKwPerTonInputs('new', 'New'),
      oaWorkbookBuildingInputs(),
    ),
    outputs: [
      {
        id: 'excess_cfm',
        label: 'Outside Air Removed (existing minus new, after the ventilation fraction)',
        unit: 'CFM',
        formula: 'existing outdoor air CFM x existing ventilation fraction - new outdoor air CFM x new ventilation fraction',
        assumption:
          'Assumption not yet checked by an engineer: the weather is one typical year of 8,760 hours. The result does not change with the building location.',
      },
      {
        id: 'kwh_saved',
        label: 'Annual Cooling Savings',
        unit: 'kWh/yr',
        formula: 'sum over the hours on of 4.5 x CFM x |base enthalpy - enthalpy| x ventilation fraction divided by 12,000, x kW per ton, existing minus new. An hour counts when the outdoor temperature is above the cooling cutoff and the enthalpy is above the target enthalpy.',
      },
      {
        id: 'therms_saved',
        label: 'Annual Gas Savings',
        unit: 'therms/yr',
        formula: 'sum over the hours on of 1.08 x CFM x (heating setpoint - outdoor temperature) x ventilation fraction, in MBtu, / AFUE x 0.01, existing minus new. An hour counts when the outdoor temperature is below the heating cutoff. 0 when the heating source is electric.',
      },
      {
        id: 'heating_kwh_saved',
        label: 'Annual Electric Heating Savings',
        unit: 'kWh/yr',
        formula: 'the same heating load in MBtu / COP x 0.293, existing minus new. 0 when the heating source is gas.',
      },
    ],
    calculate(inp) {
      const building = oaWorkbookBuildingFromInputs(inp);
      const existingSide = { oaCfm: inp.existing_oa_cfm, dcvFraction: inp.existing_dcv_fraction, kwPerTon: oaWorkbookKwPerTonFromInputs(inp, 'existing'), wheel: null };
      const newSide = { oaCfm: inp.new_oa_cfm, dcvFraction: inp.new_dcv_fraction, kwPerTon: oaWorkbookKwPerTonFromInputs(inp, 'new'), wheel: null };
      const saved = oaWorkbookSavedFields(oaWorkbookSavings(existingSide, newSide, building).saved);
      return {
        excess_cfm: Math.round(inp.existing_oa_cfm * inp.existing_dcv_fraction - inp.new_oa_cfm * inp.new_dcv_fraction),
        kwh_saved: saved.cooling_kwh,
        therms_saved: saved.heating_therms,
        heating_kwh_saved: saved.heating_kwh,
      };
    },
  },

  /* ── 2. RTU REPLACEMENT ─────────────────────────────── */
  rtu_replacement: {
    id: 'rtu_replacement',
    name: 'RTU Replacement',
    category: 'HVAC Equipment',
    description:
      'Replace older rooftop units with higher-efficiency models. Uses part-load kW/ton and cooling run hours by load bin (the ECM #74 RTU workbook method) to estimate annual cooling kWh and kW savings, plus heating efficiency gain.',
    icon: '🔄',
    inputs: [
      {
        id: 'replaced_tons',
        label: 'Replaced Cooling Capacity',
        unit: 'tons',
        type: 'number',
        default: 20,
        min: 1,
        max: 500,
      },
      { id: 'existing_eer', label: 'Existing EER', unit: 'BTU/Wh', type: 'number', default: 9.0, min: 4, max: 20 },
      { id: 'new_eer', label: 'New EER', unit: 'BTU/Wh', type: 'number', default: 14.0, min: 8, max: 30 },
      {
        id: 'existing_cooling_kwh',
        label: 'Existing Annual Cooling kWh (from the HVAC Load Estimate)',
        endUse: 'cooling',
        unit: 'kWh/yr',
        type: 'number',
        default: 40000,
        min: 0,
        max: 5000000,
      },
      {
        id: 'existing_cooling_kw',
        label: 'Existing Cooling kW (sum of the 12 monthly peaks)',
        unit: 'kW',
        type: 'number',
        default: 100,
        min: 0,
        max: 100000,
      },
      {
        id: 'heating_type',
        label: 'Heating Type',
        unit: '',
        type: 'select',
        options: [
          { value: 'gas', label: 'Gas' },
          { value: 'electric', label: 'Electric (electric to electric)' },
          { value: 'none', label: 'No heating / not replacing' },
        ],
        default: 'gas',
      },
      {
        id: 'existing_heat_eff',
        label: 'Existing Heating Efficiency',
        unit: '% AFUE or COP×10',
        type: 'number',
        default: 80,
        min: 50,
        max: 100,
      },
      {
        id: 'new_heat_eff',
        label: 'New Heating Efficiency',
        unit: '% AFUE or COP×10',
        type: 'number',
        default: 92,
        min: 50,
        max: 100,
      },
      {
        id: 'existing_heat_eff_low',
        label: 'Existing Electric Heating Efficiency at 25% Load (coefficient of performance x 100; same as the full-load value when constant)',
        unit: '%',
        type: 'number',
        default: 80,
        min: 50,
        max: 800,
      },
      {
        id: 'new_heat_eff_low',
        label: 'New Electric Heating Efficiency at 25% Load (coefficient of performance x 100; same as the full-load value when constant)',
        unit: '%',
        type: 'number',
        default: 92,
        min: 50,
        max: 800,
      },
      {
        id: 'existing_heating_therms',
        label: 'Existing Annual Heating Gas (from the HVAC Load Estimate)',
        endUse: 'heatingGas',
        unit: 'therms/yr',
        type: 'number',
        default: 2000,
        min: 0,
        max: 500000,
      },
      {
        id: 'existing_heating_kwh',
        label: 'Existing Annual Electric Heating kWh',
        unit: 'kWh/yr',
        type: 'number',
        default: 0,
        min: 0,
        max: 5000000,
      },
      {
        id: 'existing_heating_kw',
        label: 'Existing Electric Heating kW (sum of the 12 monthly peaks)',
        unit: 'kW',
        type: 'number',
        default: 0,
        min: 0,
        max: 100000,
      },
      {
        id: 'pct_replaced',
        label: '% of Total Tons Being Replaced',
        unit: '%',
        type: 'number',
        default: 100,
        min: 1,
        max: 100,
      },
    ],
    outputs: [
      {
        id: 'new_cooling_kwh',
        label: 'New Annual Cooling kWh (all units replaced)',
        unit: 'kWh/yr',
        formula: 'sum over 4 load bins and 12 months of run hours x load x new kW/ton x the same calibration factor.',
      },
      {
        id: 'new_cooling_kw',
        label: 'New Cooling kW (all units replaced, sum of the 12 monthly peaks)',
        unit: 'kW',
        formula: 'sum over 12 months of the new peak kW x the same calibration factor.',
      },
      {
        id: 'cooling_kwh_saved',
        label: 'Annual Cooling kWh Saved',
        unit: 'kWh/yr',
        formula: 'sum over 4 load bins and 12 months of run hours x load x (existing kW/ton - new kW/ton) x calibration factor, x % replaced. Calibration factor = existing cooling kWh / sum of run hours x load x existing kW/ton.',
      },
      {
        id: 'cooling_kw_saved',
        label: 'Cooling kW Saved (sum of the 12 monthly peaks)',
        unit: 'kW',
        formula: 'sum over 12 months of (existing peak kW - new peak kW), the peak being the highest load bin with run hours in the month, x calibration factor, x % replaced.',
      },
      {
        id: 'heating_therms_saved',
        label: 'Annual Heating Gas Saved',
        unit: 'therms/yr',
        formula: 'existing_therms × pct_replaced × (1 − existing_eff / new_eff)',
      },
      {
        id: 'heating_kwh_saved',
        label: 'Annual Electric Heating kWh Saved',
        unit: 'kWh/yr',
        formula: 'existing electric heating kWh − the same model with the new efficiency (run hours x load / efficiency), x % replaced.',
      },
      {
        id: 'heating_kw_saved',
        label: 'Electric Heating kW Saved (sum of the 12 monthly peaks)',
        unit: 'kW',
        formula: 'sum over 12 months of (existing load / efficiency − new load / efficiency) at the highest load bin with run hours, x the calibration factor, x % replaced.',
      },
      {
        id: 'total_kwh_saved',
        label: 'Total Annual kWh Saved (cooling + electric heating)',
        unit: 'kWh/yr',
        formula: 'cooling kWh saved + electric heating kWh saved (workbook Savings Calculator T9).',
      },
      {
        id: 'total_kw_saved',
        label: 'Total kW Saved (cooling + electric heating)',
        unit: 'kW',
        formula: 'cooling kW saved + electric heating kW saved (workbook Savings Calculator T10).',
      },
    ],
    calculate(inp) {
      const cooling = rtuWorkbookCoolingModel(
        inp.existing_eer,
        inp.new_eer,
        inp.existing_cooling_kwh,
        inp.existing_cooling_kw,
        inp.pct_replaced / 100,
      );

      // Heating: gas to gas (Savings Calculator E100 = 2) and electric to electric (E100 = 1).
      // The workbook has no clamp: a worse new unit gives a negative saving.
      const fraction = inp.pct_replaced / 100;
      let heating_therms_saved = 0;
      let heating_kwh_saved = 0;
      let heating_kw_saved = 0;
      if (inp.heating_type === 'gas') {
        const efficiency = (value) => rtuWorkbookHeatingEfficiencies('gas', value / 100);
        heating_therms_saved = rtuWorkbookHeatingModel(
          'gas',
          efficiency(inp.existing_heat_eff),
          efficiency(inp.new_heat_eff),
          inp.existing_heating_therms,
          0,
          fraction,
        ).useSaved;
      } else if (inp.heating_type === 'electric') {
        const heating = rtuWorkbookHeatingModel(
          'electric',
          rtuWorkbookHeatingEfficiencies('electric', inp.existing_heat_eff / 100, inp.existing_heat_eff_low / 100),
          rtuWorkbookHeatingEfficiencies('electric', inp.new_heat_eff / 100, inp.new_heat_eff_low / 100),
          inp.existing_heating_kwh,
          inp.existing_heating_kw,
          fraction,
        );
        heating_kwh_saved = heating.useSaved;
        heating_kw_saved = heating.kwSaved;
      }

      return {
        new_cooling_kwh: Math.round(cooling.newCoolingKwh),
        new_cooling_kw: Math.round(cooling.newCoolingKw * 10) / 10,
        cooling_kwh_saved: Math.round(cooling.coolingKwhSaved),
        cooling_kw_saved: Math.round(cooling.coolingKwSaved * 10) / 10,
        heating_therms_saved: Math.round(heating_therms_saved),
        heating_kwh_saved: Math.round(heating_kwh_saved),
        heating_kw_saved: Math.round(heating_kw_saved * 10) / 10,
        total_kwh_saved: Math.round(cooling.coolingKwhSaved + heating_kwh_saved), // T9 = Q47 + Q145
        total_kw_saved: Math.round((cooling.coolingKwSaved + heating_kw_saved) * 10) / 10, // T10 = Q48 + Q144
      };
    },
  },

  /* ── 3. VFD SAVINGS ─────────────────────────────────── */
  vfd_savings: {
    id: 'vfd_savings',
    name: 'VFD Savings',
    category: 'Motors & Drives',
    description:
      'Adding a Variable Frequency Drive to a fan or pump motor. Savings come from the load factor with the VFD (the VFD workbook method), or from the affinity law (power scales with speed cubed) when chosen.',
    icon: '⚡',
    inputs: [
      { id: 'hp', label: 'Motor Horsepower', unit: 'HP', type: 'number', default: 15, min: 0.5, max: 1000 },
      { id: 'motor_eff', label: 'Motor Efficiency', unit: '%', type: 'number', default: 90, min: 60, max: 99 },
      {
        id: 'hours',
        label: 'Operating Hours per Year',
        unit: 'hr/yr',
        type: 'number',
        default: 2000,
        min: 100,
        max: 8760,
      },
      {
        id: 'load_before',
        label: 'Load Factor Before VFD',
        unit: '%',
        type: 'number',
        default: 100,
        min: 10,
        max: 100,
      },
      {
        id: 'load_after',
        label: 'Average Load Factor After VFD',
        unit: '%',
        type: 'number',
        default: 75,
        min: 10,
        max: 100,
      },
      {
        id: 'use_affinity',
        label: 'Use Affinity Law (cubic)?',
        unit: '',
        type: 'select',
        options: [
          { value: 'linear', label: 'No — Linear load factor (the VFD workbook method)' },
          { value: 'affinity', label: 'Yes — Affinity Law (power ∝ speed³, no minimum static pressure)' },
        ],
        default: 'linear', // 2026-12-04: the VFD workbook method (Matt: site calcs 1:1 with the calcs-folder workbooks)
      },
    ],
    outputs: [
      {
        id: 'baseline_kwh',
        label: 'Baseline Energy (before VFD)',
        unit: 'kWh/yr',
        formula: 'HP × ' + KW_PER_HP + ' × (load_before/100) × hours / (efficiency/100)',
      },
      {
        id: 'post_vfd_kwh',
        label: 'Post-VFD Energy',
        unit: 'kWh/yr',
        formula:
          'Affinity: baseline × (load_after/load_before)³  |  Linear: HP × ' + KW_PER_HP + ' × (load_after/100) × hours / (efficiency/100)',
      },
      { id: 'savings_kwh', label: 'Annual kWh Saved', unit: 'kWh/yr', formula: 'baseline_kWh − post_vfd_kWh' },
    ],
    calculate(inp) {
      const eff = inp.motor_eff / 100;

      // Baseline (always linear — motor is running at constant speed)
      const baseline_kwh = (hpToKw(inp.hp) * (inp.load_before / 100) * inp.hours) / eff;

      let post_vfd_kwh;
      if (inp.use_affinity === 'affinity') {
        // Affinity law: power ∝ speed³, speed ∝ flow/load
        const speed_ratio = inp.load_after / inp.load_before;
        post_vfd_kwh = baseline_kwh * fanPowerFraction(speed_ratio);
      } else {
        // Linear model (matches Excel template exactly)
        post_vfd_kwh = (hpToKw(inp.hp) * (inp.load_after / 100) * inp.hours) / eff;
      }

      const savings_kwh = baseline_kwh - post_vfd_kwh;

      return {
        baseline_kwh: Math.round(baseline_kwh),
        post_vfd_kwh: Math.round(post_vfd_kwh),
        savings_kwh: Math.round(savings_kwh),
      };
    },
  },

  /* ── 4. CHILLER REPLACEMENT ─────────────────────────── */
  chiller_replacement: {
    id: 'chiller_replacement',
    name: 'Chiller Replacement',
    category: 'HVAC Equipment',
    description:
      'Replace an existing chiller with a higher-efficiency model. Savings come from the reduction in kW/ton at part load, calculated using a linear load model consistent with the Chiller Calc template.',
    icon: '❄️',
    inputs: [
      { id: 'tonnage', label: 'Chiller Capacity', unit: 'tons', type: 'number', default: 200, min: 10, max: 5000 },
      {
        id: 'existing_kw_ton',
        label: 'Existing Efficiency',
        unit: 'kW/ton',
        type: 'number',
        default: 0.8,
        min: 0.3,
        max: 2.0,
      },
      {
        id: 'proposed_kw_ton',
        label: 'Proposed Efficiency',
        unit: 'kW/ton',
        type: 'number',
        default: 0.55,
        min: 0.2,
        max: 1.5,
      },
      {
        id: 'annual_hours',
        label: 'Annual Operating Hours',
        unit: 'hr/yr',
        type: 'number',
        default: 1800,
        min: 100,
        max: 8760,
      },
      {
        id: 'avg_load_pct',
        label: 'Average Load Factor',
        unit: '%',
        type: 'number',
        default: 70,
        min: 10,
        max: 100,
      },
    ],
    outputs: [
      {
        id: 'existing_kw_full',
        label: 'Existing Full-Load Power',
        unit: 'kW',
        formula: 'tonnage × existing_kW/ton',
      },
      {
        id: 'proposed_kw_full',
        label: 'Proposed Full-Load Power',
        unit: 'kW',
        formula: 'tonnage × proposed_kW/ton',
      },
      {
        id: 'savings_kwh',
        label: 'Annual Energy Savings',
        unit: 'kWh/yr',
        formula: '(existing_kW_full − proposed_kW_full) × avg_load_pct × annual_hours',
      },
      {
        id: 'peak_kw_savings',
        label: 'Peak Demand Reduction',
        unit: 'kW',
        formula: '(existing_kW_full − proposed_kW_full) × avg_load_pct',
      },
    ],
    calculate(inp) {
      const avgLoad = inp.avg_load_pct / 100;
      const existing_kw_full = inp.tonnage * inp.existing_kw_ton;
      const proposed_kw_full = inp.tonnage * inp.proposed_kw_ton;

      // Annual energy: full-load kW × average load fraction × hours
      const existing_kwh = existing_kw_full * avgLoad * inp.annual_hours;
      const proposed_kwh = proposed_kw_full * avgLoad * inp.annual_hours;
      const savings_kwh = Math.max(0, existing_kwh - proposed_kwh);

      // Peak demand savings at average load
      const peak_kw_savings = Math.max(0, existing_kw_full - proposed_kw_full) * avgLoad;

      return {
        existing_kw_full: Math.round(existing_kw_full * 10) / 10,
        proposed_kw_full: Math.round(proposed_kw_full * 10) / 10,
        savings_kwh: Math.round(savings_kwh),
        peak_kw_savings: Math.round(peak_kw_savings * 10) / 10,
      };
    },
  },

  /* ── 5. OUTDOOR AIR / ENERGY RECOVERY ───────────────── */
  // Equals the workbook "Outdoor Air Calc with Energy Recovery" (calcs folder), with the wheel effectiveness of the file
  // "Energy Recovery Wheel - Effectiveness Calcs" (ervWorkbookEffectiveness).
  oa_erw: {
    id: 'oa_erw',
    name: 'Outdoor Air / Energy Recovery',
    category: 'HVAC Controls',
    description:
      'Estimates the heating, cooling and fan energy of the outdoor air of an existing and a new system, for each of the 8,760 hours of a weather year (the Outdoor Air Calc with Energy Recovery workbook method). An energy recovery wheel changes the air state: its effectiveness comes from the air flows and the outdoor, supply and return air states. For no wheel, set the supply air state equal to the outdoor air state. Savings are the existing energy minus the new energy.',
    icon: '💨',
    inputs: [].concat(
      oaWorkbookSideInputs('existing', 'Existing', 5000, 1),
      oaWorkbookWheelInputs('existing', 'Existing', 4800, 0, 39),
      oaWorkbookKwPerTonInputs('existing', 'Existing'),
      oaWorkbookSideInputs('new', 'New', 5000, 1),
      oaWorkbookWheelInputs('new', 'New', 4800, 59, 30.4),
      oaWorkbookKwPerTonInputs('new', 'New'),
      [{ id: 'erw_derate', label: 'New Wheel: Reduction in Wheel Performance', unit: '%', type: 'number', default: 0, min: 0, max: 100 }],
      oaWorkbookBuildingInputs(),
      [{ id: 'fan_kw', label: 'Ventilation and Wheel Fan Power (same for existing and new)', unit: 'kW', type: 'number', default: 2, min: 0, max: 5000 }],
    ),
    outputs: [
      {
        id: 'existing_erw_winter_eff',
        label: 'Existing Wheel Winter Effectiveness',
        unit: '%',
        formula: 'OA CFM x (OA temperature - SA temperature) / (lower of OA and EA CFM x (OA temperature - RA temperature)). Zero when there is no outdoor air.',
      },
      {
        id: 'existing_erw_summer_eff',
        label: 'Existing Wheel Summer Effectiveness',
        unit: '%',
        formula: 'OA CFM x (OA enthalpy - SA enthalpy) / (lower of OA and EA CFM x (OA enthalpy - RA enthalpy)).',
      },
      {
        id: 'erw_winter_eff_derated',
        label: 'New Wheel Winter Effectiveness (after the reduction in performance)',
        unit: '%',
        formula: 'winter effectiveness x (1 - reduction in wheel performance)',
      },
      {
        id: 'erw_summer_eff_derated',
        label: 'New Wheel Summer Effectiveness (after the reduction in performance)',
        unit: '%',
        formula: 'summer effectiveness x (1 - reduction in wheel performance)',
      },
      {
        id: 'heating_savings_therms',
        label: 'Annual Heating Gas Savings',
        unit: 'therms/yr',
        formula: 'sum over the hours on of 1.08 x OA CFM x (heating setpoint - air temperature leaving the wheel) x ventilation fraction, in MBtu, / AFUE x 0.01, existing minus new. Air temperature leaving the wheel = outdoor temperature - effectiveness x lower CFM x (outdoor temperature - return temperature) / OA CFM. 0 when the heating source is electric.',
      },
      {
        id: 'heating_savings_kwh',
        label: 'Annual Heating Electric Savings',
        unit: 'kWh/yr',
        formula: 'the same heating load in MBtu / COP x 0.293, existing minus new. 0 when the heating source is gas.',
      },
      {
        id: 'cooling_savings_kwh',
        label: 'Annual Cooling Electric Savings',
        unit: 'kWh/yr',
        formula: 'sum over the hours on of 4.5 x OA CFM x |base enthalpy - enthalpy leaving the wheel| x ventilation fraction divided by 12,000, x kW per ton, existing minus new.',
      },
      {
        id: 'fan_kwh_saved',
        label: 'Annual Fan Savings',
        unit: 'kWh/yr',
        formula: 'hours on x fan kW, existing minus new. A side with no outdoor air has no fan hours.',
      },
    ],
    calculate(inp) {
      const building = oaWorkbookBuildingFromInputs(inp);
      const buildSide = (prefix, derateFraction) => {
        const oaCfm = inp[prefix + '_oa_cfm'];
        const eaCfm = inp[prefix + '_ea_cfm'];
        const winterRated = ervWorkbookEffectiveness(oaCfm, eaCfm, inp[prefix + '_oa_winter_temp'], inp[prefix + '_sa_winter_temp'], inp[prefix + '_ra_winter_temp']);
        const summerRated = ervWorkbookEffectiveness(oaCfm, eaCfm, inp[prefix + '_oa_summer_enthalpy'], inp[prefix + '_sa_summer_enthalpy'], inp[prefix + '_ra_summer_enthalpy']);
        return {
          oaCfm: oaCfm,
          dcvFraction: inp[prefix + '_dcv_fraction'],
          kwPerTon: oaWorkbookKwPerTonFromInputs(inp, prefix),
          wheel: {
            winterEffectiveness: winterRated * (1 - derateFraction),
            summerEffectiveness: summerRated * (1 - derateFraction),
            lowCfm: Math.min(oaCfm, eaCfm),
            returnTemp: inp[prefix + '_ra_winter_temp'],
            returnEnthalpy: inp[prefix + '_ra_summer_enthalpy'],
          },
        };
      };
      // "Wheel Info" I14 = H14 x (1 - J13), I24 = H24 x (1 - J13): the reduction applies to the new side only.
      const existingSide = buildSide('existing', 0);
      const newSide = buildSide('new', inp.erw_derate / 100);
      const saved = oaWorkbookSavedFields(oaWorkbookSavings(existingSide, newSide, building).saved);
      return {
        existing_erw_winter_eff: Math.round(existingSide.wheel.winterEffectiveness * 1000) / 10,
        existing_erw_summer_eff: Math.round(existingSide.wheel.summerEffectiveness * 1000) / 10,
        erw_winter_eff_derated: Math.round(newSide.wheel.winterEffectiveness * 1000) / 10,
        erw_summer_eff_derated: Math.round(newSide.wheel.summerEffectiveness * 1000) / 10,
        heating_savings_therms: saved.heating_therms,
        heating_savings_kwh: saved.heating_kwh,
        cooling_savings_kwh: saved.cooling_kwh,
        fan_kwh_saved: saved.fan_kwh,
      };
    },
  },

  /* ── 6. SOLAR PRODUCTION ────────────────────────────── */
  solar_production: {
    id: 'solar_production',
    name: 'Solar Production',
    category: 'Renewables',
    description:
      'Estimate annual production from a rooftop or ground-mounted solar array, with lifetime degradation. When added to the savings matrix, the months follow the production by month in the Solar calculator.',
    icon: '☀️',
    inputs: [
      {
        id: 'array_kw_dc',
        label: 'Array Size (DC)',
        unit: 'kW DC',
        type: 'number',
        default: 100,
        min: 1,
        max: 10000,
      },
      {
        id: 'production_ratio',
        label: 'Annual Production Ratio',
        unit: 'kWh/kW',
        type: 'number',
        default: 1350,
        min: 800,
        max: 1800,
      },
      {
        id: 'system_derate',
        label: 'System Derate Factor',
        unit: '%',
        type: 'number',
        default: 87,
        min: 70,
        max: 100,
      },
      {
        id: 'annual_degradation',
        label: 'Annual Panel Degradation',
        unit: '%/yr',
        type: 'number',
        default: 0.5,
        min: 0,
        max: 2,
      },

      {
        id: 'analysis_years',
        label: 'Analysis Period',
        unit: 'years',
        type: 'number',
        default: 25,
        min: 5,
        max: 40,
      },
    ],
    outputs: [
      {
        id: 'year1_kwh',
        label: 'Year 1 Production',
        unit: 'kWh/yr',
        formula: 'array_kW × production_ratio × (system_derate / 100)',
      },

      {
        id: 'lifetime_kwh',
        label: 'Lifetime Production',
        unit: 'kWh',
        formula: 'geometric series: year1_kWh × (1 − (1−degradation)^years) / degradation',
      },
    ],
    calculate(inp) {
      // Year-1 production: array_kW × kWh/kW_ratio × system_derate
      const year1_kwh = inp.array_kw_dc * inp.production_ratio * (inp.system_derate / 100);

      // Lifetime production with annual degradation (geometric series)
      const d = inp.annual_degradation / 100;
      const years = inp.analysis_years;
      const lifetime_kwh = d > 0 ? (year1_kwh * (1 - Math.pow(1 - d, years))) / d : year1_kwh * years;

      return {
        year1_kwh: Math.round(year1_kwh),
        lifetime_kwh: Math.round(lifetime_kwh),
      };
    },
  },

  /* ── 7. LIGHTING REPLACEMENT ────────────────────────── */
  lighting_replacement: {
    id: 'lighting_replacement',
    name: 'Lighting Replacement',
    category: 'Lighting',
    description:
      'Calculate savings from replacing existing fixtures with higher-efficiency LEDs. Includes energy savings, demand savings with coincidence factor, and optional occupancy sensor add-on. Formula basis: LSI Lighting Calc LxL sheet.',
    icon: '💡',
    inputs: [
      {
        id: 'existing_watts',
        label: 'Existing Fixture Wattage',
        unit: 'W/fixture',
        type: 'number',
        default: 64,
        min: 1,
        max: 2000,
      },
      {
        id: 'proposed_watts',
        label: 'Proposed LED Wattage',
        unit: 'W/fixture',
        type: 'number',
        default: 28,
        min: 1,
        max: 1000,
      },
      {
        id: 'quantity',
        label: 'Number of Fixtures',
        unit: 'fixtures',
        type: 'number',
        default: 100,
        min: 1,
        max: 100000,
      },
      {
        id: 'proposed_quantity',
        label: 'Number of Proposed Fixtures (0 = same as existing)',
        unit: 'fixtures',
        type: 'number',
        default: 0,
        min: 0,
        max: 100000,
      },
      {
        id: 'annual_hours',
        label: 'Annual Operating Hours',
        unit: 'hr/yr',
        type: 'number',
        default: 2200,
        min: 100,
        max: 8760,
      },

      {
        id: 'coincidence_factor',
        label: 'Peak Demand Coincidence Factor',
        unit: '%',
        type: 'number',
        default: 90,
        min: 0,
        max: 100,
      },
      {
        id: 'occ_sensor_savings_pct',
        label: 'Occupancy Sensor Savings (0 = none)',
        unit: '%',
        type: 'number',
        default: 0,
        min: 0,
        max: 100,
      },
    ],
    outputs: [
      {
        id: 'existing_kwh',
        label: 'Existing Annual Energy',
        unit: 'kWh/yr',
        formula: 'existing_W × quantity × hours / 1,000  [LxL: T4 = H4×I4×J4/1000]',
      },
      {
        id: 'proposed_kwh',
        label: 'Proposed Annual Energy',
        unit: 'kWh/yr',
        formula: 'proposed_W × proposed quantity × hours / 1,000  [LxL: U4 = L4×M4×J4/1000]',
      },
      {
        id: 'base_savings_kwh',
        label: 'Base Lighting Savings',
        unit: 'kWh/yr',
        formula: 'existing_kWh − proposed_kWh  [LxL: V4 = T4−U4]',
      },
      {
        id: 'sensor_savings_kwh',
        label: 'Occupancy Sensor Savings',
        unit: 'kWh/yr',
        formula: 'proposed_kWh × occ_sensor_pct, 0 when there is no sensor  [LxL: X4 = IF(O4="-",0,W4×U4)]',
      },
      {
        id: 'total_savings_kwh',
        label: 'Total Energy Savings',
        unit: 'kWh/yr',
        formula: 'base_savings + sensor_savings',
      },
      {
        id: 'demand_savings_kw',
        label: 'Peak Demand Reduction',
        unit: 'kW',
        formula: '(existing_W × quantity − proposed_W × proposed quantity) / 1,000 × coincidence_factor  [LxL: S4 = Q4−R4]',
      },
    ],
    calculate(inp) {
      // One owner of the row math: lightingWorkbookRow (LxL T:X and Q:S). No clamp, as in the workbook.
      const row = lightingWorkbookRow(
        inp.existing_watts,
        inp.proposed_watts,
        inp.quantity,
        inp.proposed_quantity,
        inp.annual_hours,
        inp.coincidence_factor / 100,
        inp.occ_sensor_savings_pct / 100
      );
      return {
        existing_kwh: Math.round(row.existingKwh),
        proposed_kwh: Math.round(row.proposedKwh),
        base_savings_kwh: Math.round(row.baseSavingsKwh),
        sensor_savings_kwh: Math.round(row.sensorSavingsKwh),
        total_savings_kwh: Math.round(row.totalSavingsKwh),
        demand_savings_kw: Math.round(row.demandSavingsKw * 10) / 10,
      };
    },
  },

  /* ── 8. OCCUPANCY SENSORS ───────────────────────────── */
  occupancy_sensors: {
    id: 'occupancy_sensors',
    name: 'Occupancy Sensors',
    category: 'Lighting',
    description:
      'Estimate lighting savings from occupancy/vacancy sensor controls. Vacancy percentages by space type follow ComEd/Evergy TRM and ASHRAE 90.1 defaults. Applies a control effectiveness factor (default 85%) to account for sensor dead zones and re-triggering.',
    icon: '👁️',
    inputs: [
      {
        id: 'space_type',
        label: 'Space Type (for vacancy % default)',
        unit: '',
        type: 'select',
        options: [
          { value: 'classroom', label: 'Classroom / Lecture Room (25–35%)' },
          { value: 'office_priv', label: 'Private Office (30–40%)' },
          { value: 'office_open', label: 'Open Office (20–25%)' },
          { value: 'conference', label: 'Conference Room (50–70%)' },
          { value: 'restroom', label: 'Restroom (60–80%)' },
          { value: 'corridor', label: 'Corridor / Hallway (30–50%)' },
          { value: 'storage', label: 'Storage Room (80–90%)' },
          { value: 'gym', label: 'Gymnasium / Large Space (20–35%)' },
        ],
        default: 'classroom',
      },
      {
        id: 'fixture_watts',
        label: 'Watts per Fixture',
        unit: 'W',
        type: 'number',
        default: 32,
        min: 1,
        max: 2000,
      },
      {
        id: 'fixtures_per_space',
        label: 'Fixtures per Space',
        unit: 'fixtures',
        type: 'number',
        default: 8,
        min: 1,
        max: 200,
      },
      {
        id: 'qty_spaces',
        label: 'Number of Spaces',
        unit: 'spaces',
        type: 'number',
        default: 20,
        min: 1,
        max: 1000,
      },
      {
        id: 'scheduled_hours',
        label: 'Scheduled Operating Hours',
        unit: 'hr/yr',
        type: 'number',
        default: 2200,
        min: 100,
        max: 8760,
      },
      {
        id: 'control_factor',
        label: 'Control Effectiveness Factor',
        unit: '%',
        type: 'number',
        default: 85,
        min: 50,
        max: 100,
      },
    ],
    outputs: [
      {
        id: 'vacancy_pct_used',
        label: 'Vacancy % Applied (TRM midpoint)',
        unit: '%',
        formula: 'TRM table lookup by space type — midpoint of reported range',
      },
      {
        id: 'total_kw',
        label: 'Total Controlled Load',
        unit: 'kW',
        formula: 'fixture_W × fixtures/space × spaces / 1,000',
      },
      {
        id: 'vacancy_hours',
        label: 'Annual Vacancy Hours',
        unit: 'hr/yr',
        formula: 'scheduled_hours × vacancy_pct',
      },
      {
        id: 'savings_kwh',
        label: 'Annual Energy Savings',
        unit: 'kWh/yr',
        formula: 'total_kW × vacancy_hours × control_factor',
      },
      {
        id: 'demand_savings_kw',
        label: 'Peak Demand Reduction',
        unit: 'kW',
        formula: 'total_kW × vacancy_pct × control_factor × 0.50 coincidence',
      },
    ],
    // TRM vacancy % midpoints by space type
    // Source: missing-ecm-research-2026-05-16.md §ECM2 Table 1 (ComEd/Utility E TRM)
    _vacancy: {
      classroom: 0.3,
      office_priv: 0.35,
      office_open: 0.225,
      conference: 0.6,
      restroom: 0.7,
      corridor: 0.4,
      storage: 0.85,
      gym: 0.275,
    },
    calculate(inp) {
      const vacancy_pct = this._vacancy[inp.space_type] || 0.3;
      const total_kw = (inp.fixture_watts * inp.fixtures_per_space * inp.qty_spaces) / 1000;
      const vacancy_hours = inp.scheduled_hours * vacancy_pct;
      const control_factor = inp.control_factor / 100;

      // Energy savings: total_kW × vacancy_hours × control_factor
      // Source: missing-ecm-research-2026-05-16.md §ECM2
      const savings_kwh = total_kw * vacancy_hours * control_factor;

      // Demand savings: 50% coincidence factor — sensors reduce peak only partially
      // (lights cycle on/off based on motion, not all off simultaneously at peak)
      const demand_savings_kw = total_kw * vacancy_pct * control_factor * 0.5;

      return {
        vacancy_pct_used: Math.round(vacancy_pct * 100),
        total_kw: Math.round(total_kw * 10) / 10,
        vacancy_hours: Math.round(vacancy_hours),
        savings_kwh: Math.round(savings_kwh),
        demand_savings_kw: Math.round(demand_savings_kw * 10) / 10,
      };
    },
  },

  /* ── 9. PUMP VFD INSTALLATION ───────────────────────── */
  pump_vfd: {
    id: 'pump_vfd',
    name: 'Pump VFD Installation',
    category: 'Pumps',
    description:
      'Calculates energy savings from adding a variable frequency drive to a constant-speed pump. Uses the pump affinity law: power scales with the cube of speed ratio. BHP = (GPM × head_ft) / (3960 × pump_eff). Applicable to hot water, chilled water, condenser water, and domestic booster pumps.',
    icon: '💧',
    inputs: [
      { id: 'gpm', label: 'Design Flow Rate', unit: 'GPM', type: 'number', default: 200, min: 1, max: 50000 },
      { id: 'head_ft', label: 'System Head', unit: 'ft w.g.', type: 'number', default: 60, min: 1, max: 500 },
      { id: 'pump_eff', label: 'Pump Efficiency', unit: '%', type: 'number', default: 72, min: 30, max: 92 },
      { id: 'motor_eff', label: 'Motor Efficiency', unit: '%', type: 'number', default: 91, min: 70, max: 97 },
      {
        id: 'avg_speed_ratio',
        label: 'Average Speed Ratio After VFD',
        unit: '0–1',
        type: 'number',
        default: 0.7,
        min: 0.2,
        max: 0.99,
      },
      {
        id: 'op_hours',
        label: 'Annual Operating Hours',
        unit: 'hr/yr',
        type: 'number',
        default: 1800,
        min: 100,
        max: 8760,
      },
    ],
    outputs: [
      {
        id: 'bhp_design',
        label: 'Design BHP',
        unit: 'BHP',
        formula: 'BHP = (GPM × head_ft) / (3960 × pump_eff)  [pump affinity law — 3960 is unit constant for GPM/ft/HP]',
      },
      { id: 'kw_design', label: 'Design kW', unit: 'kW', formula: 'kW = BHP × ' + KW_PER_HP + ' / motor_eff' },
      {
        id: 'kwh_existing',
        label: 'Existing Annual Energy',
        unit: 'kWh/yr',
        formula: 'kWh = kW_design × op_hours  (constant speed — pump runs at full power)',
      },
      {
        id: 'kwh_new',
        label: 'New Annual Energy (VFD)',
        unit: 'kWh/yr',
        formula: 'kWh = kW_design × avg_speed_ratio³ × op_hours  (cube law: power ∝ speed³)',
      },
      { id: 'savings_kwh', label: 'Annual kWh Savings', unit: 'kWh/yr', formula: 'savings = kwh_existing − kwh_new' },
    ],
    calculate(inp) {
      const r = pumpVfdEnergySaved({
        gpm: inp.gpm,
        head_ft: inp.head_ft,
        pump_eff: inp.pump_eff / 100,
        motor_eff: inp.motor_eff / 100,
        avg_speed_ratio: inp.avg_speed_ratio,
        op_hours: inp.op_hours,
      });
      return {
        bhp_design: Math.round(r.bhp_design * 100) / 100,
        kw_design: Math.round(r.kw_design * 100) / 100,
        kwh_existing: Math.round(r.kwh_existing),
        kwh_new: Math.round(r.kwh_new),
        savings_kwh: Math.round(r.savings_kwh),
      };
    },
  },

  /* ── 10. PREMIUM EFFICIENCY MOTOR ───────────────────── */
  motor_premium: {
    id: 'motor_premium',
    name: 'Premium Efficiency Motor',
    category: 'Motors & Drives',
    description:
      'Calculates energy savings from replacing a standard-efficiency motor with a NEMA Premium (IE3) motor. Savings formula: HP × ' + KW_PER_HP + ' × load_factor × hours × (1/eff_old − 1/eff_new).',
    icon: '⚙️',
    inputs: [
      { id: 'hp', label: 'Motor Horsepower', unit: 'HP', type: 'number', default: 20, min: 0.5, max: 1000 },
      {
        id: 'load_factor',
        label: 'Load Factor (fraction of nameplate HP)',
        unit: '0–1',
        type: 'number',
        default: 0.85,
        min: 0.1,
        max: 1.0,
      },
      { id: 'eff_old', label: 'Existing Motor Efficiency', unit: '%', type: 'number', default: 91.0, min: 60, max: 97 },
      {
        id: 'eff_new',
        label: 'NEMA Premium Motor Efficiency',
        unit: '%',
        type: 'number',
        default: 93.0,
        min: 70,
        max: 99,
      },
      {
        id: 'op_hours',
        label: 'Annual Operating Hours',
        unit: 'hr/yr',
        type: 'number',
        default: 4380,
        min: 100,
        max: 8760,
      },
    ],
    outputs: [
      { id: 'shaft_hp', label: 'Shaft HP', unit: 'HP', formula: 'shaft_hp = nameplate_HP × load_factor' },
      { id: 'kw_old', label: 'Existing Motor kW', unit: 'kW', formula: 'kW = shaft_hp × ' + KW_PER_HP + ' / eff_old' },
      { id: 'kw_new', label: 'New Motor kW', unit: 'kW', formula: 'kW = shaft_hp × ' + KW_PER_HP + ' / eff_new' },
      {
        id: 'savings_kwh',
        label: 'Annual kWh Savings',
        unit: 'kWh/yr',
        formula: '(kW_old − kW_new) × op_hours  — same shaft load, fewer input watts',
      },
    ],
    calculate(inp) {
      const eo = inp.eff_old / 100;
      const en = inp.eff_new / 100;
      const shaft_hp = inp.hp * inp.load_factor;
      const kw_old = hpToKw(shaft_hp, eo);
      const kw_new = hpToKw(shaft_hp, en);
      const savings_kwh = (kw_old - kw_new) * inp.op_hours;
      return {
        shaft_hp: Math.round(shaft_hp * 100) / 100,
        kw_old: Math.round(kw_old * 1000) / 1000,
        kw_new: Math.round(kw_new * 1000) / 1000,
        savings_kwh: Math.round(savings_kwh),
      };
    },
  },

  /* ── 11. DEMAND CONTROLLED VENTILATION (DCV) ─────────── */
  // Equals the workbook "Outdoor Air Calc - New Units with DCV" (calcs folder). The Service Proposal room CO2 estimate and the air handler CO2 measure
  // run the same hourly model through dcvHourlySavings (above), on a city typical year in bins.
  dcv: {
    id: 'dcv',
    name: 'Demand Controlled Ventilation',
    category: 'HVAC Controls',
    description:
      'Estimates heating, cooling and fan savings from demand controlled ventilation. The outdoor air flow is multiplied by the ventilation fraction (1 = full flow, less than 1 = reduced by CO2 or occupancy control). The calculator finds the load of the outdoor air for each of the 8,760 hours of a weather year and the fan hours (the Outdoor Air Calc with DCV workbook method). Savings are the existing energy minus the new energy.',
    icon: '🌬️',
    inputs: [].concat(
      oaWorkbookSideInputs('existing', 'Existing', 10000, 1),
      oaWorkbookKwPerTonInputs('existing', 'Existing'),
      oaWorkbookSideInputs('new', 'New', 10000, 0.7),
      oaWorkbookKwPerTonInputs('new', 'New'),
      oaWorkbookBuildingInputs(),
      [{ id: 'fan_kw', label: 'Ventilation Fan Power (same for existing and new)', unit: 'kW', type: 'number', default: 2, min: 0, max: 5000 }],
    ),
    outputs: [
      {
        id: 'oa_reduction_pct',
        label: 'Outside Air Reduction',
        unit: '%',
        formula: '(1 - new outdoor air CFM x new ventilation fraction / (existing outdoor air CFM x existing ventilation fraction)) x 100',
      },
      {
        id: 'cfm_saved',
        label: 'Outside Air Flow Reduced (cubic feet per minute)',
        unit: 'CFM',
        formula: 'existing outdoor air CFM x existing ventilation fraction - new outdoor air CFM x new ventilation fraction',
      },
      {
        id: 'therms_saved',
        label: 'Heating Therms Saved',
        unit: 'therms/yr',
        formula: 'sum over the hours on of 1.08 x CFM x (heating setpoint - outdoor temperature) x ventilation fraction, in MBtu, / AFUE x 0.01, existing minus new. 0 when the heating source is electric.',
      },
      {
        id: 'heating_kwh_saved',
        label: 'Electric Heating kWh Saved',
        unit: 'kWh/yr',
        formula: 'the same heating load in MBtu / COP x 0.293, existing minus new. 0 when the heating source is gas.',
      },
      {
        id: 'cool_kwh_saved',
        label: 'Cooling kWh Saved',
        unit: 'kWh/yr',
        formula: 'sum over the hours on of 4.5 x CFM x |base enthalpy - enthalpy| x ventilation fraction divided by 12,000, x kW per ton, existing minus new.',
      },
      {
        id: 'fan_kwh_saved',
        label: 'Fan kWh Saved',
        unit: 'kWh/yr',
        formula: 'hours on x fan kW, existing minus new. A side with no outdoor air has no fan hours.',
      },
    ],
    calculate(inp) {
      const building = oaWorkbookBuildingFromInputs(inp);
      const existingSide = { oaCfm: inp.existing_oa_cfm, dcvFraction: inp.existing_dcv_fraction, kwPerTon: oaWorkbookKwPerTonFromInputs(inp, 'existing'), wheel: null };
      const newSide = { oaCfm: inp.new_oa_cfm, dcvFraction: inp.new_dcv_fraction, kwPerTon: oaWorkbookKwPerTonFromInputs(inp, 'new'), wheel: null };
      const saved = oaWorkbookSavedFields(oaWorkbookSavings(existingSide, newSide, building).saved);
      const existingFlow = inp.existing_oa_cfm * inp.existing_dcv_fraction;
      const newFlow = inp.new_oa_cfm * inp.new_dcv_fraction;
      return {
        oa_reduction_pct: existingFlow > 0 ? Math.round((1 - newFlow / existingFlow) * 1000) / 10 : 0,
        cfm_saved: Math.round(existingFlow - newFlow),
        therms_saved: saved.heating_therms,
        heating_kwh_saved: saved.heating_kwh,
        cool_kwh_saved: saved.cooling_kwh,
        fan_kwh_saved: saved.fan_kwh,
      };
    },
  },

  /* ── 12. VAV REHEAT OPTIMIZATION ────────────────────── */
  vav_reheat: {
    id: 'vav_reheat',
    name: 'VAV Reheat Optimization',
    category: 'HVAC Controls',
    description:
      'Estimates savings from reducing simultaneous heating and cooling in VAV systems via two measures: (1) Supply Air Temperature (SAT) reset — raise SAT during mild weather so reheat zones need less heat while the AHU cools less air; (2) Minimum airflow setpoint reduction — per ASHRAE 36.',
    icon: '🔁',
    inputs: [
      {
        id: 'system_cfm',
        label: 'Total System (Cubic Feet per Minute)',
        unit: 'CFM',
        type: 'number',
        default: 20000,
        min: 500,
        max: 500000,
      },
      {
        id: 'pct_zones_heat',
        label: '% Zones in Simultaneous Reheat',
        unit: '%',
        type: 'number',
        default: 40,
        min: 5,
        max: 100,
      },
      {
        id: 'avg_dt_reheat',
        label: 'Average Reheat Reduction from Supply Air Temperature Reset',
        unit: '°F',
        type: 'number',
        default: 8,
        min: 1,
        max: 20,
      },
      {
        id: 'season_hours',
        label: 'Simultaneous H/C Hours per Year',
        unit: 'hr/yr',
        type: 'number',
        default: 1000,
        min: 0,
        max: 3000,
      },
      {
        id: 'reheat_type',
        label: 'Reheat Energy Source',
        unit: '',
        type: 'select',
        options: [
          { value: 'gas', label: 'Gas hot water reheat' },
          { value: 'electric', label: 'Electric resistance reheat' },
        ],
        default: 'gas',
      },
      {
        id: 'boiler_afue',
        label: 'Boiler Efficiency (Annual Fuel Utilization Efficiency, gas reheat only)',
        help: 'AFUE — Annual Fuel Utilization Efficiency. How much of the fuel burned becomes useful heat. Older boilers: 70–80%. Modern high-efficiency: 85–95%.',
        unit: '%',
        type: 'number',
        default: 82,
        min: 60,
        max: 99,
      },
      {
        id: 'cooling_cop',
        label: 'Cooling System Coefficient of Performance',
        help: 'COP — Coefficient of Performance. How efficiently the cooling system converts electricity into cooling. Higher = more efficient. Typical range: 3–5.',
        unit: 'COP',
        type: 'number',
        default: 3.5,
        min: 1,
        max: 8,
      },

      {
        id: 'min_flow_old',
        label: 'Current Min Airflow Setpoint',
        unit: '%',
        type: 'number',
        default: 35,
        min: 0,
        max: 100,
      },
      {
        id: 'min_flow_new',
        label: 'Proposed Min Airflow Setpoint',
        unit: '%',
        type: 'number',
        default: 15,
        min: 0,
        max: 100,
      },
      {
        id: 'fan_kw_design',
        label: 'Fan Motor kW at Design (Cubic Feet per Minute)',
        unit: 'kW',
        type: 'number',
        default: 15,
        min: 0.5,
        max: 1000,
      },
      {
        id: 'unocc_hours',
        label: 'Unoccupied Hours per Year',
        unit: 'hr/yr',
        type: 'number',
        default: 2000,
        min: 0,
        max: 5000,
      },
    ],
    outputs: [
      {
        id: 'reheat_saved_qty',
        label: 'Reheat Savings (therms or kWh)',
        unit: 'therms or kWh/yr',
        formula: '1.08 × (system_cfm × pct_zones) × avg_dT × season_hours → ÷ (' + THERM_LABEL + '×AFUE) gas, ÷ ' + KWH_LABEL + ' electric',
      },

      {
        id: 'cool_kwh_saved',
        label: 'Cooling kWh Saved (Supply Air Temperature Reset)',
        unit: 'kWh/yr',
        formula: 'msSatResetCoolingDefault (computations/measure-savings.js): sum over the typical-year bins of 1.08 × average cfm × (coil load at the old supply air − at the reset supply air) × hours / (COP × ' + KWH_LABEL + ')',
        assumption:
          'Assumption, not measured: typical-year weather in the default occupied window; average airflow, supply air now and the reset limits are the stated defaults of the Service Proposal estimate (the same function). Not measured.',
      },
      {
        id: 'fan_kwh_saved',
        label: 'Fan kWh Saved (min flow)',
        unit: 'kWh/yr',
        formula: 'fan_kW × (min_old_ratio³ − min_new_ratio³) × unocc_hours  — cube law on airflow fraction',
      },
    ],
    calculate(inp) {
      const pct = inp.pct_zones_heat / 100;
      const afue = inp.boiler_afue / 100;
      const mfOld = inp.min_flow_old / 100;
      const mfNew = inp.min_flow_new / 100;
      const isElec = inp.reheat_type === 'electric';
      const zones_cfm = inp.system_cfm * pct;
      const reheat_saved_qty = Math.round(
        reheatEnergySaved({ cfm: zones_cfm, dT: inp.avg_dt_reheat, hours: inp.season_hours, electric: isElec, afue: afue }).qty,
      );
      // The cooling part is the supply air temperature reset of the Service Proposal: one function, one set of stated defaults.
      const cool_kwh_saved = Math.round(msSatResetCoolingDefault(inp.system_cfm, inp.cooling_cop).kwh);
      const fan_kwh_saved = Math.round(
        vavMinFlowFanSaved({ fan_kw_design: inp.fan_kw_design, min_flow_old: mfOld, min_flow_new: mfNew, hours: inp.unocc_hours }),
      );
      return {
        reheat_saved_qty: reheat_saved_qty,
        cool_kwh_saved: cool_kwh_saved,
        fan_kwh_saved: fan_kwh_saved,
      };
    },
  },

  /* ── 13. HOT WATER BOILER REPLACEMENT ───────────────── */
  boiler_replacement: {
    id: 'boiler_replacement',
    name: 'Hot Water Boiler Replacement',
    category: 'HVAC Equipment',
    description:
      'Calculates gas savings from replacing an aging hot water boiler with a high-efficiency condensing unit. Uses HDD-based annual load: peak_load × HDD × 24 / design_ΔT. Includes standby loss adjustment for cast iron boilers (+10%) vs. standard (+3%).',
    icon: '🔥',
    inputs: [
      {
        id: 'boiler_cap_btuh',
        label: 'Existing Boiler Input Capacity',
        unit: 'Btu/hr',
        type: 'number',
        default: 1000000,
        min: 10000,
        max: 50000000,
      },
      {
        id: 'eff_old',
        label: 'Existing Boiler Efficiency (Annual Fuel Utilization Efficiency)',
        help: 'AFUE — Annual Fuel Utilization Efficiency. The percentage of fuel burned that becomes useful heat. Typical old boilers: 70–80%.',
        unit: '%',
        type: 'number',
        default: 78,
        min: 60,
        max: 99,
      },
      {
        id: 'eff_new',
        label: 'New Boiler Efficiency (Annual Fuel Utilization Efficiency)',
        help: 'AFUE — Annual Fuel Utilization Efficiency. Modern condensing boilers typically achieve 90–97% AFUE.',
        unit: '%',
        type: 'number',
        default: 95,
        min: 60,
        max: 99,
      },
      {
        id: 'hdd',
        label: 'Annual Heating Degree Days',
        unit: 'HDD',
        type: 'number',
        default: 5000,
        min: 500,
        max: 12000,
      },
      {
        id: 'design_delta_t',
        label: 'Design ΔT (indoor − outdoor)',
        help: 'ΔT — Delta-T, the design temperature difference between indoors and outdoors at peak heating conditions. Used to size the boiler load.',
        unit: '°F',
        type: 'number',
        default: 75,
        min: 30,
        max: 120,
      },
      {
        id: 'oversize_factor',
        label: 'Boiler Oversizing Factor',
        unit: '0–1',
        type: 'number',
        default: 0.85,
        min: 0.5,
        max: 1.0,
      },
      {
        id: 'boiler_type',
        label: 'Existing Boiler Type',
        unit: '',
        type: 'select',
        options: [
          { value: 'cast_iron', label: 'Cast iron / pre-1990 (+10% standby loss adjustment)' },
          { value: 'standard', label: 'Standard gas boiler (+3% standby adjustment)' },
        ],
        default: 'cast_iron',
      },
    ],
    outputs: [
      {
        id: 'annual_heating_mmbtu',
        label: 'Annual Heating Load',
        unit: 'MMBtu/yr',
        formula: 'peak_load × HDD × 24 / design_ΔT  (peak = boiler_cap × oversize_factor)',
      },
      {
        id: 'existing_therms',
        label: 'Existing Therms/Year',
        unit: 'therms/yr',
        formula: 'annual_heating_MMBtu × 10 / eff_old',
        assumption:
          'Assumption not yet checked by an engineer: the boiler capacity you enter is used as the heating load, and that load is then divided by the boiler efficiency.',
      },
      { id: 'new_therms', label: 'New Therms/Year', unit: 'therms/yr', formula: 'annual_heating_MMBtu × 10 / eff_new' },
      {
        id: 'pct_savings',
        label: 'Efficiency Improvement',
        unit: '%',
        formula: '1 − eff_old/eff_new  (before standby adjustment)',
      },
      {
        id: 'therms_saved',
        label: 'Total Therms Saved/Year',
        unit: 'therms/yr',
        formula: '(existing − new) × (1 + standby_factor)  — cast iron: +10%, standard: +3%',
      },
    ],
    calculate(inp) {
      const eo = inp.eff_old / 100;
      const en = inp.eff_new / 100;
      const isCastIron = inp.boiler_type === 'cast_iron';
      const standby_factor = isCastIron ? 0.1 : 0.03;
      const peak_load_btu_hr = inp.boiler_cap_btuh * inp.oversize_factor;
      const annual_heating_btu = (peak_load_btu_hr * inp.hdd * 24) / inp.design_delta_t;
      const annual_heating_mmbtu = Math.round(annual_heating_btu / 1e6);
      const existing_therms = annual_heating_btu / (BTU_PER_THERM * eo);
      const new_therms = annual_heating_btu / (BTU_PER_THERM * en);
      const therms_saved_base = existing_therms - new_therms;
      const therms_saved = therms_saved_base * (1 + standby_factor);
      const pct_savings = Math.round((1 - eo / en) * 1000) / 10;
      return {
        annual_heating_mmbtu: annual_heating_mmbtu,
        existing_therms: Math.round(existing_therms),
        new_therms: Math.round(new_therms),
        pct_savings: pct_savings,
        therms_saved: Math.round(therms_saved),
      };
    },
  },

  /* ── 13b. GAS DOMESTIC WATER HEATER REPLACEMENT ─────── */
  // Equals the calcs-folder workbook "Gas Domestic Water Heater Replacements" (waterHeaterWorkbookModel above).
  water_heater_replacement: {
    id: 'water_heater_replacement',
    name: 'Gas Domestic Water Heater Replacement',
    category: 'HVAC Equipment',
    description:
      'Calculates gas savings from replacing gas domestic water heaters with higher efficiency units. Each month of existing gas use is split over four hot water supply temperatures by the hours of the location in the outdoor temperature bins (180 F in the coldest bins, 110 F in the warmest). New gas use = existing gas use x existing efficiency / new efficiency at each temperature. Same method as the ECM #72 Gas Domestic Water Heater Replacements workbook.',
    icon: '🚿',
    inputs: [
      ...ecmMonthlyInputs('therms', 'Existing Gas Use', 'therms', 0, 0, 10000000),
      {
        id: 'location',
        label: 'Weather Location (outdoor temperature hours)',
        unit: '',
        type: 'select',
        options: WATER_HEATER_LOCATIONS.map((name, i) => ({ value: String(i + 1), label: name })),
        default: '7',
      },
      { id: 'first_bin_180', label: 'First Outdoor Temperature Bin at 180°F Supply (bin 1 = 65°F, each bin 2°F colder, bin 37 = -7°F)', unit: 'bin', type: 'number', default: 37, min: 1, max: 37 },
      { id: 'first_bin_155', label: 'First Outdoor Temperature Bin at 155°F Supply', unit: 'bin', type: 'number', default: 35, min: 1, max: 37 },
      { id: 'first_bin_130', label: 'First Outdoor Temperature Bin at 130°F Supply (warmer bins run at 110°F)', unit: 'bin', type: 'number', default: 33, min: 1, max: 37 },
      { id: 'eff_old_180', label: 'Existing Efficiency at 180°F Supply', unit: '%', type: 'number', default: 90, min: 30, max: 120 },
      { id: 'eff_old_155', label: 'Existing Efficiency at 155°F Supply', unit: '%', type: 'number', default: 90, min: 30, max: 120 },
      { id: 'eff_old_130', label: 'Existing Efficiency at 130°F Supply', unit: '%', type: 'number', default: 90, min: 30, max: 120 },
      { id: 'eff_old_110', label: 'Existing Efficiency at 110°F Supply', unit: '%', type: 'number', default: 90, min: 30, max: 120 },
      { id: 'eff_new_180', label: 'New Efficiency at 180°F Supply', unit: '%', type: 'number', default: 98, min: 30, max: 120 },
      { id: 'eff_new_155', label: 'New Efficiency at 155°F Supply', unit: '%', type: 'number', default: 98, min: 30, max: 120 },
      { id: 'eff_new_130', label: 'New Efficiency at 130°F Supply', unit: '%', type: 'number', default: 98, min: 30, max: 120 },
      { id: 'eff_new_110', label: 'New Efficiency at 110°F Supply', unit: '%', type: 'number', default: 98, min: 30, max: 120 },
    ],
    outputs: [
      { id: 'existing_therms', label: 'Existing Gas Use', unit: 'therms/yr', formula: 'sum of the 12 months of existing gas use (Savings Calculator!O9)' },
      { id: 'new_therms', label: 'New Gas Use', unit: 'therms/yr', formula: 'month gas × (hours at each supply temperature ÷ month hours) × existing efficiency ÷ new efficiency, summed over temperatures and months' },
      { id: 'therms_saved', label: 'Gas Saved', unit: 'therms/yr', formula: 'existing gas use − new gas use (Savings Calculator!O38 in therms)' },
      { id: 'existing_kbtu', label: 'Existing Gas Use (thousand Btu)', unit: 'kBtu/yr', formula: 'existing therms × ' + THERM_LABEL + ' ÷ 1,000 (Savings Calculator!O24)' },
      { id: 'new_kbtu', label: 'New Gas Use (thousand Btu)', unit: 'kBtu/yr', formula: 'new therms × ' + THERM_LABEL + ' ÷ 1,000 (Savings Calculator!O25)' },
      { id: 'pct_savings', label: 'Gas Savings', unit: '%', formula: '(existing − new) ÷ existing (Savings Calculator!P25)' },
    ],
    calculate(inp) {
      const model = waterHeaterWorkbookModel({
        monthlyTherms: ecmMonthlyValues(inp, 'therms'),
        locationIndex: parseInt(inp.location, 10),
        firstBin180: inp.first_bin_180,
        firstBin155: inp.first_bin_155,
        firstBin130: inp.first_bin_130,
        effExisting: [inp.eff_old_180 / 100, inp.eff_old_155 / 100, inp.eff_old_130 / 100, inp.eff_old_110 / 100],
        effNew: [inp.eff_new_180 / 100, inp.eff_new_155 / 100, inp.eff_new_130 / 100, inp.eff_new_110 / 100],
      });
      const savedTherms = model.annualExisting - model.annualNew;
      return {
        existing_therms: Math.round(model.annualExisting),
        new_therms: Math.round(model.annualNew),
        therms_saved: Math.round(savedTherms),
        existing_kbtu: Math.round(model.annualExisting * KBTU_PER_THERM),
        new_kbtu: Math.round(model.annualNew * KBTU_PER_THERM),
        pct_savings: model.annualExisting === 0 ? 0 : Math.round((savedTherms / model.annualExisting) * 1000) / 10,
      };
    },
  },

  /* ── 13c. ELECTRIC UNIT HEATER REPLACEMENT ──────────── */
  // Equals the calcs-folder workbook "ECM #80 Install New Electric Unit Heaters" (unitHeaterWorkbookModel above).
  unit_heater_replacement: {
    id: 'unit_heater_replacement',
    name: 'Electric Unit Heater Replacement',
    category: 'HVAC Equipment',
    description:
      'Calculates electric savings from replacing electric heating units with new units and from added electric heaters. For each month: new kW of a replaced unit = existing kW x a typed fraction; new kWh = new kW x new run hours (typed, or the existing run hours = existing kWh / existing kW when 0 is typed); an added heater = its kW x the existing run hours of the unit with the same number. Savings = existing - new. Same method as the ECM #80 Install New Electric Unit Heaters workbook.',
    icon: '♨️',
    inputs: [
      ...ecmMonthlyInputs('old1_kw', 'Existing Unit 1 Demand', 'kW', 0, 0, 100000),
      ...ecmMonthlyInputs('old1_kwh', 'Existing Unit 1 Energy', 'kWh', 0, 0, 100000000),
      ...ecmMonthlyInputs('old2_kw', 'Existing Unit 2 Demand', 'kW', 0, 0, 100000),
      ...ecmMonthlyInputs('old2_kwh', 'Existing Unit 2 Energy', 'kWh', 0, 0, 100000000),
      ...ecmMonthlyInputs('new_kw_pct', 'New Demand of the Replaced Units as a Share of Existing Demand', '%', 100, 0, 1000),
      ...ecmMonthlyInputs('new_hours', 'New Run Hours of the Replaced Units (0 = same as the existing run hours)', 'hours', 0, 0, 744),
      ...ecmMonthlyInputs('add1_kw', 'Added Heater 1 Demand (runs the hours of existing unit 1)', 'kW', 0, 0, 100000),
      ...ecmMonthlyInputs('add2_kw', 'Added Heater 2 Demand (runs the hours of existing unit 2)', 'kW', 0, 0, 100000),
    ],
    outputs: [
      { id: 'existing_kwh', label: 'Existing Electric Use', unit: 'kWh/yr', formula: 'sum of the 12 months of existing kWh (Sheet1!T26)' },
      { id: 'new_kwh', label: 'New Electric Use', unit: 'kWh/yr', formula: 'sum of the 12 months of (new kW × new run hours) of the replaced units + (added heater kW × existing run hours) (Sheet1!T33)' },
      { id: 'kwh_saved', label: 'Electric Energy Saved', unit: 'kWh/yr', formula: 'existing kWh − new kWh (Sheet1!T36)' },
      { id: 'kw_saved_months_sum', label: 'Demand Saved, Sum of the 12 Months', unit: 'kW', formula: 'sum of the 12 months of (existing kW − new kW) (Sheet1!T20). A sum of monthly values, not one peak.' },
    ],
    calculate(inp) {
      const model = unitHeaterWorkbookModel({
        oldKw: [ecmMonthlyValues(inp, 'old1_kw'), ecmMonthlyValues(inp, 'old2_kw')],
        oldKwh: [ecmMonthlyValues(inp, 'old1_kwh'), ecmMonthlyValues(inp, 'old2_kwh')],
        newKwFraction: ecmMonthlyValues(inp, 'new_kw_pct').map((pct) => pct / 100),
        newHours: ecmMonthlyValues(inp, 'new_hours'),
        addedKw: [ecmMonthlyValues(inp, 'add1_kw'), ecmMonthlyValues(inp, 'add2_kw')],
      });
      return {
        existing_kwh: Math.round(model.annualExistingKwh),
        new_kwh: Math.round(model.annualNewKwh),
        kwh_saved: Math.round(model.annualSavedKwh),
        kw_saved_months_sum: Math.round(model.monthlyKwSum.saved * 100) / 100,
      };
    },
  },

  /* ── 13d. MOTORIZED DAMPER REPLACEMENT ──────────────── */
  // Equals the calcs-folder workbook "ECM #81 Motorized Damper Replacement" (damperWorkbookModel above).
  damper_replacement: {
    id: 'damper_replacement',
    name: 'Motorized Damper Replacement',
    category: 'HVAC Equipment',
    description:
      'Calculates gas savings from replacing leaking dampers with motorized dampers. A fixed share of the existing heating gas use is saved (the workbook uses 1%): new gas use = existing gas use x (1 - share saved). Same method as the ECM #81 Motorized Damper Replacement workbook.',
    icon: '🌬️',
    inputs: [
      ...ecmMonthlyInputs('therms', 'Existing Gas Use', 'therms', 0, 0, 10000000),
      { id: 'pct_saved', label: 'Share of Existing Gas Use Saved by the New Dampers', unit: '%', type: 'number', default: 1, min: 0, max: 100 },
    ],
    outputs: [
      { id: 'existing_therms', label: 'Existing Gas Use', unit: 'therms/yr', formula: 'sum of the 12 months of existing gas use (Sheet1!O7)' },
      { id: 'new_therms', label: 'New Gas Use', unit: 'therms/yr', formula: 'existing gas use × (1 − share saved ÷ 100), each month (Sheet1!O8)' },
      { id: 'therms_saved', label: 'Gas Saved', unit: 'therms/yr', formula: 'existing gas use − new gas use (Sheet1!O9)' },
    ],
    calculate(inp) {
      const model = damperWorkbookModel({ monthlyTherms: ecmMonthlyValues(inp, 'therms'), pctSaved: inp.pct_saved });
      return {
        existing_therms: Math.round(model.annualExisting),
        new_therms: Math.round(model.annualNew),
        therms_saved: Math.round(model.annualSaved),
      };
    },
  },

  /* ── 14. WEATHERIZATION / BUILDING ENVELOPE ─────────── */
  weatherization: {
    id: 'weatherization',
    name: 'Weatherization / Envelope',
    category: 'Envelope',
    description:
      'Estimates heating and cooling savings from insulation, window, or air sealing upgrades. The proposed savings are either computed from the envelope (area × (1/R_old − 1/R_new) × HDD × 24 / (eff × fuel_conversion); cooling: same ΔU applied to CDD) or typed from an audit. Then, as in the ECM #51-69 Weatherization Savings Calc workbook, the proposed savings are capped at a share of the modelled building heating and cooling energy (heating 6.66%, cooling 4.5%).',
    icon: '🏠',
    inputs: [
      { id: 'area', label: 'Affected Assembly Area', unit: 'sf', type: 'number', default: 5000, min: 10, max: 1000000 },
      { id: 'r_old', label: 'Existing R-Value', unit: 'R', type: 'number', default: 11, min: 1, max: 100 },
      { id: 'r_new', label: 'Proposed R-Value', unit: 'R', type: 'number', default: 30, min: 1, max: 100 },
      { id: 'hdd', label: 'Heating Degree Days', unit: 'HDD', type: 'number', default: 5000, min: 500, max: 12000 },
      { id: 'cdd', label: 'Cooling Degree Days', unit: 'CDD', type: 'number', default: 1500, min: 0, max: 5000 },
      { id: 'heat_eff', label: 'Heating System Efficiency', unit: '%', type: 'number', default: 82, min: 50, max: 100 },
      {
        id: 'heat_fuel',
        label: 'Heating Fuel',
        unit: '',
        type: 'select',
        options: [
          { value: 'gas', label: 'Natural gas (therms)' },
          { value: 'electric', label: 'Electric (kWh)' },
        ],
        default: 'gas',
      },
      { id: 'cooling_cop', label: 'Cooling System Coefficient of Performance', unit: 'COP', type: 'number', default: 3.5, min: 1, max: 8 },
      {
        id: 'proposal_source',
        label: 'Proposed Savings Come From',
        unit: '',
        type: 'select',
        options: [
          { value: 'envelope', label: 'The envelope inputs above (area, R-values, degree days)' },
          { value: 'audit', label: 'The audit values typed below' },
        ],
        default: 'envelope',
      },
      { id: 'audit_heat_therms', label: 'Audit Proposed Heating Savings (used when the source is the audit)', unit: 'therms/yr', type: 'number', default: 0, min: 0, max: 10000000 },
      { id: 'audit_cool_kwh', label: 'Audit Proposed Cooling Savings (used when the source is the audit)', unit: 'kWh/yr', type: 'number', default: 0, min: 0, max: 100000000 },
      {
        id: 'model_elec_heat_kwh',
        label: 'Modelled Electric Heating',
        unit: 'kWh/yr',
        type: 'number',
        default: 0,
        min: 0,
        max: 100000000,
      },
      {
        id: 'model_gas_heat_therms',
        label: 'Modelled Gas Heating',
        unit: 'therms/yr',
        type: 'number',
        default: 0,
        min: 0,
        max: 10000000,
      },
      {
        id: 'model_cool_kwh',
        label: 'Modelled Cooling',
        unit: 'kWh/yr',
        type: 'number',
        default: 0,
        min: 0,
        max: 100000000,
      },
      { id: 'cool_cap_pct', label: 'Cooling Savings Cap (share of modelled cooling)', unit: '%', type: 'number', default: 4.5, min: 0, max: 100 },
      { id: 'heat_cap_pct', label: 'Heating Savings Cap (share of modelled heating)', unit: '%', type: 'number', default: 6.66, min: 0, max: 100 },
      { id: 'summer_first_month', label: 'First of the 4 Summer Months (6 = June to September)', unit: 'month', type: 'number', default: 6, min: 1, max: 9 },
    ],
    outputs: [
      {
        id: 'delta_u',
        label: 'U-Value Improvement',
        unit: 'Btu/hr·°F·sf',
        formula: 'ΔU = 1/R_old − 1/R_new  (U-value is conductance; lower R = higher U = more heat loss)',
      },
      {
        id: 'heat_qty',
        label: 'Heating Energy Saved',
        unit: 'therms or kWh/yr',
        formula:
          'Proposed heating (therms) is capped at the heating cap × modelled heating therms (workbook Calibration I). Gas: (1 − electric share) × capped therms (L). Electric: capped share × electric share × modelled therms × 29.3 (J). The envelope proposal is area × ΔU × HDD × 24 ÷ ' + THERM_LABEL + ' ÷ efficiency.',
      },

      {
        id: 'cool_kwh_saved',
        label: 'Cooling kWh Saved',
        unit: 'kWh/yr',
        formula: 'Proposed cooling kWh (envelope: area × ΔU × CDD × 24 / (COP × ' + KWH_LABEL + ')) capped at the cooling cap × modelled cooling kWh (workbook Calibration K)',
      },
      { id: 'elec_heat_kwh_saved', label: 'Electric Heating kWh Saved', unit: 'kWh/yr', formula: 'Workbook Calibration J' },
      { id: 'gas_heat_therms_saved', label: 'Gas Heating Therms Saved', unit: 'therms/yr', formula: 'Workbook Calibration L = (1 − electric share) × capped heating therms' },
      { id: 'summer_kwh_saved', label: 'Summer kWh Saved', unit: 'kWh/yr', formula: 'Workbook Calibration M = cooling kWh saved × 4/6' },
      { id: 'winter_kwh_saved', label: 'Winter kWh Saved', unit: 'kWh/yr', formula: 'Workbook Calibration N = electric heating kWh saved + cooling kWh saved × 2/6' },
    ],
    calculate(inp) {
      const he = inp.heat_eff / 100;
      const isElecHeat = inp.heat_fuel === 'electric';
      const delta_u = 1 / inp.r_old - 1 / inp.r_new;
      const heat_btu_yr = delta_u * inp.area * inp.hdd * 24;
      const cool_btu_yr = delta_u * inp.area * inp.cdd * 24;
      const fromAudit = inp.proposal_source === 'audit';
      // The proposed savings (workbook Calibration D and E), then the workbook cap against the modelled energy (weatherizationWorkbookCalibrate).
      const cal = weatherizationWorkbookCalibrate({
        audit_heat_therms: fromAudit ? inp.audit_heat_therms : heat_btu_yr / (BTU_PER_THERM * he),
        audit_cool_kwh: fromAudit ? inp.audit_cool_kwh : cool_btu_yr / (inp.cooling_cop * BTU_PER_KWH),
        model_elec_heat_kwh: inp.model_elec_heat_kwh,
        model_gas_heat_therms: inp.model_gas_heat_therms,
        model_cool_kwh: inp.model_cool_kwh,
        cool_cap: inp.cool_cap_pct / 100,
        heat_cap: inp.heat_cap_pct / 100,
        summer_first_month: inp.summer_first_month,
      });
      // No modelled heating entered (workbook R = 0): nothing to cap or split by fuel, so the proposal is the saving in the
      // chosen fuel (electric: proposed therms in kWh, the same as before the workbook model).
      const noHeatModel = cal.model_heat_therms === 0;
      const elecHeatKwh = noHeatModel
        ? (isElecHeat ? cal.heat_therms_capped * BTU_PER_THERM / BTU_PER_KWH : 0)
        : cal.elec_heat_kwh;
      const gasHeatTherms = noHeatModel && isElecHeat ? 0 : cal.gas_heat_therms;
      return {
        delta_u: Math.round(delta_u * 10000) / 10000,
        heat_qty: Math.round(isElecHeat ? elecHeatKwh : gasHeatTherms),
        cool_kwh_saved: Math.round(cal.cool_kwh),
        elec_heat_kwh_saved: Math.round(elecHeatKwh),
        gas_heat_therms_saved: Math.round(gasHeatTherms),
        summer_kwh_saved: Math.round(cal.summer_kwh),
        winter_kwh_saved: Math.round(elecHeatKwh + cal.cool_kwh * WEATHERIZATION_WORKBOOK_WINTER_COOLING_SHARE),
        workbook: cal,
      };
    },
  },

  /* ── 15. FAN WALL REPLACEMENT ───────────────────────── */
  fan_wall: {
    id: 'fan_wall',
    name: 'Fan Wall Replacement',
    category: 'HVAC Equipment',
    description:
      'Estimates energy savings from replacing a belt-drive centrifugal fan with an EC (electronically commutated) plug fan wall. EC fans eliminate belt drive losses and achieve 92–95% motor+drive efficiency. BHP = (CFM × SP) / (6356 × fan_eff × belt_eff). Cube law applied at average operating speed.',
    icon: '💨',
    inputs: [
      {
        id: 'cfm',
        label: 'System Design Airflow',
        unit: 'CFM',
        type: 'number',
        default: 20000,
        min: 1000,
        max: 500000,
      },
      {
        id: 'static_pressure',
        label: 'Total Static Pressure',
        unit: 'in. w.g.',
        type: 'number',
        default: 2.5,
        min: 0.1,
        max: 10,
      },
      {
        id: 'fan_eff_old',
        label: 'Existing Fan Aerodynamic Efficiency',
        unit: '%',
        type: 'number',
        default: 68,
        min: 40,
        max: 85,
      },
      { id: 'belt_eff', label: 'Belt Drive Efficiency', unit: '%', type: 'number', default: 94, min: 85, max: 99 },
      {
        id: 'motor_eff_old',
        label: 'Existing Motor Efficiency',
        unit: '%',
        type: 'number',
        default: 91,
        min: 70,
        max: 97,
      },
      {
        id: 'fan_eff_new',
        label: 'EC Fan Array Aerodynamic Efficiency',
        unit: '%',
        type: 'number',
        default: 78,
        min: 60,
        max: 90,
      },
      {
        id: 'motor_eff_new',
        label: 'EC Motor+Drive Efficiency',
        unit: '%',
        type: 'number',
        default: 93,
        min: 80,
        max: 97,
      },
      {
        id: 'avg_speed_ratio',
        label: 'Average Operating Speed Ratio',
        unit: '0–1',
        type: 'number',
        default: 0.75,
        min: 0.2,
        max: 1.0,
      },
      {
        id: 'op_hours',
        label: 'Annual Operating Hours',
        unit: 'hr/yr',
        type: 'number',
        default: 3000,
        min: 100,
        max: 8760,
      },
    ],
    outputs: [
      {
        id: 'bhp_old',
        label: 'Existing Fan BHP',
        unit: 'BHP',
        formula: 'BHP = (CFM × SP) / (6356 × fan_eff × belt_eff)  [6356 = unit constant for CFM/in.wg/HP]',
      },
      { id: 'kw_old_design', label: 'Existing kW at Design', unit: 'kW', formula: 'kW = BHP × ' + KW_PER_HP + ' / motor_eff_old' },
      {
        id: 'bhp_new',
        label: 'New EC Fan BHP',
        unit: 'BHP',
        formula: 'BHP = (CFM × SP) / (6356 × ec_fan_eff)  — no belt_eff term (direct drive)',
      },
      {
        id: 'kw_new_design',
        label: 'New kW at Design',
        unit: 'kW',
        formula: 'kW = BHP × ' + KW_PER_HP + ' / ec_motor_eff  — EC motor+drive is 92–95%',
      },
      {
        id: 'pct_improvement',
        label: 'Efficiency Gain at Design',
        unit: '%',
        formula: '(kW_old − kW_new) / kW_old × 100',
      },
      {
        id: 'savings_kwh',
        label: 'Annual kWh Savings',
        unit: 'kWh/yr',
        formula: '(kW_old − kW_new) × average_speed_ratio³ × op_hours  — cube law at average operating speed',
      },
    ],
    calculate(inp) {
      const feo = inp.fan_eff_old / 100;
      const be = inp.belt_eff / 100;
      const meo = inp.motor_eff_old / 100;
      const fen = inp.fan_eff_new / 100;
      const men = inp.motor_eff_new / 100;
      const sr = inp.avg_speed_ratio;
      const power_ratio = fanPowerFraction(sr);
      const bhp_old = (inp.cfm * inp.static_pressure) / (6356 * feo * be);
      const kw_old_design = hpToKw(bhp_old, meo);
      const bhp_new = (inp.cfm * inp.static_pressure) / (6356 * fen);
      const kw_new_design = hpToKw(bhp_new, men);
      const kwh_old = kw_old_design * power_ratio * inp.op_hours;
      const kwh_new = kw_new_design * power_ratio * inp.op_hours;
      const savings_kwh = kwh_old - kwh_new;
      const pct_improvement = kw_old_design > 0 ? ((kw_old_design - kw_new_design) / kw_old_design) * 100 : 0;
      return {
        bhp_old: Math.round(bhp_old * 100) / 100,
        kw_old_design: Math.round(kw_old_design * 100) / 100,
        bhp_new: Math.round(bhp_new * 100) / 100,
        kw_new_design: Math.round(kw_new_design * 100) / 100,
        pct_improvement: Math.round(pct_improvement * 10) / 10,
        savings_kwh: Math.round(savings_kwh),
      };
    },
  },

  /* ── 18. FAN SAVINGS (from the Equipment Matrix supply fans and the BAS trends) ── */
  fan_savings: {
    id: 'fan_savings',
    name: 'Fan Savings',
    category: 'HVAC Equipment',
    description:
      'Supply fans of the chosen Equipment Matrix units: a variable-speed drive or efficient motor on a constant-speed fan, a drive in place of a two-speed motor, and a duct static pressure reset where a drive exists. Each unit uses the best data on hand and the form shows which: a measured trend, an Equipment Matrix value or a default. Add fan amps, run hours and speed trends and the estimate refines itself. A projected estimate, not measured and verified savings.',
    icon: '🌀',
    inputs: [
      // Drawn by renderEcmCalculator (ecmFanUnitsFieldHtml): the building's supply-fan units with their data levels.
      { id: 'fan_units', label: 'Fans to include', type: 'fan_units', default: [] },
      // Drawn inside the fan_units table (a checkbox on each unit sized by the national average): the ids the user confirmed.
      { id: 'fan_confirmed', label: 'Sizes confirmed', type: 'fan_confirm', default: [] },
      {
        id: 'lever_vfd',
        label: 'Variable-speed drive or efficient motor on a constant-speed fan',
        type: 'select',
        options: [
          { value: 'yes', label: 'Include' },
          { value: 'no', label: 'Leave out' },
        ],
        default: 'yes',
      },
      {
        id: 'lever_twospeed',
        label: 'Variable-speed drive in place of a two-speed motor',
        type: 'select',
        options: [
          { value: 'yes', label: 'Include' },
          { value: 'no', label: 'Leave out' },
        ],
        default: 'yes',
      },
      {
        id: 'lever_reset',
        label: 'Duct static pressure reset on a fan that has a drive',
        type: 'select',
        options: [
          { value: 'yes', label: 'Include' },
          { value: 'no', label: 'Leave out' },
        ],
        default: 'yes',
      },
      {
        id: 'fan_curve',
        label: 'Fan power curve of a fan with a drive',
        help: 'ASHRAE 90.1 Appendix G part-load curve of a variable-air-volume fan (default, the more conservative on the 30 to 100% speed range), or the fan law with a share of fixed losses.',
        type: 'select',
        options: [
          { value: 'ashraeG', label: 'ASHRAE 90.1 Appendix G variable-air-volume curve' },
          { value: 'affinity', label: 'Fan law (speed cubed) with fixed losses' },
        ],
        default: FAN_DEFAULT_PART_LOAD_CURVE,
      },
      {
        id: 'reset_cut_pct',
        label: 'Duct static pressure cut the reset reaches',
        help: 'Default 20%, a stated assumption. A 20% pressure cut lowers fan power by 25.6% (fan law, with a share of fixed losses; fanResetSavingsFraction).',
        unit: '%',
        type: 'number',
        default: Math.round(FAN_RESET_DEFAULT_PRESSURE_CUT * 100),
        min: 5,
        max: 40,
      },
    ],
    outputs: [
      {
        id: 'baseline_kwh',
        label: 'Baseline Fan Energy of the Chosen Fans',
        unit: 'kWh/yr',
        formula: "Each unit's share of the building's fan end use (getEndUse 'fans'): fan kW x run hours, scaled to fit the building total electricity less cooling and electric heating.",
      },
      {
        id: 'savings_vfd_kwh',
        label: 'Drive on Constant-Speed Fans',
        unit: 'kWh/yr',
        assumption: FAN_VFD_SAVINGS_LABEL,
        formula: 'Fan kW x hours x the mid of the published range (FAN_VFD_SAVINGS_RANGE: low ' + Math.round(FAN_VFD_SAVINGS_RANGE.low * 100) + ', mid ' + Math.round(FAN_VFD_SAVINGS_RANGE.mid * 100) + ', high ' + Math.round(FAN_VFD_SAVINGS_RANGE.high * 100) + ' percent), no fan speed trend needed. Counted only on a unit whose drive status is known: no drive. A unit with a drive is left out.',
      },
      {
        id: 'savings_vfd_low_kwh',
        label: 'Drive on Constant-Speed Fans: Low End',
        unit: 'kWh/yr',
        assumption: 'Not in the total. The counted line above is the mid.',
        formula: 'The same units at the low end of the published range (' + Math.round(FAN_VFD_SAVINGS_RANGE.low * 100) + ' percent).',
      },
      {
        id: 'savings_vfd_high_kwh',
        label: 'Drive on Constant-Speed Fans: High End',
        unit: 'kWh/yr',
        assumption: 'Not in the total. The counted line above is the mid.',
        formula: 'The same units at the high end of the published range (' + Math.round(FAN_VFD_SAVINGS_RANGE.high * 100) + ' percent).',
      },
      {
        id: 'savings_twospeed_kwh',
        label: 'Drive in Place of a Two-Speed Motor',
        unit: 'kWh/yr',
        formula: 'High-speed kW x High hours x (1 - mean power fraction over Low to High). Low hours stay at Low speed. High/Low split: the enable trend if it has one, else the default.',
      },
      {
        id: 'savings_reset_kwh',
        label: 'Duct Static Pressure Reset',
        unit: 'kWh/yr',
        formula: 'Baseline kWh x fanResetSavingsFraction(pressure cut) x share of fans the reset works on (setpoint trend: flat = 1, moving = 0; else the default).',
      },
      { id: 'savings_kwh', label: 'Annual kWh Saved', unit: 'kWh/yr', formula: 'Drive + two-speed drive + reset, on the units whose drive status and size are known. The possible lines below are not in it.' },
      {
        id: 'possible_drive_kwh',
        label: 'Possible if no drive is installed',
        unit: 'kWh/yr',
        assumption: 'Not in the total. Confirm drive status (Has variable speed) of each unit to include it.',
        formula: 'The drive and two-speed drive measures on units whose drive status is unknown.',
      },
      {
        id: 'possible_size_kwh',
        label: 'Possible if the national-average size is confirmed',
        unit: 'kWh/yr',
        assumption: 'Not in the total. Tick "Size is right" on a unit sized by the national average to include it.',
        formula: 'All measures on units sized by the national average ventilation share and not yet confirmed.',
      },
      {
        id: 'savings_kw',
        label: 'Average Demand Reduction While the Fans Run',
        unit: 'kW',
        formula: "Sum over the units of (kWh saved / run hours). Laid over the months by the fan end use's profile when added as a measure.",
      },
    ],
    // The per-unit table under the results (ecmFanDetailHtml).
    detailHtml: (results) => ecmFanDetailHtml(results),
    calculate(inp, ctx) {
      const none = (note) => ({
        baseline_kwh: 0,
        savings_vfd_kwh: 0,
        savings_vfd_low_kwh: 0,
        savings_vfd_high_kwh: 0,
        savings_twospeed_kwh: 0,
        savings_reset_kwh: 0,
        savings_kwh: 0,
        possible_drive_kwh: 0,
        possible_size_kwh: 0,
        savings_kw: 0,
        units: [],
        note: note,
      });
      if (!ctx || !ctx.projId || !ctx.buildingId) return none('Choose a building to list its supply fans.');
      const eu = getEndUse(ctx.projId, ctx.buildingId, 'fans');
      if (eu.source === 'none') return none(eu.sourceLabel);
      const chosen = new Set(inp.fan_units || []);
      const models = eu.units.filter((m) => chosen.has(m.id));
      if (!models.some((m) => m.ok)) return none('Choose at least one fan that has data to size it.');
      const r = fanSavingsForUnits(
        models,
        {
          vfd: inp.lever_vfd !== 'no',
          twoSpeed: inp.lever_twospeed !== 'no',
          reset: inp.lever_reset !== 'no',
          resetCut: inp.reset_cut_pct / 100,
          curve: inp.fan_curve,
          confirmedSizes: inp.fan_confirmed || [],
        },
        eu.capFactor,
      );
      // The lines are sums of the rounded unit values, so the table under the results adds up to the headline.
      const units = r.units.map((u) => {
        const vfd = Math.round(u.vfd);
        const vfdLow = Math.round(u.vfdRange.low);
        const vfdHigh = Math.round(u.vfdRange.high);
        const twoSpeed = Math.round(u.twoSpeed);
        const reset = Math.round(u.reset);
        return {
          id: u.id,
          name: u.name,
          baselineKwh: Math.round(u.baselineKwh),
          vfd: vfd,
          vfdLow: vfdLow,
          vfdHigh: vfdHigh,
          twoSpeed: twoSpeed,
          reset: reset,
          total: vfd + twoSpeed + reset,
          possible: Math.round(u.possible),
          possibleKind: u.possibleKind,
          why: u.why,
        };
      });
      const sumOf = (k) => units.reduce((t, u) => t + u[k], 0);
      return {
        baseline_kwh: sumOf('baselineKwh'),
        savings_vfd_kwh: sumOf('vfd'),
        savings_vfd_low_kwh: sumOf('vfdLow'),
        savings_vfd_high_kwh: sumOf('vfdHigh'),
        savings_twospeed_kwh: sumOf('twoSpeed'),
        savings_reset_kwh: sumOf('reset'),
        savings_kwh: sumOf('total'),
        possible_drive_kwh: units.reduce((t, u) => t + (u.possibleKind === 'drive' ? u.possible : 0), 0),
        possible_size_kwh: units.reduce((t, u) => t + (u.possibleKind === 'size' ? u.possible : 0), 0),
        savings_kw: Math.round(r.savingsKw * 10) / 10,
        units: units,
        note: '',
      };
    },
  },

  /* ── 16. SOLAR (custom full-page calc, no inputs[]/calculate() — routes to openSolarCalc) ── */
  solar: {
    id: 'solar',
    name: 'Solar',
    category: 'Renewables',
    description: 'PV array savings with configurable rate schedules, net metering, and Helioscope data.',
    icon: '☀️',
    custom: true, // launchCalcTemplate opens the dedicated full-page view, not the generic ECM input form
  },

  /* ── 17. BAS (custom full-page calc, no inputs[]/calculate() — routes to openBASCalc) ── */
  bas: {
    id: 'bas',
    name: 'BAS',
    category: 'Controls',
    description:
      'Building Automation savings using weather bin data, setpoints, and schedules. Upload temperature/humidity CSV for your city.',
    icon: '🏢',
    custom: true, // launchCalcTemplate opens the dedicated full-page view, not the generic ECM input form
  },
};

/* ─── ECM Project Storage ────────────────────────────── */

/**
 * Get all saved ECMs for a project.
 * @param {string|number} projId
 * @returns {Array}
 */
function getProjectEcms(projId) {
  const projects = typeof sget === 'function' ? sget('en_projects', []) : [];
  const p = projects.find((x) => String(x.id) === String(projId));
  return p && Array.isArray(p.ecms) ? p.ecms : [];
}

/**
 * Sum the yearly value of all saved ECMs of a project. A saved ECM keeps its yearly QUANTITIES (outputs); the
 * dollars are priced now, the same way the Energy Savings matrix prices a measure (ecmBuildMeasure +
 * ecmMeasureDollars: monthly shape from the building's HVAC Load Estimate, baseline-period rates). A saved ECM
 * that has no building, or whose building has no monthly profile, is not priced and adds nothing to the total.
 * @param {string|number} projId
 * @returns {{ total: number, count: number, ecms: Array }}
 */
function getProjectEcmTotal(projId) {
  const ecms = getProjectEcms(projId);
  let total = 0;
  for (const ecm of ecms) {
    const inputs = {};
    Object.keys(ecm.inputs || {}).forEach((k) => {
      const v = ecm.inputs[k];
      inputs[k] = v && typeof v === "object" && "value" in v ? v.value : v;
    });
    const built = ecm.buildingId
      ? ecmBuildMeasure(
          projId,
          ecm.buildingId,
          ecm.templateId,
          inputs,
          ecm.outputs || {},
        )
      : null;
    if (built && built.ok) total += ecmMeasureDollars(projId, built.measure);
  }
  return { total: Math.round(total), count: ecms.length, ecms };
}

/**
 * Save a completed ECM calculation to the project record.
 * @param {string|number} projId
 * @param {string} buildingId
 * @param {string} buildingName
 * @param {string} templateId
 * @param {Object} inputs — key/value map (may include source metadata)
 * @param {Object} outputs — result from calculateEcm()
 * @param {string} [notes]
 * @param {Object} [inputSources] — per input id { source, sourceLabel }: where a value the person did not type came from
 *   ('building' = filled from building data, 'default' = the template default). An id not listed is a typed value.
 * @returns {boolean} success
 */
function saveEcmToProject(projId, buildingId, buildingName, templateId, inputs, outputs, notes, inputSources) {
  if (typeof sget !== 'function' || typeof sset !== 'function') return false;
  const projects = sget('en_projects', []);
  const p = projects.find((x) => String(x.id) === String(projId));
  if (!p) return false;

  if (!Array.isArray(p.ecms)) p.ecms = [];

  // Build a clean inputs record — strip source metadata for storage,
  // but keep the sourceLabel for display
  const cleanInputs = {};
  for (const [k, v] of Object.entries(inputs)) {
    if (typeof v === 'object' && v !== null && 'value' in v) {
      cleanInputs[k] = v; // already has { value, source, sourceLabel, manual }
    } else {
      const src = inputSources && inputSources[k];
      cleanInputs[k] = src
        ? Object.assign({ value: v }, src, { manual: false })
        : { value: v, source: 'manual', manual: true };
    }
  }

  const ecmId = 'ecm_' + Date.now() + Math.random().toString(36).slice(2, 6);
  const record = {
    id: ecmId,
    templateId,
    buildingId: buildingId || null,
    buildingName: buildingName || null,
    inputs: cleanInputs,
    outputs,
    savedAt: new Date().toISOString(),
    notes: notes || '',
  };

  // Replace existing record for same template+building combo, or append
  const existIdx = p.ecms.findIndex(
    (e) => e.templateId === templateId && String(e.buildingId || '') === String(buildingId || ''),
  );
  if (existIdx >= 0) {
    p.ecms[existIdx] = record;
  } else {
    p.ecms.push(record);
  }

  sset('en_projects', projects);
  return true;
}

/**
 * Per-template map from a calculate() result field to a savings-matrix column and to the building end use that
 * shapes it over the year (Phase 5, 2026-10-14).
 *   field   - the result id that holds the yearly quantity
 *   kind    - 'kwh' | 'gas' (Therms) | 'kw' (peak kW reduction, laid over the months by the same profile: month kW = peak kW x month weight / highest month weight)
 *   endUse  - ordered end-use keys for getEndUseWeights (computations/end-use.js): the first one that has a
 *             monthly profile in the building's HVAC Load Estimate shapes the field
 *   by      - a field that is gas OR electric depending on a select input: { input, electric: {kind, endUse}, otherwise: {...} }
 * The end use is the best one the load estimate models today. Fans, lighting and plug loads are not modeled
 * separately yet: fan and motor templates use the HVAC electric profile, lighting templates the non-HVAC
 * electric profile (lighting, plug and other together). monthlyFrom:'solar' takes the months from the Solar calculator
 * (solarMonthlyWeights). A template mapped to null has no month-by-month source.
 */
const ECM_MEASURE_FIELD_MAP = {
  oa_dampers: [
    { field: "kwh_saved", kind: "kwh", endUse: ["cooling"] },
    { field: "therms_saved", kind: "gas", endUse: ["heatingGas"] },
    {
      field: "heating_kwh_saved",
      kind: "kwh",
      endUse: ["heatingElectric", "heatingGas"],
    },
  ],
  rtu_replacement: [
    { field: "cooling_kwh_saved", kind: "kwh", endUse: ["cooling"] },
    { field: "heating_therms_saved", kind: "gas", endUse: ["heatingGas"] },
    { field: "heating_kwh_saved", kind: "kwh", endUse: ["heatingElectric"] },
  ],
  vfd_savings: [
    { field: "savings_kwh", kind: "kwh", endUse: ["hvacElectric"] },
  ],
  chiller_replacement: [
    { field: "savings_kwh", kind: "kwh", endUse: ["cooling"] },
    { field: "peak_kw_savings", kind: "kw", endUse: ["cooling"] },
  ],
  oa_erw: [
    { field: "cooling_savings_kwh", kind: "kwh", endUse: ["cooling"] },
    { field: "heating_savings_therms", kind: "gas", endUse: ["heatingGas"] },
    {
      field: "heating_savings_kwh",
      kind: "kwh",
      endUse: ["heatingElectric", "heatingGas"],
    },
    { field: "fan_kwh_saved", kind: "kwh", endUse: ["fans", "hvacElectric"] },
  ],
  // Production has no building end use: its months come from the Solar calculator (solarMonthlyWeights, one owner).
  solar_production: [
    { field: "year1_kwh", kind: "kwh", monthlyFrom: "solar" },
  ],
  lighting_replacement: [
    { field: "total_savings_kwh", kind: "kwh", endUse: ["nonHvacElectric"] },
    { field: "demand_savings_kw", kind: "kw", endUse: ["nonHvacElectric"] },
  ],
  occupancy_sensors: [
    { field: "savings_kwh", kind: "kwh", endUse: ["nonHvacElectric"] },
    { field: "demand_savings_kw", kind: "kw", endUse: ["nonHvacElectric"] },
  ],
  pump_vfd: [{ field: "savings_kwh", kind: "kwh", endUse: ["hvacElectric"] }],
  motor_premium: [
    { field: "savings_kwh", kind: "kwh", endUse: ["hvacElectric"] },
  ],
  dcv: [
    { field: "cool_kwh_saved", kind: "kwh", endUse: ["cooling"] },
    { field: "therms_saved", kind: "gas", endUse: ["heatingGas"] },
    {
      field: "heating_kwh_saved",
      kind: "kwh",
      endUse: ["heatingElectric", "heatingGas"],
    },
    { field: "fan_kwh_saved", kind: "kwh", endUse: ["fans", "hvacElectric"] },
  ],
  vav_reheat: [
    { field: "cool_kwh_saved", kind: "kwh", endUse: ["cooling"] },
    { field: "fan_kwh_saved", kind: "kwh", endUse: ["hvacElectric"] },
    {
      field: "reheat_saved_qty",
      by: {
        input: "reheat_type",
        electric: { kind: "kwh", endUse: ["heatingElectric", "heatingGas"] },
        otherwise: { kind: "gas", endUse: ["heatingGas"] },
      },
    },
  ],
  boiler_replacement: [
    { field: "therms_saved", kind: "gas", endUse: ["heatingGas"] },
  ],
  // Domestic hot water is not an end use of the HVAC Load Estimate (END_USES has no water heating), so there is no monthly shape.
  water_heater_replacement: null,
  // The kW output is a sum of 12 monthly values (Sheet1!T20), not a peak, so it has no demand field here.
  unit_heater_replacement: [
    { field: "kwh_saved", kind: "kwh", endUse: ["heatingElectric"] },
  ],
  damper_replacement: [
    { field: "therms_saved", kind: "gas", endUse: ["heatingGas"] },
  ],
  weatherization: [
    { field: "cool_kwh_saved", kind: "kwh", endUse: ["cooling"] },
    {
      field: "heat_qty",
      by: {
        input: "heat_fuel",
        electric: { kind: "kwh", endUse: ["heatingElectric", "heatingGas"] },
        otherwise: { kind: "gas", endUse: ["heatingGas"] },
      },
    },
  ],
  fan_wall: [{ field: "savings_kwh", kind: "kwh", endUse: ["hvacElectric"] }],
  // The fan end use (getEndUse 'fans', the Equipment Matrix supply fans) shapes both: a fan runs all year.
  fan_savings: [
    { field: "savings_kwh", kind: "kwh", endUse: ["fans"] },
    { field: "savings_kw", kind: "kw", endUse: ["fans"] },
  ],
};

// The map entries of one template with the gas-or-electric choice resolved from the inputs. null = no month-by-month source.
function _ecmMapEntries(templateId, inputs) {
  const map = ECM_MEASURE_FIELD_MAP[templateId];
  if (!map) return null;
  return map.map((e) => {
    if (!e.by) return e;
    const pick =
      (inputs || {})[e.by.input] === "electric"
        ? e.by.electric
        : e.by.otherwise;
    return { field: e.field, kind: pick.kind, endUse: pick.endUse };
  });
}

/**
 * Build the Energy Savings matrix measure of one calculated template: the yearly quantities of the result laid
 * over the 12 months with the monthly profile of the end use that drives them (getEndUseWeights), never
 * quantity / 12. The measure carries no dollars: ecmMeasureDollars prices it like every matrix row.
 * @returns {{ok:true, measure:Object, shapes:Array}|{ok:false, reason:string}}
 */
function ecmBuildMeasure(projId, bldgId, templateId, inputs, results) {
  const tmpl = ECM_TEMPLATES[templateId];
  if (!tmpl) return { ok: false, reason: "Unknown template" };
  if (!bldgId)
    return {
      ok: false,
      reason:
        "Choose a building: the monthly shape of the savings comes from that building's HVAC Load Estimate.",
    };
  const entries = _ecmMapEntries(templateId, inputs);
  if (!entries)
    return {
      ok: false,
      reason:
        tmpl.name +
        " has no month-by-month source yet, so it cannot be added to the savings matrix from here.",
    };
  const bldg =
    typeof getUDBldg === "function" ? getUDBldg(projId, bldgId) : null;
  const measure = {
    id: "preview",
    selected: true,
    msrNum: "",
    bldgId: bldgId,
    sqft: bldg ? parseFloat(bldg.sqft) || 0 : 0,
    desc: tmpl.name + (bldg ? " — " + bldg.name : ""),
    kwh: Array(12).fill(0),
    kw: Array(12).fill(0),
    gas: Array(12).fill(0),
    totalDollar: 0,
    rates: {},
    rateSource: "owner",
    source: "ecm_" + templateId,
  };
  const shapes = [];
  for (const e of entries) {
    const qty = parseFloat((results || {})[e.field]) || 0;
    if (!qty) continue;
    const w =
      e.monthlyFrom === "solar"
        ? solarMonthlyWeights(projId)
        : getEndUseWeights(projId, bldgId, e.endUse);
    if (!w.ok)
      return {
        ok: false,
        reason:
          e.monthlyFrom === "solar"
            ? w.reason
            : "No monthly profile for this building. " + w.reason,
      };
    const spread =
      e.kind === "kw"
        ? spreadDemandByWeights(w.weights, qty)
        : spreadEnergyByWeights(w.weights, qty);
    spread.forEach((v, mo) => {
      measure[e.kind][mo] += v;
    });
    shapes.push({
      field: e.field,
      kind: e.kind,
      endUse: w.endUse,
      label: w.eu.label,
      sourceLabel: w.eu.sourceLabel,
    });
  }
  if (!shapes.length)
    return { ok: false, reason: "No savings to add — check inputs" };
  return { ok: true, measure, shapes };
}

// The yearly dollars of a built measure: the Energy Savings matrix pricing (measureRatesNow + calcMeasureDollars,
// baseline-period rates, month by month). The only dollar a template shows.
function ecmMeasureDollars(projId, measure) {
  return calcMeasureDollars(measure, measureRatesNow(projId, measure)).total;
}

/**
 * "Add as Measure" — pushes the built measure (monthly kWh / kW / Therms shaped by the end use) into the project's
 * Energy Savings matrix, which prices it.
 * @param {string|number} projId
 * @param {string} bldgId — building to attribute the measure to (required: its load estimate gives the monthly shape)
 * @param {string} templateId
 * @param {Object} inputs
 * @param {Object} results — from calculateEcm()
 * @returns {boolean} success
 */
function ecmAddAsMeasure(projId, bldgId, templateId, inputs, results) {
  const p = projects.find((x) => String(x.id) === String(projId));
  if (!ECM_TEMPLATES[templateId] || !p) return false;
  const built = ecmBuildMeasure(projId, bldgId, templateId, inputs, results);
  if (!built.ok) {
    if (typeof showToast === "function") showToast(built.reason);
    return false;
  }
  const sd =
    typeof ensureProjSavingsData === "function"
      ? ensureProjSavingsData(projId)
      : null;
  if (!sd) return false;
  const measure = built.measure;
  measure.id = "m" + Date.now();
  measure.msrNum = sd.measures.length + 1 + "";
  measure.costLines = defaultCostLinesFor(templateId); // the cost lines a template brings (Fan Savings: reprogram BAS for variable speed)
  initMeasureRates(measure, projId, bldgId, "ECM add measure");
  sd.measures.push(measure);
  sset("en_projects", projects);
  if (typeof _svRecalcFrom === "function") _svRecalcFrom(projId);
  if (typeof showToast === "function")
    showToast(
      `Measure "${ECM_TEMPLATES[templateId].name}" added to savings matrix`,
    );
  return true;
}

/* ─── Calculate API ──────────────────────────────────── */

/**
 * Run a template's calculate() function after coercing all inputs to numbers. Returns yearly quantities only.
 * @param {string} templateId
 * @param {Object} inputs — key/value map from the form
 * @param {Object} [ctx] — { projId, buildingId } for a template that reads the building's data (Fan Savings)
 * @returns {Object} results object
 */
function calculateEcm(templateId, inputs, ctx) {
  const tmpl = ECM_TEMPLATES[templateId];
  if (!tmpl) throw new Error("Unknown ECM template: " + templateId);

  // Coerce inputs to correct types
  const coerced = {};
  tmpl.inputs.forEach((inp) => {
    const raw = inputs[inp.id];
    if (inp.type === "number") {
      coerced[inp.id] = parseFloat(raw) || 0;
    } else {
      coerced[inp.id] = raw != null ? raw : inp.default;
    }
  });
  return tmpl.calculate(coerced, ctx || null);
}
/* ─── Render API ─────────────────────────────────────── */

// A unit as the page shows it: the per-year part is written in full ("kWh per year"). The unit values of the calculators stay as they are.
function ecmUnitText(unit) {
  return String(unit || '')
    .replace(/\bhr\/yr\b/, 'hours per year')
    .replace(/\/yr\b/, ' per year');
}

/**
 * Render the input form for a template into a container element.
 * An input that is a building end-use quantity (inp.endUse, e.g. existing cooling kWh) is prefilled from the
 * building's HVAC Load Estimate through getEndUse and labelled with its source. The precedence is the shared
 * chResolveCalcField rule (app/calc-autofill.js): a typed value stays typed, then the load estimate, then the
 * shipped default flagged as "not from building data".
 * @param {string} templateId
 * @param {HTMLElement} container
 * @param {Object|null} savedValues — values to keep (typed by the person); the rest is prefilled
 * @param {Function} onBack — called when Back is clicked
 * @param {Function} onCalculate — called with (templateId, inputs, results) when Calculate is clicked
 * @param {Object|null} projectContext — { projId, buildingId, buildingName, backLabel } when opened from a project
 * @param {Array<string>} [typedIds] — ids of the inputs a person typed (kept when the building changes)
 */
function renderEcmCalculator(
  templateId,
  container,
  savedValues,
  onBack,
  onCalculate,
  projectContext,
  typedIds,
) {
  const tmpl = ECM_TEMPLATES[templateId];
  if (!tmpl || !container) return;

  const sv = savedValues || {};
  const ctx = projectContext || null;
  const touched = new Set(typedIds || []);
  const bldgs =
    ctx && ctx.projId && typeof getUDBldgs === "function"
      ? getUDBldgs(ctx.projId)
      : [];

  let endUseInputs = 0;
  let endUseFilled = 0;
  const fields = tmpl.inputs
    .map((inp) => {
      let val =
        sv[inp.id] != null
          ? sv[inp.id]
          : inp.default == null
            ? ""
            : inp.default;
      let hint = null;
      const id = "ecm-inp-" + inp.id;

      if (inp.endUse) {
        endUseInputs++;
        const eu =
          ctx && ctx.buildingId
            ? getEndUse(ctx.projId, ctx.buildingId, inp.endUse)
            : null;
        const auto = endUseFill(eu);
        const r = chResolveCalcField(
          sv[inp.id],
          inp.default,
          auto,
          touched,
          inp.id,
        );
        val = r.value == null ? "" : r.value;
        hint = r.hint;
        if (hint && hint.indexOf("from ") === 0) endUseFilled++;
        else if (hint && eu)
          hint = hint.replace(")", ": " + eu.sourceLabel + ")");
      }

      if (inp.type === "fan_units") return ecmFanUnitsFieldHtml(ctx);
      if (inp.type === "fan_confirm") return "";

      const helpTitle = inp.help
        ? ` title="${_escHtml(inp.help)}"`
        : "";
      const helpCursor = inp.help ? ";cursor:help" : "";

      if (inp.type === "select") {
        const opts = inp.options
          .map(
            (o) =>
              `<option value="${_escHtml(o.value)}" ${o.value === val ? "selected" : ""}>${_escHtml(o.label)}</option>`,
          )
          .join("");
        return `
        <div class="ecm-field-row" style="display:flex;align-items:flex-start;gap:8px;margin-bottom:12px;flex-wrap:wrap">
          <label${helpTitle} style="flex:0 0 280px;font-size:12px;font-weight:600;color:var(--text2);padding-top:4px${helpCursor}">${_escHtml(inp.label)}</label>
          <select id="${id}" class="fs ecm-input" data-inp="${_escHtml(inp.id)}" style="flex:1;min-width:200px;font-size:13px">
            ${opts}
          </select>
        </div>`;
      }

      return `
      <div class="ecm-field-row" style="display:flex;align-items:flex-start;gap:8px;margin-bottom:12px;flex-wrap:wrap">
        <label for="${id}"${helpTitle} style="flex:0 0 280px;font-size:12px;font-weight:600;color:var(--text2);padding-top:6px${helpCursor}">${_escHtml(inp.label)}${inp.unit ? ' <span style="font-weight:400">(' + _escHtml(ecmUnitText(inp.unit)) + ")</span>" : ""}</label>
        <div style="flex:1;min-width:160px">
          <input id="${id}" class="fi ecm-input" type="number" data-inp="${_escHtml(inp.id)}"
            value="${_escHtml(val)}"${inp.min != null ? ` min="${inp.min}"` : ""}${inp.max != null ? ` max="${inp.max}"` : ""}
            step="${inp.type === "number" && (val === "" || val < 1) ? "0.001" : "1"}"
            style="width:100%;font-size:13px"
            oninput="_ecmValidateInput(this,${inp.min != null ? inp.min : "null"},${inp.max != null ? inp.max : "null"})" />
          <div id="${id}-hint">${chCalcFieldHintHTML(hint)}</div>
          <div id="${id}-err" style="font-size:11px;color:var(--red,#e55);margin-top:2px;display:none"></div>
        </div>
      </div>`;
    })
    .join("");

  // Building row: the building's HVAC Load Estimate is the baseline and the monthly shape of the savings.
  const bldgOpts = bldgs
    .map(
      (b) =>
        `<option value="${_escHtml(String(b.id))}" ${String(b.id) === String(ctx.buildingId) ? "selected" : ""}>${_escHtml(b.name || "Building")}</option>`,
    )
    .join("");
  const contextBanner =
    ctx && ctx.projId
      ? `<div id="ecm-bldg-row" style="background:var(--s1);border:1px solid var(--border);border-radius:6px;padding:10px 14px;margin-bottom:16px;font-size:12px;color:var(--text2);display:flex;align-items:center;gap:10px;flex-wrap:wrap">
           <label for="ecm-bldg-select" style="font-weight:600;color:var(--text)">Building</label>
           <select id="ecm-bldg-select" class="fs" style="min-width:220px;font-size:13px">
             <option value="">Choose a building</option>${bldgOpts}
           </select>
           <span id="ecm-bldg-note">${
             ctx.buildingId
               ? endUseInputs
                 ? endUseFilled +
                   " of " +
                   endUseInputs +
                   " baseline inputs filled from the HVAC Load Estimate"
                 : "The monthly shape of the savings comes from this building’s HVAC Load Estimate"
               : "Choose a building to fill the baseline from its HVAC Load Estimate and to see the dollar value"
           }</span>
         </div>`
      : "";

  container.innerHTML = `
    <div style="padding:20px;overflow-y:auto;flex:1" id="ecm-calc-form-wrap">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:20px;flex-wrap:wrap">
        <button class="btn btn-ghost btn-sm" id="ecm-back-btn">${_escHtml((ctx && ctx.backLabel) || "← Back")}</button>
        <span style="font-size:20px">${_escHtml(tmpl.icon)}</span>
        <h2 style="font-size:18px;font-weight:700;margin:0;color:var(--text)">${_escHtml(tmpl.name)}</h2>
        <span style="font-size:11px;color:var(--accent);font-weight:600;text-transform:uppercase;letter-spacing:.5px;padding:2px 8px;border:1px solid var(--accent);border-radius:10px">${_escHtml(tmpl.category)}</span>
      </div>
      ${contextBanner}
      <p style="font-size:13px;color:var(--text2);margin:0 0 20px;line-height:1.6">${_escHtml(tmpl.description)}</p>

      <div class="card" style="padding:16px 20px;margin-bottom:16px">
        <div style="font-size:12px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:14px">Inputs</div>
        <div id="ecm-inputs-container">
          ${fields}
        </div>
      </div>

      <div style="display:flex;gap:8px;justify-content:flex-end;margin-bottom:16px">
        <button class="btn btn-ghost btn-sm" id="ecm-reset-btn">Reset Inputs</button>
        <button class="btn btn-em" id="ecm-calc-btn" style="min-width:120px">Calculate</button>
      </div>

      <div id="ecm-results-wrap"></div>
    </div>`;

  // Wire back button
  container.querySelector("#ecm-back-btn").addEventListener("click", () => {
    if (typeof onBack === "function") onBack();
  });

  // Wire the building choice: the baseline and the monthly shape follow the building. Typed values stay.
  const bldgSel = container.querySelector("#ecm-bldg-select");
  if (bldgSel)
    bldgSel.addEventListener("change", () => {
      const typed = {};
      touched.forEach((tid) => {
        const el = container.querySelector("#ecm-inp-" + tid);
        if (el) typed[tid] = el.value;
      });
      const b = bldgs.find((x) => String(x.id) === bldgSel.value);
      renderEcmCalculator(
        templateId,
        container,
        typed,
        onBack,
        onCalculate,
        Object.assign({}, ctx, {
          buildingId: b ? b.id : null,
          buildingName: b ? b.name : null,
        }),
        Array.from(touched),
      );
    });

  // Wire reset button: typed values go, the building's values come back.
  container.querySelector("#ecm-reset-btn").addEventListener("click", () => {
    renderEcmCalculator(
      templateId,
      container,
      null,
      onBack,
      onCalculate,
      ctx,
      [],
    );
  });

  // Fan Savings: "Has variable speed" of a unit is stored once in the Equipment Matrix (emSetAssetEdit); the rows redraw
  // from the stored value and the results shown for the old value go away.
  const fanForm = container.querySelector("#ecm-calc-form-wrap");
  if (fanForm && tmpl.id === "fan_savings")
    fanForm.addEventListener("change", (ev) => {
      const sel = ev.target;
      if (!sel || !sel.classList || !sel.classList.contains("fan-hasvfd")) return;
      emSetAssetEdit(
        ctx.projId,
        sel.getAttribute("data-fan-id"),
        "hasVfd",
        sel.value,
      ).then(() => {
        const keepOf = (cls) =>
          new Set(
            Array.from(container.querySelectorAll(cls))
              .filter((c) => c.checked)
              .map((c) => c.getAttribute("data-fan-id")),
          );
        const keep = keepOf(".fan-unit-pick");
        const keepSize = keepOf(".fan-size-confirm");
        const old = container.querySelector("#ecm-fanunits");
        old.outerHTML = ecmFanUnitsFieldHtml(ctx);
        container.querySelectorAll(".fan-unit-pick").forEach((c) => {
          c.checked = keep.has(c.getAttribute("data-fan-id"));
        });
        container.querySelectorAll(".fan-size-confirm").forEach((c) => {
          c.checked = keepSize.has(c.getAttribute("data-fan-id"));
        });
        container.querySelector("#ecm-results-wrap").innerHTML = "";
      });
    });

  // Wire calculate button
  container.querySelector("#ecm-calc-btn").addEventListener("click", () => {
    const inputs = {};
    let valid = true;
    tmpl.inputs.forEach((inp) => {
      if (inp.type === "fan_units") {
        inputs[inp.id] = Array.from(
          container.querySelectorAll(".fan-unit-pick:checked"),
        ).map((c) => c.getAttribute("data-fan-id"));
        return;
      }
      if (inp.type === "fan_confirm") {
        inputs[inp.id] = Array.from(
          container.querySelectorAll(".fan-size-confirm:checked"),
        ).map((c) => c.getAttribute("data-fan-id"));
        return;
      }
      const el = container.querySelector("#ecm-inp-" + inp.id);
      if (el) {
        inputs[inp.id] =
          inp.type === "number" ? parseFloat(el.value) : el.value;
        if (inp.type === "number" && isNaN(inputs[inp.id])) {
          _ecmShowFieldError(el, "Required");
          valid = false;
        }
      }
    });
    if (!valid) return;

    const results = calculateEcm(
      templateId,
      inputs,
      ctx && ctx.projId
        ? { projId: ctx.projId, buildingId: ctx.buildingId }
        : null,
    );
    // Where each shown value came from: a value the person did not type is saved as building data or a default
    // (backlog 191c5db9), not as a typed value.
    const inputSources = {};
    tmpl.inputs.forEach((inp) => {
      const el = container.querySelector("#ecm-inp-" + inp.id);
      if (!el || touched.has(inp.id)) return;
      const hintEl = container.querySelector("#ecm-inp-" + inp.id + "-hint");
      const hintText = hintEl ? hintEl.textContent.trim() : "";
      if (hintText.indexOf("✓ from ") === 0)
        inputSources[inp.id] = { source: "building", sourceLabel: hintText.slice(7) };
      else if (hintText.indexOf("Default value") === 0)
        inputSources[inp.id] = { source: "default" };
      else if (!hintText && inp.default != null && sv[inp.id] == null && el.value === String(inp.default))
        inputSources[inp.id] = { source: "default" };
    });
    renderEcmResults(
      templateId,
      results,
      container.querySelector("#ecm-results-wrap"),
      ctx,
      inputs,
      inputSources,
    );

    if (typeof onCalculate === "function")
      onCalculate(templateId, inputs, results);
  });

  // A typed value stays typed: the source marker goes away and the building change keeps the value.
  tmpl.inputs.forEach((inp) => {
    const el = container.querySelector("#ecm-inp-" + inp.id);
    if (el) {
      el.addEventListener("input", () => {
        touched.add(inp.id);
        const hintEl = container.querySelector("#ecm-inp-" + inp.id + "-hint");
        if (hintEl) hintEl.innerHTML = "";
      });
      el.addEventListener("change", () =>
        _ecmValidateInput(el, inp.min, inp.max),
      );
    }
  });
}
/**
 * Render calculation results into a container element.
 * Each output value is clickable and shows the formula that produced it.
 * @param {string} templateId
 * @param {Object} results
 * @param {HTMLElement} container
 * @param {Object|null} projectContext — { projId, buildingId, buildingName } for Save to Project
 * @param {Object|null} inputs — raw input values (for storing with the ECM record)
 */
/* Inject base ECM result cell styles once — these carry the default font-size
   and padding so the zoom rule (#ecm-results-table-wrap td { … }) can override
   them (ID+element specificity beats a class). */
(function _injectEcmResultCSS() {
  if (document.getElementById('ecm-result-cell-styles')) return;
  var s = document.createElement('style');
  s.id = 'ecm-result-cell-styles';
  s.textContent =
    '.ecm-result-cell { font-size:13px; padding:8px 12px; }' +
    '.ecm-result-cell--major { font-size:15px; padding:8px 12px; }' +
    '.ecm-formula-cell { font-size:11px; padding:6px 12px 10px; }';
  document.head.appendChild(s);
})();

function renderEcmResults(templateId, results, container, projectContext, inputs, inputSources) {
  const tmpl = ECM_TEMPLATES[templateId];
  if (!tmpl || !container) return;

  const ctx = projectContext || null;

  const rows = tmpl.outputs
    .map((out) => {
      const val = results[out.id];
      const display =
        val === null || val === undefined
          ? '—'
          : out.unit === 'kWh/yr' || out.unit === 'CFM' || out.unit === 'therms/yr'
            ? typeof val === 'number'
              ? val.toLocaleString()
              : val
            : typeof val === 'number' && !Number.isInteger(val)
              ? val.toFixed(3)
              : val;

      const isMajor = out.id === 'savings_kwh';

      return `
      <tr class="ecm-result-row" style="border-bottom:1px solid var(--border)">
        <td class="ecm-result-cell" style="font-weight:${isMajor ? '700' : '400'};color:${isMajor ? 'var(--text)' : 'var(--text2)'}">
          ${_escHtml(out.label)}
          ${out.unit ? `<span style="font-size:11px;font-weight:400;color:var(--text3);margin-left:4px">${_escHtml(ecmUnitText(out.unit))}</span>` : ''}
          ${out.assumption ? `<div style="font-size:11px;font-weight:400;color:var(--text2);margin-top:3px">${_escHtml(out.assumption)}</div>` : ''}
        </td>
        <td class="${isMajor ? 'ecm-result-cell--major' : 'ecm-result-cell'}" style="text-align:right;font-weight:${isMajor ? '700' : '400'};color:${isMajor ? 'var(--em)' : 'var(--text)'};font-family:var(--mono)">
          ${_escHtml(display)}
        </td>
        <td class="ecm-result-cell" style="text-align:right;width:32px">
          <button class="btn btn-ghost btn-sm"
            style="font-size:10px;padding:2px 6px"
            title="Show formula"
            onclick="_ecmToggleFormula(this,'${_escHtml(out.id)}')">
            ƒ
          </button>
        </td>
      </tr>
      <tr class="ecm-formula-row" id="ecm-formula-${_escHtml(out.id)}" style="display:none">
        <td colspan="3" class="ecm-formula-cell" style="color:var(--text3);font-family:var(--mono);background:var(--s2);border-bottom:1px solid var(--border)">
          ${_escHtml(out.formula || 'No formula trace available.')}
        </td>
      </tr>`;
    })
    .join('');

  // The dollar value of the result: the Energy Savings matrix pricing of the monthly measure (ecmMeasureDollars).
  // A template computes no dollars and no payback of its own (cost lines and the payback are on the measure: computations/cost-lines.js).
  const built = ctx && ctx.projId ? ecmBuildMeasure(ctx.projId, ctx.buildingId, templateId, inputs || {}, results) : null;
  const seenShapes = new Set();
  const shapeLines = built && built.ok
    ? built.shapes
        .filter((s) => {
          const k = s.endUse + '|' + s.sourceLabel;
          if (seenShapes.has(k)) return false;
          seenShapes.add(k);
          return true;
        })
        .map((s) => _escHtml(s.label) + ' profile from ' + _escHtml(s.sourceLabel))
        .join('; ')
    : '';
  const valueHtml = built
    ? built.ok
      ? (() => {
          const dollars = ecmMeasureDollars(ctx.projId, built.measure);
          return `<div style="padding:12px 16px;border-top:1px solid var(--border)">
            <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap">
              <span style="font-size:13px;font-weight:700;color:var(--text)">Savings value</span>
              <span id="ecm-savings-value" style="font-size:15px;font-weight:700;font-family:var(--mono);color:var(--em)">${dollars > 0 ? '$' + Math.round(dollars).toLocaleString() + ' per year' : 'No baseline bill rates yet'}</span>
            </div>
            <div style="font-size:11px;color:var(--text2);margin-top:4px">Priced month by month at this building's baseline-period rates, the same way the Energy Savings matrix prices a measure. Monthly shape: ${shapeLines}.</div>
          </div>`;
        })()
      : `<div id="ecm-savings-value" style="padding:12px 16px;border-top:1px solid var(--border);font-size:12px;color:var(--text2)">${_escHtml(built.reason)}</div>`
    : '';

  const detailHtml = tmpl.detailHtml ? tmpl.detailHtml(results) : '';

  // Build the "Save to Project" + "Add as Measure" footer if a project context is available
  const saveBtnHtml =
    ctx && ctx.projId
      ? `<div style="padding:14px 16px;border-top:1px solid var(--border);display:flex;align-items:center;gap:10px;flex-wrap:wrap">
         <div style="flex:1;min-width:200px">
           <input type="text" id="ecm-save-notes" class="fi" placeholder="Notes (optional — e.g. 'RTU-3 and RTU-4')" style="width:100%;font-size:12px" />
         </div>
         <button class="btn btn-ghost btn-sm" id="ecm-save-to-proj-btn" style="white-space:nowrap">
           Save to ${ctx.buildingName ? _escHtml(ctx.buildingName) : 'Project'}
         </button>
         <span id="ecm-save-status" style="font-size:11px;color:var(--green);display:none">Saved!</span>
         <button class="btn btn-em btn-sm" id="ecm-add-measure-btn" style="white-space:nowrap"${built && built.ok ? '' : ' disabled'}>+ Add as Savings Measure</button>
       </div>`
      : '';

  const _ecmZoomCtrl =
    typeof tableZoomControlHTML === 'function'
      ? tableZoomControlHTML('ecm-results-table-wrap', 'en_ecm_results_zoom', 'ecm-results-zoom-lbl')
      : '';
  container.innerHTML = `
    <div class="card" style="margin-top:4px">
      <div style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:8px">
        <span style="font-size:12px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.5px">Results</span>
        <span style="font-size:11px;color:var(--text3)">— click</span>
        <span style="font-size:11px;font-family:var(--mono);background:var(--s3);padding:1px 6px;border-radius:3px">ƒ</span>
        <span style="font-size:11px;color:var(--text3)">to see formula</span>
        <span style="margin-left:auto">${_ecmZoomCtrl}</span>
      </div>
      <div id="ecm-results-table-wrap">
        <table style="width:100%;border-collapse:collapse">
          <tbody>
            ${rows}
          </tbody>
        </table>
      </div>
      ${detailHtml}
      ${valueHtml}
      ${saveBtnHtml}
    </div>`;

  // Apply persisted zoom to results table
  if (typeof setTableZoom === 'function') {
    requestAnimationFrame(function () {
      setTableZoom('ecm-results-table-wrap', null, 'en_ecm_results_zoom', 'ecm-results-zoom-lbl');
    });
  }

  // Wire Save to Project button
  if (ctx && ctx.projId) {
    const saveBtn = container.querySelector('#ecm-save-to-proj-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        const notesEl = container.querySelector('#ecm-save-notes');
        const notes = notesEl ? notesEl.value.trim() : '';
        const ok = saveEcmToProject(
          ctx.projId,
          ctx.buildingId,
          ctx.buildingName,
          templateId,
          inputs || {},
          results,
          notes,
          inputSources,
        );
        const status = container.querySelector('#ecm-save-status');
        if (ok) {
          saveBtn.textContent = 'Saved';
          saveBtn.disabled = true;
          if (status) status.style.display = 'inline';
          if (typeof showToast === 'function') {
            showToast('ECM saved to project — projected savings updated');
          }
        } else {
          if (typeof showToast === 'function') showToast('Could not save — project not found', 'warn');
        }
      });
    }
    // Wire "Add as Measure" button
    const addMsrBtn = container.querySelector('#ecm-add-measure-btn');
    if (addMsrBtn) {
      addMsrBtn.addEventListener('click', () => {
        const ok = ecmAddAsMeasure(ctx.projId, ctx.buildingId, templateId, inputs || {}, results);
        if (ok) {
          addMsrBtn.textContent = 'Added ✓';
          addMsrBtn.disabled = true;
          if (typeof closeCalcTemplate === 'function') closeCalcTemplate();
        }
      });
    }
  }
}

/* ─── Fan Savings: the unit picker with data levels, and the per-unit result table ─────────────── */

(function _injectFanTableCSS() {
  if (
    typeof document === "undefined" ||
    document.getElementById("ecm-fan-table-styles")
  )
    return;
  var s = document.createElement("style");
  s.id = "ecm-fan-table-styles";
  s.textContent =
    ".fan-tbl-outer { border:1px solid var(--border); border-radius:6px; overflow:hidden; overflow-x:auto; }" +
    ".fan-tbl { width:100%; border-collapse:separate; border-spacing:0; font-size:12px; }" +
    ".fan-tbl th { background:var(--s1); color:var(--text2); font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; padding:8px 10px; text-align:left; border-right:1px solid var(--border); border-bottom:1px solid var(--border2); }" +
    ".fan-tbl td { padding:6px 10px; color:var(--text); border-right:1px solid var(--border); border-bottom:1px solid var(--border); vertical-align:top; font-variant-numeric:tabular-nums; }" +
    ".fan-tbl th:last-child, .fan-tbl td:last-child { border-right:none; }" +
    ".fan-tbl tbody tr:last-child td { border-bottom:none; }" +
    ".fan-tbl td.fan-num, .fan-tbl th.fan-num { text-align:right; }" +
    ".fan-tbl tfoot td { background:var(--s1); font-weight:700; border-top:2px solid var(--border2); border-bottom:none; }" +
    ".fan-lvl { display:inline-block; font-size:10px; font-weight:700; padding:1px 6px; border-radius:8px; border:1px solid var(--border2); margin-top:2px; }" +
    ".fan-lvl-trend { color:var(--green); border-color:var(--green); }" +
    ".fan-lvl-matrix { color:var(--accent); border-color:var(--accent); }" +
    ".fan-lvl-default { color:var(--text2); }" +
    ".fan-how { font-size:10px; color:var(--text2); }";
  document.head.appendChild(s);
})();

// One value with its data level: the value, a level tag in words (colour is never the only cue) and how it was found.
function ecmFanLevelCell(valueText, level, how) {
  const lv = FAN_LEVEL_LABEL[level] || "";
  return (
    (valueText ? "<div>" + _escHtml(valueText) + "</div>" : "") +
    (lv
      ? '<span class="fan-lvl fan-lvl-' +
        _escHtml(level) +
        '">' +
        _escHtml(lv) +
        "</span>"
      : "") +
    (how ? '<div class="fan-how">' + _escHtml(how) + "</div>" : "")
  );
}

// What would refine the estimate, in plain words, from the units that are not yet at a measured trend.
function ecmFanRefineHints(units) {
  const sized = units.filter((u) => u.ok);
  const hints = [];
  const plural = (c, one, many) => c + " " + (c === 1 ? one : many);
  const count = (f) => sized.filter(f).length;
  const noHours = count((u) => u.hoursLevel !== "trend");
  if (noHours)
    hints.push(
      "Import a fan status (or fan enable) trend for " +
        plural(noHours, "unit", "units") +
        " to replace the default run hours.",
    );
  const estimated = count((u) => u.estimate);
  if (estimated)
    hints.push(
      "Fill the amps, a supply fan airflow or a horsepower in the Equipment Matrix for " +
        plural(estimated, "unit", "units") +
        " now estimated from siblings or the national average ventilation share of the building total electricity.",
    );
  const noAmps = count((u) => u.kwLevel !== "trend" && !u.estimate);
  if (noAmps)
    hints.push(
      "Import a fan amps trend, and fill the voltage and phase in the Equipment Matrix, for " +
        plural(noAmps, "unit", "units") +
        " to replace the fan power estimated from airflow, horsepower or amps with an assumed voltage.",
    );
  const unknownDrive = count((u) => u.driveStatus === "unknown" || (u.twoSpeed && u.driveStatus !== "none" && u.driveStatus !== "has"));
  if (unknownDrive)
    hints.push(
      "Set Has variable speed (Yes or No) for " +
        plural(unknownDrive, "unit", "units") +
        " whose drive status is unknown. A drive is counted in the savings total only for a unit set to No.",
    );
  const national = count((u) => u.sizeBasis === "national");
  if (national)
    hints.push(
      plural(national, "unit", "units") +
        " sized by the national average are not in the savings total until you tick Size is right, or the real amps, airflow or horsepower are in the Equipment Matrix.",
    );
  const noSpeed = count((u) => u.vfd === "yes" && u.profile.level !== "trend");
  if (noSpeed)
    hints.push(
      "Import a fan speed trend for " +
        plural(noSpeed, "unit", "units") +
        " that already have a drive (it replaces the default fan power of a unit sized at full speed).",
    );
  const twoNoTrend = count((u) => u.twoSpeed && u.twoSpeed.level !== "trend");
  if (twoNoTrend)
    hints.push(
      "Import the High and Low fan enable trends for " +
        plural(twoNoTrend, "two-speed unit", "two-speed units") +
        ".",
    );
  const noSet = count(
    (u) => u.vfd === "yes" && !u.twoSpeed && u.reset.level !== "trend",
  );
  if (noSet)
    hints.push(
      "Import a duct static pressure setpoint trend for " +
        plural(noSet, "unit", "units") +
        " with a drive.",
    );
  return hints;
}

// The unit picker of the Fan Savings form: one row per sized supply-fan unit of the building, each input with its data
// level. Units that cannot be sized are named in one line under the table.
function ecmFanUnitsFieldHtml(ctx) {
  const wrap = (inner) =>
    '<div id="ecm-fanunits" style="margin-bottom:12px"><div style="font-size:12px;font-weight:600;color:var(--text2);margin-bottom:6px">Fans to include</div>' +
    inner +
    "</div>";
  if (!ctx || !ctx.buildingId)
    return wrap(
      '<div style="font-size:12px;color:var(--text2)">Choose a building to list its supply fans from the Equipment Matrix.</div>',
    );
  const eu = getEndUse(ctx.projId, ctx.buildingId, "fans");
  if (!eu.units)
    return wrap(
      '<div id="ecm-fanunits-none" style="font-size:12px;color:var(--text2)">' +
        _escHtml(eu.sourceLabel) +
        "</div>",
    );
  const byName = (x, y) =>
    String(x.name).localeCompare(String(y.name), undefined, { numeric: true });
  const rows = eu.units
    .filter((u) => u.ok)
    .sort(byName)
    .map((u) => {
      const kwText =
        Math.round(u.kw * 10) / 10 +
        " kW" +
        (u.kwBasis === "full" ? " at full speed" : " while running");
      const hasDrive = u.vfd === "yes";
      const resetApplies = hasDrive && !u.twoSpeed;
      const driveText = hasDrive
        ? "Has a drive"
        : u.driveStatus === "none"
          ? "Constant speed"
          : "Drive status unknown";
      const resetText =
        u.reset.pass === 0
          ? "Already running"
          : u.reset.pass === 1
            ? "None today"
            : Math.round(u.reset.pass * 100) + "% of fans assumed to lack one";
      return (
        "<tr>" +
        '<td><input type="checkbox" class="fan-unit-pick" data-fan-id="' +
        _escHtml(u.id) +
        '" checked aria-label="Include ' +
        _escHtml(u.name) +
        '"></td>' +
        "<td>" +
        _escHtml(u.name || "Unit") +
        '<div class="fan-how">' +
        _escHtml(u.category) +
        "</div></td>" +
        '<td class="fan-num">' +
        ecmFanLevelCell(kwText, u.kwLevel, u.kwHow) +
        (u.sizeBasis === "national"
          ? '<div class="fan-how"><label><input type="checkbox" class="fan-size-confirm" data-fan-id="' +
            _escHtml(u.id) +
            '" aria-label="Size is right: ' +
            _escHtml(u.name) +
            '"> Size is right (national average: not counted until ticked)</label></div>'
          : "") +
        "</td>" +
        '<td class="fan-num">' +
        ecmFanLevelCell(
          Math.round(u.hours).toLocaleString() + " hours per year",
          u.hoursLevel,
          u.hoursHow,
        ) +
        "</td>" +
        "<td>" +
        ecmFanLevelCell(driveText, u.vfdLevel, u.vfdHow) +
        '<div class="fan-how"><label>Has variable speed <select class="fan-hasvfd" data-fan-id="' +
        _escHtml(u.id) +
        '" aria-label="Has variable speed: ' +
        _escHtml(u.name) +
        '">' +
        [["", "Unknown"], ["yes", "Yes"], ["no", "No"]]
          .map(
            (o) =>
              '<option value="' +
              o[0] +
              '"' +
              ((u.hasVfd || "") === o[0] ? " selected" : "") +
              ">" +
              o[1] +
              "</option>",
          )
          .join("") +
        "</select></label></div>" +
        (u.twoSpeed
          ? ""
          : '<div class="fan-how">Speed profile:</div>' +
            ecmFanLevelCell("", u.profile.level, u.profile.how)) +
        "</td>" +
        "<td>" +
        (u.twoSpeed
          ? ecmFanLevelCell(
              Math.round(u.twoSpeed.lowShare * 100) + "% of hours on Low",
              u.twoSpeed.level,
              u.twoSpeed.how,
            )
          : "No") +
        "</td>" +
        "<td>" +
        (resetApplies
          ? ecmFanLevelCell(resetText, u.reset.level, u.reset.how)
          : "Not applicable") +
        "</td>" +
        "</tr>"
      );
    })
    .join("");
  const unsized = eu.units.filter((u) => !u.ok).sort(byName);
  const hints = ecmFanRefineHints(eu.units);
  return wrap(
    '<div id="ecm-fan-enduse" style="font-size:12px;color:var(--text2);margin-bottom:8px">Fan end use of this building: <strong style="color:var(--text)">' +
      Math.round(eu.annual).toLocaleString() +
      " kWh per year</strong>. " +
      _escHtml(eu.sourceLabel) +
      ".</div>" +
      '<div class="fan-tbl-outer"><table class="fan-tbl"><thead><tr><th></th><th>Unit</th><th class="fan-num">Fan power</th><th class="fan-num">Run hours</th><th>Speed drive</th><th>Two-speed fan</th><th>Static pressure reset</th></tr></thead><tbody>' +
      rows +
      "</tbody></table></div>" +
      (unsized.length
        ? '<div id="ecm-fan-unsized" style="font-size:12px;color:var(--text2);margin-top:8px"><strong style="color:var(--text)">Not sized (' +
          unsized.length +
          ")</strong>: " +
          unsized.map((u) => _escHtml(u.name || "Unit")).join(", ") +
          ". Each needs amps, a supply fan airflow or a horsepower in the Equipment Matrix, and no sibling or building total electricity gives an estimate.</div>"
        : "") +
      (hints.length
        ? '<div id="ecm-fan-hints" style="font-size:12px;color:var(--text2);margin-top:8px"><strong style="color:var(--text)">What would refine this estimate</strong><ul style="margin:4px 0 0 18px;padding:0">' +
          hints.map((h) => "<li>" + _escHtml(h) + "</li>").join("") +
          "</ul></div>"
        : ""),
  );
}
// The per-unit result table under the Fan Savings results, with a totals row.
function ecmFanDetailHtml(results) {
  if (!results) return "";
  if (!results.units || !results.units.length)
    return results.note
      ? '<div id="ecm-fan-note" style="padding:12px 16px;border-top:1px solid var(--border);font-size:12px;color:var(--text2)">' +
          _escHtml(results.note) +
          "</div>"
      : "";
  const n = (v) => (v ? Math.round(v).toLocaleString() : "0");
  const tot = results.units.reduce(
    (a, u) => ({
      b: a.b + u.baselineKwh,
      v: a.v + u.vfd,
      t: a.t + u.twoSpeed,
      r: a.r + u.reset,
      s: a.s + u.total,
      p: a.p + (u.possible || 0),
    }),
    { b: 0, v: 0, t: 0, r: 0, s: 0, p: 0 },
  );
  const names = { vfd: "Drive", twoSpeed: "Two-speed drive", reset: "Reset" };
  const why = (u) =>
    Object.keys(u.why || {})
      .map((k) => names[k] + ": " + u.why[k])
      .join("; ");
  const body = results.units
    .map(
      (u) =>
        "<tr><td>" +
        _escHtml(u.name || "Unit") +
        "</td>" +
        '<td class="fan-num">' +
        n(u.baselineKwh) +
        '</td><td class="fan-num">' +
        n(u.vfd) +
        '</td><td class="fan-num">' +
        n(u.twoSpeed) +
        '</td><td class="fan-num">' +
        n(u.reset) +
        '</td><td class="fan-num">' +
        n(u.total) +
        '</td><td class="fan-num">' +
        n(u.possible) +
        '</td><td class="fan-how">' +
        _escHtml(why(u)) +
        "</td></tr>",
    )
    .join("");
  return (
    '<div style="padding:12px 16px;border-top:1px solid var(--border)"><div class="fan-tbl-outer"><table class="fan-tbl" id="ecm-fan-result-tbl"><thead><tr><th>Unit</th><th class="fan-num">Baseline kWh</th><th class="fan-num">Drive kWh saved</th><th class="fan-num">Two-speed drive kWh saved</th><th class="fan-num">Reset kWh saved</th><th class="fan-num">Total kWh saved</th><th class="fan-num">Possible kWh (not counted)</th><th>Not counted because</th></tr></thead><tbody>' +
    body +
    '</tbody><tfoot><tr><td>Total</td><td class="fan-num">' +
    n(tot.b) +
    '</td><td class="fan-num">' +
    n(tot.v) +
    '</td><td class="fan-num">' +
    n(tot.t) +
    '</td><td class="fan-num">' +
    n(tot.r) +
    '</td><td class="fan-num">' +
    n(tot.s) +
    '</td><td class="fan-num">' +
    n(tot.p) +
    "</td><td></td></tr></tfoot></table></div>" +
    (tot.p
      ? '<div id="ecm-fan-possible" class="fan-how" style="margin-top:6px">' +
        (results.possible_drive_kwh
          ? "Possible if no drive is installed: " +
            n(results.possible_drive_kwh) +
            " kWh — confirm drive status to include. "
          : "") +
        (results.possible_size_kwh
          ? "Possible if the national-average size is confirmed: " + n(results.possible_size_kwh) + " kWh. "
          : "") +
        "These are not in the total above.</div>"
      : "") +
    '<div class="fan-how" style="margin-top:6px">Projected from the data on hand (a measured trend, an Equipment Matrix value or a default, shown for each input above). Not measured and verified savings.</div></div>'
  );
}
/* ─── Input Validation Helpers ───────────────────────── */

function _ecmValidateInput(el, min, max) {
  const errEl = document.getElementById(el.id + '-err');
  const val = parseFloat(el.value);
  if (isNaN(val)) {
    _ecmShowFieldError(el, 'Required');
    return false;
  }
  if (min != null && val < min) {
    _ecmShowFieldError(el, 'Min: ' + min);
    return false;
  }
  if (max != null && val > max) {
    _ecmShowFieldError(el, 'Max: ' + max);
    return false;
  }
  el.style.borderColor = '';
  if (errEl) {
    errEl.style.display = 'none';
    errEl.textContent = '';
  }
  return true;
}

function _ecmShowFieldError(el, msg) {
  el.style.borderColor = 'var(--red, #e55)';
  const errEl = document.getElementById(el.id + '-err');
  if (errEl) {
    errEl.style.display = 'block';
    errEl.textContent = msg;
  }
}

function _ecmToggleFormula(btn, outId) {
  const row = document.getElementById('ecm-formula-' + outId);
  if (!row) return;
  const visible = row.style.display !== 'none';
  row.style.display = visible ? 'none' : 'table-row';
  btn.style.opacity = visible ? '.6' : '1';
  btn.style.color = visible ? '' : 'var(--accent)';
}

/* Main view controller (initEcmCalculatorsView, openEcmCalculatorForBuilding, and the
   DOMContentLoaded auto-init) removed 2026-09-22 — the sidebar "ECM Calculators" tab
   they served is gone; the 15 ECM calcs are now launched via the unified Calc Templates
   picker (openCalcTemplates/launchCalcTemplate in calculators.js), which calls
   renderEcmCalculator directly. */
