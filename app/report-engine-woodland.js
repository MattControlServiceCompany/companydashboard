// -----------------------------------------------------------------------
// report-engine-woodland.js
//
// Baseline + BAS Savings Report (7 logical pages) for ONE building with BAS setpoint
// savings options (A/B/C) stored as savings measures. Self-contained report type
// (data._woodland = true), built entirely on the existing rptPage()/.rpt-page markup so the
// generic downloadReportPdf() / exportReportToDocx() (app/report-engine.js) work with ZERO
// changes. A fourth export surface, the client-B xlsx exporter(), is added here (ExcelJS,
// one sheet per page).
//
// Rebuild (2026-09-22): every page REUSES the site's own components and is sourced from the
// selected building's OWN data — no building-specific constants remain in this file.
//  - Page 3 Baseline Summary = rptBuildBaselineDataTable() (app/report-engine.js), the SAME
//    "Building Baseline Data" table (stats strip incl. Site EUI + monthly grid + Annual row)
//    the standard report's per-building summary page renders, fed by collectReportData()'s
//    b.baselineMaps (the site path).
//  - Page 4 HVAC load = the electric regression's CDD coefficient (Page 2) x monthly CDD
//    (cooling kWh) vs gas energy (heating), presented as a stats strip + monthly table like the
//    site's HVAC Load Estimation tab. Documented fallback when the regression has no CDD term.
//  - Page 5 setpoints = Equipment Matrix rows for this building (emLoadMatrix +
//    emGetNormalizedPoints) as a dense per-zone table; documented one-sentence fallback when the
//    project has no Equipment Matrix rows for the building.
//  - Rates / install cost = the source savings measure's own m.rates (kwhSummer/kwhWinter,
//    kwSummer/kwWinter, gasSummer/gasWinter with thermRate fallback).
//
// Data sources (read-only, one source feeds all 4 surfaces):
//  - Raw bills:       building.meters[].bills[]   (Electric + Gas meters)
//  - Baseline window: meter.baseline.months (12 'YYYY-MM' strings) / meter._reg (OLS regression)
//  - Weather:         wddLoadCache(building.zip) — {ym, hdd, cdd, avgTemp}[]
//  - Site baseline:   collectReportData(projId, [buildingId]) -> buildings[0].baselineMaps
//  - Savings A/B/C:   project.savingsData.measures[] filtered to this building
//                      (kwh[]=cooling kWh saved, kw[]=demand kW saved, gas[]=heating therms
//                      saved — monthly, Jan..Dec — the BAS savings-model output)
//  - Zone setpoints:  en_eqmatrix_<projId> rows whose building name matches (case-insensitive)
//
// Savings dollar formula (per Coordinator's audit): (quantity saved) x SEASONAL MARGINAL rate,
// monthly, then summed — never a blended rate, never a raw dollar delta. Summer = seasonOfMonth (SEASON_TABLE)
// (Jun-Sep, app/energy-savings.js), the same bucket the Energy Savings matrix uses.
// -----------------------------------------------------------------------

var WOODLAND_MO_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
var WOODLAND_MO_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// The names of setpoint options in a sentence: "Option B and Option C", or short "Options B and C".
function _wdOptionNames(options, short) {
  var names = options.map(function (o) { return short ? o.letter : 'Option ' + o.letter; });
  var list = names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0];
  return short ? (names.length > 1 ? 'Options ' : 'Option ') + list : list;
}
// Why the options of the comparison page differ. The words follow the typed setpoints: from the first option to the last the occupied heating setpoint goes up (fewer Therms saved)
// or down (more Therms saved), and the occupied cooling setpoint goes up (more cooling saved) or down (less). Setpoints with no one direction get the general rule.
function _wdOptionsDifference(options) {
  if (options.length < 2) return '';
  var direction = function (field) {
    var signs = options.slice(1).map(function (o, i) { return Math.sign(o[field] - options[i][field]); });
    return signs.every(function (sign) { return sign === signs[0]; }) ? signs[0] : null;
  };
  var heat = direction('heatSP'), cool = direction('coolSP');
  var heatText = {
    '1': 'Each option that raises the occupied heating setpoint further adds more occupied-hours heating energy, which is subtracted from the fixed annual unoccupied setback savings and reduces the net heating Therms saved; ',
    '-1': 'Each option that lowers the occupied heating setpoint further saves more occupied-hours heating energy, which is added to the fixed annual unoccupied setback savings and increases the net heating Therms saved; ',
    '0': 'The occupied heating setpoint is the same in every option, so the net heating Therms saved are the same; ',
  }[heat] || 'A higher occupied heating setpoint adds occupied-hours heating energy and reduces the net heating Therms saved, and a lower one increases them; ';
  var coolText = {
    '1': 'each option that raises the occupied cooling setpoint further increases cooling energy and demand savings. ',
    '-1': 'each option that lowers the occupied cooling setpoint further reduces cooling energy and demand savings. ',
    '0': 'the occupied cooling setpoint is the same in every option, so the cooling energy and demand savings are the same. ',
  }[cool] || 'a higher occupied cooling setpoint increases cooling energy and demand savings, and a lower one reduces them. ';
  var others = _wdOptionNames(options.slice(1)), save = options.length > 2 ? ' below save ' : ' below saves ';
  var why = heat && cool
    ? 'That is why ' + others + save + (heat > 0 ? 'fewer' : 'more') + ' heating Therms than Option ' + options[0].letter + ' while saving ' + (cool > 0 ? 'more cooling kWh and more demand kW. ' : 'less cooling kWh and less demand kW. ')
    : '';
  return heatText + coolText + why;
}
// -----------------------------------------------------------------------
// WD_TEXT — the ONE source of every narrative sentence in this report (2026-09-22). The HTML
// pages AND the client-B xlsx exporter() both read from here, so the client sees identical
// wording on every surface and a wording change is made exactly once. Every function takes
// the values it prints; nothing here is ever a placeholder — the report is blocked by
// wdCheckReportInputs() before any page renders when an input is missing.
// -----------------------------------------------------------------------
var WD_TEXT = {
  billsIntro: function (start, end) {
    return (
      "The building's utility use and cost for the 12-month baseline period, " +
      start +
      ' through ' +
      end +
      '. Electric cost is shown separately for energy (kWh) and demand (peak kW), with the effective rate for each: Energy $/kWh is the energy charge only; Demand $/kW is the demand charge only. Natural gas is shown in therms with its effective rate.'
    );
  },
  demandFloorNote: function (demandFloorKw) {
    return (
      'This utility bills a minimum demand of ' +
      _wdN(demandFloorKw, 0) +
      " kW: in any month the building's actual peak demand falls below that minimum, Billed kW is set to " +
      _wdN(demandFloorKw, 0) +
      ' kW rather than the lower actual reading.'
    );
  },
  baselineIntro: function (start, end) {
    return (
      'The 12-month baseline period for this building is ' +
      start +
      ' through ' +
      end +
      ", the most recent full year of billing available. Each month's expected electric use is adjusted for that month's actual heating degree days (HDD) and cooling degree days (CDD), so the baseline reflects typical weather rather than one specific year's conditions. Calendar Days below is the number of days in each calendar month, used to scale the regression; the Raw Utility Bill Data page shows each month's Billing Days, the utility's own meter-read cycle, which runs on a different schedule and does not match the calendar month exactly."
    );
  },
  gasBaseline:
    "The natural gas baseline is the building's 12 billed therm totals for the period. Gas use follows heating demand; no weather adjustment is applied to the gas baseline.",
  summaryIntro: function (start, end) {
    return (
      "A 12-month summary of the building's energy use, demand, and cost for the baseline period (" +
      start +
      ' – ' +
      end +
      '). Monthly electric use, gas use, and demand are the billed values for each month; the annual demand figures (Metered kW, Billed kW) are the total of the 12 monthly values. Electric energy and demand costs are shown separately with their own rates, and the summary includes Site Energy Use Intensity (in kBtu per square foot per year) for benchmarking.'
    );
  },
  summaryFootnote: function (sqft) {
    return (
      'Square footage (' +
      _wdN(sqft, 0) +
      ' SF) is the figure on file for this building. Metered kW is the actual peak demand recorded by the meter each month; Billed kW is the demand the utility charged for that month. Site Energy Use Intensity (kBtu/SF) = annual energy in kBtu (electric kWh × ' + KBTU_PER_KWH + ' + gas Therms × ' + KBTU_PER_THERM + ') ÷ square feet; Electric Use / SF (kWh) = annual electric kWh ÷ square feet; Utility Cost / SF = annual total utility cost ÷ square feet. The Energy $/kWh figures above are the energy charge only; Blended Electric Rate ($/kWh) combines energy and demand charges into one figure and is higher than the energy-only rate — the two are different measures of electric cost and are not interchangeable.'
    );
  },
  hvacTitle: 'HVAC Cooling & Heating Load',
  hvacIntro:
    "The building's heating and cooling loads, derived from a full year of billing by the baseload method. The baseload is the average of the three lowest months. Electric use above it is cooling; gas use above the gas baseload is heating. Heating and cooling are compared on one common energy scale (kBtu: Therms × " + KBTU_PER_THERM + ", kWh × " + KBTU_PER_KWH + ") so their relative shares of the building's HVAC load can be seen side by side.",
  hvacElecHeatNote: 'Electric heating is not separated by the baseload method.',
  hvacNoSplit:
    "Cooling load could not be separated from this building's overall electric use by the baseload method (it needs at least six months of billing), so no cooling / heating split is shown below. The annual totals above are this building's billed baseline values.",
  zoneFallback:
    'Zone-level setpoint data is not available for this building; the setpoints below are building-wide targets.',
  zonesListed: function (nZones, plural) {
    return (
      "Current setpoints for each of the building's " +
      nZones +
      ' zones are listed on the preceding sheet' +
      (plural ? 's' : '') +
      '; the targets below apply building-wide.'
    );
  },
  basGlossary:
    "The building's Building Automation System (BAS) is the control system that runs this building's heating and cooling schedules and setpoints; the pages that follow calculate the savings from changing its occupied setpoints.",
  methodIntro: function (letter, heatSP, coolSP) {
    return (
      'The current and proposed occupied setpoints for each option, the seasonal rates used to value the savings, and the calculation method, worked in full for Option ' +
      letter +
      ' (' +
      heatSP +
      '°F / ' +
      coolSP +
      '°F) in the section that follows. Options B and C follow the identical calculation method with their own setpoints and rates, summarized on the Savings Options Comparison page.'
    );
  },
  ratesNote: function (letter) {
    return (
      'Option ' +
      letter +
      "'s seasonal utility rates are shown below. Savings are valued at the seasonal marginal rate each month, then summed for the year — not a single blended rate. Options B and C use these same seasonal rates unless a different rate is entered specifically for that option."
    );
  },
  ratesTitle: function (letter) {
    return 'Seasonal Marginal Rates (Option ' + letter + ')';
  },
  actuatorCoverage: function (cfg) {
    var excluded = Math.max(0, (parseFloat(cfg.zonesTotal) || 0) - (parseFloat(cfg.zonesActive) || 0));
    return (
      'This savings calculation applies to the ' +
      _wdN(cfg.zonesActive, 0) +
      ' of ' +
      _wdN(cfg.zonesTotal, 0) +
      ' zones in this building with a heating and cooling actuator. The remaining ' +
      _wdN(excluded, 0) +
      ' zone' +
      (excluded === 1 ? '' : 's') +
      ' do not have a heating and cooling actuator and are not included in this savings calculation; changing their setpoints would not change their energy use.'
    );
  },
  // The savings basis — every number is the building's own stored input (wdCheckReportInputs
  // blocks the report when any is missing), never a literal.
  basis: function (cfg) {
    return (
      'Basis: a ' +
      _wdN(cfg.pctPerDegF, 1) +
      '% change in HVAC energy per 1°F of occupied setpoint change, applied to the occupied-hours share of the baseline heating (' +
      _wdN(cfg.occHeatSharePct, 0) +
      '%) and cooling (' +
      _wdN(cfg.occCoolSharePct, 0) +
      '%) energy for the ' +
      _wdN(cfg.zonesActive, 0) +
      ' of ' +
      _wdN(cfg.zonesTotal, 0) +
      ' zones with a heating and cooling actuator. Current occupied setpoints are ' +
      _wdN(cfg.curOccHeat, 0) +
      '°F heating / ' +
      _wdN(cfg.curOccCool, 0) +
      '°F cooling. Unoccupied setback savings of ' +
      _wdN(cfg.unoccNetTherms, 0) +
      ' Therms per year are included in every option. Demand savings apply the cooling reduction to billed demand above the ' +
      _wdN(cfg.demandFloorKw, 0) +
      " kW minimum in the summer months. The monthly heating therms, cooling kWh, and demand kW saved below apply this basis to the building's own monthly baseline. The percent-per-degree factor, the occupied-hours shares, the actuator zone count, and the unoccupied setback total are this building's own BAS control settings and engineering inputs for this savings calculation. The unoccupied setback Therms are divided across the 12 months in proportion to each month's own heating load above the building's summer baseload — a cold-weather month with a large heating load receives a large share, and a summer month with no heating load receives none."
    );
  },
  clientShareLabel: function (cfg) {
    return 'Client share (' + _wdN(cfg.clientSharePct, 0) + '%)';
  },
  cscShareLabel: function (cfg) {
    return 'CSC share (' + _wdN(100 - cfg.clientSharePct, 0) + '%)';
  },
  clientShareHdr: function (cfg) {
    return 'Client Share (' + _wdN(cfg.clientSharePct, 0) + '%)';
  },
  cscShareHdr: function (cfg) {
    return 'CSC Share (' + _wdN(100 - cfg.clientSharePct, 0) + '%)';
  },
  sharedSavings: function (cfg) {
    return (
      'Shared-savings structure: ' +
      _wdN(cfg.clientSharePct, 0) +
      '% of the annual dollars saved to the client and ' +
      _wdN(100 - cfg.clientSharePct, 0) +
      '% to CSC (Control Service Company).'
    );
  },
  optionsIntro: function (cfg) {
    return (
      'Projected annual savings from an occupied-setpoint change, based on a full year of billing and weather data. Each option sets a building-wide occupied heating and cooling setpoint; savings are valued at the seasonal marginal utility rate each month, then summed for the year. The shared-savings split is ' +
      _wdN(cfg.clientSharePct, 0) +
      '% to the client and ' +
      _wdN(100 - cfg.clientSharePct, 0) +
      '% to CSC of the annual dollars saved. ' +
      _wdOptionsDifference(cfg.options) +
      'Demand kW Saved is the sum of the summer months’ billed-demand reductions (see the sample calculations below each row), representing total demand-charge impact across the summer billing months rather than a single peak kW value. Option A’s full month-by-month calculation, with the method spelled out for every line, is shown on the preceding page' +
      (cfg.options.length > 1 ? '; ' + _wdOptionNames(cfg.options.slice(1), true) + ' follow' + (cfg.options.length === 2 ? 's' : '') + ' the same method with ' + (cfg.options.length === 2 ? 'its' : 'their') + ' own setpoints and rates.' : '.')
    );
  },
  chartsIntro: function (cfg) {
    return (
      'Side-by-side comparison of the setpoint options: annual dollar savings by end use, and the shared-savings split (' +
      _wdN(cfg.clientSharePct, 0) +
      '% client / ' +
      _wdN(100 - cfg.clientSharePct, 0) +
      '% CSC).'
    );
  },
  hvacShares: function (h) {
    return (
      'Cooling kWh = billed kWh above the electric baseload (' +
      _wdN(h.baseloadElec) +
      ' kWh per month, the average of the three lowest months). ' +
      (h.baseloadGas != null
        ? 'Gas heating Therms = billed Therms above the gas baseload (' +
          _wdN(h.baseloadGas, 1) +
          ' Therms per month, the average of the three lowest months). '
        : '') +
      'HVAC load shares are on one kBtu basis (Therms × ' +
      KBTU_PER_THERM +
      ', kWh × ' +
      KBTU_PER_KWH +
      '), each divided by gas heating + cooling energy: gas heating ' +
      _wdN(h.gasHeatTherms, 1) +
      ' Therms × ' +
      KBTU_PER_THERM +
      ' = ' +
      _wdN(h.gasHeatTherms * KBTU_PER_THERM) +
      ' kBtu; cooling ' +
      _wdN(h.coolKwh) +
      ' kWh × ' +
      KBTU_PER_KWH +
      ' = ' +
      _wdN(h.coolKwh * KBTU_PER_KWH) +
      ' kBtu — gas heating share ' +
      h.heatPct.toFixed(1) +
      '%, cooling share ' +
      h.coolSharePct.toFixed(1) +
      '%. Non-cooling kWh = billed kWh − cooling kWh (lighting, plug loads, fans, and other year-round use). ' +
      'Cooling Share of Electric Use (' +
      h.coolPct.toFixed(1) +
      '%) divides cooling kWh by all billed electric kWh; Cooling Share of HVAC Load (' +
      h.coolSharePct.toFixed(1) +
      '%) divides the same cooling kWh by total HVAC load on the kBtu basis above. The two answer different questions — one electric-only, one whole-building HVAC — and are not directly comparable. ' +
      WD_TEXT.hvacElecHeatNote
    );
  },
};

// -----------------------------------------------------------------------
// Savings inputs (2026-09-22) — stored per building on project.savingsData.basSetpoint[bldgId]
// and edited in the report's own Inputs dialog (wdOpenReportInputs). Nothing the savings pages
// print is a constant: setpoint options, % per °F basis, occupied-hours shares, actuator zone
// count, unoccupied setback therms, demand billing floor, seasonal rates, and the shared-
// savings split all live here. "Save & Compute" writes each option's monthly kWh/kW/Therms
// saved into an Energy Savings measure (m.basOption) — the same store every other savings view
// reads — so the report and the matrix always agree.
// -----------------------------------------------------------------------
var WD_CFG_FIELDS = [
  { key: 'curOccHeat', label: 'Current occupied heating setpoint (°F)', step: 1 },
  { key: 'curOccCool', label: 'Current occupied cooling setpoint (°F)', step: 1 },
  { key: 'pctPerDegF', label: '% HVAC energy change per 1°F', step: 0.1, min: 0.01 },
  { key: 'occHeatSharePct', label: 'Occupied-hours share of heating (%)', step: 1, min: 0, max: 100 },
  { key: 'occCoolSharePct', label: 'Occupied-hours share of cooling (%)', step: 1, min: 0, max: 100 },
  { key: 'zonesTotal', label: 'Zones with room setpoints (count)', step: 1, min: 1 },
  { key: 'zonesActive', label: 'Zones with a heating/cooling actuator (count)', step: 1, min: 1 },
  { key: 'unoccNetTherms', label: 'Unoccupied setback savings (net Therms/Year)', step: 1, min: 0 },
  { key: 'demandFloorKw', label: 'Utility minimum billed demand (kW, 0 if none)', step: 1, min: 0 },
  { key: 'clientSharePct', label: 'Client share of savings (%)', step: 1, min: 0, max: 100 },
];
var WD_RATE_FIELDS = [
  { key: 'kwhSummer', label: 'Electric energy $/kWh — Summer (Jun–Sep)', step: 0.0001 },
  { key: 'kwhWinter', label: 'Electric energy $/kWh — Winter (Oct–May)', step: 0.0001 },
  { key: 'kwSummer', label: 'Electric demand $/kW — Summer', step: 0.001 },
  { key: 'kwWinter', label: 'Electric demand $/kW — Winter', step: 0.001 },
  { key: 'gasSummer', label: 'Gas $/Therm — Summer (Jun–Sep)', step: 0.001 },
  { key: 'gasWinter', label: 'Gas $/Therm — Winter (Oct–May)', step: 0.001 },
];

function _wdCfgStore(p) {
  if (!p.savingsData) p.savingsData = { measures: [], blRates: {} };
  if (!p.savingsData.basSetpoint) p.savingsData.basSetpoint = {};
  return p.savingsData.basSetpoint;
}
function _wdGetCfg(p, bldgId) {
  // READ: never attaches an empty savingsData / basSetpoint to the project (191c5db9). _wdSaveCfg is the write path (_wdCfgStore).
  var store = p.savingsData && p.savingsData.basSetpoint;
  var saved = (store && store[bldgId]) || null;
  if (!saved) return null;
  // Every number of the inputs is read as a number: the values go into the pages. (The rates are only priced, and the input form escapes them.)
  var clean = Object.assign({}, saved);
  WD_CFG_FIELDS.forEach(function (f) {
    if (f.key in clean) clean[f.key] = _wdNumOrNull(clean[f.key]);
  });
  if (!Array.isArray(saved.options)) return clean;
  return Object.assign(clean, {
    options: saved.options.map(function (o) {
      return Object.assign({}, o, { letter: _wdOptionLetter(o.letter), heatSP: _wdNumOrNull(o.heatSP), coolSP: _wdNumOrNull(o.coolSP) });
    }),
  });
}
// The letter of a setpoint option: one letter A to Z, else empty (then the input check names it). The letter and the setpoints go into the page, so no other text gets through.
function _wdOptionLetter(value) {
  var letter = String(value == null ? '' : value).trim().toUpperCase();
  return /^[A-Z]$/.test(letter) ? letter : '';
}
// Form prefill for a building with no saved inputs yet — planning defaults for the basis
// fields, the building's own billed rates for the rate fields, and detection of a repeated
// minimum billed kW as the demand floor. Site-specific counts/setpoints start blank so the
// user must enter them; nothing here reaches a report until it is saved.
function _wdDefaultCfg(projId, bldgId) {
  var cfg = {
    curOccHeat: null,
    curOccCool: null,
    pctPerDegF: 4,
    occHeatSharePct: 38,
    occCoolSharePct: 90,
    zonesTotal: null,
    zonesActive: null,
    unoccNetTherms: null,
    demandFloorKw: 0,
    clientSharePct: 70,
    rates: {},
    options: [
      { letter: 'A', heatSP: null, coolSP: null },
      { letter: 'B', heatSP: null, coolSP: null },
      { letter: 'C', heatSP: null, coolSP: null },
    ],
  };
  var b = typeof getUDBldg === 'function' ? getUDBldg(projId, bldgId) : null;
  var def = computeSeasonalBldgRates(projId, bldgId);
  var defRates = {};
  WD_RATE_FIELDS.forEach(function (f) {
    defRates[f.key] = parseFloat(def[f.key]) || 0;
  });
  writeRateSet(cfg, 'rates', defRates, projId, bldgId, 'setpoint report default rates');
  if (b) {
    var elecM = (b.meters || []).find(function (m) {
      return m.commodity === 'Electric';
    });
    var bl = _wdBuildMeterBaseline(elecM);
    if (bl) {
      var kws = bl.rows.map(function (r) {
        return parseBillNumberOrZero(r.bill.billedKW) || parseBillNumberOrZero(r.bill.demandKW);
      });
      var minKw = Math.min.apply(null, kws);
      var repeats = kws.filter(function (v) {
        return v === minKw;
      }).length;
      if (minKw > 0 && repeats >= 2) cfg.demandFloorKw = minKw;
    }
    var zones = _wdLoadZoneSetpoints(projId, b.name);
    if (zones.length) {
      cfg.zonesTotal = zones.length;
      cfg.zonesActive = zones.length;
      var mode = function (key) {
        var counts = {};
        zones.forEach(function (z) {
          if (z[key] != null) counts[z[key]] = (counts[z[key]] || 0) + 1;
        });
        var best = null;
        Object.keys(counts).forEach(function (k) {
          if (best == null || counts[k] > counts[best]) best = k;
        });
        return best == null ? null : parseFloat(best);
      };
      cfg.curOccHeat = mode('occHeat');
      cfg.curOccCool = mode('occCool');
    }
  }
  return cfg;
}
function _wdSaveCfg(projId, bldgId, cfg) {
  var p = projects.find(function (x) {
    return x.id === projId;
  });
  if (!p) return;
  _wdCfgStore(p)[bldgId] = cfg;
  sset('en_projects', projects);
}

// Option identity on a measure: m.basOption {letter, heatSP, coolSP} (written by
// wdApplySetpointOptions). Measures that pre-date the field carry the same three facts in
// their description ("Option A 68/72"); read from there so those records still identify.
var WD_OPT_RE = /Option\s+([A-Z])\s+(\d+)\s*\/\s*(\d+)/i;
function _wdOptionMeta(m) {
  if (!m) return null;
  if (m.basOption && m.basOption.letter) {
    return {
      letter: _wdOptionLetter(m.basOption.letter),
      heatSP: m.basOption.heatSP != null ? parseFloat(m.basOption.heatSP) : null,
      coolSP: m.basOption.coolSP != null ? parseFloat(m.basOption.coolSP) : null,
    };
  }
  var mm = WD_OPT_RE.exec(m.desc || '');
  if (!mm) return null;
  return { letter: mm[1].toUpperCase(), heatSP: parseInt(mm[2], 10), coolSP: parseInt(mm[3], 10) };
}
function _wdOptionMeasures(p, bldgId) {
  return ((p && p.savingsData && p.savingsData.measures) || []).filter(function (m) {
    return m.bldgId === bldgId && !!_wdOptionMeta(m);
  });
}

// Billing days printed on the bill. A blank or zero field is MISSING: null, never the calendar days
// of the month (WP-08). Callers print "-" and leave it out of the Total row.
function _wdBillDays(bill) {
  var n = parseFloat(bill && bill.numberOfDays);
  return n > 0 ? n : null;
}
// _wdRoundHalfUp — the ONE rounding convention for every displayed value in this report
// (Calc re-audit, 2026-09-22, defect #3/#8). Plain Math.round()/toFixed() are NOT safe here:
// toFixed() can round a true .xx5 boundary the wrong way when the value's binary float
// representation sits a hair below the boundary (the classic (1.005).toFixed(2) === "1.00"
// bug), and this report multiplies real regression coefficients / rates against real
// quantities, which routinely lands exactly on those boundaries. A small epsilon nudge before
// Math.round() (itself already round-half-up for positive numbers) makes the rounding direction
// depend only on the true decimal value, never on binary-float noise.
function _wdRoundHalfUp(x, dec) {
  var n = parseFloat(x) || 0;
  var f = Math.pow(10, dec || 0);
  var sign = n < 0 ? -1 : 1;
  return (sign * Math.round(Math.abs(n) * f + 1e-9)) / f;
}
function _wdN(v, dec) {
  var n = _wdRoundHalfUp(v, dec || 0);
  return n.toLocaleString(undefined, {
    minimumFractionDigits: dec || 0,
    maximumFractionDigits: dec || 0,
  });
}
function _wdC(v) {
  var n = _wdRoundHalfUp(v, 2);
  return (
    (n < 0 ? '-$' : '$') +
    Math.abs(n).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}
function _wdIsSummer(moIdx) {
  return seasonOfMonth(SEASON_DEFAULT_PROVIDER, moIdx) === 'summer';
}
// "May 2025" for a baseline's i-th month (the guard guarantees 12 months before rendering).
function _wdMonthLabel(bl, i) {
  var ym = bl && bl.months[i];
  if (!ym) return '';
  return WOODLAND_MO_FULL[parseInt(ym.split('-')[1], 10) - 1] + ' ' + ym.split('-')[0];
}
// Gas usage field chain — delegates to the single canonical helper (computations/savings.js
// resolveGasUsageTherms) so Page 1's raw bill table, the site path (Page 3), and the report's
// Baseline + BAS Savings Report Inputs prefill all read the same value off the same bill.
function _wdBillTherms(bill) {
  return resolveGasUsageTherms(bill);
}
// -----------------------------------------------------------------------
// _rptTotalAvgRow — generic Total + Average row builder (Coordinator constraint 4: every
// table on every page needs BOTH a bold Total row and an Average row; confirmed net-new,
// no existing helper does this — every current report table emits Total only).
// cols: array of {sum:number, dec:number, fmt:'n'|'c'|'text'} — one entry per numeric column,
// in the same left-to-right order as the table's <td> cells (label column excluded). MUST have
// exactly one entry per non-label column, in order — a short array silently shifts every later
// column's total/average left under the wrong header (Calc re-audit defect #1, 2026-09-22).
// Optional per-column fields:
//   avgSum   — a SEPARATE running sum to use for the Average row (divided by n). Use this when
//              the Total row is not a sum at all (e.g. a peak/max) so the Average row can still
//              show the true mean of the monthly values, not (peak / n). Defaults to c.sum.
//   suffix   — text appended after the Total-row value only (e.g. " (peak)"), never the Average.
//   text/avgText — for fmt:'text' columns (e.g. a combined "$X / $Y / $Z" cell that isn't a
//              single number): literal HTML for the Total row (text) and Average row (avgText).
//              avgText defaults to '' if not given (e.g. a genuinely non-averageable column).
// labelText: the leading label cell for the Total row ("TOTAL (Annual)" etc.); the Average row's
// label is always literally "Average".
// nMonths: divisor for the Average row.
// -----------------------------------------------------------------------
function _rptTotalAvgRow(cols, labelText, nMonths) {
  var n = nMonths || 12;
  function fmtCell(c, val) {
    if (c.fmt === 'c') return _wdC(val);
    if (c.fmt === 'text') return c.text || '';
    return _wdN(val, c.dec || 0);
  }
  var totCells = cols
    .map(function (c) {
      if (c.fmt === 'text') return '<td class="rpt-n">' + (c.text || '') + '</td>';
      return '<td class="rpt-n">' + fmtCell(c, c.sum) + (c.suffix || '') + '</td>';
    })
    .join('');
  var avgCells = cols
    .map(function (c) {
      if (c.fmt === 'text') return '<td class="rpt-n">' + (c.avgText || '') + '</td>';
      var basis = c.avgSum != null ? c.avgSum : c.sum;
      return '<td class="rpt-n">' + fmtCell(c, basis / n) + '</td>';
    })
    .join('');
  return (
    '<tr class="rpt-tot"><td>' +
    labelText +
    '</td>' +
    totCells +
    '</tr>' +
    '<tr class="rpt-avg"><td>Average</td>' +
    avgCells +
    '</tr>'
  );
}

// -----------------------------------------------------------------------
// _wdBaselineHvac(projId, b) — the ONE Client B reader of a building's baseline months for the HVAC split.
// Page 4 (_wdComputeHvacSplit) and the setpoint options (wdComputeSetpointOptions) both call it, so they can
// never disagree, and it reads bills ONLY through resolveHvacLoadData (app/calculators.js) — the same data
// path as the HVAC Load Estimate, the BAS Calc autofill and the Energy Graphics card. The split is the
// 3-lowest-month baseload method (computeHvacEnduse, computations/hvac-enduse.js; Matt 2026-09-20). No
// regression split anywhere. Multi-year baselines are already one 12-month year in the resolver.
// kwByMo is the MONTHLY billed kW series from computeHvacDemand (the sum basis): the setpoint model prices a
// kW saving month by month, so it needs each month's value, never the single highest month.
// -----------------------------------------------------------------------
function _wdBaselineHvac(projId, b) {
  var r = resolveHvacLoadData(projId, b);
  var orZero = function (v) {
    return v === null ? 0 : v;
  };
  var enduse = r.enduse;
  return {
    kwhByMo: r.kwhArr.map(orZero),
    kwByMo: r.demand.billedKw.map(orZero),
    thermsByMo: r.gasArr.map(orZero),
    haveE: r.kwhArr.map(function (v) {
      return v !== null;
    }),
    haveG: r.gasArr.map(function (v) {
      return v !== null;
    }),
    enduse: enduse,
    eBase: enduse.elecValid ? enduse.baseloadElec : 0,
    gBase: enduse.gasValid ? enduse.baseloadGas : 0,
  };
}

// -----------------------------------------------------------------------
// _wdComputeHvacSplit — Page 4 inputs from the building's OWN baseline data, by the baseload
// method: cooling kWh = sum of (billed kWh − electric baseload) over the months above it; gas
// heating Therms = sum of (billed Therms − gas baseload). Heating share is on a common kBtu basis:
// gasHeatKbtu / (gasHeatKbtu + coolKwh x KBTU_PER_KWH). Electric heating is NOT separated by this method
// (heatKwh stays null; the page says so) — it is never filled from a regression.
// coolKwh is null when fewer than 6 electric months exist: no numbers are invented.
// -----------------------------------------------------------------------
function _wdComputeHvacSplit(projId, b) {
  var out = {
    elecKwh: 0,
    gasTherms: 0,
    baseloadElec: null,
    baseloadGas: null,
    coolKwh: null,
    coolPct: null,
    gasHeatTherms: null,
    heatPct: null,
    coolSharePct: null,
    heatKwh: null,
    heatKwhPct: null,
    months: [],
  };
  var bh = _wdBaselineHvac(projId, b);
  bh.haveE.forEach(function (has, i) {
    if (has) out.elecKwh += bh.kwhByMo[i];
    if (bh.haveG[i]) out.gasTherms += bh.thermsByMo[i];
  });
  if (!bh.enduse.elecValid) return out;
  var cool = 0,
    gasHeat = 0;
  for (var mo = 0; mo < 12; mo++) {
    if (!bh.haveE[mo] && !bh.haveG[mo]) continue;
    var actual = bh.haveE[mo] ? bh.kwhByMo[mo] : 0;
    var c = bh.haveE[mo] ? Math.max(0, actual - bh.eBase) : 0;
    var therms = bh.haveG[mo] ? bh.thermsByMo[mo] : 0;
    var gh = bh.haveG[mo] && bh.enduse.gasValid ? Math.max(0, therms - bh.gBase) : 0;
    cool += c;
    gasHeat += gh;
    out.months.push({
      mo: mo,
      coolKwh: _wdRoundHalfUp(c, 0),
      actualKwh: _wdRoundHalfUp(actual, 0),
      otherKwh: _wdRoundHalfUp(actual - c, 0),
      therms: _wdRoundHalfUp(therms, 1),
      gasHeatTherms: _wdRoundHalfUp(gh, 1),
    });
  }
  out.baseloadElec = bh.eBase;
  out.baseloadGas = bh.enduse.gasValid ? bh.gBase : null;
  out.coolKwh = cool;
  out.gasHeatTherms = gasHeat;
  out.coolPct = out.elecKwh > 0 ? _wdRoundHalfUp((cool / out.elecKwh) * 100, 1) : null;
  var gasKbtu = gasHeat * KBTU_PER_THERM;
  var coolKbtu = cool * KBTU_PER_KWH;
  var totalHvacKbtu = gasKbtu + coolKbtu;
  out.heatPct = totalHvacKbtu > 0 ? _wdRoundHalfUp((gasKbtu / totalHvacKbtu) * 100, 1) : null;
  out.coolSharePct = totalHvacKbtu > 0 ? _wdRoundHalfUp((coolKbtu / totalHvacKbtu) * 100, 1) : null;
  return out;
}

// -----------------------------------------------------------------------
// _wdLoadZoneSetpoints — Page 5 per-zone current setpoints from the Equipment Matrix.
// Rows are joined to the building by case-insensitive name match on row.building. Zone-type
// categories mirror emComputeBuildingZoneStats (vav/fpb/ddvav/fcu, plus single-zone ahu/rtu
// rows that expose an occupied zone setpoint). Setpoints come from emGetNormalizedPoints(row)
// — the same resolver every Equipment Matrix view uses. Returns [] when the project has no
// matrix rows for this building (the page then renders its documented fallback sentence).
// -----------------------------------------------------------------------
function _wdLoadZoneSetpoints(projId, bldgName) {
  if (typeof emLoadMatrix !== 'function' || typeof emGetNormalizedPoints !== 'function') return [];
  var em = emLoadMatrix(projId);
  if (!em || !em.rows || !em.rows.length) return [];
  var want = (bldgName || '').trim().toLowerCase();
  if (!want) return [];
  if (typeof window !== 'undefined') window._emActivePid = projId;
  var zoneCats = { vav: true, fpb: true, ddvav: true, fcu: true, zone: true };
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = parseFloat(v);
    return isNaN(n) ? null : n;
  }
  var zones = [];
  em.rows.forEach(function (row) {
    if (!row || (row.building || '').trim().toLowerCase() !== want) return;
    var pts = emGetNormalizedPoints(row) || {};
    var occHeat = num(pts.zoneHtgSetpoint),
      occCool = num(pts.zoneCoolSetpoint);
    if (!zoneCats[row.category]) {
      if (row.category !== 'ahu' && row.category !== 'rtu') return;
      if (occHeat == null && occCool == null) return; // multizone unit — no zone setpoint
    }
    zones.push({
      zone: row.equipName || row.name || '(unnamed)',
      occHeat: occHeat,
      occCool: occCool,
      unoccHeat: num(pts.zoneUnoccHtgSetpoint),
      unoccCool: num(pts.zoneUnoccCoolSetpoint),
      complete: occHeat != null && occCool != null,
      schedule: typeof emZoneScheduleDisplay === 'function' ? emZoneScheduleDisplay(row) : 'No schedule in file',
    });
  });
  zones.sort(function (a, c) {
    return a.zone < c.zone ? -1 : a.zone > c.zone ? 1 : 0;
  });
  return zones;
}

// -----------------------------------------------------------------------
// the client-B report data collector(projId, buildingId)
// -----------------------------------------------------------------------
function _wdBuildMeterBaseline(m) {
  if (!m || !m.baseline || !m.baseline.months || !m.baseline.months.length) return null;
  var months = m.baseline.months.slice().sort();
  var rows = [];
  (m.bills || []).forEach(function (bill) {
    var ym = billMonth(bill, m.bills);
    if (months.indexOf(ym) === -1) return;
    rows.push({ ym: ym, bill: bill });
  });
  rows.sort(function (a, c) {
    return a.ym < c.ym ? -1 : a.ym > c.ym ? 1 : 0;
  });
  var reg = m._reg || (m.baseline && m.baseline.reg) || null;
  var regrCoeffs = null,
    regrType = '—',
    r2 = null;
  if (reg) {
    if (reg.dual && reg.dual.r2 != null) {
      regrCoeffs = {
        type: 'dual',
        intercept: reg.dual.intercept,
        slopeHDD: reg.dual.slopeHDD,
        slopeCDD: reg.dual.slopeCDD,
      };
      regrType = 'Days + Heating Degree Days (HDD) + Cooling Degree Days (CDD)';
      r2 = reg.dual.r2;
    } else if (m.commodity === 'Electric' && reg.cdd && reg.cdd.r2 != null) {
      regrCoeffs = {
        type: 'cdd',
        intercept: reg.cdd.intercept,
        slope: reg.cdd.slope,
      };
      regrType = 'Days + Cooling Degree Days (CDD)';
      r2 = reg.cdd.r2;
    } else if (reg.hdd && reg.hdd.r2 != null) {
      regrCoeffs = {
        type: 'hdd',
        intercept: reg.hdd.intercept,
        slope: reg.hdd.slope,
      };
      regrType = 'Days + Heating Degree Days (HDD)';
      r2 = reg.hdd.r2;
    }
  }
  return {
    months: months,
    rows: rows,
    regrCoeffs: regrCoeffs,
    regrType: regrType,
    r2: r2,
  };
}
// _wdRawBillMeters — ONLY for the report's raw bill pages (page 1 and the xlsx bill sheets), which print ONE
// account's bills as they are on paper (first Electric and first Gas meter). It computes no baseline value.
// Whether the setpoint report may run, and every baseline number, come from resolveHvacLoadData (see
// _wdHvacFullYear and _wdBaselineHvac).
function _wdRawBillMeters(b) {
  var elecMeter = (b.meters || []).find(function (m) {
    return m.commodity === 'Electric';
  });
  var gasMeter = (b.meters || []).find(function (m) {
    return m.commodity === 'Gas';
  });
  return {
    elecMeter: elecMeter,
    gasMeter: gasMeter,
    elecBL: _wdBuildMeterBaseline(elecMeter),
    gasBL: _wdBuildMeterBaseline(gasMeter),
  };
}
// _wdHvacFullYear — { elec, gas }: true when the building's baseline has bills in all 12 calendar months, read
// through resolveHvacLoadData (every included meter, exclusions honored; a month no bill falls in is null).
// The setpoint-report gate and the model (_wdBaselineHvac) use this same data, so they can never disagree.
function _wdHvacFullYear(projId, b) {
  var r = resolveHvacLoadData(projId, b);
  var full = function (arr) {
    return arr.every(function (v) {
      return v !== null;
    });
  };
  return { elec: r.source === 'bills' && full(r.kwhArr), gas: r.source === 'bills' && full(r.gasArr) };
}

// -----------------------------------------------------------------------
// wdComputeSetpointOptions(cfg, projId, b) — the BAS setpoint savings model, computed from
// the building's OWN baseline bills and the stored inputs. Per calendar month:
//   heating Therms  = max(0, billed Therms − gas baseload)      baseload = mean of the 3 lowest months
//   cooling kWh     = max(0, billed kWh − electric baseload)     (same rule)
//   cooling demand  = max(0, billed kW − demand floor)           summer months (seasonOfMonth) only
//   cool%  = occCoolShare × (zonesActive/zonesTotal) × pctPerDegF × (coolSP − curOccCool)
//   heat%  = occHeatShare × (zonesActive/zonesTotal) × pctPerDegF × (heatSP − curOccHeat)
//   kWh saved   = cooling kWh × cool%
//   kW saved    = cooling demand × cool%
//   Therms saved = unoccNetTherms × (heating Therms / annual heating Therms) − heating Therms × heat%
// A raised occupied heating setpoint is a heating COST netted against the unoccupied setback
// savings; a raised cooling setpoint is a cooling saving. Quantities are stored at 2 decimals.
// Dollars are never computed here — the report values quantity × seasonal rate, monthly then
// summed (the client-B report data collector).
// -----------------------------------------------------------------------
function wdComputeSetpointOptions(cfg, projId, b) {
  // The baseload split is read ONE way, site-wide: _wdBaselineHvac -> computeHvacEnduse (same
  // numbers as Page 4, the BAS Calc autofill and the HVAC Load Estimate).
  var bh = _wdBaselineHvac(projId, b);
  var kwhByMo = bh.kwhByMo,
    kwByMo = bh.kwByMo,
    thermsByMo = bh.thermsByMo,
    haveE = bh.haveE,
    haveG = bh.haveG;
  var eBase = bh.eBase,
    gBase = bh.gBase;
  var cool = [],
    heat = [],
    sumCool = 0,
    sumHeat = 0;
  for (var i = 0; i < 12; i++) {
    cool[i] = haveE[i] ? Math.max(0, kwhByMo[i] - eBase) : 0;
    heat[i] = haveG[i] ? Math.max(0, thermsByMo[i] - gBase) : 0;
    sumCool += cool[i];
    sumHeat += heat[i];
  }
  var act = cfg.zonesTotal > 0 ? cfg.zonesActive / cfg.zonesTotal : 0;
  var pct = cfg.pctPerDegF / 100;
  var options = (cfg.options || []).map(function (o) {
    var dC = o.coolSP - cfg.curOccCool;
    var dH = o.heatSP - cfg.curOccHeat;
    var pctC = (cfg.occCoolSharePct / 100) * act * pct * dC;
    var pctH = (cfg.occHeatSharePct / 100) * act * pct * dH;
    var kwh = [],
      kw = [],
      gas = [];
    for (var mo = 0; mo < 12; mo++) {
      kwh.push(_wdRoundHalfUp(cool[mo] * pctC, 2));
      var shape = sumHeat > 0 ? heat[mo] / sumHeat : 0;
      gas.push(_wdRoundHalfUp(cfg.unoccNetTherms * shape - heat[mo] * pctH, 2));
      var dem = _wdIsSummer(mo) && haveE[mo] ? Math.max(0, kwByMo[mo] - cfg.demandFloorKw) : 0;
      kw.push(_wdRoundHalfUp(dem * pctC, 2));
    }
    return { letter: o.letter, heatSP: o.heatSP, coolSP: o.coolSP, kwh: kwh, kw: kw, gas: gas };
  });
  return {
    options: options,
    baseline: { eBase: eBase, gBase: gBase, cool: cool, heat: heat, sumCool: sumCool, sumHeat: sumHeat },
  };
}
window.wdComputeSetpointOptions = wdComputeSetpointOptions;

// Setpoint option dollars are priced by calcMeasureDollars (app/energy-savings.js), the one pricing rule.
// Pass {cents:true} for this report's print convention: each monthly component rounds to the cent, larger figures sum those cents.

// Writes each configured option's monthly quantities into an Energy Savings measure for this
// building (upsert by option letter, keyed by m.basOption), applies the stored seasonal rates
// to those measures, and removes option measures that are no longer configured. Measures
// without basOption (anything the user created by hand) are never touched.
function wdApplySetpointOptions(projId, bldgId, cfg) {
  var p = projects.find(function (x) {
    return x.id === projId;
  });
  var b = getUDBldg(projId, bldgId);
  if (!p || !b) return null;
  var sd = ensureProjSavingsData(projId);
  var res = wdComputeSetpointOptions(cfg, projId, b);
  var keep = {};
  res.options.forEach(function (o) {
    var m = sd.measures.find(function (x) {
      var meta = _wdOptionMeta(x);
      return x.bldgId === bldgId && meta && meta.letter === o.letter;
    });
    if (m && measureRatesFrozen(projId, m)) {
      keep[m.id] = true; // signed contract: this measure is fixed
      return;
    }
    if (!m) {
      m = {
        id: 'm' + Date.now() + '_' + o.letter,
        selected: true,
        msrNum: String(sd.measures.length + 1),
        bldgId: bldgId,
        notes: '',
        sqft: parseFloat(b.sqft) || 0,
        costLines: [],
        rates: {},
        propane: Array(12).fill(0),
        totalDollar: 0,
      };
      sd.measures.push(m);
    }
    m.basOption = { letter: o.letter, heatSP: o.heatSP, coolSP: o.coolSP };
    m.desc = 'BAS Setpoint Option ' + o.letter + ' — ' + o.heatSP + '°F / ' + o.coolSP + '°F occupied';
    m.kwh = o.kwh;
    m.kw = o.kw;
    m.gas = o.gas;
    var optRates = Object.assign({}, m.rates); // rates-ok: seed for the writeRateSet below
    WD_RATE_FIELDS.forEach(function (f) {
      optRates[f.key] = cfg.rates[f.key];
    });
    if (!(parseFloat(optRates.thermRate) > 0)) optRates.thermRate = cfg.rates.gasWinter;
    // rate-guard accepted upstream: cfg.rates only holds rates the rate guard passed or the user accepted in the inputs form.
    writeRateSet(m, 'rates', optRates, projId, bldgId, 'setpoint options apply', true);
    writeMeasureTotal(projId, m, calcMeasureDollars(o, measureRatesNow(projId, m)).total);
    keep[m.id] = true;
  });
  sd.measures = sd.measures.filter(function (x) {
    return !(x.bldgId === bldgId && x.basOption && !keep[x.id]);
  });
  sset('en_projects', projects);
  return res;
}
window.wdApplySetpointOptions = wdApplySetpointOptions;

// -----------------------------------------------------------------------
// wdCheckReportInputs(projId, bldgId) — the missing-input guard. Returns { ok, missing[] } where
// each missing entry is { label, where }. the client-B report entry point() refuses to render while
// anything is missing, the Inputs dialog lists the same entries, and the building header
// button carries the flag — one check, three surfaces.
// -----------------------------------------------------------------------
function wdCheckReportInputs(projId, bldgId) {
  var missing = [];
  var HERE = 'Baseline + Savings Report → Inputs';
  var p = projects.find(function (x) {
    return x.id === projId;
  });
  var b = p ? getUDBldg(projId, bldgId) : null;
  if (!p || !b) return { ok: false, missing: [{ label: 'Building', where: 'Utility Data' }], cfg: null };
  var full = _wdHvacFullYear(projId, b);
  if (!full.elec)
    missing.push({ label: 'Electric meter with a 12-month baseline', where: 'Utility Data → meter → Baseline' });
  if (!full.gas)
    missing.push({ label: 'Gas meter with a 12-month baseline', where: 'Utility Data → meter → Baseline' });
  var cfg = _wdGetCfg(p, bldgId);
  if (!cfg) {
    missing.push({ label: 'Savings inputs (setpoints, basis, rates, shared-savings split)', where: HERE });
    return { ok: false, missing: missing, cfg: null };
  }
  function num(v) {
    return v === null || v === undefined || v === '' || isNaN(parseFloat(v)) ? null : parseFloat(v);
  }
  WD_CFG_FIELDS.forEach(function (f) {
    var v = num(cfg[f.key]);
    if (v === null || (f.min != null && v < f.min) || (f.max != null && v > f.max))
      missing.push({ label: f.label, where: HERE });
  });
  if (num(cfg.zonesTotal) != null && num(cfg.zonesActive) != null && cfg.zonesActive > cfg.zonesTotal)
    missing.push({ label: 'Zones with an actuator must not exceed zones with room setpoints', where: HERE });
  WD_RATE_FIELDS.forEach(function (f) {
    if (!(num(cfg.rates && cfg.rates[f.key]) > 0)) missing.push({ label: f.label, where: HERE });
  });
  var opts = cfg.options || [];
  if (!opts.length) missing.push({ label: 'At least one setpoint option', where: HERE });
  opts.forEach(function (o) {
    if (!o.letter || num(o.heatSP) === null || num(o.coolSP) === null)
      missing.push({ label: 'Option ' + (o.letter || '') + ' occupied heating / cooling setpoints', where: HERE });
  });
  // Each option must exist as a computed measure with non-zero quantities.
  var measures = _wdOptionMeasures(p, bldgId);
  opts.forEach(function (o) {
    if (!o.letter) return;
    var m = measures.find(function (x) {
      return _wdOptionMeta(x).letter === String(o.letter).toUpperCase();
    });
    var nonZero =
      m &&
      ['kwh', 'kw', 'gas'].some(function (k) {
        return (m[k] || []).some(function (v) {
          return Math.abs(parseFloat(v) || 0) > 0;
        });
      });
    if (!nonZero)
      missing.push({
        label:
          'Option ' +
          o.letter +
          ' monthly savings' +
          (m ? ' are all zero — its setpoints must differ from the current setpoints' : '') +
          ' (click Save & Compute)',
        where: HERE,
      });
  });
  return { ok: missing.length === 0, missing: missing, cfg: cfg };
}
window.wdCheckReportInputs = wdCheckReportInputs;

// Building header button (#ud-woodland-report-btn): visible for any building with a full-year
// baseline on a meter or with option measures; flagged (⚠ + tooltip listing what is missing)
// until every report input is present. Called from renderUDDetail() (app/utility-data.js).
function wdUpdateReportButton(projId, bldgId) {
  var btn = document.getElementById('ud-woodland-report-btn');
  if (!btn) return;
  var p = projects.find(function (x) {
    return x.id === projId;
  });
  var b = p ? getUDBldg(projId, bldgId) : null;
  if (!b) {
    btn.style.display = 'none';
    return;
  }
  var full = _wdHvacFullYear(projId, b);
  var candidate = full.elec || full.gas || _wdOptionMeasures(p, bldgId).length > 0;
  btn.style.display = candidate ? '' : 'none';
  if (!candidate) return;
  var chk = wdCheckReportInputs(projId, bldgId);
  if (chk.ok) {
    btn.textContent = '📋 Baseline + Savings Report';
    btn.title = 'All report inputs are present';
    btn.style.color = '';
    btn.style.borderColor = '';
  } else {
    btn.textContent = '⚠ Baseline + Savings Report';
    btn.title =
      'Missing report inputs:\n' +
      chk.missing
        .map(function (x) {
          return '• ' + x.label + ' — ' + x.where;
        })
        .join('\n');
    btn.style.color = 'var(--warn)';
    btn.style.borderColor = 'var(--warn)';
  }
}
window.wdUpdateReportButton = wdUpdateReportButton;

// -----------------------------------------------------------------------
// Inputs dialog — the report-creation gate. Opens on every click of the report button so
// the inputs are seen (and changeable) before anything renders.
// -----------------------------------------------------------------------
var _wdInputsCtx = null;
function wdOpenReportInputs(projId, bldgId) {
  var p = projects.find(function (x) {
    return x.id === projId;
  });
  var b = p ? getUDBldg(projId, bldgId) : null;
  if (!b) return;
  var saved = _wdGetCfg(p, bldgId);
  var cfg = saved ? JSON.parse(JSON.stringify(saved)) : _wdDefaultCfg(projId, bldgId);
  _wdInputsCtx = { projId: projId, bldgId: bldgId, cfg: cfg, saved: !!saved };
  _wdRenderInputs();
}
window.wdOpenReportInputs = wdOpenReportInputs;

function _wdRenderInputs() {
  var c = _wdInputsCtx;
  if (!c) return;
  var p = projects.find(function (x) {
    return x.id === c.projId;
  });
  var b = getUDBldg(c.projId, c.bldgId);
  var chk = wdCheckReportInputs(c.projId, c.bldgId);
  var cfg = c.cfg;
  function field(f, val, onchange) {
    return (
      '<div class="sv-rate-field"><label>' +
      f.label +
      '</label><input class="fi" type="number" step="' +
      f.step +
      '" value="' +
      (val === null || val === undefined ? '' : _escHtml(val)) +
      '" onchange="' +
      onchange +
      '"></div>'
    );
  }
  var status = chk.ok
    ? '<div style="padding:8px 12px;border:1px solid var(--green);border-radius:6px;color:var(--green);font-size:12px">All report inputs are present' +
      (c.saved ? '' : ' (unsaved defaults shown — click Save & Compute)') +
      '.</div>'
    : '<div style="padding:8px 12px;border:1px solid var(--warn);border-radius:6px;background:var(--warn-dim);font-size:12px"><div style="font-weight:700;color:var(--warn);margin-bottom:4px">The report cannot be generated until these inputs are set:</div><ul style="margin:0;padding-left:18px">' +
      chk.missing
        .map(function (x) {
          return '<li>' + _escHtml(x.label) + ' <span style="color:var(--text3)">— ' + _escHtml(x.where) + '</span></li>';
        })
        .join('') +
      '</ul></div>';
  var measures = _wdOptionMeasures(p, c.bldgId);
  var optRows = (cfg.options || [])
    .map(function (o, i) {
      var m = measures.find(function (x) {
        return o.letter && _wdOptionMeta(x).letter === String(o.letter).toUpperCase();
      });
      var dollars = '';
      if (m) {
        dollars = _wdC(calcMeasureDollars(m, measureRatesNow(p.id, m), { cents: true }).total) + ' per year';
      } else dollars = '<span style="color:var(--text3)">not computed</span>';
      return (
        '<tr><td><input class="fi" style="width:48px;text-align:center" maxlength="1" value="' +
        _escHtml(o.letter || '') +
        '" onchange="wdInputsSetOpt(' +
        i +
        ",'letter',this.value.toUpperCase())\"></td>" +
        '<td><input class="fi" type="number" step="1" style="width:72px" value="' +
        (o.heatSP == null ? '' : o.heatSP) +
        '" onchange="wdInputsSetOpt(' +
        i +
        ",'heatSP',this.value)\"></td>" +
        '<td><input class="fi" type="number" step="1" style="width:72px" value="' +
        (o.coolSP == null ? '' : o.coolSP) +
        '" onchange="wdInputsSetOpt(' +
        i +
        ",'coolSP',this.value)\"></td>" +
        '<td style="font-family:var(--mono);font-size:12px">' +
        dollars +
        '</td>' +
        '<td><button class="btn-del" title="Remove option" onclick="wdInputsRemoveOpt(' +
        i +
        ')">✕</button></td></tr>'
      );
    })
    .join('');
  var html =
    '<div id="wd-inputs-modal" class="modal-bg open" onclick="if(event.target===this)wdCloseReportInputs()">' +
    '<div class="modal" style="width:860px">' +
    '<div class="modal-hdr"><div class="modal-title">Baseline + BAS Savings Report — Inputs · ' +
    _escHtml(b.name) +
    '</div><button class="modal-x" onclick="wdCloseReportInputs()">✕</button></div>' +
    '<div class="modal-body" style="display:flex;flex-direction:column;gap:14px">' +
    status +
    '<div><div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px">Setpoint Options (occupied °F)</div>' +
    '<table class="dtbl" style="width:auto"><thead><tr><th>Option</th><th>Heating</th><th>Cooling</th><th>Annual $ saved</th><th></th></tr></thead><tbody>' +
    optRows +
    '</tbody></table>' +
    '<button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="wdInputsAddOpt()">+ Add option</button></div>' +
    '<div><div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px">Savings Basis</div><div class="sv-rate-group">' +
    WD_CFG_FIELDS.map(function (f) {
      return field(f, cfg[f.key], "wdInputsSet('" + f.key + "',this.value)");
    }).join('') +
    '</div></div>' +
    '<div><div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px">Seasonal Marginal Rates (applied to every option)</div><div class="sv-rate-group">' +
    WD_RATE_FIELDS.map(function (f) {
      return field(f, cfg.rates[f.key], "wdInputsSetRate('" + f.key + "',this.value,this)");
    }).join('') +
    '</div></div>' +
    '<div style="font-size:11px;color:var(--text3)">Save & Compute stores these inputs with the building and writes each option\'s monthly kWh, kW, and Therms saved to the Energy Savings measures for this building (Option A/B/C). The report values those quantities at the seasonal rates, month by month.</div>' +
    '</div>' +
    '<div class="modal-ftr"><button class="btn btn-ghost" onclick="wdCloseReportInputs()">Cancel</button>' +
    '<button class="btn btn-ghost" onclick="wdInputsSave()">Save & Compute</button>' +
    '<button class="btn btn-em" onclick="wdInputsGenerate()">Save & Generate Report</button></div>' +
    '</div></div>';
  var old = document.getElementById('wd-inputs-modal');
  if (old) old.remove();
  document.body.insertAdjacentHTML('beforeend', html);
}
function wdCloseReportInputs() {
  var el = document.getElementById('wd-inputs-modal');
  if (el) el.remove();
  _wdInputsCtx = null;
  if (typeof udSelProjId !== 'undefined' && typeof udSelBldgId !== 'undefined')
    wdUpdateReportButton(udSelProjId, udSelBldgId);
}
window.wdCloseReportInputs = wdCloseReportInputs;
function _wdNumOrNull(v) {
  return v === '' || v === null || v === undefined || isNaN(parseFloat(v)) ? null : parseFloat(v);
}
function wdInputsSet(key, val) {
  if (_wdInputsCtx) _wdInputsCtx.cfg[key] = _wdNumOrNull(val);
}
// A seasonal rate typed in the report inputs: the rate guard asks first. "No" puts the saved value back.
async function wdInputsSetRate(key, val, el) {
  if (!_wdInputsCtx) return;
  var n = _wdNumOrNull(val);
  var ctx = _wdInputsCtx;
  if (n !== null && !(await rateGuardAccept(key, n, ctx.projId, ctx.bldgId))) {
    if (el) el.value = ctx.cfg.rates[key] === null || ctx.cfg.rates[key] === undefined ? '' : ctx.cfg.rates[key];
    return;
  }
  writeRateField(ctx.cfg, 'rates', key, n, ctx.projId);
}
function wdInputsSetOpt(i, key, val) {
  if (!_wdInputsCtx || !_wdInputsCtx.cfg.options[i]) return;
  _wdInputsCtx.cfg.options[i][key] =
    key === 'letter'
      ? _wdOptionLetter(val)
      : _wdNumOrNull(val);
}
function wdInputsAddOpt() {
  if (!_wdInputsCtx) return;
  var used = _wdInputsCtx.cfg.options.map(function (o) {
    return o.letter;
  });
  var letter = 'ABCDEFGHIJ'.split('').find(function (L) {
    return used.indexOf(L) === -1;
  });
  _wdInputsCtx.cfg.options.push({ letter: letter || '', heatSP: null, coolSP: null });
  _wdRenderInputs();
}
function wdInputsRemoveOpt(i) {
  if (!_wdInputsCtx) return;
  _wdInputsCtx.cfg.options.splice(i, 1);
  _wdRenderInputs();
}
window.wdInputsSet = wdInputsSet;
window.wdInputsSetRate = wdInputsSetRate;
window.wdInputsSetOpt = wdInputsSetOpt;
window.wdInputsAddOpt = wdInputsAddOpt;
window.wdInputsRemoveOpt = wdInputsRemoveOpt;
// Save the inputs, then compute + write the option measures. Returns the guard result.
function wdInputsSave() {
  var c = _wdInputsCtx;
  if (!c) return null;
  c.cfg.options = c.cfg.options.filter(function (o) {
    return o.letter || o.heatSP != null || o.coolSP != null;
  });
  _wdSaveCfg(c.projId, c.bldgId, c.cfg);
  c.saved = true;
  var chk = wdCheckReportInputs(c.projId, c.bldgId);
  var computable = !chk.missing.some(function (x) {
    return !/click Save & Compute/.test(x.label);
  });
  if (computable) {
    wdApplySetpointOptions(c.projId, c.bldgId, c.cfg);
    chk = wdCheckReportInputs(c.projId, c.bldgId);
    showToast('Savings inputs saved — option measures computed ✓');
  } else showToast('Savings inputs saved — fill the missing inputs to compute the options', 'error');
  _wdRenderInputs();
  return chk;
}
window.wdInputsSave = wdInputsSave;
function wdInputsGenerate() {
  var c = _wdInputsCtx;
  if (!c) return;
  var chk = wdInputsSave();
  if (!chk || !chk.ok) return;
  var projId = c.projId,
    bldgId = c.bldgId;
  wdCloseReportInputs();
  wdRenderReport(projId, bldgId);
}
window.wdInputsGenerate = wdInputsGenerate;

// Weather (HDD/CDD) by 'YYYY-MM', looked up by the building's own zip.
function _wdWxByYm(b) {
  var wxByYm = {};
  if (b && b.zip && typeof wddLoadCache === 'function') {
    (wddLoadCache(b.zip) || []).forEach(function (r) {
      wxByYm[r.ym] = r;
    });
  }
  return wxByYm;
}

// -----------------------------------------------------------------------
// the client-B report data collector(projId, buildingId)
// -----------------------------------------------------------------------
function collectWoodlandReportData(projId, buildingId) {
  var p = projects.find(function (x) {
    return x.id === projId;
  });
  if (!p) return null;
  var b = getUDBldg(projId, buildingId);
  if (!b) return null;

  var bls = _wdRawBillMeters(b);
  var elecMeter = bls.elecMeter,
    gasMeter = bls.gasMeter,
    elecBL = bls.elecBL,
    gasBL = bls.gasBL;

  // Weather (HDD/CDD) by 'YYYY-MM', looked up by the building's own zip.
  var wxByYm = _wdWxByYm(b);

  // ---- Savings inputs + option measures (see WD_CFG_FIELDS / wdApplySetpointOptions) ----
  var cfg = _wdGetCfg(p, b.id);
  var bldgMeasures = _wdOptionMeasures(p, b.id);
  var options = bldgMeasures
    .map(function (m) {
      var meta = _wdOptionMeta(m);
      return {
        id: m.id,
        letter: meta.letter,
        heatSP: meta.heatSP,
        coolSP: meta.coolSP,
        desc: m.desc || '',
        kwh: (m.kwh || []).slice(), // cooling kWh saved, Jan..Dec
        kw: (m.kw || []).slice(), // demand kW saved, Jan..Dec
        gas: (m.gas || []).slice(), // heating therms saved (net), Jan..Dec
        // the measure's OWN stored rates (Energy Savings matrix), read per season through measureRateAt
        // (June = summer, January = winter); gas falls back to its flat thermRate there.
        rates: {
          kwhSummer: measureRateAt(measureRatesNow(p.id, m), 5).kwh,
          kwhWinter: measureRateAt(measureRatesNow(p.id, m), 0).kwh,
          kwSummer: measureRateAt(measureRatesNow(p.id, m), 5).kw,
          kwWinter: measureRateAt(measureRatesNow(p.id, m), 0).kw,
          gasSummer: measureRateAt(measureRatesNow(p.id, m), 5).gas,
          gasWinter: measureRateAt(measureRatesNow(p.id, m), 0).gas,
        },
      };
    })
    .sort(function (a, c) {
      return a.letter < c.letter ? -1 : a.letter > c.letter ? 1 : 0;
    });
  var clientPct = cfg && cfg.clientSharePct != null ? parseFloat(cfg.clientSharePct) : null;

  // Dollarize each option with SEASONAL MARGINAL rates, monthly then summed (never blended,
  // never a raw dollar delta) — the audit-corrected formula. calcMeasureDollars({cents:true}) is the ONE
  // place this rounding methodology lives (Calc re-audit, 2026-09-22, defect #8 — Matt's hard
  // reproducibility rule): every monthly $ component is rounded to the CENT (round-half-up)
  // immediately, and every larger figure (a row's Total $, a column's annual Total, the
  // report-wide annual $ saved) is built by SUMMING those already-rounded cents values, never by
  // rounding a full-precision sum once at the end. A reader who takes the PRINTED monthly Gas
  // $/Elec $/Demand $ cells and adds them by hand reaches the PRINTED Total $ cell every time,
  // and summing the 12 printed Total $ cells reaches the PRINTED annual total every time — by
  // construction, not by coincidence. Any other caller needing this report's own $ total (e.g.
  // HVAC Load Estimation's Create Savings Measure preview, 2026-09-22) must call this same
  // function, not re-derive the rounding order.
  options.forEach(function (o) {
    var d = calcMeasureDollars(o, o.rates, { cents: true });
    o.monthly = d.monthly.map(function (mo) {
      return { gas$: mo.gas, elec$: mo.kwh, dem$: mo.kw, total$: mo.total, summer: mo.summer };
    });
    o.annualGas$ = d.gas;
    o.annualElec$ = d.kwh;
    o.annualDem$ = d.kw;
    o.annualTotal$ = d.total;
    // Shared-savings split (the building's stored clientSharePct) — client share rounds to the
    // cent, CSC share is the remainder so the two always cross-foot to annualTotal$ exactly
    // (never two independent roundings). Null until the input is saved; the guard blocks the
    // report before any page could print it.
    o.clientShare$ = clientPct != null ? _wdRoundHalfUp(o.annualTotal$ * (clientPct / 100), 2) : null;
    o.cscShare$ = clientPct != null ? _wdRoundHalfUp(o.annualTotal$ - o.clientShare$, 2) : null;
    o.annualCoolKwh = o.kwh.reduce(function (s, v) {
      return s + (v || 0);
    }, 0);
    o.annualHeatTherms = o.gas.reduce(function (s, v) {
      return s + (v || 0);
    }, 0);
    // 2026-09-22 fix: this was Math.max(...o.kw) — the single peak month (August, ~19.20 kW for
    // Option B) mislabeled "Peak Demand kW Saved". An annual kW figure is the SUM of the 12
    // monthly kW-saved values, same rule already applied to the Building Baseline Data table's
    // Metered kW / Billed kW annual rows. Renamed field (was "peak Demand Kw", camelCase) so
    // nothing reads this as a peak again by accident.
    o.demandKwSaved = o.kw.reduce(function (s, v) {
      return s + (v || 0);
    }, 0);
  });

  // ---- Site path (Page 3): the SAME per-building record + baselineMaps the standard
  // report's per-building summary page renders from. ----
  var siteBuilding = null;
  if (typeof collectReportData === 'function') {
    var site = collectReportData(projId, [String(b.id)], null, 'annual', undefined);
    if (site && site.buildings)
      siteBuilding =
        site.buildings.find(function (x) {
          return x.id === b.id;
        }) ||
        site.buildings.find(function (x) {
          return x.name === b.name;
        }) ||
        null;
  }
  function _mapHas(map, field) {
    return Object.values(map || {}).some(function (v) {
      return v && v[field] > 0;
    });
  }
  var bm = (siteBuilding && siteBuilding.baselineMaps) || {};
  var baselineHas = {
    electric: _mapHas(bm.elecByMo, 'kwh'),
    gas: _mapHas(bm.gasByMo, 'therms'),
    propane: _mapHas(bm.propaneByMo, 'gallons'),
  };

  // ---- Page 4 / Page 5 inputs ----
  var hvac = _wdComputeHvacSplit(projId, b);
  var zones = _wdLoadZoneSetpoints(projId, b.name);

  // Every page's header (.rpt-info, via rptPage()) reads data.project.client — the building
  // name alone (not district + building) so the fixed-height header bar stays one line.
  return {
    project: {
      id: p.id,
      name: p.name,
      client: b.name || p.client || p.name || '',
    },
    building: {
      id: b.id,
      name: b.name,
      addr: b.addr || '',
      zip: b.zip || '',
      sqft: parseFloat(b.sqft) || (bldgMeasures[0] && bldgMeasures[0].sqft) || 0,
    },
    elecMeter: elecMeter,
    gasMeter: gasMeter,
    elecBL: elecBL,
    gasBL: gasBL,
    wxByYm: wxByYm,
    options: options,
    cfg: cfg,
    siteBuilding: siteBuilding,
    baselineHas: baselineHas,
    hvac: hvac,
    zones: zones,
  };
}

// -----------------------------------------------------------------------
// the client-B report entry point(projId, buildingId) — UI entry point (#ud-woodland-report-btn).
// Always opens the Inputs dialog first: the user sees every savings input (and what is
// missing) before a page is rendered. wdRenderReport() is the render step behind the
// dialog's "Save & Generate Report" and re-runs the guard itself — a report with a missing
// input is never produced by any path.
// -----------------------------------------------------------------------
function generateWoodlandReport(projId, buildingId) {
  wdOpenReportInputs(projId, buildingId);
}
window.generateWoodlandReport = generateWoodlandReport;

function wdRenderReport(projId, buildingId) {
  var chk = wdCheckReportInputs(projId, buildingId);
  if (!chk.ok) {
    showToast(
      'Report blocked — missing inputs: ' +
        chk.missing
          .map(function (x) {
            return x.label;
          })
          .join('; '),
      'error',
    );
    wdOpenReportInputs(projId, buildingId);
    return;
  }
  var data = collectWoodlandReportData(projId, buildingId);
  if (!data || !data.options.length) {
    showToast('No baseline + savings data found for this building', 'error');
    return;
  }
  data._woodland = true;
  window._currentReportData = data;
  // The page titles are the sections: they are numbered and the contents page is page 2 when the report has more than 5 pages (_rptFinishPages).
  // All text is 10 pt or more: a page that is too tall at that size continues on the next page (_rptQRepackPages).
  var html = _rptQBuildAtFloor(function () {
    return _rptFinishPages(_rptQRepackPages(generateWoodlandReportHTML(data), { project: data.project }), { data: data, titleSections: true, tocPage: { data: { project: data.project }, letterhead: false } });
  });
  showReportOverlay(html, data.building.name + ' — Baseline & BAS Savings Report');
  var xlsxBtn = document.getElementById('rptXlsxBtn');
  if (xlsxBtn) xlsxBtn.style.display = '';
}
window.wdRenderReport = wdRenderReport;

// -----------------------------------------------------------------------
// the client-B report HTML builder(data) — 7 logical pages, numbered sequentially. The BAS Savings
// Calculation page returns a variable number of physical sheets (zone-setpoint pages when the
// Equipment Matrix has rows for this building, then Method, then Per-Month Detail), so page
// numbers are assigned by a running counter rather than literals.
// -----------------------------------------------------------------------
function generateWoodlandReportHTML(data) {
  var n = 1;
  var html = '';
  html += rptPageWoodlandBills(n++, data);
  html += rptPageWoodlandBaseline(n++, data);
  html += rptPageWoodlandSummary(n++, data);
  html += rptPageWoodlandHVAC(n++, data);
  var calc = rptPageWoodlandBASCalc(n, data);
  html += calc.html;
  n += calc.count;
  html += rptPageWoodlandOptions(n++, data);
  html += rptPageSavingsOptionsCharts(n++, data);
  return html;
}
window.generateWoodlandReportHTML = generateWoodlandReportHTML;

// =========================================================================
// PAGE 1 — Raw Utility Data
// Electric shows ENERGY and DEMAND separately — Energy Cost (kWh charges) with its
// energy-only $/kWh, and Demand Cost (kW charges) with its $/kW — the same split the site's
// Building Baseline Data table uses (kW Cost / Energy Cost / $/kWh). Bill fields: kwhCost =
// on/off-peak + ECA + EER + PTS; kwCost (+ facKWCost) = billed-kW + TDC + facilities demand.
// Facilities kW (2026-09-23, item 5a) is its own usage column (the utility's 12-month
// rolling-peak ratchet floor, same field the Bills table condensed view reads: bill.facKW) —
// Demand Cost still combines billed-kW + facilities-kW dollars, but the annual reconciliation
// footnote below the table breaks every dollar component out (Energy, Billed kW, Facilities
// kW, Other Charges = Customer + RKVA + Franchise Fee) so the parts sum to the printed Total.
// =========================================================================
function rptPageWoodlandBills(n, d) {
  function meterTable(bl, meter, isElec) {
    if (!bl || !bl.rows.length) {
      return '<div class="rpt-su">No baseline bill data found for this meter.</div>';
    }
    // .rpt-table-compact is table-layout:fixed; explicit widths keep every centered header
    // over its right-aligned data (widths sum to 100%).
    var head = isElec
      ? '<tr><th style="width:13.5%">Month</th><th class="rpt-n" style="width:7%;white-space:normal;line-height:1.2">Billing<br>Days</th><th class="rpt-n" style="width:9.5%">Billed kWh</th><th class="rpt-n" style="width:8.5%;white-space:normal;line-height:1.2">Billed<br>kW</th><th class="rpt-n" style="width:9.5%;white-space:normal;line-height:1.2">Facilities<br>kW</th><th class="rpt-n" style="width:9.5%">Energy Cost</th><th class="rpt-n" style="width:9.5%">Demand Cost</th><th class="rpt-n" style="width:10%">Total Cost</th><th class="rpt-n" style="width:11.5%;white-space:normal;line-height:1.2">Energy<br>$/kWh</th><th class="rpt-n" style="width:11.5%;white-space:normal;line-height:1.2">Demand<br>$/kW</th></tr>'
      : '<tr><th style="width:19%">Month</th><th class="rpt-n" style="width:11%;white-space:normal;line-height:1.2">Billing<br>Days</th><th class="rpt-n" style="width:20.5%">Billed Therms</th><th class="rpt-n" style="width:22.5%">Total Cost</th><th class="rpt-n" style="width:27%">Effective $/Therm</th></tr>';
    var rowsHtml = '';
    // `sums` MUST have exactly one entry per non-label column, in order (Calc re-audit defect
    // #1). Billed kW's Total cell is the SUM of the 12 monthly billed kW values (2026-09-22
    // fix — a Total row is never a peak/max; the single-source getMeterBaselineTotals() call
    // below overrides this cell with the canonical billedKW total so this table always agrees
    // with the Building Baseline Data table (page 3) and the xlsx export). The two rate
    // columns' Total cells are the ANNUAL effective rates (annual $ / annual quantity) — a
    // real figure, not a sum of rates.
    var sums = isElec
      ? [
          { sum: 0, dec: 0 }, // Days
          { sum: 0, dec: 0 }, // kWh
          { sum: 0, dec: 2 }, // kW — Total = SUM of monthly billed kW, Average = mean
          { sum: 0, dec: 2, fmt: 'text', text: '' }, // Facilities kW — Total = 12-mo peak (ratchet), Average = mean (filled below)
          { sum: 0, dec: 2, fmt: 'c' }, // energy $
          { sum: 0, dec: 2, fmt: 'c' }, // demand $ (billed kW + facilities kW)
          { sum: 0, dec: 2, fmt: 'c' }, // total $
          { sum: 0, fmt: 'text', text: '' }, // energy $/kWh (annual effective, filled below)
          { sum: 0, fmt: 'text', text: '' }, // demand $/kW (annual effective, filled below)
        ]
      : [
          { sum: 0, dec: 0 }, // Days
          { sum: 0, dec: 1 }, // Therms
          { sum: 0, dec: 2, fmt: 'c' }, // cost
          { sum: 0, fmt: 'text', text: '' }, // effective $/Therm (annual effective, filled below)
        ];
    var daysRowCount = 0; // rows that have a printed Billing Days value (blank rows are not in the Total)
    bl.rows.forEach(function (r) {
      var bill = r.bill;
      var moIdx = parseInt(r.ym.split('-')[1], 10) - 1;
      var moLabel = WOODLAND_MO_ABBR[moIdx] + ' ' + r.ym.split('-')[0];
      var days = _wdBillDays(bill);
      var cost = parseBillNumberOrZero(bill.totalCost);
      if (days != null) {
        sums[0].sum += days;
        daysRowCount++;
      }
      if (isElec) {
        var kwh = parseBillNumberOrZero(bill.kwh);
        var kw = parseBillNumberOrZero(bill.billedKW) || parseBillNumberOrZero(bill.demandKW);
        var facKw = parseBillNumberOrZero(bill.facKW);
        // getBillFacKWCost (computations/rates.js) — the ONE accessor for Facilities kW
        // Cost (2026-09-23 single-source fix); never read bill.facKWCost/facilitiesCharge directly.
        var facKwCost = getBillFacKWCost(bill);
        var billedKwCost = getBillKwCost(bill);
        var energy$ = getBillKwhCost(bill);
        var demand$ = billedKwCost + facKwCost;
        var effKwh = kwh > 0 && energy$ > 0 ? energy$ / kwh : 0;
        var effKw = kw > 0 && demand$ > 0 ? demand$ / kw : 0;
        sums[1].sum += kwh;
        sums[2].sum += kw;
        sums[4].sum += energy$;
        sums[5].sum += demand$;
        sums[6].sum += cost;
        rowsHtml +=
          '<tr><td>' +
          moLabel +
          '</td><td class="rpt-n">' +
          (days != null ? days : '-') +
          '</td><td class="rpt-n">' +
          _wdN(kwh) +
          '</td><td class="rpt-n">' +
          _wdN(kw, 2) +
          '</td><td class="rpt-n">' +
          (facKw ? _wdN(facKw, 2) : '—') +
          '</td><td class="rpt-n">' +
          (energy$ ? _wdC(energy$) : '—') +
          '</td><td class="rpt-n">' +
          (demand$ ? _wdC(demand$) : '—') +
          '</td><td class="rpt-n">' +
          _wdC(cost) +
          '</td><td class="rpt-n">' +
          (effKwh ? '$' + effKwh.toFixed(4) : '—') +
          '</td><td class="rpt-n">' +
          (effKw ? '$' + effKw.toFixed(2) : '—') +
          '</td></tr>';
      } else {
        var therms = _wdBillTherms(bill);
        var effRateT = therms > 0 ? cost / therms : 0;
        sums[1].sum += therms;
        sums[2].sum += cost;
        rowsHtml +=
          '<tr><td>' +
          moLabel +
          '</td><td class="rpt-n">' +
          (days != null ? days : '-') +
          '</td><td class="rpt-n">' +
          _wdN(therms, 1) +
          '</td><td class="rpt-n">' +
          _wdC(cost) +
          '</td><td class="rpt-n">' +
          (effRateT ? '$' + effRateT.toFixed(4) : '—') +
          '</td></tr>';
      }
    });
    if (isElec) {
      // Single source of truth (2026-09-22): override the Total row's kW with the canonical
      // getMeterBaselineTotals().billedKW figure — the SAME helper the header strip, Project
      // Baseline panel, and page 3's Building Baseline Data table read — instead of trusting
      // this table's own per-row accumulation to stay in sync. Falls back to the per-row sum
      // above only if the meter/helper isn't available (should not happen in the report path).
      if (meter && typeof getMeterBaselineTotals === 'function') {
        var _blTot = getMeterBaselineTotals(meter, (meter.bills || []).slice(), meter.inclusive !== false);
        if (_blTot && _blTot.billedKW > 0) sums[2].sum = _blTot.billedKW;
      }
      // Facilities kW (item 5a, 2026-09-23): Total = the 12-month rolling-peak ratchet value
      // (a max, never a sum — the same monthly figure repeats on the bill), Average = mean.
      // _wdElecCostReconciliation is the single source for both this Total row AND the
      // footnote built below (also reused by page 3) — one accumulation, never two.
      _elecReconciliation = _wdElecCostReconciliation(bl);
      var _rc = _elecReconciliation || { facKwMax: 0, facKwAvg: 0 };
      sums[3].text = _rc.facKwMax ? _wdN(_rc.facKwMax, 2) : '—';
      sums[3].avgText = _rc.facKwAvg > 0 ? _wdN(_rc.facKwAvg, 2) : '—';
      sums[7].text = sums[1].sum > 0 && sums[4].sum > 0 ? '$' + (sums[4].sum / sums[1].sum).toFixed(4) : '—';
      sums[8].text = sums[2].sum > 0 && sums[5].sum > 0 ? '$' + (sums[5].sum / sums[2].sum).toFixed(2) : '—';
      // Average row rate cells (2026-09-22, cold-review fix): average = total $ / total units,
      // the SAME method as the Total row directly above — for an effective rate the annual
      // figure and the "average of the monthly rate" are the same number, so the Average row
      // repeats the Total row's own value rather than leaving these two cells blank.
      sums[7].avgText = sums[7].text;
      sums[8].avgText = sums[8].text;
    } else {
      sums[3].text = sums[1].sum > 0 ? '$' + (sums[2].sum / sums[1].sum).toFixed(4) : '—';
      sums[3].avgText = sums[3].text;
    }
    // Average Billing Days = mean over the rows that have days (Total / daysRowCount), not / 12.
    sums[0].avgSum = daysRowCount ? (sums[0].sum * (bl.rows.length || 1)) / daysRowCount : 0;
    var totAvg = _rptTotalAvgRow(sums, 'TOTAL (Annual)', bl.rows.length || 1);
    // The 10 columns of the electric bills do not fit one page width at 10 pt: two tables, the month in both.
    return _rptQSplitWideTables(
      '<table class="rpt-table rpt-table-compact rpt-mp-dense"><thead>' +
        head +
        '</thead><tbody>' +
        rowsHtml +
        totAvg +
        '</tbody></table>',
      8,
      1,
    );
  }
  var _elecReconciliation = null;
  var elecTableHtml = meterTable(d.elecBL, d.elecMeter, true);
  // Annual electric cost reconciliation footnote (item 5a, 2026-09-23): shows every dollar
  // component of the Total Cost row so a reader can verify Energy + Billed kW + Facilities kW
  // + Other Charges sums to the printed annual Total — answers "why does the electric data
  // not have a facilities kW?" with the actual dollars, not just the usage column above.
  var elecReconHtml = '';
  if (_elecReconciliation) {
    var _r = _elecReconciliation;
    elecReconHtml =
      '<div class="rpt-su" style="font-size:10px">' +
      'Annual electric cost reconciliation: Energy ' +
      _wdC(_r.energy) +
      ' + Billed kW ' +
      _wdC(_r.billedKwCost) +
      ' + Facilities kW ' +
      _wdC(_r.facKwCost) +
      ' + Other Charges (customer, RKVA, franchise fee) ' +
      _wdC(_r.otherCharges) +
      ' = Total ' +
      _wdC(_r.energy + _r.billedKwCost + _r.facKwCost + _r.otherCharges) +
      ' (printed annual Total Cost: ' +
      _wdC(_r.total) +
      ').' +
      '</div>';
  }

  var body =
    '<div class="rpt-su">' +
    WD_TEXT.billsIntro(_wdMonthLabel(d.elecBL, 0), _wdMonthLabel(d.elecBL, 11)) +
    (d.cfg && d.cfg.demandFloorKw > 0 ? ' ' + WD_TEXT.demandFloorNote(d.cfg.demandFloorKw) : '') +
    '</div>' +
    '<h2>Electric — ' +
    (d.elecMeter ? 'Account ' + (d.elecMeter.account || '—') : 'No electric meter') +
    '</h2>' +
    elecTableHtml +
    elecReconHtml +
    '<h2>Natural Gas — ' +
    (d.gasMeter ? 'Account ' + (d.gasMeter.account || '—') : 'No gas meter') +
    '</h2>' +
    meterTable(d.gasBL, d.gasMeter, false);

  return rptPage(n, 'Raw Utility Bill Data', body, {
    data: { project: d.project },
    letterhead: false,
  });
}

// =========================================================================
// PAGE 2 — Baseline Selection + Weather Normalization
// =========================================================================
function rptPageWoodlandBaseline(n, d) {
  var bl = d.elecBL;
  var body = '';
  body += '<div class="rpt-su">' + WD_TEXT.baselineIntro(_wdMonthLabel(bl, 0), _wdMonthLabel(bl, 11)) + '</div>';

  if (bl && bl.regrCoeffs) {
    var rc = bl.regrCoeffs;
    // Calc re-audit defect #3 (2026-09-22): the regression coefficients are rounded to 4
    // decimals ONCE, here, and that SAME rounded value is used for the equation box, every
    // row's Calculation cell, AND the actual Predicted-kWh arithmetic below — previously the
    // equation box showed 4dp, the per-row Calculation cell independently re-rounded to 2dp,
    // and the real math used the full, unrounded coefficient, so a reader plugging the PRINTED
    // (4dp) coefficients into the PRINTED formula got a different Predicted kWh than what was
    // printed (March 2026: reader's 57,484.51 → rounds to 57,485; printed value was 57,484,
    // computed from a hidden, more-precise intercept/slope). Rounding the coefficient to the
    // printed precision before using it for the calculation makes the printed formula the
    // ACTUAL formula — no hidden precision anywhere.
    var rc4 = {
      type: rc.type,
      intercept: _wdRoundHalfUp(rc.intercept, 4),
      slopeHDD: rc.slopeHDD != null ? _wdRoundHalfUp(rc.slopeHDD, 4) : null,
      slopeCDD: rc.slopeCDD != null ? _wdRoundHalfUp(rc.slopeCDD, 4) : null,
      slope: rc.slope != null ? _wdRoundHalfUp(rc.slope, 4) : null,
    };
    var eqn = 'Electric kWh = ' + rc4.intercept.toFixed(4) + ' × Days';
    if (rc4.type === 'dual') eqn += rptSignedTerm(rc4.slopeHDD, 4) + ' × HDD' + rptSignedTerm(rc4.slopeCDD, 4) + ' × CDD';
    else if (rc4.type === 'hdd') eqn += rptSignedTerm(rc4.slope, 4) + ' × HDD';
    else eqn += rptSignedTerm(rc4.slope, 4) + ' × CDD';

    body +=
      '<h2>Electric Use Regression Model (' +
      bl.regrType +
      ')</h2>' +
      '<div style="font-family:var(--rpt-mono);font-size:11px;background:var(--rpt-code-bg);border:1px solid var(--rpt-code-border);border-radius:3px;padding:5px 8px;margin:2px 0 8px;color:var(--rpt-code-text)">' +
      eqn +
      '</div>' +
      '<div class="rpt-su" style="font-size:10px">' +
      "This equation is fit to the building's own 12 months of billed electric use and weather data (the Predicted kWh vs. Actual kWh columns below show the match). Its R² of " +
      bl.r2.toFixed(3) +
      ' means the equation accounts for ' +
      (bl.r2 * 100).toFixed(1) +
      '% of the month-to-month change in billed kWh over the baseline period; 1.000 would be a perfect match to every billed month.' +
      '</div>';

    var rows = '';
    // Calc re-audit defect #1 (2026-09-22): 6 non-label columns (Days, HDD, CDD, Calculation,
    // Predicted kWh, Actual kWh) need exactly 6 entries here — this table previously had only 4,
    // silently shifting the HDD total under Days, the CDD total under HDD, etc., and never
    // showing a Days total/average at all.
    var sums = [
      { sum: 0, dec: 0 }, // Days
      { sum: 0, dec: 0 }, // HDD
      { sum: 0, dec: 0 }, // CDD
      { sum: 0, fmt: 'text', text: '' }, // Calculation — no meaningful total/average
      { sum: 0, dec: 0 }, // Predicted kWh
      { sum: 0, dec: 0 }, // Actual kWh
    ];
    bl.months.forEach(function (ym) {
      var moIdx = parseInt(ym.split('-')[1], 10) - 1;
      var moLabel = WOODLAND_MO_FULL[moIdx] + ' ' + ym.split('-')[0];
      var days = calDaysInMonth(ym);
      var wx = d.wxByYm[ym] || { hdd: 0, cdd: 0 };
      var hddR = _wdRoundHalfUp(wx.hdd || 0, 0);
      var cddR = _wdRoundHalfUp(wx.cdd || 0, 0);
      // Use the SAME rounded HDD/CDD shown in the row for the actual arithmetic too, for the
      // same reproducibility reason the coefficients are pre-rounded above.
      var predicted = rc4.intercept * days;
      var calc = rc4.intercept.toFixed(4) + '×' + days;
      if (rc4.type === 'dual') {
        predicted += rc4.slopeHDD * hddR + rc4.slopeCDD * cddR;
        calc += rptSignedTerm(rc4.slopeHDD, 4) + '×' + hddR + rptSignedTerm(rc4.slopeCDD, 4) + '×' + cddR;
      } else if (rc4.type === 'hdd') {
        predicted += rc4.slope * hddR;
        calc += rptSignedTerm(rc4.slope, 4) + '×' + hddR;
      } else {
        predicted += rc4.slope * cddR;
        calc += rptSignedTerm(rc4.slope, 4) + '×' + cddR;
      }
      predicted = _wdRoundHalfUp(Math.max(0, predicted), 0);
      var row = bl.rows.find(function (r) {
        return r.ym === ym;
      });
      var actual = _wdRoundHalfUp(row ? parseBillNumberOrZero(row.bill.kwh) : 0, 0);
      sums[0].sum += days;
      sums[1].sum += hddR;
      sums[2].sum += cddR;
      sums[4].sum += predicted;
      sums[5].sum += actual;
      rows +=
        '<tr><td>' +
        moLabel +
        '</td><td class="rpt-n">' +
        days +
        '</td><td class="rpt-n">' +
        hddR +
        '</td><td class="rpt-n">' +
        cddR +
        '</td><td style="font-family:var(--rpt-mono);font-size:9px">' +
        calc +
        '</td><td class="rpt-n">' +
        _wdN(predicted) +
        '</td><td class="rpt-n">' +
        _wdN(actual) +
        '</td></tr>';
    });
    body +=
      '<table class="rpt-table rpt-table-wrap rpt-mp-dense" style="table-layout:fixed"><thead><tr><th style="width:14%">Month</th><th class="rpt-n" style="width:12%;white-space:normal;line-height:1.2">Calendar<br>Days</th><th class="rpt-n" style="width:8%">HDD</th><th class="rpt-n" style="width:8%">CDD</th><th style="width:32%">Calculation</th><th class="rpt-n" style="width:13%">Predicted kWh</th><th class="rpt-n" style="width:13%">Actual kWh</th></tr></thead><tbody>' +
      rows +
      _rptTotalAvgRow(sums, 'TOTAL (Annual)', bl.months.length || 1) +
      '</tbody></table>';
  }

  body += '<h2>Natural Gas Baseline</h2>' + '<div class="rpt-su">' + WD_TEXT.gasBaseline + '</div>';

  return rptPage(n, 'Baseline Selection & Weather Normalization', body, {
    data: { project: d.project },
    letterhead: false,
  });
}

// _wdElecCostReconciliation(bl) — item 5a (2026-09-23): the annual dollar-component
// breakdown of an electric baseline (Energy, Billed kW, Facilities kW, Other Charges =
// customer + RKVA + tax-exempt delivery + bill offset + franchise fee — the SAME fields the
// Bills tab condensed-view "Other Charges $" column sums) plus the facilities-kW ratchet peak
// and mean. Shared by page 1's own footnote and page 3 below so both pages describe the exact
// same annual totals from the exact same 12-month baseline bill rows.
function _wdElecCostReconciliation(bl) {
  if (!bl || !bl.rows || !bl.rows.length) return null;
  var out = { energy: 0, billedKwCost: 0, facKwCost: 0, otherCharges: 0, total: 0, facKwMax: 0, facKwSum: 0 };
  bl.rows.forEach(function (r) {
    var b = r.bill;
    out.energy += getBillKwhCost(b);
    out.billedKwCost += getBillKwCost(b);
    // getBillFacKWCost (computations/rates.js) — the ONE accessor for Facilities kW Cost
    // (2026-09-23 single-source fix); never read b.facKWCost/facilitiesCharge directly.
    var facKwCost = getBillFacKWCost(b);
    out.facKwCost += facKwCost;
    out.otherCharges +=
      (parseBillNumberOrZero(b.customerCharge)) +
      (parseBillNumberOrZero(b.rkvaCharge)) +
      (parseBillNumberOrZero(b.taxExemptDelivery)) +
      (parseBillNumberOrZero(b.billOffset)) +
      (parseBillNumberOrZero(b.franchiseFee));
    out.total += parseBillNumberOrZero(b.totalCost);
    var facKw = parseBillNumberOrZero(b.facKW);
    out.facKwMax = Math.max(out.facKwMax, facKw);
    out.facKwSum += facKw;
  });
  out.facKwAvg = out.facKwSum / bl.rows.length;
  return out;
}

// =========================================================================
// PAGE 3 — Baseline Summary
// REUSES rptBuildBaselineDataTable() (app/report-engine.js) — the site's own "Building
// Baseline Data" table from the standard report's per-building summary page: stats strip
// (Square Feet, Electric Use/SF, Utility Cost/SF, Avg Electric Rate, Avg Gas Rate, Site EUI,
// Total Annual Utility Cost) + Jan-Dec grid with Electric (kWh, Actual kW, Billed kW, kW Cost,
// Energy Cost, Electric Cost, $/kWh), Gas (Therms, Gas Cost, $/Therm) and Total Cost columns +
// the Annual row (kW columns = 12-month average, the site's convention). Sourced from
// collectReportData()'s b.baselineMaps — the same aggregation every other site view uses —
// never a second, parallel re-summation of raw bills. The reconciliation footnote below (item
// 5a, 2026-09-23) adds the Facilities kW ratchet + the full dollar-component breakdown that
// the shared table's "kW Cost" column folds together, without changing that shared table's
// column layout (it is reused by every other building's report too).
// =========================================================================
function rptPageWoodlandSummary(n, d) {
  var body =
    '<div class="rpt-su">' + WD_TEXT.summaryIntro(_wdMonthLabel(d.elecBL, 0), _wdMonthLabel(d.elecBL, 11)) + '</div>';
  var tbl = d.siteBuilding
    ? rptBuildBaselineDataTable(d.siteBuilding, { project: d.project, reportOptions: null }, { has: d.baselineHas })
    : '';
  body += tbl ? _rptQSplitWideTables(tbl, 10, 1) : '<div class="rpt-su">No baseline month data is available for this building.</div>';
  if (tbl) {
    body +=
      '<div class="rpt-su" style="font-size:10px">' +
      WD_TEXT.summaryFootnote(d.building.sqft) +
      (d.cfg && d.cfg.demandFloorKw > 0 ? ' ' + WD_TEXT.demandFloorNote(d.cfg.demandFloorKw) : '') +
      '</div>';
    var _r3 = _wdElecCostReconciliation(d.elecBL);
    if (_r3) {
      body +=
        '<div class="rpt-su" style="font-size:10px">' +
        'Facilities kW (12-month rolling-peak ratchet): ' +
        _wdN(_r3.facKwMax, 2) +
        ' kW peak, ' +
        _wdN(_r3.facKwAvg, 2) +
        ' kW average — ' +
        _wdC(_r3.facKwCost) +
        ' of the annual electric total. Annual electric cost reconciliation: Energy ' +
        _wdC(_r3.energy) +
        ' + Billed kW ' +
        _wdC(_r3.billedKwCost) +
        ' + Facilities kW ' +
        _wdC(_r3.facKwCost) +
        ' + Other Charges (customer, RKVA, franchise fee) ' +
        _wdC(_r3.otherCharges) +
        ' = Total ' +
        _wdC(_r3.energy + _r3.billedKwCost + _r3.facKwCost + _r3.otherCharges) +
        ' (printed annual Total Cost: ' +
        _wdC(_r3.total) +
        ').' +
        '</div>';
    }
  }
  return rptPage(n, 'Baseline Summary', body, {
    data: { project: d.project },
    letterhead: false,
  });
}

// =========================================================================
// PAGE 4 — HVAC Cooling and Heating Load
// Same presentation as the site's HVAC Load Estimation tab: a results strip (annual totals +
// HVAC shares) over a monthly breakdown table. Numbers come from d.hvac (_wdComputeHvacSplit):
// baseload method (3 lowest months); heating share on a common kBtu basis. Electric heating is
// not separated by this method and the page says so.
// =========================================================================
function rptPageWoodlandHVAC(n, d) {
  var h = d.hvac || {};
  function stat(label, val) {
    return '<div><div class="bl-stat-label">' + label + '</div><div class="bl-stat-val">' + val + '</div></div>';
  }
  var body = '<div class="rpt-su">' + WD_TEXT.hvacIntro + '</div>';

  var stats = [
    stat('Annual Electric Use (kWh)', _wdN(h.elecKwh || 0)),
    stat('Annual Gas Use (Therms)', _wdN(h.gasTherms || 0, 1)),
  ];
  if (h.gasHeatTherms != null) stats.push(stat('Heating Energy — Gas (Therms)', _wdN(h.gasHeatTherms, 1)));
  if (h.coolKwh != null) {
    stats.push(stat('Heating Energy — Elec (kWh)', 'Not separated'));
    stats.push(stat('Cooling Energy (kWh)', _wdN(h.coolKwh)));
    stats.push(stat('Cooling Share of Electric Use', h.coolPct.toFixed(1) + '%'));
    stats.push(stat('Heating (Gas) Share of HVAC Load', h.heatPct.toFixed(1) + '%'));
    stats.push(stat('Cooling Share of HVAC Load', h.coolSharePct.toFixed(1) + '%'));
  }
  body +=
    '<div style="border:1px solid var(--rpt-page-text);margin:8px 0 10px"><div class="rpt-bl-stats">' +
    stats.join('') +
    '</div></div>';

  if (h.coolKwh == null) {
    body += '<div class="rpt-su">' + WD_TEXT.hvacNoSplit + '</div>';
    return rptPage(n, WD_TEXT.hvacTitle, body, {
      data: { project: d.project },
      letterhead: false,
    });
  }

  var sums = [
    { sum: 0, dec: 0 }, // billed kWh
    { sum: 0, dec: 0 }, // cooling kWh
    { sum: 0, dec: 0 }, // non-cooling kWh
    { sum: 0, dec: 1 }, // therms
    { sum: 0, dec: 1 }, // gas heating therms
  ];
  var rows = '';
  h.months.forEach(function (m) {
    sums[0].sum += m.actualKwh;
    sums[1].sum += m.coolKwh;
    sums[2].sum += m.otherKwh;
    sums[3].sum += m.therms;
    sums[4].sum += m.gasHeatTherms;
    rows +=
      '<tr><td>' +
      WOODLAND_MO_ABBR[m.mo] +
      '</td><td class="rpt-n">' +
      _wdN(m.actualKwh) +
      '</td><td class="rpt-n">' +
      _wdN(m.coolKwh) +
      '</td><td class="rpt-n">' +
      _wdN(m.otherKwh) +
      '</td><td class="rpt-n">' +
      _wdN(m.therms, 1) +
      '</td><td class="rpt-n">' +
      _wdN(m.gasHeatTherms, 1) +
      '</td></tr>';
  });
  body +=
    '<h2>Monthly Cooling / Heating Breakdown</h2>' +
    '<table class="rpt-table rpt-table-compact rpt-mp-dense"><thead><tr><th style="width:16%">Month</th><th class="rpt-n" style="width:16%">Billed kWh</th><th class="rpt-n" style="width:20%">Cooling kWh (above ' +
    _wdN(h.baseloadElec) +
    ' baseload)</th><th class="rpt-n" style="width:16%">Non-cooling kWh</th><th class="rpt-n" style="width:16%">Gas Therms</th><th class="rpt-n" style="width:16%">Gas Heating Therms' +
    (h.baseloadGas != null ? ' (above ' + _wdN(h.baseloadGas, 1) + ' baseload)' : '') +
    '</th></tr></thead><tbody>' +
    rows +
    _rptTotalAvgRow(sums, 'TOTAL (Annual)', h.months.length || 1) +
    '</tbody></table>' +
    '<div class="rpt-su" style="font-size:10px">' +
    WD_TEXT.hvacShares(h) +
    '</div>';

  return rptPage(n, WD_TEXT.hvacTitle, body, {
    data: { project: d.project },
    letterhead: false,
  });
}

// =========================================================================
// PAGE 5 — BAS Savings Calculation — Setpoints, Method and Per-Month Detail
// Returns { html, count }: zero or more "Current Zone Setpoints" sheets (Equipment Matrix
// rows for this building, 42 zones per sheet), then the Setpoints & Method sheet, then the
// Per-Month Detail & Result sheet. Callers reserve `count` consecutive page numbers.
// =========================================================================
var WOODLAND_ZONES_PER_PAGE = 42;

function rptPageWoodlandBASCalc(n, d) {
  var optA = d.options[0];
  var zones = d.zones || [];
  var pages = [];
  var pageNo = n;

  function sp(v) {
    return v == null ? '—' : _wdN(v, 0) + '°F';
  }

  // ---- Zone setpoint sheets (only when the Equipment Matrix has rows for this building) ----
  var zoneChunks = [];
  for (var zi = 0; zi < zones.length; zi += WOODLAND_ZONES_PER_PAGE)
    zoneChunks.push(zones.slice(zi, zi + WOODLAND_ZONES_PER_PAGE));
  zoneChunks.forEach(function (chunk, ci) {
    var rows = chunk
      .map(function (z) {
        return (
          '<tr><td>' +
          z.zone +
          '</td><td class="rpt-n">' +
          sp(z.occHeat) +
          '</td><td class="rpt-n">' +
          sp(z.occCool) +
          '</td><td class="rpt-n">' +
          sp(z.unoccHeat) +
          '</td><td class="rpt-n">' +
          sp(z.unoccCool) +
          '</td><td>' +
          z.schedule +
          '</td><td>' +
          (z.complete ? 'Both occupied setpoints found' : 'Occupied setpoint missing') +
          '</td></tr>'
        );
      })
      .join('');
    var complete = chunk.filter(function (z) {
      return z.complete;
    }).length;
    var body =
      '<div class="rpt-su">Current setpoints for each zone in this building (' +
      zones.length +
      ' zones, sheet ' +
      (ci + 1) +
      ' of ' +
      zoneChunks.length +
      '). ' +
      complete +
      ' of ' +
      chunk.length +
      ' zones on this sheet have both occupied setpoints on record.</div>' +
      '<table class="rpt-table rpt-table-wrap rpt-mp-dense" style="table-layout:fixed"><thead><tr><th style="width:24%">Zone</th><th class="rpt-n" style="width:11%">Occupied Heating</th><th class="rpt-n" style="width:11%">Occupied Cooling</th><th class="rpt-n" style="width:11%">Unoccupied Heating</th><th class="rpt-n" style="width:11%">Unoccupied Cooling</th><th style="width:16%" title="Effective schedule (one day, from WebCTRL export)">Effective schedule (one day, from WebCTRL export)</th><th style="width:16%">Status</th></tr></thead><tbody>' +
      rows +
      '</tbody></table>';
    pages.push(
      rptPage(pageNo++, 'BAS Savings Calculation — Current Zone Setpoints', body, {
        data: { project: d.project },
        letterhead: false,
      }),
    );
  });

  // ---- Setpoints & Method sheet ----
  var cfg = d.cfg;
  var body =
    '<div class="rpt-su">' +
    WD_TEXT.basGlossary +
    '</div>' +
    '<div class="rpt-su">' +
    WD_TEXT.methodIntro(optA.letter, optA.heatSP, optA.coolSP) +
    '</div>';
  if (!zones.length) {
    body += '<div class="rpt-su">' + WD_TEXT.zoneFallback + '</div>';
  } else {
    body += '<div class="rpt-su">' + WD_TEXT.zonesListed(zones.length, zoneChunks.length > 1) + '</div>';
  }
  body +=
    '<h2>Occupied Setpoints — Current and Proposed by Option</h2>' +
    '<table class="rpt-table rpt-mp-dense"><thead><tr><th>Option</th><th class="rpt-n">Occupied Heating Setpoint</th><th class="rpt-n">Occupied Cooling Setpoint</th></tr></thead><tbody>' +
    '<tr><td>Current</td><td class="rpt-n">' +
    sp(cfg.curOccHeat) +
    '</td><td class="rpt-n">' +
    sp(cfg.curOccCool) +
    '</td></tr>' +
    d.options
      .map(function (o) {
        return (
          '<tr><td>Option ' +
          o.letter +
          '</td><td class="rpt-n">' +
          sp(o.heatSP) +
          '</td><td class="rpt-n">' +
          sp(o.coolSP) +
          '</td></tr>'
        );
      })
      .join('') +
    '</tbody></table>';
  if (optA) {
    var R = optA.rates;
    body +=
      '<h2>' +
      WD_TEXT.ratesTitle(optA.letter) +
      '</h2>' +
      '<div class="rpt-su" style="font-size:10px">' +
      WD_TEXT.ratesNote(optA.letter) +
      '</div>' +
      '<table class="rpt-table rpt-mp-dense"><thead><tr><th>Rate</th><th class="rpt-n">Summer (Jun–Sep)</th><th class="rpt-n">Winter (Oct–May)</th></tr></thead><tbody>' +
      '<tr><td>Natural gas ($/Therm)</td><td class="rpt-n">$' +
      R.gasSummer.toFixed(3) +
      '</td><td class="rpt-n">$' +
      R.gasWinter.toFixed(3) +
      '</td></tr>' +
      '<tr><td>Electric energy ($/kWh)</td><td class="rpt-n">$' +
      R.kwhSummer.toFixed(4) +
      '</td><td class="rpt-n">$' +
      R.kwhWinter.toFixed(4) +
      '</td></tr>' +
      '<tr><td>Electric demand ($/kW)</td><td class="rpt-n">$' +
      R.kwSummer.toFixed(3) +
      '</td><td class="rpt-n">$' +
      R.kwWinter.toFixed(3) +
      '</td></tr>' +
      '</tbody></table>';
  }
  body += '<h2>Actuator Coverage</h2><div class="rpt-su">' + WD_TEXT.actuatorCoverage(cfg) + '</div>';
  pages.push(
    rptPage(pageNo++, 'BAS Savings Calculation — Setpoints & Method', body, {
      data: { project: d.project },
      letterhead: false,
    }),
  );

  // ---- Per-Month Detail & Result sheet ----
  var body2 = '<div class="rpt-su" style="font-size:10px;margin-bottom:2px">' + WD_TEXT.basis(cfg) + '</div>';
  if (optA) {
    var rows = '';
    // Heat Therms / Cool kWh are shown at 2 decimal places — the SAME precision they're stored
    // at in the measure data (lossless) — so a reader multiplying the shown operand by the shown
    // seasonal rate reproduces the shown $ cell to the penny, and the row's Gas+Elec+Demand $
    // cells (summed left to right, matching mo.total$'s own order) reproduce Total $ Saved.
    var sums = [
      { sum: 0, dec: 2 }, // heat therms
      { sum: 0, dec: 2, fmt: 'c' }, // gas $
      { sum: 0, dec: 2 }, // cool kwh
      { sum: 0, dec: 2, fmt: 'c' }, // elec $
      { sum: 0, dec: 2 }, // demand kW
      { sum: 0, dec: 2, fmt: 'c' }, // demand $
      { sum: 0, dec: 2, fmt: 'c' }, // total $
    ];
    for (var i = 0; i < 12; i++) {
      var mo = optA.monthly[i];
      sums[0].sum += optA.gas[i] || 0;
      sums[1].sum += mo.gas$;
      sums[2].sum += optA.kwh[i] || 0;
      sums[3].sum += mo.elec$;
      sums[4].sum += optA.kw[i] || 0;
      sums[5].sum += mo.dem$;
      sums[6].sum += mo.total$;
      rows +=
        '<tr><td>' +
        WOODLAND_MO_ABBR[i] +
        (mo.summer ? ' (S)' : ' (W)') +
        '</td>' +
        '<td class="rpt-n">' +
        _wdN(optA.gas[i] || 0, 2) +
        '</td><td class="rpt-n">' +
        _wdC(mo.gas$) +
        '</td>' +
        '<td class="rpt-n">' +
        _wdN(optA.kwh[i] || 0, 2) +
        '</td><td class="rpt-n">' +
        _wdC(mo.elec$) +
        '</td>' +
        '<td class="rpt-n">' +
        _wdN(optA.kw[i] || 0, 2) +
        '</td><td class="rpt-n">' +
        _wdC(mo.dem$) +
        '</td><td class="rpt-n" style="font-weight:600">' +
        _wdC(mo.total$) +
        '</td></tr>';
    }
    body2 +=
      '<h2 style="margin:4px 0 2px">Per-Month Calculation Grid — Option ' +
      optA.letter +
      '</h2>' +
      '<table class="rpt-table rpt-table-wrap rpt-mp-dense" style="table-layout:fixed"><thead><tr><th style="width:12%">Month (S = Jun–Sep, W = Oct–May)</th><th class="rpt-n" style="width:13%">Heat Therms Saved</th><th class="rpt-n" style="width:12%">Gas $ Saved</th><th class="rpt-n" style="width:13%">Cool kWh Saved</th><th class="rpt-n" style="width:13%">Elec Energy $ Saved</th><th class="rpt-n" style="width:12%">Demand kW Saved</th><th class="rpt-n" style="width:12%">Demand $ Saved</th><th class="rpt-n" style="width:13%">Total $ Saved</th></tr></thead><tbody>' +
      rows +
      _rptTotalAvgRow(sums, 'TOTAL (Annual)', optA.monthly.length || 1) +
      '</tbody></table>' +
      '<h2 style="margin:4px 0 2px">Result</h2>' +
      '<table class="rpt-table rpt-mp-dense" style="margin:2px 0"><tbody>' +
      '<tr class="rpt-tot"><td style="padding:2px 6px">Annual $ saved</td><td class="rpt-n" style="padding:2px 6px">' +
      _wdC(optA.annualTotal$) +
      '</td></tr>' +
      '<tr><td style="padding:2px 6px">' +
      WD_TEXT.clientShareLabel(cfg) +
      '</td><td class="rpt-n" style="padding:2px 6px">' +
      _wdC(optA.clientShare$) +
      '</td></tr>' +
      '<tr class="rpt-tot"><td style="padding:2px 6px">' +
      WD_TEXT.cscShareLabel(cfg) +
      '</td><td class="rpt-n" style="padding:2px 6px">' +
      _wdC(optA.cscShare$) +
      '</td></tr>' +
      '</tbody></table>' +
      '<div class="rpt-su" style="font-size:10px;margin-top:2px">' +
      WD_TEXT.sharedSavings(cfg) +
      '</div>';
  }
  pages.push(
    rptPage(pageNo++, 'BAS Savings Calculation — Per-Month Detail & Result', body2, {
      data: { project: d.project },
      letterhead: false,
    }),
  );

  return { html: pages.join(''), count: pages.length };
}

// =========================================================================
// PAGE 6 — Table of All Savings Options (A/B/C)
// =========================================================================
function rptPageWoodlandOptions(n, d) {
  var cfg = d.cfg;
  var body =
    '<div class="rpt-su">' +
    WD_TEXT.optionsIntro(cfg) +
    '</div>' +
    // 8 columns, widths sum to exactly 100% (table-layout:fixed truncates every column
    // proportionally when widths overrun). Option+Setpoint merged into one cell and the three
    // $ components merged into one "$ Saved: Gas / Electric / Demand" cell so Word's narrower
    // usable width never wraps a dollar figure mid-number; the per-component breakdown is also
    // in full in the Show-your-work line below each row and in the Page 5 per-month grid.
    '<table class="rpt-table rpt-table-wrap rpt-mp-dense" style="table-layout:fixed"><thead><tr>' +
    '<th style="width:16%">Option</th>' +
    '<th class="rpt-n" style="width:9%">Heat Therms Saved</th>' +
    '<th class="rpt-n" style="width:9%">Cool kWh Saved</th>' +
    '<th class="rpt-n" style="width:9%">Demand kW Saved</th>' +
    '<th class="rpt-n" style="width:22%">$ Saved: Gas / Electric / Demand</th>' +
    '<th class="rpt-n" style="width:12%">Total $ Saved</th>' +
    '<th class="rpt-n" style="width:12%">' +
    WD_TEXT.clientShareHdr(cfg) +
    '</th>' +
    '<th class="rpt-n" style="width:11%">' +
    WD_TEXT.cscShareHdr(cfg) +
    '</th>' +
    '</tr></thead><tbody>';

  // sums[3] (the combined $ column) is filled in AFTER the loop below — its Total/Average rows
  // can't be a single _wdC(sum), each running sum (gas/elec/demand) is tracked separately
  // (gasSumAll/elecSumAll/demSumAll) and formatted into one "$X / $Y / $Z" cell.
  var sums = [
    { sum: 0, dec: 1 }, // Heat Therms Saved
    { sum: 0, dec: 0 }, // Cool kWh Saved
    { sum: 0, dec: 2 }, // Demand kW Saved (sum of the 12 monthly values)
    { sum: 0, fmt: 'text', text: '', avgText: '' }, // $ Saved: Gas / Electric / Demand
    { sum: 0, dec: 2, fmt: 'c' }, // Total $ Saved
    { sum: 0, dec: 2, fmt: 'c' }, // Client Share
    { sum: 0, dec: 2, fmt: 'c' }, // CSC Share
  ];
  var gasSumAll = 0,
    elecSumAll = 0,
    demSumAll = 0;

  d.options.forEach(function (o) {
    var R = o.rates;
    sums[0].sum += o.annualHeatTherms;
    sums[1].sum += o.annualCoolKwh;
    sums[2].sum += o.demandKwSaved;
    sums[4].sum += o.annualTotal$;
    sums[5].sum += o.clientShare$;
    sums[6].sum += o.cscShare$;
    gasSumAll += o.annualGas$;
    elecSumAll += o.annualElec$;
    demSumAll += o.annualDem$;

    body +=
      '<tr><td>Option ' +
      o.letter +
      ' (' +
      o.heatSP +
      '°F / ' +
      o.coolSP +
      '°F)</td>' +
      '<td class="rpt-n">' +
      _wdN(o.annualHeatTherms, 1) +
      '</td><td class="rpt-n">' +
      _wdN(o.annualCoolKwh) +
      '</td>' +
      '<td class="rpt-n">' +
      _wdN(o.demandKwSaved, 2) +
      '</td><td class="rpt-n">' +
      _wdC(o.annualGas$) +
      ' / ' +
      _wdC(o.annualElec$) +
      ' / ' +
      _wdC(o.annualDem$) +
      '</td>' +
      '<td class="rpt-n" style="font-weight:700">' +
      _wdC(o.annualTotal$) +
      '</td><td class="rpt-n">' +
      _wdC(o.clientShare$) +
      '</td>' +
      '<td class="rpt-n">' +
      _wdC(o.cscShare$) +
      '</td></tr>';

    // Show-your-work sub-rows: one peak-summer month (August) and one peak-winter month
    // (January), literally spelled out, using THIS option's own stored rates. Every operand is
    // shown at its stored 2dp precision and summed in the same gas-then-electric-then-demand
    // order the code uses, so a reader's hand computation lands on the printed cent.
    var aug = o.monthly[7],
      jan = o.monthly[0];
    body +=
      '<tr><td colspan="8" style="font-size:10px;font-style:italic;color:var(--rpt-page-text);border-top:none">' +
      'Sample calculation — August (peak summer): ' +
      _wdN(o.gas[7], 2) +
      ' Therms × $' +
      R.gasSummer.toFixed(3) +
      ' + ' +
      _wdN(o.kwh[7], 2) +
      ' kWh × $' +
      R.kwhSummer.toFixed(4) +
      ' + ' +
      _wdN(o.kw[7], 2) +
      ' kW × $' +
      R.kwSummer.toFixed(3) +
      ' = ' +
      _wdC(aug.total$) +
      ' &nbsp; | &nbsp; January (peak winter): ' +
      _wdN(o.gas[0], 2) +
      ' Therms × $' +
      R.gasWinter.toFixed(3) +
      ' + ' +
      _wdN(o.kwh[0], 2) +
      ' kWh × $' +
      R.kwhWinter.toFixed(4) +
      ' + ' +
      _wdN(o.kw[0], 2) +
      ' kW × $' +
      R.kwWinter.toFixed(3) +
      ' = ' +
      _wdC(jan.total$) +
      '</td></tr>';
  });

  var nOpts = d.options.length || 1;
  sums[3].text = _wdC(gasSumAll) + ' / ' + _wdC(elecSumAll) + ' / ' + _wdC(demSumAll);
  sums[3].avgText = _wdC(gasSumAll / nOpts) + ' / ' + _wdC(elecSumAll / nOpts) + ' / ' + _wdC(demSumAll / nOpts);
  body += _rptTotalAvgRow(sums, 'TOTAL', nOpts) + '</tbody></table>';

  return rptPage(n, 'Savings Options Comparison — A / B / C', body, {
    data: { project: d.project },
    letterhead: false,
  });
}

// =========================================================================
// PAGE 7 — Charts of All Options (SVG <rect> idiom — survives PDF + docx rasterization)
// =========================================================================
function _woodlandGroupedBarSVG(options, series, title, unitFmt) {
  // series: [{key, label, colorVar}], one grouped bar cluster per option.
  var W = 700,
    H = 260,
    padL = 60,
    padR = 20,
    padT = 30,
    padB = 40;
  var chartW = W - padL - padR,
    chartH = H - padT - padB;
  var groupW = chartW / options.length;
  var barW = Math.min(38, (groupW - 20) / series.length);
  var maxVal = 0;
  options.forEach(function (o) {
    series.forEach(function (s) {
      maxVal = Math.max(maxVal, Math.abs(o[s.key]));
    });
  });
  if (maxVal === 0) maxVal = 1;
  var axisStep = _rptAxisStep(maxVal, 5);
  var axisSteps = Math.ceil(maxVal / axisStep - 1e-9);
  maxVal = axisStep * axisSteps;

  var gridLines = '',
    yLabels = '';
  for (var gi = 0; gi <= axisSteps; gi++) {
    var gv = axisStep * gi;
    var gy = padT + chartH - (gv / maxVal) * chartH;
    gridLines +=
      '<line x1="' +
      padL +
      '" y1="' +
      gy.toFixed(1) +
      '" x2="' +
      (W - padR) +
      '" y2="' +
      gy.toFixed(1) +
      '" stroke="var(--rpt-progress-bg)" stroke-width="0.5"/>';
    yLabels +=
      '<text x="' +
      (padL - 6) +
      '" y="' +
      (gy + 3).toFixed(1) +
      '" text-anchor="end" font-size="9" fill="var(--rpt-page-text)">' +
      unitFmt(gv) +
      '</text>';
  }

  var bars = '',
    xLabels = '';
  options.forEach(function (o, gi2) {
    var gx = padL + gi2 * groupW + (groupW - series.length * barW) / 2;
    series.forEach(function (s, si) {
      var v = o[s.key] || 0;
      var barH = Math.max(1, (v / maxVal) * chartH);
      var bx = gx + si * barW;
      var by = padT + chartH - barH;
      bars +=
        '<rect x="' +
        bx.toFixed(1) +
        '" y="' +
        by.toFixed(1) +
        '" width="' +
        (barW - 2) +
        '" height="' +
        barH.toFixed(1) +
        '" fill="' +
        s.colorVar +
        '" rx="1"/>';
    });
    xLabels +=
      '<text x="' +
      (padL + gi2 * groupW + groupW / 2).toFixed(1) +
      '" y="' +
      (H - 20) +
      '" text-anchor="middle" font-size="11" font-weight="700" fill="var(--rpt-page-text)">Option ' +
      o.letter +
      '</text>';
  });

  var legend = '';
  var legendX = padL;
  series.forEach(function (s, si2) {
    var lx = legendX;
    // Estimate label width at 9px font (~5.3px/char) plus the swatch (13px) and gap (24px)
    // between legend entries — a fixed 140px slot (the previous approach) overlapped the next
    // swatch/label whenever a label ran longer than ~23 characters (e.g. "Electric Energy $
    // Saved", measured colliding with "Demand $ Saved" in headed-browser verification).
    legendX = lx + 13 + s.label.length * 5.3 + 24;
    legend +=
      '<rect x="' +
      lx +
      '" y="' +
      (H - 8) +
      '" width="9" height="9" fill="' +
      s.colorVar +
      '"/><text x="' +
      (lx + 13) +
      '" y="' +
      (H - 1) +
      '" font-size="9" fill="var(--rpt-page-text)">' +
      s.label +
      '</text>';
  });

  return (
    '<svg width="' +
    W +
    '" height="' +
    H +
    '" viewBox="0 0 ' +
    W +
    ' ' +
    H +
    '" xmlns="http://www.w3.org/2000/svg">' +
    '<text x="' +
    W / 2 +
    '" y="16" text-anchor="middle" font-size="13" font-weight="700" fill="var(--rpt-blue)">' +
    title +
    '</text>' +
    gridLines +
    yLabels +
    bars +
    xLabels +
    legend +
    '<line x1="' +
    padL +
    '" y1="' +
    padT +
    '" x2="' +
    padL +
    '" y2="' +
    (padT + chartH) +
    '" stroke="var(--rpt-page-text)" stroke-width="0.5"/>' +
    '<line x1="' +
    padL +
    '" y1="' +
    (padT + chartH) +
    '" x2="' +
    (W - padR) +
    '" y2="' +
    (padT + chartH) +
    '" stroke="var(--rpt-page-text)" stroke-width="0.5"/>' +
    '</svg>'
  );
}

function rptPageSavingsOptionsCharts(n, d) {
  var opts = d.options;
  var dollarChart = _woodlandGroupedBarSVG(
    opts,
    [
      { key: 'annualGas$', label: 'Gas $ Saved', colorVar: 'var(--rpt-orange)' },
      { key: 'annualElec$', label: 'Electric Energy $ Saved', colorVar: 'var(--rpt-blue)' },
      { key: 'annualDem$', label: 'Demand $ Saved', colorVar: 'var(--rpt-green)' },
    ],
    'Annual $ Saved by Option — Gas / Electric Energy / Demand',
    function (v) {
      return '$' + Math.round(v).toLocaleString();
    },
  );
  var shareChart = _woodlandGroupedBarSVG(
    opts,
    [
      { key: 'clientShare$', label: WD_TEXT.clientShareHdr(d.cfg), colorVar: 'var(--rpt-blue)' },
      {
        key: 'cscShare$',
        label: WD_TEXT.cscShareHdr(d.cfg),
        colorVar: 'var(--rpt-eui-purple)',
      },
    ],
    'Shared-Savings Split by Option — Client / CSC',
    function (v) {
      return '$' + Math.round(v).toLocaleString();
    },
  );

  var body =
    '<div class="rpt-su">' +
    WD_TEXT.chartsIntro(d.cfg) +
    '</div>' +
    '<div id="woodlandChartsPage">' +
    '<div style="margin:10px 0">' +
    dollarChart +
    '</div>' +
    '<div style="margin:10px 0">' +
    shareChart +
    '</div>' +
    '</div>';

  return rptPage(n, 'Charts — Savings Options Comparison', body, { data: { project: d.project }, letterhead: false });
}

// =========================================================================
// the client-B xlsx exporter(data) — 4th export surface (ExcelJS, one sheet per page)
// =========================================================================
function _wdHexFromComputedColor(str) {
  if (!str) return 'FFFFFF';
  str = str.trim();
  if (str[0] === '#') return str.slice(1).toUpperCase();
  var m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(str);
  if (!m) return 'FFFFFF';
  function h(n) {
    return (parseInt(n, 10) & 255).toString(16).padStart(2, '0').toUpperCase();
  }
  return h(m[1]) + h(m[2]) + h(m[3]);
}
function _wdArgb(hex6) {
  return 'FF' + hex6;
}

// Reuses the exact rasterization technique _rptSwapChartSvgForPng (report-engine.js) already
// uses for the docx pipeline: resolve --rpt-* against the live root, draw as an Image, paint to
// an offscreen canvas, read back a PNG data URL. Kept as a separate small helper here (rather
// than importing the docx one) because it must NOT remove/replace the live preview's <svg> —
// docx's version mutates the DOM clone it's given; this one only reads.
function _wdSvgToPngDataUrl(svgEl, scale) {
  return new Promise(function (resolve) {
    var vb = (svgEl.getAttribute('viewBox') || '').trim().split(/\s+/).map(parseFloat);
    var vbW = vb.length === 4 ? vb[2] : 0,
      vbH = vb.length === 4 ? vb[3] : 0;
    var wCss = parseFloat(svgEl.getAttribute('width')) || vbW;
    var hCss = parseFloat(svgEl.getAttribute('height')) || vbH;
    if (!wCss || !hCss) return resolve(null);
    var clone = svgEl.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    var pxW = Math.round(wCss * (scale || 2)),
      pxH = Math.round(hCss * (scale || 2));
    clone.setAttribute('width', String(pxW));
    clone.setAttribute('height', String(pxH));
    var markup =
      typeof _rptResolveCssVarsAgainstRoot === 'function'
        ? _rptResolveCssVarsAgainstRoot(new XMLSerializer().serializeToString(clone))
        : new XMLSerializer().serializeToString(clone);
    var img = new Image();
    var timer = setTimeout(function () {
      resolve(null);
    }, 5000);
    img.onload = function () {
      clearTimeout(timer);
      try {
        var canvas = document.createElement('canvas');
        canvas.width = pxW;
        canvas.height = pxH;
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, pxW, pxH);
        ctx.drawImage(img, 0, 0, pxW, pxH);
        resolve({ dataUrl: canvas.toDataURL('image/png'), width: wCss, height: hCss });
      } catch (e) {
        resolve(null);
      }
    };
    img.onerror = function () {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
  });
}

async function exportWoodlandReportToXlsx(data) {
  if (!data) {
    showToast('No report data available');
    return;
  }
  try {
    await chLoadLib('exceljs'); // Matt 2026-11-19 d184cc83: load on first use
  } catch (e) {
    showToast('ExcelJS library not loaded', 'error');
    return;
  }
  showToast('Generating Excel workbook...');

  var rootStyle = getComputedStyle(document.documentElement);
  var HDR_HEX = _wdHexFromComputedColor(rootStyle.getPropertyValue('--rpt-table-th-bg'));
  var HDR_TEXT_HEX = _wdHexFromComputedColor(rootStyle.getPropertyValue('--rpt-table-th-text')) || 'FFFFFF';
  var TOT_HEX = _wdHexFromComputedColor(rootStyle.getPropertyValue('--rpt-table-tot-bg'));
  var TITLE_HEX = _wdHexFromComputedColor(rootStyle.getPropertyValue('--rpt-blue'));

  var wb = new ExcelJS.Workbook();
  wb.creator = 'CompanyHub';
  wb.created = new Date();

  function styleHeaderRow(row) {
    row.eachCell(function (cell) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: _wdArgb(HDR_HEX) } };
      cell.font = { bold: true, color: { argb: _wdArgb(HDR_TEXT_HEX) } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });
  }
  function styleTotalRow(row) {
    row.eachCell(function (cell) {
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: _wdArgb(TOT_HEX) } };
    });
  }
  function styleAvgRow(row) {
    row.eachCell(function (cell) {
      cell.font = { bold: true, italic: true };
    });
  }
  function titleRow(ws, text) {
    var row = ws.addRow([text]);
    row.font = { bold: true, size: 14, color: { argb: _wdArgb(TITLE_HEX) } };
    ws.addRow([]);
    return row;
  }
  function sumF(col, first, last) {
    return { formula: 'SUM(' + col + first + ':' + col + last + ')' };
  }
  function avgF(col, first, last) {
    return { formula: 'AVERAGE(' + col + first + ':' + col + last + ')' };
  }

  // ---- Sheet 1: Bills (energy vs demand split, same as Page 1) ----
  // Columns (item 5a, 2026-09-23): Facilities kW (E) and Facilities kW Cost (H) are their own
  // columns — the Demand Cost column is split into Billed kW Cost (G) + Facilities kW Cost
  // (H) so every dollar component is visible and G+H = the site's "Demand Cost".
  var ws1 = wb.addWorksheet('Page 1 - Bills');
  ws1.columns = [
    { width: 14 }, // Month
    { width: 8 }, // Billing Days
    { width: 12 }, // Billed kWh
    { width: 10 }, // Billed kW
    { width: 12 }, // Facilities kW
    { width: 12 }, // Energy Cost
    { width: 13 }, // Billed kW Cost
    { width: 14 }, // Facilities kW Cost
    { width: 12 }, // Total Cost
    { width: 12 }, // Energy $/kWh
    { width: 12 }, // Demand $/kW
  ];
  titleRow(ws1, 'Raw Utility Bill Data — ' + data.building.name);
  if (data.elecBL && data.elecBL.rows.length) {
    ws1.addRow(['Electric']);
    var hRow1 = ws1.addRow([
      'Month',
      'Billing Days',
      'Billed kWh',
      'Billed kW',
      'Facilities kW',
      'Energy Cost',
      'Billed kW Cost',
      'Facilities kW Cost',
      'Total Cost',
      'Energy $/kWh',
      'Demand $/kW',
    ]);
    styleHeaderRow(hRow1);
    var firstDataRow1 = ws1.rowCount + 1;
    data.elecBL.rows.forEach(function (r) {
      var b = r.bill;
      var kwh = parseBillNumberOrZero(b.kwh);
      var kw = parseBillNumberOrZero(b.billedKW) || parseBillNumberOrZero(b.demandKW);
      var facKw = parseBillNumberOrZero(b.facKW);
      var energy$ = getBillKwhCost(b);
      var billedKwCost$ = getBillKwCost(b);
      // getBillFacKWCost (computations/rates.js) — the ONE accessor for Facilities kW Cost
      // (2026-09-23 single-source fix); never read b.facKWCost/facilitiesCharge directly.
      var facKwCost$ = getBillFacKWCost(b);
      var cost = parseBillNumberOrZero(b.totalCost);
      var rn = ws1.rowCount + 1;
      ws1.addRow([
        r.ym,
        _wdBillDays(b),
        kwh,
        kw,
        facKw,
        energy$,
        billedKwCost$,
        facKwCost$,
        cost,
        { formula: 'IF(C' + rn + '>0,F' + rn + '/C' + rn + ',0)' },
        { formula: 'IF(D' + rn + '>0,(G' + rn + '+H' + rn + ')/D' + rn + ',0)' },
      ]);
    });
    var lastDataRow1 = ws1.rowCount;
    // Billed kW Total = SUM of the 12 monthly billed kW values (2026-09-22 fix — never a peak/
    // max). Matches the site's page 1 table and the Building Baseline Data sheet below. Facilities
    // kW Total = MAX (a 12-month rolling-peak ratchet, never a sum — 2026-09-23). Rate totals =
    // annual cost / annual quantity (a real effective rate, not a sum of rates).
    var totR1 = ws1.addRow([
      'TOTAL (Annual)',
      sumF('B', firstDataRow1, lastDataRow1),
      sumF('C', firstDataRow1, lastDataRow1),
      sumF('D', firstDataRow1, lastDataRow1),
      { formula: 'MAX(E' + firstDataRow1 + ':E' + lastDataRow1 + ')' },
      sumF('F', firstDataRow1, lastDataRow1),
      sumF('G', firstDataRow1, lastDataRow1),
      sumF('H', firstDataRow1, lastDataRow1),
      sumF('I', firstDataRow1, lastDataRow1),
      {
        formula:
          'IF(SUM(C' +
          firstDataRow1 +
          ':C' +
          lastDataRow1 +
          ')>0,SUM(F' +
          firstDataRow1 +
          ':F' +
          lastDataRow1 +
          ')/SUM(C' +
          firstDataRow1 +
          ':C' +
          lastDataRow1 +
          '),0)',
      },
      {
        formula:
          'IF(SUM(D' +
          firstDataRow1 +
          ':D' +
          lastDataRow1 +
          ')>0,(SUM(G' +
          firstDataRow1 +
          ':G' +
          lastDataRow1 +
          ')+SUM(H' +
          firstDataRow1 +
          ':H' +
          lastDataRow1 +
          '))/SUM(D' +
          firstDataRow1 +
          ':D' +
          lastDataRow1 +
          '),0)',
      },
    ]);
    styleTotalRow(totR1);
    ws1.getCell('D' + totR1.number).note = 'Sum of the 12 monthly billed kW readings — not a peak.';
    ws1.getCell('E' + totR1.number).note =
      'Facilities kW is a 12-month rolling-peak ratchet — Total shows the peak, not a sum.';
    var avgR1 = ws1.addRow([
      'Average (per month)',
      avgF('B', firstDataRow1, lastDataRow1),
      avgF('C', firstDataRow1, lastDataRow1),
      avgF('D', firstDataRow1, lastDataRow1),
      avgF('E', firstDataRow1, lastDataRow1),
      avgF('F', firstDataRow1, lastDataRow1),
      avgF('G', firstDataRow1, lastDataRow1),
      avgF('H', firstDataRow1, lastDataRow1),
      avgF('I', firstDataRow1, lastDataRow1),
      // Average = total $ / total units, the SAME method as the Total row directly above
      // (2026-09-22 cold-review fix) — repeats the Total row's own effective-rate cell rather
      // than leaving these two cells blank.
      { formula: 'J' + totR1.number },
      { formula: 'K' + totR1.number },
    ]);
    styleAvgRow(avgR1);
    // Annual electric cost reconciliation (item 5a, 2026-09-23): every dollar component of the
    // Total Cost column, matching the site's page 1 footnote and page 3's summary sheet below.
    var _xr = _wdElecCostReconciliation(data.elecBL);
    if (_xr) {
      var reconRow = ws1.addRow([
        'Annual Electric Cost Reconciliation (Energy + Billed kW + Facilities kW + Other Charges = Total)',
      ]);
      reconRow.font = { italic: true, bold: true };
      ws1.addRow(['Energy Cost', _xr.energy]);
      ws1.addRow(['Billed kW Cost', _xr.billedKwCost]);
      ws1.addRow(['Facilities kW Cost', _xr.facKwCost]);
      ws1.addRow(['Other Charges (customer, RKVA, franchise fee)', _xr.otherCharges]);
      var sumRowW = ws1.addRow(['Sum of components', _xr.energy + _xr.billedKwCost + _xr.facKwCost + _xr.otherCharges]);
      sumRowW.font = { bold: true };
      ws1.addRow(['Printed Annual Total Cost', _xr.total]);
    }
    ws1.addRow([]);
  }
  if (data.gasBL && data.gasBL.rows.length) {
    ws1.addRow(['Natural Gas']);
    var hRow2 = ws1.addRow(['Month', 'Billing Days', 'Billed Therms', '', 'Total Cost', 'Eff. $/Therm']);
    styleHeaderRow(hRow2);
    var firstDataRow2 = ws1.rowCount + 1;
    data.gasBL.rows.forEach(function (r) {
      var b = r.bill;
      var therms = _wdBillTherms(b);
      var cost = parseBillNumberOrZero(b.totalCost);
      var rn2 = ws1.rowCount + 1;
      ws1.addRow([
        r.ym,
        _wdBillDays(b),
        therms,
        null,
        cost,
        { formula: 'IF(C' + rn2 + '>0,E' + rn2 + '/C' + rn2 + ',0)' },
      ]);
    });
    var lastDataRow2 = ws1.rowCount;
    var totR2 = ws1.addRow([
      'TOTAL (Annual)',
      sumF('B', firstDataRow2, lastDataRow2),
      sumF('C', firstDataRow2, lastDataRow2),
      null,
      sumF('E', firstDataRow2, lastDataRow2),
      {
        formula:
          'IF(SUM(C' +
          firstDataRow2 +
          ':C' +
          lastDataRow2 +
          ')>0,SUM(E' +
          firstDataRow2 +
          ':E' +
          lastDataRow2 +
          ')/SUM(C' +
          firstDataRow2 +
          ':C' +
          lastDataRow2 +
          '),0)',
      },
    ]);
    styleTotalRow(totR2);
    var avgR2 = ws1.addRow([
      'Average (per month)',
      avgF('B', firstDataRow2, lastDataRow2),
      avgF('C', firstDataRow2, lastDataRow2),
      null,
      avgF('E', firstDataRow2, lastDataRow2),
      { formula: 'F' + totR2.number },
    ]);
    styleAvgRow(avgR2);
  }

  // ---- Sheet 2: Baseline & Weather Normalization ----
  var ws2 = wb.addWorksheet('Page 2 - Baseline Norm');
  ws2.columns = [
    { width: 14 },
    { width: 8 },
    { width: 10 },
    { width: 10 },
    { width: 34 },
    { width: 14 },
    { width: 14 },
  ];
  titleRow(ws2, 'Baseline Selection & Weather Normalization — ' + data.building.name);
  if (data.elecBL && data.elecBL.regrCoeffs) {
    var rc = data.elecBL.regrCoeffs;
    // Same rc4 pre-rounding as the PDF/docx page — the equation shown here and the Predicted
    // kWh values below must come from the SAME rounded coefficient.
    var rc4x = {
      type: rc.type,
      intercept: _wdRoundHalfUp(rc.intercept, 4),
      slopeHDD: rc.slopeHDD != null ? _wdRoundHalfUp(rc.slopeHDD, 4) : null,
      slopeCDD: rc.slopeCDD != null ? _wdRoundHalfUp(rc.slopeCDD, 4) : null,
      slope: rc.slope != null ? _wdRoundHalfUp(rc.slope, 4) : null,
    };
    var equation = 'Electric kWh = ' + rc4x.intercept.toFixed(4) + ' x Days';
    if (rc4x.type === 'dual') equation += rptSignedTerm(rc4x.slopeHDD, 4) + ' x HDD' + rptSignedTerm(rc4x.slopeCDD, 4) + ' x CDD';
    else equation += rptSignedTerm(rc4x.slope, 4) + (rc4x.type === 'hdd' ? ' x HDD' : ' x CDD');
    ws2.addRow(['Regression (' + data.elecBL.regrType + ', R2=' + data.elecBL.r2.toFixed(3) + ')']);
    ws2.addRow([equation]);
    ws2.addRow([]);
    var hRow3 = ws2.addRow(['Month', 'Calendar Days', 'HDD', 'CDD', 'Calculation', 'Predicted kWh', 'Actual kWh']);
    styleHeaderRow(hRow3);
    var firstDataRow3 = ws2.rowCount + 1;
    data.elecBL.months.forEach(function (ym) {
      var days = calDaysInMonth(ym);
      var wx = data.wxByYm[ym] || { hdd: 0, cdd: 0 };
      var hddR = _wdRoundHalfUp(wx.hdd || 0, 0);
      var cddR = _wdRoundHalfUp(wx.cdd || 0, 0);
      var predicted = rc4x.intercept * days;
      var calc = rc4x.intercept.toFixed(4) + 'x' + days;
      if (rc4x.type === 'dual') {
        predicted += rc4x.slopeHDD * hddR + rc4x.slopeCDD * cddR;
        calc += rptSignedTerm(rc4x.slopeHDD, 4) + 'x' + hddR + rptSignedTerm(rc4x.slopeCDD, 4) + 'x' + cddR;
      } else if (rc4x.type === 'hdd') {
        predicted += rc4x.slope * hddR;
        calc += rptSignedTerm(rc4x.slope, 4) + 'x' + hddR;
      } else if (rc4x.type === 'cdd') {
        predicted += rc4x.slope * cddR;
        calc += rptSignedTerm(rc4x.slope, 4) + 'x' + cddR;
      }
      predicted = _wdRoundHalfUp(Math.max(0, predicted), 0);
      var row = data.elecBL.rows.find(function (r) {
        return r.ym === ym;
      });
      var actual = _wdRoundHalfUp(row ? parseBillNumberOrZero(row.bill.kwh) : 0, 0);
      ws2.addRow([ym, days, hddR, cddR, calc, predicted, actual]);
    });
    var lastDataRow3 = ws2.rowCount;
    var totR3 = ws2.addRow([
      'TOTAL (Annual)',
      sumF('B', firstDataRow3, lastDataRow3),
      sumF('C', firstDataRow3, lastDataRow3),
      sumF('D', firstDataRow3, lastDataRow3),
      null,
      sumF('F', firstDataRow3, lastDataRow3),
      sumF('G', firstDataRow3, lastDataRow3),
    ]);
    styleTotalRow(totR3);
    var avgR3 = ws2.addRow([
      'Average (per month)',
      avgF('B', firstDataRow3, lastDataRow3),
      avgF('C', firstDataRow3, lastDataRow3),
      avgF('D', firstDataRow3, lastDataRow3),
      null,
      avgF('F', firstDataRow3, lastDataRow3),
      avgF('G', firstDataRow3, lastDataRow3),
    ]);
    styleAvgRow(avgR3);
  }
  ws2.addRow([]);
  ws2.addRow([WD_TEXT.gasBaseline]);

  // ---- Sheet 3: Baseline Summary (mirror of the site's Building Baseline Data table) ----
  // Facilities kW (E) and Facilities kW Cost (F) are their own columns (item 5a, 2026-09-23) —
  // purely informational (eM already carries them per month from buildMoMap). Facilities kW
  // Cost DOES fold into the kW Cost (G) column below (kwCostM = eM.kwCost + facKwCostM,
  // intentional — same convention as the shared HTML table's "kW Cost" column, report-engine.js
  // rptBuildBaselineDataTable) — this is not a double-count because Total Cost (N) derives
  // independently from the whole-bill totalCost field, never by re-summing G. The reconciliation
  // footnote on Page 3 (_wdElecCostReconciliation) breaks Billed vs. Facilities kW Cost back
  // apart for readers who need the split (cold review Finding 3, 2026-09-23 — this comment
  // previously said the opposite and was corrected to match the code).
  var ws3 = wb.addWorksheet('Page 3 - Summary');
  ws3.columns = [
    { width: 12 }, // Month — now "Jan 2024" (widened 2026-09-22, was 10)
    { width: 16 }, // Heating Degree Days (2026-09-22; spelled out in full, no HDD acronym — widened for the header text, xlsx columns aren't width-constrained like the HTML table)
    { width: 16 }, // Cooling Degree Days (2026-09-22; spelled out in full, no CDD acronym)
    { width: 12 },
    { width: 11 },
    { width: 11 },
    { width: 12 },
    { width: 14 },
    { width: 12 },
    { width: 12 },
    { width: 13 },
    { width: 10 },
    { width: 11 },
    { width: 12 },
    { width: 10 },
    { width: 13 },
  ];
  titleRow(ws3, 'Baseline Summary (Building Baseline Data) — ' + data.building.name);
  var sbm = (data.siteBuilding && data.siteBuilding.baselineMaps) || { elecByMo: {}, gasByMo: {} };
  var sqft = data.building.sqft || 0;
  // Baseline calendar year per month (2026-09-22) — same b.blMonths convention as
  // rptBuildBaselineDataTable (app/report-engine.js): sbm itself only keys by 0-11 month index.
  var _blMonths3 = ((data.siteBuilding && data.siteBuilding.blMonths) || []).slice().sort();
  var _moYear3 = {};
  _blMonths3.forEach(function (ym) {
    var _mi3 = parseInt(ym.split('-')[1], 10) - 1;
    if (_moYear3[_mi3] == null) _moYear3[_mi3] = ym.split('-')[0];
  });
  if (Object.keys(sbm.elecByMo || {}).length || Object.keys(sbm.gasByMo || {}).length) {
    var hRow4 = ws3.addRow([
      'Month',
      'Heating Degree Days',
      'Cooling Degree Days',
      'kWh',
      'Actual kW',
      'Billed kW',
      'Facilities kW',
      'Facilities kW Cost',
      'kW Cost',
      'Energy Cost',
      'Electric Cost',
      'Energy $/kWh',
      'Therms',
      'Gas Cost',
      '$/Therm',
      'Total Cost',
    ]);
    styleHeaderRow(hRow4);
    var firstDataRow4 = ws3.rowCount + 1;
    var _ddCovered3 = 0,
      _ddMissing3 = [];
    for (var mi = 0; mi < 12; mi++) {
      var eM = (sbm.elecByMo || {})[mi] || {};
      var gM = (sbm.gasByMo || {})[mi] || {};
      // eM.kwh / gM.therms are the whole-bill BILLED figures (2026-09-22 single-source rewrite);
      // elecCostM is the ONE full billed totalCost field, never the energy-only commodityCost.
      var kwhM = eM.kwh || 0;
      var facKwM = eM.facKW || 0;
      var facKwCostM = eM.facKWCost || 0;
      var kwCostM = (eM.kwCost || 0) + facKwCostM;
      var enCostM = eM.energyCost || 0;
      var elecCostM = eM.totalCost || 0;
      var thermsM = gM.therms || 0;
      var gasCostM = gM.cost || 0;
      var hddM = eM.hdd != null ? eM.hdd : gM.hdd;
      var cddM = eM.cdd != null ? eM.cdd : gM.cdd;
      var moLabel4 = WOODLAND_MO_ABBR[mi] + (_moYear3[mi] ? ' ' + _moYear3[mi] : '');
      if (hddM != null || cddM != null) _ddCovered3++;
      else _ddMissing3.push(moLabel4);
      var rn4 = ws3.rowCount + 1;
      ws3.addRow([
        moLabel4,
        hddM != null ? hddM : null,
        cddM != null ? cddM : null,
        kwhM,
        eM.demandKW || 0,
        eM.billedKW || 0,
        facKwM,
        facKwCostM,
        kwCostM,
        enCostM,
        elecCostM,
        // Energy-only $/kWh = Energy Cost (J) ÷ kWh (D) in this table's final 16-column layout
        // (Month, HDD, CDD, kWh, Actual kW, Billed kW, Facilities kW, Facilities kW Cost, kW
        // Cost, Energy Cost, Electric Cost, Energy $/kWh, Therms, Gas Cost, $/Therm, Total Cost)
        // — the column that used to be "H" (Energy Cost) before the Facilities kW split (origin,
        // 2026-09-23) inserted 2 more columns ahead of it. NOT Electric Cost (K, energy +
        // demand), which is the separately-labeled "Blended Electric Rate" stat below.
        { formula: 'IF(D' + rn4 + '>0,J' + rn4 + '/D' + rn4 + ',0)' },
        thermsM,
        gasCostM,
        gM.rate > 0 ? gM.rate : { formula: 'IF(M' + rn4 + '>0,N' + rn4 + '/M' + rn4 + ',0)' },
        { formula: 'K' + rn4 + '+N' + rn4 },
      ]);
    }
    var lastDataRow4 = ws3.rowCount;
    // Annual row (2026-09-22 single-source rewrite) — kW columns are the SUM of the 12 monthly
    // billed kW values, never a peak or an average. Matches the site's Building Baseline Data
    // table. Facilities kW Total (2026-09-23) = MAX — a 12-month rolling-peak ratchet, never a
    // sum (the same monthly figure repeats on the bill).
    //
    // Final 16-column layout after merging Degree Days (2026-09-22) with the Facilities kW split
    // (origin/main, 2026-09-23): A Month, B HDD, C CDD, D kWh, E Actual kW, F Billed kW,
    // G Facilities kW, H Facilities kW Cost, I kW Cost, J Energy Cost, K Electric Cost,
    // L Energy $/kWh, M Therms, N Gas Cost, O $/Therm, P Total Cost. Every formula below
    // references this final layout directly (not either side's pre-merge column letters).
    var totR4 = ws3.addRow([
      'Annual',
      sumF('B', firstDataRow4, lastDataRow4), // HDD
      sumF('C', firstDataRow4, lastDataRow4), // CDD
      sumF('D', firstDataRow4, lastDataRow4), // kWh
      sumF('E', firstDataRow4, lastDataRow4), // Actual kW
      sumF('F', firstDataRow4, lastDataRow4), // Billed kW — SUM of the 12 monthly billed kW
      { formula: 'MAX(G' + firstDataRow4 + ':G' + lastDataRow4 + ')' }, // Facilities kW ratchet
      sumF('H', firstDataRow4, lastDataRow4), // Facilities kW Cost
      sumF('I', firstDataRow4, lastDataRow4), // kW Cost
      sumF('J', firstDataRow4, lastDataRow4), // Energy Cost
      sumF('K', firstDataRow4, lastDataRow4), // Electric Cost
      // Energy-only $/kWh = Energy Cost (J) ÷ kWh (D) — NOT Electric Cost (K, energy + demand),
      // which is the separately-labeled "Blended Electric Rate" stat below.
      { formula: 'IF(D' + (lastDataRow4 + 1) + '>0,J' + (lastDataRow4 + 1) + '/D' + (lastDataRow4 + 1) + ',0)' },
      sumF('M', firstDataRow4, lastDataRow4), // Therms
      sumF('N', firstDataRow4, lastDataRow4), // Gas Cost
      { formula: 'IF(M' + (lastDataRow4 + 1) + '>0,N' + (lastDataRow4 + 1) + '/M' + (lastDataRow4 + 1) + ',0)' }, // $/Therm
      { formula: 'K' + (lastDataRow4 + 1) + '+N' + (lastDataRow4 + 1) }, // Total Cost = Electric + Gas
    ]);
    styleTotalRow(totR4);
    var A = totR4.number;
    ws3.addRow([]);
    ws3.addRow([
      'Baseline Start',
      _blMonths3.length
        ? WOODLAND_MO_ABBR[parseInt(_blMonths3[0].split('-')[1], 10) - 1] + ' ' + _blMonths3[0].split('-')[0]
        : '—',
    ]);
    ws3.addRow([
      'Baseline End',
      _blMonths3.length
        ? WOODLAND_MO_ABBR[parseInt(_blMonths3[_blMonths3.length - 1].split('-')[1], 10) - 1] +
          ' ' +
          _blMonths3[_blMonths3.length - 1].split('-')[0]
        : '—',
    ]);
    ws3.addRow(['Baseline Length', _blMonths3.length ? _blMonths3.length + ' months' : '—']);
    ws3.addRow([
      'Degree Days',
      _ddCovered3 + ' of 12 months' + (_ddMissing3.length ? ' (missing: ' + _ddMissing3.join(', ') + ')' : ''),
    ]);
    ws3.addRow([]);
    ws3.addRow(['Square Feet', sqft]);
    // Column letters use this table's final 16-column layout — see the totR4 comment above for
    // the full mapping (Degree Days + Facilities kW split merged together, 2026-09-23).
    ws3.addRow(['Electric Use / SF (kWh)', sqft > 0 ? { formula: 'D' + A + '/' + sqft } : null]);
    ws3.addRow(['Utility Cost / SF', sqft > 0 ? { formula: 'P' + A + '/' + sqft } : null]);
    ws3.addRow(['Energy $/kWh (energy charges only)', { formula: 'L' + A }]);
    ws3.addRow([
      'Blended Electric Rate ($/kWh, energy + demand)',
      { formula: 'IF(D' + A + '>0,K' + A + '/D' + A + ',0)' },
    ]);
    ws3.addRow(['Avg Gas Rate ($/Therm)', { formula: 'O' + A }]);
    var euiRow = ws3.addRow([
      'Site Energy Use Intensity (kBtu/SF)',
      sqft > 0 ? { formula: '(D' + A + '*' + KBTU_PER_KWH + '+M' + A + '*' + KBTU_PER_THERM + ')/' + sqft } : null,
    ]);
    styleTotalRow(euiRow);
    ws3.addRow(['Total Annual Utility Cost', { formula: 'P' + A }]);
    ws3.addRow([]);
    ws3.addRow([
      WD_TEXT.summaryFootnote(sqft) +
        (data.cfg && data.cfg.demandFloorKw > 0 ? ' ' + WD_TEXT.demandFloorNote(data.cfg.demandFloorKw) : ''),
    ]);
    // Annual electric cost reconciliation (item 5a, 2026-09-23): every dollar component of the
    // Electric Cost column, matching the site's page 1 and page 3 footnotes. Explicit label +
    // value pairs (not aligned under the grid's own headers above) so each number is unambiguous.
    var _xr3 = _wdElecCostReconciliation(data.elecBL);
    if (_xr3) {
      ws3.addRow([]);
      var reconRow3 = ws3.addRow([
        'Annual Electric Cost Reconciliation (Energy + Billed kW + Facilities kW + Other Charges = Electric Cost)',
      ]);
      reconRow3.font = { italic: true, bold: true };
      ws3.addRow(['Energy Cost', _xr3.energy]);
      ws3.addRow(['Billed kW Cost', _xr3.billedKwCost]);
      ws3.addRow(['Facilities kW Cost', _xr3.facKwCost]);
      ws3.addRow(['Other Charges (customer, RKVA, franchise fee)', _xr3.otherCharges]);
      var sumRow3 = ws3.addRow([
        'Sum of components',
        _xr3.energy + _xr3.billedKwCost + _xr3.facKwCost + _xr3.otherCharges,
      ]);
      sumRow3.font = { bold: true };
      ws3.addRow(['Printed Annual Electric Cost', _xr3.total]);
    }
  } else {
    ws3.addRow(['No baseline month data is available for this building.']);
  }

  // ---- Sheet 4: HVAC (same inputs as Page 4) ----
  var ws4 = wb.addWorksheet('Page 4 - HVAC Split');
  ws4.columns = [{ width: 14 }, { width: 14 }, { width: 18 }, { width: 14 }, { width: 16 }, { width: 14 }];
  titleRow(ws4, WD_TEXT.hvacTitle + ' — ' + data.building.name);
  var hv = data.hvac || {};
  var elecKwhRow = ws4.addRow(['Annual electric use (kWh)', hv.elecKwh || 0]);
  var gasThermsRow = ws4.addRow(['Annual gas use (Therms)', hv.gasTherms || 0]);
  if (hv.coolKwh != null) {
    ws4.addRow(['Electric baseload (kWh per month, average of 3 lowest months)', hv.baseloadElec]);
    if (hv.baseloadGas != null) ws4.addRow(['Gas baseload (Therms per month, average of 3 lowest months)', hv.baseloadGas]);
    ws4.addRow([WD_TEXT.hvacElecHeatNote]);
    ws4.addRow([]);
    var hRowH = ws4.addRow([
      'Month',
      'Billed kWh',
      'Cooling kWh (above baseload)',
      'Non-cooling kWh',
      'Gas Therms',
      'Gas Heating Therms (above baseload)',
    ]);
    styleHeaderRow(hRowH);
    var firstH = ws4.rowCount + 1;
    hv.months.forEach(function (m) {
      ws4.addRow([WOODLAND_MO_ABBR[m.mo], m.actualKwh, m.coolKwh, m.otherKwh, m.therms, m.gasHeatTherms]);
    });
    var lastH = ws4.rowCount;
    var totH = ws4.addRow([
      'TOTAL (Annual)',
      sumF('B', firstH, lastH),
      sumF('C', firstH, lastH),
      sumF('D', firstH, lastH),
      sumF('E', firstH, lastH),
      sumF('F', firstH, lastH),
    ]);
    styleTotalRow(totH);
    var avgH = ws4.addRow([
      'Average (per month)',
      avgF('B', firstH, lastH),
      avgF('C', firstH, lastH),
      avgF('D', firstH, lastH),
      avgF('E', firstH, lastH),
      avgF('F', firstH, lastH),
    ]);
    styleAvgRow(avgH);
    ws4.addRow([]);
    var coolPctRow = ws4.addRow([
      'Cooling share of electric use',
      { formula: 'IF(B' + elecKwhRow.number + '>0,C' + totH.number + '/B' + elecKwhRow.number + ',0)' },
    ]);
    ws4.getCell('B' + coolPctRow.number).numFmt = '0.0%';
    var heatPctRow = ws4.addRow([
      'Gas heating share of HVAC load',
      {
        formula:
          '(F' + totH.number + '*' + KBTU_PER_THERM + ')/((F' + totH.number + '*' + KBTU_PER_THERM + ')+(C' + totH.number + '*' + KBTU_PER_KWH + '))',
      },
    ]);
    ws4.getCell('B' + heatPctRow.number).numFmt = '0.0%';
    styleTotalRow(heatPctRow);
    var coolShareRow = ws4.addRow(['Cooling share of HVAC load', { formula: '1-B' + heatPctRow.number }]);
    ws4.getCell('B' + coolShareRow.number).numFmt = '0.0%';
  } else {
    ws4.addRow([]);
    ws4.addRow([WD_TEXT.hvacNoSplit]);
  }

  // ---- Sheet 5: BAS Savings Calc ----
  var ws5 = wb.addWorksheet('Page 5 - BAS Calc');
  ws5.columns = [
    { width: 30 },
    { width: 16 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
  ];
  titleRow(ws5, 'BAS Savings Calculation — Setpoints, Method & Detail — ' + data.building.name);
  ws5.addRow([WD_TEXT.basGlossary]);
  ws5.addRow([]);
  var optA = data.options[0];
  var zones = data.zones || [];
  if (zones.length) {
    ws5.addRow(['Current Zone Setpoints (' + zones.length + ' zones)']);
    var hRowZ = ws5.addRow([
      'Zone',
      'Occupied Heating',
      'Occupied Cooling',
      'Unoccupied Heating',
      'Unoccupied Cooling',
      'Status',
    ]);
    styleHeaderRow(hRowZ);
    zones.forEach(function (z) {
      ws5.addRow([
        z.zone,
        z.occHeat,
        z.occCool,
        z.unoccHeat,
        z.unoccCool,
        z.complete ? 'Both occupied setpoints found' : 'Occupied setpoint missing',
      ]);
    });
  } else {
    ws5.addRow([WD_TEXT.zoneFallback]);
  }
  ws5.addRow([]);
  var hRowT = ws5.addRow(['Option', 'Occupied Heating Setpoint', 'Occupied Cooling Setpoint']);
  styleHeaderRow(hRowT);
  ws5.addRow(['Current', data.cfg.curOccHeat, data.cfg.curOccCool]);
  data.options.forEach(function (o) {
    ws5.addRow(['Option ' + o.letter, o.heatSP, o.coolSP]);
  });
  ws5.addRow([]);
  if (optA) {
    var RA = optA.rates;
    ws5.addRow([WD_TEXT.ratesTitle(optA.letter), 'Summer (Jun-Sep)', 'Winter (Oct-May)']);
    ws5.addRow(['Gas ($/Therm)', RA.gasSummer, RA.gasWinter]);
    ws5.addRow(['Electric energy ($/kWh)', RA.kwhSummer, RA.kwhWinter]);
    ws5.addRow(['Electric demand ($/kW)', RA.kwSummer, RA.kwWinter]);
    ws5.addRow([]);
    ws5.addRow([WD_TEXT.actuatorCoverage(data.cfg)]);
    ws5.addRow([]);
    var hRow5 = ws5.addRow([
      'Month',
      'Heat Therms Saved',
      'Gas $ Saved',
      'Cool kWh Saved',
      'Elec Energy $ Saved',
      'Demand kW Saved',
      'Demand $ Saved',
      'Total $ Saved',
    ]);
    styleHeaderRow(hRow5);
    var firstDataRow5 = ws5.rowCount + 1;
    for (var i = 0; i < 12; i++) {
      var mo = optA.monthly[i];
      ws5.addRow([
        WOODLAND_MO_ABBR[i],
        optA.gas[i] || 0,
        mo.gas$,
        optA.kwh[i] || 0,
        mo.elec$,
        optA.kw[i] || 0,
        mo.dem$,
        mo.total$,
      ]);
    }
    var lastDataRow5 = ws5.rowCount;
    var cols5 = ['B', 'C', 'D', 'E', 'F', 'G', 'H'];
    var totR5 = ws5.addRow([
      'TOTAL (Annual)',
      ...cols5.map(function (c) {
        return sumF(c, firstDataRow5, lastDataRow5);
      }),
    ]);
    styleTotalRow(totR5);
    var avgR5 = ws5.addRow([
      'Average (per month)',
      ...cols5.map(function (c) {
        return avgF(c, firstDataRow5, lastDataRow5);
      }),
    ]);
    styleAvgRow(avgR5);
    ws5.addRow([]);
    var annRow = ws5.addRow(['Annual $ saved', { formula: 'H' + totR5.number }]);
    ws5.addRow([WD_TEXT.basis(data.cfg)]);
    var clientRow = ws5.addRow([WD_TEXT.clientShareLabel(data.cfg), optA.clientShare$]);
    var cscRow = ws5.addRow([WD_TEXT.cscShareLabel(data.cfg), optA.cscShare$]);
    styleTotalRow(cscRow);
    ws5.addRow([WD_TEXT.sharedSavings(data.cfg)]);
  }

  // ---- Sheet 6: Options A/B/C ----
  var ws6 = wb.addWorksheet('Page 6 - Options ABC');
  ws6.columns = [
    { width: 12 }, // Option
    { width: 16 }, // Occ SP
    { width: 16 }, // Heat Therms Saved
    { width: 14 }, // Cool kWh Saved
    { width: 18 }, // Demand kW Saved
    { width: 12 }, // Gas $ Saved
    { width: 18 }, // Electric Energy $ Saved
    { width: 14 }, // Demand $ Saved
    { width: 14 }, // Total $ Saved
    { width: 16 }, // Client Share
    { width: 14 }, // CSC Share
  ];
  titleRow(ws6, 'Savings Options Comparison — A / B / C — ' + data.building.name);
  ws6.addRow([WD_TEXT.optionsIntro(data.cfg)]);
  ws6.addRow([]);
  var hRow6 = ws6.addRow([
    'Option',
    'Occ SP',
    'Heat Therms Saved',
    'Cool kWh Saved',
    'Demand kW Saved',
    'Gas $ Saved',
    'Electric Energy $ Saved',
    'Demand $ Saved',
    'Total $ Saved',
    WD_TEXT.clientShareHdr(data.cfg),
    WD_TEXT.cscShareHdr(data.cfg),
  ]);
  styleHeaderRow(hRow6);
  var firstDataRow6 = ws6.rowCount + 1;
  data.options.forEach(function (o) {
    ws6.addRow([
      'Option ' + o.letter,
      o.heatSP + '/' + o.coolSP,
      o.annualHeatTherms,
      o.annualCoolKwh,
      o.demandKwSaved,
      o.annualGas$,
      o.annualElec$,
      o.annualDem$,
      o.annualTotal$,
      o.clientShare$,
      o.cscShare$,
    ]);
  });
  var lastDataRow6 = ws6.rowCount;
  // C..K: Heat Therms .. CSC Share — every one of these columns is summable now that Client
  // Share/CSC Share (both plain $ amounts) replaced Install Cost/Payback (the old K, Payback,
  // was the only non-summable column, so the previous version stopped at J with a trailing null).
  var cols6 = ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];
  var totR6 = ws6.addRow([
    'TOTAL (All Options)',
    null,
    ...cols6.map(function (c) {
      return sumF(c, firstDataRow6, lastDataRow6);
    }),
  ]);
  styleTotalRow(totR6);
  var avgR6 = ws6.addRow([
    'Average',
    null,
    ...cols6.map(function (c) {
      return avgF(c, firstDataRow6, lastDataRow6);
    }),
  ]);
  styleAvgRow(avgR6);

  // ---- Sheet 7: Charts ----
  // Calc re-audit defect #6 (2026-09-22): a NATIVE Excel chart object (bar chart driven live off
  // the data cells above, editable/repointable in Excel) was requested in addition to the PNG
  // images below. Confirmed via direct source inspection: ExcelJS 4.4.0 (the exact bundle this
  // page loads from jsdelivr, energy-department.html's exceljs CDN <script> tag) contains ZERO
  // occurrences of the string "chart" anywhere in its ~948KB minified source — there is no
  // addChart()/Chart class/chart-part writer of any kind in this library, undocumented or
  // otherwise (grep-verified against the literal cached bundle, not just the public docs).
  // ExcelJS can only read pre-existing native charts from a workbook it opens, never author one.
  // Producing a real DrawingML chart part would require either a different, unbudgeted library
  // (e.g. a paid tier, or hand-writing the xl/charts/chart1.xml OOXML part itself — a
  // significant, separately-scoped undertaking, not a one-line addition) — out of scope for this
  // fix pass per the plan's "no new export mechanism" decision. The data cells directly above
  // (Option/Gas $/Electric $/Demand $/Client Share/CSC Share) ARE plain values, so Matt can
  // select them and insert his own native Excel chart in seconds if he wants one; the embedded
  // PNGs below remain as the built-in visual.
  var ws7 = wb.addWorksheet('Page 7 - Charts');
  ws7.columns = [{ width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }];
  titleRow(ws7, 'Charts — Savings Options Comparison — ' + data.building.name);
  ws7.addRow([
    'Option',
    'Gas $ Saved',
    'Electric Energy $ Saved',
    'Demand $ Saved',
    WD_TEXT.clientShareHdr(data.cfg),
    WD_TEXT.cscShareHdr(data.cfg),
  ]);
  data.options.forEach(function (o) {
    ws7.addRow(['Option ' + o.letter, o.annualGas$, o.annualElec$, o.annualDem$, o.clientShare$, o.cscShare$]);
  });
  ws7.addRow([]);
  var chartAnchorRow = ws7.rowCount + 2;
  var chartsHost = document.getElementById('woodlandChartsPage');
  if (chartsHost) {
    var svgs = chartsHost.querySelectorAll('svg');
    for (var si = 0; si < svgs.length; si++) {
      var raster = await _wdSvgToPngDataUrl(svgs[si], 2);
      if (raster) {
        var imgId = wb.addImage({ base64: raster.dataUrl, extension: 'png' });
        ws7.addImage(imgId, {
          tl: { col: 0, row: chartAnchorRow - 1 },
          ext: { width: raster.width, height: raster.height },
        });
        chartAnchorRow += Math.ceil(raster.height / 20) + 2;
      }
    }
  }

  fillFormulaResults(wb); // lib/xlsx-formulas.js
  var buf = await wb.xlsx.writeBuffer();
  var blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  var client = (data.building && data.building.name) || data.project.client || data.project.name || 'Report';
  var dateStr = localISODate().replace(/-/g, '.');
  a.href = url;
  a.download = client + ' - Baseline & BAS Savings Report ' + dateStr + '.xlsx';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () {
    URL.revokeObjectURL(url);
  }, 5000);
  showToast('Excel workbook generated ✓');
}
window.exportWoodlandReportToXlsx = exportWoodlandReportToXlsx;
