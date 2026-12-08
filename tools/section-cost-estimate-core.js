// tools/section-cost-estimate-core.js (run by tools/test-section-cost-estimate-a.js and -b.js): SECTION TEST S6 (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S6).
// Project tab "Cost Estimate", sections Estimate (pricing estimator) and Budget. Drives the REAL UI (click, fill, select, check, file chooser,
// download) in headless Chromium against the synthetic seed (tools/section-seed.js), as a user would.
//   LOAD       open Estimate and Budget: no console error, no page error, no data write, no error text.
//   NUMBERS    the footer of each tier equals _pricingComputeSummaryData (the owner of F5/F6); every Budget card (YTD budget, YTD actual,
//              YTD variance, annual) equals computeVariance (F4) through _fmtUSD, and the actual equals the stored bills.
//   NO-EDIT    open an editor, change nothing, Save/close: the stored data is byte-equal (budget edit modal, FY start select, popovers, preview).
//   ONE EDIT   each autosave-on-change handler of the section changes ONLY its own JSON path, in its own key; no other data key is written
//              (a write of an equal value counts too); en_projects and every other key stay byte-equal.
//   RELOAD     the edited values are on screen after a reload and the numbers still equal their owner.
//   OUTPUTS    pricingExportExcel: the .xlsx is unzipped (XML only, no Excel); the workbook total of each set equals the tier total of the
//              screen; _budgetExportCSV: every CSV cell equals computeVariance and the screen table.
//   UNDO SCOPE _budgetDeleteLine removes only the named line; Fit to Budget Clear puts every toggle back; CSV import replaces only the catalog and its meta.
// Real-data mode (read-only, counts only, no names; part b): node tools/test-section-cost-estimate-b.js <backup.json>  or env CH_GATE_DATA.
//   Every project: open Estimate and Budget (checks 1 and 2), open each budget line and Save with no edit, open the settings popover and
//   close it (check 3). Done in a throwaway local headless profile; nothing is typed.
// Existing tests of the section that this file does not repeat: test-pricing-price-list (price list rows, pure), test-cost-estimate-export (the
// workbook engine, vm), test-estimate-workbook* (workbook math), test-pricing-estimator-fixes, test-pricing-workbook-tiers (vm), test-pricing-tblprefs-no-write-on-render,
// test-save-keeps-values-medium1 (budget line, vm). This file is the real-browser round trip of the same actions.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-cost-estimate-a.js   and   ... -b.js [backup.json]
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./section-test-lib.js');
const seed = require('./section-seed.js');
const JSZip = require('jszip');
const { mkTmpDir, rmTmp } = require('./tmp-root.js');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
const SYNTH_ONLY = process.env.CH_S6_NO_REAL === '1';
// The two test files (-a: Estimate, -b: Budget and the real-data pass) set CH_S6_PART; the run time of one file stays under the 150 s of the gate.
const PART = process.env.CH_S6_PART || 'ab';
const T0 = Date.now();
let passed = 0;
let failed = 0;
const check = (cond, msg) => {
  if (cond) passed++;
  else failed++;
  console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
};
const PID = seed.IDS.A;
const K = {
  est: 'en_pricing_estimate_' + PID,
  cfg: 'en_pricing_config',
  bud: 'en_pricing_budget_' + PID,
  cat: 'en_pricing_catalog',
  meta: 'en_pricing_meta',
  hw: 'en_pricing_show_hw_' + PID,
  type: 'en_pricing_est_type_' + PID,
  budget: 'en_budget_' + PID,
};
const bare = (k) => String(k).replace(/^[0-9a-f-]{36}::/, '');
const NOW = new Date('2026-12-06T12:00:00');
const TIERS = [['recommended', 'Recommended'], ['compliance', 'Compliance'], ['full-scope', 'Full Scope']];

// ---------------------------------------------------------------- the synthetic data of this section
// Added to the shared seed IN THIS FILE (section-seed.js is not changed): a matrix with equipment of two buildings so the estimate has rows,
// a price list for the SKUs the estimate asks for (all but the duct static pressure sensor, so that row asks for a typed unit price), and two budget lines.
function buildCostBackup(catalogSkus) {
  const b = seed.buildBackup();
  const mk = (id, name, cat, bldg, points) => ({ id: bldg + '||' + id, building: bldg, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: points || {}, floor: 'First', notes: '' });
  b['en_eqmatrix_' + PID] = { rows: [mk('a1', 'AHU-1', 'ahu', 'Synth Hall', { 'Heating Valve': '0' }), mk('a2', 'AHU-2', 'ahu', 'Synth Hall'), mk('a3', 'AHU-3', 'ahu', 'Synth Hall'), mk('a4', 'AHU-4', 'ahu', 'Synth Annex'), mk('v1', 'VAV-1', 'vav', 'Synth Hall'), mk('v2', 'VAV-2', 'vav', 'Synth Hall')], buildings: ['Synth Hall', 'Synth Annex'], importedAt: '2026-01-05T00:00:00.000Z', totalBASPoints: 0 };
  if (catalogSkus) {
    const cat = {};
    catalogSkus.forEach((sku, i) => { cat[sku] = { net: 10 * (i + 1), desc: 'Synth ' + sku, list: 50 * (i + 1), note: '', category: 'Synth Parts', contract: null, computed_net: 10 * (i + 1) }; });
    b.en_pricing_catalog = cat;
    b.en_pricing_meta = Object.assign({}, b.en_pricing_meta, { skuCount: catalogSkus.length });
  }
  b['en_budget_' + PID] = {
    projId: String(PID),
    fiscalYearStart: '07',
    budgets: [
      { id: 'bSynL1', year: 2025, label: 'FY 2025-26', scope: 'project', commodity: 'electric', buildingId: null, entryMode: 'annual', annualAmount: 120000, monthlyOverrides: null, notes: 'Synth board note', createdAt: '2025-06-01T00:00:00.000Z', updatedAt: '2025-06-01T00:00:00.000Z' },
      { id: 'bSynL2', year: 2025, label: 'FY 2025-26', scope: 'building', commodity: 'gas', buildingId: seed.BLDG.A1, entryMode: 'monthly', annualAmount: null, monthlyOverrides: { '2025-07': 1000, '2025-08': 0, '2025-09': 1200, '2025-12': 3000 }, notes: '', createdAt: '2025-06-01T00:00:00.000Z', updatedAt: '2025-06-01T00:00:00.000Z' },
    ],
  };
  return b;
}

// ---------------------------------------------------------------- helpers
let snapN = 0;
// One step = one user action. Expect: { keys: { <key>: [<allowed path prefixes>] }, none: true } (nothing may change).
// Checks: the action changed something (unless none), every changed key is an expected key, every changed path starts with an expected prefix,
// and no OTHER data key was written, not even with an equal value (the sync queue sends every write).
async function step(S, label, expect, action) {
  const a = 's' + ++snapN, b = 's' + ++snapN;
  await S.snapshot(a);
  await S.takeWrites();
  let thrown = '';
  S.errors.length = 0; S.pageErrors.length = 0;
  try { await action(); } catch (e) { thrown = String(e.message).split('\n')[0].slice(0, 160); }
  await S.page.waitForTimeout(450);
  const w = await S.takeWrites();
  await S.snapshot(b);
  const diffs = (await S.diffSnapshots(a, b)).map((d) => ({ key: bare(d.key), paths: d.paths }));
  const want = expect.keys || {};
  const okKeys = Object.keys(want);
  const stray = diffs.filter((d) => !okKeys.includes(d.key));
  const badPaths = [];
  diffs.filter((d) => okKeys.includes(d.key)).forEach((d) => d.paths.forEach((p) => { if (!want[d.key].some((pre) => p.startsWith(pre))) badPaths.push(d.key.replace(/_\d{6,}$/, '_<id>') + ' ' + p); }));
  const strayWrites = [...new Set(w.data.map((x) => bare(x.k)))].filter((k) => !okKeys.includes(k) && !(expect.equalOk || []).includes(k));
  const changedKeys = diffs.map((d) => d.key);
  const pathsText = diffs.map((d) => d.key.replace(/_\d{6,}$/, '_<id>') + ' ' + d.paths.slice(0, 3).join('; ')).join(' | ');
  if (thrown) console.log('    (' + label + ' threw: ' + thrown + ')');
  // "advisory form" console.error lines are the estimate's own over-budget advisory text, not a script error
  const jsErr = S.errors.concat(S.pageErrors).filter((m) => !/MONTHLY CAP EXCEEDED|advisory form/.test(m));
  check(!thrown && !jsErr.length, label + ': no script error (' + (thrown || jsErr.slice(0, 2).join(' | ')) + ')');
  if (expect.none) check(diffs.length === 0, label + ': nothing stored changed (' + pathsText + ')');
  else check(okKeys.every((k) => changedKeys.includes(k)), label + ': it changed ' + okKeys.map((k) => k.replace(/_\d{6,}$/, '_<id>')).join(', ') + ' (changed: ' + (pathsText || 'nothing') + ')');
  check(stray.length === 0 && badPaths.length === 0, label + ': only its own path changed (other keys: ' + stray.map((d) => d.key.replace(/_\d{6,}$/, '_<id>')).join(', ') + '; other paths: ' + badPaths.slice(0, 3).join('; ') + ')');
  check(strayWrites.length === 0, label + ': no other data key written, even with an equal value (' + strayWrites.map((k) => k.replace(/_\d{6,}$/, '_<id>')).join(', ') + ')');
  return { diffs, writes: w };
}

const parseMoney = (s) => Number(String(s).replace(/[^0-9.\-]/g, ''));
// The footer of the table: "Phase 1 Hardware: $13,585.00 Phase 2 Programming: $5,958.00"
async function readFooter(S) {
  return S.page.evaluate((pid) => {
    const t = (document.getElementById('pricing-footer-' + pid) || {}).innerText || '';
    // Recommended: footer id with "Phase 1 Hardware: / Phase 2 Programming:"; Compliance and Full Scope (condensed): the last footer panel with "Hardware and installation: / Programming:"
    const panels = [...document.querySelectorAll('.ch-panel-footer')].map((e) => e.innerText);
    const text = t || panels[panels.length - 1] || '';
    const m1 = /(?:Phase 1 Hardware|Hardware and installation):\s*([^\s]+)/.exec(text), m2 = /(?:Phase 2 Programming|Programming):\s*([^\s]+)/.exec(text);
    return { text: text.replace(/\s+/g, ' ').slice(0, 200), p1: m1 ? m1[1] : null, p2: m2 ? m2[1] : null };
  }, PID);
}
// The owner of the number on screen: the totals _pricingComputeSummaryData builds for each tier (the one reader of the estimate; F5, F6).
async function ownerTotals(S) {
  return S.page.evaluate((pid) => {
    const d = _pricingComputeSummaryData(pid, _pricingGetEstimate(pid));
    const o = {};
    Object.keys(d.tierTotals).forEach((t) => { const x = d.tierTotals[t]; o[t] = { grand: x.grand, p1: x.phase1, p2: x.phase2, fmt1: _pricingFmt(x.phase1), fmt2: _pricingFmt(x.phase2), method: x.method }; });
    return o;
  }, PID);
}
async function checkFooterEqualsOwner(S, tier, label) {
  const f = await readFooter(S);
  const o = (await ownerTotals(S))[tier];
  check(f.p1 === o.fmt1 && f.p2 === o.fmt2, label + ': footer Phase 1 ' + f.p1 + ' and Phase 2 ' + f.p2 + (f.p1 ? '' : ' [text: ' + f.text + ']') + ' equal the owner ' + o.fmt1 + ' and ' + o.fmt2);
  check(Math.abs(parseMoney(f.p1) + parseMoney(f.p2) - o.grand) < 0.011, label + ': footer Phase 1 + Phase 2 = ' + (parseMoney(f.p1) + parseMoney(f.p2)).toFixed(2) + ' equals the tier total ' + Number(o.grand).toFixed(2));
  return o;
}

// ---------------------------------------------------------------- the workbook (xlsx) reader: unzip, shared strings, cell values from the XML
async function readXlsx(buf) {
  const zip = await JSZip.loadAsync(buf);
  const wbx = await zip.files['xl/workbook.xml'].async('string');
  const rels = await zip.files['xl/_rels/workbook.xml.rels'].async('string');
  const sst = (await zip.files['xl/sharedStrings.xml'].async('string')).split('<si>').slice(1).map((s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
  const sheets = {};
  for (const m of wbx.matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)) {
    const name = m[1].replace(/&amp;/g, '&');
    const t = new RegExp('<Relationship [^>]*Id="' + m[2] + '"[^>]*>').exec(rels)[0];
    const target = /Target="([^"]+)"/.exec(t)[1].replace(/^\/?(xl\/)?/, '');
    const xml = await zip.files['xl/' + target].async('string');
    const cells = {};
    for (const c of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>(.*?)<\/c>)/g)) {
      const v = /<v>(.*?)<\/v>/.exec(c[3] || '');
      if (!v) continue;
      cells[c[1]] = /t="s"/.test(c[2]) ? sst[+v[1]] : /t="(str|e)"/.test(c[2]) ? v[1] : Number(v[1]);
    }
    sheets[name] = cells;
  }
  return { sheets, names: Object.keys(sheets), hasFullCalc: /fullCalcOnLoad="1"/.test(wbx) };
}
// The total of one set in the workbook: the Fixed-price sheet "Grand total" (workbook total + fixed lines) when the set has one, else Dash!N36.
function setGrandInXlsx(x, setName) {
  const fixed = x.sheets[setName + ' Fixed-price'];
  if (fixed) {
    const row = Object.keys(fixed).find((a) => /^B\d+$/.test(a) && fixed[a] === 'Grand total');
    return row ? fixed['E' + row.slice(1)] : null;
  }
  const dash = x.sheets[setName + ' Dash'];
  return dash ? dash.N36 : null;
}
async function downloadXlsx(S, clickSelector) {
  const dir = mkTmpDir('s6-dl-');
  try {
    const [dl] = await Promise.all([S.page.waitForEvent('download', { timeout: 30000 }), S.page.click(clickSelector)]);
    const f = path.join(dir, 'x.dl');
    await dl.saveAs(f);
    return { name: dl.suggestedFilename(), buf: fs.readFileSync(f) };
  } finally { rmTmp(dir); }
}

async function openEstimate(S, projId) {
  await S.page.evaluate((id) => { openDetail(id); const r = projTabResolve('estimate'); sPTab(r.tab, null, 'estimate'); }, projId);
  await S.page.waitForTimeout(900);
}
async function openBudget(S, projId) {
  await S.page.evaluate((id) => { openDetail(id); const r = projTabResolve('budget'); sPTab(r.tab, null, 'budget'); }, projId);
  await S.page.waitForTimeout(900);
}
// Only elements the person can see: the estimate also draws copies inside a closed panel (Top ROI), which a click cannot reach.
const L = (S, sel) => S.page.locator(sel).filter({ visible: true });
async function typeInto(loc, value) {
  await loc.fill(String(value));
  await loc.press('Tab'); // the change event of a real edit: leaving the field
}

// ---------------------------------------------------------------- the Estimate section
async function estimateRun(S) {
  const page = S.page;
  console.log('[S6] Estimate (pricing estimator)');
  const dsp = 'N1-ZPS-LR-EZ-NT-IN-A';
  // 1. LOAD (also every tier and the estimate type switch, below)
  const rec = await S.open('open estimate', () => {}, null);
  await openEstimate(S, PID);
  S.results.pop();
  const loadRec = await S.open('open estimate section', (id) => { const r = projTabResolve('estimate'); sPTab(r.tab, null, 'estimate'); }, PID, { waitMs: 900 });
  check(loadRec.ok, '1 LOAD estimate: no error, no data write, no error text (' + (loadRec.ok ? 'ok' : lib.describe(loadRec)) + ')');
  const rowsInfo = await page.evaluate((id) => ({ type: _pricingGetEstimateType(id), wb: !!_pricingWorkbookSettings(id), rows: (_pricingRowCache[id] || []).length, tier: _pricingGetEstimate(id).tier }), PID);
  check(rowsInfo.type === 'retrofit' && rowsInfo.wb && rowsInfo.rows >= 8, '1 LOAD retrofit estimate with the workbook method and ' + rowsInfo.rows + ' priced rows (type ' + rowsInfo.type + ')');
  await checkFooterEqualsOwner(S, 'recommended', '2 NUMBERS Recommended (as stored)');

  // 2. tier buttons: one edit each; the footer of each tier equals its owner total
  for (const [tier, label] of TIERS.slice(1).concat([TIERS[0]])) {
    await step(S, '4 ONE EDIT _pricingSetTier ' + label, { keys: { [K.est]: ['tier'] } }, () => L(S, 'button[onclick*="_pricingSetTier(\'' + PID + '\',\'' + tier + '\')"]').first().click());
    await checkFooterEqualsOwner(S, tier, '2 NUMBERS ' + label + ' tier');
  }
  const own0 = await ownerTotals(S);
  check(TIERS.every(([t]) => own0[t] && own0[t].method === 'workbook' && own0[t].grand > 0), '2 NUMBERS the three tiers are priced by the workbook method (' + TIERS.map(([t]) => t + ' ' + Number(own0[t].grand).toFixed(2)).join(', ') + ')');

  // 3. OUTPUT: Excel as stored. Each set of the workbook equals the screen total (F5, F6)
  await checkExcel(S, 'as stored');

  // 4. row edits, Recommended tier (combined rows: hardware + sequence)
  const rowId = async (sel, attrIdx) => page.evaluate(([s, i]) => { const el = document.querySelector(s); return el ? (/\('(\d+)','([^']*)'/.exec(el.getAttribute('onchange') || el.getAttribute('onclick') || '') || [])[i] : null; }, [sel, attrIdx || 2]);
  // quantity override and its reset button
  const qtyBefore = await page.evaluate(() => { const el = document.querySelector('input[onchange*="_pricingQtyOverride"]'); return el ? Number(el.value) : null; });
  await step(S, '4 ONE EDIT _pricingQtyOverride', { keys: { [K.est]: ['qtyOverrides.'] } }, () => typeInto(L(S, 'input[onchange*="_pricingQtyOverride"]').first(), qtyBefore + 2));
  const qtyAfter = await page.evaluate((id) => Object.values(_pricingGetEstimate(id).qtyOverrides || {}), PID);
  check(qtyAfter.length === 1 && qtyAfter[0] === qtyBefore + 2, '4 ONE EDIT _pricingQtyOverride: stored ' + JSON.stringify(qtyAfter) + ' expected [' + (qtyBefore + 2) + ']');
  await checkFooterEqualsOwner(S, 'recommended', '2 NUMBERS Recommended with a quantity override');
  await step(S, '4 ONE EDIT _pricingQtyReset', { keys: { [K.est]: ['qtyOverrides'] } }, () => L(S, 'button[onclick*="_pricingQtyReset"]').first().click());
  check((await page.evaluate((id) => Object.keys(_pricingGetEstimate(id).qtyOverrides || {}).length, PID)) === 0, '4 ONE EDIT _pricingQtyReset: the override is gone');
  // programming hours of a sequence
  await step(S, '4 ONE EDIT _pricingSeqHrsChange', { keys: { [K.est]: ['laborOverrides'] } }, () => typeInto(L(S, 'input[onchange*="_pricingSeqHrsChange"]').first(), '4'));
  check((await page.evaluate((id) => Object.values(_pricingGetEstimate(id).laborOverrides || {}), PID)).join() === '4', '4 ONE EDIT _pricingSeqHrsChange: stored 4 hours');
  await checkFooterEqualsOwner(S, 'recommended', '2 NUMBERS Recommended with changed sequence hours');
  await step(S, '4 ONE EDIT _pricingSeqHrsReset', { keys: { [K.est]: ['laborOverrides'] } }, () => L(S, 'button[onclick*="_pricingSeqHrsReset"]').first().click());
  // typed part price (workbook mode): stored by the audit estimate module in its own key
  const wbKey = await page.evaluate((id) => _auditEstWbKey(id), PID);
  await step(S, '4 ONE EDIT _pricingPartPriceChange (typed part price)', { keys: { [wbKey]: ['partPrices', ''] } }, () => typeInto(L(S, 'input[onchange*="_pricingPartPriceChange"]').first(), '33'));
  await checkFooterEqualsOwner(S, 'recommended', '2 NUMBERS Recommended with a typed part price');
  await step(S, '4 ONE EDIT _pricingPartPriceChange (reset button)', { keys: { [wbKey]: ['partPrices', ''] } }, () => L(S, 'button[onclick*="_pricingPartPriceChange"]').first().click());
  // note of a row
  await step(S, '4 ONE EDIT _pricingNoteOverride', { keys: { [K.est]: ['noteOverrides'] } }, () => typeInto(L(S, 'input[onchange*="_pricingNoteOverride"]').first(), '  Synth note for the row  '));
  const note = await page.evaluate((id) => Object.values(_pricingGetEstimate(id).noteOverrides || {}), PID);
  check(note.join() === 'Synth note for the row', '4 ONE EDIT _pricingNoteOverride: stored text is trimmed (' + JSON.stringify(note) + ')');

  // 5. toolbar selects and buttons that store nothing (building filter, sort, price list)
  const f0 = await readFooter(S);
  await step(S, '4 ONE EDIT _pricingBldgFilterChange (a building)', { none: true }, () => L(S, 'select[onchange*="_pricingBldgFilterChange"]').first().selectOption({ index: 1 }));
  const f1 = await readFooter(S);
  check(f1.text !== f0.text, '2 NUMBERS the building filter changes the footer (' + f0.p1 + ' -> ' + f1.p1 + ')');
  await step(S, '4 ONE EDIT _pricingBldgFilterChange (all buildings)', { none: true }, () => L(S, 'select[onchange*="_pricingBldgFilterChange"]').first().selectOption({ index: 0 }));
  check((await readFooter(S)).text === f0.text, '2 NUMBERS all buildings again: the footer is as before');
  const sortOpts = await page.evaluate(() => [...document.querySelector('select[onchange*="_pricingRowSortModeChange"]').options].map((o) => o.value));
  await step(S, '4 ONE EDIT _pricingRowSortModeChange (' + sortOpts[1] + ')', { none: true }, () => L(S, 'select[onchange*="_pricingRowSortModeChange"]').first().selectOption(sortOpts[1]));
  await step(S, '4 ONE EDIT _pricingRowSortModeChange (back)', { none: true }, () => L(S, 'select[onchange*="_pricingRowSortModeChange"]').first().selectOption(sortOpts[0]));
  await step(S, '3 NO-EDIT price list open, search, sort, close (_pricingTogglePriceList, _pricingPriceListSet, _pricingPriceListSort)', { none: true }, async () => {
    await L(S, '#pricing-pl-btn-' + PID).click();
    await L(S, '#pricing-pl-q-' + PID).fill('SYN');
    await L(S, '#pricing-pl-head-' + PID + ' th:nth-child(6)').click();
    await L(S, '#pricing-pl-btn-' + PID).click();
  });

  // 6. popovers: settings (price basis, net multiplier, hourly rate, budget, columns), no-edit first
  const open = async (fn) => { await L(S, 'button[onclick^="' + fn + '"]').first().click(); await page.waitForTimeout(200); };
  await step(S, '3 NO-EDIT settings popover opened and closed (_pricingOpenSettingsPopover)', { none: true }, async () => { await open('_pricingOpenSettingsPopover'); await page.mouse.click(5, 5); });
  await step(S, '3 NO-EDIT legend popover opened and closed (_pricingOpenLegendPopover)', { none: true }, async () => { await open('_pricingOpenLegendPopover'); await page.mouse.click(5, 5); });
  await step(S, '3 NO-EDIT budget popover opened and closed (_pricingOpenBudgetPopover)', { none: true }, async () => { await open('_pricingOpenBudgetPopover'); await page.mouse.click(5, 5); });
  await step(S, '4 ONE EDIT updatePricingConfig priceBasis', { keys: { [K.cfg]: ['priceBasis'] } }, async () => { await open('_pricingOpenSettingsPopover'); await L(S, '#pricing-basis-' + PID).selectOption('net'); });
  await checkFooterEqualsOwner(S, 'recommended', '2 NUMBERS Recommended on the Net price basis');
  await step(S, '4 ONE EDIT updatePricingConfig netMultiplier', { keys: { [K.cfg]: ['netMultiplier'] } }, async () => { await open('_pricingOpenSettingsPopover'); await typeInto(L(S, '#pricing-net-mult-' + PID), '0.25'); });
  await step(S, '4 ONE EDIT updatePricingConfig priceBasis (back to contract)', { keys: { [K.cfg]: ['priceBasis'] } }, async () => { await open('_pricingOpenSettingsPopover'); await L(S, '#pricing-basis-' + PID).selectOption('contract'); });
  await step(S, '4 ONE EDIT updatePricingConfig hourlyRate (settings popover; the Rate button is not drawn in the workbook method)', { keys: { [K.cfg]: ['hourlyRate'] } }, async () => { await open('_pricingOpenSettingsPopover'); await typeInto(L(S, '#pricing-rate-' + PID).last(), '175'); });
  await checkFooterEqualsOwner(S, 'recommended', '2 NUMBERS Recommended at the new hourly rate');
  // budget (estimate side): amount, denomination, term, mode, service hours; each one path of en_pricing_budget
  await step(S, '4 ONE EDIT _pricingUpdateBudget amount (FINDING: the first budget write also stores default-valued fitPrevToggleValues, fitAppliedAt, serviceHoursPerMonth)', { keys: { [K.bud]: ['amount', 'fitPrevToggleValues', 'fitAppliedAt', 'serviceHoursPerMonth'] } }, async () => { await open('_pricingOpenBudgetPopover'); await typeInto(L(S, '#pricing-budget-amount-' + PID).last(), '1000'); });
  await step(S, '4 ONE EDIT _pricingUpdateBudget termMonths', { keys: { [K.bud]: ['termMonths'] } }, async () => { await open('_pricingOpenBudgetPopover'); await typeInto(L(S, '#pricing-budget-term-' + PID).last(), '10'); });
  await step(S, '4 ONE EDIT _pricingUpdateBudget denomination', { keys: { [K.bud]: ['denomination'] } }, async () => { await open('_pricingOpenBudgetPopover'); await L(S, '#pricing-budget-denom-' + PID).last().selectOption('quarterly'); });
  await step(S, '4 ONE EDIT _pricingUpdateBudget denomination (back)', { keys: { [K.bud]: ['denomination'] } }, async () => { await open('_pricingOpenBudgetPopover'); await L(S, '#pricing-budget-denom-' + PID).last().selectOption('monthly'); });
  await step(S, '4 ONE EDIT _pricingUpdateBudget serviceHoursPerMonth', { keys: { [K.bud]: ['serviceHoursPerMonth'] } }, async () => { await open('_pricingOpenBudgetPopover'); await typeInto(L(S, '#pricing-budget-svchours-' + PID).last(), '20'); });
  await step(S, '4 ONE EDIT _pricingUpdateBudget mode', { keys: { [K.bud]: ['mode'] } }, async () => { await open('_pricingOpenBudgetPopover'); await L(S, '#pricing-budget-mode-' + PID).last().selectOption('financing'); });
  await step(S, '4 ONE EDIT _pricingUpdateBudget mode (back)', { keys: { [K.bud]: ['mode'] } }, async () => { await open('_pricingOpenBudgetPopover'); await L(S, '#pricing-budget-mode-' + PID).last().selectOption('recurring'); });

  // 7. Fit to Budget: preview no-edit, Apply writes toggles and fit fields only, Clear restores every toggle (undo scope)
  const togglesBefore = await page.evaluate((id) => JSON.stringify(_pricingGetEstimate(id).rowToggles || {}), PID);
  const fitBtn = 'button[onclick*="_pricingOpenBudgetFitPreview"]';
  await open('_pricingOpenBudgetPopover');
  const hasFit = (await L(S, fitBtn).count()) > 0;
  check(hasFit, '4 Fit to Budget button is offered when the amount is below the Recommended total');
  if (hasFit) {
    await L(S, fitBtn).first().click();
    await page.waitForTimeout(200);
    await page.mouse.click(5, 5);
    await open('_pricingOpenBudgetPopover');
    await step(S, '3 NO-EDIT Fit to Budget preview opened and closed (_pricingOpenBudgetFitPreview, _pricingCloseBudgetFitPopover)', { none: true }, async () => {
      await L(S, fitBtn).first().click(); await page.waitForTimeout(200);
      // FINDING: the Cancel button of the preview popover is partly left of the window edge, so a pointer click cannot reach it; the click is sent to the element
      await page.evaluate(() => document.querySelector('button[onclick*="_pricingCloseBudgetFitPopover"]').click());
    });
    await step(S, '4 ONE EDIT _pricingApplyBudgetFit', { keys: { [K.est]: ['rowToggles.'], [K.bud]: ['fitToBudget', 'fitExcludedIds', 'fitPrevToggleValues', 'fitAppliedAt'] } }, async () => {
      await open('_pricingOpenBudgetPopover');
      await L(S, fitBtn).first().click(); await page.waitForTimeout(200);
      await page.evaluate(() => document.querySelector('button[onclick*="_pricingApplyBudgetFit"]').click()); // same clipped popover as Cancel
    });
    await checkFooterEqualsOwner(S, 'recommended', '2 NUMBERS Recommended with Fit to Budget applied');
    await step(S, '7 UNDO _pricingClearBudgetFit', { keys: { [K.est]: ['rowToggles'], [K.bud]: ['fitToBudget', 'fitExcludedIds', 'fitPrevToggleValues', 'fitAppliedAt'] } }, async () => {
      await open('_pricingOpenBudgetPopover');
      await page.evaluate(() => document.querySelector('button[onclick*="_pricingClearBudgetFit"]').click());
    });
    const togglesAfter = await page.evaluate((id) => JSON.stringify(_pricingGetEstimate(id).rowToggles || {}), PID);
    const norm = (j) => { const o = JSON.parse(j); Object.keys(o).forEach((k) => { if (o[k] === true) delete o[k]; }); return JSON.stringify(Object.keys(o).sort()); };
    check(norm(togglesAfter) === norm(togglesBefore), '7 UNDO Clear puts every row toggle back (before ' + norm(togglesBefore) + ', after ' + norm(togglesAfter) + ')');
  }

  await step(S, '4 ONE EDIT _pricingUpdateBudget amount (back to the stored 6250)', { keys: { [K.bud]: ['amount'] } }, async () => { await open('_pricingOpenBudgetPopover'); await typeInto(L(S, '#pricing-budget-amount-' + PID).last(), '6250'); });
  // 8. columns (preferences only: no client data key changes)
  await step(S, '4 ONE EDIT _pricingToggleCol (hide a column)', { none: true }, async () => { await open('_pricingOpenSettingsPopover'); await L(S, 'input[onchange*="_pricingToggleCol"]').nth(3).click(); });
  check((await page.evaluate((id) => _pricingGetHiddenCols(id).length, PID)) === 1, '4 ONE EDIT _pricingToggleCol: one column is hidden (preference ch_tbl_hidden_pricing_tbl)');
  await step(S, '4 ONE EDIT _pricingHideEmptyCols', { none: true }, async () => { await open('_pricingOpenSettingsPopover'); await L(S, 'button:text-is("Hide Empty")').first().click(); });
  await step(S, '4 ONE EDIT _pricingSetHiddenCols (Show All)', { none: true }, async () => { await open('_pricingOpenSettingsPopover'); await L(S, 'button:text-is("Show All")').first().click(); });
  check((await page.evaluate((id) => _pricingGetHiddenCols(id).length, PID)) === 0, '4 ONE EDIT _pricingSetHiddenCols: no column is hidden after Show All');

  // 9. Compliance tier: condensed view, hardware lines, install hours
  await step(S, '4 ONE EDIT _pricingSetTier Compliance (for the itemized rows)', { keys: { [K.est]: ['tier'] } }, () => L(S, 'button[onclick*="_pricingSetTier(\'' + PID + '\',\'compliance\')"]').first().click());
  await step(S, '4 ONE EDIT _pricingSetCondensedView (Show Full Itemization)', { keys: { [K.est]: ['condensedTier'] } }, () => L(S, 'button[onclick*="_pricingSetCondensedView"]').first().click());
  await checkFooterEqualsOwner(S, 'compliance', '2 NUMBERS Compliance, full itemization');
  await step(S, '4 ONE EDIT _pricingInstallHrsChange', { keys: { [K.est]: ['installHoursOverrides'] } }, () => typeInto(L(S, 'input[onchange*="_pricingInstallHrsChange"]').first(), '2.5'));
  await checkFooterEqualsOwner(S, 'compliance', '2 NUMBERS Compliance with changed install hours');
  await step(S, '4 ONE EDIT _pricingInstallHrsReset', { keys: { [K.est]: ['installHoursOverrides'] } }, () => L(S, 'button[onclick*="_pricingInstallHrsReset"]').first().click());
  // the Compliance and Full Scope itemization draws a typed unit price box for a part whose SKU is not in the price list
  const unitInputs = await L(S, 'input[onchange*="_pricingUnitPriceOverride"]').count();
  check(unitInputs >= 1, '4 the Compliance itemization asks for a typed unit price for a part whose SKU is not in the price list (' + unitInputs + ' inputs)');
  if (unitInputs) {
    await step(S, '4 ONE EDIT _pricingUnitPriceOverride (SKU not in the price list)', { keys: { [K.est]: ['manualPrices.'] } }, () => typeInto(L(S, 'input[onchange*="_pricingUnitPriceOverride"]').first(), '88'));
    check((await page.evaluate((id) => Object.values(_pricingGetEstimate(id).manualPrices || {}), PID)).join() === '88', '4 ONE EDIT _pricingUnitPriceOverride: stored 88');
    await checkFooterEqualsOwner(S, 'compliance', '2 NUMBERS Compliance with a typed unit price');
  }
  await step(S, '4 ONE EDIT _pricingSetIncludeHardware (uncheck)', { keys: { [K.est]: ['includeHardware'] } }, () => L(S, '#pricing-include-hw-' + PID).click());
  // Designed (083588cc): "Include hardware" off is a view filter of the Full Itemization table. It drops the Phase 1 (hardware) lines and
  // their footer total; the stored estimate, the tier totals of the owner (_pricingComputeSummaryData), the Excel export and the
  // proposal keep the hardware. So the footer shows Phase 1 $0.00 and the owner's Phase 2, and the owner total is unchanged.
  {
    const f = await readFooter(S);
    const o = (await ownerTotals(S)).compliance;
    check(parseMoney(f.p1) === 0 && f.p2 === o.fmt2, '2 NUMBERS Compliance without the hardware lines: footer Phase 1 ' + f.p1 + ' (no hardware) and Phase 2 ' + f.p2 + ' equal the owner Phase 2 ' + o.fmt2);
    check(Math.abs(parseMoney(o.fmt1) + parseMoney(o.fmt2) - o.grand) < 0.011 && parseMoney(o.fmt1) > 0, '2 NUMBERS Compliance without the hardware lines: the owner total (Excel, proposal) still holds the hardware ' + o.fmt1 + ' + ' + o.fmt2 + ' = ' + Number(o.grand).toFixed(2));
  }
  await step(S, '4 ONE EDIT _pricingSetIncludeHardware (check)', { keys: { [K.est]: ['includeHardware'] } }, () => L(S, '#pricing-include-hw-' + PID).click());
  await step(S, '4 ONE EDIT _pricingSetCondensedView (back to condensed)', { keys: { [K.est]: ['condensedTier'] } }, () => L(S, 'button[onclick*="_pricingSetCondensedView"]').first().click());
  await step(S, '4 ONE EDIT _pricingToggleShowHardware', { keys: { [K.hw]: [''] } }, () => L(S, 'button[onclick*="_pricingToggleShowHardware"]').first().click());
  await step(S, '4 ONE EDIT _pricingToggleShowHardware (back)', { keys: { [K.hw]: [''] } }, () => L(S, 'button[onclick*="_pricingToggleShowHardware"]').first().click());

  // 10. Full Scope: the add-on row without a price asks for a typed price: _pricingManualPrice
  await step(S, '4 ONE EDIT _pricingSetTier Full Scope', { keys: { [K.est]: ['tier'] } }, () => L(S, 'button[onclick*="_pricingSetTier(\'' + PID + '\',\'full-scope\')"]').first().click());
  await step(S, '4 ONE EDIT _pricingSetCondensedView (Full Scope itemization)', { keys: { [K.est]: ['condensedTier'] } }, () => L(S, 'button[onclick*="_pricingSetCondensedView"]').first().click());
  const manualCount = await L(S, 'input[onchange*="_pricingManualPrice"]').count();
  check(manualCount >= 1, '4 Full Scope shows a typed-price input for the add-on without a price (' + manualCount + ')');
  if (manualCount) {
    await step(S, '4 ONE EDIT _pricingManualPrice', { keys: { [K.est]: ['manualPrices.'] } }, () => typeInto(L(S, 'input[onchange*="_pricingManualPrice"]').first(), '1500'));
    await checkFooterEqualsOwner(S, 'full-scope', '2 NUMBERS Full Scope with a typed add-on price');
  }
  await step(S, '4 ONE EDIT _pricingSetTier Recommended (back)', { keys: { [K.est]: ['tier'] } }, () => L(S, 'button[onclick*="_pricingSetTier(\'' + PID + '\',\'recommended\')"]').first().click());

  // 11. estimate type: BAS Audit shows the audit estimate (other module), retrofit is back
  await step(S, '4 ONE EDIT _pricingSetEstimateType (BAS Audit)', { keys: { [K.type]: [''] } }, () => L(S, 'select[onchange*="_pricingSetEstimateType"]').first().selectOption('bas'));
  await step(S, '4 ONE EDIT _pricingSetEstimateType (Retrofit)', { keys: { [K.type]: [''] } }, () => L(S, 'select[onchange*="_pricingSetEstimateType"]').first().selectOption('retrofit'));

  // 11b. The Hourly method (Workbook | Hourly switch of the estimate type bar: auditEstSetMethod). The typed unit price (SKU not in the price list) and the Rate button exist only here.
  await step(S, '4 ONE EDIT auditEstSetMethod (Hourly)', { keys: { [wbKey]: ['method', ''] } }, () => L(S, 'button[onclick*="auditEstSetMethod"][onclick*="hourly"]').first().click());
  await checkFooterEqualsOwner(S, 'recommended', '2 NUMBERS Recommended, Hourly method');
  const rateBtnCount = await L(S, 'button[onclick^="_pricingOpenRatePopover"]').count();
  check(rateBtnCount === 1, '4 the Rate button is drawn in the Hourly method (' + rateBtnCount + ')');
  if (rateBtnCount) {
  await step(S, '3 NO-EDIT rate popover opened and closed (_pricingOpenRatePopover)', { none: true }, async () => { await open('_pricingOpenRatePopover'); await page.mouse.click(5, 5); });
  await step(S, '4 ONE EDIT updatePricingConfig hourlyRate (rate popover)', { keys: { [K.cfg]: ['hourlyRate'] } }, async () => { await open('_pricingOpenRatePopover'); await typeInto(L(S, '#pricing-rate-' + PID).last(), '180'); });
  await checkFooterEqualsOwner(S, 'recommended', '2 NUMBERS Recommended at the new hourly rate (Hourly)');
  }
  await step(S, '4 ONE EDIT auditEstSetMethod (Workbook again)', { keys: { [wbKey]: ['method'] } }, () => L(S, 'button[onclick*="auditEstSetMethod"][onclick*="workbook"]').first().click());

  // 12. OUTPUT again: after the edits the workbook follows the screen
  await checkExcel(S, 'after the edits');

  // 13. RELOAD: the edited values are shown, the numbers still equal the owner
  const ownBefore = await ownerTotals(S);
  const estBefore = await page.evaluate((id) => JSON.stringify(_pricingGetEstimate(id)), PID);
  await S.reload();
  await openEstimate(S, PID);
  const estAfter = await page.evaluate((id) => JSON.stringify(_pricingGetEstimate(id)), PID);
  check(estBefore === estAfter, '5 RELOAD the estimate state is the same after a reload');
  const ownAfter = await ownerTotals(S);
  check(TIERS.every(([t]) => ownBefore[t].grand === ownAfter[t].grand), '5 RELOAD the tier totals are the same after a reload (' + TIERS.map(([t]) => Number(ownAfter[t].grand).toFixed(2)).join(', ') + ')');
  await checkFooterEqualsOwner(S, 'recommended', '5 RELOAD footer equals the owner');
  const shown = await page.evaluate(() => { const el = document.querySelector('input[onchange*="_pricingNoteOverride"]'); return el ? el.value : null; });
  check(shown === 'Synth note for the row' || shown === '', '5 RELOAD the typed note is on screen or the row is not on this tier (' + JSON.stringify(shown) + ')');
  const cfg = await page.evaluate(() => _pricingGetConfig());
  check(cfg.hourlyRate === 180 && cfg.netMultiplier === 0.25 && cfg.priceBasis === 'contract', '5 RELOAD price settings kept (rate ' + cfg.hourlyRate + ', net x ' + cfg.netMultiplier + ', basis ' + cfg.priceBasis + ')');

  // 14. CSV import (check 7: only the catalog and its meta change; the estimate and every other key are byte-equal)
  const skus = await page.evaluate(() => { const s = new Set(); Object.values(PRICE_POINT_MAP).forEach((e) => e.defaultSku && s.add(e.defaultSku)); return [...s]; });
  const csv = ['SKU,List Price,Net,Category,Short Description,Note'].concat(skus.map((s, i) => s + ',' + (60 * (i + 1)) + '.50,' + (12 * (i + 1)) + '.10,Synth CSV,"Synth, quoted ' + s + '",csv note')).join('\n');
  const dir = mkTmpDir('s6-csv-');
  try {
    const good = path.join(dir, 'Synth Import.csv');
    fs.writeFileSync(good, csv);
    const bad = path.join(dir, 'Synth Bad.csv');
    fs.writeFileSync(bad, 'Name,Price\nfoo,1\n');
    await openEstimate(S, PID);
    await step(S, '7 UNDO handlePricingCSVImport (a file with no SKU column: nothing is stored)', { none: true }, async () => { await page.locator('input[onchange*="handlePricingCSVImport"]').first().setInputFiles(bad); await page.waitForTimeout(400); });
    const catBefore = await page.evaluate(() => JSON.parse(JSON.stringify(sget('en_pricing_catalog', {}))));
    await step(S, '7 UNDO handlePricingCSVImport (a good file replaces only the catalog and its meta)', { keys: { [K.cat]: [''], [K.meta]: ['importedAt', 'filename', 'skuCount'] } }, async () => { await page.locator('input[onchange*="handlePricingCSVImport"]').first().setInputFiles(good); await page.waitForTimeout(600); });
    const imp = await page.evaluate(() => ({ cat: sget('en_pricing_catalog', {}), meta: sget('en_pricing_meta', {}) }));
    check(Object.keys(imp.cat).length === skus.length && skus.every((s) => imp.cat[s] && imp.cat[s].list === 60 * (skus.indexOf(s) + 1) + 0.5), '7 import: the catalog holds exactly the ' + skus.length + ' SKUs of the file with their list prices (' + Object.keys(imp.cat).length + ' stored, was ' + Object.keys(catBefore).length + ')');
    check(imp.meta.filename === 'Synth Import.csv' && imp.meta.skuCount === skus.length, '7 import: meta names the file and the SKU count (' + JSON.stringify({ f: imp.meta.filename, n: imp.meta.skuCount }) + ')');
    check(imp.cat[skus[0]].desc === 'Synth, quoted ' + skus[0], '7 import: a quoted field with a comma is read whole (' + imp.cat[skus[0]].desc + ')');
    await checkFooterEqualsOwner(S, 'recommended', '2 NUMBERS Recommended after the import (the duct static pressure part now has a price)');
    await checkExcel(S, 'after the import');
  } finally { rmTmp(dir); }

  // 15. Row include boxes, last: in the Recommended tier a row that is unchecked leaves the table (OBSERVATION: it cannot be checked again there; see the report)
  // the fixed-price row (building power meter): _pricingToggleRow
  await step(S, '4 ONE EDIT _pricingToggleRow (uncheck a row)', { keys: { [K.est]: ['rowToggles.'] } }, () => L(S, 'input[onchange*="_pricingToggleRow(\'"]:not([onchange*="Combined"])').first().click());
  await checkFooterEqualsOwner(S, 'recommended', '2 NUMBERS Recommended after the row was unchecked');
  await step(S, '4 ONE EDIT _pricingToggleRow (check it again)', { keys: { [K.est]: ['rowToggles.'] } }, () => L(S, 'input[onchange*="_pricingToggleRow(\'"]:not([onchange*="Combined"])').first().click());
  await step(S, '4 ONE EDIT _pricingToggleCombinedRow (uncheck a merged row: two toggle keys)', { keys: { [K.est]: ['rowToggles.'] } }, () => L(S, 'input[onchange*="_pricingToggleCombinedRow"]').first().click());
  await checkFooterEqualsOwner(S, 'recommended', '2 NUMBERS Recommended after a merged row was unchecked');
  await step(S, '4 ONE EDIT _pricingToggleAllRows (the header box is on, so one click clears every row)', { keys: { [K.est]: ['rowToggles.'] } }, () => L(S, 'input[onclick*="_pricingToggleAllRows"]').first().click());
  await checkFooterEqualsOwner(S, 'recommended', '2 NUMBERS Recommended after select all');
  const afterAll = await page.evaluate((id) => ({ cache: (_pricingRowCache[id] || []).length, toggles: Object.values(_pricingGetEstimate(id).rowToggles || {}) }), PID);
  check(afterAll.cache >= 1 && afterAll.toggles.filter((v) => v === false).length >= 20, '4 _pricingToggleAllRows: every row is switched off in the stored toggles (' + afterAll.toggles.filter((v) => v === false).length + ' off) and the table keeps ' + afterAll.cache + ' row(s)');
  await step(S, '4 ONE EDIT _pricingToggleAllRows (select all of the rows that are shown)', { keys: { [K.est]: ['rowToggles.'] } }, () => L(S, 'input[onclick*="_pricingToggleAllRows"]').first().click());
  await checkFooterEqualsOwner(S, 'recommended', '2 NUMBERS Recommended after select all of the shown rows');
}

// The Excel export: each set of the workbook equals the total on screen (F5, F6), and the file is a valid package with a recalculation flag
async function checkExcel(S, label) {
  const x = await downloadXlsx(S, 'button[onclick^="pricingExportExcel"]');
  const wb = await readXlsx(x.buf);
  const sets = await S.page.evaluate((id) => _pricingExportSets(id).map((s) => ({ name: s.name, grand: s.grand })), PID);
  const own = await ownerTotals(S);
  check(/^\d{4}-\d{2}-\d{2}-.*\.xlsx$/.test(x.name) && wb.hasFullCalc, '6 OUTPUT Excel ' + label + ': file ' + x.name + ' is an xlsx with fullCalcOnLoad');
  for (const s of sets) {
    const got = setGrandInXlsx(wb, s.name);
    const screenTier = TIERS.find(([, lab]) => lab === s.name);
    const onScreen = screenTier ? own[screenTier[0]].grand : null;
    check(typeof got === 'number' && Math.abs(got - s.grand) < 0.011, '6 OUTPUT Excel ' + label + ': set "' + s.name + '" total in the workbook ' + got + ' equals the estimate set ' + s.grand);
    if (onScreen != null) check(Math.abs(got - onScreen) < 0.011, '6 OUTPUT Excel ' + label + ': "' + s.name + '" workbook total ' + got + ' equals the screen tier total ' + Number(onScreen).toFixed(2) + ' (the footer Phase 1 + Phase 2)');
  }
  const tierSets = sets.filter((s) => TIERS.some(([, lab]) => lab === s.name));
  check(tierSets.length === 3, '6 OUTPUT Excel ' + label + ': one set per priced tier (' + tierSets.length + ' of 3; all sets: ' + sets.map((s) => s.name).join(', ') + ')');
  const text = JSON.stringify(wb.sheets);
  check(!/NaN|undefined|\[object/.test(text), '6 OUTPUT Excel ' + label + ': no NaN / undefined text in any cell');
}

// ---------------------------------------------------------------- the Budget section
async function budgetRun(S) {
  const page = S.page;
  console.log('[S6] Budget');
  const BK = K.budget;
  const lineIds = () => page.evaluate((k) => (DB.get(k) || { budgets: [] }).budgets.map((b) => b.id), BK);
  const loadRec = await S.open('open budget section', () => { const r = projTabResolve('budget'); sPTab(r.tab, null, 'budget'); }, null, { waitMs: 900 });
  check(loadRec.ok, '1 LOAD budget: no error, no data write, no error text (' + (loadRec.ok ? 'ok' : lib.describe(loadRec)) + ')');
  // FY 2025-26 holds the seeded lines; picking a fiscal year is a view choice, not a stored value
  await step(S, '3 NO-EDIT fiscal year select (view only)', { none: true }, () => L(S, 'select[onchange*="_budgetSelYear"]').first().selectOption('2025'));

  // 2. NUMBERS: each card = computeVariance (F4) through _fmtUSD; the actual month equals the stored bills
  const cards = await page.evaluate((pid) => {
    const bd = DB.get('en_budget_' + pid);
    return bd.budgets.filter((b) => b.year === 2025).map((line) => {
      const v = computeVariance(pid, line, bd.fiscalYearStart);
      const title = [...document.querySelectorAll('.card-title')].find((t) => t.innerText.indexOf((line.commodity.charAt(0).toUpperCase() + line.commodity.slice(1)) + ' Budget') === 0);
      const card = title ? title.closest('.card') : null;
      const boxes = {};
      if (card) card.querySelectorAll('div[style*="uppercase"]').forEach((l) => { const val = l.nextElementSibling; if (val) boxes[l.innerText.trim()] = val.innerText.trim(); });
      const foot = card ? card.querySelector('tfoot tr') : null;
      return { id: line.id, commodity: line.commodity, found: !!card, boxes, want: { 'YTD Budget': _fmtUSD(v.ytdBudget, '$0'), 'YTD Actual': _fmtUSD(v.ytdActual, '$0'), 'YTD Variance': (v.ytdVariance >= 0 ? '+' : '') + _fmtUSD(v.ytdVariance, '$0'), 'Annual Budget': _fmtUSD(v.annualBudget, '$0') }, elapsed: v.monthsElapsed, footAnnual: foot ? foot.cells[1].innerText.trim() : null, footActual: foot ? foot.cells[2].innerText.trim() : null, annualWant: _fmtUSD(v.annualBudget, '$0'), actualWant: v.monthsElapsed > 0 ? _fmtUSD(v.ytdActual, '$0') + '*' : '—' };
    });
  }, PID);
  check(cards.length === 2 && cards.every((c) => c.found), '2 NUMBERS budget: one card per FY 2025-26 line (' + cards.length + ')');
  cards.forEach((c) => {
    check(Object.keys(c.want).every((k) => c.boxes[k] === c.want[k] || c.boxes[k.toUpperCase()] === c.want[k]), '2 NUMBERS ' + c.commodity + ' card: YTD budget, actual, variance, annual equal computeVariance (' + JSON.stringify(c.boxes) + ' vs ' + JSON.stringify(c.want) + ')');
    check(c.footAnnual === c.annualWant && c.footActual === c.actualWant, '2 NUMBERS ' + c.commodity + ' table footer equals computeVariance (' + c.footAnnual + ', ' + c.footActual + ')');
  });
  // The actual is the stored bills of the months: the independent check against the source (the seeded electric bills of 2025-07 .. 2026-02, billed total).
  const src = await page.evaluate((pid) => {
    const line = DB.get('en_budget_' + pid).budgets[0];
    const months = _fyMonths(line.year, '07');
    const rows = computeVariance(pid, line, '07').rows;
    const bldgs = getUDBldgs(pid);
    const bills = [];
    bldgs.forEach((b) => (b.meters || []).forEach((m) => { if (m.commodity === 'Electric') (m.bills || []).forEach((bill) => bills.push({ ym: String(bill.start).slice(0, 7), cost: Number(bill.totalCost), own: getBillChargesCost(bill, 'Electric', getProjectCostBasis(pid)), cm: billMonth(bill, m.bills) })); }));
    return months.map((ym, i) => ({ ym, actual: rows[i].actual, stored: bills.filter((x) => x.cm === ym).reduce((s, x) => s + x.own, 0), billed: bills.filter((x) => x.cm === ym).reduce((s, x) => s + x.cost, 0), n: bills.filter((x) => x.cm === ym).length }));
  }, PID);
  const withBills = src.filter((r) => r.n > 0);
  check(withBills.length === 8 && withBills.every((r) => r.actual !== null && Math.abs(r.actual - r.stored) < 0.011 && r.actual <= r.billed + 0.011), '2 NUMBERS the monthly actual equals the sum of getBillChargesCost (the cost basis of the project: fixed charges only, not the bill total) over the stored electric bills of that month and never exceeds the billed total (' + withBills.length + ' months with bills; first ' + (withBills[0] ? withBills[0].ym + ' ' + Number(withBills[0].actual).toFixed(2) + ' vs ' + withBills[0].stored.toFixed(2) + ', billed total ' + withBills[0].billed.toFixed(2) : '-') + ')');
  check(src.filter((r) => r.n === 0).every((r) => r.actual === null), '2 NUMBERS a month with no bill shows no actual, not zero (' + src.filter((r) => r.n === 0).length + ' months)');

  // 3. NO-EDIT save of each line in each mode
  await step(S, '3 NO-EDIT _budgetSaveLine annual line (open Edit, Save; the whole key is written back equal)', { none: true, equalOk: [BK] }, async () => { await L(S, 'button[onclick*="_budgetOpenEditModal(' + PID + ',\'bSynL1\')"]').click(); await L(S, 'button[onclick*="_budgetSaveLine"]').click(); });
  await step(S, '3 NO-EDIT _budgetSaveLine monthly line with a zero month and blank months (the whole key is written back equal)', { none: true, equalOk: [BK] }, async () => { await L(S, 'button[onclick*="_budgetOpenEditModal(' + PID + ',\'bSynL2\')"]').click(); await L(S, 'button[onclick*="_budgetSaveLine"]').click(); });
  await step(S, '3 NO-EDIT edit modal opened and cancelled (_budgetCloseModal)', { none: true }, async () => { await L(S, 'button[onclick*="_budgetOpenEditModal(' + PID + ',\'bSynL1\')"]').click(); await L(S, '#budget-modal-overlay button:text-is("Cancel")').click(); });
  await step(S, '3 NO-EDIT _budgetUpdateFyStart (same month chosen again; the whole key is written back equal)', { none: true, equalOk: [BK] }, () => L(S, 'select[onchange*="_budgetUpdateFyStart"]').first().selectOption('07'));

  // 4. ONE EDIT in the edit modal
  await step(S, '4 ONE EDIT _budgetSaveLine notes only', { keys: { [BK]: ['budgets[0].notes', 'budgets[0].updatedAt'] } }, async () => { await L(S, 'button[onclick*="_budgetOpenEditModal(' + PID + ',\'bSynL1\')"]').click(); await L(S, '#bm-notes').fill('Synth board note, edited'); await L(S, 'button[onclick*="_budgetSaveLine"]').click(); });
  await step(S, '4 ONE EDIT _budgetSaveLine annual amount only', { keys: { [BK]: ['budgets[0].annualAmount', 'budgets[0].updatedAt'] } }, async () => { await L(S, 'button[onclick*="_budgetOpenEditModal(' + PID + ',\'bSynL1\')"]').click(); await L(S, '#bm-annual').fill('130000'); await L(S, 'button[onclick*="_budgetSaveLine"]').click(); });
  check((await page.evaluate((k) => DB.get(k).budgets[0].annualAmount, BK)) === 130000, '4 annual amount stored as the number 130000');
  await step(S, '4 ONE EDIT _budgetSaveLine one blank month typed (monthly line)', { keys: { [BK]: ['budgets[1].monthlyOverrides[\'2025-10\']', 'budgets[1].monthlyOverrides.2025-10', 'budgets[1].updatedAt'] } }, async () => { await L(S, 'button[onclick*="_budgetOpenEditModal(' + PID + ',\'bSynL2\')"]').click(); await L(S, '[data-budget-mo="2025-10"]').fill('1500'); await L(S, 'button[onclick*="_budgetSaveLine"]').click(); });
  const mo = await page.evaluate((k) => DB.get(k).budgets[1].monthlyOverrides, BK);
  check(mo['2025-07'] === 1000 && mo['2025-08'] === 0 && mo['2025-10'] === 1500 && !('2025-11' in mo), '4 the stored 0 month stays 0, the new month is the number 1500, a blank month stays absent (' + JSON.stringify(mo) + ')');
  await step(S, '4 ONE EDIT _budgetSaveLine entry mode annual -> monthly (budgets[0])', { keys: { [BK]: ['budgets[0].entryMode', 'budgets[0].annualAmount', 'budgets[0].monthlyOverrides', 'budgets[0].updatedAt'] } }, async () => { await L(S, 'button[onclick*="_budgetOpenEditModal(' + PID + ',\'bSynL1\')"]').click(); await L(S, 'input[name="bm-mode"][value="monthly"]').click(); await L(S, '[data-budget-mo="2025-07"]').fill('9000'); await L(S, 'button[onclick*="_budgetSaveLine"]').click(); });
  await step(S, '4 ONE EDIT _budgetSaveLine entry mode monthly -> annual (back)', { keys: { [BK]: ['budgets[0].entryMode', 'budgets[0].annualAmount', 'budgets[0].monthlyOverrides', 'budgets[0].updatedAt'] } }, async () => { await L(S, 'button[onclick*="_budgetOpenEditModal(' + PID + ',\'bSynL1\')"]').click(); await L(S, 'input[name="bm-mode"][value="annual"]').click(); await L(S, '#bm-annual').fill('130000'); await L(S, 'button[onclick*="_budgetSaveLine"]').click(); });

  // add a new line through the form (a new id from the clock: move the fixed clock between saves)
  await page.clock.setFixedTime(new Date(NOW.getTime() + 60000));
  const idsBefore = await lineIds();
  await step(S, '4 ONE EDIT _budgetSaveLine new line (Add Budget Line)', { keys: { [BK]: ['budgets[2]'] } }, async () => {
    await L(S, 'button[onclick*="_budgetOpenAddModal"]').first().click();
    await L(S, '#bm-year').selectOption('2025');
    await L(S, '#bm-commodity').selectOption('propane');
    await L(S, '#bm-scope').selectOption(seed.BLDG.A1);
    await L(S, '#bm-annual').fill('5000');
    await L(S, '#bm-notes').fill(' new line ');
    await L(S, 'button[onclick*="_budgetSaveLine"]').click();
  });
  const added = await page.evaluate((k) => DB.get(k).budgets[2], BK);
  check(added && added.year === 2025 && added.commodity === 'propane' && added.scope === 'building' && added.buildingId === seed.BLDG.A1 && added.entryMode === 'annual' && added.annualAmount === 5000 && added.notes === 'new line' && added.label === 'FY 2025-26' && !idsBefore.includes(added.id), '4 the new line holds exactly what the form showed (' + JSON.stringify(added) + ')');
  // Copy from prior year: sets the form only (no write), then Save stores a new line
  await page.clock.setFixedTime(new Date(NOW.getTime() + 120000));
  await step(S, '3 NO-EDIT _budgetCopyFromPrior fills the form (annual line), no write', { none: true }, async () => {
    await L(S, 'button[onclick*="_budgetOpenAddModal"]').first().click();
    await L(S, '#bm-commodity').selectOption('electric');
    await L(S, '#bm-copy-adj').selectOption('5');
    await L(S, 'button[onclick*="_budgetCopyFromPrior"]').click();
    await page.waitForTimeout(200);
  });
  const copied = await page.evaluate(() => ({ annual: document.getElementById('bm-annual').value, year: document.getElementById('bm-year').value }));
  check(copied.annual === String(Math.round(130000 * 1.05)) && copied.year === '2026', '4 _budgetCopyFromPrior: the annual field is the prior line plus 5 percent (' + copied.annual + ', year ' + copied.year + ')');
  await step(S, '4 ONE EDIT _budgetSaveLine saves the copied line', { keys: { [BK]: ['budgets[3]'] } }, () => L(S, 'button[onclick*="_budgetSaveLine"]').click());
  const copiedLine = await page.evaluate((k) => DB.get(k).budgets[3], BK);
  check(copiedLine && copiedLine.year === 2026 && copiedLine.annualAmount === 136500 && copiedLine.label === 'FY 2026-27', '4 the copied line: FY 2026-27, 136500 (' + JSON.stringify(copiedLine && { y: copiedLine.year, a: copiedLine.annualAmount, l: copiedLine.label }) + ')');
  await step(S, '3 NO-EDIT _budgetCopyFromPrior (monthly prior line fills the month fields), cancel', { none: true }, async () => {
    await L(S, 'button[onclick*="_budgetOpenAddModal"]').first().click();
    await L(S, '#bm-commodity').selectOption('gas');
    await L(S, '#bm-scope').selectOption(seed.BLDG.A1);
    await L(S, 'button[onclick*="_budgetCopyFromPrior"]').click();
    await page.waitForTimeout(300);
  });
  const mcopy = await page.evaluate(() => ({ jul: (document.querySelector('[data-budget-mo="2026-07"]') || {}).value, sep: (document.querySelector('[data-budget-mo="2026-09"]') || {}).value, total: (document.getElementById('bm-annual-total') || {}).textContent }));
  check(mcopy.jul === '1030' && mcopy.sep === '1236', '4 _budgetCopyFromPrior monthly: July 1000 -> 1030 and September 1200 -> 1236 at +3 percent (' + JSON.stringify(mcopy) + ')');
  await L(S, '#budget-modal-overlay button:text-is("Cancel")').click();

  // FY start month: one path
  await step(S, '4 ONE EDIT _budgetUpdateFyStart (January)', { keys: { [BK]: ['fiscalYearStart'] } }, () => L(S, 'select[onchange*="_budgetUpdateFyStart"]').first().selectOption('01'));
  await step(S, '4 ONE EDIT _budgetUpdateFyStart (back to July)', { keys: { [BK]: ['fiscalYearStart'] } }, () => L(S, 'select[onchange*="_budgetUpdateFyStart"]').first().selectOption('07'));

  // 6. OUTPUT: the CSV of a line equals computeVariance and the screen table
  await L(S, 'select[onchange*="_budgetSelYear"]').first().selectOption('2025');
  await page.waitForTimeout(300);
  const dir = mkTmpDir('s6-csvx-');
  try {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), L(S, 'button[onclick*="_budgetExportCSV(' + PID + ',\'bSynL1\')"]').click()]);
    const f = path.join(dir, 'x.csv');
    await dl.saveAs(f);
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    check(dl.suggestedFilename() === 'budget-electric-FY2025-26.csv', '6 OUTPUT CSV file name ' + dl.suggestedFilename());
    const owner = await page.evaluate((pid) => { const bd = DB.get('en_budget_' + pid); const v = computeVariance(pid, bd.budgets[0], bd.fiscalYearStart); return v.rows.map((r) => ({ ym: r.ym, mo: new Date(r.ym + '-01T12:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' }), b: r.budget.toFixed(2), a: r.actual !== null ? r.actual.toFixed(2) : '', v: r.variance !== null ? r.variance.toFixed(2) : '', p: r.variancePct !== null ? r.variancePct.toFixed(1) + '%' : '', yb: r.ytdBudget !== null ? r.ytdBudget.toFixed(2) : '', ya: r.ytdActual !== null ? r.ytdActual.toFixed(2) : '', yv: r.ytdVariance !== null ? r.ytdVariance.toFixed(2) : '', actualFmt: r.actual !== null ? _fmtUSD(r.actual, '$0') : null, budgetFmt: _fmtUSD(r.budget, '$0') })); }, PID);
    check(lines[0] === 'Month,Budget,Actual,Variance,Variance%,YTD Budget,YTD Actual,YTD Variance' && lines.length === 13, '6 OUTPUT CSV header and 12 month rows (' + (lines.length - 1) + ')');
    check(owner.every((r, i) => lines[i + 1] === [r.mo, r.b, r.a, r.v, r.p, r.yb, r.ya, r.yv].join(',')), '6 OUTPUT CSV: every cell of the 12 rows equals computeVariance to the cent (first row: ' + lines[1] + ')');
    const screen = await page.evaluate(() => { const t = [...document.querySelectorAll('.card-title')].find((x) => x.innerText.indexOf('Electric Budget') === 0).closest('.card'); return [...t.querySelectorAll('tbody tr')].map((tr) => [...tr.cells].map((c) => c.innerText.trim())); });
    check(owner.every((r, i) => screen[i] && screen[i][1] === r.budgetFmt && (r.actualFmt ? screen[i][2] === r.actualFmt : /\(no bill\)|—/.test(screen[i][2]))), '6 OUTPUT screen table budget and actual cells equal the CSV rounded to dollars (' + screen.length + ' rows; first ' + JSON.stringify(screen[0]) + ')');
  } finally { rmTmp(dir); }

  // 7. UNDO SCOPE: delete cancelled, then accepted: only that line goes
  const beforeDel = await S.dump();
  const delId = (await lineIds())[3];
  page.once('dialog', (d) => d.dismiss());
  await step(S, '3 NO-EDIT _budgetDeleteLine cancelled in the confirm', { none: true }, async () => { await L(S, 'select[onchange*="_budgetSelYear"]').first().selectOption('2026'); await L(S, 'button[onclick*="_budgetDeleteLine(' + PID + ',\'' + delId + '\')"]').click(); });
  page.once('dialog', (d) => d.accept());
  await step(S, '7 UNDO _budgetDeleteLine (confirmed)', { keys: { [BK]: ['budgets[3]'] } }, () => L(S, 'button[onclick*="_budgetDeleteLine(' + PID + ',\'' + delId + '\')"]').click());
  const afterDel = await S.dump();
  const otherKeys = lib.diffDumps(beforeDel, afterDel).filter((d) => bare(d.key) !== BK);
  check(otherKeys.length === 0, '7 UNDO delete: every other key is byte-equal (' + otherKeys.map((d) => d.key).join(', ') + ')');
  const expectLines = beforeDel[BK].budgets.filter((b) => b.id !== delId);
  check(JSON.stringify(afterDel[BK].budgets) === JSON.stringify(expectLines) && afterDel[BK].budgets.length === 3, '7 UNDO delete: the three other lines are byte-equal, only the named line is gone (' + afterDel[BK].budgets.length + ' left)');

  // 5. RELOAD
  await S.reload();
  await openBudget(S, PID);
  const stored = await page.evaluate((k) => DB.get(k), BK);
  check(stored.budgets.length === 3 && stored.fiscalYearStart === '07' && stored.budgets[0].annualAmount === 130000 && stored.budgets[0].notes === 'Synth board note, edited', '5 RELOAD the budget lines and FY start are as edited');
  await L(S, 'select[onchange*="_budgetSelYear"]').first().selectOption('2025');
  const after = await page.evaluate((pid) => {
    const bd = DB.get('en_budget_' + pid);
    const line = bd.budgets[0];
    const v = computeVariance(pid, line, bd.fiscalYearStart);
    const title = [...document.querySelectorAll('.card-title')].find((t) => t.innerText.indexOf('Electric Budget') === 0);
    const boxes = {};
    title.closest('.card').querySelectorAll('div[style*="uppercase"]').forEach((l) => { const val = l.nextElementSibling; if (val) boxes[l.innerText.trim()] = val.innerText.trim(); });
    return { boxes, annual: _fmtUSD(v.annualBudget, '$0'), ytdBudget: _fmtUSD(v.ytdBudget, '$0') };
  }, PID);
  check(after.boxes['ANNUAL BUDGET'] === after.annual && after.boxes['YTD BUDGET'] === after.ytdBudget, '5 RELOAD the Budget card equals computeVariance (' + after.boxes['ANNUAL BUDGET'] + ', ' + after.boxes['YTD BUDGET'] + ')');
}

// ---------------------------------------------------------------- real-data pass (read-only, counts only)
async function realRun(srv) {
  console.log('[S6] real-data mode (read-only; counts only): ' + path.basename(REAL));
  const S = await lib.openApp('s6-real', REPO, srv.base);
  try {
    await S.page.addInitScript(() => { if (!localStorage.getItem('ch_user')) localStorage.setItem('ch_user', JSON.stringify({ name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false })); });
    await S.page.clock.setFixedTime(NOW);
    const data = JSON.parse(fs.readFileSync(REAL, 'utf8'));
    await S.restore(data);
    await S.takeWrites();
    const projs = await S.page.evaluate(() => DB.get('en_projects', []).map((p) => p.id));
    const counts = { projects: projs.length, estimateOpens: 0, withPricing: 0, tiersChecked: 0, budgetLines: 0, noEditSaves: 0, popovers: 0 };
    await S.snapshot('realStart');
    let pi = 0;
    for (const pid of projs) {
      pi++;
      const e = await S.open('real P' + pi + ' estimate', (id) => { openDetail(id); const r = projTabResolve('estimate'); sPTab(r.tab, null, 'estimate'); }, pid, { waitMs: 900 });
      counts.estimateOpens++;
      check(e.ok, 'real data P' + pi + ' 1 LOAD estimate (' + (e.ok ? 'ok' : lib.describe(e)) + ')');
      const info = await S.page.evaluate((id) => {
        const est = (typeof _pricingGetEstimateType === 'function') ? _pricingGetEstimateType(id) : null;
        let own = null;
        try { const d = _pricingComputeSummaryData(id, _pricingGetEstimate(id)); own = {}; Object.keys(d.tierTotals).forEach((t) => { const x = d.tierTotals[t]; own[t] = { p1: _pricingFmt(x.phase1), p2: _pricingFmt(x.phase2), grand: x.grand, method: x.method }; }); } catch (err) { own = { error: String(err.message) }; }
        const ft = (document.getElementById('pricing-footer-' + id) || {}).innerText || '';
        const m1 = /Phase 1 Hardware:\s*([^\s]+)/.exec(ft), m2 = /Phase 2 Programming:\s*([^\s]+)/.exec(ft);
        return { est, own, p1: m1 && m1[1], p2: m2 && m2[1], tier: (_pricingGetEstimate(id) || {}).tier };
      }, pid);
      if (info.est === 'retrofit' && info.p1) {
        counts.withPricing++;
        const o = info.own[info.tier || 'recommended'] || info.own.recommended;
        counts.tiersChecked++;
        check(!!o && !info.own.error && info.p1 === o.p1 && info.p2 === o.p2, 'real data P' + pi + ' 2 NUMBERS footer equals the owner (' + info.p1 + ' + ' + info.p2 + ')');
        const out = await S.page.evaluate(() => !!document.querySelector('button[onclick^="_pricingOpenSettingsPopover"]'));
        if (out) {
          await S.snapshot('pre' + pi);
          await S.takeWrites();
          await S.page.locator('button[onclick^="_pricingOpenSettingsPopover"]').first().click();
          await S.page.waitForTimeout(150);
          await S.page.mouse.click(5, 5);
          await S.page.waitForTimeout(250);
          const w = await S.takeWrites();
          await S.snapshot('post' + pi);
          const dd = await S.diffSnapshots('pre' + pi, 'post' + pi);
          counts.popovers++;
          check(dd.length === 0 && w.data.length === 0, 'real data P' + pi + ' 3 NO-EDIT settings popover opened and closed: nothing stored changed (' + dd.length + ' keys, ' + w.data.length + ' writes)');
        }
      }
      const b = await S.open('real P' + pi + ' budget', (id) => { openDetail(id); const r = projTabResolve('budget'); sPTab(r.tab, null, 'budget'); }, pid, { waitMs: 900 });
      check(b.ok, 'real data P' + pi + ' 1 LOAD budget (' + (b.ok ? 'ok' : lib.describe(b)) + ')');
      const lines = await S.page.evaluate((id) => ((DB.get('en_budget_' + id) || {}).budgets || []).map((x) => ({ id: x.id, year: x.year })), pid);
      for (const ln of lines) {
        counts.budgetLines++;
        const num = await S.page.evaluate(([id, lineId]) => {
          const bd = DB.get('en_budget_' + id);
          const line = bd.budgets.find((x) => x.id === lineId);
          const v = computeVariance(id, line, bd.fiscalYearStart);
          return { annual: _fmtUSD(v.annualBudget, '$0'), year: line.year };
        }, [pid, ln.id]);
        await S.page.evaluate(([id, y]) => { _budgetSelYear[id] = y; initBudgetTab(id); }, [pid, ln.year]);
        await S.page.waitForTimeout(200);
        const shown = await S.page.evaluate((lineId) => { const t = document.querySelector('[onclick*="_budgetOpenEditModal"][onclick*="' + lineId + '"]'); return !!t; }, ln.id);
        if (!shown) continue;
        await S.snapshot('bpre' + ln.id);
        await S.takeWrites();
        await S.page.locator('button[onclick*="_budgetOpenEditModal"][onclick*="' + ln.id + '"]').first().click();
        await S.page.locator('button[onclick*="_budgetSaveLine"]').first().click();
        await S.page.waitForTimeout(300);
        const w = await S.takeWrites();
        await S.snapshot('bpost' + ln.id);
        const dd = await S.diffSnapshots('bpre' + ln.id, 'bpost' + ln.id);
        counts.noEditSaves++;
        check(dd.length === 0, 'real data P' + pi + ' 3 NO-EDIT budget line saved with no edit: nothing stored changed (' + dd.map((x) => bare(x.key).replace(/\d{6,}/, '<id>') + ' ' + x.paths.slice(0, 2).join(';')).join(' | ') + ')');
      }
    }
    await S.page.waitForTimeout(1500);
    const late = await S.takeWrites();
    check(late.data.length === 0, 'real data: no data write after the passes settled (' + late.data.length + ')');
    check(S.loadErrors.length === 0, 'real data: no console or page error during the page load (' + S.loadErrors.length + ')');
    console.log('[S6] real data counts: ' + JSON.stringify(counts));
  } finally { await S.close(); }
}

async function syntheticRun(srv) {
  console.log('[S6] synthetic data (tools/section-seed.js plus the matrix, price list and budget lines of this file)');
  const S = await lib.openApp('s6-synth', REPO, srv.base);
  try {
    await S.page.addInitScript(() => { if (!localStorage.getItem('ch_user')) localStorage.setItem('ch_user', JSON.stringify({ name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false })); });
    S.page.setDefaultTimeout(6000);
    await S.page.clock.setFixedTime(NOW); // the fiscal year and the "months so far" of the Budget follow the date; the test fixes it
    // the SKUs the estimate asks for come from the app's own point map; the duct static pressure part is left out of the price list on purpose
    await S.restore(buildCostBackup(null));
    const skus = await S.page.evaluate(() => { const s = new Set(); Object.values(PRICE_POINT_MAP).forEach((e) => e.defaultSku && s.add(e.defaultSku)); return [...s]; });
    const backup = buildCostBackup(skus.filter((s) => s !== 'N1-ZPS-LR-EZ-NT-IN-A'));
    await S.restore(backup);
    if (PART.includes('a')) {
      await openEstimate(S, PID);
      await estimateRun(S);
    }
    if (PART.includes('b')) {
      await openBudget(S, PID);
      await budgetRun(S);
    }
    await S.page.waitForTimeout(500);
    const late = await S.takeWrites();
    check(late.data.length === 0, 'no data write after the last action settled (' + late.data.map((w) => w.k).join(', ') + ')');
    check(S.loadErrors.length === 0, 'no console or page error during the page loads (' + S.loadErrors.slice(0, 2).join(' | ') + ')');
    console.log('[S6] requests to other hosts aborted: ' + S.blockedRequests.length);
  } finally { await S.close(); }
}

(async () => {
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await syntheticRun(srv);
    if (REAL && !SYNTH_ONLY && PART.includes('b')) await realRun(srv);
  } catch (e) {
    failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
  }
  console.log('[S6' + PART + '] ' + passed + ' passed, ' + failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(failed ? 1 : 0);
})();
