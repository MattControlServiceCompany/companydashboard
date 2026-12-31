// app/equipment-check-page.js
//
// The "Equipment Check" sidebar page: every unit of a project in one tree, and one list of what is not working right in them (the Problems tab).
// The Graph tab draws the graph of the unit (app/equipment-check-graph.js): one small chart for each kind of value, one time axis.
//
// It decides no check. The results come from the owners:
//   - VAV and fan powered boxes: VavCheck.evaluate (app/vav-check.js) on the point list reports and saved trend proofs of en_bas_vavcheck_<project>;
//   - every other unit with samples: TrendChecks (app/trend-checks.js) through btTcEngine (app/trend-checks-page.js), on the samples that
//     btGraphLoadScope (app/bas-trends.js, the one loader) gives.
// The words, the unit of each result, the grouping and the counts are EquipmentCheck (app/equipment-check.js, pure). The tree is BasTree (app/bas-tree.js).
// Units: the rows of the Equipment Matrix (emLoadMatrix). A result with no matrix row gets a unit of its own, so nothing is dropped.
// Opening the page reads saved data only; it saves nothing itself. Its import buttons call the same reads and saves as the VAV Check page
// (vcImportFilesFor, vcImportZipsFor) and the Trend Graphs importer (btOpenImportModal). On the local site the folder of this PC loads by itself (vcLoadFromFolderFor).
(function (root) {
  'use strict';

  var DRAW_EVERY_MS = 400; // while the checks run, the page is drawn at most this often
  var state = {
    air: 'All', // the air handler filter
    tools: '', // the open panel of the Import menu: 'since' or 'reports' or ''
    scope: '', // the building the tree lists and the search looks in (the Building list); empty = all buildings
    pid: '',
    sel: { building: '', area: '', unitId: '' }, // what the tree and the building list chose; empty = all
    type: 'All',
    kind: 'All',
    tab: 'problems',
    run: null, // the token of the running load and check
    data: null, // { pid, units, boxes, trendKeyOf, trendUnits, graph, evaluated }
    result: null, // EquipmentCheck.evaluate of the data
    message: '',
    progress: null, // { done, total } while the checks run
    wired: false,
    loadingUnits: false,
  };
  var tree = { view: null, pid: '', key: '' };
  var evaluatedCache = {}; // pid -> { store, matrix, evaluated }: the checks of the boxes are worked out again only when the saved data is a new value

  function esc(text) {
    return _escHtml(String(text == null ? '' : text));
  }
  function now() {
    return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  }
  function el(id) {
    return document.getElementById(id);
  }
  function projectsList() {
    var list = typeof sget === 'function' ? sget('en_projects', []) : [];
    return Array.isArray(list) ? list : [];
  }
  function storeOf(pid) {
    var stored = DB.get('en_bas_vavcheck_' + pid, null);
    return stored && typeof stored === 'object' && stored.buildings ? stored : VavCheck.emptyStore();
  }
  function matrixOf(pid) {
    var matrix = typeof emLoadMatrix === 'function' ? emLoadMatrix(pid) : null;
    return matrix && matrix.rows ? matrix : null;
  }
  function hasMatrix(pid) {
    var matrix = matrixOf(pid);
    return !!(matrix && matrix.rows.length);
  }

  // ---- styles: the site tokens only ---------------------------------------------------------------------------------------------------------------------
  function ensureStyle() {
    if (el('ec-style')) return;
    var style = document.createElement('style');
    style.id = 'ec-style';
    style.textContent = [
      '.ec{display:flex;flex:1;min-height:0;min-width:0;color:var(--text);}',
      '.ec-left{width:268px;flex-shrink:0;border-right:1px solid var(--border);padding:10px 10px 8px;display:flex;flex-direction:column;gap:7px;min-height:0;}',
      '.ec-left select{width:100%;}',
      '.ec-tree{flex:1;min-height:0;}',
      '.ec-right{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0;}',
      '.ec-tabs{display:flex;align-items:center;gap:4px;padding:8px 14px 0;border-bottom:1px solid var(--border);}',
      '.ec-tab{padding:7px 16px;font-size:14px;cursor:pointer;border:0;border-bottom:2px solid transparent;background:none;color:var(--text);font-family:var(--font);font-weight:500;}',
      '.ec-tab[aria-selected=true]{color:var(--em);border-bottom-color:var(--em);font-weight:700;}',
      '.ec-grow{flex:1;}',
      '.ec-menu{position:relative;margin-bottom:4px;}',
      '.ec-drop{display:none;position:absolute;right:0;top:100%;margin-top:4px;background:var(--s2);border:1px solid var(--border2);border-radius:8px;padding:6px;z-index:30;min-width:240px;}',
      '.ec-drop.show{display:block;}',
      '.ec-drop button{display:block;width:100%;text-align:left;padding:6px 10px;border:0;border-radius:5px;background:none;color:var(--text);cursor:pointer;font-size:13px;font-family:var(--font);}',
      '.ec-drop button:hover{background:var(--s4);}',
      '.ec-view{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:0 14px 18px;}',
      '.ec-view[hidden]{display:none;}',
      '.ec-muted{font-weight:400;font-size:13px;}',
      '.ec-filters{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;align-items:center;font-size:13px;}',
      '.ec-sel{background:var(--s3);border:1px solid var(--border2);color:var(--text);border-radius:6px;padding:5px 8px;font-size:13px;font-family:var(--font);}',
      '.ec-msg{font-size:13px;margin:6px 0;}',
      '.ec-outer{border:1px solid var(--border);border-radius:6px;overflow:hidden;}',
      '.ec-tbl{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;font-size:13px;}',
      '.ec-tbl th{background:var(--s1);color:var(--text);text-align:left;padding:7px 8px;font-weight:600;border-bottom:1px solid var(--border2);border-right:1px solid var(--border);position:sticky;top:0;z-index:2;}',
      '.ec-tbl td{padding:7px 8px;border-bottom:1px solid var(--border);border-right:1px solid var(--border);vertical-align:top;overflow-wrap:break-word;}',
      '.ec-tbl th:last-child,.ec-tbl td:last-child{border-right:none;}',
      '.ec-tbl tbody:last-child tr:last-child td{border-bottom:none;}',
      '.ec-c1{width:22%;}.ec-c2{width:21%;}.ec-c3{width:27%;}.ec-c4{width:15%;}.ec-c5{width:15%;}',
      '.ec-unit b{display:block;font-size:14px;}.ec-sub{display:block;}',
      '.ec-kv{display:grid;grid-template-columns:76px 1fr;gap:2px 8px;}',
      '.ec-none{padding:14px 0;font-size:14px;}',
      '.ec-fold{margin-top:12px;border:1px solid var(--border);border-radius:8px;background:var(--s1);}',
      '.ec-fold>summary{cursor:pointer;padding:9px 12px;font-weight:600;font-size:14px;}',
      '.ec-fold .ec-in{padding:4px 12px 12px;font-size:13px;}',
      '.ec-fold .ec-tbl{table-layout:auto;}',
      '.ec-fold .ec-tbl th{position:static;}',
      '.ec-fold details{margin-top:4px;}.ec-fold details summary{cursor:pointer;}',
      '.ec-lines{margin:4px 0 0;padding-left:18px;}',
      '.ec-gh{display:flex;flex-wrap:wrap;gap:6px 18px;align-items:baseline;margin:10px 0 6px;}',
      '.ec-gh h2{margin:0;font-size:17px;}',
      '.ec-line div{padding:2px 0;font-size:13px;}',
      '.ec-btn{background:var(--s3);border:1px solid var(--border2);color:var(--text);padding:5px 11px;border-radius:6px;cursor:pointer;font-size:13px;font-family:var(--font);}',
      '.ec-btn:hover{border-color:var(--em);}.ec-btn:disabled{opacity:.5;cursor:default;}',
      '.ec-btn.sm{padding:2px 9px;font-size:12px;}',
      '.ec-empty{padding:30px 14px;font-size:14px;}',
      typeof btGraphLineVarsCss === 'function' ? btGraphLineVarsCss() : '', // the line colors: the one list of bas-trends.js
      '.ecg-note{font-size:13px;margin:4px 0 6px;min-height:18px;}',
      '.ecg-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:4px 0 8px;}',
      '.ecg-bar .ec-menu{margin-bottom:0;}',
      '.ecg-range{font-size:13px;font-weight:600;min-width:200px;text-align:center;}',
      '.ecg-tpl{left:0;right:auto;min-width:330px;max-height:70vh;overflow-y:auto;}',
      '.ecg-tpl button small{display:block;font-size:11px;opacity:.8;}',
      '.ecg-tpl button:disabled{opacity:.5;cursor:default;}',
      '.ec-tpl-head{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;padding:6px 10px 2px;}',
      '.ecg-wrap{position:relative;width:100%;overflow:hidden;border:1px solid var(--border);border-radius:8px;background:var(--s1);}',
      '.ecg-svg{display:block;touch-action:none;user-select:none;}',
      '.ecg-plot{fill:var(--tg-plot-bg);}',
      '.ecg-grid{stroke:var(--border2);stroke-width:1;opacity:.55;}',
      '.ecg-tick,.ecg-lanename{fill:var(--text);font-size:11px;font-family:var(--font);}',
      '.ecg-title{fill:var(--text);font-size:12px;font-weight:700;font-family:var(--font);}',
      '.ecg-line{fill:none;stroke-width:1.8;stroke-linejoin:round;}',
      '.ecg-problem{fill:var(--red);opacity:.12;}',
      '.ec-tools{padding:0 14px;}',
      '.ec-tools:not(:empty){border-bottom:1px solid var(--border);padding-bottom:10px;margin-bottom:6px;}',
      '.ec-tools-head{display:flex;align-items:center;gap:10px;margin:10px 0 4px;}',
      '.ec-tools-tbl{margin-top:8px;}',
      '.ecg-airoff{fill:var(--text);opacity:.10;}',
      '.ecg-track{fill:var(--border2);opacity:.35;}',
      '.ecg-on{opacity:.9;}',
      '.ecg-same{fill:var(--text);font-size:11px;font-family:var(--font);font-style:italic;}',
      '.ecg-problem-line{display:block;width:100%;text-align:left;background:none;border:1px solid transparent;border-radius:6px;padding:3px 6px;color:var(--text);font:inherit;cursor:pointer;}',
      '.ecg-problem-line:hover{border-color:var(--border2);}',
      '.ecg-problem-line.on{border-color:var(--text);background:var(--s1);}',
      '.ecg-cross{stroke:var(--text);stroke-width:1;opacity:.6;pointer-events:none;}',
      '.ecg-selbox{fill:var(--em);opacity:.2;pointer-events:none;}',
      '.ecg-tip{position:absolute;pointer-events:none;background:var(--s2);border:1px solid var(--border2);border-radius:6px;padding:6px 8px;font-size:12px;z-index:5;min-width:190px;max-width:360px;}',
      '.ecg-tip[hidden]{display:none;}',
      '.ecg-tip-row{display:flex;gap:6px;align-items:center;justify-content:space-between;}',
      '.ecg-tip-name{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
      '.ecg-tip-val{font-weight:700;white-space:nowrap;margin-left:8px;}',
      '.ecg-points{display:flex;flex-wrap:wrap;gap:5px 6px;align-items:center;margin:8px 0 2px;font-size:13px;}',
      '.ecg-chip{display:inline-flex;align-items:center;gap:5px;background:var(--s1);color:var(--text);border:1px solid var(--border2);border-radius:14px;padding:2px 10px;font-size:12px;cursor:pointer;font-family:var(--font);opacity:.65;}',
      '.ecg-chip.on{opacity:1;border-color:var(--text);font-weight:600;}',
      '.ecg-chip:disabled{cursor:default;opacity:.4;}',
      '.ec-folderline{font-size:13px;margin:6px 0;}',
      '#tz-loader{padding:0;}',
      '.ec-foot{border-top:1px solid var(--border);padding:4px 14px;min-height:26px;font-size:13px;color:var(--text);display:flex;flex-wrap:wrap;gap:2px 16px;align-items:center;max-height:45vh;overflow:auto;}',
      '.ec-foot #tz-loader:empty{display:none;}',
      '#ec-status{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;}',
      '.ec-lead{font-size:15px;margin:12px 0 10px;}',
      '.ec-crumb{font-size:13px;margin:10px 0 0;display:flex;gap:6px;align-items:center;flex-wrap:wrap;}',
      '.ec-link{background:none;border:0;padding:0;color:var(--text);text-decoration:underline;cursor:pointer;font:inherit;}',
      '.ec-tbl tbody.ec-pick tr{cursor:pointer;}',
      '.ec-tbl tbody.ec-pick tr:hover td{background:var(--s4);}',
      '.ec-quiet{margin:10px 0 0;font-size:13px;}.ec-quiet summary{cursor:pointer;}',
      '.ec-tree .bt-count{background:none;border:0;min-width:0;padding:0;font-size:13px;}',
      '.ec-tree .bt-selected .bt-count{background:none;color:var(--ink);}',
      '.ec-tree .bt-mark{display:none;}',
    ].join('');
    document.head.appendChild(style);
  }

  // ---- the data: units, boxes, trends -------------------------------------------------------------------------------------------------------------------
  function projectChoices() {
    return projectsList().filter(function (project) {
      return hasMatrix(project.id);
    });
  }
  function pickProject() {
    var choices = projectChoices();
    if (state.pid && choices.some(function (project) { return String(project.id) === String(state.pid); })) return;
    var withBoxes = choices.filter(function (project) {
      return Object.keys(storeOf(project.id).buildings).length;
    })[0];
    state.pid = String((withBoxes || choices[0] || {}).id || '');
  }
  /** The checks of the boxes of a project: VavCheck.evaluate for each building of its store. Kept while the saved data is the same value. */
  function evaluatedOf(pid, store, matrix) {
    var cached = evaluatedCache[pid];
    if (cached && cached.store === store && cached.matrix === matrix) return cached.evaluated;
    var evaluated = Object.keys(store.buildings).sort().map(function (building) {
      var entry = VavCheck.entryOf(store, building);
      var reports = VavCheck.reportsOf(store, building);
      var one = { building: building, evaluated: reports.length ? VavCheck.evaluate(reports, { since: entry.programUpdatedAt, trends: entry.trends }) : null, holds: null };
      if (one.evaluated && typeof btTzBuildingOfUnits === 'function') {
        var unitPaths = one.evaluated.boxes.map(function (box) {
          return BasDiff.pathParts(box.location).concat(box.program).join(' / ');
        });
        one.holds = btTzBuildingOfUnits(building, unitPaths, pid);
      }
      if (one.evaluated && typeof vcAddAirHandlers === 'function') vcAddAirHandlers(one.evaluated, pid, building); // box.airHandler and box.airKnown (AirSource, the one owner)
      return one;
    });
    evaluatedCache[pid] = { store: store, matrix: matrix, evaluated: evaluated };
    return evaluated;
  }
  /** The units and the box results of the project. Reads saved data only. */
  function readReportSide(pid) {
    var matrix = matrixOf(pid);
    if (!matrix) return null;
    var labels = typeof EM_CATEGORY_LABELS !== 'undefined' ? EM_CATEGORY_LABELS : {};
    var units = EquipmentCheck.unitsFromMatrix(matrix.rows, labels);
    var evaluated = evaluatedOf(pid, storeOf(pid), matrix);
    var linked = EquipmentCheck.linkBoxes(units, evaluated, labels);
    view.unitId = ''; // the graph of the open unit is made again from the new data
    return { pid: pid, labels: labels, units: units.concat(linked.extra), boxes: linked.byUnit, trendKeyOf: {}, trendUnits: [], graph: null };
  }
  /** Adds the trend units (their samples are in this browser, or shared) to the data: each is linked to its unit. */
  function addTrendSide(data, graph) {
    var trendUnits = (graph ? graph.units : []).map(function (unit) {
      return { key: unit.projId + '|' + unit.bldgId + '|' + unit.tag, bldgName: unit.bldgName, tag: unit.tag, label: unit.label, path: unit.path };
    });
    var base = data.units.filter(function (unit) { return unit.extra !== 'trend'; });
    var linked = EquipmentCheck.linkTrends(base, trendUnits, data.labels);
    data.units = base.concat(linked.extra);
    data.trendKeyOf = linked.keyOf;
    data.trendUnits = trendUnits;
    data.graph = graph;
    var byKey = {};
    if (typeof btTreeUnits === 'function') {
      btTreeUnits().forEach(function (unit) {
        byKey[unit.key] = unit;
      });
    }
    data.source = graph ? { G: graph, tree: { byKey: byKey } } : null;
    view.unitId = ''; // the points are new objects
  }
  /** The trend keys to check: the units with a trend that no box result stands for (a box is judged by VavCheck, as on the VAV Check page). */
  function keysToCheck(data) {
    return Object.keys(data.trendKeyOf)
      .filter(function (unitId) { return !data.boxes[unitId]; })
      .map(function (unitId) { return data.trendKeyOf[unitId]; });
  }
  function recompute() {
    var data = state.data;
    if (!data) {
      state.result = null;
      return;
    }
    if (data.source) btTcEngine.use(data.source); // the Trend Graphs page takes its own data back when it draws
    state.result = EquipmentCheck.evaluate({
      units: data.units,
      boxes: data.boxes,
      trendKeyOf: data.trendKeyOf,
      trend: {
        stateOf: function (key) {
          return data.graph ? btTcEngine.unitState(key) : 'missing';
        },
        resultsOf: function (key) {
          return btTcEngine.results(key);
        },
      },
      now: Date.now(),
    });
  }

  // ---- load: the report side at once, the samples and their checks after it ---------------------------------------------------------------------------------
  function refresh() {
    pickProject();
    var token = {};
    state.run = token;
    state.progress = null;
    state.data = state.pid ? readReportSide(state.pid) : null;
    recompute();
    drawAll();
    if (!state.data || typeof btGraphLoadScope !== 'function') return Promise.resolve();
    var data = state.data;
    return btGraphLoadScope({ projId: state.pid, bldgId: null }).then(function (graph) {
      if (state.run !== token) return;
      addTrendSide(data, graph);
      recompute();
      drawAll();
      return startChecks(token);
    });
  }
  function startChecks(token) {
    var data = state.data;
    var keys = keysToCheck(data);
    if (!keys.length) return Promise.resolve();
    var lastDraw = now();
    return btTcEngine
      .analyze(keys, function (done, total) {
        if (state.run !== token) return;
        state.progress = total ? { done: done, total: total } : null;
        if (now() - lastDraw < DRAW_EVERY_MS) return;
        lastDraw = now();
        recompute();
        drawProblems();
        drawTree();
      })
      .then(function (finished) {
        if (!finished || state.run !== token) return;
        state.progress = null;
        recompute();
        drawAll();
      });
  }
  /** The button "Load these units": downloads the shared units, one after the other, then checks them. */
  function loadSharedUnits() {
    var data = state.data;
    if (!data || !data.graph || state.loadingUnits) return;
    var keys = Object.keys(data.graph.remoteUnits).filter(function (key) {
      return data.units.some(function (unit) { return data.trendKeyOf[unit.id] === key && inSelection(unit); }); // the units of the list that shows the button
    });
    if (!keys.length) return;
    state.loadingUnits = { done: 0, total: keys.length };
    drawProblems();
    var chain = Promise.resolve();
    keys.forEach(function (key) {
      chain = chain.then(function () {
        return btGraphLoadUnit(key, data.graph).then(function () {
          state.loadingUnits.done++;
          drawProblems();
          return new Promise(function (resolve) { setTimeout(resolve, 150); });
        });
      });
    });
    return chain.then(function () {
      state.loadingUnits = false;
      addTrendSide(data, data.graph); // a new source: the points of the units that came are read
      var token = {};
      state.run = token;
      recompute();
      drawAll();
      return startChecks(token);
    });
  }

  // ---- the page ------------------------------------------------------------------------------------------------------------------------------------------------
  function mountShell() {
    var host = el('equipcheck-host');
    if (!host) return false;
    ensureStyle();
    if (!el('ec-root')) {
      host.innerHTML =
        '<div class="ec" id="ec-root">' +
        '<div class="ec-left"><select class="fi" id="ec-proj" aria-label="Project"></select><select class="fi" id="ec-bld" aria-label="Building"></select><div class="ec-tree" id="ec-tree"></div></div>' +
        '<div class="ec-right"><div class="ec-tabs" role="tablist">' +
        '<button type="button" class="ec-tab" role="tab" id="ec-tab-problems" data-ec-tab="problems" aria-selected="true">Problems</button>' +
        '<button type="button" class="ec-tab" role="tab" id="ec-tab-graph" data-ec-tab="graph" aria-selected="false">Graph</button>' +
        '<span class="ec-grow"></span>' +
        '<div class="ec-menu"><button type="button" class="ec-btn" id="ec-import" data-ec-act="menu" aria-haspopup="true">Import &#9662;</button>' +
        '<div class="ec-drop" id="ec-drop" role="menu">' +
        '<button type="button" role="menuitem" data-ec-act="zips" title="Pick WebCTRL trend zips. The samples for the graphs and the results of the boxes are saved.">Trend zip files</button>' +
        '<button type="button" role="menuitem" data-ec-act="graph-data" title="Store the samples of a PulseForge file for the graphs (WebCTRL zips: use Trend zip files)">PulseForge trend file</button>' +
        '<button type="button" role="menuitem" id="ec-folder" data-ec-act="folder" title="Read the new point list reports and trend zips of the folder on this computer now">Trend zip folder</button>' +
        '<button type="button" role="menuitem" data-ec-act="points" title="Pick one or more WebCTRL point list reports (CSV)">Point list report</button>' +
        '<button type="button" role="menuitem" id="ec-since-open" data-ec-act="since" title="The date of the program update of a building. Trend zips saved before it are not read.">Program update date</button>' +
        '<button type="button" role="menuitem" id="ec-reports-open" data-ec-act="reports" title="The saved point list reports of each building. A report can be deleted.">Saved reports</button>' +
        '<button type="button" role="menuitem" id="ec-zip-panel" data-ec-act="zip-panel" title="The zip folder panel: Reload all zips, the zips that were not used and why">Zip folder panel</button>' +
        '<button type="button" role="menuitem" data-ec-act="excel" title="Download the problems shown">Download Excel</button>' +
        '</div></div></div>' +
        '<div id="ec-tools" class="ec-tools"></div>' +
        '<div class="ec-view" id="ec-problems" role="tabpanel"></div><div class="ec-view" id="ec-graph" role="tabpanel" hidden></div>' +
        '<div class="ec-foot" id="ec-foot"><span id="ec-status" role="status"></span><div id="tz-loader"></div></div>' +
        '<input type="file" id="ec-file-points" accept=".csv,text/csv" multiple style="display:none" />' +
        '<input type="file" id="ec-file-zips" accept=".zip,application/zip" multiple style="display:none" />' +
        '</div></div>';
      wire(host);
    }
    return true;
  }
  function drawAll() {
    if (!mountShell()) return;
    drawControls();
    drawTools();
    drawTree();
    drawProblems();
    drawGraph();
  }
  function setTab(tab) {
    state.tab = tab;
    el('ec-tab-problems').setAttribute('aria-selected', tab === 'problems' ? 'true' : 'false');
    el('ec-tab-graph').setAttribute('aria-selected', tab === 'graph' ? 'true' : 'false');
    el('ec-problems').hidden = tab !== 'problems';
    el('ec-graph').hidden = tab !== 'graph';
    if (tab === 'graph') drawGraph();
  }
  function drawControls() {
    var projectSelect = el('ec-proj');
    projectSelect.innerHTML = projectChoices().map(function (project) {
      return '<option value="' + esc(project.id) + '"' + (String(project.id) === String(state.pid) ? ' selected' : '') + '>' + esc(project.name || project.id) + '</option>';
    }).join('') || '<option value="">No project with units</option>';
    var buildings = state.result ? Object.keys(state.result.buildings).sort(function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); }) : [];
    el('ec-bld').innerHTML = '<option value="">All buildings</option>' + buildings.map(function (name) {
      return '<option value="' + esc(name) + '"' + (name === state.scope ? ' selected' : '') + '>' + esc(name) + '</option>';
    }).join('');
    var folder = el('ec-folder');
    if (folder) folder.hidden = !(typeof btFolderAutoAllowed === 'function' && btFolderAutoAllowed(window.location.hostname, window.location.port));
  }

  // ---- the tree (BasTree) -----------------------------------------------------------------------------------------------------------------------------------
  function selectedNodeId() {
    var sel = state.sel;
    if (sel.unitId) return 'u:' + sel.unitId;
    if (sel.building && sel.area) return 'p:' + sel.building + '/' + sel.area;
    if (sel.building) return 'p:' + sel.building;
    return '';
  }
  function treeUnitList() {
    if (!state.result) return [];
    var list = EquipmentCheck.treeUnits(state.result);
    return state.scope
      ? list.filter(function (unit) {
          return unit.parts[0] === state.scope;
        })
      : list;
  }
  function drawTree() {
    var host = el('ec-tree');
    if (!host) return;
    var units = treeUnitList();
    if (tree.view && tree.pid !== state.pid) {
      tree.view.destroy();
      tree.view = null;
    }
    if (!tree.view) {
      tree.pid = state.pid;
      tree.view = BasTree.mount(host, { units: units, state: { open: {}, selected: selectedNodeId() }, order: 'given', firstLevel: 'building', onSelect: onTreeSelect });
    } else {
      tree.view.update(units, selectedNodeId());
    }
  }
  function onTreeSelect(node) {
    var sel = { building: '', area: '', unitId: '' };
    if (node.kind === 'unit') {
      var info = state.result && state.result.status[node.unitKey];
      if (info) sel = { building: info.unit.building, area: info.unit.area, unitId: info.unit.id };
    } else if (state.result) {
      var buildings = Object.keys(state.result.buildings).sort(function (a, b) { return b.length - a.length; });
      var id = node.id.slice(2);
      for (var i = 0; i < buildings.length; i++) {
        if (id === buildings[i]) {
          sel = { building: buildings[i], area: '', unitId: '' };
          break;
        }
        if (id.indexOf(buildings[i] + '/') === 0) {
          sel = { building: buildings[i], area: id.slice(buildings[i].length + 1), unitId: '' };
          break;
        }
      }
    }
    setSel(sel, false);
  }
  function setSel(sel, redrawTree) {
    state.sel = sel;
    // the tree lists only the building of the Building list; a unit of another building (a click in the Problems list) moves the list to that building, so the tree holds the unit
    if (sel.building && state.scope && sel.building !== state.scope) {
      state.scope = sel.building;
      redrawTree = true;
    }
    el('ec-bld').value = state.scope;
    if (redrawTree) drawTree();
    if (sel.unitId && tree.view) tree.view.reveal('u:' + sel.unitId); // the tree opens only to show the unit that is selected
    drawProblems();
    drawGraph();
  }

  /** The filters of the list: the equipment type, the kind of problem, and the air handler of the box. */
  function airOf(unitId) {
    var one = state.data && state.data.boxes ? state.data.boxes[unitId] : null;
    if (!one) return null; // not a box: it has no air handler to filter by
    return one.box.airKnown ? one.box.airHandler : '';
  }
  function filtersNow() {
    return { type: state.type, kind: state.kind, air: state.air, airOf: airOf };
  }
  // ---- the Problems tab -----------------------------------------------------------------------------------------------------------------------------------------
  function optionsHtml(list, current) {
    return '<option>All</option>' + list.map(function (item) {
      return '<option' + (item === current ? ' selected' : '') + '>' + esc(item) + '</option>';
    }).join('');
  }
  function inSelection(unit) {
    var sel = state.sel;
    return (!sel.building || unit.building === sel.building) && (!sel.area || unit.area === sel.area) && (!sel.unitId || unit.id === sel.unitId);
  }
  /** The result with only the units of the selection: the same status objects, nothing is computed again. */
  function selectedResult() {
    var status = {};
    Object.keys(state.result.status).forEach(function (id) {
      if (inSelection(state.result.status[id].unit)) status[id] = state.result.status[id];
    });
    return { status: status, gaps: state.result.gaps.filter(function (gap) { return inSelection(gap.unit); }) };
  }
  /** The sentence of a selection with no unit to check. "No problem found" is said only when a unit was tested. */
  function nothingListedText(filtered) {
    if (filtered) return 'No unit matches these filters.';
    var states = {};
    var status = selectedResult().status;
    Object.keys(status).forEach(function (id) { states[status[id].status] = (states[status[id].status] || 0) + 1; });
    if (states.checking) return 'Checking the units...';
    if (!states.working) return 'Not checked yet. Open "Not tested yet" below to see what is needed.';
    return 'No problem found on the ' + EquipmentCheck.plural(states.working, 'unit', 'units') + ' that ' + (states.working === 1 ? 'was' : 'were') + ' tested.';
  }
  function rowHtml(row) {
    return (
      '<tr title="' + esc(row.full) + '">' +
      '<td>' + esc(row.problem) + '</td>' +
      '<td><div class="ec-kv"><span>Measured</span><span>' + esc(row.measured) + '</span><span>It should be</span><span>' + esc(row.should || '-') + '</span></div></td>' +
      '<td>' + esc(row.source === 'report' ? 'One reading' : row.since) + '</td><td>' + esc(row.todo) + '</td></tr>'
    );
  }
  /** The problems of one unit: the ones proven over time first, the one-reading results last (the order of the rows inside each part is kept). */
  function overTimeFirst(rows) {
    return rows.filter(function (row) { return row.source !== 'report'; }).concat(rows.filter(function (row) { return row.source === 'report'; }));
  }
  function sinceShort(row) {
    return row.source === 'report' ? row.since.replace(/^One reading in the point list report of /, 'One reading, ') : row.since;
  }
  function unitDetailHtml(info) {
    var rows = overTimeFirst(EquipmentCheck.groupRows(info.rows).reduce(function (all, group) { return all.concat(group.rows); }, []));
    var unit = info.unit;
    var reading = rows.filter(function (row) { return row.source === 'report'; })[0];
    var head = '<div class="ec-gh"><h2>' + esc(unit.name) + '</h2><span>' + esc(unit.type + ' / ' + unit.building + (unit.area && unit.area !== EquipmentCheck.BUILDING_LEVEL ? ' / ' + unit.area : '')) + '</span>' +
      '<button type="button" class="ec-btn" data-ec-act="open-graph-tab">Show the graph</button></div>';
    if (!rows.length) {
      return head + '<div class="ec-none">' + esc(info.status === 'not-tested' ? 'Not tested yet: ' + info.reason : info.status === 'working' ? 'No problem found by the checks that ran.' : 'The checks run now.') + '</div>';
    }
    return head + '<div class="ec-outer"><table class="ec-tbl" id="ec-table"><thead><tr><th class="ec-c2">Problem</th><th class="ec-c3">Measured and what it should be</th><th class="ec-c4">Since when, how long</th><th class="ec-c5">What to do</th></tr></thead><tbody>' +
      rows.map(rowHtml).join('') + '</tbody></table></div>' +
      (reading ? '<div class="ec-folderline">One reading: ' + esc(reading.since.replace(/^One reading in the point list report of /, 'the point list report of ')) + '.</div>' : '');
  }
  /** One row for each unit: its first problem in one sentence, "and N more", what to do first, since when. */
  function unitsTable(groups) {
    var html = '<div class="ec-outer"><table class="ec-tbl" id="ec-table"><thead><tr><th class="ec-c1">Unit</th><th class="ec-c3">What is wrong</th><th class="ec-c5">What to do first</th><th class="ec-c4">When</th></tr></thead><tbody class="ec-pick">';
    groups.forEach(function (group) {
      var rows = overTimeFirst(group.rows);
      var first = rows[0];
      html += '<tr data-ec-unit="' + esc(group.unitId) + '"><td class="ec-unit"><b>' + esc(group.unit) + '</b><span class="ec-sub">' + esc(group.type + (group.area && group.area !== EquipmentCheck.BUILDING_LEVEL ? ' / ' + group.area : '')) + '</span></td>' +
        '<td>' + esc(first.problem) + (rows.length > 1 ? '<span class="ec-sub">+ ' + EquipmentCheck.plural(rows.length - 1, 'more problem', 'more problems') + '</span>' : '') + '</td><td>' + esc(first.todo) + '</td><td>' + esc(sinceShort(first)) + '</td></tr>';
    });
    return html + '</tbody></table></div>';
  }
  /** One row for each building: how many units to check and the newest data. */
  function newestByBuilding() {
    var out = {};
    var data = state.data;
    if (!data || !state.result) return out;
    var lastOfKey = {};
    if (data.graph) data.graph.points.forEach(function (point) {
      var last = point.t && point.t.length ? point.t[point.t.length - 1] : 0;
      if (last > (lastOfKey[point.unitKey] || 0)) lastOfKey[point.unitKey] = last;
    });
    data.units.forEach(function (unit) {
      var at = Math.max((data.boxes[unit.id] && data.boxes[unit.id].box.latest && data.boxes[unit.id].box.latest.at) || 0, lastOfKey[data.trendKeyOf[unit.id]] || 0);
      if (at > (out[unit.building] || 0)) out[unit.building] = at;
    });
    return out;
  }
  function dayText(ms) {
    return ms ? new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '-';
  }
  function overviewHtml(result) {
    var newest = newestByBuilding();
    var withProblems = {};
    Object.keys(result.status).forEach(function (id) {
      var info = result.status[id];
      if (info.status === 'problems') withProblems[info.unit.building] = (withProblems[info.unit.building] || 0) + 1;
    });
    var names = Object.keys(result.buildings).sort(function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); });
    var todo = names.filter(function (name) { return withProblems[name]; }).sort(function (a, b) { return withProblems[b] - withProblems[a]; });
    var nothing = names.filter(function (name) { return !withProblems[name] && result.buildings[name].tested > 0; });
    var waiting = names.filter(function (name) { return !withProblems[name] && !result.buildings[name].tested; });
    var total = todo.reduce(function (sum, name) { return sum + withProblems[name]; }, 0);
    var link = function (name) { return '<li><button type="button" class="ec-link" data-ec-building="' + esc(name) + '">' + esc(name) + '</button></li>'; };
    var quiet = function (list, text) {
      return list.length ? '<details class="ec-quiet"><summary>' + EquipmentCheck.plural(list.length, 'building', 'buildings') + ': ' + text + '</summary><ul class="ec-lines">' + list.map(link).join('') + '</ul></details>' : '';
    };
    return '<p class="ec-lead" id="ec-count">' + (total ? EquipmentCheck.plural(total, 'unit needs', 'units need') + ' a look, in ' + EquipmentCheck.plural(todo.length, 'building', 'buildings') + '. Click a building to see its units and what to do first.' : (state.progress ? 'Checking the units...' : 'No unit needs a look so far.')) + '</p>' +
      (todo.length
        ? '<div class="ec-outer"><table class="ec-tbl" id="ec-table"><thead><tr><th>Building</th><th>Units to check</th><th>Newest data</th></tr></thead><tbody class="ec-pick">' +
          todo.map(function (name) { return '<tr data-ec-building="' + esc(name) + '"><td><b>' + esc(name) + '</b></td><td>' + withProblems[name] + '</td><td>' + esc(dayText(newest[name])) + '</td></tr>'; }).join('') + '</tbody></table></div>'
        : '') +
      quiet(nothing, 'nothing found') + quiet(waiting, 'not checked yet');
  }
  function crumbHtml() {
    var sel = state.sel;
    if (!sel.building) return '<div class="ec-crumb" id="ec-crumb"><b>All buildings</b></div>';
    var parts = ['<button type="button" class="ec-link" data-ec-act="clear">All buildings</button>'];
    var area = sel.area && sel.area !== EquipmentCheck.BUILDING_LEVEL ? sel.area : '';
    if (sel.unitId || area) parts.push('<button type="button" class="ec-link" data-ec-building="' + esc(sel.building) + '">' + esc(sel.building) + '</button>');
    else parts.push('<b>' + esc(sel.building) + '</b>');
    if (area) parts.push(sel.unitId ? '<button type="button" class="ec-link" data-ec-act="back-area">' + esc(area) + '</button>' : '<b>' + esc(area) + '</b>');
    if (sel.unitId && state.result && state.result.status[sel.unitId]) parts.push('<b>' + esc(state.result.status[sel.unitId].unit.name) + '</b>');
    return '<div class="ec-crumb" id="ec-crumb">' + parts.join(' &rsaquo; ') + '</div>';
  }
  function drawProblems() {
    var host = el('ec-problems');
    if (!host) return;
    var result = state.result;
    if (!result) {
      host.innerHTML = '<div class="ec-empty">' + (state.pid ? 'The Equipment Matrix of this project is still loading.' : 'No project has an Equipment Matrix yet. Import the equipment of a project first.') + '</div>';
      return;
    }
    var body;
    if (!state.sel.building) {
      body = overviewHtml(result);
    } else if (state.sel.unitId && result.status[state.sel.unitId]) {
      body = unitDetailHtml(result.status[state.sel.unitId]);
    } else {
      var rows = EquipmentCheck.filterRows(result.rows, state.sel, filtersNow());
      var groups = EquipmentCheck.groupRows(rows);
      var inBuilding = EquipmentCheck.filterRows(result.rows, { building: state.sel.building, area: state.sel.area }, {});
      var choices = EquipmentCheck.filterChoices(inBuilding);
      if (state.type !== 'All' && choices.types.indexOf(state.type) < 0) state.type = 'All';
      if (state.kind !== 'All' && choices.kinds.indexOf(state.kind) < 0) state.kind = 'All';
      var airNames = EquipmentCheck.airChoices(inBuilding, airOf);
      if (state.air !== 'All' && state.air !== EquipmentCheck.AIR_NOT_KNOWN && airNames.indexOf(state.air) < 0) state.air = 'All';
      var airFilter = airNames.length
        ? '<span>Air handler</span><select class="ec-sel" id="ec-air" aria-label="Air handler">' + optionsHtml(airNames, state.air) +
          '<option value="' + EquipmentCheck.AIR_NOT_KNOWN + '"' + (state.air === EquipmentCheck.AIR_NOT_KNOWN ? ' selected' : '') + '>Not known</option></select>'
        : '';
      body = '<p class="ec-lead" id="ec-count">' + (groups.length ? EquipmentCheck.plural(groups.length, 'unit', 'units') + ' to check. Click a unit to see its problems.' : nothingListedText(inBuilding.length > 0)) + '</p>' +
        (inBuilding.length ? '<div class="ec-filters"><span>Equipment type</span><select class="ec-sel" id="ec-type" aria-label="Equipment type">' + optionsHtml(choices.types, state.type) + '</select>' +
        '<span>Kind of problem</span><select class="ec-sel" id="ec-kind" aria-label="Kind of problem">' + optionsHtml(choices.kinds, state.kind) + '</select>' + airFilter + '</div>' : '') +
        (groups.length ? unitsTable(groups) : '');
    }
    var html = crumbHtml() + body + (state.message ? '<div class="ec-msg" id="ec-msg" role="status">' + esc(state.message) + '</div>' : '') + folderDetailsHtml() + (state.sel.unitId ? '' : foldsHtml());
    var openIdsNow = ['ec-working', 'ec-notested', 'ec-gaps'].filter(function (id) {
      var detail = el(id);
      return detail && detail.open;
    });
    var scroll = host.scrollTop;
    host.innerHTML = html;
    openIdsNow.forEach(function (id) {
      var detail = el(id);
      if (detail) {
        detail.open = true;
        fillLazy(detail);
      }
    });
    host.scrollTop = scroll;
    drawStatus(result);
  }
  /** The one quiet line at the bottom: what was checked so far, the checks that run, the last folder line. It has a fixed height, so it moves nothing. */
  function drawStatus(result) {
    var box = el('ec-status');
    if (!box) return;
    var checked = EquipmentCheck.buildingsChecked(result);
    var status = typeof vcFolderStatus === 'function' ? vcFolderStatus() : null;
    var onTop = el('tz-line') && status && el('tz-line').textContent === status.line;
    box.textContent = 'Checked so far: ' + checked.checked + ' of ' + EquipmentCheck.plural(checked.total, 'building', 'buildings') + '.' +
      (state.progress ? ' Checking ' + state.progress.done + ' of ' + state.progress.total + ' units...' : '') +
      (status && status.line && !onTop ? ' ' + status.line : '');
  }

  /** The line of the last folder check and the list of the files with the reason each was not used (the one owner: vav-check-data.js folderState). */
  function folderDetailsHtml() {
    var status = typeof vcFolderStatus === 'function' ? vcFolderStatus() : null;
    if (!status || !status.line || !status.lines.length) return '';
    var open = el('ec-folder-details') && el('ec-folder-details').open;
    return '<details class="ec-fold" id="ec-folder-details"' + (open ? ' open' : '') + '><summary>' + esc(status.title || 'Show each file') + ' (' + status.lines.length + ')</summary><div class="ec-in">' + listHtml(status.lines) + '</div></details>';
  }
  // ---- the folds: working, not tested, samples missing ------------------------------------------------------------------------------------------------------
  function whereText(unit) {
    return unit.building + ' / ' + (unit.area === EquipmentCheck.BUILDING_LEVEL ? '' : unit.area + ' / ') + unit.name;
  }
  var GROUP_WHY = {
    'box-no-trend': 'The point list report was read. There is no trend file for these boxes. One report cannot prove that a box works.',
    'box-trend-lacking': 'A trend file exists. It does not hold what the tests need (the tests are named for each box).',
    'trend-not-judged': 'A trend file exists. The checks that need a point it does not have could not run (named for each unit).',
    remote: 'The samples are shared with the other users and are not in this browser yet.',
    'no-samples': 'The unit has a trend, and its samples are not in this browser and not shared.',
    none: 'No point list report and no trend file.',
  };
  var lazyText = {}; // the text of a closed list, made when it opens (a project holds thousands of units)
  function fillLazy(detail) {
    var key = detail.getAttribute('data-ec-lazy');
    var target = key && detail.querySelector('.ec-lazy');
    if (target && !target.hasChildNodes() && lazyText[key]) target.innerHTML = lazyText[key]();
  }
  function listHtml(items) {
    return '<ul class="ec-lines">' + items.map(function (item) { return '<li>' + esc(item) + '</li>'; }).join('') + '</ul>';
  }
  function foldsHtml() {
    var result = selectedResult();
    var checking = Object.keys(result.status).filter(function (id) { return result.status[id].status === 'checking'; }).length;
    var working = EquipmentCheck.workingUnits(result);
    var groups = EquipmentCheck.notTestedGroups(result);
    var notTested = groups.reduce(function (sum, group) { return sum + group.count; }, 0);
    lazyText = {};
    var html = '';
    html +=
      '<details class="ec-fold" id="ec-working" data-ec-lazy="working"><summary>Working correctly (' + EquipmentCheck.plural(working.length, 'unit', 'units') + ')</summary><div class="ec-in ec-lazy"></div></details>';
    lazyText.working = function () {
      return listHtml(working.map(function (info) { return whereText(info.unit) + ': ' + info.how; }));
    };
    var rowsHtml = groups
      .map(function (group) {
        var key = 'nt-' + group.id;
        lazyText[key] = function () {
          return listHtml(group.units.map(function (info) { return whereText(info.unit) + (group.id === 'none' ? '' : ': ' + info.reason); }));
        };
        var load = '';
        if (group.id === 'remote') {
          var loading = state.loadingUnits;
          load = ' <button type="button" class="ec-btn sm" data-ec-act="load-units"' + (loading ? ' disabled' : '') + '>' + (loading ? 'Loading ' + loading.done + ' of ' + loading.total + '...' : 'Load these ' + EquipmentCheck.plural(group.count, 'unit', 'units')) + '</button>';
        }
        return (
          '<tr><td>' + esc(group.what) + '</td><td>' + group.count + '</td><td>' + esc(GROUP_WHY[group.id]) + load +
          '<details data-ec-lazy="' + key + '"><summary>Show the ' + EquipmentCheck.plural(group.count, 'unit', 'units') + '</summary><div class="ec-lazy"></div></details></td><td>' + esc(group.needs) + '</td></tr>'
        );
      })
      .join('');
    html +=
      '<details class="ec-fold" id="ec-notested"><summary>Not tested yet (' + EquipmentCheck.plural(notTested, 'unit', 'units') + (checking ? ', ' + checking + ' being checked now' : '') + ')</summary><div class="ec-in">' +
      '<div class="ec-outer"><table class="ec-tbl"><thead><tr><th>What</th><th>How many</th><th>Why it is not tested</th><th>The file that is needed</th></tr></thead><tbody>' +
      (rowsHtml || '<tr><td colspan="4">Every unit was tested.</td></tr>') + '</tbody></table></div></div></details>';
    if (result.gaps.length) {
      html += '<details class="ec-fold" id="ec-gaps"><summary>Samples missing (' + EquipmentCheck.plural(result.gaps.length, 'unit', 'units') + ')</summary><div class="ec-in">' +
        listHtml(result.gaps.map(function (gap) { return whereText(gap.unit) + ': ' + gap.sentence; })) + '</div></details>';
    }
    return html;
  }

  // ---- the Graph tab: the unit, its first problems, and the graph of its points -----------------------------------------------------------------------------------
  // The charts are EquipmentCheckGraph (app/equipment-check-graph.js). The points are the points of the loader (btGraphLoadScope): nothing is read again here.
  var PRESETS = function () {
    return [{ id: 'problem', label: 'Problem period', ms: 0 }].concat(typeof BT_G_PRESETS !== 'undefined' ? BT_G_PRESETS : []);
  };
  var PERIODS = function () {
    return typeof BT_G_PERIODS !== 'undefined' ? BT_G_PERIODS : [{ id: 'raw', label: 'Raw' }];
  };
  var POINTS_AT_FIRST = 12; // the lines shown when a unit opens: as many as there are looks (colors) for; the others wait in the list of points
  var view = { unitId: '', mode: 'unit', templateId: '', templateNote: '', rows: [], focus: 0, note: '', period: 'raw', derived: {}, perUnit: false, air: { on: false, line: '', points: [], spans: null }, points: [], selected: {}, looks: {}, win: null, ext: null, spans: [], loading: false, many: null, scopeId: '', menuOpen: false };

  function unitPoints(data, trendKey) {
    return data.graph ? data.graph.points.filter(function (point) { return point.unitKey === trendKey; }) : [];
  }
  function drawnPoints() {
    var own = view.points.filter(function (point) { return view.selected[point.key] && point.t && point.t.length; });
    return view.air.on ? own.concat(view.air.points) : own;
  }
  function kindScale() {
    return typeof BT_KIND_SCALE !== 'undefined' ? BT_KIND_SCALE : {};
  }
  /** A new unit in the tab: its points, the first lines, the looks, the window. */
  function openUnitView(info) {
    var data = state.data;
    var trendKey = data.trendKeyOf[info.unit.id];
    view.unitId = info.unit.id;
    view.mode = 'unit';
    view.templateId = '';
    view.templateNote = '';
    view.menuOpen = false;
    view.spans = EquipmentCheckGraph.problemSpans(info.rows);
    view.period = 'raw';
    view.derived = {};
    view.perUnit = false;
    view.air = { on: false, line: '', points: [], spans: null };
    view.rows = info.rows.length ? EquipmentCheck.groupRows(info.rows).reduce(function (all, group) { return all.concat(group.rows); }, []) : [];
    view.points = trendKey ? unitPoints(data, trendKey) : [];
    view.looks = EquipmentCheckGraph.looksOf(view.points.filter(function (point) { return point.t && point.t.length; }), kindScale());
    focusProblem(0);
  }
  /** The points that the check of a problem read: the names come from the check itself (row.pointNames), matched on the name of the point, never guessed. */
  function pointsOfRow(row) {
    var names = ((row && row.pointNames) || []).map(function (name) { return String(name).trim().toLowerCase(); });
    return view.points.filter(function (point) { return names.indexOf(String(point.name).trim().toLowerCase()) >= 0; });
  }
  /**
   * The graph shows one problem: its period is the window and the points its check read come first in the lines. The other lines fill the rest: up to 8 readings
   * and up to 4 on/off lines (the fan status is what an air handler graph is read by). Only when the points of the check have no stored value in the period does the
   * window fall back to the last 7 days of the data, and the note says so.
   */
  function focusProblem(index) {
    var row = view.rows[index] || null;
    view.focus = row ? index : 0;
    view.note = '';
    view.selected = {};
    var loaded = view.points.filter(function (point) { return point.t && point.t.length; });
    var own = pointsOfRow(row).filter(function (point) { return point.t && point.t.length; }).slice(0, POINTS_AT_FIRST);
    own.forEach(function (point) { view.selected[point.key] = true; });
    var rest = EquipmentCheckGraph.planCharts(loaded, kindScale()).reduce(function (all, chart) { return all.concat(chart.points); }, []).filter(function (point) { return !view.selected[point.key]; });
    var room = POINTS_AT_FIRST - own.length;
    var lanes = rest.filter(function (point) { return point.kind && point.kind.binary; });
    var readings = rest.filter(function (point) { return !(point.kind && point.kind.binary); });
    var firstLanes = lanes.slice(0, Math.max(room - readings.length, Math.min(4, lanes.length, room)));
    readings.slice(0, Math.max(0, room - firstLanes.length)).concat(firstLanes).forEach(function (point) { view.selected[point.key] = true; });
    resetWindow(row, own, pointsOfRow(row).length === 0 && !!(row && row.pointNames && row.pointNames.length));
  }
  function resetWindow(row, own, noneStored) {
    if (row === undefined) {
      row = view.rows[view.focus] || null;
      own = view.mode === 'unit' && !view.templateId ? pointsOfRow(row).filter(function (point) { return point.t && point.t.length; }) : [];
      noneStored = view.mode === 'unit' && !view.templateId && !!(row && row.pointNames && row.pointNames.length) && pointsOfRow(row).length === 0;
    }
    view.ext = EquipmentCheckGraph.extentOf(drawnPoints());
    if (!view.ext) { view.win = null; return; }
    var period = row && row.from && row.to && row.to > row.from ? [{ from: row.from, to: row.to }] : view.spans;
    view.win = EquipmentCheckGraph.defaultWindow(view.ext, period);
    if (!row || !own || !row.pointNames || !row.pointNames.length || !period.length) return;
    if (noneStored) {
      view.note = 'The points of this check (' + row.pointNames.join(', ') + ') are not in the trend of this unit.';
    } else if (own.length && !own.some(function (point) { return EquipmentCheckGraph.hasSampleIn(point, row.from, row.to); })) {
      view.win = EquipmentCheckGraph.defaultWindow(view.ext, []);
      view.note = 'The points of this check (' + own.map(function (point) { return point.name; }).join(', ') + ') have no stored values in the problem period, so this window shows the last 7 days of the stored values.';
    }
  }
  function setWindow(win) {
    if (!view.ext) return;
    view.win = EquipmentCheckGraph.clampWindow(win.t0, win.t1, view.ext);
    paintGraph();
  }
  /** The shared samples of the unit (not in this browser yet) come now, then the graph is drawn. */
  function loadUnitSamples(trendKey, unitId) {
    var data = state.data;
    if (!data || !data.graph || !data.graph.remoteUnits[trendKey] || view.loading) return;
    view.loading = true;
    btGraphLoadUnit(trendKey, data.graph).then(function () {
      view.loading = false;
      if (state.data !== data) return; // the project or the data changed while the file came
      addTrendSide(data, data.graph); // the points of the unit are read now, so its checks can run and its status is true
      var token = {};
      state.run = token;
      recompute();
      drawAll();
      return startChecks(token);
    });
  }
  /** The text with one full stop at the end (the measured text of some problems already ends with a mark). */
  function sentence(text) {
    var clean = String(text || '').trim();
    return clean && !/[.!?]$/.test(clean) ? clean + '.' : clean;
  }
  function graphHeaderHtml(info, trendKey) {
    var unit = info.unit;
    var html = '<div class="ec-gh"><h2>' + esc(unit.name) + '</h2><span>' + esc(unit.type + ' / ' + unit.building + (unit.area ? ' / ' + unit.area : '')) + '</span></div><div class="ec-line">';
    if (!info.rows.length) {
      html += '<div>' + esc(info.status === 'not-tested' ? 'Not tested yet: ' + info.reason : info.status === 'working' ? 'No problem found by the checks that ran.' : 'The checks run now.') + '</div>';
    } else {
      var groups = EquipmentCheck.groupRows(info.rows);
      var shown = Math.min(view.rows.length, 4);
      view.rows.slice(0, shown).forEach(function (row, at) {
        html += '<div><button type="button" class="ecg-problem-line' + (at === view.focus ? ' on' : '') + '" data-ec-act="focus-problem" data-ec-index="' + at + '" aria-pressed="' + (at === view.focus ? 'true' : 'false') + '" title="Show the period and the points of this problem in the graph">' +
          '<b>' + esc(row.problem) + '.</b> ' + esc(sentence(row.measured)) + ' ' + esc(row.since) + '</button></div>';
      });
      if (info.rows.length > shown) html += '<div>' + (info.rows.length - shown) + ' more problems of this unit: <button type="button" class="ec-btn sm" data-ec-act="show-problems">Show them on the Problems tab</button></div>';
    }
    return html + '</div>';
  }
  // ---- the air handler of a box: its supply air temperature and its supply fan status beside the lines; the time its fan is off is shaded ------------------------
  // The link box to air handler is box.airHandler / box.airKnown (vcAddAirHandlers, the one owner: AirSource). The plan and the fan off times are the functions of the Trend Graphs
  // page (btGraphAirPlan, btGraphFanOffSpans). A link that is not known: no line, no shade, and the line says so.
  function isBox() {
    return view.mode === 'unit' && !view.templateId && !!(state.data && state.data.boxes && state.data.boxes[view.unitId]);
  }
  function setAir(on) {
    view.air = { on: false, line: '', points: [], spans: null };
    if (!on) return drawGraph();
    var data = state.data;
    var one = data.boxes[view.unitId];
    var parts = String(data.trendKeyOf[view.unitId] || '').split('|');
    if (!one.box.airKnown) {
      view.air.line = 'Air handler not known.';
      return drawGraph();
    }
    var plan = btGraphAirPlan(data.graph.points, { projId: parts[0], bldgId: parts[1] }, one.box.airHandler);
    if (plan.state === 'notrend') view.air.line = plan.name + ': no trend loaded.';
    else if (plan.state === 'loading') {
      view.air.line = 'Loading ' + plan.name + '.';
      var unitId = view.unitId;
      btGraphLoadUnit(plan.unitKey, data.graph).then(function () {
        if (state.data !== data || view.unitId !== unitId) return;
        var again = btGraphAirPlan(data.graph.points, { projId: parts[0], bldgId: parts[1] }, one.box.airHandler);
        if (again.state === 'loading') view.air.line = plan.name + ': its trend could not be loaded.';
        else useAirPlan(again);
        drawGraph();
      });
    } else useAirPlan(plan);
    drawGraph();
  }
  function useAirPlan(plan) {
    if (!plan.sat && !plan.fan) {
      view.air.line = plan.name + ': no supply air temperature or supply fan status in its trend.';
      return;
    }
    var base = Object.keys(view.looks).length;
    view.air.points = [plan.sat, plan.fan].filter(Boolean).map(function (point, at) {
      var own = Object.assign({}, point, { name: plan.name + ' ' + point.name, isAir: true });
      view.looks[own.key] = EquipmentCheckGraph.lookAt(base + at);
      return own;
    });
    view.air.on = true;
    view.air.spans = plan.fan ? btGraphFanOffSpans(plan.fan).map(function (span) { return { from: span[0], to: span[1] }; }) : [];
    view.air.line = 'Air handler: ' + plan.name + '. The grey time on the charts is when its supply fan is off.' + (plan.sat ? '' : ' No supply air temperature in its trend.') + (plan.fan ? '' : ' No supply fan status in its trend, so no time is shaded.');
  }
  /** The points as the chosen period draws them: raw samples, or the hourly, daily or weekly average of the owner (btGraphSeriesFor). */
  function shownPoints(win) {
    var raw = drawnPoints();
    if (view.period === 'raw' || typeof btGraphSeriesFor !== 'function') return raw;
    return raw.map(function (point) { return Object.assign({}, point, btGraphSeriesFor(point, view.period, win.t0, win.t1, view.derived)); });
  }
  function graphToolbarHtml() {
    var presets = PRESETS().filter(function (preset) { return preset.id !== 'problem' || view.spans.length; });
    var win = view.win;
    var atStart = !win || !view.ext || win.t0 <= view.ext.first;
    var atEnd = !win || !view.ext || win.t1 >= view.ext.last;
    return (
      '<div class="ecg-bar" id="ecg-bar">' +
      '<div class="ec-menu"><button type="button" class="ec-btn" id="ecg-templates" data-ec-act="templates" aria-haspopup="true">Templates &#9662;</button><div class="ec-drop ecg-tpl" id="ecg-tplpanel" role="menu"></div></div>' +
      '<button type="button" class="ec-btn" id="ecg-prev" data-ec-act="pan-back" title="Earlier"' + (atStart ? ' disabled' : '') + '>&lt;</button>' +
      '<span class="ecg-range" id="ecg-range">' + (win ? esc(EquipmentCheckGraph.windowText(win, Date.now())) : '') + '</span>' +
      '<button type="button" class="ec-btn" id="ecg-next" data-ec-act="pan-forward" title="Later"' + (atEnd ? ' disabled' : '') + '>&gt;</button>' +
      '<select class="ec-sel" id="ecg-period" aria-label="Period of the averages" title="Period of the averages">' + PERIODS().map(function (period) { return '<option value="' + period.id + '"' + (period.id === view.period ? ' selected' : '') + '>' + esc(period.label) + '</option>'; }).join('') + '</select>' +
      '<select class="ec-sel" id="ecg-preset" aria-label="Range"><option value="">Range</option>' + presets.map(function (preset) { return '<option value="' + preset.id + '">' + esc(preset.label) + '</option>'; }).join('') + '</select>' +
      '<button type="button" class="ec-btn" id="ecg-zin" data-ec-act="zoom-in">Zoom in</button>' +
      '<button type="button" class="ec-btn" id="ecg-zout" data-ec-act="zoom-out">Zoom out</button>' +
      '<button type="button" class="ec-btn" id="ecg-reset" data-ec-act="zoom-reset">Zoom reset</button>' +
      '<button type="button" class="ec-btn" id="ecg-csv" data-ec-act="export-csv">Export CSV</button>' +
      (isBox() ? '<label class="ecg-air"><input type="checkbox" id="ecg-air"' + (view.air.on ? ' checked' : '') + '> Show its air handler</label>' : '') +
      '</div>'
    );
  }
  function legendHtml() {
    var all = view.points.concat(view.air.on ? view.air.points : []).sort(function (a, b) { return String(a.name).localeCompare(String(b.name), undefined, { numeric: true }); });
    var ordered = EquipmentCheckGraph.planCharts(all, kindScale()).reduce(function (list, chart) { return list.concat(chart.points); }, []);
    var multi = view.mode === 'many';
    var shown = drawnPoints().length;
    return (
      '<div class="ecg-points" id="ecg-points"><span>Points:</span> ' +
      ordered.map(function (point) {
        var look = view.looks[point.key];
        var has = point.t && point.t.length;
        var on = (!!view.selected[point.key] || !!point.isAir) && has;
        var chart = EquipmentCheckGraph.chartOf(point, kindScale());
        var name = (multi ? point.unitLabel + ' - ' : '') + point.name;
        return (
          '<button type="button" class="ecg-chip' + (on ? ' on' : '') + '" data-ec-act="' + (point.isAir ? 'toggle-air' : 'toggle-point') + '" data-ec-key="' + esc(point.key) + '" aria-pressed="' + (on ? 'true' : 'false') + '"' +
          (has ? '' : ' disabled title="The samples of this point are not in this browser"') + '>' +
          (look ? '<svg width="18" height="8" aria-hidden="true"><line x1="1" y1="4" x2="17" y2="4" stroke="' + EquipmentCheckGraph.lineVar(look.color) + '" stroke-width="2.5"' + (look.dash ? ' stroke-dasharray="' + look.dash + '"' : '') + '/></svg>' : '') +
          esc(name) + (chart.unit ? ' (' + esc(chart.unit) + ')' : chart.lane ? ' (on/off)' : '') + '</button>'
        );
      }).join('') +
      '</div><div class="ec-muted" id="ecg-count">' + shown + ' of ' + view.points.length + ' points drawn. Click a name to show or hide its line.</div>'
    );
  }
  function drawGraph() {
    var host = el('ec-graph');
    if (!host || state.tab !== 'graph') return;
    var result = state.result;
    var info = result && state.sel.unitId ? result.status[state.sel.unitId] : null;
    if (!info) {
      host.innerHTML = '<div class="ec-empty">Click a unit in the tree or in the Problems list to see its problems and its graph.</div>';
      return;
    }
    var trendKey = state.data.trendKeyOf[info.unit.id];
    if (view.unitId !== info.unit.id) openUnitView(info);
    var html = graphHeaderHtml(info, trendKey);
    if (!trendKey) {
      host.innerHTML = html + '<p>This unit has no trend file yet, so there is no graph. A WebCTRL trend zip of this unit makes the graph and the checks. Use Import, Trend zip files.</p>';
      return;
    }
    // A shared file that did not come (or that lacks points) is not asked again by itself: the page names the reason and a person can try again.
    var graph = state.data.graph;
    var failed = graph && graph.remoteUnits[trendKey] && graph.unitFlags[trendKey] && graph.unitFlags[trendKey].reason ? graph.unitFlags[trendKey].reason : '';
    var failedHtml = failed ? '<p id="ecg-failed">The shared samples of this unit could not all be loaded: ' + esc(failed) + '. <button type="button" class="ec-btn sm" data-ec-act="load-again">Try again</button></p>' : '';
    if (graph && graph.remoteUnits[trendKey] && !failed) {
      host.innerHTML = html + '<p id="ecg-loading">Loading the shared samples of this unit...</p>';
      loadUnitSamples(trendKey, info.unit.id);
      return;
    }
    if (failed && !view.points.some(function (point) { return point.t && point.t.length; })) {
      host.innerHTML = html + failedHtml;
      return;
    }
    if (!view.points.length) {
      host.innerHTML = html + '<p>The samples of this unit are not in this browser and are not shared. Import the trend zip of this unit again (Import, Trend zip files).</p>';
      return;
    }
    host.innerHTML = html + failedHtml + '<div id="ecg-note" class="ecg-note"></div>' + graphToolbarHtml() + '<div class="ecg-wrap" id="ecg-wrap"></div>' + '<div id="ecg-legend"></div>';
    paintGraph();
  }
  /** Draws the charts, the note and the legend again (a window change, a point on or off). The header and the toolbar stay. */
  function paintGraph() {
    var wrap = el('ecg-wrap');
    if (!wrap) return;
    var win = view.win;
    var weekly = view.period === 'week';
    var points = win ? shownPoints(win) : [];
    if (!points.length || !win) {
      wrap.innerHTML = '<div class="ec-empty">No point is drawn. Click a name in the list of points.</div>';
    } else {
      var ref = typeof BT_GRAPH_WEEK_REF !== 'undefined' ? BT_GRAPH_WEEK_REF : 0;
      EquipmentCheckGraph.draw(wrap, {
        points: points, win: weekly ? { t0: ref, t1: ref + 7 * 24 * 3600000 } : win, spans: weekly ? [] : view.spans, shade: weekly || !view.air.on ? [] : view.air.spans || [],
        looks: view.looks, kindScale: kindScale(), now: Date.now(), onWindow: setWindow, weekly: weekly, perUnit: view.perUnit, showUnit: view.mode === 'many',
      });
    }
    var note = el('ecg-note');
    var lines = [];
    if (view.note) lines.push(view.note);
    if (view.templateNote) lines.push(view.templateNote);
    if (view.air.line) lines.push(view.air.line);
    if (weekly) lines.push('The average week of ' + EquipmentCheckGraph.windowText(win, Date.now()) + ': each hour of the week is the average of the same hour on every day of the window.');
    var windowNote = win && !weekly ? EquipmentCheckGraph.windowNote(win, view.spans, Date.now()) : '';
    if (windowNote) lines.push(windowNote);
    else if (view.spans.length && !weekly) lines.push('The shaded time on the charts is when the problem happened.');
    if (note) note.textContent = lines.join(' ');
    var range = el('ecg-range');
    if (range && win) range.textContent = EquipmentCheckGraph.windowText(win, Date.now());
    var prev = el('ecg-prev');
    var next = el('ecg-next');
    if (prev && view.ext && win) prev.disabled = weekly || win.t0 <= view.ext.first;
    if (next && view.ext && win) next.disabled = weekly || win.t1 >= view.ext.last;
    ['ecg-zin', 'ecg-zout'].forEach(function (id) { if (el(id)) el(id).disabled = weekly; });
    var legend = el('ecg-legend');
    if (legend) legend.innerHTML = legendHtml();
  }
  function togglePoint(key) {
    if (view.selected[key]) delete view.selected[key];
    else view.selected[key] = true;
    view.templateId = '';
    view.templateNote = '';
    paintGraph();
  }

  // ---- the Templates menu: the same templates as the Trend Graphs page (TrendTemplates), picked on the points of this unit or of its area -----------------------
  function templateScopes(info) {
    var data = state.data;
    var unit = info.unit;
    var inArea = [];
    var inBuilding = [];
    state.data.units.forEach(function (other) {
      var key = data.trendKeyOf[other.id];
      if (!key) return;
      if (other.building === unit.building) inBuilding.push(other);
      if (other.building === unit.building && other.area === unit.area) inArea.push(other);
    });
    var scopes = [];
    if (unit.area && inArea.length) scopes.push({ id: 'area', label: unit.area, units: inArea });
    scopes.push({ id: 'building', label: unit.building, units: inBuilding });
    return scopes;
  }
  function scopeUnits(scope) {
    var data = state.data;
    return scope.units.map(function (unit) {
      var key = data.trendKeyOf[unit.id];
      return { unitKey: key, label: unit.name, points: unitPoints(data, key).filter(function (point) { return point.t && point.t.length; }) };
    }).filter(function (entry) { return entry.points.length; });
  }
  function templateMenuHtml() {
    var info = state.result.status[view.unitId];
    var trendKey = state.data.trendKeyOf[view.unitId];
    var own = unitPoints(state.data, trendKey).filter(function (point) { return point.t && point.t.length; });
    var html = '<div class="ec-tpl-head">One unit</div>';
    html += '<button type="button" role="menuitem" data-ec-act="template" data-ec-id="unit-overview">Unit overview <small>all points</small></button>';
    TrendTemplates.UNIT_TEMPLATES.forEach(function (template) {
      var picked = TrendTemplates.pickUnit(template, own);
      html += '<button type="button" role="menuitem" data-ec-act="template" data-ec-id="' + esc(template.id) + '"' + (picked.enabled ? '' : ' disabled') + (picked.enabled ? '' : ' title="' + esc(picked.reason) + '"') + '>' +
        esc(template.label) + ' <small>' + esc(picked.enabled ? picked.foundCount + ' of ' + picked.slotCount + ' points' : picked.reason) + '</small></button>';
    });
    var scopes = templateScopes(info);
    var scope = scopes.filter(function (one) { return one.id === view.scopeId; })[0] || scopes[0];
    var units = scopeUnits(scope);
    html += '<div class="ec-tpl-head">Many units in <select class="ec-sel" id="ecg-scope" aria-label="Scope of the template">' +
      scopes.map(function (one) { return '<option value="' + one.id + '"' + (one.id === scope.id ? ' selected' : '') + '>' + esc(one.label) + '</option>'; }).join('') + '</select></div>';
    TrendTemplates.MANY_TEMPLATES.forEach(function (template) {
      var picked = TrendTemplates.pickMany(template, units);
      var availability = TrendTemplates.manyAvailability(template, picked, scope.label);
      html += '<button type="button" role="menuitem" data-ec-act="template" data-ec-id="' + esc(template.id) + '"' + (availability.enabled ? '' : ' disabled title="' + esc(availability.reason) + '"') + '>' +
        esc(template.label) + ' <small>' + esc(availability.enabled ? availability.note : availability.reason) + '</small></button>';
    });
    return html;
  }
  function toggleTemplates() {
    var panel = el('ecg-tplpanel');
    if (!panel) return;
    if (panel.classList.contains('show')) return panel.classList.remove('show');
    panel.innerHTML = templateMenuHtml();
    panel.classList.add('show');
  }
  /** The units of a scope whose samples are shared and not in this browser yet. */
  function pendingUnits(scope) {
    var data = state.data;
    return scope.units.filter(function (unit) {
      var key = data.trendKeyOf[unit.id];
      return key && data.graph && data.graph.remoteUnits[key];
    });
  }
  /** Loads the shared samples of the units one by one with the count on the page, then the template is drawn. A unit that cannot load is named, with the reason. */
  function loadScopeThenTemplate(id, scope, pending) {
    var data = state.data;
    var token = {};
    view.scopeLoad = token;
    var done = 0;
    function note(text) {
      var node = el('ecg-note');
      if (node) node.textContent = text;
    }
    function next() {
      if (view.scopeLoad !== token || state.data !== data) return Promise.resolve();
      if (done >= pending.length) return Promise.resolve(true);
      var unit = pending[done];
      note('Loading the shared samples of ' + unit.name + ': unit ' + (done + 1) + ' of ' + pending.length + '.');
      return btGraphLoadUnit(data.trendKeyOf[unit.id], data.graph).then(function () {
        done++;
        return next();
      });
    }
    note('Loading the shared samples of ' + pending.length + ' units.');
    return next().then(function (finished) {
      if (!finished) return;
      view.scopeLoad = null;
      var failed = pending.filter(function (unit) { return data.graph.remoteUnits[data.trendKeyOf[unit.id]]; }).map(function (unit) {
        var flag = data.graph.unitFlags[data.trendKeyOf[unit.id]];
        return unit.name + (flag && flag.reason ? ' (' + flag.reason + ')' : '');
      });
      addTrendSide(data, data.graph); // the points of these units are read now, so their checks can run
      var run = {};
      state.run = run;
      recompute();
      drawAll();
      startChecks(run);
      chooseTemplate(id, failed);
    });
  }
  function chooseTemplate(id, failedUnits) {
    var panel = el('ecg-tplpanel');
    if (panel) panel.classList.remove('show');
    var info = state.result.status[view.unitId];
    var trendKey = state.data.trendKeyOf[view.unitId];
    if (id === 'unit-overview') {
      openUnitView(info);
      return drawGraph();
    }
    var template = TrendTemplates.findTemplate(id);
    if (!template) return;
    var picked;
    var note;
    if (template.group === 'unit') {
      var own = unitPoints(state.data, trendKey).filter(function (point) { return point.t && point.t.length; });
      var one = TrendTemplates.pickUnit(template, own);
      picked = one.points;
      note = TrendTemplates.unitSummary(template, one);
      view.mode = 'unit';
      view.points = own;
    } else {
      var scopes = templateScopes(info);
      var scope = scopes.filter(function (one2) { return one2.id === view.scopeId; })[0] || scopes[0];
      var pending = failedUnits ? [] : pendingUnits(scope);
      if (pending.length) return loadScopeThenTemplate(id, scope, pending);
      var many = TrendTemplates.pickMany(template, scopeUnits(scope));
      picked = many.points;
      note = TrendTemplates.manySummary(template, many, scope.label, template.layout === 'perUnit' ? many.withCount : many.points.length);
      if (failedUnits && failedUnits.length) note += ' Not loaded, so not shown: ' + failedUnits.join(', ') + '.';
      view.mode = 'many';
      view.points = picked;
    }
    view.templateId = id;
    view.templateNote = note;
    view.perUnit = template.layout === 'perUnit';
    view.air = { on: false, line: '', points: [], spans: null };
    view.selected = {};
    picked.forEach(function (point) { view.selected[point.key] = true; });
    view.looks = EquipmentCheckGraph.looksOf(view.points, kindScale());
    resetWindow();
    drawGraph();
  }
  function exportCsv() {
    var points = drawnPoints();
    if (!points.length || !view.win) {
      if (typeof showToast === 'function') showToast('No points drawn to export', 'error');
      return;
    }
    var info = state.result.status[view.unitId];
    var text = EquipmentCheckGraph.csvText(points, view.win.t0, view.win.t1);
    var blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
    var link = document.createElement('a');
    var safe = String(info ? info.unit.name : 'unit').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'unit';
    link.href = URL.createObjectURL(blob);
    link.download = 'trend-' + safe + '-' + localISODate() + '.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
    if (typeof showToast === 'function') showToast('Exported ' + link.download, 'success');
  }

  // ---- actions --------------------------------------------------------------------------------------------------------------------------------------------------
  function closeMenu() {
    Array.prototype.forEach.call(document.querySelectorAll('#ec-root .ec-drop'), function (drop) { drop.classList.remove('show'); });
  }
  function setMessage(text) {
    state.message = text || '';
    drawProblems();
  }
  async function importPointLists(files) {
    if (!files.length || !state.pid) return;
    setMessage('Reading ' + EquipmentCheck.plural(files.length, 'file', 'files') + '...');
    var done = await vcImportFilesFor(state.pid, files);
    state.message = done.line + (/not used/.test(done.line) ? ' ' + done.lines.join(' ') : ''); // a file that is not used is named with its reason
    await refresh();
  }
  async function importZips(files) {
    if (!files.length || !state.pid) return;
    setMessage('Reading ' + EquipmentCheck.plural(files.length, 'zip', 'zips') + '...');
    var picked = await vcImportZipsFor(state.pid, files); // one run: the samples for the graphs and the results of the boxes
    // The result of the picked files, each file with its reason: the folder check that follows has a line of its own and must not hide it.
    state.message = picked.line === vcFolderStatus().line ? '' : picked.line.replace(/^Folder checked/, 'Picked files read') + (picked.lines.length ? ' ' + picked.lines.join(' ') : '');
    await refresh();
  }
  function runFolder() {
    if (typeof vcLoadFromFolderFor !== 'function' || !state.pid) return;
    setMessage('Reading the folder of this computer...');
    vcLoadFromFolderFor(state.pid).then(function () {
      state.message = 'Folder checked.';
      refresh();
    }).catch(function (err) {
      setMessage('The folder could not be read: ' + ((err && err.message) || err));
    });
  }
  async function exportExcel() {
    var result = state.result;
    if (!result) return;
    var rows = EquipmentCheck.filterRows(result.rows, state.sel, filtersNow());
    if (!rows.length) {
      if (typeof showToast === 'function') showToast('No problems to export', 'error');
      return;
    }
    try {
      await chLoadLib('xlsx');
    } catch (e) {
      if (typeof showToast === 'function') showToast('XLSX library not loaded', 'error');
      return;
    }
    var headers = ['Building', 'Area', 'Unit', 'Equipment type', 'Level', 'Kind of problem', 'Problem', 'Measured', 'It should be', 'Since when, how long', 'What to do'];
    var table = [headers].concat(
      EquipmentCheck.groupRows(rows).reduce(function (all, group) {
        return all.concat(group.rows.map(function (row) {
          return [row.building, row.area, row.unit, row.type, EquipmentCheck.LEVEL_TEXT[row.level], row.kind, row.problem, row.measured, row.should, row.since, row.todo];
        }));
      }, []),
    );
    var workbook = XLSX.utils.book_new();
    var sheet = XLSX.utils.aoa_to_sheet(table);
    sheet['!cols'] = [30, 22, 34, 22, 10, 14, 44, 70, 60, 36, 50].map(function (width) { return { wch: width }; });
    XLSX.utils.book_append_sheet(workbook, sheet, 'Problems');
    // The boxes shown, with the sheets of the VAV Check file (VavCheck.exportRows and exportTrendRows are the one owner of them).
    var shownIds = {};
    rows.forEach(function (row) { shownIds[row.unitId] = true; });
    var boxes = [];
    (state.data.boxes ? Object.keys(state.data.boxes) : []).forEach(function (unitId) {
      if (shownIds[unitId]) boxes.push(state.data.boxes[unitId].box);
    });
    if (boxes.length) {
      var exported = VavCheck.exportRows({ boxes: boxes });
      var boxSheet = XLSX.utils.aoa_to_sheet([exported.headers].concat(exported.rows));
      boxSheet['!cols'] = exported.widths.map(function (width) { return { wch: width }; });
      XLSX.utils.book_append_sheet(workbook, boxSheet, 'VAV Check');
      var trends = VavCheck.exportTrendRows({ boxes: boxes });
      if (trends.rows.length) {
        var trendSheet = XLSX.utils.aoa_to_sheet([trends.headers].concat(trends.rows));
        trendSheet['!cols'] = trends.widths.map(function (width) { return { wch: width }; });
        XLSX.utils.book_append_sheet(workbook, trendSheet, 'Trends');
      }
      // The saved point list reports of the buildings of the shown boxes (the sheet "Reports" of the old VAV Check file).
      var shownBuildings = {};
      Object.keys(shownIds).forEach(function (unitId) {
        if (state.data.boxes[unitId]) shownBuildings[state.data.boxes[unitId].building] = true;
      });
      var reportRows = [['Building', 'Report time (local time of this computer)', 'File', 'Boxes']];
      Object.keys(shownBuildings).sort().forEach(function (building) {
        VavCheck.reportsOf(storeOf(state.pid), building).forEach(function (report) {
          reportRows.push([building, VavCheck.timeText(report.at, report.atSource), report.fileName, Object.keys(report.boxes).length]);
        });
      });
      var reportSheet = XLSX.utils.aoa_to_sheet(reportRows);
      reportSheet['!cols'] = [{ wch: 30 }, { wch: 52 }, { wch: 40 }, { wch: 8 }];
      XLSX.utils.book_append_sheet(workbook, reportSheet, 'Reports');
    }
    var fileName = 'equipment-check-' + localISODate() + '.xlsx';
    XLSX.writeFile(workbook, fileName);
    if (typeof showToast === 'function') showToast('Exported ' + fileName, 'success');
  }

  // The folder check (vav-check-data.js) has a new line: the Problems tab shows it.
  // The folder run tells the status changed: when it saved results (the saved data is not the data the checks were made from), the checks are made again.
  window.ecFolderStatusChanged = function (pid) {
    if (String(pid) !== String(state.pid)) return;
    var cached = evaluatedCache[pid];
    if (cached && cached.store !== storeOf(pid) && pageVisible()) {
      refresh();
      return;
    }
    if (state.tab === 'problems' && el('ec-problems')) drawProblems();
  };
  // ---- the two panels of the Import menu: the program update date of each building, and the saved point list reports --------------------------------------------
  // The writes are the functions of app/vav-check-data.js (vcSetProgramUpdatedFor, vcRemoveReportFor): the one owner of the saved box data.
  function buildingsOfStore(store) {
    var names = Object.keys(store.buildings).sort(function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); });
    var chosen = state.scope || state.sel.building;
    return names.filter(function (name) { return name === chosen; }).concat(names.filter(function (name) { return name !== chosen; }));
  }
  function toolsHtml() {
    if (!state.tools || !state.pid) return '';
    var store = storeOf(state.pid);
    var buildings = buildingsOfStore(store);
    var head = function (title, note) {
      return '<div class="ec-tools-head"><b>' + esc(title) + '</b><button type="button" class="ec-btn sm" data-ec-act="tools-close">Close</button></div><div class="ec-muted">' + esc(note) + '</div>';
    };
    if (!buildings.length) {
      return head(state.tools === 'since' ? 'Program update date' : 'Saved reports', 'No point list report is saved for this project yet. Use Import, Point list report.');
    }
    if (state.tools === 'since') {
      return head('Program update date', 'The trend proofs of the boxes use the samples from this time on. A trend zip that was saved before it is not read. Empty = no date.') +
        '<table class="ec-tbl ec-tools-tbl"><thead><tr><th>Building</th><th>Program update date</th><th>What it does</th></tr></thead><tbody>' +
        buildings.map(function (name, at) {
          var time = VavCheck.sinceOf(store, name);
          return '<tr><td>' + esc(name) + '</td><td><input type="datetime-local" class="fi" id="ec-since-' + at + '" data-ec-since="' + esc(name) + '" value="' + esc(time ? localISODateTime(new Date(time)) : '') + '" aria-label="Program update date of ' + esc(name) + '"></td>' +
            '<td>' + esc(time ? 'Trend proofs use the samples from ' + VavCheck.trendClock(time) + ' on.' : 'Set it before the trend zips are read. Without it the zips are not read for the boxes.') + '</td></tr>';
        }).join('') + '</tbody></table>';
    }
    var rows = '';
    buildings.forEach(function (name) {
      VavCheck.reportsOf(store, name).forEach(function (report) {
        rows += '<tr><td>' + esc(name) + '</td><td>' + esc(VavCheck.timeText(report.at, report.atSource)) + '</td><td>' + esc(report.fileName) + '</td><td>' + Object.keys(report.boxes).length + '</td>' +
          '<td>' + esc((report.importedBy || 'unknown') + (report.importedAt ? ', ' + new Date(report.importedAt).toLocaleDateString('en-US') : '')) + '</td>' +
          '<td><button type="button" class="ec-btn sm" data-ec-act="delete-report" data-ec-building="' + esc(name) + '" data-ec-id="' + esc(report.id) + '">Delete</button></td></tr>';
      });
    });
    return head('Saved reports', 'The newest report of a building is the one the checks use. Delete asks first. The trend results and the program update date are kept.') +
      '<table class="ec-tbl ec-tools-tbl"><thead><tr><th>Building</th><th>Report time</th><th>File</th><th>Boxes</th><th>Imported by</th><th>Delete</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }
  function drawTools() {
    var box = el('ec-tools');
    if (box) box.innerHTML = toolsHtml();
  }
  async function deleteReport(building, reportId) {
    var store = storeOf(state.pid);
    var reports = VavCheck.reportsOf(store, building);
    var report = reports.filter(function (item) { return item.id === reportId; })[0];
    if (!report) return;
    var ok = window.confirm('Delete the report "' + report.fileName + '" of ' + VavCheck.timeText(report.at, report.atSource) + ' from ' + building + '?\n\n' +
      (reports.length === 1 ? 'This is the last report of the building: the building then needs a point list report.' : 'The checks are worked out again from the other reports.') +
      '\nKept: the trend results and the program update date of the building.');
    if (!ok) return;
    state.message = await vcRemoveReportFor(state.pid, building, reportId);
    await refresh();
    drawTools();
  }
  async function saveSince(building, value) {
    var line = await vcSetProgramUpdatedFor(state.pid, building, value);
    if (!line) return; // a year that is still being typed
    state.message = line;
    await refresh();
    drawTools();
  }
  function wire(host) {
    if (state.wired) return;
    state.wired = true;
    host.addEventListener('click', function (event) {
      var target = event.target.closest ? event.target.closest('[data-ec-act],[data-ec-tab],[data-ec-building],tr[data-ec-unit]') : null;
      if (!event.target.closest('.ec-menu')) closeMenu();
      if (!target) return;
      if (target.hasAttribute('data-ec-tab')) return setTab(target.getAttribute('data-ec-tab'));
      var act = target.getAttribute('data-ec-act');
      if (!act && target.hasAttribute('data-ec-building')) return setSel({ building: target.getAttribute('data-ec-building'), area: '', unitId: '' }, true);
      if (!act && target.hasAttribute('data-ec-unit')) {
        // a unit row of the building list: its problems open in place
        var info = state.result && state.result.status[target.getAttribute('data-ec-unit')];
        if (!info) return;
        return setSel({ building: info.unit.building, area: info.unit.area, unitId: info.unit.id }, true);
      }
      if (act === 'menu') el('ec-drop').classList.toggle('show');
      else if (act === 'clear') setSel({ building: '', area: '', unitId: '' }, true);
      else if (act === 'back-area') setSel({ building: state.sel.building, area: state.sel.area, unitId: '' }, true);
      else if (act === 'open-graph-tab') setTab('graph');
      else if (act === 'templates') toggleTemplates();
      else if (act === 'template') chooseTemplate(target.getAttribute('data-ec-id'));
      else if (act === 'pan-back') setWindow(EquipmentCheckGraph.panWindow(view.win, view.ext, -1));
      else if (act === 'pan-forward') setWindow(EquipmentCheckGraph.panWindow(view.win, view.ext, 1));
      else if (act === 'zoom-in') setWindow(EquipmentCheckGraph.zoomWindow(view.win, view.ext, 0.5));
      else if (act === 'zoom-out') setWindow(EquipmentCheckGraph.zoomWindow(view.win, view.ext, 2));
      else if (act === 'zoom-reset') {
        resetWindow();
        paintGraph();
      } else if (act === 'export-csv') exportCsv();
      else if (act === 'toggle-point') togglePoint(target.getAttribute('data-ec-key'));
      else if (act === 'toggle-air') setAir(false);
      else if (act === 'focus-problem') { focusProblem(Number(target.getAttribute('data-ec-index'))); drawGraph(); }
      else if (act === 'zip-panel') {
        closeMenu();
        if (typeof btTzTogglePanel === 'function') btTzTogglePanel();
      }
      else if (act === 'load-again') {
        delete state.data.graph.unitFlags[state.data.trendKeyOf[view.unitId]];
        drawGraph();
      } else if (act === 'show-problems') setTab('problems');
      else if (act === 'since' || act === 'reports') {
        closeMenu();
        state.tools = state.tools === act ? '' : act;
        drawTools();
      } else if (act === 'tools-close') {
        state.tools = '';
        drawTools();
      } else if (act === 'delete-report') deleteReport(target.getAttribute('data-ec-building'), target.getAttribute('data-ec-id'));
      else if (act === 'load-units') loadSharedUnits();
      else if (act === 'zips') {
        closeMenu();
        el('ec-file-zips').click();
      } else if (act === 'points') {
        closeMenu();
        el('ec-file-points').click();
      } else if (act === 'graph-data') {
        closeMenu();
        if (typeof btOpenImportModal === 'function') btOpenImportModal(true);
      } else if (act === 'folder') {
        closeMenu();
        runFolder();
      } else if (act === 'excel') {
        closeMenu();
        exportExcel();
      }
    });
    host.addEventListener('change', function (event) {
      var target = event.target;
      if (target.id === 'ec-proj') {
        state.pid = target.value;
        state.tools = '';
        state.scope = '';
        state.sel = { building: '', area: '', unitId: '' };
        state.type = 'All';
        state.kind = 'All';
        state.air = 'All';
        state.message = '';
        refresh();
        if (typeof vcLoadFromFolderFor === 'function') vcLoadFromFolderFor(state.pid).then(refresh);
      } else if (target.id === 'ec-bld') {
        state.scope = target.value;
        setSel({ building: target.value, area: '', unitId: '' }, true);
      }
      else if (target.id === 'ec-type') {
        state.type = target.value;
        drawProblems();
      } else if (target.id === 'ec-kind') {
        state.kind = target.value;
        drawProblems();
      } else if (target.id === 'ec-air') {
        state.air = target.value;
        drawProblems();
      } else if (target.id === 'ecg-preset') {
        var preset = PRESETS().filter(function (one) { return one.id === target.value; })[0];
        if (preset && view.ext) setWindow(EquipmentCheckGraph.presetWindow(preset, view.ext, view.spans));
        target.value = '';
      } else if (target.hasAttribute && target.hasAttribute('data-ec-since')) {
        saveSince(target.getAttribute('data-ec-since'), target.value);
      } else if (target.id === 'ecg-period') {
        view.period = target.value;
        drawGraph();
      } else if (target.id === 'ecg-air') {
        setAir(target.checked);
      } else if (target.id === 'ecg-scope') {
        view.scopeId = target.value;
        el('ecg-tplpanel').innerHTML = templateMenuHtml();
      } else if (target.id === 'ec-file-points') {
        importPointLists(Array.prototype.slice.call(target.files || [])).then(function () { target.value = ''; });
      } else if (target.id === 'ec-file-zips') {
        importZips(Array.prototype.slice.call(target.files || [])).then(function () { target.value = ''; });
      }
    });
    // a closed list fills when it opens
    host.addEventListener('toggle', function (event) {
      if (event.target.open) fillLazy(event.target);
    }, true);
    // the shared folder run ended or the shared data arrived: the page shows the new results
    if (typeof btFolderSubscribe === 'function') {
      btFolderSubscribe(function (event) {
        if (event.type !== 'finished' || !pageVisible()) return;
        var summary = event.summary || {};
        var cached = evaluatedCache[state.pid];
        // new samples, or box results saved by the run: the checks are made again. A run that found nothing new changes nothing.
        if ((summary.loaded && summary.loaded.length) || summary.consumerOnly || (cached && cached.store !== storeOf(state.pid))) refresh();
      });
    }
    // The triggers of the folder of this PC (local site only; vcLoadFromFolderFor is the ONE caller, so one event starts one run): the shared data arrived, the window
    // gets the focus, the tab is shown again. Only while this page is on screen.
    window.addEventListener('dbFullPull', function () {
      if (!pageVisible()) return;
      refresh();
      if (typeof vcLoadFromFolderFor === 'function' && state.pid) vcLoadFromFolderFor(state.pid);
    });
    window.addEventListener('focus', function () {
      if (pageVisible() && typeof vcLoadFromFolderFor === 'function' && state.pid) vcLoadFromFolderFor(state.pid);
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && pageVisible() && typeof vcLoadFromFolderFor === 'function' && state.pid) vcLoadFromFolderFor(state.pid);
    });
  }
  function pageVisible() {
    var host = el('equipcheck-host');
    return !!host && host.getClientRects().length > 0;
  }

  /** The page is opened (the sidebar): the saved data is shown at once; the samples and the folder of this PC follow. */
  function openPage() {
    if (!mountShell()) return Promise.resolve();
    if (typeof btTzMountLoader === 'function') btTzMountLoader(el('tz-loader')); // on every open: another host gets no box
    var shown = refresh();
    if (typeof vcLoadFromFolderFor === 'function' && state.pid) vcLoadFromFolderFor(state.pid);
    return shown;
  }

  root.ecOpenPage = openPage;
  root.ecRefresh = refresh;
  root.ecState = function () {
    return { pid: state.pid, sel: state.sel, tab: state.tab, result: state.result, data: state.data, progress: state.progress };
  };
  root.ecSetSelection = function (sel) {
    if (sel && sel.building) state.scope = sel.building;
    setSel(Object.assign({ building: '', area: '', unitId: '' }, sel), true);
  };
  root.ecSetTab = setTab;
})(typeof window !== 'undefined' ? window : this);
