// tools/test-project/answers-outputs.js: the KNOWN ANSWERS of part "outputs" of tools/verify-test-project.js (utility exports, reports, scorecard, Utility Audit,
// HVAC Load, Energy Savings measures). compute(backup) reads ONLY the fake seed (the backup that tools/test-project/build.js made) and the WRITTEN RULES in the
// comments below. It does not require or call any file of app/, computations/ or lib/ (only node:crypto, for the SHA-1 of the meter UUID).
// Each rule has its source: DL = a line of docs/dashboardlogic.md, REG = _context/research/2026-11-10-calculation-registry.md, CODE-NOTE = a comment next to the rule
// in the site code that states the rule in words (the code is NOT executed here).
'use strict';
const crypto = require('crypto');

const num = (value) => (value === '' || value == null ? 0 : Number(value));
const round = (value, digits) => { const factor = Math.pow(10, digits); return Math.round((Math.abs(value) + 1e-9) * factor) / factor * (value < 0 ? -1 : 1); };
const withCommas = (value, digits) => round(value, digits || 0).toLocaleString('en-US', { minimumFractionDigits: digits || 0, maximumFractionDigits: digits || 0 });

// ---- the fake seed: customer blob, project, buildings, meters ----
function parts(backup) {
  const project = backup.en_projects[0];
  const util = backup['en_utility_' + project.customerId];
  const meters = [];
  util.buildings.forEach((building) => building.meters.forEach((meter) => meters.push({ building, meter })));
  return { project, util, meters };
}

// ---- the Meter UUID of the Meters CSV. Rule (DL "Export Meters (CSV)", CODE-NOTE app/utility-data.js above _companyHubMeterUuid): RFC 4122 version 5 UUID,
// namespace = uuid5(NAMESPACE_URL, "companyhub:meter"), name = the meter id. Same as Python uuid.uuid5. ----
function uuidV5(name, namespaceUuid) {
  const namespaceBytes = Buffer.from(namespaceUuid.replace(/-/g, ''), 'hex');
  const hash = crypto.createHash('sha1').update(Buffer.concat([namespaceBytes, Buffer.from(String(name), 'utf8')])).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
}
const NAMESPACE_URL = '6ba7b811-9dad-11d1-80b4-00c04fd430c8';
const meterUuid = (meterId) => uuidV5(meterId, uuidV5('companyhub:meter', NAMESPACE_URL));

// ---- Buildings CSV: header, one row per building sorted by project then building name (DL "Export Buildings (CSV)": the CSV lists every building of every project) ----
const BUILDINGS_HEADER = 'Project,Project Type,Building Name,Address,Square Footage,Building Type';
function buildingRows(backup) {
  const { project, util } = parts(backup);
  return util.buildings.map((building) => ({ project: project.name, projectType: project.type || '', building: building.name, addressStart: String(building.addr).split(',')[0], sqft: String(building.sqft), type: building.type || '' }))
    .sort((a, b) => a.project.localeCompare(b.project) || a.building.localeCompare(b.building));
}

// ---- Meters CSV: header, one row per meter, every meter "Active" and "Included" (seed: no meter excluded, none inactive) ----
const METERS_HEADER = 'Project,Building Name,Utility Type,Utility Provider,Meter Description,Account Number,Meter Number,Active,Meter UUID,Included in Baseline';
function meterRows(backup) {
  const { project, meters } = parts(backup);
  return meters.map(({ building, meter }) => ({ project: project.name, building: building.name, commodity: meter.commodity, provider: meter.provider, account: String(meter.account), meterNumber: String(meter.meter || ''), active: 'Active', uuid: meterUuid(meter.id), included: 'Included', id: meter.id }));
}

// ---- Bills export: every bill of the chosen meters, field by field from the seed ----
function billsOf(backup, meterId) {
  const { meters } = parts(backup);
  const found = meters.find((entry) => entry.meter.id === meterId);
  return found ? found.meter.bills : [];
}

// ---- Regression CSV of an electric meter. Rule (DL "Regression CSV", CODE-NOTE app/utility-data.js exportRegrCSV): one row per month with the use, the
// cooling degree days (CDD), the use per day and the CDD per day, and the fit use/day = intercept + slope x CDD/day over the baseline months (least squares).
// The seed is exactly linear (build.js: kWh = 100 per day + 20 per CDD), so the fit is slope 20 and intercept 100 per day. ----
function regression(backup, meterId) {
  const { project, meters } = parts(backup);
  const found = meters.find((entry) => entry.meter.id === meterId);
  const weather = backup['en_wdd_' + project.zip];
  const cddOf = (ym) => weather.find((row) => row.ym === ym).cdd;
  const months = found.meter.baseline.months;
  const points = found.meter.bills.filter((bill) => months.includes(bill.start.slice(0, 7))).map((bill) => {
    const days = num(bill.numberOfDays);
    return { ym: bill.start.slice(0, 7), days, usage: num(bill.kwh), cdd: cddOf(bill.start.slice(0, 7)), x: cddOf(bill.start.slice(0, 7)) / days, y: num(bill.kwh) / days };
  });
  const n = points.length;
  const meanX = points.reduce((s, p) => s + p.x, 0) / n, meanY = points.reduce((s, p) => s + p.y, 0) / n;
  const slope = points.reduce((s, p) => s + (p.x - meanX) * (p.y - meanY), 0) / points.reduce((s, p) => s + (p.x - meanX) * (p.x - meanX), 0);
  return { points, slope, intercept: meanY - slope * meanX, cddOf };
}

// ---- Energy: kBtu = kWh x 3.412 + therms x 100 + propane gallons x 91.452 (REG E1); EUI = kBtu / square feet (REG E2) ----
const PROPANE_THERMS_PER_GALLON = 0.91452; // 91.452 kBtu per gallon / 100 kBtu per therm (REG E1)
const kBtuOf = (kwh, therms, gallons) => kwh * 3.412 + therms * 100 + gallons * 91.452;

// ---- Utility Audit (DL 2026-09-06 and 2026-12-22): per building, the sum of the 12 NEWEST bill rows of EACH meter: kWh and $ (electric), therms and $ (gas),
// gallons and $ (propane), $ only for water; total $ = all commodities; EUI = kBtu of electric, gas and propane / square feet; campus EUI = sum of kBtu / sum of
// square feet. A propane delivery is one bill (the 12 newest deliveries = the 12 rows). The gas $ of the site is the gas charge only, without the customer charge: owner decision
// UA-D1 (2026-12-23, the pending decisions file) is open; until the answer the known answer follows the rule that the site has. ----
function utilityAudit(backup) {
  const { util } = parts(backup);
  const buildings = util.buildings.map((building) => {
    const row = { name: building.name, sqft: num(building.sqft), electric: { kwh: 0, cost: 0 }, gas: { therms: 0, cost: 0 }, propane: { gal: 0, cost: 0 }, other: 0, total: 0, bills: {} };
    building.meters.forEach((meter) => {
      const newest = meter.bills.slice().sort((a, b) => a.start.localeCompare(b.start)).slice(-12);
      row.bills[meter.id] = newest.map((bill) => bill.start.slice(0, 7));
      newest.forEach((bill) => {
        const cost = num(meter.commodity === 'Gas' ? bill.gasCharge : bill.totalCost);
        row.total += cost;
        if (meter.commodity === 'Electric') { row.electric.kwh += num(bill.kwh); row.electric.cost += cost; }
        else if (meter.commodity === 'Gas') { row.gas.therms += num(bill.therms); row.gas.cost += cost; }
        else if (meter.commodity === 'Propane') { row.propane.gal += num(bill.gallonsDelivered); row.propane.cost += cost; }
        else row.other += cost;
      });
    });
    row.kBtu = kBtuOf(row.electric.kwh, row.gas.therms, row.propane.gal);
    row.eui = row.kBtu / row.sqft;
    return row;
  });
  const campusKBtu = buildings.reduce((s, b) => s + b.kBtu, 0), campusSqft = buildings.reduce((s, b) => s + b.sqft, 0);
  return { buildings, campus: { sqft: campusSqft, total: buildings.reduce((s, b) => s + b.total, 0), eui: campusKBtu / campusSqft } };
}

// ---- Building Scorecard of building 1 (DL "Building Scorecard"; CODE-NOTE app/utility-data.js buildingAnnualUse: the 12 months in a row that end at the newest
// month with a bill of every metered fuel; every one of the 12 months must be complete, else the scorecard shows a dash). Seed: building 1 has all bills in 2026
// (window = the year 2026, label "2026"); building 2 misses the gas bill of May 2026 in every window of 12 months that ends in 2026, so it shows dashes.
// Gauges: EUI (whole number), cost per square foot ($0.00), load factor = kWh / (peak kW x hours of the bill periods) (CODE-NOTE computations/energy-analysis.js). ----
function scorecardUse(backup, buildingId, year) {
  const { util } = parts(backup);
  const building = util.buildings.find((entry) => entry.id === buildingId);
  const inYear = (bill) => bill.start.slice(0, 4) === year;
  const sum = { kwh: 0, therms: 0, gallons: 0, cost: 0, hours: 0, peakKw: 0, billedPeakKw: 0, complete: true };
  const nextMonth = (ym) => { const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)); return m === 12 ? (y + 1) + '-01' : y + '-' + String(m + 1).padStart(2, '0'); };
  building.meters.forEach((meter) => {
    let bills = meter.bills.filter(inYear);
    if (meter.commodity === 'Propane') {
      // CODE-NOTE app/utility-data.js _udMonthComplete: propane never makes a month incomplete; "its gallons are summed over the months of the window". A delivery pays the month
      // before it (REG M-PRO, build.js): the use of month M sits on the delivery dated the 1st of M+1. The window months are Jan to Dec of the year, so the deliveries are Feb of the year to Jan of the next.
      bills = []; for (let m = 1; m <= 12; m++) { const pay = year + '-' + String(m).padStart(2, '0'); const delivery = meter.bills.find((bill) => bill.start.slice(0, 7) === nextMonth(pay)); if (delivery) bills.push(delivery); }
    } else if (meter.commodity !== 'Water' && bills.length < 12) sum.complete = false;
    bills.forEach((bill) => {
      if (meter.commodity === 'Water') return; // CODE-NOTE buildingAnnualUse reads Electric, Gas and Propane meters only
      sum.cost += num(bill.totalCost);
      if (meter.commodity === 'Electric') { sum.kwh += num(bill.kwh); sum.hours += num(bill.numberOfDays) * 24; sum.peakKw = Math.max(sum.peakKw, num(bill.demandKW)); sum.billedPeakKw = Math.max(sum.billedPeakKw, num(bill.billedKW)); }
      if (meter.commodity === 'Gas') sum.therms += num(bill.therms);
      if (meter.commodity === 'Propane') sum.gallons += num(bill.gallonsDelivered);
    });
  });
  sum.kBtu = kBtuOf(sum.kwh, sum.therms, sum.gallons);
  sum.eui = sum.kBtu / num(building.sqft);
  sum.costPerSqft = sum.cost / num(building.sqft);
  sum.loadFactor = sum.kwh / (sum.peakKw * sum.hours);
  sum.loadFactorBilled = sum.kwh / (sum.billedPeakKw * sum.hours);
  return sum;
}

// ---- HVAC Load Estimate, method "Nameplate" (CODE-NOTE app/calculators.js computeHvacLoadEstimate, the labels of the tab): cooling kWh = tons x kW per ton x full-load hours;
// heating therms = (MBH x 1000 / 100000 Btu per therm / efficiency) x full-load hours; the building's billed use replaces the estimated total, and
// HVAC share = (cooling + electric heating kWh) / estimated total kWh (gas: heating therms / estimated total therms). ----
function hvacNameplate(inputs, billedBaselineKwh, billedBaselineTherms) {
  const coolKwh = inputs.coolTons * inputs.coolKwTon * inputs.coolEFLH;
  const heatTherms = (inputs.heatMBH * 1000 / 100000 / inputs.heatEff) * inputs.heatEFLH;
  const estimatedKwh = coolKwh + inputs.otherKwh, estimatedTherms = heatTherms + inputs.otherGas;
  const kwhPct = coolKwh / estimatedKwh, gasPct = heatTherms / estimatedTherms;
  return { coolKwh, heatTherms, kwhPct, gasPct, hvacKwh: billedBaselineKwh * kwhPct, nonHvacKwh: billedBaselineKwh - billedBaselineKwh * kwhPct, hvacTherms: billedBaselineTherms * gasPct, nonHvacTherms: billedBaselineTherms - billedBaselineTherms * gasPct };
}
const HVAC_INPUTS = { coolTons: 20, coolKwTon: 1, coolEFLH: 1000, heatMBH: 500, heatEff: 0.8, heatEFLH: 1000, heatFuel: 'gas', lightW: 0, lightHrs: 0, plugW: 0, plugHrs: 0, otherKwh: 20000, otherGas: 3125 };
// with these inputs: cooling 20,000 kWh, heating (500 x 1000 / 100000 / 0.8) x 1000 = 6,250 therms; cooling share 20,000 / 40,000 = 50 percent, gas share 6,250 / 9,375 = 66.67 percent

// ---- the frozen baseline of a meter: the baseline year kWh by calendar month, from the seed bills of the baseline months ----
function baselineByMonth(backup, meterId) {
  const { meters } = parts(backup);
  const found = meters.find((entry) => entry.meter.id === meterId);
  const field = { Electric: 'kwh', Gas: 'therms', Water: 'waterUsage', Propane: 'gallonsDelivered' }[found.meter.commodity];
  // a propane bill is a delivery on the 1st of a month: it pays for the use of the month before (M-PRO)
  const useMonth = (bill) => {
    const [year, month] = bill.start.slice(0, 7).split('-').map(Number);
    if (found.meter.commodity !== 'Propane') return bill.start.slice(0, 7);
    return month === 1 ? year - 1 + '-12' : year + '-' + String(month - 1).padStart(2, '0');
  };
  const out = {};
  found.meter.bills.filter((bill) => found.meter.baseline.months.includes(useMonth(bill))).forEach((bill) => { out[useMonth(bill).slice(5, 7)] = num(bill[field]); });
  return out;
}

// ---- Presented figures (DL "Mark as presented to client", REG S3b): the typed figures lock for the period; the report then prints them ----
const PRESENTED = { documentName: 'Test Q1 2026 Quarterly Report', buildings: { 'Test Building 1': 1234, 'Test Building 2': 567 }, total: 1801 };

// ---- Setpoint options of the Baseline + Savings Report. Rule (written in the report, "BAS Savings Calculation - Setpoints & Method"): baseload = the mean of the 3 lowest months;
// cooling kWh of a month = billed kWh above the electric baseload; heating therms = billed therms (natural gas + propane as therms) above the gas baseload; cooling demand = billed kW above
// the demand floor, June to September only; percent = share of the occupied hours x zones with an actuator / zones x percent per degree x degrees of change.
// Therms saved = the unoccupied setback therms by the heating share of the month less heating therms x heating percent. Quantities at 2 decimals, each dollar part to the cent, then added. ----
function setpointOptions(backup, basis, rates, options) {
  const calendar = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));
  const kwhByMonth = baselineByMonth(backup, 'mTpElec1'), gasByMonth = baselineByMonth(backup, 'mTpGas1'), propaneByMonth = baselineByMonth(backup, 'mTpProp1');
  const kwh = calendar.map((mm) => kwhByMonth[mm]), therms = calendar.map((mm) => gasByMonth[mm] + propaneByMonth[mm] * PROPANE_THERMS_PER_GALLON);
  const electricMeter = parts(backup).meters.find((entry) => entry.meter.id === 'mTpElec1').meter;
  const kw = calendar.map((mm) => num(electricMeter.bills.find((bill) => bill.start.slice(0, 7) === '2025-' + mm).billedKW));
  const baseload = (list) => list.slice().sort((a, b) => a - b).slice(0, 3).reduce((s, v) => s + v, 0) / 3;
  const above = (list) => list.map((v) => Math.max(0, v - baseload(list)));
  const sum = (list) => list.reduce((s, v) => s + v, 0);
  const cooling = above(kwh), heating = above(therms), summer = (i) => i >= 5 && i <= 8;
  const cents = (v) => Math.sign(v) * Math.round(Math.abs(v) * 100 + 1e-6) / 100;
  const perDegree = (basis.zonesActive / basis.zonesTotal) * (basis.pctPerDegF / 100);
  return { electricBaseload: baseload(kwh), gasBaseload: baseload(therms), options: options.map((option) => {
    const coolShare = (basis.occCoolSharePct / 100) * perDegree * (option.coolSP - basis.curOccCool);
    const heatShare = (basis.occHeatSharePct / 100) * perDegree * (option.heatSP - basis.curOccHeat);
    const months = calendar.map((mm, i) => {
      const saved = { therms: cents((basis.unoccNetTherms * heating[i]) / sum(heating) - heating[i] * heatShare), kwh: cents(cooling[i] * coolShare), kw: summer(i) ? cents(Math.max(0, kw[i] - basis.demandFloorKw) * coolShare) : 0 };
      const season = summer(i) ? 'Summer' : 'Winter';
      return Object.assign(saved, { gasDollars: cents(saved.therms * rates['gas' + season]), energyDollars: cents(saved.kwh * rates['kwh' + season]), demandDollars: cents(saved.kw * rates['kw' + season]) });
    });
    const year = {};
    Object.keys(months[0]).forEach((key) => { year[key] = cents(sum(months.map((month) => month[key]))); });
    year.total = cents(year.gasDollars + year.energyDollars + year.demandDollars);
    year.client = cents((year.total * basis.clientSharePct) / 100);
    year.csc = cents(year.total - year.client);
    return Object.assign({}, option, { months, year });
  }) };
}

// ---- Monthly Estimated Savings of the Service Proposal options. Rules (REG "monthly savings method"; decisions C-2026-12-08-1, C-2026-12-09-1): the yearly saving of a measure by the use of the
// building in the month (fan saving) or by the hours of the typical year in which the measure works (pump saving); dollars = quantity x cost / use of the newest 12 complete bill months.
//   Duct static pressure reset (Test Building 2: 1 of its 2 air units can have it) = kWh of the year x fan share 19/128 (EIA CBECS 2018 table E5, education) x (1 - (0.10 + 0.90 x 0.8^1.5)) x 0.70.
//   Hot water pump reset (Test Building 1) = kW x (1 - 0.8^1.5) x occupied hours below 55 F; gpm = square feet x 30 / (500 x 20 F), kW = gpm x 60 ft / (3,960 x 0.72) x 0.746 / 0.91.
//     Occupied hours: 8:00 to 18:00 (no schedule in the seed), typical year of Kansas City (weather data file of the site, city 4).
//   Building power meter (Test Building 1) = 5 percent (LBNL-3643E) of the Actual kW x the kW rate of the month, dollars only. The kW rate = each kW charge over its own kW (REG S1b). ----
function monthlySavings(backup) {
  const fs = require('fs'), path = require('path');
  const weather = new Function(fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'data', 'bas-weather-bins.js'), 'utf8') + '\nreturn BAS_WEATHER_BINS;')();
  const { meters } = parts(backup);
  const yearBills = (id) => meters.find((entry) => entry.meter.id === id).meter.bills.filter((bill) => bill.start.slice(0, 4) === '2026').sort((a, b) => a.start.localeCompare(b.start));
  const sum = (list) => list.reduce((s, v) => s + v, 0);
  const electric = (id) => { const bills = yearBills(id); const kwh = bills.map((bill) => num(bill.kwh)); return { bills, kwh, rate: sum(bills.map((bill) => num(bill.totalCost))) / sum(kwh) }; };
  const one = electric('mTpElec1'), two = electric('mTpElec2');
  // the utility cost of a month = the bill totals of the month; a propane delivery of the 1st of a month pays for the month before it (rule M-PRO, answers.py): the use of December 2026 has no delivery yet
  const monthOf = (day) => Number(day.slice(5, 7)) - 1;
  const cost = new Array(12).fill(0);
  meters.filter(({ meter }) => ['Electric', 'Gas'].includes(meter.commodity)).forEach(({ meter }) => yearBills(meter.id).forEach((bill) => { cost[monthOf(bill.start)] += num(bill.totalCost); }));
  meters.filter(({ meter }) => meter.commodity === 'Propane').forEach(({ meter }) => yearBills(meter.id).filter((bill) => monthOf(bill.start) > 0).forEach((bill) => { cost[monthOf(bill.start) - 1] += num(bill.totalCost); }));
  const powerCut = 1 - Math.pow(0.8, 1.5);
  const fanYear = sum(two.kwh) * (19 / 128) * (1 - (0.1 + 0.9 * Math.pow(0.8, 1.5))) * 0.7 * (1 / 2);
  const fanKwh = two.kwh.map((v) => (fanYear * v) / sum(two.kwh));
  const pumpKw = ((50000 * 30) / (500 * 20)) * 60 / (3960 * 0.72) * 0.746 / 0.91;
  const heatingHours = weather.cities[4].temp.map((bins) => sum(bins.map((hours, bin) => (weather.bins[bin] < 55 ? sum(hours.slice(8, 18)) : 0))));
  const pumpKwh = heatingHours.map((hours) => pumpKw * powerCut * hours);
  return {
    fanKwh, pumpKwh, cost,
    dollars: {
      'Duct Static Pressure Reset': fanKwh.map((v) => v * two.rate),
      'Hot Water Pump Differential Pressure Reset': pumpKwh.map((v) => v * one.rate),
      'Building power meter': one.bills.map((bill) => 0.05 * num(bill.demandKW) * (num(bill.demandCharge) / num(bill.billedKW) + num(bill.facilitiesCharge) / num(bill.facKW))),
    },
    options: { Recommended: ['Duct Static Pressure Reset', 'Building power meter'], 'Full-Scope': ['Hot Water Pump Differential Pressure Reset', 'Duct Static Pressure Reset', 'Building power meter'] },
  };
}

module.exports = { setpointOptions, monthlySavings, num, round, withCommas, parts, meterUuid, BUILDINGS_HEADER, buildingRows, METERS_HEADER, meterRows, billsOf, regression, kBtuOf, utilityAudit, scorecardUse, hvacNameplate, HVAC_INPUTS, baselineByMonth, PROPANE_THERMS_PER_GALLON, PRESENTED };

// NEGATIVE CONTROL: with TP_BREAK set, the meter UUID rule is planted wrong (one character of the namespace name) and one typed presented figure is wrong. The run must then FAIL.
if (process.env.TP_BREAK) {
  PRESENTED.buildings['Test Building 1'] = 1235;
  module.exports.meterUuid = (meterId) => uuidV5(meterId, uuidV5('companyhub:meterX', NAMESPACE_URL));
  module.exports.meterRows = (backup) => meterRows(backup).map((row) => Object.assign({}, row, { uuid: module.exports.meterUuid(row.id) }));
}
