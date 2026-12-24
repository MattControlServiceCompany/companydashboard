// tools/xlsx-formula-check.js: calculates every formula of a made workbook again (lib/xlsx-formulas.js) and compares it with the result the site kept in the cell.
// A viewer shows the kept result and Excel shows the calculated one: the two must be the same number. A formula with a function that the calculator does not know (NOW) is not checked.
// Use: const { checkWorkbook } = require('./xlsx-formula-check.js');  const r = await checkWorkbook(buffer);  r.wrong = ['Savings!C22 ...'], r.checked, r.skipped
'use strict';
const path = require('path');
const { xlsxCalculator } = require(path.join(__dirname, '..', 'lib', 'xlsx-formulas.js'));

async function checkWorkbook(buffer) {
  const ExcelJS = require('exceljs');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const { cellValue, plain, num } = xlsxCalculator(workbook);
  const wrong = [];
  let checked = 0, skipped = 0;
  workbook.eachSheet((ws) => ws.eachRow((row) => row.eachCell((cell) => {
    if (!cell.formula) return;
    let value;
    try { value = cellValue(ws.name, cell.address); } catch (error) {
      if (error.unknownFunction) { skipped++; return; }
      wrong.push(ws.name + '!' + cell.address + ' cannot be calculated: ' + error.message + ' (=' + cell.formula + ')');
      return;
    }
    checked++;
    const stored = plain(cell.result);
    const same = typeof value === 'number' || typeof stored === 'number' ? Math.abs(num(value) - num(stored)) <= 1e-6 * Math.max(1, Math.abs(num(value))) : String(value === null ? '' : value) === String(stored === null || stored === undefined ? '' : stored);
    if (!same) wrong.push(ws.name + '!' + cell.address + ' shows ' + (stored === undefined ? 'no result' : stored) + ', the formula gives ' + value + ' (=' + cell.formula.slice(0, 80) + ')');
  })));
  return { wrong, checked, skipped };
}

module.exports = { checkWorkbook };
