// app/vav-check-page.js
//
// The "VAV Check" sidebar page (next to Trend Graphs). Matt drops WebCTRL point list reports (CSV) and trend zips (the Cx graph of a box)
// of one building and the page shows, box by box (by area and room), what works, what looks wrong and what the samples have not shown.
//
// Every decision is made by VavCheck (app/vav-check.js, the one owner). This file only reads files, saves, draws and exports.
// CSV text: csvParseText (lib/csv-parser.js). Header: emDetectColMap (app/equipment-matrix.js). Excel: chLoadLib('xlsx') + XLSX.
// Trend zips (WebCTRL graph exports): read with btReadTrendZip (app/bas-trends.js, the one zip reader); matched to a box by the building,
// area and program of the path in the file (VavCheck.planTrendUnits); the proofs are VavCheck.trendEvidence. Only the results are saved.
// Data (shared key, class SYNCED, prefix en_bas_ in app/sync-classification.js; read and written only through DB.get / DB.set):
//   en_bas_vavcheck_<projectId>   { version:1, buildings:{ "<building>": { reports:[ report, ... ],      newest report first
//                                    programUpdatedAt: epoch ms (the "Program updated on" date, trend proofs use samples from then on),
//                                    trends:{ "<box key>": { fileName, importedAt, first, last, since, hasBefore, proofs:{...} } } } } }
// Opening the page reads saved data only. It writes nothing to a synced key unless a new file from the folder is saved. Files are read in the browser.
// On the local site (localhost:8888) the page also reads new files from the folder of this PC through the reader (tools/trend-zip-reader.js,
// 127.0.0.1:8899): loadFromFolder. It saves through the same code as the import buttons. What it handled is a local ledger (never synced).
(function () {
  'use strict';

  var STORE_WARN_CHARS = 1048576; // the same 1 MB warning size as the audit log store (BasAuditLog); the size itself is BasAuditLog.storeSize
  var state = { pid: '', building: '', location: '', unit: '', result: '', air: '', message: '', lines: [], linesTitle: '', open: {} };
  var lastShown = null; // { building, evaluated, shownBoxes } of the last draw, for the Excel export
  var wired = false;

  function esc(text) {
    return _escHtml(String(text == null ? '' : text));
  }
  function whoName() {
    try {
      return (typeof currentUser !== 'undefined' && currentUser && (currentUser.name || currentUser.email)) || '';
    } catch (e) {
      return '';
    }
  }
  function projectsList() {
    var list = typeof sget === 'function' ? sget('en_projects', []) : [];
    return Array.isArray(list) ? list : [];
  }
  function keyOf(pid) {
    return 'en_bas_vavcheck_' + pid;
  }
  function storeOf(pid) {
    var stored = DB.get(keyOf(pid), null);
    return stored && typeof stored === 'object' && stored.buildings ? stored : VavCheck.emptyStore();
  }
  var stamp = VavCheck.timeText; // the one time text (local time of this computer), also used in the Excel file
  function kb(chars) {
    return Math.max(1, Math.round(chars / 1024)) + ' KB';
  }

  // --- styles: the site tokens only (same table and tinted badge pattern as the calendar tables) ----------------------------
  function ensureStyle() {
    if (document.getElementById('vc-style')) return;
    var style = document.createElement('style');
    style.id = 'vc-style';
    style.textContent = [
      '.vc-split{display:flex;align-items:flex-start;}',
      '.vc-main{flex:1;min-width:0;}',
      '.vc-tree{flex:0 0 320px;width:320px;min-width:0;position:sticky;top:10px;height:calc(100vh - 150px);min-height:300px;margin:10px 0 0 20px;}',
      '.vc-tree[hidden]{display:none;}',
      // column widths: a word of a result ("attention", "TESTED") is never cut in the middle at 1366 pixels
      '.vc-col-box{width:14.4%;}.vc-col-result{width:6.8%;}.vc-col-check{width:5.4%;}.vc-col-trend{width:4.96%;}',
      '@media (max-width:1500px){.vc-tree{flex-basis:220px;width:220px;}.vc-col-box{width:11%;}.vc-col-result{width:7.6%;}.vc-col-check{width:5.7%;}.vc-col-trend{width:4.88%;}.vc-tbl .vc-pill{padding:2px;}.vc-tbl thead tr+tr th{padding:8px 0;}}',
      '@media (max-width:1100px){.vc-split{display:block;}.vc-tree{width:auto;position:static;height:240px;min-height:0;margin-right:20px;}}',
      '.vc{padding:10px 20px 20px;color:var(--text);}',
      '.vc-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;}',
      '.vc-bar .fi{min-width:0;max-width:260px;}',
      '.vc-msg{font-size:12px;margin-top:8px;}',
      '.vc .vc-msg-details{margin-top:4px;font-size:12px;}',
      '.vc-dtitle{font-size:13px;font-weight:700;margin:10px 0 4px;}',
      '.vc-tbl thead th.vc-band{border-bottom:1px solid var(--border2);}',
      '.vc-tbl td.vc-span{font-size:12px;color:var(--text2);}',
      '.vc-sum{font-size:16px;font-weight:700;margin-top:12px;}',
      '.vc-sub{font-size:12px;margin-top:4px;}',
      '.vc-outer{border:1px solid var(--border);border-radius:6px;overflow:hidden;margin-top:10px;}',
      '.vc-tbl{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;}',
      '.vc-tbl th{background:var(--s1);color:var(--text);font-size:10px;font-weight:700;letter-spacing:0;padding:8px 3px;text-align:center;border-bottom:1px solid var(--border2);border-right:1px solid var(--border);overflow:hidden;}',
      '.vc-tbl th.vc-left,.vc-tbl td.vc-left{text-align:left;}',
      '.vc-tbl td.vc-left{padding:6px;}',
      '.vc-tbl td{font-size:12px;padding:6px 2px;border-bottom:1px solid var(--border);border-right:1px solid var(--border);text-align:center;vertical-align:middle;overflow:hidden;word-break:break-word;}',
      '.vc-tbl th:last-child,.vc-tbl td:last-child{border-right:none;}',
      '.vc-tbl tbody tr.vc-row.vc-alt td{background:var(--s3);}',
      '.vc-tbl tbody tr.vc-group td{background:var(--s1);font-size:13px;font-weight:700;text-align:left;padding:7px 8px;border-bottom:1px solid var(--border2);}',
      '.vc-since{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px;font-size:12px;}',
      '.vc-since .fi{width:auto;max-width:240px;}',
      '.vc-tbl tbody tr.vc-row{cursor:pointer;}',
      '.vc-tbl tbody tr.vc-row:hover td{background:var(--s4);}',
      '.vc-tbl tbody tr:last-child td{border-bottom:none;}',
      '.vc-tag{font-weight:700;}',
      '.vc-why,.vc-air{font-size:11px;margin-top:2px;}',
      '.vc-pill{display:inline-block;font-size:10px;font-weight:700;padding:2px 5px;border:1px solid var(--text);border-radius:3px;color:var(--text);line-height:1.25;}',
      '.vc-pass{background:color-mix(in srgb,var(--green) 40%,var(--s1));border-color:var(--green);}',
      '.vc-fail{background:color-mix(in srgb,var(--red) 40%,var(--s1));border-color:var(--red);}',
      '.vc-check{background:color-mix(in srgb,var(--amber) 40%,var(--s1));border-color:var(--amber);}',
      '.vc-nodata{background:var(--s2);border-style:dashed;border-color:var(--text);}',
      '.vc-none{border-color:transparent;}',
      '.vc-nottested{background:var(--s3);border-color:var(--border2);}',
      '.vc-detail td{background:var(--s2);text-align:left;padding:8px 10px;}',
      '.vc-dtbl{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;}',
      '.vc-dtbl th{background:var(--s1);font-size:10px;padding:6px;text-align:left;border-bottom:1px solid var(--border2);border-right:1px solid var(--border);}',
      '.vc-dtbl td{background:var(--s2);font-size:12px;padding:5px 6px;text-align:left;vertical-align:top;border-bottom:1px solid var(--border);border-right:1px solid var(--border);}',
      '.vc-dtbl th:last-child,.vc-dtbl td:last-child{border-right:none;}',
      '.vc details{margin-top:12px;}',
      '.vc summary{cursor:pointer;font-size:13px;font-weight:600;}',
      '.vc-rules{font-size:12px;margin:6px 0 0;padding-left:18px;}',
      '.vc-rules li{margin-top:3px;}',
      '.vc-empty{font-size:13px;margin-top:14px;}',
      '.vc-steps{margin:6px 0 8px;padding-left:22px;}',
      '.vc-steps li{margin-top:3px;}',
    ].join('');
    document.head.appendChild(style);
  }

  // --- the air handler of each box (AirSource.airHandlerOfUnit, the one owner; the Checklist of the Equipment Matrix saves it) -------------
  var AIR_NOT_KNOWN = '__none'; // the value of the "Not known" choice of the air handler filter
  // A row with a WebCTRL path names the building as the report does. A row of a points list with no path holds the building name of the project
  // ("North Offices" for "FAC North Offices"): projectBuilding (btTzBuildingOfUnits: the name, the saved alias, else the units of the report) says which one it is.
  // The rule is EquipmentCheck.rowInBuilding (app/equipment-check.js): the Equipment Check page matches a box to its unit with the same one.
  function rowInBuilding(row, building, projectBuilding) {
    return EquipmentCheck.rowInBuilding(row, building, projectBuilding);
  }
  function pathText(location) {
    return EquipmentCheck.pathText(location);
  }
  // Sets box.airHandler (the name or "Not known") and box.airKnown on each box. -> the air handler names of the building, for the filter.
  function addAirHandlers(evaluated, pid, building) {
    var matrix = typeof emLoadMatrix === 'function' ? emLoadMatrix(pid) : null;
    var rows = (matrix && matrix.rows) || [];
    var links = sget('en_bas_airsource_' + pid, null);
    var names = {};
    var unitPaths = evaluated.boxes.map(function (box) {
      return BasDiff.pathParts(box.location).concat(box.program).join(' / ');
    });
    var projectBuilding = btTzBuildingOfUnits(building, unitPaths, pid);
    AirSource.airHandlerNames(rows, function (row) {
      return rowInBuilding(row, building, projectBuilding);
    }).forEach(function (name) {
      names[name] = true;
    });
    evaluated.boxes.forEach(function (box) {
      var fitsBuilding = function (row) {
        return rowInBuilding(row, building, projectBuilding) && (!row.bacnetLocation || !box.location || pathText(row.bacnetLocation) === pathText(box.location));
      };
      var link = AirSource.airHandlerOfUnit(rows, links, box.program, fitsBuilding);
      box.airKnown = !!link;
      box.airHandler = AirSource.airHandlerText(link);
      if (link) names[link.source] = true;
    });
    return Object.keys(names).sort(function (a, b) {
      return a.localeCompare(b, undefined, { numeric: true });
    });
  }
  function airLine(box) {
    return box.airKnown ? 'Fed by ' + box.airHandler : 'Air handler not known';
  }
  function pill(stateName) {
    var cls = { PASS: 'vc-pass', FAIL: 'vc-fail', CHECK: 'vc-check', 'NO DATA': 'vc-nodata', 'NOT TESTED': 'vc-nottested', 'NOT SEEN': 'vc-nottested', '-': 'vc-none' }[stateName] || 'vc-nottested';
    return '<span class="vc-pill ' + cls + '">' + esc(stateName) + '</span>';
  }
  var RESULT_TEXT = { attention: 'Needs attention', partial: 'Not fully tested', pass: 'Pass' };
  function resultPill(result) {
    var cls = { attention: 'vc-fail', partial: 'vc-nottested', pass: 'vc-pass' }[result];
    return '<span class="vc-pill ' + cls + '">' + esc(RESULT_TEXT[result]) + '</span>';
  }

  // --- the page ---------------------------------------------------------------------------------------------------------------
  function pickProject(projects) {
    var ids = projects.map(function (project) {
      return String(project.id);
    });
    if (state.pid && ids.indexOf(String(state.pid)) >= 0) return;
    var withData = projects.filter(function (project) {
      return Object.keys(storeOf(project.id).buildings).length;
    })[0];
    state.pid = String((withData || projects[0] || {}).id || '');
  }
  function buildingChoices(store) {
    return Object.keys(store.buildings).sort();
  }

  // One line, and under it (closed) one line per file with its reason. `lines` = [] shows only the line.
  function setMessage(line, lines, linesTitle) {
    state.message = line || '';
    state.lines = lines || [];
    state.linesTitle = linesTitle || '';
  }
  function messageBlock() {
    return (
      '<div class="vc-msg" id="vc-msg" role="status">' + esc(state.message) + '</div>' +
      (state.lines.length
        ? '<details class="vc-msg-details" id="vc-msg-details"><summary>' + esc(state.linesTitle) + '</summary><ul class="vc-rules">' +
          state.lines.map(function (line) { return '<li>' + esc(line) + '</li>'; }).join('') + '</ul></details>'
        : '')
    );
  }
  function plural(count, one, many) {
    return count + ' ' + (count === 1 ? one : many);
  }

  function render() {
    var host = document.getElementById('vavcheck-host');
    if (!host) return;
    ensureStyle();
    wire(host);
    var projects = projectsList();
    pickProject(projects);
    var store = state.pid ? storeOf(state.pid) : VavCheck.emptyStore();
    var buildings = buildingChoices(store);
    if (buildings.indexOf(state.building) < 0) state.building = buildings[0] || '';
    var reports = state.building ? VavCheck.reportsOf(store, state.building) : [];
    var entry = state.building ? VavCheck.entryOf(store, state.building) : {};
    var evaluated = state.building ? evaluateBuilding(store, state.building) : null;
    var airNames = evaluated ? addAirHandlers(evaluated, state.pid, state.building) : [];
    if (state.air !== AIR_NOT_KNOWN && airNames.indexOf(state.air) < 0) state.air = '';
    var main = mainOf(host);

    var projectOptions = projects
      .map(function (project) {
        return '<option value="' + esc(project.id) + '"' + (String(project.id) === String(state.pid) ? ' selected' : '') + '>' + esc(project.name || project.id) + '</option>';
      })
      .join('');
    var buildingOptions = buildings
      .map(function (name) {
        return '<option value="' + esc(name) + '"' + (name === state.building ? ' selected' : '') + '>' + esc(name) + '</option>';
      })
      .join('');
    var html =
      '<div class="vc">' +
      '<div class="vc-bar">' +
      '<select class="fi" id="vc-project" aria-label="Project" data-vc-change="project">' + (projectOptions || '<option value="">No project</option>') + '</select>' +
      (buildings.length && !treeShown() ? '<select class="fi" id="vc-building" aria-label="Building" data-vc-change="building">' + buildingOptions + '</select>' : '') +
      '<button type="button" class="btn btn-sm" id="vc-import" data-vc-act="import" title="Pick one or more WebCTRL point list reports (CSV) of one building">Import point list report</button>' +
      (folderShown() ? '<button type="button" class="btn btn-sm" id="vc-folder-now" data-vc-act="folder" title="Read the new point list reports and trend zips of the folder on this computer now">Check folder now</button>' : '') +
      '<input type="file" id="vc-file" accept=".csv,text/csv" multiple style="display:none" data-vc-change="file">' +
      (evaluated ? '<button type="button" class="btn btn-sm" id="vc-import-trend" data-vc-act="import-trend" title="Pick one or more WebCTRL trend zips (the Cx graph of a box exported as a zip). The page matches each zip to a box by the building, area and program in the path inside the file.">Import trend zips</button>' : '') +
      '<input type="file" id="vc-trend-file" accept=".zip,application/zip" multiple style="display:none" data-vc-change="trendfile">' +
      (evaluated ? '<button type="button" class="btn btn-sm" id="vc-export" data-vc-act="export" title="Download the boxes shown below as an Excel file">Download Excel</button>' : '') +
      '</div>' +
      messageBlock() +
      folderBlock();
    if (!evaluated) {
      var savedTrends = Object.keys(entry.trends || {}).length;
      if (state.building && (savedTrends || entry.programUpdatedAt)) {
        // The last point list report was deleted: the trend results and the update date stay saved.
        html +=
          sinceBlock(entry, 0) +
          '<div class="vc-empty">' + esc('A point list report is needed to show the boxes of ' + state.building + '. Saved and kept: ' + plural(savedTrends, 'trend result', 'trend results') + (entry.programUpdatedAt ? ' and the program update date' : '') + '. Import a point list report of this building.') + '</div></div>';
      } else {
        html +=
          '<div class="vc-empty">' +
          (state.pid
            ? esc('No VAV Check report is saved for this project yet.') +
              '<ol class="vc-steps"><li>Import a WebCTRL point list report (CSV) of one building.</li><li>Set the program update date.</li><li>Import the trend zips. Steps 2 and 3 show after step 1.</li></ol>'
            : 'There is no project yet. Create a project first.') +
          '</div></div>';
      }
      main.innerHTML = html;
      lastShown = null;
      drawTree(store, null);
      return;
    }
    var areas = {};
    evaluated.boxes.forEach(function (box) {
      areas[box.area || 'Building level'] = true;
    });
    if (!treeShown()) {
      state.unit = ''; // a box, and an area that only holds other areas, are picked in the tree only
      if (!areas[state.location]) state.location = '';
    }
    if (state.location && !evaluated.boxes.some(inSelectedArea)) state.location = '';
    if (state.unit && !evaluated.boxes.some(isSelectedUnit)) state.unit = '';
    var shownBoxes = evaluated.boxes.filter(function (box) {
      if (state.unit) return isSelectedUnit(box);
      if (state.location && !inSelectedArea(box)) return false;
      if (state.result && box.result !== state.result) return false;
      if (state.air === AIR_NOT_KNOWN ? box.airKnown : state.air && box.airHandler !== state.air) return false;
      return true;
    });
    lastShown = { building: state.building, evaluated: evaluated, shownBoxes: shownBoxes, reports: reports };
    var sizeChars = BasAuditLog.storeSize(store);
    html +=
      '<div class="vc-sum" id="vc-summary">' + esc(VavCheck.summaryLine(evaluated.counts)) + '</div>' +
      '<div class="vc-sub">' +
      esc('Latest report: ' + stamp(evaluated.reports[0].at, evaluated.reports[0].atSource) + '. ' + plural(reports.length, 'report', 'reports') + ' for ' + state.building + '.') +
      '</div>' +
      sinceBlock(entry, evaluated.boxes.filter(function (box) { return box.trend && !box.trend.valid; }).length) +
      '<div class="vc-bar" style="margin-top:10px">' +
      '<button type="button" class="btn btn-sm" id="vc-tree-toggle" data-vc-act="tree" title="The buildings, areas and boxes as in the WebCTRL tree">' + (treeShown() ? 'Hide tree' : 'Show tree') + '</button>' +
      (treeShown()
        ? ''
        : '<select class="fi" id="vc-location" aria-label="Filter by area" data-vc-change="location"><option value="">All areas</option>' +
          Object.keys(areas)
            .sort()
            .map(function (area) {
              return '<option value="' + esc(area) + '"' + (area === state.location ? ' selected' : '') + '>' + esc(area) + '</option>';
            })
            .join('') +
          '</select>') +
      '<select class="fi" id="vc-result" aria-label="Filter by result" data-vc-change="result">' +
      [['', 'All results'], ['attention', 'Needs attention'], ['partial', 'Not fully tested'], ['pass', 'Pass']]
        .map(function (option) {
          return '<option value="' + option[0] + '"' + (option[0] === state.result ? ' selected' : '') + '>' + option[1] + '</option>';
        })
        .join('') +
      '</select>' +
      '<select class="fi" id="vc-air" aria-label="Filter by air handler" data-vc-change="air"><option value="">All air handlers</option>' +
      airNames
        .map(function (name) {
          return '<option value="' + esc(name) + '"' + (name === state.air ? ' selected' : '') + '>' + esc(name) + '</option>';
        })
        .join('') +
      '<option value="' + AIR_NOT_KNOWN + '"' + (state.air === AIR_NOT_KNOWN ? ' selected' : '') + '>Not known</option></select>' +
      '<span class="vc-sub" id="vc-shown">Showing ' + shownBoxes.length + ' of ' + evaluated.counts.total + ' boxes</span>' +
      '</div>' +
      boxTable(shownBoxes) +
      reportsBlock(reports, sizeChars) +
      rulesBlock() +
      '</div>';
    main.innerHTML = html;
    drawTree(store, evaluated);
  }

  // --- the tree (BasTree): the buildings, areas and boxes of the project, as in WebCTRL -----------------------------------------------
  // A click on a building or an area shows its boxes in the table; a click on a box shows that box with its checks.
  var TREE_KEY = 'ch_vavcheck_tree'; // 'shown' or 'hidden', this browser only
  var tree = { view: null, pid: '', units: [] };

  function treeShown() {
    return BasTree.shown(TREE_KEY); // on a window under 1500 px the tree starts hidden: the 17 columns need the width
  }
  // The page has two parts that stay: the tree (keeps its open branches, search text and scroll place) and the content that render draws.
  function mainOf(host) {
    if (!document.getElementById('vc-main')) {
      host.innerHTML = '<div class="vc-split"><div class="vc-tree" id="vc-tree" hidden></div><div class="vc-main" id="vc-main"></div></div>';
    }
    return document.getElementById('vc-main');
  }
  function evaluateBuilding(store, building) {
    var reports = VavCheck.reportsOf(store, building);
    var entry = VavCheck.entryOf(store, building);
    return reports.length ? VavCheck.evaluate(reports, { since: entry.programUpdatedAt, trends: entry.trends }) : null;
  }
  // An area holds its own boxes and the boxes of the areas under it.
  function inSelectedArea(box) {
    var area = VavCheck.areaLabel(box);
    return area === state.location || area.indexOf(state.location + ' / ') === 0;
  }
  function isSelectedUnit(box) {
    return box.key === state.unit;
  }
  function selectedNode(evaluated) {
    if (!evaluated || !evaluated.boxes.length) return '';
    if (state.unit) return 'u:' + state.unit;
    var selectedBox = evaluated.boxes.filter(inSelectedArea)[0];
    var parts = BasDiff.pathParts((selectedBox || evaluated.boxes[0]).location);
    var depth = selectedBox && selectedBox.area ? 2 + state.location.split(' / ').length : 2;
    return 'p:' + parts.slice(0, depth).join('/');
  }
  function drawTree(store, evaluated) {
    var host = document.getElementById('vc-tree');
    var buildings = treeShown() ? buildingChoices(store) : [];
    tree.units = [];
    buildings.forEach(function (building) {
      var one = building === state.building ? evaluated : evaluateBuilding(store, building);
      if (!one) return;
      one.boxes
        .slice()
        .sort(function (a, b) {
          return a.fileOrder - b.fileOrder;
        })
        .forEach(function (box) {
          tree.units.push({ key: box.key, location: box.location, program: box.program, status: box.result, building: building });
        });
    });
    host.hidden = !tree.units.length;
    if (tree.view && (host.hidden || tree.pid !== state.pid)) {
      tree.view.destroy();
      tree.view = null;
    }
    if (host.hidden) return;
    if (!tree.view) {
      tree.pid = state.pid;
      tree.view = BasTree.mount(host, { units: tree.units, storageKey: TREE_KEY + '_open_' + state.pid, onSelect: onTreeSelect });
    }
    tree.view.update(tree.units, selectedNode(evaluated));
  }
  function onTreeSelect(node) {
    state.unit = '';
    state.location = '';
    if (node.kind === 'unit') {
      state.unit = node.unitKey;
      state.building = tree.units.filter(function (unit) { return unit.key === node.unitKey; })[0].building;
    } else if (node.kind !== 'site') {
      var path = node.id.slice(2); // "p:Site/Building/Area"
      state.building = BasDiff.buildingOf(path);
      state.location = BasDiff.areaOf(path);
    }
    setMessage();
    render();
  }

  // Box, Result, 10 point list checks, 5 trend proofs (17 columns; the area is the group header, so there is no Location column).
  var COLUMN_COUNT = 17;
  var SHORT_HEAD = { room: 'Room', points: 'Points', network: 'Network', airflow: 'Airflow', discharge: 'Discharge', valve: 'Valve', range: 'Range', loops: 'Loops', alarms: 'Alarms', co2: 'CO2' };
  // The five trend proofs a Pass needs (VavCheck.TREND_REQUIRED) are the five trend columns; sensor zero and CO2 are in the box detail.
  var TREND_HEAD = { airflow: 'Airflow', heating: 'Heating', noHotAir: 'Hot air', room: 'Room', damper: 'Damper' };
  var TREND_COLUMNS = VavCheck.TREND_REQUIRED;

  // "since" text: the date the program was updated and what it does.
  function localInput(at) {
    return at ? localISODateTime(new Date(at)) : '';
  }
  function sinceBlock(entry, staleCount) {
    var at = Number(entry.programUpdatedAt) || 0;
    return (
      '<div class="vc-since"><label for="vc-since">Program updated on</label>' +
      '<input type="datetime-local" class="fi" id="vc-since" data-vc-change="since" value="' + esc(localInput(at)) + '" title="The trend proofs use the samples from this time on. A fault that is also in the samples before it is marked: also before the update.">' +
      '<span class="vc-sub" style="margin-top:0">' +
      esc(at ? 'Trend proofs use samples from ' + VavCheck.trendClock(at) + ' on.' : 'Set this before you import trend zips. Without it the proofs use all samples.') +
      (staleCount ? ' ' + plural(staleCount, 'box has a trend result', 'boxes have a trend result') + ' worked out with another date or an older rule. The computer that holds the trend zips reads them again by itself while this page is open; on another computer use Import trend zips.' : '') +
      '</span></div>'
    );
  }

  function trendTitle(box, proof) {
    var one = box.trend.record.proofs[proof];
    return VavCheck.TREND_LABEL[proof] + ': ' + one.value + (one.when ? ' (' + one.when + ')' : '');
  }
  // The five trend cells of a box, or one cell over the five columns when there is nothing to show.
  function trendCells(box) {
    if (!box.trend) return '<td colspan="' + TREND_COLUMNS.length + '" class="vc-span">No trend zip</td>';
    if (!box.trend.valid) {
      return '<td colspan="' + TREND_COLUMNS.length + '" class="vc-span" title="This result was worked out with another program update date or an older rule. The computer that holds the trend zips reads the zip again by itself while this page is open.">Waits for a new read of the zip</td>';
    }
    return TREND_COLUMNS.map(function (proof) {
      var one = box.trend.record.proofs[proof];
      return '<td title="' + esc(trendTitle(box, proof)) + '">' + (one ? pill(one.state) : '') + '</td>';
    }).join('');
  }

  function isOpen(box) {
    return !!state.open[box.key] || isSelectedUnit(box); // the box picked in the tree shows its checks
  }

  function boxTable(boxes) {
    var checkHead = VavCheck.CHECK_ORDER.map(function (name) {
      return '<th title="' + esc(VavCheck.CHECK_LABEL[name] + ': ' + VavCheck.RULE_TEXT[name]) + '">' + esc(SHORT_HEAD[name]) + '</th>';
    }).join('');
    var trendHead = TREND_COLUMNS.map(function (proof) {
      return '<th title="' + esc(VavCheck.TREND_LABEL[proof] + ': ' + VavCheck.TREND_RULE_TEXT[proof]) + '">' + esc(TREND_HEAD[proof]) + '</th>';
    }).join('');
    var head =
      '<tr><th class="vc-left" rowspan="2" title="The box as WebCTRL names it: the room and the tag">Box</th>' +
      '<th rowspan="2" title="Needs attention when any check or trend proof failed or needs a look. Pass needs every point list check passed and the trend to prove airflow, heating, no hot air, room and damper.">Result</th>' +
      '<th colspan="' + VavCheck.CHECK_ORDER.length + '" class="vc-band" title="Checks of the newest point list report of the box">Point list report</th>' +
      '<th colspan="' + TREND_COLUMNS.length + '" class="vc-band" title="Proofs from the trend zip of the box (the Cx graph exported from WebCTRL). Open a box for all seven.">Trends</th></tr>' +
      '<tr>' + checkHead + trendHead + '</tr>';
    var body = '';
    var group = null;
    var inGroup = 0;
    boxes.forEach(function (box) {
      var area = VavCheck.areaLabel(box);
      if (area !== group) {
        group = area;
        inGroup = 0;
        var same = boxes.filter(function (other) {
          return VavCheck.areaLabel(other) === area;
        });
        body += '<tr class="vc-group"><td colspan="' + COLUMN_COUNT + '">' + esc(VavCheck.groupLine(area, same)) + '</td></tr>';
      }
      var cells =
        '<td class="vc-left"><div class="vc-tag">' + esc(box.program) + '</div>' + '<div class="vc-air">' + esc(airLine(box)) + '</div>' + (box.flaggedLabels.length ? '<div class="vc-why">' + esc('Look at: ' + box.flaggedLabels.join(', ')) + '</div>' : '') + '</td>' +
        '<td>' + resultPill(box.result) + '</td>';
      VavCheck.CHECK_ORDER.forEach(function (name) {
        cells += '<td title="' + esc(box.checks[name].label + ': ' + box.checks[name].value) + '">' + pill(box.checks[name].state) + '</td>';
      });
      cells += trendCells(box);
      body +=
        '<tr class="vc-row' + (inGroup % 2 ? ' vc-alt' : '') + '" data-vc-act="toggle" data-vc-key="' + esc(box.key) + '" aria-expanded="' + (isOpen(box) ? 'true' : 'false') + '">' + cells + '</tr>';
      inGroup++;
      body += isOpen(box) ? detailRow(box) : '<tr class="vc-detail" hidden><td colspan="' + COLUMN_COUNT + '"></td></tr>';
    });
    if (!boxes.length) body = '<tr><td colspan="' + COLUMN_COUNT + '" class="vc-left">No box matches the filters.</td></tr>';
    return (
      '<div class="vc-outer"><table class="vc-tbl" id="vc-table"><colgroup>' +
      '<col class="vc-col-box"><col class="vc-col-result">' +
      '<col class="vc-col-check">'.repeat(VavCheck.CHECK_ORDER.length) +
      '<col class="vc-col-trend">'.repeat(TREND_COLUMNS.length) +
      '</colgroup><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>'
    );
  }

  function proofSpan(one) {
    if (!one.from) return '';
    return VavCheck.trendClock(one.from) + (one.to && one.to !== one.from ? ' to ' + VavCheck.trendClock(one.to) : '') + (one.samples ? ', ' + plural(one.samples, 'sample', 'samples') : '');
  }

  var DETAIL_COLS = '<colgroup><col style="width:14%"><col style="width:9%"><col style="width:41%"><col style="width:36%"></colgroup>';
  // The trend proofs first, the point list checks second.
  function detailRow(box) {
    var rows = '';
    VavCheck.CHECK_ORDER.forEach(function (name) {
      var check = box.checks[name];
      rows += '<tr><td>' + esc(check.label) + '</td><td>' + pill(check.state) + '</td><td>' + esc(check.value) + '</td><td>' + esc(check.rule) + '</td></tr>';
    });
    var trendRows = '';
    var trendNote;
    if (!box.trend) {
      trendNote = 'No trend zip is imported for this box. Export the Cx graph of the box in WebCTRL as a zip and use "Import trend zips".';
    } else {
      var record = box.trend.record;
      trendNote =
        'Trend file ' + record.fileName + ', samples from ' + (record.first ? VavCheck.trendClock(record.first) : '-') + ' to ' + (record.last ? VavCheck.trendClock(record.last) : '-') +
        (record.since ? '. Proofs use samples from ' + VavCheck.trendClock(record.since) + ' on (program update)' : '. No program update date was set: all samples are used') +
        (box.trend.valid ? '.' : '. The program update date of the building or the rule is now different: this result waits for a new read of the zip.');
      if (box.trend.valid) {
        VavCheck.TREND_ORDER.forEach(function (proof) {
          var one = record.proofs[proof];
          if (!one) return;
          trendRows +=
            '<tr><td>' + esc(VavCheck.TREND_LABEL[proof]) + '</td><td>' + pill(one.state) + (one.when ? '<div class="vc-why">' + esc(one.when) + '</div>' : '') + '</td><td>' + esc(one.value) +
            (proofSpan(one) ? '<div class="vc-why">' + esc(proofSpan(one)) + '</div>' : '') + '</td><td>' + esc(VavCheck.TREND_RULE_TEXT[proof]) + '</td></tr>';
        });
      }
    }
    return (
      '<tr class="vc-detail"><td colspan="' + COLUMN_COUNT + '">' +
      '<div style="font-size:12px;margin-bottom:6px">' + esc(box.program + ' in ' + VavCheck.areaLabel(box) + '. ' + airLine(box) + '.') + '</div>' +
      '<div class="vc-dtitle">Trends</div>' +
      '<div style="font-size:12px;margin-bottom:6px">' + esc(trendNote) + '</div>' +
      (trendRows
        ? '<table class="vc-dtbl">' + DETAIL_COLS + '<thead><tr><th>Trend proof</th><th>Result</th><th>What the trend shows</th><th>Rule</th></tr></thead><tbody>' + trendRows + '</tbody></table>'
        : '') +
      '<div class="vc-dtitle">' + esc('Point list report (latest: ' + stamp(box.latest.at, box.latest.atSource) + '; in ' + plural(box.reportCount, 'report', 'reports') + ')') + '</div>' +
      '<table class="vc-dtbl">' + DETAIL_COLS + '<thead><tr><th>Check</th><th>Result</th><th>What the report shows</th><th>Rule</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '</td></tr>'
    );
  }

  function reportsBlock(reports, sizeChars) {
    var rows = reports
      .map(function (report) {
        var boxCount = Object.keys(report.boxes).length;
        return (
          '<tr><td class="vc-left">' + esc(stamp(report.at, report.atSource)) + '</td><td class="vc-left">' + esc(report.fileName) + '</td><td>' + boxCount + '</td>' +
          '<td class="vc-left">' + esc((report.importedBy || 'unknown') + (report.importedAt ? ', ' + new Date(report.importedAt).toLocaleDateString('en-US') : '')) + '</td>' +
          '<td><button type="button" class="btn btn-sm" data-vc-act="delete" data-vc-id="' + esc(report.id) + '">Delete</button></td></tr>'
        );
      })
      .join('');
    return (
      '<details id="vc-reports"><summary>Reports for this building (' + reports.length + '), newest first</summary>' +
      '<div class="vc-sub">' + esc('Saved size for this building: ' + kb(sizeChars) + (sizeChars > STORE_WARN_CHARS ? '. This is over 1 MB: delete reports that are no longer needed.' : '.')) + '</div>' +
      '<div class="vc-outer"><table class="vc-tbl"><colgroup><col style="width:28%"><col style="width:30%"><col style="width:9%"><col style="width:21%"><col style="width:12%"></colgroup>' +
      '<thead><tr><th class="vc-left">Report time</th><th class="vc-left">File</th><th>Boxes</th><th class="vc-left">Imported by</th><th>Remove</th></tr></thead><tbody>' + rows + '</tbody></table></div></details>'
    );
  }

  function rulesBlock() {
    var items = VavCheck.CHECK_ORDER.map(function (name) {
      return '<li><b>' + esc(VavCheck.CHECK_LABEL[name]) + '.</b> ' + esc(VavCheck.RULE_TEXT[name]) + '</li>';
    })
      .concat(
        VavCheck.TREND_ORDER.map(function (proof) {
          return '<li><b>Trend: ' + esc(VavCheck.TREND_LABEL[proof]) + '.</b> ' + esc(VavCheck.TREND_RULE_TEXT[proof]) + '</li>';
        }),
      )
      .join('');
    return (
      '<details id="vc-rules"><summary>How each check decides</summary><ul class="vc-rules">' + items +
      '<li>PASS, FAIL (the samples prove a fault), CHECK (look at it in WebCTRL: it is not proven wrong), NO DATA (a point the check needs is not in the report or the zip), NOT TESTED (the report cannot judge it), NOT SEEN (the trend has no time that shows it) and a dash (the check does not apply to the box). Needs attention = at least one FAIL or CHECK in a check or a trend proof. Pass = every point list check passed and the trend proves airflow, heating, no hot air, room and damper. The trend proofs use the samples from the program update date on. A FAIL or CHECK is marked "also before the update" (it is also FAIL or CHECK on the samples before it), "new since the update" (it passed before) or "not tested before the update" (the proof could not be worked out before). A PASS that was FAIL or CHECK before is marked "was FAIL before the update" or "was CHECK before the update".</li></ul></details>'
    );
  }

  // --- actions ----------------------------------------------------------------------------------------------------------------------
  function wire(host) {
    if (wired) return;
    wired = true;
    host.addEventListener('click', function (event) {
      var target = event.target.closest ? event.target.closest('[data-vc-act]') : null;
      if (!target) return;
      var act = target.getAttribute('data-vc-act');
      if (act === 'import') document.getElementById('vc-file').click();
      else if (act === 'import-trend') document.getElementById('vc-trend-file').click();
      else if (act === 'folder') loadFromFolder({});
      else if (act === 'tree') {
        BasTree.toggleShown(TREE_KEY);
        render();
      }
      else if (act === 'toggle') {
        var key = target.getAttribute('data-vc-key');
        state.open[key] = !state.open[key];
        render();
      } else if (act === 'delete') removeReport(target.getAttribute('data-vc-id'));
      else if (act === 'export') exportExcel();
    });
    host.addEventListener('change', function (event) {
      var target = event.target;
      var what = target.getAttribute && target.getAttribute('data-vc-change');
      if (!what) return;
      if (what === 'project') {
        state.pid = target.value;
        state.building = '';
        state.location = '';
        state.unit = '';
        setMessage();
        folderState.line = '';
        folderState.lines = [];
        render();
        autoFolderLoad();
      } else if (what === 'building') {
        state.building = target.value;
        state.location = '';
        state.unit = '';
        setMessage();
        render();
      } else if (what === 'location') {
        state.location = target.value;
        state.unit = '';
        setMessage();
        render();
      } else if (what === 'air') {
        state.air = target.value;
        state.unit = '';
        setMessage();
        render();
      } else if (what === 'result') {
        state.result = target.value;
        state.unit = '';
        setMessage();
        render();
      } else if (what === 'file') importFiles(Array.prototype.slice.call(target.files || []), target);
      else if (what === 'trendfile') importTrendZips(Array.prototype.slice.call(target.files || []), target);
      else if (what === 'since') saveSince(target.value);
    });
    // The redraw that waited for the focus to leave an input or a select of the page.
    host.addEventListener('focusout', function () {
      setTimeout(function () {
        if (folderState.redrawWaiting && !focusInPage()) {
          folderState.redrawWaiting = false;
          render();
        }
      }, 0);
    });
    // The window or the tab gets the focus while the page is the visible view: look at the folder.
    window.addEventListener('focus', function () {
      if (pageVisible()) autoFolderLoad();
    });
    window.addEventListener('dbFullPull', function () {
      if (pageVisible()) autoFolderLoad();
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && pageVisible()) autoFolderLoad();
    });
  }

  // --- reading and saving files: one core for the import buttons and for the folder of this PC --------------------------------
  // `files` are File objects (or objects with the same name, lastModified, text() and arrayBuffer()). Nothing is saved while they are read.
  // One entry per file: { name, used, lines, items, fromReader }. `lines` say what happened to the file, in words; `fromReader` is true when the file
  // could not be fetched from the folder reader (the folder run then reads it again later).
  async function readReportFiles(files) {
    var entries = files.map(function (file) {
      return { name: file.name, used: false, lines: [], items: [], fromReader: false };
    });
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      try {
        var rows = csvParseText(await file.text());
        var read = VavCheck.readReport(rows, rows.length ? emDetectColMap(rows[0]) : null);
        if (read.error) {
          entries[i].lines.push(read.error);
          continue;
        }
        if (!read.counts.boxes) {
          entries[i].lines.push('no VAV box found (a box has an Air Flow point and an Air Flow Set Point point).');
          continue;
        }
        read.buildings.forEach(function (item) {
          entries[i].items.push({ building: item.building, boxes: item.counts.boxes, report: VavCheck.finishReport(item, file.name, file.lastModified, whoName(), Date.now()) });
        });
      } catch (e) {
        entries[i].lines.push('could not be read (' + (e && e.message ? e.message : e) + ').');
        entries[i].fromReader = !!(e && e.fromReader);
      }
    }
    return entries;
  }

  // The saved key is read again right before the write, and the reports are added to what is saved at that moment: a change that synced
  // while the files were read is kept. Writes only when a report was really added. Returns { lastBuilding, boxesSaved, boxKeys }.
  // `cause` names an automatic save (the folder): DB.set keeps a save that no person and no named cause made in this browser only.
  async function saveReports(pid, entries, cause) {
    var store = storeOf(pid);
    var changed = false;
    var lastBuilding = '';
    var boxesSaved = 0;
    var boxKeys = [];
    entries.forEach(function (entry) {
      entry.items.forEach(function (item) {
        var added = VavCheck.addReport(store, item.building, item.report);
        lastBuilding = item.building;
        if (!added.added) {
          entry.alreadySaved = true;
          entry.lines.push(item.building + ' is already saved (same content as the report of ' + stamp(added.duplicateOf.at, added.duplicateOf.atSource) + '), counted once.');
          return;
        }
        store = added.store;
        changed = true;
        entry.used = true;
        boxesSaved += item.boxes;
        Object.keys(item.report.boxes).forEach(function (key) {
          boxKeys.push(item.building + '\n' + key);
        });
        entry.lines.push('saved ' + plural(item.boxes, 'box', 'boxes') + ' of ' + item.building + ', report time ' + stamp(item.report.at, item.report.atSource) + '.');
      });
    });
    if (changed) await DB.set(keyOf(pid), store, cause);
    return { lastBuilding: lastBuilding, boxesSaved: boxesSaved, boxKeys: boxKeys };
  }

  function entryLines(entries) {
    return entries.map(function (entry) {
      return entry.name + ': ' + entry.lines.join(' ');
    });
  }

  // The message is one line ("2 files read. Reports saved for 6 boxes. 1 file not used.") and, closed under it, one line per file with its reason.
  // Reads and saves the point list reports for one project. -> { line, lines, lastBuilding } (the words of the message).
  async function importFilesInto(pid, files) {
    var entries = await readReportFiles(files); // the files are read first, then the key is read again
    var saved = await saveReports(pid, entries, 'VAV Check: import point list reports'); // many files can take longer than a click counts
    var notUsed = entries.filter(function (one) { return !one.used; }).length;
    return {
      line: plural(files.length, 'file', 'files') + ' read. Reports saved for ' + plural(saved.boxesSaved, 'box', 'boxes') + '.' + (notUsed ? ' ' + plural(notUsed, 'file', 'files') + ' not used.' : ''),
      lines: entryLines(entries),
      lastBuilding: saved.lastBuilding,
    };
  }
  async function importFiles(files, input) {
    if (!files.length) return;
    if (!state.pid) {
      setMessage('Pick a project first.');
      render();
      return;
    }
    var done = await importFilesInto(state.pid, files);
    if (done.lastBuilding) state.building = done.lastBuilding;
    setMessage(done.line, done.lines, 'Show each file');
    if (input) input.value = '';
    render();
  }

  // A source with no sample is a point that was not trended: the line says so and names each one, and no box is marked.
  function noSampleLine(notRead) {
    return plural(notRead.length, 'point', 'points') + ' with no sample (not trended, no fault of a box): ' + notRead.map(function (one) { return one.path + ' (' + one.reason.replace(/\.$/, '') + ')'; }).join('; ') + '.';
  }
  function noSampleText(entries) {
    var count = entries.reduce(function (sum, one) { return sum + (one.noSample || 0); }, 0);
    return count ? ' ' + plural(count, 'point', 'points') + ' with no sample (not trended).' : '';
  }

  // Matches the units of a parsed zip (btReadTrendZip) to the boxes of one project by building, area and program of the path, works out the proofs
  // and keeps only the results. The import buttons (readTrendFiles) and the shared folder run (vavFolderConsumer) both use it: ONE matcher.
  // fill(entry, name, merged) puts the items and the lines of the zip into the entry { name, used, lines, items, fromReader, unmatched };
  // `unmatched` is true when a unit of the zip found no box (a later point list report may fit it).
  function trendMatcher(pid) {
    var first = storeOf(pid);
    var targets = VavCheck.trendTargets(first);
    var boxInfo = {}; // building -> { key -> evaluated box } (the setpoints of the newest report)
    function boxOf(building, key) {
      if (!boxInfo[building]) {
        var byKey = {};
        var list = VavCheck.reportsOf(first, building);
        if (list.length) VavCheck.evaluate(list).boxes.forEach(function (box) { byKey[box.key] = box; });
        boxInfo[building] = byKey;
      }
      return boxInfo[building][key];
    }
    return {
      fill: async function (entry, name, merged) {
        if (merged.notRead && merged.notRead.length) {
          entry.noSample = merged.notRead.length;
          entry.lines.push(noSampleLine(merged.notRead));
        }
        if (!merged.units || !merged.units.length) {
          entry.lines.push('the zip holds no one-point trend files with a path, so it cannot be matched to a box.');
          entry.unmatched = true;
          return;
        }
        var plan = VavCheck.planTrendUnits(merged.units, targets);
        plan.unmatched.forEach(function (one) {
          entry.lines.push('not matched: ' + one.reason + '.');
          entry.unmatched = true;
        });
        for (var m = 0; m < plan.matched.length; m++) {
          var one = plan.matched[m];
          var box = boxOf(one.target.building, one.target.key);
          var evidence = VavCheck.trendEvidence(one.series, { since: VavCheck.sinceOf(first, one.target.building), setpoints: box ? box.setpoints : null, facts: box ? box.facts : null });
          entry.items.push({ target: one.target, record: VavCheck.trendRecord(name, Date.now(), evidence) });
          await btYieldToBrowser(); // a zip of a whole building holds many boxes
        }
      },
    };
  }
  function trendEntry(name) {
    return { name: name, used: false, lines: [], items: [], fromReader: false, unmatched: false };
  }
  // A zip that could not be read or is no trend zip: the line says why.
  function trendFailure(entry, e) {
    if (e && e.notRead) {
      entry.noSample = e.notRead.length;
      entry.lines.push('holds no sample. ' + noSampleLine(e.notRead));
    } else if (e && e.notUsable) entry.lines.push('is not a trend zip (' + e.message.replace(/\.$/, '') + ').');
    else entry.lines.push('could not be read (' + (e && e.message ? e.message : e) + ').');
    entry.fromReader = !!(e && e.fromReader);
  }

  // Reads the trend zips of the import buttons one at a time (one zip in memory). One entry per zip.
  async function readTrendFiles(pid, files) {
    var entries = files.map(function (file) {
      return trendEntry(file.name);
    });
    var matcher = trendMatcher(pid);
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      try {
        await matcher.fill(entries[i], file.name, await btReadTrendZip(await file.arrayBuffer()));
      } catch (e) {
        trendFailure(entries[i], e);
      }
    }
    return entries;
  }

  // The saved key is read again right before the write. A zip is used when at least one of its boxes got a saved result.
  // Writes only when a result was really saved. Returns { savedCount, lastBuilding, boxKeys }.
  async function saveTrends(pid, entries, cause) {
    var store = storeOf(pid);
    var savedBoxes = {};
    var lastBuilding = '';
    entries.forEach(function (entry) {
      entry.items.forEach(function (item) {
        var added = VavCheck.addTrend(store, item.target.building, item.target.key, item.record);
        if (!added.saved) {
          entry.alreadySaved = true;
          entry.lines.push(item.target.program + ' not changed: ' + added.why + '.');
          return;
        }
        store = added.store;
        savedBoxes[item.target.building + '\n' + item.target.key] = true;
        entry.used = true;
        lastBuilding = item.target.building;
        var proven = VavCheck.TREND_ORDER.filter(function (proof) {
          return item.record.proofs[proof].state === 'PASS';
        }).length;
        entry.lines.push('saved the trend result of ' + item.target.program + ' (' + proven + ' of ' + VavCheck.TREND_ORDER.length + ' proofs passed).');
      });
    });
    var boxKeys = Object.keys(savedBoxes);
    if (boxKeys.length) await DB.set(keyOf(pid), store, cause);
    return { savedCount: boxKeys.length, lastBuilding: lastBuilding, boxKeys: boxKeys };
  }

  // The message is one line ("16 zips read. Trend results saved for 13 boxes. 3 zips not used.") and, closed under it, one line per zip.
  async function importTrendZips(files, input) {
    if (!files.length) return;
    if (!state.pid) {
      setMessage('Pick a project first.');
      render();
      return;
    }
    if (typeof btReadTrendZip !== 'function') {
      setMessage('The trend zip reader is not loaded.');
      render();
      return;
    }
    var done = await importTrendZipsInto(state.pid, files);
    if (done.lastBuilding) state.building = done.lastBuilding;
    setMessage(done.line, done.lines, 'Show each zip');
    if (input) input.value = '';
    render();
  }
  // Reads the trend zips, matches them to the boxes of one project and saves the results. -> { line, lines, lastBuilding } (the words of the message).
  async function importTrendZipsInto(pid, files) {
    var entries = await readTrendFiles(pid, files);
    var saved = await saveTrends(pid, entries, 'VAV Check: import trend zips'); // the key is read again now, after the zips are read
    var notUsed = entries.filter(function (one) { return !one.used; }).length;
    return {
      line: plural(files.length, 'zip', 'zips') + ' read. Trend results saved for ' + plural(saved.savedCount, 'box', 'boxes') + '.' + (notUsed ? ' ' + plural(notUsed, 'zip', 'zips') + ' not used.' : '') + noSampleText(entries),
      lines: entryLines(entries),
      lastBuilding: saved.lastBuilding,
    };
  }

  // --- the folder of this PC (backlog 10eba04b) ---------------------------------------------------------------------------------
  // New point list reports and trend zips of the folder that the reader of this PC serves (tools/trend-zip-reader.js) are loaded by themselves,
  // through the same read and save code as the import buttons. Local site only (localhost or 127.0.0.1, port 8888). Read only: no file is changed.
  // The ledger of what was handled is ONE local record per project (key "vavcheckfolder|<projectId>", same shape as the trend zip ledger:
  // { v, zips: { name: { size, mtime, readAt, ... } } }). It stays in this browser and is never synced.
  var EARLIEST_UPDATE = Date.UTC(2000, 0, 1);
  var FOLDER_CAUSE = 'auto: VAV Check, new files in the folder';
  var FOLDER_LOOKBACK = 10; // with no saved report: the newest owned point list among the newest 10 files
  var folderState = { running: false, again: null, promise: null, line: '', lines: [], title: '', redrawWaiting: false };

  function folderShown() {
    return btFolderAutoAllowed(window.location.hostname, window.location.port) || !!folderState.line;
  }
  function folderLedgerKey(pid) {
    return 'vavcheckfolder|' + pid;
  }
  function folderLedgerGet(pid) {
    return btGraphGet(folderLedgerKey(pid)).then(function (rec) {
      return rec && rec.zips ? rec : { v: 1, zips: {} };
    });
  }
  // A report that a person deletes on the page must not come back from the folder: its file name is marked in the ledger.
  async function folderMarkDeleted(pid, fileName) {
    var ledger = await folderLedgerGet(pid);
    ledger.zips[fileName] = { deleted: true, deletedAt: Date.now() };
    await btGraphPut(folderLedgerKey(pid), ledger);
  }

  function folderClock() {
    return new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
  function folderBlock() {
    if (!folderShown() || !folderState.line) return '<div id="vc-folder"></div>';
    var old = document.getElementById('vc-folder-details');
    var open = old && old.open;
    return (
      '<div id="vc-folder"><div class="vc-msg" id="vc-folder-msg" role="status">' + esc(folderState.line) + '</div>' +
      (folderState.lines.length
        ? '<details class="vc-msg-details" id="vc-folder-details"' + (open ? ' open' : '') + '><summary>' + esc(folderState.title) + '</summary><ul class="vc-rules">' +
          folderState.lines.map(function (line) { return '<li>' + esc(line) + '</li>'; }).join('') + '</ul></details>'
        : '') +
      '</div>'
    );
  }
  function paintFolder() {
    var box = document.getElementById('vc-folder');
    if (box) box.outerHTML = folderBlock();
  }
  // The focus is in an input or a select of the page: a redraw now would take the focus away.
  function focusInPage() {
    var host = document.getElementById('vavcheck-host');
    var active = document.activeElement;
    return !!(host && active && host.contains(active) && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName));
  }
  function redrawWhenSafe() {
    if (focusInPage()) {
      folderState.redrawWaiting = true;
      paintFolder();
      return;
    }
    folderState.redrawWaiting = false;
    render();
  }
  function setFolderStatus(pid, line, lines) {
    if (state.pid !== pid) return false; // the project was changed during the run: this result is not shown for the other project
    folderState.line = line;
    folderState.lines = lines || [];
    folderState.title = 'Show each file';
    return true;
  }
  function folderFile(name, mtime, getBytes) {
    function bytes() {
      return getBytes(name).catch(function (e) {
        var failure = new Error(e && e.message ? e.message : String(e));
        failure.fromReader = true;
        throw failure;
      });
    }
    return {
      name: name,
      lastModified: mtime,
      arrayBuffer: bytes,
      text: function () {
        return bytes().then(function (buffer) {
          return new TextDecoder('utf-8').decode(buffer);
        });
      },
    };
  }
  function newestReportAt(store) {
    var newest = 0;
    Object.keys(store.buildings).forEach(function (building) {
      VavCheck.reportsOf(store, building).forEach(function (report) {
        if (report.at > newest) newest = report.at;
      });
    });
    return newest;
  }
  function updateDates(store) {
    var dates = {};
    Object.keys(store.buildings).forEach(function (building) {
      var at = VavCheck.sinceOf(store, building);
      if (at) dates[building] = at;
    });
    return dates;
  }
  function listsKeyOf(store) {
    var ids = [];
    Object.keys(store.buildings).forEach(function (building) {
      VavCheck.reportsOf(store, building).forEach(function (report) {
        ids.push(building + '|' + report.id);
      });
    });
    return ids.sort().join(';');
  }

  // --- the VAV Check as a user of the shared folder run -------------------------------------------------------------------------
  // The zips of the folder are read ONCE by the shared run (bas-trends.js btFolderLoad / btTzRun): it hands each parsed zip to this consumer, which
  // matches the units to the boxes of every project that has VAV Check data and saves the trend results (not the samples, those go to the Trend Graphs).
  // The ledger is the one of the shared run (the zip row, part "vav": { "<projectId>": { datesKey, listsKey, unmatched } }).
  // A zip is used for a project only when its file time is not before the program update date of the project's buildings. It is used again when
  // that date changed (datesKey) or, when a unit found no box, when the saved point list reports changed (listsKey).
  var vavFolder = { ledger: null, files: {}, projects: [], runAt: 0 };

  // The zips an older version of this page handled (the local record "vavcheckfolder|<projectId>") count as handled here: they are taken over once.
  async function vavAdoptOldRows(ledger) {
    if (ledger.adopted && ledger.adopted.vav) return false;
    var projects = projectsList();
    for (var i = 0; i < projects.length; i++) {
      var pid = projects[i].id;
      var old = await folderLedgerGet(pid);
      Object.keys(old.zips).forEach(function (name) {
        var oldRow = old.zips[name];
        if (!/\.zip$/i.test(name) || oldRow.deleted || !oldRow.datesKey) return;
        var row = ledger.zips[name];
        if (row && (row.size !== oldRow.size || row.mtime !== oldRow.mtime)) return; // the file changed since: nothing to take over
        row = ledger.zips[name] = row || { size: oldRow.size, mtime: oldRow.mtime };
        row.vav = row.vav || {};
        if (!row.vav[pid]) row.vav[pid] = { datesKey: oldRow.datesKey, listsKey: oldRow.listsKey, unmatched: !!oldRow.unmatched };
      });
    }
    ledger.adopted = Object.assign({}, ledger.adopted, { vav: true });
    return true;
  }

  function vavProjectOf(pid) {
    var store = storeOf(pid);
    var dates = updateDates(store);
    var earliest = Object.keys(dates).reduce(function (least, building) {
      return !least || dates[building] < least ? dates[building] : least;
    }, 0);
    return {
      pid: pid,
      store: store,
      earliest: earliest,
      datesKey: 'rule ' + VavCheck.TREND_RULE_VERSION + ';' + Object.keys(dates).sort().map(function (building) { return building + '=' + dates[building]; }).join(';'),
      listsKey: listsKeyOf(store),
      matcher: earliest ? trendMatcher(pid) : null,
      entries: [], // read, not saved yet
      all: [], // every entry of this run (the lines of the status)
      boxKeys: {},
      parts: {}, // zip name -> the ledger part
      olderZips: 0,
      zipsListed: 0,
    };
  }
  // Does the project use this zip? (a file time before the program update date: no; a part with the same dates and lists: no)
  function vavWants(project, file, row) {
    if (!project.earliest || file.mtime < project.earliest) return false;
    var part = row && row.vav && row.vav[project.pid];
    return !part || part.datesKey !== project.datesKey || (!!part.unmatched && part.listsKey !== project.listsKey);
  }

  var vavConsumer = {
    id: 'vav',
    begin: async function (files, ledger) {
      vavFolder.ledger = ledger;
      vavFolder.files = {};
      files.forEach(function (file) {
        vavFolder.files[file.name] = file;
      });
      var changed = await vavAdoptOldRows(ledger);
      vavFolder.projects = projectsList()
        .filter(function (project) {
          return Object.keys(storeOf(project.id).buildings).length;
        })
        .map(function (project) {
          var one = vavProjectOf(String(project.id));
          var before = vavFolder.projects.filter(function (prev) { return prev.pid === one.pid; })[0];
          if (before) { // what the last run did and no status line has shown yet
            one.all = before.all;
            one.boxKeys = before.boxKeys;
          }
          one.zipsListed = files.length;
          one.olderZips = one.earliest ? files.filter(function (file) { return file.mtime < one.earliest; }).length : 0;
          return one;
        });
      return changed;
    },
    wants: function (file, row) {
      return vavFolder.projects.some(function (project) {
        return vavWants(project, file, row);
      });
    },
    use: async function (file, read) {
      var row = vavFolder.ledger.zips[file.name];
      var current = row && row.size === file.size && row.mtime === file.mtime ? row : null;
      for (var i = 0; i < vavFolder.projects.length; i++) {
        var project = vavFolder.projects[i];
        if (!vavWants(project, file, current)) continue;
        var entry = trendEntry(file.name);
        await project.matcher.fill(entry, file.name, read);
        project.entries.push(entry);
        project.all.push(entry);
      }
    },
    fail: async function (file, why, error) {
      var row = vavFolder.ledger.zips[file.name];
      var current = row && row.size === file.size && row.mtime === file.mtime ? row : null;
      vavFolder.projects.forEach(function (project) {
        if (!vavWants(project, file, current)) return;
        var entry = trendEntry(file.name);
        trendFailure(entry, error);
        project.entries.push(entry);
        project.all.push(entry);
      });
    },
    // Saves the results of the zips read so far (one write for each project); the ledger parts of these zips are returned.
    flush: async function () {
      var parts = {};
      for (var i = 0; i < vavFolder.projects.length; i++) {
        var project = vavFolder.projects[i];
        if (!project.entries.length) continue;
        var saved = await saveTrends(project.pid, project.entries, FOLDER_CAUSE);
        saved.boxKeys.forEach(function (key) { project.boxKeys[key] = true; });
        var listsKey = listsKeyOf(storeOf(project.pid));
        project.entries.forEach(function (entry) {
          var row = vavFolder.ledger.zips[entry.name];
          var file = vavFolder.files[entry.name];
          var kept = row && file && row.size === file.size && row.mtime === file.mtime && row.vav ? row.vav : {};
          parts[entry.name] = Object.assign({}, kept, parts[entry.name] || {});
          parts[entry.name][project.pid] = { datesKey: project.datesKey, listsKey: listsKey, unmatched: entry.unmatched };
        });
        project.entries = [];
        if (saved.savedCount && state.pid === project.pid && pageVisible()) redrawWhenSafe();
      }
      return parts;
    },
  };
  btFolderRegister(vavConsumer);

  // The status of the zips of the last run for the project of the page: the words that follow the point list part of the line.
  function zipStatus(pid) {
    var project = vavFolder.projects.filter(function (one) { return one.pid === String(pid); })[0];
    if (!project) return { entries: [], savedCount: 0, standing: [], note: '' };
    var standing = [];
    if (project.olderZips) standing.push(plural(project.olderZips, 'older zip', 'older zips') + ' not read: saved before the program update.');
    var note = !project.earliest && project.zipsListed ? 'Set the program update date to load the trend zips.' : '';
    return { entries: project.all, savedCount: Object.keys(project.boxKeys).length, standing: standing, note: note };
  }

  // The line of the folder check: the point list reports (lead) and the trend zips of the last shared run. Shown for the project of the page.
  function composeFolderLine(pid, lead) {
    lead = lead || { plEntries: [], standing: [], boxKeys: {} };
    var zips = zipStatus(pid);
    var parts = [];
    if (lead.plEntries.length) parts.push(plural(lead.plEntries.length, 'report', 'reports'));
    if (zips.entries.length) parts.push(plural(zips.entries.length, 'trend zip', 'trend zips'));
    var allEntries = lead.plEntries.concat(zips.entries);
    var already = allEntries.filter(function (one) { return !one.used && one.alreadySaved; }).length;
    var notUsed = allEntries.filter(function (one) { return !one.used && !one.alreadySaved; }).length;
    var savedKeys = Object.assign({}, lead.boxKeys);
    var savedCount = Object.keys(savedKeys).length + zips.savedCount;
    var line = 'Folder checked ' + folderClock() + ': ' + (parts.length ? parts.join(' and ') + ' read.' : 'no new files.');
    if (savedCount) line += ' Results saved for ' + plural(savedCount, 'box', 'boxes') + '.';
    if (already) line += ' ' + plural(already, 'file is', 'files are') + ' already saved.';
    if (notUsed) line += ' ' + plural(notUsed, 'file', 'files') + ' not used.';
    line += noSampleText(zips.entries);
    if (zips.note) line += ' ' + zips.note;
    vavFolder.projects.forEach(function (project) {
      if (project.pid === String(pid)) {
        project.all = [];
        project.boxKeys = {};
      }
    });
    if (!setFolderStatus(pid, line, entryLines(allEntries).concat(lead.standing, zips.standing))) return;
    if (savedCount && pageVisible()) redrawWhenSafe();
    else if (pageVisible()) paintFolder();
  }

  // The shared run tells what it does: the line of this page says so while it runs, and gives the result when it has ended (a run that the Trend
  // Graphs page started has no point list part).
  btFolderSubscribe(function (event) {
    if (!state.pid || !pageVisible() || !folderShown()) return;
    if (event.type === 'finished') {
      if (!folderState.running) composeFolderLine(state.pid, null);
    } else if (folderState.running || event.type === 'list') {
      if (setFolderStatus(state.pid, btFolderLineText(), [])) paintFolder();
    }
  });

  // One run for the selected project: the point list reports of the folder, then the zips through the shared run. Returns nothing; the result is the
  // status line (and the saved data).
  async function runFolder(options) {
    var pid = state.pid;
    if (!pid) return;
    if (!DB.isReady() || !DB.hasFullPull()) {
      // The saved reports of the shared data are not here yet: what is new is not known. The run starts when they are (dbFullPull).
      if (setFolderStatus(pid, 'The folder check starts when the shared data is loaded.', [])) paintFolder();
      return;
    }
    var reader = options.reader || btTzMakeReader(BT_TZ_READER_URL);
    var pointLists;
    try {
      pointLists = (await reader.pointLists()).files || [];
    } catch (e) {
      if (setFolderStatus(pid, 'The folder reader of this PC does not answer. Use the import buttons.', [])) paintFolder();
      return;
    }
    var ledger = await folderLedgerGet(pid);
    var rows = ledger.zips;
    var store = storeOf(pid);
    var ctx;
    var contextLoaded = false;
    // A building is owned when the project's VAV Check store holds it, or the project's buildings (or a saved alias) name it.
    function owns(building) {
      if (store.buildings[building]) return true;
      if (!contextLoaded) {
        ctx = btTzProjectContext(pid);
        contextLoaded = true;
      }
      if (ctx === null) throw new Error('The project data is still loading.');
      return !!btTzOwnedBuilding(building, ctx);
    }
    var lead = { plEntries: [], standing: [], boxKeys: {} };
    try {
      // 1. Point lists.
      var newestAt = newestReportAt(store);
      var stamped = pointLists
        .filter(function (file) {
          return !(rows[file.name] && rows[file.name].deleted);
        })
        .map(function (file) {
          return { file: file, at: VavCheck.reportTime(file.name, file.mtime).at };
        })
        .sort(function (a, b) {
          return b.at - a.at;
        });
      stamped.forEach(function (item) {
        var row = rows[item.file.name];
        if (!row || !row.foreign || row.size !== item.file.size || row.mtime !== item.file.mtime) return;
        if (row.foreign.some(owns)) delete rows[item.file.name]; // a building of the file is owned now: read the file again
        else row.foreign.forEach(function (building) { lead.standing.push(item.file.name + ': ' + building + ' is not a building of this project: not loaded.'); });
      });
      var pendingNames = {};
      btTzPending(stamped.map(function (item) { return item.file; }), { zips: rows }).forEach(function (file) {
        pendingNames[file.name] = true;
      });
      var candidates = (newestAt ? stamped.filter(function (item) { return item.at > newestAt; }) : stamped.slice(0, FOLDER_LOOKBACK)).filter(function (item) {
        return pendingNames[item.file.name];
      });
      if (candidates.length && setFolderStatus(pid, 'Reading ' + plural(candidates.length, 'new report', 'new reports') + ' from the folder.', [])) paintFolder();

      // 2. Read and save the point lists.
      for (var i = 0; i < candidates.length; i++) {
        var one = candidates[i].file;
        var entry = (await readReportFiles([folderFile(one.name, one.mtime, reader.pointListFile)]))[0];
        entry.file = one;
        var foreign = [];
        entry.items = entry.items.filter(function (item) {
          if (owns(item.building)) return true;
          if (foreign.indexOf(item.building) < 0) foreign.push(item.building);
          entry.lines.push(item.building + ' is not a building of this project: not loaded.');
          return false;
        });
        entry.foreign = foreign;
        lead.plEntries.push(entry);
        if (!newestAt && entry.items.length) break; // no saved report yet: the newest owned file only
      }
      var savedReports = await saveReports(pid, lead.plEntries, FOLDER_CAUSE);
      savedReports.boxKeys.forEach(function (key) { lead.boxKeys[key] = true; });

      // 3. Remember what was handled (a file that could not be fetched is tried again next time).
      var ledgerNow = await folderLedgerGet(pid);
      var readAt = Date.now();
      lead.plEntries.forEach(function (plEntry) {
        if (plEntry.fromReader) return;
        ledgerNow.zips[plEntry.file.name] = { size: plEntry.file.size, mtime: plEntry.file.mtime, readAt: readAt, foreign: plEntry.foreign };
        if (!plEntry.foreign.length) delete ledgerNow.zips[plEntry.file.name].foreign;
      });
      if (lead.plEntries.length) await btGraphPut(folderLedgerKey(pid), ledgerNow);

      // 4. The zips: one shared run for both pages (the point lists just saved may now match more of them).
      await btFolderLoad({ reader: options.reader, gapMs: options.gapMs, sleep: options.sleep, waitIdle: options.waitIdle });
    } catch (e) {
      if (setFolderStatus(pid, 'Folder check stopped: ' + (e && e.message ? e.message : e), [])) paintFolder();
      return;
    }
    composeFolderLine(pid, lead);
  }

  // One run at a time. A call during a run asks for one more run after it. The promise ends when the last run has ended.
  // options: { reader } (a test passes its own reader), { auto: true } (set by the triggers below).
  function loadFromFolder(options) {
    options = options || {};
    if (folderState.running) {
      folderState.again = options;
      return folderState.promise;
    }
    folderState.running = true;
    folderState.promise = (async function () {
      try {
        var next = options;
        while (next) {
          folderState.again = null;
          await runFolder(next);
          next = folderState.again;
        }
      } finally {
        folderState.running = false;
      }
    })();
    return folderState.promise;
  }
  // The automatic triggers run on the local site only.
  function autoFolderLoad() {
    if (!btFolderAutoAllowed(window.location.hostname, window.location.port)) return Promise.resolve();
    return loadFromFolder({ auto: true });
  }
  function pageVisible() {
    var host = document.getElementById('vavcheck-host');
    return !!host && host.getClientRects().length > 0;
  }
  function openPage() {
    render();
    return autoFolderLoad();
  }

  // The "Program updated on" date of the building (a datetime-local value, the local time of this computer; empty = none).
  async function saveSince(value) {
    if (!state.pid || !state.building) return;
    var at = value ? new Date(value).getTime() : 0;
    if (value && !(at >= EARLIEST_UPDATE)) return; // a year that is still being typed gives 0002, 0020, 0202
    await DB.set(keyOf(state.pid), VavCheck.setProgramUpdated(storeOf(state.pid), state.building, at)); // the key is read right before the write
    setMessage(at ? 'Program updated on ' + VavCheck.trendClock(at) + '.' : 'Program update date cleared.');
    render();
    autoFolderLoad();
  }

  async function removeReport(reportId) {
    if (!lastShown) return;
    var report = lastShown.reports.filter(function (item) {
      return item.id === reportId;
    })[0];
    if (!report) return;
    var last = lastShown.reports.length === 1;
    var ok = window.confirm(
      'Delete the report "' + report.fileName + '" of ' + stamp(report.at, report.atSource) + ' from ' + lastShown.building + '?\n\n' +
        (last ? 'This is the last report of the building: the page then needs a point list report.' : 'The checks are worked out again from the other reports.') +
        '\nKept: the trend results and the program update date of the building.',
    );
    if (!ok) return;
    var pid = state.pid;
    await DB.set(keyOf(pid), VavCheck.removeReport(storeOf(pid), lastShown.building, reportId));
    await folderMarkDeleted(pid, report.fileName); // the folder must not bring this file back
    setMessage('Deleted ' + report.fileName + '. The trend results and the program update date are kept.');
    render();
  }

  async function exportExcel() {
    if (!lastShown || !lastShown.shownBoxes.length) {
      if (typeof showToast === 'function') showToast('No boxes to export', 'error');
      return;
    }
    try {
      await chLoadLib('xlsx');
    } catch (e) {
      if (typeof showToast === 'function') showToast('XLSX library not loaded', 'error');
      return;
    }
    var exported = VavCheck.exportRows({ boxes: lastShown.shownBoxes });
    var workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([exported.headers].concat(exported.rows)), 'VAV Check');
    var sheet = workbook.Sheets['VAV Check'];
    sheet['!cols'] = exported.widths.map(function (width) {
      return { wch: width };
    });
    var reportRows = [['Report time (local time of this computer)', 'File', 'Boxes']].concat(
      lastShown.reports.map(function (report) {
        return [stamp(report.at, report.atSource), report.fileName, Object.keys(report.boxes).length];
      }),
    );
    var reportSheet = XLSX.utils.aoa_to_sheet(reportRows);
    reportSheet['!cols'] = [{ wch: 52 }, { wch: 40 }, { wch: 8 }];
    XLSX.utils.book_append_sheet(workbook, reportSheet, 'Reports');
    var trends = VavCheck.exportTrendRows({ boxes: lastShown.shownBoxes });
    if (trends.rows.length) {
      var trendSheet = XLSX.utils.aoa_to_sheet([trends.headers].concat(trends.rows));
      trendSheet['!cols'] = trends.widths.map(function (width) {
        return { wch: width };
      });
      XLSX.utils.book_append_sheet(workbook, trendSheet, 'Trends');
    }
    var safe = String(lastShown.building).replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'building';
    var fileName = 'vav-check-' + safe + '-' + localISODate() + '.xlsx';
    XLSX.writeFile(workbook, fileName);
    if (typeof showToast === 'function') showToast('Exported ' + fileName, 'success');
  }

  // The program update times of a project, read as the page reads them: [{ building (WebCTRL name), at (epoch ms) }], only the buildings that have one.
  // Trend Graphs draws the update line from it; it keeps no copy.
  window.vcProgramUpdates = function (pid) {
    var store = storeOf(pid);
    return Object.keys(store.buildings)
      .map(function (building) {
        return { building: building, at: VavCheck.sinceOf(store, building) };
      })
      .filter(function (entry) {
        return entry.at > 0;
      });
  };
  // For the Equipment Check page: the same reads and saves for a project it names (no draw of this page, no state of this page changes but the project of the folder run).
  window.vcImportFilesFor = function (pid, files) {
    return importFilesInto(String(pid), files);
  };
  window.vcImportTrendZipsFor = function (pid, files) {
    if (typeof btReadTrendZip !== 'function') return Promise.resolve({ line: 'The trend zip reader is not loaded.', lines: [], lastBuilding: '' });
    return importTrendZipsInto(String(pid), files);
  };
  window.vcLoadFromFolderFor = function (pid) {
    state.pid = String(pid);
    return autoFolderLoad();
  };
  window.vcRenderPage = render;
  window.vcOpenPage = openPage;
  window.vcLoadFromFolder = loadFromFolder;
  window.vcImportFiles = importFiles;
  window.vcImportTrendZips = importTrendZips;
})();
