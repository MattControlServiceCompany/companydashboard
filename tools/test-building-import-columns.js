'use strict';
// The import window of the building list names its columns (energy-department.html, "Expected columns"). The importer must know each of those names:
// a name that it does not know loses the column with no message (2026-12-25: the window said "Building Square Feet", the importer knew only "Building SQFT").
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'energy-department.html'), 'utf8');
const source = fs.readFileSync(path.join(root, 'app/csv-import.js'), 'utf8');

const shown = /Expected columns \(Excel or CSV\):\s*<\/div>\s*<div[^>]*>\s*([^<]+?)\s*<\/div>/.exec(page);
assert.ok(shown, 'the import window names the expected columns');
const columnNames = shown[1].split(',').map((name) => name.trim());

const start = source.indexOf('const _BLDG_IMPORT_HEADERS = {');
const end = source.indexOf('// Cell to text.', start);
assert.ok(start > 0 && end > start, 'the header list of the importer is found');
const context = {};
vm.runInNewContext(source.slice(start, end) + '\nthis.columnsOf = _bldgImportColumns;', context);

const expectedOrder = ['name', 'sqft', 'addr', 'commodity', 'provider', 'account', 'meter', 'billFile'];
const columns = context.columnsOf(columnNames);
assert.strictEqual(columnNames.length, expectedOrder.length, 'the window names ' + expectedOrder.length + ' columns: ' + columnNames.join(' | '));
expectedOrder.forEach((field, index) => {
  assert.strictEqual(columns[field], index, 'the importer reads the column "' + columnNames[index] + '" as ' + field);
});
// A file made with the older column name still works.
assert.strictEqual(context.columnsOf(['Building Name', 'Building SQFT', 'Address', 'Commodity']).sqft, 1, 'the older name "Building SQFT" still works');
console.log('PASS: the importer knows each of the ' + columnNames.length + ' column names that the import window shows');
