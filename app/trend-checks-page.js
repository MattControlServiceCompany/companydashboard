// app/trend-checks-page.js
//
// The "Faults and energy" view of the Trend Graphs page. The rules are app/trend-checks.js (TrendChecks, pure); this file only gives them the
// samples of each unit, runs them in small slices (no slice above 50 ms), keeps the results in memory per unit with the version of its samples,
// shows the list and opens the graph of a result. No new stored key and no sync: the results live in memory only.
// It uses the graph state of app/bas-trends.js (_btG, _btTree) and its functions (btGraphLoadUnit, btGraphSetWindow, btGraphBuildCharts, btTreeUnitKeysUnder ...).
// Nothing downloads without a click: the units that are not in this browser are counted and loaded only by the button "Load these units".
(function (root) {
  'use strict';

  var SLICE_BUDGET_MS = 20; // a slice of work ends after this time (one step of a rule is the smallest piece)
  var LOAD_PAUSE_MS = 150; // between two downloads of "Load these units"
  var _btTc = {
    mode: 'graph', // 'graph' | 'faults'
    cache: {}, // unit key -> { version, results, ms }
    peers: {}, // unit key -> { version, summary }
    filter: 'all', // 'all' | 'energy' | 'fault'
    text: '',
    graphRow: null, // the tree row of the graph that the page chose by itself; it comes back with the Graph view
    opened: null, // { key, result } while the graph shows a result
    run: null, // the running analysis
    loading: null, // { done, total } while the button loads units
    maxSliceMs: 0,
    sliceCount: 0,
    steps: 0,
    lastRunMs: 0,
    wired: false,
  };

  function now() {
    return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  }
  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many);
  }

  // ---- which units the list shows: the tree choice (unit, area, building) or all ------------------------------------------------------------
  function selectRow(row) {
    _btTree.sel = row;
    if (_btTree.view) _btTree.view.update(_btTree.units, row ? row.id : '');
  }
  function showAllUnits() {
    selectRow(null);
    start();
  }
  function scopeUnits() {
    if (!_btG || !_btTree || !_btTree.units) return [];
    var keys = null;
    if (_btTree.sel && !_btTc.opened) keys = btTreeUnitKeysUnder(_btTree.sel.id);
    if (_btTree.sel && _btTc.opened && _btTc.scopeKeys) keys = _btTc.scopeKeys;
    var list = _btTree.units;
    if (keys) {
      var wanted = {};
      keys.forEach(function (key) { wanted[key] = true; });
      list = list.filter(function (unit) { return wanted[unit.key]; });
    }
    return list;
  }
  // The data the rules read. The Trend Graphs page reads its own state (_btG, _btTree). Another page (Equipment Check) gives its own with btTcEngine.use:
  // { G: a graph state from btGraphLoadScope, tree: { byKey: { unit key: { parts, program } } } }.
  var _source = null;
  // The Trend Graphs page takes its own data back when it draws (mount). A change of the data stops the run on the old data.
  function useSource(source) {
    if ((source || null) === _source) return;
    _source = source || null;
    _index = null;
    _btTc.run = null;
  }
  function graphState() {
    return _source ? _source.G : _btG;
  }
  function treeState() {
    return _source ? _source.tree : _btTree;
  }
  // ONE index per run: the points with samples by unit key, and the loaded unit keys by building. A run never scans all points for each unit.
  var _index = null;
  function buildIndex() {
    var byUnit = {};
    var byBuilding = {};
    var graph = graphState();
    if (graph)
      graph.points.forEach(function (point) {
        if (point.remote || !point.t || !point.t.length) return;
        (byUnit[point.unitKey] = byUnit[point.unitKey] || []).push(point);
      });
    Object.keys(byUnit).forEach(function (key) {
      var building = buildingOf(key);
      (byBuilding[building] = byBuilding[building] || []).push(key);
    });
    _index = { byUnit: byUnit, byBuilding: byBuilding, outdoor: {} };
    return _index;
  }
  function index() {
    return _index || buildIndex();
  }
  function unitState(key) {
    var graph = graphState();
    if (!graph) return 'missing';
    if (graph.remoteUnits && graph.remoteUnits[key]) return 'remote';
    return index().byUnit[key] ? 'loaded' : 'missing';
  }
  function pointsOf(key) {
    return index().byUnit[key] || [];
  }
  function buildingOf(key) {
    var parts = key.split('|');
    return parts[0] + '|' + parts[1];
  }
  function treeUnit(key) {
    var tree = treeState();
    return tree.byKey && tree.byKey[key];
  }

  // ---- what the rules get ------------------------------------------------------------------------------------------------------------------------
  /** The outdoor air of a building when a unit has no own point: the unit "Outside Air Conditions" first, else the point with the most samples. { t, y, from } or null. */
  function buildingOutdoor(buildingKey) {
    var cached = index().outdoor;
    if (cached[buildingKey] !== undefined) return cached[buildingKey];
    var best = null;
    var bestIsConditions = false;
    (index().byBuilding[buildingKey] || []).forEach(function (unitKey) {
      pointsOf(unitKey).forEach(function (point) {
        if (TrendChecks.roleOf(point.name) !== 'outdoor') return;
        var conditions = /outsi?ide air conditions/i.test(point.unitLabel || '');
        var better = !best || (conditions && !bestIsConditions) || (conditions === bestIsConditions && point.t.length > best.t.length);
        if (better) {
          best = point;
          bestIsConditions = conditions;
        }
      });
    });
    cached[buildingKey] = best ? { t: best.t, y: best.y, gap: best.gap, from: 'the building: ' + best.unitLabel + ', ' + best.name } : null;
    return cached[buildingKey];
  }
  function peerVersion(key) {
    var pts = pointsOf(key);
    var total = 0;
    pts.forEach(function (point) { total += point.t.length; });
    return (graphState().stamps && graphState().stamps[key]) + '|' + pts.length + '|' + total;
  }
  function siblingKeys(key) {
    return (index().byBuilding[buildingOf(key)] || []).filter(function (other) {
      return other !== key && !(graphState().remoteUnits && graphState().remoteUnits[other]);
    });
  }
  function areaParentKeys(key) {
    var self = treeUnit(key);
    if (!self) return [];
    var area = self.parts.join('/');
    return siblingKeys(key).filter(function (other) {
      var unit = treeUnit(other);
      return unit && unit.parts.join('/') === area;
    });
  }
  /** One graph point as the rules read it; gap = how long the graph holds one sample (btGraphGapLimit, the one owner). */
  function ruleInput(point) {
    return { name: point.name, kind: point.kind, t: point.t, y: point.y, gap: point.gap };
  }
  function inputOf(key) {
    var self = treeUnit(key);
    var points = pointsOf(key).map(ruleInput);
    var hasOwnOutdoor = points.some(function (point) { return TrendChecks.roleOf(point.name) === 'outdoor'; });
    var unit = {
      name: self ? self.program : key,
      points: points,
      outdoor: hasOwnOutdoor ? null : buildingOutdoor(buildingOf(key)),
      link: null,
      peers: siblingKeys(key).map(function (other) {
        return _btTc.peers[other] && _btTc.peers[other].summary;
      }).filter(Boolean),
      areaUnits: /\b(mua|make-?up)\b/i.test(self ? self.program : '') ? areaParentKeys(key).filter(function (other) {
        return /hood|exhaust|\bef\b/i.test((treeUnit(other) || {}).program || '');
      }).map(function (other) {
        return { name: treeUnit(other).program, points: pointsOf(other).map(ruleInput) };
      }) : [],
    };
    unit.isBox = TrendChecks.isBoxUnit(unit);
    if (unit.isBox) unit.link = linkOf(key);
    return unit;
  }
  /** The confirmed air handler of a box (btAirLinkOf, as on the graph) and its fan status: { name, fan: { t, y } | null }, or null when it is not known. */
  function linkOf(key) {
    var self = treeUnit(key);
    var box = pointsOf(key)[0];
    if (!self || !box || typeof emLoadMatrix !== 'function') return null;
    var matrix = emLoadMatrix(box.projId);
    var link = btAirLinkOf((matrix && matrix.rows) || [], { links: sget('en_bas_airsource_' + box.projId, null) }, box.unit, [box.bldgName, self.parts[1]]);
    if (!link.known) return null;
    var fan = btGraphAirPlan(graphState().points, box, link.source).fan;
    return { name: link.source, fan: fan ? { t: fan.t, y: fan.y } : null };
  }
  function versionOf(key) {
    var pts = pointsOf(key);
    var total = 0;
    pts.forEach(function (point) { total += point.t.length; });
    var links = sget('en_bas_airsource_' + key.split('|')[0], null); // a new air handler link: the box is judged again
    return (graphState().stamps && graphState().stamps[key]) + '|' + pts.length + '|' + total + '|' + siblingKeys(key).length + '|' + ((links && links.savedAt) || '');
  }

  // ---- the run in small slices -----------------------------------------------------------------------------------------------------------------------
  function results(key) {
    return _btTc.cache[key] ? _btTc.cache[key].results : null;
  }
  function pending(keys) {
    return keys.filter(function (key) {
      return unitState(key) === 'loaded' && !(_btTc.cache[key] && _btTc.cache[key].version === versionOf(key));
    });
  }
  /** Checks the given unit keys in slices and calls onProgress after each slice. Resolves when all are done. A new run replaces a running one. */
  function analyze(keys, onProgress) {
    var token = {};
    _btTc.run = token;
    buildIndex();
    var todo = pending(keys);
    var total = todo.length;
    var done = 0;
    var current = null;
    var phase = 'peers';
    var peerQueue = todo.concat(siblingsToSummarize(todo));
    var unitStart = 0;
    return new Promise(function (resolve) {
      function slice() {
        if (_btTc.run !== token) return resolve(false);
        var started = now();
        while (now() - started < SLICE_BUDGET_MS) {
          if (phase === 'peers') {
            var peerKey = peerQueue.shift();
            if (peerKey === undefined) {
              phase = 'units';
              continue;
            }
            var version = peerVersion(peerKey);
            if (!_btTc.peers[peerKey] || _btTc.peers[peerKey].version !== version) {
              var t0 = now();
              var unit = { name: (treeUnit(peerKey) || {}).program || peerKey, points: pointsOf(peerKey).map(function (point) { return { name: point.name, kind: point.kind, t: point.t, y: point.y }; }) };
              _btTc.peers[peerKey] = { version: version, summary: TrendChecks.peerSummary(unit) };
              record(now() - t0);
            }
            continue;
          }
          if (!current) {
            var key = todo.shift();
            if (key === undefined) return finish();
            if (unitState(key) !== 'loaded') continue;
            var input = inputOf(key);
            current = { key: key, version: versionOf(key), steps: TrendChecks.steps(input), index: 0, state: { ctx: null, results: [] }, ms: 0 };
          }
          var step = current.steps[current.index];
          var s0 = now();
          try {
            step.run(current.state);
          } catch (err) {
            current.state.results.push({ id: 'error', group: 'fault', state: 'check', title: 'Check failed to run', sentence: 'The check "' + step.id + '" stopped with: ' + ((err && err.message) || err), numbers: [], formula: '', hours: 0, periodStart: null, periodEnd: null, showFrom: null, showTo: null, pointNames: [], limitText: '' });
          }
          var took = now() - s0;
          current.ms += took;
          record(took);
          current.index++;
          if (current.index >= current.steps.length) {
            _btTc.cache[current.key] = { version: current.version, results: current.state.results, ms: current.ms };
            current = null;
            done++;
          }
        }
        if (onProgress) onProgress(done, total);
        setTimeout(slice, 0);
      }
      function finish() {
        if (_btTc.run === token) _btTc.run = null;
        if (onProgress) onProgress(done, total);
        resolve(true);
      }
      function record(ms) {
        _btTc.steps++;
        if (ms > _btTc.maxSliceMs) _btTc.maxSliceMs = ms;
      }
      setTimeout(slice, 0);
    });
  }
  function siblingsToSummarize(keys) {
    var seen = {};
    var out = [];
    keys.forEach(function (key) {
      siblingKeys(key).forEach(function (other) {
        if (!seen[other] && keys.indexOf(other) < 0) {
          seen[other] = true;
          out.push(other);
        }
      });
    });
    return out;
  }

  // ---- the numbers of a unit for the tree and the list --------------------------------------------------------------------------------------------
  // A row of the list: an opportunity or a check. A result of the group 'data' (samples missing) is no row, marks no unit and is not counted in "with results".
  function listed(result) {
    return TrendChecks.isListed(result);
  }
  /** The tree mark of a unit: "attention" when the checks found an opportunity or a check. */
  function unitStatus(key) {
    var found = results(key);
    return found && found.some(listed) ? 'attention' : '';
  }
  function areaText(unit) {
    return unit.parts.slice(2).join(' / '); // the tree parts are site, building and the areas; the unit name is its own field
  }
  function periodText(result) {
    if (!result.periodStart || !result.periodEnd) return '';
    var from = new Date(result.periodStart);
    var to = new Date(result.periodEnd);
    var names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return names[from.getMonth()] + ' ' + from.getDate() + (from.getFullYear() === to.getFullYear() ? '' : ', ' + from.getFullYear()) + ' to ' + names[to.getMonth()] + ' ' + to.getDate() + ', ' + to.getFullYear();
  }
  function howMuch(result) {
    var first = result.numbers && result.numbers[0];
    if (!first) return '';
    return first.value + (first.unit ? ' ' + first.unit : '');
  }
  /** A name as html that does not break inside "SS-2" or "VAV-20b". */
  function nameHtml(name) {
    return _escHtml(name).replace(/[^\s-]{1,12}-[^\s-]{1,12}(?=\s|$)/g, '<span class="tc-nb">$&</span>');
  }
  /** The order of the list: opportunities, then checks; in each, starts of equipment last (their hours are run hours of the equipment, not hours of waste). */
  function rankOf(result) {
    return (result.state === 'opportunity' ? 0 : 2) + (result.id === 'short-cycles' || result.id === 'chatter' ? 1 : 0);
  }
  function stateText(state) {
    return state === 'opportunity' ? 'Opportunity' : state === 'check' ? 'Check' : state;
  }

  /** The view model of the list: { rows, nothing, notJudged, checked, withResults, remote, missing, pending }. */
  function viewModel() {
    var units = scopeUnits();
    var model = { rows: [], nothing: [], notJudged: [], dataGaps: [], checked: 0, withResults: 0, remote: [], missing: [], pending: 0, units: units.length };
    units.forEach(function (unit) {
      var state = unitState(unit.key);
      if (state === 'remote') return model.remote.push(unit);
      if (state === 'missing') return model.missing.push(unit);
      var found = results(unit.key);
      if (!found) return model.pending++;
      model.checked++;
      var judging = TrendChecks.classify(found);
      var shown = judging.listed;
      judging.gaps.forEach(function (sentence) {
        model.dataGaps.push({ unit: unit, sentence: sentence });
      });
      if (shown.length) {
        model.withResults++;
        shown.forEach(function (result, index) {
          model.rows.push({ key: unit.key, unit: unit, result: result, index: found.indexOf(result) });
        });
      } else if (judging.judged) model.nothing.push(unit);
      else model.notJudged.push({ unit: unit, why: judging.why });
    });
    // by rank, then by hours (largest first)
    model.rows.sort(function (a, b) {
      return rankOf(a.result) - rankOf(b.result) || (b.result.hours || 0) - (a.result.hours || 0);
    });
    return model;
  }

  // ---- the panel ---------------------------------------------------------------------------------------------------------------------------------------
  var CSS =
    '<style id="tc-style">' +
    '.tc-top{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 12px;margin:4px 20px 0;}.tc-load{display:flex;gap:8px;margin-left:auto;}' +
    '.tc-switch{display:flex;gap:0;}' +
    '.tc-seg{background:var(--s3);border:1px solid var(--border);color:var(--text);padding:6px 14px;font-size:12px;font-family:var(--font);cursor:pointer;}' +
    '.tc-seg:first-child{border-radius:6px 0 0 6px;}.tc-seg:last-child{border-radius:0 6px 6px 0;border-left:none;}' +
    '.tc-seg:hover{background:var(--s4);}' +
    '.tc-seg[aria-pressed=true]{background:var(--accent-dim);border-color:var(--accent);color:var(--text);font-weight:600;}' +
    '.tc-panel{padding:10px 20px 14px;display:flex;flex-direction:column;gap:8px;min-width:0;}.tc-panel-inner{display:flex;flex-direction:column;gap:8px;min-width:0;}' +
    '.tc-switch[hidden],.tc-load [hidden],.tc-panel[hidden],.tc-graph[hidden],.tc-opened[hidden]{display:none;}' +
    '.tc-line{font-size:12px;color:var(--text);display:flex;flex-wrap:wrap;align-items:center;gap:8px;}' +
    '.tc-tools{display:flex;flex-wrap:wrap;align-items:center;gap:6px;}' +
    '.tc-btn{background:var(--s3);border:1px solid var(--border);color:var(--text);padding:5px 10px;border-radius:6px;cursor:pointer;font-size:12px;font-family:var(--font);}' +
    '.tc-btn:hover{background:var(--s4);}.tc-btn:disabled{opacity:.45;cursor:default;}' +
    '.tc-btn[aria-pressed=true]{background:var(--accent-dim);border-color:var(--accent);font-weight:600;}' +
    '.tc-search{background:var(--s3);border:1px solid var(--border);border-radius:6px;color:var(--text);padding:5px 8px;font-size:12px;min-width:220px;font-family:var(--font);}' +
    '.tc-outer{border:1px solid var(--border);border-radius:6px;overflow:hidden;}' +
    '.tc-tbl{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;font-size:12px;color:var(--text);}' +
    '.tc-tbl th,.tc-tbl td{border-right:1px solid var(--border);border-bottom:1px solid var(--border);padding:7px 10px;overflow-wrap:break-word;text-align:left;}' +
    '.tc-tbl th:last-child,.tc-tbl td:last-child{border-right:none;}.tc-tbl tbody tr:last-child td{border-bottom:none;}' +
    '.tc-tbl thead th{background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;border-bottom:1px solid var(--border2);}' +
    '.tc-tbl tbody tr:nth-child(even) td{background:var(--s3);}' +
    '.tc-tbl tbody tr.tc-row{cursor:pointer;}.tc-tbl tbody tr.tc-row:hover td{background:var(--s4);}' +
    '.tc-tbl tbody tr.tc-row:focus{outline:2px solid var(--accent);outline-offset:-2px;}' +
    '.tc-nb{white-space:nowrap;}' +
    '.tc-how{font-variant-numeric:tabular-nums;}.tc-how small{display:block;color:var(--text3);}' +
    '.tc-state{display:inline-block;padding:1px 8px;border-radius:10px;border:1px solid var(--border2);font-size:11px;font-weight:600;}' +
    '.tc-state-opportunity{background:var(--accent-dim);border-color:var(--accent);}.tc-state-check{background:var(--s4);}' +
    '.tc-more{font-size:12px;color:var(--text);}.tc-more summary{cursor:pointer;color:var(--text);}.tc-more div{margin-top:4px;color:var(--text);}' +
    '.tc-empty{padding:18px;text-align:center;color:var(--text3);font-size:13px;}' +
    '.tc-opened{margin:10px 20px 0;background:var(--s2);border:1px solid var(--border);border-radius:8px;padding:10px 14px;font-size:12px;color:var(--text);}' +
    '.tc-opened h3{margin:0 0 4px;font-size:13px;font-weight:600;color:var(--text);}' +
    '.tc-opened p{margin:4px 0;}.tc-opened .tc-formula{color:var(--text2);}.tc-opened .tc-limit{color:var(--text3);}' +
    '</style>';

  function ensureShell() {
    var main = document.getElementById('tgt-main');
    if (!main) return false;
    if (!document.getElementById('tc-switch')) {
      main.innerHTML =
        CSS +
        '<div class="tc-top"><div class="tc-switch" id="tc-switch" role="group" aria-label="View of the Trend Graphs page">' +
        '<button type="button" class="tc-seg" id="tc-seg-graph" data-tc-mode="graph" aria-pressed="true">Graph</button>' +
        '<button type="button" class="tc-seg" id="tc-seg-faults" data-tc-mode="faults" aria-pressed="false">Faults and energy</button></div>' +
        '<div class="tc-load"><span id="tz-button"></span><button class="tg-btn" id="tg-import" type="button" onclick="btOpenImportModal(true)">Import Trend Data</button></div></div>' +
        '<div class="tc-opened" id="tc-opened" hidden></div>' +
        '<div class="tc-panel" id="tc-panel" hidden></div>' +
        '<div class="tc-graph" id="tgc-graph"></div>';
      document.getElementById('tc-switch').addEventListener('click', function (event) {
        var button = event.target.closest ? event.target.closest('[data-tc-mode]') : null;
        if (button) setMode(button.getAttribute('data-tc-mode'));
      });
    }
    return true;
  }
  function graphHost() {
    return document.getElementById('tgc-graph');
  }

  function syncShell() {
    var faults = _btTc.mode === 'faults';
    var panel = document.getElementById('tc-panel');
    var graph = graphHost();
    var opened = document.getElementById('tc-opened');
    if (!panel || !graph) return;
    panel.hidden = !faults;
    graph.hidden = faults;
    if (opened) opened.hidden = faults || !_btTc.opened;
    var segGraph = document.getElementById('tc-seg-graph');
    var segFaults = document.getElementById('tc-seg-faults');
    if (segGraph) segGraph.setAttribute('aria-pressed', faults ? 'false' : 'true');
    if (segFaults) segFaults.setAttribute('aria-pressed', faults ? 'true' : 'false');
  }

  function setMode(mode) {
    if (mode === _btTc.mode) return;
    _btTc.mode = mode;
    if (mode === 'faults') {
      _btTc.opened = null;
      _btTc.scopeKeys = null;
      // the unit that the page opened by itself is no choice of the user: the list starts with all units
      _btTc.graphRow = _btTree && _btTree.sel && _btTree.sel.auto ? _btTree.sel : null;
      if (_btTc.graphRow) selectRow(null);
      syncShell();
      start();
    } else {
      _btTc.run = null;
      if (_btTc.graphRow && !_btTree.sel && !_btTc.opened) selectRow(_btTc.graphRow);
      _btTc.graphRow = null;
      syncShell();
      var host = graphHost();
      if (host) host.hidden = false;
      // the tree row stands for the graph again
      if (!_btTc.opened && _btTree && _btTree.sel && typeof btTreeApply === 'function') btTreeApply();
      else if (_btG && typeof btGraphBuildCharts === 'function') btGraphBuildCharts();
    }
  }

  var DRAW_EVERY_MS = 400;
  function start() {
    render();
    var keys = scopeUnits().map(function (unit) { return unit.key; });
    var lastDraw = now();
    analyze(keys, function (done, total) {
      if (_btTc.mode !== 'faults') return;
      // the list is drawn at most every 400 ms while the run goes on (a click must not hit a row that was just replaced); once at the end below
      if (now() - lastDraw < DRAW_EVERY_MS) return;
      lastDraw = now();
      render(total ? { done: done, total: total } : null);
    }).then(function (finished) {
      if (!finished) return;
      if (typeof btTreeDraw === 'function') btTreeDraw();
      if (_btTc.mode === 'faults') render();
    });
  }

  function matchesFilter(row) {
    if (_btTc.filter !== 'all' && row.result.group !== _btTc.filter) return false;
    var text = _btTc.text.trim().toLowerCase();
    if (!text) return true;
    var hay = [row.unit.parts[1], areaText(row.unit), row.unit.program, row.result.title, row.result.sentence].join(' ').toLowerCase();
    return text.split(/\s+/).every(function (word) { return hay.indexOf(word) >= 0; });
  }

  function render(progress) {
    var panel = document.getElementById('tc-panel');
    if (!panel || _btTc.mode !== 'faults') return;
    if (!_btG || !_btTree.units.length) {
      panel.innerHTML = '<div class="tc-empty">No trend data yet. Load trend data first, then this list shows what is wrong and where energy can be saved.</div>';
      return;
    }
    buildIndex();
    var model = viewModel();
    var rows = model.rows.filter(matchesFilter);
    var load = _btTc.loading;
    var line =
      '<div class="tc-line" id="tc-count">' +
      (_btTree.sel ? '<strong>' + _escHtml(_btTree.sel.label) + ':</strong> ' : '') +
      _escHtml(plural(model.checked, 'unit', 'units') + ' checked, ' + model.withResults + ' with results, ' + (model.remote.length + model.missing.length) + (model.remote.length + model.missing.length === 1 ? ' unit' : ' units') + ' not in this browser') +
      (progress ? ' <span id="tc-progress">Checking ' + progress.done + ' of ' + progress.total + ' units...</span>' : '') +
      (model.remote.length
        ? ' <button type="button" class="tc-btn" id="tc-load"' + (load ? ' disabled' : '') + '>' + (load ? 'Loading ' + load.done + ' of ' + load.total + '...' : 'Load these ' + model.remote.length + (model.remote.length === 1 ? ' unit' : ' units')) + '</button>'
        : '') +
      (_btTree.sel ? ' <button type="button" class="tc-btn" id="tc-all">Show all units</button>' : '') +
      '</div>';
    var tools =
      '<div class="tc-tools" role="group" aria-label="Filter the list">' +
      [['energy', 'Energy'], ['fault', 'Faults'], ['all', 'All']].map(function (item) {
        return '<button type="button" class="tc-btn" data-tc-filter="' + item[0] + '" aria-pressed="' + (_btTc.filter === item[0]) + '">' + item[1] + '</button>';
      }).join('') +
      '<input type="text" class="tc-search" id="tc-search" placeholder="Search building, room, unit or check" aria-label="Search the list" value="' + _escHtml(_btTc.text) + '" /></div>';
    var table =
      '<div class="tc-outer"><table class="tc-tbl" id="tc-table"><thead><tr><th style="width:15%">Building</th><th style="width:14%">Area and room</th><th style="width:19%">Unit</th><th style="width:21%">What</th><th>How much</th><th style="width:112px">State</th></tr></thead><tbody>' +
      (rows.length
        ? rows.map(function (row) {
            var result = row.result;
            return (
              '<tr class="tc-row" tabindex="0" role="button" data-tc-key="' + _escHtml(row.key) + '" data-tc-index="' + row.index + '" title="' + _escHtml(result.sentence) + '">' +
              '<td>' + _escHtml(row.unit.parts[1]) + '</td>' +
              '<td>' + nameHtml(areaText(row.unit) || 'Building level') + '</td>' +
              '<td>' + nameHtml(row.unit.program) + '</td>' +
              '<td><strong>' + _escHtml(result.title) + '</strong></td>' +
              '<td class="tc-how"' + (result.numbers && result.numbers[0] ? ' title="' + _escHtml(result.numbers[0].label) + '"' : '') + '>' + _escHtml(howMuch(result)) + '<small>' + _escHtml(result.numbers && result.numbers[0] ? result.numbers[0].label : '') + '</small><small>' + _escHtml(periodText(result)) + '</small></td>' +
              '<td><span class="tc-state tc-state-' + result.state + '">' + stateText(result.state) + '</span></td></tr>'
            );
          }).join('')
        : '<tr><td colspan="6" class="tc-empty">' + (model.pending || progress ? 'Checking...' : model.rows.length ? 'No result matches the filter.' : 'Nothing to list for these units.') + '</td></tr>') +
      '</tbody></table></div>';
    var nothing = model.nothing.length
      ? '<details class="tc-more" id="tc-nothing"><summary>' + _escHtml(plural(model.nothing.length, 'unit', 'units')) + ': nothing found</summary><div>' + model.nothing.map(function (unit) { return _escHtml(unit.parts[1] + ' > ' + (areaText(unit) ? areaText(unit) + ' > ' : '') + unit.program); }).join('<br />') + '</div></details>'
      : '';
    var missingUnits = model.remote.concat(model.missing);
    var notIn = missingUnits.length
      ? '<details class="tc-more" id="tc-notin"><summary>' + _escHtml(plural(missingUnits.length, 'unit', 'units')) + ' not in this browser</summary><div>' + missingUnits.map(function (unit) { return _escHtml(unit.parts[1] + ' > ' + (areaText(unit) ? areaText(unit) + ' > ' : '') + unit.program) + (_btG.remoteUnits[unit.key] ? ' (shared: Load these units downloads it)' : ' (no samples here or shared)'); }).join('<br />') + '</div></details>'
      : '';
    var notJudged = model.notJudged.length
      ? '<details class="tc-more" id="tc-notjudged"><summary>' + _escHtml(plural(model.notJudged.length, 'unit', 'units')) + ' could not be judged</summary><div>' + model.notJudged.map(function (item) { return _escHtml(item.unit.parts[1] + ' > ' + (areaText(item.unit) ? areaText(item.unit) + ' > ' : '') + item.unit.program + ': ' + item.why); }).join('<br />') + '</div></details>'
      : '';
    var dataGaps = model.dataGaps.length
      ? '<details class="tc-more" id="tc-datagaps"><summary>' + _escHtml(plural(model.dataGaps.length, 'unit', 'units')) + ' with missing samples</summary><div>' + model.dataGaps.map(function (item) { return _escHtml(item.unit.parts[1] + ' > ' + (areaText(item.unit) ? areaText(item.unit) + ' > ' : '') + item.unit.program + ': ' + item.sentence); }).join('<br />') + '</div></details>'
      : '';
    var searchHadFocus = document.activeElement && document.activeElement.id === 'tc-search';
    var caret = searchHadFocus ? document.activeElement.selectionStart : 0;
    var openIds = ['tc-nothing', 'tc-notin', 'tc-notjudged', 'tc-datagaps'].filter(function (id) {
      var el = document.getElementById(id);
      return el && el.open;
    });
    panel.innerHTML = '<div class="tc-panel-inner">' + line + tools + table + nothing + notJudged + dataGaps + notIn + '</div>';
    openIds.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.open = true;
    });
    wirePanel(panel);
    if (searchHadFocus) {
      var search = document.getElementById('tc-search');
      search.focus();
      search.setSelectionRange(caret, caret);
    }
  }

  function wirePanel(panel) {
    panel.querySelectorAll('[data-tc-filter]').forEach(function (button) {
      button.addEventListener('click', function () {
        _btTc.filter = button.getAttribute('data-tc-filter');
        render();
      });
    });
    var search = document.getElementById('tc-search');
    if (search)
      search.addEventListener('input', function () {
        _btTc.text = search.value;
        render();
      });
    var load = document.getElementById('tc-load');
    if (load) load.addEventListener('click', loadUnits);
    var all = document.getElementById('tc-all');
    if (all) all.addEventListener('click', showAllUnits);
    panel.querySelectorAll('tr.tc-row').forEach(function (row) {
      function open() {
        openResult(row.getAttribute('data-tc-key'), Number(row.getAttribute('data-tc-index')));
      }
      row.addEventListener('click', open);
      row.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open();
        }
      });
    });
  }

  /** The button "Load these units": downloads the shared units in scope one after the other (the only download of this view), then checks them. */
  function loadUnits() {
    if (_btTc.loading || !_btG) return;
    var keys = scopeUnits().map(function (unit) { return unit.key; }).filter(function (key) { return _btG.remoteUnits[key]; });
    if (!keys.length) return;
    _btTc.loading = { done: 0, total: keys.length };
    render();
    var chain = Promise.resolve();
    keys.forEach(function (key) {
      chain = chain.then(function () {
        return btGraphLoadUnit(key).then(function () {
          _btTc.loading.done++;
          if (_btTc.mode === 'faults') render();
          return new Promise(function (resolve) { setTimeout(resolve, LOAD_PAUSE_MS); });
        });
      });
    });
    chain.then(function () {
      _btTc.loading = null;
      if (typeof btGraphRefreshPanel === 'function') btGraphRefreshPanel();
      if (_btTc.mode === 'faults') start();
    });
  }

  // ---- a click on a row: the graph with the points and the window of the result -----------------------------------------------------------------
  function openResult(key, index) {
    var found = results(key);
    var result = found && found[index];
    if (!result || !_btG) return;
    var own = pointsOf(key);
    var wanted = {};
    (result.pointNames || []).forEach(function (name) { wanted[name] = true; });
    var chosen = own.filter(function (point) { return wanted[point.name]; });
    if (!chosen.length) chosen = own.slice(0, 6);
    _btTc.scopeKeys = scopeUnits().map(function (unit) { return unit.key; });
    _btTc.opened = { key: key, index: index, result: result };
    _btTc.mode = 'graph';
    syncShell();
    _btG.selected = {};
    chosen.forEach(function (point) { _btG.selected[point.key] = true; });
    _btG.commonScale = false;
    if (_btTree) _btTree.note = null;
    showOpened();
    if (typeof btGraphRefreshPanel === 'function') btGraphRefreshPanel();
    var from = result.showFrom || result.periodStart;
    var to = result.showTo || result.periodEnd;
    if (from && to) {
      _btG.t0 = from;
      _btG.t1 = to;
    }
    btGraphSelectionChanged(!!(from && to));
  }
  function showOpened() {
    var el = document.getElementById('tc-opened');
    if (!el) return;
    var opened = _btTc.opened;
    if (!opened) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    var unit = treeUnit(opened.key);
    var result = opened.result;
    var name = unit ? [unit.parts[1]].concat(unit.parts.slice(2)).join(' / ') + ' / ' + unit.program : opened.key;
    el.hidden = false;
    el.innerHTML =
      '<div style="display:flex;gap:10px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;">' +
      '<div style="min-width:0;flex:1;"><h3>' + _escHtml(name) + ': ' + _escHtml(result.title) + ' <span class="tc-state tc-state-' + result.state + '">' + stateText(result.state) + '</span></h3>' +
      '<p id="tc-opened-sentence">' + _escHtml(result.sentence) + '</p>' +
      '<p class="tc-formula" id="tc-opened-formula">How it is worked out: ' + _escHtml(result.formula) + '</p>' +
      (result.limitText ? '<p class="tc-limit" id="tc-opened-limit">Limit used: ' + _escHtml(result.limitText) + '</p>' : '') + '</div>' +
      '<button type="button" class="tc-btn" id="tc-back">Back to the list</button></div>';
    document.getElementById('tc-back').addEventListener('click', back);
  }
  function back() {
    _btTc.opened = null;
    _btTc.mode = 'faults';
    showOpened();
    syncShell();
    render();
    var panel = document.getElementById('tc-panel');
    var firstRow = panel && panel.querySelector('tr.tc-row');
    if (firstRow) firstRow.focus();
  }

  // ---- hooks used by app/bas-trends.js ---------------------------------------------------------------------------------------------------------------
  /** The page was drawn (btRenderTrendGraphsPage): the shell is there, the view is the one the user chose. */
  function mount() {
    useSource(null);
    ensureShell();
    var hasUnits = !!(_btTree && _btTree.units && _btTree.units.length);
    var sw = document.getElementById('tc-switch');
    // no trend data: the page shows only its own empty message, which has an import button
    if (sw) sw.hidden = !hasUnits;
    var importButton = document.getElementById('tg-import');
    if (importButton) importButton.hidden = !hasUnits;
    if (!hasUnits) _btTc.mode = 'graph';
    syncShell();
    if (_btTc.mode === 'faults') start();
  }
  /** A tree row was chosen while the list shows: the list follows it. Returns true when the view handled the click (no graph is drawn, nothing downloads). */
  function treeChanged() {
    if (_btTc.mode !== 'faults') return false;
    start();
    return true;
  }
  function state() {
    return { mode: _btTc.mode, filter: _btTc.filter, opened: _btTc.opened, maxSliceMs: _btTc.maxSliceMs, steps: _btTc.steps, cached: Object.keys(_btTc.cache).length, cache: _btTc.cache };
  }

  /** The checks of the rules for another page: it gives its data (use), asks for the results of units (analyze, results) and reads their state. */
  root.btTcEngine = {
    use: useSource,
    analyze: analyze,
    results: results,
    pending: pending,
    unitState: unitState,
    pointsOf: function (key) {
      return pointsOf(key);
    },
    listed: listed,
  };
  root.btTcMount = mount;
  root.btTcGraphHost = graphHost;
  root.btTcTreeChanged = treeChanged;
  root.btTcUnitStatus = unitStatus;
  root.btTcState = state;
  root.btTcSetMode = setMode;
  root.btTcAnalyzeAll = function () {
    return analyze(scopeUnits().map(function (unit) { return unit.key; }));
  };
})(typeof window !== 'undefined' ? window : this);
