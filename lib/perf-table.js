// lib/perf-table.js — Shared Meter Performance table rendering (canonical source)
// Depends on: savings.js (getMeterSavings) only. This file does NO savings math of its own:
// every usage, rate and dollar figure below is a row returned by getMeterSavings (WP-04), so the
// table, the dashboards, the reports and the portal cannot disagree. It only chooses columns,
// formats numbers and adds up the rows it shows.
//
// Used by: renderPerfPane (Meter Performance tab) and report generation.
// This is THE one source of truth for the Meter Performance table.

function buildMeterPerfTableHTML(m, bills, incl, opts) {
  opts = opts || {};
  var mode = opts.mode || 'tab'; // 'tab' or 'report'
  // allow callers to set distinct id; callers build it from stored building/meter ids, so keep only id-safe characters (no attribute break-out)
  var wrapperId = String(opts.wrapperId || 'perf-table-wrap').replace(/[^\w-]/g, '_');
  var filterYMs = opts.filterYMs || null; // null = all post-baseline, or array of YYYY-MM

  var bl = m.baseline;
  if (!bl || !bl.months || bl.months.length < 3) return { html: '', rows: [], incompleteMonths: [] };

  var isElec = m.commodity === 'Electric';
  var isPropane = m.commodity === 'Propane';
  var isGas = m.commodity === 'Gas';
  var unit = isElec ? 'kWh' : isPropane ? 'Gal' : isGas ? 'Therms' : 'Units';
  var costUnitLabel = isPropane ? 'Gallon' : isGas ? 'Therm' : '';

  // The one savings function. A project with no Service Agreement gets the same rows with
  // every dollar at 0 (usage and rate columns still show). opts.effectiveRows = the
  // normal-weather view (Meter Performance tab); it changes the prediction only.
  var savResult = getMeterSavings(m, bills, incl, opts.projId, opts.bldgId, { effectiveRows: opts.effectiveRows });
  var savRows = savResult.rows || [];
  if (filterYMs) {
    savRows = savRows.filter(function (r) {
      return filterYMs.includes(r.ym);
    });
  }
  if (!savRows.length) return { html: '', rows: [], incompleteMonths: [] };

  var monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var rowData = savRows.map(function (r) {
    // actUsage null = no bill usage for this month (a pinned month): saved/% show a dash, not 0.
    // The units saved are the row field unitsSaved of getMeterSavings (computations/savings.js), the same quantity it books into unitsByYM
    // where a contract and a rate exist. Never baseline minus actual figured here.
    var sav = r.actUsage == null ? null : r.unitsSaved;
    var parts = r.ym.split('-');
    return {
      ym: r.ym,
      label: monthNames[parseInt(parts[1]) - 1] + ' ' + parts[0],
      normDays: r.normDays,
      expUsage: r.expUsage,
      rawUsage: r.actUsage,
      sav: sav,
      savPc: sav == null ? null : r.expUsage > 0 ? (sav / r.expUsage) * 100 : null, // baseline 0: percent undefined, shown as a dash
      kwhRate: r.kwhRate,
      kwhCostSav: r.kwhCostSav,
      thermRate: r.unitRate,
      thermCostSav: isElec ? 0 : r.savings,
      blExpKW: r.blExpKW,
      demKW: r.demKW,
      // Report: the kW the savings compare (Actual kW). Site tab: the Billed kW as printed on the bills (header "Billed kW (as printed)").
      bilKW: mode === 'report' ? r.bilKW : r.billedKwPrinted || 0,
      moKwRate: r.kwRate,
      kwCostSav: r.kwCostSav,
      totalCostSav: isElec ? r.savings : 0,
      savings: r.savings,
      pinned: r.pinned,
      rateIncomplete: r.rateIncomplete,
      rateReason: r.rateReason,
      weatherMissing: !!r.weatherMissing,
    };
  });

  // Presented (printed) figures: opts.printed(monthYmOrTotal, column) returns the number the client saw
  // for that cell, or undefined. Only the report of a presented period passes it (app/report-printed.js).
  var pv = typeof opts.printed === 'function' ? opts.printed : null;
  var pvn = function (key, col, fb) {
    var v = pv ? pv(key, col) : undefined;
    return typeof v === 'number' && isFinite(v) ? v : fb;
  };
  if (pv) {
    rowData.forEach(function (d) {
      d.normDays = pvn(d.ym, 'days', d.normDays);
      d.expUsage = pvn(d.ym, 'baseline', d.expUsage);
      d.rawUsage = pvn(d.ym, 'actual', d.rawUsage);
      d.sav = pvn(d.ym, 'saved', d.sav);
      d.savPc = pvn(d.ym, 'pct', d.savPc);
      d.kwhRate = pvn(d.ym, 'per_kwh', d.kwhRate);
      d.kwhCostSav = pvn(d.ym, 'kwh_sav_dollars', d.kwhCostSav);
      d.thermRate = pvn(d.ym, 'per_unit', d.thermRate);
      d.thermCostSav = pvn(d.ym, 'cost_sav_dollars', d.thermCostSav);
      d.blExpKW = pvn(d.ym, 'bl_kw', d.blExpKW);
      d.demKW = pvn(d.ym, 'act_kw', d.demKW);
      d.bilKW = pvn(d.ym, 'bld_kw', d.bilKW);
      d.moKwRate = pvn(d.ym, 'per_kw', d.moKwRate);
      d.kwCostSav = pvn(d.ym, 'kw_sav_dollars', d.kwCostSav);
      d.totalCostSav = pvn(d.ym, 'total_dollars', d.totalCostSav);
    });
  }

  // a67db8ce: only treat a row as a FALSE $0 when the rate gap actually zeroed the
  // displayed total (d.savings === 0). A month with one real rate (e.g. kWh) and one
  // missing rate (e.g. kW) still shows a real, non-zero, unmodified number — that must
  // not be hidden or excluded; only a bare, unexplained $0.00 is the bug this fixes.
  var _isFalseZero = function (d) {
    return d.rateIncomplete && d.savings === 0;
  };

  // Client documents (mode 'report') never show a data-quality label — a false-zero
  // month is left out of the report table and its total entirely instead ("leave the
  // month out of the total, and list the fix on the site"). The site (mode 'tab')
  // keeps the month and renders an explicit warning row in its place. Either way the
  // month is not a data row, so it is left out of every column of the Total row too
  // (Days, usage and dollars foot to the rows the reader can see - WP-04, math-02 H2).
  var dataRows = rowData.filter(function (d) {
    return !_isFalseZero(d);
  });
  // Report (v253): a printed use change is the printed actual minus the printed baseline (each shown rounded to a whole number).
  // The percent keeps the exact values (savPc is set above). A printed (presented) figure keeps its own value.
  var rptShownSav = function (d) {
    return d.rawUsage == null || d.expUsage == null ? d.sav : Math.round(d.expUsage) - Math.round(d.rawUsage);
  };
  // The exact saved use of each row (baseline minus actual, before the printed whole-number difference) feeds the Total row percent.
  rowData.forEach(function (d) {
    d.savX = d.sav;
    d.expX = d.expUsage;
  });
  // Report (v256): the usage columns and the billed kW columns are printed through _rptShownRows (lib/formatting.js), the one rule
  // for rows that add to a total: the printed rows add to the Total row, and the Total row keeps its true (rounded) value.
  // A no-usage month is not a data row of the usage columns (a dash is printed, nothing is summed).
  if (mode === 'report' && !pv) {
    var useRows = dataRows.filter(function (d) {
      return d.rawUsage != null;
    });
    var shExp = _rptShownRows(useRows.map(function (d) { return d.expUsage || 0; }));
    var shAct = _rptShownRows(useRows.map(function (d) { return d.rawUsage || 0; }));
    // opts.shownUse (v258): the printed months of the building (app/report-engine.js _rptShown), used when this meter is the
    // only meter of its fuel and every row has one; the months then read the same on every page.
    var su = opts.shownUse;
    var useAll =
      su &&
      useRows.length &&
      useRows.every(function (d) {
        return su.exp[d.ym] != null && su.act[d.ym] != null;
      });
    useRows.forEach(function (d, i) {
      d.expUsage = useAll ? su.exp[d.ym] : shExp[i];
      d.rawUsage = useAll ? su.act[d.ym] : shAct[i];
    });
    var shBlKw = _rptShownRows(dataRows.map(function (d) { return d.blExpKW || 0; }), 1);
    var shBilKw = _rptShownRows(dataRows.map(function (d) { return d.bilKW || 0; }), 1);
    dataRows.forEach(function (d, i) {
      d.blExpKW = shBlKw[i];
      d.bilKW = shBilKw[i];
    });
    rowData.forEach(function (d) {
      d.sav = rptShownSav(d);
    });
  }
  // Report (Matt, 2026-11-08): the kWh $ and kW $ cents of an electricity month add to the Total $ cents printed beside them.
  // The total is the exact savings; the two parts round down and the cents still owed go to the larger fractions.
  if (mode === 'report' && isElec && !pv) {
    dataRows.forEach(function (d) {
      var parts = [(d.kwhCostSav || 0) * 100, (d.kwCostSav || 0) * 100];
      var fl = parts.map(function (v) {
        return Math.floor(v);
      });
      var owed = Math.round((d.savings || 0) * 100) - fl[0] - fl[1];
      if (Math.abs(owed) > 2) return;
      var order = [0, 1].sort(function (a, c) {
        return parts[c] - fl[c] - (parts[a] - fl[a]) || a - c;
      });
      for (var k = 0; k < Math.abs(owed); k++) fl[order[owed > 0 ? k : 1 - k]] += owed > 0 ? 1 : -1;
      d.kwhCostSav = fl[0] / 100;
      d.kwCostSav = fl[1] / 100;
    });
  }

  // Detect which columns have data
  var hasExpKW = false,
    hasKwData = false,
    hasBilKW = false,
    hasKwCostSav = false;
  var hasKwhCostSav = false,
    hasGasCostSav = false,
    hasTotalCostSav = false;
  if (isElec) {
    hasKwhCostSav = true;
    hasTotalCostSav = true;
    hasKwData = rowData.some(function (d) {
      return d.demKW > 0;
    });
    hasBilKW = rowData.some(function (d) {
      return d.bilKW > 0;
    });
    hasExpKW = rowData.some(function (d) {
      return d.blExpKW > 0;
    });
    hasKwCostSav = hasExpKW || hasKwData;
    // Report: one column set for every electricity meter. Its "Actual kW" column is the kW the savings use, so the
    // metered-demand column is not printed and no meter has an extra column.
    if (mode === 'report') {
      hasBilKW = rowData.some(function (d) {
        return d.bilKW > 0 || d.demKW > 0;
      });
      hasKwData = false;
    }
    // Hide Billed kW if it always equals Demand kW
    if (mode !== 'report' && hasBilKW && hasKwData) {
      var allSame = rowData.every(function (d) {
        return Math.abs(d.demKW - d.bilKW) <= 0.01;
      });
      if (allSame) hasBilKW = false;
    }
  } else {
    hasGasCostSav = true; // gas/propane: therm savings IS total savings
  }

  // Columns printed. Each column of the table has its own switch; the defaults are the columns detected above.
  var colDays = true,
    colKwhRate = hasKwhCostSav,
    colKwhSav = hasKwhCostSav,
    colGasRate = hasGasCostSav,
    colGasSav = hasGasCostSav,
    colKwRate = hasKwCostSav,
    colKwSav = hasKwCostSav;
  // Presented look (opts.presentedLook: the earlier presented reports, app/report-printed.js _rptPresentedLook): the table prints the
  // columns the presented document printed, no more. A column is printed when the presented record holds at least one cell of it
  // (the total row or a month): the cells hold the figures, so no column shows a current-method figure the client never saw
  // (the kWh $ and kW $ parts of a month do not add to the pinned Total $ saved when only the total was printed).
  // The kW columns are the presented ones: Actual kW (act_kw) and Billed kW (bld_kw) as printed, each its own column.
  var presentedCols = !!(pv && opts.presentedLook);
  var cellPrinted = function (col) {
    return (
      pvn('Total', col, null) !== null ||
      rowData.some(function (d) {
        return pvn(d.ym, col, null) !== null;
      })
    );
  };
  if (presentedCols) {
    colDays = cellPrinted('days');
    colKwhRate = isElec && cellPrinted('per_kwh');
    colKwhSav = isElec && cellPrinted('kwh_sav_dollars');
    colGasRate = !isElec && cellPrinted('per_unit');
    colGasSav = !isElec && cellPrinted('cost_sav_dollars');
    hasExpKW = isElec && cellPrinted('bl_kw');
    hasKwData = isElec && cellPrinted('act_kw');
    hasBilKW = isElec && cellPrinted('bld_kw');
    colKwRate = isElec && cellPrinted('per_kw');
    colKwSav = isElec && cellPrinted('kw_sav_dollars');
    hasTotalCostSav = isElec && cellPrinted('total_dollars');
  }

  // Colors
  var emColor = mode === 'tab' ? 'var(--em)' : '#1e8449';
  var dangerColor = mode === 'tab' ? 'var(--danger)' : '#c0392b';
  var mutedColor = mode === 'tab' ? 'var(--text2)' : 'var(--rpt-page-text)'; // report: black text in every cell (v252)
  var violetColor = mode === 'tab' ? 'var(--violet)' : '#7d3c98';
  var borderColor = mode === 'tab' ? 'var(--border2)' : '#bbb';
  var bgColor = mode === 'tab' ? 'var(--s1)' : '#f5f5f5';
  var borderLine = mode === 'tab' ? 'var(--border)' : '#ccc';

  // A printed zero saving (a month with no baseline and no use) prints green with a plus sign, "+0", "+0.0%" and "$0.00", as the presented document did.
  var printedZero = function (v, d) {
    return presentedCols && savingsShown(v, d) === 0;
  };
  var savColor = function (v, d) {
    if (printedZero(v, d)) return emColor;
    return savingsSignColor(v, d, emColor, dangerColor, mode === 'tab' ? 'var(--text)' : 'var(--rpt-page-text)');
  };
  var costSign = function (v, d) {
    return savingsSign(v, d, true);
  };
  var savSign = function (v, d) {
    return printedZero(v, d) ? '+' : savingsSign(v, d);
  };
  var fmtN = function (v, d) {
    if (d === undefined) d = 0;
    return Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  };
  // A presented table whose printed dollar cells are all whole dollars prints whole dollars ("-$552"), as the document did.
  var wholeDollars =
    presentedCols &&
    ['kwh_sav_dollars', 'cost_sav_dollars', 'kw_sav_dollars', 'total_dollars'].every(function (col) {
      return ['Total'].concat(rowData.map(function (d) { return d.ym; })).every(function (key) {
        var cell = pvn(key, col, null);
        return cell === null || Number.isInteger(cell);
      });
    }) &&
    ['kwh_sav_dollars', 'cost_sav_dollars', 'kw_sav_dollars', 'total_dollars'].some(function (col) {
      return cellPrinted(col);
    });
  var fmtC = function (v) {
    var dec = wholeDollars ? 0 : 2;
    return Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  };

  // Total row = SUM of the data rows shown above it, column by column.
  var sumTotalSav = 0,
    sumKwhSav = 0,
    sumKwSav = 0,
    sumThermSav = 0;
  var sumExpUsage = 0;
  var sumExpX = 0; // the exact baseline of the rows (the Total percent divides by it)
  var sumRawUsage = 0;
  var sumUnitSav = 0;
  var sumUnitSavX = 0;
  var sumExpKW = 0;
  var sumActKW = 0;
  var sumBilKW = 0;
  var sumNormDays = 0;
  // Report: a dollar column total is the sum of the cent values printed above it (the cells foot to the total).
  var rpt = mode === 'report';
  var _c2 = function (v) {
    return rpt ? Math.round((v || 0) * 100) / 100 : v;
  };
  dataRows.forEach(function (d) {
    sumTotalSav += _c2(d.savings);
    sumKwhSav += _c2(d.kwhCostSav);
    sumKwSav += _c2(d.kwCostSav);
    sumThermSav += _c2(d.thermCostSav);
    sumExpUsage += d.rawUsage == null ? 0 : d.expUsage || 0; // no-usage month: baseline shows a dash and is not summed
    sumExpX += d.rawUsage == null ? 0 : d.expX || 0;
    sumRawUsage += d.rawUsage || 0;
    sumUnitSav += d.sav || 0;
    sumUnitSavX += d.savX || 0;
    sumExpKW += d.blExpKW || 0;
    sumActKW += d.demKW || 0;
    sumBilKW += d.bilKW || 0;
    sumNormDays += d.normDays || 0;
  });
  // The printed total row wins over the sum of the rows (a printed document can differ by a rounding step).
  sumNormDays = pvn('Total', 'days', sumNormDays);
  sumExpUsage = pvn('Total', 'baseline', sumExpUsage);
  sumRawUsage = pvn('Total', 'actual', sumRawUsage);
  // The Total percent is the exact saved use over the exact baseline: the same values as every row percent and as the
  // use change percent of the building summary pages (one computation for each building and fuel).
  var sumUnitSavExact = sumUnitSavX;
  // Report: the Total row change is the printed total baseline minus the printed total actual.
  sumUnitSav = pvn('Total', 'saved', rpt && !pv ? Math.round(sumExpUsage) - Math.round(sumRawUsage) : sumUnitSav);
  sumKwhSav = pvn('Total', 'kwh_sav_dollars', sumKwhSav);
  sumThermSav = pvn('Total', 'cost_sav_dollars', sumThermSav);
  sumExpKW = pvn('Total', 'bl_kw', sumExpKW);
  sumActKW = pvn('Total', 'act_kw', sumActKW);
  sumBilKW = pvn('Total', 'bld_kw', sumBilKW);
  sumKwSav = pvn('Total', 'kw_sav_dollars', sumKwSav);
  sumTotalSav = pvn('Total', 'total_dollars', sumTotalSav);
  var sumPctDen = pv ? sumExpUsage : sumExpX;
  var sumPct = pvn('Total', 'pct', sumPctDen > 0 ? (sumUnitSavExact / sumPctDen) * 100 : null);

  // Table classes
  var tblClass = mode === 'tab' ? 'ma-tbl' : 'rpt-table rpt-table-compact' + (presentedCols ? ' rpt-mp-dense' : '');
  var numClass = mode === 'tab' ? 'mono num' : 'rpt-n';
  var lblClass = mode === 'tab' ? 'lbl' : '';
  var fontSize = mode === 'report' ? 'font-size:11px;width:100%;table-layout:fixed;' : '';
  var kwDp = presentedCols ? 4 : rpt ? 1 : 4; // report: kW with one decimal; presented look: four decimals as printed (the total row keeps one)

  // Abbreviated headers for report mode to prevent column overflow. This table can run to 16
  // narrow columns at 6.5px print font (see fontSize above) -- the BL/Act/Sav $ abbreviations
  // are a deliberate, documented width tradeoff, out of scope for the 2026-09-24 header-overflow
  // fix (task 5b) to unwind without a full column-width re-tuning pass. The one piece that IS
  // in scope: 'kWh' must print in its real case even under this table's all-caps <th> styling
  // (same _rptUnit() fix as report-engine.js's own tables) -- mixed-case is never wider than the
  // all-caps rendering it replaces, so this cannot introduce new overflow.
  var _kwhHdr = typeof _rptUnit === 'function' ? _rptUnit('kWh') : 'kWh';
  // Report headers are whole words; a unit stays with its label on one line (no-break spaces).
  var NB = '&nbsp;';
  var BR = '<br>';
  var H_MONTH = 'Month';
  var H_NDAYS = rpt ? 'Days' : 'Normalized Days';
  // Propane is deliveries, not use: the report names the column "delivered gal" (v252).
  var H_UNIT = unit === 'kWh' ? _kwhHdr : unit;
  var propaneWord = (opts && opts.propaneWord) || 'delivered'; // the report passes 'used' for the spread propane use (_rptPropaneUseWord)
  var H_BL_USAGE = rpt ? 'Baseline' + BR + (isPropane ? propaneWord + BR : '') + H_UNIT : 'Baseline ' + unit;
  var H_ACT_USAGE = rpt ? 'Actual' + BR + (isPropane ? propaneWord + BR : '') + H_UNIT : 'Actual ' + unit;
  var H_SAVED = rpt ? (unit === 'kWh' ? _kwhHdr : unit) + BR + 'saved' : (unit === 'kWh' ? _kwhHdr : unit) + ' Saved';
  var H_PCT = rpt ? 'Saved' + BR + '%' : '%';
  var H_KWH_RATE = rpt ? '$/' + _kwhHdr : 'Actual $/kWh';
  var H_KWH_SAV = rpt ? _kwhHdr + NB + '$' + BR + 'saved' : 'kWh Savings ($)';
  var H_GAS_RATE = rpt ? '$/' + costUnitLabel : 'Actual $/' + costUnitLabel;
  var H_GAS_SAV = rpt ? costUnitLabel + NB + '$' + BR + 'saved' : costUnitLabel + ' Savings ($)';
  // The kW of every month is Actual kW (getMonthSavingsKw, computations/rates.js).
  var H_BL_KW = presentedCols ? 'BL' + NB + 'KW' : rpt ? 'Baseline' + NB + 'kW' : 'Baseline kW';
  var H_ACT_KW = presentedCols ? 'ACT' + NB + 'KW' : rpt ? 'Actual' + BR + 'kW' : 'Actual kW';
  var H_BIL_KW = presentedCols ? 'BLD' + NB + 'KW' : rpt ? 'Actual' + NB + 'kW' : 'Billed kW (as printed)';
  var H_KW_RATE = rpt ? '$/kW' : 'Actual $/kW';
  var H_KW_SAV = rpt ? 'kW' + NB + '$' + BR + 'saved' : 'kW Savings ($)';
  var H_TOTAL = rpt ? 'Total' + NB + '$' + BR + 'saved' : 'Total Savings ($)';
  // The presented table with the rate columns (the Q2 form) carries the document's own column heads (short, so 14 columns fit the page).
  if (presentedCols && colDays) {
    var hUnit = H_UNIT;
    var hCost = isPropane ? 'Gallon' : 'Therm';
    H_BL_USAGE = 'BL ' + hUnit;
    H_ACT_USAGE = 'ACT ' + hUnit;
    H_SAVED = hUnit + ' Saved';
    H_PCT = '%';
    H_KWH_RATE = '$/' + hUnit;
    H_KWH_SAV = hUnit + ' Saved $';
    H_GAS_RATE = '$/' + hCost;
    H_GAS_SAV = hCost + ' Saved $';
    H_KW_RATE = '$/kW';
    H_KW_SAV = 'kW Saved $';
    H_TOTAL = 'Total $';
  }

  // Presented look: the widths of the printed columns (percent of the table, shares of the columns shown) so every column fits the page.
  var presentedColgroup = '';
  if (presentedCols) {
    var colShares = [colDays ? 8.2 : 12];
    if (colDays) colShares.push(5.1);
    if (colDays) colShares.push(7, 7, 7, 6.5);
    else colShares.push(14, 14, 14, 12);
    if (colKwhRate) colShares.push(7.9);
    if (colKwhSav) colShares.push(8.5);
    if (colGasRate) colShares.push(8.5);
    if (colGasSav) colShares.push(colDays ? 8.5 : 14);
    if (hasExpKW) colShares.push(7.8);
    if (hasKwData) colShares.push(7.8);
    if (hasBilKW) colShares.push(7.8);
    if (colKwRate) colShares.push(6.1);
    if (colKwSav) colShares.push(8.5);
    if (hasTotalCostSav) colShares.push(colDays ? 9.2 : 14);
    var shareSum = colShares.reduce(function (a, c) {
      return a + c;
    }, 0);
    presentedColgroup =
      '<colgroup>' +
      colShares
        .map(function (w) {
          return '<col style="width:' + ((w / shareSum) * 100).toFixed(2) + '%">';
        })
        .join('') +
      '</colgroup>';
  }

  // Build header
  var hdr =
    '<tr>' +
    '<th class="' +
    lblClass +
    '">' +
    H_MONTH +
    '</th>' +
    (colDays ? '<th class="' + numClass + '">' + H_NDAYS + '</th>' : '') +
    '<th class="' +
    numClass +
    '">' +
    H_BL_USAGE +
    '</th>' +
    '<th class="' +
    numClass +
    '">' +
    H_ACT_USAGE +
    '</th>' +
    '<th class="' +
    numClass +
    '">' +
    H_SAVED +
    '</th>' +
    '<th class="' +
    numClass +
    '">' +
    H_PCT +
    '</th>';
  if (colKwhRate) hdr += '<th class="' + numClass + '">' + H_KWH_RATE + '</th>';
  if (colKwhSav) hdr += '<th class="' + numClass + '">' + H_KWH_SAV + '</th>';
  if (colGasRate) hdr += '<th class="' + numClass + '">' + H_GAS_RATE + '</th>';
  if (colGasSav) hdr += '<th class="' + numClass + '">' + H_GAS_SAV + '</th>';
  if (hasExpKW) hdr += '<th class="' + numClass + '">' + H_BL_KW + '</th>';
  if (hasKwData) hdr += '<th class="' + numClass + '">' + H_ACT_KW + '</th>';
  if (hasBilKW) hdr += '<th class="' + numClass + '">' + H_BIL_KW + '</th>';
  if (colKwRate) hdr += '<th class="' + numClass + '">' + H_KW_RATE + '</th>';
  if (colKwSav) hdr += '<th class="' + numClass + '">' + H_KW_SAV + '</th>';
  if (hasTotalCostSav) hdr += '<th class="' + numClass + '">' + H_TOTAL + '</th>';
  hdr += '</tr>';
  // Total column count — used to span the incomplete-rate warning row below.
  var colCount =
    5 +
    (colDays ? 1 : 0) +
    (colKwhRate ? 1 : 0) +
    (colKwhSav ? 1 : 0) +
    (colGasRate ? 1 : 0) +
    (colGasSav ? 1 : 0) +
    (hasExpKW ? 1 : 0) +
    (hasKwData ? 1 : 0) +
    (hasBilKW ? 1 : 0) +
    (colKwRate ? 1 : 0) +
    (colKwSav ? 1 : 0) +
    (hasTotalCostSav ? 1 : 0);

  // Build rows
  var rowsHTML = '';
  (rpt ? dataRows : rowData).forEach(function (d) {
    if (!rpt && _isFalseZero(d)) {
      rowsHTML +=
        '<tr style="background:rgba(230,126,34,0.12)">' +
        '<td class="' +
        lblClass +
        '">' +
        d.label +
        '</td>' +
        '<td class="' +
        numClass +
        '" colspan="' +
        (colCount - 1) +
        '" style="text-align:left;color:var(--warn,#e67e22);font-weight:600">' +
        (d.weatherMissing
          ? '⚠ Weather not yet available for this month — left out of the savings until it is'
          : '⚠ Rate unavailable this month (' + d.rateReason + ') — savings excluded from the total, not shown as $0.00') +
        '</td>' +
        '</tr>';
      return;
    }
    rowsHTML +=
      '<tr>' +
      '<td class="' +
      lblClass +
      '">' +
      d.label +
      '</td>' +
      (colDays ? '<td class="' + numClass + '">' + (d.normDays == null ? '&mdash;' : d.normDays) + '</td>' : '') +
      '<td class="' +
      numClass +
      '" style="color:' +
      mutedColor +
      '">' +
      (d.rawUsage == null ? '&mdash;' : fmtN(d.expUsage)) +
      '</td>' +
      '<td class="' +
      numClass +
      '">' +
      (d.rawUsage == null ? '&mdash;' : fmtN(d.rawUsage)) +
      '</td>' +
      '<td class="' +
      numClass +
      '" style="color:' +
      savColor(d.sav, 0) +
      '">' +
      (d.sav == null ? '&mdash;' : savSign(d.sav, 0) + fmtN(Math.abs(d.sav))) +
      '</td>' +
      '<td class="' +
      numClass +
      '" style="color:' +
      savColor(d.savPc, 1) +
      '">' +
      (d.savPc == null ? '&mdash;' : savSign(d.savPc, 1) + Math.abs(d.savPc).toFixed(1) + '%') +
      '</td>';
    if (colKwhRate) {
      rowsHTML +=
        '<td class="' +
        numClass +
        '" style="color:' +
        mutedColor +
        '">' +
        (d.kwhRate > 0 ? '$' + d.kwhRate.toFixed(rpt && !presentedCols ? 4 : 5) : '&mdash;') +
        '</td>';
    }
    if (colKwhSav) {
      rowsHTML +=
        '<td class="' +
        numClass +
        '" style="color:' +
        savColor(d.kwhCostSav, 2) +
        ';font-weight:600">' +
        (d.kwhRate > 0 ? costSign(d.kwhCostSav, 2) + '$' + fmtC(d.kwhCostSav) : '&mdash;') +
        '</td>';
    }
    if (colGasRate) {
      rowsHTML +=
        '<td class="' +
        numClass +
        '" style="color:' +
        mutedColor +
        '">' +
        (d.thermRate > 0 ? '$' + d.thermRate.toFixed(4) : '&mdash;') +
        '</td>';
    }
    if (colGasSav) {
      rowsHTML +=
        '<td class="' +
        numClass +
        '" style="color:' +
        savColor(d.thermCostSav, 2) +
        ';font-weight:600">' +
        (d.thermRate > 0 || d.pinned || (mode === 'report' && d.rawUsage != null) ? costSign(d.thermCostSav, 2) + '$' + fmtC(d.thermCostSav) : '&mdash;') +
        '</td>';
    }
    if (hasExpKW) {
      rowsHTML +=
        '<td class="' +
        numClass +
        '" style="color:' +
        mutedColor +
        '">' +
        (d.blExpKW > 0
          ? d.blExpKW.toLocaleString('en-US', { minimumFractionDigits: kwDp, maximumFractionDigits: kwDp })
          : '&mdash;') +
        '</td>';
    }
    if (hasKwData) {
      rowsHTML +=
        '<td class="' +
        numClass +
        '">' +
        (d.demKW > 0
          ? d.demKW.toLocaleString('en-US', { minimumFractionDigits: kwDp, maximumFractionDigits: kwDp })
          : '&mdash;') +
        '</td>';
    }
    if (hasBilKW) {
      rowsHTML +=
        '<td class="' +
        numClass +
        '">' +
        ((rpt && !presentedCols && !(d.bilKW > 0) ? d.demKW : d.bilKW) > 0
          ? (rpt && !presentedCols && !(d.bilKW > 0) ? d.demKW : d.bilKW).toLocaleString('en-US', { minimumFractionDigits: kwDp, maximumFractionDigits: kwDp })
          : '&mdash;') +
        '</td>';
    }
    if (colKwRate) {
      rowsHTML +=
        '<td class="' +
        numClass +
        '" style="color:' +
        mutedColor +
        '">' +
        (d.moKwRate > 0 ? '$' + d.moKwRate.toFixed(presentedCols ? 2 : 4) : '&mdash;') +
        '</td>';
    }
    if (colKwSav) {
      rowsHTML +=
        '<td class="' +
        numClass +
        '" style="color:' +
        savColor(d.kwCostSav, 2) +
        ';font-weight:600">' +
        (d.moKwRate > 0 ? costSign(d.kwCostSav, 2) + '$' + fmtC(d.kwCostSav) : '&mdash;') +
        '</td>';
    }
    if (hasTotalCostSav) {
      rowsHTML +=
        '<td class="' +
        numClass +
        '" style="color:' +
        savColor(d.totalCostSav, 2) +
        ';font-weight:700">' +
        costSign(d.totalCostSav, 2) +
        '$' +
        fmtC(d.totalCostSav) +
        '</td>';
    }
    rowsHTML += '</tr>';
  });

  // Sum row
  var sumRow =
    '<tr style="border-top:2px solid ' +
    borderColor +
    ';background:' +
    bgColor +
    ';font-weight:700">' +
    '<td class="' +
    lblClass +
    '" style="' +
    (rpt ? 'text-align:left;font-weight:700;text-transform:none' : 'text-align:right;font-weight:800;text-transform:uppercase;font-size:10px;letter-spacing:.5px') +
    '">Total</td>' +
    (colDays ? '<td class="' + numClass + '" style="font-weight:700">' + sumNormDays + '</td>' : '') +
    '<td class="' +
    numClass +
    '" style="color:' +
    mutedColor +
    ';font-weight:700">' +
    fmtN(sumExpUsage) +
    '</td>' +
    '<td class="' +
    numClass +
    '" style="font-weight:700">' +
    fmtN(sumRawUsage) +
    '</td>' +
    '<td class="' +
    numClass +
    '" style="color:' +
    savColor(sumUnitSav, 0) +
    ';font-weight:700">' +
    savSign(sumUnitSav, 0) +
    fmtN(Math.abs(sumUnitSav)) +
    '</td>' +
    '<td class="' +
    numClass +
    '" style="color:' +
    savColor(sumPct, 1) +
    ';font-weight:700">' +
    (sumPct !== null ? savSign(sumPct, 1) + Math.abs(sumPct).toFixed(1) + '%' : '&mdash;') +
    '</td>';
  if (colKwhRate) sumRow += '<td class="' + numClass + '"></td>';
  if (colKwhSav)
    sumRow +=
      '<td class="' +
      numClass +
      '" style="color:' +
      savColor(sumKwhSav, 2) +
      ';font-weight:700">' +
      costSign(sumKwhSav, 2) +
      '$' +
      fmtC(sumKwhSav) +
      '</td>';
  if (colGasRate) sumRow += '<td class="' + numClass + '"></td>';
  if (colGasSav)
    sumRow +=
      '<td class="' +
      numClass +
      '" style="color:' +
      savColor(sumThermSav, 2) +
      ';font-weight:700">' +
      costSign(sumThermSav, 2) +
      '$' +
      fmtC(sumThermSav) +
      '</td>';
  if (hasExpKW)
    sumRow +=
      '<td class="' +
      numClass +
      '" style="color:' +
      mutedColor +
      ';font-weight:700">' +
      (sumExpKW > 0
        ? sumExpKW.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
        : '&mdash;') +
      '</td>';
  if (hasKwData)
    sumRow +=
      '<td class="' +
      numClass +
      '" style="font-weight:700">' +
      (sumActKW > 0
        ? sumActKW.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
        : '&mdash;') +
      '</td>';
  if (hasBilKW)
    sumRow +=
      '<td class="' +
      numClass +
      '" style="font-weight:700">' +
      (sumBilKW > 0
        ? sumBilKW.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
        : '&mdash;') +
      '</td>';
  if (colKwRate) sumRow += '<td class="' + numClass + '"></td>'; // $/kW rate
  if (colKwSav)
    sumRow +=
      '<td class="' +
      numClass +
      '" style="color:' +
      savColor(sumKwSav, 2) +
      ';font-weight:700">' +
      costSign(sumKwSav, 2) +
      '$' +
      fmtC(sumKwSav) +
      '</td>';
  if (hasTotalCostSav)
    sumRow +=
      '<td class="' +
      numClass +
      '" style="color:' +
      savColor(sumTotalSav, 2) +
      ';font-weight:700">' +
      costSign(sumTotalSav, 2) +
      '$' +
      fmtC(sumTotalSav) +
      '</td>';
  sumRow += '</tr>';

  var wrapStyle =
    mode === 'tab'
      ? 'overflow-x:auto;border:1px solid ' + borderLine + ';border-radius:8px;max-height:320px;overflow-y:auto'
      : '';

  var html =
    (wrapStyle ? '<div id="' + wrapperId + '" style="' + wrapStyle + '">' : '') +
    '<table class="' +
    tblClass +
    '" style="' +
    fontSize +
    '">' +
    presentedColgroup +
    '<thead>' +
    hdr +
    '</thead>' +
    '<tbody>' +
    rowsHTML +
    sumRow +
    '</tbody>' +
    '</table>' +
    (wrapStyle ? '</div>' : '') +
    (mode === 'tab'
      ? '<p style="font-size:11px;color:var(--t3);margin:6px 0 0 4px;">* Baseline year data is excluded from savings calculations</p>'
      : '');

  // a67db8ce: months whose displayed savings is a false $0 (rate could not be resolved) —
  // exposed so callers that roll several meters into one building/project total (e.g.
  // renderBldgPerfPane, the Project Performance pane in app/utility-data.js) can show one
  // combined warning naming every affected month instead of each meter re-deriving it.
  var incompleteMonths = rowData
    .filter(function (d) {
      return _isFalseZero(d);
    })
    .map(function (d) {
      return { ym: d.ym, label: d.label, reason: d.rateReason };
    });

  return {
    html: html,
    rows: rowData,
    totals: { savings: sumTotalSav, kwhSav: sumKwhSav, kwSav: sumKwSav, thermSav: sumThermSav },
    incompleteMonths: incompleteMonths,
  };
}
