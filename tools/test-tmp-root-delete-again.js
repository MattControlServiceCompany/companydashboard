// tools/test-tmp-root-delete-again.js - rmTmp (tools/tmp-root.js) tries again when Windows holds a file for a moment, and still reports a real error.
// Why: fs.rmSync of Node 24 gives up at once on a locked file (its maxRetries is not used), so a good test failed in the full gate of 2026-12-31.
// Run: node tools/test-tmp-root-delete-again.js
'use strict';
const fs = require('fs');
const path = require('path');
const TMP = require('./tmp-root.js');

let failed = 0;
const check = (ok, name) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name);
  if (!ok) failed++;
};
const real = fs.rmSync;
const err = (code) => Object.assign(new Error(code), { code });
const dir = TMP.mkTmpDir('rm-again-');
fs.writeFileSync(path.join(dir, 'a.txt'), 'x');

let calls = 0;
fs.rmSync = (...args) => {
  calls++;
  if (calls <= 2) throw err(calls === 1 ? 'EPERM' : 'EBUSY');
  return real(...args);
};
TMP.rmTmp(dir);
check(calls === 3 && !fs.existsSync(dir), 'a file that is held two times: the third try deletes the folder');

calls = 0;
fs.rmSync = () => {
  calls++;
  throw err('EINVAL');
};
let code = null;
try {
  TMP.rmTmp(dir);
} catch (e) {
  code = e.code;
}
fs.rmSync = real;
check(code === 'EINVAL' && calls === 1, 'an error that is no lock is reported at once');
process.exit(failed ? 1 : 0);
