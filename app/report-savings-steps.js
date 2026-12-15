// app/report-savings-steps.js - the savings section of the Service Proposal (Matt 2026-12-14, backlog 58472441: "show the monthly baseline data, the estimated hvac
// monthly values and then the monthly savings"; "I do not want the savings calculation steps in the service proposal"). The section is tables only, no text:
//   Savings by Measure  the savings per year of each measure for each option, the overlap row (counted once) and the total
//   Monthly Savings        one table for each option: the ONE baseline of the proposal by month (the 2025 use and cost of every library with utility data: kWh, therms, cost),
//                          the HVAC load estimate by month (kWh, therms) of the same libraries, then the saving of the option by month (kWh, therms, dollars, share of the cost); the year row
//   Savings by Library     the 2025 utility cost of every library with utility data, then the savings per year and the share of the cost of each library, for each option
// The baseline is the same in every table: all libraries with utility data (sd.baseline), whatever option they are in. Only the savings differ by option.
// This file COMPUTES NOTHING but the share of a saving in the cost (_rptSavShare, the one place). Every number is read from its owner (single source of truth):
//   _pricingOptionSavingsEstimate (app/pricing-estimator.js)   summaryData.option[tier]: the total (price, kWh, therms, dollars, payback) and the libraries of the option
//   _pricingProposalBaseline (app/pricing-estimator.js)        summaryData.baseline: the 2025 use, cost and HVAC load of every library with utility data (buildingAnnualMonths)
//   svMonthlyEstimatedSavings (app/energy-savings.js, psMonthlyTable)   the saving of each library by month (after the overlap rule)
//   svMonthlyHvacLoad (app/energy-savings.js)   the HVAC load of the libraries by month, split with the weights of the monthly savings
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
// The shares of a combined saving (Manager 2026-12-14): each value is the saving of a part ALONE; the combined total is the owner's (the overlap is already in it). Returns whole numbers,
// one for each value (null stays null), that add up to the rounded total: total x part alone / sum of the parts alone, apportioned (_rptSavColumn). The ONE allocation of the proposal
// (Savings by Measure and the Order of Work): display only, no new saving.
function _rptSavShares(valuesAlone, total) {
  var aloneSum = _rptSavSum(valuesAlone.map(function (v) { return v || 0; }));
  return _rptSavColumn(valuesAlone.map(function (v) { return v === null || v === undefined || !aloneSum ? v : (total * v) / aloneSum; }), total);
}
function _rptSavPct(v) {
  return v === null || v === undefined || !isFinite(v) ? _RPT_A36_DASH : (v * 100).toFixed(1);
}

// The share of a saving in the utility cost it is taken from (a fraction), or null with no cost. The ONE place of this ratio in the section.
function _rptSavShare(saving, cost) {
  return cost > 0 ? saving / cost : null;
}

// The calendar year of the baseline (' 2025') when every library's bill year is one calendar year, else ''. Read from the label of buildingAnnualMonths.
function _rptSavYearWord(baseline) {
  var years = [];
  ((baseline && baseline.libraries) || []).forEach(function (lib) {
    if (years.indexOf(lib.label) < 0) years.push(lib.label);
  });
  return years.length === 1 && /^\d{4}$/.test(years[0]) ? ' ' + years[0] : '';
}

// The options of the project with a saving (the gate of _pricingOptionEstimateText), in the order of the proposal: [{ key, name, est, T (the monthly table, or null) }].
function _rptSavOptions(d, sd) {
  if (d && d._a36SavOptions) return d._a36SavOptions; // the options are read once for the proposal: the savings tables and the itemized tables take the same ones
  var out = [];
  if (!sd || !sd.option) return out;
  RPT_SAV_OPTION_ORDER.forEach(function (key) {
    var est = sd.option[key];
    if (!est || !est.items || !est.display || !(est.display.likely > 0) || !est.total || !(est.total.usd.likely > 0)) return;
    out.push({ key: key, name: RPT_SAV_OPTION_NAMES[key], est: est, T: typeof svMonthlyEstimatedSavings === 'function' ? svMonthlyEstimatedSavings(d.project.id, est) : null });
  });
  if (d) d._a36SavOptions = out;
  return out;
}

// The head of a table token: the heading of the table.
function _rptSavHead(title) {
  return function (label) {
    return '<div style="' + _RPT_A36_WORK_HEAD + '">' + _escHtml(title + label) + '</div>';
  };
}

// ── The one value of each measure ──
// The ONE value of each measure in each option (whole dollars that add up to the rounded option total): { labels (the measure names, largest first), columns (one array for each option
// of withT, in the order of the labels; null = the option has no value for the measure) }. The Savings by Measure table prints it; the Itemized tables and the Order of Work read it
// through _rptSavLineValues, so one measure shows one value in every table of the proposal (Manager 2026-12-15).
function _rptSavMeasureColumns(withT) {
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
  // Each measure row shows its share of the combined saving (Manager 2026-12-14, no "Overlap between measures" row): combined total x the measure alone / the sum of the measures alone.
  // The shares are apportioned to the rounded total (_rptSavColumn), so the printed rows add up to the printed total. No new saving is computed: the combined total is the owner's (T.annual.total).
  var columns = withT.map(function (o, i) {
    return _rptSavShares(labels.map(function (name) { return byOption[i][name] === undefined ? null : byOption[i][name]; }), o.T.annual.total);
  });
  // Full Scope holds every smaller option (Manager 2026-12-14, 2026-12-15): a measure of Full Scope shows at least the largest value that the measure has in Recommended or in
  // Compliance (its base), and the rest of the Full Scope saving (Full Scope total - the sum of the bases) is shared by what Full Scope adds to each measure (the Full Scope value alone
  // - the largest value alone of the smaller options). So no measure saves less in Full Scope than in a smaller option, and the column adds up to the owner's total. Display only.
  // When the bases add up to more than the Full Scope total, the rule does not apply (the column stays as the share rule above made it).
  var keysOf = withT.map(function (o) { return o.key; });
  var recI = keysOf.indexOf('recommended');
  var fullI = keysOf.indexOf('full-scope');
  var smallerI = [recI, keysOf.indexOf('compliance')].filter(function (i) { return i >= 0; });
  if (fullI >= 0 && smallerI.length) {
    var baseOf = labels.map(function (name, r) {
      var hit = null;
      smallerI.forEach(function (i) { if (columns[i][r] !== null) hit = Math.max(hit === null ? 0 : hit, columns[i][r]); });
      return hit;
    });
    var rest = Math.round(withT[fullI].T.annual.total) - _rptSavSum(baseOf.map(function (v) { return v || 0; }));
    var added = labels.map(function (name) {
      var full = byOption[fullI][name];
      if (full === undefined) return null;
      var smaller = 0;
      smallerI.forEach(function (i) { smaller = Math.max(smaller, byOption[i][name] || 0); });
      return Math.max(0, full - smaller);
    });
    if (rest >= 0 && _rptSavSum(added.map(function (v) { return v || 0; })) > 0) {
      var restShares = _rptSavShares(added, rest);
      columns[fullI] = labels.map(function (name, r) {
        // a measure of a smaller option is part of Full Scope: it keeps its base even when the Full Scope estimate does not list it, so the column adds up
        return byOption[fullI][name] === undefined && baseOf[r] === null ? null : (baseOf[r] || 0) + (restShares[r] || 0);
      });
    } else if (rest < 0) {
      columns[fullI].negativeRest = rest; // reported by the caller of a test; the column keeps the share rule
    }
  }
  return { labels: labels, columns: columns };
}

// The ONE saving of each cost line of an option (Manager 2026-12-15): the value of the measure of the Savings by Measure table (_rptSavMeasureColumns), shared among the lines that hold the
// measure by what each line saves alone (_rptSavShares). lines = the lines of _rptA36ItemizedLines (each with its rows). Returns one whole-dollar value for each line (null = the line holds
// no measure with a saving), or null when the option has no estimate. The room CO2 sensors are a measure of their own: they share the line that holds the zone terminal work of their
// library, so a Full Scope "Demand control ventilation" line holds the air handler measure and the room CO2 sensors. The lines add up to the option total, so the Itemized tables, the
// Order of Work and the Savings by Measure table never show two values for one measure. No saving is computed here: only the allocation of the owner's values.
function _rptSavLineValues(d, sd, key, lines) {
  var est = sd && sd.option ? sd.option[key] : null;
  if (!est || !est.items || !est.total || !(est.total.usd.likely > 0)) return null;
  var lineOfRow = {};
  lines.forEach(function (line, i) {
    line.rows.forEach(function (r) {
      if (lineOfRow[r.id] === undefined) lineOfRow[r.id] = i;
    });
  });
  var contributions = {};
  var names = [];
  var add = function (name, lineIndex, weight) {
    if (!contributions[name]) {
      contributions[name] = [];
      names.push(name);
    }
    contributions[name].push({ line: lineIndex, weight: weight });
  };
  est.items.forEach(function (it) {
    if (it.exempt || !it.hasData || !it.rowIds || !it.rowIds.length) return;
    var at = lineOfRow[it.rowIds[0]];
    if (at !== undefined) add(_rptA36MeasureShortName(it.label || it.key || ''), at, it.usd.likely);
  });
  (est.co2 || []).forEach(function (c) {
    if (!c.hasData) return;
    var host = est.items.filter(function (it) { return it.exempt && it.key === 'vav_dcv' && it.building === c.building && it.rowIds && it.rowIds.length; })[0];
    var at = host ? lineOfRow[host.rowIds[0]] : undefined;
    if (at !== undefined) add('Room CO2 sensors', at, c.usd ? c.usd.likely : 0);
  });
  var options = _rptSavOptions(d, sd);
  var withT = options.filter(function (o) { return !!(o.T && o.T.measures && o.T.annual); });
  var optionAt = withT.map(function (o) { return o.key; }).indexOf(key);
  var valueOf = {};
  if (optionAt >= 0) {
    var measures = _rptSavMeasureColumns(withT);
    measures.labels.forEach(function (name, r) {
      var v = measures.columns[optionAt][r];
      if (v !== null && v !== undefined) valueOf[name] = v;
    });
  } else {
    // no monthly table (no bill months, so no Savings by Measure table): the measures share the lower of the sum of their items and the option total (the overlap is in the total)
    var alone = names.map(function (name) { return contributions[name].reduce(function (s, x) { return s + x.weight; }, 0); });
    _rptSavShares(alone, Math.min(_rptSavSum(alone), est.total.usd.likely)).forEach(function (v, k) { valueOf[names[k]] = v; });
  }
  var out = lines.map(function () { return null; });
  names.forEach(function (name) {
    if (valueOf[name] === undefined) return;
    var list = contributions[name];
    var weights = list.map(function (x) { return x.weight; });
    if (_rptSavSum(weights) === 0) weights = weights.map(function () { return 1; });
    _rptSavShares(weights, valueOf[name]).forEach(function (v, k) {
      out[list[k].line] = (out[list[k].line] || 0) + v;
    });
  });
  return out;
}

// The lines of an option that hold an estimate (Manager 2026-12-15): one true or false for each line, the same reading of the estimate as _rptSavLineValues (an item with energy data, or the
// room CO2 sensors of the library). A line with no estimate (a power meter, a safety sequence, a check, a device with no formula, an item with no model) is false: the Itemized tables print a
// dash for it and list it under "Other work". Returns null when the option has no estimate (no line can be told apart).
function _rptSavLineClaims(sd, key, lines) {
  var est = sd && sd.option ? sd.option[key] : null;
  if (!est || !est.items || !est.total || !(est.total.usd.likely > 0)) return null;
  var lineOfRow = {};
  lines.forEach(function (line, i) {
    line.rows.forEach(function (r) {
      if (lineOfRow[r.id] === undefined) lineOfRow[r.id] = i;
    });
  });
  var out = lines.map(function () { return false; });
  est.items.forEach(function (it) {
    if (it.exempt || !it.hasData || !it.rowIds || !it.rowIds.length) return;
    if (lineOfRow[it.rowIds[0]] !== undefined) out[lineOfRow[it.rowIds[0]]] = true;
  });
  (est.co2 || []).forEach(function (c) {
    if (!c.hasData) return;
    var host = est.items.filter(function (it) { return it.exempt && it.key === 'vav_dcv' && it.building === c.building && it.rowIds && it.rowIds.length; })[0];
    if (host && lineOfRow[host.rowIds[0]] !== undefined) out[lineOfRow[host.rowIds[0]]] = true;
  });
  return out;
}

// ── Savings by Measure ──
function _rptSavMeasureToken(options) {
  var withT = options.filter(function (o) { return !!o.T; });
  if (!withT.length) return null;
  var measures = _rptSavMeasureColumns(withT);
  var labels = measures.labels;
  var columns = measures.columns;
  var rows = labels.map(function (name, r) {
    return _rptA36Row([name].concat(withT.map(function (o, i) { return columns[i][r] === null ? _RPT_A36_DASH : _fmtUSD(columns[i][r]); })), { right: withT.map(function (o, i) { return i + 1; }) });
  });
  rows.push(_rptA36Row(['Total'].concat(withT.map(function (o) { return _fmtUSD(o.T.annual.total); })), { right: withT.map(function (o, i) { return i + 1; }), bold: true }));
  var widths = withT.length === 1 ? [64, 36] : withT.length === 2 ? [52, 24, 24] : [40, 20, 20, 20];
  // the option names sit under one group header "Estimated savings ($/yr)" (the same header of every savings column of the proposal, _RPT_A36_HEAD_SAVINGS)
  var token = _rptA36WorkTableToken(_rptSavHead('Savings by Measure'), widths, ['Measure'].concat(withT.map(function (o) { return o.name; })), rows, [{ text: 'Measure', alone: true }, { text: _RPT_A36_HEAD_SAVINGS, span: withT.length }]);
  token.keep = true;
  token.compact = true;
  return token;
}

// ── Monthly Savings of one option ──
// Baseline = the ONE baseline of the proposal: the use and the cost of ALL libraries with utility data in each month of the bill year (sd.baseline); the same rows in every option.
// HVAC = the HVAC Load Estimate of the same libraries by month (svMonthlyHvacLoad). Saved = the saving of the option after the overlap rule (T.buildings kwh12, therms12, usd12, T.total).
function _rptSavMonthlyToken(o, baseline) {
  var T = o.T;
  if (!T || !baseline || !baseline.libraries.length) return null;
  var yearWord = _rptSavYearWord(baseline);
  var libs = baseline.libraries;
  var hvacOf = {};
  libs.forEach(function (lib) { if (lib.hvac) hvacOf[lib.building] = lib.hvac; });
  var hvac = typeof svMonthlyHvacLoad === 'function' ? svMonthlyHvacLoad(hvacOf, libs.map(function (lib) { return lib.building; })) : null;
  var months = RPT_SAV_MONTH_SHORT.map(function (m, i) { return i; });
  var sumBy = function (list, pick) {
    var out = new Array(12).fill(0);
    list.forEach(function (item) {
      var a = pick(item);
      if (a) months.forEach(function (i) { out[i] += a[i]; });
    });
    return out;
  };
  var baseKwh = sumBy(libs, function (lib) { return lib.kwh; });
  var baseTherms = sumBy(libs, function (lib) { return lib.therms; });
  var baseCost = sumBy(libs, function (lib) { return lib.cost; });
  var savedKwh = sumBy(T.buildings, function (b) { return b.kwh12; });
  var savedTherms = sumBy(T.buildings, function (b) { return b.therms12; });
  var savedUsd = T.total;
  var cols = [baseKwh, baseTherms, baseCost, hvac ? hvac.kwh12 : null, hvac ? hvac.therms12 : null, savedKwh, savedTherms, savedUsd].map(function (a) {
    return a ? _rptSavColumn(a, _rptSavSum(a)) : null;
  });
  var money = [2, 7];
  var format = function (c, v) {
    return money.indexOf(c) >= 0 ? _fmtUSD(v) : _rptSavInt(v);
  };
  // Transposed (Manager 2026-12-14): the months are the columns (January to December, then the year), the rows are the values in three blocks: the baseline, the HVAC estimate and the saving.
  // The order of the rows keeps the order of the columns of the old table: cols[0..7].
  var blocks = [
    { title: 'Baseline' + yearWord, rows: [['kWh', 0], ['Therms', 1], ['Cost ($)', 2]] },
    { title: 'HVAC estimate', rows: [['kWh', 3], ['Therms', 4]] },
    { title: 'Saving', rows: [['kWh saved', 5], ['Therms saved', 6], ['Estimated savings ($)', 7]] },
  ];
  var rightCols = [];
  for (var k = 1; k <= 13; k++) rightCols.push(k);
  var rows = [];
  blocks.forEach(function (block) {
    rows.push(_rptA36SubRow(block.title, 14));
    block.rows.forEach(function (r) {
      var col = cols[r[1]];
      var cells = [r[0]].concat(months.map(function (i) { return col ? format(r[1], col[i]) : _RPT_A36_DASH; }));
      cells.push(col ? format(r[1], _rptSavSum(col)) : _RPT_A36_DASH);
      rows.push(_rptA36Row(cells, { right: rightCols }));
    });
  });
  var pctCells = ['Estimated savings (%)'].concat(months.map(function (i) { return _rptSavPct(_rptSavShare(savedUsd[i], baseCost[i])); }));
  pctCells.push(_rptSavPct(_rptSavShare(_rptSavSum(savedUsd), _rptSavSum(baseCost))));
  rows.push(_rptA36Row(pctCells, { right: rightCols }));
  var heads = ['Month'].concat(RPT_SAV_MONTH_SHORT).concat(['Year']);
  var token = _rptA36WorkTableToken(_rptSavHead('Monthly Savings: ' + o.name), [12.6].concat(months.map(function () { return 6.5; })).concat([9.4]), heads, rows);
  token.heavyCols = [13]; // the year is set apart from the months
  token.dense = true; // 14 columns: the 9 pt floor of the dense tables (RPT_MULTIPAGE_TABLE_MIN_PX)
  token.compact = true;
  token.keep = true; // a monthly table does not split across two pages when it fits one
  return token;
}

// ── Savings by Library ──
// The saving of each library of one option, in the order of libs (the libraries of the baseline): { raw (the owner's value of the library, null for no work), usd (whole dollars that add up to the
// rounded option total, _rptSavColumn) }. A library with priced work in the option but no estimated saving shows $0; a library with no work in the option shows null (a dash).
// The ONE value of the saving of a library: the Savings by Library table and the library subtotals of the Itemized tables both read it.
function _rptSavLibraryColumn(d, o, libs) {
  var worked = {};
  _rptA36TierRowsOn(d, o.key).forEach(function (r) { worked[r.building] = true; });
  var raw = libs.map(function (lib) {
    var b = o.T.buildings.filter(function (x) { return x.building === lib.building; })[0];
    return b ? b.total : worked[lib.building] ? 0 : null;
  });
  return { raw: raw, usd: _rptSavColumn(raw, o.T.annual.total) };
}

// One row for every library with utility data (the baseline). The utility cost is the same in every option; a library with work in an option and no estimated saving shows $0, a library with no work in it a dash.
function _rptSavLibraryToken(options, baseline, d) {
  var withT = options.filter(function (o) { return !!o.T; });
  if (!withT.length || !baseline || !baseline.libraries.length) return null;
  var libs = baseline.libraries.slice().sort(function (x, y) {
    var nx = rptBuildingDisplayName(x.building);
    var ny = rptBuildingDisplayName(y.building);
    return nx < ny ? -1 : nx > ny ? 1 : 0;
  });
  var costs = libs.map(function (lib) { return _rptSavSum(lib.cost); });
  var costColumn = _rptSavColumn(costs, _rptSavSum(costs));
  var cols = withT.map(function (o) {
    var column = _rptSavLibraryColumn(d, o, libs);
    return { usd: column.usd, raw: column.raw, o: o };
  });
  var rightCols = [];
  for (var k = 1; k <= 1 + withT.length * 2; k++) rightCols.push(k);
  var rows = libs.map(function (lib, r) {
    var cells = [rptBuildingDisplayName(lib.building), _fmtUSD(costColumn[r])];
    cols.forEach(function (c) {
      var noSaving = c.usd[r] === null || c.usd[r] === 0 || c.raw[r] === null; // work with no saving, or no work: a dash in both columns, never $0 or 0.0 (Manager 2026-12-15)
      cells.push(noSaving ? _RPT_A36_DASH : _fmtUSD(c.usd[r]), noSaving ? _RPT_A36_DASH : _rptSavPct(_rptSavShare(c.raw[r], costs[r])));
    });
    return _rptA36Row(cells, { right: rightCols });
  });
  var total = ['Total', _fmtUSD(_rptSavSum(costs))];
  cols.forEach(function (c) {
    total.push(_fmtUSD(c.o.T.annual.total), _rptSavPct(_rptSavShare(c.o.T.annual.total, _rptSavSum(costs))));
  });
  rows.push(_rptA36Row(total, { right: rightCols, bold: true }));
  var costHead = 'Utility cost' + _rptSavYearWord(baseline) + ' ($)';
  var heads = ['Library', costHead];
  var groups = [{ text: 'Library', alone: true }, { text: costHead, alone: true }];
  var widths = withT.length === 1 ? [40, 20, 22, 18] : [25, 11].concat(withT.map(function () { return [12.7, 8.7]; }).reduce(function (x, y) { return x.concat(y); }, []));
  withT.forEach(function (o) {
    heads.push(_RPT_A36_HEAD_SAVINGS, 'Savings (%)');
    groups.push({ text: o.name, span: 2 });
  });
  var token = _rptA36WorkTableToken(_rptSavHead('Savings by Library'), widths, heads, rows, groups);
  token.keep = true;
  token.compact = true;
  return token;
}

// ── The pages ──
// rptPagesProposalSavings(startN, d, closingBlocks) -> an array of page strings (rptPage), or [] when the project has no savings estimate. The caller gates on _rptProposalShowSavings;
// d._a36ShowMonthly (the Monthly Estimated Savings box) switches the monthly tables.
function rptPagesProposalSavings(startN, d, closingBlocks) {
  var parts = rptProposalSavingsTokens(d);
  var tokens = [parts.measure].concat(parts.monthly, [parts.library]).filter(Boolean);
  if (!tokens.length) return [];
  return _rptA36PagesFromTokens(startN, d, tokens, closingBlocks || [], 'Estimated Savings');
}

// The tables of the savings section, apart, for the page order of the Service Proposal: { measure, monthly: [one for each option], library } (a part is null/empty when the project has
// no savings estimate). Savings by Measure and Savings by Library sit with the scope tables; the monthly tables close the proposal.
function rptProposalSavingsTokens(d) {
  var sd = typeof _rptA36ProposalSummaryData === 'function' ? _rptA36ProposalSummaryData(d) : null;
  var options = _rptSavOptions(d, sd);
  var out = { measure: null, monthly: [], library: null };
  if (!options.length) return out;
  out.measure = _rptSavMeasureToken(options);
  if (d._a36ShowMonthly !== false) {
    options.forEach(function (o) {
      out.monthly.push(_rptSavMonthlyToken(o, sd.baseline));
    });
  }
  out.monthly = out.monthly.filter(Boolean);
  out.library = _rptSavLibraryToken(options, sd.baseline, d);
  return out;
}
