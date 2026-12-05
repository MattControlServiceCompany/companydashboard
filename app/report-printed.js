// app/report-printed.js — the figures of a presented (printed) report, applied to the updated report.
// A presented period keeps every number the client saw (Matt 2026-09-29). The figures live on the
// presented record (record.printed, computations/savings.js). This file has two jobs:
//   _rptPV()                  one printed figure for a cell of a report table, or the current value
//                             when the document did not print that cell;
//   rptApplyPrintedToData(d)  copies printed figures into the report data object so that every page
//                             that reads those fields shows the printed value.
// No figure is derived here. A cell with no printed source keeps the current math.
// Depends on: computations/savings.js (getPresentedPrintedValue).

// Printed value of one cell. row = building id or the printed row label; commodity and month may be ''.
function _rptPV(d, section, row, commodity, month, column, fallback) {
  var v = d && d.printed ? getPresentedPrintedValue(d.printed, section, row, commodity, month, column) : undefined;
  return v === undefined ? fallback : v;
}

// Printed number only (text and missing cells return the fallback).
function _rptPVn(d, section, row, commodity, month, column, fallback) {
  var v = _rptPV(d, section, row, commodity, month, column, undefined);
  return typeof v === 'number' && isFinite(v) ? v : fallback;
}

var _RPT_PRINTED_STATUS = { 'On Track': 'on_track', 'Near Target': 'near_target', 'Below Target': 'below_target' };

function rptApplyPrintedToData(d) {
  if (!d || !d.printed) return d;
  var printedNum = function (s, r, c, m, col, fb) {
    return _rptPVn(d, s, r, c, m, col, fb);
  };
  var q = d.period && d.period.quarter ? d.period.quarter : 1;
  var starRows = (d.buildings || []).some(function (b) {
    return _rptPV(d, 'key findings', b.id, '', '', 'energy_star', undefined) !== undefined;
  });
  (d.buildings || []).forEach(function (b) {
    var id = b.id;
    ['building table', 'building status'].forEach(function (sec) {
      b.sqft = printedNum(sec, id, '', '', 'sqft', b.sqft);
      b.blCost = printedNum(sec, id, '', '', 'baseline_cost', b.blCost);
      b.curCost = printedNum(sec, id, '', '', 'actual_cost', b.curCost);
      b.pctBase = b.blCost; // the percent basis is the baseline cost the table prints
      b.savings = printedNum(sec, id, '', '', 'savings', b.savings);
      b.savingsPct = printedNum(sec, id, '', '', 'pct', b.savingsPct);
      var st = _RPT_PRINTED_STATUS[_rptPV(d, sec, id, '', '', 'status', '')];
      if (st) b.status = st;
    });
    b.electric.kwhBl = printedNum('annual summary', id, '', 'baseline', 'kwh', b.electric.kwhBl);
    b.electric.kwBl = printedNum('annual summary', id, '', 'baseline', 'kw', b.electric.kwBl);
    b.gas.thermsBl = printedNum('annual summary', id, '', 'baseline', 'therms', b.gas.thermsBl);
    b.propane.galBl = printedNum('annual summary', id, '', 'baseline', 'propane_gal', b.propane.galBl);
    b.electric.kwhCur = printedNum('annual summary', id, '', 'current', 'kwh', b.electric.kwhCur);
    b.electric.kwCur = printedNum('annual summary', id, '', 'current', 'kw', b.electric.kwCur);
    b.gas.thermsCur = printedNum('annual summary', id, '', 'current', 'therms', b.gas.thermsCur);
    b.propane.galCur = printedNum('annual summary', id, '', 'current', 'propane_gal', b.propane.galCur);
    b.eui.baseline = printedNum('eui rankings', id, '', '', 'baseline_eui', b.eui.baseline);
    b.eui.current = printedNum('eui rankings', id, '', '', 'current_eui', b.eui.current);
    b.eui.cbecs = printedNum('eui rankings', id, '', '', 'cbecs', b.eui.cbecs);
    b.eui.costPerSqft = printedNum('eui rankings', id, '', '', 'cost_per_sqft', b.eui.costPerSqft);
    var pct = _rptPV(d, 'eui rankings', id, '', '', 'percentile', undefined);
    if (typeof pct === 'string') b.eui.percentile = pct;
    if (starRows) b.eui.energyStar = _rptPV(d, 'key findings', id, '', '', 'energy_star', '') === 'Yes';
  });
  var T = 'Total Portfolio';
  var t = d.totals;
  d.project.sqft = printedNum('building table', T, '', '', 'sqft', d.project.sqft);
  t.savings = printedNum('building table', T, '', '', 'savings', t.savings);
  t.blCost = printedNum('building table', T, '', '', 'baseline_cost', t.blCost);
  t.curCost = printedNum('building table', T, '', '', 'actual_cost', t.curCost);
  t.pctBase = t.blCost; // the percent basis is the baseline cost the table prints (the footnote "Percent saved = savings / baseline cost")
  t.savingsPct = printedNum('building table', T, '', '', 'pct', t.savingsPct);
  t.kwhBl = printedNum('quarterly table', 'quarter', '', '', 'baseline_kwh', t.kwhBl);
  t.kwhCur = printedNum('quarterly table', 'quarter', '', '', 'actual_kwh', t.kwhCur);
  t.thermsBl = printedNum('quarterly table', 'quarter', '', '', 'baseline_therms', t.thermsBl);
  t.thermsCur = printedNum('quarterly table', 'quarter', '', '', 'actual_therms', t.thermsCur);
  t.propaneBl = printedNum('quarterly table', 'quarter', '', '', 'baseline_gal', t.propaneBl);
  t.propaneCur = printedNum('quarterly table', 'quarter', '', '', 'actual_gal', t.propaneCur);
  t.peakKwBl = printedNum('usage summary', 'baseline', '', '', 'peak_kw', t.peakKwBl);
  t.peakKwCur = printedNum('usage summary', 'current', '', '', 'peak_kw', t.peakKwCur);
  // totals.euiBaseline / euiCurrent are the annualized year-to-date EUI (the quarterly benchmark page "All buildings" row). The printed
  // 'usage summary' site_eui cell of the quarterly layout is the QUARTER EUI (totals.euiBaselineQ / euiCurrentQ), so it must not
  // replace them there. The earlier presented look (Q1, Q2) keeps the overlay.
  if (_rptPresentedLook(d)) {
    t.euiBaseline = printedNum('usage summary', 'baseline', '', '', 'site_eui', t.euiBaseline);
    t.euiCurrent = printedNum('usage summary', 'current', '', '', 'site_eui', t.euiCurrent);
  }
  t.kwhSaved = printedNum('key findings', 'Portfolio', '', '', 'kwh_avoided', t.kwhSaved);
  t.thermsSaved = printedNum('key findings', 'Portfolio', '', '', 'therms_reduced', t.thermsSaved);
  var c = d.contract;
  ['q1', 'q2', 'q3', 'q4'].forEach(function (col, i) {
    c.quarterlyTargets[i] = printedNum('quarterly targets', 'projected', '', '', col, c.quarterlyTargets[i]);
  });
  c.quarterlyTargets[q - 1] = printedNum('cover', 'Portfolio', '', '', 'q_target', c.quarterlyTargets[q - 1]);
  c.annualTarget = printedNum('quarterly targets', 'projected', '', '', 'annual', c.annualTarget);
  c.escalation = printedNum('contract projection', 'Portfolio', '', '', 'escalation_pct', c.escalation);
  var pol = d.pollution;
  var POL = ['co2', 'ch4', 'n2o', 'so2', 'nox'];
  var EQ = [
    'carsRemoved',
    'gallonsGasoline',
    'tankerTrucks',
    'barrelsOil',
    'households',
    'treeSeedlings',
    'acresForest',
    'railcarsCoal',
    'tonsRecycled',
    'propaneCylinders',
    'coalPlants',
  ];
  POL.forEach(function (k) {
    pol.pollutants[k] = printedNum('environmental', 'Portfolio', '', '', k, pol.pollutants[k]);
  });
  // The earlier presented look also printed the ounce pollutants it had (PM10, VOC, CO); the current calculation has no such figure,
  // so a line prints only where the presented record holds the cell.
  if (_rptPresentedLook(d)) {
    ['pm10_oz', 'voc_oz', 'co_oz'].forEach(function (k) {
      var v = printedNum('environmental', 'Portfolio', '', '', k, undefined);
      if (v !== undefined) pol.pollutants[k] = v;
    });
  }
  EQ.forEach(function (k) {
    pol.equivalents[k] = printedNum('environmental', 'Portfolio', '', '', k, pol.equivalents[k]);
  });
  ['kwhSaved', 'thermsSaved', 'propaneGalSaved'].forEach(function (k) {
    pol.inputs[k] = printedNum('environmental', 'Portfolio', '', '', k, pol.inputs[k]);
  });
  return d;
}

// Cell reader for one building + commodity meter table of a presented report, or undefined when
// the document printed no such table. cell(monthYmOrTotal, column) -> printed number/text or undefined.
function rptPrintedMeterCells(d, bldgId, commodity) {
  if (!d || !d.printed) return undefined;
  var prefix = 'meter table|' + bldgId + '|' + commodity + '|';
  var any = Object.keys(d.printed).some(function (k) {
    return k.indexOf(prefix) === 0;
  });
  if (!any) return undefined;
  return function (month, col) {
    return getPresentedPrintedValue(d.printed, 'meter table', bldgId, commodity, month, col);
  };
}

// The cost columns of the Building Baseline Data table of a presented report that the document printed (header text ->
// [cell column, decimals, money]). rptApplyPrintedBaselineCells(d, bldgId, heads, rows) replaces the text of those cells of the
// parsed table rows (12 months, then the total row) with the printed figure: a number prints with the column's decimals, a text
// cell (a dash) prints as it is. A cell the document did not print keeps the table's own text. No figure is derived here.
var _RPT_PRINTED_BL_COLS = {
  'electric cost': ['electric_cost', 2, true],
  'average $/therm': ['avg_per_therm', 3, true],
  'gas cost': ['gas_cost', 2, true],
  'total utility': ['total_utility', 2, true],
  'billed therms': ['billed_therms', 0, false],
};
var _RPT_PRINTED_BL_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function rptApplyPrintedBaselineCells(d, bldgId, heads, rows) {
  if (!d || !d.printed) return;
  heads.forEach(function (h, c) {
    var def = _RPT_PRINTED_BL_COLS[String(h).toLowerCase()];
    if (!def) return;
    rows.forEach(function (r, ri) {
      var v = _rptPV(d, 'baseline data', bldgId, '', ri === rows.length - 1 ? 'Total' : _RPT_PRINTED_BL_MONTHS[ri], def[0], undefined);
      if (v === undefined) return;
      r[c] =
        typeof v === 'number'
          ? (def[2] ? '$' : '') + v.toLocaleString('en-US', { minimumFractionDigits: def[1], maximumFractionDigits: def[1] })
          : String(v);
    });
  });
}

// _rptPresentedLook(d): true when the report keeps the earlier presented look (wording, headings, page list): it has a
// presented record and that record names no quarterly layout (_rptUnpresentedQuarter, app/report-engine.js, is the one
// layout reader). The printed cells (d.printed) still overlay values in both looks.
function _rptPresentedLook(d) {
  return !!(d && d.printed) && !_rptUnpresentedQuarter(d);
}

// _rptPresentedNoticeOf(d, yms): the "presented to client" notice of a report page, or '' when the report is in the
// quarterly layout of its own presented record (that layout was printed with no such line).
function _rptPresentedNoticeOf(d, yms) {
  return d && d.printed && _rptUnpresentedQuarter(d) ? '' : getPresentedNotice(d.project.id, yms);
}

// _rptPresentedExtraBuildings(d): the buildings the presented document printed a row for (a printed 'building table' name cell)
// that the report holds no data for (a building with no meter in the baseline). The earlier presented look prints such a row as
// the document did: every figure is the printed cell, nothing is derived. Each item has the building fields the Financial
// Summary and Site EUI pages read. [] when the report has no presented look or the document printed no such row.
function _rptPresentedExtraBuildings(d) {
  if (!_rptPresentedLook(d)) return [];
  var have = {};
  (d.buildings || []).forEach(function (b) {
    have[b.id] = true;
  });
  var ids = [];
  Object.keys(d.printed).forEach(function (k) {
    var m = /^building table\|([^|]+)\|\|\|name$/.exec(k);
    if (m && m[1] !== 'Total Portfolio' && !have[m[1]] && ids.indexOf(m[1]) < 0) ids.push(m[1]);
  });
  return ids.map(function (id) {
    var pct = _rptPV(d, 'eui rankings', id, '', '', 'percentile', '');
    return {
      id: id,
      name: String(_rptPV(d, 'building table', id, '', '', 'name', '')),
      type: _rptPV(d, 'eui rankings', id, '', '', 'type', ''),
      sqft: _rptPVn(d, 'building table', id, '', '', 'sqft', 0),
      blCost: _rptPVn(d, 'building table', id, '', '', 'baseline_cost', 0),
      projCost: _rptPVn(d, 'building table', id, '', '', 'projected_cost', 0),
      curCost: _rptPVn(d, 'building table', id, '', '', 'actual_cost', 0),
      savings: _rptPVn(d, 'building table', id, '', '', 'savings', 0),
      savingsPct: _rptPVn(d, 'building table', id, '', '', 'pct', 0),
      status: _RPT_PRINTED_STATUS[_rptPV(d, 'building table', id, '', '', 'status', '')] || 'on_track',
      eui: {
        baseline: _rptPVn(d, 'eui rankings', id, '', '', 'baseline_eui', 0),
        current: _rptPVn(d, 'eui rankings', id, '', '', 'current_eui', 0),
        cbecs: _rptPVn(d, 'eui rankings', id, '', '', 'cbecs', 0),
        percentile: typeof pct === 'string' ? pct : '',
        energyStar: false,
      },
    };
  });
}
