/**
 * test-report-escape.js
 *
 * Regression test: free-text data (building name, client, period label, account, commodity, baseline
 * dates, EUI label, CSC percent) must render as TEXT in the quarterly report HTML, escaped ONCE.
 * Second part: every report type with every section, built by collectReportData + generateReportHTML from the synthetic seed with
 * hostile names in the stored data and in the report data. The hostile text calls alert(): one alert = the text ran as code, also
 * when that happens only in a hidden element that measures a page.
 * SYNTHETIC data only. Headless bundled Chromium (never Edge), file:// page.
 *
 * Usage: node tools/test-report-escape.js   (env APP_ROOT=<checkout> to test another tree)
 */
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
const sectionLib = require(path.join(ROOT, 'tools', 'section-test-lib.js'));
const seed = require(path.join(ROOT, 'tools', 'section-seed.js'));

let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
const P = '<img src=x onerror=alert(1)>';
const PLAIN = 'Acme & Sons #416';

// Counts the alerts of a page: only the hostile text opens one.
function countAlerts(page) {
  const counter = { n: 0 };
  page.on('dialog', (dialog) => {
    if (dialog.type() === 'alert') counter.n++;
    dialog.dismiss().catch(() => {});
  });
  return counter;
}

async function everyReportType() {
  const srv = await sectionLib.startServer(ROOT);
  const S = await sectionLib.openApp('report-escape-types', ROOT, srv.base);
  try {
    await S.restore(seed.buildBackup());
    const alerts = countAlerts(S.page);
    const reports = await S.page.evaluate(
      async ({ pids, evil }) => {
        const TEXT_KEYS = new Set(['name', 'client', 'building', 'buildingName', 'location', 'address', 'addr', 'proposedChange', 'approvedBy', 'source', 'note', 'notes', 'description', 'account', 'label', 'provider', 'zone', 'room', 'space', 'title', 'meter', 'meterNum', 'serviceAddress']);
        const seen = new Set();
        const makeHostile = (value) => {
          if (!value || typeof value !== 'object' || seen.has(value)) return;
          seen.add(value);
          Object.keys(value).forEach((key) => {
            if (typeof value[key] === 'string' && value[key] && TEXT_KEYS.has(key)) value[key] = evil;
            else makeHostile(value[key]);
          });
        };
        pids.forEach((pid) => {
          getUDBldgs(pid).forEach((building) => {
            building.name = building.address = evil;
            (building.meters || []).forEach((meter) => { ['label', 'name', 'account', 'provider', 'meterNum', 'address'].forEach((key) => { if (typeof meter[key] === 'string' && meter[key]) meter[key] = evil; }); });
          });
        });
        const sections = { boardSummary: true };
        REPORT_SECTIONS.forEach((section) => { sections[section.key] = true; });
        const out = [];
        for (const pid of pids) {
          for (const [type, period] of [['quarterly', { year: 2026, quarter: 1 }], ['annual', { year: 2025 }], ['cumulative', {}], ['current', {}], ['custom', { start: '2025-02-01', end: '2026-01-31' }]]) {
            const data = structuredClone(collectReportData(pid, null, null, type, period, null));
            data.approvedChanges = [{ completedDate: '2025-05-01', building: 'x', proposedChange: 'x', approvedBy: 'x', source: 'x' }];
            makeHostile(data);
            const html = generateReportHTML(data, sections);
            out.push({ name: pid + ' ' + type, raw: (html.match(/<img src="?x/g) || []).length, escaped: html.split('&lt;img src=x').length - 1, twice: html.split('&amp;lt;img').length - 1 });
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 1500)); // the browser reports a failed picture a moment later
        return out;
      },
      { pids: [seed.IDS.A, seed.IDS.B], evil: P },
    );
    ok(reports.length === 10, 'ten reports are built (two projects, five report types)');
    reports.forEach((report) => ok(report.raw === 0 && report.escaped > 20 && report.twice === 0, report.name + ': all hostile text is plain text (raw ' + report.raw + ', escaped ' + report.escaped + ', escaped twice ' + report.twice + ')'));
    ok(alerts.n === 0, 'no hostile text ran as code while the reports were built (' + alerts.n + ')');
  } finally {
    await S.close();
    srv.server ? srv.server.close() : srv.close && srv.close();
  }
}

(async () => {
  const ctx = await launchBrowser('report-escape');
  try {
    const page = await ctx.newPage();
    const errs = [];
    const alerts = countAlerts(page);
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForTimeout(1500);
    const out = await page.evaluate(
      ([P, PLAIN]) => {
        const mon = (ym, sav) => ({ month: ym, blCost: 1000, curCost: 1000 - sav, savings: sav, kwhBl: 100, kwhCur: 90 });
        const com = () => ({
          monthly: [mon('2026-07', 50), mon('2026-08', -30), mon('2026-09', 20)],
          kwhBl: 300, kwhCur: 270, kwBl: 30, kwCur: 27, thermsBl: 300, thermsCur: 270, galBl: 300, galCur: 270,
          costSaved: 40, kwCostSaved: 0,
        });
        const bld = (name) => ({
          id: name, name, sqft: 10000, status: 'ok', savings: 40, savingsPct: 1.3, blCost: 3000,
          electric: com(), gas: com(), propane: com(),
          eui: { baseline: 50, current: 48, cbecs: 60 }, euiQ: { baseline: 10, current: 11 },
          meterDetails: [{ commodity: P, account: P, usagePerYear: 1000, r2: 0.9, regrCoeffs: { slopeHDD: 1, slopeCDD: 2 } }],
        });
        const d = {
          period: { type: 'quarterly', quarter: 3, year: 2026, label: 'Q3 ' + P, yearMonths: ['2026-07', '2026-08', '2026-09'] },
          project: { client: P, name: P, sqft: 20000, blStart: P, blEnd: P },
          contract: { quarterlyTargets: [100, 100, 100, 100], quarterlyActuals: [100, 100, 100], currentYear: 1, years: 3, hasCsc: true, cscPct: P, clientPct: 40, escalation: 3 },
          totals: { euiBaselineQ: 10, euiCurrentQ: 11, savings: 80, blCost: 6000, kwhBl: 600, kwhCur: 540, thermsBl: 600, thermsCur: 540, peakKwBl: 60, peakKwCur: 54, euiBaseline: 50, euiCurrent: 48, euiPeriodLabel: P, cumulativeSavings: 300, weatherWaiting: [] },
          buildings: [bld(P), bld(PLAIN)],
          weather: { monthly: [], totals: { cddBl: 0, cddCur: 0 } },
          rawBills: [{ ym: '2026-07', building: P, commodity: P, account: P, amount: 5 }],
        };
        const html = _rptQuarterReportHTML(d, { appendixD: false, environmentalImpact: false, approvedChanges: false, buildingSummaries: false, electricDetail: false, gasDetail: false, propaneDetail: false, yearToDate: false, appendixB: false, appendixC: false });
        // the Set Points page with a building name and a schedule text of a BAS file, one zone per row and as an average
        const setPoints = ['zones', 'average'].map((viewMode) => rptPageSetPoints(1, {
          setpoints: [{ buildingId: 'b1', viewMode, zones: [{ name: P, occHeat: 70, occCool: 74, unoccHeat: 60, unoccCool: 80, schedule: P }] }],
          buildings: [{ id: 'b1', name: P }],
          project: d.project,
          period: d.period,
        }).html).join('');
        return { html, setPoints, rawImg: html.search(/<img src="?x/) };
      },
      [P, PLAIN],
    );
    ok(out.rawImg < 0, 'payload <img onerror> never appears as a tag');
    ok(out.html.indexOf('&lt;img src=x onerror=alert(1)&gt;') >= 0, 'payload appears as escaped text');
    ok(out.html.indexOf('Acme &amp; Sons #416') >= 0, 'plain name escaped once');
    ok(out.html.indexOf('&amp;amp;') < 0 && out.html.indexOf('&amp;lt;') < 0, 'nothing is escaped twice');
    ok(!/<img src="?x/.test(out.setPoints) && out.setPoints.split('&lt;img src=x onerror=alert(1)&gt;').length > 5, 'the Set Points page prints the building, zone and schedule text as text');
    await page.waitForTimeout(1500); // the browser reports a failed picture a moment later
    ok(alerts.n === 0, 'no hostile text ran as code while the report was built (' + alerts.n + ')');
    ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs[0] : ''));
  } finally {
    await ctx.close();
  }
  await everyReportType();
  console.log(fails ? 'FAILED ' + fails : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.log('FAIL ' + e.message);
  process.exit(1);
});
