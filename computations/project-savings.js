/* computations/project-savings.js - the ONE total of project savings (2026-11-27, single source of truth for savings).

   A project has ONE list of measures: the hand-entered measures of the Energy Savings matrix (sd.measures, priced by calcMeasureDollars) and the
   DERIVED measures: the savings items of the Service Proposal estimate (computations/measure-savings.js, msEstimate), computed on read from the
   Cost Estimate rows, never stored. A derived measure is tagged source 'proposal:<key>' and carries its option membership
   { compliance, recommended, fullScope, 'optional:<tier>' (one per optional Zone CO2 section) }.

   Owners in this file (every page, report and export calls these; none computes its own copy):
     psBuildingUse / psRateOf / psProjectGasRate / psBuildingRates / psBlendedMeasureRates   the ONE rate reader of an estimate: the building's
                    blended rate of its newest 12 complete bill months (cost / use); a building with no gas meter takes the mean gas rate of the
                    buildings of the project that have one.
     psDollars      quantities x rate, priced through calcMeasureDollars (app/energy-savings.js, the one pricing rule of a matrix measure)
     psRollUp       a list of items to the total: the overlap rule, the per building roll-up, the payback (simplePayback), the display values
     psSavings      the total of ONE option of the derived list (psRollUp over the members of the option)
     psExternalUse  the end-use quantities of a hand-entered ECM measure, which reduce the derived measures of the same building
   Payback is simplePayback (computations/cost-lines.js). Overlap per building and end use: what is left after several measures = the product of
   (1 - saving / end-use base), not the sum; an override and its own sequence count once (msReleases). Estimates only: ONE value, the Estimated one (internal key 'likely').
   Loaded after computations/cost-lines.js and computations/measure-savings.js. */

var PS_OPTIONS = ['compliance', 'recommended', 'fullScope']; // option keys of a derived measure; each optional Zone CO2 section has its own key 'optional:<tier>' (derived.optionalSections)
// The end use names of the ECM Calculator (computations/end-use.js) as the end uses of msEstimate (byUse).
var PS_ENDUSE_TO_MS = { cooling: 'cool', heatingGas: 'heatGas', heatingElectric: 'heatEl' };

// ── Display rounding: dollars to the nearest $100, payback to whole years (at least 1). ──
function psRound100(v) {
  return Math.round(v / 100) * 100;
}
function psYears(y) {
  return y === null || y === undefined ? null : Math.max(1, Math.round(y));
}

// ── The rate reader ──
// The newest 12 complete bill months of a building of the project (buildingAnnualUse), or null.
function psBuildingUse(projId, name) {
  var ud =
    typeof _a36UtilityBuilding === 'function' && typeof buildingAnnualUse === 'function'
      ? _a36UtilityBuilding({ project: { id: projId } }, { name: name })
      : null;
  return ud ? buildingAnnualUse(projId, ud.id) : null;
}
// The blended rate of a fuel: cost / use (null when either is missing).
function psRateOf(cost, use) {
  return cost > 0 && use > 0 ? cost / use : null;
}
// The mean gas rate of the buildings of the project that have a gas meter: the gas rate of a building with none. 0 when none has one.
function psProjectGasRate(projId) {
  var rates = [];
  ((typeof getUDBldgs === 'function' && getUDBldgs(projId)) || []).forEach(function (ub) {
    var u = typeof buildingAnnualUse === 'function' ? buildingAnnualUse(projId, ub.id) : null;
    var g = u && u.hasGas ? psRateOf(u.gasCost, u.therms) : null;
    if (g) rates.push(g);
  });
  return rates.length
    ? rates.reduce(function (x, y) {
        return x + y;
      }, 0) / rates.length
    : 0;
}
// The rates of a building from its use (buildingAnnualUse): { use, elec, gas } or null (no electric rate). gas = null when there is none.
function psRatesOfUse(projId, use) {
  var elec = use ? psRateOf(use.electricCost, use.kwh) : null;
  if (!use || !elec) return null;
  var gas = use.hasGas ? psRateOf(use.gasCost, use.therms) : psProjectGasRate(projId) || null;
  return { use: use, elec: elec, gas: gas };
}
function psBuildingRates(projId, name) {
  return psRatesOfUse(projId, psBuildingUse(projId, name));
}
// The rate set of a matrix measure that has no rate at all (calcMeasureDollars format), from the building's blended rates, or null.
// bldgId = the utility building id of the measure.
function psBlendedMeasureRates(projId, bldgId) {
  var use = bldgId && typeof buildingAnnualUse === 'function' ? buildingAnnualUse(projId, bldgId) : null;
  var r = psRatesOfUse(projId, use);
  if (!r) return null;
  return { kwhSummer: r.elec, kwhWinter: r.elec, thermRate: r.gas || 0 };
}

// ── Pricing: quantities x the blended rate, through the one matrix pricing rule (calcMeasureDollars: each month's quantity x that month's rate) ──
// unitCost = { elec, gas } ($ per kWh, $ per therm). A flat year (quantity / 12 a month) at one rate = quantity x rate.
function psUnitRates(unitCost) {
  return { kwhSummer: unitCost.elec || 0, kwhWinter: unitCost.elec || 0, thermRate: unitCost.gas || 0 };
}
function psDollars(kwh, therms, unitCost) {
  var rates = psUnitRates(unitCost);
  var flat = function (q) {
    return Array(12).fill((q || 0) / 12);
  };
  return calcMeasureDollars({ kwh: flat(kwh), gas: flat(therms) }, rates).total;
}

// psMonthlyDollars(kwh12, therms12, unitCost): the 12 monthly dollar values of 12 monthly quantities, each month's quantity x that month's rate
// (the same calcMeasureDollars call and the same blended rate as psDollars, so the 12 values add up to the yearly dollars of the same quantities).
function psMonthlyDollars(kwh12, therms12, unitCost) {
  return calcMeasureDollars({ kwh: kwh12, gas: therms12 }, psUnitRates(unitCost)).monthly.map(function (m) {
    return m.total;
  });
}
// The Q1 to Q4 sums of 12 monthly values.
function psQuarters(v12) {
  return [0, 3, 6, 9].map(function (s) {
    return v12[s] + v12[s + 1] + v12[s + 2];
  });
}

/* psBuildingSlices(b): the slices (msMonthlyQty) of the yearly saving of ONE building after the overlap rule (a building of psRollUp): per end use, the saved quantity of the overlap
   shared among the measures of that end use by what each of them saves (the room CO2 sensors are one of them), each part with the hours of its own measure; what is no part of the
   overlap (an end use of the room CO2 sensors with no base) is the rest of the yearly quantity and has no hours (it splits by the building use of the month). The slices add up
   to the building kWh and therms. */
function psBuildingSlices(b) {
  var slices = [];
  var kwhLeft = b.kwh.likely;
  var thermsLeft = b.therms.likely;
  ((b.overlap && b.overlap.likely) || []).forEach(function (o) {
    var fuel = msUseFuel(o.use);
    var partsSaved = o.parts.reduce(function (s, p) { return s + p.saved; }, 0);
    if (partsSaved === 0) return; // a net negative end use (setpoints that cost heating) keeps the hours of its parts too, so it lands in the months of that use (v453)
    o.parts.forEach(function (p) {
      slices.push({ use: o.use, fuel: fuel, qty: (o.saved * p.saved) / partsSaved, hours: p.hours || null, what: p.hoursWhat || null });
    });
    if (fuel === 'therms') thermsLeft -= o.saved;
    else kwhLeft -= o.saved;
  });
  slices.push({ use: 'room CO2 sensors', fuel: 'kwh', qty: kwhLeft, hours: null, what: null });
  slices.push({ use: 'room CO2 sensors', fuel: 'therms', qty: thermsLeft, hours: null, what: null });
  return slices;
}

/* psMonthlyTable(est, useOf): the Monthly Estimated Savings of ONE option of the Service Proposal (Matt 2026-12-09; the layout of the reference savings workbook "Savings"
   sheet: one row per measure, a total, the utility cost, the projected cost, the savings share; months, year, quarters). No new saving: it splits the
   yearly quantities the owners already return (msEstimate through psRollUp) with msMonthlySplit and prices each month with psMonthlyDollars.
   est = the option estimate (_pricingOptionSavingsEstimate: items, co2, buildings). useOf(buildingName) = { label, kwh[12], therms[12], cost[12] } (the use and
   cost of each calendar month, January to December; app/utility-data.js buildingAnnualMonths) or null.
   Returns { complete, reason, year, lines, measures, buildings, overlap, total, cost, projected, share, annual }:
     lines      one per measure and building: { label, building, annualKwh, annualTherms, kwh12, therms12, usd12, total, rate }  (each measure alone); a demand limiting line has
                0 kWh and 0 therms and also demand = { kw12, charge12, share }: usd12 = charge12 x share (msPowerMeter)
     measures   one per measure label (all buildings added): { label, usd12, total }
     buildings  one per building with a saving (or a net cost): { building, useKwh12, useTherms12, thermsFrom (text when the building has no gas meter and takes the gas months of the other buildings), monthsFrom (text 'annual bills, monthly share by weather' or 'annual bills split by days' when a bill of over 62 days is shared over its months; null otherwise), cost12, rate, annualKwh, annualTherms (after the overlap rule), kwh12, therms12, usd12, total, label }
     overlap    12 values: the total minus the measures (the end uses that more than one measure saves count once)
     total      12 values of the option total, one building at a time (after the overlap rule); cost = the utility cost of those buildings; projected = cost - total
     share      the 12 values of total / cost;  annual = { total (sum of the 12 months), estimate (psRollUp total of the option), cost, projected, share }
   Quarters of any 12 values: psQuarters. */
function psMonthlyTable(est, useOf) {
  var out = { complete: false, reason: '', year: null, lines: [], measures: [], buildings: [], overlap: null, total: null, cost: null, projected: null, share: null, annual: null };
  if (!est || !est.items) return out;
  var cache = {};
  var use = function (name) {
    if (!(name in cache)) cache[name] = useOf(name) || null;
    return cache[name];
  };
  var sum12 = function (a) {
    return a.reduce(function (x, y) {
      return x + y;
    }, 0);
  };
  // A building with no gas use (no gas meter) that has a therms saving takes the gas use by month of the other buildings of the option, the same
  // convention as its gas rate (the mean gas rate of the buildings with a gas meter). Returns the use of the building with that gas shape, or the use as is.
  var gasShape = null;
  var useForTherms = function (u, therms) {
    if (!u || !(therms !== 0) || sum12(u.therms) > 0) return u;
    if (gasShape === null) {
      gasShape = new Array(12).fill(0);
      (est.buildings || []).forEach(function (b) {
        var bu = use(b.building);
        if (bu && sum12(bu.therms) > 0) gasShape = gasShape.map(function (v, i) { return v + bu.therms[i]; });
      });
    }
    return sum12(gasShape) > 0 ? { label: u.label, kwh: u.kwh, therms: gasShape, cost: u.cost, thermsFrom: 'the gas use of the other buildings of the option (this building has no gas meter)', monthsFrom: u.monthsFrom || null } : u;
  };
  var rateOf = {};
  est.items.forEach(function (it) {
    if (it.unitCost && !rateOf[it.building]) rateOf[it.building] = it.unitCost;
  });
  var bad = function (why) {
    if (!out.reason) out.reason = why;
  };
  // Each source = one measure (or the room CO2 sensors) of one building, with its slices: the yearly quantity of each end use and, where the model has them, the hours of
  // each month in which that part works (msCaseSlices). A part with no hours splits by the building use of the month (msMonthlyQty, the ONE split).
  var src = [];
  est.items.forEach(function (it) {
    if (it.claimed && !it.exempt && it.hasData) src.push({ label: it.label || it.key, building: it.building, kwh: it.kwh.likely, therms: it.therms.likely, demand12: it.ms && it.ms.likely ? it.ms.likely.demandUsd12 || null : null, demandInputs: it.ms && it.ms.likely ? it.ms.likely.demandInputs || null : null, slices: it.ms && it.ms.likely ? msCaseSlices(it.ms.likely) : null });
  });
  (est.co2 || []).forEach(function (c) {
    // The room CO2 saving cuts outdoor air: its parts split by the heating and cooling hours like the other measures (msCaseSlices); no parts = the use of the building.
    if (c.hasData) src.push({ label: 'Room CO2 sensors: occupancy-based ventilation', building: c.building, kwh: c.kwh.likely, therms: c.therms.likely, slices: c.byUse && c.byUse.likely ? msCaseSlices({ byUse: c.byUse.likely, monthly: c.monthly }) : null });
  });
  var zero12 = function () {
    return new Array(12).fill(0);
  };
  var add12 = function (a, b, sign) {
    return a.map(function (v, i) {
      return v + (sign || 1) * b[i];
    });
  };
  var byLabel = {};
  src.forEach(function (s) {
    if (s.demand12) {
      // the demand limiting dollars of a power meter (msPowerMeter): 12 dollar months of billed kW, no energy and no rate to apply
      var dline = { label: s.label, building: s.building, annualKwh: 0, annualTherms: 0, kwh12: zero12(), therms12: zero12(), usd12: s.demand12.slice(), total: sum12(s.demand12), rate: rateOf[s.building], slices: [], demand: s.demandInputs };
      out.lines.push(dline);
      var dm = byLabel[s.label];
      if (!dm) {
        dm = byLabel[s.label] = { label: s.label, usd12: zero12(), total: 0 };
        out.measures.push(dm);
      }
      dm.usd12 = add12(dm.usd12, dline.usd12);
      dm.total += dline.total;
      return;
    }
    if (!(s.kwh > 0 || s.therms > 0 || s.kwh < 0 || s.therms < 0)) return;
    var u = useForTherms(use(s.building), s.therms);
    var rate = rateOf[s.building];
    if (!u || !rate) return bad('no bill months or no rate for ' + s.building);
    var slices = s.slices || [{ fuel: 'kwh', qty: s.kwh, hours: null }, { fuel: 'therms', qty: s.therms, hours: null }];
    var split = msMonthlyQty(slices, u.kwh, u.therms);
    if (!split) return bad('no use in the months of ' + s.building);
    var kwh12 = split.kwh12;
    var therms12 = split.therms12;
    var usd12 = psMonthlyDollars(kwh12, therms12, rate);
    var line = { label: s.label, building: s.building, annualKwh: s.kwh, annualTherms: s.therms, kwh12: kwh12, therms12: therms12, usd12: usd12, total: usd12.reduce(function (x, y) { return x + y; }, 0), rate: rate, slices: slices };
    out.lines.push(line);
    var m = byLabel[s.label];
    if (!m) {
      m = byLabel[s.label] = { label: s.label, usd12: zero12(), total: 0 };
      out.measures.push(m);
    }
    m.usd12 = add12(m.usd12, usd12);
    m.total += line.total;
  });
  var total = zero12();
  var cost = zero12();
  (est.buildings || []).forEach(function (b) {
    if (!b.hasData || b.usd.likely === 0) return; // a building with a net cost (setpoints that cost heating) counts: it is in the yearly total
    var u = useForTherms(use(b.building), b.therms.likely);
    var rate = rateOf[b.building];
    if (!u || !rate) return bad('no bill months or no rate for ' + b.building);
    var slices = psBuildingSlices(b);
    var split = msMonthlyQty(slices, u.kwh, u.therms);
    if (!split) return bad('no use in the months of ' + b.building);
    var kwh12 = split.kwh12;
    var therms12 = split.therms12;
    var usd12 = psMonthlyDollars(kwh12, therms12, rate);
    if (b.demandUsd12) usd12 = add12(usd12, b.demandUsd12); // the demand limiting dollars of the building (psRollUp)
    var bt = usd12.reduce(function (x, y) { return x + y; }, 0);
    out.buildings.push({ building: b.building, label: u.label, useKwh12: u.kwh, useTherms12: u.therms, thermsFrom: u.thermsFrom || null, monthsFrom: u.monthsFrom || null, cost12: u.cost, rate: rate, annualKwh: b.kwh.likely, annualTherms: b.therms.likely, kwh12: kwh12, therms12: therms12, usd12: usd12, total: bt, slices: slices });
    total = add12(total, usd12);
    cost = add12(cost, u.cost);
  });
  var labels = [];
  out.buildings.forEach(function (b) {
    if (labels.indexOf(b.label) === -1) labels.push(b.label);
  });
  out.year = labels.length === 1 ? labels[0] : null;
  var measureSum = out.measures.reduce(function (acc, m) { return add12(acc, m.usd12); }, zero12());
  out.overlap = add12(total, measureSum, -1);
  out.total = total;
  out.cost = cost;
  out.projected = add12(cost, total, -1);
  out.share = total.map(function (v, i) { return cost[i] > 0 ? v / cost[i] : null; });
  var sum = sum12;
  out.annual = { total: sum(total), estimate: est.total ? est.total.usd.likely : null, cost: sum(cost), projected: sum(out.projected), share: sum(cost) > 0 ? sum(total) / sum(cost) : null };
  out.complete = !out.reason && out.buildings.length > 0 && out.annual.estimate !== null && Math.abs(out.annual.total - out.annual.estimate) < 0.5;
  if (!out.reason && out.buildings.length && !out.complete) out.reason = 'the 12 months do not add up to the yearly estimate';
  return out;
}

// ── The roll-up ──
// The end-use quantities a hand-entered ECM measure saves: { building (utility building id), byUse: { cool | heatEl | heatGas: qty } }, or null.
// ecmMap = ECM_MEASURE_FIELD_MAP (app/ecm-calculators.js). Only an Energy Savings measure built from an ECM template carries an end use.
function psExternalUse(m, ecmMap) {
  var src = m && typeof m.source === 'string' && m.source.indexOf('ecm_') === 0 ? m.source.slice(4) : null;
  var map = src && ecmMap ? ecmMap[src] : null;
  if (!map || !m.bldgId) return null;
  var byUse = {};
  var sum = function (a) {
    return (a || []).reduce(function (s, v) {
      return s + (parseFloat(v) || 0);
    }, 0);
  };
  map.forEach(function (e) {
    var use = e.by ? null : e.endUse && e.endUse.length ? PS_ENDUSE_TO_MS[e.endUse[0]] : null;
    if (!use) return;
    var q = e.kind === 'kwh' ? sum(m.kwh) : e.kind === 'gas' ? sum(m.gas) : 0;
    if (q > 0) byUse[use] = (byUse[use] || 0) + q;
  });
  return Object.keys(byUse).length ? { building: m.bldgId, byUse: byUse } : null;
}

/* psRollUp(items, o): the total of a list of items. An item = { key, building, price, claimed, exempt, hasData, bldOk, ms, unitCost, useLabel }
   and gap (the words why the building has no estimate, null when it has one) (a savings item of the Service Proposal estimate) or { co2: true, building, hasData, kwh, therms, usd, gap } (the room CO2 line of a building:
   quantities per case and, for the overlap, byUse = { case: { end use: qty } }, baseByUse = { end use: base } and monthly = { end use: { hours, what } }: the room CO2
   sensors take their share of the same base as the measures, 2026-12-14 review round 2). o = { totalPrice (the option price from the workbook, or null = the sum), external: [{ building
   (name), byUse }] (hand-entered measures of the same building: they act first on the end uses) }.
   Returns { claims, complete, year, missing: [{ building, reason }] (the buildings that keep the option without an estimate; psMissingText prints them),
             buildings: [{ building, price, hasClaim, hasData, kwh, therms, usd, years }],
             total: { price, kwh, therms, usd, years } (each { likely }: the Estimated value; no Low and High, Matt 2026-12-08), display: { likely, years } | null }. */
function psRollUp(items, o) {
  o = o || {};
  var zero = function () {
    return { likely: 0 };
  };
  var order = [];
  var seen = {};
  items.forEach(function (it) {
    if (it.building && !seen[it.building]) {
      seen[it.building] = true;
      order.push(it.building);
    }
  });
  var buildings = order.map(function (name) {
    var mine = items.filter(function (it) {
      return it.building === name && !it.co2;
    });
    var cb = null;
    items.forEach(function (it) {
      if (it.co2 && it.building === name) cb = it;
    });
    var B = mine.some(function (it) {
      return it.bldOk;
    });
    var unitCost = null;
    mine.forEach(function (it) {
      if (!unitCost && it.unitCost) unitCost = it.unitCost;
    });
    var out = {
      building: name,
      price: mine.reduce(function (s, it) {
        return s + (it.price || 0);
      }, 0),
      hasClaim: mine.some(function (it) {
        return it.claimed && !it.exempt;
      }),
      kwh: zero(),
      therms: zero(),
      usd: zero(),
      years: null,
      overlap: { likely: [] }, // the overlap rule of each end use with its real numbers (for the formula view; no number of the total comes from it)
    };
    var haveEst = B && mine.some(function (it) {
      return it.hasData && it.claimed && !it.exempt;
    });
    out.hasData = (out.hasClaim ? B : true) && (!cb || !!cb.hasData);
    if (cb) out.hasClaim = true;
    if (!out.hasData) {
      mine.concat(cb ? [cb] : []).forEach(function (it) {
        if (!out.gap && it.gap) out.gap = it.gap;
      });
      return out;
    }
    // An override and its own sequence in the set count once.
    var keys = {};
    mine.forEach(function (it) {
      keys[it.key] = true;
    });
    var counted = mine.filter(function (it) {
      if (!it.hasData || !it.ms) return false;
      var rel = msReleases(it.key);
      return !(rel && keys[rel]);
    });
    var ext = (o.external || []).filter(function (x) {
      return x.building === name;
    });
    out.demandUsd12 = new Array(12).fill(0); // the demand limiting dollars of the building by month (msPowerMeter), added without the overlap rule
    MS_CASES.forEach(function (k) {
      counted.forEach(function (it) {
        var dm = it.ms[k].demandUsd12;
        if (!dm) return;
        out.usd[k] += it.ms[k].demandUsd;
        dm.forEach(function (v, mo) { out.demandUsd12[mo] += v; });
      });
      // What the room CO2 sensors add after the overlap: all of it, less the end uses that went through the overlap below.
      var coAfterKwh = cb && cb.hasData ? cb.kwh[k] : 0;
      var coAfterTherms = cb && cb.hasData ? cb.therms[k] : 0;
      if (haveEst) {
        // per end use: remaining = product of (1 - share of the end-use base that each measure saves); a measure never saves more than its base
        var rem = {};
        var base = {};
        var parts = {}; // per end use: what each measure (and each hand-entered measure) takes of the base, for the formula view
        counted.forEach(function (it) {
          var r = it.ms[k];
          Object.keys(r.byUse).forEach(function (u) {
            var b = r.baseByUse[u] || 0;
            base[u] = Math.max(base[u] || 0, b);
            var f = b > 0 ? Math.min(1, r.byUse[u] / b) : 0;
            rem[u] = (rem[u] === undefined ? 1 : rem[u]) * (1 - f);
            (parts[u] = parts[u] || []).push({ key: it.key, label: it.label || it.key, saved: r.byUse[u], share: f, hours: r.monthly && r.monthly[u] ? r.monthly[u].hours : null, hoursWhat: r.monthly && r.monthly[u] ? r.monthly[u].what : null });
          });
        });
        // The room CO2 sensors take their share of the same base as the other measures (Manager, review round 2, M1): both cut the outdoor air of the same units. Share =
        // saving / base use of the end use; left = the product of (1 - share). An end use with no base stays outside the overlap and is added after it.
        var coByUse = cb && cb.hasData && cb.byUse && cb.baseByUse ? cb.byUse[k] : null;
        Object.keys(coByUse || {}).forEach(function (u) {
          var q = coByUse[u];
          var b = cb.baseByUse[u] || 0;
          if (!(q > 0) || !(b > 0)) return;
          base[u] = Math.max(base[u] || 0, b);
          var f = Math.min(1, q / base[u]);
          rem[u] = (rem[u] === undefined ? 1 : rem[u]) * (1 - f);
          (parts[u] = parts[u] || []).push({ key: 'room_co2', label: 'Room CO2 sensors: occupancy-based ventilation', saved: q, share: f, hours: cb.monthly && cb.monthly[u] ? cb.monthly[u].hours : null, hoursWhat: cb.monthly && cb.monthly[u] ? cb.monthly[u].what : null });
          if (u === 'heatGas') coAfterTherms -= q;
          else coAfterKwh -= q;
        });
        // the hand-entered measures of the building take their share of the same end use first

        Object.keys(rem).forEach(function (u) {
          ext.forEach(function (x) {
            var q = x.byUse[u] || 0;
            if (q > 0 && base[u] > 0) {
              rem[u] = rem[u] * (1 - Math.min(1, q / base[u]));
              parts[u].push({ key: 'external', label: 'Hand-entered measure of the Energy Savings matrix', saved: q, share: Math.min(1, q / base[u]) });
            }
          });
        });
        Object.keys(rem).forEach(function (u) {
          var s = base[u] * (1 - rem[u]);
          out.overlap[k].push({ use: u, unit: u === 'heatGas' ? 'therms' : 'kWh', base: base[u], parts: parts[u], remaining: rem[u], saved: s });
          if (u === 'heatGas') {
            out.therms[k] += s;
            out.usd[k] += psDollars(0, s, unitCost);
          } else {
            out.kwh[k] += s;
            out.usd[k] += psDollars(s, 0, unitCost);
          }
        });
      }
      if (cb && cb.hasData) {
        // the room CO2 part that is not inside the overlap above (all of it when the building has no other measure or no base)
        var inOverlap = haveEst && cb.byUse && cb.baseByUse;
        var restKwh = inOverlap ? Math.max(0, coAfterKwh) : cb.kwh[k];
        var restTherms = inOverlap ? Math.max(0, coAfterTherms) : cb.therms[k];
        out.kwh[k] += restKwh;
        out.therms[k] += restTherms;
        out.usd[k] += inOverlap ? psDollars(restKwh, restTherms, unitCost) : cb.usd[k];
      }
    });
    out.years = simplePayback(out.price, 0, out.usd.likely).years;
    return out;
  });
  var sum = function (f) {
    return buildings.reduce(function (s, b) {
      return s + f(b);
    }, 0);
  };
  var total = {
    price: o.totalPrice !== null && o.totalPrice !== undefined ? o.totalPrice : sum(function (b) { return b.price; }),
    kwh: zero(),
    therms: zero(),
    usd: zero(),
    years: { likely: null },
  };
  var claims = buildings.some(function (b) {
    return b.hasClaim;
  });
  var complete = claims && buildings.every(function (b) {
    return !b.hasClaim || b.hasData;
  });
  MS_CASES.forEach(function (k) {
    total.kwh[k] = sum(function (b) { return b.kwh[k]; });
    total.therms[k] = sum(function (b) { return b.therms[k]; });
    total.usd[k] = sum(function (b) { return b.usd[k]; });
    total.years[k] = complete ? simplePayback(total.price, 0, total.usd[k]).years : null;
  });
  var labels = [];
  buildings.forEach(function (b) {
    var lab = null;
    items.forEach(function (it) {
      if (!lab && it.building === b.building && it.useLabel) lab = it.useLabel;
    });
    if (b.hasClaim && lab && labels.indexOf(lab) === -1) labels.push(lab);
  });
  return {
    claims: claims,
    complete: complete,
    missing: buildings.filter(function (b) { return b.hasClaim && !b.hasData; }).map(function (b) { return { building: b.building, reason: b.gap || 'no estimate data' }; }),
    year: labels.length === 1 ? labels[0] : null,
    buildings: buildings,
    total: total,
    display: complete
      ? {
          likely: psRound100(total.usd.likely),
          years: psYears(total.years.likely),
        }
      : null,
  };
}

// psMissingText(missing): the ONE sentence that says why an option has no estimate, from psRollUp .missing: the buildings of each reason. '' when nothing is missing.
function psMissingText(missing) {
  var reasons = [];
  var names = {};
  (missing || []).forEach(function (x) {
    if (!names[x.reason]) {
      names[x.reason] = [];
      reasons.push(x.reason);
    }
    names[x.reason].push(x.building);
  });
  return reasons.map(function (reason) {
    var n = names[reason].length;
    return n + (n === 1 ? ' building has ' : ' buildings have ') + reason + ': ' + names[reason].join(', ') + '.';
  }).join(' ');
}

/* The roll-up items of ONE option of a derived list (derived = { measures, optionPrice, external }; see _pricingDerivedMeasures).
   The total of the option: psRollUp over the measures that belong to it, at the price each has in that option. Returns the psRollUp result
   plus members: the derived measures of the option. */
function psSavings(derived, option) {
  var members = ((derived && derived.measures) || []).filter(function (m) {
    return m.options && m.options[option];
  });
  var items = members.map(function (m) {
    var it = {};
    Object.keys(m).forEach(function (k) {
      it[k] = m[k];
    });
    it.price = (m.prices && m.prices[option]) || 0;
    return it;
  });
  var r = psRollUp(items, {
    totalPrice: derived.optionPrice && derived.optionPrice[option] !== undefined ? derived.optionPrice[option] : null,
    external: derived.external || [],
  });
  r.members = members;
  return r;
}
