/*
 * The floor plan as a layer of the 3D model. The WebCTRL floor page of the backup (its picture, its zone colors, its walls) lies on the floor of the building, or, when the
 * building has no such page, the zones of the building file are filled. Each zone is colored by its measured temperature against its set points (building-floorplan.js),
 * and carries its name, the temperature and the heating and cooling set point of the hour where the text fits. A click on a zone chooses it; the mouse over a zone shows its values.
 * The layer adds its own group to the scene of the viewer; the viewer files are not changed.
 *
 * const layer = makeFloorLayer(viewer, floorPlan, { stage, walls, graphic, fit, zones });
 *   viewer: makeBuildingViewer() (uses viewer.layers.floor.group.parent, viewer.camera, viewer.orbit, viewer.redraw, viewer.view)
 *   floorPlan: makeFloorPlan()   walls: scene.architecture.walls (the viewer centers the building on them)   graphic: { maps }  fit: floorplan_data.fit_graphic()  zones: zones of the building file
 * layer.setVisible(on), layer.refresh(), layer.focus(area), layer.cameraTop(), layer.cameraOutside(), layer.areaAtClient(x, y), layer.areaAtFeet(east, north), layer.visible
 */
function makeFloorLayer(viewer, floorPlan, options) {
  const T = THREE, { stage, graphic, fit } = options, areas = floorPlan.areas, colors = floorPlan.colors, one = floorPlan.one;
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const heatColor = css('--heat'), coolColor = css('--cool'), pickColor = css('--pick');
  const make = (tag, className, text) => { const e = document.createElement(tag); if (className) e.className = className; if (text != null) e.textContent = text; return e; };
  const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  // ---------- the place of the building: the viewer centers it on its walls
  const wallPoints = options.walls.flatMap(w => [w.from, w.to]);
  const middle = [0, 1].map(k => (Math.min(...wallPoints.map(p => p[k])) + Math.max(...wallPoints.map(p => p[k]))) / 2);
  const world = (x, y, up) => new T.Vector3(x - middle[0], up, middle[1] - y);

  // ---------- picture or plan -> feet
  const useGraphic = !!(graphic && fit), shifts = areas.map(a => a.shift);
  const toFeet = (px, py) => { const c = Math.cos(fit.turn_rad), s = Math.sin(fit.turn_rad), k = fit.scale_ft_per_px, X = px, Y = -py; return [k * (c * X - s * Y) + fit.shift_ft[0], k * (s * X + c * Y) + fit.shift_ft[1]]; };
  const toPicture = (x, y) => { const c = Math.cos(fit.turn_rad), s = Math.sin(fit.turn_rad), k = fit.scale_ft_per_px, dx = (x - fit.shift_ft[0]) / k, dy = (y - fit.shift_ft[1]) / k; return [c * dx + s * dy, -(-s * dx + c * dy)]; };
  const outlineFeet = areas.map(a => useGraphic ? a.shape.outline.map(p => toFeet(p[0] + a.shift[0], p[1] + a.shift[1])) : a.shape.polygon);

  // ---------- canvases: base (the pictures of the backup), zones (colors)
  let box, scale = 1, canvases;
  if (useGraphic) {
    const rects = graphic.maps.slice(0, 1).map(m => { const s = [m.offset[0] - graphic.maps[0].offset[0], m.offset[1] - graphic.maps[0].offset[1]]; const label = m.zones.map(z => z.label_box ? [s[0] + z.label_box[0], s[1] + z.label_box[1], z.label_box[2], z.label_box[3]] : null).filter(Boolean); return [[s[0], s[1], m.size[0], m.size[1]], ...label]; }).flat();
    box = { x0: Math.min(...rects.map(r => r[0])) - 2, y0: Math.min(...rects.map(r => r[1])) - 2, x1: Math.max(...rects.map(r => r[0] + r[2])) + 2, y1: Math.max(...rects.map(r => r[1] + r[3])) + 2 };
  } else {
    const points = options.zones.flatMap(z => z.polygon); scale = 3;
    box = { x0: Math.min(...points.map(p => p[0])) - 2, x1: Math.max(...points.map(p => p[0])) + 2, y0: Math.min(...points.map(p => -p[1])) - 2, y1: Math.max(...points.map(p => -p[1])) + 2 };   // y down
  }
  const width = Math.ceil((box.x1 - box.x0) * scale), height = Math.ceil((box.y1 - box.y0) * scale);
  canvases = { base: canvasOf(width, height), zones: canvasOf(width, height) };
  const pen = Object.fromEntries(Object.entries(canvases).map(([k, c]) => [k, c.getContext('2d')]));
  const canvasPoint = (px, py) => [(px - box.x0) * scale, (py - box.y0) * scale];                       // picture (or plan, y down) -> canvas

  // masks of the zones of the picture: alpha from the black and white picture; one id picture for the click
  const idPicture = new Uint16Array(width * height), tinted = new Map(), maskCanvases = [];
  const loadImage = src => new Promise(resolve => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => resolve(null); i.src = src; });
  const clearBlack = () => {                                                                                // the black of the picture is no part of the building: only the lines and the writing stay, the rest is clear
    const data = pen.base.getImageData(0, 0, width, height), d = data.data;
    for (let p = 0; p < d.length; p += 4) d[p + 3] = Math.min(d[p + 3], Math.min(255, Math.max(d[p], d[p + 1], d[p + 2]) * 3));
    pen.base.putImageData(data, 0, 0);
  };
  const ready = (async () => {
    if (!useGraphic) { pen.base.fillStyle = 'rgba(0,0,0,0)'; return; }
    for (const m of graphic.maps.slice(0, 1)) {
      const [sx, sy] = [m.offset[0] - graphic.maps[0].offset[0], m.offset[1] - graphic.maps[0].offset[1]], [bx, by] = canvasPoint(sx, sy);
      const back = m.background && await loadImage(m.background), front = m.foreground && await loadImage(m.foreground);
      if (back) pen.base.drawImage(back, bx, by, m.size[0], m.size[1]);
      if (front) pen.base.drawImage(front, bx, by, m.size[0] + 1, m.size[1] + 1);          // the picture of the backup draws its foreground under the colors of the zones, as the earlier floor plan did
      clearBlack();
    }
    for (let i = 0; i < areas.length; i++) {
      if (areas[i].symbol) continue;
      const a = areas[i], z = a.shape, image = await loadImage(z.mask), mask = canvasOf(z.box[2], z.box[3]), mp = mask.getContext('2d', { willReadFrequently: true });
      if (image) mp.drawImage(image, 0, 0);
      const data = mp.getImageData(0, 0, mask.width, mask.height), [ox, oy] = canvasPoint(z.box[0] + a.shift[0], z.box[1] + a.shift[1]);
      for (let p = 0; p < data.data.length; p += 4) { const on = data.data[p] > 127; data.data[p] = data.data[p + 1] = data.data[p + 2] = 255; data.data[p + 3] = on ? 255 : 0; if (on) idPicture[(oy + Math.floor(p / 4 / mask.width)) * width + ox + (p / 4) % mask.width] = i + 1; }
      mp.putImageData(data, 0, 0); maskCanvases[i] = mask;
    }
  })();

  // ---------- zone colors
  const tint = (i, state) => {
    const key = i * 8 + ['none', 'cold2', 'cold1', 'inside', 'warm1', 'warm2'].indexOf(state); if (tinted.has(key)) return tinted.get(key);
    const c = canvasOf(maskCanvases[i].width, maskCanvases[i].height), p = c.getContext('2d'); p.drawImage(maskCanvases[i], 0, 0); p.globalCompositeOperation = 'source-in'; p.fillStyle = colors[state]; p.fillRect(0, 0, c.width, c.height); tinted.set(key, c); return c;
  };
  const pathOfArea = (p, i) => { const pts = useGraphic ? areas[i].shape.outline.map(q => canvasPoint(q[0] + areas[i].shift[0], q[1] + areas[i].shift[1])) : areas[i].shape.polygon.map(q => canvasPoint(q[0], -q[1])); p.beginPath(); pts.forEach((q, k) => (k ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1]))); p.closePath(); };
  let lastKey = '', hourNow = -1, pickedArea = null;
  const states = hour => areas.map((a, i) => floorPlan.zoneAtHour(i, hour));
  function paintZones() {
    const hour = floorPlan.hour(), now = states(hour), key = now.map(n => n.state).join() + '|' + pickedArea;
    if (key === lastKey) return false; lastKey = key;
    pen.zones.clearRect(0, 0, width, height);
    areas.forEach((a, i) => {
      if (useGraphic) { if (!maskCanvases[i] || a.symbol) return; const [ox, oy] = canvasPoint(a.shape.box[0] + a.shift[0], a.shape.box[1] + a.shift[1]); pen.zones.drawImage(tint(i, now[i].state), ox, oy); }
      else { pathOfArea(pen.zones, i); pen.zones.globalAlpha = .82; pen.zones.fillStyle = colors[now[i].state]; pen.zones.fill(); pen.zones.globalAlpha = 1; pen.zones.lineWidth = 1.5; pen.zones.strokeStyle = 'rgba(0,0,0,.45)'; pen.zones.stroke(); }
    });
    if (pickedArea != null) { pen.zones.lineWidth = Math.max(3, 3 * scale); pen.zones.strokeStyle = pickColor; pen.zones.lineJoin = 'round'; areas.forEach((a, i) => { if (!a.symbol && (i === pickedArea || (a.ref && a.ref === areas[pickedArea].ref))) { pathOfArea(pen.zones, i); pen.zones.stroke(); } }); }
    return true;
  }

  // ---------- the three planes in the scene
  const root = viewer.layers.floor.group.parent, group = new T.Group(); group.visible = false; root.add(group); let labelsOn = false;
  const corners = [[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]];
  const cornerFeet = corners.map(([px, py]) => useGraphic ? toFeet(px, py) : [px, -py]);
  const materials = {}, textures = {};
  [['base', .12], ['zones', .16]].forEach(([name, up], order) => {
    const geometry = new T.BufferGeometry(); geometry.setAttribute('position', new T.Float32BufferAttribute(cornerFeet.flatMap(([x, y]) => { const v = world(x, y, up); return [v.x, v.y, v.z]; }), 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2)); geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const texture = new T.CanvasTexture(canvases[name]); texture.encoding = T.sRGBEncoding; texture.anisotropy = 8; textures[name] = texture;
    const material = new T.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: T.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1 - order, polygonOffsetUnits: -1 - order }); materials[name] = material;
    const mesh = new T.Mesh(geometry, material); mesh.renderOrder = 2 + order; mesh.frustumCulled = false; group.add(mesh);
  });
  const exposureFix = () => { const k = viewer.view() === 'walk' || viewer.view() === 'outside' ? 1 : 1.25; Object.values(materials).forEach(m => m.color.setScalar(k)); };       // the flat views of the viewer show 0.8 of the light of a color

  // ---------- labels on the floor: name, temperature, set points (only where they fit inside the zone) and a tip for the mouse
  const labelBox = make('div', 'flabels'); labelBox.setAttribute('aria-hidden', 'true'); stage.append(labelBox);
  const tip = make('div', 'ftip'); tip.hidden = true; stage.append(tip);
  const labelEl = areas.map((a, i) => { const e = make('div', 'flabel'), name = make('span', 'fname'), temp = make('b', 'ftemp'), sp = make('span', 'fsp'), heat = make('i', 'fheat'), cool = make('i', 'fcool'); sp.append(heat, ' / ', cool); e.append(name, temp, sp); e.hidden = true; if (a.symbol) return null; labelBox.append(e); return { e, name, temp, sp, heat, cool }; });
  const scratch = new T.Vector3(), screenOf = ([x, y]) => { scratch.copy(world(x, y, .2)).project(viewer.camera); return [(scratch.x + 1) / 2 * stage.clientWidth, (1 - scratch.y) / 2 * stage.clientHeight, scratch.z]; };
  const chordAt = (polygon, y, x) => { const cuts = []; polygon.forEach((a, i) => { const b = polygon[(i + 1) % polygon.length]; if ((a[1] > y) !== (b[1] > y)) cuts.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); }); cuts.sort((p, q) => p - q); for (let i = 0; i + 1 < cuts.length; i += 2) if (x >= cuts[i] && x <= cuts[i + 1]) return [cuts[i], cuts[i + 1]]; return null; };
  const centerOf = (screen, polygonFeet, i) => {                                                          // where the text goes: the label place of the picture, else the widest part of the zone
    const a = areas[i];
    if (useGraphic && a.shape.label_box) { const b = a.shape.label_box, p = screenOf(toFeet(b[0] + b[2] / 2 + a.shift[0], b[1] + b[3] / 2 + a.shift[1])); if (chordAt(screen, p[1], p[0])) return p; }
    const xs = screen.map(p => p[0]), ys = screen.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); let best = null;
    for (let u = 1; u < 10; u++) for (let v = 1; v < 10; v++) { const x = x0 + (x1 - x0) * u / 10, y = y0 + (y1 - y0) * v / 10, across = chordAt(screen, y, x); if (!across) continue; const score = Math.min(across[1] - across[0], 2 * Math.min(y - y0, y1 - y)); if (!best || score > best[2]) best = [(across[0] + across[1]) / 2, y, score]; }
    return best || [(x0 + x1) / 2, (y0 + y1) / 2];
  };
  const lineHeight = 14, measure = canvasOf(1, 1).getContext('2d'), widths = new Map();
  const textWidth = (text, bold) => { const key = (bold ? 'b' : 'n') + text; if (!widths.has(key)) { measure.font = (bold ? 'bold ' : '') + '12px Arial, sans-serif'; widths.set(key, measure.measureText(text).width + 10); } return widths.get(key); };
  const shortName = name => name.split(/,| and /)[0].trim();
  const areaOnScreen = screen => Math.abs(screen.reduce((s, p, i) => { const q = screen[(i + 1) % screen.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
  // a wall between the eye and the floor point under a text (the wall is not glass and has no glass opening at that height)
  const eyeRay = new T.Raycaster(), floorPlane = new T.Plane(new T.Vector3(0, 1, 0), -.2), floorPoint = new T.Vector3();
  function blockedByWall(screenX, screenY) {
    eyeRay.setFromCamera(new T.Vector2(screenX / stage.clientWidth * 2 - 1, 1 - screenY / stage.clientHeight * 2), viewer.camera); if (!eyeRay.ray.intersectPlane(floorPlane, floorPoint)) return false;
    const eye = viewer.camera.position, ex = eye.x + middle[0], ey = middle[1] - eye.z, dx = floorPoint.x + middle[0] - ex, dy = middle[1] - floorPoint.z - ey;
    return options.walls.some(w => {
      if (/glass/.test(w.kind)) return false;
      const ux = w.to[0] - w.from[0], uy = w.to[1] - w.from[1], den = dx * uy - dy * ux; if (Math.abs(den) < 1e-9) return false;
      const t = ((w.from[0] - ex) * uy - (w.from[1] - ey) * ux) / den, s = ((w.from[0] - ex) * dy - (w.from[1] - ey) * dx) / den; const pad = (w.thickness_ft || .5) / 2 / Math.hypot(ux, uy); if (t <= .001 || t >= .999 || s < -pad || s > 1 + pad) return false;       // the wall reaches half its thickness past each end: no gap at a corner
      const z = eye.y + (floorPoint.y - eye.y) * t, base = w.base_ft || 0, along = Math.max(0, Math.min(1, s)) * Math.hypot(ux, uy); if (z < base || z > w.top_ft) return false;
      return !(w.openings || []).some(o => (o.leaf_glass || /window|storefront/.test(o.type)) && along >= o.offset_ft && along <= o.offset_ft + o.width_ft && z >= base + (o.sill_ft || 0) && z <= base + (o.sill_ft || 0) + o.height_ft);
    });
  }
  function placeLabels() {                                                                                   // larger zones first; a text is placed only if it lies inside its zone and does not touch a text placed before
    const hour = floorPlan.hour(), now = states(hour), taken = [], work = [];
    areas.forEach((a, i) => { const L = labelEl[i]; if (!L) return; const screen = outlineFeet[i].map(screenOf); if (screen.some(p => p[2] > 1)) { L.e.hidden = true; return; } work.push({ i, L, screen, size: areaOnScreen(screen) }); });
    work.sort((p, q) => (q.i === pickedArea) - (p.i === pickedArea) || q.size - p.size).forEach(({ i, L, screen }) => {
      const a = areas[i], n = now[i], [cx, cy] = centerOf(screen, outlineFeet[i], i), hasTemp = n.temp != null && floorPlan.biggestOfUnit[i], hasSp = hasTemp && n.heat != null && n.cool != null;
      const unit = !hasTemp && floorPlan.biggestOfUnit[i] && a.unitList.length ? a.unitList[0] : null;                       // a gray zone that has a unit says which unit and why it is gray
      const text = { name: a.name, short: shortName(a.name), temp: hasTemp ? n.temp.toFixed(1) + ' °F' : '', sp: hasSp ? one(n.heat) + ' / ' + one(n.cool) : '', unit: unit ? unit.label + (unit.series.temp && unit.series.temp.some(x => x != null) ? ': no sample this hour' : ': no trend') : '' };
      const tiers = [['name', 'temp', 'sp'], ['name', 'unit'], ['short', 'temp', 'sp'], ['short', 'unit'], ['temp', 'sp'], ['short', 'temp'], ['unit'], ['temp'], ['short']].map(t => t.filter(k => text[k]));
      if (i === pickedArea && text.temp) tiers.splice(0, tiers.length, ...tiers.filter(t => t.includes('temp')));
      let chosen = null, rect = null;
      for (const rows of tiers) {
        if (!rows.length) continue;
        const wide = Math.max(...rows.map(k => textWidth(text[k], k === 'temp' || k === 'unit'))), high = rows.length * lineHeight, top = cy - high / 2;
        const inside = rows.every((k, r) => { const y = top + (r + .5) * lineHeight, probes = [y - lineHeight / 2 + 1, y, y + lineHeight / 2 - 1].map(yy => chordAt(screen, yy, cx)); return probes.every(c => c && c[1] - cx >= wide / 2 && cx - c[0] >= wide / 2); });
        const candidate = [cx - wide / 2, top, cx + wide / 2, top + high];
        if (inside && candidate[0] >= 2 && candidate[2] <= stage.clientWidth - 2 && candidate[1] >= 2 && candidate[3] <= stage.clientHeight - 2 && !taken.some(t => candidate[0] < t[2] && candidate[2] > t[0] && candidate[1] < t[3] && candidate[3] > t[1])) { chosen = rows; rect = candidate; break; }
      }
      if (!chosen && i === pickedArea && text.temp) { chosen = ['temp']; const wide = textWidth(text.temp, true); rect = [cx - wide / 2, cy - lineHeight / 2, cx + wide / 2, cy + lineHeight / 2]; }          // the chosen zone always shows its temperature
      if (!chosen) { L.e.hidden = true; return; }
      if (viewer.view() === 'walk' && blockedByWall(cx, cy)) { L.e.hidden = true; return; }                      // in the walk view a text behind a wall is not shown
      taken.push(rect);
      L.e.hidden = false; L.name.hidden = !(chosen.includes('name') || chosen.includes('short')); L.temp.hidden = !(chosen.includes('temp') || chosen.includes('unit')); L.sp.hidden = !chosen.includes('sp');
      const shown = chosen.includes('name') ? text.name : text.short; if (L.name.textContent !== shown) L.name.textContent = shown; L.temp.textContent = chosen.includes('unit') ? text.unit : text.temp; L.heat.textContent = one(n.heat); L.cool.textContent = one(n.cool);
      L.e.style.transform = 'translate(' + Math.round(cx) + 'px,' + Math.round(cy) + 'px) translate(-50%,-50%)';
    });
  }

  // ---------- camera helpers: the same placement as the viewer (target, turn, tilt, distance) on a spare camera, to find where things are on the screen
  const spare = new T.PerspectiveCamera(38, 1, 1, 9500), lens = 38;
  const cameraAt = state => { const back = new T.Vector3(Math.sin(state.turn) * Math.cos(state.tilt), Math.sin(state.tilt), Math.cos(state.turn) * Math.cos(state.tilt)); spare.fov = lens; spare.aspect = stage.clientWidth / Math.max(1, stage.clientHeight); spare.position.copy(state.target).addScaledVector(back, state.distance); spare.lookAt(state.target); spare.updateProjectionMatrix(); spare.updateMatrixWorld(); return spare; };
  const screenWith = (state, point) => { const v = point.clone().project(cameraAt(state)); return [(v.x + 1) / 2 * stage.clientWidth, (1 - v.y) / 2 * stage.clientHeight]; };
  const freeRect = () => {                                                                                  // the part of the stage that the bars and the side panel leave free
    const s = stage.getBoundingClientRect(), at = e => e && !e.hidden ? e.getBoundingClientRect() : null, top = { bottom: Math.max(...['#listButton', '#layersButton', '.plegend', '.punits'].map(q => floorPlan.topBar.querySelector(q)).filter(Boolean).map(e => e.getBoundingClientRect().bottom)) }, bar = at(floorPlan.host.querySelector('.pbar')), side = at(floorPlan.host.querySelector('.pside')), views = document.getElementById('views').offsetWidth ? document.getElementById('views').getBoundingClientRect() : null;
    const rect = { left: 24, top: (top ? top.bottom - s.top : 0) + 12, right: s.width - 24, bottom: Math.min(bar ? bar.top - s.top : s.height, views ? views.top - s.top : s.height) - 8 };
    if (side) { if (side.width < s.width * .9) rect.right = Math.min(rect.right, side.left - s.left - 8); else rect.bottom = Math.min(rect.bottom, side.top - s.top - 8); }
    return rect;
  };
  let pending = null;                                                                                        // the goal of a camera move that is still running
  const current = () => pending ? { target: pending.target.clone(), turn: pending.turn, tilt: pending.tilt, distance: pending.distance } : { target: viewer.orbit.target.clone(), turn: viewer.orbit.turn, tilt: viewer.orbit.tilt, distance: viewer.orbit.distance };
  function fitState(state, points) {                                                                        // distance and target so that the points fill the free part of the stage
    const free = freeRect(), centerWanted = [(free.left + free.right) / 2, (free.top + free.bottom) / 2];
    for (let n = 0; n < 12; n++) {
      const spots = points.map(p => screenWith(state, p)), x0 = Math.min(...spots.map(s => s[0])), x1 = Math.max(...spots.map(s => s[0])), y0 = Math.min(...spots.map(s => s[1])), y1 = Math.max(...spots.map(s => s[1]));
      const k = Math.min((free.right - free.left) / Math.max(1, x1 - x0), (free.bottom - free.top) / Math.max(1, y1 - y0));
      state.distance = Math.min(Math.max(state.distance / k, 14), viewer.orbit.distance * 0 + 1e5);
      const here = screenWith(state, state.target), shift = [centerWanted[0] - (x0 + x1) / 2, centerWanted[1] - (y0 + y1) / 2], unit = 2 * Math.tan(lens * Math.PI / 360) * state.distance / stage.clientHeight;
      const right = new T.Vector3(Math.cos(state.turn), 0, -Math.sin(state.turn)), forward = new T.Vector3(-Math.sin(state.turn), 0, -Math.cos(state.turn)).multiplyScalar(1 / Math.max(.2, Math.sin(state.tilt)));
      state.target.addScaledVector(right, -shift[0] * unit).addScaledVector(forward, shift[1] * unit);
      if (Math.abs(shift[0]) < .5 && Math.abs(shift[1]) < .5 && Math.abs(k - 1) < .003) break; void here;
    }
    return state;
  }
  let animation = 0;
  function animateTo(goal, milliseconds) {
    cancelAnimationFrame(animation); const orbit = viewer.orbit, start = { target: orbit.target.clone(), turn: orbit.turn, tilt: orbit.tilt, distance: orbit.distance }, begin = performance.now(), full = 2 * Math.PI;
    const turnTo = start.turn + ((goal.turn - start.turn + Math.PI) % full + full) % full - Math.PI, reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    pending = { target: goal.target.clone(), turn: turnTo, tilt: goal.tilt, distance: goal.distance };
    const step = now => {
      const k = reduced || milliseconds === 0 ? 1 : Math.min(1, (now - begin) / (milliseconds || 600)), e = k * k * (3 - 2 * k);
      orbit.target.copy(start.target).lerp(goal.target, e); orbit.turn = start.turn + (turnTo - start.turn) * e; orbit.tilt = start.tilt + (goal.tilt - start.tilt) * e; orbit.distance = start.distance + (goal.distance - start.distance) * e;
      viewer.redraw(); if (k < 1) animation = requestAnimationFrame(step); else pending = null;
    };
    animation = requestAnimationFrame(step);
  }
  const floorPoints = () => cornerFeet.map(([x, y]) => world(x, y, 0));
  const buildingPoints = () => options.walls.flatMap(w => [world(w.from[0], w.from[1], 0), world(w.to[0], w.to[1], 0), world(w.from[0], w.from[1], 16)]);
  const upTurn = useGraphic ? fit.turn_rad : 0;                                                            // the picture's up is the top of the screen
  let fitDistance = 0;
  let topTurn = upTurn;
  const cameraTop = instant => {                                                                           // north or the picture up; a narrow screen turns the plan a quarter when that makes it larger
    const tries = [upTurn, upTurn + Math.PI / 2].map(turn => fitState({ target: new T.Vector3(0, 0, 0), turn, tilt: 1.54, distance: 300 }, buildingPoints()));
    const state = tries[1].distance < tries[0].distance * .85 ? tries[1] : tries[0]; topTurn = state.turn; fitDistance = state.distance; animateTo(state, instant ? 0 : 600);
  };
  let focused = false;                                                                                       // the camera shows the chosen zone and its neighbors (narrow screen with the panel open)
  const refit = () => {                                                                                      // the bars or the side panel changed: the building still fills the free part, unless the user zoomed in
    const state = current(); if (focused && state.tilt >= 1.4) { focused = false; fitState(state, buildingPoints()); fitDistance = state.distance; animateTo(state, 300); return true; }
    if (!fitDistance || Math.abs(state.distance - fitDistance) / fitDistance > .12 || state.tilt < 1.4) return false;
    fitState(state, buildingPoints()); fitDistance = state.distance; animateTo(state, 300); return true;
  };
  const cameraOutside = () => { const far = 4 * Math.max(...buildingPoints().map(p => p.length()));                 // the first guess stands outside of the building: a corner behind the camera gives a wrong fit
    const state = { target: new T.Vector3(0, 6, 0), turn: topTurn + .6, tilt: .5, distance: far }; fitState(state, buildingPoints().concat(buildingPoints().map(p => p.clone().setY(18)))); animateTo(state); };
  function focus(areaIndex) {                                                                                // the chosen zone stays in the free part of the stage
    if (areaIndex == null || !areas[areaIndex]) return; const feet = outlineFeet[areaIndex], x = feet.reduce((s, p) => s + p[0], 0) / feet.length, y = feet.reduce((s, p) => s + p[1], 0) / feet.length;
    const sheetSide = floorPlan.host.querySelector('.pside'), sheet = sheetSide && !sheetSide.hidden && sheetSide.getBoundingClientRect().width >= stage.clientWidth * .9, flat = current();
    if (sheet && flat.tilt >= 1.4 && !areas[areaIndex].symbol) {
      const box = f => [Math.min(...f.map(p => p[0])), Math.min(...f.map(p => p[1])), Math.max(...f.map(p => p[0])), Math.max(...f.map(p => p[1]))], mine = box(feet), near = 12;
      const group = areas.map((a, i) => i).filter(i => { if (areas[i].symbol) return false; const b = box(outlineFeet[i]); return i === areaIndex || (b[0] < mine[2] + near && b[2] > mine[0] - near && b[1] < mine[3] + near && b[3] > mine[1] - near); });
      fitState(flat, group.flatMap(i => outlineFeet[i].map(p => world(p[0], p[1], 0)))); if (fitDistance) flat.distance = Math.min(flat.distance, fitDistance); focused = true; animateTo(flat, 400); return;
    }
    const state = current(), free = freeRect(), centerWanted = [(free.left + free.right) / 2, (free.top + free.bottom) / 2], here = screenWith(state, world(x, y, 0));
    if (here[0] > free.left + 20 && here[0] < free.right - 20 && here[1] > free.top + 20 && here[1] < free.bottom - 20) return;
    const unit = 2 * Math.tan(lens * Math.PI / 360) * state.distance / stage.clientHeight, right = new T.Vector3(Math.cos(state.turn), 0, -Math.sin(state.turn)), forward = new T.Vector3(-Math.sin(state.turn), 0, -Math.cos(state.turn)).multiplyScalar(1 / Math.max(.2, Math.sin(state.tilt)));
    state.target.addScaledVector(right, -(centerWanted[0] - here[0]) * unit).addScaledVector(forward, (centerWanted[1] - here[1]) * unit); animateTo(state, 400);
  }

  // ---------- pointer: choose a zone, mouse over a zone
  const ray = new T.Raycaster(), plane = new T.Plane(new T.Vector3(0, 1, 0), -.2), hitPoint = new T.Vector3();
  const areaAtFeet = (x, y) => {
    if (useGraphic) { const [px, py] = toPicture(x, y), ix = Math.round(px - box.x0), iy = Math.round(py - box.y0); if (ix < 0 || iy < 0 || ix >= width || iy >= height) return null; const id = idPicture[iy * width + ix]; return id ? id - 1 : null; }
    const inside = polygon => { let hit = false; polygon.forEach((a, i) => { const b = polygon[(i + 1) % polygon.length]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit; }); return hit; };
    const index = outlineFeet.findIndex(inside); return index >= 0 ? index : null;
  };
  const areaAtClient = (clientX, clientY) => {
    const r = stage.getBoundingClientRect(); ray.setFromCamera(new T.Vector2((clientX - r.left) / r.width * 2 - 1, 1 - (clientY - r.top) / r.height * 2), viewer.camera);
    if (!ray.ray.intersectPlane(plane, hitPoint)) return null; return areaAtFeet(hitPoint.x + middle[0], middle[1] - hitPoint.z);
  };
  let down = null, hoverAt = null, hoverQueued = false;
  stage.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY, e.target]; tip.hidden = true; });
  stage.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8 || !group.visible || e.button > 0) { down = null; return; } down = null;
    const hit = areaAtClient(e.clientX, e.clientY); if (hit != null) floorPlan.select(hit);
  });
  stage.addEventListener('pointermove', e => { if (e.pointerType !== 'mouse' || e.buttons || !group.visible) return; hoverAt = [e.clientX, e.clientY]; if (!hoverQueued) { hoverQueued = true; requestAnimationFrame(showTip); } });
  stage.addEventListener('pointerleave', () => { hoverAt = null; tip.hidden = true; });
  function showTip() {
    hoverQueued = false; if (!hoverAt) return; const i = areaAtClient(hoverAt[0], hoverAt[1]); if (i == null) { tip.hidden = true; stage.style.cursor = ''; return; }
    const n = floorPlan.zoneAtHour(i, floorPlan.hour()), r = stage.getBoundingClientRect(); stage.style.cursor = 'pointer'; tip.replaceChildren();
    tip.append(make('b', null, floorPlan.titleOf(i)), make('div', null, n.temp == null ? 'No temperature' : n.temp.toFixed(1) + ' °F. ' + floorPlan.stateName[n.state].split(':')[0]), make('div', null, n.heat == null && n.cool == null ? 'No set point trend' : (floorPlan.effective ? 'Effective set points ' : 'Set points ') + (n.heat == null ? '-' : n.heat.toFixed(1)) + ' / ' + (n.cool == null ? '-' : n.cool.toFixed(1)) + ' °F'));
    tip.hidden = false; tip.style.transform = 'translate(' + Math.min(hoverAt[0] - r.left + 14, r.width - 220) + 'px,' + Math.min(hoverAt[1] - r.top + 14, r.height - 80) + 'px)';
  }

  // ---------- keep the labels with the camera and the colors with the hour; nothing is done while nothing changes
  const lastCamera = new T.Matrix4(), lastProjection = new T.Matrix4(); let dirty = true, size = '';
  function refresh() { dirty = true; }
  function tick() {
    requestAnimationFrame(tick); if (!group.visible && !labelsOn) return;
    const key = stage.clientWidth + 'x' + stage.clientHeight; let moved = key !== size; size = key;
    if (!lastCamera.equals(viewer.camera.matrixWorld) || !lastProjection.equals(viewer.camera.projectionMatrix)) { lastCamera.copy(viewer.camera.matrixWorld); lastProjection.copy(viewer.camera.projectionMatrix); moved = true; }
    if (dirty) { dirty = false; moved = true; if (group.visible && paintZones()) { Object.values(textures).forEach(t => { t.needsUpdate = true; }); viewer.redraw(); } }
    if (moved) { exposureFix(); if (labelsOn) placeLabels(); }
  }
  ready.then(() => { dirty = true; lastKey = ''; Object.values(textures).forEach(t => { t.needsUpdate = true; }); viewer.redraw(); });
  floorPlan.on('hour', refresh);
  floorPlan.on('select', i => { pickedArea = i == null ? null : i; dirty = true; });
  requestAnimationFrame(tick);
  return {
    get visible() { return group.visible; }, setVisible(on) { group.visible = on; if (!on) tip.hidden = true; lastKey = ''; dirty = true; exposureFix(); viewer.redraw(); }, setLabels(on) { labelsOn = on; labelBox.hidden = !on; dirty = true; viewer.redraw(); }, refresh, blockedByWall, focus, cameraTop, cameraOutside, refit, areaAtClient, areaAtFeet, ready, middle, world,
  };
}
