/**
 * test-storage-keys-classified.js
 *
 * Rule (Matt 2026-12-24): nothing works in one browser only. A storage key that is not in app/sync-classification.js stays in the
 * browser that wrote it, and only a line in the console says so. This test reads every key text in the app code and fails when one
 * of them has no entry there. A new key gets an entry: SYNCED (each user), PER_USER (follows the signed-in user) or, with its
 * reason, LOCAL_ONLY.
 * Usage: node tools/test-storage-keys-classified.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { classifyKey } = require(path.join(ROOT, 'app', 'sync-classification.js'));

// Texts that look like a key and are not one.
const NOT_A_KEY = {
  'app/audit-estimate.js': /^audit_[a-z_]+$/, // the lines of an estimate
  'app/estimate-workbook.js': /^audit_[a-z_]+$/, // the lines of an estimate
  'app/ecm-calculators.js': /^audit_(heat_therms|cool_kwh)$/, // inputs of a calculator
  'app/core.js': /^en_pdf_store$/, // the name of the PDF database of the browser
  'app/restore-merge.js': /^en_report_$/, // the start of several keys (a filter)
  'lib/bill-row.js': /^en_pdf_$/, // the start of two keys (a filter)
};
const KEY_TEXT = /(['"`])((?:en|ch|ems|sv|bcr|bldgperf|bldgsavproj|audit|ba|bills|_claude|_debug)_[A-Za-z0-9_:.-]{2,60})(?:\1|\$\{)/g;

function unclassifiedKeys(file, source) {
  const found = [];
  source.split(/\r?\n/).forEach((line, index) => {
    if (/^\s*(\/\/|\*)/.test(line)) return;
    for (const match of line.matchAll(KEY_TEXT)) {
      const key = match[2];
      if (NOT_A_KEY[file] && NOT_A_KEY[file].test(key)) continue;
      let hasEntry = true;
      const warn = console.warn;
      console.warn = () => (hasEntry = false); // the classifier warns only when no entry fits
      classifyKey(key);
      console.warn = warn;
      if (!hasEntry) found.push(key + ' (' + file + ':' + (index + 1) + ')');
    }
  });
  return found;
}

const files = ['energy-department.html', 'ems-leads.html', 'index.html'];
for (const dir of ['app', 'lib', 'computations'])
  for (const name of fs.readdirSync(path.join(ROOT, dir)))
    if (/\.js$/.test(name) && !/\.gate\.js$|^test/.test(name) && name !== 'sync-classification.js') files.push(dir + '/' + name);

let failed = 0;
const planted = unclassifiedKeys('app/x.js', "sset('en_brand_new_key', 1);\nDB.set(`en_brand_new_${id}`, 1);\nsset('en_projects', []);\n// sset('en_in_a_comment', 1)");
if (planted.length !== 2) {
  failed++;
  console.log('FAIL: a planted key with no entry is found -> ' + JSON.stringify(planted));
}
const missing = files.flatMap((file) => unclassifiedKeys(file, fs.readFileSync(path.join(ROOT, file), 'utf8')));
if (missing.length) {
  failed++;
  console.log('FAIL: no entry in app/sync-classification.js, so the value stays in one browser:\n  ' + missing.join('\n  '));
}
console.log('test-storage-keys-classified: ' + files.length + ' files, ' + (failed ? 'FAILED' : 'every key has an entry'));
process.exit(failed ? 1 : 0);
