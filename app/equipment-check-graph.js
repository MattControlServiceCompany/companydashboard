// app/equipment-check-graph.js
//
// The graph of the Graph tab of the "Equipment Check" page: one small chart for each kind of value (temperature, percent, airflow, on/off ...), one under
// the other, on ONE time axis. One scale for each chart; a chart never has two scales. Each line has its own color in the whole tab; its name is in the
// legend of the points and in the hover. The problem period is shaded. There is no program update text or line.
//
// The first half is pure (no DOM): which chart a point belongs to, the scale, the window, the path of a line, the value under the pointer, the CSV.
// The second half (mount) draws one SVG into an element and wires the hover and the zoom. Browser script and CommonJS module.
//
// It decides no check and reads no storage. The points come from btGraphLoadScope (app/bas-trends.js, the one loader of the samples):
//   point = { key, unitKey, unitLabel, name, kind: { id, binary }, t: Float64Array, y: Float64Array, gap, first, last }
// The kind of a point is btGraphKind (app/bas-trends.js); the scale groups are BT_KIND_SCALE (app/bas-trends.js), passed in as `kindScale`.
(function (root) {
  'use strict';

  var isNode = typeof module !== 'undefined' && module.exports;
  var Check = isNode ? require('./equipment-check.js') : root.EquipmentCheck;

  var HOUR = 3600000;
  var DAY = 24 * HOUR;
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var LOOKS = 12; // the 12 line colors of btGraphLineVarsCss (app/bas-trends.js)
  var DASHES = ['', '7 4', '2 3']; // a 13th line and later: the same colors, dashed, then dotted
  var CHART_H = 150;
  var FLAT_H = 44; // a chart whose values do not change
  var LANE_H = 30; // the name of the line above, the bar of the on time below it
  var TOP_H = 16; // the time labels are also at the top, so they are in view when the charts are taller than the screen
  var TITLE_H = 18;
  var GAP_H = 10;
  var MARGIN = { left: 56, right: 12 };
  var AXIS_H = 26;

  // ---- the charts ------------------------------------------------------------------------------------------------------------------------------------
  // The order of the charts, and the text of each. A scale group id is the `id` of BT_KIND_SCALE; a kind that is not there has a chart of its own for each point.
  var CHARTS = [
    { id: 'temperature', title: 'Temperature', unit: '\u00B0F' },
    { id: 'percent', title: 'Percent: position, speed and loop output', unit: '%' },
    { id: 'flow', title: 'Airflow', unit: 'cfm' },
    { id: 'static', title: 'Static pressure', unit: '' },
    { id: 'pressure', title: 'Pressure', unit: '' },
    { id: 'water', title: 'Water temperature', unit: '\u00B0F' },
    { id: 'waterflow', title: 'Water flow', unit: 'gpm' },
    { id: 'humidity', title: 'Humidity', unit: '' },
    { id: 'co2', title: 'CO2', unit: 'ppm' },
    { id: 'power', title: 'Power', unit: '' },
    { id: 'efficiency', title: 'Plant efficiency', unit: '' },
    { id: 'amps', title: 'Amps', unit: '' },
    { id: 'enthalpy', title: 'Enthalpy', unit: '' },
    { id: 'request', title: 'Requests', unit: '' },
  ];
  var CHART_BY_ID = {};
  CHARTS.forEach(function (chart, at) {
    chart.at = at;
    CHART_BY_ID[chart.id] = chart;
  });

  /** The chart of a point: { id, title, unit, lane } . kindScale: BT_KIND_SCALE. A speed or humidity that does not fit 0 to 100 gets a chart of its own kind. */
  function chartOf(point, kindScale) {
    var kind = point.kind || {};
    if (kind.id === 'onoff') return { id: 'onoff', title: 'On and off', unit: '', lane: true, at: 1000 };
    var scale = (kindScale || {})[kind.id];
    var id = scale ? scale.id : 'point:' + point.key;
    if (scale && scale.id === 'percent' && kind.id !== 'percent') {
      var range = rangeOf([point], -Infinity, Infinity);
      if (range && (range.lo < -0.5 || range.hi > 100.5)) id = kind.id;
    }
    var known = CHART_BY_ID[id] || CHART_BY_ID[kind.id];
    if (known) return { id: known.id, title: known.title, unit: known.unit, lane: false, at: known.at };
    return { id: id, title: point.name, unit: '', lane: false, at: 500 };
  }
  /** The charts of the points to draw, in the fixed order: [{ id, title, unit, lane, points }]. The points of a chart keep the order they come in. */
  function planCharts(points, kindScale, perUnit) {
    var byId = {};
    var list = [];
    points.forEach(function (point) {
      var chart = perUnit ? { id: 'unit:' + point.unitKey, title: point.unitLabel || point.unitKey, unit: chartOf(point, kindScale).unit, lane: false, at: 0 } : chartOf(point, kindScale);
      if (!byId[chart.id]) {
        byId[chart.id] = Object.assign(chart, { points: [] });
        list.push(byId[chart.id]);
      }
      byId[chart.id].points.push(point);
    });
    return list
      .map(function (chart, at) { return { chart: chart, at: at }; })
      .sort(function (a, b) { return a.chart.at - b.chart.at || a.at - b.at; })
      .map(function (entry) { return entry.chart; });
  }

  // ---- the look of each line: one color for each point, the same in every chart and every draw -------------------------------------------------------------
  /**
   * The order of the points for the looks: the fixed chart order, then the name. The look is the place of the point in this list, so a point has the
   * same color whatever is drawn (a filter never repaints the others). -> { key: { index, color (1..12), dash } }
   */
  /** The look of the line at a place in the list: one of the 12 colors, then the same colors dashed, then dotted. */
  function lookAt(index) {
    return { index: index, color: (index % LOOKS) + 1, dash: DASHES[Math.floor(index / LOOKS) % DASHES.length] };
  }
  function looksOf(points, kindScale) {
    var order = planCharts(points, kindScale).reduce(function (all, chart) {
      return all.concat(chart.points.slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name), undefined, { numeric: true }); }));
    }, []);
    var looks = {};
    order.forEach(function (point, index) {
      looks[point.key] = lookAt(index);
    });
    return looks;
  }

  // ---- the scale of one chart -----------------------------------------------------------------------------------------------------------------------------
  /** The lowest and highest value of the points inside [t0, t1] (the sample just before t0 counts: its value holds at t0). null = no value. */
  function rangeOf(points, t0, t1) {
    var lo = Infinity;
    var hi = -Infinity;
    points.forEach(function (point) {
      var t = point.t;
      var y = point.y;
      if (!t || !t.length) return;
      var start = Math.max(0, lowerBound(t, t0) - 1);
      for (var i = start; i < t.length && t[i] <= t1; i++) {
        if (y[i] < lo) lo = y[i];
        if (y[i] > hi) hi = y[i];
      }
    });
    return lo <= hi ? { lo: lo, hi: hi } : null;
  }
  /** True when the point has a stored sample inside [from, to] (a value held from an earlier sample does not count: the point was not read in that time). */
  function hasSampleIn(point, from, to) {
    var t = point.t || [];
    var at = lowerBound(t, from);
    return at < t.length && t[at] <= to;
  }
  /** The times a on/off point is on inside [t0, t1]: [{ from, to }]. A sample holds until the next sample; the last sample holds nothing (no later sample proves it). */
  function onSpans(point, t0, t1) {
    var spans = [];
    var t = point.t || [];
    var y = point.y || [];
    for (var i = Math.max(0, lowerBound(t, t0) - 1); i < t.length - 1 && t[i] < t1; i++) {
      if (!(y[i] > 0)) continue;
      var from = Math.max(t[i], t0);
      var to = Math.min(t[i + 1], t1);
      if (to <= from) continue;
      var last = spans[spans.length - 1];
      if (last && last.to >= from) last.to = to;
      else spans.push({ from: from, to: to });
    }
    return spans;
  }
  /** Points of one chart that lie on the same single value in the window (each point has no other value there): [{ value, points }] for 2 points or more. They draw one line on top of each other. */
  function sameValueGroups(points, t0, t1) {
    var byValue = {};
    points.forEach(function (point) {
      var range = rangeOf([point], t0, t1);
      if (!range || range.lo !== range.hi) return;
      var key = String(range.lo);
      (byValue[key] = byValue[key] || { value: range.lo, points: [] }).points.push(point);
    });
    return Object.keys(byValue).map(function (key) { return byValue[key]; }).filter(function (group) { return group.points.length > 1; });
  }
  var WEEK_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function weekdayName(ms) {
    return WEEK_DAYS[new Date(ms).getDay()];
  }
  /** The ticks of the average week: the day names (full words) at midnight and 12:00 PM between. ref: local midnight of a Monday. */
  function weekTicks(ref) {
    var out = [];
    for (var d = 0; d < 7; d++) {
      var day = new Date(ref);
      day.setDate(day.getDate() + d);
      out.push({ t: day.getTime(), label: weekdayName(day.getTime()), major: true });
      var noon = new Date(day.getTime());
      noon.setHours(12);
      out.push({ t: noon.getTime(), label: 'Noon', major: false });
    }
    return out;
  }
  function niceStep(span, count) {
    var raw = span / Math.max(1, count);
    var power = Math.pow(10, Math.floor(Math.log10(raw)));
    var fraction = raw / power;
    var nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
    return nice * power;
  }
  /**
   * ONE scale: { lo, hi, ticks, flat }. A percent chart whose values fit 0 to 100 is 0 to 100. A chart of values that are never below 0 (airflow, percent, power)
   * starts at 0. Values that do not change (hi == lo) make a flat chart with one tick.
   */
  function scaleOf(range, chart) {
    if (!range) return { lo: 0, hi: 1, ticks: [], flat: true, empty: true };
    var lo = range.lo;
    var hi = range.hi;
    if (hi === lo) return { lo: lo - 1, hi: hi + 1, ticks: [lo], flat: true };
    if (chart && chart.id === 'percent' && lo >= -0.5 && hi <= 100.5) {
      lo = 0;
      hi = 100;
    } else if (lo >= 0 && chart && (chart.id === 'flow' || chart.id === 'power' || chart.id === 'percent' || chart.id === 'waterflow')) {
      lo = 0;
    } else {
      var pad = (hi - lo) * 0.06;
      lo -= pad;
      hi += pad;
    }
    var step = niceStep(hi - lo, 4);
    var first = Math.ceil(lo / step) * step;
    var ticks = [];
    for (var v = first; v <= hi + step * 1e-9 && ticks.length < 12; v += step) ticks.push(Math.round(v / step) * step);
    if (chart && chart.id === 'percent' && lo === 0 && hi === 100) return { lo: 0, hi: 100, ticks: [0, 25, 50, 75, 100], flat: false };
    return { lo: Math.min(lo, ticks[0] === undefined ? lo : ticks[0]), hi: Math.max(hi, ticks.length ? ticks[ticks.length - 1] : hi), ticks: ticks, flat: false };
  }

  // ---- values --------------------------------------------------------------------------------------------------------------------------------------------
  function lowerBound(t, x) {
    var lo = 0;
    var hi = t.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (t[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  /** The value of a point at time tt: the last sample at or before tt, when it is not older than the gap limit of the point; null = no value then. */
  function valueAt(point, tt) {
    var t = point.t;
    if (!t || !t.length || tt < t[0]) return null;
    var i = lowerBound(t, tt + 1) - 1; // the last index with t[i] <= tt (times are whole ms)
    if (i < 0) return null;
    if (tt - t[i] > (point.gap || Infinity)) return null; // the value holds only as long as the gap limit
    return point.y[i];
  }
  function formatValue(value, chart) {
    if (value === null || value === undefined || isNaN(value)) return 'no value';
    if (chart && chart.lane) return value ? 'On' : 'Off';
    var text = String(Number(Math.abs(value) >= 1000 ? value.toFixed(0) : value.toFixed(2)));
    return text + (chart && chart.unit ? ' ' + chart.unit : '');
  }

  // ---- the path of a line ------------------------------------------------------------------------------------------------------------------------------
  /**
   * The SVG path of a point inside [t0, t1]. xOf, yOf map time and value to pixels. A hole longer than the gap limit breaks the line. An on/off line is a step.
   * More samples than twice the width: each pixel column keeps its lowest and highest value (no peak is lost). -> '' when no sample is inside.
   */
  function linePath(point, t0, t1, xOf, yOf, step, width) {
    var t = point.t;
    var y = point.y;
    if (!t || !t.length) return '';
    var start = Math.max(0, lowerBound(t, t0) - 1);
    var end = Math.min(t.length, lowerBound(t, t1 + 1) + 1);
    var gap = point.gap || Infinity;
    var dense = end - start > 2 * Math.max(1, width);
    var d = [];
    var pen = false;
    var lastY = 0;
    function put(x, py) {
      if (!pen) d.push('M' + x.toFixed(1) + ' ' + py.toFixed(1));
      else if (step) d.push('L' + x.toFixed(1) + ' ' + lastY.toFixed(1) + 'L' + x.toFixed(1) + ' ' + py.toFixed(1));
      else d.push('L' + x.toFixed(1) + ' ' + py.toFixed(1));
      pen = true;
      lastY = py;
    }
    var column = null; // { px, lo, hi, loAt, hiAt }
    function flush() {
      if (!column) return;
      var first = column.loAt < column.hiAt ? [column.lo, column.hi] : [column.hi, column.lo];
      var xs = column.px + 0.5;
      put(xs, yOf(first[0]));
      if (first[1] !== first[0]) put(xs, yOf(first[1]));
      column = null;
    }
    for (var i = start; i < end; i++) {
      if (i > start && t[i] - t[i - 1] > gap) {
        flush();
        if (step && pen) d.push('L' + xOf(Math.min(t[i - 1] + gap, t1)).toFixed(1) + ' ' + lastY.toFixed(1)); // the held value ends where the hole starts
        pen = false;
      }
      if (dense) {
        var px = Math.floor(xOf(t[i]));
        if (column && column.px !== px) flush();
        if (!column) column = { px: px, lo: y[i], hi: y[i], loAt: i, hiAt: i };
        else {
          if (y[i] < column.lo) { column.lo = y[i]; column.loAt = i; }
          if (y[i] > column.hi) { column.hi = y[i]; column.hiAt = i; }
        }
      } else put(xOf(t[i]), yOf(y[i]));
    }
    flush();
    if (step && pen && end > 0 && t[end - 1] <= t1) d.push('L' + xOf(Math.min(t1, t[end - 1] + gap)).toFixed(1) + ' ' + lastY.toFixed(1));
    return d.join('');
  }

  // ---- the window -----------------------------------------------------------------------------------------------------------------------------------------
  function extentOf(points) {
    var first = Infinity;
    var last = -Infinity;
    points.forEach(function (point) {
      if (!point.t || !point.t.length) return;
      if (point.first < first) first = point.first;
      if (point.last > last) last = point.last;
    });
    return first <= last ? { first: first, last: last } : null;
  }
  /** Keep the window inside the data and at least one minute wide. -> { t0, t1 } */
  function clampWindow(t0, t1, ext) {
    var width = Math.max(60000, t1 - t0);
    if (width >= ext.last - ext.first) return { t0: ext.first, t1: ext.last > ext.first ? ext.last : ext.first + 60000 };
    if (t0 < ext.first) return { t0: ext.first, t1: ext.first + width };
    if (t1 > ext.last) return { t0: ext.last - width, t1: ext.last };
    return { t0: t0, t1: t1 };
  }
  /** The periods of the problems of a unit that last longer than one reading: [{ from, to }] (a one reading problem of the point list is no period). */
  function problemSpans(rows) {
    var spans = (rows || [])
      .filter(function (row) { return row.from > 0 && row.to > row.from; })
      .map(function (row) { return { from: row.from, to: row.to }; })
      .sort(function (a, b) { return a.from - b.from; });
    return spans.reduce(function (merged, span) { // periods that overlap are one period (the shading is drawn once)
      var last = merged[merged.length - 1];
      if (last && span.from <= last.to) last.to = Math.max(last.to, span.to);
      else merged.push(span);
      return merged;
    }, []);
  }
  /** The first window: the problem period with a margin when the unit has one, else the last 7 days up to the last sample. */
  function defaultWindow(ext, spans) {
    if (!ext) return null;
    if (spans.length) {
      var from = Math.min.apply(null, spans.map(function (span) { return span.from; }));
      var to = Math.max.apply(null, spans.map(function (span) { return span.to; }));
      var pad = Math.max(2 * HOUR, (to - from) * 0.15);
      return clampWindow(from - pad, to + pad, ext);
    }
    return clampWindow(ext.last - 7 * DAY, ext.last, ext);
  }
  function presetWindow(preset, ext, spans) {
    if (preset.id === 'problem') return defaultWindow(ext, spans);
    var width = preset.ms === Infinity ? ext.last - ext.first : preset.ms;
    return clampWindow(ext.last - width, ext.last, ext);
  }
  function zoomWindow(win, ext, factor) {
    var centre = win.t0 + (win.t1 - win.t0) / 2;
    var half = ((win.t1 - win.t0) * factor) / 2;
    return clampWindow(centre - half, centre + half, ext);
  }
  function panWindow(win, ext, direction) {
    var width = win.t1 - win.t0;
    return clampWindow(win.t0 + direction * width, win.t1 + direction * width, ext);
  }
  /** The one line about the problem period when the window does not hold all of it ('' = the whole period is in the window, or the unit has none). */
  function windowNote(win, spans, now) {
    if (!win || !spans.length) return '';
    var from = Math.min.apply(null, spans.map(function (span) { return span.from; }));
    var to = Math.max.apply(null, spans.map(function (span) { return span.to; }));
    if (win.t0 <= from && to <= win.t1) return '';
    var period = Check.periodText(from, to, now).text;
    if (to < win.t0 || from > win.t1) return 'The problem period is outside this window: ' + period + '.';
    return 'This window shows only part of the problem period: ' + period + '.';
  }
  /** "Dec 20, 11:50 AM to Dec 22, 11:50 AM": the window, the year on both ends when the years differ. */
  function windowText(win, now) {
    return Check.periodText(win.t0, win.t1, now).text.replace(/ \([^)]*\)$/, '');
  }

  // ---- the CSV of the drawn points ---------------------------------------------------------------------------------------------------------------------------
  function csvCell(value) {
    var text = String(value === null || value === undefined ? '' : value);
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }
  function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
  }
  function stamp(ms) {
    var d = new Date(ms);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }
  /** "Dec 15, 9:55 PM to Dec 22, 5:50 PM": the time the values of these points cover (the year on both ends when the years differ). */
  function valuesText(points, now) {
    var ext = extentOf(points);
    return ext ? Check.periodText(ext.first, ext.last, now).text.replace(/ \([^)]*\)$/, '') : 'no time';
  }
  /** One row for each sample time inside the window (local time of this computer), one column for each point; an empty cell = that point has no sample at that time. */
  function csvText(points, t0, t1) {
    var times = {};
    points.forEach(function (point) {
      var t = point.t;
      for (var i = lowerBound(t, t0); i < t.length && t[i] <= t1; i++) times[t[i]] = true;
    });
    var order = Object.keys(times).map(Number).sort(function (a, b) { return a - b; });
    var cursor = points.map(function () { return 0; });
    var lines = [['Time'].concat(points.map(function (point) { return (point.unitLabel ? point.unitLabel + ' ' : '') + point.name; })).map(csvCell).join(',')];
    order.forEach(function (when) {
      var cells = [stamp(when)];
      points.forEach(function (point, pi) {
        var t = point.t;
        while (cursor[pi] < t.length && t[cursor[pi]] < when) cursor[pi]++;
        cells.push(cursor[pi] < t.length && t[cursor[pi]] === when ? point.y[cursor[pi]] : '');
      });
      lines.push(cells.map(csvCell).join(','));
    });
    return lines.join('\r\n') + '\r\n';
  }

  // ---- the layout: heights of the charts ----------------------------------------------------------------------------------------------------------------
  /** The charts of the drawn points with their scale and height for a window: [{ chart, points, scale, height, top }] and the total height without the time axis. */
  function layoutOf(points, win, kindScale, perUnit) {
    var top = 0;
    var charts = planCharts(points, kindScale, perUnit).map(function (chart) {
      var scale = chart.lane ? { lo: 0, hi: 1, ticks: [], flat: false } : scaleOf(rangeOf(chart.points, win.t0, win.t1), chart);
      var height = chart.lane ? TITLE_H + chart.points.length * LANE_H : TITLE_H + (scale.flat ? FLAT_H : CHART_H);
      var one = { chart: chart, points: chart.points, scale: scale, height: height, top: top };
      top += height + GAP_H;
      return one;
    });
    return { charts: charts, height: top };
  }

  // ---- the DOM: one SVG -------------------------------------------------------------------------------------------------------------------------------
  function svg(name, attrs, text) {
    var node = document.createElementNS(SVG_NS, name);
    Object.keys(attrs || {}).forEach(function (key) { node.setAttribute(key, attrs[key]); });
    if (text !== undefined) node.textContent = text;
    return node;
  }
  /** The color variable of look number 1 to 12 (btGraphLineVarsCss in app/bas-trends.js): 1 to 3 are the series colors, 4 to 12 the lane colors. */
  function lineVar(color) {
    return color <= 3 ? 'var(--tg-series-' + color + ')' : 'var(--tg-lane-' + color + ')';
  }
  function lookStyle(look) {
    return lineVar(look.color);
  }
  /**
   * Draws the charts of `points` for the window into `host` (the old content is replaced) and wires the hover and the zoom by drag.
   * opts: { points, win, spans (problem periods), looks, kindScale, now, onWindow(win) (the user zoomed by drag) }
   * -> { width, charts: n }
   */
  function draw(host, opts) {
    var width = Math.max(320, host.clientWidth || 800);
    var layout = layoutOf(opts.points, opts.win, opts.kindScale, opts.perUnit);
    var plotW = width - MARGIN.left - MARGIN.right;
    var total = layout.height + AXIS_H + TOP_H;
    var win = opts.win;
    function xOf(tt) { return MARGIN.left + ((tt - win.t0) / (win.t1 - win.t0)) * plotW; }
    function timeAt(x) { return win.t0 + ((x - MARGIN.left) / plotW) * (win.t1 - win.t0); }
    var root = svg('svg', { width: width, height: total, viewBox: '0 0 ' + width + ' ' + total, class: 'ecg-svg', role: 'img', 'aria-label': 'Graph of the selected unit' });
    var body = svg('g', { transform: 'translate(0,' + TOP_H + ')', class: 'ecg-body' });
    root.appendChild(body);
    var weekly = !!opts.weekly; // the average week: the x axis is Monday to Sunday, not dates
    var ticks = weekly ? weekTicks(win.t0) : typeof btGraphTimeTicks === 'function' ? btGraphTimeTicks(win.t0, win.t1, Math.max(3, Math.floor(plotW / 110))) : [];
    layout.charts.forEach(function (one) {
      var chart = one.chart;
      var inner0 = one.top + TITLE_H;
      var innerH = one.height - TITLE_H;
      var group = svg('g', { class: 'ecg-chart', 'data-chart': chart.id });
      group.appendChild(svg('rect', { x: MARGIN.left, y: inner0, width: plotW, height: innerH, class: 'ecg-plot' }));
      var clipId = 'ecg-clip-' + chart.id.replace(/[^a-z0-9]+/gi, '-') + '-' + layout.charts.indexOf(one);
      var clip = svg('clipPath', { id: clipId });
      clip.appendChild(svg('rect', { x: MARGIN.left, y: inner0, width: plotW, height: innerH }));
      group.appendChild(clip);
      var linesIn = svg('g', { 'clip-path': 'url(#' + clipId + ')' }); // the sample before the window starts left of the plot: it is cut at the plot edge
      group.appendChild(svg('text', { x: MARGIN.left, y: one.top + 12, class: 'ecg-title' }, chart.title + (chart.unit ? ' (' + chart.unit + ')' : '')));
      if (!chart.lane) {
        sameValueGroups(one.points, win.t0, win.t1).forEach(function (same, at) {
          var room = Math.max(20, Math.floor((plotW - 260) / 6.5)); // the characters that fit right of the title
          var names = same.points.map(function (point) { return point.name; }).join(', ');
          var text = same.points.length + ' points are at the same value, ' + formatValue(same.value, chart) + ': ' + names;
          group.appendChild(svg('text', { x: MARGIN.left + plotW, y: one.top + 12 + at * 12, class: 'ecg-same', 'text-anchor': 'end' }, text.length > room ? text.slice(0, room - 3) + '...' : text));
        });
      }
      ticks.forEach(function (tick) {
        group.appendChild(svg('line', { x1: xOf(tick.t), x2: xOf(tick.t), y1: inner0, y2: inner0 + innerH, class: 'ecg-grid' }));
      });
      (opts.shade || []).forEach(function (span) {
        var a = Math.max(win.t0, span.from);
        var b = Math.min(win.t1, span.to);
        if (!chart.lane && b > a) group.appendChild(svg('rect', { x: xOf(a), y: inner0, width: Math.max(1, xOf(b) - xOf(a)), height: innerH, class: 'ecg-airoff' }));
      });
      (opts.spans || []).forEach(function (span) {
        var a = Math.max(win.t0, span.from);
        var b = Math.min(win.t1, span.to);
        if (b > a) group.appendChild(svg('rect', { x: xOf(a), y: inner0, width: Math.max(1, xOf(b) - xOf(a)), height: innerH, class: 'ecg-problem' }));
      });
      var yOf;
      if (chart.lane) {
        one.points.forEach(function (point, lane) {
          var laneTop = inner0 + lane * LANE_H;
          var look = opts.looks[point.key];
          group.appendChild(svg('text', { x: MARGIN.left, y: laneTop + 11, class: 'ecg-lanename' }, (opts.showUnit && point.unitLabel ? point.unitLabel + ' - ' : '') + point.name));
          group.appendChild(svg('rect', { x: MARGIN.left, y: laneTop + 15, width: plotW, height: 11, class: 'ecg-track' }));
          // the on time is a filled bar; the rest of the track is off
          var laneG = svg('g', { class: 'ecg-lane', 'data-key': point.key, stroke: lookStyle(look), 'stroke-dasharray': look.dash });
          onSpans(point, win.t0, win.t1).forEach(function (span) {
            laneG.appendChild(svg('rect', { x: xOf(span.from), y: laneTop + 15, width: Math.max(1, xOf(span.to) - xOf(span.from)), height: 11, class: 'ecg-on', stroke: 'none', fill: lookStyle(look) }));
          });
          linesIn.appendChild(laneG);
        });
      } else {
        var scale = one.scale;
        if (scale.empty) group.appendChild(svg('text', { x: MARGIN.left + 8, y: inner0 + innerH / 2 + 4, class: 'ecg-tick' }, 'No values in this window. Its values are from ' + valuesText(one.points, opts.now)));
        yOf = function (v) { return inner0 + innerH - 4 - ((v - scale.lo) / (scale.hi - scale.lo)) * (innerH - 8); };
        scale.ticks.forEach(function (value) {
          var y = yOf(value);
          group.appendChild(svg('line', { x1: MARGIN.left, x2: MARGIN.left + plotW, y1: y, y2: y, class: 'ecg-grid' }));
          group.appendChild(svg('text', { x: MARGIN.left - 6, y: y + 4, class: 'ecg-tick', 'text-anchor': 'end' }, formatValue(value)));
        });
        one.points.forEach(function (point) {
          if (scale.empty) return;
          var look = opts.looks[point.key];
          var d = linePath(point, win.t0, win.t1, xOf, yOf, false, plotW);
          if (d) linesIn.appendChild(svg('path', { d: d, class: 'ecg-line', 'data-key': point.key, stroke: lookStyle(look), 'stroke-dasharray': look.dash }));
        });
      }
      group.appendChild(linesIn);
      body.appendChild(group);
    });
    var axisTop = layout.height;
    ticks.forEach(function (tick) {
      body.appendChild(svg('text', { x: xOf(tick.t), y: axisTop + 16, class: 'ecg-tick', 'text-anchor': 'middle' }, tick.label));
      root.appendChild(svg('text', { x: xOf(tick.t), y: 11, class: 'ecg-tick ecg-toptick', 'text-anchor': 'middle' }, tick.label));
    });
    var cross = svg('line', { y1: 0, y2: layout.height, class: 'ecg-cross', visibility: 'hidden' });
    var selection = svg('rect', { y: 0, height: layout.height, class: 'ecg-selbox', visibility: 'hidden' });
    body.appendChild(selection);
    body.appendChild(cross);
    host.innerHTML = '';
    host.appendChild(root);
    var tip = document.createElement('div');
    tip.className = 'ecg-tip';
    tip.hidden = true;
    host.appendChild(tip);

    function tipHtml(tt) {
      var html = '<div class="ecg-tip-time"><b>' + (weekly ? weekdayName(tt) + ', ' + Check.clockText(tt).split(', ').pop() : Check.clockText(tt, new Date(tt).getFullYear() !== new Date(opts.now || Date.now()).getFullYear())) + '</b></div>';
      layout.charts.forEach(function (one) {
        one.points.forEach(function (point) {
          var look = opts.looks[point.key];
          html += '<div class="ecg-tip-row"><svg width="16" height="8" aria-hidden="true"><line x1="1" y1="4" x2="15" y2="4" stroke="' + lookStyle(look) + '" stroke-width="2.5"' + (look.dash ? ' stroke-dasharray="' + look.dash + '"' : '') + '/></svg>' +
            '<span class="ecg-tip-name">' + _escHtml((opts.showUnit && point.unitLabel ? point.unitLabel + ' - ' : '') + point.name) + '</span><span class="ecg-tip-val">' + _escHtml(formatValue(valueAt(point, tt), one.chart)) + '</span></div>';
        });
      });
      return html;
    }
    function localX(event) {
      var box = root.getBoundingClientRect();
      return event.clientX - box.left;
    }
    var dragFrom = null;
    root.addEventListener('pointermove', function (event) {
      var x = localX(event);
      if (x < MARGIN.left || x > MARGIN.left + plotW) {
        cross.setAttribute('visibility', 'hidden');
        tip.hidden = true;
        return;
      }
      cross.setAttribute('x1', x);
      cross.setAttribute('x2', x);
      cross.setAttribute('visibility', 'visible');
      if (dragFrom !== null) {
        selection.setAttribute('x', Math.min(dragFrom, x));
        selection.setAttribute('width', Math.abs(x - dragFrom));
        selection.setAttribute('visibility', 'visible');
      }
      tip.innerHTML = tipHtml(timeAt(x));
      tip.hidden = false;
      var left = x + 14;
      if (left + tip.offsetWidth > width) left = x - 14 - tip.offsetWidth;
      tip.style.left = Math.max(0, left) + 'px';
      tip.style.top = Math.max(0, event.clientY - root.getBoundingClientRect().top - tip.offsetHeight / 2) + 'px';
    });
    root.addEventListener('pointerleave', function () {
      cross.setAttribute('visibility', 'hidden');
      tip.hidden = true;
    });
    root.addEventListener('pointerdown', function (event) {
      var x = localX(event);
      if (x >= MARGIN.left && x <= MARGIN.left + plotW) dragFrom = x;
    });
    root.addEventListener('pointerup', function (event) {
      var x = localX(event);
      selection.setAttribute('visibility', 'hidden');
      if (dragFrom !== null && Math.abs(x - dragFrom) > 8 && opts.onWindow && !weekly) {
        var a = timeAt(Math.min(x, dragFrom));
        var b = timeAt(Math.max(x, dragFrom));
        dragFrom = null;
        opts.onWindow({ t0: a, t1: b });
        return;
      }
      dragFrom = null;
    });
    return { width: width, charts: layout.charts.length };
  }

  var api = {
    CHARTS: CHARTS,
    chartOf: chartOf,
    planCharts: planCharts,
    looksOf: looksOf,
    lookAt: lookAt,
    lineVar: lineVar,
    rangeOf: rangeOf,
    onSpans: onSpans,
    hasSampleIn: hasSampleIn,
    weekTicks: weekTicks,
    sameValueGroups: sameValueGroups,
    scaleOf: scaleOf,
    valueAt: valueAt,
    formatValue: formatValue,
    linePath: linePath,
    extentOf: extentOf,
    clampWindow: clampWindow,
    problemSpans: problemSpans,
    defaultWindow: defaultWindow,
    presetWindow: presetWindow,
    zoomWindow: zoomWindow,
    panWindow: panWindow,
    windowNote: windowNote,
    windowText: windowText,
    csvText: csvText,
    layoutOf: layoutOf,
    draw: draw,
    lowerBound: lowerBound,
  };
  if (isNode) module.exports = api;
  else root.EquipmentCheckGraph = api;
})(typeof window !== 'undefined' ? window : this);
