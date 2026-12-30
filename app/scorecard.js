/* ═══════════════════════════════════════════════════════════════
   app/scorecard.js — Building Scorecard One-Pager
   Renders a print-ready summary for a single building.
   Called via renderProjUDPanel 'scorecard' route in core.js.
═══════════════════════════════════════════════════════════════ */

/* ── Helpers ── */
function _scFmt$(v, decimals) {
  if (v == null || isNaN(v)) return '—';
  return (
    '$' + v.toLocaleString('en-US', { minimumFractionDigits: decimals || 0, maximumFractionDigits: decimals || 0 })
  );
}
function _scFmtN(v, decimals) {
  if (v == null || isNaN(v)) return '—';
  return v.toLocaleString('en-US', { minimumFractionDigits: decimals || 0, maximumFractionDigits: decimals || 0 });
}

/* ── SVG ring gauge ──
   Draws a circular progress ring. value 0-100 as percent of max.
   Returns an HTML string.
*/
function _scRingGauge(opts) {
  // opts: { id, value, max, label, sublabel, color, size, strokeWidth }
  var size = opts.size || 80;
  var sw = opts.strokeWidth || 7;
  var r = (size - sw) / 2;
  var circ = 2 * Math.PI * r;
  var pct = opts.max > 0 ? Math.min(1, Math.max(0, opts.value / opts.max)) : 0;
  var dash = pct * circ;
  var gap = circ - dash;
  var cx = size / 2;
  var cy = size / 2;
  return (
    '<div class="sc-gauge-wrap">' +
    '<svg width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 ' +
    size +
    ' ' +
    size +
    '" style="display:block">' +
    '<circle cx="' +
    cx +
    '" cy="' +
    cy +
    '" r="' +
    r +
    '" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="' +
    sw +
    '"/>' +
    '<circle cx="' +
    cx +
    '" cy="' +
    cy +
    '" r="' +
    r +
    '" fill="none"' +
    ' stroke="' +
    (opts.color || 'var(--accent)') +
    '"' +
    ' stroke-width="' +
    sw +
    '"' +
    ' stroke-dasharray="' +
    dash.toFixed(2) +
    ' ' +
    gap.toFixed(2) +
    '"' +
    ' stroke-dashoffset="' +
    (circ / 4).toFixed(2) +
    '"' +
    ' stroke-linecap="round"' +
    ' transform="rotate(-90 ' +
    cx +
    ' ' +
    cy +
    ')"/>' +
    '<text x="' +
    cx +
    '" y="' +
    (cy + 1) +
    '" text-anchor="middle" dominant-baseline="middle"' +
    ' style="font-family:var(--font);font-size:' +
    Math.round(size * 0.19) +
    'px;font-weight:800;fill:var(--text)">' +
    opts.label +
    '</text>' +
    '</svg>' +
    '<div class="sc-gauge-sublabel">' +
    (opts.sublabel || '') +
    '</div>' +
    '</div>'
  );
}

/* ── ENERGY STAR badge ── est = energyStarEstimate() (computations/eui.js): a ranked estimate or a dash with the reason */
function _scStarBadge(est) {
  var score = est.kind === 'score' ? est.score : 0;
  var color, ring;
  if (score >= 75) {
    color = '#22c55e';
    ring = '#16a34a';
  } else if (score >= 50) {
    color = '#f59e0b';
    ring = '#b45309';
  } else if (score >= 25) {
    color = '#f97316';
    ring = '#c2410c';
  } else if (score > 0) {
    color = '#f43f5e';
    ring = '#be123c';
  } else {
    color = '#94a3b8';
    ring = '#64748b';
  }
  var caption =
    score > 0
      ? 'ENERGY STAR estimate, ranked against ' +
        est.typeName +
        (est.sampleBuildings < 100 ? ', based on ' + est.sampleBuildings + ' surveyed buildings' : '')
      : 'ENERGY STAR: ' + est.sub;

  var size = 100;
  var sw = 8;
  var r = (size - sw) / 2;
  var circ = 2 * Math.PI * r;
  var pct = Math.min(1, Math.max(0, score / 100)); // 0 with no estimate
  var dash = pct * circ;
  var gap = circ - dash;
  var cx = size / 2;
  var cy = size / 2;

  return (
    '<div class="sc-star-badge">' +
    '<svg width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 ' +
    size +
    ' ' +
    size +
    '">' +
    '<circle cx="' +
    cx +
    '" cy="' +
    cy +
    '" r="' +
    r +
    '" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.12)" stroke-width="' +
    sw +
    '"/>' +
    '<circle cx="' +
    cx +
    '" cy="' +
    cy +
    '" r="' +
    r +
    '" fill="none"' +
    ' stroke="' +
    color +
    '"' +
    ' stroke-width="' +
    sw +
    '"' +
    ' stroke-dasharray="' +
    dash.toFixed(2) +
    ' ' +
    gap.toFixed(2) +
    '"' +
    ' stroke-linecap="round"' +
    ' transform="rotate(-90 ' +
    cx +
    ' ' +
    cy +
    ')"/>' +
    '<text x="' +
    cx +
    '" y="' +
    (cy - 6) +
    '" text-anchor="middle" dominant-baseline="middle"' +
    ' style="font-family:var(--font);font-size:26px;font-weight:900;fill:' +
    color +
    '">' +
    (score > 0 ? score : '—') +
    '</text>' +
    '<text x="' +
    cx +
    '" y="' +
    (cy + 18) +
    '" text-anchor="middle" dominant-baseline="middle"' +
    ' style="font-family:var(--font);font-size:7px;font-weight:700;fill:#ffffff;letter-spacing:.8px;text-transform:uppercase">' +
    'estimate' +
    '</text>' +
    '</svg>' +
    '<div style="max-width:120px;margin-top:2px;font-size:8px;line-height:1.2;text-align:center;color:var(--text3)" title="' +
    _escHtml(est.hover || est.sub) +
    '">' +
    _escHtml(caption) +
    '</div>' +
    '</div>'
  );
}

/* ── Savings sparkline via Canvas (tiny, printable) ── */
function _scSparkline(monthlySavings, containerId) {
  // Deferred — draws into a canvas after DOM insertion
  requestAnimationFrame(function () {
    var canvas = document.getElementById(containerId);
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    var W = canvas.width,
      H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    if (!monthlySavings || !monthlySavings.length) {
      ctx.fillStyle = 'rgba(255,255,255,0.15)';
      ctx.fillRect(0, H / 2 - 1, W, 2);
      return;
    }
    var vals = monthlySavings;
    var minV = Math.min.apply(null, vals);
    var maxV = Math.max.apply(null, vals);
    var range = maxV - minV || 1;
    var pad = 4;
    var xs = function (i) {
      return pad + (i / (vals.length - 1)) * (W - pad * 2);
    };
    var ys = function (v) {
      return H - pad - ((v - minV) / range) * (H - pad * 2);
    };

    // Fill area
    ctx.beginPath();
    ctx.moveTo(xs(0), H);
    for (var i = 0; i < vals.length; i++) ctx.lineTo(xs(i), ys(vals[i]));
    ctx.lineTo(xs(vals.length - 1), H);
    ctx.closePath();
    ctx.fillStyle = 'rgba(0,212,170,0.15)';
    ctx.fill();

    // Line
    ctx.beginPath();
    ctx.moveTo(xs(0), ys(vals[0]));
    for (var j = 1; j < vals.length; j++) ctx.lineTo(xs(j), ys(vals[j]));
    ctx.strokeStyle = '#00d4aa';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Zero line if negative values present
    if (minV < 0) {
      var zeroY = ys(0);
      ctx.beginPath();
      ctx.moveTo(pad, zeroY);
      ctx.lineTo(W - pad, zeroY);
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  });
}

/* ── Grade calculation ── */
function _scGrade(annualSavings, targetSavings) {
  if (!targetSavings || targetSavings <= 0) {
    // No target — grade on whether there are positive savings
    if (annualSavings > 500) return 'A';
    if (annualSavings > 0) return 'B';
    if (annualSavings >= -200) return 'C';
    return 'D';
  }
  var pct = annualSavings / targetSavings;
  if (pct >= 0.9) return 'A';
  if (pct >= 0.7) return 'B';
  if (pct >= 0.5) return 'C';
  return 'D';
}

function _scGradeColor(grade) {
  return { A: '#22c55e', B: '#84cc16', C: '#f59e0b', D: '#f43f5e' }[grade] || 'var(--text3)';
}

/* ── Main render function ── */
function renderBuildingScorecardPane(pane, b, projId) {
  if (!b) {
    pane.innerHTML = '<div class="ud-empty">No building selected</div>';
    return;
  }

  var sqft = parseInt(b.sqft) || 0;
  var sparkId = 'sc-spark-' + b.id;

  // ── Gather savings data ──
  var savByYM = {};
  var scUnitsByYM = {};

  (b.meters || []).forEach(function (m) {
    if (isBaselineExcluded(projId, m.id)) return;
    var bills = (m.bills || []).slice().sort(function (a, c) {
      return (a.start || '').localeCompare(c.start || '');
    });
    var incl = m.inclusive !== false;

    // Savings by YM
    try {
      var mSav = getMeterSavings(m, bills, incl, projId, b.id);
      Object.entries(mSav.byYM || {}).forEach(function (kv) {
        savByYM[kv[0]] = (savByYM[kv[0]] || 0) + kv[1];
      });
      // Saved units by month, summed over meters; totalled below over the same months as annualSavings.
      Object.entries(mSav.unitsByYM || {}).forEach(function (kv) {
        var u = (scUnitsByYM[kv[0]] = scUnitsByYM[kv[0]] || { kwh: 0, therms: 0, gallons: 0 });
        u.kwh += kv[1].kwh || 0;
        u.therms += kv[1].therms || 0;
        u.gallons += kv[1].gallons || 0;
      });
    } catch (e) {
      /* no baseline yet */
    }
  });

  // ── Last 12 months of savings (sparkline) ──
  var ymKeys = Object.keys(savByYM).sort();
  var last12YM = ymKeys.slice(-12);
  // A month with no weather yet has no savings figure, so it is not drawn (weatherWaitingMonths, computations/savings.js).
  // The whole quarter waits (weatherWaitingQuarters), so Jul and Aug are not drawn while Sep has no weather.
  var scWaitQ = weatherWaitingQuarters(projId, last12YM.length === 12 ? last12YM : ymKeys);
  var scWaitYms = ymKeys.filter(function (ym) {
    return scWaitQ[quarterKeyOfYM(ym)];
  });
  var sparkYM = last12YM.filter(function (ym) {
    return scWaitYms.indexOf(ym) < 0;
  });
  var sparkVals = sparkYM.map(function (ym) {
    return savByYM[ym] || 0;
  });

  // ── Annual savings = sum of all post-baseline months ──
  // A period presented to the client uses the presented figure (computations/savings.js).
  // (last 12 months when there are 12 or more). A period presented to the client uses the presented
  // figure (one keeper, computations/savings.js).
  // Period of this figure: the last 12 months of THIS building (all months to date when fewer than 12). The project
  // total on Utility Data covers every building and every billed quarter, so the two differ by design.
  var scPeriodWord = last12YM.length === 12 ? 'last 12 months' : 'months to date';
  var scAnnualYms = last12YM.length === 12 ? last12YM : ymKeys;
  var annualSavings = billableSavingsWithPresented(projId, scAnnualYms, (function () {
    var o = {};
    o[b.id] = savByYM;
    return o;
  })()).byBldg[b.id];
  // Energy saved over the same months as annualSavings; a presented period uses its printed units (one keeper).
  var scUnits = totalUnitsWithPresented(projId, scAnnualYms, (function () {
    var o = {};
    o[b.id] = scUnitsByYM;
    return o;
  })());
  var kwhSaved = scUnits.kwh,
    thermsSaved = scUnits.therms,
    propSaved = scUnits.gallons;

  // ── Use figures: ONE reader, the building's newest 12 complete bill months (buildingAnnualUse, app/utility-data.js) ──
  // EUI, ENERGY STAR source EUI, cost per sqft and load factor all describe that same window; the gauge labels print it.
  // No complete 12-month window: every one of them shows a dash (never a figure of all bills or of a partial year).
  var annualUse = buildingAnnualUse(projId, b.id);
  var scWindowLabel = annualUse ? annualUse.label : '';
  var euiVal = annualUse && annualUse.eui != null ? Math.round(annualUse.eui) : 0; // computePeriodEUI inside the owner
  // ENERGY STAR estimate: ranked against the building type (the building's own type, else the project type; no default). energyStarEstimate: computations/eui.js.
  var scProject = (sget('en_projects', []) || []).find(function (x) {
    return String(x.id) === String(projId);
  });
  var esEstimate = energyStarEstimate(
    { kwh: annualUse ? annualUse.kwh : 0, therms: annualUse ? annualUse.therms || 0 : 0, propaneGal: annualUse ? annualUse.propaneGal : 0, sqft: sqft },
    b.type || (scProject && scProject.type) || '',
  );
  var costPerSqft = annualUse && annualUse.costPerSqft != null ? annualUse.costPerSqft : 0;
  // Load factor: eaLoadFactor (computations/energy-analysis.js) over the same 12 months: kWh / (peak kW x hours of the bill periods).
  var loadFactor = 0;
  if (annualUse) {
    var scEnergy = getEnergyAnalysis(projId, b);
    var scWindowMonths = presentedMonthRange(annualUse.startMonth, annualUse.endMonth).map(function (ym) {
      var yearRows = scEnergy.byYear[parseInt(ym.slice(0, 4), 10)];
      return yearRows ? yearRows.months[parseInt(ym.slice(5, 7), 10) - 1] : null;
    });
    var scWindowSummary = eaYearSummary(
      scWindowMonths,
      scWindowMonths.map(function (row, k) {
        return k;
      }),
    );
    loadFactor = scWindowSummary.loadFactor || 0;
  }

  // ── Pollution equivalents ──
  // Signed, as in the report and Energy Graphics: a fuel whose use rose subtracts from the avoided emissions. The owner gives
  // equivalents only for a net reduction.
  var pollution = calculatePollutionCredits(kwhSaved, thermsSaved, propSaved, projectEmissionsState(projId, b));
  var emissionsRose = pollution.pollutants.co2 < 0;
  var cars = pollution.equivalents.carsRemoved;
  var trees = pollution.equivalents.treeSeedlings;

  // ── Grade ──
  var grade = _scGrade(annualSavings, 0);
  var gradeColor = _scGradeColor(grade);

  // ── KPI gauge config ──
  // EUI: school typical range 40-150, good = low. Invert: show % of 150 remaining.
  var euiMax = 150;
  var euiPct = euiVal > 0 ? Math.max(0, euiMax - Math.min(euiMax, euiVal)) : 0;
  var euiColor = euiVal < 70 ? '#22c55e' : euiVal < 110 ? '#f59e0b' : '#f43f5e';

  // Load factor: 0-100%
  var lfPct = loadFactor * 100;
  var lfColor = lfPct >= 60 ? '#22c55e' : lfPct >= 40 ? '#f59e0b' : '#f43f5e';

  // Cost/sqft: typical K-12 $2-5/yr; good = low. Show inverted pct of $6 ceiling.
  var cpsMax = 6;
  var cpsPct = costPerSqft > 0 ? Math.max(0, ((cpsMax - Math.min(cpsMax, costPerSqft)) / cpsMax) * 100) : 0;
  var cpsColor = costPerSqft < 2.5 ? '#22c55e' : costPerSqft < 4.5 ? '#f59e0b' : '#f43f5e';

  // Savings gauge: show % of a $50k "excellent" target (arbitrary for visual only)
  var savMax = 50000;
  var savPct = annualSavings > 0 ? Math.min(100, (annualSavings / savMax) * 100) : 0;
  var savColor = annualSavings > 10000 ? '#22c55e' : annualSavings > 2000 ? '#f59e0b' : '#f43f5e';

  // ── Month labels for sparkline ──
  var MO_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var sparkLabels = sparkYM.map(function (ym) {
    var parts = ym.split('-');
    return MO_SHORT[parseInt(parts[1]) - 1] || ym;
  });

  // ── Format dates ──
  var today = new Date();
  var dateStr = today.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

  // ── Build gauges HTML ──
  var gauges = [
    {
      label: annualSavings > 0 ? '$' + Math.round(annualSavings / 1000) + 'k' : '—',
      sublabel: 'Savings, ' + scPeriodWord,
      pct: savPct,
      color: savColor,
    },
    {
      label: euiVal > 0 ? String(euiVal) : '—',
      sublabel: 'Energy Use Intensity kBtu/sf' + (scWindowLabel ? ', ' + scWindowLabel : ''),
      pct: euiPct,
      color: euiColor,
    },
    {
      label: loadFactor > 0 ? Math.round(lfPct) + '%' : '—',
      sublabel: 'Load Factor' + (scWindowLabel ? ', ' + scWindowLabel : ''),
      pct: lfPct,
      color: lfColor,
    },
    {
      label: costPerSqft > 0 ? '$' + costPerSqft.toFixed(2) : '—',
      sublabel: 'Cost per Square Foot' + (scWindowLabel ? ', ' + scWindowLabel : ''),
      pct: cpsPct,
      color: cpsColor,
    },
  ];

  var gaugesHTML = gauges
    .map(function (g) {
      return _scRingGauge({
        value: g.pct,
        max: 100,
        label: g.label,
        sublabel: g.sublabel,
        color: g.color,
        size: 90,
        strokeWidth: 8,
      });
    })
    .join('');

  // ── Render ──
  pane.innerHTML =
    '<div class="sc-root" id="sc-root-' +
    b.id +
    '">' +
    // Download buttons (left out of the exported file: .sc-export-bar is hidden while exporting)
    '<div class="sc-export-bar">' +
    '<span style="font-size:12px;color:var(--text3)">Building Scorecard</span>' +
    '<button class="btn btn-ghost btn-sm" onclick="scorecardDownload(this, &quot;word&quot;)" style="margin-left:8px">Download Word</button>' +
    '<button class="btn btn-ghost btn-sm" onclick="scorecardDownload(this, &quot;pdf&quot;)">Download PDF</button>' +
    '</div>' +
    // ── Header row ──
    '<div class="sc-header">' +
    '<div class="sc-header-left">' +
    '<div class="sc-photo-placeholder">' +
    '<span style="font-size:28px">🏫</span>' +
    '<div style="font-size:10px;color:#ffffff;margin-top:4px">Photo</div>' +
    '</div>' +
    '<div class="sc-header-info">' +
    '<div class="sc-building-name">' +
    (b.name || 'Building') +
    '</div>' +
    (b.addr ? '<div class="sc-building-addr">' + _escHtml(b.addr) + '</div>' : '') +
    (sqft ? '<div class="sc-building-meta">' + sqft.toLocaleString() + ' sf</div>' : '') +
    '<div class="sc-generated">Generated ' +
    dateStr +
    '</div>' +
    '</div>' +
    '</div>' +
    '<div class="sc-header-right">' +
    _scStarBadge(esEstimate) +
    '<div class="sc-grade-badge" style="color:' +
    gradeColor +
    ';border-color:' +
    gradeColor +
    '">' +
    '<div class="sc-grade-letter">' +
    grade +
    '</div>' +
    '<div class="sc-grade-label">Performance</div>' +
    '</div>' +
    '</div>' +
    '</div>' +
    // ── KPI gauges row ──
    '<div class="sc-section-label">Key Performance Indicators</div>' +
    '<div class="sc-gauges-row">' +
    gaugesHTML +
    '</div>' +
    // ── Bottom row: sparkline + environmental ──
    '<div class="sc-bottom-row">' +
    // Sparkline
    '<div class="sc-spark-card">' +
    '<div class="sc-card-title">Savings Trend — Last ' +
    (sparkLabels.length || 0) +
    ' Months</div>' +
    (sparkVals.length > 1
      ? '<canvas id="' +
        sparkId +
        '" width="280" height="80" style="width:100%;height:80px;display:block"></canvas>' +
        '<div class="sc-spark-labels">' +
        (sparkLabels.length >= 2
          ? '<span>' + sparkLabels[0] + '</span><span>' + sparkLabels[sparkLabels.length - 1] + '</span>'
          : '') +
        '</div>'
      : '<div style="color:var(--text3);font-size:12px;padding:20px 0;text-align:center">No post-baseline savings data yet</div>') +
    '<div style="margin-top:8px;font-size:11px;color:var(--text3)">' + _escHtml('Savings, ' + scPeriodWord + ' (this building)') + ': <span style="color:' +
    savingsSignColor(annualSavings, 0, 'var(--em)', 'var(--red)', 'var(--text)') +
    ';font-weight:700">' +
    _scFmt$(annualSavings) +
    '</span></div>' +
    (scWaitYms.length
      ? '<div style="margin-top:4px;font-size:11px;color:var(--text3)">Does not include ' +
        _escHtml(weatherWaitingLabel(scWaitYms)) +
        ': waiting for weather data</div>'
      : '') +
    '</div>' +
    // Environmental impact
    '<div class="sc-env-card">' +
    '<div class="sc-card-title">Environmental Impact</div>' +
    (function () {
      if (annualSavings > 0 && (cars > 0 || trees > 0)) {
        var carsHtml =
          cars > 0
            ? '<div class="sc-env-item"><span class="sc-env-icon">🚗</span><div class="sc-env-text"><strong>' +
              _scFmtN(cars) +
              '</strong><span>cars removed</span></div></div>'
            : '';
        var treesHtml =
          trees > 0
            ? '<div class="sc-env-item"><span class="sc-env-icon">🌳</span><div class="sc-env-text"><strong>' +
              _scFmtN(trees) +
              '</strong><span>trees planted</span></div></div>'
            : '';
        return '<div class="sc-env-items">' + carsHtml + treesHtml + '</div>';
      }
      return (
        '<div style="color:var(--text3);font-size:12px;padding:20px 0;text-align:center">' +
        (emissionsRose ? 'Carbon dioxide emissions are above baseline' : 'Savings data required for environmental equivalents') +
        '</div>'
      );
    })() +
    (pollution.stateKnown ? '' : '<div style="font-size:11px;color:var(--warn);line-height:1.4">' + EMISSIONS_STATE_UNKNOWN + ' Until then the figures use the factors of Kansas.</div>') +
    '<div style="margin-top:10px;font-size:10px;color:var(--text3);line-height:1.4">Based on EPA emissions equivalency factors. Savings are cumulative post-baseline.</div>' +
    '</div>' +
    '</div>' + // sc-bottom-row
    // Footer
    '<div class="sc-footer">Control Service Company &mdash; CompanyHub Energy Report &mdash; ' +
    dateStr +
    '</div>' +
    '</div>'; // sc-root

  // Draw sparkline after DOM is ready
  if (sparkVals.length > 1) {
    _scSparkline(sparkVals, sparkId);
  }
}

/**
 * scorecardDownload - Download Word / Download PDF for the open scorecard, through the shared
 * report path (exportReportToDocx / downloadReportPdf). _rptReportExportPages() returns the
 * .sc-root element when the report data has _scorecard. The .sc-export class gives the
 * white-page look and hides the button bar while the file is built.
 * @param {Element} btn - the button that was clicked (inside .sc-root)
 * @param {'word'|'pdf'} kind
 */
async function scorecardDownload(btn, kind) {
  var root = btn && btn.closest('.sc-root');
  if (!root) return;
  if (window._scorecardBusy) return;
  window._scorecardBusy = true;
  var prevReportData = window._currentReportData;
  var nameEl = root.querySelector('.sc-building-name');
  window._currentReportData = {
    project: { client: nameEl ? nameEl.textContent : 'Building' },
    _scorecard: { rootId: root.id },
  };
  root.classList.add('sc-export');
  // The screen theme is dark, so some text carries a light colour inline (var(--text*) or white).
  // The Word path and the gauge pictures are built from a copy of the markup that does not see the
  // .sc-export rules, so set those colours to black on the live elements while the file is built.
  var lightInk = /^(var\(--text|rgb\(255, 255, 255\))/;
  var fixes = [];
  Array.prototype.forEach.call(root.querySelectorAll('[style]'), function (el) {
    if (lightInk.test(el.style.color)) fixes.push([el, 'color', el.style.color]);
    if (el.tagName.toLowerCase() === 'text' && lightInk.test(el.style.fill)) fixes.push([el, 'fill', el.style.fill]);
  });
  fixes.forEach(function (f) {
    f[0].style[f[1]] = 'black';
  });
  // All text of the file is at least 10 pt (Matt 2026-12-18, the one floor _rptApplyMinFontFloor); the screen sizes come back when the file is built.
  var sizes = [];
  Array.prototype.forEach.call(root.querySelectorAll('*'), function (el) {
    sizes.push([el, el.style.getPropertyValue('font-size'), el.style.getPropertyPriority('font-size')]);
  });
  _rptApplyMinFontFloor(root);
  try {
    if (kind === 'word') await exportReportToDocx();
    else await downloadReportPdf();
  } finally {
    sizes.forEach(function (s) {
      if (s[1]) s[0].style.setProperty('font-size', s[1], s[2]);
      else s[0].style.removeProperty('font-size');
    });
    window._currentReportData = prevReportData;
    window._scorecardBusy = false;
    fixes.forEach(function (f) {
      f[0].style[f[1]] = f[2];
    });
    root.classList.remove('sc-export');
  }
}
window.scorecardDownload = scorecardDownload;
