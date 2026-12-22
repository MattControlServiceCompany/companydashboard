// app/vav-check-page.js
//
// The "VAV Check" sidebar page (next to Trend Graphs). Matt drops WebCTRL point list reports (CSV) and trend zips (the Cx graph of a box)
// of one building and the page shows, box by box (by area and room), what works, what looks wrong and what the samples have not shown.
//
// Every decision is made by VavCheck (app/vav-check.js, the one owner). This file only reads files, saves, draws and exports.
// CSV text: csvParseText (lib/csv-parser.js). Header: emDetectColMap (app/equipment-matrix.js). Excel: chLoadLib('xlsx') + XLSX.
// Trend zips (WebCTRL graph exports): read with btReadTrendZip (app/bas-trends.js, the one zip reader); matched to a box by the building,
// area and program of the path in the file (VavCheck.planTrendUnits); the proofs are VavCheck.trendEvidence. Only the results are saved.
// Data (shared key, class SYNCED, prefix en_bas_ in app/sync-classification.js; read and written only through DB.get / DB.set):
//   en_bas_vavcheck_<projectId>   { version:1, buildings:{ "<building>": { reports:[ report, ... ],      newest report first
//                                    programUpdatedAt: epoch ms (the "Program updated on" date, trend proofs use samples from then on),
//                                    trends:{ "<box key>": { fileName, importedAt, first, last, since, hasBefore, proofs:{...} } } } } }
// Opening the page reads saved data only. It writes nothing. Files are read in the browser; there is no network call.
(function () {
  'use strict';

  var STORE_WARN_CHARS = 1048576; // the same 1 MB warning size as the audit log store (BasAuditLog); the size itself is BasAuditLog.storeSize
  var state = { pid: '', building: '', location: '', result: '', message: '', lines: [], linesTitle: '', open: {} };
  var lastShown = null; // { building, evaluated, shownBoxes } of the last draw, for the Excel export
  var wired = false;

  function esc(text) {
    return _escHtml(String(text == null ? '' : text));
  }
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
  function kb(chars) {
    return Math.max(1, Math.round(chars / 1024)) + ' KB';
  }

  // --- styles: the site tokens only (same table and tinted badge pattern as the calendar tables) ----------------------------
  function ensureStyle() {
    if (document.getElementById('vc-style')) return;
    var style = document.createElement('style');
    style.id = 'vc-style';
    style.textContent = [
      '.vc{padding:10px 20px 20px;color:var(--text);}',
      '.vc-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;}',
      '.vc-bar .fi{min-width:0;max-width:260px;}',
      '.vc-msg{font-size:12px;margin-top:8px;}',
      '.vc .vc-msg-details{margin-top:4px;font-size:12px;}',
      '.vc-dtitle{font-size:13px;font-weight:700;margin:10px 0 4px;}',
      '.vc-tbl thead th.vc-band{border-bottom:1px solid var(--border2);}',
      '.vc-tbl td.vc-span{font-size:12px;color:var(--text2);}',
      '.vc-sum{font-size:16px;font-weight:700;margin-top:12px;}',
      '.vc-sub{font-size:12px;margin-top:4px;}',
      '.vc-outer{border:1px solid var(--border);border-radius:6px;overflow:hidden;margin-top:10px;}',
      '.vc-tbl{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;}',
      '.vc-tbl th{background:var(--s1);color:var(--text);font-size:10px;font-weight:700;letter-spacing:0;padding:8px 3px;text-align:center;border-bottom:1px solid var(--border2);border-right:1px solid var(--border);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.vc-tbl th.vc-left,.vc-tbl td.vc-left{text-align:left;}',
      '.vc-tbl td.vc-left{padding:6px;}',
      '.vc-tbl td{font-size:12px;padding:6px 2px;border-bottom:1px solid var(--border);border-right:1px solid var(--border);text-align:center;vertical-align:middle;overflow:hidden;word-break:break-word;}',
      '.vc-tbl th:last-child,.vc-tbl td:last-child{border-right:none;}',
      '.vc-tbl tbody tr.vc-row.vc-alt td{background:var(--s3);}',
      '.vc-tbl tbody tr.vc-group td{background:var(--s1);font-size:13px;font-weight:700;text-align:left;padding:7px 8px;border-bottom:1px solid var(--border2);}',
      '.vc-since{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px;font-size:12px;}',
      '.vc-since .fi{width:auto;max-width:240px;}',
      '.vc-tbl tbody tr.vc-row{cursor:pointer;}',
      '.vc-tbl tbody tr.vc-row:hover td{background:var(--s4);}',
      '.vc-tbl tbody tr:last-child td{border-bottom:none;}',
      '.vc-tag{font-weight:700;}',
      '.vc-why{font-size:11px;margin-top:2px;}',
      '.vc-pill{display:inline-block;font-size:10px;font-weight:700;padding:2px 5px;border:1px solid var(--text);border-radius:3px;color:var(--text);line-height:1.25;}',
      '.vc-pass{background:color-mix(in srgb,var(--green) 40%,var(--s1));border-color:var(--green);}',
      '.vc-fail{background:color-mix(in srgb,var(--red) 40%,var(--s1));border-color:var(--red);}',
      '.vc-check{background:color-mix(in srgb,var(--amber) 40%,var(--s1));border-color:var(--amber);}',
      '.vc-nodata{background:var(--s2);border-style:dashed;border-color:var(--text);}',
      '.vc-none{border-color:transparent;}',
      '.vc-nottested{background:var(--s3);border-color:var(--border2);}',
      '.vc-detail td{background:var(--s2);text-align:left;padding:8px 10px;}',
      '.vc-dtbl{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;}',
      '.vc-dtbl th{background:var(--s1);font-size:10px;padding:6px;text-align:left;border-bottom:1px solid var(--border2);border-right:1px solid var(--border);}',
      '.vc-dtbl td{background:var(--s2);font-size:12px;padding:5px 6px;text-align:left;vertical-align:top;border-bottom:1px solid var(--border);border-right:1px solid var(--border);}',
      '.vc-dtbl th:last-child,.vc-dtbl td:last-child{border-right:none;}',
      '.vc details{margin-top:12px;}',
      '.vc summary{cursor:pointer;font-size:13px;font-weight:600;}',
      '.vc-rules{font-size:12px;margin:6px 0 0;padding-left:18px;}',
      '.vc-rules li{margin-top:3px;}',
      '.vc-empty{font-size:13px;margin-top:14px;}',
    ].join('');
    document.head.appendChild(style);
  }

  function pill(stateName) {
    var cls = { PASS: 'vc-pass', FAIL: 'vc-fail', CHECK: 'vc-check', 'NO DATA': 'vc-nodata', 'NOT TESTED': 'vc-nottested', 'NOT SEEN': 'vc-nottested', '-': 'vc-none' }[stateName] || 'vc-nottested';
    return '<span class="vc-pill ' + cls + '">' + esc(stateName) + '</span>';
  }
  var RESULT_TEXT = { attention: 'Needs attention', partial: 'Not fully tested', pass: 'Pass' };
  function resultPill(result) {
    var cls = { attention: 'vc-fail', partial: 'vc-nottested', pass: 'vc-pass' }[result];
    return '<span class="vc-pill ' + cls + '">' + esc(RESULT_TEXT[result]) + '</span>';
  }

  // --- the page ---------------------------------------------------------------------------------------------------------------
  function pickProject(projects) {
    var ids = projects.map(function (project) {
      return String(project.id);
    });
    if (state.pid && ids.indexOf(String(state.pid)) >= 0) return;
    var withData = projects.filter(function (project) {
      return Object.keys(storeOf(project.id).buildings).length;
    })[0];
    state.pid = String((withData || projects[0] || {}).id || '');
  }
  function buildingChoices(store) {
    return Object.keys(store.buildings).sort();
  }

  // One line, and under it (closed) one line per file with its reason. `lines` = [] shows only the line.
  function setMessage(line, lines, linesTitle) {
    state.message = line || '';
    state.lines = lines || [];
    state.linesTitle = linesTitle || '';
  }
  function messageBlock() {
    return (
      '<div class="vc-msg" id="vc-msg" role="status">' + esc(state.message) + '</div>' +
      (state.lines.length
        ? '<details class="vc-msg-details" id="vc-msg-details"><summary>' + esc(state.linesTitle) + '</summary><ul class="vc-rules">' +
          state.lines.map(function (line) { return '<li>' + esc(line) + '</li>'; }).join('') + '</ul></details>'
        : '')
    );
  }
  function plural(count, one, many) {
    return count + ' ' + (count === 1 ? one : many);
  }

  function render() {
    var host = document.getElementById('vavcheck-host');
    if (!host) return;
    ensureStyle();
    wire(host);
    var projects = projectsList();
    pickProject(projects);
    var store = state.pid ? storeOf(state.pid) : VavCheck.emptyStore();
    var buildings = buildingChoices(store);
    if (buildings.indexOf(state.building) < 0) state.building = buildings[0] || '';
    var reports = state.building ? VavCheck.reportsOf(store, state.building) : [];
    var entry = state.building ? VavCheck.entryOf(store, state.building) : {};
    var evaluated = reports.length ? VavCheck.evaluate(reports, { since: entry.programUpdatedAt, trends: entry.trends }) : null;

    var projectOptions = projects
      .map(function (project) {
        return '<option value="' + esc(project.id) + '"' + (String(project.id) === String(state.pid) ? ' selected' : '') + '>' + esc(project.name || project.id) + '</option>';
      })
      .join('');
    var buildingOptions = buildings
      .map(function (name) {
        return '<option value="' + esc(name) + '"' + (name === state.building ? ' selected' : '') + '>' + esc(name) + '</option>';
      })
      .join('');
    var html =
      '<div class="vc">' +
      '<div class="vc-bar">' +
      '<select class="fi" id="vc-project" aria-label="Project" data-vc-change="project">' + (projectOptions || '<option value="">No project</option>') + '</select>' +
      (buildings.length ? '<select class="fi" id="vc-building" aria-label="Building" data-vc-change="building">' + buildingOptions + '</select>' : '') +
      '<button type="button" class="btn btn-sm" id="vc-import" data-vc-act="import" title="Pick one or more WebCTRL point list reports (CSV) of one building">Import point list report</button>' +
      '<input type="file" id="vc-file" accept=".csv,text/csv" multiple style="display:none" data-vc-change="file">' +
      (evaluated ? '<button type="button" class="btn btn-sm" id="vc-import-trend" data-vc-act="import-trend" title="Pick one or more WebCTRL trend zips (the Cx graph of a box exported as a zip). The page matches each zip to a box by the building, area and program in the path inside the file.">Import trend zips</button>' : '') +
      '<input type="file" id="vc-trend-file" accept=".zip,application/zip" multiple style="display:none" data-vc-change="trendfile">' +
      (evaluated ? '<button type="button" class="btn btn-sm" id="vc-export" data-vc-act="export" title="Download the boxes shown below as an Excel file">Download Excel</button>' : '') +
      '</div>' +
      messageBlock();
    if (!evaluated) {
      var savedTrends = Object.keys(entry.trends || {}).length;
      if (state.building && (savedTrends || entry.programUpdatedAt)) {
        // The last point list report was deleted: the trend results and the update date stay saved.
        html +=
          sinceBlock(entry, 0) +
          '<div class="vc-empty">' + esc('A point list report is needed to show the boxes of ' + state.building + '. Saved and kept: ' + plural(savedTrends, 'trend result', 'trend results') + (entry.programUpdatedAt ? ' and the program update date' : '') + '. Import a point list report of this building.') + '</div></div>';
      } else {
        html +=
          '<div class="vc-empty">' +
          (state.pid ? 'No VAV Check report is saved for this project yet. Import a WebCTRL point list report (CSV) of one building to check its VAV boxes.' : 'There is no project yet. Create a project first.') +
          '</div></div>';
      }
      host.innerHTML = html;
      lastShown = null;
      return;
    }
    var areas = {};
    evaluated.boxes.forEach(function (box) {
      areas[box.area || 'Building level'] = true;
    });
    if (state.location && !areas[state.location]) state.location = '';
    var shownBoxes = evaluated.boxes.filter(function (box) {
      if (state.location && (box.area || 'Building level') !== state.location) return false;
      if (state.result && box.result !== state.result) return false;
      return true;
    });
    lastShown = { building: state.building, evaluated: evaluated, shownBoxes: shownBoxes, reports: reports };
    var sizeChars = BasAuditLog.storeSize(store);
    html +=
      '<div class="vc-sum" id="vc-summary">' + esc(VavCheck.summaryLine(evaluated.counts)) + '</div>' +
      '<div class="vc-sub">' +
      esc('Latest report: ' + stamp(evaluated.reports[0].at, evaluated.reports[0].atSource) + '. ' + plural(reports.length, 'report', 'reports') + ' for ' + state.building + '.') +
      '</div>' +
      sinceBlock(entry, evaluated.boxes.filter(function (box) { return box.trend && !box.trend.valid; }).length) +
      '<div class="vc-bar" style="margin-top:10px">' +
      '<select class="fi" id="vc-location" aria-label="Filter by area" data-vc-change="location"><option value="">All areas</option>' +
      Object.keys(areas)
        .sort()
        .map(function (area) {
          return '<option value="' + esc(area) + '"' + (area === state.location ? ' selected' : '') + '>' + esc(area) + '</option>';
        })
        .join('') +
      '</select>' +
      '<select class="fi" id="vc-result" aria-label="Filter by result" data-vc-change="result">' +
      [['', 'All results'], ['attention', 'Needs attention'], ['partial', 'Not fully tested'], ['pass', 'Pass']]
        .map(function (option) {
          return '<option value="' + option[0] + '"' + (option[0] === state.result ? ' selected' : '') + '>' + option[1] + '</option>';
        })
        .join('') +
      '</select>' +
      '<span class="vc-sub" id="vc-shown">Showing ' + shownBoxes.length + ' of ' + evaluated.counts.total + ' boxes</span>' +
      '</div>' +
      boxTable(shownBoxes) +
      reportsBlock(reports, sizeChars) +
      rulesBlock() +
      '</div>';
    host.innerHTML = html;
  }

  // Box, Result, 10 point list checks, 5 trend proofs (17 columns; the area is the group header, so there is no Location column).
  var COLUMN_COUNT = 17;
  var COLUMN_WIDTH = ['14.4%', '6.8%', '5.4%', '5.4%', '5.4%', '5.4%', '5.4%', '5.4%', '5.4%', '5.4%', '5.4%', '5.4%', '4.6%', '4.6%', '4.6%', '4.6%', '4.6%'];
  var SHORT_HEAD = { room: 'Room', points: 'Points', network: 'Network', airflow: 'Airflow', discharge: 'Discharge', valve: 'Valve', range: 'Range', loops: 'Loops', alarms: 'Alarms', co2: 'CO2' };
  // The five trend proofs a Pass needs (VavCheck.TREND_REQUIRED) are the five trend columns; sensor zero and CO2 are in the box detail.
  var TREND_HEAD = { airflow: 'Airflow', heating: 'Heating', noHotAir: 'Hot air', room: 'Room', damper: 'Damper' };
  var TREND_COLUMNS = VavCheck.TREND_REQUIRED;

  // "since" text: the date the program was updated and what it does.
  function localInput(at) {
    if (!at) return '';
    var d = new Date(at);
    var two = function (number) {
      return (number < 10 ? '0' : '') + number;
    };
    return localDate(d) + 'T' + two(d.getHours()) + ':' + two(d.getMinutes());
  }
  function sinceBlock(entry, staleCount) {
    var at = Number(entry.programUpdatedAt) || 0;
    return (
      '<div class="vc-since"><label for="vc-since">Program updated on</label>' +
      '<input type="datetime-local" class="fi" id="vc-since" data-vc-change="since" value="' + esc(localInput(at)) + '" title="The trend proofs use the samples from this time on. A fault that is also in the samples before it is marked: also before the update.">' +
      '<span class="vc-sub" style="margin-top:0">' +
      esc(at ? 'Trend proofs use samples from ' + VavCheck.trendClock(at) + ' on.' : 'Set this before you import trend zips. Without it the proofs use all samples.') +
      (staleCount ? ' ' + plural(staleCount, 'box has a trend result', 'boxes have a trend result') + ' worked out with another date: import those zips again.' : '') +
      '</span></div>'
    );
  }

  function trendTitle(box, proof) {
    var one = box.trend.record.proofs[proof];
    return VavCheck.TREND_LABEL[proof] + ': ' + one.value + (one.when ? ' (' + one.when + ')' : '');
  }
  // The five trend cells of a box, or one cell over the five columns when there is nothing to show.
  function trendCells(box) {
    if (!box.trend) return '<td colspan="' + TREND_COLUMNS.length + '" class="vc-span">No trend zip</td>';
    if (!box.trend.valid) {
      return '<td colspan="' + TREND_COLUMNS.length + '" class="vc-span" title="This result was worked out with another program update date.">Import the zip again</td>';
    }
    return TREND_COLUMNS.map(function (proof) {
      var one = box.trend.record.proofs[proof];
      return '<td title="' + esc(trendTitle(box, proof)) + '">' + (one ? pill(one.state) : '') + '</td>';
    }).join('');
  }

  function boxTable(boxes) {
    var checkHead = VavCheck.CHECK_ORDER.map(function (name) {
      return '<th title="' + esc(VavCheck.CHECK_LABEL[name] + ': ' + VavCheck.RULE_TEXT[name]) + '">' + esc(SHORT_HEAD[name]) + '</th>';
    }).join('');
    var trendHead = TREND_COLUMNS.map(function (proof) {
      return '<th title="' + esc(VavCheck.TREND_LABEL[proof] + ': ' + VavCheck.TREND_RULE_TEXT[proof]) + '">' + esc(TREND_HEAD[proof]) + '</th>';
    }).join('');
    var head =
      '<tr><th class="vc-left" rowspan="2" title="The box as WebCTRL names it: the room and the tag">Box</th>' +
      '<th rowspan="2" title="Needs attention when any check or trend proof failed or needs a look. Pass needs every point list check passed and the trend to prove airflow, heating, no hot air, room and damper.">Result</th>' +
      '<th colspan="' + VavCheck.CHECK_ORDER.length + '" class="vc-band" title="Checks of the newest point list report of the box">Point list report</th>' +
      '<th colspan="' + TREND_COLUMNS.length + '" class="vc-band" title="Proofs from the trend zip of the box (the Cx graph exported from WebCTRL). Open a box for all seven.">Trends</th></tr>' +
      '<tr>' + checkHead + trendHead + '</tr>';
    var body = '';
    var group = null;
    var inGroup = 0;
    boxes.forEach(function (box) {
      var area = VavCheck.areaLabel(box);
      if (area !== group) {
        group = area;
        inGroup = 0;
        var same = boxes.filter(function (other) {
          return VavCheck.areaLabel(other) === area;
        });
        body += '<tr class="vc-group"><td colspan="' + COLUMN_COUNT + '">' + esc(VavCheck.groupLine(area, same)) + '</td></tr>';
      }
      var cells =
        '<td class="vc-left"><div class="vc-tag">' + esc(box.program) + '</div>' + (box.flaggedLabels.length ? '<div class="vc-why">' + esc('Look at: ' + box.flaggedLabels.join(', ')) + '</div>' : '') + '</td>' +
        '<td>' + resultPill(box.result) + '</td>';
      VavCheck.CHECK_ORDER.forEach(function (name) {
        cells += '<td title="' + esc(box.checks[name].label + ': ' + box.checks[name].value) + '">' + pill(box.checks[name].state) + '</td>';
      });
      cells += trendCells(box);
      body +=
        '<tr class="vc-row' + (inGroup % 2 ? ' vc-alt' : '') + '" data-vc-act="toggle" data-vc-key="' + esc(box.key) + '" aria-expanded="' + (state.open[box.key] ? 'true' : 'false') + '">' + cells + '</tr>';
      inGroup++;
      body += state.open[box.key] ? detailRow(box) : '<tr class="vc-detail" hidden><td colspan="' + COLUMN_COUNT + '"></td></tr>';
    });
    if (!boxes.length) body = '<tr><td colspan="' + COLUMN_COUNT + '" class="vc-left">No box matches the filters.</td></tr>';
    return (
      '<div class="vc-outer"><table class="vc-tbl" id="vc-table"><colgroup>' +
      COLUMN_WIDTH.map(function (width) {
        return '<col style="width:' + width + '">';
      }).join('') +
      '</colgroup><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>'
    );
  }

  function proofSpan(one) {
    if (!one.from) return '';
    return VavCheck.trendClock(one.from) + (one.to && one.to !== one.from ? ' to ' + VavCheck.trendClock(one.to) : '') + (one.samples ? ', ' + plural(one.samples, 'sample', 'samples') : '');
  }

  var DETAIL_COLS = '<colgroup><col style="width:14%"><col style="width:9%"><col style="width:41%"><col style="width:36%"></colgroup>';
  // The trend proofs first, the point list checks second.
  function detailRow(box) {
    var rows = '';
    VavCheck.CHECK_ORDER.forEach(function (name) {
      var check = box.checks[name];
      rows += '<tr><td>' + esc(check.label) + '</td><td>' + pill(check.state) + '</td><td>' + esc(check.value) + '</td><td>' + esc(check.rule) + '</td></tr>';
    });
    var trendRows = '';
    var trendNote;
    if (!box.trend) {
      trendNote = 'No trend zip is imported for this box. Export the Cx graph of the box in WebCTRL as a zip and use "Import trend zips".';
    } else {
      var record = box.trend.record;
      trendNote =
        'Trend file ' + record.fileName + ', samples from ' + (record.first ? VavCheck.trendClock(record.first) : '-') + ' to ' + (record.last ? VavCheck.trendClock(record.last) : '-') +
        (record.since ? '. Proofs use samples from ' + VavCheck.trendClock(record.since) + ' on (program update)' : '. No program update date was set: all samples are used') +
        (box.trend.valid ? '.' : '. The program update date of the building is now different: import the zip again.');
      if (box.trend.valid) {
        VavCheck.TREND_ORDER.forEach(function (proof) {
          var one = record.proofs[proof];
          if (!one) return;
          trendRows +=
            '<tr><td>' + esc(VavCheck.TREND_LABEL[proof]) + '</td><td>' + pill(one.state) + (one.when ? '<div class="vc-why">' + esc(one.when) + '</div>' : '') + '</td><td>' + esc(one.value) +
            (proofSpan(one) ? '<div class="vc-why">' + esc(proofSpan(one)) + '</div>' : '') + '</td><td>' + esc(VavCheck.TREND_RULE_TEXT[proof]) + '</td></tr>';
        });
      }
    }
    return (
      '<tr class="vc-detail"><td colspan="' + COLUMN_COUNT + '">' +
      '<div style="font-size:12px;margin-bottom:6px">' + esc(box.program + ' in ' + VavCheck.areaLabel(box) + '.') + '</div>' +
      '<div class="vc-dtitle">Trends</div>' +
      '<div style="font-size:12px;margin-bottom:6px">' + esc(trendNote) + '</div>' +
      (trendRows
        ? '<table class="vc-dtbl">' + DETAIL_COLS + '<thead><tr><th>Trend proof</th><th>Result</th><th>What the trend shows</th><th>Rule</th></tr></thead><tbody>' + trendRows + '</tbody></table>'
        : '') +
      '<div class="vc-dtitle">' + esc('Point list report (latest: ' + stamp(box.latest.at, box.latest.atSource) + '; in ' + plural(box.reportCount, 'report', 'reports') + ')') + '</div>' +
      '<table class="vc-dtbl">' + DETAIL_COLS + '<thead><tr><th>Check</th><th>Result</th><th>What the report shows</th><th>Rule</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '</td></tr>'
    );
  }

  function reportsBlock(reports, sizeChars) {
    var rows = reports
      .map(function (report) {
        var boxCount = Object.keys(report.boxes).length;
        return (
          '<tr><td class="vc-left">' + esc(stamp(report.at, report.atSource)) + '</td><td class="vc-left">' + esc(report.fileName) + '</td><td>' + boxCount + '</td>' +
          '<td class="vc-left">' + esc((report.importedBy || 'unknown') + (report.importedAt ? ', ' + new Date(report.importedAt).toLocaleDateString('en-US') : '')) + '</td>' +
          '<td><button type="button" class="btn btn-sm" data-vc-act="delete" data-vc-id="' + esc(report.id) + '">Delete</button></td></tr>'
        );
      })
      .join('');
    return (
      '<details id="vc-reports"><summary>Reports for this building (' + reports.length + '), newest first</summary>' +
      '<div class="vc-sub">' + esc('Saved size for this building: ' + kb(sizeChars) + (sizeChars > STORE_WARN_CHARS ? '. This is over 1 MB: delete reports that are no longer needed.' : '.')) + '</div>' +
      '<div class="vc-outer"><table class="vc-tbl"><colgroup><col style="width:28%"><col style="width:30%"><col style="width:9%"><col style="width:21%"><col style="width:12%"></colgroup>' +
      '<thead><tr><th class="vc-left">Report time</th><th class="vc-left">File</th><th>Boxes</th><th class="vc-left">Imported by</th><th>Remove</th></tr></thead><tbody>' + rows + '</tbody></table></div></details>'
    );
  }

  function rulesBlock() {
    var items = VavCheck.CHECK_ORDER.map(function (name) {
      return '<li><b>' + esc(VavCheck.CHECK_LABEL[name]) + '.</b> ' + esc(VavCheck.RULE_TEXT[name]) + '</li>';
    })
      .concat(
        VavCheck.TREND_ORDER.map(function (proof) {
          return '<li><b>Trend: ' + esc(VavCheck.TREND_LABEL[proof]) + '.</b> ' + esc(VavCheck.TREND_RULE_TEXT[proof]) + '</li>';
        }),
      )
      .join('');
    return (
      '<details id="vc-rules"><summary>How each check decides</summary><ul class="vc-rules">' + items +
      '<li>PASS, FAIL (the samples prove a fault), CHECK (look at it in WebCTRL: it is not proven wrong), NO DATA (a point the check needs is not in the report or the zip), NOT TESTED (the report cannot judge it), NOT SEEN (the trend has no time that shows it) and a dash (the check does not apply to the box). Needs attention = at least one FAIL or CHECK in a check or a trend proof. Pass = every point list check passed and the trend proves airflow, heating, no hot air, room and damper. The trend proofs use the samples from the program update date on. A FAIL or CHECK is marked "also before the update" (it is also FAIL or CHECK on the samples before it), "new since the update" (it passed before) or "not tested before the update" (the proof could not be worked out before). A PASS that was FAIL or CHECK before is marked "was FAIL before the update" or "was CHECK before the update".</li></ul></details>'
    );
  }

  // --- actions ----------------------------------------------------------------------------------------------------------------------
  function wire(host) {
    if (wired) return;
    wired = true;
    host.addEventListener('click', function (event) {
      var target = event.target.closest ? event.target.closest('[data-vc-act]') : null;
      if (!target) return;
      var act = target.getAttribute('data-vc-act');
      if (act === 'import') document.getElementById('vc-file').click();
      else if (act === 'import-trend') document.getElementById('vc-trend-file').click();
      else if (act === 'toggle') {
        var key = target.getAttribute('data-vc-key');
        state.open[key] = !state.open[key];
        render();
      } else if (act === 'delete') removeReport(target.getAttribute('data-vc-id'));
      else if (act === 'export') exportExcel();
    });
    host.addEventListener('change', function (event) {
      var target = event.target;
      var what = target.getAttribute && target.getAttribute('data-vc-change');
      if (!what) return;
      if (what === 'project') {
        state.pid = target.value;
        state.building = '';
        state.location = '';
        setMessage();
        render();
      } else if (what === 'building') {
        state.building = target.value;
        state.location = '';
        setMessage();
        render();
      } else if (what === 'location') {
        state.location = target.value;
        setMessage();
        render();
      } else if (what === 'result') {
        state.result = target.value;
        setMessage();
        render();
      } else if (what === 'file') importFiles(Array.prototype.slice.call(target.files || []), target);
      else if (what === 'trendfile') importTrendZips(Array.prototype.slice.call(target.files || []), target);
      else if (what === 'since') saveSince(target.value);
    });
  }

  // Reads every file first. Then the saved key is read again, right before the write, and the reports are added to what is saved
  // at that moment: a change that synced while the files were read is kept.
  // The message is one line ("2 files read. Reports saved for 6 boxes. 1 file not used.") and, closed under it, one line per file with its reason.
  async function importFiles(files, input) {
    if (!files.length) return;
    if (!state.pid) {
      setMessage('Pick a project first.');
      render();
      return;
    }
    var pid = state.pid;
    var perFile = files.map(function (file) {
      return { name: file.name, used: false, lines: [] };
    });
    var pending = [];
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      try {
        var rows = csvParseText(await file.text());
        var read = VavCheck.readReport(rows, rows.length ? emDetectColMap(rows[0]) : null);
        if (read.error) {
          perFile[i].lines.push(read.error);
          continue;
        }
        if (!read.counts.boxes) {
          perFile[i].lines.push('no VAV box found (a box has an Air Flow point and an Air Flow Set Point point).');
          continue;
        }
        read.buildings.forEach(function (item) {
          pending.push({ index: i, fileName: file.name, building: item.building, boxes: item.counts.boxes, report: VavCheck.finishReport(item, file.name, file.lastModified, whoName(), Date.now()) });
        });
      } catch (e) {
        perFile[i].lines.push('could not be read (' + (e && e.message ? e.message : e) + ').');
      }
    }
    var store = storeOf(pid); // read again now, after the files are read
    var changed = false;
    var lastBuilding = '';
    var boxesSaved = 0;
    pending.forEach(function (item) {
      var added = VavCheck.addReport(store, item.building, item.report);
      lastBuilding = item.building;
      if (!added.added) {
        perFile[item.index].lines.push(item.building + ' is already saved (same content as the report of ' + stamp(added.duplicateOf.at, added.duplicateOf.atSource) + '), counted once.');
        return;
      }
      store = added.store;
      changed = true;
      perFile[item.index].used = true;
      boxesSaved += item.boxes;
      perFile[item.index].lines.push('saved ' + plural(item.boxes, 'box', 'boxes') + ' of ' + item.building + ', report time ' + stamp(item.report.at, item.report.atSource) + '.');
    });
    if (changed) await DB.set(keyOf(pid), store);
    if (lastBuilding) state.building = lastBuilding;
    var notUsed = perFile.filter(function (one) { return !one.used; }).length;
    setMessage(
      plural(files.length, 'file', 'files') + ' read. Reports saved for ' + plural(boxesSaved, 'box', 'boxes') + '.' + (notUsed ? ' ' + plural(notUsed, 'file', 'files') + ' not used.' : ''),
      perFile.map(function (one) { return one.name + ': ' + one.lines.join(' '); }),
      'Show each file',
    );
    if (input) input.value = '';
    render();
  }

  // Reads the trend zips one at a time (one zip in memory), matches each unit of a zip to a box by building, area and program of the path,
  // works out the proofs and keeps only the results. The saved key is read again right before the write.
  // The message is one line ("16 zips read. Trend results saved for 13 boxes. 3 zips not used.") and, closed under it, one line per zip.
  // A zip is used when at least one of its boxes got a saved result; every other zip is counted as not used, with its reason.
  async function importTrendZips(files, input) {
    if (!files.length) return;
    if (!state.pid) {
      setMessage('Pick a project first.');
      render();
      return;
    }
    if (typeof btReadTrendZip !== 'function') {
      setMessage('The trend zip reader is not loaded.');
      render();
      return;
    }
    var pid = state.pid;
    var perFile = files.map(function (file) {
      return { name: file.name, used: false, lines: [] };
    });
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
    var pending = [];
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      try {
        var merged = await btReadTrendZip(await file.arrayBuffer());
        if (!merged.units || !merged.units.length) {
          perFile[i].lines.push('the zip holds no one-point trend files with a path, so it cannot be matched to a box.');
          continue;
        }
        var plan = VavCheck.planTrendUnits(merged.units, targets);
        plan.unmatched.forEach(function (one) {
          perFile[i].lines.push('not matched: ' + one.reason + '.');
        });
        plan.matched.forEach(function (one) {
          var box = boxOf(one.target.building, one.target.key);
          var evidence = VavCheck.trendEvidence(one.series, { since: VavCheck.sinceOf(first, one.target.building), setpoints: box ? box.setpoints : null });
          pending.push({ index: i, file: file.name, target: one.target, record: VavCheck.trendRecord(file.name, Date.now(), evidence) });
        });
      } catch (e) {
        perFile[i].lines.push('could not be read (' + (e && e.message ? e.message : e) + ').');
      }
    }
    var store = storeOf(pid); // read again now, after the zips are read
    var savedBoxes = {};
    var lastBuilding = '';
    pending.forEach(function (item) {
      var added = VavCheck.addTrend(store, item.target.building, item.target.key, item.record);
      if (!added.saved) {
        perFile[item.index].lines.push(item.target.program + ' not changed: ' + added.why + '.');
        return;
      }
      store = added.store;
      savedBoxes[item.target.building + '\n' + item.target.key] = true;
      perFile[item.index].used = true;
      lastBuilding = item.target.building;
      var proven = VavCheck.TREND_ORDER.filter(function (proof) {
        return item.record.proofs[proof].state === 'PASS';
      }).length;
      perFile[item.index].lines.push('saved the trend result of ' + item.target.program + ' (' + proven + ' of ' + VavCheck.TREND_ORDER.length + ' proofs passed).');
    });
    var savedCount = Object.keys(savedBoxes).length;
    if (savedCount) await DB.set(keyOf(pid), store);
    if (lastBuilding) state.building = lastBuilding;
    var notUsed = perFile.filter(function (one) { return !one.used; }).length;
    setMessage(
      plural(files.length, 'zip', 'zips') + ' read. Trend results saved for ' + plural(savedCount, 'box', 'boxes') + '.' + (notUsed ? ' ' + plural(notUsed, 'zip', 'zips') + ' not used.' : ''),
      perFile.map(function (one) { return one.name + ': ' + one.lines.join(' '); }),
      'Show each zip',
    );
    if (input) input.value = '';
    render();
  }

  // The "Program updated on" date of the building (a datetime-local value, the local time of this computer; empty = none).
  async function saveSince(value) {
    if (!state.pid || !state.building) return;
    var at = value ? new Date(value).getTime() : 0;
    if (value && isNaN(at)) return;
    await DB.set(keyOf(state.pid), VavCheck.setProgramUpdated(storeOf(state.pid), state.building, at)); // the key is read right before the write
    setMessage(at ? 'Program updated on ' + VavCheck.trendClock(at) + '.' : 'Program update date cleared.');
    render();
  }

  async function removeReport(reportId) {
    if (!lastShown) return;
    var report = lastShown.reports.filter(function (item) {
      return item.id === reportId;
    })[0];
    if (!report) return;
    var last = lastShown.reports.length === 1;
    var ok = window.confirm(
      'Delete the report "' + report.fileName + '" of ' + stamp(report.at, report.atSource) + ' from ' + lastShown.building + '?\n\n' +
        (last ? 'This is the last report of the building: the page then needs a point list report.' : 'The checks are worked out again from the other reports.') +
        '\nKept: the trend results and the program update date of the building.',
    );
    if (!ok) return;
    await DB.set(keyOf(state.pid), VavCheck.removeReport(storeOf(state.pid), lastShown.building, reportId));
    setMessage('Deleted ' + report.fileName + '. The trend results and the program update date are kept.');
    render();
  }

  // YYYY-MM-DD of the local day (not the UTC day).
  function localDate(date) {
    var two = function (number) {
      return (number < 10 ? '0' : '') + number;
    };
    return date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate());
  }

  async function exportExcel() {
    if (!lastShown || !lastShown.shownBoxes.length) {
      if (typeof showToast === 'function') showToast('No boxes to export', 'error');
      return;
    }
    try {
      await chLoadLib('xlsx');
    } catch (e) {
      if (typeof showToast === 'function') showToast('XLSX library not loaded', 'error');
      return;
    }
    var exported = VavCheck.exportRows({ boxes: lastShown.shownBoxes });
    var workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([exported.headers].concat(exported.rows)), 'VAV Check');
    var sheet = workbook.Sheets['VAV Check'];
    sheet['!cols'] = exported.widths.map(function (width) {
      return { wch: width };
    });
    var reportRows = [['Report time (local time of this computer)', 'File', 'Boxes']].concat(
      lastShown.reports.map(function (report) {
        return [stamp(report.at, report.atSource), report.fileName, Object.keys(report.boxes).length];
      }),
    );
    var reportSheet = XLSX.utils.aoa_to_sheet(reportRows);
    reportSheet['!cols'] = [{ wch: 52 }, { wch: 40 }, { wch: 8 }];
    XLSX.utils.book_append_sheet(workbook, reportSheet, 'Reports');
    var trends = VavCheck.exportTrendRows({ boxes: lastShown.shownBoxes });
    if (trends.rows.length) {
      var trendSheet = XLSX.utils.aoa_to_sheet([trends.headers].concat(trends.rows));
      trendSheet['!cols'] = trends.widths.map(function (width) {
        return { wch: width };
      });
      XLSX.utils.book_append_sheet(workbook, trendSheet, 'Trends');
    }
    var safe = String(lastShown.building).replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'building';
    var fileName = 'vav-check-' + safe + '-' + localDate(new Date()) + '.xlsx';
    XLSX.writeFile(workbook, fileName);
    if (typeof showToast === 'function') showToast('Exported ' + fileName, 'success');
  }

  window.vcRenderPage = render;
  window.vcImportFiles = importFiles;
  window.vcImportTrendZips = importTrendZips;
})();
