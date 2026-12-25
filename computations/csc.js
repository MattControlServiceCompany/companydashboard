// computations/csc.js — CSC compensation (canonical source)
// Pure functions with no closure dependencies.

// getProjectContract — THE keeper for a project's contract type and CSC share (WP-29).
// Types: 'sharedSavings' (profit sharing, CSC gets a % of savings), 'fixedProject' (one-time fixed
// cost, no CSC share), 'none' (no contract). The one % is Project Settings cscCompensation.
// An unset type is no contract (no fallback from the %). cscPct is a number only for sharedSavings with a valid % (>0, <=100).
// needsPct = no valid % on sharedSavings (warn, block). hasContract = type set and not 'none' (SA# plays no part).
var CONTRACT_TYPE_LABELS = {
  sharedSavings: 'Shared savings (CSC share)',
  fixedProject: 'Fixed project (no shared savings)',
  none: 'No contract',
};
function getProjectContract(p) {
  p = p || {};
  var pct = parseFloat(p.cscCompensation);
  var validPct = isFinite(pct) && pct > 0 && pct <= 100;
  var type = p.contractType && CONTRACT_TYPE_LABELS[p.contractType] ? p.contractType : null;
  var shared = type === 'sharedSavings';
  return {
    type: type,
    cscPct: shared && validPct ? pct : null,
    clientPct: shared && validPct ? 100 - pct : null,
    needsPct: shared && !validPct,
    hasContract: !!type && type !== 'none', // contract type decides; the SA# plays no part (Matt, 2026-11-03)
  };
}

function computeCscSplit(savings, cscCompensation, mode, fixedAmount, nMonths) {
  mode = mode || 'pct';
  var cscPct = (parseFloat(cscCompensation) || 0) / 100;
  var csc, client;
  savings = floorQuarterSavings(savings); // computations/savings.js: no share of a negative quarter, to either side
  if (savings <= 0) {
    csc = 0;
    client = 0;
  } else if (mode === 'pct') {
    csc = savings * cscPct;
    client = savings - csc;
  } else {
    csc = (fixedAmount || 0) * (nMonths || 1);
    client = savings - csc;
  }
  return { csc: csc, client: client, cscPct: cscPct, clientPct: 1 - cscPct };
}

// wholeDollarShares(csc, client, savings) - the two shares in whole dollars, so that CSC share + client share = the rounded savings
// (_rptApportion, lib/formatting.js: the one rounding rule for amounts that must add to a total). Shares that are not the two parts of
// the savings (their exact sum differs) are each rounded.
function wholeDollarShares(csc, client, savings) {
  if (Math.abs(csc + client - savings) > 0.005) return { csc: Math.round(csc), client: Math.round(client) };
  var shares = _rptApportion([csc, client], savings);
  return { csc: shares[0], client: shares[1] };
}

// computeMultiYearCscTotals — escalation-aware multi-year total for the contract's
// annual savings target, split into CSC/client shares. Sums each contract year's
// annualTarget compounded at `escalationPct`/yr (yearN = annualTarget * (1+esc/100)^(yr-1)),
// then applies cscPct/clientPct to each year before summing. This is the SAME math
// rptPageContractProjection's "Multi-Year Projection" table has always used
// (~report-engine.js line 4432); rptPageFinancial's "CSC Compensation" 3-Year Total used
// to just do annSavings * contractYrs with no escalation, so the two tables in the same
// report disagreed. Both now call this one function so they can't drift apart again.
// Returns per-year rows too, in case a caller wants the breakdown (contract projection
// table does).
function computeMultiYearCscTotals(annualTarget, escalationPct, contractYears, cscPct, clientPct) {
  annualTarget = annualTarget || 0;
  escalationPct = escalationPct || 0;
  contractYears = contractYears || 0;
  cscPct = cscPct || 0;
  clientPct = clientPct || 0;
  var years = [];
  var totalSavings = 0,
    totalCsc = 0,
    totalClient = 0;
  for (var yr = 1; yr <= contractYears; yr++) {
    var yearSavings = annualTarget * Math.pow(1 + escalationPct / 100, yr - 1);
    var yearCsc = (yearSavings * cscPct) / 100;
    var yearClient = (yearSavings * clientPct) / 100;
    years.push({ year: yr, savings: yearSavings, csc: yearCsc, client: yearClient });
    totalSavings += yearSavings;
    totalCsc += yearCsc;
    totalClient += yearClient;
  }
  return { totalSavings: totalSavings, totalCsc: totalCsc, totalClient: totalClient, years: years };
}

// getContractTerms(p) - { years, escalation, missing } of a project. The years are the number in Project Settings, or the whole years from the
// contract start to its end. missing = the names of the terms that the project does not have (a report of a shared savings contract needs both).
function getContractTerms(p) {
  p = p || {};
  var monthNumber = function (day) {
    var parts = /^(\d{4})-(\d{2})/.exec(day || '');
    return parts ? parts[1] * 12 + +parts[2] : NaN;
  };
  var years = parseInt(p.contractYears, 10) || Math.round((monthNumber(p.end) - monthNumber(p.start)) / 12) || 0;
  var escalation = parseFloat(p.escalation);
  var missing = [];
  if (years < 1) missing.push('contract years');
  if (!isFinite(escalation)) missing.push('utility escalation');
  return { years: years < 1 ? 3 : years, escalation: isFinite(escalation) ? escalation : 0, missing: missing };
}

// contractYearOfPeriod(contractStart 'YYYY-MM-DD', contractYears, firstYm, lastYm) - the contract year (1 to contractYears) of a report
// that covers the months firstYm to lastYm. It follows the months of the report, never today's date: a report of the past must not
// change when the contract passes an anniversary. The quarterly actuals of a report cover the calendar year of its last month, so the
// year is counted at the first month of the report that is in that calendar year. 1 when the start or the months are not known.
function contractYearOfPeriod(contractStart, contractYears, firstYm, lastYm) {
  if (!contractStart || !lastYm) return 1;
  var januaryYm = lastYm.slice(0, 4) + '-01';
  var countedAt = (firstYm && firstYm > januaryYm ? firstYm : januaryYm) + '-01';
  var fullYears = parseInt(countedAt.slice(0, 4), 10) - parseInt(contractStart.slice(0, 4), 10);
  if (countedAt.slice(5) < contractStart.slice(5, 10)) fullYears--; // the anniversary of that year is still to come
  return Math.max(1, Math.min(contractYears, fullYears + 1));
}

// computeContractProjection - the ONE contract-total projection that every report page prints (Financial
// Summary "3-Year Total", Contract Projection "Total", Annualized). It is the expected value:
// a contract year before the current one = the savings billed in it (pastYearActuals); the current contract year = savings
// actually billed so far (quarterlyActuals, already floored at $0 per quarter by billableSavingsWithPresented) + the targets
// of the quarters still to come; every later year = that year's escalated target (computeMultiYearCscTotals). Each row is rounded to whole dollars and each
// total is the sum of the printed rows, so the columns foot. When no actuals are given it is the pure
// target projection. Matt 2026-10-28: "We should never show values that are higher than the expected value."
//   o = { annualTarget, escalationPct, contractYears, cscPct, clientPct, currentYear, quarter (last reported
//         quarter, 1-4), quarterlyActuals ([q1..q4] or null), quarterlyTargets ([q1..q4]),
//         pastYearActuals ([year 1, year 2, ...], one for each contract year before the current one),
//         sharesAdd (true: the two shares of a row add to its savings, wholeDollarShares; a presented report does not pass it,
//         because its printed amounts were each rounded and stay as they are) }
// Returns { years: [{ year, savings, csc, client, annual, blended, past }], totalSavings, totalCsc, totalClient,
//           targetOnly: computeMultiYearCscTotals(...) }  (annual = the year's full-year target)
function computeContractProjection(o) {
  var base = computeMultiYearCscTotals(o.annualTarget, o.escalationPct, o.contractYears, o.cscPct, o.clientPct);
  var cscPct = o.cscPct || 0;
  var clientPct = o.clientPct || 0;
  var q = o.quarter || 0;
  var acts = o.quarterlyActuals || null;
  var tgts = o.quarterlyTargets || [0, 0, 0, 0];
  var pastYears = o.pastYearActuals || [];
  var years = [];
  var totalSavings = 0,
    totalCsc = 0,
    totalClient = 0;
  base.years.forEach(function (y) {
    var blended = !!(acts && y.year === o.currentYear && q > 0);
    var savings = y.savings,
      csc = y.csc,
      client = y.client;
    var past = y.year < o.currentYear && pastYears[y.year - 1] != null;
    if (blended || past) {
      var done = past ? pastYears[y.year - 1] : 0,
        left = 0;
      for (var i = 0; blended && i < q; i++) done += acts[i] != null ? acts[i] : 0;
      for (var j = q; blended && j < 4; j++) left += tgts[j] || 0;
      savings = done + left;
      csc = (savings * cscPct) / 100;
      client = (savings * clientPct) / 100;
    }
    var shares = o.sharesAdd ? wholeDollarShares(csc, client, savings) : { csc: Math.round(csc), client: Math.round(client) };
    var row = {
      year: y.year,
      savings: Math.round(savings),
      csc: shares.csc,
      client: shares.client,
      annual: Math.round(y.savings),
      blended: blended,
      past: past,
    };
    years.push(row);
    totalSavings += row.savings;
    totalCsc += row.csc;
    totalClient += row.client;
  });
  return { years: years, totalSavings: totalSavings, totalCsc: totalCsc, totalClient: totalClient, targetOnly: base };
}
