// tools/seed-customer-shape.js - TEST HELPER (2026-12-02). The product no longer migrates old data: the legacy per-project blob
// en_utility_<projId> and the self-heal that copied it to en_utility_<customerId> were removed from app/utility-data.js (audit item
// N-S1). Test fixtures that still hold the old shape (a project with no customerId/scope, a blob under en_utility_<projId>) call
// chSeedCustomerShape() once, in the sandbox, before they load the customer blobs. It uses sget/sset of the sandbox. It is not product code.
// Usage in a sandbox:  vm.runInContext(require('./seed-customer-shape.js').SRC + '\nchSeedCustomerShape();', ctx)
const SRC = `
function chSeedCustomerShape() {
  var projects = sget('en_projects', []) || [];
  var customers = sget('en_customers', []) || [];
  var byId = {};
  customers.forEach(function (c) { byId[c.id] = c; });
  projects.forEach(function (P) {
    if (P.customerId && P.scope && Array.isArray(P.scope.buildingIds)) return;
    var customerId = P.customerId || 'cust_' + P.id;
    if (!byId[customerId]) {
      var c = { id: customerId, name: P.client || P.name || 'Customer' };
      customers.push(c);
      byId[customerId] = c;
    }
    var oldBlob = sget('en_utility_' + P.id, null);
    var custBlob = sget('en_utility_' + customerId, null);
    var src = oldBlob || custBlob;
    var buildingIds = [];
    var meterExcludeIds = [];
    if (src && Array.isArray(src.buildings)) {
      buildingIds = src.buildings.map(function (b) { return b.id; });
      src.buildings.forEach(function (b) {
        (b.meters || []).forEach(function (m) { if (m.baselineInclude === false) meterExcludeIds.push(m.id); });
      });
    }
    if (oldBlob && !custBlob) {
      var copy = JSON.parse(JSON.stringify(oldBlob));
      (copy.buildings || []).forEach(function (b) { (b.meters || []).forEach(function (m) { delete m.baselineInclude; }); });
      sset('en_utility_' + customerId, copy);
    }
    P.customerId = customerId;
    P.scope = P.scope || {};
    if (!Array.isArray(P.scope.buildingIds)) P.scope.buildingIds = buildingIds;
    if (!Array.isArray(P.scope.meterExcludeIds)) P.scope.meterExcludeIds = meterExcludeIds;
    if (src) {
      if (P.energyPlan === undefined && src.energyPlan !== undefined) P.energyPlan = src.energyPlan;
      if (P.normBasis === undefined && src.normBasis !== undefined) P.normBasis = src.normBasis;
      if (P.inclMonths === undefined && src.inclMonths !== undefined) P.inclMonths = src.inclMonths;
    }
    if (!P.client) P.client = byId[customerId].name;
  });
  sset('en_customers', customers);
  sset('en_projects', projects);
}
`;

// seedBackupFile(srcPath, destPath): for a browser test that restores an OLD-shape backup file through the Restore button.
// Reads the backup (a flat object of storage key -> value), runs chSeedCustomerShape over it in a vm (sget/sset read and write that
// object) and writes the result to destPath. The source file is not changed.
function seedBackupFile(srcPath, destPath) {
  const fs = require('fs');
  const vm = require('vm');
  const data = JSON.parse(fs.readFileSync(srcPath, 'utf8'));
  const ctx = vm.createContext({
    sget: (k, d) => (k in data && data[k] !== null && data[k] !== undefined ? data[k] : d),
    sset: (k, v) => {
      data[k] = v;
    },
  });
  vm.runInContext(SRC + ' chSeedCustomerShape();', ctx, { filename: 'seed-customer-shape.js' });
  fs.writeFileSync(destPath, JSON.stringify(data));
  return destPath;
}
module.exports = { SRC, seedBackupFile };
