// tools/webctrl-backup-share.js - cuts the pack of a WebCTRL full backup into the files of the shared file store of the site (backlog a7fb4286).
// The local reader (tools/webctrl-backup-reader.js) calls it and hands the files to the import in the browser; every signed-in user then reads them
// from the store (app/bas-backup.js). Nothing is written: the files are made in memory, the pictures are read from the pack as they are.
//   The list ("manifest", itself one stored file):
//     { v, header, file, counts, groups: [{ id, building, refs }], files: { <name>: { sha256, size } }, programs: { <program>: <name> },
//       pictures: { <picture file>: { sha256, size } }, otherChanges, otherTrendPoints }
//   A group = the units of one building, cut into parts of at most GROUP_UNITS units that are neighbors in the WebCTRL tree, so that one click on a
//   unit downloads only the small files of its group. Files of a group <id>:
//     units/<id>          the lines of units.jsonl                      settings/<id>      { <ref>: the answer of unitSettings } (pack reader)
//     settings-full/<id>  the lines of settings.jsonl (every saved value)  changes/<id>       { <ref>: the answer of unitChanges } (pack reader)
//     links/<id>          the lines of links.jsonl with an end in the group  trend-points/<id>  the rows of trend-points.csv
//   Whole files: programs/<n> (one line of program-defaults.jsonl), program-values (the answer of programValues), unit-names ({ labels: { <ref>: "Building > Area > Name" }, ids: { <unit id>: <ref> } }),
//   schedules, alarms, air-handlers, program-points, unit-changes, picture-list, pack-info, changes-other/<n> (the log rows that are at no single unit, the newest
//   first), trend-points-other (the rows of trend-points.csv of a device or an area: they belong to no unit).
// Every file but a picture is gzip with a fixed head, so the same pack gives the same bytes and the same sha256: the same import again sends nothing.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const BasBackup = require('../app/bas-backup.js'); // the owner of the location and the label of a unit

const GROUP_UNITS = 100;
const OTHER_CHANGE_ROWS = 10000;
const PICTURE_PATTERN = /\.png$/i; // every PNG of the pack: a file is asked for by its sha256, so its name never reaches the file system from a request

const sha256Of = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** gzip with no time and no system mark in the head: the bytes do not depend on the computer or the hour. */
function packBytes(text) {
  const bytes = zlib.gzipSync(Buffer.from(text, 'utf8'), { level: 9 });
  bytes.writeUInt32LE(0, 4);
  bytes[9] = 255;
  return bytes;
}

/** A JSONL file of the pack as { headerLine, records: [{ line, value }] }: the lines stay as the pack wrote them. */
function readJsonLines(file) {
  let headerLine = '';
  const records = [];
  fs.readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .forEach((line) => {
      if (!line.trim()) return;
      const value = JSON.parse(line);
      if (value && value._header && !headerLine) headerLine = line;
      else records.push({ line: line, value: value });
    });
  return { headerLine: headerLine, records: records };
}

const csvCell = (cell) => (/[",\r\n]/.test(cell) ? '"' + String(cell).replace(/"/g, '""') + '"' : String(cell));
const csvText = (rows) => rows.map((cells) => cells.map(csvCell).join(',')).join('\n') + '\n';

/** The groups of the units: [{ id, building, refs }]. Buildings and units in the order of their text, so the cut is the same on every run. */
function groupsOf(units, groupUnits) {
  const byBuilding = new Map();
  units.forEach((unit) => {
    const building = unit.building || '';
    if (!byBuilding.has(building)) byBuilding.set(building, []);
    byBuilding.get(building).push({ ref: unit.ref, place: BasBackup.unitLocation(unit) + '/' + unit.name });
  });
  const groups = [];
  [...byBuilding.keys()].sort().forEach((building) => {
    const list = byBuilding.get(building).sort((a, b) => (a.place < b.place ? -1 : a.place > b.place ? 1 : a.ref < b.ref ? -1 : 1));
    const parts = Math.ceil(list.length / groupUnits);
    const size = Math.ceil(list.length / parts);
    for (let from = 0; from < list.length; from += size) {
      groups.push({ id: 'g' + (groups.length + 1), building: building, refs: list.slice(from, from + size).map((one) => one.ref) });
    }
  });
  return groups;
}

/**
 * The share of one pack. packReader = createPackReader(packFolder) of tools/webctrl-backup-reader.js (the one reader of the settings and the log).
 * -> { manifest, manifestBlob: { sha256, size }, blobs: Map(sha256 -> { size, bytes } or { size, file }) }
 */
function buildShare(packFolder, packReader, options) {
  const groupUnits = (options && options.groupUnits) || GROUP_UNITS;
  const file = (name) => path.join(packFolder, name);
  const blobs = new Map();
  const files = {};
  const put = (name, text) => {
    const bytes = packBytes(text);
    const sha256 = sha256Of(bytes);
    if (!blobs.has(sha256)) blobs.set(sha256, { size: bytes.length, bytes: bytes });
    files[name] = { sha256: sha256, size: bytes.length };
  };

  const info = JSON.parse(fs.readFileSync(file('pack-info.json'), 'utf8'));
  const units = readJsonLines(file('units.jsonl'));
  const groups = groupsOf(units.records.map((one) => one.value), groupUnits);
  const groupOfRef = new Map();
  groups.forEach((group) => group.refs.forEach((ref) => groupOfRef.set(ref, group.id)));
  /** The lines of a JSONL file in the files of the groups that refsOf(value) names: { <group id>: [line] }. */
  const linesByGroup = (records, refsOf) => {
    const out = {};
    groups.forEach((group) => (out[group.id] = []));
    records.forEach((one) => {
      const ids = new Set(refsOf(one.value).map((ref) => groupOfRef.get(ref)).filter(Boolean));
      ids.forEach((id) => out[id].push(one.line));
    });
    return out;
  };
  const putLines = (prefix, headerLine, byGroup) => groups.forEach((group) => put(prefix + group.id, [headerLine].concat(byGroup[group.id]).join('\n') + '\n'));

  putLines('units/', units.headerLine, linesByGroup(units.records, (unit) => [unit.ref]));
  const fullSettings = readJsonLines(file('settings.jsonl'));
  putLines('settings-full/', fullSettings.headerLine, linesByGroup(fullSettings.records, (one) => [one.ref]));
  const links = readJsonLines(file('links.jsonl'));
  putLines('links/', links.headerLine, linesByGroup(links.records, (link) => [link.from, link.to]));

  const trendTable = packReader.table('trend-points.csv');
  const trendRefColumn = trendTable[0].map((cell) => String(cell).trim().toLowerCase()).indexOf('unit_ref');
  const trendRows = {};
  const otherTrendRows = [];
  groups.forEach((group) => (trendRows[group.id] = [trendTable[0]]));
  trendTable.slice(1).forEach((cells) => {
    const id = groupOfRef.get(cells[trendRefColumn]);
    (id ? trendRows[id] : otherTrendRows).push(cells);
  });
  put('trend-points-other', csvText([trendTable[0]].concat(otherTrendRows)));

  let unitChangeRows = 0;
  groups.forEach((group) => {
    const settings = {};
    const changes = {};
    group.refs.forEach((ref) => {
      const own = packReader.unitSettings(ref);
      if (own) settings[ref] = own;
      changes[ref] = packReader.unitChanges(ref);
      unitChangeRows += changes[ref].rows.length;
    });
    put('settings/' + group.id, JSON.stringify(settings));
    put('changes/' + group.id, JSON.stringify(changes));
    put('trend-points/' + group.id, csvText(trendRows[group.id]));
  });

  const programs = {};
  const programLines = readJsonLines(file('program-defaults.jsonl')).records;
  programLines.forEach((one, index) => {
    programs[one.value.program] = 'programs/' + (index + 1);
    put(programs[one.value.program], one.line);
  });
  put('program-values', JSON.stringify(packReader.programValues()));

  const names = { labels: {}, ids: {} };
  units.records.forEach((one) => {
    names.labels[one.value.ref] = (one.value.building ? one.value.building + ' > ' : '') + BasBackup.unitLabel(one.value);
    names.ids[one.value.id] = one.value.ref;
  });
  put('unit-names', JSON.stringify(names));

  const schedules = fs.readFileSync(file('schedules.jsonl'), 'utf8');
  const alarms = fs.readFileSync(file('alarm-events.jsonl'), 'utf8');
  put('schedules', schedules);
  put('alarms', alarms);
  put('air-handlers', fs.readFileSync(file('air-handlers.csv'), 'utf8'));
  // The points of each program and the log lines that tell what happened to a unit (the refresh of the Equipment Matrix reads them). A pack made before 2026-12-29 has neither file.
  ['program-points', 'unit-changes'].forEach((name) => {
    if (fs.existsSync(file(name + '.jsonl'))) put(name, fs.readFileSync(file(name + '.jsonl'), 'utf8'));
  });
  put('picture-list', fs.readFileSync(file('picture-list.csv'), 'utf8'));
  put('pack-info', JSON.stringify(info));

  // Each row as its JSON text, the newest first: the log of a real backup is not in the order of time. A row with a date that cannot be read is last.
  const otherRows = packReader
    .otherChanges()
    .map((rowText, index) => ({ rowText: rowText, index: index, iso: (BasBackup.logEventsOf([JSON.parse(rowText)])[0] || { iso: '' }).iso }))
    .sort((a, b) => (a.iso < b.iso ? 1 : a.iso > b.iso ? -1 : b.index - a.index))
    .map((one) => one.rowText);
  for (let from = 0; from < otherRows.length; from += OTHER_CHANGE_ROWS) {
    put('changes-other/' + (from / OTHER_CHANGE_ROWS + 1), '[' + otherRows.slice(from, from + OTHER_CHANGE_ROWS).join(',') + ']');
  }

  const pictures = {};
  const picturesFolder = file('pictures');
  (fs.existsSync(picturesFolder) ? fs.readdirSync(picturesFolder) : [])
    .filter((name) => PICTURE_PATTERN.test(name))
    .sort()
    .forEach((name) => {
      const picturePath = path.join(picturesFolder, name);
      const bytes = fs.readFileSync(picturePath);
      const sha256 = sha256Of(bytes);
      if (!blobs.has(sha256)) blobs.set(sha256, { size: bytes.length, file: picturePath }); // the bytes are read again when the file is asked for
      pictures[name] = { sha256: sha256, size: bytes.length };
    });

  const countLines = (text) => text.split(/\r?\n/).filter((line) => line.trim()).length - 1; // without the header line
  const manifest = {
    v: 1,
    header: info._header,
    file: info.zip,
    counts: {
      units: units.records.length,
      programs: programLines.length,
      links: links.records.length,
      scheduleOwners: countLines(schedules),
      alarmRows: countLines(alarms),
      trendPoints: trendTable.length - 1,
      auditRows: unitChangeRows + otherRows.length,
      pictures: Object.keys(pictures).length,
    },
    groups: groups,
    files: files,
    programs: programs,
    pictures: pictures,
    otherChanges: otherRows.length,
    otherTrendPoints: otherTrendRows.length,
  };
  const manifestBytes = packBytes(JSON.stringify(manifest));
  const manifestBlob = { sha256: sha256Of(manifestBytes), size: manifestBytes.length };
  blobs.set(manifestBlob.sha256, { size: manifestBytes.length, bytes: manifestBytes });
  return { manifest: manifest, manifestBlob: manifestBlob, blobs: blobs };
}

module.exports = { buildShare, GROUP_UNITS };
