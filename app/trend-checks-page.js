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

  var DRAW_EVERY_MS = 400;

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
})(typeof window !== 'undefined' ? window : this);
