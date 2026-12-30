'use strict';
const build = require('./build.js');
const PID = build.PROJECT_ID;
const B1 = 'Test Building 1', B2 = 'Test Building 2';
const mk = (id, b, cat, name, pts, extra) => Object.assign({ id: b + '||' + name, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', schema: 2, subtype: '', checks: {}, bacnetLocation: '/Test/' + b, pointsRaw: pts }, extra || {});
const zone = (h, c, extra) => Object.assign({ 'Zone Temp': '72.4 F', 'Air Flow': '200', 'Damper Position': '40', 'Zone Heating Setpoint': String(h), 'Zone Cooling Setpoint': String(c) }, extra || {});
const AHU_POINTS = { 'Supply Air Temp': '55.2', 'Return Air Temp': '72', 'Mixed Air Temp': '60', 'Outside Air Temp': '40', 'Duct Static Pressure': '1.1', 'Outdoor Air CFM': '1500', 'Supply Fan Status': 'On', 'Supply Fan Speed': '60', 'Supply Fan Start/Stop': 'On', 'Supply Fan VFD Speed Command': '60', 'OA Damper Command': '30', 'RA Damper Command': '70', 'Cooling Valve': '20', 'Heating Valve': '0', 'Freeze Stat': 'Normal', 'CO2 Sensor': '650', 'Return Air Enthalpy': '28' };
const VAV_POINTS = { 'Zone Temp': '72.4', 'Zone Cooling Setpoint': '74', 'Zone Heating Setpoint': '70', 'Zone Airflow': '200', 'Discharge Air Temp': '68', 'Fan Status': 'On', 'Damper Position Command': '40', 'Zone CO2': '640', 'Occupancy Sensor': 'Occupied' };
const HWP_POINTS = { 'HW Supply Temp': '150', 'HW Return Temp': '130', 'HW DP': '8', 'Outside Air Temp': '40', 'Boiler Run Status': 'On', 'Primary HW Pump Status': 'On', 'Boiler Enable': 'On', 'Boiler Setpoint': '150', 'Primary HW Pump Start/Stop': 'On', 'Primary HW Pump VFD Speed': '70' };
const PRICE_LIST = {
  'N1-ZPS-LR-EZ-NT-IN-A': { list: 200, net: 90, contract: 85, category: 'Test Pressure Sensors', desc: 'Test duct static pressure sensor' },
  'N1-10K-2-H200-D-BB-A': { list: 150, net: 70, contract: 62, category: 'Test Temperature Sensors', desc: 'Test duct humidity and temperature sensor' },
  'OF253A-E2': { list: 400, net: 190, contract: 170, category: 'Test Controllers', desc: 'Test zone controller' },
  'N1-10K-2-D-8-BB-A': { list: 60, net: 28, contract: 25, category: 'Test Temperature Sensors', desc: 'Test duct temperature sensor' },
  'TEST-100': { list: 100, net: 45, contract: 41, category: 'Test Spare Parts', desc: 'Test spare part, not used by any point' },
};
const AUDIT_RECORD = {
  findings: [
    { id: 'tpF1', rowId: B1 + '||Boiler Plant', building: B1, equipment: 'Boiler Plant', type: 'Hot Water Plant', issueType: 'Optimization', issue: 'Test open item', change: 'Test change 1', how: '', picture: '', pictureLink: '', notes: 'test note 1', needsMod: '', measureId: null, hours: 2, cost: 300, status: 'Open', deficiency: false, cscList: false },
    { id: 'tpF2', rowId: B1 + '||AHU-1', building: B1, equipment: 'AHU-1', type: 'Air Handling Unit', issueType: 'Energy Services', issue: 'Test planned item', change: 'Test change 2', how: '', picture: '', pictureLink: '', notes: '', needsMod: '', measureId: null, hours: null, cost: null, status: 'Planned', deficiency: false, cscList: false },
    { id: 'tpF3', rowId: B2 + '||RTU-1', building: B2, equipment: 'RTU-1', type: 'Rooftop Unit', issueType: 'Deficiency', issue: 'Test airflow sensor done deficiency', change: 'Test change 3', how: '', picture: '', pictureLink: '', notes: '', needsMod: '', measureId: null, hours: null, cost: null, status: 'Done', deficiency: true, cscList: false },
    { id: 'tpF4', rowId: B2 + '||EF-1', building: B2, equipment: 'EF-1', type: 'Exhaust Fan', issueType: 'Optimization', issue: 'Test dismissed item', change: 'Test change 4', how: '', picture: '', pictureLink: '', notes: '', needsMod: '', measureId: null, hours: null, cost: null, status: 'Dismissed', deficiency: false, cscList: false },
    { id: 'tpF5', rowId: B2 + '||FCU-1', building: B2, equipment: 'FCU-1', type: 'Fan Coil Unit', issueType: 'Deficiency', issue: 'Test airflow sensor list deficiency', change: 'Test change 5', how: '', picture: '', pictureLink: '', notes: '', needsMod: '', measureId: null, hours: null, cost: null, status: 'Open', deficiency: true, cscList: true },
  ],
  edits: {},
  evidence: {},
  pictureMap: [
    { file: 'test-picture-1.png', building: B1, equipName: 'AHU-1', page: 'Graphic', cited: 'yes', source: 'user' },
    { file: 'test-picture-2.png', building: B1, equipName: 'Boiler Plant', page: 'Graphic', cited: 'no', source: 'claude', check: true, at: '2026-12-01T00:00:00.000Z' },
    { file: 'test-picture-3.png', building: B2, equipName: 'RTU-1', page: 'Graphic', cited: 'yes', source: 'user' },
  ],
  checklist: { notNeeded: { [B2 + '||EF-1|graphic']: { reason: 'Test: no graphic page', by: 'test', at: '2026-12-01T00:00:00.000Z' } }, removed: {} },
  importedAt: '2026-12-01T00:00:00.000Z',
};
const omit = (o, names) => { const r = Object.assign({}, o); names.forEach((n) => delete r[n]); return r; };
function layer(b) {
  const rows = [
    mk('', B1, 'ahu', 'AHU-1', AHU_POINTS),
    mk('', B1, 'vav', 'Room 101 - VAV-1', Object.assign({ 'Reheat Valve': '0' }, VAV_POINTS)),
    mk('', B1, 'vav', 'Room 102 - VAV-2', Object.assign({ 'Reheat Valve': '0' }, VAV_POINTS)),
    mk('', B1, 'vav', 'Room 103 - VAV-3', Object.assign({}, VAV_POINTS, { 'Zone Heating Setpoint': '72' })),
    mk('', B1, 'vav', 'Room 104 - VAV-4', omit(VAV_POINTS, ['Zone Airflow'])),
    mk('', B1, 'hwp', 'Boiler Plant', omit(HWP_POINTS, ['Primary HW Pump VFD Speed'])),
    mk('', B2, 'rtu', 'RTU-1', omit(AHU_POINTS, ['Return Air Enthalpy'])),
    mk('', B2, 'ahu', 'AHU-2', omit(AHU_POINTS, ['Duct Static Pressure'])),
    mk('', B2, 'vav', 'Room 201 - VAV-5', Object.assign({ 'Reheat Valve': '0' }, VAV_POINTS)),
    mk('', B2, 'vav', 'Room 202 - VAV-6', VAV_POINTS),
    mk('', B2, 'ef', 'EF-1', { 'Exhaust Fan Status': 'On' }),
    mk('', B2, 'fcu', 'FCU-1', { 'Zone Temp': '71' }),
  ];
  b.en_pricing_catalog = {};
  Object.keys(PRICE_LIST).forEach((sku) => { const e = PRICE_LIST[sku]; b.en_pricing_catalog[sku] = { list: e.list, net: e.net, contract: e.contract, computed_net: Math.round(0.6 * e.list * 100) / 100, category: e.category, desc: e.desc, note: '' }; });
  b.en_pricing_meta = { importedAt: '2026-12-01T00:00:00.000Z', filename: 'Test Price List.csv', skuCount: Object.keys(PRICE_LIST).length };
  b.en_pricing_workbook_config = { pct: { overhead: 0.12, profit: 0.25 } };
  b['en_audit_' + PID] = AUDIT_RECORD;
  b['en_eqmatrix_' + PID] = { rows, buildings: [B1, B2], importedAt: '2026-12-01T00:00:00.000Z', totalBASPoints: 0 };
}
const fs = require('fs');
const path = require('path');
const answersOf = require('./answers-audit.js');
const { WRONG_ANSWERS, knownValue } = require('./known-value.js');

const FEATURES = ['audit.facility-audit-marks', 'audit.audit-report-pdf', 'audit.audit-report-word', 'audit.audit-report-preview', 'audit.service-proposal-pdf', 'audit.service-proposal-word', 'audit.audit-proposal',
  'estimate.cost-estimate-page', 'estimate.export-excel', 'estimate.audit-estimate-excel', 'estimate.proposal-generate', 'estimate.fit-to-budget', 'pricing.price-list-page', 'audit.checklist-excel', 'audit.soo-docx'];
const money = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const money2 = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const TIERS = [['compliance', 'Compliance'], ['recommended', 'Recommended'], ['full-scope', 'Full Scope']];

async function run(ctx) {
  const { S, page, c13, OUT, rec, squash, hygiene } = ctx;
  const answers = answersOf.compute(ctx.backup, PID);
  const results = {}; // feature id -> [{ ok, msg }]
  const check = (id, ok, msg) => { (results[id] = results[id] || []).push({ ok: !!ok, msg }); if (!ok) console.log('    FAIL ' + id + ': ' + String(msg).slice(0, 300)); };
  const dump = (name, v) => fs.writeFileSync(path.join(OUT, '2026-12-23-audit-' + name), Buffer.isBuffer(v) ? v : typeof v === 'string' ? v : JSON.stringify(v, null, 1));
  const stage = async (name, ids, fn) => {
    try { await fn(); console.log('  stage ok ' + name); } catch (e) {
      const m = String((e && e.stack) || e).split('\n').slice(0, 3).join(' | ').slice(0, 400);
      console.log('  STAGE ERROR ' + name + ': ' + m);
      ids.forEach((id) => { check(id, false, 'stage "' + name + '" stopped: ' + m); });
    }
  };
  await S.restore(ctx.backup);
  await S.takeWrites();
  const u = c13.ui(S, { check() {} });
  await u.init();
  await u.showApp();
  const R = c13.rpt(S, { check() {} });
  const openSection = async (x) => { await page.evaluate((id) => { openDetail(id); }, PID); await page.waitForTimeout(500); await page.evaluate((x2) => { const r = projTabResolve(x2); sPTab(r.tab, null, x2); }, x); await page.waitForTimeout(1200); };
  const openMatrixTab = async () => { await openSection('matrix'); await page.waitForSelector('#emReportsBtn', { timeout: 15000 }); };
  const screenText = async (root) => { const sc = await R.screen(root, false); return squash(Array.isArray(sc && sc.texts) ? sc.texts.join('\n') : String(sc)); };
  const readXlsx = async (buf) => {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const sheets = {};
    wb.eachSheet((ws) => { const cells = {}; ws.eachRow((row) => row.eachCell((cell) => { const v = cell.value; cells[cell.address] = v && typeof v === 'object' && v.result !== undefined ? v.result : v; })); sheets[ws.name] = cells; });
    return sheets;
  };
  const uniqueOppLabels = Array.from(new Set(answers.opportunities.map((o) => o.label)));
  const dollars = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const planted = WRONG_ANSWERS ? 1 : 0;

  // ======================================================================= 1. Facility Audit page and its marks
  await stage('facility-audit', ['audit.facility-audit-marks'], async () => {
    const id = 'audit.facility-audit-marks';
    await openSection('facility-audit');
    const body = '#ptab-facility-audit-body-' + PID;
    const viewText = async (view) => { await page.evaluate(([b, v]) => { const el = document.querySelector(b + ' .fa-pill[data-view="' + v + '"]'); if (el) el.click(); }, [body, view]); await page.waitForTimeout(500); return squash(await page.evaluate((b) => document.querySelector(b).innerText, body)); };
    const coverage = await viewText('coverage');
    dump('fa-coverage.txt', coverage);
    check(id, coverage.includes(knownValue(12) + ' of 12 units'), 'Coverage view counts all ' + answers.units + ' units ("12 of 12 units")');
    check(id, /3 pictures in the list/.test(coverage), 'the picture list holds the 3 planted pictures');
    const all = await viewText('findings');
    dump('fa-findings.txt', all);
    ['Test open item', 'Test planned item', 'Test airflow sensor done deficiency', 'Test dismissed item', 'Test airflow sensor list deficiency'].forEach((issue) => { check(id, all.includes(issue), 'All findings lists "' + issue + '"'); });
    ['Open', 'Planned', 'Done', 'Dismissed'].forEach((st) => { check(id, new RegExp('\\b' + st + '\\b').test(all), 'All findings shows the status "' + st + '"'); });
    ['Optimization', 'Energy Services', 'Deficiency'].forEach((t) => { check(id, all.includes(t), 'All findings shows the issue type "' + t + '"'); });
    const def = await viewText('deficiency');
    dump('fa-deficiency.txt', def);
    answers.deficiencies.forEach((d) => { check(id, def.includes(d.issue), 'Deficiency list holds "' + d.issue + '" (' + d.equipment + ')'); });
    ['Test open item', 'Test planned item', 'Test dismissed item'].forEach((t) => { check(id, !def.includes(t), 'Deficiency list does not hold the non-deficiency "' + t + '"'); });
    const owner = await page.evaluate((pid) => { const a = sget('en_audit_' + pid, null); return a ? { findings: a.findings.length, flagged: a.findings.filter((f) => f.deficiency).length, csc: a.findings.filter((f) => f.cscList).length, pics: a.pictureMap.length, checked: a.pictureMap.filter((p) => p.check).length } : null; }, PID);
    dump('fa-owner.json', owner || {});
    check(id, !!owner && owner.findings === 5 && owner.flagged === answers.deficiencies.length && owner.csc === 1 && owner.pics === 3 && owner.checked === 1, 'stored marks: 5 findings, ' + answers.deficiencies.length + ' deficiency flags, 1 CSC list flag, 3 pictures, 1 check mark: ' + JSON.stringify(owner));
  });

  // ======================================================================= 2. Cost Estimate page, Excel, price list, fit to budget
  const ownerTotals = {};
  await stage('estimate-owner', ['estimate.cost-estimate-page'], async () => {
    const id = 'estimate.cost-estimate-page';
    await openSection('estimate');
    const o = await page.evaluate((pid) => { const sd = _pricingComputeSummaryData(pid, _pricingGetEstimate(pid)); const r = {}; ['compliance', 'recommended', 'full-scope'].forEach((t) => { const tt = sd.tierTotals[t]; r[t] = { grand: tt.grand, p1: tt.phase1, p2: tt.phase2, shares: sd.perTier[t].map((x) => ({ building: x.building, item: x.item, qty: x.qty, share: tt.rowShares[x._baseId || x.id], line: x.lineTotal })), input: tt.workbook && tt.workbook.input, chain: tt.workbook && tt.workbook.chain }; }); return r; }, PID);
    Object.assign(ownerTotals, o);
    dump('estimate-owner.json', o);
    for (const [tier, name] of TIERS) {
      const want = answers.options[tier];
      const got = o[tier];
      check(id, got.grand === want.grand + planted, name + ' total: app ' + got.grand + ', known answer ' + (want.grand + planted));
      check(id, got.p1 === want.phase1 && got.p2 === want.phase2, name + ' Phase 1 / Phase 2: app ' + got.p1 + ' / ' + got.p2 + ', known ' + want.phase1 + ' / ' + want.phase2);
      const hourOf = (input, role) => (input && input.hours && input.hours[role]) || 0;
      check(id, hourOf(got.input, 'EI') === (want.hours.EI || 0) && hourOf(got.input, 'SE') === (want.hours.SE || 0), name + ' hours EI/SE: app ' + hourOf(got.input, 'EI') + '/' + hourOf(got.input, 'SE') + ', known ' + (want.hours.EI || 0) + '/' + (want.hours.SE || 0));
      const chainAmount = (key) => { const c = (got.chain || []).find((x) => x.key === key); return c ? c.amount : null; };
      check(id, chainAmount('labor') === want.chain.labor && chainAmount('tools') === want.chain.tools && chainAmount('direct') === want.chain.direct, name + ' labor / tools / direct cost: app ' + chainAmount('labor') + ' / ' + chainAmount('tools') + ' / ' + chainAmount('direct') + ', known ' + want.chain.labor + ' / ' + want.chain.tools + ' / ' + want.chain.direct);
      check(id, chainAmount('overhead') === want.chain.overhead && chainAmount('profit') === want.chain.profit, name + ' overhead (' + (answers.pct.overhead * 100) + '%) / profit (' + (answers.pct.profit * 100) + '%): app ' + chainAmount('overhead') + ' / ' + chainAmount('profit') + ', known ' + want.chain.overhead + ' / ' + want.chain.profit);
      const sharesApp = got.shares.map((x) => x.building + '|' + x.share).sort().join(', ');
      const sharesKnown = want.rows.map((r) => r.building + '|' + want.shares[r.id]).sort().join(', ');
      check(id, sharesApp === sharesKnown, name + ' row prices (building|price): app [' + sharesApp + '] known [' + sharesKnown + ']');
    }
    const sub = (a, b) => a.shares.every((x) => b.shares.some((y) => y.building === x.building && y.item === x.item && y.share === x.share));
    check(id, sub(o.compliance, o['full-scope']), 'Compliance is a subset of Full Scope (same item, building and price)');
    check(id, sub(o.recommended, o['full-scope']), 'Recommended is a subset of Full Scope (same item, building and price)');
    for (const [tier, name] of TIERS) {
      await page.evaluate(([pid, t]) => { _pricingSetTier(pid, t); }, [PID, tier]);
      await page.waitForTimeout(900);
      const foot = squash(await page.evaluate(() => [...document.querySelectorAll('.ch-panel-footer')].map((e) => e.innerText).join(' | ')));
      dump('estimate-footer-' + tier + '.txt', foot);
      const want = answers.options[tier];
      check(id, foot.includes(money2(want.phase1)) && foot.includes(money2(want.phase2)), name + ' page footer shows Phase 1 ' + money2(want.phase1) + ' and Phase 2 ' + money2(want.phase2) + ' (' + foot.slice(0, 160) + ')');
    }
    const priceOf = {};
    TIERS.forEach(([tier]) => o[tier].shares.forEach((x) => { const k = x.building + '|' + x.item; if (priceOf[k] == null) priceOf[k] = x.share; else if (priceOf[k] !== x.share) priceOf[k] = -1; }));
    check(id, Object.keys(priceOf).every((k) => priceOf[k] >= 0), 'one price per item in every option; items with different prices: ' + JSON.stringify(Object.keys(priceOf).filter((k) => priceOf[k] < 0)));
    check(id, TIERS.every(([tier]) => o[tier].shares.every((x) => x.share > 0)), 'no line of any option has a price of $0');
  });

  await stage('estimate-excel', ['estimate.export-excel'], async () => {
    const id = 'estimate.export-excel';
    await openSection('estimate');
    const x = await R.download('button[onclick^="pricingExportExcel"]', 'Export');
    dump('estimate.xlsx', x.buf);
    check(id, /\.xlsx$/.test(x.name) && x.buf.slice(0, 2).toString() === 'PK', 'a real .xlsx file downloaded (' + x.name + ', ' + x.buf.length + ' bytes)');
    const sheets = await readXlsx(x.buf);
    const prefixes = { compliance: 'Compliance', recommended: 'Recommended', 'full-scope': 'Full Scope' };
    for (const [tier, name] of TIERS) {
      const want = answers.options[tier];
      const dash = sheets[prefixes[tier] + ' Dash'], fixed = sheets[prefixes[tier] + ' Fixed-price'], mats = sheets[prefixes[tier] + ' Mat & Equip'];
      check(id, !!dash && !!fixed && !!mats, name + ' sheets Dash, Fixed-price and Mat & Equip exist');
      if (!dash || !fixed || !mats) continue;
      check(id, (dash.E10 || 0) === (want.hours.SE || 0) && (dash.E14 || 0) === (want.hours.EI || 0), name + ' Dash hours SE (E10) ' + dash.E10 + ' EI (E14) ' + dash.E14 + ', known ' + (want.hours.SE || 0) + ' / ' + (want.hours.EI || 0));
      check(id, dash.G18 === want.chain.labor, name + ' Dash labor G18 ' + dash.G18 + ', known ' + want.chain.labor);
      check(id, (dash.G21 || 0) === want.chain.partsOnly && (dash.G22 || 0) === want.chain.freight, name + ' Dash material G21 ' + dash.G21 + ' and freight G22 ' + dash.G22 + ', known ' + want.chain.partsOnly + ' / ' + want.chain.freight);
      check(id, dash.N26 === want.chain.direct, name + ' Dash direct cost N26 ' + dash.N26 + ', known ' + want.chain.direct);
      check(id, dash.M27 === answers.pct.overhead && dash.M28 === answers.pct.profit && dash.N27 === want.chain.overhead && dash.N28 === want.chain.profit, name + ' Dash overhead ' + dash.M27 + ' = ' + dash.N27 + ', profit ' + dash.M28 + ' = ' + dash.N28 + ', known ' + want.chain.overhead + ' / ' + want.chain.profit);
      check(id, dash.N29 === want.chain.total, name + ' Dash workbook total N29 ' + dash.N29 + ', known ' + want.chain.total);
      const grandKey = Object.keys(fixed).find((k) => /^B\d+$/.test(k) && fixed[k] === 'Grand total');
      const grand = grandKey ? fixed['E' + grandKey.slice(1)] : null;
      check(id, grand === want.grand + planted, name + ' Excel Grand total ' + grand + ' = page total ' + (ownerTotals[tier] && ownerTotals[tier].grand) + ', known ' + (want.grand + planted));
      check(id, mats.F8 === want.chain.partsOnly || (want.chain.partsOnly === 0 && !mats.F8), name + ' Mat & Equip parts line F8 ' + mats.F8 + ', known ' + want.chain.partsOnly);
      hygiene(name + ' Excel', JSON.stringify(fixed) + JSON.stringify(sheets[prefixes[tier] + ' Info'] || {})).forEach((b) => check(id, false, name + ' Excel hygiene: ' + b));
    }
  });

  await stage('price-list', ['pricing.price-list-page'], async () => {
    const id = 'pricing.price-list-page';
    await openSection('estimate');
    await page.evaluate((pid) => { const el = document.getElementById('pricing-pricelist-' + pid); if (!el || !el.offsetParent) _pricingTogglePriceList(pid); }, PID);
    await page.waitForTimeout(800);
    const txt = squash(await page.evaluate(() => document.body.innerText));
    dump('price-list-page.txt', txt);
    answers.priceList.forEach((p) => {
      check(id, txt.includes(p.sku) && txt.includes(p.desc), 'price list shows SKU ' + p.sku + ' and its description');
      check(id, txt.includes(money2(p.list)) && txt.includes(money2(p.csc)) && txt.includes(money2(p.net)), p.sku + ' shows List ' + money2(p.list) + ', CSC price ' + money2(p.csc) + ' (40% of list) and Net ' + money2(p.net));
    });
    check(id, /Price list: 5 items/.test(txt), 'the page says "Price list: 5 items"');
    const expected = ['OF253A-E2', 'N1-10K-2-H200-D-BB-A', 'N1-ZPS-LR-EZ-NT-IN-A'].reduce((t, sku) => t + answersOf.contractPrice(answers.priceList.find((p) => p.sku === sku).list), 0) + 3000;
    check(id, answers.options.compliance.parts === expected, 'the Excel parts line of Compliance (' + answers.options.compliance.parts + ') = contract prices of 3 SKUs from the price list + the covering price of the pump drive (' + expected + ')');
  });

  await stage('fit-to-budget', ['estimate.fit-to-budget'], async () => {
    const id = 'estimate.fit-to-budget';
    await openSection('estimate');
    const totals = () => page.evaluate((pid) => { const sd = _pricingComputeSummaryData(pid, _pricingGetEstimate(pid)); const t = sd.tierTotals; return { rec: t.recommended.grand, comp: t.compliance.grand, full: t['full-scope'].grand, items: sd.perTier.recommended.length }; }, PID);
    const before = await totals();
    const ceiling = 6000; // a budget of 6,000 dollars as a lump sum; the Recommended total is higher
    await page.evaluate(([pid, amount]) => { _pricingSetBudget(pid, { mode: 'recurring', denomination: 'lump', amount, termMonths: 12 }); }, [PID, ceiling]);
    const plan = await page.evaluate((pid) => { const p = _pricingComputeBudgetFitPlan(pid); return p ? { fits: p.fits, ceiling: p.ceiling, before: p.beforeTotal, after: p.afterTotal, excluded: p.excludedCount, total: p.totalCount } : null; }, PID);
    dump('fit-plan.json', { before, plan });
    check(id, !!plan && plan.ceiling === ceiling, 'the ceiling of a lump budget is the amount (' + ceiling + '): plan ' + (plan && plan.ceiling));
    check(id, before.rec === answers.options.recommended.grand, 'before: the Recommended total ' + before.rec + ' = known ' + answers.options.recommended.grand);
    check(id, !!plan && plan.fits && plan.after <= ceiling && plan.before === before.rec, 'the plan fits: Recommended ' + (plan && plan.before) + ' goes to ' + (plan && plan.after) + ' (not above ' + ceiling + ')');
    await page.evaluate((pid) => { _pricingApplyBudgetFit(pid); }, PID);
    await page.waitForTimeout(800);
    const after = await totals();
    check(id, after.rec <= ceiling && after.rec >= answers.options.recommended.fixed, 'after Apply the Recommended total ' + after.rec + ' is at most ' + ceiling + ' and keeps the fixed-price meter (' + answers.options.recommended.fixed + ')');
    // the unchecked items are shared by all three options (app/pricing-estimator.js:2699, user state by _baseId): the other options can only lose items, never gain
    check(id, after.comp <= before.comp && after.full <= before.full && after.full >= after.rec, 'Compliance and Full Scope can only go down, and Full Scope stays at least Recommended (' + before.comp + ' to ' + after.comp + ' / ' + before.full + ' to ' + after.full + ')');
    check(id, after.items < before.items && after.items > 0, 'Recommended keeps some items and drops some: ' + before.items + ' to ' + after.items);
    await page.evaluate((pid) => { _pricingClearBudgetFit(pid); }, PID);
    await page.waitForTimeout(800);
    const cleared = await totals();
    check(id, cleared.rec === before.rec && cleared.items === before.items, 'Clear restores the Recommended total ' + cleared.rec + ' and ' + cleared.items + ' items');
    await page.evaluate((pid) => { _pricingSetBudget(pid, { amount: 1, denomination: 'lump' }); }, PID);
    const impossible = await page.evaluate((pid) => { const p = _pricingComputeBudgetFitPlan(pid); return p ? { fits: p.fits, after: p.afterTotal } : null; }, PID);
    check(id, !!impossible && impossible.fits === false && impossible.after >= answers.options.recommended.fixed, 'a budget of $1 cannot be met: the plan says it does not fit and keeps the fixed meter (total stays ' + (impossible && impossible.after) + ')');
    await page.evaluate((pid) => { _pricingSetBudget(pid, { amount: 6250, denomination: 'monthly', termMonths: 12 }); }, PID);
  });

  // ======================================================================= 3. Audit Estimate (BAS Audit, Full Facility Audit): Excel, proposal
  await stage('audit-estimate', ['estimate.audit-estimate-excel', 'estimate.proposal-generate', 'audit.audit-proposal'], async () => {
    const idX = 'estimate.audit-estimate-excel', idG = 'estimate.proposal-generate', idP = 'audit.audit-proposal';
    await openSection('estimate');
    const owner = await page.evaluate((pid) => { const f = (t) => { const b = auditEstComputeBreakdown(pid, t); return { hours: b.totalHours, cost: b.totalCost, proposalPrice: b.proposalPrice, equipment: b.rows.reduce((s, r) => s + r.hours, 0) }; }; return { bas: f('bas'), full: f('full') }; }, PID);
    dump('audit-estimate-owner.json', owner);
    for (const type of ['bas', 'full']) {
      const want = answers.audit[type];
      check(idX, owner[type].hours === want.totalHours && owner[type].proposalPrice === want.total + planted, type + ' total hours ' + owner[type].hours + ' and price ' + owner[type].proposalPrice + ', known ' + want.totalHours + ' h and ' + (want.total + planted));
      check(idX, Math.abs(owner[type].equipment - want.equipmentReview - want.matrixReview) < 0.011, type + ' equipment and matrix hours ' + owner[type].equipment.toFixed(2) + ', known ' + (want.equipmentReview + want.matrixReview).toFixed(2));
    }
    for (const type of ['bas', 'full']) {
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.evaluate(([pid, t]) => auditEstExportExcel(pid, t), [PID, type])]);
      const buf = fs.readFileSync(await dl.path());
      dump('audit-estimate-' + type + '.xlsx', buf);
      const sheets = await readXlsx(buf);
      const names = Object.keys(sheets);
      const want = answers.audit[type];
      check(idX, /\.xlsx$/.test(dl.suggestedFilename()) && buf.slice(0, 2).toString() === 'PK', type + ' file downloaded (' + dl.suggestedFilename() + ')');
      const dashName = names.find((n) => /(^| )Dash$/.test(n));
      const dash = dashName && sheets[dashName];
      check(idX, !!dash, type + ' has a Dash sheet (' + names.join(', ') + ')');
      if (dash) {
        check(idX, Object.values(dash).some((v) => v === want.totalHours), type + ' Dash holds the PE hours ' + want.totalHours);
        check(idX, dash.G18 === want.chain.labor, type + ' Dash labor G18 ' + dash.G18 + ', known ' + want.chain.labor);
        check(idX, dash.N26 === want.chain.direct && dash.N27 === want.chain.overhead && dash.N28 === want.chain.profit && dash.N29 === want.chain.total, type + ' Dash direct/overhead/profit/total ' + [dash.N26, dash.N27, dash.N28, dash.N29].join('/') + ', known ' + [want.chain.direct, want.chain.overhead, want.chain.profit, want.chain.total].join('/'));
      }
      hygiene('Audit estimate Excel ' + type, JSON.stringify(sheets)).forEach((b) => check(idX, false, type + ' Excel hygiene: ' + b));
    }
    const gen = await page.evaluate(async (pid) => { try { const r = auditEstGenerateProposal(pid, 'bas'); if (r && r.then) await r; } catch (e) { return { error: String(e) }; } return { ok: true }; }, PID);
    await page.waitForTimeout(2500);
    const overlayVisible = await page.isVisible('#reportOverlay');
    dump('audit-estimate-generate.json', { gen, overlayVisible });
    check(idG, gen.ok === true, 'auditEstGenerateProposal(project, "bas") ran without an error ' + JSON.stringify(gen));
    const proposalText = overlayVisible ? await screenText('#reportPages') : await page.evaluate(() => document.body.innerText);
    dump('audit-proposal.txt', proposalText);
    const bas = answers.audit.bas;
    check(idP, overlayVisible, 'the Audit Proposal opens in the report overlay');
    check(idP, proposalText.includes(dollars(bas.total + planted)), 'the Audit Proposal shows the BAS Audit price ' + money(bas.total));
    check(idG, proposalText.includes(dollars(bas.total + planted)), 'the generated proposal price equals the estimate price ' + money(bas.total));
    check(idP, proposalText.includes('Test Building 1') && proposalText.includes('Test Building 2'), 'the Audit Proposal names both buildings');
    const typeLabel = { ahu: 'Air Handling Unit', rtu: 'Rooftop Unit', vav: 'Variable Air Volume Terminal', hwp: 'Hot Water Plant', ef: 'Exhaust Fan', fcu: 'Fan Coil Unit' };
    bas.rows.forEach((r) => { check(idP, proposalText.includes(typeLabel[r.category] + ' ' + r.count + ' ' + r.reviewed), 'the sample table says ' + typeLabel[r.category] + ': ' + r.count + ' units, ' + r.reviewed + ' sampled (known answer from the control concepts)'); });
    check(idP, !/\|\|/.test(proposalText), 'the client text has no internal key with "||" (app/report-engine.js:33703 gives the unit as building||name); found: ' + ((proposalText.match(/[^ ]+ ?[^ ]*\|\|[^,]*/) || [''])[0]));
    hygiene('Audit Proposal', proposalText).forEach((b) => check(idP, false, 'Audit Proposal hygiene: ' + b));
    if (overlayVisible) await page.evaluate(() => closeReportOverlay());
  });

  // ======================================================================= 4. Audit Report and Service Proposal: preview, PDF, Word
  const reportTexts = {};
  const makeReport = async (kind, ids) => {
    const [idPreview, idPdf, idWord] = ids;
    await openMatrixTab();
    await require('../section-s9-common.js').menuPick(page, 'Reports', kind === 'audit' ? 'Audit Report' : 'Service Proposal');
    await page.waitForSelector('#ashrae36ReportModal.open', { timeout: 10000 });
    await page.click('#ashrae36ReportModal .modal-ftr button:has-text("Generate")');
    await page.waitForSelector('#reportOverlay', { state: 'visible', timeout: 60000 });
    await page.waitForTimeout(1500);
    const preview = await screenText('#reportPages');
    const data = await page.evaluate(() => { const d = window._currentReportData; return d ? { composite: d.portfolio.composite, equip: d.portfolio.totalEquip, buildings: d.portfolio.totalBuildings } : null; });
    dump(kind + '-preview.txt', preview);
    dump(kind + '-data.json', data || {});
    const word = await R.download('.report-toolbar button', 'Download Word');
    const pdf = await R.download('.report-toolbar button', 'Download PDF');
    dump(kind + '.docx', word.buf);
    dump(kind + '.pdf', pdf.buf);
    const wordText = squash((await c13.docxText(word.buf)).text);
    const pdfRead = await c13.pdfText(pdf.buf);
    const pdfText = squash(pdfRead.text);
    dump(kind + '-word.txt', wordText);
    dump(kind + '-pdf.txt', pdfText);
    reportTexts[kind] = { preview, wordText, pdfText, data };
    await page.evaluate(() => closeReportOverlay());
    await page.waitForTimeout(400);
    const comp = answers.composite;
    const pageProblems = c13.pageNumberProblems(pdfRead);
    if (idPdf) check(idPdf, !pageProblems.length, 'PDF page numbers' + (pageProblems.length ? ': ' + pageProblems.slice(0, 3).join(' ; ') : ' run from 1 to ' + pdfRead.pages));
    [[idPreview, 'preview', preview], [idPdf, 'PDF', pdfText], [idWord, 'Word', wordText]].forEach(([id, label, text]) => {
      if (!id) return;
      check(id, text.length > 800, label + ' has text (' + text.length + ' characters)');
      check(id, text.includes('Test Building 1') && text.includes('Test Building 2'), label + ' names both buildings');
      // the score with the words beside it: other percents of the page can hold the same number
      const scoreText = kind === 'audit' ? (comp + planted) + '% (' + (answers.ptsMatched + answers.seqMatched) + ' of ' + (answers.ptsRequired + answers.seqRequired) + ')' : 'readiness score is ' + (comp + planted) + '%';
      check(id, text.includes(scoreText), label + ' shows the overall score "' + scoreText + '" (known answer from the points and sequences of the Test Project)');
      hygiene(label + ' of ' + kind, text).forEach((b) => check(id, false, label + ' hygiene: ' + b));
      check(id, !/\b1 pieces\b/.test(text), label + ' says "1 pieces": the count word must agree with the number');
      check(id, !/\|\|/.test(text), label + ' has no internal key with "||"');
      if (kind === 'audit') {
        check(id, text.includes(answers.opportunityTypes + ' opportunity types on ' + answers.opportunityUnits + ' units') || text.includes(answers.opportunityTypes + ' Opportunity Types Found'), label + ' counts ' + answers.opportunityTypes + ' opportunity types on ' + answers.opportunityUnits + ' units (known answer from the layer)');
        check(id, text.includes('(' + answers.ptsMatched + ' of ' + answers.ptsRequired + ')') && text.includes('(' + answers.seqMatched + ' of ' + answers.seqRequired + ')') && text.includes('(' + (answers.ptsMatched + answers.seqMatched) + ' of ' + (answers.ptsRequired + answers.seqRequired) + ')'), label + ' totals: sensors ' + answers.ptsMatched + ' of ' + answers.ptsRequired + ', sequences ' + answers.seqMatched + ' of ' + answers.seqRequired + ', overall ' + (answers.ptsMatched + answers.seqMatched) + ' of ' + (answers.ptsRequired + answers.seqRequired));
        Object.keys(answers.perBuilding).forEach((bn) => { const x = answers.perBuilding[bn]; check(id, text.includes(x.ptsMatched + '/' + x.ptsRequired + ' sensors') && text.includes(x.seqMatched + '/' + x.seqRequired + ' sequences'), label + ' ' + bn + ': ' + x.ptsMatched + '/' + x.ptsRequired + ' sensors, ' + x.seqMatched + '/' + x.seqRequired + ' sequences'); });
        check(id, text.includes('Total control sequences to program ' + answers.blockedSeq.length), label + ' says "Total control sequences to program ' + answers.blockedSeq.length + '"');
        ['Duct Static Pressure Reset', 'Hot Water Pump Differential Pressure Reset', 'Zone Setpoints'].forEach((l) => { check(id, text.includes(l), label + ' names the opportunity "' + l + '"'); });
      }
    });
    if (idPreview) check(idPreview, data && data.composite === comp && data.equip === answers.units && data.buildings === answers.buildings, 'report data: score ' + (data && data.composite) + '%, units ' + (data && data.equip) + ', buildings ' + (data && data.buildings) + '; known ' + comp + '%, ' + answers.units + ', ' + answers.buildings);
    check(idPdf, pdf.buf.slice(0, 4).toString() === '%PDF' && /\.pdf$/.test(pdf.name), 'a real PDF downloaded (' + pdf.name + ', ' + pdf.buf.length + ' bytes)');
    check(idWord, word.buf.slice(0, 2).toString() === 'PK' && /\.docx$/.test(word.name), 'a real Word file downloaded (' + word.name + ', ' + word.buf.length + ' bytes)');
  };
  await stage('audit-report', ['audit.audit-report-preview', 'audit.audit-report-pdf', 'audit.audit-report-word'], () => makeReport('audit', ['audit.audit-report-preview', 'audit.audit-report-pdf', 'audit.audit-report-word']));
  await stage('service-proposal', ['audit.service-proposal-pdf', 'audit.service-proposal-word'], async () => {
    await makeReport('proposal', [null, 'audit.service-proposal-pdf', 'audit.service-proposal-word']);
    const a = reportTexts.audit, p = reportTexts.proposal;
    const totals = [answers.options.compliance.grand, answers.options['full-scope'].grand, answers.options.recommended.grand];
    [['audit.service-proposal-pdf', 'PDF', p.pdfText, a && a.pdfText], ['audit.service-proposal-word', 'Word', p.wordText, a && a.wordText]].forEach(([id, label, text, auditText]) => {
      totals.forEach((t) => { check(id, text.includes(dollars(t)), label + ' shows the option total ' + money(t) + ' (known answer; the Cost Estimate page shows the same)'); });
      const lower = text.toLowerCase();
      ['Duct Static Pressure Reset', 'Hot Water Pump Differential Pressure Reset', 'Terminal Airflow Sensor', 'Return Air Enthalpy'].forEach((l) => { check(id, lower.includes(l.toLowerCase()), label + ' of the Service Proposal names the opportunity "' + l + '" (same words as the unit points and sequences of the Audit Report, in any letter case)'); });
      check(id, lower.includes('zone setpoints differ from'), label + ' names the zone setpoint opportunity');
      check(id, lower.includes('building power meter'), label + ' names the building power meter opportunity');
      const deviceCount = answers.gaps.filter((g) => answersOf.POINT[g.key]).length;
      const fullDevices = deviceCount + answers.opportunities.filter((o) => o.key === 'powerMeter').length;
      check(id, text.includes('need ' + deviceCount + ' devices installed and ' + answers.blockedSeq.length + ' control sequences programmed') && text.includes('Full Scope installs ' + fullDevices + ' devices'), label + ' counts ' + deviceCount + ' devices and ' + answers.blockedSeq.length + ' control sequences (Compliance) and ' + fullDevices + ' devices (Full Scope); the Audit Report counts the same ' + answers.blockedSeq.length + ' sequences to program');
      check(id, text.includes(dollars(answers.options['full-scope'].grand - answers.options.recommended.grand)), label + ' Phase 2 "Rest of Full Scope" = Full Scope - Recommended = ' + money(answers.options['full-scope'].grand - answers.options.recommended.grand));
      check(id, text.includes('The readiness score is ' + answers.composite + '%') && !!auditText && auditText.includes(answers.composite + '%') && /Overall Score/.test(auditText), label + ': the Service Proposal score ' + answers.composite + '% = the Audit Report overall score');
      // "Work by Building": devices, sequences and program changes of each option, as the layer gives them (a zero is shown as a dash)
      const cellOf = (n) => (n ? String(n) : '\u2014');
      Object.keys(answers.perBuilding).forEach((bn) => {
        const cells = ['compliance', 'recommended', 'full-scope'].map((tier) => {
          const rowsOf = answers.options[tier].rows.filter((r) => r.building === bn);
          const devices = rowsOf.filter((r) => r.phase === 1).length;
          const sequences = rowsOf.filter((r) => r.id.startsWith('seq|')).reduce((t, r) => t + r.qty, 0);
          const programs = rowsOf.filter((r) => r.phase === 2 && !r.id.startsWith('seq|')).reduce((t, r) => t + r.qty, 0);
          return [devices, sequences, programs].map(cellOf).join(' ');
        });
        check(id, text.includes(bn + ' ' + cells.join(' ')), label + ' "Work by Building" row of ' + bn + ' is "' + cells.join(' ') + '" (devices, sequences, program changes of Compliance, Recommended, Full Scope; known from the layer)');
      });
      check(id, !/\b1 pieces\b/.test(text) && !/\|\|/.test(text), label + ' has no "1 pieces" and no internal "||" key');
      check(id, !!auditText && auditText.includes(answers.composite + '%') && text.includes('Test Building 1') && text.includes('Test Building 2'), label + ': Service Proposal names both buildings and the Audit Report shows the score ' + answers.composite + '%');
      check(id, /\b12\b/.test(text) && !!auditText && /\b12\b/.test(auditText), label + ': both texts state the unit count 12');
    });
  });

  // ======================================================================= 5. Checklist Excel
  await stage('checklist', ['audit.checklist-excel'], async () => {
    const id = 'audit.checklist-excel';
    await openMatrixTab();
    await page.click('#em-checklist-btn');
    await page.waitForSelector('#ec-export', { timeout: 20000 });
    const x = await R.download('#ec-export', '');
    dump('checklist.xlsx', x.buf);
    check(id, /equipment-checklist-.*\.xlsx$/.test(x.name) && x.buf.slice(0, 2).toString() === 'PK', 'a real .xlsx file downloaded (' + x.name + ')');
    const sheets = await readXlsx(x.buf);
    const names = Object.keys(sheets);
    check(id, names.length === 1 && names[0] === 'Checklist', 'one sheet "Checklist" (' + names.join(', ') + ')');
    const sheet = sheets.Checklist || {};
    const all = JSON.stringify(sheet);
    dump('checklist-cells.json', sheet);
    ['AHU-1', 'RTU-1', 'AHU-2', 'EF-1', 'FCU-1', 'VAV-1', 'VAV-2', 'VAV-3', 'VAV-4', 'VAV-5', 'VAV-6', 'Boiler Plant'].forEach((n) => { check(id, all.includes(n), 'the unit ' + n + ' is a row of the file'); });
    check(id, all.includes(knownValue('Not needed: Test: no graphic page')), 'the reason of the planted "Not needed" mark is in the file');
    check(id, !/undefined|NaN|\[object/.test(all), 'no undefined, NaN or object text in a cell');
  });

  // ======================================================================= 6. System description (SOO) Word file
  await stage('soo', ['audit.soo-docx'], async () => {
    const id = 'audit.soo-docx';
    await openMatrixTab();
    const rowId = await page.evaluate((pid) => { const m = emLoadMatrix(pid); const r = m.rows.find((x) => x.equipName === 'Room 101 - VAV-1'); return r && r.id; }, PID);
    check(id, !!rowId, 'the planted VAV unit has a row id');
    await page.evaluate((rid) => { sooGenerateForRow(rid); }, rowId);
    await page.waitForTimeout(1500);
    dump('soo-page.txt', await page.evaluate(() => document.body.innerText));
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.evaluate(() => sooExportToDocx())]);
    const buf = fs.readFileSync(await dl.path());
    dump('soo.docx', buf);
    const t = squash((await c13.docxText(buf)).text);
    dump('soo-word.txt', t);
    check(id, /Sequence of Operations/.test(dl.suggestedFilename()) && /\.docx$/.test(dl.suggestedFilename()) && buf.slice(0, 2).toString() === 'PK', 'a real Word file downloaded (' + dl.suggestedFilename() + ')');
    check(id, t.includes(knownValue('VAV-1')) && t.length > 500, 'the file names the unit VAV-1 and has text (' + t.length + ' characters)');
    hygiene('SOO Word', t).forEach((b) => check(id, false, 'SOO hygiene: ' + b));
  });

  // ======================================================================= result per feature
  FEATURES.forEach((id) => {
    const list = results[id] || [];
    if (!list.length) { rec(id, false, 'no check ran for this feature (a stage stopped before it)'); return; }
    const bad = list.filter((x) => !x.ok);
    rec(id, bad.length === 0, bad.length ? bad.length + ' of ' + list.length + ' checks failed: ' + bad.slice(0, 4).map((x) => x.msg).join(' ; ').slice(0, 700) : list.length + ' checks passed, e.g. ' + list[0].msg);
  });
}
module.exports = { layer, run };
