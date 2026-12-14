// app/report-savings-steps.js - the savings section of the Service Proposal with the full calculation steps (Matt 2026-12-13:
// "we need to show way way more steps than what is currently in there").
//
// This file COMPUTES NOTHING. It prints what the owners return, so every number on these pages comes from one place:
//   msEstimate (computations/measure-savings.js)       per measure and building: inputs and steps of the Estimated case, kWh, therms, kW
//   psRollUp / psBuildingRates (computations/project-savings.js)   the overlap of measures per end use, the building roll-up, the payback, the bill rates
//   _pricingOptionSavingsEstimate (app/pricing-estimator.js)       summaryData.option[tier]: the items (inputs, steps, rates), the buildings, the total
//   svMonthlyEstimatedSavings (app/energy-savings.js, psMonthlyTable)   the monthly split of each building and its use shares
//   _a36OpportunityList / _pricingRowOpportunity / _rptA36OppLineName   the Audit opportunity type number and name of each measure
// Dollars are printed as the quantity x the rate of the building ("N kWh x $R/kWh = $D"), the same rule as psDollars.
// ONE value only, the Estimated one (internal key 'likely'): no Low, Likely or High anywhere.
//
// Layout (when the Estimated Savings and Payback box is on; one gate: _rptProposalShowSavings), placed after the cost pages:
//   1. How the Savings Are Estimated      the five steps in words and one worked example with the real values of this project
//   2. Savings Calculation Steps          by Audit opportunity type, then library: inputs, steps and the dollars of each measure
//   3. Savings by Library                 per option: the measures, the overlap of measures, the library total, utility cost, savings share; then the payback
//   4. Monthly Estimated Savings: How the Months Are Split   per option and library: month use / year use = share, saved in the month
// The existing Monthly Estimated Savings tables stay where they are (the cost pages).
// Pagination: the measured token paginator of the proposal (_rptMeasureTableTokens, _rptPaginateTokens). A table that does not fit the page
// splits at a row; each part repeats the column header and the caption with "(N of M)".

var RPT_SAV_OPTION_NAMES = { recommended: 'Recommended', compliance: 'Compliance', 'full-scope': 'Full Scope' };
var RPT_SAV_OPTION_ORDER = ['recommended', 'compliance', 'full-scope'];
var RPT_SAV_MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// Where the base use of each end use comes from (the owners: _pricingMeasureBuilding and the measure models of computations/measure-savings.js). Cooling and
// heating are the HVAC Load Estimate of the library (getEndUse; the Rules of Thumb split of the bills only where it has no figure, _pricingEndUseBase); fans, pumps and lighting are modeled from the equipment.
var RPT_SAV_BASE_SOURCE = { fan: 'fan model of the units', pumpHw: 'pump model', pumpChw: 'pump model', cool: 'HVAC Load Estimate', heatEl: 'HVAC Load Estimate', heatGas: 'HVAC Load Estimate', lightExt: 'lighting model', lightInt: 'lighting model' };
var RPT_SAV_USE_WORDS = { fan: 'Fans', pumpHw: 'Hot water pumps', pumpChw: 'Chilled water pumps', cool: 'Cooling', heatEl: 'Electric heating', heatGas: 'Gas heating', lightExt: 'Exterior lighting', lightInt: 'Interior lighting' };

// ── Text helpers (display only) ──
function _rptSavInt(v) {
  var r = Math.round(v);
  return (r === 0 ? 0 : r).toLocaleString('en-US'); // never "-0"
}
function _rptSavUsd(v) {
  var r = Math.round(v);
  return (r < 0 ? '-$' : '$') + Math.abs(r).toLocaleString('en-US');
}
// A rate: 6 decimals so that the quantity x the printed rate equals the printed dollars (to the dollar), trailing zeros dropped to at least 4 decimals.
// A quantity with one decimal and dollars with cents: the calculation column, so its parts add up to the printed total (the Amount column rounds).
function _rptSavQty1(v) {
  var r = Math.round(v * 10) / 10;
  return (r === 0 ? 0 : r).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}
function _rptSavCents(v) {
  var r = Math.round(v * 100) / 100;
  return (r < 0 ? '-$' : '$') + Math.abs(r).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function _rptSavRate(v) {
  var s = v.toFixed(6);
  while (s.length > 0 && s.charAt(s.length - 1) === '0' && s.indexOf('.') >= 0 && s.length - s.indexOf('.') - 1 > 4) s = s.slice(0, -1);
  return '$' + s;
}
function _rptSavPct(v, digits) {
  return (v * 100).toFixed(digits === undefined ? 1 : digits) + '%';
}
// Standard unit symbols in the text of an owner: "35 F" -> "35 °F", "kWh / yr" -> "kWh/yr".
function _rptSavUnits(text) {
  return String(text == null ? '' : text)
    .replace(/(\d) F\b/g, '$1 °F')
    .replace(/\b(kWh|therms|kW|cfm|gpm|h|ft2|Btu|W) \/ yr\b/g, '$1/yr')
    .replace(/\bft2\b/g, 'ft²');
}
// The unit word of an input; a counted thing at the value 1 is singular ("1 circuit", "1 unit").
var RPT_SAV_COUNT_UNITS = { units: 'unit', circuits: 'circuit', spaces: 'space', rooms: 'room', sensors: 'sensor', boxes: 'box' };
function _rptSavUnitCell(unit, value) {
  var u = String(unit == null ? '' : unit);
  if (u === 'F') return '°F';
  if (value === 1 && RPT_SAV_COUNT_UNITS[u]) return RPT_SAV_COUNT_UNITS[u];
  return _rptSavUnits(u);
}
function _rptSavValueText(v) {
  return typeof v === 'number' ? calcNum(v) : String(v == null ? '' : v);
}
// The source of one input in plain words (the words of the formula view of the Energy Savings tab: SV_LEVEL_WORDS): the level, then the owner text.
function _rptSavSource(inp) {
  var words = typeof SV_LEVEL_WORDS !== 'undefined' ? SV_LEVEL_WORDS : {};
  var level = words[inp.level] || inp.level || '';
  var text = _rptSavUnits(String(inp.source == null ? '' : inp.source).replace(/^default: /, ''));
  // "utility bill: the bills: ..." reads twice: the source text that starts with "the bills: " makes the level word plural ("utility bills: ...").
  if (level === 'utility bill' && text.indexOf('the bills: ') === 0) return 'utility bills: ' + text.slice('the bills: '.length);
  if (level && text.indexOf(level + ': ') === 0) text = text.slice(level.length + 2); // "Equipment Matrix: Equipment Matrix terminal unit rows"
  if (level && text.toLowerCase().indexOf(level.toLowerCase() + ' ') === 0) text = text.slice(level.length + 1);
  return level + (text ? ': ' + text : '');
}

// ── Styles (the monthly savings table style of the proposal: body size text, full grid) ──
function _rptSavTh(extra) {
  return 'padding:2px 5px;font-size:' + RPT_BODY_PX + 'px;line-height:1.25;font-weight:700;color:var(--rpt-page-text);text-align:left;vertical-align:top;border:1px solid var(--rpt-border)' + (extra || '');
}
function _rptSavTd(extra) {
  return 'padding:2px 5px;font-size:' + RPT_BODY_PX + 'px;line-height:1.25;color:var(--rpt-page-text);vertical-align:top;border:1px solid var(--rpt-border)' + (extra || '');
}
function _rptSavTextStyle(extra) {
  return 'font-size:' + RPT_BODY_PX + 'px;color:var(--rpt-page-text);line-height:1.4;margin-bottom:6px' + (extra || '');
}
function _rptSavParagraph(text, extra) {
  return '<div style="' + _rptSavTextStyle(extra) + '">' + _escHtml(text) + '</div>';
}
// A table open string (table tag, colgroup, header row) and its rows. widths = column widths in px (684 in all). rightCols = columns of numbers.
// keepWithNext = the table stays on the page of the next table (the Word writer reads data-keep-next-table; the PDF paginator groups by the component group).
function _rptSavTableOpen(widths, heads, rightCols, keepWithNext) {
  return (
    '<table' + (keepWithNext ? ' data-keep-next-table="1"' : '') + ' style="width:684px;max-width:684px;border-collapse:collapse;table-layout:fixed;margin-bottom:8px"><colgroup>' +
    widths.map(function (w) { return '<col style="width:' + w + 'px">'; }).join('') +
    '</colgroup><thead><tr>' +
    heads.map(function (h, i) { return '<th style="' + _rptSavTh((rightCols || []).indexOf(i) >= 0 ? ';text-align:right' : '') + '">' + _escHtml(h) + '</th>'; }).join('') +
    '</tr></thead>'
  );
}
// One row. cells = [text] (escaped here) or [{ html }] (already escaped). bold = a total row.
function _rptSavRow(cells, rightCols, bold) {
  return (
    '<tr>' +
    cells.map(function (c, i) {
      var html = c !== null && typeof c === 'object' ? c.html : _escHtml(c);
      return '<td style="' + _rptSavTd(((rightCols || []).indexOf(i) >= 0 ? ';text-align:right' : '') + (bold ? ';font-weight:700' : '')) + '">' + html + '</td>';
    }).join('') +
    '</tr>'
  );
}

// ── The measures of the options, by Audit opportunity type and library ──
// Returns { options: [{ key, name, est }], types: [{ n, name, libs: [{ building, display, blocks: [block] }] }], other: [...] }.
// A block = one measure of one library, with the options that print it (an identical estimate in two options prints once):
//   { option: [option keys], item, label, building, opp, n, ordinal, lead }
function _rptSavCollect(d, sd) {
  var out = { options: [], types: [], projId: d.project.id };
  if (!sd || !sd.option) return out;
  var opps = sd.opps || [];
  var typeMap = {};
  RPT_SAV_OPTION_ORDER.forEach(function (tierKey) {
    var est = sd.option[tierKey];
    if (!est || !est.items) return;
    var rowsById = {};
    ((sd.perTier && sd.perTier[tierKey]) || []).forEach(function (r) {
      rowsById[r.id] = r;
    });
    var members = est.items.filter(function (it) {
      return it.claimed && !it.exempt;
    });
    var priced = members.some(function (it) { return it.hasData; }) || (est.total && est.total.usd && est.total.usd.likely > 0);
    if (!priced) return;
    out.options.push({ key: tierKey, name: RPT_SAV_OPTION_NAMES[tierKey] || tierKey, est: est });
    var ordinalOf = {};
    var oppOf = function (it) {
      var opp = null;
      var oppsOfBuilding = opps.filter(function (o) { return o.bName === it.building; });
      (it.rowIds || []).forEach(function (id) {
        if (!opp && rowsById[id] && typeof _pricingRowOpportunity === 'function') opp = _pricingRowOpportunity(rowsById[id], oppsOfBuilding);
      });
      return opp;
    };
    var libOf = function (opp, building) {
      var n = opp ? opp.n : 0;
      var t = typeMap[n];
      if (!t) {
        t = typeMap[n] = { n: n, name: opp ? _rptA36OppLineName(opp) : 'Measures with no audit opportunity', libs: [], libMap: {} };
        out.types.push(t);
      }
      var lib = t.libMap[building];
      if (!lib) {
        lib = t.libMap[building] = { building: building, display: rptBuildingDisplayName(building), blocks: [] };
        t.libs.push(lib);
      }
      return { n: n, lib: lib };
    };
    // The room CO2 sensor estimate of a library (its own owner, est.co2: quantities and dollars, no step list): one block per library, under the type of its cost line.
    (est.co2 || []).forEach(function (cb) {
      if (!cb.hasData) return;
      var gap = est.items.filter(function (it) { return it.building === cb.building && it.key === 'vav_dcv' && it.hwGroup === 'gap'; })[0] || null;
      var anyItem = est.items.filter(function (it) { return it.building === cb.building && it.unitCost; })[0] || null;
      var at = libOf(gap ? oppOf(gap) : null, cb.building);
      var pseudo = { key: 'room_co2', co2: true, hasData: true, ms: null, qty: 0, label: 'Room CO2 sensors: occupancy-based ventilation', kwh: cb.kwh, therms: cb.therms, usd: cb.usd, heatFuel: cb.heatFuel, heatFuelText: cb.heatFuelText, unitCost: anyItem ? anyItem.unitCost : null, rooms: cb.rooms };
      at.lib.blocks.push({ sig: 'co2|' + tierKey, ordinal: 1, options: [tierKey], item: pseudo, label: pseudo.label, building: cb.building, opp: null, n: at.n, co2: true, oppName: pseudo.label });
    });
    members.forEach(function (it) {
      var opp = oppOf(it);
      var at = libOf(opp, it.building);
      var n = at.n;
      var lib = at.lib;
      var ordKey = n + '|' + it.building + '|' + it.key;
      ordinalOf[ordKey] = (ordinalOf[ordKey] || 0) + 1;
      var sig = JSON.stringify({ n: n, k: it.key, q: it.qty, i: it.inputs && it.inputs.likely, s: it.steps && it.steps.likely, kwh: it.kwh && it.kwh.likely, th: it.therms && it.therms.likely, usd: it.usd && it.usd.likely, r: it.reason, u: it.unitCost, h: it.hasData });
      var hit = lib.blocks.filter(function (b) { return b.sig === sig && b.ordinal === ordinalOf[ordKey] && b.options.indexOf(tierKey) < 0; })[0];
      if (hit) hit.options.push(tierKey);
      else lib.blocks.push({ sig: sig, ordinal: ordinalOf[ordKey], options: [tierKey], item: it, label: _rptA36OverrideMeasureName(it.label || it.key) || it.label || it.key, building: it.building, opp: opp, n: n, oppName: opp ? _rptA36OppLineName(opp) : it.label || it.key });
    });
  });
  out.types.sort(function (a, b) {
    return (a.n || 9999) - (b.n || 9999);
  });
  out.types.forEach(function (t) {
    t.libs.sort(function (a, b) {
      return a.display < b.display ? -1 : a.display > b.display ? 1 : 0;
    });
    delete t.libMap;
  });
  return out;
}
function _rptSavOptionNamesText(keys) {
  var names = keys.map(function (k) { return RPT_SAV_OPTION_NAMES[k] || k; });
  return names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0];
}

// The buildings of a list in library name order (the order of the opportunity pages).
function _rptSavByLibrary(list) {
  return (list || []).slice().sort(function (a, b) {
    var x = rptBuildingDisplayName(a.building);
    var y = rptBuildingDisplayName(b.building);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

// ── Components of a section: { html } (whole) or { table: { lead, caption, open, rows } } (splits at a row) ──
// The table caption prints above every part; "(N of M)" is added when the table has more than one part. lead prints only above the first part.
function _rptSavInputsTable(block) {
  var est = block.item.ms ? block.item.ms.likely : null;
  if (!est) return null;
  var rows = est.inputs.map(function (inp) {
    return _rptSavRow([inp.name, _rptSavValueText(inp.value), _rptSavUnitCell(inp.unit, inp.value), _rptSavSource(inp)], [1]);
  });
  return { widths: [170, 100, 80, 334], heads: ['Input', 'Value', 'Unit', 'Source'], rows: rows, right: [1] };
}
function _rptSavStepsTable(block) {
  var est = block.item.ms ? block.item.ms.likely : null;
  if (!est) return null;
  var rows = est.steps.map(function (st) {
    return _rptSavRow([st.name, _rptSavUnits(st.numeric || st.formula) + (st.note ? ' ' + _rptSavUnits(st.note) : ''), calcNum(st.value) + (st.unit ? ' ' + _rptSavUnits(st.unit) : '')], [2]);
  });
  return { widths: [140, 364, 180], heads: ['Step', 'Calculation with the real values', 'Result'], rows: rows, right: [2] };
}
// The result of one measure alone: kWh, therms, kW and the dollars at the rate of the building: "N kWh x $R/kWh = $D".
// noGasMeter = the library has no gas meter (psBuildingRates use.hasGas false): a gas saving of 0 prints no rate (the rate would be the mean of other libraries).
function _rptSavResultRows(item, noGasMeter) {
  var kwh = item.kwh.likely;
  var therms = item.therms.likely;
  var uc = item.unitCost;
  var kw = item.ms && item.ms.likely ? item.ms.likely.kw : null;
  var rows = [];
  rows.push(_rptSavRow(['Electricity saved', '', _rptSavInt(kwh) + ' kWh/yr'], [2]));
  rows.push(_rptSavRow(['Gas saved', '', _rptSavInt(therms) + ' therms/yr'], [2]));
  if (kw !== null && kw !== undefined) rows.push(_rptSavRow(['Demand reduction', 'Shown for information. The dollars below use kWh and therms only.', calcNum(kw) + ' kW'], [2]));
  if (uc) {
    var elecUsd = kwh * uc.elec;
    var gasUsd = therms * uc.gas;
    rows.push(_rptSavRow(['Electricity, dollars', _rptSavQty1(kwh) + ' kWh x ' + _rptSavRate(uc.elec) + '/kWh = ' + _rptSavCents(elecUsd), _rptSavUsd(elecUsd) + '/yr'], [2]));
    rows.push(_rptSavRow(['Gas, dollars', therms === 0 && noGasMeter ? 'no gas use on the bills: $0' : _rptSavQty1(therms) + ' therms x ' + _rptSavRate(uc.gas) + '/therm = ' + _rptSavCents(gasUsd), _rptSavUsd(gasUsd) + '/yr'], [2]));
    rows.push(_rptSavRow(['Measure alone, dollars', _rptSavCents(elecUsd) + ' + ' + _rptSavCents(gasUsd) + ' = ' + _rptSavCents(Math.round(elecUsd * 100) / 100 + Math.round(gasUsd * 100) / 100), _rptSavUsd(item.usd.likely) + '/yr'], [2], true));
  }
  return rows;
}

// The components of one measure block (Savings Calculation Steps).
function _rptSavBlockComponents(block, typeHead, projId) {
  var item = block.item;
  var rates = typeof psBuildingRates === 'function' ? psBuildingRates(projId, block.building) : null;
  var noGasMeter = !!(rates && rates.use && !rates.use.hasGas);
  var comps = [];
  var qtyText = item.qty ? ', quantity ' + item.qty : '';
  var lead =
    '<div style="' + _rptSavTextStyle(';font-weight:700;margin-bottom:2px') + '">' + _escHtml(typeHead) + '</div>' +
    '<div style="' + _rptSavTextStyle() + '">' + _escHtml(block.label + qtyText + '. Option: ' + _rptSavOptionNamesText(block.options) + '.') + '</div>';
  var caption = _escHtml(rptBuildingDisplayName(block.building) + ': ' + block.label);
  if (!block.co2 && (!item.hasData || !item.ms)) {
    // Two sentences: no colon inside the reason, the reason starts with a capital letter.
    var why = String(item.reason || 'the data it needs is missing').replace(/\.\s*$/, '');
    comps.push({ html: lead + _rptSavParagraph('No saving is estimated for this measure. ' + why.charAt(0).toUpperCase() + why.slice(1) + '.') });
    return comps;
  }
  if (block.co2) {
    var note = typeof svMeasureTrace === 'function' ? svMeasureTrace({ co2: true, label: block.label, building: block.building, kwh: item.kwh, therms: item.therms, usd: item.usd, heatFuel: item.heatFuel, heatFuelText: item.heatFuelText, unitCost: null }, null, null).notes[0] : '';
    var coRes = { widths: [190, 314, 180], heads: ['Result', 'Calculation with the real values', 'Amount'], right: [2] };
    comps.push({ table: { lead: lead + _rptSavParagraph(note + (item.rooms ? ' Meeting and program rooms counted in this saving: ' + item.rooms + '.' : '')), caption: caption + ': Result', open: _rptSavTableOpen(coRes.widths, coRes.heads, coRes.right), rows: _rptSavResultRows(item, noGasMeter), head: coRes } });
    return comps;
  }
  var inputs = _rptSavInputsTable(block);
  var steps = _rptSavStepsTable(block);
  var open = function (t, keepWithNext) { return _rptSavTableOpen(t.widths, t.heads, t.right, keepWithNext); };
  if (item.reason) lead += _rptSavParagraph(String(item.reason).replace(/\.\s*$/, '') + '.');
  // The inputs, steps and result of one measure are one group: they stay on one page when they fit (PDF: _rptSavLayout; Word: data-keep-next-table).
  var group = 'measure|' + block.building + '|' + block.label + '|' + block.options.join(',') + '|' + block.sig;
  comps.push({ group: group, table: { lead: lead, caption: caption + ': Inputs', open: open(inputs, true), rows: inputs.rows, head: inputs } });
  comps.push({ group: group, table: { lead: '', caption: caption + ': Steps', open: open(steps, true), rows: steps.rows, head: steps } });
  var resultHead = { widths: [190, 314, 180], heads: ['Result', 'Calculation with the real values', 'Amount'], right: [2] };
  comps.push({ group: group, table: { lead: '', caption: caption + ': Result', open: open(resultHead), rows: _rptSavResultRows(item, noGasMeter), head: resultHead } });
  return comps;
}

// ── Layout: components -> page bodies. Measured (DOM) like the other proposal pages; without a DOM every table keeps one piece. ──
// A component with the same `group` as the one before it belongs to one group (the inputs, steps and result of one measure; the steps of the worked example).
// A group that fits one page is placed whole: it starts a new page when the rest of the page is too short. A group taller than a page is placed as its first
// component, then the rest as one unit (the steps and the result stay together). A table taller than a page splits at a row; the last part holds at least
// RPT_SAV_MIN_LAST_ROWS rows, so a part of one or two rows never stands alone.
var RPT_SAV_MIN_LAST_ROWS = 4;
var RPT_SAV_MIN_FIRST_ROWS = 4;
function _rptSavLayout(sectionTitle, comps) {
  var headStyle = _RPT_A36_HEAD_STYLE;
  var titleHtml = '<div style="' + headStyle + '">' + _escHtml(sectionTitle) + '</div>';
  var budget = _rptContentBudget('flush') - 4;
  var pages = [titleHtml];
  var captionDiv = function (text, part, parts) {
    return '<div style="' + _rptSavTextStyle(';font-weight:700;margin-bottom:3px') + '">' + text + (parts > 1 ? ' (' + part + ' of ' + parts + ')' : '') + '</div>';
  };
  var nl = function () { pages.push(titleHtml); };
  var cur = function () { return pages[pages.length - 1]; };
  // The html of a component in one piece (a table with its lead and caption).
  var wholeHtml = function (c) {
    if (c.html !== undefined) return c.html;
    var t = c.table;
    return (t.lead || '') + captionDiv(t.caption, 1, 1) + t.open + '<tbody>' + t.rows.join('') + '</tbody></table>';
  };
  var placeComp = function (c) {
    if (c.html !== undefined) {
      var h = _rptMeasureHtmlH(cur() + c.html);
      if (h !== null && h > budget && cur() !== titleHtml) nl();
      pages[pages.length - 1] += c.html;
      return;
    }
    var t = c.table;
    // A row marked data-keep-next stays on the page of the row after it (the rows of one library): the paginator reads the mark as keepWithNextRow.
    var tokens = t.rows.map(function (rowHtml) { return { type: 'row', html: rowHtml, estH: 40, keepWithNextRow: rowHtml.indexOf('<tr data-keep-next="1">') === 0 }; });
    var theadH = _rptMeasureTableTokens(t.open, tokens);
    var chunks;
    if (theadH === null) {
      chunks = [tokens];
    } else {
      var capH = _rptMeasureHtmlH(captionDiv(t.caption, 1, 9)) || 24;
      var leadH = t.lead ? _rptMeasureHtmlH(t.lead) || 0 : 0;
      var titleH = _rptMeasureHtmlH(titleHtml) || 0;
      var used = _rptMeasureHtmlH(cur()) || 0;
      var rowsH = tokens.reduce(function (a, x) { return a + x.estH; }, 0);
      var wholeH = leadH + capH + theadH + 12 + rowsH;
      var minRows = Math.min(tokens.length, RPT_SAV_MIN_FIRST_ROWS); // a table never starts at the bottom of a page with fewer rows than this (review round 2, fix 4)
      var minH = leadH + capH + theadH + 12 + tokens.slice(0, minRows).reduce(function (a, x) { return a + x.estH; }, 0);
      var onFresh = cur() === titleHtml;
      if (wholeH <= budget - titleH) {
        // A table that fits a page is never split: it moves to the next page when the rest of this page is too short.
        if (used + wholeH > budget && !onFresh) nl();
        chunks = [tokens];
      } else {
        // A table taller than a page splits at a row; it starts on this page only when the part holds a few rows.
        if (used + minH > budget && !onFresh) {
          nl();
          used = titleH;
        }
        var firstAvail = budget - used - leadH - capH - theadH - 12;
        var contAvail = budget - titleH - capH - theadH - 12;
        chunks = _rptPaginateTokens(tokens, firstAvail, contAvail, RPT_SAV_MIN_LAST_ROWS);
      }
    }
    chunks.forEach(function (chunk, idx) {
      if (idx > 0) nl();
      pages[pages.length - 1] +=
        (idx === 0 ? t.lead || '' : '') +
        captionDiv(t.caption, idx + 1, chunks.length) +
        t.open + '<tbody>' + chunk.map(function (x) { return x.html; }).join('') + '</tbody></table>';
    });
  };
  var placeGroup = function (list) {
    if (list.length > 1) {
      var joined = list.map(wholeHtml).join('');
      var hFresh = _rptMeasureHtmlH(titleHtml + joined);
      if (hFresh !== null) {
        if (hFresh <= budget) {
          // The group fits one page: here when it fits the rest of this page, else on a new page.
          var hHere = _rptMeasureHtmlH(cur() + joined);
          if (cur() !== titleHtml && (hHere === null || hHere > budget)) nl();
          list.forEach(function (c) { pages[pages.length - 1] += wholeHtml(c); });
          return;
        }
        // Taller than a page: the first component alone, the rest as one unit.
        placeGroup([list[0]]);
        placeGroup(list.slice(1));
        return;
      }
    }
    list.forEach(placeComp);
  };
  var groups = [];
  comps.forEach(function (c) {
    var last = groups[groups.length - 1];
    if (c.group && last && last.group === c.group) last.list.push(c);
    else groups.push({ group: c.group, list: [c] });
  });
  groups.forEach(function (g) { placeGroup(g.list); });
  return pages;
}

// The rule of the months, said in Step 5 and at the head of the monthly section (one text). Each part of a measure is split by its own hours when it follows the weather; any other part
// is split by the use of the building (msMonthlyQty).
var RPT_SAV_MONTH_RULE_SHORT = 'The months are split by the rule printed on the first Monthly Estimated Savings page.';
var RPT_SAV_MONTH_RULE = 'Each measure is split over the months part by part. A part that follows the weather is split by the hours of the typical year in which it works: saved in the month = yearly saving x (hours of the month / hours of the year). These parts are the economizer, the pump resets, the outdoor air parts of the CO2 ventilation measures (air handlers and room sensors), and the heating and cooling parts of the other measures. Any other part (fans and lighting) is split by the use of the building: saved in the month = yearly saving x (use of the month / use of the year).';

// ── Section 1: How the Savings Are Estimated ──
// The words of the steps that a reader may not know: one line each. Equipment Matrix and HVAC Load Estimate are the names of the two pages of the site that hold the inputs.
var RPT_SAV_TERMS = [
  ['cfm', 'cubic feet of air per minute: the airflow'],
  ['gpm', 'gallons of water per minute: the water flow'],
  ['Btu', 'British thermal unit: a unit of heat energy'],
  ['COP', 'coefficient of performance: the cooling or heat delivered divided by the electricity used'],
  ['AFUE', 'annual fuel utilization efficiency: the share of the fuel of a boiler that becomes heat'],
  ['VAV', 'variable air volume: a box that changes the airflow to a room'],
  ['Enthalpy', 'the heat in air, with the heat of its moisture, in Btu per pound of dry air'],
  ['Equipment Matrix', 'the site list of the equipment of the buildings and its control points'],
  ['HVAC Load Estimate', 'the split of the utility bills of a building into heating, cooling and other use'],
  ['PNNL', 'Pacific Northwest National Laboratory: a United States laboratory that publishes studies of building energy savings'],
];
function _rptSavHowComponents(sum, monthRule) {
  var comps = [];
  var ex = sum.example;
  comps.push({
    group: 'example-1',
    html:
      _rptSavParagraph('Every saving in this proposal is an estimate, not a measured result. Most estimates follow the same five steps. The values below are the real values of one measure in one library. The next pages show the steps of each measure. The room CO2 sensor estimate and a measure with no saving show the result only.')
  });
  if (!ex) {
    comps.push({ html: _rptSavParagraph('No measure of this project has an estimate yet.') });
    return comps;
  }
  var head = function (text) {
    return '<div style="' + _rptSavTextStyle(';font-weight:700;margin-bottom:2px;margin-top:6px') + '">' + _escHtml(text) + '</div>';
  };
  comps.push({
    group: 'example-1',
    html:
      head('Worked example: ' + ex.block.label + ', ' + ex.libDisplay + ' (option ' + _rptSavOptionNamesText(ex.block.options) + ')') +
      head('Step 1. Building use and rate') +
      _rptSavParagraph('Use and cost come from the utility bills (' + (ex.year || 'the newest 12 months') + (ex.yearlyBillsNote ? '; ' + ex.yearlyBillsNote : '') + '). Rate = cost / use. This is the average rate of the library: it includes the fixed charges and the demand charges of the bills. ' + ex.rateText)
  });
  comps.push({
    group: 'example-1',
    html:
      head('Step 2. Energy saved by the measure') +
      _rptSavParagraph('Each measure has a formula. Its inputs come from the Equipment Matrix (BAS points), the utility bills, the typical weather year of ' + (ex.weatherCity || 'the project city') + ', or a stated assumption.')
  });
  var steps = _rptSavStepsTable(ex.block);
  if (steps) comps.push({ group: 'example-1', table: { lead: '', caption: _escHtml(ex.libDisplay + ': ' + ex.block.label + ': Steps'), open: _rptSavTableOpen(steps.widths, steps.heads, steps.right), rows: steps.rows } });
  // Steps 3 to 5 are placed one after the other (each heading stays with its text); a step starts a new page only when it does not fit the rest of the page.
  comps.push({
    html:
      head('Step 3. Overlap of measures in one library') +
      _rptSavParagraph('Each end use counts once. Base use = the use of the end use before the measures: the HVAC Load Estimate of the library for cooling and heating, a model of the equipment for fans, pumps and lighting. Share = saving / base use. Left = the product of (1 - share). Saved = base use x (1 - left). The room CO2 sensors of the library are one of the measures: they take their share of the same base use. ' + ex.overlapText)
  });
  comps.push({
    html:
      head('Step 4. Dollars') +
      _rptSavParagraph('Dollars = energy saved x the rate of the library, found once for each library after the overlap. ' + ex.dollarText)
  });
  comps.push({
    html:
      head('Step 5. Months and payback') +
      _rptSavParagraph(monthRule + ' ' + ex.monthText) +
      _rptSavParagraph('Payback = option cost / yearly savings. ' + ex.yearsText)
  });
  // The words of the steps in one short list (review round 2, fix 13), printed once under the heading of the section.
  comps.push({
    group: 'terms-used',
    html: head('Terms used') + RPT_SAV_TERMS.map(function (t) { return '<div style="' + _rptSavTextStyle(';margin-bottom:1px') + '">' + _escHtml(t[0] + ': ' + t[1]) + '</div>'; }).join('')
  });
  return comps;
}

// The worked example of step 1 to 5: the measure with a shared end use first (it shows the overlap), then the fewest steps (the shortest page), then the most dollars.
function _rptSavExample(collected, sd, projId) {
  var best = null;
  collected.types.forEach(function (t) {
    t.libs.forEach(function (lib) {
      lib.blocks.forEach(function (b) {
        if (!b.item.hasData || !b.item.ms || !(b.item.usd.likely > 0)) return;
        var optKey = b.options[0];
        var opt = collected.options.filter(function (o) { return o.key === optKey; })[0];
        var bl = opt && opt.est.buildings ? opt.est.buildings.filter(function (x) { return x.building === b.building; })[0] : null;
        var ov = bl && bl.overlap ? bl.overlap.likely : [];
        var shared = ov.some(function (o) { return o.parts.length > 1 && o.parts.some(function (p) { return p.key === b.item.key; }); });
        var score = [shared ? 1 : 0, -b.item.ms.likely.steps.length, b.item.usd.likely];
        var better = !best || score[0] > best.score[0] || (score[0] === best.score[0] && (score[1] > best.score[1] || (score[1] === best.score[1] && score[2] > best.score[2])));
        if (better) best = { block: b, lib: lib, opt: opt, bl: bl, ov: ov, score: score };
      });
    });
  });
  if (!best) return null;
  var b = best.block;
  var uc = b.item.unitCost;
  var rt = typeof psBuildingRates === 'function' ? psBuildingRates(projId, b.building) : null;
  var ex = { block: b, libDisplay: best.lib.display, year: best.opt.est.year, weatherCity: best.opt.est.weatherCity };
  var parts = [];
  if (rt) {
    parts.push(best.lib.display + ' electricity: ' + _rptSavCents(rt.use.electricCost) + ' / ' + _rptSavQty1(rt.use.kwh) + ' kWh = ' + _rptSavRate(rt.elec) + '/kWh.');
    if (rt.use.hasGas) parts.push('Gas: ' + _rptSavCents(rt.use.gasCost) + ' / ' + _rptSavQty1(rt.use.therms) + ' therms = ' + _rptSavRate(rt.gas) + '/therm.');
    else if (rt.gas) parts.push('This library has no gas meter. Its gas rate is the mean gas rate of the libraries of this project that have a gas meter: ' + _rptSavRate(rt.gas) + '/therm.');
  }
  ex.rateText = parts.join(' ') || 'No utility rate is available for this library.';
  // The bills of this library are yearly totals split into months (buildingAnnualUse .estimatedMonthly): say so in the words of the basis sentence.
  ex.yearlyBillsNote = rt && rt.use && rt.use.estimatedMonthly ? PRICING_YEARLY_BILLS_WORDS : '';
  var ovRows = best.ov.filter(function (o) { return _rptSavOverlapSaves(o) && o.parts.some(function (p) { return p.key === b.item.key; }); });
  ex.overlapText = ovRows.length
    ? ovRows.map(function (o) { return _rptSavOverlapText(o, best.opt.est, b.building); }).join(' ')
    : 'This measure has no end use in the overlap rule for this library.';
  if (best.bl && uc) {
    // The therms part is left out for a library with no gas meter and no gas saving (the same rule as _rptSavResultRows).
    var noGas = !!(rt && rt.use && !rt.use.hasGas) && !(best.bl.therms.likely !== 0);
    ex.dollarText =
      best.lib.display + ' (option ' + best.opt.name + ', all measures after the overlap): ' + _rptSavInt(best.bl.kwh.likely) + ' kWh x ' + _rptSavRate(uc.elec) + '/kWh' +
      (noGas ? '' : ' + ' + _rptSavInt(best.bl.therms.likely) + ' therms x ' + _rptSavRate(uc.gas) + '/therm') + ' = ' + _rptSavUsd(best.bl.usd.likely) + ' per year.';
  } else ex.dollarText = 'No dollars: the library has no rate.';
  // The month of the highest saving of the measure from the monthly table owner (svMonthlyEstimatedSavings): by the hours of the part that follows the weather, else by the use of the library.
  var T = typeof svMonthlyEstimatedSavings === 'function' ? svMonthlyEstimatedSavings(projId, best.opt.est) : null;
  var mb = T ? T.buildings.filter(function (x) { return x.building === b.building; })[0] : null;
  var exLine = T ? T.lines.filter(function (l) { return l.building === b.building && l.label === (b.item.label || b.item.key); })[0] : null;
  var worked = exLine && typeof svMonthlyWorkedSlice === 'function' ? svMonthlyWorkedSlice(exLine) : null;
  ex.monthText = 'No monthly split is available for this library.';
  if (worked) {
    ex.monthText =
      'Example, ' + ex.block.label + ' (' + (RPT_SAV_USE_WORDS[worked.slice.use] || worked.slice.use).toLowerCase() + ' part), ' + RPT_SAV_MONTH_NAMES[worked.mo] + ': hours of the month ' + _rptSavInt(worked.monthHours) + ' h / hours of the year ' + _rptSavInt(worked.yearHours) +
      ' h = ' + _rptSavPct(worked.monthHours / worked.yearHours, 3) + ' share. ' + _rptSavInt(worked.slice.qty) + ' kWh x ' + _rptSavPct(worked.monthHours / worked.yearHours, 3) + ' = ' + _rptSavInt(worked.saved) + ' kWh saved in ' + RPT_SAV_MONTH_NAMES[worked.mo] +
      '. The hours are the ' + _rptSavUnits(worked.slice.what) + ' in the occupied window of the library. The gas saving and the other parts are split in the same way.';
  } else if (mb) {
    var m = 0;
    mb.kwh12.forEach(function (v, i) { if (v > mb.kwh12[m]) m = i; });
    var useYear = mb.useKwh12.reduce(function (x, y) { return x + y; }, 0);
    if (useYear > 0) {
      ex.monthText =
        RPT_SAV_MONTH_NAMES[m] + ': use of the month ' + _rptSavInt(mb.useKwh12[m]) + ' kWh / use of the year ' + _rptSavInt(useYear) + ' kWh = ' + _rptSavPct(mb.useKwh12[m] / useYear, 3) +
        ' share. This measure has no part that follows the weather, so the use of the library splits it: ' + _rptSavInt(mb.annualKwh) + ' kWh x ' + _rptSavPct(mb.useKwh12[m] / useYear, 3) + ' = ' + _rptSavInt(mb.kwh12[m]) + ' kWh saved in ' + RPT_SAV_MONTH_NAMES[m] + '. The gas saving is split the same way with the gas use of the months.';
    }
  }
  ex.yearsText = _rptSavYearsText(best.opt.est, best.opt.name);
  return ex;
}
// The name of one part of an overlap row: the label of the measure of that building (the owner part carries only the key).
function _rptSavPartLabel(est, building, part) {
  if (part.key === 'external') return part.label;
  var it = (est.items || []).filter(function (x) { return x.building === building && x.key === part.key; })[0];
  return _rptA36MeasureRowName(it && it.label ? it.label : part.label);
}
// The quantity of an overlap row as text with the fewest decimals (0 to 3) at which the printed division is true: each printed saved / printed base
// rounds to the printed share (4 digits). Display only: no stored value changes. Returns a function: quantity -> text.
function _rptSavOverlapQtyFormat(o) {
  var dpUsed = 3;
  for (var dp = 0; dp <= 3; dp++) {
    var rounded = function (v) { return Number(v.toFixed(dp)); };
    if (o.parts.every(function (p) { return (rounded(p.saved) / rounded(o.base)).toFixed(4) === p.share.toFixed(4); })) {
      dpUsed = dp;
      break;
    }
  }
  return function (v) {
    var r = Number(v.toFixed(dpUsed));
    return (r === 0 ? 0 : r).toLocaleString('en-US', { maximumFractionDigits: dpUsed });
  };
}
// The remaining factor of an overlap row as text: 5 decimals, more only where the printed "base x (1 - left) = saved" is not true at 5 (review round 2, fix 8). Display only.
function _rptSavOverlapLeftText(o, qty) {
  var printedBase = Number(qty(o.base).replace(/,/g, ''));
  for (var dp = 5; dp < 10; dp++) {
    var left = Number(o.remaining.toFixed(dp));
    if (qty(printedBase * (1 - left)) === qty(o.saved) || dp === 9) return o.remaining.toFixed(dp);
  }
}
// An overlap row that saves nothing (every part 0: no base, no saving) says nothing and is not printed (review round 2, fix 10).
function _rptSavOverlapSaves(o) {
  return o.parts.some(function (p) { return p.saved > 0; });
}
function _rptSavOverlapText(o, est, building) {
  var qty = _rptSavOverlapQtyFormat(o);
  var leftText = _rptSavOverlapLeftText(o, qty);
  return (
    (RPT_SAV_USE_WORDS[o.use] || o.use) + ': base ' + qty(o.base) + ' ' + o.unit + (RPT_SAV_BASE_SOURCE[o.use] ? ' (' + RPT_SAV_BASE_SOURCE[o.use] + ')' : '') + '. ' +
    o.parts.map(function (p) { return _rptSavPartLabel(est, building, p) + ' ' + qty(p.saved) + ' / ' + qty(o.base) + ' = share ' + p.share.toFixed(4); }).join('; ') +
    '. Left = ' + o.parts.map(function (p) { return '(1 - ' + p.share.toFixed(4) + ')'; }).join(' x ') + ' = ' + leftText + '. Saved = ' +
    qty(o.base) + ' x (1 - ' + leftText + ') = ' + qty(o.saved) + ' ' + o.unit + '.'
  );
}
function _rptSavYearsText(est, optionName) {
  var t = est.total;
  if (!t || !(t.price > 0) || !(t.usd.likely > 0) || t.years.likely === null) return optionName + ': no payback (it needs a cost and a saving).';
  return (
    optionName + ': ' + _rptSavUsd(t.price) + ' / ' + _rptSavUsd(t.usd.likely) + ' per year = ' + t.years.likely.toFixed(2) + ' years' +
    (est.display ? ' (shown as ' + est.display.years + (est.display.years === 1 ? ' year' : ' years') + ': whole years, at least 1).' : '.')
  );
}

// ── Section 2: Savings Calculation Steps ──
function _rptSavStepsComponents(collected) {
  var comps = [];
  collected.types.forEach(function (t) {
    t.libs.forEach(function (lib) {
      lib.blocks.forEach(function (block) {
        var typeHead = (t.n ? 'No. ' + t.n + ': ' : '') + (block.oppName || t.name) + ', ' + lib.display;
        _rptSavBlockComponents(block, typeHead, collected.projId).forEach(function (c) { comps.push(c); });
      });
    });
  });
  return comps;
}

// ── Section 3: Savings by Library (+ payback) ──
// The line before the first overlap table. Share and left: what the table columns mean. The base of cooling and heating is the HVAC Load Estimate of the library (getEndUse, one
// figure; _pricingEndUseBase), the figure of the scale steps of the measures; the Rules of Thumb split of the bills of the bill year (hvacRuleOfThumbEnduse) stands in only where it has none.
var RPT_SAV_OVERLAP_LEAD = 'Base use is the use of one end use in the year before any measure. Share = what one measure saves / base use. Left = the part of the base still used after all the measures = the product of (1 - share). Saved = base use x (1 - left). The base of cooling and heating is the HVAC Load Estimate of the library. Where the HVAC Load Estimate has no figure for an end use (for example electric heating of a library whose Equipment Matrix shows no electric heat), the Rules of Thumb split of the bills of the bill year stands in. The overlap uses the base printed here.';
function _rptSavLibraryComponents(collected, projId, sd) {
  var comps = [];
  var overlapLeadDone = false;
  collected.options.forEach(function (opt) {
    var est = opt.est;
    var rowsHtml = [];
    var overlapRows = [];
    var T = typeof svMonthlyEstimatedSavings === 'function' ? svMonthlyEstimatedSavings(projId, est) : null;
    // The rows of one library stay together: every row of the library except its last carries the mark data-keep-next. The PDF paginator (_rptSavLayout)
    // keeps the marked row on the page of the row after it, and the Word table writer (_docxTranslateTable) gives it keep-with-next.
    var keepRowsTogether = function (fromIndex) {
      for (var i = fromIndex; i < rowsHtml.length - 1; i++) rowsHtml[i] = rowsHtml[i].replace('<tr>', '<tr data-keep-next="1">');
    };
    _rptSavByLibrary(est.buildings).forEach(function (b) {
      if (!b.hasClaim || !b.hasData) return;
      var libraryFirstRow = rowsHtml.length;
      var display = rptBuildingDisplayName(b.building);
      var mine = est.items.filter(function (it) { return it.building === b.building && it.claimed && !it.exempt && it.hasData; });
      mine.forEach(function (it) {
        rowsHtml.push(_rptSavRow([display, _rptA36OverrideMeasureName(it.label || it.key) || it.label || it.key, _rptSavInt(it.kwh.likely), _rptSavInt(it.therms.likely), _rptSavUsd(it.usd.likely)], [2, 3, 4]));
      });
      var cb = (est.co2 || []).filter(function (c) { return c.building === b.building && c.hasData; })[0] || null;
      var sumKwh = mine.reduce(function (s, it) { return s + it.kwh.likely; }, 0);
      var sumTherms = mine.reduce(function (s, it) { return s + it.therms.likely; }, 0);
      var sumUsd = mine.reduce(function (s, it) { return s + it.usd.likely; }, 0);
      var overlapKwh = b.kwh.likely - (cb ? cb.kwh.likely : 0) - sumKwh;
      var overlapTherms = b.therms.likely - (cb ? cb.therms.likely : 0) - sumTherms;
      var overlapUsd = b.usd.likely - (cb ? cb.usd.likely : 0) - sumUsd;
      // The room CO2 sensors are one of the measures of the overlap (review round 2, M1): their row stands with the measures, each alone.
      if (cb) rowsHtml.push(_rptSavRow([display, 'Room CO2 sensors: occupancy-based ventilation', _rptSavInt(cb.kwh.likely), _rptSavInt(cb.therms.likely), _rptSavUsd(cb.usd.likely)], [2, 3, 4]));
      rowsHtml.push(_rptSavRow([display, 'Overlap adjustment: the measures after the overlap rule less the sum of the measures above', _rptSavInt(overlapKwh), _rptSavInt(overlapTherms), _rptSavUsd(overlapUsd)], [2, 3, 4]));
      rowsHtml.push(_rptSavRow([display, 'Library total (after the overlap)', _rptSavInt(b.kwh.likely), _rptSavInt(b.therms.likely), _rptSavUsd(b.usd.likely)], [2, 3, 4], true));
      var tb = T ? T.buildings.filter(function (x) { return x.building === b.building; })[0] : null;
      var cost = tb ? tb.cost12.reduce(function (x, y) { return x + y; }, 0) : null;
      if (cost > 0) {
        rowsHtml.push(_rptSavRow([display, { html: _escHtml('Utility cost' + (T.year ? ' (' + T.year + ' bills): ' : ': ') + _rptSavUsd(cost) + '. Savings share = ' + _rptSavUsd(b.usd.likely) + ' / ' + _rptSavUsd(cost) + ' = ' + _rptSavPct(b.usd.likely / cost, 1)) }, '', '', ''], [2, 3, 4]));
      }
      keepRowsTogether(libraryFirstRow);
      (b.overlap && b.overlap.likely ? b.overlap.likely : []).filter(_rptSavOverlapSaves).forEach(function (o) {
        var qty = _rptSavOverlapQtyFormat(o);
        var leftText = _rptSavOverlapLeftText(o, qty);
        overlapRows.push(_rptSavRow([display, RPT_SAV_USE_WORDS[o.use] || o.use, qty(o.base) + ' ' + o.unit + (RPT_SAV_BASE_SOURCE[o.use] ? '; ' + RPT_SAV_BASE_SOURCE[o.use] : ''), o.parts.map(function (p) { return _rptSavPartLabel(est, b.building, p) + ': ' + qty(p.saved) + ' / ' + qty(o.base) + ' = ' + p.share.toFixed(4); }).join('; '), leftText + ' left; saved ' + qty(o.base) + ' x (1 - ' + leftText + ') = ' + qty(o.saved) + ' ' + o.unit], []));
      });
    });
    var widths = [140, 254, 90, 90, 110];
    var head = { widths: widths, heads: ['Library', 'Measure', 'kWh/yr', 'therms/yr', 'Dollars/yr'], right: [2, 3, 4] };
    comps.push({
      table: {
        lead: _rptSavParagraph('Dollars = kWh x the electric rate + therms x the gas rate of the library (see the steps of each measure). The overlap adjustment is the library total after the overlap rule less the sum of the measures, each alone.'),
        caption: _escHtml('Savings by Library: ' + opt.name),
        open: _rptSavTableOpen(head.widths, head.heads, head.right),
        rows: rowsHtml,
      },
    });
    var ovHead = { widths: [100, 80, 140, 200, 164], heads: ['Library', 'End use', 'Base use and where it comes from', 'Share of each measure = saved / base', 'Left and saved'], right: [] };
    // The first overlap table says what base, share and left mean, and why a heating or cooling base can differ from a figure on another page.
    var overlapLead = overlapRows.length && !overlapLeadDone ? _rptSavParagraph(RPT_SAV_OVERLAP_LEAD) : '';
    if (overlapRows.length) overlapLeadDone = true;
    if (overlapRows.length) comps.push({ table: { lead: overlapLead, caption: _escHtml('Overlap of measures: ' + opt.name), open: _rptSavTableOpen(ovHead.widths, ovHead.heads, ovHead.right), rows: overlapRows } });
  });
  // Payback of each option.
  var payRows = collected.options.map(function (opt) {
    var t = opt.est.total;
    var ok = t && t.price > 0 && t.usd.likely > 0 && t.years.likely !== null;
    return _rptSavRow([
      opt.name,
      _rptSavUsd(t.price),
      _rptSavUsd(t.usd.likely),
      ok ? _rptSavUsd(t.price) + ' / ' + _rptSavUsd(t.usd.likely) + ' = ' + t.years.likely.toFixed(2) + ' years' + (opt.est.display ? ', shown as ' + opt.est.display.years + (opt.est.display.years === 1 ? ' year' : ' years') : '') : 'No payback: it needs a cost and a saving',
    ], [1, 2]);
  });
  // The optional room CO2 sensors of the Recommended option: their own cost and saving (the estimate of _pricingZoneCo2SavingsEstimate, read through the section summary).
  var optCo2 = sd && sd.optionalCo2 ? sd.optionalCo2.recommended : null;
  var co2Est = optCo2 && optCo2.seqQty > 0 ? optCo2.estimate : null;
  if (co2Est && co2Est.total && co2Est.total.price > 0 && co2Est.total.usd.likely > 0 && co2Est.total.years.likely !== null) {
    var ct = co2Est.total;
    payRows.push(_rptSavRow([
      'Optional CO2 sensors (Recommended option)',
      _rptSavUsd(ct.price),
      _rptSavUsd(ct.usd.likely),
      _rptSavUsd(ct.price) + ' / ' + _rptSavUsd(ct.usd.likely) + ' = ' + ct.years.likely.toFixed(2) + ' years' + (co2Est.display ? ', shown as ' + co2Est.display.years + (co2Est.display.years === 1 ? ' year' : ' years') : ''),
    ], [1, 2]));
  }
  var payHead = { widths: [110, 110, 130, 334], heads: ['Option', 'Option cost', 'Savings per year', 'Payback = cost / savings per year'], right: [1, 2] };
  comps.push({ table: { lead: _rptSavParagraph('Payback is shown in whole years on the Cost Estimate pages (at least 1 year). The dollars there are rounded to the nearest $100.'), caption: 'Payback of each option', open: _rptSavTableOpen(payHead.widths, payHead.heads, payHead.right), rows: payRows } });
  return comps;
}

// ── Section 4: how the months are split ──
function _rptSavMonthComponents(collected, projId, monthRule) {
  var comps = [];
  // The rule of the months is said once here; each library table then carries only its own rates and yearly saving, so more than one library fits a page.
  comps.push({ html: _rptSavParagraph(monthRule + ' The tables below show the result for each option and library: the Share columns show the use of the library in the month; the saved columns add all parts of all measures of the option after the overlap, so a saved value is not the yearly saving x the Share.') });
  collected.options.forEach(function (opt) {
    var T = typeof svMonthlyEstimatedSavings === 'function' ? svMonthlyEstimatedSavings(projId, opt.est) : null;
    if (!T) return;
    _rptSavByLibrary(T.buildings).forEach(function (b) {
      var useKwh = b.useKwh12.reduce(function (x, y) { return x + y; }, 0);
      var useTherms = b.useTherms12.reduce(function (x, y) { return x + y; }, 0);
      var rows = [];
      for (var m = 0; m < 12; m++) {
        rows.push(_rptSavRow([
          RPT_SAV_MONTH_NAMES[m], _rptSavInt(b.useKwh12[m]), useKwh > 0 ? _rptSavPct(b.useKwh12[m] / useKwh, 2) : '', _rptSavInt(b.kwh12[m]),
          _rptSavInt(b.useTherms12[m]), useTherms > 0 ? _rptSavPct(b.useTherms12[m] / useTherms, 2) : '', _rptSavInt(b.therms12[m]), _rptSavUsd(b.usd12[m]),
        ], [1, 2, 3, 4, 5, 6, 7]));
      }
      var sum12 = function (a) { return a.reduce(function (x, y) { return x + y; }, 0); };
      rows.push(_rptSavRow(['Year', _rptSavInt(useKwh), useKwh > 0 ? '100%' : '', _rptSavInt(sum12(b.kwh12)), _rptSavInt(useTherms), useTherms > 0 ? '100%' : '', _rptSavInt(sum12(b.therms12)), _rptSavUsd(sum12(b.usd12))], [1, 2, 3, 4, 5, 6, 7], true));
      var notes = [];
      if (b.thermsFrom) notes.push('Gas use of the months: ' + b.thermsFrom + '.');
      if (b.monthsFrom) notes.push('Months: ' + b.monthsFrom + '.');
      var lead =
        (notes.length ? _rptSavParagraph(notes.join(' ')) : '') +
        _rptSavParagraph('Dollars = kWh x ' + _rptSavRate(b.rate.elec) + '/kWh' + (useTherms > 0 || sum12(b.therms12) !== 0 ? ' + therms x ' + _rptSavRate(b.rate.gas) + '/therm' : '') + '.');
      var head = { widths: [84, 86, 58, 90, 90, 58, 92, 126], heads: ['Month', 'Use, kWh', 'Share', 'Saved, kWh', 'Use, therms', 'Share', 'Saved, therms', 'Saved, dollars'], right: [1, 2, 3, 4, 5, 6, 7] };
      comps.push({ table: { lead: lead, caption: _escHtml(opt.name + ': ' + rptBuildingDisplayName(b.building)), open: _rptSavTableOpen(head.widths, head.heads, head.right), rows: rows } });
    });
  });
  return comps;
}

// ── The pages ──
// rptPagesProposalSavings(startN, d) -> an array of page strings (rptPage), or [] when the project has no savings estimate. The caller gates on
// _rptProposalShowSavings. Sections: the page label of each page names its section.
function rptPagesProposalSavings(startN, d) {
  var sd = typeof _rptA36ProposalSummaryData === 'function' ? _rptA36ProposalSummaryData(d) : null;
  var collected = _rptSavCollect(d, sd);
  if (!collected.options.length) return [];
  var projId = d.project.id;
  var fakeData = { project: { client: d.project.name }, period: { label: '', reportDate: d.rawDate } };
  var sum = { example: _rptSavExample(collected, sd, projId) };
  // The rule of the months is printed in full once, where it is first used: on the Monthly Estimated Savings pages of the cost pages when they are in the document, else here.
  var monthRule = d._a36ShowMonthly !== false && typeof _rptA36FirstMonthlyTier === 'function' && _rptA36FirstMonthlyTier(sd, projId) ? RPT_SAV_MONTH_RULE_SHORT : RPT_SAV_MONTH_RULE;
  var sections = [
    { title: 'How the Savings Are Estimated', comps: _rptSavHowComponents(sum, monthRule) },
    { title: 'Savings Calculation Steps', comps: _rptSavStepsComponents(collected) },
    { title: 'Savings by Library', comps: _rptSavLibraryComponents(collected, projId, sd) },
  ];
  if (d._a36ShowMonthly !== false) sections.push({ title: 'Monthly Estimated Savings: How the Months Are Split', comps: _rptSavMonthComponents(collected, projId, monthRule) });
  var out = [];
  var pageN = startN;
  sections.forEach(function (sec) {
    if (!sec.comps.length) return;
    _rptSavLayout(sec.title, sec.comps).forEach(function (body) {
      out.push(rptPage(pageN, 'Service Proposal: Savings', body, { hideIntHdr: true, data: fakeData, label: 'Page ' + pageN + ' — ' + sec.title }));
      pageN++;
    });
  });
  return out;
}
