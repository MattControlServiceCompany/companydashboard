/* ── BAS TREND DATA — Phase 1 ──────────────────────────────────────────────
   Storage, CSV parsing, daily summary computation, fault detection,
   health score, and import modal UI.

   Storage keys:
     en_bas_[projId]              — project-level BAS data (buildings/equipment/days)
     en_bas_raw_[bldgKey]_[equip] — raw 7-day interval rows (IndexedDB not used;
                                    stored in localStorage as JSON array, capped at
                                    7-day window)

   Data model mirrors bas-integration-spec-2026-05-16.md §3.
   Algorithms ported from ashrae36-trend-analysis.js.
   ──────────────────────────────────────────────────────────────────────────── */

'use strict';

/* ── CONSTANTS ─────────────────────────────────────────────────────────────── */

var BT_CHUNK_SIZE = 2000; // rows per setTimeout chunk during import

// Fault thresholds
var BT_SHC_THRESHOLD = 10; // % valve open — both valves > this = SHC

// Estimated electric kW wasted per fault hour (one table for every screen).
// 20 kW estimated HVAC load per AHU x share of that load wasted while the fault is active.
var BT_HVAC_KW_PER_AHU = 20;
var BT_FAULT_KW = {
  afterHours: BT_HVAC_KW_PER_AHU * 0.4,
  shc: BT_HVAC_KW_PER_AHU * 0.2,
  economizer: BT_HVAC_KW_PER_AHU * 0.15,
};
var BT_SAT_RANGE_FAIL = 4; // °F — SAT range over 14 days < this = FAIL
var BT_DSP_RANGE_FAIL = 0.1; // "WC — DSP range over 14 days < this = FAIL
var BT_SAT_DEV_THRESHOLD = 5; // °F — |SAT - SATSP| > this = setpoint deviation
var BT_ZONE_DEV_THRESHOLD = 3; // °F — |zone - zonesp| > this
var BT_ECON_LOCKOUT_OAT = 75; // °F — economizer eligible below this
var BT_ECON_DAMPER_MIN = 20; // % — OA damper below this = economizer not active
var BT_ECON_COOL_MIN = 20; // % — cooling valve above this = cooling load
var BT_HUNT_REVERSALS = 6; // reversals/hour — hunting threshold
var BT_HUNT_AMPLITUDE = 10; // % — amplitude threshold for hunting
var BT_RAW_DAYS = 7; // how many days of raw data to retain

// Known sensor fail-safe values to flag for flat-line rule
var BT_FAILSAFE_TEMPS = [0.0, 32.0, -40.0, 212.0];

// Default occupied schedule
var BT_DEFAULT_SCHEDULE = {
  startHour: 6,
  endHour: 18,
  days: [1, 2, 3, 4, 5], // Mon-Fri (0=Sun)
};

/* ── POINT PATTERN VOCABULARY ──────────────────────────────────────────────── */
// Ported from ashrae36-trend-analysis.js POINT_PATTERNS + bas-integration-spec §2.3

var BT_POINT_PATTERNS = {
  oat: [
    'outside air temp',
    'outdoor air temp',
    'oat',
    'oa temp',
    'oa dry bulb',
    'dry bulb',
    'broadcast dry bulb',
    'ambient temp',
    'outdoor temp',
    'outside temp',
    'exterior temp',
    'oa t',
  ],
  oawetbulb: ['wet bulb', 'oa wet bulb', 'outside air wet bulb', 'outdoor wet bulb', 'broadcast wet bulb', 'oa wb'],
  sat: [
    'supply air temp',
    'discharge air temp',
    'sat',
    'dat',
    'discharge temp',
    'supply temp',
    'leaving air temp',
    'ahu sat',
    'ahu dat',
  ],
  satsp: [
    'sat sp',
    'supply air temp sp',
    'sat setpoint',
    'dat setpoint',
    'supply air setpoint',
    'supply temp setpoint',
    'discharge setpoint',
    'supply air temp setpoint',
    'discharge air temp setpoint',
    'supply air temperature setpoint',
    'discharge air temperature setpoint',
  ],
  rat: ['return air temp', 'rat', 'ra temp', 'return temp', 'mixed air return'],
  mat: ['mixed air temp', 'mat', 'ma temp', 'mixing air temp'],
  oadamper: [
    'oa damper',
    'outside air damper',
    'outdoor air damper',
    'economizer damper',
    'oa pos',
    'oa position',
    'oad position',
    'oa %',
  ],
  coolvalve: [
    'cool valve',
    'cooling valve',
    'chw valve',
    'cooling coil valve',
    'chilled water valve',
    'ahu cooling',
    'cool coil',
    'ccv',
    'clg valve',
  ],
  heatvalve: [
    'heat valve',
    'heating valve',
    'hw valve',
    'heating coil valve',
    'hot water valve',
    'ahu heating',
    'preheat valve',
    'hcv',
    'htg valve',
  ],
  fanstatus: [
    'fan status',
    'supply fan status',
    'fan state',
    'sf status',
    'supply fan',
    'fan on',
    'fan run',
    'supply fan run',
    'supply fan enabled',
  ],
  fanspeed: ['fan speed', 'vfd speed', 'fan hz', 'supply fan vfd', 'sf vfd', 'supply vfd', 'fan vfd speed'],
  // Fan phase 6 (2026-10-14): the fan points the fan savings template reads (computations/fan-savings.js).
  // Hi/Lo enable = a two-speed fan; amps = the motor current; the Hi/Lo names are longer than 'supply fan' (fanstatus), so they win.
  fanhienable: [
    'supply fan high enable',
    'supply fan hi enable',
    'fan high enable',
    'fan hi enable',
    'sf high enable',
    'fan high speed',
  ],
  fanloenable: [
    'supply fan low enable',
    'supply fan lo enable',
    'fan low enable',
    'fan lo enable',
    'sf low enable',
    'fan low speed',
  ],
  fanamps: [
    'supply fan amps',
    'supply fan amperage',
    'supply fan vfd amps',
    'fan amps',
    'fan amperage',
    'sf amps',
    'fan current',
  ],
  staticp: ['duct static', 'static pressure', 'duct pressure', 'dsp', 'supply static', 'duct sp', 'static pr'],
  staticpsp: [
    'static pressure setpoint',
    'duct static setpoint',
    'sp setpoint',
    'dsp setpoint',
    'duct pressure setpoint',
  ],
  zonetemp: ['zone temp', 'space temp', 'room temp', 'zn temp', 'zone t', 'space temperature', 'room temperature'],
  zonesp_cool: ['cool sp', 'cooling sp', 'cooling setpoint', 'occupied cool', 'zone cool sp', 'cooling set'],
  zonesp_heat: ['heat sp', 'heating sp', 'heating setpoint', 'occupied heat', 'zone heat sp', 'heating set'],
  occupied: ['occupied', 'occ mode', 'occupancy mode', 'occ status', 'occ'],
  hwstemp: [
    'hws',
    'hot water supply',
    'hw supply',
    'hwst',
    'boiler supply',
    'heating water supply',
    'boiler outlet',
    'heat supply temp',
  ],
  hwrtemp: [
    'hwr',
    'hot water return',
    'hw return',
    'hwrt',
    'boiler return',
    'heating water return',
    'return water temp',
  ],
  kwh: ['kwh', 'kw demand', 'interval kw', 'electric', 'kw', 'energy'],
  co2: ['co2', 'carbon dioxide', 'co2 concentration', 'co2 ppm', 'iaq co2'],
  humidity: ['humidity', 'rh', 'relative humidity', 'rh %'],
  override: ['override', 'manual override', 'hand override', 'forced'],

  // 2026-07-09 (backlog 7687ce58): categories added to close the vocabulary
  // gap identified against real WebCTRL "combined_" exports and the wiki
  // gap-analysis (bas-trend-data-analysis.md). Kept as their own point types
  // rather than folded into an existing one (e.g. econtemp vs oat) because
  // they represent physically distinct sensors that can appear alongside the
  // point they'd otherwise be conflated with in the same export.
  econtemp: ['economizer control temp', 'econ control temp', 'economizer temp', 'econ temp'],
  econsp: [
    'economizer set point',
    'economizer setpoint',
    'econ set point',
    'econ setpoint',
    'economizer lockout setpoint',
  ],
  preheattemp: [
    'preheat air temp',
    'preheat temp',
    'preheat discharge temp',
    'preheat leaving temp',
    'preheat coil temp',
  ],
  reliefexhauststatus: [
    'relief fan status',
    'relief fan enable',
    'relief fan run',
    'exhaust fan status',
    'exhaust fan enable',
    'exhaust fan run',
    'ef status',
    'rf status',
  ],
  clgstage: ['cooling stage', 'clg stage', 'compressor stage', 'dx stage', 'cool stage', 'stage cooling'],
  htgstage: ['heating stage', 'htg stage', 'electric heat stage', 'heat stage', 'aux heat stage', 'stage heating'],
  reheatvalve: ['reheat valve', 'rht valve', 'reheat position', 'reheat coil valve', 'rh valve', 'reheat vlv'],
  zoneairflow: [
    'zone airflow',
    'zone cfm',
    'box airflow',
    'vav airflow',
    'zone air flow',
    'discharge airflow',
    'box cfm',
  ],
  zonedamper: [
    'vav damper',
    'box damper',
    'zone damper',
    'damper position',
    'vav damper position',
    'box damper position',
  ],
  compstatus: ['compressor status', 'comp status', 'compressor run', 'comp run', 'compressor enable', 'dx status'],
  chwstemp: ['chw supply temp', 'chilled water supply temp', 'chws temp', 'chw supply', 'chilled water supply'],
  chwrtemp: ['chw return temp', 'chilled water return temp', 'chwr temp', 'chw return', 'chilled water return'],
  bldgpressure: ['building pressure', 'building static pressure', 'space pressure', 'bldg pressure'],

  // 2026-12-05: the WebCTRL trend-group points that had no name (trend import from the file alone)
  zonecoolreq: ['zone cooling requests', 'zone cool requests', 'cooling requests', 'cool requests'],
  zoneheatreq: ['zone heating requests', 'zone heat requests', 'heating requests', 'heat requests'],
  zonesareq: ['zone supply air requests', 'zone static pressure requests', 'supply air requests'],
};

/* ── POINT TYPE HUMAN LABELS ───────────────────────────────────────────────── */

var BT_POINT_LABELS = {
  oat: 'Outside Air Temperature',
  oawetbulb: 'Outside Air Wet Bulb',
  sat: 'Supply Air Temperature',
  satsp: 'Supply Air Temperature Setpoint',
  rat: 'Return Air Temperature',
  mat: 'Mixed Air Temperature',
  oadamper: 'Outside Air Damper %',
  coolvalve: 'Cooling Valve %',
  heatvalve: 'Heating Valve %',
  fanstatus: 'Fan Status',
  fanspeed: 'Fan Speed / VFD %',
  fanhienable: 'Fan High Speed Enable',
  fanloenable: 'Fan Low Speed Enable',
  fanamps: 'Fan Amps',
  staticp: 'Duct Static Pressure',
  staticpsp: 'Duct Static Setpoint',
  zonetemp: 'Zone Temperature',
  zonesp_cool: 'Cooling Setpoint',
  zonesp_heat: 'Heating Setpoint',
  occupied: 'Occupied Signal',
  hwstemp: 'HW Supply Temperature',
  hwrtemp: 'HW Return Temperature',
  kwh: 'kWh / Power',
  co2: 'CO2 (ppm)',
  humidity: 'Relative Humidity %',
  override: 'Manual Override',

  // 2026-07-09 (backlog 7687ce58) — labels for the vocabulary-gap categories added above
  econtemp: 'Economizer Control Temperature',
  econsp: 'Economizer Setpoint',
  preheattemp: 'Preheat Air Temperature',
  reliefexhauststatus: 'Relief/Exhaust Fan Status',
  clgstage: 'Cooling Stage',
  htgstage: 'Heating Stage',
  reheatvalve: 'Reheat Valve %',
  zoneairflow: 'Zone Airflow (CFM)',
  zonedamper: 'Zone/VAV Damper Position',
  compstatus: 'Compressor Status',
  chwstemp: 'CHW Supply Temperature',
  chwrtemp: 'CHW Return Temperature',
  bldgpressure: 'Building Pressure',
  zonecoolreq: 'Zone Cooling Requests',
  zoneheatreq: 'Zone Heating Requests',
  zonesareq: 'Zone Supply Air Requests',
};

/** Return a human-readable label for a detection key */
function btPointLabel(key) {
  return BT_POINT_LABELS[key] || key || '(not used)';
}

/* ── UTILITY HELPERS ────────────────────────────────────────────────────────── */

/** Normalize a point/column name for matching */
function btNormalize(name) {
  return (name || '')
    .toLowerCase()
    .replace(/[_\-\/\.\#\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\bset point\b/g, 'setpoint') // "Set Point" and "Setpoint" are one word to the matcher
    .trim();
}

/** Round n to d decimal places */
function btRound(n, d) {
  if (n == null || isNaN(n)) return null;
  var f = Math.pow(10, d || 0);
  return Math.round(n * f) / f;
}

/** Plain-words label for the equipment sizes the savings estimates assume (never measured). */
function btAssumeText(kwPerFan, cfm) {
  var parts = [];
  if (kwPerFan) parts.push(btRound(kwPerFan, 1) + ' kW per air handler fan');
  if (cfm) parts.push(cfm.toLocaleString('en-US') + ' CFM per air handler');
  return 'Assumes ' + parts.join(' and ') + ' \u2014 not measured.';
}

/** Estimated kWh wasted by `hrs` hours of fault `key` (0 for faults with no kWh model). */
function btFaultKwh(key, hrs) {
  return (hrs || 0) * (BT_FAULT_KW[key] || 0);
}

/**
 * Months of data covered by a list of 'YYYY-MM-DD' day keys, using each day's real
 * month length (31 days of January = 1.0 month, 28 days of February = 1.0 month).
 */
function btMonthsCovered(dayKeys) {
  var m = 0;
  for (var i = 0; i < dayKeys.length; i++) {
    var y = parseInt(dayKeys[i].slice(0, 4), 10);
    var mo = parseInt(dayKeys[i].slice(5, 7), 10);
    m += 1 / new Date(y, mo, 0).getDate();
  }
  return m;
}

/** Sample interval in hours: median gap between consecutive rows (0.25 h if unusable). */
function btIntervalHours(rows) {
  var gaps = [];
  for (var i = 1; i < rows.length; i++) {
    var g = (rows[i].ts - rows[i - 1].ts) / 3600000;
    if (g > 0) gaps.push(g);
  }
  if (!gaps.length) return 0.25;
  gaps.sort(function (a, b) {
    return a - b;
  });
  var med = gaps[Math.floor(gaps.length / 2)];
  return med <= 2 ? med : 0.25;
}

/** Format date as YYYY-MM-DD */
function btDateKey(ts) {
  var y = ts.getFullYear();
  var m = String(ts.getMonth() + 1).padStart(2, '0');
  var d = String(ts.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}

/** Parse timestamp from a combined "YYYY-MM-DD HH:MM:SS" string or separate date+time */
function btParseTimestamp(dateStr, timeStr) {
  if (!dateStr) return null;
  var s = (dateStr + (timeStr ? ' ' + timeStr : '')).trim();

  // ISO 8601 with an offset (WebCTRL Trend Export: "2016-09-12T16:55:24-04:00", or Z): the offset gives the moment, whatever the zone of this PC.
  var isoOffset = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})$/i);
  if (isoOffset) {
    var offsetText = isoOffset[8].toUpperCase();
    var offsetMinutes = 0;
    if (offsetText !== 'Z') {
      var offsetDigits = offsetText.replace(':', '');
      offsetMinutes = (offsetDigits[0] === '-' ? -1 : 1) * (parseInt(offsetDigits.slice(1, 3), 10) * 60 + parseInt(offsetDigits.slice(3, 5), 10));
    }
    var wallMs = Date.UTC(
      parseInt(isoOffset[1], 10),
      parseInt(isoOffset[2], 10) - 1,
      parseInt(isoOffset[3], 10),
      parseInt(isoOffset[4], 10),
      parseInt(isoOffset[5], 10),
      parseInt(isoOffset[6] || '0', 10),
      isoOffset[7] ? Math.round(parseFloat('0.' + isoOffset[7]) * 1000) : 0,
    );
    return new Date(wallMs - offsetMinutes * 60000);
  }

  // ISO combined: YYYY-MM-DD HH:MM:SS or YYYY-MM-DDTHH:MM:SS
  var iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})(:(\d{2}))?/);
  if (iso) {
    var ts = new Date(
      iso[1],
      parseInt(iso[2]) - 1,
      parseInt(iso[3]),
      parseInt(iso[4]),
      parseInt(iso[5]),
      parseInt(iso[7] || '0'),
    );
    if (!isNaN(ts)) return ts;
  }

  // Just date
  var dateOnly = dateStr.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (dateOnly) {
    var timePart = (timeStr || '00:00:00').trim();
    var ts2 = new Date(
      dateOnly[1] + '-' + dateOnly[2].padStart(2, '0') + '-' + dateOnly[3].padStart(2, '0') + 'T' + timePart,
    );
    if (!isNaN(ts2)) return ts2;
  }

  // M/D/YYYY H:MM[:SS] [AM|PM] [zone], one cell (WebCTRL trend export: "12/13/2025 07:15:00 CST").
  // The zone letters are dropped: the file already holds the building's local clock time.
  // A change-of-value file also writes fractions of a second ("12/19/2025 12:00:00.160 AM CST").
  var mdyt = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?\s*(AM|PM)?(?:\s+[A-Za-z]{2,5})?$/i);
  if (mdyt) {
    var hr = parseInt(mdyt[4], 10);
    if (mdyt[8]) hr = (hr % 12) + (mdyt[8].toUpperCase() === 'PM' ? 12 : 0);
    var ts4 = new Date(
      parseInt(mdyt[3], 10),
      parseInt(mdyt[1], 10) - 1,
      parseInt(mdyt[2], 10),
      hr,
      parseInt(mdyt[5], 10),
      parseInt(mdyt[6] || '0', 10),
      mdyt[7] ? Math.round(parseFloat('0.' + mdyt[7]) * 1000) : 0,
    );
    if (!isNaN(ts4)) return ts4;
  }

  // M/D/YYYY
  var mdy = dateStr.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mdy) {
    var timePart2 = (timeStr || '00:00:00').trim();
    var ts3 = new Date(mdy[3] + '-' + mdy[1].padStart(2, '0') + '-' + mdy[2].padStart(2, '0') + 'T' + timePart2);
    if (!isNaN(ts3)) return ts3;
  }

  return null;
}

/** True if quality string is acceptable */
function btGoodQuality(q) {
  if (!q) return true;
  var l = q.toLowerCase().trim();
  return (
    l === 'good' ||
    l === 'reliable' ||
    l === 'normal' ||
    l === 'ok' ||
    l === 'valid' ||
    l === '1' ||
    l.startsWith('good')
  );
}

/** Determine if a timestamp falls within occupied schedule */
function btIsOccupied(ts, schedule) {
  var sch = schedule || BT_DEFAULT_SCHEDULE;
  var dow = ts.getDay();
  if (sch.days.indexOf(dow) === -1) return false;
  var h = ts.getHours() + ts.getMinutes() / 60;
  return h >= sch.startHour && h < sch.endHour;
}

/** True if a token sitting BETWEEN two matched pattern words is safe to skip
 * over — i.e. it looks like an embedded zone/equipment identifier ("101",
 * "12", "dp") rather than an unrelated descriptive word. Keeps the
 * token-subset matcher below from over-matching on long, unrelated headers. */
function btIsGapToken(tok) {
  if (!tok) return true;
  if (/^\d+[a-z]?$/.test(tok)) return true; // "101", "12", "12a"
  if (tok.length <= 2) return true; // "dp", "sp", "ef"
  return false;
}

/** Score how well a normalized name matches a pattern list.
 * 2026-07-09 (backlog 7687ce58): a column header like "Zone 101 Temp" or
 * "VAV-12 Damper Position" has a zone/equipment number interleaved between
 * the words of the pattern ("zone temp", "vav damper"), which breaks a plain
 * contiguous-substring test. Contiguous substring match is tried first
 * (fast path, also covers all single-word patterns); if that fails, fall
 * back to a token-subset match — the pattern's words must appear in the
 * header IN ORDER, but words in between (skipped tokens) are allowed as
 * long as they look like an embedded identifier rather than unrelated text
 * (see btIsGapToken). The fallback score is discounted slightly vs an exact
 * contiguous match so a real contiguous match always wins a tie. */
function btScoreMatch(norm, patterns) {
  var best = 0;
  var normTokens = norm.split(' ').filter(Boolean);
  for (var i = 0; i < patterns.length; i++) {
    var p = btNormalize(patterns[i]);
    var score = 0;
    if (norm.indexOf(p) !== -1) {
      score = Math.min(1, (p.length / norm.length) * 1.5);
    } else {
      var pTokens = p.split(' ').filter(Boolean);
      if (pTokens.length > 1) {
        var ti = 0;
        var gapOk = true;
        for (var k = 0; k < normTokens.length && ti < pTokens.length; k++) {
          if (normTokens[k] === pTokens[ti]) {
            ti++;
          } else if (ti > 0) {
            // Already matched at least one pattern token — anything we skip
            // from here on must look like an embedded identifier.
            if (!btIsGapToken(normTokens[k])) {
              gapOk = false;
              break;
            }
          }
        }
        if (gapOk && ti === pTokens.length) {
          var matchedLen = pTokens.join(' ').length;
          score = Math.min(1, (matchedLen / norm.length) * 1.5) * 0.92;
        }
      }
    }
    if (score > best) best = score;
  }
  return best;
}

/** Map a column header to a point type key, or null */
/** True if a column header names a time/timestamp column (e.g. "Date/Time",
 * "Timestamp", "Excel Time"). Used so secondary/serial time columns are
 * recognized as timestamps and excluded from data, instead of showing as
 * "(not used)". btNormalize lowercases and turns "/" into a space. */
function btIsTimestampHeader(norm) {
  if (!norm) return false;
  if (norm === 'time' || norm === 'date') return true;
  return /(^|\s)(date\s?time|timestamp|excel\s?time|excel\s?date|serial\s?time)(\s|$)/.test(norm);
}

function btDetectPointType(colHeader) {
  var norm = btNormalize(colHeader);
  if (btIsTimestampHeader(norm)) return 'timestamp';
  var bestKey = null;
  var bestScore = 0.1; // minimum score threshold
  for (var key in BT_POINT_PATTERNS) {
    if (!BT_POINT_PATTERNS.hasOwnProperty(key)) continue;
    var score = btScoreMatch(norm, BT_POINT_PATTERNS[key]);
    if (score > bestScore) {
      bestScore = score;
      bestKey = key;
    }
  }
  return bestKey;
}

/* ── CSV PARSER ─────────────────────────────────────────────────────────────── */

/**
 * Detect which of three CSV formats the file uses:
 *   'webctrl_multi'  — header block starting with "Site:"
 *   'webctrl_single' — header block starting with "Point Name:"
 *   'generic'        — first line is column headers with a parseable date in row 2
 */
function btDetectFormat(lines) {
  if (!lines || !lines.length) return 'generic';
  if (btIsPulseForgeHeader(lines[0])) return 'pulseforge';
  var first = (lines[0] || '').trim().toLowerCase();
  if (first.startsWith('site:')) return 'webctrl_multi';
  if (first.startsWith('point name:')) return 'webctrl_single';
  // WebCTRL trend export: line 1 is ONE cell holding the point path, line 2 is the header row (Date, Excel Time, Value).
  var firstCells = csvParseLine(lines[0] || '', ',', { trim: true }).filter(function (c) {
    return c !== '';
  });
  if (firstCells.length === 1 && lines.length > 1) {
    var secondFirst = (csvParseLine(lines[1] || '', ',', { trim: true })[0] || '').toLowerCase();
    if (btIsTimestampHeader(btNormalize(secondFirst))) return 'webctrl_path';
  }
  return 'generic';
}

/**
 * Parse the header metadata block (WebCTRL formats).
 * Returns { siteName, exportedAt, startDate, endDate, intervalMinutes }
 */
function btParseHeaderBlock(lines, format) {
  var meta = { siteName: '', exportedAt: null, startDate: null, endDate: null, intervalMinutes: 15 };
  if (format === 'generic') return meta;

  for (var i = 0; i < Math.min(lines.length, 10); i++) {
    var l = lines[i].trim();
    if (/^site:/i.test(l)) meta.siteName = l.replace(/^site:\s*/i, '');
    if (/^exported:/i.test(l)) meta.exportedAt = l.replace(/^exported:\s*/i, '');
    if (/^period:/i.test(l)) {
      var m = l.match(/(\d{4}-\d{2}-\d{2})[^\d]+(\d{4}-\d{2}-\d{2})/);
      if (m) {
        meta.startDate = m[1];
        meta.endDate = m[2];
      }
    }
    if (/^interval:/i.test(l)) {
      var nm = l.match(/(\d+)\s*min/i);
      if (nm) meta.intervalMinutes = parseInt(nm[1]);
    }
    if (/^point name:/i.test(l)) meta.pointName = l.replace(/^point name:\s*/i, '');
  }
  return meta;
}

/**
 * Parse a WebCTRL multi-point CSV.
 * Returns { meta, columns[], rows[] }
 * Each row: { ts: Date, values: {colIndex: numericValue} }
 */
function btParseWebCTRLMulti(text) {
  var lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  var format = 'webctrl_multi';
  var meta = btParseHeaderBlock(lines, format);

  // Find the column header row (first row that starts with "Date/Time" or similar)
  var headerRowIdx = -1;
  for (var i = 0; i < Math.min(lines.length, 15); i++) {
    var l = lines[i].trim().toLowerCase();
    if (l.startsWith('date/time') || l.startsWith('date,') || l.startsWith('timestamp')) {
      headerRowIdx = i;
      break;
    }
  }
  if (headerRowIdx === -1) {
    // Fall back: find first non-empty non-header line
    for (var i2 = 0; i2 < lines.length; i2++) {
      if (lines[i2].trim() && !lines[i2].trim().startsWith('#')) {
        headerRowIdx = i2;
        break;
      }
    }
  }

  var rawHeaders = csvParseLine(lines[headerRowIdx] || '', ',', { trim: true });
  var columns = rawHeaders.map(function (h, idx) {
    return {
      index: idx,
      raw: h,
      detected: idx === 0 ? 'timestamp' : btDetectPointType(h),
    };
  });

  var rows = [];
  for (var i3 = headerRowIdx + 1; i3 < lines.length; i3++) {
    var line = lines[i3].trim();
    if (!line) continue;
    var vals = csvParseLine(line, ',', { trim: true });
    var tsStr = vals[0] || '';
    var ts = btParseTimestamp(tsStr);
    if (!ts) continue;

    var values = {};
    for (var j = 1; j < columns.length; j++) {
      var v = parseFloat(vals[j]);
      if (!isNaN(v)) values[j] = v;
    }
    rows.push({ ts: ts, values: values });
  }

  return { meta: meta, columns: columns, rows: rows };
}

/**
 * Parse a WebCTRL single-point CSV.
 * Returns { meta, columns[], rows[] } — columns[1] is the value column.
 */
function btParseWebCTRLSingle(text) {
  var lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  var meta = btParseHeaderBlock(lines, 'webctrl_single');

  // Find data rows: look for "Date/Time,Value" header
  var headerRowIdx = -1;
  for (var i = 0; i < Math.min(lines.length, 15); i++) {
    var l = lines[i].trim().toLowerCase();
    if (l.startsWith('date/time') || l.startsWith('date,time')) {
      headerRowIdx = i;
      break;
    }
  }
  if (headerRowIdx === -1) headerRowIdx = 5; // fallback

  var rawHeaders = csvParseLine(lines[headerRowIdx] || 'Date/Time,Value', ',', { trim: true });
  var pointLabel = meta.pointName || rawHeaders[1] || 'Value';
  var columns = [
    { index: 0, raw: rawHeaders[0], detected: 'timestamp' },
    { index: 1, raw: pointLabel, detected: btDetectPointType(pointLabel) },
  ];

  var rows = [];
  for (var i2 = headerRowIdx + 1; i2 < lines.length; i2++) {
    var line = lines[i2].trim();
    if (!line) continue;
    var vals = csvParseLine(line, ',', { trim: true });
    // Check for quality column
    if (vals.length >= 3) {
      var q = vals[2];
      if (!btGoodQuality(q)) continue;
    }
    var ts = btParseTimestamp(vals[0]);
    if (!ts) continue;
    var v = parseFloat(vals[1]);
    if (isNaN(v)) continue;
    rows.push({ ts: ts, values: { 1: v } });
  }

  return { meta: meta, columns: columns, rows: rows };
}

/**
 * Parse a generic wide CSV (first row = headers, first col = timestamp).
 */
function btParseGeneric(text, headerLine) {
  var lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  var hdr = headerLine || 0; // the header row index when lines sit above it (WebCTRL trend export)
  var rawHeaders = csvParseLine(lines[hdr] || '', ',', { trim: true });
  var columns = rawHeaders.map(function (h, idx) {
    return {
      index: idx,
      raw: h,
      detected: idx === 0 ? 'timestamp' : btDetectPointType(h),
    };
  });

  var rows = [];
  for (var i = hdr + 1; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;
    var vals = csvParseLine(line, ',', { trim: true });
    var ts = btParseTimestamp(vals[0]);
    if (!ts) continue;
    var values = {};
    for (var j = 1; j < columns.length; j++) {
      var v = parseFloat(vals[j]);
      if (!isNaN(v)) values[j] = v;
    }
    rows.push({ ts: ts, values: values });
  }

  return { meta: {}, columns: columns, rows: rows };
}

/** Split a point or equipment path ("Site / Building / Floor / Unit / Point") into its parts. */
function btSplitTrendPath(pathText) {
  var t = (pathText || '').trim();
  var parts = /\s\/\s/.test(t) ? t.split(/\s+\/\s+/) : t.split('/');
  return parts
    .map(function (x) {
      return x.trim();
    })
    .filter(Boolean);
}

/**
 * Parse a WebCTRL trend export whose line 1 is the path (Date, Excel Time, Value on line 2).
 * Two shapes, both with the path in meta.path:
 *   one point  : the header has a "Value" column. The point name is the last part of the path (meta.pointName).
 *   many points: the header names each point (the merged file btMergeTrendFiles writes). Line 1 is then the unit path.
 * A data column with no number in any row (the empty "Notes" column) is flagged col.empty and left out of the preview.
 */
function btParseWebCTRLPath(text) {
  var lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  var pathText = csvParseLine(lines[0] || '', ',', { trim: true })[0] || '';
  var res = btParseGeneric(text, 1);
  res.meta = { path: pathText };
  var valueCols = res.columns.filter(function (c) {
    return /^value$/i.test(c.raw);
  });
  if (valueCols.length === 1) {
    var segs = btSplitTrendPath(pathText);
    var pointName = segs[segs.length - 1] || 'Value';
    res.meta.pointName = pointName;
    res.meta.valueIndex = valueCols[0].index;
    valueCols[0].raw = pointName;
    valueCols[0].detected = btDetectPointType(pointName);
  }
  res.columns.forEach(function (c) {
    if (c.index === 0 || c.detected === 'timestamp') return;
    var has = false;
    for (var r = 0; r < res.rows.length && !has; r++) if (res.rows[r].values[c.index] !== undefined) has = true;
    if (!has) c.empty = true;
  });
  return res;
}

/**
 * Auto-detect format and parse CSV text.
 * Returns { meta, columns[], rows[], format }
 */
function btParseCSV(text) {
  if (btIsPulseForgeHeader(text.slice(0, 2000).split(/\r?\n/)[0])) return btParsePulseForge(text); // PulseForge wide file: graph series, no rows
  var lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  var fmt = btDetectFormat(lines);
  var result;
  if (fmt === 'webctrl_multi') {
    result = btParseWebCTRLMulti(text);
  } else if (fmt === 'webctrl_single') {
    result = btParseWebCTRLSingle(text);
  } else if (fmt === 'webctrl_path') {
    result = btParseWebCTRLPath(text);
  } else {
    result = btParseGeneric(text);
  }
  result.format = fmt;
  return result;
}

/* ── TREND FILE IDENTITY, ZIP AND MERGE (backlog 7687ce58: the import works from the file alone) ───────────────── */

/**
 * Merge the one-point files of ONE WebCTRL trend group into one wide CSV text (the shape btParseWebCTRLPath reads
 * as "many points"): line 1 = the unit path, line 2 = Date + one column per point, then one row per time stamp.
 * texts: array of one-point CSV texts. A text that is not a one-point trend file is skipped (counted in skipped).
 * When the files hold more than one unit path, the unit with the most points is merged and the others are named in
 * otherUnits. Returns null when no text is a one-point trend file.
 */
function btMergeTrendFiles(texts) {
  var groups = {};
  var order = [];
  var skipped = 0;
  texts.forEach(function (t) {
    var p;
    try {
      p = btParseCSV(t);
    } catch (e) {
      skipped++;
      return;
    }
    if (p.format !== 'webctrl_path' || !p.meta.pointName) {
      skipped++;
      return;
    }
    var unit = btSplitTrendPath(p.meta.path).slice(0, -1).join(' / ');
    if (!groups[unit]) {
      groups[unit] = [];
      order.push(unit);
    }
    groups[unit].push(p);
  });
  if (!order.length) return null;
  var result = btTrendUnitsResult(
    order.map(function (unit) {
      return { unitPath: unit, series: groups[unit].map(btTrendFileSeries) };
    }),
  );
  result.skipped = skipped;
  return result;
}

/**
 * The result of a trend zip from its units (the one shape of btMergeTrendFiles and of the Trend Export reader):
 * the unit with the most points (the first one on a tie) gives the wide text, the others are named in otherUnits.
 * units: [{ unitPath, series: [{ name, header, t, y, bad }] }] in file order. The wide text is built for that one unit only.
 */
function btTrendUnitsResult(units) {
  var ordered = units.slice().sort(function (a, b) {
    return b.series.length - a.series.length;
  });
  var top = ordered[0];
  var byTime = {};
  top.series.forEach(function (one, fi) {
    for (var i = 0; i < one.t.length; i++) {
      var k = one.t[i];
      if (!byTime[k]) byTime[k] = {};
      byTime[k][fi] = one.y[i];
    }
  });
  var lines = [csvCell(top.unitPath, ',')];
  lines.push(
    ['Date']
      .concat(
        top.series.map(function (one) {
          return one.name;
        }),
      )
      .map(function (c) {
        return csvCell(c, ',');
      })
      .join(','),
  );
  Object.keys(byTime)
    .map(Number)
    .sort(function (a, b) {
      return a - b;
    })
    .forEach(function (k) {
      var d = new Date(k);
      var hms = [d.getHours(), d.getMinutes(), d.getSeconds()]
        .map(function (n) {
          return String(n).padStart(2, '0');
        })
        .join(':');
      var cells = [btDateKey(d) + ' ' + hms];
      top.series.forEach(function (one, fi) {
        var v = byTime[k][fi];
        cells.push(v === undefined ? '' : String(v));
      });
      lines.push(cells.join(','));
    });
  return {
    text: lines.join('\n'),
    unitPath: top.unitPath,
    pointCount: top.series.length,
    otherUnits: ordered.slice(1).map(function (u) {
      return u.unitPath;
    }),
    skipped: 0,
    series: top.series, // the same points as samples for the Trend Graph (btZipSeriesToPf)
    units: ordered.map(function (u) {
      return { unitPath: u.unitPath, pointCount: u.series.length, series: u.series }; // EVERY unit path of the zip (the trend zip loader stores each matched unit)
    }),
  };
}

/** One parsed one-point trend file as graph samples: { name, header, t (epoch ms), y, bad }. bad = rows that hold no number. */
function btTrendFileSeries(parsedPoint) {
  var t = [];
  var y = [];
  var bad = 0;
  parsedPoint.rows.forEach(function (r) {
    var v = r.values[parsedPoint.meta.valueIndex];
    if (v === undefined) {
      bad++;
      return;
    }
    t.push(r.ts.getTime());
    y.push(v);
  });
  var sorted = btGraphSortPair(t, y);
  return { name: parsedPoint.meta.pointName, header: parsedPoint.meta.pointName, t: sorted.t, y: sorted.y, bad: bad };
}

var BT_MAX_IMPORT_TEXT = 52428800; // 50 MB: the most text btImportCSV parses for the daily summary
var BT_ZIP_PREVIEW_LINES = 200; // a zip over the cap shows this many lines in the preview

/** An error for a zip that is no trend zip, or holds no sample: the loaders note it and go on with the next zip (notRead = the sources with no sample). */
function btZipNotUsable(message, notRead) {
  var err = new Error(message);
  err.notUsable = true;
  if (notRead) err.notRead = notRead;
  return err;
}

/** Over the cap: no daily summary (it parses the whole text), the Trend Graph takes the points one by one (result.series). */
function btCapTrendText(result) {
  if (result.text.length > BT_MAX_IMPORT_TEXT) {
    result.overCap = true;
    result.text = result.text.split('\n', BT_ZIP_PREVIEW_LINES).join('\n');
  }
  return result;
}

/**
 * Read a WebCTRL trend zip into ONE CSV text. Two kinds, both give the same result shape:
 *  - a Trend Export (the zip holds INDEX.json): btReadTrendExport.
 *  - a Cx graph export (one CSV per point, plus a combined/ folder): the one-point files are merged (btMergeTrendFiles) because only they
 *    carry the full path; the combined file is used only when no one-point file is there.
 * Returns a Promise of { text, unitPath, pointCount, otherUnits, skipped, series, units, overCap, notRead (Trend Export only) }.
 * overCap: the merged text is over BT_MAX_IMPORT_TEXT; text is then only a preview and the import is graph samples only.
 * The zip reader is JSZip, loaded on demand by chLoadLib (lib/lazy-libs.js), the same as the report download code.
 */
function btReadTrendZip(arrayBuffer) {
  var loader = typeof chLoadLib === 'function' ? chLoadLib('jszip') : Promise.resolve(window.JSZip);
  return loader
    .then(function (JSZipLib) {
      return JSZipLib.loadAsync(arrayBuffer);
    })
    .then(function (zip) {
      var indexFiles = btZipTextFiles(zip, /(^|\/)INDEX\.json$/i);
      if (!indexFiles.length) return btReadCxGraphZip(zip);
      return indexFiles[0].async('string').then(function (indexText) {
        var indexEntries = btParseTrendIndex(indexText);
        return indexEntries ? btReadTrendExport(zip, indexEntries) : btReadCxGraphZip(zip);
      });
    });
}

/** The files of the zip whose name fits the pattern (a Mac copy folder left out). */
function btZipTextFiles(zip, pattern) {
  return zip.file(pattern).filter(function (e) {
    return !/(^|\/)__MACOSX\//.test(e.name);
  });
}

function btReadCxGraphZip(zip) {
  var entries = btZipTextFiles(zip, /\.csv$/i);
  var singles = entries.filter(function (e) {
    return !/(^|\/)combined\//i.test(e.name);
  });
  var combined = entries.filter(function (e) {
    return /(^|\/)combined\//i.test(e.name);
  });
  return Promise.all(
    singles.map(function (e) {
      return e.async('string');
    }),
  ).then(function (texts) {
    var merged = btMergeTrendFiles(texts);
    if (merged) return btCapTrendText(merged);
    var rest = combined.length ? combined : singles;
    if (!rest.length) throw btZipNotUsable('The zip file holds no CSV file.');
    return rest[0].async('string').then(function (t) {
      return { text: t, unitPath: '', pointCount: 0, otherUnits: [], skipped: 0 };
    });
  });
}

/* ── TREND EXPORT (WebCTRL "Trend Export" add-on: one zip for a whole building, INDEX.json + TrendData_<sourceId>.csv) ── */

/** The indexEntries of an INDEX.json text, or null when the text is no Trend Export index. */
function btParseTrendIndex(text) {
  try {
    var index = JSON.parse(String(text).replace(/^\uFEFF/, ''));
    return index && Array.isArray(index.indexEntries) ? index.indexEntries : null;
  } catch (e) {
    return null;
  }
}

/**
 * Add the rows of one Trend Export CSV text to sample lists. A row is "sampleTime,sampleValue" (or "sourceId,sampleTime,sampleValue" when
 * withSourceId). The header row is optional: a first row whose time cannot be read is the header. A later row with a time that cannot be read
 * counts in bad, like a value that is no number (the same rule as btParseGeneric, parseFloat). sampleOf(sourceId) gives { t, y, bad }.
 */
function btReadTrendExportRows(text, withSourceId, sampleOf) {
  var lines = text.split('\n');
  var first = true;
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;
    var cells = line.indexOf('"') >= 0 ? csvParseLine(line, ',', { trim: true }) : line.split(',');
    var offset = withSourceId ? 1 : 0;
    var sample = sampleOf(withSourceId ? String(cells[0]).trim().toLowerCase() : '');
    var ts = btParseTimestamp(String(cells[offset]).trim());
    var isHeader = first && !ts;
    first = false;
    if (isHeader) continue;
    if (!ts) {
      sample.bad++;
      continue;
    }
    var v = parseFloat(cells[offset + 1]);
    if (isNaN(v)) {
      sample.bad++;
      continue;
    }
    sample.t.push(ts.getTime());
    sample.y.push(v);
  }
}

var _btYieldAt = 0;
/** A Promise that lets the browser draw when more than 30 ms went by since the last time (a big zip must not freeze the page). */
function btYieldToBrowser() {
  var now = Date.now();
  if (now - _btYieldAt < 30 || typeof setTimeout !== 'function') return Promise.resolve();
  return new Promise(function (resolve) {
    setTimeout(function () {
      _btYieldAt = Date.now();
      resolve();
    }, 0);
  });
}

/**
 * Read a Trend Export zip. indexEntries: [{ sourceId, displayPath, displayName, error }] of INDEX.json.
 * Each source has its file TrendData_<sourceId>.csv (letter case ignored); a source with no file of its own is looked up in a combined CSV
 * (sourceId,sampleTime,sampleValue), when the zip holds one. The unit path is displayPath without its last part, in the text form of btMergeTrendFiles.
 * A source that gives no sample is named in notRead [{ path, reason }]: a missing file, an empty file, an error text of the export.
 * Only the unit with the most points gets a wide text (btTrendUnitsResult).
 */
function btReadTrendExport(zip, indexEntries) {
  var fileOfSource = {};
  var combinedFiles = [];
  btZipTextFiles(zip, /\.csv$/i).forEach(function (e) {
    var named = e.name.split('/').pop().match(/^TrendData_(.+)\.csv$/i);
    if (named) fileOfSource[named[1].toLowerCase()] = e;
    else combinedFiles.push(e);
  });
  var notRead = [];
  var unitByPath = {};
  var unitList = [];
  var combinedSamples = null; // sourceId -> { t, y, bad }, read once and only when a source has no file of its own
  function combinedOf() {
    if (combinedSamples) return Promise.resolve(combinedSamples);
    combinedSamples = {};
    var sampleOf = function (sourceId) {
      return combinedSamples[sourceId] || (combinedSamples[sourceId] = { t: [], y: [], bad: 0 });
    };
    return Promise.all(
      combinedFiles.map(function (e) {
        return e.async('string');
      }),
    ).then(function (texts) {
      texts.forEach(function (text) {
        btReadTrendExportRows(text, true, sampleOf);
      });
      return combinedSamples;
    });
  }
  function addSeries(entry, parts, sample) {
    var path = entry.displayPath || entry.sourceId;
    if (!sample.t.length) {
      notRead.push({ path: path, reason: sample.bad ? 'No row holds a number (' + sample.bad + ' rows).' : 'The file holds no row.' });
      return;
    }
    var unitPath = parts.slice(0, -1).join(' / ');
    var name = String(entry.displayName || '').trim() || parts[parts.length - 1] || String(entry.sourceId);
    var sorted = btGraphSortPair(sample.t, sample.y);
    if (!unitByPath[unitPath]) {
      unitByPath[unitPath] = { unitPath: unitPath, series: [] };
      unitList.push(unitByPath[unitPath]);
    }
    unitByPath[unitPath].series.push({ name: name, header: name, t: sorted.t, y: sorted.y, bad: sample.bad });
  }
  var chain = Promise.resolve();
  indexEntries.forEach(function (entry) {
    chain = chain.then(function () {
      var path = entry.displayPath || String(entry.sourceId);
      var parts = btSplitTrendPath(entry.displayPath);
      var sourceKey = String(entry.sourceId).toLowerCase();
      if (entry.error) {
        notRead.push({ path: path, reason: 'The export reports an error: ' + entry.error });
        return;
      }
      var file = fileOfSource[sourceKey];
      if (file) {
        return file.async('string').then(function (text) {
          if (!text.trim()) {
            notRead.push({ path: path, reason: 'The file is empty: the source has no sample.' });
            return;
          }
          var sample = { t: [], y: [], bad: 0 };
          btReadTrendExportRows(text, false, function () {
            return sample;
          });
          addSeries(entry, parts, sample);
          return btYieldToBrowser();
        });
      }
      if (!combinedFiles.length) {
        notRead.push({ path: path, reason: 'The zip holds no file TrendData_' + entry.sourceId + '.csv.' });
        return;
      }
      return combinedOf().then(function (bySource) {
        if (bySource[sourceKey]) addSeries(entry, parts, bySource[sourceKey]);
        else notRead.push({ path: path, reason: 'The zip holds no file for this source and the combined file holds no sample of it.' });
      });
    });
  });
  return chain.then(function () {
    if (!unitList.length) {
      throw btZipNotUsable('The trend export holds no sample (' + notRead.length + ' of ' + indexEntries.length + ' sources not read).', notRead);
    }
    var result = btTrendUnitsResult(unitList);
    result.notRead = notRead;
    return btCapTrendText(result);
  });
}

/** File name without extension, "(1)" copies, and the words WebCTRL adds (combined, Summary, CSV, dates, times). */
function btCleanFileStem(fileName) {
  var s = (fileName || '')
    .replace(/\.[A-Za-z0-9]{2,4}$/, '')
    .replace(/\(\d+\)/g, ' ')
    .replace(/summary\s*csv|combined|csv/gi, ' ')
    .replace(/\d{1,4}[_\-.:]\d{1,2}[_\-.:]\d{1,4}/g, ' ')
    .replace(/\b(?:am|pm|cst|cdt|est|edt|mst|mdt|pst|pdt|utc|gmt)\b/gi, ' ')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–]+|[\s\-–]+$/g, '');
  return /[A-Za-z]{3}/.test(s) ? s : '';
}

/** Equipment name as one comparable string: words, with the long WebCTRL names reduced to the tag words. */
function btEquipWords(name) {
  return ' ' + btNormalize(name).replace(/air handling unit/g, 'ahu').replace(/rooftop unit/g, 'rtu') + ' ';
}

/** The matching building id for a name, from a list of { id, name }. Exact first, then one name inside the other. */
function btMatchBuildingName(name, buildings) {
  var target = btNormalize(name);
  if (!target) return null;
  var list = (buildings || []).filter(function (b) {
    return b && b.id && b.id !== '_manual';
  });
  for (var i = 0; i < list.length; i++) {
    if (btNormalize(list[i].name || '') === target) return list[i].id;
  }
  for (var j = 0; j < list.length; j++) {
    var label = btNormalize(list[j].name || '');
    if (label && (label.indexOf(target) !== -1 || target.indexOf(label) !== -1)) return list[j].id;
  }
  return null;
}

/** True when two building names are the same building (the btMatchBuildingName rules: same words, or one name inside the other). */
function btBuildingNamesMatch(nameA, nameB) {
  return btMatchBuildingName(nameA, [{ id: 'x', name: nameB }]) !== null;
}

/** The building a WebCTRL path names: "Site / Building / ..." (the Equipment Matrix reads it the same way). '' when the path has fewer than 3 parts. */
function btPathBuildingName(equipParts) {
  return equipParts.length >= 3 ? equipParts[1] : '';
}

/** The deepest path part that names a piece of equipment (the Equipment Matrix classifier), else the part above the point. */
function btPathEquipPart(equipParts) {
  for (var i = equipParts.length - 1; i >= 0; i--) {
    var cat =
      (typeof emParseEquipBaseName === 'function' && emParseEquipBaseName(equipParts[i])) ||
      (typeof emClassifyEquipType === 'function' && emClassifyEquipType(equipParts[i]));
    if (cat && cat !== 'other') return equipParts[i];
  }
  return equipParts.length ? equipParts[equipParts.length - 1] : '';
}

/**
 * The ONE place that decides building and equipment from a trend file (no typing needed).
 *   parsed   : btParseCSV result
 *   fileName : the file (or zip) name, the last fallback
 *   ctx      : { buildings: [{id,name}] project buildings, matrixRows: Equipment Matrix rows ({building, equipName}), inBuildingNames: optional [name], rowInBuilding: optional function }
 * Order for equipment: (1) an Equipment Matrix row whose name is a part of the file's path AND whose building is the building the path
 * names (btPathBuildingName; ctx.inBuildingNames names the building, ctx.rowInBuilding(rowBuilding) decides it when given). A tag in another building is never a match.
 * A path with no building part (fewer than 3 parts) matches a row by its name alone, only when exactly one building|name row fits
 * (out.ambiguous = true when several fit: no match). (2) the part of the path
 * the Equipment Matrix classifier calls equipment, (3) the common column-name prefix, (4) the file name, (5) 'TREND'.
 * Order for building: the matrix row's building, then a path part that matches a project building, then the path part
 * after the site name, then the "Site:" header, then the project's only building.
 * Returns { buildingId, buildingName, equipName, equipSource, buildingSource, otherPrefixes, pathNamesBuilding }.
 * pathNamesBuilding: true when the equipment came from a matrix row AND the path names that row's building (several projects may hold the same unit name).
 * buildingId is null when the name matches no project building (the caller adds the name as a new building).
 */
function btDeriveTrendIdentity(parsed, fileName, ctx) {
  var buildings = (ctx && ctx.buildings) || [];
  var matrixRows = (ctx && ctx.matrixRows) || [];
  var meta = (parsed && parsed.meta) || {};
  var out = {
    buildingId: null,
    buildingName: '',
    equipName: '',
    equipSource: '',
    buildingSource: '',
    otherPrefixes: [],
    pathNamesBuilding: false,
    ambiguous: false,
  };
  var parts = btSplitTrendPath(meta.path);
  var equipParts = meta.pointName ? parts.slice(0, -1) : parts;
  var pathBuilding = btPathBuildingName(equipParts);
  var inBuildingNames = (ctx && ctx.inBuildingNames) || (pathBuilding ? [pathBuilding] : []);

  // 1. Equipment Matrix row named in the path, in the building the path names
  if (equipParts.length) {
    var best = null;
    var bestScore = 0;
    var fitKeys = {};
    matrixRows.forEach(function (row) {
      if (!row || !row.equipName) return;
      var rw = btEquipWords(row.equipName);
      for (var i = 0; i < equipParts.length; i++) {
        var pw = btEquipWords(equipParts[i]);
        var score = 0;
        if (rw === pw) score = 3;
        else if (pw.indexOf(rw) !== -1 || rw.indexOf(pw) !== -1) score = 1;
        if (!score) continue;
        var buildingInPath =
          !!row.building &&
          (ctx && ctx.rowInBuilding
            ? ctx.rowInBuilding(row.building)
            : inBuildingNames.some(function (n) {
                return btBuildingNamesMatch(n, row.building);
              }));
        if (buildingInPath) score += 2;
        if (inBuildingNames.length && !buildingInPath) continue; // the path names a building: a row of another building is never a match
        if (score >= 3) fitKeys[(row.building || '') + '|' + row.equipName] = true;
        if (score >= 3 && (score > bestScore || (score === bestScore && i > best.partIdx))) {
          best = { row: row, partIdx: i, buildingInPath: buildingInPath };
          bestScore = score;
        }
      }
    });
    if (best && !inBuildingNames.length && Object.keys(fitKeys).length > 1) {
      out.ambiguous = true; // no building in the path and the name is in several buildings: no guess
      best = null;
    }
    if (best) {
      out.equipName = best.row.equipName;
      out.equipSource = 'matrix';
      out.pathNamesBuilding = best.buildingInPath; // the path itself names the matrix row's building (the strong match)
      if (best.row.building) {
        out.buildingName = best.row.building;
        out.buildingId = btMatchBuildingName(best.row.building, buildings);
        out.buildingSource = 'matrix';
      }
    }
  }

  // 2. Building and equipment from the path itself
  if (!out.buildingSource && parts.length) {
    for (var p = 0; p < equipParts.length && !out.buildingId; p++) {
      var hit = btMatchBuildingName(equipParts[p], buildings);
      if (hit) {
        out.buildingId = hit;
        out.buildingName = equipParts[p];
        out.buildingSource = 'path';
      }
    }
    if (!out.buildingSource && pathBuilding) {
      out.buildingName = pathBuilding;
      out.buildingSource = 'path';
    }
  }
  if (!out.equipSource && equipParts.length) {
    out.equipName = btPathEquipPart(equipParts);
    out.equipSource = 'path';
  }

  // 3. No path: the "Site:" header, the column-name prefix
  if (!out.buildingSource && meta.siteName) {
    out.buildingName = meta.siteName;
    out.buildingId = btMatchBuildingName(meta.siteName, buildings);
    out.buildingSource = 'site';
  }
  if (!out.equipSource) {
    var derived = btDeriveEquipTag((parsed && parsed.columns) || []);
    if (derived.tag) {
      out.equipName = derived.tag;
      out.equipSource = 'columns';
      out.otherPrefixes = derived.otherPrefixes;
    }
  }
  // 4. File name, then a fixed name
  if (!out.equipSource) {
    var stem = btCleanFileStem(fileName);
    out.equipName = stem || 'TREND';
    out.equipSource = stem ? 'file' : 'default';
  }
  // The project's only building is the building
  if (!out.buildingId && buildings.length === 1 && buildings[0].id && buildings[0].id !== '_manual') {
    out.buildingId = buildings[0].id;
    out.buildingName = buildings[0].name || buildings[0].id;
    out.buildingSource = out.buildingSource || 'project';
  }
  return out;
}

/* ── COLUMN MAPPING OVERRIDE ────────────────────────────────────────────────── */
// User can override auto-detected column types before import.
// btApplyOverrides(columns, overrides) returns a new columns array with user types applied.

function btApplyOverrides(columns, overrides) {
  if (!overrides) return columns;
  return columns.map(function (col) {
    var ovr = overrides[col.index];
    return ovr ? Object.assign({}, col, { detected: ovr }) : col;
  });
}

/**
 * Build a map from pointType -> array of column indices for easy row lookups.
 * A column with detected === 'timestamp' is excluded.
 */
function btBuildPointMap(columns) {
  var map = {};
  for (var i = 0; i < columns.length; i++) {
    var col = columns[i];
    if (!col.detected || col.detected === 'timestamp') continue;
    if (!map[col.detected]) map[col.detected] = [];
    map[col.detected].push(col.index);
  }
  return map;
}

/* ── DAILY SUMMARY COMPUTATION ──────────────────────────────────────────────── */

/**
 * computeDailySummaries(rows, columns, schedule)
 *
 * rows:    array of { ts: Date, values: {colIdx: number} }
 * columns: array of column descriptors with .detected type
 * schedule: { startHour, endHour, days }
 *
 * Returns: { 'YYYY-MM-DD': DailySummary, ... }
 */
function btComputeDailySummaries(rows, columns, schedule) {
  var sch = schedule || BT_DEFAULT_SCHEDULE;
  var pointMap = btBuildPointMap(columns);

  // Group rows by date
  var byDate = {};
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var dk = btDateKey(row.ts);
    if (!byDate[dk]) byDate[dk] = [];
    byDate[dk].push(row);
  }

  var summaries = {};

  for (var dateKey in byDate) {
    if (!byDate.hasOwnProperty(dateKey)) continue;
    var dayRows = byDate[dateKey];
    dayRows.sort(function (a, b) {
      return a.ts - b.ts;
    });
    var summary = btComputeOneDaySummary(dateKey, dayRows, pointMap, sch);
    summaries[dateKey] = summary;
  }

  return summaries;
}

/* ── FAN POINT DAILY EXTRAS (fan phase 6, 2026-10-14) ─────────────────────────
 * What the fan savings template reads (computations/fan-savings.js, fanTrendSummary). Per day and per fan point type,
 * small numbers only (no raw rows):
 *   fanhienable / fanloenable : runtimeHours (hours the enable was on)
 *   fanamps                   : runtimeHours and runAvg (mean amps while the motor draws current)
 *   fanspeed                  : runtimeHours, binHours[4] and binSpeed[4] (hours in each speed bin and the mean speed
 *                               in it, as a fraction of full speed; bins end at BT_FAN_SPEED_BIN_EDGES, the last is open)
 * fanstatus keeps its existing runtimeHours. Speed above 1.5 is read as percent. */
var BT_FAN_SPEED_BIN_EDGES = [0.4, 0.6, 0.8]; // fraction of full speed
var BT_FAN_ON_SPEED = 0.05; // fraction of full speed: below this the fan counts as off
var BT_FAN_ON_AMPS = 0.5; // amps: below this the motor counts as off

function btFanPointExtras(pt, vals, intervalHrs) {
  var i;
  if (pt === 'fanhienable' || pt === 'fanloenable') {
    var on = 0;
    for (i = 0; i < vals.length; i++) if (vals[i] > 0.5) on++;
    return { runtimeHours: btRound(on * intervalHrs, 2) };
  }
  if (pt === 'fanamps') {
    var n = 0;
    var sum = 0;
    for (i = 0; i < vals.length; i++)
      if (vals[i] > BT_FAN_ON_AMPS) {
        n++;
        sum += vals[i];
      }
    return { runtimeHours: btRound(n * intervalHrs, 2), runAvg: n ? btRound(sum / n, 2) : null };
  }
  if (pt === 'fanspeed') {
    var max = 0;
    for (i = 0; i < vals.length; i++) if (vals[i] > max) max = vals[i];
    var scale = max > 1.5 ? 0.01 : 1;
    var binN = [0, 0, 0, 0];
    var binSum = [0, 0, 0, 0];
    var run = 0;
    for (i = 0; i < vals.length; i++) {
      var f = vals[i] * scale;
      if (!(f > BT_FAN_ON_SPEED)) continue;
      run++;
      var b = 0;
      while (b < BT_FAN_SPEED_BIN_EDGES.length && f >= BT_FAN_SPEED_BIN_EDGES[b]) b++;
      binN[b]++;
      binSum[b] += f;
    }
    return {
      runtimeHours: btRound(run * intervalHrs, 2),
      binHours: binN.map(function (c) {
        return btRound(c * intervalHrs, 2);
      }),
      binSpeed: binN.map(function (c, k) {
        return c ? btRound(binSum[k] / c, 3) : null;
      }),
    };
  }
  return null;
}

/**
 * Compute the DailySummary for a single day's worth of rows.
 * Internal helper called by btComputeDailySummaries.
 */
function btComputeOneDaySummary(dateKey, rows, pointMap, sch) {
  var intervalHrs = btIntervalHours(rows);

  // Collect per-point accumulators
  var accum = {}; // pointType -> { all, occ, unocc, vals }

  function ensureAccum(pt) {
    if (!accum[pt]) {
      accum[pt] = {
        allVals: [],
        occVals: [],
        unoccVals: [],
        runtimeHrs: 0,
        occRuntimeHrs: 0,
        unoccRuntimeHrs: 0,
      };
    }
  }

  // Build per-row lookup maps for multi-point data
  // For fault detection we need values for different point types at the same timestamp
  // We'll build per-row objects mapping pointType -> value for efficient scanning

  var typedRows = rows.map(function (row) {
    var typed = { ts: row.ts, occ: btIsOccupied(row.ts, sch) };
    for (var pt in pointMap) {
      if (!pointMap.hasOwnProperty(pt)) continue;
      var cols = pointMap[pt];
      // Use first available column for this type
      for (var ci = 0; ci < cols.length; ci++) {
        var v = row.values[cols[ci]];
        if (v !== undefined) {
          typed[pt] = v;
          break;
        }
      }
    }
    return typed;
  });

  // Accumulate stats per point type
  for (var ti = 0; ti < typedRows.length; ti++) {
    var tr = typedRows[ti];
    for (var pt2 in pointMap) {
      if (!pointMap.hasOwnProperty(pt2)) continue;
      var val = tr[pt2];
      if (val === undefined) continue;
      ensureAccum(pt2);
      accum[pt2].allVals.push(val);
      if (tr.occ) {
        accum[pt2].occVals.push(val);
      } else {
        accum[pt2].unoccVals.push(val);
      }
      // Fan runtime
      if (pt2 === 'fanstatus') {
        if (val > 0.5) {
          accum[pt2].runtimeHrs += intervalHrs;
          if (tr.occ) accum[pt2].occRuntimeHrs += intervalHrs;
          else accum[pt2].unoccRuntimeHrs += intervalHrs;
        }
      }
    }
  }

  // Helper: compute stats for an array of values
  function stats(vals) {
    if (!vals || !vals.length) return null;
    var sum = 0,
      min = vals[0],
      max = vals[0];
    for (var i = 0; i < vals.length; i++) {
      sum += vals[i];
      if (vals[i] < min) min = vals[i];
      if (vals[i] > max) max = vals[i];
    }
    var sorted = vals.slice().sort(function (a, b) {
      return a - b;
    });
    var p10 = sorted[Math.floor(sorted.length * 0.1)];
    var p90 = sorted[Math.floor(sorted.length * 0.9)];
    return {
      avg: btRound(sum / vals.length, 2),
      min: btRound(min, 2),
      max: btRound(max, 2),
      p10: btRound(p10, 2),
      p90: btRound(p90, 2),
    };
  }

  // Build per-point summaries
  var ptSummaries = {};
  for (var pt3 in accum) {
    if (!accum.hasOwnProperty(pt3)) continue;
    var a = accum[pt3];
    var s = stats(a.allVals);
    if (!s) continue;

    var occAvg = a.occVals.length
      ? btRound(
          a.occVals.reduce(function (s2, v) {
            return s2 + v;
          }, 0) / a.occVals.length,
          2,
        )
      : null;
    var unoccAvg = a.unoccVals.length
      ? btRound(
          a.unoccVals.reduce(function (s2, v) {
            return s2 + v;
          }, 0) / a.unoccVals.length,
          2,
        )
      : null;

    ptSummaries[pt3] = Object.assign({}, s, {
      occupiedAvg: occAvg,
      unoccupiedAvg: unoccAvg,
    });

    if (pt3 === 'fanstatus') {
      ptSummaries[pt3].runtimeHours = btRound(a.runtimeHrs, 2);
      ptSummaries[pt3].occupiedHours = btRound(a.occRuntimeHrs, 2);
      ptSummaries[pt3].unoccupiedHours = btRound(a.unoccRuntimeHrs, 2);
    }
    var fanExtras = btFanPointExtras(pt3, a.allVals, intervalHrs);
    if (fanExtras) Object.assign(ptSummaries[pt3], fanExtras);
  }

  // Compute OAT stats for the day
  var oatAvg = null,
    oatMin = null,
    oatMax = null;
  if (ptSummaries.oat) {
    oatAvg = ptSummaries.oat.avg;
    oatMin = ptSummaries.oat.min;
    oatMax = ptSummaries.oat.max;
  }

  // Count occupied hours scheduled vs actual
  var schedHrs = 0,
    actualFanHrs = 0;
  for (var ti2 = 0; ti2 < typedRows.length; ti2++) {
    if (typedRows[ti2].occ) schedHrs += intervalHrs;
    if (typedRows[ti2].fanstatus !== undefined && typedRows[ti2].fanstatus > 0.5) actualFanHrs += intervalHrs;
  }

  // ── FAULT DETECTION ──────────────────────────────────────────────────────
  var faults = btDetectFaultsForDay(typedRows, intervalHrs, sch);

  var summary = {
    date: dateKey,
    oatAvg: oatAvg,
    oatMin: oatMin,
    oatMax: oatMax,
    faults: faults,
    occupied: {
      scheduledHours: btRound(schedHrs, 2),
      actualHours: btRound(actualFanHrs, 2),
    },
  };

  // Attach per-point stats
  for (var pt4 in ptSummaries) {
    if (!ptSummaries.hasOwnProperty(pt4)) continue;
    summary[pt4] = ptSummaries[pt4];
  }

  return summary;
}

/* ── FAULT DETECTION ────────────────────────────────────────────────────────── */

/**
 * Run all 7 fault detection rules against one day's typed rows.
 * Returns faults object: { shc, afterHours, economizer, setpointDeviation,
 *                          sensorFlat, override, hunting }
 * All values in hours (decimal).
 */
function btDetectFaultsForDay(typedRows, intervalHrs, sch) {
  var faults = {
    shc: 0,
    afterHours: 0,
    economizer: 0,
    setpointDeviation: 0,
    sensorFlat: 0,
    override: 0,
    hunting: 0,
  };

  // ── Rule 1: Simultaneous Heating and Cooling
  // Both coolvalve > 10% AND heatvalve > 10%
  for (var i = 0; i < typedRows.length; i++) {
    var tr = typedRows[i];
    if (tr.coolvalve !== undefined && tr.heatvalve !== undefined) {
      if (tr.coolvalve > BT_SHC_THRESHOLD && tr.heatvalve > BT_SHC_THRESHOLD) {
        faults.shc += intervalHrs;
      }
    }
  }

  // ── Rule 2: After-Hours Operation
  // Fan on while not in occupied schedule
  for (var i2 = 0; i2 < typedRows.length; i2++) {
    var tr2 = typedRows[i2];
    if (tr2.fanstatus !== undefined && tr2.fanstatus > 0.5 && !tr2.occ) {
      faults.afterHours += intervalHrs;
    }
    // Also check 'occupied' point if available
    if (tr2.fanstatus === undefined && tr2.occupied !== undefined) {
      // If we have an occupied signal, use it to determine after-hours for other equipment
    }
  }

  // ── Rule 3: Economizer Failure
  // OA damper < 20% when OAT < 75°F AND cooling active AND occupied
  for (var i3 = 0; i3 < typedRows.length; i3++) {
    var tr3 = typedRows[i3];
    if (!tr3.occ) continue;
    if (tr3.oat === undefined || tr3.oadamper === undefined) continue;
    if (tr3.oat >= BT_ECON_LOCKOUT_OAT) continue; // OAT too warm, not eligible
    // Check cooling load
    var hasCooling = true;
    if (tr3.coolvalve !== undefined) hasCooling = tr3.coolvalve > BT_ECON_COOL_MIN;
    if (!hasCooling) continue;
    // If OA damper nearly closed = economizer not working
    if (tr3.oadamper < BT_ECON_DAMPER_MIN) {
      faults.economizer += intervalHrs;
    }
  }

  // ── Rule 4: Sensor Flat-Line (per-day: if all values are identical for 24h)
  // Computed after the loop using point stats
  // Handled below after collecting all typedRows

  // ── Rule 5: Setpoint Deviation
  // |SAT - SATSP| > 5°F during occupied hours
  for (var i5 = 0; i5 < typedRows.length; i5++) {
    var tr5 = typedRows[i5];
    if (!tr5.occ) continue;
    if (tr5.sat !== undefined && tr5.satsp !== undefined) {
      if (Math.abs(tr5.sat - tr5.satsp) > BT_SAT_DEV_THRESHOLD) {
        faults.setpointDeviation += intervalHrs;
      }
    }
    // Zone temp deviation
    if (tr5.zonetemp !== undefined) {
      if (tr5.zonesp_cool !== undefined && Math.abs(tr5.zonetemp - tr5.zonesp_cool) > BT_ZONE_DEV_THRESHOLD) {
        faults.setpointDeviation += intervalHrs;
      } else if (tr5.zonesp_heat !== undefined && Math.abs(tr5.zonetemp - tr5.zonesp_heat) > BT_ZONE_DEV_THRESHOLD) {
        faults.setpointDeviation += intervalHrs;
      }
    }
  }

  // ── Rule 6: Override Detection
  for (var i6 = 0; i6 < typedRows.length; i6++) {
    var tr6 = typedRows[i6];
    if (tr6.override !== undefined && tr6.override > 0.5) {
      faults.override += intervalHrs;
    }
  }

  // ── Rule 7: Valve/Damper Hunting
  // > 6 reversals + > 10% amplitude in 1-hour window
  var huntingPts = ['coolvalve', 'heatvalve', 'oadamper'];
  for (var hi = 0; hi < huntingPts.length; hi++) {
    var ptName = huntingPts[hi];
    var ptRows = [];
    for (var i7 = 0; i7 < typedRows.length; i7++) {
      if (typedRows[i7][ptName] !== undefined) {
        ptRows.push({ ts: typedRows[i7].ts, value: typedRows[i7][ptName] });
      }
    }
    if (ptRows.length < 4) continue;

    // Scan in 1-hour windows
    var windowMs = 3600000;
    for (var wi = 0; wi < ptRows.length; wi++) {
      var windowStart = ptRows[wi].ts.getTime();
      var windowEnd = windowStart + windowMs;
      var windowVals = [];
      for (var wj = wi; wj < ptRows.length && ptRows[wj].ts.getTime() <= windowEnd; wj++) {
        windowVals.push(ptRows[wj].value);
      }
      if (windowVals.length < 4) continue;

      // Count reversals
      var reversals = 0;
      var lastDir = 0;
      for (var rv = 1; rv < windowVals.length; rv++) {
        var dir = windowVals[rv] > windowVals[rv - 1] ? 1 : windowVals[rv] < windowVals[rv - 1] ? -1 : 0;
        if (dir !== 0 && dir !== lastDir && lastDir !== 0) reversals++;
        if (dir !== 0) lastDir = dir;
      }

      // Amplitude
      var wMin = Math.min.apply(null, windowVals);
      var wMax = Math.max.apply(null, windowVals);
      var amp = wMax - wMin;

      if (reversals > BT_HUNT_REVERSALS && amp > BT_HUNT_AMPLITUDE) {
        faults.hunting += intervalHrs;
        wi = wj; // skip to next window
      }
    }
  }

  // ── Rule 4 (flat-line): check if any sensor had zero variance all day
  var flatPts = ['oat', 'sat', 'satsp', 'rat', 'oadamper', 'coolvalve', 'heatvalve'];
  for (var fi = 0; fi < flatPts.length; fi++) {
    var fp = flatPts[fi];
    var fpVals = [];
    for (var i4 = 0; i4 < typedRows.length; i4++) {
      if (typedRows[i4][fp] !== undefined) fpVals.push(typedRows[i4][fp]);
    }
    if (fpVals.length < 8) continue; // need enough data
    var fpMin = Math.min.apply(null, fpVals);
    var fpMax = Math.max.apply(null, fpVals);
    // Zero variance across 24h = flat line
    if (fpMax - fpMin === 0) {
      faults.sensorFlat += 24 * intervalHrs; // flag the full day
      break; // one flat sensor per day is enough
    }
    // Known fail-safe value
    var fpAvg =
      fpVals.reduce(function (s, v) {
        return s + v;
      }, 0) / fpVals.length;
    for (var fsi = 0; fsi < BT_FAILSAFE_TEMPS.length; fsi++) {
      if (Math.abs(fpAvg - BT_FAILSAFE_TEMPS[fsi]) < 0.5 && fpMax - fpMin < 1) {
        faults.sensorFlat += 24 * intervalHrs;
        break;
      }
    }
  }

  // Round all fault hours
  for (var fk in faults) {
    if (faults.hasOwnProperty(fk)) faults[fk] = btRound(faults[fk], 2);
  }

  return faults;
}

/* ── BEHAVIORAL CHECKS (14-DAY WINDOW) ──────────────────────────────────────── */
// These generate PASS/FAIL/WARN verdicts against aggregated daily summaries.

/**
 * Run all 7 behavioral checks on a set of daily summaries.
 * summaries: { 'YYYY-MM-DD': DailySummary }
 * Returns { satReset, dspReset, economizer, shc, afterHours, setpointDev, hunting }
 */
function btRunBehavioralChecks(summaries) {
  var dates = Object.keys(summaries).sort();
  var checks = {};

  // ── Check 1: SAT Reset
  var satVals = [];
  for (var i = 0; i < dates.length; i++) {
    var d = summaries[dates[i]];
    if (d.satsp && d.satsp.avg !== null) satVals.push(d.satsp.avg);
    else if (d.sat && d.sat.avg !== null) satVals.push(d.sat.avg);
  }
  if (satVals.length === 0) {
    checks.satReset = { verdict: 'NO_DATA', detail: 'No SAT or SATSP data found.' };
  } else if (dates.length < 14) {
    checks.satReset = {
      verdict: 'INSUFFICIENT_DATA',
      detail: 'Need 14+ days for SAT reset check. Have ' + dates.length + ' days.',
    };
  } else {
    var satMin = Math.min.apply(null, satVals);
    var satMax = Math.max.apply(null, satVals);
    var satRange = satMax - satMin;
    if (satRange < BT_SAT_RANGE_FAIL) {
      checks.satReset = {
        verdict: 'FAIL',
        detail:
          'SAT range only ' +
          btRound(satRange, 1) +
          '°F over ' +
          dates.length +
          ' days (<4°F threshold). Fixed setpoint detected — ASHRAE 36 §5.16.3 not running.',
      };
    } else if (satRange < 6) {
      checks.satReset = {
        verdict: 'WARN',
        detail:
          'SAT range ' + btRound(satRange, 1) + '°F. Some variation but may not meet full ASHRAE 36 demand-based reset.',
      };
    } else {
      checks.satReset = {
        verdict: 'PASS',
        detail: 'SAT range ' + btRound(satRange, 1) + '°F — consistent with active ASHRAE 36 reset.',
      };
    }
    checks.satReset.range = btRound(satRange, 1);
  }

  // ── Check 2: DSP Reset
  var spVals = [];
  for (var i2 = 0; i2 < dates.length; i2++) {
    var d2 = summaries[dates[i2]];
    if (d2.staticp && d2.staticp.avg !== null) spVals.push(d2.staticp.avg);
  }
  if (spVals.length === 0) {
    checks.dspReset = { verdict: 'NO_DATA', detail: 'No duct static pressure data found.' };
  } else if (dates.length < 14) {
    checks.dspReset = { verdict: 'INSUFFICIENT_DATA', detail: 'Need 14+ days for DSP reset check.' };
  } else {
    var spMin = Math.min.apply(null, spVals);
    var spMax = Math.max.apply(null, spVals);
    var spRange = spMax - spMin;
    if (spRange < BT_DSP_RANGE_FAIL) {
      checks.dspReset = {
        verdict: 'FAIL',
        detail:
          'DSP range only ' + btRound(spRange, 2) + '" WC (<0.1" threshold). Fixed setpoint — ASHRAE 36 §5.16.4 not running.',
      };
    } else if (spRange < 0.3) {
      checks.dspReset = {
        verdict: 'WARN',
        detail: 'DSP range ' + btRound(spRange, 2) + '" WC. Some variation, may not meet full ASHRAE 36 reset.',
      };
    } else {
      checks.dspReset = {
        verdict: 'PASS',
        detail: 'DSP range ' + btRound(spRange, 2) + '" WC — consistent with active ASHRAE 36 trim-and-respond.',
      };
    }
    checks.dspReset.range = btRound(spRange, 2);
  }

  // ── Check 3: Economizer
  var econFaultHrs = 0,
    econEligibleHrs = 0;
  for (var i3 = 0; i3 < dates.length; i3++) {
    var d3 = summaries[dates[i3]];
    var oat = d3.oatAvg;
    var schHrs = (d3.occupied && d3.occupied.scheduledHours) || 0;
    if (oat !== null && oat < BT_ECON_LOCKOUT_OAT) {
      econEligibleHrs += schHrs;
      econFaultHrs += (d3.faults && d3.faults.economizer) || 0;
    }
  }
  if (econEligibleHrs === 0) {
    checks.economizer = { verdict: 'NO_DATA', detail: 'No economizer-eligible hours (OAT < 75°F) found in dataset.' };
  } else {
    var econMissPct = (econFaultHrs / econEligibleHrs) * 100;
    if (econMissPct > 20) {
      checks.economizer = {
        verdict: 'FAIL',
        detail:
          'Economizer inactive ' +
          btRound(econMissPct, 1) +
          '% of eligible hours. OA damper closed despite free cooling available.',
      };
    } else if (econMissPct > 5) {
      checks.economizer = {
        verdict: 'WARN',
        detail:
          'Economizer inactive ' + btRound(econMissPct, 1) + '% of eligible hours. Intermittent lockout detected.',
      };
    } else {
      checks.economizer = {
        verdict: 'PASS',
        detail: 'Economizer active during ' + btRound(100 - econMissPct, 1) + '% of eligible hours.',
      };
    }
    checks.economizer.missPercent = btRound(econMissPct, 1);
  }

  // ── Check 4: Simultaneous Heating and Cooling
  var shcTotal = 0,
    occTotal = 0;
  for (var i4 = 0; i4 < dates.length; i4++) {
    var d4 = summaries[dates[i4]];
    shcTotal += (d4.faults && d4.faults.shc) || 0;
    occTotal += (d4.occupied && d4.occupied.scheduledHours) || 0;
  }
  if (occTotal === 0) {
    checks.shc = { verdict: 'NO_DATA', detail: 'No occupied hour data.' };
  } else {
    var shcPct = (shcTotal / occTotal) * 100;
    if (shcPct > 5) {
      checks.shc = {
        verdict: 'FAIL',
        detail: 'Simultaneous heating and cooling in ' + btRound(shcPct, 1) + '% of occupied time (>5% threshold).',
      };
    } else if (shcPct > 1) {
      checks.shc = {
        verdict: 'WARN',
        detail: 'Simultaneous heating and cooling in ' + btRound(shcPct, 1) + '% of occupied time. Check sequencing deadband.',
      };
    } else {
      checks.shc = {
        verdict: 'PASS',
        detail: 'Simultaneous heating and cooling in only ' + btRound(shcPct, 1) + '% of occupied time.',
      };
    }
    checks.shc.percent = btRound(shcPct, 1);
    checks.shc.totalHours = btRound(shcTotal, 1);
  }

  // ── Check 5: After-Hours Operation
  var ahTotal = 0,
    days5 = dates.length;
  for (var i5 = 0; i5 < dates.length; i5++) {
    var d5 = summaries[dates[i5]];
    ahTotal += (d5.faults && d5.faults.afterHours) || 0;
  }
  var ahAvgPerDay = days5 > 0 ? ahTotal / days5 : 0;
  if (days5 === 0) {
    checks.afterHours = { verdict: 'NO_DATA', detail: 'No data.' };
  } else if (ahAvgPerDay > 2) {
    checks.afterHours = {
      verdict: 'FAIL',
      detail: 'After-hours operation averages ' + btRound(ahAvgPerDay, 1) + ' hours per day (over the limit of 2 hours).',
    };
  } else if (ahAvgPerDay > 0.5) {
    checks.afterHours = {
      verdict: 'WARN',
      detail: 'After-hours operation averages ' + btRound(ahAvgPerDay, 1) + ' hours per day. Some unscheduled runtime detected.',
    };
  } else {
    checks.afterHours = {
      verdict: 'PASS',
      detail: 'After-hours operation averages ' + btRound(ahAvgPerDay, 1) + ' hours per day, within the acceptable range.',
    };
  }
  checks.afterHours.avgHrsPerDay = btRound(ahAvgPerDay, 1);
  checks.afterHours.totalHours = btRound(ahTotal, 1);

  // ── Check 6: Setpoint Deviation
  var spdevTotal = 0,
    spdevOcc = 0;
  for (var i6 = 0; i6 < dates.length; i6++) {
    var d6 = summaries[dates[i6]];
    spdevTotal += (d6.faults && d6.faults.setpointDeviation) || 0;
    spdevOcc += (d6.occupied && d6.occupied.scheduledHours) || 0;
  }
  var spdevPct = spdevOcc > 0 ? (spdevTotal / spdevOcc) * 100 : 0;
  if (spdevOcc === 0) {
    checks.setpointDev = { verdict: 'NO_DATA', detail: 'No SAT/SATSP data.' };
  } else if (spdevPct > 20) {
    checks.setpointDev = {
      verdict: 'FAIL',
      detail:
        'Setpoint deviation in ' + btRound(spdevPct, 1) + '% of occupied time. Controls unable to maintain setpoint.',
    };
  } else if (spdevPct > 5) {
    checks.setpointDev = {
      verdict: 'WARN',
      detail: 'Setpoint deviation in ' + btRound(spdevPct, 1) + '% of occupied time. Intermittent control issues.',
    };
  } else {
    checks.setpointDev = {
      verdict: 'PASS',
      detail: 'Setpoint maintained — deviation in only ' + btRound(spdevPct, 1) + '% of occupied time.',
    };
  }
  checks.setpointDev.percent = btRound(spdevPct, 1);

  // ── Check 7: Valve Hunting
  var huntTotal = 0;
  for (var i7 = 0; i7 < dates.length; i7++) {
    var d7 = summaries[dates[i7]];
    huntTotal += (d7.faults && d7.faults.hunting) || 0;
  }
  var huntAvg = days5 > 0 ? huntTotal / days5 : 0;
  if (huntTotal === 0) {
    checks.hunting = { verdict: 'PASS', detail: 'No valve hunting detected.' };
  } else if (huntAvg > 1) {
    checks.hunting = {
      verdict: 'FAIL',
      detail: 'Valve hunting detected, average ' + btRound(huntAvg, 1) + ' hours per day. Control loop instability.',
    };
  } else {
    checks.hunting = {
      verdict: 'WARN',
      detail: 'Valve hunting detected (' + btRound(huntTotal, 1) + ' total hours). Intermittent instability.',
    };
  }
  checks.hunting.totalHours = btRound(huntTotal, 1);

  return checks;
}

/* ── HEALTH SCORE ────────────────────────────────────────────────────────────── */

/**
 * Compute health score for a calendar month from daily summaries.
 * month: 'YYYY-MM' string
 * summaries: all daily summaries for this equipment (may span multiple months)
 * Returns MonthlyHealthSummary object.
 */
// Grade word of a 0-100 score: the ONE owner (the unit score and the building score both use it).
function btGradeName(score) {
  if (score >= 90) return 'Excellent';
  if (score >= 70) return 'Good';
  if (score >= 50) return 'Fair';
  return 'Poor';
}

function btComputeHealthScore(month, allSummaries) {
  // Filter to this month
  var monthSummaries = {};
  for (var dk in allSummaries) {
    if (!allSummaries.hasOwnProperty(dk)) continue;
    if (dk.startsWith(month)) monthSummaries[dk] = allSummaries[dk];
  }

  var dates = Object.keys(monthSummaries).sort();
  var nDays = dates.length;
  if (nDays === 0) return null;

  // Accumulate fault hours
  var ahTotal = 0,
    shcTotal = 0,
    econFaultHrs = 0,
    econEligibleHrs = 0;
  var spdevTotal = 0,
    spdevOcc = 0;
  var sensorFlatDays = 0,
    overrideTotal = 0;
  var occTotal = 0,
    totalRuntime = 0,
    oatSum = 0,
    oatCount = 0;

  for (var i = 0; i < dates.length; i++) {
    var d = monthSummaries[dates[i]];
    var f = d.faults || {};
    var occ = (d.occupied && d.occupied.scheduledHours) || 0;
    occTotal += occ;
    ahTotal += f.afterHours || 0;
    shcTotal += f.shc || 0;
    spdevTotal += f.setpointDeviation || 0;
    spdevOcc += occ;
    overrideTotal += f.override || 0;
    if (f.sensorFlat && f.sensorFlat > 0) sensorFlatDays++;

    if (d.oatAvg !== null && d.oatAvg !== undefined) {
      if (d.oatAvg < BT_ECON_LOCKOUT_OAT) {
        econEligibleHrs += occ;
        econFaultHrs += f.economizer || 0;
      }
    }

    if (d.fanstatus) totalRuntime += d.fanstatus.runtimeHours || 0;
    if (d.oatAvg != null) {
      oatSum += d.oatAvg;
      oatCount++;
    }
  }

  // ── Component scores (0-100, floor 0)
  // After-hours: 100 - (ahHrsPerDay / targetUnoccupiedHrs × 100), target = 0 ideal
  // Scale: 0 hrs/day = 100, 4 hrs/day = 0
  var ahAvg = nDays > 0 ? ahTotal / nDays : 0;
  var afterHoursScore = Math.max(0, Math.round(100 - (ahAvg / 4) * 100));

  // SHC: 100 - (shcHrsPerDay / occHrsPerDay × 100)
  var occPerDay = nDays > 0 ? occTotal / nDays : 0;
  var shcAvg = nDays > 0 ? shcTotal / nDays : 0;
  var shcScore = occPerDay > 0 ? Math.max(0, Math.round(100 - (shcAvg / occPerDay) * 100)) : 100;

  // Economizer: activeHrs / eligibleHrs × 100
  var econScore = 100;
  if (econEligibleHrs > 0) {
    var econActiveHrs = econEligibleHrs - econFaultHrs;
    econScore = Math.round((econActiveHrs / econEligibleHrs) * 100);
  }

  // Setpoint adherence: inToleranceHrs / occHrs × 100
  var spdevAdherPct = spdevOcc > 0 ? (1 - spdevTotal / spdevOcc) * 100 : 100;
  var setpointScore = Math.max(0, Math.round(spdevAdherPct));

  // Sensor health: penalize flat-line days
  var totalSensorDays = nDays; // rough proxy
  var sensorScore = totalSensorDays > 0 ? Math.max(0, Math.round(100 - (sensorFlatDays / totalSensorDays) * 100)) : 100;

  // Override rate: 100 - (overrideHrsPerDay / 8 × 100), 8hrs = score 0
  var overrideAvg = nDays > 0 ? overrideTotal / nDays : 0;
  var overrideScore = Math.max(0, Math.round(100 - (overrideAvg / 8) * 100));

  // Weighted composite score
  var score = Math.round(
    afterHoursScore * 0.25 +
      shcScore * 0.25 +
      econScore * 0.2 +
      setpointScore * 0.15 +
      sensorScore * 0.1 +
      overrideScore * 0.05,
  );

  var grade = btGradeName(score);

  // Top fault
  var topFault = 'none';
  var topFaultScore = 101;
  var components = {
    afterHours: {
      score: afterHoursScore,
      weight: 0.25,
      detail: btRound(ahAvg, 1) + ' hours per day of after-hours operation (average)',
    },
    shc: { score: shcScore, weight: 0.25, detail: btRound(shcAvg, 1) + ' hours per day of simultaneous heating and cooling (average)' },
    economizer: {
      score: econScore,
      weight: 0.2,
      detail:
        econEligibleHrs > 0
          ? btRound((1 - econFaultHrs / econEligibleHrs) * 100, 1) + '% of eligible hours economizer active'
          : 'No eligible hours',
    },
    setpointAdherence: {
      score: setpointScore,
      weight: 0.15,
      detail: btRound(spdevAdherPct, 1) + '% of zone-hours within tolerance',
    },
    sensorHealth: {
      score: sensorScore,
      weight: 0.1,
      detail: sensorFlatDays === 0 ? 'No sensor faults detected' : sensorFlatDays + ' day(s) with sensor flat-line',
    },
    overrideRate: { score: overrideScore, weight: 0.05, detail: btRound(overrideAvg, 1) + ' override hours per day (average)' },
  };

  for (var ck in components) {
    if (!components.hasOwnProperty(ck)) continue;
    if (components[ck].score < topFaultScore) {
      topFaultScore = components[ck].score;
      topFault = ck;
    }
  }

  return {
    month: month,
    score: score,
    grade: grade,
    components: components,
    topFault: topFault,
    totalRuntimeHours: btRound(totalRuntime, 1),
    avgOAT: oatCount > 0 ? btRound(oatSum / oatCount, 1) : null,
    daysWithData: nDays,
    occupiedHours: occTotal,
  };
}

// The Health Score of a building for one month. Each unit is scored on its own (btComputeHealthScore, unchanged); the building score is the
// average of the unit scores weighted by each unit's occupied hours (equal weights when no unit has occupied hours). The same rule is applied to each
// component. One unit gives that unit's own score, so a second identical unit does not change the building score. `units` lists each unit's own score.
function btBuildingHealthScore(month, equipment) {
  var units = [];
  Object.keys(equipment || {}).forEach(function (equipId) {
    var hs = btComputeHealthScore(month, equipment[equipId].days || {});
    if (hs) units.push({ equip: equipId, hs: hs });
  });
  if (!units.length) return null;
  var unitList = units.map(function (u) {
    return { equip: u.equip, score: u.hs.score, grade: u.hs.grade, occupiedHours: btRound(u.hs.occupiedHours, 1) };
  });
  if (units.length === 1) {
    var one = JSON.parse(JSON.stringify(units[0].hs));
    one.units = unitList;
    return one;
  }
  var wsum = 0;
  units.forEach(function (u) {
    wsum += u.hs.occupiedHours;
  });
  var weightOf = function (u) {
    return wsum > 0 ? u.hs.occupiedHours / wsum : 1 / units.length;
  };
  var avg = function (pick) {
    var t = 0;
    units.forEach(function (u) {
      t += weightOf(u) * pick(u.hs);
    });
    return Math.round(t);
  };
  var first = units[0].hs;
  var components = {};
  var topFault = 'none';
  var topScore = 101;
  Object.keys(first.components).forEach(function (ck) {
    var details = units.map(function (u) {
      return u.hs.components[ck].detail;
    });
    var same = details.every(function (d) {
      return d === details[0];
    });
    components[ck] = {
      score: avg(function (h) {
        return h.components[ck].score;
      }),
      weight: first.components[ck].weight,
      detail: same
        ? details[0]
        : units
            .map(function (u, i) {
              return u.equip + ': ' + details[i];
            })
            .join('; '),
    };
    if (components[ck].score < topScore) {
      topScore = components[ck].score;
      topFault = ck;
    }
  });
  var score = avg(function (h) {
    return h.score;
  });
  var days = {};
  var oatSum = 0;
  var oatN = 0;
  var runtime = 0;
  units.forEach(function (u) {
    runtime += u.hs.totalRuntimeHours || 0;
    if (u.hs.avgOAT !== null && u.hs.avgOAT !== undefined) {
      oatSum += u.hs.avgOAT;
      oatN++;
    }
    var d = equipment[u.equip].days || {};
    Object.keys(d).forEach(function (dk) {
      if (dk.startsWith(month)) days[dk] = true;
    });
  });
  return {
    month: month,
    score: score,
    grade: btGradeName(score),
    components: components,
    topFault: topFault,
    totalRuntimeHours: btRound(runtime, 1),
    avgOAT: oatN > 0 ? btRound(oatSum / oatN, 1) : null,
    daysWithData: Object.keys(days).length,
    occupiedHours: btRound(wsum, 1),
    units: unitList,
  };
}

/* ── STORAGE HELPERS ────────────────────────────────────────────────────────── */

function btGetData(projId) {
  return sget('en_bas_' + projId, { buildings: {} });
}

function btSaveData(projId, data, cause) {
  sset('en_bas_' + projId, data, cause);
}

function btGetRaw(bldgKey, equipTag) {
  return sget('en_bas_raw_' + bldgKey + '_' + equipTag, []);
}

function btSaveRaw(bldgKey, equipTag, rows) {
  // Trim to last BT_RAW_DAYS days
  if (rows.length > 0) {
    var cutoff = new Date(rows[rows.length - 1].ts);
    cutoff.setDate(cutoff.getDate() - BT_RAW_DAYS);
    var cutMs = cutoff.getTime();
    rows = rows.filter(function (r) {
      return new Date(r.ts).getTime() >= cutMs;
    });
  }
  sset('en_bas_raw_' + bldgKey + '_' + equipTag, rows, 'BAS Trends: import a trend file');
}

var BT_FAN_EXTRA_FIELDS = ['runtimeHours', 'runAvg', 'binHours', 'binSpeed']; // the fan facts btFanPointExtras adds to a fan point type

/** Merge new daily summaries into existing: new dates are added, old dates only gain point types they lack and, on a fan point type
 * they already have, the fan facts (run hours, mean amps, speed bins) they lack (nothing is overwritten) */
function btMergeSummaries(existing, incoming) {
  var merged = Object.assign({}, existing);
  for (var dk in incoming) {
    if (!incoming.hasOwnProperty(dk)) continue;
    if (!merged[dk]) {
      merged[dk] = incoming[dk]; // a new date
      continue;
    }
    // An old date keeps what it has. A point type it does not have yet (a file with more points for the same days,
    // for example the fan points) is added, so later files refine the same days.
    var day = Object.assign({}, merged[dk]);
    for (var k in incoming[dk]) {
      if (!incoming[dk].hasOwnProperty(k) || !BT_POINT_PATTERNS.hasOwnProperty(k)) continue;
      if (!day[k]) {
        day[k] = incoming[dk][k];
      } else if (/^fan/.test(k)) {
        var upgraded = null;
        BT_FAN_EXTRA_FIELDS.forEach(function (f) {
          if (day[k][f] === undefined && incoming[dk][k][f] !== undefined) {
            upgraded = upgraded || Object.assign({}, day[k]);
            upgraded[f] = incoming[dk][k][f];
          }
        });
        if (upgraded) day[k] = upgraded;
      }
    }
    merged[dk] = day;
  }
  return merged;
}

/** Recompute health scores for months touched by a date range */
function btRecomputeHealthScores(basData, bldgId, startDate, endDate) {
  if (!basData.buildings[bldgId]) return;
  var bldg = basData.buildings[bldgId];
  if (!bldg.healthHistory) bldg.healthHistory = {};

  // Determine affected months
  var months = {};
  var cur = new Date(startDate + 'T00:00:00');
  var end = new Date(endDate + 'T00:00:00');
  while (cur <= end) {
    var ym = cur.getFullYear() + '-' + String(cur.getMonth() + 1).padStart(2, '0');
    months[ym] = true;
    cur.setDate(cur.getDate() + 1);
  }

  // Aggregate daily summaries across all equipment for each month
  for (var ym in months) {
    if (!months.hasOwnProperty(ym)) continue;
    var hs = btBuildingHealthScore(ym, bldg.equipment);
    if (hs) bldg.healthHistory[ym] = hs;
  }
}

/* ── IMPORT PIPELINE ────────────────────────────────────────────────────────── */

/**
 * btImportCSV(csvText, projId, bldgId, bldgName, equipTag, schedule, columnOverrides, callbacks)
 *
 * Main entry point for the import flow. Processes in setTimeout chunks to avoid
 * blocking the UI. Calls back with progress and completion.
 *
 * callbacks: {
 *   onProgress(pct, message)    — called during processing
 *   onComplete(result)          — { imported, faultsDetected, startDate, endDate }
 *   onError(message)
 * }
 */
function btImportCSV(csvText, projId, bldgId, bldgName, equipTag, schedule, columnOverrides, callbacks) {
  var cb = callbacks || {};
  var onProgress = cb.onProgress || function () {};
  var onComplete = cb.onComplete || function () {};
  var onError = cb.onError || function () {};

  if (!csvText || csvText.length === 0) {
    onError('CSV file is empty.');
    return;
  }
  if (csvText.length > BT_MAX_IMPORT_TEXT) {
    onError('CSV file too large (max 50 MB).');
    return;
  }

  onProgress(5, 'Detecting CSV format...');

  var parsed;
  try {
    parsed = btParseCSV(csvText);
  } catch (e) {
    onError('CSV parse error: ' + e.message);
    return;
  }

  if (parsed.format === 'pulseforge') {
    // PulseForge wide file: one unit per equipment prefix, graph samples only (no daily summary: the file keeps changes of value)
    btImportPulseForge(parsed, projId, bldgId, bldgName, cb);
    return;
  }

  if (!parsed.rows || parsed.rows.length === 0) {
    onError('No data rows found in CSV file.');
    return;
  }

  // Apply user column overrides
  if (columnOverrides) {
    parsed.columns = btApplyOverrides(parsed.columns, columnOverrides);
  }

  onProgress(15, 'Parsed ' + parsed.rows.length.toLocaleString() + ' rows. Computing daily summaries...');

  var rows = parsed.rows;
  var columns = parsed.columns;
  var sch = schedule || BT_DEFAULT_SCHEDULE;
  var pointMap = btBuildPointMap(columns);
  var byDate = {};

  // Group rows by date in chunks to avoid blocking
  var chunkIdx = 0;

  function processChunk() {
    var end = Math.min(chunkIdx + BT_CHUNK_SIZE, rows.length);
    for (var i = chunkIdx; i < end; i++) {
      var row = rows[i];
      var dk = btDateKey(row.ts);
      if (!byDate[dk]) byDate[dk] = [];
      byDate[dk].push(row);
    }
    chunkIdx = end;

    var pct = Math.round(15 + (chunkIdx / rows.length) * 40);
    onProgress(pct, 'Grouping rows: ' + chunkIdx.toLocaleString() + ' / ' + rows.length.toLocaleString() + '...');

    if (chunkIdx < rows.length) {
      setTimeout(processChunk, 0);
    } else {
      setTimeout(computeSummaries, 0);
    }
  }

  function computeSummaries() {
    onProgress(58, 'Computing daily summaries and fault detection...');
    var allDates = Object.keys(byDate).sort();
    var summaries = {};
    var sumIdx = 0;

    function computeChunk() {
      var end = Math.min(sumIdx + 20, allDates.length); // 20 days at a time
      for (var i = sumIdx; i < end; i++) {
        var dk = allDates[i];
        var dayRows = byDate[dk].slice().sort(function (a, b) {
          return a.ts - b.ts;
        });
        // btComputeOneDaySummary types the raw rows itself (row.values by column), as btComputeDailySummaries does.
        summaries[dk] = btComputeOneDaySummary(dk, dayRows, pointMap, sch);
      }
      sumIdx = end;

      var pct2 = Math.round(58 + (sumIdx / allDates.length) * 25);
      onProgress(pct2, 'Processed ' + sumIdx + ' / ' + allDates.length + ' days...');

      if (sumIdx < allDates.length) {
        setTimeout(computeChunk, 0);
      } else {
        setTimeout(storeData, 0);
      }
    }

    computeChunk();

    function storeData() {
      onProgress(85, 'Merging into storage...');

      var basData = btGetData(projId);
      if (!basData.buildings) basData.buildings = {};

      if (!basData.buildings[bldgId]) {
        basData.buildings[bldgId] = {
          id: bldgId,
          name: bldgName || bldgId,
          equipment: {},
          healthHistory: {},
        };
      }
      // Update building name if provided
      if (bldgName) basData.buildings[bldgId].name = bldgName;

      if (!basData.buildings[bldgId].equipment[equipTag]) {
        basData.buildings[bldgId].equipment[equipTag] = {
          id: equipTag,
          label: equipTag,
          type: 'ahu',
          importedAt: new Date().toISOString(),
          points: [],
          days: {},
          dataRange: {},
        };
      }

      var equip = basData.buildings[bldgId].equipment[equipTag];
      equip.importedAt = new Date().toISOString();
      equip.points = Object.keys(pointMap);

      // Merge summaries (don't overwrite existing dates)
      equip.days = btMergeSummaries(equip.days, summaries);

      // Update data range
      var allDays = Object.keys(equip.days).sort();
      if (allDays.length > 0) {
        equip.dataRange = { start: allDays[0], end: allDays[allDays.length - 1] };
      }

      // Store raw rows (last 7 days only) — serialize ts as string
      var rawRows = rows.map(function (r) {
        return { ts: r.ts.toISOString(), values: r.values };
      });
      btSaveRaw(bldgId, equipTag, rawRows);

      // Recompute health scores
      if (allDays.length > 0) {
        btRecomputeHealthScores(basData, bldgId, allDays[0], allDays[allDays.length - 1]);
      }

      btSaveData(projId, basData, 'BAS Trends: import a trend file'); // a big file can end long after the click

      onProgress(100, 'Import complete.');

      // Compute result summary
      var faultTotals = {
        shc: 0,
        afterHours: 0,
        economizer: 0,
        setpointDeviation: 0,
        sensorFlat: 0,
        override: 0,
        hunting: 0,
      };
      for (var dk in summaries) {
        if (!summaries.hasOwnProperty(dk)) continue;
        var f = summaries[dk].faults || {};
        for (var fk in f) {
          if (f.hasOwnProperty(fk) && faultTotals.hasOwnProperty(fk)) {
            faultTotals[fk] += f[fk];
          }
        }
      }

      onComplete({
        imported: Object.keys(summaries).length,
        rows: rows.length,
        faultsDetected: faultTotals,
        startDate: allDays[0] || '',
        endDate: allDays[allDays.length - 1] || '',
        format: parsed.format,
        columns: columns,
      });
    }
  }

  setTimeout(processChunk, 0);
}

/* ── BILL CORRELATION ────────────────────────────────────────────────────────── */

/**
 * Returns aggregated BAS data for a billing period.
 * Mirrors bas-integration-spec §5.4.
 */
function getBASForBillPeriod(projId, bldgId, billStart, billEnd) {
  var basData = btGetData(projId);
  if (!basData) return null;
  var bldgBAS = basData.buildings && basData.buildings[bldgId];
  if (!bldgBAS) return null;

  var result = {
    days: [],
    equipment: {},
    faultTotals: { shc: 0, afterHours: 0, economizer: 0, setpointDeviation: 0, sensorFlat: 0, override: 0 },
    runtimeTotals: {},
  };

  for (var equipId in bldgBAS.equipment) {
    if (!bldgBAS.equipment.hasOwnProperty(equipId)) continue;
    var equip = bldgBAS.equipment[equipId];
    result.equipment[equipId] = { runtimeHours: 0, faults: {} };
    for (var fk in result.faultTotals) {
      result.equipment[equipId].faults[fk] = 0;
    }

    for (var dk in equip.days) {
      if (!equip.days.hasOwnProperty(dk)) continue;
      if (dk >= billStart && dk <= billEnd) {
        if (result.days.indexOf(dk) === -1) result.days.push(dk);
        var day = equip.days[dk];
        if (day.fanstatus) result.equipment[equipId].runtimeHours += day.fanstatus.runtimeHours || 0;
        var f = day.faults || {};
        for (var ft in f) {
          if (f.hasOwnProperty(ft)) {
            result.equipment[equipId].faults[ft] = (result.equipment[equipId].faults[ft] || 0) + (f[ft] || 0);
            result.faultTotals[ft] = (result.faultTotals[ft] || 0) + (f[ft] || 0);
          }
        }
      }
    }
  }

  result.days.sort();
  return result;
}

/* ── IMPORT MODAL UI ─────────────────────────────────────────────────────────── */

var _btModalOpen = false;
var _btParsedPreview = null; // stored between parse and import steps

var _btImportFromMainPage = false; // the Trend Graphs page opened the window: it shows the new data itself and finds the project of each unit by itself
var _btRoute = null; // that window, file read: { plan, parsed, zipResult } (btTzPlanUnits: each unit goes to the project of its Equipment Matrix) or { error }; null = the project question

/**
 * askProject: the Trend Graphs page has no open project. A WebCTRL trend zip and a PulseForge file whose units carry a path are routed by
 * the Equipment Matrix (btTzPlanUnits), with no project question. Any other file keeps the project picker (no pre-selection) and the window says why.
 */
function btOpenImportModal(askProject) {
  if (_btModalOpen) return;
  _btModalOpen = true;
  _btImportFromMainPage = askProject === true;

  var activeProjId = askProject === true ? null : window._activeProjId || null;
  var projects = sget('en_projects', []);
  var activeProj = activeProjId
    ? projects.filter(function (p) {
        return p.id === activeProjId;
      })[0] || null
    : null;
  var activeProjName = activeProj ? activeProj.name || activeProj.id : activeProjId || '';

  // Build project options; pre-select active project when known
  var projOptions = projects
    .map(function (p) {
      var sel = activeProjId && p.id === activeProjId ? ' selected' : '';
      return '<option value="' + p.id + '"' + sel + '>' + _escHtml(p.name || p.id) + '</option>';
    })
    .join('');

  // Step numbering: when project is locked, no visible project step → steps shift down by 1
  // The file comes first: building and equipment are filled from it (btApplyTrendIdentity), then checked by the user.
  var sFile = activeProjId ? 'Step 1' : 'Step 2';
  var sBldg = activeProjId ? 'Step 2' : 'Step 3';
  var sEquip = activeProjId ? 'Step 3' : 'Step 4';
  var sMap = activeProjId ? 'Step 4' : 'Step 5';

  // When _activeProjId is known: render NO visible project element at all —
  // only the hidden pre-selected <select> so btUpdateBuildingList()/btCheckImportReady()/btRunImport() work unchanged.
  // Defensive fallback: show the full picker if _activeProjId is null.
  var step1Html;
  if (activeProjId) {
    step1Html = [
      // Hidden select only — no visible project label or display box
      '<select id="bt-proj-sel" style="display:none;" onchange="btUpdateBuildingList()">',
      '<option value="">Select project...</option>',
      projOptions,
      '</select>',
    ].join('');
  } else {
    step1Html = [
      '<div id="bt-row-proj" class="bt-form-row" style="margin-bottom:14px;">',
      '<label style="display:block;font-size:12px;color:var(--text3);margin-bottom:6px;">Step 1 — Project</label>',
      '<select id="bt-proj-sel" style="width:100%;background:var(--s3);border:1px solid var(--border);border-radius:6px;color:var(--text);padding:8px 10px;font-size:13px;" onchange="btUpdateBuildingList()">',
      '<option value="">Select project...</option>',
      projOptions,
      '</select>',
      '</div>',
    ].join('');
  }

  var html = [
    '<div id="bt-modal-overlay" class="modal-bg open" style="z-index:2000" onclick="btCloseImportModal(event)">',
    '<div id="bt-modal" class="modal" style="width:640px" onclick="event.stopPropagation()">',

    '<div class="modal-hdr"><span class="modal-title">Import BAS Trend Data</span><button class="modal-x" onclick="btCloseImportModal()">&#x2715;</button></div>',
    '<div class="modal-body">',

    step1Html,

    // CSV drop zone
    '<div class="bt-form-row" style="margin-bottom:14px;">',
    '<label style="display:block;font-size:12px;color:var(--text3);margin-bottom:6px;">' + (_btImportFromMainPage ? '' : sFile + ' — ') + 'Trend File (CSV or zip)</label>',
    '<div id="bt-drop-zone" ',
    'style="border:2px dashed var(--border);border-radius:8px;padding:32px 20px;text-align:center;cursor:pointer;transition:border-color 0.2s;" ',
    'onclick="document.getElementById(\'bt-file-input\').click()" ',
    'ondragover="event.preventDefault();this.style.borderColor=\'var(--accent)\'" ',
    'ondragleave="this.style.borderColor=\'var(--border)\'" ',
    'ondrop="btHandleDrop(event)">',
    '<div style="font-size:28px;margin-bottom:8px;">&#128196;</div>',
    '<div style="font-size:13px;color:var(--text2);">Drop the WebCTRL trend CSV or zip here, or click to browse</div>',
    '<div style="font-size:11px;color:var(--text3);margin-top:4px;">Building, equipment and every column are read from the file. A zip of one-point files is merged into one unit.</div>',
    '<input id="bt-file-input" type="file" accept=".csv,.txt,.zip" style="display:none;" onchange="btHandleFileSelect(this)" />',
    '</div>',
    '<div id="bt-file-name" style="font-size:12px;color:var(--text3);margin-top:6px;"></div>',
    '<div id="bt-identity-note" style="font-size:12px;color:var(--text2);margin-top:4px;display:none;"></div>',
    '<div id="bt-route-note" style="font-size:12px;color:var(--amber);margin-top:4px;display:none;"></div>',
    '</div>',

    // Building (Step 2 or Step 1 when locked)
    '<div id="bt-row-bldg" class="bt-form-row" style="margin-bottom:14px;">',
    '<label style="display:block;font-size:12px;color:var(--text3);margin-bottom:6px;">' + sBldg + ' — Building <span style="color:var(--text3);font-size:11px;">(filled from the file; change it if it is wrong)</span></label>',
    '<select id="bt-bldg-sel" style="width:100%;background:var(--s3);border:1px solid var(--border);border-radius:6px;color:var(--text);padding:8px 10px;font-size:13px;" disabled onchange="btPopulateEquipDatalist();btCheckImportReady();">',
    '<option value="">' + (activeProjId ? 'Loading...' : 'Select project first...') + '</option>',
    '</select>',
    '</div>',

    // Equipment tag
    '<div id="bt-row-equip" class="bt-form-row" style="margin-bottom:14px;">',
    '<label style="display:block;font-size:12px;color:var(--text3);margin-bottom:6px;" title="Short identifier for this piece of equipment. Examples: AHU-1, RTU-3, Building">',
    sEquip + ' — Equipment / System Tag <span style="color:var(--text3);font-size:11px;">(filled from the file; change it if it is wrong)</span>',
    '</label>',
    '<input id="bt-equip-tag" type="text" placeholder="AHU-1" list="bt-equip-datalist" oninput="btCheckImportReady()" style="width:100%;background:var(--s3);border:1px solid var(--border);border-radius:6px;color:var(--text);padding:8px 10px;font-size:13px;" />',
    '<datalist id="bt-equip-datalist"></datalist>',
    '<div id="bt-equip-tag-warn" style="font-size:11px;color:var(--amber);margin-top:4px;display:none;"></div>',
    '<div id="bt-equip-tag-note" style="font-size:11px;color:var(--text3);margin-top:4px;display:none;"></div>',
    '</div>',

    // Column mapping preview (hidden until file parsed)
    '<div id="bt-col-preview" style="display:none;margin-bottom:14px;">',
    '<label style="display:block;font-size:12px;color:var(--text3);margin-bottom:8px;">' +
      sMap +
      ' — Column Mapping Preview</label>',
    '<div id="bt-col-table-wrap" style="max-height:200px;overflow-y:auto;border:1px solid var(--border);border-radius:6px;">',
    '<table style="width:100%;border-collapse:collapse;font-size:12px;">',
    '<thead style="background:var(--s1);position:sticky;top:0;z-index:var(--z-sticky-head);">',
    '<tr>',
    '<th style="padding:8px 10px;text-align:left;color:var(--text3);font-weight:500;">Column Header</th>',
    '<th style="padding:8px 10px;text-align:left;color:var(--text3);font-weight:500;">Auto-Detected Type</th>',
    '<th style="padding:8px 10px;text-align:left;color:var(--text3);font-weight:500;">Override</th>',
    '</tr>',
    '</thead>',
    '<tbody id="bt-col-tbody"></tbody>',
    '</table>',
    '</div>',
    '</div>',

    // Routed file (Trend Graphs page): each unit with the project of its Equipment Matrix
    '<div id="bt-route-list" style="display:none;margin-bottom:14px;"></div>',

    // Progress bar (hidden until import starts)
    '<div id="bt-progress-wrap" style="display:none;margin-bottom:14px;">',
    '<div style="font-size:12px;color:var(--text3);margin-bottom:6px;" id="bt-progress-msg">Processing...</div>',
    '<div style="background:var(--s1);border-radius:4px;height:6px;overflow:hidden;">',
    '<div id="bt-progress-bar" style="height:100%;background:var(--accent);border-radius:4px;width:0%;transition:width 0.3s;"></div>',
    '</div>',
    '</div>',

    // Result (hidden until done)
    '<div id="bt-import-result" style="display:none;"></div>',

    '</div>',
    '<div class="modal-ftr">',
    '<button onclick="btCloseImportModal()" style="background:var(--s3);border:1px solid var(--border);color:var(--text2);padding:8px 18px;border-radius:6px;cursor:pointer;font-size:13px;">Cancel</button>',
    '<button id="bt-import-btn" onclick="btRunImport()" disabled style="background:var(--accent);color:#fff;border:none;padding:8px 18px;border-radius:6px;cursor:pointer;font-size:13px;">Import</button>',
    '</div>',

    '</div></div>',
  ].join('');

  var overlay = document.createElement('div');
  overlay.innerHTML = html;
  document.body.appendChild(overlay.firstElementChild);

  // Project is pre-selected; trigger building list population immediately
  if (activeProjId) {
    btUpdateBuildingList();
  }
}

function btCloseImportModal(event) {
  if (event && event.target && event.target.id !== 'bt-modal-overlay') return;
  var el = document.getElementById('bt-modal-overlay');
  if (el) el.parentNode.removeChild(el);
  _btModalOpen = false;
  _btParsedPreview = null;
  _btImportFromMainPage = false;
  _btRoute = null;
  _btAutoFill = { building: '', equip: '' };
}

function btUpdateBuildingList() {
  var projId = document.getElementById('bt-proj-sel').value;
  var sel = document.getElementById('bt-bldg-sel');
  sel.innerHTML = '<option value="">Select building...</option>';
  sel.disabled = true;
  if (!projId) return;

  var projects = sget('en_projects', []);
  var proj = null;
  for (var i = 0; i < projects.length; i++) {
    if (String(projects[i].id) === String(projId)) {
      proj = projects[i];
      break;
    }
  }
  if (!proj) return;

  var buildings = getUDBldgs(projId) || proj.buildings || [];
  if (buildings.length === 0) {
    // No buildings in the project: the building comes from the trend file (btApplyTrendIdentity adds it)
    sel.disabled = false;
    return;
  }

  buildings.forEach(function (b) {
    var opt = document.createElement('option');
    opt.value = b.id || b.name;
    opt.textContent = b.name || b.id;
    sel.appendChild(opt);
  });
  sel.disabled = false;

  // Populate equipment tag datalist from existing BAS data for this project
  btPopulateEquipDatalist(projId);
}

/** Populate the equipment tag datalist with existing tags from BAS data */
function btPopulateEquipDatalist(projId) {
  var dl = document.getElementById('bt-equip-datalist');
  if (!dl) return;
  var pid = projId || (document.getElementById('bt-proj-sel') || {}).value;
  if (!pid) {
    dl.innerHTML = '';
    return;
  }
  var bldgId = (document.getElementById('bt-bldg-sel') || {}).value;
  var basData = btGetData(pid);
  var bldgMap = (basData && basData.buildings) || {};
  var tags = {};
  // If a building is selected, show tags from that building; else show all
  var bldgsToScan = bldgId && bldgMap[bldgId] ? [bldgMap[bldgId]] : Object.values(bldgMap);
  bldgsToScan.forEach(function (b) {
    Object.keys(b.equipment || {}).forEach(function (tag) {
      tags[tag] = true;
    });
  });
  dl.innerHTML = Object.keys(tags)
    .map(function (t) {
      return '<option value="' + _escHtml(t) + '">';
    })
    .join('');
}

function btHandleDrop(event) {
  event.preventDefault();
  var dz = document.getElementById('bt-drop-zone');
  if (dz) dz.style.borderColor = 'var(--border)';
  var files = event.dataTransfer && event.dataTransfer.files;
  if (files && files.length > 0) btReadFile(files[0]);
}

function btHandleFileSelect(input) {
  var files = input && input.files;
  if (files && files.length > 0) btReadFile(files[0]);
}

function btReadFile(file) {
  var nameEl = document.getElementById('bt-file-name');
  if (nameEl) nameEl.textContent = 'Reading: ' + file.name;

  var reader = new FileReader();
  reader.onerror = function () {
    if (nameEl) nameEl.textContent = 'Error reading file.';
  };
  if (/\.zip$/i.test(file.name)) {
    reader.onload = function (e) {
      btReadTrendZip(e.target.result).then(
        function (zipResult) {
          if (nameEl)
            nameEl.textContent =
              file.name +
              ' (zip: ' +
              (zipResult.pointCount ? zipResult.pointCount + (zipResult.pointCount === 1 ? ' point merged' : ' points merged') : 'combined file') +
              (zipResult.overCap ? '; over 50 MB: Trend Graph only, no daily summary' : '') +
              ')';
          btPreviewColumns(zipResult.text, file.name, zipResult);
        },
        function (err) {
          if (nameEl) nameEl.textContent = 'Could not read the zip: ' + err.message;
        },
      );
    };
    reader.readAsArrayBuffer(file);
    return;
  }
  reader.onload = function (e) {
    var text = e.target.result;
    if (nameEl) nameEl.textContent = file.name + ' (' + (text.length / 1024).toFixed(1) + ' KB)';
    btPreviewColumns(text, file.name);
  };
  reader.readAsText(file);
}

/**
 * Fix A (backlog 7687ce58): derive an Equipment/System Tag candidate from
 * the common leading-token prefix shared across the CSV's data column
 * headers (WebCTRL multi-point format is "[Equipment] [Point] (Unit)", e.g.
 * "AHU-1 OAT (F)" / "Zone 101 Temp (F)"). Only trusts a prefix that (a)
 * looks like an equipment/zone identifier (letters+digits, e.g. "AHU-1",
 * "VAV12", or a two-token "Zone 101" style id) and (b) covers at least half
 * of the data columns — anything short of that is left blank rather than
 * guessed. A real WebCTRL export can legitimately mix more than one
 * equipment/zone group in one file; the dominant group is returned as
 * `tag`, and any other identifier-like prefixes found are returned in
 * `otherPrefixes` so the modal can show a non-blocking note instead of
 * silently ignoring them.
 */
function btDeriveEquipTag(columns) {
  var counts = {};
  var order = [];
  var dataColCount = 0;

  columns.forEach(function (col) {
    if (col.detected === 'timestamp') return;
    dataColCount++;
    var raw = (col.raw || '').trim();
    if (!raw) return;
    var stripped = raw.replace(/\s*\([^)]*\)\s*$/, '').trim(); // drop trailing "(Unit)"
    var tokens = stripped.split(/\s+/).filter(Boolean);
    if (!tokens.length) return;

    var prefix = tokens[0];
    var isTagLike = /^[A-Za-z]{2,8}-?\d{1,4}[A-Za-z]?$/.test(prefix);
    if (!isTagLike && tokens.length > 1 && /^[A-Za-z]{2,8}$/.test(tokens[0]) && /^\d{1,4}$/.test(tokens[1])) {
      prefix = tokens[0] + ' ' + tokens[1]; // e.g. "Zone 101"
      isTagLike = true;
    }
    if (!isTagLike) return;

    if (!counts[prefix]) {
      counts[prefix] = 0;
      order.push(prefix);
    }
    counts[prefix]++;
  });

  if (!order.length || !dataColCount) return { tag: null, otherPrefixes: [] };

  order.sort(function (a, b) {
    return counts[b] - counts[a];
  });
  var top = order[0];
  if (counts[top] / dataColCount < 0.5) return { tag: null, otherPrefixes: [] };

  return { tag: top, otherPrefixes: order.slice(1) };
}

var _btAutoFill = { building: '', equip: '' }; // the values this code filled, so a new file may replace them but never a user's choice

/** Fill Building and Equipment from the file (btDeriveTrendIdentity). The user can change both; a user's choice is kept. */
function btApplyTrendIdentity(parsed, fileName, zipResult) {
  var bldgSel = document.getElementById('bt-bldg-sel');
  var equipInput = document.getElementById('bt-equip-tag');
  if (!bldgSel || !equipInput) return;
  var projId = (document.getElementById('bt-proj-sel') || {}).value;
  var matrix = projId && typeof emLoadMatrix === 'function' ? emLoadMatrix(projId) : null;

  // Drop the building this code added for the last file, then list the project's own buildings
  Array.prototype.slice.call(bldgSel.options).forEach(function (o) {
    if (o.getAttribute('data-from-file')) {
      if (bldgSel.value === o.value) bldgSel.value = '';
      bldgSel.removeChild(o);
    }
  });
  var buildings = Array.prototype.slice
    .call(bldgSel.options)
    .filter(function (o) {
      return o.value;
    })
    .map(function (o) {
      return { id: o.value, name: o.textContent };
    });
  var id = btDeriveTrendIdentity(parsed, fileName, { buildings: buildings, matrixRows: (matrix && matrix.rows) || [] });

  var notes = [];
  var bldgFree = !bldgSel.value || bldgSel.value === _btAutoFill.building;
  if (bldgFree) {
    var bldgValue = id.buildingId;
    if (!bldgValue && id.buildingName) {
      bldgValue = id.buildingName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'building';
      var added = document.createElement('option');
      added.value = bldgValue;
      added.textContent = id.buildingName;
      added.setAttribute('data-from-file', '1');
      bldgSel.appendChild(added);
    }
    bldgSel.disabled = false;
    bldgSel.value = bldgValue || '';
    _btAutoFill.building = bldgSel.value;
    var bldgWhere = {
      matrix: 'matches the Equipment Matrix',
      path: 'is named in the path in the file',
      site: 'is named in the file header',
      project: 'is the only building in this project',
    }[id.buildingSource];
    notes.push(
      bldgWhere
        ? 'Building "' + id.buildingName + '" ' + bldgWhere + (id.buildingId ? '.' : ' and is not in the project yet; it is added.')
        : 'The file names no building. Choose one.',
    );
  }
  var equipFree = !equipInput.value.trim() || equipInput.value === _btAutoFill.equip;
  if (equipFree) {
    equipInput.value = id.equipName;
    _btAutoFill.equip = id.equipName;
    var equipWhere = {
      matrix: 'matches the Equipment Matrix',
      path: 'is named in the path in the file',
      columns: 'is the prefix of the column names',
      file: 'comes from the file name',
      default: 'is a default name because the file names no equipment',
    }[id.equipSource];
    notes.push('Equipment "' + id.equipName + '" ' + equipWhere + '.');
  }
  if (zipResult && zipResult.otherUnits && zipResult.otherUnits.length) {
    notes.push(
      'The zip also holds ' +
        zipResult.otherUnits.length +
        ' other unit(s) that are not imported: ' +
        zipResult.otherUnits.join('; ') +
        '.',
    );
  }
  if (zipResult && zipResult.notRead && zipResult.notRead.length) {
    notes.push(
      'The zip holds ' +
        zipResult.notRead.length +
        ' point(s) with no sample (no trend data, no fault of the unit): ' +
        zipResult.notRead
          .map(function (n) {
            return n.path + ' (' + n.reason.replace(/\.$/, '') + ')';
          })
          .join('; ') +
        '.',
    );
  }
  var idNote = document.getElementById('bt-identity-note');
  if (idNote) {
    idNote.textContent = notes.join(' ');
    idNote.style.display = notes.length ? '' : 'none';
  }
  var noteEl = document.getElementById('bt-equip-tag-note');
  if (noteEl) {
    if (equipFree && id.otherPrefixes.length) {
      noteEl.textContent =
        'Also found: ' + id.otherPrefixes.join(', ') + ' — imported under ' + id.equipName + '; import separately if needed.';
      noteEl.style.display = '';
    } else {
      noteEl.style.display = 'none';
      noteEl.textContent = '';
    }
  }
  btPopulateEquipDatalist();
}

/**
 * The units of a read file that carry a path, for the routing rule (btTzPlanUnits): { units: [{ unitPath, series }], pathless: [unit name] }.
 * A WebCTRL trend zip: every unit path of the zip. A PulseForge file: the units whose name holds a path (">= 2 parts"). Any other file: null.
 */
function btImportUnitsOf(parsed, zipResult) {
  if (zipResult && zipResult.units) {
    return {
      units: zipResult.units.map(function (u) {
        return { unitPath: u.unitPath, series: u.series };
      }),
      pathless: [],
    };
  }
  if (parsed && parsed.format === 'pulseforge') {
    var found = { units: [], pathless: [] };
    parsed.pf.units.forEach(function (u) {
      if (btSplitTrendPath(u.label).length >= 2) found.units.push({ unitPath: u.label, series: u.points });
      else found.pathless.push(u.label);
    });
    return found;
  }
  return null;
}

/**
 * The Trend Graphs page window: route the units of the file to the project of their Equipment Matrix (btTzPlanUnits, the loader's rule).
 * Returns true when the file is routed (the project, building and equipment questions are hidden). Otherwise the window keeps the project
 * question for this file and says why.
 */
function btImportRouteSetup(parsed, zipResult) {
  _btRoute = null;
  var noteEl = document.getElementById('bt-route-note');
  var listEl = document.getElementById('bt-route-list');
  function showRouted(routed) {
    ['bt-row-proj', 'bt-row-bldg', 'bt-row-equip', 'bt-col-preview'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el && routed) el.style.display = 'none';
      else if (el && id !== 'bt-col-preview') el.style.display = '';
    });
    if (listEl) listEl.style.display = routed ? '' : 'none';
  }
  function say(text) {
    if (!noteEl) return;
    noteEl.textContent = text;
    noteEl.style.display = text ? '' : 'none';
  }
  say('');
  showRouted(false);
  if (!_btImportFromMainPage) return false;
  var found = btImportUnitsOf(parsed, zipResult);
  if (!found) {
    say('This file holds one unit for one project, so the project cannot come from an Equipment Matrix. Choose the project.');
    return false;
  }
  if (!found.units.length) {
    say('No unit name in this file holds a path, so no unit can be matched to an Equipment Matrix. Choose the project.');
    return false;
  }
  var contexts;
  try {
    btTzLearnUnits(found.units);
    contexts = btTzContexts();
  } catch (e) {
    _btRoute = { error: e.message };
    if (listEl) listEl.innerHTML = '<div style="font-size:12px;color:var(--amber);">' + _escHtml(e.message) + '</div>';
    showRouted(true);
    return true;
  }
  var plan = btTzPlanUnits(found.units, contexts);
  found.pathless.forEach(function (label) {
    plan.unmatched.push({ unitPath: label, reason: 'The unit name holds no path, so no project can be found: not loaded' });
  });
  _btRoute = { plan: plan, parsed: parsed, zipResult: zipResult };
  var cell = 'padding:7px 10px;border-right:1px solid var(--border);border-bottom:1px solid var(--border);';
  var head = 'padding:8px 10px;text-align:left;color:var(--text3);font-weight:500;background:var(--s1);border-right:1px solid var(--border);border-bottom:1px solid var(--border2);';
  var rows = [];
  var storedCount = 0;
  plan.projects.forEach(function (proj) {
    proj.matched.forEach(function (m) {
      storedCount++;
      rows.push(
        '<tr><td style="' + cell + 'color:var(--text);">' + _escHtml(m.unitPath) + '</td><td style="' + cell + 'color:var(--text);">' + _escHtml(proj.projName) +
          '</td><td style="' + cell + 'color:var(--text2);">Will be stored</td></tr>',
      );
    });
  });
  plan.unmatched.forEach(function (u) {
    rows.push(
      '<tr><td style="' + cell + 'color:var(--text);">' + _escHtml(u.unitPath) + '</td><td style="' + cell + '"></td><td style="' + cell + 'color:var(--amber);">' + _escHtml(u.reason) + '</td></tr>',
    );
  });
  if (listEl) {
    listEl.innerHTML =
      '<div style="font-size:12px;color:var(--text2);margin-bottom:6px;">Each unit is stored in the project whose Equipment Matrix holds it: ' +
      storedCount + (storedCount === 1 ? ' unit in ' : ' units in ') + plan.projects.length + (plan.projects.length === 1 ? ' project, ' : ' projects, ') + plan.unmatched.length + ' not loaded. Trend Graph only: the project\'s own BAS Trends import makes the Health Score.</div>' +
      '<div style="max-height:220px;overflow-y:auto;border:1px solid var(--border);border-radius:6px;"><table id="bt-route-table" style="width:100%;border-collapse:separate;border-spacing:0;font-size:12px;"><thead><tr><th style="' +
      head + '">Unit</th><th style="' + head + '">Project</th><th style="' + head + '">Result</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>' +
      btTzChoiceHtml(btTzChoiceNames(plan.unmatched), 'window');
  }
  showRouted(true);
  return true;
}

/** The project's own BAS Trends import (one project open): a unit that belongs to another project's Equipment Matrix is listed with that project (flag). */
function btImportOtherProjectNote(parsed, zipResult) {
  var noteEl = document.getElementById('bt-route-note');
  var openProjId = window._activeProjId;
  if (!noteEl || _btImportFromMainPage || !openProjId) return;
  var found = btImportUnitsOf(parsed, zipResult);
  if (!found) return;
  var units = found.units;
  if (zipResult && zipResult.units) {
    units = units.filter(function (u) {
      return u.unitPath === zipResult.unitPath; // a zip stores its main unit in the open project
    });
  }
  var contexts;
  try {
    contexts = btTzContexts();
  } catch (e) {
    return;
  }
  var lines = [];
  btTzPlanUnits(units, contexts).projects.forEach(function (proj) {
    if (String(proj.projId) === String(openProjId)) return;
    proj.matched.forEach(function (m) {
      lines.push('"' + m.unitPath + '" belongs to project ' + proj.projName);
    });
  });
  if (!lines.length) return;
  noteEl.textContent = 'Check the project: ' + lines.join('; ') + ' (Equipment Matrix). Import it from the Trend Graphs page to store it there.';
  noteEl.style.display = '';
}

function btPreviewColumns(csvText, fileName, zipResult) {
  var parsed;
  try {
    parsed = btParseCSV(csvText);
  } catch (e) {
    showToast('CSV parse error: ' + e.message, 'error');
    return;
  }

  _btParsedPreview = { text: csvText, parsed: parsed, zipSeries: zipResult && zipResult.series, zipOverCap: !!(zipResult && zipResult.overCap) };

  var tbody = document.getElementById('bt-col-tbody');
  if (!tbody) return;

  if (btImportRouteSetup(parsed, zipResult)) {
    btCheckImportReady();
    return;
  }

  // Every point type the matcher can name (BT_POINT_LABELS is the one list), plus the two choices around them.
  var pointTypeOptions = ['(not used)', 'timestamp'].concat(Object.keys(BT_POINT_LABELS));

  btApplyTrendIdentity(parsed, fileName, zipResult);
  btImportOtherProjectNote(parsed, zipResult);

  if (parsed.format === 'pulseforge') {
    // PulseForge file: the units come from the column names; the list shows each point with its first and last value
    var equipInput = document.getElementById('bt-equip-tag');
    var unitLabels = parsed.pf.units.map(function (u) {
      return u.label;
    });
    if (equipInput) {
      equipInput.value = unitLabels.join(', ');
      equipInput.disabled = true;
    }
    var idNote = document.getElementById('bt-identity-note');
    if (idNote) {
      idNote.textContent = 'PulseForge trend file: ' + unitLabels.length + ' unit(s), read from the column names. It opens in the Trend Graph tab.';
      idNote.style.display = '';
    }
    var pfRows = [];
    parsed.columns.forEach(function (col) {
      if (!col.pfPoint) return;
      var pt = col.pfPoint;
      pfRows.push(
        '<tr style="border-bottom:1px solid var(--border);"><td style="padding:7px 10px;color:var(--text);">' + _escHtml(col.pfUnit + ' / ' + pt.name) + '</td>' +
          '<td style="padding:7px 10px;color:var(--text2);">' + pt.t.length.toLocaleString() + ' values' +
          (pt.bad ? ' <span style="color:var(--warn);">(' + pt.bad.toLocaleString() + ' not numbers, not drawn)</span>' : '') + '</td>' +
          '<td style="padding:7px 10px;color:var(--text2);">' + btGMdy(pt.t[0]) + ' - ' + btGMdy(pt.t[pt.t.length - 1]) + '</td></tr>',
      );
    });
    (parsed.pf.emptyPoints || []).forEach(function (ep) {
      pfRows.push(
        '<tr style="border-bottom:1px solid var(--border);"><td style="padding:7px 10px;color:var(--text);">' + _escHtml(ep.unit + ' / ' + ep.name) + '</td>' +
          '<td colspan="2" style="padding:7px 10px;color:var(--warn);">No number in the file' + (ep.bad ? ' (' + ep.bad.toLocaleString() + ' text values)' : '') +
          ': nothing to draw</td></tr>',
      );
    });
    tbody.innerHTML = pfRows.join('');
    var pfPreview = document.getElementById('bt-col-preview');
    if (pfPreview) pfPreview.style.display = '';
    btCheckImportReady();
    return;
  }
  var tagInput = document.getElementById('bt-equip-tag');
  if (tagInput) tagInput.disabled = false; // a PulseForge file before this one locked the field

  var rows = [];
  parsed.columns.forEach(function (col) {
    if (col.detected === 'timestamp' || col.empty) return; // skip the timestamp column and columns with no numbers
    var optHtml = pointTypeOptions
      .map(function (o) {
        var sel2 = o === col.detected || (o === '(not used)' && !col.detected) ? 'selected' : '';
        var label = o === '(not used)' ? '(not used)' : btPointLabel(o);
        return '<option value="' + o + '" ' + sel2 + '>' + label + '</option>';
      })
      .join('');

    var detected = btPointLabel(col.detected);
    var detColor = col.detected ? 'var(--green)' : 'var(--text3)';

    rows.push(
      [
        '<tr style="border-bottom:1px solid var(--border);">',
        '<td style="padding:7px 10px;color:var(--text);">' + _escHtml(col.raw || '') + '</td>',
        '<td style="padding:7px 10px;color:' + detColor + ';">' + detected + '</td>',
        '<td style="padding:7px 10px;">',
        '<select data-col-idx="' + col.index + '" class="bt-col-override" ',
        'style="background:var(--s3);border:1px solid var(--border);border-radius:4px;color:var(--text);padding:4px 6px;font-size:11px;">',
        optHtml,
        '</select>',
        '</td>',
        '</tr>',
      ].join(''),
    );
  });

  tbody.innerHTML = rows.join('');

  var colPreview = document.getElementById('bt-col-preview');
  if (colPreview) colPreview.style.display = '';

  // Enable import button if we have enough data
  btCheckImportReady();
}

function btCheckImportReady() {
  var projId = (document.getElementById('bt-proj-sel') || {}).value;
  var bldgId = (document.getElementById('bt-bldg-sel') || {}).value;
  var equipTag = ((document.getElementById('bt-equip-tag') || {}).value || '').trim();
  var hasFile = !!_btParsedPreview;
  var btn = document.getElementById('bt-import-btn');
  if (!btn) return;
  if (_btRoute) {
    var routedReady = !!(hasFile && _btRoute.plan && _btRoute.plan.projects.length);
    btn.disabled = !routedReady;
    btn.style.opacity = routedReady ? '1' : '0.5';
    return;
  }
  var isPf = hasFile && _btParsedPreview.parsed && _btParsedPreview.parsed.format === 'pulseforge';
  var ready = projId && bldgId && (equipTag || isPf) && hasFile;
  btn.disabled = !ready;
  btn.style.opacity = ready ? '1' : '0.5';

  // Near-duplicate tag warning (normalize the same way btRunImport does)
  var warnEl = document.getElementById('bt-equip-tag-warn');
  if (warnEl) {
    warnEl.style.display = 'none';
    warnEl.textContent = '';
    if (equipTag && projId) {
      var normalizedTyped = equipTag.toUpperCase().replace(/\s+/g, '-');
      var basData = btGetData(projId);
      var bldgMap = (basData && basData.buildings) || {};
      var bldgsToCheck = bldgId && bldgMap[bldgId] ? [bldgMap[bldgId]] : Object.values(bldgMap);
      var existingTags = [];
      bldgsToCheck.forEach(function (b) {
        Object.keys(b.equipment || {}).forEach(function (t) {
          existingTags.push(t);
        });
      });
      var matches = existingTags.filter(function (t) {
        return (
          t.toUpperCase() !== normalizedTyped &&
          (t.toUpperCase().indexOf(normalizedTyped) !== -1 || normalizedTyped.indexOf(t.toUpperCase()) !== -1)
        );
      });
      if (matches.length > 0) {
        warnEl.textContent = 'Warning: similar tag already exists — ' + matches.join(', ');
        warnEl.style.display = '';
      }
    }
  }
}

/** Store a routed file (Trend Graphs page): btTzStorePlan, ONE write per project, then the page redraws. */
function btRunRoutedImport() {
  var plan = _btRoute && _btRoute.plan;
  if (!plan || !plan.projects.length) return;
  var importBtn = document.getElementById('bt-import-btn');
  importBtn.disabled = true;
  importBtn.textContent = 'Importing...';
  var progressWrap = document.getElementById('bt-progress-wrap');
  if (progressWrap) progressWrap.style.display = '';
  btTzStorePlan(plan, function (pct, msg) {
    var bar = document.getElementById('bt-progress-bar');
    var msgEl = document.getElementById('bt-progress-msg');
    if (bar) bar.style.width = pct + '%';
    if (msgEl) msgEl.textContent = msg;
  }).then(
    function (stored) {
      var resultEl = document.getElementById('bt-import-result');
      if (resultEl) {
        var perProject = plan.projects
          .map(function (proj) {
            return _escHtml(proj.projName) + ': ' + proj.matched.length + (proj.matched.length === 1 ? ' unit' : ' units');
          })
          .join('; ');
        resultEl.style.display = '';
        resultEl.innerHTML =
          '<div style="background:var(--s1);border:1px solid var(--border);border-radius:8px;padding:16px;">' +
          '<div style="font-size:14px;font-weight:600;color:var(--green);margin-bottom:8px;">&#10003; Import Complete</div>' +
          '<div style="font-size:13px;color:var(--text2);margin-bottom:4px;"><strong>' + stored.units + '</strong> units, <strong>' + stored.points + '</strong> points, ' +
          stored.samples.toLocaleString() + ' values</div>' +
          '<div style="font-size:12px;color:var(--text3);">' + perProject + '. The Trend Graphs page shows it.</div>' +
          (plan.unmatched.length ? '<div style="font-size:12px;color:var(--amber);margin-top:6px;">Not loaded: ' + plan.unmatched.length + (plan.unmatched.length === 1 ? ' unit' : ' units') + ', listed above.</div>' : '') +
          '</div>';
      }
      importBtn.textContent = 'Done';
      importBtn.disabled = false;
      importBtn.onclick = function () {
        btCloseImportModal();
      };
      showToast(stored.points + ' trend points imported for the Trend Graph', 'success');
      btRenderTrendGraphsPage();
    },
    function (e) {
      showToast('Import failed: ' + (e && e.message ? e.message : String(e)), 'error');
      importBtn.textContent = 'Import';
      importBtn.disabled = false;
    },
  );
}

function btRunImport() {
  if (!_btParsedPreview) {
    showToast('No CSV loaded.', 'error');
    return;
  }

  if (_btRoute) {
    btRunRoutedImport();
    return;
  }

  var projId = document.getElementById('bt-proj-sel').value;
  var bldgSel = document.getElementById('bt-bldg-sel');
  var bldgId = bldgSel.value;
  var bldgName = bldgSel.options[bldgSel.selectedIndex] ? bldgSel.options[bldgSel.selectedIndex].text : bldgId;
  var equipTag = document.getElementById('bt-equip-tag').value.trim().toUpperCase().replace(/\s+/g, '-');
  var isPulseForge = _btParsedPreview.parsed && _btParsedPreview.parsed.format === 'pulseforge';

  if (!projId || !bldgId || (!equipTag && !isPulseForge)) {
    showToast('Please fill in project, building, and equipment tag.', 'error');
    return;
  }

  // Collect column overrides
  var overrides = {};
  document.querySelectorAll('.bt-col-override').forEach(function (sel2) {
    var idx = parseInt(sel2.getAttribute('data-col-idx'));
    var val = sel2.value;
    overrides[idx] = val === '(not used)' ? null : val;
  });

  // Use default occupied schedule (Mon–Fri 06:00–18:00)
  var schedule = BT_DEFAULT_SCHEDULE;

  // Disable controls during import
  document.getElementById('bt-import-btn').disabled = true;
  document.getElementById('bt-import-btn').textContent = 'Importing...';
  var progressWrap = document.getElementById('bt-progress-wrap');
  if (progressWrap) progressWrap.style.display = '';

  var importCallbacks = {
    onProgress: function (pct, msg) {
      var bar = document.getElementById('bt-progress-bar');
      var msgEl = document.getElementById('bt-progress-msg');
      if (bar) bar.style.width = pct + '%';
      if (msgEl) msgEl.textContent = msg;
    },
    onComplete: function (result) {
      var resultEl = document.getElementById('bt-import-result');
      if (result.format === 'pulseforge') {
        if (resultEl) {
          resultEl.style.display = '';
          resultEl.innerHTML =
            '<div style="background:var(--s1);border:1px solid var(--border);border-radius:8px;padding:16px;">' +
            '<div style="font-size:14px;font-weight:600;color:var(--green);margin-bottom:8px;">&#10003; Import Complete</div>' +
            '<div style="font-size:13px;color:var(--text2);margin-bottom:4px;"><strong>' + result.units + '</strong> units, <strong>' + result.points +
            '</strong> points, ' + result.samples.toLocaleString() + ' values</div>' +
            '<div style="font-size:12px;color:var(--text3);">Data range: ' + btGMdy(result.first) + ' - ' + btGMdy(result.last) +
            (_btImportFromMainPage ? '. The Trend Graphs page shows it.' : '. Open the Trend Graph tab to see it.') + '</div>' +
            (result.badCells || result.emptyPoints
              ? '<div style="font-size:12px;color:var(--warn);margin-top:6px;">Not drawn: ' + (result.badCells || 0).toLocaleString() +
                ' values that are not numbers' + (result.emptyPoints ? ', and ' + result.emptyPoints + ' point(s) with no number' : '') +
                '.</div>'
              : '') +
            (result.notShared && result.notShared.length
              ? '<div style="font-size:12px;color:var(--warn);margin-top:6px;">Not shared (kept in this browser only): ' +
                _escHtml(result.notShared.map(function (n) { return n.unit + ' (' + n.reason + ')'; }).join('; ')) + '.</div>'
              : '') +
            '</div>';
        }
        var pfBtn = document.getElementById('bt-import-btn');
        if (pfBtn) {
          pfBtn.textContent = 'Done';
          pfBtn.disabled = false;
          pfBtn.onclick = function () {
            btCloseImportModal();
          };
        }
        showToast(result.points + ' trend points imported for the Trend Graph', 'success');
        if (_btImportFromMainPage) {
          btRenderTrendGraphsPage();
          return;
        }
        _btSubtab = 'graph';
        if (typeof btRenderView === 'function') btRenderView(window._activeProjId);
        return;
      }
      if (resultEl) {
        resultEl.style.display = '';
        var faultSummary = [];
        if (result.faultsDetected.afterHours > 0.5)
          faultSummary.push(btRound(result.faultsDetected.afterHours, 1) + ' hours after-hours operation');
        if (result.faultsDetected.shc > 0.5)
          faultSummary.push(btRound(result.faultsDetected.shc, 1) + ' hours simultaneous heating and cooling');
        if (result.faultsDetected.economizer > 0.5)
          faultSummary.push(btRound(result.faultsDetected.economizer, 1) + ' hours economizer fault');

        resultEl.innerHTML = [
          '<div style="background:var(--s1);border:1px solid var(--border);border-radius:8px;padding:16px;">',
          '<div style="font-size:14px;font-weight:600;color:var(--green);margin-bottom:8px;">&#10003; Import Complete</div>',
          '<div style="font-size:13px;color:var(--text2);margin-bottom:4px;">',
          '<strong>' + result.imported + '</strong> days imported',
          ' (' + result.rows.toLocaleString() + ' rows, ' + result.format + ' format)',
          '</div>',
          result.startDate
            ? '<div style="font-size:12px;color:var(--text3);">Date range: ' +
              result.startDate +
              ' to ' +
              result.endDate +
              '</div>'
            : '',
          result.graphPoints
            ? '<div style="font-size:12px;color:var(--text3);">Trend Graph: ' +
              result.graphPoints +
              ' points, ' +
              result.graphSamples.toLocaleString() +
              ' values' +
              (result.graphBad ? '; ' + result.graphBad.toLocaleString() + ' rows with no number (log notes) are not drawn' : '') +
              '</div>'
            : '',
          faultSummary.length > 0
            ? '<div style="font-size:12px;color:var(--amber);margin-top:6px;">Faults detected: ' +
              faultSummary.join(', ') +
              '</div>'
            : '<div style="font-size:12px;color:var(--green);margin-top:6px;">No significant faults detected.</div>',
          '</div>',
        ].join('');
      }
      var btn = document.getElementById('bt-import-btn');
      if (btn) {
        btn.textContent = 'Done';
        btn.disabled = false;
        btn.onclick = function () {
          btCloseImportModal();
        };
      }
      showToast(result.imported + ' days of BAS data imported for ' + equipTag, 'success');
      // Refresh BAS view if open
      if (typeof btRenderView === 'function') btRenderView(window._activeProjId);
    },
    onError: function (msg) {
      showToast('Import failed: ' + msg, 'error');
      var btn = document.getElementById('bt-import-btn');
      if (btn) {
        btn.textContent = 'Import';
        btn.disabled = false;
      }
    },
  };
  var zipSeries = _btParsedPreview.zipSeries;
  if (zipSeries && _btParsedPreview.zipOverCap) {
    // Over the 50 MB cap: the points go to the Trend Graph one file at a time; no daily summary is made
    btImportTrendZipGraph(zipSeries, projId, bldgId, bldgName, equipTag, importCallbacks);
    return;
  }
  if (zipSeries) {
    // A zip also feeds the Trend Graph: after the daily summary is stored, the same points are stored as samples
    var dailyDone = importCallbacks.onComplete;
    importCallbacks.onComplete = function (dailyResult) {
      btImportTrendZipGraph(zipSeries, projId, bldgId, bldgName, equipTag, {
        onProgress: function () {},
        onComplete: function (graphResult) {
          dailyResult.graphPoints = graphResult.points;
          dailyResult.graphSamples = graphResult.samples;
          dailyResult.graphBad = graphResult.badCells;
          dailyDone(dailyResult);
        },
        onError: function (msg) {
          showToast('The Trend Graph samples were not stored: ' + msg, 'error');
          dailyDone(dailyResult);
        },
      });
    };
  }
  btImportCSV(_btParsedPreview.text, projId, bldgId, bldgName, equipTag, schedule, overrides, importCallbacks);
}

/* ── BAS TRENDS VIEW — Phase 2 ────────────────────────────────────────────────── */

// The tab the user chose: 'health' | 'faults' | 'timeline' | 'oat' | 'savings' | 'graph' | 'billcorr'. null = none yet: btActiveSubtab gives the first tab with data.
var _btSubtab = null;

// Active building/equipment selection for analytics views
var _btSelBldg = null;
var _btSelEquip = null; // null = all units of the building
var _btHealthMonth = ''; // the month chosen in the Health Score tab ('' = the newest)

// Fault log sort/filter state
var _btFaultSort = { col: 'date', asc: false };
var _btFaultFilter = { type: '', equip: '', dateFrom: '', dateTo: '', status: '' };

/** Initialize the BAS Trends view when first activated */
function btInitView(projId) {
  btRenderView(projId);
}

/** Switch BAS subtab (health | faults) */
function btSwitchSubtab(tab) {
  _btSubtab = tab;
  // Update tab buttons
  var btns = document.querySelectorAll('.bt-stab');
  for (var i = 0; i < btns.length; i++) {
    btns[i].classList.toggle('bt-stab-active', btns[i].getAttribute('data-tab') === tab);
  }
  // Render the selected subtab body
  var projId = window._activeProjId || null;
  if (!projId) return;
  var basData = btGetData(projId);
  btRenderSubtabContent(tab, basData, projId);
}

/** The tab to show: the one the user chose, else Health Score when a unit of the building has daily summaries (CSV import), else Trend Graph (the trend files of the folder hold samples only). */
function btActiveSubtab(bldg) {
  if (_btSubtab) return _btSubtab;
  var units = Object.values((bldg && bldg.equipment) || {});
  return units.some(function (unit) { return Object.keys(unit.days || {}).length > 0; }) ? 'health' : 'graph';
}

/** Render the BAS Trends main view */
function btRenderView(projId) {
  // Resolve projId before any DOM lookup that depends on it
  projId = projId || window._activeProjId || null;

  var container = document.getElementById('ptab-bas-trends');
  if (!container) return;

  var body = document.getElementById('ptab-bas-trends-body-' + projId);
  if (!body) return;

  if (!projId) {
    body.innerHTML =
      '<div style="padding:32px;text-align:center;color:var(--text3);">Select a project from the sidebar to view BAS trend data.</div>';
    return;
  }

  var basData = btGetData(projId);
  var buildings = (basData && basData.buildings) || {};
  var bldgKeys = Object.keys(buildings);

  if (bldgKeys.length === 0) {
    body.innerHTML = [
      '<div style="padding:48px;text-align:center;">',
      '<div style="font-size:32px;margin-bottom:12px;">&#128200;</div>',
      '<div style="font-size:15px;color:var(--text2);margin-bottom:8px;">No BAS trend data imported yet</div>',
      '<div style="font-size:13px;color:var(--text3);margin-bottom:20px;">Import a WebCTRL CSV export to begin analyzing equipment performance.</div>',
      '<button onclick="btOpenImportModal()" style="background:var(--accent);color:#fff;border:none;padding:10px 20px;border-radius:6px;cursor:pointer;font-size:13px;">Import Trend Data</button>',
      '</div>',
    ].join('');
    return;
  }

  // Ensure a building/equipment is selected
  if (!_btSelBldg || !buildings[_btSelBldg]) {
    _btSelBldg = bldgKeys[0];
  }
  var bldg = buildings[_btSelBldg];
  var equipIds = Object.keys(bldg.equipment || {});
  if (_btSelEquip && !bldg.equipment[_btSelEquip]) _btSelEquip = null; // null = all units of the building

  // Build subtab bar
  var activeTab = btActiveSubtab(bldg);
  var tabs = [
    { id: 'health', label: 'Health Score' },
    { id: 'faults', label: 'Faults' },
    { id: 'timeline', label: 'Timeline' },
    { id: 'oat', label: 'Outside Air Chart' },
    { id: 'savings', label: 'Savings' },
    { id: 'graph', label: 'Trend Graph' },
  ];
  var tabHtml = tabs
    .map(function (t) {
      var isActive = activeTab === t.id;
      return (
        '<button class="bt-stab' +
        (isActive ? ' bt-stab-active' : '') +
        '" data-tab="' +
        t.id +
        '" onclick="btSwitchSubtab(\'' +
        t.id +
        '\')">' +
        t.label +
        '</button>'
      );
    })
    .join('');

  // Build building/equipment selector
  var bldgOptHtml = bldgKeys
    .map(function (bk) {
      return (
        '<option value="' +
        bk +
        '"' +
        (bk === _btSelBldg ? ' selected' : '') +
        '>' +
        _escHtml(buildings[bk].name || bk) +
        '</option>'
      );
    })
    .join('');
  var equipOptHtml =
    '<option value="">All units</option>' +
    equipIds
    .map(function (eq) {
      return '<option value="' + _escHtml(eq) + '"' + (eq === _btSelEquip ? ' selected' : '') + '>' + _escHtml(eq) + '</option>';
    })
    .join('');

  // Render skeleton: tab bar + selector + content area
  body.innerHTML = [
    // Subtab bar
    '<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0 12px;padding:0 20px;border-bottom:1px solid var(--border);flex-shrink:0;">',
    '<div id="bt-subtab-bar" style="display:flex;flex-shrink:0;gap:2px;padding:10px 0 0;">' + tabHtml + '</div>',
    // Building/equipment selector in same row as tabs
    '<div style="display:flex;gap:8px;align-items:center;padding:6px 0;min-width:0;">',
    '<button onclick="btOpenImportModal()" style="background:var(--s3);border:1px solid var(--border);color:var(--text);padding:4px 10px;border-radius:6px;cursor:pointer;font-size:12px;">Import Trend Data</button>',
    equipIds.length > 1
      ? '<select id="bt-sel-equip" onchange="btChangeEquip(this.value)" style="background:var(--s3);border:1px solid var(--border);border-radius:6px;color:var(--text);padding:4px 8px;font-size:12px;">' +
        equipOptHtml +
        '</select>'
      : '<span style="font-size:12px;color:var(--text2);">' + _escHtml(equipIds[0] || '') + '</span>',
    bldgKeys.length > 1
      ? '<select id="bt-sel-bldg" onchange="btChangeBldg(this.value)" style="background:var(--s3);border:1px solid var(--border);border-radius:6px;color:var(--text);padding:4px 8px;font-size:12px;">' +
        bldgOptHtml +
        '</select>'
      : '<span style="font-size:12px;color:var(--text3);">' + _escHtml(bldg.name || _btSelBldg) + '</span>',
    '</div>',
    '</div>',
    // Inline styles for subtab buttons
    '<style>',
    '.bt-stab{font-family:var(--font);font-size:12px;font-weight:500;padding:6px 14px;border-radius:6px 6px 0 0;border:none;cursor:pointer;color:var(--text2);background:transparent;border-bottom:2px solid transparent;transition:all 0.13s;}',
    '.bt-stab.bt-stab-active{color:var(--em);border-bottom-color:var(--em);font-weight:600;}',
    '.bt-stab:hover:not(.bt-stab-active){color:var(--text);}',
    '</style>',
    // Content area (filled by subtab renderer)
    '<div id="bt-subtab-body" style="flex:1;overflow-y:auto;min-height:0;"></div>',
  ].join('');

  btRenderSubtabContent(activeTab, basData, projId);
}

// The unit ids the Health Score and Faults tabs show: the unit chosen in the header, else every unit of the building.
function btUnitsInScope(bldg) {
  var equipment = (bldg && bldg.equipment) || {};
  if (_btSelEquip && equipment[_btSelEquip]) return [_btSelEquip];
  return Object.keys(equipment);
}

// The monthly Health Scores of the tab: the stored building scores for all units; the unit's own score (btComputeHealthScore) for one unit.
function btHealthHistoryFor(bldg) {
  var all = bldg.healthHistory || {};
  if (!_btSelEquip || !bldg.equipment || !bldg.equipment[_btSelEquip] || Object.keys(bldg.equipment).length < 2) return all;
  var out = {};
  Object.keys(all).forEach(function (m) {
    var hs = btComputeHealthScore(m, bldg.equipment[_btSelEquip].days || {});
    if (hs) out[m] = hs;
  });
  return out;
}

/** Change selected building */
function btChangeBldg(bldgId) {
  _btSelBldg = bldgId;
  _btSelEquip = null; // reset to all units of the new building
  btRenderView(window._activeProjId);
}

/** Change selected equipment */
function btChangeEquip(equipId) {
  _btSelEquip = equipId || null;
  var projId = window._activeProjId || null;
  if (!projId) return;
  var basData = btGetData(projId);
  btRenderSubtabContent(btActiveSubtab(((basData && basData.buildings) || {})[_btSelBldg]), basData, projId);
}

/** Dispatch to the correct subtab renderer */
function btRenderSubtabContent(tab, basData, projId) {
  var el = document.getElementById('bt-subtab-body');
  if (!el) return;

  var buildings = (basData && basData.buildings) || {};
  var bldg = buildings[_btSelBldg];
  if (!bldg) {
    el.innerHTML = '<div style="padding:32px;text-align:center;color:var(--text3);">No building selected.</div>';
    return;
  }

  if (tab === 'health') {
    el.innerHTML = btBuildHealthScoreHTML(bldg, projId);
  } else if (tab === 'faults') {
    el.innerHTML = btBuildFaultLogHTML(bldg, projId);
  }
}

/* ── HEALTH SCORE SUBTAB ─────────────────────────────────────────────────────── */

/** Score color based on value */
function btScoreColor(score) {
  if (score >= 90) return 'var(--green)';
  if (score >= 70) return 'var(--amber)';
  if (score >= 50) return '#e8720c'; // orange
  return 'var(--red)';
}

/** Grade label for a score */
function btGradeLabel(score) {
  if (score >= 90) return 'EXCELLENT';
  if (score >= 70) return 'GOOD';
  if (score >= 50) return 'FAIR';
  return 'POOR';
}

/** The text of Health Score and Faults when no unit in scope has daily summaries (the trend files of the folder hold samples only): never a score or an hour count of 0 that nothing measured. */
function btNoDailySummaryHTML(what) {
  return (
    '<div style="padding:40px;text-align:center;"><div style="font-size:13px;color:var(--text3);">' +
    what +
    ' for this building. It needs the daily summaries of an imported CSV file. Trend files of the folder are on the Trend Graph tab.</div></div>'
  );
}

/**
 * Build the Health Score subtab HTML for a building.
 * Uses bldg.healthHistory[month] from btComputeHealthScore (Phase 1).
 */
function btBuildHealthScoreHTML(bldg, projId) {
  var healthHistory = btHealthHistoryFor(bldg);
  var months = Object.keys(healthHistory).sort();

  if (months.length === 0) {
    return btNoDailySummaryHTML('No health score');
  }

  // Most recent month
  var latestMonth = _btHealthMonth && healthHistory[_btHealthMonth] ? _btHealthMonth : months[months.length - 1];
  var latest = healthHistory[latestMonth];
  var score = latest.score;
  var grade = btGradeLabel(score);
  var scoreColor = btScoreColor(score);

  // Component config: key, display label, weight, tooltip explanation
  var compConfig = [
    {
      key: 'afterHours',
      label: 'After-Hours Operation',
      weight: '25%',
      tip: 'Equipment running outside scheduled occupied hours. Each hour of unscheduled runtime wastes energy and increases wear.',
    },
    {
      key: 'shc',
      label: 'Simultaneous Heating and Cooling',
      weight: '25%',
      tip: 'Both heating and cooling valves open at the same time. This is direct energy waste caused by poor sequence control.',
    },
    {
      key: 'economizer',
      label: 'Economizer Utilization',
      weight: '20%',
      tip: 'Percentage of eligible hours (outside air below 75°F) when the outside air damper was actually open for free cooling.',
    },
    {
      key: 'setpointAdherence',
      label: 'Setpoint Adherence',
      weight: '15%',
      tip: 'Percentage of occupied hours when the supply air temperature stayed within 5F of its setpoint.',
    },
    {
      key: 'sensorHealth',
      label: 'Sensor Health',
      weight: '10%',
      tip: 'Days with flat-line sensor readings (zero variance or stuck at a fail-safe value like 32F or -40F).',
    },
    {
      key: 'overrideRate',
      label: 'Override Rate',
      weight: '5%',
      tip: 'Hours per day that any point was in manual override. Frequent overrides bypass automatic sequences.',
    },
  ];

  // Each unit's own score under the building score (several units, all units chosen)
  var unitScoresHtml = '';
  if (latest.units && latest.units.length > 1 && !(_btSelEquip && bldg.equipment && bldg.equipment[_btSelEquip])) {
    unitScoresHtml =
      '<div id="bt-unit-scores" style="margin-top:10px;font-size:11px;color:var(--text2);">' +
      '<div style="color:var(--text3);margin-bottom:3px;">Unit scores (weighted by occupied hours)</div>' +
      latest.units
        .map(function (u) {
          return '<div>' + _escHtml(u.equip) + ': <strong>' + u.score + '</strong> ' + _escHtml(u.grade) + ', ' + u.occupiedHours + ' occupied hours</div>';
        })
        .join('') +
      '</div>';
  }

  // Score dial (large number + grade badge)
  var dialHtml = [
    '<div style="text-align:center;padding:24px 16px 16px;">',
    '<div style="font-size:72px;font-weight:700;line-height:1;color:' +
      scoreColor +
      ';" title="Overall health score for ' +
      latestMonth +
      '">' +
      score +
      '</div>',
    '<div style="display:inline-block;margin-top:8px;padding:4px 14px;border-radius:20px;background:' +
      scoreColor +
      ';color:#fff;font-size:11px;font-weight:700;letter-spacing:0.05em;">' +
      grade +
      '</div>',
    '<div style="font-size:12px;color:var(--text3);margin-top:8px;">' +
      latestMonth +
      ' &bull; ' +
      latest.daysWithData +
      ' days of data</div>',
    unitScoresHtml,
    '</div>',
  ].join('');

  // Component progress bars
  var components = latest.components || {};
  var topFault = latest.topFault;
  var compBarsHtml = compConfig
    .map(function (cfg) {
      var comp = components[cfg.key];
      if (!comp) return '';
      var cscore = comp.score;
      var ccolor = btScoreColor(cscore);
      var isTop = cfg.key === topFault;
      var barBorder = isTop ? 'border:1px solid var(--red);' : 'border:1px solid var(--border);';
      return [
        '<div style="padding:10px 14px;' +
          barBorder +
          'border-radius:8px;background:var(--s2);margin-bottom:8px;" title="' +
          cfg.tip +
          '">',
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">',
        '<div style="display:flex;align-items:center;gap:8px;">',
        '<span style="font-size:13px;color:var(--text);">' + cfg.label + '</span>',
        '<span style="font-size:11px;color:var(--text3);">' + cfg.weight + '</span>',
        isTop ? '<span style="font-size:10px;color:var(--red);font-weight:600;">TOP ISSUE</span>' : '',
        '</div>',
        '<span style="font-size:13px;font-weight:600;color:' + ccolor + ';">' + cscore + '</span>',
        '</div>',
        '<div style="background:var(--s1);border-radius:4px;height:6px;overflow:hidden;">',
        '<div style="height:100%;border-radius:4px;background:' +
          ccolor +
          ';width:' +
          cscore +
          '%;transition:width 0.4s;"></div>',
        '</div>',
        '<div style="font-size:11px;color:var(--text3);margin-top:5px;">' + _escHtml(comp.detail || '') + '</div>',
        '</div>',
      ].join('');
    })
    .join('');

  // Top issue callout
  var topIssueHtml = '';
  if (topFault && topFault !== 'none') {
    var topCfg = null;
    for (var ci = 0; ci < compConfig.length; ci++) {
      if (compConfig[ci].key === topFault) {
        topCfg = compConfig[ci];
        break;
      }
    }
    var topComp = components[topFault] || {};
    if (topCfg) {
      topIssueHtml = [
        '<div style="background:var(--s2);border:1px solid var(--red);border-radius:8px;padding:12px 14px;margin-bottom:16px;">',
        '<div style="font-size:12px;font-weight:600;color:var(--red);margin-bottom:4px;">Top Issue: ' +
          topCfg.label +
          '</div>',
        '<div style="font-size:12px;color:var(--text2);">' + _escHtml(topComp.detail || '') + '</div>',
        '<div style="font-size:11px;color:var(--text3);margin-top:4px;">' + topCfg.tip + '</div>',
        '</div>',
      ].join('');
    }
  }

  // 12-month trend line chart (SVG)
  var trendHtml = btBuildTrendSVG(months, healthHistory);

  // Month selector (if multiple months)
  var monthSelectorHtml = '';
  if (months.length > 1) {
    var monthOpts = months
      .slice()
      .reverse()
      .map(function (m) {
        return '<option value="' + m + '"' + (m === latestMonth ? ' selected' : '') + '>' + m + '</option>';
      })
      .join('');
    monthSelectorHtml = [
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;">',
      '<span style="font-size:12px;color:var(--text3);">Viewing month:</span>',
      '<select onchange="btSelectHealthMonth(this.value)" style="background:var(--s3);border:1px solid var(--border);border-radius:6px;color:var(--text);padding:4px 8px;font-size:12px;">',
      monthOpts,
      '</select>',
      '</div>',
    ].join('');
  }

  return [
    '<div style="padding:20px;max-width:900px;">',
    // Score dial card + trend chart (side by side)
    '<div style="display:grid;grid-template-columns:220px 1fr;gap:16px;margin-bottom:16px;">',
    '<div style="background:var(--s2);border:1px solid var(--border);border-radius:var(--r,8px);">',
    dialHtml,
    '</div>',
    // Trend chart card
    '<div style="background:var(--s2);border:1px solid var(--border);border-radius:var(--r,8px);padding:16px;">',
    '<div style="font-size:12px;color:var(--text3);margin-bottom:10px;">12-Month Score Trend</div>',
    trendHtml,
    '</div>',
    '</div>',
    // Month selector
    monthSelectorHtml,
    // Top issue callout
    topIssueHtml,
    // Component bars
    '<div style="font-size:12px;color:var(--text3);margin-bottom:10px;font-weight:500;">Score Components</div>',
    compBarsHtml,
    '</div>',
  ].join('');
}

/**
 * Build 12-month SVG trend line.
 * months: sorted array of 'YYYY-MM' strings
 * healthHistory: { 'YYYY-MM': MonthlyHealthSummary }
 */
function btBuildTrendSVG(months, healthHistory) {
  var W = 480,
    H = 100,
    pad = { l: 30, r: 12, t: 10, b: 22 };
  var plotW = W - pad.l - pad.r;
  var plotH = H - pad.t - pad.b;

  // Use last 12 months
  var displayMonths = months.slice(-12);
  var n = displayMonths.length;
  if (n === 0) return '';

  var scores = displayMonths.map(function (m) {
    return healthHistory[m] ? healthHistory[m].score : null;
  });

  function xPos(i) {
    return pad.l + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  }
  function yPos(s) {
    return pad.t + plotH - (s / 100) * plotH;
  }

  // Y-axis grid lines at 0, 50, 100
  var gridLines = [0, 50, 100]
    .map(function (v) {
      var y = yPos(v);
      return (
        '<line x1="' +
        pad.l +
        '" y1="' +
        y +
        '" x2="' +
        (W - pad.r) +
        '" y2="' +
        y +
        '" stroke="var(--border)" stroke-width="1"/>' +
        '<text x="' +
        (pad.l - 4) +
        '" y="' +
        (y + 4) +
        '" font-size="9" fill="var(--text3)" text-anchor="end">' +
        v +
        '</text>'
      );
    })
    .join('');

  // Polyline segments (colored by score range)
  var segments = '';
  for (var i = 0; i < n - 1; i++) {
    var s1 = scores[i],
      s2 = scores[i + 1];
    if (s1 === null || s2 === null) continue;
    var avg = (s1 + s2) / 2;
    var segColor = btScoreColor(avg);
    segments +=
      '<line x1="' +
      xPos(i) +
      '" y1="' +
      yPos(s1) +
      '" x2="' +
      xPos(i + 1) +
      '" y2="' +
      yPos(s2) +
      '" stroke="' +
      segColor +
      '" stroke-width="2.5" stroke-linecap="round"/>';
  }

  // Dots
  var dots = scores
    .map(function (s, i) {
      if (s === null) return '';
      var cx = xPos(i),
        cy = yPos(s);
      var dcolor = btScoreColor(s);
      return (
        '<circle cx="' +
        cx +
        '" cy="' +
        cy +
        '" r="4" fill="' +
        dcolor +
        '" stroke="var(--s2)" stroke-width="2"><title>' +
        displayMonths[i] +
        ': ' +
        s +
        '</title></circle>'
      );
    })
    .join('');

  // X-axis labels (abbreviated month)
  var monthAbbr = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var xLabels = displayMonths
    .map(function (m, i) {
      var mm = parseInt(m.split('-')[1], 10) - 1;
      var lbl = monthAbbr[mm] || m;
      var x = xPos(i);
      return (
        '<text x="' +
        x +
        '" y="' +
        (H - 4) +
        '" font-size="9" fill="var(--text3)" text-anchor="middle">' +
        lbl +
        '</text>'
      );
    })
    .join('');

  return (
    '<svg width="100%" viewBox="0 0 ' +
    W +
    ' ' +
    H +
    '" style="display:block;overflow:visible;" role="img" aria-label="12-month health score trend">' +
    gridLines +
    segments +
    dots +
    xLabels +
    '</svg>'
  );
}

/** Re-render the health score panel for a selected month */
function btSelectHealthMonth(month) {
  _btHealthMonth = month;
  var projId = window._activeProjId || null;
  if (!projId) return;
  var bldg = (btGetData(projId).buildings || {})[_btSelBldg];
  var el = document.getElementById('bt-subtab-body');
  if (bldg && el) el.innerHTML = btBuildHealthScoreHTML(bldg, projId);
}

/* ── FAULT LOG SUBTAB ────────────────────────────────────────────────────────── */

/**
 * Gather all fault rows from building equipment daily summaries.
 * Returns array of fault row objects suitable for the fault log table.
 */
function btGatherFaultRows(bldg, projId) {
  // Each fault is priced at the kWh rate of its own month (btMonthKwhRate)
  var rateMemo = {};
  var rateFor = function (dateKey) {
    var ym = dateKey.slice(0, 7);
    if (!(ym in rateMemo)) rateMemo[ym] = btMonthKwhRate(projId, _btSelBldg, ym);
    return rateMemo[ym];
  };

  var rows = [];
  var equipment = bldg.equipment || {};
  var unitIds = btUnitsInScope(bldg);

  for (var ui = 0; ui < unitIds.length; ui++) {
    var equipId = unitIds[ui];
    var equip = equipment[equipId];
    var days = equip.days || {};

    for (var dateKey in days) {
      if (!days.hasOwnProperty(dateKey)) continue;
      var day = days[dateKey];
      var faults = day.faults || {};
      var rateInfo = rateFor(dateKey);

      // After-Hours fault
      if (faults.afterHours && faults.afterHours > 0.1) {
        var ahKwh = btRound(btFaultKwh('afterHours', faults.afterHours), 1);
        var ahCost = rateInfo ? btRound(ahKwh * rateInfo.rate, 2) : null;
        rows.push({
          date: dateKey,
          equip: equipId,
          type: 'After-Hours Operation',
          typeKey: 'afterHours',
          hours: faults.afterHours,
          estKwh: ahKwh,
          estCost: ahCost,
          rateInfo: rateInfo,
          status: btGetFaultStatus(projId, _btSelBldg, dateKey, equipId, 'afterHours'),
        });
      }

      // Simultaneous Heating/Cooling fault
      if (faults.shc && faults.shc > 0.1) {
        var shcKwh = btRound(btFaultKwh('shc', faults.shc), 1);
        var shcCost = rateInfo ? btRound(shcKwh * rateInfo.rate, 2) : null;
        rows.push({
          date: dateKey,
          equip: equipId,
          type: 'Simultaneous Heating and Cooling',
          typeKey: 'shc',
          hours: faults.shc,
          estKwh: shcKwh,
          estCost: shcCost,
          rateInfo: rateInfo,
          status: btGetFaultStatus(projId, _btSelBldg, dateKey, equipId, 'shc'),
        });
      }

      // Economizer fault
      if (faults.economizer && faults.economizer > 0.1) {
        var econKwh = btRound(btFaultKwh('economizer', faults.economizer), 1);
        var econCost = rateInfo ? btRound(econKwh * rateInfo.rate, 2) : null;
        rows.push({
          date: dateKey,
          equip: equipId,
          type: 'Economizer Miss',
          typeKey: 'economizer',
          hours: faults.economizer,
          estKwh: econKwh,
          estCost: econCost,
          rateInfo: rateInfo,
          status: btGetFaultStatus(projId, _btSelBldg, dateKey, equipId, 'economizer'),
        });
      }

      // Setpoint Deviation fault
      if (faults.setpointDeviation && faults.setpointDeviation > 0.1) {
        rows.push({
          date: dateKey,
          equip: equipId,
          type: 'Setpoint Deviation',
          typeKey: 'setpointDeviation',
          hours: faults.setpointDeviation,
          estKwh: null,
          estCost: null,
          status: btGetFaultStatus(projId, _btSelBldg, dateKey, equipId, 'setpointDeviation'),
        });
      }

      // Override fault
      if (faults.override && faults.override > 0.1) {
        rows.push({
          date: dateKey,
          equip: equipId,
          type: 'Override Active',
          typeKey: 'override',
          hours: faults.override,
          estKwh: null,
          estCost: null,
          status: btGetFaultStatus(projId, _btSelBldg, dateKey, equipId, 'override'),
        });
      }
    }
  }

  return rows;
}

/**
 * Display lookup of the building's $/kWh ('Electric') or $/therm ('Gas') from the ONE rate function
 * (computeSeasonalBldgRates, computations/rates.js). No rate math here. Returns null when that
 * function has no rate (callers show "rate unavailable").
 */
function btBldgRate(projId, bldgId, commodity) {
  try {
    var r = computeSeasonalBldgRates(projId, bldgId);
    var v = commodity === 'Gas' ? r.thermRate : r.kwhRate;
    return v > 0 ? v : null;
  } catch (e) {
    return null;
  }
}

var BT_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function btMonYear(ym) {
  return BT_MON[parseInt(ym.slice(5, 7), 10) - 1] + ' ' + ym.slice(0, 4);
}

// The electric kWh rate that prices fault kWh of one month: getMonthBillRate (computations/rates.js, registry R3: kWh charges over kWh of the
// month's bills, usage-weighted) of the building's Electric bills of that month (billMonth decides which month a bill is in). A month with no
// bill yet uses the newest month that has one (fallback: true). null when no month has a kWh rate. Never the whole-bill average.
function btMonthKwhRate(projId, bldgId, ym) {
  var bldg = getUDBldg(projId, bldgId);
  if (!bldg) return null;
  var byMonth = {};
  (bldg.meters || []).forEach(function (m) {
    if (m.commodity !== 'Electric') return;
    var bills = m.bills || [];
    bills.forEach(function (b) {
      var mo = billMonth(b, bills);
      if (mo) (byMonth[mo] = byMonth[mo] || []).push(b);
    });
  });
  var rateOf = function (mo) {
    return byMonth[mo] ? getMonthBillRate(byMonth[mo], 'kwh') : 0;
  };
  if (rateOf(ym) > 0) return { rate: rateOf(ym), ym: ym, fallback: false };
  var months = Object.keys(byMonth).sort().reverse();
  for (var i = 0; i < months.length; i++) {
    if (rateOf(months[i]) > 0) return { rate: rateOf(months[i]), ym: months[i], fallback: true };
  }
  return null;
}
// Words for the rate of a month, for example: at the Feb 2026 kWh rate of $0.0521/kWh, or at the rate of the Feb 2026 bill (newest on file).
function btMonthRateLabel(info) {
  if (!info) return '';
  var r = '$' + btRound(info.rate, 5) + '/kWh';
  return info.fallback ? 'at the rate of the ' + btMonYear(info.ym) + ' bill, newest on file: ' + r : 'at the ' + btMonYear(info.ym) + ' kWh rate of ' + r;
}

/**
 * Get the user-set status for a specific fault (stored in localStorage).
 * Returns 'open' | 'acknowledged' | 'resolved'
 */
// The ONE key of a fault's status: building, date, unit and type (the same unit name in two buildings is two units).
function btFaultKey(bldgId, dateKey, equipId, faultType) {
  return [bldgId, dateKey, equipId, faultType].join('|');
}
function btGetFaultStatus(projId, bldgId, dateKey, equipId, faultType) {
  var statuses = sget('en_bas_faultstatus_' + projId, {});
  return statuses[btFaultKey(bldgId, dateKey, equipId, faultType)] || 'open';
}

/** Save a fault status and update the cell in place. Called by a status button; the fault is read from the button's data attributes. */
function btSetFaultStatus(btn) {
  var d = btn.dataset;
  var statuses = sget('en_bas_faultstatus_' + d.proj, {});
  statuses[btFaultKey(d.bldg, d.date, d.equip, d.type)] = d.to;
  sset('en_bas_faultstatus_' + d.proj, statuses);
  var cell = btn.closest('[data-fstatus]');
  if (cell) cell.innerHTML = btFaultStatusBadge(d.to, d.proj, d.bldg, d.date, d.equip, d.type);
}

/** Status badge HTML (values go into data attributes, escaped) */
function btFaultStatusBadge(status, projId, bldgId, dateKey, equipId, faultType) {
  if (status === 'resolved') {
    return '<span style="font-size:11px;color:var(--green);font-weight:500;">Resolved</span>';
  }
  var attrs =
    ' data-proj="' + _escHtml(projId) + '" data-bldg="' + _escHtml(bldgId) + '" data-date="' + _escHtml(dateKey) +
    '" data-equip="' + _escHtml(equipId) + '" data-type="' + _escHtml(faultType) + '"';
  var resolveBtn =
    '<button' + attrs + ' data-to="resolved" onclick="btSetFaultStatus(this)" ' +
    'style="font-size:10px;padding:2px 6px;border-radius:4px;border:1px solid var(--border);background:var(--s3);color:var(--text2);cursor:pointer;">Resolve</button>';
  if (status === 'acknowledged') {
    return '<span style="font-size:11px;color:var(--amber);font-weight:500;margin-right:6px;">Acknowledged</span>' + resolveBtn;
  }
  return (
    '<button' + attrs + ' data-to="acknowledged" onclick="btSetFaultStatus(this)" ' +
    'style="font-size:10px;padding:2px 6px;border-radius:4px;border:1px solid var(--border);background:var(--s3);color:var(--text2);cursor:pointer;margin-right:4px;">Acknowledge</button>' +
    resolveBtn
  );
}

/** Sort fault rows by column */
function btSortFaultRows(rows, col, asc) {
  return rows.slice().sort(function (a, b) {
    var va = a[col],
      vb = b[col];
    if (va === null || va === undefined) va = asc ? Infinity : -Infinity;
    if (vb === null || vb === undefined) vb = asc ? Infinity : -Infinity;
    if (typeof va === 'string') return asc ? va.localeCompare(vb) : vb.localeCompare(va);
    return asc ? va - vb : vb - va;
  });
}

/** Filter fault rows against current filter state */
function btFilterFaultRows(rows, filter) {
  return rows.filter(function (r) {
    if (filter.type && r.typeKey !== filter.type) return false;
    if (filter.equip && r.equip !== filter.equip) return false;
    if (filter.dateFrom && r.date < filter.dateFrom) return false;
    if (filter.dateTo && r.date > filter.dateTo) return false;
    if (filter.status && r.status !== filter.status) return false;
    return true;
  });
}

/** Apply fault log filters from DOM inputs */
function btApplyFaultFilters() {
  _btFaultFilter.type = (document.getElementById('bt-fl-type') || {}).value || '';
  _btFaultFilter.equip = (document.getElementById('bt-fl-equip') || {}).value || '';
  _btFaultFilter.dateFrom = (document.getElementById('bt-fl-from') || {}).value || '';
  _btFaultFilter.dateTo = (document.getElementById('bt-fl-to') || {}).value || '';
  _btFaultFilter.status = (document.getElementById('bt-fl-status') || {}).value || '';
  var projId = window._activeProjId || null;
  if (!projId) return;
  var basData = btGetData(projId);
  var bldg = basData.buildings && basData.buildings[_btSelBldg];
  if (!bldg) return;
  // Re-render table and update count
  var allRows = btGatherFaultRows(bldg, projId);
  var filtered = btFilterFaultRows(allRows, _btFaultFilter);
  var sorted = btSortFaultRows(filtered, _btFaultSort.col, _btFaultSort.asc);
  var tableWrap = document.getElementById('bt-fault-table-wrap');
  if (tableWrap) tableWrap.innerHTML = btBuildFaultTableHTML(sorted, projId);
  var countEl = document.getElementById('bt-fault-count');
  if (countEl) countEl.textContent = filtered.length + ' of ' + allRows.length + ' faults';
}

/** Sort fault log by column (called from th onclick) */
function btSortFaultLog(col) {
  if (_btFaultSort.col === col) {
    _btFaultSort.asc = !_btFaultSort.asc;
  } else {
    _btFaultSort.col = col;
    _btFaultSort.asc = col === 'date'; // date defaults ascending
  }
  var projId = window._activeProjId || null;
  if (!projId) return;
  var basData = btGetData(projId);
  var bldg = basData.buildings && basData.buildings[_btSelBldg];
  if (!bldg) return;
  var allRows = btGatherFaultRows(bldg, projId);
  var filtered = btFilterFaultRows(allRows, _btFaultFilter);
  var sorted = btSortFaultRows(filtered, _btFaultSort.col, _btFaultSort.asc);
  var tableWrap = document.getElementById('bt-fault-table-wrap');
  if (tableWrap) tableWrap.innerHTML = btBuildFaultTableHTML(sorted, projId);
}

/** Build the fault log table HTML from sorted/filtered rows */
function btBuildFaultTableHTML(rows, projId) {
  if (rows.length === 0) {
    return '<div style="padding:24px;text-align:center;font-size:13px;color:var(--text3);">No faults match the current filters.</div>';
  }

  var colDefs = [
    { key: 'date', label: 'Date' },
    { key: 'equip', label: 'Equipment' },
    { key: 'type', label: 'Fault Type' },
    { key: 'hours', label: 'Hours' },
    { key: 'estKwh', label: 'Estimated kWh' },
    { key: 'estCost', label: 'Estimated $' },
    { key: 'status', label: 'Status' },
  ];

  var thHtml = colDefs
    .map(function (c) {
      var arrow = '';
      if (_btFaultSort.col === c.key) arrow = _btFaultSort.asc ? ' &#9650;' : ' &#9660;';
      var sortable = c.key !== 'status';
      var onclick = sortable
        ? ' onclick="btSortFaultLog(\'' +
          c.key +
          '\')" style="cursor:pointer;user-select:none;padding:8px 10px;text-align:left;color:var(--text3);font-weight:500;white-space:nowrap;"'
        : ' style="padding:8px 10px;text-align:left;color:var(--text3);font-weight:500;"';
      return '<th' + onclick + '>' + c.label + arrow + '</th>';
    })
    .join('');

  var trHtml = rows
    .map(function (r) {
      var k = btFaultKey(_btSelBldg, r.date, r.equip, r.typeKey);
      var costStr =
        r.estCost !== null
          ? '$' +
            r.estCost.toFixed(2) +
            '<br><span style="font-size:10px;color:var(--text3);" title="Estimate based on typical HVAC load. Accuracy is approximately plus or minus 25%.">±25%</span>'
          : '—';
      var kwhStr = r.estKwh !== null ? r.estKwh.toFixed(1) : '—';
      var statusHtml =
        '<span data-fstatus="1" id="bt-fstatus-' +
        _escHtml(k) +
        '">' +
        btFaultStatusBadge(r.status, projId, _btSelBldg, r.date, r.equip, r.typeKey) +
        '</span>';
      return [
        '<tr style="border-bottom:1px solid var(--border);">',
        '<td style="padding:7px 10px;font-size:12px;color:var(--text2);white-space:nowrap;">' + r.date + '</td>',
        '<td style="padding:7px 10px;font-size:12px;color:var(--text);">' + _escHtml(r.equip) + '</td>',
        '<td style="padding:7px 10px;font-size:12px;color:var(--text);">' + r.type + '</td>',
        '<td style="padding:7px 10px;font-size:12px;color:var(--text2);">' + btRound(r.hours, 1) + '</td>',
        '<td style="padding:7px 10px;font-size:12px;color:var(--text2);">' + kwhStr + '</td>',
        '<td style="padding:7px 10px;font-size:12px;color:var(--text2);" title="' + _escHtml(r.estCost !== null ? 'Estimated kWh ' + btMonthRateLabel(r.rateInfo) : '') + '">' + costStr + '</td>',
        '<td style="padding:7px 10px;font-size:12px;">' + statusHtml + '</td>',
        '</tr>',
      ].join('');
    })
    .join('');

  return [
    '<table style="width:100%;border-collapse:collapse;font-size:12px;">',
    '<thead style="background:var(--s1);position:sticky;top:0;z-index:var(--z-sticky-head);">',
    '<tr>' + thHtml + '</tr>',
    '</thead>',
    '<tbody>' + trHtml + '</tbody>',
    '</table>',
  ].join('');
}

/**
 * Build the full Fault Log subtab HTML.
 */
function btBuildFaultLogHTML(bldg, projId) {
  var allRows = btGatherFaultRows(bldg, projId);

  // Compute 4 metric cards from all rows (no filter applied to cards)
  var ahHrs = 0,
    shcHrs = 0,
    econHrs = 0,
    spdevHrs = 0;

  for (var ri = 0; ri < allRows.length; ri++) {
    var r = allRows[ri];
    if (r.typeKey === 'afterHours') ahHrs += r.hours;
    else if (r.typeKey === 'shc') shcHrs += r.hours;
    else if (r.typeKey === 'economizer') econHrs += r.hours;
    else if (r.typeKey === 'setpointDeviation') spdevHrs += r.hours;
  }

  // Compute per-month averages from unique days across all equipment
  var allDays = {};
  var equipment = bldg.equipment || {};
  var scopeIds = btUnitsInScope(bldg);
  for (var si = 0; si < scopeIds.length; si++) {
    var edDays = equipment[scopeIds[si]].days || {};
    for (var dk in edDays) {
      if (edDays.hasOwnProperty(dk)) allDays[dk] = true;
    }
  }
  var uniqueDays = Object.keys(allDays).length;
  if (!uniqueDays) return btNoDailySummaryHTML('No fault check');
  var monthsCount = btMonthsCovered(Object.keys(allDays));

  function hrsPerMonth(h) {
    return btRound(h / monthsCount, 1);
  }
  function cardColor(h) {
    if (h > 20) return 'var(--red)';
    if (h > 5) return 'var(--amber)';
    return 'var(--green)';
  }

  var metricCards = [
    {
      label: 'After-Hours',
      hrs: hrsPerMonth(ahHrs),
      tip: 'Average hours per month with the fan running outside scheduled occupied hours.',
    },
    {
      label: 'Simultaneous Heating and Cooling',
      hrs: hrsPerMonth(shcHrs),
      tip: 'Average hours per month with both heating and cooling valves open simultaneously.',
    },
    {
      label: 'Economizer Miss',
      hrs: hrsPerMonth(econHrs),
      tip: 'Average hours per month when the economizer was inactive in eligible conditions (outside air below 75°F).',
    },
    {
      label: 'Setpoint Deviation',
      hrs: hrsPerMonth(spdevHrs),
      tip: 'Average hours per month when supply air temperature exceeded its setpoint by more than 5F.',
    },
  ]
    .map(function (m) {
      var clr = cardColor(m.hrs);
      return [
        '<div style="background:var(--s2);border:1px solid var(--border);border-radius:var(--r,8px);padding:12px;text-align:center;" title="' +
          m.tip +
          '">',
        '<div style="font-size:22px;font-weight:700;color:' + clr + ';">' + m.hrs + '</div>',
        '<div style="font-size:10px;color:var(--text3);margin-top:3px;">hours per month</div>',
        '<div style="font-size:11px;color:var(--text2);margin-top:4px;font-weight:500;">' + m.label + '</div>',
        '</div>',
      ].join('');
    })
    .join('');

  // Fault type filter options
  var typeOptions = [
    { val: '', label: 'All Types' },
    { val: 'afterHours', label: 'After-Hours Operation' },
    { val: 'shc', label: 'Simultaneous Heating and Cooling' },
    { val: 'economizer', label: 'Economizer Miss' },
    { val: 'setpointDeviation', label: 'Setpoint Deviation' },
    { val: 'override', label: 'Override Active' },
  ];
  var typeOptHtml = typeOptions
    .map(function (o) {
      return (
        '<option value="' +
        o.val +
        '"' +
        (_btFaultFilter.type === o.val ? ' selected' : '') +
        '>' +
        o.label +
        '</option>'
      );
    })
    .join('');

  // Equipment filter options
  var equipOpts = '<option value="">All Equipment</option>';
  var optIds = btUnitsInScope(bldg);
  for (var oi = 0; oi < optIds.length; oi++) {
    var eqId = optIds[oi];
    {
      equipOpts +=
        '<option value="' + _escHtml(eqId) + '"' + (_btFaultFilter.equip === eqId ? ' selected' : '') + '>' + _escHtml(eqId) + '</option>';
    }
  }

  // Status filter
  var statusOpts = [
    { val: '', label: 'All Statuses' },
    { val: 'open', label: 'Open' },
    { val: 'acknowledged', label: 'Acknowledged' },
    { val: 'resolved', label: 'Resolved' },
  ]
    .map(function (o) {
      return (
        '<option value="' +
        o.val +
        '"' +
        (_btFaultFilter.status === o.val ? ' selected' : '') +
        '>' +
        o.label +
        '</option>'
      );
    })
    .join('');

  var inputStyle =
    'background:var(--s3);border:1px solid var(--border);border-radius:6px;color:var(--text);padding:4px 8px;font-size:12px;';

  // Build initial table (with current sort/filter)
  var filtered = btFilterFaultRows(allRows, _btFaultFilter);
  var sorted = btSortFaultRows(filtered, _btFaultSort.col, _btFaultSort.asc);
  var initialTable = btBuildFaultTableHTML(sorted, projId);

  return [
    '<div style="padding:20px;">',
    // 4 metric cards
    '<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:20px;">',
    metricCards,
    '</div>',
    '<div id="bt-fault-rate-note" style="font-size:11px;color:var(--text3);margin-bottom:8px;">Estimated $ = estimated kWh x the kWh rate of the fault\'s month (that month\'s electric bills). A month with no bill yet uses the newest bill on file.</div>',
    // Filter bar
    '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px;padding:10px 12px;background:var(--s2);border:1px solid var(--border);border-radius:var(--r,8px);">',
    '<span style="font-size:12px;color:var(--text3);font-weight:500;">Filter:</span>',
    '<select data-ch-filter id="bt-fl-type" onchange="btApplyFaultFilters()" style="' + inputStyle + '">' + typeOptHtml + '</select>',
    '<select data-ch-filter id="bt-fl-equip" onchange="btApplyFaultFilters()" style="' + inputStyle + '">' + equipOpts + '</select>',
    '<select data-ch-filter id="bt-fl-status" onchange="btApplyFaultFilters()" style="' + inputStyle + '">' + statusOpts + '</select>',
    '<input data-ch-filter id="bt-fl-from" type="date" value="' +
      (_btFaultFilter.dateFrom || '') +
      '" onchange="btApplyFaultFilters()" style="' +
      inputStyle +
      '" title="Filter faults on or after this date" />',
    '<input data-ch-filter id="bt-fl-to" type="date" value="' +
      (_btFaultFilter.dateTo || '') +
      '" onchange="btApplyFaultFilters()" style="' +
      inputStyle +
      '" title="Filter faults on or before this date" />',
    '<button onclick="btResetFaultFilters()" style="font-size:11px;padding:4px 10px;border-radius:6px;border:1px solid var(--border);background:var(--s3);color:var(--text2);cursor:pointer;">Clear</button>',
    '<span id="bt-fault-count" style="font-size:11px;color:var(--text3);margin-left:auto;">' +
      filtered.length +
      ' of ' +
      allRows.length +
      ' faults</span>',
    '</div>',
    // Fault table
    '<div id="bt-fault-table-wrap" style="border:1px solid var(--border);border-radius:var(--r,8px);overflow:auto;">',
    initialTable,
    '</div>',
    '</div>',
  ].join('');
}

/** Reset all fault log filters */
function btResetFaultFilters() {
  _btFaultFilter = { type: '', equip: '', dateFrom: '', dateTo: '', status: '' };
  var projId = window._activeProjId || null;
  if (!projId) return;
  var basData = btGetData(projId);
  var bldg = basData.buildings && basData.buildings[_btSelBldg];
  if (!bldg) return;
  // Full re-render to reset all filter controls cleanly
  btRenderSubtabContent('faults', basData, projId);
}

/* ── LOCAL STORAGE SIZE CHECK ────────────────────────────────────────────────── */

function btCheckStorageSize() {
  var total = 0;
  for (var key in localStorage) {
    if (localStorage.hasOwnProperty(key)) {
      total += (localStorage.getItem(key) || '').length * 2;
    }
  }
  return total;
}

/* ── PHASE 3: TIMELINE HEAT MAP + OAT SCATTER CHART ─────────────────────────
   Adds two subtabs to the BAS Trends analysis panel:
     3. Timeline — hourly heat map table for a selected day
     4. OAT Chart — SVG scatter plot of daily metrics vs outdoor air temperature

   Integration: Phase 2 establishes the subtab bar (#bt-subtab-bar) and the
   analysis body (#bt-analysis-body). The Timeline and OAT Chart tabs are in
   Phase 2's tab bar (btRenderView).
   The active equipment context is read from window._btActiveEquip.
   ─────────────────────────────────────────────────────────────────────────── */

/* ── COLOR SCALE ────────────────────────────────────────────────────────────── */

/**
 * Convert a value to a CSS color string using named palette presets.
 *
 * palettes:
 *   'binary'   — gray (off) / green (on), threshold 0.5
 *   'cool'     — white → blue  (min..max)
 *   'heat'     — white → red   (min..max)
 *   'damper'   — white → green (min..max)
 *   'temp'     — blue (#4a9eff) → red (#ff4a4a) over the min..max range
 *   'fault'    — green (clean) / amber (any fault hours)
 *
 * @param {number|null} value
 * @param {number} min
 * @param {number} max
 * @param {string} palette
 * @returns {string} CSS color
 */
function btValueToColor(value, min, max, palette) {
  if (value === null || value === undefined) return 'var(--s1)'; // no data

  if (palette === 'binary') {
    return value > 0.5 ? '#22c55e' : '#6b7280'; // green / gray
  }

  if (palette === 'fault') {
    return value > 0 ? '#f59e0b' : '#22c55e'; // amber / green
  }

  // Normalized position 0..1 (clamp)
  var range = max - min;
  var t = range > 0 ? Math.max(0, Math.min(1, (value - min) / range)) : 0;

  if (palette === 'cool') {
    // white → blue: rgb(255,255,255) → rgb(30,100,255)
    var r = Math.round(255 - t * 225);
    var g = Math.round(255 - t * 155);
    var b = 255;
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  if (palette === 'heat') {
    // white → red: rgb(255,255,255) → rgb(220,38,38)
    var r2 = 255;
    var g2 = Math.round(255 - t * 217);
    var b2 = Math.round(255 - t * 217);
    return 'rgb(' + r2 + ',' + g2 + ',' + b2 + ')';
  }

  if (palette === 'damper') {
    // white → green: rgb(255,255,255) → rgb(34,197,94)
    var r3 = Math.round(255 - t * 221);
    var g3 = Math.round(255 - t * 58);
    var b3 = Math.round(255 - t * 161);
    return 'rgb(' + r3 + ',' + g3 + ',' + b3 + ')';
  }

  if (palette === 'temp') {
    // cold-blue → warm-red: interpolate in RGB
    // cold: rgb(74,158,255)   warm: rgb(255,74,74)
    var r4 = Math.round(74 + t * 181);
    var g4 = Math.round(158 - t * 84);
    var b4 = Math.round(255 - t * 181);
    return 'rgb(' + r4 + ',' + g4 + ',' + b4 + ')';
  }

  return 'var(--s3)'; // fallback
}

/* ── HOURLY BUCKET BUILDER ──────────────────────────────────────────────────── */

/**
 * Build 24 hourly summary objects from raw interval rows for one date.
 * Falls back to the daily summary when raw rows are not available.
 *
 * Returns an array of 24 objects, each: { hour, fanstatus, coolvalve,
 *   heatvalve, oadamper, sat, zonetemp, faultHrs }
 * Any field without data is null.
 *
 * @param {string} dateKey  'YYYY-MM-DD'
 * @param {string} projId
 * @param {string} bldgId
 * @param {string} equipTag
 * @returns {Array}  length 24
 */
function btBuildHourBuckets(dateKey, projId, bldgId, equipTag) {
  // Start with 24 empty bucket objects
  var buckets = [];
  for (var h = 0; h < 24; h++) {
    buckets.push({
      hour: h,
      fanstatus: null,
      coolvalve: null,
      heatvalve: null,
      oadamper: null,
      sat: null,
      zonetemp: null,
      faultHrs: null,
    });
  }

  // Try to build from raw interval rows (last 7 days)
  var rawRows = btGetRaw(bldgId, equipTag);
  var dateRows = [];
  for (var ri = 0; ri < rawRows.length; ri++) {
    var ts = new Date(rawRows[ri].ts);
    if (btDateKey(ts) === dateKey) dateRows.push({ ts: ts, values: rawRows[ri].values });
  }

  if (dateRows.length > 0) {
    // We have raw data — compute per-hour averages
    // We need the columns mapping; retrieve from basData stored points list
    var basData = btGetData(projId);
    var equip =
      basData &&
      basData.buildings &&
      basData.buildings[bldgId] &&
      basData.buildings[bldgId].equipment &&
      basData.buildings[bldgId].equipment[equipTag];

    // Build accumulators per hour per point
    var ptNames = ['fanstatus', 'coolvalve', 'heatvalve', 'oadamper', 'sat', 'zonetemp'];
    var hrAccum = {};
    for (var h2 = 0; h2 < 24; h2++) {
      hrAccum[h2] = {};
      for (var pi = 0; pi < ptNames.length; pi++) {
        hrAccum[h2][ptNames[pi]] = [];
      }
    }

    // For raw rows we don't have the column mapping anymore (it was discarded after import).
    // We can only use stored daily summary point stats to fill buckets when raw lacks structure.
    // Raw rows have {ts, values: {colIdx: num}} but we lost the column type mapping.
    // Therefore: use the daily summary's point averages as a uniform fallback,
    // but show hourly variation from raw if we can infer point types.
    // Since column mapping was discarded, fall through to the daily-summary path.
    dateRows = []; // force fallback below
  }

  // Fallback: use daily summary values distributed uniformly across all 24 hours.
  // This gives a meaningful grid that shows the day's profile even without raw data.
  var basData2 = btGetData(projId);
  var equip2 =
    basData2 &&
    basData2.buildings &&
    basData2.buildings[bldgId] &&
    basData2.buildings[bldgId].equipment &&
    basData2.buildings[bldgId].equipment[equipTag];
  var daySum = equip2 && equip2.days && equip2.days[dateKey];
  if (!daySum) return buckets;

  // Map point names to daily summary keys
  var ptMap2 = {
    fanstatus: daySum.fanstatus && daySum.fanstatus.avg,
    coolvalve: daySum.coolvalve && daySum.coolvalve.avg,
    heatvalve: daySum.heatvalve && daySum.heatvalve.avg,
    oadamper: daySum.oadamper && daySum.oadamper.avg,
    sat: daySum.sat && daySum.sat.avg,
    zonetemp: daySum.zonetemp && daySum.zonetemp.avg,
  };

  // Total fault hours for the day (any fault type)
  var totalFaultHrs = 0;
  var f = daySum.faults || {};
  for (var fk in f) {
    if (f.hasOwnProperty(fk)) totalFaultHrs += f[fk] || 0;
  }
  // Distribute faults across occupied hours
  var occStart = 6; // default
  var occEnd = 18;

  for (var h3 = 0; h3 < 24; h3++) {
    var inOcc = h3 >= occStart && h3 < occEnd;
    buckets[h3].fanstatus = ptMap2.fanstatus != null ? ptMap2.fanstatus : null;
    buckets[h3].coolvalve = ptMap2.coolvalve != null ? ptMap2.coolvalve : null;
    buckets[h3].heatvalve = ptMap2.heatvalve != null ? ptMap2.heatvalve : null;
    buckets[h3].oadamper = ptMap2.oadamper != null ? ptMap2.oadamper : null;
    buckets[h3].sat = ptMap2.sat != null ? ptMap2.sat : null;
    buckets[h3].zonetemp = ptMap2.zonetemp != null ? ptMap2.zonetemp : null;
    // Attribute fault hours proportionally to occupied hours
    buckets[h3].faultHrs = inOcc ? totalFaultHrs / Math.max(1, occEnd - occStart) : 0;
  }

  return buckets;
}

/* ── TIMELINE HEAT MAP ───────────────────────────────────────────────────────── */

/**
 * Render the Timeline subtab into #bt-analysis-body.
 * Expects window._btActiveEquip = { projId, bldgId, equipTag }
 */
function btRenderTimeline() {
  var body = document.getElementById('bt-analysis-body');
  if (!body) return;

  var ctx = window._btActiveEquip || {};
  var projId = ctx.projId;
  var bldgId = ctx.bldgId;
  var equipTag = ctx.equipTag;

  if (!projId || !bldgId || !equipTag) {
    body.innerHTML =
      '<div style="padding:32px;text-align:center;color:var(--text3);">Select equipment in the sidebar to view the timeline.</div>';
    return;
  }

  var basData = btGetData(projId);
  var equip =
    basData &&
    basData.buildings &&
    basData.buildings[bldgId] &&
    basData.buildings[bldgId].equipment &&
    basData.buildings[bldgId].equipment[equipTag];

  if (!equip || !equip.days || Object.keys(equip.days).length === 0) {
    body.innerHTML =
      '<div style="padding:32px;text-align:center;color:var(--text3);">No trend data available for ' +
      _escHtml(equipTag) +
      '.</div>';
    return;
  }

  // Determine default date — most recent day with data
  var allDates = Object.keys(equip.days).sort();
  var activeDate = window._btTimelineDate || allDates[allDates.length - 1];
  // Clamp to valid dates
  if (allDates.indexOf(activeDate) === -1) activeDate = allDates[allDates.length - 1];
  window._btTimelineDate = activeDate;

  var buckets = btBuildHourBuckets(activeDate, projId, bldgId, equipTag);

  // Date picker options
  var dateOpts = allDates
    .map(function (d) {
      return '<option value="' + d + '"' + (d === activeDate ? ' selected' : '') + '>' + d + '</option>';
    })
    .join('');

  // Row definitions: label, point key, min, max, palette, unit, description
  var rows = [
    {
      label: 'Fan Status',
      key: 'fanstatus',
      min: 0,
      max: 1,
      palette: 'binary',
      unit: '',
      desc: 'Gray = off, Green = running',
    },
    {
      label: 'Cooling Valve %',
      key: 'coolvalve',
      min: 0,
      max: 100,
      palette: 'cool',
      unit: '%',
      desc: 'White (0%) to blue (100%)',
    },
    {
      label: 'Heating Valve %',
      key: 'heatvalve',
      min: 0,
      max: 100,
      palette: 'heat',
      unit: '%',
      desc: 'White (0%) to red (100%)',
    },
    {
      label: 'Outside Air Damper %',
      key: 'oadamper',
      min: 0,
      max: 100,
      palette: 'damper',
      unit: '%',
      desc: 'White (0%) to green (100%)',
    },
    {
      label: 'Supply Air Temperature',
      key: 'sat',
      min: 50,
      max: 80,
      palette: 'temp',
      unit: 'F',
      desc: 'Blue (50 F) to red (80 F)',
    },
    {
      label: 'Zone Temperature',
      key: 'zonetemp',
      min: 65,
      max: 80,
      palette: 'temp',
      unit: 'F',
      desc: 'Blue (65 F) to red (80 F)',
    },
    {
      label: 'Fault Hours',
      key: 'faultHrs',
      min: 0,
      max: 1,
      palette: 'fault',
      unit: 'hr',
      desc: 'Green = clean, Amber = fault detected',
    },
  ];

  // Build hour header row
  var hourHeaders = '';
  for (var hi = 0; hi < 24; hi++) {
    var lbl = hi === 0 ? '12a' : hi < 12 ? hi + 'a' : hi === 12 ? '12p' : hi - 12 + 'p';
    hourHeaders +=
      '<th style="padding:3px 2px;font-size:10px;color:var(--text3);font-weight:400;text-align:center;min-width:24px;">' +
      lbl +
      '</th>';
  }

  // Check which rows have any data
  var rowsHtml = rows
    .map(function (row) {
      var hasData = false;
      for (var bi = 0; bi < buckets.length; bi++) {
        if (buckets[bi][row.key] !== null) {
          hasData = true;
          break;
        }
      }
      if (!hasData) return ''; // skip rows with no data for this equipment

      var cells = '';
      for (var ci = 0; ci < 24; ci++) {
        var val = buckets[ci][row.key];
        var bg = btValueToColor(val, row.min, row.max, row.palette);
        var valStr =
          val === null
            ? '--'
            : row.key === 'fanstatus'
              ? val > 0.5
                ? 'On'
                : 'Off'
              : btRound(val, 1) + (row.unit ? ' ' + row.unit : '');
        cells +=
          '<td style="background:' +
          bg +
          ';border:1px solid rgba(0,0,0,0.06);padding:0;" title="Hour ' +
          ci +
          ':00 — ' +
          row.label +
          ': ' +
          valStr +
          '">' +
          '<div style="width:100%;height:28px;"></div></td>';
      }

      return [
        '<tr>',
        '<td style="padding:4px 8px;font-size:11px;color:var(--text2);white-space:nowrap;border-right:1px solid var(--border);',
        'position:sticky;left:0;background:var(--s2);z-index:1;" title="' + row.desc + '">' + row.label + '</td>',
        cells,
        '</tr>',
      ].join('');
    })
    .join('');

  if (!rowsHtml.trim()) {
    body.innerHTML =
      '<div style="padding:32px;text-align:center;color:var(--text3);">No recognized point data (fan, valves, temps) in stored summaries for ' +
      _escHtml(equipTag) +
      '.</div>';
    return;
  }

  var html = [
    '<div style="padding:16px;">',

    // Controls bar
    '<div style="display:flex;align-items:center;gap:12px;margin-bottom:14px;flex-wrap:wrap;">',
    '<label style="font-size:12px;color:var(--text3);">Date:</label>',
    '<select id="bt-timeline-date" ',
    'style="background:var(--s3);border:1px solid var(--border);border-radius:6px;color:var(--text);padding:6px 10px;font-size:13px;" ',
    'onchange="window._btTimelineDate=this.value;btRenderTimeline()">',
    dateOpts,
    '</select>',
    '<span style="font-size:11px;color:var(--text3);" title="Colors represent hourly averages from stored daily summaries. Import raw interval data to see actual per-interval variation.">',
    'Colors based on daily averages distributed across 24 hours',
    '</span>',
    '</div>',

    // Heat map table
    '<div style="overflow-x:auto;border:1px solid var(--border);border-radius:8px;">',
    '<table style="border-collapse:collapse;min-width:650px;width:100%;">',
    '<thead>',
    '<tr>',
    '<th style="padding:6px 8px;font-size:11px;color:var(--text3);font-weight:500;text-align:left;',
    'position:sticky;left:0;background:var(--s1);z-index:2;border-right:1px solid var(--border);border-bottom:1px solid var(--border);">Point</th>',
    hourHeaders,
    '</tr>',
    '</thead>',
    '<tbody>',
    rowsHtml,
    '</tbody>',
    '</table>',
    '</div>',

    // Legend
    '<div style="margin-top:12px;display:flex;flex-wrap:wrap;gap:14px;">',
    btTimelineLegend(),
    '</div>',

    '</div>',
  ].join('');

  body.innerHTML = html;
}

/** Build legend swatches for the timeline color scales */
function btTimelineLegend() {
  var items = [
    { label: 'Fan Off', color: '#6b7280' },
    { label: 'Fan On', color: '#22c55e' },
    { label: 'Cooling high', color: 'rgb(30,100,255)' },
    { label: 'Heating high', color: 'rgb(220,38,38)' },
    { label: 'Damper open', color: 'rgb(34,197,94)' },
    { label: 'Warm Temperature', color: 'rgb(255,74,74)' },
    { label: 'Cool Temperature', color: 'rgb(74,158,255)' },
    { label: 'Fault', color: '#f59e0b' },
  ];
  return items
    .map(function (item) {
      return [
        '<div style="display:flex;align-items:center;gap:5px;">',
        '<div style="width:14px;height:14px;border-radius:3px;background:' +
          item.color +
          ';border:1px solid rgba(0,0,0,0.12);flex-shrink:0;"></div>',
        '<span style="font-size:11px;color:var(--text3);">' + item.label + '</span>',
        '</div>',
      ].join('');
    })
    .join('');
}

/* ── LINEAR REGRESSION ──────────────────────────────────────────────────────── */

/**
 * Compute simple linear regression on an array of {x, y} points.
 * Returns { slope, intercept, r2 } or null if fewer than 3 points.
 *
 * @param {Array<{x:number, y:number}>} points
 * @returns {{slope:number, intercept:number, r2:number}|null}
 */
function btLinearRegression(points) {
  if (!points || points.length < 3) return null;

  var n = points.length;
  var sx = 0,
    sy = 0,
    sxy = 0,
    sxx = 0,
    syy = 0;

  for (var i = 0; i < n; i++) {
    sx += points[i].x;
    sy += points[i].y;
    sxy += points[i].x * points[i].y;
    sxx += points[i].x * points[i].x;
    syy += points[i].y * points[i].y;
  }

  var denom = n * sxx - sx * sx;
  if (denom === 0) return null;

  var slope = (n * sxy - sx * sy) / denom;
  var intercept = (sy - slope * sx) / n;

  // R²
  var ssRes = 0,
    ssTot = 0;
  var yMean = sy / n;
  for (var i2 = 0; i2 < n; i2++) {
    var yPred = slope * points[i2].x + intercept;
    ssRes += Math.pow(points[i2].y - yPred, 2);
    ssTot += Math.pow(points[i2].y - yMean, 2);
  }
  var r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;

  return { slope: btRound(slope, 4), intercept: btRound(intercept, 4), r2: btRound(r2, 4) };
}

/* ── OAT SCATTER CHART ───────────────────────────────────────────────────────── */

// Month color palette (one per month, index 0=Jan)
var BT_MONTH_COLORS = [
  '#3b82f6', // Jan — blue
  '#8b5cf6', // Feb — violet
  '#06b6d4', // Mar — cyan
  '#10b981', // Apr — emerald
  '#84cc16', // May — lime
  '#eab308', // Jun — yellow
  '#f97316', // Jul — orange
  '#ef4444', // Aug — red
  '#f43f5e', // Sep — rose
  '#a855f7', // Oct — purple
  '#64748b', // Nov — slate
  '#0ea5e9', // Dec — sky
];

// OAT chart metric selector options
var BT_OAT_METRICS = [
  { key: 'fanRuntime', label: 'Fan Runtime (hours per day)', unit: 'hours' },
  { key: 'coolAvg', label: 'Cooling Valve Average %', unit: '%' },
  { key: 'heatAvg', label: 'Heating Valve Average %', unit: '%' },
  { key: 'faultTotal', label: 'Total Fault Hours', unit: 'hours' },
];

/**
 * Extract OAT scatter data points from daily summaries.
 * Returns array of { date, oat, fanRuntime, coolAvg, heatAvg, faultTotal, month }
 *
 * @param {Object} days  equip.days map
 * @returns {Array}
 */
function btBuildOATPoints(days) {
  var pts = [];
  for (var dk in days) {
    if (!days.hasOwnProperty(dk)) continue;
    var d = days[dk];
    if (d.oatAvg === null || d.oatAvg === undefined) continue;

    // Fault total
    var fTotal = 0;
    var f = d.faults || {};
    for (var fk in f) {
      if (f.hasOwnProperty(fk)) fTotal += f[fk] || 0;
    }

    var month = parseInt(dk.split('-')[1]) - 1; // 0-based month index

    pts.push({
      date: dk,
      oat: d.oatAvg,
      fanRuntime: d.fanstatus ? d.fanstatus.runtimeHours || 0 : null,
      coolAvg: d.coolvalve ? d.coolvalve.avg : null,
      heatAvg: d.heatvalve ? d.heatvalve.avg : null,
      faultTotal: fTotal,
      month: month,
    });
  }
  pts.sort(function (a, b) {
    return a.date < b.date ? -1 : 1;
  });
  return pts;
}

/**
 * Render the OAT Scatter Chart subtab into #bt-analysis-body.
 * Expects window._btActiveEquip = { projId, bldgId, equipTag }
 */
function btRenderOATChart() {
  var body = document.getElementById('bt-analysis-body');
  if (!body) return;

  var ctx = window._btActiveEquip || {};
  var projId = ctx.projId;
  var bldgId = ctx.bldgId;
  var equipTag = ctx.equipTag;

  if (!projId || !bldgId || !equipTag) {
    body.innerHTML =
      '<div style="padding:32px;text-align:center;color:var(--text3);">Select equipment in the sidebar to view the outside air chart.</div>';
    return;
  }

  var basData = btGetData(projId);
  var equip =
    basData &&
    basData.buildings &&
    basData.buildings[bldgId] &&
    basData.buildings[bldgId].equipment &&
    basData.buildings[bldgId].equipment[equipTag];

  if (!equip || !equip.days || Object.keys(equip.days).length === 0) {
    body.innerHTML =
      '<div style="padding:32px;text-align:center;color:var(--text3);">No trend data available for ' +
      _escHtml(equipTag) +
      '.</div>';
    return;
  }

  var allPts = btBuildOATPoints(equip.days);
  if (allPts.length < 3) {
    body.innerHTML =
      '<div style="padding:32px;text-align:center;color:var(--text3);">Need at least 3 days with outside air temperature data to render the scatter chart.</div>';
    return;
  }

  // Active metric
  var activeMetric = window._btOATMetric || 'fanRuntime';
  var metricDef = null;
  for (var mi = 0; mi < BT_OAT_METRICS.length; mi++) {
    if (BT_OAT_METRICS[mi].key === activeMetric) {
      metricDef = BT_OAT_METRICS[mi];
      break;
    }
  }
  if (!metricDef) {
    activeMetric = 'fanRuntime';
    metricDef = BT_OAT_METRICS[0];
  }
  window._btOATMetric = activeMetric;

  // Filter to points that have OAT + the selected metric
  var validPts = allPts.filter(function (p) {
    return p[activeMetric] !== null && p.oat !== null;
  });

  // Metric selector HTML
  var metricOpts = BT_OAT_METRICS.map(function (m) {
    return '<option value="' + m.key + '"' + (m.key === activeMetric ? ' selected' : '') + '>' + m.label + '</option>';
  }).join('');

  // Build the SVG
  var svgHtml = '';
  if (validPts.length >= 3) {
    svgHtml = btBuildOATSvg(validPts, activeMetric, metricDef);
  } else {
    svgHtml =
      '<div style="padding:32px;text-align:center;color:var(--text3);">Not enough data points with outside air temperature + ' +
      metricDef.label +
      ' to plot.</div>';
  }

  // Month legend — only show months actually present
  var monthsPresent = {};
  validPts.forEach(function (p) {
    monthsPresent[p.month] = true;
  });
  var monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var monthLegend = Object.keys(monthsPresent)
    .sort(function (a, b) {
      return a - b;
    })
    .map(function (m) {
      return [
        '<div style="display:flex;align-items:center;gap:5px;">',
        '<div style="width:10px;height:10px;border-radius:50%;background:' +
          BT_MONTH_COLORS[m] +
          ';flex-shrink:0;"></div>',
        '<span style="font-size:11px;color:var(--text3);">' + monthNames[m] + '</span>',
        '</div>',
      ].join('');
    })
    .join('');

  var html = [
    '<div style="padding:16px;">',

    // Metric selector
    '<div style="display:flex;align-items:center;gap:12px;margin-bottom:14px;flex-wrap:wrap;">',
    '<label style="font-size:12px;color:var(--text3);">Y Axis:</label>',
    '<select id="bt-oat-metric" ',
    'style="background:var(--s3);border:1px solid var(--border);border-radius:6px;color:var(--text);padding:6px 10px;font-size:13px;" ',
    'onchange="window._btOATMetric=this.value;btRenderOATChart()">',
    metricOpts,
    '</select>',
    '<span style="font-size:11px;color:var(--text3);">' + validPts.length + ' days plotted</span>',
    '</div>',

    // SVG chart
    '<div id="bt-oat-svg-wrap" style="border:1px solid var(--border);border-radius:8px;overflow:hidden;background:var(--s2);">',
    svgHtml,
    '</div>',

    // Month legend
    monthLegend ? '<div style="margin-top:10px;display:flex;flex-wrap:wrap;gap:12px;">' + monthLegend + '</div>' : '',

    '</div>',
  ].join('');

  body.innerHTML = html;

  // Attach tooltip handlers after render
  btAttachOATTooltips();
}

/**
 * Build the OAT scatter SVG as an HTML string.
 * Responsive width (100%), fixed 400px height.
 *
 * @param {Array}  pts        filtered, valid data points
 * @param {string} metricKey  active metric key
 * @param {Object} metricDef  { key, label, unit }
 * @returns {string}  SVG markup
 */
function btBuildOATSvg(pts, metricKey, metricDef) {
  // Chart dimensions (viewBox; actual width is 100%)
  var W = 700,
    H = 400;
  var pl = 56,
    pr = 20,
    pt = 16,
    pb = 46; // padding left/right/top/bottom
  var cw = W - pl - pr; // chart area width
  var ch = H - pt - pb; // chart area height

  // Data extents
  var xVals = pts.map(function (p) {
    return p.oat;
  });
  var yVals = pts.map(function (p) {
    return p[metricKey];
  });
  var xMin = Math.floor(Math.min.apply(null, xVals) - 3);
  var xMax = Math.ceil(Math.max.apply(null, xVals) + 3);
  var yMin = 0; // always start at 0
  var yMax = Math.ceil(Math.max.apply(null, yVals) * 1.1) || 1;

  function xScale(v) {
    return pl + ((v - xMin) / (xMax - xMin)) * cw;
  }
  function yScale(v) {
    return pt + ch - ((v - yMin) / (yMax - yMin)) * ch;
  }

  // Gridlines
  var xTicks = btNiceTicks(xMin, xMax, 6);
  var yTicks = btNiceTicks(yMin, yMax, 5);

  var gridLines = '';
  xTicks.forEach(function (t) {
    var x = xScale(t);
    gridLines +=
      '<line x1="' +
      x +
      '" y1="' +
      pt +
      '" x2="' +
      x +
      '" y2="' +
      (pt + ch) +
      '" stroke="var(--border)" stroke-width="1"/>';
    gridLines +=
      '<text x="' +
      x +
      '" y="' +
      (pt + ch + 16) +
      '" text-anchor="middle" font-size="10" fill="var(--text3)">' +
      t +
      '</text>';
  });
  yTicks.forEach(function (t) {
    var y = yScale(t);
    gridLines +=
      '<line x1="' +
      pl +
      '" y1="' +
      y +
      '" x2="' +
      (pl + cw) +
      '" y2="' +
      y +
      '" stroke="var(--border)" stroke-width="1"/>';
    gridLines +=
      '<text x="' +
      (pl - 6) +
      '" y="' +
      (y + 4) +
      '" text-anchor="end" font-size="10" fill="var(--text3)">' +
      t +
      '</text>';
  });

  // Data points
  var circles = '';
  pts.forEach(function (p, idx) {
    var cx = xScale(p.oat);
    var cy = yScale(p[metricKey]);
    var color = BT_MONTH_COLORS[p.month];
    var tipText =
      p.date +
      ' | Outside air ' +
      btRound(p.oat, 1) +
      'F | ' +
      metricDef.label +
      ': ' +
      btRound(p[metricKey], 1) +
      ' ' +
      metricDef.unit;
    circles +=
      '<circle cx="' +
      cx +
      '" cy="' +
      cy +
      '" r="5" fill="' +
      color +
      '" opacity="0.85" ' +
      'stroke="var(--s1)" stroke-width="1" ' +
      'data-tip="' +
      _escHtml(tipText) +
      '" class="bt-oat-dot" style="cursor:pointer;"/>';
  });

  // Regression line (only when R² > 0.5)
  var regHtml = '';
  var regPoints = pts.map(function (p) {
    return { x: p.oat, y: p[metricKey] };
  });
  var reg = btLinearRegression(regPoints);
  if (reg && reg.r2 > 0.5) {
    var y1r = reg.slope * xMin + reg.intercept;
    var y2r = reg.slope * xMax + reg.intercept;
    // Clamp to chart bounds
    var x1r = xScale(xMin),
      x2r = xScale(xMax);
    var cy1r = Math.max(pt, Math.min(pt + ch, yScale(y1r)));
    var cy2r = Math.max(pt, Math.min(pt + ch, yScale(y2r)));

    regHtml =
      '<line x1="' +
      x1r +
      '" y1="' +
      cy1r +
      '" x2="' +
      x2r +
      '" y2="' +
      cy2r +
      '" ' +
      'stroke="var(--em)" stroke-width="2" stroke-dasharray="5,3" opacity="0.7"/>';

    // Annotation box: R², slope, balance point
    var balancePt = reg.slope !== 0 ? btRound(-reg.intercept / reg.slope, 1) : null;
    var annLines = ['R² = ' + reg.r2, 'Slope: ' + reg.slope + ' ' + metricDef.unit + '/°F'];
    if (balancePt !== null && balancePt >= xMin && balancePt <= xMax) {
      annLines.push('Balance pt: ' + balancePt + '°F');
    }
    var annX = pl + cw - 8;
    var annY = pt + 8;
    var annBg =
      '<rect x="' +
      (annX - 110) +
      '" y="' +
      annY +
      '" width="118" height="' +
      (annLines.length * 15 + 8) +
      '" rx="4" ' +
      'fill="var(--s2)" stroke="var(--border)" stroke-width="1" opacity="0.92"/>';
    var annText = annLines
      .map(function (l, li) {
        return (
          '<text x="' +
          (annX - 55) +
          '" y="' +
          (annY + 14 + li * 15) +
          '" text-anchor="middle" font-size="10" fill="var(--text2)">' +
          _escHtml(l) +
          '</text>'
        );
      })
      .join('');
    regHtml += annBg + annText;
  }

  // Axis labels
  var xLabel =
    '<text x="' +
    (pl + cw / 2) +
    '" y="' +
    (H - 4) +
    '" text-anchor="middle" font-size="11" fill="var(--text3)">Daily average outside air temperature (°F)</text>';
  var yLabel =
    '<text x="12" y="' +
    (pt + ch / 2) +
    '" text-anchor="middle" font-size="11" fill="var(--text3)" transform="rotate(-90,12,' +
    (pt + ch / 2) +
    ')">' +
    _escHtml(metricDef.label) +
    '</text>';

  // Tooltip div (positioned absolutely inside the SVG wrapper)
  var tooltip =
    '<div id="bt-oat-tip" style="display:none;position:absolute;background:var(--s1);border:1px solid var(--border);border-radius:6px;padding:6px 10px;font-size:11px;color:var(--text2);pointer-events:none;white-space:nowrap;z-index:10;max-width:280px;"></div>';

  var svg = [
    '<div style="position:relative;">',
    tooltip,
    '<svg viewBox="0 0 ' +
      W +
      ' ' +
      H +
      '" style="width:100%;height:400px;display:block;" xmlns="http://www.w3.org/2000/svg">',
    gridLines,
    regHtml,
    circles,
    xLabel,
    yLabel,
    '</svg>',
    '</div>',
  ].join('');

  return svg;
}

/**
 * Attach mouse-over tooltip handlers to OAT scatter dots.
 * Called after btRenderOATChart writes to the DOM.
 */
function btAttachOATTooltips() {
  var dots = document.querySelectorAll('.bt-oat-dot');
  var tip = document.getElementById('bt-oat-tip');
  if (!tip) return;

  for (var i = 0; i < dots.length; i++) {
    (function (dot) {
      dot.addEventListener('mouseenter', function (e) {
        tip.textContent = dot.getAttribute('data-tip') || '';
        tip.style.display = 'block';
        tip.style.left = e.offsetX + 14 + 'px';
        tip.style.top = e.offsetY - 10 + 'px';
      });
      dot.addEventListener('mousemove', function (e) {
        var wrap = document.getElementById('bt-oat-svg-wrap');
        if (!wrap) return;
        var rect = wrap.getBoundingClientRect();
        var lx = e.clientX - rect.left + 14;
        var ly = e.clientY - rect.top - 10;
        tip.style.left = lx + 'px';
        tip.style.top = ly + 'px';
      });
      dot.addEventListener('mouseleave', function () {
        tip.style.display = 'none';
      });
    })(dots[i]);
  }
}

/* ── SVG UTILITIES ──────────────────────────────────────────────────────────── */

/**
 * Generate nicely spaced tick values for an axis.
 * Returns array of tick values within [min, max].
 *
 * @param {number} min
 * @param {number} max
 * @param {number} target  approximate number of ticks desired
 * @returns {number[]}
 */
function btNiceTicks(min, max, target) {
  var range = max - min;
  if (range <= 0) return [min];
  var rough = range / (target - 1);
  var mag = Math.pow(10, Math.floor(Math.log(rough) / Math.LN10));
  var niceStep = rough / mag <= 1 ? mag : rough / mag <= 2 ? 2 * mag : rough / mag <= 5 ? 5 * mag : 10 * mag;
  var start = Math.ceil(min / niceStep) * niceStep;
  var ticks = [];
  for (var t = start; t <= max + 1e-9; t += niceStep) {
    ticks.push(btRound(t, 6));
  }
  return ticks;
}

/* ── SUBTAB REGISTRATION (Phase 3 hook) ─────────────────────────────────────── */

/**
 * Dispatch table for Phase 3 subtabs — called by Phase 2's btSwitchSubtab()
 * when the active tab key is 'timeline' or 'oat'.
 *
 * Phase 2 should call: if (btPhase3RenderTab(tabId)) return;
 * at the top of its btSwitchSubtab() handler to delegate Phase 3 tabs.
 *
 * Returns true if the tab was handled by Phase 3, false otherwise.
 *
 * @param {string} tabId
 * @returns {boolean}
 */
function btPhase3RenderTab(tabId) {
  if (tabId === 'timeline') {
    btRenderTimeline();
    return true;
  }
  if (tabId === 'oat') {
    btRenderOATChart();
    return true;
  }
  return false;
}

/* ═══════════════════════════════════════════════════════════════════════════
   PHASE 5 — EQUIPMENT MATRIX INTEGRATION
   Added: 2026-05-27
   Purpose: Expose BAS trend behavioral check results to the Equipment Matrix
   "Behavior" column, and provide a savings estimate panel for the BAS Trends view.
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * btGetBuildingBehaviorSummary
 * Returns a map of equipTag -> behavior verdict for a given building.
 * Used by the Equipment Matrix Audit View "Behavior" column.
 *
 * Matching strategy:
 *   1. Prefer equip.matrixEquipId linkage if stored (Phase 6 autofill)
 *   2. Fall back to fuzzy name match: normalize both the equipment label
 *      from BAS data and the equipName from the matrix row, then check
 *      if either contains the other.
 *
 * Verdict derivation (from btRunBehavioralChecks on the equipment's .days):
 *   PASS    = all checks with data have verdict PASS
 *   WARN    = any check has verdict WARN (and none are FAIL)
 *   FAIL    = any check has verdict FAIL
 *   NO_DATA = no days data or all checks returned NO_DATA / INSUFFICIENT_DATA
 *
 * @param {string} projId
 * @param {string} bldgName  - building name as it appears in the Equipment Matrix
 * @returns {Object}  keyed by equipTag (BAS tag), each value:
 *   { verdict: 'PASS'|'WARN'|'FAIL'|'NO_DATA', checks: {}, daysCount: number, dataRange: {} }
 */
function btGetBuildingBehaviorSummary(projId, bldgName) {
  var result = {};
  if (!projId || !bldgName) return result;

  var basData = btGetData(projId);
  if (!basData || !basData.buildings) return result;

  // Find the matching building by name (case-insensitive)
  var bldgNorm = bldgName.trim().toLowerCase();
  var matchedBldg = null;
  for (var bldgId in basData.buildings) {
    if (!basData.buildings.hasOwnProperty(bldgId)) continue;
    var b = basData.buildings[bldgId];
    var bName = (b.name || bldgId || '').trim().toLowerCase();
    if (bName === bldgNorm || bName.indexOf(bldgNorm) !== -1 || bldgNorm.indexOf(bName) !== -1) {
      matchedBldg = b;
      break;
    }
  }

  if (!matchedBldg || !matchedBldg.equipment) return result;

  for (var equipTag in matchedBldg.equipment) {
    if (!matchedBldg.equipment.hasOwnProperty(equipTag)) continue;
    var equip = matchedBldg.equipment[equipTag];
    var days = equip.days || {};
    var dayKeys = Object.keys(days);

    if (dayKeys.length === 0) {
      result[equipTag] = { verdict: 'NO_DATA', checks: {}, daysCount: 0, dataRange: equip.dataRange || {} };
      continue;
    }

    // Run behavioral checks on the stored daily summaries
    var checks = btRunBehavioralChecks(days);

    // Derive overall verdict from individual check verdicts
    var verdict = 'NO_DATA';
    var hasFail = false;
    var hasWarn = false;
    var hasData = false;

    for (var ck in checks) {
      if (!checks.hasOwnProperty(ck)) continue;
      var v = checks[ck].verdict;
      if (v === 'FAIL') {
        hasFail = true;
        hasData = true;
      } else if (v === 'WARN') {
        hasWarn = true;
        hasData = true;
      } else if (v === 'PASS') {
        hasData = true;
      }
      // NO_DATA and INSUFFICIENT_DATA do not count as data
    }

    if (hasFail) verdict = 'FAIL';
    else if (hasWarn) verdict = 'WARN';
    else if (hasData) verdict = 'PASS';

    result[equipTag] = {
      verdict: verdict,
      checks: checks,
      daysCount: dayKeys.length,
      dataRange: equip.dataRange || {},
      label: equip.label || equipTag,
    };
  }

  return result;
}

/**
 * btMatchBehaviorToRow
 * Finds the behavior summary entry that best matches a matrix row.
 * Used by the Equipment Matrix renderer to look up the verdict for one row.
 *
 * @param {Object} behaviorSummary  - return value of btGetBuildingBehaviorSummary()
 * @param {Object} row              - equipment matrix row { equipName, building, matrixEquipId }
 * @returns {Object|null}  matched entry or null if no data for this equipment
 */
function btMatchBehaviorToRow(behaviorSummary, row) {
  if (!behaviorSummary || !row) return null;

  // Strategy 1: matrixEquipId explicit linkage
  if (row.matrixEquipId && behaviorSummary[row.matrixEquipId]) {
    return behaviorSummary[row.matrixEquipId];
  }

  // Strategy 2: fuzzy name match — normalize both names
  var rowName = (row.equipName || '')
    .trim()
    .toLowerCase()
    .replace(/[\-_\s]+/g, ' ');

  var bestMatch = null;
  var bestScore = 0;

  for (var equipTag in behaviorSummary) {
    if (!behaviorSummary.hasOwnProperty(equipTag)) continue;
    var entry = behaviorSummary[equipTag];
    var tagNorm = (entry.label || equipTag)
      .trim()
      .toLowerCase()
      .replace(/[\-_\s]+/g, ' ');

    // Exact match
    if (tagNorm === rowName) return entry;

    // Containment match: score by length of shared text
    var score = 0;
    if (rowName.indexOf(tagNorm) !== -1) score = tagNorm.length;
    else if (tagNorm.indexOf(rowName) !== -1) score = rowName.length;

    if (score > bestScore) {
      bestScore = score;
      bestMatch = entry;
    }
  }

  // Only return a containment match if it's reasonably specific (avoids matching "AHU" to everything)
  return bestScore >= 3 ? bestMatch : null;
}

/**
 * btEstimateSavings
 * Computes engineering-estimate savings from BAS trend fault data for one building.
 * Returns an array of estimate objects, one per fault type with available data.
 *
 * Accuracy: ±25% — not for guaranteed savings contracts.
 *
 * @param {string} projId
 * @param {string} bldgId
 * @param {Object} opts  - { elecRate: $/kWh, gasRate: $/therm, fanHpPerAhu: number, cfmPerAhu: number }
 * @returns {Array}  [ { type, label, annualKwh, annualTherms, annualDollars, detail, basis }, ... ]
 */
function btEstimateSavings(projId, bldgId, opts) {
  opts = opts || {};
  var elecRate = opts.elecRate || btBldgRate(projId, bldgId, 'Electric'); // null = rate unavailable
  var gasRate = opts.gasRate || btBldgRate(projId, bldgId, 'Gas'); // null = rate unavailable
  var fanHpPerAhu = opts.fanHpPerAhu || 5; // HP — conservative default for medium AHU
  var fanMotorEff = 0.91; // assumed AHU fan motor efficiency
  var cfmPerAhu = opts.cfmPerAhu || 10000; // CFM — conservative default

  var basData = btGetData(projId);
  if (!basData || !basData.buildings || !basData.buildings[bldgId]) return [];

  var bldg = basData.buildings[bldgId];
  var estimates = [];

  // Aggregate fault hours across all equipment in this building
  var totalAftHrs = 0,
    totalShcHrs = 0;
  var satFails = 0,
    satWarns = 0,
    satEquipCount = 0;
  var dspFails = 0,
    dspWarns = 0,
    dspEquipCount = 0;
  var econFails = 0,
    econEquipCount = 0;
  var equipCount = 0;
  var totalDays = 0;

  for (var equipTag in bldg.equipment) {
    if (!bldg.equipment.hasOwnProperty(equipTag)) continue;
    var equip = bldg.equipment[equipTag];
    var days = equip.days || {};
    var dayKeys = Object.keys(days);
    if (dayKeys.length === 0) continue;
    equipCount++;
    totalDays = Math.max(totalDays, dayKeys.length);

    for (var dk in days) {
      if (!days.hasOwnProperty(dk)) continue;
      var day = days[dk];
      var f = day.faults || {};
      totalAftHrs += f.afterHours || 0;
      totalShcHrs += f.shc || 0;
    }

    var checks = btRunBehavioralChecks(days);

    if (checks.satReset) {
      satEquipCount++;
      if (checks.satReset.verdict === 'FAIL') satFails++;
      else if (checks.satReset.verdict === 'WARN') satWarns++;
    }
    if (checks.dspReset) {
      dspEquipCount++;
      if (checks.dspReset.verdict === 'FAIL') dspFails++;
      else if (checks.dspReset.verdict === 'WARN') dspWarns++;
    }
    if (checks.economizer) {
      econEquipCount++;
      if (checks.economizer.verdict === 'FAIL') econFails++;
    }
  }

  if (equipCount === 0) return [];

  // Scale detected fault totals to an annual estimate
  // Data covers totalDays days; scale to 365 days
  var scaleFactor = totalDays > 0 ? 365 / totalDays : 1;

  // ── SAT Reset savings ──
  // Fixed SAT at 55°F vs optimal (55–65°F range), occupied hours only
  // Savings estimate: 10% of AHU cooling energy for each AHU failing the check
  // Simplified: use cooling hours (~1,800 hrs/yr in Kansas) × fan kW × 10% waste factor
  if (satEquipCount > 0 && (satFails > 0 || satWarns > 0)) {
    var satAhuCount = satFails + Math.round(satWarns * 0.5); // warns count half
    var coolingHrsPerYear = 1800;
    var fanKw = fanKwFromHp(fanHpPerAhu, fanMotorEff); // computations/fan-savings.js: the one HP-to-fan-kW rule
    // SAT reset saves cooling energy (reheat + chiller) — use 12% of AHU cooling energy
    var satCoolingKwh = fanKw * coolingHrsPerYear * satAhuCount * 0.12;
    // Also saves reheat gas: Delta_SAT = 5°F avg, CFM × 1.08 BTU/hr/cfm/°F → therms
    var reheatBtuPerHr = cfmPerAhu * SENSIBLE_HEAT_FACTOR * 5; // BTU/hr per AHU
    var reheatThermsSaved = (reheatBtuPerHr * coolingHrsPerYear * satAhuCount) / BTU_PER_THERM;
    var satDollars = elecRate && gasRate ? satCoolingKwh * elecRate + reheatThermsSaved * gasRate : null;
    estimates.push({
      type: 'satReset',
      label: 'Supply Air Temperature Reset',
      annualKwh: Math.round(satCoolingKwh),
      annualTherms: Math.round(reheatThermsSaved),
      annualDollars: satDollars === null ? null : Math.round(satDollars),
      detail: satFails + ' of ' + satEquipCount + ' AHUs show a fixed supply air temperature setpoint (ASHRAE 36 §5.16.3 not running)',
      basis: '12% of AHU cooling energy + 5°F reheat reduction @ ' + cfmPerAhu.toLocaleString() + ' CFM',
      assumption: btAssumeText(fanKw, cfmPerAhu),
    });
  }

  // ── DSP Reset savings ──
  // Fan affinity law: P ∝ speed³, speed ∝ sqrt(pressure)
  // A 30% SP reduction → 70% speed → 34% of original power → 66% savings
  // Conservative: assume 20% SP reduction achievable for FAILing AHUs
  if (dspEquipCount > 0 && (dspFails > 0 || dspWarns > 0)) {
    var dspAhuCount = dspFails + Math.round(dspWarns * 0.5);
    var fanHrsPerYear = fanDefaultRunHours(); // computations/fan-savings.js: the one run-hours default
    var fanKwDsp = fanKwFromHp(fanHpPerAhu, fanMotorEff);
    var spReductionFraction = FAN_RESET_DEFAULT_PRESSURE_CUT; // computations/fan-savings.js: 20% SP reduction
    var savingsFraction = fanResetSavingsFraction(spReductionFraction); // computations/fan-savings.js: the one reset answer (fan law, fixed losses)
    var dspKwh = fanKwDsp * fanHrsPerYear * dspAhuCount * savingsFraction;
    var dspDollars = elecRate ? dspKwh * elecRate : null;
    estimates.push({
      type: 'dspReset',
      label: 'DSP Reset (Duct Static Pressure)',
      annualKwh: Math.round(dspKwh),
      annualTherms: 0,
      annualDollars: dspDollars === null ? null : Math.round(dspDollars),
      detail: dspFails + ' of ' + dspEquipCount + ' AHUs show fixed duct static pressure (ASHRAE 36 §5.16.4 not running)',
      basis:
        'Fan affinity laws — ' +
        Math.round(spReductionFraction * 100) +
        '% SP reduction → ' +
        Math.round(savingsFraction * 1000) / 10 +
        '% fan power savings',
      assumption: btAssumeText(fanKwDsp),
    });
  }

  // ── After-hours savings ──
  // Annual after-hours hours (scaled from data window)
  if (totalAftHrs > 0) {
    var annualAftHrs = totalAftHrs * scaleFactor;
    // Estimate HVAC kW per AHU: fan + some conditioning
    var hvacKwPerAhu = fanKwFromHp(fanHpPerAhu, fanMotorEff) * 1.2; // fan + 20% for conditioning
    var aftKwh = hvacKwPerAhu * annualAftHrs;
    var aftDollars = elecRate ? aftKwh * elecRate : null;
    estimates.push({
      type: 'afterHours',
      label: 'After-Hours Operation',
      annualKwh: Math.round(aftKwh),
      annualTherms: 0,
      annualDollars: aftDollars === null ? null : Math.round(aftDollars),
      detail:
        Math.round(annualAftHrs) +
        ' hours per year of fan operation outside scheduled occupied hours across ' +
        equipCount +
        ' equipment',
      basis: 'Measured after-hours runtime × estimated HVAC kW (' + btRound(hvacKwPerAhu, 1) + ' kW/AHU)',
      assumption: btAssumeText(hvacKwPerAhu),
    });
  }

  // ── SHC savings ──
  // Simultaneous heating and cooling: count hours, estimate wasted heating kBTU
  if (totalShcHrs > 0) {
    var annualShcHrs = totalShcHrs * scaleFactor;
    // Estimate heating waste: 40% of coil capacity wasted during SHC
    var maxHeatBtuHr = cfmPerAhu * SENSIBLE_HEAT_FACTOR * 20; // 20°F temperature rise at full heat
    var shcWasteBtu = maxHeatBtuHr * annualShcHrs * 0.4;
    var shcTherms = shcWasteBtu / BTU_PER_THERM;
    // Cooling waste overhead (compressor working against heating)
    var shcKwh = (shcWasteBtu * 1.3) / BTU_PER_KWH;
    var shcDollars = elecRate && gasRate ? shcTherms * gasRate + shcKwh * elecRate : null;
    estimates.push({
      type: 'shc',
      label: 'Simultaneous Heating and Cooling (SHC)',
      annualKwh: Math.round(shcKwh),
      annualTherms: Math.round(shcTherms),
      annualDollars: shcDollars === null ? null : Math.round(shcDollars),
      detail:
        Math.round(annualShcHrs) + ' hours per year of simultaneous heating and cooling across ' + equipCount + ' equipment',
      basis: '40% of max heating coil capacity wasted during SHC intervals',
      assumption: btAssumeText(null, cfmPerAhu),
    });
  }

  return estimates;
}

/**
 * btRenderSavingsPanel
 * Renders the savings estimates panel HTML for a given building.
 * Called from the BAS Trends view (not Equipment Matrix).
 *
 * @param {string} projId
 * @param {string} bldgId
 * @returns {string}  HTML string for the panel
 */
function btRenderSavingsPanel(projId, bldgId) {
  var estimates = btEstimateSavings(projId, bldgId);

  if (!estimates || estimates.length === 0) {
    return (
      '<div style="padding:24px;text-align:center;font-size:12px;color:var(--text3)">' +
      'No fault data available to estimate savings. Import at least 14 days of trend data.' +
      '</div>'
    );
  }

  var totalDollars = 0;
  for (var i = 0; i < estimates.length; i++) totalDollars += estimates[i].annualDollars || 0;
  var rateKnown = estimates.every(function (x) {
    return x.annualDollars !== null;
  });

  var rows = '';
  for (var j = 0; j < estimates.length; j++) {
    var e = estimates[j];
    var kwhText = e.annualKwh > 0 ? e.annualKwh.toLocaleString() + ' kWh' : '';
    var thermText = e.annualTherms > 0 ? e.annualTherms.toLocaleString() + ' therms' : '';
    var energyText = [kwhText, thermText].filter(Boolean).join(' + ') || '--';
    rows +=
      '<tr style="border-bottom:1px solid var(--border)">' +
      '<td style="padding:6px 8px;color:var(--text);font-size:11px">' +
      _escHtml(e.label) +
      '<div style="font-size:10px;color:var(--text3);font-weight:400">' +
      _escHtml(e.assumption) +
      '</div>' +
      '</td>' +
      '<td style="padding:6px 8px;color:var(--text2);font-size:11px;font-family:Consolas,monospace">' +
      energyText +
      '</td>' +
      '<td style="padding:6px 8px;color:var(--text);font-size:11px;font-weight:600;text-align:right">' +
      (e.annualDollars === null
        ? '<span style="color:var(--text3);font-weight:400">rate unavailable</span>'
        : '$' + e.annualDollars.toLocaleString() + ' per year') +
      '</td>' +
      '<td style="padding:6px 8px;color:var(--text3);font-size:10px">' +
      '<span title="' +
      _escHtml(e.basis) +
      '" style="cursor:help;text-decoration:underline dotted">' +
      _escHtml(e.detail) +
      '</span>' +
      '</td>' +
      '</tr>';
  }

  return (
    '<div style="padding:16px">' +
    '<div style="display:flex;align-items:baseline;gap:12px;margin-bottom:12px">' +
    '<div style="font-size:14px;font-weight:600;color:var(--text)">Savings Estimates</div>' +
    '<div style="font-size:11px;color:var(--text3)" ' +
    'title="Engineering estimates only. Based on measured fault hours and published ASHRAE/PNNL savings factors. ' +
    'Not for use in guaranteed savings contracts. Verify against actual utility bills." ' +
    'style="cursor:help;text-decoration:underline dotted">±25% accuracy — not for guaranteed savings contracts</div>' +
    '</div>' +
    '<table style="width:100%;border-collapse:collapse;font-size:11px">' +
    '<thead>' +
    '<tr style="border-bottom:2px solid var(--border)">' +
    '<th style="padding:4px 8px;text-align:left;font-weight:600;color:var(--text2);font-size:10px;text-transform:uppercase">Sequence</th>' +
    '<th style="padding:4px 8px;text-align:left;font-weight:600;color:var(--text2);font-size:10px;text-transform:uppercase">Annual Energy</th>' +
    '<th style="padding:4px 8px;text-align:right;font-weight:600;color:var(--text2);font-size:10px;text-transform:uppercase">Estimated Savings</th>' +
    '<th style="padding:4px 8px;text-align:left;font-weight:600;color:var(--text2);font-size:10px;text-transform:uppercase">Basis</th>' +
    '</tr>' +
    '</thead>' +
    '<tbody>' +
    rows +
    '</tbody>' +
    '</table>' +
    '<div style="margin-top:10px;padding:8px 10px;background:var(--s3);border-radius:4px;font-size:10px;color:var(--text3)">' +
    '<strong>Total estimated savings:</strong> ' +
    (rateKnown ? '$' + totalDollars.toLocaleString() + ' per year' : 'rate unavailable') +
    ' &nbsp;|&nbsp; ' +
    'Annual estimate from measured fault hours, at the baseline rate of ' +
    (btBldgRate(projId, bldgId, 'Electric') !== null
      ? '$' + btBldgRate(projId, bldgId, 'Electric').toFixed(3) + '/kWh'
      : 'electric rate unavailable (no priced electric bills)') +
    ' and ' +
    (btBldgRate(projId, bldgId, 'Gas') !== null
      ? '$' + btBldgRate(projId, bldgId, 'Gas').toFixed(3) + '/therm'
      : 'gas rate unavailable (no priced gas bills)') +
    '.' +
    '</div>' +
    '</div>'
  );
}

/* ── PHASE 4: BILL CORRELATION ───────────────────────────────────────────────
   Adds a "Bill Correlation" subtab (subtab 5) to the BAS Trends analysis
   panel.  For a selected utility bill it shows:
     - BAS data coverage for the billing period
     - Runtime summary (fan hours, cooling hours, heating hours, occupied hours)
     - Fault hours by type with estimated kWh waste and estimated cost
     - Comparison to the prior billing period (same metrics + delta)
     - Per-equipment breakdown when multiple AHUs/units exist

   Entry points:
     btPhase4RegisterTab()         — appends tab button to the subtab bar
     btPhase4RenderTab(tabId)      — dispatch delegate (returns true for 'billcorr')
     btGetBASForBillPeriod(...)    — full implementation replacing Phase 1 stub
     btOpenBillCorrelation(...)    — called from utility-data.js bill rows
   ─────────────────────────────────────────────────────────────────────────── */

/* ── MODULE STATE ────────────────────────────────────────────────────────── */

var _btSelBillStart = null;
var _btSelBillEnd = null;
var _btSelBillCost = null;
var _btSelBillUsage = null;
var _btSelBillCommodity = null;

/* ── TAB REGISTRATION ────────────────────────────────────────────────────── */

/**
 * Append the "Bill Correlation" tab button to Phase 2's subtab bar.
 * Locates the bar by finding any existing .bt-stab button and walking to its
 * parent container.  Safe to call multiple times — guards against double-
 * registration with an id check.
 */
function btPhase4RegisterTab() {
  var anyTab = document.querySelector('.bt-stab');
  if (!anyTab) return;
  var bar = anyTab.parentNode;
  if (!bar) return;

  if (document.getElementById('bt-subtab-billcorr')) return;

  var btn = document.createElement('button');
  btn.id = 'bt-subtab-billcorr';
  btn.className = 'bt-stab';
  btn.setAttribute('data-tab', 'billcorr');
  btn.textContent = 'Bill Correlation';
  btn.onclick = function () {
    if (typeof btSwitchSubtab === 'function') btSwitchSubtab('billcorr');
  };
  bar.appendChild(btn);
}

/**
 * Dispatch delegate for Phase 4's Bill Correlation subtab.
 * Phase 2's btSwitchSubtab/btRenderSubtabContent should call
 *   if (btPhase4RenderTab(tabId)) return;
 * to handle this tab.  Returns true if handled.
 *
 * @param {string} tabId
 * @returns {boolean}
 */
function btPhase4RenderTab(tabId) {
  if (tabId === 'billcorr') {
    btRenderBillCorrelation();
    return true;
  }
  return false;
}

/* ── DATA HELPERS ────────────────────────────────────────────────────────── */

/**
 * Collect all bills for a building across all meters from utility data.
 * Returns an array of enriched bill objects, sorted descending by start date.
 *
 * Each object:
 *   { id, start, end, totalCost, usage, usageUnit, commodity, meterId, meterName }
 *
 * @param {string} projId
 * @param {string} bldgId
 * @returns {Array}
 */
function btGetBillsForBldg(projId, bldgId) {
  var bldg = getUDBldg(projId, bldgId);
  if (!bldg) return [];

  var out = [];
  var meters = bldg.meters || [];
  for (var mi = 0; mi < meters.length; mi++) {
    var meter = meters[mi];
    var commodity = meter.commodity || 'Unknown';
    var bills = meter.bills || [];
    for (var bi = 0; bi < bills.length; bi++) {
      var b = bills[bi];
      if (!b.start || !b.end) continue;

      // Usage field name varies by commodity
      var usage = 0;
      var usageUnit = '';
      if (commodity === 'Electric') {
        usage = parseBillNumberOrZero(b.kwh || b.kWh || 0);
        usageUnit = 'kWh';
      } else if (commodity === 'Gas') {
        usage = parseBillNumberOrZero(b.therms || b.ccf || 0);
        usageUnit = 'Therms';
      } else if (commodity === 'Propane') {
        usage = parseBillNumberOrZero(b.gallonsDelivered || b.kwh || 0);
        usageUnit = 'Gallons';
      } else if (commodity === 'Water') {
        usage = parseBillNumberOrZero(b.gallons || b.kwh || 0);
        usageUnit = 'Gallons';
      } else {
        usage = parseBillNumberOrZero(b.kwh || b.therms || 0);
        usageUnit = commodity;
      }

      out.push({
        id: b.id,
        start: b.start,
        end: b.end,
        totalCost: parseBillNumberOrZero(b.totalCost || 0),
        usage: usage,
        usageUnit: usageUnit,
        commodity: commodity,
        meterId: meter.id,
        meterName: meter.meter || meter.account || commodity,
      });
    }
  }

  // Sort descending by start date (most recent first)
  out.sort(function (a, b) {
    return a.start < b.start ? 1 : a.start > b.start ? -1 : 0;
  });
  return out;
}

/**
 * Full implementation of bill-period BAS aggregation.
 * Replaces the Phase 1 getBASForBillPeriod stub for Phase 4 callers.
 *
 * Aggregates all daily summaries falling within [billStart, billEnd] across
 * every equipment unit stored for the building.  Returns a structured object:
 *
 *   days           {Array}   sorted date strings with BAS data in range
 *   dayCount       {number}  length of days
 *   equipment      {Object}  per-equipment runtime + fault + estWaste
 *   faultTotals    {Object}  { shc, afterHours, economizer, setpointDeviation, sensorFlat, override, hunting }
 *   runtimeTotals  {Object}  { fanHours, coolingHours, heatingHours, occupiedHours }
 *   blendedRate    {number|null}  kWh rate of the main month of the period (btMonthKwhRate); rateInfo = { rate, ym, fallback }; rateByMonth = the rate of each month used
 *   estWasteDollars {number} total estimated $ waste from energy faults (±25%)
 *
 * @param {string}      projId
 * @param {string}      bldgId
 * @param {string}      billStart   'YYYY-MM-DD'
 * @param {string}      billEnd     'YYYY-MM-DD'
 * @param {number|null} billCost    total bill cost (for bill-specific blended rate)
 * @param {number|null} billUsage   bill kWh consumed (for bill-specific blended rate)
 * @returns {Object|null}
 */
function btGetBASForBillPeriod(projId, bldgId, billStart, billEnd, billCost, billUsage, commodity) {
  var basData = btGetData(projId);
  if (!basData) return null;
  var bldgBAS = basData.buildings && basData.buildings[bldgId];
  if (!bldgBAS) return null;

  // Fault waste is electric kWh, priced per day at the kWh rate of the day's month (btMonthKwhRate), the same rate as the Faults tab. The
  // bill's own cost over usage (all charges) is never used to price fault kWh.
  var rateByMonth = {};
  var rateOfDay = function (dk) {
    var ym = dk.slice(0, 7);
    if (!(ym in rateByMonth)) rateByMonth[ym] = btMonthKwhRate(projId, bldgId, ym);
    return rateByMonth[ym];
  };
  var blendedRate = null;

  var result = {
    days: [],
    dayCount: 0,
    equipment: {},
    faultTotals: {
      shc: 0,
      afterHours: 0,
      economizer: 0,
      setpointDeviation: 0,
      sensorFlat: 0,
      override: 0,
      hunting: 0,
    },
    runtimeTotals: { fanHours: 0, coolingHours: 0, heatingHours: 0, occupiedHours: 0 },
    blendedRate: blendedRate,
    estWasteDollars: 0,
  };

  for (var equipId in bldgBAS.equipment) {
    if (!bldgBAS.equipment.hasOwnProperty(equipId)) continue;
    var equip = bldgBAS.equipment[equipId];

    result.equipment[equipId] = {
      tag: equipId,
      runtimeHours: 0,
      coolingHours: 0,
      heatingHours: 0,
      occupiedHours: 0,
      faults: { shc: 0, afterHours: 0, economizer: 0, setpointDeviation: 0, sensorFlat: 0, override: 0, hunting: 0 },
      estWaste: 0,
    };

    var equipDays = equip.days || {};
    for (var dk in equipDays) {
      if (!equipDays.hasOwnProperty(dk)) continue;
      if (dk < billStart || dk > billEnd) continue;

      if (result.days.indexOf(dk) === -1) result.days.push(dk);

      var day = equipDays[dk];

      // Fan runtime
      if (day.fanstatus) {
        var fanHrs = day.fanstatus.runtimeHours || 0;
        result.equipment[equipId].runtimeHours += fanHrs;
        result.runtimeTotals.fanHours += fanHrs;
      }

      // Occupied hours this day = hours of BAS data inside the occupied schedule (0 if none)
      var occHrsDay = (day.occupied && day.occupied.scheduledHours) || 0;

      // Cooling/heating hours — approximate from occupied-average valve position
      if (day.coolvalve) {
        var coolHrs = (day.coolvalve.occupiedAvg || 0) > 5 ? occHrsDay : 0;
        result.equipment[equipId].coolingHours += coolHrs;
        result.runtimeTotals.coolingHours += coolHrs;
      }
      if (day.heatvalve) {
        var heatHrs = (day.heatvalve.occupiedAvg || 0) > 5 ? occHrsDay : 0;
        result.equipment[equipId].heatingHours += heatHrs;
        result.runtimeTotals.heatingHours += heatHrs;
      }

      var occHrs = occHrsDay;
      result.equipment[equipId].occupiedHours += occHrs;
      result.runtimeTotals.occupiedHours += occHrs;

      // Fault hours
      var f = day.faults || {};
      for (var ft in result.faultTotals) {
        if (!result.faultTotals.hasOwnProperty(ft)) continue;
        var fHrs = f[ft] || 0;
        result.equipment[equipId].faults[ft] += fHrs;
        result.faultTotals[ft] += fHrs;
      }

      // Per-day waste estimate (energy faults only)
      var dayRate = rateOfDay(dk);
      if (dayRate) {
        var dayKwh =
          btFaultKwh('afterHours', f.afterHours) + btFaultKwh('shc', f.shc) + btFaultKwh('economizer', f.economizer);
        var dayWaste = btRound(dayKwh * dayRate.rate, 3);
        result.equipment[equipId].estWaste += dayWaste;
        result.estWasteDollars += dayWaste;
      }
    }
  }

  result.days.sort();
  result.dayCount = result.days.length;
  result.estWasteDollars = btRound(result.estWasteDollars, 2);
  // The rate shown for the period: the month holding most of the days with data (the rates of every month used are in rateByMonth)
  var monthDays = {};
  result.days.forEach(function (dk) {
    monthDays[dk.slice(0, 7)] = (monthDays[dk.slice(0, 7)] || 0) + 1;
  });
  var mainMonth = Object.keys(monthDays).sort(function (a, b) {
    return monthDays[b] - monthDays[a] || (a < b ? -1 : 1);
  })[0];
  result.rateInfo = mainMonth ? rateOfDay(mainMonth + '-01') : btMonthKwhRate(projId, bldgId, billMonth({ start: billStart, end: billEnd }, null));
  result.blendedRate = result.rateInfo ? result.rateInfo.rate : null;
  result.rateByMonth = rateByMonth;

  return result;
}

/**
 * Return true if any daily summary exists for the building in the date range.
 * Used to decide whether to show the BAS Analysis button on a bill row.
 *
 * @param {string} projId
 * @param {string} bldgId
 * @param {string} start  'YYYY-MM-DD'
 * @param {string} end    'YYYY-MM-DD'
 * @returns {boolean}
 */
function btHasBASDataForPeriod(projId, bldgId, start, end) {
  var basData = btGetData(projId);
  if (!basData) return false;
  var bldgBAS = basData.buildings && basData.buildings[bldgId];
  if (!bldgBAS) return false;
  for (var equipId in bldgBAS.equipment) {
    if (!bldgBAS.equipment.hasOwnProperty(equipId)) continue;
    var days = bldgBAS.equipment[equipId].days || {};
    for (var dk in days) {
      if (days.hasOwnProperty(dk) && dk >= start && dk <= end) return true;
    }
  }
  return false;
}

/* ── SUBTAB RENDERER ─────────────────────────────────────────────────────── */

/**
 * Render the Bill Correlation subtab into #bt-subtab-body.
 * Two-column layout: bill list on the left, analysis panel on the right.
 */
function btRenderBillCorrelation() {
  var el = document.getElementById('bt-subtab-body');
  if (!el) return;

  var projId = window._activeProjId || null;
  if (!projId) {
    el.innerHTML =
      '<div style="padding:32px;text-align:center;color:var(--text3);">Select a project to view bill correlation.</div>';
    return;
  }

  if (!_btSelBldg) {
    el.innerHTML = '<div style="padding:32px;text-align:center;color:var(--text3);">Select a building above.</div>';
    return;
  }

  var basData = btGetData(projId);
  var hasBAS = basData && basData.buildings && basData.buildings[_btSelBldg];
  if (!hasBAS) {
    el.innerHTML = [
      '<div style="padding:40px;text-align:center;">',
      '<div style="font-size:13px;color:var(--text3);margin-bottom:10px;">',
      'No BAS trend data imported for this building.',
      '</div>',
      '<div style="font-size:12px;color:var(--text3);">',
      'Import a WebCTRL CSV export to enable bill correlation analysis.',
      '</div>',
      '</div>',
    ].join('');
    return;
  }

  var bills = btGetBillsForBldg(projId, _btSelBldg);
  if (bills.length === 0) {
    el.innerHTML = [
      '<div style="padding:40px;text-align:center;">',
      '<div style="font-size:13px;color:var(--text3);">',
      'No utility bills found for this building.',
      '</div>',
      '<div style="font-size:12px;color:var(--text3);margin-top:6px;">',
      'Add bills in the Utility Data tool to enable bill correlation.',
      '</div>',
      '</div>',
    ].join('');
    return;
  }

  el.innerHTML = [
    '<div style="display:flex;height:100%;min-height:0;gap:0;">',
    '<div id="bt-bill-list-panel" style="width:270px;flex-shrink:0;border-right:1px solid var(--border);overflow-y:auto;background:var(--s1);">',
    btBuildBillListHTML(projId, _btSelBldg, bills),
    '</div>',
    '<div id="bt-bill-analysis-panel" style="flex:1;overflow-y:auto;padding:20px 24px;">',
    _btSelBillStart ? btBuildBillAnalysisHTML(projId, _btSelBldg, bills) : btBuildBillAnalysisPrompt(),
    '</div>',
    '</div>',
  ].join('');

  // Register tab button now that the subtab bar exists
  btPhase4RegisterTab();
}

/**
 * Build the left-panel bill list HTML.
 * Bills are grouped by commodity.  Each row shows date range, usage, and cost.
 * A green dot appears when BAS trend data exists for the period.
 *
 * @param {string} projId
 * @param {string} bldgId
 * @param {Array}  bills
 * @returns {string} HTML
 */
function btBuildBillListHTML(projId, bldgId, bills) {
  if (!bills || bills.length === 0) {
    return '<div style="padding:16px;font-size:12px;color:var(--text3);">No bills found.</div>';
  }

  var html = [
    '<div style="padding:8px 12px 6px;font-size:10px;font-weight:600;text-transform:uppercase;',
    'letter-spacing:.5px;color:var(--text3);border-bottom:1px solid var(--border);">',
    'Utility Bills (' + bills.length + ')',
    '</div>',
  ];

  // Group bills by commodity
  var grouped = {};
  for (var i = 0; i < bills.length; i++) {
    var c = bills[i].commodity;
    if (!grouped[c]) grouped[c] = [];
    grouped[c].push(bills[i]);
  }

  var commodityOrder = ['Electric', 'Gas', 'Propane', 'Water'];
  var allComm = Object.keys(grouped);
  var ordered = [];
  for (var ci = 0; ci < commodityOrder.length; ci++) {
    if (grouped[commodityOrder[ci]]) ordered.push(commodityOrder[ci]);
  }
  for (var oi = 0; oi < allComm.length; oi++) {
    if (ordered.indexOf(allComm[oi]) === -1) ordered.push(allComm[oi]);
  }

  for (var gi = 0; gi < ordered.length; gi++) {
    var comm = ordered[gi];
    var commBills = grouped[comm];
    var commColor = comm === 'Electric' ? 'var(--em2)' : comm === 'Gas' ? 'var(--warn)' : 'var(--text2)';

    html.push(
      '<div style="padding:4px 12px 3px;font-size:10px;font-weight:700;text-transform:uppercase;',
      'letter-spacing:.5px;color:' + commColor + ';border-bottom:1px solid var(--border);">',
      comm,
      '</div>',
    );

    for (var bi = 0; bi < commBills.length; bi++) {
      var bill = commBills[bi];
      var isSel = bill.start === _btSelBillStart && bill.end === _btSelBillEnd;
      var hasBASData = btHasBASDataForPeriod(projId, bldgId, bill.start, bill.end);

      var usageStr =
        bill.usage > 0 ? bill.usage.toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' ' + bill.usageUnit : '—';
      var costStr =
        bill.totalCost > 0
          ? '$' + bill.totalCost.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : '—';

      var dot = hasBASData
        ? '<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--green);margin-left:5px;flex-shrink:0;" title="BAS trend data available for this period"></span>'
        : '<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--border);margin-left:5px;flex-shrink:0;" title="No BAS data for this period"></span>';

      var bg = isSel ? 'background:var(--accent);' : '';
      var textColor = isSel ? 'color:#fff;' : 'color:var(--text);';
      var subColor = isSel ? 'color:#ffffff;' : 'color:var(--text3);';
      var hoverAttr = isSel
        ? ''
        : ' onmouseover="this.style.background=\'var(--s2)\'" onmouseout="this.style.background=\'transparent\'"';

      var onClick =
        "btSelectBill('" +
        projId +
        "','" +
        bldgId +
        "','" +
        bill.start +
        "','" +
        bill.end +
        "'," +
        bill.totalCost +
        ',' +
        bill.usage +
        ",'" +
        bill.commodity +
        "')";

      html.push(
        '<div onclick="' + onClick + '"' + hoverAttr + ' style="',
        'padding:7px 12px;cursor:pointer;border-bottom:1px solid var(--border);',
        'transition:background 0.1s;' + bg + textColor,
        '">',
        '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:2px;">',
        '<span style="font-size:11px;font-weight:600;">' +
          _btFmtDate(bill.start) +
          '–' +
          _btFmtDate(bill.end) +
          '</span>',
        dot,
        '</div>',
        '<div style="font-size:11px;' + subColor + '">',
        usageStr + ' · ' + costStr,
        '</div>',
        '</div>',
      );
    }
  }

  html.push(
    '<div style="padding:7px 12px;font-size:10px;color:var(--text3);border-top:1px solid var(--border);">',
    '<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--green);vertical-align:middle;margin-right:3px;"></span>BAS data available  ',
    '<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--border);vertical-align:middle;margin-right:3px;margin-left:4px;"></span>No BAS data',
    '</div>',
  );

  return html.join('');
}

/**
 * Placeholder shown in the analysis panel before a bill is selected.
 * @returns {string} HTML
 */
function btBuildBillAnalysisPrompt() {
  return [
    '<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;',
    'min-height:220px;height:100%;text-align:center;">',
    '<div style="font-size:30px;margin-bottom:12px;">&#128200;</div>',
    '<div style="font-size:14px;color:var(--text2);font-weight:500;margin-bottom:6px;">Select a bill to analyze</div>',
    '<div style="font-size:12px;color:var(--text3);max-width:300px;line-height:1.5;">',
    'Click any bill on the left to see how BAS fault activity during that billing period may have contributed to energy waste.',
    '</div>',
    '</div>',
  ].join('');
}

/**
 * Handle bill selection — store state and refresh both panels in place.
 *
 * @param {string} projId
 * @param {string} bldgId
 * @param {string} start
 * @param {string} end
 * @param {number} totalCost
 * @param {number} usage
 * @param {string} commodity
 */
function btSelectBill(projId, bldgId, start, end, totalCost, usage, commodity) {
  _btSelBillStart = start;
  _btSelBillEnd = end;
  _btSelBillCost = totalCost;
  _btSelBillUsage = usage;
  _btSelBillCommodity = commodity;

  var listPanel = document.getElementById('bt-bill-list-panel');
  var analysisPanel = document.getElementById('bt-bill-analysis-panel');

  if (!listPanel || !analysisPanel) {
    // Full re-render if panels have been torn down
    btRenderBillCorrelation();
    return;
  }

  var bills = btGetBillsForBldg(projId, bldgId);
  listPanel.innerHTML = btBuildBillListHTML(projId, bldgId, bills);
  analysisPanel.innerHTML = btBuildBillAnalysisHTML(projId, bldgId, bills);
}

/**
 * Build the right-panel analysis HTML for the currently selected bill.
 * Shows coverage card, runtime summary, fault activity, waste estimate, and
 * an optional per-equipment breakdown.
 *
 * @param {string} projId
 * @param {string} bldgId
 * @param {Array}  bills  — full bill list used to locate the prior period
 * @returns {string} HTML
 */
function btBuildBillAnalysisHTML(projId, bldgId, bills) {
  var start = _btSelBillStart;
  var end = _btSelBillEnd;
  var totalCost = _btSelBillCost;
  var usage = _btSelBillUsage;
  var commodity = _btSelBillCommodity;

  // Find matching bill object for usageUnit label
  var selBill = null;
  for (var si = 0; si < bills.length; si++) {
    if (bills[si].start === start && bills[si].end === end) {
      selBill = bills[si];
      break;
    }
  }
  var usageUnit = selBill ? selBill.usageUnit : '';

  // BAS data for this period
  var period = btGetBASForBillPeriod(projId, bldgId, start, end, totalCost, usage, commodity);
  var noDays = !period || period.dayCount === 0;

  // Find prior bill (same commodity, ends before this period starts)
  var priorBill = null;
  for (var pi = 0; pi < bills.length; pi++) {
    var pb = bills[pi];
    if (pb.commodity !== commodity) continue;
    if (pb.end < start) {
      if (!priorBill || pb.end > priorBill.end) priorBill = pb;
    }
  }
  var priorPeriod = null;
  if (priorBill) {
    priorPeriod = btGetBASForBillPeriod(
      projId,
      bldgId,
      priorBill.start,
      priorBill.end,
      priorBill.totalCost,
      priorBill.usage,
      commodity,
    );
  }

  var blendedRate = period ? period.blendedRate : null;

  var html = [];

  // ── Bill Header ──────────────────────────────────────────────────────────
  var costStr =
    totalCost > 0
      ? '$' + totalCost.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : '—';
  var usageStr = usage > 0 ? usage.toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' ' + usageUnit : '';
  var rateStr = blendedRate
    ? ' ·  Fault dollars ' + btMonthRateLabel(period.rateInfo)
    : ' ·  kWh rate unavailable (no electric bill with a kWh charge)';
  if (commodity === 'Electric' && totalCost > 0 && usage > 0) {
    rateStr += ' ·  Bill average cost per kWh, all charges: $' + btRound(totalCost / usage, 5).toFixed(5);
  }

  html.push(
    '<div style="margin-bottom:16px;">',
    '<div style="font-size:15px;font-weight:600;color:var(--text);margin-bottom:3px;">',
    commodity + ' Bill — ' + _btFmtDate(start) + ' to ' + _btFmtDate(end),
    '</div>',
    '<div style="font-size:12px;color:var(--text3);">',
    costStr + (usageStr ? ' · ' + usageStr : '') + rateStr,
    '</div>',
    '</div>',
  );

  // ── BAS Coverage ─────────────────────────────────────────────────────────
  if (noDays) {
    html.push(
      '<div style="background:var(--s2);border:1px solid var(--border);border-radius:8px;',
      'padding:16px 20px;margin-bottom:16px;text-align:center;">',
      '<div style="font-size:13px;color:var(--text3);">',
      'No BAS trend data found for this billing period.',
      '</div>',
      '<div style="font-size:11px;color:var(--text3);margin-top:4px;">',
      'Import WebCTRL data covering ' + _btFmtDate(start) + '–' + _btFmtDate(end) + ' to enable this analysis.',
      '</div>',
      '</div>',
    );
  } else {
    var billDays = _btDaysBetween(start, end);
    var coveragePct = billDays > 0 ? Math.round((period.dayCount / billDays) * 100) : 0;
    var coverageColor = coveragePct >= 80 ? 'var(--green)' : coveragePct >= 50 ? 'var(--amber)' : 'var(--red)';
    var equipCount = Object.keys(period.equipment).length;

    // Coverage summary bar
    html.push(
      '<div style="background:var(--s2);border:1px solid var(--border);border-radius:8px;',
      'padding:10px 16px;margin-bottom:14px;display:flex;align-items:center;gap:16px;">',
      _btStatCell(coveragePct + '%', 'Coverage', coverageColor),
      '<div style="width:1px;height:32px;background:var(--border);"></div>',
      _btStatCell(period.dayCount + '', 'Days w/ Data', 'var(--text)'),
      '<div style="width:1px;height:32px;background:var(--border);"></div>',
      _btStatCell(equipCount + '', 'Equipment', 'var(--text)'),
      '</div>',
    );

    // Runtime summary
    html.push(btBuildRuntimeCard(period, priorPeriod));

    // Fault activity
    html.push(btBuildFaultCard(period, priorPeriod, blendedRate));

    // Waste estimate (only when blended rate available and waste > 0)
    if (blendedRate && period.estWasteDollars > 0) {
      html.push(btBuildWasteCard(period, priorPeriod, totalCost));
    }

    // Per-equipment breakdown (only when > 1 unit)
    if (equipCount > 1) {
      html.push(btBuildEquipmentTable(period, blendedRate));
    }
  }

  // Prior period note
  if (priorBill) {
    html.push(
      '<div style="font-size:11px;color:var(--text3);margin-top:10px;padding-top:8px;border-top:1px solid var(--border);">',
      'Comparison period: ' + _btFmtDate(priorBill.start) + '–' + _btFmtDate(priorBill.end),
      priorPeriod && priorPeriod.dayCount === 0 ? ' (no BAS data available for this period)' : '',
      '</div>',
    );
  }

  return html.join('');
}

/**
 * Build the Runtime Summary table card.
 *
 * @param {Object}      period
 * @param {Object|null} prior
 * @returns {string} HTML
 */
function btBuildRuntimeCard(period, prior) {
  var rt = period.runtimeTotals;
  var prt = prior ? prior.runtimeTotals : null;

  function deltaSpan(cur, prev) {
    if (prev === null || prev === undefined || prev === 0) return '';
    var d = btRound(cur - prev, 1);
    var pct = Math.round((d / prev) * 100);
    var col = d > 0 ? 'var(--red)' : 'var(--green)';
    return (
      '<span style="font-size:10px;color:' +
      col +
      ';margin-left:4px;" title="vs. prior billing period">' +
      (d > 0 ? '+' : '') +
      pct +
      '%</span>'
    );
  }

  var metrics = [
    {
      label: 'Total Fan Hours',
      tip: 'Hours the supply fan ran across all equipment during this billing period',
      val: rt.fanHours,
      prev: prt ? prt.fanHours : null,
    },
    {
      label: 'Occupied Hours',
      tip: 'Scheduled occupied hours with BAS data coverage',
      val: rt.occupiedHours,
      prev: prt ? prt.occupiedHours : null,
    },
    {
      label: 'Cooling Active',
      tip: 'Hours cooling valve averaged >5% open during occupied time',
      val: rt.coolingHours,
      prev: prt ? prt.coolingHours : null,
    },
    {
      label: 'Heating Active',
      tip: 'Hours heating valve averaged >5% open during occupied time',
      val: rt.heatingHours,
      prev: prt ? prt.heatingHours : null,
    },
  ];

  var rows = '';
  for (var i = 0; i < metrics.length; i++) {
    var m = metrics[i];
    var valFmt = btRound(m.val, 1).toLocaleString('en-US', { maximumFractionDigits: 1 }) + ' hours';
    var prevFmt =
      m.prev !== null && m.prev !== undefined
        ? btRound(m.prev, 1).toLocaleString('en-US', { maximumFractionDigits: 1 }) + ' hours'
        : '—';
    rows += [
      '<tr>',
      '<td style="padding:5px 8px;font-size:12px;color:var(--text2);" title="' + m.tip + '">' + m.label + '</td>',
      '<td style="padding:5px 8px;font-size:12px;font-weight:600;color:var(--text);text-align:right;">' +
        valFmt +
        deltaSpan(m.val, m.prev) +
        '</td>',
      '<td style="padding:5px 8px;font-size:11px;color:var(--text3);text-align:right;">' + prevFmt + '</td>',
      '</tr>',
    ].join('');
  }

  return _btTableCard('Runtime Summary', ['Metric', 'This Period', 'Prior Period'], rows, '');
}

/**
 * Build the Fault Activity table card.
 *
 * @param {Object}      period
 * @param {Object|null} prior
 * @param {number|null} blendedRate
 * @returns {string} HTML
 */
function btBuildFaultCard(period, prior, blendedRate) {
  var ft = period.faultTotals;
  var pft = prior ? prior.faultTotals : null;
  var defs = [
    {
      key: 'afterHours',
      label: 'After-Hours Operation',
      tip: 'Fan running outside the scheduled occupied window',
      kwhFactor: BT_FAULT_KW.afterHours,
    },
    {
      key: 'shc',
      label: 'Simultaneous Heat+Cool',
      tip: 'Both heating and cooling valves >10% simultaneously during occupied hours',
      kwhFactor: BT_FAULT_KW.shc,
    },
    {
      key: 'economizer',
      label: 'Economizer Miss',
      tip: 'Outside air damper <20% when the outside air temperature is <75°F and cooling load active — free cooling opportunity missed',
      kwhFactor: BT_FAULT_KW.economizer,
    },
    {
      key: 'setpointDeviation',
      label: 'Setpoint Deviation',
      tip: 'Supply air temperature or zone temperature deviated >5°F from setpoint during occupied hours (control quality, no kWh estimate)',
      kwhFactor: 0,
    },
    {
      key: 'override',
      label: 'BAS Overrides',
      tip: 'BAS points in override/manual mode during occupied hours (control quality, no kWh estimate)',
      kwhFactor: 0,
    },
    {
      key: 'hunting',
      label: 'Valve Hunting',
      tip: '>6 reversals with >10% amplitude in a 1-hour window (mechanical wear risk)',
      kwhFactor: 0,
    },
  ];

  var hasAny = false;
  for (var fi = 0; fi < defs.length; fi++) {
    if ((ft[defs[fi].key] || 0) > 0) {
      hasAny = true;
      break;
    }
  }

  if (!hasAny) {
    return [
      '<div style="margin-bottom:14px;">',
      '<div style="font-size:12px;font-weight:600;color:var(--text);margin-bottom:6px;">Fault Activity</div>',
      '<div style="background:var(--s2);border:1px solid var(--border);border-radius:7px;',
      'padding:12px 16px;font-size:12px;color:var(--green);">',
      '✓ No fault hours detected during this billing period.',
      '</div>',
      '</div>',
    ].join('');
  }

  var rows = '';
  for (var i = 0; i < defs.length; i++) {
    var d = defs[i];
    var hrs = ft[d.key] || 0;
    if (hrs === 0) continue;

    var prevHrs = pft ? pft[d.key] || 0 : null;
    var estKwh = d.kwhFactor > 0 ? btRound(hrs * d.kwhFactor, 1) : null;
    var estCost = estKwh !== null && blendedRate ? btRound(estKwh * blendedRate, 2) : null;

    var deltaHtml = '';
    if (prevHrs !== null && prevHrs > 0) {
      var delta = btRound(hrs - prevHrs, 1);
      var dcol = delta > 0 ? 'var(--red)' : 'var(--green)';
      deltaHtml =
        '<span style="font-size:10px;color:' +
        dcol +
        ';margin-left:4px;" title="vs. prior period">' +
        (delta > 0 ? '+' : '') +
        delta +
        ' hours</span>';
    }

    var costCell =
      estCost !== null
        ? '$' + estCost.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : estKwh !== null
          ? '<span style="color:var(--text3);">rate unavailable</span>'
          : '—';

    rows += [
      '<tr>',
      '<td style="padding:5px 8px;font-size:12px;color:var(--text2);" title="' + d.tip + '">' + d.label + '</td>',
      '<td style="padding:5px 8px;font-size:12px;font-weight:600;color:var(--red);text-align:right;">' +
        btRound(hrs, 1).toLocaleString('en-US', { maximumFractionDigits: 1 }) +
        (btRound(hrs, 1) === 1 ? ' hour' : ' hours') +
        deltaHtml +
        '</td>',
      '<td style="padding:5px 8px;font-size:11px;color:var(--text3);text-align:right;">' +
        (estKwh !== null ? estKwh.toLocaleString('en-US', { maximumFractionDigits: 1 }) + ' kWh' : '—') +
        '</td>',
      '<td style="padding:5px 8px;font-size:12px;font-weight:600;color:var(--red);text-align:right;">' +
        costCell +
        '</td>',
      '</tr>',
    ].join('');
  }

  var hdrNote =
    '<span style="font-weight:400;font-style:italic;font-size:9px;" title="Estimated from blended $/kWh and 20 kW default HVAC load. Accuracy ±25%.">±25%</span>';

  return _btTableCard('Fault Activity', ['Fault Type', 'Hours', 'Estimated kWh', 'Estimated $ ' + hdrNote], rows, '');
}

/**
 * Build the Estimated Waste summary card.
 *
 * @param {Object}      period
 * @param {Object|null} prior
 * @param {number}      billTotal   — total bill cost for "% of bill" calc
 * @returns {string} HTML
 */
function btBuildWasteCard(period, prior, billTotal) {
  var waste = period.estWasteDollars;
  var priorWaste = prior ? prior.estWasteDollars : null;

  var deltaBadge = '';
  if (priorWaste !== null && priorWaste > 0) {
    var d = btRound(waste - priorWaste, 2);
    var dcol = d > 0 ? 'var(--red)' : 'var(--green)';
    deltaBadge =
      '<span style="font-size:13px;color:' +
      dcol +
      ';margin-left:10px;" title="vs. prior billing period">' +
      (d > 0 ? '+' : '') +
      '$' +
      Math.abs(d).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
      '</span>';
  }

  var pctLine =
    billTotal > 0 && waste > 0
      ? '<div style="font-size:11px;color:var(--text3);margin-top:4px;">' +
        btRound((waste / billTotal) * 100, 1) +
        '% of total bill</div>'
      : '';

  return [
    '<div style="margin-bottom:14px;background:rgba(239,68,68,0.06);',
    'border:1px solid rgba(239,68,68,0.28);border-radius:8px;padding:12px 18px;">',
    '<div style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.5px;color:var(--text3);margin-bottom:5px;">',
    'Estimated Waste This Period',
    '<span style="font-weight:400;font-style:italic;font-size:9px;margin-left:4px;" title="Energy fault estimate only (After-Hours, SHC, Economizer). Based on blended rate and 20 kW default HVAC load assumption. Accuracy ±25%.">±25%</span>',
    '</div>',
    '<div style="font-size:24px;font-weight:800;color:var(--red);">',
    '$' + waste.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    deltaBadge,
    '</div>',
    pctLine,
    '</div>',
  ].join('');
}

/**
 * Build a per-equipment breakdown table.
 *
 * @param {Object}      period
 * @param {number|null} blendedRate
 * @returns {string} HTML
 */
function btBuildEquipmentTable(period, blendedRate) {
  var equip = period.equipment;
  var ids = Object.keys(equip).sort();

  var rows = '';
  for (var i = 0; i < ids.length; i++) {
    var eid = ids[i];
    var e = equip[eid];
    var totalFaultHrs = 0;
    for (var fk in e.faults) {
      if (e.faults.hasOwnProperty(fk)) totalFaultHrs += e.faults[fk] || 0;
    }
    totalFaultHrs = btRound(totalFaultHrs, 1);
    var wasteStr =
      blendedRate && e.estWaste > 0
        ? '$' + btRound(e.estWaste, 2).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : '—';
    rows += [
      '<tr>',
      '<td style="padding:5px 8px;font-size:11px;font-weight:600;color:var(--text);">' + eid + '</td>',
      '<td style="padding:5px 8px;font-size:11px;color:var(--text2);text-align:right;">' +
        btRound(e.runtimeHours, 1).toLocaleString('en-US', { maximumFractionDigits: 1 }) +
        '</td>',
      '<td style="padding:5px 8px;font-size:11px;color:' +
        (totalFaultHrs > 0 ? 'var(--red)' : 'var(--text2)') +
        ';text-align:right;">' +
        totalFaultHrs.toLocaleString('en-US', { maximumFractionDigits: 1 }) +
        '</td>',
      '<td style="padding:5px 8px;font-size:11px;font-weight:600;color:var(--red);text-align:right;">' +
        wasteStr +
        '</td>',
      '</tr>',
    ].join('');
  }

  return _btTableCard('Equipment Breakdown', ['Equipment', 'Fan Hours', 'Fault Hours', 'Estimated Waste'], rows, '');
}

/* ── UTILITY-DATA.JS ENTRY POINT ─────────────────────────────────────────── */

/**
 * Called from the "BAS Analysis" button on a utility bill row.
 * Navigates to the BAS Trends view, sets active building, and opens the
 * Bill Correlation subtab pre-selected on the given billing period.
 *
 * @param {string} projId
 * @param {string} bldgId
 * @param {string} billStart  'YYYY-MM-DD'
 * @param {string} billEnd    'YYYY-MM-DD'
 */
function btOpenBillCorrelation(projId, bldgId, billStart, billEnd) {
  // Navigate to BAS Trends via sidebar
  if (typeof sv === 'function') {
    var sidebarBtn = document.querySelector('[data-sidebar-id="bas-trends"]');
    sv('bas-trends', sidebarBtn);
  }

  // Set state before rendering
  window._activeProjId = projId;
  _btSelBldg = bldgId;
  _btSubtab = 'billcorr';
  _btSelBillStart = billStart;
  _btSelBillEnd = billEnd;
  _btSelBillCost = null;
  _btSelBillUsage = null;
  _btSelBillCommodity = null;

  btRenderView();
}

/* ── SHARED HTML HELPERS ─────────────────────────────────────────────────── */

/**
 * Render a standard section card with a table inside it.
 * Keeps table rendering DRY across Runtime, Fault, and Equipment cards.
 *
 * @param {string} title
 * @param {Array}  headers   — header cell strings
 * @param {string} rowsHtml  — pre-built <tr> HTML
 * @param {string} extra     — optional HTML appended after the table
 * @returns {string} HTML
 */
function _btTableCard(title, headers, rowsHtml, extra) {
  var thHtml = headers
    .map(function (h, idx) {
      var align = idx === 0 ? 'left' : 'right';
      return (
        '<th style="padding:5px 8px;font-size:10px;font-weight:600;color:var(--text3);text-align:' +
        align +
        ';text-transform:uppercase;letter-spacing:.4px;">' +
        h +
        '</th>'
      );
    })
    .join('');

  return [
    '<div style="margin-bottom:14px;">',
    '<div style="font-size:12px;font-weight:600;color:var(--text);margin-bottom:5px;">' + title + '</div>',
    '<table style="width:100%;border-collapse:collapse;background:var(--s2);border:1px solid var(--border);border-radius:7px;overflow:hidden;">',
    '<thead><tr style="background:var(--s1);">' + thHtml + '</tr></thead>',
    '<tbody>' + rowsHtml + '</tbody>',
    '</table>',
    extra || '',
    '</div>',
  ].join('');
}

/**
 * Render a small statistic cell for the coverage bar.
 *
 * @param {string} value
 * @param {string} label
 * @param {string} color
 * @returns {string} HTML
 */
function _btStatCell(value, label, color) {
  return [
    '<div style="text-align:center;min-width:52px;">',
    '<div style="font-size:20px;font-weight:800;color:' + color + ';">' + value + '</div>',
    '<div style="font-size:10px;color:var(--text3);">' + label + '</div>',
    '</div>',
  ].join('');
}

/**
 * Format a YYYY-MM-DD date string for display (M/D/YYYY).
 * @param {string} ds
 * @returns {string}
 */
function _btFmtDate(ds) {
  if (!ds) return '—';
  var p = ds.split('-');
  if (p.length !== 3) return ds;
  return parseInt(p[1], 10) + '/' + parseInt(p[2], 10) + '/' + p[0];
}

/**
 * Count calendar days between two YYYY-MM-DD strings, inclusive.
 * @param {string} start
 * @param {string} end
 * @returns {number}
 */
function _btDaysBetween(start, end) {
  if (!start || !end) return 0;
  return calcDays(start, end, true); // both dates count
}

/* ── TREND GRAPH (backlog 8892eba5) ──────────────────────────────────────────────
   Reads the PulseForge wide trend CSV (timestamp_utc, timestamp_local, epoch_ms, then one column per point named
   "<Equipment>_—_<Point>") and draws it in the "Trend Graph" subtab: WebCTRL-style drag pan, SkySpark-style toolbar.
   Display only: no savings, baseline, rate or fault number is computed here, and the daily summaries above are not touched.
   Storage: the sample arrays (epoch ms + value per point) live in the local IndexedDB store "blobs" of database
   "ch-picture-folder" (app/picture-folder.js, key "trendgraph|<project>|<building>|<unit tag>"): local to this browser, never
   synced. The small meta (point names, first/last sample, count) is in en_bas_<project> at equipment.graph. With the backend on, each unit is
   also shared as one gzip file (see "shared trend data" below) and its pointer is equipment.graph.blob.
   ──────────────────────────────────────────────────────────────────────────── */

var BT_GRAPH_KEY_PREFIX = 'trendgraph|';
var BT_PF_HEAD = 'timestamp_utc,timestamp_local,epoch_ms';
var BT_PF_SEP = '_\u2014_'; // "_" + em dash + "_" between the equipment and the point in a PulseForge column name
var BT_GRAPH_REMOTE_ASK_UNITS = 12; // more shared units than this that are not in this browser: the user is asked before the download (server traffic)
var BT_GRAPH_LINE_STYLES = [
  { id: 'solid', dash: [], css: '' },
  { id: 'dashed', dash: [9, 4], css: '9 4' },
  { id: 'dotted', dash: [1.5, 3.5], css: '1.5 3.5' },
]; // 12 colors x 3 styles = 36 different lines: 12 solid first, then dashed, then dotted, then it repeats
var BT_GRAPH_TIP_ROWS = 14; // several units: the tooltip lists at most this many lines (the nearest to the pointer first); one unit: all that fit the window
var BT_GRAPH_LEGEND_MAX_H = 150; // px: a longer legend scrolls inside this height
var BT_GRAPH_HOT_WIDTH = 3.5; // px: the line of the legend entry under the pointer
var BT_GRAPH_CHART_MIN_H = 280; // px: the least height of the lines part of the one chart; it uses the free height of the window ...
var BT_GRAPH_CHART_MAX_H = 760; // px: ... up to this height
var BT_GRAPH_ZONE_MIN_H = 90; // px: the plot of one zone in the template "one chart for each zone"
var BT_GRAPH_ZONE_MAX_H = 300;
var BT_GRAPH_LANE_H = 26; // px: the lane of one on/off point under the lines
var BT_GRAPH_LANE_GAP = 8; // px between the lines part and the lanes
var BT_GRAPH_DIM_ALPHA = 0.18; // the other lines while one is highlighted
var BT_GRAPH_GAP_MIN_MS = 3600000; // a gap is never shorter than 1 hour
var BT_GRAPH_GAP_FACTOR = 3; // a gap is longer than this many median sample intervals
var BT_GRAPH_CHANGE_ONLY_GAP_MS = 90000000; // 25 h: WebCTRL writes at least one row every 24 h for a trend that is recorded on a change only
var BT_GRAPH_CHANGE_ONLY_MIN_SHARE = 0.01; // recorded on a change: the quiet spans (longer than a gap, not longer than 25 h) are more than this share of the time (server outages of a 5-minute trend: 0.6 % or less in the real trend files) ...
var BT_GRAPH_CHANGE_ONLY_MIN_COUNT = 3; // ... and there are at least this many of them, or the rows are uneven:
var BT_GRAPH_CHANGE_ONLY_UNEVEN_SHARE = 0.1; // more than this share of the intervals is under half or over 1.5 x the median interval
var BT_GRAPH_DAY_MS = 86400000; // one day in ms for the trend graph's time windows, gaps and axis ticks (not a billing day count: that is calcDays)
var BT_GRAPH_AXIS_W = 58; // px: the numbers and the name of one Y axis
var BT_GRAPH_SIDE_W = 6; // px outside the axes
var BT_GRAPH_NO_AXIS_W = 16; // px: the right side of a chart with no axis there
var BT_GRAPH_WEEK_REF = new Date(2001, 0, 1).getTime(); // a Monday, local midnight: the x origin of the average week

/* ---- parse ---- */

function btIsPulseForgeHeader(line) {
  return String(line || '').replace(/^\uFEFF/, '').trim().toLowerCase().indexOf(BT_PF_HEAD) === 0;
}

function btPfSplitHeader(header) {
  var i = header.indexOf(BT_PF_SEP);
  if (i < 0) return { equip: '', point: header.replace(/_/g, ' ').trim() };
  return {
    equip: header.slice(0, i).replace(/_/g, ' ').trim(),
    point: header.slice(i + BT_PF_SEP.length).replace(/_/g, ' ').trim(),
  };
}

/** Sort two parallel arrays by time (only when they are not sorted already). */
function btGraphSortPair(t, y) {
  var sorted = true;
  for (var i = 1; i < t.length; i++) {
    if (t[i] < t[i - 1]) {
      sorted = false;
      break;
    }
  }
  if (sorted) return { t: Float64Array.from(t), y: Float64Array.from(y) };
  var idx = new Array(t.length);
  for (var k = 0; k < idx.length; k++) idx[k] = k;
  idx.sort(function (a, b) {
    return t[a] - t[b];
  });
  var t2 = new Float64Array(t.length);
  var y2 = new Float64Array(t.length);
  for (var j = 0; j < idx.length; j++) {
    t2[j] = t[idx[j]];
    y2[j] = y[idx[j]];
  }
  return { t: t2, y: y2 };
}

/**
 * Parse a PulseForge wide CSV. Time is the epoch_ms column (a true UTC instant; the graph shows it in the browser's zone).
 * A blank cell is NO new sample (never zero). Columns are grouped by the equipment prefix: one unit each.
 * Returns { meta, columns[], rows[] (empty), format:'pulseforge', pf:{ units:[{tag,label,points:[{name,header,t,y}]}], rowCount, badCells } }
 */
function btParsePulseForge(text) {
  var lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  var heads = csvParseLine(lines[0] || '', ',', { trim: true });
  var unitsByTag = {};
  var units = [];
  var pts = [];
  for (var c = 3; c < heads.length; c++) {
    var sp = btPfSplitHeader(heads[c]);
    var label = sp.equip || 'Trend';
    var tag = label.toUpperCase().replace(/\s+/g, '-');
    var u = unitsByTag[tag];
    if (!u) {
      u = unitsByTag[tag] = { tag: tag, label: label, points: [] };
      units.push(u);
    }
    var p = { col: c, name: sp.point || heads[c], header: heads[c], tArr: [], yArr: [], bad: 0 };
    u.points.push(p);
    pts.push(p);
  }
  var rowCount = 0;
  var bad = 0;
  for (var i = 1; i < lines.length; i++) {
    var line = lines[i];
    if (!line) continue;
    var parts = line.split(',');
    var ms = parseFloat(parts[2]);
    if (!isFinite(ms)) {
      ms = Date.parse(parts[0]);
      if (isNaN(ms)) {
        bad++;
        continue;
      }
    }
    rowCount++;
    for (var k = 0; k < pts.length; k++) {
      var cell = parts[pts[k].col];
      if (cell === undefined || cell === '') continue;
      var v = Number(cell);
      if (isNaN(v)) {
        var low = String(cell).trim().toLowerCase();
        v = low === 'true' ? 1 : low === 'false' ? 0 : NaN;
      }
      if (isNaN(v)) {
        bad++;
        pts[k].bad++; // shown in the import list: never dropped without a word
        continue;
      }
      pts[k].tArr.push(ms);
      pts[k].yArr.push(v);
    }
  }
  var outUnits = [];
  var emptyPoints = []; // columns with no number in any row: listed in the import, nothing to draw
  var columns = [{ index: 0, raw: 'timestamp', detected: 'timestamp' }];
  units.forEach(function (u2) {
    var kept = [];
    u2.points.forEach(function (p2) {
      if (!p2.tArr.length) {
        emptyPoints.push({ unit: u2.label, name: p2.name, bad: p2.bad });
        return;
      }
      var s = btGraphSortPair(p2.tArr, p2.yArr);
      kept.push({ name: p2.name, header: p2.header, t: s.t, y: s.y, bad: p2.bad });
      columns.push({ index: columns.length, raw: p2.header, detected: null, pfUnit: u2.label, pfPoint: kept[kept.length - 1] });
    });
    if (kept.length) outUnits.push({ tag: u2.tag, label: u2.label, points: kept });
  });
  return {
    meta: {},
    columns: columns,
    rows: [],
    format: 'pulseforge',
    pf: { units: outUnits, rowCount: rowCount, badCells: bad, emptyPoints: emptyPoints },
  };
}

/* ---- store ---- */

var _btGraphMem = {}; // key -> record (the loaded arrays; one copy)

function btGraphStoreOk() {
  return typeof _pictureFolderStoreRun === 'function' && typeof PICTURE_STORE_CACHE === 'string' && !!window.indexedDB;
}
function btGraphKey(projId, bldgId, tag) {
  return BT_GRAPH_KEY_PREFIX + projId + '|' + bldgId + '|' + tag;
}
function btGraphPut(key, rec) {
  return _pictureFolderStoreRun('readwrite', function (store) {
    return store.put(rec, key);
  }, PICTURE_STORE_CACHE).then(function () {
    _btGraphMem[key] = rec;
  });
}
function btGraphDel(key) {
  delete _btGraphMem[key];
  if (!btGraphStoreOk()) return Promise.resolve();
  return _pictureFolderStoreRun('readwrite', function (store) {
    return store.delete(key);
  }, PICTURE_STORE_CACHE);
}
function btGraphGet(key) {
  if (_btGraphMem[key]) return Promise.resolve(_btGraphMem[key]);
  if (!btGraphStoreOk()) return Promise.resolve(null);
  return _pictureFolderStoreRun('readonly', function (store) {
    return store.get(key);
  }, PICTURE_STORE_CACHE).then(
    function (rec) {
      if (rec) _btGraphMem[key] = rec;
      return rec || null;
    },
    function () {
      return null;
    },
  );
}

/* ---- shared trend data (backlog 86cca62c) ----
   The samples of a unit are also kept as ONE gzip file in the Storage bucket of pdf-sync (the path of the audit pictures: _pdfUploadCommit,
   _pdfDownload; no server change). Key: trend/<project>/<building>/<unit tag>/<sha256 of the file> (the server never overwrites a key, so a
   changed unit gets a new key). The pointer { key, sha256, size, points, updatedAt } is saved in en_bas_<project> at equipment[tag].graph.blob,
   and only AFTER the upload worked. File layout (little-endian), then gzip: "CHT1", uint32 header length, header JSON padded to 4 bytes
   { v, tag, label, points: [{ name, header, n }] }, then per point n int32 time steps in whole seconds (the first is absolute) and n float32
   values (NaN stays NaN). Time is kept to the second and values to float32: the graph is display only.
   A browser downloads a unit only when the user selects one of its points (btGraphLoadUnit) and keeps it in the local store with the sha256
   (rec.blobSha); it downloads again only when the pointer names another sha256. ONE encode and ONE decode function: btTrendBlobEncode/Decode. */

var BT_SHARE_MAGIC = 'CHT1';
var BT_SHARE_WAITING = 'waiting for the end of the zip run'; // a flag value in the unit records of the browsers, not a text on the page: a unit with it uploads in the next step (btTzShareStep)

/** Sharing works only with the backend on (the gate of the picture store) and a browser that can gzip. */
function btShareAvailable() {
  return typeof pictureStoreAvailable === 'function' && pictureStoreAvailable() && typeof CompressionStream === 'function' && typeof DecompressionStream === 'function' && typeof _pdfUploadCommit === 'function' && btGraphStoreOk();
}

var BT_SHARE_MAX_RAW_BYTES = 512 * 1024 * 1024; // a decoded trend file larger than this is refused (largest real unit is far below it)
function btShareStreamBytes(bytes, transform) {
  var seen = 0;
  var limit = new TransformStream({
    transform: function (chunk, controller) {
      seen += chunk.byteLength;
      if (seen > BT_SHARE_MAX_RAW_BYTES) throw new Error('the shared file is larger than ' + BT_SHARE_MAX_RAW_BYTES / 1048576 + ' MB when unpacked');
      controller.enqueue(chunk);
    },
  });
  return new Response(new Blob([bytes]).stream().pipeThrough(transform).pipeThrough(limit)).arrayBuffer().then(function (buf) {
    return new Uint8Array(buf);
  });
}

/** The record of one unit ({ tag, label, points: [{ name, header, t, y }] }) as gzip bytes. Resolves a Uint8Array. */
function btTrendBlobEncode(rec) {
  var enc = new TextEncoder();
  var head = enc.encode(
    JSON.stringify({
      v: 1,
      tag: rec.tag,
      label: rec.label,
      points: rec.points.map(function (p) {
        return { name: p.name, header: p.header, n: p.t.length };
      }),
    }),
  );
  var headBytes = Math.ceil(head.length / 4) * 4;
  var size = 8 + headBytes;
  rec.points.forEach(function (p) {
    size += p.t.length * 8;
  });
  var buf = new ArrayBuffer(size);
  var raw = new Uint8Array(buf);
  raw.set(enc.encode(BT_SHARE_MAGIC), 0);
  new DataView(buf).setUint32(4, head.length, true);
  raw.set(head, 8);
  var off = 8 + headBytes;
  rec.points.forEach(function (p) {
    var n = p.t.length;
    var steps = new Int32Array(buf, off, n);
    var vals = new Float32Array(buf, off + n * 4, n);
    var prev = 0;
    for (var i = 0; i < n; i++) {
      var sec = Math.round(p.t[i] / 1000);
      steps[i] = sec - prev;
      prev = sec;
      vals[i] = p.y[i];
    }
    off += n * 8;
  });
  return btShareStreamBytes(raw, new CompressionStream('gzip'));
}

/** The reverse of btTrendBlobEncode: gzip bytes to { v, tag, label, points: [{ name, header, t (ms), y }] }. Rejects on a file that is not one. */
function btTrendBlobDecode(bytes) {
  return btShareStreamBytes(bytes, new DecompressionStream('gzip')).then(function (raw) {
    if (raw.length < 8 || String.fromCharCode(raw[0], raw[1], raw[2], raw[3]) !== BT_SHARE_MAGIC) throw new Error('the shared file is not a trend file');
    var buf = raw.buffer;
    var headLen = new DataView(buf).getUint32(4, true);
    var head = JSON.parse(new TextDecoder().decode(raw.subarray(8, 8 + headLen)));
    var off = 8 + Math.ceil(headLen / 4) * 4;
    var dataBytes = (head.points || []).reduce(function (sum, hp) {
      return sum + (Number.isInteger(hp.n) && hp.n >= 0 ? hp.n * 8 : NaN);
    }, 0);
    if (off + dataBytes !== raw.length) throw new Error('the shared file is damaged (its length does not match its header)');
    var points = head.points.map(function (hp) {
      var n = hp.n;
      var steps = new Int32Array(buf, off, n);
      var vals = new Float32Array(buf, off + n * 4, n);
      off += n * 8;
      var t = new Float64Array(n);
      var y = new Float64Array(n);
      var sec = 0;
      for (var i = 0; i < n; i++) {
        sec += steps[i];
        t[i] = sec * 1000;
        y[i] = vals[i];
      }
      return { name: hp.name, header: hp.header, t: t, y: y };
    });
    return { v: 1, tag: head.tag, label: head.label, points: points };
  });
}

/** The pointer saved for a unit in en_bas_<project>, or null. */
function btShareBlobOf(projId, bldgId, tag) {
  var bldg = (btGetData(projId).buildings || {})[bldgId];
  var eq = bldg && bldg.equipment && bldg.equipment[tag];
  return (eq && eq.graph && eq.graph.blob) || null;
}

/* Storage URL-decodes the object path and refuses a key with characters outside its own set: a WebCTRL tag such as
   "Lobby 101| RTU-1" gave InvalidKey (server error 500). Each part keeps only letters, digits, "." and "-";
   every other character becomes "_" and the hex of its UTF-8 bytes ("_" itself too), so two different tags never give
   the same key. Pointers keep their full key, so files saved before stay readable. */
function btShareKeyPart(s) {
  return encodeURIComponent(String(s))
    .replace(/[^A-Za-z0-9.%-]/g, function (ch) { return '%' + ch.charCodeAt(0).toString(16).toUpperCase(); })
    .replace(/%/g, '_');
}

function btShareKey(projId, bldgId, tag, sha) {
  return 'trend/' + [projId, bldgId, tag].map(btShareKeyPart).join('/') + '/' + sha;
}

function btShareUploadReason(res) {
  if (!res) return 'no answer from the server';
  if (res.status === 'network-error') return 'network error';
  if (res.status === 'terminal') return 'the server holds other data at this key';
  return 'server error' + (res.httpStatus ? ' ' + res.httpStatus : '');
}

/** Upload the record. Resolves the pointer; the same sha256 as the pointer in `current` sends nothing. Rejects with the reason. */
function btShareUpload(projId, bldgId, rec, current) {
  return btTrendBlobEncode(rec).then(function (bytes) {
    return _pdfSha256HexFromBytes(bytes).then(function (sha) {
      if (current && current.sha256 === sha) return current;
      var key = btShareKey(projId, bldgId, rec.tag, sha);
      return _pdfWithAuthRetry(function () {
        return _pdfUploadCommit(key, _pdfBytesToBase64(bytes));
      }).then(function (res) {
        if (!res || res.status !== 'ok') throw new Error(btShareUploadReason(res));
        return { key: key, sha256: sha, size: bytes.length, points: rec.points.length, updatedAt: new Date().toISOString() };
      });
    });
  });
}

/** Download and decode the file a pointer names (the checksum is checked). Resolves the record with blobSha set. Rejects with the reason. */
function btShareFetch(blob) {
  return _pdfWithAuthRetry(function () {
    return _pdfDownload(blob.key);
  })
    .then(function (base64) {
      if (!base64) throw new Error('the shared file is not on the server');
      var bytes = _pdfBase64ToBytes(base64);
      return _pdfSha256HexFromBytes(bytes).then(function (sha) {
        if (sha !== blob.sha256) throw new Error('the shared file does not match its checksum');
        return btTrendBlobDecode(bytes);
      });
    })
    .then(function (rec) {
      rec.blobSha = blob.sha256;
      return rec;
    });
}

/**
 * Before an import merges: a unit with a pointer whose file this browser lacks (or holds an older one) is fetched first, so the merge
 * and the next upload hold the readings of the other users. Resolves { old, blob, readError }: old = the record to merge into (or null).
 * A file that cannot be read gives readError and the unit is not uploaded (the pointer must not move over data this browser has not seen).
 */
function btShareBase(projId, bldgId, tag, local) {
  var blob = btShareBlobOf(projId, bldgId, tag);
  if (!blob || !btShareAvailable() || (local && local.blobSha === blob.sha256)) return Promise.resolve({ old: local, blob: blob, readError: '' });
  return btShareFetch(blob).then(
    function (remote) {
      return { old: local ? { points: btGraphMergePoints(remote.points, local.points) } : remote, blob: blob, readError: '' };
    },
    function (err) {
      return { old: local, blob: blob, readError: (err && err.message) || String(err) };
    },
  );
}

/**
 * Store one unit: upload first, then the local copy (with blobSha). Resolves the pointer to save in en_bas (the old one when nothing
 * was uploaded; null when there is none). A unit that could not be shared keeps its data here and carries rec.notShared (the reason).
 */
function btShareStoreUnit(projId, bldgId, key, rec, base) {
  function put(pointer) {
    return btGraphPut(key, rec).then(function () {
      return pointer;
    });
  }
  function keep(reason, holdsOldFile) {
    rec.notShared = reason;
    if (base.blob && holdsOldFile) rec.blobSha = base.blob.sha256; // this copy holds everything of the old file and more
    return put(base.blob);
  }
  if (!btShareAvailable()) return base.blob ? keep('sharing is off in this browser (not signed in)', false) : put(null);
  if (base.readError) return keep('could not read the data shared before: ' + base.readError, false); // the old file was never merged in: the next import must fetch it again
  return btShareUpload(projId, bldgId, rec, base.blob).then(
    function (pointer) {
      rec.blobSha = pointer.sha256;
      return put(pointer);
    },
    function (err) {
      return keep('upload failed: ' + ((err && err.message) || String(err)), true);
    },
  );
}

/**
 * The zip loader stores a zip locally only: the unit waits (rec.notShared, a local flag) for the next upload step of the run (btTzShareStep: the start, a batch every BT_TZ_SHARE_BATCH_MS, the end).
 * blobSha stays what the local copy had, so the upload step still fetches a pointed file this browser never merged.
 */
function btShareDeferUnit(key, rec, local, blob) {
  rec.notShared = BT_SHARE_WAITING;
  if (local && local.blobSha) rec.blobSha = local.blobSha;
  return btGraphPut(key, rec).then(function () {
    return blob;
  });
}

/** Save the pointers (and the point list) of units just shared: ONE en_bas_<projId> write. */
function btShareSavePointers(projId, entries) {
  var data = btGetData(projId);
  entries.forEach(function (en) {
    var bldg = (data.buildings || {})[en.bldgId];
    var eq = bldg && bldg.equipment && bldg.equipment[en.tag];
    if (!eq || !eq.graph) return;
    eq.graph.points = en.rec.points.map(btGraphPointMeta);
    eq.graph.updatedAt = new Date().toISOString();
    if (en.pointer) eq.graph.blob = en.pointer;
  });
  btSaveData(projId, data, 'auto: share trend files'); // the uploads end long after the last click: with no cause no other user gets the pointers
}

/**
 * The upload step of the zip loader: upload every local unit that is not shared yet, ONCE each: the units the run touched (flag
 * BT_SHARE_WAITING), units kept from an earlier failure, and units stored before sharing existed (local data, no pointer). Each is merge-safe
 * (btShareBase). waitIdle runs between uploads (the pace of the loader); the pointers are saved at the end, ONE en_bas write per project.
 * only: nothing = every unit of every project (the start and the end of a run, "Share them"); { <btGraphKey>: true } = just these units (a batch
 * during a run: no read of the other unit records). Steps run one after the other (two callers never upload at once).
 * Resolves { total, shared, failed, sharedKeys }; a failure keeps the "Not shared" reason on the unit and saves no pointer (the next step tries
 * again). Never rejects.
 */
var _btShareStepChain = Promise.resolve();
function btTzShareStep(waitIdle, emit, only) {
  var step = _btShareStepChain.then(function () {
    return btTzShareStepNow(waitIdle, emit, only);
  });
  _btShareStepChain = step;
  return step;
}

function btTzShareStepNow(waitIdle, emit, only) {
  var result = { total: 0, shared: 0, failed: 0, sharedKeys: [] };
  if (!btShareAvailable()) return Promise.resolve(result);
  var todo = [];
  var byProject = {};
  return Promise.all(
    btGraphScopeUnits({ projId: null, bldgId: null })
      .filter(function (u) {
        return !only || only[btGraphKey(u.projId, u.bldgId, u.tag)];
      })
      .map(function (u) {
        return btGraphGet(btGraphKey(u.projId, u.bldgId, u.tag)).then(function (rec) {
          if (rec && (rec.notShared || !u.blob)) todo.push({ u: u, rec: rec });
        });
      }),
  )
    .then(function () {
      result.total = todo.length;
      if (!todo.length) return null;
      emit({ type: 'sharing', total: todo.length });
      return todo.reduce(function (chain, item) {
        return chain.then(function () {
          var u = item.u;
          var key = btGraphKey(u.projId, u.bldgId, u.tag);
          return btShareBase(u.projId, u.bldgId, u.tag, item.rec)
            .then(function (base) {
              var rec = { v: 1, tag: item.rec.tag, label: item.rec.label, points: (base.old || item.rec).points };
              return btShareStoreUnit(u.projId, u.bldgId, key, rec, base).then(function (pointer) {
                (byProject[u.projId] = byProject[u.projId] || []).push({ bldgId: u.bldgId, tag: u.tag, rec: rec, pointer: pointer });
                if (rec.notShared) result.failed++;
                else {
                  result.shared++;
                  result.sharedKeys.push(key);
                }
              });
            })
            .then(waitIdle);
        });
      }, Promise.resolve());
    })
    .then(function () {
      Object.keys(byProject).forEach(function (projId) {
        btShareSavePointers(projId, byProject[projId]);
      });
      if (result.total) emit({ type: 'shared', total: result.total, shared: result.shared, failed: result.failed });
      return result;
    })
    .catch(function (e) {
      result.failed = result.total - result.shared;
      emit({ type: 'shared', total: result.total, shared: result.shared, failed: result.failed, message: (e && e.message) || String(e) });
      return result;
    });
}

/** Merge two sorted series: the new samples win at the same time. */
function btGraphMergeSeries(t1, y1, t2, y2) {
  var n1 = t1.length;
  var n2 = t2.length;
  var t = new Float64Array(n1 + n2);
  var y = new Float64Array(n1 + n2);
  var a = 0;
  var b = 0;
  var n = 0;
  while (a < n1 || b < n2) {
    if (b >= n2 || (a < n1 && t1[a] < t2[b])) {
      t[n] = t1[a];
      y[n++] = y1[a++];
    } else if (a >= n1 || t2[b] < t1[a]) {
      t[n] = t2[b];
      y[n++] = y2[b++];
    } else {
      t[n] = t2[b];
      y[n++] = y2[b++];
      a++;
    }
  }
  return { t: t.slice(0, n), y: y.slice(0, n) };
}

/** The points of a unit after an import: the new points merged into the old ones of the same name; old points the file lacks stay. */
function btGraphMergePoints(oldPoints, newPoints) {
  var oldBy = {};
  oldPoints.forEach(function (p) {
    oldBy[p.name] = p;
  });
  var seen = {};
  var points = newPoints.map(function (p) {
    seen[p.name] = true;
    if (!oldBy[p.name]) return p;
    var m = btGraphMergeSeries(oldBy[p.name].t, oldBy[p.name].y, p.t, p.y);
    return { name: p.name, header: p.header, t: m.t, y: m.y };
  });
  Object.keys(oldBy).forEach(function (nm) {
    if (!seen[nm]) points.push(oldBy[nm]);
  });
  return points;
}

function btGraphPointMeta(pt) {
  return { name: pt.name, n: pt.t.length, first: pt.t[0], last: pt.t[pt.t.length - 1] };
}

/**
 * Adapter: the points of one WebCTRL trend zip (btMergeTrendFiles .series) in the shape btParsePulseForge returns
 * (parsed.pf.units), so btImportPulseForge stores them. One unit, tagged equipTag. The same point name twice is merged.
 */
function btZipSeriesToPf(series, equipTag) {
  var points = [];
  var byName = {};
  var emptyPoints = [];
  var bad = 0;
  var rowCount = 0;
  series.forEach(function (p) {
    bad += p.bad || 0;
    if (!p.t.length) {
      emptyPoints.push({ unit: equipTag, name: p.name, bad: p.bad || 0 });
      return;
    }
    if (byName[p.name]) {
      var m = btGraphMergeSeries(byName[p.name].t, byName[p.name].y, p.t, p.y);
      byName[p.name].t = m.t;
      byName[p.name].y = m.y;
    } else {
      byName[p.name] = { name: p.name, header: p.header, t: p.t, y: p.y, bad: p.bad || 0 };
      points.push(byName[p.name]);
    }
    if (p.t.length > rowCount) rowCount = p.t.length;
  });
  return {
    meta: {},
    columns: [],
    rows: [],
    format: 'pulseforge',
    pf: { units: points.length ? [{ tag: equipTag, label: equipTag, points: points }] : [], rowCount: rowCount, badCells: bad, emptyPoints: emptyPoints },
  };
}

/**
 * Store the units of a WebCTRL trend zip for the Trend Graph (samples local, meta in en_bas_<project>): btImportPulseForge does the work.
 * unitSpecs: [{ series, bldgId, bldgName, tag }], one per unit. All units go through ONE btImportPulseForge call, so there is ONE
 * btSaveData (one en_bas_<projId> write) for the whole zip.
 */
function btImportTrendZipUnits(unitSpecs, projId, cb) {
  var zipParsed = { meta: {}, columns: [], rows: [], format: 'pulseforge', pf: { units: [], rowCount: 0, badCells: 0, emptyPoints: [] } };
  unitSpecs.forEach(function (spec) {
    var one = btZipSeriesToPf(spec.series, spec.tag);
    one.pf.units.forEach(function (u) {
      u.bldgId = spec.bldgId;
      u.bldgName = spec.bldgName;
      u.path = spec.unitPath || ''; // the WebCTRL path of the unit in the zip: saved with the graph meta (graph.path), the Trend Graphs tree reads it
      zipParsed.pf.units.push(u);
    });
    zipParsed.pf.badCells += one.pf.badCells;
    zipParsed.pf.emptyPoints = zipParsed.pf.emptyPoints.concat(one.pf.emptyPoints);
    if (one.pf.rowCount > zipParsed.pf.rowCount) zipParsed.pf.rowCount = one.pf.rowCount;
  });
  var first = unitSpecs.length ? unitSpecs[0] : {};
  btImportPulseForge(zipParsed, projId, first.bldgId, first.bldgName, cb);
}

/** Store the points of one unit (the page import of a zip): the same path as the loader, one unit. */
function btImportTrendZipGraph(series, projId, bldgId, bldgName, equipTag, cb) {
  btImportTrendZipUnits([{ series: series, bldgId: bldgId, bldgName: bldgName, tag: equipTag }], projId, cb);
}

/** Import of a parsed PulseForge file: one unit (equipment entry) per equipment prefix. Graph data only: no daily summary is made. */
function btImportPulseForge(parsed, projId, bldgId, bldgName, cb) {
  var onProgress = cb.onProgress || function () {};
  var onComplete = cb.onComplete || function () {};
  var onError = cb.onError || function () {};
  if (!btGraphStoreOk()) {
    onError('The local data store (IndexedDB) is not available in this browser.');
    return;
  }
  var units = parsed.pf.units;
  if (!units.length) {
    onError('No trend values found in the CSV file.');
    return;
  }
  var metas = {};
  var notShared = []; // units kept in this browser only, with the reason: shown in the result, never silent
  var chain = Promise.resolve();
  units.forEach(function (u, ui) {
    chain = chain
      .then(function () {
        onProgress(20 + Math.round((ui / units.length) * 60), 'Storing ' + u.label + '...');
        var ub = u.bldgId || bldgId; // a unit may name its own building (the trend zip loader); else the one building
        var key = btGraphKey(projId, ub, u.tag);
        return btGraphGet(key)
          .then(function (local) {
            if (cb.deferShare && btShareAvailable()) return { old: local, blob: btShareBlobOf(projId, ub, u.tag), readError: '' }; // the loader: no download now (btTzShareStep merges at the end)
            return btShareBase(projId, ub, u.tag, local);
          })
          .then(function (base) {
            var rec = { v: 1, tag: u.tag, label: u.label, points: btGraphMergePoints((base.old && base.old.points) || [], u.points) };
            var deferred = !!cb.deferShare && btShareAvailable();
            return (deferred ? btShareDeferUnit(key, rec, base.old, base.blob) : btShareStoreUnit(projId, ub, key, rec, base)).then(function (pointer) {
              metas[ub + '|' + u.tag] = { label: u.label, points: rec.points.map(btGraphPointMeta), blob: pointer };
              if (rec.notShared && !deferred) notShared.push({ unit: u.label, reason: rec.notShared });
            });
          });
      });
  });
  chain
    .then(function () {
      onProgress(90, 'Saving the point list...');
      var basData = btGetData(projId);
      if (!basData.buildings) basData.buildings = {};
      var first = Infinity;
      var last = -Infinity;
      var pointCount = 0;
      var sampleCount = 0;
      units.forEach(function (u) {
        var ub = u.bldgId || bldgId;
        var ubName = u.bldgName || bldgName;
        var meta = metas[ub + '|' + u.tag];
        if (!basData.buildings[ub]) {
          basData.buildings[ub] = { id: ub, name: ubName || ub, equipment: {}, healthHistory: {} };
        }
        if (ubName) basData.buildings[ub].name = ubName;
        var eq = basData.buildings[ub].equipment;
        if (!eq[u.tag]) {
          eq[u.tag] = {
            id: u.tag,
            label: meta.label,
            type: 'ahu',
            importedAt: new Date().toISOString(),
            points: [],
            days: {},
            dataRange: {},
            graphOnly: true, // no daily summary: Health Score and Faults have nothing to show for this unit
          };
        }
        var oldGraphPath = (eq[u.tag].graph && eq[u.tag].graph.path) || ''; // a store with no path (the import window) keeps the path the unit has
        eq[u.tag].graph = { points: meta.points, updatedAt: new Date().toISOString() };
        if (u.path || oldGraphPath) eq[u.tag].graph.path = u.path || oldGraphPath;
        if (meta.blob) eq[u.tag].graph.blob = meta.blob; // the pointer of the shared file (the upload came first)
        meta.points.forEach(function (m) {
          pointCount++;
          sampleCount += m.n;
          if (m.first < first) first = m.first;
          if (m.last > last) last = m.last;
        });
      });
      btSaveData(projId, basData, cb.fromLoader ? 'auto: load trend zips' : 'BAS Trends: import a trend file');
      // a store by a person (not the zip loader) owns these units from now on: "Reload all zips" must not delete them
      var forgotten = cb.fromLoader
        ? Promise.resolve()
        : btTzForgetStored(
            units.map(function (u) {
              return { projId: projId, bldgId: u.bldgId || bldgId, tag: u.tag };
            }),
          );
      return forgotten.then(function () {
        onProgress(100, 'Import complete.');
        onComplete({
          format: 'pulseforge',
          units: units.length,
          points: pointCount,
          samples: sampleCount,
          rows: parsed.pf.rowCount,
          badCells: parsed.pf.badCells,
          emptyPoints: (parsed.pf.emptyPoints || []).length,
          notShared: notShared,
          first: first,
          last: last,
          faultsDetected: { shc: 0, afterHours: 0, economizer: 0, setpointDeviation: 0, sensorFlat: 0, override: 0, hunting: 0 },
          imported: 0,
          columns: parsed.columns,
        });
      });
    })
    .catch(function (e) {
      onError(e && e.message ? e.message : String(e));
    });
}

/* ---- point kinds: what a line is, for the Trend Graph (the file holds no units, so no unit symbol is claimed) ----
   The ONE name rule is emClassifyPoint (app/equipment-matrix.js): { measure, subject }. The graph is ONE chart for all points of a unit. The kind of a point
   gives its Y scale: the points of one scale share one Y axis, so all temperatures compare with each other and a run time does not flatten an amperage.
   btDetectPointType is NOT used here: it belongs to the daily CSV import (Health Score, Faults, savings estimate). */
var BT_KIND_SCALE = {
  zone: { id: 'temperature', name: 'Temperature' },
  supply: { id: 'temperature', name: 'Temperature' },
  airtemp: { id: 'temperature', name: 'Temperature' },
  tempsp: { id: 'temperature', name: 'Temperature' },
  water: { id: 'water', name: 'Water temperature' },
  static: { id: 'static', name: 'Static pressure' },
  pressure: { id: 'pressure', name: 'Pressure' },
  percent: { id: 'percent', name: 'Percent' },
  speed: { id: 'percent', name: 'Speed' }, // with the percent points when its values fit 0 to 100, else a scale of its own (btGraphScaleOf)
  humidity: { id: 'percent', name: 'Humidity' }, // the same rule
  flow: { id: 'flow', name: 'Airflow' },
  waterflow: { id: 'waterflow', name: 'Water flow' },
  co2: { id: 'co2', name: 'CO2' },
  power: { id: 'power', name: 'Power' },
  efficiency: { id: 'efficiency', name: 'Plant efficiency' },
  amps: { id: 'amps', name: 'Amps' },
  enthalpy: { id: 'enthalpy', name: 'Enthalpy' },
  request: { id: 'request', name: 'Requests' },
}; // a kind that is not here ("other": the name does not say what it measures) has a scale of its own for each point, named as the point; "onoff" is a lane
// The fixed order of the lines. A unit that has a zone temperature (a box) and any other unit (an air handler, a plant) each have one order.
var BT_PANE_ORDER = {
  box: ['zone', 'supply', 'flow', 'percent', 'airtemp', 'tempsp', 'static', 'speed', 'pressure', 'water', 'waterflow', 'humidity', 'co2', 'power', 'efficiency', 'amps', 'enthalpy', 'request', 'other', 'onoff'],
  air: ['supply', 'static', 'speed', 'airtemp', 'tempsp', 'percent', 'flow', 'zone', 'pressure', 'water', 'waterflow', 'humidity', 'co2', 'power', 'efficiency', 'amps', 'enthalpy', 'request', 'other', 'onoff'],
};
// A point with one of these measures is a reading or a set point, never an on/off lane, even when its samples are only 0 and 1.
var BT_ANALOG_MEASURES = { temperature: 1, setpoint: 1, pressure: 1, flow: 1, position: 1, speed: 1, humidity: 1, co2: 1, electrical: 1, amps: 1, enthalpy: 1 };

/**
 * The kind of a point: { id, group, setpoint, binary }. group: the readings and set points of one thing ("zone", "main", "oa", "exh") stay
 * next to each other. The steps before the choice of the kind name what emClassifyPoint does not type (each with its reason).
 */
function btGraphKind(name, y) {
  var words = String(name || '').replace(/_+/g, ' '); // a PulseForge name has underscores ("Supply_Air_Temperature")
  if (!/\s/.test(words)) words = words.replace(/([a-z])([A-Z])/g, '$1 $2'); // one word of joined parts ("SupFanSpeedRequest") is read as words; "kW" stays
  var parts = emClassifyPoint(words);
  var measure = parts.measure;
  var subject = parts.subject || '';
  if (/\b(?:sp|stpt)\b/i.test(words) && /^(?:temperature|pressure|flow|position|speed)$/.test(measure)) measure = 'setpoint'; // "Room Temp SP": the classifier has no "SP" word
  else if (/\bloop\b/i.test(words) && (measure === 'mode' || measure === 'unclassified')) measure = 'position'; // "Heating Control Loop" is a percent output; the word "control" typed it as a mode
  else if (measure === 'unclassified' && /\bpsi\b/i.test(words)) measure = 'pressure';
  else if (measure === 'unclassified' && /\b(?:heat|cool)\w* source supply\b/i.test(words)) measure = 'temperature'; // the plant water temperature to the unit
  if (!subject && /\bdischarge\b.*\btemp/i.test(words)) subject = 'supplyAir'; // "Active Discharge Temp Setpoint Trend": the subject rule knows "discharge air" only
  var analog = !!BT_ANALOG_MEASURES[measure];
  if (measure === 'position' && !/\b(?:position|valve|loop|percent)\b/i.test(words)) analog = false; // a damper that is only open or closed (0 and 1) is a lane
  if (measure === 'command' && /\bvalve\b/i.test(words)) analog = true; // a valve signal stays a percent point even when its samples are only 0 and 1
  var samples = y || [];
  var binary = samples.length > 0;
  for (var i = 0; i < samples.length && binary; i++) if (samples[i] !== 0 && samples[i] !== 1) binary = false;
  var isFanOrPump = /(?:fan|pump)$/i.test(subject);
  var isDamper = /damper$/i.test(subject);
  var isSetpoint = measure === 'setpoint';
  var quantity = measure;
  if (isSetpoint) {
    // a set point belongs to the quantity it sets
    if (/\b(?:static|pressure|dp|psi|differential)\b/i.test(words)) quantity = 'pressure';
    else if (/\b(?:cfm|flow|airflow)\b/i.test(words)) quantity = 'flow';
    else if (/\b(?:speed|hz|rpm)\b/i.test(words)) quantity = 'speed';
    else quantity = 'temperature';
  }
  var id = 'other';
  var group = 'main';
  if (binary && !analog) {
    id = 'onoff';
    group = String(name); // a lane is alone: no pair
  } else if (quantity === 'temperature') {
    if (/\b(?:water|chw|hw|hws|chws|secondary|source supply)\b/i.test(words) || /^(?:chw|hw)(?:Supply|Return)$/.test(subject)) id = 'water';
    else if (/pre-?heat/i.test(words)) id = 'airtemp';
    else if (subject === 'supplyAir') id = 'supply';
    else if (subject === 'zone' || (isSetpoint && (subject === 'coolingCoil' || subject === 'heatingCoil'))) {
      id = 'zone';
      group = 'zone';
    } else {
      id = 'airtemp';
      if (/econom/i.test(words)) group = 'econ';
    }
  } else if (quantity === 'pressure') {
    if (subject === 'ductStatic' || /\bstatic\b/i.test(words)) {
      id = 'static';
      group = /exhaust/i.test(words) ? 'exh' : /building/i.test(words) ? 'bldg' : 'sup';
    } else id = 'pressure';
  } else if (quantity === 'flow') {
    if (/\bgpm\b/i.test(words)) id = 'waterflow';
    else {
      id = 'flow';
      group = /outside|ventilation|\boa\b/i.test(words) ? 'oa' : /exhaust/i.test(words) ? 'exh' : /supply fan/i.test(words) ? 'sf' : 'main';
    }
  } else if (quantity === 'speed') {
    id = 'speed';
    group = /exhaust|\bef\b/i.test(words) ? 'exh' : 'main';
  } else if (quantity === 'position') id = 'percent';
  else if (quantity === 'amps') id = 'amps';
  else if (quantity === 'electrical') id = /per ton/i.test(words) ? 'efficiency' : 'power';
  else if (quantity === 'humidity') id = 'humidity';
  else if (quantity === 'co2') id = 'co2';
  else if (quantity === 'enthalpy') id = 'enthalpy';
  else if (quantity === 'request') id = 'request';
  else if (quantity === 'command' && isFanOrPump) id = 'speed';
  else if (quantity === 'command' && /\b(?:valve|damper)\b/i.test(words)) id = 'percent';
  else if (isFanOrPump && /\bvfd\b/i.test(words)) id = 'speed'; // a drive status that is not on/off is the speed feedback
  else if (isDamper) id = 'percent'; // "Rel Air Damper Status" that is not on/off is a position
  // measure, subject and words: what the classifier said about the point; the templates (app/trend-templates.js) read them, they do not read the name again
  var kind = { id: id, group: group, setpoint: isSetpoint, measure: measure, subject: subject, words: words.toLowerCase() };
  if (id === 'onoff') kind.binary = true;
  return kind;
}

/** A unit with a zone temperature reading is a box: its lines start with the zone. */
function btGraphUnitIsBox(unitKey) {
  return _btG.points.some(function (p) {
    return p.unitKey === unitKey && p.kind.id === 'zone' && !p.kind.setpoint;
  });
}

/**
 * The points in the fixed order of the lines, in blocks that stay together: one block = the readings and the set points of one thing (readings first).
 * A point with no set point is a block of its own. [{ id, group, points }]
 */
function btGraphArrange(points, isBox) {
  var order = BT_PANE_ORDER[isBox ? 'box' : 'air'];
  var blocks = [];
  var byKey = {};
  points.forEach(function (p) {
    var key = p.kind.id + '|' + p.kind.group;
    if (!byKey[key]) {
      byKey[key] = { id: p.kind.id, group: p.kind.group, points: [] };
      blocks.push(byKey[key]);
    }
    byKey[key].points.push(p);
  });
  // a block with a set point stays together (reading first); a block with no set point has no pair to keep: one line each
  blocks = [].concat.apply([], blocks.map(function (block) {
    if (!block.points.some(function (p) { return p.kind.setpoint; })) {
      return block.points.map(function (p) { return { id: block.id, group: block.group, points: [p] }; });
    }
    block.points = block.points.filter(function (p) { return !p.kind.setpoint; }).concat(block.points.filter(function (p) { return p.kind.setpoint; }));
    return [block];
  }));
  // a zone set point with no zone temperature reading in the shown points: the name does not say what it sets (a coil of an air handler has one too)
  blocks.forEach(function (block) {
    if (block.id === 'zone' && !block.points.some(function (p) { return !p.kind.setpoint; })) block.id = 'tempsp';
  });
  function rank(block) {
    var at = order.indexOf(block.id);
    return at < 0 ? order.length : at;
  }
  return blocks
    .map(function (block, at) { return { block: block, at: at }; })
    .sort(function (a, b) { return rank(a.block) - rank(b.block) || a.at - b.at; })
    .map(function (entry) { return entry.block; });
}

/* ---- formats ---- */

function _btgPad(n) {
  return n < 10 ? '0' + n : '' + n;
}
var BT_G_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var BT_G_DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function btGMdy(ms) {
  var d = new Date(ms);
  return _btgPad(d.getMonth() + 1) + '/' + _btgPad(d.getDate()) + '/' + d.getFullYear();
}
function btGHm(ms) {
  var d = new Date(ms);
  return _btgPad(d.getHours()) + ':' + _btgPad(d.getMinutes());
}
function btGFull(ms) {
  var d = new Date(ms);
  return btGMdy(ms) + ' ' + btGHm(ms) + ':' + _btgPad(d.getSeconds());
}
function btGVal(v) {
  if (v === null || v === undefined || isNaN(v)) return '—';
  return String(Number(Math.abs(v) >= 1000 ? v.toFixed(0) : v.toFixed(2)));
}

/* ---- series: gap limit, aggregation ---- */

function btGraphMedianInterval(t) {
  var n = t.length;
  if (n < 2) return 0;
  var step = Math.max(1, Math.floor((n - 1) / 4000));
  var gaps = [];
  for (var i = step; i < n; i += step) {
    var g = t[i] - t[i - step];
    if (g > 0) gaps.push(g / step);
  }
  if (!gaps.length) return 0;
  gaps.sort(function (a, b) {
    return a - b;
  });
  return gaps[Math.floor(gaps.length / 2)];
}

/**
 * The longest span one sample is held before the line is a gap: 3 x the median interval, at least 1 h.
 * On/off points (WebCTRL COV trends) write a row only on a change, so a state held for days is not a gap: the line holds
 * the last state until the next row (2026-12-22: a gas stage off for 40 h drew nothing). It still stops at the last row.
 * A set point, a damper or a temperature can be recorded on a change too (many quiet spans of hours, one row at least every 24 h):
 * its line holds 25 h (2026-12-23: the set points of a VAV box were blank for 97 % of the time). Longer than that is missing data.
 */
function btGraphGapLimit(t, binary) {
  if (binary) return Infinity;
  var median = btGraphMedianInterval(t);
  var limit = Math.max(BT_GRAPH_GAP_FACTOR * median, BT_GRAPH_GAP_MIN_MS);
  if (limit >= BT_GRAPH_CHANGE_ONLY_GAP_MS || t.length < 3) return limit;
  var quietCount = 0;
  var quietTime = 0;
  var unevenCount = 0;
  for (var i = 1; i < t.length; i++) {
    var interval = t[i] - t[i - 1];
    if (interval < 0.5 * median || interval > 1.5 * median) unevenCount++;
    if (interval > limit && interval <= BT_GRAPH_CHANGE_ONLY_GAP_MS) {
      quietCount++;
      quietTime += interval;
    }
  }
  var uneven = unevenCount > BT_GRAPH_CHANGE_ONLY_UNEVEN_SHARE * (t.length - 1);
  var changeOnly = quietTime > BT_GRAPH_CHANGE_ONLY_MIN_SHARE * (t[t.length - 1] - t[0]) && (quietCount >= BT_GRAPH_CHANGE_ONLY_MIN_COUNT || uneven);
  return changeOnly ? BT_GRAPH_CHANGE_ONLY_GAP_MS : limit;
}

/** Index of the first element >= x (t sorted). */
function btGraphLowerBound(t, x) {
  var lo = 0;
  var hi = t.length;
  while (lo < hi) {
    var mid = (lo + hi) >> 1;
    if (t[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Time-weighted average of a series (each sample held until the next, never past the gap limit) over buckets.
 * nextEdge(ms) returns the end of the bucket that holds ms; bucketOf(ms) returns the bucket key (its start).
 * Returns { t: bucket middle, y: average } of every bucket that has coverage.
 */
function btGraphAverage(t, y, gap, nextEdge, bucketOf, endHold) {
  var accT = [];
  var accY = [];
  var curKey = null;
  var sum = 0;
  var w = 0;
  var curEdge = 0;
  var curStart = 0;
  function flush() {
    if (curKey !== null && w > 0) {
      accT.push(curStart + (curEdge - curStart) / 2);
      accY.push(sum / w);
    }
    sum = 0;
    w = 0;
  }
  for (var i = 0; i < t.length; i++) {
    var a = t[i];
    var b = i < t.length - 1 ? Math.min(t[i + 1], a + gap) : a + endHold;
    if (i < t.length - 1 && t[i + 1] - a > gap) b = a + endHold;
    while (a < b) {
      var key = bucketOf(a);
      if (key !== curKey) {
        flush();
        curKey = key;
        curStart = key;
        curEdge = nextEdge(a);
      }
      var part = Math.min(b, curEdge) - a;
      sum += y[i] * part;
      w += part;
      a += part;
    }
  }
  flush();
  return { t: Float64Array.from(accT), y: Float64Array.from(accY) };
}

var BT_G_HOUR = 3600000;
function btGraphHourEdge(ms) {
  return (Math.floor(ms / BT_G_HOUR) + 1) * BT_G_HOUR;
}
function btGraphHourKey(ms) {
  return Math.floor(ms / BT_G_HOUR) * BT_G_HOUR;
}
function btGraphDayKey(ms) {
  var d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
function btGraphDayEdge(ms) {
  var d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** The series of one point as the chosen period draws it. raw: the samples; hour / day: averages; week: the average week by hour over [t0,t1]. */
function btGraphSeriesFor(pt, period, t0, t1) {
  if (period === 'raw') return { t: pt.t, y: pt.y, gap: pt.gap };
  var cache = _btG.derived;
  var ck = period === 'week' ? 'week|' + pt.key + '|' + t0 + '|' + t1 : period + '|' + pt.key;
  if (cache[ck]) return cache[ck];
  var r;
  if (period === 'hour') {
    r = btGraphAverage(pt.t, pt.y, pt.gap, btGraphHourEdge, btGraphHourKey, Math.min(pt.gap, BT_G_HOUR));
    r.gap = 2.5 * BT_G_HOUR;
  } else if (period === 'day') {
    r = btGraphAverage(pt.t, pt.y, pt.gap, btGraphDayEdge, btGraphDayKey, Math.min(pt.gap, BT_G_HOUR));
    r.gap = 2.5 * BT_GRAPH_DAY_MS;
  } else {
    // average week: hours of the week (Monday 00:00 local) averaged over the window
    var lo = btGraphLowerBound(pt.t, t0);
    var hi = btGraphLowerBound(pt.t, t1);
    var sum = new Float64Array(168);
    var wgt = new Float64Array(168);
    for (var i = Math.max(0, lo - 1); i < Math.min(pt.t.length, hi + 1); i++) {
      var a = Math.max(pt.t[i], t0);
      var b = i < pt.t.length - 1 ? pt.t[i + 1] : pt.t[i] + BT_G_HOUR;
      if (i < pt.t.length - 1 && pt.t[i + 1] - pt.t[i] > pt.gap) b = pt.t[i] + BT_G_HOUR;
      b = Math.min(b, t1);
      while (a < b) {
        var d = new Date(a);
        var hourOfWeek = ((d.getDay() + 6) % 7) * 24 + d.getHours();
        var edge = Math.min(b, btGraphHourEdgeLocal(a));
        var part = edge - a;
        if (part <= 0) break;
        sum[hourOfWeek] += pt.y[i] * part;
        wgt[hourOfWeek] += part;
        a = edge;
      }
    }
    var tt = [];
    var yy = [];
    for (var h = 0; h < 168; h++) {
      if (wgt[h] > 0) {
        tt.push(BT_GRAPH_WEEK_REF + h * BT_G_HOUR + BT_G_HOUR / 2);
        yy.push(sum[h] / wgt[h]);
      }
    }
    r = { t: Float64Array.from(tt), y: Float64Array.from(yy), gap: 2.5 * BT_G_HOUR };
  }
  cache[ck] = r;
  return r;
}
function btGraphHourEdgeLocal(ms) {
  var d = new Date(ms);
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return d.getTime();
}

/* ---- state ---- */

var _btG = null;

function btGraphExtent(keys) {
  var first = Infinity;
  var last = -Infinity;
  _btG.points.forEach(function (p) {
    if (keys && !keys[p.key]) return;
    if (p.first < first) first = p.first;
    if (p.last > last) last = p.last;
  });
  return first <= last ? { first: first, last: last } : null;
}
function btGraphSelectedPoints() {
  return _btG.points.filter(function (p) {
    return _btG.selected[p.key];
  });
}
function btGraphExtentOfView() {
  return btGraphExtent(_btG.selected) || btGraphExtent(null);
}

var BT_G_PRESETS = [
  { id: 'hours6', label: 'Last 6 hours', ms: 6 * BT_G_HOUR },
  { id: 'day', label: 'Last day', ms: BT_GRAPH_DAY_MS },
  { id: 'week', label: 'Last week', ms: 7 * BT_GRAPH_DAY_MS },
  { id: 'month', label: 'Last month', ms: 30 * BT_GRAPH_DAY_MS },
  { id: 'year', label: 'Last 12 months', ms: 365 * BT_GRAPH_DAY_MS },
  { id: 'all', label: 'All of the data', ms: Infinity },
];
var BT_G_PERIODS = [
  { id: 'raw', label: 'Raw' },
  { id: 'hour', label: 'Hourly Average' },
  { id: 'day', label: 'Daily Average' },
  { id: 'week', label: 'Weekly Average' },
];

/** The ranges of the Range list: the fixed ones, and "Since the update" when the shown units have ONE program update time that is not after the last sample. */
function btGraphPresetList(ext) {
  var list = BT_G_PRESETS.slice();
  var times = (_btG && _btG.updateTimes) || [];
  if (ext && times.length === 1 && times[0] <= ext.last) list.splice(1, 0, { id: 'update', label: 'Since the update', ms: ext.last - times[0] });
  return list;
}

/**
 * The program update time of the building of a unit, epoch ms, 0 = none. VAV Check keeps it (en_bas_vavcheck_<project>, read by vcProgramUpdates), under the WebCTRL
 * building name; that name is matched to the building of the unit as the zip loader matches a path building (btTzOwnedBuilding: the name, then the saved alias).
 * No match, or two different times for the building: 0 (no line, never a guess).
 */
function btGraphProgramUpdatedAt(projId, bldgId) {
  if (typeof vcProgramUpdates !== 'function') return 0;
  var ctx = btTzProjectContext(projId);
  if (!ctx) return 0;
  var times = {};
  vcProgramUpdates(projId).forEach(function (entry) {
    var own = btTzOwnedBuilding(entry.building, ctx);
    if (own && own.id === bldgId) times[entry.at] = true;
  });
  var found = Object.keys(times);
  return found.length === 1 ? Number(found[0]) : 0;
}

/** The distinct program update times of the buildings of these points, oldest first. */
function btGraphUpdateTimes(points) {
  var seen = {};
  var times = {};
  points.forEach(function (p) {
    var group = p.projId + '|' + p.bldgId;
    if (seen[group]) return;
    seen[group] = true;
    var at = btGraphProgramUpdatedAt(p.projId, p.bldgId);
    if (at) times[at] = true;
  });
  return Object.keys(times).map(Number).sort(function (a, b) { return a - b; });
}

/** "Program updated 12/22/2026 02:26": the date and clock form of the range text and the time axis. */
function btGraphUpdateText(at) {
  return 'Program updated ' + btGMdy(at) + ' ' + btGHm(at);
}

/** Set the window, kept inside the data of the selected points (never before the first or after the last sample). */
function btGraphSetWindow(t0, t1) {
  var ext = btGraphExtentOfView();
  if (!ext) return;
  var width = Math.max(60000, t1 - t0);
  if (width >= ext.last - ext.first) {
    t0 = ext.first;
    t1 = ext.last > ext.first ? ext.last : ext.first + 60000;
  } else {
    if (t0 < ext.first) {
      t0 = ext.first;
      t1 = t0 + width;
    }
    if (t1 > ext.last) {
      t1 = ext.last;
      t0 = t1 - width;
    }
  }
  _btG.t0 = t0;
  _btG.t1 = t1;
  _btG.preset = 'custom';
  btGraphPresetList(ext).forEach(function (p) {
    var w = p.ms === Infinity ? ext.last - ext.first : Math.min(p.ms, ext.last - ext.first);
    if (Math.abs(t1 - ext.last) < 1000 && Math.abs(t1 - t0 - w) < 1000) _btG.preset = p.id;
  });
}
function btGraphApplyPreset(id) {
  var ext = btGraphExtentOfView();
  if (!ext) return;
  var pr = btGraphPresetList(ext).filter(function (p) {
    return p.id === id;
  })[0];
  if (!pr) return;
  var width = pr.ms === Infinity ? ext.last - ext.first : pr.ms;
  btGraphSetWindow(ext.last - width, ext.last);
}
/** The opening view: the last 7 days up to the LAST sample of the selected points (never today). */
function btGraphResetWindow() {
  btGraphApplyPreset('week');
}

/* ---- view ---- */

function btGraphCss() {
  return [
    '<style>',
    '.tg-root{display:flex;flex-direction:column;gap:8px;padding:10px 20px 14px;}',
    '.tg-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;position:relative;}',
    '.tg-btn,.tg-sel{background:var(--s3);border:1px solid var(--border);color:var(--text);padding:5px 10px;border-radius:6px;cursor:pointer;font-size:12px;font-family:var(--font);}',
    '.tg-btn:hover,.tg-sel:hover{background:var(--s4);}',
    '.tg-btn:disabled,.tg-sel:disabled{opacity:.45;cursor:default;}',
    '.tg-range{font-size:12px;color:var(--text);min-width:230px;text-align:center;}',
    '.tg-sep{width:1px;align-self:stretch;background:var(--border);margin:0 4px;}',
    '.tg-panel{position:absolute;top:100%;left:0;margin-top:4px;width:520px;max-width:90vw;max-height:60vh;overflow:auto;background:var(--s2);border:1px solid var(--border2);border-radius:8px;z-index:var(--z-chrome, 10);padding:8px;box-shadow:0 8px 24px rgba(0,0,0,.35);}',
    '.tg-panel input[type=text]{width:100%;box-sizing:border-box;background:var(--s3);border:1px solid var(--border);border-radius:6px;color:var(--text);padding:6px 8px;font-size:12px;margin-bottom:6px;}',
    '.tg-grp{padding:6px 4px 2px;font-size:12px;font-weight:600;color:var(--text);border-top:1px solid var(--border);margin-top:4px;}',
    '.tg-grp small,.tg-row small{font-weight:400;color:var(--text3);}',
    '.tg-row{display:flex;align-items:center;gap:8px;padding:3px 4px 3px 14px;font-size:12px;color:var(--text);cursor:pointer;}',
    '.tg-row:hover{background:var(--s4);}',
    '.tg-row .tg-nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.tg-sum{font-size:12px;color:var(--text2);display:flex;flex-wrap:wrap;align-items:center;gap:2px 18px;}',
    '.tg-sum .tg-flaggrp{margin-top:0;}',
    '.tg-sum .tg-flaggrp:has(details[open]){flex-basis:100%;}',
    '.tg-tplpanel{width:400px;max-height:75vh;}',
    '.tg-tplhead{padding:6px 4px 2px;font-size:12px;font-weight:600;color:var(--text);}',
    '.tg-tplhead + .tg-tplunit, .tg-tplhead + .tg-tplhint{margin-top:2px;}',
    '.tg-tplhead:not(:first-child){border-top:1px solid var(--border);margin-top:6px;padding-top:8px;}',
    '.tg-tplunit{display:flex;align-items:center;gap:8px;padding:2px 4px 4px;font-size:12px;color:var(--text);}',
    '.tg-tplunit span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.tg-tplhint{padding:2px 4px 6px;font-size:12px;color:var(--text2);}',
    '.tg-tplscope{display:flex;align-items:center;gap:6px;padding:2px 4px 4px;font-size:12px;color:var(--text);}',
    '.tg-tplscope select{flex:1;min-width:0;}',
    '.tg-tplitem{display:flex;flex-direction:column;align-items:flex-start;gap:1px;width:100%;box-sizing:border-box;text-align:left;background:transparent;border:0;border-radius:6px;color:var(--text);padding:5px 8px;cursor:pointer;font-size:12px;font-family:var(--font);}',
    '.tg-tplitem:hover,.tg-tplitem:focus-visible{background:var(--s4);}',
    '.tg-tplitem:focus-visible,.tg-btn:focus-visible,.tg-tplscope select:focus-visible{outline:2px solid var(--accent);outline-offset:-1px;}',
    '.tg-tplitem.tg-tpl-on{background:var(--accent-dim);}',
    '.tg-tplitem.tg-tpl-off{opacity:.55;cursor:default;}',
    '.tg-tplitem.tg-tpl-off:hover{background:transparent;}',
    '.tg-tpl-note{color:var(--text3);font-size:11px;}',
    '#tg-tpl-units{max-height:34vh;overflow:auto;}',
    '.tg-flaggrp{margin-top:4px;}',
    '.tg-flaggrp details{display:inline;}',
    '.tg-flaggrp summary{display:inline;cursor:pointer;margin-left:8px;color:var(--text);}',
    '.tg-flaglist{margin-top:4px;color:var(--text);}',
    '.tg-charts{position:relative;user-select:none;}',
    '.tg-card{background:var(--tg-plot-bg);border:1px solid var(--border);border-radius:8px;padding:6px 0 0;margin-bottom:8px;}',
    '.tg-unitline{font-size:13px;font-weight:600;color:var(--text);padding:2px 2px 6px;}',
    '.tg-unitline.tg-airnote{font-weight:400;font-size:12px;padding-top:0;}',
    '.tg-chk{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--text);cursor:pointer;margin-left:6px;}',
    '.tg-title{text-align:center;font-size:13px;font-weight:600;color:var(--text);}',
    '.tg-legend{display:grid;gap:1px 14px;padding:3px 10px 4px;font-size:11px;color:var(--text);max-height:' + BT_GRAPH_LEGEND_MAX_H + 'px;overflow-y:auto;}',
    '.tg-leg{display:flex;align-items:center;min-width:0;cursor:pointer;border-radius:4px;padding:0 3px;white-space:nowrap;}',
    '.tg-leg:hover,.tg-leg.tg-leg-on{background:var(--s4);}',
    '.tg-leg.tg-leg-off{opacity:.45;}',
    '.tg-leg.tg-leg-off .tg-legname{text-decoration:line-through;}',
    '.tg-showall{font-size:11px;color:var(--text);background:none;border:1px solid var(--border2);border-radius:4px;cursor:pointer;padding:0 6px;justify-self:start;}',
    '.tg-legname{overflow:hidden;text-overflow:ellipsis;min-width:0;}',
    '.tg-leg small,.tg-title small,.tg-unitline small{color:var(--text3);font-weight:400;margin-left:4px;flex-shrink:0;}',
    ':root{--tg-series-1:#338ced;--tg-series-2:#e76624;--tg-series-3:#00a888;--tg-plot-bg:#2a3252;--tg-lane-4:#c47be0;--tg-lane-5:#5ad19a;--tg-lane-6:#9a9cf5;--tg-lane-7:#d9a066;--tg-lane-8:#4fd0e0;--tg-lane-9:#9bd44e;--tg-lane-10:#b8c4d6;--tg-lane-11:#e8c23a;--tg-lane-12:#ee7fae;}',
    "[data-theme='light']{--tg-series-1:#257de0;--tg-series-2:#f47230;--tg-series-3:#00b894;--tg-plot-bg:#f5f7fc;--tg-lane-4:#a24bc4;--tg-lane-5:#0f9462;--tg-lane-6:#5a5cdb;--tg-lane-7:#a8672a;--tg-lane-8:#0894aa;--tg-lane-9:#5f9a14;--tg-lane-10:#5d6b82;--tg-lane-11:#a88400;--tg-lane-12:#d4487f;}",
    '.tg-sw{display:inline-block;margin-right:5px;vertical-align:middle;flex-shrink:0;}',
    '.tg-cv{display:block;width:100%;cursor:grab;}',
    '.tg-cv.tg-drag{cursor:grabbing;}',
    '.tg-axis{display:block;width:100%;}',
    '.tg-cross{position:absolute;top:0;bottom:0;width:1px;background:var(--text);opacity:.45;pointer-events:none;display:none;}',
    '.tg-tip{position:absolute;pointer-events:none;display:none;background:var(--s2);border:1px solid var(--border2);border-radius:6px;padding:6px 8px;font-size:11px;color:var(--text);z-index:var(--z-chrome, 10);white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,.35);}',
    '.tg-selbox{position:absolute;top:0;bottom:0;background:var(--accent-dim);border-left:1px solid var(--accent);border-right:1px solid var(--accent);pointer-events:none;display:none;}',
    '</style>',
  ].join('');
}

/**
 * The trend units a scope shows (one entry per unit that has a graph point list).
 * scope = { projId, bldgId }: one building of one project (the project's Trend Graph tab);
 *         { projId: null, bldgId: null }: every project of this browser (the Trend Graphs page).
 */
function btGraphScopeUnits(scope) {
  var out = [];
  var projects = sget('en_projects', []);
  projects.forEach(function (proj) {
    if (scope.projId && String(proj.id) !== String(scope.projId)) return;
    var buildings = btGetData(proj.id).buildings || {};
    Object.keys(buildings).forEach(function (bk) {
      if (scope.bldgId && bk !== scope.bldgId) return;
      var equipment = buildings[bk].equipment || {};
      Object.keys(equipment).forEach(function (tag) {
        if (!equipment[tag].graph) return;
        out.push({
          projId: proj.id,
          projName: proj.name || String(proj.id),
          bldgId: bk,
          bldgName: buildings[bk].name || bk,
          tag: tag,
          label: equipment[tag].label || tag,
          blob: equipment[tag].graph.blob || null,
          path: equipment[tag].graph.path || '', // "Site / Building / Area / Unit" of the zip (btImportTrendZipUnits), '' when the unit came another way
          graphPoints: equipment[tag].graph.points || [],
          updatedAt: equipment[tag].graph.updatedAt || '', // changes when a load stores the unit again (btGraphRefreshUnits)
        });
      });
    });
  });
  return out;
}

/**
 * The points of ONE unit of the Trend Graphs, added to a graph state { points, missing, unitFlags, remoteUnits, waiting } (the one place that makes them:
 * the full draw and the refresh while the loader works both call it). rec: the samples of this browser (null = none here).
 */
function btGraphAddUnit(state, u, rec, sharing, all) {
  var unitKey = u.projId + '|' + u.bldgId + '|' + u.tag;
  var current = rec && (!sharing || !u.blob || rec.blobSha === u.blob.sha256 || !!rec.notShared);
  if (!current && sharing && u.blob) {
    state.remoteUnits[unitKey] = u;
    u.graphPoints.forEach(function (gp) {
      state.points.push({
        key: btGraphKey(u.projId, u.bldgId, u.tag) + '|' + gp.name,
        unitKey: unitKey,
        projId: u.projId,
        projName: u.projName,
        bldgId: u.bldgId,
        bldgName: u.bldgName,
        unit: u.tag,
        unitLabel: u.label,
        name: gp.name,
        t: null,
        y: null,
        n: Number(gp.n) || 0, // synced meta is data from another browser: numbers only
        first: Number(gp.first),
        last: Number(gp.last),
        kind: btGraphKind(gp.name, []),
        gap: 0,
        remote: true,
      });
    });
    return;
  }
  if (!rec) {
    state.missing.push(all ? u.projName + ' / ' + u.bldgName + ' / ' + u.label : u.label);
    return;
  }
  // "Not shared" is a real problem (the upload failed, sharing is off, the file could not be read). A unit that waits for an upload step is no fault:
  // it is counted in state.waiting; the loader says it, and the page uploads it by itself when no run is active (btGraphAutoShare).
  if (sharing && rec.notShared && rec.notShared !== BT_SHARE_WAITING) state.unitFlags[unitKey] = { label: u.label, kind: 'Not shared', reason: rec.notShared };
  else if (sharing && (rec.notShared === BT_SHARE_WAITING || !u.blob)) state.waiting[unitKey] = true;
  rec.points.forEach(function (p) {
    var kind = btGraphKind(p.name, p.y);
    state.points.push({
      key: btGraphKey(u.projId, u.bldgId, rec.tag) + '|' + p.name, // project, building, unit and point: unique across projects
      unitKey: u.projId + '|' + u.bldgId + '|' + rec.tag,
      projId: u.projId,
      projName: u.projName,
      bldgId: u.bldgId,
      bldgName: u.bldgName,
      unit: rec.tag,
      unitLabel: rec.label,
      name: p.name,
      t: p.t,
      y: p.y,
      n: p.t.length,
      first: p.t[0],
      last: p.t[p.t.length - 1],
      kind: kind,
      gap: btGraphGapLimit(p.t, !!kind.binary),
    });
  });
}

/** One Trend Graph, drawn into host. Both views use it: the project's Trend Graph tab and the Trend Graphs page. */
function btRenderTrendGraphIn(host, scope) {
  if (!host) return;
  btGraphReleaseHost(host);
  var all = scope.projId === null;
  var t0 = Date.now();
  var units = btGraphScopeUnits(scope);
  var importBtn = all
    ? '<div style="margin-top:14px;"><button class="tg-btn" id="tg-import-empty" type="button" onclick="btOpenImportModal(true)">Import Trend Data</button></div>'
    : '';
  if (!units.length) {
    host.innerHTML =
      '<div style="padding:40px;text-align:center;color:var(--text3);font-size:13px;">' +
      (all
        ? 'No trend data yet. On a PC that holds the trend zips they load by themselves when this page opens. Or use Import Trend Data.'
        : 'No trend graph data for this building. Use Import Trend Data with a WebCTRL Trend Export zip or a PulseForge trend CSV.') +
      importBtn + '</div>' + (all ? btGraphCss() : '');
    _btG = null;
    return;
  }
  host.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text3);font-size:13px;">Loading trend data...</div>';
  var token = {};
  _btGraphToken = token;
  var sharing = btShareAvailable();
  Promise.all(
    units.map(function (u) {
      return btGraphGet(btGraphKey(u.projId, u.bldgId, u.tag));
    }),
  ).then(function (recs) {
    if (_btGraphToken !== token) return;
    var points = [];
    var missing = []; // units whose samples are nowhere (not here, not shared): named in the summary line, never skipped without a word
    var unitFlags = {}; // unit key -> { label, kind, reason }: shown on the unit and in the summary line
    var remoteUnits = {}; // unit key -> unit: shared, not in this browser (or an older copy): downloaded only when one of its points is selected
    var waiting = {}; // unit key -> true: local data that waits for an upload step (not a fault)
    recs.forEach(function (rec, ri) {
      btGraphAddUnit({ points: points, missing: missing, unitFlags: unitFlags, remoteUnits: remoteUnits, waiting: waiting }, units[ri], rec, sharing, all);
    });
    if (!points.length) {
      host.innerHTML =
        '<div style="padding:40px;text-align:center;color:var(--text3);font-size:13px;">The trend samples are not stored in this browser. Import the trend file again here (WebCTRL Trend Export zip or PulseForge trend CSV).' +
        (missing.length && all ? '<br />Not in this browser: ' + _escHtml(missing.join(', ')) : '') +
        importBtn + '</div>' + (all ? btGraphCss() : '');
      _btG = null;
      return;
    }
    var keep = _btG && _btG.scope.projId === scope.projId && _btG.scope.bldgId === scope.bldgId ? _btG : null;
    _btG = {
      scope: scope,
      host: host,
      projId: scope.projId,
      bldgId: scope.bldgId,
      points: points,
      selected: {},
      period: keep ? keep.period : 'raw',
      derived: {},
      frames: [],
      missing: missing,
      unitFlags: unitFlags,
      remoteUnits: remoteUnits,
      waiting: waiting,
      loading: {},
      stamps: btGraphStamps(units),
      loadMs: Date.now() - t0,
    };
    var prevSel = keep ? keep.selected : null;
    var any = false;
    if (prevSel)
      points.forEach(function (p) {
        if (prevSel[p.key] && !p.remote) {
          _btG.selected[p.key] = true;
          any = true;
        }
      });
    if (!any)
      points
        .filter(function (p) {
          return !p.remote; // a shared unit is downloaded only when the user selects one of its points
        })
        .slice(0, 6)
        .forEach(function (p) {
          _btG.selected[p.key] = true;
        });
    btGraphResetWindow();
    btGraphBuild();
    btGraphAutoShare();
    if (_btTemplate.id && !(all && _btTree.sel)) btTemplateApply(); // a chosen template stays true after a new render
    else if (all) {
      if (!any && !_btTree.sel) btTreeSelectNewest(); // nothing chosen yet: the unit with the newest data, not six loose points
      btTreeApply(); // the tree row that is selected stays true after a new render
    }
  });
}

/** One graph on the page at a time (the element ids are shared): the graph of another host is removed first. */
function btGraphReleaseHost(host) {
  if (_btG && _btG.host && _btG.host !== host) _btG.host.innerHTML = '';
}

/** The project's Trend Graph tab: the trend data of the building chosen in the header. */
function btRenderTrendGraph(projId) {
  btRenderTrendGraphIn(document.getElementById('bt-subtab-body'), { projId: projId, bldgId: _btSelBldg });
}

/** The Trend Graphs page (sidebar): the trend data of every project in this browser. */
function btRenderTrendGraphsPage() {
  var host = document.getElementById('trendgraphs-host');
  if (!host) return;
  if (!document.getElementById('tgt-main')) {
    host.innerHTML = BT_TREE_CSS + '<div class="tgt-split"><div class="tgt-tree" id="tgt-tree" hidden></div><div class="tgt-main" id="tgt-main"></div></div>';
  }
  if (!_btG || _btG.scope.projId !== null) btTreeClear(); // the graph was another one: no tree row stands for it
  btTreeDraw();
  if (typeof btTcMount === 'function') btTcMount(); // the switch "Graph | Faults and energy" above the graph (app/trend-checks-page.js)
  btRenderTrendGraphIn(typeof btTcGraphHost === 'function' && btTcGraphHost() ? btTcGraphHost() : document.getElementById('tgt-main'), { projId: null, bldgId: null });
  btTzMountLoader();
}

/** The Trend Graphs page is opened (the sidebar): the page is drawn, then new zips of the folder of this PC load by themselves (localhost:8888 only). */
function btOpenTrendGraphsPage() {
  btRenderTrendGraphsPage();
  return btFolderAutoLoad();
}

/** unit key -> the time its graph data was last stored: tells btGraphRefreshUnits which units changed. */
function btGraphStamps(units) {
  var stamps = {};
  units.forEach(function (u) {
    stamps[u.projId + '|' + u.bldgId + '|' + u.tag] = u.updatedAt;
  });
  return stamps;
}

/**
 * The loader stored a zip: the tree and the point list get its new or changed units, and nothing else moves (the graph, the selected points,
 * the zoom, the tree row and the open branches stay). The graph is drawn again only when a unit that is on it got new samples.
 * When no graph is drawn yet (the page had no unit), the page is drawn in full.
 */
function btGraphRefreshUnits() {
  if (!document.getElementById('trendgraphs-host')) return Promise.resolve();
  var ctx = _btG;
  if (!ctx || ctx.scope.projId !== null || !document.getElementById('tg-list')) {
    btRenderTrendGraphsPage();
    return Promise.resolve();
  }
  var units = btGraphScopeUnits(ctx.scope);
  var changed = units.filter(function (u) {
    return ctx.stamps[u.projId + '|' + u.bldgId + '|' + u.tag] !== u.updatedAt;
  });
  if (!changed.length) return Promise.resolve();
  var sharing = btShareAvailable();
  return Promise.all(
    changed.map(function (u) {
      return btGraphGet(btGraphKey(u.projId, u.bldgId, u.tag));
    }),
  ).then(function (recs) {
    if (_btG !== ctx) return; // a full draw came in between: it holds the new units
    var redraw = false;
    changed.forEach(function (u, i) {
      var unitKey = u.projId + '|' + u.bldgId + '|' + u.tag;
      var label = u.projName + ' / ' + u.bldgName + ' / ' + u.label;
      if (
        ctx.points.some(function (p) {
          return p.unitKey === unitKey && ctx.selected[p.key];
        })
      )
        redraw = true;
      ctx.points = ctx.points.filter(function (p) {
        return p.unitKey !== unitKey;
      });
      ctx.missing = ctx.missing.filter(function (name) {
        return name !== label;
      });
      delete ctx.unitFlags[unitKey];
      delete ctx.remoteUnits[unitKey];
      delete ctx.waiting[unitKey];
      btGraphAddUnit(ctx, u, recs[i], sharing, true);
      ctx.stamps[unitKey] = u.updatedAt;
    });
    btTreeDraw();
    btGraphRefreshPanel();
    if (redraw) btGraphBuildCharts();
  });
}

/* ── TREND GRAPHS TREE (backlog 789041bb) ────────────────────────────────────────
   The tree of the Trend Graphs page is BasTree (the one tree): project > building > area > unit. A click on a unit draws its points, a click
   on an area or a building draws the zone temperatures of its units, all of them. Nothing is stored but the
   Hide tree / Show tree choice and the open branches (localStorage, this browser). A tick in the Select panel ends the tree selection. */
var BT_TREE_KEY = 'ch_trendgraphs_tree';
var BT_TREE_OPEN_KEY = 'ch_trendgraphs_tree_open';
var BT_TREE_MIN_WIDTH = 1100; // px: from this window width the tree shows until the user hides it
// The layout style stays in the host: the graph part is drawn again on every render, and a style in it would be gone for a moment (the tree would lose its place).
var BT_TREE_CSS =
  '<style>.tgt-split{display:flex;align-items:flex-start;}.tgt-main{flex:1;min-width:0;}' +
  '.tgt-tree{flex:0 0 320px;width:320px;min-width:0;position:sticky;top:10px;height:calc(100vh - 175px);min-height:300px;margin:10px 0 0 20px;}' +
  '.tgt-tree[hidden]{display:none;}</style>';
var _btTree = { view: null, units: [], byKey: {}, sel: null, note: null, token: null }; // sel: { id, label, kind, page }; note: { text, labels, pages }

/** "Site / Building / Area / Unit" of a zip as a list, or null when the path has no building and unit (fewer than 3 parts). BasDiff.pathParts is the one reader of a path. */
function btTreePathParts(path) {
  var parts = BasDiff.pathParts(path);
  return parts.length >= 3 ? parts : null;
}

/**
 * The units of the tree: site, building, area, unit.
 * Names: the WebCTRL path of the zip (graph.path) first; a project's units share the site name of its first path, a building (project and building id) shares
 * the building name of its first path, so one building is ONE node whether or not each of its units has a path. A unit with no path: the project name and the
 * building name of the project (as before), and its area from the Equipment Matrix row with the same building and name (no row, no path or two paths: no area).
 * Last sample: the unit row shows its date when it is more than a day older than the newest unit of the same building; the row title gives the first and last sample.
 */
function btTreeUnits() {
  var scopeUnits = btGraphScopeUnits({ projId: null, bldgId: null });
  var rowsOfProject = {};
  var siteOfProject = {};
  var buildingOfGroup = {};
  var newestOfGroup = {};
  var spans = {};
  scopeUnits.forEach(function (unit) {
    var group = unit.projId + '|' + unit.bldgId;
    var pathParts = btTreePathParts(unit.path);
    if (pathParts) {
      if (!siteOfProject[unit.projId]) siteOfProject[unit.projId] = pathParts[0];
      if (!buildingOfGroup[group]) buildingOfGroup[group] = pathParts[1];
    }
    var firsts = [];
    var lasts = [];
    unit.graphPoints.forEach(function (gp) {
      if (isFinite(gp.first) && gp.first > 0) firsts.push(Number(gp.first));
      if (isFinite(gp.last) && gp.last > 0) lasts.push(Number(gp.last));
    });
    spans[unit.projId + '|' + unit.bldgId + '|' + unit.tag] = { first: firsts.length ? Math.min.apply(null, firsts) : 0, last: lasts.length ? Math.max.apply(null, lasts) : 0 };
    var spanLast = spans[unit.projId + '|' + unit.bldgId + '|' + unit.tag].last;
    if (spanLast > (newestOfGroup[group] || 0)) newestOfGroup[group] = spanLast;
  });
  return scopeUnits.map(function (unit) {
    var group = unit.projId + '|' + unit.bldgId;
    var key = unit.projId + '|' + unit.bldgId + '|' + unit.tag;
    var area;
    var pathParts = btTreePathParts(unit.path);
    if (pathParts) {
      area = pathParts.slice(2, -1);
    } else {
      if (!rowsOfProject[unit.projId]) {
        var matrix = typeof emLoadMatrix === 'function' ? emLoadMatrix(unit.projId) : null;
        rowsOfProject[unit.projId] = (matrix && matrix.rows) || [];
      }
      var paths = {};
      rowsOfProject[unit.projId].forEach(function (row) {
        if (row && row.equipName === unit.tag && row.bacnetLocation && btBuildingNamesMatch(row.building || '', unit.bldgName)) paths[row.bacnetLocation] = true;
      });
      var pathList = Object.keys(paths);
      area = pathList.length === 1 ? BasDiff.areaParts(pathList[0]) : [];
    }
    var span = spans[key];
    var note = span.last && newestOfGroup[group] - span.last > BT_GRAPH_DAY_MS ? btGMdy(span.last) : '';
    var hint = span.last ? 'First sample ' + btGMdy(span.first) + ' ' + btGHm(span.first) + ', last sample ' + btGMdy(span.last) + ' ' + btGHm(span.last) : '';
    return {
      key: key,
      parts: [siteOfProject[unit.projId] || unit.projName, buildingOfGroup[group] || unit.bldgName].concat(area),
      program: unit.label,
      status: typeof btTcUnitStatus === 'function' ? btTcUnitStatus(key) : '', // a mark on the units that the faults and energy checks found something in (app/trend-checks-page.js)
      note: note,
      hint: hint,
    };
  });
}

function btTreeClear() {
  _btTree.sel = null;
  _btTree.note = null;
  _btTree.token = null; // a download still running ends without a change of the graph
}

/** The tree on the left of the graph: mounted once, then only updated, so the open branches, the search text and the scroll place stay. */
function btTreeDraw() {
  var host = document.getElementById('tgt-tree');
  if (!host) return;
  _btTree.units = btTreeUnits();
  _btTree.byKey = {};
  _btTree.units.forEach(function (unit) {
    _btTree.byKey[unit.key] = unit;
  });
  var shown = BasTree.shown(BT_TREE_KEY, BT_TREE_MIN_WIDTH) && _btTree.units.length > 0;
  host.hidden = !shown;
  if (!shown) {
    if (_btTree.view) _btTree.view.destroy();
    _btTree.view = null;
    return;
  }
  if (!_btTree.view) _btTree.view = BasTree.mount(host, { units: _btTree.units, storageKey: BT_TREE_OPEN_KEY, order: 'natural', onSelect: btTreeSelect });
  _btTree.view.update(_btTree.units, _btTree.sel ? _btTree.sel.id : '');
}

function btTreeToggle() {
  BasTree.toggleShown(BT_TREE_KEY, BT_TREE_MIN_WIDTH);
  btTreeDraw();
  document.getElementById('tg-tree-toggle').textContent = BasTree.shown(BT_TREE_KEY, BT_TREE_MIN_WIDTH) ? 'Hide tree' : 'Show tree';
  btGraphBuildCharts(); // the graph is wider or narrower
}

/** The keys of the units under a tree row, in the order of the tree. */
function btTreeUnitKeysUnder(rowId) {
  var keys = [];
  var found = false;
  function walk(nodes, inside) {
    nodes.forEach(function (node) {
      var here = inside || node.id === rowId;
      if (node.id === rowId) found = true;
      if (here && node.kind === 'unit') keys.push(node.unitKey);
      walk(node.children, here);
    });
  }
  walk(BasTree.build(_btTree.units, { order: 'natural' }), false);
  return found ? keys : null;
}

function btTreeSelect(node) {
  var kept = _btTree.sel ? _btTree.sel.id : '';
  if (node.kind === 'site') {
    _btTree.view.update(_btTree.units, kept); // a project opens; the graph stays as it is
    return;
  }
  _btTree.sel = { id: node.id, label: node.label, kind: node.kind };
  _btTemplate.scopeId = ''; // the tree row is the scope of the menu again (one chosen in the menu list earlier is forgotten)
  if (!_btTemplate.id) _btTemplate.unitKey = ''; // the unit of the tree row is the unit of the menu; one chosen in the menu earlier is forgotten
  if (typeof btTcTreeChanged === 'function' && btTcTreeChanged()) return; // the list of faults and energy follows the row; no graph is drawn and nothing downloads
  btTreeApply();
}

/** The first view of the page: the unit of this browser with the newest sample is selected in the tree. A shared unit is not downloaded for it. */
function btTreeSelectNewest() {
  var newest = null;
  _btG.points.forEach(function (point) {
    if (!point.remote && (!newest || point.last > newest.last)) newest = point;
  });
  if (!newest) return;
  (function find(nodes) {
    return nodes.some(function (node) {
      if (node.kind !== 'unit') return find(node.children);
      if (node.unitKey !== newest.unitKey) return false;
      _btTree.sel = { id: node.id, label: node.label, kind: node.kind, auto: true }; // auto: the page chose it, not the user (the Faults and energy list then shows all units)
      return true;
    });
  })(BasTree.build(_btTree.units, { order: 'natural' }));
  if (!_btTree.sel || !_btTree.view) return;
  _btTree.view.update(_btTree.units, _btTree.sel.id);
  _btTree.view.reveal(_btTree.sel.id);
}

/** A measured zone temperature (the pane kind of the point: the zone pane, and not a set point). */
function btTreeIsZoneTemp(point) {
  return point.kind.id === 'zone' && !point.kind.setpoint;
}

/** The points a tree row stands for, and the line that says what is shown. { points, note }. */
function btTreePick(sel, unitKeys) {
  if (sel.kind === 'unit') {
    var own = _btG.points.filter(function (p) { return p.unitKey === unitKeys[0]; });
    if (!own.length) return { points: [], note: { text: 'No points to show for ' + sel.label + '.' } };
    // all points of the unit, the most useful first, a reading never apart from its set point
    return { points: btGraphFlattenBlocks(btGraphArrange(own, btGraphUnitIsBox(unitKeys[0]))), note: null };
  }
  var zones = [];
  var withoutZone = [];
  unitKeys.forEach(function (key) {
    var found = _btG.points.filter(function (p) { return p.unitKey === key && btTreeIsZoneTemp(p); });
    if (found.length) zones = zones.concat(found);
    else withoutZone.push(key);
  });
  if (!zones.length) return { points: [], note: { text: 'No zone temperature in ' + sel.label + '.' } };
  var labelOf = {};
  _btTree.units.forEach(function (u) { labelOf[u.key] = u.program; });
  var text = 'Zone temperatures: ' + zones.length + '.';
  if (withoutZone.length) text += ' ' + withoutZone.length + (withoutZone.length === 1 ? ' unit' : ' units') + ' with no zone temperature point.';
  return { points: zones, note: { text: text, labels: withoutZone.map(function (key) { return labelOf[key]; }) } };
}

/** Draw what the selected tree row stands for. A shared unit that is not here is downloaded first (only the units this click needs). */
function btTreeApply() {
  var sel = _btTree.sel;
  if (!sel || !_btG || _btG.scope.projId !== null || !document.getElementById('tg-list')) return; // the graph is not drawn yet: its render calls this again
  var unitKeys = btTreeUnitKeysUnder(sel.id);
  if (!unitKeys) {
    btTreeClear();
    if (_btTree.view) _btTree.view.update(_btTree.units, '');
    return;
  }
  if (btTemplateTreeClick(sel, unitKeys)) return; // a template is chosen: it draws this row
  var ctx = _btG;
  var token = {};
  _btTree.token = token;
  var remoteKeys = [];
  btTreePick(sel, unitKeys).points.forEach(function (p) {
    if (p.remote && remoteKeys.indexOf(p.unitKey) < 0) remoteKeys.push(p.unitKey);
  });
  // more than BT_GRAPH_REMOTE_ASK_UNITS units of the row are not in this browser: draw the units that are here, and a button loads the others
  var waiting = remoteKeys.length > BT_GRAPH_REMOTE_ASK_UNITS && !sel.loadAll;
  Promise.all(waiting ? [] : remoteKeys.map(btGraphLoadUnit)).then(function () {
    if (_btTree.token !== token || _btG !== ctx) return; // a newer click, or a new render that applies the row again
    var picked = btTreePick(sel, unitKeys); // again: a downloaded unit has its samples now (a lane that is on/off is known only then)
    _btTree.note = picked.note;
    if (waiting) _btTree.note = Object.assign({}, picked.note, { loadCount: remoteKeys.length, text: picked.note.text + ' ' + remoteKeys.length + ' units are not in this browser.' });
    var loaded = picked.points.filter(function (p) { return !p.remote; });
    var nothingToDraw = !picked.points.length || (waiting && !loaded.length);
    if (nothingToDraw) ctx.selected = {}; // nothing to show for this row: the graph of an earlier row must not stand under its name
    if (!loaded.length) {
      btGraphRefreshPanel(); // the note and the flags of the units that did not load
      if (nothingToDraw) btGraphBuildCharts();
      return;
    }
    ctx.commonScale = sel.kind !== 'unit'; // the zones of an area or a building are drawn on one scale, to compare them
    ctx.selected = {};
    loaded.forEach(function (p) { ctx.selected[p.key] = true; });
    var sameWindow = ctx.t0 !== undefined && loaded.some(function (p) { return p.first <= ctx.t1 && p.last >= ctx.t0; });
    btGraphRefreshPanel();
    btGraphSelectionChanged(sameWindow);
  });
}

/** The tree note in the line under the toolbar: the text and the units with no zone temperature. */
function btTreeNoteHtml() {
  var note = _btTree.note;
  if (!_btG || _btG.scope.projId !== null || !_btTree.sel || !note) return '';
  var names = note.labels && note.labels.length
    ? '<details><summary>Show units</summary><div class="tg-flaglist">' + note.labels.map(function (l) { return _escHtml(l); }).join(', ') + '</div></details>'
    : '';
  var load = note.loadCount ? ' <button class="tg-btn" id="tg-tree-load" type="button" onclick="btTreeLoadAll()">Load these ' + note.loadCount + ' units</button>' : '';
  return '<div class="tg-flaggrp" id="tg-tree-note"><span id="tg-tree-text">' + _escHtml(note.text) + '</span>' + names + load + '</div>';
}

/** The button "Load these units" of the tree note: the user wants the download of every unit of this row. */
function btTreeLoadAll() {
  if (!_btTree.sel) return;
  _btTree.sel.loadAll = true;
  btTreeApply();
}

/** The user ticked or cleared a point by hand: the tree row no longer stands for the graph. */
function btTreeManualChange() {
  btTemplateClear(); // a template no longer stands for the graph
  if (!_btTree.sel) return;
  if (_btG) _btG.commonScale = false;
  btTreeClear();
  if (_btTree.view) _btTree.view.update(_btTree.units, '');
}

/* ── TREND GRAPH TEMPLATES (backlog 5e6f2da2) ────────────────────────────────────────────────────────────────────────────
   The Templates menu next to Select. A template (app/trend-templates.js, the slot list as data) fills the same selected-point list as the tree and Select:
   ONE UNIT = the points of the chosen unit that fit the slots; MANY UNITS = the points of a scope (a building or an area of the tree) that fit the slot.
   The chosen template stays when another unit is clicked in the tree. Nothing is stored (the state is in memory only). All points are drawn (no pages); a unit that is not in this browser is downloaded with btGraphLoadUnit. */
var _btTemplate = { id: '', unitKey: '', scopeId: '', confirmed: {}, unitSearch: '', note: null, token: null, scopeKey: '' };

function btTemplateClear() {
  _btTemplate.id = '';
  _btTemplate.confirmed = {};
  _btTemplate.note = null;
  _btTemplate.token = null;
  if (_btG) _btG.paneLayout = '';
}

function btTemplateUnitPoints(unitKey) {
  return _btG.points.filter(function (p) { return p.unitKey === unitKey; });
}

/** The unit of the one-unit templates: the unit of the tree row when a unit is selected there, else the unit chosen in the menu, else ''. */
function btTemplateTreeUnitKey() {
  var sel = _btTree.sel;
  if (!_btG || _btG.scope.projId !== null || !sel || sel.kind !== 'unit') return '';
  var keys = btTreeUnitKeysUnder(sel.id);
  return keys && keys[0] ? keys[0] : '';
}
function btTemplateCurrentUnitKey() {
  var fromTree = btTemplateTreeUnitKey();
  if (fromTree) return fromTree;
  return _btTemplate.unitKey && btTemplateUnitPoints(_btTemplate.unitKey).length ? _btTemplate.unitKey : '';
}

/** The scopes of the many-unit templates: [{ id, label, keys }], the buildings and the areas of the tree (the whole building on the project's tab). */
function btTemplateScopes() {
  if (_btG.scope.projId !== null || !_btTree.units.length) {
    var all = [];
    _btG.points.forEach(function (p) { if (all.indexOf(p.unitKey) < 0) all.push(p.unitKey); });
    return [{ id: 'all', label: 'this building', keys: all }];
  }
  var scopes = [];
  function walk(nodes) {
    var keys = [];
    nodes.forEach(function (node) {
      var inside = node.kind === 'unit' ? [node.unitKey] : walk(node.children);
      if (node.kind === 'building' || node.kind === 'area') scopes.push({ id: node.id, label: node.path.split(' / ').slice(1).join(' / ') || node.label, keys: inside });
      keys = keys.concat(inside);
    });
    return keys;
  }
  walk(BasTree.build(_btTree.units, { order: 'natural' }));
  return scopes;
}
function btTemplateScopeOf(scopes) {
  var byId = {};
  scopes.forEach(function (scope) { byId[scope.id] = scope; });
  if (byId[_btTemplate.scopeId]) return byId[_btTemplate.scopeId];
  if (_btTree.sel && byId[_btTree.sel.id]) return byId[_btTree.sel.id]; // the tree row is the scope when it is a building or an area
  var unitKey = btTemplateCurrentUnitKey();
  var smallest = null;
  scopes.forEach(function (scope) {
    if (unitKey && scope.keys.indexOf(unitKey) >= 0 && (!smallest || scope.keys.length < smallest.keys.length)) smallest = scope;
  });
  return smallest || scopes[0];
}
function btTemplateScopeUnits(scope) {
  var labelOf = {};
  _btTree.units.forEach(function (unit) { labelOf[unit.key] = unit.program; });
  var byUnit = {};
  _btG.points.forEach(function (p) { (byUnit[p.unitKey] = byUnit[p.unitKey] || []).push(p); });
  return scope.keys.filter(function (key) { return byUnit[key]; }).map(function (key) {
    return { unitKey: key, label: labelOf[key] || byUnit[key][0].unitLabel, points: byUnit[key] };
  });
}

function btTemplateMenuModel() {
  var model = { activeId: _btTemplate.id || (btTemplateTreeUnitKey() ? 'unit-overview' : ''), unit: null, units: [], unitSearch: _btTemplate.unitSearch, many: null };
  var unitKey = btTemplateCurrentUnitKey();
  if (unitKey) {
    var points = btTemplateUnitPoints(unitKey);
    var items = [{ id: 'unit-overview', label: 'Unit overview', enabled: true, note: 'All points, the most useful first', reason: '' }];
    TrendTemplates.UNIT_TEMPLATES.forEach(function (template) {
      var picked = TrendTemplates.pickUnit(template, points);
      items.push({ id: template.id, label: template.label, enabled: picked.enabled, reason: picked.reason, note: picked.enabled ? picked.foundCount + ' of ' + picked.slotCount + ' points' : '' });
    });
    model.unit = { name: btGraphUnitName(points[0]), items: items, canChange: !btTemplateTreeUnitKey() };
  } else {
    var search = String(_btTemplate.unitSearch || '').toLowerCase();
    var seen = {};
    _btG.points.forEach(function (p) {
      if (seen[p.unitKey]) return;
      var name = btGraphUnitName(p);
      if (!search || name.toLowerCase().indexOf(search) >= 0) seen[p.unitKey] = { key: p.unitKey, name: name };
      else seen[p.unitKey] = false;
    });
    model.units = Object.keys(seen).filter(function (key) { return seen[key]; }).map(function (key) { return seen[key]; });
  }
  var scopes = btTemplateScopes();
  if (scopes.length) {
    var scope = btTemplateScopeOf(scopes);
    var units = btTemplateScopeUnits(scope);
    model.many = {
      scopes: scopes,
      scopeId: scope.id,
      items: TrendTemplates.MANY_TEMPLATES.map(function (template) {
        var picked = TrendTemplates.pickMany(template, units);
        var availability = TrendTemplates.manyAvailability(template, picked, scope.label);
        return { id: template.id, label: template.label, enabled: availability.enabled, note: availability.note, reason: availability.reason };
      }),
    };
  }
  return model;
}

/** The points a template shows, and the line that says what is shown: { points, note: { text, labels, remoteTotal, confirmKey } }. */
function btTemplatePick(template) {
  var state = _btTemplate;
  if (template.group === 'unit') {
    var unitPoints = btTemplateUnitPoints(state.unitKey);
    if (!unitPoints.length) return { points: [], note: { text: 'Choose a unit first.' } };
    var picked = TrendTemplates.pickUnit(template, unitPoints);
    if (!picked.enabled) return { points: [], note: { text: template.label + ': ' + picked.reason + '.' } };
    return {
      points: btGraphFlattenBlocks(btGraphArrange(picked.points, btGraphUnitIsBox(state.unitKey))),
      note: { text: TrendTemplates.unitSummary(template, picked), remoteTotal: 0, confirmKey: template.id + '|' + state.unitKey },
    };
  }
  var scopes = btTemplateScopes();
  var scope = btTemplateScopeOf(scopes);
  var pickedMany = TrendTemplates.pickMany(template, btTemplateScopeUnits(scope));
  if (!pickedMany.points.length) return { points: [], note: { text: template.label + ': ' + TrendTemplates.manyAvailability(template, pickedMany, scope.label).reason + '.' } };
  function remoteUnitCount(points) {
    var seen = {};
    points.forEach(function (p) { if (p.remote) seen[p.unitKey] = true; });
    return Object.keys(seen).length;
  }
  // a template of one pane for each zone: the points of every unit, in the order of the units
  var points = template.layout === 'perUnit' ? [].concat.apply([], pickedMany.units.map(function (unit) { return unit.points; })) : pickedMany.points;
  var total = template.layout === 'perUnit' ? pickedMany.units.length : pickedMany.points.length;
  return {
    points: points,
    note: {
      text: TrendTemplates.manySummary(template, pickedMany, scope.label, total),
      labels: pickedMany.withoutLabels,
      remoteTotal: remoteUnitCount(pickedMany.points),
      confirmKey: template.id + '|' + scope.id,
    },
  };
}

/** Select what pickFn gives and draw it. A shared unit that is not here is downloaded first; more than BT_GRAPH_REMOTE_ASK_UNITS of them wait for a click. */
function btTemplateShow(pickFn, options) {
  var ctx = _btG;
  var state = _btTemplate;
  var token = {};
  state.token = token;
  _btTree.token = null; // a tree download that is still running ends without a change of the graph
  var first = pickFn();
  var remoteKeys = [];
  first.points.forEach(function (p) {
    if (p.remote && remoteKeys.indexOf(p.unitKey) < 0) remoteKeys.push(p.unitKey);
  });
  state.note = first.note;
  _btTree.note = null;
  // more than BT_GRAPH_REMOTE_ASK_UNITS units of the scope are not in this browser: the count and a button first (the click loads them all)
  if (options.gate && remoteKeys.length && first.note.remoteTotal > BT_GRAPH_REMOTE_ASK_UNITS && !state.confirmed[first.note.confirmKey]) {
    state.note = Object.assign({}, first.note, { loadCount: remoteKeys.length, text: first.note.text + ' ' + first.note.remoteTotal + ' units of this scope are not in this browser.' });
    btGraphRenderSummary();
    return;
  }
  Promise.all(remoteKeys.map(btGraphLoadUnit)).then(function () {
    if (state.token !== token || _btG !== ctx) return; // a newer click, or a new render that applies the template again
    var picked = pickFn(); // again: a downloaded unit has its samples now (a lane that is on/off is known only then)
    state.note = picked.note;
    _btTree.note = null;
    var loaded = picked.points.filter(function (p) { return !p.remote; });
    if (!picked.points.length) ctx.selected = {}; // nothing to show: the graph of an earlier unit must not stand under this unit (as in btTreeApply)
    if (!loaded.length) {
      btGraphRefreshPanel(); // the note and the flags of the units that did not load
      if (!picked.points.length) btGraphBuildCharts();
      return;
    }
    ctx.commonScale = !!options.commonScale;
    ctx.paneLayout = options.paneLayout || '';
    ctx.selected = {};
    loaded.forEach(function (p) { ctx.selected[p.key] = true; });
    var sameWindow = ctx.t0 !== undefined && loaded.some(function (p) { return p.first <= ctx.t1 && p.last >= ctx.t0; });
    btGraphRefreshPanel();
    btGraphSelectionChanged(sameWindow);
  });
}

function btTemplateApply() {
  var state = _btTemplate;
  if (!state.id || !_btG) return;
  var template = TrendTemplates.findTemplate(state.id);
  if (!template || state.scopeKey !== _btG.scope.projId + '|' + _btG.scope.bldgId) {
    btTemplateClear();
    return;
  }
  btTemplateShow(function () { return btTemplatePick(template); }, { gate: true, commonScale: !!template.commonScale, paneLayout: template.layout || '' });
}

/** A menu click on a template (the menu closes first). */
function btTemplateChoose(id) {
  if (id === 'unit-overview') {
    btTemplateOverview();
    return;
  }
  var template = TrendTemplates.findTemplate(id);
  if (!template || !_btG) return;
  var state = _btTemplate;
  state.id = id;
  state.confirmed = {};
  state.scopeKey = _btG.scope.projId + '|' + _btG.scope.bldgId;
  if (template.group === 'unit') state.unitKey = btTemplateCurrentUnitKey();
  else state.scopeId = btTemplateScopeOf(btTemplateScopes()).id;
  btTemplateApply();
}

/** The present unit view of the unit: the tree row of the unit is selected and drawn as a click draws it (no tree: the first page of the unit). */
function btTemplateOverview() {
  var unitKey = _btTemplate.id ? _btTemplate.unitKey : btTemplateCurrentUnitKey();
  btTemplateClear();
  if (!unitKey || !_btG) return;
  if (_btG.scope.projId === null && _btTree.units.length) {
    var found = null;
    (function walk(nodes) {
      nodes.forEach(function (node) {
        if (node.kind === 'unit' && node.unitKey === unitKey) found = node;
        walk(node.children);
      });
    })(BasTree.build(_btTree.units, { order: 'natural' }));
    if (found) {
      _btTree.sel = { id: found.id, label: found.label, kind: 'unit' };
      if (_btTree.view) _btTree.view.update(_btTree.units, found.id);
      btTreeApply();
      return;
    }
  }
  var fakeSel = { kind: 'unit', label: btGraphUnitName(btTemplateUnitPoints(unitKey)[0]) };
  btTemplateShow(function () { return btTreePick(fakeSel, [unitKey]); }, { gate: false, commonScale: false, paneLayout: '' });
}

/** The tree row was clicked while a template is chosen. true: the template drew it. false: the tree draws it (a template of one unit ends on an area, a template of many units on a unit). */
function btTemplateTreeClick(sel, unitKeys) {
  var state = _btTemplate;
  if (!state.id) return false;
  var template = TrendTemplates.findTemplate(state.id);
  if (!template) {
    btTemplateClear();
    return false;
  }
  if (template.group === 'unit') {
    if (sel.kind !== 'unit') {
      btTemplateClear();
      state.unitKey = '';
      return false;
    }
    if (state.unitKey !== unitKeys[0]) {
      state.unitKey = unitKeys[0];
      state.confirmed = {};
    }
  } else {
    if (sel.kind === 'unit') {
      btTemplateClear();
      return false;
    }
    if (state.scopeId !== sel.id) {
      state.scopeId = sel.id;
      state.confirmed = {};
    }
  }
  btTemplateApply();
  return true;
}

/** The "x" of the template line: back to the unit overview (a template of one unit), or to what the tree row shows. */
function btTemplateClose() {
  var template = TrendTemplates.findTemplate(_btTemplate.id);
  if (template && template.group === 'unit') {
    btTemplateOverview();
    return;
  }
  btTemplateClear();
  if (_btTree.sel) btTreeApply();
  else btGraphRenderSummary();
}

/** The line of the template under the toolbar: the text, the units with no point, the load button and the way back. */
function btTemplateNoteHtml() {
  var state = _btTemplate;
  var note = state.note;
  if (!_btG || !state.id || !note) return '';
  var template = TrendTemplates.findTemplate(state.id);
  var html = '<div class="tg-flaggrp" id="tg-tpl-note"><span id="tg-tpl-text">' + _escHtml(note.text) + '</span>';
  if (note.labels && note.labels.length) {
    html += '<details><summary>Show units with no point</summary><div class="tg-flaglist">' + note.labels.map(function (label) { return _escHtml(label); }).join(', ') + '</div></details>';
  }
  if (note.loadCount) {
    html += ' <button class="tg-btn" id="tg-tpl-load" type="button">Load these ' + note.loadCount + ' units</button>';
  }
  html += ' <button class="tg-btn" id="tg-tpl-clear" type="button" title="' + (template && template.group === 'many' ? 'Close the template' : 'Back to the unit overview') + '">\u00D7 ' +
    (template && template.group === 'many' ? 'Close template' : 'Unit overview') + '</button></div>';
  return html;
}

function btTemplateWireNote() {
  function on(id, handler) {
    var el = document.getElementById(id);
    if (el) el.onclick = handler;
  }
  on('tg-tpl-load', function () {
    _btTemplate.confirmed[_btTemplate.note.confirmKey] = true;
    btTemplateApply();
  });
  on('tg-tpl-clear', btTemplateClose);
}

/** The menu of the Templates button: drawn again on every change inside it (the focus stays on the search box or the scope list). */
function btTemplateRenderMenu() {
  var panel = document.getElementById('tg-tpl-panel');
  if (!panel || !_btG) return;
  var focused = document.activeElement && document.activeElement.id;
  panel.innerHTML = TrendTemplates.menuHtml(btTemplateMenuModel());
  var again = focused && document.getElementById(focused);
  if (again) {
    again.focus();
    if (again.setSelectionRange && again.value) again.setSelectionRange(again.value.length, again.value.length);
  }
}

/** The panes of a template of one zone per pane: one pane for each unit, the reading first, then the heating and the cooling set point. */
function btTemplatePanes(points) {
  var order = [];
  var byUnit = {};
  points.forEach(function (p) {
    if (!byUnit[p.unitKey]) {
      byUnit[p.unitKey] = [];
      order.push(p.unitKey);
    }
    byUnit[p.unitKey].push(p);
  });
  function rank(p) {
    return p.kind.setpoint ? (p.kind.subject === 'heatingCoil' ? 1 : 2) : 0;
  }
  return order.map(function (unitKey) {
    var own = byUnit[unitKey].slice().sort(function (a, b) { return rank(a) - rank(b); });
    return { label: btGraphUnitName(own[0]), points: own, perUnit: true };
  });
}

/* ── TREND ZIP LOADER (backlog e3efd31d, step 2): localhost only ─────────────────────────────────────────────────────────
 * Loads WebCTRL trend zips from this PC, one zip at a time, through a read-only reader (tools/trend-zip-reader.js).
 * Every zip goes through btReadTrendZip (one parser), btTzPlanUnits (the one routing rule: a unit goes to the project whose Equipment Matrix holds it)
 * and btImportTrendZipUnits (one store, ONE en_bas_<projId> write per project of the zip).
 * Samples stay in this browser (IndexedDB); only the small en_bas_<projId> key syncs. The ledger is local too. */
var BT_TZ_READER_URL = 'http://127.0.0.1:8899'; // the reader of this PC (tools/trend-zip-reader.js); the page CSP (connect-src) names this address
var BT_TZ_SHARE_BATCH_MS = 5 * 60 * 1000; // the loader uploads the units it stored at most this often during a run (every upload is a new server file and one more download of the nightly backup)
var BT_TZ_DEFAULT_GAP_S = 60; // seconds to wait between two zips (a visible setting on the page)
var BT_TZ_IDLE_TIMEOUT_MS = 600000; // the sync queue must empty within 10 minutes, else the run stops
var BT_TZ_NO_MATCH = 'No Equipment Matrix match in any project: not loaded';
var BT_TZ_LEDGER_KEY = 'trendzipledger'; // ONE ledger for the loader: a trend unit belongs to the project whose Equipment Matrix holds it, so no project is chosen

/** The loader exists only on this PC: the host of the page is localhost or 127.0.0.1. */
function btTzLoaderAvailable(hostname) {
  var host = hostname !== undefined ? hostname : window.location && window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

/** The ledger: { v, zips: { name: { size, mtime, loadedAt, units, unmatched, syncedBytes } } }. Local only, never synced. */
function btTzLedgerGet() {
  return btGraphGet(BT_TZ_LEDGER_KEY).then(function (rec) {
    return rec && rec.zips ? rec : { v: 1, zips: {} };
  });
}

/** Take units out of the loader list of every ledger row: a person imported them too (merged data), so the loader no longer owns them. */
function btTzForgetStored(keys) {
  var gone = {};
  keys.forEach(function (k) {
    gone[btGraphKey(k.projId, k.bldgId, k.tag)] = true;
  });
  return btTzLedgerGet().then(function (ledger) {
    var changed = false;
    Object.keys(ledger.zips).forEach(function (name) {
      var row = ledger.zips[name];
      if (!row.stored) return;
      var kept = row.stored.filter(function (k) {
        return !gone[btGraphKey(k.projId, k.bldgId, k.tag)];
      });
      if (kept.length !== row.stored.length) {
        row.stored = kept;
        changed = true;
      }
    });
    return changed ? btGraphPut(BT_TZ_LEDGER_KEY, ledger) : null;
  });
}

/**
 * Remove the trend graph data the zip loader stored (the units its ledger rows list) before "Reload all zips" loads again with the current rule.
 * Per unit: the samples (IndexedDB), equipment.graph, the equipment entry when it holds only graph data (graphOnly), and a building left empty that the
 * project list does not hold. Nothing else: no import by a person, no PulseForge file, no daily-summary data. ONE en_bas_<projId> write per project.
 * Resolves the number of units removed.
 */
function btTzPurgeLoaderData(ledger) {
  var seen = {};
  var byProject = {};
  Object.keys(ledger.zips).forEach(function (name) {
    (ledger.zips[name].stored || []).forEach(function (k) {
      var key = btGraphKey(k.projId, k.bldgId, k.tag);
      if (seen[key]) return;
      seen[key] = k;
      (byProject[k.projId] = byProject[k.projId] || []).push(k);
    });
  });
  var chain = Promise.resolve();
  Object.keys(byProject).forEach(function (projId) {
    chain = chain.then(function () {
      return Promise.all(
        byProject[projId].map(function (k) {
          return btGraphDel(btGraphKey(k.projId, k.bldgId, k.tag));
        }),
      ).then(function () {
        var data = btGetData(projId);
        var inList = {};
        btTzProjectListBuildings(projId).forEach(function (b) {
          inList[b.id] = true;
        });
        byProject[projId].forEach(function (k) {
          var bldg = (data.buildings || {})[k.bldgId];
          var eq = bldg && bldg.equipment && bldg.equipment[k.tag];
          if (!eq) return;
          delete eq.graph;
          if (eq.graphOnly) delete bldg.equipment[k.tag];
          if (!Object.keys(bldg.equipment).length && !inList[k.bldgId]) delete data.buildings[k.bldgId];
        });
        btSaveData(projId, data, 'Trend Graphs: Reload all zips');
      });
    });
  });
  return chain.then(function () {
    return Object.keys(seen).length;
  });
}

/** The files of the reader list that are new or whose size or mtime changed against the ledger (the point list reports of the VAV Check page use it). */
function btTzPending(files, ledger) {
  return (files || []).filter(function (f) {
    var done = ledger.zips[f.name];
    return !done || done.size !== f.size || done.mtime !== f.mtime;
  });
}

/** Wait until the browser store and the sync queue have no pending write (DB.hasPendingWrites, DB.getQueueDepth). */
function btTzWaitNoPendingWrites(sleep, timeoutMs) {
  var limitMs = timeoutMs || BT_TZ_IDLE_TIMEOUT_MS;
  var waited = 0;
  function busy() {
    var db = window.DB;
    return !!db && ((db.hasPendingWrites && db.hasPendingWrites()) || (db.getQueueDepth && db.getQueueDepth() > 0));
  }
  function poll() {
    if (!busy()) return Promise.resolve();
    if (waited >= limitMs) return Promise.reject(new Error('The sync queue did not empty within ' + Math.round(limitMs / 60000) + ' minutes.'));
    waited += 500;
    return sleep(500).then(poll);
  }
  return poll();
}

/** The buildings of the project's own list (not the ones only held in its BAS data): [{ id, name }]. */
function btTzProjectListBuildings(projId) {
  var proj = sget('en_projects', []).filter(function (p) {
    return String(p.id) === String(projId);
  })[0];
  var list = (typeof getUDBldgs === 'function' && getUDBldgs(projId)) || (proj && proj.buildings) || [];
  return list.map(function (b) {
    return { id: b.id || b.name, name: b.name };
  });
}

/**
 * The project's buildings (the project list, then the buildings already in its BAS data), its Equipment Matrix rows and its building aliases
 * (en_bas_<projId>.buildingAliases: { normalized WebCTRL path building name: building id }, set once by the user, synced with the project's BAS data).
 */
function btTzProjectContext(projId) {
  var buildings = [];
  var seen = {};
  function add(id, name) {
    if (!id || seen[id]) return;
    seen[id] = true;
    buildings.push({ id: id, name: name || id });
  }
  btTzProjectListBuildings(projId).forEach(function (b) {
    add(b.id, b.name);
  });
  var bas = btGetData(projId).buildings || {};
  Object.keys(bas).forEach(function (k) {
    add(k, bas[k].name);
  });
  var matrix = typeof emLoadMatrix === 'function' ? emLoadMatrix(projId) : null;
  if (matrix === null) return null;
  return { projId: projId, buildings: buildings, matrixRows: (matrix && matrix.rows) || [], aliases: btGetData(projId).buildingAliases || {} };
}

/** The context of EVERY project (its buildings and Equipment Matrix rows, plus projId and projName). Throws while the matrices are loading. */
function btTzContexts() {
  var contexts = [];
  sget('en_projects', []).forEach(function (proj) {
    var ctx = btTzProjectContext(proj.id);
    if (ctx === null) throw new Error('The Equipment Matrix is not loaded yet. Try again in a moment.');
    ctx.projName = proj.name || String(proj.id);
    contexts.push(ctx);
  });
  _btTzFound = btTzFindBuildings(_btTzPathUnits, contexts);
  return contexts;
}

/* ---- the building of a WebCTRL path, found by the site (Matt 2026-12-23: 17 "choose a building" questions covered the graphs) ----
 * WebCTRL and the project name a building differently ("Annex North Offices", "Northside Annex"). The names of its units are the same in the trend
 * files and in the Equipment Matrix, so the units say which building it is. Nothing is saved in the project: the answer is worked out from the
 * unit paths of the folder (kept in the local ledger, ledger.pathUnits) and the matrices, so it stays right when a matrix changes. */
var _btTzPathUnits = {}; // { normalized path building: { name, units: { unit path: 1 } } }: every unit path the loader or the import window has read
var _btTzFound = {}; // { normalized path building: { projId, projName, id, name, matched, total } } (btTzFindBuildings, renewed by btTzContexts)
var BT_TZ_FOUND_SHARE = 0.75; // this part of the units of the path building must be in the building

/** Note the unit paths of a read zip (or file). Returns true when a path is new. */
function btTzLearnUnits(units) {
  var learned = false;
  (units || []).forEach(function (unit) {
    var name = btPathBuildingName(btSplitTrendPath(unit.unitPath));
    var key = btNormalize(name);
    if (!key) return;
    var entry = (_btTzPathUnits[key] = _btTzPathUnits[key] || { name: name, units: {} });
    if (entry.units[unit.unitPath]) return;
    entry.units[unit.unitPath] = 1;
    learned = true;
  });
  return learned;
}

/** The words of a building name: "Office Center #1" -> office, center, 1. */
function btTzNameWords(name) {
  return btNormalize(name).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
}

/**
 * Do the two building names agree? Yes when they share a word (4 letters or 3 digits and more) that no other building has, or when one name holds
 * the short form of the other: "Muc 1" is "Multi Use Center #1".
 */
function btTzNamesAgree(pathBuilding, building, allBuildings) {
  var pathWords = btTzNameWords(pathBuilding);
  var ownWords = btTzNameWords(building.name);
  var shared = ownWords.some(function (word) {
    if (word.length < (/^\d+$/.test(word) ? 3 : 4) || pathWords.indexOf(word) === -1) return false;
    return allBuildings.filter(function (other) { return btTzNameWords(other.name).indexOf(word) !== -1; }).length === 1;
  });
  function holdsShortForm(words, longWords) {
    var initials = longWords.map(function (word) { return /^\d+$/.test(word) ? word : word[0]; }).join('');
    return words.some(function (word, i) {
      var number = /^\d+$/.test(words[i + 1] || '') ? words[i + 1] : '';
      return /^[a-z]{3,}$/.test(word) && initials.indexOf(word + number) !== -1;
    });
  }
  return shared || holdsShortForm(pathWords, ownWords) || holdsShortForm(ownWords, pathWords);
}

/**
 * The building of each path building that no building name and no saved alias covers. ALL of these must be true, else the user is asked:
 *  - one building holds more units of the path than every other building (a tie: the only one whose name agrees, btTzNamesAgree);
 *  - it holds at least BT_TZ_FOUND_SHARE of the units;
 *  - proof: the names agree, or two units with a full name (3 words or more, "Meeting 100 RTU-5", not a bare tag "RTU-5") exist in no other building.
 */
function btTzFindBuildings(pathUnits, contexts) {
  var found = {};
  var open = Object.keys(pathUnits).filter(function (key) {
    return !contexts.some(function (ctx) { return btTzNamedBuilding(pathUnits[key].name, ctx); });
  });
  if (!open.length) return found;
  var all = [];
  var holders = {}; // unit name -> { building index: true }
  contexts.forEach(function (ctx) {
    var indexOf = {};
    ctx.buildings.forEach(function (b) {
      if (b.id === '_manual') return;
      indexOf[b.id] = all.length;
      all.push({ projId: ctx.projId, projName: ctx.projName, id: b.id, name: b.name });
    });
    var ofRow = {}; // the building of each matrix building name
    ctx.matrixRows.forEach(function (row) {
      if (!row || !row.equipName || !row.building) return;
      if (ofRow[row.building] === undefined) ofRow[row.building] = indexOf[btMatchBuildingName(row.building, ctx.buildings)];
      if (ofRow[row.building] === undefined) return;
      var words = btEquipWords(row.equipName);
      (holders[words] = holders[words] || {})[ofRow[row.building]] = true;
    });
  });
  open.forEach(function (key) {
    var paths = Object.keys(pathUnits[key].units);
    var units = paths.filter(function (path) {
      return !paths.some(function (other) { return path.indexOf(other + ' / ') === 0; }); // a sub folder is the same unit (btTzJoinSubFolders)
    });
    var score = {}; // building index -> { matched, only }
    units.forEach(function (path) {
      var hit = {};
      btSplitTrendPath(path).slice(2).forEach(function (part) {
        var words = btEquipWords(part);
        var where = Object.keys(holders[words] || {});
        where.forEach(function (index) {
          hit[index] = hit[index] || (where.length === 1 && words.trim().split(' ').length >= 3);
        });
      });
      Object.keys(hit).forEach(function (index) {
        score[index] = score[index] || { matched: 0, only: 0 };
        score[index].matched++;
        if (hit[index]) score[index].only++;
      });
    });
    var most = Object.keys(score).reduce(function (max, index) { return Math.max(max, score[index].matched); }, 0);
    var agrees = function (index) { return btTzNamesAgree(pathUnits[key].name, all[index], all); };
    var best = Object.keys(score).filter(function (index) { return score[index].matched === most; });
    if (best.length > 1) best = best.filter(agrees);
    if (best.length !== 1 || most / units.length < BT_TZ_FOUND_SHARE) return;
    if (score[best[0]].only < 2 && !agrees(best[0])) return;
    var building = all[best[0]];
    found[key] = { pathBuilding: pathUnits[key].name, projId: building.projId, projName: building.projName, id: building.id, name: building.name, matched: most, total: units.length };
  });
  return found;
}

/** "A", "A and B", "A, B and C". */
function btTzNameList(names) {
  return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}

/** The building of this project that a WebCTRL path building names: by name (btMatchBuildingName), else by the alias the user saved. { id, name } or null. */
function btTzNamedBuilding(pathBuilding, ctx) {
  var buildingId = btMatchBuildingName(pathBuilding, ctx.buildings) || (ctx.aliases || {})[btNormalize(pathBuilding)];
  var building = ctx.buildings.filter(function (b) {
    return b.id === buildingId;
  })[0];
  return building ? { id: building.id, name: building.name } : null;
}

/** The building of this project that a WebCTRL path building is: by name or saved alias, else the one its units prove (btTzFindBuildings). { id, name } or null. */
function btTzOwnedBuilding(pathBuilding, ctx) {
  var named = btTzNamedBuilding(pathBuilding, ctx);
  if (named) return named;
  var found = _btTzFound[btNormalize(pathBuilding)];
  return found && String(found.projId) === String(ctx.projId) ? { id: found.id, name: found.name } : null;
}

/**
 * The building of one project that a building name of WebCTRL is, with the units that a report names in it as the proof (VAV Check; the loader has its own
 * unit paths). The same rule as btTzOwnedBuilding; nothing is noted or saved. -> { id, name, holds(matrix row) } or null (not known, or a matrix is still loading).
 */
function btTzBuildingOfUnits(pathBuilding, unitPaths, projId) {
  var contexts;
  try {
    contexts = btTzContexts();
  } catch (e) {
    return null; // an Equipment Matrix is still loading: not known yet
  }
  var ctx = contexts.filter(function (one) { return String(one.projId) === String(projId); })[0];
  if (!ctx) return null;
  var building = btTzOwnedBuilding(pathBuilding, ctx);
  if (!building) {
    var key = btNormalize(pathBuilding);
    var pathUnits = {};
    pathUnits[key] = { name: pathBuilding, units: {} };
    unitPaths.forEach(function (path) { pathUnits[key].units[path] = 1; });
    var found = btTzFindBuildings(pathUnits, contexts)[key];
    if (!found || String(found.projId) !== String(projId)) return null;
    building = { id: found.id, name: found.name };
  }
  var idOfName = {};
  building.holds = function (row) {
    var name = row.building || '';
    if (idOfName[name] === undefined) idOfName[name] = btMatchBuildingName(name, ctx.buildings);
    return idOfName[name] === building.id;
  };
  return building;
}

/**
 * THE ONE ROUTING RULE for trend units (the loader and the Import Trend Data window of the Trend Graphs page both call it):
 * a unit belongs to the project whose Equipment Matrix holds it, in the building its WebCTRL path names ("Site / Building / ...").
 * The user never picks a project. units: [{ unitPath, series }]. contexts: btTzContexts(). The identity rule is btDeriveTrendIdentity.
 * A unit never goes to a building its path does not name: the path building is the building of a project by name (btMatchBuildingName),
 * by a building alias saved once (btTzSaveBuildingAlias) or by its units (btTzFindBuildings), and the matrix row must be in that building.
 *  - One project matches: the unit is stored there, in that building. Several projects match: "Matches projects A and B: not loaded". No guess.
 *  - The path building is a building of no project: "Building 'X' is not a building of any project: choose it" (entry.pathBuilding set).
 *  - The path building is a building of a project, but its matrix has no row for the unit in it: "No Equipment Matrix row for <unit> in <building> (<project>): not loaded".
 *  - A path with no building part (fewer than 3 parts): the tag-only rule, only when exactly one matrix row fits; else BT_TZ_NO_MATCH.
 * Nothing is dropped silently and no building is created: every unit not stored is listed with its reason.
 * One program = one unit: "<x> | FU-4" and "<x> | FU-4 / Setpoint" (a sub-folder of the same program) are ONE unit (btTzJoinSubFolders), inside one project.
 * Returns { projects: [{ projId, projName, matched: [{ unitPath, series, bldgId, bldgName, tag }] }], unmatched: [{ unitPath, reason, pathBuilding? }] }.
 */
function btTzPlanUnits(units, contexts) {
  var byProject = {};
  var order = [];
  var unmatched = [];
  (units || []).forEach(function (unit) {
    var parts = btSplitTrendPath(unit.unitPath);
    var pathBuilding = btPathBuildingName(parts);
    var hits = [];
    var noBuilding = [];
    var noRow = [];
    var ambiguous = false;
    contexts.forEach(function (ctx) {
      var own = pathBuilding ? btTzOwnedBuilding(pathBuilding, ctx) : null;
      if (pathBuilding && !own) return;
      // No project buildings are passed: the identity then keeps the matrix row's own building name (it would fall back to the project's only building).
      var identityCtx = { buildings: [], matrixRows: ctx.matrixRows };
      if (own) {
        identityCtx.inBuildingNames = [pathBuilding, own.name];
        // the row's building is the path's building when the project's building list resolves it to the SAME building (exact name first: "A" is not "A2")
        identityCtx.rowInBuilding = function (rowBuilding) {
          return btMatchBuildingName(rowBuilding, ctx.buildings) === own.id;
        };
      }
      var id = btDeriveTrendIdentity({ meta: { path: unit.unitPath }, columns: [] }, '', identityCtx);
      if (id.ambiguous) ambiguous = true;
      if (id.equipSource !== 'matrix') {
        if (own) noRow.push(own.name + ' (' + ctx.projName + ')');
        return;
      }
      // The matrix row's own building must be a building of the project (btMatchBuildingName, the same match the import window uses).
      var bldgId = own ? own.id : id.buildingSource === 'matrix' ? btMatchBuildingName(id.buildingName, ctx.buildings) : null;
      if (bldgId) hits.push({ ctx: ctx, id: id, bldgId: bldgId });
      else noBuilding.push(ctx.projName);
    });
    var pool = !pathBuilding && ambiguous ? [] : hits; // a tag-only match needs exactly ONE fitting row in the whole scope
    if (pool.length === 1) {
      var hit = pool[0];
      var key = String(hit.ctx.projId);
      if (!byProject[key]) {
        byProject[key] = { projId: hit.ctx.projId, projName: hit.ctx.projName, list: [] };
        order.push(key);
      }
      byProject[key].list.push({ unitPath: unit.unitPath, series: unit.series, bldgId: hit.bldgId, bldgName: hit.id.buildingName, tag: hit.id.equipName });
    } else if (pool.length > 1) {
      unmatched.push({
        unitPath: unit.unitPath,
        reason:
          'Matches projects ' +
          btTzNameList(
            pool.map(function (h) {
              return h.ctx.projName;
            }),
          ) +
          ': not loaded',
      });
    } else if (pathBuilding && noRow.length) {
      unmatched.push({
        unitPath: unit.unitPath,
        reason: 'No Equipment Matrix row for ' + btPathEquipPart(parts) + ' in ' + btTzNameList(noRow) + ': not loaded',
      });
    } else if (pathBuilding) {
      unmatched.push({
        unitPath: unit.unitPath,
        reason: "Building '" + pathBuilding + "' is not a building of any project: choose it",
        pathBuilding: pathBuilding,
      });
    } else if (noBuilding.length) {
      unmatched.push({
        unitPath: unit.unitPath,
        reason: 'The Equipment Matrix building is not a building of project ' + btTzNameList(noBuilding) + ': not loaded',
      });
    } else if (ambiguous) {
      unmatched.push({ unitPath: unit.unitPath, reason: 'The path names no building and the name is in more than one building: not loaded' });
    } else {
      unmatched.push({ unitPath: unit.unitPath, reason: BT_TZ_NO_MATCH });
    }
  });
  return {
    projects: order.map(function (key) {
      return { projId: byProject[key].projId, projName: byProject[key].projName, matched: btTzJoinSubFolders(byProject[key].list) };
    }),
    unmatched: unmatched,
  };
}

/** One unit per building and tag: the shortest path is the unit, the longer paths are its sub-folders (see btTzPlanUnits). */
function btTzJoinSubFolders(matched) {
  var groups = {};
  var order = [];
  matched.forEach(function (spec) {
    var key = spec.bldgId + '|' + spec.tag;
    if (!groups[key]) {
      groups[key] = [];
      order.push(key);
    }
    groups[key].push(spec);
  });
  return order.map(function (key) {
    var specs = groups[key].slice().sort(function (a, b) {
      return a.unitPath.length - b.unitPath.length;
    });
    var main = specs[0];
    var series = main.series.slice();
    var taken = {};
    series.forEach(function (p) {
      taken[p.name] = true;
    });
    specs.slice(1).forEach(function (sub) {
      var folder = sub.unitPath.indexOf(main.unitPath + ' / ') === 0 ? sub.unitPath.slice(main.unitPath.length + 3) : sub.unitPath.split(' / ').pop();
      sub.series.forEach(function (p) {
        var name = taken[p.name] ? folder + ' / ' + p.name : p.name;
        taken[name] = true;
        series.push({ name: name, header: name, t: p.t, y: p.y, bad: p.bad });
      });
    });
    return { unitPath: main.unitPath, series: series, bldgId: main.bldgId, bldgName: main.bldgName, tag: main.tag };
  });
}

/**
 * Store a plan (btTzPlanUnits): each project gets ITS units with ONE btImportTrendZipUnits call = ONE en_bas_<projId> write per project.
 * Projects go one after the other. Resolves { units, points, samples, badCells, syncedBytes, loaded: [{ unitPath, projId, projName }], storedKeys: [{ projId, bldgId, tag }] }.
 * fromLoader: true for the zip loader. Any other store (the import window) takes its units out of the ledger's loader list (btTzForgetStored),
 * so "Reload all zips" never deletes data a person imported.
 */
function btTzStorePlan(plan, onProgress, fromLoader) {
  var total = { units: 0, points: 0, samples: 0, badCells: 0, syncedBytes: 0, notShared: 0, last: 0, loaded: [], storedKeys: [] };
  var chain = Promise.resolve();
  plan.projects.forEach(function (proj, pi) {
    chain = chain.then(function () {
      return new Promise(function (resolve, reject) {
        btImportTrendZipUnits(proj.matched, proj.projId, {
          fromLoader: !!fromLoader,
          deferShare: !!fromLoader, // the loader uploads at the end of the run (btTzShareStep), not after every zip
          onProgress: function (pct, msg) {
            if (onProgress) onProgress(Math.round((pi * 100 + pct) / plan.projects.length), proj.projName + ': ' + msg);
          },
          onComplete: function (res) {
            total.units += res.units;
            total.points += res.points;
            total.samples += res.samples;
            total.badCells += res.badCells;
            total.notShared += res.notShared.length;
            if (res.last > total.last) total.last = res.last; // the newest sample time
            total.syncedBytes += JSON.stringify(btGetData(proj.projId)).length; // the size of the key that syncs (en_bas_<projId>)
            proj.matched.forEach(function (m) {
              total.loaded.push({ unitPath: m.unitPath, projId: proj.projId, projName: proj.projName });
              total.storedKeys.push({ projId: proj.projId, bldgId: m.bldgId, tag: m.tag });
            });
            resolve();
          },
          onError: function (msg) {
            reject(new Error(proj.projName + ': ' + msg));
          },
        });
      });
    });
  });
  return chain.then(function () {
    return total;
  });
}

/** A short text of a text (a signature, not a secret): the same text gives the same value. */
function btTzHash(text) {
  var hash = 5381;
  for (var i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

/**
 * What decides where a unit goes: the building aliases, the buildings, the buildings found by their units and the Equipment Matrix rows of every project. A zip with units that were not
 * stored is read again when this signature changes (the cause is gone). '' while the matrices are loading: no zip is judged then.
 */
function btTzContextKey() {
  var text = '';
  try {
    btTzContexts().forEach(function (ctx) {
      text +=
        ctx.projId + '|' + JSON.stringify(ctx.aliases || {}) + '|' +
        ctx.buildings.map(function (b) { return b.id + ':' + b.name; }).join(',') + '|' +
        ctx.matrixRows.map(function (r) { return [r.equipName, r.building, r.bacnetLocation].join('~'); }).join(';') + '\n';
    });
    text += Object.keys(_btTzFound).sort().map(function (key) { return key + '=' + _btTzFound[key].id; }).join(',');
  } catch (e) {
    return '';
  }
  return btTzHash(text);
}

/**
 * What the run does with each zip of the folder (one ledger row per zip, the same for every user of the zip):
 *  - samples: the zip is new or changed, or no run stored its samples yet (a row made only by a consumer);
 *  - retry: the samples were stored but some units were not (row.unmatched) and the signature of the matrices and aliases changed since;
 *  - consumers: the consumers (the VAV Check) that want this zip (consumer.wants(file, row)).
 * Returns [{ file, samples, retry, consumers }] for the zips with something to do.
 */
function btTzPendingZips(files, ledger, consumers, contextKey) {
  var todo = [];
  (files || []).forEach(function (file) {
    var found = ledger.zips[file.name];
    var row = found && found.size === file.size && found.mtime === file.mtime ? found : null;
    var samples = !row || !row.loadedAt;
    var retry = !!row && !!row.loadedAt && !!(row.unmatched && row.unmatched.length) && !!contextKey && row.contextKey !== contextKey;
    var wanting = consumers.filter(function (consumer) {
      return consumer.wants(file, row);
    });
    if (samples || retry || wanting.length) todo.push({ file: file, samples: samples || retry, retry: retry, consumers: wanting });
  });
  return todo.sort(function (first, second) {
    return second.file.mtime - first.file.mtime; // the newest zip first: a long run shows the data that the user just exported at once
  });
}

/** The result row of a zip that cannot be used (no trend zip, no sample in it, or it could not be read): it is noted and the run goes on with the next zip. */
function btTzNotUsableResult(name, err) {
  var why = err && err.notRead ? err.message : err && err.notUsable ? 'Not a trend zip: ' + err.message : 'Could not be read: ' + ((err && err.message) || String(err));
  return {
    name: name, units: 0, points: 0, samples: 0, badCells: 0, notShared: 0, unmatched: [], loaded: [], storedKeys: [], overCap: false, syncedBytes: 0, last: 0,
    notRead: (err && err.notRead) || [],
    notUsable: why,
  };
}

/** The union of two lists of stored units ({ projId, bldgId, tag }). */
function btTzUnionStored(first, second) {
  var seen = {};
  return (first || []).concat(second || []).filter(function (k) {
    var key = btGraphKey(k.projId, k.bldgId, k.tag);
    if (seen[key]) return false;
    seen[key] = true;
    return true;
  });
}

/**
 * The load of the new zips of the folder: ONE read of each zip feeds every user of it.
 * opts: { reader: { list(), file(name) }, consumers: [consumer], gapMs, sleep(ms), waitIdle(), onEvent(e) }.
 * A consumer (the VAV Check registers one, btFolderRegister) is { id, begin(files, ledger), wants(file, row), use(file, read), fail(file, why),
 * flush() -> { zipName: ledger part }, end(summary) }. It gets the parsed zip at once and saves its own results (flush) without waiting for the pace.
 * Two lanes: the READ lane reads and parses each zip once (disk, parse, consumers), at once, one zip in memory plus the queue; the STORE lane stores the
 * samples of the zips one after the other (btTzStorePlan, local) with the pace of the shared database: after each zip the ledger row is written, then
 * waitIdle (no pending write), then the upload batch when due (btTzShareStep: the units this run stored, at most every BT_TZ_SHARE_BATCH_MS), then the gap.
 * The upload steps: at the START (units that wait from an earlier run: a closed page), a batch between two zips, and at the END (every unit that waits).
 * opts.shareBatchMs and opts.now (a test sets them).
 * A zip that cannot be read, a unit that cannot be stored and a consumer error are noted (the ledger row, the events) and the other zips go on.
 * Resolves { loaded: [result], failed: [{ zip, reason }], stopped: 'done' | 'error', error: { zip, message }, newest, shared }.
 */
function btTzRun(opts) {
  var sleep =
    opts.sleep ||
    function (ms) {
      return new Promise(function (resolve) {
        setTimeout(resolve, ms);
      });
    };
  var waitIdle =
    opts.waitIdle ||
    function () {
      return btTzWaitNoPendingWrites(sleep);
    };
  var gapMs = opts.gapMs === undefined ? BT_TZ_DEFAULT_GAP_S * 1000 : opts.gapMs;
  var shareBatchMs = opts.shareBatchMs === undefined ? BT_TZ_SHARE_BATCH_MS : opts.shareBatchMs;
  var now = opts.now || Date.now;
  var emit = opts.onEvent || function () {};
  var consumers = opts.consumers || [];
  var summary = { loaded: [], failed: [], stopped: 'done', error: null, newest: 0, shared: null, files: [], total: 0, consumerOnly: 0 };
  var current = '';
  var ledger = null;
  var byName = {};
  var handled = 0;
  var todo = [];
  var sampleJobsLeft = 0;
  var contextKey = '';
  var queue = [];
  var gates = { store: null, read: null };
  var readDone = false;
  var storeDead = false;
  var saving = Promise.resolve();
  var dirty = false;
  var shareKeys = {}; // the units this run stored that wait for an upload: { btGraphKey: true } (a batch reads only these records)
  var lastShareAt = 0;
  var startShare = null; // the result of the upload step at the start (the full check of every unit)
  var storedAny = false;

  function wait(name) {
    return new Promise(function (resolve) {
      gates[name] = resolve;
    });
  }
  function open(name) {
    var resolve = gates[name];
    gates[name] = null;
    if (resolve) resolve();
  }
  function saveLedger() {
    dirty = false;
    saving = saving.then(function () {
      return btGraphPut(BT_TZ_LEDGER_KEY, ledger);
    });
    return saving;
  }
  function rowOf(file) {
    var row = ledger.zips[file.name];
    if (!row || row.size !== file.size || row.mtime !== file.mtime) row = ledger.zips[file.name] = { size: file.size, mtime: file.mtime };
    return row;
  }
  function fail(file, reason) {
    summary.failed.push({ zip: file.name, reason: reason });
    emit({ type: 'zip-failed', name: file.name, reason: reason });
  }
  function flushConsumers() {
    return consumers.reduce(function (chain, consumer) {
      return chain
        .then(function () {
          return consumer.flush();
        })
        .then(function (parts) {
          Object.keys(parts || {}).forEach(function (name) {
            if (!byName[name]) return;
            rowOf(byName[name])[consumer.id] = parts[name];
            dirty = true;
          });
        });
    }, Promise.resolve()).then(function () {
      return dirty ? saveLedger() : null;
    });
  }

  /** Reads one zip: the consumers get it; the plan of its samples (or the failure) is returned. */
  function readOne(item) {
    var file = item.file;
    return opts.reader
      .file(file.name)
      .then(
        function (buffer) {
          return btReadTrendZip(buffer).then(function (read) {
            if (!read.units) throw btZipNotUsable('The zip holds no one-point trend files (only a combined file), so no unit can be named.');
            return read;
          });
        },
        function (e) {
          var failure = new Error((e && e.message) || String(e));
          failure.fromReader = true;
          throw failure;
        },
      )
      .then(
        function (read) {
          return item.consumers
            .reduce(function (chain, consumer) {
              return chain.then(function () {
                return Promise.resolve().then(function () {
                  return consumer.use(file, read);
                }).catch(function (e) {
                  fail(file, consumer.id + ': ' + ((e && e.message) || String(e)));
                });
              });
            }, Promise.resolve())
            .then(function () {
              if (!item.samples) return null;
              btTzLearnUnits(read.units);
              var plan = btTzPlanUnits(read.units, btTzContexts());
              if (item.retry) {
                var done = {};
                ((ledger.zips[file.name] || {}).stored || []).forEach(function (k) {
                  done[btGraphKey(k.projId, k.bldgId, k.tag)] = true;
                });
                plan.projects.forEach(function (proj) {
                  proj.matched = proj.matched.filter(function (m) {
                    return !done[btGraphKey(proj.projId, m.bldgId, m.tag)];
                  });
                });
                plan.projects = plan.projects.filter(function (proj) {
                  return proj.matched.length;
                });
              }
              return { file: file, plan: plan, notRead: read.notRead || [], overCap: !!read.overCap, retry: item.retry };
            });
        },
        function (e) {
          if (e && e.fromReader) throw e; // not read: no ledger row, the zip is tried again at the next check
          return Promise.all(
            item.consumers.map(function (consumer) {
              return consumer.fail(file, (e && e.message) || String(e), e);
            }),
          ).then(function () {
            return { file: file, unusable: btTzNotUsableResult(file.name, e) };
          });
        },
      );
  }

  function readLane() {
    var index = 0;
    function next() {
      if (index >= todo.length || storeDead) return flushConsumers();
      if (queue.length >= BT_TZ_QUEUE_MAX) {
        return flushConsumers()
          .then(function () {
            // looked at again after the save: the store lane may have emptied the queue (or stopped) meanwhile, and its wake-up is gone then
            return queue.length >= BT_TZ_QUEUE_MAX && !storeDead ? wait('read') : null;
          })
          .then(next);
      }
      var item = todo[index++];
      current = item.file.name;
      emit({ type: 'zip-read', name: item.file.name, number: index, total: todo.length, samples: item.samples });
      return readOne(item)
        .then(
          function (job) {
            if (!job) {
              handled++; // only a consumer wanted this zip
              summary.consumerOnly++;
              emit({ type: 'zip-handled', name: item.file.name, number: handled, total: todo.length });
              return;
            }
            queue.push(job);
            open('store');
          },
          function (e) {
            if (item.samples) sampleJobsLeft--;
            fail(item.file, e && e.fromReader ? 'The folder reader could not give the file (' + e.message + ').' : (e && e.message) || String(e));
            handled++;
          },
        )
        .then(next);
    }
    return next();
  }

  function storeJob(job) {
    var file = job.file;
    var stored = job.unusable
      ? Promise.resolve(job.unusable)
      : btTzStorePlan(job.plan, null, true).then(function (total) {
          return {
            name: file.name,
            units: total.units,
            points: total.points,
            samples: total.samples,
            badCells: total.badCells,
            notShared: total.notShared,
            unmatched: job.plan.unmatched,
            loaded: total.loaded,
            storedKeys: total.storedKeys,
            overCap: job.overCap,
            syncedBytes: total.syncedBytes,
            last: total.last,
            notRead: job.notRead,
          };
        });
    return stored.then(
      function (result) {
        var row = rowOf(file);
        var before = job.retry ? row : {};
        row.loadedAt = new Date().toISOString();
        row.units = (before.units || 0) + result.units;
        row.unmatched = result.unmatched;
        row.stored = btTzUnionStored(before.stored, result.storedKeys); // "Reload all zips" removes exactly these (btTzPurgeLoaderData)
        row.syncedBytes = result.syncedBytes;
        row.contextKey = contextKey;
        if (result.notUsable) row.notUsable = result.notUsable;
        else delete row.notUsable;
        return saveLedger().then(function () {
          return result;
        });
      },
      function (e) {
        // the samples could not be stored: no ledger row, the zip is tried again at the next check
        var result = btTzNotUsableResult(file.name, e);
        result.failedStore = true;
        return result;
      },
    );
  }

  /** The batch: upload the units this run stored, when BT_TZ_SHARE_BATCH_MS passed since the last step. A failed unit stays in the set (the next batch tries again). */
  function shareBatch() {
    var keys = Object.keys(shareKeys);
    if (!keys.length || now() - lastShareAt < shareBatchMs) return Promise.resolve();
    return btTzShareStep(waitIdle, emit, shareKeys).then(function (result) {
      lastShareAt = now();
      result.sharedKeys.forEach(function (key) {
        delete shareKeys[key];
      });
      emit({ type: 'share-waiting', count: Object.keys(shareKeys).length });
    });
  }

  function storeLane() {
    function next() {
      if (!queue.length) {
        if (readDone) return Promise.resolve();
        return wait('store').then(next);
      }
      var job = queue.shift();
      open('read');
      emit({ type: 'zip-start', name: job.file.name, number: handled + 1, total: todo.length });
      var storedUnits = 0;
      return storeJob(job)
        .then(function (result) {
          storedUnits = result.units;
          if (btShareAvailable()) {
            (result.storedKeys || []).forEach(function (stored) {
              shareKeys[btGraphKey(stored.projId, stored.bldgId, stored.tag)] = true;
              storedAny = true;
            });
            emit({ type: 'share-waiting', count: Object.keys(shareKeys).length });
          }
          sampleJobsLeft--;
          handled++;
          if (result.failedStore) fail(job.file, result.notUsable);
          else {
            summary.loaded.push(result);
            if (result.last > summary.newest) summary.newest = result.last;
          }
          emit({ type: 'zip-done', result: result, number: handled, total: todo.length });
          emit({ type: 'waiting-writes' });
          return waitIdle();
        })
        .then(shareBatch)
        .then(function () {
          if (sampleJobsLeft <= 0 || !storedUnits) return next(); // no pause after a zip that stored nothing: no write was made
          emit({ type: 'waiting-gap', ms: gapMs });
          return sleep(gapMs).then(next);
        });
    }
    // the start: units that wait from an earlier run (a page closed in the middle of it) are uploaded before the first new zip is stored
    return btTzShareStep(waitIdle, emit).then(function (result) {
      startShare = result;
      lastShareAt = now();
      return next();
    });
  }

  return Promise.all([opts.reader.list(), btTzLedgerGet()])
    .then(function (pair) {
      var files = pair[0].files || [];
      ledger = pair[1];
      _btTzPathUnits = ledger.pathUnits = ledger.pathUnits || {};
      Object.keys(ledger.zips).forEach(function (name) {
        btTzLearnUnits(ledger.zips[name].unmatched);
      });
      summary.files = files;
      files.forEach(function (file) {
        byName[file.name] = file;
      });
      return Promise.all(
        consumers.map(function (consumer) {
          return consumer.begin(files, ledger);
        }),
      ).then(function (changes) {
        if (changes.some(Boolean)) return saveLedger(); // a consumer took over rows of an older ledger
      }).then(function () {
        contextKey = btTzContextKey();
        todo = btTzPendingZips(files, ledger, consumers, contextKey);
        sampleJobsLeft = todo.filter(function (item) {
          return item.samples;
        }).length;
        summary.total = todo.length;
        emit({ type: 'list', total: todo.length, files: files.length, samples: sampleJobsLeft });
        return Promise.all([
          readLane().then(
            function () {
              readDone = true;
              open('store');
            },
            function (e) {
              readDone = true;
              open('store');
              throw e;
            },
          ),
          storeLane().then(null, function (e) {
            storeDead = true;
            open('read');
            throw e;
          }),
        ]);
      });
    })
    .then(
      function () {
        return summary;
      },
      function (e) {
        summary.stopped = 'error';
        summary.error = { zip: current, message: e && e.message ? e.message : String(e) };
        emit({ type: 'error', zip: current, message: summary.error.message });
        return summary;
      },
    )
    .then(function () {
      // the end: every unit that waits. When the start step ran and this run stored nothing, that step was the full check already.
      var end = startShare && !storedAny ? Promise.resolve(startShare) : btTzShareStep(waitIdle, emit);
      return end.then(function (shared) {
        emit({ type: 'share-waiting', count: 0 });
        summary.shared = shared;
        return Promise.all(
          consumers.map(function (consumer) {
            return consumer.end ? consumer.end(summary) : null;
          }),
        ).then(function () {
          return summary;
        });
      });
    });
}

/* ---- page: the button, the run list ---- */

var _btTz = { line: '', base: '', detail: '', rows: [], open: false, progress: '', choose: [], problems: [], transient: [], shareText: '', shareWaiting: 0, wired: false };
var BT_TZ_ROWS_SHOWN = 60; // the run list shows the newest rows (the problem list above it holds every open item)
var _btTzChoice = { loader: [], window: [] }; // the path buildings of the choice lists on screen (btTzChoiceHtml), by index

/** The path buildings of unmatched entries that name no building of any project, each ONCE (first spelling). */
function btTzChoiceNames(unmatched) {
  var seen = {};
  var names = [];
  (unmatched || []).forEach(function (u) {
    var key = u.pathBuilding ? btNormalize(u.pathBuilding) : '';
    if (key && !seen[key]) {
      seen[key] = true;
      names.push(u.pathBuilding);
    }
  });
  return names;
}

/** The choose-a-building list: one line per path building with a select of every project's buildings (grouped by project) and a Save button. */
function btTzChoiceHtml(pathBuildings, where) {
  _btTzChoice[where] = pathBuildings.slice();
  if (!pathBuildings.length) return '';
  var contexts;
  try {
    contexts = btTzContexts();
  } catch (e) {
    return '';
  }
  var options =
    '<option value="">Choose a building</option>' +
    contexts
      .map(function (ctx) {
        return (
          '<optgroup label="' + _escHtml(ctx.projName) + '">' +
          ctx.buildings
            .filter(function (b) {
              return b.id !== '_manual';
            })
            .map(function (b) {
              return '<option value="' + _escHtml(encodeURIComponent(String(ctx.projId)) + '|' + encodeURIComponent(String(b.id))) + '">' + _escHtml(b.name) + '</option>';
            })
            .join('') +
          '</optgroup>'
        );
      })
      .join('');
  return pathBuildings
    .map(function (name, i) {
      return (
        '<div class="tz-choice" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px;font-size:12px;color:var(--text);">' +
        '<span class="tz-flag" style="color:var(--amber);font-weight:600;">' + _escHtml("Building '" + name + "' is not a building of any project: choose it") + '</span>' +
        '<select id="tz-choice-' + where + '-' + i + '" style="background:var(--s3);border:1px solid var(--border);border-radius:6px;color:var(--text);padding:5px 6px;font-size:12px;">' + options + '</select>' +
        '<button class="tg-btn" type="button" id="tz-choice-save-' + where + '-' + i + '" onclick="btTzChoiceSave(' + i + ",'" + where + "')\">Save</button></div>"
      );
    })
    .join('');
}

/**
 * Save the building alias: the WebCTRL path building is the chosen building of the chosen project (once). The zips that listed it load again on
 * "Load new zips" (their ledger rows are cleared, no other row). No building is created.
 */
function btTzSaveBuildingAlias(pathBuilding, projId, buildingId) {
  var key = btNormalize(pathBuilding);
  var ctx = btTzProjectContext(projId);
  if (!ctx || !ctx.buildings.some(function (b) {
    return b.id === buildingId;
  })) {
    throw new Error('That is not a building of the project.');
  }
  sget('en_projects', []).forEach(function (proj) {
    if (String(proj.id) === String(projId)) return;
    var other = btGetData(proj.id);
    if (other.buildingAliases && other.buildingAliases[key] !== undefined) {
      delete other.buildingAliases[key]; // one building per path name
      btSaveData(proj.id, other);
    }
  });
  var data = btGetData(projId);
  data.buildingAliases = data.buildingAliases || {};
  data.buildingAliases[key] = buildingId;
  btSaveData(projId, data);
}

/** The Save button of a choose-a-building line (where: 'loader' or 'window'). */
function btTzChoiceSave(index, where) {
  var name = _btTzChoice[where][index];
  var select = document.getElementById('tz-choice-' + where + '-' + index);
  if (!name || !select || !select.value) {
    showToast('Choose a building first.', 'error');
    return Promise.resolve();
  }
  var pair = select.value.split('|').map(decodeURIComponent);
  try {
    btTzSaveBuildingAlias(name, pair[0], pair[1]);
  } catch (e) {
    showToast(e.message, 'error');
    return Promise.resolve();
  }
  _btTz.line = "Saved: '" + name + "' is now that building. Its zips load again now.";
  _btTz.base = '';
  if (where === 'window' && _btRoute && _btRoute.parsed) {
    btImportRouteSetup(_btRoute.parsed, _btRoute.zipResult);
    btCheckImportReady();
  }
  btTzRenderLoader();
  return btFolderAutoLoad();
}

function btTzGapSeconds() {
  var n = NaN;
  try {
    n = parseInt(localStorage.getItem('ch_trendzip_gap_s'), 10);
  } catch (e) {
    /* default */
  }
  return isNaN(n) || n < 0 ? BT_TZ_DEFAULT_GAP_S : n;
}

function btTzMakeReader(baseUrl) {
  function check(response) {
    if (!response.ok) throw new Error('The reader answered ' + response.status + '.');
    return response;
  }
  return {
    list: function () {
      return fetch(baseUrl + '/trend-zips/list')
        .then(check)
        .then(function (r) {
          return r.json();
        });
    },
    file: function (name) {
      return fetch(baseUrl + '/trend-zips/file?name=' + encodeURIComponent(name))
        .then(check)
        .then(function (r) {
          return r.arrayBuffer();
        });
    },
    // The WebCTRL point list reports of the same folder (the VAV Check page): [{ name, size, mtime }] and the bytes of one file.
    pointLists: function () {
      return fetch(baseUrl + '/point-lists/list')
        .then(check)
        .then(function (r) {
          return r.json();
        });
    },
    pointListFile: function (name) {
      return fetch(baseUrl + '/point-lists/file?name=' + encodeURIComponent(name))
        .then(check)
        .then(function (r) {
          return r.arrayBuffer();
        });
    },
  };
}

/** Put the loader box above the graph on the Trend Graphs page, and its button beside "Import Trend Data". Only on localhost; on any other host both are removed. */
function btTzMountLoader() {
  var host = document.getElementById('trendgraphs-host');
  if (!host || !host.parentNode) return;
  var box = document.getElementById('tz-loader');
  var buttonPlace = document.getElementById('tz-button'); // in the top row of the page (app/trend-checks-page.js)
  if (buttonPlace) buttonPlace.innerHTML = btTzLoaderAvailable() ? '<button class="tg-btn" id="tz-open" type="button" onclick="btTzTogglePanel()">Trend zip folder</button>' : '';
  if (!btTzLoaderAvailable()) {
    if (box) box.parentNode.removeChild(box);
    return;
  }
  if (!box) {
    box = document.createElement('div');
    box.id = 'tz-loader';
    host.parentNode.insertBefore(box, host);
  }
  btTzWireTriggers();
  btTzRenderLoader();
}

/** The Trend Graphs page is on screen: the loader looks at the folder when the window gets the focus again or the shared data arrives (once). */
function btTzWireTriggers() {
  if (_btTz.wired || typeof window.addEventListener !== 'function') return;
  _btTz.wired = true;
  function pageVisible() {
    var host = document.getElementById('trendgraphs-host');
    return !!host && host.getClientRects().length > 0;
  }
  window.addEventListener('focus', function () {
    if (pageVisible()) btFolderAutoLoad();
  });
  window.addEventListener('dbFullPull', function () {
    if (pageVisible()) btFolderAutoLoad();
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && pageVisible()) btFolderAutoLoad();
  });
}

function btTzTogglePanel() {
  _btTz.open = !_btTz.open;
  btTzRenderLoader();
  if (_btTz.open) btTzRefreshProgress();
}

/**
 * The always-shown progress line (Matt 2026-12-18: "I can't tell if it imported all of the files"): the zips of the folder against the ledger,
 * with the same rule the run uses (btTzPendingZips), and the units of loaded zips that were not stored.
 */
function btTzProgressText(files, ledger, contextKey) {
  var pending = btTzPendingZips(files, ledger, [], contextKey).length;
  var loaded = files.length - pending;
  var notStored = 0;
  files.forEach(function (f) {
    var row = ledger.zips[f.name];
    if (row && row.size === f.size && row.mtime === f.mtime) notStored += (row.unmatched || []).length;
  });
  return (
    'Folder: ' + btTzCount(files.length, 'zip') + '. Loaded: ' + loaded.toLocaleString() + '. Not loaded yet: ' + pending.toLocaleString() + '.' +
    (notStored ? ' Units not stored (see the reason in the list): ' + notStored.toLocaleString() + '.' : '') +
    (pending === 0 && files.length ? ' Every zip of the folder is loaded.' : '')
  );
}

function btTzRefreshProgress() {
  return Promise.all([btTzMakeReader(BT_TZ_READER_URL).list(), btTzLedgerGet()])
    .then(function (both) {
      btTzUpdateStatus(both[0].files || [], both[1]);
    })
    .catch(function (e) {
      _btTz.progress = 'The zip reader on this PC does not answer (' + (e && e.message ? e.message : String(e)) + ').';
    })
    .then(btTzRenderLoader);
}

function btTzSetGap(value) {
  var n = parseInt(value, 10);
  try {
    localStorage.setItem('ch_trendzip_gap_s', String(isNaN(n) || n < 0 ? BT_TZ_DEFAULT_GAP_S : n));
  } catch (e) {
    /* the default stays */
  }
}

function btTzCount(count, word) {
  return count.toLocaleString() + ' ' + word + (count === 1 ? '' : 's');
}

function btTzCountsText(result) {
  return (
    btTzCount(result.units, 'unit') + ', ' + btTzCount(result.points, 'point') + ', ' + btTzCount(result.samples, 'value') + ', ' +
    btTzCount(result.badCells, 'row') + ' with no number, ' + btTzCount(result.unmatched.length, 'unmatched path') + ', ' + (result.syncedBytes / 1024).toFixed(1) + ' KB synced' + (result.overCap ? ', over 50 MB: graph only' : '') + (result.notRead && result.notRead.length ? ', ' + btTzCount(result.notRead.length, 'point') + ' with no sample' : '') + (result.notShared ? ', ' + btTzCount(result.notShared, 'unit') + ' not shared' : '')
  );
}

/**
 * Reload all zips: first check that the reader answers, then remove the trend graph data the loader stored (the units its ledger rows list,
 * btTzPurgeLoaderData: data made by the older routing rule may sit in a wrong building), forget which zips were loaded, and load again from the first zip.
 * Data a person imported, and any other data, stays.
 */
/** Every unit of every project of this browser that has trend graph data, as ledger rows (for btTzPurgeLoaderData). */
function btTzAllGraphUnits() {
  var stored = [];
  sget('en_projects', []).forEach(function (proj) {
    var buildings = btGetData(proj.id).buildings || {};
    Object.keys(buildings).forEach(function (bldgId) {
      var equipment = buildings[bldgId].equipment || {};
      Object.keys(equipment).forEach(function (tag) {
        if (equipment[tag].graph) stored.push({ projId: proj.id, bldgId: bldgId, tag: tag });
      });
    });
  });
  return { v: 1, zips: { all: { stored: stored } } };
}

/**
 * Loads made before 2026-12-18 v484 did not record the units they stored (no 'stored' list), and they placed units by name alone (some in the wrong building).
 * Their units cannot be told apart from manual imports, so Matt chooses: remove ALL trend graph data of this browser before the reload (the zips load it again), or keep it.
 */
function btTzLegacyRows(ledger) {
  return Object.keys(ledger.zips).filter(function (name) {
    var row = ledger.zips[name];
    return !row.stored && (row.units || 0) > 0;
  }).length;
}

function btTzReload() {
  if (_btFolder.running) return Promise.resolve();
  return btTzMakeReader(BT_TZ_READER_URL)
    .list()
    .then(btTzLedgerGet)
    .then(function (ledger) {
      var legacy = btTzLegacyRows(ledger);
      if (!legacy) return btTzPurgeLoaderData(ledger);
      var all = btTzAllGraphUnits();
      var ok = window.confirm(
        legacy + ' zips were loaded before the loader recorded which units it stored, and some of their units may be in the wrong building. ' +
          'OK removes ALL trend graph data in this browser (' + all.zips.all.stored.length + ' units), then loads every zip again. ' +
          'A PulseForge file or a zip you imported by hand must then be imported again. Cancel removes nothing.',
      );
      if (!ok) throw new Error('Cancelled. Nothing was removed.');
      return btTzPurgeLoaderData(all);
    })
    .then(function (count) {
      _btTz.rows.unshift({ zip: '(reload)', unit: '', project: '', text: 'Removed ' + btTzCount(count, 'unit') + ' the zip loader stored; they load again with the current rule.', flag: false });
      return btTzLedgerGet().then(function (ledger) {
        return btGraphPut(BT_TZ_LEDGER_KEY, { v: 1, zips: {}, adopted: ledger.adopted, pathUnits: ledger.pathUnits });
      });
    })
    .then(
      function () {
        btFolderLoad({});
      },
      function (e) {
        var why = e && e.message ? e.message : String(e);
        _btTz.line = /^Cancelled/.test(why) ? why : 'Reload stopped: ' + why + ' (the zip reader on this PC must answer before anything is removed).';
        btTzRenderLoader();
      },
    );
}

function btTzRenderLoader() {
  var box = document.getElementById('tz-loader');
  if (!box) return;
  var css =
    '<style>#tz-loader{padding:4px 20px 0;display:flex;flex-direction:column;gap:6px;}' +
    '#tz-loader .tz-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--text);}' +
    '#tz-loader input[type=number]{width:64px;background:var(--s3);border:1px solid var(--border);border-radius:6px;color:var(--text);padding:5px 6px;font-size:12px;}' +
    '#tz-loader .tz-out{border:1px solid var(--border);border-radius:6px;overflow:hidden;}' +
    '#tz-loader table{width:100%;border-collapse:separate;border-spacing:0;font-size:12px;}' +
    '#tz-loader th{background:var(--s1);color:var(--text);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;padding:8px 10px;text-align:left;border-right:1px solid var(--border);border-bottom:1px solid var(--border2);}' +
    '#tz-loader td{padding:6px 10px;color:var(--text);border-right:1px solid var(--border);border-bottom:1px solid var(--border);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:520px;}' +
    '#tz-loader th:last-child,#tz-loader td:last-child{border-right:none;}#tz-loader tbody tr:last-child td{border-bottom:none;}' +
    '#tz-loader .tz-flag{color:var(--red);font-weight:600;}' +
    '#tz-loader .tz-line{font-size:12px;font-weight:600;color:var(--text);}' +
    '#tz-loader details{font-size:12px;color:var(--text);}#tz-loader summary{cursor:pointer;font-weight:600;}' +
    '#tz-loader ul{margin:4px 0 0;padding-left:18px;}#tz-loader li{margin-top:3px;}</style>';
  var old = document.getElementById('tz-problems');
  var wasOpen = !!(old && old.open);
  var busy = _btFolder.running ? ' disabled' : '';
  var groups = btTzProblemGroups(_btTz.problems.concat(_btTz.transient));
  var html = css;
  if (groups.length) {
    html +=
      '<details id="tz-problems"' + (wasOpen ? ' open' : '') + '><summary>' + btTzAttentionText(groups.length) + '</summary><ul>' +
      groups
        .map(function (group) {
          var what = _escHtml(group.reason + '. ' + group.action);
          if (group.where.length === 1) return '<li>' + _escHtml(group.where[0]) + ': ' + what + '</li>';
          return (
            '<li>' + what + '<details><summary>' + group.where.length + ' units or zips</summary><ul>' +
            group.where.map(function (one) { return '<li>' + _escHtml(one) + '</li>'; }).join('') +
            '</ul></details></li>'
          );
        })
        .join('') +
      '</ul>' + btTzChoiceHtml(_btTz.choose, 'loader') + '</details>';
  }
  html += '<div class="tz-bar"><span class="tz-line" id="tz-line" role="status">' + _escHtml(btFolderLineText()) + '</span></div>';
  if (_btTz.open) {
    html +=
      '<div class="tz-bar"><span>Each unit is stored in the project whose Equipment Matrix holds it. New zips load by themselves.</span>' +
      '<label>Pause between zips (seconds) <input type="number" id="tz-gap" min="0" value="' + btTzGapSeconds() + '" onchange="btTzSetGap(this.value)"' + busy + ' /></label>' +
      '<button class="tg-btn" id="tz-reload" type="button" onclick="btTzReload()"' + busy + '>Reload all zips</button>' +
      '</div>' +
      '<div class="tz-bar" id="tz-progress" style="font-weight:600;">' + _escHtml(_btTz.progress) + '</div>' + btTzFoundHtml();
    if (_btTz.rows.length) {
      html +=
        '<div class="tz-out"><table id="tz-table"><thead><tr><th>Zip</th><th>Unit path</th><th>Project</th><th>Result</th></tr></thead><tbody>' +
        _btTz.rows
          .slice(0, BT_TZ_ROWS_SHOWN)
          .map(function (r) {
            return '<tr><td>' + _escHtml(r.zip) + '</td><td>' + _escHtml(r.unit) + '</td><td>' + _escHtml(r.project) + '</td><td' + (r.flag ? ' class="tz-flag"' : '') + '>' + _escHtml(r.text) + '</td></tr>';
          })
          .join('') +
        '</tbody></table></div>';
    }
  }
  box.innerHTML = html;
}

/** The buildings the site found by their units, with the proof (in the folder panel): "'Annex North' is Northside Annex (Project A): 5 of 5 units." */
function btTzFoundHtml() {
  var keys = Object.keys(_btTzFound).sort();
  if (!keys.length) return '';
  return (
    '<details id="tz-found"><summary>' + btTzCount(keys.length, 'building') + ' found by the names of the units</summary><ul>' +
    keys
      .map(function (key) {
        var one = _btTzFound[key];
        return '<li>' + _escHtml("'" + one.pathBuilding + "' is " + one.name + ' (' + one.projName + '): ' + one.matched + ' of ' + btTzCount(one.total, 'unit') + '.') + '</li>';
      })
      .join('') +
    '</ul></details>'
  );
}

/** Only the line changes (a new number, a pause): the box is not drawn again, so the focus and the open lists stay. */
function btTzPaintLine() {
  var el = document.getElementById('tz-line');
  if (!el) return btTzRenderLoader();
  el.textContent = btFolderLineText();
}

function btTzLoadingText(number, total) {
  return 'Loading ' + Math.min(number, total) + ' of ' + total + ' new ' + (total === 1 ? 'zip' : 'zips');
}

function btTzOnEvent(e) {
  var paintOnly = true;
  if (e.type === 'list') {
    if (e.total) _btTz.base = btTzLoadingText(1, e.total) + '.';
    else _btTz.base = 'Looking at the folder...';
    _btTz.detail = '';
  } else if (e.type === 'zip-start') {
    _btTz.base = btTzLoadingText(e.number, e.total) + '.';
    _btTz.detail = '';
  } else if (e.type === 'zip-handled') {
    _btTz.base = btTzLoadingText(e.number + 1, e.total) + '.';
  } else if (e.type === 'zip-done') {
    // newest first: the newest zip is at the top, and its counts line comes before its units
    var r = e.result;
    var group = [{ zip: r.name, unit: '(whole zip)', project: '', text: btTzCountsText(r), flag: false }];
    r.loaded.forEach(function (u) {
      group.push({ zip: r.name, unit: u.unitPath, project: u.projName, text: 'Loaded', flag: false });
    });
    r.unmatched.forEach(function (u) {
      group.push({ zip: r.name, unit: u.unitPath, project: '', text: u.reason, flag: true });
    });
    if (r.notUsable) group.push({ zip: r.name, unit: '(whole zip)', project: '', text: 'Not read: ' + r.notUsable, flag: false });
    (r.notRead || []).forEach(function (n) {
      group.push({ zip: r.name, unit: n.path, project: '', text: 'No sample: ' + n.reason, flag: false }); // a point with no trend is no fault of the box
    });
    _btTz.rows = group.concat(_btTz.rows);
    _btTz.base = btTzLoadingText(e.number + 1, e.total) + '.';
    if (r.loaded.length) btGraphRefreshUnits(); // the tree and the point list get the new units; the graph stays
    paintOnly = false;
  } else if (e.type === 'zip-failed') {
    _btTz.rows.unshift({ zip: e.name, unit: '', project: '', text: 'Not loaded: ' + e.reason, flag: true });
    paintOnly = false;
  } else if (e.type === 'waiting-writes') _btTz.detail = 'Waiting for the saved data to sync.';
  else if (e.type === 'waiting-gap') _btTz.detail = 'Pause of ' + btTzSecondsText(e.ms) + ' before the next zip.';
  else if (e.type === 'share-waiting') _btTz.shareWaiting = e.count;
  else if (e.type === 'sharing') _btTz.detail = 'Sharing ' + e.total + (e.total === 1 ? ' unit' : ' units') + '.';
  else if (e.type === 'shared') {
    _btTz.shareText = e.shared + ' of ' + e.total + ' units shared' + (e.failed ? ', ' + e.failed + ' not shared' + (e.message ? ' (' + e.message + ')' : ' (the unit list shows the reason)') : '') + '.';
    _btTz.detail = '';
  } else if (e.type === 'error') {
    _btTz.rows.unshift({ zip: e.zip, unit: '', project: '', text: 'Error: ' + e.message, flag: true });
    paintOnly = false;
  }
  if (paintOnly) btTzPaintLine();
  else btTzRenderLoader();
  btFolderTell(e);
}

/** The one line of the run: what the loader does now, or the result of the last run. Both pages show it. */
function btFolderLineText() {
  return _btTz.base ? _btTz.base + (_btTz.detail ? ' ' + _btTz.detail : '') + (_btTz.shareWaiting ? ' ' + btTzShareWaitingText(_btTz.shareWaiting) : '') : _btTz.line;
}

/** A unit that waits for the next upload step of a live run is no fault: the line says it in plain words. */
function btTzShareWaitingText(count) {
  return count + (count === 1 ? ' unit uploads' : ' units upload') + ' in the next step.';
}
/* ---- the folder run of both pages (Trend Graphs and VAV Check): ONE run, one read of each zip, one ledger ---- */

var BT_TZ_QUEUE_MAX = 20; // zips read and parsed that wait for the paced store (one parsed zip in memory each)
var BT_FOLDER_CONSUMERS = []; // the pages that use the read of a zip besides the samples: the VAV Check registers one (btFolderRegister)
var _btFolder = { running: false, again: null, promise: null, listeners: [] };

/** A page that uses the read of a zip registers its consumer here (see btTzRun for the shape). One consumer per id. */
function btFolderRegister(consumer) {
  BT_FOLDER_CONSUMERS = BT_FOLDER_CONSUMERS.filter(function (one) {
    return one.id !== consumer.id;
  }).concat([consumer]);
}

/** A page that shows the progress asks to be told: listener({ type, ... }) gets every event of the run and { type: 'finished', summary }. */
function btFolderSubscribe(listener) {
  _btFolder.listeners.push(listener);
}

/** True on the local site only (localhost or 127.0.0.1, port 8888). A test page on another port never reads the folder by itself (a refused connection also logs an error). */
function btFolderAutoAllowed(hostname, port) {
  return btTzLoaderAvailable(hostname) && String(port) === '8888';
}

function btFolderTell(event) {
  _btFolder.listeners.forEach(function (listener) {
    try {
      listener(event);
    } catch (e) {
      /* a page that cannot show the event does not stop the load */
    }
  });
}

/** The shared data (the Equipment Matrix and the saved project data) is loaded: what is new in the folder is known. */
function btFolderDataReady() {
  var db = window.DB;
  return !db || !db.isReady || (db.isReady() && (!db.hasFullPull || db.hasFullPull()));
}

/** "Dec 22, 11:55 AM" (the local time of this computer). */
function btTzClock(ms) {
  return new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function btTzSecondsText(ms) {
  var seconds = Math.round(ms / 1000);
  return seconds + (seconds === 1 ? ' second' : ' seconds');
}

/** What to do about a unit that was not stored (the reason says why). */
function btTzActionFor(unit) {
  if (unit.pathBuilding) return 'Its units do not show which building it is. Choose it in the list below. The zip loads again at the next check.';
  if (/Matches projects/.test(unit.reason)) return 'Keep the unit in the Equipment Matrix of one project only. The zip loads again at the next check.';
  return 'Add the unit to the Equipment Matrix, or fix its building name. The zip loads again at the next check.';
}

/** The zips and units of the folder that need a person: [{ zip, unit, reason, action }]. From the ledger, so the list stays until the cause is gone. */
function btTzProblems(files, ledger) {
  var list = [];
  (files || []).forEach(function (file) {
    var row = ledger.zips[file.name];
    if (!row || row.size !== file.size || row.mtime !== file.mtime) return;
    if (row.notUsable) list.push({ zip: file.name, unit: '', reason: row.notUsable, action: 'Export the trend from WebCTRL again (one file for each point). The new file loads at the next check.' });
    var shown = [];
    (row.unmatched || [])
      .slice()
      .sort(function (a, b) {
        return a.unitPath.length - b.unitPath.length;
      })
      .forEach(function (unit) {
        // a sub folder of a unit that is listed is the same unit (see btTzJoinSubFolders): one line
        var sameUnit = shown.some(function (other) {
          return other.reason === unit.reason && unit.unitPath.indexOf(other.unitPath + ' / ') === 0;
        });
        if (sameUnit) return;
        shown.push(unit);
        list.push({ zip: file.name, unit: unit.unitPath, reason: unit.reason, action: btTzActionFor(unit) });
      });
  });
  return list;
}

/** The problems with the same reason and action are ONE item for the person (one unknown building holds back many zips): [{ reason, action, where: [text] }]. */
function btTzProblemGroups(problems) {
  var byCause = {};
  return problems.reduce(function (groups, one) {
    var cause = one.reason + '|' + one.action;
    if (!byCause[cause]) groups.push((byCause[cause] = { reason: one.reason, action: one.action, where: [] }));
    byCause[cause].where.push(one.zip + (one.unit ? ': ' + one.unit : ''));
    return groups;
  }, []);
}

function btTzAttentionText(count) {
  return count === 1 ? '1 item needs your attention' : count + ' items need your attention';
}

/** The line, the problem list and the choose-a-building list of the page, from the folder and the ledger. */
function btTzUpdateStatus(files, ledger) {
  _btTz.progress = btTzProgressText(files, ledger, btTzContextKey());
  _btTz.problems = btTzProblems(files, ledger);
  var listed = [];
  Object.keys(ledger.zips).forEach(function (name) {
    listed = listed.concat(ledger.zips[name].unmatched || []);
  });
  _btTz.choose = btTzChoiceNames(listed);
}

/**
 * One run for both pages. Single flight: a call during a run asks for one more run after it; the promise ends when the last run has ended.
 * options: { reader } (a test passes its own), { gapMs, sleep, waitIdle } (a test passes its own pace), { auto: true } (set by the triggers).
 */
function btFolderLoad(options) {
  options = options || {};
  if (_btFolder.running) {
    _btFolder.again = options;
    return _btFolder.promise;
  }
  _btFolder.running = true;
  _btFolder.promise = (function loop(next) {
    _btFolder.again = null;
    return btFolderRunOnce(next)
      .catch(function (e) {
        _btTz.line = 'Folder check stopped: ' + ((e && e.message) || String(e));
        btTzRenderLoader();
      })
      .then(function () {
        return _btFolder.again ? loop(_btFolder.again) : null;
      });
  })(options).then(function () {
    _btFolder.running = false;
    btTzRenderLoader();
  });
  return _btFolder.promise;
}

/** The automatic triggers (the page opens, the window gets the focus, the shared data arrives) run on the local site only. */
function btFolderAutoLoad() {
  if (!btFolderAutoAllowed(window.location.hostname, window.location.port)) return Promise.resolve();
  return btFolderLoad({ auto: true });
}

function btFolderRunOnce(options) {
  if (!btFolderDataReady()) {
    _btTz.line = 'The folder check starts when the shared data is loaded.';
    btTzRenderLoader();
    return Promise.resolve();
  }
  _btTz.base = 'Reading the list of zips...';
  _btTz.detail = '';
  _btTz.shareWaiting = 0;
  _btTz.transient = [];
  btTzRenderLoader();
  return btTzRun({
    reader: options.reader || btTzMakeReader(BT_TZ_READER_URL),
    consumers: BT_FOLDER_CONSUMERS,
    gapMs: options.gapMs === undefined ? btTzGapSeconds() * 1000 : options.gapMs,
    sleep: options.sleep,
    waitIdle: options.waitIdle,
    onEvent: btTzOnEvent,
  }).then(function (summary) {
    return btGraphRefreshUnits()
      .then(function () {
        return btTzFinish(summary);
      })
      .then(btTzLedgerGet)
      .then(function (ledger) {
        // a building that the units of this run proved: its zips that were read before the proof load now
        var key = btTzContextKey();
        var retry = !summary.error && btTzPendingZips(summary.files, ledger, [], key).some(function (item) { return item.retry; });
        if (retry) _btFolder.again = _btFolder.again || options;
      });
  });
}

/** The last line of a run, the problem list, and the end of the run for the pages that listen. */
function btTzFinish(summary) {
  var usable = summary.loaded.filter(function (result) {
    return result.units > 0; // a zip that stored a unit
  }).length;
  var parts = [];
  if (summary.error && !summary.error.zip) parts.push('The folder reader of this PC does not answer (' + summary.error.message + ').');
  else if (summary.error) parts.push('Stopped. ' + summary.error.zip + ': ' + summary.error.message);
  else if (!summary.total) parts.push('No new zips.');
  if (usable) parts.push(usable === 1 ? '1 new zip loaded.' : usable + ' new zips loaded.');
  else if (summary.loaded.length) parts.push(btTzCount(summary.loaded.length, 'new zip') + ' read. No samples were stored.');
  if (summary.newest) parts.push('Newest sample ' + btTzClock(summary.newest) + '.');
  if (summary.consumerOnly) parts.push(btTzCount(summary.consumerOnly, 'zip') + ' read again for the VAV Check results.');
  if (summary.shared && summary.shared.failed) parts.push(_btTz.shareText);
  _btTz.transient = summary.failed.map(function (one) {
    return { zip: one.zip, unit: '', reason: one.reason, action: 'The zip is tried again at the next check.' };
  });
  _btTz.base = '';
  _btTz.detail = '';
  _btTz.shareWaiting = 0;
  return btTzLoadStatus(summary).then(function () {
    _btTz.line = parts.join(' ');
    btTzRenderLoader();
    btFolderTell({ type: 'finished', summary: summary });
  });
}

/** The ledger and the list of the folder as the run left them: the problem list. */
function btTzLoadStatus(summary) {
  return btTzLedgerGet().then(function (ledger) {
    btTzUpdateStatus(summary.files || [], ledger);
  });
}

var _btGraphToken = null;

/** The Data line text (points, projects, dates) and the sentence for a flag-free state. Flags are grouped in btGraphSummaryGroups. */
function btGraphSummaryBase() {
  var ext = btGraphExtent(null);
  var projCount = {};
  var facilityCount = {}; // facility = building of a project (Matt 2026-12-18: show the number of facilities)
  _btG.points.forEach(function (p) {
    projCount[p.projId] = true;
    facilityCount[p.projId + '|' + p.bldgId] = true;
  });
  projCount = Object.keys(projCount).length;
  facilityCount = Object.keys(facilityCount).length;
  var txt =
    'Data: ' + _btG.points.length + ' points' +
    (_btG.scope.projId === null
      ? ' in ' + facilityCount + (facilityCount === 1 ? ' facility, ' : ' facilities, ') + projCount + (projCount === 1 ? ' project' : ' projects')
      : '') +
    ', ' + btGMdy(ext.first) + ' - ' + btGMdy(ext.last);
  if (Object.keys(_btG.remoteUnits).length && !_btG.points.some(function (p) { return !p.remote; })) txt += '. Select a point to load its unit';
  return txt;
}

/**
 * The flags of the units, grouped by kind and reason (backlog 6c55ba3a: one sentence per group, the unit names in a closed list).
 * Returns [{ kind, reason, labels: [...], sentence }] with the sentence "<kind>: <N> unit(s)[, <reason>]." (the reason without a final period).
 */
function btGraphSummaryGroups() {
  var groups = [];
  var byKey = {};
  function add(kind, reason, label) {
    var key = kind + '\u0000' + reason;
    if (!byKey[key]) {
      byKey[key] = { kind: kind, reason: reason, labels: [] };
      groups.push(byKey[key]);
    }
    byKey[key].labels.push(label);
  }
  (_btG.missing || []).forEach(function (label) {
    add('Not in this browser', 'import the CSV again here', label);
  });
  Object.keys(_btG.unitFlags).forEach(function (k) {
    var fl = _btG.unitFlags[k];
    add(fl.kind, fl.reason || '', fl.label);
  });
  // zones on one scale: a zone with values far from the others is named here; its values stay in the data and show under the cursor
  if (_btG.common) {
    _btG.common.flagged.forEach(function (f) {
      add('Off the common scale', 'the scale ignores values far from the other zones, the real value shows under the cursor', f.text);
    });
  }
  groups.forEach(function (g) {
    var reason = String(g.reason).replace(/\.+$/, '');
    g.sentence = g.kind + ': ' + g.labels.length + (g.labels.length === 1 ? ' unit' : ' units') + (reason ? ', ' + reason : '') + '.';
  });
  return groups;
}

var _btGraphShareMsg = ''; // the result of the last "Share them" click ("N of M units shared, K not shared.")
var _btGraphSharing = false;

/** The one writer of #tg-sum: the Data line, then one sentence per flag group with a closed list of the units (all text escaped). */
function btGraphRenderSummary() {
  var el = document.getElementById('tg-sum');
  if (!el || !_btG) return;
  var groups = btGraphSummaryGroups();
  var html = '<div>' + _escHtml(btGraphSummaryBase()) + '</div>' + btTemplateNoteHtml() + btTreeNoteHtml();
  var notShared = false;
  groups.forEach(function (g) {
    if (g.kind === 'Not shared') notShared = true;
    html +=
      '<div class="tg-flaggrp">' + _escHtml(g.sentence) +
      '<details><summary>Show units</summary><div class="tg-flaglist">' +
      g.labels.map(function (l) { return _escHtml(l); }).join(', ') +
      '</div></details></div>';
  });
  if (notShared && btShareAvailable()) {
    html +=
      '<div class="tg-flaggrp"><button class="tg-btn" id="tg-share" type="button"' + (_btGraphSharing ? ' disabled' : '') + '>' +
      (_btGraphSharing ? 'Sharing...' : 'Share them') + '</button>' +
      (_btGraphShareMsg ? ' <span id="tg-share-msg">' + _escHtml(_btGraphShareMsg) + '</span>' : '') + '</div>';
  }
  el.innerHTML = html;
  btTemplateWireNote();
  var btn = document.getElementById('tg-share');
  if (btn) btn.addEventListener('click', btGraphShareClick);
}

var _btGraphAutoTried = ''; // the waiting units the page already started an upload for (no endless loop when an upload step ends early)

/** Units wait for an upload and no zip run is active: the page starts the upload by itself (the same step as "Share them"). The button stays for failures. */
function btGraphAutoShare() {
  if (!_btG || !_btG.waiting || _btGraphSharing || _btFolder.running || !btShareAvailable()) return;
  var waitingKeys = Object.keys(_btG.waiting).sort().join(',');
  if (!waitingKeys || waitingKeys === _btGraphAutoTried) return;
  _btGraphAutoTried = waitingKeys;
  btGraphShareClick();
}

/** "Share them" (a failed upload): uploads every unit without a pointer with the loader's own step (btTzShareStep), then updates the flags of the page. */
function btGraphShareClick() {
  if (_btGraphSharing || !_btG) return;
  var host = _btG.host;
  var scope = _btG.scope;
  _btGraphSharing = true;
  _btGraphShareMsg = '';
  btGraphRenderSummary();
  var btn = document.getElementById('tg-share');
  var progress = function (text) {
    if (btn) btn.textContent = text;
  };
  var waitIdle = function () {
    return btTzWaitNoPendingWrites(function (ms) {
      return new Promise(function (resolve) { setTimeout(resolve, ms); });
    });
  };
  var emit = function (e) {
    if (e.type === 'sharing') progress('Sharing ' + e.total + (e.total === 1 ? ' unit' : ' units') + '...');
    else if (e.type === 'shared') {
      _btGraphShareMsg = e.shared + ' of ' + e.total + ' units shared' + (e.failed ? ', ' + e.failed + ' not shared' + (e.message ? ' (' + e.message + ')' : ' (the unit list shows the reason)') : '') + '.';
    }
  };
  btTzShareStep(waitIdle, emit).then(function () {
    _btGraphSharing = false;
    if (scope.projId !== null) return btRenderTrendGraphIn(host, scope);
    // the page of all units: only the flags change; the graph, the zoom and the tree row stay (the upload can start by itself while a person looks at the graph)
    return btGraphRefreshUnits().then(btGraphRenderSummary);
  });
}

function btGraphRangeText() {
  if (_btG.period === 'week') return 'Average week of ' + btGMdy(_btG.t0) + ' - ' + btGMdy(_btG.t1);
  if (_btG.t1 - _btG.t0 <= 3 * BT_GRAPH_DAY_MS) return btGMdy(_btG.t0) + ' ' + btGHm(_btG.t0) + ' - ' + btGMdy(_btG.t1) + ' ' + btGHm(_btG.t1);
  return btGMdy(_btG.t0) + ' - ' + btGMdy(_btG.t1);
}

/** One group line (project, building or unit) with its point count and first-last date. depth moves it to the right. */
function btGraphGroupLine(label, ps, depth) {
  var first = Math.min.apply(null, ps.map(function (p) { return p.first; }));
  var last = Math.max.apply(null, ps.map(function (p) { return p.last; }));
  return (
    '<div class="tg-grp" style="padding-left:' + (4 + depth * 14) + 'px">' + _escHtml(label) + ' <small>' + ps.length + (ps.length === 1 ? ' point, ' : ' points, ') + btGMdy(first) + ' - ' + btGMdy(last) + '</small></div>'
  );
}

/** Group the points by the key function; the groups keep the order of the points. */
function btGraphGroupBy(points, keyOf) {
  var by = {};
  var order = [];
  points.forEach(function (p) {
    var k = keyOf(p);
    if (!by[k]) {
      by[k] = [];
      order.push(k);
    }
    by[k].push(p);
  });
  return order.map(function (k) {
    return by[k];
  });
}

/** " - <kind>: <reason>" for a unit with a flag (not shared, loading, shared data not available), else "". */
function btGraphFlagText(unitKey) {
  var fl = _btG.unitFlags[unitKey];
  return fl ? ' - ' + fl.kind + (fl.reason ? ': ' + fl.reason : '') : '';
}

function btGraphPanelHtml(filter) {
  var f = String(filter || '').toLowerCase();
  var all = _btG.scope.projId === null;
  var shown = _btG.points.filter(function (p) {
    return !f || ((all ? p.projName + ' ' + p.bldgName + ' ' : '') + p.unitLabel + ' ' + p.name).toLowerCase().indexOf(f) >= 0;
  });
  if (!shown.length) return '<div style="padding:8px;font-size:12px;color:var(--text3);">No point matches.</div>';
  // the Trend Graphs page groups Project > Building > Unit; the project's tab holds one building: Unit only
  var unitDepth = all ? 2 : 0;
  function unitsHtml(ps) {
    return btGraphGroupBy(ps, function (p) {
      return p.unitKey;
    })
      .map(function (up) {
        return (
          btGraphGroupLine(up[0].unitLabel + btGraphFlagText(up[0].unitKey), up, unitDepth) +
          up
            .map(function (p) {
              return (
                '<label class="tg-row" style="padding-left:' + (14 + unitDepth * 14) + 'px" data-key="' + _escHtml(p.key) + '"><input type="checkbox"' + (_btG.selected[p.key] ? ' checked' : '') + ' />' +
                '<span class="tg-nm" title="' + _escHtml(p.name) + '">' + _escHtml(p.name) + '</span>' +
                '<small>' + btGMdy(p.first) + ' - ' + btGMdy(p.last) + ', ' + p.n.toLocaleString() + ' values</small></label>'
              );
            })
            .join('')
        );
      })
      .join('');
  }
  if (!all) return unitsHtml(shown);
  return btGraphGroupBy(shown, function (p) {
    return p.projId;
  })
    .map(function (pp) {
      return (
        btGraphGroupLine(pp[0].projName, pp, 0) +
        btGraphGroupBy(pp, function (p) {
          return p.bldgId;
        })
          .map(function (bp) {
            return btGraphGroupLine(bp[0].bldgName, bp, 1) + unitsHtml(bp);
          })
          .join('')
      );
    })
    .join('');
}

function btGraphPresetOptionsHtml() {
  return btGraphPresetList(btGraphExtentOfView()).map(function (p) {
    return '<option value="' + p.id + '"' + (p.id === _btG.preset ? ' selected' : '') + '>' + p.label + '</option>';
  }).join('') + '<option value="custom"' + (_btG.preset === 'custom' ? ' selected' : '') + '>Custom range</option>';
}

function btGraphBuild() {
  if (!_btG) return;
  var body = _btG.host;
  if (!body) return;
  var periodOpts = BT_G_PERIODS.map(function (p) {
    return '<option value="' + p.id + '"' + (p.id === _btG.period ? ' selected' : '') + '>' + p.label + '</option>';
  }).join('');
  var presetOpts = btGraphPresetOptionsHtml();
  body.innerHTML =
    btGraphCss() +
    '<div class="tg-root" id="bt-tg">' +
    '<div class="tg-bar" id="tg-bar">' +
    (_btG.scope.projId === null
      ? '<button class="tg-btn" id="tg-tree-toggle" type="button" title="The projects, buildings, areas and units as in the WebCTRL tree">' + (BasTree.shown(BT_TREE_KEY, BT_TREE_MIN_WIDTH) ? 'Hide tree' : 'Show tree') + '</button><span class="tg-sep"></span>'
      : '') +
    '<button class="tg-btn" id="tg-select" type="button" aria-haspopup="true" aria-expanded="false">Select \u25BE</button>' +
    '<div class="tg-panel" id="tg-panel" style="display:none;"><input type="text" id="tg-search" placeholder="Search points" /><div id="tg-list"></div></div>' +
    '<button class="tg-btn" id="tg-templates" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="tg-tpl-panel">Templates \u25BE</button>' +
    '<div class="tg-panel tg-tplpanel" id="tg-tpl-panel" role="menu" aria-label="Templates" style="display:none;"></div>' +
    '<span class="tg-sep"></span>' +
    '<button class="tg-btn" id="tg-prev" type="button" title="Earlier">&lt;</button>' +
    '<span class="tg-range" id="tg-range"></span>' +
    '<button class="tg-btn" id="tg-next" type="button" title="Later">&gt;</button>' +
    '<span class="tg-sep"></span>' +
    '<select class="tg-sel" id="tg-period" title="Period">' + periodOpts + '</select>' +
    '<select class="tg-sel" id="tg-preset" title="Range">' + presetOpts + '</select>' +
    '<span class="tg-sep"></span>' +
    '<button class="tg-btn" id="tg-zin" type="button">Zoom in</button>' +
    '<button class="tg-btn" id="tg-zout" type="button">Zoom out</button>' +
    '<button class="tg-btn" id="tg-reset" type="button">Reset</button>' +
    '<label class="tg-chk" title="A box is shown with the supply air temperature and the supply fan of its air handler, when the site knows its air handler"><input type="checkbox" id="tg-air"' + (btGraphAirShown() ? ' checked' : '') + ' /> Show its air handler</label>' +
    '</div>' +
    '<div class="tg-sum" id="tg-sum"></div>' +
    '<div class="tg-charts" id="tg-charts"></div>' +
    '</div>';
  btGraphRenderSummary();
  document.getElementById('tg-list').innerHTML = btGraphPanelHtml('');
  btGraphWireToolbar();
  btGraphBuildCharts();
}

/** After a point was selected or cleared: summary, window, charts. */
function btGraphSelectionChanged(keepWindow) {
  btGraphRenderSummary();
  if (!btGraphExtentOfView()) return;
  if (keepWindow && _btG.t0 !== undefined) btGraphSetWindow(_btG.t0, _btG.t1);
  else btGraphResetWindow();
  btGraphBuildCharts();
}

/** The point list again (a unit was downloaded or has a new flag), with the text in the search box. */
function btGraphRefreshPanel() {
  var search = document.getElementById('tg-search');
  document.getElementById('tg-list').innerHTML = btGraphPanelHtml(search ? search.value : '');
  btGraphRenderSummary();
}

/**
 * Download the shared file of a unit and fill its points (the user selected one of them). Resolves when done; a failure is shown on the
 * unit as "Shared data not available: <reason>" and the points stay in the list (a new selection tries again). The download is stored
 * in this browser with its sha256, so the next open does not download it again.
 */
function btGraphLoadUnit(unitKey) {
  var ctx = _btG;
  var u = ctx.remoteUnits[unitKey];
  if (!u) return Promise.resolve();
  if (ctx.loading[unitKey]) return ctx.loading[unitKey];
  ctx.unitFlags[unitKey] = { label: u.label, kind: 'Loading shared data', reason: '' };
  btGraphRenderSummary();
  function fail(reason) {
    ctx.unitFlags[unitKey] = { label: u.label, kind: 'Shared data not available', reason: reason };
  }
  ctx.loading[unitKey] = btShareFetch(u.blob)
    .then(function (rec) {
      return btGraphPut(btGraphKey(u.projId, u.bldgId, u.tag), rec).then(function () {
        var byName = {};
        rec.points.forEach(function (rp) {
          byName[rp.name] = rp;
        });
        var absent = [];
        ctx.points.forEach(function (p) {
          if (p.unitKey !== unitKey) return;
          var rp = byName[p.name];
          if (!rp || !rp.t.length) {
            absent.push(p.name);
            return;
          }
          p.t = rp.t;
          p.y = rp.y;
          p.n = rp.t.length;
          p.first = rp.t[0];
          p.last = rp.t[rp.t.length - 1];
          p.kind = btGraphKind(p.name, p.y);
          p.gap = btGraphGapLimit(p.t, !!p.kind.binary);
          p.remote = false;
        });
        if (absent.length) {
          fail('not in the shared file: ' + absent.join(', '));
        } else {
          delete ctx.unitFlags[unitKey];
          delete ctx.remoteUnits[unitKey];
        }
      });
    })
    .catch(function (err) {
      fail((err && err.message) || String(err));
    })
    .then(function () {
      delete ctx.loading[unitKey];
    });
  return ctx.loading[unitKey];
}

function btGraphWireToolbar() {
  var panel = document.getElementById('tg-panel');
  var selBtn = document.getElementById('tg-select');
  var treeBtn = document.getElementById('tg-tree-toggle');
  if (treeBtn) treeBtn.onclick = btTreeToggle;
  function setOpen(open) {
    panel.style.display = open ? '' : 'none';
    selBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  var tplPanel = document.getElementById('tg-tpl-panel');
  var tplBtn = document.getElementById('tg-templates');
  function setTplOpen(open, returnFocus) {
    if (open) {
      tplPanel.style.display = ''; // shown first, so the panel has its width when it is placed
      btTemplateRenderMenu();
      tplPanel.style.left = Math.max(0, Math.min(tplBtn.offsetLeft, tplBtn.parentNode.clientWidth - tplPanel.offsetWidth - 8)) + 'px';
      setOpen(false);
    } else tplPanel.style.display = 'none';
    tplBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open && returnFocus) tplBtn.focus();
  }
  tplBtn.onclick = function (e) {
    e.stopPropagation();
    var opening = tplPanel.style.display === 'none';
    setTplOpen(opening, false);
    if (opening) {
      var firstItem = tplPanel.querySelector('.tg-tplitem, input');
      if (firstItem) firstItem.focus();
    }
  };
  tplPanel.onclick = function (e) {
    var unitBtn = e.target.closest('[data-tplunit]');
    var item = e.target.closest('[data-tpl]');
    if (unitBtn) {
      _btTemplate.unitKey = unitBtn.getAttribute('data-tplunit');
      btTemplateRenderMenu();
      var next = tplPanel.querySelector('.tg-tplitem');
      if (next) next.focus();
    } else if (item) {
      if (item.getAttribute('aria-disabled') === 'true') return; // the reason stays in the menu
      setTplOpen(false, true);
      btTemplateChoose(item.getAttribute('data-tpl'));
    } else if (e.target.id === 'tg-tpl-change') {
      _btTemplate.unitKey = '';
      btTemplateRenderMenu();
      var search = document.getElementById('tg-tpl-unitsearch');
      if (search) search.focus();
    }
  };
  tplPanel.onchange = function (e) {
    if (e.target.id !== 'tg-tpl-scope') return;
    _btTemplate.scopeId = e.target.value;
    btTemplateRenderMenu();
  };
  tplPanel.oninput = function (e) {
    if (e.target.id !== 'tg-tpl-unitsearch') return;
    _btTemplate.unitSearch = e.target.value;
    btTemplateRenderMenu();
  };
  tplPanel.onkeydown = function (e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    var focusable = [].slice.call(tplPanel.querySelectorAll('.tg-tplitem, #tg-tpl-unitsearch, #tg-tpl-scope, #tg-tpl-change'));
    var at = focusable.indexOf(document.activeElement);
    var to = focusable[at + (e.key === 'ArrowDown' ? 1 : -1)];
    if (to) {
      e.preventDefault();
      to.focus();
    }
  };
  selBtn.onclick = function (e) {
    e.stopPropagation();
    if (tplPanel.style.display !== 'none') setTplOpen(false, false);
    setOpen(panel.style.display === 'none');
    if (panel.style.display !== 'none') document.getElementById('tg-search').focus();
  };
  if (_btG.outsideHandler) document.removeEventListener('mousedown', _btG.outsideHandler, true);
  if (_btG.keyHandler) document.removeEventListener('keydown', _btG.keyHandler, true);
  _btG.outsideHandler = function (e) {
    var p = document.getElementById('tg-panel');
    if (!p) {
      document.removeEventListener('mousedown', _btG.outsideHandler, true);
      return;
    }
    if (p.style.display !== 'none' && !p.contains(e.target) && e.target !== document.getElementById('tg-select')) setOpen(false);
    if (tplPanel.style.display !== 'none' && !tplPanel.contains(e.target) && e.target !== tplBtn) setTplOpen(false, false);
  };
  _btG.keyHandler = function (e) {
    if (e.key !== 'Escape') return;
    setOpen(false);
    if (tplPanel.style.display !== 'none') setTplOpen(false, true); // the focus returns to the Templates button
  };
  document.addEventListener('mousedown', _btG.outsideHandler, true);
  document.addEventListener('keydown', _btG.keyHandler, true);
  document.getElementById('tg-search').oninput = function () {
    document.getElementById('tg-list').innerHTML = btGraphPanelHtml(this.value);
  };
  document.getElementById('tg-list').onchange = function (e) {
    var row = e.target.closest('.tg-row');
    if (!row) return;
    var key = row.getAttribute('data-key');
    if (e.target.checked) {
      var pt = _btG.points.filter(function (p) {
        return p.key === key;
      })[0];
      if (pt && pt.remote) {
        // the user wants this point: download the file of its unit now (and only now), then select it
        var ctx = _btG;
        e.target.disabled = true;
        btTreeManualChange();
        btGraphLoadUnit(pt.unitKey).then(function () {
          if (_btG !== ctx) return;
          var hadSelection = btGraphSelectedPoints().length > 0;
          if (!pt.remote) ctx.selected[key] = true;
          btGraphRefreshPanel();
          btGraphSelectionChanged(hadSelection);
        });
        return;
      }
      _btG.selected[key] = true;
    } else {
      delete _btG.selected[key];
    }
    btTreeManualChange();
    btGraphSelectionChanged(true);
  };
  document.getElementById('tg-period').onchange = function () {
    _btG.period = this.value;
    btGraphBuildCharts();
  };
  document.getElementById('tg-preset').onchange = function () {
    if (this.value === 'custom') return;
    btGraphApplyPreset(this.value);
    btGraphDraw();
  };
  document.getElementById('tg-prev').onclick = function () {
    var w = _btG.t1 - _btG.t0;
    btGraphSetWindow(_btG.t0 - w, _btG.t1 - w);
    btGraphDraw();
  };
  document.getElementById('tg-next').onclick = function () {
    var w = _btG.t1 - _btG.t0;
    btGraphSetWindow(_btG.t0 + w, _btG.t1 + w);
    btGraphDraw();
  };
  document.getElementById('tg-zin').onclick = function () {
    var w = _btG.t1 - _btG.t0;
    var c = _btG.t0 + w / 2;
    btGraphSetWindow(c - w / 4, c + w / 4);
    btGraphDraw();
  };
  document.getElementById('tg-zout').onclick = function () {
    var w = _btG.t1 - _btG.t0;
    var c = _btG.t0 + w / 2;
    btGraphSetWindow(c - w, c + w);
    btGraphDraw();
  };
  document.getElementById('tg-reset').onclick = function () {
    btGraphResetWindow();
    btGraphDraw();
  };
  document.getElementById('tg-air').onchange = function () {
    localStorage.setItem(BT_AIR_KEY, this.checked ? 'on' : 'off');
    btGraphBuildCharts();
  };
}

var BT_GRAPH_LANE_EXTRA = 9; // on/off lanes never cross, so lanes 4-12 only need distinct, readable colors (--tg-lane-4..12)

/** "Project / Building / Unit Point": the name of a line that shares a pane with lines of another project or building. */
function btGraphLineLabel(p) {
  return p.projName + ' / ' + p.bldgName + ' / ' + btGraphUnitName(p) + ' ' + p.name;
}

/** The building, the area and the label of the unit of a point, as the tree shows them ({ building, area: [...], label }); no tree row: the building of the point and no area. */
function btGraphUnitEntry(p) {
  var treeUnit = _btTree.byKey[p.unitKey];
  return { building: treeUnit ? treeUnit.parts[1] : p.bldgName, area: treeUnit ? treeUnit.parts.slice(2) : [], label: p.unitLabel };
}

/** The unit with its area and room as the tree shows them ("Area / Room / Unit"); the bare unit name when the tree has no area for it. */
function btGraphUnitName(p) {
  var entry = btGraphUnitEntry(p);
  return (entry.area.length ? entry.area.join(' / ') + ' / ' : '') + entry.label;
}

/* ---- the unit line and the box beside its air handler (backlog 313fcb3d, build 3c) ---- */
var BT_AIR_KEY = 'ch_trendgraphs_air'; // the "Show its air handler" choice of this browser (localStorage): 'off', or unset = shown

function btGraphAirShown() {
  return localStorage.getItem(BT_AIR_KEY) !== 'off';
}

/**
 * The line above the first pane. entries: [{ building, area: [...], label }] of the shown units. One unit: "Area / Room / Unit" (the building first when the page
 * holds more than one building). Several units: their number and the building and area they all share (their number of buildings when they share none).
 */
function btGraphNameLine(entries, multiBuilding) {
  if (!entries.length) return '';
  if (entries.length === 1) return (multiBuilding ? [entries[0].building] : []).concat(entries[0].area, [entries[0].label]).join(' / ');
  var shared = null;
  var buildings = {};
  entries.forEach(function (entry) {
    var path = [entry.building].concat(entry.area);
    buildings[entry.building] = true;
    if (shared === null) {
      shared = path;
      return;
    }
    var n = 0;
    while (n < shared.length && n < path.length && shared[n] === path[n]) n++;
    shared = shared.slice(0, n);
  });
  var count = Object.keys(buildings).length;
  return entries.length + ' units' + (shared.length ? ': ' + shared.join(' / ') : count > 1 ? ' in ' + count + ' buildings' : '');
}

/**
 * The air handler of a box when the site KNOWS it. AirSource.airHandlerOfUnit is the one owner of the box to air handler link: only a stored, confirmed link
 * counts (by row id, with or without Air Source points). The number, the space, the name and the leftover rules are guesses, not shown as a fact.
 * -> { known, source }. rows: Equipment Matrix rows; airCtx: { links } (the saved en_bas_airsource_<pid>); buildingNames: the names the building of the unit has on this page.
 */
function btAirLinkOf(rows, airCtx, tag, buildingNames) {
  var link = AirSource.airHandlerOfUnit(rows, airCtx && airCtx.links, tag, function (row) {
    var names = [row.building || '', row.bacnetLocation ? BasDiff.buildingOf(row.bacnetLocation) : ''];
    return names.some(function (rowName) {
      return rowName && buildingNames.some(function (name) { return name && btBuildingNamesMatch(rowName, name); });
    });
  });
  return link ? { known: true, source: link.source } : { known: false, source: '' };
}

/**
 * What of the air handler the graph can show. points: every point of the page (_btG.points); the air handler is the unit of the same project and building
 * of the box with the name of the link. -> { state: 'notrend' | 'loading' | 'ready', name, unitKey, sat, fan }. sat: its supply air temperature; fan: its
 * supply fan status (an on/off point with "supply fan" and "status" in its name). A unit that is not downloaded yet is 'loading'.
 */
function btGraphAirPlan(points, box, source) {
  var unitKey = box.projId + '|' + box.bldgId + '|' + source;
  var own = points.filter(function (p) { return p.unitKey === unitKey; });
  if (!own.length) return { state: 'notrend', name: source, unitKey: unitKey };
  if (own.some(function (p) { return p.remote; })) return { state: 'loading', name: source, unitKey: unitKey };
  var temps = own.filter(function (p) { return p.kind.id === 'supply' && !p.kind.setpoint && !p.kind.binary; });
  var fans = own.filter(function (p) { return p.kind.binary && /\bsupply fan\b/i.test(p.name) && /\bstatus\b/i.test(p.name); });
  var named = temps.filter(function (p) { return /^supply air temp/i.test(p.name); });
  return { state: 'ready', name: source, unitKey: unitKey, sat: (named[0] || temps[0]) || null, fan: fans[0] || null };
}

/** Put the air handler lines on the chart of the box: its supply air temperature with the lines, its supply fan as one more lane. */
function btGraphAirPanes(panes, plan) {
  [plan.sat, plan.fan].forEach(function (p) { if (p) panes[0].points.push(p); });
}

/** The times a fan status point is off: [[from, to], ...] ms. Only between two samples that are no farther apart than the gap limit of the point (an unknown stretch is not shaded). */
function btGraphFanOffSpans(point) {
  var spans = [];
  for (var i = 0; i < point.t.length - 1; i++) {
    if (point.y[i] !== 0 || point.t[i + 1] - point.t[i] > point.gap) continue;
    var last = spans[spans.length - 1];
    if (last && last[1] === point.t[i]) last[1] = point.t[i + 1];
    else spans.push([point.t[i], point.t[i + 1]]);
  }
  return spans;
}

/** Shade the fan off times of the window behind the lines of a pane. */
function btGraphDrawFanOff(ctx, spans, v0, v1, x0, plotW, top, bot, color) {
  ctx.save();
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = color;
  spans.forEach(function (span) {
    if (span[1] <= v0 || span[0] >= v1) return;
    var left = x0 + ((Math.max(span[0], v0) - v0) / (v1 - v0)) * plotW;
    var right = x0 + ((Math.min(span[1], v1) - v0) / (v1 - v0)) * plotW;
    ctx.fillRect(left, top, Math.max(1, right - left), bot - top);
  });
  ctx.restore();
}

/**
 * The box shown beside its air handler (the tick "Show its air handler"). Sets _btG.air and puts the air handler lines in _btG.panes; returns the one short line
 * for the unit line: the air handler, or why there is none. A link that is not known: no reading, no shade.
 */
function btGraphAirApply(boxKey) {
  var box = _btG.points.filter(function (p) { return p.unitKey === boxKey; })[0];
  var treeUnit = _btTree.byKey[boxKey];
  var pid = box.projId;
  var matrix = typeof emLoadMatrix === 'function' ? emLoadMatrix(pid) : null;
  var link = btAirLinkOf((matrix && matrix.rows) || [], { links: sget('en_bas_airsource_' + pid, null) }, box.unit, [box.bldgName, treeUnit ? treeUnit.parts[1] : '']);
  if (!link.known) return 'Air handler not known.';
  var plan = btGraphAirPlan(_btG.points, box, link.source);
  if (plan.state === 'notrend') return plan.name + ': no trend loaded.';
  if (plan.state === 'loading') {
    var ctx = _btG;
    ctx.airTried = ctx.airTried || {};
    if (ctx.airTried[plan.unitKey]) return plan.name + ': its trend could not be loaded.';
    ctx.airTried[plan.unitKey] = true; // one download per air handler and graph: a failed download is not tried again in a loop
    btGraphLoadUnit(plan.unitKey).then(function () {
      if (_btG === ctx) btGraphBuildCharts();
    });
    return 'Loading ' + plan.name + '.';
  }
  if (!plan.sat && !plan.fan) return plan.name + ': no supply air temperature or supply fan status in its trend.';
  _btG.air = { name: plan.name, fan: plan.fan, spans: plan.fan ? btGraphFanOffSpans(plan.fan) : null, keys: {} };
  [plan.sat, plan.fan].forEach(function (p) { if (p) _btG.air.keys[p.key] = true; });
  btGraphAirPanes(_btG.panes, plan);
  var missing = (plan.sat ? '' : ' No supply air temperature in its trend.') + (plan.fan ? '' : ' No supply fan status in its trend.');
  return 'Air handler: ' + plan.name + ' (confirmed link).' + missing;
}

/** The name of a line in the legend and under the cursor: the unit is named when the graph holds more than one unit. */
function btGraphLineName(pane, p) {
  if (_btG.air && _btG.air.keys[p.key]) return _btG.air.name + ' ' + p.name; // a line of the air handler starts with its name
  return pane.mixed ? btGraphLineLabel(p) : (_btG.showUnit && !pane.perUnit ? btGraphUnitName(p) + ' ' : '') + p.name; // a zone pane names its zone in the title
}

/** The points of the blocks of btGraphArrange, in their order (a reading stays next to its set point). */
function btGraphFlattenBlocks(blocks) {
  return [].concat.apply([], blocks.map(function (block) { return block.points; }));
}

/**
 * The one scale of the zones of an area or a building. The range comes from the samples of all shown zones. A value farther from the middle value
 * than half of the middle value (or 5 times the spread of the middle half of the values, if that is more) is OFF the scale: it does not set the
 * range, so a 0 or 999 of one zone does not flatten the others. It is flagged (flagged: [{ text }]) and stays in the data and under the cursor.
 */
function btGraphCommonScale(points) {
  var total = points.reduce(function (sum, p) { return sum + p.y.length; }, 0);
  var stride = Math.max(1, Math.ceil(total / 20000));
  var pooled = [];
  points.forEach(function (p) {
    for (var i = 0; i < p.y.length; i += stride) if (typeof p.y[i] === 'number' && isFinite(p.y[i])) pooled.push(p.y[i]);
  });
  pooled.sort(function (a, b) { return a - b; });
  function at(share) {
    return pooled.length ? pooled[Math.min(pooled.length - 1, Math.floor(share * pooled.length))] : 0;
  }
  var middle = at(0.5);
  var half = Math.max(5 * (at(0.75) - at(0.25)), 0.5 * Math.abs(middle));
  var scale = { points: points, lo: middle - half, hi: middle + half, flagged: [] };
  points.forEach(function (p) {
    var count = 0;
    var low = Infinity;
    var high = -Infinity;
    p.y.forEach(function (v) {
      if (typeof v !== 'number' || !isFinite(v) || (v >= scale.lo && v <= scale.hi)) return;
      count++;
      if (v < low) low = v;
      if (v > high) high = v;
    });
    if (count) scale.flagged.push({ text: p.unitLabel + ': ' + count + (count === 1 ? ' sample ' : ' samples ') + (low === high ? 'at ' + btGVal(low) : 'from ' + btGVal(low) + ' to ' + btGVal(high)) });
  });
  return scale;
}

/** Swatch (short line) in the point's color and line style, for the legend and the tooltip. */
function btGraphSwatch(p) {
  return '<svg class="tg-sw" width="24" height="8" aria-hidden="true"><line x1="1" y1="4" x2="23" y2="4" stroke="' + p.color + '" stroke-width="2.5"' +
    (p.dashCss ? ' stroke-dasharray="' + p.dashCss + '"' : '') + '/></svg>';
}

/** The look of line number index of a pane: 12 colors x 3 styles (BT_GRAPH_LINE_STYLES), the 12 solid first, then dashed, then dotted; after the last it repeats. */
function btGraphLineLook(index, palette) {
  var slot = index % (palette.length * BT_GRAPH_LINE_STYLES.length);
  var style = BT_GRAPH_LINE_STYLES[Math.floor(slot / palette.length)];
  return { color: palette[slot % palette.length], dash: style.dash, dashCss: style.css };
}

/**
 * One color and line style per line of a chart. The look follows the point, not its place in the selection. A chart of one unit: the place of the point among
 * ALL points of that unit (the 12 solid looks first). A chart of several units: the rank of the point among all points of its kind. A chart of up to 36 lines
 * moves a point whose look is already used to the next free one (every line is different); a chart of more lines keeps the look of each point (the looks repeat,
 * and no look changes when a point comes or goes). The lines of the air handler of a box come last, so they never change a look of the box.
 * An on/off lane is solid and takes a color that no line has while there is one; when every color is in use it takes the first free look (dashed).
 */
function btGraphAssignColors(panes, lanePalette) {
  var airKeys = (_btG.air && _btG.air.keys) || {};
  panes.forEach(function (pane) {
    var own = pane.points.filter(function (p) { return !airKeys[p.key]; });
    var startOf = btGraphLookRanks(own);
    var used = {}; // look -> true
    var usedColor = {};
    var lines = pane.points.filter(function (p) { return !p.kind.binary; });
    var slots = lanePalette.length * BT_GRAPH_LINE_STYLES.length;
    own.concat(pane.points.filter(function (p) { return airKeys[p.key]; })).forEach(function (p) {
      var idx = startOf[p.key] || 0;
      var tries;
      if (p.kind.binary) {
        idx = idx % lanePalette.length;
        for (tries = 0; tries < lanePalette.length && usedColor[idx]; tries++) idx = (idx + 1) % lanePalette.length;
        if (used[idx]) { // every color is in use and a line has this solid look: the lane takes the first look that is free (dashed), so no two lines have the same color and style
          for (tries = 0; tries < slots && used[tries]; tries++);
          if (tries < slots) idx = tries;
        }
        used[idx] = true;
      } else {
        idx = idx % slots;
        if (lines.length <= slots) {
          for (tries = 0; tries < slots && used[idx]; tries++) idx = (idx + 1) % slots;
          used[idx] = true;
        }
      }
      usedColor[idx % lanePalette.length] = true;
      var look = btGraphLineLook(idx, lanePalette);
      p.color = look.color;
      p.dash = look.dash;
      p.dashCss = look.dashCss;
    });
  });
}

/** The first look of each point: { point key: number }. One unit: its place in the unit; several units: its rank among all points of its kind. */
function btGraphLookRanks(points) {
  var ranks = {};
  var unitKey = points.length && points.every(function (p) { return p.unitKey === points[0].unitKey; }) ? points[0].unitKey : '';
  if (unitKey) {
    var whole = _btG.points.filter(function (p) { return p.unitKey === unitKey; });
    btGraphFlattenBlocks(btGraphArrange(whole, btGraphUnitIsBox(unitKey))).forEach(function (p, at) { ranks[p.key] = at; });
    return ranks;
  }
  var countOfKind = {};
  _btG.points.forEach(function (p) {
    countOfKind[p.kind.id] = countOfKind[p.kind.id] || 0;
    ranks[p.key] = countOfKind[p.kind.id]++;
  });
  return ranks;
}

/* ---- the scales of a chart ---- */

/** The lowest and highest value of a point (kept with the point until its samples change). */
function btGraphValueRange(p) {
  if (p.rangeOf !== p.y) {
    var low = Infinity;
    var high = -Infinity;
    for (var i = 0; i < p.y.length; i++) {
      if (p.y[i] < low) low = p.y[i];
      if (p.y[i] > high) high = p.y[i];
    }
    p.rangeOf = p.y;
    p.valueRange = [low, high];
  }
  return p.valueRange;
}

/** The Y scale of a point: { id, name } (BT_KIND_SCALE). A speed or a humidity that does not fit 0 to 100, and a point of no known kind, has a scale of its own. */
function btGraphScaleOf(p) {
  var scale = BT_KIND_SCALE[p.kind.id];
  if (!scale) return { id: 'point ' + p.key, name: p.name };
  if (scale.id === 'percent' && p.kind.id !== 'percent') {
    var range = btGraphValueRange(p);
    if (range[0] < -0.5 || range[1] > 100.5) return { id: p.kind.id, name: scale.name };
  }
  return scale;
}

/** The points of a chart that are drawn (a click on a legend entry hides its line). */
function btGraphShownPoints(pane) {
  return pane.points.filter(function (p) { return !_btG.hidden[p.key]; });
}

/** The scales of the drawn lines, in the order of the lines: [{ id, name, points, common }]. The lanes have none. */
function btGraphScales(pane) {
  var scales = [];
  var byId = {};
  btGraphShownPoints(pane).forEach(function (p) {
    if (p.kind.binary) return;
    var own = btGraphScaleOf(p);
    var scale = byId[own.id];
    if (!scale) {
      scale = byId[own.id] = { id: own.id, names: [], points: [], common: !!pane.common };
      scales.push(scale);
    }
    if (scale.names.indexOf(own.name) < 0) scale.names.push(own.name);
    scale.points.push(p);
  });
  scales.forEach(function (scale) { scale.name = scale.names.join(', '); });
  return scales;
}

/** The number of Y axes that fit a chart of this width. The other scales keep their lines; their values are under the pointer, and the axis comes with the pointer on the legend entry. */
function btGraphMaxAxes(width) {
  return width >= 1100 ? 4 : width >= 700 ? 3 : 2;
}

/** The sides of the plot (all charts of the page and the time axis share them): room for the axes that are shown. */
function btGraphSetSides() {
  var most = _btG.panes.reduce(function (max, pane) { return Math.max(max, pane.scales.length); }, 1);
  _btG.axisCount = Math.min(most, btGraphMaxAxes(_btG.width));
  var onLeft = Math.ceil(_btG.axisCount / 2);
  var onRight = Math.floor(_btG.axisCount / 2);
  _btG.plotLeft = BT_GRAPH_SIDE_W + BT_GRAPH_AXIS_W * onLeft;
  _btG.plotRight = onRight ? BT_GRAPH_SIDE_W + BT_GRAPH_AXIS_W * onRight : BT_GRAPH_NO_AXIS_W;
}

/** The scales that have an axis: the first ones; the scale of the highlighted line takes the first place when it is not among them. */
function btGraphAxisScales(pane, hotKey) {
  var shown = pane.scales.slice(0, _btG.axisCount);
  var hot = pane.scales.filter(function (scale) { return scale.points.some(function (p) { return p.key === hotKey; }); })[0];
  if (hot && shown.indexOf(hot) < 0) shown[0] = hot;
  return shown;
}

function btGraphThemeColors(root) {
  var probe = document.createElement('span');
  probe.style.display = 'none';
  root.appendChild(probe);
  function res(v) {
    probe.style.color = v;
    return getComputedStyle(probe).color;
  }
  var out = {
    text: res('var(--text)'),
    text3: res('var(--text3)'),
    bg: res('var(--tg-plot-bg)'),
    border: res('var(--border2)'),
  };
  // the 12 line colors: the 3 series colors, then --tg-lane-4..12
  out.lanePalette = ['var(--tg-series-1)', 'var(--tg-series-2)', 'var(--tg-series-3)'].map(res);
  for (var n = 4; n < 4 + BT_GRAPH_LANE_EXTRA; n++) out.lanePalette.push(res('var(--tg-lane-' + n + ')'));
  root.removeChild(probe);
  return out;
}

/** The distance from the top of the page to the top of an element, whatever the page is scrolled to. */
function btGraphTopOnPage(el) {
  var top = el.getBoundingClientRect().top;
  for (var parent = el.parentElement; parent; parent = parent.parentElement) top += parent.scrollTop;
  return top;
}

/** The height of each canvas: the one chart fills the free height of the window; the charts of the template "one chart for each zone" share it. */
function btGraphSetHeights(host) {
  var canvases = host.querySelectorAll('canvas.tg-cv');
  if (!canvases.length) return;
  var free = window.innerHeight - btGraphTopOnPage(canvases[0]) - 26 - 32; // the time axis and the space under it
  _btG.panes.forEach(function (pane, at) {
    var laneCount = pane.points.filter(function (p) { return p.kind.binary; }).length;
    var lanesH = laneCount ? laneCount * BT_GRAPH_LANE_H + BT_GRAPH_LANE_GAP : 0;
    var linesH = 0;
    if (pane.points.length > laneCount) {
      if (_btG.panes.length === 1) linesH = Math.min(BT_GRAPH_CHART_MAX_H, Math.max(BT_GRAPH_CHART_MIN_H, free - lanesH));
      else linesH = Math.min(BT_GRAPH_ZONE_MAX_H, Math.max(BT_GRAPH_ZONE_MIN_H, Math.floor(free / _btG.panes.length) - 62)); // 62: the name and the legend of the zone
    }
    canvases[at].style.height = linesH + lanesH + 12 + 'px';
  });
}

/** Build the chart (structure) of the selected points, then draw. */
function btGraphBuildCharts() {
  var host = document.getElementById('tg-charts');
  if (!host) return;
  var sel = btGraphSelectedPoints();
  _btG.updateTimes = btGraphUpdateTimes(sel);
  _btG.theme = btGraphThemeColors(host);
  var multiUnit = {};
  sel.forEach(function (p) {
    multiUnit[p.unitKey] = true;
  });
  var unitKeys = Object.keys(multiUnit);
  var showUnit = unitKeys.length > 1;
  _btG.showUnit = showUnit;
  // ONE chart for all lines (Matt 2026-12-23), in their fixed order: a box starts with the zone, an air handler with the supply air; the on/off points are lanes under the lines
  var isBox = unitKeys.length > 0 && unitKeys.every(btGraphUnitIsBox);
  _btG.panes = [{ label: '', points: btGraphFlattenBlocks(btGraphArrange(sel, isBox)) }];
  if (_btG.paneLayout === 'perUnit') _btG.panes = btTemplatePanes(sel); // the template of one chart for each zone
  // the zones of an area or a building share one scale, to compare them
  var hadCommon = !!_btG.common;
  _btG.common = null;
  if (_btG.commonScale && sel.length && sel.every(btTreeIsZoneTemp)) {
    _btG.common = btGraphCommonScale(sel);
    _btG.panes.forEach(function (pane) {
      pane.common = true;
    });
  }
  if (hadCommon || _btG.common) btGraphRenderSummary(); // the flag of a zone off the scale comes and goes with the scale
  _btG.air = null;
  var airNote = '';
  if (btGraphAirShown() && unitKeys.length === 1 && btGraphUnitIsBox(unitKeys[0])) airNote = btGraphAirApply(unitKeys[0]);
  var firstPoints = unitKeys.map(function (key) {
    return sel.filter(function (p) { return p.unitKey === key; })[0];
  });
  var wholePage = {};
  _btG.points.forEach(function (p) { wholePage[p.projId + '|' + p.bldgId] = true; });
  // the dates of all lines together stand once beside the name of the unit; the dates of one line are in the tooltip of its legend entry
  var drawn = [].concat.apply([], _btG.panes.map(function (pane) { return pane.points; }));
  var firstOfAll = drawn.reduce(function (first, p) { return Math.min(first, p.first); }, Infinity);
  var lastOfAll = drawn.reduce(function (last, p) { return Math.max(last, p.last); }, -Infinity);
  var unitLine =
    '<div class="tg-unitline" id="tg-unitline">' + _escHtml(btGraphNameLine(firstPoints.map(btGraphUnitEntry), Object.keys(wholePage).length > 1)) +
    (drawn.length ? ' <small>' + btGMdy(firstOfAll) + ' - ' + btGMdy(lastOfAll) + '</small>' : '') + '</div>' +
    (airNote ? '<div class="tg-unitline tg-airnote" id="tg-airnote">' + _escHtml(airNote) + '</div>' : '');
  btGraphAssignColors(_btG.panes, _btG.theme.lanePalette);
  _btG.panes.forEach(function (pane) {
    if (pane.perUnit) pane.points.forEach(function (p, at) { var look = btGraphLineLook(at, _btG.theme.lanePalette); p.color = look.color; p.dash = look.dash; p.dashCss = look.dashCss; }); // the same line has the same look in the chart of every zone
    var places = {};
    pane.points.forEach(function (p) {
      places[p.projId + '|' + p.bldgId] = true;
    });
    pane.mixed = Object.keys(places).length > 1; // lines of different projects or buildings: every line names its project and building
  });
  if (!sel.length) {
    host.innerHTML =
      '<div style="padding:40px;text-align:center;color:var(--text3);font-size:13px;">' +
      (_btG.scope.projId === null && _btTree.view ? 'Click a unit in the tree, or choose points with Select.' : 'Choose points with Select.') +
      '</div>';
    btGraphUpdateBar();
    return;
  }
  // a line that the user hid stays hidden while it is on the chart; when it comes back later it is shown again
  var stillHidden = {};
  drawn.forEach(function (p) { if (_btG.hidden && _btG.hidden[p.key]) stillHidden[p.key] = true; });
  _btG.hidden = stillHidden;
  var html = unitLine + _btG.panes
    .map(function (pane, pi) {
      var names = pane.points.map(function (p) { return btGraphLineName(pane, p); });
      var columnW = Math.min(420, Math.max(170, names.reduce(function (most, name) { return Math.max(most, name.length); }, 0) * 6 + 40)); // px: the longest name fits its column
      var legend = pane.points
        .map(function (p, at) {
          return (
            '<span class="tg-leg" data-key="' + _escHtml(p.key) + '" title="' + _escHtml(names[at]) + ', ' + btGMdy(p.first) + ' - ' + btGMdy(p.last) + ' (click: hide or show this line)">' + btGraphSwatch(p) +
            '<span class="tg-legname">' + _escHtml(names[at]) + '</span><small class="tg-novalues" hidden>no values here</small></span>'
          );
        })
        .join('') +
        (_btG.air && _btG.air.spans
          ? '<span class="tg-leg"><svg class="tg-sw" width="18" height="10" aria-hidden="true"><rect x="1" y="0" width="16" height="10" fill="currentColor" fill-opacity="0.3"/></svg>' + _escHtml(_btG.air.name) + ' fan off</span>'
          : '') +
        '<button class="tg-showall" type="button" hidden>Show all lines</button>';
      return (
        '<div class="tg-card" data-pane="' + pi + '">' + (pane.perUnit ? '<div class="tg-title">' + _escHtml(pane.label) + '</div>' : '') +
        '<div class="tg-legend" style="grid-template-columns:repeat(auto-fill,minmax(min(' + columnW + 'px,100%),1fr))">' + legend + '</div>' +
        '<canvas class="tg-cv" data-pane="' + pi + '" style="height:0"></canvas></div>'
      );
    })
    .join('');
  html +=
    '<canvas class="tg-axis" id="tg-axis" style="height:26px"></canvas>' +
    '<div class="tg-cross" id="tg-cross"></div><div class="tg-selbox" id="tg-selbox"></div><div class="tg-tip" id="tg-tip"></div>';
  host.innerHTML = html;
  btGraphSetHeights(host);
  var dpr = window.devicePixelRatio || 1;
  var cw = host.clientWidth - 2; // the card border is 1 px each side; the axis canvas gets the same width and a 1 px margin
  Array.prototype.forEach.call(host.querySelectorAll('canvas'), function (cv) {
    var h = parseFloat(cv.style.height);
    cv.style.width = cw + 'px';
    if (cv.id === 'tg-axis') cv.style.marginLeft = '1px';
    cv.width = Math.round(cw * dpr);
    cv.height = Math.round(h * dpr);
  });
  _btG.width = cw;
  btGraphWireCharts(host);
  btGraphDraw();
}

function btGraphUpdateBar() {
  var r = document.getElementById('tg-range');
  if (!r || !_btG) return;
  r.textContent = btGraphRangeText();
  var preset = document.getElementById('tg-preset');
  if (preset) {
    var presetOpts = btGraphPresetOptionsHtml(); // "Since the update" comes and goes with the shown units
    if (preset.getAttribute('data-opts') !== presetOpts) {
      preset.innerHTML = presetOpts;
      preset.setAttribute('data-opts', presetOpts);
    }
    preset.value = _btG.preset;
  }
  var weekly = _btG.period === 'week';
  ['tg-prev', 'tg-next', 'tg-zin', 'tg-zout'].forEach(function (id) {
    var b = document.getElementById(id);
    if (b) b.disabled = false;
  });
  var ext = btGraphExtentOfView();
  var prev = document.getElementById('tg-prev');
  var next = document.getElementById('tg-next');
  if (ext && prev && next) {
    prev.disabled = _btG.t0 <= ext.first;
    next.disabled = _btG.t1 >= ext.last;
  }
  var host = document.getElementById('tg-charts');
  if (host) host.setAttribute('data-weekly', weekly ? '1' : '0');
}

/* ---- time axis ---- */

function btGraphTimeTicks(v0, v1, maxTicks) {
  var span = v1 - v0;
  var out = [];
  var mins = [1, 5, 15, 30, 60, 120, 180, 360, 720];
  var i;
  var guard = 0;
  for (i = 0; i < mins.length; i++) {
    if (span / (mins[i] * 60000) <= maxTicks) {
      var d = new Date(v0);
      d.setHours(0, 0, 0, 0);
      while (d.getTime() <= v1 && guard++ < 4000) {
        for (var k = 0; k * mins[i] < 1440; k++) {
          var tt = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, k * mins[i]).getTime();
          if (tt >= v0 && tt <= v1) out.push({ t: tt, label: k === 0 ? btGMdy(tt).slice(0, 5) : btGHm(tt), major: k === 0 });
        }
        d.setDate(d.getDate() + 1);
      }
      return out;
    }
  }
  var days = [1, 2, 7, 14];
  for (i = 0; i < days.length; i++) {
    if (span / (days[i] * BT_GRAPH_DAY_MS) <= maxTicks) {
      var dd = new Date(v0);
      dd.setHours(0, 0, 0, 0);
      while (dd.getTime() <= v1 && guard++ < 8000) {
        if (dd.getTime() >= v0) out.push({ t: dd.getTime(), label: btGMdy(dd.getTime()).slice(0, 5), major: dd.getDate() === 1 });
        dd.setDate(dd.getDate() + days[i]);
      }
      return out;
    }
  }
  var months = [1, 3, 6, 12, 24, 60];
  for (i = 0; i < months.length; i++) {
    if (span / (months[i] * 30.4 * BT_GRAPH_DAY_MS) <= maxTicks || i === months.length - 1) {
      var st = new Date(v0);
      var mo = st.getMonth() - (st.getMonth() % months[i]);
      var m = new Date(st.getFullYear(), months[i] >= 12 ? 0 : mo, 1);
      while (m.getTime() <= v1 && guard++ < 8000) {
        if (m.getTime() >= v0)
          out.push({ t: m.getTime(), label: months[i] >= 12 ? '' + m.getFullYear() : BT_G_MON[m.getMonth()] + ' ' + m.getFullYear(), major: m.getMonth() === 0 });
        m = new Date(m.getFullYear(), m.getMonth() + months[i], 1);
      }
      return out;
    }
  }
  return out;
}

function btGraphWeekTicks() {
  var out = [];
  for (var d = 0; d < 7; d++) {
    var t = new Date(2001, 0, 1 + d).getTime();
    out.push({ t: t, label: BT_G_DAY[(d + 1) % 7], major: true });
    out.push({ t: t + 12 * BT_G_HOUR, label: '12:00', major: false });
  }
  return out;
}

/* ---- drawing ---- */

function btGraphYRange(scale, period, w0, w1, v0, v1) {
  var mn = Infinity;
  var mx = -Infinity;
  var common = scale.common ? _btG.common : null; // the zones of an area or a building: the lines of all charts set one range, off-scale values left out
  (common ? common.points : scale.points).forEach(function (p) {
    var s = btGraphSeriesFor(p, period, w0, w1);
    var lo = Math.max(0, btGraphLowerBound(s.t, v0) - 1);
    var hi = Math.min(s.t.length, btGraphLowerBound(s.t, v1 + 1) + 1);
    for (var i = lo; i < hi; i++) {
      var v = s.y[i];
      if (common && (v < common.lo || v > common.hi)) continue;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
  });
  if (mn > mx) return [0, 1];
  if (scale.id === 'percent' && mn >= -0.5 && mx <= 100.5) return [Math.min(0, mn), Math.max(100, mx)];
  if (mx === mn) return [mn - 1, mx + 1];
  var pad = (mx - mn) * 0.08;
  return [mn - pad, mx + pad];
}

/** One series as a step line: per pixel column the first, lowest, highest and last value; held between real samples; a gap is not drawn. */
function btGraphDrawSeries(ctx, s, v0, v1, x0, plotW, yMap, look, span) {
  var t = s.t;
  var y = s.y;
  var n = t.length;
  span.min = Infinity;
  span.max = -Infinity;
  if (!n) return;
  var scale = plotW / (v1 - v0);
  var edge = x0 + plotW;
  var lo = btGraphLowerBound(t, v0);
  var hi = btGraphLowerBound(t, v1 + 1); // first sample after the window
  var preIdx = lo > 0 ? lo - 1 : -1;
  var preY = preIdx >= 0 ? yMap(y[preIdx]) : null;
  ctx.strokeStyle = look.color;
  ctx.fillStyle = look.color;
  ctx.lineWidth = look.width;
  ctx.globalAlpha = look.alpha;
  ctx.setLineDash(look.dash);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  var pen = false;
  var penY = 0;
  var penX = 0;
  var subLen = 0;
  var dots = [];
  function track(px) {
    if (px < span.min) span.min = px;
    if (px > span.max) span.max = px;
  }
  function begin(px, py) {
    ctx.moveTo(px, py);
    pen = true;
    penX = px;
    penY = py;
    subLen = 0;
    track(px);
  }
  function line(px, py) {
    ctx.lineTo(px, py);
    penX = px;
    penY = py;
    subLen++;
    track(px);
  }
  function endSub() {
    if (pen && subLen === 0) dots.push([penX, penY]);
    pen = false;
  }
  var col = null;
  function emit(c, connect) {
    var x = Math.min(edge, Math.max(x0, c.c + 0.5));
    if (connect && !pen && preY !== null) {
      begin(x0, preY);
      preY = null;
    }
    if (!pen || !connect) {
      endSub();
      begin(x, c.first);
    } else {
      line(x, penY);
      line(x, c.first);
    }
    if (c.min !== c.max) {
      if (c.last >= c.first) {
        line(x, c.min);
        line(x, c.max);
      } else {
        line(x, c.max);
        line(x, c.min);
      }
    }
    line(x, c.last);
  }
  var prev = preIdx;
  var connectNext = false;
  for (var i = lo; i < hi; i++) {
    var x = x0 + (t[i] - v0) * scale;
    var cNo = Math.floor(x);
    var yy = yMap(y[i]);
    var valid = prev >= 0 && t[i] - t[prev] <= s.gap;
    if (col && cNo === col.c && valid) {
      if (yy < col.min) col.min = yy;
      if (yy > col.max) col.max = yy;
      col.last = yy;
    } else {
      if (col) emit(col, col.connect);
      col = { c: cNo, first: yy, min: yy, max: yy, last: yy, connect: valid };
    }
    prev = i;
  }
  if (col) emit(col, col.connect);
  // hold to the right edge only when a real sample follows the window and the gap to it is not too long
  if (hi < n && prev >= 0 && t[hi] - t[prev] <= s.gap) {
    if (pen) line(edge, penY);
    else if (preY !== null && lo === hi) {
      begin(x0, preY);
      line(edge, preY);
    }
  }
  endSub();
  ctx.stroke();
  for (var d = 0; d < dots.length; d++) ctx.fillRect(dots[d][0] - 1.5, dots[d][1] - 1.5, 3, 3);
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

/** The line to highlight: the one of the legend entry under the pointer; '' when none. */
function btGraphHighlightKey() {
  return (_btG && _btG.hoverKey) || '';
}

/** Text that fits a length: cut with an ellipsis. */
function btGraphFitText(ctx, text, room) {
  if (ctx.measureText(text).width <= room) return text;
  var cut = text;
  while (cut.length > 1 && ctx.measureText(cut + '\u2026').width > room) cut = cut.slice(0, -1);
  return cut + '\u2026';
}

/**
 * One Y axis: its line, its numbers and its name (turned, outside the numbers). place 0 = left of the plot, 1 = right, 2 = outer left, 3 = outer right.
 * The axis of a scale with one line has the color of that line.
 */
function btGraphDrawYAxis(ctx, scale, place, yOf, top, bot, plotW, hot) {
  var onLeft = place % 2 === 0;
  var out = Math.floor(place / 2) * BT_GRAPH_AXIS_W;
  var x = onLeft ? _btG.plotLeft - out : _btG.plotLeft + plotW + out;
  var toOutside = onLeft ? -1 : 1;
  ctx.globalAlpha = scale.points.length === 1 || hot ? 1 : 0.4;
  ctx.strokeStyle = scale.points.length === 1 ? scale.points[0].color : _btG.theme.text;
  ctx.lineWidth = scale.points.length === 1 ? 2 : 1;
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.lineTo(x, bot);
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.globalAlpha = 1;
  ctx.fillStyle = hot ? _btG.theme.text : _btG.theme.text3;
  ctx.textAlign = onLeft ? 'right' : 'left';
  btNiceTicks(scale.yr[0], scale.yr[1], Math.max(3, Math.min(9, Math.round((bot - top) / 45)))).forEach(function (value) {
    ctx.fillText(btGVal(value), x + toOutside * 6, Math.round(yOf(value)) + 0.5);
  });
  ctx.save();
  ctx.translate(x + toOutside * (BT_GRAPH_AXIS_W - 7), (top + bot) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillText(btGraphFitText(ctx, scale.name, bot - top), 0, 0);
  ctx.restore();
}

function btGraphDrawPane(cv, pane, ticks, w0, w1, v0, v1) {
  var ctx = cv.getContext('2d');
  var dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  var W = cv.width / dpr;
  var H = cv.height / dpr;
  var L = _btG.plotLeft;
  var plotW = W - L - _btG.plotRight;
  var top = 6;
  var bot = H - 6;
  var th = _btG.theme;
  var shown = btGraphShownPoints(pane);
  var lanes = shown.filter(function (p) { return p.kind.binary; });
  var lanesTop = pane.scales.length ? bot - lanes.length * BT_GRAPH_LANE_H : top; // the lanes stand under the lines
  var linesBot = lanes.length ? lanesTop - BT_GRAPH_LANE_GAP : bot;
  var hotKey = btGraphHighlightKey();
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = th.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.font = '10px sans-serif';
  ctx.textBaseline = 'middle';
  function X(tm) {
    return L + ((tm - v0) / (v1 - v0)) * plotW;
  }
  // vertical grid
  ctx.globalAlpha = 0.12;
  ctx.strokeStyle = th.text;
  ctx.lineWidth = 1;
  ticks.forEach(function (tk) {
    var gx = Math.round(X(tk.t)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(gx, top);
    ctx.lineTo(gx, bot);
    ctx.stroke();
  });
  var spans = {};
  var yMaps = {};
  if (lanes.length) {
    var laneH = pane.scales.length ? BT_GRAPH_LANE_H : Math.min(60, (bot - lanesTop) / lanes.length);
    lanes.forEach(function (p, at) {
      var laneTop = lanesTop + at * laneH;
      ctx.globalAlpha = at === 0 && pane.scales.length ? 0.3 : 0.12;
      ctx.beginPath();
      ctx.moveTo(L, Math.round(laneTop) + 0.5);
      ctx.lineTo(L + plotW, Math.round(laneTop) + 0.5);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = th.text3;
      ctx.textAlign = 'right';
      ctx.fillText('on', L - 6, laneTop + 6);
      ctx.fillText('off', L - 6, laneTop + laneH - 6);
      yMaps[p.key] = function (v) {
        return laneTop + laneH - 5 - v * (laneH - 10);
      };
    });
  }
  var axisScales = btGraphAxisScales(pane, hotKey);
  pane.scales.forEach(function (scale) {
    var yOf = function (v) {
      return linesBot - ((v - scale.yr[0]) / (scale.yr[1] - scale.yr[0])) * (linesBot - top);
    };
    scale.points.forEach(function (p) {
      yMaps[p.key] = yOf;
    });
    var place = axisScales.indexOf(scale);
    if (place < 0) return;
    var hot = scale.points.some(function (p) { return p.key === hotKey; });
    btGraphDrawYAxis(ctx, scale, place, yOf, top, linesBot, plotW, hot);
    if (!(hot || (place === 0 && !axisScales.some(function (other) { return other !== scale && other.points.some(function (p) { return p.key === hotKey; }); })))) return;
    // the horizontal grid is the one of the first axis, or of the highlighted line
    ctx.strokeStyle = th.text;
    ctx.globalAlpha = 0.12;
    btNiceTicks(scale.yr[0], scale.yr[1], Math.max(3, Math.min(9, Math.round((linesBot - top) / 45)))).forEach(function (value) {
      var gy = Math.round(yOf(value)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(L, gy);
      ctx.lineTo(L + plotW, gy);
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
  });
  ctx.globalAlpha = 1;
  if (_btG.air && _btG.air.spans && _btG.period !== 'week') btGraphDrawFanOff(ctx, _btG.air.spans, v0, v1, L, plotW, top, bot, th.text); // the time the air handler fan is off, behind the lines
  ctx.save();
  ctx.beginPath();
  ctx.rect(L, top - 2, plotW, bot - top + 4);
  ctx.clip();
  // a highlighted line (legend entry under the pointer) is thick and drawn last; the others are dim
  var inPane = hotKey && shown.some(function (p) { return p.key === hotKey; });
  var drawOrder = inPane ? shown.filter(function (p) { return p.key !== hotKey; }).concat(shown.filter(function (p) { return p.key === hotKey; })) : shown;
  drawOrder.forEach(function (p) {
    var s = btGraphSeriesFor(p, _btG.period, w0, w1);
    var span = { min: Infinity, max: -Infinity };
    var hot = inPane && p.key === hotKey;
    btGraphDrawSeries(ctx, s, v0, v1, L, plotW, yMaps[p.key], { color: p.color, dash: p.dash || [], width: hot ? BT_GRAPH_HOT_WIDTH : 1.5, alpha: inPane && !hot ? BT_GRAPH_DIM_ALPHA : 1 }, span);
    spans[p.key] = span;
  });
  ctx.restore();
  // each lane has its name in the lane, between "on" and "off"
  ctx.textAlign = 'left';
  lanes.forEach(function (p) {
    var middle = (yMaps[p.key](0) + yMaps[p.key](1)) / 2;
    var laneName = btGraphFitText(ctx, btGraphLineName(pane, p), plotW / 2);
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = th.bg;
    ctx.fillRect(L + 4, middle - 6, ctx.measureText(laneName).width + 6, 12);
    ctx.globalAlpha = inPane && p.key !== hotKey ? BT_GRAPH_DIM_ALPHA * 2 : 1;
    ctx.fillStyle = th.text;
    ctx.fillText(laneName, L + 7, middle);
  });
  ctx.globalAlpha = 1;
  pane.updateMarks = [];
  (_btG.period === 'week' ? [] : _btG.updateTimes || []).forEach(function (at) {
    if (at < v0 || at > v1) return; // only when the update is inside the window
    var markX = Math.round(X(at)) + 0.5;
    var label = btGraphUpdateText(at);
    ctx.strokeStyle = th.text;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(markX, top);
    ctx.lineTo(markX, bot);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '11px sans-serif';
    var labelW = ctx.measureText(label).width;
    var onLeft = markX + 4 + labelW > L + plotW; // no room on the right: the label stands left of the line
    var labelX = onLeft ? markX - 4 : markX + 4;
    ctx.textAlign = onLeft ? 'right' : 'left';
    ctx.textBaseline = 'top';
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = th.bg;
    ctx.fillRect(onLeft ? labelX - labelW - 2 : labelX - 2, top + 1, labelW + 4, 15);
    ctx.globalAlpha = 1;
    ctx.fillStyle = th.text;
    ctx.fillText(label, labelX, top + 3);
    ctx.textBaseline = 'middle';
    ctx.font = '10px sans-serif';
    pane.updateMarks.push({ at: at, x: markX, label: label });
  });
  ctx.globalAlpha = 0.3;
  ctx.strokeStyle = th.text;
  ctx.strokeRect(L + 0.5, top + 0.5, plotW, bot - top);
  ctx.globalAlpha = 1;
  pane.spans = spans;
  pane.yMaps = yMaps;
}

function btGraphDrawAxis(ticks, v0, v1) {
  var cv = document.getElementById('tg-axis');
  if (!cv) return;
  var ctx = cv.getContext('2d');
  var dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  var W = cv.width / dpr;
  var H = cv.height / dpr;
  var plotW = W - _btG.plotLeft - _btG.plotRight;
  ctx.clearRect(0, 0, W, H);
  ctx.font = '10px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillStyle = _btG.theme.text;
  var lastRight = -1e9;
  ticks.forEach(function (tk) {
    if (!tk.label) return;
    var x = _btG.plotLeft + ((tk.t - v0) / (v1 - v0)) * plotW;
    var w = ctx.measureText(tk.label).width;
    if (x - w / 2 < lastRight + 6) return;
    ctx.fillText(tk.label, x, H / 2);
    lastRight = x + w / 2;
  });
}

/** Redraw the chart and the time axis. frozen: keep the scales (a drag or a highlight). Records the time of the draw. */
function btGraphDraw(frozen) {
  var host = document.getElementById('tg-charts');
  if (!host || !_btG || !_btG.panes) return;
  var started = performance.now();
  var weekly = _btG.period === 'week';
  var v0 = weekly ? BT_GRAPH_WEEK_REF : _btG.t0;
  var v1 = weekly ? BT_GRAPH_WEEK_REF + 168 * BT_G_HOUR : _btG.t1;
  _btG.v0 = v0;
  _btG.v1 = v1;
  _btG.panes.forEach(function (pane) {
    if (frozen && pane.scales) return;
    pane.scales = btGraphScales(pane);
    pane.scales.forEach(function (scale) { scale.yr = btGraphYRange(scale, _btG.period, _btG.t0, _btG.t1, v0, v1); });
  });
  btGraphSetSides();
  var plotW = _btG.width - _btG.plotLeft - _btG.plotRight;
  var ticks = weekly ? btGraphWeekTicks() : btGraphTimeTicks(v0, v1, Math.max(2, Math.floor(plotW / 90)));
  _btG.ticks = ticks;
  Array.prototype.forEach.call(host.querySelectorAll('canvas.tg-cv'), function (cv) {
    var pane = _btG.panes[parseInt(cv.getAttribute('data-pane'), 10)];
    btGraphDrawPane(cv, pane, ticks, _btG.t0, _btG.t1, v0, v1);
  });
  btGraphDrawAxis(ticks, v0, v1);
  btGraphSyncLegend(host);
  btGraphUpdateBar();
  _btG.lastDrawMs = performance.now() - started;
}

/* ---- mouse: crosshair, drag pan (WebCTRL), shift+drag zoom ---- */

function btGraphValueAt(s, tt, tol) {
  var t = s.t;
  var idx = btGraphLowerBound(t, tt + 1) - 1;
  if (idx < 0) return null;
  var next = idx < t.length - 1 ? t[idx + 1] - t[idx] <= s.gap : false;
  if (next || tt - t[idx] <= tol) return s.y[idx];
  return null;
}

function btGraphXToTime(clientX) {
  var cv = document.querySelector('#tg-charts canvas.tg-cv, #tg-axis');
  var r = cv.getBoundingClientRect();
  var plotW = r.width - _btG.plotLeft - _btG.plotRight;
  return { t: _btG.v0 + ((clientX - r.left - _btG.plotLeft) / plotW) * (_btG.v1 - _btG.v0), plotW: plotW, left: r.left };
}

function btGraphShowCross(host, e) {
  var cross = document.getElementById('tg-cross');
  var tip = document.getElementById('tg-tip');
  var q = btGraphXToTime(e.clientX);
  var hr = host.getBoundingClientRect();
  var xr = e.clientX - q.left - _btG.plotLeft;
  if (xr < 0 || xr > q.plotW || _btG.drag || e.target.closest('.tg-legend')) {
    cross.style.display = 'none';
    tip.style.display = 'none';
    return;
  }
  cross.style.display = 'block';
  cross.style.left = e.clientX - hr.left + 'px';
  var weekly = _btG.period === 'week';
  var tol = ((_btG.v1 - _btG.v0) / q.plotW) * 3;
  var head = weekly ? BT_G_DAY[new Date(q.t).getDay()] + ' ' + btGHm(q.t) : btGFull(q.t);
  var rows = [];
  _btG.panes.forEach(function (pane, paneIndex) {
    var cvPane = host.querySelector('canvas.tg-cv[data-pane="' + paneIndex + '"]');
    var box = cvPane ? cvPane.getBoundingClientRect() : null;
    var inside = box && e.clientY >= box.top && e.clientY <= box.bottom;
    btGraphShownPoints(pane).forEach(function (p) {
      var s = btGraphSeriesFor(p, _btG.period, _btG.t0, _btG.t1);
      var v = btGraphValueAt(s, q.t, tol);
      // distance of the line to the pointer in px: in the chart under the pointer the vertical distance; else far (by the distance of the chart)
      var distance = 1e6 + (box ? Math.min(Math.abs(e.clientY - box.top), Math.abs(e.clientY - box.bottom)) : 0);
      if (inside && v !== null) distance = Math.abs(pane.yMaps[p.key](v) - (e.clientY - box.top));
      if (v === null) distance += 1e9;
      rows.push({ distance: distance, order: rows.length, html: '<div>' + btGraphSwatch(p) + _escHtml(btGraphLineName(pane, p)) + ': <b>' + btGVal(v) + '</b></div>' });
    });
  });
  // one unit: all its lines that fit the window; several units: the nearest lines
  var most = _btG.showUnit ? BT_GRAPH_TIP_ROWS : Math.max(BT_GRAPH_TIP_ROWS, Math.floor((window.innerHeight - 60) / 17));
  var hidden = Math.max(0, rows.length - most);
  if (hidden) rows = rows.sort(function (a, b2) { return a.distance - b2.distance || a.order - b2.order; }).slice(0, most);
  tip.innerHTML = '<div style="margin-bottom:3px;color:var(--text3);">' + head + '</div>' + rows.map(function (row) { return row.html; }).join('') +
    (hidden ? '<div style="color:var(--text3);">and ' + hidden + ' more</div>' : '');
  tip.style.display = 'block';
  var tw = tip.offsetWidth;
  var th = tip.offsetHeight;
  var left = e.clientX - hr.left + 14;
  if (left + tw > hr.width) left = e.clientX - hr.left - tw - 14;
  tip.style.left = Math.max(0, left) + 'px';
  // never out of the window: below the pointer when it fits, else above it, else pinned to the bottom edge
  var viewTop = e.clientY + 14;
  if (viewTop + th > window.innerHeight - 6) viewTop = e.clientY - th - 14;
  viewTop = Math.max(6, Math.min(viewTop, window.innerHeight - th - 6));
  tip.style.top = viewTop - hr.top + 'px';
}

/** The legend entries: the pointer on one highlights its line; a click hides the line, and the next click shows it again. */
function btGraphWireLegend(host) {
  host.onmouseover = function (e) {
    var entry = e.target.closest ? e.target.closest('.tg-leg') : null;
    var key = (entry && entry.getAttribute('data-key')) || '';
    if ((_btG.hoverKey || '') === key) return;
    _btG.hoverKey = key;
    btGraphDraw(true);
  };
  host.onclick = function (e) {
    if (!e.target.closest) return;
    var entry = e.target.closest('.tg-leg[data-key]');
    if (entry) {
      var key = entry.getAttribute('data-key');
      if (_btG.hidden[key]) delete _btG.hidden[key];
      else _btG.hidden[key] = true;
    } else if (e.target.closest('.tg-showall')) _btG.hidden = {};
    else return;
    btGraphDraw(false); // the scales follow the lines that are shown
  };
  _btG.hoverKey = '';
}

/**
 * The state of the legend entries after a draw: tg-leg-on = the highlighted line, tg-leg-off = a hidden line, "no values here" = a line with no sample in the
 * window that is shown. "Show all lines" stands there while a line is hidden.
 */
function btGraphSyncLegend(host) {
  var spans = {};
  _btG.panes.forEach(function (pane) { Object.assign(spans, pane.spans); });
  Array.prototype.forEach.call(host.querySelectorAll('.tg-leg[data-key]'), function (entry) {
    var key = entry.getAttribute('data-key');
    entry.classList.toggle('tg-leg-on', key === btGraphHighlightKey());
    entry.classList.toggle('tg-leg-off', !!_btG.hidden[key]);
    entry.querySelector('.tg-novalues').hidden = !spans[key] || isFinite(spans[key].min);
  });
  Array.prototype.forEach.call(host.querySelectorAll('.tg-showall'), function (button) {
    button.hidden = !Object.keys(_btG.hidden).length;
  });
}

function btGraphWireCharts(host) {
  btGraphWireLegend(host);
  host.onmousemove = function (e) {
    if (!_btG.drag) btGraphShowCross(host, e);
  };
  host.onmouseleave = function () {
    if (_btG.hoverKey) {
      _btG.hoverKey = ''; // the pointer left the charts and the legend: the highlight of a legend entry ends
      btGraphDraw(true);
    }
    if (_btG.drag) return;
    document.getElementById('tg-cross').style.display = 'none';
    document.getElementById('tg-tip').style.display = 'none';
  };
  host.onmousedown = function (e) {
    var cv = e.target.closest ? e.target.closest('canvas.tg-cv') : null;
    if (!cv || e.button !== 0 || _btG.period === 'week') return;
    e.preventDefault();
    var q = btGraphXToTime(e.clientX);
    _btG.drag = { mode: e.shiftKey ? 'zoom' : 'pan', x: e.clientX, t0: _btG.t0, t1: _btG.t1, tStart: q.t, plotW: q.plotW, left: q.left };
    document.getElementById('tg-cross').style.display = 'none';
    document.getElementById('tg-tip').style.display = 'none';
    if (_btG.drag.mode === 'pan') cv.classList.add('tg-drag');
    document.addEventListener('mousemove', btGraphDragMove, true);
    document.addEventListener('mouseup', btGraphDragEnd, true);
  };
}

function btGraphDragMove(e) {
  var d = _btG && _btG.drag;
  if (!d) return;
  var host = document.getElementById('tg-charts');
  if (d.mode === 'zoom') {
    var box = document.getElementById('tg-selbox');
    var hr = host.getBoundingClientRect();
    var a = Math.min(d.x, e.clientX);
    var b = Math.max(d.x, e.clientX);
    box.style.display = 'block';
    box.style.left = a - hr.left + 'px';
    box.style.width = b - a + 'px';
    d.xNow = e.clientX;
    return;
  }
  var dt = (-(e.clientX - d.x) * (d.t1 - d.t0)) / d.plotW;
  btGraphSetWindow(d.t0 + dt, d.t1 + dt);
  if (!_btG.raf) {
    _btG.raf = requestAnimationFrame(function () {
      _btG.raf = 0;
      var t = performance.now();
      btGraphDraw(true); // y axes stay as they were at mouse-down
      _btG.frames.push(performance.now() - t);
      if (_btG.frames.length > 200) _btG.frames.shift(); // keep the last 200 frame times only
    });
  }
}

function btGraphDragEnd(e) {
  var d = _btG && _btG.drag;
  document.removeEventListener('mousemove', btGraphDragMove, true);
  document.removeEventListener('mouseup', btGraphDragEnd, true);
  if (!d) return;
  _btG.drag = null;
  var box = document.getElementById('tg-selbox');
  if (box) box.style.display = 'none';
  Array.prototype.forEach.call(document.querySelectorAll('.tg-cv'), function (cv) {
    cv.classList.remove('tg-drag');
  });
  if (_btG.raf) {
    cancelAnimationFrame(_btG.raf);
    _btG.raf = 0;
  }
  if (d.mode === 'zoom') {
    var xe = e.clientX;
    if (Math.abs(xe - d.x) >= 5) {
      var q0 = (Math.min(d.x, xe) - d.left - _btG.plotLeft) / d.plotW;
      var q1 = (Math.max(d.x, xe) - d.left - _btG.plotLeft) / d.plotW;
      var w = _btG.t1 - _btG.t0;
      btGraphSetWindow(_btG.t0 + Math.max(0, q0) * w, _btG.t0 + Math.min(1, q1) * w);
    }
  }
  btGraphDraw(false);
}

/** What the graph shows now (for the test and for support): window, y ranges, where each line was drawn. */
function btGraphState() {
  if (!_btG) return null;
  var cv = document.querySelector('#tg-charts canvas.tg-cv');
  return {
    t0: _btG.t0,
    t1: _btG.t1,
    v0: _btG.v0,
    v1: _btG.v1,
    period: _btG.period,
    preset: _btG.preset,
    scope: _btG.scope,
    summary: (document.getElementById('tg-sum') || { innerText: '' }).innerText,
    selected: Object.keys(_btG.selected),
    points: _btG.points.map(function (p) {
      return { key: p.key, name: p.name, unit: p.unit, projId: p.projId, bldgId: p.bldgId, n: p.n, first: p.first, last: p.last, kind: p.kind.id, group: p.kind.group, setpoint: !!p.kind.setpoint, remote: !!p.remote };
    }),
    panes: (_btG.panes || []).map(function (pn) {
      return {
        label: pn.label,
        common: !!pn.common,
        mixed: !!pn.mixed,
        scales: (pn.scales || []).map(function (scale) { return { id: scale.id, name: scale.name, yr: scale.yr, keys: scale.points.map(function (p) { return p.key; }) }; }),
        series: pn.points.map(function (p) {
          var sp = (pn.spans || {})[p.key] || {};
          return { key: p.key, xMin: sp.min, xMax: sp.max, color: p.color, dash: p.dashCss || '', lane: !!p.kind.binary, hidden: !!_btG.hidden[p.key] };
        }),
      };
    }),
    axes: _btG.axisCount,
    plot: cv ? { left: _btG.plotLeft, width: cv.getBoundingClientRect().width - _btG.plotLeft - _btG.plotRight } : null,
    lastDrawMs: _btG.lastDrawMs,
    frames: _btG.frames.slice(),
    loadMs: _btG.loadMs,
    rangeText: btGraphRangeText(),
  };
}

var _btGraphResizeTimer = null;
if (typeof window.addEventListener === 'function') window.addEventListener('resize', function () {
  clearTimeout(_btGraphResizeTimer);
  _btGraphResizeTimer = setTimeout(function () {
    var chartsEl = document.getElementById('tg-charts');
    if (_btG && chartsEl && chartsEl.clientWidth > 0) btGraphBuildCharts();
  }, 150);
});

/* ── PHASE 4 DISPATCH PATCH ──────────────────────────────────────────────────
   Phase 2's btRenderSubtabContent only handles 'health' and 'faults'.
   Phase 3 and Phase 4 add tabs but cannot modify Phase 2's function.
   This patch wraps btRenderSubtabContent so that unknown tab ids are
   delegated to btPhase3RenderTab and btPhase4RenderTab before falling
   through.  It also patches btRenderView to call btPhase4RegisterTab()
   after building the subtab bar so the Bill Correlation button appears.

   The patch executes immediately at script parse time via an IIFE.
   ─────────────────────────────────────────────────────────────────────────── */
(function () {
  // Wrap btRenderSubtabContent to delegate Phase 3 + Phase 4 tabs
  var _origRenderSubtabContent = btRenderSubtabContent;
  btRenderSubtabContent = function (tab, basData, projId) {
    // Phase 4: Bill Correlation
    if (tab === 'billcorr') {
      btRenderBillCorrelation();
      return;
    }
    // Phase 3: Timeline and OAT Chart. They draw into #bt-analysis-body for one unit: the unit chosen in the header, else the first unit.
    if (tab === 'timeline' || tab === 'oat') {
      var bodyEl = document.getElementById('bt-subtab-body');
      var bldgNow = ((basData && basData.buildings) || {})[_btSelBldg];
      var unitIds = bldgNow ? Object.keys(bldgNow.equipment || {}) : [];
      var unit = _btSelEquip && unitIds.indexOf(_btSelEquip) >= 0 ? _btSelEquip : unitIds[0] || '';
      window._btActiveEquip = { projId: projId, bldgId: _btSelBldg, equipTag: unit };
      if (bodyEl) {
        bodyEl.innerHTML =
          (unitIds.length > 1 && !_btSelEquip
            ? '<div id="bt-analysis-unit" style="padding:10px 20px 0;font-size:12px;color:var(--text3);">Showing ' + _escHtml(unit) + '. Choose a unit in the header to show another.</div>'
            : '') + '<div id="bt-analysis-body"></div>';
      }
      if (typeof btPhase3RenderTab === 'function' && btPhase3RenderTab(tab)) return;
    }
    // Trend Graph: PulseForge trend samples of the building
    if (tab === 'graph') {
      btRenderTrendGraph(projId);
      return;
    }
    // Savings estimates of the building
    if (tab === 'savings') {
      var savEl = document.getElementById('bt-subtab-body');
      if (savEl) savEl.innerHTML = btRenderSavingsPanel(projId, _btSelBldg);
      return;
    }
    // Fall through to Phase 2 handler
    _origRenderSubtabContent(tab, basData, projId);
  };

  // Wrap btRenderView to register Phase 3 + Phase 4 tabs after the bar renders
  var _origRenderView = btRenderView;
  btRenderView = function (projId) {
    _origRenderView(projId);
    if (typeof btPhase4RegisterTab === 'function') btPhase4RegisterTab();
  };
})();
