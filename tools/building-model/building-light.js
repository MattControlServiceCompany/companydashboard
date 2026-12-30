/*
 * Light of the 3D building view: sun, sky and room lamps with soft shadows, a photo sky, reflections, and the last step to screen colors.
 * While the camera moves, one quick picture is drawn for each frame. When it stops, many pictures with other sun, sky and lamp directions
 * are added up: this gives soft shadows below roofs, in corners and in rooms. Needs three.js r128 as the global THREE.
 *
 * const light = makeBuildingLight({ renderer, view, casters, camera, size, textures, phone, afterDraw });
 * light.prepare(material, options)      one material gets the light of its place (inside or outside)
 * light.setPlaces(canvas, box)          picture from above: green = inside, red = height of the roof (0-255 = 0-64 ft); box [x, z, width, depth]
 * light.setTime({ sun, day, lamps, view }), light.draw(width, height), light.isInside(x, z)
 */
function makeBuildingLight(o) {
  const T = THREE, { renderer, view, camera, phone } = o, gl = renderer.getContext(), facts = o.textures.facts;
  renderer.setPixelRatio(1); renderer.outputEncoding = T.LinearEncoding; renderer.toneMapping = T.NoToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
  const wholeFloat = !!gl.getExtension('EXT_color_buffer_float'), numbers = wholeFloat || gl.getExtension('EXT_color_buffer_half_float') ? T.HalfFloatType : T.UnsignedByteType;
  const many = phone ? 20 : 32, black = () => new T.Color(0, 0, 0), rgb = (r, g, b) => new T.Color(r, g, b);

  // ---------- light of a place
  const place = { placeMap: { value: null }, placeBox: { value: new T.Vector4(0, 0, 1, 1) }, outUp: { value: black() }, outDown: { value: black() }, inUp: { value: black() }, inDown: { value: black() }, inGloss: { value: .12 }, lampPlace: { value: 0 }, haze: { value: new T.Vector4(.7, .8, .9, 0) }, cut: { value: .3 }, hazeFrom: { value: 700 } };
  const places = `
uniform sampler2D placeMap; uniform vec4 placeBox; uniform vec3 outUp, outDown, inUp, inDown; uniform float inGloss, lampPlace, cut, hazeFrom, vary, joints; uniform vec4 haze; varying vec3 placeAt; varying vec3 placeNormal; float isInside;
float insideOf(vec3 p){ vec2 q=(p.xz-placeBox.xy)/placeBox.zw; if(q.x<0.||q.y<0.||q.x>1.||q.y>1.) return 0.; vec4 m=texture2D(placeMap,q); return step(.5,m.g)*step(p.y,m.r*64.); }
float dots(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float cloudy(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(dots(i),dots(i+vec2(1,0)),f.x),mix(dots(i+vec2(0,1)),dots(i+vec2(1,1)),f.x),f.y); }
`;
  const change = (text, from, to) => { if (!text.includes(from)) throw new Error('three.js part not found: ' + from.slice(0, 50)); return text.replace(from, to); };
  const chunk = T.ShaderChunk;
  const lightsBegin = change(change(chunk.lights_fragment_begin, 'getDirectionalDirectLightIrradiance( directionalLight, geometry, directLight );', 'getDirectionalDirectLightIrradiance( directionalLight, geometry, directLight ); directLight.color *= lightPlace[ i ];'),
    'vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );', 'vec3 irradiance = PI * mix( mix( outDown, outUp, placeUp ), mix( inDown, inUp, placeUp ), isInside );');
  const lightsMaps = change(change(chunk.lights_fragment_maps, 'iblIrradiance += getLightProbeIndirectIrradiance( geometry, maxMipLevel );', ''), '#ifdef CLEARCOAT', 'radiance *= mix( 1., inGloss, isInside );\n\t#ifdef CLEARCOAT');
  // options: glass, leaves (light passes through, no front and back), vary (large soft spots on big areas), joints (feet between the lines of a concrete walk)
  function prepare(material, options) {
    const use = options || {};
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, place, { vary: { value: use.vary || 0 }, joints: { value: use.joints || 0 } }, use.uniforms);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 placeAt; varying vec3 placeNormal;').replace('#include <project_vertex>', '#include <project_vertex>\nvec4 placePoint = vec4( transformed, 1. ); vec3 placeFace = objectNormal;\n#ifdef USE_INSTANCING\nplacePoint = instanceMatrix * placePoint; placeFace = mat3( instanceMatrix ) * placeFace;\n#endif\nplaceAt = ( modelMatrix * placePoint ).xyz; placeNormal = placeFace;');
      let f = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + places + (use.declare || ''));
      const face = use.leaves ? '1.' : '( gl_FrontFacing ? 1. : -1. )';
      if (use.leaves) f = f.replace('#include <alphatest_fragment>', 'if ( diffuseColor.a < cut ) discard; diffuseColor.a = 1.;');     // each added picture cuts at another level: soft edges
      if (use.leaves) f = f.replace('#include <normal_fragment_begin>', chunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
      f = f.replace('#include <map_fragment>', '#include <map_fragment>\n' + (use.color || '') + '\nif( vary > 0. ) diffuseColor.rgb *= 1. + vary * ( cloudy( placeAt.xz * .035 + placeAt.y * .02 ) + .6 * cloudy( placeAt.zx * .13 + placeAt.y * .09 ) - .8 );\nif( joints > 0. ){ vec2 j = abs( fract( placeAt.xz / joints ) - .5 ) * joints, w = fwidth( placeAt.xz ) + .02; vec2 k = smoothstep( .5 * joints - .03 - w, vec2( .5 * joints - .02 ), j ) * min( vec2( 1. ), .06 / w ); diffuseColor.rgb *= 1. - .4 * max( k.x, k.y ); }');
      f = f.replace('#include <lights_fragment_begin>', `vec3 placeFacing = normalize( placeNormal ) * ${face}; isInside = insideOf( placeAt + placeFacing * .6 ); float placeUp = placeFacing.y * .5 + .5, lightPlace[ 3 ]; lightPlace[ 0 ] = 1.; lightPlace[ 1 ] = 1.; lightPlace[ 2 ] = isInside * lampPlace;\n` + lightsBegin).replace('#include <lights_fragment_maps>', lightsMaps);
      if (use.glass) f = f.replace('#include <fog_fragment>', 'float edge = pow( 1. - abs( dot( normalize( normal ), geometry.viewDir ) ), 5. ), shine = .13 + .87 * edge; gl_FragColor = vec4( radiance * shine + reflectedLight.directSpecular * .25 + totalEmissiveRadiance + diffuseColor.rgb * .012, clamp( ( .1 + shine ) * ( isInside > .5 ? .55 : 1. ) + .3 * totalEmissiveRadiance.r, 0., 1. ) * opacity );'); else f = f.replace('#include <fog_fragment>', 'gl_FragColor.rgb = mix( gl_FragColor.rgb, haze.rgb, ( 1. - exp( -max( 0., length( vViewPosition ) - hazeFrom ) / 1500. ) ) * haze.a );');
      shader.fragmentShader = f;
    };
    material.customProgramCacheKey = () => [use.glass, use.leaves, use.name].join();
    if (use.glass) { material.transparent = true; material.depthWrite = false; material.blending = T.CustomBlending; material.blendSrc = T.OneFactor; material.blendDst = T.OneMinusSrcAlphaFactor; material.blendSrcAlpha = T.OneFactor; material.blendDstAlpha = T.OneMinusSrcAlphaFactor; }
    return material;
  }

  // ---------- sun, sky and lamps: three lights with shadows, always in this order
  const makeLight = (pixels, reach) => { const l = new T.DirectionalLight('#ffffff', 0); l.castShadow = true; l.shadow.autoUpdate = false; l.shadow.mapSize.set(pixels, pixels); Object.assign(l.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 10, far: 3000 }); l.shadow.bias = -.0004; view.add(l, l.target); return l; };
  const wide = Math.max(o.size * .75, 330), sun = makeLight(phone ? 2048 : 4096, wide), sky = makeLight(phone ? 1024 : 2048, wide), lamp = makeLight(phone ? 1024 : 2048, o.size * .54);
  sun.shadow.normalBias = .14; sky.shadow.normalBias = .3; lamp.shadow.normalBias = .12;
  const from = (l, direction) => { l.position.copy(direction).multiplyScalar(1400); l.updateMatrixWorld(); l.target.updateMatrixWorld(); };
  // the lamps shine through ceilings, roofs and ducts: their shadow picture has its own list of parts (layer 1)
  const lampScene = new T.Scene(), nowhere = new T.PerspectiveCamera(1, 1, 1, 2), dot = new T.WebGLRenderTarget(1, 1); lampScene.autoUpdate = false; lampScene.children.push(o.casters, lamp); nowhere.layers.set(1); lamp.layers.enable(1); nowhere.position.set(0, 90000, 0); nowhere.lookAt(0, 180000, 0); nowhere.updateMatrixWorld();
  const castLamp = () => { lamp.shadow.needsUpdate = true; renderer.shadowMap.needsUpdate = true; renderer.setRenderTarget(dot); renderer.render(lampScene, nowhere); lamp.shadow.needsUpdate = false; };

  // ---------- photo sky: the picture turns so that its sun is in the calculated direction
  const skyPicture = new T.Texture(o.textures.images.sky); skyPicture.wrapS = T.RepeatWrapping; skyPicture.minFilter = T.LinearFilter; skyPicture.generateMipmaps = false; skyPicture.needsUpdate = true;
  const skyUse = { picture: { value: skyPicture }, shift: { value: 0 }, tint: { value: rgb(1, 1, 1) }, low: { value: rgb(.6, .7, .8) }, lowShare: { value: 0 }, below: { value: rgb(.3, .33, .25) }, horizon: { value: rgb(.7, .8, .9) } };
  const skyCode = 'uniform sampler2D picture; uniform float shift, lowShare; uniform vec3 tint, low, below, horizon; vec3 skyOf(vec3 n){ float up=asin(clamp(n.y,-1.,1.)), seen=1.5707963*pow(clamp(up/1.5707963,0.,1.),.72); vec2 q=vec2(atan(n.x,-n.z)/6.2831853+shift,1.-clamp((1.5707963-seen)/1.5707963,0.,.985)); vec3 c=pow(texture2D(picture,q).rgb,vec3(2.2)); c*=1.+1.6*smoothstep(.75,1.,max(c.r,max(c.g,c.b))); c*=tint; c=mix(c,low,lowShare*exp(-max(up,0.)*5.)); float near=clamp(1.-abs(n.y)/.16,0.,1.); c=mix(c,horizon,near*near*(3.-2.*near)); return mix(c,below,smoothstep(.0,-.03,n.y)); }';
  const skyMaterial = new T.ShaderMaterial({ side: T.BackSide, depthWrite: false, uniforms: skyUse, vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying vec3 d;' + skyCode + 'void main(){gl_FragColor=vec4(skyOf(normalize(d)),1.);\n#include <encodings_fragment>\n}' });
  const dome = new T.Mesh(new T.SphereGeometry(4500, 48, 24), skyMaterial); dome.renderOrder = -2; dome.frustumCulled = false; view.add(dome);
  const reflections = new T.PMREMGenerator(renderer), skyRoom = new T.Scene(); skyRoom.add(new T.Mesh(new T.SphereGeometry(50, 48, 24), skyMaterial.clone())); skyRoom.children[0].material.uniforms = skyUse;
  let mirrored = null;

  // ---------- pictures that are added up
  const target = (samples, type) => { const options = { type, minFilter: T.NearestFilter, magFilter: T.NearestFilter, format: T.RGBAFormat, stencilBuffer: true, generateMipmaps: false }, r = samples ? new T.WebGLMultisampleRenderTarget(2, 2, options) : new T.WebGLRenderTarget(2, 2, options); if (samples) r.samples = samples; return r; };
  const quick = target(2, numbers), one = target(0, numbers), sums = [0, 1].map(() => target(0, wholeFloat ? T.FloatType : numbers));
  const flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), page = new T.Mesh(new T.PlaneGeometry(2, 2)), pageView = new T.Scene(); page.frustumCulled = false; pageView.add(page);
  const step = (uniforms, code) => new T.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms, vertexShader: 'varying vec2 q;void main(){q=uv;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: 'varying vec2 q;' + code });
  const addStep = step({ before: { value: null }, now: { value: null }, share: { value: 1 } }, 'uniform sampler2D before,now;uniform float share;void main(){vec3 c=min(texture2D(now,q).rgb,vec3(12.));gl_FragColor=vec4(mix(texture2D(before,q).rgb,c,share),1.);}');
  const lastStep = step({ first: { value: null }, sum: { value: null }, share: { value: 0 }, exposure: { value: 1 }, film: { value: 1 } }, `uniform sampler2D first,sum;uniform float share,exposure,film;
vec3 aces(vec3 c){ const mat3 a=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777),b=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602); c=a*(c/.6); c=(c*(c+.0245786)-.000090537)/(c*(.983729*c+.432951)+.238081); return clamp(b*c,0.,1.); }
void main(){ vec3 c=mix(texture2D(first,q).rgb,texture2D(sum,q).rgb,share)*exposure; vec3 k=aces(c); k=mix(vec3(dot(k,vec3(.2126,.7152,.0722))),k,.84); c=mix(clamp(c,0.,1.),k,film); c=mix(c*12.92,1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055,step(.0031308,c)); c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.; gl_FragColor=vec4(c,1.); }`);
  const runStep = (material, to) => { page.material = material; renderer.setRenderTarget(to); renderer.render(pageView, flat); };

  // ---------- one time of the day
  const ROOM_FILL = 1.7;                                                        // room light that fills the shadow side of a wall: Extra White paint looked gray at 1
  const now = { sun: new T.Vector3(0, 1, 0), sunColor: black(), skyColor: black(), bounce: black(), lamps: black(), film: 1, insideGain: 1 };
  const why = {}; let shadowDraws = 0, lastScene = null, placePixels = null, count = 0, timer = 0, width = 0, height = 0;
  const isInside = (x, z) => { if (!placePixels) return false; const b = place.placeBox.value, i = Math.floor((x - b.x) / b.z * placePixels.width), j = Math.floor((z - b.y) / b.w * placePixels.height); return i >= 0 && j >= 0 && i < placePixels.width && j < placePixels.height && placePixels.data[(j * placePixels.width + i) * 4 + 1] > 127; };
  function setTime(t) {
    const plain = t.view !== 'outside' && t.view !== 'walk', lampView = t.view === 'lights', day = plain ? 1 : t.day, up = t.sun.y, low = 1 - Math.min(1, Math.max(0, up / .4)), warm = low * low;
    now.sun.copy(plain && up < .45 ? new T.Vector3(-.45, .8, .42).normalize() : t.sun);
    now.sunColor.setRGB(1, .93 - .22 * warm * (plain ? 0 : 1), .82 - .45 * warm * (plain ? 0 : 1)).multiplyScalar(lampView ? 0 : plain ? 1.5 : 2.5 * Math.max(0, Math.min(1, (up + .01) / .22)));
    now.skyColor.setRGB(.52, .6, .7).multiplyScalar(lampView ? .22 : .075 + .92 * day * (plain ? 1.05 : 1));
    now.bounce.copy(now.sunColor).multiplyScalar(.16 * Math.max(.1, now.sun.y)).add(now.skyColor.clone().multiplyScalar(.22)); now.bounce.b *= .85;
    now.lamps.setRGB(1, .955, .88).multiplyScalar(t.lamps || lampView ? .82 : .03); place.lampPlace.value = plain && !lampView ? 0 : 1; now.film = t.view === 'temperatures' ? 0 : 1; now.plain = plain; now.night = plain ? 0 : 1 - day;
    // one exposure for the whole view (the camera never changes it); rooms get their extra light from the lamps and the inside fill, not from the exposure
    lastStep.uniforms.exposure.value = plain ? .8 : .64 + .5 * now.night; now.insideGain = place.lampPlace.value ? 1.02 / lastStep.uniforms.exposure.value : 1; now.skyColor.r *= 1 - .45 * now.night; now.skyColor.g *= 1 - .25 * now.night;
    dirty = true; why.time = (why.time || 0) + 1;
    const horizon = Math.atan2(now.sun.x, -now.sun.z) / (2 * Math.PI); skyUse.shift.value = facts.sky.sun_at - horizon;
    skyUse.tint.value.setRGB(1.5 * day + .035, 1.47 * day + .05, 1.45 * day + .085); skyUse.low.value.setRGB(1.05, .56, .3).multiplyScalar(day * .9 + .02); skyUse.lowShare.value = plain ? 0 : Math.max(0, warm - .25) * Math.min(1, day * 2);
    skyUse.below.value.setRGB(...(plain ? [.62, .65, .68] : [.24, .27, .22])).multiplyScalar(day + .02); place.haze.value.set(.62 * day + .012, .7 * day + .02, .78 * day + .035, plain ? 0 : .95); skyUse.horizon.value.setRGB(.62 * day + .012, .7 * day + .02, .78 * day + .035); if (!plain) skyUse.below.value.copy(skyUse.horizon.value);
    if (mirrored) mirrored.dispose(); mirrored = reflections.fromScene(skyRoom, 0, .1, 100); view.environment = mirrored.texture;
  }

  // ---------- pictures
  const between = new T.Vector3(), side = new T.Vector3(), over = new T.Vector3();
  // one light for the moving picture and for the standing picture: the same sun, the same sky light, the same lamp, the same colors and the same exposure.
  // The standing picture adds only small turns of each direction (a cone of about 16 degrees for the sky and the lamp, a hair for the sun): the edges of the shadows get soft. Nothing else changes.
  const skyBase = new T.Vector3(), lampBase = new T.Vector3(), up = new T.Vector3(0, 1, 0);
  // The shadow pictures are drawn only when the light changes (hour, month, view, layers: invalidate()) and in the added pictures after the camera stops. A moving frame keeps the shadow pictures
  // and the directions of the middle light that the last settle ended with: no shadow drawing while the camera moves.
  let dirty = true;
  const coneOf = (base, i, radius) => {
    const a = i * 2.399963, r = Math.sqrt((i + .5) / many) * radius; side.crossVectors(base, up).normalize(); over.crossVectors(base, side);
    return between.copy(base).addScaledVector(side, Math.cos(a) * r).addScaledVector(over, Math.sin(a) * r).normalize();
  };
  const lightFor = i => {                                                          // i = null: the base light of the moving picture; i = 0, 1, 2 ...: the same light, turned a little
    const turned = i != null;
    if (!turned && !dirty) { place.cut.value = .5; return; }                       // a moving frame: the same light and the same shadow pictures as before
    if (!turned) shadowDraws++;
    skyBase.set(-now.sun.x * .9, 1, -now.sun.z * .9).normalize(); lampBase.set(.25, 1, .15).normalize();
    from(sun, turned ? coneOf(now.sun, i, .009) : now.sun); sun.color.copy(now.sunColor); sun.intensity = 1; sun.shadow.needsUpdate = !turned || i % 2 === 0 || phone; renderer.shadowMap.needsUpdate = true;
    from(sky, turned ? coneOf(skyBase, i, .05) : skyBase); sky.color.copy(now.skyColor); sky.intensity = 1; sky.shadow.needsUpdate = true;
    from(lamp, turned ? coneOf(lampBase, i, .04) : lampBase); lamp.color.copy(now.lamps); lamp.intensity = place.lampPlace.value ? 1.15 * now.insideGain : 0;
    if (lamp.intensity) castLamp();
    dirty = false;
    place.outUp.value.copy(now.skyColor).multiplyScalar(.5); place.outDown.value.copy(now.bounce); place.cut.value = turned ? .06 + .86 * ((i * .618034 + .5) % 1) : .5;
    place.inUp.value.copy(now.lamps).multiplyScalar(.4).add(now.skyColor.clone().multiplyScalar(.08)).multiplyScalar(now.insideGain * ROOM_FILL); place.inDown.value.copy(now.lamps).multiplyScalar(.42).add(now.skyColor.clone().multiplyScalar(.05)).multiplyScalar(now.insideGain * ROOM_FILL);
  };
  const show = () => { const u = lastStep.uniforms; u.first.value = quick.texture; u.sum.value = sums[count % 2].texture; u.share.value = count < 3 ? 0 : Math.min(1, (count - 2) / 14); u.film.value = now.film; runStep(lastStep, null); };
  const camSpot = () => { dome.position.copy(camera.position); place.hazeFrom.value = 500 + camera.position.length(); };
  // While the camera moves, the quick picture has a size that keeps the frame time near 60 pictures a second (a share of the full size, the screen shows it enlarged); the standing picture has the full size.
  let fullWidth = 0, fullHeight = 0, moveShare = phone ? .75 : 1, shareNow = 0, lastDraw = 0, fastFrames = 0;
  quick.texture.minFilter = quick.texture.magFilter = T.LinearFilter;
  const sizeQuick = () => { if (shareNow !== moveShare) { shareNow = moveShare; quick.setSize(Math.max(2, Math.round(fullWidth * shareNow)), Math.max(2, Math.round(fullHeight * shareNow))); } };
  let watching = false, lastTick = 0, slowest = 0;
  const watch = tick => {                                                         // the time between two screen frames while the camera moves: too long = a smaller quick picture
    const gap = tick - lastTick; if (lastTick) { slowest = Math.max(gap, slowest * .9); if (gap > 24) { moveShare = Math.max(.45, moveShare - .1); fastFrames = 0; } else if (gap < 18 && ++fastFrames > 12 && moveShare < 1) { moveShare = Math.min(1, moveShare + .05); fastFrames = 0; } }
    lastTick = tick; if (performance.now() - lastDraw < 160) requestAnimationFrame(watch); else watching = false;
  };
  function draw(w, h) {
    if (w !== width || h !== height) { width = w; height = h; const k = Math.min(devicePixelRatio, phone ? 1.5 : 1.5); fullWidth = Math.round(w * k); fullHeight = Math.round(h * k); renderer.setSize(fullWidth, fullHeight, false); [one, ...sums].forEach(t => t.setSize(fullWidth, fullHeight)); shareNow = 0; }
    const clock = performance.now(); if (clock - lastDraw > 1500) moveShare = Math.max(moveShare, .75);                  // after a rest the first picture has the full size: it looks like the standing picture
    lastDraw = clock; if (!watching) { watching = true; lastTick = 0; requestAnimationFrame(watch); }
    sizeQuick();
    cancelAnimationFrame(timer); clearTimeout(timer); count = 0; lightFor(null); camSpot(); renderer.setRenderTarget(quick); renderer.render(view, camera); lastScene = { shadowDraws, why: Object.assign({}, why), calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, share: shareNow }; show(); timer = setTimeout(settle, Math.max(130, 3 * slowest));          // the added pictures start only when no new picture came for a while (a slow screen waits longer)
  }
  function settle() {                                                             // the camera stands still: add one more picture
    if (document.hidden) { timer = setTimeout(settle, 500); return; }
    camSpot(); lightFor(count);
    const jitter = [(count * .754877 + .5) % 1 - .5, (count * .569840 + .5) % 1 - .5]; camera.setViewOffset(one.width, one.height, jitter[0] * 1.2, jitter[1] * 1.2, one.width, one.height);
    renderer.setRenderTarget(one); renderer.render(view, camera); camera.clearViewOffset();
    addStep.uniforms.before.value = sums[count % 2].texture; addStep.uniforms.now.value = one.texture; addStep.uniforms.share.value = 1 / (count + 1); runStep(addStep, sums[(count + 1) % 2]); count++; show();
    if (count < many) timer = requestAnimationFrame(settle);
    else { dirty = true; lightFor(null); renderer.setRenderTarget(one); renderer.render(view, camera); }          // all pictures are added: the shadow pictures go back to the middle direction (the light of the next moving picture), drawn once while nothing moves
  }
  const setPlaces = (canvas, box) => { placePixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height); const t = new T.CanvasTexture(canvas); t.flipY = false; t.minFilter = t.magFilter = T.NearestFilter; t.generateMipmaps = false; place.placeMap.value = t; place.placeBox.value.set(...box); };
  return { scene: () => lastScene, prepare, setPlaces, setTime, draw, invalidate: reason => { dirty = true; why[reason || 'other'] = (why[reason || 'other'] || 0) + 1; }, isInside, progress: () => count / many, bounce: now.bounce };
}

/* loadBuildingImages({ facts, files: { name: data address } }) gives { facts, images: { name: picture } } */
function loadBuildingImages(source) {
  return Promise.all(Object.entries(source.files).map(([name, address]) => new Promise((done, stop) => { const image = new Image(); image.onload = () => done([name, image]); image.onerror = () => stop(new Error('Picture ' + name + ' does not load')); image.src = address; }))).then(list => ({ facts: source.facts, images: Object.fromEntries(list) }));
}
