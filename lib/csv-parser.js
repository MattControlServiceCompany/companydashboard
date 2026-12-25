// lib/csv-parser.js — the ONE CSV reader and the ONE CSV cell writer for the whole site (RFC 4180).
// Every page that reads or writes CSV text calls these functions. Do not write another CSV splitter.
//   csvParseText(text, opts)      -> array of rows; each row is an array of strings.
//   csvParseLine(line, delim, opts) -> one row (array of strings) from one line of text.
//   csvCell(value, delim)         -> one cell as safe CSV text (writer).
// opts: { delim: ',', trim: false }.
// Rules:
//  - A quote mark opens a quoted cell only at the start of a cell (spaces before it are dropped).
//    A quote mark in the middle of an unquoted cell (for example 5") is plain text.
//  - Inside quotes: a doubled quote ("") is one quote; the delimiter and line breaks are kept as text.
//  - Text after a closing quote, up to the next delimiter, is added to the cell. Spaces at the two ends
//    of that text are dropped (WebCTRL writes "" , with a space after the quote).
//  - CRLF, CR and LF all end a row. A leading byte-order mark is removed.
//  - A row that has one empty cell (a blank line) is dropped.
//  - trim is false by default (raw file values, "never hide file values"). With trim: true, the
//    unquoted cells lose the spaces at both ends. Quoted text is never trimmed.
//  - A text that a spreadsheet program would run as a formula is written with an apostrophe before it (Excel shows the text, runs
//    nothing). The reader takes that apostrophe away, so a file of this site read again gives the same text.
var CSV_FORMULA_START = /^(?:[=@\t\r]|[+-](?=[\s\S]*[A-Za-z])(?=[\s\S]*[(|!]))/; // a number, a phone number and "-10 F" are not formulas

function csvParseText(text, opts) {
  var delim = (opts && opts.delim) || ',';
  var trim = !!(opts && opts.trim);
  text = String(text == null ? '' : text)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  var rows = [];
  var row = [];
  var cell = '';
  var tail = ''; // text after a closing quote
  var quoted = false;
  var closed = false;
  var inQ = false;
  var any = false; // something was read for the current row
  function endCell() {
    var value;
    if (quoted) value = cell + tail.trim();
    else value = trim ? cell.trim() : cell;
    if (value.charCodeAt(0) === 39 && CSV_FORMULA_START.test(value.slice(1))) value = value.slice(1);
    row.push(value);
    cell = '';
    tail = '';
    quoted = false;
    closed = false;
  }
  function endRow() {
    if (!(row.length === 1 && row[0] === '')) rows.push(row);
    row = [];
    any = false;
  }
  for (var i = 0; i < text.length; i++) {
    var ch = text[i];
    any = true;
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQ = false;
          closed = true;
        }
      } else cell += ch;
    } else if (ch === '"' && !quoted && cell.trim() === '') {
      cell = '';
      inQ = true;
      quoted = true;
    } else if (ch === delim) {
      endCell();
    } else if (ch === '\n') {
      endCell();
      endRow();
    } else if (closed) tail += ch;
    else cell += ch;
  }
  if (any) {
    endCell();
    endRow();
  }
  return rows;
}

function csvParseLine(line, delim, opts) {
  var o = { delim: delim || (opts && opts.delim) || ',', trim: !!(opts && opts.trim) };
  var rows = csvParseText(line, o);
  return rows.length ? rows[0] : [''];
}

// Writer: a value that has the delimiter, a quote mark or a line break is wrapped in quotes and
// each quote mark is doubled. null and undefined give an empty cell.
function csvCell(value, delim) {
  if (value === null || value === undefined) return '';
  var s = String(value);
  if (CSV_FORMULA_START.test(s)) s = "'" + s;
  var d = delim || ',';
  if (s.indexOf('"') >= 0 || s.indexOf(d) >= 0 || s.indexOf('\n') >= 0 || s.indexOf('\r') >= 0) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}
