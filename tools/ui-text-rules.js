// tools/ui-text-rules.js: the ONE owner of the rules for shortened words in the text that a person reads on the site.
// Readers: tools/test-no-ui-abbreviations.js (the source of the site) and tools/test-project/shown-text.js (the text that the page shows in the Test Project).
//
// The rule (Matt, 2026-12-24, backlog b7cdd105): a word is written in full when a person would have to guess it, or when the full word fits.
// What stays is in ALLOWED_ABBREVIATIONS: one list, each form with its reason. Names that come from the data (unit, room, point and meter names) are never changed.
'use strict';

// ---- what stays: ONE list, each form with its reason ----
// form     the letters as written. A form in capitals also passes the check of new words in capitals (capitalWordsIn).
// phrase   a form with a dot: it is taken out of the text before the check of cut words.
// onlyIn   the form is allowed only in these exact texts of this file (file -> texts); everywhere else it is a shortened word.
// text     one exact text that holds a shortened word for a reason that is not a short form.
const ALLOWED_ABBREVIATIONS = [
  // units
  { form: 'kWh', reason: 'unit: kilowatt-hour' },
  { form: 'kW', reason: 'unit: kilowatt' },
  { form: 'KW', reason: 'the unit kW in a header that is written in capitals' },
  { form: '°F', reason: 'unit: degree Fahrenheit' },
  { form: 'Therms', reason: 'unit of natural gas, as the bill prints it' },
  { form: 'MMBtu', reason: 'unit: million Btu' },
  { form: 'CCF', reason: 'unit: 100 cubic feet, as gas and water bills print it' },
  { form: 'DC', reason: 'direct current, written with the unit kW of a solar array' },
  { form: 'sq ft', reason: 'unit: square feet' },
  { phrase: 'in. w.c.', reason: 'unit: inches of water column (duct static pressure)' },
  { phrase: 'in. w.g.', reason: 'unit: inches of water gauge (duct static pressure)' },
  // standard terms of the industry
  { form: 'HVAC', reason: 'industry: heating, ventilation and air conditioning' },
  { form: 'BAS', reason: 'industry: building automation system' },
  { form: 'AHU', reason: 'industry: air handling unit' },
  { form: 'RTU', reason: 'industry: rooftop unit' },
  { form: 'VAV', reason: 'industry: variable air volume box' },
  { form: 'CDD', reason: 'weather: cooling degree days' },
  { form: 'HDD', reason: 'weather: heating degree days' },
  {
    form: 'EUI',
    reason: 'industry: energy use intensity. Internal screens only, each label with the full words in its tooltip (Matt 2026-10-28); reports and charts write the words',
    onlyIn: {
      'app/graphics-setpoints.js': ['Site EUI (kBtu/ft²/Year)', 'Baseline Site EUI', 'Current Site EUI', 'Site EUI kBtu/ft²', 'Site EUI', 'Median Site EUI', 'Top 25% Site EUI', 'DOE Target Site EUI'],
    },
  },
  // official names
  { form: 'ASHRAE', reason: 'official name of the standards body' },
  { form: 'CBECS', reason: 'official name of the federal survey of commercial buildings' },
  { form: 'DOE', reason: 'official name: Department of Energy' },
  { form: 'NEMA', reason: 'official name of the motor standard ("NEMA Premium")' },
  { form: 'STAR', reason: 'official name: ENERGY STAR' },
  { form: 'CSC', reason: 'name of the company' },
  { form: 'MLK', reason: 'name of the holiday "MLK Day", as school calendars print it' },
  { form: 'EMS', reason: 'name of the page "EMS Leads"' },
  { form: 'OCR', reason: 'name of the page "PDF / OCR"' },
  { form: 'AI', reason: 'name of the tab "AI Tools"' },
  { form: 'SOO', reason: 'name of the document type "SOO" (sequence of operation), as the industry files it' },
  // file types and computer terms
  { form: 'PDF', reason: 'file type' },
  { form: 'CSV', reason: 'file type' },
  { form: 'JSON', reason: 'file type' },
  { form: 'XLSX', reason: 'file type' },
  { form: 'URL', reason: 'standard computer term for a web address' },
  // postal forms and examples of an identifier
  { form: 'MO', reason: 'state code of Missouri in an address' },
  { form: 'TX', reason: 'state code of Texas in an address example' },
  { form: 'ZIP', reason: 'ZIP code, the official name of the postal code' },
  { form: 'SA', reason: 'example of an agreement number ("SA-1234")' },
  { form: 'MTR', reason: 'example of a meter number ("MTR-001")' },
  // common English forms that are not cut words of the site
  { phrase: 'e.g.', reason: 'standard English form: for example' },
  { phrase: 'i.e.', reason: 'standard English form: that is' },
  { phrase: 'etc.', reason: 'standard English form: and so on' },
  { phrase: 'vs.', reason: 'standard English form: versus' },
  { pattern: /\b(?:k|M|MM)?Btu\/hr\b/gi, reason: 'unit of heat flow: Btu per hour, as the nameplate of the equipment writes it (Btu/hr, MMBtu/hr)' },
  { pattern: /\blbs\/hr\b/gi, reason: 'unit of steam flow: pounds per hour, as the nameplate of the equipment writes it' },
  { pattern: /\(adj\.\)/gi, reason: 'the mark of an adjustable value in a sequence of operation ("74 Degrees F (adj.)"), as the industry writes its sequences' },
  { pattern: /\bSt\.(?=,)/g, reason: 'the word Street in a postal address, as the mail writes it' },
  { pattern: /\b(?:Air|Water|Zone|Space|Room|Deck|Bulb|Coil|Supply|Return|Discharge) Temp\b/g, reason: 'the name of a BAS point (Supply Air Temp, Zone Temp, Hot Water Supply Temp): the site shows a point under the name that the BAS gives it' },
  { pattern: /\bZone Hum\b/g, reason: 'the name of a BAS point (Zone Hum), as an export of the BAS writes it: the site matches the name of the data' },
  { text: 'Mo', reason: 'the day name Monday in the head of a calendar grid (Su Mo Tu We Th Fr Sa)' },
  { text: 'Zone Htg PID', reason: 'the name of a BAS point of the VAV program, as the program writes it' },
  { text: 'Zone Clg PID', reason: 'the name of a BAS point of the VAV program, as the program writes it' },
  { text: 'Mat & Equip', reason: 'the name of a sheet of the company estimate workbook' },
  { text: 'Mat & Equip total', reason: 'a cell of the sheet "Mat & Equip" of the company estimate workbook' },
  { text: 'MISC. INDIRECT COST SUMMARY TOTAL', reason: 'the caption of a cell of the company estimate workbook, as the workbook writes it' },
  // exact texts
  { text: 'e.g. 2500 Example Rd, Anytown MO 00000', reason: 'address example: "MO" is the state code, not "month"' },
  { text: 'e.g. MO', reason: 'address example: "MO" is the state code, not "month"' },
  { text: "' + yr + '", reason: 'not text: the name of a variable between two parts of a string (the page shows the year number)' },
];

// Whole English words that a header or a button writes in capitals: they are words, not short forms.
const WHOLE_WORDS_IN_CAPITALS = ['ALL', 'AND', 'NOT', 'NO', 'TOTAL', 'COST', 'FUEL', 'WATER'];

// ---- shortened words: never in a label. word = whole word, any case; write = what to write. ----
// labelOnly: a short form of the trade that the labels of the site write in full (earlier decisions of Matt, 2026-09-23 to 2026-12-24).
// It is not looked for in the text that the page shows, because the same letters are also a unit after a number ("250 cfm"), a point name
// of the data ("OA Damper Command") or a term that a sentence explains. Every other word is a plain English word that was cut: it is looked
// for in the source labels and in the shown text.
const SHORTENED_WORDS = [
  { word: 'SP', write: 'Set Point', labelOnly: true },
  { word: 'OA', write: 'Outside Air', labelOnly: true },
  { word: 'OAT', write: 'Outside Air', labelOnly: true }, // 2026-12-24, backlog 69e794b0: the BAS Trends page
  { word: 'M-F', write: 'Monday to Friday', labelOnly: true },
  { word: 'SAT', write: 'Saturday', labelOnly: true },
  { word: 'SUN', write: 'Sunday', labelOnly: true },
  { word: 'TMY', write: 'Typical Year', labelOnly: true },
  { word: 'AFUE', write: 'Annual Fuel Utilization Efficiency', labelOnly: true },
  { word: 'COP', write: 'Coefficient of Performance', labelOnly: true },
  { word: 'MBtu', write: 'thousand Btu', labelOnly: true }, // MMBtu stays (ALLOWED_ABBREVIATIONS)
  { word: 'CFM', write: 'Airflow', labelOnly: true },
  { word: 'EUI', write: 'Energy Use Intensity', labelOnly: true }, // allowed only in the labels of ALLOWED_ABBREVIATIONS
  { word: 'GL36', write: 'ASHRAE 36', labelOnly: true }, // 2026-10-02 (Matt): the text says "ASHRAE 36", never these three forms
  { word: 'G36', write: 'ASHRAE 36', labelOnly: true },
  { word: 'Guideline 36', write: 'ASHRAE 36', labelOnly: true },
  { word: 'OCC', write: 'Occupied' },
  { word: 'UNOCC', write: 'Unoccupied' },
  { word: 'HR', write: 'hour' },
  { word: 'HRS', write: 'hours' }, // 2026-12-24, backlog 69e794b0: the BAS Trends page
  { word: 'Est', write: 'Estimated' },
  { word: 'Temp', write: 'Temperature' },
  { word: 'Avg', write: 'Average' },
  { word: 'Qty', write: 'Quantity' },
  { word: 'Bldg', write: 'Building' },
  { word: 'Norm', write: 'Normalized' },
  { word: 'Mo', write: 'month' },
  { word: 'Yr', write: 'year' },
  { word: 'Info', write: 'Information' },
  { word: 'Config', write: 'Configuration' },
  { word: 'Approx', write: 'Approximately' },
  { word: 'Pct', write: 'Percent' },
  { word: 'Amt', write: 'Amount' },
  { word: 'Dept', write: 'Department' },
  { word: 'SqFt', write: 'Square Feet' }, // the two words "Sq Ft" are the unit (ALLOWED_ABBREVIATIONS)
  { word: 'Eff', write: 'Efficiency' },
  { word: 'Htg', write: 'Heating' },
  { word: 'Clg', write: 'Cooling' },
  // 2026-12-24 (backlog b7cdd105): words that were cut because a column was narrow
  { word: 'Yrs', write: 'years' },
  { word: 'Mos', write: 'months' },
  { word: 'Wk', write: 'week' },
  { word: 'Wks', write: 'weeks' },
  { word: 'Qtr', write: 'Quarter' },
  { word: 'Compl', write: 'Compliance' },
  { word: 'Incl', write: 'Included' },
  { word: 'Excl', write: 'Excluded' },
  { word: 'Misc', write: 'Miscellaneous' },
  { word: 'Equip', write: 'Equipment' },
  { word: 'Sched', write: 'Schedule' },
  { word: 'Adj', write: 'Adjusted' },
  { word: 'Calc', write: 'Calculation' },
  { word: 'Elect', write: 'Electric' },
  { word: 'Elec', write: 'Electric' },
  { word: 'Recalc', write: 'Recalculate' },
  { word: 'Msr', write: 'Measure' },
  { word: 'Prev', write: 'Previous' },
  { word: 'Addr', write: 'Address' },
  { word: 'Docs', write: 'Documents' },
  { word: 'Def', write: 'Default' },
  { word: 'Hum', write: 'Humidity' },
  { word: 'Ver', write: 'Version' },
  { word: 'Cal', write: 'Calendar' },
];

// A form that has no letter at its start or end (a whole-word match cannot find it): found as a part of the text, any case.
const SHORTENED_PARTS = [{ word: 'SA#', write: 'Service Agreement Number', labelOnly: true }];

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WORD_CHECKS = SHORTENED_WORDS.map((entry) => ({ entry, pattern: new RegExp('\\b' + escapeRegExp(entry.word) + '\\b', 'gi') }));
const ALLOWED_PHRASES = ALLOWED_ABBREVIATIONS.filter((entry) => entry.phrase || entry.pattern).map((entry) => entry.pattern || new RegExp(escapeRegExp(entry.phrase), 'gi'));
// A form of the list in exactly its own letters is never the shortened word of the same letters ("MO" the state, not "mo" the month).
const ALLOWED_AS_WRITTEN = new Set(ALLOWED_ABBREVIATIONS.filter((entry) => entry.form && !entry.onlyIn).map((entry) => entry.form));
const ALLOWED_TEXTS = new Set(ALLOWED_ABBREVIATIONS.filter((entry) => entry.text).map((entry) => entry.text));
const ALLOWED_CAPITALS = new Set(ALLOWED_ABBREVIATIONS.filter((entry) => entry.form && /^[A-Z]{2,5}$/.test(entry.form)).map((entry) => entry.form).concat(WHOLE_WORDS_IN_CAPITALS));
const ONLY_IN = ALLOWED_ABBREVIATIONS.filter((entry) => entry.onlyIn);

// "per" written as a slash before a cut time word: "kWh / yr", "$/mo", "$170.00/hr".
const PER_SLASH = /\/\s*(yrs?|mos?|hrs?|wks?|qtr)\b/i;
// A count before a cut time word, with or without a space: "14 yrs", "12 mo", "24hr".
const COUNT_AND_CUT_WORD = /\d\s*(yrs?|mos?|hrs?|wks?)\b/i;
const TIME_WORD = { yr: 'year', yrs: 'years', mo: 'month', mos: 'months', hr: 'hour', hrs: 'hours', wk: 'week', wks: 'weeks', qtr: 'quarter' };
// A word of two or more letters that ends with a dot. Not found: one letter ("Appendix A."), a file name ("file.csv"), a number ("v1.2"), three dots ("Select project...").
const WORD_WITH_DOT = /(^|[^A-Za-z0-9.])([A-Za-z]{2,})\.(?![A-Za-z0-9.])/g;

// CODE_GAP stands in a text where the source has code between two parts of the text (${...}, or + value +): the words on its two sides are not neighbors.
const CODE_GAP = ' \u0001 ';

// Cut words with a dot ("Compl.", "Rec.", "(adj.)", "Est. kWh"). A sentence ends with a dot too, so the place decides:
//   everywhere    the next word starts with a small letter; the word stands alone in brackets; a comma, colon, semicolon or slash follows the dot
//   in a header   (header, button, option, tab: one phrase, not a sentence) any word with a dot in a text of 8 words or less
function cutWordsWithDot(text, isHeader) {
  const found = [];
  const words = text.trim().split(/\s+/).length;
  WORD_WITH_DOT.lastIndex = 0;
  let match;
  while ((match = WORD_WITH_DOT.exec(text))) {
    const word = match[2];
    const after = text.slice(match.index + match[0].length);
    const before = text.slice(0, match.index + match[1].length);
    const smallLetterNext = /^\s+[a-z]/.test(after) && !/^\s+[km][A-Z]/.test(after); // "bills. kW cost" is the end of a sentence before a unit
    const openBracket = before.lastIndexOf('(');
    const aloneInBrackets = /^\s*\)/.test(after) && openBracket > before.lastIndexOf(')') && before.slice(openBracket + 1).trim().split(/\s+/).filter(Boolean).length <= 1;
    const markNext = /^[,;:/]/.test(after);
    if (smallLetterNext || aloneInBrackets || markNext || (isHeader && words <= 8)) found.push(word + '.');
    WORD_WITH_DOT.lastIndex = match.index + match[0].length - 1; // the mark after the dot can be the mark before the next word
  }
  return found;
}

/**
 * The shortened words in one text.
 *   options.header  the text is a header, a button, an option or a tab (one phrase, not a sentence)
 *   options.shown   the text is read from the page (not from a source label): the labelOnly forms are not looked for
 * Returns [{ rule, found, write }]: rule = 'word' | 'part' | 'cut word' | 'per' | 'count'. found = the letters as the text has them.
 */
function shortenedWordsIn(text, options) {
  const isHeader = !!(options && options.header);
  const isShown = !!(options && options.shown);
  const hits = [];
  if (!text || ALLOWED_TEXTS.has(text.trim())) return hits;
  let plain = text;
  ALLOWED_PHRASES.forEach((pattern) => { plain = plain.replace(pattern, ' '); });
  WORD_CHECKS.forEach(({ entry, pattern }) => {
    if (isShown && entry.labelOnly) return;
    const found = (plain.match(pattern) || []).find((word) => !ALLOWED_AS_WRITTEN.has(word));
    if (found) hits.push({ rule: 'word', found, write: entry.write });
  });
  const lower = text.toLowerCase();
  SHORTENED_PARTS.forEach((entry) => {
    if (!(isShown && entry.labelOnly) && lower.includes(entry.word.toLowerCase())) hits.push({ rule: 'part', found: entry.word, write: entry.write });
  });
  cutWordsWithDot(plain, isHeader).forEach((word) => hits.push({ rule: 'cut word', found: word, write: 'the full word' }));
  const per = PER_SLASH.exec(plain);
  if (per) hits.push({ rule: 'per', found: per[0], write: 'per ' + TIME_WORD[per[1].toLowerCase()].replace(/s$/, '') });
  const count = COUNT_AND_CUT_WORD.exec(plain);
  if (count && !per) hits.push({ rule: 'count', found: count[0], write: TIME_WORD[count[1].toLowerCase()] });
  return hits;
}

/** The words in capitals (2 to 5 letters) of one text that are not in ALLOWED_ABBREVIATIONS and not whole words: a new short form needs a decision. */
function capitalWordsIn(text) {
  return (text.match(/\b[A-Z]{2,5}\b/g) || []).filter((token) => !ALLOWED_CAPITALS.has(token));
}

// ---- texts of reports that a client already has: frozen (the presented look does not change; tests pin these pages). Each one is an open
// place of backlog b7cdd105: it changes only with a decision of the owner. A new report text is never added here. ----
const FROZEN_REPORT_TEXTS = {
  'app/report-engine.js': [
    'kBtu/ft&sup2;/yr', // quarterly report, Site EUI table
    "' kBtu/ft&sup2;/yr'",
    'Site Energy Use Intensity (kBtu/sq ft/yr)', // chart title of the quarterly report
    'Projected/Qtr', // savings projection table
    'Avg Gas Rate ($/Therm)', // rate table
    'Baseline Period Avg', // baseline table
    'Per-Building Meter Detail (cont.)', // page header of a table that goes on
    'Monthly Baseline Calculations (cont.)',
    'Estimated savings ($/yr)', // Service Proposal, head of the savings column (five proposal tests pin it)
  ],
  // the Baseline and BAS Savings report (pages and Excel file): heads of the savings tables
  'app/report-engine-woodland.js': ['Eff. $/Therm', 'Page 2 - Baseline Norm', 'Avg Gas Rate ($/Therm)', 'Page 5 - BAS Calc', 'Occ SP', 'Elec Energy $ Saved', 'Heating Energy — Elec (kWh)'],
};
/** True when the text is a frozen text of a report in this file. */
function frozenReportText(file, text) {
  return (FROZEN_REPORT_TEXTS[file] || []).includes(text);
}

/** True when ALLOWED_ABBREVIATIONS allows this word in exactly this text of this file (entries with onlyIn). */
function allowedHere(word, file, text) {
  return ONLY_IN.some((entry) => entry.form.toLowerCase() === word.toLowerCase() && (entry.onlyIn[file] || []).includes(text));
}

module.exports = { ALLOWED_ABBREVIATIONS, WHOLE_WORDS_IN_CAPITALS, SHORTENED_WORDS, SHORTENED_PARTS, FROZEN_REPORT_TEXTS, CODE_GAP, shortenedWordsIn, capitalWordsIn, allowedHere, frozenReportText };
