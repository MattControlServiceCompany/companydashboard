// computations/pollution.js — Pollution credits (canonical source)

// Unit conversion constants
var GAS_THERM_TO_MMBTU = 0.1; // 1 therm = 0.1 MMBtu
var PROPANE_GAL_TO_MMBTU = 0.091452; // 1 gallon propane = 0.091452 MMBtu (EPA GHG Emission Factors Hub heat content)
var KG_TO_LB = 2.20462;
var LBS_PER_METRIC_TON = 2204.6; // Excel uses this constant throughout

// On-site fuel emission factors: lbs per MMBtu.
// CO2, CH4, N2O: U.S. EPA GHG Emission Factors Hub (stationary combustion, Table 1):
//   natural gas 53.06 kg CO2/MMBtu, 1.0 g CH4/MMBtu, 0.10 g N2O/MMBtu;
//   propane (LPG) 61.71 kg CO2/MMBtu, 3.0 g CH4/MMBtu, 0.60 g N2O/MMBtu.
// SO2, NOx: EPA AP-42 section 1.4 (natural gas, per MMBtu) and section 1.5 (propane, per 1000 gal,
//   converted to per MMBtu with PROPANE_GAL_TO_MMBTU).
// PM10, VOC, CO and Hg are not computed: eGRID has no electricity factor for them, so a mixed total would mislead.
var GAS_FACTORS = {
  co2: 53.06 * KG_TO_LB,
  ch4: 0.001 * KG_TO_LB,
  n2o: 0.0001 * KG_TO_LB,
  so2: 0.0006,
  nox: 0.098,
};

var PROPANE_FACTORS = {
  co2: 61.71 * KG_TO_LB,
  ch4: 0.003 * KG_TO_LB,
  n2o: 0.0006 * KG_TO_LB,
  so2: 0.00001 / PROPANE_GAL_TO_MMBTU,
  nox: 0.013 / PROPANE_GAL_TO_MMBTU,
};

// Electric emission factors: lbs per kWh.
// Source: U.S. EPA eGRID2023 (rev 2), "eGRID Summary Tables 2023", Table 3 "State Output Emission Rates",
// total output emission rates in lb/MWh (CO2, CH4, N2O, SO2, annual NOx), divided by 1000 here to give lb/kWh.
// eGRID publishes no state electricity rate for Hg, PM10, VOC or CO, so those are not computed for electricity.
var EGRID_SOURCE_LABEL = 'EPA eGRID2023 (rev 2)';
var ONSITE_FUEL_SOURCE_LABEL = 'EPA GHG Emission Factors Hub';

var US_STATE_NAMES = {
  AL: 'Alabama',
  AK: 'Alaska',
  AZ: 'Arizona',
  AR: 'Arkansas',
  CA: 'California',
  CO: 'Colorado',
  CT: 'Connecticut',
  DE: 'Delaware',
  DC: 'District of Columbia',
  FL: 'Florida',
  GA: 'Georgia',
  HI: 'Hawaii',
  ID: 'Idaho',
  IL: 'Illinois',
  IN: 'Indiana',
  IA: 'Iowa',
  KS: 'Kansas',
  KY: 'Kentucky',
  LA: 'Louisiana',
  ME: 'Maine',
  MD: 'Maryland',
  MA: 'Massachusetts',
  MI: 'Michigan',
  MN: 'Minnesota',
  MS: 'Mississippi',
  MO: 'Missouri',
  MT: 'Montana',
  NE: 'Nebraska',
  NV: 'Nevada',
  NH: 'New Hampshire',
  NJ: 'New Jersey',
  NM: 'New Mexico',
  NY: 'New York',
  NC: 'North Carolina',
  ND: 'North Dakota',
  OH: 'Ohio',
  OK: 'Oklahoma',
  OR: 'Oregon',
  PA: 'Pennsylvania',
  PR: 'Puerto Rico',
  RI: 'Rhode Island',
  SC: 'South Carolina',
  SD: 'South Dakota',
  TN: 'Tennessee',
  TX: 'Texas',
  UT: 'Utah',
  VT: 'Vermont',
  VA: 'Virginia',
  WA: 'Washington',
  WV: 'West Virginia',
  WI: 'Wisconsin',
  WY: 'Wyoming',
};
// What the site says when no building of a project has a state.
var EMISSIONS_STATE_UNKNOWN = 'The state of the buildings is not known. Enter the ZIP code of a building on the Utility Data page (Edit Building).';
// The one source line printed with emission figures (report and site).
function emissionsSourceLine(stateCode) {
  return EGRID_SOURCE_LABEL + ', ' + (US_STATE_NAMES[stateCode] || stateCode) + ' (electricity); ' + ONSITE_FUEL_SOURCE_LABEL + ' (natural gas, propane)';
}
var EGRID_FACTORS = {
  AK: { co2: 0.8098, ch4: 0.000072, n2o: 0.00001, so2: 0.000404, nox: 0.0062 },
  AL: { co2: 0.711, ch4: 0.000045, n2o: 0.000007, so2: 0.000093, nox: 0.0002 },
  AR: { co2: 0.9934, ch4: 0.000076, n2o: 0.000011, so2: 0.000857, nox: 0.0005 },
  AZ: { co2: 0.6867, ch4: 0.000038, n2o: 0.000005, so2: 0.000126, nox: 0.0003 },
  CA: { co2: 0.3935, ch4: 0.000021, n2o: 0.000003, so2: 0.000013, nox: 0.0003 },
  CO: { co2: 1.085, ch4: 0.000092, n2o: 0.000013, so2: 0.000351, nox: 0.0005 },
  CT: { co2: 0.5383, ch4: 0.00004, n2o: 0.000005, so2: 0.000072, nox: 0.0002 },
  DC: { co2: 0.3941, ch4: 0.000017, n2o: 0.000002, so2: 0.000027, nox: 0.0028 },
  DE: { co2: 0.7032, ch4: 0.000017, n2o: 0.000002, so2: 0.000074, nox: 0.0002 },
  FL: { co2: 0.7866, ch4: 0.00004, n2o: 0.000005, so2: 0.000126, nox: 0.0003 },
  GA: { co2: 0.7138, ch4: 0.000055, n2o: 0.000008, so2: 0.0002, nox: 0.0003 },
  HI: { co2: 1.3851, ch4: 0.000137, n2o: 0.000022, so2: 0.004339, nox: 0.005 },
  IA: { co2: 0.6302, ch4: 0.00006, n2o: 0.000009, so2: 0.00052, nox: 0.0004 },
  ID: { co2: 0.3133, ch4: 0.000009, n2o: 0.000001, so2: 0.000049, nox: 0.0001 },
  IL: { co2: 0.4717, ch4: 0.000042, n2o: 0.000006, so2: 0.00027, nox: 0.0002 },
  IN: { co2: 1.4572, ch4: 0.000126, n2o: 0.000018, so2: 0.000547, nox: 0.0008 },
  KS: { co2: 0.7282, ch4: 0.000077, n2o: 0.000011, so2: 0.000113, nox: 0.0005 },
  KY: { co2: 1.735, ch4: 0.000181, n2o: 0.000026, so2: 0.001116, nox: 0.001 },
  LA: { co2: 0.7614, ch4: 0.000026, n2o: 0.000004, so2: 0.000192, nox: 0.0007 },
  MA: { co2: 0.8224, ch4: 0.000124, n2o: 0.000016, so2: 0.000278, nox: 0.0006 },
  MD: { co2: 0.52, ch4: 0.000035, n2o: 0.000005, so2: 0.000116, nox: 0.0002 },
  ME: { co2: 0.3118, ch4: 0.000076, n2o: 0.000011, so2: 0.000188, nox: 0.0003 },
  MI: { co2: 0.7932, ch4: 0.000065, n2o: 0.000009, so2: 0.000439, nox: 0.0006 },
  MN: { co2: 0.7475, ch4: 0.000073, n2o: 0.00001, so2: 0.000187, nox: 0.0005 },
  MO: { co2: 1.4441, ch4: 0.000158, n2o: 0.000023, so2: 0.00218, nox: 0.0011 },
  MS: { co2: 0.8263, ch4: 0.00003, n2o: 0.000004, so2: 0.000123, nox: 0.0004 },
  MT: { co2: 1.0562, ch4: 0.000116, n2o: 0.000017, so2: 0.000809, nox: 0.0009 },
  NC: { co2: 0.624, ch4: 0.000038, n2o: 0.000005, so2: 0.000166, nox: 0.0004 },
  ND: { co2: 1.2884, ch4: 0.000143, n2o: 0.000021, so2: 0.001603, nox: 0.0013 },
  NE: { co2: 1.0182, ch4: 0.000115, n2o: 0.000017, so2: 0.002119, nox: 0.001 },
  NH: { co2: 0.2729, ch4: 0.000054, n2o: 0.000007, so2: 0.000053, nox: 0.0001 },
  NJ: { co2: 0.4683, ch4: 0.000031, n2o: 0.000004, so2: 0.000059, nox: 0.0002 },
  NM: { co2: 0.7702, ch4: 0.000053, n2o: 0.000007, so2: 0.000105, nox: 0.0004 },
  NV: { co2: 0.6424, ch4: 0.000024, n2o: 0.000003, so2: 0.000137, nox: 0.0005 },
  NY: { co2: 0.4651, ch4: 0.000025, n2o: 0.000003, so2: 0.000051, nox: 0.0002 },
  OH: { co2: 1.0638, ch4: 0.000068, n2o: 0.00001, so2: 0.00061, nox: 0.0003 },
  OK: { co2: 0.6472, ch4: 0.000026, n2o: 0.000003, so2: 0.000221, nox: 0.0005 },
  OR: { co2: 0.3642, ch4: 0.000013, n2o: 0.000002, so2: 0.00002, nox: 0.0006 },
  PA: { co2: 0.6458, ch4: 0.000034, n2o: 0.000004, so2: 0.000229, nox: 0.0002 },
  PR: { co2: 1.5431, ch4: 0.000077, n2o: 0.000012, so2: 0.003695, nox: 0.0039 },
  RI: { co2: 0.8391, ch4: 0.000016, n2o: 0.000002, so2: 0.000013, nox: 0.0004 },
  SC: { co2: 0.5572, ch4: 0.000048, n2o: 0.000007, so2: 0.000171, nox: 0.0002 },
  SD: { co2: 0.334, ch4: 0.000024, n2o: 0.000003, so2: 0.000076, nox: 0.0003 },
  TN: { co2: 0.6573, ch4: 0.000059, n2o: 0.000008, so2: 0.000213, nox: 0.0002 },
  TX: { co2: 0.7683, ch4: 0.000044, n2o: 0.000006, so2: 0.000389, nox: 0.0005 },
  UT: { co2: 1.413, ch4: 0.000125, n2o: 0.000018, so2: 0.000275, nox: 0.0013 },
  VA: { co2: 0.5369, ch4: 0.000044, n2o: 0.000006, so2: 0.000071, nox: 0.0002 },
  VT: { co2: 0.043, ch4: 0.000147, n2o: 0.000019, so2: 0.000039, nox: 0.0002 },
  WA: { co2: 0.2651, ch4: 0.000023, n2o: 0.000003, so2: 0.000044, nox: 0.0002 },
  WI: { co2: 1.157, ch4: 0.0001, n2o: 0.000014, so2: 0.000144, nox: 0.0005 },
  WV: { co2: 1.9544, ch4: 0.000218, n2o: 0.000032, so2: 0.001498, nox: 0.0011 },
  WY: { co2: 1.8203, ch4: 0.000195, n2o: 0.000028, so2: 0.001113, nox: 0.0012 },
};

// Equivalency factors: per metric ton CO2-equivalent. ONE table. Source: EPA Greenhouse Gas Equivalencies Calculator,
// "Calculations and References" (https://www.epa.gov/energy/greenhouse-gas-equivalencies-calculator-calculations-and-references,
// page last updated August 4, 2026; read 2026-11-08). Each factor is 1 / (metric tons CO2e of one unit) as the page states it.
var EQUIV_SOURCE = 'EPA Greenhouse Gas Equivalencies Calculator, Calculations and References (page updated August 4, 2026)';
var EQUIV_PER_MT_CO2E = {
  carsRemoved: 1 / 4.29, // 4.29 metric tons CO2e per gasoline passenger vehicle per year
  gallonsGasoline: 1 / 0.008887, // 8.887e-3 metric tons CO2 per gallon of gasoline
  tankerTrucks: 1 / 75.54, // 75.54 metric tons CO2 per tanker truck (8,500 gal) of gasoline
  barrelsOil: 1 / 0.43, // 0.43 metric tons CO2 per barrel of oil
  households: 1 / 7.45, // 7.45 metric tons CO2 per home per year of energy use
  treeSeedlings: 1 / 0.06, // 0.060 metric ton CO2 per urban tree seedling grown for 10 years
  acresForest: 1 / 1.0, // 1.00 metric ton CO2 per acre of U.S. forest per year
  railcarsCoal: 1 / 180.4, // 180.4 metric tons CO2 per railcar of coal
  tonsRecycled: 1 / 2.83, // 2.83 metric tons CO2e per ton of waste recycled instead of landfilled
  propaneCylinders: 1 / 0.022, // 0.022 metric ton CO2 per 16 lb propane cylinder for a home barbecue
  coalPlants: 1 / 3790003.72, // 3,790,003.72 metric tons CO2 per coal-fired power plant per year
};

// GWP (Global Warming Potential, 100-year) multipliers for CO2-equivalent.
// Source: IPCC Fifth Assessment Report (AR5), the values the EPA GHG Emission Factors Hub uses: CH4 = 28, N2O = 265.
var GWP_CH4 = 28;
var GWP_N2O = 265;

// Display text for a change compared with baseline. Input: the AVOIDED amount from calculatePollutionCredits
// (or an energy saving), positive = less than baseline. Output: "+1,234" = MORE than baseline, "-1,234" = LESS.
// Empty when it rounds to zero. This is the only place that flips the sign for display.
function emissionsChangeText(avoided) {
  var v = Math.round(-(avoided || 0));
  if (!v) return '0';
  return (v > 0 ? '+' : '-') + Math.abs(v).toLocaleString('en-US');
}
// "Energy use changed against baseline: electricity +107,310 kWh, natural gas -222 therms, propane -24 gal".
// Inputs are the SAVED amounts (positive = less use), so the shown sign is the use change.
function energyUseChangeLine(kwhSaved, thermsSaved, galSaved) {
  return (
    'Energy use changed against baseline: electricity ' + emissionsChangeText(kwhSaved) + ' kWh, natural gas ' +
    emissionsChangeText(thermsSaved) + ' therms, propane ' + emissionsChangeText(galSaved) + ' gal'
  );
}
var EMISSIONS_SIGN_NOTE = 'A plus sign means more emissions than baseline.';

// _equivalentsOf(mt): the EPA equivalency counts for mt metric tons of CO2 (the CO2 pounds printed beside them divided
// by LBS_PER_METRIC_TON), each rounded to the nearest whole number (one rule for avoided and added emissions).
// A tanker truck, a railcar and a power plant are whole large items: a value below 1 is 0 (not shown), never rounded up to 1.
function _equivalentsOf(mt) {
  var eq = EQUIV_PER_MT_CO2E;
  return {
    carsRemoved: Math.round(mt * eq.carsRemoved),
    gallonsGasoline: Math.round(mt * eq.gallonsGasoline),
    tankerTrucks: Math.floor(mt * eq.tankerTrucks),
    barrelsOil: Math.round(mt * eq.barrelsOil),
    households: Math.round(mt * eq.households),
    treeSeedlings: Math.round(mt * eq.treeSeedlings),
    acresForest: Math.round(mt * eq.acresForest),
    railcarsCoal: Math.floor(mt * eq.railcarsCoal),
    tonsRecycled: Math.round(mt * eq.tonsRecycled),
    propaneCylinders: Math.round(mt * eq.propaneCylinders),
    coalPlants: Math.floor(mt * eq.coalPlants),
  };
}

// The state of each range of ZIP code prefixes (the first three digits). Source: U.S. Census Bureau, 2020 ZIP code tabulation area to
// county relationship file: the state of 33,775 of its 33,791 ZIP codes. The other 16 are at a state line and have the prefix of the
// next state; an address with a state code before the ZIP ("..., NY 06390") is read first.
var ZIP_PREFIX_STATES =
  '006-007 PR,009-009 PR,010-027 MA,028-029 RI,030-038 NH,039-049 ME,050-054 VT,056-059 VT,060-069 CT,070-089 NJ,100-149 NY,150-196 PA,' +
  '197-199 DE,200-200 DC,201-201 VA,202-205 DC,206-219 MD,220-246 VA,247-268 WV,270-289 NC,290-299 SC,300-319 GA,320-349 FL,350-369 AL,' +
  '370-385 TN,386-397 MS,398-398 GA,400-427 KY,430-458 OH,460-479 IN,480-499 MI,500-528 IA,530-549 WI,550-567 MN,570-577 SD,580-588 ND,' +
  '590-599 MT,600-629 IL,630-658 MO,660-679 KS,680-693 NE,700-714 LA,716-729 AR,730-749 OK,750-799 TX,800-816 CO,820-831 WY,832-838 ID,' +
  '840-847 UT,850-865 AZ,870-884 NM,890-898 NV,900-961 CA,967-968 HI,970-979 OR,980-994 WA,995-999 AK';
// stateOfZip(zip): the state code of a ZIP code ("66061", "66061-1234"), or '' when the text is not a ZIP code or its prefix is not listed.
function stateOfZip(zip) {
  var digits = /^\s*(\d{3})\d{2}(?:-\d{4})?\s*$/.exec(String(zip == null ? '' : zip));
  if (!digits) return '';
  var range = ZIP_PREFIX_STATES.split(',').find(function (entry) {
    return digits[1] >= entry.slice(0, 3) && digits[1] <= entry.slice(4, 7);
  });
  return range ? range.slice(8) : '';
}

// The state of the electricity emission factors: the first of the records (project or building, the most important one first) that has
// a state. Of one record, in this order: its state, the state code before the ZIP of its address, its ZIP code (the field, else the
// end of the address), another state code in the address (the last one counts: "100 Main St NE, Topeka, KS"). A code with no emission
// factors ("100 Main St NW, Olathe") is not a state. '' = no record has a state: the caller says so, the figures never pass as known.
function emissionsStateCode(records) {
  for (var i = 0; i < records.length; i++) {
    var record = records[i];
    var address = String(record.addr || '');
    var beforeZip = /\b([A-Z]{2})\s*\d{5}(?:-\d{4})?\s*$/.exec(address);
    var codes = address.match(/\b[A-Z]{2}\b(?=\s*\d{5}|\s*,|\s*$)/g) || [];
    var state = [String(record.state || '').trim().toUpperCase(), beforeZip ? beforeZip[1] : '', stateOfZip(record.zip), stateOfZip(zipFromAddressText(address))]
      .concat(codes.reverse())
      .find(function (code) {
        return EGRID_FACTORS[code];
      });
    if (state) return state;
  }
  return '';
}

// With a state that is not known the electricity factors are those of Kansas and stateKnown is false: the site shows a note, and a
// report with these figures is not made (_rptNotReadyReason, app/report-preview.js).
function calculatePollutionCredits(kwhSaved, thermsSaved, propaneGalSaved, stateCode) {
  var stateKnown = !!EGRID_FACTORS[stateCode];
  if (!stateKnown) stateCode = 'KS';
  var elec = EGRID_FACTORS[stateCode];
  var gasMMBtu = thermsSaved * GAS_THERM_TO_MMBTU;
  var propMMBtu = propaneGalSaved * PROPANE_GAL_TO_MMBTU;

  // Calculate each pollutant in lbs (electric uses lbs/kWh, gas/propane use lbs/MMBtu)
  var pollutants = {
    co2: kwhSaved * elec.co2 + gasMMBtu * GAS_FACTORS.co2 + propMMBtu * PROPANE_FACTORS.co2,
    ch4: kwhSaved * elec.ch4 + gasMMBtu * GAS_FACTORS.ch4 + propMMBtu * PROPANE_FACTORS.ch4,
    n2o: kwhSaved * elec.n2o + gasMMBtu * GAS_FACTORS.n2o + propMMBtu * PROPANE_FACTORS.n2o,
    so2: kwhSaved * elec.so2 + gasMMBtu * GAS_FACTORS.so2 + propMMBtu * PROPANE_FACTORS.so2,
    nox: kwhSaved * elec.nox + gasMMBtu * GAS_FACTORS.nox + propMMBtu * PROPANE_FACTORS.nox,
  };

  // CO2-equivalent in metric tons (CO2 + GWP_CH4*CH4 + GWP_N2O*N2O, all in MT)
  var co2eMT = (pollutants.co2 + GWP_CH4 * pollutants.ch4 + GWP_N2O * pollutants.n2o) / LBS_PER_METRIC_TON;

  // Equivalencies based on CO2e metric tons (Excel Calculations rows 34-44).
  // equivalents describe avoided emissions only; a net increase has none. increaseEquivalents is the same set
  // for a net increase (the magnitude of the added emissions); empty when emissions fell.
  // The equivalents come from the CO2 pounds printed on the page (Matt, 2026-11-09: every equivalent reproduces from the
  // printed CO2 with the EPA factors), not from CO2e.
  var co2MT = pollutants.co2 / LBS_PER_METRIC_TON;
  var equivalents = _equivalentsOf(Math.max(0, co2MT));
  var increaseEquivalents = _equivalentsOf(Math.max(0, -co2MT));

  return {
    pollutants: pollutants,
    equivalents: equivalents,
    increaseEquivalents: increaseEquivalents,
    co2eMT: co2eMT,
    stateCode: stateCode,
    stateKnown: stateKnown,
    inputs: { kwhSaved: kwhSaved, thermsSaved: thermsSaved, propaneGalSaved: propaneGalSaved },
  };
}
