// tools/js-string-literals.js: the string literals of a JavaScript source, each with its line and the code before it.
// Reader of tools/test-no-ui-abbreviations.js (backlog b7cdd105, 2026-12-24): a title, a header or an option of the site is a string
// literal, wherever the code puts it (an array of headers, a pair [id, label], the value of a return). A comment and a regular
// expression are not strings: the reader steps over them.
'use strict';

const ESCAPES = { n: '\n', t: '\t', r: '\r' };
// The characters that can stand before a regular expression (after any of them a slash starts a pattern, not a division).
const BEFORE_REGEX = /[=(,:;!&|?{}[+\-*%<>~^]/;
const WORD_BEFORE_REGEX = /\b(return|typeof|case|in|of|delete|void|throw)$/;

/**
 * Every string literal of the source: [{ text, line, index, quote }].
 *   text   the characters of the string (escapes resolved). A template gives one entry for each part between its ${...}.
 *   index  where the string starts in the source; quote = ' " or `
 */
function stringLiteralsOf(source) {
  const found = [];
  const length = source.length;
  let position = 0;
  let line = 1;
  let lastCodeCharacter = '';
  const templateDepths = []; // one entry for each open ${ : the count of open braces inside it

  function readEscape() {
    const next = source[position + 1];
    if (next === 'u') {
      const four = /^u([0-9a-fA-F]{4})/.exec(source.slice(position + 1, position + 6));
      const braced = /^u\{([0-9a-fA-F]+)\}/.exec(source.slice(position + 1, position + 12));
      if (four) { position += 6; return String.fromCharCode(parseInt(four[1], 16)); }
      if (braced) { position += 1 + braced[0].length; return String.fromCodePoint(parseInt(braced[1], 16)); }
    }
    if (next === 'x') {
      const two = /^x([0-9a-fA-F]{2})/.exec(source.slice(position + 1, position + 4));
      if (two) { position += 4; return String.fromCharCode(parseInt(two[1], 16)); }
    }
    position += 2;
    if (next === '\n') { line++; return ''; }
    if (next === '\r') { if (source[position] === '\n') position++; line++; return ''; }
    return next === undefined ? '' : ESCAPES[next] || next;
  }

  function readQuoted(quote) {
    const start = position;
    const startLine = line;
    let text = '';
    position++;
    while (position < length) {
      const character = source[position];
      if (character === '\\') { text += readEscape(); continue; }
      if (character === quote) { position++; break; }
      if (character === '\n') break; // a string of this kind ends on its line
      text += character;
      position++;
    }
    found.push({ text, line: startLine, index: start, quote });
  }

  // Reads one part of a template, from the character after a backtick or after the } of a ${...}. Returns true when a ${ follows.
  function readTemplatePart() {
    const start = position;
    const startLine = line;
    let text = '';
    while (position < length) {
      const character = source[position];
      if (character === '\\') { text += readEscape(); continue; }
      if (character === '`') { position++; found.push({ text, line: startLine, index: start, quote: '`' }); return false; }
      if (character === '$' && source[position + 1] === '{') { position += 2; found.push({ text, line: startLine, index: start, quote: '`' }); return true; }
      if (character === '\n') line++;
      text += character;
      position++;
    }
    found.push({ text, line: startLine, index: start, quote: '`' });
    return false;
  }

  function skipRegex() {
    position++;
    let inClass = false;
    while (position < length) {
      const character = source[position];
      if (character === '\\') { position += 2; continue; }
      if (character === '\n') return;
      if (character === '[') inClass = true;
      else if (character === ']') inClass = false;
      else if (character === '/' && !inClass) { position++; break; }
      position++;
    }
    while (position < length && /[a-z]/i.test(source[position])) position++;
  }

  while (position < length) {
    const character = source[position];
    if (character === '\n') { line++; position++; continue; }
    if (character === '/' && source[position + 1] === '/') { while (position < length && source[position] !== '\n') position++; continue; }
    if (character === '/' && source[position + 1] === '*') {
      position += 2;
      while (position < length && !(source[position] === '*' && source[position + 1] === '/')) { if (source[position] === '\n') line++; position++; }
      position += 2;
      continue;
    }
    if (character === "'" || character === '"') { readQuoted(character); lastCodeCharacter = 'string'; continue; }
    if (character === '`') { position++; if (readTemplatePart()) templateDepths.push(0); lastCodeCharacter = 'string'; continue; }
    if (templateDepths.length) {
      if (character === '{') { templateDepths[templateDepths.length - 1]++; position++; lastCodeCharacter = character; continue; }
      if (character === '}') {
        if (templateDepths[templateDepths.length - 1] === 0) {
          templateDepths.pop();
          position++;
          if (readTemplatePart()) templateDepths.push(0);
          lastCodeCharacter = 'string';
          continue;
        }
        templateDepths[templateDepths.length - 1]--;
        position++;
        lastCodeCharacter = character;
        continue;
      }
    }
    if (character === '/' && (lastCodeCharacter === '' || BEFORE_REGEX.test(lastCodeCharacter) || WORD_BEFORE_REGEX.test(source.slice(Math.max(0, position - 8), position).trimEnd()))) {
      skipRegex();
      lastCodeCharacter = 'regex';
      continue;
    }
    if (!/\s/.test(character)) lastCodeCharacter = character;
    position++;
  }
  return found;
}

module.exports = { stringLiteralsOf };
