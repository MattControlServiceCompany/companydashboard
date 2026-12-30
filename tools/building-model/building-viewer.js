/*
 * 3D view of a real building: walls with their windows and doors, roof, roof monitors, furniture, HVAC units, ducts, air outlets,
 * pipes, lights and panels. It draws only what the scene files hold (scene-architecture.json and scene-services.json, feet,
 * x = east, y = north, z = up from the first floor). Needs three.js r128 as the global THREE, building-light.js and building-outdoors.js.
 *
 * const viewer = makeBuildingViewer(stageElement, scene, { textures, onPick(item), onView(name) });   // textures: { facts, images } from loadBuildingImages
 * viewer.setTime(month 0-11, hour 0-23), viewer.setView(name), viewer.setLayer(name, visible), viewer.setTemperatures([F or null per zone]),
 * viewer.selectItem(index), viewer.goToRoom(index), viewer.hold(movement, true or false), viewer.items, viewer.layers
 */
function makeBuildingViewer(stage, scene, options) {
  const T = THREE, architecture = scene.architecture, services = scene.services, zones = scene.zones;
  const list = (source, key) => (source && source[key]) || [];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const phone = Math.min(innerWidth, innerHeight) < 600;

  // ---------- size and position of the building
  const wallPoints = list(architecture, 'walls').flatMap(w => [w.from, w.to]);
  const low = [Infinity, Infinity], high = [-Infinity, -Infinity];
  wallPoints.forEach(p => { for (const k of [0, 1]) { low[k] = Math.min(low[k], p[k]); high[k] = Math.max(high[k], p[k]); } });
  const middle = [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2], buildingSize = Math.hypot(high[0] - low[0], high[1] - low[1]);
  const world = p => new T.Vector3(p[0] - middle[0], p[2] || 0, middle[1] - p[1]);

  // ---------- materials: name|color
  const canvasTexture = (feet, size, draw) => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
    const pen = canvas.getContext('2d'); draw(pen, size);
    const texture = new T.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = T.RepeatWrapping; texture.encoding = T.sRGBEncoding; texture.anisotropy = 8; texture.repeat.set(1 / feet, 1 / feet);
    return texture;
  };
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const speckle = (pen, size, count, dark, light, dot) => { for (let i = 0; i < count; i++) { pen.fillStyle = random() < .5 ? `rgba(0,0,0,${dark * random()})` : `rgba(255,255,255,${light * random()})`; pen.fillRect(random() * size, random() * size, dot, dot); } };
  const white = (pen, size) => { pen.fillStyle = '#fff'; pen.fillRect(0, 0, size, size); };
  const textures = {
    paint: null,
    plank: () => canvasTexture(16, 1024, (pen, n) => { white(pen, n); const rows = 21, h = n / rows; for (let r = 0; r < rows; r++) { let x = -n * .3 * random(), first = x; while (x < n) { const w = n * (.14 + .34 * random()); pen.fillStyle = `rgba(0,0,0,${.02 + .34 * random() ** 1.6})`; pen.fillRect(x, r * h, w, h); pen.fillStyle = 'rgba(0,0,0,.6)'; pen.fillRect(x, r * h, 1.5, h); x += w; } pen.fillStyle = 'rgba(0,0,0,.65)'; pen.fillRect(0, r * h, n, 3); pen.fillStyle = 'rgba(255,255,255,.35)'; pen.fillRect(0, r * h + 3, n, 1.5); } speckle(pen, n, 9000, .05, .06, 3); }),
    tile: () => canvasTexture(2, 256, (pen, n) => { white(pen, n); speckle(pen, n, 1500, .05, .05, 3); pen.strokeStyle = 'rgba(0,0,0,.28)'; pen.lineWidth = 3; for (const x of [0, n / 2]) for (const y of [0, n / 2]) pen.strokeRect(x, y, n / 2, n / 2); }),
    ceiling: () => canvasTexture(2, 256, (pen, n) => { white(pen, n); speckle(pen, n, 2600, .13, .05, 2); pen.strokeStyle = '#cfcfca'; pen.lineWidth = 12; pen.strokeRect(0, 0, n, n); pen.strokeStyle = 'rgba(0,0,0,.18)'; pen.lineWidth = 2; pen.strokeRect(6, 6, n - 12, n - 12); }),
    block: () => canvasTexture(5.33, 256, (pen, n) => { white(pen, n); speckle(pen, n, 4000, .1, .1, 2); const rows = 8, h = n / rows; pen.fillStyle = 'rgba(0,0,0,.2)'; for (let r = 0; r < rows; r++) { pen.fillRect(0, r * h, n, 1.5); for (let c = 0; c < 4; c++) pen.fillRect((c + (r % 2) / 2) * n / 4, r * h, 1.5, h); } }),
    metal: () => canvasTexture(4, 256, (pen, n) => { white(pen, n); for (let i = 0; i < 4; i++) { pen.fillStyle = 'rgba(0,0,0,.2)'; pen.fillRect(i * n / 4, 0, 3, n); pen.fillStyle = 'rgba(255,255,255,.6)'; pen.fillRect(i * n / 4 + 3, 0, 3, n); } }),
    panel: () => canvasTexture(8, 256, (pen, n) => { white(pen, n); speckle(pen, n, 2000, .04, .05, 2); pen.fillStyle = 'rgba(0,0,0,.32)'; pen.fillRect(0, 0, n, 2); pen.fillRect(0, n / 2, n, 2); pen.fillRect(0, 0, 2, n); }),
    duct: () => canvasTexture(4, 256, (pen, n) => { white(pen, n); for (let i = 0; i < 900; i++) { pen.fillStyle = `rgba(${random() < .5 ? '0,0,0' : '255,255,255'},${.035 * random()})`; const s = 8 + 26 * random(); pen.fillRect(random() * n, random() * n, s, s * .7); } }),
    books: () => canvasTexture(3, 512, (pen, n) => { pen.fillStyle = '#2b2520'; pen.fillRect(0, 0, n, n); let x = 0; const covers = ['#8d2f2b', '#23476b', '#d8cba8', '#2f5d46', '#c98a2b', '#5b3a63', '#e9e4d6', '#33383d', '#a8583a', '#4f7c8a', '#b9b1a0', '#6d1f33']; while (x < n) { const w = 9 + 17 * random(), h = n * (.62 + .3 * random()); pen.fillStyle = covers[Math.floor(random() * covers.length)]; pen.fillRect(x, n - h, w - 1, h); pen.fillStyle = 'rgba(255,255,255,.5)'; pen.fillRect(x + 2, n - h * .8, w - 5, 4); pen.fillRect(x + 2, n - h * .3, w - 5, 9); x += w; } }),
    louver: () => canvasTexture(.5, 64, (pen, n) => { white(pen, n); pen.fillStyle = 'rgba(0,0,0,.72)'; pen.fillRect(0, 0, n, n * .52); }),
    coil: () => canvasTexture(.5, 64, (pen, n) => { white(pen, n); pen.fillStyle = 'rgba(0,0,0,.6)'; for (let i = 0; i < 4; i++) { pen.fillRect(i * n / 4, 0, n / 11, n); pen.fillRect(0, i * n / 4, n, n / 11); } }),
  };
  // parts with a photo: name of the photo, the real color comes from the building description
  const photoOf = { carpet: 'carpet', fabric: 'fabric', concrete: 'concrete', paving: 'concrete', wood: 'wood', woodfloor: 'woodfloor', brick: 'brick', gravel: 'gravel', grass: 'grass', planted: 'grass', asphalt: 'asphalt' }, photos = options.textures;
  const photo = (name, bumps) => { const t = new T.Texture(photos.images[bumps ? name + '-bumps' : name]), size = photos.facts[name].feet; t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(1 / size[0], 1 / size[1]); t.anisotropy = 8; if (!bumps) t.encoding = T.sRGBEncoding; t.needsUpdate = true; return t; };
  const surface = { plank: [.75, 0], fabric: [1, 0], woodfloor: [.38, 0], paint: [.9, 0], carpet: [1, 0], concrete: [.85, 0], tile: [.45, 0], ceiling: [1, 0], wood: [.6, 0], brick: [.95, 0], block: [.95, 0], metal: [.45, .45], panel: [.7, .1], planted: [1, 0], gravel: [1, 0], grass: [1, 0], asphalt: [1, 0], duct: [.42, .72], books: [.85, 0], louver: [.5, .3], coil: [.6, .4], steel: [.35, .75], plastic: [.5, 0] };
  const paint = css => new T.Color(css).convertSRGBToLinear();                    // colors are written as on a screen, the light is calculated in linear values
  const textureCache = {}, materialCache = {};
  const material = key => {
    if (materialCache[key]) return materialCache[key];
    const [name, color] = key.split('|');
    if (name === 'glass') return materialCache[key] = new T.MeshStandardMaterial({ color: paint(color || '#9fc3cf'), transparent: true, opacity: 1, roughness: .04, metalness: 0, side: T.DoubleSide, depthWrite: false });
    if (name === 'lamp') return materialCache[key] = new T.MeshStandardMaterial({ color: '#ffffff', emissive: paint('#fff1d6'), emissiveIntensity: .1, roughness: .7 });
    const [roughness, metalness] = surface[name] || [.8, 0], picture = photoOf[name], brighter = name === 'plank' ? 1.75 : 1;       // the drawn boards are darker than their color
    if (picture) { if (!textureCache[picture]) textureCache[picture] = [photo(picture), photo(picture, true)]; const bump = photos.facts[picture].bumps; return materialCache[key] = new T.MeshStandardMaterial({ color: paint(color || '#ffffff').multiplyScalar(1 / photos.facts.level), map: textureCache[picture][0], normalMap: textureCache[picture][1], normalScale: new T.Vector2(bump, bump), roughness, metalness, side: T.DoubleSide }); }
    if (!(name in textureCache)) textureCache[name] = textures[name] ? textures[name]() : null;
    return materialCache[key] = new T.MeshStandardMaterial({ color: paint(color || '#ffffff').multiplyScalar(brighter), map: textureCache[name], roughness, metalness, side: T.DoubleSide });
  };
  const finishKey = (finish, color, otherwise) => {
    const text = String(finish || '').toLowerCase();
    const kind = /board|plank|siding/.test(text) ? 'plank' : /carpet/.test(text) ? 'carpet' : /(wood|maple|gym|athletic).*floor/.test(text) ? 'woodfloor' : /^paint/.test(text) ? 'paint' : /brick/.test(text) ? 'brick' : /cmu|block/.test(text) ? 'block' : /wood|cedar|birch|oak|maple|walnut/.test(text) ? 'wood' : /corrugat|standing seam|ribbed|metal|zinc|steel|alumin/.test(text) ? 'metal' : /panel|cement|stone|acm|composite/.test(text) ? 'panel' : /tile|porcelain|ceramic/.test(text) ? 'tile' : /concrete|topping|terrazzo|epoxy|sealed/.test(text) ? 'concrete' : (otherwise || 'paint');
    return kind + '|' + (color || '#e8e5dd');
  };

  // ---------- triangles are collected for each layer and material, with the item that they belong to
  const layers = {}, items = [], buckets = new Map();
  const layer = (name, title) => { layers[name] = { title, group: new T.Group(), visible: true, ghost: false }; };
  [['site', 'Ground and trees'], ['floor', 'Floors'], ['walls', 'Walls'], ['glazing', 'Windows and doors'], ['furniture', 'Furniture'], ['plumbing', 'Toilets and sinks'], ['ceiling', 'Ceilings'], ['roof', 'Roof'], ['monitors', 'Roof monitors'],
    ['equipment', 'HVAC units'], ['supply', 'Supply ducts'], ['return', 'Return ducts'], ['outdoorair', 'Outdoor air ducts'], ['exhaust', 'Exhaust ducts'], ['outlets', 'Air outlets and grilles'], ['pipes', 'Pipes'], ['lights', 'Lights'], ['electrical', 'Electrical panels and meters'], ['controls', 'Thermostats and sensors'], ['temperatures', 'Zone temperatures']].forEach(([name, title]) => layer(name, title));
  const item = (title, lines, extra) => { items.push(Object.assign({ title, lines: (lines || []).filter(Boolean) }, extra)); return items.length - 1; };
  const bucket = (layerName, materialKey) => {
    const key = layerName + '>' + materialKey;
    if (!buckets.has(key)) buckets.set(key, { layerName, materialKey, position: [], normal: [], uv: [], owner: [] });
    return buckets.get(key);
  };
  const flatUv = (p, n) => {
    if (Math.abs(n.y) > .7) return [p.x, p.z];
    const length = Math.hypot(n.x, n.z) || 1;
    return [(p.x * n.z - p.z * n.x) / length, p.y];
  };
  const edgeA = new T.Vector3(), edgeB = new T.Vector3();
  const triangle = (b, owner, a, c, d, normals, uvs) => {
    const n = edgeA.subVectors(c, a).cross(edgeB.subVectors(d, a)).normalize().clone();
    [a, c, d].forEach((p, i) => { const m = normals ? normals[i] : n; b.position.push(p.x, p.y, p.z); b.normal.push(m.x, m.y, m.z); const uv = uvs ? uvs[i] : flatUv(p, n); b.uv.push(uv[0], uv[1]); });
    b.owner.push(owner);
  };
  const quad = (b, owner, a, c, d, e, normals, uvs) => {
    triangle(b, owner, a, c, d, normals && [normals[0], normals[1], normals[2]], uvs && [uvs[0], uvs[1], uvs[2]]);
    triangle(b, owner, a, d, e, normals && [normals[0], normals[2], normals[3]], uvs && [uvs[0], uvs[2], uvs[3]]);
  };
  const area = polygon => polygon.reduce((sum, p, i) => { const q = polygon[(i + 1) % polygon.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
  const flat = (layerName, materialKey, owner, polygon, z, facesUp, holes) => {
    const outline = area(polygon) < 0 ? [...polygon].reverse() : polygon, inner = (holes || []).map(h => area(h) > 0 ? [...h].reverse() : h);
    if (layerName === 'site' && facesUp) { const own = bucket(layerName, materialKey); own.flatLevel = Math.max(own.flatLevel == null ? -9 : own.flatLevel, z); }
    const vectors = p => p.map(q => new T.Vector2(q[0], q[1])), all = [...outline, ...inner.flat()].map(q => world([q[0], q[1], z])), b = bucket(layerName, materialKey);
    T.ShapeUtils.triangulateShape(vectors(outline), inner.map(vectors)).forEach(([i, j, k]) => facesUp ? triangle(b, owner, all[i], all[j], all[k]) : triangle(b, owner, all[i], all[k], all[j]));
  };
  const skirt = (layerName, materialKey, owner, polygon, from, to) => {          // vertical faces around a polygon
    const outline = area(polygon) < 0 ? [...polygon].reverse() : polygon, b = bucket(layerName, materialKey);
    outline.forEach((p, i) => { const q = outline[(i + 1) % outline.length]; quad(b, owner, world([p[0], p[1], from]), world([q[0], q[1], from]), world([q[0], q[1], to]), world([p[0], p[1], to])); });
  };
  const slab = (layerName, topKey, sideKey, owner, polygon, from, to, holes) => { flat(layerName, topKey, owner, polygon, to, true, holes); flat(layerName, sideKey, owner, polygon, from, false, holes); skirt(layerName, sideKey, owner, polygon, from, to); (holes || []).forEach(h => skirt(layerName, sideKey, owner, h, from, to)); };

  // a local frame: s along, t to the left, z up
  const frame = (origin, degrees) => { const a = (degrees || 0) * Math.PI / 180; return { origin, u: [Math.cos(a), Math.sin(a)] }; };
  const place = (f, s, t, z) => world([f.origin[0] + f.u[0] * s - f.u[1] * t, f.origin[1] + f.u[1] * s + f.u[0] * t, z]);
  const box = (layerName, materialKey, owner, f, s0, s1, t0, t1, z0, z1) => {
    const b = bucket(layerName, materialKey), c = [[s0, t0], [s1, t0], [s1, t1], [s0, t1]], bottom = c.map(p => place(f, p[0], p[1], z0)), top = c.map(p => place(f, p[0], p[1], z1));
    quad(b, owner, top[0], top[1], top[2], top[3]); quad(b, owner, bottom[3], bottom[2], bottom[1], bottom[0]);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(b, owner, bottom[i], bottom[j], top[j], top[i]); }
  };
  const round = (layerName, materialKey, owner, f, s, t, z0, z1, r0, r1, parts) => {   // vertical cylinder or cone
    const b = bucket(layerName, materialKey), n = parts || 14, ring = (z, r) => Array.from({ length: n }, (_, i) => place(f, s + r * Math.cos(i / n * 2 * Math.PI), t + r * Math.sin(i / n * 2 * Math.PI), z)), low0 = ring(z0, r0), top0 = ring(z1, r1), axis = place(f, s, t, z0), cap = place(f, s, t, z1);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, ni = low0[i].clone().sub(axis).normalize(), nj = low0[j].clone().sub(axis).normalize();
      quad(b, owner, low0[i], low0[j], top0[j], top0[i], [ni, nj, nj, ni]); triangle(b, owner, cap, top0[i], top0[j]); triangle(b, owner, axis, low0[j], low0[i]);
    }
  };
  const ball = (layerName, materialKey, owner, center, radius, flatten, smooth) => {
    const g = new T.IcosahedronGeometry(1, 2), p = g.attributes.position, b = bucket(layerName, materialKey), points = [];
    for (let i = 0; i < p.count; i++) { const n = new T.Vector3(p.getX(i), p.getY(i), p.getZ(i)); const bump = smooth ? 1 : 1 + .13 * Math.sin(n.x * 7 + center.x) * Math.cos(n.y * 6 + n.z * 5 + center.z); points.push([center.clone().add(new T.Vector3(n.x * radius * bump, n.y * radius * bump * (flatten || 1), n.z * radius * bump)), n]); }
    for (let i = 0; i < points.length; i += 3) triangle(b, owner, points[i][0], points[i + 1][0], points[i + 2][0], [points[i][1], points[i + 1][1], points[i + 2][1]]);
  };
  // a duct or a pipe: one cross section moved along a path, with mitred corners
  const sweep = (layerName, materialKey, owner, path, width, height, isRound, flangeEvery) => {
    const points = path.map(world).filter((p, i, all) => !i || p.distanceTo(all[i - 1]) > .02);
    if (points.length < 2) return;
    const b = bucket(layerName, materialKey), up = new T.Vector3(0, 1, 0), corners = isRound ? Array.from({ length: isRound === true ? 14 : isRound }, (_, i, all) => [Math.cos(i / (isRound === true ? 14 : isRound) * 2 * Math.PI) * width / 2, Math.sin(i / (isRound === true ? 14 : isRound) * 2 * Math.PI) * width / 2]) : [[-width / 2, -height / 2], [width / 2, -height / 2], [width / 2, height / 2], [-width / 2, height / 2]];
    let direction = points[1].clone().sub(points[0]).normalize(), side = Math.abs(direction.y) > .95 ? new T.Vector3(1, 0, 0) : direction.clone().cross(up).normalize(), rise = side.clone().cross(direction).normalize();
    const offsets = () => corners.map(c => side.clone().multiplyScalar(c[0]).addScaledVector(rise, c[1]));
    let ring = offsets().map(o => points[0].clone().add(o)), first = ring;
    const wall = (from, to, normals) => from.forEach((p, i) => { const j = (i + 1) % from.length; quad(b, owner, from[j], p, to[i], to[j], isRound ? [normals[j], normals[i], normals[i], normals[j]] : null); });
    const cap = (r, back) => { const c = r.reduce((sum, p) => sum.add(p), new T.Vector3()).multiplyScalar(1 / r.length); r.forEach((p, i) => { const q = r[(i + 1) % r.length]; back ? triangle(b, owner, c, p, q) : triangle(b, owner, c, q, p); }); };
    cap(first, false);
    for (let k = 1; k < points.length; k++) {
      const here = offsets(), normals = here.map(o => o.clone().normalize()), next = points[k + 1] && points[k + 1].clone().sub(points[k]).normalize();
      if (flangeEvery) { const length = points[k].distanceTo(points[k - 1]); for (let d = flangeEvery; d < length - 1; d += flangeEvery) { const at = points[k - 1].clone().addScaledVector(direction, d), wide = here.map(o => o.clone().addScaledVector(o.clone().normalize(), .07)), r0 = wide.map(o => at.clone().add(o)), r1 = wide.map(o => at.clone().add(o).addScaledVector(direction, .1)); wall(r0, r1, normals); cap(r0, false); cap(r1, true); } }
      let plane = direction;
      if (next && next.dot(direction) > -.8) plane = direction.clone().add(next).normalize();
      const end = here.map(o => points[k].clone().add(o).addScaledVector(direction, -o.dot(plane) / direction.dot(plane)));
      wall(ring, end, normals);
      if (next) { const turn = new T.Quaternion().setFromUnitVectors(direction, next); side.applyQuaternion(turn); rise.applyQuaternion(turn); direction = next; ring = plane === direction ? end : offsets().map(o => points[k].clone().add(o).addScaledVector(direction, -o.dot(plane) / direction.dot(plane))); } else ring = end;
    }
    cap(ring, true);
  };

  // ---------- architecture
  const roomNames = {}; list(architecture, 'rooms').forEach(r => { roomNames[r.number] = r.name; });
  const feet = v => { const whole = Math.floor(v + 1 / 24), inches = Math.round((v - whole) * 12); return inches > 0 ? `${whole} ft ${inches} in.` : `${whole} ft`; };
  const walls = list(architecture, 'walls').map(w => { const length = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]); return Object.assign({ length, f: { origin: w.from, u: [(w.to[0] - w.from[0]) / length, (w.to[1] - w.from[1]) / length] } }, w); }).filter(w => w.length > .05);
  // mitre: where exactly two walls of one kind meet, both faces go to the point where the face lines cross
  const cross = (p, u, q, v) => { const d = u[0] * v[1] - u[1] * v[0]; if (Math.abs(d) < .05) return null; const k = ((q[0] - p[0]) * v[1] - (q[1] - p[1]) * v[0]) / d; return k; };
  const wallEnd = (w, atStart, leftSide) => {
    const p = atStart ? w.from : w.to, near = walls.filter(o => o !== w && o.kind === w.kind).map(o => { const a = Math.hypot(o.from[0] - p[0], o.from[1] - p[1]), b = Math.hypot(o.to[0] - p[0], o.to[1] - p[1]); return a < .6 ? [o, true] : b < .6 ? [o, false] : null; }).filter(Boolean);
    const own = atStart ? 0 : w.length;
    if (near.length !== 1) return own;
    const [o, otherStart] = near[0], sideOf = (x, left) => { const t = (left ? 1 : -1) * x.thickness_ft / 2; return [x.f.origin[0] - x.f.u[1] * t, x.f.origin[1] + x.f.u[0] * t]; };
    const sameSense = atStart !== otherStart, k = cross(sideOf(w, leftSide), w.f.u, sideOf(o, sameSense ? leftSide : !leftSide), o.f.u);
    return k == null || Math.abs(k - own) > 3 * w.thickness_ft + 1 ? own : k;
  };
  walls.forEach(w => {
    const half = w.thickness_ft / 2, layerName = 'walls', isGlassWall = /glass/.test(w.kind), leftKey = finishKey(w.finish_a, w.color_a), rightKey = finishKey(w.finish_b, w.color_b);
    const where = (w.room_sides || []).filter(Boolean).map(r => roomNames[r] || r).join(' and ');
    const owner = item(w.kind === 'outside' ? 'Outside wall' : isGlassWall ? 'Glass partition' : 'Inside wall', [where && 'Between ' + where, `${feet(w.length)} long, ${feet(w.top_ft - w.base_ft)} high, ${(w.thickness_ft * 12).toFixed(1)} in. thick`, w.finish_a && 'Finish: ' + [...new Set([w.finish_a, w.finish_b].filter(Boolean))].join(' / ')]);
    const paintFace = /^paint/.test(leftKey) ? leftKey : /^paint/.test(rightKey) ? rightKey : null;                  // the under side of the wall over an opening (soffit) shows the paint of the room, not the core
    const coreKey = w.kind === 'outside' ? (/^paint/.test(leftKey) === !(w.base_ft > 1) ? rightKey : leftKey) : 'paint|#d9d6cd', base = architecture.wall_base, baseKey = base && 'paint|' + base.color;
    const ends = { left: [wallEnd(w, true, true), wallEnd(w, false, true)], right: [wallEnd(w, true, false), wallEnd(w, false, false)] };
    const piece = (s0, s1, z0, z1) => {
      if (s1 - s0 < .01 || z1 - z0 < .01) return;
      const L0 = s0 <= 0 ? ends.left[0] : s0, L1 = s1 >= w.length ? ends.left[1] : s1, R0 = s0 <= 0 ? ends.right[0] : s0, R1 = s1 >= w.length ? ends.right[1] : s1, P = (s, t, z) => place(w.f, s, t, z), core = bucket(layerName, coreKey);
      quad(bucket(layerName, leftKey), owner, P(L1, half, z0), P(L0, half, z0), P(L0, half, z1), P(L1, half, z1));
      quad(bucket(layerName, rightKey), owner, P(R0, -half, z0), P(R1, -half, z0), P(R1, -half, z1), P(R0, -half, z1));
      if (base && w.base_ft < .5 && z0 <= w.base_ft && !isGlassWall) {                             // rubber base at the foot of each painted face
        const top = Math.min(z1, z0 + base.height_ft), out = half + .025, strip = bucket(layerName, baseKey);
        if (/^paint/.test(leftKey)) quad(strip, owner, P(L1, out, z0), P(L0, out, z0), P(L0, out, top), P(L1, out, top));
        if (/^paint/.test(rightKey)) quad(strip, owner, P(R0, -out, z0), P(R1, -out, z0), P(R1, -out, top), P(R0, -out, top));
      }
      const a = half - (w.kind === 'outside' && /^paint/.test(leftKey) ? .04 : 0), b = -half + (w.kind === 'outside' && /^paint/.test(rightKey) ? .04 : 0);      // the core stays behind a painted face: no line of the outside color in a room
      quad(core, owner, P(L0, a, z1), P(R0, b, z1), P(R1, b, z1), P(L1, a, z1)); quad(z0 > w.base_ft + .05 && paintFace ? bucket(layerName, paintFace) : core, owner, P(L1, a, z0), P(R1, b, z0), P(R0, b, z0), P(L0, a, z0));
      quad(core, owner, P(L0, a, z0), P(R0, b, z0), P(R0, b, z1), P(L0, a, z1)); quad(core, owner, P(R1, b, z0), P(L1, a, z0), P(L1, a, z1), P(R1, b, z1));
    };
    const openings = [...(w.openings || [])].sort((a, b) => a.offset_ft - b.offset_ft);
    let at = 0;
    openings.forEach(o => {
      const s0 = Math.max(0, o.offset_ft), s1 = Math.min(w.length, o.offset_ft + o.width_ft), z0 = w.base_ft + (o.sill_ft || 0), z1 = Math.min(w.top_ft, z0 + o.height_ft);
      if (s0 > at) piece(at, s0, w.base_ft, w.top_ft);
      const glassAbove = o.above && o.above.kind === 'glass' && z1 < w.top_ft - .05;                     // the elevation shows glass (a transom) over the door: glass up to the wall top, with a bar at the door head
      piece(s0, s1, w.base_ft, z0); if (!glassAbove) piece(s0, s1, z1, w.top_ft); at = Math.max(at, s1);
      drawOpening(w, glassAbove ? Object.assign({}, o, { height_ft: w.top_ft - z0, horizontals_ft: [...(o.horizontals_ft || []), z1 - z0] }) : o, s0, s1, z0, glassAbove ? w.top_ft : z1, where, o);
    });
    piece(at, w.length, w.base_ft, w.top_ft);
  });
  function drawOpening(w, o, s0, s1, z0, z1, where, data) {
    if (/cased/.test(o.type)) return;
    const isDoor = /door/.test(o.type) || o.leafs > 0, frameKey = 'steel|' + (o.frame_color || '#5a5d60'), wide = o.frame_width_ft || .17, deep = Math.min(.42, w.thickness_ft) / 2;
    const owner = item(isDoor ? 'Door ' + (o.tag || '') : 'Window ' + (o.tag || ''), [where && (w.kind === 'outside' ? 'Outside wall of ' : 'Between ') + where.replace(' and outside', '').replace(/^outside and /, ''), `${feet(o.width_ft)} wide, ${feet((data || o).height_ft)} high`, o.door_kind && 'Kind: ' + o.door_kind, o.above && 'Above the opening: ' + o.above.kind + (o.above.class === 'assumed' ? ' (assumed)' : ''), o.sill_ft > .3 && `Sill ${feet(o.sill_ft)} above the floor`, o.operable && 'Can be opened', o.note]);
    const bar = (a, b, c, d) => box('glazing', frameKey, owner, w.f, a, b, -deep, deep, c, d);
    bar(s0, s0 + wide, z0, z1); bar(s1 - wide, s1, z0, z1); bar(s0 + wide, s1 - wide, z1 - wide, z1);
    if (!isDoor || o.sill_ft > .3) bar(s0 + wide, s1 - wide, z0, z0 + wide);
    const verticals = (o.verticals_ft || []).map(v => s0 + v).filter(v => v > s0 + wide && v < s1 - wide), horizontals = (o.horizontals_ft || []).map(v => z0 + v).filter(v => v > z0 + wide && v < z1 - wide);
    if (!isDoor) {
      verticals.forEach(v => bar(v - wide / 2, v + wide / 2, z0, z1)); horizontals.forEach(v => bar(s0, s1, v - wide / 2, v + wide / 2));
      box('glazing', 'glass|', owner, w.f, s0 + wide, s1 - wide, -.04, .04, z0 + wide, z1 - wide);
      return;
    }
    const count = o.leafs || 1, top = horizontals.length ? horizontals[horizontals.length - 1] : z1 - wide, leafWidth = (s1 - s0 - 2 * wide) / count;
    if (horizontals.length) { bar(s0, s1, top - wide / 2, top + wide / 2); box('glazing', 'glass|', owner, w.f, s0 + wide, s1 - wide, -.04, .04, top + wide / 2, z1 - wide); }
    const kind = (o.door_kind || '').toLowerCase();
    if (/sliding/.test(kind) || /sliding/.test(o.type)) {                          // sliding panels in the plane of the wall, on two tracks (bi-parting: two panels that meet in the middle; triple: three that overlap)
      const inner = s1 - s0 - 2 * wide, panels = /triple/.test(kind) ? 3 : /bi-parting/.test(kind) || count > 1 ? 2 : 1, lap = panels === 3 ? .3 : 0, panelWidth = (inner + lap * (panels - 1)) / panels, rail = .2, bottom = z0 + .03;
      for (let i = 0; i < panels; i++) {
        const track = panels === 1 ? 0 : i % 2 ? .1 : -.1, f = { origin: [w.f.origin[0] - w.f.u[1] * track, w.f.origin[1] + w.f.u[0] * track], u: w.f.u }, p = s0 + wide + i * (panelWidth - lap), q = p + panelWidth, leaf = (key, a, b, c, d, t) => box('glazing', key, owner, f, a, b, -t, t, c, d);
        leaf(frameKey, p, p + rail, bottom, top, .07); leaf(frameKey, q - rail, q, bottom, top, .07); leaf(frameKey, p + rail, q - rail, bottom, bottom + .5, .07); leaf(frameKey, p + rail, q - rail, top - rail, top, .07); leaf('glass|', p + rail, q - rail, bottom + .5, top - rail, .03);
      }
      return;
    }
    if (/partition/.test(kind)) { box('glazing', 'paint|#d8d4ca', owner, w.f, s0 + wide, s1 - wide, -.12, .12, z0 + .03, top); return; }          // folding partition: a closed wall of panels
    for (let i = 0; i < count; i++) {                                              // swing leaves stand closed in the plane of the wall (pocket door: one closed leaf)
      const fromHinge = count === 2 ? i === 0 : o.hinge !== 'to', hinge = count === 2 ? (i ? s1 - wide : s0 + wide) : fromHinge ? s0 + wide : s1 - wide, sense = fromHinge ? 1 : -1;
      const f = { origin: [w.f.origin[0] + w.f.u[0] * hinge, w.f.origin[1] + w.f.u[1] * hinge], u: [w.f.u[0] * sense, w.f.u[1] * sense] }, leaf = (key, a, b, c, d, t) => box('glazing', key, owner, f, a, b, -t, t, c, d);
      if (o.leaf_glass) { const rail = .3; leaf(frameKey, 0, rail, z0 + .03, top, .07); leaf(frameKey, leafWidth - rail, leafWidth, z0 + .03, top, .07); leaf(frameKey, rail, leafWidth - rail, z0 + .03, z0 + .8, .07); leaf(frameKey, rail, leafWidth - rail, top - rail, top, .07); leaf('glass|', rail, leafWidth - rail, z0 + .8, top - rail, .03); } else leaf(finishKey(o.leaf_finish || 'wood', o.leaf_color || '#b98d5e'), 0, leafWidth, z0 + .03, top, .073);
      leaf('steel|#c9ccd0', leafWidth - .45, leafWidth - .12, z0 + 3.1, z0 + 3.2, .19);
    }
  }
  const monitorHoles = list(architecture, 'monitors').map(m => m.polygon);
  const inside = (p, polygon) => { let hit = false; for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) { const a = polygon[i], b = polygon[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit; } return hit; };
  const holesIn = polygon => monitorHoles.filter(h => h.every(p => inside(p, polygon)));
  list(architecture, 'rooms').forEach((r, i) => { const owner = item((r.name + ' ' + (r.number || '')).trim(), [Math.round(Math.abs(area(r.polygon))).toLocaleString('en-US') + ' ft²', r.floor_finish && 'Floor: ' + r.floor_finish], { room: i }); flat('floor', finishKey(r.floor_finish, r.floor_color || '#b9b4aa', 'carpet'), owner, r.polygon, .02, true); });
  const roofs = list(architecture, 'roofs');
  slab('floor', 'concrete|#c9c6bf', 'concrete|#bdbab3', item('Floor slab'), scene.outside_line, -.6, 0);
  list(architecture, 'ceilings').forEach(c => { const owner = item(c.name || 'Ceiling', [roomNames[c.room] || c.room, `${feet(c.height_ft)} above the floor`, c.type && c.type[0].toUpperCase() + c.type.slice(1)]); if (/open/.test(c.type)) return; if (!c.name) skirt('ceiling', 'paint|#e6e3dc', owner, c.polygon, c.height_ft, c.height_ft + .8); flat('ceiling', /tile/.test(c.type) ? 'ceiling|' + (c.color || '#f4f3ee') : /wood/.test(c.type) ? 'wood|' + (c.color || '#c79f6b') : 'paint|' + (c.color || '#f1efe9'), owner, c.polygon, c.height_ft + (c.z_bias || 0), false, c.holes || holesIn(c.polygon)); });
  list(architecture, 'columns').forEach(c => { const key = finishKey(c.finish, c.color || '#8c9094', c.finish ? 'paint' : 'steel'), size = [].concat(c.size_ft || .67), owner = item('Column', [c.shape && c.shape[0].toUpperCase() + c.shape.slice(1), size.map(v => (v * 12).toFixed(0) + ' in.').join(' x ')]), f = frame(c.at, c.rotation_deg), a = size[0] / 2, b = (size[1] || size[0]) / 2; c.shape === 'round' ? round('walls', key, owner, f, 0, 0, c.base_ft || 0, c.top_ft, a, a, 16) : box('walls', key, owner, f, -a, a, -b, b, c.base_ft || 0, c.top_ft); });
  // Where an outside wall stands beyond the edge of the roof deck (folded walls, saw-tooth walls), a flat strip joins the deck to the wall top: no gap between roof and walls.
  // The strip lies .06 ft under the deck and under the wall top, stretches 6 ft from the wall towards the deck, and a small triangle fills each corner between two strips. (The shape is an assumption: the drawings give the wall line and the deck edge, not the bay.)
  function capBays(r, owner) {
    const deck = r.deck_polygon, reach = 6, z = r.surface_ft - .06, key = 'concrete|#cfccc4', b = bucket('roof', key), strips = [];
    list(architecture, 'walls').filter(w => w.kind === 'outside' && (w.top_ft || 0) >= r.surface_ft - .3 && (w.base_ft || 0) <= 1).forEach(w => {
      const a = w.from, c = w.to, length = Math.hypot(c[0] - a[0], c[1] - a[1]); if (length < .2) return;
      const mid = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], covered = [a, mid, c].every(p => inside(p, deck)); if (covered) return;
      let n = [-(c[1] - a[1]) / length, (c[0] - a[0]) / length]; if (!inside([mid[0] + n[0] * reach, mid[1] + n[1] * reach], deck)) { n = [-n[0], -n[1]]; if (!inside([mid[0] + n[0] * reach, mid[1] + n[1] * reach], deck)) return; }
      strips.push({ a, c, n });
      const P = (p, k) => world([p[0] + n[0] * k, p[1] + n[1] * k, z]); quad(b, owner, P(a, 0), P(c, 0), P(c, reach), P(a, reach));
    });
    strips.forEach((s1, i) => strips.forEach((s2, j) => { if (j <= i) return; [s1.a, s1.c].forEach(p => [s2.a, s2.c].forEach(q => { if (Math.hypot(p[0] - q[0], p[1] - q[1]) < .4) triangle(b, owner, world([p[0], p[1], z]), world([p[0] + s1.n[0] * reach, p[1] + s1.n[1] * reach, z]), world([q[0] + s2.n[0] * reach, q[1] + s2.n[1] * reach, z])); })); }));
  }
  // the planted areas come from a raster: the edge is a staircase; the same outline with straight edges (Douglas-Peucker, 1.5 ft)
  function straighten(polygon, tolerance = 1.5) {
    const far = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1e-9; return Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / l; };
    const keep = (list, from, to, out) => { let worst = 0, at = -1; for (let i = from + 1; i < to; i++) { const d = far(list[i], list[from], list[to]); if (d > worst) { worst = d; at = i; } } if (worst > tolerance) { keep(list, from, at, out); out.push(list[at]); keep(list, at, to, out); } };
    let far0 = 0; polygon.forEach((p, i) => { if (Math.hypot(p[0] - polygon[0][0], p[1] - polygon[0][1]) > Math.hypot(polygon[far0][0] - polygon[0][0], polygon[far0][1] - polygon[0][1])) far0 = i; });
    const turned = [...polygon.slice(far0), ...polygon.slice(0, far0)], half = turned.length >> 1, out = [turned[0]];
    const first = turned.slice(0, half + 1), second = [...turned.slice(half), turned[0]]; keep(first, 0, first.length - 1, out); out.push(turned[half]); keep(second, 0, second.length - 1, out);
    return out.length >= 3 ? out : polygon;
  }
  roofs.forEach(r => {
    const owner = item(r.name || 'Main roof', [Math.round(Math.abs(area(r.deck_polygon))).toLocaleString('en-US') + ' ft²', r.edge_finish && 'Edge: ' + r.edge_finish]), holes = holesIn(r.deck_polygon), edgeKey = finishKey(r.edge_finish, r.edge_color || '#6a6d6f', 'metal');
    slab('roof', 'concrete|#cfccc4', 'concrete|#d6d3cb', owner, r.deck_polygon, r.underside_ft, r.surface_ft, holes);
    capBays(r, owner);
    const pad = r.deck_polygon, wide = .35, others = roofs.filter(o => o !== r && o.surface_ft > r.surface_ft - .3);
    pad.forEach((p, i) => {                                                      // no raised edge where a roof of the same height or a higher one follows
      const q = pad[(i + 1) % pad.length], length = Math.hypot(q[0] - p[0], q[1] - p[1]), f = { origin: p, u: [(q[0] - p[0]) / length, (q[1] - p[1]) / length] }, inward = area(pad) > 0 ? 1 : -1, steps = Math.max(1, Math.round(length / 1.5));
      const free = k => { const s = (k + .5) * length / steps, outer = [p[0] + f.u[0] * s + f.u[1] * inward * 1.2, p[1] + f.u[1] * s - f.u[0] * inward * 1.2]; return !others.some(o => inside(outer, o.deck_polygon)); };
      for (let from = 0, k = 0; k <= steps; k++) if (k === steps || !free(k)) { if (k > from) box('roof', edgeKey, owner, f, from * length / steps - .05, k * length / steps + .05, Math.min(-.05 * inward, wide * inward), Math.max(-.05 * inward, wide * inward), r.edge_base_ft || r.underside_ft - .05, r.edge_top_ft); from = k + 1; }
    });
    list(r, 'areas').forEach(a => { const kind = /plant|green|sedum/.test(a.surface) ? 'planted' : /gravel|stone|ballast/.test(a.surface) ? 'gravel' : /paver|concrete/.test(a.surface) ? 'tile' : /metal/.test(a.surface) ? 'metal' : 'paint', o = item(kind === 'planted' ? 'Planted roof' : 'Roof: ' + a.surface, [Math.round(a.area_ft2 || Math.abs(area(a.polygon))).toLocaleString('en-US') + ' ft²']), z = (a.z_ft || r.surface_ft) + .03, outline = kind === 'planted' ? straighten(a.polygon) : a.polygon, bedHoles = (a.holes || []).map(h => kind === 'planted' ? straighten(h) : h), holes = [...holesIn(a.polygon), ...bedHoles]; flat('roof', kind + '|' + (kind === 'planted' ? '#8aa56b' : a.color || { planted: '#9aa56a', gravel: '#c9c5bb', tile: '#b9b6ae', metal: '#8d9194', paint: '#d8d8d4' }[kind]), o, outline, z, true, holes); if (z > r.surface_ft + .1) [outline, ...bedHoles].forEach(p => skirt('roof', 'steel|#8b8f92', o, p, r.surface_ft, z)); });
    list(r, 'drains').forEach(d => round('roof', 'steel|#55585b', item('Roof drain'), frame(d.at), 0, 0, r.surface_ft, r.surface_ft + .35, .5, .35, 12));
  });
  list(architecture, 'monitors').forEach(m => {
    const openTop = !list(m, 'roof_faces').length, owner = item(openTop ? 'Roof screen ' + m.name : 'Roof monitor ' + m.name, [m.walls_finish && 'Walls: ' + m.walls_finish, openTop ? 'Open at the top, around the units on the roof' : 'Daylight from above the roof']), key = finishKey(m.walls_finish, m.color || '#8b8f92', 'metal'), roofVertices = m.roof_vertices, eave = p => { let best = null; roofVertices.forEach(v => { const d = Math.hypot(v[0] - p[0], v[1] - p[1]); if (!best || d < best[0] - .01 || (Math.abs(d - best[0]) <= .01 && v[2] < best[1])) best = [d, v[2]]; }); return best[1]; };
    const polygon = area(m.polygon) < 0 ? [...m.polygon].reverse() : m.polygon, reversed = polygon !== m.polygon, count = polygon.length;
    polygon.forEach((p, i) => {
      const q = polygon[(i + 1) % count], length = Math.hypot(q[0] - p[0], q[1] - p[1]), f = { origin: p, u: [(q[0] - p[0]) / length, (q[1] - p[1]) / length] }, thick = .5;
      // the top of the wall follows the roof: also at a valley or a ridge between two corners
      const tops = [[0, eave(p)], [length, eave(q)]]; roofVertices.forEach(v => { const dx = v[0] - p[0], dy = v[1] - p[1], s = dx * f.u[0] + dy * f.u[1]; if (s > .5 && s < length - .5 && Math.abs(dx * f.u[1] - dy * f.u[0]) < 1) tops.push([s, v[2]]); }); tops.sort((a, b) => a[0] - b[0]);
      const topAt = s => { const at = Math.min(s, length), k = Math.max(1, tops.findIndex(x => x[0] >= at - 1e-6)), [s0, z0] = tops[k - 1], [s1, z1] = tops[k]; return z0 + (z1 - z0) * (at - s0) / (s1 - s0); };
      const breaks = (s0, s1) => [s0, ...tops.map(x => x[0]).filter(s => s > s0 + .01 && s < s1 - .01), s1];
      const original = [reversed ? count - 1 - i : i, reversed ? (count - 2 - i + count) % count : (i + 1) % count];
      const openings = list(m, 'openings').filter(o => (o.side[0] === original[0] && o.side[1] === original[1]) || (o.side[1] === original[0] && o.side[0] === original[1])).map(o => { const forward = (o.side[0] === original[0]); return Object.assign({}, o, { offset_ft: forward ? o.offset_ft : length - o.offset_ft - o.width_ft }); }).sort((a, b) => a.offset_ft - b.offset_ft);
      const part = (s0, s1, z0At, z1At) => { if (s1 - s0 < .01) return; const b = bucket('monitors', key), b2 = bucket('monitors', openTop ? key : 'paint|#f0eee8'), P = (s, t, z) => place(f, s, t, z), a = z1At(s0), c = z1At(s1), a0 = z0At(s0), c0 = z0At(s1); if (Math.max(a - a0, c - c0) < .01) return; quad(b, owner, P(s0, 0, a0), P(s1, 0, c0), P(s1, 0, c), P(s0, 0, a)); quad(b2, owner, P(s1, thick, c0), P(s0, thick, a0), P(s0, thick, a), P(s1, thick, c)); quad(b, owner, P(s0, thick, a), P(s0, 0, a), P(s1, 0, c), P(s1, thick, c)); quad(b2, owner, P(s0, 0, a0), P(s0, thick, a0), P(s1, thick, c0), P(s1, 0, c0)); quad(b2, owner, P(s0, thick, a0), P(s0, 0, a0), P(s0, 0, a), P(s0, thick, a)); quad(b2, owner, P(s1, 0, c0), P(s1, thick, c0), P(s1, thick, c), P(s1, 0, c)); };
      const piece = (s0, s1, z0At, z1At) => { if (s1 - s0 < .01) return; const stops = breaks(s0, s1); for (let k = 1; k < stops.length; k++) part(stops[k - 1], stops[k], z0At, z1At); };
      let at = 0; const base = () => m.base_ft;
      openings.forEach(o => {
        const s0 = Math.max(0, o.offset_ft), s1 = Math.min(length, o.offset_ft + o.width_ft), z0 = o.sill_ft, head = s => Math.max(z0 + .5, Math.min(o.sill_ft + o.height_ft, topAt(s) - .3)); piece(at, s0, base, topAt); piece(s0, s1, base, () => z0); piece(s0, s1, head, topAt); at = s1;
        const pane = item('Window of roof monitor ' + m.name, [`${feet(o.width_ft)} wide, up to ${feet(o.height_ft)} high`]), frameKey = 'steel|' + (o.frame_color || '#5a5d60'), w = .17, bar = (a, b, c, d) => box('monitors', frameKey, pane, f, a, b, .08, .45, c, d);
        bar(s0, s0 + w, z0, head(s0)); bar(s1 - w, s1, z0, head(s1)); bar(s0, s1, z0, z0 + w); (o.verticals_ft || []).filter(v => v > .3 && v < s1 - s0 - .3).forEach(v => bar(s0 + v - w / 2, s0 + v + w / 2, z0, head(s0 + v))); (o.horizontals_ft || []).forEach(v => bar(s0, s1, z0 + v - w / 2, z0 + v + w / 2));
        const stops = breaks(s0, s1), glass = bucket('monitors', 'glass|'), rail = bucket('monitors', frameKey); for (let k = 1; k < stops.length; k++) { const a = stops[k - 1], c = stops[k], P = (s, t, z) => place(f, s, t, z); quad(glass, pane, P(a, .26, z0 + w), P(c, .26, z0 + w), P(c, .26, head(c) - w), P(a, .26, head(a) - w)); quad(glass, pane, P(c, .27, z0 + w), P(a, .27, z0 + w), P(a, .27, head(a) - w), P(c, .27, head(c) - w)); [[a, c, .08], [c, a, .45]].forEach(([x, y, t]) => quad(rail, pane, P(x, t, head(x) - w), P(y, t, head(y) - w), P(y, t, head(y)), P(x, t, head(x)))); quad(rail, pane, P(a, .45, head(a) - w), P(a, .08, head(a) - w), P(c, .08, head(c) - w), P(c, .45, head(c) - w)); }
      });
      piece(at, length, base, topAt);
    });
    const thickness = .7, skin = bucket('monitors', finishKey(m.roof_finish || m.roof_surface, m.roof_color || '#9a9da0', 'metal')), under = bucket('monitors', 'paint|#f0eee8');
    list(m, 'roof_faces').forEach(face => { const points = face.map(i => world(roofVertices[i])); const n = new T.Vector3().subVectors(points[1], points[0]).cross(new T.Vector3().subVectors(points[2], points[0])); if (n.y < 0) points.reverse(); for (let i = 1; i < points.length - 1; i++) { const lift = p => p.clone().setY(p.y + thickness); triangle(skin, owner, lift(points[0]), lift(points[i]), lift(points[i + 1])); triangle(under, owner, points[0], points[i + 1], points[i]); } points.forEach((p, i) => { const q = points[(i + 1) % points.length]; quad(skin, owner, p, q, q.clone().setY(q.y + thickness), p.clone().setY(p.y + thickness)); }); });
    if (m.sunscreen && m.sunscreen.slats) m.sunscreen.slats.forEach(s => sweep('monitors', 'steel|#a9adb0', owner, s, .12, .5));
  });

  // ---------- outside
  const siteLift = { pavement: -.83, lawn: -.75, 'planting bed': -.5, 'street edge': -.76, street: -.72, 'street line': -.68, drive: -.72, parking: -.72, sidewalk: -.6, patio: -.58, curb: -.55, 'parking stripe': -.66, 'field line': -.66, 'sports field': -.74, track: -.73, playground: -.71 };
  const around = scene.surroundings || {}, trees = [], siteOwner = {}, siteAreas = [];
  const outlineDistance = p => { const line = scene.outside_line; let best = Infinity; line.forEach((a, i) => { const b = line[(i + 1) % line.length], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)); }); return inside(p, line) ? 0 : best; };      // feet from the building outline       // siteAreas: outline and level of each flat shape on the ground
  const flatKey = { 'street edge': 'paint|#b9b6ac', street: 'paint|#5b5f63', 'street line': 'paint|#e3c552', sidewalk: 'paint|#c8c4ba', pavement: 'paint|#b4b0a6', 'sports field': 'paint|#6fa04c', track: 'paint|#b8624d', playground: 'paint|#b39a72', 'field line': 'paint|#f1f1ea' };
  const reach = (around.area_margin_ft || 60) + 25, farOut = polygon => polygon.some(p => outlineDistance(p) > reach - 1);          // the ground plate reaches this far from the outline: nothing is placed beyond it
  [...list(architecture, 'site'), ...list(around, 'site')].forEach(s => {
    if (s.kind === 'tree') { trees.push(s); return; }
    if (!s.polygon || s.polygon.length < 3 || farOut(s.polygon)) return;                    // only the area around the building
    const key = flatKey[s.kind] || { lawn: 'grass|' + (s.color || '#5f7038'), 'planting bed': 'planted|#8aa56b', drive: 'asphalt|' + (s.color || '#6f7071'), parking: 'asphalt|' + (s.color || '#6a6b6c'), patio: 'paving|#b5b1a7', curb: 'paving|#b3afa5', 'parking stripe': 'paint|' + (s.color || '#dcdcd6') }[s.kind] || 'paving|#b9b5ab';
    const owner = siteOwner[s.kind] != null && flatKey[s.kind] ? siteOwner[s.kind] : (siteOwner[s.kind] = item(s.kind[0].toUpperCase() + s.kind.slice(1))), z = s.level_ft != null ? s.level_ft : siteLift[s.kind] == null ? -.6 : siteLift[s.kind];
    const bed = /planting bed|lawn/.test(s.kind), outline = bed ? straighten(s.polygon) : s.polygon, outlineHoles = bed && s.holes ? s.holes.map(h => straighten(h)) : s.holes; siteAreas.push({ polygon: outline, z });
    flat('site', key + '|flat', owner, outline, z, true, outlineHoles); if (/sidewalk|patio|curb|planting bed|street|pavement|drive|parking/.test(s.kind) && s.kind !== 'street line') skirt('site', key + '|flat', owner, outline, -.95, z);
  });
  list(architecture, 'exterior').forEach(e => {
    const owner = item(e.kind[0].toUpperCase() + e.kind.slice(1), [e.material && 'Material: ' + e.material]), key = finishKey(e.material, e.color || '#8d9194', 'metal'), polygon = e.polygon || (Array.isArray(e.vertices) ? e.vertices.map(v => [v[0], v[1]]) : null), z = e.z_ft || 0, h = e.height_ft || .5;
    if ((e.path && farOut(e.path)) || (polygon && farOut(polygon)) || (e.at && farOut([e.at]))) return;                  // only the area around the building
    if (e.at && /bollard/.test(e.kind) && e.size_ft && e.size_ft[0] > 1.5) { ball('site', key, owner, world([e.at[0], e.at[1], z - .65 + e.size_ft[2] / 2]), e.size_ft[0] / 2, 1, true); return; }
    if (e.at && /light pole/.test(e.kind)) { const f = frame(e.at, e.rotation_deg), top = z + e.size_ft[2]; round('site', key, owner, f, 0, 0, z - .8, top, .28, .2, 10); box('site', key, owner, f, -.2, 2.2, -.35, .35, top - .1, top + .25); return; }
    if (e.at && /flagpole/.test(e.kind)) { const f = frame(e.at, e.rotation_deg), top = z + ((e.size_ft && e.size_ft[2]) || 25); round('site', 'steel|#c9cdd0', owner, f, 0, 0, z, top, .2, .1, 10); ball('site', 'steel|#c9a94e', owner, world([e.at[0], e.at[1], top + .2]), .25, 1); return; }
    if (e.at && /bike rack/.test(e.kind)) { const a = e.size_ft[0] / 2, up = e.size_ft[2], turn = (e.rotation_deg || 0) * Math.PI / 180, at = (x, h2) => [e.at[0] + x * Math.cos(turn), e.at[1] + x * Math.sin(turn), z + h2]; sweep('site', key, owner, [at(-a, 0), at(-a, up * .7), at(-a * .7, up), at(a * .7, up), at(a, up * .7), at(a, 0)], .2, .2, 8); return; }
    if (e.path && /wall/.test(e.kind)) {                                                                                  // a low wall stands on the ground: a block of its width from the ground to its top
      const half = (e.width_ft || 1) / 2, base = -.95, top = z + h;
      const onPlate = p => outlineDistance(p) <= reach - 4;              // a wall piece is drawn only where the ground plate is: no wall in the air beyond it
      e.path.slice(1).forEach((q, i) => { const p0 = e.path[i], count = Math.max(1, Math.ceil(Math.hypot(q[0] - p0[0], q[1] - p0[1]) / 6)); for (let k = 0; k < count; k++) {
        const a0 = [p0[0] + (q[0] - p0[0]) * k / count, p0[1] + (q[1] - p0[1]) * k / count], b0 = [p0[0] + (q[0] - p0[0]) * (k + 1) / count, p0[1] + (q[1] - p0[1]) * (k + 1) / count]; if (!onPlate([(a0[0] + b0[0]) / 2, (a0[1] + b0[1]) / 2])) continue;
        const length = Math.hypot(b0[0] - a0[0], b0[1] - a0[1]) || 1, nx = -(b0[1] - a0[1]) / length * half, ny = (b0[0] - a0[0]) / length * half, ext = k < count - 1 ? .05 : 0; const color = 'concrete|' + (e.color || '#a9a7a0');
        slab('site', color, color, owner, [[a0[0] + nx, a0[1] + ny], [b0[0] + nx, b0[1] + ny], [b0[0] - nx, b0[1] - ny], [a0[0] - nx, a0[1] - ny]], base, top); } });
    } else if (e.path) sweep('site', key, owner, e.path, e.width_ft || .2, h); else if (polygon && polygon.length > 2) slab('site', key, key, owner, polygon, z, z + h); else if (e.at && e.size_ft) box('site', key, owner, frame(e.at, e.rotation_deg), -e.size_ft[0] / 2, e.size_ft[0] / 2, -e.size_ft[1] / 2, e.size_ft[1] / 2, z, z + (e.size_ft[2] || h));
  });

  // ---------- letters on a wall or a roof edge: from and to = the two ends (left and right for a person who reads it), ☼ = a yellow flower
  const signs = list(architecture, 'signs').map(s => {
    const long = Math.hypot(s.to[0] - s.from[0], s.to[1] - s.from[1]), high = s.height_ft * 1.7, canvas = document.createElement('canvas'), pen = canvas.getContext('2d'); canvas.width = 2048; canvas.height = Math.round(2048 * high / long);
    const n = canvas.height, letter = n / 1.7 / .72, parts = s.text.split(/(☼)/); pen.font = `600 ${letter}px "Gill Sans", "Gill Sans MT", "Trebuchet MS", sans-serif`; pen.fillStyle = s.color || '#f4f3ee'; pen.textBaseline = 'alphabetic';
    const wide = p => p === '☼' ? letter * .78 : pen.measureText(p).width, total = parts.reduce((sum, p) => sum + wide(p), 0), fit = Math.min(1, 2048 / total); pen.scale(fit, 1); let x = 0;
    parts.forEach(p => { if (p === '☼') { const cx = x + wide(p) / 2, cy = n * .5; for (let i = 0; i < 18; i++) { pen.save(); pen.translate(cx, cy); pen.rotate(i * Math.PI / 9); pen.fillStyle = i % 2 ? '#e9b32a' : '#f3c843'; pen.beginPath(); pen.ellipse(letter * .3, 0, letter * .2, letter * .08, 0, 0, 7); pen.fill(); pen.restore(); } pen.fillStyle = '#7a5a26'; pen.beginPath(); pen.arc(cx, cy, letter * .19, 0, 7); pen.fill(); pen.fillStyle = s.color || '#f4f3ee'; } else pen.fillText(p, x, n * .5 + letter * .36); x += wide(p); });
    const t = new T.CanvasTexture(canvas); t.encoding = T.sRGBEncoding; t.anisotropy = 8; const a = world([...s.from, s.z_ft - high / 2 + s.height_ft / 2]), b = world([...s.to, s.z_ft - high / 2 + s.height_ft / 2]), out = new T.Vector3(0, 1, 0).cross(a.clone().sub(b)).normalize().multiplyScalar(.5); a.add(out); b.add(out);
    const g = new T.BufferGeometry(), c = b.clone(), d = a.clone(); c.y += high; d.y += high; g.setAttribute('position', new T.Float32BufferAttribute([a, b, c, a, c, d].flatMap(p => [p.x, p.y, p.z]), 3)); g.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2)); g.computeVertexNormals(); return [g, t];
  });

  // ---------- furniture and fixtures
  const legs = (key, owner, f, a, b, z, t) => [[-a, -b], [a, -b], [a, b], [-a, b]].forEach(([x, y]) => box('furniture', key, owner, f, x - (x > 0 ? t : 0), x + (x > 0 ? 0 : t), y - (y > 0 ? t : 0), y + (y > 0 ? 0 : t), 0, z));
  const drawFurniture = {
    shelf(o, f, a, b, h, color) { const key = 'wood|' + (color || '#c9a878'), levels = Math.max(2, Math.round((h - .3) / 1.12)), gap = (h - .3) / levels, sides = b > .75 ? [-1, 1] : [1], bays = Math.max(1, Math.round(2 * a / 3)); for (let i = 0; i <= bays; i++) { const x = -a + 2 * a * i / bays; box('furniture', key, o, f, x - .04, x + .04, -b, b, 0, h); } for (let l = 0; l <= levels; l++) box('furniture', key, o, f, -a, a, -b, b, .25 + l * gap - .05, .25 + l * gap); if (sides.length === 1) box('furniture', key, o, f, -a, a, -b, -b + .05, 0, h); for (let l = 0; l < levels; l++) sides.forEach(s => { const z0 = .26 + l * gap, z1 = z0 + gap * .78, t0 = sides.length === 1 ? -b + .1 : s < 0 ? -b + .08 : .04, t1 = sides.length === 1 ? b - .1 : s < 0 ? -.04 : b - .08, d = bucket('furniture', 'books|#ffffff'), P = (x, t, z) => place(f, x, t, z), shift = random() * 3, u0 = shift, u1 = shift + 2 * a - .1, face = s < 0 ? t0 : t1; const A = P(-a + .05, face, z0), B = P(a - .05, face, z0), C = P(a - .05, face, z1), D = P(-a + .05, face, z1), uv = [[u0, 0], [u1, 0], [u1, 3], [u0, 3]]; s < 0 ? quad(d, o, A, B, C, D, null, uv) : quad(d, o, B, A, D, C, null, [uv[1], uv[0], uv[3], uv[2]]); quad(bucket('furniture', 'paint|#d9d2c0'), o, P(-a + .05, t0, z1), P(a - .05, t0, z1), P(a - .05, t1, z1), P(-a + .05, t1, z1)); }); },
    table(o, f, a, b, h, color) { box('furniture', 'wood|' + (color || '#caa576'), o, f, -a, a, -b, b, h - .12, h); legs('steel|#4d5053', o, f, a - .2, b - .2, h - .12, .12); },
    drum(o, f, a, b, h, color) { round('furniture', 'steel|' + (color || '#caa576'), o, f, 0, 0, .15, h - .12, a * .82, a * .82, 40); round('furniture', 'plastic|' + (color || '#caa576'), o, f, 0, 0, h - .12, h, a, a, 40); },
    chair(o, f, a, b, h, color) { const key = 'plastic|' + (color || '#4d6f7d'), seat = Math.min(1.5, h * .52); box('furniture', key, o, f, -a, a, -b, b, seat - .12, seat); box('furniture', key, o, f, -a, a, -b, -b + .12, seat + .25, h); legs('steel|#5b5e61', o, f, a - .05, b - .05, seat - .1, .07); },
    lounge(o, f, a, b, h, color) { const key = 'fabric|' + (color || '#7b8a5b'), arm = Math.min(.45, a * .3); box('furniture', key, o, f, -a, a, -b, b, .35, 1.35); box('furniture', key, o, f, -a, a, -b, -b + .6, 1.35, Math.max(h, 2.4)); box('furniture', key, o, f, -a, -a + arm, -b, b, 1.35, 2); box('furniture', key, o, f, a - arm, a, -b, b, 1.35, 2); legs('steel|#4d5053', o, f, a - .1, b - .1, .35, .12); },
    counter(o, f, a, b, h, color) { box('furniture', 'wood|' + (color || '#bf9a6a'), o, f, -a + .06, a - .06, -b + .06, b - .06, .3, h - .13); box('furniture', 'paint|#3f4244', o, f, -a + .2, a - .2, -b + .2, b - .2, 0, .3); box('furniture', 'tile|#e6e3dc', o, f, -a, a, -b, b, h - .13, h); },
    desk(o, f, a, b, h, color) { drawFurniture.table(o, f, a, b, h, color); drawFurniture.screen(o, f, h); },
    screen(o, f, h) { box('furniture', 'plastic|#1d1f21', o, f, -.85, .85, -.05, .05, h + .35, h + 1.35); box('furniture', 'steel|#6f7377', o, f, -.08, .08, -.12, 0, h, h + .5); box('furniture', 'steel|#6f7377', o, f, -.4, .4, -.35, .2, h, h + .04); },
    block(o, f, a, b, h, color) { box('furniture', 'metal|' + (color || '#9aa0a5'), o, f, -a, a, -b, b, 0, h); }
  };
  list(architecture, 'furniture').forEach(x => {
    const kind = x.kind.toLowerCase(), size = x.size_ft || [2, 2, 2.5], owner = item(x.kind[0].toUpperCase() + x.kind.slice(1)), draw = /drum/.test(kind) ? 'drum' : /shel|stack|bookcase/.test(kind) ? 'shelf' : /lounge|sofa|bench|ottoman/.test(kind) ? 'lounge' : /chair|stool/.test(kind) ? 'chair' : /computer/.test(kind) || /desk/.test(kind) ? 'desk' : /counter|casework|cabinet|millwork/.test(kind) ? 'counter' : /table/.test(kind) ? 'table' : 'block';
    drawFurniture[draw](owner, frame(x.at, x.rotation_deg), size[0] / 2, size[1] / 2, size[2] || 2.5, x.color);
  });
  list(architecture, 'plumbing_fixtures').forEach(x => {
    const kind = x.kind.toLowerCase(), owner = item(x.kind[0].toUpperCase() + x.kind.slice(1)), f = frame(x.at, x.rotation_deg), size = x.size_ft || [1.6, 1.6, 2.8], a = size[0] / 2, b = size[1] / 2, china = 'plastic|#fbfbf8', put = (key, ...p) => box('plumbing', key, owner, f, ...p);
    if (/toilet|water closet/.test(kind)) { round('plumbing', china, owner, f, 0, .15, .1, 1.35, .42, .62, 16); put(china, -.8, .8, -b, -b + .55, 1.2, 2.5); } else if (/urinal/.test(kind)) { put(china, -.55, .55, -b, -b + .9, 1.6, 4); } else if (/heater/.test(kind)) { round('plumbing', 'paint|#cfd2d4', owner, f, 0, 0, .2, size[2] || 5, a, a, 18); } else if (/fountain|cooler/.test(kind)) { put('steel|#c9ccd0', -a, a, -b, b, 2.3, 3.3); } else if (/mop/.test(kind)) { put(china, -a, a, -b, b, 0, .9); } else { put('steel|#c9ccd0', -a, a, -b, b, 2.45, 2.85); put('steel|#e3e6e8', -.05, .05, -b + .1, -b + .2, 2.85, 3.5); }
  });

  // ---------- HVAC
  const zoneByUnit = {}; zones.forEach((z, i) => { zoneByUnit[z.unit] = i; });
  const inches = size => [].concat(size || []).map(v => Math.round(v * 10) / 10 + ' in.').join(' x ');
  list(services, 'equipment').forEach(e => {
    const kind = e.kind.toLowerCase(), size = e.size_ft || [3, 2, 1], [a, b, h] = [size[0] / 2, size[1] / 2, size[2]], z = e.base_ft, f = frame(e.at, e.rotation_deg), owner = item(e.tag || e.kind, [e.kind[0].toUpperCase() + e.kind.slice(1), [e.maker, e.model].filter(Boolean).join(' '), ...(e.facts || []), e.where && 'Location: ' + e.where, size.length === 3 && `Size: ${size.map(feet).join(' x ')}`], { unit: e.tag, zone: zoneByUnit[e.tag], at: [e.at[0], e.at[1], z + h / 2] }), put = (key, ...p) => box('equipment', key, owner, f, ...p);
    const below = roofs.filter(r => inside(e.at, r.deck_polygon)).map(r => r.surface_ft).filter(s => s < z - .1 && s > z - 3);
    if (below.length) put('steel|#8a8f93', -a + .15, a - .15, -b + .15, b - .15, Math.max(...below), z);          // curb between the roof and the unit
    if (/vav box/.test(kind)) {
      put('duct|#cfd5d8', -a, a, -b, b, z, z + h); put('paint|#b9c0c4', -a * .3, a * .3, b, b + .35, z + h * .15, z + h * .85); put('paint|#d98e2b', a * .45, a - .1, -b - .3, -b, z + h * .1, z + h * .9);
    } else if (/hood/.test(kind)) {
      put('steel|#c9ccd0', -a, a, -b, b, z, z + .5); put('steel|#d4d7da', -a * .85, a * .85, -b * .85, b * .85, z + .5, z + h); put('louver|#8e9194', -a + .2, a - .2, -b + .2, b - .2, z - .02, z);
    } else if (/outdoor air unit|rooftop|make-up air/.test(kind)) {
      put('steel|#6d7174', -a, a, -b, b, z - .0, z + .35); put('panel|#c4cacd', -a + .05, a - .05, -b + .05, b - .05, z + .35, z + h); put('steel|#9ea5a9', -a, a, -b, b, z + h, z + h + .12);
      const doors = Math.max(2, Math.round(2 * a / 2.6)); for (let i = 0; i < doors; i++) { const x0 = -a + .25 + i * (2 * a - .5) / doors, x1 = x0 + (2 * a - .5) / doors - .15; [[b - .06, b + .04], [-b - .04, -b + .06]].forEach(([t0, t1]) => { put('paint|#d6dbdd', x0, x1, t0, t1, z + .6, z + h - .25); put('steel|#3e4245', x1 - .3, x1 - .15, t0 - .06, t1 + .06, z + h * .5, z + h * .5 + .5); }); }
      put('louver|#9aa1a5', -a - .9, -a, -b + .5, b - .5, z + h * .42, z + h - .4); put('paint|#c4cacd', -a - 1.1, -a, -b + .4, b - .4, z + h - .4, z + h - .28);
      const rows = b > 3 ? 2 : 1, perRow = Math.max(1, Math.min(3, Math.floor(2 * a * .55 / 3.2))), radius = Math.min(1.5, b * .8 / rows);                 // condenser fans on the top, at the end away from the air intake
      for (let i = 0; i < perRow; i++) for (let j = 0; j < rows; j++) { const x = a - .3 - radius - i * (2 * radius + .35), y = rows > 1 ? (j ? 1 : -1) * b * .47 : 0; round('equipment', 'steel|#4a4e51', owner, f, x, y, z + h + .12, z + h + .55, radius, radius, 22); round('equipment', 'coil|#777c80', owner, f, x, y, z + h + .55, z + h + .6, radius * .95, radius * .95, 22); }
    } else if (/outdoor unit/.test(kind)) {
      const fans = Math.max(1, Math.round(2 * a / 2.4)), wide = 2 * a / fans; put('concrete|#b9b6ae', -a - .3, a + .3, -b - .3, b + .3, z - .35, z);
      put('paint|#dcdacf', -a, a, -b, b, z, z + .5); put('paint|#dcdacf', -a, a, -b, b, z + h - .75, z + h); put('coil|#8b8f92', -a + .06, a - .06, -b + .06, b - .06, z + .5, z + h - .75); for (const x of [-a, a]) for (const y of [-b, b]) put('paint|#dcdacf', x - (x > 0 ? .22 : 0), x + (x > 0 ? 0 : .22), y - (y > 0 ? .22 : 0), y + (y > 0 ? 0 : .22), z, z + h);
      for (let i = 0; i < fans; i++) { const x = -a + wide * (i + .5), r = Math.min(wide, 2 * b) * .4; round('equipment', 'plastic|#2d3033', owner, f, x, 0, z + h, z + h + .3, r + .1, r + .1, 24); round('equipment', 'coil|#84888b', owner, f, x, 0, z + h + .3, z + h + .34, r, r, 24); if (i) put('steel|#8d8b83', -a + wide * i - .03, -a + wide * i + .03, -b - .02, b + .02, z, z + h); }
    } else if (/cassette/.test(kind)) {
      put('paint|#f4f4f0', -a, a, -b, b, z, z + .12); put('duct|#c7ccd0', -a + .2, a - .2, -b + .2, b - .2, z + .12, z + h); put('louver|#c9ccce', -a * .5, a * .5, -b * .5, b * .5, z - .02, z);
    } else if (/wall|split system indoor/.test(kind) && !/heater/.test(kind)) {
      put('plastic|#f6f6f2', -a, a, -b, b, z, z + h); put('louver|#b9bcbe', -a + .15, a - .15, b, b + .02, z + .08, z + h * .3);
    } else if (/exhaust fan/.test(kind)) {
      round('equipment', 'steel|#b4b9bc', owner, f, 0, 0, z, z + h * .35, a * .6, a * .6, 20); round('equipment', 'steel|#c3c8cb', owner, f, 0, 0, z + h * .35, z + h, a, a * .55, 20);
    } else if (/heater/.test(kind) && !/water/.test(kind)) {
      put('paint|#d9d6cf', -a, a, -b, b, z, z + h); put('louver|#6f7377', -a + .15, a - .15, -b + .15, b - .15, z - .02, z); put('louver|#6f7377', -a + .15, a - .15, b, b + .03, z + h * .15, z + h * .85);
    } else if (/water heater/.test(kind)) { round('equipment', 'paint|#cfd2d4', owner, f, 0, 0, z, z + h, a, a, 20);
    } else if (/tank/.test(kind)) { round('equipment', 'paint|#4b87b8', owner, f, 0, 0, z, z + h, a, a, 18);
    } else if (/condensate pump/.test(kind)) { put('plastic|#d9dcdd', -a, a, -b, b, z, z + h);
    } else if (/pump/.test(kind)) { round('equipment', 'paint|#8d2f2a', owner, f, 0, 0, z, z + h, a * .7, a * .7, 14); put('steel|#6f7377', -a, a, -.08, .08, z + h * .3, z + h * .3 + .16);
    } else if (/drain/.test(kind)) { put('paint|#e9e9e4', -a, a, -b, b, z, z + h);
    } else if (/meter|backflow|valve/.test(kind)) { put('steel|#b08d4a', -a, a, -b * .5, b * .5, z + h * .2, z + h * .8); round('equipment', 'steel|#7e858a', owner, f, 0, 0, z, z + h, Math.min(a, b) * .5, Math.min(a, b) * .5, 12);
    } else if (/selector|branch/.test(kind)) { put('duct|#d3d7da', -a, a, -b, b, z, z + h); const ports = Math.max(2, Math.round(2 * a / .45)); for (let i = 0; i < ports; i++) round('equipment', 'steel|#b87333', owner, frame(e.at, e.rotation_deg), -a + .2 + i * (2 * a - .4) / Math.max(1, ports - 1), b * .7, z + h, z + h + .12, .06, .06, 8);
    } else {                                                                     // ducted indoor unit: cabinet, filter side, supply opening, control box
      put('duct|#cfd5d8', -a, a, -b, b, z, z + h); put('steel|#7e858a', -a, a, b - .02, b + .12, z + .06, z + h - .06); put('coil|#6d7377', -a + .1, a - .1, -b - .06, -b + .02, z + .08, z + h - .08); put('paint|#b9c0c4', a, a + .28, -b * .55, b * .55, z + .1, z + h - .1); put('plastic|#1f6fb5', -a * .32, a * .32, -b * .2, b * .2, z - .012, z);
      for (const x of [-a + .15, a - .15]) for (const y of [-b + .15, b - .15]) round('equipment', 'steel|#8d9398', owner, f, x, y, z + h, z + h + .9, .025, .025, 5);
    }
  });
  const ductLayer = system => /return|relief/.test(system) ? 'return' : /outdoor|outside/.test(system) ? 'outdoorair' : /exhaust/.test(system) ? 'exhaust' : 'supply';
  const ductTitle = { supply: 'Supply duct', return: 'Return duct', outdoorair: 'Outdoor air duct', exhaust: 'Exhaust duct' };
  list(services, 'ducts').forEach(d => {
    const name = ductLayer(d.system.toLowerCase()), size = [].concat(d.size_in || 8), owner = item(ductTitle[name], [d.unit && 'Unit: ' + d.unit, (/flex/.test(d.shape) ? 'Flexible, ' : /round/.test(d.shape) ? 'Round, ' : 'Rectangular, ') + inches(size)], { unit: d.unit }), isRound = /round|flex/.test(d.shape);
    sweep(name, /flex/.test(d.shape) ? 'metal|#b9bfc3' : 'duct|#d2d8dc', owner, d.path, size[0] / 12, (size[1] || size[0]) / 12, isRound, /flex/.test(d.shape) ? 0 : isRound ? 6 : 4.5);
  });
  list(services, 'air_devices').forEach(x => {
    const kind = x.kind.toLowerCase(), size = [].concat(x.size_in || 24), a = size[0] / 24, b = (size[1] || size[0]) / 24, f = frame(x.at, x.rotation_deg), z = x.z_ft, owner = item(x.kind[0].toUpperCase() + x.kind.slice(1) + (x.tag ? ' ' + x.tag : ''), [x.cfm && x.cfm + ' cfm', x.unit && 'Unit: ' + x.unit, 'Size: ' + inches(size)], { unit: x.unit }), put = (key, ...p) => box('outlets', key, owner, f, ...p);
    if (/slot|linear/.test(kind)) { put('paint|#f2f1ec', -a, a, -b, b, z - .03, z + .05); const slots = Math.max(1, Math.round(b * 24 / 2)); for (let i = 0; i < slots; i++) { const t = -b + (i + .5) * 2 * b / slots; put('plastic|#26282a', -a + .05, a - .05, t - .03, t + .03, z - .04, z - .025); } return; }
    if (/louver/.test(kind)) { put('louver|#aab0b4', -a, a, -b, b, z - .1, z + .6); return; }
    if (/return|exhaust|transfer/.test(kind)) { put('paint|#f2f1ec', -a, a, -b, b, z - .04, z + .05); const bars = Math.max(4, Math.round(b * 2 * 9)); for (let i = 0; i < bars; i++) { const t = -b + .1 + (i + .5) * (2 * b - .2) / bars; put('plastic|#5e6265', -a + .1, a - .1, t - .025, t + .025, z - .055, z - .04); } return; }
    put('paint|#f6f5f1', -a, a, -b, b, z - .03, z + .05);
    [.8, .55, .3].forEach((k, i) => { put('plastic|#8f9396', -a * k, a * k, -b * k, b * k, z - .05 - i * .025, z - .03 - i * .025); put('paint|#fbfaf6', -a * (k - .07), a * (k - .07), -b * (k - .07), b * (k - .07), z - .06 - i * .025, z - .05 - i * .025); });
  });
  const pipeColor = system => /refrig/.test(system) ? '#2f3335' : /condens/.test(system) ? '#e9e9e4' : /hot/.test(system) ? '#b8623c' : /cold|water/.test(system) ? '#4b87b8' : /gas/.test(system) ? '#d9b52c' : /sprink|fire/.test(system) ? '#a8322b' : '#7b7f82';
  list(services, 'pipes').forEach(p => { const system = p.system.toLowerCase(), owner = item(p.system[0].toUpperCase() + p.system.slice(1) + ' pipe', [p.unit && 'Unit: ' + p.unit, p.diameter_in && p.diameter_in + ' in.'], { unit: p.unit }), wide = Math.max(.09, (p.diameter_in || 1) / 12 + (/refrig/.test(system) ? .1 : 0)); sweep('pipes', 'plastic|' + pipeColor(system), owner, p.path, wide, wide, 8); });
  list(services, 'lights').forEach(l => {
    const layerOf = /bollard|pole|^linear$/.test(l.kind) ? 'site' : 'lights';                // lamps that stand outside belong to the ground and the trees: they are never seen floating without them
    if (l.kind === 'linear') {                                                         // tape light run on the plaza: surface mounted on the concrete (E7.0); drawn on the ground where the plans put it, not at all when it is not on a ground shape
      const lengthHalf = l.size_ft[0] / 2, turn = (l.rotation_deg || 0) * Math.PI / 180, ends = [[l.at[0] - lengthHalf * Math.cos(turn), l.at[1] - lengthHalf * Math.sin(turn)], [l.at[0] + lengthHalf * Math.cos(turn), l.at[1] + lengthHalf * Math.sin(turn)]];
      const ground = siteAreas.filter(a => ends.every(e => inside(e, a.polygon))).map(a => a.z); if (!ground.length) return;
      const owner = item('Light ' + (l.tag || ''), ['Tape light', l.watts && l.watts + ' W']), f = frame(l.at, l.rotation_deg), level = Math.max(...ground) + .02;
      box(layerOf, 'paint|#e9e8e3', owner, f, -lengthHalf, lengthHalf, -.08, .08, level, level + .05); return;
    }
    const kind = l.kind.toLowerCase(), size = l.size_ft || [2, 2, .3], [a, b, h] = [size[0] / 2, (size[1] || size[0]) / 2, size[2] || .3], f = frame(l.at, l.rotation_deg), z = l.z_ft, owner = item('Light ' + (l.tag || ''), [l.kind[0].toUpperCase() + l.kind.slice(1), l.watts && l.watts + ' W', l.emergency && 'Also emergency light']), put = (key, ...p) => box(layerOf, key, owner, f, ...p);
    if (/exit/.test(kind)) { put('steel|#5d6165', -a, a, -b, b, z - h / 2, z + h / 2); put('plastic|#b32a22', -a + .05, a - .05, -b - .01, b + .01, z - h / 2 + .05, z + h / 2 - .05); // the word on both faces, letters of small bars (5 rows)
      const word = ['1110101010111', '1000101010010', '1100010010010', '1000101010010', '1110101010010'], step = a * 1.5 / word[0].length, rowHigh = h * .6 / word.length;
      word.forEach((row, r) => { for (let i = 0; i < row.length; i++) { if (row[i] !== '1') continue; let j = i; while (row[j + 1] === '1') j++; const top = z + h * .3 - r * rowHigh, x0 = -a * .75 + i * step, x1 = -a * .75 + (j + 1) * step; put('plastic|#f6efe6', x0, x1, -b - .02, -b - .01, top - rowHigh, top); put('plastic|#f6efe6', -x1, -x0, b + .01, b + .02, top - rowHigh, top); i = j; } });
      return; }
    if (/downlight|recessed round|can/.test(kind)) { round(layerOf, 'paint|#e8e7e2', owner, f, 0, 0, z - .03, z + .02, Math.max(a, .28), Math.max(a, .28), 18); round(layerOf, 'lamp|', owner, f, 0, 0, z - .05, z - .03, Math.max(a, .28) * .78, Math.max(a, .28) * .78, 18); return; }
    if (/pole/.test(kind)) { round(layerOf, 'steel|#3d4042', owner, f, 0, 0, -.7, z, .22, .16, 10); put('steel|#3d4042', -.2, 2, -.45, .45, z, z + .25); put('lamp|', .3, 1.9, -.35, .35, z - .03, z); return; }
    if (/bollard/.test(kind)) { const post = l.size_ft && l.size_ft[2] < 2 ? l.size_ft[2] : 0; if (post) { round(layerOf, 'steel|#3d4042', owner, f, 0, 0, -.7, post, .08, .08, 8); put('steel|#3d4042', -a, a, -b, b, post - .1, post + .25); put('lamp|', -a + .05, a - .05, b, b + .02, post - .05, post + .2); return; } round(layerOf, 'steel|#3d4042', owner, f, 0, 0, -.6, 3, .28, .28, 14); round(layerOf, 'lamp|', owner, f, 0, 0, 2.5, 2.85, .3, .3, 14); return; }
    if (/wall/.test(kind)) { put('steel|#8a8e91', -a, a, -b, b, z, z + h); put('lamp|', -a + .05, a - .05, -b + .02, b - .02, z - .04, z); return; }
    if (/pendant|linear|track|uplight/.test(kind)) { const top = l.hang_from_ft; put('paint|' + (/track/.test(kind) ? '#2f3234' : '#e9e8e3'), -a, a, -b, b, z, z + h); put('lamp|', -a + .04, a - .04, -b + .04, b - .04, z - .03, z); if (top > z) for (const x of a > .8 ? [-a + .3, a - .3] : [0]) round(layerOf, 'steel|#9a9ea1', owner, f, x, 0, z + h, top, .02, .02, 5); return; }
    put('paint|#f2f1ec', -a, a, -b, b, z - .02, z + h); put('lamp|', -a + .1, a - .1, -b + .1, b - .1, z - .045, z - .02);
  });
  list(services, 'electrical').forEach(x => { const size = x.size_ft || [1.7, .5, 3.5], f = frame(x.at, x.rotation_deg), z = x.base_ft == null ? 2.5 : x.base_ft, owner = item((x.kind[0].toUpperCase() + x.kind.slice(1) + ' ' + (x.tag || '')).trim(), x.facts), [a, b, h] = [size[0] / 2, size[1] / 2, size[2]]; box('electrical', 'paint|#8f979c', owner, f, -a, a, -b, b, z, z + h); box('electrical', 'paint|#a5adb1', owner, f, -a + .12, a - .12, -b - .03, b + .03, z + .12, z + h - .12); });
  list(services, 'controls').forEach(x => { const owner = item(x.kind[0].toUpperCase() + x.kind.slice(1), [x.unit && 'Unit: ' + x.unit], { unit: x.unit, zone: zoneByUnit[x.unit] }), z = x.z_ft == null ? 4 : x.z_ft; box('controls', 'plastic|#fdfdf9', owner, frame(x.at, x.rotation_deg), -.2, .2, -.2, .2, z - .22, z + .22); });

  // ---------- light
  const renderer = new T.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  const view = new T.Scene(), camera = new T.PerspectiveCamera(38, 1, .3, 9500), root = new T.Group(); view.add(root);
  const light = makeBuildingLight({ renderer, view, casters: root, camera, size: buildingSize, textures: photos, phone });
  {                                                                              // picture from above: where is inside, and how high is the roof
    const step = Math.max(.25, buildingSize / 2000), at = [low[0] - 8, low[1] - 8], size = [high[0] - low[0] + 16, high[1] - low[1] + 16], canvas = document.createElement('canvas'), pen = canvas.getContext('2d'); canvas.width = Math.ceil(size[0] / step); canvas.height = Math.ceil(size[1] / step);
    const spot = p => [(p[0] - at[0]) / step, canvas.height - (p[1] - at[1]) / step], trace = polygon => { pen.beginPath(); polygon.forEach((p, i) => pen[i ? 'lineTo' : 'moveTo'](...spot(p))); pen.closePath(); }, tone = z => `rgb(${Math.round(Math.max(0, Math.min(255, z * 4)))},255,0)`;
    pen.fillStyle = '#000'; pen.fillRect(0, 0, canvas.width, canvas.height); pen.save(); trace(scene.outside_line); pen.clip(); pen.fillStyle = tone(12); pen.fillRect(0, 0, canvas.width, canvas.height); [...roofs].sort((a, b) => a.surface_ft - b.surface_ft).forEach(r => { trace(r.deck_polygon); pen.fillStyle = tone((r.underside_ft + r.surface_ft) / 2); pen.fill(); }); pen.restore();
    const pixels = pen.getImageData(0, 0, canvas.width, canvas.height);
    list(architecture, 'monitors').forEach(m => list(m, 'roof_faces').forEach(face => { const p = face.map(i => m.roof_vertices[i]), a = new T.Vector3(...p[1]).sub(new T.Vector3(...p[0])), n = a.clone().cross(new T.Vector3(...p[2]).sub(new T.Vector3(...p[0]))), spots = p.map(spot), xs = spots.map(q => q[0]), ys = spots.map(q => q[1]); if (Math.abs(n.z) < 1e-6) return; for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(canvas.height - 1, Math.max(...ys)); y++) for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(canvas.width - 1, Math.max(...xs)); x++) if (inside([x + .5, y + .5], spots)) { const px = at[0] + (x + .5) * step, py = at[1] + (canvas.height - y - .5) * step, z = p[0][2] - (n.x * (px - p[0][0]) + n.y * (py - p[0][1])) / n.z + .35, k = (y * canvas.width + x) * 4; pixels.data[k] = Math.max(0, Math.min(255, Math.round(z * 4))); pixels.data[k + 1] = 255; } }));
    pen.putImageData(pixels, 0, 0); light.setPlaces(canvas, [at[0] - middle[0], middle[1] - at[1] - canvas.height * step, canvas.width * step, canvas.height * step]);
  }

  // ---------- meshes
  const pickable = [];
  Object.values(layers).forEach(l => root.add(l.group));
  buckets.forEach(b => {
    if (!b.owner.length) return;
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(b.position, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(b.normal, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(b.uv, 2));
    const base = material(b.materialKey), mesh = new T.Mesh(g, base.clone()), isGlass = b.materialKey.startsWith('glass'), isLamp = b.materialKey.startsWith('lamp'), big = b.layerName === 'site' || b.layerName === 'roof';
    light.prepare(mesh.material, { glass: isGlass, name: isGlass ? 'glass' : 'part', vary: big ? .3 : /^(brick|plank|panel|block)/.test(b.materialKey) ? .12 : 0, joints: b.materialKey.startsWith('paving') ? 5 : 0 }); if (/^(grass|planted|asphalt|gravel)/.test(b.materialKey)) mesh.material.envMapIntensity = .1;
    if (['walls', 'glazing', 'furniture', 'plumbing'].includes(b.layerName)) mesh.layers.enable(1);
    mesh.castShadow = !isGlass && !isLamp && b.layerName !== 'floor'; mesh.receiveShadow = !isGlass && !isLamp; if (isGlass) mesh.renderOrder = 3;
    mesh.userData = { ground: b.flatLevel != null && b.materialKey.endsWith('|flat'), owner: b.owner, layerName: b.layerName, solidOpacity: mesh.material.opacity, isGlass, isLamp, color: mesh.material.color.clone() };
    if (b.flatLevel != null && b.materialKey.endsWith('|flat')) { mesh.material.depthFunc = T.AlwaysDepth; mesh.renderOrder = -1.4 + (b.flatLevel + 1) * .2; mesh.castShadow = false; }      // ground shapes are drawn first, lowest first, each one over the last and writing its depth: no flicker far away, and everything above the ground hides them
    layers[b.layerName].group.add(mesh); pickable.push(mesh); b.position = b.normal = b.uv = null;
  });
  const zoneMaterials = zones.map(z => { const v = z.polygon, o = area(v) < 0 ? [...v].reverse() : v, g = new T.BufferGeometry().setFromPoints(T.ShapeUtils.triangulateShape(o.map(p => new T.Vector2(p[0], p[1])), []).flat().map(i => world([o[i][0], o[i][1], .12]))), m = new T.MeshBasicMaterial({ transparent: true, opacity: .85, side: T.DoubleSide, toneMapped: false }); g.computeVertexNormals(); layers.temperatures.group.add(new T.Mesh(g, m)); return m; });

  const sunDirection = (month, hour) => {                                         // middle of the hour, day 21 of the month, standard time
    const day = 30.4 * month + 21, b = 2 * Math.PI * (day - 81) / 364, equation = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b), declination = 23.45 * Math.PI / 180 * Math.sin(2 * Math.PI * (284 + day) / 365), latitude = scene.latitude * Math.PI / 180;
    const solar = hour + .5 + (4 * (scene.longitude - 15 * scene.utc_offset) + equation) / 60, angle = (solar - 12) * Math.PI / 12, up = Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.cos(angle), east = -Math.cos(declination) * Math.sin(angle), north = Math.cos(latitude) * Math.sin(declination) - Math.sin(latitude) * Math.cos(declination) * Math.cos(angle);
    return new T.Vector3(east, up, -north).normalize();
  };
  signs.forEach(([g, map]) => layers.roof.group.add(new T.Mesh(g, light.prepare(new T.MeshStandardMaterial({ map, alphaTest: .3, roughness: .5 }), { leaves: true, name: 'sign' }))));
  const outdoors = makeBuildingOutdoors({ group: layers.site.group, world, light, outline: scene.outside_line, margin_ft: reach, near: buildingSize * .5 + 260, trees, neighbors: list(around, 'neighbors'), phone });
  let time = [5, 14], currentView = 'outside';
  function applyLight() {
    const sun = sunDirection(time[0], time[1]), day = Math.max(0, Math.min(1, (sun.y + .08) / .25)), lamps = time[1] >= scene.light_hours[0] && time[1] < scene.light_hours[1];
    light.setTime({ sun, day, lamps, view: currentView }); outdoors.setMonth(time[0]);
    pickable.forEach(m => { if (m.userData.isLamp) m.material.emissiveIntensity = lamps || currentView === 'lights' ? 2.6 : 0; if (m.userData.isGlass) { const night = lamps && day < .5 && currentView === 'outside'; m.material.emissive.copy(paint(night ? '#ffcf87' : '#000000')); m.material.emissiveIntensity = night ? .12 * (1 - day) : 0; } });
    redraw();
  }

  // ---------- views
  const systemColors = { supply: '#4f9be0', return: '#e08a4f', outdoorair: '#5fb36a', exhaust: '#a97bc4' };
  const views = {
    outside: { show: ['site', 'floor', 'walls', 'glazing', 'furniture', 'plumbing', 'ceiling', 'roof', 'monitors', 'equipment', 'supply', 'return', 'outdoorair', 'exhaust', 'outlets', 'pipes', 'lights', 'electrical', 'controls'] },
    top: { show: ['site', 'floor', 'walls', 'glazing', 'furniture', 'plumbing', 'electrical', 'controls'], labels: 'rooms' },
    open: { show: ['site', 'floor', 'walls', 'glazing', 'furniture', 'plumbing', 'electrical', 'controls'], labels: 'rooms' },
    hvac: { show: ['floor', 'walls', 'glazing', 'equipment', 'supply', 'return', 'outdoorair', 'exhaust', 'outlets', 'pipes'], ghost: ['walls', 'glazing'], colors: true, labels: 'units' },
    lights: { show: ['floor', 'walls', 'glazing', 'furniture', 'lights', 'electrical', 'plumbing'], ghost: ['glazing'], labels: '' },
    temperatures: { show: ['floor', 'walls', 'glazing', 'temperatures'], ghost: ['glazing'], labels: 'temperatures' },
    walk: { show: ['site', 'floor', 'walls', 'glazing', 'furniture', 'plumbing', 'ceiling', 'roof', 'monitors', 'outlets', 'lights', 'electrical', 'controls', 'equipment', 'supply', 'return', 'outdoorair', 'exhaust', 'pipes'] }
  };
  const applyLayers = () => {
    const v = views[currentView];
    Object.entries(layers).forEach(([name, l]) => { l.group.visible = l.visible; const ghost = (v.ghost || []).includes(name); l.group.children.forEach(m => { if (!m.userData.owner) return; const glass = m.userData.isGlass; m.material.transparent = ghost || glass; m.material.opacity = ghost ? (glass ? .3 : .13) : m.userData.solidOpacity; m.material.depthWrite = !ghost && !glass; m.castShadow = !ghost && !glass && !m.userData.isLamp && name !== 'floor'; m.renderOrder = m.userData.ground ? m.renderOrder : ghost ? 4 : glass ? 3 : 0; const tint = v.colors && systemColors[name]; if (tint) m.material.color.copy(paint(tint)); else m.material.color.copy(m.userData.color); m.material.metalness = tint ? .1 : (material_metalness[m.uuid] === undefined ? (material_metalness[m.uuid] = m.material.metalness) : material_metalness[m.uuid]); m.material.needsUpdate = true; }); });
    light.invalidate('layers');
  };
  const material_metalness = {}; pickable.forEach(m => { material_metalness[m.uuid] = m.material.metalness; });

  // ---------- labels above the picture
  const labelBox = document.createElement('div'); labelBox.className = 'labels'; labelBox.setAttribute('aria-hidden', 'true');
  const labels = { rooms: list(architecture, 'rooms').filter(r => !r.no_label).map((r, i, all) => ({ text: r.number && all.some(o => o !== r && o.name === r.name) ? r.name + ' ' + r.number : r.name, at: world([...(r.label_at || r.polygon[0]), 5]), rank: Math.abs(area(r.polygon)) })), units: items.map((x, i) => ({ x, i })).filter(e => e.x.unit && e.x.at).map(e => ({ text: e.x.unit, at: world(e.x.at), rank: 1, item: e.i })), temperatures: zones.map(z => ({ text: '', at: world([...z.middle, 3]), rank: z.area })) };
  Object.values(labels).forEach(set => { set.sort((a, b) => 0); set.forEach(l => { l.element = document.createElement('span'); l.element.textContent = l.text; l.element.hidden = true; labelBox.append(l.element); }); });
  const projected = new T.Vector3();
  function drawLabels() {
    const active = views[currentView].labels, taken = [], w = stage.clientWidth, h = stage.clientHeight;
    Object.entries(labels).forEach(([name, set]) => {
      if (name !== active) { set.forEach(l => { l.element.hidden = true; }); return; }
      [...set].sort((a, b) => b.rank - a.rank).forEach(l => { projected.copy(l.at).project(camera); const x = (projected.x + 1) / 2 * w, y = (1 - projected.y) / 2 * h, wide = 7.4 * l.element.textContent.length / 2 + 7, hidden = projected.z > 1 || x < 0 || x > w || y < 0 || y > h || taken.some(t => Math.abs(t[0] - x) < t[2] + wide && Math.abs(t[1] - y) < 21); l.element.hidden = hidden; if (!hidden) { taken.push([x, y, wide]); l.element.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`; } });
    });
  }

  // ---------- camera: orbit and walk
  const orbit = { target: new T.Vector3(0, 6, 0), turn: -.65, tilt: .5, distance: buildingSize * 1.35 }, walk = { at: new T.Vector3(0, 5.4, 0), turn: 0, tilt: 0 };
  const viewBack = () => new T.Vector3(Math.sin(orbit.turn) * Math.cos(orbit.tilt), Math.sin(orbit.tilt), Math.cos(orbit.turn) * Math.cos(orbit.tilt));   // from the target to the camera
  const lens = 38;                                                              // degrees; a long lens keeps the walls straight
  const clearPoints = scene.outside_line.filter((p, i, all) => i % Math.ceil(all.length / 16) === 0).map(p => world([p[0], p[1], 5]));
  let animation = 0, waiting = false;
  const redraw = () => { if (!waiting) { waiting = true; requestAnimationFrame(render); } };
  function render() {
    waiting = false;
    const w = stage.clientWidth, h = stage.clientHeight; if (!w || !h) return;
    camera.aspect = w / h; camera.fov = currentView === 'walk' ? (w < h ? 78 : 62) : lens;
    if (currentView === 'walk') { camera.position.copy(walk.at); camera.lookAt(walk.at.x + Math.sin(walk.turn) * Math.cos(walk.tilt), walk.at.y + Math.sin(walk.tilt), walk.at.z - Math.cos(walk.turn) * Math.cos(walk.tilt)); } else { camera.position.copy(orbit.target).addScaledVector(viewBack(), orbit.distance); camera.lookAt(orbit.target); }
    camera.near = currentView === 'walk' ? .25 : Math.max(2, orbit.distance * .04); camera.updateProjectionMatrix(); camera.updateMatrixWorld(); if (outdoors.clearView(camera.position, currentView === 'walk' ? [] : clearPoints)) light.invalidate('hidden parts'); light.draw(w, h); drawLabels();
  }
  function moveTo(object, goal, milliseconds) {
    cancelAnimationFrame(animation); const start = {}, begin = performance.now(); Object.keys(goal).forEach(k => { start[k] = goal[k].isVector3 ? object[k].clone() : object[k]; });
    if ('turn' in goal) { const full = 2 * Math.PI; goal.turn = start.turn + ((goal.turn - start.turn + Math.PI) % full + full) % full - Math.PI; }
    const step = now => { const k = reducedMotion ? 1 : Math.min(1, (now - begin) / (milliseconds || 700)), e = k * k * (3 - 2 * k); Object.keys(goal).forEach(n => { if (goal[n].isVector3) object[n].copy(start[n]).lerp(goal[n], e); else object[n] = start[n] + (goal[n] - start[n]) * e; }); if (object === orbit) clampOrbit(); render(); if (k < 1) animation = requestAnimationFrame(step); }; animation = requestAnimationFrame(step);
  }
  const shots = { top: { turn: 0, tilt: 1.54, distance: buildingSize * 1.35, target: new T.Vector3(0, 0, 0) }, outside: { turn: phone ? -.3 : -.65, tilt: .15, distance: buildingSize * 1.35, target: new T.Vector3(0, 6, 0) }, open: { turn: -.35, tilt: .95, distance: buildingSize * 1.45, target: new T.Vector3(0, 2, 0) }, hvac: { turn: -.45, tilt: .72, distance: buildingSize * 1.35, target: new T.Vector3(0, 8, 0) }, lights: { turn: -.35, tilt: .85, distance: buildingSize * 1.4, target: new T.Vector3(0, 4, 0) }, temperatures: { turn: -.35, tilt: 1, distance: buildingSize * 1.45, target: new T.Vector3(0, 2, 0) } };
  // the distance and the middle of the view so that the building fills the picture, from any side and on any screen
  const roofHeight = Math.min(...roofs.map(r => r.edge_top_ft), 30);
  const framePoints = [...scene.outside_line.map(p => world([p[0], p[1], 0])), ...roofs.flatMap(r => r.deck_polygon.flatMap(p => [world([p[0], p[1], 0]), world([p[0], p[1], r.edge_top_ft])])), ...list(architecture, 'monitors').flatMap(m => list(m, 'roof_vertices').map(world))];
  const insidePoints = scene.outside_line.flatMap(p => [world([p[0], p[1], 0]), world([p[0], p[1], roofHeight * .8])]);
  function fillView(shot, points) {
    const goal = Object.assign({}, shot, { target: shot.target.clone() }), w = stage.clientWidth || 1, h = stage.clientHeight || 1, aspect = w / h, tall = Math.tan(lens * Math.PI / 360) * .92, wide = tall * aspect;
    const back = new T.Vector3(Math.sin(goal.turn) * Math.cos(goal.tilt), Math.sin(goal.tilt), Math.cos(goal.turn) * Math.cos(goal.tilt)), right = new T.Vector3(Math.cos(goal.turn), 0, -Math.sin(goal.turn)), up = new T.Vector3().crossVectors(back, right);
    const seen = () => points.map(p => { const d = p.clone().sub(goal.target); return [d.dot(right), d.dot(up), d.dot(back)]; }), needed = spots => Math.max(...spots.map(s => s[2] + Math.max(Math.abs(s[0]) / wide, Math.abs(s[1]) / tall)));
    for (let n = 0; n < 14; n++) {
      const spots = seen(), distance = needed(spots), middleOf = k => { const x = spots.map(s => s[k] / (distance - s[2])); return (Math.max(...x) + Math.min(...x)) / 2 * distance * .6; }; goal.target.addScaledVector(right, middleOf(0)).addScaledVector(up, middleOf(1));
    }
    const distance = needed(seen());
    goal.distance = distance;
    if (goal.target.y < 0) { const up2 = -goal.target.y / back.y; goal.target.addScaledVector(back, up2); goal.distance -= up2; }     // the same camera, with the target on the ground
    return goal;
  }
  // from above, a long building lies along the long side of the screen
  function longSideAcross(goal) {
    const usual = fillView(goal, insidePoints), turned = fillView(Object.assign({}, goal, { turn: goal.turn + Math.PI / 2 }), insidePoints);
    return turned.distance < usual.distance * .85 ? turned : usual;
  }
  // a narrow screen shows the building from the side where it is the least wide
  function nearestSide(goal) {
    const usual = fillView(goal, framePoints); if (stage.clientWidth > stage.clientHeight) return usual;
    const best = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(k => fillView(Object.assign({}, goal, { turn: goal.turn + k * Math.PI / 6 }), framePoints)).sort((a, b) => a.distance - b.distance)[0]; return best.distance < usual.distance * .8 ? best : usual;
  }
  function setView(name, keepCamera) {
    currentView = name; Object.keys(layers).forEach(k => { layers[k].visible = views[name].show.includes(k); }); applyLayers(); applyLight();
    if (!keepCamera) { if (name === 'walk') { if (scene.walk_start) { walk.at.copy(world([...scene.walk_start.at, 5.4])); walk.turn = scene.walk_start.turn_deg * Math.PI / 180; } walk.tilt = 0; } else { const goal = Object.assign({}, shots[name]); if (scene.first_turn_deg != null) goal.turn += scene.first_turn_deg * Math.PI / 180; moveTo(orbit, name === 'outside' ? nearestSide(goal) : name === 'top' ? fillView(goal, insidePoints) : longSideAcross(goal)); } }
    if (options.onView) options.onView(name); redraw();
  }

  // camera only: moves the camera to the place of a view and leaves every layer as it is ('top' = straight down, north up, the whole building fits; 'walk' = inside, eye height)
  function setCamera(name) {
    const was = Object.fromEntries(Object.entries(layers).map(([k, l]) => [k, l.visible]));
    setView(name); Object.entries(was).forEach(([k, v]) => { layers[k].visible = v; }); applyLayers(); redraw();
  }
  // a group of another file as a layer: addLayer(name, title, group, onPick); group = THREE.Group in the coordinates of the page (feet from the middle of the building, y up: world([x, y, z]));
  // meshes of the group are drawn, switched with setLayer(name, visible), and a click on one calls onPick({ object, point, layerName }); materials: viewer.prepareMaterial(material, options) gives them the light of the building.
  const addedLayers = [];
  function addLayer(name, title, group, onPick) {
    layers[name] = { title, group, visible: true, ghost: false }; root.add(group); addedLayers.push({ name, group, onPick }); light.invalidate(); redraw();
  }
  const hitAddedLayers = () => {
    let best = null; addedLayers.forEach(a => { if (!layers[a.name].visible) return; const hit = ray.intersectObjects(a.group.children, true)[0]; if (hit && (!best || hit.distance < best.distance)) best = { distance: hit.distance, object: hit.object, point: hit.point, layerName: a.name, onPick: a.onPick, added: true }; }); return best;
  };

  // ---------- pick
  const ray = new T.Raycaster(), highlight = new T.Group(); view.add(highlight);
  const highlightMaterial = new T.MeshBasicMaterial({ color: '#ffd21c', transparent: true, opacity: .5, depthTest: false, side: T.DoubleSide });
  const roomHighlightMaterial = new T.MeshBasicMaterial({ color: '#ffd21c', transparent: true, opacity: .5, side: T.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });   // a chosen room is marked on its floor and is not seen through a roof, a wall or furniture; a chosen unit is
  function selectItem(index, point) {
    highlight.children.slice().forEach(c => { c.geometry.dispose(); highlight.remove(c); });
    if (index != null) { const points = []; pickable.forEach(m => { const p = m.geometry.attributes.position.array; m.userData.owner.forEach((o, i) => { if (o === index) for (let k = i * 9; k < i * 9 + 9; k++) points.push(p[k]); }); }); if (points.length) { const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(points, 3)); const m = new T.Mesh(g, items[index].room != null && !items[index].unit ? roomHighlightMaterial : highlightMaterial); m.renderOrder = 9; highlight.add(m); } }
    if (options.onPick) options.onPick(index == null ? null : items[index], index, point && [point.x + middle[0], middle[1] - point.z]); redraw();
  }
  function hitAt(clientX, clientY) {
    const r = stage.getBoundingClientRect(); ray.setFromCamera(new T.Vector2((clientX - r.left) / r.width * 2 - 1, 1 - (clientY - r.top) / r.height * 2), camera);
    const ghosts = views[currentView].ghost || [];
    const hit = ray.intersectObjects(pickable.filter(m => layers[m.userData.layerName].visible && !ghosts.includes(m.userData.layerName) && !(currentView === 'walk' && m.userData.isGlass)), false)[0];
    const extra = hitAddedLayers(); if (extra && (!hit || extra.distance < hit.distance)) return extra;
    return hit && { index: hit.object.userData.owner[hit.faceIndex], layerName: hit.object.userData.layerName, point: hit.point };
  }

  // ---------- fingers, mouse, keys, buttons on the screen
  const eye = 5.4, lowestCamera = 5.5, screenShape = () => { const a = stage.clientWidth / (stage.clientHeight || 1); return a < 1.25 ? 1.25 / a : 1; };
  function clampOrbit() {                                                        // the camera stays above the ground and near the building
    const t = orbit.target, far = buildingSize * 1.1, off = Math.hypot(t.x, t.z);
    if (off > far) { t.x *= far / off; t.z *= far / off; }
    t.y = Math.max(0, Math.min(45, t.y)); orbit.distance = Math.max(14, Math.min(buildingSize * 2.8, orbit.distance));
    orbit.tilt = Math.max(.02, Math.asin(Math.max(-1, Math.min(1, (lowestCamera - t.y) / orbit.distance))), Math.min(1.54, orbit.tilt));
  }
  const groundPoint = (clientX, clientY, level) => {                              // the point of a level plane under the pointer
    const r = stage.getBoundingClientRect(); ray.setFromCamera(new T.Vector2((clientX - r.left) / r.width * 2 - 1, 1 - (clientY - r.top) / r.height * 2), camera);
    const o = ray.ray.origin, d = ray.ray.direction; if (d.y > -.02) return null; const k = (level - o.y) / d.y; return k > 0 && k < orbit.distance * 5 ? o.clone().addScaledVector(d, k) : null;
  };
  function turnAround(pivot, turn, tilt) {                                        // the picked point keeps its place on the screen
    const before = orbit.tilt, t = orbit.target; orbit.tilt += tilt; const kept = Math.max(.02, Math.min(1.54, orbit.tilt)); orbit.tilt = kept;
    const offset = t.clone().sub(pivot), right = new T.Vector3(Math.cos(orbit.turn), 0, -Math.sin(orbit.turn)); offset.applyAxisAngle(right, before - kept).applyAxisAngle(new T.Vector3(0, 1, 0), turn); orbit.turn += turn;
    t.copy(pivot).add(offset); const back = viewBack(), level = Math.max(0, Math.min(12, pivot.y)), slide = (level - t.y) / Math.max(.02, back.y);
    if (slide < orbit.distance - 14 && slide > -orbit.distance * 3) { t.addScaledVector(back, slide); orbit.distance -= slide; }
    clampOrbit();
  }
  const zoomAt = (k, point) => { const to = Math.max(14, Math.min(buildingSize * 2.8, orbit.distance * k)), real = to / orbit.distance; if (point) orbit.target.lerp(point, 1 - real); orbit.distance = to; clampOrbit(); };
  // solid parts of the walls: doors and cased openings are free
  const barriers = walls.filter(w => w.base_ft < 3 && w.top_ft > 3).flatMap(w => { const free = (w.openings || []).filter(o => (o.leafs > 0 || /door|cased/.test(o.type)) && !(o.sill_ft > 1)).map(o => [o.offset_ft, o.offset_ft + o.width_ft]).sort((a, b) => a[0] - b[0]), parts = []; let at = 0; free.forEach(([a, b]) => { if (a > at) parts.push([at, a]); at = Math.max(at, b); }); if (at < w.length) parts.push([at, w.length]); return parts.filter(p => p[1] - p[0] > .3).map(([a, b]) => { const p = place(w.f, a, 0, 0), q = place(w.f, b, 0, 0); return [p.x, p.z, q.x, q.z, .75 + w.thickness_ft / 2]; }); });
  function stepWalk(distance, sideways) {
    const s = sideways || 0, dx = Math.sin(walk.turn) * distance + Math.cos(walk.turn) * s, dz = -Math.cos(walk.turn) * distance + Math.sin(walk.turn) * s, steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / .4)), p = walk.at, far = buildingSize * 1.1;
    for (let n = 0; n < steps; n++) {
      p.x = Math.max(-far, Math.min(far, p.x + dx / steps)); p.z = Math.max(-far, Math.min(far, p.z + dz / steps));
      barriers.forEach(([ax, az, bx, bz, keep]) => { const ux = bx - ax, uz = bz - az, k = Math.max(0, Math.min(1, ((p.x - ax) * ux + (p.z - az) * uz) / (ux * ux + uz * uz))), qx = p.x - ax - ux * k, qz = p.z - az - uz * k, d = Math.hypot(qx, qz); if (d < keep && d > .001) { p.x += qx / d * (keep - d); p.z += qz / d * (keep - d); } });
    }
    redraw();
  }
  // movement as long as a key or a button is held: forward, back, left, right, turnLeft, turnRight, up, down, closer, farther
  const held = new Set(); let fast = false, moving = 0, clock = 0, zoomLeft = 0, zoomPoint = null;
  const speed = {}; const names = ['forward', 'right', 'turn', 'rise', 'zoom']; names.forEach(n => { speed[n] = 0; });
  function tick(now) {
    const seconds = Math.min(.05, (now - clock) / 1000 || .016); clock = now; const has = n => held.has(n) ? 1 : 0, wish = { forward: has('forward') - has('back'), right: has('right') - has('left'), turn: has('turnRight') - has('turnLeft'), rise: has('up') - has('down'), zoom: has('farther') - has('closer') };
    let busy = false; names.forEach(n => { speed[n] += (wish[n] - speed[n]) * (reducedMotion ? 1 : Math.min(1, seconds * 12)); if (Math.abs(speed[n]) < .01 && !wish[n]) speed[n] = 0; else busy = true; });
    if (currentView === 'walk') { const pace = (fast ? 26 : 11) * seconds; walk.turn += speed.turn * 1.5 * seconds; walk.tilt = Math.max(-1.2, Math.min(1.2, walk.tilt + speed.rise * seconds)); const along = speed.forward - speed.zoom; if (along || speed.right) stepWalk(along * pace, speed.right * pace); } else {
      const pace = orbit.distance * (fast ? 1.4 : .55) * seconds; if (speed.forward || speed.right) orbit.target.addScaledVector(new T.Vector3(-Math.sin(orbit.turn), 0, -Math.cos(orbit.turn)), speed.forward * pace).addScaledVector(new T.Vector3(Math.cos(orbit.turn), 0, -Math.sin(orbit.turn)), speed.right * pace);
      orbit.turn -= speed.turn * 1.1 * seconds; orbit.tilt += speed.rise * .8 * seconds; if (speed.zoom) orbit.distance *= Math.exp(speed.zoom * 1.3 * seconds);
      if (zoomLeft) { const part = Math.abs(zoomLeft) < .004 || reducedMotion ? zoomLeft : zoomLeft * Math.min(1, seconds * 14); zoomLeft -= part; zoomAt(Math.exp(part), zoomPoint); if (zoomLeft) busy = true; }
      clampOrbit();
    }
    redraw(); moving = busy ? requestAnimationFrame(tick) : 0;
  }
  const wake = () => { cancelAnimationFrame(animation); if (!moving) { clock = performance.now(); moving = requestAnimationFrame(tick); } };
  const hold = (name, on) => { if (on) held.add(name); else held.delete(name); wake(); };
  const fingers = new Map(); let moved = 0, spread = 0, center = null, pivot = null, grabbed = null, twist = 0;
  const canvas = renderer.domElement;
  const startDrag = (x, y, move) => { pivot = null; grabbed = null; if (currentView === 'walk') return; if (move) grabbed = groundPoint(x, y, Math.min(6, orbit.target.y)); else pivot = groundPoint(x, y, 6) || orbit.target.clone(); };
  const moveGround = (x, y, dx, dy) => {
    const now = grabbed && groundPoint(x, y, grabbed.y);
    if (now) orbit.target.add(grabbed.clone().sub(now).setY(0)); else { const k = orbit.distance * .0011; orbit.target.addScaledVector(new T.Vector3(Math.cos(orbit.turn), 0, -Math.sin(orbit.turn)), -dx * k).addScaledVector(new T.Vector3(-Math.sin(orbit.turn), 0, -Math.cos(orbit.turn)), dy * k); }
    clampOrbit(); camera.position.copy(orbit.target).addScaledVector(viewBack(), orbit.distance); camera.lookAt(orbit.target); camera.updateMatrixWorld();
  };
  canvas.addEventListener('pointerdown', e => {
    e.preventDefault(); stage.focus({ preventScroll: true }); cancelAnimationFrame(animation); zoomLeft = 0; try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* a test pointer has no capture */ }
    fingers.set(e.pointerId, [e.clientX, e.clientY]); if (fingers.size === 1) { moved = 0; startDrag(e.clientX, e.clientY, e.button === 2 || e.button === 1 || e.shiftKey); } spread = 0; center = null;
  });
  canvas.addEventListener('pointermove', e => {
    const p = fingers.get(e.pointerId); if (!p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1]; moved += Math.abs(dx) + Math.abs(dy); fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size >= 2) {                                                     // two fingers: move, zoom and turn
      const [a, b] = [...fingers.values()], gap = Math.hypot(a[0] - b[0], a[1] - b[1]), c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], angle = Math.atan2(b[1] - a[1], b[0] - a[0]); moved += 9;
      if (spread && currentView === 'walk') stepWalk((gap - spread) * .05 - (c[1] - center[1]) * .06, -(c[0] - center[0]) * .06);
      else if (spread) { const at = groundPoint(c[0], c[1], 0); zoomAt(spread / gap, at); let turned = angle - twist; if (turned > Math.PI) turned -= 2 * Math.PI; if (turned < -Math.PI) turned += 2 * Math.PI; if (Math.abs(turned) < .4) turnAround(at || orbit.target.clone(), turned, 0); grabbed = null; moveGround(c[0], c[1], c[0] - center[0], c[1] - center[1]); }
      else grabbed = null;
      spread = gap; center = c; twist = angle;
    } else if (currentView === 'walk') { walk.turn -= dx * .005; walk.tilt = Math.max(-1.2, Math.min(1.2, walk.tilt + dy * .005)); } else if (pivot) turnAround(pivot, -dx * .006, dy * .005); else moveGround(e.clientX, e.clientY, dx, dy);
    redraw();
  });
  const release = e => {
    if (!fingers.delete(e.pointerId)) return; spread = 0; center = null; if (fingers.size === 1) { const [x, y] = [...fingers.values()][0]; startDrag(x, y, false); }
    if (e.type === 'pointerup' && moved < 8 && !fingers.size && e.button !== 2) { const hit = hitAt(e.clientX, e.clientY); if (hit && hit.added) { if (hit.onPick) hit.onPick(hit); } else if (currentView === 'walk' && hit && /floor|site/.test(hit.layerName)) goThere(hit.point); else selectItem(hit ? hit.index : null, hit && hit.point); }
  };
  const goThere = point => { const goal = point.clone(); goal.y = eye; const far = goal.distanceTo(walk.at); moveTo(walk, { at: goal }, Math.min(1800, 250 + far * 30)); };
  canvas.addEventListener('pointerup', release); canvas.addEventListener('pointercancel', release); canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('dblclick', e => { const hit = hitAt(e.clientX, e.clientY); if (hit && currentView !== 'walk') moveTo(orbit, { target: hit.point.clone().setY(Math.max(0, hit.point.y)), distance: Math.max(36, orbit.distance * .45) }); });
  canvas.addEventListener('wheel', e => { e.preventDefault(); const lines = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1, d = Math.max(-240, Math.min(240, e.deltaY * lines)); cancelAnimationFrame(animation); if (currentView === 'walk') { stepWalk(-d * .03); return; } if (!zoomLeft) zoomPoint = groundPoint(e.clientX, e.clientY, 0); zoomLeft = Math.max(-1.2, Math.min(1.2, zoomLeft + d * .0016)); wake(); }, { passive: false });
  stage.tabIndex = 0;
  const keyNames = { w: 'forward', s: 'back', a: 'left', d: 'right', q: 'turnLeft', e: 'turnRight', r: 'up', f: 'down', pageup: 'up', pagedown: 'down', arrowup: 'forward', arrowdown: 'back', arrowleft: 'left', arrowright: 'right', '+': 'closer', '=': 'closer', '-': 'farther' };
  const keyName = k => currentView === 'walk' && k === 'arrowleft' ? 'turnLeft' : currentView === 'walk' && k === 'arrowright' ? 'turnRight' : keyNames[k];
  addEventListener('keydown', e => { fast = e.shiftKey; if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return; const name = keyName(e.key.toLowerCase()); if (name) { e.preventDefault(); if (!e.repeat) hold(name, true); } });
  addEventListener('keyup', e => { fast = e.shiftKey; const k = e.key.toLowerCase(); [keyNames[k], keyName(k)].forEach(name => { if (name && held.has(name)) hold(name, false); }); });
  addEventListener('blur', () => { if (held.size) { held.clear(); wake(); } });

  stage.append(canvas, labelBox);
  const sizeWatch = new ResizeObserver(redraw); sizeWatch.observe(stage);
  return {
    items, layers, setView, setCamera, addLayer, prepareMaterial: (material, options) => light.prepare(material, options), redrawShadows: () => { light.invalidate('shadows'); redraw(); }, world, middle, selectItem, redraw, stepWalk, hold, orbit, walk, camera,
    setTime(month, hour) { time = [month, hour]; applyLight(); },
    setLayer(name, visible) { layers[name].visible = visible; applyLayers(); redraw(); },
    setTemperatures(values, color) { values.forEach((v, i) => { zoneMaterials[i].color.copy(paint(color(v))); labels.temperatures[i].element.textContent = labels.temperatures[i].text = v == null ? 'No data' : Math.round(v * 10) / 10 + ' °F'; }); redraw(); },
    view: () => currentView,
    finished: () => light.progress() === 1,                                       // the still picture has all its light
    showItem(index) { const x = items[index]; selectItem(index); if (x.at && currentView !== 'walk') moveTo(orbit, { target: world(x.at), distance: Math.max(26, buildingSize * .22) * screenShape() }); },
    goToRoom(index) { const r = architecture.rooms[index], at = r.label_at || r.polygon[0]; selectItem(items.findIndex(x => x.room === index), world([at[0], at[1], 0])); if (currentView === 'walk') moveTo(walk, { at: world([at[0], at[1], 5.4]) }, 900); else { const p = r.polygon, wide = Math.sqrt(Math.abs(area(p))); moveTo(orbit, { target: world([at[0], at[1], 3]), distance: Math.max(34, wide * 2.4) * screenShape() }); } },
    info: () => light.scene(),
    shellData: () => ({ decks: roofs.map(r => ({ polygon: r.deck_polygon.map(p => [p[0] - middle[0], middle[1] - p[1]]), top_ft: r.surface_ft })), walls: list(architecture, 'walls').filter(w => w.kind === 'outside' && (w.top_ft || 0) >= 15.7).map(w => ({ from: [w.from[0] - middle[0], middle[1] - w.from[1]], to: [w.to[0] - middle[0], middle[1] - w.to[1]] })) }),      // for the roof check: deck outlines and the outside walls that reach the roof (world frame)
    openTopAreas: () => list(architecture, 'monitors').filter(m => !list(m, 'roof_faces').length).map(m => ({ polygon: m.polygon.map(p => [p[0] - middle[0], middle[1] - p[1]]), top_ft: Math.max(...list(m, 'roof_vertices').map(q => q[2])) })),      // roof openings that the drawings show without a roof (x, z in the world frame)
    count: () => pickable.reduce((n, m) => n + m.userData.owner.length, 0)
  };
}
if (typeof module !== 'undefined') module.exports = makeBuildingViewer;
