/* ── docx-writer.js -- Word export rebuild, Step 3: docx-writer core ─────────────
   Word Export Rebuild Plan: AI/_context/plans/word-export-rebuild-2026-07-30.md
   Style authority: AI/_context/specs/csc-document-style-spec-2026-07-29.md

   This file is PRIMITIVE BUILDERS + ASSEMBLY ONLY. It does not know about
   report content, pricing, or any client data. The DOM->OOXML translator that
   walks .rpt-page markup and calls these builders is Step 5, not this file.

   Units, enforced by convention (never accept px at this layer):
     - Measurements (widths, margins, indents, spacing): TWIPS (1/20 pt, i.e.
       1440 twips = 1 inch).
     - Font sizes: HALF-POINTS (w:sz/w:szCs), e.g. 10.5pt = 21, 18pt = 36.

   Spacing policy (plan Part E) is NOT auto-applied here -- callers pass
   spacingAfter/spacingBefore explicitly per paragraph type:
     - Body paragraphs:      w:after=240 (12pt)              -- _docxParagraph default
     - Headings/titles:      w:before=240, w:after=120 (12pt/6pt)
     - List items:           w:after=40 (~2pt)                -- _docxListItem default
     - Table cell paragraphs: w:after=0                       -- _docxTableCell default

   Every builder that accepts text XML-escapes it (_docxEscapeXml). Report
   content contains ampersands, angle brackets, and quotes -- an unescaped
   run produces a corrupt .docx Word refuses to open without a repair prompt.
   ─────────────────────────────────────────────────────────────────────────── */

/* ── XML escaping ─────────────────────────────────────────────────────────── */

/** Escape a string for safe use as XML text content or attribute value.
 * Order matters: & must be escaped first, or the entities inserted for the
 * other characters would themselves get re-escaped.
 *
 * ALSO strips (not merely fails to escape) XML-illegal C0 control chars --
 * XML 1.0 permits only \x09/\x0A/\x0D among them. Found 2026-07-31 via an
 * adversarial fixture render: \x00/\x08/\x0B/\x1F reaching <w:t> made
 * DOMParser reject the body XML ("Invalid character: Char 0x0 out of
 * allowed range") and Word refused to open the file at all ("Open with the
 * Text Recovery converter") -- worse than a repair prompt. This is not
 * contrived: Excel's Alt+Enter inside a cell is literally \x0B, and OCR
 * extraction can emit stray bytes; Client D's data comes from spreadsheets and
 * OCR. Deliberately placed HERE (not in _docxWalkInline) because this is
 * the single choke point EVERY builder routes text and attribute values
 * through (including alt text and other DOM-derived attributes, not just
 * <w:t> body content) -- stripping upstream in only the DOM walker would
 * leave every other caller unprotected. \x0B specifically is intercepted
 * one level up in _docxRun (converted to a real <w:br/>, matching what an
 * Alt+Enter user meant) BEFORE it would otherwise be stripped here; \x0B
 * arriving here via any other path (e.g. inside an attribute) is still
 * stripped, not turned into a break -- a break has no meaning inside an
 * XML attribute value. */
function _docxEscapeXml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/* ── Run builder ──────────────────────────────────────────────────────────── */

/* 10pt minimum font size, in half-points (OOXML w:sz unit), for every run this file emits -- see
 * the comment inside _docxRun for why this exists and why it is enforced there. */
var _DOCX_MIN_SIZE_HALFPT = 20;

/**
 * Build a <w:r> run.
 * opts:
 *   text        string  -- required; XML-escaped; '\n' becomes <w:br/>
 *   bold        bool
 *   italic      bool
 *   underline   bool
 *   font        string  -- default 'Arial'
 *   sizeHalfPt  number  -- default 21 (10.5pt), spec §4b dominant body size
 *   color       string  -- hex, no '#', e.g. '000000'; default: no override (inherits black)
 */
function _docxRun(opts) {
  opts = opts || {};
  var font = opts.font || 'Arial';
  // Arial has no check mark: Word shows a broken glyph. A run that is only check marks takes a font that has them.
  if (!opts.font && /^[✓✔]+$/.test(String(opts.text != null ? opts.text : '').trim())) font = 'Segoe UI Symbol';
  var sizeHalfPt = opts.sizeHalfPt != null ? opts.sizeHalfPt : 21;
  // 10pt floor (spec baseline, Matt-authorized 2026-07-31: "you do realize the Audit Report has
  // text as small as 7.5pt?" -- client documents are print-designed for 8.5x11 and NOTHING may
  // render below 10pt). _docxRun is the SINGLE choke point every <w:sz>/<w:szCs> in the whole
  // document routes through -- every caller (page-level runs, table-cell runs incl. the
  // block-child delegation branch, list items, headings, the gauge percentage) ultimately builds
  // its run XML here, so clamping here (rather than at each of the many sizeHalfPt callers, e.g.
  // _docxPxToHalfPt for a small inline px style like the ASHRAE 36 Sequences table's "Requires:
  // ..." sub-text or the Service Proposal's Future Work detail text) is the one place that can
  // never be bypassed by a new caller later. Body default (21 = 10.5pt) and every heading/gauge
  // size already sit above this floor and are unaffected.
  var _floorHalfPt = opts.floorHalfPt != null ? opts.floorHalfPt : _DOCX_MIN_SIZE_HALFPT;
  if (sizeHalfPt < _floorHalfPt) sizeHalfPt = _floorHalfPt;

  var rPr = '<w:rPr>';
  rPr +=
    '<w:rFonts w:ascii="' +
    _docxEscapeXml(font) +
    '" w:hAnsi="' +
    _docxEscapeXml(font) +
    '" w:cs="' +
    _docxEscapeXml(font) +
    '"/>';
  if (opts.bold) rPr += '<w:b/>';
  if (opts.italic) rPr += '<w:i/>';
  if (opts.caps) rPr += '<w:caps/>';
  if (opts.underline) rPr += '<w:u w:val="single"/>';
  if (opts.color) rPr += '<w:color w:val="' + _docxEscapeXml(opts.color) + '"/>';
  rPr += '<w:sz w:val="' + sizeHalfPt + '"/><w:szCs w:val="' + sizeHalfPt + '"/>';
  if (opts.superscript) rPr += '<w:vertAlign w:val="superscript"/>';
  rPr += '</w:rPr>';

  var text = opts.text != null ? String(opts.text) : '';
  // A literal \x0B (vertical tab) is what Excel writes for Alt+Enter inside
  // a cell -- if a user typed that, they meant a line break, not nothing.
  // Normalize it to '\n' BEFORE the split below so it becomes a real
  // <w:br/> here, same as an explicit '\n', instead of silently vanishing
  // when _docxEscapeXml strips remaining illegal control chars per line.
  text = text.replace(/\x0B/g, '\n');
  var lines = text.split('\n');
  var body = lines
    .map(function (line, i) {
      // U+2011 (non-breaking hyphen): Arial has no glyph for it (Word shows a macron). Word's own element draws a hyphen that does not break.
      var t = line
        .split('\u2011')
        .map(function (part) {
          return '<w:t xml:space="preserve">' + _docxEscapeXml(part) + '</w:t>';
        })
        .join('<w:noBreakHyphen/>');
      return (i > 0 ? '<w:br/>' : '') + t;
    })
    .join('');

  return '<w:r>' + rPr + body + '</w:r>';
}

/* ── Paragraph builder ────────────────────────────────────────────────────── */

/**
 * Build a <w:p> paragraph.
 * opts:
 *   runs          array of pre-built run XML strings (from _docxRun), OR
 *   text/bold/italic/font/sizeHalfPt/color  -- shorthand for a single run
 *   align         'left'|'center'|'right'|'both'
 *   spacingBefore twips -- omitted unless given
 *   spacingAfter  twips -- default 240 (12pt, body-paragraph policy)
 *   pStyle        string -- e.g. 'ListParagraph'
 *   numId         number -- list numbering id (skeleton numbering.xml); pairs with ilvl
 *   ilvl          number -- default 0
 *   indLeft/indRight/indHanging/indFirstLine  twips
 *   keepNext      bool
 *   pageBreakBefore bool -- start this paragraph on a new page (U5; preferred
 *                   over emitting a break-only paragraph, see _docxTranslatePages)
 *
 * pPr children are emitted in the CT_PPr schema order (pStyle, keepNext,
 * keepLines, pageBreakBefore, numPr, ..., spacing, ind, jc) -- corrected 2026-08-02
 * when pageBreakBefore was added; numPr used to precede keepNext, which is
 * out of order (Word tolerated it, but there is no reason to keep emitting it).
 */
function _docxParagraph(opts) {
  opts = opts || {};

  var pPr = '<w:pPr>';
  if (opts.pStyle) pPr += '<w:pStyle w:val="' + _docxEscapeXml(opts.pStyle) + '"/>';
  if (opts.keepNext) pPr += '<w:keepNext/>';
  if (opts.pageBreakBefore) pPr += '<w:pageBreakBefore/>';
  if (opts.numId != null) {
    pPr += '<w:numPr><w:ilvl w:val="' + (opts.ilvl || 0) + '"/><w:numId w:val="' + opts.numId + '"/></w:numPr>';
  }

  var spacingAfter = opts.spacingAfter != null ? opts.spacingAfter : 240;
  var spacingAttrs = '';
  if (opts.spacingBefore != null) spacingAttrs += ' w:before="' + opts.spacingBefore + '"';
  spacingAttrs += ' w:after="' + spacingAfter + '"';
  pPr += '<w:spacing' + spacingAttrs + '/>';

  if (opts.indLeft != null || opts.indRight != null || opts.indHanging != null || opts.indFirstLine != null) {
    pPr += '<w:ind';
    if (opts.indLeft != null) pPr += ' w:left="' + opts.indLeft + '"';
    if (opts.indRight != null) pPr += ' w:right="' + opts.indRight + '"';
    if (opts.indHanging != null) pPr += ' w:hanging="' + opts.indHanging + '"';
    if (opts.indFirstLine != null) pPr += ' w:firstLine="' + opts.indFirstLine + '"';
    pPr += '/>';
  }

  if (opts.align) pPr += '<w:jc w:val="' + _docxEscapeXml(opts.align) + '"/>';
  pPr += '</w:pPr>';

  var runsXml;
  if (Array.isArray(opts.runs)) {
    runsXml = opts.runs.join('');
  } else if (opts.text != null) {
    runsXml = _docxRun({
      text: opts.text,
      bold: opts.bold,
      italic: opts.italic,
      underline: opts.underline,
      font: opts.font,
      sizeHalfPt: opts.sizeHalfPt,
      color: opts.color,
    });
  } else {
    runsXml = '';
  }

  return '<w:p>' + pPr + runsXml + '</w:p>';
}

/**
 * Heading/title paragraph shorthand -- spec §4d (Arial, NOT bold by default)
 * and Part E heading spacing (before=240, after=120).
 * opts: text, sizeHalfPt (default 36 = 18pt), align, bold (default false), font
 */
function _docxHeading(text, opts) {
  opts = opts || {};
  return _docxParagraph({
    text: text,
    sizeHalfPt: opts.sizeHalfPt != null ? opts.sizeHalfPt : 36,
    bold: !!opts.bold,
    align: opts.align,
    font: opts.font,
    spacingBefore: 240,
    spacingAfter: 120,
    // U5, 2026-08-02: a heading always keeps with what it introduces, so it can
    // never be left stranded alone at the bottom of a page when Word flows the
    // body (the forced page break between source pages is now budgeted, not
    // unconditional -- see _docxTranslatePages). This is Word's own Heading1
    // style behaviour (styles.xml Heading1 carries keepNext/keepLines); these
    // paragraphs are direct-formatted rather than styled, so they need it stated.
    keepNext: opts.keepNext !== false,
  });
}

/**
 * List item paragraph -- Part E list-item spacing (w:after=40), 'ListParagraph'
 * style, numPr referencing the skeleton's numbering.xml.
 * numId: 6 = bullet (abstractNum 2, Symbol glyph, ind left=720/hanging=360, spec §6)
 *        4 = decimal (abstractNum 5, ind left=720/hanging=360)
 * opts: ilvl, sizeHalfPt, spacingAfter (default 40)
 */
function _docxListItem(text, numId, opts) {
  opts = opts || {};
  return _docxParagraph({
    text: text,
    pStyle: 'ListParagraph',
    numId: numId,
    ilvl: opts.ilvl || 0,
    sizeHalfPt: opts.sizeHalfPt,
    spacingAfter: opts.spacingAfter != null ? opts.spacingAfter : 40,
  });
}

/* ── Table builders ───────────────────────────────────────────────────────── */

/**
 * Build a <w:tc> table cell. Part E policy: table cell paragraphs get
 * w:after=0 (spec §5e cell margins govern spacing, not paragraph spacing).
 * opts:
 *   widthTwips  number -- required (cell width, dxa)
 *   paragraphs  array of pre-built paragraph XML strings, OR
 *   text/bold/align/sizeHalfPt  -- shorthand for a single paragraph
 *   vAlign      'top'|'center'|'bottom' -- default 'center' (spec §5c)
 *   gridSpan    number -- merge N grid columns
 *   margins     {top,right,bottom,left} twips -- this cell's own inner padding (w:tcMar); the table default otherwise
 *   vMerge      'restart'|'continue' -- vertical cell merge (HTML rowspan equivalent,
 *               added 2026-09-13). 'restart' on the spanning cell, 'continue' on each
 *               covered row's placeholder cell at the same grid column -- see
 *               _docxTranslateTable's vMergeState tracking, the only caller that sets this.
 */
function _docxTableCell(opts) {
  opts = opts || {};
  var tcPr = '<w:tcPr>';
  tcPr += '<w:tcW w:w="' + opts.widthTwips + '" w:type="dxa"/>';
  if (opts.gridSpan) tcPr += '<w:gridSpan w:val="' + opts.gridSpan + '"/>';
  if (opts.vMerge) tcPr += '<w:vMerge w:val="' + opts.vMerge + '"/>';
  if (opts.borders && (opts.borders.top || opts.borders.bottom)) {
    // The cell's own top / bottom rule as the page shows it (row lines, the rules around a Total row).
    var _bd = function (n, b) {
      return b ? '<w:' + n + ' w:val="single" w:sz="' + b.sz + '" w:space="0" w:color="' + _docxEscapeXml(b.color) + '"/>' : '';
    };
    tcPr += '<w:tcBorders>' + _bd('top', opts.borders.top) + _bd('bottom', opts.borders.bottom) + '</w:tcBorders>';
  }
  if (opts.shade) tcPr += '<w:shd w:val="clear" w:color="auto" w:fill="' + _docxEscapeXml(opts.shade) + '"/>';
  if (opts.margins) {
    var mg = opts.margins;
    tcPr +=
      '<w:tcMar><w:top w:w="' + mg.top + '" w:type="dxa"/><w:left w:w="' + mg.left + '" w:type="dxa"/>' +
      '<w:bottom w:w="' + mg.bottom + '" w:type="dxa"/><w:right w:w="' + mg.right + '" w:type="dxa"/></w:tcMar>';
  }
  tcPr += '<w:vAlign w:val="' + (opts.vAlign || 'center') + '"/>';
  tcPr += '</w:tcPr>';

  var content;
  if (Array.isArray(opts.paragraphs)) {
    var _paras = opts.paragraphs;
    // A report table cell: the cell padding is the gap under the last paragraph (the PDF has no extra space there).
    if (opts.trimLastAfter && _paras.length && /^<w:p>/.test(_paras[_paras.length - 1])) {
      _paras = _paras.slice();
      _paras[_paras.length - 1] = _paras[_paras.length - 1].replace(/^(<w:p><w:pPr>(?:(?!<\/w:pPr>).)*?<w:spacing[^>]*?) w:after="\d+"/, '$1 w:after="0"');
    }
    content = _paras.join('');
  } else {
    content = _docxParagraph({
      text: opts.text,
      bold: opts.bold,
      align: opts.align || 'center',
      sizeHalfPt: opts.sizeHalfPt,
      spacingAfter: 0,
    });
  }
  // OOXML's CT_Tc content model is (w:tbl | w:p)+ but MUST end in a w:p -- a <w:tc> whose
  // last child is a <w:tbl> (no trailing paragraph) is schema-invalid and strict Word refuses
  // to open the WHOLE document ("file appears to be corrupted"), not just repair this one cell
  // (ECMA-376 SS17.4.66). Guarded HERE at the primitive level (moved 2026-09-13 from the single
  // call site in _docxTranslateTable's cell-delegation branch, which had this exact comment) so
  // every current and future caller into _docxTableCell inherits the fix for free --
  // _docxTranslateFlexRowTable's cell loop fed a nested <w:tbl> straight through unguarded and
  // was the confirmed root cause of "corrupted" prompts on the Quarterly report's nested
  // flex-row tables (339 occurrences of </w:tbl></w:tc> with no trailing <w:p>, wiki
  // companyhub-docx-writer-translator-gotchas.md #10).
  if (/<\/w:tbl>\s*$/.test(content)) {
    content += _docxParagraph({ runs: [], spacingAfter: 0 });
  }
  return '<w:tc>' + tcPr + content + '</w:tc>';
}

/** Build a <w:tr> table row from an array of pre-built cell XML strings.
 * opts.header -- sets w:tblHeader (repeat this row on every page, spec §5c
 * note: must be added explicitly, it is never automatic).
 * w:cantSplit (2026-07-31, Step 8 fix): ALWAYS set, on every row (header or not) -- confirmed
 * 2026-07-31 via a real Client D Service Proposal render: without it, Word freely splits a single
 * <w:tr> across a page boundary mid-cell (a multi-paragraph item-detail cell's SECOND paragraph
 * orphaned onto the next page while the row's vertically-centered Total Qty value stayed rendered
 * on the first page, leaving an empty-looking Total Qty cell under the orphaned text) -- a proper
 * table-quality defect, not the known in-flight "short row gets its last cell stretched" grid
 * issue. w:cantSplit tells Word to move the WHOLE row to the next page instead of breaking it. */
function _docxTableRow(cellsXml, opts) {
  opts = opts || {};
  var trPr = '<w:trPr><w:cantSplit/>' + (opts.header ? '<w:tblHeader/>' : '') + '</w:trPr>';
  return '<w:tr>' + trPr + cellsXml.join('') + '</w:tr>';
}

/**
 * Build a full <w:tbl>, styled TableGrid (spec §5b -- uniform 0.5pt borders,
 * no per-cell tcBorders needed since TableGrid supplies them).
 * opts:
 *   colWidthsTwips  array<number>  -- required, one per column
 *   rows            array<array<string|cellOpts>>  -- each row is an array of
 *                   cells; a cell may be a plain string (shorthand text) or a
 *                   _docxTableCell-style opts object
 *   headerRow       bool -- if true, row 0 is bold+centered+w:tblHeader
 *   tblStyle        string -- default 'TableGrid'
 */
function _docxTable(opts) {
  opts = opts || {};
  var colWidths = opts.colWidthsTwips || [];
  var grid =
    '<w:tblGrid>' +
    colWidths
      .map(function (w) {
        return '<w:gridCol w:w="' + w + '"/>';
      })
      .join('') +
    '</w:tblGrid>';

  var tblPr =
    '<w:tblPr><w:tblStyle w:val="' +
    _docxEscapeXml(opts.tblStyle || 'TableGrid') +
    '"/>' +
    '<w:tblW w:w="0" w:type="auto"/>' +
    '<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>' +
    '</w:tblPr>';

  var rowsXml = (opts.rows || [])
    .map(function (row, rIdx) {
      var isHeader = rIdx === 0 && opts.headerRow;
      var cellsXml = row.map(function (cell, cIdx) {
        var cellOpts = typeof cell === 'string' ? { text: cell } : Object.assign({}, cell);
        if (cellOpts.widthTwips == null) cellOpts.widthTwips = colWidths[cIdx];
        if (isHeader) {
          if (cellOpts.bold == null) cellOpts.bold = true;
          if (cellOpts.align == null) cellOpts.align = 'center';
        }
        return _docxTableCell(cellOpts);
      });
      return _docxTableRow(cellsXml, { header: isHeader });
    })
    .join('');

  return '<w:tbl>' + tblPr + grid + rowsXml + '</w:tbl>';
}

/* ── Image builder ────────────────────────────────────────────────────────── */

/**
 * Build an inline <w:drawing> wrapped in a <w:r>, referencing an already-
 * registered image relationship id (see _docxEmbedImage). widthTwips/
 * heightTwips are converted to EMU (1 twip = 635 EMU).
 * opts: docPrId (default 1), altText
 */
function _docxImageRun(rId, widthTwips, heightTwips, opts) {
  opts = opts || {};
  var cx = Math.round(widthTwips * 635);
  var cy = Math.round(heightTwips * 635);
  var docPrId = opts.docPrId != null ? opts.docPrId : 1;
  var name = _docxEscapeXml(opts.altText || 'Picture ' + docPrId);

  var drawing =
    '<w:drawing>' +
    '<wp:inline distT="0" distB="0" distL="0" distR="0">' +
    '<wp:extent cx="' +
    cx +
    '" cy="' +
    cy +
    '"/>' +
    '<wp:effectExtent l="0" t="0" r="0" b="0"/>' +
    '<wp:docPr id="' +
    docPrId +
    '" name="' +
    name +
    '"/>' +
    '<wp:cNvGraphicFramePr>' +
    '<a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/>' +
    '</wp:cNvGraphicFramePr>' +
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
    '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:nvPicPr><pic:cNvPr id="' +
    docPrId +
    '" name="' +
    name +
    '"/><pic:cNvPicPr/></pic:nvPicPr>' +
    '<pic:blipFill><a:blip r:embed="' +
    _docxEscapeXml(rId) +
    '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
    '<pic:spPr>' +
    '<a:xfrm><a:off x="0" y="0"/><a:ext cx="' +
    cx +
    '" cy="' +
    cy +
    '"/></a:xfrm>' +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' +
    '</pic:spPr>' +
    '</pic:pic>' +
    '</a:graphicData>' +
    '</a:graphic>' +
    '</wp:inline>' +
    '</w:drawing>';

  return '<w:r><w:rPr/>' + drawing + '</w:r>';
}

/**
 * Deterministic relationship id for a given mediaIndex, so callers can build
 * an _docxImageRun() reference BEFORE the image is actually embedded in the
 * zip (embedding happens inside _docxAssemble via opts.images).
 * mediaIndex should be unique per image and >= 100 to avoid colliding with
 * the skeleton's own image2.jpg/image3.jpg (letterhead) relationship ids.
 */
function _docxImageRelId(mediaIndex) {
  return 'rIdImg' + mediaIndex;
}

/**
 * Register an image binary as a new relationship + media part on an
 * already-loaded JSZip package. Returns the new relationship Id (string) to
 * pass into _docxImageRun. Must be called (and awaited) BEFORE
 * zip.generateAsync(). mediaIndex should be unique per image and >= 100 to
 * avoid colliding with the skeleton's own image2.jpg/image3.jpg (letterhead).
 * extension: 'jpg'|'png'|'gif' (no leading dot).
 */
async function _docxEmbedImage(zip, imageBytes, extension, mediaIndex) {
  var rId = _docxImageRelId(mediaIndex);
  var partName = 'image' + mediaIndex + '.' + extension;
  zip.file('word/media/' + partName, imageBytes);

  var relsPath = 'word/_rels/document.xml.rels';
  var relsXml = await zip.file(relsPath).async('string');
  var relEntry =
    '<Relationship Id="' +
    rId +
    '" ' +
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" ' +
    'Target="media/' +
    partName +
    '"/>';
  relsXml = relsXml.replace('</Relationships>', relEntry + '</Relationships>');
  zip.file(relsPath, relsXml);

  var ctPath = '[Content_Types].xml';
  var ctXml = await zip.file(ctPath).async('string');
  if (ctXml.indexOf('Extension="' + extension + '"') === -1) {
    var mime = extension === 'jpg' ? 'image/jpeg' : 'image/' + extension;
    var defaultEntry = '<Default Extension="' + extension + '" ContentType="' + mime + '"/>';
    ctXml = ctXml.replace(/(<Types[^>]*>)/, '$1' + defaultEntry);
    zip.file(ctPath, ctXml);
  }

  return rId;
}

/**
 * Splice one or more fresh <w:num> instances into word/numbering.xml on an
 * already-loaded JSZip package, each referencing an EXISTING abstractNum
 * already defined in the skeleton (bullet=2, decimal=5 -- see
 * _DOCX_ABSTRACTNUM_BULLET/_DECIMAL). This is how the DOM->OOXML translator
 * (Step 5) gives every independent <ul>/<ol> its own numbering counter
 * instead of every list of the same type sharing one running count.
 *
 * Each entry ALSO carries an explicit <w:lvlOverride><w:startOverride
 * w:val="1"/></w:lvlOverride> at its own ilvl -- confirmed necessary by a
 * 2026-07-31 fixture render: a fresh w:numId with NO override, still
 * pointing at the shared w:abstractNum, was NOT enough on its own -- Word's
 * numbering engine continued the SAME running counter across w:num
 * instances that share an abstractNum unless each instance explicitly
 * overrides its start value. With the override, two independent <ol>
 * elements on the same page both correctly render "1." as their first item.
 *
 * Must be called (and awaited) BEFORE zip.generateAsync().
 * allocations: array<{numId: number, abstractNumId: number, ilvl: number}>.
 */
async function _docxSpliceNumbering(zip, allocations) {
  if (!allocations || !allocations.length) return;
  var path = 'word/numbering.xml';
  var xml = await zip.file(path).async('string');

  // Idempotency guard: calling this twice with the SAME allocation (a
  // retry, or a preview-then-final double build) must not append a second
  // <w:num> for a numId already spliced in -- the XML stays well-formed
  // either way, but a duplicate w:numId is semantically invalid and Word's
  // behavior is undefined. Dedupe on numId rather than early-returning the
  // whole call so a MIX of already-spliced and genuinely-new allocations in
  // one call still splices only the new ones.
  var freshAllocations = allocations.filter(function (a) {
    return xml.indexOf('w:numId="' + a.numId + '"') === -1;
  });
  if (!freshAllocations.length) return;

  var entries = freshAllocations
    .map(function (a) {
      var ilvl = a.ilvl || 0;
      return (
        '<w:num w:numId="' +
        a.numId +
        '"><w:abstractNumId w:val="' +
        a.abstractNumId +
        '"/><w:lvlOverride w:ilvl="' +
        ilvl +
        '"><w:startOverride w:val="1"/></w:lvlOverride></w:num>'
      );
    })
    .join('');
  xml = xml.replace('</w:numbering>', entries + '</w:numbering>');
  zip.file(path, xml);
}

/**
 * _docxPageNumberOfFieldRuns -- the run sequence that renders "Page N of M" in a
 * Word footer, as LIVE FIELDS.
 *
 * Shape (this is exactly what Word's own "Page X of Y" building block emits):
 *   literal "Page " -> PAGE field -> literal " of " -> NUMPAGES field
 * Each field is the full three-part construct Word requires: a `begin` fldChar,
 * an `instrText` carrying the field code, a `separate` fldChar, the cached result
 * text, then an `end` fldChar. The cached result (the page count the export passes, else 1) is only what a reader shows before
 * Word recalculates; the numbers stay live because they are fields, so a client
 * who edits the .docx and repaginates gets correct numbers instead of a stale
 * count baked in at export time. Do NOT replace these with static numbers.
 *
 * The literal runs carry no <w:rPr>, matching the field runs, so all four pieces
 * inherit the same Footer/Normal formatting (Cambria 12pt in this skeleton --
 * comfortably above the 10pt client-document floor).
 */
var _DOCX_FOOTER_RPR = '<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>';
/* The cached NUMPAGES result is the report's own page count (one Word page for each report page). Word recomputes the
   field when it lays the pages out. A viewer that does not (a preview pane, Protected View, a phone) shows the cached
   number, so a cached "1" would read "Page 1 of 1" there. */
function _docxPageNOfMRuns(pageCount) {
  var total = pageCount > 0 ? String(Math.round(pageCount)) : '1';
  return (
  '<w:r>' + _DOCX_FOOTER_RPR + '<w:t xml:space="preserve">Page </w:t></w:r>' +
  '<w:r>' + _DOCX_FOOTER_RPR + '<w:fldChar w:fldCharType="begin"/></w:r>' +
  '<w:r>' + _DOCX_FOOTER_RPR + '<w:instrText xml:space="preserve"> PAGE   \\* MERGEFORMAT </w:instrText></w:r>' +
  '<w:r>' + _DOCX_FOOTER_RPR + '<w:fldChar w:fldCharType="separate"/></w:r>' +
  '<w:r>' + _DOCX_FOOTER_RPR.replace('<w:rPr>', '<w:rPr><w:noProof/>') + '<w:t>1</w:t></w:r>' +
  '<w:r>' + _DOCX_FOOTER_RPR.replace('<w:rPr>', '<w:rPr><w:noProof/>') + '<w:fldChar w:fldCharType="end"/></w:r>' +
  '<w:r>' + _DOCX_FOOTER_RPR + '<w:t xml:space="preserve"> of </w:t></w:r>' +
  '<w:r>' + _DOCX_FOOTER_RPR + '<w:fldChar w:fldCharType="begin"/></w:r>' +
  '<w:r>' + _DOCX_FOOTER_RPR + '<w:instrText xml:space="preserve"> NUMPAGES   \\* MERGEFORMAT </w:instrText></w:r>' +
  '<w:r>' + _DOCX_FOOTER_RPR + '<w:fldChar w:fldCharType="separate"/></w:r>' +
  '<w:r>' + _DOCX_FOOTER_RPR.replace('<w:rPr>', '<w:rPr><w:noProof/>') + '<w:t>' + total + '</w:t></w:r>' +
  '<w:r>' + _DOCX_FOOTER_RPR.replace('<w:rPr>', '<w:rPr><w:noProof/>') + '<w:fldChar w:fldCharType="end"/></w:r>'
  );
}
/* Footer geometry (2026-11-05): "Page N of M" is a 10pt Arial line (exact 10pt) at the right, in the white area BELOW the
   letterhead wave. Word puts the footer's last line FooterDistance from the page bottom: 10pt (200 twips) clears the green
   band (measured in Word; 14pt touches it). The paragraph under the number is 1pt high so it does not push the number up. */
var _DOCX_FOOTER_NUM_LINE_TWIPS = 200;
var _DOCX_FOOTER_DISTANCE_TWIPS = 200;
var _DOCX_FOOTER_RIGHT_OUTDENT_TWIPS = 360; // the number ends 0.25in (18pt) past the right margin
var _DOCX_FOOTER_TAIL_PARA_TWIPS = 20;

/**
 * _docxApplyHeaderText -- put a line of text in the top right corner of the default page header (every page after
 * the first). The paragraph is a frame, so it does not push the page body down. Rewrites word/header2.xml (the
 * skeleton's default header, relationship rId9 in the sectPr).
 */
async function _docxApplyHeaderText(zip, text) {
  var f = zip.file('word/header2.xml');
  if (!f) return;
  var xml = await f.async('string');
  var para =
    '<w:p><w:pPr><w:pStyle w:val="Header"/><w:framePr w:w="6480" w:hSpace="0" w:wrap="around" w:vAnchor="page" w:hAnchor="margin" w:xAlign="right" w:y="360"/>' +
    '<w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr>' +
    '<w:t xml:space="preserve">' + _docxEscapeXml(text) + '</w:t></w:r></w:p>';
  zip.file('word/header2.xml', xml.replace('</w:hdr>', para + '</w:hdr>'));
}

/**
 * _docxApplyPageNumberFooters -- rewrite every word/footer*.xml page-number
 * paragraph to read "Page N of M".
 *
 * THE FORMAT IS "Page N of M". Matt, 2026-08-03: "I wanted 'Page N of M'." That
 * instruction is the authority for this footer and it OUTRANKS the Client A EMS
 * Agreement baseline. The skeleton's footer1.xml/footer2.xml were lifted verbatim
 * from Client A (see app/docx-skeleton.js build step (c)) and carry a BARE
 * ` PAGE   \* MERGEFORMAT ` field, right-aligned, with no words around it. This
 * function deliberately BREAKS that byte-identical match, because the .docx is the
 * artifact Matt was actually complaining about and it has never had the format he
 * asked for. Do NOT "restore the baseline" here. The same words are printed by the
 * PDF/print path (RPT_PAGENUM_DIV / _injectPageNumbers / _updateOverlayPageNumbers
 * in app/report-engine.js) and by the legacy .doc mso-HTML export (pageNumP, same
 * file); all three artifacts must agree.
 *
 * The patch is surgical: it keeps each part's own <w:sdt> page-number content
 * control, its paragraph identity and its right justification, and replaces ONLY
 * the runs between <w:sdtContent>'s <w:pPr> and its </w:p>. Keeping the sdt is
 * authentic -- Word's built-in "Page X of Y" gallery entry is this same
 * "Page Numbers (Bottom of Page)" sdt with these same two fields inside it.
 *
 * Idempotent: a part that already contains a NUMPAGES field is left alone.
 * Called from _docxAssemble() -- the single choke point every .docx export goes
 * through -- so no export path can miss it.
 */
async function _docxApplyPageNumberFooters(zip, pageCount, label) {
  var names = Object.keys(zip.files).filter(function (n) {
    return /^word\/footer\d*\.xml$/.test(n);
  });
  var patched = 0;
  for (var i = 0; i < names.length; i++) {
    var xml = await zip.file(names[i]).async('string');
    if (xml.indexOf('NUMPAGES') !== -1) continue; // already "Page N of M"
    // Match the page-number paragraph's run block: everything from the end of its
    // <w:pPr> (which carries pStyle Footer + jc right) up to the paragraph close,
    // but only inside <w:sdtContent> so the trailing empty Footer paragraph after
    // </w:sdt> is never touched.
    var next = xml.replace(
      /(<w:sdtContent><w:p\b[^>]*>(?:<w:pPr>.*?<\/w:pPr>)?)(.*?)(<\/w:p><\/w:sdtContent>)/,
      function (m, head, runs, tail) {
        if (runs.indexOf('PAGE') === -1) return m; // not the page-number paragraph
        // With a label ("Q3 2026 Quarterly Report"): the label sits at the centre tab, the page number at the right tab.
        var tabs = label ? '<w:tabs><w:tab w:val="clear" w:pos="4320"/><w:tab w:val="clear" w:pos="8640"/><w:tab w:val="center" w:pos="5040"/><w:tab w:val="right" w:pos="' + (10080 + _DOCX_FOOTER_RIGHT_OUTDENT_TWIPS) + '"/></w:tabs>' : '';
        var labelRuns = label
          ? '<w:r>' + _DOCX_FOOTER_RPR + '<w:tab/></w:r><w:r>' + _DOCX_FOOTER_RPR + '<w:t xml:space="preserve">' + _docxEscapeXml(label) + '</w:t></w:r><w:r>' + _DOCX_FOOTER_RPR + '<w:tab/></w:r>'
          : '';
        var newHead = head.replace(/<w:pPr>(.*?)<w:jc /, '<w:pPr>$1' + tabs + '<w:spacing w:before="0" w:after="0" w:line="' + _DOCX_FOOTER_NUM_LINE_TWIPS + '" w:lineRule="exact"/><w:ind w:right="' + (-_DOCX_FOOTER_RIGHT_OUTDENT_TWIPS) + '"/><w:jc ');
        if (label) newHead = newHead.replace('<w:jc w:val="right"/>', '<w:jc w:val="left"/>');
        return newHead + labelRuns + _docxPageNOfMRuns(pageCount) + tail;
      },
    );
    // The empty paragraph after the page-number control: 1pt high, so the number stays at the bottom of the footer.
    next = next.replace(
      /(<\/w:sdt>)<w:p([^>]*)>(?:<w:pPr>.*?<\/w:pPr>)?<\/w:p>/,
      '$1<w:p$2><w:pPr><w:pStyle w:val="Footer"/><w:spacing w:before="0" w:after="0" w:line="' + _DOCX_FOOTER_TAIL_PARA_TWIPS + '" w:lineRule="exact"/></w:pPr></w:p>',
    );
    if (next !== xml) {
      zip.file(names[i], next);
      patched++;
    }
  }
  return patched;
}

/* ── Page budget model (U5 / RC-B, 2026-08-02) ───────────────────────────────
   Every number below is MEASURED, not assumed:

   - Page and margins come from the skeleton's own <w:sectPr> (verified by
     unzipping app/docx-skeleton.js and reading word/document.xml):
       w:pgSz  w=12240 h=15840
       w:pgMar top=639 bottom=1872 left=990 right=1170
     => usable BODY height = 15840 - 639 - 1872 = 13329 twips = 666.45pt (9.256in)
     => usable BODY width  = 12240 -  990 - 1170 = 10080 twips = 504pt (7.0in)
     These match the Client A baseline byte-for-byte (same pgSz/pgMar).

   - Letterhead lockup bottom edge: measured off the rendered letterhead,
     Templates\CSC Letterhead.pdf, rasterised at 72dpi (1px = 1pt) and scanned
     row-by-row for non-white ink. Ink bands found: y38-y108, y110-y144 (the
     logo/tagline/address lockup) and y714-y790 (the wave band footer art).
     So the lockup's bottom edge sits at y=145pt from the page top, and the
     wave band starts at y=714pt.

   - First-content top: the Client A baseline's own rendered page-1 title
     lands at y0 = 179.93pt (style spec §3, PDF-text-layer verified 2026-07-29),
     i.e. ~35pt clear below the lockup. That is the clearance this export must
     reproduce, so first content starts at 180pt from the page top.

   The old construct got there by copying Client A's TEN empty leading
   paragraphs (9 x 10.5pt + 1 x 18pt paragraph marks) and letting Word's own
   line-height model add up to the clearance. That is fragile (the total is a
   function of Arial's hhea metrics, which is why the register measured it as
   "~138pt of dead height" rather than a designed number) and it is ten
   paragraphs the page-budget model then has to guess the height of. Replaced
   by ONE paragraph with an EXACT line height (w:lineRule="exact"), which Word
   honours to the twip regardless of font metrics -- same clearance, one block,
   and a number the budget model knows exactly instead of estimating. */
var _DOCX_USABLE_HEIGHT_PT = (15840 - 639 - 1872) / 20; // 666.45
var _DOCX_CONTENT_WIDTH_TWIPS = 12240 - 990 - 1170; // 10080 (= 504pt)
var _DOCX_TOP_MARGIN_PT = 639 / 20; // 31.95
var _DOCX_LETTERHEAD_INK_BOTTOM_PT = 145; // measured, CSC Letterhead.pdf @72dpi
var _DOCX_FIRST_CONTENT_TOP_PT = 180; // Client A-measured title y0 179.93, rounded up
/* Height of the single page-1 spacer paragraph, in twips. */
var _DOCX_LETTERHEAD_SPACER_TWIPS = Math.round((_DOCX_FIRST_CONTENT_TOP_PT - _DOCX_TOP_MARGIN_PT) * 20); // 2961
/* A report (stamped tables) starts 152pt from the top: 7pt clear of the lockup, so the cover holds its charts. */
var _DOCX_LETTERHEAD_SPACER_COMPACT_TWIPS = Math.round((152 - _DOCX_TOP_MARGIN_PT) * 20);

/* Line-height factor -- CALIBRATED against the only Word-rendered ground truth
   available (Word itself must never be launched from here), NOT taken from
   Arial's metrics.

   Arial's own hhea box is (ascender 1854 + descender 434 + lineGap 67) / 2048
   = 1.1499 em, and using that number gets the wrong answer: it predicts the
   Client A baseline's 10-paragraph leading stack (9 marks at 10.5pt + 1 at
   18pt = 112.5pt of font size) at 129.4pt, which would put its page-1 title at
   y=161.3pt. Client A's ACTUAL Word render puts that title at y0=179.93pt
   (style spec §3, PDF text layer, measured 2026-07-29) -- 18.6pt lower.

   The reason is styles.xml: docDefaults sets w:eastAsia="MS Mincho", and no run
   this writer emits overrides w:eastAsia (it sets ascii/hAnsi/cs only). Word
   sizes a line box from every font that participates in it, East Asian
   included, and MS Mincho's box is (ascender 859 + descender 141 + lineGap 332)
   / upem 1024 = 1.3008 em -- taller than Arial's. Substituting 1.3008 predicts
   the stack at 146.3pt and the title glyph top at y=179.65pt against a measured
   179.93pt: within 0.3pt, versus 18.6pt out for the Arial-only figure.

   So 1.3008 is what Word actually does to these paragraphs. Anything that
   changes docDefaults' eastAsia font, or starts emitting w:eastAsia on runs,
   invalidates this constant -- re-derive it, do not nudge it. */
var _DOCX_LINE_HEIGHT_FACTOR = 1.3008;
/* Average advance width of Arial for mixed-case English running text, in em.
   Regular ~0.50em, bold ~0.53em (Arial/Arial Bold hmtx census over the ASCII
   printable range weighted by English letter frequency). Used only to count
   how many LINES a run of text wraps to -- a proxy, not a typesetter. */
var _DOCX_AVG_CHAR_EM = 0.5;
var _DOCX_AVG_CHAR_EM_BOLD = 0.53;
/* TableGrid's default per-side cell margin (w:tblCellMar left/right), twips. */
var _DOCX_CELL_MARGIN_TWIPS = 108;
/* Skeleton numbering.xml list indent (abstractNum 2 and 5 both use
   ind left=720/hanging=360, spec §6) -- narrows a list item's text column. */
var _DOCX_LIST_INDENT_TWIPS = 720;
/* Report tables (the quarterly report): 9pt text (the page size, never smaller), 50 twip side margins, 10 twip top and bottom. */
var _DOCX_REPORT_TABLE_HALFPT = 18;
var _DOCX_REPORT_CELL_SIDE_TWIPS = 50;
var _DOCX_REPORT_CELL_VERT_TWIPS = 10;

/**
 * Split a body-XML string into its TOP-LEVEL blocks (<w:p> and <w:tbl>),
 * depth-aware so a <w:tbl> nested inside a cell (flex-row layout tables can
 * contain one) is not mistaken for a sibling and a <w:p> inside a cell is
 * never emitted as a top-level block.
 *
 * The tag regex deliberately requires a word boundary after `p`/`tbl` so
 * <w:pPr>, <w:pStyle/>, <w:pageBreakBefore/>, <w:tblPr>, <w:tblGrid> and
 * <w:tblStyle/> never match (no word boundary between two word characters).
 * Returns [{type:'p'|'tbl', xml:string}].
 */
function _docxSplitTopLevelBlocks(xml) {
  var out = [];
  if (!xml) return out;
  var re = /<(\/?)w:(tbl|p)\b[^>]*?(\/?)>/g;
  var m;
  var cur = null;
  var start = -1;
  var tblDepth = 0;
  while ((m = re.exec(xml)) !== null) {
    var closing = m[1] === '/';
    var name = m[2];
    var selfClosing = m[3] === '/';
    if (cur === null) {
      if (closing) continue; // stray close tag -- ignore
      start = m.index;
      if (selfClosing) {
        out.push({ type: name, xml: xml.slice(start, re.lastIndex) });
        continue;
      }
      cur = name;
      tblDepth = name === 'tbl' ? 1 : 0;
    } else if (cur === 'tbl') {
      if (name !== 'tbl') continue;
      if (selfClosing) continue;
      tblDepth += closing ? -1 : 1;
      if (tblDepth === 0) {
        out.push({ type: 'tbl', xml: xml.slice(start, re.lastIndex) });
        cur = null;
      }
    } else if (name === 'p' && closing) {
      out.push({ type: 'p', xml: xml.slice(start, re.lastIndex) });
      cur = null;
    }
  }
  return out;
}

/** Depth-aware child scanner: collect every `childTag` element sitting at
 * depth 1 inside `xml`, skipping any nested `nestTag` subtree. Used for rows
 * within a table (nestTag 'tbl') and cells within a row (nestTag 'tbl'). */
function _docxCollectDirect(xml, childTag, nestTag) {
  var out = [];
  var re = new RegExp('<(/?)w:(' + childTag + '|' + nestTag + ')\\b[^>]*?(/?)>', 'g');
  var m;
  var nest = 0;
  var start = -1;
  var open = 0;
  while ((m = re.exec(xml)) !== null) {
    var closing = m[1] === '/';
    var name = m[2];
    var selfClosing = m[3] === '/';
    if (selfClosing) continue;
    if (name === nestTag) {
      // Only count nesting once we are INSIDE a collected child; the outer
      // element itself (the table wrapping the rows) is stripped by the caller.
      nest += closing ? -1 : 1;
      continue;
    }
    if (nest > 0) continue;
    if (!closing) {
      if (open === 0) start = m.index;
      open++;
    } else {
      open--;
      if (open === 0 && start >= 0) {
        out.push(xml.slice(start, re.lastIndex));
        start = -1;
      }
    }
  }
  return out;
}

/** Estimated rendered height, in points, of ONE <w:p>. availWidthTwips is the
 * text column it wraps inside (body width, or a table cell's inner width). */
function _docxEstimateParagraphHeightPt(pXml, availWidthTwips) {
  var before = 0;
  var after = 0;
  var exactLineTwips = null;
  var sp = /<w:spacing\b([^>]*)\/>/.exec(pXml);
  if (sp) {
    var mb = /w:before="(\d+)"/.exec(sp[1]);
    if (mb) before = Number(mb[1]) / 20;
    var ma = /w:after="(\d+)"/.exec(sp[1]);
    if (ma) after = Number(ma[1]) / 20;
    var mrule = /w:lineRule="(\w+)"/.exec(sp[1]);
    var mline = /w:line="(\d+)"/.exec(sp[1]);
    if (mline && mrule && mrule[1] === 'exact') exactLineTwips = Number(mline[1]);
  }

  var avail = availWidthTwips;
  var ind = /<w:ind\b([^>]*)\/>/.exec(pXml);
  if (ind) {
    var il = /w:left="(\d+)"/.exec(ind[1]);
    if (il) avail -= Number(il[1]);
    var ir = /w:right="(\d+)"/.exec(ind[1]);
    if (ir) avail -= Number(ir[1]);
  } else if (/<w:numPr>/.test(pXml)) {
    avail -= _DOCX_LIST_INDENT_TWIPS;
  }
  if (avail < 360) avail = 360;
  var availPt = avail / 20;

  if (exactLineTwips != null) return before + exactLineTwips / 20 + after;

  // Runs only -- everything after the paragraph properties block.
  var pPrEnd = pXml.indexOf('</w:pPr>');
  var body = pPrEnd === -1 ? pXml : pXml.slice(pPrEnd + 8);

  var maxSizePt = 0;
  var imageHeightPt = 0;
  var segments = [0]; // advance width, in points, per forced-break segment
  var runRe = /<w:r>([\s\S]*?)<\/w:r>/g;
  var rm;
  while ((rm = runRe.exec(body)) !== null) {
    var runXml = rm[1];
    var szM = /<w:sz w:val="(\d+)"\/>/.exec(runXml);
    var sizePt = szM ? Number(szM[1]) / 2 : 10.5;
    if (sizePt > maxSizePt) maxSizePt = sizePt;
    var em = /<w:b\/>/.test(runXml) ? _DOCX_AVG_CHAR_EM_BOLD : _DOCX_AVG_CHAR_EM;

    var exM = /<wp:extent\b[^>]*cy="(\d+)"/.exec(runXml);
    if (exM) imageHeightPt += (Number(exM[1]) / 914400) * 72;

    // Walk text and <w:br/> in document order so a forced break starts a new
    // segment (a page break is NOT a line break -- it is handled by the caller).
    var partRe = /<w:t[^>]*>([\s\S]*?)<\/w:t>|<w:br\s*\/>|<w:br(?![^>]*w:type)[^>]*\/>/g;
    var pm;
    while ((pm = partRe.exec(runXml)) !== null) {
      if (pm[1] !== undefined) {
        segments[segments.length - 1] += pm[1].length * sizePt * em;
      } else {
        segments.push(0);
      }
    }
  }

  if (!maxSizePt) {
    // Empty paragraph: its height comes from the paragraph MARK's rPr.
    var markM = /<w:rPr>[\s\S]*?<w:sz w:val="(\d+)"\/>/.exec(pXml);
    maxSizePt = markM ? Number(markM[1]) / 2 : 10.5;
  }
  var lineHeightPt = maxSizePt * _DOCX_LINE_HEIGHT_FACTOR;

  var lines = 0;
  for (var s = 0; s < segments.length; s++) {
    lines += Math.max(1, Math.ceil(segments[s] / availPt));
  }
  if (!lines) lines = 1;

  return before + Math.max(lines * lineHeightPt, imageHeightPt) + after;
}

/** Estimated rendered height, in points, of ONE <w:tbl>. */
function _docxEstimateTableHeightPt(tblXml, availWidthTwips) {
  var cols = [];
  var g = /<w:tblGrid>([\s\S]*?)<\/w:tblGrid>/.exec(tblXml);
  if (g) {
    var cre = /<w:gridCol w:w="(\d+)"\/>/g;
    var cm;
    while ((cm = cre.exec(g[1])) !== null) cols.push(Number(cm[1]));
  }
  var gridTotal = cols.reduce(function (a, b) {
    return a + b;
  }, 0);
  var scale = gridTotal > availWidthTwips && gridTotal > 0 ? availWidthTwips / gridTotal : 1;

  // Strip the table's own opening/closing tag so nesting inside cells counts correctly.
  var inner = tblXml.replace(/^<w:tbl\b[^>]*>/, '').replace(/<\/w:tbl>$/, '');
  var rows = _docxCollectDirect(inner, 'tr', 'tbl');
  var total = 0;
  for (var r = 0; r < rows.length; r++) {
    var rowInner = rows[r].replace(/^<w:tr\b[^>]*>/, '').replace(/<\/w:tr>$/, '');
    var cells = _docxCollectDirect(rowInner, 'tc', 'tbl');
    var rowHeight = 0;
    var colCursor = 0;
    for (var c = 0; c < cells.length; c++) {
      var cellXml = cells[c];
      var span = 1;
      var gsM = /<w:gridSpan w:val="(\d+)"\/>/.exec(cellXml);
      if (gsM) span = Number(gsM[1]);
      var widthTwips = 0;
      var wM = /<w:tcW w:w="(\d+)"/.exec(cellXml);
      if (wM && Number(wM[1]) > 0) {
        widthTwips = Number(wM[1]) * span;
      } else {
        for (var k = 0; k < span; k++) widthTwips += cols[colCursor + k] || 0;
      }
      colCursor += span;
      var cellAvail = Math.max(360, Math.round(widthTwips * scale) - 2 * _DOCX_CELL_MARGIN_TWIPS);
      var cellInner = cellXml.replace(/^<w:tc\b[^>]*>/, '').replace(/<\/w:tc>$/, '');
      var cellHeight = 0;
      var blocks = _docxSplitTopLevelBlocks(cellInner);
      for (var b = 0; b < blocks.length; b++) {
        cellHeight +=
          blocks[b].type === 'tbl'
            ? _docxEstimateTableHeightPt(blocks[b].xml, cellAvail)
            : _docxEstimateParagraphHeightPt(blocks[b].xml, cellAvail);
      }
      if (cellHeight > rowHeight) rowHeight = cellHeight;
    }
    total += rowHeight + 1; // ~1pt for the row's 0.5pt TableGrid borders
  }
  return total;
}

/** Estimated rendered height, in points, of a run of body XML (any mix of
 * top-level <w:p>/<w:tbl>), against the real body column width. */
function _docxEstimateBodyHeightPt(xml, availWidthTwips) {
  var avail = availWidthTwips || _DOCX_CONTENT_WIDTH_TWIPS;
  var blocks = _docxSplitTopLevelBlocks(xml);
  var total = 0;
  for (var i = 0; i < blocks.length; i++) {
    total +=
      blocks[i].type === 'tbl'
        ? _docxEstimateTableHeightPt(blocks[i].xml, avail)
        : _docxEstimateParagraphHeightPt(blocks[i].xml, avail);
  }
  return total;
}

/**
 * Splice <w:pageBreakBefore/> into the FIRST paragraph of a block, so the
 * block starts a new physical page WITHOUT introducing a paragraph of its own.
 *
 * For a <w:p> that is the paragraph's own pPr. For a <w:tbl> the first
 * <w:pPr> in document order belongs to the first paragraph of the first cell,
 * which is exactly where Word itself puts a "page break before" applied to a
 * table. Either way, zero extra blocks are added -- which is the whole point
 * (see _docxTranslatePages for the blank-page mechanism this replaces).
 *
 * Inserted after <w:pPr> and after a <w:pStyle/> if present, which is the
 * schema's CT_PPr order (pStyle, keepNext, keepLines, pageBreakBefore, ...).
 */
function _docxApplyPageBreakBefore(blockXml) {
  if (!blockXml || /<w:pageBreakBefore\/>/.test(blockXml)) return blockXml;
  var re = /<w:pPr>(<w:pStyle w:val="[^"]*"\/>)?(<w:keepNext\/>)?/;
  if (re.test(blockXml)) {
    return blockXml.replace(re, function (whole) {
      return whole + '<w:pageBreakBefore/>';
    });
  }
  // No pPr anywhere (a bare <w:p> with runs only) -- give the first paragraph one.
  if (/^<w:p\b[^>]*>/.test(blockXml)) {
    return blockXml.replace(/^(<w:p\b[^>]*>)/, '$1<w:pPr><w:pageBreakBefore/></w:pPr>');
  }
  return blockXml;
}

/* ── Assembly ─────────────────────────────────────────────────────────────── */

/** Decode a base64 string (e.g. CSC_DOCX_SKELETON_B64) into a Uint8Array. */
function _docxBase64ToUint8Array(b64) {
  var binaryStr = atob(b64);
  var len = binaryStr.length;
  var bytes = new Uint8Array(len);
  for (var i = 0; i < len; i++) bytes[i] = binaryStr.charCodeAt(i);
  return bytes;
}

/**
 * Splice generated body XML into the CSC skeleton (app/docx-skeleton.js) via
 * JSZip, and produce a downloadable .docx Blob.
 *
 * documentXml MUST be the BODY CONTENT ONLY -- a sequence of <w:p>/<w:tbl>
 * elements -- with NO <w:sectPr> and no <w:document>/<w:body> wrapper. This
 * function locates the skeleton's own <w:sectPr>...</w:sectPr> (the block
 * carrying the real page margins and header/footer references, spec §1) and
 * everything before/after it VERBATIM from the skeleton's actual
 * word/document.xml, splicing documentXml in between <w:body> and that
 * sectPr. This guarantees the chrome (margins, headerReference,
 * footerReference) can never be silently dropped by a caller replacing the
 * body wholesale -- there is no code path that constructs a document.xml
 * without going through the skeleton's own preserved tail.
 *
 * opts:
 *   filename  string -- default 'document.docx'
 *   download  bool   -- default true; trigger a browser download
 *   images    array of {bytes: Uint8Array, extension: string, mediaIndex: number}
 *             -- pre-registered via _docxEmbedImage before this call if the
 *             documentXml already references their rIds via _docxImageRun
 *   numIds    array of {numId: number, abstractNumId: number} -- fresh list-
 *             numbering instances (see _docxTranslatePages()'s return value)
 *             that documentXml's <w:numPr> elements already reference;
 *             spliced into word/numbering.xml via _docxSpliceNumbering
 *
 * Returns the generated Blob.
 */
async function _docxAssemble(documentXml, opts) {
  opts = opts || {};
  await chLoadLib('jszip'); // Matt 2026-11-19 d184cc83: load on first use
  if (typeof CSC_DOCX_SKELETON_B64 === 'undefined')
    throw new Error('_docxAssemble: CSC_DOCX_SKELETON_B64 is not loaded (app/docx-skeleton.js)');

  var skeletonBytes = _docxBase64ToUint8Array(CSC_DOCX_SKELETON_B64);
  var zip = await JSZip.loadAsync(skeletonBytes);

  var skeletonDocXml = await zip.file('word/document.xml').async('string');

  var bodyOpenTag = '<w:body>';
  var bodyOpenIdx = skeletonDocXml.indexOf(bodyOpenTag);
  var sectPrIdx = skeletonDocXml.indexOf('<w:sectPr');
  if (bodyOpenIdx === -1 || sectPrIdx === -1) {
    throw new Error('_docxAssemble: skeleton word/document.xml missing <w:body> or <w:sectPr> -- cannot safely splice');
  }

  var head = skeletonDocXml.slice(0, bodyOpenIdx + bodyOpenTag.length); // ...<w:document ...><w:body>
  var tail = skeletonDocXml.slice(sectPrIdx).replace(/(<w:pgMar[^>]*?w:footer=")\d+"/, '$1' + _DOCX_FOOTER_DISTANCE_TWIPS + '"'); // <w:sectPr ...>...</w:sectPr></w:body></w:document>  -- the skeleton section, footer distance set

  // Page-1 letterhead clearance (spec §1 / plan Part A).
  //
  // The skeleton (CSC Letterhead.docx) carries TEN empty leading <w:p>
  // paragraphs between <w:body> and <w:sectPr>, all Arial 10.5pt
  // (w:sz/w:szCs=21) -- a verbatim copy of the Client A baseline's own
  // construct. They exist ONLY to push body content below the full-page
  // letterhead's logo lockup on page 1; the page's own top margin (639 twips
  // = 31.95pt) ends well above the lockup and clears nothing on its own.
  // (An earlier build discarded them entirely and body content collided with
  // the logo/tagline/address block -- that regression must not come back.)
  //
  // U5 / RC-B, 2026-08-02: those ten paragraphs are replaced by ONE spacer
  // paragraph of EXACT height. Reasons, in order:
  //   1. Ten empty paragraphs' combined height is whatever Word's line-height
  //      model makes it -- a function of Arial's hhea metrics, not a designed
  //      number. The 2026-08-02 defect register measured it as "~138pt of
  //      dead height" precisely because nothing in the file states it.
  //      w:lineRule="exact" states it, and Word honours it to the twip.
  //   2. The page-budget model below (_docxEstimateBodyHeightPt) has to know
  //      how much of page 1 is already spent. One exact number is knowable;
  //      ten inherited line boxes are a guess.
  //   3. Ten paragraph marks is nine more blocks than the document needs.
  //
  // The height is MEASURED, not chosen: the letterhead lockup's ink bottom
  // edge sits at y=145pt (Templates\CSC Letterhead.pdf rasterised at 72dpi,
  // ink bands y38-y108 and y110-y144), and the Client A baseline's rendered
  // page-1 title lands at y0=179.93pt -- ~35pt clear below the lockup. So
  // first content starts 180pt from the page top, and the spacer is
  // 180 - 31.95 = 148.05pt = 2961 twips. See the page-budget block above.
  var leadingParasXml =
    '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="' +
    (opts.compactLetterhead ? _DOCX_LETTERHEAD_SPACER_COMPACT_TWIPS : _DOCX_LETTERHEAD_SPACER_TWIPS) +
    '" w:lineRule="exact"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>' +
    '<w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr></w:pPr></w:p>';

  // D-07(a): a <w:body> may not END with a table -- the OOXML schema requires
  // a final <w:p> after a body-ending <w:tbl>, and Word silently auto-inserts
  // one when it is missing. That auto-inserted paragraph mark is unbudgeted:
  // when the last table already reaches the bottom margin it lands on a fresh
  // sheet and produces a BLANK FINAL PAGE. The Audit's document.xml shipped
  // ending "</w:tbl><w:sectPr>" for exactly this reason. Emit the paragraph
  // ourselves, with zero spacing and no runs, so it is both schema-valid and
  // as short as a paragraph can be.
  var bodyXml = documentXml || '';
  if (/<\/w:tbl>\s*$/.test(bodyXml)) {
    bodyXml += '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:p>';
  }

  var fullDocXml = head + leadingParasXml + bodyXml + tail;
  zip.file('word/document.xml', fullDocXml);

  if (Array.isArray(opts.images)) {
    for (var i = 0; i < opts.images.length; i++) {
      var img = opts.images[i];
      await _docxEmbedImage(zip, img.bytes, img.extension, img.mediaIndex);
    }
  }

  if (Array.isArray(opts.numIds) && opts.numIds.length) {
    await _docxSpliceNumbering(zip, opts.numIds);
  }

  // "Page N of M" in every footer part (Matt, 2026-08-03). Unconditional and
  // applied here rather than in the skeleton asset so the skeleton stays a
  // verbatim record of its two source templates. See the function's comment for
  // why this deliberately diverges from the Client A footer.
  await _docxApplyPageNumberFooters(zip, opts.pageCount, opts.footerLabel);
  if (opts.headerText) await _docxApplyHeaderText(zip, opts.headerText);

  // The skeleton has Heading 1 and Heading 3 but no Heading 2: add it (Arial, keep with next, outline level 2).
  var stylesXml = await zip.file('word/styles.xml').async('string');
  if (stylesXml.indexOf('w:styleId="Heading2"') === -1) {
    var h2Style =
      '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>' +
      '<w:uiPriority w:val="9"/><w:unhideWhenUsed/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/>' +
      '<w:spacing w:before="240" w:after="120" w:line="276" w:lineRule="auto"/><w:outlineLvl w:val="1"/></w:pPr>' +
      '<w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="26"/><w:szCs w:val="26"/><w:lang w:val="en"/></w:rPr></w:style>';
    zip.file('word/styles.xml', stylesXml.replace('</w:styles>', h2Style + '</w:styles>'));
  }

  var blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });

  if (opts.download !== false && typeof document !== 'undefined') {
    var filename = opts.filename || 'document.docx';
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  return blob;
}

/* ── DOM -> OOXML translator (Step 5) ─────────────────────────────────────
   Plan: AI/_context/plans/word-export-rebuild-2026-07-30.md Part D Step 5
   (lines 295-304) + Part E (lines 355-368).

   2026-07-31 spec deviation, Matt-authorized: H1 stays the spec §4d 18pt
   page-title size; H2-H6 get a NEW 13pt section-heading size the measured
   Client A baseline does not contain (spec §4b census found only 10.5pt
   body + 18pt titles). See _DOCX_HEADING_SIZE_SECTION below for the full
   rationale and the exact complaint this closes.

   Walks `.rpt-page` clones (or any DOM container) and produces the BODY XML
   _docxAssemble() expects, using ONLY the Step 3 primitive builders above --
   this file still knows nothing about report content, pricing, or client
   data; it only knows how to read a closed HTML vocabulary and turn it into
   OOXML.

   Closed element vocabulary (plan Part B, line 182-185):
     div / p / h1-h6 / span / strong / em / table / tr / td / th / ul / ol /
     li / img -- plus the data-word-indent hint attribute (spec §4e, Agreement
     clause sub-levels). Anything outside this vocabulary is walked
     defensively via _docxTranslateBlockChildren() (ALL childNodes visited,
     elements AND text -- not just el.children, which the DOM defines as
     elements only -- so loose text sitting directly at a block position is
     turned into its own paragraph instead of silently vanishing) but the
     unknown tag itself never emits XML. Corrected 2026-07-31: this comment
     used to claim "children still visited, so content is never silently
     dropped" while the code underneath walked el.children (elements only)
     in three places (this branch, a DIV-with-block-children container, and
     the page-root iteration) -- the claim was false and loose text between
     block siblings was in fact dropped; verified by adversarial fixture
     render (zero occurrences of the injected loose-text markers in the
     generated XML / rendered PDF).

   Indentation policy (Step 5, plan line 298-301): body paragraphs get NO
   w:ind -- the skeleton's real page margins (spec §1) do the work now, which
   is what retires the old `_insetChildren` px-simulation entirely. Only an
   element explicitly carrying `data-word-indent="1"|"2"|"3"` gets
   `w:ind left=1080/1440/1800 firstLine=360` (spec §4e values, Agreement
   clause sub-levels).

   Spacing policy (Part E, line 359-365) is enforced by which _docx* builder
   each shape below calls, not re-stated per call: body paragraphs
   w:after=240 (_docxParagraph default), headings w:before=240/w:after=120
   (set explicitly here), list items w:after=40 (_docxListItem-style
   default), table-cell paragraphs w:after=0 (_docxTableCell default).

   <ul> -> a freshly allocated w:numId per list instance, referencing the
   skeleton's abstractNumId 2 (bullet, Symbol glyph, ind left=720/
   hanging=360 -- spec §6, confirmed against the actual skeleton package).
   <ol> -> a freshly allocated w:numId per list instance, referencing
   abstractNumId 5 (decimal, ind left=720/hanging=360). "Freshly allocated
   per instance" (not the skeleton's own fixed numId 6/4) because Word's
   numbering engine shares a running counter across every w:num that points
   at the same w:abstractNum UNLESS each instance carries its own
   w:lvlOverride/w:startOverride -- see _docxSpliceNumbering.

   Known, documented gaps (not silently glossed over):
     - <img> is only embedded when its `src` is a `data:image/...;base64,...`
       URI (decoded synchronously, no network fetch). A non-data-URL <img> is
       skipped with a console.warn and omitted from output -- report content
       does not currently emit non-data-URL <img> src values in the .rpt-page
       markup this translator targets (letterhead art lives in the skeleton's
       own header parts, not in .rpt-page body markup).
     - Per-<td>/<th> `width:N%` (construct D's *table-cell* variant, e.g. the
       ASHRAE 36 Sequences table) is NOT derived here -- only <colgroup><col
       style="width:N%"> is. Per-cell width derivation, the flex/SVG shape
       mapping (constructs A/B/C/E from the Step 4 inventory), and
       w:tblHeader-on-long-tables are explicitly Step 6/7/8 concerns per the
       plan's own Part D breakdown, not this step's.
     - HTML whitespace collapsing is approximate: a text node that is entirely
       whitespace collapses to a single space (mirrors normal inline HTML
       rendering) rather than implementing the full CSS whitespace/formatting-
       context algorithm.
   ─────────────────────────────────────────────────────────────────────────── */

/* Skeleton numbering.xml abstractNum IDs (verified 2026-07-31 by unzipping
   the actual skeleton package, not assumed from the Step 3 comments alone):
     abstractNumId 2 -> bullet, Symbol glyph, ind left=720/hanging=360 (spec §6)
     abstractNumId 5 -> decimal,             ind left=720/hanging=360
   The skeleton's own fixed w:num instances (numId 6->abstractNum2,
   numId 4->abstractNum5) are NOT reused directly by the translator -- found
   2026-07-31 via a fixture render, in TWO stages:
     (1) two unrelated <ol> elements sharing the literal numId=4 constant
         made Word treat them as ONE continuous list instance (the second
         list's counter continued "2." instead of restarting "1.").
     (2) switching to a FRESH w:numId per list (still pointing at the same
         w:abstractNumId=5, no override) did NOT fix it -- Word's numbering
         engine shares a running counter across every w:num that references
         the SAME w:abstractNum unless each w:num explicitly overrides it.
         The actual, confirmed-by-render fix is (2) PLUS an explicit
         <w:lvlOverride><w:startOverride w:val="1"/></w:lvlOverride> on
         every newly allocated w:num, at the exact ilvl that list starts at
         -- see _docxSpliceNumbering. */
var _DOCX_ABSTRACTNUM_BULLET = 2;
var _DOCX_ABSTRACTNUM_DECIMAL = 5;
/* First dynamically-allocated numId -- past the skeleton's own fixed 1-6. */
var _DOCX_NUMID_ALLOC_START = 1000;

/** Allocate a fresh w:numId bound to abstractNumId at the given ilvl,
 * recorded on ctx for _docxSpliceNumbering to inject into
 * word/numbering.xml (with a startOverride at that ilvl, forcing a genuine
 * restart -- see the comment above) at assembly time. Every <ul>/<ol>
 * element (top-level OR nested) gets its own call. */
function _docxAllocNumId(ctx, abstractNumId, ilvl) {
  var numId = ctx.nextNumId++;
  ctx.numAllocations.push({ numId: numId, abstractNumId: abstractNumId, ilvl: ilvl || 0 });
  return numId;
}

/* Agreement clause sub-level indentation (spec §4e measured values). */
var _DOCX_INDENT_LEVELS = { 1: 1080, 2: 1440, 3: 1800 };
var _DOCX_INDENT_FIRSTLINE = 360;

/* Heading sizes (half-points). H1 = the spec §4b/§4d measured 18pt
   page/section title (w:sz=36), used AS-IS, unchanged from the baseline.
   H2-H6 = a size the Client A baseline does NOT contain -- spec §4b's own
   census found only two body sizes in the whole document (10.5pt dominant
   body, 18pt titles; §4b line 230: "No other paragraph/heading sizes exist
   in the body"). Matt reviewed the v731 documents 2026-07-31 and reported
   "headers are the same text size as the rest of the text" -- there is no
   intermediate size to inherit, which is the root cause. Matt authorized
   (2026-07-31) a THIRD level, 13pt (w:sz=26), Arial, NOT bold (larger font
   only -- no added weight was requested), for section headings below the
   page title.
   ** DELIBERATE DEVIATION FROM THE MEASURED CLIENT A BASELINE, AUTHORIZED
   BY MATT 2026-07-31. This is an addition (H1's 18pt title size is kept
   as-is), not a replacement of any measured value. ** */
var _DOCX_HEADING_SIZE_H1 = 36; // 18pt -- spec §4d, unchanged baseline value
var _DOCX_HEADING_SIZE_SECTION = 26; // 13pt -- NEW, not in the baseline, Matt-authorized 2026-07-31

/* Word Export Rebuild plan Step 7 (Part D lines 313-319): gauge <svg> (ring/dial) has no
   OOXML equivalent -- decided, not re-opened (dispatch's "Gauges" section). Render the
   percentage baked into the svg's own <text> element as bold text at this size (14pt,
   between the 10.5pt body default and the 18pt page title -- prominent without competing
   with H1) plus the sibling label div, which the existing generic DIV-container/leaf-
   paragraph path already carries through unchanged. */
var _DOCX_GAUGE_PCT_SIZE = 28; // 14pt

var _DOCX_HEADING_TAGS = { H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1 };
var _DOCX_BLOCK_TAGS = Object.assign({ DIV: 1, P: 1, TABLE: 1, UL: 1, OL: 1 }, _DOCX_HEADING_TAGS);
var _DOCX_INLINE_TAGS = { SPAN: 1, STRONG: 1, B: 1, EM: 1, I: 1, U: 1, SUP: 1, BR: 1 };

/** px -> half-points: px * 0.75 = pt, pt * 2 = half-points, so px * 1.5. */
function _docxPxToHalfPt(pxValue) {
  var n = parseFloat(pxValue);
  if (!n || isNaN(n)) return null;
  return Math.round(n * 1.5);
}

/** px -> twips: 1px @96dpi = 1/96in = 1440/96 = 15 twips. */
function _docxPxToTwips(pxValue) {
  var n = parseFloat(pxValue);
  if (!n || isNaN(n)) return null;
  return Math.round(n * 15);
}

/**
 * Resolve a `var(--name)` / `var(--name, fallback)` CSS value to its literal computed value,
 * reading the custom property from the LIVE document's :root (document.documentElement) -- not
 * from getComputedStyle() on the element that actually carries the var() reference. Non-var()
 * input (a plain hex/rgb string, or anything _docxCssColorToHex already understands) passes
 * through completely unchanged.
 *
 * WHY resolve against document.documentElement and not the source element: exportReportToDocx()
 * (app/report-engine.js) always hands _docxTranslatePages() a DETACHED clone --
 * `pageEl.cloneNode(true)`, never appended to the document -- so it can strip chrome selectors
 * before translation without touching the live preview. Measured 2026-08-02 via a real headless
 * Chromium render: `getComputedStyle(detachedClone).color` returns `''` (empty) for every
 * property, custom properties included -- there is no cascade/rendering to resolve against for a
 * node with no document tree. `el.style.color` (the CSSOM inline-style accessor this file
 * previously read) does NOT resolve var() either -- it returns the literal, unresolved
 * `"var(--rpt-blue)"` string verbatim, confirmed by the same render (this is what let every
 * `color:var(--x)` in report markup fall through _docxCssColorToHex's hex/rgb regexes and get
 * silently dropped, leaving fmt.color unset -> Word's default black run color -- the reported
 * defect: the ASHRAE 36 Audit Report and Service Proposal cover titles measured 000000 instead of
 * the brand blue their own markup specifies).
 *
 * The fix: `document.documentElement` is the ORIGINAL, connected, rendered root (never the
 * detached clone), and every one of this report engine's custom properties is declared at true
 * `:root` scope (energy-department.html #report-styles block, confirmed by reading the block
 * directly) -- so `getComputedStyle(document.documentElement).getPropertyValue(name)` reliably
 * returns the resolved value regardless of which detached subtree references it. This mirrors an
 * existing, already-proven pattern elsewhere in this codebase for the identical class of problem
 * (app/report-engine.js `_rptGeometry()` reads page-geometry custom properties the same way;
 * app/bas-alarms.js and app/site-functions.js do the same for their own CSS tokens) rather than
 * inventing a new technique -- deliberately NOT a regex-based resolver over the raw
 * stylesheet TEXT, which would require this file to know the `#report-styles` selector/element id -- something this file
 * is explicitly documented (top-of-file comment) never to know about report content.
 *
 * Deliberately does NOT hardcode any resolved hex value -- a future edit to a --rpt-* token in
 * energy-department.html's #report-styles block flows through automatically, same as every other
 * consumer of that token.
 *
 * Memoized per _docxTranslatePages() call (ctx._cssVarCache, reset at that entry point) since a
 * handful of --rpt-* tokens repeat across hundreds of runs in a real report (e.g. --rpt-blue
 * alone appears in dozens of inline styles across a single Audit Report render) -- avoids a
 * repeat getComputedStyle() call for the same token name.
 */
function _docxResolveCssVarColor(value, ctx) {
  if (!value) return value;
  var m = /^var\(\s*(--[a-zA-Z0-9-]+)\s*(?:,\s*(.+))?\)$/.exec(String(value).trim());
  if (!m) return value; // not a var() reference -- pass through unchanged
  var name = m[1];
  var fallback = m[2] != null ? m[2].trim() : null;
  var cache = ctx && ctx._cssVarCache;
  if (cache && Object.prototype.hasOwnProperty.call(cache, name)) {
    return cache[name] != null ? cache[name] : fallback;
  }
  var resolved = null;
  if (typeof document !== 'undefined' && document.documentElement && typeof getComputedStyle === 'function') {
    var raw = getComputedStyle(document.documentElement).getPropertyValue(name);
    if (raw && raw.trim()) resolved = raw.trim();
  }
  if (cache) cache[name] = resolved;
  return resolved != null ? resolved : fallback;
}

/** '#rrggbb' or 'rgb(r,g,b)'/'rgba(r,g,b,a)' -> 'RRGGBB' (no '#'), else null. */
function _docxCssColorToHex(cssColor) {
  if (!cssColor) return null;
  var m = /^#([0-9a-fA-F]{6})$/.exec(String(cssColor).trim());
  if (m) return m[1].toUpperCase();
  m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(cssColor);
  if (m) {
    return [1, 2, 3]
      .map(function (i) {
        var v = Math.max(0, Math.min(255, parseInt(m[i], 10))).toString(16);
        return v.length < 2 ? '0' + v : v;
      })
      .join('')
      .toUpperCase();
  }
  return null;
}

/** data-word-indent="1"|"2"|"3" -> {indLeft, indFirstLine}, else {} (no w:ind -- body-paragraph default). */
function _docxResolveIndentHint(value) {
  if (value == null || value === '') return {};
  // a 1/4 in left indent; wrapped lines 0.2 in further in (hanging indent) (Audit Report opportunities, Matt 2026-11-19)
  if (value === 'q') return { indLeft: 648, indHanging: 288 };
  var left = _DOCX_INDENT_LEVELS[parseInt(value, 10)];
  if (left == null) return {};
  return { indLeft: left, indFirstLine: _DOCX_INDENT_FIRSTLINE };
}

/** True if el has at least one child ELEMENT that is itself block-level --
 * used to decide whether a <div> is a paragraph-like text leaf (no block
 * children -- collect its own runs) or a pure layout container (has block
 * children -- recurse, emit nothing of its own). */
function _docxHasBlockChild(el) {
  for (var i = 0; i < el.children.length; i++) {
    if (_DOCX_BLOCK_TAGS[el.children[i].tagName]) return true;
  }
  return false;
}

/** True if el's OWN inline `style` attribute declares `display:flex` (Word
 * Export Rebuild plan Step 4 inventory construct C candidate). Checks the
 * raw attribute string, not the live CSSOM, so this is independent of
 * whether stylesheet rules have been applied to the clone being translated.
 * Deliberately does NOT match class-driven flex (e.g. `.rpt-int-hdr`) --
 * per the Step 4 inventory only 1 of 18 declared flex classes is ever used
 * by these 3 documents' bodies, and it is a different (already
 * content-preserving) shape than the tile/gauge row this function targets;
 * scoping to inline style keeps this rule exact instead of overreaching. */
function _docxIsFlexRow(el) {
  var style = (el.getAttribute && el.getAttribute('style')) || '';
  return /display\s*:\s*flex/i.test(style) && !/flex-direction\s*:\s*column/i.test(style);
}

/**
 * Register a <img src="data:..."> element's bytes as a to-be-embedded image
 * (ctx.images, consumed by the caller via _docxAssemble's opts.images) and
 * return the <w:r>...</w:r> image run XML referencing its relationship id.
 * Returns null (and console.warn's) for any non-data-URL src -- see the
 * "known gaps" note above this section.
 */
function _docxRegisterImage(el, ctx) {
  var src = el.getAttribute('src') || '';
  var m = /^data:image\/(png|jpe?g|gif);base64,(.+)$/i.exec(src);
  if (!m) {
    if (typeof console !== 'undefined' && console.warn) {
      console.warn(
        '_docxTranslatePage: skipping <img> with non-data-URL src (Step 5 only embeds data: URLs synchronously): ' +
          src.slice(0, 80),
      );
    }
    return null;
  }
  var ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
  var bytes = _docxBase64ToUint8Array(m[2]);
  var mediaIndex = ctx.imageCounter++;
  ctx.images.push({ bytes: bytes, extension: ext, mediaIndex: mediaIndex });
  var rId = _docxImageRelId(mediaIndex);

  var widthPx = parseFloat(el.style && el.style.width) || parseFloat(el.getAttribute('width')) || el.naturalWidth || 96;
  var heightPx =
    parseFloat(el.style && el.style.height) || parseFloat(el.getAttribute('height')) || el.naturalHeight || 96;
  var widthTwips = _docxPxToTwips(widthPx) || 1440;
  var heightTwips = _docxPxToTwips(heightPx) || 1440;
  // A picture never runs past the right margin: wider than the text area, it shrinks with its proportions kept.
  if (widthTwips > _DOCX_CONTENT_WIDTH_TWIPS) {
    heightTwips = Math.round((heightTwips * _DOCX_CONTENT_WIDTH_TWIPS) / widthTwips);
    widthTwips = _DOCX_CONTENT_WIDTH_TWIPS;
  }

  // docPrId MUST be unique per drawing object in the document. _docxImageRun defaults it to 1,
  // which was harmless while no document embedded more than one body image — the Audit cover's
  // three gauge rings (R2, 2026-08-03) are the first case that does, and three <wp:docPr id="1">
  // in one document.xml is exactly the kind of duplicate non-visual-drawing id Word can answer
  // with an "unreadable content" repair prompt. mediaIndex is already unique and starts at 100,
  // clear of the skeleton's own header drawing ids (measured: header2 uses 26, header3 uses 27).
  return _docxImageRun(rId, widthTwips, heightTwips, {
    altText: el.getAttribute('alt') || undefined,
    docPrId: mediaIndex,
  });
}

/** Block-level <img> -> its own paragraph (body spacing, w:after=240).
 * Docx item 2 (2026-08-03): honors ctx._flexCellAlign (the flex-row/table-cell forced alignment)
 * so a gauge PNG inside a centered flex-row cell is centered like the text around it — before
 * this, the picture paragraph carried no w:jc and sat left in its cell. */
function _docxTranslateImage(el, ctx) {
  var runXml = _docxRegisterImage(el, ctx);
  if (!runXml) return null;
  var isVisual = el.getAttribute('data-dx-visual') === '1'; // a picture of a layout block: centered, tight spacing
  // A picture in a centered block (a report figure) is centered as on the PDF page.
  var par = el.parentNode;
  var parAlign = par && par.nodeType === 1 ? (par.style && par.style.textAlign) || par.getAttribute('data-dx-align') || '' : '';
  return {
    xml: _docxParagraph({
      runs: [runXml],
      spacingAfter: isVisual ? 120 : 240,
      align: (ctx && ctx._flexCellAlign) || (isVisual || parAlign === 'center' ? 'center' : undefined),
    }),
  };
}

/**
 * Recursively walk a node's inline descendants (text, span/strong/em/b/i/u/
 * br, inline <img>) accumulating RAW run entries -- {text, fmt} for text,
 * {xml} for an already-built run (image), {text:'\n', fmt, isBreak:true}
 * for an explicit <br>. Entries are finalized into <w:r> XML by
 * _docxFinalizeRuns() AFTER the full walk, because edge (leading/trailing)
 * whitespace trimming needs to see the whole sequence, not one node at a
 * time. fmt carries inherited formatting (bold/italic/underline/color/
 * sizeHalfPt) down the tree -- children only ever ADD formatting, never
 * remove an ancestor's.
 */
function _docxWalkInline(node, fmt, entries, ctx) {
  if (node.nodeType === 3) {
    var text = node.nodeValue;
    if (!text) return;
    // Collapse EVERY run of whitespace (space/tab/CR/LF) to a single space,
    // mirroring normal HTML whitespace handling. Source markup (both this
    // fixture and every real .rpt-page template) is written as indented,
    // multi-line template literals, so a text node's raw value routinely
    // contains embedded newlines/indentation. Left un-collapsed, a literal
    // '\n' inside run text is turned into a spurious <w:br/> by _docxRun()
    // (which exists to honor a REAL <br> tag, not source formatting) --
    // found 2026-07-31 via a fixture render: an un-collapsed leading
    // "\n        " text-node value produced an empty <w:t/> + <w:br/> before
    // the real text, then rendered the following line's 8-space HTML indent
    // as literal preserved characters, visibly shifting "Clause sub-level 1"
    // ~18pt right of the paragraph's true left edge (measured x0 103.58pt
    // vs the expected/correct 49.56pt page-margin start).
    var collapsed = text.replace(/[ \t\r\n]+/g, ' ');
    if (collapsed === '') return;
    entries.push({ text: collapsed, fmt: fmt });
    return;
  }
  if (node.nodeType !== 1) return; // skip comments etc.

  var tag = node.tagName;
  if (tag === 'BR') {
    entries.push({ text: '\n', fmt: fmt, isBreak: true });
    return;
  }
  if (tag === 'IMG') {
    var imgRun = _docxRegisterImage(node, ctx);
    if (imgRun) entries.push({ xml: imgRun });
    return;
  }
  if (tag !== 'DIV' && !_DOCX_INLINE_TAGS[tag] && _DOCX_BLOCK_TAGS[tag]) {
    // A block element found where only inline content was expected (should
    // not happen -- _docxHasBlockChild() routes true block children to the
    // container path before we ever call this). Skip defensively rather
    // than emit malformed run text.
    return;
  }
  // DIV is the one exception, treated as a transparent inline pass-through
  // (Word Export Rebuild plan Step 4 inventory, construct A/B: the
  // <td>-vertical-centering wrapper `<div style="min-height:34px;display:
  // flex;align-items:center...">` and the inline bar+label widget `<div
  // style="display:flex;align-items:center;gap:4px">` are both bare <div>s
  // with no OOXML meaning of their own -- native w:vAlign already reproduces
  // the centering (_docxTableCell defaults every cell to vAlign=center), so
  // dropping the wrapper here (as the block-tag skip above used to do for
  // EVERY block tag, DIV included) silently discarded the wrapper's TEXT
  // content too. Found 2026-07-31 tracing the Audit Report's per-building
  // compliance table (app/report-engine.js _buildRowHTML, 13695-13760): all
  // 6 <td>s per row wrap their content in exactly this shape, so every one
  // of the 27 rows' 6 cells (162 cells total) rendered as a BLANK <w:tc> --
  // a content-completeness failure the plan's Part C check 4 (diff source
  // text vs rendered PDF text) is specifically designed to catch. TABLE/UL/
  // OL/heading tags reaching this point remain defensively skipped (a real
  // translator bug upstream, not a legitimate shape) -- DIV is the only
  // block tag known to appear here by design.
  //
  // A DIV is still block-level HTML even when flattened this way -- if it
  // follows content already collected in THIS cell/leaf (e.g. the ASHRAE 36
  // Sequences table's `_escHtml(seq.label) + '<div>Requires: ...</div>'`,
  // app/report-engine.js ~14020), a browser/html2canvas would start it on a
  // new line, but a bare inline flatten concatenates it onto the same line
  // with no separator at all -- found 2026-07-31 rendering the real
  // document: "Supply Air Temperature ResetRequires: Supply Air Temp..."
  // with the two run together. Insert a soft line break (w:br, same
  // paragraph -- not a new w:p, which would complicate the cell's vAlign)
  // whenever entries already hold real (non-whitespace) content; the FIRST
  // div in a cell (construct A/B's outer wrapper, entries still empty at
  // that point) correctly gets no leading break.
  if (tag === 'DIV') {
    var hasPriorContent = entries.some(function (e) {
      return e.xml || (e.text != null && e.text.trim() !== '');
    });
    if (hasPriorContent) entries.push({ text: '\n', fmt: fmt, isBreak: true });
  }

  // An inline element with a margin between it and its neighbour (the type-count spans, margin-right:8px) keeps
  // that gap in Word as spaces. Without it the neighbours run together ("1 Air Handlers19 Dual-Duct Terminals").
  var _marginLeftPx = _docxInlineMarginPx(node, 'Left');
  if (_marginLeftPx > 0) entries.push({ text: _docxMarginSpaces(_marginLeftPx, fmt), fmt: fmt });

  var childFmt = Object.assign({}, fmt);
  if (tag === 'STRONG' || tag === 'B') childFmt.bold = true;
  if (tag === 'EM' || tag === 'I') childFmt.italic = true;
  if (tag === 'U') childFmt.underline = true;
  if (tag === 'SUP') childFmt.superscript = true;
  childFmt = _docxStyleFmtFromEl(node, childFmt, ctx);
  for (var i = 0; i < node.childNodes.length; i++) _docxWalkInline(node.childNodes[i], childFmt, entries, ctx);
  var _marginRightPx = _docxInlineMarginPx(node, 'Right');
  if (_marginRightPx > 0) entries.push({ text: _docxMarginSpaces(_marginRightPx, fmt), fmt: fmt });
}

/** Side margin (px) of an inline element: the value stamped from the live page (data-dx-ml / data-dx-mr, class-driven
 * margins included), else the element's own inline style. side is 'Left' or 'Right'. 0 when there is none. */
function _docxInlineMarginPx(el, side) {
  if (!el || !el.getAttribute) return 0;
  var stamped = parseFloat(el.getAttribute(side === 'Left' ? 'data-dx-ml' : 'data-dx-mr'));
  if (stamped > 0) return stamped;
  var inl = el.style && el.style['margin' + side];
  var v = inl ? parseFloat(inl) : 0;
  if (v > 0 && /px\s*$/.test(inl)) return v;
  return 0;
}

/** Spaces that stand for a CSS inline margin of px: the margin in points over the width of one space (0.278 em). */
function _docxMarginSpaces(px, fmt) {
  var sizePt = ((fmt && fmt.sizeHalfPt) || 21) / 2;
  var n = Math.round((px * 0.75) / (0.278 * sizePt));
  return new Array(Math.max(1, Math.min(8, n)) + 1).join(' ');
}

/**
 * Read an element's OWN inline style (font-weight/font-style/font-size/color) and merge it onto
 * baseFmt, returning a NEW fmt object (baseFmt is never mutated). Factored out of
 * _docxWalkInline's per-node style check (2026-07-31, Step 8 fix) so block-position DIV/P
 * elements can ALSO apply their own inline style before collecting their children's runs -- see
 * the call in _docxTranslateBlock's P/DIV branch for why this matters: report markup across the
 * Service Proposal (and, by extension, any other document) is almost entirely bare
 * `<div style="font-size:19px;font-weight:700;...">text</div>` with NO nested <span>/<strong>.
 * Before this fix, _docxCollectRuns(el, {}, ctx) was called with an EMPTY base fmt for that DIV,
 * so the div's own font-size/weight/color were silently dropped and its text fell back to the
 * default 10.5pt/normal-weight/black run -- every visually distinct title/eyebrow/dollar-amount
 * size in the Proposal (19px cover title, 16px subtitle, 11px section eyebrows, 18px dollar
 * amounts, etc.) rendered as plain 10.5pt body text, reproducing Matt's exact "headers are the
 * same text size as the rest of the text" complaint even though the SOURCE markup already
 * carries the right sizes -- confirmed 2026-07-31 via a real Client D Service Proposal PDF render
 * (measured 10.56pt on every one of those elements; see this branch's dashboardlogic.md entry).
 *
 * Merge note (integration/docx-audit-proposal-merge, 2026-07-31): feature/docx-audit-step7
 * independently fixed the identical gap for the Audit Report (bare `<h1>`-less section titles and
 * `<td style="font-size:...">` table cells) with a no-baseFmt sibling, _docxStyleFmtFromElement(el).
 * This function is the more general of the two (it also threads an inherited ancestor fmt, which
 * _docxStyleFmtFromElement could not) and replaces it everywhere -- every _docxStyleFmtFromElement(el)
 * call site becomes _docxStyleFmtFromEl(el, {}) or, where an ancestor fmt is available, that fmt.
 *
 * ctx (2026-08-02, CSS-variable color fix): optional translation ctx, threaded through to
 * _docxResolveCssVarColor() purely so it can memoize resolved --rpt-* tokens in
 * ctx._cssVarCache -- see that function's own header comment for why `color:var(--rpt-blue)` (the
 * overwhelming majority of this report engine's inline color styles) needs it resolved against
 * document.documentElement rather than read off `el` directly. Every real call site has a ctx
 * available; omitting it (undefined) still works correctly, just without memoization.
 */
function _docxStyleFmtFromEl(el, baseFmt, ctx) {
  var fmt = Object.assign({}, baseFmt);
  if (!el || !el.style) return fmt;
  var fw = el.style.fontWeight;
  if (fw === 'bold' || fw === '700' || fw === '800' || fw === '900' || parseInt(fw, 10) >= 600) fmt.bold = true;
  else if (fw === 'normal' || (fw && parseInt(fw, 10) < 600)) fmt.bold = false; // a normal-weight part label inside a bold heading ("(2 of 7)")
  if (el.style.fontStyle === 'italic') fmt.italic = true;
  if (el.style.textTransform === 'none') fmt.caps = false; // a unit (kWh, kW) keeps its case inside a capitalised header
  var fs = el.style.fontSize;
  if (fs) {
    // A percent size ("70%": the part label of a section title) is a share of the size it inherits.
    var hp = /%$/.test(fs) ? (baseFmt && baseFmt.sizeHalfPt ? Math.round((baseFmt.sizeHalfPt * parseFloat(fs)) / 100) : null) : _docxPxToHalfPt(fs);
    if (hp) fmt.sizeHalfPt = hp;
  }
  var col = el.style.color;
  if (col) {
    var hex = _docxCssColorToHex(_docxResolveCssVarColor(col, ctx));
    if (hex) fmt.color = hex;
  } else if (el.getAttribute && el.getAttribute('data-dx-color')) {
    // A colour that comes from a CSS class (.rpt-g green, .rpt-r red), copied from the live page by
    // _docxStampLiveStyles. The detached clone has no cascade, so the class alone gives Word no colour.
    fmt.color = el.getAttribute('data-dx-color');
  }
  return fmt;
}

/**
 * Trim a single leading space off the first entry and a single trailing
 * space off the last entry of a raw run-entry sequence (mirrors normal HTML
 * block-edge whitespace trimming -- word-separating spaces BETWEEN inline
 * elements are real and preserved; a stray space inherited from the source
 * markup's own indentation at the very start/end of a paragraph is not),
 * dropping any entry that becomes empty as a result, then builds the final
 * <w:r> XML for every surviving entry.
 */
function _docxFinalizeRuns(entries) {
  entries = entries.filter(function (e) {
    return e.xml || e.isBreak || (e.text != null && e.text !== '');
  });
  if (!entries.length) return [];

  var first = entries[0];
  if (!first.isBreak && !first.xml) first.text = first.text.replace(/^ +/, '');
  var last = entries[entries.length - 1];
  if (!last.isBreak && !last.xml) last.text = last.text.replace(/ +$/, '');

  entries = entries.filter(function (e) {
    return e.xml || e.isBreak || (e.text != null && e.text !== '');
  });

  return entries.map(function (e) {
    if (e.xml) return e.xml;
    return _docxRun(Object.assign({ text: e.text }, e.fmt));
  });
}

/** Collect run XML for all of el's children (not el itself). inheritedFmt
 * seeds the base formatting (e.g. {sizeHalfPt:36} for headings). */
function _docxCollectRuns(el, inheritedFmt, ctx) {
  var entries = [];
  var fmt = inheritedFmt || {};
  for (var i = 0; i < el.childNodes.length; i++) _docxWalkInline(el.childNodes[i], fmt, entries, ctx);
  return _docxFinalizeRuns(entries);
}

/** True ancestor <table> of a <tr>/<td>, stopping correctly at the nearest
 * enclosing table (so a table nested inside a cell doesn't get its rows
 * double-counted into the outer table). */
/**
 * Copy what the browser shows (alignment, weight, colours, widths) from the LIVE report page onto the
 * detached clone, as data-dx-* attributes. The clone has no CSS cascade (getComputedStyle on a detached node
 * returns nothing), but report tables take their alignment, header fill and totals weight from classes
 * (.rpt-n, .rpt-tot, th). The translator reads these attributes, so Word shows what the PDF shows.
 * liveRoot and cloneRoot must have the same structure (the clone is made with cloneNode(true)).
 */
function _docxStampLiveStyles(liveRoot, cloneRoot) {
  if (!liveRoot || !cloneRoot || typeof getComputedStyle !== 'function') return;
  _docxStampTextBlocks(liveRoot, cloneRoot);
  _docxStampInlineMargins(liveRoot, cloneRoot);
  // ASHRAE 36 reports: each table takes the padding and the column widths the PDF shows (see _docxLiveColsTable).
  var liveCols = _docxIsAshraeReport();
  var sel = 'table,td,th,.rpt-pg-title,.rpt-info,h1,h2,h3,h4,.rpt-g,.rpt-r,.rpt-o,.rpt-finding-icon';
  var live = liveRoot.querySelectorAll(sel);
  var clone = cloneRoot.querySelectorAll(sel);
  if (live.length !== clone.length) return;
  var opaque = function (c) {
    var m = /^rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*(?:,\s*([\d.]+))?/.exec(c || '');
    return m && (m[1] == null || parseFloat(m[1]) > 0.05);
  };
  for (var i = 0; i < live.length; i++) {
    var cs = getComputedStyle(live[i]);
    var tag = live[i].tagName;
    var t = clone[i];
    var col = _docxCssColorToHex(cs.color);
    if (col) t.setAttribute('data-dx-color', col);
    if (parseInt(cs.fontWeight, 10) >= 600) t.setAttribute('data-dx-bold', '1');
    if (tag === 'TD' || tag === 'TH') {
      var ta = cs.textAlign;
      t.setAttribute('data-dx-align', ta === 'right' || ta === 'end' ? 'right' : ta === 'center' ? 'center' : 'left');
      if (opaque(cs.backgroundColor)) t.setAttribute('data-dx-bg', _docxCssColorToHex(cs.backgroundColor));
      if (cs.textTransform === 'uppercase') t.setAttribute('data-dx-caps', '1'); // the PDF shows the header in capitals
      var fsPx = parseFloat(cs.fontSize);
      if (fsPx > 0) t.setAttribute('data-dx-fs', String(Math.round(fsPx * 10) / 10));
      // A number in a dense quarterly table does not wrap in the PDF (CSS); Word fits it by its own rules.
      if (cs.whiteSpace === 'nowrap' && !live[i].matches('.rpt-q-dense td.rpt-n')) t.setAttribute('data-dx-nw', '1');
      var w = live[i].getBoundingClientRect().width;
      if (w > 0) t.setAttribute('data-dx-w', String(Math.round(w * 10) / 10));
      if (liveCols) {
        // The cell's own top / bottom rule and vertical alignment, as the page shows them.
        ['Top', 'Bottom'].forEach(function (side) {
          var bw = parseFloat(cs['border' + side + 'Width']) || 0;
          if (cs['border' + side + 'Style'] !== 'none' && bw > 0) {
            var bhex = _docxCssColorToHex(cs['border' + side + 'Color']);
            if (bhex) t.setAttribute(side === 'Top' ? 'data-dx-bt' : 'data-dx-bb', bhex.replace('#', '') + '|' + Math.max(2, Math.round(bw * 6)));
          }
        });
        if (cs.verticalAlign === 'top' || cs.verticalAlign === 'bottom') t.setAttribute('data-dx-va', cs.verticalAlign);
      }
      if (liveCols) {
        // The cell's inner padding in px (top,right,bottom,left); 1 px = 15 twips in Word.
        var pad = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map(function (v) {
          return Math.round((parseFloat(v) || 0) * 10) / 10;
        });
        t.setAttribute('data-dx-pad', pad.join(','));
      }
    } else if (/^H[1-4]$/.test(tag)) {
      var hPx = parseFloat(cs.fontSize);
      if (hPx > 0) t.setAttribute('data-dx-fs', String(Math.round(hPx * 10) / 10));
      var hta = cs.textAlign;
      t.setAttribute('data-dx-align', hta === 'right' || hta === 'end' ? 'right' : hta === 'center' ? 'center' : 'left');
    } else if (tag === 'TABLE') {
      if (liveCols) t.setAttribute('data-dx-live-cols', '1');
      var first = live[i].querySelector('td');
      if (first) {
        var fcs = getComputedStyle(first);
        // border:none on the cells -> no Word border lines (the computed color of a missing border is the text color: a white line on a blue band)
        var bc = fcs.borderTopStyle === 'none' ? 'none' : _docxCssColorToHex(fcs.borderTopColor);
        if (bc) t.setAttribute('data-dx-border', bc);
      }
    }
  }
}

/**
 * Text alignment and capitals of a plain text block (div, p) as the live page shows them. The alignment is often
 * inherited from a parent (a centered list), which the detached clone cannot compute.
 */
function _docxStampTextBlocks(liveRoot, cloneRoot) {
  if (!liveRoot || !cloneRoot || typeof getComputedStyle !== 'function') return;
  var live = liveRoot.querySelectorAll('div,p,h1,h2,h3,h4');
  var clone = cloneRoot.querySelectorAll('div,p,h1,h2,h3,h4');
  if (live.length !== clone.length) return;
  for (var i = 0; i < live.length; i++) {
    var cs = getComputedStyle(live[i]);
    var ta = cs.textAlign;
    if (ta === 'center' || ta === 'right' || ta === 'end') clone[i].setAttribute('data-dx-align', ta === 'end' ? 'right' : ta);
    if (cs.textTransform === 'uppercase') clone[i].setAttribute('data-dx-caps', '1');
    var mb = parseFloat(cs.marginBottom);
    if (mb >= 0) clone[i].setAttribute('data-dx-mb', String(Math.round(mb * 10) / 10));
    if (_docxIsAshraeReport()) {
      // A hanging indent (padding-left with a negative text-indent: a bullet and its wrapped lines) and a pulled-up block
      // (negative margin-top, with the height of the block above it) as the page shows them.
      var padL = parseFloat(cs.paddingLeft) || 0;
      var tInd = parseFloat(cs.textIndent) || 0;
      if (padL > 0 && tInd < 0) {
        clone[i].setAttribute('data-dx-pl', String(Math.round(padL * 10) / 10));
        clone[i].setAttribute('data-dx-ti', String(Math.round(tInd * 10) / 10));
      }
      // A bullet row built as a padded block whose first child is an absolutely placed marker (padding-left, marker at left:0): its
      // width is the hanging indent, so the marker and the text are one Word paragraph (Matt 2026-11-19).
      var mk = live[i].firstElementChild;
      if (padL > 0 && mk && getComputedStyle(mk).position === 'absolute') clone[i].setAttribute('data-dx-marker-pl', String(Math.round(padL * 10) / 10));
      var mtp = parseFloat(cs.marginTop);
      if (mtp < 0) {
        clone[i].setAttribute('data-dx-mt', String(Math.round(mtp * 10) / 10));
        var prevLive = live[i].previousElementSibling;
        if (prevLive) clone[i].setAttribute('data-dx-prevh', String(Math.round(prevLive.getBoundingClientRect().height * 10) / 10));
      }
    }
    // A flex row: the width, grow factor and text alignment of each child, and the gap between them.
    if (/flex/.test(cs.display) && cs.flexDirection.indexOf('column') !== 0) {
      var kids = live[i].children;
      var cloneKids = clone[i].children;
      if (kids.length === cloneKids.length) {
        var gap = parseFloat(cs.columnGap);
        clone[i].setAttribute('data-dx-gap', String(gap > 0 ? Math.round(gap * 10) / 10 : 0));
        clone[i].setAttribute('data-dx-w', String(Math.round(live[i].getBoundingClientRect().width * 10) / 10));
        clone[i].setAttribute('data-dx-justify', cs.justifyContent);
        for (var k = 0; k < kids.length; k++) {
          var kcs = getComputedStyle(kids[k]);
          cloneKids[k].setAttribute('data-dx-w', String(Math.round(kids[k].getBoundingClientRect().width * 10) / 10));
          cloneKids[k].setAttribute('data-dx-grow', String(parseFloat(kcs.flexGrow) || 0));
          var kta = kcs.textAlign;
          cloneKids[k].setAttribute('data-dx-align', kta === 'right' || kta === 'end' ? 'right' : kta === 'center' ? 'center' : 'left');
        }
      }
    }
  }
}

/** Side margins of inline elements (the gap between the type counts under a building's name), from the live page. */
function _docxStampInlineMargins(liveRoot, cloneRoot) {
  if (!liveRoot || !cloneRoot || typeof getComputedStyle !== 'function') return;
  var sel = 'span,a,strong,b,em,i,u,sup,sub';
  var live = liveRoot.querySelectorAll(sel);
  var clone = cloneRoot.querySelectorAll(sel);
  if (live.length !== clone.length) return;
  for (var i = 0; i < live.length; i++) {
    var cs = getComputedStyle(live[i]);
    if (cs.display === 'block' || cs.display === 'flex' || cs.display === 'table') continue;
    var ml = parseFloat(cs.marginLeft);
    var mr = parseFloat(cs.marginRight);
    if (ml > 0) clone[i].setAttribute('data-dx-ml', String(Math.round(ml * 10) / 10));
    if (mr > 0) clone[i].setAttribute('data-dx-mr', String(Math.round(mr * 10) / 10));
  }
}

/** True while an ASHRAE 36 report (Audit, Detailed Audit, ...) is being exported: its tables take the PDF's padding and widths. */
function _docxIsAshraeReport() {
  return typeof window !== 'undefined' && !!(window._currentReportData && window._currentReportData._ashrae);
}

/** True for a report table stamped for the PDF's padding and column widths (ASHRAE 36 reports). */
function _docxLiveColsTable(tableEl) {
  return !!(tableEl && tableEl.getAttribute && tableEl.getAttribute('data-dx-live-cols'));
}

/**
 * Inner padding of a stamped cell in twips ({top,right,bottom,left}), from the px the live page showed (data-dx-pad).
 * Null for a table that is not stamped for it (other reports keep the table default margins).
 */
function _docxCellMargins(cell) {
  var tbl = cell.closest && cell.closest('table');
  var pad = (cell.getAttribute('data-dx-pad') || '').split(',').map(parseFloat);
  if (!_docxLiveColsTable(tbl) || pad.length !== 4 || pad.some(isNaN)) return null;
  var tw = pad.map(function (px) {
    return Math.round(px * 15);
  });
  // A table inside a cell (the facts cards beside a photo): Word text cannot go below 10 pt, so the side padding gives way a little
  // and the labels keep to the lines the PDF shows.
  if (tbl.parentElement && tbl.parentElement.closest && tbl.parentElement.closest('td,th')) {
    tw[1] = Math.min(tw[1], 60);
    tw[3] = Math.min(tw[3], 60);
  }
  return { top: tw[0], right: tw[1], bottom: tw[2], left: tw[3] };
}

/**
 * The top / bottom rule of a stamped cell as the page shows it: { top, bottom } each { color (hex), sz (eighths of a point) } or absent.
 * Read from the computed style of the live cell (data-dx-bt / data-dx-bb: "hex|sz"); nothing is fixed here.
 */
function _docxCellRules(cell) {
  var read = function (v) {
    var m = /^([0-9A-Fa-f]{6})\|(\d+)$/.exec(v || '');
    return m ? { color: m[1], sz: parseInt(m[2], 10) } : null;
  };
  var top = read(cell.getAttribute('data-dx-bt'));
  var bottom = read(cell.getAttribute('data-dx-bb'));
  return top || bottom ? { top: top, bottom: bottom } : undefined;
}

/** Cut the bottom fraction of the picture in a paragraph (srcRect, and a shorter extent), so a picture with empty space below it does not leave a gap. */
function _docxCropPictureBottom(paraXml, frac) {
  if (!/<w:drawing>/.test(paraXml) || !(frac > 0)) return paraXml;
  var keep = 1 - frac;
  return paraXml
    .replace(/(<wp:extent cx="\d+" cy=")(\d+)(")/, function (m, a, cy, c) {
      return a + Math.round(parseInt(cy, 10) * keep) + c;
    })
    .replace(/(<a:ext cx="\d+" cy=")(\d+)(")/, function (m, a, cy, c) {
      return a + Math.round(parseInt(cy, 10) * keep) + c;
    })
    .replace('<a:stretch>', '<a:srcRect b="' + Math.round(frac * 100000) + '"/><a:stretch>');
}

/** Alignment of a table cell: its own inline text-align, else the one stamped from the live page, else ''. */
function _docxCellAlign(cell) {
  var a = (cell.style && cell.style.textAlign) || cell.getAttribute('data-dx-align') || '';
  if (a === 'start' || a === 'justify') return 'left';
  if (a === 'end') return 'right';
  return a;
}

function _docxClosestTable(el) {
  var p = el.parentElement;
  while (p) {
    if (p.tagName === 'TABLE') return p;
    p = p.parentElement;
  }
  return null;
}

/**
 * Column widths in twips for a table's grid. If a direct <colgroup><col
 * style="width:N%"> matching colCount is present, derive from that
 * (construct D, plan Step 4 inventory); otherwise split the spec's content
 * width (10080 twips, spec §1) evenly, correcting rounding on the last
 * column so the sum is exact.
 */
function _docxDeriveColWidths(tableEl, colCount, contentWidthTwips) {
  contentWidthTwips = contentWidthTwips || 10080;
  // Widths the report sets for Word only (the PDF uses its own colgroup widths).
  // Quarterly report: the widths the PDF shows (measured on the live page, stamped as data-dx-w on the first row).
  var liveRow = tableEl.closest && tableEl.closest('[data-dx-live-widths]') ? tableEl.querySelector('tr') : null;
  if (_docxLiveColsTable(tableEl)) {
    // An ASHRAE 36 table: the first row that has one cell per column (no colspan) gives the measured proportions.
    var allRows = Array.prototype.slice.call(tableEl.querySelectorAll('tr')).filter(function (tr) {
      return _docxClosestTable(tr) === tableEl;
    });
    liveRow = null;
    for (var lr = 0; lr < allRows.length && !liveRow; lr++) {
      var lc = Array.prototype.slice.call(allRows[lr].children).filter(function (c) {
        return (c.tagName === 'TD' || c.tagName === 'TH') && (parseInt(c.getAttribute('colspan'), 10) || 1) === 1;
      });
      if (lc.length === colCount && lc.length === allRows[lr].children.length) liveRow = allRows[lr];
    }
  }
  if (liveRow) {
    var liveCells = Array.prototype.slice.call(liveRow.children).filter(function (c) {
      return c.tagName === 'TD' || c.tagName === 'TH';
    });
    var livePx = liveCells.map(function (c) {
      return parseFloat(c.getAttribute('data-dx-w')) || 0;
    });
    if (liveCells.length === colCount && livePx.every(function (v) { return v > 0; })) {
      var liveSum = livePx.reduce(function (a, b) { return a + b; }, 0);
      var liveW = livePx.map(function (v) { return Math.round((contentWidthTwips * v) / liveSum); });
      liveW[liveW.length - 1] += contentWidthTwips - liveW.reduce(function (a, b) { return a + b; }, 0);
      return liveW;
    }
  }
  var dxw = (tableEl.getAttribute('data-dx-widths') || '').split(',').map(parseFloat);
  if (dxw.length === colCount && dxw.every(function (p) { return p > 0; })) {
    return dxw.map(function (p) {
      return Math.round((contentWidthTwips * p) / 100);
    });
  }
  var colgroup = tableEl.querySelector(':scope > colgroup');
  if (colgroup) {
    var cols = Array.prototype.slice.call(colgroup.querySelectorAll('col'));
    if (cols.length === colCount) {
      var pcts = cols.map(function (c) {
        var w = (c.style && c.style.width) || c.getAttribute('width') || '';
        var m = /([\d.]+)\s*%/.exec(w);
        return m ? parseFloat(m[1]) : null;
      });
      if (
        pcts.every(function (p) {
          return p != null;
        })
      ) {
        return pcts.map(function (p) {
          return Math.round((contentWidthTwips * p) / 100);
        });
      }
    }
  }
  // Construct D's per-cell variant (Word Export Rebuild plan Step 4 inventory: "48 width:N%
  // ... 36 in per-<td>/<th> width:N% attributes (Sequences table)" -- app/report-engine.js
  // rptPageASHRAE36CostEstimate's `_ratThead`, no <colgroup>, each <th> carries its own
  // style="width:N%" instead). Not every column needs to declare one (this table's
  // Description column has none, deliberately taking the remainder); a header/first row
  // whose cells match colCount and where AT LEAST ONE declares a percentage is enough to
  // derive from -- any undeclared column splits the leftover percentage evenly, rounding-
  // corrected on the last column so the row still sums to exactly contentWidthTwips.
  var firstRow = tableEl.querySelector('tr');
  if (firstRow) {
    var firstCells = Array.prototype.slice.call(firstRow.children).filter(function (c) {
      return c.tagName === 'TD' || c.tagName === 'TH';
    });
    if (firstCells.length === colCount) {
      var declaredPct = firstCells.map(function (c) {
        var w = (c.style && c.style.width) || c.getAttribute('width') || '';
        var m = /([\d.]+)\s*%/.exec(w);
        return m ? parseFloat(m[1]) : null;
      });
      var anyDeclared = declaredPct.some(function (p) {
        return p != null;
      });
      if (anyDeclared) {
        var declaredSum = declaredPct.reduce(function (s, p) {
          return s + (p || 0);
        }, 0);
        var undeclaredCount = declaredPct.filter(function (p) {
          return p == null;
        }).length;
        var remainingPct = Math.max(0, 100 - declaredSum);
        var eachUndeclaredPct = undeclaredCount ? remainingPct / undeclaredCount : 0;
        var pctWidths = declaredPct.map(function (p) {
          return Math.round((contentWidthTwips * (p != null ? p : eachUndeclaredPct)) / 100);
        });
        var pctSum = pctWidths.reduce(function (s, w2) {
          return s + w2;
        }, 0);
        pctWidths[pctWidths.length - 1] += contentWidthTwips - pctSum;
        return pctWidths;
      }
    }
  }

  if (firstRow) {
    var wCells = Array.prototype.slice.call(firstRow.children).filter(function (c) {
      return c.tagName === 'TD' || c.tagName === 'TH';
    });
    var px = wCells.map(function (c) {
      return parseFloat(c.getAttribute('data-dx-w')) || 0;
    });
    if (
      wCells.length === colCount &&
      px.every(function (v) {
        return v > 0;
      })
    ) {
      var pxSum = px.reduce(function (a, b) {
        return a + b;
      }, 0);
      var pw = px.map(function (v) {
        return Math.round((contentWidthTwips * v) / pxSum);
      });
      pw[pw.length - 1] +=
        contentWidthTwips -
        pw.reduce(function (a, b) {
          return a + b;
        }, 0);
      return pw;
    }
  }
  var each = Math.floor(contentWidthTwips / colCount);
  var widths = [];
  for (var i = 0; i < colCount; i++) widths.push(each);
  widths[colCount - 1] += contentWidthTwips - each * colCount;
  return widths;
}

/**
 * Width in twips of a text at 10pt Arial (regular or bold). Real glyph widths from a canvas when a browser is
 * present, else the Arial average advance (0.5 em, 0.53 em bold). Used to keep every word of a report table cell
 * on one line (no mid-word breaks in Word).
 */
function _docxTextWidthTwips(text, bold, sizeHalfPt) {
  var pt = (sizeHalfPt || 20) / 2;
  if (typeof document !== 'undefined' && document.createElement) {
    try {
      if (!_docxTextWidthTwips._ctx) _docxTextWidthTwips._ctx = document.createElement('canvas').getContext('2d');
      var ctx2 = _docxTextWidthTwips._ctx;
      if (ctx2) {
        ctx2.font = (bold ? 'bold ' : '') + '100px Arial';
        return Math.ceil((ctx2.measureText(text).width / 100) * pt * 20);
      }
    } catch (e) {
      /* fall through to the estimate */
    }
  }
  return Math.ceil(text.length * (bold ? _DOCX_AVG_CHAR_EM_BOLD : _DOCX_AVG_CHAR_EM) * pt * 20);
}

/**
 * Smallest width (twips) a column can have without breaking a word: the widest unbreakable piece of text in the
 * column (a piece = text between spaces; a number is one piece) plus the cell side margins. Cells that span
 * several columns are ignored.
 */
/**
 * Half-point size of a report table cell. The PDF page is 8.5 in wide with 0.5 in margins narrower than Word's text area
 * is wide (7 in against 7.5 in of table), so a quarterly report table is drawn at 14/15 of the PDF size (floor 7 pt):
 * the same columns then hold the same words. Other reports keep the PDF size with the 9 pt report-table floor.
 */
function _docxReportCellHalfPt(cell) {
  var fsPx = parseFloat(cell.getAttribute('data-dx-fs')) || 0;
  if (cell.closest && cell.closest('[data-dx-live-widths]')) {
    // A table whose whole words do not fit its columns is set a little smaller (data-dx-fscale, see _docxTranslateTable).
    var tbl = cell.closest('table');
    var k = (tbl && parseFloat(tbl.getAttribute('data-dx-fscale'))) || 1;
    // A report with no presented record is never set under the 10 pt floor (Matt 2026-12-18); a presented one (data.printed) keeps its sizes.
    return Math.max(_docxNoShrink() ? _DOCX_MIN_SIZE_HALFPT : 13, Math.round(fsPx * 1.5 * k));
  }
  return Math.max(_DOCX_REPORT_TABLE_HALFPT, Math.round(fsPx * 1.5));
}

/** True when the open report has no presented record: its table text is never set smaller than 10 pt. */
function _docxNoShrink() {
  var d = typeof window !== 'undefined' ? window._currentReportData : null;
  return !!(d && d.period && d.period.type === 'quarterly' && !d.printed);
}

/** Text of an element with each <br> read as a space ("Baseline<br>Therms" is two words). */
function _docxTextWithBreaks(el) {
  if (!el.childNodes) return el.textContent || '';
  var out = '';
  for (var i = 0; i < el.childNodes.length; i++) {
    var n = el.childNodes[i];
    if (n.nodeType === 3) out += n.nodeValue || '';
    else if (n.nodeType === 1) out += n.tagName === 'BR' ? ' ' : _docxTextWithBreaks(n);
  }
  return out;
}

/**
 * Width in twips of the pictures that sit in a cell next to its text (the score bar of the readiness table), from their
 * inline width in px. Only for a stamped ASHRAE 36 table; other tables keep their minimums as they were.
 */
function _docxCellPictureTwips(cell) {
  if (!_docxLiveColsTable(cell.closest && cell.closest('table')) || !cell.querySelectorAll) return 0;
  var tw = 0;
  Array.prototype.forEach.call(cell.querySelectorAll('img'), function (img) {
    tw += Math.round(_docxPxLength(img.style && img.style.width) * 15);
  });
  return tw;
}

function _docxColumnMinWidths(rowCells, colCount, cellMarginTwips, sizeHalfPt, strict) {
  var mins = [];
  for (var c = 0; c < colCount; c++) mins.push(0);
  rowCells.forEach(function (cells) {
    var ci = 0;
    cells.forEach(function (cell) {
      var span = parseInt(cell.getAttribute('colspan'), 10) || 1;
      if (span === 1 && ci < colCount) {
        var bold = cell.tagName === 'TH' || cell.getAttribute('data-dx-bold') === '1';
        // A <br> separates words ("Baseline<br>Therms"): textContent alone would join them into one long word.
        var cellText = cell.getAttribute('data-dx-caps') === '1' ? _docxTextWithBreaks(cell).toUpperCase() : _docxTextWithBreaks(cell);
        var whole = cellText.replace(/\s+/g, ' ').trim();
        var pieces = cellText.split(/[^\S\u00a0]+/); // a no-break space joins two words into one piece ("billed kW")
        // A cell that does not wrap in the PDF, or a short one (a number with its unit, a name), is one piece when asked.
        // strict 2: every short cell is one piece; strict 1: only cells that do not wrap in the PDF, and numbers with a unit.
        if (strict && whole && (cell.getAttribute('data-dx-nw') === '1' || (cell.tagName !== 'TH' || !(cell.closest && cell.closest('[data-dx-live-widths]'))) && (strict >= 2 ? whole.length <= 24 : /\d/.test(whole) && whole.length <= 24))) pieces = [whole];
        pieces.forEach(function (piece) {
          if (!piece) return;
          var cellHp = _docxReportCellHalfPt(cell);
          var w = _docxTextWidthTwips(piece, bold, cellHp) + 2 * cellMarginTwips + 20 + _docxCellPictureTwips(cell);
          if (w > mins[ci]) mins[ci] = w;
        });
      }
      ci += span;
    });
  });
  return mins;
}

/**
 * Give every column at least its minimum width. A column below its minimum is raised to it; the twips come from the
 * columns that have room beyond their own minimum, in proportion to that room. The total stays the same.
 */
function _docxFitColumnWidths(widths, mins) {
  var w = widths.slice();
  var need = 0;
  for (var i = 0; i < w.length; i++) {
    if (w[i] < mins[i]) {
      need += mins[i] - w[i];
      w[i] = mins[i];
    }
  }
  if (!need) return w;
  var room = 0;
  for (var j = 0; j < w.length; j++) {
    if (w[j] > mins[j] && widths[j] >= mins[j]) room += w[j] - mins[j];
  }
  if (room <= 0) return w;
  var take = Math.min(need, room);
  var used = 0;
  var last = -1;
  for (var k = 0; k < w.length; k++) {
    if (w[k] > mins[k] && widths[k] >= mins[k]) {
      var cut = Math.floor((take * (w[k] - mins[k])) / room);
      w[k] -= cut;
      used += cut;
      last = k;
    }
  }
  if (last >= 0) w[last] -= take - used;
  return w;
}

/**
 * Keep a fitted table inside its width. The word-whole minimums can add up to more than the table width: then the
 * columns give back the excess in proportion to their width above a small floor (a long word may then wrap). A total
 * wider than the text area, or only a rounding step off it, becomes exactly the text width. Returns new widths that add up to
 * the wanted total.
 */
function _docxHoldTableWidth(widths, total) {
  var w = widths.slice();
  var sum = w.reduce(function (a, b) {
    return a + b;
  }, 0);
  if (total > _DOCX_CONTENT_WIDTH_TWIPS || Math.abs(total - _DOCX_CONTENT_WIDTH_TWIPS) <= 5) total = _DOCX_CONTENT_WIDTH_TWIPS;
  var FLOOR = 400;
  var excess = sum - total;
  if (excess > 5) {
    var room = 0;
    w.forEach(function (x) {
      if (x > FLOOR) room += x - FLOOR;
    });
    if (room > 0) {
      var take = Math.min(excess, room);
      w = w.map(function (x) {
        return x > FLOOR ? x - Math.floor((take * (x - FLOOR)) / room) : x;
      });
    }
  }
  sum = w.reduce(function (a, b) {
    return a + b;
  }, 0);
  var widest = w.indexOf(Math.max.apply(null, w));
  w[widest] += total - sum;
  return w;
}

/**
 * Determine a table's TRUE structural column count from each row's
 * colspan-sum, using the MODAL (most common) sum rather than the max.
 *
 * The original defect used max(spanSum) as colCount: one aberrant wide row
 * (e.g. a single colspan="5" cell in an otherwise 3-column table) inflated
 * colCount to 5 for the WHOLE table, so every normal 3-cell row only ever
 * covered 3 of the 5 declared w:gridCol columns and rendered visibly
 * narrower than the overflow row (rendered evidence: v2_page4.png, table
 * "F1"). Taking the value most ROWS agree on instead is immune to a single
 * outlier row in either direction (too wide OR too narrow) -- see
 * _docxTranslateTable's row-reconciliation step, which now CLAMPS an
 * over-wide row down to this count instead of stretching an under-wide one
 * up to it.
 *
 * Ties are broken toward the header row's (row 0) sum, since the header is
 * the most reliable structural signal for a table's real width; a further
 * tie (header absent from the tied candidates) falls back to the larger
 * candidate so genuine wide content is not clipped.
 */
function _docxModalColCount(rowSpanSums) {
  var freq = {};
  rowSpanSums.forEach(function (n) {
    if (n > 0) freq[n] = (freq[n] || 0) + 1;
  });
  var maxFreq = 0;
  Object.keys(freq).forEach(function (key) {
    if (freq[key] > maxFreq) maxFreq = freq[key];
  });
  var candidates = Object.keys(freq)
    .map(function (k) {
      return parseInt(k, 10);
    })
    .filter(function (n) {
      return freq[n] === maxFreq;
    });
  if (candidates.indexOf(rowSpanSums[0]) !== -1) return rowSpanSums[0];
  return Math.max.apply(null, candidates);
}

/**
 * Translate a <table> element into a full <w:tbl> string. Row 0 becomes the
 * repeating header row (w:tblHeader, spec §5c -- "must be added explicitly,
 * it is not automatic"), bold+centered per spec §5c/5d (all cells centered,
 * not just header). <th> cells force bold regardless of row index.
 */
function _docxTranslateTable(tableEl, ctx) {
  var trEls = Array.prototype.slice.call(tableEl.querySelectorAll('tr')).filter(function (tr) {
    return _docxClosestTable(tr) === tableEl;
  });
  if (!trEls.length) return '';

  var rowSpanSums = trEls.map(function (tr) {
    var cells = Array.prototype.slice.call(tr.children).filter(function (c) {
      return c.tagName === 'TD' || c.tagName === 'TH';
    });
    return cells.reduce(function (sum, c) {
      return sum + (parseInt(c.getAttribute('colspan'), 10) || 1);
    }, 0);
  });

  // A direct <colgroup> is the author's explicit structural declaration --
  // trust its <col> count as the true colCount when present. Otherwise fall
  // back to the modal colspan-sum across rows (see _docxModalColCount).
  var colgroupEl = tableEl.querySelector(':scope > colgroup');
  var colgroupCount = colgroupEl ? colgroupEl.querySelectorAll('col').length : 0;
  var colCount = colgroupCount || _docxModalColCount(rowSpanSums);
  if (!colCount) return '';

  // A table inside a cell has the width of that cell (ctx._cellInnerTwips), not the page text width.
  var _nestW = ctx && ctx._cellInnerTwips > 0 ? ctx._cellInnerTwips : 0;
  var colWidths = _docxDeriveColWidths(tableEl, colCount, _nestW || undefined);
  // Report tables (stamped from the live page): fixed widths that keep every word whole.
  var _isReportTable = !!tableEl.getAttribute('data-dx-border');
  if (_isReportTable) {
    var _cellsByRow = trEls.map(function (tr) {
      return Array.prototype.slice.call(tr.children).filter(function (c) {
        return c.tagName === 'TD' || c.tagName === 'TH';
      });
    });
    var _total = colWidths.reduce(function (a, b) {
      return a + b;
    }, 0);
    // The strictest rule the table has room for: short cells whole, then numbers and no-wrap cells whole, then only whole words.
    var _mins = null;
    // Side padding the minimum widths allow for: the widest cell padding of a stamped table, else the table default.
    var _sidePad = _DOCX_REPORT_CELL_SIDE_TWIPS;
    if (_docxLiveColsTable(tableEl)) {
      _sidePad = 0;
      _cellsByRow.forEach(function (cs2) {
        cs2.forEach(function (c2) {
          var m2 = _docxCellMargins(c2);
          if (m2) _sidePad = Math.max(_sidePad, m2.left, m2.right);
        });
      });
    }
    var _sumOf = function (m) {
      return m.reduce(function (a, b) {
        return a + b;
      }, 0);
    };
    // A stamped ASHRAE 36 table keeps the PDF's proportions: its headers wrap by word as in the PDF, so only level 0 applies.
    [2, 1, 0].forEach(function (level) {
      if (_mins) return;
      if (_docxLiveColsTable(tableEl) && level > 0) return;
      var m = _docxColumnMinWidths(_cellsByRow, colCount, _sidePad, _DOCX_REPORT_TABLE_HALFPT, level);
      if (_sumOf(m) <= _total || level === 0) _mins = m;
    });
    // Quarterly report: whole words still too wide for the table: set the table text smaller, in steps, until they fit.
    if (_sumOf(_mins) > _total && tableEl.closest('[data-dx-live-widths]') && !_docxNoShrink()) {
      for (var _sc = 0.95; _sc >= 0.69; _sc -= 0.05) {
        tableEl.setAttribute('data-dx-fscale', String(_sc));
        var _m2 = _docxColumnMinWidths(_cellsByRow, colCount, _sidePad, _DOCX_REPORT_TABLE_HALFPT, 0);
        _mins = _m2;
        if (_sumOf(_m2) <= _total) break;
      }
    }
    colWidths = _docxFitColumnWidths(colWidths, _mins);
    colWidths = _docxHoldTableWidth(colWidths, _total);
  }

  // vMergeState[col] = number of REMAINING rows (after this one) a prior row's
  // rowspan="N" cell still covers at that grid column. Populated only when an
  // actual HTML rowspan attribute is seen below -- for every table with no
  // rowspan anywhere (the vast majority) this stays all-zero and the covered-
  // column insertion loops below never fire, so behavior is byte-identical to
  // before this change. Added 2026-09-13: docx-writer.js previously had ZERO
  // rowspan handling -- a rowspan="2" row's continuation row supplied one
  // fewer <w:tc> than colCount with nothing (gridSpan/vMerge) to reconcile the
  // shortfall (Quarterly report's "Annual Summary by Building" table and the
  // Building Baseline Data 2-row header, report-engine.js). Fixed at the
  // translator level (not by changing the report's HTML) so the on-screen/PDF
  // rendering, which still relies on real HTML rowspan/CSS, is untouched.
  var vMergeState = new Array(colCount).fill(0);

  // Column alignment from the body rows (first body cell of each column that states one). A header cell takes
  // its column's alignment, so a number column has a right-aligned header and a text column a left-aligned one.
  var colAlign = {};
  trEls.forEach(function (tr, rIdx) {
    if (rIdx === 0) return;
    var ci = 0;
    Array.prototype.forEach.call(tr.children, function (c) {
      if (c.tagName !== 'TD' && c.tagName !== 'TH') return;
      var sp = parseInt(c.getAttribute('colspan'), 10) || 1;
      var al = _docxCellAlign(c);
      if (sp === 1 && al && colAlign[ci] == null && (c.textContent || '').trim()) colAlign[ci] = al;
      ci += sp;
    });
  });
  var _hasStamp = !!tableEl.getAttribute('data-dx-border');

  var rowList = trEls
    .map(function (tr, rIdx) {
      var cells = Array.prototype.slice.call(tr.children).filter(function (c) {
        return c.tagName === 'TD' || c.tagName === 'TH';
      });
      if (!cells.length) return '';

      var spans = cells.map(function (c) {
        return parseInt(c.getAttribute('colspan'), 10) || 1;
      });
      var rowSpanTotal = spans.reduce(function (sum, s) {
        return sum + s;
      }, 0);
      // colCount is now the table's TRUE structural width (colgroup, or the
      // MODAL colspan-sum across rows -- see _docxModalColCount), not the
      // max. That means a row can legitimately land on either side of it:
      //
      // - OVER colCount: an aberrant wide cell (e.g. colspan="5" in a
      //   3-column table). CLAMP the overflow off the row's trailing
      //   cell(s), working backward and never taking a cell below span=1,
      //   so the row's real content lines up with the true grid instead of
      //   overflowing it. This is the original defect (v2_page4.png, table
      //   "F1"), now fixed by correcting colCount at the source instead of
      //   stretching every OTHER row to match the outlier.
      //
      // - UNDER colCount: a legitimately ragged/short row (e.g. a 2-cell
      //   footer note in a 4-column table, no colspan involved at all).
      //   Leave it COMPLETELY alone. Auto-stretching the last cell to
      //   absorb the shortfall was a regression introduced 2026-07-31: it
      //   fired on this case too and stretched the footer's text across
      //   columns it was never meant to occupy, destroying the row's
      //   borders (docx-regression-check: body-xml-old.xml vs
      //   body-xml-new.xml). Plain-browser rendering of the same fixture
      //   (browser_render_check.png) confirms a short row should just stay
      //   short -- matching the pre-regression (7998637) output exactly.
      if (rowSpanTotal > colCount) {
        var overflow = rowSpanTotal - colCount;
        for (var si = spans.length - 1; si >= 0 && overflow > 0; si--) {
          var reducible = spans[si] - 1; // never clamp a cell below span=1
          var take = Math.min(reducible, overflow);
          spans[si] -= take;
          overflow -= take;
        }
      }

      var colIdx = 0;
      var cellsXml = [];
      cells.forEach(function (cell, cIdx) {
        // A prior row's rowspan="N" cell covers this grid column -- emit the
        // required <w:vMerge/> continuation placeholder(s) before this row's
        // own next real cell, so the row's total <w:tc> count still matches
        // colCount (see vMergeState comment above).
        while (colIdx < colCount && vMergeState[colIdx] > 0) {
          cellsXml.push(
            _docxTableCell({
              widthTwips: colWidths[colIdx] || 0,
              vMerge: 'continue',
              paragraphs: [_docxParagraph({ runs: [], spacingAfter: 0 })],
            }),
          );
          vMergeState[colIdx]--;
          colIdx++;
        }

        var span = spans[cIdx];
        var widthTwips = 0;
        for (var k = 0; k < span; k++) widthTwips += colWidths[colIdx + k] || 0;

        var isHeaderCell = cell.tagName === 'TH';
        // Seed with the <td>/<th>'s OWN inline style (font-size is common on report tables, e.g.
        // `<td style="...font-size:11px;...">`) merged under isHeaderCell's bold default -- see
        // _docxStyleFmtFromEl's header comment. Computed ONCE and threaded into BOTH branches
        // below: as cellFmt/inheritedFmt for the block-child delegation (so a <ul>/<li>
        // descendant relying on cascade from the <td> still inherits its size/weight/color) and
        // as the seed fmt for the plain-text branch's own runs (so a cell with no block children
        // but its own inline style, e.g. the Audit Report's 27-building compliance table, does
        // not fall back to plain 10.5pt body text either).
        var cellBaseFmt = _docxStyleFmtFromEl(cell, isHeaderCell ? { bold: true } : {}, ctx);
        if (cell.getAttribute('data-dx-bold') === '1') cellBaseFmt.bold = true;
        if (cell.getAttribute('data-dx-caps') === '1') cellBaseFmt.caps = true;
        if (_hasStamp) {
          // Report table text is the size the PDF shows (the live page's size), never below the report table floor.
          cellBaseFmt.sizeHalfPt = _docxReportCellHalfPt(cell);
          cellBaseFmt.floorHalfPt = cell.closest && cell.closest('[data-dx-live-widths]') ? 14 : _DOCX_REPORT_TABLE_HALFPT;
        }
        var cellShade = cell.getAttribute('data-dx-bg') || '';
        var isHeaderRow = rIdx === 0;
        if (isHeaderRow && cellShade && cell.getAttribute('data-dx-color')) cellBaseFmt.color = cell.getAttribute('data-dx-color');
        if (isHeaderRow && _hasStamp) cellBaseFmt.bold = true;
        var align = _docxCellAlign(cell) || 'center';
        if (_hasStamp && span === 1 && colAlign[colIdx] && (isHeaderRow || !_docxCellAlign(cell))) align = colAlign[colIdx];
        if (_hasStamp && isHeaderCell) align = 'center';
        var cellParagraphs;
        if (_docxHasBlockChild(cell)) {
          // Cell contains block-level content (e.g. a <ul> improvement list -- the Service
          // Proposal months table's Included Improvements cells, plan Step 8). _docxCollectRuns
          // only walks INLINE content and _docxWalkInline defensively SKIPS any block tag it
          // encounters (by design, for the page-level walk) -- so before this fix, a <td><ul>...
          // </ul></td> cell silently produced an empty run (confirmed 2026-07-31 via a real Client D
          // Service Proposal render: every month cell carrying a category list rendered as a
          // literal empty <w:t/>, dropping the actual improvement names -- exactly the
          // "column per month" content Matt asked for, present in the source markup and in the
          // live HTML preview, missing from the .docx). Fix: delegate each cell child element to
          // the SAME _docxTranslateBlock dispatch the page-level walk already uses (handles
          // UL/OL/P/DIV/heading/table uniformly), and collect every resulting paragraph/list-item
          // block into this cell -- multiple <w:p> inside one <w:tc> is valid OOXML.
          // Walk cell.childNodes (elements AND loose text), NOT cell.children (elements only) --
          // same gap _docxTranslateBlockChildren was built to close elsewhere, but this cell
          // delegation loop (added whole-cloth by Step 8, never routed through that helper) still
          // had it. Found 2026-07-31 via the plan's own content-completeness diff (source text vs
          // rendered PDF text): the ASHRAE 36 Sequences glossary table's first column is
          // `_escHtml(seq.label) + '<div>Requires: ...</div>'` (report-engine.js) -- a LOOSE text node
          // (the sequence name, e.g. "Supply Air Temperature Reset") immediately followed by a
          // <div> element (the "Requires: ..." line). _docxHasBlockChild(cell) is true (the DIV
          // qualifies), so this cell takes this delegation branch; iterating cell.children skipped
          // the loose text node entirely -- every sequence NAME in that table vanished while its
          // "Requires:" sub-line rendered fine, confirmed via a real render (text search for
          // "Supply Air Temperature Reset" absent, "Requires: Supply Air Temp..." present).
          cellParagraphs = [];
          // Docx item 8 (Matt, 2026-08-03): a <td style="text-align:right"> whose content is a
          // block child (e.g. the readiness table's flex-wrapper <div>) used to LOSE the cell's
          // alignment — _docxTranslateBlock reads alignment off the leaf element's own style,
          // and the inner wrapper div has none, so numeric cells rendered LEFT-aligned in Word
          // while the browser rendered them right-aligned. Thread the cell's own EXPLICIT
          // text-align down through the delegation via ctx._flexCellAlign (the same forced-align
          // mechanism the flex-row table path already uses), saved/restored around the walk.
          // Only an explicitly declared td/th text-align is threaded — a cell without one keeps
          // today's behavior exactly.
          var _cellExplicitAlign = (cell.style && cell.style.textAlign) || '';
          var _priorCellAlign = ctx ? ctx._flexCellAlign : undefined;
          var _priorCellInner = ctx ? ctx._cellInnerTwips : undefined;
          if (ctx) {
            var _cm = _docxCellMargins(cell);
            var _cmSide = _cm ? _cm.left + _cm.right : _hasStamp ? 2 * _DOCX_REPORT_CELL_SIDE_TWIPS : 0;
            ctx._cellInnerTwips = Math.max(600, widthTwips - _cmSide);
          }
          if (_cellExplicitAlign && ctx) ctx._flexCellAlign = _cellExplicitAlign;
          Array.prototype.forEach.call(cell.childNodes, function (child) {
            if (child.nodeType === 1 && _hasStamp && _DOCX_INLINE_TAGS[child.tagName] && child.tagName !== 'BR') {
              // A styled span next to a block (the orange status line above a "Recommended for ..." line) is one paragraph
              // that keeps its own colour and weight; the block dispatch would drop them (it reads only the loose text).
              var inlRuns = _docxCollectRuns(child, _docxStyleFmtFromEl(child, cellBaseFmt, ctx), ctx);
              if (inlRuns.length) cellParagraphs.push(_docxParagraph({ runs: inlRuns, align: align, spacingAfter: 0 }));
            } else if (child.nodeType === 1) {
              cellParagraphs = cellParagraphs.concat(_docxTranslateBlock(child, ctx, cellBaseFmt));
              // The page pulls this block up over empty space under the picture above it (negative margin-top): cut that space off the picture.
              var _pull = parseFloat(child.getAttribute('data-dx-mt'));
              var _prevH = parseFloat(child.getAttribute('data-dx-prevh'));
              if (_pull < 0 && _prevH > 0 && cellParagraphs.length > 1) {
                var _pi = cellParagraphs.length - 2;
                cellParagraphs[_pi] = _docxCropPictureBottom(cellParagraphs[_pi], Math.min(0.5, -_pull / _prevH));
              }
            } else if (child.nodeType === 3) {
              var looseText = _docxCollapseLooseText(child.nodeValue);
              if (looseText) {
                cellParagraphs.push(
                  _docxParagraph({
                    runs: [_docxRun(Object.assign({ text: looseText }, cellBaseFmt))],
                    align: align,
                    spacingAfter: 0,
                  }),
                );
              }
            }
          });
          if (_cellExplicitAlign && ctx) ctx._flexCellAlign = _priorCellAlign;
          if (ctx) ctx._cellInnerTwips = _priorCellInner;
          if (!cellParagraphs.length) {
            cellParagraphs = [
              _docxParagraph({ runs: [_docxRun({ text: '', bold: isHeaderCell })], align: align, spacingAfter: 0 }),
            ];
          }
          // Trailing-<w:tbl>-with-no-w:p guard (2026-07-31) MOVED into _docxTableCell() itself
          // (2026-09-13) so every call site inherits it, not just this one -- see the comment
          // there. A block child can legitimately BE a table here -- found 2026-07-31 merge-
          // verifying the Audit Report: the 27-building compliance table's Status column nests a
          // small per-building gap-detail <table> directly inside the <td> (report-engine.js
          // _buildRowHTML), which _docxTranslateBlock's TABLE branch correctly returns as raw
          // '<w:tbl>...</w:tbl>' XML with no paragraph of its own.
        } else {
          var runs = _docxCollectRuns(cell, cellBaseFmt, ctx);
          cellParagraphs = [
            _docxParagraph({
              runs: runs.length ? runs : [_docxRun({ text: '', bold: isHeaderCell })],
              align: align,
              spacingAfter: 0,
            }),
          ];
        }
        var rowSpanAttr = parseInt(cell.getAttribute('rowspan'), 10) || 1;
        cellsXml.push(
          _docxTableCell({
            widthTwips: widthTwips,
            paragraphs: cellParagraphs,
            gridSpan: span > 1 ? span : undefined,
            vAlign: cell.getAttribute('data-dx-va') || 'center',
            vMerge: rowSpanAttr > 1 ? 'restart' : undefined,
            shade: cellShade || undefined,
            margins: _docxCellMargins(cell) || undefined,
            borders: _docxCellRules(cell),
            trimLastAfter: _hasStamp,
          }),
        );
        if (rowSpanAttr > 1) {
          for (var k2 = 0; k2 < span; k2++) vMergeState[colIdx + k2] = rowSpanAttr - 1;
        }
        colIdx += span;
      });
      // A rowspan cell at the END of a row (no trailing real cells after it)
      // still owes the grid its covered-column placeholder(s) on THIS row if
      // an earlier row's span reaches this far; flush any that remain.
      while (colIdx < colCount && vMergeState[colIdx] > 0) {
        cellsXml.push(
          _docxTableCell({
            widthTwips: colWidths[colIdx] || 0,
            vMerge: 'continue',
            paragraphs: [_docxParagraph({ runs: [], spacingAfter: 0 })],
          }),
        );
        vMergeState[colIdx]--;
        colIdx++;
      }
      return _docxTableRow(cellsXml, { header: rIdx === 0 });
    })
    .filter(function (r) {
      return r;
    });
  // A short table stays on one page (every row keeps with the next); a long table keeps its last row with the
  // one above it, so a lone Total row never starts a page.
  // A table with a lot of text (taller than a page) cannot be kept whole: it starts under its heading and splits at a row.
  var _bigTable = (tableEl.textContent || '').length > 1500;
  var _keepFrom = rowList.length <= 25 && !_bigTable ? 0 : rowList.length - 2;
  // A row marked data-keep-next (the rows of one group, such as one library) keeps with the row after it, in any table (same row list as rowList: rows with cells).
  var _keepMarks = trEls
    .filter(function (tr) {
      return Array.prototype.some.call(tr.children, function (c) {
        return c.tagName === 'TD' || c.tagName === 'TH';
      });
    })
    .map(function (tr) {
      return tr.getAttribute('data-keep-next') === '1';
    });
  // A table marked data-keep-next-table (a table of a group that stays together, such as the inputs and steps of one measure) keeps with the next table: its last row too.
  var _keepTable = tableEl.getAttribute('data-keep-next-table') === '1';
  rowList = rowList.map(function (r, ri) {
    if (ri >= rowList.length - 1 && !_keepTable) return r;
    if (ri < _keepFrom && !_keepMarks[ri]) return r;
    return r.replace(/<w:pPr>(<w:pStyle w:val="[^"]*"\/>)?(?!<w:keepNext\/>)/g, '<w:pPr>$1<w:keepNext/>');
  });
  var rowsXml = rowList.join('');

  var grid =
    '<w:tblGrid>' +
    colWidths
      .map(function (w) {
        return '<w:gridCol w:w="' + w + '"/>';
      })
      .join('') +
    '</w:tblGrid>';
  var tblPr;
  if (_hasStamp) {
    // Report tables: fixed column widths (the widths the PDF shows), light borders, cell padding.
    var bcol = _docxEscapeXml(tableEl.getAttribute('data-dx-border'));
    var edge = function (n) {
      return bcol === 'none' ? '<w:' + n + ' w:val="nil"/>' : '<w:' + n + ' w:val="single" w:sz="4" w:space="0" w:color="' + bcol + '"/>';
    };
    tblPr =
      '<w:tblPr><w:tblStyle w:val="TableGrid"/>' +
      '<w:tblW w:w="' +
      colWidths.reduce(function (a, b) {
        return a + b;
      }, 0) +
      '" w:type="dxa"/>' +
      '<w:tblBorders>' + edge('top') + edge('left') + edge('bottom') + edge('right') + edge('insideH') + edge('insideV') + '</w:tblBorders>' +
      '<w:tblLayout w:type="fixed"/>' +
      '<w:tblCellMar><w:top w:w="' + _DOCX_REPORT_CELL_VERT_TWIPS + '" w:type="dxa"/><w:left w:w="' + _DOCX_REPORT_CELL_SIDE_TWIPS + '" w:type="dxa"/><w:bottom w:w="' + _DOCX_REPORT_CELL_VERT_TWIPS + '" w:type="dxa"/><w:right w:w="' + _DOCX_REPORT_CELL_SIDE_TWIPS + '" w:type="dxa"/></w:tblCellMar>' +
      '<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>' +
      '</w:tblPr>';
  } else {
    tblPr =
      '<w:tblPr><w:tblStyle w:val="TableGrid"/>' +
      '<w:tblW w:w="0" w:type="auto"/>' +
      '<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>' +
      '</w:tblPr>';
  }

  return '<w:tbl>' + tblPr + grid + rowsXml + '</w:tbl>';
}

/** Paragraph XML for a run-array + numId, list-item spacing (w:after=40). */
function _docxListItemFromRuns(runs, numId, ilvl) {
  return _docxParagraph({
    runs: runs.length ? runs : [_docxRun({ text: '' })],
    pStyle: 'ListParagraph',
    numId: numId,
    ilvl: ilvl || 0,
    spacingAfter: 40,
  });
}

/**
 * Translate a <ul>/<ol>'s direct <li> children into list-item paragraphs.
 * numId is the ALREADY-ALLOCATED w:numId for THIS list instance (see
 * _docxAllocNumId -- callers allocate it, this function does not). A nested
 * <ul>/<ol> found inside an <li> gets its OWN freshly-allocated numId at
 * ilvl+1 -- never the parent's -- so an unrelated/nested list never
 * continues another list's counter (see the _DOCX_ABSTRACTNUM_* comment).
 */
function _docxTranslateList(listEl, ctx, numId, ilvl, inheritedFmt) {
  ilvl = ilvl || 0;
  var baseFmt = inheritedFmt || {};
  var out = [];
  var liEls = Array.prototype.filter.call(listEl.children, function (c) {
    return c.tagName === 'LI';
  });
  liEls.forEach(function (li) {
    var nestedLists = [];
    var entries = [];
    // The item's own inline style (font size, colour, weight) applies to its text, as on the PDF page.
    var liFmt = _docxStyleFmtFromEl(li, _docxStyleFmtFromEl(listEl, baseFmt, ctx), ctx);
    Array.prototype.slice.call(li.childNodes).forEach(function (node) {
      if (node.nodeType === 1 && (node.tagName === 'UL' || node.tagName === 'OL')) {
        nestedLists.push(node);
      } else {
        _docxWalkInline(node, liFmt, entries, ctx);
      }
    });
    var directRuns = _docxFinalizeRuns(entries);
    out.push(_docxListItemFromRuns(directRuns, numId, ilvl));
    nestedLists.forEach(function (nested) {
      var nestedAbstractId = nested.tagName === 'OL' ? _DOCX_ABSTRACTNUM_DECIMAL : _DOCX_ABSTRACTNUM_BULLET;
      var nestedNumId = _docxAllocNumId(ctx, nestedAbstractId, ilvl + 1);
      out = out.concat(_docxTranslateList(nested, ctx, nestedNumId, ilvl + 1, baseFmt));
    });
  });
  return out;
}

/** Whitespace-collapse a loose (block-position) text node's raw value the
 * same way _docxWalkInline does for inline text (every run of space/tab/
 * CR/LF -> one space), then trim leading/trailing space -- this text stands
 * alone as its own paragraph (no neighboring run to preserve a boundary
 * space against), so unlike _docxFinalizeRuns' single-space-off-each-end
 * trim it is fully trimmed both ends. Returns '' for pure formatting
 * whitespace (a source template literal's own indentation/newlines between
 * tags), which must still be dropped -- do NOT turn that into blank
 * paragraphs. */
function _docxCollapseLooseText(rawText) {
  if (!rawText) return '';
  return rawText.replace(/[ \t\r\n]+/g, ' ').trim();
}

/**
 * Walk `parentEl`'s DIRECT childNodes -- elements AND text nodes -- at a
 * block position: element children are dispatched through
 * _docxTranslateBlock(); any text node whose content survives
 * _docxCollapseLooseText() becomes its own body paragraph (spacingAfter=240,
 * the same body-paragraph policy _docxTranslateBlock uses for <p>/<div>).
 *
 * The THREE call sites that need this (page-root iteration, a <div>
 * container with block children, and the defensive out-of-vocabulary-tag
 * branch) used to iterate `el.children`, which the DOM defines as ELEMENTS
 * ONLY -- text nodes sitting directly at a block position (e.g.
 * `<p>Before</p>LOOSE TEXT<p>After</p>`) were silently dropped. Found
 * 2026-07-31 via adversarial fixture render: zero occurrences of the
 * injected loose-text markers in the generated XML, confirmed absent in the
 * rendered PDF, across all three paths.
 *
 * inheritedFmt (Step 8 merge, 2026-07-31): optional base run fmt threaded straight through to
 * each element child's _docxTranslateBlock call -- see that function's own inheritedFmt header
 * comment. Page-root callers omit it (undefined -> {} downstream, zero behavior change); the DIV-
 * container and out-of-vocabulary branches in _docxTranslateBlock pass their own baseFmt so a
 * container's own font-size/weight/color still reaches descendants even though this function
 * (not el.children) is what's walking them.
 */
function _docxTranslateBlockChildren(parentEl, ctx, inheritedFmt) {
  var out = [];
  var childNodes = parentEl.childNodes;
  for (var i = 0; i < childNodes.length; i++) {
    var node = childNodes[i];
    if (node.nodeType === 1) {
      out = out.concat(_docxTranslateBlock(node, ctx, inheritedFmt));
    } else if (node.nodeType === 3) {
      var text = _docxCollapseLooseText(node.nodeValue);
      if (text) out.push(_docxParagraph({ text: text, spacingAfter: ctx && ctx._flexStamped ? 0 : 240 }));
    }
    // other nodeTypes (comments, etc.) -- skip, same as _docxWalkInline.
  }
  return out;
}

/** A CSS length in px ('70px', '8px') as a number; 0 for anything else (a percentage, auto, empty). */
function _docxPxLength(v) {
  var m = /^\s*([\d.]+)px\s*$/.exec(v || '');
  return m ? parseFloat(m[1]) : 0;
}

/**
 * Column widths (twips, summing to totalTwips) of a flex row, from what the browser laid out. Each child has its width
 * (px, stamped as data-dx-w from the live page, else its own inline width) and whether it grows (flex-grow). A fixed child
 * keeps its width; the growing children share what is left; the gap between children is added to the cell on its left.
 * Returns null when nothing is known about any child (the caller then splits the row evenly).
 */
function _docxFlexColWidths(el, children, totalTwips) {
  var n = children.length;
  var known = children.map(function (c) {
    return parseFloat(c.getAttribute('data-dx-w')) || _docxPxLength(c.style && c.style.width) || 0;
  });
  var grow = children.map(function (c) {
    var g = parseFloat(c.getAttribute('data-dx-grow'));
    if (isNaN(g)) {
      var fl = (c.style && (c.style.flexGrow || c.style.flex)) || '';
      g = parseFloat(fl) > 0 ? parseFloat(fl) : 0;
    }
    return g;
  });
  if (!known.some(function (k) { return k > 0; }) && !grow.some(function (g) { return g > 0; })) return null;

  var gapPx = parseFloat(el.getAttribute('data-dx-gap'));
  if (isNaN(gapPx)) gapPx = _docxPxLength(el.style && (el.style.columnGap || el.style.gap));
  var rowPx = parseFloat(el.getAttribute('data-dx-w')) || 0;
  // The PDF text area is wider than Word's: shrink the whole row in proportion so the rings keep their share.
  var scale = rowPx > 0 ? Math.min(1, totalTwips / (rowPx * 15)) : 1;
  var gapTw = Math.round(gapPx * 15 * scale);

  var flexible = children.map(function (c, i) {
    return grow[i] > 0 || !(known[i] > 0);
  });
  var contentTotal = totalTwips - gapTw * (n - 1);
  var fixedTw = children.map(function (c, i) {
    return flexible[i] ? 0 : Math.round(known[i] * 15 * scale);
  });
  var fixedSum = fixedTw.reduce(function (a, b) { return a + b; }, 0);
  var flexIdx = [];
  flexible.forEach(function (f, i) { if (f) flexIdx.push(i); });
  var content = fixedTw.slice();
  var packed = false; // the children sit at the left and the row is not filled (justify-content: flex-start)
  if (!flexIdx.length) {
    var just = el.getAttribute('data-dx-justify') || (el.style && el.style.justifyContent) || '';
    if (fixedSum > contentTotal) {
      content = fixedTw.map(function (w) { return Math.round((w * contentTotal) / fixedSum); });
    } else if (/^(|normal|flex-start|start|left)$/.test(just)) {
      packed = true;
    } else {
      // space-between, space-around, centered: the free width goes to the cells in equal parts
      var extra = (contentTotal - fixedSum) / n;
      content = fixedTw.map(function (w) { return Math.round(w + extra); });
    }
  } else {
    var minFlex = 1500 * flexIdx.length;
    if (contentTotal - fixedSum < minFlex) {
      var f2 = (contentTotal - minFlex) / fixedSum;
      content = fixedTw.map(function (w) { return Math.round(w * f2); });
      fixedSum = content.reduce(function (a, b) { return a + b; }, 0);
    }
    var left = contentTotal - fixedSum;
    var weights = flexIdx.map(function (i) { return grow[i] > 0 ? grow[i] : 1; });
    var wSum = weights.reduce(function (a, b) { return a + b; }, 0);
    flexIdx.forEach(function (i, k) { content[i] = Math.round((left * weights[k]) / wSum); });
  }
  var widths = content.map(function (w, i) {
    return w + (i < n - 1 ? gapTw : 0);
  });
  if (!packed) widths[n - 1] += totalTwips - widths.reduce(function (a, b) { return a + b; }, 0);
  return widths;
}

/** Text alignment of one flex cell: its stamped/inline alignment ('left' when the page measured it), else '' (not known). */
function _docxFlexCellAlign(child) {
  var a = (child.style && child.style.textAlign) || child.getAttribute('data-dx-align') || '';
  if (a === 'start') return 'left';
  if (a === 'end') return 'right';
  return a;
}

/**
 * Translate a flex-row wrapper (construct C, see _docxIsFlexRow) into a
 * single-row, N-column BORDERLESS table -- Word's closest layout-table
 * equivalent to CSS flexbox row placement. Each direct child of el becomes
 * one cell, translated via the normal _docxTranslateBlock dispatch (so a
 * child's own gauge <svg>/text-leaf divs are handled exactly as they would
 * be anywhere else -- this function only supplies the side-by-side
 * placement, not any content-shape logic of its own).
 * Column widths follow the browser's layout (_docxFlexColWidths): fixed children keep their width, a growing child
 * takes the rest, so three rings group at the left and the text block gets the remaining width. Only when the
 * page gives no width at all is the row split evenly.
 * Alignment follows the HTML: a cell is centered only if the page centers it; a left cell stays left (the stamp
 * data-dx-align says so). Rows without any stamp keep the older rule (center forced), because their centered intent
 * sits on wrapper divs the detached clone cannot show.
 */
function _docxTranslateFlexRowTable(el, ctx) {
  var children = Array.prototype.slice.call(el.children);
  var n = children.length;
  var contentWidthTwips = 10080;
  var colWidths = _docxFlexColWidths(el, children, contentWidthTwips);
  var measured = !!colWidths;
  if (!colWidths) {
    var each = Math.floor(contentWidthTwips / n);
    colWidths = [];
    for (var w = 0; w < n; w++) colWidths.push(each);
    colWidths[n - 1] += contentWidthTwips - each * n;
  }

  var priorAlign = ctx._flexCellAlign;
  var priorStamped = ctx._flexStamped;
  ctx._flexStamped = measured;
  var cellsXml = children.map(function (child, idx) {
    var cellAlign = measured ? _docxFlexCellAlign(child) || 'left' : 'center';
    ctx._flexCellAlign = cellAlign === 'left' ? undefined : cellAlign; // a left cell lets the text's own stamped alignment show
    var blockParas = _docxTranslateBlock(child, ctx);
    var paragraphs = blockParas.length
      ? blockParas
      : [_docxParagraph({ runs: [_docxRun({ text: '' })], align: cellAlign, spacingAfter: 0 })];
    return _docxTableCell({ widthTwips: colWidths[idx], paragraphs: paragraphs, vAlign: 'center' });
  });
  ctx._flexCellAlign = priorAlign;
  ctx._flexStamped = priorStamped;

  var grid =
    '<w:tblGrid>' +
    colWidths
      .map(function (w2) {
        return '<w:gridCol w:w="' + w2 + '"/>';
      })
      .join('') +
    '</w:tblGrid>';
  var tblPr =
    '<w:tblPr>' +
    '<w:tblW w:w="0" w:type="auto"/>' +
    '<w:tblBorders>' +
    '<w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/>' +
    '<w:insideH w:val="nil"/><w:insideV w:val="nil"/>' +
    '</w:tblBorders>' +
    // The HTML row has no cell padding: text starts at the page margin and the gaps are in the widths.
    (measured ? '<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>' : '') +
    '<w:tblLook w:val="0000" w:firstRow="0" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/>' +
    '</w:tblPr>';

  return '<w:tbl>' + tblPr + grid + _docxTableRow(cellsXml, { header: true }) + '</w:tbl>';
}

/** Space after a paragraph (twips): 0 for a picture line in a table cell; in a flex cell the margin-bottom the page shows (data-dx-mb, px); elsewhere dflt. */
function _docxParagraphSpacingAfter(el, ctx, dflt) {
  // A table cell's picture line (a score bar and its percentage) has no space after it: the cell padding is the gap.
  // 12pt after every such line made each row of the readiness table about 12pt taller in Word than in the PDF.
  if (el.closest && el.querySelector && el.querySelector('img') && el.closest('td,th')) return 0;
  // A card of a report table that sits inside another table's cell (the building facts beside the photo): the space
  // the page shows between its lines (margin-bottom, px), not the 4 pt body default.
  if (el.closest && el.getAttribute && el.getAttribute('data-dx-mb') != null) {
    var _cardTd = el.closest('td,th');
    var _cardTbl = _cardTd && _cardTd.closest('table');
    if (_cardTbl && _cardTbl.getAttribute('data-dx-border') && _cardTbl.parentElement && _cardTbl.parentElement.closest('td,th'))
      return Math.max(0, Math.round(parseFloat(el.getAttribute('data-dx-mb')) * 15)) || 0;
  }
  if (!ctx || !ctx._flexStamped) return dflt;
  var mb = parseFloat(el.getAttribute && el.getAttribute('data-dx-mb'));
  return mb >= 0 ? Math.round(mb * 15) : 0;
}

/**
 * Dispatch a single block-position element to its OOXML shape. Returns an
 * array of block XML strings (0, 1, or many -- a container <div> returns
 * the concatenation of all its block children's output).
 *
 * inheritedFmt (2026-07-31, Step 8 fix): optional base run fmt (sizeHalfPt/bold/italic/color)
 * inherited from an ANCESTOR this dispatch started under, for callers that begin a sub-tree
 * translation somewhere other than a bare .rpt-page (currently: table-cell content -- see
 * _docxTranslateTable's cell dispatch). Needed because CSS inheritance (a <td style="font-
 * size:9.5px"> whose <ul>/<li> children declare no font-size of their own, relying on normal
 * cascade) has no DOM equivalent once each element is inspected in isolation -- confirmed
 * 2026-07-31 via a real Client D Service Proposal render: the months table's per-month <ul> content
 * rendered at the default 10.5pt body size (no ancestor font-size ever reached it) inside a
 * table cell (~1.17in wide including bullet/hanging indent), producing near letter-by-letter
 * word wrapping ("Demand- / Controlle / d / Ventilatio / n (AHU)") -- readable-width failure,
 * not a horizontal overflow (min_x0/max_x1 stayed in-page). Page-level top-of-tree calls omit
 * this argument (undefined), which every branch below treats as {} -- zero behavior change for
 * the non-cell path.
 */
function _docxTranslateBlock(el, ctx, inheritedFmt) {
  if (el.nodeType !== 1) return [];
  var tag = el.tagName;
  var baseFmt = inheritedFmt || {};

  if (tag === 'TABLE') {
    var tblXml = _docxTranslateTable(el, ctx);
    if (!tblXml) return [];
    // Space after a top-level report table, so the note or heading under it does not touch the grid.
    var nested = el.parentElement && el.parentElement.closest && el.parentElement.closest('table');
    return nested || !el.getAttribute('data-dx-border')
      ? [tblXml]
      : [tblXml, '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>'];
  }

  if (tag === 'UL' || tag === 'OL') {
    var abstractId = tag === 'OL' ? _DOCX_ABSTRACTNUM_DECIMAL : _DOCX_ABSTRACTNUM_BULLET;
    var listNumId = _docxAllocNumId(ctx, abstractId, 0);
    return _docxTranslateList(el, ctx, listNumId, 0, baseFmt);
  }

  if (_DOCX_HEADING_TAGS[tag]) {
    // H1 = page/section title, spec §4d 18pt (unchanged baseline value).
    // H2-H6 = section heading, 13pt -- Matt-authorized addition, see the
    // _DOCX_HEADING_SIZE_SECTION comment above; the baseline has no such
    // size, this closes Matt's 2026-07-31 "headers are the same text size
    // as the rest of the text" report. Neither level is bold by default
    // (Matt asked for larger font only, not added weight). The heading's
    // OWN fixed size always wins over any inherited size (headings are
    // never smaller because of where they happen to sit).
    var headingSizeHalfPt = tag === 'H1' ? _DOCX_HEADING_SIZE_H1 : _DOCX_HEADING_SIZE_SECTION;
    // A heading stamped from the live report page keeps the PDF's size and alignment.
    var _hStampPx = parseFloat(el.getAttribute('data-dx-fs')) || 0;
    if (_hStampPx) headingSizeHalfPt = Math.max(_DOCX_MIN_SIZE_HALFPT, Math.round(_hStampPx * 1.5));
    var hFmt = Object.assign({}, baseFmt, { sizeHalfPt: headingSizeHalfPt });
    if (el.getAttribute('data-dx-color')) hFmt.color = el.getAttribute('data-dx-color');
    if (el.getAttribute('data-dx-bold') === '1') hFmt.bold = true;
    var hRuns = _docxCollectRuns(el, hFmt, ctx);
    if (!hRuns.length) return [];
    return [
      _docxParagraph({
        pStyle: tag === 'H1' ? 'Heading1' : tag === 'H2' ? 'Heading2' : 'Heading3',
        runs: hRuns,
        align: (el.style && el.style.textAlign) || el.getAttribute('data-dx-align') || undefined,
        spacingBefore: ctx && ctx._flexStamped ? 0 : 240,
        spacingAfter: _docxParagraphSpacingAfter(el, ctx, 120),
        // U5, 2026-08-02: keep the heading with the block it introduces. With
        // the forced page break between source pages now budgeted rather than
        // unconditional (_docxTranslatePages), Word does more of the flowing --
        // and a heading stranded at the foot of a page, with its table or
        // paragraph on the next one, is exactly the orphan this prevents.
        keepNext: true,
      }),
    ];
  }

  if (tag === 'IMG') {
    var imgBlock = _docxTranslateImage(el, ctx);
    return imgBlock ? [imgBlock.xml] : [];
  }

  if (tag.toLowerCase() === 'svg') {
    // Word Export Rebuild plan Step 7 (Part D lines 313-319), Step 4
    // inventory construct C' -- the ring/dial gauge <svg> has no OOXML
    // equivalent (decided with Matt, not re-opened): render the percentage
    // baked into the svg's own <text> element (app/report-engine.js
    // _a36GaugeSVG, ~13164-13237) as bold text; the dial itself is dropped.
    // Extracted from the rendered svg rather than re-derived from data so
    // the text always matches whatever percentage the svg actually shows.
    var gaugeTextEls = el.querySelectorAll ? el.querySelectorAll('text') : [];
    var gaugePct = gaugeTextEls.length ? (gaugeTextEls[0].textContent || '').trim() : '';
    if (!gaugePct) return [];
    return [
      _docxParagraph({
        runs: [_docxRun({ text: gaugePct, bold: true, sizeHalfPt: _DOCX_GAUGE_PCT_SIZE })],
        align: (ctx && ctx._flexCellAlign) || 'center',
        spacingAfter: 40,
      }),
    ];
  }

  if (tag === 'DIV' && _docxIsFlexRow(el) && _docxHasBlockChild(el) && el.children.length >= 2) {
    // Word Export Rebuild plan Step 7 (Part D lines 313-319), Step 4
    // inventory construct C -- a tile-row/gauge-row (`display:flex;gap:...`
    // wrapping N block-level children meant to sit side by side). Word has
    // no flexbox; this is the exact defect Matt screenshotted (stats
    // stacked instead of side-by-side). Emitted as an N-column BORDERLESS
    // layout table (spec §5 border style only where the design calls for a
    // visible grid -- this is layout, not data) instead of falling through
    // to the generic DIV-container path below, which would flatten every
    // child into one vertical stack of paragraphs.
    return [_docxTranslateFlexRowTable(el, ctx)];
  }

  // Key Findings row: a coloured bullet and its text sit on ONE line (the PDF lays them side by side with flex).
  if (tag === 'DIV' && /(^|\s)rpt-finding(\s|$)/.test((el.getAttribute && el.getAttribute('class')) || '') && el.children.length === 2) {
    var fIcon = el.children[0];
    var fText = el.children[1];
    var fRuns = _docxCollectRuns(fIcon, _docxStyleFmtFromEl(fIcon, baseFmt, ctx), ctx).concat(
      [_docxRun(Object.assign({ text: '	' }, baseFmt))],
      _docxCollectRuns(fText, _docxStyleFmtFromEl(fText, baseFmt, ctx), ctx),
    );
    return [_docxParagraph({ runs: fRuns, spacingAfter: 80, indLeft: 360, indHanging: 360 })];
  }

  // A bullet row built as a padded block with an absolutely placed marker as its first child (stamped data-dx-marker-pl): the
  // marker, a tab and the item text are ONE paragraph with a hanging indent; each plain block inside it (a description line)
  // is a paragraph at the same left indent (Matt 2026-11-19). Before this the marker and the text were separate paragraphs.
  if (tag === 'DIV' && el.getAttribute && el.getAttribute('data-dx-marker-pl') && el.children.length >= 1) {
    var mkPl = Math.round(parseFloat(el.getAttribute('data-dx-marker-pl')) * 15);
    var mkFmt = _docxStyleFmtFromEl(el, baseFmt, ctx);
    var mkMarkerEntries = [];
    var mkEntries = [];
    var mkBlocks = [];
    Array.prototype.slice.call(el.childNodes).forEach(function (node) {
      if (node === el.firstElementChild) _docxWalkInline(node, mkFmt, mkMarkerEntries, ctx);
      else if (node.nodeType === 1 && _DOCX_BLOCK_TAGS[node.tagName]) mkBlocks.push(node);
      else _docxWalkInline(node, mkFmt, mkEntries, ctx);
    });
    var mkMarker = _docxFinalizeRuns(mkMarkerEntries);
    var mkRuns = _docxFinalizeRuns(mkEntries);
    var mkOut = [];
    if (mkRuns.length) {
      // the marker run is followed by a tab so the text starts at the hanging indent
      mkOut.push(
        _docxParagraph({
          runs: mkMarker.concat([_docxRun(Object.assign({ text: '	' }, mkFmt))], mkRuns),
          spacingAfter: 40,
          indLeft: mkPl,
          indHanging: mkPl,
        }),
      );
    }
    mkBlocks.forEach(function (b) {
      if (_docxHasBlockChild(b)) {
        mkOut = mkOut.concat(_docxTranslateBlock(b, ctx, mkFmt));
        return;
      }
      var bRuns = _docxCollectRuns(b, _docxStyleFmtFromEl(b, mkFmt, ctx), ctx);
      if (bRuns.length) mkOut.push(_docxParagraph({ runs: bRuns, spacingAfter: 40, indLeft: mkPl }));
    });
    return mkOut;
  }

  // Report page title and the client / period line under it: real Word heading styles (Heading 1 and 2).
  var _elCls = (el.getAttribute && el.getAttribute('class')) || '';
  if (tag === 'DIV' && /(^|\s)(rpt-pg-title|rpt-info)(\s|$)/.test(_elCls)) {
    var isTitle = /(^|\s)rpt-pg-title(\s|$)/.test(_elCls);
    var tFmt = Object.assign({}, baseFmt, { sizeHalfPt: isTitle ? _DOCX_HEADING_SIZE_H1 : 22, bold: isTitle });
    if (el.getAttribute('data-dx-color') && isTitle) tFmt.color = el.getAttribute('data-dx-color');
    var tRuns = _docxCollectRuns(el, tFmt, ctx);
    if (!tRuns.length) return [];
    return [
      _docxParagraph({
        pStyle: isTitle ? 'Heading1' : 'Heading2',
        runs: tRuns,
        align: 'left',
        spacingBefore: 0,
        spacingAfter: isTitle ? 40 : 160,
        keepNext: true,
      }),
    ];
  }

  if (tag === 'P' || (tag === 'DIV' && !_docxHasBlockChild(el))) {
    // Seed the base run fmt from the inherited context, THEN this element's own inline style
    // (font-size/weight/color) on top -- see _docxStyleFmtFromEl's header comment for the defect
    // this closes (report markup's title/eyebrow/amount divs carry their own font-size with no
    // nested <span>) and this function's own header comment for why inheritedFmt matters too.
    var pBaseFmt = _docxStyleFmtFromEl(el, baseFmt, ctx);
    if (el.getAttribute('data-dx-caps') === '1') pBaseFmt.caps = true;
    var pRuns = _docxCollectRuns(el, pBaseFmt, ctx);
    if (!pRuns.length) return []; // empty layout-only leaf -- no stray blank paragraph
    var indOpts = _docxResolveIndentHint(el.getAttribute && el.getAttribute('data-word-indent'));
    if (!Object.keys(indOpts).length && el.getAttribute && el.getAttribute('data-dx-pl')) {
      // The page's hanging indent (a bullet, then wrapped lines under the text): 1 px = 15 twips.
      var _hl = Math.round(parseFloat(el.getAttribute('data-dx-pl')) * 15);
      var _hh = Math.round(-parseFloat(el.getAttribute('data-dx-ti')) * 15);
      if (_hl > 0 && _hh > 0) indOpts = { indLeft: _hl, indHanging: _hh };
    }
    return [
      _docxParagraph(
        Object.assign(
          {
            runs: pRuns,
            align: (ctx && ctx._flexCellAlign) || (el.style && el.style.textAlign) || el.getAttribute('data-dx-align') || undefined,
            spacingAfter: _docxParagraphSpacingAfter(el, ctx, 240), // body-paragraph policy (Part E); in a flex cell the page's own margin
          },
          indOpts,
        ),
      ),
    ];
  }

  if (tag === 'DIV') {
    // baseFmt threaded through so a DIV container's own font-size/weight/color (e.g. a styled
    // wrapper with no inline style of its own but sitting under a cell/ancestor that does)
    // reaches its block children -- combined with _docxTranslateBlockChildren (NOT el.children)
    // so loose text nodes sitting directly inside the container are still walked, not silently
    // dropped (fix/docx-writer-step5-adversarial; see that function's header comment).
    return _docxTranslateBlockChildren(el, ctx, baseFmt);
  }

  // A span at block position inside a flex cell (the status line under a building's name) is one paragraph: its own
  // size and colour, its <br> as line breaks, not one paragraph per text node.
  if (tag === 'SPAN' && ctx && ctx._flexStamped) {
    var sRuns = _docxCollectRuns(el, _docxStyleFmtFromEl(el, baseFmt, ctx), ctx);
    if (!sRuns.length) return [];
    return [_docxParagraph({ runs: sRuns, align: ctx._flexCellAlign || undefined, spacingAfter: 0 })];
  }

  // Outside the closed vocabulary at a block position -- walk childNodes (elements AND loose
  // text, via _docxTranslateBlockChildren) defensively so content is never silently dropped, but
  // the unknown tag itself emits no XML. baseFmt threaded through for the same reason as above.
  return _docxTranslateBlockChildren(el, ctx, baseFmt);
}

/**
 * Report line spacing. Word sizes a line from every font in it, and the skeleton's default East Asian font makes a
 * line 1.30 em tall; the PDF has about 1.15 em. For a report (a page with stamped report tables) every paragraph
 * that holds text gets an exact line of 1.15 times its largest font, body paragraphs get 6pt after instead of 12pt,
 * and headings get less space around them. Paragraphs with a picture keep automatic height so the picture is never clipped.
 */
function _docxTightenReportXml(xml) {
  return xml.replace(/<w:p>(<w:pPr>.*?<\/w:pPr>)?(.*?)<\/w:p>/g, function (whole, pPr, rest) {
    if (!pPr || /<w:drawing/.test(rest) || /w:lineRule=/.test(pPr)) return whole;
    var sizes = [];
    rest.replace(/<w:sz w:val="(\d+)"/g, function (m, v) {
      sizes.push(parseInt(v, 10));
      return m;
    });
    if (!sizes.length) return whole;
    // Body text in a report is 10pt, as in the PDF.
    rest = rest.replace(/<w:sz w:val="21"\/><w:szCs w:val="21"\/>/g, '<w:sz w:val="20"/><w:szCs w:val="20"/>');
    sizes = sizes.map(function (v) {
      return v === 21 ? 20 : v;
    });
    var line = Math.round(Math.max.apply(null, sizes) * 11.5);
    var isHeading = /<w:pStyle w:val="Heading/.test(pPr);
    var out = pPr.replace(/<w:spacing ([^>]*?)\/>/, function (m, attrs) {
      if (isHeading) attrs = attrs.replace('w:before="240"', 'w:before="120"').replace('w:after="120"', 'w:after="60"');
      else attrs = attrs.replace('w:after="240"', 'w:after="80"');
      return '<w:spacing ' + attrs + ' w:line="' + line + '" w:lineRule="exact"/>';
    });
    // Heading 3 in the skeleton is indented 1 inch; a report heading starts at the margin.
    if (/<w:pStyle w:val="Heading3"/.test(out) && !/<w:ind /.test(out)) out = out.replace(/<w:jc /, '<w:ind w:left="0" w:firstLine="0"/><w:jc ');
    return '<w:p>' + out + rest + '</w:p>';
  });
}

/**
 * Layout blocks Word cannot lay out (the page-1 hero, the target bar, the metric rings, the building status
 * cards, the bar charts, every flex or grid row of several children). Each one is drawn from the LIVE page with
 * html2canvas at 2.5x (the same scale as the PDF, RPT_PDF_RASTER_SCALE) and put into the detached clone as one
 * picture, so Word shows what the PDF shows. Text paragraphs, headings and data tables are NOT in this list:
 * they stay real Word text. A flex column of plain text and the Key Findings rows (.rpt-finding) also stay text.
 * livePages and clonePages must have the same structure (the clone is made with cloneNode(true) and not yet changed).
 */
var _DOCX_VISUAL_SELECTORS = '.rpt-hero,.rpt-vs-box,.rpt-progress-bar,.rpt-gauge-row,.rpt-chart-box';
var _DOCX_VISUAL_SCALE = 2.5;
async function _docxRasterizeVisualBlocks(livePages, clonePages) {
  await chLoadLib('html2canvas'); // Matt 2026-11-19 d184cc83: load on first use
  for (var pi = 0; pi < livePages.length; pi++) {
    var live = livePages[pi];
    var all = live.querySelectorAll('*');
    var cloneAll = clonePages[pi].querySelectorAll('*');
    if (all.length !== cloneAll.length) continue;
    var picked = [];
    for (var i = 0; i < all.length; i++) {
      var e = all[i];
      if (e.closest('table,.rpt-footer,.rpt-footer-label,.rpt-pg-footer-pagenum,.rpt-int-hdr,.csc-header-img,.sc-export-bar')) continue;
      var cs = getComputedStyle(e);
      var isLayout =
        /flex|grid/.test(cs.display) && e.children.length >= 2 && !e.matches('.rpt-finding') && cs.flexDirection !== 'column';
      if (!isLayout && !e.matches(_DOCX_VISUAL_SELECTORS)) continue;
      var r = e.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      // outermost only: a block inside an already picked block is part of its picture
      var inside = false;
      for (var k = picked.length - 1; k >= 0; k--) {
        if (picked[k].el.contains(e)) {
          inside = true;
          break;
        }
      }
      if (!inside) picked.push({ el: e, idx: i, w: r.width, h: r.height });
    }
    for (var j = 0; j < picked.length; j++) {
      var canvas = await html2canvas(picked[j].el, {
        scale: _DOCX_VISUAL_SCALE,
        backgroundColor: '#ffffff',
        logging: false,
        useCORS: true,
      });
      var img = document.createElement('img');
      img.setAttribute('src', canvas.toDataURL('image/png'));
      img.setAttribute('alt', '');
      img.setAttribute('data-dx-visual', '1');
      img.setAttribute('style', 'display:block;width:' + picked[j].w + 'px;height:' + picked[j].h + 'px');
      var target = cloneAll[picked[j].idx];
      if (target.parentNode) target.parentNode.replaceChild(img, target);
      canvas.width = canvas.height = 0;
    }
  }
}

/**
 * Step 5 entry point. Translate one or more `.rpt-page` (or any container)
 * elements, in order, into a single documentXml BODY string ready for
 * _docxAssemble(), plus the images (opts.images) and the dynamically
 * allocated list-numbering instances (opts.numIds) that must both be passed
 * through to it.
 *
 * ── PAGINATION (U5 / RC-B rebuild, 2026-08-02) ──────────────────────────────
 *
 * The source `.rpt-page` elements are pre-paginated for the BROWSER preview,
 * whose page box is taller than the body column Word actually has. Word's
 * usable body height here is 13329 twips = 666.45pt (see the page-budget block
 * near the top of this file); the 2026-08-02 defect register measured
 * pre-paginated blocks at 726pt and 707pt. Emitting an unconditional forced
 * break at the end of an over-budget block is the worst of both worlds: Word
 * fills one physical page, spills the remainder onto a second, and the forced
 * break then ends that second page immediately -- a near-empty sheet at every
 * such boundary, plus a table split that the design never intended (D-06) and
 * the blank/near-blank page the user reported (D-07).
 *
 * So the break is now BUDGETED rather than unconditional:
 *
 *   - A source page whose estimated height FITS the remaining budget keeps its
 *     forced break. This costs nothing and preserves every design boundary
 *     that is actually achievable -- notably the cover page, which is short and
 *     always fits, so a cover never gains body content underneath it.
 *   - A source page that OVERFLOWS has already lost its page-boundary premise:
 *     Word is going to break it wherever the column runs out no matter what we
 *     emit. Adding a forced break after it only guarantees an extra sparse
 *     sheet, so the break is suppressed and the content simply flows on. The
 *     split that does happen is then Word's own, at a row boundary
 *     (w:cantSplit on every row) with the header row repeated (w:tblHeader),
 *     and headings stay attached to what they introduce (w:keepNext).
 *
 * This is the "budget against Word's real 666.45pt" option from the fix plan,
 * NOT the "drop all forced breaks" option: dropping them all would let page 2
 * content climb onto the cover page. The running fill starts already spent by
 * the page-1 letterhead spacer (_DOCX_LETTERHEAD_SPACER_TWIPS), because that
 * clearance is real page-1 budget.
 *
 * The height figure is an ESTIMATE (_docxEstimateBodyHeightPt -- Arial metrics
 * and average advance width, not a typesetter). It decides only whether to
 * emit or suppress a break that Word would otherwise be forced to work around,
 * so being a few points out changes nothing structural.
 *
 * ── HOW THE BREAK IS EMITTED ────────────────────────────────────────────────
 *
 * Never as a paragraph whose only content is the break. That construct
 * (`<w:p><w:r><w:br w:type="page"/></w:r></w:p>`) still needs a line of
 * vertical space; when the preceding content already reaches the bottom
 * margin, Word pushes the WHOLE paragraph onto a fresh sheet and its own
 * forced break then turns that sheet into a genuinely blank page (reproduced
 * 2026-07-31: Client D EMS Agreement page 2 of an 8-page render came back with one
 * character, "2" -- the footer page number and nothing else). The register
 * found these still shipping at body index 16 and 36 (Audit), 36 (Proposal)
 * and 98 (Agreement) -- every one of them the fallback path below, taken
 * whenever a source page ended in a table. Both emission paths are now
 * zero-paragraph:
 *
 *   1. Preferred: splice `<w:br w:type="page"/>` into the LAST run position of
 *      the preceding page's own final paragraph -- one extra invisible run on
 *      content that was always going to render.
 *   2. Page ends in a table (no paragraph to attach to): put
 *      `<w:pageBreakBefore/>` on the NEXT page's first paragraph instead (for
 *      a table, that is the first paragraph of its first cell, which is
 *      exactly where Word puts it itself). Still zero extra blocks.
 *
 * Returns { xml: string, images: array<{bytes, extension, mediaIndex}>,
 *           numIds: array<{numId, abstractNumId}>,
 *           pageBudget: array<{index, heightPt, budgetPt, fits, breakMode}> }.
 * `pageBudget` is diagnostics only -- callers may ignore it.
 */
function _docxTranslatePages(pageEls) {
  var ctx = {
    images: [],
    imageCounter: 100,
    numAllocations: [],
    nextNumId: _DOCX_NUMID_ALLOC_START,
    _cssVarCache: {}, // memoizes _docxResolveCssVarColor()'s --rpt-* lookups for this translation run
  };

  // Walk ALL childNodes (elements AND loose text) via
  // _docxTranslateBlockChildren -- NOT pageEls[p].children, which the DOM
  // defines as elements-only and would silently drop loose text nodes sitting
  // directly at page-root position (fix/docx-writer-step5-adversarial,
  // 2026-07-31). Kept as per-page arrays so the budget pass below can measure
  // each source page and attach its break to real content.
  var perPage = [];
  for (var p = 0; p < pageEls.length; p++) {
    perPage.push(_docxTranslateBlockChildren(pageEls[p], ctx));
  }

  var budget = [];
  var _isReportDoc = pageEls.some(function (pe) {
    return pe.querySelector && pe.querySelector('[data-dx-border]');
  });
  var remainingPt = _DOCX_USABLE_HEIGHT_PT - (_isReportDoc ? _DOCX_LETTERHEAD_SPACER_COMPACT_TWIPS : _DOCX_LETTERHEAD_SPACER_TWIPS) / 20; // page 1 starts partly spent
  for (var i = 0; i < perPage.length; i++) {
    var blocks = perPage[i];
    var heightPt = _docxEstimateBodyHeightPt(blocks.join(''), _DOCX_CONTENT_WIDTH_TWIPS);
    var fits = heightPt <= remainingPt;
    var breakMode = 'none';

    // Every source page (a report section) starts on a new Word page, whether or not the estimate fits.
    // A page marked data-flow continues the text of the page before it (a flowed section): no break, Word fills the sheet (Matt 2026-11-19).
    var _nextFlows = i < perPage.length - 1 && pageEls[i + 1].getAttribute && pageEls[i + 1].getAttribute('data-flow') === '1';
    if (_nextFlows) breakMode = 'flow';
    if (i < perPage.length - 1 && !_nextFlows) {
      // pageBreakBefore on the next page's first block (a paragraph, or the first paragraph of a table's first
      // cell). Never a break run in the last paragraph: that paragraph can itself land on a fresh sheet and
      // leave a blank page.
      var next = perPage[i + 1];
      var target = -1;
      for (var n = 0; n < next.length; n++) {
        if (typeof next[n] === 'string' && next[n]) {
          target = n;
          break;
        }
      }
      if (target >= 0) {
        next[target] = _docxApplyPageBreakBefore(next[target]);
        breakMode = 'pageBreakBefore';
      } else {
        breakMode = 'dropped'; // next page is empty -- nothing to break to
      }
    }

    budget.push({
      index: i,
      heightPt: Math.round(heightPt * 10) / 10,
      budgetPt: Math.round(remainingPt * 10) / 10,
      fits: fits,
      breakMode: breakMode,
    });

    // 'dropped' means the next page produced no blocks at all, so no break was
    // actually emitted -- it must NOT reset the fill like a real break would.
    if (breakMode === 'pageBreakBefore') {
      remainingPt = _DOCX_USABLE_HEIGHT_PT;
    } else if (fits) {
      remainingPt = remainingPt - heightPt; // no break emitted: same sheet keeps filling
    } else {
      // Overflowed: Word carries the surplus onto following sheets. What is
      // left of the sheet the surplus lands on is the next page's budget.
      var overflow = (heightPt - remainingPt) % _DOCX_USABLE_HEIGHT_PT;
      remainingPt = _DOCX_USABLE_HEIGHT_PT - overflow;
    }
  }

  var allBlocks = [];
  for (var q = 0; q < perPage.length; q++) allBlocks = allBlocks.concat(perPage[q]);
  var isReport = _isReportDoc;
  if (isReport) {
    allBlocks = allBlocks.map(_docxTightenReportXml);
    // A paragraph right above a table (a note under a heading) stays with the table.
    allBlocks = allBlocks.map(function (b, bi) {
      var nextB = allBlocks[bi + 1];
      if (typeof b === 'string' && /^<w:p><w:pPr>/.test(b) && !/<w:keepNext\/>/.test(b) && typeof nextB === 'string' && /^<w:tbl>/.test(nextB)) {
        return b.replace(/^<w:p><w:pPr>(<w:pStyle w:val="[^"]*"\/>)?/, '<w:p><w:pPr>$1<w:keepNext/>');
      }
      return b;
    });
  }
  return { xml: allBlocks.join(''), images: ctx.images, numIds: ctx.numAllocations, pageBudget: budget, isReport: isReport };
}

/** Single-page convenience wrapper around _docxTranslatePages(). */
function _docxTranslatePage(pageEl) {
  return _docxTranslatePages([pageEl]);
}
