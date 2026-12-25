'use strict';
// CSV import and export of the EMS Leads tab (app/ems-leads-csv.js, lib/csv-parser.js).   Run: node tools/test-ems-leads-csv.js   SYNTHETIC data only.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(read('lib/csv-parser.js') + '\n' + read('app/ems-leads-csv.js') + '\nthis.Csv = EmsLeadsCsv;', sandbox);
const Csv = sandbox.Csv;
const plain = (value) => JSON.parse(JSON.stringify(value));

// The fields as the page holds them (read from the page, so a new field is in the test at once).
const page = read('energy-department.html');
const list = page.slice(page.indexOf('const EMS_BUILTIN_FIELDS = ['), page.indexOf('function emsLoadFields'));
const FIELDS = [...list.matchAll(/\{ key: '(\w+)', label: '([^']+)'/g)].map((m) => ({ key: m[1], label: m[2] })).concat({ key: 'district_name', label: 'District' }, { key: '', label: '— Skip —' });
let nextId = 0;
const tools = {
  newLead: () => ({ id: 'n' + ++nextId, tags: [], activity: [], buildings: [], createdAt: '2026-01-05T00:00:00Z' }),
  newBuildingId: () => 'nb' + ++nextId,
  now: () => '2026-01-05T00:00:00Z',
  stateShown: (b) => b.state || '',
  readLead: (row) => row,
  labelOf: (key) => key.toUpperCase(),
  dateText: (v) => v,
  dateFields: ['nextActionDate'],
};
const importText = (text, leads, mode) => {
  const file = Csv.read(text, FIELDS);
  const { records, withoutCompany } = Csv.records(file.rows, file.columnFields);
  return { file, withoutCompany, counts: plain(Csv.addToLeads(leads, records, mode || 'merge', tools)) };
};
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('PASS ' + name); };

check('the page fields are read', () => assert.ok(FIELDS.length > 25 && FIELDS.some((f) => f.key === 'buildingName')));

check('a cell with a line break stays one cell of one lead', () => {
  const leads = [];
  const r = importText('Company,City,Notes\r\nAlpha Test Co,Elmwood,"Line one\nLine two"\r\nBeta Test Co,Oakdale,\r\n', leads);
  assert.deepStrictEqual(plain(leads.map((l) => [l.company, l.buildings[0].city, l.notes])), [['Alpha Test Co', 'Elmwood', 'Line one\nLine two'], ['Beta Test Co', 'Oakdale', undefined]].map((x) => plain(x)));
  assert.deepStrictEqual(r.counts, { added: 2, buildings: 0, skipped: 0 });
});

check('each header goes to its own field; the whole header must match', () => {
  const headers = ['Customer', 'Contact Name', 'Customer Type', 'First Name', 'Status', 'Street Address', 'Estimated Annual Value', 'Industry', 'Last Contact Date', 'St', 'District', 'constructor', 'SA #'];
  const file = Csv.read(headers.join(',') + '\nx', FIELDS);
  assert.deepStrictEqual(plain(file.columnFields), ['company', 'contactName', 'clientType', '', 'stage', 'address', 'annualValue', '', 'lastContact', 'state', 'district_name', '', 'saNum']);
});

check('a row with no company name is counted', () => {
  const leads = [];
  const r = importText('Company,City\nAlpha Test Co,Elmwood\n,Nowhere\n , \n', leads);
  assert.strictEqual(r.withoutCompany, 1);
  assert.strictEqual(leads.length, 1);
});

check('merge: a known company gets the new building, blank fields are filled, a value that it has stays, the same place is not added again', () => {
  const leads = [{ id: 'a', company: 'Alpha Test Co', stage: 'Won', contactName: 'Old Name', saNum: '', buildings: [{ id: 'b', name: 'Main', address: '1 Test St', city: 'Elmwood', state: 'KS' }] }];
  const text = 'Company,Address,City,State,Contact Name,Service Agreement Number,Stage\nalpha test co,1 test st,Elmwood,KS,New Name,77,Lost\nAlpha Test Co,2 Test St,Elmwood,KS,,,\n';
  assert.deepStrictEqual(importText(text, leads).counts, { added: 0, buildings: 1, skipped: 1 });
  assert.deepStrictEqual([leads.length, leads[0].stage, leads[0].contactName, leads[0].saNum, leads[0].buildings.map((b) => b.address).join('; ')], [1, 'Won', 'Old Name', '77', '1 Test St; 2 Test St']);
  assert.deepStrictEqual(importText(text, leads).counts, { added: 0, buildings: 0, skipped: 2 }, 'the same file again adds nothing');
});

check('a file with company names only: one building for each row, and the same file again adds nothing', () => {
  const leads = [];
  const text = 'Customer\nAlpha Test Co\nBeta Test Co\nAlpha Test Co\n';
  assert.deepStrictEqual(importText(text, leads).counts, { added: 2, buildings: 0, skipped: 0 });
  assert.deepStrictEqual(plain(leads.map((l) => l.buildings.map((b) => b.name))), [['Location 1', 'Location 2'], ['']]);
  assert.deepStrictEqual(importText(text, leads).counts, { added: 0, buildings: 0, skipped: 3 });
});

check('skip leaves a known company out; separate makes one lead for each row; each new lead has a stage and a priority', () => {
  const known = () => [{ id: 'a', company: 'Alpha Test Co', buildings: [] }];
  const text = 'Company,City\nAlpha Test Co,Elmwood\nBeta Test Co,Oakdale\nBeta Test Co,Pinecrest\n';
  const skip = known();
  assert.deepStrictEqual(importText(text, skip, 'skip').counts, { added: 1, buildings: 0, skipped: 2 });
  const separate = known();
  assert.deepStrictEqual(importText(text, separate, 'separate').counts, { added: 3, buildings: 0, skipped: 0 });
  assert.deepStrictEqual(plain(separate.map((l) => [l.stage, l.priority, l.buildings.length])).slice(1), [['Prospect', 'Medium', 1], ['Prospect', 'Medium', 1], ['Prospect', 'Medium', 1]]);
});

const LEADS = [
  {
    id: 'x1', company: 'Alpha, "Test" Co', stage: 'Won', priority: 'High', clientType: 'School', saNum: 'T-1', webctrlVersion: '8.5', renewalDate: '2027-01-01', contactTitle: 'Manager', contactPhone: '555-0100', notes: 'Line one\nLine two',
    tags: ['solar', 'roof'], district_name: 'North', _origIdx: 4, createdAt: '2026-01-05T00:00:00Z', updatedAt: 'x', activity: [{ time: '1/5/2026', text: 'Call' }, { time: '1/6/2026', text: 'Visit' }],
    buildings: [
      { id: 'b1', name: 'Main', address: '1 Test St', city: 'Elmwood', state: 'KS', zip: '00001', sqft: '12000', buildingType: 'Office', notes: 'Old roof' },
      { id: 'b2', name: 'Shop', address: '1 Test St', city: 'Elmwood', state: 'KS', zip: '00001', sqft: '900', buildingType: 'Retail', notes: '' },
    ],
  },
  { id: 'x2', company: 'Beta Test Co', stage: 'Prospect', priority: 'Low', tags: [], activity: [], oldKey: 'kept', createdAt: '2026-01-05T00:00:00Z', buildings: [{ id: 'b3', name: '', address: '', city: 'Oakdale', state: 'MO', zip: '', sqft: '', buildingType: '', notes: '' }] },
];

check('export: one row for each building, each stored field in a column', () => {
  const table = sandbox.csvParseText(Csv.exportText(LEADS, FIELDS, tools));
  const at = (row, label) => table[row][table[0].indexOf(label)];
  assert.strictEqual(table.length, 4);
  assert.deepStrictEqual([1, 2, 3].map((row) => at(row, 'Building Name') + '/' + at(row, 'City') + '/' + at(row, 'Building Sq Ft')), ['Main/Elmwood/12000', 'Shop/Elmwood/900', '/Oakdale/']);
  assert.deepStrictEqual([at(1, 'Company Name'), at(1, 'Tags'), at(1, 'District'), at(1, 'Activity'), at(1, 'Created'), at(3, 'OLDKEY')], ['Alpha, "Test" Co', 'solar, roof', 'North', '1/5/2026: Call\n1/6/2026: Visit', '2026-01-05', 'kept']);
  assert.ok(!table[0].some((label) => /origidx/i.test(label)));
});

check('export: a place that is stored on the lead itself is not lost', () => {
  const rows = (lead) => sandbox.csvParseText(Csv.exportText([{ company: 'C', ...lead }], FIELDS, tools)).slice(1).map((row) => row[1]);
  assert.deepStrictEqual(plain(rows({ address: '3 Test St' })), ['3 Test St']);
  assert.deepStrictEqual(plain(rows({ address: '3 Test St', buildings: [{ address: '3 Test St' }] })), ['3 Test St']);
  assert.deepStrictEqual(plain(rows({ address: '3 Test St', buildings: [{ address: '4 Test St' }] })), ['3 Test St', '4 Test St']);
});

check('export then import gives the same leads and buildings', () => {
  const leads = [];
  importText(Csv.exportText(LEADS, FIELDS, tools), leads);
  const bare = (list2) => plain(list2).map((lead) => {
    const { id, _origIdx, activity, createdAt, updatedAt, oldKey, buildings, ...rest } = lead;
    return { ...rest, buildings: buildings.map(({ id: buildingId, ...b }) => b) };
  });
  assert.deepStrictEqual(bare(leads), bare(LEADS));
});

console.log('EMS Leads CSV: ' + passed + ' passed');
