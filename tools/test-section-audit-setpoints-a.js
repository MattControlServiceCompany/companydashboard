// tools/test-section-audit-setpoints-a.js: SECTION TEST S12 part a (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S12).
// Project tab "Equipment Matrix" > pill "Facility Audit" (app/facility-audit.js) and the Audit Estimate on the Cost Estimate tab, estimate type
// "BAS Audit" / "Full Facility Audit" (app/audit-estimate.js). Drives the REAL UI (click, type, choose, file chooser, download) in headless
// Chromium against the synthetic seed (tools/section-seed.js plus tools/section-s12-common.js), as a user would.
//   LOAD       open Facility Audit, the Audit Estimate (both types): no console or page error, no data write, no error text.
//   NUMBERS    Facility Audit: the coverage figures, the tally tables, the findings line and the table rows equal auditComputeCoverage / faAllFindings
//              evaluated in the page. Audit Estimate: every row, the total hours, the total price, the By Building total equal auditEstComputeBreakdown
//              in the page, to the cent, after every edit; the counts per type equal the synthetic matrix (5 boxes, 1 AHU, 1 RTU, 1 fan).
//   NO-EDIT    view pills, "More", focus and leave a field, Edit Assumptions, the units detail, the history button with no history, the control
//              sequence Cancel, a refused file: the stored data is byte-equal.
//   ONE EDIT   every handler writes only its own JSON path in its own key: faEdit (each field of a saved and of an automatic finding), faAdd,
//              faEvidenceSave/Undo, the CSV imports, auditEstSaveHours/CompanyHours/ResetCompanyHours/ResetAllHours, auditEstSaveField,
//              auditEstSaveWorkbook (+Hours, +Role), auditEstSaveCompany (rate, pct, tax state, tax rate, role).
//   RELOAD     the typed values and the numbers are the same after a reload.
//   OUTPUTS    "Export to Excel" (auditEstExportExcel): the .xlsx is unzipped (XML only); hours per role, labor and the total equal the breakdown.
//              "Generate ... Proposal": the preview shows the proposal price of the breakdown and writes nothing (its PDF and Word downloads are Reports).
//   UNDO SCOPE evidence Undo removes only that line; a re-import keeps the other libraries; an import adds findings and removes none.
// Existing tests this file does not repeat: test-audit-rules, test-audit-coverage, test-audit-import, test-audit-sequences-import (pure rules, vm),
// test-audit-concept-groups, test-audit-workbook-method, test-workbook-overrides (the estimate rules, vm), test-picture-folder-once (the report picture
// folder, fake handles), test-section-cost-estimate-a (the estimate type select and the Workbook | Hourly switch of the same tab).
// Real-data mode (read-only, counts only): part b of this section (tools/test-section-audit-setpoints-b.js [backup.json]).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-audit-setpoints-a.js
'use strict';
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const c = require('./section-s12-common.js');
const { lib, harness, ui, downloadOf, PID, sleep, L, typeInto } = c;

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const h = harness('S12-a');
const check = h.check;
const P_ = (S) => S.page;
const FA = '#ptab-facility-audit-body-' + PID;
const AUDIT = 'en_audit_' + PID;
const SEQ = 'en_auditseq_' + PID;
const HOURS = 'en_pricing_audit_hours_' + PID;
const WB = 'en_pricing_workbook_' + PID;
const WBC = 'en_pricing_workbook_config';
const CFG = 'audit_estimate_config';
let openS = null;

const csvText = (rows) => rows.map((r) => r.map((x) => '"' + String(x).replace(/"/g, '""') + '"').join(',')).join('\n');
const fileInto = (S, sel, name, text) => S.page.setInputFiles(sel, { name, mimeType: 'text/csv', buffer: Buffer.from(text) });
const num = (t) => { const m = /-?[\d,]*\.?\d+/.exec(String(t).replace(/\s/g, '')); return m ? Number(m[0].replace(/,/g, '')) : NaN; };

// ---- Facility Audit page readers (the owners run in the page) ----
const faOwner = (S) => S.page.evaluate((pid) => {
  const m = emLoadMatrix(pid);
  const cov = auditComputeCoverage((m && m.rows) || [], faLoad(pid).evidence);
  const all = faAllFindings(pid);
  const defs = all.filter(faIsDeficiency);
  const open = all.filter((f) => f.status !== 'Done' && f.status !== 'Dismissed');
  return { cov: { pct: cov.pct, covered: cov.covered, total: cov.total, groups: cov.groups.length, still: cov.stillNeed.length, shots: cov.screenshotCovered.length, buildings: cov.buildings.map((b) => [b.name, b.covered, b.total, b.pct]), types: cov.types.map((b) => [b.name, b.covered, b.total, b.pct]), stillKey: cov.stillNeed[0] ? cov.stillNeed[0].key : null }, all: all.length, auto: all.filter((f) => f.auto).length, defs: defs.length, open: open.length, ids: all.map((f) => f.id) };
}, PID);
const faScreen = (S) => S.page.evaluate((sel) => {
  const body = document.querySelector(sel);
  const t = body.innerText.replace(/\s+/g, ' ');
  const tally = (label) => {
    const head = [...body.querySelectorAll('th')].find((th) => th.innerText.trim() === label);
    if (!head) return null;
    return [...head.closest('table').querySelectorAll('tbody tr:not(.fa-total)')].map((tr) => [...tr.children].map((td) => td.innerText.trim()));
  };
  return { text: t, big: (body.querySelector('.fa-big') || {}).innerText || '', sub: ([...body.querySelectorAll('.fa-sub')].map((e) => e.innerText).find((t) => /units, in/.test(t)) || ''), rows: body.querySelectorAll('.fa-tbl tbody tr').length, building: tally('Building'), type: tally('System type') };
}, FA);
async function checkCoverage(S, label) {
  const o = await faOwner(S);
  const s = await faScreen(S);
  check(s.big === o.cov.pct + '% covered', label + ' NUMBERS: "' + s.big + '" equals auditComputeCoverage ' + o.cov.pct + '% covered');
  check(new RegExp('^' + o.cov.covered + ' of ' + o.cov.total + ' units, in ' + o.cov.groups + ' groups').test(s.sub), label + ' NUMBERS: "' + s.sub.slice(0, 40) + '" equals ' + o.cov.covered + ' of ' + o.cov.total + ' units in ' + o.cov.groups + ' groups');
  const bOk = s.building && JSON.stringify(s.building.map((r) => [r[0], r[1], r[2]])) === JSON.stringify(o.cov.buildings.map((b) => [b[0], b[1] + ' of ' + b[2], b[3] + '%']));
  const tOk = s.type && JSON.stringify(s.type.map((r) => [r[0], r[1], r[2]])) === JSON.stringify(o.cov.types.map((b) => [b[0], b[1] + ' of ' + b[2], b[3] + '%']));
  check(!!bOk, label + ' NUMBERS: "By building" rows equal the owner (' + JSON.stringify(s.building) + ')');
  check(!!tOk, label + ' NUMBERS: "By system type" rows equal the owner');
  check(s.text.indexOf('Still need (' + o.cov.still + ')') >= 0, label + ' NUMBERS: Still need (' + o.cov.still + ') shown');
  return o;
}
async function checkFindings(S, label) {
  const o = await faOwner(S);
  const s = await faScreen(S);
  const line = o.all + ' findings, ' + o.open + ' not done, ' + o.defs + ' deficiencies';
  check(s.sub === line || s.text.indexOf(line) >= 0, label + ' NUMBERS: the line "' + line + '" equals faAllFindings');
  return o;
}
const pill = (S, view) => L(S, FA + ' .fa-pill[data-view="' + view + '"]').click();
const rowOf = (S, id) => S.page.locator(FA + ' tr:has([data-id="' + id.replace(/"/g, '\\"') + '"])');
const cellOf = (S, id, field) => S.page.locator(FA + ' [data-id="' + id.replace(/"/g, '\\"') + '"][data-field="' + field + '"]');
const stored = (S, key) => S.page.evaluate((k) => JSON.parse(JSON.stringify(DB.get(k, null))), key);

// ---- Audit Estimate page readers ----
// Every cell of the breakdown table is read from the page and compared, as a number, to the owner auditEstComputeBreakdown evaluated in the page.
const estOwner = (S, type) => S.page.evaluate(({ pid, type }) => { const b = auditEstComputeBreakdown(pid, type); return b ? { totalCost: b.totalCost, totalHours: b.totalHours, proposalPrice: b.proposalPrice, method: b.method, reportCost: b.reportCost, reportHours: b.reportHours, buildingLineCost: b.buildingLineCost, extras: b.extras.map((x) => [x.label, x.hours, x.cost]), rows: b.rows.map((r) => [r.label, r.count, r.groupCount, r.sampled, r.hoursEach, r.hours, r.cost]), byBuilding: b.byBuilding.map((x) => [x.building, x.cost]), roleHours: b.workbook ? b.workbook.roleHours : null, labor: b.workbook ? b.workbook.summary.labor : null } : null; }, { pid: PID, type });
const estScreen = (S) => S.page.evaluate(() => {
  const wrap = document.querySelector('.ae-wrap');
  const tbl = wrap.querySelector('table.ae-tbl');
  const cells = (tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, ' ').replace(/^[▸▾]\s*/, '').trim());
  const body = [...tbl.querySelectorAll('tbody tr:not(.ae-detail)')].map(cells);
  const foot = [...tbl.querySelectorAll('tfoot tr')].map(cells);
  const bb = wrap.querySelector('table.ae-bldg-tbl');
  const bbRows = bb ? [...bb.querySelectorAll('tbody tr, tfoot tr')].map(cells) : [];
  return { body, foot, bbRows, text: wrap.innerText.replace(/\s+/g, ' ') };
});
async function checkEstimate(S, type, label) {
  const o = await estOwner(S, type);
  const s = await estScreen(S);
  const bad = [];
  const eq = (name, got, want, tol) => { if (!(Math.abs(got - want) <= (tol == null ? 0.005 : tol))) bad.push(name + ' screen ' + got + ' owner ' + want); };
  o.rows.forEach((r) => {
    const row = s.body.find((x) => x[0] === r[0]);
    if (!row) return bad.push('row ' + r[0] + ' missing');
    eq(r[0] + ' count', num(row[1]), r[1]); eq(r[0] + ' groups', num(row[2]), r[2]); eq(r[0] + ' sampled', num(row[3]), r[3]);
    eq(r[0] + ' hours each', num(row[4]), r[4], 0.005); eq(r[0] + ' hours', num(row[5]), r[5], 0.05); eq(r[0] + ' cost', num(row[6]), r[6], o.method === 'workbook' ? 0.5 : 0.005);
  });
  const report = s.body.find((x) => x[0] === 'Report & Analysis');
  if (!report) bad.push('report row missing'); else { eq('report hours', num(report[5]), o.reportHours, 0.05); eq('report cost', num(report[6]), o.reportCost, o.method === 'workbook' ? 0.5 : 0.005); }
  o.extras.forEach((x) => { const row = s.body.find((r) => r[0] === x[0]); if (!row) bad.push('extra ' + x[0] + ' missing'); else { eq(x[0] + ' hours', num(row[5]), x[1], 0.05); eq(x[0] + ' cost', num(row[6]), x[2], o.method === 'workbook' ? 0.5 : 0.005); } });
  const total = s.foot[0];
  eq('total hours', num(total[5]), o.totalHours, 0.05); eq('total cost', num(total[6]), o.totalCost, o.method === 'workbook' ? 0.5 : 0.005);
  if (o.method !== 'workbook') eq('proposal price', num(s.foot[1][6]), o.proposalPrice, 0.5);
  // the lines add up to the total (the page says each line is its share of the total)
  const sumLines = s.body.reduce((a, r) => a + num(r[6]), 0);
  eq('sum of the cost column', sumLines, num(total[6]), o.method === 'workbook' ? 0.5 : 0.011);
  const bbTotal = s.bbRows.find((r) => r[0] === 'Total');
  if (!bbTotal) bad.push('By Building total row missing'); else eq('By Building total', num(bbTotal[bbTotal.length - 1]), o.totalCost, o.method === 'workbook' ? 0.5 : 0.005);
  check(bad.length === 0, label + ' NUMBERS (' + type + ', ' + o.method + '): every row, the total hours ' + o.totalHours + ', the total ' + o.totalCost + ' and the By Building total equal auditEstComputeBreakdown' + (bad.length ? ' | ' + bad.slice(0, 4).join('; ') : ''));
  return o;
}
async function setEstType(S, u, type) {
  return u.act(async () => { await S.page.selectOption('select[onchange*="_pricingSetEstimateType"]', type); await sleep(700); }, 500);
}
const OPEN_ASSUM = async (S) => { const vis = await S.page.evaluate((id) => document.getElementById('auditEstAssumptions_' + id).style.display !== 'none', PID); if (!vis) await L(S, 'button[onclick*="auditEstToggleAssumptions"]').first().click(); await sleep(250); };

async function readXlsx(buf) {
  const zip = await JSZip.loadAsync(buf);
  const wbx = await zip.files['xl/workbook.xml'].async('string');
  const rels = await zip.files['xl/_rels/workbook.xml.rels'].async('string');
  const sst = (await zip.files['xl/sharedStrings.xml'].async('string')).split('<si>').slice(1).map((s) => s.replace(/<[^>]+>/g, ''));
  const sheets = {};
  for (const m of wbx.matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)) {
    const t = new RegExp('<Relationship [^>]*Id="' + m[2] + '"[^>]*>').exec(rels)[0];
    const xml = await zip.files['xl/' + /Target="([^"]+)"/.exec(t)[1].replace(/^\/?(xl\/)?/, '')].async('string');
    const cells = {};
    for (const x of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>(.*?)<\/c>)/g)) {
      const v = /<v>(.*?)<\/v>/.exec(x[3] || '');
      if (v) cells[x[1]] = /t="s"/.test(x[2]) ? sst[+v[1]] : /t="(str|e)"/.test(x[2]) ? v[1] : Number(v[1]);
    }
    sheets[m[1].replace(/&amp;/g, '&')] = cells;
  }
  return { sheets, hasFullCalc: /fullCalcOnLoad="1"/.test(wbx) };
}

async function main(srv) {
  const S = await lib.openApp('s12-a', REPO, srv.base);
  openS = S;
  const P = S.page;
  P.setDefaultTimeout(8000);
  try {
    const backup = c.makeBackup();
    await S.restore(backup);
    const u = ui(S, h);
    await u.init();
    await u.showApp();
    const dumpStart = await S.dump();
    check(S.loadErrors.length === 0, 'LOAD: no console or page error during the page load (' + S.loadErrors.slice(0, 2).join(' | ') + ')');

    // ================================================================ FACILITY AUDIT
    console.log('[S12-a] Facility Audit tab');
    let r = await u.act(async () => { await c.openProject(S, PID); await c.eqSection(S, 'facility-audit'); });
    u.expectNoChange('1 LOAD open Facility Audit (coverage view)', r);
    check(S.errors.concat(S.pageErrors).length === 0, '1 LOAD no console or page error on open (' + S.errors.concat(S.pageErrors).slice(0, 2).join(' | ') + ')');
    const probs = await P.evaluate(() => { const t = document.querySelector('#ptab-facility-audit').innerText; return /undefined|NaN|\[object|Infinity/.test(t) ? t.slice(0, 80) : ''; });
    check(!probs, '1 LOAD no undefined / NaN text on the tab');
    let own = await checkCoverage(S, '2 coverage view');
    // independent expectation from the synthetic matrix: 8 rows, one gap (the fan with no BAS points), Hall 4 of 5, Annex 3 of 3
    check(own.cov.total === 8 && own.cov.covered === 7 && own.cov.still === 1, '2 NUMBERS the seed has 8 units, 7 covered, 1 gap (' + own.cov.covered + ' of ' + own.cov.total + ', gap ' + own.cov.still + ')');
    check(own.auto >= 2 && own.all === own.auto + 1, '2 NUMBERS the automatic findings come from the matrix: ' + own.auto + ' (a set point off the standard and a sensor outside the range), plus the 1 saved finding');
    await pill(S, 'findings');
    await sleep(300);
    own = await checkFindings(S, '2 all findings');
    const sc = await faScreen(S);
    check(sc.rows === own.all, '2 NUMBERS the findings table has one row per finding (' + sc.rows + ' of ' + own.all + ')');
    await pill(S, 'deficiency');
    await sleep(300);
    const sd = await faScreen(S);
    check(sd.rows === own.defs, '2 NUMBERS the Deficiency list has one row per deficiency (' + sd.rows + ' of ' + own.defs + ')');
    await pill(S, 'findings');
    await sleep(300);

    // 3 NO-EDIT: the view pills, "More", focus and leave a field, the status select left alone
    r = await u.act(async () => {
      await pill(S, 'coverage'); await sleep(200); await pill(S, 'deficiency'); await sleep(200); await pill(S, 'findings'); await sleep(200);
      await rowOf(S, 'useed1').locator('summary').click();
      await cellOf(S, 'useed1', 'notes').focus();
      await cellOf(S, 'useed1', 'change').focus();
      await P.mouse.click(5, 5);
      await rowOf(S, 'useed1').locator('summary').click();
    });
    u.expectNoChange('3 NO-EDIT view pills, More, focus and leave a field', r);

    // 4 ONE EDIT: a saved finding, every field of it
    const UID = 'useed1';
    r = await u.act(() => typeInto(cellOf(S, UID, 'notes'), 'typed note'));
    u.expectPaths('4 ONE EDIT faEdit notes (saved finding)', r, [AUDIT + ' findings[0].notes']);
    r = await u.act(() => typeInto(cellOf(S, UID, 'change'), 'typed change'));
    u.expectPaths('4 ONE EDIT faEdit change (saved finding)', r, [AUDIT + ' findings[0].change']);
    r = await u.act(() => typeInto(cellOf(S, UID, 'how'), 'typed how'));
    u.expectPaths('4 ONE EDIT faEdit how (saved finding)', r, [AUDIT + ' findings[0].how']);
    await rowOf(S, UID).locator('summary').click();
    r = await u.act(() => typeInto(cellOf(S, UID, 'cost'), '$1,234.50'));
    u.expectPaths('4 ONE EDIT faEdit cost "$1,234.50" (saved finding)', r, [AUDIT + ' findings[0].cost']);
    r = await u.act(() => typeInto(cellOf(S, UID, 'hours'), '2.5'));
    u.expectPaths('4 ONE EDIT faEdit hours (saved finding)', r, [AUDIT + ' findings[0].hours']);
    r = await u.act(() => typeInto(cellOf(S, UID, 'picture'), 'pic-1.jpg'));
    u.expectPaths('4 ONE EDIT faEdit picture (saved finding)', r, [AUDIT + ' findings[0].picture']);
    r = await u.act(() => typeInto(cellOf(S, UID, 'pictureLink'), 'https://example.test/pic'));
    u.expectPaths('4 ONE EDIT faEdit pictureLink (saved finding)', r, [AUDIT + ' findings[0].pictureLink']);
    r = await u.act(() => typeInto(cellOf(S, UID, 'measureId'), 'mSynMsr1'));
    u.expectPaths('4 ONE EDIT faEdit measureId (saved finding)', r, [AUDIT + ' findings[0].measureId']);
    let st = await stored(S, AUDIT);
    check(st.findings[0].cost === 1234.5 && st.findings[0].hours === 2.5 && typeof st.findings[0].cost === 'number', '4 stored cost is the number 1234.5 and hours the number 2.5 (typed "$1,234.50" and "2.5"): ' + st.findings[0].cost + ', ' + st.findings[0].hours);
    r = await u.act(() => typeInto(cellOf(S, UID, 'cost'), ''));
    u.expectPaths('4 ONE EDIT faEdit cost cleared (saved finding)', r, [AUDIT + ' findings[0].cost']);
    st = await stored(S, AUDIT);
    check(st.findings[0].cost === null, '4 a cleared cost is stored as null');
    r = await u.act(async () => { await rowOf(S, UID).locator('select[data-field="status"]').selectOption('Planned'); });
    u.expectPaths('4 ONE EDIT faEdit status (saved finding)', r, [AUDIT + ' findings[0].status']);

    // an automatic finding: only its edit is stored, under edits[<id>]
    const autoId = own.ids.find((id) => /setpoint-off-standard/.test(id));
    check(!!autoId, '4 the automatic set point finding exists (' + autoId + ')');
    r = await u.act(() => typeInto(cellOf(S, autoId, 'notes'), 'auto note'));
    u.expectPaths('4 ONE EDIT faEdit notes (automatic finding)', r, [new RegExp('^' + AUDIT + ' edits\\.auto:')]);
    r = await u.act(async () => { await rowOf(S, autoId).locator('select[data-field="status"]').selectOption('Done'); });
    u.expectPaths('4 ONE EDIT faEdit status Done (automatic finding)', r, [new RegExp('^' + AUDIT + ' edits\\.auto:.*\\.status$')]);
    st = await stored(S, AUDIT);
    check(Object.keys(st.edits).length === 1 && st.edits[autoId].notes === 'auto note' && st.edits[autoId].status === 'Done' && st.findings.length === 1, '4 the automatic finding is stored only as edits[id] with the two typed fields; no finding record was made');
    own = await checkFindings(S, '4 after the edits');
    check(own.open === own.all - 1, '4 NUMBERS "not done" fell by 1 after Done (' + own.open + ' of ' + own.all + ')');

    // an added finding
    r = await u.act(async () => { await L(S, FA + ' button[data-action="add"]').click(); });
    u.expectPaths('4 ONE EDIT faAdd', r, [AUDIT + ' findings[1]']);
    st = await stored(S, AUDIT);
    check(st.findings.length === 2 && st.findings[1].issue === 'New finding' && st.findings[1].status === 'Open' && JSON.stringify(st.findings[0]).indexOf('typed note') > 0, '4 faAdd added one "New finding" (Open); the first finding is unchanged');
    own = await checkFindings(S, '4 after Add finding');

    // 5 RELOAD
    await S.reload(); await u.showApp(); await c.openProject(S, PID); await c.eqSection(S, 'facility-audit'); await pill(S, 'findings'); await sleep(300);
    const reloaded = await P.evaluate((id) => { const g = (f) => (document.querySelector('[data-id="' + id + '"][data-field="' + f + '"]') || {}).value; return { notes: g('notes'), change: g('change'), how: g('how'), cost: g('cost'), hours: g('hours'), status: g('status'), picture: g('picture'), measure: g('measureId') }; }, UID);
    check(reloaded.notes === 'typed note' && reloaded.change === 'typed change' && reloaded.how === 'typed how' && reloaded.cost === '' && reloaded.hours === '2.5' && reloaded.status === 'Planned' && reloaded.picture === 'pic-1.jpg' && reloaded.measure === 'mSynMsr1', '5 RELOAD the typed values are on screen: ' + JSON.stringify(reloaded));
    await checkFindings(S, '5 RELOAD');

    // evidence (coverage view): Save and Undo
    await pill(S, 'coverage'); await sleep(300);
    const key = (await faOwner(S)).cov.stillKey;
    check(!!key, '4 the coverage view has one Still-need line (' + key + ')');
    r = await u.act(async () => {
      await L(S, FA + ' details.fa-shot summary').first().click();
      const inputs = L(S, FA + ' details.fa-shot[open] input');
      await inputs.nth(0).fill('shot-1.png, shot-2.png');
      await inputs.nth(1).fill('screenshot note');
      await L(S, FA + ' button[data-action="shot-save"]').first().click();
    });
    u.expectPaths('4 ONE EDIT faEvidenceSave', r, [new RegExp('^' + AUDIT + ' evidence\\.')]);
    st = await stored(S, AUDIT);
    const ev = st.evidence[key];
    check(ev && JSON.stringify(ev.files) === JSON.stringify(['shot-1.png', 'shot-2.png']) && ev.note === 'screenshot note' && /^\d{4}-\d\d-\d\dT/.test(ev.when), '4 the evidence line holds both file names, the note and a time stamp');
    let cov = await checkCoverage(S, '4 after evidence');
    check(cov.cov.covered === 8 && cov.cov.still === 0 && cov.cov.shots === 1, '4 NUMBERS the screenshot line makes 8 of 8 covered, 0 still needed, 1 covered by screenshot');
    r = await u.act(async () => { await L(S, FA + ' details:has(button[data-action="shot-undo"]) summary').first().click(); await L(S, FA + ' button[data-action="shot-undo"]').first().click(); });
    u.expectPaths('7 UNDO SCOPE faEvidenceUndo removes only that line', r, [new RegExp('^' + AUDIT + ' evidence\\.')]);
    st = await stored(S, AUDIT);
    check(Object.keys(st.evidence).length === 0 && st.findings.length === 2 && st.edits[autoId].status === 'Done', '7 after Undo: no evidence, the findings and the automatic edit are still there');
    cov = await checkCoverage(S, '7 after Undo');
    check(cov.cov.covered === 7 && cov.cov.still === 1, '7 NUMBERS back to 7 of 8, 1 still needed');
    r = await u.act(async () => { await L(S, FA + ' details.fa-shot summary').first().click(); await L(S, FA + ' button[data-action="shot-save"]').first().click(); });
    u.expectNoChange('3 NO-EDIT evidence Save with no file name', r);

    // ---- import the audit list (CSV) ----
    await pill(S, 'findings'); await sleep(300);
    const HEAD = ['Building', 'Location/Equipment', 'Type of Equipment', 'Issue Type', 'Issue', 'Type of Optimization or Change', 'How do we accomplish?', 'Notes'];
    const IMP = csvText([HEAD,
      ['Synth Hall', 'VAV-2', 'VAV', 'Optimization', 'Imported issue one', 'Change one', 'How one', 'Note one'],
      ['Synth Annex', 'Zone | VAV-5', 'VAV', 'Deficiency', 'Imported issue two', 'Change two', '', ''],
      ['Synth Hall', 'Nowhere Unit', 'AHU', 'Optimization', 'Imported issue three', '', '', '']]);
    const before = await stored(S, AUDIT);
    r = await u.act(async () => { await fileInto(S, FA + ' input[data-action="import"]', 'audit-list.csv', IMP); await sleep(500); });
    u.expectPaths('4 ONE EDIT faImportFile (CSV, 3 rows)', r, [AUDIT + ' findings[2]', AUDIT + ' findings[3]', AUDIT + ' findings[4]', AUDIT + ' importedAt']);
    st = await stored(S, AUDIT);
    check(st.findings.length === 5 && JSON.stringify(st.findings.slice(0, 2)) === JSON.stringify(before.findings), '7 UNDO SCOPE the import added 3 findings and left the 2 existing ones byte-equal');
    check(st.findings.filter((f) => f.rowId).length === 2 && st.findings[4].rowId === null, '4 two imported rows are linked to the matrix rows, the unmatched one is kept as free text (rowId null)');
    const reviewText = await P.evaluate(() => (document.querySelector('.fa-review summary') || {}).innerText || '');
    check(/Import: 2 matched to the matrix, 1 not matched, 0 already here/.test(reviewText), '4 the import review says: ' + reviewText);
    await checkFindings(S, '4 after the import');
    r = await u.act(async () => { await fileInto(S, FA + ' input[data-action="import"]', 'audit-list.csv', IMP); await sleep(500); });
    u.expectPaths('4 ONE EDIT faImportFile again (same file): only the import time changes', r, [AUDIT + ' importedAt']);
    const again = await P.evaluate(() => (document.querySelector('.fa-review summary') || {}).innerText || '');
    check(/0 already here/.test(again) === false && /3 already here/.test(again), '7 UNDO SCOPE the second import adds nothing: "' + again + '"');
    r = await u.act(async () => { await fileInto(S, FA + ' input[data-action="import"]', 'bad.csv', csvText([['a', 'b'], ['1', '2']])); await sleep(400); });
    u.expectNoChange('3 NO-EDIT import of a CSV with the wrong columns is refused', r);
    check(/Could not import/.test(await u.toastText()), '3 the refusal toast says "Could not import ..."');
    r = await u.act(async () => { await P.setInputFiles(FA + ' input[data-action="import"]', { name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }); await sleep(400); });
    u.expectNoChange('3 NO-EDIT import of a .txt file is refused', r);

    // ---- picture list (CSV) ----
    const PL = csvText([['file', 'library', 'equipment_or_program', 'page_shown', 'cited_in_audit', 'disposition'],
      ['a.jpg', 'Synth Hall', 'AHU-1', '12', 'Yes', 'Used'], ['b.jpg', 'Synth Annex', 'RTU-1', '14', 'No', 'Used'], ['c.jpg', 'Synth Hall', 'EF-1', '', 'Yes', 'Not used: blurry'], ['', 'Synth Hall', 'x', '', '', '']]);
    // The import MERGES (backlog 1637eac4): choosing the file only opens a summary; "Add 2 pictures" is the one edit. Each new entry waits for a look (check).
    r = await u.act(async () => { await fileInto(S, FA + ' input[data-action="picture-list"]', 'pictures.csv', PL); await sleep(500); });
    u.expectNoChange('3 NO-EDIT choosing a picture list only opens the summary', r);
    r = await u.act(async () => { await P.evaluate(() => document.querySelector('#fa-pic-import [data-fa-import-add]').click()); await sleep(500); });
    u.expectPaths('4 ONE EDIT faImportPictureList', r, [AUDIT + ' pictureMap[0]', AUDIT + ' pictureMap[1]']);
    st = await stored(S, AUDIT);
    check(st.pictureMap.length === 2 && st.pictureMap[0].file === 'a.jpg' && st.pictureMap[0].cited === true && st.pictureMap[1].cited === false && st.pictureMap[1].equipName === 'RTU-1', '4 the picture map holds the 2 used rows (a "Not used" row and a row with no file name are left out)');
    check(st.pictureMap.every((e) => e.check === true && e.source === 'claude' && /^\d{4}-/.test(e.at)), '4 each new entry is marked claude, check, with the time');
    check(/2 pictures in the list/.test(await u.text(FA)), '4 the page says "2 pictures in the list"');
    r = await u.act(async () => { await fileInto(S, FA + ' input[data-action="picture-list"]', 'pictures.csv', csvText([['file', 'x'], ['a', 'b']])); await sleep(400); });
    u.expectNoChange('3 NO-EDIT picture list without the required columns is refused', r);

    // ---- control sequences ----
    const SQH = ['library', 'equipment_name', 'control_program', 'sequence_id', 'status', 'description', 'observed', 'source_file'];
    const sq = (lib2, eq, id, status) => [lib2, eq, 'prog', id, status || 'enabled', '', 'observed 70F', 'a.png'];
    const SEQ1 = csvText([SQH, sq('Synth Hall', 'HW-1', 'boiler_rotation'), sq('Synth Hall', 'HW-1', 'plant_oa_lockout')]);
    r = await u.act(async () => { await fileInto(S, FA + ' input[data-action="seq-file"]', 'seq-hall.csv', SEQ1); await sleep(500); });
    u.expectNoChange('3 NO-EDIT choosing a control sequence file only shows the preview', r);
    const pv = await P.evaluate(() => (document.querySelector('.fa-seq-preview') || {}).innerText || '');
    check(/Synth Hall/.test(pv) && /All libraries\s*2\s*2\s*0/.test(pv.replace(/\s+/g, ' ')) && !(await P.evaluate(() => document.querySelector('.fa-seq-preview [data-action="seq-import"]').disabled)), '3 the preview lists the library with 2 rows in the file, 2 kept, 0 dropped, Import is on: ' + pv.replace(/\s+/g, ' ').slice(0, 120));
    r = await u.act(async () => { await L(S, FA + ' button[data-action="seq-cancel"]').click(); await sleep(300); });
    u.expectNoChange('3 NO-EDIT control sequence Cancel', r);
    check(!(await P.evaluate(() => !!document.querySelector('.fa-seq-preview'))) && /No control sequences stored/.test(await u.text(FA)), '3 Cancel clears the preview; the page still says "No control sequences stored"');
    await fileInto(S, FA + ' input[data-action="seq-file"]', 'seq-hall.csv', SEQ1); await sleep(400);
    r = await u.act(async () => { await L(S, FA + ' button[data-action="seq-import"]').click(); await sleep(500); });
    u.expectPaths('4 ONE EDIT faSeqImport', r, [SEQ + ' (key added)']);
    let sqRec = await stored(S, SEQ);
    check(sqRec.rows.length === 2 && sqRec.rows.every((x) => x.library === 'Synth Hall'), '4 two rows stored for the library');
    check(/2 control sequence rows stored for 1 libraries/.test(await u.text(FA)), '4 the page says "2 control sequence rows stored for 1 libraries"');
    const hallRows = JSON.stringify(sqRec.rows);
    await fileInto(S, FA + ' input[data-action="seq-file"]', 'seq-annex.csv', csvText([SQH, sq('Synth Annex', 'RTU-1', 'boiler_rotation')])); await sleep(400);
    r = await u.act(async () => { await L(S, FA + ' button[data-action="seq-import"]').click(); await sleep(500); });
    u.expectPaths('4 ONE EDIT faSeqImport (second library)', r, [SEQ + ' rows[2]', SEQ + ' updated']);
    sqRec = await stored(S, SEQ);
    check(sqRec.rows.length === 3 && JSON.stringify(sqRec.rows.slice(0, 2)) === hallRows, '7 UNDO SCOPE the second library was added; the first library rows are byte-equal');
    await fileInto(S, FA + ' input[data-action="seq-file"]', 'seq-hall2.csv', csvText([SQH, sq('Synth Hall', 'HW-1', 'boiler_rotation')])); await sleep(400);
    const pv2 = (await P.evaluate(() => (document.querySelector('.fa-seq-preview') || {}).innerText || '')).replace(/\s+/g, ' ');
    check(/All libraries 1 1 0 (\S+ )?2$/.test(pv2.replace(/ Import Cancel.*$/, '')), '7 the preview of a re-import says 2 stored rows are replaced: ' + pv2.slice(-150));
    r = await u.act(async () => { await L(S, FA + ' button[data-action="seq-import"]').click(); await sleep(500); });
    sqRec = await stored(S, SEQ);
    check(sqRec.rows.length === 2 && sqRec.rows.filter((x) => x.library === 'Synth Hall').length === 1 && sqRec.rows.filter((x) => x.library === 'Synth Annex').length === 1, '7 UNDO SCOPE re-import of one library replaced only that library (Hall 1 row, Annex 1 row); changed ' + JSON.stringify(r.paths.slice(0, 4)));
    const seqBefore = JSON.stringify(sqRec);
    await fileInto(S, FA + ' input[data-action="seq-file"]', 'seq-bad.csv', csvText([SQH, sq('Synth Hall', 'HW-1', 'brand_new_id')])); await sleep(400);
    const blocked = await P.evaluate(() => ({ dis: document.querySelector('.fa-seq-preview [data-action="seq-import"]').disabled, t: document.querySelector('.fa-seq-preview').innerText.replace(/\s+/g, ' ') }));
    check(blocked.dis && /blocked/.test(blocked.t) && /brand_new_id/.test(blocked.t), '3 an unknown sequence id blocks the import: Import is off and the page names the id');
    r = await u.act(async () => { await L(S, FA + ' button[data-action="seq-cancel"]').click(); await sleep(300); });
    u.expectNoChange('3 NO-EDIT blocked import then Cancel', r);
    check(JSON.stringify(await stored(S, SEQ)) === seqBefore, '3 the stored control sequences are byte-equal after the blocked file');
    await fileInto(S, FA + ' input[data-action="seq-file"]', 'seq-empty.csv', csvText([['library', 'x'], ['a', 'b']])); await sleep(400);
    check(/needs the columns/.test(await u.toastText()), '3 a control sequence file without the required columns is refused with a toast');

    // self-heal on open (designed write): an edit of an automatic finding that no longer exists is removed
    await P.evaluate((k) => DB.set(k, Object.assign({}, DB.get(k), { edits: Object.assign({}, DB.get(k).edits, { 'auto:gone||x::setpoint-off-standard': { notes: 'stale' } }) })), AUDIT);
    await S.settle(); await sleep(600);
    check(!!(await stored(S, AUDIT)).edits['auto:gone||x::setpoint-off-standard'], '1 LOAD the stale edit is stored before the reload (setup)');
    await S.takeWrites();
    await S.reload(); await u.showApp(); await c.openProject(S, PID); await c.eqSection(S, 'facility-audit'); await sleep(400);
    const healW = await S.takeWrites();
    check(healW.data.length >= 1 && healW.data.every((x) => x.k === AUDIT), '1 LOAD (designed write) opening the project / Facility Audit writes only ' + AUDIT + ' (faAllFindings removes the edit of an automatic finding that no longer exists): ' + JSON.stringify(healW.data.map((x) => x.k)));
    st = await stored(S, AUDIT);
    check(Object.keys(st.edits).length === 1 && !st.edits['auto:gone||x::setpoint-off-standard'] && st.edits[autoId] && st.edits[autoId].notes === 'auto note', '1 LOAD the live automatic edit is still there; only the stale one was removed');

    // ================================================================ AUDIT ESTIMATE (Cost Estimate tab)
    console.log('[S12-a] Audit Estimate');
    await c.costEstimate(S);
    r = await setEstType(S, u, 'bas');
    u.expectPaths('4 ONE EDIT estimate type select (BAS Audit; the select itself is S6)', r, [new RegExp('^en_pricing_est_type_' + PID)]);
    check(S.errors.concat(S.pageErrors).length === 0, '1 LOAD no console or page error opening the BAS Audit estimate (' + S.errors.concat(S.pageErrors).slice(0, 2).join(' | ') + ')');
    let est = await checkEstimate(S, 'bas', '2');
    const rowMap = {};
    est.rows.forEach((x) => (rowMap[x[0]] = x));
    check(rowMap['Variable Air Volume Terminal'][1] === 5 && rowMap['Air Handling Unit'][1] === 1 && rowMap['Rooftop Unit'][1] === 1 && rowMap['Exhaust Fan'][1] === 1 && est.rows.length === 4, '2 NUMBERS the counts equal the synthetic matrix: 5 VAV, 1 AHU, 1 RTU, 1 exhaust fan (' + est.rows.map((x) => x[0] + ' ' + x[1]).join(', ') + ')');
    check(est.method === 'workbook' && est.byBuilding.length === 3, '2 NUMBERS the default method is the workbook; By Building lists 2 buildings and Project-wide');

    // 3 NO-EDIT
    r = await u.act(async () => {
      await L(S, 'button[onclick*="auditEstToggleAssumptions"]').first().click(); await sleep(250);
      await L(S, 'button[onclick*="auditEstToggleAssumptions"]').first().click(); await sleep(250);
      await L(S, 'button.ae-exp').first().click(); await sleep(500);
    });
    u.expectNoChange('3 NO-EDIT Edit Assumptions open and close, the Units to sample detail', r);
    const unitsText = await P.evaluate(() => (document.querySelector('tr.ae-detail') || {}).innerText || '');
    check(/Units to sample/.test(unitsText), '3 the Units to sample detail opens: ' + unitsText.replace(/\s+/g, ' ').slice(0, 70));
    r = await u.act(async () => { await L(S, 'button.ae-exp').first().click(); await sleep(400); });
    u.expectNoChange('3 NO-EDIT the Units to sample detail closes', r);
    await OPEN_ASSUM(S);
    r = await u.act(async () => { await L(S, 'button[onclick*="auditEstShowHistory"]').first().click(); await sleep(300); });
    u.expectNoChange('3 NO-EDIT View Change History with no history', r);
    check(!(await P.evaluate(() => !!document.getElementById('auditEstHistoryModal'))) && /No assumption changes recorded/.test(await u.toastText()), '3 with no history no modal opens; the toast says "No assumption changes recorded yet"');
    // typing the same value (a change event with no change) writes nothing
    const rptSame = await P.evaluate((id) => document.getElementById('auditEstRptHrs_' + id).value, PID);
    r = await u.act(() => typeInto(P.locator('#auditEstRptHrs_' + PID), rptSame));
    u.expectNoChange('3 NO-EDIT Report and analysis hours typed with the same value', r);
    r = await u.act(() => typeInto(P.locator('#auditEstRptHrs_' + PID), ''));
    u.expectNoChange('3 NO-EDIT Report and analysis hours cleared (not a number): refused', r);
    r = await u.act(() => typeInto(P.locator('#auditEstHrs_' + PID + '_vav'), '-1'));
    u.expectNoChange('3 NO-EDIT Hours Each of -1 is refused', r);

    // 4 ONE EDIT: Hours Each (project)
    r = await u.act(() => typeInto(P.locator('#auditEstHrs_' + PID + '_vav'), '2'));
    u.expectPaths('4 ONE EDIT auditEstSaveHours (VAV 2.00)', r, [HOURS + ' (key added)']);
    st = await stored(S, HOURS);
    check(JSON.stringify(st) === JSON.stringify({ vav: 2 }), '4 stored ' + JSON.stringify(st));
    est = await checkEstimate(S, 'bas', '4 after Hours Each');
    check(est.rows.find((x) => x[0] === 'Variable Air Volume Terminal')[4] === 2, '4 NUMBERS the VAV row uses 2.00 Hours Each');
    r = await u.act(() => typeInto(P.locator('#auditEstHrs_' + PID + '_ahu'), '3.5'));
    u.expectPaths('4 ONE EDIT auditEstSaveHours (AHU 3.5)', r, [HOURS + ' ahu']);
    r = await u.act(async () => { await L(S, 'button[onclick*="auditEstResetAllHours"]').first().click(); await sleep(400); });
    u.expectPaths('4 ONE EDIT auditEstResetAllHours', r, [HOURS + ' vav', HOURS + ' ahu']);
    check(JSON.stringify(await stored(S, HOURS)) === '{}', '4 Reset all leaves {} in the key');
    await checkEstimate(S, 'bas', '4 after Reset all');
    // blank in one field resets that type only
    await typeInto(P.locator('#auditEstHrs_' + PID + '_vav'), '2');
    await typeInto(P.locator('#auditEstHrs_' + PID + '_rtu'), '4');
    r = await u.act(() => typeInto(P.locator('#auditEstHrs_' + PID + '_vav'), ''));
    u.expectPaths('7 UNDO SCOPE a blank Hours Each resets only that type', r, [HOURS + ' vav']);
    check(JSON.stringify(await stored(S, HOURS)) === '{"rtu":4}', '7 the other type (RTU 4) is still stored');
    // Set company default: moves the value to the company key, clears the project value
    r = await u.act(async () => { await P.locator('tr:has(#auditEstHrs_' + PID + '_rtu) button:has-text("Set company default")').click(); await sleep(400); });
    u.expectPaths('4 ONE EDIT auditEstSaveCompanyHours', r, [CFG + ' (key added)', HOURS + ' rtu']);
    let cfg = await stored(S, CFG);
    check(cfg.hoursPerEquip.rtu === 4 && cfg.history.length === 1 && cfg.history[0].field === 'hoursPerEquip.rtu' && cfg.history[0].new === 4, '4 the company config holds RTU 4 and one history line: ' + JSON.stringify(cfg.history[0]).slice(0, 100));
    est = await checkEstimate(S, 'bas', '4 after the company default');
    check(est.rows.find((x) => x[0] === 'Rooftop Unit')[4] === 4, '4 NUMBERS the RTU row uses the company 4.00');
    r = await u.act(async () => { await P.locator('tr:has(#auditEstHrs_' + PID + '_rtu) button:has-text("Built-in default")').click(); await sleep(400); });
    u.expectPaths('4 ONE EDIT auditEstResetCompanyHours', r, [CFG + ' hoursPerEquip.rtu', CFG + ' history[1]']);
    cfg = await stored(S, CFG);
    check(cfg.hoursPerEquip.rtu !== 4 && cfg.history.length === 2, '4 the company value is back to the built-in ' + cfg.hoursPerEquip.rtu + ', 2 history lines');
    // Matrix review hours and Report hours (company wide)
    r = await u.act(() => typeInto(P.locator('input[onchange*="\'matrixReviewHours\'"]'), '3'));
    u.expectPaths('4 ONE EDIT auditEstSaveField (matrix review hours)', r, [CFG + ' matrixReviewHours', CFG + ' history[2]']);
    r = await u.act(() => typeInto(P.locator('#auditEstRptHrs_' + PID), '6.5'));
    u.expectPaths('4 ONE EDIT auditEstSaveField (report hours)', r, [CFG + ' hoursReport', CFG + ' history[3]']);
    est = await checkEstimate(S, 'bas', '4 after the company hours');
    check(est.reportHours === 6.5, '4 NUMBERS the Report & Analysis line is 6.5 hours');
    r = await u.act(async () => { await L(S, 'button[onclick*="auditEstShowHistory"]').first().click(); await sleep(300); });
    u.expectNoChange('3 NO-EDIT View Change History (4 lines)', r);
    const histRows = await P.evaluate(() => document.querySelectorAll('#auditEstHistoryModal tbody tr').length);
    check(histRows === 4, '3 the history modal lists the 4 recorded changes (newest first): ' + histRows);
    await P.evaluate(() => document.getElementById('auditEstHistoryModal').remove());

    // 4 ONE EDIT: workbook controls (this project)
    r = await u.act(() => P.locator('select[onchange*="auditEstSaveWorkbook("][onchange*="\'ot\'"]').selectOption('x1.5'));
    u.expectPaths('4 ONE EDIT auditEstSaveWorkbook ot', r, [WB + ' (key added)']);
    r = await u.act(() => P.locator('select[onchange*="auditEstSaveWorkbook("][onchange*="\'state\'"]').selectOption('Missouri'));
    u.expectPaths('4 ONE EDIT auditEstSaveWorkbook state', r, [WB + ' state']);
    r = await u.act(() => typeInto(P.locator('input[onchange*="auditEstSaveWorkbook("][onchange*="\'taxRate\'"]'), '7.5'));
    u.expectPaths('4 ONE EDIT auditEstSaveWorkbook taxRate 7.5 percent', r, [WB + ' taxRate']);
    r = await u.act(async () => { await P.locator('input[type=checkbox][onchange*="auditEstSaveWorkbook("]').check(); await sleep(400); });
    u.expectPaths('4 ONE EDIT auditEstSaveWorkbook bond', r, [WB + ' bond']);
    st = await stored(S, WB);
    check(st.ot === 'x1.5' && st.state === 'Missouri' && Math.abs(st.taxRate - 0.075) < 1e-9 && st.bond === true, '4 stored ' + JSON.stringify(st) + ' (7.5 typed = 0.075 stored)');
    est = await checkEstimate(S, 'bas', '4 after the workbook controls');
    r = await u.act(() => P.locator('select[onchange*="auditEstSaveWorkbookRole"][onchange*="audit_report"]').selectOption('SE'));
    u.expectPaths('4 ONE EDIT auditEstSaveWorkbookRole', r, [WB + ' roles']);
    r = await u.act(() => typeInto(P.locator('input[onchange*="auditEstSaveWorkbookHours"][onchange*="audit_report"]'), '9'));
    u.expectPaths('4 ONE EDIT auditEstSaveWorkbookHours (typed hours)', r, [WB + ' hours']);
    est = await checkEstimate(S, 'bas', '4 after typed hours');
    check(est.reportHours === 6.5 && est.roleHours && est.roleHours.SE === 9, '4 NUMBERS the typed 9 hours go to the SE role (roleHours ' + JSON.stringify(est.roleHours) + ')');
    r = await u.act(async () => { await P.locator('button[onclick*="auditEstSaveWorkbookHours"][onclick*="audit_report"]').click(); await sleep(400); });
    u.expectPaths('7 UNDO SCOPE the reset arrow removes only the typed hours', r, [WB + ' hours']);
    st = await stored(S, WB);
    check(!st.hours && st.roles && st.roles.audit_report === 'SE' && st.bond === true, '7 the role, bond, tax and state are still stored');
    r = await u.act(() => typeInto(P.locator('input[onchange*="auditEstSaveWorkbook("][onchange*="\'taxRate\'"]'), '-5'));
    u.expectNoChange('3 NO-EDIT tax rate of -5 percent is refused', r);

    // company pricing settings
    await P.locator('details.ae-company summary').click(); await sleep(250);
    r = await u.act(() => typeInto(P.locator('input[onchange*="auditEstSaveCompany"][onchange*="\'rate\',\'PE\'"]'), '130'));
    u.expectPaths('4 ONE EDIT auditEstSaveCompany rate (PE)', r, [WBC + ' (key added)']);
    r = await u.act(() => typeInto(P.locator('input[onchange*="auditEstSaveCompany"][onchange*="\'pct\',\'overhead\'"]'), '12'));
    u.expectPaths('4 ONE EDIT auditEstSaveCompany pct (overhead 12)', r, [WBC + ' pct', WBC + ' history[1]']);
    r = await u.act(() => P.locator('select[onchange*="auditEstSaveCompany"][onchange*="\'state\'"]').selectOption('Missouri'));
    u.expectPaths('4 ONE EDIT auditEstSaveCompany tax state', r, [WBC + ' state', WBC + ' history[2]']);
    r = await u.act(() => typeInto(P.locator('input[onchange*="auditEstSaveCompany"][onchange*="\'taxRate\',\'\'"]'), '8'));
    u.expectPaths('4 ONE EDIT auditEstSaveCompany tax rate', r, [WBC + ' taxRate', WBC + ' history[3]']);
    r = await u.act(() => P.locator('select[onchange*="auditEstSaveCompany"][onchange*="\'role\',\'audit_matrix_review\'"]').selectOption('SE'));
    u.expectPaths('4 ONE EDIT auditEstSaveCompany default role', r, [WBC + ' roles', WBC + ' history[4]']);
    const wbc = await stored(S, WBC);
    check(wbc.baseRates.PE === 130 && Math.abs(wbc.pct.overhead - 0.12) < 1e-9 && wbc.state === 'Missouri' && Math.abs(wbc.taxRate - 0.08) < 1e-9 && wbc.roles.audit_matrix_review === 'SE' && wbc.history.length === 5, '4 stored company settings: ' + JSON.stringify({ rate: wbc.baseRates, pct: wbc.pct, state: wbc.state, tax: wbc.taxRate, roles: wbc.roles, hist: wbc.history.length }));
    est = await checkEstimate(S, 'bas', '4 after the company settings');
    check(est.roleHours && est.roleHours.SE >= 9 && est.labor > 0, '4 NUMBERS the matrix review hours now go to the SE role: ' + JSON.stringify(est.roleHours));
    r = await u.act(async () => { await P.locator('tr:has(input[onchange*="\'rate\',\'PE\'"]) button.ae-ov-reset').click(); await sleep(400); });
    u.expectPaths('7 UNDO SCOPE the reset arrow of a rate removes only that rate', r, [WBC + ' baseRates', WBC + ' history[5]']);
    check(!(await stored(S, WBC)).baseRates || !('PE' in (await stored(S, WBC)).baseRates), '7 the PE rate is back to the default; the other company settings stay');
    const cText = await P.evaluate(() => document.querySelector('details.ae-company').innerText.replace(/\s+/g, ' '));
    check(/Change history/.test(cText) && /Base rate PE/.test(cText), '4 the company history table lists the rate change');

    // Hourly method numbers (the switch itself is S6)
    r = await u.act(async () => { await L(S, 'button[onclick*="auditEstSetMethod"][onclick*="hourly"]').first().click(); await sleep(500); });
    u.expectPaths('4 ONE EDIT auditEstSetMethod hourly', r, [WB + ' method']);
    est = await checkEstimate(S, 'bas', '4 hourly');
    check(est.method === 'hourly' && Math.abs(est.totalCost - Math.round(est.totalHours * 170 * 100) / 100) < 0.005, '4 NUMBERS hourly total = hours x rate: ' + est.totalHours + ' x 170 = ' + est.totalCost);
    check(await P.evaluate(() => document.querySelector('button[onclick*="auditEstExportExcel"]').disabled), '4 Export to Excel is off in the Hourly method');
    await L(S, 'button[onclick*="auditEstSetMethod"][onclick*="workbook"]').first().click(); await sleep(500);

    // Full Facility type
    r = await setEstType(S, u, 'full');
    u.expectPaths('4 ONE EDIT estimate type select (Full Facility; the select itself is S6)', r, [new RegExp('^en_pricing_est_type_' + PID)]);
    est = await checkEstimate(S, 'full', '2');
    check(est.extras.length === 4 && est.extras.every((x) => x[1] === 2 * (x[0] === 'Mechanical System Walk-Through' ? 2 : 1)), '2 NUMBERS 4 extra lines for 2 buildings (walk-through 4 h, the others 2 h): ' + JSON.stringify(est.extras.map((x) => x[1])));
    await OPEN_ASSUM(S);
    r = await u.act(() => typeInto(P.locator('#auditEstBldgHrs_' + PID), '3'));
    u.expectPaths('4 ONE EDIT auditEstSaveField hoursPerBuilding', r, [CFG + ' hoursPerBuilding', CFG + ' history[4]']);
    r = await u.act(() => typeInto(P.locator('input[onchange*="fullFacility.hoursMechanicalWalkthroughPerBuilding"]'), '5'));
    u.expectPaths('4 ONE EDIT auditEstSaveField fullFacility.hoursMechanicalWalkthroughPerBuilding', r, [CFG + ' fullFacility.hoursMechanicalWalkthroughPerBuilding', CFG + ' history[5]']);
    est = await checkEstimate(S, 'full', '4 after the Full Facility hours');
    check(est.extras[0][1] === 10, '4 NUMBERS the walk-through line is 2 buildings x 5 h = 10 h (' + est.extras[0][1] + ')');
    await setEstType(S, u, 'bas');

    // 5 RELOAD
    const estBefore = await estOwner(S, 'bas');
    await S.reload(); await u.showApp(); await c.openProject(S, PID); await c.costEstimate(S);
    const estAfter = await estOwner(S, 'bas');
    check(JSON.stringify(estBefore) === JSON.stringify(estAfter), '5 RELOAD the breakdown is the same after a reload (total ' + estAfter.totalCost + ', ' + estAfter.totalHours + ' h)');
    est = await checkEstimate(S, 'bas', '5 RELOAD');
    const shown = await P.evaluate(() => ({ ot: document.querySelector('select[onchange*="auditEstSaveWorkbook("][onchange*="\'ot\'"]').value, st: document.querySelector('select[onchange*="auditEstSaveWorkbook("][onchange*="\'state\'"]').value, bond: document.querySelector('input[type=checkbox][onchange*="auditEstSaveWorkbook("]').checked, tax: document.querySelector('input[onchange*="auditEstSaveWorkbook("][onchange*="\'taxRate\'"]').value }));
    check(shown.ot === 'x1.5' && shown.st === 'Missouri' && shown.bond === true && shown.tax === '7.5', '5 RELOAD the workbook controls show the stored values: ' + JSON.stringify(shown));

    // 6 OUTPUTS: Export to Excel
    const xl = await downloadOf(S, () => L(S, 'button[onclick*="auditEstExportExcel"]').first().click());
    const wb = await readXlsx(xl.buf);
    const dash = wb.sheets.Dash || {};
    check(/^\d{4}-\d{2}-\d{2}-.*audit-estimate\.xlsx$/.test(xl.name) && wb.hasFullCalc, '6 OUTPUT Excel: ' + xl.name + ' is an xlsx with fullCalcOnLoad');
    const heldHours = Object.keys(dash).filter((a) => /^E\d+$/.test(a) && typeof dash[a] === 'number' && dash[a] > 0).map((a) => dash[a]).sort();
    const wantHours = Object.values(est.roleHours).sort();
    check(JSON.stringify(heldHours.slice(0, wantHours.length)) === JSON.stringify(wantHours) || wantHours.every((x) => heldHours.indexOf(x) >= 0), '6 OUTPUT Excel: the hours per role in the workbook ' + JSON.stringify(wantHours) + ' equal the breakdown (' + JSON.stringify(est.roleHours) + ')');
    check(Object.keys(dash).some((a) => typeof dash[a] === 'number' && Math.abs(dash[a] - est.totalCost) < 0.5), '6 OUTPUT Excel: a cell of the Dash sheet holds the total price ' + est.totalCost);
    check(Object.keys(dash).some((a) => typeof dash[a] === 'number' && Math.abs(dash[a] - est.labor) < 0.5), '6 OUTPUT Excel: a cell of the Dash sheet holds the labor total ' + est.labor);
    check(!/NaN|undefined|\[object/.test(JSON.stringify(wb.sheets)), '6 OUTPUT Excel: no NaN / undefined text in any cell');
    // Generate Proposal: the preview shows the price of the breakdown and writes nothing
    r = await u.act(async () => { await L(S, 'button[onclick*="auditEstGenerateProposal"]').first().click(); await sleep(2000); });
    u.expectNoChange('6 OUTPUT Generate Proposal opens the preview', r);
    const prop = await P.evaluate((price) => { const t = document.body.innerText.replace(/\s+/g, ' '); const f = (n) => '$' + Math.round(n).toLocaleString('en-US'); return { has: t.indexOf(f(price)) >= 0, price: f(price), title: (window._currentReportData && window._currentReportData._auditProposal && window._currentReportData._auditProposal.title) || '' }; }, est.proposalPrice);
    check(prop.has && /Audit/.test(prop.title), '6 OUTPUT the proposal preview shows the proposal price ' + prop.price + ' of the breakdown (title: ' + prop.title + ')');
    await P.evaluate(() => { if (typeof closeReportOverlay === 'function') closeReportOverlay(); document.querySelectorAll('.report-overlay,#reportOverlay').forEach((e) => e.remove()); });

    check(S.blockedRequests.length === 0, 'no request left the local server (' + S.blockedRequests.length + ' blocked' + (S.blockedRequests.length ? ': ' + S.blockedRequests.join(', ') : '') + ')');
    const errs = S.errors.concat(S.pageErrors).filter((e) => !/advisory/.test(e));
    check(errs.length === 0, 'no console or page error during the whole run (' + errs.slice(0, 2).join(' | ') + ')');
    void dumpStart; void fs;
  } finally {
    await S.close().catch(() => {});
    openS = null;
  }
}

process.on('SIGTERM', async () => { try { if (openS) await openS.close(); } catch (e) {} process.exit(1); });
(async () => {
  const srv = await lib.startServer(REPO);
  try { await main(srv); } finally { srv.close(); }
})().then(() => process.exit(h.done()), (e) => { console.log('FAIL: test crashed: ' + (e && e.stack || e)); h.done(); process.exit(1); });
