// tools/test-section-utility-view-export.js: SECTION TEST S17 (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S17).
// Utility Data views and exports: navigation, meter tabs, Bills table settings (saveBillsTableSettings), Export modal (_doExport: every scope,
// field and format choice), regression CSV (exportRegrCSV), all-buildings and all-meters CSV (Data menu), weather modal (wddHandleFile,
// wddApplyParsed), audit log (openAuditLogModal, clearAuditLog).
// Real UI in headless Chromium, synthetic data (tools/section-seed.js + tools/section-s3-common.js buildBackup). The weather network is blocked.
// Checks (map 12.1): 1 LOAD, 2 NUMBERS, 3 NO-EDIT (a view or an export writes no client data), 4 ONE EDIT (the settings and the weather upload
// change only their own key), 5 RELOAD, 6 OUTPUTS: every file is read back and compared with the table on screen and with the owner:
//   bill export: stored bill (U2 resolveGasUsageTherms, U3 kwh field), table cells; regression CSV: table rows, getNormRows rows and the
//   regression of the page; meters CSV: _companyHubMeterUuid (also checked against node crypto uuid5), isBaselineExcluded. 7 UNDO: n/a.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-utility-view-export.js
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('./section-s3-common.js');
const { lib, seed, sleep, clone, UTIL, AUDIT, bare, pick, makeChecker, M } = C;

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = makeChecker();
const PID = seed.IDS.A;
const ANNEX = 'Synth Annex, "East"'; // a comma and a quote: the CSV escape must hold
const HEADS = (S) => S.page.evaluate(() => [...document.querySelectorAll('#billsHdrTbl th')].map((t) => t.innerText.split('\n')[0].replace(/\s+/g, ' ').trim().toUpperCase()));

function backup() {
  const b = C.buildBackup();
  const bl = pick(b, UTIL).buildings;
  bl.find((x) => x.id === seed.BLDG.A2).name = ANNEX;
  Object.assign(bl.find((x) => x.id === seed.BLDG.A1), { addr: '1 TEST ST', city: 'TEST CITY', state: 'ks', zip: '66000' }); // the export title-cases and composes these
  bl.find((x) => x.id === seed.BLDG.A1).meters.find((m) => m.id === M.elec).bills[3]._userCorrected = { kwh: { original: 100, at: '2026-01-01T00:00:00.000Z' } }; // a debug field with an object value
  const t = (d) => new Date(Date.UTC(2026, 10, 20 - d, 15, 30)).toISOString();
  b[AUDIT] = [ // newest first, as logUtilityAudit stores them
    { ts: t(0), action: 'correction', changedBy: 'person@example.com', projId: PID, projName: '<i id="xss1">Syn</i> & Co', bldgId: seed.BLDG.A1, bldgName: 'Synth Hall', meterId: M.elec, meterLabel: 'Elec <b>1</b>', period: '2025-03-01', source: 'manual', changes: [{ field: 'kwh', from: '100', to: '200' }], note: '' },
    { ts: t(1), action: 'edit', projId: PID, projName: 'SYNTH Contracted', bldgId: seed.BLDG.A1, bldgName: 'Synth Hall', meterId: M.gas, meterLabel: 'Gas 1', period: '2025-04-01', source: 'manual', changes: [{ field: 'totalCost', from: '1', to: '2' }], note: '' },
    { ts: t(2), action: 'extract', projId: PID, projName: 'SYNTH Contracted', bldgId: seed.BLDG.A1, bldgName: 'Synth Hall', meterId: M.gas, meterLabel: 'Gas 1', period: '2025-05-01', source: 'pdf', changes: null, note: 'x'.repeat(130) },
    { ts: t(3), action: 'delete', projId: PID, projName: 'SYNTH Contracted', bldgId: seed.BLDG.A1, bldgName: 'Synth Hall', meterId: M.water, meterLabel: 'Water 1', period: '2025-06-01', source: 'manual', changes: null, note: 'Deleted "bill"' },
  ];
  return b;
}
// RFC 4180 reader for the files (a quote, a comma and a line break inside a quoted field)
function parseCsv(text) {
  const rows = []; let row = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\r' || c === '\n') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
const num = (s) => Number(String(s).replace(/[●★$,\s]/g, ''));
const iso2us = (d) => d.slice(5, 7) + '/' + d.slice(8, 10) + '/' + d.slice(0, 4);
const uuid5 = (name, nsBytes) => { const h = crypto.createHash('sha1').update(Buffer.concat([nsBytes, Buffer.from(String(name))])).digest().slice(0, 16); h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80; const x = h.toString('hex'); return [x.slice(0, 8), x.slice(8, 12), x.slice(12, 16), x.slice(16, 20), x.slice(20)].join('-'); };
const UUID_NS = uuid5('companyhub:meter', Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex'));

// Download collector: every file the page offers while fn runs.
async function downloads(S, fn, want) {
  const got = [];
  const on = async (d) => { const p = await d.path(); got.push({ name: d.suggestedFilename(), text: fs.readFileSync(p, 'utf8') }); };
  S.page.on('download', on);
  await fn();
  for (let i = 0; i < 40 && got.length < want; i++) await sleep(150);
  await sleep(250);
  S.page.off('download', on);
  return got;
}
const toast = (S) => S.page.evaluate(() => (document.getElementById('toastMsg') || {}).textContent || '');
async function openExport(S, hint, id) {
  await S.page.evaluate((a) => openExportModal(a.h, a.id), { h: hint, id });
  await S.page.waitForSelector('#exportDataModal.open', { timeout: 8000 });
  await sleep(150);
}
const checkedMeters = (S) => S.page.evaluate(() => [...document.querySelectorAll('#exportScopeTree .st-cb[data-kind="meter"]:checked')].map((c) => c.getAttribute('data-id')).sort());
const fieldCount = (S) => S.page.evaluate(() => document.getElementById('exportFieldsCount').textContent);
const setFmt = (S, json, csv) => S.page.evaluate((a) => { document.getElementById('exportFmtJson').checked = a.json; document.getElementById('exportFmtCsv').checked = a.csv; }, { json, csv });
const doExport = (S) => S.page.locator('#exportDoBtn').click();
// Runs in the page: Bills table cells of every shown row by bill start, with the owner values.
function tableInPage(mid) {
  const heads = [...document.querySelectorAll('#billsHdrTbl th')].map((t) => t.innerText.replace(/\s+/g, ' ').trim().toUpperCase());
  const col = (re) => heads.findIndex((h) => re.test(h));
  const ci = { start: col(/^START$/), end: col(/^END$/), total: col(/^TOTAL CURRENT CHARGES/), use: col(/^(KWH CONSUMED|GAS USAGE|GALLONS DELIVERED|WATER USAGE)/) };
  const m = getUDBldg(udSelProjId, udSelBldgId).meters.find((x) => x.id === mid);
  const out = {};
  document.querySelectorAll('#billsBodyTbl tr[data-bill-start]').forEach((tr) => {
    const c = [...tr.children].map((x) => x.innerText.replace(/\s+/g, ' ').trim());
    const bill = m.bills.find((b) => b.start === tr.dataset.billStart);
    out[bill.id] = { start: c[ci.start], end: c[ci.end], total: c[ci.total], use: c[ci.use], u2: m.commodity === 'Gas' ? resolveGasUsageTherms(bill) : null };
  });
  return { rows: out, ci };
}

(async () => {
  const srv = await lib.startServer(REPO);
  let S;
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    S = await lib.openApp('s17', REPO, srv.base);
    await S.restore(backup());
    await C.enter(S);
    const derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    const E = C.CASES[0], G = C.CASES[1], CCF = C.CASES[2], MCF = C.CASES[3], P = C.CASES[4], W = C.CASES[5];
    const base = await S.dump();
    const stored = (d) => C.keyed(pick(d, UTIL));
    const storedBills = (d, c) => Object.values(stored(d)[c.bldg].meters[c.mid].bills);
    check(S.loadErrors.length === 0, '1 LOAD: no console or page error at load (' + S.loadErrors.join(' | ') + ')');

    // ================ NAVIGATION and METER TABS (read only: no client data write)
    console.log('[S17] navigation and meter tabs');
    await S.page.evaluate(() => sv('utility', document.querySelector('.s-item[onclick*="\'utility\'"]')));
    const rec = await S.open('select project, building, meter', (a) => { udSelectProj(a.p); udSelectBldg(a.b); udSelectMeter(a.m); }, { p: PID, b: E.bldg, m: E.mid }, { waitMs: 500 });
    check(rec.ok, 'navigation: project, building and meter select without error or data write ' + (rec.ok ? '' : lib.describe(rec)));
    const sel = await S.page.evaluate(() => ({ p: String(udSelProjId), b: udSelBldgId, m: udActiveMid, tab: udActiveTab, pills: [...document.querySelectorAll('.ma-meter-pills > *')].length }));
    check(sel.p === String(PID) && sel.b === E.bldg && sel.m === E.mid && sel.tab === 'bills', 'navigation: selection is the one asked ' + JSON.stringify(sel));
    for (const tab of ['norm', 'baseline', 'stats', 'perf', 'pipeline', 'bills']) {
      const r = await S.open('tab ' + tab, (t) => maSetTab(t), tab, { waitMs: 700 });
      check(r.ok, 'tab ' + tab + ': opens with no error, no data write, no visible error text' + (r.ok ? '' : ' ' + lib.describe(r)));
    }
    for (const c of [G, P, W, E]) { // meter pills: each pill shows its own meter's bills
      await S.page.evaluate((a) => { udSelectBldg(a.b); udSelectMeter(a.m); }, { b: c.bldg, m: c.mid });
      await sleep(400);
      const n = await S.page.evaluate((mid) => ({ rows: document.querySelectorAll('#billsBodyTbl tr[data-bill-start]').length, bills: getUDBldg(udSelProjId, udSelBldgId).meters.find((m) => m.id === mid).bills.length, active: udActiveMid }), c.mid);
      check(n.active === c.mid && n.rows === n.bills && n.bills === storedBills(base, c).length, 'meter tab ' + c.name + ': ' + n.rows + ' table rows = ' + n.bills + ' bills of the owner = ' + storedBills(base, c).length + ' stored');
    }

    // ================ EXPORT MODAL: scopes, numbers (check 6, every commodity)
    console.log('[S17] Export modal');
    await S.takeWrites();
    for (const c of C.CASES) {
      await S.page.evaluate(() => closeExportModal());
      await C.gotoMeter(S, PID, c.bldg, c.mid);
      const tbl = await S.page.evaluate(tableInPage, c.mid);
      if (c.kind === 'Gas') { // the rate cell is getStoredRate(bill, 'gas') = gas charge / therms: the header must say $/Therm, never the usage unit
        const gh = (await HEADS(S)).filter((h) => /^TOTAL \$\/(THERM|CCF|MCF|MMBTU)/.test(h));
        const rt = await S.page.evaluate((mid) => { const b = getUDBldg(udSelProjId, udSelBldgId).meters.find((x) => x.id === mid).bills[0]; return { row: [...document.querySelectorAll('#billsBodyTbl tr[data-bill-start="' + b.start + '"]')].filter((t) => t.offsetParent !== null).map((t) => t.innerText.replace(/\s+/g, ' '))[0] || '', rate: getStoredRate(b, 'gas') }; }, c.mid);
        check(gh.length === 1 && gh[0].startsWith('TOTAL $/THERM RATE') && rt.row.includes('$' + rt.rate.toFixed(5)), c.name + ': gas rate header "' + gh.join('|') + '" = the unit of the cell value ($' + rt.rate.toFixed(5) + ' per therm, getStoredRate)');
      }
      await S.page.locator('button[onclick^="openExportModal(\'meter\'"] >> visible=true').first().click();
      await S.page.waitForSelector('#exportDataModal.open');
      const only = await checkedMeters(S);
      check(only.length === 1 && only[0] === c.mid, c.name + ': the meter Export button pre-checks only its meter ' + JSON.stringify(only));
      const sb = storedBills(base, c);
      check((await fieldCount(S)).startsWith(sb.length + ' bills'), c.name + ': the modal counts ' + sb.length + ' bills: "' + (await fieldCount(S)) + '"');
      await setFmt(S, true, true);
      const files = await downloads(S, () => doExport(S), 2);
      const js = files.find((f) => /\.json$/.test(f.name)), cs = files.find((f) => /\.csv$/.test(f.name));
      check(!!js && !!cs && js.name.replace(/\.json$/, '') === cs.name.replace(/\.csv$/, ''), c.name + ': JSON and CSV files with one base name: ' + files.map((f) => f.name).join(', '));
      if (!js || !cs) continue;
      const J = JSON.parse(js.text), rows = parseCsv(cs.text);
      const head = rows[0], data = rows.slice(1);
      check(J.rowCount === sb.length && J.rows.length === sb.length && data.length === sb.length, c.name + ': rowCount ' + J.rowCount + ', JSON rows ' + J.rows.length + ', CSV rows ' + data.length + ' = stored bills ' + sb.length);
      check(JSON.stringify(head) === JSON.stringify(J.fields), c.name + ': CSV header = JSON fields (' + head.length + ' fields)');
      let bad = [];
      J.rows.forEach((r, i) => {
        const b = sb.find((x) => x.id === r.id);
        if (!b) return bad.push('row ' + i + ' has no stored bill ' + r.id);
        head.forEach((f, k) => {
          if (['projectName', 'projectId', 'buildingName', 'buildingId', 'meterName', 'meterId', 'meterAccount', 'meterNumber', 'meterCommodity'].includes(f)) return;
          const want = Object.prototype.hasOwnProperty.call(b, f) ? b[f] : null;
          if (JSON.stringify(r[f]) !== JSON.stringify(want)) bad.push(r.id + '.' + f + ' json ' + JSON.stringify(r[f]) + ' stored ' + JSON.stringify(want));
          const cell = data[i][k], wantCsv = want == null ? '' : typeof want === 'object' ? JSON.stringify(want) : String(want);
          if (cell !== wantCsv) bad.push(r.id + '.' + f + ' csv ' + cell + ' stored ' + wantCsv);
        });
      });
      check(bad.length === 0, c.name + ': every JSON and CSV field equals the stored bill ' + C.fmtList(bad));
      const meta = J.rows[0] || {};
      check(meta.meterId === c.mid && meta.projectId === PID && meta.buildingId === c.bldg && meta.buildingName === (c.bldg === seed.BLDG.A2 ? ANNEX : 'Synth Hall') && meta.meterCommodity === ['Electric', 'Gas', 'Gas', 'Gas', 'Propane', 'Water'][C.CASES.indexOf(c)], c.name + ': meta fields name the meter, building and project ' + JSON.stringify(meta).slice(0, 160));
      // 6: file numbers equal the table on screen and the owner
      const mism = [];
      J.rows.forEach((r) => {
        const t = tbl.rows[r.id];
        if (!t) return mism.push(r.id + ' not in table');
        if (t.start !== iso2us(r.start) || t.end !== iso2us(r.end)) mism.push(r.id + ' dates file ' + r.start + '/' + r.end + ' table ' + t.start + '/' + t.end);
        if (Math.abs(num(t.total) - Number(r.totalCost)) > 0.005) mism.push(r.id + ' total file ' + r.totalCost + ' table ' + t.total);
        const useFile = { Electric: r.kwh, Gas: c === CCF ? r.naturalGasCCF : r.therms, Propane: r.gallonsDelivered, Water: r.waterUsage }[c.kind];
        if (Math.abs(num(t.use) - Number(useFile)) > 0.051) mism.push(r.id + ' usage file ' + useFile + ' table ' + t.use);
        if (c.kind === 'Gas' && Math.abs(Number(r.therms) - t.u2) > 0.0005) mism.push(r.id + ' therms file ' + r.therms + ' owner U2 ' + t.u2);
      });
      check(mism.length === 0, c.name + ': file dates, total and usage = table cells; gas therms = U2 resolveGasUsageTherms. ' + C.fmtList(mism));
    }
    check((await S.takeWrites()).data.length === 0, 'exports write no client data');

    // ---- scopes and field choices
    const allStored = Object.keys(base).filter((k) => /^en_utility_cust_/.test(bare(k))).flatMap((k) => Object.values(C.keyed(base[k])));
    const eAll = allStored.flatMap((b) => Object.values(b.meters)).filter((m) => m.bills && Object.keys(m.bills).length);
    const inBldg = (bid) => Object.keys(stored(base)[bid].meters).sort();
    await openExport(S, 'building');
    let ids = await checkedMeters(S);
    check(JSON.stringify(ids) === JSON.stringify(inBldg(seed.BLDG.A2)) || JSON.stringify(ids) === JSON.stringify(inBldg(seed.BLDG.A1)), 'scope: building hint pre-checks exactly the meters of the open building: ' + ids.join(','));
    await openExport(S, 'building', PID);
    ids = await checkedMeters(S);
    check(JSON.stringify(ids) === JSON.stringify(inBldg(seed.BLDG.A1).concat(inBldg(seed.BLDG.A2)).sort()), 'scope: project hint pre-checks every meter of the project (' + ids.length + ' meters of 2 buildings)');
    await S.page.evaluate(() => _exportScopeSelectAll());
    check((await checkedMeters(S)).length === eAll.length, 'scope: Select all checks all ' + eAll.length + ' meters with bills (both customers)');
    const total = eAll.reduce((n, m) => n + Object.keys(m.bills).length, 0);
    check((await fieldCount(S)).startsWith(total + ' bills'), 'scope: all meters = ' + total + ' bills: "' + (await fieldCount(S)) + '"');
    await S.page.evaluate(() => _exportScopeSelectNone());
    await doExport(S);
    check(/Select at least one meter/.test(await toast(S)), 'scope none + Download: toast "Select at least one meter" (' + (await toast(S)) + ')');
    await S.page.evaluate(() => { _exportScopeSelectAll(); document.getElementById('exportFmtJson').checked = false; document.getElementById('exportFmtCsv').checked = false; });
    await doExport(S);
    check(/Pick at least one format/.test(await toast(S)), 'no format + Download: toast "Pick at least one format" (' + (await toast(S)) + ')');
    await setFmt(S, true, false);
    await S.page.evaluate(() => _exportFieldsSelectNone());
    await doExport(S);
    check(/Select at least one field/.test(await toast(S)), 'no field + Download: toast "Select at least one field" (' + (await toast(S)) + ')');
    // all projects, CSV only, debug flags off
    await S.page.evaluate(() => { _exportFieldsSelectAll(); _exportFieldsExcludeDebug(); });
    const dbg = await S.page.evaluate(() => [...document.querySelectorAll('#exportFieldsList input')].filter((c) => c.getAttribute('data-field').charAt(0) === '_').map((c) => c.checked));
    check(dbg.length > 0 && dbg.every((x) => !x), 'Exclude debug flags unchecks the ' + dbg.length + ' fields that start with "_" and keeps the others');
    await setFmt(S, false, true);
    let files = await downloads(S, () => doExport(S), 1);
    check(files.length === 1 && /\.csv$/.test(files[0].name) && /^utility-data-export_\d{4}-\d{2}-\d{2}\.csv$/.test(files[0].name), 'all projects, CSV only: one file "' + (files[0] || {}).name + '"');
    let rows = parseCsv(files[0].text);
    check(rows.length - 1 === total && !rows[0].some((h) => h.charAt(0) === '_'), 'all projects CSV: ' + (rows.length - 1) + ' rows = ' + total + ' bills; no debug field in the header');
    const idCol = rows[0].indexOf('id');
    const storedIds = eAll.flatMap((m) => Object.keys(m.bills)).sort();
    check(JSON.stringify(rows.slice(1).map((r) => r[idCol]).sort()) === JSON.stringify(storedIds), 'all projects CSV: the bill ids are the stored bill ids');
    // JSON only, two fields, one building
    await openExport(S, 'meter', G.mid);
    await S.page.evaluate(() => { _exportFieldsSelectNone(); document.querySelectorAll('#exportFieldsList input[data-field="start"], #exportFieldsList input[data-field="therms"]').forEach((c) => (c.checked = true)); });
    await setFmt(S, true, false);
    files = await downloads(S, () => doExport(S), 1);
    const J2 = JSON.parse(files[0].text);
    check(JSON.stringify(J2.fields) === '["start","therms"]' && J2.rows.every((r) => Object.keys(r).length === 2), 'two fields chosen: the JSON holds only start and therms (' + JSON.stringify(J2.fields) + ')');
    check(/^companyhub|Synth|SYNTH/i.test(files[0].name) && /\.json$/.test(files[0].name), 'single meter file name carries project and meter: ' + files[0].name);
    check(!(await S.page.evaluate(() => document.getElementById('exportDataModal').classList.contains('open'))) && /Exported \d+ bills?/.test(await toast(S)), 'the modal closes and the toast says "' + (await toast(S)) + '"');
    await S.page.evaluate(() => { openExportModal('building'); closeExportModal(); });

    // ================ REGRESSION CSV (check 6: CSV = table on screen = getNormRows + regression of the page)
    console.log('[S17] regression CSV');
    for (const c of [G, E]) {
      await C.gotoMeter(S, PID, c.bldg, c.mid);
      await S.page.evaluate(() => { maSetTab('norm'); if (!_regressionPanelVis) toggleRegressionPanel(); });
      await S.page.waitForSelector('#regrDebugTable_' + c.mid, { state: 'attached', timeout: 8000 });
      const tbl = await S.page.evaluate((mid) => {
        const rows = [...document.querySelectorAll('#regrDebugTable_' + mid + ' tbody tr')].filter((tr) => !/excluded/.test(tr.innerText)).map((tr) => [...tr.children].map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
        const foot = [...document.querySelectorAll('#regrDebugTable_' + mid + ' tfoot td')].map((x) => x.innerText.trim());
        const b = getUDBldg(udSelProjId, udSelBldgId), m = b.meters.find((x) => x.id === mid);
        const bills = m.bills.slice().sort((a, z) => _parseISO(a.start) - _parseISO(z.start));
        const own = getNormRows(m, bills, m.inclusive !== false, getWeatherForBuilding().byYm, udSelProjId);
        const isE = m.commodity === 'Electric';
        const pts = own.filter((r) => !r.partial && (isE ? r.cdd != null : r.hdd != null) && r.normDays > 0);
        const basis = getProjectNormBasis(udSelProjId);
        const rr = isE ? m._reg && m._reg.cdd : m._reg && m._reg.hdd;
        return { rows, foot, owner: pts.map((r) => ({ label: r.label, days: basis === 'calendar' ? r.normDays : r.days, usage: r.usage, dd: isE ? r.cdd : r.hdd })), reg: rr ? { raw: rr.interceptRaw, bias: rr.bias, adj: rr.intercept, slope: rr.slope } : null, unit: getMeterDisplayUnit(m) };
      }, c.mid);
      const [f] = await downloads(S, () => S.page.locator('button[onclick^="exportRegrCSV"] >> visible=true').first().click(), 1);
      check(!!f && /_regression_data\.csv$/.test(f.name), c.name + ': regression CSV file "' + (f || {}).name + '"');
      const r = parseCsv(f.text), data = r.slice(1, -1), tot = r[r.length - 1];
      check(r[0].length === 12 && r[0][2] === tbl.unit && tot[0] === 'TOTALS', c.name + ': header has 12 columns, usage column is "' + r[0][2] + '" (owner unit ' + tbl.unit + '), last row TOTALS');
      check(data.length === tbl.rows.length && data.length === tbl.owner.length && data.length > 3, c.name + ': CSV rows ' + data.length + ' = table rows ' + tbl.rows.length + ' = getNormRows points ' + tbl.owner.length);
      const bad = [];
      data.forEach((d, i) => {
        const t = tbl.rows[i], o = tbl.owner[i];
        if (!t || !o) return;
        if (d[0] !== t[0] || d[0] !== o.label) bad.push('label ' + d[0] + '/' + t[0] + '/' + o.label);
        if (Number(d[1]) !== o.days || parseFloat(t[1]) !== o.days) bad.push(d[0] + ' days csv ' + d[1] + ' table ' + t[1] + ' owner ' + o.days);
        if (Math.abs(Number(d[2]) - o.usage) > 0.005 || Math.abs(num(t[2]) - Number(d[2])) > 0.0051) bad.push(d[0] + ' usage csv ' + d[2] + ' table ' + t[2] + ' owner ' + o.usage);
        if (Math.abs(Number(d[3]) - o.dd) > 0.005 || Math.abs(num(t[3]) - Number(d[3])) > 0.051) bad.push(d[0] + ' dd csv ' + d[3] + ' table ' + t[3] + ' owner ' + o.dd);
        if (Math.abs(Number(d[4]) - o.usage / o.days) > 5e-7 || Math.abs(num(t[4]) - Number(d[4])) > 0.00006) bad.push(d[0] + ' use/day csv ' + d[4] + ' table ' + t[4]);
        if (Math.abs(Number(d[7]) - num(t[7])) > 0.051) bad.push(d[0] + ' fit adj csv ' + d[7] + ' table ' + t[7]);
        if (Math.abs(Number(d[6]) - num(t[6])) > 0.051) bad.push(d[0] + ' fit raw csv ' + d[6] + ' table ' + t[6]);
      });
      check(bad.length === 0, c.name + ': every CSV month equals the table row and the getNormRows row. ' + C.fmtList(bad));
      const sumUse = tbl.owner.reduce((s, x) => s + x.usage, 0), sumDays = tbl.owner.reduce((s, x) => s + x.days, 0);
      check(Number(tot[1]) === sumDays && Math.abs(Number(tot[2]) - sumUse) < 0.006 && Math.abs(num(tbl.foot[2]) - sumUse) < 0.0051, c.name + ': TOTALS days ' + tot[1] + ' usage ' + tot[2] + ' = owner sums ' + sumDays + ' / ' + sumUse.toFixed(2) + ' = table footer ' + tbl.foot[1] + ' / ' + tbl.foot[2]);
      const d0 = data[0];
      check(!!tbl.reg && Math.abs(Number(d0[8]) - tbl.reg.raw) < 5e-7 && Math.abs(Number(d0[9]) - tbl.reg.bias) < 5e-7 && Math.abs(Number(d0[10]) - tbl.reg.adj) < 5e-7 && Math.abs(Number(d0[11]) - tbl.reg.slope) < 5e-7, c.name + ': coefficients in the CSV = the regression of the page ' + JSON.stringify(tbl.reg) + ' vs ' + d0.slice(8).join('/'));
    }

    // ================ ALL-BUILDINGS and ALL-METERS CSV (Data menu)
    console.log('[S17] all-buildings and all-meters CSV');
    const menu = async (label) => {
      await S.page.locator('#siteDataBtn').first().click();
      const item = S.page.locator('#siteDataMenu >> text=' + label).first();
      const [f] = await downloads(S, () => item.click(), 1);
      return f;
    };
    let f = await menu('Export Buildings (CSV)');
    rows = parseCsv(f.text);
    const exp = await S.page.evaluate(() => {
      const o = [];
      (sget('en_projects', []) || []).forEach((p) => (getUDBldgs(p.id) || []).forEach((b) => { if (b._unmatchedSentinel !== true) o.push({ p: p.name, name: b.name, sqft: b.sqft == null ? '' : String(b.sqft), type: b.type || '' }); }));
      return o;
    });
    check(f.name === 'companyhub-buildings-export.csv' && rows[0].join('|') === 'Project|Project Type|Building Name|Address|Square Footage|Building Type', 'buildings CSV: name and header (' + f.name + ')');
    check(rows.length - 1 === exp.length && exp.length === 3, 'buildings CSV: ' + (rows.length - 1) + ' rows = ' + exp.length + ' buildings of the projects (owner getUDBldgs)');
    const bb = rows.slice(1).map((r) => r[0] + '|' + r[2] + '|' + r[4]).sort(), ee = exp.map((x) => x.p + '|' + x.name + '|' + x.sqft).sort();
    check(JSON.stringify(bb) === JSON.stringify(ee), 'buildings CSV: project, name (with comma and quote intact) and square footage equal the stored buildings ' + bb.join(' ; '));
    check(rows.slice(1).some((r) => r[2] === ANNEX) && rows.slice(1).some((r) => r[2] === 'Synth Hall' && r[3] === '1 Test St, Test City, KS 66000'), 'buildings CSV: the quoted name round-trips; street, city, state and ZIP are one title-cased column ("' + ((rows.slice(1).find((r) => r[2] === 'Synth Hall') || [])[3]) + '")');
    const annexAddr = (rows.slice(1).find((r) => r[2] === ANNEX) || [])[3];
    check(annexAddr === '2 Test St, Test City, Ts 66000', 'buildings CSV: an addr that already holds city, state and ZIP (zip field 66000) is not given the ZIP again: "' + annexAddr + '"');
    check(rows.slice(1).every((r) => !/(\b\d{5})\b.*\b\1\b/.test(r[3])), 'buildings CSV: no address repeats a ZIP: ' + rows.slice(1).map((r) => r[3]).join(' ; '));
    check(/Exported 3 buildings/.test(await toast(S)), 'buildings CSV toast: ' + (await toast(S)));
    f = await menu('Export Meters (CSV)');
    rows = parseCsv(f.text);
    const mex = await S.page.evaluate(() => {
      const o = [];
      (sget('en_customers', []) || []).forEach((c) => getCustomerBuildings(c.id).forEach((b) => getProjectsForBuilding(c.id, b.id).forEach((p) => (b.meters || []).forEach((m) => o.push({ p: p.name, b: b.name, id: m.id, uuid: _companyHubMeterUuid(m.id), inb: isBaselineExcluded(p.id, m.id) ? 'Excluded' : 'Included', act: m.active !== false ? 'Active' : 'Inactive', account: m.account })))));
      return o;
    });
    check(rows[0].join('|') === 'Project|Building Name|Utility Type|Utility Provider|Meter Description|Account Number|Meter Number|Active|Meter UUID|Included in Baseline' && f.name === 'companyhub-meters-export.csv', 'meters CSV: name and header');
    check(rows.length - 1 === mex.length && mex.length === 9, 'meters CSV: ' + (rows.length - 1) + ' rows = ' + mex.length + ' meters of the owner walk (customers, buildings, projects); the seed has 9');
    const got = rows.slice(1).map((r) => r[0] + '|' + r[1] + '|' + r[5] + '|' + r[7] + '|' + r[8] + '|' + r[9]).sort();
    const want = mex.map((x) => x.p + '|' + x.b + '|' + x.account + '|' + x.act + '|' + x.uuid + '|' + x.inb).sort();
    check(JSON.stringify(got) === JSON.stringify(want), 'meters CSV: project, building, account, active, UUID and baseline column equal the owner values');
    const nsBytes = Buffer.from(UUID_NS.replace(/-/g, ''), 'hex');
    check(mex.every((x) => x.uuid === uuid5(x.id, nsBytes)), 'meters CSV: every Meter UUID equals RFC 4122 uuid5 computed in node (independent of the site code)');
    check(rows.slice(1).some((r) => r[1] === ANNEX) && rows.slice(1).every((r) => r[4].split(' - ').length >= 3), 'meters CSV: quoted building name intact; description = building - commodity - address - state');
    check(rows.slice(1).every((r, i, a) => !i || (a[i - 1][0] + '\u0000' + a[i - 1][1]).localeCompare(r[0] + '\u0000' + r[1]) <= 0 || a[i - 1][0] !== r[0]), 'meters CSV: sorted by project then building');
    check((await S.takeWrites()).data.length === 0, 'both CSV exports write no client data');
    const d0chg = lib.diffDumps(base, await S.dump(), derivedRe);
    check(d0chg.length === 0, '3 NO-EDIT: after every view and export the stored data equals the data at load. Changed: ' + d0chg.map((d) => d.key + ' ' + d.paths.slice(0, 3).join(',')).join('; '));

    // ================ BILLS TABLE SETTINGS (check 4: only bills_view_state_<mid> changes) and RELOAD (check 5)
    console.log('[S17] Bills table settings');
    await C.gotoMeter(S, PID, E.bldg, E.mid);
    const h0 = await HEADS(S);
    await S.takeWrites();
    await S.page.locator('.bts-header-btn, [onclick^="openBillsTableSettings"]').first().click();
    await S.page.waitForSelector('#billsTableSettingsModal .bts-row');
    const nBox = await S.page.locator('#billsTableSettingsModal input[type=checkbox]').count();
    check(nBox >= 20, 'settings: the modal lists ' + nBox + ' columns');
    const hideKeys = await S.page.evaluate(() => { const cbs = [...document.querySelectorAll('#billsTableSettingsModal input[type=checkbox]')]; const pick = cbs.filter((c) => /onPeak|billDate|rateSchedule|billed/i.test(c.dataset.key)).slice(0, 2); pick.forEach((c) => (c.checked = false)); return pick.map((c) => c.dataset.key); });
    check(hideKeys.length === 2, 'settings: two columns unchecked: ' + hideKeys.join(', '));
    const labels = await S.page.evaluate(() => [...document.querySelectorAll('#billsTableSettingsModal input[type=checkbox]:not(:checked)')].map((c) => c.parentElement.innerText.trim().toUpperCase()));
    await S.page.locator('#billsTableSettingsModal button:has-text("Save")').click();
    await sleep(500);
    const w1 = await S.takeWrites();
    const h1 = await HEADS(S);
    check(h1.length === h0.length - 2 && labels.every((l) => !h1.some((h) => h.replace(/ ⚙.*/, '') === l)), 'settings Save: the table has ' + h1.length + ' columns (was ' + h0.length + '); hidden: ' + labels.join(', '));
    check(w1.data.length === 1 && w1.data[0].k === 'bills_view_state_' + E.mid, 'settings Save: exactly one data write, bills_view_state_' + E.mid + ' (' + w1.data.map((w) => w.k).join(',') + ')');
    check(JSON.stringify((await S.dump())['bills_view_state_' + E.mid].hidden.sort()) === JSON.stringify(hideKeys.slice().sort()), 'settings Save: the stored hidden list = the two keys');
    let tm = await S.page.evaluate(tableInPage, E.mid);
    check(Object.keys(tm.rows).length === 13 && Object.values(tm.rows).every((r) => r.total && r.use), 'settings: with columns hidden the table still shows total and kWh for all 13 bills');
    await S.page.evaluate(() => toggleBillsTableSort(udActiveMid));
    await sleep(400);
    const order = await S.page.evaluate(() => [...document.querySelectorAll('#billsBodyTbl tr[data-bill-start]')].map((t) => t.dataset.billStart));
    check(order[0] === '2025-01-01' && order[order.length - 1] === '2026-02-01', 'sort toggle: oldest first on request (' + order[0] + ' ... ' + order[order.length - 1] + ')');
    await S.page.evaluate(() => toggleBillsTableSort(udActiveMid));
    // The sort toggle writes the cache at once but commits to IndexedDB later (DB.set resolves at tx.oncomplete). A reload before the commit loses the write. Wait until a fresh read of the stored key (a read waits for the earlier writes of the same store) shows the toggled state, then check the stored state, not a sleep.
    await S.page.waitForFunction((k) => new Promise((res) => { const r = indexedDB.open('companyhub_store'); r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get(k); g.onsuccess = () => { r.result.close(); res(!!(g.result && g.result.sortAsc !== true)); }; g.onerror = () => res(false); }; r.onerror = () => res(false); }), 'bills_view_state_' + E.mid, { timeout: 15000 });
    const vs1 = (await S.dump())['bills_view_state_' + E.mid];
    check(vs1.sortAsc !== true && JSON.stringify(vs1.hidden.slice().sort()) === JSON.stringify(hideKeys.slice().sort()), 'sort toggled back: stored state is newest first with the two hidden keys (sortAsc ' + vs1.sortAsc + ', hidden ' + vs1.hidden.join(',') + ')');
    await S.reload();
    await C.enter(S);
    await S.page.evaluate(() => sv('utility', document.querySelector('.s-item[onclick*="\'utility\'"]')));
    await S.page.evaluate((a) => { udSelectProj(a.p); udSelectBldg(a.b); udSelectMeter(a.m); }, { p: PID, b: E.bldg, m: E.mid });
    await sleep(900);
    const h2 = await HEADS(S);
    if (JSON.stringify(h2) !== JSON.stringify(h1)) console.log('  info: headers differ: ' + h1.filter((h) => !h2.includes(h)).join(',') + ' | ' + h2.filter((h) => !h1.includes(h)).join(',') + ' | ' + h1.slice(0, 3) + ' vs ' + h2.slice(0, 3));
    const vs2 = (await S.dump())['bills_view_state_' + E.mid];
    check(JSON.stringify(vs2.hidden.slice().sort()) === JSON.stringify(hideKeys.slice().sort()) && vs2.sortAsc !== true, '5 RELOAD: the stored hidden keys and newest-first sort survive a reload (' + vs2.hidden.join(',') + '; sortAsc ' + vs2.sortAsc + ')');
    check(JSON.stringify(h2) === JSON.stringify(h1), '5 RELOAD: the hidden columns stay hidden after a reload (' + h2.length + ' columns)');
    await S.page.evaluate((m) => openBillsTableSettings(m), E.mid);
    await S.page.locator('#billsTableSettingsModal button:has-text("Condensed")').click();
    await sleep(300);
    const cond = await S.page.evaluate(() => document.querySelectorAll('#billsTableSettingsModal input[type=checkbox]').length);
    check(cond > 0 && cond < nBox, 'settings: Condensed lists ' + cond + ' category rows (fewer than ' + nBox + ' detailed)');
    await S.page.locator('#billsTableSettingsModal button:has-text("Detailed")').click();
    await S.page.locator('#billsTableSettingsModal button:has-text("Reset Column Widths")').click();
    await sleep(300);
    check(!(await S.page.locator('#billsTableSettingsModal').count()), 'settings: Reset Column Widths closes the modal');
    await S.page.evaluate((m) => { openBillsTableSettings(m); }, E.mid);
    await S.page.evaluate(() => document.querySelectorAll('#billsTableSettingsModal input[type=checkbox]').forEach((c) => (c.checked = true)));
    await S.page.locator('#billsTableSettingsModal button:has-text("Save")').click();
    await sleep(400);
    check((await HEADS(S)).length === h0.length, 'settings: all columns checked and Save shows all ' + h0.length + ' columns again');

    // ================ WEATHER MODAL (check 4: only en_wdd_<zip> changes)
    console.log('[S17] weather modal');
    await S.page.evaluate(() => maSetTab('norm'));
    await sleep(800);
    if (!(await S.page.locator('button[onclick^="openWddModal"]').count())) { console.log('  info: no weather button; tab ' + (await S.page.evaluate(() => udActiveTab)) + ' text ' + (await S.page.evaluate(() => document.getElementById('maPane').innerText.slice(0, 300)))); await S.page.screenshot({ path: process.env.CH_TMP_ROOT + '/s17-weather.png' }); }
    const wxKey = 'en_wdd_66000';
    const wx0 = clone((await S.dump())[wxKey]);
    await S.page.locator('button[onclick^="openWddModal"] >> visible=true').first().click();
    await S.page.waitForSelector('#wddModal.open');
    const stat0 = await S.page.locator('#wddStatus').innerText();
    check(new RegExp('^✓ ' + wx0.length + ' months cached through Nov 2026').test(stat0), 'weather modal opens: status "' + stat0 + '" (owner cache ' + wx0.length + ' months)');
    const csvPath = path.join(process.env.CH_TMP_ROOT, 's17-weather-' + Date.now() + '.csv');
    fs.writeFileSync(csvPath, 'Month,Year,HDD,CDD,Avg_Temp\r\nJanuary,2025,901,0,24.5\r\n3,2025,455,2,40\r\nDecember,2026,700,0,30\r\nbad,2025,1,1,1\r\n13,2025,1,1,1\r\n5,1980,1,1,1\r\n');
    await S.takeWrites();
    await S.page.locator('#wddFileInput').setInputFiles(csvPath);
    await sleep(700);
    const stat1 = await S.page.locator('#wddStatus').innerText();
    const w2 = await S.takeWrites();
    check(/Parsed 3 months — 1 new, 2 updated \(3 rows skipped\)/.test(stat1), 'weather upload: status "' + stat1 + '" (3 good rows: Dec 2026 new, Jan and Mar 2025 updated; 3 bad rows skipped)');
    check((await S.page.locator('#wddDropLabel').innerText()).includes(path.basename(csvPath)), 'weather upload: the drop zone shows the file name');
    const pv = await S.page.evaluate(() => [...document.querySelectorAll('#wddPreviewTbl tbody tr')].map((tr) => [...tr.children].map((x) => x.innerText.trim())));
    const wx1 = await S.page.evaluate(() => JSON.parse(JSON.stringify(_wddParsed))); // the merged months the Save button will store
    check(pv.length === wx0.length + 1 && pv.length === wx1.length, 'weather preview: ' + pv.length + ' rows = the merged months ' + wx1.length);
    const ch = wx1.filter((r) => JSON.stringify(r) !== JSON.stringify(wx0.find((o) => o.ym === r.ym)));
    check(JSON.stringify(ch.map((r) => r.ym + ':' + r.hdd + ':' + r.cdd + ':' + r.avgTemp)) === JSON.stringify(['2025-01:901:0:24.5', '2025-03:455:2:40', '2026-12:700:0:30']), 'weather upload: only the three uploaded months differ in the cache: ' + ch.map((r) => r.ym + ' hdd ' + r.hdd).join(', '));
    check(w2.data.length === 0 && JSON.stringify((await S.dump())[wxKey]) === JSON.stringify(wx0), 'weather upload: nothing is stored when the file is chosen (' + w2.data.length + ' data writes); the cache is unchanged until Save');
    await S.page.locator('#wddModal button:has-text("Cancel")').click();
    await sleep(300);
    check(!(await S.page.evaluate(() => document.getElementById('wddModal').classList.contains('open'))) && JSON.stringify((await S.dump())[wxKey]) === JSON.stringify(wx0) && (await S.takeWrites()).data.length === 0, 'weather: choose a file then Cancel: the stored cache is byte-equal to the cache before, no data write');
    await S.page.evaluate((m) => openWddModal(m), E.mid);
    await S.page.waitForSelector('#wddModal.open');
    const csvPathS = csvPath.replace('.csv', '-s.csv');
    fs.copyFileSync(csvPath, csvPathS);
    await S.page.locator('#wddFileInput').setInputFiles(csvPathS);
    await sleep(700);
    check(/Parsed 3 months/.test(await S.page.locator('#wddStatus').innerText()) && JSON.stringify((await S.dump())[wxKey]) === JSON.stringify(wx0), 'weather: choose the file again: parsed, still nothing stored');
    fs.unlinkSync(csvPathS);
    check(/Save 28 Months/.test(await S.page.locator('#wddApplyBtn').innerText()) || /Save \d+ Months/.test(await S.page.locator('#wddApplyBtn').innerText()), 'weather: apply button says "' + (await S.page.locator('#wddApplyBtn').innerText()).trim() + '"');
    await S.page.locator('#wddApplyBtn').click();
    await sleep(500);
    check(JSON.stringify((await S.dump())[wxKey]) === JSON.stringify(wx1), 'weather Save: the stored cache = the merged months of the preview (same result as before the fix)');
    check(!(await S.page.evaluate(() => document.getElementById('wddModal').classList.contains('open'))) && /Weather data saved — 36 months loaded for ZIP 66000/.test(await toast(S)), 'weather Save: modal closed, toast "' + (await toast(S)) + '"');
    const own = await S.page.evaluate(() => { const r = getWeatherForBuilding(udSelProjId, udSelBldgId); return { jan: r.byYm['2025-01'], dec: r.byYm['2026-12'] }; });
    check(own.jan && own.jan.hdd === 901 && own.dec && own.dec.hdd === 700, '2 NUMBERS: getWeatherForBuilding (the owner the Normalized tab reads) returns the uploaded HDD ' + (own.jan || {}).hdd + ' and ' + (own.dec || {}).hdd);
    const shown = await S.page.evaluate(() => [...document.querySelectorAll('#maPane table tr')].map((t) => t.innerText.replace(/\s+/g, ' ')).find((t) => /^Jan 2025\b/.test(t)) || '');
    check(shown.startsWith('Jan 2025'), 'Normalized tab lists the month the upload changed (Jan 2025): "' + shown.slice(0, 60) + '"');
    await S.reload();
    await C.enter(S);
    check(JSON.stringify((await S.dump())[wxKey]) === JSON.stringify(wx1), '5 RELOAD: the weather cache survives a reload');
    // an empty file and a file with no good row change nothing
    await S.page.evaluate(() => sv('utility', document.querySelector('.s-item[onclick*="\'utility\'"]')));
    await S.page.evaluate((a) => { udSelectProj(a.p); udSelectBldg(a.b); udSelectMeter(a.m); maSetTab('norm'); openWddModal(a.m); }, { p: PID, b: E.bldg, m: E.mid });
    await sleep(500);
    fs.writeFileSync(csvPath, '');
    await S.page.locator('#wddFileInput').setInputFiles(csvPath);
    await sleep(500);
    check(/File is empty/.test(await S.page.locator('#wddStatus').innerText()), 'empty weather file: status "' + (await S.page.locator('#wddStatus').innerText()) + '"');
    const csvPath2 = csvPath.replace('.csv', '-b.csv'); // a new file name: the same name does not fire a change event
    fs.writeFileSync(csvPath2, 'month,year,hdd,cdd\r\nfoo,bar,1,2\r\n');
    await S.page.locator('#wddFileInput').setInputFiles(csvPath2);
    await sleep(500);
    check(/No valid rows found/.test(await S.page.locator('#wddStatus').innerText()) && JSON.stringify((await S.dump())[wxKey]) === JSON.stringify(wx1), 'no valid row: status says so and the cache is unchanged');
    await S.page.evaluate(() => closeWddModal());
    fs.unlinkSync(csvPath);
    fs.unlinkSync(csvPath2);

    // ================ AUDIT LOG (open, order, text, Clear)
    console.log('[S17] audit log');
    await S.page.evaluate(() => { udActiveTab = 'bills'; renderMeterWorkspace(); });
    await sleep(300);
    const log0 = clone((await S.dump())[AUDIT]);
    const r1 = await S.open('open history', () => openAuditLogModal(), null, { waitMs: 400 });
    check(r1.ok, 'History opens with no error and no data write ' + (r1.ok ? '' : lib.describe(r1)));
    const al = await S.page.evaluate(() => ({ rows: [...document.querySelectorAll('#auditLogBody tbody tr')].map((tr) => [...tr.children].map((x) => x.innerText.trim())), html: document.getElementById('auditLogBody').innerHTML, xss: !!document.getElementById('xss1'), tags: document.querySelectorAll('#auditLogBody tbody b, #auditLogBody tbody i').length }));
    check(al.rows.length === log0.length && al.rows[0][2].includes('Corrected') && al.rows[3][2].includes('Deleted'), 'History: ' + al.rows.length + ' rows = ' + log0.length + ' stored; newest first (first row "' + al.rows[0][2] + '", last "' + al.rows[3][2] + '")');
    check(al.rows[0][1] === 'person@example.com' && al.rows[1][1] === '—', 'History names the user ("' + al.rows[0][1] + '"); an old entry with no name shows a dash');
    check(/^kWh[A-Za-z ]*: 100 → 200$/.test(al.rows[0][6]) && al.rows[2][6].length === 130, 'History details: the change list has the field label of the bill window ("' + al.rows[0][6] + '"); a 130 character note is shown in full (' + al.rows[2][6].length + ')');
    const words = await S.page.evaluate(() => [
      _auditDetailsText({ meterLabel: 'Water', note: 'x', changes: [{ field: 'waterUsage', stored: 3559, read: 2005, reason: 'the value is not printed on the bill page' }] }),
      _auditDetailsText({ meterLabel: 'Electric', note: 'x', changes: { endRead: { from: '', to: '53450.0010' } } }),
      _auditDetailsText({ meterLabel: 'Electric · Account', note: '', changes: [{ field: 'hasPDF', from: true }, { field: 'pdfKey', from: 'k' }, { field: 'serviceAddress', from: '', to: 'Hall' }] }),
      _auditDetailsText({ meterLabel: 'Gas', note: 'The same PDF page is stored in 2 rows.', changes: [{ id: 'r1', start: '2025-12-16' }] }),
      _auditDetailsText({ meterLabel: 'Gas', note: 'totalCost=1,273.22', changes: null }),
    ]);
    check(
      words[0] === 'Water Usage (gal): kept 3,559, the PDF reading gave 2,005 (the value is not printed on the bill page)' && /^End Read: — → 53,450(\.001)?$/.test(words[1]) &&
        words[2] === 'Service Address: — → Hall; Link to the PDF changed' && words[3] === 'The same PDF page is stored in 2 rows.' && words[4] === 'Total cost $1,273.22',
      'History details in words, no data names: ' + JSON.stringify(words),
    );
    check(!al.xss && al.tags === 0 && al.rows[0][3] === '<i id="xss1">Syn</i> & Co' && al.rows[0][4] === 'Elec <b>1</b>', 'DEFECT CHECK: names with markup show as text (project "' + al.rows[0][3] + '", meter "' + al.rows[0][4] + '", markup elements made: ' + al.tags + ')');
    await S.page.evaluate(() => { document.getElementById('confirmModal'); });
    await S.takeWrites();
    const pend = S.page.evaluate(() => clearAuditLog());
    await S.page.waitForSelector('#confirmModal.open');
    await S.page.locator('#confirmModal .modal-ftr button').first().click(); // Cancel
    await pend;
    check(JSON.stringify((await S.dump())[AUDIT]) === JSON.stringify(log0), 'Clear History + Cancel: the log is unchanged');
    const pend2 = S.page.evaluate(() => clearAuditLog());
    await S.page.waitForSelector('#confirmModal.open');
    await S.page.locator('#confirmModal .modal-ftr button').last().click();
    await pend2;
    await sleep(300);
    const after = await S.dump();
    check(Array.isArray(after[AUDIT]) && after[AUDIT].length === 0 && /No history entries yet/.test(await S.page.locator('#auditLogBody').innerText()) && /History cleared/.test(await toast(S)), 'Clear History + confirm: the log is [], the modal says none, toast "' + (await toast(S)) + '"');
    const wlast = await S.takeWrites();
    check(wlast.data.every((w) => w.k === AUDIT || bare(w.k) === AUDIT), 'Clear History writes only ' + AUDIT + ' (' + wlast.data.map((w) => w.k).join(',') + ')');
    const chg = lib.diffDumps(base, after, derivedRe);
    check(JSON.stringify(chg.map((d) => d.key).sort()) === JSON.stringify([AUDIT, 'bills_view_state_' + E.mid, wxKey].sort()), '4 ONE EDIT: over the whole run the stored data changed only in the audit log, bills_view_state_<meter> and the weather cache. Changed: ' + chg.map((d) => d.key + ' ' + d.paths.slice(0, 3).join(',')).join('; '));
    const bl = S.results.filter((x) => !x.ok);
    check(bl.length === 0, 'no open raised an error: ' + bl.map(lib.describe).join(' || '));
    check(S.blockedRequests.filter((u) => !/open-meteo|weather/i.test(u)).length === 0, 'no request left the local server except blocked weather calls (' + S.blockedRequests.length + ' blocked)');
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack || e));
  } finally {
    if (S) await S.close();
    srv.close();
  }
  console.log('\n[S17] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
