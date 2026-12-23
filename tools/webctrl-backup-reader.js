// tools/webctrl-backup-reader.js - the WebCTRL full backup part of the local reader (backlog 21142d60). tools/trend-zip-reader.js requires it.
// It lists the full backups (*_full.zip) of ONE folder, builds the pack of a backup with tools/webctrl-backup-pack.py (the one decoder), and serves
// the pack files and pictures to the site. It never opens the zip itself and never writes into the backup folder: the pack goes to its own folder.
//   GET  /backup/list                  -> { files: [{ name, size, mtime, pack: { state: 'none'|'building'|'ready'|'failed', seconds, message, info } }] }
//   POST /backup/build?name=<zip name> -> starts the build (one at a time). The request needs a local Origin header.
//   GET  /backup/pack?name=<zip>&file=<one of PACK_FILES>
//   GET  /backup/picture?name=<zip>&file=<a PNG of the pictures folder of the pack>
// Folders: env CH_BACKUP_DIR / CH_BACKUP_PACK_DIR, else "backupFolder" / "backupPackFolder" of the reader config file. A missing folder answers "not set".
// Test hooks: env CH_BACKUP_SCRIPT (the script to run instead of tools/webctrl-backup-pack.py), CH_BACKUP_PYTHON (the python program).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ZIP_PATTERN = /_full\.zip$/i;
const PACK_FILES = ['units.jsonl', 'air-handlers.csv', 'picture-list.csv', 'settings-small.jsonl', 'schedules.jsonl', 'audit-log.csv', 'trend-points.csv', 'pack-info.json'];
const PICTURE_PATTERN = /^[A-Za-z0-9._-]+\.png$/;
const DEFAULT_SCRIPT = path.join(__dirname, 'webctrl-backup-pack.py');

function contentTypeOf(file) {
  if (file.endsWith('.json') || file.endsWith('.jsonl')) return 'application/json; charset=utf-8';
  return 'text/csv; charset=utf-8';
}

/** The service for one backup folder and one pack folder. options: { backupFolder, packFolder, script, python, isLocalOrigin }. */
function createBackupService(options) {
  const backupFolder = options.backupFolder || '';
  const packFolder = options.packFolder || '';
  const script = options.script || process.env.CH_BACKUP_SCRIPT || DEFAULT_SCRIPT;
  const python = options.python || process.env.CH_BACKUP_PYTHON || 'python';
  const isLocalOrigin = options.isLocalOrigin;
  let running = null; // { name, startedAt, message }
  const failed = {}; // pack folder name -> message of the last failed build (this run of the reader only)

  const isSet = () => !!backupFolder && !!packFolder && fs.existsSync(backupFolder) && fs.statSync(backupFolder).isDirectory();

  // The text of the script is part of the pack name: after a change of the decoder the old pack is not used, the reader builds a new one.
  const scriptStamp = fs.existsSync(script) ? crypto.createHash('sha256').update(fs.readFileSync(script, 'utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 8) : 'noscript';

  /** The folder name of a pack: the zip name, its size and its time, and the stamp of the script, so a changed zip or a changed script gives a new pack. */
  function packName(entry) {
    return entry.name.replace(/[^A-Za-z0-9._-]/g, '_') + '-' + entry.size + '-' + entry.mtime + '-' + scriptStamp;
  }

  function zips() {
    return fs
      .readdirSync(backupFolder)
      .filter((name) => ZIP_PATTERN.test(name))
      .map((name) => ({ name: name, stat: fs.statSync(path.join(backupFolder, name)) }))
      .filter((one) => one.stat.isFile())
      .map((one) => ({ name: one.name, size: one.stat.size, mtime: Math.round(one.stat.mtimeMs) }))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  function packState(entry) {
    const folder = packName(entry);
    if (running && running.name === entry.name) return { state: 'building', seconds: Math.round((Date.now() - running.startedAt) / 1000), message: running.message };
    const infoPath = path.join(packFolder, folder, 'pack-info.json');
    if (fs.existsSync(infoPath)) {
      let info = null;
      try {
        info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
      } catch (e) {
        return { state: 'failed', seconds: 0, message: 'The pack information could not be read.' };
      }
      return { state: 'ready', seconds: 0, message: '', info: info };
    }
    if (failed[folder]) return { state: 'failed', seconds: 0, message: failed[folder] };
    return { state: 'none', seconds: 0, message: '' }; // a leftover ".part" folder is not a pack
  }

  function list() {
    if (!isSet()) return { notSet: true, files: [] };
    return { files: zips().map((entry) => Object.assign({}, entry, { pack: packState(entry) })) };
  }

  function entryOf(name) {
    return zips().filter((entry) => entry.name === name)[0] || null;
  }

  function startBuild(entry) {
    const folder = packName(entry);
    const partFolder = path.join(packFolder, folder + '.part');
    fs.mkdirSync(packFolder, { recursive: true });
    if (fs.existsSync(partFolder)) fs.rmSync(partFolder, { recursive: true, force: true }); // the leftover of a stopped build, inside the pack folder
    running = { name: entry.name, startedAt: Date.now(), message: 'Started' };
    delete failed[folder];
    const child = spawn(python, ['-I', script, path.join(backupFolder, entry.name), partFolder, '--no-csv-stamp'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const keep = (chunk) => {
      const lines = String(chunk).split(/\r?\n/).filter(Boolean);
      if (lines.length) running.message = lines[lines.length - 1].slice(0, 300);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const finish = (code, text) => {
      const message = running ? running.message : '';
      running = null;
      if (code === 0) {
        try {
          fs.renameSync(partFolder, path.join(packFolder, folder));
          return;
        } catch (e) {
          failed[folder] = 'The pack could not be finished: ' + e.message;
          return;
        }
      }
      failed[folder] = text || 'The build stopped with code ' + code + '. ' + message;
    };
    child.on('error', (e) => finish(-1, 'The build could not start: ' + e.message));
    child.on('exit', (code) => {
      if (running) finish(code, '');
    });
  }

  /** Answers a /backup/ request. send(status, body, headers?) sends JSON; sendFile(path, type, status) streams a file. -> true when handled. */
  function handle(req, url, send, sendFile) {
    const action = url.pathname.slice('/backup/'.length);
    if (!isSet()) {
      send(200, { notSet: true, files: [] });
      return true;
    }
    if (action === 'list' && req.method === 'GET') {
      send(200, list());
      return true;
    }
    const name = url.searchParams.get('name') || '';
    if (action === 'build' && req.method === 'POST') {
      if (!req.headers.origin || !isLocalOrigin(req.headers.origin)) return send(403, { error: 'A build can only be started from a page of this PC.' }), true;
      const entry = path.basename(name) === name ? entryOf(name) : null;
      if (!entry) return send(404, { error: 'That name is not in the list.' }), true;
      if (running) return send(409, { error: 'A build is running now.', name: running.name }), true;
      if (packState(entry).state === 'ready') return send(200, { pack: packState(entry) }), true;
      startBuild(entry);
      return send(202, { pack: packState(entry) }), true;
    }
    if ((action === 'pack' || action === 'picture') && req.method === 'GET') {
      const entry = path.basename(name) === name ? entryOf(name) : null;
      if (!entry || packState(entry).state !== 'ready') return send(404, { error: 'That name has no pack.' }), true;
      const file = url.searchParams.get('file') || '';
      const folder = path.join(packFolder, packName(entry));
      if (action === 'pack') {
        if (PACK_FILES.indexOf(file) === -1) return send(404, { error: 'That file is not served.' }), true;
        return sendFile(path.join(folder, file), contentTypeOf(file)), true;
      }
      const picturesFolder = path.join(folder, 'pictures');
      if (!PICTURE_PATTERN.test(file) || !fs.existsSync(picturesFolder) || fs.readdirSync(picturesFolder).indexOf(file) === -1) return send(404, { error: 'That picture is not in the pack.' }), true;
      return sendFile(path.join(picturesFolder, file), 'image/png'), true;
    }
    send(405, { error: 'This request is not allowed.' });
    return true;
  }

  return { handle: handle, list: list, isSet: isSet, packName: packName };
}

module.exports = { createBackupService, PACK_FILES };
