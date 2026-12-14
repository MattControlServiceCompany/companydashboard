// Test: lib/calc-trace.js, the one helper that shows how a calculated number is made (backlog b12d1e77, 2026-12-08).
// SYNTHETIC data only ("Test Hall"; no client names, no account ids).
// Part 1 (node vm): calcStep, calcInput, calcNum, calcTraceHtml, the nav link of a source, calcTraceLink / calcTraceRegister, the Energy Savings trace
//   builders (svMeasureTrace, svOptionTrace) give the same text with and without a project id except for the source links.
// Part 2 (headless Chromium, the real page): a Cost Estimate item cell (_pricingItemSavingsCellsHTML with a project id) opens the trace on a click; a source link
//   of the trace goes to its tab and closes the dialog; the option trace opens from a link built with _pricingOptionTraceInput.
// Run: CH_TMP_ROOT=<scratch folder> node tools/test-2026-12-08-calc-trace.js     (CH_CT_SHOTS=<folder> saves screenshots)
const vm = require('vm'), fs = require('fs'), path = require('path'), assert = require('assert'), http = require('http');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let n = 0;
const ok = (m) => { n++; console.log('PASS ' + m); };

// ---------- Part 1: the helper in a vm ----------
{
  const els = [];
  const sb = { console, JSON, Math, Number, String, Object, Array, isFinite, window: {}, document: { addEventListener() {} } };
  vm.createContext(sb);
  sb._escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  vm.runInContext(read('lib/calc-trace.js'), sb, { filename: 'lib/calc-trace.js' });
  const run = (c) => vm.runInContext(c, sb);
  const J = (v) => JSON.parse(JSON.stringify(v));

  assert.deepStrictEqual(J(run("calcStep('Energy', 'a x b', 12.5, 'kWh', '2 x 6.25 = 12.5')")), { name: 'Energy', formula: 'a x b', value: 12.5, unit: 'kWh', numeric: '2 x 6.25 = 12.5' });
  assert.deepStrictEqual(J(run("calcStep('N', 'f', 0)")), { name: 'N', formula: 'f', value: 0, unit: '', numeric: '' });
  assert.deepStrictEqual(J(run("calcInput('Area', 30000, 'ft2', { text: 'utility data' })")), { name: 'Area', value: 30000, unit: 'ft2', source: { text: 'utility data' } });
  ok('calcStep and calcInput build the records (a step keeps the stored value; empty unit and numeric become empty text)');

  assert.strictEqual(run('calcNum(1934.3)'), '1,934');
  assert.strictEqual(run('calcNum(12.34)'), '12.3');
  assert.strictEqual(run('calcNum(1.2345)'), '1.23');
  assert.strictEqual(run('calcNum(0.294118)'), '0.2941');
  assert.strictEqual(run("calcNum('gas boiler')"), 'gas boiler');
  ok('calcNum: display precision by size (100+ whole, 10+ one decimal, 1+ two decimals, below 1 four decimals); text stays text');

  const trace = {
    label: 'Test <trace>',
    notes: ['A note & more'],
    inputs: [run("calcInput('Floor area', 30000, 'ft2', { text: 'utility bill: area' })"), run("calcInput('Units', 4, 'units', { text: 'Equipment Matrix', nav: { kind: 'page', projId: 'p1', tab: 'matrix' } })")],
    steps: [run("calcStep('Energy saved', 'kW x h', 5218.557, 'kWh / yr', '5 x 1,000 = 5,219 kWh / yr')")],
    blocks: [{ kind: 'heading', text: 'Result' }, { kind: 'table', headers: ['A', 'B'], rows: [['x', '<b>1</b>']], right: [1] }, { kind: 'note', html: 'end <b>note</b>', pad: '0 0 8px' }],
  };
  sb._t = trace;
  const html = run('calcTraceHtml(_t)');
  assert.ok(html.indexOf('Test &lt;trace&gt;') > -1 && html.indexOf('A note &amp; more') > -1, 'title and notes are escaped');
  assert.ok(html.indexOf('30,000 ft2') > -1 && html.indexOf('utility bill: area') > -1, 'input value, unit, source text');
  assert.ok(html.indexOf('5 x 1,000 = 5,219 kWh / yr') > -1 && html.indexOf('kW x h') > -1 && html.indexOf('5,219 kWh / yr</td>') > -1, 'step: formula, line with the real values, result with unit');
  assert.ok(html.indexOf('<b>1</b>') > -1 && html.indexOf('end <b>note</b>') > -1, 'blocks: table cells and note are HTML');
  const navLinks = html.match(/<a [^>]*data-calc-nav/g) || [];
  assert.strictEqual(navLinks.length, 1, 'only the input with a nav target is a link');
  assert.ok(/data-calc-nav="\{&quot;kind&quot;:&quot;page&quot;,&quot;projId&quot;:&quot;p1&quot;,&quot;tab&quot;:&quot;matrix&quot;\}"[^>]*>Equipment Matrix<\/a>/.test(html), 'the link holds the nav target and the source text');
  assert.ok(html.indexOf('>utility bill: area</td>') > -1, 'a source without nav is plain text');
  ok('calcTraceHtml: escaped title and notes, inputs, steps, blocks; a source with a nav target is a link');

  assert.strictEqual(run("calcTraceHtml({ label: 'E', inputs: [], steps: [] })").split('This item has no').length, 3, 'empty inputs and steps say so');
  ok('calcTraceHtml: a trace with no inputs or no steps says so');

  run("calcTraceRegister('k1', function () { return { label: 'T' }; })");
  assert.strictEqual(run("calcTraceLink('$300', 'k1')"), '<a href="#" data-calc-trace="k1" title="Click to see how this is calculated" style="color:inherit;text-decoration:underline dotted">$300</a>');
  ok('calcTraceLink holds the key and the text; calcTraceRegister stores the function that builds the trace');

  // The Energy Savings trace builders: same words with and without a project id, except the source links.
  const es = read('app/energy-savings.js');
  const a = es.indexOf('// formula view begin');
  const b = es.indexOf('// formula view end');
  sb.psRound100 = (v) => Math.round(v / 100) * 100;
  vm.runInContext(es.slice(a, b), sb, { filename: 'app/energy-savings.js (formula view)' });
  const m = {
    key: 'x', label: 'Item', building: 'Test Hall', kwh: { likely: 1000 }, therms: { likely: 50 }, usd: { likely: 140 }, unitCost: { elec: 0.1, gas: 0.8 },
    ms: { likely: { inputs: [{ name: 'Floor area', value: 30000, unit: 'ft2', level: 'bill', source: 'the building floor area' }, { name: 'Units covered by the item', value: 4, unit: 'units', level: 'estimate', source: '' }, { name: 'Pass', value: 0.7, unit: '', level: 'default', source: 'default: stated' }], steps: [calcStepJ()] } },
  };
  function calcStepJ() { return run("calcStep('S', 'f', 2, 'kWh / yr', '1 x 2 = 2 kWh / yr')"); }
  sb._m = m;
  const withoutLinks = run('calcTraceHtml(svMeasureTrace(_m, null, null))');
  const withLinks = run("calcTraceHtml(svMeasureTrace(_m, null, 'p1'))");
  assert.ok(!/data-calc-nav/.test(withoutLinks), 'no project id: no links');
  const links = withLinks.match(/data-calc-nav="[^"]*"/g) || [];
  assert.strictEqual(links.length, 2, 'with a project id: the bill input and the item quantity are links, the stated assumption is not');
  assert.ok(links[0].indexOf('utility') > -1, 'a utility bill input goes to the Utility Data tab');
  assert.ok(links[1].indexOf('cost-estimate') > -1 && withLinks.indexOf('>Cost Estimate item quantity</a>') > -1, 'the item quantity is a Cost Estimate item quantity link to the Cost Estimate tab');
  const strip = (h) => h.replace(/<a [^>]*>/g, '').replace(/<\/a>/g, '');
  assert.strictEqual(strip(withLinks), withoutLinks, 'the links change nothing else in the HTML');
  ok('svMeasureTrace: sources become links only with a project id; the rest of the HTML is the same');
}

// ---------- Part 2: the real page ----------
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]);
  if (p === '/') p = '/energy-department.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(path.normalize(ROOT)) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
  r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
const PID = 999000778;
const SHOTS = process.env.CH_CT_SHOTS || '';

(async () => {
  const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
  await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}/`;
  const ctx = await launchBrowser('calc-trace', { viewport: { width: 1920, height: 1080 } });
  try {
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(/\/\.netlify\/|supabase\.|netlify\.app/i, (r) => r.abort());
    await ctx.addInitScript((pid) => {
      if (localStorage.getItem('__seeded')) return;
      localStorage.setItem('__seeded', '1');
      const cid = 'cust_' + pid;
      localStorage.setItem('en_projects', JSON.stringify([{ id: pid, name: 'SYNTHETIC', client: 'S', customerId: cid, addr: '', type: 'Test', status: 'active', phase: '', contacts: [], scope: { buildingIds: ['bs1'] } }]));
      localStorage.setItem('en_customers', JSON.stringify([{ id: cid, name: 'Synth Customer' }]));
      localStorage.setItem('en_utility_' + cid, JSON.stringify({ buildings: [{ id: 'bs1', name: 'Test Hall', addr: '1 Test St', sqft: 30000, meters: [] }] }));
      localStorage.setItem('ch_settings', JSON.stringify({ showQuickStart: false, rnShowMode: 'never' }));
      const u = JSON.stringify({ name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false });
      localStorage.setItem('ch_user', u);
      sessionStorage.setItem('ch_user', u);
    }, PID);
    await page.goto(base + 'energy-department.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof calcTraceHtml === 'function' && typeof openDetail === 'function' && window.CH_AUTH, null, { timeout: 60000 });
    await page.waitForTimeout(1500);
    await page.evaluate((id) => openDetail(id), PID);
    await page.waitForTimeout(800);
    await page.evaluate(() => sPTab('cost-estimate'));
    await page.waitForTimeout(600);

    // Synthetic items from the real owners (msEstimate, psDollars, psSavings), the same fixture as tools/test-2026-12-08-savings-formula-view.js.
    const made = await page.evaluate((pid) => {
      const fan = (id, kw) => ({ id, kw, hours: 3640, hoursLevel: 'default', kwLevel: 'default', kwh: kw * 3640, baselineFraction: 1, driveStatus: 'has', reset: { pass: 0.7, level: 'default' } });
      const B = {
        sqft: 30000, heatFuel: 'gas', reheatFuel: 'gas', reheatFuelSource: { level: 'bill', text: 'synthetic' }, afue: 0.82, cop: 3.5, heatBalanceF: 55,
        counts: { ahu: 2, box: 20, hasVav: true }, reheatEquipment: { terminals: 20, withReheat: 20 }, fanUnits: [fan('a', 5), fan('b', 3)], fanCapKwh: null, base: { cool: 150000, heatEl: 0, heatGas: 6000 },
        bins: [{ t: 32.5, hours: 1000 }, { t: 47.5, hours: 1000 }, { t: 57.5, hours: 1000 }, { t: 62.5, hours: 500 }, { t: 67.5, hours: 500 }, { t: 77.5, hours: 500 }],
        window: { start: 8, stop: 18, level: 'default', source: 'synthetic' }, heatTargetF: 70, coolTargetF: 72, weatherCity: 4,
      };
      const unitCost = { elec: 0.1, gas: 0.8 };
      const mk = (key, label, qty, price) => {
        const ms = JSON.parse(JSON.stringify(msEstimate(key, B, qty)));
        const it = { key, label, building: 'Test Hall', qty, claimed: true, exempt: false, hasData: true, ms, bldOk: true, unitCost, useLabel: '2025', price, rowIds: ['row-' + key], unit: true };
        it.kwh = { likely: ms.likely.kwh };
        it.therms = { likely: ms.likely.therms };
        it.usd = { likely: psDollars(ms.likely.kwh, ms.likely.therms, unitCost) };
        it.years = simplePayback(price, 0, it.usd.likely).years;
        return it;
      };
      const items = [mk('ahu_dsp_reset', 'Duct static pressure reset', 2, 3000), mk('terminalStandard', 'Terminal minimum airflow', 10, 5000)];
      const derived = { measures: items.map((it) => Object.assign({}, it, { options: { fullScope: true }, prices: { fullScope: it.price } })), optionPrice: { fullScope: 8000 }, external: [] };
      const r = psSavings(derived, 'fullScope');
      window.__ct = { items, r, derived };
      // The Cost Estimate cells, exactly as the table builds them
      const cells = items.map((it) => _pricingItemSavingsCellsHTML(it, pid));
      const host = document.createElement('div');
      host.id = 'ct-host';
      host.style.cssText = 'position:fixed;left:20px;top:140px;z-index:50;background:var(--s2);border:1px solid var(--border);padding:8px';
      host.innerHTML = '<table class="dtbl"><thead><tr><th>Item</th><th>Estimated savings per year</th><th>Payback (years)</th></tr></thead><tbody>' + items.map((it, i) => '<tr class="ct-row"><td>' + it.label + '</td><td class="ct-sav">' + cells[i].savings + '</td><td class="ct-pay">' + cells[i].years + '</td></tr>').join('') + '</tbody></table>' +
        '<div id="ct-top" style="padding:8px 0;font-weight:600">' + calcTraceLink('Estimated savings $' + Math.round(r.display.likely).toLocaleString() + ' per year', 'opt-test') + '</div>';
      document.body.appendChild(host);
      calcTraceRegister('opt-test', () => svOptionTrace(_pricingOptionTraceInput(Object.assign({}, r, { items: items, co2: [] })), 'Full Scope'));
      return { savingsText: cells.map((c) => c.savings.replace(/<[^>]*>/g, '')), yearsText: cells.map((c) => c.years.replace(/<[^>]*>/g, '')) };
    }, PID);
    assert.ok(made.savingsText.every((t) => /^\$[\d,]+$/.test(t)), 'the cells show whole dollars as before: ' + made.savingsText);
    ok('cells built: ' + made.savingsText.join(', ') + ' / payback ' + made.yearsText.join(', '));

    // 1. click the savings cell: the trace of the item opens
    await page.click('#ct-host .ct-sav a >> nth=0');
    await page.waitForSelector('#calc-trace-modal');
    let txt = await page.innerText('#calc-trace-modal');
    assert.ok(/How this saving is estimated: Duct static pressure reset, Test Hall/.test(txt), 'item trace title');
    if (process.env.CT_DEBUG) console.log(txt.slice(0, 1500));
    assert.ok(/Inputs/.test(txt) && /Steps/.test(txt) && /With the real values/i.test(txt) && /Result of this measure alone/.test(txt), 'inputs, steps, result');
    assert.ok(/Dollars per year = kWh x electric rate/.test(txt) && /\$0\.1000 per kWh/.test(txt), 'rates and dollars line');
    ok('click on an item savings cell opens its trace (inputs, steps, rates, dollars)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, '2026-12-08-calc-trace-item-1920-test.png') });

    // 2. a source link of the trace: go to its tab, the dialog closes
    const nLinks = await page.locator('#calc-trace-modal a[data-calc-nav]').count();
    ok('the item trace has ' + nLinks + ' source link(s)');
    if (nLinks) {
      await page.locator('#calc-trace-modal a[data-calc-nav]').first().click();
      await page.waitForTimeout(500);
      assert.strictEqual(await page.locator('#calc-trace-modal').count(), 0, 'the dialog closes when a source link is used');
      const tab = await page.evaluate(() => window._activeProjTab);
      ok('a source link closes the dialog and opens the tab: ' + tab);
    } else {
      await page.keyboard.press('Escape');
    }
    await page.waitForTimeout(200);

    // 3. the payback cell opens the same trace; Escape closes
    await page.evaluate(() => { document.getElementById('ct-host').style.display = ''; });
    await page.click('#ct-host .ct-pay a >> nth=1');
    await page.waitForSelector('#calc-trace-modal');
    txt = await page.innerText('#calc-trace-modal');
    assert.ok(/Terminal minimum airflow/.test(txt), 'payback cell opens the trace of its own item');
    const cellPay = (await page.locator('#ct-host .ct-pay a >> nth=1').innerText()).trim();
    assert.ok(/Payback of this item/.test(txt) && /Simple payback = cost \/ yearly savings/.test(txt), 'the payback block is in the payback trace');
    assert.ok(txt.indexOf('shown in the cell as ' + cellPay + ' (') > -1, 'the payback trace shows the cell value ' + cellPay + ': ' + txt.match(/shown in the cell as[^\n]*/));
    const yrs = Number((txt.match(/= ([\d.]+) years/) || [])[1]);
    assert.ok(yrs > 0 && Math.max(1, Math.round(yrs)) === Number(cellPay), 'trace years ' + yrs + ' round to the cell ' + cellPay);
    await page.keyboard.press('Escape');
    assert.strictEqual(await page.locator('#calc-trace-modal').count(), 0, 'Escape closes the dialog');
    ok('the payback cell opens the trace of its item; Escape closes the dialog');

    // 4. the option line
    await page.click('#ct-top a');
    await page.waitForSelector('#calc-trace-modal');
    txt = await page.innerText('#calc-trace-modal');
    assert.ok(/How the Full Scope total is estimated/.test(txt) && /Overlap rule/.test(txt) && /Payback = cost \/ yearly savings/.test(txt), 'option trace');
    assert.ok(/Duct static pressure reset/.test(txt) && /Terminal minimum airflow/.test(txt), 'members of the option');
    ok('the option line opens the option trace (members, overlap, totals, payback)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, '2026-12-08-calc-trace-option-1920-test.png') });
    await page.click('#calc-trace-modal [data-calc-close]');
    assert.strictEqual(await page.locator('#calc-trace-modal').count(), 0);
    ok('the close button closes the dialog');

    assert.deepStrictEqual(errors.filter((e) => !/ResizeObserver/.test(e)), [], 'no page errors');
    ok('no page errors');
  } finally {
    await ctx.close();
    srv.close();
  }
  console.log('ALL PASS (' + n + ')');
})().catch((e) => {
  console.error('FAIL', e && e.stack ? e.stack : e);
  process.exit(1);
});
