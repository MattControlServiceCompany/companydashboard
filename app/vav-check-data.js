// app/vav-check-data.js
//
// The data side of the box checks (the VAV Check): reading and saving WebCTRL point list reports and trend zip results, the folder of this PC, the
// air handler of each box, the program update date and the removal of a saved report. There is no page here: the Equipment Check page
// (app/equipment-check-page.js) shows it all and calls the window functions at the end of this file.
//
// Every decision is made by VavCheck (app/vav-check.js, the one owner). This file only reads files and saves.
// CSV text: csvParseText (lib/csv-parser.js). Header: emDetectColMap (app/equipment-matrix.js).
// Trend zips (WebCTRL graph exports): read with btReadTrendZip (app/bas-trends.js, the one zip reader) by the ONE run of the folder loader (btFolderLoad),
// which stores the samples for the graphs and gives each zip to this file (vavConsumer); a zip is matched to a box by the building, area and program
// of the path in the file (VavCheck.planTrendUnits); the proofs are VavCheck.trendEvidence. Only the results are saved here.
// Data (shared key, class SYNCED, prefix en_bas_ in app/sync-classification.js; read and written only through DB.get / DB.set):
//   en_bas_vavcheck_<projectId>   { version:1, buildings:{ "<building>": { reports:[ report, ... ],      newest report first
//                                    programUpdatedAt: epoch ms (the program update date, trend proofs use samples from then on),
//                                    trends:{ "<box key>": { fileName, importedAt, first, last, since, hasBefore, proofs:{...} } } } } }
// Nothing is written to a synced key unless a file or a person asks for it. On the local site (localhost:8888) new files of the folder of this PC are
// read through the reader (tools/trend-zip-reader.js, 127.0.0.1:8899). What the folder run handled is a local ledger (never synced).
(function () {
  'use strict';

  function whoName() {
    try {
      return (typeof currentUser !== 'undefined' && currentUser && (currentUser.name || currentUser.email)) || '';
    } catch (e) {
      return '';
    }
  }
  function projectsList() {
    var list = typeof sget === 'function' ? sget('en_projects', []) : [];
    return Array.isArray(list) ? list : [];
  }
  function keyOf(pid) {
    return 'en_bas_vavcheck_' + pid;
  }
  function storeOf(pid) {
    var stored = DB.get(keyOf(pid), null);
    return stored && typeof stored === 'object' && stored.buildings ? stored : VavCheck.emptyStore();
  }
  var stamp = VavCheck.timeText; // the one time text (local time of this computer), also used in the Excel file

  // --- the air handler of each box (AirSource.airHandlerOfUnit, the one owner; the Checklist of the Equipment Matrix saves it) -------------
  // A row with a WebCTRL path names the building as the report does. A row of a points list with no path holds the building name of the project
  // ("North Offices" for "FAC North Offices"): projectBuilding (btTzBuildingOfUnits: the name, the saved alias, else the units of the report) says which one it is.
  // The rule is BasDiff.rowInBuilding (app/bas-diff.js): the Equipment Check page and the trend zip loader use the same one.
  function pathText(location) {
    return EquipmentCheck.pathText(location);
  }
  // Sets box.airHandler (the name or "Not known") and box.airKnown on each box. -> the air handler names of the building, for the filter.
  function addAirHandlers(evaluated, pid, building) {
    var matrix = typeof emLoadMatrix === 'function' ? emLoadMatrix(pid) : null;
    var rows = (matrix && matrix.rows) || [];
    var links = sget('en_bas_airsource_' + pid, null);
    var names = {};
    var unitPaths = evaluated.boxes.map(function (box) {
      return BasDiff.pathParts(box.location).concat(box.program).join(' / ');
    });
    var projectBuilding = btTzBuildingOfUnits(building, unitPaths, pid);
    AirSource.airHandlerNames(rows, function (row) {
      return BasDiff.rowInBuilding(row, building, projectBuilding);
    }).forEach(function (name) {
      names[name] = true;
    });
    evaluated.boxes.forEach(function (box) {
      var fitsBuilding = function (row) {
        return BasDiff.rowInBuilding(row, building, projectBuilding) && (!row.bacnetLocation || !box.location || pathText(row.bacnetLocation) === pathText(box.location));
      };
      var link = AirSource.airHandlerOfUnit(rows, links, box.program, fitsBuilding);
      box.airKnown = !!link;
      box.airHandler = AirSource.airHandlerText(link);
      if (link) names[link.source] = true;
    });
    return Object.keys(names).sort(function (a, b) {
      return a.localeCompare(b, undefined, { numeric: true });
    });
  }

  function plural(count, one, many) {
    return count + ' ' + (count === 1 ? one : many);
  }

  // --- reading and saving files: one core for the import buttons and for the folder of this PC --------------------------------
  // `files` are File objects (or objects with the same name, lastModified, text() and arrayBuffer()). Nothing is saved while they are read.
  // One entry per file: { name, used, lines, items, fromReader }. `lines` say what happened to the file, in words; `fromReader` is true when the file
  // could not be fetched from the folder reader (the folder run then reads it again later).
  async function readReportFiles(files) {
    var entries = files.map(function (file) {
      return { name: file.name, used: false, lines: [], items: [], fromReader: false };
    });
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      try {
        var rows = csvParseText(await file.text());
        var read = VavCheck.readReport(rows, rows.length ? emDetectColMap(rows[0]) : null);
        if (read.error) {
          entries[i].lines.push(read.error);
          continue;
        }
        if (!read.counts.boxes) {
          entries[i].lines.push('no VAV box found (a box has an Air Flow point and an Air Flow Set Point point).');
          continue;
        }
        read.buildings.forEach(function (item) {
          entries[i].items.push({ building: item.building, boxes: item.counts.boxes, report: VavCheck.finishReport(item, file.name, file.lastModified, whoName(), Date.now()) });
        });
      } catch (e) {
        entries[i].lines.push('could not be read (' + (e && e.message ? e.message : e) + ').');
        entries[i].fromReader = !!(e && e.fromReader);
      }
    }
    return entries;
  }

  // The saved key is read again right before the write, and the reports are added to what is saved at that moment: a change that synced
  // while the files were read is kept. Writes only when a report was really added. Returns { lastBuilding, boxesSaved, boxKeys }.
  // `cause` names an automatic save (the folder): DB.set keeps a save that no person and no named cause made in this browser only.
  async function saveReports(pid, entries, cause) {
    var store = storeOf(pid);
    var changed = false;
    var lastBuilding = '';
    var boxesSaved = 0;
    var boxKeys = [];
    entries.forEach(function (entry) {
      entry.items.forEach(function (item) {
        var added = VavCheck.addReport(store, item.building, item.report);
        lastBuilding = item.building;
        if (!added.added) {
          entry.alreadySaved = true;
          entry.lines.push(item.building + ' is already saved (same content as the report of ' + stamp(added.duplicateOf.at, added.duplicateOf.atSource) + '), counted once.');
          return;
        }
        store = added.store;
        changed = true;
        entry.used = true;
        boxesSaved += item.boxes;
        Object.keys(item.report.boxes).forEach(function (key) {
          boxKeys.push(item.building + '\n' + key);
        });
        entry.lines.push('saved ' + plural(item.boxes, 'box', 'boxes') + ' of ' + item.building + ', report time ' + stamp(item.report.at, item.report.atSource) + '.');
      });
    });
    if (changed) await DB.set(keyOf(pid), store, cause);
    return { lastBuilding: lastBuilding, boxesSaved: boxesSaved, boxKeys: boxKeys };
  }

  function entryLines(entries) {
    return entries.map(function (entry) {
      return entry.name + ': ' + entry.lines.join(' ');
    });
  }

  // The message is one line ("2 files read. Reports saved for 6 boxes. 1 file not used.") and, closed under it, one line per file with its reason.
  // Reads and saves the point list reports for one project. -> { line, lines, lastBuilding } (the words of the message).
  async function importFilesInto(pid, files) {
    var entries = await readReportFiles(files); // the files are read first, then the key is read again
    var saved = await saveReports(pid, entries, 'VAV Check: import point list reports'); // many files can take longer than a click counts
    var notUsed = entries.filter(function (one) { return !one.used; }).length;
    return {
      line: plural(files.length, 'file', 'files') + ' read. Reports saved for ' + plural(saved.boxesSaved, 'box', 'boxes') + '.' + (notUsed ? ' ' + plural(notUsed, 'file', 'files') + ' not used.' : ''),
      lines: entryLines(entries),
      lastBuilding: saved.lastBuilding,
    };
  }

  // A source with no sample is a point that was not trended: the line says so and names each one, and no box is marked.
  function noSampleLine(notRead) {
    return plural(notRead.length, 'point', 'points') + ' with no sample (not trended, no fault of a box): ' + notRead.map(function (one) { return one.path + ' (' + one.reason.replace(/\.$/, '') + ')'; }).join('; ') + '.';
  }
  function noSampleText(entries) {
    var count = entries.reduce(function (sum, one) { return sum + (one.noSample || 0); }, 0);
    return count ? ' ' + plural(count, 'point', 'points') + ' with no sample (not trended).' : '';
  }

  // Matches the units of a parsed zip (btReadTrendZip) to the boxes of one project by building, area and program of the path, works out the proofs
  // and keeps only the results. The import buttons (readTrendFiles) and the shared folder run (vavFolderConsumer) both use it: ONE matcher.
  // fill(entry, name, merged) puts the items and the lines of the zip into the entry { name, used, lines, items, fromReader, unmatched };
  // `unmatched` is true when a unit of the zip found no box (a later point list report may fit it).
  function trendMatcher(pid) {
    var first = storeOf(pid);
    var targets = VavCheck.trendTargets(first);
    var boxInfo = {}; // building -> { key -> evaluated box } (the setpoints of the newest report)
    function boxOf(building, key) {
      if (!boxInfo[building]) {
        var byKey = {};
        var list = VavCheck.reportsOf(first, building);
        if (list.length) VavCheck.evaluate(list).boxes.forEach(function (box) { byKey[box.key] = box; });
        boxInfo[building] = byKey;
      }
      return boxInfo[building][key];
    }
    return {
      fill: async function (entry, name, merged) {
        if (merged.notRead && merged.notRead.length) {
          entry.noSample = merged.notRead.length;
          entry.lines.push(noSampleLine(merged.notRead));
        }
        if (!merged.units || !merged.units.length) {
          entry.lines.push('the zip holds no one-point trend files with a path, so it cannot be matched to a box.');
          entry.unmatched = true;
          return;
        }
        var plan = VavCheck.planTrendUnits(merged.units, targets);
        plan.unmatched.forEach(function (one) {
          entry.lines.push('not matched: ' + one.reason + '.');
          entry.unmatched = true;
        });
        for (var m = 0; m < plan.matched.length; m++) {
          var one = plan.matched[m];
          var box = boxOf(one.target.building, one.target.key);
          var evidence = VavCheck.trendEvidence(one.series, { since: VavCheck.sinceOf(first, one.target.building), setpoints: box ? box.setpoints : null, facts: box ? box.facts : null });
          entry.items.push({ target: one.target, record: VavCheck.trendRecord(name, Date.now(), evidence) });
          await btYieldToBrowser(); // a zip of a whole building holds many boxes
        }
      },
    };
  }
  function trendEntry(name) {
    return { name: name, used: false, lines: [], items: [], fromReader: false, unmatched: false };
  }
  // A zip that could not be read or is no trend zip: the line says why.
  function trendFailure(entry, e) {
    if (e && e.notRead) {
      entry.noSample = e.notRead.length;
      entry.lines.push('holds no sample. ' + noSampleLine(e.notRead));
    } else if (e && e.notUsable) entry.lines.push('is not a trend zip (' + e.message.replace(/\.$/, '') + ').');
    else entry.lines.push('could not be read (' + (e && e.message ? e.message : e) + ').');
    entry.fromReader = !!(e && e.fromReader);
  }

  // The saved key is read again right before the write. A zip is used when at least one of its boxes got a saved result.
  // Writes only when a result was really saved. Returns { savedCount, lastBuilding, boxKeys }.
  async function saveTrends(pid, entries, cause) {
    var store = storeOf(pid);
    var savedBoxes = {};
    var lastBuilding = '';
    entries.forEach(function (entry) {
      entry.items.forEach(function (item) {
        var added = VavCheck.addTrend(store, item.target.building, item.target.key, item.record);
        if (!added.saved) {
          entry.alreadySaved = true;
          entry.lines.push(item.target.program + ' not changed: ' + added.why + '.');
          return;
        }
        store = added.store;
        savedBoxes[item.target.building + '\n' + item.target.key] = true;
        entry.used = true;
        lastBuilding = item.target.building;
        var proven = VavCheck.TREND_ORDER.filter(function (proof) {
          return item.record.proofs[proof].state === 'PASS';
        }).length;
        entry.lines.push('saved the trend result of ' + item.target.program + ' (' + proven + ' of ' + VavCheck.TREND_ORDER.length + ' proofs passed).');
      });
    });
    var boxKeys = Object.keys(savedBoxes);
    if (boxKeys.length) await DB.set(keyOf(pid), store, cause);
    return { savedCount: boxKeys.length, lastBuilding: lastBuilding, boxKeys: boxKeys };
  }

  // --- the folder of this PC (backlog 10eba04b) ---------------------------------------------------------------------------------
  // New point list reports and trend zips of the folder that the reader of this PC serves (tools/trend-zip-reader.js) are loaded by themselves,
  // through the same read and save code as the import buttons. Local site only (localhost or 127.0.0.1, port 8888). Read only: no file is changed.
  // The ledger of what was handled is ONE local record per project (key "vavcheckfolder|<projectId>", same shape as the trend zip ledger:
  // { v, zips: { name: { size, mtime, readAt, ... } } }). It stays in this browser and is never synced.
  var EARLIEST_UPDATE = Date.UTC(2000, 0, 1);
  var FOLDER_CAUSE = 'auto: VAV Check, new files in the folder';
  var FOLDER_LOOKBACK = 10; // with no saved report: the newest owned point list among the newest 10 files
  var folderState = { pid: '', running: false, again: null, promise: null, line: '', lines: [], title: '' };

  function folderLedgerKey(pid) {
    return 'vavcheckfolder|' + pid;
  }
  function folderLedgerGet(pid) {
    return btGraphGet(folderLedgerKey(pid)).then(function (rec) {
      return rec && rec.zips ? rec : { v: 1, zips: {} };
    });
  }
  // A report that a person deletes on the page must not come back from the folder: its file name is marked in the ledger.
  async function folderMarkDeleted(pid, fileName) {
    var ledger = await folderLedgerGet(pid);
    ledger.zips[fileName] = { deleted: true, deletedAt: Date.now() };
    await btGraphPut(folderLedgerKey(pid), ledger);
  }

  function folderClock() {
    return new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
  function setFolderStatus(pid, line, lines) {
    if (folderState.pid !== pid) return false; // the project was changed during the run: this result is not kept for the other project
    folderState.line = line;
    folderState.lines = lines || [];
    folderState.title = 'Show each file';
    if (typeof window.ecFolderStatusChanged === 'function') window.ecFolderStatusChanged(pid); // the Equipment Check page shows the same line and list
    return true;
  }
  function folderFile(name, mtime, getBytes) {
    function bytes() {
      return getBytes(name).catch(function (e) {
        var failure = new Error(e && e.message ? e.message : String(e));
        failure.fromReader = true;
        throw failure;
      });
    }
    return {
      name: name,
      lastModified: mtime,
      arrayBuffer: bytes,
      text: function () {
        return bytes().then(function (buffer) {
          return new TextDecoder('utf-8').decode(buffer);
        });
      },
    };
  }
  function newestReportAt(store) {
    var newest = 0;
    Object.keys(store.buildings).forEach(function (building) {
      VavCheck.reportsOf(store, building).forEach(function (report) {
        if (report.at > newest) newest = report.at;
      });
    });
    return newest;
  }
  function updateDates(store) {
    var dates = {};
    Object.keys(store.buildings).forEach(function (building) {
      var at = VavCheck.sinceOf(store, building);
      if (at) dates[building] = at;
    });
    return dates;
  }
  function listsKeyOf(store) {
    var ids = [];
    Object.keys(store.buildings).forEach(function (building) {
      VavCheck.reportsOf(store, building).forEach(function (report) {
        ids.push(building + '|' + report.id);
      });
    });
    return ids.sort().join(';');
  }

  // --- the VAV Check as a user of the shared folder run -------------------------------------------------------------------------
  // The zips of the folder are read ONCE by the shared run (bas-trends.js btFolderLoad / btTzRun): it hands each parsed zip to this consumer, which
  // matches the units to the boxes of every project that has VAV Check data and saves the trend results (not the samples, those go to the Trend Graphs).
  // The ledger is the one of the shared run (the zip row, part "vav": { "<projectId>": { datesKey, listsKey, unmatched } }).
  // A zip is used for a project only when its file time is not before the program update date of the project's buildings. It is used again when
  // that date changed (datesKey) or, when a unit found no box, when the saved point list reports changed (listsKey).
  var vavFolder = { ledger: null, files: {}, projects: [], runAt: 0 };

  // The zips an older version of this page handled (the local record "vavcheckfolder|<projectId>") count as handled here: they are taken over once.
  async function vavAdoptOldRows(ledger) {
    if (ledger.adopted && ledger.adopted.vav) return false;
    var projects = projectsList();
    for (var i = 0; i < projects.length; i++) {
      var pid = projects[i].id;
      var old = await folderLedgerGet(pid);
      Object.keys(old.zips).forEach(function (name) {
        var oldRow = old.zips[name];
        if (!/\.zip$/i.test(name) || oldRow.deleted || !oldRow.datesKey) return;
        var row = ledger.zips[name];
        if (row && (row.size !== oldRow.size || row.mtime !== oldRow.mtime)) return; // the file changed since: nothing to take over
        row = ledger.zips[name] = row || { size: oldRow.size, mtime: oldRow.mtime };
        row.vav = row.vav || {};
        if (!row.vav[pid]) row.vav[pid] = { datesKey: oldRow.datesKey, listsKey: oldRow.listsKey, unmatched: !!oldRow.unmatched };
      });
    }
    ledger.adopted = Object.assign({}, ledger.adopted, { vav: true });
    return true;
  }

  function vavProjectOf(pid) {
    var store = storeOf(pid);
    var dates = updateDates(store);
    var earliest = Object.keys(dates).reduce(function (least, building) {
      return !least || dates[building] < least ? dates[building] : least;
    }, 0);
    return {
      pid: pid,
      store: store,
      earliest: earliest,
      datesKey: 'rule ' + VavCheck.TREND_RULE_VERSION + ';' + Object.keys(dates).sort().map(function (building) { return building + '=' + dates[building]; }).join(';'),
      listsKey: listsKeyOf(store),
      matcher: earliest ? trendMatcher(pid) : null,
      entries: [], // read, not saved yet
      all: [], // every entry of this run (the lines of the status)
      boxKeys: {},
      parts: {}, // zip name -> the ledger part
      olderZips: 0,
      zipsListed: 0,
    };
  }
  // Does the project use this zip? (a file time before the program update date: no; a part with the same dates and lists: no)
  function vavWants(project, file, row) {
    if (!project.earliest || file.mtime < project.earliest) return false;
    var part = row && row.vav && row.vav[project.pid];
    return !part || part.datesKey !== project.datesKey || (!!part.unmatched && part.listsKey !== project.listsKey);
  }

  var vavConsumer = {
    id: 'vav',
    begin: async function (files, ledger) {
      vavFolder.ledger = ledger;
      vavFolder.files = {};
      files.forEach(function (file) {
        vavFolder.files[file.name] = file;
      });
      var changed = await vavAdoptOldRows(ledger);
      vavFolder.projects = projectsList()
        .filter(function (project) {
          return Object.keys(storeOf(project.id).buildings).length;
        })
        .map(function (project) {
          var one = vavProjectOf(String(project.id));
          var before = vavFolder.projects.filter(function (prev) { return prev.pid === one.pid; })[0];
          if (before) { // what the last run did and no status line has shown yet
            one.all = before.all;
            one.boxKeys = before.boxKeys;
          }
          one.zipsListed = files.length;
          one.olderZips = one.earliest ? files.filter(function (file) { return file.mtime < one.earliest; }).length : 0;
          return one;
        });
      return changed;
    },
    wants: function (file, row) {
      return vavFolder.projects.some(function (project) {
        return vavWants(project, file, row);
      });
    },
    use: async function (file, read) {
      var row = vavFolder.ledger.zips[file.name];
      var current = row && row.size === file.size && row.mtime === file.mtime ? row : null;
      for (var i = 0; i < vavFolder.projects.length; i++) {
        var project = vavFolder.projects[i];
        if (!vavWants(project, file, current)) continue;
        var entry = trendEntry(file.name);
        await project.matcher.fill(entry, file.name, read);
        project.entries.push(entry);
        project.all.push(entry);
      }
    },
    fail: async function (file, why, error) {
      var row = vavFolder.ledger.zips[file.name];
      var current = row && row.size === file.size && row.mtime === file.mtime ? row : null;
      vavFolder.projects.forEach(function (project) {
        if (!vavWants(project, file, current)) return;
        var entry = trendEntry(file.name);
        trendFailure(entry, error);
        project.entries.push(entry);
        project.all.push(entry);
      });
    },
    // Saves the results of the zips read so far (one write for each project); the ledger parts of these zips are returned.
    flush: async function () {
      var parts = {};
      for (var i = 0; i < vavFolder.projects.length; i++) {
        var project = vavFolder.projects[i];
        if (!project.entries.length) continue;
        var saved = await saveTrends(project.pid, project.entries, FOLDER_CAUSE);
        saved.boxKeys.forEach(function (key) { project.boxKeys[key] = true; });
        var listsKey = listsKeyOf(storeOf(project.pid));
        project.entries.forEach(function (entry) {
          var row = vavFolder.ledger.zips[entry.name];
          var file = vavFolder.files[entry.name];
          var kept = row && file && row.size === file.size && row.mtime === file.mtime && row.vav ? row.vav : {};
          parts[entry.name] = Object.assign({}, kept, parts[entry.name] || {});
          parts[entry.name][project.pid] = { datesKey: project.datesKey, listsKey: listsKey, unmatched: entry.unmatched };
        });
        project.entries = [];
      }
      return parts;
    },
  };
  btFolderRegister(vavConsumer);

  // The status of the zips of the last run for the project of the page: the words that follow the point list part of the line.
  function zipStatus(pid) {
    var project = vavFolder.projects.filter(function (one) { return one.pid === String(pid); })[0];
    if (!project) return { entries: [], savedCount: 0, standing: [], note: '' };
    var standing = [];
    if (project.olderZips) standing.push(plural(project.olderZips, 'older zip', 'older zips') + ' not read: saved before the program update.');
    var note = !project.earliest && project.zipsListed ? 'Set the program update date to load the trend zips.' : '';
    return { entries: project.all, savedCount: Object.keys(project.boxKeys).length, standing: standing, note: note };
  }

  // The line of the folder check: the point list reports (lead) and the trend zips of the last shared run. Shown for the project of the page.
  function composeFolderLine(pid, lead) {
    lead = lead || { plEntries: [], standing: [], boxKeys: {} };
    var zips = zipStatus(pid);
    var parts = [];
    if (lead.plEntries.length) parts.push(plural(lead.plEntries.length, 'report', 'reports'));
    if (zips.entries.length) parts.push(plural(zips.entries.length, 'trend zip', 'trend zips'));
    var allEntries = lead.plEntries.concat(zips.entries);
    var already = allEntries.filter(function (one) { return !one.used && one.alreadySaved; }).length;
    var notUsed = allEntries.filter(function (one) { return !one.used && !one.alreadySaved; }).length;
    var savedKeys = Object.assign({}, lead.boxKeys);
    var savedCount = Object.keys(savedKeys).length + zips.savedCount;
    var line = 'Folder checked ' + folderClock() + ': ' + (parts.length ? parts.join(' and ') + ' read.' : 'no new files.');
    if (savedCount) line += ' Results saved for ' + plural(savedCount, 'box', 'boxes') + '.';
    if (already) line += ' ' + plural(already, 'file is', 'files are') + ' already saved.';
    if (notUsed) line += ' ' + plural(notUsed, 'file', 'files') + ' not used.';
    line += noSampleText(zips.entries);
    if (zips.note) line += ' ' + zips.note;
    vavFolder.projects.forEach(function (project) {
      if (project.pid === String(pid)) {
        project.all = [];
        project.boxKeys = {};
      }
    });
    if (!setFolderStatus(pid, line, entryLines(allEntries).concat(lead.standing, zips.standing))) return;
  }

  // The shared run tells what it does: the line of this page says so while it runs, and gives the result when it has ended (a run that the Trend
  // Graphs page started has no point list part).
  btFolderSubscribe(function (event) {
    if (!folderState.pid) return;
    if (event.type === 'finished') {
      if (!folderState.running) composeFolderLine(folderState.pid, null);
    } else if (folderState.running || event.type === 'list') {
      setFolderStatus(folderState.pid, btFolderLineText(), []);
    }
  });

  // One run for the selected project: the point list reports of the folder, then the zips through the shared run. Returns nothing; the result is the
  // status line (and the saved data).
  async function runFolder(options) {
    var pid = folderState.pid;
    if (!pid) return;
    if (!DB.isReady() || !DB.hasFullPull()) {
      // The saved reports of the shared data are not here yet: what is new is not known. The run starts when they are (dbFullPull).
      setFolderStatus(pid, 'The folder check starts when the shared data is loaded.', []);
      return;
    }
    var reader = options.reader || btTzMakeReader(BT_TZ_READER_URL);
    var pointLists;
    try {
      pointLists = (await reader.pointLists()).files || [];
    } catch (e) {
      setFolderStatus(pid, 'The folder reader of this PC does not answer. Use the import menu.', []);
      return;
    }
    var ledger = await folderLedgerGet(pid);
    var rows = ledger.zips;
    var store = storeOf(pid);
    var ctx;
    var contextLoaded = false;
    // A building is owned when the project's VAV Check store holds it, or the project's buildings (or a saved alias) name it.
    function owns(building) {
      if (store.buildings[building]) return true;
      if (!contextLoaded) {
        ctx = btTzProjectContext(pid);
        contextLoaded = true;
      }
      if (ctx === null) throw new Error('The project data is still loading.');
      return !!btTzOwnedBuilding(building, ctx);
    }
    var lead = { plEntries: [], standing: [], boxKeys: {} };
    try {
      // 1. Point lists.
      var newestAt = newestReportAt(store);
      var stamped = pointLists
        .filter(function (file) {
          return !(rows[file.name] && rows[file.name].deleted);
        })
        .map(function (file) {
          return { file: file, at: VavCheck.reportTime(file.name, file.mtime).at };
        })
        .sort(function (a, b) {
          return b.at - a.at;
        });
      stamped.forEach(function (item) {
        var row = rows[item.file.name];
        if (!row || !row.foreign || row.size !== item.file.size || row.mtime !== item.file.mtime) return;
        if (row.foreign.some(owns)) delete rows[item.file.name]; // a building of the file is owned now: read the file again
        else row.foreign.forEach(function (building) { lead.standing.push(item.file.name + ': ' + building + ' is not a building of this project: not loaded.'); });
      });
      var pendingNames = {};
      btTzPending(stamped.map(function (item) { return item.file; }), { zips: rows }).forEach(function (file) {
        pendingNames[file.name] = true;
      });
      var candidates = (newestAt ? stamped.filter(function (item) { return item.at > newestAt; }) : stamped.slice(0, FOLDER_LOOKBACK)).filter(function (item) {
        return pendingNames[item.file.name];
      });
      if (candidates.length) setFolderStatus(pid, 'Reading ' + plural(candidates.length, 'new report', 'new reports') + ' from the folder.', []);

      // 2. Read and save the point lists.
      for (var i = 0; i < candidates.length; i++) {
        var one = candidates[i].file;
        var entry = (await readReportFiles([folderFile(one.name, one.mtime, reader.pointListFile)]))[0];
        entry.file = one;
        var foreign = [];
        entry.items = entry.items.filter(function (item) {
          if (owns(item.building)) return true;
          if (foreign.indexOf(item.building) < 0) foreign.push(item.building);
          entry.lines.push(item.building + ' is not a building of this project: not loaded.');
          return false;
        });
        entry.foreign = foreign;
        lead.plEntries.push(entry);
        if (!newestAt && entry.items.length) break; // no saved report yet: the newest owned file only
      }
      var savedReports = await saveReports(pid, lead.plEntries, FOLDER_CAUSE);
      savedReports.boxKeys.forEach(function (key) { lead.boxKeys[key] = true; });

      // 3. Remember what was handled (a file that could not be fetched is tried again next time).
      var ledgerNow = await folderLedgerGet(pid);
      var readAt = Date.now();
      lead.plEntries.forEach(function (plEntry) {
        if (plEntry.fromReader) return;
        ledgerNow.zips[plEntry.file.name] = { size: plEntry.file.size, mtime: plEntry.file.mtime, readAt: readAt, foreign: plEntry.foreign };
        if (!plEntry.foreign.length) delete ledgerNow.zips[plEntry.file.name].foreign;
      });
      if (lead.plEntries.length) await btGraphPut(folderLedgerKey(pid), ledgerNow);

      // 4. The zips: one shared run for both pages (the point lists just saved may now match more of them).
      await btFolderLoad({ reader: options.reader, gapMs: options.gapMs, sleep: options.sleep, waitIdle: options.waitIdle });
    } catch (e) {
      setFolderStatus(pid, 'Folder check stopped: ' + (e && e.message ? e.message : e), []);
      return;
    }
    composeFolderLine(pid, lead);
  }

  // One run at a time. A call during a run asks for one more run after it. The promise ends when the last run has ended.
  // options: { reader } (a test passes its own reader), { auto: true } (set by the triggers below).
  function loadFromFolder(options) {
    options = options || {};
    if (folderState.running) {
      folderState.again = options;
      return folderState.promise;
    }
    folderState.running = true;
    folderState.promise = (async function () {
      try {
        var next = options;
        while (next) {
          folderState.again = null;
          await runFolder(next);
          next = folderState.again;
        }
      } finally {
        folderState.running = false;
      }
    })();
    return folderState.promise;
  }
  // The automatic triggers run on the local site only.
  function autoFolderLoad() {
    if (!btFolderAutoAllowed(window.location.hostname, window.location.port)) return Promise.resolve();
    return loadFromFolder({ auto: true });
  }

  // ---- what the Equipment Check page asks of this file ----------------------------------------------------------------------------------------------
  // The program update date of a building (a datetime-local value, the local time of this computer; empty = none). The folder loader needs it: a zip
  // saved before it is not read. -> the line for the page.
  async function setProgramUpdatedFor(pid, building, value) {
    var at = value ? new Date(value).getTime() : 0;
    if (value && !(at >= EARLIEST_UPDATE)) return ''; // a year that is still being typed gives 0002, 0020, 0202
    await DB.set(keyOf(pid), VavCheck.setProgramUpdated(storeOf(pid), building, at)); // the key is read right before the write
    folderState.pid = String(pid);
    autoFolderLoad(); // the zips that waited for the date are read now
    return at ? 'Program update date of ' + building + ': ' + VavCheck.trendClock(at) + '.' : 'Program update date of ' + building + ' cleared.';
  }
  // Deletes one saved report. Kept: the trend results and the program update date of the building. The folder must not bring the file back.
  async function removeReportFor(pid, building, reportId) {
    var report = VavCheck.reportsOf(storeOf(pid), building).filter(function (item) {
      return item.id === reportId;
    })[0];
    if (!report) return '';
    await DB.set(keyOf(pid), VavCheck.removeReport(storeOf(pid), building, reportId));
    await folderMarkDeleted(pid, report.fileName);
    return 'Deleted ' + report.fileName + '. The trend results and the program update date are kept.';
  }
  // The reader of picked files: the same shape as the reader of the folder, so ONE run (btFolderLoad: the samples AND the box results) reads both.
  function pickedReader(files) {
    var byName = {};
    files.forEach(function (file) {
      byName[file.name] = file;
    });
    return {
      list: function () {
        return Promise.resolve({ files: files.map(function (file) { return { name: file.name, size: file.size, mtime: file.lastModified }; }) });
      },
      file: function (name) {
        return byName[name].arrayBuffer();
      },
    };
  }
  window.vcImportFilesFor = function (pid, files) {
    return importFilesInto(String(pid), files);
  };
  // One pick of trend zips: the samples for the graphs and the results of the boxes, in the one run of the folder loader.
  // -> { line, lines }: the result of the picked files (the folder check after it has its own line).
  window.vcImportZipsFor = function (pid, files) {
    folderState.pid = String(pid);
    return btFolderLoad({ reader: pickedReader(files) }).then(function () {
      var picked = { line: folderState.line, lines: folderState.lines.slice() };
      return Promise.resolve(autoFolderLoad()).then(function () { // the folder list of this PC is read again (the run above showed the picked files only)
        return picked;
      });
    });
  };
  // options (a test passes its own reader and pace): a run of the folder with these options, on any host. No options: the automatic run (local site only).
  window.vcLoadFromFolderFor = function (pid, options) {
    folderState.pid = String(pid);
    return options ? loadFromFolder(options) : autoFolderLoad();
  };
  // The program update times of a project: [{ building (WebCTRL name), at (epoch ms) }], only the buildings that have one. The project tab Trend Graph draws its update line from it.
  window.vcProgramUpdates = function (pid) {
    var store = storeOf(pid);
    return Object.keys(store.buildings)
      .map(function (building) {
        return { building: building, at: VavCheck.sinceOf(store, building) };
      })
      .filter(function (entry) {
        return entry.at > 0;
      });
  };
  window.vcSetProgramUpdatedFor = setProgramUpdatedFor;
  window.vcRemoveReportFor = removeReportFor;
  // The air handler of each box of an evaluated building (sets box.airHandler and box.airKnown; the one owner is addAirHandlers).
  window.vcAddAirHandlers = addAirHandlers;
  // The line of the last folder check and the list of the files with the reason each was not used.
  window.vcFolderStatus = function () {
    return { line: folderState.line, lines: folderState.lines.slice(), title: folderState.title };
  };
})();
