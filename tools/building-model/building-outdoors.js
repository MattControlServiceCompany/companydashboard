/*
 * Everything around the building: the aerial photo as the ground, trees, long grass and the houses near it. Needs three.js r128 as the global THREE.
 *
 * const outdoors = makeBuildingOutdoors({ group, world, light, textures, aerial, near, trees, grassAreas, neighbors, phone });
 * near = distance in feet from the middle with full trees and shadows; aerial { image, x0, y0, x1, y1 } feet; trees [{ at, size_ft, height_ft, type }]; grassAreas [{ polygon, holes, z, tall, group }]; neighbors [{ polygon, height_ft, wall_color or wall 'brick', roof_color }]
 * outdoors.setMonth(0-11); outdoors.clearView(camera position, points of the building) hides the houses and trees that stand in the way
 */
function makeBuildingOutdoors(o) {
  const T = THREE, { group, world, light, textures, phone } = o, level = textures.facts.level, paint = css => new T.Color(css).convertSRGBToLinear();
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const picture = (image, repeat) => { const t = new T.Texture(image); t.encoding = T.sRGBEncoding; t.anisotropy = 8; if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping; t.needsUpdate = true; return t; };
  const middle = world([0, 0, 0]);                                                // scene point of the feet origin

  // ---------- ground
  const grass = picture(textures.images.grass, true), asphalt = picture(textures.images.asphalt, true), aerial = o.aerial;
  const groundUse = { aerialPicture: { value: aerial ? picture(aerial.image) : grass }, aerialBox: { value: aerial ? new T.Vector4(aerial.x0 + middle.x, middle.z - aerial.y1, aerial.x1 - aerial.x0, aerial.y1 - aerial.y0) : new T.Vector4(0, 0, 1, 1) }, asphaltPicture: { value: asphalt }, hasAerial: { value: aerial ? 1 : 0 }, season: { value: new T.Color(1, 1, 1) } };
  const groundMaterial = light.prepare(new T.MeshStandardMaterial({ color: '#ffffff', map: grass, roughness: 1, side: T.DoubleSide, envMapIntensity: 0 }), { name: 'ground', uniforms: groundUse, declare: 'uniform sampler2D aerialPicture, asphaltPicture; uniform vec4 aerialBox; uniform float hasAerial; uniform vec3 season;',
    color: `vec2 q = ( placeAt.xz - aerialBox.xy ) / aerialBox.zw; float at = hasAerial * smoothstep( 0., .1, min( min( q.x, 1. - q.x ), min( q.y, 1. - q.y ) ) );
vec3 near = pow( texture2D( aerialPicture, vec2( q.x, 1. - q.y ) ).rgb, vec3( 2.2 ) ), field = vec3( .1, .115, .055 ) * ( .75 + .5 * cloudy( placeAt.xz * .004 ) ); near = mix( field, near * .52, at );
float green = smoothstep( -.02, .05, ( near.g - near.b ) / ( near.r + near.g + near.b ) ); vec3 blade = diffuseColor.rgb / ${level.toFixed(3)}, stone = texture2D( asphaltPicture, placeAt.xz / 7. ).rgb / ${level.toFixed(3)};
diffuseColor.rgb = near * mix( stone, blade * season, green );` });
  const ground = new T.Mesh(new T.CircleGeometry(4400, 64), groundMaterial); ground.rotation.x = -Math.PI / 2; ground.position.y = -.95; ground.receiveShadow = true;
  { const p = ground.geometry.attributes.position, uv = ground.geometry.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 4.6, p.getY(i) / 4.6); } group.add(ground);
  aerial && (groundUse.aerialPicture.value.encoding = T.LinearEncoding, groundUse.aerialPicture.value.anisotropy = 16); asphalt.encoding = T.sRGBEncoding;

  // ---------- trees: one crown of leaf pictures for each shape, repeated with its own size and place
  const leaves = picture(textures.images.leaves), bark = picture(textures.images.bark, true), movers = [];
  const cutOut = (map, color) => { const m = light.prepare(new T.MeshStandardMaterial({ map, alphaTest: .3, color, roughness: .85, side: T.DoubleSide, envMapIntensity: .15 }), { leaves: true }), d = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map, alphaTest: .42, side: T.DoubleSide }); return [m, d]; };
  const add = (geometry, [material, depth], places, colors) => { if (!places.length) return null; const mesh = new T.InstancedMesh(geometry, material, places.length); places.forEach((m, i) => { mesh.setMatrixAt(i, m); if (colors) mesh.setColorAt(i, colors[i]); }); if (depth) mesh.customDepthMaterial = depth; mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; group.add(mesh); return mesh; };
  const cards = (list) => { const g = new T.BufferGeometry(), position = [], normal = [], uv = [], index = []; list.forEach(c => { const k = position.length / 3; [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b]) => { const p = c.at.clone().addScaledVector(c.right, a * c.size).addScaledVector(c.up, b * c.size); position.push(p.x, p.y, p.z); normal.push(c.normal.x, c.normal.y, c.normal.z); uv.push((a + 1) / 2, (b + 1) / 2); }); index.push(k, k + 1, k + 2, k, k + 2, k + 3); }); g.setAttribute('position', new T.Float32BufferAttribute(position, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(normal, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(index); return g; };
  const anyWay = () => new T.Vector3(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1).normalize();
  const crown = (count, evergreen, larger) => {                                          // inside a ball of radius 1 around (0, 0, 0)
    const lobes = Array.from({ length: 9 }, (_, i) => { const a = i * 2.4 + random(), y = -.45 + .95 * i / 8, r = Math.sqrt(Math.max(.05, 1 - y * y)) * .52; return [new T.Vector3(Math.cos(a) * r, y * .75, Math.sin(a) * r), .36 + .14 * random()]; }), out = [];
    for (let i = 0; i < count; i++) {
      let at, normal; if (evergreen) { const y = random() ** 1.4, a = random() * 6.283, r = (1 - y) * (.75 + .25 * random()) * .95 + .03; at = new T.Vector3(Math.cos(a) * r, y * 2 - 1, Math.sin(a) * r); normal = new T.Vector3(Math.cos(a), .45, Math.sin(a)).normalize(); } else { const [c, r] = lobes[i % lobes.length], d = anyWay(); at = c.clone().addScaledVector(d, r * (.7 + .3 * random())); normal = at.clone().multiplyScalar(.75).add(d.multiplyScalar(.5)).add(new T.Vector3(0, .25, 0)).normalize(); }
      const right = anyWay(), up = right.clone().cross(anyWay()).normalize(); right.cross(up).normalize(); out.push({ at, right, up, normal, size: larger * (evergreen ? .1 + .1 * (1 - at.y) * .6 : .17 + .07 * random()) });
    }
    return cards(out);
  };
  const branch = (positions, normals, uvs, a, b, r0, r1) => { const n = 7, d = b.clone().sub(a).normalize(), s = Math.abs(d.y) > .9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0), u = s.clone().cross(d).normalize(), v = d.clone().cross(u), length = a.distanceTo(b); for (let i = 0; i < n; i++) { const P = (k, p, r) => { const w = k / n * 2 * Math.PI, q = u.clone().multiplyScalar(Math.cos(w)).addScaledVector(v, Math.sin(w)); return [p.clone().addScaledVector(q, r), q, [k / n * 2, p === a ? 0 : length * 4]]; }; const c = [P(i, a, r0), P(i + 1, a, r0), P(i + 1, b, r1), P(i, b, r1)]; [0, 1, 2, 0, 2, 3].forEach(k => { positions.push(c[k][0].x, c[k][0].y, c[k][0].z); normals.push(c[k][1].x, c[k][1].y, c[k][1].z); uvs.push(...c[k][2]); }); } };
  const trunk = () => { const p = [], n = [], u = [], fork = new T.Vector3(.02, .42, 0); branch(p, n, u, new T.Vector3(0, -.03, 0), fork, .028, .02); for (let i = 0; i < 6; i++) { const a = i * 1.05 + random() * .5, far = .12 + .12 * random(), end = new T.Vector3(Math.cos(a) * far, .58 + .14 * random(), Math.sin(a) * far), from = new T.Vector3(.02 * i / 6, .27 + .15 * i / 6, 0); branch(p, n, u, from, end, .012, .004); for (let k = 0; k < 3; k++) branch(p, n, u, from.clone().lerp(end, .45 + .2 * k), end.clone().add(new T.Vector3((random() - .5) * .2, .03 + .08 * random(), (random() - .5) * .2)), .005, .0015); } const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(n, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(u, 2)); return g; };
  const kinds = { deciduous: [[], [], []], evergreen: [[]], 'far deciduous': [[], []], 'far evergreen': [[]] }, spin = new T.Quaternion(), upright = new T.Vector3(0, 1, 0);
  o.trees.forEach((t, i) => { const at = world([t.at[0], t.at[1], -.9]), set = kinds[(Math.hypot(at.x, at.z) > o.near ? 'far ' : '') + (/evergreen|pine|spruce|cedar|juniper/.test(t.type || '') ? 'evergreen' : 'deciduous')], tall = Math.max(6, t.height_ft || 17), wide = Math.max((t.size_ft && (t.size_ft[0] || t.size_ft)) || 16, tall * (/evergreen/.test(t.type || '') ? .3 : .55)); set[i % set.length].push({ at, wide, tall }); });
  const crowns = [];
  const leafCards = phone ? 220 : 480, leafParts = cutOut(leaves, new T.Color(1, 1, 1)), pineParts = cutOut(leaves, new T.Color(1, 1, 1)), barkMaterial = light.prepare(new T.MeshStandardMaterial({ map: bark, color: paint('#6f5f50').multiplyScalar(1 / level), roughness: 1, envMapIntensity: 0 }));
  Object.entries(kinds).forEach(([kind, shapes]) => shapes.forEach(list => {
    if (!list.length) return; const pine = /evergreen/.test(kind), far = /far/.test(kind), low = pine ? .06 : .2, turns = list.map(() => random() * 6.283);
    const parts = [], keep = (geometry, material, places, colors) => { const mesh = add(geometry, material, places, colors); parts.push({ mesh, places }); return mesh; }; crowns.push({ list, parts });
    const tops = keep(crown(far ? Math.round(leafCards / 5) : leafCards, pine, far ? 1.7 : 1), pine ? pineParts : leafParts, list.map((t, i) => new T.Matrix4().compose(t.at.clone().add(new T.Vector3(0, t.tall * (1 + low) / 2, 0)), spin.setFromAxisAngle(upright, turns[i]).clone(), new T.Vector3(t.wide / 2 * .98, t.tall * (1 - low) / 2 * (pine ? 1 : 1.04), t.wide / 2 * .98))), list.map(() => { const v = .8 + .4 * random(), w = random(); return paint(pine ? '#41583a' : '#5d7a35').multiplyScalar(v / level).multiply(new T.Color(.85 + .3 * w, 1, .9)); }));
    if (!pine) movers.push(tops); if (far) tops.castShadow = false; else keep(trunk(), [barkMaterial], list.map((t, i) => new T.Matrix4().compose(t.at, spin.setFromAxisAngle(upright, turns[i]).clone(), new T.Vector3(t.wide * .95, t.tall, t.wide * .95))));
  }));

  // ---------- long grass on planted roofs and in planting beds
  const inside = (p, polygon) => { let hit = false; for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) { const a = polygon[i], b = polygon[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit; } return hit; };
  const size = polygon => Math.abs(polygon.reduce((s, p, i) => { const q = polygon[(i + 1) % polygon.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2), total = o.grassAreas.reduce((s, a) => s + size(a.polygon), 0), each = Math.max(total / (phone ? 3500 : 14000), 1.1), sets = new Map();
  o.grassAreas.forEach(a => {
    if (!sets.has(a.group)) sets.set(a.group, [[], []]); const [spots, shades] = sets.get(a.group);
    const xs = a.polygon.map(p => p[0]), ys = a.polygon.map(p => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), dx = Math.max(...xs) - x0, dy = Math.max(...ys) - y0, tries = Math.round(dx * dy / each);
    for (let i = 0; i < tries; i++) { const p = [x0 + random() * dx, y0 + random() * dy]; if (!inside(p, a.polygon) || a.holes.some(h => inside(p, h))) continue; const patch = Math.sin(p[0] * .13) * Math.cos(p[1] * .17 + 1) * .5 + .5, tall = a.tall * (.6 + .5 * random() + .3 * patch); spots.push(new T.Matrix4().compose(world([p[0], p[1], a.z]), spin.setFromAxisAngle(upright, random() * 3.14).clone(), new T.Vector3(tall * 1.5, tall, tall * 1.5))); shades.push(new T.Color(1, 1, 1).multiplyScalar(.75 + .45 * random()).multiply(new T.Color(1, .95 + .1 * patch, .85 + .2 * patch))); }
  });
  const tuftCards = cards([0, 1, 2].map(i => { const a = i * 1.047; return { at: new T.Vector3(0, .5, 0), right: new T.Vector3(Math.cos(a), 0, Math.sin(a)), up: upright, normal: upright, size: .5 }; }));
  const tuftParts = cutOut(picture(textures.images.tuft), new T.Color(1, 1, 1)); sets.forEach(([spots, shades], part) => { const mesh = add(tuftCards, tuftParts, spots, shades); if (mesh) part.add(mesh); });

  // ---------- houses near the building: only the outline and the height are known
  const brickWall = light.prepare(new T.MeshStandardMaterial({ map: picture(textures.images.brick, true), color: paint('#a5685a').multiplyScalar(1 / level), roughness: .95, side: T.DoubleSide, envMapIntensity: .1 }), { vary: .12 }); brickWall.map.repeat.set(1 / textures.facts.brick.feet[0], 1 / textures.facts.brick.feet[1]);
  const houses = [], plain = {}; const solid = color => plain[color] || (plain[color] = light.prepare(new T.MeshStandardMaterial({ color: paint(color), roughness: .95, side: T.DoubleSide, envMapIntensity: .1 }), { vary: .12 }));
  o.neighbors.forEach(b => { const outline = size(b.polygon) && b.polygon.reduce((s, p, i) => { const q = b.polygon[(i + 1) % b.polygon.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) < 0 ? [...b.polygon].reverse() : b.polygon, shape = new T.Shape(outline.map(p => new T.Vector2(p[0] + middle.x, p[1] - middle.z))), g = new T.ExtrudeGeometry(shape, { depth: (b.height_ft || 14) + .9, bevelEnabled: false }); g.rotateX(-Math.PI / 2); g.translate(0, -.9, 0); const mesh = new T.Mesh(g, [solid(b.roof_color || '#a9a59c'), b.wall === 'brick' ? brickWall : solid(b.wall_color || '#b9ad9e')]); mesh.castShadow = mesh.receiveShadow = true; group.add(mesh); houses.push({ mesh, polygon: b.polygon.map(p => [p[0] + middle.x, middle.z - p[1]]), top: b.height_ft || 14 }); });
  houses.forEach(h => { const xs = h.polygon.map(p => p[0]), zs = h.polygon.map(p => p[1]); h.box = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]; });

  function setMonth(month) {
    const bare = month < 3 || month > 10, autumn = month === 10 || month === 9, spring = month === 3; movers.forEach(m => { m.visible = !bare; }); leafParts[0].color.set(autumn ? '#ffffff' : '#ffffff'); if (autumn) leafParts[0].color.setRGB(2.1, .85, .55); else if (spring) leafParts[0].color.setRGB(1.15, 1.2, .8);
    const dry = month < 3 || month > 9; tuftParts[0].color.copy(paint(dry ? '#a08c62' : '#8c9056')).multiplyScalar(1 / level); groundUse.season.value.setRGB(...(dry ? [1.35, 1.05, .9] : [1, 1, 1]));
  }
  const spot = new T.Vector3(), gone = new T.Matrix4().makeScale(0, 0, 0);
  function clearView(from, targets) {
    houses.forEach(h => { const [x0, z0, x1, z1] = h.box, blocks = target => { for (let i = 0; i <= 24; i++) { spot.copy(from); if (target) spot.lerp(target, i / 24); if (spot.y < h.top + 3 && spot.x > x0 && spot.x < x1 && spot.z > z0 && spot.z < z1 && inside([spot.x, spot.z], h.polygon)) return true; } return false; }; h.mesh.visible = !blocks(null) && !targets.some(blocks); });
    crowns.forEach(c => c.list.forEach((t, i) => { const hide = Math.hypot(from.x - t.at.x, from.z - t.at.z) < t.wide * .75 && from.y < t.tall * 1.1; if (hide === !!t.hidden) return; t.hidden = hide; c.parts.forEach(p => { p.mesh.setMatrixAt(i, hide ? gone : p.places[i]); p.mesh.instanceMatrix.needsUpdate = true; }); }));
  }
  return { setMonth, clearView };
}
