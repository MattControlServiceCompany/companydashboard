/**
 * gate-no-silent-skip.js  (backlog 3c32fa0a, Matt 2026-12-15: "WHY ... WOULD WE JUST SILENTLY SKIP ANYTHING")
 *
 * Ratchet: the report and pricing code must not drop data without a flag. It counts four forms in the files below:
 *   return   a bare `return;`          (a callback that ends without a value: the data it held is gone)
 *   continue a bare `continue;`        (the loop goes on without the item)
 *   catch    an empty `catch (e) {}`   (an error is swallowed)
 *   fallback `|| []`, `|| {}` or `return a || b;` (a missing value is replaced by a default with no flag)
 * A line tagged `// skip-ok: <reason>` (the reason says where the data shows, or why nothing is lost) is allowed, on the line or the line before.
 * The count of each form in each file is stored in scripts/silent-skip-ratchet.json together with the hash of each counted line. The count may go DOWN,
 * never up. A line that is new (its hash is not in the baseline) is reported with file and line number, so the one who added it can flag the row or tag it.
 *
 * Usage:  node tools/gate-no-silent-skip.js [repo-root]        check (exit 0 = pass)
 *         node tools/gate-no-silent-skip.js [repo-root] --update   write the baseline (lowers counts only; refuses to raise a count)
 *         node tools/gate-no-silent-skip.js [repo-root] --init     write the first baseline (v2026.12.15.472)
 */
'use strict';
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith('--'));
const REPO = path.resolve(args.filter((a) => !a.startsWith('--'))[0] || path.join(__dirname, '..'));
const RATCHET = path.join(REPO, 'scripts', 'silent-skip-ratchet.json');
const FILES = ['app/pricing-estimator.js', 'app/report-engine.js', 'app/report-savings-steps.js', 'app/audit-estimate.js', 'app/equipment-matrix.js'];
const KINDS = {
  return: /\breturn\s*;/,
  continue: /\bcontinue\s*;/,
  catch: /\bcatch\s*(\(\s*\w*\s*\))?\s*\{\s*(\/\*.*?\*\/)?\s*\}/,
  fallback: /\|\|\s*(\[\]|\{\})|\breturn\s+[\w.]+\s*\|\|\s*[\w.]+\s*;/,
};
const SKIP_OK = /\/\/\s*skip-ok:\s*\S+/i;

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(36);
}

// The hits of one file: { kind: [{ line, hash, text }] }. Comment-only lines and tagged lines are not counted.
function scan(file) {
  const out = {};
  Object.keys(KINDS).forEach((k) => (out[k] = []));
  const lines = fs.readFileSync(path.join(REPO, file), 'utf8').split(/\r?\n/);
  lines.forEach((raw, i) => {
    const trimmed = raw.trim();
    if (!trimmed || /^(\/\/|\*|\/\*)/.test(trimmed)) return;
    if (SKIP_OK.test(raw) || (i > 0 && SKIP_OK.test(lines[i - 1]) && /^\s*\/\/\s*skip-ok:/i.test(lines[i - 1]))) return;
    const code = raw.replace(/\/\/.*$/, ''); // the part before a trailing comment
    Object.keys(KINDS).forEach((k) => {
      if (KINDS[k].test(code)) out[k].push({ line: i + 1, hash: hash(trimmed), text: trimmed });
    });
  });
  return out;
}

const current = {};
FILES.forEach((f) => {
  const hits = scan(f);
  current[f] = {};
  Object.keys(hits).forEach((k) => {
    const hashes = {};
    hits[k].forEach((h) => (hashes[h.hash] = (hashes[h.hash] || 0) + 1));
    current[f][k] = { count: hits[k].length, hashes, hits: hits[k] };
  });
});

const slim = () => {
  const out = {};
  FILES.forEach((f) => {
    out[f] = {};
    Object.keys(KINDS).forEach((k) => (out[f][k] = { count: current[f][k].count, hashes: current[f][k].hashes }));
  });
  return out;
};

if (flags.includes('--init')) {
  fs.writeFileSync(RATCHET, JSON.stringify(slim(), null, 1) + '\n');
  let total = 0;
  FILES.forEach((f) => Object.keys(KINDS).forEach((k) => (total += current[f][k].count)));
  console.log('baseline written: ' + RATCHET + ' (' + total + ' counted lines)');
  FILES.forEach((f) => console.log('  ' + f + ': ' + Object.keys(KINDS).map((k) => k + ' ' + current[f][k].count).join(', ')));
  process.exit(0);
}

if (!fs.existsSync(RATCHET)) {
  console.error('FAIL no baseline: ' + RATCHET + ' (run with --init)');
  process.exit(1);
}
const base = JSON.parse(fs.readFileSync(RATCHET, 'utf8'));
let failed = 0;
let lowered = 0;
FILES.forEach((f) => {
  Object.keys(KINDS).forEach((k) => {
    const was = base[f] && base[f][k] ? base[f][k] : { count: 0, hashes: {} };
    const now = current[f][k];
    if (now.count > was.count) {
      failed++;
      const seen = Object.assign({}, was.hashes);
      now.hits.forEach((h) => {
        if (seen[h.hash] > 0) {
          seen[h.hash]--;
          return;
        }
        console.log('SILENT-SKIP ' + f + ':' + h.line + ' (' + k + ') drops data with no flag: ' + h.text.slice(0, 110));
      });
      console.log('        Make a flagged row (a visible entry that says what was dropped and why), or tag the line "// skip-ok: <reason; where the data shows>". ' + f + ' ' + k + ': ' + now.count + ', baseline ' + was.count + '.');
    } else if (now.count < was.count) lowered += was.count - now.count;
  });
});
if (failed) {
  console.log('FAIL ' + failed + ' count(s) above the baseline');
  process.exit(1);
}
if (flags.includes('--update')) {
  fs.writeFileSync(RATCHET, JSON.stringify(slim(), null, 1) + '\n');
  console.log('baseline lowered by ' + lowered);
} else if (lowered) console.log('note: ' + lowered + ' counted line(s) fewer than the baseline; run with --update to lower the baseline');
console.log('PASS no new silent skip (' + FILES.map((f) => path.basename(f)).join(', ') + ')');
process.exit(0);
