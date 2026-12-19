// tools/test-proposal-labels-2026-12-18.js - labels and rows of the Service Proposal tables (2026-12-18, review of v478).
// Guards: (1) the word for the buildings follows the project: "Library" only when every building is a library, else "Building" (_a36BuildingNounsCap, one source: _a36BuildingNouns);
// (2) one measure = one row: the folded program of a root and the Audit type of the same measure with names that differ only by letter case are ONE row, counts added;
// (3) the sensor readings are no row labels: ONE row "Sensor check (labor only)" under Other work, the footnote names the checks that Program changes counts, every column adds up to the Total;
// (4) a row with a dash in every column does not print, also "Control point not in the BAS point list"; (5) the price check names the optional sensor replacement once.
// SYNTHETIC lines (the priced detail is stubbed); no client data. Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-labels-2026-12-18.js   (exit 0 = all pass)
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
(async () => {
  const ctx = await launchBrowser('proposal-labels');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _rptA36WorkByTypeTokens === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const res = await page.evaluate(() => {
      const real = { sd: window._rptA36ProposalSummaryData, est: window._pricingGetEstimate, det: window._rptA36OppDetail, list: window._a36OpportunityList, tcd: window._rptA36TierCostData };
      const tableText = (html) => new DOMParser().parseFromString('<table><tbody>' + html + '</tbody></table>', 'text/html');
      const make = (bNames) => {
        const opp = (n, lib, key, kind, issue, extra) => Object.assign({ n, lib, bName: lib, key, kind, issueShort: issue, affected: [], groupLabel: 'Building-wide', units: 1, effect: 'x' }, extra || {});
        const root = opp(1, bNames[0], 'ahu_sat_reset', 'seq', 'Supply Air Temperature Reset', { foldedKeys: ['ahu_dsp_reset'] });
        const dsp = opp(2, bNames[1], 'ahu_dsp_reset', 'seq', 'Duct Static Pressure Reset');
        const fault = opp(3, bNames[1], 'deficiency', 'deficiency', 'AHU-7 Area A: Zone Air Temperature sensor reads 0.0, a value outside the possible range.', { effect: 'Reported deficiency' });
        const oppList = [root, dsp, fault];
        const rootRow = { building: bNames[0], phase: 2, seqKey: 'ahu_sat_reset', qty: 5, item: 'Supply air temperature reset' };
        const foldedRow = { building: bNames[0], phase: 2, seqKey: 'ahu_dsp_reset', qty: 12, item: 'Duct static pressure reset' };
        const dspRow = { building: bNames[1], phase: 2, seqKey: 'ahu_dsp_reset', qty: 19, item: 'Duct static pressure reset' };
        const dspDev = { building: bNames[1], phase: 1, qty: 8, item: 'Duct static pressure sensor' };
        const checkRow = { building: bNames[1], phase: 2, isSensorCheck: true, qty: 2, item: 'Sensor check (labor only)', oppLabel: fault.issueShort };
        const ioRow = { building: bNames[0], phase: 1, ioOnly: true, qty: 3, item: 'Control point not in the BAS point list (programming only)' };
        const line = (o, rows) => ({ opp: o, item: o.lib + ': ' + o.issueShort, desc: '', qty: 1, devices: [], rows, progQty: 0, ioQty: 0, lineTotal: 100 });
        const lines = [line(root, [rootRow, foldedRow]), line(dsp, [dspRow, dspDev]), line(fault, [checkRow])];
        const included = [
          { item: 'Control point not in the BAS point list (programming only)', qty: 3, lineTotal: 0, rows: [ioRow] },
          { item: '2 control points not in the BAS point list', qty: 3, lineTotal: 0, rows: [ioRow] },
          { item: 'Wire the thing', qty: 3, lineTotal: 0, rows: [ioRow] },
        ];
        const detail = { recommended: { lines, included }, compliance: { lines: [], included: [] }, 'full-scope': { lines, included } };
        const allRows = [rootRow, foldedRow, dspRow, dspDev, checkRow, ioRow];
        window._a36OpportunityList = () => oppList;
        window._rptA36ProposalSummaryData = () => ({ perTier: { recommended: allRows, compliance: [], 'full-scope': allRows }, tierTotals: {}, optionalCo2: {}, optionalRepl: { qty: 2 }, notNow: [] });
        window._rptA36TierCostData = () => ({ tiers: [], roomCo2: null, optionalCo2: {} });
        window._pricingGetEstimate = () => null;
        window._rptA36OppDetail = (sd, est, key) => detail[key];
        const d = { project: { id: 900218, name: 'Synthetic' }, portfolio: { totalBuildings: 2 }, buildings: bNames.map((n) => ({ name: n })), _a36ShowSavings: false };
        const tokens = _rptA36WorkByTypeTokens(d);
        const text = (t) => (t ? new DOMParser().parseFromString('<div>' + t.head('', true) + '</div>', 'text/html').body.textContent : '');
        const typeToken = tokens.filter((t) => t.key === 'type')[0];
        const libToken = tokens.filter((t) => t.key === 'library')[0];
        const rowsOf = (t) => t.rowsHtml.map((h) => Array.from(tableText(h).querySelectorAll('td')).map((c) => c.textContent));
        return {
          noun: _a36BuildingNounsCap(d),
          typeRows: rowsOf(typeToken),
          libHead: text(libToken),
          libHeaders: libToken.headers,
          libGroups: libToken.groups.map((g) => g.text),
          noteText: tokens.filter((t) => t.key === 'typeNote').map((t) => t.html.replace(/<[^>]*>/g, '')).join(' '),
          typeHtml: typeToken.rowsHtml.join(''),
        };
      };
      try {
        return { school: make(['Alpha Elementary School', 'Beta High School']), library: make(['Alpha Library', 'Beta Library']), mixed: make(['Alpha Library', 'Beta High School']) };
      } finally {
        window._rptA36ProposalSummaryData = real.sd;
        window._pricingGetEstimate = real.est;
        window._rptA36OppDetail = real.det;
        window._a36OpportunityList = real.list;
        window._rptA36TierCostData = real.tcd;
      }
    });
    // 1. the building word follows the project
    ok(res.school.noun.one === 'Building' && res.school.noun.many === 'Buildings', '1: school buildings: Building / Buildings');
    ok(res.library.noun.one === 'Library' && res.library.noun.many === 'Libraries', '1: all library buildings: Library / Libraries');
    ok(res.mixed.noun.one === 'Building', '1: one building that is no library: Building');
    ok(res.school.libHead === 'Work by Building' && res.school.libHeaders[0] === 'Building' && res.school.libGroups[0] === 'Building', '1: school: Work by Building, column Building: ' + res.school.libHead + ' / ' + res.school.libHeaders[0]);
    ok(res.library.libHead === 'Work by Library' && res.library.libHeaders[0] === 'Library' && res.library.libGroups[0] === 'Library', '1: libraries: Work by Library, column Library (the sent proposal wording)');
    // 2. one measure = one row
    const labels = (r) => r.typeRows.map((row) => row[0]);
    const dspRows = (r) => labels(r).filter((l) => /^duct static pressure reset$/i.test(l));
    ok(dspRows(res.school).length === 1 && dspRows(res.school)[0] === 'Duct Static Pressure Reset', '2: one Duct Static Pressure Reset row with the Audit name: ' + JSON.stringify(dspRows(res.school)));
    const dspCells = res.school.typeRows.filter((row) => /^duct static pressure reset$/i.test(row[0]))[0] || [];
    // Cells: label, Compliance (devices, sequences), Recommended (devices, sequences, program changes), Full Scope (the same). Recommended: devices 8, sequences 12 + 19 = 31; Full Scope the same
    ok(dspCells[3] === '8' && dspCells[4] === '31' && dspCells[6] === '8' && dspCells[7] === '31', '2: the counts of both sources are added (8 devices, 12 + 19 = 31 sequences): ' + JSON.stringify(dspCells));
    ok(new Set(labels(res.school).map((l) => l.toLowerCase())).size === labels(res.school).length, '2: no two rows differ only by letter case: ' + JSON.stringify(labels(res.school)));
    // 3. sensor check
    ok(!labels(res.school).some((l) => /sensor reads|outside the possible/i.test(l)), '3: no sensor reading is a row label: ' + JSON.stringify(labels(res.school)));
    const checkRows = res.school.typeRows.filter((row) => row[0] === 'Sensor check (labor only)');
    ok(checkRows.length === 1, '3: exactly one Sensor check (labor only) row');
    ok(labels(res.school).indexOf('Other work') >= 0 && labels(res.school).indexOf('Other work') < labels(res.school).indexOf('Sensor check (labor only)'), '3: the check row is under Other work');
    ok(checkRows[0] && checkRows[0][5] === '2' && checkRows[0][8] === '2', '3: the check row counts the 2 checks in Program changes: ' + JSON.stringify(checkRows[0]));
    ok(/sensor checks \(labor only\)/.test(res.school.noteText), '3: the footnote names the sensor checks that the Program changes column counts: ' + res.school.noteText);
    // 4. no empty row
    ok(!labels(res.school).some((l) => /control point/i.test(l)) && !labels(res.school).some((l) => /wire the thing/i.test(l)), '4: no row with a dash in every column (control point not in the BAS point list, an item with no count)');
    ok(res.school.typeRows.every((row) => row.slice(1).some((c) => c !== '—' && c !== '') || row.length === 1), '4: no printed row has a dash in every column');
    // 5. the price check names optional once
    const label5 = await page.evaluate(() => {
      const real = { sd: window._pricingComputeSummaryData, est: window._pricingGetEstimate };
      try {
        window._pricingGetEstimate = () => null;
        window._pricingComputeSummaryData = () => ({
          tierTotals: { compliance: { pendingRows: [] }, recommended: { pendingRows: [] }, 'full-scope': { pendingRows: [] } },
          optional: {},
          optionalSensorReplacement: { totals: { pendingRows: [{ id: 'opt_sensrep_x', item: 'Sensor replacement, if the check finds it failed (optional)', building: 'Alpha School', equipment: '1 sensor: reads 0' }] } },
        });
        const items = _pricingUnpricedItems(1);
        const box = document.createElement('div');
        box.innerHTML = '<div id="a36PriceCheckBox"></div><button id="a36GenerateBtn"></button>';
        document.body.appendChild(box);
        a36PriceCheckItems = () => items;
        a36PriceCheckFill(1);
        const line = document.getElementById('a36PriceCheckList').textContent;
        const disabled = document.getElementById('a36GenerateBtn').disabled;
        box.remove();
        return { line, disabled };
      } finally {
        window._pricingComputeSummaryData = real.sd;
        window._pricingGetEstimate = real.est;
      }
    });
    ok((label5.line.match(/optional/gi) || []).length === 1, '5: "optional" is printed once in the price-check line: ' + label5.line);
    ok(label5.disabled === true, '5: an unpriced optional line still turns Generate off');
    ok(errs.length === 0, 'no page errors: ' + errs.slice(0, 2).join(' | '));
  } catch (e) {
    console.log('FAIL exception: ' + (e && e.stack ? e.stack : e));
    fails++;
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
