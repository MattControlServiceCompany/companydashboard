// app/equipment-check-page.js
//
// The "Equipment Check" sidebar page: every unit of a project in one tree, and one list of what is not working right in them (the Problems tab).
// The Graph tab shows the unit and opens the existing graph of the Trend Graphs page.
//
// It decides no check. The results come from the owners:
//   - VAV and fan powered boxes: VavCheck.evaluate (app/vav-check.js) on the point list reports and saved trend proofs of en_bas_vavcheck_<project>;
//   - every other unit with samples: TrendChecks (app/trend-checks.js) through btTcEngine (app/trend-checks-page.js), on the samples that
//     btGraphLoadScope (app/bas-trends.js, the one loader) gives.
// The words, the unit of each result, the grouping and the counts are EquipmentCheck (app/equipment-check.js, pure). The tree is BasTree (app/bas-tree.js).
// Units: the rows of the Equipment Matrix (emLoadMatrix). A result with no matrix row gets a unit of its own, so nothing is dropped.
// Opening the page reads saved data only; it saves nothing itself. Its import buttons call the same reads and saves as the VAV Check page
// (vcImportFilesFor, vcImportTrendZipsFor) and the Trend Graphs importer (btOpenImportModal). On the local site the folder of this PC loads by itself (vcLoadFromFolderFor).
(function (root) {
  'use strict';

  var DRAW_EVERY_MS = 400; // while the checks run, the page is drawn at most this often
  var state = {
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
      '.ec-count{font-size:14px;margin:10px 0 8px;font-weight:600;}',
      '.ec-muted{font-weight:400;font-size:13px;}',
      '.ec-filters{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;align-items:center;font-size:13px;}',
      '.ec-sel{background:var(--s3);border:1px solid var(--border2);color:var(--text);border-radius:6px;padding:5px 8px;font-size:13px;font-family:var(--font);}',
      '.ec-selbar{margin-left:auto;background:var(--s3);border:1px solid var(--em);border-radius:6px;padding:3px 8px;font-size:13px;display:flex;gap:6px;align-items:center;}',
      '.ec-msg{font-size:13px;margin:6px 0;}',
      '.ec-outer{border:1px solid var(--border);border-radius:6px;overflow:hidden;}',
      '.ec-tbl{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;font-size:13px;}',
      '.ec-tbl th{background:var(--s1);color:var(--text);text-align:left;padding:7px 8px;font-weight:600;border-bottom:1px solid var(--border2);border-right:1px solid var(--border);position:sticky;top:0;z-index:2;}',
      '.ec-tbl td{padding:7px 8px;border-bottom:1px solid var(--border);border-right:1px solid var(--border);vertical-align:top;overflow-wrap:break-word;}',
      '.ec-tbl th:last-child,.ec-tbl td:last-child{border-right:none;}',
      '.ec-tbl tbody.ec-ug tr:last-child td{border-bottom:2px solid var(--border2);}',
      '.ec-tbl tbody:last-child tr:last-child td{border-bottom:none;}',
      '.ec-tbl tbody.ec-ug{cursor:pointer;}',
      '.ec-tbl tbody.ec-ug:hover td{background:var(--s4);}',
      '.ec-c1{width:22%;}.ec-c2{width:21%;}.ec-c3{width:27%;}.ec-c4{width:15%;}.ec-c5{width:15%;}',
      '.ec-unit b{display:block;font-size:14px;}.ec-sub{display:block;}',
      '.ec-kv{display:grid;grid-template-columns:76px 1fr;gap:2px 8px;}',
      '.ec-pill{display:inline-block;border-radius:4px;padding:0 7px;font-size:12px;font-weight:700;white-space:nowrap;border:1px solid var(--text);color:var(--text);}',
      '.ec-pill.fault{background:color-mix(in srgb,var(--red) 40%,var(--s1));border-color:var(--red);}',
      '.ec-pill.lookat{background:color-mix(in srgb,var(--amber) 40%,var(--s1));border-color:var(--amber);}',
      '.ec-pill.energy{background:color-mix(in srgb,var(--accent) 40%,var(--s1));border-color:var(--accent);}',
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
      return data.units.some(function (unit) { return data.trendKeyOf[unit.id] === key; });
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
        '<button type="button" role="menuitem" data-ec-act="zips" title="Pick WebCTRL trend zips. The results of the boxes are saved.">Trend zip files</button>' +
        '<button type="button" role="menuitem" data-ec-act="graph-data" title="Store the samples of WebCTRL trend zips or PulseForge files for the graphs">Trend graph data</button>' +
        '<button type="button" role="menuitem" id="ec-folder" data-ec-act="folder" title="Read the new point list reports and trend zips of the folder on this computer now">Trend zip folder</button>' +
        '<button type="button" role="menuitem" data-ec-act="points" title="Pick one or more WebCTRL point list reports (CSV)">Point list report</button>' +
        '<button type="button" role="menuitem" data-ec-act="excel" title="Download the problems shown">Download Excel</button>' +
        '</div></div></div>' +
        '<div class="ec-view" id="ec-problems" role="tabpanel"></div><div class="ec-view" id="ec-graph" role="tabpanel" hidden></div>' +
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
      return '<option value="' + esc(name) + '"' + (name === state.sel.building ? ' selected' : '') + '>' + esc(name) + '</option>';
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
    return state.sel.building
      ? list.filter(function (unit) {
          return unit.parts[0] === state.sel.building;
        })
      : list;
  }
  function openIds(units) {
    var open = {};
    units.forEach(function (unit) {
      if (unit.status !== 'attention') return;
      open['p:' + unit.parts[0]] = true;
      open['p:' + unit.parts[0] + '/' + unit.parts[1]] = true;
    });
    if (state.sel.building) open['p:' + state.sel.building] = true;
    return open;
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
      tree.view = BasTree.mount(host, { units: units, state: { open: openIds(units), selected: selectedNodeId() }, order: 'given', firstLevel: 'building', onSelect: onTreeSelect });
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
    el('ec-bld').value = sel.building;
    if (redrawTree) drawTree();
    drawProblems();
    drawGraph();
  }

  // ---- the Problems tab -----------------------------------------------------------------------------------------------------------------------------------------
  function optionsHtml(list, current) {
    return '<option>All</option>' + list.map(function (item) {
      return '<option' + (item === current ? ' selected' : '') + '>' + esc(item) + '</option>';
    }).join('');
  }
  function selectionPath() {
    var sel = state.sel;
    if (!sel.building) return '';
    var parts = [sel.building];
    if (sel.area) parts.push(sel.area);
    if (sel.unitId && state.result && state.result.status[sel.unitId]) parts.push(state.result.status[sel.unitId].unit.name);
    return parts.join(' / ');
  }
  function rowHtml(row, first, count, group) {
    return (
      '<tr title="' + esc(row.full) + '">' +
      (first
        ? '<td class="ec-unit" rowspan="' + count + '"><b>' + esc(group.unit) + '</b><span class="ec-sub">' + esc(group.type) + '</span><span class="ec-sub">' + esc(group.building + (group.area ? ' / ' + group.area : '')) + '</span></td>'
        : '') +
      '<td><span class="ec-pill ' + row.level + '">' + EquipmentCheck.LEVEL_TEXT[row.level] + '</span> ' + esc(row.problem) + '</td>' +
      '<td><div class="ec-kv"><span>Measured</span><span>' + esc(row.measured) + '</span><span>It should be</span><span>' + esc(row.should || '-') + '</span></div></td>' +
      '<td>' + esc(row.since) + '</td><td>' + esc(row.todo) + '</td></tr>'
    );
  }
  function problemsTable(groups) {
    var html = '<div class="ec-outer"><table class="ec-tbl" id="ec-table"><thead><tr><th class="ec-c1">Unit</th><th class="ec-c2">Problem</th><th class="ec-c3">Measured and what it should be</th><th class="ec-c4">Since when, how long</th><th class="ec-c5">What to do</th></tr></thead>';
    groups.forEach(function (group) {
      html += '<tbody class="ec-ug" data-ec-unit="' + esc(group.unitId) + '">';
      group.rows.forEach(function (row, index) {
        html += rowHtml(row, index === 0, group.rows.length, group);
      });
      html += '</tbody>';
    });
    return html + '</table></div>';
  }
  function drawProblems() {
    var host = el('ec-problems');
    if (!host) return;
    var result = state.result;
    if (!result) {
      host.innerHTML = '<div class="ec-empty">' + (state.pid ? 'The Equipment Matrix of this project is still loading.' : 'No project has an Equipment Matrix yet. Import the equipment of a project first.') + '</div>';
      return;
    }
    var rows = EquipmentCheck.filterRows(result.rows, state.sel, { type: state.type, kind: state.kind });
    var groups = EquipmentCheck.groupRows(rows);
    var choices = EquipmentCheck.filterChoices(result.rows);
    if (state.type !== 'All' && choices.types.indexOf(state.type) < 0) state.type = 'All';
    if (state.kind !== 'All' && choices.kinds.indexOf(state.kind) < 0) state.kind = 'All';
    var checked = EquipmentCheck.buildingsChecked(result);
    var path = selectionPath();
    var progress = state.progress ? ' <span id="ec-progress">Checking ' + state.progress.done + ' of ' + state.progress.total + ' units...</span>' : '';
    var html =
      '<div class="ec-count" id="ec-count">' + EquipmentCheck.plural(rows.length, 'problem', 'problems') + ' on ' + EquipmentCheck.plural(groups.length, 'unit', 'units') +
      ' <span class="ec-muted">&nbsp;Checked so far: ' + checked.checked + ' of ' + EquipmentCheck.plural(checked.total, 'building', 'buildings') + '.' + progress + '</span></div>' +
      '<div class="ec-filters"><span>Equipment type</span><select class="ec-sel" id="ec-type" aria-label="Equipment type">' + optionsHtml(choices.types, state.type) + '</select>' +
      '<span>Kind of problem</span><select class="ec-sel" id="ec-kind" aria-label="Kind of problem">' + optionsHtml(choices.kinds, state.kind) + '</select>' +
      (path ? '<span class="ec-selbar" id="ec-selbar">Showing: <b>' + esc(path) + '</b>' + (state.sel.unitId ? ' <button type="button" class="ec-btn sm" data-ec-act="open-graph-tab">Graph</button>' : '') + ' <button type="button" class="ec-btn sm" data-ec-act="clear">Clear</button></span>' : '') +
      '</div>' +
      (state.message ? '<div class="ec-msg" id="ec-msg" role="status">' + esc(state.message) + '</div>' : '') +
      (groups.length ? problemsTable(groups) : '<div class="ec-none">' + (state.progress ? 'Checking...' : 'No problem found for this selection.') + '</div>') +
      foldsHtml();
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
    var result = state.result;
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
      '<details class="ec-fold" id="ec-notested"><summary>Not tested yet (' + EquipmentCheck.plural(notTested, 'unit', 'units') + (result.counts.checking ? ', ' + result.counts.checking + ' being checked now' : '') + ')</summary><div class="ec-in">' +
      '<div class="ec-outer"><table class="ec-tbl"><thead><tr><th>What</th><th>How many</th><th>Why it is not tested</th><th>The file that is needed</th></tr></thead><tbody>' +
      (rowsHtml || '<tr><td colspan="4">Every unit was tested.</td></tr>') + '</tbody></table></div></div></details>';
    if (result.gaps.length) {
      html += '<details class="ec-fold" id="ec-gaps"><summary>Samples missing (' + EquipmentCheck.plural(result.gaps.length, 'unit', 'units') + ')</summary><div class="ec-in">' +
        listHtml(result.gaps.map(function (gap) { return whereText(gap.unit) + ': ' + gap.sentence; })) + '</div></details>';
    }
    return html;
  }

  // ---- the Graph tab: the unit, its first problems, and the existing graph ---------------------------------------------------------------------------------------
  function drawGraph() {
    var host = el('ec-graph');
    if (!host || state.tab !== 'graph') return;
    var result = state.result;
    var info = result && state.sel.unitId ? result.status[state.sel.unitId] : null;
    if (!info) {
      host.innerHTML = '<div class="ec-empty">Click a unit in the tree or in the Problems list to see its problems and its graph.</div>';
      return;
    }
    var unit = info.unit;
    var trendKey = state.data.trendKeyOf[unit.id];
    var html = '<div class="ec-gh"><h2>' + esc(unit.name) + '</h2><span>' + esc(unit.type + ' / ' + unit.building + (unit.area ? ' / ' + unit.area : '')) + '</span></div><div class="ec-line">';
    if (!info.rows.length) {
      html += '<div>' + esc(info.status === 'not-tested' ? 'Not tested yet: ' + info.reason : info.status === 'working' ? 'No problem found by the checks that ran.' : 'The checks run now.') + '</div>';
    } else {
      var groups = EquipmentCheck.groupRows(info.rows);
      groups[0].rows.slice(0, 2).forEach(function (row) {
        html += '<div><span class="ec-pill ' + row.level + '">' + EquipmentCheck.LEVEL_TEXT[row.level] + '</span> <b>' + esc(row.problem) + '.</b> ' + esc(row.measured) + '. ' + esc(row.since) + '</div>';
      });
      if (info.rows.length > 2) html += '<div>' + (info.rows.length - 2) + ' more problems of this unit: <button type="button" class="ec-btn sm" data-ec-act="show-problems">Show them on the Problems tab</button></div>';
    }
    html += '</div>';
    html += trendKey
      ? '<p><button type="button" class="ec-btn" id="ec-open-graph" data-ec-act="open-graph" data-ec-key="' + esc(trendKey) + '">Open graph</button></p>'
      : '<p>This unit has no trend file yet, so there is no graph. A WebCTRL trend zip of this unit makes the graph and the checks.</p>';
    host.innerHTML = html;
  }

  // ---- actions --------------------------------------------------------------------------------------------------------------------------------------------------
  function closeMenu() {
    var drop = el('ec-drop');
    if (drop) drop.classList.remove('show');
  }
  function setMessage(text) {
    state.message = text || '';
    drawProblems();
  }
  async function importPointLists(files) {
    if (!files.length || !state.pid) return;
    setMessage('Reading ' + EquipmentCheck.plural(files.length, 'file', 'files') + '...');
    var done = await vcImportFilesFor(state.pid, files);
    state.message = done.line;
    await refresh();
  }
  async function importZips(files) {
    if (!files.length || !state.pid) return;
    setMessage('Reading ' + EquipmentCheck.plural(files.length, 'zip', 'zips') + '...');
    var done = await vcImportTrendZipsFor(state.pid, files);
    state.message = done.line;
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
    var rows = EquipmentCheck.filterRows(result.rows, state.sel, { type: state.type, kind: state.kind });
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
    }
    var fileName = 'equipment-check-' + localISODate() + '.xlsx';
    XLSX.writeFile(workbook, fileName);
    if (typeof showToast === 'function') showToast('Exported ' + fileName, 'success');
  }

  function wire(host) {
    if (state.wired) return;
    state.wired = true;
    host.addEventListener('click', function (event) {
      var target = event.target.closest ? event.target.closest('[data-ec-act],[data-ec-tab],tbody.ec-ug') : null;
      if (!event.target.closest('.ec-menu')) closeMenu();
      if (!target) return;
      if (target.hasAttribute('data-ec-tab')) return setTab(target.getAttribute('data-ec-tab'));
      var act = target.getAttribute('data-ec-act');
      if (!act && target.classList.contains('ec-ug')) {
        // a block of the list: the unit and its Graph tab
        var info = state.result && state.result.status[target.getAttribute('data-ec-unit')];
        if (!info) return;
        setSel({ building: info.unit.building, area: info.unit.area, unitId: info.unit.id }, true);
        return setTab('graph');
      }
      if (act === 'menu') el('ec-drop').classList.toggle('show');
      else if (act === 'clear') setSel({ building: '', area: '', unitId: '' }, true);
      else if (act === 'open-graph-tab') setTab('graph');
      else if (act === 'show-problems') setTab('problems');
      else if (act === 'open-graph') {
        if (typeof btOpenGraphOfUnit === 'function') btOpenGraphOfUnit(target.getAttribute('data-ec-key'));
      } else if (act === 'load-units') loadSharedUnits();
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
        state.sel = { building: '', area: '', unitId: '' };
        state.type = 'All';
        state.kind = 'All';
        state.message = '';
        refresh();
        if (typeof vcLoadFromFolderFor === 'function') vcLoadFromFolderFor(state.pid).then(refresh);
      } else if (target.id === 'ec-bld') setSel({ building: target.value, area: '', unitId: '' }, true);
      else if (target.id === 'ec-type') {
        state.type = target.value;
        drawProblems();
      } else if (target.id === 'ec-kind') {
        state.kind = target.value;
        drawProblems();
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
        if (event.type === 'finished' && pageVisible()) refresh();
      });
    }
    window.addEventListener('dbFullPull', function () {
      if (pageVisible()) refresh();
    });
  }
  function pageVisible() {
    var host = el('equipcheck-host');
    return !!host && host.getClientRects().length > 0;
  }

  /** The page is opened (the sidebar): the saved data is shown at once; the samples and the folder of this PC follow. */
  function openPage() {
    if (!mountShell()) return Promise.resolve();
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
    setSel(Object.assign({ building: '', area: '', unitId: '' }, sel), true);
  };
  root.ecSetTab = setTab;
})(typeof window !== 'undefined' ? window : this);
