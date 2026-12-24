// computations/cost-lines.js - the ONE place a measure's cost lines are totalled and a simple payback is computed
// (Phase 7, 2026-10-14).
//
// A measure of the Energy Savings matrix holds its cost in m.costLines (app data en_projects, savingsData.measures).
// A cost line: { id, kind, label, vendor, hours, amount, note }
//   kind 'thirdParty'  price from a third party (a contractor quote)         amount in $
//                      also quoteNumber, quoteDate, validUntil (ISO yyyy-mm-dd), lifeYears, scope (a few words);
//                      source 'solarCalculator' marks a line the Solar calculator made (an estimate, not a quote)
//   kind 'labor'       internal labor                                         hours x the shared hourly rate
//   kind 'parts'       parts bought by us                                     amount in $
//   kind 'incentive'   incentive or rebate (taken off the cost)               amount in $
// Labor has no stored rate and no stored dollar amount: the rate comes from the pricing estimator config
// (_pricingGetConfig().hourlyRate, app/pricing-estimator.js) when the cost is read.
//
// Savings are NOT computed here. The caller passes the annual savings $ of the Energy Savings matrix
// (calcMeasureDollars, app/energy-savings.js).
//
// simplePayback is the ONLY payback formula in the app: (total cost - incentive) / annual savings $ (years) and total cost / annual savings $ (yearsBeforeIncentive).
// tools/gate-single-payback.js fails on a second one.

const COST_LINE_KINDS = [
  { key: 'thirdParty', label: 'Third-party price' },
  { key: 'labor', label: 'Internal labor' },
  { key: 'parts', label: 'Parts' },
  { key: 'incentive', label: 'Incentive / rebate' },
];

// Lines a template adds with its measure. Hours stay empty: the labor model has no task for this work, so no hours are invented.
const COST_LINE_TEMPLATE_DEFAULTS = {
  fan_savings: [{ kind: 'labor', label: 'Reprogram BAS for variable speed', hours: null }],
};

function _costNum(v) {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function newCostLine(kind, fields) {
  const line = {
    id: 'cl' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    kind: kind,
    label: '',
    vendor: '',
    hours: null,
    amount: null,
    note: '',
  };
  if (kind === 'thirdParty') Object.assign(line, { quoteNumber: '', quoteDate: '', validUntil: '', lifeYears: null, scope: '' });
  return Object.assign(line, fields || {});
}

// An ISO date text yyyy-mm-dd that is a real calendar day. Anything else counts as not entered.
function _isRealIsoDate(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text == null ? '' : text).trim());
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

// What is missing on a contractor quote line (kind 'thirdParty'): a list of short sentences, in this order. An empty list = complete.
// todayIso is yyyy-mm-dd; the last valid day (validUntil = today) is still valid. A line the Solar calculator made is an estimate, not a quote.
// A line made before the quote fields existed has them empty and gets the same sentences. No money is calculated here.
function quoteLineProblems(line, todayIso) {
  if (!line || line.kind !== 'thirdParty') return [];
  if (line.source === 'solarCalculator') return ['Estimate from the Solar calculator, not a quote'];
  const problems = [];
  const text = (v) => String(v == null ? '' : v).trim();
  if (!(costLineAmount(line, 0) > 0)) problems.push('No price');
  if (!text(line.vendor)) problems.push('No contractor name');
  if (!text(line.quoteNumber)) problems.push('No quote number');
  if (!_isRealIsoDate(line.quoteDate)) problems.push('No quote date');
  if (!_isRealIsoDate(line.validUntil)) problems.push('No valid until date');
  else if (_isRealIsoDate(todayIso) && text(line.validUntil) < text(todayIso)) problems.push('Quote ended ' + text(line.validUntil));
  if (!(_costNum(line.lifeYears) > 0)) problems.push('No expected life');
  return problems;
}

function defaultCostLinesFor(templateId) {
  return (COST_LINE_TEMPLATE_DEFAULTS[templateId] || []).map(function (d) {
    return newCostLine(d.kind, d);
  });
}

// Dollars of one line. A labor line is hours x laborRate.
function costLineAmount(line, laborRate) {
  if (line.kind === 'labor') return _costNum(line.hours) * _costNum(laborRate);
  return _costNum(line.amount);
}

// Totals of one measure's lines: { thirdParty, labor, parts, gross, incentive, laborHours, lineCount }.
function measureCostTotals(m, laborRate) {
  const t = { thirdParty: 0, labor: 0, parts: 0, gross: 0, incentive: 0, laborHours: 0, lineCount: 0 };
  ((m && m.costLines) || []).forEach(function (line) {
    const amt = costLineAmount(line, laborRate);
    t.lineCount++;
    if (line.kind === 'incentive') {
      t.incentive += amt;
    } else if (t[line.kind] !== undefined) {
      t[line.kind] += amt;
      t.gross += amt;
      if (line.kind === 'labor') t.laborHours += _costNum(line.hours);
    }
  });
  return t;
}

// Add measure totals into one total (a project roll-up).
function sumCostTotals(list) {
  const t = { thirdParty: 0, labor: 0, parts: 0, gross: 0, incentive: 0, laborHours: 0, lineCount: 0 };
  list.forEach(function (x) {
    Object.keys(t).forEach(function (k) {
      t[k] += x[k];
    });
  });
  return t;
}

// THE payback. gross = total cost, incentive = rebate, annual = annual savings $ from the matrix.
// Returns { gross, incentive, net, annual, years }. years is null when there is no cost or no savings to divide by.
function simplePayback(gross, incentive, annual) {
  const g = _costNum(gross);
  const inc = _costNum(incentive);
  const a = _costNum(annual);
  const net = g - inc;
  // years = payback after incentives (net cost / annual savings); yearsBeforeIncentive = total cost / annual savings (Matt 2026-12-07: show both, so the
  // incentive is not a promise). Same one function; with no incentive the two are equal and the page shows one.
  return { gross: g, incentive: inc, net: net, annual: a, years: g > 0 && a > 0 ? Math.max(0, net) / a : null, yearsBeforeIncentive: g > 0 && a > 0 ? g / a : null };
}

// One-time DATA MOVE (2026-10-14), not a reader: a measure saved before the cost lines had two typed fields, implCost (implementation
// cost) and incentive (rebate). This moves them onto the measure as cost lines, then deletes the two old fields. A measure that already has
// cost lines keeps them (the old value is dropped with the field, as the cost lines are the newer entry). Idempotent: with the old fields
// gone, a second run changes nothing. Returns true when it changed the measure. The keys are text so no code reads the retired names.
function moveOldCostFieldsToLines(m) {
  if (!m || typeof m !== 'object') return false;
  const OLD_COST = 'implCost';
  const OLD_INCENTIVE = 'incentive';
  const hasOld = OLD_COST in m || OLD_INCENTIVE in m;
  if (!hasOld) return false;
  const cost = _costNum(m[OLD_COST]);
  const inc = _costNum(m[OLD_INCENTIVE]);
  const hasLines = Array.isArray(m.costLines) && m.costLines.length > 0;
  if (!hasLines) {
    const lines = [];
    if (cost > 0) lines.push(newCostLine('thirdParty', { label: 'Implementation cost (moved from old field)', amount: cost }));
    if (inc > 0) lines.push(newCostLine('incentive', { label: 'Incentive / rebate (moved from old field)', amount: inc }));
    if (lines.length) m.costLines = lines;
  }
  delete m[OLD_COST];
  delete m[OLD_INCENTIVE];
  return true;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    moveOldCostFieldsToLines,
    COST_LINE_KINDS,
    newCostLine,
    quoteLineProblems,
    defaultCostLinesFor,
    costLineAmount,
    measureCostTotals,
    sumCostTotals,
    simplePayback,
  };
}
