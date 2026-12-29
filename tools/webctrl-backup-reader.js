// tools/webctrl-backup-reader.js - the WebCTRL full backup part of the local reader (backlog 21142d60). tools/trend-zip-reader.js requires it.
// It lists the full backups (*_full.zip) of ONE folder, builds the pack of a backup with tools/webctrl-backup-pack.py (the one decoder), and serves the
// import of the site: the pack files of its review and the files of the shared store. No view of the site reads from here (app/bas-backup.js: every
// view reads the shared file store). It never opens the zip itself and never writes into the backup folder: the pack goes to its own folder.
//   GET  /backup/list                  -> { files: [{ name, size, mtime, pack: { state: 'none'|'building'|'ready'|'failed', seconds, message, info } }] }
//   POST /backup/build?name=<zip name> -> starts the build (one at a time). The request needs a local Origin header.
//   GET  /backup/pack?name=<zip>&file=<one of PACK_FILES>
//   GET  /backup/share?name=<zip>                         -> { manifest: { sha256, size }, files: [{ sha256, size }] } the files of the shared store of the site (tools/webctrl-backup-share.js), cut on the first call
//   GET  /backup/share-file?name=<zip>&sha256=<hex>       -> the bytes of ONE of those files. The import of the site sends them to the shared file store; every view of the site reads them from there.
// The share reads program-defaults.jsonl and audit-log.csv inside the reader (29 MB and 24 MB): the browser never loads them. No name or path from the request reaches the file system.
// Folders: env CH_BACKUP_DIR / CH_BACKUP_PACK_DIR, else "backupFolder" / "backupPackFolder" of the reader config file. A missing folder answers "not set".
// Test hooks: env CH_BACKUP_SCRIPT (the script to run instead of tools/webctrl-backup-pack.py), CH_BACKUP_PYTHON (the python program).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');
const { spawn } = require('child_process');
const BasBackup = require('../app/bas-backup.js'); // the owner of the setting groups and of the location key
const { buildShare } = require('./webctrl-backup-share.js');

const ZIP_PATTERN = /_full\.zip$/i;
const PACK_FILES = ['pack-info.json', 'units.jsonl', 'picture-list.csv', 'trend-points.csv', 'program-points.jsonl', 'unit-changes.jsonl']; // what the review of the import reads (the last two refresh the Equipment Matrix)
const DEFAULT_SCRIPT = path.join(__dirname, 'webctrl-backup-pack.py');
const LOG_HEAD = ['Date', 'Description', 'Details', 'Location', 'Operator'];

/** The one CSV reader of the site (lib/csv-parser.js has no module export: it is run in its own context, as the tests do). */
function loadCsvParser() {
  const sandbox = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'lib', 'csv-parser.js'), 'utf8'), sandbox);
  return sandbox.csvParseText;
}

function readJsonlRecords(file) {
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line))
    .filter((one) => !one._header);
}

/** The line of every program in program-defaults.jsonl as { program: [start, length] } (bytes). The 29 MB are read once to find the lines, then only one line at a time. */
function indexDefaults(file) {
  const buffer = fs.readFileSync(file);
  const index = {};
  let start = 0;
  while (start < buffer.length) {
    let end = buffer.indexOf(10, start);
    if (end < 0) end = buffer.length;
    const head = buffer.toString('utf8', start, Math.min(end, start + 400));
    const found = /^\{"program":("(?:[^"\\]|\\.)*")/.exec(head);
    if (found) index[JSON.parse(found[1])] = [start, end - start];
    start = end + 1;
  }
  return index;
}

function readLine(file, span) {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(span[1]);
    fs.readSync(fd, buffer, 0, span[1], span[0]);
    return JSON.parse(buffer.toString('utf8'));
  } finally {
    fs.closeSync(fd);
  }
}

/** What the share reads from ONE pack folder (each part is read when it is first asked for and kept while the reader runs). */
function createPackReader(folder) {
  const parts = {};
  const once = (key, make) => (parts[key] = parts[key] || make());
  const file = (name) => path.join(folder, name);
  const settings = () => once('settings', () => {
    const map = new Map();
    readJsonlRecords(file('settings-small.jsonl')).forEach((one) => map.set(one.ref, { program: one.program, saved: one.saved || {} }));
    return map;
  });
  const units = () => once('units', () => {
    const map = new Map();
    const shared = new Map(); // location key -> number of units with that exact location
    readJsonlRecords(file('units.jsonl')).forEach((unit) => {
      map.set(unit.ref, unit);
      const key = BasBackup.locationKey(BasBackup.unitLocation(unit) + '/' + unit.name);
      shared.set(key, (shared.get(key) || 0) + 1);
    });
    return { map: map, shared: shared };
  });
  const defaultsIndex = () => once('defaultsIndex', () => indexDefaults(file('program-defaults.jsonl')));
  const defaultsOf = (program) => {
    const span = defaultsIndex()[program];
    return span ? readLine(file('program-defaults.jsonl'), span).default || {} : null;
  };
  const programValues = () => once('programValues', () => {
    const out = {};
    Object.keys(defaultsIndex()).forEach((program) => {
      const values = {};
      const all = defaultsOf(program);
      Object.keys(all).forEach((key) => {
        if (BasBackup.settingOfKey(key)) values[key] = all[key];
      });
      out[program] = values;
    });
    return out;
  });
  const log = () => once('log', () => {
    const parse = loadCsvParser();
    const text = fs.readFileSync(file('audit-log.csv')); // bytes: the new line (10) and the quote mark (34) are single bytes in UTF-8
    const unitsAtPlace = units().shared;
    const byLocation = new Map(); // the records at the exact location of ONE unit
    const other = []; // every other record, in the order of the log: an area, a place that several units share, no place
    // The file is read in pieces of about 100 KB that end at the end of a record (an even number of quote marks), so that the reader never holds all 110,000 records at once.
    let from = 0;
    let first = true;
    while (from < text.length) {
      let to = Math.min(text.length, from + 100000);
      while (to < text.length) {
        const lineEnd = text.indexOf(10, to);
        to = lineEnd < 0 ? text.length : lineEnd + 1;
        let quotes = 0;
        for (let at = text.indexOf(34, from); at >= 0 && at < to; at = text.indexOf(34, at + 1)) quotes++;
        if (quotes % 2 === 0) break;
      }
      const rows = parse(text.toString('utf8', from, to));
      from = to;
      if (first) {
        first = false;
        if (rows[0].map((cell) => String(cell).trim()).join('|') !== LOG_HEAD.join('|')) throw new Error('The audit log has other columns than expected.');
        rows.shift();
      }
      rows.forEach((row) => {
        if (row.length < 5) return;
        const flat = JSON.stringify(row.slice(0, 5)); // kept as flat text: the cells of the parser are chains of one-letter pieces that use many times their size
        const key = row[3] && row[3] !== '-' ? BasBackup.locationKey(row[3]) : '';
        if (!key || unitsAtPlace.get(key) !== 1) return other.push(flat);
        if (!byLocation.has(key)) byLocation.set(key, []);
        byLocation.get(key).push(flat);
      });
    }
    return { byLocation: byLocation, other: other };
  });
  return {
    unitSettings(ref) {
      const one = settings().get(ref);
      if (!one) return null;
      const all = defaultsOf(one.program);
      const wanted = {};
      if (all) {
        Object.keys(all).forEach((key) => {
          if (Object.prototype.hasOwnProperty.call(one.saved, key) || BasBackup.settingOfKey(key)) wanted[key] = all[key];
        });
      }
      return { program: one.program, saved: one.saved, default: wanted, programKnown: !!all };
    },
    programValues() {
      return { programs: programValues() };
    },
    unitChanges(ref) {
      const unit = units().map.get(ref);
      if (!unit) return null;
      const key = BasBackup.locationKey(BasBackup.unitLocation(unit) + '/' + unit.name);
      const shared = units().shared.get(key) || 0;
      return { location: BasBackup.unitLocation(unit) + '/' + unit.name, shared: shared, rows: shared > 1 ? [] : (log().byLocation.get(key) || []).map((text) => JSON.parse(text)) };
    },
    /** The records of the log that are at no single unit, each as its JSON text, in the order of the log. */
    otherChanges() {
      return log().other;
    },
    /** A CSV file of the pack as a table (not kept: the share reads it once). */
    table(name) {
      return loadCsvParser()(fs.readFileSync(file(name), 'utf8'));
    },
  };
}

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
  const packReaders = {}; // pack folder name -> createPackReader
  const shares = {}; // pack folder name -> buildShare (cut once, kept while the reader runs)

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

  /** Answers a /backup/ request. send(status, body) sends JSON; sendFile(path, type) streams a file; sendBytes(bytes, type) sends bytes. -> true when handled. */
  function handle(req, url, send, sendFile, sendBytes) {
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
    if ((action === 'share' || action === 'share-file') && req.method === 'GET') {
      const entry = path.basename(name) === name ? entryOf(name) : null;
      if (!entry || packState(entry).state !== 'ready') return send(404, { error: 'That name has no pack.' }), true;
      const folder = packName(entry);
      const reader = (packReaders[folder] = packReaders[folder] || createPackReader(path.join(packFolder, folder)));
      try {
        const share = (shares[folder] = shares[folder] || buildShare(path.join(packFolder, folder), reader));
        if (action === 'share') {
          const files = [];
          share.blobs.forEach((blob, sha256) => files.push({ sha256: sha256, size: blob.size }));
          return send(200, { manifest: share.manifestBlob, files: files }), true;
        }
        const blob = share.blobs.get(url.searchParams.get('sha256') || ''); // the path of a picture comes from the list of the share, never from the request
        if (!blob) return send(404, { error: 'That file is not in the share.' }), true;
        return blob.bytes ? sendBytes(blob.bytes, 'application/octet-stream') : sendFile(blob.file, 'application/octet-stream'), true;
      } catch (e) {
        return send(404, { error: 'The pack does not hold what this needs: ' + e.message }), true;
      }
    }
    if (action === 'pack' && req.method === 'GET') {
      const entry = path.basename(name) === name ? entryOf(name) : null;
      if (!entry || packState(entry).state !== 'ready') return send(404, { error: 'That name has no pack.' }), true;
      const file = url.searchParams.get('file') || '';
      if (PACK_FILES.indexOf(file) === -1) return send(404, { error: 'That file is not served.' }), true;
      return sendFile(path.join(packFolder, packName(entry), file), contentTypeOf(file)), true;
    }
    send(405, { error: 'This request is not allowed.' });
    return true;
  }

  return { handle: handle, list: list, isSet: isSet, packName: packName };
}

module.exports = { createBackupService, createPackReader, PACK_FILES };
