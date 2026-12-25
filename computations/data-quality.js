// data-quality.js — per-meter data quality scoring
// Returns a 0-100 score across 5 components.

/**
 * computeMeterQualityScore(m, building)
 * @param {object} m — meter object with .bills, .baseline
 * @param {object} building — the building that holds the meter (water vs sewer flags need its other meters)
 * @returns {{ score: number, components: { dataMonths, baselineR2, gaps, fieldCompleteness, flags } }}
 *   Each component: { points: number, max: number, detail: string }
 */
function computeMeterQualityScore(m, building) {
  var bills = Array.isArray(m.bills) ? m.bills : [];

  // ── 1. dataMonths (max 25) ──
  var ymSet = {};
  bills.forEach(function (b) {
    var ym = billMonth(b, bills); // "YYYY-MM", '' when the bill has no date
    if (ym) ymSet[ym] = true;
  });
  var uniqueMonths = Object.keys(ymSet).length;
  var dataMonthsPts = uniqueMonths >= 24 ? 25 : Math.min(25, Math.round((uniqueMonths / 24) * 25));
  var dataMonths = {
    points: dataMonthsPts,
    max: 25,
    detail: uniqueMonths + ' months of history',
    rawValue: uniqueMonths,
  };

  // ── 2. baselineR2 (max 25) ──
  // Use the same fallback chain as report-engine.js: prefer frozen baseline reg,
  // fall back to live runtime reg (m._reg, set by getNormRows in normalization.js).
  // m.baseline.reg is null for inherited baselines and for baselines saved before
  // weather data was uploaded — in both cases m._reg has the real regression.
  var r2Val = null;
  var _rawBlReg = (m.baseline && m.baseline.reg) || null;
  // Guard: an empty {} or a reg with all-null coefficients is not valid.
  // Same guard used by report-engine.js line 7884.
  var _blReg = _rawBlReg && (_rawBlReg.hdd || _rawBlReg.cdd || _rawBlReg.dual) ? _rawBlReg : null;
  var _liveReg = m._reg || null;
  var reg = _blReg || _liveReg || null;
  if (reg) {
    if (reg.dual && reg.dual.r2 != null) {
      r2Val = reg.dual.r2;
    } else if (reg.hdd && reg.hdd.r2 != null) {
      r2Val = reg.hdd.r2;
    } else if (reg.cdd && reg.cdd.r2 != null) {
      r2Val = reg.cdd.r2;
    }
  }
  var r2Pts = 0;
  var r2Detail = 'no baseline';
  if (r2Val != null) {
    r2Pts = r2Val >= 0.9 ? 25 : Math.round(r2Val * 25);
    r2Detail = 'R² ' + r2Val.toFixed(3);
  }
  var baselineR2 = {
    points: r2Pts,
    max: 25,
    detail: r2Detail,
    r2Val: r2Val, // actual 0-1 statistic; kept separate so display layer shows the real number
  };

  // ── 3. gaps (max 15) ──
  var sortedByStart = bills.slice().sort(function (a, b) {
    return (a.start || '') < (b.start || '') ? -1 : 1;
  });
  var gapCount = 0;
  for (var i = 1; i < sortedByStart.length; i++) {
    var prevEnd = sortedByStart[i - 1].end;
    var curStart = sortedByStart[i].start;
    if (prevEnd && curStart) {
      var prevDate = new Date(prevEnd + 'T00:00:00');
      var curDate = new Date(curStart + 'T00:00:00');
      var diffDays = (curDate - prevDate) / 86400000;
      if (diffDays > 45) gapCount++;
    }
  }
  var gapsPts = Math.max(0, 15 - gapCount * 3);
  var gaps = {
    points: gapsPts,
    max: 15,
    detail: gapCount + ' gap' + (gapCount !== 1 ? 's' : ''),
    rawValue: gapCount,
  };

  // ── 4. fieldCompleteness (max 20) ──
  // Check the last 3 bills for key fields. A Stormwater, Trash or Other bill has no use.
  var last3 = sortedByStart.slice(-3);
  var hasUse = ['Electric', 'Gas', 'Propane', 'Water', 'Sewer'].indexOf(m.commodity) !== -1;
  var fieldsPerBill = hasUse ? 4 : 3;
  var missingCount = 0;
  last3.forEach(function (b) {
    if (!b.start) missingCount++;
    if (!b.end) missingCount++;
    if (b.totalCost == null || b.totalCost === '') missingCount++;
    if (hasUse && getBillUsageOrNull(b, m.commodity) === null) missingCount++;
  });
  var fieldPts = Math.max(0, 20 - missingCount * 2);
  var fieldCompleteness = {
    points: fieldPts,
    max: 20,
    detail: missingCount + ' missing field' + (missingCount !== 1 ? 's' : ''),
    rawValue: last3.length * fieldsPerBill - missingCount,
    rawMax: last3.length * fieldsPerBill,
  };

  // ── 5. flags (max 15) ──
  // Flagged BILLS from the one shared flag function (computations/bill-flags.js).
  var totalFlags = computeMeterFlagSummary(m, building).flaggedBills;
  var flagsPts = Math.max(0, 15 - totalFlags * 2);
  var flags = {
    points: flagsPts,
    max: 15,
    detail: totalFlags + ' flagged bill' + (totalFlags !== 1 ? 's' : ''),
    rawValue: totalFlags,
  };

  var score = dataMonthsPts + r2Pts + gapsPts + fieldPts + flagsPts;

  return {
    score: score,
    components: {
      dataMonths: dataMonths,
      baselineR2: baselineR2,
      gaps: gaps,
      fieldCompleteness: fieldCompleteness,
      flags: flags,
    },
  };
}

/**
 * getMeterQualityBadge(score)
 * @param {number} score — 0-100
 * @returns {{ textColor: string, bgColor: string, label: string }}
 */
function getMeterQualityBadge(score) {
  if (score >= 90) {
    return { textColor: '#22c55e', bgColor: 'rgba(34,197,94,.15)', label: 'A' };
  } else if (score >= 75) {
    return { textColor: '#4ade80', bgColor: 'rgba(34,197,94,.15)', label: 'B' };
  } else if (score >= 60) {
    return { textColor: 'var(--amber,#f59e0b)', bgColor: 'rgba(245,158,11,.12)', label: 'C' };
  } else if (score >= 40) {
    return { textColor: 'var(--amber,#f59e0b)', bgColor: 'rgba(245,158,11,.12)', label: 'D' };
  } else {
    return { textColor: 'var(--danger,#ef4444)', bgColor: 'rgba(239,68,68,.15)', label: 'F' };
  }
}

/**
 * qualityBreakdownTooltip(q)
 * @param {{ score: number, components: object }} q — result of computeMeterQualityScore
 * @returns {string}
 */
function qualityBreakdownTooltip(q) {
  var c = q.components;
  return (
    'History ' +
    c.dataMonths.rawValue +
    ' months · R² ' +
    (c.baselineR2.r2Val != null ? c.baselineR2.r2Val.toFixed(2) : 'n/a') +
    ' · Gaps ' +
    c.gaps.rawValue +
    ' · Fields ' +
    c.fieldCompleteness.rawValue +
    ' · Flags ' +
    c.flags.rawValue
  );
}
