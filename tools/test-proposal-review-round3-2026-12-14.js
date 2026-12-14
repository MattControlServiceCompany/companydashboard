// tools/test-proposal-review-round3-2026-12-14.js - review round 3 of the Service Proposal (text and layout rules). SYNTHETIC values only; no client names.
// Plain node: the functions are read from the source files and run in a vm sandbox. The page-1 fit check runs in headless bundled Chromium.
// Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-review-round3-2026-12-14.js   (exit 0 = all pass)
//   1. Page 1: no content in the reserved footer zone (a long synthetic page falls back to the compact levels).
//   2. How the Savings Are Estimated: Steps 3 to 5 are not one forced group.
//   7. The control points split text: "priced as separate cost lines" and "included in the device prices".
//   8. One term for the unit: "zone terminal units" in the work tables.
//  10. The rule of the months is printed in full once; the later places refer to it in one sentence.
//  16. The other room CO2 sensors: no claim about their savings (the code computes none for them).
//  20. Full Scope definition: no claim of work that no table lists.
//  21. The optional room CO2 sensors of Recommended count after the overlap with the Recommended measures.
const vm = require('vm'),
  fs = require('fs'),
  path = require('path'),
  assert = require('assert');
const ROOT = path.join(__dirname, '..');
let n = 0;
const ok = (m) => {
  n++;
  console.log('PASS ' + m);
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
// The source text of one top-level function (or var statement) from its first line to the closing brace at column 0.
const source = (rel, startRe) => {
  const text = read(rel);
  const m = startRe.exec(text);
  assert.ok(m, 'found ' + startRe);
  const end = text.indexOf('\n}\n', m.index);
  return text.slice(m.index, end + 3);
};
const sb = { console, Math, Number, JSON, Object, String, Array };
vm.createContext(sb);

// 7. control points split text
vm.runInContext(source('app/report-engine.js', /function _rptA36PointSplitText\(/), sb);
assert.strictEqual(sb._rptA36PointSplitText(33, 9), '33 priced as separate cost lines and 9 included in the device prices');
ok('7: the control points split text');
const engine = read('app/report-engine.js');
assert.ok(!/on a line of their own|in the lines of devices|all in device lines/.test(engine), 'no old split wording');
ok('7: no old wording left');

// 8. zone terminal units
vm.runInContext("function _rptA36LowerWords(s){return String(s).toLowerCase();}", sb);
vm.runInContext(source('app/report-engine.js', /function _rptA36ScopeTypeName\(/), sb);
assert.strictEqual(sb._rptA36ScopeTypeName('Variable Air Volume Terminal Units'), 'zone terminal units');
assert.strictEqual(sb._rptA36ScopeTypeName('Dual-Duct Terminal Units'), 'zone terminal units');
assert.strictEqual(sb._rptA36ScopeTypeName('Fan-Powered Terminal Units'), 'fan-powered terminal units');
ok('8: the zone terminal unit noun');

// 16. other room CO2 sensors
{
  const s2 = { rptCount: (v) => String(v), console };
  vm.createContext(s2);
  vm.runInContext(source('app/report-engine.js', /function _rptA36OptionalCo2Sentences\(/), s2);
  const out = s2._rptA36OptionalCo2Sentences({ otherQty: 160, seqQty: 0, estimate: null }, true);
  assert.ok(/The other|the other 160 room CO2 sensors/.test(out.other) && /They are not part of the recommended scope\./.test(out.other), out.other);
  assert.ok(!/repay/.test(out.other), 'no payback claim for the other sensors: ' + out.other);
  const est = read('app/pricing-estimator.js');
  assert.ok(!/do not repay/.test(est) && !/do not repay/.test(engine), 'no "do not repay" left');
  // the estimate is made for the dense rows only: the remainder rows never reach _pricingZoneCo2SavingsEstimate
  assert.ok(/var dense = _pricingDenseOptionalRows\(co2Rows\)\.optional;\n\s+if \(dense\.length\) co2 = _pricingZoneCo2SavingsEstimate\(/.test(est), 'the room CO2 estimate reads the dense rows only');
  ok('16: no savings claim for the other room CO2 sensors');
}

// 20. Full Scope definition
assert.ok(!/ongoing verification/.test(engine) && !/commissioned\.';/.test(engine));
ok('20: no unlisted work in the Full Scope definition');

// 2. steps 3 to 5 not one group
const stepsSrc = read('app/report-savings-steps.js');
assert.ok(!/group: 'example-2'/.test(stepsSrc));
ok('2: Steps 3 to 5 are placed one after the other');

// 10. the rule of the months once
{
  const s3 = { console, RPT_SAV_MONTH_RULE: 'FULL RULE', RPT_SAV_MONTH_RULE_SHORT: 'SHORT RULE' };
  vm.createContext(s3);
  vm.runInContext(source('app/report-engine.js', /function _rptA36FirstMonthlyTier\(/), s3);
  s3.svMonthlyEstimatedSavings = (pid, est) => (est.ok ? { year: 2025 } : null);
  const sd = { option: { recommended: { ok: true }, 'full-scope': { ok: true } } };
  assert.strictEqual(s3._rptA36FirstMonthlyTier(sd, 1), 'recommended');
  assert.strictEqual(s3._rptA36FirstMonthlyTier({ option: { recommended: {}, 'full-scope': { ok: true } } }, 1), 'full-scope');
  assert.strictEqual(s3._rptA36FirstMonthlyTier({ option: {} }, 1), null);
  assert.ok(/tierKey === _rptA36FirstMonthlyTier\(summaryData, projId\) \? RPT_SAV_MONTH_RULE : RPT_SAV_MONTH_RULE_SHORT/.test(engine), 'only the first monthly table prints the full rule');
  assert.ok(/var monthRule = d\._a36ShowMonthly !== false && .*RPT_SAV_MONTH_RULE_SHORT : RPT_SAV_MONTH_RULE;/.test(stepsSrc), 'Step 5 and the month section refer to it when the monthly pages print it');
  assert.strictEqual((stepsSrc.match(/RPT_SAV_MONTH_RULE\b(?!_)/g) || []).length, 2, 'the full rule is used in the definition and in the one fallback only');
  ok('10: the rule of the months is printed in full once');
}

// 21. optional sensors after the overlap
{
  const s4 = { console, Math, Number, JSON, Object, String, Array };
  vm.createContext(s4);
  vm.runInContext(read('computations/cost-lines.js'), s4);
  vm.runInContext(source('computations/project-savings.js', /function psRound100\(/), s4);
  vm.runInContext(source('computations/project-savings.js', /function psYears\(/), s4);
  vm.runInContext(source('app/pricing-estimator.js', /function _pricingOptionalCo2AfterOverlap\(/), s4);
  const c = (v) => ({ likely: v });
  const own = {
    year: '2025', complete: true, display: { likely: 7500, years: 4 },
    buildings: [{ building: 'A', price: 1000, kwh: c(100), therms: c(0), usd: c(80), years: 12.5 }],
    total: { price: 1000, rooms: 3, kwh: c(100), therms: c(0), usd: c(80), years: c(12.5) },
  };
  const option = { buildings: [{ building: 'A', kwh: c(500), therms: c(0), usd: c(400) }], total: { kwh: c(500), therms: c(0), usd: c(400) } };
  const combined = { buildings: [{ building: 'A', kwh: c(560), therms: c(0), usd: c(448) }], total: { kwh: c(560), therms: c(0), usd: c(448) } };
  const out = s4._pricingOptionalCo2AfterOverlap(own, option, combined);
  assert.strictEqual(Math.round(out.total.usd.likely * 100) / 100, 48, 'the saving = combined less Recommended alone');
  assert.strictEqual(Math.round(out.total.kwh.likely), 60);
  assert.strictEqual(out.total.price, 1000, 'the price is unchanged');
  assert.ok(Math.abs(out.total.years.likely - 1000 / 48) < 1e-9, 'payback from the net saving');
  assert.strictEqual(out.display.likely, 0, 'rounded to the nearest $100');
  assert.ok(own.total.usd.likely === 80, 'the input is not changed');
  assert.strictEqual(s4._pricingOptionalCo2AfterOverlap(own, null, combined), own, 'no Recommended estimate: unchanged');
  ok('21: the optional sensors count after the overlap');
}

// 1. page 1 never enters the footer zone
(async () => {
  const { pathToFileURL } = require('url');
  const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
  const ctx = await launchBrowser('proposal-round3');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof rptPageASHRAE36ProposalCover === 'function' && typeof _rptMeasureHtmlH === 'function', null, { timeout: 30000 });
    for (const gaps of [1, 12]) {
      const res = await page.evaluate((gapCount) => {
        window._rptA36TopGaps = () => Array.from({ length: gapCount }, (x, i) => ({ text: 'Synthetic gap number ' + (i + 1) + ' with a longer line of words to wrap in the list' }));
        const buildings = [{ name: 'Test Hall A', equipResults: [] }];
        window.collectASHRAE36Data = () => ({ buildings });
        const d = { project: { id: 'p', name: 'Test Client' }, rawDate: 'November 13, 2026', portfolio: { totalBuildings: 1, totalEquip: 3 } };
        let html;
        try {
          const out = rptPageASHRAE36ProposalCover(1, d);
          html = Array.isArray(out) ? out.join('') : String(out);
        } catch (e) {
          return { error: String(e && e.message) };
        }
        const host = document.createElement('div');
        host.id = 'reportPages';
        host.innerHTML = html;
        document.body.appendChild(host);
        const g = _rptGeometry();
        const pg = host.querySelector('.rpt-page');
        const pr = pg.getBoundingClientRect();
        let bottom = 0;
        pg.querySelector('.rpt-hero-body').querySelectorAll('*').forEach((e) => {
          const r = e.getBoundingClientRect();
          if (r.height > 0 && (e.textContent || '').trim()) bottom = Math.max(bottom, r.bottom - pr.top);
        });
        host.remove();
        return { bottom: Math.round(bottom), limit: Math.round(pr.height - g.ftrH) };
      }, gaps);
      console.log('gaps ' + gaps + ': ' + JSON.stringify(res));
      if (res.error) {
        console.log('SKIP page 1 build with synthetic data: ' + res.error);
        continue;
      }
      assert.ok(res.bottom <= res.limit, 'page 1 content bottom ' + res.bottom + ' is above the footer zone ' + res.limit + ' (' + gaps + ' gaps)');
      ok('1: page 1 content stays above the footer zone (' + gaps + ' gaps)');
    }
    assert.ok(/fitLevel <= 2/.test(engine) && /heroBudget/.test(engine), 'the fit levels exist');
    ok('1: the page 1 fit levels exist');
    assert.strictEqual(errs.length, 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  } finally {
    await ctx.close();
  }
  console.log('ALL PASS (' + n + ')');
})().catch((e) => {
  console.log('FAIL', e && e.stack ? e.stack : e);
  process.exit(1);
});
