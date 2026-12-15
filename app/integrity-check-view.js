// app/integrity-check-view.js - the Integrity Check panel (Project Settings tab, backlog 2ddfebd0). It only DRAWS the result of integrityCheckRun
// (computations/integrity-check.js): that function compares what the site shows with the owner function of each value. No number is made here
// and nothing is written. The panel shows the summary line first, then one section per group; a group with a difference opens by itself.
// Depends on: computations/integrity-check.js, lib/calc-trace.js (_calcSourceHtml turns a source link into the link that opens the page), _escHtml.

var IC_VIEW_TH =
  'padding:6px 10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:var(--text2);background:var(--s1);border-right:1px solid var(--border);border-bottom:1px solid var(--border2);white-space:normal';
var IC_VIEW_TD = 'padding:5px 10px;font-size:12px;color:var(--text);border-right:1px solid var(--border);border-bottom:1px solid var(--border);vertical-align:top;white-space:normal;word-break:break-word';
var IC_VIEW_NUM = 'text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums';
var IC_STATUS = {
  match: { word: 'Match', color: 'var(--green)' },
  mismatch: { word: 'Differs', color: 'var(--red)' },
  frozen: { word: 'Presented (frozen)', color: 'var(--amber)' },
};

function _icViewRow(r) {
  var st = IC_STATUS[r.status];
  var source = _calcSourceHtml({ text: r.where, nav: r.nav });
  return (
    '<tr data-ic-status="' + _escHtml(r.status) + '">' +
    '<td style="' + IC_VIEW_TD + '">' + _escHtml(r.label) + '</td>' +
    '<td style="' + IC_VIEW_TD + ';' + IC_VIEW_NUM + '" title="The value the site shows">' + _escHtml(_icNum(r.shown, r.unit)) + '</td>' +
    '<td style="' + IC_VIEW_TD + ';' + IC_VIEW_NUM + '" title="The value of the owner function">' + _escHtml(_icNum(r.owner, r.unit)) + '</td>' +
    '<td style="' + IC_VIEW_TD + ';white-space:nowrap;font-weight:700;color:' + st.color + '"' + (r.note ? ' title="' + _escHtml(r.note) + '"' : '') + '>' + st.word + '</td>' +
    '<td style="' + IC_VIEW_TD + ';color:var(--text2)">' + _escHtml(r.formula) + (r.note ? '<div style="margin-top:2px">' + _escHtml(r.note) + '</div>' : '') + '</td>' +
    '<td style="' + IC_VIEW_TD + '">' + source + '<div style="color:var(--text2);margin-top:2px">' + _escHtml(r.ownerFn) + '</div></td>' +
    '</tr>'
  );
}

function _icViewGroup(g, rows) {
  if (!rows.length) return '';
  var bad = rows.filter(function (r) { return r.status === 'mismatch'; }).length;
  var frozen = rows.filter(function (r) { return r.status === 'frozen'; }).length;
  var counts = rows.length + ' check' + (rows.length === 1 ? '' : 's') + (bad ? ', ' + bad + ' differ' + (bad === 1 ? 's' : '') : ', all match') + (frozen ? ', ' + frozen + ' presented (frozen)' : '');
  return (
    '<details class="ic-group" data-ic-group="' + _escHtml(g.id) + '"' + (bad || frozen ? ' open' : '') + ' style="margin:0 0 10px">' +
    '<summary style="cursor:pointer;font-size:13px;font-weight:700;color:var(--text);padding:4px 0">' + _escHtml(g.title) +
    ' <span style="font-weight:600;color:' + (bad ? 'var(--red)' : 'var(--green)') + '">' + _escHtml(counts) + '</span></summary>' +
    '<div style="font-size:12px;color:var(--text2);padding:0 0 4px">' + _escHtml(g.about) + '</div>' +
    '<div class="ch-tbl-outer" style="border:1px solid var(--border);border-radius:6px;overflow:hidden">' +
    '<table class="ch-tbl" style="width:100%;border-collapse:separate;border-spacing:0;table-layout:auto"><thead><tr>' +
    ['Value', 'Shown', 'Owner', 'Result', 'How it is made (real values)', 'Where it shows, and the owner function']
      .map(function (h, i) { return '<th style="' + IC_VIEW_TH + (i === 1 || i === 2 ? ';text-align:right' : '') + '">' + h + '</th>'; })
      .join('') +
    '</tr></thead><tbody>' + rows.map(_icViewRow).join('') + '</tbody></table></div></details>'
  );
}

// The HTML of one result (the Integrity Check of integrityCheckRun).
function integrityCheckHtml(res) {
  var h = '';
  if (res.blocked.length) {
    h += '<div style="font-size:13px;font-weight:700;color:var(--amber);padding:2px 0 6px">The check did not run</div>';
    res.blocked.forEach(function (t) { h += '<div style="font-size:12px;color:var(--text);padding:0 0 4px">' + _escHtml(t) + '</div>'; });
    return h;
  }
  var bad = res.summary.mismatch > 0;
  h += '<div id="ic-summary" style="font-size:16px;font-weight:700;padding:2px 0 8px;color:' + (bad ? 'var(--red)' : 'var(--green)') + '">' + _escHtml(res.summary.text) + '</div>';
  (res.notes || []).forEach(function (n) { h += '<div style="font-size:12px;color:var(--text2);padding:0 0 4px">' + _escHtml(n) + '</div>'; });
  IC_GROUPS.forEach(function (g) {
    h += _icViewGroup(g, res.rows.filter(function (r) { return r.group === g.id; }));
  });
  return h;
}

function integrityCheckMount(projId) {
  var body = document.getElementById('integrity-body-' + projId);
  if (!body || body.getAttribute('data-ic-mounted')) return;
  body.setAttribute('data-ic-mounted', '1');
  body.innerHTML =
    '<div style="font-size:12px;color:var(--text2);margin-bottom:10px">Recomputes the key values of this project from the stored bills and baselines through the owner functions, and compares each with what the site shows. It changes no data.</div>' +
    '<button type="button" class="btn btn-em btn-sm" id="ic-run-' + projId + '" onclick="integrityCheckClick(' + projId + ')">Run Integrity Check</button>' +
    '<div id="ic-result-' + projId + '" style="margin-top:12px"></div>';
}

function integrityCheckClick(projId) {
  var btn = document.getElementById('ic-run-' + projId);
  var out = document.getElementById('ic-result-' + projId);
  if (!out) return;
  if (btn) btn.disabled = true;
  out.innerHTML = '<div style="font-size:12px;color:var(--text2)">Running the check...</div>';
  setTimeout(function () {
    try {
      out.innerHTML = integrityCheckHtml(integrityCheckRun(projId));
    } catch (e) {
      out.innerHTML = '<div style="font-size:12px;color:var(--red)">The check stopped: ' + _escHtml(e && e.message ? e.message : String(e)) + '</div>';
    }
    if (btn) btn.disabled = false;
  }, 30);
}
