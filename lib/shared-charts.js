var SharedCharts = (function () {
  var _chartInstances = {};

  // Fix 5 (2026-09-10, report export speed): html2canvas used to hide these canvases during report
  // PDF export (report-preview.js's now-removed downloadReportPDF(), fix/quarterly-text-pdf
  // 2026-09-25) but still walk/clone them, triggering the browser's "Canvas2D: Multiple readback
  // operations ... willReadFrequently" warning + a readback performance penalty per chart, repeated
  // across every exported page. Report export is now a native window.print() (no cloning, so no
  // readback penalty there), but this hint is still a harmless general Canvas2D perf improvement
  // for these charts, so it stays. willReadFrequently:true on
  // the FIRST getContext('2d') call (which is what Chart.js itself would otherwise make internally
  // with no options) opts the browser into a readback-optimized backing store for this canvas.
  // Purely a rendering-backend hint — no visual/quality change. Scoped to this one shared chart
  // helper (used by all Energy Graphics/report-adjacent charts) rather than duplicated per call site.
  function _ctx2d(canvas) {
    return canvas.getContext('2d', { willReadFrequently: true });
  }

  // The ONE chart text color (Matt, 2026-10-22: all text is #fff on dark, #000 on light). Reads the --text token.
  function textColor() {
    return getComputedStyle(document.documentElement).getPropertyValue('--text').trim() || '#ffffff';
  }
  // Chart.js falls back to its own grey (#666) and a white-on-dark tooltip for any text a chart does not color itself.
  // Point every default at the token. Getters, so a theme switch needs no re-registration.
  if (typeof Chart !== 'undefined' && Chart.defaults) {
    Object.defineProperty(Chart.defaults, 'color', { configurable: true, enumerable: true, get: textColor });
    var tt = Chart.defaults.plugins && Chart.defaults.plugins.tooltip;
    if (tt) {
      ['titleColor', 'bodyColor', 'footerColor'].forEach(function (k) {
        Object.defineProperty(tt, k, { configurable: true, enumerable: true, get: textColor });
      });
      Object.defineProperty(tt, 'backgroundColor', {
        configurable: true,
        enumerable: true,
        get: function () {
          return getComputedStyle(document.documentElement).getPropertyValue('--s2').trim() || '#181d2e';
        },
      });
      Object.defineProperty(tt, 'borderColor', {
        configurable: true,
        enumerable: true,
        get: function () {
          return getComputedStyle(document.documentElement).getPropertyValue('--border').trim() || '#2a3555';
        },
      });
      tt.borderWidth = 1;
    }
  }

  // Theme switch (Dark, Light, or System following the OS): charts already on screen hold the old pole in their options.
  // Re-read the text color from the token and redraw. Only text-color keys that hold a pure white or black pole are touched.
  var TEXT_KEYS = { color: 1, titleColor: 1, bodyColor: 1, footerColor: 1 };
  var POLES = { '#ffffff': 1, '#fff': 1, '#000000': 1, '#000': 1 };
  function retintText(node, c, depth) {
    if (!node || typeof node !== 'object' || depth > 8) return;
    Object.keys(node).forEach(function (k) {
      var v = node[k];
      if (TEXT_KEYS[k] && typeof v === 'string' && POLES[v.toLowerCase()]) node[k] = c;
      else if (v && typeof v === 'object' && !Array.isArray(v)) retintText(v, c, depth + 1);
    });
  }
  window.addEventListener('ch-theme-change', function () {
    if (typeof Chart === 'undefined' || !Chart.instances) return;
    var c = textColor();
    Object.keys(Chart.instances).forEach(function (id) {
      var ch = Chart.instances[id];
      if (!ch || !ch.config) return;
      retintText(ch.config.options, c, 0);
      try {
        ch.update('none');
      } catch (e) {}
    });
  });

  var DEFAULT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  var YR_PALETTE = {
    kwh: ['#93c5fd', '#3b82f6', '#1d4ed8', '#1e3a8a'],
    kw: ['#93c5fd', '#3b82f6', '#1d4ed8', '#1e3a8a'],
    gas: ['#fed7aa', '#f97316', '#c2410c', '#7c2d12'],
    propane: ['#fde68a', '#f59e0b', '#b45309', '#78350f'],
    water: ['#86efac', '#22c55e', '#15803d', '#14532d'],
    cost: ['#c4b5fd', '#8b5cf6', '#6d28d9', '#4c1d95'],
  };
  var BL_LINE_COLOR = 'rgba(168,85,247,0.9)';

  function renderYearOverYearChart(canvasId, data, options) {
    options = options || {};
    var canvas = document.getElementById(canvasId);
    if (!canvas) return null;
    if (_chartInstances[canvasId]) {
      _chartInstances[canvasId].destroy();
    }

    var field = data.field;
    var unit = data.unit;
    var yearData = data.yearData;
    var yrsToShow = data.yrsToShow;
    var blYmPerMo = data.blYmPerMo;
    var blAvgArr = data.blAvgArr;
    var palette = YR_PALETTE[field] || YR_PALETTE['kwh'];

    var datasets = [];
    yrsToShow.forEach(function (y, i) {
      var paletteIdx = Math.max(0, palette.length - 1 - i);
      var barColor = palette[paletteIdx] || palette[0];
      datasets.push({
        label: '' + y,
        data: DEFAULT_MONTHS.map(function (_, mi) {
          // Fix (2026-09-17): null out any month that is itself a baseline month for this
          // exact calendar year. Prevents double-drawing baseline months as both the dashed
          // "Baseline Normalized" line AND a bar, which happens when a project's baseline
          // window straddles into the same calendar year as the first post-baseline bill
          // (e.g. baseline May 2025-Apr 2026, first current bill May 2026 -> without this,
          // Jan-Apr 2026 rendered as "2026" bars in addition to the dashed line).
          var ym = y + '-' + String(mi + 1).padStart(2, '0');
          if (blYmPerMo && blYmPerMo[mi] && blYmPerMo[mi].has(ym)) return null;
          return (yearData[y] && yearData[y][field] && yearData[y][field][mi]) || 0;
        }),
        backgroundColor: barColor + 'CC',
        borderColor: barColor,
        borderWidth: 1,
        borderRadius: 3,
        order: 2,
      });
    });

    if (blAvgArr) {
      datasets.push({
        label: 'Baseline Normalized',
        data: blAvgArr.map(function (v) {
          return v != null ? v : null;
        }),
        type: 'line',
        borderColor: BL_LINE_COLOR,
        borderWidth: 2,
        borderDash: [6, 3],
        pointRadius: 0,
        fill: false,
        order: 1,
      });
    }

    var isInteractive = options.interactive !== false;

    var chartOptions = {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: true,
          labels: {
            color: isInteractive ? textColor() : '#000',
            font: { size: isInteractive ? 10 : 9 },
            boxWidth: 12,
            padding: 10,
          },
        },
        tooltip: isInteractive
          ? {
              mode: 'index',
              intersect: false,
              callbacks: {
                label: function (ctx) {
                  var v = ctx.parsed.y;
                  if (v == null) return null;
                  return ctx.dataset.label + ': ' + Math.round(v).toLocaleString() + ' ' + unit;
                },
              },
            }
          : { enabled: false },
      },
      scales: {
        x: {
          ticks: {
            color: isInteractive ? undefined : '#000000',
            font: { size: isInteractive ? 10 : 9 },
            maxRotation: 45,
          },
          grid: { color: isInteractive ? 'rgba(255,255,255,0.13)' : 'rgba(0,0,0,0.1)' },
        },
        y: {
          beginAtZero: true,
          ticks: {
            // Static charts are print/report images drawn on white: pure black, not the theme token (white in dark theme).
            color: isInteractive ? undefined : '#000000',
            font: { size: isInteractive ? 10 : 9 },
          },
          grid: { color: isInteractive ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.1)' },
          title: { display: true, text: unit, font: { size: isInteractive ? 10 : 9 } },
        },
      },
    };

    var chart = new Chart(_ctx2d(canvas), {
      type: 'bar',
      data: { labels: DEFAULT_MONTHS, datasets: datasets },
      options: chartOptions,
    });
    _chartInstances[canvasId] = chart;
    return chart;
  }

  function renderEUIBenchmarkChart(canvasId, data, options) {
    options = options || {};
    var canvas = document.getElementById(canvasId);
    if (!canvas) return null;
    if (_chartInstances[canvasId]) _chartInstances[canvasId].destroy();

    var buildings = data.buildings;
    var labels = buildings.map(function (b) {
      return b.name;
    });
    var isInteractive = options.interactive !== false;

    var bgColors = buildings.map(function (b) {
      return b.eui <= b.cbecs ? 'rgba(34, 197, 94, 0.8)' : 'rgba(239, 68, 68, 0.7)';
    });
    var borderColors = buildings.map(function (b) {
      return b.eui <= b.cbecs ? '#16a34a' : '#ef4444';
    });

    var datasets = [
      {
        label: 'Current Site Energy Use Intensity',
        data: buildings.map(function (b) {
          return b.eui;
        }),
        backgroundColor: bgColors,
        borderColor: borderColors,
        borderWidth: 1,
        borderRadius: 3,
        order: 2,
      },
      {
        label: 'CBECS Median',
        data: buildings.map(function (b) {
          return b.cbecs;
        }),
        type: 'line',
        borderColor: 'transparent',
        borderWidth: 0,
        pointRadius: 0,
        pointBackgroundColor: 'transparent',
        fill: false,
        order: 1,
        pointStyle: 'line',
        hidden: false,
        _isCbecsRef: true,
      },
    ];

    if (options.showBaseline) {
      datasets.unshift({
        label: 'Baseline Site Energy Use Intensity',
        data: buildings.map(function (b) {
          return b.blEui || 0;
        }),
        backgroundColor: 'rgba(168, 85, 247, 0.5)',
        borderColor: '#a855f7',
        borderWidth: 1,
        borderRadius: 3,
        order: 3,
      });
    }

    // Collect unique CBECS values for vertical reference lines
    var uniqueCbecs = [];
    buildings.forEach(function (b) {
      if (b.cbecs > 0 && uniqueCbecs.indexOf(b.cbecs) === -1) uniqueCbecs.push(b.cbecs);
    });

    var cbecsLinePlugin = {
      id: 'cbecsVerticalLine',
      afterDraw: function (chart) {
        var xScale = chart.scales.x;
        var yScale = chart.scales.y;
        if (!xScale || !yScale) return;
        var ctx = chart.ctx;
        uniqueCbecs.forEach(function (val) {
          var xPx = xScale.getPixelForValue(val);
          if (xPx < xScale.left || xPx > xScale.right) return;
          ctx.save();
          ctx.beginPath();
          ctx.setLineDash([6, 4]);
          ctx.moveTo(xPx, yScale.top);
          ctx.lineTo(xPx, yScale.bottom);
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#f59e0b';
          ctx.stroke();
          // Label
          ctx.font = '10px sans-serif';
          ctx.fillStyle = isInteractive ? 'rgba(245,158,11,0.9)' : '#b45309';
          ctx.textAlign = 'center';
          ctx.fillText('CBECS ' + (val % 1 !== 0 ? val.toFixed(1) : Math.round(val)), xPx, yScale.top - 6);
          ctx.restore();
        });
      },
    };

    var maxEui = Math.max.apply(
      null,
      buildings.map(function (b) {
        return Math.max(b.eui || 0, b.blEui || 0, b.cbecs || 0);
      }),
    );
    var euiStep = maxEui > 200 ? 25 : maxEui > 100 ? 10 : maxEui > 50 ? 5 : 1;

    var chart = new Chart(_ctx2d(canvas), {
      type: 'bar',
      data: { labels: labels, datasets: datasets },
      plugins: [cbecsLinePlugin],
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            display: true,
            labels: {
              color: isInteractive ? textColor() : '#000',
              font: { size: isInteractive ? 10 : 9 },
              usePointStyle: true,
              pointStyleWidth: 12,
              // The CBECS Median dataset is invisible (a plugin draws the dashed vertical line),
              // so give its legend entry a dashed amber swatch that matches that line (D39).
              generateLabels: function (ch) {
                var items = Chart.defaults.plugins.legend.labels.generateLabels(ch);
                items.forEach(function (it) {
                  var ds = ch.data.datasets[it.datasetIndex];
                  if (ds && ds._isCbecsRef) {
                    it.strokeStyle = '#f59e0b';
                    it.fillStyle = '#f59e0b';
                    it.lineWidth = 2;
                    it.lineDash = [6, 4];
                    it.pointStyle = 'line';
                  }
                });
                return items;
              },
            },
          },
          tooltip: { enabled: isInteractive },
        },
        scales: {
          x: {
            beginAtZero: true,
            title: {
              display: true,
              text: 'kBtu/ft² per year',
              color: isInteractive ? textColor() : '#000000',
              font: { size: 10 },
            },
            ticks: {
              color: isInteractive ? textColor() : '#000000',
              font: { size: 9 },
              stepSize: euiStep,
            },
            grouped: false,
            grid: {
              display: true,
              color: isInteractive ? 'rgba(200,210,230,0.18)' : 'rgba(0,0,0,0.1)',
            },
          },
          y: {
            ticks: {
              color: isInteractive ? textColor() : '#000',
              font: { size: 10, weight: '600' },
              padding: 4,
            },
            grid: { display: false },
          },
        },
      },
    });

    _chartInstances[canvasId] = chart;
    return chart;
  }

  // renderAnnualTrendChart — multi-year (2015-2025) line chart, one line per series
  // (per-building or portfolio-total). Unlike renderYearOverYearChart (hard-capped at
  // 4 years, monthly x-axis), this chart's x-axis is YEAR and has no year limit.
  // A `null` value in a series' data array renders as a gap (no line segment, no point)
  // rather than a zero — used for years a building didn't exist yet / wasn't tracked.
  var TREND_PALETTE = ['#3b82f6', '#f59e0b', '#22c55e', '#ec4899', '#8b5cf6', '#14b8a6', '#fb923c', '#f43f5e'];

  function renderAnnualTrendChart(canvasId, data, options) {
    options = options || {};
    var canvas = document.getElementById(canvasId);
    if (!canvas) return null;
    if (_chartInstances[canvasId]) _chartInstances[canvasId].destroy();

    var years = data.years || [];
    var series = data.series || [];
    var unit = data.unit || '';
    var isInteractive = options.interactive !== false;

    var datasets = series.map(function (s, i) {
      var color = s.color || TREND_PALETTE[i % TREND_PALETTE.length];
      return {
        label: s.label,
        data: years.map(function (y, yi) {
          var v = s.data[yi];
          return v === undefined ? null : v;
        }),
        borderColor: color,
        backgroundColor: color,
        borderWidth: 2,
        spanGaps: false, // null = gap in the line (building didn't exist that year), never drawn as 0
        pointRadius: 3,
        pointBackgroundColor: color,
        pointHoverRadius: 5,
        fill: false,
        tension: 0.15,
      };
    });

    var chart = new Chart(_ctx2d(canvas), {
      type: 'line',
      data: { labels: years.map(String), datasets: datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            display: true,
            labels: {
              color: isInteractive ? textColor() : '#000',
              font: { size: isInteractive ? 10 : 9 },
              boxWidth: 12,
              padding: 10,
            },
          },
          tooltip: isInteractive
            ? {
                mode: 'index',
                intersect: false,
                callbacks: {
                  label: function (ctx) {
                    var v = ctx.parsed.y;
                    if (v == null) return ctx.dataset.label + ': no data';
                    return ctx.dataset.label + ': ' + Math.round(v).toLocaleString() + (unit ? ' ' + unit : '');
                  },
                },
              }
            : { enabled: false },
        },
        scales: {
          x: {
            ticks: {
              color: isInteractive ? textColor() : '#000000',
              font: { size: isInteractive ? 10 : 9 },
            },
            grid: { color: isInteractive ? 'rgba(255,255,255,0.13)' : 'rgba(0,0,0,0.1)' },
          },
          y: {
            beginAtZero: true,
            ticks: {
              color: isInteractive ? textColor() : '#000000',
              font: { size: isInteractive ? 10 : 9 },
            },
            grid: { color: isInteractive ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.1)' },
            title: {
              display: true,
              text: unit,
              color: isInteractive ? textColor() : '#000000',
              font: { size: isInteractive ? 10 : 9 },
            },
          },
        },
      },
    });

    _chartInstances[canvasId] = chart;
    return chart;
  }

  function renderSavingsChart(canvasId, data, options) {
    options = options || {};
    var canvas = document.getElementById(canvasId);
    if (!canvas) return null;
    if (_chartInstances[canvasId]) _chartInstances[canvasId].destroy();
    var isInteractive = options.interactive !== false;

    var chart = new Chart(_ctx2d(canvas), {
      type: 'bar',
      data: {
        labels: data.months,
        datasets: [
          {
            label: 'Baseline',
            data: data.baseline,
            backgroundColor: 'rgba(168, 85, 247, 0.6)',
            borderColor: '#a855f7',
            borderWidth: 1,
            borderRadius: 3,
            order: 2,
          },
          {
            label: 'Actual',
            data: data.actual,
            backgroundColor: 'rgba(34, 197, 94, 0.7)',
            borderColor: '#16a34a',
            borderWidth: 1,
            borderRadius: 3,
            order: 2,
          },
          {
            label: 'Savings',
            data: data.savings,
            type: 'line',
            borderColor: '#3b82f6',
            borderWidth: 2,
            pointRadius: 3,
            pointBackgroundColor: '#3b82f6',
            fill: false,
            yAxisID: 'y1',
            order: 1,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            labels: {
              color: isInteractive ? textColor() : '#000',
              font: { size: isInteractive ? 10 : 9 },
            },
          },
          tooltip: { enabled: isInteractive },
        },
        scales: {
          x: {
            ticks: {
              color: isInteractive ? textColor() : '#000000',
              font: { size: 9 },
              maxRotation: 45,
            },
            grid: { display: false },
          },
          y: {
            beginAtZero: true,
            position: 'left',
            ticks: {
              color: isInteractive ? textColor() : '#000000',
              font: { size: 9 },
            },
            grid: {
              color: isInteractive ? 'rgba(200,210,230,0.18)' : 'rgba(0,0,0,0.1)',
            },
          },
          y1: {
            beginAtZero: true,
            position: 'right',
            ticks: {
              color: isInteractive ? 'rgba(59,130,246,0.6)' : '#3b82f6',
              font: { size: 9 },
              callback: function (v) {
                return data.unit === '$' ? '$' + v.toLocaleString() : v.toLocaleString();
              },
            },
            grid: { display: false },
          },
        },
      },
    });

    _chartInstances[canvasId] = chart;
    return chart;
  }

  function destroyChart(canvasId) {
    if (_chartInstances[canvasId]) {
      _chartInstances[canvasId].destroy();
      delete _chartInstances[canvasId];
    }
  }

  function destroyAll() {
    Object.keys(_chartInstances).forEach(destroyChart);
  }

  return {
    renderYearOverYearChart: renderYearOverYearChart,
    renderEUIBenchmarkChart: renderEUIBenchmarkChart,
    renderAnnualTrendChart: renderAnnualTrendChart,
    renderSavingsChart: renderSavingsChart,
    destroyChart: destroyChart,
    destroyAll: destroyAll,
    YR_PALETTE: YR_PALETTE,
    BL_LINE_COLOR: BL_LINE_COLOR,
    DEFAULT_MONTHS: DEFAULT_MONTHS,
    textColor: textColor,
  };
})();
