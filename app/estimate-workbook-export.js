/* Estimate workbook Excel export (UMD: browser + node). No DOM or storage access.
   Loads app/assets/estimate-template.xlsx (macro-free copy of the CSC change-order workbook with
   every input blank), writes ONLY input cells, keeps every formula, sets each formula cell's cached
   result from EstimateWorkbook.compute() (the other cells: lib/xlsx-formulas.js), and asks Excel for a full recalculation on load.
   Browser: needs the ExcelJS global (CDN, already loaded by the app). Node: requires 'exceljs'. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./estimate-workbook.js'), require('../lib/xlsx-formulas.js').fillFormulaResults);
  else root.EstimateWorkbookExport = factory(root.EstimateWorkbook, root.fillFormulaResults);
})(typeof self !== 'undefined' ? self : this, function (EW, fillFormulaResults) {
  'use strict';

  var TEMPLATE_URL = 'app/assets/estimate-template.xlsx';
  var XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  // compute() cell-key prefix -> template sheet name
  var SHEET_OF_PREFIX = { Dash: 'Dash', MatEquip: 'Mat & Equip', LaborRates: 'Labor Rates' };
  var QUOTE = 'CSC Parts Quote';

  function getExcelJS(opts) {
    if (opts && opts.ExcelJS) return opts.ExcelJS;
    if (typeof ExcelJS !== 'undefined') return ExcelJS; // browser global
    if (typeof require === 'function') return require('exceljs');
    throw new Error('ExcelJS is not available');
  }

  function loadTemplateBytes(opts) {
    if (opts && opts.templateBytes) return Promise.resolve(opts.templateBytes);
    if (typeof process !== 'undefined' && process.versions && process.versions.node && typeof require === 'function') {
      var fs = require('fs'),
        path = require('path');
      return Promise.resolve(fs.readFileSync(path.join(__dirname, 'assets', 'estimate-template.xlsx')));
    }
    return fetch((opts && opts.templateUrl) || TEMPLATE_URL).then(function (r) {
      if (!r.ok) throw new Error('Template not found: ' + r.status);
      return r.arrayBuffer();
    });
  }

  function parseDate(d) {
    if (d instanceof Date) return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ''));
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    var n = new Date();
    return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()));
  }
  function serial(date) {
    return (date.getTime() - Date.UTC(1899, 11, 30)) / 86400000;
  }
  function isoDate(date) {
    return date.toISOString().slice(0, 10);
  }
  function slug(s) {
    return (
      String(s || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || 'project'
    );
  }
  // YYYY-MM-DD-<project-slug>-estimate.xlsx
  function fileName(meta) {
    var m = meta || {};
    return isoDate(parseDate(m.date)) + '-' + slug(m.project) + '-estimate.xlsx';
  }

  function isFormula(v) {
    return !!v && typeof v === 'object' && (v.formula != null || v.sharedFormula != null);
  }
  function setResult(cell, result) {
    var v = cell.value;
    if (!isFormula(v)) return false;
    var o = {};
    Object.keys(v).forEach(function (k) {
      o[k] = v[k];
    });
    o.result = result;
    cell.value = o;
    return true;
  }
  function plain(cell) {
    var v = cell.value;
    if (isFormula(v)) v = v.result;
    if (v == null || v === '') return 0;
    if (v instanceof Date) return serial(v);
    if (typeof v === 'object' && v.richText)
      return v.richText
        .map(function (r) {
          return r.text;
        })
        .join('');
    return v;
  }
  function put(ws, addr, v) {
    if (v == null || v === '') return;
    ws.getCell(addr).value = v;
  }

  // Write every input cell of the template from the compute() input and the meta block.
  function writeInputs(wb, input, meta, date) {
    var inp = input || {};
    var info = wb.getWorksheet('Info'),
      dash = wb.getWorksheet('Dash'),
      mat = wb.getWorksheet('Mat & Equip'),
      quote = wb.getWorksheet(QUOTE),
      labor = wb.getWorksheet('Labor Rates');
    var D = EW.DEFAULTS;
    var project = meta.project || '';

    // The template carries a named logistics signature on the parts quote; export it blank.
    quote.eachRow(function (row) {
      row.eachCell(function (cell) {
        if (typeof cell.value === 'string' && /Garret Hart/i.test(cell.value)) cell.value = null;
      });
    });

    put(info, 'C7', project);
    put(info, 'C9', meta.title || project);
    put(info, 'C12', meta.preparedBy);
    put(info, 'C16', meta.customer);
    info.getCell('F7').value = date;
    info.getCell('F8').value = date; // static export date (template formula was TODAY())
    info.getCell('F13').value = inp.taxRate != null ? Number(inp.taxRate) : D.taxRate;
    info.getCell('F15').value = (inp.bond != null ? inp.bond : D.bond) ? 'Applicable' : 'Not Applicable';
    info.getCell('F16').value = inp.ot || D.ot;
    info.getCell('F18').value = inp.state || D.state;

    var pct = {};
    Object.keys(D.pct).forEach(function (k) {
      pct[k] = inp.pct && inp.pct[k] != null ? Number(inp.pct[k]) : D.pct[k];
    });
    dash.getCell('D17').value = pct.warrantyFactor;
    dash.getCell('F22').value = pct.freight;
    dash.getCell('F32').value = pct.smallTools;
    dash.getCell('F37').value = pct.safety;
    dash.getCell('M27').value = pct.overhead;
    dash.getCell('M28').value = pct.profit;
    dash.getCell('M31').value = pct.subProfit;
    if (pct.bond !== D.pct.bond)
      dash.getCell('M35').value = { formula: 'IF(Info!F15="Applicable",' + pct.bond + ',0)' };

    // labor hours (Dash E8:E16) and base-rate overrides (Labor Rates col D)
    var table = EW.rateTable(inp.baseRates);
    var hours = inp.hours || {};
    table.forEach(function (rr) {
      if (hours[rr.code] != null) dash.getCell('E' + rr.dashRow).value = Number(hours[rr.code]);
      if (inp.baseRates && inp.baseRates[rr.code] != null)
        labor.getCell('D' + rr.row).value = Number(inp.baseRates[rr.code]);
    });

    (inp.parts || []).forEach(function (p, i) {
      if (i >= D.limits.parts || !p) return;
      var row = 8 + i;
      put(mat, 'B' + row, p.partNo);
      put(mat, 'C' + row, p.desc);
      put(mat, 'D' + row, p.code);
      if (p.qty != null) mat.getCell('E' + row).value = Number(p.qty);
      if (p.unit != null) quote.getCell('E' + (11 + i)).value = Number(p.unit);
    });
    (inp.tools || []).forEach(function (t, i) {
      if (i >= D.limits.tools || !t) return;
      var row = 27 + i;
      if (t.qty != null) dash.getCell('D' + row).value = Number(t.qty);
      if (t.hrs != null) dash.getCell('E' + row).value = Number(t.hrs);
      if (t.rate != null) dash.getCell('F' + row).value = Number(t.rate);
    });
    var vans = inp.vans || {};
    if (vans.qty != null) dash.getCell('E38').value = Number(vans.qty);
    if (vans.rate != null) dash.getCell('F38').value = Number(vans.rate);
    (inp.misc || []).forEach(function (m, i) {
      if (i >= D.limits.misc || !m) return;
      var row = 39 + i;
      if (m.qty != null) dash.getCell('E' + row).value = Number(m.qty);
      if (m.rate != null) dash.getCell('F' + row).value = Number(m.rate);
    });
    (inp.subs || []).forEach(function (s, i) {
      if (i >= D.limits.subs || !s) return;
      var row = 8 + i;
      if (s.amount != null) dash.getCell('L' + row).value = Number(s.amount);
      if (s.bondPct != null) dash.getCell('M' + row).value = Number(s.bondPct);
    });
  }

  // Cached results: compute() cells, then simple mirror / helper formulas the engine does not model.
  function writeCachedResults(wb, calc, dateSerial) {
    var cells = calc.cells;
    Object.keys(cells).forEach(function (key) {
      var i = key.indexOf('!');
      var sheetName = SHEET_OF_PREFIX[key.slice(0, i)];
      if (!sheetName) return;
      var cell = wb.getWorksheet(sheetName).getCell(key.slice(i + 1));
      var v = cells[key];
      setResult(cell, v == null ? { error: '#DIV/0!' } : v);
    });

    var refRe = /^(?:(Info|'Mat & Equip'|Dash|'Labor Rates')!)\$?([A-Z]+)\$?(\d+)$/;
    var expReg = /^Info!F8\+30$/;
    wb.eachSheet(function (ws) {
      ws.eachRow(function (row) {
        row.eachCell(function (cell) {
          var v = cell.value;
          if (!isFormula(v) || v.formula == null || v.result !== undefined) return;
          var f = v.formula,
            m;
          if ((m = refRe.exec(f))) {
            var src = wb.getWorksheet(m[1].replace(/'/g, ''));
            setResult(cell, plain(src.getCell(m[2] + m[3])));
          } else if (expReg.test(f)) {
            setResult(cell, dateSerial + 30);
          } else if (f === 'NOW()' || f === 'TODAY()') {
            setResult(cell, dateSerial);
          } else if (f === 'IF(F13=0%,"Applicable","Not Applicable")') {
            setResult(cell, plain(ws.getCell('F13')) === 0 ? 'Applicable' : 'Not Applicable');
          } else if ((m = /^ROUND\(E(\d+)\*D(\d+),0\)$/.exec(f)) && ws.name === QUOTE) {
            setResult(cell, EW.round0(Number(plain(ws.getCell('E' + m[1]))) * Number(plain(ws.getCell('D' + m[2])))));
          } else if (f === 'SUM(F11:F36)' && ws.name === QUOTE) {
            var t = 0;
            for (var r = 11; r <= 36; r++) t += Number(plain(ws.getCell('F' + r)));
            setResult(cell, t);
          } else if (f === 'E18/769' && ws.name === 'Dash') {
            setResult(cell, calc.cells['Dash!E18'] / 769);
          }
        });
      });
    });
  }

  // ExcelJS writes a "containsBlanks" rule with operator="containsBlanks", which is not a valid
  // OOXML operator (Excel may offer to repair the file). Rewrite those rules as the equivalent
  // expression rule, which is what Excel itself evaluates: LEN(TRIM(<top-left cell>))=0.
  function fixBlankRules(wb) {
    wb.eachSheet(function (ws) {
      (ws.conditionalFormattings || []).forEach(function (cf) {
        var tl = String(cf.ref).split(/[ :]/)[0];
        cf.rules = (cf.rules || []).map(function (rule) {
          if (rule.operator !== 'containsBlanks' && rule.operator !== 'notContainsBlanks') return rule;
          var f = rule.operator === 'containsBlanks' ? 'LEN(TRIM(' + tl + '))=0' : 'LEN(TRIM(' + tl + '))>0';
          return { type: 'expression', formulae: [f], priority: rule.priority, style: rule.style };
        });
      });
    });
  }

  // Template sheets that carry the estimate. "Sheet1" is an empty template leftover and is not
  // copied into multi-set exports.
  var SET_SHEETS = ['Info', 'Proposal', 'Dash', 'Mat & Equip', 'Labor Rates', QUOTE, 'NS'];
  var MAX_SHEET = 31;

  /* Fixed-price items (Matt 2026-11-19): rows priced outside the workbook (the building power meters), at their own price with no
     markup, overhead, tax or bond. They get their own sheet after the workbook sheets: one line per row (building, item, qty,
     unit price, line total), the section total, the workbook total (a formula on the Dash grand total of the same set) and the
     sheet grand total = workbook total + fixed total. fixed = [{building, item, qty, unit, total}] from _pricingComputeTotals. */
  var FIXED_SHEET = 'Fixed-price';
  function addFixedSheet(target, sheetName, dashSheetName, workbookTotal, fixed) {
    var ws = target.addWorksheet(sheetName);
    var money = '$#,##0.00';
    ws.getCell('A1').value = 'Fixed-price items (no markup, overhead, tax or bond)';
    ws.getCell('A1').font = { bold: true };
    ['Building', 'Item', 'Qty', 'Unit price', 'Line total'].forEach(function (h, i) {
      var c = ws.getCell(3, i + 1);
      c.value = h;
      c.font = { bold: true };
    });
    var sum = 0;
    fixed.forEach(function (r, i) {
      var row = 4 + i;
      ws.getCell('A' + row).value = r.building;
      ws.getCell('B' + row).value = r.item;
      ws.getCell('C' + row).value = r.qty;
      ws.getCell('D' + row).value = r.unit;
      ws.getCell('D' + row).numFmt = money;
      ws.getCell('E' + row).value = r.total;
      ws.getCell('E' + row).numFmt = money;
      sum += r.total;
    });
    var last = 3 + fixed.length;
    var tRow = last + 2;
    ws.getCell('B' + tRow).value = 'Fixed-price items total';
    ws.getCell('E' + tRow).value = { formula: 'SUM(E4:E' + last + ')', result: sum };
    ws.getCell('B' + (tRow + 1)).value = 'Workbook total';
    ws.getCell('E' + (tRow + 1)).value = { formula: "'" + dashSheetName + "'!N36", result: workbookTotal };
    ws.getCell('B' + (tRow + 2)).value = 'Grand total';
    ws.getCell('E' + (tRow + 2)).value = { formula: 'E' + tRow + '+E' + (tRow + 1), result: sum + workbookTotal };
    [tRow, tRow + 1, tRow + 2].forEach(function (r) {
      ws.getCell('E' + r).numFmt = money;
      ws.getCell('B' + r).font = { bold: true };
      ws.getCell('E' + r).font = { bold: true };
    });
    ws.getColumn(1).width = 26;
    ws.getColumn(2).width = 40;
    ws.getColumn(3).width = 8;
    ws.getColumn(4).width = 14;
    ws.getColumn(5).width = 16;
    return ws;
  }

  // Load the template and fill it for one estimate (inputs, formulas kept, cached results).
  function buildFilled(Lib, bytes, input, meta, date) {
    var wb = new Lib.Workbook();
    return wb.xlsx.load(bytes).then(function () {
      writeInputs(wb, input, meta, date);
      writeCachedResults(wb, EW.compute(input), serial(date));
      fixBlankRules(wb);
      return wb;
    });
  }

  function finishWorkbook(wb, meta, date) {
    fillFormulaResults(wb); // the template cells that writeCachedResults does not set (labor rate columns)
    wb.calcProperties = { fullCalcOnLoad: true };
    wb.creator = 'Control Service Company';
    wb.lastModifiedBy = meta.preparedBy || 'Control Service Company';
    wb.created = date;
    wb.modified = date;
    return wb.xlsx.writeBuffer();
  }

  /* exportWorkbook(input, meta, opts) -> Promise<ArrayBuffer|Buffer>
       input: same object EstimateWorkbook.compute() takes (parts may also carry partNo, desc, code)
       meta:  {customer, project, title, date ('YYYY-MM-DD' or Date), preparedBy}
       opts:  {ExcelJS, templateBytes, templateUrl} (tests and special hosts only) */
  function exportWorkbook(input, meta, opts, fixed) {
    var m = meta || {};
    var Lib = getExcelJS(opts);
    var date = parseDate(m.date);
    return loadTemplateBytes(opts).then(function (bytes) {
      return buildFilled(Lib, bytes, input, m, date).then(function (wb) {
        if (fixed && fixed.length) addFixedSheet(wb, FIXED_SHEET, 'Dash', EW.compute(input).cells['Dash!N36'], fixed);
        return finishWorkbook(wb, m, date);
      });
    });
  }

  // Sheet-name prefix for a set: no illegal characters ([ ] : * ? / \ and quotes), at most
  // MAX_SHEET - longest sheet name - 1 characters, unique (case-insensitive) among the sets.
  function setPrefixes(sets) {
    var longest = SET_SHEETS.reduce(function (n, s) {
      return Math.max(n, s.length);
    }, 0);
    var room = MAX_SHEET - longest - 1;
    var used = {};
    return sets.map(function (st, i) {
      var base =
        String(st.name == null ? '' : st.name)
          .replace(/[\[\]:*?\/\\'"]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim() || 'Set ' + (i + 1);
      var p = base.slice(0, room).trim();
      var n = 1;
      while (used[p.toLowerCase()]) {
        n++;
        var suf = ' ' + n;
        p = base.slice(0, room - suf.length).trim() + suf;
      }
      used[p.toLowerCase()] = true;
      return p;
    });
  }

  // Rewrite template sheet references in a formula/validation string: Info!A1 -> 'Tier Info'!A1.
  function renameRefs(text, nameMap) {
    return String(text).replace(/(?:'([^']+)'|\b([A-Za-z][A-Za-z0-9_]*))!/g, function (all, q, bare) {
      var n = q != null ? q : bare;
      return Object.prototype.hasOwnProperty.call(nameMap, n) ? "'" + nameMap[n] + "'!" : all;
    });
  }

  // Copy one sheet from a filled template workbook into dst under newName (formulas re-pointed
  // at the renamed sheets, images re-registered in dst).
  function copySheet(dst, src, newName, nameMap, imageIds) {
    var model = src.model;
    model.name = newName;
    model.rows.forEach(function (row) {
      (row.cells || []).forEach(function (c) {
        if (c.formula != null) c.formula = renameRefs(c.formula, nameMap);
        if (c.sharedFormula != null && typeof c.sharedFormula === 'string' && /!/.test(c.sharedFormula))
          c.sharedFormula = renameRefs(c.sharedFormula, nameMap);
      });
    });
    if (model.dataValidations) {
      Object.keys(model.dataValidations).forEach(function (k) {
        var dv = model.dataValidations[k];
        if (dv && dv.formulae)
          dv.formulae = dv.formulae.map(function (f) {
            return typeof f === 'string' ? renameRefs(f, nameMap) : f;
          });
      });
    }
    (model.conditionalFormattings || []).forEach(function (cf) {
      (cf.rules || []).forEach(function (r) {
        if (r.formulae)
          r.formulae = r.formulae.map(function (f) {
            return typeof f === 'string' ? renameRefs(f, nameMap) : f;
          });
      });
    });
    model.media = (model.media || []).map(function (md) {
      var o = {};
      Object.keys(md).forEach(function (k) {
        o[k] = md[k];
      });
      o.imageId = imageIds(md.imageId);
      return o;
    });
    var ws = dst.addWorksheet(newName);
    ws.model = model;
    ws.name = newName;
    ws.state = src.state;
    return ws;
  }

  /* exportWorkbookSets(sets, meta, opts) -> Promise<ArrayBuffer|Buffer>
       sets: [{name, input, meta?}] one estimate each (for example one per tier). A single set is
             exactly exportWorkbook(). With 2+ sets the file holds one sheet set per entry; each
             sheet is named "<set name> <template sheet>" (31-character limit, no illegal
             characters, unique). set.meta overrides fields of meta for that set (title, project).
       The template is read once per set and never changed on disk. */
  function exportWorkbookSets(sets, meta, opts) {
    var m = meta || {};
    if (!sets || !sets.length) return Promise.reject(new Error('Nothing to export'));
    if (sets.length === 1) return exportWorkbook(sets[0].input, Object.assign({}, m, sets[0].meta || {}), opts, sets[0].fixed);
    var Lib = getExcelJS(opts);
    var date = parseDate(m.date);
    var prefixes = setPrefixes(sets);
    var out = new Lib.Workbook();
    return loadTemplateBytes(opts).then(function (bytes) {
      var chain = Promise.resolve();
      sets.forEach(function (st, i) {
        chain = chain.then(function () {
          var sm = Object.assign({}, m, st.meta || {});
          return buildFilled(Lib, bytes, st.input, sm, date).then(function (wb) {
            var nameMap = {};
            SET_SHEETS.forEach(function (n) {
              nameMap[n] = prefixes[i] + ' ' + n;
            });
            var ids = {};
            var imageIds = function (id) {
              if (ids[id] == null) {
                var img = wb.getImage(id);
                ids[id] = out.addImage({ buffer: img.buffer, extension: img.extension });
              }
              return ids[id];
            };
            SET_SHEETS.forEach(function (n) {
              copySheet(out, wb.getWorksheet(n), nameMap[n], nameMap, imageIds);
            });
            if (st.fixed && st.fixed.length)
              addFixedSheet(out, prefixes[i] + ' ' + FIXED_SHEET, nameMap.Dash, EW.compute(st.input).cells['Dash!N36'], st.fixed);
          });
        });
      });
      return chain.then(function () {
        return finishWorkbook(out, m, date);
      });
    });
  }

  /* exportMonthlySavings(T, meta, opts) -> Promise<ArrayBuffer|Buffer>  (Matt 2026-12-09, e1dfbd12)
       T: the result of svMonthlyEstimatedSavings (app/energy-savings.js; computations/project-savings.js psMonthlyTable). meta: { title, project, option }.
       Two sheets. "Inputs" holds only values: the yearly kWh and therms of each measure, of each building after the overlap rule, the rates, and the
       use and cost of each month (the bills of the 12 months the estimate uses). "Savings" holds only formulas from Inputs, in the layout of the
       reference savings workbook ("Savings" sheet) (label, Jan to Dec, Total, Savings %, Q1 to Q4), then the monthly kWh, therms and dollars of each measure and building:
         monthly kWh   = yearly kWh x pattern of the month / SUM(pattern of the 12 months)      (the same for therms)
         pattern       = the weights msMonthlyQty splits the yearly saving by, part by part: the hours of the typical year in which a part of a measure that follows the weather works,
                         else the use of the building in the month (Inputs sheet, "Monthly pattern" rows; the sum of the parts of the measure or the building)
         monthly $     = monthly kWh x $ per kWh + monthly therms x $ per therm
         a demand limiting line (power meter) has no kWh or therms: monthly $ = demand cost of the month x share saved (Inputs sheet, "Demand savings" rows)
       Each formula carries its result (from T) so a viewer that does not recalculate shows the numbers; Excel recalculates on load. */
  function exportMonthlySavings(T, meta, opts) {
    var m = meta || {};
    var Lib = getExcelJS(opts);
    var wb = new Lib.Workbook();
    var inS = wb.addWorksheet('Inputs');
    var sv = wb.addWorksheet('Savings');
    var colL = function (n) {
      var s = '';
      while (n > 0) {
        var r = (n - 1) % 26;
        s = String.fromCharCode(65 + r) + s;
        n = Math.floor((n - 1) / 26);
      }
      return s;
    };
    var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var sumA = function (a) {
      return a.reduce(function (x, y) {
        return x + y;
      }, 0);
    };
    var bold = { bold: true };
    var put = function (ws, r, c, v, style) {
      var cell = ws.getCell(r, c);
      cell.value = v;
      if (style && style.bold) cell.font = { bold: true };
      if (style && style.fmt) cell.numFmt = style.fmt;
      return cell;
    };
    var F = function (formula, result) {
      return { formula: formula, result: result };
    };
    var N0 = '#,##0';
    var N2 = '#,##0.00';
    var title = (m.title || 'Monthly Estimated Savings') + (m.project ? ', ' + m.project : '') + (m.option ? ', ' + m.option : '');
    // ---- Inputs ----
    var r = 1;
    put(inS, r++, 1, title + ': inputs (values only)', bold);
    put(inS, r++, 1, 'Every number on the Savings sheet is a formula from these values. The yearly values are the Estimated case of the measure formulas of the Service Proposal.');
    r++;
    put(inS, r++, 1, 'Measures: yearly saving of each measure alone', bold);
    ['Measure', 'Building', 'kWh per year', 'Therms per year', 'Where it comes from'].forEach(function (h, i) {
      put(inS, r, 1 + i, h, bold);
    });
    r++;
    var lineRow = [];
    T.lines.forEach(function (l) {
      put(inS, r, 1, l.label);
      put(inS, r, 2, l.building);
      put(inS, r, 3, l.annualKwh, { fmt: N2 });
      put(inS, r, 4, l.annualTherms, { fmt: N2 });
      put(inS, r, 5, l.demand ? 'Demand saving in dollars: see the Demand savings rows below' : 'Estimated case of the measure formula of the Service Proposal');
      lineRow.push(r++);
    });
    r++;
    put(inS, r++, 1, 'Buildings: yearly saving after the overlap rule (each end use counts once) and the rates', bold);
    ['Building', 'kWh per year', 'Therms per year', '$ per kWh', '$ per therm', 'Where it comes from'].forEach(function (h, i) {
      put(inS, r, 1 + i, h, bold);
    });
    r++;
    var bldRow = {};
    T.buildings.forEach(function (b) {
      put(inS, r, 1, b.building);
      put(inS, r, 2, b.annualKwh, { fmt: N2 });
      put(inS, r, 3, b.annualTherms, { fmt: N2 });
      put(inS, r, 4, b.rate.elec, { fmt: '0.000000' });
      put(inS, r, 5, b.rate.gas || 0, { fmt: '0.000000' });
      put(inS, r, 6, 'Option total of the Service Proposal; rates = cost / use of the newest 12 complete bill months');
      bldRow[b.building] = r++;
    });
    r++;
    put(inS, r++, 1, 'Use and cost of each building by month (utility bills of the 12 months the estimate uses)', bold);
    put(inS, r, 1, 'Building', bold);
    put(inS, r, 2, 'Item', bold);
    MON.forEach(function (mn, i) {
      put(inS, r, 3 + i, mn, bold);
    });
    put(inS, r, 15, 'Year', bold);
    put(inS, r, 16, 'Where it comes from', bold);
    r++;
    var useRow = {};
    var billsNoteOf = function (b) {
      return 'Utility bills, ' + (b.label || 'newest 12 complete months') + (b.monthsFrom ? ' (' + b.monthsFrom + ')' : '');
    };
    T.buildings.forEach(function (b) {
      var rows = {};
      [
        ['kwh', 'kWh used', b.useKwh12],
        ['therms', 'Therms used', b.useTherms12],
        ['cost', 'Utility cost, $', b.cost12],
      ].forEach(function (it) {
        put(inS, r, 1, b.building);
        put(inS, r, 2, it[1]);
        it[2].forEach(function (v, i) {
          put(inS, r, 3 + i, v, { fmt: N2 });
        });
        put(inS, r, 15, F('SUM(C' + r + ':N' + r + ')', sumA(it[2])), { fmt: N2 });
        put(inS, r, 16, it[0] === 'therms' && b.thermsFrom ? 'Not a bill: ' + b.thermsFrom : billsNoteOf(b));
        rows[it[0]] = r++;
      });
      useRow[b.building] = rows;
    });
    // The demand limiting lines (msPowerMeter): the Actual kW and the demand cost of each month and the share saved. Without them the formulas of these lines would give $0.
    var demandLines = T.lines.map(function (l, i) { return { line: l, index: i }; }).filter(function (d) { return d.line.demand; });
    var demandRow = {};
    if (demandLines.length) {
      r++;
      put(inS, r++, 1, 'Demand savings: demand and demand cost of each month', bold);
      put(inS, r, 1, 'Measure and building', bold);
      put(inS, r, 2, 'Item', bold);
      MON.forEach(function (mn, i) {
        put(inS, r, 3 + i, mn, bold);
      });
      put(inS, r, 15, 'Year', bold);
      put(inS, r, 16, 'Where it comes from', bold);
      r++;
      demandLines.forEach(function (d) {
        var rows = {};
        var billsNote = billsNoteOf(T.buildings.find(function (b) { return b.building === d.line.building; }));
        [['kw', 'Actual kW', d.line.demand.kw12], ['charge', 'Demand cost, $', d.line.demand.charge12]].forEach(function (it) {
          put(inS, r, 1, d.line.label + ', ' + d.line.building);
          put(inS, r, 2, it[1]);
          it[2].forEach(function (v, i) {
            put(inS, r, 3 + i, v, { fmt: N2 });
          });
          put(inS, r, 15, F('SUM(C' + r + ':N' + r + ')', sumA(it[2])), { fmt: N2 });
          put(inS, r, 16, billsNote + (it[0] === 'kw' ? '' : ': Actual kW x the demand rate of the month'));
          rows[it[0]] = r++;
        });
        put(inS, r, 1, d.line.label + ', ' + d.line.building);
        put(inS, r, 2, 'Share saved');
        put(inS, r, 3, d.line.demand.share, { fmt: '0.0%' });
        put(inS, r, 16, 'LBNL-3643E (2010): commercial buildings reduce peak demand 5 to 15 percent; the low end');
        rows.share = r++;
        demandRow[d.index] = rows;
      });
    }
    // The monthly pattern of each measure line and of each building after the overlap (2026-12-14): the sum over its parts of the part quantity split by its own weights, as kWh and therms
    // of each month (T.lines[].kwh12, therms12; T.buildings[].kwh12, therms12). The yearly saving x pattern of the month / SUM(pattern) is the saving of the month.
    r++;
    put(inS, r++, 1, 'Monthly pattern of each saving (the weights the yearly saving is split by)', bold);
    put(inS, r, 1, 'Measure and building', bold);
    put(inS, r, 2, 'Item', bold);
    MON.forEach(function (mn, i) {
      put(inS, r, 3 + i, mn, bold);
    });
    put(inS, r, 15, 'Year', bold);
    put(inS, r, 16, 'Where it comes from', bold);
    r++;
    var patLine = [];
    var patBld = {};
    var patWords = 'each part of the measure by the hours of the typical year in which it works (a part that follows the weather) or by the use of the building in the month (any other part)';
    T.lines.forEach(function (l, i) {
      if (l.demand) return; // dollars of demand, no kWh or therms to split
      var rows = {};
      [['kwh', 'kWh pattern', l.kwh12], ['therms', 'Therms pattern', l.therms12]].forEach(function (it) {
        put(inS, r, 1, l.label + ', ' + l.building);
        put(inS, r, 2, it[1]);
        it[2].forEach(function (v, k) {
          put(inS, r, 3 + k, v, { fmt: N2 });
        });
        put(inS, r, 15, F('SUM(C' + r + ':N' + r + ')', sumA(it[2])), { fmt: N2 });
        put(inS, r, 16, patWords);
        rows[it[0]] = r++;
      });
      patLine[i] = rows;
    });
    T.buildings.forEach(function (b) {
      var rows = {};
      [['kwh', 'kWh pattern', b.kwh12], ['therms', 'Therms pattern', b.therms12]].forEach(function (it) {
        put(inS, r, 1, b.building + ', after the overlap rule');
        put(inS, r, 2, it[1]);
        it[2].forEach(function (v, k) {
          put(inS, r, 3 + k, v, { fmt: N2 });
        });
        put(inS, r, 15, F('SUM(C' + r + ':N' + r + ')', sumA(it[2])), { fmt: N2 });
        put(inS, r, 16, 'the measures after the overlap rule: ' + patWords + '; the room CO2 sensors by the heating and cooling hours of the typical year');
        rows[it[0]] = r++;
      });
      patBld[b.building] = rows;
    });
    inS.getColumn(1).width = 46;
    inS.getColumn(2).width = 24;
    inS.getColumn(5).width = 22;
    // ---- Savings ----
    // Row plan: 1 title, 3 header, then measures, overlap, total, cost, projected, share; then the detail blocks.
    var nM = T.measures.length;
    var rMeas = 4;
    var rOver = rMeas + nM;
    var rTot = rOver + 1;
    var rCost = rTot + 1;
    var rProj = rCost + 1;
    var rShare = rProj + 1;
    var rDet = rShare + 2;
    var nL = T.lines.length;
    var nB = T.buildings.length;
    var rKwh = rDet + 1; // block 1 rows
    var rTh = rKwh + nL + 2; // block 2
    var rUsd = rTh + nL + 2; // block 3
    var rBKwh = rUsd + nL + 2; // block 4a
    var rBTh = rBKwh + nB + 2; // 4b
    var rBUsd = rBTh + nB + 2; // 4c
    var QS = [
      ['C', 'E'],
      ['F', 'H'],
      ['I', 'K'],
      ['L', 'N'],
    ];
    put(sv, 1, 1, title, bold);
    put(sv, 2, 1, 'Dollars per month. Every cell is a formula from the Inputs sheet.');
    var hdr = ['Estimated', 'Building'].concat(MON, ['Total', 'Savings %', 'Q1', 'Q2', 'Q3', 'Q4']);
    hdr.forEach(function (h, i) {
      put(sv, 3, 1 + i, h, bold);
    });
    // a row of 12 month formulas + total + quarters; f(colLetter, monthIndex) -> formula text; vals = 12 results
    var monthRow = function (row, label, building, f, vals, style) {
      put(sv, row, 1, label, style);
      if (building) put(sv, row, 2, building);
      for (var i = 0; i < 12; i++) put(sv, row, 3 + i, F(f(colL(3 + i), i), vals[i]), { bold: style && style.bold, fmt: style && style.fmt ? style.fmt : N0 });
      put(sv, row, 15, F('SUM(C' + row + ':N' + row + ')', sumA(vals)), { bold: style && style.bold, fmt: style && style.fmt ? style.fmt : N0 });
      var q = [0, 3, 6, 9].map(function (s) {
        return vals[s] + vals[s + 1] + vals[s + 2];
      });
      QS.forEach(function (rg, i) {
        put(sv, row, 17 + i, F('SUM(' + rg[0] + row + ':' + rg[1] + row + ')', q[i]), { bold: style && style.bold, fmt: style && style.fmt ? style.fmt : N0 });
      });
    };
    // summary: measure rows add the dollar detail rows (block 3) of the same measure label
    var dFirst = rUsd;
    var dLast = rUsd + nL - 1;
    T.measures.forEach(function (ms, i) {
      monthRow(
        rMeas + i,
        ms.label,
        '',
        function (c) {
          return 'SUMIF($A$' + dFirst + ':$A$' + dLast + ',$A' + (rMeas + i) + ',' + c + '$' + dFirst + ':' + c + '$' + dLast + ')';
        },
        ms.usd12,
      );
    });
    monthRow(rOver, 'Overlap of measures (each end use counts once)', '', function (c) {
      return c + rTot + '-SUM(' + c + rMeas + ':' + c + (rOver - 1) + ')';
    }, T.overlap);
    monthRow(rTot, 'Total Estimated Savings', '', function (c) {
      return 'SUM(' + c + rBUsd + ':' + c + (rBUsd + nB - 1) + ')';
    }, T.total, { bold: true });
    monthRow(rCost, 'Utility Cost' + (T.year ? ' (' + T.year + ' bills)' : ' (bills)'), '', function (c) {
      return T.buildings
        .map(function (b) {
          return 'Inputs!' + c + useRow[b.building].cost;
        })
        .join('+');
    }, T.cost);
    monthRow(rProj, 'Projected Utility Cost', '', function (c) {
      return c + rCost + '-' + c + rTot;
    }, T.projected);
    // Savings %: a share, not a sum; the Total and the quarters divide the sums
    put(sv, rShare, 1, 'Savings %', bold);
    for (var i = 0; i < 12; i++) {
      var c = colL(3 + i);
      put(sv, rShare, 3 + i, F('IF(' + c + rCost + '=0,0,' + c + rTot + '/' + c + rCost + ')', T.share[i] === null ? 0 : T.share[i]), { fmt: '0.0%' });
    }
    put(sv, rShare, 15, F('IF(O' + rCost + '=0,0,O' + rTot + '/O' + rCost + ')', T.annual.share || 0), { fmt: '0.0%' });
    var qT = [0, 3, 6, 9].map(function (s) {
      return T.total[s] + T.total[s + 1] + T.total[s + 2];
    });
    var qC = [0, 3, 6, 9].map(function (s) {
      return T.cost[s] + T.cost[s + 1] + T.cost[s + 2];
    });
    put(sv, rTot, 16, F('IF(O' + rCost + '=0,0,O' + rTot + '/O' + rCost + ')', T.annual.share || 0), { bold: true, fmt: '0.0%' });
    ['Q', 'R', 'S', 'T'].forEach(function (cl, i) {
      put(sv, rShare, 17 + i, F('IF(' + cl + rCost + '=0,0,' + cl + rTot + '/' + cl + rCost + ')', qC[i] > 0 ? qT[i] / qC[i] : 0), { fmt: '0.0%' });
    });
    // detail blocks
    put(sv, rDet, 1, 'Detail 1: kWh saved by month = yearly kWh x pattern of the month / pattern of the year (each measure alone; the pattern is on the Inputs sheet)', bold);
    T.lines.forEach(function (l, i) {
      var u = l.demand ? 0 : patLine[i].kwh;
      monthRow(rKwh + i, l.label, l.building, function (c) {
        return l.demand ? 'Inputs!$C$' + lineRow[i] + '/12' : 'IF(SUM(Inputs!$C$' + u + ':$N$' + u + ')=0,0,Inputs!$C$' + lineRow[i] + '*Inputs!' + c + '$' + u + '/SUM(Inputs!$C$' + u + ':$N$' + u + '))';
      }, l.kwh12, { fmt: N2 });
    });
    put(sv, rTh - 1, 1, 'Detail 2: therms saved by month = yearly therms x pattern of the month / pattern of the year', bold);
    T.lines.forEach(function (l, i) {
      var u = l.demand ? 0 : patLine[i].therms;
      monthRow(rTh + i, l.label, l.building, function (c) {
        return l.demand ? 'Inputs!$D$' + lineRow[i] + '/12' : 'IF(SUM(Inputs!$C$' + u + ':$N$' + u + ')=0,0,Inputs!$D$' + lineRow[i] + '*Inputs!' + c + '$' + u + '/SUM(Inputs!$C$' + u + ':$N$' + u + '))';
      }, l.therms12, { fmt: N2 });
    });
    put(sv, rUsd - 1, 1, 'Detail 3: dollars saved by month = kWh saved x $ per kWh + therms saved x $ per therm (each measure alone)' + (demandLines.length ? '; a demand saving = demand cost of the month x share saved' : ''), bold);
    T.lines.forEach(function (l, i) {
      var b = bldRow[l.building];
      monthRow(rUsd + i, l.label, l.building, function (c) {
        if (l.demand) return 'Inputs!' + c + demandRow[i].charge + '*Inputs!$C$' + demandRow[i].share;
        return c + (rKwh + i) + '*Inputs!$D$' + b + '+' + c + (rTh + i) + '*Inputs!$E$' + b;
      }, l.usd12, { fmt: N2 });
    });
    put(sv, rBKwh - 1, 1, 'Detail 4a: kWh saved by month, each building after the overlap rule', bold);
    T.buildings.forEach(function (b, i) {
      var u = patBld[b.building].kwh;
      monthRow(rBKwh + i, b.building, b.building, function (c) {
        return 'IF(SUM(Inputs!$C$' + u + ':$N$' + u + ')=0,0,Inputs!$B$' + bldRow[b.building] + '*Inputs!' + c + '$' + u + '/SUM(Inputs!$C$' + u + ':$N$' + u + '))';
      }, b.kwh12, { fmt: N2 });
    });
    put(sv, rBTh - 1, 1, 'Detail 4b: therms saved by month, each building after the overlap rule', bold);
    T.buildings.forEach(function (b, i) {
      var u = patBld[b.building].therms;
      monthRow(rBTh + i, b.building, b.building, function (c) {
        return 'IF(SUM(Inputs!$C$' + u + ':$N$' + u + ')=0,0,Inputs!$C$' + bldRow[b.building] + '*Inputs!' + c + '$' + u + '/SUM(Inputs!$C$' + u + ':$N$' + u + '))';
      }, b.therms12, { fmt: N2 });
    });
    put(sv, rBUsd - 1, 1, 'Detail 4c: dollars saved by month, each building after the overlap rule' + (demandLines.length ? ', with its demand savings of Detail 3' : '') + ' (the Total Estimated Savings row adds these)', bold);
    T.buildings.forEach(function (b, i) {
      var rr = bldRow[b.building];
      monthRow(rBUsd + i, b.building, b.building, function (c) {
        var demandCells = demandLines.filter(function (d) { return d.line.building === b.building; }).map(function (d) { return '+' + c + (rUsd + d.index); }).join('');
        return c + (rBKwh + i) + '*Inputs!$D$' + rr + '+' + c + (rBTh + i) + '*Inputs!$E$' + rr + demandCells;
      }, b.usd12, { fmt: N2 });
    });
    sv.getColumn(1).width = 52;
    sv.getColumn(2).width = 24;
    sv.views = [{ state: 'frozen', xSplit: 2, ySplit: 3 }];
    return finishWorkbook(wb, { preparedBy: m.preparedBy }, parseDate(m.date)).then(function (buf) {
      return buf;
    });
  }
  function exportMonthlySavingsBlob(T, meta, opts) {
    return exportMonthlySavings(T, meta, opts).then(function (buf) {
      return new Blob([buf], { type: XLSX_MIME });
    });
  }

  // Browser helper: same as exportWorkbook but resolves to a Blob.
  function exportBlob(input, meta, opts) {
    return exportWorkbook(input, meta, opts).then(function (buf) {
      return new Blob([buf], { type: XLSX_MIME });
    });
  }

  // Browser helper for multi-set exports: resolves to a Blob.
  function exportSetsBlob(sets, meta, opts) {
    return exportWorkbookSets(sets, meta, opts).then(function (buf) {
      return new Blob([buf], { type: XLSX_MIME });
    });
  }

  return {
    exportWorkbook: exportWorkbook,
    exportWorkbookSets: exportWorkbookSets,
    exportBlob: exportBlob,
    exportSetsBlob: exportSetsBlob,
    exportMonthlySavings: exportMonthlySavings,
    exportMonthlySavingsBlob: exportMonthlySavingsBlob,
    fileName: fileName,
    setPrefixes: setPrefixes,
    XLSX_MIME: XLSX_MIME,
  };
});
