// computations/bill-flags.js - the ONE bill-flag engine (pure, no DOM).
//
// computeMeterFlagSummary(meter, building) -> { flaggedBills, flagCount, perBill, countedPerBill }
//   perBill = every flag; countedPerBill / flaggedBills / flagCount = only BILL_COUNTED_FLAG_RULES.
// computeBuildingFlagSummary(building, isExcluded) -> { flaggedBills, flagCount, byMeter, firstFlaggedMeterId }
// computeProjectFlagSummary(buildings, isExcluded) -> { flaggedBills, flagCount, byBuilding, firstFlagged }
//   isExcluded(meter): a baseline-excluded meter adds nothing to the building or project count.
//
// Every flag count on the site calls these: the Bills tab banner, the meter pill, the building badge,
// the Review Bill Corrections panel and the data-quality score. A flag means "look at this bill":
// a billing error or a big usage change. Normal weather and normal rate changes never flag.
//
// Shared helpers used (never copied here): calcDays and fmtDate (app/utility-data.js), billMonth and
// detectGap (computations/normalization.js), parseBillNumber (lib/formatting.js), getBillUsageOrNull
// (computations/savings.js), getBillUsageCharge and getStoredRate (computations/rates.js).
// A blank value is null (missing); a real 0 is 0.
// Tests: tools/test-bill-flag-rules.js. Gate: tools/gate-single-bill-flag-count.js.

// Every threshold lives here and nowhere else. Each is justified from the 2026-09-30 backup
// (plan 2026-10-05-bill-flag-rules-redesign.md section 3.3).
const BILL_FLAG_THRESHOLDS = {
  GAP_DAYS: 3, // same as detectGap and the Bills table gap row (read_continuity skips a bill pair with a gap)
  OVERLAP_DAYS: 3,
  PERIOD_LO: 0.5, // billing period vs the meter's usual period
  PERIOD_HI: 2.0,
  PERIOD_MIN_BILLS: 6,
  DAYS_PRINTED_TOL: 1, // printed days vs date span
  SUM_ABS: 0.1, // charge parts vs total, dollars
  SUM_REL: 0.001,
  READ_REL: 0.02, // read difference x multiplier vs kWh
  READ_ABS: 5,
  GAS_READ_RATIO_TOL: 0.1, // gas therms per read unit vs the meter's usual
  METER_IDENTITY_ABS: 0.5, // one meter of a two-meter bill: end - start vs difference, difference x multiplier vs kWh
  METER_IDENTITY_REL: 0.001,
  READ_CONTINUITY_REL: 0.001, // start read vs previous end read
  READ_CONTINUITY_ABS: 1,
  USAGE_MULT: 4, // same calendar month, 2 or more other years
  USAGE_MULT_ONE_PEER: 8, // same calendar month, only 1 other year
  USAGE_MIN_PEERS: 1,
  OUTLIER_SWING: 2, // entry check (detectStatisticalOutliers): warn at this many times above, or 1/this below, the same-month mean of 2+ other years
  MATERIAL_FRAC: 0.1, // skip dead months: larger daily use under this share of the meter's 90th percentile
  RATE_MULT: 3, // total charge vs usage x the meter's usual rate
  USAGE_CHARGE_MIN_USAGE_FRAC: 0.5, // only bills with at least this share of the meter's middle usage are tested
  USAGE_CHARGE_MULT: 2, // the bill's own rate (usage charge / usage, getStoredRate) vs the meter's usual own rate
  FLAT_CHARGE_BILLS: 3, // a usage charge repeated (to the cent) on this many bills is flat or a minimum: those bills are not tested
  RATE_MIN_BILLS: 6,
  RATE_MIN_USAGE_FRAC: 0.1,
  ZERO_CHARGE_MULT: 2,
  PARITY_MULT: 3, // water gallons vs sewer gallons, same month
  GAS_COST_FIELD_TOL: 1, // gas "Cost" column vs the bill's own parts, dollars
  MIN_BILL_USAGE_FRAC: 0.25, // a "usual minimum bill" comes from bills at or under this share of median usage
};

// Rule id -> column label shown on the flagged cell. The dismissal id of a flag is its rule id.
const BILL_FLAG_RULES = {
  dates_missing: {
    label: 'Billing Dates',
    severity: 'error',
    rule: "Flag a bill with a blank start date or end date. Every bill needs both dates.",
  },
  period_length: {
    label: 'Billing Days',
    severity: 'warn',
    rule: "Flag a bill whose days are under PERIOD_LO x or over PERIOD_HI x the meter's middle days, or whose end date is not after its start date.",
  },
  days_mismatch: {
    label: 'Billing Days',
    severity: 'warn',
    rule: "Flag when the printed days differ from the dates by more than DAYS_PRINTED_TOL day.",
  },
  period_overlap: {
    label: 'Start Date',
    severity: 'error',
    rule: "Flag when a bill overlaps an earlier bill by more than OVERLAP_DAYS days.",
  },
  duplicate_bill: {
    label: 'Start Date',
    severity: 'error',
    rule: "Flag when an earlier bill has the same dates, or the same start date and total.",
  },
  charge_sum_mismatch: {
    label: 'Total Cost',
    severity: 'error',
    rule: "Flag when the charge parts differ from the total by more than SUM_ABS dollars or SUM_REL of the total.",
  },
  cost_field_mismatch: {
    label: 'Gas Charge',
    severity: 'error',
    rule: "Flag when the gas cost column matches none of the bill's own parts within GAS_COST_FIELD_TOL dollars.",
  },
  read_usage_mismatch: {
    label: 'Usage',
    severity: 'error',
    rule: "Electric: flag when read difference x multiplier differs from the kWh by more than READ_REL or READ_ABS. Gas: flag when the therms per read unit is more than GAS_READ_RATIO_TOL off the meter's usual ratio.",
  },
  read_continuity: {
    label: 'Start Read',
    severity: 'warn',
    rule: "Flag when the start read differs from the previous end read by more than READ_CONTINUITY_REL or READ_CONTINUITY_ABS.",
  },
  read_rollback: {
    label: 'Read Difference',
    severity: 'error',
    rule: "Flag an electric read difference below 0.",
  },
  printed_read_mismatch: {
    label: 'Usage',
    severity: 'warn',
    rule: "Flag when the PDF printed no kWh and the computed kWh rests on reads that disagree with the printed read difference.",
  },
  meter_read_identity: {
    label: 'Read Difference',
    severity: 'warn',
    rule: "Flag a two-meter electric bill when, for one meter, end read - start read is not the read difference, or read difference x multiplier is not the kWh of that meter, or the start and end read at the top of the bill do not come from one meter.",
  },
  held_for_review: {
    label: 'Total Cost',
    severity: 'warn',
    rule: "Flag a saved bill that the reader held for review (_manualReview): a value is not printed on the page, was worked out from other lines, or could not be proven. The flag shows the reader's reason.",
  },
  usage_missing: {
    label: 'Usage',
    severity: 'warn',
    rule: "Flag when usage is blank and a charge or a read difference shows use. Also flag usage of 0 when the charge is more than ZERO_CHARGE_MULT x the meter's smallest usual bill.",
  },
  usage_negative: {
    label: 'Usage',
    severity: 'warn',
    rule: "Flag usage below 0.",
  },
  cost_missing: {
    label: 'Total Cost',
    severity: 'warn',
    rule: "Flag a blank total cost.",
  },
  charge_vs_usage: {
    label: 'Total Cost',
    severity: 'warn',
    rule: "Flag when the charge is RATE_MULT x or more away from the meter's usual fixed charge plus usage x its usual rate (or its smallest usual bill).",
  },
  usage_charge_mismatch: {
    label: 'Usage',
    severity: 'warn',
    rule: "Flag when the usage charge is USAGE_CHARGE_MULT x or more away from usage x the meter's usual own rate.",
  },
  water_sewer_parity: {
    label: 'Usage',
    severity: 'warn',
    rule: "Flag when water and sewer gallons in the same month differ by PARITY_MULT x or more.",
  },
  usage_vs_same_month: {
    label: 'Usage',
    severity: 'warn',
    rule: "Flag when usage per day is USAGE_MULT x or more away from the other years in the same month (USAGE_MULT_ONE_PEER with one other year).",
  },
};
// The ONE list of flag types that are counted (sidebar, building row, meter pill, Bills banner). A type is here only when
// the problem changes usage, kW, cost, billing dates or a missing bill, or the baseline rate (charge_vs_usage and
// usage_charge_mismatch drop the bill from the baseline rates). Left out: usage_vs_same_month and water_sewer_parity
// (statistical), days_mismatch, cost_field_mismatch (dead copy of a gas field) and the read notes read_continuity,
// read_rollback and read_usage_mismatch. A left-out flag still shows in that bill row's own hover. printed_read_mismatch is
// counted: the rule emits it only when the kWh was computed from reads that disagree (the usage is in doubt).
const BILL_COUNTED_FLAG_RULES = [
  'dates_missing',
  'period_length',
  'period_overlap',
  'duplicate_bill',
  'charge_sum_mismatch',
  'printed_read_mismatch',
  'usage_missing',
  'usage_negative',
  'cost_missing',
  'charge_vs_usage',
  'usage_charge_mismatch',
  'meter_read_identity',
  'held_for_review',
];

// The Bills table column that holds a commodity's usage (where the flag dot is drawn).
const _BF_USAGE_COLUMN = {
  Electric: 'kwh',
  Gas: 'naturalGasTherms',
  Water: 'waterUsage',
  Sewer: 'sewerUsage',
  Propane: 'gallonsDelivered',
};

const _BF_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _BF_MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function _bfFmt(n, d) {
  return n === null || n === undefined
    ? 'blank'
    : Number(n).toLocaleString('en-US', { maximumFractionDigits: d === undefined ? 1 : d });
}
function _bfMoney(n) {
  return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function _bfDate(d) {
  return d ? fmtDate(d) : 'blank';
}
function _bfPeriod(b) {
  return _bfDate(b.start) + ' to ' + _bfDate(b.end);
}
// The read identities of each meter of a two-meter bill (Meter1_, Meter2_ fields) and the top-level reads. Returns the
// sentences of the identities that fail ([] when all hold or the bill has no per-meter reads). One owner: the flag
// meter_read_identity and nothing else decides this.
function _bfMeterIdentityProblems(b) {
  const T = BILL_FLAG_THRESHOLDS;
  const num = parseBillNumber;
  const out = [];
  const tol = (x) => Math.max(T.METER_IDENTITY_ABS, T.METER_IDENTITY_REL * Math.abs(x));
  const pairs = [];
  [1, 2].forEach((k) => {
    const s = num(b['Meter' + k + '_StartRead']),
      e = num(b['Meter' + k + '_EndRead']),
      df = num(b['Meter' + k + '_ReadDiff']),
      mu = num(b['Meter' + k + '_Multiplier']),
      kwh = num(b['Meter' + k + '_kWh']);
    if (s !== null && e !== null) pairs.push([s, e]);
    if (s !== null && e !== null && df !== null && Math.abs(e - s - df) > tol(df))
      out.push('Meter ' + k + ': end read ' + _bfFmt(e, 4) + ' minus start read ' + _bfFmt(s, 4) + ' is ' + _bfFmt(e - s, 4) + ', but the read difference is ' + _bfFmt(df, 4) + '.');
    if (df !== null && mu !== null && kwh !== null && Math.abs(df * mu - kwh) > tol(kwh))
      out.push('Meter ' + k + ': read difference ' + _bfFmt(df, 4) + ' x multiplier ' + _bfFmt(mu, 4) + ' is ' + _bfFmt(df * mu, 4) + ' kWh, but the meter shows ' + _bfFmt(kwh, 4) + ' kWh.');
  });
  const top = [num(b.startRead), num(b.endRead)];
  if (pairs.length === 2 && top[0] !== null && top[1] !== null) {
    const near = (x, y) => Math.abs(x - y) <= 0.01;
    const same = pairs.some((p) => near(p[0], top[0]) && near(p[1], top[1]));
    // Two meters that run one after the other (a meter change or a split period): the end read of one is the start
    // read of the other, so the top reads are the first start and the last end.
    const chain = [
      [pairs[0], pairs[1]],
      [pairs[1], pairs[0]],
    ].some(([first, second]) => near(first[1], second[0]) && near(first[0], top[0]) && near(second[1], top[1]));
    if (!same && !chain) out.push('The start read and the end read at the top of the bill come from different meters.');
  }
  return out;
}
function _bfMedian(a) {
  const s = a.filter((v) => v !== null && isFinite(v)).sort((x, y) => x - y);
  if (!s.length) return null;
  const k = Math.floor(s.length / 2);
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
}
function _bfUnit(commodity) {
  return commodity === 'Electric' ? 'kWh' : commodity === 'Gas' ? 'therms' : 'gal';
}
// Whole days between two dates through the one day-count function; null when a date is blank.
function _bfDays(start, end, incl) {
  const d = calcDays(start, end, incl);
  return d === '' || d === null || isNaN(d) ? null : d;
}
function _bfSortByStart(bills) {
  return bills.slice().sort((a, b) => (a.start || '9999').localeCompare(b.start || '9999'));
}
// Month index 0-11 and year of a bill from the ONE month rule (billMonth chain across the meter's bills).
function _bfChainMonth(b, incl, sortedAll) {
  if (!b.start || !b.end) return null;
  const ym = billMonth(b, sortedAll);
  const m = /^(\d{4})-(\d{2})/.exec(ym || '');
  return m ? { yr: +m[1], mo: +m[2] - 1 } : null;
}
// The ONE test for "same calendar month, a different year" (usage_vs_same_month below and the outlier check in
// app/bill-analysis.js both call it). cm = a { yr, mo } from _bfChainMonth.
function _bfSameMonthOtherYear(a, b) {
  return !!a && !!b && a.mo === b.mo && a.yr !== b.yr;
}
// The bills in `others` that fall in the same calendar month as `target` in another year. Bills are read by their
// start/end (or BillingPeriodStart/BillingPeriodEnd for an extracted bill); the month of each comes from the one
// month rule (billMonth) over the chain of all of them. Used by detectStatisticalOutliers (app/bill-analysis.js).
function billsInSameMonthOtherYears(target, others) {
  // An extracted bill carries M/D/YYYY text; a stored bill carries ISO. billMonth reads ISO. The ONE converter for
  // bill date text is toIsoDate (lib/date-helpers.js).
  const span = (x) => ({
    bill: x,
    start: toIsoDate(x.start || x.BillingPeriodStart || ''),
    end: toIsoDate(x.end || x.BillingPeriodEnd || ''),
  });
  const t = span(target);
  const rows = others.map(span);
  const chain = _bfSortByStart(rows.concat([t]));
  const tm = _bfChainMonth(t, true, chain);
  if (!tm) return [];
  return rows.filter((r) => _bfSameMonthOtherYear(_bfChainMonth(r, true, chain), tm)).map((r) => r.bill);
}
function _bfMonthLabel(cm) {
  return cm ? _BF_MONTHS[cm.mo] + ' ' + cm.yr : '';
}

function _bfVarCharge(b, c, total) {
  const pick = { Gas: 'gasCharge', Water: 'waterCharge', Sewer: 'sewerCharge' }[c];
  if (pick) {
    const g = parseBillNumber(b[pick]);
    if (g !== null) return g;
  }
  return total;
}
// Returns { sum, label, fields } (fields = the stored charge parts the sum is made of; the PDF re-read uses them to
// know which fields the charge-sum check judges) or null when the bill has no parts.
function _bfComponents(b, c) {
  const num = parseBillNumber;
  const parts = (label, ...fields) => ({ sum: fields.reduce((a, x) => a + (num(b[x]) || 0), 0), label, fields });
  if (c === 'Electric' && num(b.kwhCost) !== null)
    return parts('kW cost + kWh cost + other + tax + facilities + solar credit', 'kwCost', 'kwhCost', 'otherCost', 'taxCost', 'facKWCost', 'solarCredit');
  if (c === 'Gas' && num(b.gasCharge) !== null && num(b.customerCharge) !== null && num(b.fuelAdjustment) !== null)
    return parts('customer charge + gas charge + fuel adjustment', 'customerCharge', 'gasCharge', 'fuelAdjustment');
  if (c === 'Water' && num(b.waterCharge) !== null) return parts('water charge + protection fee + debt payment + franchise fee', 'waterCharge', 'waterProtectionFee', 'waterDebtPayment', 'waterFranchiseFee');
  if (c === 'Sewer' && num(b.sewerCharge) !== null) return parts('sewer charge + franchise fee', 'sewerCharge', 'sewerFranchiseFee');
  if (c === 'Stormwater' && num(b.stormWaterCharge) !== null) return parts('stormwater charge', 'stormWaterCharge');
  return null;
}
// A solar credit lowers the total; add it back before comparing a total with usage x rate.
function _bfCostBasis(b, cost) {
  return cost !== null && parseBillNumber(b.solarCredit) < 0 ? cost - parseBillNumber(b.solarCredit) : cost;
}
// A gas supplier bill: the gas itself billed apart from the utility. It has no start read, no end read and no customer
// charge (the reads and the fixed charge are on the utility's bill), and its read difference is blank or a stored 0 (not
// a read). Such a bill is not judged by reads, and it never proves a zero use.
function _bfIsGasSupplierBill(b, c) {
  if (c !== 'Gas') return false;
  const rd = parseBillNumber(b.readDifference);
  return (
    parseBillNumber(b.startRead) === null &&
    parseBillNumber(b.endRead) === null &&
    parseBillNumber(b.customerCharge) === null &&
    (rd === null || rd === 0)
  );
}
// The read unit of a gas bill: 'MCF' when the reads are printed in MCF (one read unit is 10 therms), else 'other' (therms or CCF).
function _bfGasReadUnit(b) {
  return b._readsInMcf === true || /^mcf$/i.test(String(b.meteredUnit || b.MeteredUnit || '')) ? 'MCF' : 'other';
}
// A blank usage is a real zero (not missing) when the bill itself proves it: the meter read did not move,
// or only the fixed customer charge was billed. Never flag these as "usage missing".
function _bfProvenZeroUsage(b, c, total) {
  if (_bfIsGasSupplierBill(b, c)) return false; // a supplier bill has no reads and no fixed charge: nothing on it proves a zero
  const rd = parseBillNumber(b.readDifference);
  if (rd === 0) return true;
  const sr = parseBillNumber(b.startRead),
    er = parseBillNumber(b.endRead);
  if (sr !== null && er !== null && sr === er) return true;
  // Only the fixed customer charge was billed. A read difference that moved says otherwise, so that bill still flags.
  if (c === 'Gas' && rd === null) {
    const cu = parseBillNumber(b.customerCharge);
    if (cu !== null && total !== null && Math.abs(total - cu) <= 0.01) return true;
  }
  return false;
}

// Cache of the summaries, one entry per meter object. An entry is used only when the signature of everything the
// summary reads is unchanged: the meter's commodity, inclusive flag and bills (every field, dismissed flags too), and
// for water and sewer the bills of the partner meters in the same building. So a cached count can never differ from a
// fresh one, and no bill write path needs to clear it. Callers must not change the returned object.
const _bfSummaryCache = new WeakMap();
function _bfMeterSignature(meter, building) {
  let sig = JSON.stringify([meter.commodity, meter.inclusive, meter.account, meter.bills || []]);
  if ((meter.commodity === 'Water' || meter.commodity === 'Sewer') && building) {
    (building.meters || []).forEach((x) => {
      if (x !== meter && (x.commodity === 'Water' || x.commodity === 'Sewer')) {
        sig += '|' + JSON.stringify([x.commodity, x.inclusive, x.account, x.bills || []]);
      }
    });
  }
  return sig;
}
// The water or sewer meter that pairs with `meter`, out of `candidates` (the building's meters of the other commodity with
// bills). One candidate is the pair. With several, the pair is the one with the same account number; if that is not one
// meter, the one with the same start date and the same reads on a bill; if that is not one meter either, none (no mark).
function _bfPartnerMeter(meter, candidates) {
  if (candidates.length <= 1) return candidates[0] || null;
  const acct = (x) => String(x.account == null ? '' : x.account).trim().toLowerCase();
  let pool = candidates;
  if (acct(meter)) {
    const same = pool.filter((x) => acct(x) === acct(meter));
    if (same.length) pool = same;
  }
  if (pool.length === 1 && acct(meter) && acct(pool[0]) === acct(meter)) return pool[0];
  const readKey = (b) => {
    const sr = parseBillNumber(b.startRead),
      er = parseBillNumber(b.endRead);
    return b.start && sr !== null && er !== null ? b.start + '|' + sr + '|' + er : null;
  };
  const mine = new Set((meter.bills || []).map(readKey).filter(Boolean));
  const sameReads = pool.filter((x) => (x.bills || []).some((b) => mine.has(readKey(b))));
  return sameReads.length === 1 ? sameReads[0] : null;
}
function computeMeterFlagSummary(meter, building) {
  if (!meter || typeof meter !== 'object') return _computeMeterFlagSummaryFresh(meter, building);
  const sig = _bfMeterSignature(meter, building);
  const hit = _bfSummaryCache.get(meter);
  if (hit && hit.sig === sig) return hit.summary;
  const summary = _computeMeterFlagSummaryFresh(meter, building);
  _bfSummaryCache.set(meter, { sig, summary });
  return summary;
}
function _computeMeterFlagSummaryFresh(meter, building) {
  const T = BILL_FLAG_THRESHOLDS;
  const num = parseBillNumber;
  const c = meter.commodity;
  const incl = meter.inclusive !== false;
  const sortedAll = _bfSortByStart(meter.bills || []); // chain months use every bill, as the Bills table does
  const perBill = {};
  const add = (b, rule, message, field, extra) => {
    (perBill[b.id] = perBill[b.id] || []).push({
      ...extra,
      rule,
      field: (field === 'usage' ? _BF_USAGE_COLUMN[c] : field) || rule,
      label: BILL_FLAG_RULES[rule].label,
      severity: BILL_FLAG_RULES[rule].severity,
      message,
      dismissId: rule,
    });
  };

  const rows = sortedAll
    .filter((b) => !b.estimated)
    .map((b) => {
      const cm = _bfChainMonth(b, incl, sortedAll);
      return {
        b,
        days: b.start && b.end ? _bfDays(b.start, b.end, incl) : null,
        u: getBillUsageOrNull(b, c),
        cost: num(b.totalCost),
        cm,
        nm: cm ? cm.mo : -1,
        yr: cm ? cm.yr : 0,
      };
    });
  const okDays = rows.filter((r) => r.days > 0);
  const medDays = okDays.length >= T.PERIOD_MIN_BILLS ? _bfMedian(okDays.map((r) => r.days)) : null;
  const medU = _bfMedian(rows.filter((r) => r.u > 0).map((r) => r.u));
  const medUperDay = _bfMedian(rows.filter((r) => r.u > 0 && r.days > 0).map((r) => r.u / r.days));
  const perDay = rows
    .filter((r) => r.u > 0 && r.days > 0)
    .map((r) => r.u / r.days)
    .sort((a, b) => a - b);
  const p90UperDay = perDay.length ? perDay[Math.min(perDay.length - 1, Math.floor(0.9 * perDay.length))] : 0;
  // The meter's usual fixed charge (the middle printed customer charge; 0 when none is printed) is not a price per unit.
  // A small summer gas bill is nearly all fixed charge, and a delivery-only bill has a low $ per therm in winter: both
  // are right. The middle value, not the bill's own one: a customer charge that was read wrong cannot explain its total.
  const usualFixedCharge = _bfMedian(rows.map((r) => num(r.b.customerCharge)).filter((v) => v > 0)) || 0;
  const rateTot = rows
    .filter((r) => r.u > 0 && r.cost > 0 && r.u >= T.RATE_MIN_USAGE_FRAC * (medU || 0))
    .map((r) => (_bfCostBasis(r.b, r.cost) - usualFixedCharge) / r.u);
  // Each bill's own $ per unit = its usage charge / its usage, from the one rate function (getStoredRate,
  // computations/rates.js). Never the stored totalWaterRate / totalSewerRate: those can be stale.
  // Water and sewer only: their usage charge is a clean $ per gallon. (Electric and gas bills carry demand, fixed and
  // index charges, so they keep the 3x charge_vs_usage rule.) Bills with tiny usage are left out: fixed fees swamp the rate.
  // A charge that repeats to the cent on FLAT_CHARGE_BILLS or more bills of the meter is a flat or minimum charge
  // (Site H Sewer $695.85 x 9, Maintenance Sewer $27.00 x 8): those bills have no $ per gallon. They are neither
  // tested nor used for the meter's usual rate. Skipping the whole meter would lose real errors on its other bills
  // (Site H Sewer 2024-07-15, Maintenance Sewer 2024-12-15; review 2026-10-05).
  const _rateKey = { Water: 'water', Sewer: 'sewer' }[c];
  const ownRates = new Map();
  if (_rateKey) {
    const chargeCount = {};
    rows.forEach((r) => {
      const chg = getBillUsageCharge(r.b, _rateKey);
      if (chg > 0) chargeCount[chg.toFixed(2)] = (chargeCount[chg.toFixed(2)] || 0) + 1;
    });
    rows.forEach((r) => {
      const chg = getBillUsageCharge(r.b, _rateKey);
      const flat = chg > 0 && chargeCount[chg.toFixed(2)] >= T.FLAT_CHARGE_BILLS;
      const v =
        chg > 0 && !flat && r.u !== null && r.u >= T.USAGE_CHARGE_MIN_USAGE_FRAC * (medU || 0) && r.u > 0
          ? getStoredRate(r.b, _rateKey)
          : 0;
      if (v > 0) ownRates.set(r, v);
    });
  }
  const medOwnRate = ownRates.size >= T.RATE_MIN_BILLS ? _bfMedian([...ownRates.values()]) : null;
  const medRateTot = rateTot.length >= T.RATE_MIN_BILLS ? _bfMedian(rateTot) : null;
  // The usual therms per read unit, one per read unit (MCF or therms/CCF): a median over both would hold the bills of
  // one unit to the ratio of the other. A bill is judged only against bills that read in its own unit.
  const gasRatios = {};
  if (c === 'Gas') {
    ['MCF', 'other'].forEach((unit) => {
      gasRatios[unit] = _bfMedian(
        rows
          .filter((r) => _bfGasReadUnit(r.b) === unit && r.u > 0 && num(r.b.readDifference))
          .map((r) => r.u / Math.abs(num(r.b.readDifference))),
      );
    });
  }
  // usual minimum bill = smallest total among bills with little usage (needs 2 such bills)
  const minCharge = (() => {
    const t = rows
      .filter((r) => r.u !== null && r.u <= T.MIN_BILL_USAGE_FRAC * (medU || 0) && r.cost > 0)
      .map((r) => r.cost)
      .sort((x, y) => x - y);
    return t.length >= 2 ? t[0] : 0;
  })();

  // Water vs sewer: same month (each meter's own chain month), partner meter in the same building.
  const parity = {};
  if ((c === 'Water' || c === 'Sewer') && building) {
    const other = c === 'Water' ? 'Sewer' : 'Water';
    const pm = _bfPartnerMeter(
      meter,
      (building.meters || []).filter((x) => x.commodity === other && x !== meter && (x.bills || []).length),
    );
    if (pm) {
      const pAll = _bfSortByStart(pm.bills);
      const pIncl = pm.inclusive !== false;
      const pmap = {};
      pAll.forEach((b) => {
        if (b.estimated) return;
        const cm = _bfChainMonth(b, pIncl, pAll);
        if (cm) pmap[cm.yr + '-' + cm.mo] = b;
      });
      rows.forEach((r) => {
        const pb = r.cm && pmap[r.cm.yr + '-' + r.cm.mo];
        if (!pb) return;
        const wu = c === 'Water' ? r.u : getBillUsageOrNull(pb, 'Water');
        const su = c === 'Sewer' ? r.u : getBillUsageOrNull(pb, 'Sewer');
        if (wu > 0 && su > 0) {
          const ratio = wu / su;
          if (ratio >= T.PARITY_MULT || ratio <= 1 / T.PARITY_MULT)
            parity[r.b.id] =
              'Water and sewer gallons should match in the same month. ' +
              _bfMonthLabel(r.cm) +
              ': water ' +
              _bfFmt(wu, 0) +
              ' gal, sewer ' +
              _bfFmt(su, 0) +
              ' gal (' +
              (ratio >= 1 ? _bfFmt(ratio) + 'x more water than sewer' : _bfFmt(1 / ratio) + 'x more sewer than water') +
              '; ' +
              other.toLowerCase() +
              ' bill ' +
              _bfPeriod(pb) +
              ').';
        }
      });
    }
  }

  const BILLING_ERROR_RULES = [
    'charge_vs_usage',
    'cost_field_mismatch',
    'read_usage_mismatch',
    'usage_missing',
    'dates_missing',
    'charge_sum_mismatch',
    'period_length',
  ];
  const untrusted = (p) => (perBill[p.b.id] || []).some((f) => BILLING_ERROR_RULES.includes(f.rule));
  const later = []; // same-month check runs after every bill's billing errors are known

  rows.forEach((r) => {
    const b = r.b;
    const si = sortedAll.indexOf(b);
    if (!b.start || !b.end) {
      add(
        b,
        'dates_missing',
        !b.start && !b.end ? 'Missing start and end dates' : !b.start ? 'Missing start date' : 'Missing end date',
        'start',
      );
    } else if (c !== 'Propane') {
      // propane is one delivery per bill: no billing period to check
      if (r.days !== null && r.days <= 0)
        add(
          b,
          'period_length',
          'End date ' + _bfDate(b.end) + ' is not after start date ' + _bfDate(b.start),
          'days',
        );
      else if (medDays && r.days > 0 && (r.days / medDays < T.PERIOD_LO || r.days / medDays > T.PERIOD_HI))
        add(
          b,
          'period_length',
          r.days + ' days, usual ' + _bfFmt(medDays, 0),
          'days',
        );
      const nd = num(b.numberOfDays);
      const excl = _bfDays(b.start, b.end, false);
      if (nd !== null && excl !== null && r.days > 0 && Math.abs(nd - excl) > T.DAYS_PRINTED_TOL)
        add(
          b,
          'days_mismatch',
          'The bill prints ' +
            nd +
            ' days, but its dates (' +
            _bfPeriod(b) +
            ') span ' +
            excl +
            ' days.',
          'days',
        );
      // overlap with any earlier bill (estimated bills count as neighbours)
      let ov = null;
      for (let j = 0; j < si; j++) {
        const o = sortedAll[j];
        if (!o.start || !o.end) continue;
        const lo = o.start > b.start ? o.start : b.start;
        const hi = o.end < b.end ? o.end : b.end;
        const od = calcDays(lo, hi, false);
        if (od > T.OVERLAP_DAYS && (!ov || od > ov.od)) ov = { od, o };
      }
      if (ov)
        add(
          b,
          'period_overlap',
          'Overlaps bill ' + _bfPeriod(ov.o) + ' by ' + ov.od + ' days',
          'start',
        );
      for (let j = 0; j < si; j++) {
        const o = sortedAll[j];
        if (o.estimated || !o.start) continue;
        if (
          (o.start === b.start && o.end === b.end) ||
          (o.start === b.start && num(o.totalCost) !== null && num(o.totalCost) === r.cost)
        ) {
          add(
            b,
            'duplicate_bill',
            'Duplicate of bill ' + _bfPeriod(o) + ' (total ' + _bfMoney(num(o.totalCost) || 0) + ')',
            'start',
          );
          break;
        }
      }
    }

    const comp = _bfComponents(b, c);
    if (comp && r.cost !== null) {
      const diff = comp.sum - r.cost;
      if (Math.abs(diff) > Math.max(T.SUM_ABS, T.SUM_REL * Math.abs(r.cost)))
        add(
          b,
          'charge_sum_mismatch',
          'Lines add up to ' + _bfMoney(comp.sum) + ', bill prints ' + _bfMoney(r.cost),
          'totalCost',
        );
    }
    if (c === 'Gas') {
      // Integrity check of the old stored copy thermCost (no longer written) against the bill's own parts. Not a cost
      // reader: every cost reader calls getBillGasCost. Kept so existing flag counts do not move (Matt 2026-10-06).
      const th = num(b.thermCost),
        g = num(b.gasCharge),
        cu = num(b.customerCharge);
      if (th !== null && r.cost !== null && g !== null) {
        const ok = [r.cost, g + (cu || 0), g].some((v) => Math.abs(th - v) <= T.GAS_COST_FIELD_TOL);
        if (!ok)
          add(
            b,
            'cost_field_mismatch',
            'The gas cost column shows ' +
              _bfMoney(th) +
              ", but the bill's own parts give gas charge " +
              _bfMoney(g) +
              ' + customer charge ' +
              _bfMoney(cu || 0) +
              ' = ' +
              _bfMoney(g + (cu || 0)) +
              ' (bill total ' +
              _bfMoney(r.cost) +
              ').',
            'thermCost',
          );
      }
    }
    const rd = num(b.readDifference),
      mult = num(b.meterMultiplier);
    if (c === 'Electric') {
      const problems = _bfMeterIdentityProblems(b);
      if (problems.length) add(b, 'meter_read_identity', problems.join(' '), 'readDifference');
    }
    if (b._manualReview) {
      add(b, 'held_for_review', b._manualReviewLabel || 'The reader held this bill for review', 'totalCost');
    }
    if (c === 'Electric' && r.u !== null) {
      // multi-meter bills list each meter as Meter1_, Meter2_; the bill kWh is their sum
      let exp = null;
      const m1 = num(b.Meter1_ReadDiff),
        m1m = num(b.Meter1_Multiplier),
        m2 = num(b.Meter2_ReadDiff),
        m2m = num(b.Meter2_Multiplier);
      if (m1 !== null && m1m !== null) exp = m1 * m1m + (m2 !== null && m2m !== null ? m2 * m2m : 0);
      else if (rd !== null && mult !== null) exp = rd * mult;
      if (exp !== null && Math.abs(exp - r.u) > Math.max(T.READ_ABS, T.READ_REL * Math.abs(r.u)))
        add(
          b,
          'read_usage_mismatch',
          'Meter read difference x multiplier gives ' +
            _bfFmt(exp) +
            ' kWh, but the bill shows ' +
            _bfFmt(r.u) +
            ' kWh.',
          'kwh',
        );
    }
    const gasRatio = c === 'Gas' ? gasRatios[_bfGasReadUnit(b)] : null;
    if (c === 'Gas' && rd !== null && r.u !== null && gasRatio && !_bfIsGasSupplierBill(b, c)) {
      const exp = Math.abs(rd);
      if (exp > 0 && r.u > 0) {
        const ratio = r.u / exp;
        if (Math.abs(ratio / gasRatio - 1) > T.GAS_READ_RATIO_TOL && Math.abs(exp * gasRatio - r.u) > T.READ_ABS)
          add(
            b,
            'read_usage_mismatch',
            'The meter read difference is ' +
              _bfFmt(exp, 2) +
              ' (about ' +
              _bfFmt(exp * gasRatio) +
              " therms at this meter's usual " +
              gasRatio.toFixed(2) +
              ' therms per read unit), but the bill shows ' +
              _bfFmt(r.u) +
              ' therms.',
            'usage',
          );
      } else if (exp === 0 && r.u > T.READ_ABS)
        add(
          b,
          'read_usage_mismatch',
          'The meter read difference is 0, but the bill shows ' + _bfFmt(r.u) + ' therms.',
          'usage',
        );
      else if (exp > T.READ_ABS && r.u === 0)
        add(
          b,
          'read_usage_mismatch',
          'The meter read difference is ' + _bfFmt(exp, 2) + ', but the bill shows 0 therms.',
          'usage',
        );
    }
    if (c === 'Electric' && b._printedReadCheck && b._printedReadCheck.kwhComputed) {
      // The ONLY visible flag from the printed read check: the PDF printed no kWh, the kWh was computed from the reads,
      // and the printed read difference disagrees with those reads, so the usage itself is in doubt. Every other
      // mismatch stays data on the bill (b._printedReadCheck) and shows no warning. The check runs again on the
      // stored values, so a corrected or edited read clears the flag.
      const hit = computePrintedReadMismatch({
        start: b.startRead,
        end: b.endRead,
        diff: b.readDifference,
        mult: b.meterMultiplier,
        limit: b._printedReadCheck.limit,
        usage: null,
      }).find((m) => m.field === 'readDifference');
      if (hit)
        add(
          b,
          'printed_read_mismatch',
          'Printed read difference does not match the reads; kWh was computed from the reads',
          'usage',
        );
    }
    if (c === 'Electric' && rd !== null && rd < 0)
      add(
        b,
        'read_rollback',
        'The meter read goes backwards: start read ' +
          _bfFmt(num(b.startRead), 2) +
          ' to end read ' +
          _bfFmt(num(b.endRead), 2) +
          ' (difference ' +
          _bfFmt(rd, 2) +
          ').',
        'readDifference',
      );

    if (c !== 'Stormwater') {
      const vc = _bfVarCharge(b, c, r.cost);
      const evidenceCharge = vc > 0 && vc > (minCharge || 0) * T.ZERO_CHARGE_MULT;
      const evidenceRead = rd !== null && rd !== 0 && Math.abs(rd) > T.READ_ABS;
      if (r.u === null && !_bfProvenZeroUsage(b, c, r.cost) && (evidenceCharge || evidenceRead))
        add(
          b,
          'usage_missing',
          'Missing ' + _bfUnit(c),
          'usage',
          { blankUsage: true },
        );
      if (r.u !== null && r.u < 0)
        add(b, 'usage_negative', 'Negative ' + _bfUnit(c) + ' (' + _bfFmt(r.u) + ')', 'usage');
      if (r.u === 0 && minCharge && vc > minCharge * T.ZERO_CHARGE_MULT)
        add(
          b,
          'usage_missing',
          '0 ' + _bfUnit(c) + ' but charge ' + _bfMoney(vc) + ' (smallest usual bill ' + _bfMoney(minCharge) + ')',
          'usage',
        );
    }
    if (r.cost === null) add(b, 'cost_missing', 'Missing total cost', 'totalCost');
    if (parity[b.id]) add(b, 'water_sewer_parity', parity[b.id], 'usage');

    later.push(() => {
      if (!(r.u !== null && r.u >= 0 && r.days > 0 && r.nm >= 0 && medUperDay)) return;
      const peers = rows.filter(
        (p, j) =>
          p !== r &&
          _bfSameMonthOtherYear(p.cm, r.cm) &&
          p.u !== null &&
          p.days > 0 &&
          !untrusted(p) &&
          (!medDays || (p.days >= T.PERIOD_LO * medDays && p.days <= T.PERIOD_HI * medDays)),
      );
      if (peers.length < T.USAGE_MIN_PEERS) return;
      const mp = _bfMedian(peers.map((p) => p.u / p.days));
      const me = r.u / r.days;
      const material = Math.max(me, mp) >= T.MATERIAL_FRAC * p90UperDay;
      if (!material) return;
      const mname = _BF_MONTHS_LONG[r.nm];
      const list = peers.map((p) => p.yr + ': ' + _bfFmt(p.u) + ' in ' + p.days + ' days').join(', ');
      if (mp > 0) {
        const ratio = me / mp;
        const need = peers.length >= 2 ? T.USAGE_MULT : T.USAGE_MULT_ONE_PEER;
        if (ratio >= need || ratio <= 1 / need)
          add(
            b,
            'usage_vs_same_month',
            _bfMonthLabel(r.cm) +
              ' ' +
              _bfUnit(c) +
              ' ' +
              _bfFmt(r.u) +
              ' (' +
              r.days +
              ' days) is ' +
              (ratio >= 1 ? _bfFmt(ratio) + 'x higher' : _bfFmt(1 / ratio) + 'x lower') +
              ' per day than the other ' +
              mname +
              's (' +
              list +
              ').',
            'usage',
          );
      } else if (me > 0)
        add(
          b,
          'usage_vs_same_month',
          _bfMonthLabel(r.cm) +
            ' ' +
            _bfUnit(c) +
            ' ' +
            _bfFmt(r.u) +
            ' where the other ' +
            mname +
            's were 0 (' +
            list +
            ').',
          'usage',
        );
    });

    if (medRateTot > 0 && r.u !== null && r.u >= 0 && r.cost !== null && r.cost > 0) {
      const expected = Math.max(usualFixedCharge + r.u * medRateTot, minCharge);
      const ratio = _bfCostBasis(b, r.cost) / expected;
      if (ratio >= T.RATE_MULT || ratio <= 1 / T.RATE_MULT)
        add(
          b,
          'charge_vs_usage',
          'Charge ' +
            _bfMoney(r.cost) +
            ' is ' +
            (ratio >= 1 ? _bfFmt(ratio) + 'x higher' : _bfFmt(1 / ratio) + 'x lower') +
            ' than usage implies (about ' +
            _bfMoney(expected) +
            ')',
          'totalCost',
        );
    }
    // Usage x the meter's usual own rate must match the bill's own usage charge (getBillUsageCharge, getStoredRate).
    if (medOwnRate && ownRates.has(r) && !perBill[b.id]?.some((f) => f.rule === 'charge_vs_usage')) {
      const charge = getBillUsageCharge(b, _rateKey);
      // the meter's usual minimum bill is a floor: fixed fees on a small bill are not a mismatch
      const expected = Math.max(medOwnRate * r.u, minCharge);
      const ratio = charge / expected;
      if (ratio >= T.USAGE_CHARGE_MULT || ratio <= 1 / T.USAGE_CHARGE_MULT) {
        add(
          b,
          'usage_charge_mismatch',
          'Charge ' +
            _bfMoney(charge) +
            ' is ' +
            (ratio >= 1 ? _bfFmt(ratio) + 'x higher' : _bfFmt(1 / ratio) + 'x lower') +
            ' than usage implies (about ' +
            _bfMoney(expected) +
            ')',
          'usage',
        );
      }
    }
  });
  later.forEach((fn) => fn());

  // start read vs the previous bill's end read (either read direction)
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1].b,
      b = rows[i].b;
    const ae = num(a.endRead),
      as = num(a.startRead),
      bs = num(b.startRead),
      be = num(b.endRead);
    if (ae === null || bs === null || as === null || be === null) continue;
    const fwd = Math.abs(ae - bs),
      rev = Math.abs(as - be);
    const tol = Math.max(T.READ_CONTINUITY_ABS, T.READ_CONTINUITY_REL * Math.abs(ae));
    if (fwd > tol && rev > tol && a.end && b.start && calcDays(a.end, b.start, false) <= T.GAP_DAYS)
      add(
        b,
        'read_continuity',
        "This bill's start read " +
          _bfFmt(bs, 2) +
          " does not match the previous bill's (" +
          _bfPeriod(a) +
          ') end read ' +
          _bfFmt(ae, 2) +
          ' (difference ' +
          _bfFmt(Math.min(fwd, rev), 2) +
          ').',
        'startRead',
      );
  }

  // Dismissed flags (stored on the bill by rule id) are removed. Dismissing one flag never hides another.
  const billsById = {};
  rows.forEach((r) => (billsById[r.b.id] = r.b));
  Object.keys(perBill).forEach((id) => {
    const dismissed = new Set(
      (Array.isArray(billsById[id]._flags) ? billsById[id]._flags : []).filter((f) => f.dismissed).map((f) => f.id),
    );
    perBill[id] = perBill[id].filter((f) => !dismissed.has(f.dismissId));
    if (!perBill[id].length) delete perBill[id];
  });
  // perBill keeps EVERY flag (the bill row's own hover and dots). The counts and the banner use only the counted types.
  const countedPerBill = {};
  Object.keys(perBill).forEach((id) => {
    const hit = perBill[id].filter((f) => BILL_COUNTED_FLAG_RULES.includes(f.rule));
    if (hit.length) countedPerBill[id] = hit;
  });
  const ids = Object.keys(countedPerBill);
  return {
    flaggedBills: ids.length,
    flagCount: ids.reduce((s, k) => s + countedPerBill[k].length, 0),
    perBill,
    countedPerBill,
  };
}

// The only loop over a building's meters.
// isExcluded(meter) -> true for a meter left out of the baseline (the caller passes isBaselineExcluded for its project);
// such a meter adds nothing to the building or project count. byMeter still holds its own summary.
function computeBuildingFlagSummary(building, isExcluded) {
  const out = { flaggedBills: 0, flagCount: 0, byMeter: {}, firstFlaggedMeterId: null };
  (building.meters || []).forEach((m) => {
    if (typeof isExcluded === 'function' && isExcluded(m)) return;
    const s = computeMeterFlagSummary(m, building);
    out.byMeter[m.id] = s;
    out.flaggedBills += s.flaggedBills;
    out.flagCount += s.flagCount;
    if (out.firstFlaggedMeterId === null && s.flaggedBills > 0) out.firstFlaggedMeterId = m.id;
  });
  return out;
}
// The only loop over a project's buildings. Sums computeBuildingFlagSummary, so the project badge, the building badge,
// the meter pill and the Bills banner always agree. firstFlagged = { bldgId, meterId } of the first flagged meter.
function computeProjectFlagSummary(buildings, isExcluded) {
  const out = { flaggedBills: 0, flagCount: 0, byBuilding: {}, firstFlagged: null };
  (buildings || []).forEach((b) => {
    const s = computeBuildingFlagSummary(b, isExcluded);
    out.byBuilding[b.id] = s;
    out.flaggedBills += s.flaggedBills;
    out.flagCount += s.flagCount;
    if (out.firstFlagged === null && s.firstFlaggedMeterId !== null)
      out.firstFlagged = { bldgId: b.id, meterId: s.firstFlaggedMeterId };
  });
  return out;
}
// The flag rules that say a bill's usage and its charge do not belong together (charge_vs_usage: total vs the
// meter's usual fixed charge plus usage x its usual rate; usage_charge_mismatch: water and sewer usage charge vs usage). A bill carrying one of them (not
// dismissed) gives a $/unit that is not a price, so the baseline rates leave it out. Thresholds stay in
// BILL_FLAG_THRESHOLDS (RATE_MULT, USAGE_CHARGE_MULT); nothing is copied from them.
const BILL_RATE_EXCLUDE_RULES = ['charge_vs_usage', 'usage_charge_mismatch'];
// computeMeterRateExclusions(meter, building) -> { [billId]: [{ rule, message }] } for the bills computeMeterFlagSummary
// flags with a BILL_RATE_EXCLUDE_RULES rule. The ONE predicate "is this bill left out of the baseline rates".
// Caller: computeSeasonalBldgRates (computations/rates.js). Bill data is never changed.
function computeMeterRateExclusions(meter, building) {
  const perBill = computeMeterFlagSummary(meter, building).perBill;
  const out = {};
  Object.keys(perBill).forEach((id) => {
    const hit = perBill[id].filter((f) => BILL_RATE_EXCLUDE_RULES.includes(f.rule));
    if (hit.length) out[id] = hit.map((f) => ({ rule: f.rule, message: f.message }));
  });
  return out;
}
// Text for the hover on every flag badge and pill. The number shown is counted BILLS (BILL_COUNTED_FLAG_RULES).
function billFlagHoverText(summary) {
  return (
    summary.flaggedBills +
    (summary.flaggedBills === 1 ? ' bill with a problem that changes' : ' bills with problems that change') +
    ' usage, cost or dates'
  );
}
// The ONE plain-language reason list for a bill's flags (one string per flag, dismissed flags are already removed).
// The Bills table row hover and the flag banner both call it. Callers must escape the text before putting it in HTML.
function billFlagReasonList(flags) {
  return (flags || []).map((f) => f.message);
}
// The ONE label for a bill in a warning: its month, or "Bill N" (N = the # column row number, 1-based) when the bill
// has no dates. index0 = the bill's 0-based position in the Bills table.
function billFlagLabel(bill, allBills, index0) {
  const m = typeof billMonthLabel === 'function' ? billMonthLabel(bill, allBills) : '—';
  return m && m !== '—' ? m : 'Bill ' + (index0 + 1);
}
// The ONE line for one bill with problems (the Bills banner line and the row hover both call it):
// "<label>: <reason>; <reason>". label = billFlagLabel(...). The reasons are the flag messages, already terse.
function billFlagLine(label, flags) {
  const fl = flags || [];
  if (!fl.length) return '';
  return label + ': ' + fl.map((f) => f.message.replace(/\.$/, '')).join('; ');
}
// The ONE row hover text: the same counted flags and the same sentence as the banner. A bill with no counted flag has no text.
function billRowHoverText(label, flags) {
  return billFlagLine(label, (flags || []).filter((f) => BILL_COUNTED_FLAG_RULES.includes(f.rule)));
}
/* PRINTED READ CHECK (2026-10-14). The ONE rule that compares the bill's printed read difference and printed usage with
   their own arithmetic. The PDF reader no longer rewrites a printed read difference to end read - start read or a
   printed kWh to read difference x multiplier (app/bill-analysis.js): the arithmetic is a CHECK, not a replacement,
   so a misread start or end read cannot make a bad bill look consistent. A value that was absent on the PDF is still
   computed by the reader, so it agrees with its inputs and never reports.
   A mismatch is DATA on the bill (b._printedReadCheck, written by readCorrectionMarkers), not a warning. The one visible
   flag (rule printed_read_mismatch) is a bill with NO printed kWh whose computed kWh rests on reads that disagree with
   the printed read difference: only then is the usage itself in doubt.
   Tolerance is the print precision. Reads and the difference each print rounded to their last digit, so end - start may
   differ from the difference by ONE unit of the coarsest of those digits (the same unit computeReadCorrection uses).
   The usage may differ from difference x multiplier by half a unit of the usage's last digit plus half a unit of the
   difference's last digit times the multiplier (the rounding of the difference, scaled).
   x = { start, end, diff, mult, usage } (raw text or numbers; null or '' when absent; usage null skips the kWh check).
   Returns [{ field: 'readDifference' | 'usage', message }]. A rollover (end under start) is never checked here. */
function computePrintedReadMismatch(x) {
  const n = parseBillNumber;
  const S = n(x.start),
    E = n(x.end),
    D = n(x.diff),
    M = n(x.mult),
    U = n(x.usage);
  const EPS = 1e-6; // floating-point slack only
  const out = [];
  const dDec = _rcDecimals(x.diff);
  const L = n(x.limit); // the meter's dial limit (99999, 999999, ...) when the reader saw a rollover, else null
  const rollover = S !== null && E !== null && E < S && L !== null && L > 0;
  if (S !== null && E !== null && D !== null && (E >= S || rollover)) {
    const span = rollover ? L + 1 - S + E : E - S; // across a rollover the meter counts up to the limit, then wraps
    const tol = Math.pow(10, -Math.min(_rcDecimals(x.start), _rcDecimals(x.end), dDec)) + EPS;
    if (Math.abs(span - D) > tol)
      out.push({
        field: 'readDifference',
        message:
          'Printed read difference does not match ' +
          (rollover ? 'the meter rollover from start read to end read' : 'end minus start read') +
          ': the bill prints ' +
          _rcText(x.diff) +
          ', but end read ' +
          _rcText(x.end) +
          (rollover ? ' after start read ' : ' minus start read ') +
          _rcText(x.start) +
          ' is ' +
          span.toFixed(Math.max(_rcDecimals(x.start), _rcDecimals(x.end))) +
          '. A start read or end read may be misread.',
      });
  }
  if (D !== null && M !== null && M > 0 && U !== null) {
    // half a unit of the kWh digit, plus the difference's rounding times the multiplier, plus the multiplier's own
    // rounding (a multiplier printed with decimals, e.g. 1.5) times the difference
    const mDec = _rcDecimals(x.mult);
    const tol =
      0.5 * Math.pow(10, -Math.min(_rcDecimals(x.usage), 4)) +
      0.5 * Math.pow(10, -dDec) * M +
      (mDec > 0 ? 0.5 * Math.pow(10, -mDec) * D : 0) +
      EPS;
    if (Math.abs(D * M - U) > tol)
      out.push({
        field: 'usage',
        message:
          'Printed kWh does not match read difference times multiplier: the bill prints ' +
          _rcText(x.usage) +
          ' kWh, but ' +
          _rcText(x.diff) +
          ' x ' +
          _rcText(x.mult) +
          ' is ' +
          (D * M).toFixed(Math.min(_rcDecimals(x.usage), 4)) +
          '. The read difference or the kWh may be misread.',
      });
  }
  return out;
}
/* ── READ-CHAIN CORRECTION (2026-10-14) ───────────────────────────────────────────────────────────
   The ONE rule that repairs a start read, end read or read difference the PDF reader misread, using the meter
   chain (the previous bill's end read E_prev, the next bill's start read N) and the bill's own usage U. Callers:
     - correctMeterReadChain(meter)       stored bills (bill loader, app/utility-data.js loadUtilityData, every meter)
     - correctExtractedReadChain(bills)   PDF extraction output (app/bill-analysis.js, read-chain step)
   Both reach computeReadCorrection. The read_continuity flag above is not changed: a bill this rule
   repairs now matches its chain, so it no longer flags. A bill this rule declines keeps its flag.

   EVIDENCE PRINCIPLE. A value is evidence only when the check that confirms it would FAIL for every 1- or 2-digit
   misread of that value. A check whose tolerance is wider than one step of the value's last printed digit cannot
   tell the value from a misread of itself, so it proves nothing. Two earlier versions broke this: a tolerance on
   D x M = U wider than one misread step of D made a misread D "trusted", and the rule then rewrote a CORRECT end read.
     - Reads compare to the printed digit, within ONE unit of the coarsest last printed digit (print rounding can make
       two printed values that should agree differ by one unit): S = E_prev confirms S; E = N confirms E; E - S = D.
       The read_continuity tolerance (1 unit or 0.1 percent) is NOT used here: it is wider than a misread step.
       A change of one unit is never made: one unit is print rounding, not evidence of a misread.
     - A read difference printed coarser than the reads is never evidence (nothing is corrected).
     - D is trusted (D x M = U is evidence for D) only when BOTH hold:
         |D x M - U| <= half a unit of U's last printed digit        (the printed usage agrees with D)
         |D x M - U| + half a unit of U < (one unit of D's last printed digit) x M
       The second line says: a D one step away would already fail the first line, so every misread of D fails it.
       Example that fails: reads to 4 decimals, multiplier 1, usage printed in whole kWh. Half a kWh covers 5,000
       misread steps of D, so D is not evidence and only rules that do not use D may run.
   Cases (S, E, D are the bill's own values; "exact" means equal to the printed digit):
     D trusted:
       a  S != E_prev, E - S = D exact: both reads off by the same amount.
          With the next bill: N = E_prev + D exact -> start = E_prev, end = E_prev + D.
          Without the next bill (the newest bill, where a fresh reader error always lands) -> a0, PROVISIONAL. The
          same corrections as a, when ALL of these hold:
            - S - E_prev and E - (E_prev + D) are the IDENTICAL offset (no print rounding between them), each read is
              a 1- or 2-digit misread of its chain value, and the offset is larger than print rounding;
            - S >= 10 x D and D > 0: a replaced meter starts near zero, so a start read that small is never changed;
            - the previous bill is itself clean: E_prev - S_prev = D_prev exact and D_prev is proven by its own usage;
            - the OTHER explanation is impossible. The chain break could also mean the PREVIOUS bill's end read is the
              misread and this bill is right. The PDF reader makes a bill with a misread end read look clean (it
              rewrites D = E - S and U = D x M), so that explanation cannot be ruled out by consistency. It can be
              ruled out by physics: it would give the previous bill a read difference of D_prev + (S - E_prev). When
              that is zero or negative the previous meter would have run backwards, so this bill IS the misread one.
              Hence a0 needs S < S_prev (this start read below the previous bill's START read). A shift upward, or a
              shift smaller than the previous bill's read difference, waits for the next bill.
       b  S != E_prev, E - E_prev = D exact: only the start is wrong      -> start = E_prev   (N, if present, = E)
       c  S = E_prev exact, E - S != D, N = S + D exact: only the end is wrong -> end = S + D. NEEDS the next bill.
     D not trusted (U cannot tell a misread D from the printed one):
       d  S = E_prev exact, N = E exact, E - S != D: the reads are pinned by both neighbors, so the READ DIFFERENCE is
          the misread -> difference = E - S. (E - S) x M must still agree with U within half a usage unit.
          NEEDS the next bill.
     Any other mix (two fields could be wrong, or the data cannot tell which): nothing changes, the flag stays.
     A missed correction is acceptable; a wrong one is not.
   D AND U ARE NOT INDEPENDENT. The stored usage can be the read difference times the multiplier (a misread can store
   D and U both misread, consistently: D x M = U to the digit while the PDF printed another D and another U). So
   "D x M = U" cannot decide E against D or D against E on its own: a change of the END READ (c) or of the READ
   DIFFERENCE (d) needs evidence from OUTSIDE this bill's D/U pair, and the only such evidence is the next bill's start
   read. Without it, c and d decline. The separately printed on-peak and off-peak kWh are NOT evidence: on actual bills
   their sum differs from the billed kWh by up to about 0.8 kWh, while one D-step is 0.016 kWh at multiplier 160.
   Case a is not in this trap: the reads, not D, are in question, and E - S = D ties the two reads to D with S != E_prev.
   SELF-CHECK of a provisional correction (a0; the reason text names it): on every walk, when the bill now has a
   linked next bill whose start read is present, that start read must equal the bill's corrected end read. If it
   does, the correction stays and its records become rule-a records. If it does not, the bill goes back to the reader
   values kept in the _auto_corrected_ records, the records are removed, and the read_continuity flag is on again
   (_rcRevertProvisional).
   What the data cannot tell: a replaced meter whose new reads are within 2 digits of the chain values AND start at ten
   read differences or more (a refurbished meter). tools/gate-read-chain-correction.js counts those coincidences; the
   self-check undoes any of them as soon as the next bill arrives.
   Guard: a value changes only when the new and old text have the same length and differ in at most 2
   characters (an OCR digit misread). A meter change, a rollover or a big jump never matches, so it keeps its flag.
   User wins: a bill with a field whose correction record holds a value other than the field's current value
   (the user typed a new one) is skipped, and editing a corrected field clears its record (clearReadCorrectionRecords).
   The original text is kept on the bill in the existing correction record _auto_corrected_<field>
   = { original, corrected, reason } (startRead / endRead / readDifference on stored bills, StartRead / EndRead /
   ReadDifference on extracted bills; the extraction screen already shows those records).
   Proof: tools/gate-read-chain-correction.js runs every 1- and 2-digit substitution of every field over multipliers,
   read precisions and usage precisions, and asserts a correct field is never changed and a changed field is right. */
const READ_CHAIN_FIELDS = {
  stored: {
    start: 'startRead',
    end: 'endRead',
    diff: 'readDifference',
    mult: 'meterMultiplier',
  },
  pdf: {
    start: 'StartRead',
    end: 'EndRead',
    diff: 'ReadDifference',
    mult: 'MeterMultiplier',
  },
};
function _rcText(v) {
  return v === null || v === undefined ? '' : String(v).replace(/[,\s]/g, '');
}
// Decimals of the NUMBER in the text only: "12.00CR", "(12.00)", "$12.00" and "12.00 kWh" all have 2.
function _rcDecimals(v) {
  const m = _rcText(v).match(/\d*\.(\d+)/);
  return m ? m[1].length : 0;
}
// OCR digit misread: same length, differs in 1 or 2 positions.
function _rcIsMisread(oldV, newV) {
  const a = _rcText(oldV),
    b = _rcText(newV);
  if (!a || a.length !== b.length || a === b) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
  return diff >= 1 && diff <= 2;
}
// x = { prevEnd, start, end, diff, mult, usage, nextStart } (raw text or numbers; null or '' when absent).
// Returns null (nothing to correct, or not safe) or { rule: 'a'|'b'|'c'|'d', start?, end?, diff?: text }.
// Evidence for a read difference d (text) from a usage u (text) at multiplier m: the usage agrees with d within half a
// unit of the usage's last printed digit AND a d one step of its own last digit away would already disagree. Only then
// does "d x m = u" prove d; a wider check cannot tell d from a misread of itself.
function _rcUsageProves(dText, mText, uText) {
  const D = parseBillNumber(dText),
    M = parseBillNumber(mText),
    U = parseBillNumber(uText);
  if (D === null || M === null || U === null || M === 0) return false;
  const EPS = 1e-6;
  const dUnit = Math.pow(10, -_rcDecimals(dText));
  const uHalf = 0.5 * Math.pow(10, -Math.min(_rcDecimals(uText), 4));
  const resid = Math.abs(D * M - U);
  return resid <= uHalf + EPS && resid + uHalf + EPS < dUnit * Math.abs(M);
}
// x = { prevEnd, start, end, diff, mult, usage, nextStart, prevStart, prevDiff, prevMult, prevUsage } (raw text or
// numbers; null or '' when absent; the prev* fields other than prevEnd are needed only by a0).
// Returns null (nothing to correct, or not safe) or { rule: 'a'|'a0'|'b'|'c'|'d', start?, end?, diff?: text }.
function computeReadCorrection(x) {
  const n = parseBillNumber;
  const Ep = n(x.prevEnd),
    S = n(x.start),
    E = n(x.end),
    D = n(x.diff),
    M = n(x.mult),
    U = n(x.usage),
    Nx = n(x.nextStart);
  if ([Ep, S, E, D, M, U].some((v) => v === null) || M === 0) return null;
  const EPS = 1e-6; // floating-point slack only
  const sDec = _rcDecimals(x.start),
    eDec = _rcDecimals(x.end),
    dDec = _rcDecimals(x.diff);
  if (dDec < Math.max(sDec, eDec)) return null; // a coarser difference cannot pin a read
  // Print rounding: a utility prints each read rounded to its last digit, so two printed values that should agree may
  // differ by ONE unit of that digit (end - start vs difference; this start vs the previous end). One unit is therefore
  // not evidence of a misread: reads compare within one unit of the coarsest printed digit, and a correction must move a
  // field by MORE than that. A misread of one unit is never corrected (declined); larger misreads break exactly one check.
  const tol = Math.pow(10, -Math.min(sDec, eDec, dDec, _rcDecimals(x.prevEnd))) + EPS;
  const eq = (a, b) => Math.abs(a - b) <= tol;
  const uHalf = 0.5 * Math.pow(10, -Math.min(_rcDecimals(x.usage), 4)); // half a unit of U's last printed digit
  const usageAgrees = (d) => Math.abs(d * M - U) <= uHalf + EPS;
  const diffTrusted = _rcUsageProves(x.diff, x.mult, x.usage);
  const startMatches = eq(S, Ep);
  const spanOk = eq(E - S, D);
  let rule = null,
    newStart = null,
    newEnd = null,
    newDiff = null,
    endNum = E;
  if (diffTrusted) {
    if (!startMatches && spanOk) {
      // a: both reads off by the same amount; the next bill tells this from a real jump
      if (Nx !== null) {
        if (!eq(Nx, Ep + D)) return null;
        rule = 'a';
      } else {
        // a0 (no next bill, provisional): see the block comment
        if (Math.abs(E - S - D) > EPS) return null; // identical offset in both reads
        if (!(D > 0) || S < 10 * D) return null; // a start read this small looks like a replaced meter
        const Sp = n(x.prevStart),
          Dp = n(x.prevDiff);
        if (Sp === null || Dp === null) return null;
        if (!eq(Ep - Sp, Dp) || !_rcUsageProves(x.prevDiff, x.prevMult, x.prevUsage)) return null; // previous bill clean
        if (S >= Sp - tol) return null; // the previous bill's end could be the misread instead: wait for the next bill
        rule = 'a0';
      }
      newStart = _rcText(x.prevEnd);
      endNum = Ep + D;
      newEnd = endNum.toFixed(eDec);
    } else if (!startMatches && eq(E - Ep, D)) {
      if (Nx !== null && !eq(Nx, E)) return null;
      rule = 'b';
      newStart = _rcText(x.prevEnd);
    } else if (
      !startMatches &&
      !spanOk &&
      D > 0 &&
      S >= 10 * D &&
      _rcIsMisread(x.start, x.prevEnd) &&
      _rcIsMisread(x.end, (Ep + D).toFixed(eDec))
    ) {
      // e: each read is a 1- or 2-digit misread of its chain value (start of the previous end read, end of the previous
      // end read + D) and D is proven by the usage. One bill with two independent misreads. The next bill, when present,
      // must start at the chain end read; without it the correction is provisional (e0) and the self-check decides.
      // S >= 10 x D: a replaced meter starts near zero, so a start read that small is never changed.
      if (Nx !== null && !eq(Nx, Ep + D)) return null;
      if (Nx === null) {
        // no next bill: the previous bill's end read could be the misread instead, so the previous bill must itself be clean
        // (its reads agree with its read difference and its usage proves that difference), as in a0
        const Sp = n(x.prevStart),
          Dp = n(x.prevDiff);
        if (Sp === null || Dp === null) return null;
        if (!eq(Ep - Sp, Dp) || !_rcUsageProves(x.prevDiff, x.prevMult, x.prevUsage)) return null;
      }
      rule = Nx !== null ? 'e' : 'e0';
      newStart = _rcText(x.prevEnd);
      endNum = Ep + D;
      newEnd = endNum.toFixed(eDec);
    } else if (startMatches && !spanOk) {
      // c: only the end is wrong. D x M = U alone cannot decide E against D (D and U can be jointly wrong), so the
      // next bill must start at S + D
      if (Nx === null) return null;
      rule = 'c';
      endNum = S + D;
      newEnd = endNum.toFixed(eDec);
    }
  } else if (startMatches && !spanOk && Nx !== null && eq(Nx, E)) {
    // d: both reads are pinned by the neighbors, so the difference is the misread
    const d2 = E - S;
    if (!usageAgrees(d2)) return null;
    rule = 'd';
    newDiff = d2.toFixed(dDec);
  }
  if (!rule) return null;
  if (newStart !== null && !_rcIsMisread(x.start, newStart)) return null;
  if (newEnd !== null && !_rcIsMisread(x.end, newEnd)) return null;
  if (newDiff !== null && !_rcIsMisread(x.diff, newDiff)) return null;
  // the next bill, when present, must start where the corrected end read is
  if (newEnd !== null && Nx !== null && !eq(Nx, endNum)) return null;
  // every change must be larger than print rounding (one unit of the last printed digit)
  if (newStart !== null && Math.abs(n(newStart) - S) <= tol) return null;
  if (newEnd !== null && Math.abs(n(newEnd) - E) <= tol) return null;
  if (newDiff !== null && Math.abs(n(newDiff) - D) <= tol) return null;
  const out = { rule };
  if (newStart !== null) out.start = newStart;
  if (newEnd !== null) out.end = newEnd;
  if (newDiff !== null) out.diff = newDiff;
  return out;
}
const READ_CHAIN_REASON = {
  a: "The PDF reader's start read and end read were both off by the same amount, and the next bill starts at the corrected end read. Start read set to the previous bill's end read; end read set to start read + read difference.",
  a0: "The PDF reader's start read and end read were both off by the same amount (a 1- or 2-digit misread in each), the usage proves the read difference, and the previous bill's reads cannot be the error (its meter would have run backwards). No later bill exists yet. Start read set to the previous bill's end read; end read set to start read + read difference. If the next bill does not start at this end read, the reader values come back.",
  b: "The PDF reader's start read did not match the previous bill's end read. End read minus the previous end read equals the read difference, so start read was set to the previous bill's end read.",
  c: "The PDF reader's end read minus start read did not equal the read difference, while the usage agrees with the read difference and the next bill starts at start read + read difference. End read set to start read + read difference.",
  e: "The PDF reader's start read and end read each differed from the chain by a 1- or 2-digit misread: the start read from the previous bill's end read, the end read from the previous end read + the read difference (the usage proves the read difference), and the next bill starts at the corrected end read. Start read set to the previous bill's end read; end read set to start read + read difference.",
  e0: "The PDF reader's start read and end read each differed from the chain by a 1- or 2-digit misread: the start read from the previous bill's end read, the end read from the previous end read + the read difference (the usage proves the read difference). No later bill exists yet. Start read set to the previous bill's end read; end read set to start read + read difference. If the next bill does not start at this end read, the reader values come back.",
  f: "The PDF reader's start read had fewer digits than the end read and the previous bill's end read ends in the same digits. The reader lost the leading digit. Start read set to the previous bill's end read.",
  d: "The PDF reader's read difference did not equal end read minus start read, while the start read matches the previous bill's end read and the next bill starts at this end read. Read difference set to end read minus start read.",
};
const READ_CHAIN_PROVISIONAL = [READ_CHAIN_REASON.a0, READ_CHAIN_REASON.e0];
// A provisional reason, once the next bill confirms it, becomes the reason of the same correction with a next bill.
const READ_CHAIN_CONFIRMED = new Map([
  [READ_CHAIN_REASON.a0, READ_CHAIN_REASON.a],
  [READ_CHAIN_REASON.e0, READ_CHAIN_REASON.e],
]);
function _rcIsReadChainRecord(rec) {
  return !!rec && Object.values(READ_CHAIN_REASON).includes(rec.reason);
}
// Source marker of an automatic correction record (_auto_corrected_<field>) written by the PDF re-read
// (computations/bill-repair.js). The read-chain rule marks its records by reason (READ_CHAIN_REASON) instead.
const PDF_REREAD_SOURCE = 'pdf_reread';
// An automatic correction record written by a rule that keeps `corrected` equal to the field while the rule's value
// stands: the read chain (by reason) or the PDF re-read (by source). A field whose record no longer matches was retyped.
function _rcIsAutoRecord(rec) {
  return !!rec && typeof rec === 'object' && (_rcIsReadChainRecord(rec) || rec.source === PDF_REREAD_SOURCE);
}
// The ONE "the user owns this field" test (Matt 2026-10-05, one rule per value). True when any edit path marked the
// field: Edit Billing Period and the value-correction popover (row._userCorrected[field]), the extraction screen
// (_userCorrected_<Field>, in the PDF field name or any spelling of the stored name, and _userCorrected__chg_<field>_<i>
// for a multi-part charge), or the field holds a value other than the one an automatic rule wrote (the user retyped it
// before the stamps existed). No automatic rule changes a field this returns true for.
function billFieldUserOwned(bill, field) {
  if (!bill || !field) return false;
  if (bill._userCorrected && bill._userCorrected[field]) return true;
  if (_billHandMarkKeys(bill, field).length) return true;
  const rec = bill['_auto_corrected_' + field];
  return _rcIsAutoRecord(rec) && _rcText(rec.corrected) !== _rcText(bill[field]);
}
// The user chose another value for this field on the compare screen: every mark that kept the old hand value goes.
function releaseBillHandValue(bill, field) {
  if (bill._userCorrected) delete bill._userCorrected[field];
  _billHandMarkKeys(bill, field).forEach((key) => delete bill[key]);
  delete bill['_auto_corrected_' + field];
}
// The marks of the extraction screen on this field: _userCorrected_<Field> and _userCorrected__chg_<Field>_<line>.
function _billHandMarkKeys(bill, field) {
  const names = [field];
  if (typeof _billSchemaFor === 'function') {
    (_billSchemaFor(bill.commodity || '') || []).forEach((e) => {
      if (e && e.key === field && e.pdfKey) names.push(e.pdfKey);
      if (e && e.pdfKey === field && e.key) names.push(e.key);
    });
  }
  const lower = names.map((n) => String(n).toLowerCase());
  return Object.keys(bill).filter((k) => {
    if (k.indexOf('_userCorrected_') !== 0 || !bill[k]) return false;
    const x = k.slice('_userCorrected_'.length);
    return lower.includes(x.toLowerCase()) || names.some((n) => x.indexOf('_chg_' + n + '_') === 0);
  });
}
// True when the user owns a read field of this bill (billFieldUserOwned on the start read, end read or read
// difference). User wins: the rule leaves the whole bill alone.
function _rcUserEdited(bill, keys) {
  return [keys.start, keys.end, keys.diff].some((k) => billFieldUserOwned(bill, k));
}
// The stored printed read check (data only, written by readCorrectionMarkers) must match the stored values. After a read
// is repaired (_rcApply) or edited (clearReadCorrectionRecords) it is computed again from the bill's current values and
// dropped when nothing disagrees any more. The whole record goes with it, including the computed-kWh marker and the
// dial limit. While a disagreement remains, the marker and the limit stay as they were.
function _rcRefreshPrintedCheck(bill, keys) {
  const rec = bill && bill._printedReadCheck;
  if (!rec) return;
  const found = computePrintedReadMismatch({
    start: bill[keys.start],
    end: bill[keys.end],
    diff: bill[keys.diff],
    mult: bill[keys.mult],
    limit: rec.limit,
    usage: rec.kwhComputed ? null : bill[keys.start === 'startRead' ? 'kwh' : 'kWhConsumed'],
  });
  if (!found.length) delete bill._printedReadCheck;
  else
    bill._printedReadCheck = {
      ...rec,
      fields: found.map((m) => m.field),
      messages: found.map((m) => m.message),
    };
}
// Called by every bill edit path: an edited field is the user's value. Its auto-correction record goes and the field is
// stamped in _userCorrected (the existing "user changed this" record), so the rule never overwrites it on a later load.
// Editing ANY read field of a bill clears and stamps ALL of that bill's read-correction records together: the user now
// owns the bill's reads, so no other record (e.g. a provisional a0 record on the field not edited) stays behind.
function clearReadCorrectionRecords(row, fields) {
  if (!row) return;
  // An edited field is the user's value, not the PDF re-read's: its re-read record goes (the user's edit path stamps
  // _userCorrected itself). The read-chain records of the read fields are handled below.
  Object.keys(row).forEach((k) => {
    if (k.indexOf('_auto_corrected_') !== 0) return;
    const f = k.slice('_auto_corrected_'.length);
    if (fields && !fields.includes(f)) return;
    if (row[k] && row[k].source === PDF_REREAD_SOURCE) delete row[k];
  });
  if (!fields || fields.includes('kwh')) delete row._printedReadCheck; // an edited kWh is no longer computed
  const READ = ['startRead', 'endRead', 'readDifference'];
  if (fields && !fields.some((k) => READ.includes(k))) return; // only non-read fields were edited
  _rcRefreshPrintedCheck(row, READ_CHAIN_FIELDS.stored); // an edited read changes what the stored record must say
  READ.forEach((k) => {
    const rec = row && row['_auto_corrected_' + k];
    if (!_rcIsReadChainRecord(rec)) return;
    delete row['_auto_corrected_' + k];
    if (!row._userCorrected) row._userCorrected = {};
    if (!row._userCorrected[k])
      row._userCorrected[k] = { original: rec.corrected, at: new Date().toISOString(), source: 'read_chain_user_edit' };
  });
}
// Apply one correction to a bill and keep the original in the existing record.
function _rcApply(bill, keys, fix) {
  const set = (k, v) => {
    if (v === undefined) return;
    const prior = bill['_auto_corrected_' + k];
    bill['_auto_corrected_' + k] = {
      original: _rcIsReadChainRecord(prior) ? prior.original : bill[k],
      corrected: v,
      reason: READ_CHAIN_REASON[fix.rule],
    };
    bill[k] = v;
  };
  set(keys.start, fix.start);
  set(keys.end, fix.end);
  set(keys.diff, fix.diff);
  _rcRefreshPrintedCheck(bill, keys);
}
// Self-check of a provisional correction (a0) once the next bill's start read N is present: N must equal the
// bill's corrected end read. If it does, the records become plain rule-a records (the next bill now confirms them).
// If it does not, the reader values come back from the records, the records go, and the read_continuity flag is on
// again. Returns true when the bill changed.
function _rcRevertProvisional(bill, keys, nextStart) {
  const Nx = parseBillNumber(nextStart);
  if (Nx === null) return false;
  const recs = [keys.start, keys.end, keys.diff]
    .map((k) => ({ k, rec: bill['_auto_corrected_' + k] }))
    .filter((r) => r.rec && READ_CHAIN_PROVISIONAL.includes(r.rec.reason));
  if (!recs.length) return false;
  const E = parseBillNumber(bill[keys.end]);
  const tol = Math.pow(10, -Math.min(_rcDecimals(bill[keys.end]), _rcDecimals(nextStart))) + 1e-6;
  if (E !== null && Math.abs(Nx - E) <= tol) {
    recs.forEach((r) => (r.rec.reason = READ_CHAIN_CONFIRMED.get(r.rec.reason))); // confirmed: same correction with a next bill
    return true;
  }
  recs.forEach((r) => {
    bill[r.k] = r.rec.original;
    delete bill['_auto_corrected_' + r.k];
  });
  return true;
}
// Rule f: a start read with FEWER integer digits than the end read, the previous bill's end read has as many integer
// digits as the end read and ends in the start read's digits, and the end read is not below it. The reader lost the
// leading digit of the start read ("6029" for "16029"). The usage is not needed: the lost digit is restored from the chain,
// not guessed. x = { prevEnd, start, end } (text or numbers). Returns null or { start: text, diff: text }.
function computeShortStartRepair(x) {
  const Ep = parseBillNumber(x.prevEnd),
    S = parseBillNumber(x.start),
    E = parseBillNumber(x.end);
  if (Ep === null || S === null || E === null) return null;
  const p = _rcText(x.prevEnd),
    s = _rcText(x.start),
    e = _rcText(x.end);
  const dec = _rcDecimals(x.start);
  if (_rcDecimals(x.prevEnd) !== dec || _rcDecimals(x.end) !== dec) return null;
  const ints = (t) => t.replace(/^-/, '').split('.')[0].length;
  if (!(ints(s) < ints(e)) || ints(p) !== ints(e) || !p.endsWith(s) || p === s) return null;
  if (E < Ep) return null; // the meter does not run backwards: a smaller end read is a rollover or another meter
  return { start: p, diff: (E - Ep).toFixed(dec) };
}
// Applies rule f to one PDF-shaped bill (StartRead / EndRead / ReadDifference) with the meter's last saved bill as the
// previous bill. The user's own value is never overwritten. Returns true when the bill changed.
function correctShortStartRead(bill, prior) {
  const keys = READ_CHAIN_FIELDS.pdf;
  if (!bill || !prior || _rcUserEdited(bill, keys)) return false;
  const fix = computeShortStartRepair({ prevEnd: prior.EndRead, start: bill.StartRead, end: bill.EndRead });
  if (!fix) return false;
  const out = { rule: 'f', start: typeof bill.StartRead === 'number' ? Number(fix.start) : fix.start };
  if (bill.ReadDifference !== null && bill.ReadDifference !== undefined && bill.ReadDifference !== '') out.diff = fix.diff;
  _rcApply(bill, keys, out);
  return true;
}
// Walk bills in chain order. getUsage(bill) -> usage; link(prev, cur) -> true when cur follows prev in the chain.
// Fast path: a bill with no read-correction record whose start read equals the previous end read and whose end - start
// equals its read difference (all within print rounding, the same tolerance computeReadCorrection uses) cannot need a
// correction: every rule in computeReadCorrection needs the start read or the span to be off. Reads are parsed once per
// bill per walk (cache), so a clean chain costs one parse of each read, not a full evaluation of every bill.
function _rcReads(bill, keys, cache, i) {
  let r = cache[i];
  if (r === undefined) {
    r = cache[i] = {
      S: parseBillNumber(bill[keys.start]),
      E: parseBillNumber(bill[keys.end]),
      D: parseBillNumber(bill[keys.diff]),
      sd: _rcDecimals(bill[keys.start]),
      ed: _rcDecimals(bill[keys.end]),
      dd: _rcDecimals(bill[keys.diff]),
    };
  }
  return r;
}
function _rcCleanLink(prev, cur, keys, cache, i) {
  if (cur['_auto_corrected_' + keys.start] || cur['_auto_corrected_' + keys.end] || cur['_auto_corrected_' + keys.diff])
    return false;
  const p = _rcReads(prev, keys, cache, i - 1),
    c = _rcReads(cur, keys, cache, i);
  if (p.E === null || c.S === null || c.E === null || c.D === null) return false;
  const tol = Math.pow(10, -Math.min(c.sd, c.ed, c.dd, p.ed)) + 1e-6; // as computeReadCorrection (p.ed = decimals of the previous end read)
  return Math.abs(c.S - p.E) <= tol && Math.abs(c.E - c.S - c.D) <= tol;
}
function _rcWalk(ordered, keys, getUsage, link, skip) {
  let changed = 0;
  const cache = [];
  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1],
      cur = ordered[i],
      next = ordered[i + 1] || null;
    if (_rcCleanLink(prev, cur, keys, cache, i)) continue;
    if (skip(prev) || skip(cur) || !link(prev, cur) || _rcUserEdited(cur, keys)) continue;
    const nextStart = next && !skip(next) && link(cur, next) ? next[keys.start] : null;
    if (_rcRevertProvisional(cur, keys, nextStart)) {
      changed++;
      cache[i] = undefined; // reads changed: parse again when the next bill uses them
    }
    const fix = computeReadCorrection({
      prevEnd: prev[keys.end],
      prevStart: prev[keys.start],
      prevDiff: prev[keys.diff],
      prevMult: prev[keys.mult],
      prevUsage: getUsage(prev),
      start: cur[keys.start],
      end: cur[keys.end],
      diff: cur[keys.diff],
      mult: cur[keys.mult],
      usage: getUsage(cur),
      nextStart,
    });
    if (!fix) continue;
    _rcApply(cur, keys, fix);
    cache[i] = undefined;
    changed++;
  }
  return changed;
}
// The usage VALUE is the shared getBillUsageOrNull. For its printed precision the raw text is passed when it parses to
// the same number: a number drops trailing zeros ('100000.4000' becomes 100000.4, one decimal), which makes the usage
// look coarser than the bill printed it and declines a safe correction.
function _rcUsageForBill(b, commodity) {
  const n = getBillUsageOrNull(b, commodity);
  if (n === null) return null;
  const raw = commodity === 'Electric' ? b.kwh : null;
  return raw !== null && raw !== undefined && parseBillNumber(raw) === n ? raw : n;
}
// Stored bills of one meter. Returns the number of bills corrected (0 when the meter is already clean).
function correctMeterReadChain(meter) {
  if (!meter || !Array.isArray(meter.bills)) return 0;
  const T = BILL_FLAG_THRESHOLDS;
  const ordered = _bfSortByStart(meter.bills).filter((b) => !b.estimated);
  return _rcWalk(
    ordered,
    READ_CHAIN_FIELDS.stored,
    (b) => _rcUsageForBill(b, meter.commodity),
    // b follows a: b starts on or after a's end (a duplicate or overlapping bill starts earlier and is never linked)
    (a, b) => {
      const g = a.end && b.start ? calcDays(a.end, b.start, false) : '';
      return g !== '' && g >= 0 && g <= T.GAP_DAYS;
    },
    (b) => !!(b.Meter1_ReadDiff || b.Meter1_StartRead || b.Meter2_ReadDiff),
  );
}
// PDF extraction output, keys StartRead / EndRead / ReadDifference / MeterMultiplier. The bills are walked in date
// order (BillingPeriodStart), whatever order the PDF printed them in. sameMeter(a, b), dayGap(a, b), getUsage(b) and
// skip(b) come from the caller (account match, days between bills).
// priors (optional): the meter's last SAVED bill in the shape of an extracted bill (_priorSavedBillOf), one per account in
// this file. Each is walked as the bill just before the first extracted bill it links to, so a file with a single bill
// still has its previous end read.
function correctExtractedReadChain(bills, sameMeter, dayGap, getUsage, skip, priors) {
  const T = BILL_FLAG_THRESHOLDS;
  const dayKey = (b) => {
    const d = b && b.BillingPeriodStart ? calcDays('2000-01-01', b.BillingPeriodStart, false) : '';
    return d === '' || isNaN(d) ? Infinity : d;
  };
  const ordered = bills
    .map((b, i) => ({ b, i, k: dayKey(b) }))
    .sort((p, q) => p.k - q.k || p.i - q.i)
    .map((p) => p.b);
  const linksTo = (a, b) => {
    const g = sameMeter(a, b) ? dayGap(a, b) : '';
    return g !== '' && !isNaN(g) && g >= 0 && g <= T.GAP_DAYS + 2;
  };
  (priors || []).forEach((pr) => {
    const at = ordered.findIndex((b) => linksTo(pr, b));
    if (at >= 0) ordered.splice(at, 0, pr);
  });
  return _rcWalk(
    ordered,
    READ_CHAIN_FIELDS.pdf,
    getUsage,
    linksTo,
    skip,
  );
}
// The correction records an extracted bill carries for its start and end read, in stored-bill field names, so a
// bill saved from a PDF keeps the original reader value. Used by every saved-bill builder in app/bill-analysis.js.
function readCorrectionMarkers(extracted) {
  const out = {};
  [
    ['StartRead', 'startRead'],
    ['EndRead', 'endRead'],
    ['ReadDifference', 'readDifference'],
  ].forEach((p) => {
    const r = extracted && extracted['_auto_corrected_' + p[0]];
    if (_rcIsReadChainRecord(r)) out['_auto_corrected_' + p[1]] = r;
  });
  // printed read check (data only): mismatching fields, and whether the kWh was computed because the PDF printed none
  if (extracted) {
    const rec = extracted._auto_recovered_kWhConsumed || extracted._auto_corrected_kWhConsumed;
    const kwhComputed = !!rec && !parseBillNumber(rec.original);
    const found = computePrintedReadMismatch({
      start: extracted.StartRead,
      end: extracted.EndRead,
      diff: extracted.ReadDifference,
      mult: extracted.MeterMultiplier,
      limit: extracted._meterRollover && extracted._meterRollover.boundary,
      usage: kwhComputed ? null : extracted.kWhConsumed,
    });
    if (found.length) {
      out._printedReadCheck = { fields: found.map((m) => m.field), messages: found.map((m) => m.message), kwhComputed };
      if (extracted._meterRollover && extracted._meterRollover.boundary)
        out._printedReadCheck.limit = extracted._meterRollover.boundary;
    } else if (extracted._printedReadCheck) out._printedReadCheck = extracted._printedReadCheck; // already stored
  }
  return out;
}

// ── computeBillPlausibility: the checks that HOLD an extracted bill before it is saved ──────────────────────
// computeBillPlausibility(bill, history) -> [{ check, field, text }]. bill = the extracted bill (PascalCase keys).
// history = the saved bills of the same account, building and commodity (the caller filters them with
// _historyForBill; each is a saved row). Pure: it reads nothing else. All checks run side by side, none
// replaces another; one flag is enough to hold the bill (app/bill-analysis.js _applyExtractionGates).
//   reads      usage = end - start for each meter (water and sewer exact; gas therms per read unit inside a fixed
//              band; electric only with a printed multiplier), and the bill usage = the sum of its meters
//   decimals   a read or usage with more decimals than the bill prints for that commodity (BILL_PLAUSIBILITY.MAX_DECIMALS
//              for the usage, BILL_PLAUSIBILITY.MAX_READ_DECIMALS for the meter reads; Utility E prints electric reads and kWh to 4 decimals)
//   range      the effective rate outside the fixed sane range of its commodity (KNOWN_RATES, computations/rates.js,
//              through validateImpliedRate; stormwater: STORM_RANGE) - always runs
//   history    (needs MIN_HISTORY saved bills) rate vs the median of the last HISTORY_BILLS bills (RATE_BAND),
//              usage vs the same calendar month of other years, else the median (USAGE_BAND), a normally fixed
//              charge vs its last value (FIXED_CHANGE), the total vs the same month or the median (TOTAL_BAND)
// The bands are wide enough for real rate changes and seasonal use, narrow enough to catch a unit or a decimal
// error (a rate off by 100x, a usage off by 1000x). Arithmetic of the lines against the total is NOT here: it is
// the charge-sum check (_pdfBillIssues) and the quantity x rate line check (_part_mismatches_).
const BILL_PLAUSIBILITY = {
  HISTORY_BILLS: 12,
  MIN_HISTORY: 3,
  RATE_BAND: 2, // rate within 1/2 x to 2 x the history median
  USAGE_BAND: 5, // usage within 1/5 x to 5 x
  TOTAL_BAND: 3, // total within 1/3 x to 3 x
  FIXED_CHANGE: 0.5, // a normally fixed charge may change by 50%
  READ_ABS: 1, // usage vs end - start, units
  READ_REL: 0.005,
  GAS_READ_FACTOR_LO: 0.5, // gas therms per read unit (CCF, pressure and heat factors are near 1)
  GAS_READ_FACTOR_HI: 2,
  ELECTRIC_READ_REL: 0.02,
  ELECTRIC_READ_ABS: 5,
  MAX_DECIMALS: { Water: 0, Sewer: 0, Electric: 4, Gas: 3, Propane: 2 }, // the usage; an Electric kWh Used prints 4 decimals (bill-layout.js kWhConsumed)
  MAX_READ_DECIMALS: { Water: 0, Sewer: 0, Electric: 4, Gas: 0, Propane: 0 }, // the meter reads; an Electric Start/End Read prints 4 decimals ("39,913.7864")
  STORM_RANGE: { min: 0.5, max: 250 }, // $ per month for a stormwater fee
  SEASONAL: ['Electric', 'Gas', 'Propane'], // commodities whose usage follows the season
};
const _BP_TYPE = { Electric: 'kwh', Gas: 'gas', Propane: 'propane', Water: 'water', Sewer: 'sewer', Stormwater: 'stormwater' };
const _BP_USAGE_FIELD = { Electric: 'kWhConsumed', Gas: 'NaturalGasTherms', Propane: 'GallonsDelivered', Water: 'WaterUsage', Sewer: 'SewerUsage' };
const _BP_UNIT = { Electric: '/kWh', Gas: '/therm', Propane: '/gal', Water: '/gal', Sewer: '/gal', Stormwater: '/month' };
function _bpCommodity(bill) {
  const c = String(bill.Commodity || '').toLowerCase();
  const name = Object.keys(_BP_TYPE).find((k) => k.toLowerCase() === c);
  if (name) return name;
  return bill.kWhConsumed ? 'Electric' : null;
}
function _bpDecimals(v) {
  const n = parseBillNumber(v);
  if (n === null) return 0;
  const m = /\.(\d+)$/.exec(String(Math.round(n * 1e9) / 1e9));
  return m ? m[1].length : 0;
}
function _bpRateText(v, commodity) {
  const d = v < 0.001 ? 6 : v < 1 ? 4 : 2;
  return '$' + v.toFixed(d).replace(/0+$/, '').replace(/\.$/, '.00') + _BP_UNIT[commodity];
}
// The dollars, quantity and rate of one bill (an extracted bill or a saved row) through the ONE rate-part reader.
function _bpRateParts(bill, commodity) {
  if (commodity === 'Electric' && bill.EnergyOnPeakCharge !== undefined) {
    const charge = sumElectricEnergyCharges(bill) || 0;
    const usage = parseBillNumber(bill.kWhConsumed) || 0;
    return { charge, usage };
  }
  return getBillRateParts(bill, _BP_TYPE[commodity]);
}
function _bpStart(b) {
  return toIsoDate(b.start || b.BillingPeriodStart || '') || '';
}
function _bpTotal(b) {
  return parseBillNumber(b.totalCost) || parseBillNumber(b.TotalCurrentCharges) || parseBillNumber(b.TotalAmountDue) || 0;
}
function computeBillPlausibility(bill, history) {
  const P = BILL_PLAUSIBILITY;
  const flags = [];
  if (!bill) return flags;
  const comm = _bpCommodity(bill);
  if (!comm) return flags;
  const add = (check, field, text) => flags.push({ check, field, text });
  const usageField = _BP_USAGE_FIELD[comm];
  const usage = usageField ? parseBillNumber(bill[usageField]) : null;
  const fmtN = (n) => (Math.round(n * 1e5) / 1e5).toLocaleString('en-US', { maximumFractionDigits: 5 });

  // reads: usage = end - start per meter, and the bill usage = the sum of its meters.
  const meters = Array.isArray(bill._meterReads) && bill._meterReads.length
    ? bill._meterReads.map((m) => ({ start: parseBillNumber(m.start), end: parseBillNumber(m.end), usage: parseBillNumber(m.usage) }))
    : [{ start: parseBillNumber(bill.StartRead), end: parseBillNumber(bill.EndRead), usage }];
  const multi = meters.length > 1;
  if (usageField && (comm === 'Water' || comm === 'Sewer' || comm === 'Gas' || comm === 'Electric')) {
    meters.forEach((m, i) => {
      const who = multi ? 'Meter ' + (i + 1) + ': ' : '';
      // A meter line whose reads were not read, on a bill that has charges: the usage cannot be proved.
      const unread = m.start === null || m.end === null || m.usage === null;
      if (unread && comm === 'Water' && (multi || (usage === 0 && parseBillNumber(bill.WaterCharge) > 0))) {
        add('reads', usageField, who + 'the start read, end read or usage was not read from the bill');
        return;
      }
      if (m.start === null || m.end === null || m.usage === null) return;
      const diff = m.end - m.start;
      if (comm === 'Water' || comm === 'Sewer') {
        // A reading that went down is a credit when the usage is negative and equals that difference (the City prints it so); any other usage on a falling read stays flagged.
        if (Math.abs(m.usage - diff) > Math.max(P.READ_ABS, P.READ_REL * Math.abs(diff)))
          add('reads', usageField, who + 'usage ' + fmtN(m.usage) + ' gal does not equal end read ' + fmtN(m.end) + ' - start read ' + fmtN(m.start) + ' = ' + fmtN(diff) + ' gal');
      } else if (comm === 'Gas') {
        // A meter that reads in MCF (a transport statement prints the unit): one read unit is 10 therms.
        const perReadUnit = bill._readsInMcf ? 10 : 1;
        if (diff > 0 && !bill._meterRollover && (m.usage / (diff * perReadUnit) < P.GAS_READ_FACTOR_LO || m.usage / (diff * perReadUnit) > P.GAS_READ_FACTOR_HI))
          add('reads', usageField, who + 'usage ' + fmtN(m.usage) + ' therms is ' + (m.usage / (diff * perReadUnit)).toFixed(2) + 'x the read difference ' + fmtN(diff * perReadUnit) + ' therms' + ' (end ' + fmtN(m.end) + ' - start ' + fmtN(m.start) + ')');
      } else {
        const mult = parseBillNumber(bill.MeterMultiplier);
        if (mult > 0 && !multi && !bill._meterRollover && !(bill._electricMeterCount > 1) && diff >= 0) {
          const exp = diff * mult;
          if (Math.abs(m.usage - exp) > Math.max(P.ELECTRIC_READ_ABS, P.ELECTRIC_READ_REL * Math.abs(exp)))
            add('reads', usageField, 'usage ' + fmtN(m.usage) + ' kWh does not equal (end read ' + fmtN(m.end) + ' - start read ' + fmtN(m.start) + ') x ' + mult + ' = ' + fmtN(exp) + ' kWh');
        }
      }
    });
    if (multi && usage !== null && meters.every((m) => m.usage !== null)) {
      const sum = meters.reduce((s, m) => s + m.usage, 0);
      if (Math.abs(sum - usage) > P.READ_ABS)
        add('reads', usageField, 'bill usage ' + fmtN(usage) + ' does not equal the sum of its ' + meters.length + ' meters (' + fmtN(sum) + ')');
    }
  }

  // decimals: more decimals than the bill prints for a read or a usage.
  const maxDec = P.MAX_DECIMALS[comm];
  if (maxDec !== undefined && usageField) {
    const cells = [[usageField, bill[usageField], 'usage']];
    if (bill._meterReads) bill._meterReads.forEach((m, i) => cells.push([usageField, m.usage, 'meter ' + (i + 1) + ' usage'], [usageField, m.start, 'meter ' + (i + 1) + ' start read'], [usageField, m.end, 'meter ' + (i + 1) + ' end read']));
    else cells.push(['StartRead', bill.StartRead, 'start read'], ['EndRead', bill.EndRead, 'end read']);
    const seen = {};
    cells.forEach(([field, v, label]) => {
      const dec = field === 'StartRead' || field === 'EndRead' || /read$/.test(label) ? P.MAX_READ_DECIMALS[comm] : maxDec;
      if (_bpDecimals(v) > dec && !seen[label]) {
        seen[label] = true;
        add('decimals', field, 'The ' + label + ' ' + fmtN(parseBillNumber(v)) + ' has ' + _bpDecimals(v) + ' decimals; the bill prints ' + (dec ? 'up to ' + dec : 'whole numbers'));
      }
    });
  }

  // range: the fixed sane range of the commodity, always.
  const parts = _bpRateParts(bill, comm);
  const rate = parts.usage > 0 && parts.charge > 0 ? parts.charge / parts.usage : 0;
  if (rate > 0) {
    if (comm === 'Stormwater') {
      if (parts.charge < P.STORM_RANGE.min || parts.charge > P.STORM_RANGE.max)
        add('range', 'StormWaterCharge', 'Stormwater charge $' + parts.charge.toFixed(2) + ' is outside the sane range $' + P.STORM_RANGE.min + ' to $' + P.STORM_RANGE.max + ' a month');
    } else {
      const scale = comm === 'Water' || comm === 'Sewer' ? 1000 : 1;
      const rr = validateImpliedRate(comm, parts.usage / scale, parts.charge, bill.UtilityCompany || '');
      if (rr && rr.severity === 'error')
        add('range', usageField, 'Rate ' + _bpRateText(rate, comm) + ' is outside the sane range ' + _bpRateText(rr.min / scale, comm) + ' to ' + _bpRateText(rr.max / scale, comm));
    }
  }

  // history: the saved bills of this account and commodity.
  const rows = (history || [])
    .map((h) => ({ h, start: _bpStart(h), p: _bpRateParts(h, comm), total: _bpTotal(h) }))
    .filter((r) => r.start)
    .sort((a, b) => b.start.localeCompare(a.start))
    .slice(0, P.HISTORY_BILLS);
  if (rows.length >= P.MIN_HISTORY) {
    const n = rows.length;
    const wording = 'last ' + n + ' bills';
    // A usage charge repeated to the cent on FLAT_CHARGE_BILLS saved bills (and on this bill) is flat (a sewer billed on
    // winter average use): its rate moves with the usage only, so the rate is not tested against history.
    const flatCharge = rows.filter((r) => Math.abs(r.p.charge - parts.charge) < 0.005).length >= BILL_FLAG_THRESHOLDS.FLAT_CHARGE_BILLS;
    if (comm !== 'Stormwater' && rate > 0 && !flatCharge) {
      const med = _bfMedian(rows.filter((r) => r.p.usage > 0 && r.p.charge > 0).map((r) => r.p.charge / r.p.usage));
      if (med > 0 && (rate / med < 1 / P.RATE_BAND || rate / med > P.RATE_BAND))
        add('history rate', usageField, 'Rate ' + _bpRateText(rate, comm) + '; ' + wording + ' median ' + _bpRateText(med, comm) + ' (outside ' + 1 / P.RATE_BAND + 'x to ' + P.RATE_BAND + 'x)');
    }
    if (comm !== 'Stormwater' && usage !== null && usage > 0) {
      const sameMonth = billsInSameMonthOtherYears(bill, rows.map((r) => r.h));
      const pool = sameMonth.length ? sameMonth.map((h) => _bpRateParts(h, comm).usage) : rows.map((r) => r.p.usage);
      const med = _bfMedian(pool.filter((v) => v > 0));
      // Electric, gas and propane use swings with the season (a December bill against summer bills is 5x or more). The
      // median of the last bills is a fair yardstick only when it spans a full year; with less, only the same month of
      // another year can judge the usage. The decimals, reads and range checks still catch a misread number.
      const seasonalMedianUnfair = !sameMonth.length && P.SEASONAL.includes(comm) && rows.length < P.HISTORY_BILLS;
      if (!seasonalMedianUnfair && med > 0 && (usage / med < 1 / P.USAGE_BAND || usage / med > P.USAGE_BAND))
        add('history usage', usageField, 'Usage ' + fmtN(usage) + ' ' + _BP_UNIT[comm].slice(1) + '; ' + (sameMonth.length ? 'same month of other years' : wording) + ' median ' + fmtN(med) + ' (outside ' + 1 / P.USAGE_BAND + 'x to ' + P.USAGE_BAND + 'x)');
    }
    // A normally fixed charge against the last saved value.
    [['StormWaterCharge', 'stormWaterCharge', 'Stormwater charge'], ['CustomerCharge', 'customerCharge', 'Customer charge']].forEach(([pf, sf, label]) => {
      const now = parseBillNumber(bill[pf]);
      if (now === null || now <= 0) return;
      const last = rows.map((r) => parseBillNumber(r.h[sf])).find((v) => v !== null && v > 0);
      if (last && Math.abs(now - last) / last > P.FIXED_CHANGE)
        add('history fixed charge', pf, label + ' $' + now.toFixed(2) + '; last saved $' + last.toFixed(2) + ' (changed more than ' + P.FIXED_CHANGE * 100 + '%)');
    });
    const total = parseBillNumber(bill.TotalCurrentCharges) || parseBillNumber(bill.TotalAmountDue) || 0;
    if (total > 0) {
      const sameMonth = billsInSameMonthOtherYears(bill, rows.map((r) => r.h));
      const pool = (sameMonth.length ? sameMonth.map(_bpTotal) : rows.map((r) => r.total)).filter((v) => v > 0);
      const med = _bfMedian(pool);
      // Same reason as the usage check above: a seasonal bill total follows the season.
      const seasonalMedianUnfairTotal = !sameMonth.length && P.SEASONAL.includes(comm) && rows.length < P.HISTORY_BILLS;
      if (!seasonalMedianUnfairTotal && med > 0 && (total / med < 1 / P.TOTAL_BAND || total / med > P.TOTAL_BAND))
        add('history total', 'TotalCurrentCharges', 'Total $' + total.toFixed(2) + '; ' + (sameMonth.length ? 'same month of other years' : wording) + ' median $' + med.toFixed(2) + ' (outside ' + '1/' + P.TOTAL_BAND + 'x to ' + P.TOTAL_BAND + 'x)');
    }
  }
  return flags;
}
