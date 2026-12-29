/*
 * The near surroundings of the building, in a simple stylized look made only of solid shapes: an even lawn that ends in a clean edge with a short fade (outline of the building plus margin_ft), trees and the buildings next to it.
 * Needs three.js r128 as the global THREE.
 *
 * const outdoors = makeBuildingOutdoors({ group, world, light, outline, margin_ft, near, trees, neighbors, phone });
 * outline [[x, y]] feet of the building; margin_ft = width of the lawn around it; near = distance in feet from the middle with shadows of the trees; trees [{ at, size_ft, height_ft, type }];
 * neighbors [{ polygon, height_ft, roof 'flat' | 'gable' | 'hip', rect [x, y, long, short, degrees], wall 'brick', wall_color, roof_color }]
 * outdoors.setMonth(0-11); outdoors.clearView(camera position, points of the building) hides the houses and trees that stand in the way
 */
function makeBuildingOutdoors(o) {
  const T = THREE, { group, world, light, phone } = o, paint = css => new T.Color(css).convertSRGBToLinear();
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const upright = new T.Vector3(0, 1, 0), spin = new T.Quaternion();
  const unindexed = g => g.index ? g.toNonIndexed() : g, flatGeometry = g => { const f = g.index ? g.toNonIndexed() : g; f.computeVertexNormals(); return f; };               // one normal for each face: the faceted look
  
  // ---------- ground: an even lawn, one color with soft light patches. It covers the outline of the building plus margin_ft and ends in a soft edge on the plain background.
  const season = { value: new T.Color(1, 1, 1) }, lawnColor = paint('#7f9f55'), margin = o.margin_ft || 60, reach = margin + 70;
  const xs = o.outline.map(p => p[0]), ys = o.outline.map(p => p[1]), x0 = Math.min(...xs) - reach, x1 = Math.max(...xs) + reach, y0 = Math.min(...ys) - reach, y1 = Math.max(...ys) + reach, pixel = .8;
  const mask = document.createElement('canvas'); mask.width = Math.ceil((x1 - x0) / pixel); mask.height = Math.ceil((y1 - y0) / pixel);
  { const pen = mask.getContext('2d'), soft = document.createElement('canvas'); soft.width = mask.width; soft.height = mask.height; const sp = soft.getContext('2d'), at = p => [(p[0] - x0) / pixel, (y1 - p[1]) / pixel];
    sp.fillStyle = '#000'; sp.fillRect(0, 0, soft.width, soft.height); sp.fillStyle = sp.strokeStyle = '#fff'; sp.lineJoin = 'round'; sp.lineWidth = 2 * (margin + 1) / pixel; sp.beginPath(); o.outline.forEach((p, i) => sp[i ? 'lineTo' : 'moveTo'](...at(p))); sp.closePath(); sp.fill(); sp.stroke();
    pen.filter = `blur(${(1 / pixel).toFixed(1)}px)`; pen.drawImage(soft, 0, 0); }
  const groundMaterial = light.prepare(new T.MeshStandardMaterial({ color: '#ffffff', roughness: 1, envMapIntensity: 0, transparent: true, alphaMap: new T.CanvasTexture(mask), depthWrite: false }), { name: 'ground', uniforms: { season, lawnColor: { value: lawnColor } }, declare: 'uniform vec3 season, lawnColor;',
    color: 'float wide = cloudy( placeAt.xz * .008 ), middle = cloudy( placeAt.xz * .04 + 7. ); diffuseColor.rgb = lawnColor * season * ( .88 + .18 * wide + .08 * middle );' });
  const ground = new T.Mesh(new T.PlaneGeometry(x1 - x0, y1 - y0), groundMaterial), spot0 = world([(x0 + x1) / 2, (y0 + y1) / 2, -.95]); ground.rotation.x = -Math.PI / 2; ground.position.copy(spot0); ground.receiveShadow = true; ground.renderOrder = -1.5; ground.userData.ground = true; group.add(ground);

  // ---------- trees: a faceted crown of a few blobs on a trunk, or a stack of cones; one style for all
  const movers = [], crowns = [];
  const blobs = (list, detail) => { const parts = list.map(([x, y, z, r]) => { const g = unindexed(new T.IcosahedronGeometry(r, detail)); g.translate(x, y, z); return g; }), g = new T.BufferGeometry(), n = parts.reduce((s, p) => s + p.attributes.position.array.length, 0), array = new Float32Array(n); let k = 0; parts.forEach(p => { array.set(p.attributes.position.array, k); k += p.attributes.position.array.length; }); g.setAttribute('position', new T.BufferAttribute(array, 3)); return flatGeometry(g); };
  const round = blobs([[0, 0, 0, .5], [.28, -.06, .1, .36], [-.26, -.02, -.12, .38], [.04, .24, -.2, .32]], 1), roundFar = blobs([[0, 0, 0, .5], [.28, -.06, .1, .36], [-.26, -.02, -.12, .38], [.04, .24, -.2, .32]], 0);
  const cones = (() => { const gs = [[.52, .5, -.25], [.4, .46, .02], [.27, .4, .3]].map(([r, h, y]) => { const g = unindexed(new T.ConeGeometry(r, h, 9, 1)); g.translate(0, y, 0); return g; }), g = new T.BufferGeometry(), array = new Float32Array(gs.reduce((n, p) => n + p.attributes.position.array.length, 0)); let k = 0; gs.forEach(p => { array.set(p.attributes.position.array, k); k += p.attributes.position.array.length; }); g.setAttribute('position', new T.BufferAttribute(array, 3)); return flatGeometry(g); })();
  const trunkShape = unindexed(new T.CylinderGeometry(.6, 1, 1, 6, 1)); trunkShape.translate(0, .5, 0); const trunkGeometry = flatGeometry(trunkShape);
  const crownMaterial = [light.prepare(new T.MeshStandardMaterial({ color: '#ffffff', roughness: .95, envMapIntensity: .1 }), { name: 'tree' }), light.prepare(new T.MeshStandardMaterial({ color: '#ffffff', roughness: .95, envMapIntensity: .1 }), { name: 'tree' })];
  const trunkMaterial = light.prepare(new T.MeshStandardMaterial({ color: paint('#7a6450'), roughness: 1, envMapIntensity: 0 }), { name: 'tree' });
  const greens = ['#78a04e', '#6b9448', '#84a95a', '#5f8c45', '#8aae60'], pines = ['#3f6e48', '#4a7650', '#386440'];
  const sets = {};
  const setOf = (name, geometry, material, shadow) => sets[name] || (sets[name] = { geometry, material, shadow, places: [], colors: [] });
  const maskPixels = mask.getContext('2d').getImageData(0, 0, mask.width, mask.height), onLawn = p => { const i = Math.floor((p[0] - x0) / pixel), j = Math.floor((y1 - p[1]) / pixel); return i >= 0 && j >= 0 && i < mask.width && j < mask.height && maskPixels.data[(j * mask.width + i) * 4] > 160; };          // a tree stands only where the ground plate is solid (not on its fading edge, not outside)
  const kept = [];                                                                                    // trees that stand closer than 90 % of a crown to a taller one are left out: one trunk for each crown
  o.trees.filter(t => onLawn(t.at)).sort((a, b) => (b.height_ft || 18) - (a.height_ft || 18)).forEach(t => { const w = Math.max(7, (t.height_ft || 18) * .45, (t.size_ft && (t.size_ft[0] || t.size_ft)) || 14); if (!kept.some(k => Math.hypot(k.at[0] - t.at[0], k.at[1] - t.at[1]) < .9 * Math.min(k.w, w))) kept.push({ at: t.at, w, t }); });
  kept.forEach(({ t }) => {
    const at = world([t.at[0], t.at[1], -.9]), evergreen = /evergreen|pine|spruce|cedar|juniper/.test(t.type || ''), tall = Math.max(8, Math.min(t.height_ft || 18, 60)), wide = Math.max(7, evergreen ? tall * .3 : tall * .5, Math.min((t.size_ft && (t.size_ft[0] || t.size_ft)) || 14, evergreen ? tall * .45 : tall * .8)), near = Math.hypot(at.x, at.z) <= o.near;
    const turn = random() * 6.283, quarter = spin.setFromAxisAngle(upright, turn).clone(), one = { at, wide, tall, parts: [] }, colour = paint((evergreen ? pines : greens)[Math.floor(random() * (evergreen ? 3 : 5))]).multiplyScalar(.9 + .2 * random());
    const trunkHigh = evergreen ? tall * .2 : tall * (.3 + .16 * random()), trunkWide = Math.max(.45, wide * .045);
    const crown = evergreen ? setOf('pine' + near, cones, crownMaterial[1], near) : setOf('leaf' + near, near ? round : roundFar, crownMaterial[0], near), trunk = setOf('trunk' + near, trunkGeometry, trunkMaterial, near);
    const crownMatrix = evergreen ? new T.Matrix4().compose(at.clone().add(new T.Vector3(0, tall * .55, 0)), quarter, new T.Vector3(wide * .95, tall * 1.1, wide * .95)) : new T.Matrix4().compose(at.clone().add(new T.Vector3(0, trunkHigh + tall * .23, 0)), quarter, new T.Vector3(wide, tall * .5, wide));
    const trunkMatrix = new T.Matrix4().compose(at, quarter, new T.Vector3(trunkWide, trunkHigh, trunkWide));
    one.parts.push({ set: crown, index: crown.places.length, matrix: crownMatrix }); crown.places.push(crownMatrix); crown.colors.push(colour);
    one.parts.push({ set: trunk, index: trunk.places.length, matrix: trunkMatrix }); trunk.places.push(trunkMatrix); trunk.colors.push(new T.Color(1, 1, 1));
    one.evergreen = evergreen; crowns.push(one);
  });
  Object.values(sets).forEach(s => {
    const mesh = new T.InstancedMesh(s.geometry, s.material, s.places.length); s.places.forEach((m, i) => { mesh.setMatrixAt(i, m); mesh.setColorAt(i, s.colors[i]); }); mesh.castShadow = s.shadow; mesh.receiveShadow = true; mesh.frustumCulled = false; group.add(mesh); s.mesh = mesh;
    if (s.geometry === round || s.geometry === roundFar) movers.push(mesh);
  });

  const inside = (p, polygon) => { let hit = false; for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) { const a = polygon[i], b = polygon[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit; } return hit; };
  const size = polygon => Math.abs(polygon.reduce((s, p, i) => { const q = polygon[(i + 1) % polygon.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);

  // ---------- buildings near it: plain volumes, soft colors; houses get a pitched roof
  const walls = ['#d9d0c1', '#cdd4d6', '#dac8b0', '#c9d1be', '#d7c4bc', '#e1dbcc'], roofs = ['#7b6d65', '#5f656b', '#80675a', '#69706f', '#756c66'];
  const plain = {}, solid = color => plain[color] || (plain[color] = light.prepare(new T.MeshStandardMaterial({ color: paint(color), roughness: .95, side: T.DoubleSide, envMapIntensity: .1 }), { vary: .08, name: 'volume' }));
  const mixColor = (a, b, k) => '#' + new T.Color(a).lerp(new T.Color(b), k).getHexString();
  const houses = [], eaveOut = .9;
  const pitched = (b, wall, roof) => {                                                         // walls with the gable ends, then the roof faces; frame: u along the long side, v across
    const [cx, cy, long, short, degrees] = b.rect, r = degrees * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), top = Math.max(8, (b.height_ft || 14) - Math.min(9, Math.max(3.5, short * .22))), rise = Math.max(3.5, (b.height_ft || 14) - top), base = -.9;
    const P = (u, v, z) => world([cx + u * c - v * s, cy + u * s + v * c, z]), a = long / 2, w = short / 2, wallTris = [], roofTris = [], q = (list, p0, p1, p2, p3) => { list.push(p0, p1, p2); if (p3) list.push(p0, p2, p3); };
    const corner = [[-a, -w], [a, -w], [a, w], [-a, w]];
    corner.forEach(([u, v], i) => { const [u2, v2] = corner[(i + 1) % 4]; q(wallTris, P(u, v, base), P(u2, v2, base), P(u2, v2, top), P(u, v, top)); });
    const hip = b.roof === 'hip', ridge = hip ? Math.max(0, a - w) : a + eaveOut, o1 = a + eaveOut, o2 = w + eaveOut;
    const eave = top - .4, tip = top + rise;
    if (hip) { q(roofTris, P(-o1, -o2, eave), P(o1, -o2, eave), P(ridge, 0, tip), P(-ridge, 0, tip)); q(roofTris, P(o1, o2, eave), P(-o1, o2, eave), P(-ridge, 0, tip), P(ridge, 0, tip)); q(roofTris, P(o1, -o2, eave), P(o1, o2, eave), P(ridge, 0, tip)); q(roofTris, P(-o1, o2, eave), P(-o1, -o2, eave), P(-ridge, 0, tip)); }
    else { q(roofTris, P(-o1, -o2, eave), P(o1, -o2, eave), P(o1, 0, tip), P(-o1, 0, tip)); q(roofTris, P(o1, o2, eave), P(-o1, o2, eave), P(-o1, 0, tip), P(o1, 0, tip)); q(wallTris, P(-a, -w, top), P(-a, w, top), P(-a, 0, tip - .4)); q(wallTris, P(a, w, top), P(a, -w, top), P(a, 0, tip - .4)); }
    const g = new T.BufferGeometry(), all = [...roofTris, ...wallTris], array = new Float32Array(all.length * 3); all.forEach((p, i) => { array[i * 3] = p.x; array[i * 3 + 1] = p.y; array[i * 3 + 2] = p.z; }); g.setAttribute('position', new T.BufferAttribute(array, 3)); g.addGroup(0, roofTris.length, 0); g.addGroup(roofTris.length, wallTris.length, 1);
    return { geometry: flatGeometry(g), top: top + rise };
  };
  o.neighbors.forEach((b, i) => {
    const wall = b.wall === 'brick' ? '#b9806c' : walls[i % walls.length], house = b.roof === 'gable' || b.roof === 'hip' ? pitched(b, wall) : null;
    let geometry, top = b.height_ft || 14, roof = mixColor(b.roof_color || '#bdbbb4', '#5f6368', .6);
    if (house) { geometry = house.geometry; top = house.top; roof = roofs[(i * 3) % roofs.length]; } else {
      const hull = points => { const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]), turn = (o, a, c) => (a[0] - o[0]) * (c[1] - o[1]) - (a[1] - o[1]) * (c[0] - o[0]), half = list => { const out = []; list.forEach(p => { while (out.length > 1 && turn(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop(); out.push(p); }); out.pop(); return out; }; return [...half(sorted), ...half([...sorted].reverse())]; };   // a plain volume: the hull always triangulates
      const outline = hull(b.polygon), shape = new T.Shape(outline.map(p => new T.Vector2(p[0] + middle().x, p[1] - middle().z)));
      geometry = new T.ExtrudeGeometry(shape, { depth: (b.height_ft || 14) + .9, bevelEnabled: false }); geometry.rotateX(-Math.PI / 2); geometry.translate(0, -.9, 0);
    }
    const roofMaterial = solid(roof); roofMaterial.side = T.DoubleSide;                          // the flat top shows from above whatever the outline direction is
    const mesh = new T.Mesh(geometry, [roofMaterial, solid(wall)]); mesh.castShadow = mesh.receiveShadow = true; group.add(mesh); houses.push({ mesh, polygon: b.polygon.map(p => world([p[0], p[1], 0])).map(p => [p.x, p.z]), top });
  });
  function middle() { return world([0, 0, 0]); }
  houses.forEach(h => { const xs = h.polygon.map(p => p[0]), zs = h.polygon.map(p => p[1]); h.box = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]; });

  function setMonth(month) {
    const bare = month < 3 || month > 10, autumn = month === 10 || month === 9, spring = month === 3;
    movers.forEach(m => { m.visible = !bare; }); crownMaterial[0].color.setRGB(1, 1, 1); if (autumn) crownMaterial[0].color.setRGB(2.1, .85, .55); else if (spring) crownMaterial[0].color.setRGB(1.15, 1.2, .8);
    const dry = month < 3 || month > 9; season.value.setRGB(...(dry ? [1.25, 1.05, .9] : [1, 1, 1])); 
  }
  const spot = new T.Vector3(), gone = new T.Matrix4().makeScale(0, 0, 0);
  function clearView(from, targets) {
    let changed = false;
    houses.forEach(h => { const [x0, z0, x1, z1] = h.box, blocks = target => { for (let i = 0; i <= 24; i++) { spot.copy(from); if (target) spot.lerp(target, i / 24); if (spot.y < h.top + 3 && spot.x > x0 && spot.x < x1 && spot.z > z0 && spot.z < z1 && inside([spot.x, spot.z], h.polygon)) return true; } return false; }; const show = !blocks(null) && !targets.some(blocks); if (show !== h.mesh.visible) changed = true; h.mesh.visible = show; });
    crowns.forEach(t => { const hide = Math.hypot(from.x - t.at.x, from.z - t.at.z) < t.wide * .75 && from.y < t.tall * 1.1; if (hide === !!t.hidden) return; t.hidden = hide; changed = true; t.parts.forEach(p => { p.set.mesh.setMatrixAt(p.index, hide ? gone : p.matrix); p.set.mesh.instanceMatrix.needsUpdate = true; }); });
    return changed;
  }
  return { setMonth, clearView };
}
