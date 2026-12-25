// tools/trend-zip-reader.js - a small READ-ONLY reader of WebCTRL trend zips for the Trend Graphs page (backlog e3efd31d, step 2).
// It runs on this PC only: it listens on 127.0.0.1 and refuses any other remote address, Host header or Origin.
// It writes nothing, except the WebCTRL backup part (below), which writes the pack of a backup into its own pack folder. It is a dev tool: it is not part of the site, not a Netlify function, and never deploys.
//
// The folder is NOT in the repo. Set it in ONE of these (the first that is set wins):
//   1. env CH_TREND_ZIP_DIR = <folder>
//   2. a JSON file { "folder": "<folder>" } at env CH_TREND_ZIP_CONFIG, else at <home folder>/.companyhub-trend-zip-reader.json
// Port: env CH_TREND_ZIP_PORT (default 8899).
// Start: node tools/trend-zip-reader.js
//   GET /trend-zips/list              -> { files: [{ name, size, mtime }], skippedCopies: n }   (every .zip in the folder, no sub folder)
//   GET /trend-zips/file?name=<name>  -> the zip bytes (name must be in the list; no path parts)
//   GET /point-lists/list             -> { files: [{ name, size, mtime }] }   (WebCTRL point list reports "report<13 digits>*.csv" in the folder, no sub folder; the VAV Check page reads them)
//   GET /point-lists/file?name=<name> -> the CSV text (name must be in the list; no path parts)
//   /backup/...                       -> the WebCTRL full backup part (tools/webctrl-backup-reader.js): list, build the pack, pack files, pictures, the files for the shared store.
//     Config: "backupFolder" and "backupPackFolder" in the same JSON file (env CH_BACKUP_DIR, CH_BACKUP_PACK_DIR). Not set = "not set", the rest works as before.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createBackupService } = require('./webctrl-backup-reader.js');

const DEFAULT_PORT = 8899;
const ZIP_PATTERN = /\.zip$/i; // every zip: the content decides (a Cx graph zip ends in CSV.zip, a Trend Export zip has another name); the browser copy "... (1).zip" is named in COPY_PATTERN
const POINT_LIST_PATTERN = /^report\d{13}.*\.csv$/i; // "report1797959259706.csv": the WebCTRL point list report (not the *.audit.json files)
const COPY_PATTERN = /^(.*?)\s*\(\d+\)(\.zip)$/i; // "name (1).zip": a copy made by the browser

function isLocalAddress(address) {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function isLocalHostHeader(hostHeader) {
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(hostHeader || '');
}

function isLocalOrigin(origin) {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(origin || '');
}

/** True when the request comes from this PC: local socket address, local Host header, and (when sent) a local Origin. */
function isLocalRequest(req) {
  const address = req.socket && req.socket.remoteAddress;
  if (!isLocalAddress(address)) return false;
  if (!isLocalHostHeader(req.headers.host)) return false;
  if (req.headers.origin !== undefined && !isLocalOrigin(req.headers.origin)) return false;
  return true;
}

/** The zips of the folder: { files: [{ name, size, mtime }], skippedCopies }. A "(n)" copy is skipped only when the original is there with the same size. */
function listZips(folder) {
  const found = {};
  fs.readdirSync(folder).forEach((name) => {
    if (!ZIP_PATTERN.test(name)) return;
    const stat = fs.statSync(path.join(folder, name));
    if (stat.isFile()) found[name] = { name: name, size: stat.size, mtime: Math.round(stat.mtimeMs) };
  });
  let skippedCopies = 0;
  const files = Object.keys(found)
    .filter((name) => {
      const m = COPY_PATTERN.exec(name);
      if (!m) return true;
      const original = found[m[1] + m[2]];
      if (original && original.size === found[name].size) {
        skippedCopies++;
        return false;
      }
      return true;
    })
    .sort()
    .map((name) => found[name]);
  return { files: files, skippedCopies: skippedCopies };
}

/** The point list reports of the folder: { files: [{ name, size, mtime }] }. */
function listPointLists(folder) {
  const files = fs
    .readdirSync(folder)
    .filter((name) => POINT_LIST_PATTERN.test(name))
    .map((name) => ({ name: name, stat: fs.statSync(path.join(folder, name)) }))
    .filter((one) => one.stat.isFile())
    .map((one) => ({ name: one.name, size: one.stat.size, mtime: Math.round(one.stat.mtimeMs) }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  return { files: files };
}

// The two file kinds share one code path: the URL folder name, the list function and the content type.
const KINDS = {
  '/trend-zips/': { list: listZips, contentType: 'application/zip' },
  '/point-lists/': { list: listPointLists, contentType: 'text/csv; charset=utf-8' },
};

function sendJson(res, status, body, corsOrigin) {
  const text = JSON.stringify(body);
  const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store' };
  if (corsOrigin) headers['Access-Control-Allow-Origin'] = corsOrigin;
  res.writeHead(status, headers);
  res.end(text);
}

/** The server for one folder. Nothing listens until .listen() is called. */
function createReaderServer(folder, backupSettings) {
  const backup = createBackupService(Object.assign({ isLocalOrigin: isLocalOrigin }, backupSettings || {}));
  return http.createServer((req, res) => {
    const origin = req.headers.origin && isLocalOrigin(req.headers.origin) ? req.headers.origin : '';
    if (!isLocalRequest(req)) return sendJson(res, 403, { error: 'This reader answers requests from this PC only.' });
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Max-Age': '600' });
      return res.end();
    }
    const url = new URL(req.url, 'http://127.0.0.1');
    const isBackup = url.pathname.indexOf('/backup/') === 0;
    if (req.method !== 'GET' && !(isBackup && req.method === 'POST')) return sendJson(res, 405, { error: 'Read only: GET only.' }, origin);
    try {
      if (isBackup) {
        const sendFile = (filePath, contentType) => {
          const size = fs.statSync(filePath).size;
          const headers = { 'Content-Type': contentType, 'Content-Length': size, 'Cache-Control': 'no-store' };
          if (origin) headers['Access-Control-Allow-Origin'] = origin;
          res.writeHead(200, headers);
          const stream = fs.createReadStream(filePath);
          stream.on('error', () => res.destroy());
          stream.pipe(res);
        };
        const sendBytes = (bytes, contentType) => {
          const headers = { 'Content-Type': contentType, 'Content-Length': bytes.length, 'Cache-Control': 'no-store' };
          if (origin) headers['Access-Control-Allow-Origin'] = origin;
          res.writeHead(200, headers);
          res.end(bytes);
        };
        backup.handle(req, url, (status, body) => sendJson(res, status, body, origin), sendFile, sendBytes);
        return;
      }
      const kindPrefix = Object.keys(KINDS).filter((prefix) => url.pathname.indexOf(prefix) === 0)[0];
      const kind = kindPrefix ? KINDS[kindPrefix] : null;
      const action = kindPrefix ? url.pathname.slice(kindPrefix.length) : '';
      if (kind && action === 'list') return sendJson(res, 200, kind.list(folder), origin);
      if (kind && action === 'file') {
        const name = url.searchParams.get('name') || '';
        const entry = kind.list(folder).files.filter((f) => f.name === name)[0];
        if (!entry || path.basename(name) !== name) return sendJson(res, 404, { error: 'That name is not in the list.' }, origin);
        const headers = { 'Content-Type': kind.contentType, 'Content-Length': entry.size, 'Cache-Control': 'no-store' };
        if (origin) headers['Access-Control-Allow-Origin'] = origin;
        res.writeHead(200, headers);
        const stream = fs.createReadStream(path.join(folder, name));
        stream.on('error', () => res.destroy());
        return stream.pipe(res);
      }
      return sendJson(res, 404, { error: 'Not found.' }, origin);
    } catch (e) {
      return sendJson(res, 500, { error: String(e && e.message ? e.message : e) }, origin);
    }
  });
}

function readConfig() {
  const configPath = process.env.CH_TREND_ZIP_CONFIG || path.join(os.homedir(), '.companyhub-trend-zip-reader.json');
  return fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, 'utf8')) : {};
}

function readFolderSetting() {
  if (process.env.CH_TREND_ZIP_DIR) return process.env.CH_TREND_ZIP_DIR;
  return String(readConfig().folder || '');
}

/** The two folders of the WebCTRL backup part: { backupFolder, packFolder } (empty text = not set). */
function readBackupSettings() {
  const config = readConfig();
  return { backupFolder: process.env.CH_BACKUP_DIR || String(config.backupFolder || ''), packFolder: process.env.CH_BACKUP_PACK_DIR || String(config.backupPackFolder || '') };
}

module.exports = { createReaderServer, listZips, listPointLists, isLocalRequest, isLocalAddress, isLocalHostHeader, isLocalOrigin, DEFAULT_PORT };

if (require.main === module) {
  const folder = readFolderSetting();
  if (!folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
    console.error('Set the trend zip folder: env CH_TREND_ZIP_DIR, or { "folder": "..." } in ' + (process.env.CH_TREND_ZIP_CONFIG || path.join(os.homedir(), '.companyhub-trend-zip-reader.json')));
    process.exit(1);
  }
  const port = parseInt(process.env.CH_TREND_ZIP_PORT, 10) || DEFAULT_PORT;
  createReaderServer(folder, readBackupSettings()).listen(port, '127.0.0.1', () => {
    console.log('Trend zip reader: http://127.0.0.1:' + port + ' (read only, this PC only). Zips found: ' + listZips(folder).files.length);
  });
}
