// lib/xlsx-formulas.js: calculates the formulas of a workbook that the site makes (ExcelJS writes a formula, it does not calculate it).
// Known functions: SUM, SUMIF, IF, ROUND, MAX, MIN, AVERAGE; + - * / ^ & % and the comparisons; ranges and other sheets. Another function throws an error with unknownFunction = true.
// The site keeps the results in the file with fillFormulaResults; tools/xlsx-formula-check.js reads the same calculator to compare the results of a made file.
(function () {
  'use strict';
  const columnNumber = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const TOKEN = /\s*(?:("(?:[^"]|"")*")|((?:'(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*)!)?(\$?[A-Z]{1,3}\$?\d+)(?::(\$?[A-Z]{1,3}\$?\d+))?(?![A-Za-z0-9_(])|([A-Z][A-Z0-9.]*)\(|(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(<>|<=|>=|[-+*\/^&=<>(),%])|(TRUE|FALSE))/y;

  function tokensOf(formula) {
    const out = [];
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < formula.length) {
      if (/^\s*$/.test(formula.slice(TOKEN.lastIndex))) break;
      const at = TOKEN.lastIndex;
      const m = TOKEN.exec(formula);
      if (!m) throw new Error('not known at "' + formula.slice(at, at + 20) + '"');
      if (m[1]) out.push({ text: m[1].slice(1, -1).replace(/""/g, '"') });
      else if (m[3]) out.push({ sheet: m[2] ? m[2].slice(0, -1).replace(/^'|'$/g, '').replace(/''/g, "'") : null, from: m[3].replace(/\$/g, ''), to: m[4] ? m[4].replace(/\$/g, '') : null });
      else if (m[5]) out.push({ fn: m[5] });
      else if (m[6]) out.push({ number: Number(m[6]) });
      else if (m[7]) out.push({ op: m[7] });
      else out.push({ number: m[8] === 'TRUE' ? 1 : 0 });
    }
    return out;
  }

  const FUNCTIONS = new Set(['SUM', 'SUMIF', 'IF', 'ROUND', 'MAX', 'MIN', 'AVERAGE']);

  // xlsxCalculator(workbook): workbook = an ExcelJS workbook. cellValue(sheet name, address) = the value of a cell, a formula is calculated.
  function xlsxCalculator(workbook) {
    const memo = new Map();
    // a date in Excel is the number of days since December 30, 1899
    const plain = (v) => (v instanceof Date ? v.getTime() / 86400000 + 25569 : v && typeof v === 'object' ? (v.richText ? v.richText.map((t) => t.text).join('') : v.text !== undefined ? v.text : null) : v);
    const cellValue = (sheet, address) => {
      const key = sheet + '!' + address;
      if (memo.has(key)) {
        if (memo.get(key) === undefined) throw new Error('circle at ' + key);
        return memo.get(key);
      }
      memo.set(key, undefined);
      const ws = workbook.getWorksheet(sheet);
      if (!ws) throw new Error('no sheet ' + sheet);
      const cell = ws.getCell(address);
      const value = cell.formula ? calculate(cell.formula, sheet) : plain(cell.value);
      memo.set(key, value === undefined ? null : value);
      return memo.get(key);
    };
    const num = (v) => (v === null || v === '' || v === undefined ? 0 : typeof v === 'boolean' ? +v : typeof v === 'number' ? v : Number(v));
    const flat = (args) => args.flatMap((a) => (Array.isArray(a) ? a : [a]));
    const numbers = (args) => flat(args).filter((v) => typeof v === 'number');
    function calculate(formula, ownSheet) {
      const tokens = tokensOf(formula);
      let at = 0;
      const isOp = (op) => tokens[at] && tokens[at].op === op;
      const need = (op) => { if (!isOp(op)) throw new Error('expected ' + op); at++; };
      const range = (t) => {
        const a = /([A-Z]+)(\d+)/.exec(t.from), b = /([A-Z]+)(\d+)/.exec(t.to), sheet = t.sheet || ownSheet, out = [];
        const ws = workbook.getWorksheet(sheet);
        for (let row = +a[2]; row <= +b[2]; row++) for (let col = columnNumber(a[1]); col <= columnNumber(b[1]); col++) out.push(cellValue(sheet, ws.getCell(row, col).address));
        return out;
      };
      const call = (name) => {
        if (!FUNCTIONS.has(name)) throw Object.assign(new Error('function ' + name), { unknownFunction: true });
        const args = [];
        if (!isOp(')')) { args.push(compare()); while (isOp(',')) { at++; args.push(compare()); } }
        need(')');
        if (name === 'SUM') return numbers(args).reduce((s, v) => s + v, 0);
        if (name === 'MAX') return Math.max(...numbers(args));
        if (name === 'MIN') return Math.min(...numbers(args));
        if (name === 'AVERAGE') { const list = numbers(args); return list.reduce((s, v) => s + v, 0) / list.length; }
        if (name === 'ROUND') { const p = 10 ** num(args[1]), v = num(args[0]); return (Math.sign(v) * Math.round(Math.abs(v) * p + 1e-9)) / p; }
        if (name === 'SUMIF') { const sums = args[2] || args[0]; return args[0].reduce((s, v, i) => s + (String(v === null ? '' : v).toLowerCase() === String(args[1]).toLowerCase() ? num(sums[i]) : 0), 0); }
        return num(args[0]) ? args[1] : args.length > 2 ? args[2] : 0;
      };
      const atom = () => {
        const t = tokens[at++];
        if (!t) throw new Error('formula ends early');
        if (t.fn) return call(t.fn);
        if (t.from) return t.to ? range(t) : cellValue(t.sheet || ownSheet, t.from);
        if (t.number !== undefined) return t.number;
        if (t.text !== undefined) return t.text;
        if (t.op === '(') { const v = compare(); need(')'); return v; }
        if (t.op === '-') return -num(factor());
        if (t.op === '+') return num(factor());
        throw new Error('not known: ' + JSON.stringify(t));
      };
      const factor = () => { let v = atom(); while (isOp('%')) { at++; v = num(v) / 100; } while (isOp('^')) { at++; v = num(v) ** num(atom()); } return v; };
      const term = () => { let v = factor(); while (isOp('*') || isOp('/')) { const op = tokens[at++].op, w = factor(); v = op === '*' ? num(v) * num(w) : num(v) / num(w); } return v; };
      const sum = () => { let v = term(); while (isOp('+') || isOp('-')) { const op = tokens[at++].op, w = term(); v = op === '+' ? num(v) + num(w) : num(v) - num(w); } return v; };
      const join = () => { let v = sum(); while (isOp('&')) { at++; v = String(v === null ? '' : v) + String(sum()); } return v; };
      function compare() {
        let v = join();
        while (tokens[at] && ['=', '<>', '<', '>', '<=', '>='].includes(tokens[at].op)) {
          const op = tokens[at++].op, w = join();
          const text = typeof v === 'string' || typeof w === 'string';
          const a = text ? String(v === null ? '' : v).toLowerCase() : num(v), b = text ? String(w === null ? '' : w).toLowerCase() : num(w);
          v = +(op === '=' ? a === b : op === '<>' ? a !== b : op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b);
        }
        return v;
      }
      const result = compare();
      if (at !== tokens.length) throw new Error('text left after the formula');
      return result;
    }
    const read = (sheet, address) => {
      try { return cellValue(sheet, address); } finally {
        for (const [key, known] of memo) if (known === undefined) memo.delete(key); // a cell that failed is not in the memory
      }
    };
    return { cellValue: read, plain, num };
  }
  // fillFormulaResults(workbook): keeps the calculated result beside each formula that has none. Excel shows the kept result in Protected View (a file from an e-mail) and so do the
  // previews of mail and phone programs: a formula with no result reads as 0 there. A formula that the calculator cannot read stays as it is and
  // the console names the cell (NOW is expected: its result changes each day).
  function fillFormulaResults(workbook) {
    const calculator = xlsxCalculator(workbook);
    workbook.eachSheet((ws) => ws.eachRow((row) => row.eachCell((cell) => {
      if (!cell.formula || (cell.result !== undefined && cell.result !== null)) return;
      try {
        cell.value = Object.assign({}, cell.value, { result: calculator.cellValue(ws.name, cell.address) });
      } catch (error) {
        if (!error.unknownFunction) console.warn('No result kept for ' + ws.name + '!' + cell.address + ': ' + error.message);
      }
    })));
  }

  if (typeof window !== 'undefined') window.fillFormulaResults = fillFormulaResults;
  if (typeof module !== 'undefined' && module.exports) module.exports = { xlsxCalculator, fillFormulaResults };
})();
