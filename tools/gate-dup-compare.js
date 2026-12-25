/**
 * gate-dup-compare.js
 * 1. A blank new value is not a difference (_buildDiffFields); only blanks differing -> 0 fields differ.
 * 2. Overwrite, Merge and Apply Selected (_applyDupUpdate), and the write of a read bill on a meter (_storeReadBill),
 *    never replace a saved value with a blank.
 * 3. The duplicate row text (_dupDiffSummaryText) names the differing fields with both values; 2 named + "+N more".
 * 4. A gas bill compares and labels usage as Therms, not kWh Consumed.
 * Synthetic data only. Usage: node tools/gate-dup-compare.js
 */
const { makeSandbox } = require('./lib/bill-save-sandbox.js');
const vm = require('vm');
const problems = [];
const check = (ok, msg) => {
  if (!ok) problems.push(msg);
};

const ctx = makeSandbox();
const run = (code) => vm.runInContext(code, ctx);
const diffs = (ext, ex) => {
  ctx._e = ext;
  ctx._x = ex;
  return run('_buildDiffFields(_e, _x)');
};

// 1. blank new value is not a difference
const savedElec = {
  start: '2026-07-15',
  end: '2026-08-15',
  accountNumber: 'SAMPLE-ACCT',
  commodity: 'Electric',
  kwh: 68139,
  totalCost: '100.00',
};
const newBlank = {
  Commodity: 'Electric',
  BillingPeriodStart: '07/15/2026',
  BillingPeriodEnd: '08/15/2026',
  AccountNumber: 'SAMPLE-ACCT',
  kWhConsumed: '',
  TotalCurrentCharges: '$100.00',
};
check(diffs(newBlank, savedElec).length === 0, '1: a blank new value counted as a difference: ' + JSON.stringify(diffs(newBlank, savedElec)));
const newOther = Object.assign({}, newBlank, { kWhConsumed: '70200' });
check(diffs(newOther, savedElec).length === 1, '1: a real difference was not counted');

// 4. gas bill: therms compared and labelled Therms; an empty kWh is not a row
const gasSaved = { start: '2026-07-15', end: '2026-08-15', accountNumber: 'SAMPLE-ACCT', commodity: 'Gas', kwh: 68.139 };
const gasNew = {
  Commodity: 'Gas',
  BillingPeriodStart: '07/15/2026',
  BillingPeriodEnd: '08/15/2026',
  AccountNumber: 'SAMPLE-ACCT',
  NaturalGasTherms: '70.2',
};
const gd = diffs(gasNew, gasSaved);
check(
  gd.length === 1 && gd[0].key === 'NaturalGasTherms',
  '4: gas usage difference not keyed on therms: ' + JSON.stringify(gd),
);
check(run('BILL_LABEL_OF_READ_NAME.NaturalGasTherms') === 'Therms', '4: gas label is not Therms');
check(!JSON.stringify(gd).includes('kWhConsumed'), '4: gas bill shows a kWh row');
check(diffs(Object.assign({}, gasNew, { NaturalGasTherms: '68.139' }), gasSaved).length === 0, '4: equal therms counted');
check(diffs(Object.assign({}, gasNew, { NaturalGasTherms: '' }), gasSaved).length === 0, '4: blank therms counted');

// 3. duplicate row text
ctx._d1 = [{ key: 'NaturalGasTherms', existVal: '68.139', newVal: '70.2' }];
check(
  run('_dupDiffSummaryText(_d1)') === 'Therms saved 68.139, new 70.2',
  '3: one-field text: ' + run('_dupDiffSummaryText(_d1)'),
);
ctx._d3 = [
  { key: 'NaturalGasTherms', existVal: '1', newVal: '2' },
  { key: 'TotalCurrentCharges', existVal: '3', newVal: '4' },
  { key: 'AccountNumber', existVal: '5', newVal: '6' },
  { key: 'MeterNumber', existVal: '7', newVal: '8' },
];
const t3 = run('_dupDiffSummaryText(_d3)');
check(
  /Therms/.test(t3) && /Total Current Charges/.test(t3) && !/Account Number/.test(t3) && /\+2 more/.test(t3),
  '3: 4-field text: ' + t3,
);
check(/saved 1, new 2/.test(t3) && /saved 3, new 4/.test(t3), '3: values missing from text: ' + t3);
check(run('_dupDiffSummaryText([])') === 'identical', '3: no-difference text');

// 2. no write of a blank, on every action
const newRow = {
  Commodity: 'Gas',
  NaturalGasTherms: '',
  TotalCurrentCharges: '',
  AccountNumber: 'SAMPLE-ACCT',
  CustomerName: 'New Name',
};
async function apply(action, locationType) {
  const stored =
    locationType === 'saved'
      ? {
          id: 's1',
          Commodity: 'Gas',
          NaturalGasTherms: '68.139',
          TotalCurrentCharges: '100.00',
          AccountNumber: 'SAMPLE-ACCT',
          CustomerName: 'Old Name',
        }
      : {
          id: 's1',
          commodity: 'Gas',
          therms: 68.139,
          naturalGasTherms: '68.139',
          totalCost: '100.00',
          accountNumber: 'SAMPLE-ACCT',
          customerName: 'Old Name',
        };
  const meter = { id: 'm1', commodity: 'Gas', bills: locationType === 'saved' ? [] : [stored] };
  ctx._ext = Object.assign({}, newRow);
  ctx._fixture = { meter, saved: locationType === 'saved' ? [stored] : [] };
  run("__store.en_pdf_bills = _fixture.saved; __cust = { c1: [{ id: 'b1', meters: [_fixture.meter] }] }; projects = [{ id: 1, customerId: 'c1' }];");
  ctx._dup = {
    locationType,
    action,
    existing: stored,
    meter,
    savedBillId: 's1',
    projId: 1,
    diffFields: [{ key: 'NaturalGasTherms' }, { key: 'TotalCurrentCharges' }, { key: 'CustomerName' }],
    fieldSelections: {},
  };
  await run('_applyDupUpdate(0, _ext, _dup)');
  return stored;
}
(async () => {
  for (const loc of ['assigned', 'saved']) {
    for (const act of ['overwrite', 'merge', 'field-select']) {
      const r = await apply(act, loc);
      const th = loc === 'saved' ? r.NaturalGasTherms : r.therms;
      const tot = loc === 'saved' ? r.TotalCurrentCharges : r.totalCost;
      check(String(th) === '68.139', '2: ' + loc + ' ' + act + ' lost the saved therms: ' + th);
      check(tot === '100.00', '2: ' + loc + ' ' + act + ' lost the saved total: ' + tot);
    }
  }
  const ow = await apply('overwrite', 'saved');
  check(ow.CustomerName === 'New Name', '2: overwrite did not copy a non-blank new value');
  const store = (how) => {
    ctx._m = { id: 'm2', bills: [{ id: 'r1', start: '2026-07-15', end: '2026-08-15', totalCost: '100.00', customerName: '', meterNumber: 'OLD' }] };
    run("_storeReadBill(_m, { id: 'r2', start: '2026-07-15', end: '2026-08-15', totalCost: '', customerName: 'Fill', meterNumber: 'NEW' }, '" + how + "')");
    return ctx._m.bills;
  };
  const overwritten = store('overwrite');
  check(
    overwritten.length === 1 && overwritten[0].id === 'r1' && overwritten[0].totalCost === '100.00' && overwritten[0].customerName === 'Fill' && overwritten[0].meterNumber === 'NEW',
    '2: _storeReadBill overwrite: ' + JSON.stringify(overwritten),
  );
  const merged = store('merge');
  check(
    merged.length === 1 && merged[0].id === 'r1' && merged[0].totalCost === '100.00' && merged[0].customerName === 'Fill' && merged[0].meterNumber === 'OLD',
    '2: _storeReadBill merge: ' + JSON.stringify(merged),
  );
  if (problems.length) {
    console.log('FAIL gate-dup-compare');
    problems.forEach((p) => console.log(' - ' + p));
    process.exit(1);
  }
  console.log('PASS gate-dup-compare');
})().catch((e) => {
  console.log('FAIL gate-dup-compare: ' + e.stack);
  process.exit(1);
});
