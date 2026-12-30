/*
 * The data and the panels of the floor plan of a building. It draws nothing of the floor: the floor lies in the 3D model (building-floor-layer.js). This file holds
 *   - the areas (zones of the WebCTRL floor page, or zones of the building file), the units that serve them, and their measured values of the chosen hour,
 *   - the top bar (What is wrong now, Layers, short legend), the hour line and the side panel: list, zone, trend charts and the WebCTRL page of a unit.
 * No model value and no cost is in this file. Every number is a measured hourly mean from floorplan_data.py.
 *
 * const plan = makeFloorPlan(hostElement, { zones, plan, notes, graphic, pages });
 *   zones: [{ name, polygon }]   plan: floorplan_data.build()   notes: { unit label: text }   graphic: { maps: [webctrl_view.read_view maps] } or null: then the zones of the building are the areas
 *   pages: webctrl_view --units output { pages: { view name: layout } }
 * plan.areas, plan.zoneAtHour(area, hour), plan.hour(), plan.setHour(i), plan.select(area), plan.selectUnit(label), plan.selected(), plan.on(event, handler)   events: 'hour', 'select', 'panel', 'layers'
 * plan.topBar (element for more buttons), plan.colors, plan.stateName
 */
function makeFloorPlan(host, options) {
  const { plan, notes, graphic } = options, svgNs = 'http://www.w3.org/2000/svg', pageLayouts = (options.pages && options.pages.pages) || {};
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const startMs = (([y, m, d, h]) => Date.UTC(y, m - 1, d, h))(plan.start.split(/[-T]/).map(Number));
  const hourDate = i => new Date(startMs + i * 3600e3);
  const clock = i => { const h = hourDate(i).getUTCHours(); return (h % 12 || 12) + (h < 12 ? ' AM' : ' PM'); };
  const dayText = i => { const d = hourDate(i); return dayNames[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + monthNames[d.getUTCMonth()]; };
  const hourText = i => dayText(i) + ', ' + clock(i);
  const make = (tag, attributes, text) => { const e = document.createElement(tag); Object.entries(attributes || {}).forEach(([k, v]) => e.setAttribute(k, v)); if (text != null) e.textContent = text; return e; };
  const svgMake = (tag, attributes, text) => { const e = document.createElementNS(svgNs, tag); Object.entries(attributes || {}).forEach(([k, v]) => e.setAttribute(k, v)); if (text != null) e.textContent = text; return e; };
  const listeners = {}, emit = (name, ...args) => (listeners[name] || []).forEach(f => f(...args));

  // ---------- areas: a zone of the WebCTRL floor page, or a zone of the building file. Each area is served by one or more units.
  const units = plan.units.map(u => Object.assign({ isHandler: false }, u)), handlers = plan.air_handlers.map(u => Object.assign({ isHandler: true }, u));
  const handlerByLabel = Object.fromEntries(handlers.map(h => [h.label, h]));
  const unitPages = plan.unit_pages || {}, pageOf = ref => { const e = unitPages[ref]; return e && pageLayouts[e.view] ? e : null; };
  const firstMap = graphic ? graphic.maps[0] : null;
  const areas = graphic
    ? graphic.maps.flatMap((m, mapIndex) => m.zones.filter(z => mapIndex === 0 || pageOf(z.unit)).map(z => ({ name: z.label.replace(/\s+/g, ' ').trim() || (pageOf(z.unit) ? pageOf(z.unit).label : ''), ref: z.unit, unitList: units.filter(u => u.ref === z.unit), shape: z, map: m, shift: [m.offset[0] - firstMap.offset[0], m.offset[1] - firstMap.offset[1]], symbol: mapIndex > 0 })))
    : options.zones.map((z, i) => ({ name: z.name, ref: null, unitList: units.filter(u => u.zones.includes(i)), shape: z, map: null, shift: [0, 0], symbol: false, zoneIndex: i }));
  const unitsOfArea = areas.map(a => a.unitList);
  units.concat(handlers).forEach(u => { u.areas = areas.map((a, i) => (u.isHandler ? a.unitList.some(x => x.air_handler === u.label) : a.unitList.includes(u)) ? i : -1).filter(i => i >= 0); });
  const titleOf = i => areas[i].unitList.length ? areas[i].unitList[0].room : areas[i].name;
  const value = (series, key, hour) => { const s = series && series[key]; return s && s[hour] != null ? s[hour] : null; };
  const mean = list => { const x = list.filter(v => v != null); return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null; };
  const zoneNow = (areaIndex, hour) => {                                                 // temperature of the units that serve the area against their own set points
    const list = unitsOfArea[areaIndex], temp = mean(list.map(u => value(u.series, 'temp', hour))), heat = mean(list.map(u => value(u.series, 'heat_sp', hour))), cool = mean(list.map(u => value(u.series, 'cool_sp', hour)));
    const out = (heat != null ? heat - temp : 0) / 10, over = (cool != null ? temp - cool : 0) / 10;
    const state = temp == null ? 'none' : heat != null && temp < heat ? (out > plan.limit_f ? 'cold2' : 'cold1') : cool != null && temp > cool ? (over > plan.limit_f ? 'warm2' : 'warm1') : 'inside';
    return { temp: temp == null ? null : temp / 10, heat: heat == null ? null : heat / 10, cool: cool == null ? null : cool / 10, state };
  };
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const prefix = graphic ? '--graphic-' : '--drawn-', colors = Object.fromEntries(['cold2', 'cold1', 'inside', 'warm1', 'warm2', 'none'].map(k => [k, css(prefix + k)])), LIMIT = plan.limit_f;
  const stateName = { cold2: 'Cool: more than ' + LIMIT + ' °F below the heating set point', cold1: 'Cool: below the heating set point', inside: 'Ideal: inside the set points', warm1: 'Warm: above the cooling set point', warm2: 'Warm: more than ' + LIMIT + ' °F above the cooling set point', none: 'No data' };
  const effective = plan.set_points_effective, setPointWord = effective ? 'Effective' : 'Set point';
  const setPointName = (u, key) => { const n = u.set_point_names && u.set_point_names[key === 'heat_sp' ? 'heating_setpoint' : 'cooling_setpoint']; return n ? ' (point ' + n + ')' : ''; };
  const one = v => v == null ? '-' : String(Math.round(v));

  // ---------- page parts: top bar, hour line, side panel
  host.replaceChildren();
  const top = make('div', { class: 'ptop' }), listButton = make('button', { id: 'listButton', 'aria-expanded': 'false' }, 'What is wrong now');
  const layersButton = make('button', { id: 'layersButton', 'aria-expanded': 'false' }, 'Layers'), layersBox = make('div', { class: 'players', hidden: '' });
  const legend = make('button', { class: 'plegend', 'aria-expanded': 'false', 'aria-label': 'Legend. Tap for the rule of the colors' }), legendRule = make('div', { class: 'prule', hidden: '' });
  [[['cold2', 'cold1'], 'Cool'], [['inside'], 'Ideal'], [['warm1', 'warm2'], 'Warm'], [['none'], 'No data']].forEach(([keys, word]) => { const item = make('span'); keys.forEach(k => { const swatch = make('i'); swatch.style.background = colors[k]; item.append(swatch); }); item.append(word); legend.append(item); });
  const rule = make('ul'); Object.keys(colors).forEach(k => { const item = make('li'), swatch = make('i'); swatch.style.background = colors[k]; item.append(swatch, stateName[k]); rule.append(item); });
  legendRule.append(rule, make('p', { class: 'small' }, 'Under the temperature of a zone: the ' + (effective ? 'effective ' : '') + 'heating set point in the heating color, a slash, the ' + (effective ? 'effective ' : '') + 'cooling set point in the cooling color. Measured, not a model value.' + (effective ? '' : ' The panel names the point that is trended.')));
  const heatKey = make('span', { class: 'heatkey' }, 'heating'), coolKey = make('span', { class: 'coolkey' }, 'cooling'); legendRule.lastChild.append(' Heating: ', heatKey, '. Cooling: ', coolKey, '.');
  legend.onclick = () => { legendRule.hidden = !legendRule.hidden; legend.setAttribute('aria-expanded', !legendRule.hidden); };
  layersButton.onclick = () => { layersBox.hidden = !layersBox.hidden; layersButton.setAttribute('aria-expanded', !layersBox.hidden); };
  top.append(listButton, layersButton, legend, layersBox, legendRule);
  const symbolAreas = areas.map((a, i) => [a, i]).filter(([a]) => a.symbol);                                    // the units that the floor page of the backup shows as symbols: ordinary buttons that open the page of the unit
  if (symbolAreas.length) { const row = make('div', { class: 'punits' }); row.append(make('span', null, 'Unit pages:')); symbolAreas.forEach(([a, i]) => { const b = make('button', { class: 'punit' }, a.name); b.onclick = () => chooseArea(i); row.append(b); }); top.append(row); }
  const bar = make('div', { class: 'pbar' }), hourLabel = make('div', { class: 'phour' }), slider = make('input', { type: 'range', min: 0, max: plan.hours - 1, step: 1, 'aria-label': 'Hour of the week' });
  const hourLong = make('span', { class: 'hlong' }), hourShort = make('span', { class: 'hshort' }); hourLabel.append(hourLong, hourShort);
  bar.append(hourLabel, slider);
  const side = make('aside', { class: 'pside', hidden: '', 'aria-label': 'Details' });
  host.append(top, bar, side);

  // ---------- state
  let hour = plan.hours - 1, selectedZone = null, selectedUnit = null, selectedLine = null, panelMode = null, cameFromList = false, pageEntry = null, pageZoom = 1, backTo = null;
  const biggestOfUnit = areas.map((a, i) => !graphic || !a.ref || areas.every((b, j) => j === i || b.ref !== a.ref || b.shape.box[2] * b.shape.box[3] <= a.shape.box[2] * a.shape.box[3]));       // one temperature for each unit

  function paint() {
    hourLong.textContent = 'Measured, not live. Hour starting ' + hourText(hour) + ' (standard time)'; hourShort.textContent = hourText(hour) + ', measured'; slider.value = hour;
    if (panelMode) renderSide(); emit('hour', hour);
  }
  // ---------- numbers and charts of the side panel
  const fmt = {
    temp: v => (v / 10).toFixed(1) + ' °F', cfm: v => v.toLocaleString('en-US') + ' cfm' + (v < 0 ? ', sensor error' : ''), percent: v => v + ' %', amps: v => (v / 10).toFixed(1) + ' A', share: v => v + ' %',
    occupied: v => v >= 1 ? 'Occupied' : v <= 0 ? 'Unoccupied' : 'Occupied part of the hour', count: v => String(v),
  };
  const rowsOf = {
    vav: [['Temperature', 'temp', 'temp'], ['Heating set point', 'heat_sp', 'temp'], ['Cooling set point', 'cool_sp', 'temp'], ['Airflow', 'flow', 'cfm'], ['Airflow set point', 'flow_sp', 'cfm'], ['Damper', 'damper', 'percent'], ['Heating loop (reheat)', 'heating_loop', 'percent'], ['Cooling loop', 'cooling_loop', 'percent'], ['Box discharge air', 'supply_air', 'temp'], ['Occupancy', 'occupied', 'occupied']],
    vrf: [['Temperature', 'temp', 'temp'], ['Heating set point', 'heat_sp', 'temp'], ['Cooling set point', 'cool_sp', 'temp'], ['Unit supply air', 'supply_air', 'temp'], ['Unit return air', 'return_air', 'temp'], ['Cooling loop', 'cooling_loop', 'percent'], ['Heating loop', 'heating_loop', 'percent'], ['Fan command, share of the hour', 'fan_command', 'share'], ['Unit mode', 'unit_mode', 'count']],
    heater: [['Temperature', 'temp', 'temp'], ['Heating set point', 'heat_sp', 'temp'], ['Cooling set point', 'cool_sp', 'temp'], ['Unit supply air', 'supply_air', 'temp'], ['Motor current', 'fan_current', 'amps'], ['Occupancy', 'occupied', 'occupied']],
    handler: [['Supply air', 'supply_air', 'temp'], ['Mixed air', 'mixed_temp', 'temp'], ['Return air', 'return_temp', 'temp'], ['Supply fan motor current', 'fan_current', 'amps'], ['Cooling request count (point aircrqtrend)', 'cool_requests', 'count'], ['Heating request count (point airhrqtrend)', 'heat_requests', 'count']],
  };
  const chartsOf = {
    vav: [{ title: 'Temperature and set points', unit: '°F', scale: .1, lines: [['temp', 'Temperature', 'var(--ink)', ''], ['heat_sp', 'Heating set point', '#2a6fc0', '5 4'], ['cool_sp', 'Cooling set point', '#c2452f', '5 4']] }, { title: 'Airflow and its set point', unit: 'cfm', scale: 1, lines: [['flow', 'Airflow', 'var(--ink)', ''], ['flow_sp', 'Airflow set point', '#7a5cb5', '5 4']] }],
    vrf: [{ title: 'Temperature and set points', unit: '°F', scale: .1, lines: [['temp', 'Temperature', 'var(--ink)', ''], ['heat_sp', 'Heating set point', '#2a6fc0', '5 4'], ['cool_sp', 'Cooling set point', '#c2452f', '5 4']] }],
    heater: [{ title: 'Temperature and set points', unit: '°F', scale: .1, lines: [['temp', 'Temperature', 'var(--ink)', ''], ['heat_sp', 'Heating set point', '#2a6fc0', '5 4'], ['cool_sp', 'Cooling set point', '#c2452f', '5 4']] }],
    handler: [{ title: 'Air temperatures', unit: '°F', scale: .1, lines: [['supply_air', 'Supply air', '#c2452f', ''], ['mixed_temp', 'Mixed air', '#7a5cb5', '5 4'], ['return_temp', 'Return air', 'var(--ink)', '']] }, { title: 'Supply fan motor current', unit: 'A', scale: .1, lines: [['fan_current', 'Current', 'var(--ink)', '']] }],
  };
  const kindOf = u => u.isHandler ? 'handler' : u.kind;

  function chartOf(unit, spec, markedHours) {
    const width = 336, height = 150, left = 40, right = 6, topPad = 8, bottomPad = 22, n = plan.hours, x = i => left + (width - left - right) * i / (n - 1);
    const all = spec.lines.flatMap(([key]) => (unit.series[key] || []).filter(v => v != null)).map(v => v * spec.scale); const svgChart = svgMake('svg', { viewBox: `0 0 ${width} ${height}`, class: 'pchart', role: 'img', 'aria-label': spec.title });
    if (!all.length) { svgChart.append(svgMake('text', { x: left, y: height / 2, class: 'axis' }, 'No data in this week')); return svgChart; }
    let lo = Math.min(...all), hi = Math.max(...all); if (hi - lo < 2) { lo -= 1; hi += 1; } const pad = (hi - lo) * .08; lo -= pad; hi += pad;
    const y = v => topPad + (height - topPad - bottomPad) * (1 - (v - lo) / (hi - lo));
    (markedHours || []).forEach(i => svgChart.append(svgMake('rect', { x: x(i) - (width - left) / n / 2, y: topPad, width: (width - left) / n, height: height - topPad - bottomPad, class: 'marked' })));
    const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000].find(s => (hi - lo) / s <= 5);
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { svgChart.append(svgMake('line', { x1: left, x2: width - right, y1: y(v), y2: y(v), class: 'grid' }), svgMake('text', { x: left - 4, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' }, String(Math.round(v * 100) / 100))); }
    for (let i = 0; i < n; i++) { const d = hourDate(i); if (d.getUTCHours() === 0) { svgChart.append(svgMake('line', { x1: x(i), x2: x(i), y1: topPad, y2: height - bottomPad, class: 'grid day' }), svgMake('text', { x: x(i) + 2, y: height - 6, class: 'axis' }, dayNames[d.getUTCDay()])); } }
    spec.lines.forEach(([key, , color, dash]) => {
      const s = unit.series[key]; if (!s) return; let d = '', pen = false;
      s.forEach((v, i) => { if (v == null) { pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v * spec.scale).toFixed(1); pen = true; });
      svgChart.append(svgMake('path', { d, fill: 'none', stroke: color, 'stroke-width': 1.8, 'stroke-dasharray': dash, 'stroke-linejoin': 'round' }));
    });
    svgChart.append(svgMake('line', { x1: x(hour), x2: x(hour), y1: topPad, y2: height - bottomPad, class: 'now' }));
    svgChart.append(svgMake('rect', { x: left, y: 0, width: width - left - right, height, fill: 'transparent', class: 'hit' }));
    svgChart.addEventListener('pointerdown', e => { const r = svgChart.getBoundingClientRect(), i = Math.round(((e.clientX - r.left) / r.width * width - left) / (width - left - right) * (n - 1)); hour = Math.min(n - 1, Math.max(0, i)); paint(); });
    return svgChart;
  }


  // ---------- side panel
  const closeSide = () => { const hadZone = selectedZone != null; panelMode = null; selectedLine = null; selectedZone = null; selectedUnit = null; pageEntry = null; side.hidden = true; listButton.setAttribute('aria-expanded', 'false'); host.dataset.panel = ''; if (hadZone) emit('select', null); emit('panel', null); };
  const openSide = mode => { panelMode = mode; layersBox.hidden = true; layersButton.setAttribute('aria-expanded', 'false'); side.hidden = false; listButton.setAttribute('aria-expanded', mode === 'list'); host.dataset.panel = mode; renderSide(); emit('panel', mode); };
  const shutButton = label => { const b = make('button', { class: 'shut', 'aria-label': label }, '×'); b.onclick = closeSide; return b; };

  const distinctHours = u => new Set(u.lines.flatMap(l => l.hours)).size;
  function renderList() {
    const trouble = u => new Set(u.lines.filter(l => l.rule !== 'sensor').flatMap(l => l.hours)).size;           // a reading below zero is listed after the trouble of rooms and units
    const items = [...units, ...handlers].filter(u => u.lines.length).sort((a, b) => trouble(b) - trouble(a) || distinctHours(b) - distinctHours(a) || b.lines.length - a.lines.length);
    const head = make('header'); head.append(make('h2', null, 'What is wrong now'), shutButton('Close the list'));
    side.append(head, make('p', { class: 'small soft' }, 'Measured in the 168 hours that end ' + hourText(plan.hours - 1) + ', standard time. A room inside its set points is not listed. No cost is shown: the model has no cost for a single zone.'));
    if (!items.length) side.append(make('p', null, 'No problem was found in this week.'));
    const list = make('ol', { class: 'issues' });
    items.forEach((u, rank) => {
      const li = make('li'), name = make('button', { class: 'issue' }, (rank + 1) + '. ' + u.name); name.onclick = () => chooseUnit(u, null);
      li.append(name); u.lines.forEach(l => { const b = make('button', { class: 'fact' }, l.text); b.onclick = () => chooseUnit(u, l); li.append(b); }); list.append(li);
    });
    side.append(list);
  }
  function chooseUnit(u, line) {
    selectedUnit = u; selectedLine = line; selectedZone = u.areas[0] != null ? u.areas[0] : null; cameFromList = true; if (line && line.hours.length) hour = line.hours[line.hours.length - 1]; openSide('zone'); paint(); emit('select', selectedZone, true);
  }
  const chooseArea = (i, fromElsewhere) => {
    selectedZone = i; selectedUnit = null; selectedLine = null; cameFromList = false; openSide('zone'); emit('select', i, !!fromElsewhere);
    const own = areas[i].symbol && pageOf(areas[i].ref); if (own && own.matched) openPage(own, 'zone');            // the symbol of a unit on the floor page opens the page of the unit
  };

  // ---------- the WebCTRL page of a unit, drawn from the .view of the backup with the measured values of the chosen hour
  const pageValue = (entry, expression) => { const s = entry.series[expression]; return s && s[hour] != null ? s[hour] : null; };
  const pageCondition = (entry, cond) => {                                          // an item that WebCTRL shows only when points are on: shown only when every point has a value in this hour
    if (!cond) return true; if (!cond.ok) return false;
    let rule = cond.rule; for (let k = 0; k < cond.points.length; k++) { const v = pageValue(entry, cond.points[k]); if (v == null) return false; rule = rule.replace(new RegExp('P' + k + '(?!\\d)', 'g'), v >= .5 ? '1' : '0'); }
    if (!/^[01()&|!=\s]+$/.test(rule)) return false;
    return (new Function('return !!(' + rule + ')'))() === cond.branch;
  };
  function pageItem(entry, layout, item) {
    const textStyle = (e, s) => { e.style.fontSize = s.size + 'px'; e.style.color = s.color; if (s.bold) e.style.fontWeight = 700; if (s.italic) e.style.fontStyle = 'italic'; };
    if (item.t === 'image' || item.t === 'sprite') {
      const picture = layout.images[item.key], d = make('div', { class: 'pimg' }); d.style.width = item.w + 'px'; d.style.height = item.h + 'px'; d.style.backgroundImage = 'url(' + picture.src + ')';
      if (item.t === 'sprite') { const columns = Math.max(1, Math.floor(picture.w / item.w)); d.style.backgroundPosition = (-(item.frame % columns) * item.w) + 'px ' + (-Math.floor(item.frame / columns) * item.h) + 'px'; } else d.style.backgroundSize = item.w + 'px ' + item.h + 'px';
      return d;
    }
    if (item.t === 'box') { const d = make('div', { class: 'pnot' }, item.text); d.style.width = item.w + 'px'; d.style.height = item.h + 'px'; return d; }
    if (item.t === 'text') { const e = make('span', null, item.text); textStyle(e, item.s); return e; }
    if (item.t === 'value') {
      const e = make('span', { class: 'pval' }), v = item.kind === 'name' ? null : pageValue(entry, item.expr); textStyle(e, item.s);
      if (item.kind === 'name') e.textContent = !item.expr && item.prop === '.display-name' ? entry.display_name : '-';
      else if (v == null) e.textContent = '-';
      else if (item.kind === 'number') e.textContent = (item.plus && v > 0 ? '+' : '') + (v * item.scale).toFixed(item.digits);
      else { e.textContent = String(Math.round(v * 100) / 100); e.title = 'Measured value of the point. The state texts of this point are not in the backup page, so the number is shown.'; }
      return e;
    }
    if (item.t === 'table') {
      const table = make('div', { class: 'ptable' });
      item.rows.forEach(row => { const r = make('div', { class: 'prow' }); r.style.height = row.h + 'px'; r.style.visibility = pageCondition(entry, row.cond) ? '' : 'hidden';
        row.cells.forEach(cell => { const c = make('div', { class: 'pcell' }); c.style.width = cell.w + 'px'; c.style.textAlign = cell.align; c.style.visibility = pageCondition(entry, cell.cond) ? '' : 'hidden'; cell.items.forEach(i => { const n = pageItem(entry, layout, i); if (n && pageCondition(entry, i.cond)) c.append(n); }); r.append(c); });
        table.append(r); });
      return table;
    }
    return null;
  }
  function renderPage() {
    const entry = pageEntry, layout = pageLayouts[entry.view], head = make('header'), back = make('button', { class: 'back' }, 'Back');
    back.onclick = () => { pageEntry = null; if (backTo === 'list') { cameFromList = true; openSide('list'); } else openSide('zone'); };
    head.append(make('h2', null, entry.label + ', WebCTRL page'), shutButton('Close'));
    side.append(head, back);
    const count = entry.matched + ' of ' + entry.of;
    const how = make('details'), summary = make('summary', null, 'How this page is made'); how.append(summary, make('p', { class: 'small soft' }, 'The page of the backup, drawn from its file, with the measured value of the hour that starts ' + hourText(hour) + ' (standard time). A dash means no trend for that point or no sample in the hour. A trend is matched to a value by the point name of the unit (name_trend, without a type ending such as _ani or _bni). Pictures show their first frame. Items that WebCTRL shows only when a point is on appear only when the trend of the point was on for half of the hour or more. ' + (layout.not_drawn.length ? 'Not drawn: ' + layout.not_drawn.join(', ') + '.' : '')));
    side.append(make('p', { class: 'small soft' }, count + ' values of this page have a trend. Measured hour: ' + hourText(hour) + '.'), how);
    const zoomRow = make('div', { class: 'tabs', role: 'group', 'aria-label': 'Size of the page' });
    [['Fit width', 1], ['Larger', 1.6], ['Largest', 2.6]].forEach(([text, k]) => { const b = make('button', { 'aria-pressed': pageZoom === k }, text); b.onclick = () => { pageZoom = k; renderSide(); }; zoomRow.append(b); });
    const scroller = make('div', { class: 'pscroll' }), inner = make('div', { class: 'upage' }); side.append(zoomRow, scroller); scroller.append(inner);
    const fitWidth = Math.max(200, side.clientWidth - 32), k = fitWidth / layout.size[0] * pageZoom;
    inner.style.width = layout.size[0] + 'px'; inner.style.height = layout.size[1] + 'px'; inner.style.transform = 'scale(' + k + ')'; scroller.style.height = Math.round(layout.size[1] * k) + 'px'; scroller.style.width = Math.round(layout.size[0] * k) + 'px';
    layout.regions.forEach(region => { const d = make('div', { class: 'preg' }); d.style.left = region.x + 'px'; d.style.top = region.y + 'px'; d.style.width = region.w + 'px'; d.style.minHeight = region.h + 'px'; region.items.forEach(i => { const n = pageItem(entry, layout, i); if (n && pageCondition(entry, i.cond)) d.append(n); }); inner.append(d); });
  }
  const openPage = (entry, from) => { pageEntry = entry; backTo = from; openSide('page'); };

  function renderZone() {
    const area = selectedZone != null ? areas[selectedZone] : null, serving = area ? unitsOfArea[selectedZone] : [], tabs = [...serving], seenHandlers = new Set();
    serving.forEach(u => { const h = handlerByLabel[u.air_handler]; if (h && !seenHandlers.has(h.label)) { seenHandlers.add(h.label); tabs.push(h); } });
    if (selectedUnit && selectedUnit.isHandler && !tabs.includes(selectedUnit)) tabs.push(selectedUnit);
    if (!selectedUnit || !tabs.includes(selectedUnit)) selectedUnit = tabs[0] || null;
    const head = make('header'); head.append(make('h2', null, area ? titleOf(selectedZone) : selectedUnit ? selectedUnit.name : ''), shutButton('Close')); side.append(head);
    if (cameFromList) { const back = make('button', { class: 'back' }, 'Back to the list'); back.onclick = () => { cameFromList = false; selectedLine = null; openSide('list'); }; side.append(back); }
    if (area) {
      const now = zoneNow(selectedZone, hour);
      side.append(make('p', { class: 'state' }, now.temp == null ? !serving.length ? 'No WebCTRL unit is matched to this zone.' : 'No temperature in this hour: ' + serving.map(u => u.label + (u.series.temp && u.series.temp.some(x => x != null) ? ' has no sample in this hour' : ' has no trend')).join(', ') + '.' : now.temp.toFixed(1) + ' °F. ' + stateName[now.state] + (now.heat != null && now.cool != null ? ' (' + now.heat.toFixed(1) + ' to ' + now.cool.toFixed(1) + ' °F).' : '.')));
      const ownPage = area.ref && pageOf(area.ref); if (ownPage && !serving.length) side.append(pageButton(ownPage, 'zone'));
      if (area.ref && unitPages[area.ref] && !pageOf(area.ref)) side.append(make('p', { class: 'small soft' }, 'No WebCTRL page link: the page file is missing in the data.'));
    }
    if (selectedZone == null || unitsOfArea[selectedZone].length) side.append(make('p', { class: 'small soft' }, 'Values are the average of the hour that starts at ' + hourText(hour) + ', standard time. A dash means no sample.'));
    if (tabs.length > 1) { const row = make('div', { class: 'tabs', role: 'group', 'aria-label': 'Unit' }); tabs.forEach(u => { const b = make('button', { 'aria-pressed': u === selectedUnit }, u.isHandler ? u.label + ' (air handler)' : u.label); b.onclick = () => { selectedUnit = u; selectedLine = null; renderSide(); }; row.append(b); }); side.append(row); }
    const u = selectedUnit; if (!u) return;
    const unitHead = make('h3'); unitHead.append(u.name); side.append(unitHead);
    const entry = u.ref ? unitPages[u.ref] : null;
    if (entry) side.append(pageButton(entry, cameFromList ? 'list' : 'zone'));
    const note = notes[u.label]; if (note) side.append(make('p', { class: 'note' }, note));
    const table = make('table', { class: 'values' }), kind = kindOf(u);
    rowsOf[kind].forEach(([label, key, kindFmt]) => {
      const v = value(u.series, key, hour), has = u.series[key] && u.series[key].some(x => x != null), tr = make('tr');
      const text = (key === 'heat_sp' || key === 'cool_sp') && !u.isHandler ? (effective ? 'Effective ' + label.toLowerCase() : label + setPointName(u, key)) : label;
      const cell = make('td', { class: v != null && key === 'flow' && v < 0 ? 'bad' : '' }, v == null ? '-' : fmt[kindFmt](v));
      tr.append(make('th', { scope: 'row' }, text), cell, make('td', { class: 'when' }, v == null ? (has ? '' : 'no data this week') : clock(hour))); table.append(tr);
      if (kind === 'vav' && key === 'supply_air') { const h = handlerByLabel[u.air_handler], hv = h ? value(h.series, 'supply_air', hour) : null, hr = make('tr'); hr.append(make('th', { scope: 'row' }, 'Air handler ' + (u.air_handler || '') + ' supply air'), make('td', null, hv == null ? '-' : fmt.temp(hv)), make('td', { class: 'when' }, hv == null ? '' : clock(hour))); table.append(hr);
        const cur = h ? value(h.series, 'fan_current', hour) : null, fr = make('tr'); fr.append(make('th', { scope: 'row' }, 'Air handler ' + (u.air_handler || '') + ' fan motor current'), make('td', null, cur == null ? '-' : fmt.amps(cur)), make('td', { class: 'when' }, cur == null ? '' : clock(hour))); table.append(fr); }
    });
    side.append(table);
    const marked = selectedLine ? selectedLine.hours : [];
    chartsOf[kind].forEach(spec => { const wrapper = make('div', { class: 'chartbox' }); wrapper.append(make('h4', null, spec.title + ', ' + spec.unit + '. The week of 168 hours.')); const key = make('div', { class: 'key' }); spec.lines.forEach(([, label, color, dash]) => { const item = make('span'), swatch = make('i'); swatch.style.background = color; if (dash) swatch.style.opacity = .6; item.append(swatch, label); key.append(item); }); wrapper.append(key, chartOf(u, spec, marked)); side.append(wrapper); });
    if (u.lines.length) { side.append(make('h3', null, 'Lines of this unit')); u.lines.forEach(l => { const b = make('button', { class: 'fact', 'aria-pressed': l === selectedLine }, l.text); b.onclick = () => { selectedLine = l; hour = l.hours[l.hours.length - 1]; paint(); }; side.append(b); }); }
  }
  function pageButton(entry, from) {
    if (!pageLayouts[entry.view] || !entry.matched) return make('p', { class: 'small soft' }, 'No WebCTRL page link for ' + entry.label + '. ' + (entry.reason || 'The page file is missing in the data.'));
    const b = make('button', { class: 'pagelink' }, 'Open the WebCTRL page of ' + entry.label); b.onclick = () => openPage(entry, from); return b;
  }
  function renderSide() { const keep = side.scrollTop; side.replaceChildren(); if (panelMode === 'list') renderList(); else if (panelMode === 'page') renderPage(); else renderZone(); side.scrollTop = keep; }

  listButton.onclick = () => { if (panelMode === 'list') closeSide(); else { selectedZone = null; selectedUnit = null; selectedLine = null; cameFromList = false; pageEntry = null; openSide('list'); emit('select', null); } };
  slider.oninput = () => { hour = +slider.value; paint(); };
  addEventListener('keydown', e => { if (e.key === 'Escape' && panelMode) closeSide(); });
  paint();
  return {
    on(name, handler) { (listeners[name] = listeners[name] || []).push(handler); }, topBar: top, layersBox, host,
    hour: () => hour, setHour(i) { hour = i; paint(); }, select: i => chooseArea(i, true), openList() { listButton.click(); }, close() { closeSide(); },
    selectUnit(label) { const u = units.find(x => x.label === label); if (u && u.areas.length) chooseArea(u.areas[0], true); else if (u) { selectedZone = null; selectedUnit = u; selectedLine = null; cameFromList = false; openSide('zone'); emit('select', null); } },
    selectedArea: () => selectedZone, selectedUnit: () => selectedUnit ? selectedUnit.label : selectedZone != null && unitsOfArea[selectedZone][0] ? unitsOfArea[selectedZone][0].label : null, panel: () => panelMode,
    openPageOf(label) { const e = Object.values(unitPages).find(p => p.label === label); if (e) openPage(e, 'zone'); },
    zoneAtHour: (zone, i) => zoneNow(zone, i), areas, units, handlers, colors, stateName, biggestOfUnit, effective, one, titleOf, clock, hourText,
  };
}
