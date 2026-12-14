// Matt 2026-12-13: the site Audit Report prints the text of the report sent to the client (Final 2026-12-10). Known-value test of the changes that have
// a function: the opportunity type count (items 1, 3, 8), the share by type of equipment (5), the room name spelling (10), the Opportunities Summary
// order (11) and its No. 14 row (12), and the source rules of items 2 and 4 to 9 and 13. Values are the Final's (14 types, 330 units).
const fs = require('fs');
const vm = require('vm');
const src = fs.readFileSync(__dirname + '/../app/report-engine.js', 'utf8');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

// Pull a top-level function (or var) from the source by name.
function take(name) {
  const startFn = src.indexOf('\nfunction ' + name + '(');
  const startVar = src.indexOf('\nvar ' + name + ' =');
  const start = startFn >= 0 ? startFn : startVar;
  if (start < 0) throw new Error('not found: ' + name);
  const end = startFn >= 0 ? src.indexOf('\n}', start) + 2 : src.indexOf('\n', src.indexOf('];', start)) ;
  return src.slice(start, end);
}
const ctx = {};
vm.createContext(ctx);
vm.runInContext(
  [
    'function rptCount(v){var n=Number(v);if(!isFinite(n))return String(v==null?"":v);return Math.round(n).toLocaleString("en-US");}',
    'function _a36DetCountWord(n){return ["zero","one","two","three","four","five","six","seven","eight","nine"][n];}',
    'function rptCountWord(v){var n=Number(v);return n>=1&&n<=9&&n===Math.round(n)?_a36DetCountWord(n):rptCount(v);}',
    'function _a36DetJoin(list){return list.length<3?list.join(" and "):list.slice(0,-1).join(", ")+" and "+list[list.length-1];}',
    'function rptBuildingNameSort(a,b){return String(a).localeCompare(String(b),"en");}',
    'function _a36FindingsCount(n){return rptCount(n)+(n===1?" opportunity":" opportunities");}',
    take('_a36OpportunityTypesCount'),
    take('_a36FindingsOnUnits'),
    take('_a36TierShareSentence'),
    take('A36_NAME_SPELLING_FIXES'),
    take('_a36DisplaySpelling'),
    take('_a36DetSummaryRows'),
    take('_a36DetSummaryIssue'),
  ].join('\n'),
  ctx,
);
const run = (code) => vm.runInContext(code, ctx);

// Items 1, 3, 8: the count is of the types.
ok(run('_a36OpportunityTypesCount(14)') === '14 opportunity types', 'item 1/3: 14 -> "14 opportunity types"');
ok(run('_a36OpportunityTypesCount(1)') === '1 opportunity type', 'item 1: 1 -> "1 opportunity type"');
ok(run('_a36OpportunityTypesCount(4, true)') === '4 Opportunity Types', 'item 8: library total row "4 Opportunity Types"');
ok(run('_a36OpportunityTypesCount(1, true)') === '1 Opportunity Type', 'item 8: singular "1 Opportunity Type"');
ok(run('_a36FindingsOnUnits({ total: 68, types: 14, units: 330 })') === '14 opportunity types on 330 units', 'item 1: "14 opportunity types on 330 units" (no "found 68 times")');
ok(/'Opportunity Types Found'/.test(src) && /rptCount\(info\.types \|\| info\.total\) : '0', 'Opportunity Types Found'/.test(src), 'item 3: the KPI card shows the type count, labelled "Opportunity Types Found"');
ok(/<th style="' \+ TH \+ ';text-align:left">Opportunity Types<\/th>/.test(src), 'item 8: library table heading "Opportunity Types"');
ok(/_a36OpportunityTypesCount\(nF, true\)/.test(src), 'item 8: library total row uses the type count');

// Item 5: the share by type of equipment (values of the Final).
const tiers = [
  { label: 'Plants', of: 9, n: 0 },
  { label: 'Air Handling Units', of: 23, n: 8 },
  { label: 'Zone Terminal Units', of: 284, n: 4 },
  { label: 'Heaters', of: 25, n: 24 },
  { label: 'Exhaust Fans', of: 18, n: 17 },
  { label: 'Lighting Control Units', of: 99, n: 75 },
  { label: 'Domestic Hot Water Systems', of: 6, n: 6 },
];
ctx.tiers = tiers;
ok(
  run('_a36TierShareSentence(tiers)') ===
    ' The share differs by type of equipment: nine of the nine heating and cooling plants (100%), 15 of the 23 air handling units (65%), 280 of the 284 zone terminal units (99%), one of the 25 heaters (4%), one of the 18 exhaust fans (6%), 24 of the 99 lighting control units (24%) have an opportunity, none of the six domestic hot water systems have an opportunity.',
  'item 5: the Final sentence, zero-count type last with "none of the six ... have an opportunity", no "(0%)", no "at least one"',
);
ctx.tiersAll = tiers.slice(0, 3);
ok(run('_a36TierShareSentence(tiersAll)') === ' The share differs by type of equipment: nine of the nine heating and cooling plants (100%), 15 of the 23 air handling units (65%) and 280 of the 284 zone terminal units (99%) have an opportunity.', 'item 5: no zero-count type -> one clause');

// Item 10: the display spelling.
ok(run('_a36DisplaySpelling("Corrdior 104A")') === 'Corridor 104A', 'item 10: "Corrdior 104A" prints "Corridor 104A"');
ok(run('_a36DisplaySpelling("Corridor 133")') === 'Corridor 133', 'item 10: a correct name is unchanged');
ok(/_a36DisplaySpelling\(String\(u\.name/.test(src) && /var n = _a36DisplaySpelling\(name\)/.test(src), 'item 10: the room names of the ventilation sentence and the unit names use the map');

// Items 11 and 12: the Opportunities Summary order and the No. 14 row.
ctx.rows = [
  { n: 2, lib: 'Cedar Roe Library', issueShort: 'a' },
  { n: 1, lib: 'Gardner Library', issueShort: 'b' },
  { n: 1, lib: 'Blue Valley Library', issueShort: 'c' },
  { n: 2, lib: 'Cedar Roe Library', issueShort: 'd' },
  { n: 14, lib: 'Monticello Library', issueShort: 'No occupancy control on interior lighting', effect: 'Lighting occupancy control' },
  { n: 2, lib: 'Blue Valley Library', issueShort: 'e' },
];
const sorted = run('_a36DetSummaryRows(rows)');
ok(sorted.map((r) => r.n + r.lib.slice(0, 2) + r.issueShort.slice(0, 1)).join(',') === '1Blc,1Gab,2Ble,2Cea,2Ced,14MoN', 'item 11: by No., then library A-Z, equal rows keep their order: ' + sorted.map((r) => r.n + r.lib.slice(0, 2) + r.issueShort.slice(0, 1)).join(','));
ok(ctx.rows[0].issueShort === 'a', 'item 11: the findings model list is not reordered');
ok(run('_a36DetSummaryIssue(rows[4])') === 'No occupancy control on interior lighting' && ctx.rows[4].effect === 'Lighting occupancy control', 'item 12: the No. 14 row prints the interior lighting text and type');

// Source rules.
ok(!/_a36RecommendedCoverText|proposalMention|The Service Proposal that follows this audit/.test(src), 'item 2: the Service Proposal sentence and its option are gone from the Audit Report');
ok(/that some or all units of one equipment type do not have\.',/.test(src) && !/The zone setpoints of one ' \+ _nounOne/.test(src), 'item 4: the definition ends "of one equipment type do not have." with no per-library sentence');
ok(/standard recommended zone setpoints are/.test(src), 'item 6: "standard recommended zone setpoints"');
ok(/show what the controls save and to find excessive energy usage\. '/.test(src), 'item 7: power meter sentence ends "and to find excessive energy usage."');
ok(!/_a36ApplyCo2Subscript/.test(src), 'item 9: no CO2 subscript pass: the Audit Report and the Service Proposal print "CO2"');
ok(!/_a36SeqCountedUnitsNote/.test(src), 'item 13: the "units counted" sentence is gone from the Control Sequences row');

console.log(fails ? 'FAILURES: ' + fails : 'ALL PASS');
process.exit(fails ? 1 : 0);
