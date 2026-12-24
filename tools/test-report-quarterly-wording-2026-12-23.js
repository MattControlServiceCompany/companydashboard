// Browser test (2026-12-23): the quarterly report of the Test Project (fake data, known answers) says each thing once and says it true.
//   B  propane: the gallons spread over the days since the previous delivery are "used"; the deliveries dated in the quarter are "delivered"
//      (page "Propane Meters": 3 deliveries, 139 gal; the use of the quarter is 154 gal: tools/test-project/build.js, answers.py)
//   C  no Energy Savings measure = no target: no target column, row, sentence, status word, term or "$0" target
//   D  "District share" only when the client name says it is a school district ("USD" or "School District"); else "Client share"
//   E  a section with nothing to say (set points with no BAS log, a commodity with no data) is left out, with its line in the contents
// Real report code (generateReportHTML) in a headless Chromium on a local copy of the site; nothing is written outside the browser profile.
// Run under the shared lock: WT=<tree> bash <swarm>/run-v493-tests.sh test-report-quarterly-wording-2026-12-23
// APP_ROOT=<tree> runs the test on another tree (the proof that it fails before the fix).
'use strict';
const path = require('path');
const fs = require('fs');
const http = require('http');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(REPO, 'tools', 'launch-browser.js'));
const build = require(path.join(__dirname, 'test-project', 'build.js'));
let fail = 0;
const check = (name, ok, detail) => {
  if (!ok) fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' ' + (detail || '')));
};

async function reportPages(page, base, seed, quarter) {
  await page.goto(base + '/energy-department.html');
  await page.waitForFunction(() => window.__siteUI, null, { timeout: 60000 });
  const nav2 = page.waitForNavigation({ waitUntil: 'load' });
  nav2.catch(() => {});
  await page.evaluate((data) => window.__siteUI.restoreData(data, { mode: 'replace', confirm: true, safetyCopy: false }), seed);
  await nav2;
  for (let i = 0; i < 200; i++) {
    await page.waitForTimeout(300);
    if (await page.evaluate(() => DB.isReady() && !DB.hasPendingWrites() && (DB.get('en_projects', []) || []).length > 0)) break;
  }
  await page.waitForTimeout(1500);
  await page.evaluate(() => { const l = document.getElementById('loginScreen'); if (l) l.remove(); const q = document.getElementById('qsOverlay'); if (q) q.remove(); document.getElementById('app').classList.add('visible'); });
  return page.evaluate((q) => {
    const p = projects[0];
    const d = collectReportData(p.id, null, '2026-11-05', 'quarterly', { year: 2026, quarter: q }, null);
    window._currentReportData = d;
    const secs = {};
    REPORT_SECTIONS.forEach((s) => (secs[s.key] = true));
    const html = generateReportHTML(d, secs);
    _showPreview({ reportType: 'quarterly', clientName: p.client || p.name, periodLabel: 'Q' + q + ' 2026', projId: p.id, sections: Object.keys(secs) }, html);
    return [...document.querySelectorAll('#rptPreviewPages .rpt-page')].map((pg) => pg.innerText);
  }, quarter);
}
const flat = (pages) => pages.join('\n').replace(/\s+/g, ' ');

(async () => {
  const srv = http.createServer((q, r) => {
    const f = path.join(REPO, decodeURIComponent(q.url.split('?')[0]));
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' }[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(r);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const ctx = await launchBrowser('wording', { viewport: { width: 1920, height: 1080 } });
  try {
    const page = await ctx.newPage();
    await page.route(/\/\.netlify\/|supabase\.|netlify\.app|weatherdatadepot\./i, (r) => r.abort());
    page.on('pageerror', (e) => console.log('PAGEERR', e.message));

    console.log('--- Test Project Q3 with its measure (a target), every bill present ---');
    const withTarget = await reportPages(page, base, build.buildTestProject({ fillMissingBill: true }), 3);
    let text = flat(withTarget);
    check('B: the use of the quarter is "Propane used (gal)"', /Propane used \(gal\)/.test(text) && !/Propane delivered \(gal\)/.test(text), 'used=' + /Propane used \(gal\)/.test(text) + ' delivered=' + /Propane delivered \(gal\)/.test(text));
    check('B: the Propane Meters table says the 139 gal of the 3 deliveries are "Delivered"', /Deliveries \(count\)[^]*?Delivered[^]*?Propane, Acct# \d+ 3 139 gal/.test(text), (/Propane Meters.{0,300}/.exec(text) || [''])[0]);
    check('B: the Monthly Use table header reads "Propane used baseline (gal)" (no "Propaned")', /Propane used baseline \(gal\)/.test(text) && !/Propaned/.test(text), 'header=' + /Propane used baseline \(gal\)/.test(text) + ' propaned=' + /Propaned/.test(text));
    check('B: the use 154 gal is in the report', /\b154\b/.test(text));
    check('B: Appendix A defines both words', /Propane used is the gallons of each delivery spread over the days since the previous delivery/.test(text) && /Propane delivered is the gallons of the deliveries dated in the period/.test(text));
    check('B: no cell is "delivered" over a spread number: monthly use headers say used', !/Propane delivered (baseline|actual)/i.test(text) && !/(Baseline|Actual) delivered gal/i.test(text), (/(.{30}delivered (baseline|actual).{30})/i.exec(text) || [''])[0]);
    check('C: with a target the report keeps its target words', /Allocated Target/i.test(text) && /Target cost/.test(text) && /Savings to Date vs Projected/.test(text));
    check('D: Test Client is not known to be a school district: "Client share"', /Client share \(40%\)/.test(text) && !/District/.test(text), (/.{20}District.{20}/.exec(text) || [''])[0]);
    check('E: the contents has no set point line and no page says "No set point"', !/BAS Set Points/.test(text) && !/No set point or schedule data/.test(text));
    const siteNote = await page.evaluate(() => document.getElementById('rptPreviewNotes').textContent);
    check('E: the site names the section that is not in the report, above the preview', /Not in the report, no data in this period: .*BAS Set Points & Schedules/.test(siteNote), siteNote);
    check('E: "No approved baseline changes" (a true statement) stays', /No approved baseline changes in Q3 2026/.test(text));

    console.log('--- the same project without an Energy Savings measure: no target ---');
    const noTarget = await reportPages(page, base, build.buildTestProject({ fillMissingBill: true, noMeasures: true }), 3);
    text = flat(noTarget);
    const hits = (re) => (text.match(re) || []).slice(0, 4).join(' | ');
    check('C: no word "target" anywhere', !/target/i.test(text), hits(/.{30}target.{30}/gi));
    check('C: no "Projected" column or table', !/Projected/.test(text), hits(/.{20}Projected.{20}/g));
    check('C: no "On Track" or "Below Target" status', !/On Track|Below Target/i.test(text), hits(/On Track|Below Target/gi));
    check('C: no "(billed + targets)" column', !/billed \+ targets/.test(text));
    check('C: no "$0" amount without a digit after it', !/(^|[^\d.,$])\$0(?![\d.,])/.test(text), hits(/.{25}(^|[^\d.,$])\$0(?![\d.,]).{15}/g));
    check('C: the savings still print (Q3 measured $236)', /\$236/.test(text));
    // the contract of the Test Project starts on 2025-12-17: Q3 2026 is contract year 1 on every day the test runs
    check('C: the Contract to Date table has the Savings billed column', /Contract year 1 Savings billed/.test(text), hits(/Contract year \d.{60}/g));
    check('C: each building result says what it is (Saved), not a target word', /Saved/.test(text));

    console.log('--- F: each fuel section has its own numbered heading above its first chart or table, and a contents row ---');
    for (const [sectionTitle, firstText] of [['Natural Gas Use Detail', 'Natural gas use by month'], ['Propane Use Detail', 'Propane by Building']]) {
      const heads = text.match(new RegExp('\\d+\\. ' + sectionTitle, 'g')) || [];
      check('F: "' + sectionTitle + '" is a contents row and a heading with the same number', heads.length >= 2 && heads.every((head) => head === heads[0]), heads.join(' | '));
      const firstHeadingAt = text.indexOf(sectionTitle, text.indexOf(sectionTitle) + 1); // the first one is the contents row
      check('F: "' + firstText + '" comes after the heading', firstHeadingAt > 0 && firstHeadingAt < text.indexOf(firstText), firstHeadingAt + ' / ' + text.indexOf(firstText));
    }

    console.log('--- D: a school district client name ---');
    for (const name of ['Test Valley USD', 'Test School District']) {
      const seed = build.buildTestProject({ fillMissingBill: true });
      seed.en_projects[0].client = name;
      seed.en_customers[0].name = name;
      const pages = await reportPages(page, base, seed, 3);
      text = flat(pages);
      check('D: client "' + name + '" prints "District share (40%)" and no "Client share"', /District share \(40%\)/.test(text) && !/Client share/.test(text), (/.{20}share \(40%\).{10}/.exec(text) || [''])[0]);
    }

    console.log('--- E: a project with no propane meter has no propane section ---');
    const seedNoProp = build.buildTestProject({ fillMissingBill: true });
    const customerKey = Object.keys(seedNoProp).find((k) => /^en_utility_/.test(k));
    seedNoProp[customerKey].buildings.forEach((b) => (b.meters = b.meters.filter((m) => m.commodity !== 'Propane')));
    const noProp = flat(await reportPages(page, base, seedNoProp, 3));
    check('E: no "No propane data" page and no "Propane Use Detail" title', !/No propane data/.test(noProp) && !/Propane Use Detail/.test(noProp), (/.{20}[Pp]ropane.{30}/.exec(noProp) || [''])[0]);
  } finally {
    await ctx.close();
    srv.close();
  }
  console.log('\n' + (fail ? fail + ' FAILED' : 'All passed'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('ERR', e); process.exit(1); });
