// computations/normalization.js — Normalization functions (canonical source)
// Dependencies (loaded before this file):
//   - _parseISO, calcDays (energy-department.html globals)
//   - calDaysInMonth (lib/date-helpers.js)
//   - computeMeterRegression, regressionBaseline (computations/regression.js)
//   - getUDProj, getUDBldg (energy-department.html globals)

// Determine which calendar month a billing period "belongs to" for normalization.
// Assign each bill to a calendar month.
// For continuous billing cycles (gap ≤ 3 days between bills), months are assigned
// sequentially — each bill gets the next month after the previous one.
// The sequence is anchored by the first bill's majority-days month.
// For non-continuous gaps, the next bill restarts from its own majority-days month.
// allBills: full sorted bill array. If omitted, falls back to majority-only.
function _normMonthChain(startStr, endStr, incl, allBills) {
  if (!startStr || !endStr) return startStr || '';

  if (!allBills || allBills.length === 0) {
    const s = _parseISO(startStr),
      e = _parseISO(endStr);
    return _nmMajorityMonth(s, e);
  }

  const match = _nmAssignments(allBills).get(startStr + '\x00' + endStr);
  if (match !== undefined) return match;

  // Fallback
  const s = _parseISO(startStr),
    e = _parseISO(endStr);
  return _nmMajorityMonth(s, e);
}

// Days of a billing period that fall in each calendar month: { 'YYYY-MM': days }. A reversed-date
// period or one longer than 400 days is not a real bill: it returns null and warns, so the caller
// leaves it out instead of looping or inventing months.
const _NM_MAX_PERIOD_DAYS = 400;
// A bill of more days than this covers several months (an annual bill); the longest normal cycle is two months. Read by buildingMonthUse and the
// Baseline Data panel of a building (app/utility-data.js), billMonth and billMonthParts.
const LONG_BILL_DAYS = 62;
function _nmMonthDays(startStr, endStr) {
  const s = _parseISO(startStr),
    e = _parseISO(endStr);
  if (isNaN(s.getTime()) || isNaN(e.getTime()) || s > e) {
    console.warn('Bill period excluded from month split (reversed or unreadable dates): ' + startStr + ' to ' + endStr);
    return null;
  }
  const monthDays = {};
  const cur = new Date(s);
  let iter = 0;
  while (cur <= e) {
    if (++iter > _NM_MAX_PERIOD_DAYS) {
      console.warn('Bill period excluded from month split (longer than ' + _NM_MAX_PERIOD_DAYS + ' days): ' + startStr + ' to ' + endStr);
      return null;
    }
    const ym = cur.getFullYear() + '-' + String(cur.getMonth() + 1).padStart(2, '0');
    monthDays[ym] = (monthDays[ym] || 0) + 1;
    cur.setDate(cur.getDate() + 1);
  }
  return monthDays;
}

// billMonth(bill, meterBills) - THE one answer to "which calendar month does this whole bill belong to".
// It is the _normMonthChain chain over the bill's OWN meter (meterBills = that meter's bills; never pooled bills of
// several meters): a continuous chain of bills takes the next month in turn, the first bill of a chain and the
// first after a gap take their majority-days month, and so does a bill of more than LONG_BILL_DAYS days (an annual bill of
// January to December is in January of its own year, not in the month after the bill before it). A bill with one date, or start == end (a propane delivery),
// is in the month of that date. A bill with no date returns '' (left out of every month).
// Every reader that puts a whole bill into a month calls this (buildMoMap, the setpoint report raw-bill page, Budget
// actuals, the Scorecard, the data-quality score, the Solar baseline, Appendix D, the setpoint graphics,
// HVAC Load). tools/gate-single-month-rule.js fails on any other month cut of a bill date.
function billMonth(bill, meterBills) {
  const s = bill && bill.start,
    e = bill && bill.end;
  if (!s && !e) return '';
  if (!s || !e || s === e) {
    const one = _fixISO(String(s || e));
    return /^\d{4}-\d{2}-\d{2}/.test(one) ? one.slice(0, 7) : '';
  }
  return _normMonthChain(s, e, true, meterBills) || '';
}
// billMonthParts(bill, meterBills) - the months of a bill for a view by month: [{ ym, share }], the shares add to 1. A normal bill is one part, in its
// billMonth. A bill of more than LONG_BILL_DAYS days (an annual bill) is shared over the months it covers by days: its cost is not the cost of one month.
// Read by Budget, Energy Graphics, the energy analysis and the data quality score. [] for a bill with no date.
function billMonthParts(bill, meterBills) {
  const ym = billMonth(bill, meterBills);
  if (!ym) return [];
  const daysOf = calcDays(bill.start, bill.end, true) > LONG_BILL_DAYS ? _nmMonthDays(bill.start, bill.end) : null;
  if (!daysOf) return [{ ym, share: 1 }];
  const total = Object.values(daysOf).reduce((sum, days) => sum + days, 0);
  return Object.keys(daysOf).map((month) => ({ ym: month, share: daysOf[month] / total }));
}

// One-pass month assignment, cached per allBills array. The cache is reused
// only while every bill's start/end is unchanged (string compare, no date
// parsing), so edits to the array always recompute. Result maps
// "start\x00end" -> ym for the FIRST matching bill in sorted order.
const _nmCache = new WeakMap();
function _nmAssignments(allBills) {
  const n = allBills.length;
  const hit = _nmCache.get(allBills);
  if (hit && hit.starts.length === n) {
    let same = true;
    for (let i = 0; i < n; i++) {
      const b = allBills[i];
      if (b.start !== hit.starts[i] || b.end !== hit.ends[i]) {
        same = false;
        break;
      }
    }
    if (same) return hit.map;
  }
  const starts = new Array(n),
    ends = new Array(n);
  for (let i = 0; i < n; i++) {
    starts[i] = allBills[i].start;
    ends[i] = allBills[i].end;
  }
  const keyed = [];
  for (let i = 0; i < n; i++) {
    const b = allBills[i];
    if (b.start && b.end) keyed.push({ start: b.start, end: b.end, t: _parseISO(b.start) });
  }
  // Array.prototype.sort is stable, same comparator result as before
  keyed.sort((a, b) => a.t - b.t);

  const map = new Map();
  let prevEnd = null,
    prevYm = null;
  for (let i = 0; i < keyed.length; i++) {
    const bill = keyed[i];
    const s = bill.t,
      e = _parseISO(bill.end);
    let ym;
    if (i === 0) {
      // First bill: anchor on majority-days month
      ym = _nmMajorityMonth(s, e);
    } else {
      const gapDays = (s - _parseISO(prevEnd)) / (1000 * 60 * 60 * 24);
      if (gapDays >= -3 && gapDays <= 3 && calcDays(bill.start, bill.end, true) <= LONG_BILL_DAYS) {
        // Continuous chain (incl. 1-3 day read jitter/overlap): always just increment from previous month
        ym = addMonth(prevYm, 1);
      } else {
        // Gap OR substantial overlap: restart from majority-days
        ym = _nmMajorityMonth(s, e);
      }
    }
    const k = bill.start + '\x00' + bill.end;
    if (!map.has(k)) map.set(k, ym);
    prevEnd = bill.end;
    prevYm = ym;
  }
  _nmCache.set(allBills, { starts, ends, map });
  return map;
}

// Helper: month with most days in a date range.
// Tie-break (Update 83): when two months have the same day count, the
// month with the higher ratio-of-days-in-that-month wins (e.g. 18/28
// Feb beats 18/31 Jan). Prevents end-date-dependent misclassification
// on bills like 1/14→2/18 being labeled Jan while sibling 1/14→2/20
// bills are labeled Feb.
function _nmMajorityMonth(s, e) {
  if (!s || !e || isNaN(s.getTime()) || isNaN(e.getTime()) || s > e) {
    return s && !isNaN(s.getTime()) ? s.getFullYear() + '-' + String(s.getMonth() + 1).padStart(2, '0') : null;
  }
  const counts = {};
  let cur = new Date(s);
  const limit = 120;
  let iter = 0;
  while (cur <= e && iter++ < limit) {
    const key = cur.getFullYear() + '-' + String(cur.getMonth() + 1).padStart(2, '0');
    counts[key] = (counts[key] || 0) + 1;
    cur.setDate(cur.getDate() + 1);
  }
  const entries = Object.entries(counts).sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return b[1] / calDaysInMonth(b[0]) - a[1] / calDaysInMonth(a[0]);
  });
  return entries.length ? entries[0][0] : null;
}

// Project normalization basis ('calendar' or 'billing'). Project ids are compared as strings: an id
// saved as a number must still match one that arrives as a string.
/* isWeatherAdjustedCommodity(commodity) - the ONE decision whether the baseline of a meter follows a weather fit (degree days).
   Electric, Gas and Propane do. Water, Sewer, Wastewater, Stormwater and Steam get NO weather adjustment (Matt 2026-12-01): the
   baseline is the billed use, prorated by days. getNormRows and the baseline calculation view read this; buildMoMap has the same rule
   in its branches (Electric, Gas, Propane; every other commodity takes the billed-use branch). */
function isWeatherAdjustedCommodity(commodity) {
  return commodity === 'Electric' || commodity === 'Gas' || commodity === 'Propane';
}

function getProjectNormBasis(projId) {
  const projList =
    typeof projects !== 'undefined' ? projects : typeof sget === 'function' ? sget('en_projects', []) : [];
  const proj = (projList || []).find((p) => String(p.id) === String(projId));
  return proj?.normBasis || 'calendar';
}

// getProjectCostBasis(projId) - the ONE reader of the project setting "Bill credits in cost" (Matt 2026-12-01, item 7d6a49f5).
// 'fixed' (the default; also any missing or unknown value) = baseline cost and the actual cost beside it count energy + kW + fixed
// charges; solar generation credits, fuel and other credits and the franchise fee are in neither. 'billed' = every charge on the bill
// (credits and franchise fee included): actual = the bill total; baseline other = the month's total less its energy parts, as billed.
// Every caller that shows a baseline cost or an actual cost passes this value to the owner functions (getBillFixedCost,
// getBillChargesCost, baselineMonthValues and the readers on top of it). Saved on the project record (en_projects), like normBasis.
function getProjectCostBasis(projId) {
  const projList =
    typeof projects !== 'undefined' ? projects : typeof sget === 'function' ? sget('en_projects', []) : [];
  const proj = (projList || []).find((p) => String(p.id) === String(projId));
  return proj && proj.costBasis === 'billed' ? 'billed' : 'fixed';
}
// getCostBasisLabel(basis) - the short words every label of a baseline cost or an actual cost uses to state its basis.
function getCostBasisLabel(basis) {
  return basis === 'billed' ? 'as billed' : 'fixed charges only';
}

// Detect gap between two consecutive bills (>3 day gap between end of prev and start of next)
function detectGap(prevEnd, nextStart) {
  if (!prevEnd || !nextStart) return false;
  const e = _parseISO(prevEnd),
    s = _parseISO(nextStart);
  return (s - e) / (1000 * 60 * 60 * 24) > 3;
}

// The ONE finder of billing gaps (the Bills-tab "Gap in data" row and the gap chips in the building list,
// the meter pills and the Projects nav all call it). It applies detectGap to each pair of bills that are next to
// each other in time. A propane meter is never checked (the Bills table skips it too).
// Returns [{ earlier, later, days }] oldest first: earlier = end date of the bill before the gap,
// later = start date of the bill after it, days = the same calcDays count the Bills-tab row shows,
// baseline = true when the meter is in the baseline (inBaseline argument; default true). The ONE place the flag is set.
function computeMeterGaps(meter, inBaseline) {
  if (!meter || String(meter.commodity || '').toLowerCase() === 'propane') return [];
  const incl = meter.inclusive !== false;
  const bills = (meter.bills || []).filter((b) => b && b.start && b.end).sort((a, b) => _parseISO(a.start) - _parseISO(b.start));
  const gaps = [];
  for (let i = 1; i < bills.length; i++) {
    if (!detectGap(bills[i - 1].end, bills[i].start)) continue;
    const earlier = _parseISO(bills[i - 1].end) <= _parseISO(bills[i].start) ? bills[i - 1].end : bills[i].start;
    const later = earlier === bills[i - 1].end ? bills[i].start : bills[i - 1].end;
    gaps.push({ earlier, later, days: calcDays(earlier, later, incl), baseline: inBaseline !== false });
  }
  return gaps;
}
// All gaps in one building: [{ meterId, commodity, earlier, later, days, baseline }]. isExcluded(meter) = not in the baseline.
function computeBuildingGaps(building, isExcluded) {
  const out = [];
  ((building && building.meters) || []).forEach((m) => {
    computeMeterGaps(m, !(isExcluded && isExcluded(m))).forEach((g) =>
      out.push({ meterId: m.id, commodity: m.commodity, earlier: g.earlier, later: g.later, days: g.days, baseline: g.baseline }),
    );
  });
  return out;
}
// All gaps in a project: [{ bldgId, meterId, commodity, earlier, later, days }].
function computeProjectGaps(buildings, isExcluded) {
  const out = [];
  (buildings || []).forEach((b) => {
    computeBuildingGaps(b, isExcluded).forEach((g) => out.push(Object.assign({ bldgId: b.id }, g)));
  });
  return out;
}

/* ─────────────────────────────────────────────────────────────
         buildMoMap — single authoritative source for per-calendar-month
         baseline data. Used by Meter Data, Performance, Building Stats,
         and Building Performance tabs. Always call this instead of
         recomputing from raw bills independently.

         Returns { elecByMo, gasByMo, waterByMo } where keys are 0–11.
         elecByMo[mo]: { kwh, demandKW, billedKW, facKW, kwCost,
                         facKWCost, energyCost, totalCost, normDays }
         gasByMo[mo]:  { therms, cost }
         waterByMo[mo]:{ kgal,   cost }
      ───────────────────────────────────────────────────────────── */
// getContractFrozenBaseline(m) - the baseline of a CONTRACTED project, stored once on the meter
// (m.baseline.contractFrozen = { months, blAvg, moMap, frozenAt }; written by freezeContractBaseline in
// computations/savings.js) and read from then on. null when none is stored or when the stored record is for
// other baseline months (the user chose a new baseline). Bills edited or added later never change it.
function getContractFrozenBaseline(m) {
  const bl = m && m.baseline;
  const fz = bl && bl.contractFrozen;
  if (!fz || !fz.moMap || !Array.isArray(fz.months) || !Array.isArray(bl.months)) return null;
  return fz.months.slice().sort().join() === bl.months.slice().sort().join() ? fz : null;
}
// getContractFrozenKw(m) - the stored kW baseline of a contracted meter (contractFrozen.kw = { fits, actualByCalMo, frozenAt };
// written once by freezeContractKwBaseline, computations/savings.js). null = none stored, build it from the bills.
// modelOnly = true: the fits and the Actual-basis calendar-month baseline only, without the stored per-month expected kW
// (normByYm). A what-if view that evaluates the model at other weather (normal-weather mode) uses it.
function getContractFrozenKw(m, modelOnly) {
  const fz = getContractFrozenBaseline(m);
  const kw = (fz && fz.kw && fz.kw.fits && fz.kw.actualByCalMo && fz.kw) || null;
  if (kw && modelOnly) return { fits: kw.fits, actualByCalMo: kw.actualByCalMo, frozenAt: kw.frozenAt };
  return kw;
}
// contractFrozenMoMap(m, blRows) - the stored month map for the rows a caller holds. Two are stored: one for rows
// built without weather and one for rows built with weather (their propane spread differs); rows that carry degree
// days (hdd/cdd) get the second. null = nothing stored, compute from the bills.
function contractFrozenMoMap(m, blRows) {
  const fz = getContractFrozenBaseline(m);
  if (!fz) return null;
  // Frozen means frozen: every caller reads the stored weather-normalized map (moMapWx), whether or not weather is loaded now
  // (Matt/Manager 2026-12-01, 6b). moMap (rows built without weather) is kept in the record but not read.
  return fz.moMapWx || fz.moMap;
}

// live = true: compute from the bills even when a contract baseline is stored (the normal-weather what-if view).
function buildMoMap(m, blRows, bills, incl, live) {
  const _fz = live ? null : contractFrozenMoMap(m, blRows); // contracted project: the stored baseline, never recomputed from bills
  if (_fz) return _fz;
  const isElec = m.commodity === 'Electric';
  const isGas = m.commodity === 'Gas';
  const isPropane = m.commodity === 'Propane';
  const elecByMo = {},
    gasByMo = {},
    waterByMo = {},
    propaneByMo = {};
  // Two-pass accumulate-then-average for multi-year baselines.
  // Pass 1: group all blRows by calendar month (mo = 0-11).
  //   Each mo may have entries from multiple years (e.g. 2024-01 and 2025-01 both → mo=0).
  // Pass 2: average all values across years for each mo.
  // For kW: use average across years (per Manager decision — matches kWh behavior).
  const _moAccum = {}; // { mo: [rowEntry, ...] }
  // Propane: the all-in $/gal of the whole baseline year (getMonthBillRate, usage-weighted). baselineMonthValues prices a month that
  // holds gallons and no delivery cost at it; it is stored with the month, so the stored baseline needs no bills later.
  const _blYmSet = new Set(blRows.map((r) => r.ym));
  const propaneRateYear = isPropane ? getMonthBillRate(bills.filter((b) => _blYmSet.has(billMonth(b, bills))), 'propane') : 0;
  blRows.forEach((r) => {
    const mo = parseInt(r.ym.split('-')[1]) - 1;
    if (!_moAccum[mo]) _moAccum[mo] = [];
    // ONE month rule: every field below (kWh, therms, gallons, kW, kW cost, rates, dollars) sums the bills
    // billMonth() puts in this month, so a month never holds kWh from one bill and kW from another.
    const bfr = bills.filter((b) => billMonth(b, bills) === r.ym);
    const normUsage = r.regrBaseline != null ? r.regrBaseline : r.usage;
    _moAccum[mo].push({ r, bfr, normUsage });
  });
  Object.entries(_moAccum).forEach(([mo, entries]) => {
    const cnt = entries.length; // number of years contributing to this calendar month
    if (isElec) {
      // Single source of truth (2026-09-22 rewrite): `kwh` is the whole-bill BILLED usage —
      // each whole bill assigned to ONE month by billMonth() (the normMonth chain) — never weather-regressed,
      // never day-prorated. This is what every
      // baseline/audit-oracle reader (header strip, Project Baseline panel, Energy Graphics card,
      // Baseline report table, xlsx export) must read for "the" monthly usage number, so they all
      // reconcile to the same total. `kwhPredicted` (day-prorated across a bill's spanned months,
      // then regression-normalized) is kept ONLY for the Normalized/weather-adjusted view and
      // savings/comparison math — never as a usage source for the baseline number.
      const kwhPredicted = entries.reduce((s, e) => s + e.normUsage, 0) / cnt;
      const kwh = entries.reduce((s, e) => s + e.bfr.reduce((ss, bl) => ss + (parseBillNumberOrZero(bl.kwh) || 0), 0), 0) / cnt;
      const demandKW =
        entries.reduce(
          (s, e) => s + (e.bfr.length ? Math.max(...e.bfr.map((b) => parseBillNumberOrZero(b.demandKW || 0))) : 0),
          0,
        ) / cnt;
      const billedKW =
        entries.reduce(
          (s, e) => s + (e.bfr.length ? Math.max(...e.bfr.map((b) => parseBillNumberOrZero(b.billedKW || b.demandKW || 0))) : 0),
          0,
        ) / cnt;
      const facKW =
        entries.reduce((s, e) => s + (e.bfr.length ? Math.max(...e.bfr.map((b) => parseBillNumberOrZero(b.facKW || 0))) : 0), 0) /
        cnt;
      const kwCost = entries.reduce((s, e) => s + e.bfr.reduce((ss, b) => ss + getBillKwCost(b), 0), 0) / cnt;
      // $/kWh and $/kW of the month from getMonthBillRate (computations/rates.js), the ONE month-rate rule
      // (usage-weighted over the month's bills), averaged over contributing years like every other field here.
      const kwhRate = entries.reduce((s, e) => s + getMonthBillRate(e.bfr, 'kwh'), 0) / cnt;
      const kwRate = entries.reduce((s, e) => s + getMonthBillRate(e.bfr, 'kw'), 0) / cnt;
      // getBillFacKWCost (computations/rates.js) — the ONE accessor for Facilities kW Cost;
      // never read bill.facKWCost/bill.facilitiesCharge directly (2026-09-23 single-source fix).
      const facKWCost = entries.reduce((s, e) => s + e.bfr.reduce((ss, b) => ss + getBillFacKWCost(b), 0), 0) / cnt;
      const kwhCostSum =
        entries.reduce((s, e) => s + e.bfr.reduce((ss, b) => ss + getBillKwhCost(b), 0), 0) / cnt;
      const kwCostSum =
        entries.reduce((s, e) => s + e.bfr.reduce((ss, b) => ss + getBillKwCost(b), 0), 0) / cnt;
      const facKWCostSum = entries.reduce((s, e) => s + e.bfr.reduce((ss, b) => ss + getBillFacKWCost(b), 0), 0) / cnt;
      // The total actual kW rate of the month: demand / Billed kW + TDC / TDC kW + facilities / Facilities kW (getMonthBillRate
      // 'kwTotal', computations/rates.js). Stored with the month; baselineMonthValues prices the baseline Actual kW at it.
      const kwRateTotal = entries.reduce((s, e) => s + getMonthBillRate(e.bfr, 'kwTotal'), 0) / cnt;
      // The fixed charges of the month, as billed (getBillFixedCost): customer charge, rKVA and the other fixed charge fields.
      // Not the franchise fee, not a solar generation credit (Matt 2026-12-01, decisions/2026-12-01-bill-credits-not-in-baseline-cost.md).
      const otherCost = entries.reduce((s, e) => s + e.bfr.reduce((ss, b) => ss + getBillFixedCost(b, 'Electric'), 0), 0) / cnt;
      // The same month on the 'billed' basis: the bill total less the energy parts, credits and franchise fee included, no clamp.
      const otherCostAsBilled = entries.reduce((s, e) => s + e.bfr.reduce((ss, b) => ss + getBillFixedCost(b, 'Electric', 'billed'), 0), 0) / cnt;
      const totalCost = entries.reduce((s, e) => s + e.r.cost, 0) / cnt;
      // Whole-bill BILLED total cost (2026-09-22) — same whole-bill-by-billMonth convention as
      // `kwh` above, replacing the day-prorated `totalCost` (split-month math) as the ONE cost
      // field every baseline/audit-oracle reader must use. Full bill cost (includes customer
      // charge, tax, demand — everything on the invoice), never the energy-only commodityCost.
      const totalCostBilled =
        entries.reduce((s, e) => s + e.bfr.reduce((ss, bl) => ss + (parseBillNumberOrZero(bl.totalCost) || 0), 0), 0) / cnt;
      const normDays = entries.reduce((s, e) => s + e.r.normDays, 0) / cnt;
      // Degree days (2026-09-22): averaged across contributing years from getNormRows' own
      // weather lookup (r.hdd/r.cdd, computed against weatherByYm — same source every other
      // weather-aware reader uses). null when no weather is available for that calendar month
      // in ANY contributing year, so the Baseline Data table's degree-day coverage check can
      // tell "0 degree days" (a real cold/mild month) apart from "no weather data".
      const _hddEntries = entries.filter((e) => e.r.hdd != null);
      const _cddEntries = entries.filter((e) => e.r.cdd != null);
      const hdd = _hddEntries.length ? _hddEntries.reduce((s, e) => s + e.r.hdd, 0) / _hddEntries.length : null;
      const cdd = _cddEntries.length ? _cddEntries.reduce((s, e) => s + e.r.cdd, 0) / _cddEntries.length : null;
      elecByMo[mo] = {
        kwh,
        kwhPredicted,
        demandKW,
        billedKW,
        facKW,
        kwCost,
        facKWCost,
        kwhRate,
        kwRate,
        kwRateTotal,
        energyCost: kwhCostSum,
        totalCost: totalCostBilled,
        totalCostPredicted: totalCost,
        commodityCost: kwhCostSum + kwCostSum + facKWCostSum,
        otherCost,
        otherCostAsBilled,
        normDays,
        hdd,
        cdd,
      };
    } else if (isGas) {
      // Single source of truth (2026-09-22 rewrite): `therms` is whole-bill BILLED usage —
      // same convention as electric `kwh` above (whole bill assigned to ONE month by billMonth),
      // read through the canonical resolveGasUsageTherms() (computations/savings.js) chain so
      // CSV-imported bills aren't zeroed. `thermsPredicted` (day-prorated) is kept only for
      // the Normalized/weather view — never a usage source for the baseline number.
      const thermsPredicted = entries.reduce((s, e) => s + e.normUsage, 0) / cnt;
      const therms = entries.reduce((s, e) => s + e.bfr.reduce((ss, bl) => ss + resolveGasUsageTherms(bl), 0), 0) / cnt;
      // ONE gas cost field (2026-09-22): full billed totalCost (whole bill, invoice total),
      // same convention as electric totalCost above — not the energy-only gasCharge/thermCost
      // chain, so the Gas Cost shown here reconciles to the same Baseline $ as the header strip.
      const cost = entries.reduce((s, e) => s + e.bfr.reduce((ss, bl) => ss + (parseBillNumberOrZero(bl.totalCost) || 0), 0), 0) / cnt;
      const rate =
        entries.reduce(
          (s, e) =>
            s + (e.bfr.length > 0 ? e.bfr.reduce((ss, b) => ss + getStoredRate(b, 'gas'), 0) / e.bfr.length : 0),
          0,
        ) / cnt;
      // The per-therm dollars of the month (the gas charge, getBillGasCost). The rest of `cost` (customer charge, fees) does not
      // depend on use; baselineMonthValues keeps it as billed.
      const energyCost = entries.reduce((s, e) => s + e.bfr.reduce((ss, bl) => ss + getBillGasCost(bl), 0), 0) / cnt;
      // Degree days (2026-09-22) — same averaged-from-getNormRows convention as elecByMo above,
      // kept on gasByMo too so a gas-only building (no electric baseline) still has a source for
      // the Baseline Data table's per-month HDD/CDD columns and coverage check.
      const _gHddEntries = entries.filter((e) => e.r.hdd != null);
      const _gCddEntries = entries.filter((e) => e.r.cdd != null);
      const hdd = _gHddEntries.length ? _gHddEntries.reduce((s, e) => s + e.r.hdd, 0) / _gHddEntries.length : null;
      const cdd = _gCddEntries.length ? _gCddEntries.reduce((s, e) => s + e.r.cdd, 0) / _gCddEntries.length : null;
      // The fixed charges of the month, as billed (getBillFixedCost), never a fuel or other credit.
      const otherCost = entries.reduce((s, e) => s + e.bfr.reduce((ss, bl) => ss + getBillFixedCost(bl, 'Gas'), 0), 0) / cnt;
      const otherCostAsBilled = entries.reduce((s, e) => s + e.bfr.reduce((ss, bl) => ss + getBillFixedCost(bl, 'Gas', 'billed'), 0), 0) / cnt;
      gasByMo[mo] = { therms, thermsPredicted, cost, energyCost, otherCost, otherCostAsBilled, rate, hdd, cdd };
    } else if (isPropane) {
      const gallons = entries.reduce((s, e) => s + e.normUsage, 0) / cnt;
      const cost = entries.reduce((s, e) => s + e.r.cost, 0) / cnt;
      const rate =
        entries.reduce(
          (s, e) =>
            s + (e.bfr.length > 0 ? e.bfr.reduce((ss, b) => ss + getStoredRate(b, 'propane'), 0) / e.bfr.length : 0),
          0,
        ) / cnt;
      propaneByMo[mo] = { gallons, cost, rate, rateYear: propaneRateYear };
    } else {
      // Water, sewer and stormwater get NO weather fit (Matt 2026-12-01): the baseline use is the date-normalized use of the row
      // (r.usage, prorated to the calendar month), never regrBaseline. kgalDate is the field baselineMonthValues reads; a record
      // frozen before it existed gets it added (completeContractBaselineRates, computations/savings.js).
      const kgal = entries.reduce((s, e) => s + e.r.usage, 0) / cnt;
      const cost = entries.reduce((s, e) => s + e.r.cost, 0) / cnt;
      waterByMo[mo] = { kgal, kgalDate: kgal, cost };
    }
  });
  return { elecByMo, gasByMo, waterByMo, propaneByMo };
}

/* getBillFixedCost(bill, commodity, basis) - the charges of one bill that do not depend on use, as billed (Matt 2026-12-01,
   decisions/2026-12-01-bill-credits-not-in-baseline-cost.md): getBillOtherCost (computations/rates.js) = customerCharge + rkvaCharge +
   taxExemptDelivery + billOffset + miscellaneousCharge (the stored otherCost copy when the bill has none of them). NOT the franchise
   fee (getBillTaxCost), NOT a solar generation credit (solarCredit), NOT a fuel or other credit (fuelAdjustment): those are in
   neither the baseline cost nor the actual cost beside it. A bill with no energy parts at all (an electric bill with no kWh, kW or
   facilities dollars; a gas bill with no gas charge and no gas use) is a bill of fixed charges only: its fixed cost is the bill total
   when it has no fixed fields. Water, sewer, propane and stormwater have no fixed split (0). basis 'billed' (project setting
   getProjectCostBasis): electric and gas = the bill total less the energy parts (credits and franchise fee included, no clamp); missing = 'fixed'. */
function getBillFixedCost(bill, commodity, basis) {
  if (!bill) return 0;
  const total = parseBillNumberOrZero(bill.totalCost);
  const energy =
    commodity === 'Electric' ? getBillKwhCost(bill) + getBillKwCost(bill) + getBillFacKWCost(bill) : commodity === 'Gas' ? getBillGasCost(bill) : 0;
  // 'billed' (getProjectCostBasis): everything on the bill that is not energy, credits and franchise fee included, no clamp
  if (basis === 'billed' && (commodity === 'Electric' || commodity === 'Gas') && total) return total - energy;
  if (commodity === 'Electric') return energy !== 0 ? getBillOtherCost(bill) : getBillOtherCost(bill) || total;
  if (commodity === 'Gas') {
    if (parseBillNumber(bill.gasCharge) !== null || parseBillNumber(bill.GasCharge) !== null) return getBillOtherCost(bill);
    return energy !== 0 ? 0 : getBillOtherCost(bill) || total;
  }
  return 0;
}

/* getBillChargesCost(bill, commodity, basis) - the ACTUAL cost of one bill on the same charges as the baseline cost of a meter-month
   (baselineMonthValues, below; Matt 2026-12-01, decisions/2026-12-01-baseline-cost-per-charge.md and
   2026-12-01-bill-credits-not-in-baseline-cost.md): energy + kW + the fixed charges, as billed. Electric: getBillKwhCost +
   getBillKwCost + getBillFacKWCost + getBillFixedCost. Gas: getBillGasCost + getBillFixedCost. Water, sewer, propane, stormwater:
   the bill total (parseBillNumberOrZero(totalCost), else the bill cost). On the default basis 'fixed' it is NOT the bill total for
   electric and gas: a solar generation credit, a fuel credit and the franchise fee are left out, on both sides. On the basis 'billed'
   (project setting, getProjectCostBasis) it is the bill total. The baseline 'other charges as billed' is the same getBillFixedCost.
   Every place that shows an actual cost beside a baseline cost, or divides one by the other, reads this function. */
function getBillChargesCost(bill, commodity, basis) {
  if (!bill) return 0;
  if (commodity === 'Electric') return getBillKwhCost(bill) + getBillKwCost(bill) + getBillFacKWCost(bill) + getBillFixedCost(bill, 'Electric', basis);
  if (commodity === 'Gas') return getBillGasCost(bill) + getBillFixedCost(bill, 'Gas', basis);
  return parseBillNumberOrZero(bill.totalCost) || parseBillNumberOrZero(bill.cost);
}

// ── The baseline of a meter-month: ONE owner (Matt, 2026-12-01) ──────────────────────────────────────────────────────────
// Matt's standing definition: the baseline is the baseline period's usage AND cost, weather- and date-normalized, one figure per
// meter-month, frozen when the contract starts. baselineMonthValues is the ONE place that figure is made. Every page, report and
// export reads it (through getMeterBaselineMonths / meterBaselineMonth / getMeterBaselineTotals / getMeterBaselineMap).
//   use  = the normalized use: kwhPredicted (electric), thermsPredicted (gas), gallons (propane), kgalDate (water, sewer: date-
//          normalized only, no weather fit).
//   cost = the cost rule of 2026-12-01 (decisions/2026-12-01-baseline-cost-per-charge.md), with the prices of the baseline month:
//          electric: use x the month's energy $/kWh (energyCost / billed kWh) + baseline Actual kW x the month's total actual kW
//                    rate (kwRateTotal) + the charges that do not depend on use (customer charge, rKVA, ...) as billed;
//          gas:      use x the month's energy $/therm + the charges that do not depend on use, as billed;
//          propane:  the delivery cost of the month (priced at the baseline-year all-in $/gal when the month has gallons and no cost);
//          water, sewer, stormwater: the date-prorated cost (use x rate, no fixed charge split).
//   kw   = the baseline Actual kW (the stored kW fit of the month, fitKw; else the month's demandKW).
// The map is a buildMoMap result: live, or the stored frozen record (so the stored values are the frozen baseline). Nothing here
// reads a bill. Returns null when the map holds no month mo.
function baselineMonthValues(map, mo, fitKw, basis) {
  const billed = basis === 'billed'; // getProjectCostBasis; missing = 'fixed'
  const e = (map.elecByMo || {})[mo];
  const g = (map.gasByMo || {})[mo];
  const p = (map.propaneByMo || {})[mo];
  const w = (map.waterByMo || {})[mo];
  if (e) {
    const use = e.kwhPredicted != null ? e.kwhPredicted : e.kwh || 0;
    const kw = fitKw != null ? fitKw : e.demandKW != null ? e.demandKW : e.billedKW || 0;
    const rateKwh = e.kwh > 0 && e.energyCost != null ? e.energyCost / e.kwh : e.kwhRate || 0;
    const energyCost = use * rateKwh;
    // a record with no stored kW rate keeps the kW dollars as billed
    const kwCost = e.kwRateTotal != null ? kw * e.kwRateTotal : (e.kwCost || 0) + (e.facKWCost || 0);
    // the fixed charges of the month, as billed (stored with the month: getBillFixedCost); no credit, no tax
    const otherCost = (billed ? e.otherCostAsBilled : e.otherCost) || 0;
    return { use, kw, rateKwh, rateKw: e.kwRateTotal != null ? e.kwRateTotal : null, energyCost, kwCost, otherCost, cost: energyCost + kwCost + otherCost };
  }
  if (g) {
    const use = g.thermsPredicted != null ? g.thermsPredicted : g.therms || 0;
    const billedEnergy = g.energyCost != null ? g.energyCost : (g.therms || 0) * (g.rate || 0);
    const rateTherm = g.therms > 0 ? billedEnergy / g.therms : g.rate || 0;
    const energyCost = use * rateTherm;
    const otherCost = (billed ? g.otherCostAsBilled : g.otherCost) || 0; // the fixed charges of the month, as billed (getBillFixedCost)
    return { use, kw: 0, rateKwh: rateTherm, rateKw: null, energyCost, kwCost: 0, otherCost, cost: energyCost + otherCost };
  }
  if (p) {
    const use = p.gallons || 0;
    const cost = p.cost > 0 ? p.cost : use * (p.rateYear || 0);
    return { use, kw: 0, rateKwh: use > 0 ? cost / use : 0, rateKw: null, energyCost: cost, kwCost: 0, otherCost: 0, cost };
  }
  if (w) {
    const use = w.kgalDate != null ? w.kgalDate : w.kgal || 0;
    const cost = w.cost || 0;
    return { use, kw: 0, rateKwh: use > 0 ? cost / use : 0, rateKw: null, energyCost: cost, kwCost: 0, otherCost: 0, cost };
  }
  return null;
}

// meterBaselineMonth(m, map, mo) - baselineMonthValues of one calendar month (mo 0-11) of a meter, with the baseline Actual kW of
// the meter's stored kW fit. For a reader that already holds the buildMoMap result (map) of the meter.
function meterBaselineMonth(m, map, mo, basis) {
  const kwFit = getContractFrozenKw(m, true);
  const fit = kwFit && kwFit.actualByCalMo ? kwFit.actualByCalMo[String(mo + 1).padStart(2, '0')] : null;
  return baselineMonthValues(map, mo, fit, basis);
}

// getMeterBaselineMonths(m, bills, incl) - the baseline of every calendar month of a meter: { map, byMo } (byMo[mo] =
// baselineMonthValues). A contracted meter reads its stored record (no bill is read); another meter builds the map from the bills
// of its baseline months. null when the meter has no baseline month with data.
function getMeterBaselineMonths(m, bills, incl, basis, weatherByYm) {
  const bl = m && m.baseline;
  if (!bl || !bl.months || !bl.months.length) return null;
  let map = null;
  let rows = null;
  let fit = null;
  const fz = getContractFrozenBaseline(m);
  if (fz) map = fz.moMapWx || fz.moMap;
  else {
    const savedReg = m._reg;
    // weatherByYm: the weather of the meter's building (getWeatherForBuilding(...).byYm). A reader that passes none gets rows with the
    // degree days of the bill fields only; every reader of a building meter passes it so all of them get the same rows.
    rows = bills && bills.length ? getNormRows(m, bills, incl, weatherByYm || null) : [];
    fit = m._reg && (m._reg.hdd || m._reg.cdd || m._reg.dual) ? m._reg : null; // null = no weather term: the model use is the date-normalized billed use. The weather fit getNormRows used for regrBaseline (the stored fit if valid, else the live fit): the fit behind kwhPredicted / thermsPredicted
    m._reg = savedReg; // getNormRows must not clobber the report's regression
    const blRows = rows.filter((r) => bl.months.includes(r.ym));
    if (!blRows.length) return null;
    map = buildMoMap(m, blRows, bills, incl);
  }
  const byMo = {};
  for (let mo = 0; mo < 12; mo++) {
    const v = meterBaselineMonth(m, map, mo, basis);
    if (v) byMo[mo] = v;
  }
  return { map, byMo, rows, fit }; // rows and fit = the norm rows and the weather fit the map was built from (null for a stored record: read fz.reg)
}

// getMeterBaselineMap(m, map) - a buildMoMap result of a meter with the baseline in the fields a table reads: use (kwh, therms,
// gallons, kgal), kW (demandKW = the baseline Actual kW), the kW dollars (kwCost, with facKWCost 0: the total kW rate already holds the
// facilities charge), energyCost and the cost (totalCost for electric, cost for the others) are the baselineMonthValues figures. The
// billed fields that are not baseline (billedKW, degree days, rates) stay as they are. The input map is not changed.
function getMeterBaselineMap(m, map, basis) {
  const out = { elecByMo: {}, gasByMo: {}, propaneByMo: {}, waterByMo: {} };
  for (let mo = 0; mo < 12; mo++) {
    const v = meterBaselineMonth(m, map, mo, basis);
    if (!v) continue;
    if (map.elecByMo && map.elecByMo[mo])
      out.elecByMo[mo] = Object.assign({}, map.elecByMo[mo], { kwh: v.use, demandKW: v.kw, kwCost: v.kwCost, facKWCost: 0, energyCost: v.energyCost, totalCost: v.cost });
    else if (map.gasByMo && map.gasByMo[mo]) out.gasByMo[mo] = Object.assign({}, map.gasByMo[mo], { therms: v.use, cost: v.cost });
    else if (map.propaneByMo && map.propaneByMo[mo]) out.propaneByMo[mo] = Object.assign({}, map.propaneByMo[mo], { gallons: v.use, cost: v.cost });
    else if (map.waterByMo && map.waterByMo[mo]) out.waterByMo[mo] = Object.assign({}, map.waterByMo[mo], { kgal: v.use, cost: v.cost });
  }
  return out;
}

// sumMeterMonthMaps(maps, mapKey) - the months of ONE fuel over every meter of a building: the summable fields of the buildMoMap or
// getMeterBaselineMap results added by calendar month (0-11). A rate is the average of the meters weighted by the use it is charged on
// (the month-rate rule of getMonthBillRate, over the meters); a meter with no rate in a month is not in it. normDays and degree days keep
// the first meter's value. Every table of a building uses it, so no table shows only the first or the last meter of a fuel.
function sumMeterMonthMaps(maps, mapKey) {
  const sumFields = {
    elecByMo: ['kwh', 'kwhPredicted', 'demandKW', 'billedKW', 'facKW', 'kwCost', 'facKWCost', 'energyCost', 'totalCost', 'totalCostPredicted', 'commodityCost', 'otherCost', 'otherCostAsBilled'],
    gasByMo: ['therms', 'thermsPredicted', 'cost', 'energyCost', 'otherCost', 'otherCostAsBilled'],
    propaneByMo: ['gallons', 'cost'],
    waterByMo: ['kgal', 'kgalDate', 'cost'],
  }[mapKey];
  // each rate and the quantity it is charged on
  const rateQuantity = {
    elecByMo: { kwhRate: 'kwh', kwRate: 'billedKW', kwRateTotal: 'demandKW' },
    gasByMo: { rate: 'therms' },
    propaneByMo: { rate: 'gallons', rateYear: 'gallons' },
    waterByMo: {},
  }[mapKey];
  const out = {};
  maps.forEach((meterMap) => {
    const months = (meterMap && meterMap[mapKey]) || {};
    Object.keys(months).forEach((mo) => {
      if (!out[mo]) {
        out[mo] = Object.assign({}, months[mo]);
        return;
      }
      sumFields.forEach((field) => {
        out[mo][field] = (out[mo][field] || 0) + (months[mo][field] || 0);
      });
    });
  });
  Object.keys(out).forEach((mo) => {
    const meterMonths = maps.map((meterMap) => meterMap && meterMap[mapKey] && meterMap[mapKey][mo]).filter(Boolean);
    if (meterMonths.length < 2) return; // one meter: its own rates
    Object.entries(rateQuantity).forEach(([rateField, quantityField]) => {
      const charged = meterMonths.filter((month) => month[rateField] > 0 && month[quantityField] > 0);
      const quantity = charged.reduce((sum, month) => sum + month[quantityField], 0);
      if (quantity > 0) out[mo][rateField] = charged.reduce((sum, month) => sum + month[rateField] * month[quantityField], 0) / quantity;
      else out[mo][rateField] = (meterMonths.find((month) => month[rateField] > 0) || meterMonths[0])[rateField];
    });
  });
  return out;
}

// getMeterBaselineTotals — ONE source of truth for a meter's baseline totals: the sum of the 12
// baseline months of getMeterBaselineMonths (Matt 2026-12-01: the baseline is the baseline-period
// use and cost, weather- and date-normalized, one figure per meter-month, frozen with the contract).
// Every "Baseline $ / kWh / Therms" reader (header strip, dashboard tab, Project Baseline panel,
// Energy Graphics card, Baseline report, xlsx export) must call this instead of re-summing bills
// independently. kwh / therms / gallons / kgal = the normalized baseline use; cost = the baseline cost
// of the cost rule (use x energy rate + Actual kW x total kW rate + charges that do not depend on use).
function getMeterBaselineTotals(m, bills, incl, basis, weatherByYm) {
  const empty = { kwh: 0, therms: 0, gallons: 0, kgal: 0, cost: 0, billedKW: 0, demandKW: 0, months: 0 };
  const bl = m && m.baseline;
  if (!bl || !bl.months || !bl.months.length) return empty;
  const base = getMeterBaselineMonths(m, bills, incl, basis, weatherByYm);
  if (!base) return empty;
  const map = base.map;
  const out = Object.assign({}, empty, { months: bl.months.length });
  const isElec = m.commodity === 'Electric',
    isGas = m.commodity === 'Gas',
    isPropane = m.commodity === 'Propane';
  for (let mo = 0; mo < 12; mo++) {
    const v = base.byMo[mo];
    if (!v) continue;
    out.cost += v.cost;
    if (isElec) {
      out.kwh += v.use;
      out.billedKW += map.elecByMo[mo].billedKW || 0;
      out.demandKW = Math.max(out.demandKW, map.elecByMo[mo].demandKW || 0);
    } else if (isGas) out.therms += v.use;
    else if (isPropane) out.gallons += v.use;
    else out.kgal += v.use;
  }
  return out;
}

// ── Propane Normalization ──────────────────────────────────────────────
// Propane is delivered in bulk (e.g. 500 gal on Jan 16, 800 gal on Apr 29).
// These deliveries don't match monthly billing periods. To get monthly usage,
// we spread each delivery's gallons across the months between the previous
// delivery and this one, weighted by Heating Degree Days (HDD).
//
// hddByMonth: {YYYY-MM: {hdd}} from ZIP weather cache (same as weatherByYm).
// Returns [{month: 'YYYY-MM', gallons: N, cost: N}, ...] sorted by month.
function normalizePropaneDeliveries(bills, hddByMonth) {
  if (!bills || bills.length === 0) return [];
  // Sort deliveries by date (start === end === DeliveryDate for propane)
  const sorted = bills
    .filter((b) => b.start)
    .slice()
    .sort((a, b) => _parseISO(a.start) - _parseISO(b.start));
  if (sorted.length === 0) return [];

  const result = {}; // {YYYY-MM: {gallons, cost}}

  // Helper: enumerate months between two dates (inclusive of partial months)
  // Returns [{ym, days}] — each entry is a calendar month with the number of
  // days that fall within [startDate, endDate).
  function monthSpans(startDate, endDate) {
    const spans = [];
    if (startDate >= endDate) return spans;
    let cur = new Date(startDate);
    while (cur < endDate) {
      const ym = cur.getFullYear() + '-' + String(cur.getMonth() + 1).padStart(2, '0');
      // Count days in this month that fall within [startDate, endDate)
      const moEnd = new Date(cur.getFullYear(), cur.getMonth() + 1, 1); // 1st of next month
      const spanEnd = endDate < moEnd ? endDate : moEnd;
      const days = calcDays(cur, spanEnd, false); // the ONE day-count rule (utility-data.js); local dates, no noon rounding
      if (days > 0) spans.push({ ym, days });
      cur = moEnd;
    }
    return spans;
  }

  for (let i = 1; i < sorted.length; i++) {
    const prevDelivery = sorted[i - 1];
    const thisDelivery = sorted[i];
    // The gallons from thisDelivery were consumed between prevDelivery date and thisDelivery date
    const gallons = parseBillNumberOrZero(thisDelivery.gallonsDelivered || thisDelivery.kwh) || 0;
    const cost =
      parseBillNumberOrZero(thisDelivery.totalCost) ||
      parseBillNumberOrZero(thisDelivery.subtotal) ||
      (parseBillNumberOrZero(thisDelivery.unitPrice) || 0) * gallons ||
      0;
    if (gallons <= 0) continue;

    const spanStart = _parseISO(prevDelivery.start);
    const spanEnd = _parseISO(thisDelivery.start);
    const spans = monthSpans(spanStart, spanEnd);
    if (spans.length === 0) continue;

    // Get HDD for each spanned month
    let totalHDD = 0;
    let totalDays = 0;
    const spanHDD = spans.map((s) => {
      const w = hddByMonth && hddByMonth[s.ym];
      // Scale monthly HDD by fraction of month covered
      const calDays = calDaysInMonth(s.ym);
      const frac = calDays > 0 ? s.days / calDays : 0;
      const hdd = w && w.hdd != null ? w.hdd * frac : 0;
      totalHDD += hdd;
      totalDays += s.days;
      return { ym: s.ym, days: s.days, hdd };
    });

    // Allocate gallons and cost proportionally
    spanHDD.forEach((s) => {
      let share;
      if (totalHDD > 0) {
        // Weight by HDD
        share = s.hdd / totalHDD;
      } else {
        // Summer / no HDD data: weight by days
        share = totalDays > 0 ? s.days / totalDays : 0;
      }
      const mGal = gallons * share;
      const mCost = cost * share;
      if (!result[s.ym]) {
        result[s.ym] = { gallons: 0, cost: 0 };
      }
      result[s.ym].gallons += mGal;
      result[s.ym].cost += mCost;
    });
  }

  // First delivery: estimate how far back consumption started using
  // the gal/HDD rate from the next inter-delivery period, then distribute
  // backwards via HDD weighting. If only 1 delivery exists, assign as lump.
  if (sorted.length >= 1) {
    const d = sorted[0];
    const gal = parseBillNumberOrZero(d.gallonsDelivered || d.kwh) || 0;
    const cost = parseBillNumberOrZero(d.totalCost) || parseBillNumberOrZero(d.subtotal) || (parseBillNumberOrZero(d.unitPrice) || 0) * gal || 0;
    if (gal > 0) {
      if (sorted.length === 1) {
        const ym = billMonth(d, sorted);
        result[ym] = { gallons: gal, cost: cost };
      } else {
        // Estimate consumption rate from the first measured period
        const d2 = sorted[1];
        const g2 = parseBillNumberOrZero(d2.gallonsDelivered || d2.kwh) || 0;
        const s1 = _parseISO(d.start),
          s2 = _parseISO(d2.start);
        const period1Spans = monthSpans(s1, s2);
        let period1HDD = 0;
        period1Spans.forEach(function (s) {
          const w = hddByMonth && hddByMonth[s.ym];
          const calDays = calDaysInMonth(s.ym);
          period1HDD += w && w.hdd ? w.hdd * (s.days / calDays) : 0;
        });
        const galPerHDD = period1HDD > 0 && g2 > 0 ? g2 / period1HDD : 0;
        // Walk backwards from delivery date until accumulated HDD accounts
        // for the first delivery's gallons (or max 6 months back)
        const targetHDD = galPerHDD > 0 ? gal / galPerHDD : 0;
        let accHDD = 0;
        const backSpans = [];
        const deliveryDate = _parseISO(d.start);
        for (let mo = 0; mo < 6; mo++) {
          const dt = new Date(deliveryDate);
          dt.setMonth(dt.getMonth() - mo);
          const ym = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0');
          const w = hddByMonth && hddByMonth[ym];
          const moHDD = w && w.hdd ? w.hdd : 0;
          // First month: only count days up to delivery date
          const calDays = calDaysInMonth(ym);
          const frac = mo === 0 ? Math.max(1, deliveryDate.getDate()) / calDays : 1;
          const hdd = moHDD * frac;
          backSpans.unshift({ ym, hdd });
          accHDD += hdd;
          if (targetHDD > 0 && accHDD >= targetHDD) break;
        }
        // Distribute first delivery's gallons across back-spans by HDD
        const totalBackHDD = backSpans.reduce(function (s, b) {
          return s + b.hdd;
        }, 0);
        backSpans.forEach(function (s) {
          const share = totalBackHDD > 0 ? s.hdd / totalBackHDD : 1 / backSpans.length;
          if (!result[s.ym]) result[s.ym] = { gallons: 0, cost: 0 };
          result[s.ym].gallons += gal * share;
          result[s.ym].cost += cost * share;
        });
      }
    }
  }

  // db012044: NO forward estimation past the last confirmed delivery.
  // A propane delivery refills the tank AFTER consumption — its gallons
  // represent usage over the period BEFORE it, back to the previous
  // delivery (the main loop above). Consumption after the LAST delivery has
  // not happened yet as far as the data knows: no refill has occurred to
  // measure it. Months after the last delivery are therefore left with NO
  // entry in `result` at all (zero gallons, zero cost, no row) until a real
  // future delivery arrives — at which point the main loop above picks up
  // that now-confirmed interval on the next recompute. A "last delivery
  // forward estimation" block previously lived here and invented monthly
  // gallons/cost past the last delivery using a borrowed gal/HDD rate; it
  // was removed because it fabricated unconfirmed usage that fed directly
  // into client-facing savings dollars (db012044).

  // 2026-09-10: SHOW the months after the last delivery instead of DROPPING
  // them, so the Performance Verification / Meter Performance table renders
  // one row per calendar month like electric/gas (mirrors the "zero out,
  // don't drop, months that haven't happened" pattern used for
  // electric/gas in app/report-engine.js filterThroughCurrentMonth()).
  // These are EXPLICIT HARD ZEROS — never a borrowed/estimated gal or rate
  // figure. That distinction is what makes this safe where the removed
  // db012044 forward-projection block was not: a hard { gallons: 0, cost: 0 }
  // row feeds the savings.js `galRate > 0` guard and forces totalCostSav to
  // 0 for that month, so it cannot fabricate savings dollars.
  // Window: month AFTER the last confirmed delivery, through the last
  // COMPLETE calendar month (the current, still-in-progress month is
  // excluded — no delivery could have happened for it yet, same reason
  // electric/gas bills for the in-progress month don't exist yet either).
  {
    const lastYm = billMonth(sorted[sorted.length - 1], sorted);
    const now = new Date();
    const prevMoDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const windowEndYm = prevMoDate.getFullYear() + '-' + String(prevMoDate.getMonth() + 1).padStart(2, '0');
    let [zy, zm] = lastYm.split('-').map(Number);
    while (true) {
      zm++;
      if (zm > 12) {
        zm = 1;
        zy++;
      }
      const ym = zy + '-' + String(zm).padStart(2, '0');
      if (ym > windowEndYm) break;
      // 2026-09-10 (zero-fill guard): mark these rows zeroFill:true so every
      // downstream statistical/aggregation consumer (regression fitting,
      // anomaly detection, trailing-N window gathers, calendar-month averages)
      // can tell a real observation apart from an explicit hard zero and skip
      // it. The Meter Performance / Performance Verification DISPLAY path
      // (lib/perf-table.js) still SHOWS these rows — it does not filter on
      // this flag, only zeroes its own derived per-row savings fields for them.
      if (!result[ym]) result[ym] = { gallons: 0, cost: 0, zeroFill: true };
    }
  }

  return Object.entries(result)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, v]) => ({ month, gallons: v.gallons, cost: v.cost, zeroFill: !!v.zeroFill }));
}

function getNormRows(m, bills, incl, weatherByYm, projId) {
  // Build one entry per calendar month by prorating each bill across every month it spans.
  // A bill from 2/1–2/15 and a bill from 2/15–3/1 will correctly populate both Feb AND March:
  //   2/1–2/15:  15 days entirely in Feb  → all usage/cost to Feb
  //   2/15–3/1:  14 days in Feb, 1 day in March → 14/15 of usage/cost to Feb, 1/15 to March
  // This handles both split-month billing and normal billing (majority already goes to the right month).
  //
  // weatherByYm: optional map of {YYYY-MM: {hdd, cdd, avgTemp}} loaded from the ZIP weather cache.
  // When provided, HDD/CDD/avgTemp for each calendar month come from the weather CSV directly,
  // rather than being prorated from bill-row values. This is the preferred source.
  //
  // projId: the project the meter belongs to. The caller passes it (this function never reads a UI selection); it picks the project's normalization basis.

  const byMonth = {};
  const isElec = m.commodity === 'Electric',
    isGas = m.commodity === 'Gas',
    isPropane = m.commodity === 'Propane',
    isSewer = m.commodity === 'Sewer';
  const rowCostBasis = getProjectCostBasis(projId);

  // ── Propane: use HDD-weighted normalization instead of day-prorating ──
  // Propane deliveries have start===end (DeliveryDate), so the normal
  // day-prorating logic produces a single day per delivery. Instead, we
  // spread each delivery's gallons across the months between deliveries,
  // weighted by HDD (heating load).
  if (isPropane) {
    const normRows = normalizePropaneDeliveries(bills, weatherByYm);
    normRows.forEach((nr) => {
      const calDays = calDaysInMonth(nr.month);
      byMonth[nr.month] = {
        ym: nr.month,
        start: nr.month + '-01',
        end: nr.month + '-' + String(calDays).padStart(2, '0'),
        days: calDays,
        usage: nr.gallons,
        cost: nr.cost,
        chargesCost: nr.cost,
        hddSum: 0,
        cddSum: 0,
        tmpSum: 0,
        wSum: 0,
        hasHdd: false,
        hasCdd: false,
        hasTmp: false,
        _ids: ['propane_norm'],
        // 2026-09-10 (zero-fill guard): carries normalizePropaneDeliveries()'s
        // zeroFill flag through so statistical consumers below can skip it.
        zeroFill: !!nr.zeroFill,
      };
    });
  } else {
    // ── Standard commodity (Electric / Gas / Water): day-prorate across months ──
    bills.forEach((row) => {
      if (!row.start || !row.end) return;
      const totalDays = Math.max(1, parseInt(calcDays(row.start, row.end, incl)) || 1);
      // Gas usage field chain (2026-09-22): calls the canonical resolveGasUsageTherms()
      // (computations/savings.js) — canonical row.therms is only populated by manual edits, so
      // CSV-imported gas bills (naturalGasTherms/naturalGasMMbtu/naturalGasCCF) would read as 0
      // here without it, zeroing the Normalized tab, baseline, and Site EUI. Same helper the
      // Baseline & Savings report's raw bill page uses, so the site path and the report page
      // agree on the same bill.
      const usage = isElec
        ? parseBillNumberOrZero(row.kwh) || 0
        : isGas
          ? resolveGasUsageTherms(row)
          : isSewer
            ? parseBillNumberOrZero(row.sewerUsage) || parseBillNumberOrZero(row.waterUsage) || 0
            : parseBillNumberOrZero(row.waterUsage) || 0;
      const cost = isElec
        ? parseBillNumberOrZero(row.totalCost) || 0
        : isGas
          ? getBillGasCost(row) // the ONE gas cost accessor (computations/rates.js): visible Gas Charge
          : parseBillNumberOrZero(row.cost) || parseBillNumberOrZero(row.totalCost) || 0;
      // The actual cost of the bill on the cost basis of the project (getBillChargesCost: gas = gas charge + customer charge). The
      // Utility Audit reads it as chargesCost (UA-D1, Matt 2026-12-30). cost above stays the gas charge for the Normalized tab.
      const chargesCost = isGas ? getBillChargesCost(row, 'Gas', rowCostBasis) : cost;
      // Bill-level weather — only used as fallback if no ZIP weather cache
      // A missing value stays null (never read as 0 degrees); the guards below skip it.
      const _wxNum = (v) => (v == null || v === '' || !Number.isFinite(parseFloat(v)) ? null : parseFloat(v));
      const hdd = _wxNum(row.hdd);
      const cdd = _wxNum(row.cdd);
      const avgTmp = _wxNum(row.avgTemp);

      // Count actual days per calendar month that this bill spans
      const monthDays = _nmMonthDays(row.start, row.end);
      if (!monthDays) return;

      // Prorate usage/cost/days into each spanned month
      const spannedTotal = Object.values(monthDays).reduce((a, b) => a + b, 0) || 1;
      Object.entries(monthDays).forEach(([ym, daysInMonth]) => {
        const frac = daysInMonth / spannedTotal;
        const pUsage = usage * frac;
        const pCost = cost * frac;
        const pChargesCost = chargesCost * frac;
        const pDays = daysInMonth;

        if (byMonth[ym]) {
          byMonth[ym].usage += pUsage;
          byMonth[ym].cost += pCost;
          byMonth[ym].chargesCost += pChargesCost;
          byMonth[ym].days += pDays;
          // Longest single contributing bill's own total span (start-to-end, not
          // prorated into this month) — used below to tell a genuinely short/stub
          // bill apart from a complete bill that just straddles a month boundary.
          byMonth[ym].maxBillDays = Math.max(byMonth[ym].maxBillDays || 0, totalDays);
          // Only accumulate bill-level weather if no ZIP weather cache
          if (!weatherByYm) {
            if (hdd) {
              byMonth[ym].hddSum = (byMonth[ym].hddSum || 0) + hdd * frac;
              byMonth[ym].hasHdd = true;
            }
            if (cdd) {
              byMonth[ym].cddSum = (byMonth[ym].cddSum || 0) + cdd * frac;
              byMonth[ym].hasCdd = true;
            }
            if (avgTmp) {
              byMonth[ym].tmpSum = (byMonth[ym].tmpSum || 0) + avgTmp * frac;
              byMonth[ym].hasTmp = true;
            }
            byMonth[ym].wSum = (byMonth[ym].wSum || 0) + frac;
          }
          // Estimated rows (feat/estimate-missing-period, 2026-09-25):
          // carry row.estimated through so any month with a synthetic,
          // computed-not-real bill contributing to it is flagged — same
          // accumulate-across-contributing-bills pattern as hasHdd/hasCdd
          // above. Consumed below at rawRows build time.
          if (row.estimated) byMonth[ym].hasEstimatedBill = true;
          byMonth[ym]._ids.push(row.id);
        } else {
          byMonth[ym] = {
            ym,
            start: row.start,
            end: row.end,
            days: pDays,
            usage: pUsage,
            cost: pCost,
            chargesCost: pChargesCost,
            hddSum: !weatherByYm && hdd ? hdd * frac : 0,
            cddSum: !weatherByYm && cdd ? cdd * frac : 0,
            tmpSum: !weatherByYm && avgTmp ? avgTmp * frac : 0,
            wSum: !weatherByYm ? frac : 0,
            hasHdd: !weatherByYm && !!hdd,
            hasCdd: !weatherByYm && !!cdd,
            hasTmp: !weatherByYm && !!avgTmp,
            hasEstimatedBill: !!row.estimated,
            _ids: [row.id],
            maxBillDays: totalDays,
          };
        }
      });
    });
  } // end non-propane branch

  // Build rows first pass — compute weather, usage, etc.
  const rawRows = Object.entries(byMonth)
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([ym, r]) => {
      const usagePerDay = r.days > 0 ? r.usage / r.days : 0;
      const calDays = calDaysInMonth(ym);
      // Flag months where bill coverage is less than 90% of calendar days — partial first/last months
      const partial = r.days < calDays * 0.9;
      // 2026-09-15 (genuinely-incomplete vs irregular-but-complete): 'partial' above only
      // measures this calendar month's OWN day coverage, so it conflates two different
      // situations — (a) a genuinely short/stub bill that doesn't reach the end of its
      // month (no real post-baseline data yet — the Client C baseline-only case) vs.
      // (b) a complete bill that's simply long enough to straddle a calendar-month
      // boundary (water/sewer bi-monthly cycles), so no single month gets 90% of it even
      // though the underlying bill is a full, complete cycle. incompleteCycle distinguishes
      // them using the longest contributing bill's own total span (maxBillDays, its raw
      // start-to-end length — not its prorated share of this one month): only a row whose
      // longest contributing bill is itself shorter than a full cycle is "genuinely
      // incomplete". MIN_FULL_CYCLE_DAYS reuses the same 90%-of-a-month logic as 'partial',
      // applied to the shortest possible calendar month (28 days) as a fixed reference
      // instead of whichever month the bill happens to land in.
      // Consumers that must not book/display phantom savings from a stub bill
      // (computations/savings.js postRows, lib/perf-table.js's partial-row fallback) key
      // off this flag instead of the raw 'partial' flag. Regression/anomaly-detection
      // callers keep using the raw 'partial' flag — unaffected, out of scope for this fix.
      const MIN_FULL_CYCLE_DAYS = 25; // ~90% of 28 (shortest calendar month)
      const incompleteCycle = partial && (r.maxBillDays || 0) < MIN_FULL_CYCLE_DAYS;
      let hdd, cdd, avgTemp;
      if (weatherByYm && weatherByYm[ym]) {
        const w = weatherByYm[ym];
        hdd = w.hdd != null ? w.hdd : null;
        cdd = w.cdd != null ? w.cdd : null;
        avgTemp = w.avgTemp != null ? w.avgTemp : null;
      } else {
        hdd = r.hasHdd ? (r.wSum > 0 ? r.hddSum / r.wSum : 0) : null;
        cdd = r.hasCdd ? (r.wSum > 0 ? r.cddSum / r.wSum : 0) : null;
        avgTemp = r.hasTmp ? (r.wSum > 0 ? r.tmpSum / r.wSum : 0) : null;
      }
      const hddNorm = hdd != null && hdd > 0 ? r.usage / hdd : null;
      const cddNorm = cdd != null && cdd > 0 ? r.usage / cdd : null;
      const isElecMeter = m.commodity === 'Electric';
      const weatherNorm = isElecMeter ? cddNorm : hddNorm;
      const weatherDenom = isElecMeter ? cdd : hdd;
      const [yr, mo] = ym.split('-');
      const dt = new Date(parseInt(yr), parseInt(mo) - 1, 1);
      const label = dt.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
      // normDays: calendar days in this YYYY-MM (used for regression baseline with 'calendar' basis)
      const normDays = calDaysInMonth(ym);
      return {
        id: r._ids[0],
        ym,
        start: r.start,
        end: r.end,
        days: r.days,
        normDays,
        partial,
        incompleteCycle,
        // 2026-09-10 (zero-fill guard): true only for propane's explicit
        // hard-zero fill-in rows (normalizePropaneDeliveries). Never true for
        // Electric/Gas/Water/Sewer rows. Statistical/aggregation consumers
        // (regression fit, anomaly detection, trailing-N windows, calendar-
        // month averages) must skip rows where this is true; the Meter
        // Performance display table does NOT filter on it.
        zeroFill: !!r.zeroFill,
        // Estimate missing period (feat/estimate-missing-period, 2026-09-25):
        // true when a user-added estimated bill (see estimateMissingPeriod,
        // app/csv-import.js) contributed usage to this calendar month.
        // Display-only flag —
        // consumed by the Bills/Normalized/Baseline tabs and the Appendix D
        // report table to label the month "Estimated"; never changes usage
        // math here.
        estimated: !!r.hasEstimatedBill,
        usage: r.usage,
        usagePerDay,
        cost: r.cost,
        chargesCost: r.chargesCost,
        hdd,
        cdd,
        avgTemp,
        hddNorm,
        cddNorm,
        weatherNorm,
        weatherDenom,
        label,
        isBaseline: !!(m.baseline && m.baseline.months && m.baseline.months.includes(ym)),
        regrBaseline: null, // filled in second pass below
      };
    });

  // Second pass: every row gets the baseline model (the stored frozen fit, else the baseline-period fit below).
  // Field relocation (2026-09-24): normBasis lives on the project record, not the
  // shared customer blob.
  const normBasis = getProjectNormBasis(projId);
  const _rawFrozenReg = m.baseline?.reg || null;
  // A frozen regression with null coefficients means the baseline was saved
  // before weather data was uploaded. Treat it as absent so the live
  // regression (computed from current weather data) can take over.
  const isElecMeter = m.commodity === 'Electric';
  const frozenRegValid = _rawFrozenReg && ((isElecMeter && _rawFrozenReg.cdd) || (!isElecMeter && _rawFrozenReg.hdd));
  const frozenReg = frozenRegValid ? _rawFrozenReg : null;

  // No valid stored fit: the baseline months are fitted on the baseline-period rows ONLY (the baseline is frozen, Matt 2026-12-01):
  // a bill that arrives after the baseline period never changes them. Too few baseline rows = no fit term = the date-normalized billed use.
  // The same fit serves EVERY row: a reporting month's expected use is the baseline model at that month's weather (Matt's settled definition),
  // never a fit trained on the reporting months. A meter with no baseline months defined has no baseline model: it gets the all-rows fit (display only).
  const hasBaselineRows = rawRows.some((r) => r.isBaseline);
  const baselineFit = frozenReg ? null : computeMeterRegression(hasBaselineRows ? rawRows.filter((r) => r.isBaseline) : rawRows);
  const fit = isWeatherAdjustedCommodity(m.commodity) ? frozenReg || baselineFit : null; // no weather fit for water, sewer, stormwater, steam
  const blOverrides = m.baseline?.overrides || {};
  rawRows.forEach((row) => {
    if (blOverrides[row.ym] != null) {
      row.regrBaseline = blOverrides[row.ym];
    } else {
      row.regrBaseline = regressionBaseline(row, fit, m.commodity, normBasis);
    }
  });
  // Attach regression to meter object for display in UI (not persisted, recomputed each render)
  m._reg = fit;

  return rawRows;
}

// ── Long-term Normal HDD/CDD ───────────────────────────────────────────────
// Computes multi-year average (normal) HDD and CDD for each calendar month
// using the weather cache rows (same format as wddLoadCache output).
//
// weatherRows: array of {ym: 'YYYY-MM', hdd, cdd, avgTemp} from the ZIP cache
// Returns: { '01': {hdd, cdd}, '02': {...}, ... '12': {...} }
//          or null if fewer than 3 complete years are present.
//
// "Complete year" = all 12 calendar months (01–12) present for that year.
// Only complete years are included in the averages so that partial years
// (e.g. a mid-year upload or the current in-progress year) don't bias results.
function computeLongTermNormals(weatherRows) {
  if (!weatherRows || weatherRows.length === 0) return null;

  // Group rows by year, then by month
  var byYear = {}; // { YYYY: { '01': {hdd, cdd}, ... } }
  weatherRows.forEach(function (r) {
    if (!r || !r.ym) return;
    var parts = r.ym.split('-');
    if (parts.length < 2) return;
    var yr = parts[0];
    var mo = parts[1]; // '01'–'12'
    if (!byYear[yr]) byYear[yr] = {};
    // A month with no HDD or no CDD is a missing month, never 0: the year is then not complete.
    if (r.hdd == null || r.cdd == null) return;
    byYear[yr][mo] = { hdd: Number(r.hdd), cdd: Number(r.cdd) };
  });

  // Keep only complete years (all 12 months present)
  var allMonths = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
  var completeYears = Object.keys(byYear).filter(function (yr) {
    return allMonths.every(function (mo) {
      return byYear[yr][mo] != null;
    });
  });

  // Require at least 3 complete years for a meaningful normal
  if (completeYears.length < 3) return null;

  // Average HDD and CDD by calendar month across all complete years
  var normals = {}; // { '01': {hdd, cdd}, ... }
  allMonths.forEach(function (mo) {
    var hddSum = 0,
      cddSum = 0,
      cnt = 0;
    completeYears.forEach(function (yr) {
      var entry = byYear[yr][mo];
      if (entry) {
        hddSum += entry.hdd;
        cddSum += entry.cdd;
        cnt++;
      }
    });
    normals[mo] = {
      hdd: cnt > 0 ? hddSum / cnt : 0,
      cdd: cnt > 0 ? cddSum / cnt : 0,
    };
  });

  return normals;
}
