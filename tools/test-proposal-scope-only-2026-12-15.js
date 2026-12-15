// Scope-only proposal option (section proposalScopeOnly): Full Scope only, no money; source checks.
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'report-engine.js'), 'utf8');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
ok(/key: 'proposalScopeOnly'/.test(src), 'the section box proposalScopeOnly exists');
ok(/data\._a36ScopeOnly = s\.proposalScopeOnly === true/.test(src), 'generateASHRAE36ProposalHTML sets the scope-only flag from the box');
ok(/function _rptA36TierKeys\(d\)[\s\S]{0,120}\['full-scope'\]/.test(src), 'scope-only uses the Full Scope option only');
ok(/scopeOnly \? \['Item', 'Quantity'\]/.test(src), 'the appendix has no money columns in scope-only');
ok(/data\._a36ScopeOnly \? null : _scopeToken\('kind'\)/.test(src), 'no Devices by Kind in scope-only');
ok(!/\['No\.', 'Opportunity type'\]/.test(src), 'Work by Opportunity Type has no No. column');
console.log(fail ? fail + ' FAILED' : 'ALL PASSED');
process.exit(fail ? 1 : 0);
