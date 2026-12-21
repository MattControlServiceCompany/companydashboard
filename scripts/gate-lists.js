'use strict';
// The gate's own lists, in ONE place (2026-12-20, backlog df2763bb): used by scripts/regression-gate.js and scripts/quick-checks.js.
// STATIC_GATES = tools/gate-*.js and computations/*.gate.js that run on every gate run (exit 0 = PASS, no browser).
// SLOW_GATES = the static gates that the gate skips under --fast.
// listFeatureTests = every tools/test-*.js and repo-root test-*.js, sorted.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const STATIC_GATES = ['tools/gate-single-number-parser.js', 'tools/gate-no-baselineinclude-token.js', 'tools/gate-project-scope-unchanged.js', 'tools/gate-single-day-count.js', 'tools/gate-utility-data-single-accessor.js', 'tools/gate-single-baseload-source.js', 'tools/gate-single-bill-flag-count.js', 'tools/gate-read-chain-correction.js', 'tools/gate-bill-change-history.js', 'tools/gate-single-change-rule.js', 'tools/gate-auto-repair.js', 'tools/gate-bill-display-and-hover.js', 'tools/gate-dup-compare.js', 'tools/gate-printed-read-mismatch.js', 'tools/gate-flag-badge-onclick-escape.js', 'tools/gate-single-physics.js', 'tools/gate-single-fan-model.js', 'tools/gate-single-month-rule.js', 'tools/gate-ecm-templates-no-dollars.js', 'tools/gate-single-payback.js', 'tools/gate-bill-ground-truth.js', 'tools/gate-correction-formulas.js', 'tools/gate-contract-rates-frozen.js', 'tools/gate-schema-grants.js', 'computations/bill-save-fields.gate.js', 'computations/gas-rate-save-paths.gate.js', 'computations/rates.cascade.gate.js', 'tools/gate-bill-flag-behavior.js', 'tools/gate-rate-write-guard.js', 'tools/gate-single-rate-source.js', 'computations/bill-sum-check.gate.js', 'computations/utility-e-sum-fixes.gate.js', 'tools/gate-no-silent-skip.js'];
const SLOW_GATES = ['tools/gate-read-chain-correction.js', 'tools/gate-single-bill-flag-count.js', 'tools/gate-bill-flag-behavior.js'];

function listFeatureTests(repoRoot) {
  const testFiles = [];
  ['tools', '.'].forEach((d) => {
    fs.readdirSync(path.join(repoRoot, d))
      .filter((f) => /^test-.*\.(js|mjs)$/.test(f))
      .forEach((f) => testFiles.push(d === '.' ? f : d + '/' + f));
  });
  return testFiles.sort();
}

// node --check on each repo-relative .js file; returns the list of 'file: error' lines (empty = all good).
function syntaxErrors(repoRoot, files) {
  const bad = [];
  files.forEach((f) => {
    const r = spawnSync(process.execPath, ['--check', path.join(repoRoot, f)], { encoding: 'utf8' });
    if (r.status !== 0) bad.push(f + ': ' + ((r.stderr || '').split(/\r?\n/).find((l) => /Error/.test(l)) || 'syntax error'));
  });
  return bad;
}

module.exports = { STATIC_GATES, SLOW_GATES, listFeatureTests, syntaxErrors };
