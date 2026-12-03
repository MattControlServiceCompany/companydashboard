// app/bas-schedules.js
//
// "BAS schedules" card on the Project page, District Calendar tab (below the Calendar feed card).
// Keeps a dated copy of the building automation schedules and shows what changed between copies.
//
// Data (shared keys, read and written only through DB.get / DB.set; class SYNCED, prefix en_bas_):
//   en_bas_snap_<pid>    { "YYYY-MM-DD": { forDate, importedAt, importedBy, rows:{ "location|program": [[start,end,mode]] } } }
//   en_bas_hist_<pid>    [ { id, kind, at, by, forDate, comparedTo, buildings, counts, byBuilding, added, removed, changed } ]  newest first, 50 (imports only; actions are in en_bas_acthist_<pid>, 50)
//   en_bas_groups_<pid>  { importedAt, importedBy, groups:{ "building|group": { building, group, schedules, members, groupMembers } }, locations }
//   en_bas_schedhistory_<pid>  { version, buildings:[ { building, baselineWeekday, weekday, weekend, setPoints } ] }  written by "Import audit log" (BasAuditLog, app/bas-audit-log.js), read by the quarterly report
//
// Network: none. Opening the page or the tab reads saved data only. Files are read in the browser.
// The CSV is read by emParseEffectiveSchedulesCSV and the time blocks by _emScheduleBlocks (app/equipment-matrix.js),
// the comparison and the choice of the earlier copy by BasDiff (app/bas-diff.js). Tables use the calendar's table (window.pcalUi).
(function () {
  'use strict';

  var PAGE_ROWS = 200;
  var _st = {}; // per project: { date, bldg, q, limit, msg, pending, gpending }

  function state(pid) {
    return (_st[pid] = _st[pid] || { date: '', bldg: '', q: '', limit: PAGE_ROWS, open: false, dateErr: '', msg: '', pending: null, gpending: null });
  }
  function ui() {
    return window.pcalUi;
  }
  function snapsOf(pid) {
    var s = DB.get('en_bas_snap_' + pid, {});
    return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
  }
  // Saved dates, newest first. A key that is not a real YYYY-MM-DD date is never shown (synced data is untrusted).
  function dateKeys(snaps) {
    return Object.keys(snaps)
      .filter(BasDiff.isDate)
      .sort()
      .reverse();
  }
  function histOf(pid) {
    var h = DB.get('en_bas_hist_' + pid, []);
    return Array.isArray(h) ? h : [];
  }
  // History shown on screen: imports plus actions, newest first. Imports are saved only to en_bas_hist_ (histOf).
  function shownHistOf(pid) {
    var a = DB.get('en_bas_acthist_' + pid, []);
    return histOf(pid)
      .concat(Array.isArray(a) ? a : [])
      .sort(function (x, y) {
        return x && y && x.at < y.at ? 1 : x && y && x.at > y.at ? -1 : 0;
      });
  }
  function groupsOf(pid) {
    return DB.get('en_bas_groups_' + pid, null);
  }
  // Today as YYYY-MM-DD in local time: the default for "Date this export covers".
  function todayIso() {
    var d = new Date();
    var m = d.getMonth() + 1;
    var day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }
  function whoName() {
    try {
      return (typeof currentUser !== 'undefined' && currentUser && (currentUser.name || currentUser.email)) || '';
    } catch (e) {
      return '';
    }
  }
  function esc(s) {
    return _escHtml(String(s == null ? '' : s));
  }
  function num(n) {
    return ui().num(n);
  }
  function plural(n, one, many) {
    return num(n) + ' ' + (n === 1 ? one : many);
  }
  function timeText(iso) {
    return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
  function shortStamp(iso) {
    return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  function ensureStyle() {
    ui().ensureStyle();
    if (document.getElementById('bas-style')) return;
    var s = document.createElement('style');
    s.id = 'bas-style';
    s.textContent = [
      '.bas-file{display:none}',
      '.bas-box{border:1px solid var(--border);border-radius:6px;padding:10px 12px;margin-top:12px;background:var(--s2)}',
      '.bas-box .pcal-row{margin-top:8px}',
      '.bas-date{flex:0 0 auto;width:auto}',
      '.bas-sched{white-space:nowrap}',
    ].join('');
    document.head.appendChild(s);
  }

  // --- text of one change -----------------------------------------------------------------
  // 'Area A / Room 101' from a key (the district and building parts of the path are left out).
  function programLabel(key) {
    var p = BasDiff.splitKey(key);
    var parts = p.location.split('/').map(function (x) { return x.trim(); }).filter(Boolean).slice(2);
    return parts.concat([p.program]).join(' / ');
  }
  function buildingLine(rec) {
    var names = Object.keys(rec.byBuilding || {}).filter(function (b) {
      var c = rec.byBuilding[b];
      return c.added + c.removed + c.changed > 0;
    });
    return names
      .map(function (b) {
        var c = rec.byBuilding[b];
        return b + ' ' + num(c.added + c.removed + c.changed);
      })
      .join(', ');
  }
  function recSummary(rec) {
    var head = shortStamp(rec.at) + (rec.by ? ' by ' + rec.by : '') + ' — ';
    var total = rec.counts.total;
    if (rec.kind === 'action') return head + 'schedule actions: ' + plural(total, 'change', 'changes');
    if (rec.kind === 'groups') {
      if (rec.first) return head + 'scheduling groups: first copy saved, ' + plural(total, 'group', 'groups');
      return (
        head + 'scheduling groups: ' + num(rec.counts.added) + ' new, ' + num(rec.counts.removed) + ' removed, ' +
        num(rec.counts.changed) + ' changed'
      );
    }
    var day = BasDiff.dateText(rec.forDate);
    if (rec.first) return head + day + ': first copy, ' + plural(total, 'program', 'programs') + ' (' + rec.buildings.map(function (b) { return b.name; }).join(', ') + ')';
    var by = buildingLine(rec);
    return (
      head + day + ' compared with ' + BasDiff.dateText(rec.comparedTo) + ': ' + num(rec.counts.changed) + ' changed, ' +
      num(rec.counts.added) + ' new, ' + num(rec.counts.removed) + ' removed' + (by ? ' (' + by + ')' : '')
    );
  }
  function recTables(rec) {
    var T = ui().table;
    var out = '';
    if (rec.kind === 'action') {
      return T([['Action', '70%'], ['What happened', '30%']], (rec.changes || []).map(function (x) { return [esc(x.text), esc(x.what)]; }));
    }
    var isGroup = rec.kind === 'groups';
    var label = function (key) {
      return isGroup ? esc(key.split('|')[1]) : esc(programLabel(key));
    };
    var bldg = function (key) {
      return esc(isGroup ? key.split('|')[0] : BasDiff.keyBuilding(key));
    };
    var what = function (x) {
      return esc(isGroup ? x.text : BasDiff.blocksText(x.blocks));
    };
    if (rec.changed && rec.changed.length) {
      out +=
        '<h4>Changed (' + num(rec.counts.changed) + ')</h4>' +
        T(
          [['Building', '18%'], [isGroup ? 'Group' : 'Program', '30%'], ['Before', '26%'], ['After', '26%']],
          rec.changed.map(function (x) {
            return [
              bldg(x.key), label(x.key),
              esc(isGroup ? x.before : BasDiff.blocksText(x.before)),
              esc(isGroup ? x.after : BasDiff.blocksText(x.after)),
            ];
          }),
        );
    }
    [['added', 'New'], ['removed', 'Removed']].forEach(function (g) {
      if (rec[g[0]] && rec[g[0]].length) {
        out +=
          '<h4>' + g[1] + ' (' + num(rec.counts[g[0]]) + ')</h4>' +
          T(
            [['Building', '18%'], [isGroup ? 'Group' : 'Program', '32%'], ['Schedule', '50%']],
            rec[g[0]].map(function (x) { return [bldg(x.key), label(x.key), what(x)]; }),
          );
      }
    });
    var n = rec.counts.added + rec.counts.removed + rec.counts.changed;
    if (!n) out = '<div style="font-size:12px;margin-top:8px">Nothing changed in this import.</div>';
    var cutShort = ['added', 'removed', 'changed'].some(function (g) { return rec[g] && rec[g].length < rec.counts[g]; });
    if (cutShort) out += '<div style="font-size:12px;margin-top:8px">Only the first ' + BasDiff.DETAIL_CAP + ' of each group are listed. The counts are complete.</div>';
    return out;
  }

  // --- sections ---------------------------------------------------------------------------------
  function datesSection(pid, snaps) {
    var dates = dateKeys(snaps);
    if (!dates.length) {
      return '<div style="font-size:13px;margin-top:8px">No schedules are saved yet. Choose Import schedules and pick the WebCTRL Effective Schedules files.</div>';
    }
    var rows = dates.map(function (d) {
      var sn = snaps[d];
      var n = Object.keys(sn.rows).length;
      var b = Object.keys(BasDiff.buildingCounts(sn.rows)).length;
      return [
        esc(BasDiff.dateText(d)),
        esc(plural(n, 'program', 'programs') + ' in ' + plural(b, 'building', 'buildings')),
        esc(shortStamp(sn.importedAt) + (sn.importedBy ? ' by ' + sn.importedBy : '')),
        '<button class="btn btn-ghost btn-sm" data-date="' + esc(d) + '" onclick="basView(' + pid + ',this.dataset.date)">View</button>',
      ];
    });
    return (
      '<h4>Saved dates</h4>' +
      ui().table([['Date covered', '26%'], ['What is saved', '34%'], ['Imported', '28%'], ['', '12%']], rows)
    );
  }
  function histSection(hist) {
    if (!hist.length) return '';
    return (
      '<details open><summary>Differences from the previous saved day (' + hist.length + ')</summary>' +
      hist
        .map(function (r) {
          return '<details class="pcal-hist-item"><summary>' + esc(recSummary(r)) + '</summary>' + (r.first ? '' : recTables(r)) + '</details>';
        })
        .join('') +
      '</details>'
    );
  }
  function viewSection(pid, snaps) {
    var dates = dateKeys(snaps);
    if (!dates.length) return '';
    var s = state(pid);
    if (!snaps[s.date]) s.date = dates[0];
    var snap = snaps[s.date];
    var counts = BasDiff.buildingCounts(snap.rows);
    var names = Object.keys(counts).sort();
    if (s.bldg && names.indexOf(s.bldg) < 0) s.bldg = '';
    var q = s.q.trim().toLowerCase();
    var keys = Object.keys(snap.rows)
      .filter(function (k) {
        if (s.bldg && BasDiff.keyBuilding(k) !== s.bldg) return false;
        if (!q) return true;
        return (k + ' ' + BasDiff.blocksText(snap.rows[k])).toLowerCase().indexOf(q) >= 0;
      })
      .sort(function (a, b) {
        var ba = BasDiff.keyBuilding(a);
        var bb = BasDiff.keyBuilding(b);
        return ba < bb ? -1 : ba > bb ? 1 : a < b ? -1 : a > b ? 1 : 0;
      });
    var shown = keys.slice(0, s.limit);
    var dateOpts = dates
      .map(function (d) { return '<option value="' + esc(d) + '"' + (d === s.date ? ' selected' : '') + '>' + esc(BasDiff.dateText(d)) + '</option>'; })
      .join('');
    var bOpts =
      '<option value="">All buildings</option>' +
      names.map(function (b) { return '<option value="' + esc(b) + '"' + (b === s.bldg ? ' selected' : '') + '>' + esc(b + ' (' + counts[b] + ')') + '</option>'; }).join('');
    var body = '';
    var last = null;
    shown.forEach(function (k) {
      var b = BasDiff.keyBuilding(k);
      if (b !== last) {
        last = b;
        body += '<tr class="pcal-day"><th colspan="2" scope="colgroup">' + esc(b) + '</th></tr>';
      }
      body += '<tr><td>' + esc(programLabel(k)) + '</td><td>' + esc(BasDiff.blocksText(snap.rows[k])) + '</td></tr>';
    });
    var tbl = shown.length
      ? '<div class="pcal-outer"><table class="pcal-tbl pcal-ev-tbl"><colgroup><col style="width:55%"><col style="width:45%"></colgroup>' +
        '<thead><tr><th>Program</th><th>Schedule</th></tr></thead><tbody>' + body + '</tbody></table></div>'
      : '<div style="font-size:12px;margin-top:8px">No programs found.</div>';
    return (
      '<h4>Schedules saved for ' + esc(BasDiff.dateText(s.date)) + ' (' + num(keys.length) + ')</h4>' +
      '<div class="pcal-nav">' +
      '<select class="fi bas-date" aria-label="Date" onchange="basPickDate(' + pid + ',this.value)">' + dateOpts + '</select>' +
      '<select class="fi bas-date" aria-label="Building" onchange="basPickBldg(' + pid + ',this.value)">' + bOpts + '</select>' +
      '<input class="fi" data-ch-filter id="bas-q-' + pid + '" placeholder="Search schedules" value="' + esc(s.q) + '" oninput="basSearch(' + pid + ',this.value)" style="flex:1 1 220px;min-width:0"></div>' +
      '<details' + (s.open || s.q || s.bldg ? ' open' : '') + ' ontoggle="basToggle(' + pid + ',this.open)"><summary>' + esc(plural(keys.length, 'program', 'programs')) + '</summary>' +
      '<div id="bas-view-' + pid + '">' + tbl +
      (keys.length > shown.length
        ? '<div class="pcal-nav"><span style="font-size:12px">Showing ' + num(shown.length) + ' of ' + num(keys.length) + '.</span><button class="btn btn-ghost btn-sm" onclick="basMore(' + pid + ')">Show more</button></div>'
        : '') +
      '</div></details>'
    );
  }
  function schedCells(s) {
    return '<td>' + esc(s.name || 'No name') + (s.priority && s.priority !== 'Normal' ? ' (' + esc(s.priority) + ')' : '') + '</td><td>' +
      esc(BasDiff.whenText(s)) + '</td><td>' + esc(BasDiff.periodsText(s)) + '</td>';
  }
  function groupsSection(g) {
    if (!g) return '<h4>WebCTRL schedules and scheduling groups</h4><div style="font-size:13px;margin-top:8px">No WebCTRL schedules are saved yet. Choose Import scheduling groups and pick the WebCTRL Schedules report (CSV).</div>';
    var keys = Object.keys(g.groups).sort(function (a, b) {
      var x = g.groups[a];
      var y = g.groups[b];
      return x.building < y.building ? -1 : x.building > y.building ? 1 : x.group < y.group ? -1 : x.group > y.group ? 1 : 0;
    });
    var bset = {};
    keys.forEach(function (k) { bset[g.groups[k].building] = 1; });
    var body = '';
    var last = null;
    keys.forEach(function (k) {
      var x = g.groups[k];
      if (x.building !== last) {
        last = x.building;
        body += '<tr class="pcal-day"><th colspan="4" scope="colgroup">' + esc(x.building) + '</th></tr>';
      }
      var mem = x.members.length
        ? '<details><summary>' + esc(plural(x.members.length, 'member', 'members')) + '</summary>' + x.members.map(function (m) { return '<div>' + esc(m) + '</div>'; }).join('') + '</details>'
        : '<div>No members saved</div>';
      var cell = '<b>' + esc(x.group) + '</b>' + mem;
      var sch = x.schedules.length ? x.schedules : [null];
      sch.forEach(function (s, i) {
        body += '<tr><td>' + (i === 0 ? cell : '') + '</td>' + (s ? schedCells(s) : '<td colspan="3">No schedule in file</td>') + '</tr>';
      });
    });
    var locs = g.locations || [];
    var locBody = locs.map(function (l) {
      return '<tr><td>' + esc(l.building + (l.area ? ' / ' + l.area : '')) + '</td>' + schedCells(l.schedule) + '</tr>';
    }).join('');
    return (
      '<h4>WebCTRL schedules: scheduling groups (' + num(keys.length) + ' in ' + Object.keys(bset).length + ' buildings)</h4>' +
      '<div class="pcal-feed">Saved ' + esc(shortStamp(g.importedAt) + (g.importedBy ? ' by ' + g.importedBy : '')) + '</div>' +
      '<div class="pcal-outer"><table class="pcal-tbl pcal-ev-tbl"><colgroup><col style="width:28%"><col style="width:30%"><col style="width:22%"><col style="width:20%"></colgroup>' +
      '<thead><tr><th>Group</th><th>Schedule</th><th>Days or dates</th><th>Hours</th></tr></thead><tbody>' + body + '</tbody></table></div>' +
      (locs.length
        ? '<details><summary>Schedules on locations (' + num(locs.length) + ')</summary><div class="pcal-outer"><table class="pcal-tbl pcal-ev-tbl"><colgroup><col style="width:28%"><col style="width:30%"><col style="width:22%"><col style="width:20%"></colgroup>' +
          '<thead><tr><th>Location</th><th>Schedule</th><th>Days or dates</th><th>Hours</th></tr></thead><tbody>' + locBody + '</tbody></table></div></details>'
        : '')
    );
  }
  function pendingBox(pid) {
    var s = state(pid);
    var p = s.pending;
    var g = s.gpending;
    if (g) {
      var rows = g.files.map(function (f) {
        if (f.kind === 'members') {
          return [esc(f.name), esc('Group members: ' + plural(f.counts.groups, 'group', 'groups') + ', ' + plural(f.counts.equipment, 'equipment or area member', 'equipment or area members') + ', ' + plural(f.counts.nested, 'group member', 'group members')), esc(num(f.items) + ' member rows')];
        }
        return [esc(f.name), esc(f.kind ? 'WebCTRL Schedule Instances report: ' + plural(f.locations, 'location schedule', 'location schedules') : 'Not a WebCTRL Schedule Instances report or a group members file'), esc(f.kind ? num(f.items) + ' group schedules' : '')];
      });
      var ok = g.files.some(function (f) { return f.kind; });
      return (
        '<div class="bas-box"><b>Import scheduling groups</b>' +
        ui().table([['File', '36%'], ['What it holds', '40%'], ['Rows', '24%']], rows) +
        '<div class="pcal-row">' +
        (ok ? '<button class="btn btn-em btn-sm" onclick="basSaveGroups(' + pid + ')">Save groups</button>' : '') +
        '<button class="btn btn-ghost btn-sm" onclick="basCancel(' + pid + ')">Cancel</button></div></div>'
      );
    }
    if (!p) return '';
    var frows = [];
    p.files.forEach(function (f) {
      var names = Object.keys(f.buildings).sort();
      if (!f.programs) frows.push([esc(f.name), esc('No schedules found. This is not an Effective Schedules file.'), '0']);
      else frows.push([esc(f.name), esc(names.map(function (b) { return b + ' (' + f.buildings[b] + ')'; }).join(', ')), esc(num(f.programs))]);
    });
    var total = p.files.reduce(function (t, f) { return t + f.programs; }, 0);
    var dup = p.date && snapsOf(pid)[p.date] ? '<div class="pcal-msg">A copy for this date is already saved. The buildings in these files replace their old rows, and the change is listed.</div>' : '';
    return (
      '<div class="bas-box"><b>Import schedules</b>' +
      ui().table([['File', '30%'], ['Building found in the Location column (programs)', '56%'], ['Programs', '14%']], frows) +
      '<div class="pcal-row"><label for="bas-for-' + pid + '"><b>Date this export covers</b> (required)</label>' +
      '<input class="fi bas-date" type="date" id="bas-for-' + pid + '" value="' + esc(p.date) + '" onchange="basSetDate(' + pid + ',this.value)"></div>' +
      (s.dateErr ? '<div class="pcal-msg" role="alert">' + esc(s.dateErr) + '</div>' : '') +
      dup +
      '<div class="pcal-row">' +
      (total ? '<button class="btn btn-em btn-sm" onclick="basSave(' + pid + ')">Save ' + esc(plural(total, 'program', 'programs')) + '</button>' : '') +
      '<button class="btn btn-ghost btn-sm" onclick="basCancel(' + pid + ')">Cancel</button></div></div>'
    );
  }

  // --- panel -------------------------------------------------------------------------------------
  function render(pid) {
    var host = document.getElementById('bas-panel-' + pid);
    if (!host) return;
    ensureStyle();
    var s = state(pid);
    var snaps = snapsOf(pid);
    host.innerHTML =
      '<div class="card pcal" style="margin-bottom:16px"><div class="card-hdr" style="justify-content:space-between"><span class="card-title">BAS schedules</span>' +
      '<span style="display:flex;gap:8px;flex-wrap:wrap">' +
      '<button class="btn btn-em btn-sm" onclick="document.getElementById(\'bas-file-' + pid + '\').click()">Import schedules</button>' +
      '<button class="btn btn-ghost btn-sm" onclick="document.getElementById(\'bas-gfile-' + pid + '\').click()">Import scheduling groups</button>' +
      '<button class="btn btn-ghost btn-sm" onclick="document.getElementById(\'bas-afile-' + pid + '\').click()">Import audit log</button>' +
      '<button class="btn btn-ghost btn-sm" onclick="document.getElementById(\'bas-bfile-' + pid + '\').click()">Import baseline (Set Points sheet)</button></span></div>' +
      '<div style="padding:16px">' +
      '<input class="bas-file" type="file" id="bas-file-' + pid + '" accept=".csv,text/csv" multiple onchange="basPick(' + pid + ',this)">' +
      '<input class="bas-file" type="file" id="bas-gfile-' + pid + '" accept=".csv,text/csv" multiple onchange="basPickGroups(' + pid + ',this)">' +
      '<input class="bas-file" type="file" id="bas-afile-' + pid + '" accept=".csv,text/csv" multiple onchange="basPickAudit(' + pid + ',this)">' +
      '<input class="bas-file" type="file" id="bas-bfile-' + pid + '" accept=".csv,text/csv" multiple onchange="basPickBaseline(' + pid + ',this)">' +
      '<div class="pcal-msg" id="bas-msg-' + pid + '" role="status">' + esc(s.msg) + '</div>' +
      pendingBox(pid) +
      datesSection(pid, snaps) +
      histSection(shownHistOf(pid)) +
      viewSection(pid, snaps) +
      groupsSection(groupsOf(pid)) +
      '</div></div>';
  }
  function say(pid, msg) {
    state(pid).msg = msg;
    var el = document.getElementById('bas-msg-' + pid);
    if (el) el.textContent = msg;
  }
  function newId() {
    return 'bash_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function readFiles(input) {
    var files = Array.prototype.slice.call(input.files || []);
    return Promise.all(
      files.map(function (f) {
        return f.text().then(function (t) { return { name: f.name, text: t }; });
      }),
    ).then(function (r) {
      input.value = '';
      return r;
    });
  }

  window.basRender = render;
  window.basPick = function (pid, input) {
    readFiles(input).then(function (files) {
      if (!files.length) return;
      var parsed = [];
      var infos = files.map(function (f) {
        var p = emParseEffectiveSchedulesCSV(f.text).filter(function (r) {
          return _emScheduleBlocks(r.scheduleText).length > 0;
        });
        parsed = parsed.concat(p);
        var rows = BasDiff.rowsFromParsed(p, _emScheduleBlocks);
        return { name: f.name, programs: p.length, buildings: BasDiff.buildingCounts(rows) };
      });
      var s = state(pid);
      s.gpending = null;
      s.pending = { files: infos, parsed: parsed, date: todayIso() };
      s.msg = '';
      s.dateErr = '';
      render(pid);
    });
  };
  window.basSetDate = function (pid, v) {
    var p = state(pid).pending;
    if (p) {
      p.date = v;
      state(pid).dateErr = '';
      render(pid);
    }
  };
  window.basCancel = function (pid) {
    var s = state(pid);
    s.pending = null;
    s.gpending = null;
    s.dateErr = '';
    render(pid);
  };
  window.basSave = async function (pid) {
    var s = state(pid);
    var p = s.pending;
    if (!p) return;
    var res = BasDiff.applyScheduleImport({
      snaps: snapsOf(pid),
      hist: histOf(pid),
      rows: BasDiff.rowsFromParsed(p.parsed, _emScheduleBlocks),
      forDate: p.date,
      now: new Date().toISOString(),
      by: whoName(),
      id: newId(),
    });
    if (res.error) {
      s.dateErr = res.error;
      return render(pid);
    }
    await DB.set('en_bas_hist_' + pid, res.hist);
    await DB.set('en_bas_snap_' + pid, res.snaps);
    if (typeof window.sactPersist === 'function') await window.sactPersist(pid); // closes or reopens actions against the new copy
    // The same import also fills the Equipment Matrix schedules (Set Points tab, Facility Audit, reports).
    var att = typeof emAttachParsedSchedules === 'function' ? emAttachParsedSchedules(pid, p.parsed, p.files.map(function (f) { return f.name; }).join(', ')) : null;
    s.pending = null;
    s.date = p.date;
    s.msg =
      'Saved ' + plural(p.parsed.length, 'program', 'programs') + ' for ' + BasDiff.dateText(p.date) + '.' +
      (att && !att.error ? ' ' + att.matchedCount + ' of ' + att.totalCount + ' matched to Equipment Matrix rows.' : '') +
      (att && att.error ? ' Equipment Matrix schedules not filled: ' + att.error : '');
    render(pid);
    if (typeof window.pcalRender === 'function') window.pcalRender(pid); // the events list BAS column uses the new copy
  };
  // Audit log import: the WebCTRL audit log files (all buildings in one pick) -> the schedule history record the
  // quarterly report prints (en_bas_schedhistory_<pid>). BasAuditLog does the reading and the merge; this is the one writer.
  // Set points of the equipment in the stored WebCTRL points list (the Equipment Matrix, imported by emHandleImport):
  // the matrix's own point reader (emGetNormalizedPoints) and type label (emFormatEquipTypeLabel), no second parser.
  window.basPointSource = function (matrixRows) {
    return BasBaseline.fromPoints(
      (matrixRows || []).map(function (r) {
        var pts = emGetNormalizedPoints(r) || {};
        return { building: r.building, type: emFormatEquipTypeLabel(r), heat: pts.zoneHtgSetpoint, cool: pts.zoneCoolSetpoint };
      }),
    );
  };
  var _importing = {}; // pid -> true while an audit log or baseline import runs (one at a time; they write the same record)
  function guarded(pid, input, work) {
    if (_importing[pid]) {
      input.value = '';
      return say(pid, 'An import is already running. Wait for it to finish.');
    }
    _importing[pid] = true;
    readFiles(input)
      .then(function (files) {
        return files.length ? work(files) : null;
      })
      .catch(function (e) {
        say(pid, 'The import failed: ' + (e && e.message ? e.message : e));
      })
      .then(function () {
        _importing[pid] = false;
      });
  }
  window.basPickAudit = function (pid, input) {
    guarded(pid, input, async function (files) {
      var read = BasAuditLog.readFiles(files, csvParseText); // bad files are skipped and named in read.note
      var note = read.note ? ' ' + read.note : '';
      if (!read.good) return say(pid, 'Nothing was imported. ' + read.note);
      // The history is rebuilt from every event read so far (en_bas_auditevents_<pid>), not from these files alone.
      var store = BasAuditLog.mergeStore(DB.get('en_bas_auditevents_' + pid, null), read.events, read.lastDay);
      var results = BasAuditLog.analyze(BasAuditLog.storeEvents(store), window.basPointSource(((typeof emLoadMatrix === 'function' && emLoadMatrix(pid)) || {}).rows), store.lastDay);
      if (!results.length) return say(pid, 'No schedule or set point rows were found in these files.' + note);
      await DB.set('en_bas_auditevents_' + pid, store);
      var sizeWarn = BasAuditLog.storeWarning(store);
      var names = typeof getUDBldgs === 'function' ? (getUDBldgs(pid) || []).map(function (b) { return b.name; }) : [];
      var res = BasAuditLog.apply(DB.get('en_bas_schedhistory_' + pid, null), results, names);
      await DB.set('en_bas_schedhistory_' + pid, res.rec);
      var lost = res.matched.filter(function (m) { return !m.project; }).map(function (m) { return m.log; });
      var saved = res.matched.length - lost.length;
      say(
        pid,
        'Saved schedule and set point history for ' + plural(saved, 'building', 'buildings') + ' from ' + plural(read.good, 'file', 'files') + '.' +
          (lost.length ? ' Not imported, no single matching building in this project: ' + lost.join(', ') + '.' : '') + sizeWarn + note,
      );
    });
  };
  // Baseline import: the Optimization Strategy Sheet "Set Points" sheet (CSV) -> the baseline entries of the same
  // record (en_bas_schedhistory_<pid>). BasBaseline reads and merges; a baseline typed by a person is kept.
  window.basPickBaseline = function (pid, input) {
    guarded(pid, input, async function (files) {
      var parsed = [];
      var skipped = [];
      files.forEach(function (f) {
        var r = BasBaseline.parseRows(csvParseText(f.text || ''));
        if (r.error) skipped.push({ name: f.name, reason: r.error });
        else parsed = parsed.concat(r.buildings);
      });
      var note = skipped.length ? ' ' + BasAuditLog.skipNote(skipped) : ''; // a bad file is skipped and named; the good ones import
      if (skipped.length === files.length) return say(pid, 'Nothing was imported.' + note);
      if (!parsed.length) return say(pid, 'No building rows were found in these files.' + note);
      var names = typeof getUDBldgs === 'function' ? (getUDBldgs(pid) || []).map(function (b) { return b.name; }) : [];
      var res = BasBaseline.apply(DB.get('en_bas_schedhistory_' + pid, null), parsed, names);
      await DB.set('en_bas_schedhistory_' + pid, res.rec);
      var lost = res.matched.filter(function (m) { return !m.project; }).map(function (m) { return m.log; });
      var saved = res.matched.length - lost.length;
      say(
        pid,
        'Saved the baseline hours and set points for ' + plural(saved, 'building', 'buildings') + '.' +
          (lost.length ? ' Not imported, no single matching building in this project: ' + lost.join(', ') + '.' : '') + note,
      );
    });
  };
  window.basPickGroups = function (pid, input) {
    readFiles(input).then(function (files) {
      if (!files.length) return;
      var infos = files.map(function (f) {
        var r = BasDiff.readGroupRows(csvParseText(f.text));
        return { name: f.name, kind: r.kind, items: r.items.length, locations: r.locations.length, list: r.items, locList: r.locations, counts: BasDiff.memberCounts(r.kind === 'members' ? r.items : []) };
      });
      var s = state(pid);
      s.pending = null;
      s.gpending = { files: infos };
      s.msg = '';
      render(pid);
    });
  };
  window.basSaveGroups = async function (pid) {
    var s = state(pid);
    if (!s.gpending) return;
    var pick = function (field, kind) {
      var out = [];
      s.gpending.files.forEach(function (f) {
        if (f.kind === kind) out = out.concat(f[field]);
      });
      return out;
    };
    var res = BasDiff.applyGroupsImport({
      hist: histOf(pid),
      groups: groupsOf(pid),
      scheduleItems: pick('list', 'schedules'),
      locationItems: pick('locList', 'schedules'),
      memberItems: pick('list', 'members'),
      now: new Date().toISOString(),
      by: whoName(),
      id: newId(),
    });
    if (res.error) return say(pid, res.error);
    await DB.set('en_bas_hist_' + pid, res.hist);
    await DB.set('en_bas_groups_' + pid, res.groups);
    s.gpending = null;
    var mc = res.rec.members;
    s.msg =
      'Saved ' + plural(res.rec.counts.total, 'scheduling group', 'scheduling groups') + ' and ' + plural(res.rec.locations, 'location schedule', 'location schedules') + '.' +
      (mc.groups ? ' Members of ' + plural(mc.groups, 'group', 'groups') + ' replaced: ' + plural(mc.equipment, 'equipment or area member', 'equipment or area members') + ' and ' + plural(mc.nested, 'group member', 'group members') + '.' : '');
    render(pid);
  };
  window.basView = function (pid, d) {
    var s = state(pid);
    s.date = d;
    s.limit = PAGE_ROWS;
    render(pid);
    var el = document.getElementById('bas-view-' + pid);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  };
  window.basToggle = function (pid, open) {
    state(pid).open = !!open;
  };
  window.basPickDate = function (pid, d) {
    window.basView(pid, d);
  };
  window.basPickBldg = function (pid, b) {
    var s = state(pid);
    s.bldg = b;
    s.limit = PAGE_ROWS;
    render(pid);
  };
  window.basSearch = function (pid, v) {
    var s = state(pid);
    s.q = v;
    s.limit = PAGE_ROWS;
    render(pid);
    var el = document.getElementById('bas-q-' + pid);
    if (el) {
      el.focus();
      el.setSelectionRange(v.length, v.length);
    }
  };
  window.basMore = function (pid) {
    var s = state(pid);
    s.limit += PAGE_ROWS;
    render(pid);
  };
})();
