// Known-value tests of the ENERGY STAR estimate by building type (computations/eui.js: energyStarEstimate, estimateEnergyStarScore).
// Synthetic buildings only. Each building is built so that its source Energy Use Intensity is a chosen value (electricity only).
// Run: node tools/test-energy-star-estimate.js
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
const ctx = vm.createContext({});
const run = (f) => vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
run('computations/physics.js');
run('computations/eui.js');
// the ONE type map: CBECS_EUI + CBECS_TYPE_ALIASES + cbecsTypeKey from app/calculators.js (as tools/test-eui-matches-workbook.js reads it)
const calc = fs.readFileSync(path.join(root, 'app/calculators.js'), 'utf8');
const a = calc.indexOf('const CBECS_EUI = {');
const b = calc.indexOf('// CBECS percentile ranges');
vm.runInContext(calc.slice(a, b).replace(/const /g, 'var '), ctx);

let pass = 0, fail = 0;
const check = (ok, msg) => { if (ok) pass++; else { fail++; console.log('FAIL: ' + msg); } };
const SQFT = 100000;
const KBTU = ctx.KBTU_PER_KWH, RATIO = ctx.SOURCE_SITE_RATIOS.electric;
// electricity (kWh) that gives a source EUI of v kBtu/ft2/yr in a building of SQFT square feet
const useFor = (v) => ({ kwh: (v * SQFT) / (KBTU * RATIO), therms: 0, propaneGal: 0, sqft: SQFT });
const est = (v, type) => ctx.energyStarEstimate(useFor(v), type);

// 1. the source ratio and the sum (EPA Source Energy, August 2023: electricity 2.80, gas 1.05, propane 1.01)
check(ctx.SOURCE_SITE_RATIOS.electric === 2.8 && ctx.SOURCE_SITE_RATIOS.gas === 1.05 && ctx.SOURCE_SITE_RATIOS.propane === 1.01, 'source ratios 2.80 / 1.05 / 1.01');
check(Math.abs(ctx.computeSourceEUI(1000, 0, 0, 1000) - ctx.KBTU_PER_KWH * 2.8) < 1e-9 && Math.abs(ctx.computeSourceEUI(1000, 0, 0, 1000) - 9.5536) < 0.001, 'computeSourceEUI: 1000 kWh over 1000 square feet = 9.5536 (3.412 x 2.80)');
check(Math.abs(ctx.computeSourceEUI(0, 100, 0, 1000) - 100 * 100 * 1.05 / 1000) < 1e-9, 'computeSourceEUI: 100 therms over 1000 square feet = 10.5');
check(ctx.computeSourceEUI(1000, 0, 0, 0) === 0, 'computeSourceEUI: no square feet = 0');

// 2. EVERY type of ENERGY_STAR_REFERENCE: at its survey median it scores 50, 25th percentile 75, 75th percentile 25, caps 99 and 1
const refKeys = Object.keys(ctx.ENERGY_STAR_REFERENCE);
check(refKeys.length >= 30, 'the reference holds the type keys (' + refKeys.length + ')');
refKeys.forEach((t) => {
  const ref = ctx.ENERGY_STAR_REFERENCE[t];
  const tbl = ref.table.map((r) => r.sourceEUI);
  check(est(tbl[2], t).kind === 'score' && est(tbl[2], t).score === 50, t + ' at its survey median scores 50, got ' + est(tbl[2], t).score);
  check(est(tbl[1], t).score === 75, t + ' at the 25th percentile scores 75, got ' + est(tbl[1], t).score);
  check(est(tbl[3], t).score === 25, t + ' at the 75th percentile scores 25, got ' + est(tbl[3], t).score);
  check(est(tbl[0] - 1, t).score === 99, t + ' below the 10th percentile stops at 99');
  check(est(tbl[4] + 1, t).score === 1, t + ' above the 90th percentile stops at 1');
  check(ctx.estimateEnergyStarScore(tbl[2], t) === 50, t + ': estimateEnergyStarScore(sourceEUI, type) = 50 at the median');
  check(ref.sampleBuildings >= 20, t + ': at least 20 surveyed buildings (EIA publication limit)');
  const r = est(tbl[2], t);
  check(r.hover.indexOf(ref.sampleBuildings + ' surveyed buildings') >= 0, t + ': hover gives the number of surveyed buildings');
  check(ref.sampleBuildings < 100 ? r.sub.indexOf('based on ' + ref.sampleBuildings + ' surveyed buildings') >= 0 : r.sub.indexOf('based on') < 0, t + ': the sub line says the survey count only under 100');
});
const k12 = ctx.ENERGY_STAR_REFERENCE['K-12 School'].table.map((r) => r.sourceEUI), off = ctx.ENERGY_STAR_REFERENCE['Office Building'].table.map((r) => r.sourceEUI);
// type text goes through cbecsTypeKey: aliases and case
check(est(104.2, 'Elementary').score === 50 && est(104.2, 'high school').score === 50 && est(116.4, 'Office').score === 50 && est(116.4, 'administration').score === 50, 'aliases and case reach the same table');
// the interpolation between two points: a quarter of the way from the K-12 25th (72.9) to the 50th (104.2) percentile has rank 31.25, score 68.75 -> 69
check(est(72.9 + 0.25 * (104.2 - 72.9), 'K-12 School').score === 69, 'K-12 interpolation 69, got ' + est(72.9 + 0.25 * (104.2 - 72.9), 'K-12 School').score);
// EPA published median check (August 2024): survey median within 2 percent for the two ranked types
check(Math.abs(k12[2] - 104.4) / 104.4 < 0.02 && Math.abs(off[2] - 116.4) / 116.4 < 0.02, 'survey medians match the EPA published medians 104.4 and 116.4');

// 3. the same energy use gives different results for a school, an office, a library
const same = 120;
const sSchool = est(same, 'K-12 School'), sOffice = est(same, 'Office Building'), sLib = est(same, 'Library');
check(sSchool.score !== sOffice.score && sLib.score !== sSchool.score && sLib.score !== sOffice.score && sLib.kind === 'score', 'same use: school ' + sSchool.score + ', office ' + sOffice.score + ', library ' + sLib.score + ' all differ');
check(/libraries, based on 37 surveyed buildings/.test(sLib.sub), 'library sub line names the 37 surveyed buildings');
check(est(104.2, 'Courthouse').kind === 'score' && est(104.2, 'College / University').kind === 'score', 'courthouse and college are ranked too');
['Courthouse', 'Bank Branch', 'Financial Office'].forEach((t) => check(est(116.4, t).score === 50 && /offices/.test(est(116.4, t).sub), t + ' uses the office table (EPA: the office score applies to office, bank branch, financial office and courthouse)'));

// 4. no electricity in the window: no estimate (the source energy would be only fuel, too good)
const noElec = ctx.energyStarEstimate({ kwh: 0, therms: 60000, propaneGal: 0, sqft: SQFT }, 'College / University');
check(noElec.kind === 'none' && noElec.headline === '—' && /no electricity bills in the 12 months/.test(noElec.sub), 'no electricity: dash with the reason, got ' + noElec.sub);

// 5. unknown type: no estimate, never the school table
['Municipal / Government', 'Other', '', null, undefined, 'Nonsense type', 'Hospital / Healthcare', 'Warehouse / Industrial', 'City/Town Hall', 'Laboratory', 'Fire Station'].forEach((t) => {
  const r = est(104.2, t);
  check(r.kind === 'none' && r.score === 0 && r.headline === '—' && /no estimate/.test(r.sub), 'type ' + JSON.stringify(t) + ' has no estimate, got ' + r.kind + ' ' + r.headline);
  check(ctx.estimateEnergyStarScore(104.2, t) === 0, 'type ' + JSON.stringify(t) + ': estimateEnergyStarScore = 0');
});
check(ctx.estimateEnergyStarScore(104.2) === 0, 'estimateEnergyStarScore without a type = 0 (no default to the school table)');
check(ctx.estimateEnergyStarScore(0, 'K-12 School') === 0 && est(0, 'K-12 School').kind === 'none', 'no source Energy Use Intensity: no estimate');

// 6. every reference key is a key of the one type map (no second map); every text shows the type and the word estimate
Object.keys(ctx.ENERGY_STAR_REFERENCE).forEach((k) => check(ctx.cbecsTypeKey(k) === k && k in ctx.CBECS_EUI, 'reference key ' + k + ' is a cbecsTypeKey key'));
Object.keys(ctx.ENERGY_STAR_REFERENCE).forEach((k) => {
  const r = est(100, k);
  check(/estimate/.test(r.sub) && r.sub.indexOf(r.typeName) >= 0 && /estimate/.test(r.hover) && /not an official/.test(r.hover) && r.hover.indexOf('100,000 square feet') >= 0, k + ': text names the type and the word estimate, hover has the real square feet');
  check(!/\bEUI\b|\bEst\b|\bvs\b/.test(r.sub + r.hover), k + ': no shortened words in the text');
});
const hv = est(104.2, 'K-12 School').hover;
check(/2\.8/.test(hv) && /3\.412/.test(hv) && /percentile rank of 50\.0/.test(hv) && /2012 Commercial Buildings Energy Consumption Survey/.test(hv), 'hover shows the factors, the rank and the source');

// 7. the buildings of a project: one shared estimate only when all use the same reference
const grp = (arr) => ctx.energyStarEstimate(useFor(104.2), arr);
check(grp(['Elementary School', 'Middle School', 'K-12 School']).kind === 'score' && grp(['Elementary School', 'Middle School']).score === 50, 'group of school types shares the K-12 reference');
check(grp(['K-12 School', 'Library']).kind === 'none' && /more than one building type/.test(grp(['K-12 School', 'Library']).sub), 'a group of a school and a library has no shared estimate');
check(grp(['Library', 'Library']).kind === 'score', 'group of two libraries shares the library reference');
check(grp(['', '']).kind === 'none' && grp([]).kind === 'none', 'group of unset types and an empty group: no estimate');
check(grp(['Municipal / Government', 'Other']).kind === 'none', 'group of unreferenced types: no estimate');

// 8. the four types added under EIA's limit alone: real survey groups, known medians, both medians in the hover
[['Social/Meeting Hall', 'social and meeting buildings', 98, 109.6, 88.2], ['Convention Center', 'social and meeting buildings', 98, 109.6, 88.2],
  ['Museum', 'public assembly buildings', 414, 112.0, 97.5], ['Stadium', 'public assembly buildings', 414, 112.0, 97.5],
  ['Prison/Incarceration', 'public order and safety buildings', 101, 156.4, 137.2], ['Worship Facility', 'places of worship', 352, 58.4, 50.8]].forEach(([t, name, n, epa, med]) => {
  const ref = ctx.ENERGY_STAR_REFERENCE[t];
  check(ref && ref.typeName === name && ref.sampleBuildings === n && ref.epaMedian === epa && ref.table[2].sourceEUI === med, t + ': entry data ' + name + ', ' + n + ' buildings, EPA ' + epa + ', survey median ' + med);
  const r = est(med, t);
  check(r.score === 50 && r.sub.indexOf('ranked against ' + name) >= 0, t + ': scores 50 at the survey median, sub line names ' + name);
  check(r.hover.indexOf('EPA median for this type: ' + epa.toFixed(1) + ' kBtu/ft²; survey median: ' + med.toFixed(1) + ' kBtu/ft²') >= 0, t + ': hover shows both medians');
});
// every entry: data fields the hover reads
Object.keys(ctx.ENERGY_STAR_REFERENCE).forEach((k) => { const ref = ctx.ENERGY_STAR_REFERENCE[k]; check(typeof ref.epaMedian === 'number' && ref.codes && ref.sampleBuildings > 0 && est(100, k).hover.indexOf('EPA median for this type: ' + ref.epaMedian.toFixed(1)) >= 0, k + ': epaMedian, codes and count are data and in the hover'); });
// Fire/Police stays without an estimate (53 buildings, relative standard error 57 percent at the 25th percentile)
check(est(104.2, 'Fire Station').kind === 'none' && est(104.2, 'Police Station').kind === 'none', 'Fire Station and Police Station: no estimate');

console.log((fail ? 'FAILED' : 'PASSED') + ': ' + pass + ' checks passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
