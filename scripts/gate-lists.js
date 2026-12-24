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
// SOURCE_SCAN_TESTS = feature tests that only read the source (no browser, no data, under 1 s each). The gate runs them with the
// feature tests; scripts/quick-checks.js runs them on every commit, because --affected cannot select a scan of all files for a NEW file.
const SOURCE_SCAN_TESTS = ['tools/test-single-html-escape.js', 'tools/test-no-raw-money-parse.js', 'tools/test-no-ui-abbreviations.js', 'tools/test-date-owner-2026-12-03.js'];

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

// pinnedBackup(oracle, seedDir): the backup the oracle was built from (oracle._input.backupFile in seedDir). Never the newest file.
function pinnedBackup(oracle, seedDir) {
  const name = oracle._input && oracle._input.backupFile;
  if (!name) throw new Error('oracle has no _input.backupFile; set it to the backup the oracle was built from, or pass --data');
  const p = seedDir + '/' + name;
  if (!fs.existsSync(p)) throw new Error('the backup the oracle was built from is missing: ' + p + ' (oracle._input.backupFile). Restore it or pass --data. The gate does not use the newest file.');
  return p;
}

// defaultGateSeed(ctxDir): the gate seed (CH_GATE_DATA) of the default oracle, for scripts/quick-checks.js --affected.
function defaultGateSeed(ctxDir) {
  const oracle = JSON.parse(fs.readFileSync(ctxDir + '/reference/known-good-values/regression-oracle.json', 'utf8'));
  return pinnedBackup(oracle, ctxDir + '/reference/known-good-values/regression-gate-seeds');
}

module.exports = { STATIC_GATES, SLOW_GATES, SOURCE_SCAN_TESTS, listFeatureTests, syntaxErrors, pinnedBackup, defaultGateSeed };
