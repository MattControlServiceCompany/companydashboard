// tools/test-building-model-scripts-2026-12-25.js - runs the checks of the building model scripts (tools/building-model/selftest.py, backlog 9e86fb1a).
// Python with made-up data only: no building data, no EnergyPlus, no browser. Every check must print PASS.
'use strict';
const path = require('path');
const { spawnSync } = require('child_process');
const script = path.join(__dirname, 'building-model', 'selftest.py');
const run = spawnSync('python', ['-X', 'utf8', '-B', script], { encoding: 'utf8', timeout: 120000 });
process.stdout.write(run.stdout || '');
const passed = ((run.stdout || '').match(/^PASS /gm) || []).length;
if (run.status !== 0 || passed < 30) {
  console.log('FAIL the building model scripts: exit code ' + run.status + ', ' + passed + ' checks passed ' + (run.stderr || run.error || ''));
  process.exit(1);
}
console.log('OK ' + passed + ' checks');
