/* ══════════════════════════════════════════
         CSV IMPORT FOR METER BILLS
      ══════════════════════════════════════════ */
let _csvImportMid = null;
let _csvImportRows = [];

// #86: Drop handler for the Utility Data empty-meter drop zone.
// Routes PDF files to the PDF/OCR extraction pipeline; CSV files to the CSV import modal.
function udMeterDropHandler(e, mid) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag');
  const files = Array.from(e.dataTransfer.files);
  if (!files.length) return;
  const file = files[0];
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    // Navigate to PDF/OCR page and process the file there
    sv('view-pdf');
    // Small delay to let the view render before we trigger the extraction
    setTimeout(() => {
      if (window._pdfQueue) {
        appendToQueue([file]);
      } else {
        processPDF(file);
      }
    }, 150);
    showToast('Sending to PDF extractor…');
  } else {
    // CSV — open the normal import modal
    openCsvImportForMeter(mid);
    // Then process the file directly
    processBillCsvFile(file);
  }
}

// Resolves udSelProjId/udSelBldgId from the active embed wrapper when in project-embed mode.
// Call this at the top of any handler that reads those globals but may fire after
// renderProjUDBody restores them to pre-embed values. Safe to call in standalone mode (no-op).
function _syncEmbedUDContext() {
  if (window._udActiveWrap && window._udActiveWrap.id) {
    const m2 = window._udActiveWrap.id.match(/^proj-ud-body-(\d+)$/);
    if (m2) {
      const pid = Number(m2[1]);
      udSelProjId = pid;
      if (typeof projUDSelBldg !== 'undefined' && projUDSelBldg[pid]) {
        udSelBldgId = projUDSelBldg[pid];
      }
    }
  }
}

function openCsvImportForMeter(mid) {
  _csvImportMid = mid;
  _csvImportRows = [];
  const ctx = resolveUDMeter(mid);
  if (!ctx) {
    showToast('Meter not found — try re-selecting the meter', 'warn');
    return;
  }
  const { m } = ctx;

  const isElec = m.commodity === 'Electric',
    isGas = m.commodity === 'Gas';
  let cols = '',
    note = '';
  const fullSchemaNote =
    ' Also accepts the full "Export Utility Data" CSV schema — any column whose header exactly ' +
    'matches an app field name (e.g. onPeakKwh, offPeakKwh, demandCharge, onPeakRate, offPeakRate, ' +
    'rateSchedule, customerCharge, accountNumber, startRead, endRead) is imported too, so an ' +
    'exported CSV re-imports with every field intact.';
  if (isElec) {
    cols =
      'start_date, end_date, kwh, actual_kw, billed_kw, facilities_kw, actual_kw_cost, facilities_kw_cost, kwh_cost, total_cost';
    note =
      'start_date and end_date required. Numeric columns: kwh, actual_kw, billed_kw, facilities_kw, actual_kw_cost, facilities_kw_cost, kwh_cost, total_cost.' +
      fullSchemaNote;
  } else if (isGas) {
    cols = 'start_date, end_date, therms, therm_cost';
    note = 'start_date and end_date required. Optional: therms, therm_cost.' + fullSchemaNote;
  } else {
    cols = 'start_date, end_date, usage, cost';
    note = 'start_date and end_date required. Optional: usage, cost.' + fullSchemaNote;
  }

  document.getElementById('billCsvColGuide').textContent = cols;
  document.getElementById('billCsvColNote').textContent = note;
  document.getElementById('billCsvModalTitle').textContent =
    '📥 Import Bills — ' + m.commodity + ' · ' + (m.provider || 'Meter');
  document.getElementById('billCsvPreviewWrap').style.display = 'none';
  document.getElementById('billCsvImportBtn').style.display = 'none';
  document.getElementById('billCsvDropLabel').textContent = 'Drop CSV file or click to browse';
  document.getElementById('billCsvInput').value = '';
  document.getElementById('billCsvModal').classList.add('open');
}

function closeBillCsvModal() {
  document.getElementById('billCsvModal').classList.remove('open');
  _csvImportMid = null;
  _csvImportRows = [];
}
function handleBillCsvDrop(e) {
  e.preventDefault();
  document.getElementById('billCsvDrop').classList.remove('drag');
  const f = e.dataTransfer.files[0];
  if (f) processBillCsvFile(f);
  else showToast('No file detected in drop — try again', 'warn');
}
function handleBillCsvFile(e) {
  const f = e.target.files[0];
  if (f) processBillCsvFile(f);
  else showToast('No file selected', 'warn');
}

function processBillCsvFile(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      parseBillCsv(e.target.result, file.name);
    } catch (err) {
      console.error('parseBillCsv failed', err);
      showToast('CSV parse error: ' + (err && err.message ? err.message : String(err)), 'warn');
    }
  };
  reader.onerror = () => {
    showToast('Could not read the file — try again', 'warn');
  };
  reader.readAsText(file);
}

// Searches every project/building for a meter by id. Used as a fallback in resolveUDMeter when
// udSelProjId/udSelBldgId are stale or unset (e.g. the CSV modal was opened for a meter inside an
// embedded project view, then a re-render elsewhere reset the active project/building globals
// before the file was actually read). Returns { b, m } or null.
function _findMeterAcrossProjects(mid) {
  // utilityData is keyed by customerId (Customer/Multi-Project) — one entry per
  // customer already, so no cross-project dedup is needed here.
  for (const cid in utilityData) {
    const bldgs = getCustomerBuildings(cid) || [];
    for (const b of bldgs) {
      const m = (b.meters || []).find((mm) => mm.id === mid);
      if (m) return { b, m };
    }
  }
  return null;
}

// ONE shared meter-lookup helper for every meter-scoped Utility Data action (CSV import open/parse/
// commit, bill delete, etc.) — do not re-implement this per button. Works from whichever Utility
// Data view is currently open (standalone udDetailWrap or a project-embed proj-ud-body-N tab):
// syncs udSelProjId/udSelBldgId from the active embed wrap, then falls back to a project-wide
// search by meter id if the synced building doesn't contain it (covers a stale/detached embed wrap
// left over from a building switch). Returns { b, m } or null — never throws.
function resolveUDMeter(mid) {
  _syncEmbedUDContext();
  let b = getUDBldg(udSelProjId, udSelBldgId);
  let m = b ? b.meters.find((mm) => mm.id === mid) : null;
  if (!m) {
    const found = _findMeterAcrossProjects(mid);
    if (found) {
      b = found.b;
      m = found.m;
    }
  }
  return b && m ? { b, m } : null;
}

// Single-meter dialog: parse one file for the open meter and show its preview.
function parseBillCsv(text, fname) {
  const ctx = resolveUDMeter(_csvImportMid);
  if (!ctx) {
    showToast('Meter not found — close and re-open the import dialog for this meter', 'warn');
    return;
  }
  const { m } = ctx;
  const res = parseBillCsvText(text, m);
  if (res.error) {
    showToast(res.error, 'warn');
    return;
  }
  _csvImportRows = res.rows;
  showBillCsvPreview(_csvImportRows, m, fname, res.warnings);
}

// THE CSV line splitter (one rule for the bill reader, the building / meter list reader and the many-file
// bill planner): drops a leading byte-order mark, splits on line breaks, trims, ignores blank lines.
// A line break inside a quoted cell is not supported (csvParseLine reads one line at a time, so a stray
// quote mark such as 5" cannot swallow the rest of the file if lines were joined).
function _csvTextLines(text) {
  return String(text == null ? '' : text)
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l);
}

// THE bill CSV reader (one rule for the one-meter dialog and the many-file import). Pure: reads the
// text for meter m's commodity, writes nothing. Returns {rows, warnings} or {error}.
function parseBillCsvText(text, m) {
  const isElec = m.commodity === 'Electric',
    isGas = m.commodity === 'Gas';

  // Split lines, ignore blanks
  const lines = _csvTextLines(text);
  if (lines.length < 2) return { error: 'CSV appears empty — file has no data rows' };

  // Detect header row
  const first = lines[0].toLowerCase();
  const hasHeader = /date|month|start|end|kwh|therm|usage/.test(first);
  const dataLines = hasHeader ? lines.slice(1) : lines;

  // Parse header to find column indices
  const hdr = hasHeader
    ? lines[0]
        .toLowerCase()
        .split(',')
        .map((h) => h.trim())
    : null;
  const ci = (names) => {
    if (!hdr) return -1;
    // Exact match first (b4b257cd): try every candidate name for an EXACT
    // header-cell match before the token pass. Needed now that full-schema
    // export headers coexist on one row: "demandCharge" and "meterReadStart"
    // both hold the words "demand"/"start", so an exact match against the
    // real column name must always win over a loose match.
    for (const n of names) {
      const i = hdr.indexOf(n);
      if (i >= 0) return i;
    }
    // Token pass (one rule for every column). A header matches an alias only when the alias
    // words appear as WHOLE words in the header ("to" never matches "Total"). A header that
    // carries a class word (cost, id, date) is claimed only by aliases of the same class:
    // "Energy Cost" is never kWh, "Demand Cost" is never kW, "Bill ID" is never the bill cost,
    // "Bill Date" is never the bill cost, "Start Date" still matches 'start'.
    // Glued words ("TotalCharges", "TotalkWh", "BillID") are split into the known words
    // (this call's alias words + class words + "total"), fewest pieces, so the same rule applies.
    const vocab = new Set(['total', 'cost', 'charge', 'charges', 'rate', 'amount', 'price', 'id', 'number', 'date']);
    for (const n of names) for (const w of n.toLowerCase().match(/[a-z0-9$#]+/g) || []) vocab.add(w);
    const split = (w) => {
      const best = [[]];
      for (let e = 1; e <= w.length; e++) {
        best[e] = null;
        for (let b = 0; b < e; b++) {
          if (best[b] && vocab.has(w.slice(b, e)) && (!best[e] || best[b].length + 1 < best[e].length))
            best[e] = best[b].concat(w.slice(b, e));
        }
      }
      return best[w.length];
    };
    const tok = (x) => {
      const out = [];
      for (const w of x.toLowerCase().match(/[a-z0-9$#]+/g) || []) {
        const sp = vocab.has(w) ? null : split(w);
        if (sp) out.push(...sp);
        else out.push(w);
      }
      return out;
    };
    const classOf = (t, isAlias) => {
      const c = new Set();
      for (const w of t) {
        if (/^(cost|charge|charges|rate|amount|price)$/.test(w)) c.add('cost');
        if (/^(id|#|number|num|no)$/.test(w)) c.add('id');
        if (isAlias && w === 'total') c.add('cost'); // an alias "total" names the bill cost, so "Total Charges" is its header
        if (w === 'date' || (isAlias && /^(start|begin|from|end|to|thru|through)$/.test(w))) c.add('date');
      }
      return c;
    };
    const has = (t, a) => {
      for (let k = 0; k + a.length <= t.length; k++) if (a.every((w, j) => t[k + j] === w)) return true;
      return false;
    };
    for (const n of names) {
      const a = tok(n);
      const ac = classOf(a, true);
      const i = hdr.findIndex((h) => {
        const t = tok(h);
        if (!a.length || !has(t, a)) return false;
        for (const c of classOf(t, false)) if (!ac.has(c)) return false;
        return true;
      });
      if (i >= 0) return i;
    }
    return -1;
  };

  // Column index lookups.
  // Each ci() list includes BOTH underscore/space display names AND camelCase internal names
  // so that a CSV exported from the Bills tab can be re-imported without losing cost columns.
  const iStart = hdr ? Math.max(ci(['start', 'begin', 'from']), 0) : 0;
  const iEnd = hdr ? (ci(['end', 'to', 'thru', 'through']) > -1 ? ci(['end', 'to', 'thru', 'through']) : 1) : 1;
  const iKwh = hdr ? ci(['kwh', 'consumption', 'usage', 'energy']) : 2;
  const iDemand = hdr ? ci(['actual_kw', 'actual kw', 'demand_kw', 'demand kw', 'peak kw', 'demand', 'demandkw']) : 3;
  // camelCase aliases: 'billedkw' matches export header 'billedKW' (lowercased by hdr processing)
  const iBilledKW = hdr ? ci(['billed_kw', 'billed kw', 'billkw', 'bill_kw', 'billedkw']) : 4;
  const iFacKW = hdr ? ci(['facilities_kw', 'facilities kw', 'fac_kw', 'facility kw', 'fac kw', 'fackw']) : 5;
  // camelCase alias: 'kwcost' matches export header 'kwCost'
  const iKwCost = hdr ? ci(['kw_cost', 'kw cost', 'demand cost', 'demand$', 'demand_cost', 'kwcost']) : 6;
  const iFacKWCst = hdr
    ? ci([
        'facilities_kw_cost',
        'facilities kw cost',
        'actual_kw_cost',
        'fac_kw_cost',
        'fac kw cost',
        'facility kw cost',
        'fackwcost', // camelCase alias: matches export header 'facKWCost'
      ])
    : 7;
  // camelCase alias: 'kwhcost' matches export header 'kwhCost'
  const iKwhCst = hdr ? ci(['kwh_cost', 'kwh cost', 'energy cost', 'energy$', 'energy_cost', 'kwhcost']) : 8;
  const iTotCst = hdr
    ? ci(
        ['total_cost', 'total cost', 'total$', 'bill amount', 'bill total', 'bill', 'amount', 'total', 'totalcost'],
      )
    : isElec
      ? 9
      : 3;
  const iTherms = hdr ? ci(['therms', 'therm', 'gas', 'ccf', 'mmbtu', 'mcf']) : 2;
  // camelCase alias: 'thermcost' matches export header 'thermCost'
  const iThCost = hdr ? ci(['therm_cost', 'therm cost', 'gas cost', 'gas$', 'thermcost']) : 3;
  const iUsage = hdr ? ci(['usage', 'consumption', 'hcf', 'kgal', 'mlb']) : 2;
  const iCost = hdr ? ci(['cost', 'total', 'amount', 'bill$']) : 3;

  // Full-schema exact-name columns (b4b257cd): BILL_SCHEMA is the single
  // source of truth for every field the app's own "Export Utility Data" CSV
  // can emit (the exporter's headers ARE these camelCase keys — see
  // _getExportSelectedBills/_doExport in utility-data.js). Any CSV header
  // that matches one of these keys EXACTLY (case-insensitive; no substring
  // fuzz like the ci() aliases above) gets copied straight onto the row, so
  // an exported CSV round-trips every field — reads, rates, demand,
  // on/off-peak, account info — not just the minimal set above.
  const _schemaEntries = hdr
    ? _billSchemaFor(m.commodity).filter((e) => e.key && e.key !== 'start' && e.key !== 'end')
    : [];

  const parsed = [];
  const warnings = [];

  dataLines.forEach((line, idx) => {
    const cols = csvParseLine(line);
    if (cols.length < 2) return;

    const rawStart = (cols[iStart] || '').trim().replace(/"/g, '');
    const rawEnd = (iEnd >= 0 ? cols[iEnd] || '' : '').trim().replace(/"/g, '');
    const startD = parseFlexDate(rawStart);
    const endD = parseFlexDate(rawEnd);

    if (!startD) {
      warnings.push(
        'Row ' + (idx + 1 + (hasHeader ? 1 : 0)) + ': could not parse start date "' + rawStart + '"',
      );
      return;
    }

    // Derive end date if missing — last day of start month
    const effectiveEnd = endD || lastDayOfMonth(startD);

    const row = { id: 'r' + Date.now() + Math.random(), start: startD, end: effectiveEnd };

    // A typed ERASE cell is the only way a CSV clears a stored value. It reads as _ERASE_MARK here,
    // and the scan after the commodity branch turns it into null plus a row._erase key. A blank
    // cell reads as null and never touches the stored value (see importBillCsvRows).
    const g = (i) => {
      if (i < 0 || !cols[i] || cols[i].trim() === '') return null;
      if (_isEraseCell(cols[i])) return _ERASE_MARK;
      return parseBillNumber(cols[i]);
    };
    const gs = (i) => (i >= 0 && cols[i] ? cols[i].trim().replace(/"/g, '') : '');

    if (isElec) {
      // Write-side keys must match BILL_SCHEMA.Electric so the schema-driven Bills
      // table / Edit modal display these values (kwCost/kwhCost were legacy names
      // the current display path never reads — see LEGACY_PASSTHROUGH below).
      row.kwh = g(iKwh);
      row.demandKW = g(iDemand);
      row.billedKW = g(iBilledKW);
      row.facKW = g(iFacKW);
      row.demandCharge = g(iKwCost); // schema: 'Billed kW Charge'
      row.facilitiesCharge = g(iFacKWCst); // schema: 'Facilities Charge' (the one written name)
      row.onPeakCost = g(iKwhCst); // schema: 'Energy On-Peak Charge' — CONDENSED_CATEGORIES.Electric
      // sums onPeakCost+offPeakCost for "kWh Cost $", so a single non-split energy
      // cost column is fully represented by onPeakCost alone.
      row.totalCost = g(iTotCst);
    } else if (isGas) {
      // schema keys: naturalGasTherms/naturalGasCCF, gasCharge, totalCost (BILL_SCHEMA.Gas).
      const gThermVal = g(iTherms);
      const thermsHdrText = hdr && iTherms >= 0 ? hdr[iTherms] : '';
      // Store the value in the unit the header names (source unit kept). Therms is the default.
      if (/ccf/.test(thermsHdrText)) {
        row.naturalGasCCF = gThermVal;
      } else if (/mcf/.test(thermsHdrText)) {
        row.naturalGasMCF = gThermVal;
      } else if (/mmbtu/.test(thermsHdrText)) {
        row.naturalGasMMbtu = gThermVal;
      } else {
        row.naturalGasTherms = gThermVal;
      }
      row.gasCharge = g(iThCost);
      // No dedicated total_cost column in the basic gas CSV format (start_date,end_date,
      // therms,therm_cost) — therm_cost IS the total bill in that case. Prefer an explicit
      // total-cost column (full-schema export re-import) when one is actually detected.
      const gTotCst = g(iTotCst);
      row.totalCost = gTotCst != null ? gTotCst : row.gasCharge;
    } else {
      // Water / Sewer / Stormwater / Propane — write the exact BILL_SCHEMA key per
      // commodity so the schema-driven display reads real values instead of the
      // legacy generic row.usage/row.cost (never read by the current display path).
      const gCostVal = g(iCost);
      const gTotCst2 = g(iTotCst);
      if (m.commodity === 'Water') {
        row.waterUsage = g(iUsage);
        row.waterCharge = gCostVal;
      } else if (m.commodity === 'Sewer') {
        row.sewerUsage = g(iUsage);
        row.sewerCharge = gCostVal;
      } else if (m.commodity === 'Stormwater') {
        row.stormWaterCharge = gCostVal;
      } else if (m.commodity === 'Propane') {
        row.gallonsDelivered = g(iUsage);
      } else {
        // Unrecognized commodity — no schema to target, keep legacy fields as a
        // last-resort so the raw numbers aren't silently dropped.
        row.usage = g(iUsage);
        row.cost = gCostVal;
      }
      row.totalCost = gTotCst2 != null ? gTotCst2 : gCostVal;
    }

    Object.keys(row).forEach((k) => {
      if (row[k] === _ERASE_MARK) {
        row[k] = null;
        (row._erase = row._erase || []).push(k);
      }
    });

    // Full-schema exact-name pass. Runs AFTER the alias assignments above so
    // it can fill in everything the aliases don't cover (account info, reads,
    // on/off-peak, per-unit rates, demand/facilities/tax/fee charges, etc.)
    // without a blank alias column ever clobbering a value found here, or
    // vice versa: skip entirely when the column is blank (stays unset, never
    // coerced to 0) and skip when the row already holds a real value for
    // that key from the alias pass.
    _schemaEntries.forEach((entry) => {
      const idx = hdr.indexOf(entry.key.toLowerCase());
      if (idx < 0) return;
      const raw = cols[idx];
      if (raw === undefined || raw.trim() === '') return; // blank cell — leave unset
      if (_isEraseCell(raw)) {
        (row._erase = row._erase || []).push(entry.key);
        return;
      }
      if (row[entry.key] !== undefined && row[entry.key] !== null) return; // already set — don't clobber
      const isNumericType =
        entry.type === 'number' || entry.type === 'currency' || entry.type === 'rate5' || entry.type === 'rate3';
      if (isNumericType) {
        const n = parseBillNumber(raw);
        if (n !== null) row[entry.key] = n;
      } else {
        row[entry.key] = raw.trim().replace(/"/g, '');
      }
    });

    // Facilities kW Cost is written under ONE name, facilitiesCharge (the BILL_SCHEMA key). The old
    // facKWCost copy is not written any more (2026-10-05 audit step 7); getBillFacKWCost reads both.

    // Sync gas usage to canonical therms (Fix [therms-unit-2026-06-22] in saveBillRow(),
    // mirrored here) so CSV-imported gas bills populate row.therms — the field
    // computations/savings.js reads for measure-savings — not just naturalGasTherms/CCF.
    // The one resolver (computations/savings.js resolveGasUsageTherms) does the unit math.
    if (isGas) {
      // Native gas fields only: a passthrough `therms` cell must not outrank the unit column.
      const _rt = resolveGasUsageTherms({
        naturalGasTherms: row.naturalGasTherms,
        naturalGasCCF: row.naturalGasCCF,
        naturalGasMCF: row.naturalGasMCF,
        naturalGasMMbtu: row.naturalGasMMbtu,
        thermFactor: row.thermFactor,
      });
      if (_rt) row.therms = _rt;
    }

    parsed.push(row);
  });

  if (!parsed.length) {
    return {
      error:
        'No valid rows found in CSV — could not find a usable start date column' +
        (hasHeader ? ' (checked header: "' + hdr.join(', ') + '")' : ' (no header row detected)'),
    };
  }

  // Deduplicate: collapse exact duplicate start dates only (same bill entered twice).
  // DO NOT deduplicate by normMonth — split-month bills (e.g. 2/1–2/15 and 2/15–3/1) must
  // both survive so getNormRows can prorate them correctly across calendar months.
  const byStart = {};
  parsed.forEach((r) => {
    const key = r.start; // exact start date YYYY-MM-DD
    if (!byStart[key]) byStart[key] = r;
    else {
      // Keep row with more non-null data fields (0 is valid data, not missing)
      const exScore = Object.values(byStart[key]).filter((v) => v !== null && v !== undefined && v !== '').length;
      const newScore = Object.values(r).filter((v) => v !== null && v !== undefined && v !== '').length;
      if (newScore > exScore) byStart[key] = r;
    }
  });
  return { rows: Object.values(byStart).sort((a, b) => _parseISO(a.start) - _parseISO(b.start)), warnings };
}

// Typed marker that erases one stored value on re-import. A blank cell keeps the stored value.
const _ERASE_MARK = ' erase';
function _isEraseCell(raw) {
  return String(raw).trim().replace(/"/g, '').toUpperCase() === 'ERASE';
}

// Copies the CSV row onto the stored bill. Blank cells keep the stored value; only the typed
// ERASE marker clears a field. The stored bill id is kept.
// Item c-b6665a0f: a value the user corrected by hand (billFieldUserOwned) is kept when
// the CSV carries a different value for it. Only the typed ERASE marker clears such a
// value. Returns how many hand-corrected values were kept.
function _mergeCsvRowIntoBill(bill, r) {
  let keptCorrected = 0;
  Object.keys(r).forEach((k) => {
    if (k === 'id' || k === '_erase') return;
    const v = r[k];
    if (!billHasValue(v)) return;
    if (billFieldUserOwned(bill, k)) {
      if (!sameBillValue(bill[k], v)) keptCorrected++;
      return;
    }
    bill[k] = v;
  });
  (r._erase || []).forEach((k) => {
    bill[k] = null;
  });
  return keptCorrected;
}

function parseFlexDate(s) {
  if (!s) return null;
  s = s.trim();
  // YYYY-MM-DD
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(s))
    return s.length === 10 ? s : s.replace(/^(\d{4})-(\d)-/, '$1-0$2-').replace(/-(\d)$/, '-0$1');
  // MM/DD/YYYY or M/D/YYYY
  const mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mdy) return mdy[3] + '-' + mdy[1].padStart(2, '0') + '-' + mdy[2].padStart(2, '0');
  // MM-DD-YYYY
  const mdy2 = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (mdy2) return mdy2[3] + '-' + mdy2[1].padStart(2, '0') + '-' + mdy2[2].padStart(2, '0');
  // Month YYYY or "Jan 2024"
  const mv = s.match(/^(\w+)[,\s]+(\d{4})$/);
  if (mv) {
    const mo =
      ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(
        mv[1].toLowerCase().slice(0, 3),
      ) + 1;
    if (mo > 0) return mv[2] + '-' + String(mo).padStart(2, '0') + '-01';
  }
  // YYYY-MM
  if (/^\d{4}-\d{2}$/.test(s)) return s + '-01';
  return null;
}

function showBillCsvPreview(rows, m, fname, warnings) {
  const isElec = m.commodity === 'Electric',
    isGas = m.commodity === 'Gas';
  document.getElementById('billCsvDropLabel').textContent = '✓ ' + fname + ' — click to change';
  document.getElementById('billCsvRowCount').textContent =
    rows.length + ' period' + (rows.length !== 1 ? 's' : '') + ' found';

  let thead = '<tr><th>Start</th><th>End</th><th>Days</th><th>Action</th>';
  if (isElec)
    thead +=
      '<th>kWh</th><th>Actual kW</th><th>Facilities kW</th><th>Actual kW Cost</th><th>Facilities kW Cost</th><th>Total $</th>';
  else if (isGas) thead += '<th>Therms</th><th>Cost $</th>';
  else thead += '<th>Usage</th><th>Cost $</th>';
  thead += '</tr>';
  const _storedStarts = new Set((m.bills || []).map((b) => b.start));
  let _nUpdate = 0;

  const tbody = rows
    .map((r) => {
      const days = calcDays(r.start, r.end, m.inclusive !== false); // same toggle as the Bills table
      let cells = '';
      const _d = (v) => (v != null ? v : '—');
      const _dc = (v) => (v != null ? '$' + (+v).toLocaleString() : '—');
      const _dc2 = (v) =>
        v != null ? '$' + (+v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
      if (isElec)
        cells = `<td>${r.kwh != null ? (+r.kwh).toLocaleString() : '—'}</td><td>${_d(r.demandKW)}</td><td>${_d(r.facKW)}</td><td>${_dc(r.demandCharge)}</td><td>${_dc(getBillFacKWCost(r))}</td><td>${_dc2(r.totalCost)}</td>`;
      else if (isGas) {
        const thermsVal = resolveGasUsageThermsOrNull(r);
        cells =
          '<td>' + (thermsVal != null ? (+thermsVal).toLocaleString() : '—') + '</td><td>' + _dc(r.gasCharge) + '</td>';
      } else {
        const usageVal =
          r.waterUsage != null
            ? r.waterUsage
            : r.sewerUsage != null
              ? r.sewerUsage
              : r.gallonsDelivered != null
                ? r.gallonsDelivered
                : r.usage;
        const costVal =
          r.waterCharge != null
            ? r.waterCharge
            : r.sewerCharge != null
              ? r.sewerCharge
              : r.stormWaterCharge != null
                ? r.stormWaterCharge
                : r.cost;
        cells = '<td>' + (usageVal != null ? _escHtml(usageVal) : '—') + '</td><td>' + _dc(costVal) + '</td>';
      }
      const isUpdate = _storedStarts.has(r.start);
      if (isUpdate) _nUpdate++;
      const nErase = (r._erase || []).length;
      const action = isUpdate
        ? 'Update' + (nErase ? ', ' + nErase + ' erased' : ', blanks kept')
        : 'New';
      return (
        '<tr><td>' +
        fmtDate(r.start) +
        '</td><td>' +
        fmtDate(r.end) +
        '</td><td>' +
        days +
        '</td><td>' +
        action +
        '</td>' +
        cells +
        '</tr>'
      );
    })
    .join('');

  document.getElementById('billCsvPreviewTable').innerHTML = '<thead>' + thead + '</thead><tbody>' + tbody + '</tbody>';
  document.getElementById('billCsvPreviewLabel').textContent =
    'Preview — ' +
    rows.length +
    ' period' +
    (rows.length !== 1 ? 's' : '') +
    '';
  let noteEl = document.getElementById('billCsvKeepNote');
  if (!noteEl) {
    noteEl = document.createElement('div');
    noteEl.id = 'billCsvKeepNote';
    noteEl.style.cssText = 'margin-top:8px;font-size:12px;color:var(--text)';
    const tbl = document.getElementById('billCsvPreviewTable');
    tbl.parentElement.insertAdjacentElement('afterend', noteEl);
  }
  noteEl.textContent = _nUpdate
    ? _nUpdate +
      ' period' +
      (_nUpdate !== 1 ? 's match' : ' matches') +
      ' a stored bill. A blank cell means the existing value will be kept. To erase a stored value, type ERASE in that cell.'
    : '';
  document.getElementById('billCsvPreviewWrap').style.display = '';

  const warnEl = document.getElementById('billCsvWarnings');
  if (warnings.length) {
    warnEl.style.display = '';
    warnEl.innerHTML = '⚠️ ' + warnings.map(_escHtml).join('<br>'); // a warning quotes CSV text
  } else {
    warnEl.style.display = 'none';
  }

  document.getElementById('billCsvImportCount').textContent = rows.length;
  document.getElementById('billCsvImportBtn').style.display = '';
}

function importBillCsvRows() {
  if (!_csvImportRows.length || !_csvImportMid) {
    showToast('Nothing to import — re-open the import dialog and choose a CSV', 'warn');
    return;
  }
  const ctx = resolveUDMeter(_csvImportMid);
  if (!ctx) {
    showToast('Meter not found — close and re-open the import dialog for this meter', 'warn');
    return;
  }
  const { m } = ctx;
  const { added, updated, keptCorrected, addedBills } = applyBillRowsToMeter(m, _csvImportRows);
  saveUtilityData();
  closeBillCsvModal();
  udActiveTab = 'bills';
  renderMeterWorkspace();
  showToast(
    'Imported: ' + added + ' new, ' + updated + ' updated' +
      (keptCorrected ? ', ' + keptCorrected + ' hand-corrected value' + (keptCorrected !== 1 ? 's' : '') + ' kept' : '') +
      ' ✓',
  );
  notifyBillsImported(udSelProjId, ctx.b.id, m.id, addedBills);
}

// THE bill CSV commit (one rule for the one-meter dialog and the many-file import): merges parsed rows
// into meter m. A row whose start date is already stored updates that bill (so the same file twice adds
// nothing). Does not save or draw. Returns {added, updated, keptCorrected, addedBills}.
function applyBillRowsToMeter(m, rows) {
  m.bills = m.bills || [];

  // Merge on exact start date — split-month bills (e.g. 2/1 and 2/15) are distinct rows
  const existing = new Set(m.bills.map((r) => r.start));
  let added = 0,
    updated = 0,
    keptCorrected = 0;
  const addedBills = [];
  rows.forEach((r) => {
    const key = r.start;
    if (existing.has(key)) {
      const idx = m.bills.findIndex((b) => b.start === key);
      if (idx >= 0) {
        keptCorrected += _mergeCsvRowIntoBill(m.bills[idx], r);
        updated++;
      }
    } else {
      const { _erase, ...newBill } = r;
      const bill = { id: 'r' + Date.now() + Math.random(), ...newBill };
      m.bills.push(bill);
      addedBills.push(bill);
      existing.add(key);
      added++;
    }
  });

  m.bills.sort((a, b) => _parseISO(a.start) - _parseISO(b.start));
  // Facilities kW backfill (2026-09-23): CSV bill exports rarely print a distinct "Facilities
  // kW" quantity — only the Facilities Charge $ — so a plain CSV import leaves facKW blank on
  // every row (parseBillCsv above sets it to whatever the CSV had, which is null when the
  // column is empty). Unlike the PDF/OCR path (bill-analysis.js), CSV rows have no rate-table
  // to derive a quantity from, so without this pass Facilities kW and Facilities kW Cost stay
  // blank/$0 everywhere downstream (Baseline Data, Bills, Meter Data, the Baseline & BAS
  // Savings Report, and every seasonal $/kW rate that adds facKWCost to billed-kW cost) even
  // though the bill's own facilitiesCharge $ imported fine. _backfillCsvFacilitiesKW fills only
  // the missing quantity, computed from this meter's own billed/demand kW history — never a
  // fabricated constant — and never overwrites a real facKW value already on the row.
  _backfillCsvFacilitiesKW(m);
  return { added, updated, keptCorrected, addedBills };
}

// backfillFacilitiesKW(billsForMeter) — shared Facilities kW derivation core for ONE meter's
// bills. Used by (1) the CSV import path (_backfillCsvFacilitiesKW below) and (2) the
// en_utility_facKW_backfilled_v1 load migration (app/utility-data.js) — same logic for both
// so a bill already sitting in storage gets the exact same repair a fresh CSV import would
// have produced, never a divergent one.
//
// Mutates each bill in place. Fill order — never a guess when none of these apply
// (2026-09-23 cold-review Q2 fix; the old rolling-peak-only version produced 289.8/289.8/333.0
// for Client B Spring Middle's Apr-Jun 2025 against a real, bill-stated 380.16 because its
// 13-row CSV has no prior year of history — see the dashboardlogic entry for the full trace):
//   1. Real value already on the bill (CSV column or prior PDF extraction) — never overwritten.
//   2. The bill's own Facilities Charge $ (getBillFacKWCost, computations/rates.js) divided by
//      a per-kW facilities rate KNOWN from this same meter's OTHER bills that already carry a
//      real facKW and a real charge (averaged across every such bill on the meter) — a real,
//      bill-derived rate, never a fabricated constant.
//   3. The meter's own 12-month rolling-peak billed/demand kW (max, never a sum) — but ONLY
//      when this meter's bill history actually reaches back a full 12 months before this bill
//      (the earliest bill on file for this meter starts on/before this bill's date minus one
//      year). A short history is never extrapolated into a guess.
//   4. None of the above worked — leave bill.facKW blank. Never invented. A blank facKW gives no
//      warning: it changes no cost (cost uses the printed Facilities Charge).
// Returns the count of bills whose facKW was actually filled.
function backfillFacilitiesKW(billsForMeter) {
  if (!billsForMeter || !billsForMeter.length) return 0;
  const facCost = (b) => (typeof getBillFacKWCost === 'function' ? getBillFacKWCost(b) : 0);
  const sorted = billsForMeter.slice().sort((a, b) => _parseISO(a.start) - _parseISO(b.start));
  let filled = 0;

  // Known per-kW facilities rate, averaged from this meter's own bills that already have
  // both a real facKW and a real facilities charge — mirrors the "neighbor consensus rate"
  // pattern app/bill-analysis.js already uses for the PDF path (~L4592-4605).
  const rateSamples = [];
  sorted.forEach((b) => {
    const kw = parseBillNumber(b.facKW);
    const chg = facCost(b);
    if (kw > 0 && chg > 0) rateSamples.push(chg / kw);
  });
  const knownRate = rateSamples.length ? rateSamples.reduce((s, r) => s + r, 0) / rateSamples.length : 0;

  sorted.forEach((bill, i) => {
    if (parseBillNumber(bill.facKW) > 0) {
      return; // never overwrite
    }

    // 2) Derive from the bill's own charge and the known per-kW facilities rate.
    const chg = facCost(bill);
    if (chg > 0 && knownRate > 0) {
      bill.facKW = Math.round((chg / knownRate) * 100) / 100;
      filled++;
      return;
    }

    // 3) 12-month rolling peak — only when a full prior year of this meter's own bills exists.
    const windowStart = _parseISO(bill.start);
    windowStart.setFullYear(windowStart.getFullYear() - 1);
    if (_parseISO(sorted[0].start) <= windowStart) {
      let peak = 0;
      for (let j = 0; j <= i; j++) {
        const cand = sorted[j];
        if (_parseISO(cand.start) < windowStart) continue;
        peak = Math.max(peak, parseBillNumber(cand.billedKW) || parseBillNumber(cand.demandKW));
      }
      if (peak > 0) {
        bill.facKW = peak;
        filled++;
        return;
      }
    }

    // 4) Neither worked — leave blank (no warning).
  });
  return filled;
}

// CSV-import entry point: thin wrapper around backfillFacilitiesKW for a single meter — see
// call site in importBillCsvRows for why this exists.
function _backfillCsvFacilitiesKW(m) {
  if (!m || m.commodity !== 'Electric' || !m.bills || !m.bills.length) return;
  backfillFacilitiesKW(m.bills);
}

const _CHARGE_QTY_PAIRS = {
  onPeakCost: 'onPeakKwh',
  offPeakCost: 'offPeakKwh',
  demandCharge: 'billedKW',
  facilitiesCharge: 'facKW',
};

function _billFieldWarnings(row, commodity) {
  const warnings = {};
  if (commodity !== 'Electric') return warnings;
  // Check charge-without-qty
  Object.entries(_CHARGE_QTY_PAIRS).forEach(([chargeKey, qtyKey]) => {
    const _chargeN = parseBillNumber(row[chargeKey]);
    const _qtyN = parseBillNumber(row[qtyKey]);
    if (_chargeN > 0 && (_qtyN === null || _qtyN === 0)) {
      warnings[qtyKey] = 'Charge of $' + _chargeN.toFixed(2) + ' exists but the quantity is missing';
      warnings[chargeKey] = 'Has charge but no quantity — verify extraction';
    }
  });
  // kWh identity check
  const onPk = parseBillNumber(row.onPeakKwh);
  const offPk = parseBillNumber(row.offPeakKwh);
  const total = parseBillNumber(row.kwh);
  if (onPk > 0 && offPk > 0 && total > 0) {
    const diff = Math.abs(onPk + offPk - total);
    if (diff > 1) {
      const _fmtKwh = (v) => (v % 1 === 0 ? v.toFixed(0) : v.toFixed(2));
      warnings['kwh'] =
        'On-Peak (' +
        _fmtKwh(onPk) +
        ') + Off-Peak (' +
        _fmtKwh(offPk) +
        ') = ' +
        _fmtKwh(onPk + offPk) +
        ' but Total kWh = ' +
        _fmtKwh(total);
    }
  }
  return warnings;
}

/* ── RENDER BILL ROW (used in Bills pane table) ── */
function renderBillRow(row, m, incl, allBills, cols, rowNum) {
  if (incl === undefined) incl = m.inclusive !== false;
  let days = calcDays(row.start, row.end, incl);
  // Propane deliveries use DeliveryDate as both start and end, so
  // calcDays returns 0 when inclusive is false.  Show 1 instead.
  if (days === 0 && row.start && row.start === row.end && m.commodity === 'Propane') days = 1;
  // Show the 📄 button whenever the row has ANY usable PDF reference —
  // either an old per-bill pdfBillId OR a shared pdfKey. Bills saved via the
  // batch shared-key path (_ensureBatchPdfStored) may legitimately have no
  // pdfBillId but still have a valid pdfKey pointing at IndexedDB or the
  // localStorage fallback, and gating on pdfBillId alone hides the button for
  // those rows. viewSavedPDF already handles an empty first arg gracefully.
  const pdfLookupId = row.pdfBillId || row.id || '';
  const pdfBtn =
    billHasPdf(row) && (row.pdfBillId || row.pdfKey)
      ? `<button class="btn-edit" onclick="viewSavedPDF('${pdfLookupId}',${row.pdfPageStart || 'null'},${row.pdfPageEnd || 'null'},'${row.pdfKey || ''}')" title="View source PDF" style="color:var(--accent)">📄</button>`
      : '';
  // Actions column is always the last col and is right-sticky.
  const _actionColIdx = (cols || []).length - 1;
  // Estimated rows (feat/estimate-missing-period, 2026-09-25) are
  // computed at runtime, not a saved bill — no PDF, no edit, no delete.
  // Editing/deleting one would be editing a number that doesn't live
  // anywhere; it's just recomputed on next load anyway. Hover shows the
  // assumption (row.estimatedNote) instead of action buttons.
  const actionBtns = row.estimated
    ? // feat/estimate-missing-period (2026-09-25): kept the ℹ️ hover explanation, but the user
      // must still be able to delete an estimate (no edit — there's nothing saved to edit).
      `<td class="td-actions sticky-col-right" data-sticky-right="${_actionColIdx}">
          <span title="${(row.estimatedNote || 'Estimated — no real bill on file for this period').replace(/"/g, '&quot;')}" style="cursor:help;color:var(--text3)">ℹ️</span>
          <button class="btn-del"  onclick="deleteBillRow('${m.id}','${row.id}')" title="Delete">✕</button>
        </td>`
    : `<td class="td-actions sticky-col-right" data-sticky-right="${_actionColIdx}">
          ${pdfBtn}<button class="btn-edit" onclick="openBillModal('${m.id}','${row.id}')" title="Edit">✏️</button>
          <button class="btn-del"  onclick="deleteBillRow('${m.id}','${row.id}')" title="Delete">✕</button>
        </td>`;

  const fmtD = (v) => (v ? fmtDate(v) : '—');
  // Update 82: schema-driven cells. renderBillsPane passes the cols
  // array; each field column pulls its value via _billReadValue (honors
  // fallbackKey for legacy data) and formats it via _billFormatValue.
  // When called without `cols` (legacy callers), fall back to the
  // schema for the meter's commodity.
  if (!cols) {
    const schemaForTable = _billSchemaFor(m.commodity).filter(
      (e) =>
        !e.section &&
        !['start', 'end', 'numberOfDays', 'utilityCompany', 'customerName', 'serviceAddress'].includes(e.key),
    );
    cols = [
      {}, // # (row number)
      {}, // Norm Month
      {}, // Start
      {}, // End
      {}, // Days
      ...schemaForTable.map((e) => ({
        k: e.key,
        entry: e,
        a: e.type === 'text' || e.type === 'date' ? 'lbl' : '',
      })),
      {}, // Actions
    ];
  }
  // Base columns: col 0 = # (row number), col 1 = Norm Month (sticky),
  // col 2 = Start (sticky), col 3 = End (sticky), col 4 = Days (not sticky).
  // Field columns start at index 5. data-sticky values match col indices 1-3.
  // (Fix 3113c062: added # col at index 0, shifting former cols 0-3 to 1-4.)
  const _fieldWarningsEarly = _billFieldWarnings(row, m.commodity);
  const _hasRowWarning = Object.keys(_fieldWarningsEarly).length > 0;
  // Bug #17: rows with missing start/end dates get a special class so they're
  // visually distinct from normal rows and easy to identify for deletion/re-extraction.
  const _missingDates = !row.start || !row.end;
  // The tooltip names the actual problem(s), not a generic message (D14, D17).
  const _warnDetail = [...new Set(Object.values(_fieldWarningsEarly))].join('; ');
  const _warnTip = (
    _missingDates
      ? 'Missing start/end dates — delete this row and re-extract'
      : 'This bill has missing or inconsistent data fields' + (_warnDetail ? ': ' + _warnDetail : '') +
        (row.estimated ? '. This row is an estimate, so the on-peak and off-peak kWh split is not stored.' : '')
  ).replace(/"/g, '&quot;');
  // Estimated rows (feat/estimate-missing-period, 2026-09-25): distinct
  // badge next to the month, no click-to-edit (there is nothing saved to
  // edit — see actionBtns above), and a dedicated row class for styling.
  const _estBadge = row.estimated
    ? ` <span class="ud-bill-est-badge" title="${('ESTIMATED: this row is marked estimated (the bill record has estimated = true), so it is a computed estimate and not a utility bill. ' + (row.estimatedNote || 'No real bill on file for this period.')).replace(/"/g, '&quot;')}" style="font-size:9px;font-weight:700;letter-spacing:.3px;text-transform:uppercase;background:var(--amber-dim,rgba(245,158,11,.15));color:var(--amber,#f59e0b);border:1px solid rgba(245,158,11,.35);border-radius:4px;padding:1px 6px;cursor:help">Estimated</span>`
    : '';
  let html =
    `<tr data-bill-start="${row.start}" ${row.estimated ? 'class="ud-bill-estimated-row"' : `style="cursor:pointer" onclick="showBillSplitPanel('${m.id}','${row.id}',event)"${_missingDates ? ' class="ud-bill-missing-dates"' : ''}`}>` +
    `<td class="sticky-col" data-sticky="0" style="text-align:center;color:var(--text3);font-size:11px;padding:0 4px">${rowNum != null ? rowNum : ''}</td>` +
    `<td class="norm-mon-cell sticky-col" data-sticky="1">${billMonthLabel(row, allBills || m.bills || [])}${_estBadge}${_hasRowWarning || _missingDates ? ` <span title="${_warnTip}" style="color:var(--amber);cursor:help">⚠</span>` : ''}</td>` +
    `<td class="lbl sticky-col" data-sticky="2">${fmtD(row.start)}</td>` +
    `<td class="lbl sticky-col" data-sticky="3">${fmtD(row.end)}</td>` +
    `<td class="td-days">${days}</td>`;
  // Every kWh cell in this table shows the same number of decimals (Matt 2026-09-29).
  const colDp = (key) => (/kwh/i.test(key || '') ? _usageColDecimals(allBills || m.bills, key) : null);
  for (let i = 5; i < cols.length - 1; i++) {
    const c = cols[i];
    // Condensed-view column (Update 90): render via category.compute
    // or direct row key. No BILL_SCHEMA entry needed.
    if (c.category) {
      // Track whether the source value is genuinely missing (null/undefined/'')
      // vs a valid numeric 0. _pfBills collapses both to 0, so we must check
      // the raw source BEFORE calling it. For compute-based columns the
      // compute function already embeds _pfBills internally — we accept that
      // a computed 0 renders as a formatted zero rather than '—' (correct
      // behaviour: a sum of zero charges is a real value, not absent data).
      let val = 0;
      let isMissing = false;
      if (typeof c.category.compute === 'function') {
        val = c.category.compute(row);
        // compute always returns a number; treat only NaN/undefined as missing
        isMissing = val === undefined || val === null || isNaN(val);
      } else if (c.category.key) {
        const rawKey = row[c.category.key];
        isMissing = rawKey === null || rawKey === undefined || rawKey === '' || rawKey === 'null';
        val = isMissing ? null : parseBillNumber(rawKey);
        if (val === null) {
          isMissing = true;
          val = 0;
        }
      }
      // Apply unit conversion for usage-quantity condensed columns (Task 3).
      // Match labels like "Total kWh", "CCF", "Therms", "Water Usage" but
      // NOT rate columns ("$/kWh"), demand ("kW"), or currency columns.
      if (
        c.category.type === 'number' &&
        /kwh|ccf|therm|usage|gallon/i.test(c.category.label) &&
        !/kw\b|rate|\$/i.test(c.category.label) &&
        !isMissing
      ) {
        val = convertBillValue(val, m);
      }
      const cls = c.category.type === 'currency' ? 'td-total' : c.a || '';
      let formatted;
      if (c.category.type === 'currency') {
        // Show '—' only when value is genuinely absent; render 0 as "$0.00"
        // (consistent with _billFormatValue). Previously `val === 0 ? '—'`
        // incorrectly suppressed valid zero-dollar currency values.
        formatted = isMissing
          ? '—'
          : '$' + val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      } else if (c.category.type === 'rate') {
        // Blended per-unit rates use 5 decimals — typical utility rate
        // precision (e.g. $0.03854/kWh). A computed rate of 0 means the
        // denominator (kWh/kW) was 0 — no data available — so '—' is correct.
        formatted =
          val === 0 ? '—' : '$' + val.toLocaleString('en-US', { minimumFractionDigits: 5, maximumFractionDigits: 5 });
      } else if (c.category.type === 'number') {
        // Show '—' only when missing; render 0 as a formatted number ("0.00")
        const isQty = /kwh|kw\b|rkva|gallon|ccf|therm|usage/i.test(c.category.label);
        const catDp = colDp(c.category.key);
        const dpMin = catDp != null ? catDp : isQty ? 2 : 0;
        const dpMax = catDp != null ? catDp : 4;
        formatted = isMissing
          ? '—'
          : val.toLocaleString('en-US', {
              minimumFractionDigits: dpMin,
              maximumFractionDigits: dpMax,
            });
      } else {
        formatted = val || '—';
      }
      const rightCls = c.rightSticky ? ' sticky-col-right' : '';
      const rightAttr = c.rightSticky ? ' data-sticky-right="' + i + '"' : '';
      const finalCls = (cls + rightCls).trim();
      html += `<td${finalCls ? ' class="' + finalCls + '"' : ''}${rightAttr}>${formatted}</td>`;
      continue;
    }
    if (!c.entry) {
      html += '<td>—</td>';
      continue;
    }
    let raw = _billReadValue(row, c.entry);
    // Gas usage columns (2026-09-22): fall back through the shared resolver
    // when THIS bill's own field for the rendered column is empty but usage
    // data exists in another gas-usage field on the same row — mirrors the
    // condensed-view fix and the v869 calc-side fallback
    // (computations/savings.js resolveGasUsageTherms). Display-only: reads
    // `row`, never writes it, so the bill edit modal (showBillSplitPanel)
    // and CSV export still see/export the raw stored field untouched.
    // Already resolved directly into this column's own unit (c.entry.gasUnit),
    // so it's excluded from the unit-toggle conversion below.
    let _gasFallbackApplied = false;
    if (
      m.commodity === 'Gas' &&
      c.entry.gasUnit &&
      (raw === undefined || raw === null || raw === '' || raw === 'null') &&
      typeof _gasUsageDisplay === 'function'
    ) {
      const resolved = _gasUsageDisplay(row, c.entry.gasUnit);
      if (resolved !== null) {
        raw = resolved;
        _gasFallbackApplied = true;
      }
    }
    // Apply unit conversion for usage quantity fields (Task 3)
    if (
      !_gasFallbackApplied &&
      _BILL_USAGE_KEYS.has(c.entry.key) &&
      raw !== undefined &&
      raw !== null &&
      raw !== '' &&
      parseBillNumber(raw) !== null
    ) {
      raw = convertBillValue(parseBillNumber(raw), m);
    }
    const formatted = _escHtml(_billFormatValue(raw, c.entry, colDp)); // a text cell comes from a CSV or a PDF: show it as text
    const cls = c.entry.key === 'totalCost' ? 'td-total' : c.a || '';
    const rightCls = c.rightSticky ? ' sticky-col-right' : '';
    const rightAttr = c.rightSticky ? ' data-sticky-right="' + i + '"' : '';
    const finalCls = (cls + rightCls).trim();
    const warn = _fieldWarningsEarly[c.entry.key];
    const warnAttr = warn
      ? ' title="' + _escHtml(warn) + '" style="background:rgba(245,158,11,.12)"'
      : '';
    // VCM: add data attributes on numeric/currency/rate cells so click handler can target them (Update a3a423eb)
    const _vcmEligible = c.entry.type === 'currency' || c.entry.type === 'number' || c.entry.type === 'rate';
    const _vcmAttrs = _vcmEligible
      ? ' data-vcm-field="' + c.entry.key + '" data-vcm-rowid="' + row.id + '" data-vcm-mid="' + m.id + '"'
      : '';
    // If this field has a user correction, wrap the value with a star indicator
    const _corr = row._userCorrected && row._userCorrected[c.entry.key];
    const _displayVal = _corr
      ? '<span class="vcm-corrected" title="Corrected from ' +
        _escHtml(_corr.original) +
        ' on ' +
        (_corr.at ? _corr.at.slice(0, 10) : '?') +
        '">&#9733; ' +
        formatted +
        '</span>'
      : formatted;
    html += `<td${finalCls ? ' class="' + finalCls + '"' : ''}${rightAttr}${warnAttr}${_vcmAttrs}>${_displayVal}</td>`;
  }
  html += actionBtns + '</tr>';
  return html;
}

/* ── SUBMIT VALUE CORRECTION (Update a3a423eb) ──
   Called from the VCM popover Save button. Overwrites the field value on the
   bill row, stores the original + timestamp on row._userCorrected[field] for
   audit display, logs to the utility audit log, appends to the
   en_value_corrections localStorage key, then saves + re-renders. */
function submitValueCorrection(mid, rowId, field, correctedValue, note) {
  // The value the popover showed (the resolved cell value, e.g. a Gas therms fallback) is read before the popover closes.
  var shownInput = document.getElementById('vcm-input');
  var shownValue = shownInput ? parseFloat(shownInput.defaultValue) : NaN;
  // Remove any lingering VCM keydown handler — Save button doesn't go through _vcmCancelPopover
  if (typeof window._vcmCancelPopover === 'function') window._vcmCancelPopover();
  if (!udSelProjId || !udSelBldgId) return;
  var meter = getUDMeter(udSelProjId, udSelBldgId, mid);
  if (!meter) return;
  var row = meter.bills.find(function (r) {
    return r.id === rowId;
  });
  if (!row) return;
  if (isNaN(correctedValue)) {
    showToast('Please enter a valid number', 'warn');
    return;
  }
  var originalValue = row[field];
  if (parseBillNumber(originalValue) === correctedValue || shownValue === correctedValue) {
    // Same number as stored or as shown in the popover: nothing changed, so no correction, audit entry or log row is written.
    var samePop = document.getElementById('vcm-popover');
    if (samePop) samePop.remove();
    return;
  }
  _billApplyEdit(
    row,
    _billDataToWrite(row, { [field]: correctedValue }),
    Object.assign({ action: 'correction', note: note || '', source: 'value_correction_mode' }, _auditCtxFromIds(udSelProjId, udSelBldgId, mid)),
  );
  // Corrections log (separate from main audit log, max 1000 entries)
  var corrections = DB.get('en_value_corrections', []);
  corrections.push({
    ts: new Date().toISOString(),
    projId: udSelProjId,
    bldgId: udSelBldgId,
    meterId: mid,
    billId: rowId,
    field: field,
    originalValue: originalValue,
    correctedValue: correctedValue,
    note: note || '',
  });
  if (corrections.length > 1000) corrections = corrections.slice(-1000);
  DB.set('en_value_corrections', corrections);
  // Close popover, save, re-render
  var pop = document.getElementById('vcm-popover');
  if (pop) pop.remove();
  saveUtilityData();
  renderMeterWorkspace();
}
window.submitValueCorrection = submitValueCorrection;

function setMeterIncl(mid, val) {
  if (!udSelProjId || !udSelBldgId) return;
  const b = getUDBldg(udSelProjId, udSelBldgId);
  const m = b?.meters?.find((m) => m.id === mid);
  if (!m) return;
  m.inclusive = val;
  saveUtilityData();
  renderMeterWorkspace();
}

// The saved-bill source records of deleted bills lose their project, so they do not become orphans (invisible to all filters and
// unreachable by any delete path).
function _releaseSavedBillRecords(deletedBills) {
  const sourceIds = new Set(deletedBills.map((bill) => bill.pdfBillId).filter(Boolean));
  if (!sourceIds.size) return;
  const savedBills = sget('en_pdf_bills', []) || [];
  const linked = savedBills.filter((record) => sourceIds.has(record.id) && record.projId != null);
  if (!linked.length) return;
  linked.forEach((record) => (record.projId = null));
  sset('en_pdf_bills', savedBills);
}

async function deleteMeter(mid, pid, bid) {
  if (pid) udSelProjId = pid;
  if (bid) udSelBldgId = bid;
  const b = getUDBldg(udSelProjId, udSelBldgId);
  const m = b?.meters?.find((x) => x.id === mid);
  if (!m) {
    showToast('Could not find meter — try reselecting it', 'error');
    return;
  }
  const billCount = (m.bills || []).length;
  const removed =
    billCount + ' billing period' + (billCount !== 1 ? 's' : '') + (m.baseline && m.baseline.contractFrozen ? ' and the frozen contract baseline of this meter' : '');
  if (!(await confirmAsync('Delete the meter "' + meterLabel(m) + '" of ' + b.name + '? This deletes ' + removed + '. This cannot be undone.'))) return;
  logUtilityAudit({ action: 'delete_meter', ..._auditCtxFromIds(udSelProjId, udSelBldgId, mid), note: 'Deleted with ' + removed, source: 'manual' });
  const current = getUDBldg(udSelProjId, udSelBldgId); // read again: a change of another user can arrive while the question is open
  current.meters = current.meters.filter((x) => x.id !== mid);
  _releaseSavedBillRecords(m.bills || []);
  if (udActiveMid === mid) udActiveMid = null;
  saveUtilityData();
  const isEmbed = window._udActiveWrap && window._udActiveWrap !== document.getElementById('udDetailWrap');
  renderUDDetail(isEmbed ? window._udActiveWrap : undefined);
  renderUDProjList();
  renderMeterWorkspace();
  setTimeout(renderSidebarFolders, 100);
  showToast('Meter deleted');
}

async function deleteAllBills(mid, pid, bid) {
  if (pid) udSelProjId = pid;
  if (bid) udSelBldgId = bid;
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) {
    showToast('Could not find building — try reselecting it', 'error');
    console.error('deleteAllBills: building not found', { pid: udSelProjId, bid: udSelBldgId });
    return;
  }
  const m = b?.meters?.find((m) => m.id === mid);
  if (!m) {
    showToast('Could not find meter — try reselecting it', 'error');
    console.error('deleteAllBills: meter not found', { mid, building: b.name });
    return;
  }
  if (!m.bills || !m.bills.length) {
    showToast('No bills to clear');
    return;
  }
  const count = m.bills.length;
  if (
    !(await confirmAsync(
      'Delete all ' + count + ' billing period' + (count !== 1 ? 's' : '') + ' from this meter? This cannot be undone.',
    ))
  )
    return;
  const _actx = _auditCtxFromIds(udSelProjId, udSelBldgId, mid);
  logUtilityAudit({ action: 'delete_all', ..._actx, note: count + ' bills deleted', source: 'manual' });
  _releaseSavedBillRecords(m.bills);
  m.bills = [];
  // A contracted meter's frozen contract baseline is the contract record (foundation rule 2): clearing bills keeps it.
  const keepFrozen = !!(m.baseline && m.baseline.contractFrozen && typeof projHasContract === 'function' && projHasContract(udSelProjId));
  if (m.baseline && !keepFrozen) m.baseline = {};
  saveUtilityData();
  renderUDProjList();
  const isEmbed = window._udActiveWrap && window._udActiveWrap !== document.getElementById('udDetailWrap');
  renderUDDetail(isEmbed ? window._udActiveWrap : undefined);
  renderMeterWorkspace();
  showToast(count + ' billing period' + (count !== 1 ? 's' : '') + ' deleted');
}
// ── Estimate missing period (feat/estimate-missing-period, 2026-09-25) ──
// General "Estimate missing period" action for any meter's Bills table gap — replaces the
// one-meter Client C High June-2025 special case that used to live in app/utility-data.js
// (the high-June gap estimate step, computed-at-load and stripped-before-save). Per Matt's
// 2026-09-25 decision: accept a genuinely missing bill period and estimate its USAGE from the
// day-weighted average daily usage of the bill immediately before and immediately after the gap.
// Cost (Matt, 2026-09-29, supersedes the 2026-09-25 "no cost" rule): the bill AFTER the gap prints
// "Previously Billed $X" = the gap bill's actual total. When the next bill carries that value
// (bill.previouslyBilled) the row's totalCost is set to it, labeled as actual; when absent cost
// stays blank — never invented. Demand is never estimated. The button only ever appears on a real gap (app/utility-data.js's
// existing detectGap(), computations/normalization.js:103, already excludes 1-3 day month-
// boundary/read-date artifacts — the same threshold the "Gap in data" warning message uses).
//
// Unlike the old special case, this is the USER's action: clicking the button adds a real,
// saved bill row (estimated:true, estimatedNote holds the method) — it is not recomputed at
// every load and stripped before save. The user can delete it like any other row. When a real
// bill is later imported/entered for the same period, _replaceEstimatesWithRealBills() (called
// from loadUtilityData, below) removes the estimate automatically — general, not a per-meter
// self-deactivation switch.
function _estimateUsageField(commodity) {
  // The BILL_SCHEMA column this app already renders in the Bills table for each commodity's
  // usage, so a written estimate shows up with zero new columns/rendering. Gas writes to
  // naturalGasTherms (the schema's primary Gas usage column) — resolveGasUsageTherms's other
  // fallback fields (therms, naturalGasMMbtu, naturalGasCCF) still resolve it everywhere else
  // that reads gas usage even if a future edit changes which one is native to this meter.
  if (commodity === 'Electric') return 'kwh';
  if (commodity === 'Gas') return 'naturalGasTherms';
  if (commodity === 'Sewer') return 'sewerUsage';
  return 'waterUsage'; // Water (Propane is excluded upstream — delivery-based, no gap UI)
}
// Same per-commodity usage resolution getNormRows() (computations/normalization.js) already uses
// for every other calc — reused here (not reimplemented) so an estimate is derived from the exact
// same number the rest of the app already computes from.
function _estimateUsageValue(bill, commodity) {
  if (commodity === 'Electric') return parseBillNumberOrZero(bill.kwh) || 0;
  if (commodity === 'Gas') return resolveGasUsageTherms(bill);
  if (commodity === 'Sewer') return parseFloat(bill.sewerUsage) || parseFloat(bill.waterUsage) || 0;
  return parseFloat(bill.waterUsage) || 0;
}
// MEANINGFUL decimals of a stored number: trailing zeros are extractor padding ("112252.4400" is
// a 2-dp value), so they do not count. The ONE place precision is read.
function _storedDecimals(v) {
  const s = String(v == null ? '' : v).trim();
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.slice(i + 1).replace(/0+$/, '').length;
}
// Decimals a usage column shows for one meter: the most meaningful decimals among its REAL
// (non-estimated) rows in that column, capped at 4. Every row of the column displays exactly
// this many (fixed), and an estimate is rounded to it.
function _usageColDecimals(bills, key) {
  let dp = 0;
  (bills || []).forEach((bl) => {
    if (bl && !bl.estimated && parseFloat(bl[key]) > 0) dp = Math.max(dp, _storedDecimals(bl[key]));
  });
  return Math.min(dp, 4);
}
function _fmtQty(v, dp) {
  return (+v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
// Pure estimate for a gap between two bills. Returns { error } or the estimate:
//   estUsage  usage as TEXT rounded to the meter column's decimals (_usageColDecimals)
//   estCost   the gap bill's total as text ("x.xx") from the NEXT bill's "Previously Billed",
//             or null when the next bill has none (cost is never invented)
function _computeMissingPeriodEstimate(prev, next, commodity, incl, gapStart, gapEnd, bills) {
  const field = _estimateUsageField(commodity);
  const prevUsage = _estimateUsageValue(prev, commodity);
  const nextUsage = _estimateUsageValue(next, commodity);
  const prevDays = calcDays(prev.start, prev.end, incl);
  const nextDays = calcDays(next.start, next.end, incl);
  const gapDays = calcDays(gapStart, gapEnd, incl);
  if (!(prevUsage > 0) || !(nextUsage > 0) || !(prevDays > 0) || !(nextDays > 0) || !(gapDays > 0)) {
    return { error: 'Cannot estimate — the surrounding bills are missing usage or day data' };
  }
  const avgDailyUsage = (prevUsage + nextUsage) / (prevDays + nextDays);
  const estDp = _usageColDecimals(bills, field);
  const estUsage = (avgDailyUsage * gapDays).toFixed(estDp);
  const billed = parseBillNumber(next.previouslyBilled);
  const estCost = billed > 0 ? billed.toFixed(2) : null;
  return { field, prevUsage, nextUsage, prevDays, nextDays, gapDays, avgDailyUsage, estUsage, estDp, estCost };
}
async function estimateMissingPeriod(mid, gapStart, gapEnd) {
  const ctx = resolveUDMeter(mid);
  if (!ctx) {
    showToast('Meter not found — re-select the meter and try again', 'warn');
    return;
  }
  const { m } = ctx;
  const incl = m.inclusive !== false;
  const sorted = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
  const prev = sorted.find((bl) => bl.end === gapStart);
  const next = sorted.find((bl) => bl.start === gapEnd);
  if (!prev || !next) {
    showToast('Could not find the bills on either side of this gap — refresh and try again', 'warn');
    return;
  }
  const est = _computeMissingPeriodEstimate(prev, next, m.commodity, incl, gapStart, gapEnd, m.bills);
  if (est.error) {
    showToast(est.error, 'warn');
    return;
  }
  const { prevUsage, nextUsage, prevDays, nextDays, gapDays, avgDailyUsage, estUsage, estDp, estCost } = est;
  const unit = getMeterDisplayUnit(m);
  const costMoney = estCost == null ? null : '$' + _fmtQty(estCost, 2);
  const confirmMsg =
    'Add an estimated period ' +
    gapStart +
    ' – ' +
    gapEnd +
    ' (' +
    _fmtQty(estUsage, estDp) +
    ' ' +
    unit +
    (costMoney
      ? ', total ' + costMoney + ' from the next bill: Previously Billed'
      : ', usage only — the next bill shows no Previously Billed amount, so cost stays blank') +
    ')?';
  if (!(await confirmAsync(confirmMsg))) return;
  const costNote = costMoney
    ? 'Total cost ' + costMoney + ' is the actual amount, taken from the next bill: Previously Billed (not estimated).'
    : 'Cost is blank: the next bill shows no Previously Billed amount.';
  const estimatedNote =
    'No bill on file for ' +
    gapStart +
    ' – ' +
    gapEnd +
    '. Usage estimated from the previous bill’s (' +
    prev.start +
    '–' +
    prev.end +
    ', ' +
    _fmtQty(prevUsage, estDp) +
    ' ' +
    unit +
    ' / ' +
    prevDays +
    ' days) and next bill’s (' +
    next.start +
    '–' +
    next.end +
    ', ' +
    _fmtQty(nextUsage, estDp) +
    ' ' +
    unit +
    ' / ' +
    nextDays +
    ' days) combined average daily usage (' +
    +avgDailyUsage.toFixed(4) +
    '/day) × ' +
    gapDays +
    ' gap days = ' +
    _fmtQty(estUsage, estDp) +
    ' ' +
    unit +
    '. ' +
    costNote +
    ' Demand is not estimated. Delete this row if a real bill is added to replace it.';
  const bill = {
    id: 'bill_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
    start: gapStart,
    end: gapEnd,
    commodity: m.commodity,
    estimated: true,
    estimatedNote,
  };
  bill[est.field] = estUsage;
  if (estCost != null) bill.totalCost = estCost;
  m.bills.push(bill);
  saveUtilityData();
  logUtilityAudit({
    action: 'add',
    ..._auditCtxFromIds(udSelProjId, udSelBldgId, mid),
    period: gapStart + ' to ' + gapEnd,
    source: 'estimate',
    note:
      'Estimated ' +
      _fmtQty(estUsage, estDp) +
      ' ' +
      unit +
      ' from surrounding bills (day-weighted average)' +
      (costMoney ? '; total ' + costMoney + ' from next bill: Previously Billed' : '; cost blank'),
  });
  showToast('Estimated period added');
  const isEmbed = window._udActiveWrap && window._udActiveWrap !== document.getElementById('udDetailWrap');
  renderUDProjList();
  renderUDDetail(isEmbed ? window._udActiveWrap : undefined);
}
window.estimateMissingPeriod = estimateMissingPeriod;

// Replace-on-real-bill (general form of the old per-meter self-deactivation): called from
// loadUtilityData (app/utility-data.js) on every load. For every meter, if an estimated bill's
// period is now also covered by a REAL (non-estimated) bill, the estimate is redundant — drop it.
// "Covered" = a real bill whose own [start,end] fully contains the estimate's [start,end] (the
// common case: the exact same period gets a real bill later) OR is the exact same period.
// Deliberately narrow (full containment, not any overlap) so a real bill for a DIFFERENT nearby
// period never silently deletes an estimate that's still the only data for its own period.
function _replaceEstimatesWithRealBills() {
  let removed = 0;
  const touchedCids = [];
  for (const cid of Object.keys(utilityData)) {
    let touched = false;
    for (const b of getCustomerBuildings(cid) || []) {
      for (const mt of b.meters || []) {
        if (!mt.bills || !mt.bills.length) continue;
        const real = mt.bills.filter((bl) => !bl.estimated && bl.start && bl.end);
        const before = mt.bills.length;
        mt.bills = mt.bills.filter((bl) => {
          if (!bl.estimated || !bl.start || !bl.end) return true;
          const es = _parseISO(bl.start),
            ee = _parseISO(bl.end);
          const covered = real.some((r) => _parseISO(r.start) <= es && _parseISO(r.end) >= ee);
          return !covered;
        });
        if (mt.bills.length !== before) {
          removed += before - mt.bills.length;
          touched = true;
        }
      }
    }
    if (touched) touchedCids.push(cid);
  }
  if (touchedCids.length) saveUtilityData(touchedCids);
  return removed;
}

async function deleteBillRow(mid, rowId) {
  const ctx = resolveUDMeter(mid);
  if (!ctx) {
    showToast('Meter not found — re-select the meter and try again', 'warn');
    return;
  }
  const { m } = ctx;
  const _delRow = m.bills.find((r) => r.id === rowId);
  if (_delRow) {
    const period =
      (_delRow.start || _delRow.BillingPeriodStart || '?') + ' to ' + (_delRow.end || _delRow.BillingPeriodEnd || '?');
    if (!(await confirmAsync('Delete billing period ' + period + '? This cannot be undone.'))) return;
  }
  if (_delRow) {
    const _actx = _auditCtxFromIds(udSelProjId, udSelBldgId, mid);
    logUtilityAudit({
      action: 'delete',
      ..._actx,
      period: _auditPeriodLabel(_delRow),
      source: 'manual',
      note: 'totalCost=' + (_delRow.totalCost || ''),
    });
  }
  m.bills = m.bills.filter((r) => r.id !== rowId);
  saveUtilityData();
  if (_delRow) _releaseSavedBillRecords([_delRow]);
  // Immediately remove the row from the visible table so the UI updates instantly
  const tbody = document.getElementById('billsBodyTbl');
  if (tbody) {
    const rows = tbody.querySelectorAll('tbody tr');
    rows.forEach((tr) => {
      const delBtn = tr.querySelector('.btn-del');
      if (delBtn && delBtn.getAttribute('onclick') && delBtn.getAttribute('onclick').indexOf(rowId) !== -1) {
        tr.style.transition = 'opacity .2s,transform .2s';
        tr.style.opacity = '0';
        tr.style.transform = 'translateX(20px)';
        setTimeout(() => tr.remove(), 200);
      }
    });
  }
  // Update the billing period count in the sticky header
  const stickyTitle = document.querySelector('.bills-sticky-title');
  if (stickyTitle && m.bills) {
    const n = m.bills.length;
    stickyTitle.textContent =
      n +
      ' Billing Period' +
      (n !== 1 ? 's' : '') +
      (n ? ' · ' + getDateRange(m.bills.slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start))) : '');
  }
  // Full re-render after animation. Must target the SAME wrap the row was deleted from —
  // renderUDDetail() with no argument defaults to the hidden standalone #udDetailWrap and
  // overwrites window._udActiveWrap, silently switching the embedded Projects-tab panel's
  // tracked context to the wrong (invisible) wrap. Every subsequent embedded action that
  // resolves context via window._udActiveWrap (_syncEmbedUDContext, isEmbed checks, etc.)
  // then breaks until a manual page refresh. Mirrors the isEmbed pattern already used by
  // the sibling "delete all bills for meter" flow above and by udSelectMeter().
  setTimeout(() => {
    renderUDProjList();
    const isEmbed = window._udActiveWrap && window._udActiveWrap !== document.getElementById('udDetailWrap');
    renderUDDetail(isEmbed ? window._udActiveWrap : undefined);
  }, 250);
  showToast('Bill period deleted');
}

/* ── BILL SCHEMA (Update 82) ──
               Single source of truth for bill fields per commodity. Used by:
               - openBillModal     → builds the edit form
               - saveBillRow       → writes fields back to the saved row
               - renderBillsPane   → generates the data-table columns
               - renderBillRow     → generates row cells
               Mirrors the PDF/OCR card layout in renderPDFFields._COMMODITY_LAYOUTS
               so the two views show the same sections, same fields, same labels.

               Entry shape:
                 { section: 'Name' }                            // section header
                 { key, label, type, pdfKey, fallbackKey? }     // field
               - key:         camelCase saved-row field name (modal input id = 'bl-' + key)
               - label:       display text for modal label + table column header
               - type:        'text' | 'date' | 'number' | 'currency'
               - pdfKey:      PascalCase extractor field name (optional — used by
                              the PDF ingestion save path field map downstream)
               - fallbackKey: legacy camelCase key to read from when the modern
                              key is empty on an existing saved row (e.g. old
                              bills used `facKWCost` for what's now `facilitiesCharge`)
            */
const BILL_SCHEMA = {
  Electric: [
    { section: 'Account Information' },
    { key: 'utilityCompany', label: 'Utility Company', type: 'text', pdfKey: 'UtilityCompany' },
    { key: 'customerName', label: 'Customer Name', type: 'text', pdfKey: 'CustomerName' },
    { key: 'serviceAddress', label: 'Service Address', type: 'text', pdfKey: 'ServiceAddress' },
    { key: 'accountNumber', label: 'Account Number', type: 'text', pdfKey: 'AccountNumber' },
    { key: 'meterNumber', label: 'Meter Number', type: 'text', pdfKey: 'MeterNumber' },
    { section: 'Billing Period & Meter' },
    { key: 'start', label: 'Start Date', type: 'date', pdfKey: 'BillingPeriodStart' },
    { key: 'end', label: 'End Date', type: 'date', pdfKey: 'BillingPeriodEnd' },
    { key: 'rateSchedule', label: 'Rate Schedule', type: 'text', pdfKey: 'RateSchedule' },
    { key: 'numberOfDays', label: 'Number of Days', type: 'number', pdfKey: 'NumberOfDays' },
    { key: 'meterReadStart', label: 'Meter Read Start', type: 'text', pdfKey: 'MeterReadStart' },
    { key: 'meterReadEnd', label: 'Meter Read End', type: 'text', pdfKey: 'MeterReadEnd' },
    { key: 'startRead', label: 'Start Read', type: 'number', pdfKey: 'StartRead' },
    { key: 'endRead', label: 'End Read', type: 'number', pdfKey: 'EndRead' },
    { key: 'readDifference', label: 'Read Difference', type: 'number', pdfKey: 'ReadDifference' },
    { key: 'meterMultiplier', label: 'Meter Multiplier', type: 'number', pdfKey: 'MeterMultiplier' },
    { key: 'kwh', label: 'kWh Consumed', type: 'number', pdfKey: 'kWhConsumed' },
    { key: 'onPeakKwh', label: 'On-Peak kWh', type: 'number', pdfKey: 'OnPeakKWh' },
    { key: 'offPeakKwh', label: 'Off-Peak kWh', type: 'number', pdfKey: 'OffPeakKWh' },
    { key: 'demandKW', label: 'Actual kW', type: 'number', pdfKey: 'ActualKW' },
    { key: 'actualRKVA', label: 'Actual RKVA', type: 'number', pdfKey: 'ActualRKVA' },
    { key: 'facKW', label: 'Facilities kW', type: 'number', pdfKey: 'FacilitiesKW' },
    { key: 'billedKW', label: 'Billed kW', type: 'number', pdfKey: 'BilledKW' },
    { key: 'tdcKW', label: 'TDC kW', type: 'number', pdfKey: 'TDCkW' },
    { section: 'Charges' },
    { key: 'customerCharge', label: 'Customer Charge', type: 'currency', pdfKey: 'CustomerCharge' },
    {
      key: 'facilitiesCharge',
      label: 'Facilities Charge',
      type: 'currency',
      pdfKey: 'FacilitiesCharge',
      fallbackKey: 'facKWCost',
    },
    { key: 'demandCharge', label: 'Billed kW Charge', type: 'currency', pdfKey: 'BilledKWCharge' },
    { key: 'onPeakCost', label: 'Energy On-Peak Charge', type: 'currency', pdfKey: 'EnergyOnPeakCharge' },
    { key: 'offPeakCost', label: 'Energy Off-Peak Charge', type: 'currency', pdfKey: 'EnergyOffPeakCharge' },
    { key: 'rkvaCharge', label: 'RkVA Charge', type: 'currency', pdfKey: 'RkVACharge' },
    { key: 'taxExemptDelivery', label: 'Tax Exempt Delivery', type: 'currency', pdfKey: 'TaxExemptDelivery' },
    { key: 'ecaCharge', label: 'ECA Charge', type: 'currency', pdfKey: 'ECACharge' },
    { key: 'eerCharge', label: 'EER Charge', type: 'currency', pdfKey: 'EERCharge' },
    { key: 'ptsCharge', label: 'PTS Charge', type: 'currency', pdfKey: 'PTSCharge' },
    { key: 'tdcCharge', label: 'TDC kW Charge', type: 'currency', pdfKey: 'TDCCharge' },
    { key: 'billOffset', label: 'Bill Offset', type: 'currency', pdfKey: 'BillOffset' },
    { key: 'franchiseFee', label: 'Franchise Fee', type: 'currency', pdfKey: 'FranchiseFee' },
    { key: 'totalCost', label: 'Total Current Charges', type: 'currency', pdfKey: 'TotalCurrentCharges' },
    { section: 'Rates' },
    { key: 'onPeakRate', label: 'On-Peak $/kWh', type: 'rate5', pdfKey: 'OnPeakRate' },
    { key: 'offPeakRate', label: 'Off-Peak $/kWh', type: 'rate5', pdfKey: 'OffPeakRate' },
    { key: 'totalKwhRate', label: 'Total $/kWh Rate', type: 'rate5', pdfKey: 'TotalKWhRate' },
    { key: 'totalKwRate', label: 'Total $/kW Rate', type: 'rate3', pdfKey: 'TotalKWRate' },
  ],
  Gas: [
    { section: 'Account Information' },
    { key: 'utilityCompany', label: 'Utility Company', type: 'text', pdfKey: 'UtilityCompany' },
    { key: 'customerName', label: 'Customer Name', type: 'text', pdfKey: 'CustomerName' },
    { key: 'serviceAddress', label: 'Service Address', type: 'text', pdfKey: 'ServiceAddress' },
    { key: 'accountNumber', label: 'Account Number', type: 'text', pdfKey: 'AccountNumber' },
    { section: 'Billing Period' },
    { key: 'start', label: 'Start Date', type: 'date', pdfKey: 'BillingPeriodStart' },
    { key: 'end', label: 'End Date', type: 'date', pdfKey: 'BillingPeriodEnd' },
    { key: 'billDate', label: 'Bill Date', type: 'text', pdfKey: 'BillDate' },
    { key: 'startRead', label: 'Previous Read', type: 'number', pdfKey: 'StartRead' },
    { key: 'endRead', label: 'Current Read', type: 'number', pdfKey: 'EndRead' },
    { key: 'readDifference', label: 'Read Difference', type: 'number', pdfKey: 'ReadDifference' },
    { section: 'Charges' },
    {
      key: 'naturalGasTherms',
      label: 'Gas Usage (Therms)',
      type: 'number',
      pdfKey: 'NaturalGasTherms',
      fallbackKey: 'therms', // a bill with the canonical therms and no naturalGasTherms still shows its therms
      isUsage: true,
      gasUnit: 'Therms',
    },
    {
      key: 'naturalGasCCF',
      label: 'Gas Usage (CCF)',
      type: 'number',
      pdfKey: 'NaturalGasCCF',
      isUsage: true,
      gasUnit: 'CCF',
    },
    {
      key: 'naturalGasMMbtu',
      label: 'Gas Usage (MMBtu)',
      type: 'number',
      pdfKey: 'NaturalGasMMbtu',
      isUsage: true,
      gasUnit: 'MMBtu',
    },
    { key: 'customerCharge', label: 'Base Charge', type: 'currency', pdfKey: 'CustomerCharge' },
    { key: 'gasCharge', label: 'Gas Charge', type: 'currency', pdfKey: 'GasCharge' },
    { key: 'fuelAdjustment', label: 'Fuel Adjustment', type: 'currency', pdfKey: 'FuelAdjustment' },
    { key: 'totalCost', label: 'Total Current Charges', type: 'currency', pdfKey: 'TotalCurrentCharges' },
    {
      key: '_wreTriggerCharge',
      label: 'WoodRiver Energy Trigger Charge',
      type: 'currency',
      pdfKey: '_wreTriggerCharge',
    },
    {
      key: '_wreTriggerMMbtu',
      label: 'WoodRiver Energy Trigger Usage (MMBtu)',
      type: 'number',
      pdfKey: '_wreTriggerMMbtu',
    },
    {
      key: '_wreTriggerRate',
      label: 'WoodRiver Energy Trigger $/MMBtu Rate',
      type: 'rate5',
      pdfKey: '_wreTriggerRate',
    },
    {
      key: '_wreIndexCharge',
      label: 'WoodRiver Energy Index (First of Month) Charge',
      type: 'currency',
      pdfKey: '_wreIndexCharge',
    },
    {
      key: '_wreIndexMMbtu',
      label: 'WoodRiver Energy Index (First of Month) Usage (MMBtu)',
      type: 'number',
      pdfKey: '_wreIndexMMbtu',
    },
    {
      key: '_wreIndexRate',
      label: 'WoodRiver Energy Index (First of Month) $/MMBtu Rate',
      type: 'rate5',
      pdfKey: '_wreIndexRate',
    },
    {
      key: '_wreSWECharge',
      label: 'WoodRiver Energy Special Weather Event Charge',
      type: 'currency',
      pdfKey: '_wreSWECharge',
    },
    { section: 'Rates' },
    { key: 'totalGasRate', label: 'Total $/Therm Rate', type: 'rate5', pdfKey: 'TotalGasRate' },
  ],
  Water: [
    { section: 'Account Information' },
    { key: 'utilityCompany', label: 'Utility Company', type: 'text', pdfKey: 'UtilityCompany' },
    { key: 'customerName', label: 'Customer Name', type: 'text', pdfKey: 'CustomerName' },
    { key: 'serviceAddress', label: 'Service Address', type: 'text', pdfKey: 'ServiceAddress' },
    { key: 'accountNumber', label: 'Account Number', type: 'text', pdfKey: 'AccountNumber' },
    { section: 'Billing Period' },
    { key: 'start', label: 'Start Date', type: 'date', pdfKey: 'BillingPeriodStart' },
    { key: 'end', label: 'End Date', type: 'date', pdfKey: 'BillingPeriodEnd' },
    { key: 'billDate', label: 'Bill Date', type: 'text', pdfKey: 'BillDate' },
    { key: 'prevRead', label: 'Previous Read', type: 'number', pdfKey: 'PrevRead' },
    { key: 'curRead', label: 'Current Read', type: 'number', pdfKey: 'CurRead' },
    { key: 'readDiff', label: 'Read Difference', type: 'number', pdfKey: 'ReadDiff' },
    { section: 'Charges' },
    { key: 'waterUsage', label: 'Water Usage (gal)', type: 'number', pdfKey: 'WaterUsage' },
    { key: 'waterCharge', label: 'Water Charge', type: 'currency', pdfKey: 'WaterCharge' },
    {
      key: 'waterProtectionFee',
      label: 'Water Protection Fee',
      type: 'currency',
      pdfKey: 'WaterProtectionFee',
    },
    { key: 'waterDebtPayment', label: 'Water Debt Payment', type: 'currency', pdfKey: 'WaterDebtPayment' },
    { key: 'waterFranchiseFee', label: 'Franchise Fee', type: 'currency', pdfKey: 'WaterFranchiseFee' },
    { key: 'totalCost', label: 'Total Current Charges', type: 'currency', pdfKey: 'TotalCurrentCharges' },
    { section: 'Rates' },
    { key: 'totalWaterRate', label: 'Total $/Gal Rate', type: 'rate5', pdfKey: 'TotalWaterRate' },
  ],
  Sewer: [
    { section: 'Account Information' },
    { key: 'utilityCompany', label: 'Utility Company', type: 'text', pdfKey: 'UtilityCompany' },
    { key: 'customerName', label: 'Customer Name', type: 'text', pdfKey: 'CustomerName' },
    { key: 'serviceAddress', label: 'Service Address', type: 'text', pdfKey: 'ServiceAddress' },
    { key: 'accountNumber', label: 'Account Number', type: 'text', pdfKey: 'AccountNumber' },
    { section: 'Billing Period' },
    { key: 'start', label: 'Start Date', type: 'date', pdfKey: 'BillingPeriodStart' },
    { key: 'end', label: 'End Date', type: 'date', pdfKey: 'BillingPeriodEnd' },
    { key: 'billDate', label: 'Bill Date', type: 'text', pdfKey: 'BillDate' },
    { key: 'prevRead', label: 'Previous Read', type: 'number', pdfKey: 'PrevRead' },
    { key: 'curRead', label: 'Current Read', type: 'number', pdfKey: 'CurRead' },
    { key: 'readDiff', label: 'Read Difference', type: 'number', pdfKey: 'ReadDiff' },
    { section: 'Charges' },
    { key: 'sewerUsage', label: 'Sewer Usage (gal)', type: 'number', pdfKey: 'SewerUsage' },
    { key: 'sewerCharge', label: 'Sewer Charge', type: 'currency', pdfKey: 'SewerCharge' },
    { key: 'sewerFranchiseFee', label: 'Franchise Fee', type: 'currency', pdfKey: 'SewerFranchiseFee' },
    { key: 'totalCost', label: 'Total Current Charges', type: 'currency', pdfKey: 'TotalCurrentCharges' },
    { section: 'Rates' },
    { key: 'totalSewerRate', label: 'Total $/Gal Rate', type: 'rate5', pdfKey: 'TotalSewerRate' },
  ],
  Stormwater: [
    { section: 'Account Information' },
    { key: 'utilityCompany', label: 'Utility Company', type: 'text', pdfKey: 'UtilityCompany' },
    { key: 'customerName', label: 'Customer Name', type: 'text', pdfKey: 'CustomerName' },
    { key: 'serviceAddress', label: 'Service Address', type: 'text', pdfKey: 'ServiceAddress' },
    { key: 'accountNumber', label: 'Account Number', type: 'text', pdfKey: 'AccountNumber' },
    { section: 'Billing Period' },
    { key: 'start', label: 'Start Date', type: 'date', pdfKey: 'BillingPeriodStart' },
    { key: 'end', label: 'End Date', type: 'date', pdfKey: 'BillingPeriodEnd' },
    { key: 'billDate', label: 'Bill Date', type: 'text', pdfKey: 'BillDate' },
    { section: 'Charges' },
    { key: 'stormWaterCharge', label: 'Stormwater Charge', type: 'currency', pdfKey: 'StormWaterCharge' },
    { key: 'totalCost', label: 'Total Current Charges', type: 'currency', pdfKey: 'TotalCurrentCharges' },
    { section: 'Rates' },
    { key: 'totalStormwaterRate', label: 'Stormwater Charge', type: 'currency' },
  ],
  Propane: [
    { section: 'Account Information' },
    { key: 'utilityCompany', label: 'Utility Company', type: 'text', pdfKey: 'UtilityCompany' },
    { key: 'customerName', label: 'Customer Name', type: 'text', pdfKey: 'CustomerName' },
    { key: 'serviceAddress', label: 'Service Address', type: 'text', pdfKey: 'ServiceAddress' },
    { key: 'accountNumber', label: 'Account Number', type: 'text', pdfKey: 'AccountNumber' },
    { key: 'invoiceNumber', label: 'Invoice Number', type: 'text', pdfKey: 'InvoiceNumber' },
    { key: 'saleNumber', label: 'Sale Number', type: 'text', pdfKey: 'SaleNumber' },
    { section: 'Delivery' },
    { key: 'deliveryDate', label: 'Delivery Date', type: 'date', pdfKey: 'DeliveryDate' },
    { key: 'fuelType', label: 'Fuel Type', type: 'text', pdfKey: 'FuelType' },
    { key: 'gallonsDelivered', label: 'Gallons Delivered', type: 'number', pdfKey: 'GallonsDelivered' },
    { key: 'unitPrice', label: 'Unit Price ($/gal)', type: 'rate5', pdfKey: 'UnitPrice' },
    { section: 'Charges' },
    { key: 'subtotal', label: 'Subtotal', type: 'currency', pdfKey: 'Subtotal' },
    { key: 'tax', label: 'Tax', type: 'currency', pdfKey: 'Tax' },
    { key: 'totalCost', label: 'Total Current Charges', type: 'currency', pdfKey: 'TotalCurrentCharges' },
    { section: 'Rates' },
    { key: 'totalPropaneRate', label: 'Total $/Gal Rate', type: 'rate5', pdfKey: 'TotalPropaneRate' },
  ],
};
// Pick a schema for a meter's commodity. Falls back to a minimal
// generic schema when no specific one exists.
function _billSchemaFor(commodity) {
  return BILL_SCHEMA[commodity] || BILL_SCHEMA._generic || BILL_SCHEMA.Electric;
}
// Helper: read a field value from a row, honoring fallbackKey for
// legacy rows that were saved before the field was renamed.
function _billReadValue(row, entry) {
  if (!row) return '';
  // Rate columns are never read from the row: getStoredRate / getStoredKwRate (computations/rates.js)
  // compute them from the bill's own cost and usage, so the Bills table can never show a stale rate.
  const _RATE_KEY_TYPE = {
    totalKwhRate: 'kwh',
    totalGasRate: 'gas',
    totalWaterRate: 'water',
    totalSewerRate: 'sewer',
    totalPropaneRate: 'propane',
    totalStormwaterRate: 'stormwater',
  };
  if (entry.key === 'totalKwRate') {
    const rate = getStoredKwRate(row);
    return rate > 0 ? rate.toFixed(5) : '';
  }
  if (_RATE_KEY_TYPE[entry.key]) {
    const rate = getStoredRate(row, _RATE_KEY_TYPE[entry.key]);
    return rate > 0 ? (entry.key === 'totalStormwaterRate' ? rate.toFixed(2) : rate.toFixed(5)) : '';
  }
  const direct = row[entry.key];
  if (direct !== undefined && direct !== null && direct !== '' && direct !== 'null') return direct;
  if (entry.fallbackKey) {
    const legacy = row[entry.fallbackKey];
    if (legacy !== undefined && legacy !== null && legacy !== '' && legacy !== 'null') return legacy;
  }
  return '';
}
// Helper: format a value for table display based on the schema entry.
// IMPORTANT: 0 is valid data. Only null/undefined/''/'null' mean "no data" (show —).
function _billFormatValue(val, entry, colDp) {
  const isMissing = val === undefined || val === null || val === '' || val === 'null';
  const num = isMissing ? null : parseBillNumber(val); // the ONE bill number parser: "7,398.79" reads as 7398.79
  const hasVal = num !== null;
  if (entry.type === 'currency') {
    if (!hasVal) return '—';
    return '$' + num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (entry.type === 'number') {
    if (!hasVal) return isMissing ? '—' : val;
    // Update 94: same field set as renderPDFFields' FOURDP_FIELDS —
    // every kW/kWh quantity, meter read, read-difference, and meter
    // multiplier. Without explicit min/maxFractionDigits, the default
    // `.toLocaleString()` caps at 3 digits AND strips trailing zeros, so
    // 54,656.8791 showed as "54,656.879" while 100 showed as "100" —
    // same place-value intent, inconsistent rendered width.
    // 2026-09-25 (Utility Data Bills table precision fix): this used to force
    // minimumFractionDigits:4 as well, which padded every value out to 4
    // decimals even when the bill itself prints fewer (275.94 rendered as
    // "275.9400"). maximumFractionDigits:4 alone still caps rounding at the
    // same 4 decimal places as before — never truncates a real digit the
    // source data carries — while minimumFractionDigits:0 lets trailing
    // zeros trim down to the bill's own printed precision.
    const FOURDP_PDF_KEYS = new Set([
      'FacilitiesKW',
      'BilledKW',
      'ActualKW',
      'ActualRKVA',
      'TDCkW',
      'StartRead',
      'EndRead',
      'ReadDifference',
      'MeterMultiplier',
      'kWhConsumed',
      'OnPeakKWh',
      'OffPeakKWh',
    ]);
    if (
      FOURDP_PDF_KEYS.has(entry.pdfKey) ||
      /kwh/i.test(entry.key) ||
      /kw$/i.test(entry.key) ||
      /rkva/i.test(entry.key) ||
      /read$|multiplier|difference/i.test(entry.key)
    ) {
      // Bug #18: Read Difference must always display positive (current - previous read)
      const dispVal = /difference/i.test(entry.key) ? Math.abs(num) : num;
      const fixedDp = colDp ? colDp(entry.key) : null;
      if (fixedDp != null)
        return dispVal.toLocaleString('en-US', { minimumFractionDigits: fixedDp, maximumFractionDigits: fixedDp });
      return dispVal.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 4 });
    }
    // Default numeric fields (e.g. numberOfDays) — integer display.
    return num.toLocaleString('en-US');
  }
  if (entry.type === 'rate5') {
    if (!hasVal) return '—';
    return '$' + num.toFixed(5);
  }
  if (entry.type === 'rate3') {
    if (!hasVal) return '—';
    return '$' + num.toFixed(3);
  }
  if (entry.type === 'date') return val ? fmtDate(val) : '—';
  return isMissing ? '—' : val;
}
// Helper: default column width for a schema entry based on type/key.
function _billColumnWidth(entry) {
  if (entry.type === 'currency') return 100;
  // Date columns must fit MM/DD/YYYY — 105px at 12px tabular font.
  if (entry.type === 'date') return 105;
  if (entry.type === 'text') {
    if (/address|name|company/i.test(entry.key)) return 160;
    if (entry.key === 'rateSchedule') return 100;
    return 120;
  }
  if (entry.type === 'number') {
    if (/kwh/i.test(entry.key)) return 110;
    if (/kw$/i.test(entry.key) || /rkva/i.test(entry.key)) return 95;
    return 95;
  }
  if (entry.type === 'rate5') return 100;
  if (entry.type === 'rate3') return 85;
  return 95;
}

/* ── BILL MODAL LAYOUTS (Update 83) ──
               Mirrors renderPDFFields._COMMODITY_LAYOUTS so the Edit Billing Period
               modal renders identically to the PDF/OCR Extracted Output card:
               section headers, wide/pair rows for metadata, and 3-column charge-line
               rows (qty | rate | charge) with running totals and a total check row.
               Duplicated (not imported) to avoid hoisting renderPDFFields internals
               to module scope — keep BILL_MODAL_LAYOUTS[x] and _LAYOUT_X in sync.
               `unit` drives the rate decimal-places (kWh=5dp, kW/RkVA=3dp).
            */
const BILL_MODAL_LAYOUTS = {
  electric: [
    { section: 'Account Information' },
    { type: 'wide', fields: ['UtilityCompany'] },
    { type: 'wide', fields: ['CustomerName'] },
    { type: 'wide', fields: ['ServiceAddress'] },
    { type: 'pair', fields: ['AccountNumber', 'MeterNumber'] },
    { section: 'Billing Period & Meter' },
    { type: 'pair', fields: ['RateSchedule', 'NumberOfDays'] },
    { type: 'pair', fields: ['BillingPeriodStart', 'BillingPeriodEnd'] },
    { type: 'pair', fields: ['MeterReadStart', 'MeterReadEnd'] },
    { type: 'pair', fields: ['StartRead', 'EndRead'] },
    { type: 'pair', fields: ['ReadDifference', 'MeterMultiplier'] },
    { type: 'pair', fields: ['kWhConsumed', 'ActualRKVA'] },
    { section: 'Charges' },
    { type: 'charge-line-with-kw', label: 'Customer', chargeField: 'CustomerCharge', kwField: 'ActualKW' },
    {
      type: 'charge-line',
      label: 'Facilities',
      chargeField: 'FacilitiesCharge',
      qtyField: 'FacilitiesKW',
      unit: 'kW',
    },
    { type: 'charge-line', label: 'Billed', chargeField: 'BilledKWCharge', qtyField: 'BilledKW', unit: 'kW' },
    {
      type: 'charge-line',
      label: 'Energy On-Peak',
      chargeField: 'EnergyOnPeakCharge',
      qtyField: 'OnPeakKWh',
      unit: 'kWh',
    },
    {
      type: 'charge-line',
      label: 'Energy Off-Peak',
      chargeField: 'EnergyOffPeakCharge',
      qtyField: 'OffPeakKWh',
      unit: 'kWh',
    },
    { type: 'charge-line', label: 'RkVA', chargeField: 'RkVACharge', qtyField: 'ActualRKVA', unit: 'RkVA' },
    { type: 'charge-line', label: 'Tax Exempt', chargeField: 'TaxExemptDelivery' },
    { type: 'charge-line', label: 'ECA', chargeField: 'ECACharge', qtyField: 'kWhConsumed', unit: 'kWh' },
    { type: 'charge-line', label: 'EER', chargeField: 'EERCharge', qtyField: 'kWhConsumed', unit: 'kWh' },
    { type: 'charge-line', label: 'PTS', chargeField: 'PTSCharge', qtyField: 'kWhConsumed', unit: 'kWh' },
    { type: 'charge-line', label: 'TDC', chargeField: 'TDCCharge', qtyField: 'TDCkW', unit: 'kW' },
    { type: 'charge-line', label: 'Bill Offset', chargeField: 'BillOffset' },
    { type: 'charge-line', label: 'Franchise Fee', chargeField: 'FranchiseFee' },
    { type: 'total', chargeField: 'TotalCurrentCharges' },
    { section: 'Rates' },
    { type: 'pair', fields: ['TotalKWhRate', 'TotalKWRate'] },
  ],
  gas: [
    { section: 'Account Information' },
    { type: 'wide', fields: ['UtilityCompany'] },
    { type: 'wide', fields: ['CustomerName'] },
    { type: 'wide', fields: ['ServiceAddress'] },
    { type: 'pair', fields: ['AccountNumber', 'Commodity'] },
    { section: 'Billing Period' },
    { type: 'pair', fields: ['BillingPeriodStart', 'BillingPeriodEnd'] },
    { type: 'pair', fields: ['BillDate'] },
    { type: 'pair', fields: ['StartRead', 'EndRead'] },
    { type: 'pair', fields: ['ReadDifference'] },
    { section: 'Charges' },
    { type: 'charge-line', label: 'Base', chargeField: 'CustomerCharge' },
    { type: 'charge-line', label: 'Gas', chargeField: 'GasCharge', qtyField: 'NaturalGasCCF', unit: 'CCF' },
    { type: 'charge-line', label: 'Fuel Adjustment', chargeField: 'FuelAdjustment' },
    { type: 'total', chargeField: 'TotalCurrentCharges' },
    { section: 'Rates' },
    { type: 'wide', fields: ['TotalGasRate'] },
  ],
  water: [
    { section: 'Account Information' },
    { type: 'wide', fields: ['UtilityCompany'] },
    { type: 'wide', fields: ['CustomerName'] },
    { type: 'wide', fields: ['ServiceAddress'] },
    { type: 'pair', fields: ['AccountNumber', 'Commodity'] },
    { section: 'Billing Period' },
    { type: 'pair', fields: ['BillingPeriodStart', 'BillingPeriodEnd'] },
    { type: 'pair', fields: ['BillDate'] },
    { type: 'pair', fields: ['PrevRead', 'CurRead'] },
    { type: 'pair', fields: ['ReadDiff'] },
    { section: 'Charges' },
    { type: 'charge-line', label: 'Water', chargeField: 'WaterCharge', qtyField: 'WaterUsage', unit: 'gal' },
    { type: 'charge-line', label: 'Water Protection Fee', chargeField: 'WaterProtectionFee' },
    { type: 'charge-line', label: 'Water Debt Payment', chargeField: 'WaterDebtPayment' },
    { type: 'charge-line', label: 'Franchise Fee', chargeField: 'WaterFranchiseFee' },
    { type: 'total', chargeField: 'TotalCurrentCharges' },
    { section: 'Rates' },
    { type: 'wide', fields: ['TotalWaterRate'] },
  ],
  sewer: [
    { section: 'Account Information' },
    { type: 'wide', fields: ['UtilityCompany'] },
    { type: 'wide', fields: ['CustomerName'] },
    { type: 'wide', fields: ['ServiceAddress'] },
    { type: 'pair', fields: ['AccountNumber', 'Commodity'] },
    { section: 'Billing Period' },
    { type: 'pair', fields: ['BillingPeriodStart', 'BillingPeriodEnd'] },
    { type: 'pair', fields: ['BillDate'] },
    { type: 'pair', fields: ['PrevRead', 'CurRead'] },
    { type: 'pair', fields: ['ReadDiff'] },
    { section: 'Charges' },
    { type: 'charge-line', label: 'Sewer', chargeField: 'SewerCharge', qtyField: 'SewerUsage', unit: 'gal' },
    { type: 'charge-line', label: 'Franchise Fee', chargeField: 'SewerFranchiseFee' },
    { type: 'total', chargeField: 'TotalCurrentCharges' },
    { section: 'Rates' },
    { type: 'wide', fields: ['TotalSewerRate'] },
  ],
  stormwater: [
    { section: 'Account Information' },
    { type: 'wide', fields: ['UtilityCompany'] },
    { type: 'wide', fields: ['CustomerName'] },
    { type: 'wide', fields: ['ServiceAddress'] },
    { type: 'pair', fields: ['AccountNumber', 'Commodity'] },
    { section: 'Billing Period' },
    { type: 'pair', fields: ['BillingPeriodStart', 'BillingPeriodEnd'] },
    { type: 'pair', fields: ['BillDate'] },
    { section: 'Charges' },
    { type: 'charge-line', label: 'Stormwater', chargeField: 'StormWaterCharge' },
    { type: 'total', chargeField: 'TotalCurrentCharges' },
  ],
  propane: [
    { section: 'Account Information' },
    { type: 'wide', fields: ['UtilityCompany'] },
    { type: 'wide', fields: ['CustomerName'] },
    { type: 'wide', fields: ['ServiceAddress'] },
    { type: 'pair', fields: ['AccountNumber', 'Commodity'] },
    { type: 'pair', fields: ['InvoiceNumber', 'SaleNumber'] },
    { section: 'Delivery' },
    { type: 'pair', fields: ['DeliveryDate', 'FuelType'] },
    { section: 'Charges' },
    { type: 'charge-line', label: 'Propane', chargeField: 'Subtotal', qtyField: 'GallonsDelivered', unit: 'gal' },
    { type: 'charge-line', label: 'Tax', chargeField: 'Tax' },
    { type: 'total', chargeField: 'TotalCurrentCharges' },
    { section: 'Rates' },
    { type: 'wide', fields: ['TotalPropaneRate'] },
  ],
};
// Build PascalCase (extractor/pdfKey) → camelCase (saved-row key) resolver
// from BILL_SCHEMA. Used by openBillModal + saveBillRow to translate
// layout field references to the right input id and row property.
const _PDF_TO_KEY = (function () {
  const m = {};
  for (const commSchema of Object.values(BILL_SCHEMA)) {
    for (const e of commSchema) {
      if (e.pdfKey && e.key && !m[e.pdfKey]) m[e.pdfKey] = e.key;
    }
  }
  return m;
})();
function _billStripCurrency(v) {
  return (v == null ? '' : String(v)).replace(/[$,\s]/g, '');
}
function _billFmtCurrency(v) {
  const n = parseBillNumber(v);
  if (n === null) return v == null ? '' : String(v).trim();
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function _billFmtNumber(v) {
  const n = parseBillNumber(v);
  if (n === null) return v == null ? '' : String(v).trim();
  return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
}
// Change history section of the Edit Billing Period window (2026-12-03): the permanent field-level history of ONE bill, read from
// kv_changes through kv-sync (DB.getChangeHistory) and drawn by the one History view (ChangeHistory.renderHtml, app/change-history.js).
// It replaces the old section built from _auto_corrected_/_userCorrected_ records on the bill row. Numbers are formatted like the form fields.
function _billHistoryLabel(commodity, field) {
  const schema = typeof _billSchemaFor === 'function' ? _billSchemaFor(commodity) : [];
  const entry = schema.find((x) => x.key === field || x.pdfKey === field);
  return entry ? entry.label : ChangeHistory.READ_CORRECTION_LABELS[field] || String(field).replace(/^_+/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
}
function _billHistoryFormat(commodity, field, value) {
  const schema = typeof _billSchemaFor === 'function' ? _billSchemaFor(commodity) : [];
  const entry = schema.find((x) => x.key === field || x.pdfKey === field);
  const type = entry ? entry.type : ChangeHistory.READ_CORRECTION_LABELS[field] ? 'number' : '';
  if (type === 'currency') return _billFmtCurrency(value);
  if (type === 'number') return _billFmtNumber(value);
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}
function _billHistoryHtml(rows, commodity, billRow, loadFailed) {
  return ChangeHistory.renderHtml(rows, {
    escape: _escHtml,
    loadFailed: !!loadFailed,
    noun: 'bill',
    corrections: ChangeHistory.correctionRecords(billRow),
    labelOf: (field) => _billHistoryLabel(commodity, field),
    formatValue: (field, value) => _billHistoryFormat(commodity, field, value),
  });
}
// Fills <div id="billHistoryBody"> for the bill at recordPath. Never throws: a failed read shows a plain sentence.
async function _billHistoryLoad(storageKey, recordPath, commodity, billRow) {
  const el = document.getElementById('billHistoryBody');
  if (!el) return;
  el.dataset.record = recordPath;
  el.innerHTML = '<div class="ef-section">Change history</div><div style="font-size:12px;color:var(--text2)">Loading change history...</div>';
  let html;
  try {
    html = _billHistoryHtml(await DB.getChangeHistory(storageKey, recordPath), commodity, billRow);
  } catch (e) {
    html = _billHistoryHtml([], commodity, billRow, true); // the corrections stored on the bill still show
  }
  const now = document.getElementById('billHistoryBody');
  if (now && now.dataset.record === recordPath) now.innerHTML = html; // the window may have closed or opened another bill
}
function _billModalFocus(el) {
  el.value = _billStripCurrency(el.value);
  el.select();
}
function _billModalBlur(el, isCurrency) {
  el.value = isCurrency ? _billFmtCurrency(el.value) : _billFmtNumber(el.value);
}
// Recompute one charge-line's rate from qty + charge, then refresh all
// running totals + total-match indicator. Called on every input change.
function _billRecalcRow(chargeKey) {
  const rowEl = document.querySelector('.ef-charge-row[data-charge-key="' + chargeKey + '"]');
  if (rowEl) {
    const dp = +(rowEl.getAttribute('data-rate-dp') || 3);
    const unit = rowEl.getAttribute('data-unit') || '';
    const qtyInp = rowEl.querySelector('.bl-qty-input');
    const chargeInp = rowEl.querySelector('.bl-charge-input');
    const rateInp = rowEl.querySelector('.bl-rate-input');
    const qty = qtyInp ? parseBillNumberOrZero(qtyInp.value) : 0;
    const charge = chargeInp ? parseBillNumberOrZero(chargeInp.value) : 0;
    if (rateInp) {
      if (qty > 0 && charge !== 0) rateInp.value = '$' + (charge / qty).toFixed(dp) + (unit ? '/' + unit : '');
      else rateInp.value = '';
    }
  }
  _billRecalcRunningTotals();
}
function _billRecalcRunningTotals() {
  const rows = document.querySelectorAll('.ef-charge-row[data-charge-key]');
  let running = 0;
  let enteredTotal = 0;
  rows.forEach((r) => {
    const ck = r.getAttribute('data-charge-key');
    const chargeInp = r.querySelector('.bl-charge-input');
    const val = chargeInp ? parseBillNumberOrZero(chargeInp.value) : 0;
    if (ck === 'TotalCurrentCharges') {
      enteredTotal = val;
      return;
    }
    running += val;
    const rtEl = r.querySelector('.ef-running');
    if (rtEl)
      rtEl.textContent = '$' + running.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  });
  // Update the total row's running total + match/mismatch class
  const totalRowEl = document.querySelector('.ef-charge-row[data-charge-key="TotalCurrentCharges"]');
  if (totalRowEl) {
    const rtEl = totalRowEl.querySelector('.ef-running');
    if (rtEl) {
      const match = enteredTotal > 0 && Math.abs(enteredTotal - running) < 0.02;
      const mismatch = enteredTotal > 0 && !match;
      rtEl.textContent =
        '$' +
        running.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
        (match ? ' ✓' : mismatch ? ' ✗' : '');
      rtEl.classList.toggle('match', match);
      rtEl.classList.toggle('mismatch', mismatch);
    }
  }
}

/* ── BILL MODAL (single period add/edit, Update 83) ──
               Walks BILL_MODAL_LAYOUTS[commodity] — same structure as the PDF/OCR
               extracted-output card — so the modal matches the card by construction:
               sections, wide/pair rows, 3-column charge-line rows (qty | rate | charge),
               running totals, total-match check. Rate auto-computes on qty/charge edit.
            */
// What every input of the bill detail panel shows right after it opens, by field key.
let _billPanelInitial = {};
function showBillSplitPanel(mid, billId, evt) {
  if (evt && (evt.target.closest('button') || evt.target.closest('select') || evt.target.closest('input'))) return;
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) return;
  const m = b.meters?.find((mt) => mt.id === mid);
  if (!m) return;
  const row = m.bills?.find((r) => r.id === billId);
  if (!row) return;
  const schema = _billSchemaFor(m.commodity).filter((e) => !e.section);
  const _wrap = window._udActiveWrap || document.getElementById('udDetailWrap');
  const pane = _wrap
    ? _wrap.querySelector('#udMeterWorkspace, #maMeterWorkspace, [id*="MeterWorkspace"]')
    : document.getElementById('udMeterWorkspace');
  if (!pane) return;

  const pdfAvail = billHasPdf(row) && (row.pdfBillId || row.pdfKey);
  const pdfLookupId = row.pdfBillId || row.id || '';
  const period = (row.start ? fmtDate(row.start) : '?') + ' → ' + (row.end ? fmtDate(row.end) : '?');

  let formHtml = '<div style="display:flex;flex-direction:column;gap:8px">';
  let curSection = '';
  for (const e of _billSchemaFor(m.commodity)) {
    if (e.section) {
      if (curSection) formHtml += '</div>';
      formHtml += `<div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.6px;margin-top:8px;border-bottom:1px solid var(--border);padding-bottom:4px">${e.section}</div><div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px 12px">`;
      curSection = e.section;
      continue;
    }
    const rawVal = _billReadValue(row, e);
    const dispVal = rawVal != null && rawVal !== '' ? String(rawVal) : '';
    const inputId = 'bsp-' + e.key;
    formHtml += `<label style="display:flex;flex-direction:column;gap:2px">
            <span style="font-size:10px;color:var(--text2)">${e.label}</span>
            <input class="fi" id="${inputId}" type="${e.type === 'date' ? 'date' : 'text'}" value="${dispVal.replace(/"/g, '&quot;')}" style="font-size:12px;padding:4px 6px;font-family:var(--mono)">
          </label>`;
  }
  if (curSection) formHtml += '</div>';
  formHtml += '</div>';

  const splitHtml = `<div style="padding:0 14px">
          <div style="display:flex;align-items:center;gap:8px;padding:10px 0;border-bottom:1px solid var(--border);margin-bottom:10px">
            <button class="btn btn-ghost btn-sm" onclick="renderMeterWorkspace()">← Back to Bills</button>
            <span style="font-size:13px;font-weight:700">${m.commodity || 'Meter'} · ${period}</span>
          </div>
          <div style="display:flex;gap:16px;min-height:500px">
            <div style="flex:1;overflow-y:auto;padding-right:12px;border-right:1px solid var(--border)">
              <div style="font-size:12px;font-weight:700;color:var(--em);margin-bottom:8px">Bill Data</div>
              ${formHtml}
              <div style="display:flex;gap:8px;margin-top:14px;padding-top:10px;border-top:1px solid var(--border)">
                <button class="btn btn-em btn-sm" onclick="saveBillSplitPanel('${mid}','${billId}')">Save Changes</button>
                <button class="btn btn-ghost btn-sm" onclick="renderMeterWorkspace()">Cancel</button>
                <button class="btn btn-ghost btn-sm" style="margin-left:auto;color:var(--red);border-color:var(--red)" onclick="deleteBillRow('${mid}','${billId}')">Delete</button>
              </div>
            </div>
            <div style="flex:1;display:flex;flex-direction:column;min-width:0">
              <div style="font-size:12px;font-weight:700;color:var(--em);margin-bottom:8px">Source PDF</div>
              ${
                pdfAvail
                  ? `<div id="bsp-pdf-frame" style="flex:1;border:1px solid var(--border);border-radius:6px;overflow:hidden;background:#111;min-height:400px"><div style="padding:20px;color:var(--text3);text-align:center">Loading PDF...</div></div>`
                  : `<div style="flex:1;display:flex;align-items:center;justify-content:center;border:1px solid var(--border);border-radius:6px;background:var(--s2);color:var(--text3);font-size:13px">No source PDF available for this bill</div>`
              }
            </div>
          </div></div>`;
  pane.innerHTML = splitHtml;
  _billPanelInitial = {};
  for (const e of schema) {
    const input = document.getElementById('bsp-' + e.key);
    if (input) _billPanelInitial[e.key] = input.value;
  }

  if (pdfAvail) {
    setTimeout(() => {
      const frame = document.getElementById('bsp-pdf-frame');
      if (!frame) return;
      _loadPdfIntoFrame(frame, pdfLookupId, row.pdfPageStart, row.pdfPageEnd, row.pdfKey);
    }, 100);
  }
}

// The ONE rule for what a bill edit writes (Edit Billing Period, the bill detail panel, Value Correction Mode). New bill (row null):
// the whole built row. Stored bill: only the changed fields, plus the canonical therms when a gas usage field
// changed (billRowFromFields -> resolveGasUsageTherms), so the therms that every reader uses follows the edit.
function _billDataToWrite(row, fields) {
  const built = billRowFromFields(row ? { ...row, ...fields } : fields);
  if (!row) return built;
  const data = {};
  for (const k of Object.keys(fields)) data[k] = built[k];
  const gasUsageKeys = ['naturalGasTherms', 'naturalGasCCF', 'naturalGasMMbtu'];
  if ([...gasUsageKeys, 'thermFactor'].some((k) => k in fields) && built.therms !== undefined) data.therms = built.therms;
  // The user cleared the last gas usage of the bill: the therms go with it.
  const hasUsage = gasUsageKeys.some((k) => built[k] !== undefined && built[k] !== null && String(built[k]).trim() !== '');
  if (!hasUsage && gasUsageKeys.some((k) => fields[k] === '')) data.therms = '';
  return data;
}

// The ONE reader of a bill edit form (Edit Billing Period and the bill detail panel). typedIn(key) = the text in the input of a field, or
// undefined when the form has no input for it; shown = the text of each input when the form opened. A field is in the result only when
// the user changed it: a number is compared as a number (parseBillNumber), so "275.94" equals a stored "275.9400"; a text is compared
// after trimming its ends. A field that the user emptied is stored empty. Returns { data } (what to write) or { error }.
function _billEditedFields(commodity, row, typedIn, shown) {
  const fields = {};
  for (const entry of _billSchemaFor(commodity)) {
    if (entry.section) continue;
    const input = typedIn(entry.key);
    const typed = input === undefined || input === null ? '' : String(input);
    const was = shown[entry.key] === undefined ? '' : String(shown[entry.key]);
    const isNumber = entry.type === 'number' || entry.type === 'currency';
    const isRate = entry.type === 'rate5' || entry.type === 'rate3';
    if (typed.trim() === '') {
      // A rate input empties itself when its quantity or charge is empty: that is not an edit of the user.
      if (was.trim() !== '' && !isRate) {
        fields[entry.key] = '';
        if (entry.fallbackKey && row && row[entry.fallbackKey]) fields[entry.fallbackKey] = ''; // else the earlier name of the field shows the value again
      }
      continue;
    }
    if (isNumber || isRate) {
      // Read the typed text with the one bill-number parser. "12,5" or "abc" is not a number:
      // refuse to save (never store a different number than the one typed).
      const n = parseBillNumber(typed);
      if (n === null && isNumber && typed.trim() !== was.trim()) return { error: entry.label + ' is not a number. Correct it and save again.' };
      if (n !== null) {
        if (n === parseBillNumber(was)) continue;
        const stripped = _billStripCurrency(typed);
        fields[entry.key] = /^-?\d*\.?\d+$|^-?\d+\.$/.test(stripped) ? stripped : String(n);
        continue;
      }
    }
    const text = typed.trim();
    if (text !== was.trim()) fields[entry.key] = text;
  }
  // The ONE row builder (lib/bill-row.js): adds the canonical therms (Bug #133 / Fix
  // [therms-unit-2026-06-22]). For an existing bill it is given the stored row plus the changed fields,
  // and only the changed fields (and therms, when a gas usage field changed) are kept from its result.
  const data = _billDataToWrite(row, fields);
  const start = 'start' in data ? data.start : row?.start;
  const end = 'end' in data ? data.end : row?.end;
  if (!start || !end) return { error: 'Start and end date required' };
  return { data };
}

// The ONE writer of a hand edit into a stored bill (Edit Billing Period, the bill detail panel, Value Correction Mode): the hand-correction mark of each
// field (the CSV import keeps such a value) and one entry in the history. An open + Save with no change writes nothing (section test S3).
function _billApplyEdit(row, data, auditEntry) {
  const changes = _auditDiffBillFields(row, { ...row, ...data });
  Object.assign(row, data);
  if (!changes || !changes.length) return;
  // A start/end read or read difference the user changed is the user's value: its auto-correction record goes.
  clearReadCorrectionRecords(row, changes.map((d) => d.field));
  if (!row._userCorrected) row._userCorrected = {};
  const editedAt = new Date().toISOString();
  for (const d of changes) row._userCorrected[d.field] = { original: d.from, at: editedAt };
  logUtilityAudit({ action: 'edit', source: 'manual', period: _auditPeriodLabel(row), changes, ...auditEntry });
}

function saveBillSplitPanel(mid, billId) {
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) return;
  const m = b.meters?.find((mt) => mt.id === mid);
  if (!m) return;
  const row = m.bills?.find((r) => r.id === billId);
  if (!row) return;
  const edited = _billEditedFields(m.commodity, row, (key) => document.getElementById('bsp-' + key)?.value, _billPanelInitial);
  if (edited.error) {
    showToast(edited.error);
    return;
  }
  _billApplyEdit(row, edited.data, _auditCtxFromIds(udSelProjId, udSelBldgId, mid));
  m.bills.sort((x, y) => _parseISO(x.start) - _parseISO(y.start));
  saveUtilityData();
  showToast('Bill saved ✓');
  renderMeterWorkspace();
}

function _loadPdfIntoFrame(frame, pdfId, pageStart, pageEnd, pdfKey) {
  const key = pdfKey || 'en_pdf_file_' + pdfId;
  pdfLoad(key)
    .then((data) => {
      if (!data) {
        frame.innerHTML =
          '<div style="padding:20px;color:var(--text3);text-align:center">PDF data not found in storage</div>';
        return;
      }
      const blob = new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const pageParam = pageStart ? '#page=' + pageStart : '';
      frame.innerHTML = `<iframe src="${url}${pageParam}" style="width:100%;height:100%;border:none"></iframe>`;
    })
    .catch(() => {
      frame.innerHTML = '<div style="padding:20px;color:var(--text3);text-align:center">Could not load PDF</div>';
    });
}

// What every Edit Billing Period input shows right after the modal opens, by field key. saveBillRow
// writes only the fields whose typed value differs from this (a field the user did not change is
// never rewritten, never marked user-corrected). Empty for a new bill and until a modal opens.
let _billModalInitial = {};
function openBillModal(mid, editRowId) {
  _billModalInitial = {};
  _syncEmbedUDContext(); // embed render restores udSelProjId/udSelBldgId to null
  udSelMeterId = mid;
  udBillEditId = editRowId || null;
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) {
    showToast('Could not find building — try reselecting it', 'error');
    return;
  }
  const m = b?.meters?.find((m) => m.id === mid);
  if (!m) {
    showToast('Could not find meter — try reselecting it', 'error');
    return;
  }
  const row = editRowId ? m.bills.find((r) => r.id === editRowId) : null;
  // Pre-populate/prefill Account Info fields from the meter's OTHER bills using
  // consensus (most common value) — computed regardless of add-vs-edit so an
  // existing bill with a blank Customer Name / Service Address / Account Number
  // can also fall back to the meter's consensus value (see readVal below).
  const _acctDefaults = {};
  if (m.bills && m.bills.length > 0) {
    const ACCT_KEYS = ['utilityCompany', 'customerName', 'serviceAddress', 'accountNumber', 'commodity'];
    for (const key of ACCT_KEYS) {
      const counts = {};
      for (const bill of m.bills) {
        const val = bill[key] || '';
        if (val) {
          counts[val] = (counts[val] || 0) + 1;
        }
      }
      // Pick the value with the highest count
      let best = '',
        bestCount = 0;
      for (const [val, count] of Object.entries(counts)) {
        if (count > bestCount) {
          best = val;
          bestCount = count;
        }
      }
      if (best) _acctDefaults[key] = best;
    }
  }
  document.getElementById('billModalTitle').textContent = row
    ? '✏️ Edit Billing Period'
    : '+ Add Billing Period — ' + meterLabel(m);
  const commKey = (m.commodity || 'Electric').toLowerCase();
  let layout = BILL_MODAL_LAYOUTS[commKey] || BILL_MODAL_LAYOUTS.electric;
  if (commKey === 'gas') {
    // KGS bills use Mcf (not CCF) — detect by meter's utility company name.
    // Falls through to generic gas layout but swaps qty unit CCF→Mcf, consistent
    // with the useTherms swap below.
    const isKGS = /kansas\s*gas/i.test(m.utilityCompany || '');
    if (isKGS) {
      // KGS Edit modal: replace CCF qty with McfBilled at Mcf unit so rate shows $/Mcf
      layout = layout.map((r) => (r.qtyField === 'NaturalGasCCF' ? { ...r, qtyField: 'McfBilled', unit: 'Mcf' } : r));
    } else {
      const meterUnit = getMeterBillUnit(m);
      // A bill that stores therms (for example a CSV-imported Mcf bill: naturalGasMCF plus therms) and no CCF value
      // shows that stored therms in the Therms input, so its usage is never blank. Stored fields only, no conversion.
      const storesCcf = !!(parseBillNumber(row && row.naturalGasCCF) || parseBillNumber(row && row.NaturalGasCCF));
      const storesThermsOnly = !!(row && !storesCcf && parseBillNumber(row.therms) > 0);
      const useTherms =
        meterUnit === 'Therms' ||
        (meterUnit !== 'CCF' && row && (row.naturalGasTherms || row.NaturalGasTherms)) ||
        storesThermsOnly;
      layout = layout.map((r) =>
        r.qtyField === 'NaturalGasCCF' && useTherms ? { ...r, qtyField: 'NaturalGasTherms', unit: 'Therms' } : r,
      );
    }
  }
  const schemaEntry = (pdfKey) => {
    const schema = _billSchemaFor(m.commodity);
    return (
      schema.find((e) => e.pdfKey === pdfKey) || {
        label: pdfKey,
        type: 'text',
        key: _PDF_TO_KEY[pdfKey] || pdfKey.charAt(0).toLowerCase() + pdfKey.slice(1),
      }
    );
  };
  const readVal = (pdfKey) => {
    const entry = schemaEntry(pdfKey);
    const val = _billReadValue(row, entry);
    // Field empty (new bill, or an existing bill missing this value) — fall
    // back to the meter's consensus value from its other bills.
    if (!val && _acctDefaults[entry.key]) return _acctDefaults[entry.key];
    return val;
  };
  // One input per stored field: the first input built for a field owns the id 'bl-<key>' (saveBillRow reads it);
  // the same value shown again (for example kWh on the ECA, EER and PTS rate rows) is a read-only mirror without an id.
  const _blInputIds = new Set();
  // Build a single labeled input cell (used by wide + pair rows)
  const inputCell = (pdfKey) => {
    const e = schemaEntry(pdfKey);
    const rawVal = readVal(pdfKey);
    const id = 'bl-' + e.key;
    _blInputIds.add(id);
    const required = '';
    let inputType = 'text';
    let step = '';
    let ph = '';
    let extraAttr = '';
    let displayVal = _escHtml(rawVal);
    if (e.type === 'date') inputType = 'date';
    else if (e.type === 'number') {
      inputType = 'text';
      extraAttr = ' inputmode="decimal"';
      ph = '0';
      displayVal = _escHtml(rawVal != null && rawVal !== '' ? _billFmtNumber(rawVal) : '');
      extraAttr += ` onfocus="_billModalFocus(this)" onblur="_billModalBlur(this,false)"`;
    } else if (e.type === 'currency') {
      inputType = 'text';
      extraAttr = ' inputmode="decimal"';
      ph = '$0.00';
      displayVal = _escHtml(rawVal != null && rawVal !== '' ? _billFmtCurrency(rawVal) : '');
      extraAttr += ` onfocus="_billModalFocus(this)" onblur="_billModalBlur(this,true)"`;
    }
    return `<div class="ef-item"><div class="ef-key">${e.label}${required}</div><input class="ef-input" id="${id}" type="${inputType}"${step} placeholder="${ph}" value="${displayVal}"${extraAttr} autocomplete="off"></div>`;
  };
  // Label for a charge-line quantity: label plus unit, unless the label already is the unit (RkVA).
  const chargeLineUnitLabel = (label, unit) =>
    unit && String(label).toLowerCase() !== String(unit).toLowerCase() ? label + ' ' + unit : label;
  // Build a 3-column charge-line row: qty | rate | charge | running
  const buildChargeLine = (r) => {
    const chargeEntry = schemaEntry(r.chargeField);
    const chargeId = 'bl-' + chargeEntry.key;
    const chargeRaw = readVal(r.chargeField);
    const chargeVal = _escHtml(chargeRaw != null && chargeRaw !== '' ? _billFmtCurrency(chargeRaw) : '');
    const unit = r.unit || '';
    const dp = /kwh|therms|ccf/i.test(unit) ? 5 : 3;
    const recalc = `onchange="_billRecalcRow('${r.chargeField}')" oninput="_billRecalcRow('${r.chargeField}')"`;
    let qtyHtml;
    if (r.qtyField) {
      const qtyEntry = schemaEntry(r.qtyField);
      const qtyId = 'bl-' + qtyEntry.key;
      const qtyRaw = readVal(r.qtyField);
      const qtyVal = _escHtml(qtyRaw != null && qtyRaw !== '' ? _billFmtNumber(qtyRaw) : '');
      const qtyLabel = chargeLineUnitLabel(r.label, unit);
      if (_blInputIds.has(qtyId)) {
        qtyHtml = `<div class="ef-item"><div class="ef-key">${qtyLabel}</div><input class="ef-input bl-qty-input" data-mirror="${qtyId}" readonly tabindex="-1" style="color:var(--text2)" type="text" placeholder="0" value="${qtyVal}" autocomplete="off"></div>`;
      } else {
        _blInputIds.add(qtyId);
        qtyHtml = `<div class="ef-item"><div class="ef-key">${qtyLabel}</div><input class="ef-input bl-qty-input" id="${qtyId}" type="text" inputmode="decimal" placeholder="0" value="${qtyVal}" ${recalc} onfocus="_billModalFocus(this)" onblur="_billModalBlur(this,false)" autocomplete="off"></div>`;
      }
    } else {
      qtyHtml =
        '<div class="ef-item" style="font-style:italic"><div class="ef-key">—</div><input class="ef-input" disabled placeholder="—" autocomplete="off"></div>';
    }
    const rateLabel = chargeLineUnitLabel(r.label, unit) + ' Rate';
    const rateHtml = `<div class="ef-item"><div class="ef-key">${rateLabel}</div><input class="ef-input bl-rate-input" readonly tabindex="-1" style="color:var(--text2);font-size:11px" value="" autocomplete="off"></div>`;
    const chargeLabel = r.label + ' Charge';
    const chargeHtml = `<div class="ef-item center"><div class="ef-key">${chargeLabel}</div><input class="ef-input bl-charge-input" id="${chargeId}" type="text" inputmode="decimal" placeholder="$0.00" value="${chargeVal}" ${recalc} onfocus="_billModalFocus(this)" onblur="_billModalBlur(this,true)" autocomplete="off"></div>`;
    return `<div class="ef-charge-row" data-charge-key="${r.chargeField}" data-unit="${unit}" data-rate-dp="${dp}">${qtyHtml}${rateHtml}${chargeHtml}<div class="ef-running">$0.00</div></div>`;
  };
  // Build charge-line-with-kw: kW cell | blank | charge | running
  const buildChargeLineWithKW = (r) => {
    const chargeEntry = schemaEntry(r.chargeField);
    const chargeId = 'bl-' + chargeEntry.key;
    const chargeRaw = readVal(r.chargeField);
    const chargeVal = _escHtml(chargeRaw != null && chargeRaw !== '' ? _billFmtCurrency(chargeRaw) : '');
    const recalc = `onchange="_billRecalcRow('${r.chargeField}')" oninput="_billRecalcRow('${r.chargeField}')"`;
    let kwHtml;
    if (r.kwField) {
      const kwEntry = schemaEntry(r.kwField);
      const kwId = 'bl-' + kwEntry.key;
      const kwRaw = readVal(r.kwField);
      const kwVal = _escHtml(kwRaw != null && kwRaw !== '' ? _billFmtNumber(kwRaw) : '');
      kwHtml = `<div class="ef-item"><div class="ef-key">${kwEntry.label}</div><input class="ef-input" id="${kwId}" type="text" inputmode="decimal" placeholder="0" value="${kwVal}" onfocus="_billModalFocus(this)" onblur="_billModalBlur(this,false)" autocomplete="off"></div>`;
    } else {
      kwHtml = '<div></div>';
    }
    const chargeLabel = r.label + ' Charge';
    const chargeHtml = `<div class="ef-item center"><div class="ef-key">${chargeLabel}</div><input class="ef-input bl-charge-input" id="${chargeId}" type="text" inputmode="decimal" placeholder="$0.00" value="${chargeVal}" ${recalc} onfocus="_billModalFocus(this)" onblur="_billModalBlur(this,true)" autocomplete="off"></div>`;
    return `<div class="ef-charge-row" data-charge-key="${r.chargeField}"><div>${kwHtml}</div><div></div>${chargeHtml}<div class="ef-running">$0.00</div></div>`;
  };
  // Build total row
  const buildTotalRow = (r) => {
    const chargeEntry = schemaEntry(r.chargeField);
    const chargeId = 'bl-' + chargeEntry.key;
    const chargeRaw = readVal(r.chargeField);
    const chargeVal = _escHtml(chargeRaw != null && chargeRaw !== '' ? _billFmtCurrency(chargeRaw) : '');
    const recalc = `onchange="_billRecalcRow('${r.chargeField}')" oninput="_billRecalcRow('${r.chargeField}')"`;
    return `<div style="border-top:2px solid var(--border);margin-top:4px;padding-top:4px"><div class="ef-charge-row" data-charge-key="${r.chargeField}"><div></div><div></div><div class="ef-item center"><div class="ef-key" style="font-weight:700">Total Current Charges</div><input class="ef-input bl-charge-input" id="${chargeId}" type="text" inputmode="decimal" placeholder="$0.00" value="${chargeVal}" ${recalc} style="font-weight:700;font-size:14px;text-align:center" onfocus="_billModalFocus(this)" onblur="_billModalBlur(this,true)" autocomplete="off"></div><div class="ef-running" style="font-weight:700">$0.00</div></div></div>`;
  };
  // Assemble the body
  let body = '';
  if (row) {
    const bldgs = getUDBldgs(udSelProjId);
    let moveOpts = '';
    bldgs.forEach((bl) => {
      (bl.meters || []).forEach((mt) => {
        if (mt.id === mid) return;
        const label = (bl.name || 'Building') + ' — ' + (mt.name || mt.commodity || 'Meter');
        moveOpts += '<option value="' + _escHtml(bl.id + '|' + mt.id) + '">' + _escHtml(label) + '</option>';
      });
    });
    if (moveOpts) {
      body +=
        '<div style="border:1px solid var(--border);border-radius:8px;padding:10px;margin-bottom:16px;background:var(--s1)"><div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px">Move to Different Meter</div><select class="fs" id="bl-move-meter" style="width:100%"><option value="">— Keep on current meter —</option>' +
        moveOpts +
        '</select></div>';
    }
  }
  for (const r of layout) {
    if (r.section) {
      body += `<div class="ef-section">${r.section}</div>`;
    } else if (r.type === 'wide') {
      body += inputCell(r.fields[0]);
    } else if (r.type === 'pair') {
      body += `<div class="ef-pair">${r.fields.map(inputCell).join('')}</div>`;
    } else if (r.type === 'charge-line') {
      body += buildChargeLine(r);
    } else if (r.type === 'charge-line-with-kw') {
      body += buildChargeLineWithKW(r);
    } else if (r.type === 'total') {
      body += buildTotalRow(r);
    }
  }
  // Auto-sum button (Electric only) — reads same input ids, unchanged
  if (commKey === 'electric') {
    body += `<div style="display:flex;justify-content:flex-end;margin-top:8px"><button class="btn btn-ghost btn-sm" type="button" onclick="billAutoSum()" title="Sum individual line items into Total">Σ Auto-Sum</button></div>`;
  }
  // No hidden inputs (2026-10-05 duplicate-bill-fields audit step 8): the modal shows exactly the
  // BILL_SCHEMA fields and saves exactly those. An edit merges into the existing row
  // (Object.assign in saveBillRow), so a field this modal does not show is never lost.
  // Change history (bottom of the window): every recorded change of this bill, with user and time. Only for a bill that exists.
  if (row) body += '<div id="billHistoryBody"></div>';
  document.getElementById('billModalBody').innerHTML = body;
  // A read-only mirror (data-mirror) follows the input that owns its id, and its rate row is recalculated.
  const _blSyncMirrors = (e) => {
    const src = e.target;
    if (!src || !src.id || src.id.indexOf('bl-') !== 0) return;
    document.querySelectorAll('#billModalBody [data-mirror="' + src.id + '"]').forEach((mir) => {
      mir.value = src.value;
      const rowEl = mir.closest('.ef-charge-row[data-charge-key]');
      if (rowEl) _billRecalcRow(rowEl.getAttribute('data-charge-key'));
    });
  };
  const _blBody = document.getElementById('billModalBody');
  _blBody.oninput = _blSyncMirrors;
  _blBody.onchange = _blSyncMirrors;
  _blBody.onfocusout = _blSyncMirrors;
  if (row) _billHistoryLoad(_utilityStorageKey(_resolveCustomerId(udSelProjId)), 'buildings/' + b.id + '/meters/' + m.id + '/bills/' + row.id, m.commodity, row);
  // Auto-populate End Date when Start Date changes (only if End Date is empty)
  const _blStartInp = document.getElementById('bl-start');
  const _blEndInp = document.getElementById('bl-end');
  if (_blStartInp && _blEndInp) {
    _blStartInp.addEventListener('change', function () {
      // Don't overwrite a user-set value, but DO overwrite a bad auto-filled
      // value (e.g. year 0002 produced by partial keyboard entry on date inputs).
      if (_blEndInp.value) {
        const endParts = _blEndInp.value.split('-');
        const endYr = endParts.length === 3 ? +endParts[0] : 0;
        if (endYr >= 2000 && endYr <= 2100) return; // valid year — treat as user-set
        // Bad year (e.g. 0002) — fall through and overwrite with correct value
      }
      if (!_blStartInp.value) return;
      const parts = _blStartInp.value.split('-');
      if (parts.length !== 3) return;
      const yr = +parts[0],
        mo = +parts[1],
        da = +parts[2];
      // Sanity-check the year: browser date pickers can produce year values
      // like "0002" if the user types a small number, which causes new Date()
      // to create a year-2 or year-1902 date and the output to show 0002 or 1902.
      if (!yr || yr < 2000 || yr > 2100 || !mo || !da) return;
      const d = new Date(yr, mo - 1, da); // local date — no UTC shift
      if (isNaN(d.getTime())) return;
      d.setDate(d.getDate() + 30); // add 30 days via setDate (handles month rollover correctly)
      _blEndInp.value =
        d.getFullYear().toString().padStart(4, '0') +
        '-' +
        (d.getMonth() + 1).toString().padStart(2, '0') +
        '-' +
        d.getDate().toString().padStart(2, '0');
    });
  }
  // Gas-only: auto-subtract Customer Charge hint on Gas Charge input.
  // When the user enters a Gas Charge larger than the Base Charge, a
  // small button appears offering to subtract the Base Charge and save
  // the net gas-only amount -- avoiding manual arithmetic when the user
  // types the full bill total into the Gas Charge field.
  if (commKey === 'gas') {
    const _blGasInp = document.getElementById('bl-gasCharge');
    const _blCustInp = document.getElementById('bl-customerCharge');
    if (_blGasInp) {
      function _gasSubtractHint() {
        const existing = document.getElementById('bl-gasCharge-hint');
        if (existing) existing.remove();
        const gasVal = parseBillNumberOrZero(_blGasInp.value);
        const custVal = _blCustInp ? parseBillNumberOrZero(_blCustInp.value) : 0;
        // Bug 4f27fc5d: hide hint when Base Charge field already has a value.
        // The hint should only appear when Gas Charge exists AND Base Charge is
        // empty/zero — i.e. suggesting the base charge may be bundled into the gas
        // total. When Base Charge is already filled, the fields are correctly
        // separated and the hint is misleading.
        if (custVal > 0 || gasVal <= 0) return;
      }
      window._gasApplySubtract = function () {
        const gasVal = parseBillNumberOrZero(_blGasInp.value);
        const custVal = _blCustInp ? parseBillNumberOrZero(_blCustInp.value) : 0;
        if (custVal <= 0 || gasVal <= custVal) return;
        const net = gasVal - custVal;
        _blGasInp.value = _billFmtCurrency(net.toFixed(2));
        const hint = document.getElementById('bl-gasCharge-hint');
        if (hint) hint.remove();
        _billRecalcRow('GasCharge');
        showToast('Gas Charge adjusted to $' + net.toFixed(2) + ' (Base Charge subtracted)');
      };
      _blGasInp.addEventListener('change', _gasSubtractHint);
      _blGasInp.addEventListener('blur', _gasSubtractHint);
    }
  }
  // Read field auto-calc: when Previous Read and Current Read are both filled,
  // auto-compute Read Difference = Current Read - Previous Read (issue 77876060).
  // Works for Gas (startRead/endRead/readDifference) and Water/Sewer (prevRead/curRead/readDiff).
  (function _wireReadAutocalc() {
    // Gas uses startRead/endRead/readDifference; Water/Sewer use prevRead/curRead/readDiff
    const _prevInp = document.getElementById('bl-startRead') || document.getElementById('bl-prevRead');
    const _curInp = document.getElementById('bl-endRead') || document.getElementById('bl-curRead');
    const _diffInp = document.getElementById('bl-readDifference') || document.getElementById('bl-readDiff');
    if (!_prevInp || !_curInp || !_diffInp) return;
    function _autoCalcReadDiff() {
      const prev = parseBillNumber(_prevInp.value);
      const cur = parseBillNumber(_curInp.value);
      if (prev !== null && cur !== null) {
        let diff = cur - prev;
        // Meter rollover detection (Feature 0de6c188): when cur < prev and prev is
        // near an odometer boundary, compute the wrap-around usage instead of a
        // negative difference. Show a toast so the user knows what happened.
        if (diff < 0 && prev > 0 && cur >= 0) {
          const _rvBounds = [99999, 999999, 9999999];
          for (const _rvB of _rvBounds) {
            if (prev > _rvB * 0.9 && cur < _rvB * 0.1) {
              diff = _rvB + 1 - prev + cur;
              showToast(
                'Meter rollover detected — Read Difference = ' +
                  diff.toFixed(4) +
                  ' (wrap-around at ' +
                  _rvB.toLocaleString() +
                  ')',
              );
              break;
            }
          }
        }
        _diffInp.value = _billFmtNumber(diff.toString());
      }
    }
    _prevInp.addEventListener('change', _autoCalcReadDiff);
    _prevInp.addEventListener('blur', _autoCalcReadDiff);
    _curInp.addEventListener('change', _autoCalcReadDiff);
    _curInp.addEventListener('blur', _autoCalcReadDiff);
  })();
  // Initial pass: compute rates + running totals from loaded values
  for (const r of layout) {
    if (r.chargeField) _billRecalcRow(r.chargeField);
  }
  // Bug b777c198: Gas — compute Fuel Adjustment Rate = FuelAdjustment / Gas Usage (CCF or Therms).
  // The FuelAdjustment row has no qtyField so _billRecalcRow leaves its rate blank.
  // Derive the rate here using the gas usage qty from the GasCharge row.
  if (commKey === 'gas') {
    (function _calcFuelAdjRate() {
      const faRow = document.querySelector('.ef-charge-row[data-charge-key="FuelAdjustment"]');
      if (!faRow) return;
      const faChargeInp = faRow.querySelector('.bl-charge-input');
      const faRateInp = faRow.querySelector('.bl-rate-input');
      if (!faRateInp) return;
      const faCharge = faChargeInp ? Math.abs(parseBillNumberOrZero(faChargeInp.value)) : 0;
      // Gas usage qty comes from GasCharge row (CCF or Therms)
      const gasRow = document.querySelector('.ef-charge-row[data-charge-key="GasCharge"]');
      const gasUnit = gasRow ? gasRow.getAttribute('data-unit') || 'CCF' : 'CCF';
      const gasQtyInp = gasRow ? gasRow.querySelector('.bl-qty-input') : null;
      const gasQty = gasQtyInp ? parseBillNumberOrZero(gasQtyInp.value) : 0;
      if (faCharge > 0 && gasQty > 0) {
        const rate = faCharge / gasQty;
        faRateInp.value = '$' + rate.toFixed(5) + '/' + gasUnit;
      }
      // Re-calc whenever gas qty or fuel adj charge changes
      function _updateFuelAdjRate() {
        const _faCharge = faChargeInp ? Math.abs(parseBillNumberOrZero(faChargeInp.value)) : 0;
        const _gasQty = gasQtyInp ? parseBillNumberOrZero(gasQtyInp.value) : 0;
        if (_faCharge > 0 && _gasQty > 0) {
          faRateInp.value = '$' + (_faCharge / _gasQty).toFixed(5) + '/' + gasUnit;
        } else {
          faRateInp.value = '';
        }
      }
      if (faChargeInp) {
        faChargeInp.addEventListener('change', _updateFuelAdjRate);
        faChargeInp.addEventListener('input', _updateFuelAdjRate);
      }
      if (gasQtyInp) {
        gasQtyInp.addEventListener('change', _updateFuelAdjRate);
        gasQtyInp.addEventListener('input', _updateFuelAdjRate);
      }
    })();
  }
  for (const entry of _billSchemaFor(m.commodity)) {
    if (entry.section) continue;
    const el = document.getElementById('bl-' + entry.key);
    if (el && el.value != null) _billModalInitial[entry.key] = String(el.value);
  }
  document.getElementById('billModal').classList.add('open');
}
function closeBillModal() {
  document.getElementById('billModal').classList.remove('open');
  udSelMeterId = null;
  udBillEditId = null;
}
function billAutoSum() {
  // Walk the same `.ef-charge-row[data-charge-key]` elements that
  // `_billRecalcRunningTotals` uses so Auto-Sum and the running-total
  // column always agree. The old formula summed legacy aggregate
  // fields (kwCost / otherCost / taxCost / solarCredit) that the new
  // 3-column layout doesn't render — producing a different total than
  // what the user sees on the right side of the modal.
  let sum = 0;
  document.querySelectorAll('.ef-charge-row[data-charge-key]').forEach((r) => {
    const ck = r.getAttribute('data-charge-key');
    if (ck === 'TotalCurrentCharges') return;
    const chargeInp = r.querySelector('.bl-charge-input');
    if (chargeInp) sum += parseBillNumberOrZero(chargeInp.value);
  });
  if (sum > 0) {
    const totalInp = document.getElementById('bl-totalCost');
    if (totalInp) {
      totalInp.value = _billFmtCurrency(sum.toFixed(2));
      // Refresh the running-total match indicator so the ✓/✗ state updates
      _billRecalcRow('TotalCurrentCharges');
    }
    showToast('Total auto-summed: $' + sum.toFixed(2));
  } else {
    showToast('Fill in individual charges first');
  }
}
function saveBillRow() {
  const b = getUDBldg(udSelProjId, udSelBldgId);
  const m = b?.meters?.find((m) => m.id === udSelMeterId);
  if (!m) return;
  m.bills = m.bills || [];
  const row = udBillEditId ? m.bills.find((r) => r.id === udBillEditId) : null;
  const edited = _billEditedFields(m.commodity, row, (key) => document.getElementById('bl-' + key)?.value, row ? _billModalInitial : {});
  if (edited.error) {
    showToast(edited.error);
    return;
  }
  const data = edited.data;
  const _moveSel = document.getElementById('bl-move-meter')?.value || '';
  if (_moveSel && row) {
    const [_mvBldgId, _mvMeterId] = _moveSel.split('|');
    const _mvBldg = getUDBldg(udSelProjId, _mvBldgId);
    const _mvMeter = _mvBldg?.meters?.find((mt) => mt.id === _mvMeterId);
    if (_mvMeter) {
      _billApplyEdit(row, data, _auditCtxFromIds(udSelProjId, udSelBldgId, udSelMeterId));
      m.bills = m.bills.filter((r) => r.id !== row.id);
      _mvMeter.bills = _mvMeter.bills || [];
      _mvMeter.bills.push(row);
      _mvMeter.bills.sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
      const _actx = _auditCtxFromIds(udSelProjId, udSelBldgId, udSelMeterId);
      logUtilityAudit({
        action: 'move',
        ..._actx,
        period: _auditPeriodLabel(row),
        note: 'Moved to ' + (_mvBldg.name || '') + ' — ' + meterLabel(_mvMeter),
        source: 'manual',
      });
      saveUtilityData();
      closeBillModal();
      renderMeterWorkspace();
      showToast('Bill moved to ' + meterLabel(_mvMeter) + ' ✓');
      return;
    }
  }
  const _actx = _auditCtxFromIds(udSelProjId, udSelBldgId, udSelMeterId);
  if (row) {
    _billApplyEdit(row, data, _actx);
    showToast('Record updated ✓');
  } else {
    const _newRow = { id: 'r' + Date.now(), ...data };
    m.bills.push(_newRow);
    logUtilityAudit({ action: 'add', ..._actx, period: _auditPeriodLabel(_newRow), source: 'manual' });
    showToast('Period added ✓');
  }
  m.bills.sort((a, b) => _parseISO(a.start) - _parseISO(b.start));
  saveUtilityData();
  closeBillModal();
  renderMeterWorkspace();
}

/* ── BUILDING MODAL ── */
function _bmRenderAliasTags(aliases) {
  const container = document.getElementById('bm-alias-tags');
  if (!container) return;
  container.innerHTML = (aliases || [])
    .map(
      (a, i) =>
        '<span style="display:inline-flex;align-items:center;gap:4px;background:var(--s2);border:1px solid var(--border);border-radius:4px;padding:2px 7px;font-size:12px">' +
        '<span>' +
        _escHtml(a) +
        '</span>' +
        '<button type="button" onclick="bmRemoveAlias(' +
        i +
        ')" style="background:none;border:none;cursor:pointer;color:var(--text3);padding:0;font-size:13px;line-height:1">&#x2715;</button>' +
        '</span>',
    )
    .join('');
}
function bmAddAlias() {
  const input = document.getElementById('bm-alias-input');
  const val = (input?.value || '').trim();
  if (!val) return;
  const tags = document.getElementById('bm-alias-tags');
  const existing = Array.from(tags.querySelectorAll('span > span')).map((s) => s.textContent.trim());
  if (existing.includes(val)) {
    showToast('Alias already added');
    return;
  }
  existing.push(val);
  _bmRenderAliasTags(existing);
  input.value = '';
  input.focus();
}
function bmRemoveAlias(index) {
  const tags = document.getElementById('bm-alias-tags');
  const existing = Array.from(tags.querySelectorAll('span > span')).map((s) => s.textContent.trim());
  existing.splice(index, 1);
  _bmRenderAliasTags(existing);
}
// What every Edit Building field shows right after the dialog opens (strings). saveBuilding writes only the fields whose
// input differs from this, and parses only a changed field, so a stored 12345.5 or "12,000" survives Save with no edit.
let _buildingModalInitial = {};
function _buildingModalFieldValues() {
  const val = (id) => String(document.getElementById(id)?.value ?? '');
  return {
    name: val('bm-name'),
    addr: val('bm-addr'),
    city: val('bm-city'),
    state: val('bm-state'),
    type: val('bm-type'),
    sqft: val('bm-sqft'),
    zip: val('bm-zip'),
    addrAliases: JSON.stringify(_bmReadAliasesFromDOM()),
  };
}
function openBldgModal(editId) {
  const modal = document.getElementById('bldgModal');
  document.getElementById('bm-edit-id').value = editId || '';
  const aliasSection = document.getElementById('bm-aliases-section');
  const aliasInput = document.getElementById('bm-alias-input');
  if (editId) {
    const b = getUDBldg(udSelProjId, editId);
    document.getElementById('bldgModalTitle').textContent = '✏️ Edit Building';
    document.getElementById('bm-name').value = b?.name || '';
    document.getElementById('bm-addr').value = b?.addr || '';
    document.getElementById('bm-city').value = b?.city || '';
    document.getElementById('bm-state').value = b?.state || '';
    document.getElementById('bm-type').value = b?.type || '';
    document.getElementById('bm-sqft').value = b?.sqft || '';
    document.getElementById('bm-zip').value = b?.zip || '';
    _bmRenderAliasTags(b?.addrAliases || []);
    if (aliasSection) aliasSection.style.display = '';
    if (aliasInput) aliasInput.value = '';
  } else {
    document.getElementById('bldgModalTitle').textContent = '+ Add Building';
    document.getElementById('bm-name').value = '';
    document.getElementById('bm-addr').value = '';
    document.getElementById('bm-city').value = '';
    document.getElementById('bm-state').value = '';
    document.getElementById('bm-type').value = '';
    document.getElementById('bm-sqft').value = '';
    document.getElementById('bm-zip').value = '';
    _bmRenderAliasTags([]);
    if (aliasSection) aliasSection.style.display = 'none';
    if (aliasInput) aliasInput.value = '';
  }
  _buildingModalInitial = editId ? _buildingModalFieldValues() : {};
  modal.classList.add('open');
}
function closeBldgModal() {
  document.getElementById('bldgModal').classList.remove('open');
}
function _bmReadAliasesFromDOM() {
  const tags = document.getElementById('bm-alias-tags');
  if (!tags) return [];
  return Array.from(tags.querySelectorAll('span > span'))
    .map((s) => s.textContent.trim())
    .filter(Boolean);
}
function saveBuilding() {
  const name = document.getElementById('bm-name').value.trim();
  if (!name) {
    showToast('Building name required');
    return;
  }
  const editId = document.getElementById('bm-edit-id').value;
  const aliases = _bmReadAliasesFromDOM();
  let _zipChanged = !editId;
  let _zipFilled = false;
  if (editId) {
    const b = getUDBldg(udSelProjId, editId);
    if (b) {
      // Only a field the user changed is written; a field the building does not have stays absent (the dialog shows it empty).
      const typed = {
        name,
        addr: document.getElementById('bm-addr').value,
        city: (document.getElementById('bm-city').value || '').trim(),
        state: (document.getElementById('bm-state').value || '').trim(),
        type: (document.getElementById('bm-type').value || '').trim(),
        sqft: parseInt(document.getElementById('bm-sqft').value) || 0,
        zip: (document.getElementById('bm-zip').value || '').trim(),
      };
      const nowInputs = _buildingModalFieldValues();
      const changed = (k) => !(k in _buildingModalInitial) || nowInputs[k] !== _buildingModalInitial[k];
      _zipChanged = changed('zip');
      Object.keys(typed).forEach((k) => {
        if (changed(k)) b[k] = typed[k];
      });
      if (fillEmptyZipFromAddress(b)) _zipFilled = _zipChanged = true; // an empty ZIP is filled from the address text, and its weather is fetched below
      if (changed('addrAliases')) b.addrAliases = aliases;
    }
    showToast(_zipFilled ? 'Building updated ✓ ZIP filled from the address' : 'Building updated ✓');
  } else {
    // Write-site fix: create on the CUSTOMER's building list (never a raw project-scoped
    // push — buildings are shared) and add the new id to the creating project's own
    // scope.buildingIds so it's visible in this project immediately, without a reload.
    const _bmProj = projects.find((p) => p.id == udSelProjId);
    const _bmCustomerId = _bmProj ? _bmProj.customerId || 'cust_' + _bmProj.id : udSelProjId;
    const _newBldg = {
      id: 'b' + Date.now(),
      name,
      addr: document.getElementById('bm-addr').value,
      city: (document.getElementById('bm-city').value || '').trim(),
      state: (document.getElementById('bm-state').value || '').trim(),
      type: (document.getElementById('bm-type').value || '').trim(),
      sqft: parseInt(document.getElementById('bm-sqft').value) || 0,
      zip: (document.getElementById('bm-zip').value || '').trim(),
      addrAliases: aliases,
      meters: [],
    };
    addUDBldg(_bmCustomerId, _newBldg);
    if (_bmProj) {
      _bmProj.scope = _bmProj.scope || { buildingIds: [], meterExcludeIds: [] };
      if (!Array.isArray(_bmProj.scope.buildingIds)) _bmProj.scope.buildingIds = [];
      _bmProj.scope.buildingIds.push(_newBldg.id);
      sset('en_projects', projects);
    }
    showToast('Building added ✓');
  }
  saveUtilityData();
  // A ZIP typed or changed here has no weather yet: fetch it now (computations/weather-refresh.js), not at the next page load.
  if (_zipChanged && typeof wddRefreshProjectWeather === 'function') wddRefreshProjectWeather(udSelProjId);
  closeBldgModal();
  renderUDProjList();
  renderUDDetail();
  renderProjTable();
  renderSidebarFolders();
  refreshOpenProjDetail();
}
/* Rebuild the open project page (its embedded Utility Data tab) for the selected project. */
function refreshOpenProjDetail() {
  const ap = projects.find((p) => p.id == udSelProjId);
  if (ap && document.getElementById('projDetailView')?.style.display !== 'none') renderDetail(ap);
}
async function deleteBuilding(bid) {
  // Write-site fix: "Delete Building" becomes UNSCOPE — buildings are shared across
  // every project under the same customer now, so removing it from THIS project's
  // scope.buildingIds must never delete the building/meters/bills out from under
  // another project that still has it scoped. A true destructive delete is a
  // separate, customer-level-only action (not this button).
  if (
    !(await confirmAsync(
      'Remove this building from this project? (The building and its data stay available to any other project under the same customer.)',
    ))
  )
    return;
  unscopeBuilding(udSelProjId, bid);
  if (udSelBldgId === bid) udSelBldgId = null;
  saveUtilityData();
  renderUDProjList();
  renderUDDetail();
  renderProjTable();
  renderSidebarFolders();
  refreshOpenProjDetail();
  showToast('Building deleted');
}

/* ── METER MODAL ── */
function setMeterInclusive(val) {
  _meterInclusive = val;
  document.getElementById('mm-incl-btn').classList.toggle('sel', val);
  document.getElementById('mm-excl-btn').classList.toggle('sel', !val);
  document.getElementById('mm-inclusive').value = String(val);
}
function _updateMeterUnitDropdowns() {
  const commodity = document.getElementById('mm-commodity').value;
  const reg = UNIT_REGISTRY[commodity];
  const billSel = document.getElementById('mm-billUnit');
  const dispSel = document.getElementById('mm-displayUnit');
  if (!reg || !billSel || !dispSel) return;
  const units = reg.usage;
  const prevBill = billSel.value;
  const prevDisp = dispSel.value;
  billSel.innerHTML = units.map((u) => '<option value="' + u + '">' + unitLabel(u) + '</option>').join('');
  dispSel.innerHTML = units.map((u) => '<option value="' + u + '">' + unitLabel(u) + '</option>').join('');
  billSel.value = units.includes(prevBill) ? prevBill : reg.defaultUsage;
  dispSel.value = units.includes(prevDisp) ? prevDisp : reg.defaultUsage;
  _updateUnitPreview();
  // FIX #11 — When adding a new meter, override registry default with units from
  // existing same-commodity meters on the same building so new meters match siblings.
  const editId = document.getElementById('mm-edit-id')?.value;
  if (!editId) {
    const _pid = document.getElementById('mm-target-proj')?.value || udSelProjId;
    const _bid = document.getElementById('mm-target-bldg')?.value || udSelBldgId;
    const _b11 = getUDBldg(_pid, _bid);
    const sameType = (_b11?.meters || []).filter((m) => m.commodity === commodity && m.billUnit);
    if (sameType.length) {
      const refMeter = sameType[sameType.length - 1]; // most recently added
      if (refMeter.billUnit && units.includes(refMeter.billUnit)) billSel.value = refMeter.billUnit;
      if (refMeter.displayUnit && units.includes(refMeter.displayUnit)) dispSel.value = refMeter.displayUnit;
      _updateUnitPreview();
    }
  }
}

function _updateUnitPreview() {
  const billU = document.getElementById('mm-billUnit').value;
  const dispU = document.getElementById('mm-displayUnit').value;
  const commodity = document.getElementById('mm-commodity').value;
  const preview = document.getElementById('mm-unit-preview');
  if (!preview) return;
  if (billU === dispU || !billU || !dispU) {
    preview.style.display = 'none';
    return;
  }
  const converted = convertUnit(1, billU, dispU, commodity);
  preview.textContent = '1 ' + billU + ' = ' + converted.toFixed(6).replace(/0+$/, '').replace(/\.$/, '') + ' ' + dispU;
  preview.style.display = '';
}

// What every Edit Meter field shows right after the dialog opens (strings). saveMeter writes only the fields whose value
// differs from this, so Save with no edit changes nothing.
let _meterModalInitial = {};
function _meterModalFieldValues() {
  const val = (id) => String(document.getElementById(id)?.value ?? '');
  return {
    commodity: val('mm-commodity'),
    provider: val('mm-provider'),
    account: val('mm-account'),
    meter: val('mm-meter'),
    maddr: val('mm-maddr'),
    inclusive: val('mm-inclusive'),
    billUnit: val('mm-billUnit'),
    displayUnit: val('mm-displayUnit'),
  };
}
function openMeterModal(editId, projId, bldgId) {
  _meterModalInitial = {};
  const _pid = projId || udSelProjId;
  const _bid = bldgId || udSelBldgId;
  document.getElementById('mm-edit-id').value = editId || '';
  document.getElementById('mm-target-bldg').value = _bid || '';
  document.getElementById('mm-target-proj').value = _pid || '';
  _meterInclusive = true;
  const moveWrap = document.getElementById('mm-move-bldg-wrap');
  if (moveWrap) moveWrap.style.display = 'none';
  if (editId) {
    const b = getUDBldg(_pid, _bid);
    const m = b?.meters?.find((m) => m.id === editId);
    if (m) {
      document.getElementById('meterModalTitle').textContent = '✏️ Edit Meter';
      document.getElementById('mm-commodity').value = m.commodity || 'Electric';
      document.getElementById('mm-provider').value = m.provider || '';
      document.getElementById('mm-account').value = m.account || '';
      document.getElementById('mm-meter').value = m.meter || '';
      document.getElementById('mm-maddr').value = m.maddr || '';
      _meterInclusive = m.inclusive !== false;
      document.getElementById('mm-blInclude').checked = !isBaselineExcluded(_pid, m.id);
      _updateMeterUnitDropdowns();
      // The dialog shows the meter's OWN stored units, also a unit the list does not offer (it is added as an option).
      [['mm-billUnit', m.billUnit], ['mm-displayUnit', m.displayUnit]].forEach(([selId, stored]) => {
        const sel = document.getElementById(selId);
        if (!stored || !sel) return;
        if (!Array.from(sel.options).some((o) => o.value === stored)) {
          const opt = document.createElement('option');
          opt.value = stored;
          opt.textContent = stored;
          sel.appendChild(opt);
        }
        sel.value = stored;
      });
      _updateUnitPreview();
    }
    if (moveWrap) {
      const bldgs = getUDBldgs(_pid) || [];
      if (bldgs.length > 1) {
        const sel = document.getElementById('mm-move-bldg');
        sel.innerHTML =
          '<option value="">— Keep on current building —</option>' +
          bldgs
            .filter((bb) => bb.id !== _bid)
            .map((bb) => '<option value="' + bb.id + '">' + _escHtml(bb.name || 'Unnamed') + '</option>')
            .join('');
        moveWrap.style.display = '';
      }
    }
  } else {
    document.getElementById('meterModalTitle').textContent = '+ Add Meter';
    ['mm-provider', 'mm-account', 'mm-meter', 'mm-maddr'].forEach((id) => (document.getElementById(id).value = ''));
    document.getElementById('mm-commodity').value = 'Electric';
    document.getElementById('mm-blInclude').checked = true;
    _updateMeterUnitDropdowns();
    // FIX #10 — Pre-fill meter address from parent building's address as an editable suggestion.
    const _b10 = getUDBldg(_pid, _bid);
    if (_b10?.addr) document.getElementById('mm-maddr').value = _b10.addr;
  }
  document.getElementById('mm-incl-btn').classList.toggle('sel', _meterInclusive);
  document.getElementById('mm-excl-btn').classList.toggle('sel', !_meterInclusive);
  document.getElementById('mm-inclusive').value = String(_meterInclusive);
  _meterModalInitial = editId ? _meterModalFieldValues() : {};
  document.getElementById('meterModal').classList.add('open');
}
function closeMeterModal() {
  document.getElementById('meterModal').classList.remove('open');
}
function updateMeterModalFields() {
  /* commodity fields are shared across types — no field changes needed */
}
function _refreshBldgPerfIfVisible() {
  const pane = document.getElementById('bldgPerfPaneInner');
  if (pane && pane.offsetParent !== null) {
    const b = getUDBldg(udSelProjId, udSelBldgId);
    if (b) renderBldgPerfPane(pane, b);
  }
}

function saveMeter() {
  const editId = document.getElementById('mm-edit-id').value;
  const incl = document.getElementById('mm-inclusive').value === 'true';
  // The legacy meter-level include flag no longer exists (BLOCKER 1 fix) — the checkbox state is
  // written to project.scope.meterExcludeIds via setBaselineExcluded below, per-project.
  const _blChecked = document.getElementById('mm-blInclude').checked;
  const data = {
    commodity: document.getElementById('mm-commodity').value,
    provider: document.getElementById('mm-provider').value,
    account: document.getElementById('mm-account').value,
    meter: document.getElementById('mm-meter').value,
    maddr: document.getElementById('mm-maddr').value,
    inclusive: incl,
    billUnit: document.getElementById('mm-billUnit').value || '',
    displayUnit: document.getElementById('mm-displayUnit').value || '',
  };
  const _targetProjId = document.getElementById('mm-target-proj').value || udSelProjId;
  const _targetBldgId = document.getElementById('mm-target-bldg').value || udSelBldgId;
  const b = getUDBldg(_targetProjId, _targetBldgId);
  if (!b) return;
  b.meters = b.meters || [];
  if (editId) {
    const m = b.meters.find((m) => m.id === editId);
    if (m) {
      // Never blank an existing non-empty commodity — a dropdown value that
      // doesn't match any <option> (e.g. legacy 'Unknown') reads back as ''
      // and must not overwrite what's already stored.
      if (!data.commodity && m.commodity) data.commodity = m.commodity;
      // Only a field the user changed in the dialog is written.
      Object.keys(data).forEach((k) => {
        if (k in _meterModalInitial && String(data[k]) === _meterModalInitial[k]) delete data[k];
      });
      Object.assign(m, data);
      setBaselineExcluded(_targetProjId, m.id, !_blChecked);
      const moveToBldgId = document.getElementById('mm-move-bldg')?.value || '';
      if (moveToBldgId && moveToBldgId !== _targetBldgId) {
        const destBldg = getUDBldg(_targetProjId, moveToBldgId);
        if (destBldg) {
          b.meters = b.meters.filter((x) => x.id !== editId);
          destBldg.meters = destBldg.meters || [];
          destBldg.meters.push(m);
          udSelBldgId = moveToBldgId;
          udActiveMid = m.id;
          showToast('Meter moved to ' + (destBldg.name || 'building') + ' ✓');
        }
      } else {
        showToast('Meter updated ✓');
      }
    }
  } else {
    const nm = { id: 'm' + Date.now(), bills: [], ...data };
    b.meters.push(nm);
    udActiveMid = nm.id;
    setBaselineExcluded(_targetProjId, nm.id, !_blChecked);
    const _blCount = _inheritBaselinesForProject(_targetProjId);
    showToast('Meter added to ' + (b.name || 'building') + (_blCount ? ' · baseline inherited ✓' : ' ✓'));
  }
  saveUtilityData(_targetProjId); // meter may target a different project than udSelProjId
  closeMeterModal();
  renderUDProjList();
  const isEmbed = window._udActiveWrap && window._udActiveWrap !== document.getElementById('udDetailWrap');
  if (isEmbed) {
    // Sync globals to the project/building that was actually saved to.
    // renderProjUDBody restores udSelProjId/udSelBldgId to pre-embed values after each render,
    // so they are stale here. Without this sync renderUDDetail fetches the wrong building
    // and the new/edited meter never appears without a manual reload.
    udSelProjId = _targetProjId;
    udSelBldgId = _targetBldgId;
    if (typeof projUDSelBldg !== 'undefined') projUDSelBldg[_targetProjId] = _targetBldgId;
    // FIX #12 — _udActiveWrap points to a stale detached tempDiv created during
    // renderProjUDBody's cloning step. Rendering into it never updates the live DOM.
    // Re-render via renderProjUDBody so it targets the real proj-ud-body-<id> element.
    renderProjUDBody(_targetProjId, projUDSelBldg[_targetProjId] || _targetBldgId);
  } else {
    renderUDDetail(undefined);
  }
  _refreshBldgPerfIfVisible();
  setTimeout(renderSidebarFolders, 100);
  if (isEmbed) {
    renderProjTable();
    refreshOpenProjDetail();
  }
}

/* ── INIT UTILITY TOOL ── */
/* ── MEETING AGENDA & MINUTES ── */

const CSC_HEADER_B64 =
  'data:image/jpeg;base64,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';
const CSC_FOOTER_B64 =
  'data:image/jpeg;base64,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';

let _mtgFilter = 'all';
let _editingMeeting = null;
let _editingMeetingProjId = null;

function getDefaultTemplate() {
  let t = sget('en_meetingTemplates', null);
  // Upgrade legacy templates from the sparse v1 defaults to v2 rich defaults
  // so existing users see the richer agenda without losing their other settings.
  if (t && t.defaultTopics && !t.defaultTopicsVersion) {
    t.defaultTopics = null;
  }
  if (!t || !t.defaultTopics) {
    t = t || {};
    t.id = t.id || Date.now();
    t.name = t.name || 'Energy Management Services';
    t.cscContacts = t.cscContacts || []; // Contacts entered by user, never hardcoded
    t.sectionHeading = t.sectionHeading || 'Energy Management Services Program';
    t.defaultEndTopic = t.defaultEndTopic || 'Questions?';
    t.defaultTopics = [
      {
        text: 'Welcome & Review of Previous Meeting',
        subItems: [
          'Confirm attendance and introductions.',
          'Review action items and open issues from the prior meeting.',
          'Note any items completed, carried forward, or reassigned.',
        ],
      },
      {
        text: 'BAS (Building Automation) Updates',
        subItems: [
          'Current system status — controllers, sensors, network health.',
          'Setpoint or schedule changes made since last meeting.',
          'Pending programming changes or graphics requests.',
          'Open BAS work orders and targeted completion dates.',
        ],
      },
      {
        text: 'Energy Savings Performance Review',
        subItems: [
          'Utility bill trends vs baseline (kWh, kW, therms, $).',
          'Weather-normalized usage for the most recent month(s).',
          'Year-to-date savings vs projected target.',
          'Any anomalies, spikes, or regressions to investigate.',
        ],
      },
      {
        text: 'Building & Equipment Updates',
        subItems: [
          'Equipment status: chillers, boilers, AHUs, pumps, VFDs.',
          'Recent repairs, replacements, or new-equipment start-up work.',
          'Pending equipment orders, delivery and install dates.',
          'Any new or deferred capital needs identified.',
        ],
      },
      {
        text: 'Onsite Technical Labor Services',
        subItems: [
          'Hours used this period vs allocation.',
          'Scheduled onsite work for the next period.',
          'Deficiency items from last site visit.',
        ],
      },
      {
        text: 'Measurement & Verification / Monthly Review',
        subItems: [
          'Confirm next monthly data review date.',
          'Confirm next quarterly review date and scope.',
          'Review any reports that need to be generated or delivered.',
        ],
      },
      {
        text: 'Upcoming Milestones & Action Items',
        subItems: ['New action items with owners and due dates.', 'Upcoming project milestones and dependencies.'],
      },
      {
        text: 'Open Issues & Discussion',
        subItems: ['Items raised by owner, facilities staff, or CSC team.'],
      },
      { text: 'Questions?', subItems: [] },
    ];
    t.defaultTopicsVersion = 2;
    sset('en_meetingTemplates', t);
  }
  return t;
}

function mtgFilterSet(f, projId, el) {
  _mtgFilter = f;
  const pills = el?.parentElement?.querySelectorAll('.ptpill');
  pills?.forEach((p) => p.classList.remove('sel'));
  el?.classList.add('sel');
  renderMeetingsList(projId);
}

/* ── DOCUMENTS SUB-TAB SYSTEM ── */
function renderDocsSubTab(subTab, projId) {
  window._docsSubTab = subTab;
  const pills = document.querySelectorAll('#docsSubTabs .ptpill');
  pills.forEach((p) => p.classList.toggle('sel', p.dataset.dsub === subTab));
  const body = document.getElementById('ptab-docs-body-' + projId);
  if (!body) return;
  if (subTab === 'contracts') _renderDocsContracts(body, projId);
  else if (subTab === 'meetings') _renderDocsMeetings(body, projId);
  else if (subTab === 'approved') _renderDocsApproved(body, projId);
  else if (subTab === 'files') _renderDocsFiles(body, projId);
  else if (subTab === 'presented') _renderDocsPresented(body, projId);
}

function _renderDocsContracts(body, projId) {
  body.innerHTML = `
          <div class="g2">
            <div>
              <div class="card" style="margin-bottom:14px">
                <div class="card-hdr"><span class="card-title">📋 Template</span></div>
                <div style="padding:14px" id="tmplStatus-${projId}">
                  <div style="font-size:13px;color:var(--text2);line-height:1.6">No template loaded.</div>
                  <button class="btn btn-ghost btn-sm" style="margin-top:10px" onclick="loadDefaultTemplatForProj(${projId})">Use Generic Template</button>
                </div>
              </div>
              <div class="card" id="contractVarsCard-${projId}" style="display:none">
                <div class="card-hdr"><span class="card-title">✏️ Contract Variables</span></div>
                <div style="padding:14px" id="contractVars-${projId}"></div>
                <div style="padding:0 14px 14px"><button class="btn btn-em" style="width:100%" onclick="generateProjContract(${projId})">📋 Generate Contract</button></div>
              </div>
            </div>
            <div>
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:7px">
                <div class="ai-label" style="margin:0">📋 Generated Contract</div>
                <button class="btn btn-ghost btn-sm" onclick="navigator.clipboard.writeText(document.getElementById('contractOut-${projId}')?.textContent||'');showToast('Copied ✓')">📋 Copy</button>
              </div>
              <div class="ai-box" id="contractOut-${projId}" style="min-height:400px;max-height:560px;overflow-y:auto">Click "Use Generic Template" to get started.</div>
            </div>
          </div>`;
}

function _renderDocsMeetings(body, projId) {
  body.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:14px;font-weight:600">Meetings</span>
              <div style="display:flex;gap:4px">
                <button class="ptpill sel" onclick="mtgFilterSet('all',${projId},this)">All</button>
                <button class="ptpill" onclick="mtgFilterSet('agenda',${projId},this)">Agendas</button>
                <button class="ptpill" onclick="mtgFilterSet('minutes',${projId},this)">Minutes</button>
                <button class="ptpill" onclick="mtgFilterSet('report',${projId},this)">Reports</button>
              </div>
            </div>
            <div style="display:flex;gap:6px">
              <button class="btn btn-ghost btn-sm" onclick="openReportHistory(${projId})">Report History</button>
              <button class="btn btn-ghost btn-sm" onclick="openReportModalV2(${projId})">📊 Generate Report</button>
              <button class="btn btn-em btn-sm" onclick="openMeetingEditor(${projId})">+ New Agenda</button>
            </div>
          </div>
          <div id="mtg-recur-info-${projId}" style="margin-bottom:10px"></div>
          <div id="mtg-list-${projId}"></div>`;
  renderMeetingsList(projId);
}

function _renderDocsFiles(body, projId) {
  body.innerHTML = `
          <div style="display:flex;justify-content:flex-end;margin-bottom:10px">
            <button class="btn btn-em btn-sm" onclick="sv('pdf',null);showToast('Upload a PDF and save it to this project')">📄 Upload Document</button>
          </div>
          <div style="font-size:13px;color:var(--text2)">No documents yet. Use the PDF/OCR tool to save documents to this project.</div>`;
}

function _renderDocsApproved(body, projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  p.approvedChanges = p.approvedChanges || [];
  const count = p.approvedChanges.length;
  const badge =
    count > 0
      ? `<span style="background:var(--s3);color:var(--text2);font-size:10px;padding:1px 6px;border-radius:8px;margin-left:6px">${count}</span>`
      : '';

  let tableHTML = '';
  if (count === 0) {
    tableHTML =
      '<div style="text-align:center;color:var(--text3);padding:40px;font-size:13px">No approved changes yet. Import from a change order spreadsheet or add rows manually.</div>';
  } else {
    const rows = p.approvedChanges
      .map((c, i) => {
        const statusColor =
          (c.approvalStatus || '').toLowerCase() === 'ok'
            ? 'var(--lime)'
            : (c.approvalStatus || '').toLowerCase() === 'no'
              ? 'var(--warn)'
              : 'var(--amber)';
        const statusBg =
          (c.approvalStatus || '').toLowerCase() === 'ok'
            ? 'rgba(132,204,22,0.12)'
            : (c.approvalStatus || '').toLowerCase() === 'no'
              ? 'rgba(239,68,68,0.12)'
              : 'rgba(245,158,11,0.12)';
        return `<tr data-acid="${c.id}">
              <td><input class="ac-inp" data-field="building" value="${(c.building || '').replace(/"/g, '&quot;')}" onblur="_acSave(${projId},${c.id},this)"></td>
              <td><input class="ac-inp" data-field="equipment" value="${(c.equipment || '').replace(/"/g, '&quot;')}" onblur="_acSave(${projId},${c.id},this)"></td>
              <td><input class="ac-inp" data-field="proposedChange" value="${(c.proposedChange || '').replace(/"/g, '&quot;')}" onblur="_acSave(${projId},${c.id},this)"></td>
              <td><input class="ac-inp" data-field="existingState" value="${(c.existingState || '').replace(/"/g, '&quot;')}" onblur="_acSave(${projId},${c.id},this)"></td>
              <td><select class="ac-inp" data-field="approvalStatus" onchange="_acSave(${projId},${c.id},this)" style="background:${statusBg};color:${statusColor};font-weight:600;border-radius:4px;text-align:center">
                <option value="Pending"${c.approvalStatus === 'Pending' ? ' selected' : ''}>Pending</option>
                <option value="Ok"${c.approvalStatus === 'Ok' ? ' selected' : ''}>Ok</option>
                <option value="No"${c.approvalStatus === 'No' ? ' selected' : ''}>No</option>
              </select></td>
              <td><input class="ac-inp" type="date" data-field="completedDate" value="${(c.completedDate || '').slice(0, 10)}" onblur="_acSave(${projId},${c.id},this)"></td>
              <td style="text-align:center"><button class="btn btn-ghost btn-sm" onclick="_acDelete(${projId},${c.id})" title="Delete" style="color:var(--warn);padding:2px 6px">🗑️</button></td>
            </tr>`;
      })
      .join('');

    tableHTML = `<div style="overflow-x:auto">
            <table style="width:100%;border-collapse:collapse;font-size:12px">
              <thead><tr style="background:var(--s2);font-size:11px;text-transform:uppercase;color:var(--text3);letter-spacing:0.03em">
                <th style="padding:6px 8px;text-align:left;font-weight:600">Building</th>
                <th style="padding:6px 8px;text-align:left;font-weight:600">Equipment</th>
                <th style="padding:6px 8px;text-align:left;font-weight:600">Proposed Change</th>
                <th style="padding:6px 8px;text-align:left;font-weight:600">Existing State</th>
                <th style="padding:6px 8px;text-align:center;font-weight:600;width:90px">Status</th>
                <th style="padding:6px 8px;text-align:left;font-weight:600;width:120px">Completed</th>
                <th style="width:40px"></th>
              </tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>`;
  }

  body.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">
            <div style="display:flex;align-items:center">
              <span style="font-size:14px;font-weight:600">Approved Changes</span>${badge}
            </div>
            <div style="display:flex;gap:6px">
              <button class="btn btn-ghost btn-sm" onclick="_acImportFile(${projId})">📤 Import from File</button>
              <button class="btn btn-ghost btn-sm" onclick="_acImportFromSaved(${projId})">📄 From Saved Documents</button>
              <button class="btn btn-em btn-sm" onclick="_acAddRow(${projId})">+ Add Row</button>
            </div>
          </div>
          ${tableHTML}`;
}

function _acSave(projId, acId, el) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  const item = (p.approvedChanges || []).find((c) => c.id === acId);
  if (!item) return;
  const field = el.dataset.field;
  item[field] = el.value;
  sset('en_projects', projects);
}

async function _acDelete(projId, acId) {
  if (!(await confirmAsync('Delete this approved change?'))) return;
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  p.approvedChanges = (p.approvedChanges || []).filter((c) => c.id !== acId);
  sset('en_projects', projects);
  _renderDocsApproved(document.getElementById('ptab-docs-body-' + projId), projId);
  showToast('Row deleted');
}

function _acAddRow(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  p.approvedChanges = p.approvedChanges || [];
  p.approvedChanges.push({
    id: Date.now(),
    building: '',
    equipment: '',
    proposedChange: '',
    existingState: '',
    approvalStatus: 'Pending',
    completedDate: '',
    approvedBy: '',
    source: 'Manual',
    importedAt: new Date().toISOString(),
  });
  sset('en_projects', projects);
  _renderDocsApproved(document.getElementById('ptab-docs-body-' + projId), projId);
  showToast('Row added');
}

function _acImportFile(projId) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.xlsx,.xls,.csv';
  inp.style.display = 'none';
  inp.onchange = function (e) {
    const file = e.target.files[0];
    document.body.removeChild(inp);
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async function (ev) {
      try {
        await chLoadLib('xlsx'); // Matt 2026-11-19 d184cc83: load on first use
        const data = new Uint8Array(ev.target.result);
        const wb = XLSX.read(data, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
        _acProcessImport(projId, rows, file.name);
      } catch (err) {
        showToast('Could not read file: ' + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
  };
  // Bug fdf197fe: must attach input to DOM before clicking or the file
  // picker silently fails in some browsers (Chrome/Edge security policy).
  document.body.appendChild(inp);
  inp.click();
}

function _acProcessImport(projId, rows, filename) {
  if (!rows || rows.length < 2) {
    showToast('No data found in file');
    return;
  }

  const matchers = [
    { field: 'building', re: /building/i },
    { field: 'equipment', re: /equipment/i },
    { field: 'proposedChange', re: /proposed\s*change|^change$/i },
    { field: 'existingState', re: /existing\s*(state)?/i },
    { field: 'approvalStatus', re: /approv|status/i },
    { field: 'completedDate', re: /completed|date/i },
  ];

  let headerIdx = -1;
  const colMap = {};
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;
    let matches = 0;
    const tempMap = {};
    for (let c = 0; c < row.length; c++) {
      const val = String(row[c] || '').trim();
      if (!val) continue;
      for (const m of matchers) {
        if (m.re.test(val) && !tempMap[m.field]) {
          tempMap[m.field] = c;
          matches++;
          break;
        }
      }
    }
    if (matches >= 2) {
      headerIdx = r;
      Object.assign(colMap, tempMap);
      break;
    }
  }
  if (headerIdx < 0) {
    showToast('Could not find column headers in the spreadsheet');
    return;
  }

  const approverMatch = filename.match(/approved\s+by\s+(\w+)/i);
  const approvedBy = approverMatch ? approverMatch[1] : '';

  const parsed = [];
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;
    const get = (field) => (colMap[field] != null ? String(row[colMap[field]] || '').trim() : '');
    const building = get('building');
    const equipment = get('equipment');
    const proposedChange = get('proposedChange');
    if (!building && !equipment && !proposedChange) continue;

    let completedDate = get('completedDate');
    if (completedDate) {
      // A spreadsheet date cell arrives as a day number (days since 1899-12-30): the xlsx library's own date-code reader turns it into y/m/d.
      const _serial = Number(completedDate);
      if (completedDate !== '' && isFinite(_serial) && typeof XLSX !== 'undefined' && XLSX.SSF && XLSX.SSF.parse_date_code) {
        const dc = XLSX.SSF.parse_date_code(Math.round(_serial)); // a CSV day arrives as day number minus a time-zone fraction: whole days by rounding
        if (dc && dc.y > 1900) completedDate = dc.y + '-' + String(dc.m).padStart(2, '0') + '-' + String(dc.d).padStart(2, '0');
      } else {
        const d = new Date(completedDate);
        if (!isNaN(d)) completedDate = localISODate(d);
      }
    }

    parsed.push({
      building,
      equipment,
      proposedChange,
      existingState: get('existingState'),
      approvalStatus: get('approvalStatus') || 'Pending',
      completedDate,
    });
  }
  if (!parsed.length) {
    showToast('No data rows found below headers');
    return;
  }

  _acShowImportPreview(projId, parsed, approvedBy, filename);
}

function _acShowImportPreview(projId, parsed, approvedBy, filename) {
  let existing = document.getElementById('acImportModal');
  if (existing) existing.remove();

  const previewRows = parsed
    .map((r, i) => {
      const statusColor =
        (r.approvalStatus || '').toLowerCase() === 'ok'
          ? 'color:var(--lime)'
          : (r.approvalStatus || '').toLowerCase() === 'no'
            ? 'color:var(--warn)'
            : 'color:var(--amber)';
      return `<tr>
            <td style="padding:4px 6px"><input type="checkbox" class="ac-imp-cb" data-idx="${i}" checked></td>
            <td style="padding:4px 6px;font-size:11px">${_escHtml(r.building)}</td>
            <td style="padding:4px 6px;font-size:11px">${_escHtml(r.equipment)}</td>
            <td style="padding:4px 6px;font-size:11px">${_escHtml(r.proposedChange)}</td>
            <td style="padding:4px 6px;font-size:11px">${_escHtml(r.existingState)}</td>
            <td style="padding:4px 6px;font-size:11px;font-weight:600;${statusColor}">${_escHtml(r.approvalStatus)}</td>
            <td style="padding:4px 6px;font-size:11px">${_escHtml(r.completedDate)}</td>
          </tr>`;
    })
    .join('');

  const modal = document.createElement('div');
  modal.id = 'acImportModal';
  modal.className = 'modal-bg open';
  modal.innerHTML = `
          <div class="modal" style="max-width:900px;max-height:80vh;display:flex;flex-direction:column">
            <div class="modal-hdr">
              <span class="modal-title">Import Approved Changes</span>
              <button class="modal-x" onclick="document.getElementById('acImportModal').remove()">&times;</button>
            </div>
            <div style="padding:14px;overflow-y:auto;flex:1">
              <div style="display:flex;gap:12px;align-items:center;margin-bottom:12px">
                <label style="font-size:12px;font-weight:600;color:var(--text2)">Approved By:</label>
                <input id="acImpApprovedBy" value="${_escHtml(approvedBy)}" style="flex:1;padding:4px 8px;border:1px solid var(--s3);border-radius:4px;background:var(--s1);color:var(--text);font-size:13px">
              </div>
              <div style="font-size:11px;color:var(--text3);margin-bottom:8px">Source: ${_escHtml(filename)} · ${parsed.length} rows found</div>
              <div style="overflow-x:auto">
                <table style="width:100%;border-collapse:collapse">
                  <thead><tr style="background:var(--s2);font-size:10px;text-transform:uppercase;color:var(--text3)">
                    <th style="padding:4px 6px;width:30px"></th>
                    <th style="padding:4px 6px;text-align:left">Building</th>
                    <th style="padding:4px 6px;text-align:left">Equipment</th>
                    <th style="padding:4px 6px;text-align:left">Proposed Change</th>
                    <th style="padding:4px 6px;text-align:left">Existing State</th>
                    <th style="padding:4px 6px;text-align:left">Status</th>
                    <th style="padding:4px 6px;text-align:left">Completed</th>
                  </tr></thead>
                  <tbody>${previewRows}</tbody>
                </table>
              </div>
            </div>
            <div style="padding:14px;border-top:1px solid var(--border);display:flex;justify-content:flex-end;gap:8px">
              <button class="btn btn-ghost" onclick="document.getElementById('acImportModal').remove()">Cancel</button>
              <button class="btn btn-em" onclick="_acDoImport(${projId})">Import Selected</button>
            </div>
          </div>`;

  window._acImportParsed = parsed;
  window._acImportFilename = filename;
  document.body.appendChild(modal);
}

function _acDoImport(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  p.approvedChanges = p.approvedChanges || [];

  const approvedBy = (document.getElementById('acImpApprovedBy')?.value || '').trim();
  const checks = document.querySelectorAll('.ac-imp-cb:checked');
  const indices = Array.from(checks).map((cb) => parseInt(cb.dataset.idx));
  const parsed = window._acImportParsed || [];
  const filename = window._acImportFilename || '';

  let added = 0;
  indices.forEach((i) => {
    const r = parsed[i];
    if (!r) return;
    p.approvedChanges.push({
      id: Date.now() + added,
      building: r.building,
      equipment: r.equipment,
      proposedChange: r.proposedChange,
      existingState: r.existingState,
      approvalStatus: r.approvalStatus || 'Pending',
      completedDate: r.completedDate || '',
      approvedBy: approvedBy,
      source: filename,
      importedAt: new Date().toISOString(),
    });
    added++;
  });

  sset('en_projects', projects);
  document.getElementById('acImportModal').remove();
  delete window._acImportParsed;
  delete window._acImportFilename;
  _renderDocsApproved(document.getElementById('ptab-docs-body-' + projId), projId);
  showToast(added + ' change' + (added !== 1 ? 's' : '') + ' imported');
}

function _acImportFromSaved(projId) {
  const allBills = sget('en_pdf_bills', []) || [];
  const projBills = allBills.filter((b) => b.projId === projId || !b.projId);
  const spreadsheets = projBills.filter((b) => {
    const name = (b.fileName || b.name || '').toLowerCase();
    return name.endsWith('.xlsx') || name.endsWith('.xls') || name.endsWith('.csv');
  });
  if (!spreadsheets.length) {
    showToast('No spreadsheet files saved to this project. Use "Import from File" to upload directly.');
    return;
  }
  let existing = document.getElementById('acSavedDocsModal');
  if (existing) existing.remove();
  const modal = document.createElement('div');
  modal.id = 'acSavedDocsModal';
  modal.className = 'modal-bg open';
  const listHTML = spreadsheets
    .map((b) => {
      const name = b.fileName || b.name || 'Unknown';
      return `<div style="padding:8px 12px;cursor:pointer;border-bottom:1px solid var(--s2);font-size:13px" onmouseover="this.style.background='var(--s2)'" onmouseout="this.style.background=''" data-bill-id="${_escHtml(String(b.id))}" onclick="_acLoadSavedDoc(${projId},this.dataset.billId)">${_escHtml(name)}</div>`;
    })
    .join('');
  modal.innerHTML = `
          <div class="modal" style="max-width:400px">
            <div class="modal-hdr">
              <span class="modal-title">Select Document</span>
              <button class="modal-x" onclick="document.getElementById('acSavedDocsModal').remove()">&times;</button>
            </div>
            <div style="padding:14px">
              <div style="font-size:12px;color:var(--text3);margin-bottom:8px">${spreadsheets.length} spreadsheet(s) found</div>
              ${listHTML}
            </div>
          </div>`;
  document.body.appendChild(modal);
}

async function _acLoadSavedDoc(projId, billId) {
  document.getElementById('acSavedDocsModal')?.remove();
  const allBills = sget('en_pdf_bills', []) || [];
  const bill = allBills.find((b) => String(b.id) === String(billId));
  if (!bill || !bill.pdfData) {
    showToast('Could not load document data');
    return;
  }
  try {
    await chLoadLib('xlsx'); // Matt 2026-11-19 d184cc83: load on first use
    const binary = atob(bill.pdfData.split(',').pop());
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const wb = XLSX.read(bytes, { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    _acProcessImport(projId, rows, bill.fileName || bill.name || 'Saved Document');
  } catch (err) {
    showToast('Could not parse document: ' + err.message);
  }
}

function renderMeetingsList(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  p.meetings = p.meetings || [];
  p.recurringMeetings = p.recurringMeetings || [];
  const el = document.getElementById('mtg-list-' + projId);
  if (!el) return;
  let mtgs = [...p.meetings].sort((a, b) => new Date(b.date) - new Date(a.date));
  if (_mtgFilter !== 'all') mtgs = mtgs.filter((m) => m.type === _mtgFilter);
  // Show recurring info
  const recurEl = document.getElementById('mtg-recur-info-' + projId);
  if (recurEl) {
    const active = p.recurringMeetings.filter((r) => r.active);
    if (active.length) {
      const nths = ['', '1st', '2nd', '3rd', '4th'];
      const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      recurEl.innerHTML = active
        .map(
          (r) =>
            `<div style="font-size:12px;color:var(--text2);padding:6px 10px;background:var(--s2);border:1px solid var(--border);border-radius:6px;margin-bottom:4px">🔄 Every ${nths[r.nthWeek]} ${dayNames[r.weekday]} at ${r.time} · Auto-generates ${r.autoGenerateDaysBefore} days before</div>`,
        )
        .join('');
    } else recurEl.innerHTML = '';
  }
  // Saved reports from en_report_history
  let reportRows = '';
  if (_mtgFilter === 'all' || _mtgFilter === 'report') {
    const rptHistory = DB.get('en_report_history', []);
    const projReports = rptHistory.filter((h) => String(h.projectId) === String(projId));
    reportRows = projReports
      .map((r) => {
        const d = new Date(r.savedAt);
        const ds = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const ts = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
        return `<div class="mtg-row" onclick="reopenReport('${r.id}')">
            <span class="mtg-date">${ds}</span>
            <span class="mtg-badge" style="background:var(--accent-dim);color:var(--accent)">Report</span>
            <span class="mtg-title">${reportHistoryLabel({ type: r.type, period: r.period || '' })} · ${ts}</span>
            <div class="mtg-actions" onclick="event.stopPropagation()">
              <button class="btn btn-ghost btn-sm" onclick="reopenReport('${r.id}')" title="Open this saved report">Open</button>
              <button class="btn btn-ghost btn-sm" onclick="reexportReport('${r.id}','word')" title="Download Word">Word</button>
              <button class="btn btn-ghost btn-sm" onclick="reexportReport('${r.id}','pdf')" title="Download PDF">PDF</button>
              <button class="btn btn-ghost btn-sm" onclick="deleteReport('${r.id}');renderMeetingsList(${projId})" title="Delete this saved report (asks you to confirm first)" style="color:var(--warn)">Delete</button>
            </div>
          </div>`;
      })
      .join('');
  }

  if (!mtgs.length && !reportRows) {
    el.innerHTML =
      '<div style="text-align:center;color:var(--text3);padding:40px;font-size:13px">No meetings yet. Click "+ New Agenda" to create one.</div>';
    return;
  }
  el.innerHTML =
    mtgs
      .map((m) => {
        const d = new Date(m.date);
        const ds = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const badge = m.type === 'agenda' ? 'mtg-badge-agenda' : 'mtg-badge-minutes';
        const label = m.type === 'agenda' ? 'Agenda' : 'Minutes';
        return `<div class="mtg-row" onclick="openMeetingEditor(${projId},${m.id})">
            <span class="mtg-date">${ds}</span>
            <span class="mtg-badge ${badge}">${label}</span>
            <span class="mtg-title">${_escHtml(m.projectNickname || '')} — ${_escHtml(m.sectionHeading || '')}</span>
            <div class="mtg-actions" onclick="event.stopPropagation()">
              <button class="btn btn-ghost btn-sm" onclick="meetingFileById(${projId},${m.id},'word')" title="Download Word">Word</button>
              <button class="btn btn-ghost btn-sm" onclick="meetingFileById(${projId},${m.id},'pdf')" title="Download PDF">PDF</button>
              ${m.type === 'agenda' ? `<button class="btn btn-ghost btn-sm" onclick="convertToMinutesById(${projId},${m.id})" title="Convert this agenda to minutes">To Minutes</button>` : ''}
              <button class="btn btn-ghost btn-sm" onclick="deleteMeeting(${projId},${m.id})" title="Delete this meeting (asks you to confirm first)" style="color:var(--warn)">Delete</button>
            </div>
          </div>`;
      })
      .join('') + reportRows;
}

function openMeetingEditor(projId, meetingId) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  p.meetings = p.meetings || [];
  const tmpl = getDefaultTemplate();
  _editingMeetingProjId = projId;
  if (meetingId) {
    _editingMeeting = JSON.parse(JSON.stringify(p.meetings.find((m) => m.id === meetingId)));
    if (!_editingMeeting) return;
  } else {
    let now = new Date();
    now.setMinutes(0);
    now.setSeconds(0);
    // Auto-populate date from recurring schedule
    const _recur = (p.recurringMeetings || []).find((r) => r.active);
    if (_recur && typeof getNthWeekdayOfMonth === 'function') {
      for (let offset = 0; offset < 3; offset++) {
        const checkDate = new Date(now.getFullYear(), now.getMonth() + offset, 1);
        const meetDate = getNthWeekdayOfMonth(
          checkDate.getFullYear(),
          checkDate.getMonth(),
          _recur.nthWeek,
          _recur.weekday,
        );
        if (meetDate && meetDate >= new Date()) {
          const dateStr = localISODate(meetDate);
          const exists = (p.meetings || []).some(
            (m) => m.type === 'agenda' && m.date && m.date.slice(0, 10) === dateStr,
          );
          if (!exists) {
            meetDate.setHours(parseInt(_recur.time?.split(':')[0]) || 9, parseInt(_recur.time?.split(':')[1]) || 0);
            now = meetDate;
            break;
          }
        }
      }
    }
    _editingMeeting = {
      id: Date.now(),
      type: 'agenda',
      linkedAgendaId: null,
      date: localISODateTime(now),
      projectNickname: p.client || p.name || '',
      contactTables: [
        { label: 'Control Service Company Key Contacts', contacts: JSON.parse(JSON.stringify(tmpl.cscContacts)) },
        {
          label: (p.client || p.name || 'Project') + ' Key Contacts',
          contacts: (p.contacts || []).map((c) => ({
            name: ((c.title ? c.title + ' ' : '') + c.first + ' ' + c.last).trim(),
            phone: c.phone || '',
            email: c.email || '',
          })),
        },
      ],
      sectionHeading: tmpl.sectionHeading,
      topics: JSON.parse(
        JSON.stringify(tmpl.defaultTopics || [{ text: tmpl.defaultEndTopic || 'Questions?', subItems: [] }]),
      ),
      history: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    // Carry forward topics from previous meeting if enabled
    if (_recur && _recur.carryForward) {
      const lastAgenda = (p.meetings || [])
        .filter((m) => m.type === 'agenda')
        .sort((a, b) => new Date(b.date) - new Date(a.date))[0];
      if (lastAgenda && lastAgenda.topics) _editingMeeting.topics = JSON.parse(JSON.stringify(lastAgenda.topics));
    }
  }
  document.getElementById('meetingModalTitle').textContent = meetingId
    ? `Edit Meeting ${_editingMeeting.type === 'agenda' ? 'Agenda' : 'Minutes'}`
    : 'New Meeting Agenda';
  document.getElementById('mtgConvertBtn').style.display = _editingMeeting.type === 'agenda' && meetingId ? '' : 'none';
  _mtgInitial = null; // the next draw records what the form shows at open
  renderMeetingEditorBody();
  document.getElementById('meetingModal').classList.add('open');
  // Trigger PDF preview after modal opens
  setTimeout(mtgSchedulePreview, 300);
}

function renderMeetingEditorBody() {
  const m = _editingMeeting;
  if (!m) return;
  const body = document.getElementById('meetingModalBody');
  let h = '';
  // Header section
  h += `<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px">
          <div class="fg"><label class="fl">Project Nickname</label><input class="fi" id="mtg-nickname" value="${_escHtml(m.projectNickname)}" oninput="mtgSchedulePreview()"></div>
          <div class="fg"><label class="fl">Document Type</label>
            <div style="display:flex;gap:4px;margin-top:4px">
              <button class="ptpill ${m.type === 'agenda' ? 'sel' : ''}" onclick="_editingMeeting.type='agenda';renderMeetingEditorBody()">Agenda</button>
              <button class="ptpill ${m.type === 'minutes' ? 'sel' : ''}" onclick="_editingMeeting.type='minutes';renderMeetingEditorBody()">Minutes</button>
            </div>
          </div>
          <div class="fg"><label class="fl">Meeting Date & Time</label><input class="fi" type="datetime-local" id="mtg-date" value="${m.date}" oninput="mtgSchedulePreview()"></div>
          <div class="fg"><label class="fl">Section Heading</label><input class="fi" id="mtg-heading" value="${_escHtml(m.sectionHeading)}" oninput="mtgSchedulePreview()"></div>
        </div>`;
  // Recurring schedule section
  const _p = projects.find((x) => x.id === _editingMeetingProjId);
  const tmpl = getDefaultTemplate();
  const _recur = (_p?.recurringMeetings || []).find((r) => r.active) || null;
  const _nths = ['', '1st', '2nd', '3rd', '4th'];
  const _dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  h += `<div style="border:1px solid var(--border);border-radius:8px;padding:10px;margin-bottom:16px;background:var(--s1)">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;font-weight:600">
            <input type="checkbox" id="mtg-recur-toggle" ${_recur ? 'checked' : ''} onchange="mtgToggleRecurring(this.checked)"> Make this a recurring meeting
          </label>
          <div id="mtg-recur-fields" style="display:${_recur ? '' : 'none'};margin-top:10px">
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px">
              <span>Every</span>
              <select class="fs" id="mtg-recur-nth" style="width:70px">${_nths
                .slice(1)
                .map(
                  (n, i) =>
                    `<option value="${i + 1}" ${_recur && _recur.nthWeek === i + 1 ? 'selected' : ''}>${n}</option>`,
                )
                .join('')}</select>
              <select class="fs" id="mtg-recur-day" style="width:110px">${_dayNames.map((d, i) => `<option value="${i}" ${_recur && _recur.weekday === i ? 'selected' : ''}>${d}</option>`).join('')}</select>
              <span>at</span>
              <input class="fi" type="time" id="mtg-recur-time" style="width:100px" value="${_recur?.time || '09:00'}">
              <span style="margin-left:12px">Auto-generate</span>
              <input class="fi" type="number" id="mtg-recur-days" style="width:50px" min="1" max="30" value="${_recur?.autoGenerateDaysBefore || 7}">
              <span>days before</span>
            </div>
          </div>
        </div>`;
  // Contact tables
  h += `<div style="font-size:13px;font-weight:700;margin-bottom:8px">Contact Tables</div>`;
  m.contactTables.forEach((ct, ti) => {
    h += `<div class="mtg-contact-tbl" style="border:1px solid var(--border);border-radius:8px;padding:10px;margin-bottom:10px">
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
              <input class="fi" style="flex:1;font-weight:700;font-style:italic" value="${_escHtml(ct.label)}" onchange="mtgUpdateCtLabel(${ti},this.value)">
              ${ti >= 2 ? `<button class="btn btn-ghost btn-sm" onclick="mtgRemoveContactTable(${ti})" style="color:var(--warn)">✕</button>` : ''}
            </div>
            <div class="mtg-contact-hdr"><span>Name</span><span>Mobile Phone</span><span>E-mail</span><span style="width:28px"></span></div>`;
    // Build picker source
    const _projContacts = _p?.contacts || [];
    const _tmplContacts = tmpl.cscContacts || [];
    const _pickerSrc = ti === 0 ? _tmplContacts : _projContacts;

    ct.contacts.forEach((c, ci) => {
      const pickerHtml = _pickerSrc.length
        ? `<select class="fs" style="width:auto;min-width:44px;flex-shrink:0;padding:4px" onchange="mtgPickContact(${ti},${ci},this.value,${ti === 0})"><option value="">📋</option>${_pickerSrc
            .map((pc, pci) => {
              const pcName = pc.name || ((pc.first || '') + (pc.last ? ' ' + pc.last : '')).trim() || 'Contact';
              return '<option value="' + pci + '">' + _escHtml(pcName) + '</option>';
            })
            .join('')}</select>`
        : '';
      h += `<div class="mtg-contact-row">
              <div style="display:flex;gap:4px;flex:1">${pickerHtml}<input class="fi" style="flex:1" value="${_escHtml(c.name)}" onchange="mtgUpdateContact(${ti},${ci},'name',this.value)"></div>
              <input class="fi" value="${_escHtml(c.phone)}" onchange="mtgUpdateContact(${ti},${ci},'phone',this.value)">
              <input class="fi" value="${_escHtml(c.email)}" onchange="mtgUpdateContact(${ti},${ci},'email',this.value)">
              <button class="btn btn-ghost btn-sm" onclick="mtgRemoveContact(${ti},${ci})" style="color:var(--warn)">✕</button>
            </div>`;
    });
    h += `<button class="btn btn-ghost btn-sm" style="margin-top:4px" onclick="mtgAddContact(${ti})">+ Contact</button></div>`;
  });
  h += `<button class="btn btn-ghost btn-sm" style="margin-bottom:16px" onclick="mtgAddContactTable()">+ Add Contact Table</button>`;
  // Topics
  h += `<div style="font-size:13px;font-weight:700;margin-bottom:8px">Topics</div>`;
  m.topics.forEach((t, ti) => {
    const isLast = t.text.trim().toLowerCase() === 'questions?';
    h += `<div class="mtg-topic-item">
            <div class="mtg-topic-num">${ti + 1}.</div>
            <div class="mtg-topic-body">
              <div style="display:flex;gap:6px;align-items:center">
                <input class="fi" style="flex:1" value="${_escHtml(t.text)}" onchange="mtgUpdateTopic(${ti},this.value)" ${isLast ? 'readonly' : ''}>
                <div style="display:flex;gap:2px">
                  ${ti > 0 && !isLast ? `<button class="btn btn-ghost btn-sm" onclick="mtgMoveTopic(${ti},-1)">▲</button>` : ''}
                  ${ti < m.topics.length - 2 ? `<button class="btn btn-ghost btn-sm" onclick="mtgMoveTopic(${ti},1)">▼</button>` : ''}
                  ${!isLast ? `<button class="btn btn-ghost btn-sm" style="color:var(--warn)" onclick="mtgRemoveTopic(${ti})">✕</button>` : ''}
                </div>
              </div>`;
    // Sub-items
    t.subItems.forEach((si, sii) => {
      h += `<div class="mtg-sub-item">
              <span class="mtg-sub-letter">${String.fromCharCode(97 + sii)}.</span>
              <input class="fi" style="flex:1" value="${_escHtml(si)}" onchange="mtgUpdateSubItem(${ti},${sii},this.value)">
              <button class="btn btn-ghost btn-sm" style="color:var(--warn)" onclick="mtgRemoveSubItem(${ti},${sii})">✕</button>
            </div>`;
    });
    if (!isLast)
      h += `<button class="btn btn-ghost btn-sm" style="margin-top:4px;font-size:11px" onclick="mtgAddSubItem(${ti})">+ Sub-item</button>`;
    h += `</div></div>`;
  });
  h += `<button class="btn btn-ghost btn-sm" onclick="mtgAddTopic()">+ Add Topic</button>`;
  // Keep what the user typed: read the header and schedule boxes before the redraw, put them back after it.
  // The "initial" form values are taken only on the first draw after open (openMeetingEditor sets _mtgInitial null).
  const typed = _mtgInitial ? _mtgReadForm() : null;
  body.innerHTML = h;
  if (!_mtgInitial) _mtgRecordInitial();
  else if (typed) _mtgWriteForm(typed);
  mtgSchedulePreview();
}

// What the editor form shows right after it is drawn. saveMeeting writes only the fields whose form value
// differs from this (backlog 191c5db9): an untouched field keeps its stored value and type.
let _mtgInitial = null;
const _MTG_FORM_IDS = ['mtg-nickname', 'mtg-date', 'mtg-heading', 'mtg-recur-nth', 'mtg-recur-day', 'mtg-recur-time', 'mtg-recur-days'];
function _mtgReadForm() {
  const form = { values: {}, recurChecked: null };
  _MTG_FORM_IDS.forEach((id) => {
    const el = document.getElementById(id);
    if (el) form.values[id] = el.value;
  });
  const tog = document.getElementById('mtg-recur-toggle');
  if (tog) form.recurChecked = tog.checked;
  return form;
}
function _mtgWriteForm(form) {
  Object.keys(form.values).forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = form.values[id];
  });
  const tog = document.getElementById('mtg-recur-toggle');
  if (tog && form.recurChecked !== null) {
    tog.checked = form.recurChecked;
    mtgToggleRecurring(tog.checked);
  }
}
function _mtgRecordInitial() {
  const val = (id) => {
    const el = document.getElementById(id);
    return el ? el.value : null;
  };
  const tog = document.getElementById('mtg-recur-toggle');
  _mtgInitial = {
    nickname: val('mtg-nickname'),
    date: val('mtg-date'),
    heading: val('mtg-heading'),
    recurChecked: !!(tog && tog.checked),
    nth: val('mtg-recur-nth'),
    day: val('mtg-recur-day'),
    time: val('mtg-recur-time'),
    days: val('mtg-recur-days'),
  };
}

// The recurring schedule record the form edits: the active one the form showed, else the first, else a new one.
function _mtgSaveRecurring(p) {
  const init = _mtgInitial || {};
  const tog = document.getElementById('mtg-recur-toggle');
  if (!tog) return false;
  if (!tog.checked) {
    // Nothing to switch off when the form opened with the box clear
    if (!init.recurChecked || !Array.isArray(p.recurringMeetings)) return false;
    p.recurringMeetings.forEach((r) => (r.active = false));
    return true;
  }
  p.recurringMeetings = p.recurringMeetings || [];
  const activeIdx = p.recurringMeetings.findIndex((r) => r.active);
  const target = p.recurringMeetings[activeIdx >= 0 ? activeIdx : 0] || null;
  const formVals = {
    nthWeek: parseInt(document.getElementById('mtg-recur-nth')?.value),
    weekday: parseInt(document.getElementById('mtg-recur-day')?.value),
    time: document.getElementById('mtg-recur-time')?.value,
    autoGenerateDaysBefore: parseInt(document.getElementById('mtg-recur-days')?.value),
  };
  const initVals = {
    nthWeek: init.nth,
    weekday: init.day,
    time: init.time,
    autoGenerateDaysBefore: init.days,
  };
  const rawNow = {
    nthWeek: document.getElementById('mtg-recur-nth')?.value,
    weekday: document.getElementById('mtg-recur-day')?.value,
    time: document.getElementById('mtg-recur-time')?.value,
    autoGenerateDaysBefore: document.getElementById('mtg-recur-days')?.value,
  };
  const rec = target || {
    id: Date.now(),
    pattern: 'nthWeekday',
    timezone: 'America/Chicago',
    carryForward: false,
  };
  // Turning the schedule on writes the four values the form showed; later Saves write only what changed.
  const turnedOn = !init.recurChecked;
  let changed = false;
  Object.keys(formVals).forEach((k) => {
    if (!turnedOn && rawNow[k] === initVals[k]) return;
    const v = formVals[k];
    if (k === 'time' ? !v : !Number.isFinite(v)) return; // a blank or invalid box keeps the stored value
    if (rec[k] !== v) {
      rec[k] = v;
      changed = true;
    }
  });
  if (rec.active !== true) {
    rec.active = true;
    changed = true;
  }
  if (!target) p.recurringMeetings.push(rec);
  return changed || !target;
}

// Contact table helpers
function mtgUpdateCtLabel(ti, v) {
  _editingMeeting.contactTables[ti].label = v;
  mtgSchedulePreview();
}
function mtgUpdateContact(ti, ci, f, v) {
  _editingMeeting.contactTables[ti].contacts[ci][f] = v;
  mtgSchedulePreview();
}
function mtgAddContact(ti) {
  _editingMeeting.contactTables[ti].contacts.push({ name: '', phone: '', email: '' });
  renderMeetingEditorBody();
}
function mtgRemoveContact(ti, ci) {
  _editingMeeting.contactTables[ti].contacts.splice(ci, 1);
  renderMeetingEditorBody();
}
function mtgAddContactTable() {
  _editingMeeting.contactTables.push({
    label: 'Additional Contacts',
    contacts: [{ name: '', phone: '', email: '' }],
  });
  renderMeetingEditorBody();
}
function mtgRemoveContactTable(ti) {
  _editingMeeting.contactTables.splice(ti, 1);
  renderMeetingEditorBody();
}
function mtgPickContact(tableIdx, contactIdx, pickerValue, isCsc) {
  if (pickerValue === '' || pickerValue === undefined) return;
  const idx = parseInt(pickerValue);
  const p = projects.find((x) => x.id === _editingMeetingProjId);
  const tmpl = getDefaultTemplate();
  const src = isCsc ? (tmpl.cscContacts || [])[idx] : (p?.contacts || [])[idx];
  if (!src) return;
  const ct = _editingMeeting.contactTables[tableIdx];
  if (!ct || !ct.contacts[contactIdx]) return;
  const name =
    src.name || ((src.title ? src.title + ' ' : '') + (src.first || '') + (src.last ? ' ' + src.last : '')).trim();
  ct.contacts[contactIdx].name = name;
  ct.contacts[contactIdx].phone = src.phone || '';
  ct.contacts[contactIdx].email = src.email || '';
  renderMeetingEditorBody();
}

// Topic helpers
function mtgUpdateTopic(ti, v) {
  _editingMeeting.topics[ti].text = v;
  mtgSchedulePreview();
}
function mtgUpdateSubItem(ti, si, v) {
  _editingMeeting.topics[ti].subItems[si] = v;
  mtgSchedulePreview();
}
function mtgAddSubItem(ti) {
  _editingMeeting.topics[ti].subItems.push('');
  renderMeetingEditorBody();
}
function mtgRemoveSubItem(ti, si) {
  _editingMeeting.topics[ti].subItems.splice(si, 1);
  renderMeetingEditorBody();
}
function mtgAddTopic() {
  const q = _editingMeeting.topics.findIndex((t) => t.text.trim().toLowerCase() === 'questions?');
  const newT = { text: '', subItems: [''] };
  if (q >= 0) _editingMeeting.topics.splice(q, 0, newT);
  else _editingMeeting.topics.push(newT);
  renderMeetingEditorBody();
}
function mtgMoveTopic(ti, dir) {
  const arr = _editingMeeting.topics;
  const ni = ti + dir;
  if (ni < 0 || ni >= arr.length) return;
  [arr[ti], arr[ni]] = [arr[ni], arr[ti]];
  renderMeetingEditorBody();
}
function mtgRemoveTopic(ti) {
  _editingMeeting.topics.splice(ti, 1);
  renderMeetingEditorBody();
}

function mtgToggleRecurring(checked) {
  const el = document.getElementById('mtg-recur-fields');
  if (el) el.style.display = checked ? '' : 'none';
}

let _mtgPreviewTimer = null;
let _mtgPreviewUrl = null;
function mtgSchedulePreview() {
  clearTimeout(_mtgPreviewTimer);
  _mtgPreviewTimer = setTimeout(mtgRenderPreview, 500);
}

async function mtgRenderPreview() {
  if (!_editingMeeting) return;
  const frame = document.getElementById('mtgPreviewFrame');
  if (!frame) return;
  try {
    await chLoadLib('jspdf'); // Matt 2026-11-19 d184cc83: load on first use (buildMeetingPDF stays synchronous)
    const nick = document.getElementById('mtg-nickname');
    if (nick) _editingMeeting.projectNickname = nick.value;
    const dt = document.getElementById('mtg-date');
    if (dt) _editingMeeting.date = dt.value;
    const hd = document.getElementById('mtg-heading');
    if (hd) _editingMeeting.sectionHeading = hd.value;
    const doc = buildMeetingPDF(_editingMeeting, true);
    if (doc) {
      // blob: URL, not data: (the page CSP frame-src allows 'self' blob: only). Revoke the previous one.
      const prev = _mtgPreviewUrl;
      _mtgPreviewUrl = URL.createObjectURL(doc.output('blob'));
      frame.src = _mtgPreviewUrl;
      if (prev) URL.revokeObjectURL(prev);
    }
  } catch (e) {
    console.warn('Meeting preview error:', e);
  }
}

function closeMeetingModal() {
  clearTimeout(_mtgPreviewTimer);
  if (_mtgPreviewUrl) {
    URL.revokeObjectURL(_mtgPreviewUrl);
    _mtgPreviewUrl = null;
  }
  document.getElementById('meetingModal').classList.remove('open');
  _editingMeeting = null;
  _editingMeetingProjId = null;
  _mtgInitial = null;
}

function saveMeeting() {
  if (!_editingMeeting || !_editingMeetingProjId) return;
  // Sync fields from inputs. Only a field the user changed is written (backlog 191c5db9): a stored date the box could not show stays.
  const init = _mtgInitial || {};
  const nick = document.getElementById('mtg-nickname');
  if (nick && nick.value !== init.nickname) _editingMeeting.projectNickname = nick.value;
  const dt = document.getElementById('mtg-date');
  if (dt && dt.value !== init.date) _editingMeeting.date = dt.value;
  const hd = document.getElementById('mtg-heading');
  if (hd && hd.value !== init.heading) _editingMeeting.sectionHeading = hd.value;
  _editingMeeting.updatedAt = new Date().toISOString();
  // History snapshot
  _editingMeeting.history = _editingMeeting.history || [];
  const isNew = !projects
    .find((x) => x.id === _editingMeetingProjId)
    ?.meetings?.find((m) => m.id === _editingMeeting.id);
  const snap = JSON.parse(JSON.stringify(_editingMeeting));
  delete snap.history;
  _editingMeeting.history.push({
    timestamp: new Date().toISOString(),
    action: isNew ? 'created' : 'edited',
    snapshot: snap,
  });
  if (_editingMeeting.history.length > 20) _editingMeeting.history = _editingMeeting.history.slice(-20);
  // Save to project
  const p = projects.find((x) => x.id === _editingMeetingProjId);
  if (!p) return;
  p.meetings = p.meetings || [];
  const idx = p.meetings.findIndex((m) => m.id === _editingMeeting.id);
  if (idx >= 0) p.meetings[idx] = _editingMeeting;
  else {
    _editingMeeting.createdAt = new Date().toISOString();
    p.meetings.push(_editingMeeting);
  }
  sset('en_projects', projects);
  // Save recurring schedule if configured in editor (only the fields the user changed)
  if (_mtgSaveRecurring(p)) sset('en_projects', projects);
  // Create task for this meeting
  if (isNew) createMeetingTask(p, _editingMeeting);
  renderMeetingsList(_editingMeetingProjId);
  showToast('Meeting saved ✓');
  closeMeetingModal();
}

function createMeetingTask(p, m) {
  tasks = sget('en_tasks', []);
  const exists = tasks.some(
    (t) =>
      t.text &&
      t.text.includes('Meeting:') &&
      t.text.includes(m.projectNickname) &&
      t.due === (m.date || '').split('T')[0],
  );
  if (exists) return;
  tasks.push({
    id: stableNumericId('task', p.id, m.id),
    text: `Meeting: ${m.projectNickname} — ${m.type === 'agenda' ? 'Agenda' : 'Minutes'}`,
    due: (m.date || '').split('T')[0],
    projId: p.id,
    pri: 'normal',
    done: false,
  });
  sset('en_tasks', tasks);
}

async function deleteMeeting(projId, meetingId) {
  if (!(await confirmAsync('Delete this meeting?'))) return;
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  p.meetings = (p.meetings || []).filter((m) => m.id !== meetingId);
  sset('en_projects', projects);
  // The task made for this meeting (createMeetingTask) has the id stableNumericId('task', project id, meeting id): remove that one task.
  const _taskId = stableNumericId('task', p.id, meetingId);
  tasks = sget('en_tasks', []);
  if (tasks.some((t) => t.id === _taskId)) {
    tasks = tasks.filter((t) => t.id !== _taskId);
    sset('en_tasks', tasks);
    if (typeof renderUpcomingTasks === 'function') {
      renderUpcomingTasks();
      buildHomeCal();
      buildWeekStrip();
      updateHomeStats();
    }
  }
  renderMeetingsList(projId);
  showToast('Meeting deleted');
}

function convertToMinutes() {
  if (!_editingMeeting || _editingMeeting.type !== 'agenda') return;
  // Sync fields first
  const nick = document.getElementById('mtg-nickname');
  if (nick) _editingMeeting.projectNickname = nick.value;
  const dt = document.getElementById('mtg-date');
  if (dt) _editingMeeting.date = dt.value;
  const hd = document.getElementById('mtg-heading');
  if (hd) _editingMeeting.sectionHeading = hd.value;
  // Save original agenda first (saveMeeting closes the editor, so keep the project and agenda ids)
  const _projId = _editingMeetingProjId;
  const _agendaId = _editingMeeting.id;
  saveMeeting();
  // Create minutes copy of the agenda that was open
  const p = projects.find((x) => x.id === _projId);
  if (!p) return;
  const src = p.meetings.find((m) => m.id === _agendaId);
  if (!src) return;
  const minutes = JSON.parse(JSON.stringify(src));
  minutes.id = Date.now();
  minutes.type = 'minutes';
  minutes.linkedAgendaId = src.id;
  minutes.history = [{ timestamp: new Date().toISOString(), action: 'converted_from_agenda', snapshot: null }];
  minutes.createdAt = new Date().toISOString();
  minutes.updatedAt = new Date().toISOString();
  p.meetings.push(minutes);
  sset('en_projects', projects);
  createMeetingTask(p, minutes);
  showToast('Minutes created from agenda ✓');
  renderMeetingsList(_projId);
  openMeetingEditor(_projId, minutes.id);
}

function convertToMinutesById(projId, meetingId) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  const agenda = (p.meetings || []).find((m) => m.id === meetingId);
  if (!agenda || agenda.type !== 'agenda') return;
  const minutes = JSON.parse(JSON.stringify(agenda));
  minutes.id = Date.now();
  minutes.type = 'minutes';
  minutes.linkedAgendaId = agenda.id;
  minutes.history = [{ timestamp: new Date().toISOString(), action: 'converted_from_agenda', snapshot: null }];
  minutes.createdAt = new Date().toISOString();
  minutes.updatedAt = new Date().toISOString();
  p.meetings.push(minutes);
  sset('en_projects', projects);
  createMeetingTask(p, minutes);
  renderMeetingsList(projId);
  showToast('Minutes created from agenda ✓');
  openMeetingEditor(projId, minutes.id);
}

function showMeetingHistory() {
  if (!_editingMeeting) return;
  const hist = _editingMeeting.history || [];
  const body = document.getElementById('mtgHistoryBody');
  if (!hist.length) {
    body.innerHTML = '<div style="text-align:center;color:var(--text3);padding:30px">No history yet.</div>';
  } else {
    body.innerHTML = hist
      .slice()
      .reverse()
      .map((h) => {
        const d = new Date(h.timestamp);
        return `<div class="mtg-hist-item">
              <div><span style="font-weight:600">${h.action}</span><span style="color:var(--text3);margin-left:8px">${d.toLocaleDateString()} ${d.toLocaleTimeString()}</span></div>
            </div>`;
      })
      .join('');
  }
  document.getElementById('mtgHistoryModal').classList.add('open');
}

function closeRecurringModal() {
  document.getElementById('recurringModal').classList.remove('open');
}

function saveRecurring() {
  const projId = parseInt(document.getElementById('recur-projId').value);
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  p.recurringMeetings = p.recurringMeetings || [];
  const r = {
    id: parseInt(document.getElementById('recur-id').value) || Date.now(),
    pattern: 'nthWeekday',
    nthWeek: parseInt(document.getElementById('recur-nth').value),
    weekday: parseInt(document.getElementById('recur-day').value),
    time: document.getElementById('recur-time').value,
    timezone: 'America/Chicago',
    autoGenerateDaysBefore: parseInt(document.getElementById('recur-days').value) || 7,
    active: document.getElementById('recur-active').checked,
    carryForward: document.getElementById('recur-carry').checked,
  };
  const idx = p.recurringMeetings.findIndex((x) => x.id === r.id);
  if (idx >= 0) p.recurringMeetings[idx] = r;
  else p.recurringMeetings.push(r);
  sset('en_projects', projects);
  closeRecurringModal();
  renderMeetingsList(projId);
  showToast('Recurring schedule saved ✓');
}

function getNthWeekdayOfMonth(year, month, nth, weekday) {
  let count = 0;
  for (let day = 1; day <= 31; day++) {
    const d = new Date(year, month, day);
    if (d.getMonth() !== month) break;
    if (d.getDay() === weekday) {
      count++;
      if (count === nth) return d;
    }
  }
  return null;
}

// The ONE id rule for records the app generates on its own (recurring-meeting
// agendas and their tasks): a number computed from the inputs, so two browsers
// that generate the same record make the same id and the sync merge sees one
// record, not two. Never Date.now(). Two 32-bit FNV-1a hashes of the joined
// parts, combined below 2^52 (a safe integer; the ids are used unquoted in
// onclick handlers like the Date.now() ids of hand-made records).
function stableNumericId() {
  const s = Array.prototype.join.call(arguments, '|');
  let h1 = 0x811c9dc5;
  let h2 = 0x050c5d1f;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x01000193) >>> 0;
  }
  return h1 * 0x100000 + (h2 >>> 12);
}

function checkRecurringMeetings() {
  const now = new Date();
  let generated = 0;
  projects.forEach((p) => {
    (p.recurringMeetings || []).forEach((rm) => {
      if (!rm.active) return;
      for (let mOff = 0; mOff <= 2; mOff++) {
        const y = now.getFullYear();
        const m = now.getMonth() + mOff;
        const meetDate = getNthWeekdayOfMonth(y, m, rm.nthWeek, rm.weekday);
        if (!meetDate) continue;
        const [hh, mm] = (rm.time || '09:00').split(':');
        meetDate.setHours(parseInt(hh) || 9, parseInt(mm) || 0, 0, 0);
        const generateBy = new Date(meetDate);
        generateBy.setDate(generateBy.getDate() - (rm.autoGenerateDaysBefore || 7));
        if (now >= generateBy && now <= meetDate) {
          const dateStr = localISODate(meetDate);
          p.meetings = p.meetings || [];
          const exists = p.meetings.some((mx) => mx.date && mx.date.startsWith(dateStr) && mx.type === 'agenda');
          if (!exists) {
            const tmpl = getDefaultTemplate();
            // Carry forward topics from last agenda
            let topics = [{ text: tmpl.defaultEndTopic, subItems: [] }];
            if (rm.carryForward) {
              const lastAgenda = p.meetings
                .filter((mx) => mx.type === 'agenda')
                .sort((a, b) => new Date(b.date) - new Date(a.date))[0];
              if (lastAgenda) topics = JSON.parse(JSON.stringify(lastAgenda.topics));
            }
            // Every field comes from the project and the meeting date, so two
            // browsers make byte-identical records (one record for the merge).
            const genIso = generateBy.toISOString();
            const agenda = {
              id: stableNumericId('agenda', p.id, dateStr),
              type: 'agenda',
              linkedAgendaId: null,
              date: localISODateTime(meetDate),
              projectNickname: p.client || p.name || '',
              contactTables: [
                {
                  label: 'Control Service Company Key Contacts',
                  contacts: JSON.parse(JSON.stringify(tmpl.cscContacts)),
                },
                {
                  label: (p.client || p.name || 'Project') + ' Key Contacts',
                  contacts: (p.contacts || []).map((c) => ({
                    name: ((c.title ? c.title + ' ' : '') + c.first + ' ' + c.last).trim(),
                    phone: c.phone || '',
                    email: c.email || '',
                  })),
                },
              ],
              sectionHeading: tmpl.sectionHeading,
              topics: topics,
              history: [{ timestamp: genIso, action: 'auto_generated', snapshot: null }],
              createdAt: genIso,
              updatedAt: genIso,
            };
            p.meetings.push(agenda);
            createMeetingTask(p, agenda);
            generated++;
          }
        }
      }
    });
  });
  if (generated > 0) {
    sset('en_projects', projects);
    showToast(`Auto-generated ${generated} meeting agenda${generated > 1 ? 's' : ''} ✓`);
  }
}

// ── Meeting Template Settings ──
function openMtgTemplateSettings() {
  const t = getDefaultTemplate();
  const body = document.getElementById('mtgTemplateBody');
  let h = `<div class="fg"><label class="fl">Template Name</label><input class="fi" id="tmpl-name" value="${_escHtml(t.name)}"></div>
          <div class="fg"><label class="fl">Section Heading</label><input class="fi" id="tmpl-heading" value="${_escHtml(t.sectionHeading)}"></div>
          <div class="fg"><label class="fl">Default End Topic</label><input class="fi" id="tmpl-endtopic" value="${_escHtml(t.defaultEndTopic)}"></div>
          <div style="font-size:13px;font-weight:700;margin:12px 0 8px">Default CSC Contacts</div>
          <div id="tmpl-contacts">`;
  t.cscContacts.forEach((c, i) => {
    h += `<div class="mtg-contact-row" style="margin-bottom:6px">
            <input class="fi" id="tc-name-${i}" value="${_escHtml(c.name)}" placeholder="Name">
            <input class="fi" id="tc-phone-${i}" value="${_escHtml(c.phone)}" placeholder="Phone">
            <input class="fi" id="tc-email-${i}" value="${_escHtml(c.email)}" placeholder="Email">
            <button class="btn btn-ghost btn-sm" onclick="this.parentElement.remove()" style="color:var(--warn)">✕</button>
          </div>`;
  });
  h += `</div><button class="btn btn-ghost btn-sm" onclick="addTmplContact()">+ Contact</button>`;
  body.innerHTML = h;
  document.getElementById('mtgTemplateModal').classList.add('open');
}

function addTmplContact() {
  const container = document.getElementById('tmpl-contacts');
  const i = container.children.length;
  const div = document.createElement('div');
  div.className = 'mtg-contact-row';
  div.style.marginBottom = '6px';
  div.innerHTML = `<input class="fi" id="tc-name-${i}" value="" placeholder="Name">
          <input class="fi" id="tc-phone-${i}" value="" placeholder="Phone">
          <input class="fi" id="tc-email-${i}" value="" placeholder="Email">
          <button class="btn btn-ghost btn-sm" onclick="this.parentElement.remove()" style="color:var(--warn)">✕</button>`;
  container.appendChild(div);
}

function saveMeetingTemplate() {
  const t = getDefaultTemplate();
  t.name = document.getElementById('tmpl-name').value;
  t.sectionHeading = document.getElementById('tmpl-heading').value;
  t.defaultEndTopic = document.getElementById('tmpl-endtopic').value;
  const rows = document.getElementById('tmpl-contacts').children;
  t.cscContacts = [];
  for (let i = 0; i < rows.length; i++) {
    const inputs = rows[i].querySelectorAll('input');
    if (inputs.length >= 3 && inputs[0].value.trim()) {
      t.cscContacts.push({ name: inputs[0].value, phone: inputs[1].value, email: inputs[2].value });
    }
  }
  sset('en_meetingTemplates', t);
  document.getElementById('mtgTemplateModal').classList.remove('open');
  showToast('Template saved ✓');
}

// ── PDF Generation Engine ──
function buildMeetingPDF(m, returnDoc) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const pw = 612,
    ph = 792;
  const ml = 54,
    mr = 40,
    mt = 36;
  const contentW = pw - ml - mr;
  const footerH = 55;
  const PDF_PAGE_NUM_BASELINE_FROM_BOTTOM_PT = 9; // baseline of "Page N of M", below the wave; ends 18pt past the right margin
  const headerH = 145;
  let y = mt;
  let pageNum = 1;

  function addFooter() {
    try {
      doc.addImage(CSC_FOOTER_B64, 'JPEG', 0, ph - footerH, pw, footerH);
    } catch (e) {}
  }

  function checkPage(needed) {
    if (y + needed > ph - footerH - 20) {
      addFooter();
      doc.addPage();
      pageNum++;
      y = mt + 20;
    }
  }

  // Page 1 header
  try {
    doc.addImage(CSC_HEADER_B64, 'JPEG', 0, 0, pw, headerH);
  } catch (e) {}
  y = headerH + 10;

  // Title block - centered
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12);
  doc.setTextColor(0, 0, 0);
  const titleX = pw / 2;

  // Title lines (shared with the Word file: meetingTitleLines in app/meeting-export.js)
  const titleLines = meetingTitleLines(m);
  doc.text(titleLines[0], titleX, y, { align: 'center' });
  y += 16;
  doc.text(titleLines[1], titleX, y, { align: 'center' });
  y += 16;

  // Meeting date (parts shared with the Word file: meetingDateParts in app/meeting-export.js)
  const dp = meetingDateParts(m);
  doc.setFontSize(11);
  // Measured widths, one character at a time: the PDF draws text without kerning, but getTextWidth
  // applies kern pairs (and drops a trailing space), so a whole-string width puts the next part too far left.
  const tw = (t, size) => {
    doc.setFontSize(size);
    return [...t].reduce((w, ch) => w + doc.getTextWidth(ch), 0);
  };
  const baseW = tw(dp.base, 11);
  const numW = tw(dp.day, 11);
  const ordW = tw(dp.ord, 7);
  const sufW = tw(dp.suffix, 11);
  const startX = titleX - (baseW + numW + ordW + sufW) / 2;
  doc.setFontSize(11);
  doc.text(dp.base, startX, y);
  doc.text(dp.day, startX + baseW, y);
  doc.setFontSize(7);
  doc.text(dp.ord, startX + baseW + numW, y - 3);
  doc.setFontSize(11);
  doc.text(dp.suffix, startX + baseW + numW + ordW, y);
  y += 22;

  // Contact tables
  // Same proportions as the 10-12 minutes: a 5 inch table, one rule under the header row
  const tableW = Math.min(contentW, 441); // 8820 twips: the same three column widths as the Word file (2060, 2260, 4500)
  const colW = [tableW * (2060 / 8820), tableW * (2260 / 8820), tableW * (4500 / 8820)];
  m.contactTables.forEach((ct) => {
    checkPage(60);
    // Table label - bold italic
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(10);
    doc.text(ct.label, ml, y);
    y += 14;
    // Column headers - plain text with one continuous rule under the row (E-mail sits 0.35 inch in, as in the 10-12 minutes)
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const headers = ['Name', 'Mobile Phone', 'E-mail'];
    let cx = ml;
    headers.forEach((h, i) => {
      doc.text(h, cx + (i === 2 ? 25 : 0), y);
      cx += colW[i];
    });
    doc.line(ml, y + 2, ml + tableW, y + 2);
    y += 13;
    // Contact rows
    doc.setFontSize(10);
    ct.contacts.forEach((c) => {
      checkPage(14);
      let cx2 = ml;
      doc.setTextColor(0, 0, 0);
      doc.text(c.name || '', cx2, y);
      cx2 += colW[0];
      doc.text(c.phone || '', cx2, y);
      cx2 += colW[1];
      // Email in blue with underline
      doc.setTextColor(0, 0, 200);
      doc.text(c.email || '', cx2, y);
      const ew = doc.getTextWidth(c.email || '');
      doc.line(cx2, y + 1, cx2 + ew, y + 1);
      doc.setTextColor(0, 0, 0);
      y += 13;
    });
    y += 8;
  });

  // Section heading
  checkPage(25);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  y += 4;
  doc.text(m.sectionHeading || 'Energy Management Services Program', ml, y);
  y += 18;

  // Numbered topics
  const topicIndent = ml + 20;
  const subIndent = topicIndent + 28;
  m.topics.forEach((t, ti) => {
    checkPage(20);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    // Number and topic text
    doc.text(`${ti + 1}.`, ml + 4, y);
    const topicLines = doc.splitTextToSize(t.text || '', contentW - 30);
    topicLines.forEach((line, li) => {
      checkPage(14);
      doc.text(line, topicIndent, y);
      if (li < topicLines.length - 1) y += 13;
    });
    y += 14;
    // Sub-items
    t.subItems.forEach((si, sii) => {
      checkPage(14);
      doc.setFontSize(10);
      const letter = String.fromCharCode(97 + sii) + '.';
      doc.text(letter, topicIndent + 4, y);
      const subLines = doc.splitTextToSize(si || '', contentW - 65);
      subLines.forEach((line, li) => {
        checkPage(13);
        doc.text(line, subIndent, y);
        if (li < subLines.length - 1) y += 12;
      });
      y += 13;
    });
    y += 4;
  });

  // Add footer to last page
  addFooter();

  // "Page N of M" on every page, bottom right, in the white area below the wave (same wording and place as the Word file's footer)
  const pageTotal = doc.getNumberOfPages();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(0, 0, 0);
  for (let pg = 1; pg <= pageTotal; pg++) {
    doc.setPage(pg);
    doc.text(`Page ${pg} of ${pageTotal}`, pw - mr + 18, ph - PDF_PAGE_NUM_BASELINE_FROM_BOTTOM_PT, { align: 'right' });
  }

  // Save
  const filename = meetingFileName(m, '.pdf');
  if (returnDoc) return doc;
  doc.save(filename);
  showToast('PDF generated ✓');
}

/* ── REPORT DATA COLLECTOR ── */
// Collects monthly HDD/CDD weather data from normalized rows, grouped by
// baseline vs reporting-period months. Returns {monthly, totals}.
function collectWeatherData(allBldgMeters, reportYMs) {
  const byYm = {};
  var blStart = null,
    blEnd = null;
  allBldgMeters.forEach(({ allRows, bl }) => {
    const blRows = allRows.filter((r) => bl.months.includes(r.ym));
    // Track baseline period boundaries
    if (bl && bl.months && bl.months.length) {
      var sorted = bl.months.slice().sort();
      if (!blStart || sorted[0] < blStart) blStart = sorted[0];
      if (!blEnd || sorted[sorted.length - 1] > blEnd) blEnd = sorted[sorted.length - 1];
    }
    // Accumulate baseline weather per calendar month (averaged later)
    blRows.forEach((r) => {
      if (r.hdd == null && r.cdd == null) return; // no weather row for this month: not counted, shown as no data
      const mo = parseInt(r.ym.split('-')[1]) - 1;
      if (!byYm['bl_' + mo]) byYm['bl_' + mo] = { hdd: 0, cdd: 0, count: 0 };
      byYm['bl_' + mo].hdd += r.hdd || 0;
      byYm['bl_' + mo].cdd += r.cdd || 0;
      byYm['bl_' + mo].count++;
    });
    // ALL post-baseline weather by YYYY-MM (not just reporting period)
    allRows.forEach((r) => {
      if (r.ym > (blEnd || '') && (r.hdd != null || r.cdd != null)) {
        if (!byYm[r.ym]) byYm[r.ym] = { hdd: 0, cdd: 0, count: 0 };
        byYm[r.ym].hdd += r.hdd || 0;
        byYm[r.ym].cdd += r.cdd || 0;
        byYm[r.ym].count++;
      }
    });
  });
  // Generate chronological months from baseline start through report end
  var rpSet = new Set(reportYMs);
  var startYm = blStart || (reportYMs.length ? reportYMs[0] : null) || String(new Date().getFullYear()) + '-01';
  var endYm = reportYMs.length ? reportYMs[reportYMs.length - 1] : String(new Date().getFullYear()) + '-12';
  var monthly = [];
  let totHddBl = 0,
    totCddBl = 0,
    totHddCur = 0,
    totCddCur = 0;
  var startParts = startYm.split('-');
  var endParts = endYm.split('-');
  var curYr = parseInt(startParts[0]);
  var curMo = parseInt(startParts[1]);
  var endYr = parseInt(endParts[0]);
  var endMo = parseInt(endParts[1]);
  while (curYr < endYr || (curYr === endYr && curMo <= endMo)) {
    var _ym = curYr + '-' + String(curMo).padStart(2, '0');
    var calMo = curMo - 1;
    var blData = byYm['bl_' + calMo];
    var curData = byYm[_ym];
    // null = no weather row for the month ("no weather data"); never 0/0. Totals add only months that have data.
    var hddBl = blData ? blData.hdd / blData.count : null;
    var cddBl = blData ? blData.cdd / blData.count : null;
    var hddCur = curData ? curData.hdd / curData.count : null;
    var cddCur = curData ? curData.cdd / curData.count : null;
    var inPeriod = rpSet.has(_ym);
    monthly.push({ month: _ym, hddBl: hddBl, hddCur: hddCur, cddBl: cddBl, cddCur: cddCur, inPeriod: inPeriod });
    if (inPeriod) {
      totHddBl += hddBl || 0;
      totHddCur += hddCur || 0;
      totCddBl += cddBl || 0;
      totCddCur += cddCur || 0;
    }
    curMo++;
    if (curMo > 12) {
      curMo = 1;
      curYr++;
    }
  }
  return {
    monthly: monthly,
    totals: { hddBl: totHddBl, hddCur: totHddCur, cddBl: totCddBl, cddCur: totCddCur },
  };
}

/* ══════════════════════════════════════════
       BUILDING + METER LIST IMPORT (Excel / CSV)
   ══════════════════════════════════════════ */
// One row per building, or one row per METER when the file has meter columns (a building with
// 2 meters is 2 rows). Row: {name, sqft, addr, zip, svcAlias, meter: {commodity, provider, account,
// meter, billFile} | null, _checked, _problem, _bExists, _bSeen, _dup}.
let _bldgImportRows = [];

// Header names the importer knows (compared after lower-casing and dropping punctuation).
const _BLDG_IMPORT_HEADERS = {
  name: ['building name', 'building', 'name'],
  sqft: ['building square feet', 'building sqft', 'sqft', 'sq ft', 'square feet', 'square footage'],
  addr: ['address', 'building address'],
  commodity: ['commodity', 'commodity type'],
  provider: ['provider', 'utility', 'utility company'],
  account: ['account #', 'account', 'account number', 'account no', 'accountnumber'],
  meter: ['meter #', 'meter', 'meter number', 'meter no', 'meternumber'],
  billFile: ['bill file', 'bill file name'],
};
function _bldgImportHeaderKey(h) {
  return String(h == null ? '' : h)
    .toLowerCase()
    .replace(/[^a-z0-9#]+/g, ' ')
    .trim();
}
// Which column holds what. A file with any meter column (commodity, provider, account, meter,
// bill file) is read by header name. A file without them is the older Building List template:
// A name, B sq ft, C address, F gas service address, G gas account #, H gas meter # (Kansas Gas Service).
function _bldgImportColumns(headerRow) {
  const keys = (headerRow || []).map(_bldgImportHeaderKey);
  const col = {};
  Object.keys(_BLDG_IMPORT_HEADERS).forEach((k) => {
    const i = keys.findIndex((h) => _BLDG_IMPORT_HEADERS[k].includes(h));
    if (i >= 0) col[k] = i;
  });
  if (['commodity', 'provider', 'account', 'meter', 'billFile'].some((k) => k in col)) return col;
  return { name: 0, sqft: 1, addr: 2, kgsSvc: 5, kgsAcct: 6, kgsMeter: 7 };
}
// Cell to text. A number cell never turns into scientific notation. Text cells stay as typed.
function _bldgImportCell(v) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) < 1e21 ? v.toFixed(0) : String(v);
  return String(v).trim();
}
function _bldgImportKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
function _bldgImportCommodity(s) {
  const t = String(s || '')
    .trim()
    .toLowerCase();
  return ALL_COMMODITIES.find((c) => c.toLowerCase() === t) || '';
}

// Pure: header row + data rows (arrays of cells) -> {rows, error}.
function parseBuildingListTable(table) {
  const col = _bldgImportColumns((table && table[0]) || []);
  if (col.name === undefined) return { rows: [], error: 'The first row needs a "Building Name" column' };
  const rows = [];
  for (let i = 1; i < table.length; i++) {
    const r = table[i] || [];
    const cell = (k) => (col[k] === undefined ? '' : _bldgImportCell(r[col[k]]));
    const name = cell('name');
    if (!name) continue;
    const addr = cell('addr');
    // Strip non-numeric chars from sqft (handles $, ¢, commas); drop a decimal part first.
    const sqft =
      parseInt(
        cell('sqft')
          .replace(/\.\d+$/, '')
          .replace(/[^0-9]/g, ''),
        10,
      ) || 0;
    const base = {
      name: name,
      sqft: sqft,
      addr: addr,
      zip: zipFromAddressText(addr),
      _checked: true,
    };
    const meters = [];
    if (col.kgsAcct !== undefined) {
      // Older template: slash-separated account / meter pairs in columns G / H are separate gas meters.
      const split = (s) =>
        cell(s)
          .split('/')
          .map((x) => x.trim())
          .filter(Boolean);
      const accts = split('kgsAcct');
      const nums = cell('kgsMeter')
        ? cell('kgsMeter')
            .split('/')
            .map((x) => x.trim())
        : [];
      accts.forEach((a, mi) =>
        meters.push({
          commodity: 'Gas',
          provider: 'Kansas Gas Service',
          account: a,
          meter: nums[mi] || '',
          billFile: '',
        }),
      );
      // The service address becomes an alias of the building so address-based bill routing works.
      if (accts.length) base.svcAlias = cell('kgsSvc');
    } else if (['commodity', 'provider', 'account', 'meter', 'billFile'].some((k) => col[k] !== undefined)) {
      const m = {
        commodity: cell('commodity'),
        provider: cell('provider'),
        account: cell('account'),
        meter: cell('meter'),
        billFile: cell('billFile'),
      };
      if (m.commodity || m.provider || m.account || m.meter) meters.push(m);
    }
    if (!meters.length) rows.push(base);
    else meters.forEach((m) => rows.push(Object.assign({}, base, { meter: m })));
  }
  return {
    rows: rows,
    error: rows.length ? '' : 'No buildings with names found',
  };
}

function openBldgImportModal() {
  _bldgImportRows = [];
  document.getElementById('bldgImportDropLabel').textContent = 'Drop .xlsx or .csv file, or click to browse';
  document.getElementById('bldgImportInput').value = '';
  document.getElementById('bldgImportPreviewWrap').style.display = 'none';
  document.getElementById('bldgImportBtn').style.display = 'none';
  document.getElementById('bldgImportModal').classList.add('open');
}
window.openBldgImportModal = openBldgImportModal;

function closeBldgImportModal() {
  document.getElementById('bldgImportModal').classList.remove('open');
  _bldgImportRows = [];
}
window.closeBldgImportModal = closeBldgImportModal;

function handleBldgImportFile(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  document.getElementById('bldgImportDropLabel').textContent = '⏳ Reading ' + file.name + '…';
  const reader = new FileReader();
  reader.onload = async function (e) {
    try {
      let table = [];
      const name = file.name.toLowerCase();
      if (name.endsWith('.csv') || name.endsWith('.txt')) {
        table = _csvTextLines(e.target.result).map((csvLine) => csvParseLine(csvLine));
        if (table.length < 2) {
          showToast('File appears empty', 'warn');
          return;
        }
      } else {
        // Excel path — use SheetJS
        try {
          await chLoadLib('xlsx'); // Matt 2026-11-19 d184cc83: load on first use
        } catch (loadErr) {
          showToast('Excel library not loaded — try a CSV export instead', 'warn');
          return;
        }
        var wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array' });
        var ws = wb.Sheets[wb.SheetNames[0]];
        // Raw, so numbers stay numbers (_bldgImportCell turns them into plain digits)
        table = XLSX.utils.sheet_to_json(ws, {
          header: 1,
          raw: true,
          defval: '',
        });
        if (!table || table.length < 2) {
          showToast('Sheet appears empty', 'warn');
          return;
        }
      }
      const parsed = parseBuildingListTable(table);
      if (parsed.error) {
        showToast(parsed.error, 'warn');
        return;
      }
      _bldgImportRows = parsed.rows;
      _bldgImportAnnotate();
      _renderBldgImportPreview(file.name);
    } catch (err) {
      showToast('Error reading file: ' + (err.message || err), 'warn');
      console.error('bldgImport error:', err);
    }
  };
  if (file.name.toLowerCase().endsWith('.csv') || file.name.toLowerCase().endsWith('.txt')) {
    reader.readAsText(file);
  } else {
    reader.readAsArrayBuffer(file);
  }
}
window.handleBldgImportFile = handleBldgImportFile;

// ONE rule for "is this the meter with this account / meter number". Used by Import List (skip a meter
// that is already there) and by the multi-file bill import (route a bill file). Account and meter
// numbers compare as text with spaces and dashes ignored (same normaliser as the meter roster,
// _macNormAcct). id = {commodity?, account?, meter?}. A blank id part is not compared; a stored meter
// with a blank part never matches an id that names that part.
function udMeterMatchesIdentity(m, id) {
  if (id.commodity && String(m.commodity || '').toLowerCase() !== String(id.commodity).toLowerCase()) return false;
  const a = _macNormAcct(id.account);
  const n = _macNormAcct(id.meter);
  if (!a && !n) return false;
  if (a && _macNormAcct(m.account) !== a) return false;
  if (n && _macNormAcct(m.meter) !== n) return false;
  return true;
}
// Every meter of project pid that matches id -> [{b, m}]. Reads buildings only through getUDBldgs.
function findUDMetersByIdentity(pid, id) {
  const out = [];
  (getUDBldgs(pid) || []).forEach((b) =>
    (b.meters || []).forEach((m) => {
      if (udMeterMatchesIdentity(m, id)) out.push({ b: b, m: m });
    }),
  );
  return out;
}

// Marks each preview row against what the project has now: building exists, meter already there,
// or a problem that stops the row. Nothing is written.
function _bldgImportAnnotate() {
  const existing = new Map();
  (getUDBldgs(udSelProjId) || []).forEach((b) => existing.set(_bldgImportKey(b.name), b));
  const seenB = new Set();
  const seenM = new Set();
  _bldgImportRows.forEach((r) => {
    const k = _bldgImportKey(r.name);
    r._bExists = existing.has(k);
    r._bSeen = seenB.has(k);
    seenB.add(k);
    r._dup = false;
    r._billUpd = false;
    r._problem = '';
    if (!r.meter) return;
    const comm = _bldgImportCommodity(r.meter.commodity);
    if (!comm) {
      r._problem = r.meter.commodity
        ? 'Commodity "' + r.meter.commodity + '" is not one CompanyHub has'
        : 'Commodity is blank';
    } else if (!r.meter.account && !r.meter.meter) {
      r._problem = 'No account # and no meter #';
    } else {
      r.meter.commodity = comm;
      const id = {
        commodity: comm,
        account: r.meter.account,
        meter: r.meter.meter,
      };
      const b = existing.get(k);
      const mk = k + '|' + comm + '|' + _macNormAcct(r.meter.account) + '|' + _macNormAcct(r.meter.meter);
      r._dup = seenM.has(mk) || !!(b && (b.meters || []).some((m) => udMeterMatchesIdentity(m, id)));
      seenM.add(mk);
      // A meter already there still takes a new Bill file from the list (never a blank one).
      const newBf = String(r.meter.billFile || '').trim();
      if (newBf && b) {
        r._billUpd = (b.meters || []).some((m) => udMeterMatchesIdentity(m, id) && String(m.billFile || '') !== newBf);
      }
    }
    if (r._problem || (r._dup && !r._billUpd)) r._checked = false;
  });
}

function _bldgImportStatusText(r) {
  if (r._problem) return 'Not imported: ' + r._problem;
  const parts = [r._bExists ? 'Building is in the project' : r._bSeen ? 'Same building as above' : 'New building'];
  if (r.meter)
    parts.push(r._dup ? (r._billUpd ? 'meter is already there · Bill file updated' : 'meter is already there') : 'new meter');
  return parts.join(' · ');
}

// Text cell of an import preview table (both Import List and Import Bills): left-aligned, cut with "…"
// when long, full text on hover. extra = more inline style.
function _importPreviewTd(text, extra) {
  return (
    '<td title="' +
    _escHtml(text) +
    '" style="text-align:left;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' +
    (extra || '') +
    '">' +
    _escHtml(text) +
    '</td>'
  );
}
function _renderBldgImportPreview(fname) {
  document.getElementById('bldgImportDropLabel').textContent = '✓ ' + fname + ' — click to change';
  const nB = new Set(
    _bldgImportRows.map(function (r) {
      return _bldgImportKey(r.name);
    }),
  ).size;
  const nM = _bldgImportRows.filter(function (r) {
    return r.meter;
  }).length;
  document.getElementById('bldgImportCount').textContent = nB;
  const note = document.getElementById('bldgImportMeterNote');
  if (note) note.textContent = nM ? ' · ' + nM + ' meter' + (nM !== 1 ? 's' : '') + ' found' : '';

  var hasMeters = nM > 0;
  var thead =
    '<tr>' +
    '<th style="width:32px"><input type="checkbox" id="bldgImportSelectAll" ' +
    (_bldgImportRows.every(function (r) {
      return r._checked;
    })
      ? 'checked '
      : '') +
    'onchange="bldgImportToggleAll(this.checked)"></th>' +
    '<th>Building Name</th>' +
    '<th>Square Feet</th>' +
    '<th>Address</th>' +
    '<th>ZIP</th>' +
    (hasMeters ? '<th>Commodity</th><th>Provider</th><th>Account #</th><th>Meter #</th><th>Bill file</th>' : '') +
    '<th>What happens</th>' +
    '</tr>';

  var tbody = _bldgImportRows
    .map(function (r, i) {
      var m = r.meter || {};
      return (
        '<tr><td><input type="checkbox" data-bldg-idx="' +
        i +
        '"' +
        (r._checked ? ' checked' : '') +
        ' onchange="bldgImportRowCheck(' +
        i +
        ',this.checked)"></td>' +
        _importPreviewTd(r.name) +
        '<td style="text-align:right">' +
        (r.sqft ? r.sqft.toLocaleString() : '—') +
        '</td>' +
        _importPreviewTd(r.addr) +
        _importPreviewTd(r.zip) +
        (hasMeters
          ? _importPreviewTd(m.commodity || '') +
            _importPreviewTd(m.provider || '') +
            _importPreviewTd(m.account || '') +
            _importPreviewTd(m.meter || '') +
            _importPreviewTd(m.billFile || '')
          : '') +
        _importPreviewTd(_bldgImportStatusText(r), 'max-width:340px' + (r._problem ? ';color:var(--warn)' : '')) +
        '</tr>'
      );
    })
    .join('');

  document.getElementById('bldgImportPreviewTable').innerHTML =
    '<thead>' + thead + '</thead><tbody>' + tbody + '</tbody>';
  document.getElementById('bldgImportPreviewWrap').style.display = '';
  document.getElementById('bldgImportBtn').style.display = '';
  _bldgImportUpdateButton();
}

// What the import button will do, counted from the ticked rows.
function _bldgImportPlanCounts() {
  var newB = new Set();
  var nMeters = 0;
  var nUpd = 0;
  _bldgImportRows.forEach(function (r) {
    if (!r._checked || r._problem) return;
    if (!r._bExists) newB.add(_bldgImportKey(r.name));
    if (r.meter && !r._dup) nMeters++;
    if (r.meter && r._dup && r._billUpd) nUpd++;
  });
  return { buildings: newB.size, meters: nMeters, billFiles: nUpd };
}
function _bldgImportUpdateButton() {
  var c = _bldgImportPlanCounts();
  var parts = [];
  if (c.buildings) parts.push(c.buildings + ' Building' + (c.buildings !== 1 ? 's' : ''));
  if (c.meters) parts.push(c.meters + ' Meter' + (c.meters !== 1 ? 's' : ''));
  if (c.billFiles) parts.push(c.billFiles + ' Bill file update' + (c.billFiles !== 1 ? 's' : ''));
  var btn = document.getElementById('bldgImportBtn');
  btn.textContent = parts.length ? 'Import ' + parts.join(' + ') : 'Nothing new to import';
  btn.disabled = !parts.length;
}

function bldgImportToggleAll(checked) {
  _bldgImportRows.forEach(function (r) {
    r._checked = checked && !r._problem && (!r._dup || r._billUpd);
  });
  document.querySelectorAll('[data-bldg-idx]').forEach(function (cb) {
    cb.checked = !!_bldgImportRows[+cb.getAttribute('data-bldg-idx')]._checked;
  });
  _bldgImportUpdateButton();
}
window.bldgImportToggleAll = bldgImportToggleAll;

function bldgImportRowCheck(idx, checked) {
  if (_bldgImportRows[idx]) _bldgImportRows[idx]._checked = checked;
  // Sync select-all checkbox
  var allChecked = _bldgImportRows.every(function (r) {
    return r._checked;
  });
  var anyChecked = _bldgImportRows.some(function (r) {
    return r._checked;
  });
  var sa = document.getElementById('bldgImportSelectAll');
  if (sa) {
    sa.checked = allChecked;
    sa.indeterminate = !allChecked && anyChecked;
  }
  _bldgImportUpdateButton();
}
window.bldgImportRowCheck = bldgImportRowCheck;

// Item 9837d726: the service address a Building List row may add as an alias of
// its building, or '' when there is none. It must differ from the building's own
// address and pass the shared plausibility rule (_isPlausibleAddressAlias), so an
// address that belongs to another building is never stored on this one.
function _bldgImportAliasFor(r) {
  if (!r || !r.svcAlias || r.svcAlias === r.addr) return '';
  return _isPlausibleAddressAlias(r.addr, r.svcAlias) ? r.svcAlias : '';
}
function importBuildingList() {
  var _biProj = projects.find(function (p) {
    return p.id == udSelProjId;
  });
  if (!_biProj) {
    showToast('No project selected', 'warn');
    return;
  }
  // Write-site fix: create on the CUSTOMER's building list, not a raw project-scoped
  // array — buildings are shared. Each new id is also pushed onto this project's own
  // scope.buildingIds so the import is visible here immediately.
  var _biCustomerId = _biProj.customerId || 'cust_' + _biProj.id;
  var selected = _bldgImportRows.filter(function (r) {
    return r._checked && r.name && !r._problem;
  });
  if (!selected.length) {
    showToast('No buildings selected', 'warn');
    return;
  }

  _biProj.scope = _biProj.scope || { buildingIds: [], meterExcludeIds: [] };
  if (!Array.isArray(_biProj.scope.buildingIds)) _biProj.scope.buildingIds = [];

  // A row joins the building of the same name in THIS project (also one made earlier in this
  // import). No such building: it creates one.
  var byName = new Map();
  (getUDBldgs(_biProj.id) || []).forEach(function (b) {
    byName.set(_bldgImportKey(b.name), b);
  });
  var now = Date.now();
  var nBuildings = 0;
  var nMeters = 0;
  var nBillFiles = 0;
  selected.forEach(function (r) {
    var key = _bldgImportKey(r.name);
    var bldg = byName.get(key);
    if (!bldg) {
      bldg = {
        id: 'b' + (now + nBuildings),
        name: r.name,
        addr: r.addr,
        sqft: r.sqft || 0,
        zip: r.zip || '',
        addrAliases: [],
        meters: [],
      };
      addUDBldg(_biCustomerId, bldg);
      _biProj.scope.buildingIds.push(bldg.id);
      byName.set(key, bldg);
      nBuildings++;
    } else {
      // An existing building only fills blanks (never overwrites what the user typed).
      if (!bldg.sqft && r.sqft) bldg.sqft = r.sqft;
      if (!bldg.addr && r.addr) {
        bldg.addr = r.addr;
        bldg.zip = bldg.zip || r.zip || '';
      }
    }
    var _alias = _bldgImportAliasFor(r);
    bldg.addrAliases = bldg.addrAliases || [];
    if (_alias && bldg.addrAliases.indexOf(_alias) < 0) bldg.addrAliases.push(_alias);

    if (r.meter) {
      var id = {
        commodity: r.meter.commodity,
        account: r.meter.account,
        meter: r.meter.meter,
      };
      bldg.meters = bldg.meters || [];
      if (
        !bldg.meters.some(function (m) {
          return udMeterMatchesIdentity(m, id);
        })
      ) {
        var nm = {
          id: 'm' + now + '_' + nMeters,
          commodity: r.meter.commodity,
          provider: r.meter.provider,
          account: r.meter.account,
          meter: r.meter.meter,
          bills: [],
        };
        // No billUnit / displayUnit here: getMeterBillUnit and getMeterDisplayUnit (utility-data.js) derive the
        // default from the commodity, the same way they do for a meter made by the meter roster import.
        // The bill file name from the list lets "Import Bills" send that file to this meter.
        if (r.meter.billFile) nm.billFile = r.meter.billFile;
        bldg.meters.push(nm);
        nMeters++;
      } else if (r.meter.billFile && String(r.meter.billFile).trim()) {
        // Meter already there: only its Bill file may change, and a blank list value never clears it.
        var newBf = String(r.meter.billFile).trim();
        bldg.meters.forEach(function (m) {
          if (udMeterMatchesIdentity(m, id) && m.billFile !== newBf) {
            m.billFile = newBf;
            nBillFiles++;
          }
        });
      }
    }
  });

  sset('en_projects', projects);
  saveUtilityData(_biProj.id);
  // Imported buildings can carry new ZIPs: fetch their weather now, not at the next page load.
  if (typeof wddRefreshProjectWeather === 'function') wddRefreshProjectWeather(_biProj.id);
  renderUDProjList();
  if (typeof renderUDDetail === 'function') renderUDDetail();
  refreshOpenProjDetail();
  showToast(
    nBuildings || nMeters || nBillFiles
      ? 'Imported ' +
          nBuildings +
          ' building' +
          (nBuildings !== 1 ? 's' : '') +
          (nMeters ? ', ' + nMeters + ' meter' + (nMeters !== 1 ? 's' : '') : '') +
          (nBillFiles ? ', Bill file updated on ' + nBillFiles + ' meter' + (nBillFiles !== 1 ? 's' : '') : '') +
          ' ✓'
      : 'Nothing new to import',
  );
  closeBldgImportModal();
}
window.importBuildingList = importBuildingList; /* ══════════════════════════════════════════
       BILLS FOR MANY METERS AT ONCE (CSV files)
   ══════════════════════════════════════════ */
// The project's "Import Bills" button. The user picks several bill CSV files (or one CSV with Account #
// and Meter # columns). Each file or row goes to ONE meter of the project:
//   - a file with Account # / Meter # columns: by those numbers (udMeterMatchesIdentity);
//   - any other file: by its file name, which must equal the meter's "Bill file" name from the meter list.
// Nothing is guessed. A file or row that fits no meter, or more than one, is listed and not imported.
// Rows are read by parseBillCsvText and stored by applyBillRowsToMeter, the same two functions the
// one-meter dialog uses, so a bill row means the same thing on both paths.
let _bmPlan = null; // {projId, items: [...], done}

function openBillsMultiImportForProj(projId) {
  _selectUDProjById(projId);
  _bmPlan = { projId: udSelProjId, items: [], done: false };
  document.getElementById('billsMultiDropLabel').textContent =
    'Drop the bill CSV files here, or click to choose several';
  document.getElementById('billsMultiInput').value = '';
  document.getElementById('billsMultiPreviewWrap').style.display = 'none';
  document.getElementById('billsMultiBtn').style.display = 'none';
  document.getElementById('billsMultiModal').classList.add('open');
}
window.openBillsMultiImportForProj = openBillsMultiImportForProj;

function closeBillsMultiModal() {
  document.getElementById('billsMultiModal').classList.remove('open');
  _bmPlan = null;
}
window.closeBillsMultiModal = closeBillsMultiModal;

function handleBillsMultiFiles(fileList) {
  const files = Array.prototype.slice.call(fileList || []);
  if (!files.length || !_bmPlan) return;
  document.getElementById('billsMultiDropLabel').textContent = '⏳ Reading ' + files.length + ' file(s)…';
  Promise.all(
    files.map(function (f) {
      return new Promise(function (resolve) {
        const rd = new FileReader();
        rd.onload = function () {
          resolve({ name: f.name, text: String(rd.result) });
        };
        rd.onerror = function () {
          resolve({ name: f.name, text: null });
        };
        rd.readAsText(f);
      });
    }),
  ).then(function (read) {
    try {
      _bmPlan.items = planBillFiles(_bmPlan.projId, read);
      _bmPlan.nFiles = read.length;
      _bmPlan.done = false;
      _renderBillsMultiPreview();
    } catch (err) {
      showToast('Error reading files: ' + (err.message || err), 'warn');
      console.error('billsMulti error:', err);
    }
  });
}
window.handleBillsMultiFiles = handleBillsMultiFiles;

function _bmItemStats(m, rows) {
  const stored = new Set((m.bills || []).map((b) => b.start));
  let usage = 0;
  let cost = 0;
  let nUsage = 0; // rows that carry a usage value for this meter's commodity
  rows.forEach((r) => {
    if (m.commodity === 'Electric') {
      usage += Number(r.kwh) || 0;
      if (r.kwh != null) nUsage++;
    } else if (m.commodity === 'Gas') {
      const th = resolveGasUsageThermsOrNull(r);
      usage += Number(th) || 0;
      if (th != null) nUsage++;
    }
    cost += Number(r.totalCost) || 0;
  });
  const nUpd = rows.filter((r) => stored.has(r.start)).length;
  return {
    periods: rows.length,
    nNew: rows.length - nUpd,
    nUpd: nUpd,
    first: rows[0].start,
    last: rows[rows.length - 1].end,
    usage: usage,
    nUsage: nUsage,
    unit: m.commodity === 'Electric' ? 'kWh' : m.commodity === 'Gas' ? 'therms' : '',
    cost: cost,
  };
}

// Pure planner: files [{name, text}] -> one item per file, or per meter group inside a file that has
// Account # / Meter # columns. Item: {file, meter: {b, m} | null, rows, warnings, stats, reason}.
function planBillFiles(projId, files) {
  const items = [];
  const hasCol = (hdr, k) => hdr.findIndex((h) => _BLDG_IMPORT_HEADERS[k].includes(h));
  // opts.byNumbers: the meter was picked by Account # / Meter # cells (not by a file name the user listed), so a
  // file with no usage value for that meter's commodity (an electric file whose account number is also a gas
  // account) is refused rather than stored as cost-only bills on the wrong meter.
  const route = (name, ident, text, matches, none, opts) => {
    if (matches.length !== 1) {
      items.push({
        file: name,
        ident: ident,
        meter: null,
        reason: matches.length
          ? 'More than one meter fits (' + matches.length + ')' + ((opts && opts.moreHint) || '')
          : none,
      });
      return;
    }
    const res = parseBillCsvText(text, matches[0].m);
    if (res.error) {
      items.push({ file: name, ident: ident, meter: null, reason: res.error });
      return;
    }
    const stats = _bmItemStats(matches[0].m, res.rows);
    if (opts && opts.byNumbers && stats.unit && stats.nUsage === 0) {
      items.push({
        file: name,
        ident: ident,
        meter: null,
        reason: 'The rows have no ' + stats.unit + ' values, so they do not fit this ' + matches[0].m.commodity + ' meter',
      });
      return;
    }
    items.push({
      file: name,
      meter: matches[0],
      rows: res.rows,
      warnings: res.warnings,
      stats: stats,
    });
  };
  files.forEach((f) => {
    if (f.text == null) {
      items.push({
        file: f.name,
        meter: null,
        reason: 'The file could not be read',
      });
      return;
    }
    const lines = _csvTextLines(f.text);
    if (lines.length < 2) {
      items.push({
        file: f.name,
        meter: null,
        reason: 'The file has no data rows',
      });
      return;
    }
    const hdr = csvParseLine(lines[0]).map(_bldgImportHeaderKey);
    const iAcct = hasCol(hdr, 'account');
    const iMeter = hasCol(hdr, 'meter');
    const iComm = hasCol(hdr, 'commodity');
    if (iAcct >= 0 || iMeter >= 0) {
      // One file, many meters: group the rows by their Account # + Meter # (+ Commodity) cells.
      const groups = new Map();
      lines.slice(1).forEach((line) => {
        const c = csvParseLine(line);
        const acct = iAcct >= 0 ? (c[iAcct] || '').trim() : '';
        const mtr = iMeter >= 0 ? (c[iMeter] || '').trim() : '';
        const comm = iComm >= 0 ? (c[iComm] || '').trim() : '';
        const k = acct + '\u0001' + mtr + '\u0001' + comm.toLowerCase();
        if (!groups.has(k)) groups.set(k, { acct: acct, mtr: mtr, comm: comm, lines: [] });
        groups.get(k).lines.push(line);
      });
      groups.forEach((g) => {
        const ident =
          'account ' + (g.acct || '—') + (g.mtr ? ' · meter ' + g.mtr : '') + (g.comm ? ' · ' + g.comm : '');
        // A Commodity column (optional) tells an electric account from a gas account with the same number.
        const comm = g.comm ? _bldgImportCommodity(g.comm) : '';
        if (g.comm && !comm) {
          items.push({
            file: f.name,
            ident: ident,
            meter: null,
            reason: 'Commodity "' + g.comm + '" is not one CompanyHub has',
          });
          return;
        }
        const matches =
          g.acct || g.mtr ? findUDMetersByIdentity(projId, { commodity: comm, account: g.acct, meter: g.mtr }) : [];
        route(
          f.name,
          ident,
          lines[0] + '\n' + g.lines.join('\n'),
          matches,
          'No meter in this project has this account # and meter #',
          { byNumbers: true, moreHint: '. Add a Meter # or a Commodity column to the file.' },
        );
      });
    } else {
      const want = f.name.toLowerCase();
      const matches = [];
      (getUDBldgs(projId) || []).forEach((b) =>
        (b.meters || []).forEach((m) => {
          if (m.billFile && String(m.billFile).toLowerCase() === want) matches.push({ b: b, m: m });
        }),
      );
      route(
        f.name,
        '',
        f.text,
        matches,
        'No meter lists this file name as its Bill file, and the file has no Account # / Meter # columns',
      );
    }
  });
  return items;
}
window.planBillFiles = planBillFiles;

function _renderBillsMultiPreview() {
  const items = _bmPlan.items;
  const ok = items.filter((i) => i.meter);
  const bad = items.filter((i) => !i.meter);
  const fmtN = (n) => Math.round(n).toLocaleString('en-US');
  const fmtC = (n) =>
    '$' +
    n.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  const sum = (arr, f) => arr.reduce((s, i) => s + f(i), 0);
  document.getElementById('billsMultiDropLabel').textContent =
    '✓ ' + _bmPlan.nFiles + ' file(s) read — click to choose others';
  document.getElementById('billsMultiPreviewLabel').textContent =
    'Preview — ' + ok.length + ' file(s) matched to a meter' + (bad.length ? ', ' + bad.length + ' not matched' : '');

  // Cells: text left (shared helper), numbers right.
  const tdText = _importPreviewTd;
  const tdNum = (t) => '<td style="text-align:right;white-space:nowrap">' + _escHtml(t) + '</td>';
  const thead =
    '<tr><th>File</th><th>Building</th><th>Meter</th><th>Periods</th><th>From</th><th>To</th><th>Usage</th>' +
    '<th>Total $</th><th>What happens</th></tr>';
  const row = (i) => {
    if (!i.meter) {
      return (
        '<tr>' +
        tdText(i.file) +
        tdText('—') +
        tdText(i.ident || '—') +
        '<td></td><td></td><td></td><td></td><td></td>' +
        tdText('Not imported: ' + i.reason, 'color:var(--warn);max-width:340px') +
        '</tr>'
      );
    }
    const s = i.stats;
    const m = i.meter.m;
    const status = i.imported
      ? 'Imported: ' + i.res.added + ' new, ' + i.res.updated + ' updated'
      : s.nNew + ' new' + (s.nUpd ? ', ' + s.nUpd + ' will update stored bills' : '');
    return (
      '<tr>' +
      tdText(i.file) +
      tdText(i.meter.b.name) +
      tdText([m.commodity, m.account, m.meter].filter(Boolean).join(' · ')) +
      tdNum(s.periods) +
      tdNum(fmtDate(s.first)) +
      tdNum(fmtDate(s.last)) +
      tdNum(s.unit ? fmtN(s.usage) + ' ' + s.unit : '—') +
      tdNum(fmtC(s.cost)) +
      tdText(status, 'max-width:340px') +
      '</tr>'
    );
  };
  const kwh = sum(
    ok.filter((i) => i.stats.unit === 'kWh'),
    (i) => i.stats.usage,
  );
  // Totals row (site table standard): sticky at the bottom of the scroll box, header-depth background.
  const tf = (t, align) =>
    '<td style="position:sticky;bottom:0;background:var(--s1);font-weight:700;border-top:2px solid var(--border2);text-align:' +
    (align || 'right') +
    '">' +
    t +
    '</td>';
  const tfoot = ok.length
    ? '<tfoot><tr>' +
      tf('Total (' + ok.length + ' file' + (ok.length !== 1 ? 's' : '') + ')', 'left') +
      tf('') +
      tf('') +
      tf(sum(ok, (i) => i.stats.periods)) +
      tf('') +
      tf('') +
      tf(kwh ? fmtN(kwh) + ' kWh' : '—') +
      tf(fmtC(sum(ok, (i) => i.stats.cost))) +
      tf('') +
      '</tr></tfoot>'
    : '';
  // Unmatched rows first, so they cannot be missed.
  document.getElementById('billsMultiPreviewTable').innerHTML =
    '<thead>' + thead + '</thead><tbody>' + bad.concat(ok).map(row).join('') + '</tbody>' + tfoot;
  const sumEl = document.getElementById('billsMultiSummary');
  sumEl.textContent = _bmPlan.done
    ? 'Done. ' + (bad.length ? bad.length + ' file(s) were not imported (listed above).' : 'Every file was imported.')
    : bad.length
      ? bad.length +
        ' file(s) fit no meter and will NOT be imported. Fix the Bill file name or the Account # / Meter # and choose the files again.'
      : '';
  document.getElementById('billsMultiPreviewWrap').style.display = '';
  const btn = document.getElementById('billsMultiBtn');
  btn.style.display = _bmPlan.done ? 'none' : '';
  btn.disabled = !ok.length;
  btn.textContent = ok.length
    ? 'Import ' +
      sum(ok, (i) => i.stats.periods) +
      ' Periods for ' +
      new Set(ok.map((i) => i.meter.m.id)).size +
      ' Meter(s)'
    : 'Nothing to import';
}

function importBillsMulti() {
  const plan = _bmPlan;
  const todo = plan ? plan.items.filter((i) => i.meter && i.rows && !i.imported) : [];
  if (!todo.length) {
    showToast('Nothing to import', 'warn');
    return;
  }
  let added = 0;
  let updated = 0;
  let kept = 0;
  todo.forEach((i) => {
    // The meter object was found when the preview was made. Find it again now, so a project reload while the
    // window was open (a sync) cannot send the bills to an object that is no longer stored.
    const curB = getUDBldg(plan.projId, i.meter.b.id);
    const cur = getUDMeter(plan.projId, i.meter.b.id, i.meter.m.id);
    if (!cur) {
      i.reason = 'The meter is no longer in the project';
      i.meter = null;
      return;
    }
    i.meter = { b: curB, m: cur };
    i.res = applyBillRowsToMeter(cur, i.rows);
    i.imported = true;
    added += i.res.added;
    updated += i.res.updated;
    kept += i.res.keptCorrected;
  });
  plan.done = true;
  saveUtilityData(plan.projId);
  renderUDProjList();
  if (typeof renderUDDetail === 'function') renderUDDetail();
  refreshOpenProjDetail();
  const nMeters = new Set(todo.filter((i) => i.imported).map((i) => i.meter.m.id)).size;
  const nBad = plan.items.filter((i) => !i.meter).length;
  showToast(
    'Imported: ' +
      added +
      ' new, ' +
      updated +
      ' updated for ' +
      nMeters +
      ' meter' +
      (nMeters !== 1 ? 's' : '') +
      (kept ? ', ' + kept + ' hand-corrected value' + (kept !== 1 ? 's' : '') + ' kept' : '') +
      (nBad ? ' · ' + nBad + ' file(s) NOT imported' : '') +
      ' ✓',
  );
  todo.forEach((i) => {
    if (i.imported) notifyBillsImported(plan.projId, i.meter.b.id, i.meter.m.id, i.res.addedBills);
  });
  _renderBillsMultiPreview();
}
window.importBillsMulti = importBillsMulti;

// #113575be: Open PDF import flow from the Bills tab.
// Resolves embed context, navigates to the PDF/OCR view, pre-selects the project,
// and triggers the file picker. Reuses the existing extraction pipeline unchanged.
function openPDFImportFromBills(mid) {
  // Resolve embed context so udSelProjId is correct when in project-embed mode
  _syncEmbedUDContext();
  // Navigate to the PDF/OCR view
  if (typeof sv === 'function') sv('pdf');
  // Small delay to let the view render before pre-selecting project and triggering picker
  setTimeout(function () {
    // Refresh dropdown options so the current project appears as a choice
    if (typeof refreshProjDropdowns === 'function') refreshProjDropdowns();
    var sel = document.getElementById('pdfProjSel');
    if (sel && udSelProjId) {
      sel.value = String(udSelProjId);
      sel.dispatchEvent(new Event('change'));
      if (typeof pdfUpdateBldgMeterOpts === 'function') pdfUpdateBldgMeterOpts();
    }
    var pdfInput = document.getElementById('pdfInput');
    if (pdfInput) pdfInput.click();
  }, 150);
}
window.openPDFImportFromBills = openPDFImportFromBills;
