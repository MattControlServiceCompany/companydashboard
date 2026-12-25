// tools/verify-test-project.js: ONE command that opens every page of CompanyHub with the fake "Test Project", makes the outputs of that project and
// compares each number with the KNOWN ANSWERS (tools/test-project/answers.json, made by tools/test-project/answers.py from the seed values, never from site code).
//   node tools/verify-test-project.js [--only <part>[,<part>]]        parts: savings and bas (in this file), and one file tools/test-project/part-<name>.js for each other part
// A part file exports { layer(backup) (optional: adds its fake data to a copy of the seed), run(context) }; context = everything a part needs (see runPartFile).
// Needs CH_TMP_ROOT (tools/tmp-root.js) and NODE_PATH (playwright runtime), like every browser test. Run under the shared lock:
//   WT=<tree> bash <swarm>/run-v493-tests.sh test-project-savings
// Output folder (TP_OUT, default <CH_TMP_ROOT>/test-project-output; in the full gate an own folder for each part, deleted at the end): every PDF, Word, text dump, plus 2026-12-23-result.json and -result.txt
//   with "N of M features proven", the features that fail and the features not covered (each with its reason).
// Each part is under 240 s. A part is a function below; it reports a feature id with rec(id, ok, detail). A feature that no part reports keeps its
// state "not covered" from features.json (with the reason written there): no feature is left out in silence.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const lib = require('./section-test-lib.js');
const c13 = require('./section-s13-common.js');
const build = require('./test-project/build.js');
const shownTextCheck = require('./test-project/shown-text.js');
const { WRONG_ANSWERS, knownValue, answerSeed } = require('./test-project/known-value.js');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const TMP = require('./tmp-root.js');
const IN_GATE = !!process.env.CH_GATE_TAG && !process.env.TP_OUT; // parts run at the same time there, and nothing may stay
const OUT = process.env.TP_OUT || (IN_GATE ? TMP.mkTmpDir('test-project-') : path.join(TMP.tmpRoot(), 'test-project-output'));
const dropOutput = () => { if (IN_GATE) TMP.rmTmp(OUT); };
fs.mkdirSync(OUT, { recursive: true });
const PID = build.PROJECT_ID;
const argOnly = (() => { const i = process.argv.indexOf('--only'); return i > 0 ? process.argv[i + 1].split(',') : (process.env.TP_PART ? process.env.TP_PART.split(',') : null); })();

// ---- the known answers: the seed is saved, answers.py reads it, nothing else ----
const seedFile = path.join(OUT, '2026-12-23-seed.json');
const answersFile = path.join(OUT, '2026-12-23-answers.json');
const backup = build.buildTestProject();
// The known answers are made from answerSeed(seed), the site gets the seed itself. With TP_BREAK=1 the two differ: every check must then FAIL (tools/test-project/known-value.js).
fs.writeFileSync(seedFile, JSON.stringify(answerSeed(backup)));
const py = spawnSync('python', ['-I', path.join(__dirname, 'test-project', 'answers.py'), seedFile, answersFile], { encoding: 'utf8' });
if (py.status !== 0) { console.error(py.stderr || py.stdout); process.exit(2); }
const known = JSON.parse(fs.readFileSync(answersFile, 'utf8'));
const answer = (id) => { const a = known.answers.find((x) => x.id === id); if (!a) throw new Error('no answer ' + id); return a; };
// The Q3 report adds the Q2 figure to its "Savings billed to date", so the planted missing bill (G2 May 2026) blocks Q3 too (reportMissingInputs, earlier
// quarters). The Q3 CONTENT is therefore checked on the second small case: the same project with that one bill present. Its answers come from answers.py on that seed.
const backupComplete = build.buildTestProject({ fillMissingBill: true });
const seedCompleteFile = path.join(OUT, '2026-12-23-seed-complete.json');
const answersCompleteFile = path.join(OUT, '2026-12-23-answers-complete.json');
fs.writeFileSync(seedCompleteFile, JSON.stringify(answerSeed(backupComplete)));
const pyComplete = spawnSync('python', ['-I', path.join(__dirname, 'test-project', 'answers.py'), seedCompleteFile, answersCompleteFile], { encoding: 'utf8' });
if (pyComplete.status !== 0) { console.error(pyComplete.stderr || pyComplete.stdout); process.exit(2); }
const knownComplete = JSON.parse(fs.readFileSync(answersCompleteFile, 'utf8'));
const committed = path.join(__dirname, 'test-project', 'answers.json');
const answersFresh = fs.existsSync(committed) && JSON.stringify(JSON.parse(fs.readFileSync(committed, 'utf8'))) === JSON.stringify(known);

const features = JSON.parse(fs.readFileSync(path.join(__dirname, 'test-project', 'features.json'), 'utf8')).features;
const results = {}; // feature id -> { ok, detail }
const rec = (id, ok, detail) => {
  if (!features.some((f) => f.id === id)) throw new Error('feature ' + id + ' is not in features.json');
  const prev = results[id];
  results[id] = { ok: (prev ? prev.ok : true) && !!ok, detail: ((prev && prev.detail) ? prev.detail + ' | ' : '') + (detail || '') };
  console.log((ok ? '  PASS ' : '  FAIL ') + id + (detail ? ': ' + detail : ''));
};
const defects = [];

// ---- helpers ----
const squash = (t) => String(t).replace(/\s+/g, ' ');
const parseMoney = (s) => parseFloat(String(s).replace(/[\u2212\u2013]/g, '-').replace(/[$,%\s]/g, ''));
const hasAny = (text, strings) => strings.some((s) => text.includes(s));
function hygiene(label, text) {
  const bad = [];
  [[/Price needed/i, 'Price needed'], [/\bTBD\b/, 'TBD'], [/\bNaN\b/, 'NaN'], [/\bundefined\b/, 'undefined'], [/lorem ipsum/i, 'lorem'], [/\[object Object\]/, '[object Object]'], [/(^|[^\d.,$])\$0(?![\d.,])/, '$0 amount']]
    .forEach(([re, name]) => { const m = re.exec(text); if (m) bad.push(name + ' near "' + text.slice(Math.max(0, m.index - 40), m.index + 30).replace(/\s+/g, ' ') + '"'); });
  return bad;
}
// the rows of the Meter Performance table now on screen: [[cell, cell, ...], ...]
const perfRows = (P) => P.evaluate(() => {
  const t = document.querySelector('#perf-table-wrap table');
  return t ? [...t.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.innerText.trim())) : [];
});

// ======================================================================= PART savings
async function partSavings(S, srv) {
  const P = S.page;
  const rowsOfAnswers = known.rows;
  await S.restore(backup);
  await S.takeWrites();
  S.results.length = 0;
  if (WRONG_ANSWERS) S.loadErrors.push('planted load error');
  const u = c13.ui(S, { check() {} });
  await u.init();
  await u.showApp();
  rec('boot.load', S.loadErrors.length === 0, S.loadErrors.slice(0, 2).join(' | ') || 'no console or page error during load');

  // ---- opening pages: every sidebar view, project tab, section, Utility Data building and meter tab; nothing is written, no error ----
  const VIEWS = ['home', 'projects', 'utility', 'pdf', 'drawings', 'specs', 'webctrl', 'trendgraphs', 'vavcheck', 'ems'];
  const SECTIONS = ['matrix', 'facility-audit', 'setpoints', 'bas-trends', 'bas-alarms', 'overview', 'contacts', 'hours', 'docs', 'estimate', 'budget'];
  const METER_TABS = ['bills', 'norm', 'baseline', 'stats', 'perf', 'pipeline'];
  const opens = [];
  // planted: the page logs an error and writes data all the time while the views open
  if (WRONG_ANSWERS) await P.evaluate(() => { window.__plantedFault = setInterval(() => { console.error('planted page error'); DB.set('en_planted_write', Date.now()); }, 40); });
  for (const v of VIEWS) opens.push(await S.open('view:' + v, (id) => sv(id, document.querySelector(`.s-item[onclick*="'${id}'"]`)), v));
  const viewRec = {};
  VIEWS.forEach((v, i) => { viewRec[v] = opens[i]; });
  await S.open('openDetail', (id) => openDetail(id), PID);
  const tabs = await P.evaluate(() => [...document.querySelectorAll('#pdTabBar button[data-tab]')].map((b) => b.dataset.tab));
  const tabRec = {};
  for (const t of tabs) tabRec[t] = await S.open('tab:' + t, (tab) => sPTab(tab, document.querySelector(`#pdTabBar button[data-tab="${tab}"]`)), t);
  const secRec = {};
  for (const s of SECTIONS) secRec[s] = await S.open('section:' + s, (x) => { const r = projTabResolve(x); sPTab(r.tab, null, x); }, s);
  await S.open('view:utility', () => sv('utility', document.querySelector(`.s-item[onclick*="'utility'"]`)));
  await S.open('udSelectProj', (id) => udSelectProj(id), PID);
  const meterRec = {};
  const blds = { bTpOne: ['mTpElec1', 'mTpGas1', 'mTpProp1', 'mTpWater1'], bTpTwo: ['mTpElec2', 'mTpGas2'] };
  const perfByMeter = {};
  for (const [bid, mids] of Object.entries(blds)) {
    await S.open('udSelectBldg ' + bid, (id) => udSelectBldg(id), bid);
    for (const fn of ['toggleBldgStatsPanel', 'toggleBldgPerfPanel', 'toggleBldgSavProjPanel']) await S.open(fn + ' ' + bid, (n) => window[n](), fn);
    for (const mid of mids) {
      await S.open('udSelectMeter ' + mid, (id) => udSelectMeter(id), mid);
      for (const tab of METER_TABS) {
        meterRec[mid + ':' + tab] = await S.open(mid + ' tab:' + tab, (tb) => maSetTab(tb), tab);
        if (tab === 'perf') perfByMeter[mid] = await perfRows(P);
      }
    }
  }
  if (WRONG_ANSWERS) await P.evaluate(() => clearInterval(window.__plantedFault));
  const okOf = (r) => r.ok;
  const failsOf = (map) => Object.entries(map).filter(([, r]) => !r.ok).map(([k, r]) => lib.describe(r)).slice(0, 3).join(' ; ');
  const FEAT_VIEW = { home: 'page.home', projects: 'page.projects', utility: 'page.utility-data', pdf: 'page.pdf-bills', drawings: 'page.drawings', specs: 'page.specs', webctrl: 'page.webctrl', trendgraphs: 'page.trend-graphs', vavcheck: 'page.vav-check', ems: 'page.ems-leads' };
  VIEWS.forEach((v) => rec(FEAT_VIEW[v], okOf(viewRec[v]), okOf(viewRec[v]) ? 'opens, no error, no write' : lib.describe(viewRec[v])));
  const FEAT_TAB = { dashboard: 'tab.dashboard', utility: 'tab.utility', 'eq-matrix': 'tab.eq-matrix', hvacload: 'tab.hvacload', savings: 'tab.savings', energygfx: 'tab.energygfx', district: 'tab.calendar', 'cost-estimate': 'tab.cost-estimate', settings: 'tab.settings' };
  tabs.forEach((t) => { if (FEAT_TAB[t]) rec(FEAT_TAB[t], okOf(tabRec[t]), okOf(tabRec[t]) ? 'opens, no error, no write' : lib.describe(tabRec[t])); });
  const FEAT_SEC = { matrix: 'section.matrix', 'facility-audit': 'section.facility-audit', setpoints: 'section.setpoints', 'bas-trends': 'section.bas-trends', 'bas-alarms': 'section.bas-alarms', overview: 'section.overview', contacts: 'section.contacts', hours: 'section.hours', docs: 'section.documents', estimate: 'section.estimate', budget: 'section.budget' };
  SECTIONS.forEach((s) => rec(FEAT_SEC[s], okOf(secRec[s]), okOf(secRec[s]) ? 'opens, no error, no write' : lib.describe(secRec[s])));
  METER_TABS.forEach((tb) => {
    const mine = Object.entries(meterRec).filter(([k]) => k.endsWith(':' + tb));
    rec('utility.meter-tab.' + tb, mine.every(([, r]) => r.ok), mine.every(([, r]) => r.ok) ? mine.length + ' meters open, no error, no write' : failsOf(Object.fromEntries(mine)));
  });
  const writes = S.results.filter((r) => r.writes.length);
  rec('rule.open-writes-nothing', writes.length === 0, writes.length ? writes.slice(0, 3).map(lib.describe).join(' ; ') : S.results.length + ' opens, no data write');

  // ---- Meter Performance table of each meter vs the known meter-month savings ----
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const wrongCells = [];
  let cellsChecked = 0;
  for (const [mid, trs] of Object.entries(perfByMeter)) {
    const byLabel = {};
    trs.forEach((cells) => { byLabel[cells[0] === 'TOTAL' ? 'Total' : cells[0]] = cells; });
    rowsOfAnswers.filter((r) => r.meter === mid).forEach((r) => {
      const cells = byLabel[MON[+r.ym.slice(5) - 1] + ' ' + r.ym.slice(0, 4)];
      cellsChecked++;
      const shown = cells ? parseMoney(cells[cells.length - 1]) : NaN;
      if (!cells || !(Math.abs(shown - r.dollars) <= 0.0051)) wrongCells.push(mid + ' ' + r.ym + ' page ' + (cells ? cells[cells.length - 1] : 'no row') + ' expected ' + r.dollars.toFixed(2));
    });
    const tot = known.answers.find((a) => a.id === 'sum.' + mid);
    if (tot) {
      const row = byLabel.Total;
      const shown = row ? parseMoney(row[row.length - 1]) : NaN;
      cellsChecked++;
      if (!(Math.abs(shown - tot.value) <= 0.0051)) wrongCells.push(mid + ' Total page ' + (row ? row[row.length - 1] : 'no row') + ' expected ' + tot.value.toFixed(2));
    }
    // months with no bill (G2 May) must have no savings row; months that are not in the answers must show no savings
    if (mid === 'mTpGas2') {
      cellsChecked++;
      if (byLabel['May 2026'] && Math.abs(parseMoney(byLabel['May 2026'][byLabel['May 2026'].length - 1])) > 0.005) wrongCells.push('mTpGas2 May 2026 shows savings but has no bill');
    }
  }
  fs.writeFileSync(path.join(OUT, '2026-12-23-perf-cells.json'), JSON.stringify(perfByMeter, null, 1));
  rec('utility.meter-performance', wrongCells.length === 0, wrongCells.length ? wrongCells.slice(0, 6).join(' ; ') : cellsChecked + ' cells (58 meter-months + totals) equal the known savings');
  rec('planted.rate-change', (() => { const r = perfByMeter.mTpElec1.find((c) => c[0] === 'Jul 2026'); const q = perfByMeter.mTpElec1.find((c) => c[0] === 'Jun 2026'); return !!(r && q && r[6] === knownValue('$0.06600') && q[6] === '$0.06000'); })(), 'E1 kWh rate shows 0.06000 in Jun and 0.06600 in Jul');
  rec('planted.demand-change', (() => { const r = perfByMeter.mTpElec1.find((c) => c[0] === 'Aug 2026'); return !!(r && parseMoney(r[12]) === knownValue(-170)); })(), 'E1 kW saving of Aug 2026 is -$170.00 = (286 - 306) x 8.50');
  const rowWithNoBill = perfByMeter.mTpGas2.find((c) => c[0] === (WRONG_ANSWERS ? 'Apr 2026' : 'May 2026'));
  rec('planted.missing-bill', !(rowWithNoBill && parseMoney(rowWithNoBill.slice(-1)[0]) !== 0), 'G2 May 2026 has no bill and no savings');
  rec('planted.estimated-bill', !wrongCells.some((w) => w.startsWith('mTpElec2 2026-03')), 'E2 March 2026 (estimated = true) is computed from its values like the other months');

  // ---- Home page: Savings to Date ----
  await S.open('home again', () => sv('home', document.querySelector(`.s-item[onclick*="'home'"]`)));
  const homeText = squash(await P.evaluate(() => document.getElementById('view-home').innerText));
  const toDate = answer('sum.allrows');
  fs.writeFileSync(path.join(OUT, '2026-12-23-home.txt'), homeText);
  rec('home.savings-to-date', hasAny(homeText, toDate.strings), 'Home "Savings to Date" must show ' + toDate.strings[0] + ' (sum of all meter-months)');

  // ---- Quarterly reports: Q1 (full), Q3 (full), Q2 (blocked) ----
  const R = c13.rpt(S, { check() {} });
  await R.openMeetings(PID);
  const blockedBy = async (quarter) => {
    await R.openBuilder(PID);
    await R.pickPeriod(2026, quarter);
    await P.click('#reportGenModal button:has-text("Generate Preview")');
    // the answer of the site: the blocked message or the open report
    await P.waitForFunction(() => { const message = document.getElementById('rptV2BlockedMsg'), report = document.getElementById('reportPreviewContainer'); return (message && message.style.display !== 'none' && message.innerText.trim()) || (report && getComputedStyle(report).display !== 'none'); }, null, { timeout: 60000 });
    const msg = await P.evaluate(() => { const e = document.getElementById('rptV2BlockedMsg'); return e && e.style.display !== 'none' ? e.innerText : ''; });
    const open = await P.evaluate(() => { const e = document.getElementById('reportPreviewContainer'); return !!e && getComputedStyle(e).display !== 'none'; });
    const warn = await P.evaluate(() => { const e = document.getElementById('rptV2CoverageWarning'); return e ? e.innerText : ''; });
    return { msg, open, warn };
  };
  for (const q of ['Q1', 'Q3']) {
    if (q === 'Q3') {
      // Q2 is blocked by its own missing bill; Q3 is blocked because its "Savings billed to date" counts Q2 (the earlier quarter).
      if (WRONG_ANSWERS) { await S.restore(backupComplete); await S.takeWrites(); await R.openMeetings(PID); } // planted: no bill is missing, so nothing blocks the reports
      const q2 = await blockedBy(2);
      if (q2.open) { await R.closePreview(); await R.openMeetings(PID); }
      rec('report.quarterly-q2.blocked', !q2.open && /bill/i.test(q2.msg), q2.open ? 'a report was built although the G2 bill of May 2026 is missing' : 'blocked: "' + q2.msg.replace(/\s+/g, ' ').slice(0, 90) + '"');
      await P.evaluate(() => document.getElementById('reportGenModal').classList.remove('open'));
      const q3 = await blockedBy(3);
      if (q3.open) { await R.closePreview(); await R.openMeetings(PID); }
      rec('report.quarterly-q3.blocked-by-earlier-quarter', !q3.open && /Gas Test Building 2 May 2026/.test(q3.msg) && /earlier quarters/.test(q3.msg), q3.open ? 'Q3 was built although the Q2 bill of G2 (May 2026) is missing' : 'blocked: "' + q3.msg.replace(/\s+/g, ' ').slice(0, 160) + '"');
      rec('report.quarterly-q3.dialog-names-gap', /Gas Test Building 2 May 2026/.test(q3.warn + ' ' + q3.msg), 'the dialog line names the bill: "' + (q3.warn || q3.msg).replace(/\s+/g, ' ').slice(0, 160) + '"');
      await P.evaluate(() => document.getElementById('reportGenModal').classList.remove('open'));
      // the second small case: the one missing bill is present, so Q3 can be made and its content checked against the answers of that seed
      await S.restore(backupComplete);
      await S.takeWrites();
      await R.openMeetings(PID);
    }
    const knownNow = q === 'Q3' ? knownComplete : known;
    await R.openBuilder(PID);
    await R.pickPeriod(2026, +q[1]);
    await R.generate();
    const sc = await R.screen('#rptPreviewPages', false);
    const preview = squash(sc.texts.join('\n'));
    const word = await R.download('#rptPreviewToolbar button', 'Download Word');
    const pdf = await R.download('#rptPreviewToolbar button', 'Download PDF');
    fs.writeFileSync(path.join(OUT, '2026-12-23-quarterly-' + q + '.docx'), word.buf);
    fs.writeFileSync(path.join(OUT, '2026-12-23-quarterly-' + q + '.pdf'), pdf.buf);
    const wt = squash((await c13.docxText(word.buf)).text);
    const pdfRead = await c13.pdfText(pdf.buf);
    const pt = squash(pdfRead.text);
    fs.writeFileSync(path.join(OUT, '2026-12-23-quarterly-' + q + '-preview.txt'), preview);
    fs.writeFileSync(path.join(OUT, '2026-12-23-quarterly-' + q + '-word.txt'), wt);
    fs.writeFileSync(path.join(OUT, '2026-12-23-quarterly-' + q + '-pdf.txt'), pt);
    const outputs = { preview, word: wt, pdf: pt };
    const want = knownNow.answers.filter((a) => a.id.startsWith('sav.' + q + '.') || a.id.startsWith('use.' + q + '.') || a.id.startsWith('kw.' + q + '.') || a.id === 'target.' + q || a.id.startsWith('eui.annualized.' + q + '.'));
    for (const [kind, text] of Object.entries(outputs)) {
      const miss = [];
      want.forEach((a) => {
        const strings = a.id.startsWith('use.') ? (a.strings.concat(a.eui_strings || [])) : a.strings;
        // a use answer holds three numbers: every one must be in the text
        if (a.id.startsWith('use.')) {
          [a.value.kwh, a.value.therms, a.value.gallons].forEach((v, i) => { const s = Math.round(v).toLocaleString('en-US'); if (v > 0 && !text.includes(s)) miss.push(a.id + ' ' + ['kWh', 'therms', 'gal'][i] + ' ' + s); });
          if (!hasAny(text, a.eui_strings)) miss.push(a.id + ' EUI ' + a.eui_strings[0]);
        } else if (!hasAny(text, strings)) miss.push(a.id + ' ' + strings[0]);
      });
      rec('report.quarterly-' + q.toLowerCase() + '.' + kind, miss.length === 0, miss.length ? miss.length + ' known numbers missing: ' + miss.slice(0, 5).join(' ; ') : want.length + ' known answers found');
    }
    if (q === 'Q1') {
      const base = knownNow.answers.filter((a) => /^(baseline\.|eui\.baseline\.)/.test(a.id) && !/Water/.test(a.id) && a.id !== 'baseline.mTpWater1');
      ['word', 'pdf'].forEach((kind) => {
        const text = kind === 'word' ? wt : pt;
        const miss = base.filter((a) => !hasAny(text, a.strings)).map((a) => a.id + ' ' + a.strings[0]);
        rec('report.quarterly-q1.baseline-eui', miss.length === 0, kind + ': ' + (miss.length ? miss.length + ' missing: ' + miss.slice(0, 4).join(' ; ') : base.length + ' baseline use and EUI answers found'));
      });
      const ann = knownNow.answers.filter((a) => a.id.startsWith('eui.annualized.Q1.'));
      const missA = ann.filter((a) => !hasAny(wt, a.strings) || !hasAny(pt, a.strings)).map((a) => a.id + ' ' + a.strings[0]);
      rec('report.quarterly-q1.annualized-eui', missA.length === 0, missA.length ? missA.length + ' missing: ' + missA.join(' ; ') : ann.length + ' annualized EUI answers found in Word and PDF');
    }
    const bad = c13.pageNumberProblems(pdfRead).concat(hygiene(q, WRONG_ANSWERS ? pt + ' TBD ' : pt), hygiene(q, wt).map((x) => 'word: ' + x));
    rec('rule.client-file-clean.quarterly-' + q.toLowerCase(), bad.length === 0, bad.length ? bad.slice(0, 3).join(' ; ') : 'no blank-word, TBD, NaN, undefined, $0');
    if (bad.length) defects.push('Quarterly ' + q + ' client file text: ' + bad.join(' ; '));
    await R.closePreview();
    await R.openMeetings(PID);
  }
  rec('rule.answers-file-current', answersFresh, answersFresh ? 'tools/test-project/answers.json equals the fresh answers' : 'tools/test-project/answers.json is OLD: run python -I tools/test-project/answers.py <seed> to renew it');
  return { opens: S.results.length };
}

// ======================================================================= PART bas: the planted AHU trend file, imported through the real window
async function partBas(S, srv) {
  const P = S.page;
  const s10 = require('./section-s10-common.js');
  await S.restore(backup);
  await S.takeWrites();
  S.results.length = 0;
  await c13.ui(S, { check() {} }).showApp();
  if (WRONG_ANSWERS) known.answers.filter((a) => a.id.startsWith('trend.AHU-1.')).forEach((a) => { a.value = knownValue(a.value); a.strings = a.strings.map(() => String(a.value)); });
  const days = s10.daysFrom('2026-02-02', 14);
  const file = s10.trendCsv(days, {});
  fs.writeFileSync(path.join(OUT, '2026-12-23-trend-ahu-1.csv'), file.text);
  await P.evaluate((id) => openDetail(id), PID);
  await P.waitForTimeout(500);
  await P.click('.pdt[data-tab="eq-matrix"]');
  await P.click('.ptpill[data-sub="bas-trends"]');
  await P.waitForTimeout(600);
  await P.locator('#ptab-bas-trends button:has-text("Import Trend Data")').filter({ visible: true }).click();
  await P.waitForSelector('#bt-modal');
  await P.setInputFiles('#bt-file-input', { name: 'test-ahu-1.csv', mimeType: 'text/csv', buffer: Buffer.from(file.text) });
  await P.waitForSelector('#bt-col-tbody tr');
  await P.selectOption('#bt-bldg-sel', 'bTpOne');
  await P.fill('#bt-equip-tag', 'ahu 1');
  await P.click('#bt-import-btn');
  await P.waitForSelector('#bt-import-result div', { timeout: 30000 });
  const res = squash(await P.evaluate(() => document.getElementById('bt-import-result').innerText));
  fs.writeFileSync(path.join(OUT, '2026-12-23-trend-import-result.txt'), res);
  const miss = known.answers.filter((a) => a.id.startsWith('trend.AHU-1.') && a.id !== 'trend.AHU-1.days').filter((a) => ({ afterHours: !res.includes(a.strings[0] + ' hours after-hours'), shc: !res.includes(a.strings[0] + ' hours simultaneous'), economizer: !res.includes(a.strings[0] + ' hours economizer'), setpointDeviation: false })[a.id.split('.')[2]]).map((a) => a.id + ' ' + a.strings[0]);
  const daysOk = known.answers.find((a) => a.id === 'trend.AHU-1.days').strings.every((x) => res.includes(x));
  rec('bas.trends-import', miss.length === 0 && daysOk, miss.length || !daysOk ? 'result text "' + res.slice(0, 160) + '" lacks: ' + miss.join(' ; ') : 'result: ' + res.slice(0, 120));
  
  await P.click('#bt-modal .modal-ftr button:has-text("Done")').catch(() => {});
  await P.waitForTimeout(700);
  await P.locator('#ptab-bas-trends .bt-stab[data-tab="faults"]').filter({ visible: true }).click();
  await P.waitForTimeout(600);
  const table = await P.evaluate(() => ({ heads: [...document.querySelectorAll('#bt-fault-table-wrap thead th')].map((t) => t.innerText.trim()), rows: [...document.querySelectorAll('#bt-fault-table-wrap tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim())) }));
  fs.writeFileSync(path.join(OUT, '2026-12-23-trend-faults-table.json'), JSON.stringify(table, null, 1));
  const iHours = table.heads.findIndex((h) => /hour|hrs/i.test(h));
  const iType = table.heads.findIndex((h) => /type|fault/i.test(h));
  const TYPE_KEY = { 'After-Hours Operation': 'afterHours', 'Simultaneous Heating and Cooling': 'shc', 'Economizer Miss': 'economizer', 'Setpoint Deviation': 'setpointDeviation' };
  const got = { afterHours: 0, shc: 0, economizer: 0, setpointDeviation: 0 };
  table.rows.forEach((r) => { const k = TYPE_KEY[r[iType]]; if (k) got[k] += parseFloat(r[iHours]) || 0; });
  const bad = Object.keys(got).filter((k) => Math.abs(got[k] - answer('trend.AHU-1.' + k).value) > 0.05).map((k) => k + ' page ' + got[k] + ' expected ' + answer('trend.AHU-1.' + k).value);
  rec('bas.trends-faults', iHours >= 0 && iType >= 0 && bad.length === 0, bad.length ? bad.join(' ; ') : 'hours by type from ' + table.rows.length + ' fault rows equal the planted hours');
  const wr = S.results.filter((r) => r.writes.length);
  return { rows: table.rows.length };
}

// ======================================================================= run
const PARTS = { savings: partSavings, bas: partBas };
function runPartFile(file) {
  return async (S, srv) => {
    const part = require(file);
    const partBackup = JSON.parse(JSON.stringify(backup));
    if (part.layer) part.layer(partBackup);
    await part.run({ S, page: S.page, srv, backup: partBackup, answerSeed, known, answer, rec, defects, lib, c13, build, PID, OUT, squash, parseMoney, hasAny, hygiene });
  };
}
fs.readdirSync(path.join(__dirname, 'test-project')).filter((name) => /^part-[a-z0-9-]+\.js$/.test(name)).forEach((name) => {
  PARTS[name.slice(5, -3)] = runPartFile(path.join(__dirname, 'test-project', name));
});
(async () => {
  const names = argOnly || Object.keys(PARTS);
  const srv = await lib.startServer(REPO);
  const S = await lib.openApp('tp-' + names.join('-'), REPO, srv.base);
  const shownText = await shownTextCheck.watch(S.page); // every text that the page shows while the parts run
  const t0 = Date.now();
  const stop = async () => { try { await S.close(); } catch (e) {} srv.close(); dropOutput(); process.exit(1); };
  process.on('SIGTERM', stop);
  let stopped = '';
  try {
    for (const n of names) {
      if (!PARTS[n]) { console.log('part ' + n + ' is not built yet (features.json lists its features as not covered)'); continue; }
      console.log('[part ' + n + ']');
      await PARTS[n](S, srv);
    }
    if (WRONG_ANSWERS) await shownText.plantCutWord();
    const shortened = await shownText.judge();
    rec('rule.no-shortened-words', shortened.ok, shortened.detail);
  } catch (e) {
    stopped = String(e && e.message || e).split('\n')[0];
    console.log('PART ERROR: ' + (e && e.stack || e));
    rec('boot.load', false, 'a part threw: ' + String(e && e.message).slice(0, 200));
  } finally { await S.close(); srv.close(); }
  if (WRONG_ANSWERS) {
    const blind = features.filter((f) => results[f.id] && results[f.id].ok).map((f) => f.id);
    console.log(stopped ? 'CONTROL FAIL: the run stopped before the last check: ' + stopped : blind.length ? 'CONTROL FAIL: ' + blind.length + ' check(s) pass with a wrong known answer: ' + blind.join(', ') : 'CONTROL PASS: every check of the run fails with a wrong known answer');
  }
  const summary = { seconds: Math.round((Date.now() - t0) / 1000), answersFileEqualsCommitted: answersFresh, parts: names, proven: [], fails: [], notCovered: [], defects };
  features.forEach((f) => {
    const r = results[f.id];
    if (r) (r.ok ? summary.proven : summary.fails).push({ id: f.id, what: f.what, detail: r.detail });
    else summary.notCovered.push({ id: f.id, what: f.what, why: f.why || 'no check yet' });
  });
  const line = summary.proven.length + ' of ' + features.length + ' features proven';
  fs.writeFileSync(path.join(OUT, '2026-12-23-result.json'), JSON.stringify(summary, null, 1));
  fs.writeFileSync(path.join(OUT, '2026-12-23-result.txt'), [line, 'answers.json equals the fresh answers: ' + answersFresh, '', 'FAILS (' + summary.fails.length + ')', ...summary.fails.map((f) => '  ' + f.id + ' - ' + f.detail), '', 'NOT COVERED (' + summary.notCovered.length + ')', ...summary.notCovered.map((f) => '  ' + f.id + ' - ' + f.why)].join('\n'));
  console.log(line + '; ' + summary.fails.length + ' fail; ' + summary.notCovered.length + ' not covered; output ' + OUT);
  dropOutput();
  process.exit(summary.fails.length ? 1 : 0);
})();
