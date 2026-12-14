// app/report-savings-steps.js - the savings section of the Service Proposal (Matt 2026-12-14, backlog 58472441: "show the monthly baseline data, the estimated hvac
// monthly values and then the monthly savings"; "I do not want the savings calculation steps in the service proposal"). The section is tables only, no text:
//   Estimated Savings      one row for each option with a saving: price, savings per year, payback, share of the 2025 utility cost; the optional room CO2 sensors
//   Savings by Measure (each alone)  the savings per year of each measure for each option, the overlap row (counted once) and the total
//   Monthly Savings        one table for each option: the baseline of the libraries of the option by month (kWh, therms, cost), the HVAC load estimate by month
//                          (kWh, therms), the saving by month (kWh, therms, dollars, share of the cost); the year row
//   Savings by Library     the 2025 utility cost, the savings per year and the share of the cost of each library, for each option
// This file COMPUTES NOTHING. Every number is read from its owner (single source of truth):
//   _pricingOptionSavingsEstimate (app/pricing-estimator.js)   summaryData.option[tier]: the total (price, kWh, therms, dollars, payback) and the libraries of the option
//   svMonthlyEstimatedSavings (app/energy-savings.js, psMonthlyTable)   the use, the cost and the saving of each library by month (after the overlap rule)
//   svMonthlyHvacLoad (app/energy-savings.js; est.hvac of _pricingOptionSavingsEstimate)   the HVAC load of the same libraries by month, split with the weights of the monthly savings
//   _fmtUSD (lib/formatting.js) the one dollar formatter; _rptShownRows (lib/formatting.js) the one rule for the rows of a column that has a total row
// ONE value only, the Estimated one (internal key 'likely'): no Low, Likely or High anywhere. The savings box (_rptProposalShowSavings) is the one gate: the caller asks it.
// Pagination: the table tokens and the page builder of the proposal (_rptA36WorkTableToken, _rptA36PagesFromTokens).

var RPT_SAV_OPTION_NAMES = { recommended: 'Recommended', compliance: 'Compliance', 'full-scope': 'Full Scope' };
var RPT_SAV_OPTION_ORDER = ['recommended', 'compliance', 'full-scope'];
var RPT_SAV_MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function _rptSavSum(a) {
  return a.reduce(function (x, y) { return x + y; }, 0);
}
// Whole numbers with the thousands separator ("-0" never prints).
function _rptSavInt(v) {
  var r = Math.round(v);
  return (r === 0 ? 0 : r).toLocaleString('en-US');
}
// The rows of a column that has a total: apportioned to the rounded total (_rptShownRows) so the printed rows add up to the printed total.
// values may hold null (no value: a dash); the others are apportioned. Returns { cells (whole numbers), total }.
function _rptSavColumn(values, total) {
  var idx = [];
  var vals = [];
  values.forEach(function (v, i) {
    if (v !== null && v !== undefined) {
      idx.push(i);
      vals.push(v);
    }
  });
  var shown = _rptApportion(vals, total === undefined ? _rptSavSum(vals) : total, 0);
  var out = values.map(function () { return null; });
  idx.forEach(function (i, k) { out[i] = shown[k]; });
  return out;
}
function _rptSavPct(v) {
  return v === null || v === undefined || !isFinite(v) ? _RPT_A36_DASH : (v * 100).toFixed(1);
}

// The options of the project with a saving (the gate of _pricingOptionEstimateText), in the order of the proposal: [{ key, name, est, T (the monthly table, or null) }].
function _rptSavOptions(d, sd) {
  var out = [];
  if (!sd || !sd.option) return out;
  RPT_SAV_OPTION_ORDER.forEach(function (key) {
    var est = sd.option[key];
    if (!est || !est.items || !est.display || !(est.display.likely > 0) || !est.total || !(est.total.usd.likely > 0)) return;
    out.push({ key: key, name: RPT_SAV_OPTION_NAMES[key], est: est, T: typeof svMonthlyEstimatedSavings === 'function' ? svMonthlyEstimatedSavings(d.project.id, est) : null });
  });
  return out;
}

// The head of a table token: the heading of the table.
function _rptSavHead(title) {
  return function (label) {
    return '<div style="' + _RPT_A36_WORK_HEAD + '">' + _escHtml(title + label) + '</div>';
  };
}

// ── Estimated Savings: the options side by side ──
function _rptSavSummaryToken(d, sd, options) {
  var cost = _rptA36TierCostData(d);
  var priceOf = function (key) {
    var t = cost.tiers.filter(function (x) { return x.key === key; })[0];
    return t && !t.none ? _fmtUSD(t.total) : _RPT_A36_DASH;
  };
  var rows = options.map(function (o) {
    var c = _rptA36OptionSavingsCells(o.est);
    return _rptA36Row([o.name, priceOf(o.key), c.usd, c.years, o.T ? _rptSavPct(o.T.annual.share) : _RPT_A36_DASH], { right: [1, 2, 3, 4], boldFirst: true });
  });
  var co2 = sd && sd.optionalCo2 ? sd.optionalCo2.recommended : null;
  var c2 = co2 && co2.seqQty > 0 && co2.estimate ? _rptA36OptionSavingsCells(co2.estimate) : null;
  if (c2) rows.push(_rptA36Row(['Optional CO2 sensors (Recommended)', _fmtUSD(co2.price), c2.usd, c2.years, _RPT_A36_DASH], { right: [1, 2, 3, 4], boldFirst: true }));
  return _rptA36WorkTableToken(_rptSavHead('Estimated Savings'), [28, 16, 17, 15, 24], ['Option', 'Price ($)', 'Savings ($/yr)', 'Payback (years)', 'Share of 2025 utility cost (%)'], rows);
}

// ── Savings by Measure ──
function _rptSavMeasureToken(options) {
  var withT = options.filter(function (o) { return !!o.T; });
  if (!withT.length) return null;
  var labels = [];
  var byOption = withT.map(function (o) {
    var map = {};
    o.T.measures.forEach(function (m) {
      var name = _rptA36MeasureShortName(m.label);
      map[name] = (map[name] || 0) + m.total;
      if (labels.indexOf(name) < 0) labels.push(name);
    });
    return map;
  });
  var best = function (name) {
    return Math.max.apply(null, byOption.map(function (m) { return m[name] || 0; }));
  };
  labels.sort(function (a, b) { return best(b) - best(a) || (a < b ? -1 : 1); });
  var overlap = withT.map(function (o) { return _rptSavSum(o.T.overlap); });
  var showOverlap = overlap.some(function (v) { return Math.abs(v) >= 0.5; });
  // one column of whole dollars for each option: the measures, the overlap, then the total (the printed rows add up to the printed total)
  var columns = withT.map(function (o, i) {
    var values = labels.map(function (name) { return byOption[i][name] === undefined ? null : byOption[i][name]; });
    if (showOverlap) values.push(overlap[i]);
    return _rptSavColumn(values, o.T.annual.total);
  });
  var rows = labels.map(function (name, r) {
    return _rptA36Row([name].concat(withT.map(function (o, i) { return columns[i][r] === null ? _RPT_A36_DASH : _fmtUSD(columns[i][r]); })), { right: withT.map(function (o, i) { return i + 1; }) });
  });
  if (showOverlap) rows.push(_rptA36Row(['Overlap (counted once)'].concat(withT.map(function (o, i) { return _fmtUSD(columns[i][labels.length]); })), { right: withT.map(function (o, i) { return i + 1; }) }));
  rows.push(_rptA36Row(['Total'].concat(withT.map(function (o) { return _fmtUSD(o.T.annual.total); })), { right: withT.map(function (o, i) { return i + 1; }), bold: true }));
  var widths = withT.length === 1 ? [64, 36] : [52, 24, 24];
  return _rptA36WorkTableToken(_rptSavHead('Savings by Measure (each alone)'), widths, ['Measure'].concat(withT.map(function (o) { return o.name + ' ($/yr)'; })), rows);
}

// ── Monthly Savings of one option ──
// Baseline = the use and the cost of the libraries of the option in each month of the bill year (the monthly table of the option: T.buildings useKwh12, useTherms12, cost12);
// a library with no gas meter has no gas baseline (T.buildings.thermsFrom holds the gas months of the other libraries for the saving split only).
// HVAC = the HVAC Load Estimate of the same libraries by month (svMonthlyHvacLoad). Saved = the saving after the overlap rule (T.buildings kwh12, therms12, usd12).
function _rptSavMonthlyToken(o, projId) {
  var T = o.T;
  if (!T) return null;
  var hvac = typeof svMonthlyHvacLoad === 'function' ? svMonthlyHvacLoad(o.est, T) : null;
  var months = RPT_SAV_MONTH_SHORT.map(function (m, i) { return i; });
  var sumBy = function (pick) {
    var out = new Array(12).fill(0);
    T.buildings.forEach(function (b) {
      var a = pick(b);
      if (a) months.forEach(function (i) { out[i] += a[i]; });
    });
    return out;
  };
  var baseKwh = sumBy(function (b) { return b.useKwh12; });
  var baseTherms = sumBy(function (b) { return b.thermsFrom ? null : b.useTherms12; });
  var baseCost = T.cost;
  var savedKwh = sumBy(function (b) { return b.kwh12; });
  var savedTherms = sumBy(function (b) { return b.therms12; });
  var savedUsd = T.total;
  var cols = [baseKwh, baseTherms, baseCost, hvac ? hvac.kwh12 : null, hvac ? hvac.therms12 : null, savedKwh, savedTherms, savedUsd].map(function (a) {
    return a ? _rptSavColumn(a, _rptSavSum(a)) : null;
  });
  var money = [2, 7];
  var cell = function (c, i, col) {
    if (!col) return _RPT_A36_DASH;
    return money.indexOf(c) >= 0 ? _fmtUSD(col[i]) : _rptSavInt(col[i]);
  };
  var rows = months.map(function (i) {
    var cells = [RPT_SAV_MONTH_SHORT[i]].concat(cols.map(function (col, c) { return cell(c, i, col); }));
    cells.push(_rptSavPct(T.share[i]));
    return _rptA36Row(cells, { right: [1, 2, 3, 4, 5, 6, 7, 8, 9] });
  });
  var yearCells = ['Year'].concat(cols.map(function (col, c) {
    if (!col) return _RPT_A36_DASH;
    var total = _rptSavSum(col);
    return money.indexOf(c) >= 0 ? _fmtUSD(total) : _rptSavInt(total);
  }));
  yearCells.push(_rptSavPct(T.annual.share));
  rows.push(_rptA36Row(yearCells, { right: [1, 2, 3, 4, 5, 6, 7, 8, 9], bold: true }));
  var heads = ['Month', 'Baseline kWh', 'Baseline therms', 'Baseline cost ($)', 'HVAC kWh (est.)', 'HVAC therms (est.)', 'Saved kWh', 'Saved therms', 'Savings ($)', 'Savings (%)'];
  var token = _rptA36WorkTableToken(_rptSavHead('Monthly Savings: ' + o.name), [7, 11, 10, 11, 11, 12, 10, 9, 10, 9], heads, rows);
  token.compact = true;
  token.keep = true; // a monthly table does not split across two pages when it fits one
  return token;
}

// ── Savings by Library ──
function _rptSavLibraryToken(options) {
  var withT = options.filter(function (o) { return !!o.T; });
  if (!withT.length) return null;
  var names = [];
  var nameOf = function (b) { return rptBuildingDisplayName(b.building); };
  withT.forEach(function (o) {
    o.T.buildings.forEach(function (b) {
      if (names.indexOf(nameOf(b)) < 0) names.push(nameOf(b));
    });
  });
  names.sort();
  var cols = [];
  withT.forEach(function (o) {
    var find = function (name) { return o.T.buildings.filter(function (b) { return nameOf(b) === name; })[0] || null; };
    var cost = names.map(function (n) { var b = find(n); return b ? _rptSavSum(b.cost12) : null; });
    var usd = names.map(function (n) { var b = find(n); return b ? b.total : null; });
    cols.push({ cost: _rptSavColumn(cost, o.T.annual.cost), usd: _rptSavColumn(usd, o.T.annual.total), rawCost: cost, rawUsd: usd, o: o });
  });
  var rightCols = [];
  for (var k = 1; k <= withT.length * 3; k++) rightCols.push(k);
  var rows = names.map(function (n, r) {
    var cells = [n];
    cols.forEach(function (c) {
      cells.push(c.cost[r] === null ? _RPT_A36_DASH : _fmtUSD(c.cost[r]), c.usd[r] === null ? _RPT_A36_DASH : _fmtUSD(c.usd[r]), c.rawCost[r] > 0 ? _rptSavPct(c.rawUsd[r] / c.rawCost[r]) : _RPT_A36_DASH);
    });
    return _rptA36Row(cells, { right: rightCols });
  });
  var total = ['Total'];
  cols.forEach(function (c) {
    total.push(_fmtUSD(c.o.T.annual.cost), _fmtUSD(c.o.T.annual.total), _rptSavPct(c.o.T.annual.share));
  });
  rows.push(_rptA36Row(total, { right: rightCols, bold: true }));
  var heads = ['Library'];
  var groups = [{ text: 'Library', alone: true }];
  var widths = [withT.length === 1 ? 37 : 26];
  withT.forEach(function (o) {
    heads.push('Utility cost ($)', 'Savings ($/yr)', 'Share (%)');
    groups.push({ text: o.name, span: 3 });
    var w = withT.length === 1 ? 21 : 12.3;
    widths.push(w, w, w);
  });
  var token = _rptA36WorkTableToken(_rptSavHead('Savings by Library'), widths, heads, rows, groups);
  token.keep = true;
  return token;
}

// ── The pages ──
// rptPagesProposalSavings(startN, d, closingBlocks) -> an array of page strings (rptPage), or [] when the project has no savings estimate. The caller gates on _rptProposalShowSavings;
// d._a36ShowMonthly (the Monthly Estimated Savings box) switches the monthly tables.
function rptPagesProposalSavings(startN, d, closingBlocks) {
  var sd = typeof _rptA36ProposalSummaryData === 'function' ? _rptA36ProposalSummaryData(d) : null;
  var options = _rptSavOptions(d, sd);
  if (!options.length) return [];
  var tokens = [_rptSavSummaryToken(d, sd, options), _rptSavMeasureToken(options)];
  if (d._a36ShowMonthly !== false) {
    options.forEach(function (o) {
      tokens.push(_rptSavMonthlyToken(o, d.project.id));
    });
  }
  tokens.push(_rptSavLibraryToken(options));
  return _rptA36PagesFromTokens(startN, d, tokens.filter(Boolean), closingBlocks || [], 'Estimated Savings');
}
