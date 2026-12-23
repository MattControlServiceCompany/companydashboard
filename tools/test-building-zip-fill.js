// tools/test-building-zip-fill.js - an empty building ZIP is filled from the address text (one function, every save path).
// Run: node tools/test-building-zip-fill.js
// SYNTHETIC data only. Loads the REAL zipFromAddressText, fillEmptyZipFromAddress, addUDBldg and saveBuilding.
const vm = require('vm');
const { fnSource } = require('./bill-flags-sandbox.js');
let passed = 0,
  failed = 0;
function assert(c, m) {
  if (c) passed++;
  else {
    failed++;
    console.log('  FAIL: ' + m);
  }
}
const ctx = vm.createContext({ console });
vm.runInContext(
  ['_resolveCustomerId', 'getUDProj', 'getUDBldgs', 'getUDBldg', 'zipFromAddressText', 'fillEmptyZipFromAddress', 'addUDBldg'].map((n) => fnSource('app/utility-data.js', n)).join('\n') +
    '\n' + fnSource('app/csv-import.js', 'saveBuilding') + '\n' + fnSource('app/csv-import.js', '_bmReadAliasesFromDOM') +
    '\n' + fnSource('app/csv-import.js', '_buildingModalFieldValues'),
  ctx,
);
ctx.__fields = {};
vm.runInContext(
  `var utilityData = {}; var projects = [{ id: 'p1', customerId: 'c1' }]; var udSelProjId = 'p1';
   var sget = function (k, d) { return k === 'en_projects' ? projects : d; }; var sset = function () {};
   var toastText = ''; var showToast = function (t) { toastText = t; }; var saveUtilityData = function () {}; var renderUDProjList = function () {}; var renderUDDetail = function () {};
   var renderProjTable = function () {}; var renderSidebarFolders = function () {}; var refreshOpenProjDetail = function () {}; var closeBldgModal = function () {};
   var weatherAsked = 0; var wddRefreshProjectWeather = function () { weatherAsked++; };
   var _buildingModalInitial = {};
   var document = { getElementById: function (id) { return id === 'bm-alias-tags' ? null : { value: __fields[id] == null ? '' : __fields[id] }; } };`,
  ctx,
);
const zip = (t) => ctx.zipFromAddressText(t);
assert(zip('1 Test St, Synthville, KS 66001') === '66001', 'ZIP at the end');
assert(zip('1 Test St Synthville KS 66001-1234') === '66001', 'ZIP plus 4: the 5 digits');
assert(zip('  1 Test St, KS 66001  ') === '66001', 'spaces around');
assert(zip('1 Test St, Synthville, KS') === '', 'no ZIP');
assert(zip('66001') === '' && zip('12345 Test St') === '', 'a bare number or a street number is not a ZIP');
assert(zip('PO Box 1234566001') === '', 'a longer run of digits is not a ZIP');
assert(zip(null) === '' && zip(undefined) === '', 'no text');
const fill = (b) => [ctx.fillEmptyZipFromAddress(b), b.zip];
assert(JSON.stringify(fill({ addr: '1 Test St, KS 66001', zip: '' })) === '[true,"66001"]', 'empty ZIP is filled');
assert(JSON.stringify(fill({ addr: '1 Test St, KS 66001' })) === '[true,"66001"]', 'missing ZIP field is filled');
assert(JSON.stringify(fill({ addr: '1 Test St, KS 66001', zip: '66999' })) === '[false,"66999"]', 'a ZIP that is there is never written over');
assert(JSON.stringify(fill({ addr: '1 Test St, KS', zip: '' })) === '[false,""]', 'no ZIP in the text: stays empty');

// create path
const made = ctx.addUDBldg('c1', { id: 'b1', name: 'One', addr: '2 Test St, Synthville, KS 66002', zip: '', meters: [] });
assert(made.zip === '66002', 'addUDBldg fills the ZIP of a new building');
assert(ctx.addUDBldg('c1', { id: 'b2', name: 'Two', addr: '3 Test St, KS 66003', zip: '66777', meters: [] }).zip === '66777', 'addUDBldg keeps a typed ZIP');

// edit path: the address is saved with a ZIP at its end and the ZIP field is empty
const bld = ctx.getUDProj('c1').buildings.find((b) => b.id === 'b1');
bld.zip = '';
bld.addr = '2 Test St';
const open = (b) => {
  ctx.__fields = { 'bm-edit-id': b.id, 'bm-name': b.name, 'bm-addr': b.addr, 'bm-city': '', 'bm-state': '', 'bm-type': '', 'bm-sqft': '', 'bm-zip': b.zip || '' };
  vm.runInContext('_buildingModalInitial = _buildingModalFieldValues(); weatherAsked = 0;', ctx);
};
open(bld);
ctx.__fields['bm-addr'] = '2 Test St, Synthville, KS 66004';
vm.runInContext('saveBuilding()', ctx);
assert(bld.zip === '66004' && bld.addr.endsWith('66004'), 'saving an address with a ZIP fills the empty ZIP field: ' + bld.zip);
assert(vm.runInContext('weatherAsked', ctx) === 1, 'the weather of the new ZIP is asked for');
assert(/ZIP filled from the address/.test(vm.runInContext('toastText', ctx)), 'the message says that the ZIP was filled');
open(bld);
ctx.__fields['bm-addr'] = '9 Other St, Synthville, KS 66005';
vm.runInContext('saveBuilding()', ctx);
assert(bld.zip === '66004', 'a ZIP that is there is not written over by a new address: ' + bld.zip);
assert(!/ZIP/.test(vm.runInContext('toastText', ctx)), 'no ZIP message when nothing was filled');

console.log('test-building-zip-fill: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
