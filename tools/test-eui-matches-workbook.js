// The site benchmark table CBECS_EUI (app/calculators.js) must equal the calcs-folder workbook "EUI Benchmarking Data.xlsx".
// Expected values are the workbook's stored cell values, copied as literals and labeled sheet!cell.
//   CBECS Data!D4:D72         -> national median site EUI per building type (kBtu/ft2)
//   CSC Facility Data!I4:I7   -> school rows measured by CSC (High School I4, Middle School I5, Elementary I6 and I7)
// Rows with no workbook value (blank cell, or no workbook row) are asserted as unchanged and listed as OPEN, never as matched.
// Percentiles (CBECS_PERCENTILES) and ENERGY STAR (ESTAR_EUI) are not in the workbook; they are not tested here.
const fs = require('fs'), vm = require('vm'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app/calculators.js'), 'utf8');
const a = src.indexOf('const CBECS_EUI = {');
const ctx = vm.createContext({});
vm.runInContext(src.slice(a, src.indexOf('// CBECS percentile ranges')).replace(/const /g, 'var '), ctx);
const pctEnd = src.indexOf('// EnergyStar target EUI');
vm.runInContext(src.slice(src.indexOf('const CBECS_PERCENTILES'), pctEnd).replace(/const /g, 'var '), ctx);
const table = ctx.CBECS_EUI;

// [site key, expected value, workbook sheet!cell]
const MATCH = [
  ['K-12 School', 48.5, 'CBECS Data!D8'], ['College / University', 84.3, 'CBECS Data!D7'],
  ['Office Building', 52.9, 'CBECS Data!D44'], ['Retail', 51.4, 'CBECS Data!D55'],
  ['Municipal / Government', 56.1, 'CBECS Data!D47'], ['Other', 52.4, 'CBECS Data!D11'],
  ['Middle School', 52.6, 'CSC Facility Data!I5'], ['Elementary School', 42.19, 'CSC Facility Data!I6'], ['High School', 44.04, 'CSC Facility Data!I4'],
  ['Bank Branch', 88.3, 'CBECS Data!D4'], ['Financial Office', 52.9, 'CBECS Data!D5'], ['Adult Education', 52.4, 'CBECS Data!D6'],
  ['Pre-School/Daycare', 64.8, 'CBECS Data!D9'], ['Vocational School', 52.4, 'CBECS Data!D10'], ['Other - Education', 52.4, 'CBECS Data!D11'],
  ['Convention Center', 56.1, 'CBECS Data!D15'], ['Movie Theater', 56.2, 'CBECS Data!D16'], ['Museum', 56.2, 'CBECS Data!D17'],
  ['Performing Arts', 56.2, 'CBECS Data!D18'], ['Bowling Alley', 50.8, 'CBECS Data!D19'], ['Fitness Center/Gym', 50.8, 'CBECS Data!D20'],
  ['Ice Rink', 50.8, 'CBECS Data!D21'], ['Roller Rink', 50.8, 'CBECS Data!D22'], ['Swimming Pool', 50.8, 'CBECS Data!D23'],
  ['Social/Meeting Hall', 56.1, 'CBECS Data!D27'], ['Stadium', 56.2, 'CBECS Data!D28'], ['Aquarium', 56.2, 'CBECS Data!D29'],
  ['Casino', 56.2, 'CBECS Data!D30'], ['Zoo', 56.2, 'CBECS Data!D31'], ['Bar/Pub/Nightclub', 130.7, 'CBECS Data!D32'],
  ['Ambulatory Surgical Center', 62, 'CBECS Data!D33'], ['Hospital (General Medical & Surgical)', 234.3, 'CBECS Data!D34'],
  ['Hospital (Other/Specialty)', 206.7, 'CBECS Data!D35'], ['Medical Office', 97.7, 'CBECS Data!D36'],
  ['Outpatient Rehab/Physical Therapy', 62, 'CBECS Data!D37'], ['Residential Care Facility', 99, 'CBECS Data!D38'],
  ['Senior Living Community', 99, 'CBECS Data!D39'], ['Urgent Care/Clinic/Outpatient', 64.5, 'CBECS Data!D40'],
  ['Hotel', 63, 'CBECS Data!D41'], ['Multifamily Housing', 59.6, 'CBECS Data!D42'], ['Prison/Incarceration', 69.9, 'CBECS Data!D43'],
  ['Veterinary Office', 64.5, 'CBECS Data!D45'], ['Courthouse', 101.2, 'CBECS Data!D46'],
  ['City/Town Hall', 56.1, 'CBECS Data!D47'], ['Fire Station', 63.5, 'CBECS Data!D48'], ['Police Station', 63.5, 'CBECS Data!D49'],
  ['Library', 71.6, 'CBECS Data!D50'], ['Worship Facility', 30.5, 'CBECS Data!D51'], ['Convenience Store', 350.9, 'CBECS Data!D52'],
  ['Enclosed Mall', 65.7, 'CBECS Data!D53'], ['Strip Mall', 103.5, 'CBECS Data!D54'], ['Retail Store', 51.4, 'CBECS Data!D55'],
  ['Supermarket/Grocery Store', 196, 'CBECS Data!D56'], ['Vehicle Dealership', 71.9, 'CBECS Data!D57'],
  ['Wholesale Club/Supermarket', 51.4, 'CBECS Data!D58'], ['Laboratory', 115.3, 'CBECS Data!D59'],
  ['Other - Technology/Science', 40.1, 'CBECS Data!D60'], ['Personal Services', 47.9, 'CBECS Data!D61'],
  ['Repair Services', 47.9, 'CBECS Data!D62'], ['Other - Services', 47.9, 'CBECS Data!D63'], ['Energy/Power Station', 40.1, 'CBECS Data!D65'],
  ['Other - Utility', 40.1, 'CBECS Data!D68'], ['Self-Storage Facility', 20.2, 'CBECS Data!D69'],
  ['Warehouse Distribution Center', 22.7, 'CBECS Data!D70'], ['Non-Refrigerated Warehouse', 22.7, 'CBECS Data!D71'],
  ['Refrigeration Warehouse', 84.1, 'CBECS Data!D72'],
];
// OPEN rows: the workbook gives no single value for the site row. Asserted unchanged only.
const OPEN = [
  ['Hospital / Healthcare', 148.1, 'no workbook row; CBECS Data!D34 234.3, D35 206.7, D36 97.7'],
  ['Warehouse / Industrial', 26.5, 'no workbook row; CBECS Data!D69 20.2, D70/D71 22.7, D72 84.1'],
  ['Data Center', 350, 'CBECS Data!D64 blank'],
];
// Workbook cells that are blank are not in the table under a workbook name.
const BLANK_NAMES = ['Outdoor Swimming Pool', 'Indoor Swimming Pool', 'Drinking Water Treatment Plant', 'Wastewater Treatment Plant'];

let pass = 0, fail = 0;
function check(name, ok, detail) { if (ok) pass++; else { fail++; console.log('FAIL ' + name + ' ' + (detail || '')); } }
MATCH.forEach(([k, v, cell]) => check(k + ' = ' + cell, table[k] === v, 'got ' + table[k] + ' expected ' + v));
OPEN.forEach(([k, v, why]) => { check(k + ' unchanged', table[k] === v, 'got ' + table[k]); console.log('OPEN ' + k + ' = ' + table[k] + ' (' + why + ')'); });
BLANK_NAMES.forEach((k) => check(k + ' has no value (workbook cell blank)', table[k] === undefined));
const listed = new Set(MATCH.map((r) => r[0]).concat(OPEN.map((r) => r[0])));
Object.keys(table).forEach((k) => check('table key "' + k + '" is covered by this test', listed.has(k)));
// cbecsTypeKey: every suggestion of the building form (energy-department.html #bm-type-options) maps to a table key.
const html = fs.readFileSync(path.join(__dirname, '..', 'energy-department.html'), 'utf8');
const list = html.slice(html.indexOf('id="bm-type-options"'), html.indexOf('</datalist>', html.indexOf('id="bm-type-options"')));
const suggestions = [...list.matchAll(/value="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
const EXPECT = { Elementary: 'Elementary School', 'Middle School': 'Middle School', 'High School': 'High School', Gymnasium: 'Other', 'Field House': 'Other',
  Maintenance: 'Other', Administration: 'Office Building', Office: 'Office Building', Apartment: 'Multifamily Housing', Other: 'Other' };
Object.keys(EXPECT).forEach((k) => { check('suggestion "' + k + '" listed', suggestions.includes(k)); check('cbecsTypeKey("' + k + '")', ctx.cbecsTypeKey(k) === EXPECT[k], ctx.cbecsTypeKey(k)); });
MATCH.map((r) => r[0]).slice(MATCH.findIndex((r) => r[0] === 'Bank Branch')).forEach((k) => check('workbook type "' + k + '" is a suggestion', suggestions.includes(k)));
suggestions.forEach((k) => check('suggestion "' + k + '" maps to a table key', table[ctx.cbecsTypeKey(k)] > 0));
check('case-insensitive', ctx.cbecsTypeKey('k-12 school') === 'K-12 School' && ctx.cbecsTypeKey(' HOSPITAL (OTHER/SPECIALTY) ') === 'Hospital (Other/Specialty)');
check('unknown, empty and null map to Other', ctx.cbecsTypeKey('Xyz') === 'Other' && ctx.cbecsTypeKey('') === 'Other' && ctx.cbecsTypeKey(null) === 'Other');
// A type without a percentile row gets no percentile label: both consumers read CBECS_PERCENTILES[cbecsTypeKey(type)] with no Other fallback.
check('Hospital (General Medical & Surgical) has no percentile row', ctx.CBECS_PERCENTILES['Hospital (General Medical & Surgical)'] === undefined);
const gfx = fs.readFileSync(path.join(__dirname, '..', 'app/graphics-setpoints.js'), 'utf8');
const rep = fs.readFileSync(path.join(__dirname, '..', 'app/report-engine.js'), 'utf8');
check('graphics-setpoints percentile has no Other fallback', /CBECS_PERCENTILES\[typeKey\] \|\| null/.test(gfx) && !/CBECS_PERCENTILES\['Other'\]/.test(gfx));
check('report-engine percentile has no Other fallback', /CBECS_PERCENTILES\[cbecsTypeKey\(bType\)\] \|\| null/.test(rep) && !/CBECS_PERCENTILES\['Other'\]/.test(rep));
check('no consumer reads the tables by raw type', !/(CBECS_EUI|CBECS_PERCENTILES|ESTAR_EUI)\[(bType|p\.type|type)\]/.test(gfx + rep + src));
console.log('test-eui-matches-workbook: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
