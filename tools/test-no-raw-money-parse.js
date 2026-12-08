// Gate: no raw parseFloat( on a bill money or usage field in app/*.js or computations/*.js.
// parseFloat("7,398.79") is 7 and parseFloat("-2,012.04") is -2. Read a bill field with parseBillNumberOrZero /
// parseBillNumber (lib/formatting.js) instead. Hits that exist today are listed in
// tools/no-raw-money-parse-allowlist.json (file, line, line text, reason). A hit not in the list fails.
// A list entry whose code is gone also fails (delete the entry). Entries match by file + line text, so a line
// number that moves does not fail.
// Run: node tools/test-no-raw-money-parse.js     Rewrite the list from the code: add --write-allowlist
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const FIELD = '(totalCost|kwh|kWh|usage|billOffset|therms|cost|demandKW|billedKW|facKW|customerCharge|rkvaCharge|taxExemptDelivery|franchiseFee|mcf|ccf|gallonsDelivered|gallons|energyCharge|demandCharge|miscCharge)';
const HIT = new RegExp('parseFloat\\([^)]*\\b(bill|b|r|row|x|rec|bl)\\w*\\.' + FIELD + '\\b');
const listFile = path.join(__dirname, 'no-raw-money-parse-allowlist.json');
const norm = (t) => t.replace(/\s+/g, ' ').trim();

const hits = [];
['app', 'computations'].forEach((dir) => {
  fs.readdirSync(path.join(root, dir))
    .filter((f) => f.endsWith('.js'))
    .forEach((f) => {
      fs.readFileSync(path.join(root, dir, f), 'latin1')
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (HIT.test(line)) hits.push({ file: dir + '/' + f, line: i + 1, text: norm(line) });
        });
    });
});

if (process.argv.includes('--write-allowlist')) {
  const reason = 'Existing raw read of a bill field, not yet moved to parseBillNumberOrZero (inventory 5e42826b). Migrate it, then delete this entry.';
  fs.writeFileSync(listFile, JSON.stringify(hits.map((h) => ({ file: h.file, line: h.line, text: h.text, reason: reason })), null, 1) + '\n');
  console.log('allowlist written:', hits.length);
  process.exit(0);
}

const allow = JSON.parse(fs.readFileSync(listFile, 'utf8'));
const left = allow.map((a) => a.file + '|' + a.text);
const bad = [];
hits.forEach((h) => {
  const at = left.indexOf(h.file + '|' + h.text);
  if (at < 0) bad.push(h);
  else left.splice(at, 1);
});
let fail = 0;
bad.forEach((h) => {
  console.log('FAIL new raw parseFloat on a bill field: ' + h.file + ':' + h.line + '  ' + h.text);
  fail++;
});
left.forEach((k) => {
  console.log('FAIL allowlist entry no longer in code (delete it): ' + k);
  fail++;
});
console.log(fail ? fail + ' failure(s)' : 'PASS: ' + hits.length + ' allowlisted hits, 0 new');
process.exit(fail ? 1 : 0);
