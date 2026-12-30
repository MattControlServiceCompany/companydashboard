// computations/eui.js — EUI calculations (canonical source)
// No DOM dependencies. All EUI displays call these functions.

var KBTU_FACTORS = { electric: KBTU_PER_KWH, gas: KBTU_PER_THERM, propane: KBTU_PER_GAL_PROPANE }; // constants: computations/physics.js

// Site-to-source multipliers. Source: EPA Portfolio Manager Technical Reference "Source Energy" (August 2023), Figure 1:
// grid electricity 2.80, natural gas 1.05, fuel oil 1.01, propane 1.01 (district steam and hot water 1.20, district chilled water 0.91).
var SOURCE_SITE_RATIOS = { electric: 2.8, gas: 1.05, propane: 1.01 };

// ENERGY STAR estimate: ONE reference per building type. Keys are the keys of cbecsTypeKey (app/calculators.js), the one map
// from a building type text to a type; a type with no entry here has NO estimate (never the school table).
// Every table comes from the public use file of the 2012 Commercial Buildings Energy Consumption Survey (CBECS) of the U.S.
// Energy Information Administration (EIA), the survey of the EPA national median table (August 2024) for most types. Source energy use
// intensity = sum of fuel use x EPA source-site ratio above, per square foot per year, weighted with the survey weight FINALWT;
// the five points are weighted percentiles of the sampled buildings (positive floor area and major fuel use).
// ONE rule for an entry (EIA's published limit, CBECS 2012 user guide: estimates are withheld when fewer than 20 buildings were
// sampled or the relative standard error is above 50 percent): at least 20 sampled buildings AND the jackknife relative standard
// error (replicate weights FINALWT1 to FINALWT197) of the 25th, 50th and 75th percentile is at most 50 percent. A type that fails has
// no entry (no estimate). The EPA published median of the type (epaMedian) is information only: it is shown next to the survey median.
// Method and results: docs/dashboardlogic.md (ENERGY STAR estimate by building type).
var ENERGY_STAR_SURVEY = '2012 Commercial Buildings Energy Consumption Survey (CBECS), U.S. Energy Information Administration';
var ENERGY_STAR_REF_K12 = {
  typeName: 'K-12 schools',
  sampleBuildings: 539,
  epaMedian: 104.4, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 28, 29', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 48.5 },
    { pct: 25, sourceEUI: 72.9 },
    { pct: 50, sourceEUI: 104.2 },
    { pct: 75, sourceEUI: 150.9 },
    { pct: 90, sourceEUI: 218.7 },
  ],
};
var ENERGY_STAR_REF_OFFICE = {
  typeName: 'offices',
  sampleBuildings: 1314,
  epaMedian: 116.4, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 2, 3, 4, 6, 7 (EPA peer group Office & Bank/Financial)', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 41.6 },
    { pct: 25, sourceEUI: 72.1 },
    { pct: 50, sourceEUI: 116.4 },
    { pct: 75, sourceEUI: 181.0 },
    { pct: 90, sourceEUI: 275.5 },
  ],
};
var ENERGY_STAR_REF_LIBRARY = {
  typeName: 'libraries',
  sampleBuildings: 37,
  epaMedian: 143.6, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 23', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 79.2 },
    { pct: 25, sourceEUI: 125.5 },
    { pct: 50, sourceEUI: 145.7 },
    { pct: 75, sourceEUI: 194.5 },
    { pct: 90, sourceEUI: 200.6 },
  ],
};
var ENERGY_STAR_REF_COURTHOUSE = {
  typeName: 'courthouses',
  sampleBuildings: 26,
  epaMedian: 211.4, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 52', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 119.4 },
    { pct: 25, sourceEUI: 140.8 },
    { pct: 50, sourceEUI: 198.8 },
    { pct: 75, sourceEUI: 219.4 },
    { pct: 90, sourceEUI: 287.0 },
  ],
};
var ENERGY_STAR_REF_COLLEGE = {
  typeName: 'colleges and universities',
  sampleBuildings: 104,
  epaMedian: 180.6, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 27', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 69.5 },
    { pct: 25, sourceEUI: 124.4 },
    { pct: 50, sourceEUI: 191.0 },
    { pct: 75, sourceEUI: 233.4 },
    { pct: 90, sourceEUI: 342.5 },
  ],
};
var ENERGY_STAR_REF_BANK = {
  typeName: 'bank branches',
  sampleBuildings: 79,
  epaMedian: 209.9, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 3', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 101.8 },
    { pct: 25, sourceEUI: 133.1 },
    { pct: 50, sourceEUI: 209.9 },
    { pct: 75, sourceEUI: 266.0 },
    { pct: 90, sourceEUI: 328.3 },
  ],
};
var ENERGY_STAR_REF_EDUCATION = {
  typeName: 'education buildings (adult, vocational and other education)',
  sampleBuildings: 755,
  epaMedian: 110.4, // EPA median source EUI, August 2024 table
  codes: 'PBA 14 (education)', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 47.9 },
    { pct: 25, sourceEUI: 73.3 },
    { pct: 50, sourceEUI: 109.1 },
    { pct: 75, sourceEUI: 169.4 },
    { pct: 90, sourceEUI: 227.9 },
  ],
};
var ENERGY_STAR_REF_PRESCHOOL = {
  typeName: 'pre-schools and day care centers',
  sampleBuildings: 50,
  epaMedian: 131.5, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 30', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 55.1 },
    { pct: 25, sourceEUI: 87.3 },
    { pct: 50, sourceEUI: 128.5 },
    { pct: 75, sourceEUI: 186.6 },
    { pct: 90, sourceEUI: 267.1 },
  ],
};
var ENERGY_STAR_REF_BAR = {
  typeName: 'bars, pubs and nightclubs',
  sampleBuildings: 60,
  epaMedian: 297.0, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 53', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 97.3 },
    { pct: 25, sourceEUI: 149.4 },
    { pct: 50, sourceEUI: 268.3 },
    { pct: 75, sourceEUI: 478.6 },
    { pct: 90, sourceEUI: 628.0 },
  ],
};
var ENERGY_STAR_REF_OUTPATIENT = {
  typeName: 'outpatient healthcare buildings',
  sampleBuildings: 197,
  epaMedian: 138.3, // EPA median source EUI, August 2024 table
  codes: 'PBA 08 (outpatient health care)', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 36.4 },
    { pct: 25, sourceEUI: 85.7 },
    { pct: 50, sourceEUI: 136.3 },
    { pct: 75, sourceEUI: 197.6 },
    { pct: 90, sourceEUI: 302.1 },
  ],
};
var ENERGY_STAR_REF_HOSPITAL = {
  typeName: 'specialty and other hospitals',
  sampleBuildings: 409,
  epaMedian: 433.9, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 35', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 202.2 },
    { pct: 25, sourceEUI: 315.6 },
    { pct: 50, sourceEUI: 433.9 },
    { pct: 75, sourceEUI: 530.3 },
    { pct: 90, sourceEUI: 623.3 },
  ],
};
var ENERGY_STAR_REF_CLINIC = {
  typeName: 'clinics and urgent care centers',
  sampleBuildings: 135,
  epaMedian: 145.8, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 19', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 57.8 },
    { pct: 25, sourceEUI: 94.5 },
    { pct: 50, sourceEUI: 139.4 },
    { pct: 75, sourceEUI: 205.4 },
    { pct: 90, sourceEUI: 382.6 },
  ],
};
var ENERGY_STAR_REF_HOTEL = {
  typeName: 'hotels',
  sampleBuildings: 220,
  epaMedian: 146.7, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 38, 39', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 84.3 },
    { pct: 25, sourceEUI: 120.2 },
    { pct: 50, sourceEUI: 146.7 },
    { pct: 75, sourceEUI: 224.3 },
    { pct: 90, sourceEUI: 337.6 },
  ],
};
var ENERGY_STAR_REF_STRIP = {
  typeName: 'strip malls',
  sampleBuildings: 296,
  epaMedian: 228.8, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 50', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 91.7 },
    { pct: 25, sourceEUI: 151.4 },
    { pct: 50, sourceEUI: 233.6 },
    { pct: 75, sourceEUI: 374.4 },
    { pct: 90, sourceEUI: 485.9 },
  ],
};
var ENERGY_STAR_REF_RETAIL = {
  typeName: 'retail stores',
  sampleBuildings: 292,
  epaMedian: 120.0, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 42', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 30.1 },
    { pct: 25, sourceEUI: 50.5 },
    { pct: 50, sourceEUI: 118.1 },
    { pct: 75, sourceEUI: 193.3 },
    { pct: 90, sourceEUI: 297.9 },
  ],
};
var ENERGY_STAR_REF_GROCERY = {
  typeName: 'supermarkets and grocery stores',
  sampleBuildings: 48,
  epaMedian: 444.0, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 14', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 244.3 },
    { pct: 25, sourceEUI: 374.5 },
    { pct: 50, sourceEUI: 445.7 },
    { pct: 75, sourceEUI: 593.5 },
    { pct: 90, sourceEUI: 702.3 },
  ],
};
var ENERGY_STAR_REF_SERVICE = {
  typeName: 'service buildings (personal and repair services)',
  sampleBuildings: 417,
  epaMedian: 96.9, // EPA median source EUI, August 2024 table
  codes: 'PBA 26 (service)', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 22.4 },
    { pct: 25, sourceEUI: 48.2 },
    { pct: 50, sourceEUI: 90.9 },
    { pct: 75, sourceEUI: 160.6 },
    { pct: 90, sourceEUI: 268.2 },
  ],
};
var ENERGY_STAR_REF_WAREHOUSE = {
  typeName: 'non-refrigerated warehouses and distribution centers',
  sampleBuildings: 638,
  epaMedian: 52.9, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 9, 10', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 6.9 },
    { pct: 25, sourceEUI: 19.7 },
    { pct: 50, sourceEUI: 48.4 },
    { pct: 75, sourceEUI: 90.5 },
    { pct: 90, sourceEUI: 136.9 },
  ],
};
var ENERGY_STAR_REF_SOCIAL = {
  typeName: 'social and meeting buildings',
  sampleBuildings: 98,
  epaMedian: 109.6, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 25', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 22.1 },
    { pct: 25, sourceEUI: 40.8 },
    { pct: 50, sourceEUI: 88.2 },
    { pct: 75, sourceEUI: 150.2 },
    { pct: 90, sourceEUI: 277.1 },
  ],
};
var ENERGY_STAR_REF_ASSEMBLY = {
  typeName: 'public assembly buildings',
  sampleBuildings: 414,
  epaMedian: 112.0, // EPA median source EUI, August 2024 table
  codes: 'PBA 13 (public assembly)', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 26.5 },
    { pct: 25, sourceEUI: 47.3 },
    { pct: 50, sourceEUI: 97.5 },
    { pct: 75, sourceEUI: 179.6 },
    { pct: 90, sourceEUI: 304.7 },
  ],
};
var ENERGY_STAR_REF_PRISON = {
  typeName: 'public order and safety buildings',
  sampleBuildings: 101,
  epaMedian: 156.4, // EPA median source EUI, August 2024 table
  codes: 'PBA 07 (public order and safety)', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 37.6 },
    { pct: 25, sourceEUI: 59.6 },
    { pct: 50, sourceEUI: 137.2 },
    { pct: 75, sourceEUI: 216.8 },
    { pct: 90, sourceEUI: 318.0 },
  ],
};
var ENERGY_STAR_REF_WORSHIP = {
  typeName: 'places of worship',
  sampleBuildings: 352,
  epaMedian: 58.4, // EPA median source EUI, August 2024 table
  codes: 'PBAPLUS 21', // CBECS 2012 PBAPLUS (or PBA) codes of the survey group
  table: [
    { pct: 10, sourceEUI: 15.2 },
    { pct: 25, sourceEUI: 29.0 },
    { pct: 50, sourceEUI: 50.8 },
    { pct: 75, sourceEUI: 85.0 },
    { pct: 90, sourceEUI: 146.6 },
  ],
};
var ENERGY_STAR_REFERENCE = {
  'K-12 School': ENERGY_STAR_REF_K12,
  'Elementary School': ENERGY_STAR_REF_K12,
  'Middle School': ENERGY_STAR_REF_K12,
  'High School': ENERGY_STAR_REF_K12,
  'Office Building': ENERGY_STAR_REF_OFFICE,
  'Financial Office': ENERGY_STAR_REF_OFFICE,
  'Library': ENERGY_STAR_REF_LIBRARY,
  'Courthouse': ENERGY_STAR_REF_COURTHOUSE,
  'College / University': ENERGY_STAR_REF_COLLEGE,
  'Bank Branch': ENERGY_STAR_REF_BANK,
  'Adult Education': ENERGY_STAR_REF_EDUCATION,
  'Vocational School': ENERGY_STAR_REF_EDUCATION,
  'Other - Education': ENERGY_STAR_REF_EDUCATION,
  'Pre-School/Daycare': ENERGY_STAR_REF_PRESCHOOL,
  'Bar/Pub/Nightclub': ENERGY_STAR_REF_BAR,
  'Ambulatory Surgical Center': ENERGY_STAR_REF_OUTPATIENT,
  'Outpatient Rehab/Physical Therapy': ENERGY_STAR_REF_OUTPATIENT,
  'Hospital (Other/Specialty)': ENERGY_STAR_REF_HOSPITAL,
  'Urgent Care/Clinic/Outpatient': ENERGY_STAR_REF_CLINIC,
  'Veterinary Office': ENERGY_STAR_REF_CLINIC,
  'Hotel': ENERGY_STAR_REF_HOTEL,
  'Strip Mall': ENERGY_STAR_REF_STRIP,
  'Retail Store': ENERGY_STAR_REF_RETAIL,
  'Retail': ENERGY_STAR_REF_RETAIL,
  'Wholesale Club/Supermarket': ENERGY_STAR_REF_RETAIL,
  'Supermarket/Grocery Store': ENERGY_STAR_REF_GROCERY,
  'Personal Services': ENERGY_STAR_REF_SERVICE,
  'Repair Services': ENERGY_STAR_REF_SERVICE,
  'Other - Services': ENERGY_STAR_REF_SERVICE,
  'Warehouse Distribution Center': ENERGY_STAR_REF_WAREHOUSE,
  'Non-Refrigerated Warehouse': ENERGY_STAR_REF_WAREHOUSE,
  'Convention Center': ENERGY_STAR_REF_SOCIAL,
  'Social/Meeting Hall': ENERGY_STAR_REF_SOCIAL,
  'Movie Theater': ENERGY_STAR_REF_ASSEMBLY,
  'Museum': ENERGY_STAR_REF_ASSEMBLY,
  'Performing Arts': ENERGY_STAR_REF_ASSEMBLY,
  'Stadium': ENERGY_STAR_REF_ASSEMBLY,
  'Aquarium': ENERGY_STAR_REF_ASSEMBLY,
  'Casino': ENERGY_STAR_REF_ASSEMBLY,
  'Zoo': ENERGY_STAR_REF_ASSEMBLY,
  'Prison/Incarceration': ENERGY_STAR_REF_PRISON,
  'Worship Facility': ENERGY_STAR_REF_WORSHIP,
};

/**
 * Compute source EUI from site consumption values.
 * @param {number} kwhSite - site electricity in kWh
 * @param {number} thermsSite - site natural gas in therms
 * @param {number} propGalSite - site propane in gallons
 * @param {number} sqft - gross floor area in square feet
 * @returns {number} source EUI in kBtu/ft²/yr, or 0 if sqft is missing
 */
function computeSourceEUI(kwhSite, thermsSite, propGalSite, sqft) {
  if (!sqft || sqft <= 0) return 0;
  var elecSourceKBtu = (kwhSite || 0) * KBTU_FACTORS.electric * SOURCE_SITE_RATIOS.electric;
  var gasSourceKBtu = (thermsSite || 0) * KBTU_FACTORS.gas * SOURCE_SITE_RATIOS.gas;
  var propSourceKBtu = (propGalSite || 0) * KBTU_FACTORS.propane * SOURCE_SITE_RATIOS.propane;
  return (elecSourceKBtu + gasSourceKBtu + propSourceKBtu) / sqft;
}

// The reference of a building type text (through cbecsTypeKey) or null when the type has none.
function energyStarReference(typeText) {
  var key = cbecsTypeKey(typeText);
  return Object.prototype.hasOwnProperty.call(ENERGY_STAR_REFERENCE, key) ? ENERGY_STAR_REFERENCE[key] : null;
}

// Percentile rank (0-100) of a source EUI in a percentile table, by linear interpolation; below the first point 0, above the last 100.
function _energyStarRank(sourceEUI, table) {
  if (sourceEUI <= table[0].sourceEUI) return { rank: table[0].pct, edge: 'low' };
  var last = table[table.length - 1];
  if (sourceEUI >= last.sourceEUI) return { rank: last.pct, edge: 'high' };
  for (var i = 0; i < table.length - 1; i++) {
    var lo = table[i];
    var hi = table[i + 1];
    if (sourceEUI >= lo.sourceEUI && sourceEUI <= hi.sourceEUI) {
      var t = (sourceEUI - lo.sourceEUI) / (hi.sourceEUI - lo.sourceEUI);
      return { rank: lo.pct + t * (hi.pct - lo.pct), edge: '' };
    }
  }
  return { rank: NaN, edge: '' };
}

/**
 * Estimate an ENERGY STAR score from source EUI: the rank of the building among the buildings of its type in the survey.
 * Score = 100 - percentile rank (lower source EUI = better = higher score), linear between the table points.
 * Beyond the 10th or 90th percentile of the table the estimate stops at 99 or 1.
 * @param {number} sourceEUI - source EUI in kBtu/ft²/yr
 * @param {string} typeText - building type text (any text cbecsTypeKey takes)
 * @returns {number} estimated score 1-99, or 0 when the source EUI is invalid or the type has no ranked table (no fallback)
 */
function estimateEnergyStarScore(sourceEUI, typeText) {
  if (!sourceEUI || sourceEUI <= 0) return 0;
  var ref = energyStarReference(typeText);
  if (!ref) return 0;
  var r = _energyStarRank(sourceEUI, ref.table);
  if (r.edge === 'low') return 99;
  if (r.edge === 'high') return 1;
  if (!isFinite(r.rank)) return 0;
  return Math.max(1, Math.min(99, Math.round(100 - r.rank)));
}

// The text of the source EUI sum with the real values: (kWh x kBtu per kWh x ratio + ...) / square feet = result.
function sourceEuiFormulaText(kwhSite, thermsSite, propGalSite, sqft) {
  var fmt = function (n) {
    return Math.round(n).toLocaleString('en-US');
  };
  var parts = [];
  if (kwhSite > 0) {
    parts.push(fmt(kwhSite) + ' kilowatt-hours × ' + KBTU_FACTORS.electric + ' × ' + SOURCE_SITE_RATIOS.electric.toFixed(2));
  }
  if (thermsSite > 0) {
    parts.push(fmt(thermsSite) + ' therms × ' + KBTU_FACTORS.gas + ' × ' + SOURCE_SITE_RATIOS.gas.toFixed(2));
  }
  if (propGalSite > 0) {
    parts.push(
      fmt(propGalSite) + ' gallons of propane × ' + KBTU_FACTORS.propane + ' × ' + SOURCE_SITE_RATIOS.propane.toFixed(2),
    );
  }
  var eui = computeSourceEUI(kwhSite, thermsSite, propGalSite, sqft);
  return (
    'Source Energy Use Intensity = (' +
    (parts.join(' + ') || '0') +
    ' kBtu) ÷ ' +
    fmt(sqft) +
    ' square feet = ' +
    eui.toFixed(1) +
    ' kBtu/ft² per year (source ratios: EPA Portfolio Manager Technical Reference, Source Energy, August 2023).'
  );
}

/**
 * The ENERGY STAR estimate of a building for the displays: one result object, the ONE owner of every word and number shown.
 * @param {{kwh:number, therms:number, propaneGal:number, sqft:number}} use - the 12 months of site use and the square feet
 * @param {string|string[]} typeText - building type text (any text cbecsTypeKey takes); '' or unknown = no estimate.
 *   An array (the buildings of a project): one shared estimate only when all texts have the same reference, else no estimate.
 * @returns {{kind:string, score:number, sourceEUI:number, typeName:string, headline:string, sub:string, hover:string}}
 *   kind 'score' (ranked against the type) or 'none' (no estimate: dash with the reason in sub and hover)
 */
function energyStarEstimate(use, typeText) {
  var src = computeSourceEUI(use.kwh, use.therms, use.propaneGal, use.sqft);
  var out = { kind: 'none', score: 0, sourceEUI: src, typeName: '', sampleBuildings: 0, headline: '—', sub: '', hover: '' };
  var srcText = 'source Energy Use Intensity ' + src.toFixed(0) + ' kBtu/ft²';
  var notOfficial = ' This is an estimate, not an official ENERGY STAR score; an official score needs Portfolio Manager.';
  var none = function (reason) {
    out.sub = 'no estimate: ' + reason;
    out.hover = out.sub.charAt(0).toUpperCase() + out.sub.slice(1) + '. Source Energy Use Intensity: ' + src.toFixed(1) + ' kBtu/ft².';
    return out;
  };
  if (Array.isArray(typeText)) {
    var texts = typeText;
    var first = texts.length ? energyStarReference(texts[0]) : null;
    var firstKey = texts.length ? cbecsTypeKey(texts[0]) : '';
    var allSame =
      texts.length > 0 &&
      texts.every(function (t) {
        return first ? energyStarReference(t) === first : cbecsTypeKey(t) === firstKey;
      });
    if (texts.length > 1 && !allSame) {
      return none('the buildings are of more than one building type; see the estimate of each building');
    }
    typeText = texts.length ? texts[0] : '';
  }
  if (!(src > 0)) return none('no source Energy Use Intensity');
  // Without electricity the source energy is only fuel: the estimate would be too good.
  if (!(use.kwh > 0)) return none('no electricity bills in the 12 months');
  var ref = energyStarReference(typeText);
  if (!ref) {
    var shown = String(typeText == null ? '' : typeText).trim();
    var known = shown && cbecsTypeKey(shown) !== 'Other';
    return none(
      known
        ? 'there is no ENERGY STAR reference for the building type "' + shown + '"'
        : 'the building type is not set or not known',
    );
  }
  var r = _energyStarRank(src, ref.table);
  var rowText = function (row) {
    return 'the ' + row.pct + 'th percentile ' + row.sourceEUI.toFixed(1);
  };
  var last = ref.table[ref.table.length - 1];
  out.kind = 'score';
  out.score = estimateEnergyStarScore(src, typeText);
  out.typeName = ref.typeName;
  var rankText =
    r.edge === 'low'
      ? 'is at or below ' + rowText(ref.table[0]) + ', the lowest point of the table, so the estimate stops at 99'
      : r.edge === 'high'
        ? 'is at or above ' + rowText(last) + ', the highest point of the table, so the estimate stops at 1'
        : 'has a percentile rank of ' + r.rank.toFixed(1) + ', so the estimate is 100 − ' + r.rank.toFixed(1) + ' = ' + out.score + ' (rounded)';
  var basedOn = ref.sampleBuildings < 100 ? ', based on ' + ref.sampleBuildings + ' surveyed buildings' : '';
  out.headline = '~' + out.score;
  out.sub = 'estimate, ranked against ' + ref.typeName + basedOn + '; ' + srcText;
  out.hover =
    sourceEuiFormulaText(use.kwh, use.therms, use.propaneGal, use.sqft) +
    ' Ranked against ' + ref.typeName + ' in the ' + ENERGY_STAR_SURVEY + ' (' + ref.sampleBuildings +
    ' surveyed buildings; CBECS codes ' + ref.codes + '; table in kBtu/ft²: ' +
    ref.table.map(function (row) { return row.pct + 'th ' + row.sourceEUI.toFixed(1); }).join(', ') +
    '). EPA median for this type: ' + ref.epaMedian.toFixed(1) + ' kBtu/ft²; survey median: ' + ref.table[2].sourceEUI.toFixed(1) +
    ' kBtu/ft². The source Energy Use Intensity ' + src.toFixed(1) + ' ' + rankText + '.' + notOfficial;
  return out;
}

// The ONE site-energy sum. Accepts numbers or numeric strings; a blank or non-number counts as 0.
function computeKBtu(kwh, therms, propaneGal) {
  return (
    (parseFloat(kwh) || 0) * KBTU_FACTORS.electric +
    (parseFloat(therms) || 0) * KBTU_FACTORS.gas +
    (parseFloat(propaneGal) || 0) * KBTU_FACTORS.propane
  );
}

function computeBaselineEUI(blKBtu, monthCount, sqft) {
  if (!sqft || sqft <= 0 || !blKBtu || blKBtu <= 0) return 0;
  var moCt = monthCount || 12;
  return ((blKBtu / moCt) * 12) / sqft;
}

function computeRolling12EUI(kBtu, monthCount, sqft) {
  if (!sqft || sqft <= 0 || !monthCount || monthCount <= 0) return 0;
  return ((kBtu / monthCount) * 12) / sqft;
}

function computePeriodEUI(kBtu, monthCount, sqft) {
  if (!sqft || sqft <= 0 || !monthCount || monthCount <= 0) return 0;
  return ((kBtu / monthCount) * 12) / sqft;
}

// EUI of the report quarter itself: the kBtu of the quarter over the square feet. NOT annualized (unit kBtu/ft2 of the
// quarter), so it is only compared with another quarter EUI, never with an annual figure or a CBECS median.
function computeQuarterlyEUI(qKBtu, sqft) {
  if (!sqft || sqft <= 0) return 0;
  return qKBtu / sqft;
}

function computeMonthlyEUI(moKBtu, sqft) {
  if (!sqft || sqft <= 0) return 0;
  return (moKBtu * 12) / sqft;
}

function computeProjectEUI(buildings) {
  var blWt = 0,
    curWt = 0,
    sqftSum = 0;
  buildings.forEach(function (b) {
    var s = b.sqft || 0;
    blWt += ((b.eui && b.eui.baseline) || 0) * s;
    curWt += ((b.eui && b.eui.current) || 0) * s;
    sqftSum += s;
  });
  return {
    baseline: sqftSum > 0 ? blWt / sqftSum : 0,
    current: sqftSum > 0 ? curWt / sqftSum : 0,
  };
}
