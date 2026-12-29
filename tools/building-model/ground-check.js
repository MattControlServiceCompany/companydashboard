// node ground-check.js <page html> <out folder> [WxH]
// Fails when ground shapes (lawn, streets, sidewalks, stall lines) are drawn over the building, the roofs, the neighbors or the trees.
// For each view: A = the page; D = the same view with the ground hidden; E = everything hidden (sky only). Object pixels = D differs from E.
// On the object pixels A must equal D (a few glass pixels show the ground behind them, so up to 5 % is allowed).
const { chromium } = require('playwright'), path = require('path');
(async () => {
  const [html, out, size = '1280x800'] = process.argv.slice(2), [w, h] = size.split('x').map(Number);
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] }), page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on('pageerror', e => console.log('ERROR', e.message.slice(0, 300)));
  await page.goto('file:///' + html); await page.waitForFunction(() => self.buildingViewer || self.floorPlan, null, { timeout: 60000 });
  if (await page.evaluate(() => !self.buildingViewer)) { await page.click('#views button[value=outside]'); await page.waitForFunction(() => self.buildingViewer, null, { timeout: 90000 }); }          // the page opens on the floor plan: the 3D viewer loads with the first 3D view
  await page.waitForTimeout(4000);
  const views = { above: 'v.orbit.tilt=1.1;v.orbit.distance=v.orbit.distance*1.0;v.orbit.turn=-.65', side: 'v.orbit.tilt=.3;v.orbit.distance=500;v.orbit.turn=-.65', street: 'v.orbit.tilt=.06;v.orbit.distance=220;v.orbit.turn=2.2', first: '' };
  let failed = 0;
  const shot = async name => { await page.evaluate(() => { document.getElementById('hint') && document.getElementById('hint').classList.add('off'); }); await page.waitForTimeout(2500); await page.waitForFunction(() => buildingViewer.finished(), null, { timeout: 90000 }).catch(() => {}); return (await page.screenshot({ path: path.join(out, name + '.png') })).toString('base64'); };
  for (const [name, code] of Object.entries(views)) {
    await page.evaluate(() => { const v = buildingViewer, show = ['site', 'floor', 'walls', 'glazing', 'furniture', 'plumbing', 'ceiling', 'roof', 'monitors', 'equipment', 'supply', 'return', 'outdoorair', 'exhaust', 'outlets', 'pipes', 'lights', 'electrical', 'controls']; v.setView('outside'); v.setTime(5, 14); Object.keys(v.layers).forEach(k => v.setLayer(k, show.includes(k))); const known = new Set(Object.values(v.layers).map(l => l.group)); v.layers.site.group.parent.children.forEach(c => { if (!known.has(c)) c.visible = false; }); });          // groups of other page parts (floor plan) are not part of this check await page.waitForTimeout(9000);          // the camera flies to the first view and the roofs fade in
    await page.evaluate(code => { const v = buildingViewer; if (code) new Function('v', code)(v); v.redraw(); }, views[name]);
    const A = await shot('ground-' + name + '-A');
    await page.evaluate(() => { buildingViewer.layers.site.group.traverse(m => { if (m.userData && m.userData.ground) m.visible = false; }); buildingViewer.redraw(); });
    const D = await shot('ground-' + name + '-D');
    await page.evaluate(() => { Object.values(buildingViewer.layers).forEach(l => { l.group.userData.was = l.group.visible; l.group.visible = false; }); buildingViewer.redraw(); });
    const E = await shot('ground-' + name + '-E');
    await page.evaluate(() => { Object.values(buildingViewer.layers).forEach(l => { l.group.visible = l.group.userData.was; }); buildingViewer.layers.site.group.traverse(m => { if (m.userData && m.userData.ground) m.visible = true; }); });
    const r = await page.evaluate(async ([a, d, e]) => {
      const read = async b64 => { const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode(); const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
      const [A, D, E] = [await read(a), await read(d), await read(e)]; let objects = 0, wrong = 0;
      for (let i = 0; i < A.length; i += 4) { const isObject = Math.abs(D[i] - E[i]) + Math.abs(D[i + 1] - E[i + 1]) + Math.abs(D[i + 2] - E[i + 2]) > 30; if (!isObject) continue; objects++; if (Math.abs(A[i] - D[i]) + Math.abs(A[i + 1] - D[i + 1]) + Math.abs(A[i + 2] - D[i + 2]) > 36) wrong++; }
      return { objects, wrong };
    }, [A, D, E]);
    const bad = r.wrong > r.objects * .05 || r.objects < 2000; if (bad) failed++;
    console.log(bad ? 'FAIL' : 'PASS', name, 'object pixels', r.objects, 'different with ground shown', r.wrong, (100 * r.wrong / Math.max(1, r.objects)).toFixed(2) + ' %');
    await page.evaluate(() => buildingViewer.redraw());
  }
  await browser.close(); console.log(failed ? 'GROUND CHECK FAILED' : 'GROUND CHECK OK'); process.exit(failed ? 1 : 0);
})();
