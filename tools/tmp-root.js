// tmp-root.js — the ONE place that decides where tests and tools put scratch files and browser profiles.
// The root is the env var CH_TMP_ROOT. There is no default: no fixed system folder and no OS temp folder is used.
// Set CH_TMP_ROOT to a folder inside the project temp area before you run a test (see docs/OPERATIONS.md).
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// Playwright saves downloads in the OS temp folder (TMP/TEMP). On Windows, headless Chromium 147 cancels every download when
// that path has forward slashes (drive letter, then "/"): Download Word/PDF tests then fail with "download.saveAs: canceled".
// Normalize the path once here (every test loads this file before it starts a browser).
if (process.platform === 'win32') {
  ['TMP', 'TEMP'].forEach((k) => {
    if (process.env[k]) process.env[k] = path.resolve(process.env[k]);
  });
}

function tmpRoot() {
  const r = process.env.CH_TMP_ROOT;
  if (!r || !String(r).trim()) {
    throw new Error('CH_TMP_ROOT is not set. Set it to a scratch folder (for example under _context/temp) before you run this. See docs/OPERATIONS.md.');
  }
  fs.mkdirSync(r, { recursive: true });
  return r;
}

// Unique empty folder inside the root: <root>/<prefix>XXXXXX.
function mkTmpDir(prefix) {
  return fs.mkdtempSync(path.join(tmpRoot(), prefix));
}

// Path inside the root (not created).
function tmpPath(...parts) {
  return path.join(tmpRoot(), ...parts);
}

// Browser profile path. CH_GATE_TAG (set by scripts/regression-gate.js) goes first in the name.
function profilePath(task, kind) {
  return tmpPath((process.env.CH_GATE_TAG ? process.env.CH_GATE_TAG + '-' : '') + task + '-' + (kind || 'profile') + '-' + Date.now() + '-' + process.pid);
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Process ids (Windows) of every process that has the NAME of the folder in its command line. A browser profile folder has a unique
// name (profilePath: task, time, pid), so these are the browser and its child processes of that one run and no other process.
// The name is passed in an environment variable, so the query text never holds it. Returns [] when it cannot ask.
function pidsHoldingFolder(dir) {
  if (process.platform !== 'win32') return [];
  const r = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:CH_FOLDER_NAME) } | ForEach-Object { $_.ProcessId }'],
    { encoding: 'utf8', windowsHide: true, timeout: 30000, env: Object.assign({}, process.env, { CH_FOLDER_NAME: path.basename(dir) }) },
  );
  if (r.status !== 0) return [];
  return String(r.stdout).split(/\s+/).filter(Boolean).map(Number).filter((n) => n > 0 && n !== process.pid);
}

// Wait until the browser of this profile folder (and every child it started) has exited. A child can run on for a while after
// the browser's close() returned and still holds files in the folder (Windows EPERM). After maxMs a process still left is a
// stray of THIS run (the folder name is in its command line): stop it, so the folder can go.
function waitBrowserExit(dir, maxMs) {
  const end = Date.now() + (maxMs || 120000);
  let pids = pidsHoldingFolder(dir);
  while (pids.length && Date.now() < end) {
    sleepMs(250);
    pids = pidsHoldingFolder(dir);
  }
  pids.forEach((pid) => {
    try {
      process.kill(pid);
    } catch (e) {}
  });
  if (pids.length) sleepMs(500);
}

// Delete a folder. THE ONE delete-retry rule of the repo (the gate leak guard uses this function too).
// opts.afterBrowser: the folder is a browser profile: wait for its browser processes to exit first (waitBrowserExit).
// Without it, a short first wait lets child processes exit. On Windows a process can still hold a file for a short time
// (EPERM/EBUSY), so the delete is tried again every 500 ms for about 60 s: under a busy job pool this is longer than 10 s.
// The loop is here because fs.rmSync of Node 24 does not use its maxRetries for a locked file (measured 2026-12-31: it gave up after 2 ms).
const RM_AGAIN = ['EPERM', 'EBUSY', 'ENOTEMPTY', 'EACCES', 'EMFILE', 'ENFILE'];
const RM_MAX_MS = 60000;
function rmTmp(p, opts) {
  if (opts && opts.afterBrowser) waitBrowserExit(p, opts.maxWaitMs);
  else sleepMs(500);
  const end = Date.now() + RM_MAX_MS;
  for (;;) {
    try {
      fs.rmSync(p, { recursive: true, force: true });
      return;
    } catch (e) {
      if (!RM_AGAIN.includes(e.code) || Date.now() >= end) throw e;
      sleepMs(500);
    }
  }
}

module.exports = { tmpRoot, mkTmpDir, tmpPath, profilePath, rmTmp, waitBrowserExit, pidsHoldingFolder };
