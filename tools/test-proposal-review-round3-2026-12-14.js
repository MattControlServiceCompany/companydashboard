// tools/test-proposal-review-round3-2026-12-14.js - review round 3 of the Service Proposal (text and layout rules). SYNTHETIC values only; no client names.
// Plain node: the functions are read from the source files and run in a vm sandbox. The page-1 fit check runs in headless bundled Chromium.
// Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-review-round3-2026-12-14.js   (exit 0 = all pass)
//  (Items 1, 2, 7, 10 and 16 checked text and steps that the 2026-12-14 redesign removed; see tools/test-proposal-redesign-2026-12-14.js.)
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

const engine = read('app/report-engine.js');

// 20. Full Scope definition
assert.ok(!/ongoing verification/.test(engine) && !/commissioned\.';/.test(engine));
ok('20: no unlisted work in the Full Scope definition');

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

console.log('ALL PASS (' + n + ')');
