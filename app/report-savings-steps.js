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
var RPT_SAV_OPTION_ORDER = ['compliance', 'recommended', 'full-scope']; // lowest cost first (Matt 2026-12-15)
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

// The head of the second table of one appendix (the July to December half of Monthly Savings): a continuation, not a new appendix letter.
function _rptSavContHead(title) {
  return function (label) {
    return '<div style="' + _RPT_A36_WORK_HEAD + '" data-rpt-cont="1">' + _escHtml(title + (label || '')) + '</div>';
  };
}

// The head of a table token: the heading of the table.
function _rptSavHead(title) {
  return function (label) {
    return _rptA36WorkHead(title, label, 'app'); // the savings tables are supplemental: an appendix (_rptFinishPages numbers it)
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
    // The re-enabled economizer (Shawnee) is the Audit type 8, "Sequence disabled", not an Economizer (Matt 2026-12-15): the part of the Economizer measure that belongs to the items of the
    // disabled sequences (their share of the saving of the economizer items, the owner's own item values) is moved to "Sequence disabled". No saving is computed: one measure total is split by its items.
    var econItems = ((o.est && o.est.items) || []).filter(function (it) { return it.key === 'ahu_economizer' && it.usd && it.usd.likely > 0; }); // skip-ok: no estimate items: no economizer saving to split
    var econAll = econItems.reduce(function (s, it) { return s + it.usd.likely; }, 0);
    var econDisabled = econItems.filter(function (it) { return /^opp_disabledSequences/.test((it.rowIds || [])[0] || ''); }).reduce(function (s, it) { return s + it.usd.likely; }, 0); // skip-ok: no row id: the item is not a disabled-sequence item
    if (econDisabled > 0 && econAll > 0 && map['Economizer']) {
      var moved = map['Economizer'] * (econDisabled / econAll);
      map['Economizer'] -= moved;
      map['Sequence disabled'] = (map['Sequence disabled'] || 0) + moved;
      if (labels.indexOf('Sequence disabled') < 0) labels.push('Sequence disabled');
    }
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
    if (at !== undefined) add(/^opp_disabledSequences/.test(it.rowIds[0]) ? 'Sequence disabled' : _rptA36MeasureShortName(it.label || it.key || ''), at, it.usd.likely);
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
  // The second total (Manager 2026-12-15): the lines of a library add up to the saving of the library in Savings by Library (_rptSavLibraryColumn, the one value of a library), and the lines of a
  // measure still add up to the measure of Savings by Measure. The measure shares above are fitted to the library values (_rptSavFitMargins). The result is the same whole dollars in every table.
  // With no library table (no monthly table, no baseline) or a fit that does not exist, the measure shares above stay.
  var fitted = optionAt >= 0 ? _rptSavLineValuesByLibrary(d, sd, withT[optionAt], lines, names, contributions, valueOf) : null;
  return fitted || out;
}

// The line values of _rptSavLineValues fitted to both totals: each measure to its value in Savings by Measure and each library to its value in Savings by Library (_rptSavLibraryColumn).
// A line that costs energy (a negative saving of the owner, for example a setpoint change that raises the heating use) keeps its true value, rounded, and is taken out of both totals: it is never
// split over rows. Returns one whole-dollar value for each line, or null when no fit exists (a line in a library that has no value in Savings by Library, a measure with no line).
function _rptSavLineValuesByLibrary(d, sd, option, lines, names, contributions, valueOf) {
  var libs = sd && sd.baseline && sd.baseline.libraries ? sd.baseline.libraries : null;
  if (!libs || !libs.length || !option || !option.T || !option.T.buildings) return null;
  var column = _rptSavLibraryColumn(d, option, libs);
  var libOf = {};
  libs.forEach(function (lib, j) { libOf[lib.building] = j; });
  var colTargets = column.usd.map(function (v) { return v === null || v === undefined ? 0 : v; });
  var rowTargets = [];
  var cells = [];
  var cellAt = {};
  var pinned = [];
  var failed = false;
  names.forEach(function (name) {
    if (valueOf[name] === undefined) return;
    var r = rowTargets.length;
    rowTargets.push(valueOf[name]);
    var list = contributions[name];
    var positive = _rptSavSum(list.map(function (x) { return x.weight > 0 ? x.weight : 0; }));
    list.forEach(function (x) {
      var j = libOf[lines[x.line].building];
      if (j === undefined) { failed = true; return; }
      if (x.weight < 0) {
        var own = Math.round(x.weight);
        pinned.push({ line: x.line, value: own });
        rowTargets[r] -= own;
        colTargets[j] -= own;
        return;
      }
      var id = r + '|' + j;
      if (!cellAt[id]) {
        cellAt[id] = { r: r, c: j, w: 0, items: [] };
        cells.push(cellAt[id]);
      }
      cellAt[id].w += positive > 0 ? (valueOf[name] * x.weight) / positive : valueOf[name] / list.length;
      cellAt[id].items.push(x);
    });
  });
  if (failed) return null;
  var whole = _rptSavFitMargins(cells, rowTargets, colTargets);
  if (!whole) return null;
  var out = lines.map(function () { return null; });
  cells.forEach(function (cell, k) {
    var weights = cell.items.map(function (x) { return x.weight; });
    if (_rptSavSum(weights) === 0) weights = weights.map(function () { return 1; });
    _rptSavShares(weights, whole[k]).forEach(function (v, i) {
      out[cell.items[i].line] = (out[cell.items[i].line] || 0) + v;
    });
  });
  pinned.forEach(function (p) { out[p.line] = (out[p.line] || 0) + p.value; });
  return out;
}

// _rptSavFitMargins(cells, rowTargets, colTargets): whole numbers for the cells of a matrix whose row sums are the whole numbers rowTargets and whose column sums are colTargets. cells = [{ r, c, w }]
// (row, column, a start value >= 0); only these cells may hold a value. The start values are scaled row by row and column by column until both sums match (the biproportional fit: the shape of
// the start values is kept), then rounded to whole numbers with every row sum and column sum exact (a flow over the cells with a fraction). Display allocation only: no saving is computed.
// Returns an array in the order of cells, or null when no fit exists (a negative target, a target with no cell, the targets do not add up to the same total, no convergence).
function _rptSavFitMargins(cells, rowTargets, colTargets) {
  var nR = rowTargets.length;
  var nC = colTargets.length;
  var EPS = 1e-7;
  if (Math.abs(_rptSavSum(rowTargets) - _rptSavSum(colTargets)) > EPS) return null;
  var rowHas = rowTargets.map(function () { return false; });
  var colHas = colTargets.map(function () { return false; });
  cells.forEach(function (c) { rowHas[c.r] = true; colHas[c.c] = true; });
  for (var i = 0; i < nR; i++) if (rowTargets[i] < 0 || (!rowHas[i] && rowTargets[i] !== 0)) return null;
  for (var j = 0; j < nC; j++) if (colTargets[j] < 0 || (!colHas[j] && colTargets[j] !== 0)) return null;
  var x = cells.map(function (c) { return Math.max(c.w, 0) + 1e-6; }); // a cell of start value 0 can still take a share when a total needs it
  var scale = function (byRow, targets) {
    var sums = targets.map(function () { return 0; });
    cells.forEach(function (c, k) { sums[byRow ? c.r : c.c] += x[k]; });
    cells.forEach(function (c, k) {
      var at = byRow ? c.r : c.c;
      x[k] = targets[at] === 0 || sums[at] === 0 ? (targets[at] === 0 ? 0 : x[k]) : x[k] * (targets[at] / sums[at]);
    });
  };
  var gap = Infinity;
  for (var round = 0; round < 3000 && gap > EPS; round++) {
    scale(true, rowTargets);
    scale(false, colTargets);
    var rowSums = rowTargets.map(function () { return 0; });
    var colSums = colTargets.map(function () { return 0; });
    cells.forEach(function (c, k) { rowSums[c.r] += x[k]; colSums[c.c] += x[k]; });
    gap = 0;
    rowSums.forEach(function (s, r) { gap = Math.max(gap, Math.abs(s - rowTargets[r])); });
    colSums.forEach(function (s, c) { gap = Math.max(gap, Math.abs(s - colTargets[c])); });
  }
  if (gap > 1e-4) return null;
  // whole numbers: the floor of each cell, then one more for the cells with the largest fractions where a row and a column both still need one (a flow keeps every sum exact)
  var low = x.map(function (v) { return Math.floor(v + 1e-9); });
  var needRow = rowTargets.slice();
  var needCol = colTargets.slice();
  cells.forEach(function (c, k) { needRow[c.r] -= low[k]; needCol[c.c] -= low[k]; });
  var order = cells.map(function (c, k) { return k; }).filter(function (k) { return x[k] - low[k] > 1e-9; }).sort(function (a, b) { return (x[b] - low[b]) - (x[a] - low[a]) || a - b; });
  var up = cells.map(function () { return 0; });
  var rowLeft = needRow.slice();
  var colLeft = needCol.slice();
  order.forEach(function (k) {
    if (rowLeft[cells[k].r] > 0 && colLeft[cells[k].c] > 0) { up[k] = 1; rowLeft[cells[k].r]--; colLeft[cells[k].c]--; }
  });
  // augmenting paths for the rows and columns that still need one: row -> column over a free cell, column -> row back over a cell already raised
  var cellOf = {};
  order.forEach(function (k) { cellOf[cells[k].r + '|' + cells[k].c] = k; });
  var augment = function (startRow) {
    var prev = {};
    var queue = [{ side: 'r', at: startRow }];
    prev['r' + startRow] = null;
    for (var head = 0; head < queue.length; head++) {
      var node = queue[head];
      if (node.side === 'r') {
        order.forEach(function (k) {
          var c = cells[k];
          if (c.r !== node.at || up[k] || prev['c' + c.c] !== undefined) return;
          prev['c' + c.c] = { from: node, k: k };
          queue.push({ side: 'c', at: c.c });
        });
      } else {
        if (colLeft[node.at] > 0) {
          var cur = node;
          while (prev[cur.side + cur.at]) {
            var step = prev[cur.side + cur.at];
            up[step.k] = cur.side === 'c' ? 1 : 0;
            cur = step.from;
          }
          colLeft[node.at]--;
          return true;
        }
        order.forEach(function (k) {
          var c = cells[k];
          if (c.c !== node.at || !up[k] || prev['r' + c.r] !== undefined) return;
          prev['r' + c.r] = { from: node, k: k };
          queue.push({ side: 'r', at: c.r });
        });
      }
    }
    return false;
  };
  for (var r = 0; r < nR; r++) {
    while (rowLeft[r] > 0) {
      if (!augment(r)) return null;
      rowLeft[r]--;
    }
  }
  return low.map(function (v, k) { return v + up[k]; });
}

// The lines of an option that hold an estimate (Manager 2026-12-15): one true or false for each line, the same reading of the estimate as _rptSavLineValues (an item with energy data, or the
// room CO2 sensors of the library). A line with no estimate (a power meter, a safety sequence, a check, a device with no formula, an item with no model) is false: the Itemized tables print a
// dash for it and list it under "Other work". Returns null when the option has no estimate (no line can be told apart).
function _rptSavLineClaims(sd, key, lines) {
  var est = sd && sd.option ? sd.option[key] : null;
  if (!est || !est.items || !est.total || !(est.total.usd.likely > 0)) return null;
  var lineOfRow = _rptSavLineOfRow(lines);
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

// The reason the estimate stored for each line that has no estimate (2026-12-17, 0fc1dcd8 Q4): an item with no data carries the reason (item.reason, from the savings
// owner, for example a building power meter whose bills hold no billed demand). Same lines and same items as _rptSavLineClaims; display only, no number. Returns an array
// (one entry per line: the reason text or null), or null when the option has no estimate.
function _rptSavLineReasons(sd, key, lines) {
  var est = sd && sd.option ? sd.option[key] : null;
  if (!est || !est.items || !est.total || !(est.total.usd.likely > 0)) return null;
  var lineOfRow = _rptSavLineOfRow(lines);
  var out = lines.map(function () { return null; });
  est.items.forEach(function (it) {
    if (it.exempt || it.hasData || !it.reason || !it.rowIds || !it.rowIds.length) return; // skip-ok: items with data, exempt or with no reason need no reason line
    var at = lineOfRow[it.rowIds[0]];
    if (at !== undefined && !out[at]) out[at] = it.reason;
  });
  return out;
}
// The index of the line that holds each priced row (the first line when two hold it): { row id: line index }.
function _rptSavLineOfRow(lines) {
  var lineOfRow = {};
  lines.forEach(function (line, i) {
    line.rows.forEach(function (r) {
      if (lineOfRow[r.id] === undefined) lineOfRow[r.id] = i;
    });
  });
  return lineOfRow;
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

// ── Monthly Savings of one option: two tables (January to June, July to December with the year) ──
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
  var pctOf = function (i) { return _rptSavPct(_rptSavShare(savedUsd[i], baseCost[i])); };
  // At the 10 pt text of every client report the 12 months and the year do not fit the width of the page (the number "$69,278" is wider than a month column of 13
  // columns), so the year is two tables: January to June, then July to December with the year (Matt 2026-12-18: no text under 10 pt).
  var halves = [
    { monthList: months.slice(0, 6), withYear: false, label: '' },
    { monthList: months.slice(6), withYear: true, label: ', July to December and the year' },
  ];
  return halves.map(function (half) {
    var colCount = 1 + half.monthList.length + (half.withYear ? 1 : 0);
    var rightCols = [];
    for (var k = 1; k < colCount; k++) rightCols.push(k);
    var rows = [];
    blocks.forEach(function (block) {
      rows.push(_rptA36SubRow(block.title, colCount));
      block.rows.forEach(function (r) {
        var col = cols[r[1]];
        var cells = [r[0]].concat(half.monthList.map(function (i) { return col ? format(r[1], col[i]) : _RPT_A36_DASH; }));
        if (half.withYear) cells.push(col ? format(r[1], _rptSavSum(col)) : _RPT_A36_DASH);
        rows.push(_rptA36Row(cells, { right: rightCols }));
      });
    });
    var pctCells = ['Estimated savings (%)'].concat(half.monthList.map(pctOf));
    if (half.withYear) pctCells.push(_rptSavPct(_rptSavShare(_rptSavSum(savedUsd), _rptSavSum(baseCost))));
    rows.push(_rptA36Row(pctCells, { right: rightCols }));
    var heads = ['Month'].concat(half.monthList.map(function (i) { return RPT_SAV_MONTH_SHORT[i]; })).concat(half.withYear ? ['Year'] : []);
    // the widths fit the longest number of a month ("$69,278", 7 characters) and of the year ("3,963,340") at 10 pt inside the cell padding: no number touches a cell border
    var widths = half.withYear ? [16, 12, 12, 12, 12, 12, 12, 12] : [16, 14, 14, 14, 14, 14, 14];
    var token = _rptA36WorkTableToken((half.withYear ? _rptSavContHead : _rptSavHead)('Monthly Savings: ' + o.name + half.label), widths, heads, rows); // one appendix per option: the second half continues it
    if (half.withYear) token.heavyCols = [colCount - 1]; // the year is set apart from the months
    token.compact = true;
    token.keep = true; // a monthly table does not split across two pages when it fits one
    return token;
  });
}

// ── Savings by Library ──
// The saving of each library of one option, in the order of libs (the libraries of the baseline): { raw (the owner's value of the library, null for no work), usd (whole dollars that add up to the
// rounded option total, _rptSavColumn) }. A library with priced work in the option but no estimated saving shows $0; a library with no work in the option shows null (a dash).
// The ONE value of the saving of a library: the Savings by Library table reads it, and _rptSavLineValues fits the lines to it, so the library subtotals of the Itemized List are the same values (Manager 2026-12-15).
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
  var buildingNoun = _a36BuildingNounsCap(d).one; // Library only when every building is a library (_a36BuildingNouns)
  var heads = [buildingNoun, costHead];
  var groups = [{ text: buildingNoun, alone: true }, { text: costHead, alone: true }];
  var widths = withT.length === 1 ? [40, 20, 22, 18] : [25, 11].concat(withT.map(function () { return [12.7, 8.7]; }).reduce(function (x, y) { return x.concat(y); }, []));
  withT.forEach(function (o) {
    heads.push(_RPT_A36_HEAD_SAVINGS, 'Savings (%)');
    groups.push({ text: o.name, span: 2 });
  });
  var token = _rptA36WorkTableToken(_rptSavHead('Savings by ' + buildingNoun), widths, heads, rows, groups);
  token.keep = true;
  token.compact = true;
  return token;
}

// ── Contractor Work (CQ-D1, Matt 2026-12-30: "Add CSC markup", "why would we ever want to show the client a price without markup???") ──
// The block of the contractor quotes of the project, apart from the options: one row for each measure that holds a quote (projContractorWork, app/energy-savings.js: the client
// price = quote + 10% overhead, then 30% profit on both, the percentages of the Cost Estimate; the highest price when two quotes cover the same work). It is NOT in any option total.
// The client file has the price, the savings and the payback only: no contractor name, no quote number, no calculation (those stay in the site). null when the project has no quote.
function rptContractorWorkToken(d) {
  if (typeof projContractorWork !== 'function') return null;
  var work = projContractorWork(d.project.id);
  if (!work.rows.length) return null;
  var totalClient = 0, totalAnnual = 0, totalIncentive = 0;
  var rows = work.rows.map(function (r) {
    totalClient += r.client;
    totalAnnual += r.annual;
    totalIncentive += r.cost.incentive;
    return _rptA36Row([r.bldgName, r.measureName, _fmtUSD(r.client), r.annual > 0 ? _fmtUSD(r.annual) : _RPT_A36_DASH, r.years === null ? _RPT_A36_DASH : r.years.toFixed(1)], { right: [2, 3, 4] });
  });
  if (work.rows.length > 1) {
    var pb = simplePayback(totalClient, totalIncentive, totalAnnual); // the one payback
    rows.push(_rptA36Row(['Total', '', _fmtUSD(totalClient), totalAnnual > 0 ? _fmtUSD(totalAnnual) : _RPT_A36_DASH, pb.years === null ? _RPT_A36_DASH : pb.years.toFixed(1)], { right: [2, 3, 4], bold: true }));
  }
  var head = function (label, first) {
    return _rptA36WorkHead('Contractor Work', label, '1') + (first ? '<div style="font-size:' + RPT_BODY_PX + 'px;color:var(--rpt-page-text);margin:0 0 6px">Priced apart from the three options. These prices are not in the option totals.</div>' : '');
  };
  var token = _rptA36WorkTableToken(head, [22, 38, 14, 14, 12], ['Building', 'Work', 'Price ($)', _RPT_A36_HEAD_SAVINGS, _RPT_A36_HEAD_YEARS], rows, null);
  token.keep = true;
  return token;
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
      var halves = _rptSavMonthlyToken(o, sd.baseline);
      if (halves) out.monthly = out.monthly.concat(halves);
    });
  }
  out.monthly = out.monthly.filter(Boolean);
  out.library = _rptSavLibraryToken(options, sd.baseline, d);
  return out;
}
