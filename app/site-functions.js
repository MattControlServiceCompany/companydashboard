/* ══ SITE FUNCTIONS ══ */

/* Clock */
function siteTickClock() {
  var el = document.getElementById('sb-clock');
  var ed = document.getElementById('sb-date');
  if (!el || !ed) return;
  var now = new Date();
  var h = now.getHours(),
    m = now.getMinutes();
  var ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12;
  if (h === 0) h = 12;
  var days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var months = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  // Matt 2026-11-18: the long date wrapped in the sidebar; the weekday goes to the right of the time, the date on its own line.
  el.textContent = (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m + ' ' + ap + ' ' + days[now.getDay()];
  ed.textContent = months[now.getMonth()] + ' ' + now.getDate() + ', ' + now.getFullYear();
}
document.addEventListener('DOMContentLoaded', function () {
  siteTickClock();
  setInterval(siteTickClock, 15000);
});

/* Settings */
function siteOpenSettings() {
  if (!document.getElementById('siteSettingsOverlay')) siteBuildSettingsModal();
  var o = document.getElementById('siteSettingsOverlay');
  if (o) o.classList.add('open');
}
function siteCloseSettings() {
  var o = document.getElementById('siteSettingsOverlay');
  if (o) o.classList.remove('open');
}

/* Theme */
function siteApplyTheme(mode) {
  chTheme.apply(mode);
}

/* UI Customization persistence */
const UI_CUSTOM_SAFE_FONTS = ['Outfit', 'Inter', 'DM Sans', 'Roboto', 'IBM Plex Sans'];

function _uiCustomGet() {
  try {
    var s = JSON.parse(localStorage.getItem('ch_settings') || '{}');
    return s.uiCustom || { version: 1, pages: {}, fonts: {} };
  } catch (e) {
    return { version: 1, pages: {}, fonts: {} };
  }
}

function _uiCustomSave(uc) {
  try {
    var s = JSON.parse(localStorage.getItem('ch_settings') || '{}');
    s.uiCustom = uc;
    localStorage.setItem('ch_settings', JSON.stringify(s));
  } catch (e) {
    console.warn('uiCustom save failed', e);
  }
}

function _uiCustomLoadFont(fontName) {
  if (fontName === 'Outfit') return;
  var id = 'ui-font-' + fontName.replace(/\s/g, '-');
  if (document.getElementById(id)) return;
  var link = document.createElement('link');
  link.id = id;
  link.rel = 'stylesheet';
  link.href =
    'https://fonts.googleapis.com/css2?family=' +
    encodeURIComponent(fontName) +
    ':wght@300;400;500;600;700;800&display=swap';
  document.head.appendChild(link);
}

function uiCustomApply() {
  var uc = _uiCustomGet();
  var r = document.documentElement.style;
  if (uc.fonts) {
    if (uc.fonts.baseSize) r.setProperty('--base-sz', uc.fonts.baseSize + 'px');
    if (uc.fonts.sidebarSize) r.setProperty('--sidebar-font-sz', uc.fonts.sidebarSize + 'px');
    if (uc.fonts.bodyFont && UI_CUSTOM_SAFE_FONTS.includes(uc.fonts.bodyFont)) {
      r.setProperty('--font', "'" + uc.fonts.bodyFont + "', sans-serif");
      _uiCustomLoadFont(uc.fonts.bodyFont);
    }
    if (uc.fonts.headFont && UI_CUSTOM_SAFE_FONTS.includes(uc.fonts.headFont)) {
      r.setProperty('--head', "'" + uc.fonts.headFont + "', sans-serif");
      _uiCustomLoadFont(uc.fonts.headFont);
    }
  }
  if (uc.showCalcFormulas) {
    document.documentElement.classList.add('show-calc');
  } else {
    document.documentElement.classList.remove('show-calc');
  }
  var pageName = 'energy-department';
  var pg = uc.pages?.[pageName];
  if (pg) {
    if (pg.colors) {
      for (var uiId in pg.colors) {
        var el = document.querySelector('[data-ui-id="' + uiId + '"]');
        if (!el) {
          console.warn('uiCustom: missing element', uiId);
          continue;
        }
        var cols = pg.colors[uiId];
        if (cols.background) el.style.background = cols.background;
        if (cols.borderColor) el.style.borderColor = cols.borderColor;
        if (cols.color) el.style.color = cols.color;
      }
    }
    if (pg.layout) {
      for (var uiId in pg.layout) {
        var el = document.querySelector('[data-ui-id="' + uiId + '"]');
        if (!el) continue;
        var lay = pg.layout[uiId];
        if (lay.order != null) el.style.order = lay.order;
        if (lay.columns) el.style.gridTemplateColumns = lay.columns;
      }
    }
    if (pg.hiddenElements && pg.hiddenElements.length) {
      pg.hiddenElements.forEach(function (key) {
        var parts = key.split(':btn:');
        if (parts.length === 2) {
          var el = document.querySelector('[data-ui-id="' + parts[0] + '"]');
          if (el) {
            var btns = el.querySelectorAll('button, .btn, .s-item');
            var idx = parseInt(parts[1]);
            if (btns[idx]) btns[idx].style.display = 'none';
          }
        }
      });
    }
  }
}

function uiCustomSetFont(key, val) {
  if (!UI_CUSTOM_SAFE_FONTS.includes(val)) return;
  var uc = _uiCustomGet();
  if (!uc.fonts) uc.fonts = {};
  uc.fonts[key] = val;
  _uiCustomSave(uc);
  uiCustomApply();
}

function uiCustomSetFontSize(key, val, el) {
  if (val < 10 || val > 20) return;
  var uc = _uiCustomGet();
  if (!uc.fonts) uc.fonts = {};
  uc.fonts[key] = val;
  _uiCustomSave(uc);
  uiCustomApply();
  var sub = el?.closest('.settings-row')?.querySelector('.settings-row-sub');
  if (sub) sub.textContent = val + 'px';
}

function uiCustomToggleCalc(on) {
  var uc = _uiCustomGet();
  uc.showCalcFormulas = on;
  _uiCustomSave(uc);
  uiCustomApply();
}

function uiCustomExport() {
  var uc = _uiCustomGet();
  var json = JSON.stringify(uc, null, 2);
  var blob = new Blob([json], { type: 'application/json' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  var d = new Date();
  a.download =
    'companyhub-layout-' +
    d.getFullYear() +
    '-' +
    String(d.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(d.getDate()).padStart(2, '0') +
    '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  showToast('Layout exported');
}

function uiCustomImport() {
  var inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json';
  inp.onchange = function () {
    var file = inp.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function (e) {
      try {
        var data = JSON.parse(e.target.result);
        if (!data.version || !data.pages) {
          showToast('Invalid layout file');
          return;
        }
        _uiCustomSave(data);
        showToast('Layout imported — reloading...');
        setTimeout(function () {
          location.reload();
        }, 500);
      } catch (err) {
        showToast('Failed to parse file: ' + err.message);
      }
    };
    reader.readAsText(file);
  };
  inp.click();
}

async function uiCustomResetAll() {
  if (!(await confirmAsync('Reset all UI customizations (fonts, layout, colors)? This cannot be undone.'))) return;
  _uiCustomSave({ version: 1, pages: {}, fonts: {} });
  showToast('Customizations reset — reloading...');
  setTimeout(function () {
    location.reload();
  }, 500);
}

/* ── UI Edit Mode ── */
// ── Sidebar drag-to-reorder ──
function _getSidebarOrder() {
  try {
    return JSON.parse(localStorage.getItem('ch_sidebarOrder'));
  } catch (e) {
    return null;
  }
}
function _saveSidebarOrder(order) {
  localStorage.setItem('ch_sidebarOrder', JSON.stringify(order));
}
function _applySidebarOrder() {
  const order = _getSidebarOrder();
  if (!order || !order.length) return;
  const container = document.getElementById('sidebarSortable');
  if (!container) return;
  const items = [...container.querySelectorAll('[data-sidebar-id]')];
  const map = {};
  items.forEach((el) => {
    map[el.getAttribute('data-sidebar-id')] = el;
  });
  // an item added after the order was saved keeps its place after the item before it in the page
  const prevOf = {};
  items.forEach((el, i) => {
    const id = el.getAttribute('data-sidebar-id');
    if (order.indexOf(id) < 0) prevOf[id] = i > 0 ? items[i - 1] : null;
  });
  order.forEach((id) => {
    if (map[id]) container.appendChild(map[id]);
  });
  Object.keys(prevOf).forEach((id) => {
    if (prevOf[id]) prevOf[id].after(map[id]);
  });
}
function _initSidebarDrag() {
  const container = document.getElementById('sidebarSortable');
  if (!container) return;
  const items = container.querySelectorAll('[data-sidebar-id]');
  let dragEl = null;
  items.forEach((el) => {
    el.setAttribute('draggable', 'true');
    el.style.cursor = 'grab';
    el.addEventListener('dragstart', function (e) {
      dragEl = this;
      this.style.opacity = '0.4';
      e.dataTransfer.effectAllowed = 'move';
    });
    el.addEventListener('dragend', function () {
      this.style.opacity = '1';
      container.querySelectorAll('[data-sidebar-id]').forEach((x) => x.classList.remove('sb-drag-over'));
      dragEl = null;
    });
    el.addEventListener('dragover', function (e) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      container.querySelectorAll('[data-sidebar-id]').forEach((x) => x.classList.remove('sb-drag-over'));
      if (this !== dragEl) this.classList.add('sb-drag-over');
    });
    el.addEventListener('drop', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (!dragEl || dragEl === this) return;
      const all = [...container.querySelectorAll('[data-sidebar-id]')];
      const fromIdx = all.indexOf(dragEl);
      const toIdx = all.indexOf(this);
      if (fromIdx < toIdx) this.after(dragEl);
      else this.before(dragEl);
      const newOrder = [...container.querySelectorAll('[data-sidebar-id]')].map((x) =>
        x.getAttribute('data-sidebar-id'),
      );
      _saveSidebarOrder(newOrder);
      showToast('Sidebar order saved ✓');
    });
  });
}
function _teardownSidebarDrag() {
  const container = document.getElementById('sidebarSortable');
  if (!container) return;
  container.querySelectorAll('[data-sidebar-id]').forEach((el) => {
    el.removeAttribute('draggable');
    el.style.cursor = '';
    el.classList.remove('sb-drag-over');
  });
}
// Apply saved order on load
requestAnimationFrame(() => _applySidebarOrder());

let _uiEditMode = false;
let _uiEditTab = 'colors';
let _uiSelectedEl = null;
const _uiPageName = 'energy-department';

function uiEditToggle() {
  _uiEditMode = !_uiEditMode;
  document.documentElement.classList.toggle('ui-edit-mode', _uiEditMode);
  const btn = document.getElementById('uiCustomizeBtn');
  const btnTxt = btn && btn.querySelector('.s-txt');
  if (btnTxt) btnTxt.textContent = _uiEditMode ? 'Exit Customize' : 'Customize';
  if (window.SidebarMode) window.SidebarMode.refresh();
  if (!_uiEditMode) {
    _uiEditCleanup();
    _teardownSidebarDrag();
    document.getElementById('uiInspector')?.classList.remove('open');
  } else {
    _uiEditAttachHovers();
    _initSidebarDrag();
  }
}

function _uiEditAttachHovers() {
  document.querySelectorAll('[data-ui-id]').forEach((el) => {
    el.addEventListener('mouseenter', _uiElMouseEnter);
    el.addEventListener('mouseleave', _uiElMouseLeave);
    el.addEventListener('click', _uiElClick);
  });
}

function _uiEditCleanup() {
  document.querySelectorAll('[data-ui-id]').forEach((el) => {
    el.classList.remove('ui-el-hover');
    el.removeEventListener('mouseenter', _uiElMouseEnter);
    el.removeEventListener('mouseleave', _uiElMouseLeave);
    el.removeEventListener('click', _uiElClick);
  });
  _uiSelectedEl = null;
}

function _uiElMouseEnter(e) {
  if (_uiEditMode) this.classList.add('ui-el-hover');
}
function _uiElMouseLeave(e) {
  if (_uiEditMode) this.classList.remove('ui-el-hover');
}
function _uiElClick(e) {
  if (!_uiEditMode) return;
  e.stopPropagation();
  e.preventDefault();
  _uiSelectedEl = this;
  const uiId = this.getAttribute('data-ui-id');
  document.getElementById('uiInspectorTitle').textContent = uiId;
  const inspector = document.getElementById('uiInspector');
  inspector.classList.add('open');
  _uiRenderInspector();
}

function uiEditSetTab(tab, btn) {
  _uiEditTab = tab;
  document.querySelectorAll('.uet-tab').forEach((b) => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  _uiRenderInspector();
}

function _uiRenderInspector() {
  const body = document.getElementById('uiInspectorBody');
  if (!body || !_uiSelectedEl) {
    if (body)
      body.innerHTML =
        '<div style="color:var(--text3);font-size:12px;padding:20px;text-align:center">Click an element on the page to inspect it</div>';
    return;
  }
  const uiId = _uiSelectedEl.getAttribute('data-ui-id');
  if (_uiEditTab === 'colors') {
    const cs = getComputedStyle(_uiSelectedEl);
    const uc = _uiCustomGet();
    const pageCols = uc.pages?.[_uiPageName]?.colors?.[uiId] || {};
    body.innerHTML =
      '<div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:12px">Colors</div>' +
      _uiColorRow('Background', 'background', pageCols.background || _uiRgbToHex(cs.backgroundColor)) +
      _uiColorRow('Border', 'borderColor', pageCols.borderColor || _uiRgbToHex(cs.borderColor)) +
      _uiColorRow('Text', 'color', pageCols.color || _uiRgbToHex(cs.color)) +
      '<button class="btn btn-ghost btn-sm" style="margin-top:12px;font-size:11px;width:100%" onclick="_uiResetElementColors()">Reset to Default</button>';
  } else if (_uiEditTab === 'layout') {
    const cs = getComputedStyle(_uiSelectedEl);
    const order = _uiSelectedEl.style.order || 'auto';
    body.innerHTML =
      '<div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:12px">Layout</div>' +
      '<div style="font-size:12px;color:var(--text2);margin-bottom:8px">Order: <input type="number" class="fi" style="width:60px;font-size:12px" value="' +
      (parseInt(order) || 0) +
      '" onchange="_uiSetOrder(parseInt(this.value))"></div>' +
      '<div style="font-size:11px;color:var(--text3);margin-top:8px">Drag-to-reorder coming in a future update.</div>';
  } else if (_uiEditTab === 'buttons') {
    const btns = _uiSelectedEl.querySelectorAll('button, .btn, .s-item');
    let html =
      '<div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:12px">Buttons</div>';
    if (!btns.length) {
      html += '<div style="font-size:12px;color:var(--text3)">No buttons in this element</div>';
    } else {
      btns.forEach((b, i) => {
        const label = b.textContent.trim().slice(0, 30) || 'Button ' + (i + 1);
        const hidden = b.style.display === 'none';
        html +=
          '<label style="display:flex;align-items:center;gap:8px;font-size:12px;margin-bottom:6px;cursor:pointer"><input type="checkbox" ' +
          (hidden ? '' : 'checked') +
          ' onchange="_uiToggleBtn(this,' +
          i +
          ')"> ' +
          label +
          '</label>';
      });
    }
    body.innerHTML = html;
  }
}

function _uiColorRow(label, prop, currentVal) {
  return (
    '<div class="ui-color-row"><label>' +
    label +
    '</label><input type="color" value="' +
    (currentVal || '#000000') +
    '" onchange="_uiSetColor(\'' +
    prop +
    '\',this.value)"></div>'
  );
}

function _uiRgbToHex(rgb) {
  if (!rgb || rgb === 'transparent' || rgb === 'rgba(0, 0, 0, 0)') return '#000000';
  const m = rgb.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return rgb.startsWith('#') ? rgb : '#000000';
  return '#' + [m[1], m[2], m[3]].map((n) => parseInt(n).toString(16).padStart(2, '0')).join('');
}

function _uiSetColor(prop, hex) {
  if (!_uiSelectedEl) return;
  _uiSelectedEl.style[prop] = hex;
  const uiId = _uiSelectedEl.getAttribute('data-ui-id');
  var uc = _uiCustomGet();
  if (!uc.pages) uc.pages = {};
  if (!uc.pages[_uiPageName]) uc.pages[_uiPageName] = {};
  if (!uc.pages[_uiPageName].colors) uc.pages[_uiPageName].colors = {};
  if (!uc.pages[_uiPageName].colors[uiId]) uc.pages[_uiPageName].colors[uiId] = {};
  uc.pages[_uiPageName].colors[uiId][prop] = hex;
  _uiCustomSave(uc);
}

function _uiResetElementColors() {
  if (!_uiSelectedEl) return;
  _uiSelectedEl.style.background = '';
  _uiSelectedEl.style.borderColor = '';
  _uiSelectedEl.style.color = '';
  const uiId = _uiSelectedEl.getAttribute('data-ui-id');
  var uc = _uiCustomGet();
  if (uc.pages?.[_uiPageName]?.colors?.[uiId]) {
    delete uc.pages[_uiPageName].colors[uiId];
    _uiCustomSave(uc);
  }
  _uiRenderInspector();
  showToast('Colors reset');
}

function _uiSetOrder(val) {
  if (!_uiSelectedEl) return;
  _uiSelectedEl.style.order = val;
  const uiId = _uiSelectedEl.getAttribute('data-ui-id');
  var uc = _uiCustomGet();
  if (!uc.pages) uc.pages = {};
  if (!uc.pages[_uiPageName]) uc.pages[_uiPageName] = {};
  if (!uc.pages[_uiPageName].layout) uc.pages[_uiPageName].layout = {};
  if (!uc.pages[_uiPageName].layout[uiId]) uc.pages[_uiPageName].layout[uiId] = {};
  uc.pages[_uiPageName].layout[uiId].order = val;
  _uiCustomSave(uc);
}

function _uiToggleBtn(cb, idx) {
  if (!_uiSelectedEl) return;
  const btns = _uiSelectedEl.querySelectorAll('button, .btn, .s-item');
  if (btns[idx]) btns[idx].style.display = cb.checked ? '' : 'none';
  const uiId = _uiSelectedEl.getAttribute('data-ui-id');
  var uc = _uiCustomGet();
  if (!uc.pages) uc.pages = {};
  if (!uc.pages[_uiPageName]) uc.pages[_uiPageName] = {};
  if (!uc.pages[_uiPageName].hiddenElements) uc.pages[_uiPageName].hiddenElements = [];
  const key = uiId + ':btn:' + idx;
  const arr = uc.pages[_uiPageName].hiddenElements;
  if (cb.checked) {
    const i = arr.indexOf(key);
    if (i >= 0) arr.splice(i, 1);
  } else {
    if (!arr.includes(key)) arr.push(key);
  }
  _uiCustomSave(uc);
}

async function uiEditResetPage() {
  if (!(await confirmAsync('Reset all customizations for this page?'))) return;
  var uc = _uiCustomGet();
  if (uc.pages) delete uc.pages[_uiPageName];
  _uiCustomSave(uc);
  showToast('Page customizations reset — reloading...');
  setTimeout(function () {
    location.reload();
  }, 500);
}

/* Accent color */
function siteApplyAccent(hex) {
  chTheme.applyAccent(hex);
}

/* ── Batched/chunked PDF export (backlog 729d274b) ───────────────────────
 * SEPARATE and OPTIONAL from siteBackup()'s data-only export below — never
 * runs on the same code path. Streams every bill PDF out of en_pdf_store in
 * small size-capped batches instead of the single monolithic
 * JSON text of all bill PDFs that OOM-crashed the tab on ~1000
 * bills/150-250MB (see ed645bbd, reverted in c20e4d3/ef6468f — that
 * mechanism held 2-3 full copies of the whole PDF store in the JS heap at
 * once via store.getAll()).
 *
 * Three things make this safe where the old approach wasn't:
 *   1. _pdfExportAllKeys() reads only KEYS (ids), never values — cheap
 *      regardless of store size.
 *   2. Each batch is capped at PDF_EXPORT_BATCH_CHARS of base64 text and is
 *      downloaded as its own file, then the batch object is discarded
 *      (reassigned to {}).
 *   3. sitePdfExport() fetches ONE PDF's base64 at a time via
 *      _pdfExportGetOne() and AWAITS the full download of the current batch
 *      (Blob revoked) before fetching the next id — real backpressure. An
 *      earlier version of this code used a cursor that read every row as
 *      fast as IDB could go while downloads were paced separately;
 *      headless measurement (forcing GC before each memory sample, so
 *      garbage awaiting collection wasn't mistaken for live memory) showed
 *      that let every batch for the whole store end up alive
 *      simultaneously, defeating the point of batching. With real
 *      backpressure, peak live memory is bounded by ONE batch (~8MB of
 *      base64 text, or one PDF's own size if it alone exceeds the cap),
 *      never the whole store.
 *
 * Real corpus measured 2026-07-26 (investigation for this task): the actual
 * client bill PDFs on disk (per-client
 * "Utility Bills" folders, 191 files) average ~2.1MB raw with a max of
 * ~50.6MB raw (Client E's largest combined multi-meter/multi-year gas bill) —
 * consistent with netlify/functions/pdf-sync.js's own header comment, which
 * separately measured "up to 64.33MB base64" for the same building's bill.
 * That one real file is the reason batches are sized by BYTES, not a fixed
 * PDF count — a fixed "~50 at a time" batch could accidentally combine
 * several multi-MB files, or still be dwarfed by one outlier, and that
 * outlier will always be its own large download no matter how batching
 * works — there is no way to shrink a single PDF's own required bytes.
 */
var PDF_EXPORT_BATCH_CHARS = 8 * 1024 * 1024; // ~8MB of base64 text per output file (smaller than the diagnostic 20MB target — see pacing note above)

// Cheap — reads only the KEYS (ids), never the base64 values, so this is
// negligible memory regardless of store size.
function _pdfExportAllKeys() {
  return _openPdfDB().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(_pdfDB.STORE, 'readonly');
      var req = tx.objectStore(_pdfDB.STORE).getAllKeys();
      req.onsuccess = function () {
        resolve(req.result || []);
      };
      req.onerror = function () {
        reject(req.error);
      };
    });
  });
}

// Reads exactly ONE PDF's base64 value. Deliberately NOT a cursor: an
// earlier version of this function used store.openCursor() and called
// cursor.continue() synchronously for every row so it could build ALL
// batches back-to-back as fast as IDB could read them, while downloads were
// paced separately — headless measurement showed this let every batch for
// the whole store end up alive simultaneously (as pending closures queued
// ahead of the download pacing), which defeated the entire point of
// batching. Fetching one id at a time via get() lets the caller (below)
// AWAIT each batch's full download before fetching the next id — real
// backpressure, not just a per-batch size cap.
function _pdfExportGetOne(id) {
  return _openPdfDB().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(_pdfDB.STORE, 'readonly');
      var req = tx.objectStore(_pdfDB.STORE).get(id);
      req.onsuccess = function () {
        resolve(req.result);
      };
      req.onerror = function () {
        reject(req.error);
      };
    });
  });
}

// Downloads exactly ONE batch as its own file. Called once per batch, never
// accumulated — the caller discards `items` immediately after this returns.
// Returns a Promise that resolves only once the Blob/object URL has been
// revoked — sitePdfExport()'s flush() awaits this before fetching the next
// PDF, which is the real backpressure mechanism (see the header comment
// above PDF_EXPORT_BATCH_CHARS for why this matters more than the per-batch
// size cap alone).
function _pdfExportDownloadBatch(items, partNum, dateStr) {
  return new Promise(function (resolve) {
    var payload = {
      _companyHubPdfExport: true,
      part: partNum,
      count: Object.keys(items).length,
      items: items,
    };
    var content = JSON.stringify(payload);
    var blob = new Blob([content], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var filename = 'CompanyHub-PDFs-' + dateStr + '-part' + String(partNum).padStart(3, '0') + '.json';
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      resolve();
    }, 1500);
  });
}

async function sitePdfExport() {
  var ids = [];
  try {
    ids = await _pdfExportAllKeys();
  } catch (e) {
    ids = [];
  }
  var total = ids.length;
  if (!total) {
    if (typeof showToast === 'function') showToast('No bill PDFs to export');
    return;
  }
  if (typeof showToast === 'function') {
    showToast('Exporting ' + total + ' bill PDF' + (total === 1 ? '' : 's') + ' — this downloads one or more files.');
  }

  var d = new Date();
  var ds = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');

  var batch = {};
  var batchChars = 0;
  var partNum = 0;
  var exportedCount = 0;

  // AWAITED, not fire-and-forget — this is the real backpressure mechanism.
  // Fetching the next PDF's base64 (the loop below) does not happen until
  // the current batch has been fully downloaded (its Blob revoked), so at
  // most ~1 batch's worth of base64 text is ever live at once, regardless
  // of total store size. See the header comment above PDF_EXPORT_BATCH_CHARS.
  async function flush() {
    if (!Object.keys(batch).length) return;
    partNum++;
    var items = batch;
    var pNum = partNum;
    exportedCount += Object.keys(items).length;
    batch = {};
    batchChars = 0;
    await _pdfExportDownloadBatch(items, pNum, ds);
  }

  try {
    for (var i = 0; i < ids.length; i++) {
      var base64 = await _pdfExportGetOne(ids[i]);
      var len = (base64 && base64.length) || 0;
      if (batchChars > 0 && batchChars + len > PDF_EXPORT_BATCH_CHARS) {
        await flush();
      }
      batch[ids[i]] = base64;
      batchChars += len;
    }
    await flush();
  } catch (e) {
    console.warn('PDF export failed:', e);
    if (typeof showToast === 'function') {
      showToast(
        'PDF export failed partway through (' +
          exportedCount +
          ' exported before the error). ' +
          ((e && e.message) || e),
        'error',
      );
    }
    return;
  }
  var msg =
    'Exported ' +
    exportedCount +
    ' bill PDF' +
    (exportedCount === 1 ? '' : 's') +
    ' across ' +
    partNum +
    ' file' +
    (partNum === 1 ? '' : 's') +
    '. Keep all part files together — you will select all of them at once to import.';
  if (typeof showToast === 'function') showToast(msg);
}

function sitePdfImportPick() {
  var inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json';
  inp.multiple = true;
  inp.onchange = function (e) {
    processPdfImportFiles(e.target.files);
  };
  inp.click();
}

// Restores PDFs from one or more files produced by sitePdfExport(). Reads
// and writes ONE FILE AT A TIME (not all selected files' contents at once)
// so import memory stays bounded the same way export's memory does.
async function processPdfImportFiles(fileList) {
  var files = Array.prototype.slice.call(fileList || []);
  if (!files.length) return;
  var totalOk = 0,
    totalFail = 0,
    totalSeen = 0,
    rejectedFiles = [];
  for (var i = 0; i < files.length; i++) {
    var file = files[i];
    var text;
    try {
      text = await file.text();
    } catch (e) {
      rejectedFiles.push(file.name);
      continue;
    }
    var data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      rejectedFiles.push(file.name);
      continue;
    }
    text = null; // release the raw text string before writing items below
    if (!data || data._companyHubPdfExport !== true || !data.items) {
      rejectedFiles.push(file.name);
      continue;
    }
    var ids = Object.keys(data.items);
    totalSeen += ids.length;
    for (var j = 0; j < ids.length; j++) {
      try {
        // Reuse the real production write path (core.js's pdfStore(), which
        // is always loaded here on the energy page) rather than a bespoke
        // put — this also enqueues the PDF for backend upload if sync is on.
        // pdfStore gives false when the write failed; it does not throw.
        if (await pdfStore(ids[j], data.items[ids[j]])) totalOk++;
        else totalFail++;
      } catch (e) {
        totalFail++;
      }
    }
    data = null; // release this file's parsed items before moving to the next file
  }
  var msg;
  var isErr = false;
  if (rejectedFiles.length && totalSeen === 0) {
    isErr = true;
    msg =
      'No valid CompanyHub PDF-export files found in your selection (' +
      rejectedFiles.length +
      ' file' +
      (rejectedFiles.length === 1 ? '' : 's') +
      ' skipped).';
  } else {
    msg =
      'Imported ' +
      totalOk +
      ' of ' +
      totalSeen +
      ' bill PDF' +
      (totalSeen === 1 ? '' : 's') +
      ' from ' +
      files.length +
      ' file' +
      (files.length === 1 ? '' : 's') +
      '.';
    if (rejectedFiles.length) {
      msg +=
        ' (' +
        rejectedFiles.length +
        ' selected file' +
        (rejectedFiles.length === 1 ? '' : 's') +
        ' skipped — not a PDF-export file.)';
    }
    if (totalFail) {
      isErr = true;
      msg += ' ' + totalFail + ' failed to write.';
    }
  }
  if (typeof showToast === 'function') showToast(msg, isErr ? 'error' : undefined);
}

// ── Compact PDF Storage ──────────────────────────────────────────────────
// Dedupes en_pdf_store: many bills historically each got their OWN copy of
// what is often the same underlying multi-page utility PDF (one legacy
// per-bill 'en_pdf_file_<id>' blob per bill, even when several bills came off
// the same source file). This collapses every group of byte-identical blobs
// down to ONE canonical 'en_pdf_shared_<hash16>' copy and repoints every
// bill's pdfKey at it, then deletes the now-redundant copies.
//
// Ordered algorithm (see the implementer plan for the full design):
//   1. Promote any localStorage-fallback PDFs into IndexedDB first (so every
//      blob is visible to _pdfExportAllKeys()).
//   2/3. Hash every stored blob ONE AT A TIME (never the whole store in
//      memory) and write one canonical 'en_pdf_shared_<hash16>' blob per
//      distinct hash the first time that hash is seen.
//   4. Remap every PDF-claiming bill (both homes) to its canonical key —
//      IN MEMORY ONLY, not yet persisted (app/bill-analysis.js's
//      _pdfCompactWalkAndRemap).
//   5. HARD VERIFY GATE: independently re-load every remapped bill's new
//      canonical key via the real pdfLoad(). If ANY fails, abort — persist
//      nothing, delete nothing.
//   6. Only once every remap verifies: persist the remaps, then delete every
//      non-canonical key.
// Idempotent — a second run finds everything already canonical and no-ops.
// Single source of truth for "which stored PDF keys does a record still use".
// Scans EVERY stored record (DB.getAll(), the same source backup uses) plus the
// live in-memory utilityData, loaded or not: any pdfKey field, any string that
// is an en_pdf_shared_/en_pdf_file_ key, and en_pdf_file_<pdfBillId||id> for a
// hasPDF record that has no pdfKey. Throws when the scan cannot be complete.
function collectReferencedPdfKeys() {
  if (typeof DB === 'undefined' || !DB.isReady() || DB.isFallback() || DB.isLoadFailed()) {
    throw new Error('stored records are not fully loaded');
  }
  const keys = new Set();
  const seen = new Set();
  let unparsable = 0;
  const KEY_RE = /^en_pdf_(shared|file)_/;
  function walk(v, depth) {
    if (v == null || depth > 40) return;
    if (typeof v === 'string') {
      if (KEY_RE.test(v)) keys.add(v);
      else if (v.length > 1 && (v[0] === '{' || v[0] === '[')) {
        try {
          walk(JSON.parse(v), depth + 1);
        } catch (e) {
          unparsable++; // could hold a PDF key: scan is incomplete
        }
      }
      return;
    }
    if (typeof v !== 'object') return;
    if (seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) {
      v.forEach(function (x) {
        walk(x, depth + 1);
      });
      return;
    }
    // _pdfSharedKey is a bare id (in memory, before save) or a full key.
    if ((typeof v._pdfSharedKey === 'string' || typeof v._pdfSharedKey === 'number') && v._pdfSharedKey !== '') {
      keys.add(billPdfStorageKey(v._pdfSharedKey));
    }
    if (typeof v.pdfKey === 'string' && v.pdfKey) keys.add(v.pdfKey);
    else if (v.hasPDF && (v.pdfBillId || v.id)) keys.add('en_pdf_file_' + (v.pdfBillId || v.id));
    Object.keys(v).forEach(function (k) {
      walk(v[k], depth + 1);
    });
  }
  const all = DB.getAll();
  Object.keys(all).forEach(function (k) {
    walk(all[k], 0);
  });
  if (typeof utilityData !== 'undefined') walk(utilityData, 0);
  if (unparsable) throw new Error(unparsable + ' stored record(s) could not be read');
  return keys;
}

async function compactPdfStorage(onProgress) {
  const progress = typeof onProgress === 'function' ? onProgress : function () {};
  const result = {
    aborted: false,
    hashed: 0,
    unique: 0,
    remapped: 0,
    deleted: 0,
    keptReferenced: 0,
    scanFailed: false,
    alreadyBroken: [],
    failedVerify: [],
  };

  // 1. Promote any stranded localStorage-fallback PDFs into IndexedDB first.
  try {
    await _sweepPdfLsFallback();
  } catch (e) {
    console.warn('[compactPdfStorage] _sweepPdfLsFallback failed (continuing):', e);
  }

  // 2/3. Hash every key one at a time; write one canonical blob per hash.
  let keys = [];
  try {
    keys = await _pdfExportAllKeys();
  } catch (e) {
    keys = [];
  }
  result.hashed = keys.length;
  progress('hashing', { total: keys.length, done: 0 });

  const oldKeyToCanonical = {}; // real store key (incl. canonical keys themselves) -> canonical key
  const canonicalWritten = {}; // hash -> true once its canonical blob exists in the store
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    let base64 = null;
    try {
      base64 = await _pdfExportGetOne(key);
    } catch (e) {
      base64 = null;
    }
    if (!base64) {
      progress('hashing', { total: keys.length, done: i + 1 });
      continue; // unreadable/empty entry — leave it out of the map; harmless, just never becomes a remap candidate
    }
    let hash;
    try {
      hash = await _pdfSha256HexFromBytes(_pdfBase64ToBytes(base64));
    } catch (e) {
      progress('hashing', { total: keys.length, done: i + 1 });
      continue;
    }
    const canonicalKey = 'en_pdf_shared_' + hash.slice(0, 16);
    if (key !== canonicalKey && !canonicalWritten[hash]) {
      try {
        await pdfStore(canonicalKey, base64);
      } catch (e) {
        console.warn('[compactPdfStorage] failed writing canonical blob for hash', hash, e);
        progress('hashing', { total: keys.length, done: i + 1 });
        continue; // don't map anything to a canonical key we couldn't actually write
      }
    }
    canonicalWritten[hash] = true;
    oldKeyToCanonical[key] = canonicalKey;
    base64 = null; // release before the next iteration — one PDF in memory at a time
    progress('hashing', { total: keys.length, done: i + 1 });
  }
  result.unique = Object.keys(canonicalWritten).length;

  // 4. Remap every PDF-claiming bill (both homes) — in memory only.
  progress('remapping', {});
  const walk = await _pdfCompactWalkAndRemap(oldKeyToCanonical);
  result.alreadyBroken = walk.alreadyBroken;

  // 5. HARD VERIFY GATE — independently re-load every remapped bill's new key.
  progress('verifying', { total: walk.touched.length, done: 0 });
  const failedVerify = [];
  for (let i = 0; i < walk.touched.length; i++) {
    const t = walk.touched[i];
    let ok = null;
    try {
      ok = await pdfLoad(t.canonical);
    } catch (e) {
      ok = null;
    }
    if (!ok) failedVerify.push({ id: (t.ref && t.ref.id) || null, label: t.label, key: t.canonical });
    progress('verifying', { total: walk.touched.length, done: i + 1 });
  }
  if (failedVerify.length) {
    result.aborted = true;
    result.failedVerify = failedVerify;
    progress('aborted', { failedVerify });
    return result; // nothing persisted, nothing deleted
  }

  // 6. Persist the remaps, then delete every non-canonical key.
  await walk.commit();
  result.remapped = walk.remappedCount;

  // Scan AFTER commit: remapped records now point at canonical keys, so their
  // old keys are free. Any key a record still uses (presented report, building
  // the walk never saw) is kept. If the scan fails, delete nothing.
  let referenced;
  try {
    referenced = collectReferencedPdfKeys();
  } catch (e) {
    console.warn('[compactPdfStorage] reference scan failed, deleting nothing:', e);
    result.scanFailed = true;
    progress('done', result);
    return result;
  }

  progress('deleting', { total: keys.length, done: 0 });
  let deleted = 0;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (oldKeyToCanonical[key] && oldKeyToCanonical[key] !== key) {
      if (referenced.has(key)) {
        result.keptReferenced++;
        progress('deleting', { total: keys.length, done: i + 1 });
        continue;
      }
      try {
        await pdfDelete(key);
        deleted++;
      } catch (e) {
        console.warn('[compactPdfStorage] failed deleting redundant key', key, e);
      }
    }
    progress('deleting', { total: keys.length, done: i + 1 });
  }
  result.deleted = deleted;
  progress('done', result);
  return result;
}

// UI wrapper — confirm dialog + progress toasts + result summary. Not wired
// to a button on this page (energy-department.html has no Compact PDF
// Storage button yet — index.html/service-department.html do; they carry
// their own inline copy of this wrapper since they don't load this file).
async function compactPdfStorageUI() {
  let keyCount = 0;
  try {
    keyCount = (await _pdfExportAllKeys()).length;
  } catch (e) {
    keyCount = 0;
  }
  if (!keyCount) {
    if (typeof showToast === 'function') showToast('No stored PDFs to compact');
    return;
  }
  let msg =
    'Compact PDF Storage will scan every stored bill PDF (' +
    keyCount +
    ' currently stored), collapse byte-identical duplicates down to one copy each, and permanently delete the redundant copies. Export PDFs (backup) first — this cannot be undone.';
  if (window.CH_AUTH.backendMode() === 'on') {
    msg +=
      ' Server copies of consolidated PDFs will remain until server-side dedup is added — this only shrinks local storage.';
  }
  msg += ' Continue?';
  const ok = typeof confirmAsync === 'function' ? await confirmAsync(msg) : window.confirm(msg);
  if (!ok) return;

  if (typeof showToast === 'function') showToast('Compacting PDF storage...');
  let result;
  try {
    result = await compactPdfStorage(function (stage, info) {
      if (typeof showToast !== 'function') return;
      if (stage === 'hashing') showToast('Hashing PDFs: ' + info.done + '/' + info.total);
      else if (stage === 'verifying') showToast('Verifying remapped bills: ' + info.done + '/' + info.total);
      else if (stage === 'deleting') showToast('Removing redundant copies: ' + info.done + '/' + info.total);
    });
  } catch (e) {
    if (typeof showToast === 'function') showToast('Compact PDF Storage failed: ' + ((e && e.message) || e), 'error');
    return;
  }
  if (result.aborted) {
    if (typeof showToast === 'function') {
      showToast(
        'Compact PDF Storage aborted — ' +
          result.failedVerify.length +
          ' remapped bill(s) failed to verify. Nothing was changed or deleted.',
        'error',
      );
    }
    console.warn('[compactPdfStorageUI] aborted, failed verify:', result.failedVerify);
    return;
  }
  if (result.scanFailed) {
    if (typeof showToast === 'function') {
      showToast('Compact PDF Storage could not read all stored records, so it cannot tell which PDFs are still in use. No PDFs were deleted.', 'error');
    }
    return;
  }
  let summary =
    'Compact PDF Storage done — hashed ' +
    result.hashed +
    ', ' +
    result.unique +
    ' unique, remapped ' +
    result.remapped +
    ' bill(s), deleted ' +
    result.deleted +
    (result.deleted === 1 ? ' redundant copy.' : ' redundant copies.');
  if (result.keptReferenced) {
    summary +=
      result.keptReferenced === 1
        ? ' Kept 1 copy that a record still uses.'
        : ' Kept ' + result.keptReferenced + ' copies that a record still uses.';
  }
  if (result.alreadyBroken.length) {
    summary += ' ' + result.alreadyBroken.length + ' bill(s) already had a missing PDF (unrelated, left as-is).';
  }
  if (typeof showToast === 'function') showToast(summary);
  console.log('[compactPdfStorageUI] result:', result);
}

// The sidebar Backup button renders (and is clickable) before DB.warmCache()
// resolves — .content is hidden behind .app-ready, but the sidebar is not.
// Clicking Backup during that window used to hit the DB.isReady() === false
// branch below and silently write a backup with an empty IndexedDB section:
// zero bills, empty utility data, no error, no warning (2026-09-21 report).
// Wait for the 'dbReady' (success) or 'dbLoadFailed' (fallback) event db.js
// fires at the end of warmCache() before reading DB.getAll(), with a safety
// timeout so a stuck warm-up never hangs the Backup button forever.
function _waitForDBReadyForBackup(timeoutMs) {
  return new Promise(function (resolve) {
    if (typeof DB === 'undefined' || DB.isReady()) {
      resolve();
      return;
    }
    var done = false;
    function onReady() {
      if (done) return;
      done = true;
      window.removeEventListener('dbReady', onReady);
      window.removeEventListener('dbLoadFailed', onReady);
      resolve();
    }
    window.addEventListener('dbReady', onReady);
    window.addEventListener('dbLoadFailed', onReady);
    setTimeout(onReady, timeoutMs || 15000);
  });
}

async function siteBackup() {
  // Data isn't loaded into memory yet — wait rather than silently exporting
  // an empty backup (see _waitForDBReadyForBackup above).
  if (typeof DB !== 'undefined' && !DB.isReady() && typeof showToast === 'function') {
    showToast('Waiting for data to finish loading before backing up...');
  }
  await _waitForDBReadyForBackup();
  // Get all DB data (IndexedDB-backed)
  var dbData = typeof DB !== 'undefined' && DB.isReady() ? DB.getAllForExport() : {};
  // Also grab any remaining localStorage keys (preferences, settings)
  var lsData = {};
  for (var i = 0; i < localStorage.length; i++) {
    var k = localStorage.key(i);
    lsData[k] = localStorage.getItem(k);
  }
  // Merge — DB data takes precedence
  var allData = Object.assign({}, lsData, dbData);
  // Auth/session keys (the refresh token) never go into a backup file. The one list is
  // SyncClassification.isNeverBackupKey (app/sync-classification.js).
  Object.keys(allData).forEach(function (k) {
    if (window.SyncClassification.isNeverBackupKey(k)) delete allData[k];
  });
  // Per-user archive entries and unsent edits of another user stay out of the file. The DB export
  // (DB.getAllForExport) already holds the filtered list; a raw localStorage copy never overrides it.
  ['en_conflict_archive', 'ch_sync_queue'].forEach(function (k) {
    if (k in dbData) allData[k] = dbData[k];
    else delete allData[k];
  });
  var data = allData;
  // Raw bill PDFs live in the separate en_pdf_store IndexedDB database and are
  // intentionally NOT included in this backup. Serializing all PDFs' base64
  // into one monolithic JSON string
  // held 2-3 full copies of the PDF store in the JS heap at once and OOM-crashed
  // the tab on large stores (~1000 bills, 150-250MB). This backup stays
  // data-only, matching the pre-regression behavior. A batched/streaming PDF
  // export is a separate follow-up, not part of this backup.
  // Explicit positive marker so a future restore can identify this as a real
  // CompanyHub backup without guessing from data keys at all.
  data._companyHubBackup = true;
  var d = new Date();
  var ds = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  var filename = 'CompanyHub-localdatafile-' + ds + '.json';
  // Compact serialization — matches index.html's siteBackup() so all three
  // backup buttons produce the same file shape (see index.html for the size
  // rationale). Restore only calls JSON.parse(), which is unaffected by
  // formatting.
  _downloadJson(filename, data);
  if (typeof showToast === 'function') showToast('Backup downloaded');
}
// Restore from backup. Default mode never overwrites existing data: it only
// adds what is missing. The merge itself lives in app/restore-merge.js (one
// implementation for sync on and sync off). Sync on: current = server values,
// changed shared/per-user keys are pushed with the normal CAS write
// (DB.restorePush). Sync off: current = this device, written locally.
var _RESTORE_LS_ONLY = [
  'ch_settings',
  'ch_theme',
  'ch_user',
  'ch_activeView',
  'ch_projTabOrder',
  'ch_sidebarOrder',
  'ch_sidebar_mode',
  'ch_seen_version',
  'ch_toast_duration',
  'ch_last_seen_version',
  'ch_notifs',
  'ch_notifs_dismissed',
];
function _restoreIsLsKey(k) {
  return _RESTORE_LS_ONLY.some(function (p) {
    return k === p || k.indexOf(p) === 0;
  });
}
function _downloadJson(filename, obj) {
  var blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1500);
}
function _restoreStyle() {
  if (document.getElementById('restoreDlgStyle')) return;
  var st = document.createElement('style');
  st.id = 'restoreDlgStyle';
  st.textContent =
    '.rst-modal{width:640px;max-width:96vw;min-width:0}' +
    '.rst-modal .modal-body{font-size:13px;color:var(--text)}' +
    '.rst-note{color:var(--text2);margin:0 0 12px;line-height:1.45}' +
    '.rst-opt{display:flex;gap:8px;align-items:flex-start;margin:0 0 8px;cursor:pointer;line-height:1.4}' +
    '.rst-opt input{margin-top:3px}' +
    '.rst-opt small{display:block;color:var(--text2)}' +
    '.rst-tbl-outer{border:1px solid var(--border);border-radius:6px;overflow:hidden;margin:12px 0}' +
    '.rst-tbl{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed}' +
    '.rst-tbl th,.rst-tbl td{padding:7px 10px;border-right:1px solid var(--border);border-bottom:1px solid var(--border);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums}' +
    '.rst-tbl th:last-child,.rst-tbl td:last-child{border-right:none}' +
    '.rst-tbl tbody tr:last-child td{border-bottom:none}' +
    '.rst-tbl thead th{background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;text-align:center;border-bottom:1px solid var(--border2)}' +
    '.rst-tbl td.n{text-align:right}' +
    '.rst-tbl th:first-child,.rst-tbl td:first-child{width:40%;text-align:left}' +
    '.rst-tbl td.rst-rm{background:var(--amber-dim);color:var(--text);font-weight:700}' +
    '.rst-rm-note{border-left:3px solid var(--amber);padding-left:8px}' +
    '.rst-list{margin:6px 0 0;padding-left:18px;color:var(--text2);word-break:break-word}' +
    '.rst-list small{font-size:11px}' +
    '.rst-det{margin:0 0 12px;color:var(--text)}' +
    '.rst-det summary{cursor:pointer;color:var(--text2);font-weight:600}' +
    '.rst-det b{display:block;margin-top:6px}' +
    '.rst-prog{color:var(--text2);margin:8px 0}';
  document.head.appendChild(st);
}

// Entry: parse the file, read current values, show the dialog.
function processRestoreFile(file) {
  if (!file) return;
  if (!file.name.toLowerCase().endsWith('.json')) {
    if (typeof showToast === 'function') showToast('Please drop a .json backup file');
    return;
  }
  var fr = new FileReader();
  fr.onload = function (ev) {
    var data;
    try {
      data = JSON.parse(ev.target.result);
    } catch (err) {
      if (typeof showToast === 'function') showToast('Invalid backup file');
      return;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      if (typeof showToast === 'function') showToast('Invalid backup file');
      return;
    }
    _restoreStart(data);
  };
  fr.readAsText(file);
}

// Reads the current values the backup keys compare against. Resolves to a
// context { backup, syncOn, useDB, scopeOf, getCurrent, server } or throws
// when the server cannot be read (caller aborts with zero writes).
async function _restoreContext(backup) {
  var syncOn = false;
  try {
    syncOn = window.CH_AUTH.backendMode() !== 'off';
  } catch (e) {}
  var useDB = typeof DB !== 'undefined' && DB.isReady();
  var all = useDB ? DB.getAll() : {};
  var keys = Object.keys(backup).filter(function (k) {
    return !RestoreMerge.isEngineKey(k);
  });
  function scopeOf(k) {
    if (!syncOn || _restoreIsLsKey(k)) return 'local';
    return DB.restoreScope(k);
  }
  var server = new Map();
  if (syncOn) {
    server = await DB.restoreFetchServer(
      keys.filter(function (k) {
        return scopeOf(k) !== 'local';
      }),
    );
  }
  function getCurrent(k) {
    if (scopeOf(k) !== 'local') return server.has(k) ? server.get(k).value : undefined;
    if (!_restoreIsLsKey(k) && all[k] !== undefined) return all[k];
    var raw = localStorage.getItem(k);
    return raw === null ? undefined : raw;
  }
  // A key the server holds as a tombstone was deleted on purpose.
  function isDeleted(k) {
    return syncOn && scopeOf(k) !== 'local' && server.has(k) && !!server.get(k).deleted;
  }
  // A key the server holds but could not return (read error, value over the
  // response cap): never written in any mode, listed as not changed.
  function isUnreadable(k) {
    return syncOn && scopeOf(k) !== 'local' && server.has(k) && !!server.get(k).unreadable;
  }
  return {
    backup: backup,
    syncOn: syncOn,
    useDB: useDB,
    scopeOf: scopeOf,
    getCurrent: getCurrent,
    isDeleted: isDeleted,
    isUnreadable: isUnreadable,
    server: server,
  };
}
function _restoreUnreadable(p) {
  return p.items.filter(function (i) {
    return i.unreadable;
  });
}
// Per-key result list after an apply: key, OK or failed with the HTTP status.
// One row per plan item, so a key that was not sent says why.
function _restoreResultTable(p, res) {
  var by = {};
  (res.results || []).forEach(function (r) {
    by[r.key] = r;
  });
  var rows = p.items.map(function (i) {
    var r = by[i.key];
    var st = r ? (r.ok ? 'OK' : 'Failed' + (r.httpStatus ? ' (HTTP ' + r.httpStatus + ')' : '')) : 'Not sent';
    var why = r
      ? r.action
      : i.held
        ? 'waits for your tick: would remove ' + i.removed + ' record(s)'
        : i.tombstoned
          ? 'deleted on the server on purpose'
          : i.unreadable
            ? 'could not read from the server'
            : 'already the same, no change';
    return (
      '<tr><td>' +
      _escHtml(i.key) +
      '</td><td class="' +
      (r && !r.ok ? 'rst-rm' : '') +
      '">' +
      st +
      '</td><td title="' +
      _escHtml(why) +
      '">' +
      _escHtml(why) +
      '</td></tr>'
    );
  });
  (p.skipped || []).forEach(function (s) {
    rows.push('<tr><td>' + _escHtml(s.key) + '</td><td>Skipped</td><td>' + _escHtml(s.why) + '</td></tr>');
  });
  if (!rows.length) return '';
  return (
    '<div class="rst-tbl-outer" id="rstResults"><table class="rst-tbl"><thead><tr><th>Key</th><th>Result</th><th>Detail</th></tr></thead><tbody>' +
    rows.join('') +
    '</tbody></table></div>'
  );
}
function _restoreUnreadableHtml(p) {
  var u = _restoreUnreadable(p);
  if (!u.length) return '';
  return (
    '<p class="rst-note rst-rm-note"><b>' +
    u.length +
    ' item(s) could not be read from the server. ' +
    (u.length === 1 ? 'It is' : 'They are') +
    ' not changed in any mode.</b></p><ul class="rst-list">' +
    u
      .map(function (i) {
        return (
          '<li>' +
          _escHtml(i.label) +
          ' <small>' +
          _escHtml(i.key) +
          ' (could not read from server, not changed)</small></li>'
        );
      })
      .join('') +
    '</ul>'
  );
}

// Writes one plan. Before ANY write, a safety copy with the current value of
// EVERY key that will be written (shared, per-user and local) downloads. If
// that fails, nothing is written. opts.safetyCopy === false skips the copy:
// programmatic callers on synthetic data only, the dialog never passes it.
// Resolves to { sent, failed, localDone }.
async function _restoreApply(ctx, p, opts, progress) {
  progress = progress || function () {};
  var syncOn = ctx.syncOn;
  var changed = p.items.filter(function (i) {
    return i.changed;
  });
  var sent = 0;
  var failed = [];
  var localDone = 0;
  // One row per plan item: { key, ok, action, httpStatus }. The dialog shows it after the apply.
  var results = [];
  try {
    if (changed.length && opts.safetyCopy !== false) {
      var before = {};
      changed.forEach(function (it) {
        var cv = ctx.getCurrent(it.key);
        if (cv !== undefined) before[it.key] = cv;
      });
      var d = new Date();
      var pad = function (n) {
        return String(n).padStart(2, '0');
      };
      var stamp =
        d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes());
      progress(
        syncOn ? 'Saving a copy of the current server data...' : 'Saving a copy of the current data on this device...',
      );
      try {
        _downloadJson(
          (syncOn ? 'CompanyHub-server-before-restore-' : 'CompanyHub-before-restore-') + stamp + '.json',
          before,
        );
      } catch (e) {
        throw new Error('could not save the safety copy: ' + (e && e.message));
      }
      await new Promise(function (r) {
        setTimeout(r, 400);
      });
    }
    // Owner keys first (customers, projects): a key that depends on a NEW
    // owner record is not sent when the owner's push failed.
    var FIRST = ['en_customers', 'en_projects'];
    var rank = function (i) {
      var n = FIRST.indexOf(i.key);
      return n === -1 ? FIRST.length : n;
    };
    var pushes = changed
      .filter(function (i) {
        return syncOn && ctx.scopeOf(i.key) !== 'local';
      })
      .sort(function (a, b) {
        return rank(a) - rank(b);
      });
    var locals = changed.filter(function (i) {
      return pushes.indexOf(i) === -1;
    });
    var failedKeys = {};
    for (var i = 0; i < pushes.length; i++) {
      progress(
        'Sending to server: ' + (i + 1) + ' of ' + pushes.length + ' (' + sent + ' sent, ' + failed.length + ' failed)',
      );
      var it = pushes[i];
      var dep = RestoreMerge.dependsOn(it.key, ctx.backup, ctx.getCurrent);
      if (dep && failedKeys[dep]) {
        failedKeys[it.key] = true;
        failed.push(it.key + ' (not sent: ' + dep + ' failed)');
        results.push({ key: it.key, ok: false, action: 'not sent: ' + dep + ' failed', httpStatus: null });
        continue;
      }
      var srvRow = ctx.server.get(it.key) || null;
      var r = await DB.restorePush(it.key, it.value, srvRow);
      if (r.ok) {
        sent++;
        results.push({
          key: it.key,
          ok: true,
          action: srvRow
            ? 'overwrote v' + srvRow.version + ' with v' + (srvRow.version + 1) + ', old copy kept in history'
            : 'inserted as v1',
          httpStatus: 200,
        });
      } else {
        failedKeys[it.key] = true;
        failed.push(it.key + ' (' + r.status + ')');
        results.push({ key: it.key, ok: false, action: String(r.status), httpStatus: r.httpStatus || null });
      }
    }
    for (var j = 0; j < locals.length; j++) {
      progress('Saving on this device: ' + (j + 1) + ' of ' + locals.length);
      var k = locals[j].key;
      var v = locals[j].value;
      if (_restoreIsLsKey(k) || !ctx.useDB) {
        localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
      } else {
        await DB.set(k, v);
      }
      localDone++;
      results.push({ key: k, ok: true, action: 'saved on this device', httpStatus: null });
    }
  } catch (err) {
    console.warn('[restore] failed:', err);
    failed.push('unexpected error: ' + (err && err.message));
  }
  return { sent: sent, failed: failed, localDone: localDone, results: results };
}

// A restore reads and writes the database. While DB.warmCache() is still running (DB.isReady() false) the cache is empty and _restoreContext
// sends every key to localStorage, where the page start (loadUtilityData, weather refresh) then finds only part of the data.
// So wait for the database first. Both events end the start-up: dbReady (IDB loaded) and dbLoadFailed (fallback store, isReady true).
function _restoreWaitDbReady() {
  if (typeof DB === 'undefined' || DB.isReady()) return Promise.resolve();
  return new Promise(function (resolve) {
    var poll = null;
    var done = function () {
      window.removeEventListener('dbReady', done);
      window.removeEventListener('dbLoadFailed', done);
      clearInterval(poll);
      resolve();
    };
    poll = setInterval(function () {
      if (DB.isReady()) done();
    }, 100);
    window.addEventListener('dbReady', done);
    window.addEventListener('dbLoadFailed', done);
  });
}

async function _restoreStart(backup, opts) {
  // UR-D1: replacing data from a backup file is for owners only (every entry: the file picker, a dropped file, the programmatic call).
  if (window.CH_AUTH && !window.CH_AUTH.requireOwner('Restore from a backup file')) return { sent: 0, failed: 0, localDone: 0, changed: 0, refused: true };
  var programmatic = !!(opts && opts.confirm === true);
  var ctx;
  try {
    if (!programmatic && typeof showToast === 'function') {
      var on = false;
      try {
        on = window.CH_AUTH.backendMode() !== 'off';
      } catch (e) {}
      if (on) showToast('Reading current server data...');
    }
    await _restoreWaitDbReady();
    ctx = await _restoreContext(backup);
  } catch (e) {
    console.warn('[restore] server read failed:', e);
    if (typeof showToast === 'function') {
      showToast('Restore stopped: could not read the current server data. Nothing was changed.', 'error', 8000);
    }
    if (programmatic) throw e;
    return;
  }
  if (!programmatic) {
    _restoreDialog(ctx);
    return;
  }
  // Programmatic path (scripts): no dialog. The safety-copy decision must be explicit.
  if (opts.safetyCopy !== true && opts.safetyCopy !== false) {
    throw new Error('restoreData: opts.safetyCopy must be true or false when confirm is true');
  }
  var mode = opts.mode || 'add';
  if (['add', 'merge', 'replace', 'backup-wins', 'newer-wins'].indexOf(mode) === -1) throw new Error('restoreData: unknown mode ' + mode);
  var p = RestoreMerge.plan(backup, ctx.getCurrent, mode, {
    isDeleted: ctx.isDeleted,
    isUnreadable: ctx.isUnreadable,
    restoreDeleted: opts.restoreDeleted || [],
    allowRemoval: opts.allowRemoval || [],
  });
  var res = await _restoreApply(ctx, p, opts, function (m) {
    console.log('[restore] ' + m);
  });
  res.changed = p.items.filter(function (i) {
    return i.changed;
  }).length;
  res.unreadable = _restoreUnreadable(p).map(function (i) {
    return i.key;
  });
  if (opts.reload !== false) {
    setTimeout(function () {
      location.reload();
    }, 300);
  }
  return res;
}

function _restoreDialog(ctx) {
  var backup = ctx.backup;
  var getCurrent = ctx.getCurrent;
  var scopeOf = ctx.scopeOf;
  var syncOn = ctx.syncOn;
  _restoreStyle();
  var old = document.getElementById('restoreDlgBg');
  if (old) old.remove();
  var bg = document.createElement('div');
  bg.id = 'restoreDlgBg';
  bg.className = 'modal-bg open';
  bg.innerHTML =
    '<div class="modal rst-modal" role="dialog" aria-label="Restore from backup">' +
    '<div class="modal-hdr"><div class="modal-title">Restore from backup</div>' +
    '<button class="modal-x" id="rstX" aria-label="Cancel">&#10005;</button></div>' +
    '<div class="modal-body" id="rstBody"></div>' +
    '<div class="modal-ftr" id="rstFtr"></div></div>';
  document.body.appendChild(bg);
  var body = bg.querySelector('#rstBody');
  var ftr = bg.querySelector('#rstFtr');
  var mode = 'add';
  var busy = false;
  function close() {
    if (!busy) bg.remove();
  }
  bg.querySelector('#rstX').onclick = close;

  var restoreDeleted = {}; // tombstoned keys the user ticked
  var allowRemoval = {}; // 'backup-wins' keys the user ticked although they would remove records
  function currentPlan() {
    return RestoreMerge.plan(backup, getCurrent, mode, {
      isDeleted: ctx.isDeleted,
      isUnreadable: ctx.isUnreadable,
      allowRemoval: Object.keys(allowRemoval).filter(function (k) {
        return allowRemoval[k];
      }),
      restoreDeleted: Object.keys(restoreDeleted).filter(function (k) {
        return restoreDeleted[k];
      }),
    });
  }
  function namesHtml(names, max) {
    var shown = names.slice(0, max);
    var more = names.length - shown.length;
    return (
      shown
        .map(function (n) {
          return '<li>' + _escHtml(n || '(no name)') + '</li>';
        })
        .join('') + (more > 0 ? '<li>and ' + more + ' more</li>' : '')
    );
  }
  var where = syncOn ? 'the shared server data' : 'this device';
  function opt(v, title, sub, hover) {
    return (
      '<label class="rst-opt"' +
      (hover ? ' title="' + _escHtml(hover) + '"' : '') +
      '><input type="radio" name="rstMode" value="' +
      v +
      '"' +
      (mode === v ? ' checked' : '') +
      '><span><b>' +
      title +
      '</b><small>' +
      sub +
      '</small></span></label>'
    );
  }
  function removedTotal(p) {
    return p.items.reduce(function (t, i) {
      return t + (i.changed ? i.removed || 0 : 0);
    }, 0);
  }
  function renderPreview() {
    var p = currentPlan();
    var rows = RestoreMerge.summarize(p.items);
    var changedItems = p.items.filter(function (i) {
      return i.changed;
    });
    var localOnly = changedItems.filter(function (i) {
      return scopeOf(i.key) === 'local';
    }).length;
    var html =
      '<p class="rst-note">' +
      (syncOn
        ? 'Sync is on. Restore compares the backup with the current server data. Both users share the server data.'
        : 'Sync is off. Restore compares the backup with the data on this device.') +
      ' Add, Merge, Merge keep newer and Make this backup the server copy never remove a record. Replace removes records that are not in the backup. A copy of the current data downloads before anything is written.</p>' +
      opt(
        'add',
        'Add missing only (recommended)',
        'Adds data that is not in ' + where + ' yet. Existing values never change. Nothing is removed.',
      ) +
      opt(
        'merge',
        'Merge (backup fills in blanks)',
        'Adds missing data. In a record that is in both, empty fields take the backup value. A value that is already filled in never changes. Nothing is removed.',
      ) +
      opt(
        'replace',
        'Replace',
        'Backup values replace the current values. This overwrites ' +
          where +
          ' and removes records that are not in the backup.',
      ) +
      opt(
        'backup-wins',
        'Make this backup the server copy',
        'Every value that differs takes the backup value, even if the server copy is newer. Customer, project and task lists are merged: a record in both takes the backup value, and a record only on the server stays. Old values are kept. A data set that would lose records waits for your tick.',
      ) +
      opt(
        'newer-wins',
        'Merge, keep whichever copy is newer',
        'Every value that differs takes the backup value, except a record that was changed on the server after the backup was made. That record keeps the server copy. Nothing is removed.',
        'Compares the last-changed date on each record. The newer copy stays. A record with no date takes the backup value. Old values are kept.',
      ) +
      '<div class="rst-tbl-outer"><table class="rst-tbl"><thead><tr><th>Data</th><th>Added</th><th>Updated</th><th>Kept</th>' +
      (mode === 'replace' ? '<th>Removed</th>' : '') +
      '</tr></thead><tbody>';
    if (!rows.length) html += '<tr><td colspan="5">The backup has no data to restore.</td></tr>';
    rows.forEach(function (r) {
      html +=
        '<tr><td title="' +
        _escHtml(r.label) +
        '">' +
        _escHtml(r.label) +
        '</td><td class="n">' +
        r.added +
        '</td><td class="n">' +
        r.updated +
        '</td><td class="n">' +
        r.kept +
        '</td>' +
        (mode === 'replace' ? '<td class="n' + (r.removed ? ' rst-rm' : '') + '">' + r.removed + '</td>' : '') +
        '</tr>';
    });
    html += '</tbody></table></div>';
    // Added records by name, per family.
    var named = rows.filter(function (r) {
      return r.names.filter(Boolean).length;
    });
    if (named.length) {
      html += '<details class="rst-det"><summary>What will be added</summary>';
      named.forEach(function (r) {
        html +=
          '<b>' + _escHtml(r.label) + '</b><ul class="rst-list">' + namesHtml(r.names.filter(Boolean), 30) + '</ul>';
      });
      html += '</details>';
    }
    html +=
      '<p class="rst-note">&quot;Kept&quot; means unchanged. Counts are records (projects, buildings, meters, bills, rows). Other data counts once per setting.' +
      (p.backupVersion ? ' Backup made with app version ' + _escHtml(p.backupVersion) + '.' : '') +
      (syncOn && localOnly ? ' ' + localOnly + ' changed item(s) stay on this device only.' : '') +
      '</p>';
    p.notes.forEach(function (note) {
      html += '<p class="rst-note rst-rm-note">' + _escHtml(note) + '</p>';
    });
    if (mode === 'backup-wins' || mode === 'newer-wins') {
      var newerKept = rows.reduce(function (n, r) {
        return n + (r.keptNewer || 0);
      }, 0);
      if (newerKept)
        html +=
          '<p class="rst-note">' +
          newerKept +
          (newerKept === 1 ? ' record is' : ' records are') + ' kept as it is: the server copy is newer than the backup copy.</p>';
      var overNames = [];
      rows.forEach(function (r) {
        overNames = overNames.concat(r.overwroteNewerNames || []);
      });
      if (overNames.length)
        html +=
          '<p class="rst-note rst-rm-note"><b>' +
          overNames.length +
          (overNames.length === 1 ? ' record has' : ' records have') + ' a newer server copy and will be overwritten by the backup:</b></p><ul class="rst-list">' +
          namesHtml(overNames, 30) +
          '</ul>';
    }
    html += _restoreUnreadableHtml(p);
    var held = p.items.filter(function (i) {
      return i.held || ((mode === 'backup-wins' || mode === 'newer-wins') && allowRemoval[i.key]);
    });
    if (held.length) {
      html +=
        '<p class="rst-note rst-rm-note"><b>' +
        held.length +
        ' item(s) would remove records that the backup does not have.</b> They are not sent unless you tick them.</p>';
      held.forEach(function (i) {
        html +=
          '<label class="rst-opt"><input type="checkbox" class="rstHeld" data-key="' +
          _escHtml(i.key) +
          '"' +
          (allowRemoval[i.key] ? ' checked' : '') +
          '><span>Send ' +
          _escHtml(i.label) +
          ' <small>' +
          _escHtml(i.key) +
          ' (removes ' +
          i.removed +
          ' record' +
          (i.removed === 1 ? '' : 's') +
          ')</small></span></label>';
      });
    }
    var tombs = p.items.filter(function (i) {
      return i.tombstoned;
    });
    if (tombs.length) {
      html +=
        '<p class="rst-note rst-rm-note"><b>' +
        tombs.length +
        ' item(s) were deleted on the server on purpose.</b> They stay deleted unless you tick them.</p>';
      tombs.forEach(function (i) {
        html +=
          '<label class="rst-opt"><input type="checkbox" class="rstTomb" data-key="' +
          _escHtml(i.key) +
          '"' +
          (restoreDeleted[i.key] ? ' checked' : '') +
          '><span>Restore ' +
          _escHtml(i.label) +
          ' <small>' +
          _escHtml(i.key) +
          '</small></span></label>';
      });
    }
    if (p.skipped.length) {
      html +=
        '<details class="rst-det"><summary>' +
        p.skipped.length +
        ' item(s) are never restored</summary><ul class="rst-list">' +
        p.skipped
          .map(function (s) {
            return '<li>' + _escHtml(s.key) + ' <small>' + _escHtml(s.why) + '</small></li>';
          })
          .join('') +
        '</ul></details>';
    }
    body.innerHTML = html;
    body.querySelectorAll('.rstHeld').forEach(function (cb) {
      cb.onchange = function () {
        allowRemoval[cb.getAttribute('data-key')] = cb.checked;
        renderPreview();
      };
    });
    body.querySelectorAll('.rstTomb').forEach(function (cb) {
      cb.onchange = function () {
        restoreDeleted[cb.getAttribute('data-key')] = cb.checked;
        renderPreview();
      };
    });
    var n = changedItems.length;
    if (mode === 'replace' && removedTotal(p)) {
      body.insertAdjacentHTML(
        'beforeend',
        '<p class="rst-note rst-rm-note"><b>Replace will remove ' +
          removedTotal(p) +
          ' record' +
          (removedTotal(p) === 1 ? '' : 's') +
          ' that ' +
          (removedTotal(p) === 1 ? 'is' : 'are') +
          ' not in the backup.</b> A copy of the current data downloads first.</p>',
      );
    }
    ftr.innerHTML =
      '<button class="btn btn-ghost" id="rstCancel">Cancel</button>' +
      '<button class="btn btn-em" id="rstApply"' +
      (n ? '' : ' disabled') +
      '>' +
      (n ? 'Restore (' + n + ' item' + (n === 1 ? '' : 's') + ' change)' : 'Nothing to change') +
      '</button>';
    ftr.querySelector('#rstCancel').onclick = close;
    ftr.querySelector('#rstApply').onclick = function () {
      if (mode === 'replace') renderReplaceConfirm();
      else apply(p);
    };
    body.querySelectorAll('input[name=rstMode]').forEach(function (r) {
      r.onchange = function () {
        mode = r.value;
        renderPreview();
      };
    });
  }
  function renderReplaceConfirm() {
    var rm = removedTotal(currentPlan());
    body.innerHTML =
      '<p class="rst-note"><b>Replace overwrites ' +
      where +
      '.</b> ' +
      (syncOn
        ? 'The server data is shared. Both users will see the backup values instead of the current values.'
        : 'The backup values replace the matching data on this device.') +
      ' <b>' +
      rm +
      ' record' +
      (rm === 1 ? '' : 's') +
      ' will be removed</b> because ' +
      (rm === 1 ? 'it is' : 'they are') +
      ' not in the backup. Keys that are not in the backup stay. A copy of the current data downloads first.</p>';
    ftr.innerHTML =
      '<button class="btn btn-ghost" id="rstBack">Go back</button>' +
      '<button class="btn btn-em" id="rstReplaceYes">Yes, overwrite ' +
      (syncOn ? 'shared data for both users' : 'this device') +
      '</button>';
    ftr.querySelector('#rstBack').onclick = renderPreview;
    ftr.querySelector('#rstReplaceYes').onclick = function () {
      apply(currentPlan());
    };
  }
  function progress(msg) {
    var el = body.querySelector('#rstProg');
    if (el) el.textContent = msg;
  }
  async function apply(p) {
    busy = true;
    body.innerHTML = '<p class="rst-prog" id="rstProg">Starting...</p>';
    ftr.innerHTML = '';
    var res = await _restoreApply(ctx, p, { safetyCopy: true }, progress);
    busy = false;
    var html =
      '<p class="rst-note"><b>Restore finished.</b> ' +
      (syncOn ? res.sent + ' sent to the server, ' + res.failed.length + ' failed. ' : '') +
      res.localDone +
      ' saved on this device.</p>';
    if (res.failed.length) {
      html +=
        '<p class="rst-note">These items were not sent. The server did not change for them:</p><ul class="rst-list">' +
        res.failed
          .map(function (f) {
            return '<li>' + _escHtml(f) + '</li>';
          })
          .join('') +
        '</ul>';
    }
    html += _restoreUnreadableHtml(p);
    html += _restoreResultTable(p, res);
    body.innerHTML = html;
    ftr.innerHTML = '<button class="btn btn-em" id="rstDone">Close and reload</button>';
    ftr.querySelector('#rstDone').onclick = function () {
      location.reload();
    };
  }
  renderPreview();
}
// siteRestore(): opens the file picker and the preview dialog.
// siteRestore(data, opts): programmatic API for scripts. `data` is the parsed
// backup object. opts: { mode: 'add'|'merge'|'replace', confirm: true,
// safetyCopy: true|false (required), reload: false to skip the reload }.
// Resolves to { sent, failed, localDone, changed }.
function siteRestore(data, opts) {
  // A refusal answers with the same shape as a restore that did nothing, so a caller that reads the result (res.changed, res.failed) never meets undefined.
  if (window.CH_AUTH && !window.CH_AUTH.requireOwner('Restore from a backup file')) return { sent: 0, failed: 0, localDone: 0, changed: 0, refused: true };
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    return _restoreStart(data, opts || {});
  }
  var inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json';
  inp.onchange = function (e) {
    processRestoreFile(e.target.files[0]);
  };
  inp.click();
}
// Drag-and-drop restore removed — restore is button-only now
/* Data menu: ONE sidebar button ("Data") that opens a small menu of the seven data tools.
   Single builder: every page's sidebar calls siteDataMenuToggle(this). Items call the existing handlers. */
var SITE_DATA_MENU_ITEMS = [
  { label: 'Backup', title: 'Backup all data', fn: function () { return window.__siteUI.backupData(); } },
  { label: 'Restore', title: 'Restore from backup', ownerOnly: true, fn: function () { return window.__siteUI.restoreData(); } },
  { label: 'Export PDFs', title: 'Separate, optional export of your bill PDFs, downloaded in batches (Backup does not include PDFs)', fn: function () { return window.__siteUI.exportPdfs(); } },
  { label: 'Import PDFs', title: 'Restore bill PDFs from files created by Export PDFs', fn: function () { return window.__siteUI.importPdfs(); } },
  { label: 'Compact PDF Storage', title: 'Collapse duplicate stored bill PDFs down to one copy each - frees local storage space', fn: function () { return compactPdfStorageUI(); } },
  { label: 'Export Buildings (CSV)', title: 'Download a CSV of every building across all projects', fn: function () { return exportAllBuildingsCSV(); } },
  { label: 'Export Meters (CSV)', title: 'Download a CSV of every meter across all projects', fn: function () { return exportAllMetersCSV(); } },
];
/* The site menu: ONE owner of every small action menu (the Data menu of the sidebar, the four menus of the Equipment Matrix toolbar).
   siteMenuToggle(btn, items): items = [{ label, title, fn, danger, separated }]. The menu id comes from the button id: siteDataBtn -> siteDataMenu.
   One menu is open at a time. It opens under the button over the page, closes on Escape, on a click outside and on Tab, and the arrow keys, Home and End move. */
var _siteMenuOpen = null; // { btn, menu }
function siteMenuClose(focusBtn) {
  if (!_siteMenuOpen) return;
  var open = _siteMenuOpen;
  _siteMenuOpen = null;
  open.menu.remove();
  document.removeEventListener('mousedown', siteMenuOutside, true);
  document.removeEventListener('keydown', siteMenuKey, true);
  open.btn.setAttribute('aria-expanded', 'false');
  if (focusBtn) open.btn.focus();
}
function siteMenuOutside(e) {
  if (_siteMenuOpen && !_siteMenuOpen.menu.contains(e.target) && !_siteMenuOpen.btn.contains(e.target)) siteMenuClose(false);
}
function siteMenuKey(e) {
  if (!_siteMenuOpen) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    siteMenuClose(true);
    return;
  }
  if (e.key === 'Tab') {
    siteMenuClose(false);
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
    e.preventDefault();
    var items = Array.prototype.slice.call(_siteMenuOpen.menu.querySelectorAll('[role=menuitem]'));
    var i = items.indexOf(document.activeElement);
    if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = items.length - 1;
    else i = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[i].focus();
  }
}
function siteMenuToggle(btn, items) {
  if (!btn || !btn.id) return;
  var wasThisButton = !!_siteMenuOpen && _siteMenuOpen.btn === btn;
  siteMenuClose(wasThisButton);
  if (wasThisButton) return;
  if (!document.getElementById('siteMenuStyle')) {
    var st = document.createElement('style');
    st.id = 'siteMenuStyle';
    st.textContent =
      '.site-menu{position:fixed;z-index:var(--z-modal,800);display:flex;flex-direction:column;gap:2px;padding:4px;' +
      'background:var(--s2);border:1px solid var(--border);border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,.35);' +
      'max-height:calc(100vh - 16px);overflow-y:auto;box-sizing:border-box;width:max-content;max-width:calc(100vw - 16px)}' +
      '.site-menu button{display:block;width:100%;text-align:left;padding:8px 10px;border:0;border-radius:6px;' +
      'background:transparent;color:var(--text);font-family:var(--font);font-size:12px;cursor:pointer;min-height:32px;white-space:nowrap}' +
      '.site-menu button:hover,.site-menu button:focus{background:var(--s3);color:var(--accent);outline:none}' +
      '.site-menu button.site-menu-danger{color:var(--red)}' +
      '.site-menu button.site-menu-danger:hover,.site-menu button.site-menu-danger:focus{color:var(--red);background:var(--s3)}' +
      '.site-menu .site-menu-line{height:1px;margin:2px 4px;background:var(--border)}';
    document.head.appendChild(st);
  }
  var m = document.createElement('div');
  m.id = btn.id.replace(/Btn$/, '') + 'Menu';
  m.className = 'site-menu';
  m.setAttribute('role', 'menu');
  items.forEach(function (it) {
    if (it.separated) {
      var line = document.createElement('div');
      line.className = 'site-menu-line';
      line.setAttribute('role', 'separator');
      m.appendChild(line);
    }
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    if (it.danger) b.className = 'site-menu-danger';
    b.textContent = it.label;
    b.title = it.title || '';
    // UR-D1: an owner-only item shows, disabled, with the plain reason.
    if (it.ownerOnly && window.CH_AUTH && !window.CH_AUTH.isOwner()) {
      b.disabled = true;
      b.title = 'Only an owner can do this';
    }
    b.addEventListener('click', function () {
      siteMenuClose(false);
      it.fn();
    });
    m.appendChild(b);
  });
  document.body.appendChild(m);
  var r = btn.getBoundingClientRect();
  m.style.minWidth = Math.min(Math.max(r.width, 160), window.innerWidth - 16) + 'px'; // 160 px minimum: the Data button is narrow in the sidebar icon rail
  var w = m.offsetWidth;
  m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
  var h = m.offsetHeight;
  if (r.top - h - 4 >= 8) {
    m.style.top = r.top - h - 4 + 'px';
  } else if (r.bottom + h + 4 <= window.innerHeight - 8) {
    m.style.top = r.bottom + 4 + 'px';
  } else {
    m.style.top = '8px';
  }
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-expanded', 'true');
  _siteMenuOpen = { btn: btn, menu: m };
  document.addEventListener('mousedown', siteMenuOutside, true);
  document.addEventListener('keydown', siteMenuKey, true);
  m.querySelector('[role=menuitem]').focus();
}
function siteDataMenuToggle(btn) {
  btn = btn || document.getElementById('siteDataBtn');
  if (!btn) return;
  btn.id = 'siteDataBtn';
  siteMenuToggle(btn, SITE_DATA_MENU_ITEMS);
}

/* Init saved settings on load */
document.addEventListener('DOMContentLoaded', function () {
  uiCustomApply();
  try {
    var s = JSON.parse(localStorage.getItem('ch_settings') || '{}');
  } catch (e) {}
  if (!document.getElementById('siteSettingsOverlay')) siteBuildSettingsModal();
  // Auto-show release notes based on user preference.
  // Delay 800ms so the page finishes rendering before the modal appears.
  setTimeout(function () {
    openReleaseNotesIfNeeded();
  }, 800);
});

/* Build settings modal */
var COLOR_PRESETS = [
  { name: 'Blue', hex: '#3b82f6' },
  { name: 'Teal', hex: '#14b8a6' },
  { name: 'Violet', hex: '#8b5cf6' },
  { name: 'Rose', hex: 'var(--red)' },
  { name: 'Amber', hex: '#f59e0b' },
  { name: 'Emerald', hex: '#10b981' },
  { name: 'Sky', hex: '#0ea5e9' },
  { name: 'Orange', hex: '#f97316' },
];
function siteBuildSettingsModal() {
  var s = {};
  try {
    s = JSON.parse(localStorage.getItem('ch_settings') || '{}');
  } catch (e) {}
  var accent = s.accentColor || '#3b82f6';
  var theme = chTheme.stored();
  var uc = s.uiCustom || { fonts: {} };
  var ucf = uc.fonts || {};
  var fontOpts = UI_CUSTOM_SAFE_FONTS.map(function (f) {
    return '<option value="' + f + '"' + ((ucf.bodyFont || 'Outfit') === f ? ' selected' : '') + '>' + f + '</option>';
  }).join('');
  var headFontOpts = UI_CUSTOM_SAFE_FONTS.map(function (f) {
    return '<option value="' + f + '"' + ((ucf.headFont || 'Outfit') === f ? ' selected' : '') + '>' + f + '</option>';
  }).join('');

  var swatches = COLOR_PRESETS.map(function (c) {
    return (
      '<div class="color-swatch' +
      (accent === c.hex ? ' active' : '') +
      '" data-color="' +
      c.hex +
      '" style="background:' +
      c.hex +
      '" title="' +
      c.name +
      '" onclick="siteSwatchClick(this)"></div>'
    );
  }).join('');

  var el = document.createElement('div');
  el.id = 'siteSettingsOverlay';
  el.className = 'settings-overlay';
  el.onclick = function (e) {
    if (e.target === el) siteCloseSettings();
  };
  el.innerHTML =
    '<div class="settings-modal">' +
    '<div class="settings-hdr">' +
    '<span class="settings-title">&#9881; Settings</span>' +
    '<button class="settings-x" onclick="siteCloseSettings()">&#10005;</button>' +
    '</div>' +
    '<div class="settings-body">' +
    '<div class="settings-section">' +
    '<div class="settings-section-title">Display Mode</div>' +
    '<div class="settings-row">' +
    '<div><div class="settings-row-label">Light / Dark Mode</div><div class="settings-row-sub">Choose your preferred color scheme, or follow your device with System</div></div>' +
    '<div class="theme-pills">' +
    '<button class="theme-pill' +
    (theme === 'dark' ? ' active' : '') +
    '" data-theme="dark" onclick="siteApplyTheme(\'dark\')">&#127769; Dark</button>' +
    '<button class="theme-pill' +
    (theme === 'light' ? ' active' : '') +
    '" data-theme="light" onclick="siteApplyTheme(\'light\')">&#9728;&#65039; Light</button>' +
    '<button class="theme-pill' +
    (theme === 'system' ? ' active' : '') +
    '" data-theme="system" onclick="siteApplyTheme(\'system\')">&#128187; System</button>' +
    '</div>' +
    '</div>' +
    '</div>' +
    '<div class="settings-section">' +
    '<div class="settings-section-title">Accent Color</div>' +
    '<div class="settings-row" style="flex-direction:column;align-items:flex-start;gap:10px;">' +
    '<div class="color-swatches" id="siteColorSwatches">' +
    swatches +
    '</div>' +
    '<div class="custom-color-row">' +
    '<input type="color" class="custom-color-input" id="siteCustomColor" value="' +
    accent +
    '" oninput="siteCustomColorChange(this.value)">' +
    '<span class="custom-color-label">Custom color</span>' +
    '</div>' +
    '</div>' +
    '</div>' +
    '<div class="settings-section">' +
    '<div class="settings-section-title">Project Default Tab</div>' +
    '<div class="settings-row">' +
    '<div><div class="settings-row-label">Tab shown when opening a project</div><div class="settings-row-sub">Dashboard or last used tab</div></div>' +
    '<select class="settings-select" onchange="sset(\'ch_defaultProjTab\',this.value)">' +
    '<option value="dashboard"' +
    (sget('ch_defaultProjTab', 'dashboard') === 'dashboard' ? ' selected' : '') +
    '>Dashboard</option>' +
    '<option value="last"' +
    (sget('ch_defaultProjTab', 'dashboard') === 'last' ? ' selected' : '') +
    '>Last Used Tab</option>' +
    '</select>' +
    '</div>' +
    '</div>' +
    '<div class="settings-section">' +
    '<div class="settings-section-title">Default Export Format</div>' +
    '<div class="settings-row">' +
    '<div><div class="settings-row-label">Utility data export</div><div class="settings-row-sub">Formats pre-checked when the Export Data modal opens. You can still override per export.</div></div>' +
    '<div style="display:flex;gap:14px;align-items:center;font-size:13px">' +
    '<label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" id="siteDefExpJson" ' +
    (s.defaultExportFormat && s.defaultExportFormat.json === false ? '' : 'checked') +
    ' onchange="siteSetDefaultExportFormat(\'json\', this.checked)"> JSON</label>' +
    '<label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" id="siteDefExpCsv" ' +
    (s.defaultExportFormat && s.defaultExportFormat.csv === true ? 'checked' : '') +
    ' onchange="siteSetDefaultExportFormat(\'csv\', this.checked)"> CSV</label>' +
    '</div>' +
    '</div>' +
    '</div>' +
    '<div class="settings-section">' +
    '<div class="settings-section-title">Default Table Settings</div>' +
    '<div class="settings-row" style="flex-direction:column;align-items:stretch;gap:12px">' +
    '<div><div class="settings-row-label">Bills data table defaults</div><div class="settings-row-sub">Applied to meters without individual table settings</div></div>' +
    _siteBuildDefaultTableSection(s) +
    '</div>' +
    '<div class="settings-row" style="border-top:1px solid var(--border);padding-top:12px;margin-top:4px">' +
    '<div><div class="settings-row-label">Reset individual meters</div><div class="settings-row-sub">Clear all per-meter table customizations so every meter uses these defaults</div></div>' +
    '<button class="btn btn-ghost" style="color:var(--red);border-color:var(--red)" onclick="siteResetAllMeterTableSettings()">Reset All Meters</button>' +
    '</div>' +
    '</div>' +
    '<div class="settings-section">' +
    '<div class="settings-section-title">Fonts &amp; Text Size</div>' +
    '<div class="settings-row">' +
    '<div><div class="settings-row-label">Body Font</div><div class="settings-row-sub">Main text across the site</div></div>' +
    '<select class="settings-select" onchange="uiCustomSetFont(\'bodyFont\',this.value)">' +
    fontOpts +
    '</select>' +
    '</div>' +
    '<div class="settings-row">' +
    '<div><div class="settings-row-label">Heading Font</div><div class="settings-row-sub">Titles and section headers</div></div>' +
    '<select class="settings-select" onchange="uiCustomSetFont(\'headFont\',this.value)">' +
    headFontOpts +
    '</select>' +
    '</div>' +
    '<div class="settings-row">' +
    '<div><div class="settings-row-label">Base Text Size</div><div class="settings-row-sub">' +
    (ucf.baseSize || 14) +
    'px</div></div>' +
    '<input type="range" min="12" max="18" value="' +
    (ucf.baseSize || 14) +
    '" style="width:140px" oninput="uiCustomSetFontSize(\'baseSize\',parseInt(this.value),this)">' +
    '</div>' +
    '<div class="settings-row">' +
    '<div><div class="settings-row-label">Sidebar Text Size</div><div class="settings-row-sub">' +
    (ucf.sidebarSize || 14) +
    'px</div></div>' +
    '<input type="range" min="11" max="15" value="' +
    (ucf.sidebarSize || 14) +
    '" style="width:140px" oninput="uiCustomSetFontSize(\'sidebarSize\',parseInt(this.value),this)">' +
    '</div>' +
    '</div>' +
    '<div class="settings-section">' +
    '<div class="settings-section-title">Calculation Transparency</div>' +
    '<div class="settings-row">' +
    '<div><div class="settings-row-label">Show Calculations</div><div class="settings-row-sub">Display a &#402; badge on computed values &mdash; click to see the formula</div></div>' +
    '<label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" ' +
    (uc.showCalcFormulas ? 'checked' : '') +
    ' onchange="uiCustomToggleCalc(this.checked);this.nextSibling.nodeValue=this.checked?\' On\':\' Off\'">' + (uc.showCalcFormulas ? ' On' : ' Off') + '</label>' +
    '</div>' +
    '</div>' +
    '<div class="settings-section">' +
    '<div class="settings-section-title">Tooltips &amp; Help</div>' +
    '<div class="settings-row">' +
    '<div><div class="settings-row-label">Show Tooltips</div><div class="settings-row-sub">Show contextual help bubbles on key areas of the app</div></div>' +
    '<label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="siteTooltipsChk" ' +
    (chGetSetting('showTooltips', true) ? 'checked' : '') +
    ' onchange="chSetSetting(\'showTooltips\',this.checked);this.nextSibling.nodeValue=this.checked?\' On\':\' Off\'">' + (chGetSetting('showTooltips', true) ? ' On' : ' Off') + '</label>' +
    '</div>' +
    '<div class="settings-row">' +
    '<div><div class="settings-row-label">Show Quick Start Guide</div><div class="settings-row-sub">Display the step-by-step guide automatically on first visit</div></div>' +
    '<label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="siteQsChk" ' +
    (chGetSetting('showQuickStart', true) ? 'checked' : '') +
    ' onchange="chSetSetting(\'showQuickStart\',this.checked);this.nextSibling.nodeValue=this.checked?\' On\':\' Off\'">' + (chGetSetting('showQuickStart', true) ? ' On' : ' Off') + '</label>' +
    '</div>' +
    '<div class="settings-row">' +
    '<div><div class="settings-row-label">Reset Dismissed Tips</div><div class="settings-row-sub">Show all tips again even if you clicked &ldquo;don&rsquo;t show again&rdquo;</div></div>' +
    '<button class="btn btn-ghost btn-sm" onclick="chResetDismissedTips()">Reset Tips</button>' +
    '</div>' +
    '<div class="settings-row">' +
    '<div><div class="settings-row-label">Open Quick Start Guide</div><div class="settings-row-sub">Step-by-step walkthrough of the Energy Department workflow</div></div>' +
    '<button class="btn btn-em btn-sm" onclick="siteCloseSettings();openQuickStart()">Open Guide</button>' +
    '</div>' +
    '</div>' +
    '<div class="settings-section">' +
    '<div class="settings-section-title">Layout Management</div>' +
    '<div class="settings-row">' +
    '<div><div class="settings-row-label">Export / Import</div><div class="settings-row-sub">Save your customizations to a file or load from a previous export</div></div>' +
    '<div style="display:flex;gap:8px">' +
    '<button class="btn btn-ghost btn-sm" onclick="uiCustomExport()">Export</button>' +
    '<button class="btn btn-ghost btn-sm" onclick="uiCustomImport()">Import</button>' +
    '</div>' +
    '</div>' +
    '<div class="settings-row" style="border-top:1px solid var(--border);padding-top:12px;margin-top:4px">' +
    '<div><div class="settings-row-label">Reset All Customizations</div><div class="settings-row-sub">Clear all font, color, and layout preferences</div></div>' +
    '<button class="btn btn-ghost" style="color:var(--red);border-color:var(--red)" onclick="uiCustomResetAll()">Reset All</button>' +
    '</div>' +
    '</div>' +
    '<div class="settings-section">' +
    '<div class="settings-section-title">What\'s New Popup</div>' +
    '<div class="settings-row">' +
    '<div><div class="settings-row-label">Show What\'s New</div><div class="settings-row-sub">When to show the release notes popup on page load</div></div>' +
    '<select class="settings-select" id="siteRnShowMode" onchange="siteSetRnShowMode(this.value)">' +
    '<option value="on-update"' +
    ((s.rnShowMode || 'on-update') === 'on-update' ? ' selected' : '') +
    '>Show on version updates</option>' +
    '<option value="always"' +
    (s.rnShowMode === 'always' ? ' selected' : '') +
    '>Show every login</option>' +
    '<option value="never"' +
    (s.rnShowMode === 'never' ? ' selected' : '') +
    '>Never show</option>' +
    '</select>' +
    '</div>' +
    '</div>' +
    '</div>' +
    '</div>';
  document.body.appendChild(el);
}
function siteSwatchClick(el) {
  document.querySelectorAll('#siteColorSwatches .color-swatch').forEach(function (s) {
    s.classList.remove('active');
  });
  el.classList.add('active');
  var hex = el.getAttribute('data-color');
  siteApplyAccent(hex);
  var ci = document.getElementById('siteCustomColor');
  if (ci) ci.value = hex;
}
function siteCustomColorChange(hex) {
  document.querySelectorAll('#siteColorSwatches .color-swatch').forEach(function (s) {
    s.classList.toggle('active', s.getAttribute('data-color').toLowerCase() === hex.toLowerCase());
  });
  siteApplyAccent(hex);
}
function siteSetDefaultExportFormat(fmt, checked) {
  try {
    var s = JSON.parse(localStorage.getItem('ch_settings') || '{}');
    if (!s.defaultExportFormat || typeof s.defaultExportFormat !== 'object') {
      s.defaultExportFormat = { json: true, csv: false };
    }
    s.defaultExportFormat[fmt] = !!checked;
    localStorage.setItem('ch_settings', JSON.stringify(s));
  } catch (e) {}
}
function siteSetRnShowMode(val) {
  try {
    var s = JSON.parse(localStorage.getItem('ch_settings') || '{}');
    s.rnShowMode = val;
    localStorage.setItem('ch_settings', JSON.stringify(s));
  } catch (e) {}
}

/* Default Table Settings helpers */
function _siteGetDefaultTableSettings() {
  try {
    var s = JSON.parse(localStorage.getItem('ch_settings') || '{}');
    var d = s.defaultTableSettings;
    if (d && typeof d === 'object') {
      return {
        mode: d.mode === 'condensed' ? 'condensed' : 'detailed',
        hidden: Array.isArray(d.hidden) ? d.hidden : [],
      };
    }
  } catch (e) {}
  return { mode: 'detailed', hidden: [] };
}
function _siteSaveDefaultTableSettings(state) {
  try {
    var s = JSON.parse(localStorage.getItem('ch_settings') || '{}');
    s.defaultTableSettings = state;
    localStorage.setItem('ch_settings', JSON.stringify(s));
  } catch (e) {}
}
function _siteDefaultTableColItems(mode) {
  var SKIP = new Set([
    'start',
    'end',
    'numberOfDays',
    'utilityCompany',
    'customerName',
    'serviceAddress',
    'accountNumber',
    'meterNumber',
  ]);
  var seen = new Set();
  var items = [];
  if (mode === 'condensed') {
    var commodities = ['Electric', 'Gas', 'Water', 'Sewer', 'Stormwater', 'Propane'];
    for (var ci = 0; ci < commodities.length; ci++) {
      var cats = CONDENSED_CATEGORIES[commodities[ci]];
      if (!cats) continue;
      for (var j = 0; j < cats.length; j++) {
        if (!seen.has(cats[j].label)) {
          seen.add(cats[j].label);
          items.push({ key: cats[j].label, label: cats[j].label });
        }
      }
    }
  } else {
    var commodities = ['Electric', 'Gas', 'Water', 'Sewer', 'Stormwater', 'Propane'];
    for (var ci = 0; ci < commodities.length; ci++) {
      var schema = _billSchemaFor(commodities[ci]);
      for (var j = 0; j < schema.length; j++) {
        var e = schema[j];
        if (e.section || SKIP.has(e.key) || seen.has(e.key)) continue;
        seen.add(e.key);
        items.push({ key: e.key, label: e.label });
      }
    }
  }
  return items;
}
function _siteBuildDefaultTableSection(s) {
  var state = _siteGetDefaultTableSettings();
  var items = _siteDefaultTableColItems(state.mode);
  var hiddenSet = {};
  for (var i = 0; i < state.hidden.length; i++) hiddenSet[state.hidden[i]] = true;
  var toggle =
    '<div style="display:flex;gap:6px">' +
    '<button class="bts-view-btn' +
    (state.mode === 'detailed' ? ' sel' : '') +
    '" onclick="siteSetDefaultTableMode(\'detailed\')" style="padding:5px 14px;border-radius:6px;border:1px solid var(--border);background:' +
    (state.mode === 'detailed' ? 'var(--accent)' : 'transparent') +
    ';color:' +
    (state.mode === 'detailed' ? '#fff' : 'var(--text2)') +
    ';cursor:pointer;font-size:12px">Detailed</button>' +
    '<button class="bts-view-btn' +
    (state.mode === 'condensed' ? ' sel' : '') +
    '" onclick="siteSetDefaultTableMode(\'condensed\')" style="padding:5px 14px;border-radius:6px;border:1px solid var(--border);background:' +
    (state.mode === 'condensed' ? 'var(--accent)' : 'transparent') +
    ';color:' +
    (state.mode === 'condensed' ? '#fff' : 'var(--text2)') +
    ';cursor:pointer;font-size:12px">Condensed</button>' +
    '</div>';
  var colLabel =
    '<div style="font-size:12px;color:var(--text3);margin-top:8px">Columns shown (' +
    (state.mode === 'condensed' ? 'condensed categories' : 'detailed fields') +
    ')</div>';
  var COL_TOOLTIPS = {
    'RkVA Charge':
      'RKVA — Reactive kilovolt-amperes. A power factor charge on large commercial bills. Leave unchecked if not on your bills.',
    'Actual RKVA':
      'RKVA — Reactive kilovolt-amperes. The measured reactive power quantity billed. Leave unchecked if not on your bills.',
    'ECA Charge':
      'ECA — Energy Cost Adjustment. A fuel cost pass-through charge. Enable only if present on your bills.',
    'EER Charge': 'EER — Energy Efficiency Rider. A rate adjustment charge. Enable only if present on your bills.',
    'PTS Charge': 'PTS — Prairie Transition Surcharge (Evergy). Enable only if present on your bills.',
    'TDC kW Charge':
      'TDC — Transmission & Distribution Charge. A demand-based charge. Enable if present on your bills.',
    'TDC kW': 'TDC — Transmission & Distribution Charge demand quantity (kW). Enable if present on your bills.',
  };
  var rows = '';
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    var esc = String(it.key).replace(/"/g, '&quot;');
    var tip = COL_TOOLTIPS[it.label] || COL_TOOLTIPS[it.key] || '';
    var tipAttr = tip ? ' title="' + tip.replace(/"/g, '&quot;') + '"' : '';
    var tipCursor = tip ? ';cursor:help' : '';
    rows +=
      '<label' +
      tipAttr +
      ' style="display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;padding:2px 0' +
      tipCursor +
      '">' +
      '<input type="checkbox" data-dts-key="' +
      esc +
      '"' +
      (hiddenSet[it.key] ? '' : ' checked') +
      ' onchange="siteDefaultTableToggleCol(\'' +
      esc +
      '\', this.checked)"> ' +
      it.label +
      '</label>';
  }
  return (
    toggle +
    colLabel +
    '<div id="siteDefaultTableCols" style="max-height:220px;overflow-y:auto;display:flex;flex-direction:column;gap:1px;padding:6px 0">' +
    rows +
    '</div>'
  );
}
function siteSetDefaultTableMode(mode) {
  var state = _siteGetDefaultTableSettings();
  state.mode = mode === 'condensed' ? 'condensed' : 'detailed';
  state.hidden = [];
  _siteSaveDefaultTableSettings(state);
  var overlay = document.getElementById('siteSettingsOverlay');
  if (overlay) overlay.remove();
  siteBuildSettingsModal();
  siteOpenSettings();
}
function siteDefaultTableToggleCol(key, checked) {
  var state = _siteGetDefaultTableSettings();
  var set = {};
  for (var i = 0; i < state.hidden.length; i++) set[state.hidden[i]] = true;
  if (checked) {
    delete set[key];
  } else {
    set[key] = true;
  }
  state.hidden = Object.keys(set);
  _siteSaveDefaultTableSettings(state);
}
async function siteResetAllMeterTableSettings() {
  if (!(await confirmAsync('Reset all individual meter table settings? Meters will use the site default.'))) return;
  var toRemove = [];
  for (var i = 0; i < localStorage.length; i++) {
    var k = localStorage.key(i);
    if (k && k.indexOf('bills_view_state_') === 0) toRemove.push(k);
  }
  for (var i = 0; i < toRemove.length; i++) localStorage.removeItem(toRemove[i]);
  if (typeof showToast === 'function')
    showToast('All meter table settings reset to default (' + toRemove.length + ' cleared)');
  if (typeof renderMeterWorkspace === 'function') renderMeterWorkspace();
}

/* ── RELEASE NOTES ── */
/* Single source of truth for all release notes.
   - Field names: v (version string), date (ISO date), items (array of {type, text})
   - Item types: 'feature' (+), 'fix' (checkmark), 'change' (bullet)
   - Sorted descending — index 0 is always the current/latest release.
   - ch_seen_version localStorage key stores the last version the user saw.
   - The key format matches RELEASE_NOTES[0].v (e.g. 'v2026.05.27.391').
   site-ui.js delegates to this array and should NOT maintain its own copy.
*/
var RELEASE_NOTES = [
  { v: 'v2026.12.31.538', date: '2026-12-31', title: 'Equipment Check is easier to read', items: [ { type: 'change', text: 'Equipment Check opens with a short list: each building, how many units to check, and the date of its newest data. Click a building to see its units, what is wrong and what to do first. Click a unit to see its problems and its graph.' }, { type: 'change', text: 'The building tree stays closed until you open it. The colored tags are gone, and the loading text is in one line at the bottom.' }, { type: 'fix', text: 'A building with no tested unit now says "Not checked yet". Before, it said that no problem was found.' } ] },
  { v: 'v2026.12.31.537', date: '2026-12-31', title: 'Less work after each save', items: [ { type: 'fix', text: 'After a save, the site calculated the Cost Estimate summary again when no data had changed. It now keeps the result until a value changes.' }, { type: 'changed', text: 'Equipment Check, Graph: the CSV file is written by the same function as the other CSV files of the site.' } ] },
  { v: 'v2026.12.31.536', date: '2026-12-31', title: 'Bill reader: a printed demand is never replaced by a guess', items: [ { type: 'fix', text: 'Bill reader: the printed facilities demand and billed demand stay as printed. An old rule replaced them with the highest demand and carried it to the next bills. That rule is removed.' }, { type: 'fix', text: 'Bill reader: a delivery charge that is billed by usage is no longer read as a demand.' }, { type: 'fix', text: 'Bill reader: a demand line whose printed quantity and rate do not give the printed charge holds the bill and shows the numbers.' }, { type: 'fix', text: 'Bill reader: a held bill also names a meter value that a second read makes doubtful.' }, ] },
  { v: 'v2026.12.31.535', date: '2026-12-31', title: 'Bill reader: more misread digits are held, fewer good bills are held', items: [ { type: 'fix', text: 'Bill reader: the demand, reactive demand and usage cells of the meter row are read a second time. When the two reads do not agree, the bill is held and both values show.' }, { type: 'fix', text: 'Bill reader: a read date that does not agree with the printed number of days, or a rate schedule that is not a code of the utility, holds the bill.' }, { type: 'fix', text: 'Bill reader: water bills with a long or short period are not held when the printed number of days proves the dates.' }, { type: 'fix', text: 'Bill reader: a large gas usage that the printed charge proves is kept. Before, the field was left blank.' }, ] },
  { v: 'v2026.12.31.534', date: '2026-12-31', title: 'Equipment Matrix and Calendar open faster', items: [ { type: 'fix', text: 'Equipment Matrix: the Audit, Counts, Sequence and Summary views open faster. The numbers are the same.' }, { type: 'fix', text: 'Calendar: the to-do card opens faster, and a change of another person shows at once in the counts and the list.' }, { type: 'fix', text: 'Equipment Check: the loading line of the trend folder shows once.' }, ] },
  { v: 'v2026.12.31.533', date: '2026-12-31', title: 'Equipment Check: the graph of each problem, one page for all equipment',
    items: [
      { type: 'new', text: 'Equipment Check: a click on a problem opens the graph with the points of that problem, at the time when it happened. The graph has ranges, averages, templates, an export, and the air handler of the unit.' },
      { type: 'new', text: 'Equipment Check, Import: one place for point list reports, trend zip files, the program update date and the saved reports. A file that is not used is named with its reason.' },
      { type: 'changed', text: 'The pages Trend Graphs and VAV Check are removed. Their functions are in Equipment Check. All saved reports, results and trends are kept.' },
      { type: 'fix', text: 'Trend Graph tab of a project: the date and time of the program update is no longer drawn on the chart.' },
    ] },
  { v: 'v2026.12.31.532', date: '2026-12-31', title: 'Faster clicks; Sync status names the item',
    items: [
      { type: 'changed', text: 'The Calendar, the Dashboard, the Cost Estimate and the Equipment Matrix show a change right after the click. A long calculation shows a note while it runs.' },
      { type: 'fix', text: 'Sync status: a value that the server already has is no longer counted as "not sent". An item that is only in this browser is shown with its project, its cause and its time.' },
      { type: 'fix', text: 'Building Comparison: the table and the names of the chart fit on a small screen.' },
    ] },
  { v: 'v2026.12.31.531', date: '2026-12-31', title: 'Owner-only actions, contractor prices, 2027 targets',
    items: [
      { type: 'new', text: 'Owners: only an owner can delete a project, clear a whole page, restore a backup, change contract fields, remove a presented mark or replace a contract baseline. The rule starts when the owner list is set up.' },
      { type: 'new', text: 'Service Proposal: a contractor quote is a row of its own, Contractor Work, at the price of the client (quote, overhead and profit). It is not in the option totals.' },
      { type: 'changed', text: 'Energy Savings and Cost Estimate: net cost and payback use the client price of a contractor quote.' },
      { type: 'changed', text: 'Reports: the savings targets of contract year 2 and later go up each year by the escalation of the contract.' },
      { type: 'changed', text: 'Utility Audit: the gas cost holds the customer charge of the bill.' },
      { type: 'changed', text: 'Annual and custom reports: Goal % is the share of the contract target of the building, and the regression appendix shows no second savings number. Presented reports do not change.' },
    ] },
  { v: 'v2026.12.31.530', date: '2026-12-31', title: 'Building comparison shows the use of every building',
    items: [
      { type: 'fix', text: 'Utility Data, building comparison: a building shows its Energy Use Intensity and cost also when its meters are not in the savings baseline. Savings % still uses only the meters of the baseline.' },
      { type: 'fix', text: 'ENERGY STAR estimate: a courthouse and a bank branch are ranked against offices, as the EPA score does.' },
    ] },
  { v: 'v2026.12.30.529', date: '2026-12-30', title: 'Bill reader: wrong values are held, not saved',
    items: [
      { type: 'fix', text: 'PDF / OCR: an electric bill is held for review when its meter reads, difference, multiplier and kWh do not agree with each other. The message names the printed numbers.' },
      { type: 'changed', text: 'PDF / OCR: on a City water, sewer and gas bill, billing dates are never copied from another bill of the file. A bill whose dates do not read is held.' },
      { type: 'fix', text: 'PDF / OCR: a kWh value that the meter rows prove is no longer replaced by a value from the charge lines.' },
      { type: 'fix', text: 'PDF / OCR: a summary page with no details is listed as a page, not made into a bill.' },
      { type: 'changed', text: 'PDF / OCR: a bill is no longer held only because a customer name or an address has another spelling on another bill. The difference is shown on the bill.' },
    ] },
  { v: 'v2026.12.30.528', date: '2026-12-30', title: 'Equipment Check: one page for what is not working right',
    items: [
      { type: 'new', text: 'Equipment Check: every unit of a project in one tree, with one list of problems: what is wrong, the measured value, what it should be, since when, and what to do.' },
      { type: 'new', text: 'Equipment Check: units that work correctly and units that are not tested yet are counted, with the reason and the file that is needed.' },
      { type: 'new', text: 'Equipment Check: Open graph shows the unit on the Trend Graphs page. Trend Graphs and VAV Check stay until the Graph tab is complete.' },
    ] },
  { v: 'v2026.12.30.527', date: '2026-12-30', title: 'Calendar counts agree',
    items: [
      { type: 'fix', text: 'Calendar: the number of covered events in the first line is the same as in the covered list. An event whose schedule was added in WebCTRL now counts as covered in both.' },
      { type: 'changed', text: 'Calendar: the last line of the to-do card starts with the dates of the scheduling groups and of the schedules on locations.' },
    ] },
  { v: 'v2026.12.30.526', date: '2026-12-30', title: 'Calendar shows how old the WebCTRL data is',
    items: [
      { type: 'changed', text: 'Calendar: the schedule cards and the notices show the date of the WebCTRL data they use, and name the import that brings newer data.' },
      { type: 'changed', text: 'Calendar: the list shows today and the next 7 days, the same days as the count on the Calendar tab.' },
      { type: 'fix', text: 'Calendar: the cards and the counts change right after an import, with no reload.' },
      { type: 'fix', text: 'Calendar: events that cannot be checked are listed with the reason.' },
    ] },
  { v: 'v2026.12.30.525', date: '2026-12-30', title: 'WebCTRL backup import adds new buildings',
    items: [
      { type: 'feature', text: 'WebCTRL backup import: a building of the backup that is not in the project is added with all of its units. Before, its units were left out. The review lets you match it to a building of the project, or choose "Do not add".' },
      { type: 'feature', text: 'WebCTRL backup import: each unit that is not added is listed with the reason.' },
    ] },
  { v: 'v2026.12.30.524', date: '2026-12-30', title: 'Equipment Matrix shows the table first',
    items: [
      { type: 'changed', text: 'Equipment Matrix: the table fills the page. The filters, views and facts are in two thin lines above it. The building list shows only in the Checklist view.' },
      { type: 'changed', text: 'Equipment Matrix: the import, manage, export and report buttons are now in four menus: Import, Manage, Export and Reports. No function is removed.' },
      { type: 'fix', text: 'Equipment Matrix: the sequence readiness of the Audit view now equals the Summary view and the Audit Report.' },
      { type: 'fix', text: 'Bills to upload: the result of the folder check is saved after each file.' },
    ] },
  { v: 'v2026.12.30.523', date: '2026-12-30', title: 'Bills to upload shows the file names',
    items: [
      { type: 'feature', text: 'PDF / OCR, Bills to upload: the button "Check bills folder" looks in a folder of bill files and shows the file name and page of each missing bill. When the file has no page for that meter, the list says so. No bill is saved by this check.' },
    ] },
  { v: 'v2026.12.30.522', date: '2026-12-30', title: 'ENERGY STAR estimate by building type',
    items: [
      { type: 'changed', text: 'ENERGY STAR estimate: a building is compared with buildings of its own type (schools, offices, libraries, courthouses, detention centers and more). Before, every building was compared with schools. The estimates change.' },
      { type: 'fix', text: 'ENERGY STAR estimate: a building with no electricity bills in the 12 months shows a dash and the reason. Before, it had a score that was much too good.' },
      { type: 'changed', text: 'ENERGY STAR estimate: hover the number to see the formula, the comparison table and the number of surveyed buildings. It is an estimate, not an official ENERGY STAR score.' },
    ] },
  { v: 'v2026.12.30.521', date: '2026-12-30', title: 'Bills to upload on the PDF / OCR page',
    items: [
      { type: 'feature', text: 'PDF / OCR: the page lists the missing bills of the baseline meters of a project: building, utility, account and service dates. The list updates when a bill is saved.' },
    ] },
  { v: 'v2026.12.30.520', date: '2026-12-30', title: 'Equipment Matrix proven by the WebCTRL backup',
    items: [
      { type: 'feature', text: 'WebCTRL backup import: the import also refreshes the Equipment Matrix. New units get a row, renamed units keep their row, and units and points that are no longer in WebCTRL are marked with the date and the reason. Your values, notes and locks stay. The review shows every change before you import.' },
      { type: 'fix', text: 'Equipment Matrix: the equipment type comes from the name of the unit, its own points and its control program. Examples: makeup air units, furnaces, dual duct zone dampers, exhaust boxes and domestic hot water had a wrong type before.' },
      { type: 'fix', text: 'Equipment Matrix, Points panel: every point has a category that names the right part, medium and number (for example "Boiler 1 Gas Pressure", "Circuit 1").' },
      { type: 'changed', text: 'Equipment Matrix, Points panel: the panel opens wider and shows the full category of each point. Before, the category was cut. You can still drag its left edge. The count line now counts the points in the table.' },
      { type: 'fix', text: 'Equipment Matrix: a type has one name. "Furnace / Variable Volume Terminal" is now "Furnace", "Fan Coil / Variable Refrigerant Flow" is "Fan Coil Unit", and fintube and baseboard heat are "Heater", not "Unit Heater".' },
      { type: 'fix', text: 'Audit: a point counts for a line only when it is that quantity of that unit. A command does not count as feedback, another fan does not count as the supply fan, and a point that has no value now is not called missing.' },
      { type: 'changed', text: 'Audit scores and estimates change because false gaps are gone and real gaps show. Example of a new real gap: dual duct zone dampers with no airflow sensor.' },
    ] },
  { v: 'v2026.12.28.519', date: '2026-12-28', title: 'New users without a new release',
    items: [
      { type: 'changed', text: 'Sign-in: the list of people who may use the site is one table in the database. A new person has access as soon as they are on the list, and a removed person loses access within one minute. No new release of the site is needed.' },
    ] },
  { v: 'v2026.12.28.518', date: '2026-12-28', title: 'WebCTRL backups of more than one server in a project',
    items: [
      { type: 'feature', text: 'WebCTRL backup: when the computer holds more than one backup file, the import window has a "Backup file" choice. A project can hold the backups of several servers.' },
      { type: 'fix', text: 'WebCTRL backup: a backup is named by its own server. Before, a server that was copied from another server had the name of that other server. A newer backup of the same server replaces the older one.' },
      { type: 'fix', text: 'WebCTRL backup: the line "found, not imported yet" is about a server that the project has. The backup of another server, or of a server that another project holds, does not start it.' },
    ] },
  { v: 'v2026.12.26.517', date: '2026-12-26', title: 'Calendar: events in a holiday need the Override priority',
    items: [
      { type: 'fix', text: 'Calendar to-dos: when a Holiday schedule keeps a space unoccupied during an event, the line says to add the schedule "with Override priority" and names the Holiday schedule. Before, the line gave only the times, and a Normal schedule does not change a Holiday.' },
      { type: 'fix', text: 'Calendar to-dos: a saved Normal schedule is not suggested in a holiday. A Normal schedule edit in the audit log does not count as covered in a holiday.' },
      { type: 'fix', text: 'Calendar: date range schedules in the WebCTRL audit log are read now, for example a winter break. A holiday on the whole district counts for every building.' },
      { type: 'fix', text: 'Calendar to-dos: the line names the smallest scheduling group of the building that holds the rooms of the event. Before, it could name a group that mixes two buildings, or a group that starts much more equipment. A "slow start" group is not suggested.' },
    ] },
  { v: 'v2026.12.25.516', date: '2026-12-25', title: 'Building models come back when the model is complete',
    items: [
      { type: 'improvement', text: 'Equipment Matrix: the "Building models" button is not shown until the building energy model is complete and tested. The saved model stays in the shared data.' },
      { type: 'improvement', text: 'Equipment Matrix: a change of view is faster in a project with thousands of units. The tree on the left does not slow the page any more.' },
    ] },
  { v: 'v2026.12.25.515', date: '2026-12-25', title: 'A fan speed that does not move is not proof that the fan runs',
    items: [
      { type: 'fix', text: 'Trend Graphs, Faults and energy: a fan speed signal that keeps one value for 48 hours or more no longer counts as fan run hours. A signal that is locked by hand keeps its value when the fan stops. The list shows these units as "Fan speed signal does not move".' },
      { type: 'fix', text: 'Fan savings: a day with one constant speed for the whole day gives no run hours. Fan status, fan enable and fan amps still do.' },
    ] },
  { v: 'v2026.12.25.514', date: '2026-12-25', title: 'The last points with no type have a type',
    items: [
      { type: 'fix', text: 'Equipment Matrix: 30 points that still showed as "Other" have a type now, for example the electric power of outdoor units, the smoke damper status and the run source of an air handler.' },
    ] },
  { v: 'v2026.12.25.513', date: '2026-12-25', title: 'Every imported point has a type; economizer limit of our climate zone',
    items: [
      { type: 'fix', text: 'Equipment Matrix: every imported point has a type again. Before, 212 different point names had none. The point check line above the table counts the same types.' },
      { type: 'fix', text: 'Service Proposal savings: the economizer estimate uses outside air up to 65°F, the ASHRAE 90.1 limit of the Kansas City area. Before, it used 70°F.' },
      { type: 'fix', text: 'Service Proposal savings: the chilled water flow of a pump estimate comes from the cooling size of the building (300 square feet for each ton). Before, it came from the heating rule.' },
      { type: 'feature', text: 'Utility Data History has a "Changed by" column: the name of the user who made each change. The Details column is in plain words and is not cut off.' },
      { type: 'fix', text: 'Saved Bills: Auto-Assign leaves a bill with no billing period in the list and gives the reason. An assigned bill goes to its place in date order.' },
      { type: 'fix', text: 'BAS Trends: the economizer check counts the hours with outside air below 65°F. Before, it counted the hours below 75°F, so it reported missed hours that were too warm for free cooling.' },
    ] },
  { v: 'v2026.12.25.512', date: '2026-12-25', title: 'Annual bills in their own year; reports stop when a value is missing',
    items: [
      { type: 'fix', text: 'Budget and Energy Graphics: an annual bill counts in its own year and is shared over its months by days. Before, the annual bills of several years were added in one year, and the other years were almost empty.' },
      { type: 'fix', text: 'Reports: a report is not made when the contract length or the yearly escalation of a savings contract is missing, or when two selected buildings have the same name. The message says what to enter.' },
      { type: 'fix', text: 'Reports: a building with no energy use intensity shows a dash, not 0.0. The two shares of each contract year add to its savings.' },
      { type: 'fix', text: 'Emission figures: the state comes from the address or the ZIP code of the buildings. When it is not known, the page says so.' },
      { type: 'fix', text: 'Service Proposal savings: a measure that you type for a building lowers the use that the option estimate starts from, so the same use is not saved two times.' },
      { type: 'fix', text: 'EMS Leads: import and export keep every value. The export has one row for each building. The import window names a column with no field and a row with no company. A follow-up is overdue on the day after its date. The win rate shows one decimal, so it is not 100% when a lead is lost.' },
      { type: 'fix', text: 'Import of bill CSV files: a date that is not in the calendar and a value that is not a number give a warning with the row number. The preview of many files shows the full warnings of each file.' },
      { type: 'fix', text: 'Approved Changes: a CSV file keeps its dates and its 0 values. The state "OK" of a file shows as Ok, not as Pending, and a completed text that is not a date stays.' },
      { type: 'fix', text: 'CSV files of the site: Excel does not run a text as a formula.' },
      { type: 'fix', text: 'Download Word: the last message says when a chart could not be put in the file. Save to Report History names an older report that it removes (the 3 newest stay).' },
      { type: 'fix', text: 'Scores: the anomaly and data quality scores read water and sewer use.' },
    ] },
  { v: 'v2026.12.25.511', date: '2026-12-25', title: 'WebCTRL backup data for every user; two users can work on the same project',
    items: [
      { type: 'feature', text: 'Equipment Matrix, WebCTRL backup: every signed-in user on any computer can read the data of an imported backup (settings, operator changes, trend points, schedules, alarms, network links, pictures). The import sends the data to the shared file store one time.' },
      { type: 'fix', text: 'Two users can change the same project, building, matrix or price list at the same time: both changes stay. Only when both change the same value, the later save is used, and the replaced value stays in the history.' },
      { type: 'feature', text: 'The Sync status panel shows if live updates are on. When they are off, the page looks for changes of other users each time you come back to it.' },
      { type: 'fix', text: 'Utility bills: Overwrite keeps each value that a user corrected by hand and tells how many it kept. Every way to save a bill stores the same values.' },
      { type: 'fix', text: 'Utility bills: a value typed by hand is checked (12,5 or abc is refused), has a history entry, and an import does not replace it. "Attach PDFs only" makes no new bill.' },
      { type: 'fix', text: 'Delete meter names the meter and its bills in the question and leaves a history entry.' },
      { type: 'fix', text: 'Documents, Presented Reports: a removed presented mark stays in the table "Removed marks" with its figures and can be restored.' },
      { type: 'fix', text: 'Utility Data: in a narrow window the meters are not cut, and the bill detail panel has space at its left side.' },
      { type: 'fix', text: 'Files that wait to be sent (bill PDFs, pictures, trend files) are no longer dropped when the same user signs in on a second computer.' },
      { type: 'fix', text: 'Utility Data, History: a note of the automatic check of the bill PDFs is written once, not again by each browser. A full history drops these notes before the changes of the users.' },
    ] },
  { v: 'v2026.12.25.510', date: '2026-12-25', title: 'Full words on every page; late saves reach all users',
    items: [
      { type: 'fix', text: 'Tables, labels and messages use full words: Compliance, Recommended, Full Scope, Optional, per Year, Average, Quantity, Hours. Units and industry terms (kWh, VAV, AHU) stay short.' },
      { type: 'fix', text: 'A save that ends a long time after your click (a large trend import, many pictures) goes to all users. Before, it stayed in one browser, and other users did not see some trends.' },
      { type: 'feature', text: 'The Sync status panel lists saves that are only in this browser and has the button "Send to all users".' },
      { type: 'fix', text: 'Savings tab, Service Proposal Measures: an option with no full estimate shows a dash and the reason, not $0.' },
      { type: 'fix', text: 'Quarterly report, Year-to-Date table: the closing lines name their own quarters, and earlier months show the values of the newest presented report.' },
      { type: 'fix', text: 'Utility Audit: the energy use per square foot of all buildings leaves out buildings with no floor area.' },
      { type: 'fix', text: 'Scorecard and Environmental Impact: emissions above the baseline are shown as above, not as a saving.' },
      { type: 'fix', text: 'A report that cannot be made shows the error. Names, addresses and schedules are always shown as plain text.' },
    ] },
  { v: 'v2026.12.24.509', date: '2026-12-24', title: 'Reports of contract year 2 are ready for 2027',
    items: [
      { type: 'fix', text: 'Reports of 2027 and later: the contract projection shows the savings billed in each past contract year, not the target of that year. The chart adds the past years.' },
      { type: 'fix', text: 'Reports of 2027 and later: the text and tables name the real year of the baseline (2025), not the year before the report. "Savings billed to date" names its contract year.' },
      { type: 'fix', text: 'Quarterly report of a project with no Service Agreement: savings that are not calculated show a dash, not $0, and the empty Environmental Impact page is left out.' },
    ] },
  { v: 'v2026.12.24.508', date: '2026-12-24', title: 'Reports name their own months, target and contract year',
    items: [
      { type: 'fix', text: 'All reports: the contract year follows the last month of the report, not the date of today. After December 17, 2026 a report for a 2026 quarter showed "Year 2 of 3"; it shows "Year 1 of 3" again. Download such a report again.' },
      { type: 'fix', text: 'Annual reports, reports for dates that you choose, and reports to date: the savings are compared with the target of the months in the report, not with the target of the full year. The headings name these months. A quarter with months still to come keeps its target in the contract projection.' },
      { type: 'fix', text: 'The same reports: the cost chart, the cost columns and the change of electricity use and energy use intensity are named for what they show, with the savings formula. Text that the bills do not prove is removed.' },
      { type: 'fix', text: 'Report of a project with no Service Agreement: it shows the energy cost and the change of use against baseline, not savings of $0, and it has no contract year or contract page.' },
      { type: 'fix', text: 'HVAC Load from bills: the month rate of a building uses every electric and gas meter, weighted by use. Before, it used the rate of one meter.' },
    ] },
  { v: 'v2026.12.24.507', date: '2026-12-24', title: 'Baseline table of a building adds every meter',
    items: [
      { type: 'fix', text: 'Utility Data, Baseline Data of a building: the table, the rates and the chart add every meter of a fuel. Before, they showed only the first electric, gas, water or propane meter. A meter that is marked "Not in baseline" is left out and named above the table, as in the project Baseline panel.' },
      { type: 'fix', text: 'Baseline Data of a building: when one bill covers several months (an annual bill), the cost cells show a dash and the reason. Before, they showed $0.00. The panel also says when a meter has no baseline months and the table shows the last 12 months.' },
      { type: 'fix', text: 'Reports for dates that you choose, and annual reports: bills after the last month of the report do not change its pages. The energy use intensity, the savings to date and the year-to-date table stop at that month. Quarterly reports did this already.' },
    ] },
  { v: 'v2026.12.24.506', date: '2026-12-24', title: 'Savings tables show one year and one baseline',
    items: [
      { type: 'feature', text: 'Energy Graphics (Performance Verification) and Utility Data (Performance of a project and of a building): from the second year with savings on, a "Savings year" list selects the year of the month table. Without it, January of two years would add up beside one baseline January.' },
      { type: 'fix', text: 'Utility Data, Building Performance and Savings Projection of a building: the baseline is the same baseline as on Energy Graphics and the project panels (the meters in the savings baseline, normalized). Before, these two panels added the billed cost of every meter, water and sewer too, so the baseline was higher and the percent was lower.' },
      { type: 'fix', text: 'Utility Data, Building Performance in a project: a change of a setting keeps the savings figure of a quarter that was presented to the client.' },
      { type: 'fix', text: 'Building Performance, quarterly view: Year 1 starts in January of the first year with savings, so each quarter stands beside the baseline of the same three months.' },
      { type: 'fix', text: 'Energy Graphics: the arrow of an open building points down. Before, it was reversed.' },
    ] },
  { v: 'v2026.12.23.505', date: '2026-12-23', title: 'Every charge line of a water and sewer bill is saved',
    items: [
      { type: 'fix', text: 'Utility Data: a water bill keeps its debt payment and franchise fee, and a sewer bill keeps its franchise fee. The saved lines now add up to the bill total.' },
      { type: 'fix', text: 'Reports: a regression equation shows one sign for each term, and the setpoint report workbook shows the degree day term of a model with one slope.' },
      { type: 'fix', text: 'PDF/OCR: the Duplicate Bill window shows text that was read from a PDF as plain text only.' },
      { type: 'fix', text: 'Reports: client, building, room and address names show as plain text on every page, also when a name holds characters such as < or &.' },
      { type: 'fix', text: 'Energy Graphics: in January, before the first bill of the new year, the savings cards and the savings chart keep the last year and name it. Before, they showed "no post-baseline data yet" and $0.' },
      { type: 'fix', text: 'Energy Graphics: a card with more use than the baseline shows a minus sign (kWh, kW, therms and gallons). Before, only the red color showed it.' },
      { type: 'fix', text: 'Calendar notices: a click on a notice opens the week of its event. Before, it opened the current week, also for an event of the next week.' },
      { type: 'improved', text: 'BAS Trends: labels are written in full (Outside Air Chart, Simultaneous Heating and Cooling, hours per month).' },
    ] },
  { v: 'v2026.12.23.504', date: '2026-12-23', title: 'Fewer false bill warnings',
    items: [
      { type: 'fix', text: 'Utility Data: a bill with a printed customer charge gets no "Charge is higher or lower than usage implies" warning when the customer charge explains the difference (small summer gas bills, delivery-only gas bills).' },
    ] },
  { v: 'v2026.12.23.503', date: '2026-12-23', title: 'Settings and operator changes of each unit from the WebCTRL backup',
    items: [
      { type: 'feature', text: 'Equipment Matrix, unit details: "Show the settings" gives the airflow setup, the set points and every other changed setting of the unit beside the values of its program.' },
      { type: 'feature', text: 'Equipment Matrix, unit details: "Show the changes" gives the operator changes of the unit from the WebCTRL log, newest first.' },
      { type: 'feature', text: 'WebCTRL backup: "Compare the settings" lists each unit that differs from most units of the same building and program, with an Excel download.' },
      { type: 'fix', text: 'BAS Trends of a project opens on the Trend Graph when the project has trend files only.' },
      { type: 'fix', text: 'EMS Leads: the page title is in the top bar, as on the other pages.' },
    ] },
  { v: 'v2026.12.23.502', date: '2026-12-23', title: 'Reports and Excel files checked with the Test Project; contractor quotes; trend points from the backup',
    items: [
      { type: 'fix', text: 'Generate Report: every report type waits while a utility bill or the weather of a month is missing, and names the meter and the month. The annual report has a year list.' },
      { type: 'fix', text: 'Annual and custom reports: no table goes past the page, no text is cut or printed on other text, a table that continues names its building again, and the charts compare only months that have a bill.' },
      { type: 'fix', text: 'Utility Audit: one cost column for each fuel, "No meter" where a building has none, and a total for each column.' },
      { type: 'fix', text: 'Excel files: every formula keeps its result, so Protected View no longer shows 0. The monthly savings file includes the demand saving of a building power meter.' },
      { type: 'fix', text: 'HVAC Load Estimate: Download PDF and Word have the same look as the other reports, and the labels say natural gas or propane, as the meters do.' },
      { type: 'fix', text: 'Generate Contract fills the template with the typed values.' },
      { type: 'feature', text: 'Energy Savings: a cost line can hold a contractor quote (contractor or vendor, date, end date) and shows what is missing or out of date.' },
      { type: 'feature', text: 'Equipment Matrix, Checklist: the WebCTRL backup shows how many trend points WebCTRL holds for each unit.' },
      { type: 'fix', text: 'A date that the site writes for today is the local date, also after 6 PM.' },
    ] },
  { v: 'v2026.12.23.501', date: '2026-12-23', title: 'VAV Check and Checklist on a small screen',
    items: [ { type: 'fix', text: 'VAV Check: on a small screen the words in the table are no longer cut, and the tree is narrower.' }, { type: 'fix', text: 'Equipment Matrix, Checklist: "What we have" uses the full width, so the table starts higher on the page.' }, { type: 'fix', text: 'Equipment Matrix, Export CSV: the Equipment Type column shows the type in words, as on the page.' } ] },
  { v: 'v2026.12.23.500', date: '2026-12-23', title: 'Equipment Matrix reads a WebCTRL full backup',
    items: [ { type: 'new', text: 'Equipment Matrix, WebCTRL backup button (on the computer that has the backup file): the site reads the newest full backup and shows what it can fill. Nothing is saved until you press Import. Import fills the empty WebCTRL areas, adds the air handler of each box, and shows the control program and the backup pictures of each unit in the Checklist and in the unit details, with the date of the backup.' } ] },
  { v: 'v2026.12.23.499', date: '2026-12-23', title: 'Calendar paste, unknown bill layouts, proposal unit names',
    items: [ { type: 'fixed', text: 'Calendar, Paste Text: a short pasted list (1 to 5 lines) and lines with one space between the date and the event give all their events. Some lines were left out before.' },
      { type: 'fixed', text: 'PDF / OCR: a bill of a company that the site does not know gets its commodity and its cost from the page. When one of them is not certain, the bill is held for review with the reason. It was saved with no commodity and $0.00 before.' },
      { type: 'fixed', text: 'Service Proposal and Audit cost page: the equipment list shows the name of the unit. It showed the building and the unit in one code before.' } ] },
  { v: 'v2026.12.23.498', date: '2026-12-23', title: 'Quarterly report wording and sections',
    items: [ { type: 'fixed', text: 'Quarterly report: a report stops when a bill is missing in an earlier quarter of the year, because Savings billed to date counts that quarter. The dialog names the building, the utility and the month.' },
      { type: 'changed', text: 'Quarterly report: natural gas and propane each have their own numbered section and a line in the contents. A section with no data is left out, and the page says which one above the preview. A project with no savings target prints no target column or sentence. Reports that are already presented do not change.' },
      { type: 'fixed', text: 'Equipment Matrix: a fan powered box that also starts an exhaust fan is now listed as fan powered. It was listed as a VAV box.' } ] },
  { v: 'v2026.12.23.497', date: '2026-12-23', title: 'Trend Graphs: one chart for a unit',
    items: [ { type: 'changed', text: 'Trend Graphs: all points of a unit are on one chart, with no limit of lines and no chart titles. Each kind of value has its own scale at the side: temperature, percent, airflow, pressure and so on. On and off points are lanes at the bottom.' },
      { type: 'new', text: 'Trend Graphs: put the pointer on a name above the chart to highlight its line and scale. Click the name to hide the line, click again to show it. The pointer on the chart lists the values of all lines at that time.' },
      { type: 'changed', text: 'Trend Graphs: the page title is in the top bar, the chart fills the window, and the Trend zip folder and Import Trend Data buttons share one row with Graph and Faults and energy.' } ] },
  { v: 'v2026.12.23.496', date: '2026-12-23', title: 'Faults and energy in Trend Graphs',
    items: [ { type: 'new', text: 'Trend Graphs: a Faults and energy list next to the graph. The site checks each unit for wasted energy and faults, such as heating and cooling at the same time, a fan that runs with no request, too much outside air, set points that do not reset, short cycles and sensors that do not move. Click a line to see the graph, how the number is worked out and the limit that is used.' },
      { type: 'new', text: 'Trend Graphs, VAV Check and the Checklist show the air handler of each box. Import the list with Equipment Matrix, Checklist, Import air handlers. A box is judged only while its air handler runs.' },
      { type: 'changed', text: 'Trend Graphs: trends from the zip folder upload while the folder loads, so other users see them sooner. A trend that waits for its upload is no longer called Not shared.' } ] },
  { v: 'v2026.12.23.495', date: '2026-12-23', title: 'Trend Graphs finds the building of each trend',
    items: [ { type: 'changed', text: 'Trend Graphs: the site finds the building of a WebCTRL trend by the names of its units. It asks you only when the units do not show which building it is. The Trend zip folder button lists each building it found and how many units agree.' },
      { type: 'changed', text: 'Trend Graphs: everything that needs your attention is one closed line above the graphs. Click it to open the list.' },
      { type: 'fixed', text: 'Trend Graphs: a set point, a damper or an on and off trend that WebCTRL records only when it changes shows its line between two changes.' },
      { type: 'fixed', text: 'Trend Graphs: a template finds a damper that stayed closed, and a template with no reading for the unit no longer leaves the graph of the unit before it.' } ] },
  { v: 'v2026.12.23.494', date: '2026-12-23', title: 'Templates in Trend Graphs',
    items: [ { type: 'new', text: 'Trend Graphs: a Templates button. Pick an overview of one unit (VAV box, air handler, rooftop unit, hot water plant and more) or one reading for many units, such as all zone temperatures of a building or an area. Click another unit in the tree and the template draws that unit.' },
      { type: 'new', text: 'Trend Graphs: a template that does not fit the unit is gray and says why. A reading that the trend does not have is named below the toolbar.' },
      { type: 'changed', text: 'Trend Graphs opens on the unit with the newest data, and the tree on the left also shows on a smaller window.' },
      { type: 'changed', text: 'VAV Check: a trend result that was worked out with another update date says that it waits for a new read of the zip.' },
      { type: 'new', text: 'Facility Audit: the button Open the Checklist goes to the list of what we have and what is still to get for each unit.' } ] },
  { v: 'v2026.12.22.493', date: '2026-12-22', title: 'Checklist of every unit, calendar notices, trends that load by themselves',
    items: [ { type: 'new', text: 'Calendar: the bell, the Calendar tab and the project row show when an event in the next 7 days needs a schedule in WebCTRL. Each notice says how old the saved WebCTRL schedules are. A notice that you dismiss stays away after a reload.' },
      { type: 'new', text: 'Equipment Matrix: a Checklist view lists every unit with what we have (points, pictures, set points, trends, sequences) and what is still to get. The Show filter and an Excel export are included.' },
      { type: 'new', text: 'Checklist: click Take or Add to put pictures on a unit from the site or from this computer, or mark a unit Not needed with a reason. Pictures from the picture list import wait with the mark Check until you confirm the unit. A picture that waits is not in client reports. When two units of a building have the same name, you choose the unit of the picture by its area.' },
      { type: 'new', text: 'Trend zips load by themselves into Trend Graphs and VAV Check on the local site. One line shows the progress. What cannot load is listed one time for each cause, with what to do.' },
      { type: 'changed', text: 'VAV Check: Heating passes only when the box reaches its heating discharge air set point after an hour at 100% heating. When the program asks for too little heat, the text says why.' },
      { type: 'fixed', text: 'Bill reader: bills with two meters, split periods or two sewer meters read the correct totals. City water bills with a dial rollover or a handwritten charge read correctly or are held for you. Values the page cannot prove are held with a plain reason. A meter row that is printed two times counts one time.' },
      { type: 'fixed', text: 'Bill reader: a summary page shows as Summary page, not a bill. A bill that you save alone keeps its PDF. A summary page is never saved as a bill, also when you use Save All.' },
      { type: 'changed', text: 'Equipment Matrix: the Screenshot tick column in the Raw view is removed. The Checklist shows the pictures of each unit.' },
      { type: 'changed', text: 'Utility Audit: an amount made of fewer than 12 months says how many months it holds, and the names of the missing months show when you point at it. A building without a meter says "No electric meter" (or gas, propane), not 0. An empty building ZIP is filled from the address when you save the building. Months count for the building, so a replaced meter gives no note. When one of two meters misses months, the note says "Gap in 1 of 2 meters".' },
      { type: 'changed', text: 'Trend Graphs: one click on a unit shows it in panes that name what they hold, each reading with its set point. A line above the graph names the unit with its area and room. A unit with more than 12 points shows the most useful first and has a button for the rest.' },
      { type: 'changed', text: 'Trend Graphs: a click on an area or a building shows all zone temperatures on one scale. A zone with an impossible value is flagged and does not flatten the others.' },
      { type: 'new', text: 'Trend Graphs: new ranges Last 6 hours and Since the update. A dashed line shows when the program was updated. The tree shows the areas from the trend file, and the date of the last sample for a unit that ends more than a day early.' },
      { type: 'new', text: 'Bill reader: a Kansas Gas Service transport statement with many sites gives one bill for each site. The cover page is not saved, and a site that does not add up is held with the reason. Two sites with the same dates and total stay two bills.' },
      { type: 'fixed', text: 'Bill reader: a City water bill with a usage that does not match the meter reads is held, a gas bill with an unreadable fuel line is held, and a City meter with a credit is not flagged.' },
      { type: 'new', text: 'Tasks: each project shows four setup steps (add buildings, utility data, BAS points and set points). Each step ticks itself from the project data and shows the count. A project with no BAS can mark the last two Not needed.' },
      { type: 'changed', text: 'Point check and Price check: the units stand under their building and area, and the list no longer scrolls inside the window. The Point check link opens that one unit. Each Price check item has a link to its row in the Cost Estimate.' },
      { type: 'changed', text: 'The Energy Savings tab opens faster on projects with thousands of equipment rows.' },
      { type: 'fixed', text: 'Saved Bills: text that was read from a PDF always shows as plain text.' } ] },
  { v: 'v2026.12.22.492', date: '2026-12-22', title: 'A WebCTRL style tree in the Equipment Matrix',
    items: [ { type: 'new', text: 'Equipment Matrix: a tree on the left shows each building, area and unit. Click a building, an area or a unit to see only its rows. Click it again to see all rows.' },
      { type: 'new', text: 'The Hide tree button gives the table the full width.' } ] },
  { v: 'v2026.12.22.491', date: '2026-12-22', title: 'A WebCTRL style tree in VAV Check and Trend Graphs',
    items: [ { type: 'new', text: 'VAV Check: a tree on the left shows the building, the areas and the boxes in the same order as WebCTRL. Click an area to see its boxes, click a box to see its checks.' },
      { type: 'new', text: 'Trend Graphs: a tree on the left shows each project, building and unit. Click a unit to see its points together. Click a building or an area to see all its zone temperatures, 12 on a page.' },
      { type: 'new', text: 'VAV Check and Trend Graphs read the zip file of the WebCTRL Trend Export add-on, so one export can hold a whole building.' },
      { type: 'new', text: 'VAV Check on the local site: new point list reports and trend zips in the project folder load by themselves when the page opens.' } ] },
  { v: 'v2026.12.22.490', date: '2026-12-22', title: 'VAV Check page and clearer Trend Graphs',
    items: [ { type: 'new', text: 'VAV Check (left menu, after Trend Graphs): import a WebCTRL point list report and the Cx graph trend zips of a building. The page lists every VAV box by area and room, shows what passes and what to look at, and downloads to Excel.' },
      { type: 'new', text: 'VAV Check: enter the date of a program update. Each trend result then says if a fault is new since the update or was there before.' },
      { type: 'changed', text: 'Trend Graphs: each on/off line on a graph has its own color, and the chart background is lighter.' },
      { type: 'fixed', text: 'Trend Graphs: an on/off point that does not change for more than a day now shows as a line, not as a gap.' },
      { type: 'changed', text: 'Trend Graphs: units that are not shared show as one sentence with a closed list and a Share them button.' } ] },
  { v: 'v2026.12.20.489', date: '2026-12-20', title: 'Report text 10 pt in every report',
    items: [ { type: 'changed', text: 'The quarterly report, the annual report, the Board Summary, the HVAC Load export and the Building Scorecard now print all text at 10 pt or larger. Long tables continue on the next page with the column headings repeated, so some reports have more pages.' },
      { type: 'changed', text: 'Reports already presented to a client print exactly as they were presented.' } ] },
  { v: 'v2026.12.19.488', date: '2026-12-19', title: 'Report contents page and numbering',
    items: [ { type: 'new', text: 'A report longer than 5 pages has a contents page on page 2. Sections are numbered 1, 2, 3 and 1.1; appendices are lettered A, B, C.' },
      { type: 'changed', text: 'Each option has one Monthly Savings appendix; its second table continues it.' } ] },
  { v: 'v2026.12.19.487', date: '2026-12-19', title: 'Report text size and wording',
    items: [ { type: 'changed', text: 'All text in the Service Proposal and the Audit Report is now 10 pt or larger. Some reports have more pages.' },
      { type: 'changed', text: 'Monthly Savings shows two tables per option: January to June, then July to December with the year.' },
      { type: 'fixed', text: 'The Audit Report says library or libraries for a library client and building for other clients. One building reads "the building".' },
      { type: 'fixed', text: 'Opportunity names in the proposal tables use one capital style. The setpoint table no longer shows import words.' } ] },
  { v: 'v2026.12.18.486', date: '2026-12-18', title: 'Trend graphs for every user',
    items: [ { type: 'new', text: 'Trend data loaded by one user is now shared. Another user sees the same units, and the readings download only when that user opens a unit graph.' },
      { type: 'new', text: 'A unit that could not be shared or downloaded shows the reason on the Trend Graphs page.' } ] },
  { v: 'v2026.12.18.485', date: '2026-12-18', title: 'Release checks',
    items: [ { type: 'changed', text: 'Code checks for the v484 changes. Nothing you see changed.' } ] },
  { v: 'v2026.12.18.484', date: '2026-12-18', title: 'Trend units go to the right building; Service Proposal tables',
    items: [ { type: 'fixed', text: 'Trend Graphs: a trend unit loads only into the building that its path names. A unit with the same name in another building is no longer a match.' },
             { type: 'added', text: 'Trend Graphs: when a path names a building that has a different name in the site, choose the building once and click Save. The loader remembers it.' },
             { type: 'changed', text: 'Reload all zips first removes the trend data that the loader stored, then loads every zip again. Data you imported by hand stays.' },
             { type: 'fixed', text: 'Service Proposal: the tables say Building or Library to match the buildings of the project.' },
             { type: 'fixed', text: 'Service Proposal: one row for each measure, one Sensor check (labor only) row, and no row with only dashes.' } ] },
  { v: 'v2026.12.18.483', date: '2026-12-18', title: 'Trend zip loader progress',
    items: [ { type: 'added', text: 'Trend Graphs, Load trend zips from this PC: a line shows how many zips the folder has, how many are loaded, how many are not loaded yet, and how many units were not stored.' } ] },
  { v: 'v2026.12.18.482', date: '2026-12-18', title: 'Service Proposal checks and trend files together',
    items: [ { type: 'changed', text: 'This release joins the Service Proposal checks of v478 with the Trend Graphs changes of v479 to v481. Nothing else changed.' } ] },
  { v: 'v2026.12.18.481', date: '2026-12-18', title: 'Trend files find their project',
    items: [ { type: 'changed', text: 'Trend Graphs: Load trend zips from this PC and Import Trend Data no longer ask for a project. Each unit goes to the project whose Equipment Matrix holds it. The run list shows the project of each unit.' },
             { type: 'added', text: 'Trend Graphs: the data line shows the number of facilities.' },
             { type: 'changed', text: 'The first load after this update loads all zips again. No data is doubled.' } ] },
  { v: 'v2026.12.18.480', date: '2026-12-18', title: 'Trend zip loader fixes',
    items: [ { type: 'fixed', text: 'Trend Graphs, Load trend zips from this PC: a sub-folder of a unit (for example Setpoint) is part of that unit, not a second unit.' },
             { type: 'fixed', text: 'A unit of another project now says which project to select to load it.' },
             { type: 'fixed', text: 'The graph and its point count update after each zip.' },
             { type: 'added', text: 'Reload all zips button: loads every zip of the selected project again. No data is deleted.' } ] },
  { v: 'v2026.12.18.479', date: '2026-12-18', title: 'Trend Graphs: load trend zips from this PC',
    items: [ { type: 'added', text: 'On localhost only, the Trend Graphs page has a "Load trend zips from this PC" button. It loads the WebCTRL trend zips of one folder into the Trend Graph, one zip at a time with a pause between zips. The first run loads one zip and waits for "Continue with the rest".' },
             { type: 'added', text: 'Import Trend Data on BAS Trends: a WebCTRL trend zip now also fills the Trend Graph.' },
             { type: 'fixed', text: 'BAS Trends: trend rows with fractions of a second in the time stamp are no longer dropped.' } ] },
  { v: 'v2026.12.18.478', date: '2026-12-18', title: 'Service Proposal checks, cooling tower meters',
    items: [ { type: 'fixed', text: 'Equipment Matrix: make-up water meters of a cooling tower are meters, not cooling towers.' },
             { type: 'changed', text: 'Service Proposal: a zone unit with no cooling or heating setpoint in the building automation system is monitoring only. It stays in the unit list and gets no cost line.' },
             { type: 'changed', text: 'Service Proposal: a sensor fault that is not proven gets a sensor check (labor only). The replacement is optional and is not in the option totals.' },
             { type: 'added', text: 'Service Proposal: Generate stays off until every included item has a price. The window lists the items to fix.' } ] },
  { v: 'v2026.12.18.477', date: '2026-12-18', title: 'Trend Graphs page',
    items: [ { type: 'added', text: 'New Trend Graphs item in the left menu, after WebCTRL. It shows the trend data of every project on one page, with the same graph as the Trend Graph tab of a project. Select groups the points by project, building and unit. The page has its own Import Trend Data button that asks for the project.' },
             { type: 'fixed', text: 'Left menu: a new item no longer moves to the top when you saved your own menu order.' } ] },
  { v: 'v2026.12.17.476', date: '2026-12-17', title: 'BAS Trends: Trend Graph',
    items: [ { type: 'added', text: 'BAS Trends: Import Trend Data reads a PulseForge trend CSV. The new Trend Graph tab shows each point with its own first and last date. The view starts at the last value in the file. Drag the graph to move in time; Shift and drag to zoom.' },
             { type: 'added', text: 'Trend Graph: Select picks the points, with the date range and the number of values of each. Values that are not numbers and points with no number are named on screen. The trend values stay in this browser only: on another computer, import the file again.' } ] },
  { v: 'v2026.12.17.475', date: '2026-12-17', title: 'PDF / OCR page layout back, faster Cost Estimate, Proposal fixes',
    items: [ { type: 'changed', text: 'PDF / OCR: the page has its earlier layout again (bill boxes at the top, the bill bar with Previous, Next and Save, the values grid and the issue list at the bottom). Clear is its own button again.' },
             { type: 'fixed', text: 'PDF / OCR: the Customer charge row shows only the fee. Actual kW is a meter value and shows with kWh consumed.' },
             { type: 'improved', text: 'Cost Estimate and the Service Proposal options window keep their computed totals until the project data changes, so they open much faster the second time.' },
             { type: 'fixed', text: 'Service Proposal: every unit that lacks a point or sequence is named on one cost line. A line with no savings estimate says why (for example: the bills have no billed kW for a building power meter).' },
             { type: 'fixed', text: 'Cost Estimate Fit to Budget uses the same option totals as the Service Proposal, and says plainly when the ceiling cannot be met.' },
             { type: 'fixed', text: 'Cost Estimate: a required point with no price in the price list shows as "price needed" instead of being left out.' },
             { type: 'fixed', text: 'Saving and syncing download less data from the database.' } ] },
  { v: 'v2026.12.15.474', date: '2026-12-15', title: 'Cost Estimate totals match the Service Proposal',
    items: [ { type: 'fixed', text: 'The Cost Estimate footer, the Recommended timeline and the Excel export now show the same option totals as the Service Proposal, with one price per item in every option.' },
      { type: 'changed', text: 'The Excel export shows the price rise from one price per item as its own fixed line, "Same price for an item in every option", so each sheet adds up to the option total.' } ] },
  { v: 'v2026.12.15.473', date: '2026-12-15', title: 'Service Proposal: itemized list only',
    items: [ { type: 'added', text: 'Service Proposal export: "Itemized list only (Full Scope, no prices)" prints only the Full Scope itemized list as Appendix B, with no cover page and no cost or savings.' } ] },
  { v: 'v2026.12.15.472', date: '2026-12-15', title: 'Audit Report and Service Proposal: return air enthalpy and domestic hot water',
    items: [ { type: 'fixed', text: 'A unit with a return air temperature sensor and a return air humidity sensor has return air enthalpy: it is no longer listed as missing, and no enthalpy sensor is priced for it.' },
      { type: 'changed', text: 'The domestic hot water temperature is a monitoring point with no energy saving: it is no longer an opportunity and is not priced.' },
      { type: 'changed', text: 'Service Proposal matches the Audit Report: Audit opportunity names and counts, override removals and re-enabled sequences under their own Audit types, terminal unit programs counted as in the Audit, and no line without an Audit opportunity.' },
      { type: 'changed', text: 'Service Proposal prices: one whole-dollar unit price per item in every option, no $0 line, a sequence and the device it needs on one line, appendices lettered A to D.' },
      { type: 'added', text: 'Service Proposal export: "Scope of work list only (Full Scope, no prices)" gives the Full Scope work and itemized list with no cost or savings.' } ] },
  { v: 'v2026.12.15.471', date: '2026-12-15', title: 'Service Proposal options: rule-of-thumb checks',
    items: [ { type: 'added', text: 'Service Proposal options window: a Rule-of-thumb checks table shows each option price per square foot and per labor hour, and each library price per square foot. Hover a value to see its formula. It is only in the options window, never in the proposal.' } ] },
  { v: 'v2026.12.15.470', date: '2026-12-15', title: 'Service Proposal: return air enthalpy and domestic hot water sensors are priced',
    items: [ { type: 'fixed', text: 'Service Proposal: a missing return air enthalpy sensor and a missing domestic hot water temperature sensor were in no option. Both are now priced with the sensor already used for their kind (a duct humidity and temperature sensor, and an immersion temperature sensor with thermowell), in Compliance and Full Scope. Each has its own name in the cost lists.' } ] },
  { v: 'v2026.12.15.469', date: '2026-12-15', title: 'Service Proposal: the Itemized List appendix',
    items: [ { type: 'added', text: 'Service Proposal: a new appendix, Itemized List, closes the proposal. Each option has one row for each priced item: one device, one sequence or one point at one unit of one library, with its quantity, estimated cost and estimated savings. Each library has a subtotal, and the option total equals the option price.' },
             { type: 'improved', text: 'Service Proposal: the tables that were titled Itemized Measures are now titled Cost and Savings by Measure. They still show the cost and savings of each measure for each option.' } ] },
  { v: 'v2026.12.15.468', date: '2026-12-15', title: 'Cost Estimate: price box for a part not in the price list',
    items: [ { type: 'fix', text: 'Cost Estimate: a part that is not in the imported price list again shows a box to type its unit price, also when the part shares a row with its sequence.' } ] },
  { v: 'v2026.12.15.467', date: '2026-12-15', title: 'Reset a forgotten password',
    items: [ { type: 'new', text: 'Sign-in screen: a Forgot password? link sends a reset link by email. The link opens a screen to set a new password. The page never shows whether an email has an account.' } ] },
  { v: 'v2026.12.15.466', date: '2026-12-15', title: 'Service Proposal: one row for each measure, demand limiting for power meters',
    items: [ { type: 'fixed', text: 'Service Proposal: a manual override release is now part of the measure it releases, in Savings by Measure and in every Itemized table. Each measure has one row, and no two rows share a name. The disabled economizers are part of the Economizer row; the other disabled sequences read "Safety sequences re-enable". Savings by Library shows a dash, not $0, for a library with work and no saving.' },
             { type: 'added', text: 'Building power meters now have an estimated saving from demand limiting: 5 percent of the billed demand (kW) at the demand rate, over the 12 baseline months. A library with no billed kW on its bills keeps a dash.' } ] },
  { v: 'v2026.12.15.465', date: '2026-12-15', title: 'Service Proposal: estimates for re-enabled economizers, no-estimate lines, alignment, page fit',
    items: [ { type: 'fixed', text: 'Service Proposal: the disabled economizers now have an estimated saving (the economizer estimate). A line with no estimate, such as a power meter, a safety sequence or a check, shows a dash for savings and payback and is listed under Other work. The minimum outdoor air programs leave Recommended together with the supply air temperature reset they belong to.' },
             { type: 'improved', text: 'Service Proposal: Full Scope never shows less for a measure than Recommended or Compliance. Money values are right-aligned and all other values are centered. Every table stays whole and the proposal stays at ten pages.' } ] },
  { v: 'v2026.12.15.464', date: '2026-12-15', title: 'Service Proposal: Compliance has sequences, savings and payback; estimated labels',
    items: [ { type: 'fixed', text: 'Service Proposal, Compliance: a device saves nothing until it is programmed, so Compliance now holds the missing Guideline 36 devices and the programming of the sequence each device serves. It has an estimated savings and an estimated payback like the other options, in the Cost Summary, the Itemized tables, Savings by Measure, Savings by Library and Monthly Savings. A device that no sequence uses stays a device only.' },
             { type: 'improved', text: 'Service Proposal: every cost, saving and payback column now reads Estimated cost ($), Estimated savings ($/yr) and Estimated payback (years).' } ] },
  { v: 'v2026.12.15.462', date: '2026-12-15', title: 'Service Proposal: one saving for each measure, Scope of Work from the priced work',
    items: [ { type: 'fixed', text: 'Service Proposal: a measure now shows the same saving in Savings by Measure, in the Itemized Measures tables and in the Order of Work. The Itemized lines of one option still add up to the option total, and the payback is the price of the work over that saving.' },
             { type: 'fixed', text: 'Service Proposal, Scope of Work: the Hardware and Sensors table lists the same kinds and counts as Devices by Kind, with the controller points that need no new hardware as points. The BAS Sequence Programming table lists every sequence with the count of Work by Opportunity Type. Every Purpose cell is six words or fewer.' } ] },
  { v: 'v2026.12.15.461', date: '2026-12-15', title: 'Restore waits until the data on this device is loaded',
    items: [ { type: 'fixed', text: 'Restore from backup: a restore started right after the page opened, before the data on this device had loaded, could save the restored data in the wrong place on the device. A restore now waits until the data has loaded.' } ] },
  { v: 'v2026.12.15.460', date: '2026-12-15', title: 'Integrity Check',
    items: [ { type: 'new', text: 'Project Settings: Integrity Check. One click compares the savings, units saved, rates, baselines, the quarter totals, the quarterly report totals and the presented figures that the site shows with a fresh calculation from the stored bills. Each row shows both values, how the value is made with the real numbers, and where it shows. It changes no data.' } ] },
  { v: 'v2026.12.15.459', date: '2026-12-15', title: 'Bill read dates, exact repeat points, quieter live updates',
    items: [ { type: 'fixed', text: 'Bills: when the meter rows of one bill differ by one day on a read date, the date that matches the start date plus the printed days is used for every row, and the original is kept in the change history. When nothing settles it, both values stay and the bill is held with "Meter read dates differ". A billed kWh that differs from the sum of the meter rows is noted as information, not as a repair.' },
             { type: 'fixed', text: 'Equipment Matrix import: an exact repeat line (same point path) stays one point; the same name on another path is still its own point.' },
             { type: 'fixed', text: 'Live updates: no message is sent on a connection that is closing, so the browser no longer logs a connection error.' } ] },
  { v: 'v2026.12.14.458', date: '2026-12-14', title: 'Water without weather, two paybacks, repeat PDF check, all imported points kept',
    items: [ { type: 'changed', text: 'Baselines: water and sewer meters get no weather adjustment. Their normalized values are now the billed use; only electric, gas and propane are adjusted for degree days.' },
             { type: 'changed', text: 'Energy Savings and Cost Estimate: where an incentive is subtracted, the payback shows before and after incentives; with no incentive, one Payback. Hover shows each formula with its values.' },
             { type: 'new', text: 'Bills: a PDF that was extracted before shows a popup first, with the file name, when it was extracted, and each bill marked Saved or Not saved. Cancel stops; Extract again goes on.' },
             { type: 'fixed', text: 'Equipment Matrix import: a point name used twice in one unit (for example Mode from two WebCTRL paths) is kept as two points, so no imported value is lost.' } ] },
  { v: 'v2026.12.14.457', date: '2026-12-14', title: 'Service Proposal: 10 pages, work grouped by type',
    items: [ { type: 'changed', text: 'Service Proposal: the Itemized tables list the work by opportunity type, as in the Audit Report (No., Work, Libraries, Quantity, Price, Savings, Payback), with no Rounding row: the line prices are whole dollars that add up to the option price. Every table after page 1 flows in one run, so short tables share a page; the JOCO Libraries proposal is 10 pages (was 20).' },
             { type: 'changed', text: 'Service Proposal: the Order of Work keeps the equipment check, the power meters and the override removal first; the steps after them go by payback, shortest first. No price or saving changed.' },
             { type: 'fixed', text: 'Service Proposal: in Savings by Measure no measure saves less in Full Scope than in Recommended. The Scope of Work hardware rows count the priced devices and points. The exterior photocell opportunity is not raised when a point named Exterior Photocell exists on any unit of the library.' } ] },
  { v: 'v2026.12.14.456', date: '2026-12-14', title: 'Cost Estimate: faster Compliance rows',
    items: [ { type: 'fixed', text: 'Cost Estimate: building the Compliance rows no longer builds the whole Recommended option and its savings estimate first. No price or saving changed.' } ] },
  { v: 'v2026.12.14.455', date: '2026-12-14', title: 'Service Proposal: tables that add up, new section order',
    items: [ { type: 'fixed', text: 'Service Proposal: Work by Opportunity Type and Work by Library have a separate Updates column (setpoints, schedules, terminal programs, overrides removed, disabled sequences enabled, checks), so each column adds up to its Total. The Order of Work step prices are the sums of the Itemized prices of the same work. The Itemized savings of each library equal its Savings by Library value and add up to the option total. The Option total rows show the option price.' },
             { type: 'changed', text: 'Service Proposal: page 1 says what the Guideline 36 devices are made of (the Compliance devices and the room CO2 sensors). The Itemized tables have a subtotal for each library, one BAS point list cleanup row and no page counter in the title. New order: summary, Long-Term Vision and Order of Work, scope tables, savings tables, then the Itemized and Monthly Savings tables.' } ] },
  { v: 'v2026.12.14.454', date: '2026-12-14', title: 'Service Proposal: one optional room CO2 scope with its programming',
    items: [ { type: 'changed', text: 'Service Proposal and Cost Estimate: the optional room CO2 sensors are the same scope in Recommended and Compliance, the sensors with their demand control ventilation programming, so both show the same price, savings and payback. The Cost Summary has one optional room CO2 row. The Compliance row shows $0 savings and no payback in place of Devices only.' } ] },
  { v: 'v2026.12.14.453', date: '2026-12-14', title: 'Service Proposal: monthly savings follow the HVAC months',
    items: [ { type: 'fixed', text: 'Service Proposal: the setpoint and schedule saving of the Monthly Savings tables is spread over the months in which the building has heating or cooling use, so no month with no heating shows a negative heating saving. The yearly totals did not change. The Order of Work total row has no Libraries count.' } ] },
  { v: 'v2026.12.14.452', date: '2026-12-14', title: 'Service Proposal: all 14 kinds of opportunity, clearer tables',
    items: [ { type: 'changed', text: 'Service Proposal: all 14 kinds of opportunity are in the proposal, with zone setpoints and occupied schedules priced and estimated. Their saving follows the degree-hour method of the ASHRAE Handbook of Fundamentals: the heating and cooling use of the library, scaled by the change of its degree-hours, with the sign kept (a change that raises the use shows a negative saving). Page 1 says "This proposal covers all 14".' },
             { type: 'changed', text: 'Service Proposal: the Compliance and Compliance optional rows say Devices only where there is no savings estimate. The optional CO2 row says 32 room CO2 sensors with programming (Recommended) or devices only (Compliance). The Savings by Measure rows now add up to the combined saving; the Overlap between measures row is gone. The Monthly Savings tables have the months as columns. The Order of Work and the Long-Term Vision are tables with price, savings and payback. Payback has one decimal on the Itemized pages. The Itemized pages have the columns Library, Work, Quantity, Price, Savings and Payback, with no Included group.' } ] },
  { v: 'v2026.12.14.451', date: '2026-12-14', title: 'Service Proposal: industry names, clearer tables',
    items: [ { type: 'changed', text: 'Service Proposal: the tables use the standard HVAC names (for example Return air CO2 sensors, Demand control ventilation, Disabled sequences, Supply fan VFDs, Zone temperature sensors). Each option has a heavier line between its columns, every second row is shaded, and the total rows are shaded with a heavier top line. The scope table has an Other work sub-header and the optional sensors are set apart. No number changed.' } ] },
  { v: 'v2026.12.14.450', date: '2026-12-14', title: 'PDF/OCR: fewer false holds and misread values on electric bills',
    items: [ { type: 'fixed', text: 'PDF/OCR: an electric bill is no longer held for "decimals" when its meter reads and kWh are printed to 4 decimals, as the utility prints them. Other commodities keep the check.' },
             { type: 'fixed', text: 'PDF/OCR: an end read with one digit misread in the third decimal is now repaired from the printed read difference. A misread kWh Used of one meter on a two-meter bill is repaired the same way. A rate with one misread digit on a winter or summer energy line is repaired from the line kWh and charge. The quantity of a split ECA line is set from the printed period kWh less the other ECA line. A stray mark after KW Used is no longer read as an RKVA value.' },
             { type: 'fixed', text: 'PDF/OCR: a heating or cooling season bill is no longer held for usage or total against the last bills when fewer than 12 bills of that electric, gas or propane meter are saved and no same month of another year exists.' } ] },
  { v: 'v2026.12.14.449', date: '2026-12-14', title: 'Service Proposal: counts instead of Included, one name per item',
    items: [ { type: 'changed', text: 'Service Proposal: the scope tables show the real count where they said Included (for example 202 terminal unit programs upgraded, 8 manual overrides removed). The minimum outdoor air work and each item of the other work have a row of their own. A library with work and no estimated saving shows $0. The savings tables say 2025, the page 1 text says libraries and kinds of opportunity, and the Long-Term Vision no longer lists fault reports as later work. No saving or price changed.' } ] },
  { v: 'v2026.12.14.448', date: '2026-12-14', title: 'Service Proposal: one affinity-law owner',
    items: [ { type: 'changed', text: 'Pump pressure reset: the energy text uses the one shared fan and pump power rule. No number or printed text changed.' } ] },
  { v: 'v2026.12.14.447', date: '2026-12-14', title: 'Service Proposal: tables share pages',
    items: [ { type: 'changed', text: 'Service Proposal: the tables use tighter row spacing, so the next table follows on the same page when it fits. The proposal is 6 pages. No text, name or number changed.' } ] },
  { v: 'v2026.12.14.446', date: '2026-12-14', title: 'Service Proposal: one baseline for all libraries',
    items: [ { type: 'changed', text: 'Service Proposal: one baseline for the whole proposal, the 2025 utility use and cost of every library with utility data. Both monthly tables and the Savings by Library table use it, so a share of the utility cost has one base. The Savings by Library table lists every library with its utility cost. The Estimated Savings table on the savings page is removed (the Cost Summary has the price, the savings and the payback). Page 1 states the device count of Full Scope and how many opportunity types are in the proposal. One name for one item in the type, measure and order tables. No saving in dollars changed.' } ] },
  { v: 'v2026.12.14.445', date: '2026-12-14', title: 'Service Proposal: shorter layout',
    items: [ { type: 'changed', text: 'Service Proposal: the Cost Estimate page is removed (the prices are in the Cost Summary on page 1). Both Monthly Savings tables share one page, and the Order of Work and the Long-Term Vision follow the last table when they fit. The Savings by Measure table is titled "(each alone)". A total with nothing counted prints a dash. No number changed.' } ] },
  { v: 'v2026.12.14.444', date: '2026-12-14', title: 'Service Proposal: tables only, 10 pages at most',
    items: [ { type: 'changed', text: 'Service Proposal: the report is now a set of plain tables. Page 1 has the Executive Summary and the Cost Summary. The scope is three tables (by opportunity type, by library, devices by kind). The Cost Estimate is one table. Every money value has a $ sign. A table cell holds a number, a word or a short phrase.' }, { type: 'changed', text: 'Service Proposal savings: the calculation steps, assumptions and terms are removed. The section shows the Estimated Savings, the savings by measure, one monthly table for each option (baseline, estimated HVAC load, saved energy and dollars), and the savings by library. No saving or payback number changed.' }, { type: 'fixed', text: 'Cost Estimate tab: the optional room CO2 sensor saving is the same figure the proposal prints (after the overlap with the Recommended measures).' } ] },
  { v: 'v2026.12.14.443', date: '2026-12-14', title: 'Service Proposal: page 1 fit, fewer half-empty pages, truer optional sensor saving',
    items: [ { type: 'fixed', text: 'Service Proposal: page 1 no longer prints into the footer; the Order of Work follows the device table when it fits; the rule of the months prints in full once; the control point counts read "priced as separate cost lines" and "included in the device prices"; the zone terminal unit noun is the same in the work tables; the Full Scope definition names only work that the tables list; the other room CO2 sensors say only that they are not part of the recommended scope; the optional room CO2 sensor saving of the Recommended option now counts after the overlap with the Recommended measures.' } ] },
  { v: 'v2026.12.14.442', date: '2026-12-14', title: 'Service Proposal: room CO2 savings in the overlap, clearer terms',
    items: [ { type: 'changed', text: 'Service Proposal: the room CO2 sensor saving now shares the overlap rule with the air handler ventilation measure (both cut the same outdoor air), and its months follow heating and cooling hours. The proposal names one term per idea, lists the terms it uses, says the Full Scope saving counts only the meeting and program rooms, and prints math that is true as printed.' } ] },
  { v: 'v2026.12.14.441', date: '2026-12-14', title: 'Proposal estimates: a 0 heating use is real',
    items: [ { type: 'fixed', text: 'Proposal estimates: when a building has an HVAC Load Estimate, an end use of 0 (for example no electric heating) stays 0, so the cooling and heating bases never add to more than the HVAC use of the building. The formula view shows a published limit as a note under its line.' } ] },
  { v: 'v2026.12.14.440', date: '2026-12-14', title: 'Proposal savings estimates: truer inputs',
    items: [ { type: 'changed', text: 'Proposal savings estimates: a building with no terminal unit that shows reheat gets no reheat saving; the reheat saving counts only the boxes with reheat; chilled water pumps use a 12 F temperature difference; each building uses one cooling and one heating base (the HVAC Load Estimate); monthly savings follow the hours of each measure (yearly totals unchanged); the heating fuel test uses the total gas when the months of the bills are estimates.' } ] },
  { v: 'v2026.12.14.439', date: '2026-12-14', title: 'Service Proposal: plain steps and fewer half-empty pages',
    items: [ { type: 'fixed', text: 'Service Proposal: the calculation steps use plain reasons; the page says when a published limit sets a saving; libraries with no gas meter show no gas rate; monthly savings tables have their own heading; the steps and result of a measure stay on one page, so the proposal is about 20 pages shorter.' } ] },
  { v: 'v2026.12.14.438', date: '2026-12-14', title: 'Service Proposal: clearer wording and layout',
    items: [ { type: 'fixed', text: 'Service Proposal: page 1 says how many opportunity types the proposal covers and splits the device count; the savings text says when the bills are yearly totals split into months; the optional room CO2 savings line names the Recommended option; worked steps print enough digits that the math on the page is true; the rows of one library stay on one page.' } ] },
  { v: 'v2026.12.13.437', date: '2026-12-13', title: 'Heating fuel: buildings with only yearly gas bills',
    items: [ { type: 'fixed', text: 'Savings estimates: when the gas bills give no monthly split (one bill a year), a building heats with gas when it uses 75 therms per 1,000 square feet a year or more in total; otherwise its heating is electric. Before this fix such buildings were counted as electric heat.' } ] },
  { v: 'v2026.12.13.436', date: '2026-12-13', title: 'Heating fuel read from the weather part of the gas bills',
    items: [ { type: 'fixed', text: 'Savings estimates: a building heats with gas when the part of its gas bills that follows the weather (the bills less the flat base of water heating and kitchen) is 30 therms per 1,000 square feet a year or more; otherwise its heating is electric. The flat 1,500 therm limit is removed. The Heating fuel line shows the real values.' } ] },
  { v: 'v2026.12.13.435', date: '2026-12-13', title: 'Room CO2 savings use the heating fuel of each building',
    items: [ { type: 'fixed', text: 'Room CO2 sensor savings: the heating saving is now counted in the heating fuel of each building (gas with a gas meter of 1,500 therms or more a year, otherwise electric), the same rule as the other measures. Libraries that heat with electric now show kWh instead of therms.' } ] },
  { v: 'v2026.12.13.434', date: '2026-12-13', title: 'Service Proposal: no setpoint or schedule types; Audit Report dialog: one box removed',
    items: [ { type: 'fixed', text: 'Service Proposal: the Work by Opportunity Type tables no longer list the zone setpoint and schedule opportunity types (the Service Proposal leaves out setpoint and schedule changes).' },
             { type: 'removed', text: 'Audit Report dialog: the box "Name the Service Proposal that follows this audit" is removed; the sentence it controlled is no longer printed.' } ] },
  { v: 'v2026.12.13.433', date: '2026-12-13', title: 'Audit Report matches the sent final; Service Proposal by opportunity type with the full savings steps',
    items: [ { type: 'fixed', text: 'Audit Report: the text now matches the report sent to the client on 2026-12-10 (opportunity type counts, Summary order by number, Corridor spelling, power meter and setpoint sentences).' },
             { type: 'new', text: 'Service Proposal: the work is listed by Audit opportunity type (one table per type with a column for each option), with a Devices by kind table; the repeated scope and detail lists are gone.' },
             { type: 'new', text: 'Service Proposal with Estimated Savings and Payback on: new pages show how the savings are estimated, every input and calculation step of each measure, the savings of each library with the overlap of measures, the payback, and how the months are split.' },
             { type: 'fixed', text: 'Savings calculation texts are in plain words (no program names); the room CO2 note puts the savings of the rooms before the rooms that are not recommended.' } ] },
  { v: 'v2026.12.10.432', date: '2026-12-10', title: 'Audit Report: plain sentences and heater types',
    items: [ { type: 'fixed', text: 'Audit Report, System Descriptions: sentences say what the building automation system does with each point (commands, measures, shows, gives an alarm) instead of "has ... points"; heater sections are named by type (cabinet unit heater, unit heater, baseboard heater, radiant heater, perimeter heat), with "hot water" only where a valve or hot water supply point proves it; the lighting part is headed Lighting Controls.' } ] },
  { v: 'v2026.12.10.431', date: '2026-12-10', title: 'Audit Report: 24-hour units in the schedule column',
    items: [ { type: 'fixed', text: 'Audit Report, Appendix A: the existing schedule of a building names the units that run 24 hours beside the average of the other zones (Lenexa: FCU-1).' } ] },
  { v: 'v2026.12.10.430', date: '2026-12-10', title: 'Audit Report: sentences follow the point lists',
    items: [ { type: 'fixed', text: 'Audit Report: a baseboard heater point is no longer called a perimeter heat point, a terminal unit with no setpoint values in its point list is no longer called offline, the Monticello-style lighting sentence states the points and not a schedule-only claim, the figure of a group shows a unit its sequence text covers, and the economizer cites ASHRAE 36 section 5.16.2.3 with 5.16.4 to 5.16.6.' } ] },
  { v: 'v2026.12.10.429', date: '2026-12-10', title: 'Audit Report: score and controller wording',
    items: [ { type: 'fixed', text: 'Audit Report: the readiness score text says the audit checks for each type of equipment, and a unit with its own controller reads "its own unit controller".' } ] },
  { v: 'v2026.12.10.428', date: '2026-12-10', title: 'Energy Savings tab opens faster',
    items: [ { type: 'fixed', text: 'Energy Savings tab: a large project opens in about half the time (the savings summary is made once, and the setpoint review reads each unit once).' } ] },
  { v: 'v2026.12.09.427', date: '2026-12-09', title: 'Audit Report: CO2 count wording',
    items: [ { type: 'improved', text: 'Audit Report: the units left out of the CO2 sensor count are named, and the sentence says the audit leaves them out.' } ] },
  { v: 'v2026.12.09.426', date: '2026-12-09', title: 'Audit Report: hot deck reset from the program screen',
    items: [ { type: 'fixed', text: 'Audit Report: a hot deck setpoint that the program screen resets below an outdoor air temperature now reads as that reset, with its limit, not as a high limit.' } ] },
  { v: 'v2026.12.09.425', date: '2026-12-09', title: 'Audit Report wording and layout; Service Proposal savings tied to the bills',
    items: [ { type: 'improved', text: 'Audit Report: lighting, timer, fan, economizer, reheat and setpoint sentences name only the points and settings the BAS screens show. Figures move to the next page with their caption, so fewer pages have large white space.' },
             { type: 'improved', text: 'Service Proposal: savings use the stored setpoints and fan speeds of the units, count reheat only where the units show reheat equipment, and are scaled to the cooling measured from the bills where the model covers the whole building.' } ] },
  { v: 'v2026.12.09.424', date: '2026-12-09', title: 'Audit Report and Service Proposal accuracy',
    items: [ { type: 'improved', text: 'Audit Report: every sentence about a control sequence states only what the BAS screens and points show. Units that run the same program count as one unit. Counts from one to nine are written as words.' },
             { type: 'improved', text: 'Service Proposal: duct static pressure reset savings use the fan hours of the BAS occupied schedule of the building; a building with no schedule uses 3,640 hours a year.' } ] },
  { v: 'v2026.12.09.423', date: '2026-12-09', title: 'Monthly estimated savings, one month-use source',
    items: [ { type: 'new', text: 'Service Proposal and Energy Savings: a Monthly Estimated Savings table for each option, with an Excel download. Each month follows the building use of that month.' },
             { type: 'improved', text: 'Use per month: annual bills are now shared over their months. The scorecard, the Dashboard building table, the EUI card and the Benchmarking table read the same 12 months, so they show the same EUI.' },
             { type: 'improved', text: 'Equipment Matrix Audit View and the Energy Savings tab open faster on large projects. The values are the same.' } ] },
  { v: 'v2026.12.08.422', date: '2026-12-08', title: 'Savings formulas, point check before the report',
    items: [ { type: 'improved', text: 'Savings: each estimate shows one Estimated value. Click it to open the formula view. Each step shows its formula with the real numbers and the unit of the result.' },
             { type: 'improved', text: 'Point check: the check of BAS points now shows in the report dialog before you click Generate. It also shows on the Equipment Matrix, with links to the items. Plant and hot water equipment types now follow the points on the unit.' },
             { type: 'fixed', text: 'Client reports: the text no longer names internal parts of the site. The numbers are the same.' } ] },
  { v: 'v2026.12.08.421', date: '2026-12-08', title: 'Point types reviewed, bill scan checks, Audit Report fixes',
    items: [ { type: 'fixed', text: 'Equipment Matrix: every BAS point type was reviewed again. Domestic water heater points no longer show as Boiler, Enable points show as commands, valve and damper percent feedback shows as a position, and limit points show as alarms. Odd values (for example a negative or impossible reading) get a review flag; they are never removed.' },
             { type: 'fixed', text: 'Audit Report: a point now counts only for the column its type belongs to. A status point no longer gives credit for a command (for example "Outside Air Damper Status" on a VAV box).' },
             { type: 'fixed', text: 'Bill scan: water bills with more than one meter show the right usage. A rate or usage far from the saved history of the account gets a review flag. A gas usage that was not read from the bill is held for review, never saved without notice.' },
             { type: 'improved', text: 'Reports and Dashboard: utility use, EUI and annual cost come from one calculation everywhere.' } ] },
  { v: 'v2026.12.08.420', date: '2026-12-08', title: 'Bill scan reading: pen marks and handwriting',
    items: [ { type: 'fixed', text: 'PDF / OCR: values with pen marks, circles or handwriting over them are now read.' } ] },
  { v: 'v2026.12.07.419', date: '2026-12-07', title: 'Audit Report fixes, Calendar Done status, more section tests',
    items: [ { type: 'fixed', text: 'Calendar: a change you mark Done now shows "Done, not yet verified in the BAS" in every view (the Calendar column, the To do card, the headline and the Dashboard card). Only a new BAS import or a change to the event in the calendar opens it again.' },
             { type: 'improved', text: 'Calendar: events show the same name and date and time text that Google Calendar shows. The BAS check now also covers Saturday and Sunday events.' },
             { type: 'new', text: 'Dashboard: a card shows what needs to change in the BAS for the week on the Calendar tab.' },
             { type: 'fixed', text: 'Audit Report: the Building Readiness table has a total row, and the score note states the real rule. The table prints on one page when it fits. Counts show thousands separators.' },
             { type: 'fixed', text: 'Audit Report and Service Proposal: review fixes. The heater enable point is found when it is named "Heating Enable". The count of units whose setpoints differ uses the setpoints the report prints. The CO2 wording says units need a sensor and do not have one. The exterior photocell opportunity uses the exterior units only. Override and freeze protection sentences state only what the points show. The Service Proposal can be named in the Executive Summary. A building with no zone judged against the standard setpoints no longer reads "All 0 zones match". The page says that no zone was judged and names the rooms left out.' },
             { type: 'fixed', text: 'Equipment Matrix import: units that have the same name on different devices in different files of one import are all kept. Before, only the first file kept the unit. A building name that ends with an abbreviation in brackets joins the same building without it.' },
             { type: 'fixed', text: 'BAS Trends: the Health Score, Faults and Bill Correlation use the kWh rate of the month. The Timeline, OAT Chart and Savings tabs open. Unit names are shown as plain text. BAS Alarms: the alarm log under a bar lists the same rows as the bar counts.' },
             { type: 'fixed', text: 'Home and Dashboard: Tasks This Week lists the tasks due Monday to Friday with local dates. Hours and meeting dates use local dates. Deleting a meeting removes its task. Contact and notes text show as plain text. Notes save once after you stop typing. Deleting a task asks you first.' },
             { type: 'fixed', text: 'Calculators: a stored 0 for Tax Credit, Array Cost or Net Metering Max shows as 0.' },
             { type: 'fixed', text: 'PDF Bills: a Saved Bills save now follows the duplicate choice you make for each field. Assign does not add a period the meter already has. Delete removes the bill PDF file of that bill. Opening the Saved Bills window no longer drops assigned records.' },
             { type: 'improved', text: 'More section tests run before each release: BAS Alarms, Trends and Schedules, PDF Bills, Calculators, and Dashboard and Documents.' } ] },
  { v: 'v2026.12.07.418', date: '2026-12-07', title: 'More section tests; saves change only what you edit',
    items: [ { type: 'fixed', text: 'Utility Data: Clear Bills on a meter in a contracted project keeps its frozen contract baseline. Before, it erased the baseline record.' },
             { type: 'fixed', text: 'Utility Data: a Therms edit in the bill detail panel now changes the usage the site uses. Before, the edit was stored but not used.' },
             { type: 'fixed', text: 'Utility Data: Edit Billing Period shows the stored therms of a gas bill that has no CCF value (the usage box was blank).' },
             { type: 'fixed', text: 'Utility Data: a Save with no change in Edit Billing Period, the bill detail panel or a value correction writes nothing and adds no audit row. The audit log shows Corrected for corrections.' },
             { type: 'fixed', text: 'Project Settings: the Actual Bill Days period button saves again, and the escalation set on the Settings tab reaches Building Performance.' },
             { type: 'fixed', text: 'The Clear History confirm opens on top of the history dialog.' } ] },
  { v: 'v2026.12.06.417', date: '2026-12-06', title: 'Section tests; frozen contract baselines keep their months',
    items: [ { type: 'fixed', text: 'Utility Data: the baseline months of a meter in a contracted project with a frozen baseline cannot change any more (month list, Save, Apply to All Meters). Before, a month change replaced the frozen first version and its history without a question. To change a frozen baseline, use Update baseline.' },
             { type: 'fixed', text: 'Utility Data: the Building Performance button shows its results table (it opened empty).' },
             { type: 'fixed', text: 'Energy Savings: on the project Energy Savings tab, edits of the description, measure number, floor area, notes, building, the select box and the monthly values are saved again.' },
             { type: 'fixed', text: 'Cost Estimate: the Hide Empty button in Table Settings hides the empty columns again (it did nothing).' } ] },
  { v: 'v2026.12.06.416', date: '2026-12-06', title: 'Saves change only what you edit',
    items: [ { type: 'fixed', text: 'Utility Data: Edit Billing Period, Edit Building and Edit Meter save only the fields you change. Opening and saving with no change leaves the record as it was; names and addresses keep their spaces; a meter keeps its own units.' },
             { type: 'fixed', text: 'Utility Data: on electric bills, a kWh value typed in the bill dialog is saved. The other places that show the same kWh follow it and are read-only.' },
             { type: 'fixed', text: 'Utility Data: Value Correction Mode saves nothing when the value is not changed, and clicking a cell no longer opens the bill panel behind it. Gas bills show their therms in the editor.' },
             { type: 'fixed', text: 'Projects: Save Project changes only the fields you edit (progress, escalation 0, floor area, contract type and the client stay as stored).' },
             { type: 'fixed', text: 'EMS Leads: the lead drawer saves only the fields you change, and opening the EMS page no longer changes stored leads. A CSV import stores dates as YYYY-MM-DD.' },
             { type: 'fixed', text: 'Equipment Matrix: in Edit Mode, clicking in and out of a cell no longer saves it as an edit.' },
             { type: 'fixed', text: 'Solar and BAS calculators: Save keeps stored values you did not change (including 0); a saved 0 override shows 0; saved Solar rates show when you open the calculator again.' },
             { type: 'fixed', text: 'Meetings: a recurring meeting on Sunday stays on Sunday, and typed values stay when you add a contact or topic or change the type. Budget: a blank month is not saved as 0.' },
             { type: 'fixed', text: 'EMS Leads: the lead drawer shows every stored value, including a stage or priority not in the list, an annual value written as text, and a date it cannot read (shown as Stored: ...).' },
             { type: 'fixed', text: 'Utility Data: the RkVA line on an electric bill reads RkVA and RkVA Rate (the unit was shown twice).' },
             { type: 'fixed', text: 'Opening a page no longer changes stored data: Equipment Matrix types, BAS alarm labels and empty lists are worked out for the screen only, so an unrelated save does not store them.' } ] },
  { v: 'v2026.12.05.414', date: '2026-12-05', title: 'Report History names the Board Executive Summary',
    items: [ { type: 'fixed', text: 'Report History: a saved Board Executive Summary is listed by that name, not as an annual report.' } ] },
  { v: 'v2026.12.05.413', date: '2026-12-05', title: 'Presented quarterly reports and Report History',
    items: [ { type: 'fixed', text: 'Savings reports: the Q1 and Q2 presented reports now print as the presented documents did: the cover wording, status colours and arrows, the observations sentences, the rankings Trend column, the labels and whole dollars. The figures do not change.' },
             { type: 'fixed', text: 'Savings reports: the Q3 presented report prints the pages of the final document when the same sections are selected (27 pages), with its cost terms in Appendix A.' },
             { type: 'fixed', text: 'Report History: a saved report now opens and downloads with its letterhead and page-foot graphic, at the same text sizes as the preview, and with the same file name as the normal download.' },
             { type: 'fixed', text: 'Board Executive Summary: Save and Download now use this report (they used the report opened last), and the file is named Board Executive Summary.' } ] },
  { v: 'v2026.12.05.412', date: '2026-12-05', title: 'Equipment Matrix: more equipment typed from its points',
    items: [ { type: 'fixed', text: 'Equipment Matrix: rows typed other or as a monitor are now typed from their points when the points show what they are: multizone air handlers, VAV boxes that report airflow, cooling tower systems, weather feeds, window shades, security outputs, emergency air shutoff, perimeter heat valve programs and cooling zone dampers. DWH is read as domestic hot water.' },
             { type: 'fixed', text: 'Audit Report: an energy dashboard program is no longer counted with the chilled water plant.' } ] },
  { v: 'v2026.12.05.411', date: '2026-12-05', title: 'Solar rate presets and presented quarterly report pages',
    items: [ { type: 'fixed', text: 'Solar calculator: the 2LGSF customer charge is now $102.86 a month, as on the tariff and the bills. The 2MGAEW and 2SGSE energy rates now come from their own rate sheets.' },
             { type: 'fixed', text: 'Savings reports: a presented quarterly report shows the figures of the presented document on its baseline data, fuel and year-to-date pages, and the energy use intensity totals and changes as printed.' } ] },
  { v: 'v2026.12.05.410', date: '2026-12-05', title: 'Equipment types, one BAS point count and the solar 2LGSF rates',
    items: [ { type: 'fixed', text: 'Equipment Matrix: unit ventilators, zone heat pumps, fan coils and split indoor units are now typed as fan coils, and unit heaters as heaters, from their points. Only rows typed other or monitoring change. Fan coils now price a room CO2 sensor, except in stairs, restrooms and corridors.' },
             { type: 'fixed', text: 'Audit Report: the BAS point count on the cover, the Executive Summary and the Point Inventory now uses one rule, the Equipment Matrix count. Distinct points of network copies and merged units are no longer counted as one.' },
             { type: 'fixed', text: 'Solar calculator: the 2LGSF rate preset now reads its energy, demand and facilities rates from the published tariff table. Before, it held the rates of another rate code.' },
             { type: 'fixed', text: 'Savings reports: a presented quarterly report keeps the layout it was printed in. Q1 and Q2 do not change.' } ] },
  { v: 'v2026.12.05.409', date: '2026-12-05', title: 'Fan size estimate keeps zone heat pumps apart from central air handlers',
    items: [ { type: 'fixed', text: 'Fan size estimate (Cost Estimate payback): a unit with no size data takes the size of units of the same kind only. A zone heat pump (a unit with a reversing valve) never sets the size of a central air handler. No value changes on current projects.' } ] },
  { v: 'v2026.12.05.408', date: '2026-12-05', title: 'Equipment Matrix: damper signal terminals and two stored types corrected',
    items: [ { type: 'fixed', text: 'Equipment Matrix: a terminal with a damper signal point is now typed as a VAV box, so it is audited and priced as one.' },
             { type: 'fixed', text: 'Equipment Matrix: rows stored as a cooling tower or as a monitor by an older import are read again from their name. A room name with CT before a VAV tag is a VAV box, not a cooling tower.' },
             { type: 'fixed', text: 'The room CO2 estimate and the BAS Savings Calc read one default weather city. No value changes.' } ] },
  { v: 'v2026.12.05.407', date: '2026-12-05', title: 'Solar, EUI benchmarks, demand control ventilation and three new ECM calcs match the workbooks; sequence and trend file imports',
    items: [ { type: 'fixed', text: 'Solar calculator: production of each array is scaled from the kW it was simulated at to the kW installed, demand rates follow the existing and net metered rate tables, the interconnection choice (net metering or behind the meter) sets the size that is credited, and payback is shown with and without the tax credit, as in the solar workbook.' },
             { type: 'fixed', text: 'Benchmarking (energy use intensity): the national median values and the building type list come from the EUI Benchmarking Data workbook. Retail is 51.4, high school 44.04 and elementary school 42.19 kBtu per square foot. A building type with no percentile table shows no percentile rank.' },
             { type: 'fixed', text: 'Demand control ventilation savings (Cost Estimate room CO2 line and the air handler CO2 measure) use the hour-by-hour outdoor air model of the ECM calc, with typical Kansas City weather. Cooling savings now count the moisture removed from outdoor air, so the cooling kWh saved is about 4 to 5 times the old value. Heating savings do not change.' },
             { type: 'new', text: 'ECM calcs: Gas Domestic Water Heater Replacement, Electric Unit Heater Replacement and Motorized Damper Replacement, each equal to its workbook.' },
             { type: 'new', text: 'Facility Audit: Import control sequences (CSV) reads the control sequence list into the site. A preview shows each library with the rows kept and dropped before anything is saved. Setpoint values and reset limits already stored stay on matching rows.' },
             { type: 'new', text: 'BAS Trends: Import takes a WebCTRL trend CSV or the trend zip. Building and equipment are read from the file and the Equipment Matrix, and every recognised column is mapped. You can still change them before Import.' },
             { type: 'fixed', text: 'Energy Graphics pollution calculator: the forest line now says acres of U.S. forest absorbing CO2 for one year, as in the report.' } ] },
  { v: 'v2026.12.05.406', date: '2026-12-05', title: 'ECM calcs: weatherization, lighting and three more equipment workbooks match',
    items: [ { type: 'fixed', text: 'ECM calc Weatherization: the proposed heating and cooling savings (from the envelope inputs or typed from an audit) are capped at 6.66% of the modelled heating and 4.5% of the modelled cooling, as in the weatherization workbook. With no modelled energy entered, the result is the same as before.' },
             { type: 'fixed', text: 'ECM calc Lighting Replacement: equals the LSI lighting and roadway lighting workbooks. New input: number of proposed fixtures (0 = same as existing). A new fixture that uses more power now shows a negative saving, as in the workbook.' },
             { type: 'fixed', text: 'ECM calc RTU Replacement: equals the split-system air handler, ground source heat pump and outdoor air unit workbooks. Electric heating is calculated by load bin, with new results for heating kWh, heating kW and the total kWh and kW saved. A new unit that is less efficient now shows a negative saving.' } ] },
  { v: 'v2026.12.04.405', date: '2026-12-04', title: 'ECM calcs: outdoor air, demand control ventilation and energy recovery match the workbooks',
    items: [ { type: 'fixed', text: 'ECM calcs Outdoor Air Dampers, Demand Control Ventilation and Energy Recovery Wheel use the hour-by-hour model of the outdoor air workbooks (8,760 hours of weather, the weekly schedule, kW per ton by outdoor temperature). The results equal the workbooks. Each calc takes the existing and the new outdoor air, so a saving can be negative when the new side brings in more air.' },
             { type: 'new', text: 'ECM calc Energy Recovery Wheel: the wheel effectiveness is calculated from the air flows and the air temperatures, as in the effectiveness workbook.' } ] },
  { v: 'v2026.12.04.404', date: '2026-12-04', title: 'ECM calcs match the workbooks; Service Proposal reheat savings held to a published share',
    items: [ { type: 'fixed', text: 'ECM calc RTU Replacement: cooling kWh saved and cooling kW saved use the part-load kW/ton and run hours of the RTU workbook, so they equal it. New input: existing cooling kW (sum of the 12 monthly peaks). The SEER inputs are gone; the workbook takes SEER from EER.' },
             { type: 'fixed', text: 'ECM calc VFD: the load factor method of the VFD workbook is the default. The affinity law stays a choice.' },
             { type: 'fixed', text: 'Service Proposal: supply air temperature reset saves at most 28% of the building heating, and terminal minimum airflow at most 34% (PNNL building re-tuning study). Before, a small building could show a saving of all its heating. Each estimate shows this step.' } ] },
  { v: 'v2026.12.04.403', date: '2026-12-04', title: 'BAS Savings Calc peak and rebate match the workbook; Service Proposal reheat fuel from the points',
    items: [ { type: 'fixed', text: 'BAS Savings Calc: peak kWh saved counts cooling only, in June to August, at outdoor temperatures above 92.5 F, in the peak hours, as in the BAS Savings Calc workbook. Non-peak kWh saved is the rest of the cooling saved; heating is in neither line. The rebate uses these two lines, so it equals the workbook.' },
             { type: 'fixed', text: 'Service Proposal: supply air temperature reset and terminal minimum airflow reheat savings use the reheat fuel that the terminal unit points show (a "Heating SCR" point = electric reheat, a hot water valve = gas). The bill rule is used only when the terminal units have no reheat points.' } ] },
  { v: 'v2026.12.04.402', date: '2026-12-04', title: 'Audit Report and Service Proposal: more claims checked against the points',
    items: [ { type: 'fixed', text: 'Service Proposal: a unit whose room CO2 reading is on its own BAS row ("VRF-02 CO2 Monitoring") is no longer priced for a CO2 sensor. The programming-only line names its point count.' },
             { type: 'fixed', text: 'Audit Report: a row that names two units ("UH-1 & UH-2") counts as two units in every count and table.' },
             { type: 'fixed', text: 'Audit Report: terminal units with an airflow control loop are described as modulating their damper; dual-duct units that read one deck airflow say so.' },
             { type: 'fixed', text: 'Audit Report lighting: "occupancy status points" replaces "occupancy sensor points"; a Demand Level point is no longer called a light level point.' },
             { type: 'fixed', text: 'Audit Report heaters: an enable point is described as "the BAS enables each heater", not as a schedule start.' },
             { type: 'fixed', text: 'Service Proposal: the Compliance optional room CO2 price lists the price of each library. Units on the penthouse floor and in IT rooms are not priced for room CO2 sensors.' },
             { type: 'new', text: 'Edit Billing Period: a History view shows every change to a bill (who, when, old and new value). History starts with this version; it needs the server update to record changes.' } ] },
  { v: 'v2026.12.03.401', date: '2026-12-03', title: 'Audit Report and Service Proposal claims; live updates; one date reader',
    items: [ { type: 'fixed', text: 'Audit Report and Service Proposal: a unit is never said to lack a device that one of its own points shows (CO2, fan drive, damper, pumps). The CO2 counts of the summary equal the library pages.' },
             { type: 'fixed', text: 'Service Proposal: no internal text in the PDF; each list title names its option; held overrides are priced per unit; the optional room CO2 scope counts sensors and shows the price of each library.' },
             { type: 'fixed', text: 'Audit Report: each library chapter starts on a new page.' },
             { type: 'change', text: 'Changes made by another user now arrive right away (live change notices). The 60-second background check no longer runs.' },
             { type: 'change', text: 'Bill dates are read by one date reader. Dates such as 2026/1/9 are now read correctly. Numbers do not change.' } ] },
  { v: 'v2026.12.03.400', date: '2026-12-03', title: 'Display fixes; one owner for baseline totals; calendar fix',
    items: [ { type: 'fixed', text: 'Savings Projection no longer stops when the Control Service Company row is hidden.' },
             { type: 'fixed', text: 'Utility Data project panel: propane use and cost now show in each month and in the annual total; the month total cost includes propane.' },
             { type: 'fixed', text: 'Graphics and Setpoints: the baseline EUI of each building comes from the same calculation as Utility Data.' },
             { type: 'fixed', text: 'Proposal measures table: the total shows a dash until the full scope is complete.' },
             { type: 'fixed', text: 'Long summary labels wrap instead of being cut off; the Baseline Data table has more side space; escalation percents round to one decimal.' },
             { type: 'fixed', text: 'Quarterly report: a long Terms list continues on the next page so Appendix A has no large empty space.' },
             { type: 'fixed', text: 'Calendar: a changed single event no longer changes other events of its series.' },
             { type: 'fixed', text: 'Quarterly report: Appendix B always starts on its own page; Appendix A leaves out a sentence whose project value is missing (no blanks).' },
             { type: 'fixed', text: 'Savings Projection: the Total column and the Total Projected Savings card add all years shown, not Year 1 only.' },
             { type: 'change', text: 'The Dashboard baseline and the Utility Data panels read the one baseline calculation. CSV files are read by one reader. Numbers do not change.' },
             { type: 'change', text: 'The site no longer converts data in the old shape (projects without a customer and scope). All live projects already have both. A restored backup in the old shape shows no buildings.' } ] },
  { v: 'v2026.12.02.399', date: '2026-12-02', title: 'Actual kW every month; one baseline use and cost',
    items: [ { type: 'change', text: 'Savings and the baseline use Actual kW in every month. Billed kW is no longer used for any month. Presented savings figures do not change.' },
             { type: 'change', text: 'Baseline cost: the baseline use of each month times the rates of that month for each charge (energy, kW), plus the fixed charges on the bill. One calculation now gives the baseline use and cost to every page, report and graphic.' },
             { type: 'new', text: 'Utility Data: new project setting “Bill credits in cost”. Left out (fixed charges only) is the default. Included as billed counts every charge on the bill, credits and the franchise fee included. Savings do not change.' },
             { type: 'fixed', text: 'A meter without a stored baseline fit now uses the fit of its baseline months only, with the weather of its building.' },
             { type: 'fixed', text: 'Electric bills that carry only a bill total are now counted in the baseline cost and actual cost of reports.' },
             { type: 'fixed', text: 'Show calculation: degree days show the real base (60 °F), the weather columns are filled, and a bill without a cost says it is missing instead of $0.00.' } ] },
  { v: 'v2026.12.01.398', date: '2026-12-01', title: 'Dashboard is a short summary; one way to save a bill',
    items: [ { type: 'change', text: 'Dashboard: the top card lists every building for the latest month with its savings, the main reason in numbers (for example Electric kW, actual vs baseline) and whether its bills are in. Click a building to open its Meter Performance tab.' },
             { type: 'change', text: 'Dashboard: the quarter card shows the quarter to date against its projected savings for the same months.' },
             { type: 'change', text: 'Dashboard, Building Performance: Projected, Actual, % of projected, Status and Bills. The Difference and Current cost columns and the notes under the table are removed (Status and the hover give the same facts). Projected comes from the measures of each building.' },
             { type: 'fixed', text: 'Bills assigned from Saved Bills now store the same fields as bills saved from the PDF panel, so the kW rate of a bill no longer depends on how it was saved. Stored bills do not change.' } ] },
  { v: 'v2026.12.01.397', date: '2026-12-01', title: 'Show calculation of the contract baseline',
    items: [ { type: 'new', text: 'Utility Data: Show calculation opens the contract baseline of a meter step by step: the stored record and its history, the inputs, the weather fit, the split of each bill into calendar months, each month with its formula and the real values, the totals and the savings. Months typed in by hand are labeled Manual override.' } ] },
  { v: 'v2026.12.01.396', date: '2026-12-01', title: 'Dashboard shows negative savings and projected vs actual savings',
    items: [ { type: 'new', text: 'Dashboard: a card at the top lists each building whose savings for the latest month are below $0, with the Meter Performance table of that month and the measured causes (kW above the baseline, weather outside the baseline range, schedule and set points, flagged bills).' },
             { type: 'new', text: 'Dashboard, Building Performance: Projected $, Actual $, Difference $, % of projected and a plain status for the same months. A row under the headers names the months of every column. Click a $ to see how it is calculated.' },
             { type: 'fixed', text: 'Dashboard, Building Performance: the Baseline column counts only the meters in the savings. It shows all bills in, a bill not entered, or no baseline.' } ] },
  { v: 'v2026.12.01.395', date: '2026-12-01', title: 'Contract baseline is fully frozen, with its history',
    items: [ { type: 'fixed', text: 'Utility Data: the contract baseline never changes by itself. A later bill edit or a weather data change shows a notice with what changed and an Update baseline button; it changes only when you confirm. The warning lists every baseline month that would change and the effect on each quarter not yet presented.' },
             { type: 'new', text: 'Utility Data: Baseline history shows the Original baseline and every update, with who, when and why. Nothing is deleted.' },
             { type: 'fixed', text: 'Utility Data, Dashboard and Building Comparison show the same stored baseline as the savings use, also when weather data is not loaded. Propane, water and sewer baseline use now show the weather-adjusted value the savings always used; no savings figure changes.' },
             { type: 'fixed', text: 'Quarterly reports: the Year-to-Date page of a presented report stops at the end of its quarter and shows each quarter at its presented figure, with no adjustment row. The percent footnote, the building counts, the Site Energy Use Intensity Trend table and the chart building names are fixed.' },
             { type: 'fixed', text: 'Dashboard: Total Savings equals the Savings cards. A building with no baseline shows the cost of all its bills. Generate Preview keeps its reason in the dialog.' } ] },
  { v: 'v2026.12.01.394', date: '2026-12-01', title: 'kW baseline is stored with the contract baseline',
    items: [ { type: 'fixed', text: 'Utility Data, Energy Graphics and the quarterly reports: the kW baseline of a contracted electric meter is now stored once with the rest of the contract baseline, so a later bill edit cannot move it. The kW fit and the savings compare now use the same kW of each month, the highest bill kW. No figure changes.' },
             { type: 'fixed', text: 'PDF / OCR: each bill shows one state, Saved, Saved with values that differ, or Not saved, and the header, the building pills and the footer count the same way. Save All saves only bills that are not saved yet; a bill whose values differ has Update saved bill and Keep saved values. The building pills and bill numbers follow the page order of the PDF.' },
             { type: 'fixed', text: 'PDF / OCR: a single bill saved with no project picked now goes to the meter with its account number instead of only to Saved Bills.' } ] },
  { v: 'v2026.11.30.393', date: '2026-11-30', title: 'Projected savings by month use the same calculation as the totals',
    items: [ { type: 'improved', text: 'The monthly projected savings on the Dashboard, Energy Graphics, Utility Data and the reports now come from the same calculation as the Energy Savings totals. No figure changes.' } ] },
  { v: 'v2026.11.30.392', date: '2026-11-30', title: 'Cost Estimate shows one savings figure',
    items: [ { type: 'fixed', text: 'Cost Estimate: the savings line under each option shows only the estimate of that option. It no longer adds the Energy Savings matrix total after it, and Compliance no longer shows a matrix figure after "No energy savings claimed".' },
             { type: 'improved', text: 'Energy Savings tab: the Service Proposal Measures card shows one Zone CO2 row for each proposal section that has it, at the price of that section.' } ] },
  { v: 'v2026.11.27.391', date: '2026-11-27', title: 'Energy Savings tab shows the Service Proposal savings',
    items: [ { type: 'improved', text: 'The Energy Savings tab now lists every Service Proposal measure and the savings of each option. The Energy Savings tab, the Cost Estimate and the Service Proposal now use one calculation, so their numbers always agree.' } ] },
  { v: 'v2026.11.25.390', date: '2026-11-25', title: 'Cost Estimate: savings shown once per item',
    items: [ { type: 'fixed', text: 'Cost Estimate: an item that covers several merged rows shows its estimated savings and payback on the first row only, so the column no longer counts it twice.' } ] },
  { v: 'v2026.11.25.389', date: '2026-11-25', title: 'Smaller PDF downloads',
    items: [ { type: 'improved', text: 'Download PDF saves the pages at 150 dpi. A long report is about half the size, so it fits in an email. The text stays sharp.' } ] },
  { v: 'v2026.11.25.388', date: '2026-11-25', title: 'Equipment Matrix scores match the Audit Report',
    items: [ { type: 'fixed', text: 'Equipment Matrix: the score boxes always show the Audit Report scores of the buildings in view. The Type and Search filters no longer change them.' },
             { type: 'improved', text: 'Equipment Matrix: Sequence Readiness shows None apply when no sequence applies, a new Units Scored box shows how many units the scores cover, and the Equipment box is now Programs Imported.' } ] },
  { v: 'v2026.11.25.387', date: '2026-11-25', title: 'Service Proposal: savings of each item',
    items: [ { type: 'new', text: 'Service Proposal: with Estimated Savings and Payback on, the Itemized Measures tables of Recommended and Full Scope show the estimated savings per year and the payback of each item, and an option total. Check Cost Estimate and Itemized Measures to print them.' } ] },
  { v: 'v2026.11.25.386', date: '2026-11-25', title: 'Service Proposal: savings option and library list title',
    items: [ { type: 'new', text: 'Service Proposal: a new box Estimated Savings and Payback under Cost Estimate. It is on by default. Turn it off to leave every savings and payback number out of the proposal; prices stay the same.' },
             { type: 'improved', text: 'Service Proposal: the library list has its own title, Recommended Scope of Work by Library, and starts on a new page when little room is left.' } ] },
  { v: 'v2026.11.25.385', date: '2026-11-25', title: 'Audit Report: consistent counts and text',
    items: [ { type: 'improved', text: 'Audit Report: disabled sequences (freeze protection, lockouts, rotation, economizer) are now opportunities, a missing device counts once, the CO2 counts name every unit, and the text no longer contradicts itself. The cover names the Service Proposal that follows the audit.' },
             { type: 'improved', text: 'Service Proposal: one line per library to enable the disabled sequences.' } ] },
  { v: 'v2026.11.23.384', date: '2026-11-23', title: 'Cost Estimate: savings labels spelled out',
    items: [ { type: 'changed', text: 'Cost Estimate: the savings columns are now named Estimated savings per year (likely) and Payback (years), and the top line says per year and years in full.' } ] },
  { v: 'v2026.11.23.383', date: '2026-11-23', title: 'Cost Estimate: savings shown clearly',
    items: [ { type: 'changed', text: 'Cost Estimate: the estimated savings and payback of the option now show at the top, under the pricing settings line. Recommended and Full Scope tables have two new columns, Est. savings and Payback, for each item; hover a savings value to see its range. These columns are on the site only: the Service Proposal, the Audit Report and Export to Excel do not change. Item values do not add up to the top line, because work in one building overlaps.' } ] },
  { v: 'v2026.11.23.382', date: '2026-11-23', title: 'Service Proposal: savings from engineering formulas',
    items: [ { type: 'changed', text: 'Service Proposal and Cost Estimate: estimated savings now come from engineering formulas for each kind of work (fan and pump laws, airflow and heat transfer with typical weather hours) using the utility use of each building and its equipment, in place of fixed savings shares. Savings, payback and the work kept in Recommended can change.' } ] },
  { v: 'v2026.11.23.381', date: '2026-11-23', title: 'Audit Report: Effect wording',
    items: [ { type: 'changed', text: 'Audit Report, Opportunities Summary: Effect phrases say how much less energy is wasted (for example "Less energy wasted on outdoor air"), not that no energy is wasted.' } ] },
  { v: 'v2026.11.22.380', date: '2026-11-22', title: 'Audit Report: Effect column says how each fix helps',
    items: [ { type: 'changed', text: 'Audit Report (Detailed style), Opportunities Summary: the Effect column says in a few words how each fix helps, energy first (for example "Cuts fan energy at part load", "Ventilation matched to occupancy"), in place of "Energy use" or "Equipment control". Same text in the PDF and in Word.' } ] },
  { v: 'v2026.11.20.379', date: '2026-11-20', title: 'Dampers are not graded as units',
    items: [ { type: 'fixed', text: 'Equipment Matrix: a damper program (for example a cross-tie damper between two rooftop units) is typed Damper and is not graded like a rooftop unit or air handler. Smoke dampers are typed Fire / Smoke.' },
             { type: 'changed', text: 'Cost Estimate: damper programs no longer add rooftop unit or air handler work, so some totals are lower.' } ] },
  { v: 'v2026.11.20.378', date: '2026-11-20', title: 'Word downloads and faster start',
    items: [ { type: 'fixed', text: 'Service Proposal (Word): in the Install & Programming Detail lists, each bullet and its text are on one line.' },
             { type: 'fixed', text: 'Audit Report (Word): the Executive Summary text fills page 2 and continues on page 3, with no empty space.' },
             { type: 'improved', text: 'The site starts faster: the PDF, Excel, Word and text-reading tools load when you first use them.' } ] },
  { v: 'v2026.11.19.377', date: '2026-11-19', title: 'Building power meter: $5,000',
    items: [ { type: 'changed', text: 'Cost Estimate and Service Proposal: each building power meter is a fixed price of $5,000 (material and labor). The Excel export has a Fixed-price sheet.' } ] },
  { v: 'v2026.11.19.376', date: '2026-11-19', title: 'Internal checks',
    items: [ { type: 'improved', text: 'Internal: the release checks now protect a Recommended option with no work.' } ] },
  { v: 'v2026.11.19.375', date: '2026-11-19', title: 'Service Proposal: no Recommended work',
    items: [ { type: 'fixed', text: 'Service Proposal and Cost Estimate: when every Recommended item pays back in more than 10 years, Recommended says None now and lists the items with their payback.' } ] },
  { v: 'v2026.11.19.374', date: '2026-11-19', title: 'Service Proposal: Order of Work',
    items: [ { type: 'fixed', text: 'Service Proposal: the Order of Work has one step per kind of work: equipment check, power meters, manual overrides, sequences, terminal units.' } ] },
  { v: 'v2026.11.19.373', date: '2026-11-19', title: 'Annual energy use and savings estimates',
    items: [ { type: 'fixed', text: 'A building whose gas bill is one month behind its electric bill, or that buys propane by delivery, now shows its annual energy use and its estimated savings.' } ] },
  { v: 'v2026.11.19.372', date: '2026-11-19', title: 'Service Proposal: page 1 fit',
    items: [ { type: 'fixed', text: 'Service Proposal: shorter Cost Summary sentence so the page 1 table ends above the footer.' } ] },
  { v: 'v2026.11.19.371', date: '2026-11-19', title: 'Service Proposal: page 1 fit',
    items: [ { type: 'fixed', text: 'Service Proposal: the page 1 cost table stays above the footer, and the air handler CO2 control has its own name.' } ] },
  { v: 'v2026.11.19.370', date: '2026-11-19', title: 'Service Proposal: estimated savings and payback',
    items: [ { type: 'improved', text: 'Service Proposal: each option shows its estimated yearly savings and payback. Recommended holds only work with an estimated payback of 10 years or less, plus power meters, ventilation and safety items; the rest is listed as not recommended now.' } ] },
  { v: 'v2026.11.19.369', date: '2026-11-19', title: 'Service Proposal: room CO2 sensors only where they pay',
    items: [ { type: 'improved', text: 'Service Proposal: the optional room CO2 sensors cover only meeting and program rooms, with estimated savings and payback. Restrooms, custodial and telecom rooms no longer count as rooms that need a CO2 sensor.' } ] },
  { v: 'v2026.11.19.368', date: '2026-11-19', title: 'Service Proposal: one cost per option',
    items: [ { type: 'improved', text: 'Service Proposal: the Cost Estimate shows one estimated cost per option, with no split into devices and programming.' } ] },
  { v: 'v2026.11.19.367', date: '2026-11-19', title: 'Service Proposal: clear scope of work',
    items: [ { type: 'improved', text: 'Service Proposal: the Recommended Scope of Work lists the devices installed and the programming done, each with what it does, then one line per piece of equipment in each library (Install, Program, Fix).' }, { type: 'feature', text: 'Service Proposal: the room CO2 sensors show as an optional add with their price under Recommended and Compliance.' } ] },
  { v: 'v2026.11.19.366', date: '2026-11-19', title: 'Service Proposal: Recommended Scope of Work',
    items: [ { type: 'improved', text: 'Service Proposal: the Recommended work is now a scope of work for each library: what is installed and programmed on which equipment, with the step of each item. The large step table is removed. Prices do not change.' } ] },
  { v: 'v2026.11.19.365', date: '2026-11-19', title: 'Audit Report Word file: building page tables',
    items: [ { type: 'fix', text: 'Audit Report Word file: the building page tables have the row lines and Total lines of the PDF, text at the top of each row, wrapped bullet lines under the text, AHU-1 hyphens and a small gap under each score ring.' } ] },
  { v: 'v2026.11.19.364', date: '2026-11-19', title: 'Audit Report Word file: building pages',
    items: [ { type: 'fix', text: 'Audit Report Word file: each building page shows both columns of facts beside the photo, the green check marks show, and the table rows are as tight as in the PDF.' } ] },
  { v: 'v2026.11.19.363', date: '2026-11-19', title: 'Audit Report: wrapped opportunity lines',
    items: [ { type: 'improved', text: 'Audit Report: when an opportunity wraps, the next lines sit a little further in than its first line.' } ] },
  { v: 'v2026.11.19.362', date: '2026-11-19', title: 'Audit Report: opportunities indented',
    items: [ { type: 'improved', text: 'Audit Report: the opportunities under the system descriptions of each library are indented 1/4 in, in the PDF and in Word.' } ] },
  { v: 'v2026.11.19.361', date: '2026-11-19', title: 'Audit Report: building page photo and rings',
    items: [ { type: 'improved', text: 'Audit Report: on each building page the photo is full size and the three score rings are below it. A score with no value shows as N/A. The table can use the page down to the footer.' } ] },
  { v: 'v2026.11.19.360', date: '2026-11-19', title: 'Audit Report: building pages on one page; utility charts; numbers in order',
    items: [ { type: 'improved', text: 'Audit Report: each building page fits on one page. Missing points of the same units are one bullet. The ring labels sit under the rings.' },
             { type: 'improved', text: 'Audit Report: Utility Use by Library is charts after the building pages: the 2025 ranking and the Energy Use Intensity of each library for each year. The table page and the separate end page are removed.' },
             { type: 'fix', text: 'Audit Report: the opportunity numbers run 1 to N through the report and do not start again at each library. Scope and Method lists the heaters and exhaust fans.' } ] },
  { v: 'v2026.11.18.359', date: '2026-11-18', title: 'Audit Report: one utility page for all buildings; review fixes',
    items: [ { type: 'feature', text: 'Audit Report: one Utility Use page ranks the buildings by Energy Use Intensity and shows the yearly change in total energy of each building. The building pages no longer show a yearly chart.' },
             { type: 'removed', text: 'Audit Report: the ASHRAE 36 Readiness page, which repeated the cover.' },
             { type: 'fix', text: 'Audit Report: the * note prints under its own library; the Executive Summary unit counts add up; the CO2 counts agree; a repeated cause is not repeated in full; Electric only replaces No gas meter on file.' } ] },
  { v: 'v2026.11.18.358', date: '2026-11-18', title: 'Audit Report: plain power meter item; simple numbers in the Opportunities Summary',
    items: [ { type: 'improved', text: 'Audit Report: the building power meter item is one line, with no Impact text and no asterisk.' },
             { type: 'improved', text: 'Audit Report: the No. column of the Opportunities Summary shows the number of the item in its library section (1, 2, 3).' } ] },
  { v: 'v2026.11.18.357', date: '2026-11-18', title: 'Audit Report layout; proposal without setpoint and schedule work',
    items: [ { type: 'improved', text: 'Audit Report: each building page shows its utility use in a facts card (Energy Use Intensity, kWh, therms or electric only, cost, floor area) and a chart of every complete year on file.' },
             { type: 'improved', text: 'Audit Report: Building Readiness follows the Executive Summary; the separate ASHRAE 36 building pages are gone; a * marks each opportunity that is not an ASHRAE 36 item.' },
             { type: 'improved', text: 'Audit Report: the Opportunities Summary has one line per row; Appendix A names the ASHRAE 36 default setpoints.' },
             { type: 'change', text: 'Service Proposal: no lines or text for changing setpoints or schedules.' } ] },
  { v: 'v2026.11.18.356', date: '2026-11-18', title: 'Service Proposal: override lines',
    items: [ { type: 'fixed', text: 'Service Proposal: an override line does not repeat its own name under Programming.' } ] },
  { v: 'v2026.11.18.355', date: '2026-11-18', title: 'Service Proposal: clearer cost line names',
    items: [ { type: 'fixed', text: 'Service Proposal: each cost line has a short name of the work (Building Power Meter, Zone Setpoint Reprogramming), and one device reads as one (1 Differential Pressure Sensor).' } ] },
  { v: 'v2026.11.18.354', date: '2026-11-18', title: 'Audit Report utility use; one opportunity = one cost line',
    items: [ { type: 'improved', text: 'Audit Report: each building page shows its 12-month utility use, floor area and Energy Use Intensity, and a new page compares the buildings.' },
             { type: 'improved', text: 'Service Proposal: each opportunity is one line in the cost estimate. Setpoints and the terminal unit upgrade have one line per building.' },
             { type: 'improved', text: 'Service Proposal: manual overrides, schedules, exterior lighting photocells, interior lighting occupancy sensors and building power meters have a priced line.' },
             { type: 'improved', text: 'Audit Report: the cover says how many of the opportunities the Recommended option covers.' },
             { type: 'fixed', text: 'Sidebar: the weekday is next to the time, so the date does not wrap.' } ] },
  { v: 'v2026.11.18.353', date: '2026-11-18', title: 'Audit Report: clearer wording, building pages, terminal unit upgrade price',
    items: [ { type: 'improved', text: 'Audit Report: sentences give the library and the unit total first, then the number. The zone setpoints name the recommended values. Lighting says what the lights do.' },
             { type: 'improved', text: 'Audit Report: industry terms are spelled out once with the abbreviation, then abbreviated (BAS, AHU, VAV, RTU, FCU, DOAS, ERV).' },
             { type: 'improved', text: 'Audit Report: every library page has its score rings, a one-sentence opportunity per line, and a recommendation under a missing power meter.' },
             { type: 'improved', text: 'Service Proposal: a Terminal Unit Program Upgrade line, 1 hour per terminal unit, in Recommended and Full Scope.' },
             { type: 'fixed', text: 'Audit Report: the blue library title band has no line through the middle (PDF and Word).' } ] },
  { v: 'v2026.11.18.352', date: '2026-11-18', title: 'Audit Report: lighting, manual overrides, terminal unit sequence standard',
    items: [ { type: 'improved', text: 'Audit Report: lighting control units are part of the audit. A missing photocell on exterior lighting, lighting with no schedule and interior lighting with no occupancy control are opportunities.' },
             { type: 'improved', text: 'Audit Report: a manual override that holds a pump pressure, supply air or duct static pressure setpoint is an opportunity, with the value from the WebCTRL screen. It is listed on the row of its equipment type.' },
             { type: 'improved', text: 'Audit Report: the terminal unit programs are compared with the Control Service Company standard terminal unit sequence, and the report recommends the upgrade where a program is below it.' },
             { type: 'fixed', text: 'Audit Report: a value with its unit (1 in. w.c.) does not break across two lines.' } ] },
  { v: 'v2026.11.18.351', date: '2026-11-18', title: 'Audit Report: counts by unit, setpoints and schedules as opportunities, reset limits, expert system descriptions',
    items: [ { type: 'improved', text: 'Audit Report: each unit is counted once. The cover says how many opportunities were found on how many equipment units.' },
             { type: 'improved', text: 'Audit Report: zone setpoints that differ from the standard and schedules that run units around the clock are opportunities, one per library.' },
             { type: 'improved', text: 'Audit Report: the reset sentences print the reset limits from the WebCTRL screens, marked adjustable. A hot water reset held by a manual override is an opportunity.' },
             { type: 'improved', text: 'Audit Report: the System Descriptions start with the number of units of each type, say which sensors each system has and what a missing sensor means, and leave out low-value schedule lines.' },
             { type: 'fixed', text: 'Audit Report: the Sequence Readiness label is on one line. A plant named Hot Water reads the Hot Water System.' } ] },
  { v: 'v2026.11.18.350', date: '2026-11-18', title: 'Service Proposal: Estimated Cost, Full Scope with room CO2, clearer pages',
    items: [ { type: 'improved', text: 'Service Proposal: each price is an Estimated Cost. The text says each cost is an estimate for the work.' },
             { type: 'improved', text: 'Service Proposal and Cost Estimate tab: Full Scope includes the room CO2 sensors and the control sequences that use them. The proposal has no Optional row.' },
             { type: 'improved', text: 'Service Proposal: Step 1 says Control Service Company does the work. What you get is bold with more space above it. The What the names mean list is removed.' },
             { type: 'fixed', text: 'Service Proposal: the Cost Summary table no longer reaches the page footer. Recommended Work, Compliance Work and Full Scope Work are together, and the pages are filled by measured height (6 pages in place of 9 for the largest project).' } ] },
  { v: 'v2026.11.18.349', date: '2026-11-18', title: 'Audit Report: Opportunities Found and the 11/15 cover layout',
    items: [ { type: 'improved', text: 'Audit Report: page 1 has the layout of the 11/15 report (score rings, summary paragraph, four counts) without ASHRAE 36 wording.' },
             { type: 'improved', text: 'Audit Report: the report says opportunity in place of finding. A building without a power meter is an opportunity when it has a plant, 3 or more air handling units or 10 or more terminal units.' },
             { type: 'improved', text: 'Audit Report: the building page label is Building power meter.' } ] },
  { v: 'v2026.11.18.348', date: '2026-11-18', title: 'Audit Report: score rings back, clearer Executive Summary',
    items: [ { type: 'fixed', text: 'Audit Report: the cover and each building page show the score rings again: Overall Score, Sensor Coverage and Sequence Readiness.' },
             { type: 'improved', text: 'Audit Report: the Executive Summary states the findings in one direction, names every missing device with its equipment and library, explains what each missing air handling unit sequence means, and has plain section headings.' },
             { type: 'improved', text: 'Audit Report: terminal units are called terminal units. Building facts show the label above the value. Numbered findings are not bold.' } ] },
  { v: 'v2026.11.18.347', date: '2026-11-18', title: 'Audit Report: research-style Executive Summary and clearer findings',
    items: [ { type: 'improved', text: 'Audit Report: the Executive Summary explains the audit in connected paragraphs: scope and method, overall result, the principal findings and what they mean, the context and how the report is organized.' },
             { type: 'improved', text: 'Audit Report: the cover shows the counts first and larger rings. Each ring says what it counts (for example 6 of 9 plants with no findings). A row with no findings says that the units have every sensor, point and control sequence the audit checks. The building facts have no boxes.' },
             { type: 'improved', text: 'Audit Report: each figure caption names its building, and the text says what each figure shows. A lockout or freeze protection temperature from the control program is marked adjustable.' },
             { type: 'fixed', text: 'Audit Report: findings are numbered 1, 2, 3 under their Findings heading, without a Missing line that repeated the finding. CO2 findings no longer say units need a CO2 sensor. The text states what the building automation system shows, not the whole building.' } ] },
  { v: 'v2026.11.18.346', date: '2026-11-18', title: 'Audit Report: full-page Executive Summary, rings and building pages in color',
    items: [ { type: 'improved', text: 'Audit Report: the Executive Summary is full text paragraphs over more than one page. The cover and each building page show rings of the equipment units with no findings (all equipment, plants, air handling units, zone terminals). Each building page has a color title band, the photo beside the building facts, and a color equipment table.' },
             { type: 'removed', text: 'Audit Report: the building table on the cover and the Findings by Type table in the Executive Summary.' } ] },
  { v: 'v2026.11.17.345', date: '2026-11-17', title: 'Audit Report: no half-empty chapter ends',
    items: [ { type: 'fixed', text: 'Audit Report: a building chapter starts under the findings of the building before it when that page has room, so a chapter end no longer leaves a mostly empty page.' } ] },
  { v: 'v2026.11.17.344', date: '2026-11-17', title: 'Bill reading: RKVA from scanned bills',
    items: [ { type: 'fixed', text: 'Bill reading: a scanned bill with unreadable dates and a mark beside the meter table still reads its meter row, so RKVA Used is filled. A one-digit RKVA misread is corrected from the RkVA charge quantity.' } ] },
  { v: 'v2026.11.17.343', date: '2026-11-17', title: 'Audit Report: facts only in findings; bill RKVA',
    items: [ { type: 'fixed', text: 'Audit Report: the findings no longer print a Solution line. Each finding states what was found and where.' },
      { type: 'fixed', text: 'Bill reading: the RKVA Used value comes only from the meter table. The billed RkVA charge quantity is no longer stored as RKVA used.' } ] },
  { v: 'v2026.11.17.342', date: '2026-11-17', title: 'Audit Report: full ASHRAE 36 building pages',
    items: [ { type: 'fixed', text: 'Audit Report: the ASHRAE 36 Sequences by Building pages show every building and fill each page; a building table continues on the next page with its header.' } ] },
  { v: 'v2026.11.17.341', date: '2026-11-17', title: 'Audit Report: no half-empty building pages',
    items: [ { type: 'fixed', text: 'Audit Report: the System Descriptions start on the opening page of each building, under the System Overview. A figure follows its text, on the next page when it does not fit.' } ] },
  { v: 'v2026.11.17.340', date: '2026-11-17', title: 'Audit Report: full-page Executive Summary',
    items: [ { type: 'improved', text: 'Audit Report: the Executive Summary adds a Findings by Type table (each finding type with its buildings and units). It fills the page; the remaining rows continue on the next page.' },
      { type: 'fixed', text: 'Audit Report: the lockout and freeze protection values now print (above 75°F).' } ] },
  { v: 'v2026.11.17.339', date: '2026-11-17', title: 'Audit Report: lockout values and clearer descriptions',
    items: [ { type: 'improved', text: 'Audit Report: lockout and freeze protection sentences print the WebCTRL setpoint (for example, above 75°F).' },
      { type: 'improved', text: 'Audit Report: sentences that apply to the same share of units are joined into one sentence; disabled sequences read as program facts; the fan start/stop alarm clause is removed.' },
      { type: 'fixed', text: 'Audit Report: a terminal is described as dual-duct only when its own points show both decks (the same rule as the Equipment Matrix).' } ] },
  { v: 'v2026.11.17.338', date: '2026-11-17', title: 'Audit Report: Appendix A wording',
    items: [ { type: 'fixed', text: 'Audit Report: the Appendix A summary counts the buildings that have zones that differ from the standard, and the reference row is labeled Industry default.' } ] },
  { v: 'v2026.11.17.337', date: '2026-11-17', title: 'Audit Report: setpoint review states facts only',
    items: [ { type: 'fixed', text: 'Audit Report: the setpoint review in Appendix A compares the zone setpoints with the Control Service Company standard and gives the number of zones that differ; it no longer recommends changes or refers to the Service Proposal.' },
      { type: 'improved', text: 'Audit Report: System Descriptions no longer define enthalpy or say that the terminal fan is enabled; findings no longer print "(N needed)".' } ] },
  { v: 'v2026.11.17.336', date: '2026-11-17', title: 'Utility bills: one Save saves one bill',
    items: [ { type: 'fixed', text: 'Utility bills: saving one extracted bill again replaces its record; it never adds another copy. The Save button is disabled while a save runs.' },
      { type: 'fixed', text: 'Utility bills: a bill with no account match now lands on the only meter of its type in the project, or a new meter is created, instead of failing.' } ] },
  { v: 'v2026.11.17.335', date: '2026-11-17', title: 'Audit Report: System Descriptions without obvious sentences',
    items: [ { type: 'improved', text: 'Audit Report: System Descriptions no longer state what every system does (fans start, zones have heating and cooling setpoints, what a variable frequency drive or an economizer is).' },
      { type: 'fixed', text: 'Audit Report: a pump Amperage point counts as a variable frequency drive, so the report no longer says such pumps have no drive.' } ] },
  { v: 'v2026.11.17.334', date: '2026-11-17', title: 'Audit Report: sequences described, no pump speed guess',
    items: [ { type: 'fixed', text: 'Audit Report: lockouts and freeze protection are described as sequences (for example, a high outdoor air temperature lockout that keeps the plant from being enabled above the lockout setpoint), not as a plant state.' },
      { type: 'fixed', text: 'Audit Report: the report no longer says pumps run at a fixed speed when the points show no speed point. A pump amps point now counts as a drive.' },
      { type: 'fixed', text: 'Audit Report: the cover table of buildings fits on page 1.' } ] },
  { v: 'v2026.11.17.333', date: '2026-11-17', title: 'Audit Report: cover table of buildings, building pages fixed',
    items: [ { type: 'improved', text: 'Audit Report: the cover states the units audited and the findings in plain words and has a table of every building with its units and findings.' },
      { type: 'fixed', text: 'Audit Report: the Building Infrastructure lines stay on the building page (no page with only those lines), and they state facts only.' },
      { type: 'fixed', text: 'Audit Report: two findings of the same units no longer have the same headline.' } ] },
  { v: 'v2026.11.17.332', date: '2026-11-17', title: 'Audit Report: full audit pages, building photos, plain findings, faster',
    items: [ { type: 'improved', text: 'Audit Report: the cover, summary and building pages describe the full building automation system audit; the ASHRAE 36 scores and tables are in the ASHRAE 36 section only. The cover has no date line.' },
      { type: 'improved', text: 'Audit Report: each building page shows the library front photo, and each finding has a one-sentence headline.' },
      { type: 'improved', text: 'Audit Report: System Descriptions state perimeter baseboard heat, and a group figure shows a typical unit.' },
      { type: 'improved', text: 'Audit Report: the report generates faster; pictures download in parallel and resized pictures are kept.' } ] },
  { v: 'v2026.11.17.331', date: '2026-11-17', title: 'Audit Report System Descriptions describe the control sequences',
    items: [ { type: 'improved', text: 'Detailed Audit Report: the System Descriptions describe each system and its control sequences from the control programs in plain paragraphs, with no fixed setpoint values or schedule times.' } ] },
  { v: 'v2026.11.17.330', date: '2026-11-17', title: 'Audit Report pictures come from the site store',
    items: [ { type: 'improved', text: 'Audit Report: the pictures are kept in the site file store. The report uses them in any browser with no folder pick, and pictures added to the project folder upload automatically.' } ] },
  { v: 'v2026.11.17.329', date: '2026-11-17', title: 'Audit Report picture line says what to do',
    items: [ { type: 'fix', text: 'Audit Report dialog: when library front photos are missing from the saved pictures, the picture line says to click Change folder and select the picture folder.' } ] },
  { v: 'v2026.11.17.328', date: '2026-11-17', title: 'Audit Report: unit graphics and library photo warning',
    items: [ { type: 'fix', text: 'Detailed Audit Report: each unit shows its own graphic. A VAV table, zone list or floor plan graphic no longer shows as the unit graphic.' },
      { type: 'fix', text: 'Detailed Audit Report: when a library has no front photo, a message names it. The picture line shows how many library front photos the report has.' } ] },
  { v: 'v2026.11.17.327', date: '2026-11-17', title: 'Audit Report: a full building automation system audit',
    items: [ { type: 'fix', text: 'Audit Report: the cover and Executive Summary describe an audit of the whole building automation system. ASHRAE 36 is one reference.' },
      { type: 'fix', text: 'Detailed Audit Report: the Recommendations paragraph, which repeated the page before it, is removed.' },
      { type: 'fix', text: 'Audit Report per-building tables: the Units numbers are centered.' } ] },
  { v: 'v2026.11.17.326', date: '2026-11-17', title: 'PDF/OCR one-bill Save, report dialog memory, cover date',
    items: [ { type: 'fix', text: 'PDF/OCR: Save works again for a file with one billing period. If a save fails, a message now shows.' },
      { type: 'fix', text: 'PDF/OCR: the running total has no line under it. A green check shows when the charges match the bill total.' },
      { type: 'fix', text: 'Audit Report and Service Proposal dialogs keep each choice as soon as you make it, also when you close without Generate.' },
      { type: 'fix', text: 'Audit Report cover: "Report date" replaces "Data reviewed", which showed the report date, not the data date.' } ] },
  { v: 'v2026.11.16.325', date: '2026-11-16', title: 'Report building targets from one rule',
    items: [ { type: 'fix', text: 'The Financial page of the savings report takes each building target from the same rule as the rest of the report. The printed figures do not change.' } ] },
  { v: 'v2026.11.16.324', date: '2026-11-16', title: 'Building status per building, Set Points schedules, Site EUI estimate',
    items: [
      { type: 'improved', text: 'Dashboard Status compares each building with its own share of the projected savings target (the same split the quarterly report prints). Hover a status for the building target.' },
      { type: 'new', text: 'Set Points: a zone with no schedule shows the schedule of its WebCTRL scheduling group, in grey. It is not saved until you type one. Schedules that never run are left out.' },
      { type: 'fix', text: 'The Site EUI estimate in the project header divides only by the area of the buildings that have bills.' },
    ] },
  { v: 'v2026.11.16.323', date: '2026-11-16', title: 'Mark a quarter as presented from the PDF the client got',
    items: [ { type: 'new', text: 'Dashboard > Documents > Presented Reports: pick the quarter and the PDF you gave the client. The site reads the figures from that PDF, shows where each one came from, and locks them after you confirm. No report is generated.' } ] },
  { v: 'v2026.11.16.322', date: '2026-11-16', title: 'Small fixes',
    items: [ { type: 'fix', text: 'The calendar intro says what to check again. Hover text spells out Site Energy Use Intensity.' } ] },
  { v: 'v2026.11.16.321', date: '2026-11-16', title: 'Clearer buttons and tooltips',
    items: [ { type: 'fix', text: 'Meeting and report rows have Word, PDF, To Minutes and Delete buttons with names. Estimated bills, meter changes, Set Points buttons, the CSC share field and the CBECS legend explain themselves. HVAC Load Estimate counts 7 buildings, the same as the Dashboard.' } ] },
  { v: 'v2026.11.16.320', date: '2026-11-16', title: 'Savings card: back to the 11/9 layout',
    items: [ { type: 'fix', text: 'The savings card uses the 11/9 layout again: the quarter and total savings in the middle, Baseline and Current on the right. Only the wording is new.' } ] },
  { v: 'v2026.11.16.319', date: '2026-11-16', title: 'Savings card: all facts back, in labeled rows',
    items: [ { type: 'fix', text: 'The savings card shows every fact again (bills in, not in yet, missing bills, baseline months, the $0 rule, the period of the Baseline and Current figures), each as a labeled row. Quarter tiles show cents again.' } ] },
  { v: 'v2026.11.16.318', date: '2026-11-16', title: 'Fixes from a full review of every page',
    items: [ { type: 'fix', text: 'Energy Savings: the totals row is no longer hidden behind the scroll bar.' },
      { type: 'fix', text: 'Equipment Matrix: the Sequence view works with All Buildings; point counts say what they count; Clear All Data is set apart.' },
      { type: 'fix', text: 'HVAC Load Estimate: the page says what it is for; a building list replaces the long row of buttons; the two kWh figures are labeled billed and normalized.' },
      { type: 'fix', text: 'Dashboard and header: building counts agree everywhere; the header baseline names its months; contract dates read clearly; the building table has a totals row; every status has a tooltip.' },
      { type: 'fix', text: 'Home, Projects, Cost Estimate, Budget, EMS Leads and Settings: wrong labels and counts fixed.' } ] },
  { v: 'v2026.11.16.317', date: '2026-11-16', title: 'Cleaner savings card',
    items: [ { type: 'fix', text: 'The Dashboard savings card is two matching tiles: this quarter so far and since contract start. Each shows one number and one short line; details are in the hover. Quarter tiles show whole dollars.' } ] },
  { v: 'v2026.11.16.316', date: '2026-11-16', title: 'Calendar: one clear to-do list',
    items: [ { type: 'fix', text: 'The Calendar shows one list, "To do in WebCTRL", for the day, week or month you view. Each row says the event, what to change in WebCTRL and why. Covered events and later events are collapsed below it.' },
      { type: 'fix', text: 'The event badge, its hover and the to-do list now use one coverage check, so they always agree. The hover names the rooms, the group and the minutes not covered.' },
      { type: 'fix', text: 'The feed line shows when the feed was last checked, even when nothing changed.' } ] },
  { v: 'v2026.11.16.314', date: '2026-11-16', title: 'The report dialog remembers your choices',
    items: [ { type: 'fix', text: 'Generate Audit Report and Generate Service Proposal now open with the style, buildings and sections you used last time for that project. "Reset to defaults" clears them.' } ] },
  { v: 'v2026.11.16.313', date: '2026-11-16', title: 'One score everywhere; clearer savings card',
    items: [
      { type: 'fix', text: 'The Equipment Matrix Sensor Coverage, Sequence Readiness and new Overall Score now come from the same calculation as the Audit Report (JOCO Libraries: 88% / 72% / 84%). Lighting, plumbing and monitoring rows show a dash instead of 0%.' },
      { type: 'fix', text: 'A quarter below the baseline now shows only $0. Savings cannot be negative, so there is no second figure.' },
      { type: 'fix', text: 'The Dashboard savings card shows the current quarter to date and names the months that have bills. Baseline and Current are for those same months. "Normalized" is replaced by the real basis, and the total names its period.' },
    ] },
  { v: 'v2026.11.16.312', date: '2026-11-16', title: 'The site keeps a log of what happens',
    items: [ { type: 'new', text: 'The site now records version changes (and whether they happened by themselves or by a click), page errors, sync problems, calendar syncs and report downloads, so problems can be found without asking you.' } ] },
  { v: 'v2026.11.16.311', date: '2026-11-16', title: 'A quarter below the baseline shows one value',
    items: [ { type: 'fix', text: 'A quarter whose savings fell below zero now shows "$0 (actual −$7,783)" instead of "−$7,783 → $0": the counted value first, the actual in brackets.' } ] },
  { v: 'v2026.11.16.310', date: '2026-11-16', title: 'Safer update messages',
    items: [ { type: 'fix', text: 'An update message must carry a real version number, and one tab checks at most once every 10 seconds, so false messages cannot load the site.' } ] },
  { v: 'v2026.11.16.309', date: '2026-11-16', title: 'New versions arrive by themselves',
    items: [
      { type: 'fix', text: 'An open tab now hears about a new version the moment it is released (one live connection), and changes to it when nobody has used the page for 30 seconds. The every-minute check is gone.' },
    ] },
  { v: 'v2026.11.16.308', date: '2026-11-16', title: 'The site updates itself',
    items: [
      { type: 'fix', text: 'An open tab now checks for a new version every minute and changes to it by itself when nobody has used the page for 30 seconds, also while the tab stays on screen. Before, it checked only when you clicked into or out of the window or changed page.' },
      { type: 'fix', text: 'Typing in the "Where is it?" box no longer holds back an update (it is a search box, not an edit).' },
    ] },
  { v: 'v2026.11.16.307', date: '2026-11-16', title: 'Audit Report title for clients',
    items: [
      { type: 'change', text: 'The report cover and the file name say "Audit Report" for both the Simple and the Detailed style. The style shows only in the report window of the site.' },
    ] },
  { v: 'v2026.11.16.306', date: '2026-11-16', title: 'Report names match the buttons',
    items: [
      { type: 'change', text: 'The report names now match the buttons on the Equipment Matrix: "Audit Report" (Simple style), "Detailed Audit Report" (Detailed style) and "Service Proposal", on the cover, the page titles, the Generate window and the file name.' },
    ] },
  { v: 'v2026.11.16.305', date: '2026-11-16', title: 'Detailed Audit Report title',
    items: [
      { type: 'fix', text: 'Detailed Audit Report: the cover, the report window and the file name say "Detailed Audit Report".' },
    ] },
  { v: 'v2026.11.16.304', date: '2026-11-16', title: 'Audit Report: Detailed title',
    items: [
      { type: 'fix', text: 'Detailed Audit Report: the cover, the report window and the file name now say "Detailed ASHRAE 36 Audit Report". The Simple style keeps "ASHRAE 36 Audit Report".' },
    ] },
  { v: 'v2026.11.16.303', date: '2026-11-16', title: 'Audit Report: less browser memory',
    items: [
      { type: 'fix', text: 'Detailed Audit Report: the report reads only the pictures it shows and frees each picture as soon as it is scaled, and closing the report frees its pictures. The report itself does not change.' },
    ] },
  { v: 'v2026.11.16.302', date: '2026-11-16', title: 'Audit Report: terminal counts',
    items: [
      { type: 'fix', text: 'Detailed Audit Report: findings for zone terminals count terminals ("all 10 terminals"), not units, so every terminal finding uses the same word.' },
    ] },
  { v: 'v2026.11.16.301', date: '2026-11-16', title: 'Audit Report: second review corrections',
    items: [
      { type: 'fix', text: 'Detailed Audit Report: a finding marks a point that needs only programming (no device to install), so the findings agree with the devices listed for each library.' },
      { type: 'fix', text: 'Detailed Audit Report: the Executive Summary names the ASHRAE 36 sequences each group of equipment lacks and makes no claim about how the equipment runs today; the setpoint finding points to the recommended setpoints in Appendix A.' },
      { type: 'fix', text: 'Detailed Audit Report: carbon dioxide sensor counts state their base (terminals that need a sensor), a sentence true for some terminals says how many, plants are called plants, and equipment tags and times do not break across lines.' },
    ] },
  { v: 'v2026.11.16.300', date: '2026-11-16', title: 'Audit Report: review corrections',
    items: [
      { type: 'fix', text: 'Detailed Audit Report: each library counts the zones without a carbon dioxide sensor the same way as the Executive Summary, so the library numbers add up to the summary.' },
      { type: 'fix', text: 'Detailed Audit Report: a setpoint value is stated only for a unit that has that setpoint, and a group of fans that share one variable frequency drive says so.' },
      { type: 'fix', text: 'Detailed Audit Report: an offline unit is no longer listed as a finding, picture captions name only the graphic, and the report uses one name for each item (variable frequency drive, sensors and devices, Overall Score).' },
      { type: 'fix', text: 'Audit Report: the (1 of 2) labels are small, the zone setpoint deadband matches the printed averages, a heating-only unit reads No cooling, and words in the PDF copy and search with their spaces.' },
    ] },
  { v: 'v2026.11.16.299', date: '2026-11-16', title: 'Audit Report: real Executive Summary, system configuration in System Descriptions, Word file matches the PDF',
    items: [
      { type: 'improvement', text: 'Detailed Audit Report: the Executive Summary is now a summary: what was audited, the overall result, the libraries that need the most work, the key findings and the recommended work.' },
      { type: 'improvement', text: 'Detailed Audit Report: each System Description first states how the system is built (number of boilers, chillers and pumps, primary or secondary pumps, variable-speed pumps, air-cooled chiller, dual-duct air handler, compressors, gas heat, pump rotation), then the sequence of operation.' },
      { type: 'fix', text: 'Audit Report window: the Point Inventory Completeness box no longer shows greyed out for the Detailed style. The Detailed report has no point list, so the box is hidden; it shows again for the Simple style.' },
      { type: 'fix', text: 'Audit Report Word file: list items have the same text size as the PDF.' },
      { type: 'fix', text: 'ASHRAE 36 Audit Report Word file: table cells have the same inner spacing as the PDF, the columns have the PDF widths, and a status cell with two lines keeps its orange first line.' },
    ] },
  { v: 'v2026.11.15.298', date: '2026-11-15', title: 'ASHRAE 36 Audit Report: sequence-of-operation descriptions, tighter pages; faster PDF download',
    items: [
      { type: 'fix', text: 'Detailed Audit Report: each System Description now states the current sequence of operation (how the equipment starts, what it holds, unoccupied operation), with no readings or audit-time notes. Each description is one paragraph and stays on the page with its graphic.' },
      { type: 'fix', text: 'Detailed Audit Report: the Glossary and the point lists (Point Inventory, Points by Equipment Type) are removed; the setpoint review is now Appendix A. The "(2 of 7)" part labels are smaller.' },
      { type: 'fix', text: 'Detailed Audit Report: fewer half-empty pages. A chapter no longer ends on a page that holds one finding alone, and the Executive Summary fits on its page. In the Word file the graphics are centered as in the PDF.' },
      { type: 'feature', text: 'Download PDF is faster: a large report now builds in about 40% less time. The pages look the same.' },
      { type: 'fix', text: 'Calendar: when an event is already covered by a WebCTRL schedule found by its name, the note now names the WebCTRL group of that schedule.' },
    ] },
  { v: 'v2026.11.15.297', date: '2026-11-15', title: 'Calendar: events not covered by a BAS schedule at the top; Word per-building pages match the PDF',
    items: [
      { type: 'fix', text: 'Calendar tab: a list "Not covered by a BAS schedule" now sits at the top, with every open event from today on (all dates, in any view) and the change to make in WebCTRL. Events that are already in a WebCTRL schedule of another group are listed apart and are not counted.' },
      { type: 'fix', text: 'Audit Report Word file: the per-building page keeps the PDF layout (the three rings on the left, the text block on the right), and the equipment counts no longer run together.' },
    ] },
  { v: 'v2026.11.15.296', date: '2026-11-15', title: 'ASHRAE 36 audit and cost estimate: heating, pumps and offline units counted correctly',
    items: [
      { type: 'fix', text: 'A zone terminal with no heating device is now cooling-only: no reheat valve, discharge air sensor or reheat sequence is priced or called missing. A terminal that hot deck air heats needs no reheat valve.' },
      { type: 'fix', text: 'A hot water plant with constant-speed pumps now gets a priced pump variable speed drive (covering estimate), one per pump, so the pump differential pressure reset can run. A plant that already shows a pump drive is not charged.' },
      { type: 'fix', text: 'An offline unit now gets one line, "Check an offline unit (power and network)", in place of one sensor check line for each of its points.' },
      { type: 'fix', text: 'Plant points named "Chilled Water Loop Return Temperature" and "Chilled Water Loop Supply Temperature", and a hot water plant "Heating Set Point", are now found, so they are no longer called missing or priced.' },
      { type: 'fix', text: 'Service Proposal: the Order of Work names every group of each step (new, finish or continue), the Full Scope line says it adds devices that are not in the Audit Report findings, fan coil carbon dioxide sensors have their own line, and the report date is the local date.' },
      { type: 'fix', text: 'Detailed audit: the timeline keeps every step, single-zone findings cite Section 5.18, the variable speed drive text matches the price, and a note explains why the portfolio scores weight each building by its equipment.' },
      { type: 'fix', text: 'Service Proposal: the setpoint and schedule changes of the Audit Report Appendix B now have a price (covering estimate, one line in each option, done in Step 1). The Appendix B text says the cost is in the Service Proposal. Step 1 reads the same in the step table and the Order of Work and names the Audit Report Appendix B.' }
    ] },
  { v: 'v2026.11.14.295', date: '2026-11-14', title: 'ASHRAE 36 cost estimate: no cost for what is already there, a price for every fix',
    items: [
      { type: 'fix', text: 'Full Scope no longer prices a hot water reheat valve on a terminal with electric reheat, an outdoor air flow station on a unit that already measures outdoor airflow, or a heater enable relay on a heater that already has a fan enable point.' },
      { type: 'fix', text: 'A single-zone air handler with a constant-speed fan now gets a priced supply fan variable speed drive (covering estimate), in every option that programs its speed control. A unit that already reads its fan speed is not charged.' },
      { type: 'fix', text: 'Room names written with "|" and no space are now read, so restrooms and mechanical rooms on fan coils get no optional carbon dioxide sensor.' },
      { type: 'fix', text: 'Detailed audit: single-zone air handler findings cite ASHRAE 36 Section 5.18. Plain words: "Terminal Airflow Sensor", "zones" with a Glossary entry, and heating coil text that fits every type of coil.' }
    ] },
  { v: 'v2026.11.14.294', date: '2026-11-14', title: 'Heating and chilled water plants counted and priced the same everywhere',
    items: [
      { type: 'fix', text: 'A hot water or chilled water plant that is filed under plumbing, other or controls is now a plant in the cost estimate, the proposal, the audit reports and the Equipment Matrix. Before, the Detailed audit counted its missing points and sequences, but the cost estimate left them out.' },
      { type: 'fix', text: 'Plant points that are present are no longer called missing: pump drive status, speed and enable named by pump number, the hot water system setpoint, and the chiller status point.' },
      { type: 'fix', text: 'Service Proposal with costs: the Implementation Plan and Long-Term Vision follow the list of names when they fit, so page 3 is not left half empty. Minimum Outdoor Air is the one name for that sequence.' }
    ] },
  { v: 'v2026.11.14.293', date: '2026-11-14', title: 'Service Proposal: plain words and one-time costs',
    items: [
      { type: 'fix', text: 'The Service Proposal has no monthly allowance. Every option is a one-time cost. Page 1 now says what we did, what we found and what it costs, with a table of the three options and the optional CO2 sensors.' },
      { type: 'fix', text: 'The implementation plan shows Step 1, Step 2 and so on, not calendar months. Each technical name is explained in plain words, every device line has a quantity, and the savings disclaimer is removed.' },
      { type: 'fix', text: 'Three devices that had no price now have a covering estimate: freeze status ($250), outdoor air flow station ($2,500) and heater enable relay ($75). A typed price still replaces it. No priced option can leave a row out of its total.' },
      { type: 'fix', text: 'Service Proposal numbers now tie. Page 1 counts equipment, devices and control sequences the same way as the Audit Report. The optional CO2 sensors show one count everywhere and are marked optional. The step table lists every priced Recommended sequence once, with quantities that match the detail pages, and no priced work is left under Later.' },
      { type: 'fix', text: 'Service Proposal wording: Outdoor Air, plain names for sensor checks and devices (no Other Hardware or Flow Meters), one name for each valve actuator, a one-sentence reason why Recommended costs less than Compliance, and a clear Optional row. The one-time cost sentence appears only on page 1 and on the Cost Estimate page. Detail blocks, the Implementation Plan and the Long-Term Vision are packed onto fewer pages.' }
    ] },
  { v: 'v2026.11.14.292', date: '2026-11-14', title: 'ASHRAE 36 Detailed audit: round 3 fixes',
    items: [
      { type: 'feature', text: 'The Detailed audit report opens with a plain Summary: what we did, what we found and what it takes. The cover says in one sentence what each percentage means.' },
      { type: 'fix', text: 'Equipment that is present is no longer called missing. A terminal with an airflow control loop has no separate damper point to add. A dual-duct box needs its cold and hot deck dampers, not one damper. Hot water pumps and fans named by their drive status or speed are found. A rooftop unit that feeds terminal boxes is a multi-zone unit. A reheat valve, cooling valve or freeze stat is not asked of a unit that has electric heat, no hot water plant, no chilled water plant or no water coil. Sequence counts and device counts go down for these units.' },
      { type: 'fix', text: 'The report states when the point data and the graphics were saved. A reading that cannot be true (static pressure of zero with the fan running, one CFM of outdoor air with the damper open, CO2 of exactly 400 ppm) is left out. A hot water plant in outdoor air lockout is described as off. Numbers use whole CFM and ppm, a thousands separator and "in. w.c.". Abbreviations are spelled out.' },
      { type: 'fix', text: 'ASHRAE 36 section numbers were checked against the standard and corrected in the sequences, the point list and the cost estimate notes. A section the standard does not give prints no number. Appendix B no longer says weekends are unoccupied, lists heaters with heating setpoints only, and recommends a schedule that follows the open hours of each building.' }
    ] },
  { v: 'v2026.11.14.291', date: '2026-11-14', title: 'ASHRAE 36 Detailed audit: round 1 fixes',
    items: [
      { type: 'fix', text: 'The Detailed audit report says "ASHRAE 36" everywhere, uses one word for outdoor air and setpoint, adds the date of the data on the cover, adds a Glossary page, and explains why the devices to install are fewer than the missing points.' },
      { type: 'fix', text: 'A unit with refrigerant (DX) cooling or gas or electric stage heating is no longer told it lacks a chilled water or hot water valve. An exhaust damper no longer counts as the return air damper. Findings for air handlers of two types in one library now name the right units.' },
      { type: 'fix', text: 'A zone terminal that returns no readings is one "offline" finding, not two sensor findings, and Appendix B says how many zones its averages cover. A 24-hour schedule no longer changes the building average schedule.' }
    ] },
  { v: 'v2026.11.14.290', date: '2026-11-14', title: 'Cost Estimate: demand ventilation wording for CO2 sensor work',
    items: [
      { type: 'fix', text: 'In the phase timeline, a phase that installs CO2 sensors now says that it includes demand-controlled ventilation work. Before, the sensor rows did not start this wording.' }
    ] },
  { v: 'v2026.11.14.289', date: '2026-11-14', title: 'Full Scope: install labor on optional items',
    items: [
      { type: 'fix', text: 'In the Full Scope estimate, each optional (Beyond-Compliance) device now includes its install labor, the same as a required device. Before, an optional device showed the parts price only. Full Scope totals go up. Compliance and Recommended totals do not change.' }
    ] },
  { v: 'v2026.11.14.288', date: '2026-11-14', title: 'Zone CO2: the same rule for all zone boxes',
    items: [
      { type: 'change', text: 'Fan-powered boxes and dual-duct boxes now follow the same zone CO2 rule as VAV boxes. The ASHRAE 36 audit calls out each zone that has no CO2 sensor, and the estimate shows those sensors in the "Optional: Zone CO2 Sensors" section, not in the base total. The sensor price on these boxes now includes install labor, the same as on VAV boxes.' }
    ] },
  { v: 'v2026.11.13.287', date: '2026-11-13', title: 'Equipment Matrix: dual-duct boxes found by their airflow points',
    items: [
      { type: 'fix', text: 'A box that has a cold deck airflow point and a hot deck airflow point is now a Dual Duct Variable Air Volume box, also when its name says VAV. In one client building 19 boxes change type. A dual-duct box has no reheat valve, so the estimate no longer prices reheat valve work for these boxes, and their zone CO2 follows the dual-duct rule.' }
    ] },
  { v: 'v2026.11.13.286', date: '2026-11-13', title: 'Equipment Matrix: named point categories in place of "Other"',
    items: [
      { type: 'change', text: 'Equipment Matrix points panel: a point with no column now shows its category name (for example "Zone Temperature Alarms", "Primary Air Source", "Environmental Index") with a "not scored" mark, in place of "Other". Only points with no known meaning still show "Other". About 9 of 10 "Other" points now have a name.' },
      { type: 'fix', text: 'Some points no longer count as a sensor they are not: "Testing Airflow Percentage" and "Minimum CFM" are not the airflow sensor, "Override Time Remaining" is not the zone temperature, and "... BACnet PID / Setpoint" loop setpoints are not the zone cooling or heating setpoint.' },
      { type: 'fix', text: '"Air Source Duct Static" on a zone box is the air handler duct static copied to the box. It now has its own name and no longer shows as the box\'s duct static or as a weather station point.' },
      { type: 'change', text: 'More points get their column on fan coils, heaters, rooftop units and air handlers (setpoints, air source mode and status, zone temperature, economizer damper). No price changes.' }
    ] },
  { v: 'v2026.11.13.285', date: '2026-11-13', title: 'Calendar: daily update, Rm = Room, main building schedule',
    items: [
      { type: 'new', text: 'The District Calendar now updates by itself every day at 5:00 AM. The office PC reads the calendar feed and saves the changes, as Sync now does. You no longer need to press Sync now. If the daily update does not run for more than 26 hours, the Calendar tab shows a warning.' },
      { type: 'fix', text: 'Calendar BAS column: "Rm" and "Room" now mean the same room. For example, "LHS Rm 323" matches the saved "LHS Room 323" (Room A323).' },
      { type: 'change', text: 'An event that is not mapped to a room, but is inside the building\'s main schedule (for example the High School regular school day), now shows "Covered: main building schedule".' },
      { type: 'change', text: 'A place with several rooms, such as "LHS Commons, Conf Rm, Class Rm", is now split into its rooms. For a room that is not mapped and is outside the main schedule, the site suggests that you schedule the whole building or the areas of the mapped rooms, in place of "Not mapped".' }
    ] },
  { v: 'v2026.11.13.284', date: '2026-11-13', title: 'Equipment Matrix: clear N/A, blank and -- cells',
    items: [
      { type: 'change', text: 'Equipment Matrix Audit View: the legend now says what each cell means. Red = required and not found. N/A = not needed for this unit. -- = optional and not present. Hover an N/A cell to see why, for example "Not needed: Corridor (space type)".' },
      { type: 'fix', text: 'A point that exists in the BAS data now always shows its value, also in spaces that do not need it (for example an occupancy sensor or a CO2 sensor in a corridor). A sequence the space does not need is still not priced.' },
      { type: 'fix', text: 'Air handlers: the empty "Return Air CO2" column is removed. The return air CO2 value shows in the "CO2 Sensor" column.' },
      { type: 'fix', text: 'Rooms named "Electrical ..." or "Mechanical/Electrical" now count as electrical rooms, which need no zone CO2 sensor. Sorting a point column now uses the same rules as the cells.' }
    ] },
  { v: 'v2026.11.13.283', date: '2026-11-13', title: 'Service Proposal cost pages no longer cut off text',
    items: [
      { type: 'fix', text: 'ASHRAE 36 Service Proposal (PDF, preview and Word): long "Install & Programming Detail" lists no longer run past the bottom of the Cost Estimate page. When the list does not fit, it moves to the following pages. Short blocks (the optional zone CO2 table and the disclaimer) now share a page when they fit. No number or price changed.' }
    ] },
  { v: 'v2026.11.13.282', date: '2026-11-13', title: 'Zone CO2 sensors are optional scope; BAS point matching fixes',
    items: [
      { type: 'change', text: 'Cost Estimate and proposal: zone CO2 sensors and their zone programming are now an optional section, "Optional: Zone CO2 Sensors", with their own count and cost. They are not in the Compliance, Recommended or Full Scope totals. Air handler CO2 stays in the totals. The ASHRAE 36 Audit Report still lists the zones with no CO2 sensor.' },
      { type: 'fix', text: 'Alarm and limit points (for example "CO2 Max", "High Zone Temperature", "Low Supply Air Temperature", "High Supply Air Static Pressure") no longer count as the real sensor.' },
      { type: 'fix', text: '"Setpoint Adjust" no longer counts as the zone setpoint, "Heating Valve Flow Adjust" no longer counts as the valve, and "Fan Enable" no longer counts as fan status.' },
      { type: 'fix', text: 'Fan-powered boxes: the "Fan" point now counts as the terminal fan command, and "Zone Damper" counts as the damper command.' }
    ] },
  { v: 'v2026.11.12.281', date: '2026-11-12', title: 'Site updates with no reload and no blank screen',
    items: [
      { type: 'change', text: 'A new version now loads behind the page you see. When it is ready, it takes the place of the old page in one step. The page does not reload, and you see no blank or loading screen.' },
      { type: 'change', text: 'The update still happens when you change page or tab, or when you are in another window. If you type or click while it loads, it waits for the next page change.' },
      { type: 'change', text: 'The sidebar link is now "New version: update". It shows only while you have unsaved work or an open dialog.' }
    ] },
  { v: 'v2026.11.12.280', date: '2026-11-12', title: 'Site updates load when you change page',
    items: [
      { type: 'change', text: 'When a new version is live, it loads the next time you go to another page or tab, and you stay on the page you chose. You do not need to reload. A page change also checks for a new version (at most once a minute).' },
      { type: 'change', text: 'With unsaved work, an open dialog or a running extraction, the update waits. The "New version: reload" link shows only then.' }
    ] },
  { v: 'v2026.11.12.279', date: '2026-11-12', title: 'District Calendar: scheduling group members, groups inside groups, and the Area of each room',
    items: [
      { type: 'feature', text: 'Import scheduling groups also reads the group members file (building, group, member). Pick it together with the Schedule Instances report. The members of each group in the file replace the saved members of that group.' },
      { type: 'feature', text: 'Coverage follows WebCTRL membership: a group can hold other groups (HS Debate holds HS NewArea A, B, C and F), a member can be a whole Area, and a unit can be in several groups. Schedules on a location also count for everything below it.' },
      { type: 'change', text: 'When a group with no saved members has a schedule for the event time, the event shows "Probably covered by <group>" and asks to import the members. It is not a to-do.' },
      { type: 'feature', text: 'What needs to change: each line shows the Area from the WebCTRL path, and a room number in the event names its Area (for example "Room 114 = Area F (Room F114)").' },
      { type: 'fix', text: 'The manual events table now uses the same BAS check as the calendar feed table, with groups and location schedules.' }
    ] },
  { v: 'v2026.11.12.278', date: '2026-11-12', title: 'District Calendar: reads the WebCTRL Schedule Instances report; shows each event\'s WebCTRL schedule',
    items: [
      { type: 'feature', text: 'Import scheduling groups now reads the WebCTRL Schedule Instances report (Reports > Schedule Instances, CSV). One file gives every group schedule and every schedule on a location. Import it again after each schedule change in WebCTRL.' },
      { type: 'feature', text: 'Coverage reads dates, date ranges, yearly dates and "2nd Monday" schedules, not only weekly ones. Priority counts: Override beats Holiday beats Normal, so a Holiday unoccupied schedule removes coverage.' },
      { type: 'change', text: 'A weekly schedule with no day selected is not active and never covers an event. It stays saved and shows "No days selected (not active)". When it would cover a gap, the card says "Activate <schedule> in <group>".' },
      { type: 'feature', text: 'What needs to change: each line leads with the event, then "In WebCTRL: <schedule>, <days>, <hours>" and the time difference (for example "WebCTRL ends 7:30 PM, event ends 8:30 PM: 1 hour short"). Events with no WebCTRL schedule come first.' },
      { type: 'feature', text: 'Opportunity: when an event\'s own WebCTRL schedule runs 30 minutes or more longer than the event, the line stays Covered and says how many hours a separate schedule would save. It is optional and never a to-do.' },
      { type: 'change', text: 'Equipment Matrix and audit report: single-zone air units (rooftop units, single-zone air handlers) are scored with the ASHRAE Guideline 36 single-zone sequence set. A VRF outdoor unit is typed VRF.' },
      { type: 'fix', text: 'A room-level schedule edit in the audit log no longer marks a building-level gap as "Added in WebCTRL". The edit must be at the program\'s area or above and overlap the missing hours.' }
    ] },
  { v: 'v2026.11.12.277', date: '2026-11-12', title: 'Equipment types: lighting panels and exhaust fans; baseline import skips bad files',
    items: [
      { type: 'fix', text: 'Equipment Matrix: a lighting panel with only lighting points (load commands, panel alarm, photocell) is now Lighting, also when its name has "Rooftop" in it. Before, it was counted as a rooftop unit and the audit report asked for air handler sequences and parts for it.' },
      { type: 'fix', text: 'Equipment Matrix: an exhaust fan named like "EF-3 | VAV 1-10" stays an exhaust fan. Before, the name part "VAV" made it a VAV terminal.' },
      { type: 'fix', text: 'Import baseline (Set Points sheet): when one picked file is empty or is not the sheet, the site imports the good files and names each skipped file. Before, one bad file stopped the whole import.' }
    ] },
  { v: 'v2026.11.12.276', date: '2026-11-12', title: 'Audit log import: one bad file no longer stops the import',
    items: [
      { type: 'fix', text: 'Import audit log: when you pick several files and one is empty or is not an audit log, the site imports the good files and names each skipped file with the reason. Before, one bad file stopped the whole import.' },
      { type: 'fix', text: 'Import audit log: a file with a header but no dated rows is read, and the message names it. The last imported day does not move, because the file does not show its day.' }
    ] },
  { v: 'v2026.11.12.275', date: '2026-11-12', title: 'Detailed Audit Report: pick the picture folder once (Firefox too)',
    items: [
      { type: 'fix', text: 'Detailed report in Firefox: after you pick the picture folder once, the site keeps the pictures the report uses (graphics and library front photos) in this browser. Later reports use them with no folder pick. "Change folder" picks again.' },
      { type: 'fix', text: 'Detailed report: when the browser cannot read a library front photo, a message names the photo. Before, the photo was left out with no message.' }
    ] },
  { v: 'v2026.11.11.274', date: '2026-11-11', title: 'Detailed Audit Report: shorter, smaller titles, Findings Summary after the libraries',
    items: [
      { type: 'change', text: 'Detailed report: 123 pages are now 103. The sequence descriptions print once, in Control Sequences. Each finding is one paragraph. Appendix A shares one table between libraries with the same points.' },
      { type: 'change', text: 'Detailed report: section titles are 16 pt with a period after the number ("1. Executive Summary"). Order: Executive Summary, Building Readiness, one section per library, Findings Summary, Control Sequences, Appendix A, Appendix B.' },
      { type: 'change', text: 'Detailed report: when the Minimum Outside Air and Occupancy-Based Ventilation sequences are missing on the same units, they are one finding. Appendix B lists libraries with only single-zone units, with their current setpoints.' }
    ] },
  { v: 'v2026.11.11.273', date: '2026-11-11', title: 'Detailed Audit Report: numbered sections, clearer tables, library photos',
    items: [
      { type: 'change', text: 'ASHRAE 36 Audit Report, Detailed style: each section starts on a new page with a large numbered title. Order: Executive Summary, Building Readiness, Findings Summary, one section per library, Control Sequences, Appendix A, Appendix B.' },
      { type: 'change', text: 'Detailed report: each library section starts with a front photo of the building when the pictures folder has a file named "<Library name> - Front". The System Overview is one paragraph and the System Descriptions read like an engineer wrote them.' },
      { type: 'change', text: 'Detailed report: the Findings Summary has the columns No., Library, System, Issue and Effect. The issue names the missing points, the units it affects, what it prevents and the Guideline 36 section. Tables on more than one page show "(N of M)" in the title.' },
      { type: 'change', text: 'Detailed report: figures are cropped to the drawing and printed full width. Screenshots too small to read are left out. Points by Equipment Type is a short table per unit type. Appendix B labels each temperature, for example "70°F heating / 75°F cooling".' },
      { type: 'fix', text: 'Audit report: the carbon dioxide sentence counts rooftop units as air handlers and leaves out monitoring-only zone units (now 7 of 23 air handlers, 225 of 255 zones for the library project).' },
      { type: 'fix', text: 'Audit report: you pick the pictures folder once; the site remembers it. Download PDF now shows its message over the report and the buttons show that the PDF is being built.' },
      { type: 'fix', text: 'Calendar: work done in a weekly group schedule now counts as done, and a WebCTRL schedule edit made after the BAS copy is shown on the card.' }
    ] },
  { v: 'v2026.11.11.272', date: '2026-11-11', title: 'New ASHRAE 36 Detailed Audit Report layout',
    items: [
      { type: 'change', text: 'ASHRAE 36 Audit Report, Detailed style: a Findings Summary table is now before the library chapters. Each library chapter has System Overview, System Descriptions and Findings. Each finding has Observed (with the Guideline 36 section), Recommendation and, where approved text exists, Impact. A picture is shown only under the finding or description it belongs to. Appendix A is the Point Inventory; Appendix B is the Setpoint Programming Review. Per-Building Detail can now be ticked in Detailed (off by default).' },
      { type: 'fix', text: 'Equipment Matrix: a fault, alarm, status, amps, voltage or bypass point is no longer read as a command point. A VFD speed point with no feedback word is the speed command. A system hot water supply point is used before a boiler outlet. ASHRAE 36 readiness scores and the Cost Estimate can change on projects that had these points.' },
      { type: 'fix', text: 'Equipment Matrix: the VAV point rule no longer marks a unit that has a supply fan or VFD as a VAV terminal.' }
    ] },
  { v: 'v2026.11.11.271', date: '2026-11-11', title: 'BAS changes on the Calendar tab',
    items: [
      { type: 'feature', text: 'The Calendar tab now has a "BAS changes" list. It shows the schedule and set point changes from the WebCTRL audit log you imported. Each line has the date and time, the building, the room or unit, what changed, and who did it. The newest changes are first. It shows the last 30 days; you can choose a longer range.' }
    ] },
  { v: 'v2026.11.11.270', date: '2026-11-11', title: 'Updates load while you are away',
    items: [
      { type: 'change', text: 'A new site version now loads only while you are away from the tab: another tab or another program is in front. When you come back, the new version is there on the same page. You do not see the reload.' }
    ] },
  { v: 'v2026.11.11.269', date: '2026-11-11', title: 'Updates keep your page; more air source links',
    items: [
      { type: 'fix', text: 'When the site updates itself, you stay signed in and on the same page, project and tab. Before, the sign-in screen showed and you landed on the Projects list.' },
      { type: 'change', text: "The What's New window no longer opens after an automatic update. A short message names the new version. Select What's New in the sidebar to read the changes." },
      { type: 'fix', text: 'Where is it?: Library Office now links to the Media Center air handler. Library and Media Center name the same space.' },
      { type: 'fix', text: 'Where is it?: when one air handler has no other terminal units and the only terminal units left are in one Area, they link to that air handler (for example the High School Area G rooms and AHU-3 Lower Gym).' }
    ] },
  { v: 'v2026.11.11.268', date: '2026-11-11', title: 'Where is it? shows the air source of each unit',
    items: [
      { type: 'new', text: 'Equipment Matrix: the Where is it? list has a new Air source column. A terminal unit shows the air handler that feeds it. An air handler shows how many terminal units it feeds, or that it serves its space directly.' },
      { type: 'new', text: 'The link comes from the unit number in the program name, the Area or space in the air handler name, or the same room number. Hover a link to see which. When two air handler names list the same Area, both show.' }
    ] },
  { v: 'v2026.11.11.267', date: '2026-11-11', title: 'Where is it? finds media centers as libraries',
    items: [
      { type: 'fix', text: 'Equipment Matrix: in the Where is it? search, library also finds Media Center and Media. Media also finds Library.' }
    ] },
  { v: 'v2026.11.11.266', date: '2026-11-11', title: 'Find a room or unit in the BAS tree',
    items: [
      { type: 'new', text: 'Equipment Matrix: a new Where is it? search box is at the top of the tab. Type a room or equipment name (for example gym, library or 114). The list shows the building, the Area in the WebCTRL tree and the full tree path.' },
      { type: 'fix', text: 'Space Map: the Area column now shows only the Area. Before, it also showed the building name.' }
    ] },
  { v: 'v2026.11.11.265', date: '2026-11-11', title: 'Building Performance table: correct percent and period',
    items: [
      { type: 'fix', text: 'Dashboard: the % column now shows savings as a percent of the baseline cost for the same months. Baseline $ and Current $ now cover the savings months (see the Period column).' },
      { type: 'fix', text: 'Dashboard: Current Site EUI shows the last 12 months of bills for each building. Hover the value to see the months.' },
      { type: 'fix', text: 'Dashboard: the table no longer lists the Unmatched Bills bucket. A building with all meters out of scope shows Not in scope.' },
      { type: 'fix', text: 'Dashboard: the table fits on a 1366 px screen, and the column headers stay on one line.' }
    ] },
  { v: 'v2026.11.11.264', date: '2026-11-11', title: 'Weather loads for new building ZIP codes',
    items: [
      { type: 'fix', text: 'Utility data: when you save or import a building ZIP code, the site now gets the weather for that ZIP right away. Before, it waited for the next page load.' },
      { type: 'fix', text: 'Weather: if the weather source does not answer, the site tries again at the next page load. Before, one failed try stopped all tries for the rest of the day.' }
    ]
  },
  { v: 'v2026.11.11.263', date: '2026-11-11', title: 'Calendar: clearer list of BAS changes',
    items: [
      { type: 'change', text: 'Project page: the "District Calendar" tab is now called "Calendar", so the name fits every client. Your saved calendar data does not change.' },
      { type: 'fix', text: 'Calendar > What needs to change: "Where" names every unit of a BAS group, each line shows the group schedules that are in the BAS now, and the list shows how old the calendar copy is.' }
    ]
  },
  { v: 'v2026.11.09.262', date: '2026-11-09', title: 'Quarterly report: baseline cost at baseline use',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report: baseline cost is the baseline use and baseline kW at the rates of the same months of 2025, not the 2025 bill amounts. The savings do not change.' }
    ]
  },
  { v: 'v2026.11.09.261', date: '2026-11-09', title: 'Quarterly report: Q3 2026 kW savings on Actual kW',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report, Q3 2026 on: kW savings compare the baseline kW with the Actual kW of each bill. The baseline kW uses the cooling degree days of the same month of 2025. The kW rate adds the demand, TDC and facilities charges, each over its own kW. Q1 and Q2 do not change.' },
      { type: 'fix', text: 'Reports > Quarterly report, Financial Summary: a Savings to Date vs Projected table shows each quarter, then the total to date.' },
      { type: 'fix', text: 'Reports > Quarterly report: a gas month with zero use saves the baseline use at the average gas rate of the other bills of the same provider that month.' }
    ]
  },
  { v: 'v2026.11.09.260', date: '2026-11-09', title: 'Reports: table borders in the PDF',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report, Download PDF: tables with a merged cell (Summary by Building and the other merged tables) now print solid, straight, same-colour borders. The vertical line next to a merged cell no longer jumps from row to row, and the merged cell has one fill.' }
    ]
  },
  { v: 'v2026.11.09.259', date: '2026-11-09', title: 'Quarterly report: contract target row and Appendix A terms',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report, Contract to Date: a Year 1 contract target row (the sum of the four quarterly allocated targets), so the Year 2 target follows from a printed figure. Appendix A defines the allocated target again, adds the billed kW term to savings measured, and states the sign rule at the rates of the month reported. Wider Building column on Savings Performance. One heading colour on Environmental Impact.' }
    ]
  },
  { v: 'v2026.11.09.258', date: '2026-11-09', title: 'Quarterly report: one printed value for each figure',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report: a figure that shows on two pages now prints the same number on both (Financial Summary, Savings Performance, Building Summaries, Baseline Data, Meter Performance, Electricity and Natural Gas Use Detail, Appendix B). Cost goes from the portfolio to the buildings to the fuels. Baseline use goes from the building year to the quarter and its months. Every total keeps its value.' },
      { type: 'fix', text: 'Reports > Quarterly report: Site EUI of the quarter prints with 2 decimals, so the use change (%) follows from the printed values. The Savings Summary sentence lists the savings of each month. Appendix A defines savings vs target and the baseline cost. Wider Building columns on Savings Performance and the meter tables. Clearer column names on the Financial Summary and the propane table.' }
    ]
  },
  { v: 'v2026.11.09.257', date: '2026-11-09', title: 'Quarterly report: Appendix A fits one page in Word',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report, Appendix A: shorter wording of the allocated target, degree days and negative savings entries, so the page stays one page in the Word file.' }
    ]
  },
  { v: 'v2026.11.09.256', date: '2026-11-09', title: 'Quarterly report: totals add from the rows shown',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report: every total row of a use or cost column now equals the sum of the rows printed above it (Financial Summary, Savings Performance, Building Summaries, Meter Performance, Electricity and Natural Gas Use Detail, Appendix B). The totals keep their values; only a month or a building row can move by 1.' },
      { type: 'fix', text: 'Reports > Quarterly report, Appendix A: Site EUI states that the baseline uses the weather-model use and the actual uses the billed use; new entries for the contract share and the Baseline Data columns; one definition of the allocated target; degree days read as full sentences.' },
      { type: 'fix', text: 'Reports > Quarterly report, Energy Use Intensity page: the heading reads "Site EUI, annualized". Weather Data page: one form of the degree-day column names. Billed kW headers read "(sum of 3 months)".' },
      { type: 'fix', text: 'Reports > Quarterly report: the use change percent is red when use is above baseline and green when below, on every page. Financial Summary: $0 prints black and the District net row is a normal row. Savings Performance: the Actual rows are plain black and the table text size matches the other tables.' }
    ]
  },
  { v: 'v2026.11.09.255', date: '2026-11-09', title: 'Quarterly report: heading and column fixes',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report, Contract to Date and Totals page: the page heading no longer repeats as a table heading.' },
      { type: 'fix', text: 'Reports > Quarterly report, Financial Summary and Savings Performance pages: the column reads "Savings, % of baseline cost".' },
      { type: 'fix', text: 'Reports > Quarterly report, Electricity Use Detail page: the Building column is wider so school names stay on one line.' }
    ]
  },
  { v: 'v2026.11.09.254', date: '2026-11-09', title: 'Quarterly report: review fixes',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report, Observations and Savings Performance pages: the electricity savings of a building equal its kWh row plus its kW row. The Total saved percent in the Meter Performance tables uses the exact values on every page.' },
      { type: 'fix', text: 'Reports > Quarterly report, Environmental Impact page: every equivalent comes from the printed CO2. The source note is one sentence.' },
      { type: 'fix', text: 'Reports > Quarterly report, Appendix A and Year-to-Date pages: new Terms entries. The Contract to Date table prints later quarters below the total. Headers and column widths are cleaner.' }
    ]
  },
  { v: 'v2026.11.08.253', date: '2026-11-08', title: 'Quarterly report: use change fixes',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report, Building Summary, Meter Performance and Appendix B pages: every use change equals the actual use minus the baseline use printed beside it, in each month and in each Total row.' },
      { type: 'fix', text: 'Reports > Quarterly report, Year-to-Date page: the billed to date figure prints once, with the difference above it.' },
      { type: 'fix', text: 'Reports > Quarterly report, Savings Performance page: the Period names in the Summary by Building table stay on one line. The Degree Days table prints a long dash in empty cells.' }
    ]
  },
  { v: 'v2026.11.08.252', date: '2026-11-08', title: 'Quarterly report: Q3 2026 review fixes',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report, Cover and Year-to-Date pages: the three months add to the quarter total. Use changes print the same on every page.' },
      { type: 'fix', text: 'Reports > Quarterly report, Savings Performance page: the monthly cost chart scales to its largest value and the actual bars are navy.' },
      { type: 'fix', text: 'Reports > Quarterly report, Environmental Impact page: the equivalents use the current EPA Greenhouse Gas Equivalencies Calculator factors, and the source line names them.' },
      { type: 'fix', text: 'Reports > Quarterly report: cost columns name their rate year, propane columns read "Propane delivered (gal)", and the Appendix A terms define the units.' },
      { type: 'fix', text: 'Reports > Quarterly report, Use Detail pages: the Building column is wider. The Year-to-Date rows add line by line to the total.' }
    ]
  },
  { v: 'v2026.11.08.251', date: '2026-11-08', title: 'Quarterly report: small display fixes',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report, Energy Use Intensity page: the line "No approved changes in 2026." under the Year-to-Date table is gone (the Approved Changes page states it).' },
      { type: 'fix', text: 'Reports > Quarterly report, Contract Totals page: the heading prints once.' },
      { type: 'fix', text: 'Reports > Quarterly report, Electricity Use Detail page: the Word header "Baseline billed kW" no longer breaks inside "kW".' },
      { type: 'fix', text: 'Reports > Quarterly report, meter tables: Saved % shows a dash when the baseline is 0. Baseline Data pages show a dash, not "n/a", in empty price cells.' }
    ]
  },
  { v: 'v2026.11.08.250', date: '2026-11-08', title: 'Quarterly report: display fixes from the review',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report, Energy Use Intensity page: the Year-to-Date table lists the Q3 savings as measured, not billed, in red. Every total adds from the rows shown, and the difference from the presented Q1 and Q2 is computed from the unrounded values.' },
      { type: 'fix', text: 'Reports > Quarterly report: totals now add from the rounded rows shown (month totals, kW changes, gas chart months, meter tables). Savings totals keep their exact values.' },
      { type: 'fix', text: 'Reports > Quarterly report, Financial Summary and Savings Performance: the compensation table names what each value holds (billed and target), "Projected" is "Target", the tile reads "Electricity Use Change", and kW sums read "Billed kW (sum of months)".' },
      { type: 'fix', text: 'Reports > Quarterly report, Building Baseline Data pages: Electric Cost shows its parts (kW cost, facilities kW cost, kWh cost), the price columns name their cost and use, each page shows the year, and Appendix A defines Normalized use, Facilities kW and Load factor.' },
      { type: 'fix', text: 'Reports > Quarterly report, Environmental Impact page: one heading, equivalents that state their yearly EPA basis, forest wording corrected, and no tanker truck, railcar or power plant line when the value is below 1.' },
      { type: 'fix', text: 'Reports > Quarterly report: explanation text under the contract, energy use and weather tables moved to Appendix A, table headers use one case, the baseline is stated as the 2025 use in the same month, and meter tables use a larger font.' }
    ]
  },
  { v: 'v2026.11.08.249', date: '2026-11-08', title: 'Quarterly report: Baseline Data gas table',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report, Building Baseline Data pages: the gas columns are again in their own table (Natural Gas and Total Utility) in PDF and Word. The v2026.11.08.248 label change had put them back into the Electricity table.' },
      { type: 'fix', text: 'Project > Baseline Data and the report Baseline Data pages: a month whose normalized therms is 0 now shows 0, not a dash. The price columns still show a dash when there is no cost.' }
    ]
  },
  { v: 'v2026.11.08.248', date: '2026-11-08', title: 'Quarterly report: Baseline Data gas column label',
    items: [
      { type: 'fix', text: 'Project > Baseline Data and the report Baseline Data pages: the gas usage column is now named "Normalized therms", like "Normalized kWh". It holds weather-normalized therms. No figure changes.' }
    ]
  },
  { v: 'v2026.11.08.247', date: '2026-11-08', title: 'Quarterly report: gas cost, price columns, summary spacing',
    items: [
      { type: 'fix', text: 'Gas cost: a gas bill with zero therms now counts $0 of gas energy cost. The monthly base charge is no longer counted as gas energy. Savings do not change.' },
      { type: 'fix', text: 'Project > Baseline Data and the report Baseline Data pages: Average $/therm, Average $/kW and Average $/kWh now divide cost by the billed usage, not the weather-normalized usage.' },
      { type: 'fix', text: 'Reports > Quarterly report, Building Summaries: spacing inside each summary is tighter, so two summaries fit one page again in PDF and Word.' }
    ]
  },
  { v: 'v2026.11.08.246', date: '2026-11-08', title: 'Quarterly report: page layout',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report, Building Summaries: each building summary (Savings, Monthly Use and Site EUI tables) stays on one page. Whole summaries are packed one or two to a page.' },
      { type: 'fix', text: 'Reports > Quarterly report, Meter Performance: the section heading comes before the first meter table, and each building meter block stays whole.' },
      { type: 'fix', text: 'Reports > Quarterly report, Electricity Use Detail: the billed kW column headers keep the unit kW on its own line in Word and PDF.' },
      { type: 'fix', text: 'Reports > Quarterly report, Year-to-Date Monthly Trend: a new row, Q3 2026 savings not billed, makes the Savings column add up to Savings billed to date.' }
    ]
  },
  { v: 'v2026.11.08.245', date: '2026-11-08', title: 'Quarterly report: review fixes',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report, Financial Summary, Savings Performance and Observations: percent of baseline cost is the savings divided by the baseline cost shown. The actual-cost-plus-savings denominator is removed.' },
      { type: 'fix', text: 'Reports > Quarterly report, cover and Year to Date: each month prints the rounding of its own value; a pinned month override no longer changes the month rows of Year to Date. Dials say Energy Use Change and Site EUI Change.' },
      { type: 'fix', text: 'Reports > Quarterly report, Building Summaries: electricity is two rows, use (kWh) and demand (billed kW), each with its change and savings.' },
      { type: 'fix', text: 'Reports > Quarterly report, Meter Performance: one column set for every electricity meter, kW with one decimal, whole-word headers, and dollar totals that add up to their rows.' },
      { type: 'fix', text: 'Reports > Quarterly report, Building Baseline Data: costs are energy charges only, the same basis as the actual cost. Word now prints the kWh/ft² summary lines.' },
      { type: 'fix', text: 'Reports > Quarterly report: District wording for the district, one name for each utility, subscripts in pollutant names, one minus sign in PDF and Word, footer page number in the margin.' }
    ]
  },
  { v: 'v2026.11.08.244', date: '2026-11-08', title: 'Quarterly report: one rounding rule, one actual cost',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report, Building Summaries, Savings by building and utility, and the Use Detail pages: every dollar value is rounded from its own unrounded value. A building now prints the same electricity savings on every page. A row can differ from the sum of its parts by $1.' },
      { type: 'fix', text: 'Reports > Quarterly report, Financial Summary and Building Performance: actual cost is the total of the utility bills, the same value the Use Detail and meter tables print. It had left out customer charges, fees and tax on the first pages.' },
      { type: 'fix', text: 'Reports > Quarterly report, Use Detail meter tables (PDF and Word): a meter name stays on one line.' },
      { type: 'fix', text: 'Reports > Quarterly report, Building Baseline Data: kW cells use thousands separators.' },
      { type: 'fix', text: 'Reports > Quarterly report, Propane by Building and Building Baseline Data: a baseline month with gallons now has a baseline cost, gallons x the $/gal of the baseline-year deliveries (display only, savings unchanged).' }
    ]
  },
  { v: 'v2026.11.06.243', date: '2026-11-06', title: 'Quarterly report: tables share pages',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report: after Observations, tables follow each other on the same page and a new page starts only when the next table does not fit. Building Summaries, Meter Performance, Use Detail, Year-to-Date and the Appendices each start on a new page. A 6-building report is 31 pages, down from 41.' }
    ]
  },
  { v: 'v2026.11.06.242', date: '2026-11-06', title: 'Quarterly report: green and red savings, footer below the wave, Observations on one page, restored pages',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report > Building Status & Key Findings: a building that saved energy shows its savings percent in green, and a building that used more shows it in red. The status words (On Track, Below Target) keep their own colors. The Target vs Actual savings figure on the first page follows the same rule.' },
      { type: 'fix', text: 'Reports > Quarterly report: the report name and Page N of M print below the wave on every page.' },
      { type: 'fix', text: 'Reports > Quarterly report > Observations: all building paragraphs and the Weather paragraph print on one page when they fit. A new page starts only when the content does not fit.' },
      { type: 'fix', text: 'Reports > Quarterly report: every section checked in the sidebar prints its page again: Approved Changes, Per-Building Summaries, Use Detail pages, Site EUI Benchmark, Year-to-Date Trend, Contract Projection and Appendix C. The sign notes under the tables are removed.' }
    ]
  },
  { v: 'v2026.11.06.241', date: '2026-11-06', title: 'Quarterly report: nothing touches the page footer',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report > Appendix B: a table that does not fit above the page footer now moves to the next page whole, with its heading and formula line. This holds for every page of the report.' }
    ]
  },
  { v: 'v2026.11.06.240', date: '2026-11-06', title: 'Quarterly report: Word download matches the PDF',
    items: [
      { type: 'fix', text: 'Reports > Quarterly report: the Word download now matches the PDF, and its footer shows the report label with Page N of M.' },
      { type: 'fix', text: 'Reports > Quarterly report: table headers are centered, and units such as kWh, kW and kBtu/ft²/yr stay on one line in their real case.' }
    ]
  },
  { v: 'v2026.11.06.239', date: '2026-11-06', title: 'Q3 quarterly report review fixes',
    items: [
      { type: 'change', text: 'Reports > Quarterly report (Q3): the Q2 layout is back, with the hero page first. Letterhead and footer now show on the site and in the PDF.' },
      { type: 'fix', text: 'Reports > Quarterly report (Q3): the Word download keeps the red and green colors, and the PDF download is sharper.' },
      { type: 'feature', text: 'Reports > Quarterly report (Q3): the report shows the quarter EUI and meter labels, and the baseline data tables are easier to read.' },
      { type: 'fix', text: 'Reports > Quarterly report (Q3): plural words are right (1 building, 2 buildings), and the wording for buildings that used more than baseline is clearer.' }
    ]
  },
  { v: 'v2026.11.06.238', date: '2026-11-06', title: 'Equipment Matrix sync and storage fixes',
    items: [
      { type: 'fix', text: 'Equipment Matrix: Clear All Data, Delete All and Save Edits now sync to the other user.' },
      { type: 'fix', text: 'Equipment Matrix: the matrix keeps your current view when a change from the other user arrives.' },
      { type: 'fix', text: 'Savings, Hours and Budget pages no longer save when you only view them.' },
      { type: 'fix', text: 'Some browsers no longer show a false "full" error when saving your work.' }
    ]
  },
  { v: 'v2026.11.06.237', date: '2026-11-06', title: 'Sync keeps edits made while signed out',
    items: [
      { type: 'fix', text: 'Sync: an edit made while signed out is now saved after you sign in again; if someone else signs in on the same browser, your unsent edit waits for you and is never shown to them; the conflict notice says when an earlier change was replaced and kept in history; Past conflicts moved to the Sync status panel.' }
    ]
  },
  { v: 'v2026.11.05.236', date: '2026-11-05', title: 'Sync conflicts resolve automatically',
    items: [
      { type: 'change', text: 'Sync: when two people change the same item at the same time, the later save is kept automatically and the other change is kept in history; no more "You both changed the same item" box.' }
    ]
  },
  { v: 'v2026.11.05.235', date: '2026-11-05', title: 'Quarterly report Word tables',
    items: [
      { type: 'fix', text: 'Quarterly report: Word tables have their earlier column widths again, so building names stay on one line; "Meters with No Bill" heading and en dash in building page titles.' }
    ]
  },
  { v: 'v2026.11.05.234', date: '2026-11-05', title: 'Quarterly report wording',
    items: [
      { type: 'fix', text: 'Energy Department > quarterly report: the baseline now reads "weather normalized using January 2025 through December 2025", and billed kW is described as "the demand, in kW, that the utility bills for the month" on page 1, page 3 and Appendix A.' }
    ]
  },
  { v: 'v2026.11.05.233', date: '2026-11-05', title: 'Quarterly report PDF table widths',
    items: [
      { type: 'fix', text: 'Energy Department > quarterly report PDF: in Appendix D Utility Bills and Electricity by Building, long names now wrap inside their cell, and dates and numbers stay inside the table.' }
    ]
  },
  { v: 'v2026.11.05.232', date: '2026-11-05', title: 'Quarterly report Contract to Date',
    items: [
      { type: 'change', text: 'Energy Department > quarterly report: the Contract to Date table no longer has the "Billed minus target" column. It now shows Savings target and Savings billed.' }
    ]
  },
  { v: 'v2026.11.05.231', date: '2026-11-05', title: 'Page number placement',
    items: [
      { type: 'fix', text: 'Meeting agenda/minutes export and Energy Department quarterly report: "Page N of M" now sits below the letterhead wave, at the bottom right, in both Word and PDF.' }
    ]
  },
  { v: 'v2026.11.05.230', date: '2026-11-05', title: 'Quarterly report Word export',
    items: [
      { type: 'fix', text: 'Energy Department > quarterly report Word export: negative numbers now show a normal minus sign.' },
      { type: 'fix', text: 'Energy Department > quarterly report Word export: the footer shows the true page total instead of "of 1".' },
      { type: 'fix', text: 'Energy Department > quarterly report Word export: tables and charts now stay inside the page margins, and table rows no longer split across pages.' }
    ]
  },
  { v: 'v2026.11.05.229', date: '2026-11-05', title: 'Meeting agenda export table',
    items: [
      { type: 'fix', text: 'Meeting agenda/minutes export: the contact table header has one continuous line under it, plain header words, and the E-mail column fits long addresses (Word and PDF).' }
    ]
  },
  { v: 'v2026.11.05.228', date: '2026-11-05', title: 'Quarterly savings report overhaul',
    items: [
      { type: 'change', text: 'Reports page: the quarterly savings report (Word and PDF downloads) has a clearer first page that shows the result at a glance.' },
      { type: 'change', text: 'Reports page: the quarterly savings report now defines its terms, uses one sign rule throughout, and shows the billing period for each bill.' },
      { type: 'fix', text: 'Reports page: tables in the quarterly savings report now add up to their totals, and the method text matches the numbers shown.' },
      { type: 'fix', text: 'Reports page: the Word download of the quarterly savings report now has the same layout as the PDF.' }
    ]
  },
  { v: 'v2026.11.05.227', date: '2026-11-05', title: 'Updated emission factors',
    items: [
      { type: 'fix', text: 'The Environmental Impact page in reports and the emissions box on the Energy Graphics page now use the EPA eGRID2023 electricity factors for every state and the EPA GHG Emission Factors Hub for fuels.' },
      { type: 'fix', text: 'The propane emission factor now uses the correct unit.' },
      { type: 'change', text: 'The PM10, PM2.5, VOC, CO and mercury rows are removed from the Environmental Impact page and the emissions box.' },
      { type: 'change', text: 'One sign rule now applies: a plus sign means more emissions than the baseline.' }
    ]
  },
  { v: 'v2026.11.05.226', date: '2026-11-05', title: 'Equipment Matrix: Counts view',
    items: [
      { type: 'feature', text: 'The Equipment Matrix now has a Counts view. It counts equipment by type and by building: single speed, variable speed and unknown speed motors, carbon dioxide and humidity sensors, and estimated horsepower. Click a count to see the equipment in it.' }
    ]
  },
  { v: 'v2026.11.04.225', date: '2026-11-04', title: 'Department name shows once, in the sidebar',
    items: [
      { type: 'fix', text: 'The department name no longer shows twice. It now appears once, at the top of the sidebar, and no longer in the header.' }
    ]
  },
  { v: 'v2026.11.04.224', date: '2026-11-04', title: 'Savings Methods comparison on Project > Performance',
    items: [
      { type: 'feature', text: 'Project > Performance now shows the contract savings (as billed) beside the same savings with post-baseline bills normalized for weather and dates, by quarter and year. This is for internal comparison only. Billed savings do not change.' },
      { type: 'change', text: 'This replaces the earlier Savings Methods panel.' }
    ]
  },
  { v: 'v2026.11.04.223', date: '2026-11-04', title: 'Sidebar no longer repeats the department name',
    items: [
      { type: 'fix', text: 'The Energy Department sidebar no longer shows the department name twice. The name now appears once, at the top of the page.' }
    ]
  },
  { v: 'v2026.11.04.222', date: '2026-11-04', title: 'Contract status follows the contract type',
    items: [
      { type: 'fix', text: 'A building now counts as under contract based on its contract type. The service agreement number no longer decides it, so savings and contract figures no longer change when that number is blank or different.' }
    ]
  },
  { v: 'v2026.11.03.221', date: '2026-11-03', title: 'Back and Forward show the new version',
    items: [
      { type: 'fix', text: 'After an update, the browser Back and Forward buttons show the new version.' }
    ]
  },
  { v: 'v2026.11.03.220', date: '2026-11-03', title: 'Reload keeps your scroll position',
    items: [
      { type: 'fix', text: 'After a reload, the page keeps your scroll position in the open project.' }
    ]
  },
  { v: 'v2026.11.03.219', date: '2026-11-03', title: 'Faster updates',
    items: [
      { type: 'change', text: 'After an update, the site downloads only the files that changed.' }
    ]
  },
  { v: 'v2026.11.03.218', date: '2026-11-03', title: 'Internal test change, no change to the site',
    items: [
      { type: 'change', text: 'Internal test change only: automated tests now use the project temp folder. Nothing on the site looks or works differently.' }
    ]
  },
  { v: 'v2026.11.03.217', date: '2026-11-03', title: 'Meeting agenda and minutes PDF date reads correctly',
    items: [
      { type: 'fix', text: 'Meetings agenda and minutes PDF: the meeting date now reads correctly, for example Tuesday March 3rd, 2026.' }
    ]
  },
  { v: 'v2026.11.03.216', date: '2026-11-03', title: 'Scorecard Environmental Impact and Performance label fixes',
    items: [
      { type: 'fix', text: 'Building Scorecard: Environmental Impact now shows the cars and trees equivalent to the energy saved.' },
      { type: 'fix', text: 'Building Scorecard: the PERFORMANCE label now fits inside the grade badge.' }
    ]
  },
  { v: 'v2026.11.03.215', date: '2026-11-03', title: 'Meeting agenda and minutes PDF preview shows again',
    items: [
      { type: 'fix', text: 'Meetings > Edit Meeting Agenda: the PDF preview for meeting agendas and minutes shows again.' }
    ]
  },
  { v: 'v2026.11.03.214', date: '2026-11-03', title: 'Word and PDF downloads for Meetings, Scorecard and HVAC Load Estimate',
    items: [
      { type: 'feature', text: 'Meetings: meeting agendas and meeting minutes now download as Word and PDF in one click.' },
      { type: 'feature', text: 'Scorecard: the Building Scorecard now downloads as Word and PDF in one click.' },
      { type: 'feature', text: 'HVAC Load Estimate: the HVAC report now downloads as Word and PDF in one click.' },
      { type: 'change', text: 'The old .doc download for these documents is gone; use the Word or PDF buttons instead.' }
    ]
  },
  { v: 'v2026.11.03.213', date: '2026-11-03', title: 'Report History button is back',
    items: [
      { type: 'fix', text: 'Meetings > Report History: the Report History button is back next to Generate Report.' },
      { type: 'fix', text: 'Meetings > Report History: each saved report now shows its real type instead of a generic label.' }
    ]
  },
  { v: 'v2026.11.03.212', date: '2026-11-03', title: 'Internal test update, no change to the site',
    items: [
      { type: 'change', text: 'Behind the scenes: the automatic savings check now loads the same scripts as the Energy page. Nothing changes on screen.' }
    ]
  },
  { v: 'v2026.11.03.211', date: '2026-11-03', title: 'Download Word and Download PDF on every report',
    items: [
      { type: 'feature', text: 'Reports: every report now has Download Word and Download PDF buttons. One click saves the file to your Downloads folder.' },
      { type: 'change', text: 'Reports: the Print button and the print dialog are removed. Use Download PDF to print or share.' }
    ]
  },
  { v: 'v2026.11.03.210', date: '2026-11-03', title: 'Change history shows what caused each save',
    items: [
      { type: 'change', text: 'Change history: each saved change now records which page and action made it, next to who made it.' }
    ]
  },
  { v: 'v2026.11.03.209', date: '2026-11-03', title: 'Saves only after your change; Past conflicts',
    items: [
      { type: 'change', text: 'All pages: a page now saves to the server only when you make a change. Opening or reading a page no longer saves anything.' },
      { type: 'fix', text: 'All pages: when the server has a newer copy and you have no unsaved change, the newer copy loads without a conflict message.' },
      { type: 'fix', text: 'All pages: old entries that were not real conflicts now clear by themselves.' },
      { type: 'change', text: 'Footer sync status: the conflict link is now named Past conflicts.' },
      { type: 'change', text: 'Project > District Calendar tab: opening the tab only reads the calendar feed. Press Sync now to save it.' }
    ]
  },
  { v: 'v2026.11.03.208', date: '2026-11-03', title: 'Reports: Download PDF',
    items: [
      { type: 'feature', text: 'Report page: a new Download PDF button sits next to Print in the report toolbar. One click saves the report as a PDF file with the pages exactly as they look on screen, and no print dialog opens.' },
      { type: 'change', text: 'Report page: the saved PDF has a file name that shows the report type and the period, and the text in it can be searched and copied.' }
    ]
  },
  { v: 'v2026.11.03.207', date: '2026-11-03', title: 'Energy Graphics: kWh vs kW analysis and Where the energy goes',
    items: [
      { type: 'feature', text: 'Project > Energy Graphics tab: a new kWh vs kW analysis card sits under the Monthly Electric kWh and kW charts. Pick a building to see two years month by month with kWh, peak kW, load factor, full-load hours, and use per degree day. Hover over a value to see how it is worked out.' },
      { type: 'change', text: 'Project > Energy Graphics tab: the HVAC End-Use Estimate is now a plain table named Where the energy goes. It shows gas, electric and peak demand split into heating or cooling, year-round, and total, with a short reading line.' },
      { type: 'change', text: 'Project > Energy Graphics tab: use per degree day shows a dash for a month with fewer than 50 degree days, because the ratio is not reliable then.' }
    ]
  },
  { v: 'v2026.11.03.206', date: '2026-11-03', title: 'District Calendar: Day, Week, Month and Year views',
    items: [
      { type: 'feature', text: 'Project > District Calendar tab: choose Day, Week, Month or Year, and use Back, Forward and Today. The first view is the current week from today, with no past days.' },
      { type: 'feature', text: 'Each event shows a New, Moved, Changed or Canceled mark. "What needs to change" follows the period you are viewing, and a weekly pattern shows once as a repeating group schedule.' },
      { type: 'feature', text: 'A new "In the BAS now" column shows what the BAS has today. When events cannot be compared, the tab says "Cannot tell yet" and gives the reasons.' },
      { type: 'change', text: 'A Monday to Thursday date with no BAS copy of its own weekday uses the nearest Monday to Thursday copy. Hover over it to see which copy it uses.' }
    ]
  },
  { v: 'v2026.11.03.205', date: '2026-11-03', title: 'New versions load on their own',
    items: [
      { type: 'feature', text: 'Whole site: when a new version is released, the page shows "Updating to the new version" and reloads by itself, back to the same view.' },
      { type: 'change', text: 'The page waits while you have unsaved edits, an open dialog, a running bill extraction, unsaved extracted bills or pending saves. The sidebar link "New version: reload" stays until it is safe, then the page reloads once.' }
    ]
  },
  { v: 'v2026.11.03.204', date: '2026-11-03', title: 'Project header: Service Agreement number',
    items: [
      { type: 'fix', text: 'Project header and Project Info no longer show an empty "SA —" or "Service Agreement #: —" when a project has no Service Agreement.' },
      { type: 'change', text: 'When a project has a Service Agreement, the project header shows it as "SA# 277". A saved "SA054" shows as "SA# 054".' }
    ]
  },
  { v: 'v2026.11.03.203', date: '2026-11-03', title: 'Project tabs: fewer tabs, more sections',
    items: [
      { type: 'change', text: 'Equipment Matrix now holds Facility Audit, Set Points, BAS Trends and BAS Alarms as sections. Use the buttons at the top of the tab to switch.' },
      { type: 'change', text: 'Dashboard now holds Contacts, Hours and Documents as sections.' },
      { type: 'change', text: 'Cost Estimate now holds Budget as a section.' },
      { type: 'change', text: 'Old saved tabs and old links open the new section.' }
    ]
  },
  { v: 'v2026.11.03.202', date: '2026-11-03', title: 'Facility Audit: missing set points',
    items: [
      { type: 'fix', text: 'Equipment Matrix > Facility Audit: coverage no longer counts a set point the BAS does not have as missing. For example, a unit with only a supply air temperature reading is now covered.' }
    ]
  },
  { v: 'v2026.11.03.201', date: '2026-11-03', title: 'Savings: contract baseline method; Generate Report checks weather',
    items: [
      { type: 'change', text: 'Savings: savings use the contract baseline method again, on the Dashboard, Project Performance and in reports.' },
      { type: 'fix', text: 'Energy Department > Generate Report: if bills or weather months are missing for the period, the dialog now lists the missing months and does not build the report.' }
    ]
  },
  { v: 'v2026.11.03.200', date: '2026-11-03', title: 'Automatic sync, no reload needed',
    items: [
      { type: 'feature', text: 'Sidebar footer: a new "Sync status" link shows when your changes were last saved and whether changes from other users have arrived.' },
      { type: 'feature', text: 'Sidebar footer: a new "Conflict history" link lists changes that were merged or replaced during sync.' },
      { type: 'change', text: 'Changes from other users now appear on their own, with no page reload. The refresh banner, the version bar and the Conflict History pill are removed.' },
      { type: 'change', text: 'Sidebar footer: when a new version is released, a "New version: reload" link appears.' }
    ]
  },
  { v: 'v2026.11.02.199', date: '2026-11-02', title: 'Savings of $0 and quarter totals',
    items: [
      { type: 'fix', text: 'Energy Graphics: savings of $0 show in normal text; a quarter floored at $0 shows the measured value then $0 in red.' },
      { type: 'feature', text: 'Project Performance: new quarter table with each building\'s savings, the billable total, and a total of positive savings only.' }
    ]
  },
  { v: 'v2026.11.02.198', date: '2026-11-02', title: 'Quarterly and annual reports: clearer wording and layout',
    items: [
      { type: 'change', text: 'Quarterly and annual reports: clearer wording and labels throughout.' },
      { type: 'change', text: 'Quarterly and annual reports: the findings and the contract now share one page.' },
      { type: 'change', text: 'Quarterly and annual reports: schedule set points are now grouped together.' },
      { type: 'fix', text: 'Quarterly and annual reports: weather for any missing months is now fetched before the report builds, so the figures are complete.' },
      { type: 'feature', text: 'Report preview: a warning now shows when the hours and set points page is left out.' }
    ]
  },
  { v: 'v2026.11.02.197', date: '2026-11-02', title: 'BAS Schedules: import audit log and baseline',
    items: [
      { type: 'feature', text: 'BAS Schedules card: new "Import audit log" button reads a BAS audit log file, including the daily scheduled audit log files.' },
      { type: 'feature', text: 'BAS Schedules card: new "Import baseline (Set Points sheet)" button loads the baseline set points from a Set Points sheet.' },
      { type: 'change', text: 'Quarterly report schedule page: the schedule and set point table now fills from these imports and from the Equipment Matrix points list.' }
    ]
  },
  { v: 'v2026.11.02.196', date: '2026-11-02', title: 'Quarterly report: schedule and set point table; clearer degree day text',
    items: [
      { type: 'feature', text: 'Quarterly report: a new page lists the schedule and set point table for the equipment in the report.' },
      { type: 'change', text: 'Quarterly report: the "Understanding Degree Days" text now has clearer examples.' },
      { type: 'change', text: 'Database keep-alive: the nightly check now records its status so a missed run is easy to see.' }
    ]
  },
  { v: 'v2026.11.02.195', date: '2026-11-02', title: 'Energy Department: Generate Report "Bills through" note; faster sync',
    items: [
      { type: 'change', text: 'Energy Department > Generate Report: the "Bills through" line is now a plain note when the period is complete. The warning text shows only when the period is incomplete.' },
      { type: 'fix', text: 'Sync: changes from the other user now appear within about a minute while the tab is open.' },
      { type: 'fix', text: 'Sync: the table refreshes after a conflict, and the first sign-in no longer loses a save.' },
      { type: 'change', text: 'Energy Department > Generate Report, quarterly report: quarters now show as "Q3 2026" in the text and page footers.' },
      { type: 'change', text: 'Energy Department > Generate Report, quarterly report: energy and demand now show as kWh and kW.' },
      { type: 'change', text: 'Energy Department > Generate Report: the client quarterly and savings reports no longer have a Next Steps section.' }
    ]
  },
  { v: 'v2026.11.02.194', date: '2026-11-02', title: 'Savings / Reports: waiting-for-weather display, clearer labels',
    items: [
      { type: 'change', text: 'Reports: savings wording now says annual and cumulative where the figure covers a year or the contract to date.' },
      { type: 'change', text: 'Savings: the year-to-date list now shows the newest month first.' },
      { type: 'fix', text: 'Utility Data, Energy Graphics, the scorecard, Project Performance and Observations: a month with no weather now shows "Waiting for weather data" instead of a number.' },
      { type: 'change', text: 'Scorecard: the savings label now reads "Savings, months to date (this building)".' },
      { type: 'feature', text: 'Savings (internal view): a new panel compares the savings methods side by side, with a 3-year projection.' }
    ]
  },
  { v: 'v2026.11.01.193', date: '2026-11-01', title: 'Savings / Reports: Q3 report rewrite',
    items: [
      { type: 'feature', text: 'Reports: the third quarter report is now 8 pages. Weather is one sentence on page 3, and the Contract Position page no longer repeats the monthly savings table.' },
      { type: 'change', text: 'Savings: a quarter with missing weather data shows "Waiting for weather data" and is not counted as zero.' },
      { type: 'feature', text: 'Savings / Reports: a quarter with no savings now shows the line "Shortfall not billed (contract minimum $0)". The quarter is billed $0, never a negative amount.' },
      { type: 'change', text: 'Savings / Reports: the 3-year total now uses the same numbers on the Savings page and in the report.' },
      { type: 'fix', text: 'Reports: names and notes typed by users now show as plain text in the report.' }
    ]
  },
  { v: 'v2026.10.31.192', date: '2026-10-31', title: 'Utility Data > Weather: loads on every page open',
    items: [
      { type: 'fix', text: 'Utility Data > Weather: new monthly weather now loads on every page open, without signing in. September 2026 weather now appears.' }
    ]
  },
  { v: 'v2026.10.31.191', date: '2026-10-31', title: 'Utility Data > Weather: degree day base temperature',
    items: [
      { type: 'change', text: 'Utility Data > Weather: HDD and CDD now show their base temperature (60°F). The CSV import help says uploaded degree days must use base 60°F.' }
    ]
  },
  { v: 'v2026.10.30.190', date: '2026-10-30', title: 'PDF / OCR building creation, District Calendar change list grouping',
    items: [
      { type: 'feature', text: 'PDF / OCR: a bill with no matching building now offers "Create building + meter". The building is named from the service address on the bill, and bills with the same address go to the same new building.' },
      { type: 'fix', text: 'PDF / OCR: the Extracted Values boxes now fill the full width.' },
      { type: 'change', text: 'District Calendar: "What needs to change" shows no line when the BAS schedule already covers the event.' },
      { type: 'change', text: 'District Calendar: "What needs to change" shows one line for overlapping events in the same area.' },
      { type: 'change', text: 'District Calendar: "What needs to change" shows one line for the same area on repeated dates.' },
      { type: 'change', text: 'District Calendar: "What needs to change" shows one line per scheduling group.' }
    ]
  },
  { v: 'v2026.10.30.189', date: '2026-10-30', title: 'PDF / OCR review, District Calendar change list, weather, faster Audit View',
    items: [
      { type: 'change', text: 'PDF / OCR: the building list is shorter. Use "Show all N buildings" to see the rest.' },
      { type: 'feature', text: 'PDF / OCR: the review bar has a "Create meter" button.' },
      { type: 'change', text: 'PDF / OCR: on a narrow window the review bar shows 1 issue and a "more issues" button.' },
      { type: 'fix', text: 'PDF / OCR: opening a bill now opens the right bill.' },
      { type: 'feature', text: 'District Calendar: a manual event has a start, an end, a space and a BAS column.' },
      { type: 'feature', text: 'District Calendar: a "What needs to change" list shows each item as Open, Done or Closed, with a History.' },
      { type: 'fix', text: 'District Calendar: the page updates at once after you add a manual event.' },
      { type: 'change', text: 'Weather: new months are fetched when the site loads.' },
      { type: 'feature', text: 'Energy Graphics: a notice shows when the weather for a month is not yet available.' },
      { type: 'change', text: 'Equipment Matrix: Audit View loads faster.' }
    ]
  },
  { v: 'v2026.10.30.188', date: '2026-10-30', title: 'District Calendar space map, Facility Audit Coverage, faster Edit Mode',
    items: [
      { type: 'feature', text: 'District Calendar: new space map. Link each calendar space to its BAS programs, or mark it Off-site. Suggestions can be loaded from a file.' },
      { type: 'feature', text: 'District Calendar: upcoming events now have a BAS column: Covered, Not covered (with the minutes short), Not mapped, or Off-site.' },
      { type: 'change', text: 'District Calendar: dates read like "2nd Monday of every month".' },
      { type: 'feature', text: 'Facility Audit: the page opens on Coverage. It shows how much of the audit data is gathered, per building and system, grouped by identical equipment.' },
      { type: 'feature', text: 'Facility Audit: a "Still need" list shows what is missing. "Seen in screenshot" marks a line covered, with who and when.' },
      { type: 'change', text: 'Equipment Matrix: Edit Mode opens faster.' }
    ]
  },
  { v: 'v2026.10.30.187', date: '2026-10-30', title: 'PDF / OCR bill review, schedule import, District Calendar, help text',
    items: [
      { type: 'change', text: 'PDF / OCR page: review opens on bill 1, with Previous and Next buttons to move between bills.' },
      { type: 'change', text: 'PDF / OCR page: Save All warns you before it changes bills that are already saved.' },
      { type: 'fix', text: 'PDF / OCR page: the project list shows only the current project.' },
      { type: 'fix', text: 'PDF / OCR page: the page no longer downloads a debug file by itself.' },
      { type: 'feature', text: 'PDF / OCR page: when a bill fails, the page now shows the reason.' },
      { type: 'change', text: 'PDF / OCR page: each charge line printed on the bill is its own row. Usage no longer appears under Charges.' },
      { type: 'feature', text: 'PDF / OCR page, Unmatched Bills: a new Create meter button makes a meter for a bill that has none.' },
      { type: 'change', text: 'BAS / Set Points: schedules import in one place, District Calendar, and fill the Set Points tab.' },
      { type: 'fix', text: 'BAS / Facility Audit: the set points now match the Set Points tab. Dates and hours are easier to read.' },
      { type: 'change', text: 'Cost Estimate and HVAC Load: the help text is clearer.' },
      { type: 'feature', text: 'BAS / District Calendar: the feed address has help text and a check button.' },
      { type: 'fix', text: 'BAS / District Calendar: the text for a project with no feed is now correct. Delete All is hidden when there are no events.' },
      { type: 'change', text: 'BAS / District Calendar: the calendar syncs when the site loads, if the last sync is more than 1 hour old.' },
      { type: 'feature', text: 'Project tabs: arrows show when some tabs are hidden, so you can scroll to them.' },
      { type: 'change', text: 'Energy Savings page: the column headers now show hover text.' }
    ]
  },
  { v: 'v2026.10.29.186', date: '2026-10-29', title: 'PDF / OCR review bar, tab scrollbar, Dashboard building count, readability',
    items: [
      { type: 'fix', text: 'PDF / OCR page: the review bar stays at the bottom of the screen and never covers a bill row. It shows 3 issue links and a button for the rest.' },
      { type: 'fix', text: 'Project page: the sideways scrollbar under the tabs no longer covers the tab names.' },
      { type: 'fix', text: 'Dashboard page: the building count now matches the project header. Energy Graphics, Baseline: Site EUI now matches the header too.' },
      { type: 'fix', text: 'Readability: Energy Graphics cards use the normal card color, Projected Savings and Equipment Matrix colors read well in the light theme, and Dashboard table headers wrap.' },
      { type: 'fix', text: 'Readability: Cost Estimate shows a plain sentence when no measure is costed, District Calendar shows one heading with the dates, and the Bills table Total column has a left shadow.' }
    ]
  },
  { v: 'v2026.10.29.185', date: '2026-10-29', title: 'District Calendar: BAS schedules and auto sync; PDF / OCR review bar',
    items: [
      { type: 'change', text: 'Project page, District Calendar tab: the calendar syncs when you open the tab if the copy is more than 1 hour old. New, changed and canceled events stay marked for 7 days or until the date passes. The button is now Sync now.' },
      { type: 'change', text: 'PDF / OCR page: for a file with many bills, a box above each bill shows its issues (no matching meter or building, values to check) with a Create meter button. A bar at the bottom shows the counts, a link to each issue and Save All. It replaces the Review and save window.' },
      { type: 'change', text: 'PDF / OCR page: Save All looks only at the bills you selected. Create meter on one bill sends every bill with the same account to that one new meter. A bill with an issue never shows as green.' },
      { type: 'change', text: 'PDF / OCR page: plain utility buttons with a status for each utility, more space between sections, and one line for each charge row.' },
      { type: 'fix', text: 'All pages: pinned bars and table headers no longer let text scroll behind them and show through.' },
      { type: 'fix', text: 'All pages: the initials menu and the bell stay at the top right.' },
      { type: 'feature', text: 'Project page, District Calendar tab: a new BAS schedules card. Import one or more WebCTRL Effective Schedules files, say which date they cover, and the site saves a copy for that date. The BAS changes list shows who imported, when, and which programs changed (old and new times) compared with the earlier day. You can view any saved date by building and search it.' },
      { type: 'feature', text: 'Project page, District Calendar tab: Import scheduling groups reads the WebCTRL groups file and the group members file, keeps a change history, and lists the groups by building.' }
    ]
  },
  { v: 'v2026.10.29.184', date: '2026-10-29', title: 'District Calendar upcoming events, folder tabs, CSC price list',
    items: [
      { type: 'change', text: 'Project page, District Calendar tab: the list now opens on the next 14 days, grouped by day, with Next 14 days, This month and Show past buttons. Events that are new, changed (with what changed, like the old and new time or place) or canceled since the last sync are marked, and a line at the top counts them. Changes only shows just those events.' },
      { type: 'change', text: 'Project page: the tabs now look like folder tabs, and all of them fit at full window width.' },
      { type: 'change', text: 'Project page, Cost Estimate tab: new Price list button shows every item with its list price and CSC price. You can search it and filter it by category.' }
    ]
  },
  { v: 'v2026.10.28.183', date: '2026-10-28', title: 'District Calendar tab labels',
    items: [
      { type: 'change', text: 'Project page: the District Calendar tab now labels the manual events card "Manual calendar events" and says the synced feed is shown above when there are none. The feed card shows how many events the feed holds.' }
    ]
  },
  { v: 'v2026.10.28.182', date: '2026-10-28', title: 'District Calendar columns',
    items: [
      { type: 'fix', text: 'Project page: District Calendar table drops the empty Last Sync column, shows the location of each event, and shows the correct last day for all-day events.' }
    ]
  },
  { v: 'v2026.10.28.181', date: '2026-10-28', title: 'Facility Audit tab',
    items: [
      { type: 'feature', text: 'Project page: new Facility Audit tab lists audit findings, set points and deficiencies, with import from the audit workbook or CSV.' }
    ]
  },
  { v: 'v2026.10.28.180', date: '2026-10-28', title: 'Project page header with browser-style tabs',
    items: [
      { type: 'change', text: 'Project page: new header with browser-style tabs and an account menu. Project details now sit in the top bar, the project tabs sit below it and look like tabs, and your account shows as a button. Open it to switch or add an account, or to log out.' },
      { type: 'change', text: 'Project page: the project bar and Energy Graphics use the short labels SA277 and Site EUI. Hover a label to see its full name.' }
    ]
  },
  { v: 'v2026.10.28.179', date: '2026-10-28', title: 'Gas bills read the Delayed Payment charge correctly',
    items: [
      { type: 'fix', text: 'Bills: the Delayed Payment charge and the gas cost now read correctly on KGS bills. A charge that lost its decimal point is rebuilt from the bill total, and the Delayed Payment row now shows in the running total.' }
    ]
  },
  { v: 'v2026.10.28.178', date: '2026-10-28', title: 'Project page header redesign',
    items: [
      { type: 'change', text: 'Project page header: project details now sit in the top bar, the project tabs sit below it and look like tabs, and your account shows as an initials badge. Hover the badge to see your email.' }
    ]
  },
  { v: 'v2026.10.27.177', date: '2026-10-27', title: 'Contract savings rates are locked',
    items: [
      { type: 'fix', text: 'Energy Savings page: contract savings rates and projected dollars can no longer change.' }
    ]
  },
  { v: 'v2026.10.27.176', date: '2026-10-27', title: 'Savings never negative, report waits for bills, tighter header',
    items: [
      { type: 'fix', text: 'Dashboard, Savings tab, Energy Graphics and the report: savings for a quarter never shows below $0 now, and every page shows the same quarter and annual projection.' },
      { type: 'change', text: 'Report window: the report now waits for missing bills and says which bills it is waiting for before you can present it. You can still make a preview.' },
      { type: 'change', text: 'Project page: the header bar is more compact, so the tabs below it have more room.' },
      { type: 'fix', text: 'Energy Graphics tab: the page scrolls again after you visit Project Performance and come back.' },
      { type: 'change', text: 'Savings tab: contract rate fields are locked and show a hover note explaining why.' }
    ]
  },
  { v: 'v2026.10.27.175', date: '2026-10-27', title: 'Gas bills show Sales Tax',
    items: [
      { type: 'feature', text: 'Utility Data / bill review: Kansas Gas Service bills now show a Sales Tax line (State, City and County Tax added together), so taxed bills add up to their printed total. The gas rate does not include tax.' }
    ]
  },
  { v: 'v2026.10.27.174', date: '2026-10-27', title: 'Project page: District Calendar feed',
    items: [
      { type: 'feature', text: 'Project page, District Calendar tab: a new Calendar feed panel shows what the district calendar feed currently holds and what changed since the last sync. Before, the tab showed only the dates you had entered by hand.' },
      { type: 'change', text: 'Project page, District Calendar tab: syncing the feed now stops cleanly on a redirect to an unsafe address, and one very long repeating event is left out instead of failing the whole sync.' }
    ]
  },
  { v: 'v2026.10.27.173', date: '2026-10-27', title: 'Gas bills keep all charge lines',
    items: [
      { type: 'fix', text: 'Bill upload and review: gas bills now keep the Weather Normalization and Delayed Payment charge lines, so the charge lines add up to the bill total.' }
    ]
  },
  { v: 'v2026.10.27.172', date: '2026-10-27', title: 'Bill upload: worked-out rates held for review',
    items: [
      { type: 'fix', text: 'Bill upload and review: a bill whose time-of-use rate had to be worked out is now held for review unless the earlier bill of the same meter for the same season shows the same rate.' }
    ]
  },
  { v: 'v2026.10.27.171', date: '2026-10-27', title: 'Bill reading: one misread digit',
    items: [
      { type: 'fix', text: 'Bill reading: when one digit of a scanned kWh total is misread, the site now uses the meter reads times the multiplier, which the bill prints.' }
    ]
  },
  { v: 'v2026.10.27.170', date: '2026-10-27', title: 'Gas bill reading and bill matching',
    items: [
      { type: 'fix', text: 'Bill reading: gas bills that print Billed Mcf no longer apply the meter constant twice.' },
      { type: 'fix', text: 'Bill matching: a bill whose account number is not on file is proposed for the meter with the same service address and held for review; label text is never used as an address.' }
    ]
  },
  { v: 'v2026.10.27.169', date: '2026-10-27', title: 'Scanned bills read the same in every browser',
    items: [
      { type: 'fix', text: 'Bill reading: scanned bills now read the same in Firefox as in Chrome and Edge (slower in Firefox).' }
    ]
  },
  { v: 'v2026.10.27.168', date: '2026-10-27', title: 'Scanned bills read more correctly',
    items: [
      { type: 'fix', text: 'Bill reading: scanned bills now read the meter multiplier, summer and winter lines, and gas meter reads correctly.' }
    ]
  },
  { v: 'v2026.10.26.167', date: '2026-10-26', title: 'PDF bill review scrolls as one page',
    items: [
      { type: 'change', text: 'PDF bill review: the whole page now scrolls as one, with the PDF staying in view beside the values.' },
      { type: 'fix', text: 'PDF bill review: fixed a freeze in Safari when the PDF panel is open.' }
    ]
  },
  { v: 'v2026.10.26.166', date: '2026-10-26', title: 'PDF bill review is easier to read',
    items: [
      { type: 'change', text: 'PDF bill review: shows the building name by the utility type, shows one bill\'s pages only, removes the extra helper text, and fits the file bar on less lines.' }
    ]
  },
  { v: 'v2026.10.26.165', date: '2026-10-26', title: 'Bill PDFs save to the server',
    items: [
      { type: 'fix', text: 'Bill PDFs now save to the server again, so they open in any browser.' }
    ]
  },
  { v: 'v2026.10.26.164', date: '2026-10-26', title: 'Gas invoices keep review flags',
    items: [
      { type: 'fix', text: 'Utility Data: on gas invoices, usage figures that could not be checked stay marked for review when a bill is read again, so a wrong figure cannot be saved without the flag.' }
    ]
  },
  { v: 'v2026.10.26.163', date: '2026-10-26', title: 'Sync saves big data, Utility Data and Quick Start polish',
    items: [
      { type: 'fix', text: 'Sync: data items over 1 MB now save to the server. Before this fix some large saves never arrived.' },
      { type: 'fix', text: 'Utility Data: the Bills header now stays in view as you scroll the table.' },
      { type: 'change', text: 'Utility Data and reports: the Tier label is removed from the footer, and the demand column headers now read kW.' },
      { type: 'change', text: 'Quick Start tips now show only the first time you sign in, not on every load.' },
      { type: 'change', text: 'The load notice is now one plain line with an X to close it.' }
    ]
  },
  { v: 'v2026.10.26.162', date: '2026-10-26', title: 'Sync: large data items now save to the server',
    items: [
      { type: 'fix', text: 'Sync: large data items (over 1 MB) now save to the server instead of being refused.' },
      { type: 'change', text: 'Sync status panel: a change the server refuses now shows the reason the server gave in the failed row.' }
    ]
  },
  { v: 'v2026.10.23.161', date: '2026-10-23', title: 'PDF / OCR layout, seasonal energy lines, Equipment Matrix BAS review, clearer text',
    items: [
      { type: 'feature', text: 'PDF / OCR page: the values now sit on the left and the PDF on the right, side by side. A building list and the check panel now sit in the page flow, and the running total has a clear label.' },
      { type: 'feature', text: 'PDF / OCR page: a Utility E bill that crosses the summer and winter change now shows one row each for Summer On-Peak, Summer Off-Peak, Winter On-Peak and Winter Off-Peak energy. A bill whose kWh do not add up shows one plain warning.' },
      { type: 'fix', text: 'PDF / OCR page: City gas bills lost the Fuel Adjustment, Stormwater, Gas and total amounts when the first scan missed a line. The reader now checks every scan of the page and uses the printed Gas usage.' },
      { type: 'feature', text: 'Equipment Matrix, Raw view: new Heating Type, Points, Review and Screenshot columns for the BAS review. Review lists what to check on each row, and the Screenshot tick marks a row once you have its screenshot. Each column has a filter, and the header stays in view as you scroll.' },
      { type: 'fix', text: 'The update bar now appears only after the site answers correctly, so an error page never shows a false new version.' },
      { type: 'feature', text: 'Settings, Display Mode: a new System choice. CompanyHub then matches your computer or phone, and switches between light and dark by itself when your device changes. Dark and Light work as before.' },
      { type: 'fix', text: 'All text is now pure white on dark and pure black on light, in every browser.' },
      { type: 'fix', text: 'Disabled buttons now show a dashed border with a not-allowed cursor and clear text in every browser.' },
      { type: 'fix', text: 'Budget tab: the text on the + Add Budget Line button is now white on its dark blue fill.' },
      { type: 'fix', text: 'Drop-down lists such as Fiscal Year and FY Start Month are now readable in dark mode in every browser.' }
    ]
  },
  { v: 'v2026.10.22.160', date: '2026-10-22', title: 'Sidebar pin, one sync status, first sign-in tips',
    items: [
      { type: 'feature', text: 'Sidebar: a pin button opens a menu to set the sidebar to Open, Slim or Collapsed.' },
      { type: 'change', text: 'Sidebar: sync status now shows in one place, the sidebar. The pill at the bottom right is gone. In Slim mode the sidebar shows a short sync label, and the full text shows when you hover over it.' },
      { type: 'fix', text: 'Getting-started tips now show only the first time you sign in. Your own settings stay saved when you sign out and back in.' }
    ]
  },
  { v: 'v2026.10.22.159', date: '2026-10-22', title: 'Bill reading fixes',
    items: [
      { type: 'fix', text: 'Utility Data, PDF / OCR: a bill with no page markers now reads instead of stopping with an error.' },
      { type: 'fix', text: 'Utility Data, PDF / OCR: the message about the 200-page limit now shows above the top bar, so you can see it.' },
      { type: 'fix', text: 'Utility Data, PDF / OCR: the service address is no longer joined with the next line of the bill. Addresses saved the old way are fixed when you open the bill.' },
      { type: 'fix', text: 'Utility Data, PDF / OCR: older City bills now add every Water Protection Fee line, so the water charge matches the bill.' }
    ]
  },
  { v: 'v2026.10.21.158', date: '2026-10-21', title: 'Bill review: delivery-charge warning',
    items: [
      { type: 'fix', text: 'Bill review: no more false delivery-charge warnings on bills that charge part of the billing period.' }
    ]
  },
  { v: 'v2026.10.21.157', date: '2026-10-21', title: 'Bill review: demand-charge warning',
    items: [
      { type: 'fix', text: 'Bill review: no more false demand-charge warning on bills that charge demand for part of the billing period.' }
    ]
  },
  { v: 'v2026.10.21.156', date: '2026-10-21', title: 'Projects page: Bills through date',
    items: [
      { type: 'fix', text: "Projects page: the Louisburg card's 'Bills through' date no longer uses propane delivery dates." }
    ]
  },
  { v: 'v2026.10.21.155', date: '2026-10-21', title: 'Project card quarter, sidebar modes, PDF / OCR values grid',
    items: [
      { type: 'feature', text: 'Projects: the project card now shows the next quarter to present, with its year (for example Q3 2026 Total Savings), and a Bills through line when the newest bills do not cover the whole quarter.' },
      { type: 'feature', text: 'Sidebar: choose full, icons only, or hidden with the control at the top left of the tab row. The choice is kept when you reload and on both pages that have a sidebar.' },
      { type: 'change', text: 'PDF / OCR: the Extracted Values are back in a boxed two-column grid with a Data analysis bar that links to each value that needs a check.' },
      { type: 'change', text: 'Utility Data: bill review results are now shared between devices.' }
    ]
  },
  { v: 'v2026.10.21.154', date: '2026-10-21', title: 'Utility Data: safer saving and sync',
    items: [
      { type: 'fix', text: 'Utility Data: saved changes are no longer lost when the page loads before the server answers. Nothing is saved until the first full load finishes, and a load problem shows a banner.' },
      { type: 'feature', text: 'Sync status: a draft that cannot be saved now stays in a short held-drafts list. Use my draft keeps the draft until the save works, and a replaced queued edit is copied to Conflict history.' },
      { type: 'change', text: 'Sync status: the signed-in name and shared utility data are checked when you sign in again, so one person data is not written over another person data.' }
    ]
  },
  { v: 'v2026.10.21.153', date: '2026-10-21', title: 'PDF / OCR: bills read with their printed layout rules',
    items: [
      { type: 'fix', text: 'PDF / OCR: KGS, City of Baldwin and gas supplier bills are now read with the layout rules printed on each bill, so credits, the total due, rates and minus signs are read correctly.' },
      { type: 'fix', text: 'PDF / OCR: a City of Baldwin account number fills only when two prints of the bill agree or it matches a saved account.' }
    ]
  },
  { v: 'v2026.10.20.152', date: '2026-10-20', title: 'Sidebar shows page names at half-screen width',
    items: [
      { type: 'change', text: 'Sidebar: page names now show next to their icons at half-screen width; on narrow windows a Menu button opens the full sidebar.' }
    ]
  },
  { v: 'v2026.10.20.151', date: '2026-10-20', title: 'PDF / OCR: City bills read through handwriting',
    items: [
      { type: 'fix', text: 'PDF / OCR: City bills with handwriting or marks on the scan now fill each value from two printed sources that agree, and a value far outside the account\'s own saved history is never accepted as read. Saved bills that fail their own checks are re-read once; your own edits never change.' }
    ]
  },
  { v: 'v2026.10.20.150', date: '2026-10-20', title: 'PDF / OCR: values beside the PDF, status as small buttons',
    items: [
      { type: 'change', text: 'PDF / OCR: the bill values now sit beside the PDF with no scrolling; reviews, saved copies, warnings and fixes are small buttons at the top that open a list.' },
      { type: 'fix', text: 'PDF / OCR: duplicate bills name the field that differs, and a blank never replaces a saved value.' }
    ]
  },
  { v: 'v2026.10.20.149', date: '2026-10-20', title: 'PDF / OCR: electric bill corrections match their math',
    items: [
      { type: 'fix', text: 'PDF / OCR: a charge is only corrected when its quantity × rate matches to the cent, and the shown math always equals the result.' },
      { type: 'fix', text: 'PDF / OCR: part-period date ranges are no longer treated as a fraction of the charge.' }
    ]
  },
  { v: 'v2026.10.20.148', date: '2026-10-20', title: 'PDF / OCR: electric bills fill misread values',
    items: [
      { type: 'fix', text: 'PDF / OCR: electric bills fill a misread kWh, kW, number of days or one charge when two separate checks on the bill agree. Hover the value to see how it was filled.' },
      { type: 'change', text: 'PDF / OCR: gas and electric bills now use the same fill rule, so both follow one set of checks.' }
    ]
  },
  { v: 'v2026.10.20.147', date: '2026-10-20', title: 'Utility Data: city gas therms filled from meter reads',
    items: [
      { type: 'fix', text: 'Utility Data, city gas bills: when the therms cannot be read, the site now fills them from the meter reads times the usual therm factor, only when that agrees with the printed gas charge and the scanned digits. Hover the value to see the method. Otherwise the bill stays held.' },
      { type: 'change', text: 'Utility Data: the internal proof value no longer shows as a field in the extraction panel.' },
      { type: 'fix', text: 'Utility Data: a held bill whose only hold is therms keeps its page total, so a false Total Current Charges warning no longer appears.' }
    ]
  },
  { v: 'v2026.10.20.146', date: '2026-10-20', title: 'Utility Data: clearer gap text, notices and held electric bills',
    items: [
      { type: 'change', text: 'Utility Data: missing-day gaps now show as plain muted text. Baseline-period gaps come first and are bold; other gaps are muted. The Projects list shows baseline gaps only, and building names wrap instead of being cut off.' },
      { type: 'change', text: 'The sidebar entry is now called Backup & Data (no icon), and Sync status moved onto the version line at the bottom of the sidebar.' },
      { type: 'change', text: 'Notifications now name the project, building, meter and period range, show the date and time, and open the Bills tab of that meter. No notice appears when 0 periods were added.' },
      { type: 'fix', text: 'Utility Data, electric bills: a held bill is released when the final values add up to the printed charges to the cent. Commodity now shows in Account Info, and Previously Billed moved to Account Info.' },
      { type: 'fix', text: 'Utility Data, held bills now use the plain Save button. Clear now removes all old extraction information, including the save bar and the OCR tab.' }
    ]
  },
  { v: 'v2026.10.20.145', date: '2026-10-20', title: 'Utility Data: electric bill total matches the printed charges',
    items: [
      { type: 'fix', text: 'Utility Data, electric bills: Total Current Charges is now exactly the printed Current Charges; a miscellaneous charge is kept as its own value and no longer added on top.' }
    ]
  },
  { v: 'v2026.10.20.144', date: '2026-10-20', title: 'Utility Data: missing bill days shown as a gap chip',
    items: [
      { type: 'feature', text: "Utility Data: a dashed 'gap' chip with a calendar icon now shows on the building row, the meter button and the Projects list when a meter has missing bill days. Hover shows the missing dates; click opens the Bills tab at the gap. It is not a warning and is not in any warning count." }
    ]
  },
  { v: 'v2026.10.20.143', date: '2026-10-20', title: 'Electric bills read by position and checked to the cent',
    items: [
      { type: 'change', text: 'PDF / OCR page: electric bill charges are now read by their place on the page. They must add up to the printed Subtotal and Current Charges to the cent.' },
      { type: 'fix', text: 'PDF / OCR page: a value that does not add up is held for review, with the reason shown, instead of being guessed.' }
    ]
  },
  { v: 'v2026.10.19.142', date: '2026-10-19', title: 'PDF / OCR page: fewer false total warnings',
    items: [
      { type: 'fix', text: 'PDF / OCR page: a bill whose page proves its total no longer shows the "unusual total" warning.' },
      { type: 'fix', text: 'PDF / OCR page: the OCR text tab no longer shows internal marker lines.' }
    ]
  },
  { v: 'v2026.10.19.141', date: '2026-10-19', title: 'City bills: unclear amounts re-read and checked',
    items: [
      { type: 'change', text: 'PDF / OCR page: when one amount on a City utility bill is unclear, the bill reader now re-reads that single amount from a close-up of the page. It accepts the new reading only when all the amounts add up to the printed page total to the exact cent.' },
      { type: 'fix', text: 'PDF / OCR page: when the page total does not prove the re-read, the reader no longer guesses. It leaves that line empty and marks it for review, with the reason shown.' }
    ]
  },
  { v: 'v2026.10.19.140', date: '2026-10-19', title: 'City of Louisburg bills read by position on the page',
    items: [
      { type: 'change', text: 'PDF / OCR page: the bill reader now reads City of Louisburg bill rows by their place on the page. A misspelled label such as WALER is read as WATER because it sits where WATER sits on every other bill. The Current Bill and Total Amount Due are found under the last row. If the page cannot be matched, the reader uses the text lines as before and the bill shows the reason.' }
    ]
  },
  { v: 'v2026.10.19.139', date: '2026-10-19', title: 'PDF / OCR page: OCR text tab and building buttons',
    items: [
      { type: 'change', text: 'PDF / OCR page: the PDF dock has an OCR text tab that shows the text read from the selected bill. It replaces the Extraction Output panel and the Raw Text button.' },
      { type: 'change', text: 'PDF / OCR page: the bill buttons are grouped by building, then by utility type. Each building shows counts only for that building and type.' },
      { type: 'fix', text: 'PDF / OCR page: the file bar, badge, toast and batch message no longer show period and warning counts for the whole PDF. A held bill now counts as needing review in the review panel.' },
      { type: 'fix', text: 'PDF / OCR page: View PDF opens the PDF / OCR text dock in every mode.' }
    ]
  },
  { v: 'v2026.10.19.138', date: '2026-10-19', title: 'Electric utility bills read more exactly',
    items: [
      { type: 'fix', text: 'PDF / OCR page and Utility Data page: on electric utility bills, Total Current Charges is now the Current Charges amount printed on the bill, never a sum of the charges read.' },
      { type: 'fix', text: 'PDF / OCR page and Utility Data page: on electric utility bills, the billing period end year and Number of Days now come from the meter read dates, and the Customer Charge is read as printed.' }
    ]
  },
  { v: 'v2026.10.19.137', date: '2026-10-19', title: 'Clearer bill warnings and PDF view',
    items: [
      { type: 'change', text: 'Utility Data page: a missing billing period now shows only as the red gap row, not as a warning. The warning banner shows one short line per bill with the reason.' },
      { type: 'change', text: 'PDF / OCR page: the PDF now shows beside the extracted values. The raw extraction output is closed until you open it. View PDF now sits next to Saved Bills.' },
      { type: 'fix', text: 'PDF / OCR page and Utility Data page: on city utility bills, Fuel Adjustment now reads as a credit, and water and stormwater amounts read as printed.' },
      { type: 'fix', text: 'PDF / OCR page and Utility Data page: electric utility bills that print labels and amounts in separate columns now read each charge as printed.' }
    ]
  },
  { v: 'v2026.10.15.136', date: '2026-10-15', title: 'Fewer false usage warnings',
    items: [
      { type: 'fix', text: 'Utility Data page: electric utility bills show fewer false high or low usage warnings. A warning now appears only when usage is at least double or at most half the average for the same month, and only when two or more bills exist for that month. Older bills stored under a different address label now count toward that average.' },
      { type: 'fix', text: 'PDF / OCR page: on shared-account electric bills, the second read now takes a meter row only when the address matches, so a bill no longer takes the meter row of another building.' },
      { type: 'fix', text: 'Utility Data page: a one-digit error in the electric rate is repaired only when the cents match and the printed total agrees. The duplicate implied-rate warning is removed.' }
    ]
  },
  { v: 'v2026.10.15.135', date: '2026-10-15', title: 'City utility bills read as printed',
    items: [
      { type: 'fix', text: 'PDF / OCR page and Utility Data page: city utility bills now read the gas and water line amounts as printed on the bill. A value that cannot be confirmed is held for review instead of being guessed.' }
    ]
  },
  { v: 'v2026.10.15.134', date: '2026-10-15', title: 'Stored bills re-checked against their own PDF page',
    items: [
      { type: 'feature', text: 'Utility Data page: when the site loads, it re-reads each stored bill from its own PDF page. It fixes a value only when the stored value fails a check and the right value is printed on that same page. Anything unclear is left as is and listed.' }
    ]
  },
  { v: 'v2026.10.15.133', date: '2026-10-15', title: 'PDF / OCR page layout and a slimmer sidebar',
    items: [
      { type: 'change', text: 'PDF / OCR page: the billing period buttons and the View PDF, Raw Text and Save Debug buttons now sit above the bill; the extraction output is hidden by default on narrower windows, with a Show/Hide button to open it.' },
      { type: 'change', text: 'Sidebar: on narrower windows it shrinks to icons and opens when you point at it.' }
    ]
  },
  { v: 'v2026.10.15.132', date: '2026-10-15', title: 'Behind the scenes cleanup',
    items: [
      { type: 'change', text: 'Behind the scenes: a test was cleaned up. Nothing changes on the site.' }
    ]
  },
  { v: 'v2026.10.15.131', date: '2026-10-15', title: 'City bill dates and one Data button',
    items: [
      { type: 'fix', text: 'Utility Data / PDF upload: city utility bill dates are read correctly even when the scan garbles a date; a bill whose date cannot be read is held for review instead of getting a wrong date.' },
      { type: 'change', text: 'Sidebar: Backup, Restore, the PDF tools and the CSV exports are now in one Data button, and the Reset Data button is removed.' }
    ]
  },
  { v: 'v2026.10.15.130', date: '2026-10-15', title: 'Utility Data: clearer bill warnings',
    items: [
      { type: 'change', text: 'Utility Data > Bills: each warning now says in plain words which bill it is, what is wrong and what to do about it.' },
      { type: 'fix', text: 'Utility Data > Bills: charges with commas, like 7,398.79, now show in the table and match the warning.' },
      { type: 'fix', text: 'Utility Data > Bills: the text when you hover a row now matches the banner above the table.' },
      { type: 'change', text: 'Utility Data > Bills: the Facilities kW missing warning is removed, because a blank value changes no cost.' }
    ]
  },
  { v: 'v2026.10.15.129', date: '2026-10-15', title: 'Utility Data: Import List fills the Bill file on existing meters',
    items: [
      { type: 'fix', text: 'Utility Data > Import List: a meter that is already in the project now gets its Bill file filled in or updated from the list. Before, these meters were skipped. The preview and the message after import say "Bill file updated".' },
      { type: 'fix', text: 'Utility Data > Import Bills for Many Meters: bills now match their files for meters added earlier, because the Bill file on those meters can be set by Import List.' }
    ]
  },
  { v: 'v2026.10.15.128', date: '2026-10-15', title: 'Utility Data: edit button on bills works again',
    items: [
      { type: 'fix', text: 'Projects > Utility Data: the edit (pencil) button on a bill row now opens Edit Billing Period. Before, it showed "Could not find building" and did not open.' }
    ]
  },
  { v: 'v2026.10.14.127', date: '2026-10-14', title: 'Utility Data: Change history in Edit Billing Period',
    items: [
      { type: 'change', text: 'Utility Data: corrected meter reads no longer show a mark in the bills table. The Edit Billing Period window now lists each change in a Change history section.' }
    ]
  },
  { v: 'v2026.10.14.126', date: '2026-10-14', title: 'Utility Data: missing kWh filled in, original PDF values on hover',
    items: [
      { type: 'fix', text: 'Utility Data: bills whose PDF prints no kWh now get kWh filled from the read difference and multiplier, and corrected reads show their original PDF value on hover.' }
    ]
  },
  { v: 'v2026.10.14.125', date: '2026-10-14', title: 'Utility Data: cleaner warnings and printed read values kept',
    items: [
      { type: 'change', text: 'Utility Data: warning counts now show only bill problems that change usage, cost or dates; meter chips use plain labels; the PDF reader keeps the read difference and kWh printed on the bill.' }
    ]
  },
  { v: 'v2026.10.14.124', date: '2026-10-14', title: 'Misread meter reads are corrected automatically',
    items: [
      { type: 'feature', text: 'Utility Data: misread meter reads from the PDF reader are now corrected automatically when the previous and next bills prove the right value. Corrected cells are shaded, and a banner above the bills table lists each change with the old value and the reason. Values you type yourself are never overwritten.' }
    ]
  },
  { v: 'v2026.10.14.123', date: '2026-10-14', title: 'Security fix for flagged-bill count badges',
    items: [
      { type: 'fix', text: 'Energy Department > Utility Data: security fix for the ⚠ count badges.' }
    ]
  },
  { v: 'v2026.10.14.122', date: '2026-10-14', title: 'Flagged-bill counts on projects, buildings and meters',
    items: [
      { type: 'feature', text: 'Energy Department > Projects sidebar and Utility Data: a ⚠ count now shows how many bills need review for each project, building and meter. Click it to open the first flagged bill.' },
      { type: 'fix', text: 'Typing in a bill\'s Total field no longer shows an error.' }
    ]
  },
  { v: 'v2026.10.14.121', date: '2026-10-14', title: 'Settings windows keep Save and Cancel in view',
    items: [
      { type: 'fix', text: 'Energy Department > Utility Data: Save and Cancel now always show at the bottom of settings windows (Bills Table Settings and others).' },
      { type: 'change', text: 'Energy Department > Utility Data: the flagged-bill banner now lists each flagged bill and its reason without hover.' }
    ]
  },
  { v: 'v2026.10.14.120', date: '2026-10-14', title: 'Measure cost lines and one payback',
    items: [
      { type: 'feature', text: 'Energy Savings: each measure now has cost lines - consultant price, our labor (hours at the Cost Estimate hourly rate), parts, and rebates - with net cost and simple payback. Fan Savings measures start with a "Reprogram BAS for variable speed" labor line. Any old implementation cost or rebate value is moved into these lines automatically.' },
      { type: 'change', text: 'Cost Estimate: shows the measure costs of each project with the Energy Savings totals beside them. Payback is now worked out one way everywhere.' },
      { type: 'change', text: 'Solar calculator: system cost and tax credit now become cost and rebate lines on the measure.' }
    ]
  },
  { v: 'v2026.10.14.119', date: '2026-10-14', title: 'Fan Savings template and fans as their own end use',
    items: [
      { type: 'feature', text: 'ECM templates: new Fan Savings template. Pick Equipment Matrix units. It estimates adding variable speed to constant-speed fans, replacing two-speed motors, and duct static pressure reset. Every input shows where it came from (trend, Equipment Matrix, or default). Savings count in the total only when a unit\'s drive status and size are confirmed. The rest show as "possible".' },
      { type: 'feature', text: 'HVAC Load Estimate: fans are now their own end use, taken from the Equipment Matrix, with no double counting.' },
      { type: 'feature', text: 'Equipment Matrix: new "Has variable speed" setting for each unit. Drives are also found from point names.' },
      { type: 'fix', text: 'BAS Trends: the trend import accepts fan High/Low enable and fan amps, and no longer stops on some files.' },
      { type: 'change', text: 'BAS Trends: the duct static reset, after-hours and supply air reset estimates now use the same fan calculation as the Fan Savings template. Some estimates are lower.' }
    ]
  },
  { v: 'v2026.10.14.118', date: '2026-10-14', title: 'ECM templates and BAS Calc use the measured HVAC Load Estimate',
    items: [
      { type: 'feature', text: 'ECM templates and BAS Calc: existing cooling and heating amounts now fill from each building\'s HVAC Load Estimate, measured from the bills, with the source shown. A value you type stays.' },
      { type: 'feature', text: 'ECM templates: results show yearly savings amounts and a savings value. Add as Measure sends month-by-month amounts that follow the building\'s real cooling and heating pattern. Solar Production can now be added as a measure from the Solar calculator\'s monthly production.' },
      { type: 'change', text: 'HVAC Load Estimate: the split between cooling, heating and other uses comes from the bills when you have them. Rule-of-thumb percentages are used only for annual totals or when you type them, and every number says how it was made. The box is now called "Where these numbers come from".' }
    ]
  },
  { v: 'v2026.10.13.117', date: '2026-10-13', title: 'Quick annual entry, per-building load estimate and demand, one month rule for bills',
    items: [
      { type: 'feature', text: 'HVAC Load Estimate: new annual-usage box. Enter a building\'s annual kWh and Therms for a quick estimate. Baseline bills replace it automatically when present. Each building now keeps its own estimate, with a project total.' },
      { type: 'feature', text: 'HVAC Load Estimate: new demand section with billed kW (each month and total), peak kW and its month, and Facilities kW and the bill that set it.' },
      { type: 'fix', text: 'All pages: every bill now counts in the month that holds most of its service days (one rule for usage, demand and cost). February no longer shows 0 with March doubled. Baselines, budget actuals and scorecard EUI are corrected. Savings totals are unchanged.' },
      { type: 'fix', text: 'BAS Calc: existing cooling and heating kWh now fill from the bills. Setpoint report: baselines now read all included meters.' }
    ]
  },
  { v: 'v2026.10.13.116', date: '2026-10-13', title: 'One shared calculation for fan and duct static savings, sourced energy constants',
    items: [
      { type: 'change', text: 'ECM templates, BAS Trends: fan affinity and duct static reset savings now come from one shared calculation. No estimates changed.' },
      { type: 'change', text: 'Energy conversions now use one set of sourced constants (EIA values for electricity and propane, ENERGY STAR value for district steam). EUI moves by about 0.001.' },
      { type: 'fix', text: 'HVAC Load Estimate > Reverse Analysis > Gas tab: boiler horsepower and steam lb/hr sizes now convert to therms/hour correctly (they were about 10x low).' },
      { type: 'change', text: 'Utility Data: the steam unit is now labelled "thousand lb (Mlb)".' }
    ]
  },
  { v: 'v2026.10.13.115', date: '2026-10-13', title: 'Month rate with several bills is usage-weighted',
    items: [
      { type: 'change', text: 'Project Performance and Meter Performance: when a month has more than one bill, the month\'s rate is now total charges / total usage instead of a plain average of the bills\' rates. No current totals change.' }
    ]
  },
  { v: 'v2026.10.13.114', date: '2026-10-13', title: 'Savings use utility-season rates from the baseline bills',
    items: [
      { type: 'change', text: 'Energy Savings matrix, ECM templates, Energy Graphics, reports: projected savings use utility-season rates from the baseline bills. Evergy: summer Jun 1-Sep 30 per tariff, and a bill that crosses a season is split by days (printed summer and winter lines are used). Gas, propane and water: each month is priced at that baseline rate for that month.' },
      { type: 'change', text: 'Baseline rates are now usage-weighted (total charges divided by total usage). Bills flagged for a usage and charge mismatch are left out and listed next to the rate.' },
      { type: 'fix', text: 'Utility Data: the Baseline pills now match the rate cards. Water, sewer and stormwater rates show in the own unit of the bill.' },
      { type: 'change', text: 'Energy Savings matrix, Energy Graphics, reports: the rates of a measure follow the baseline rates unless you typed them by hand. Every view (matrix, rows, quarters, Energy Graphics, reports) shows the same number.' }
    ]
  },
  { v: 'v2026.10.13.113', date: '2026-10-13', title: 'One rate per season for savings and costs',
    items: [
      { type: 'change', text: 'Energy Savings matrix, ECM templates: projected savings are now priced at each building\'s baseline-period summer (Jun-Sep) and winter (Oct-May) rates, month by month. Gas has summer and winter rates too.' },
      { type: 'fix', text: 'Energy Savings matrix, ECM templates: Louisburg imported measures were refreshed to the baseline rates, and bad saved kW rates were removed.' },
      { type: 'feature', text: 'Rate check: a rate far outside the building\'s baseline or normal bill range now asks before it saves.' },
      { type: 'change', text: 'Pricing Estimator and Cost Estimate: these pages now show cost only. The energy % assumptions and the $ chip are removed, and the footer shows the Energy Savings matrix total.' },
      { type: 'change', text: 'BAS Trends: fault savings are now priced at the energy-only rate, so those dollar amounts are lower.' },
      { type: 'change', text: 'Utility Data: the Baseline Data rate cards now use the same Jun-Sep and Oct-May seasons.' }
    ]
  },
  { v: 'v2026.10.12.112', date: '2026-10-12', title: 'Sync conflict dialog: Keep theirs saves your version',
    items: [
      { type: 'fix', text: 'Sync conflict dialog: when you choose Keep theirs, your own version is now saved in the conflict history (Sync status, Conflict history).' }
    ]
  },
  { v: 'v2026.10.12.111', date: '2026-10-12', title: 'Backup & Restore: safer restores',
    items: [
      { type: 'fix', text: 'Backup & Restore: added checks that keep every field of a record when you restore a backup.' }
    ]
  },
  { v: 'v2026.10.12.110', date: '2026-10-12', title: 'Utility Data: import meters and bills from files',
    items: [
      { type: 'feature', text: 'Utility Data (sidebar page and project tab): Import List now adds meters of any type from a CSV file.' },
      { type: 'feature', text: 'Utility Data (sidebar page and project tab): the new Import Bills button imports several bill files at once and matches each one to its meter. A preview lists any file that cannot be matched.' }
    ]
  },
  { v: 'v2026.10.12.109', date: '2026-10-12', title: 'Add Building and Import List on the project Utility Data tab',
    items: [
      { type: 'fix', text: 'Project Utility Data tab: + Add Building and Import List now show inside the project, with or without buildings, and Import List loads the buildings into that project.' },
      { type: 'fix', text: 'Project Utility Data tab: the tab stays open and shows the building list after you save the first building. Before, it went blank.' },
      { type: 'change', text: 'New Energy Project form: the Project Manager and Field Technician examples now read "e.g. Jane Smith" and "e.g. John Doe".' }
    ]
  },
  { v: 'v2026.10.12.108', date: '2026-10-12', title: 'Projects button and Project Address',
    items: [
      { type: 'fix', text: 'Projects page: the Projects button in the sidebar now opens the Projects list, even when a project is open. Before, it re-opened the last project.' },
      { type: 'change', text: 'Projects page: the New Energy Project form now says "Project Address" instead of "Building Address".' }
    ]
  },
  { v: 'v2026.10.12.107', date: '2026-10-12', title: 'Utility Data: Import List on a new project',
    items: [
      { type: 'fix', text: 'Utility Data: Import List now shows on a project with no buildings yet, next to + Add Building, so you can load a building list into a new project.' }
    ]
  },
  { v: 'v2026.10.12.106', date: '2026-10-12', title: 'Restore from backup: new merge choice',
    items: [
      { type: 'feature', text: 'Restore from backup (in the sidebar) has a new choice: Merge, keep whichever copy is newer. Every value takes the backup value, except a record that was changed on the server after the backup was made.' },
      { type: 'change', text: 'Restore from backup: "Make this backup the server copy" replaces everything again, and now lists the records it overwrites that had a newer server copy.' },
      { type: 'change', text: 'Restore from backup: the wording in the dialog is shorter and plainer.' }
    ]
  },
  { v: 'v2026.10.11.105', date: '2026-10-11', title: 'Cost Estimate audit estimate counts all equipment',
    items: [
      { type: 'fix', text: 'Cost Estimate, audit estimate: the unit count now includes every piece of equipment, such as VRF, air conditioning, plumbing, controls, elevator, heating and plant equipment.' },
      { type: 'change', text: 'Cost Estimate, audit estimate: monitors, detectors and meters are not counted as units. Pricing is unchanged.' }
    ]
  },
  { v: 'v2026.10.11.104', date: '2026-10-11', title: 'Bill Analysis reads each page of a mixed PDF correctly',
    items: [
      { type: 'fix', text: 'Bill Analysis: a PDF that holds bills from more than one utility is now read page by page, and each page is read by the utility it belongs to.' },
      { type: 'fix', text: 'Bill Analysis: pages for other gas companies are now read with the gas checks, and a continuation page is no longer dropped.' },
      { type: 'change', text: 'Bill Analysis: scanned pages now get the same extra reading passes for every utility, so a poor scan is retried the same way each time.' }
    ]
  },
  { v: 'v2026.10.09.103', date: '2026-10-09', title: 'Bill Analysis sum check uses one shared rule',
    items: [
      { type: 'fix', text: 'Bill Analysis, electric bills: the sum check, the sum pills and the sum banner now add up the same charge lines from one shared rule, so they always agree on whether a bill adds up.' }
    ]
  },
  { v: 'v2026.10.09.102', date: '2026-10-09', title: 'Bill Analysis number and date fixes',
    items: [
      { type: 'fix', text: 'Bill Analysis: the total cost and usage of a bill are now saved as numbers, so a value with a thousands comma is no longer kept as text.' },
      { type: 'fix', text: 'Bill Analysis: a real zero for usage or cost is now kept as zero and is no longer shown as blank.' },
      { type: 'fix', text: 'Bill Analysis and Utility Data: billing dates in the form year-month-day are now read as local dates, so a bill no longer lands in the wrong month.' },
      { type: 'fix', text: 'Utility Data: the duplicate-bill check now treats a number saved as text and the same number saved as a number as one value.' }
    ]
  },
  { v: 'v2026.10.09.101', date: '2026-10-09', title: 'Bill Analysis sum check fix',
    items: [
      { type: 'fix', text: 'Bill Analysis, electric bills: the sum check now counts the same charge lines as the sum pills and the sum banner, so a bill that adds up is no longer flagged as a mismatch.' }
    ]
  },
  { v: 'v2026.10.09.100', date: '2026-10-09', title: 'Bill Analysis reading fixes',
    items: [
      { type: 'fix', text: 'Bill Analysis, electric bills: charge lines are now read by one shared reader, so a rate with a lost digit is repaired and the commodity is set when the bill is read.' },
      { type: 'fix', text: 'Bill Analysis, sum checks: the sum pills and the sum banner now use the same list of charges for each type of bill, so they always agree.' },
      { type: 'fix', text: 'Bill Analysis, scanned bills: very large pages no longer crash the text reader when a bill is scanned at high detail.' }
    ]
  },
  { v: 'v2026.10.09.99', date: '2026-10-09', title: 'Bill reading and bill matching fixes',
    items: [
      { type: 'fix', text: 'Bill Analysis, electric bills with several meters: meter table numbers that lost a digit or a decimal point are repaired, and a repaired total is checked against the printed charge lines.' },
      { type: 'fix', text: 'Bill Analysis, gas bills: one unreadable charge line is now rebuilt from the printed total, and the sum check runs on every gas bill.' },
      { type: 'fix', text: 'Bill Analysis, saving and importing bills: saving a bill, the duplicate check, bill history and Auto-Assign now use one matching rule, so they agree on which bill belongs to which meter.' }
    ]
  },
  { v: 'v2026.10.09.98', date: '2026-10-09', title: 'Bill reading for city utility and gas supplier bills',
    items: [
      { type: 'fix', text: 'Bill Analysis, city utility bills: each page now checks that its printed lines add up to the printed Current Bill. A page that does not add up is held for review, and a lost decimal point or a misread Stormwater amount is repaired when the repair makes the page add up.' },
      { type: 'fix', text: 'Bill Analysis, gas supplier bills: usage and charges are cross-checked against the printed Sub-Total, lost decimal points are repaired, and a site with a missing address line no longer shifts the sites after it.' },
      { type: 'fix', text: 'Bill Analysis, gas supplier bills: the expected number of sites on an invoice now comes from the gas meters you saved for that customer.' }
    ]
  },
  { v: 'v2026.10.08.97', date: '2026-10-08', title: 'Bill reading fixes',
    items: [
      { type: 'fix', text: 'Bill Analysis, propane: a delivery day is now counted once, so the day counts and monthly figures near a delivery are correct.' },
      { type: 'fix', text: 'Bill Analysis, electric bills: the sum of charges no longer counts a miscellaneous charge twice, and the sales tax on ball field bills now adds up.' },
      { type: 'fix', text: 'Bill Analysis, bill reading: the service address and the service dates are read more reliably, including dates written with a bar.' },
      { type: 'fix', text: 'Bill Analysis, gas supplier bills: totals, scanned sites, account IDs and the sewer charge are read correctly.' }
    ]
  },
  { v: 'v2026.10.08.96', date: '2026-10-08', title: 'Bill PDFs stay next to their values',
    items: [
      { type: 'fix', text: 'PDF / OCR: after a page reload, the bill PDF is still next to the extracted values, and the View PDF button still works. This includes bills from a batch.' },
      { type: 'fix', text: 'PDF / OCR: two bills in one batch no longer share one PDF. Each bill opens its own PDF.' },
      { type: 'fix', text: 'Compacting saved PDFs now keeps every PDF that a saved record still uses. If it cannot read a record, it deletes nothing.' }
    ]
  },
  { v: 'v2026.10.07.95', date: '2026-10-07', title: 'Bill PDF import checks stricter',
    items: [
      { type: 'fix', text: 'Bill PDF import checks account numbers and Off Peak kWh more strictly.' }
    ]
  },
  { v: 'v2026.10.07.94', date: '2026-10-07', title: 'Bill PDF import reads account numbers and Off Peak kWh correctly',
    items: [
      { type: 'fix', text: 'Bill PDF import: when a scanned Evergy bill had a damaged character, the import could drop the first digit of the account number or take the wrong Off Peak kWh. It now reads them correctly. Bills imported before this keep the old values until you import them again.' }
    ]
  },
  { v: 'v2026.10.07.93', date: '2026-10-07', title: 'Internal checks updated',
    items: [
      { type: 'change', text: 'No change to the pages. The automatic checks that run before each release are now more reliable.' }
    ]
  },
  { v: 'v2026.10.07.92', date: '2026-10-07', title: 'Bill import reads the right columns',
    items: [
      { type: 'fix', text: 'Utility Data > meter > Bills > Import more periods via CSV: the bill total, kWh and demand now come from the right columns, even when the file also has columns like Bill ID, Energy Cost or Total Charges.' }
    ]
  },
  { v: 'v2026.10.07.91', date: '2026-10-07', title: 'Names with special characters show correctly',
    items: [
      { type: 'fix', text: 'Names and notes with characters like \' & < > now show the same way on every page.' }
    ]
  },
  { v: 'v2026.10.07.90', date: '2026-10-07', title: 'Quick Start opens after you sign in',
    items: [
      { type: 'fix', text: 'The Quick Start guide no longer opens on top of the sign-in screen. It opens once, after you sign in for the first time.' }
    ]
  },
  { v: 'v2026.10.07.89', date: '2026-10-07', title: 'Clearer restore note',
    items: [
      { type: 'change', text: 'Restore button (bottom of the left sidebar, next to Backup): if an item is in both the backup file and the site, the site now uses the version from the backup. Items you added after the backup stay. Nothing is deleted unless you tick it in the restore results.' }
    ]
  },
  { v: 'v2026.10.07.88', date: '2026-10-07', title: 'Safer restore from backup, quieter update check',
    items: [
      { type: 'fix', text: 'The restore results list now shows file names and messages safely, even when they contain quotation marks.' },
      { type: 'change', text: 'The "Reload to update" bar now checks for a new version only when you open the page or return to the tab, at most once an hour.' },
      { type: 'fix', text: 'Cost Estimate: opening the page no longer saves your table layout, and a phase that goes over its allowance now shows a warning instead of an error.' },
      { type: 'change', text: 'Closing the browser now signs you out. Reloading the page or opening a new tab keeps you signed in.' },
      { type: 'change', text: 'Removed the unused client portal export code.' }
    ]
  },
  { v: 'v2026.10.06.87', date: '2026-10-06', title: 'Zoom and theme stay put, shared changes appear sooner',
    items: [
      { type: 'fix', text: 'Equipment Matrix zoom is now saved only when you change it yourself, so opening the page no longer overwrites your saved zoom.' },
      { type: 'fix', text: 'Your color theme is now kept for each person. Switching to another account no longer changes the theme you chose.' },
      { type: 'fix', text: 'Changes made by the other user now appear without a manual reload, including items created after you opened the page.' }
    ]
  },
  { v: 'v2026.10.06.86', date: '2026-10-06', title: 'Safer saving, separate sign-ins, one source for bill rates',
    items: [
      { type: 'fix', text: 'Projects, Service Agreements and EMS Leads no longer show false sync conflicts when you have not made any edits.' },
      { type: 'fix', text: 'Two people signed in on the same browser now keep separate data. Projects and settings from one person no longer show up for the other.' },
      { type: 'change', text: 'Bill rates in Utility Bills, reports and proposals now come from one shared source, so the same rate shows the same number on every page.' }
    ]
  },
  { v: 'v2026.10.06.85', date: '2026-10-06', title: 'EMS Leads: safer display of lead text',
    items: [
      { type: 'fix', text: 'EMS Leads now shows lead names, notes and imported spreadsheet columns as plain text only, so odd or unsafe text in a lead can no longer change how the page behaves.' },
      { type: 'fix', text: 'The EMS Leads import column picker now handles unusual column names safely, and dollar amounts typed as text show correctly.' }
    ]
  },
  { v: 'v2026.10.06.84', date: '2026-10-06', title: 'Sign-in is now required, and first load is safer',
    items: [
      { type: 'feature', text: 'A bar at the top now tells you when you are signed out, so you always know whether your changes will be shared.' },
      { type: 'change', text: 'You must sign in to use the shared dashboard data. Signing out now fully signs you out of the saved session.' },
      { type: 'fix', text: 'Edits made while signed out are kept and sent to the shared data when you sign in again, under your own account.' },
      { type: 'fix', text: 'The first load of a large shared data set is safer and no longer fails or stalls on big projects.' },
      { type: 'change', text: 'The demo sign-in is turned off on the shared site.' }
    ]
  },
  { v: 'v2026.10.06.83', date: '2026-10-06', title: 'The dashboard now stays awake on its own',
    items: [
      { type: 'fix', text: 'The shared dashboard data no longer goes to sleep after a few quiet days. A small daily check keeps it active, so the site does not go offline again.' }
    ]
  },
  { v: 'v2026.10.06.82', date: '2026-10-06', title: 'EMS Leads now save and sync like the rest of the dashboard',
    items: [
      { type: 'fix', text: 'EMS Leads: your leads now save to the shared dashboard data, so both users see the same list on any browser instead of each browser keeping its own copy.' },
      { type: 'change', text: 'EMS Leads: leads already saved in your browser are moved into the shared list the first time you open the page, and an archived copy is kept.' }
    ]
  },
  { v: 'v2026.10.06.81', date: '2026-10-06', title: 'Constellation gas bills land on the right account',
    items: [
      { type: 'fix', text: 'Utility Data: Constellation gas bills with a damaged or dotted account number are now matched to the correct account and service address, instead of being booked on the first site.' },
      { type: 'fix', text: 'Utility Data: if a Constellation account number cannot be read, the bill is flagged for review and is no longer booked on a site by mistake.' }
    ]
  },
  { v: 'v2026.10.06.80', date: '2026-10-06', title: 'Fewer false bill flags',
    items: [
      { type: 'fix', text: 'Utility Data: the water and sewer "usage does not match charge" flag now compares each bill to its own price per unit, and skips flat and minimum charges, so correct bills are no longer flagged.' },
      { type: 'change', text: 'Utility Data: the banner, the flag pill, the bill badge, the review panel and the data quality score now all count flagged bills the same way.' },
      { type: 'feature', text: 'Utility Data: new bill checks for usage that does not match the charge, and for dollar amounts typed into a row title.' }
    ]
  },
  { v: 'v2026.10.05.79', date: '2026-10-05', title: 'Sync keeps both edits',
    items: [
      { type: 'fix', text: 'Sync: when two people edit at the same time, both changes are kept. A real conflict shows both values so you can choose.' },
      { type: 'change', text: 'Sync status uses plain words.' }
    ]
  },
  { v: 'v2026.10.05.78', date: '2026-10-05', title: 'Backup restore keeps weather data',
    items: [
      { type: 'fix', text: 'Backup restore (Settings page): restoring a backup now keeps weather data, so savings after a restore match the original.' }
    ]
  },
  { v: 'v2026.10.05.77', date: '2026-10-05', title: 'Reports: bills listed under the correct month',
    items: [
      { type: 'fix', text: 'Reports: Appendix D now lists each bill under the same month the savings use. Louisburg Q1 February now shows all 11 baseline-meter bills (5 were listed under March).' },
      { type: 'fix', text: 'Bill Analysis: bill flags, extraction labels, add-month and days-in-month now all use one month rule, so a bill is never dropped or counted in two months.' }
    ]
  },
  { v: 'v2026.10.05.76', date: '2026-10-05', title: 'Create a meter from the Assign window',
    items: [
      { type: 'feature', text: 'PDF / OCR, Assign Bill: you can now create a new meter right in the Assign window when the building has no meter of that type.' }
    ]
  },
  { v: 'v2026.10.05.75', date: '2026-10-05', title: 'Equipment Matrix keeps same-name equipment apart',
    items: [
      { type: 'fix', text: 'Equipment Matrix: equipment with the same name on different controller paths now imports as separate rows instead of being merged into one.' },
      { type: 'fix', text: 'Equipment Matrix: re-importing a CSV that has only one path of a same-name equipment updates only that row. A new path adds a new row. Your edits and added fields stay.' }
    ]
  },
  { v: 'v2026.10.02.74', date: '2026-10-02', title: 'Equipment Matrix re-import and point counts',
    items: [
      { type: 'change', text: 'Equipment Matrix: Re-Import now merges by point name. It never deletes rows and keeps your edits and added fields. A summary shows how many points were added, updated, and unchanged.' },
      { type: 'fix', text: 'Equipment Matrix: the toolbar is now always visible.' },
      { type: 'change', text: 'Equipment Matrix: BAS point totals now count each distinct point once, so totals may change after you re-import CSVs. Older rows are marked "approximate until re-import".' },
      { type: 'fix', text: 'Equipment Matrix: files import in a fixed order, so results are the same every time.' }
    ]
  },
  { v: 'v2026.10.02.73', date: '2026-10-02', title: 'Backup and sync fix',
    items: [
      { type: 'fix', text: 'Backup and sync: backups and server sync no longer include calculated savings values that the app rebuilds on its own, so backup files are smaller and no longer show false changes in the conflict check.' }
    ]
  },
  { v: 'v2026.10.02.72', date: '2026-10-02', title: 'ASHRAE 36 wording',
    items: [
      { type: 'change', text: 'BAS Trends, ECM Calculators, Equipment Matrix and Pricing Estimator: the labels and notes now say ASHRAE 36 instead of GL36, G36 or Guideline 36.' }
    ]
  },
  { v: 'v2026.10.02.71', date: '2026-10-02', title: 'Equipment Matrix combined setpoints, Audit Report setpoint review',
    items: [
      { type: 'fix', text: 'Equipment Matrix: a zone with a single combined temperature setpoint is now checked as its own setpoint instead of showing No Data.' },
      { type: 'fix', text: 'Audit Report, Setpoint Programming Review: buildings with no zone setpoint data no longer say Not Scheduled.' }
    ]
  },
  { v: 'v2026.10.02.70', date: '2026-10-02', title: 'Cost Estimate phase amounts, plainer labels',
    items: [
      { type: 'fix', text: 'Cost Estimate: Hardware and Programming phase amounts now price the programming hours on their own as Phase 2, and Phase 1 is the total minus Phase 2, so hardware costs no longer show up in the Programming amount. The grand total does not change.' },
      { type: 'change', text: 'Cost Estimate and report headers: labels now read "per hour" instead of "$/hr" and spell out "IP" in full.' }
    ]
  },
  { v: 'v2026.10.02.69', date: '2026-10-02', title: 'Zone schedules, Cost Estimate hardware toggle, sync controls',
    items: [
      { type: 'feature', text: 'Equipment Matrix Summary drill-down and the Woodland report: each zone now shows its own effective schedule for one day, taken from the WebCTRL export, or a note when the file has none.' },
      { type: 'feature', text: 'Cost Estimate, Full Itemization: a new Include hardware checkbox shows or hides hardware lines and their totals in that view.' },
      { type: 'feature', text: 'Cost Estimate sensor investigation: the role can now be set to PE, and the exported proposal leaves the Garret Hart signature blank.' },
      { type: 'fix', text: 'Sync controls at the top of every page no longer cover page content at any window width.' }
    ]
  },
  { v: 'v2026.10.02.68', date: '2026-10-02', title: 'Cost Estimate: equipment types per building; safer Restore Merge',
    items: [
      { type: 'feature', text: 'Cost Estimate, Cost by Building: each building now lists its equipment types (count, sampled, hours, cost) as sub-rows that add up to the building total.' },
      { type: 'fix', text: 'Restore Merge in Settings: matched leads now keep their existing entries and only empty fields are filled from the backup.' },
      { type: 'fix', text: 'Restore Merge in Settings: text values in a backup are kept as written instead of being converted.' }
    ]
  },
  { v: 'v2026.10.01.67', date: '2026-10-01', title: 'Cost Estimate: Itemized Measures pages fit the page',
    items: [
      { type: 'fix', text: 'Cost Estimate proposal, Itemized Measures pages: long itemized tables no longer run past the page footer, and the closing disclaimer stays above it.' }
    ]
  },
  { v: 'v2026.10.01.66', date: '2026-10-01', title: 'Cost Estimate: building filter totals',
    items: [
      { type: 'fix', text: 'Cost Estimate: with a building filter on, the totals now show the share of the full estimate for those buildings, the same as the timeline and the summary.' },
      { type: 'change', text: 'Cost Estimate: a note under the totals says that Export to Excel includes all buildings, even when a building filter is on.' }
    ]
  },
  { v: 'v2026.10.01.65', date: '2026-10-01', title: 'Sync buttons no longer cover page content',
    items: [
      { type: 'fix', text: 'Sync status and unsynced-changes buttons no longer cover page content on narrow windows. They now sit in one row at the bottom of every page.' }
    ]
  },
  { v: 'v2026.10.01.64', date: '2026-10-01', title: 'Company pricing settings and typed overrides',
    items: [
      { type: 'feature', text: 'Audit Estimate and Cost Estimate: new "Company pricing settings (all projects)" section. It holds the role rates, percentages, tax defaults and default roles, with a reset and a change history. A change applies to every project on the Workbook method.' },
      { type: 'feature', text: 'Audit Estimate: you can type the hours for a role. A reset returns the hours to the calculated value.' },
      { type: 'feature', text: 'Cost Estimate: you can type a part price. A reset returns the price to the calculated value.' }
    ]
  },
  { v: 'v2026.10.01.63', date: '2026-10-01', title: 'Cost Estimate: Export to Excel',
    items: [
      { type: 'feature', text: 'Cost Estimate: new Export to Excel button (Workbook method). It saves one file with a set of sheets for each tier. The values match the totals on the page.' }
    ]
  },
  { v: 'v2026.10.01.62', date: '2026-10-01', title: 'Cost Estimate: one amount per building',
    items: [
      { type: 'fix', text: 'Cost Estimate: in Workbook mode, each building now shows the same amount on the row table, the timeline and the Summary.' }
    ]
  },
  { v: 'v2026.10.01.61', date: '2026-10-01', title: 'Cost Estimate: workbook pricing on proposals and Budget Fit',
    items: [
      { type: 'feature', text: 'Cost Estimate: the "Workbook | Hourly $170" switch is now on the Cost Estimate page. Workbook pricing is the default, so tier totals on existing estimates can change. Choose Hourly $170 to keep the old method.' },
      { type: 'change', text: 'Cost Estimate: proposals print the exact workbook total. Hourly still rounds up to the next $100.' },
      { type: 'change', text: 'Cost Estimate: Budget Fit uses the same total as the footer, and the Compare tab Rec. Total column adds up to the recommended footer total.' },
      { type: 'change', text: 'Cost Estimate: the Rate button is hidden in Workbook mode, because the workbook sets the rate.' }
    ]
  },
  { v: 'v2026.10.01.60', date: '2026-10-01', title: 'Restore from backup has three modes',
    items: [
      { type: 'feature', text: 'Sidebar Restore button: Restore now has three modes. Add missing only (the default), Merge, and Replace. A preview shows what each mode will change before you confirm.' },
      { type: 'change', text: 'Sidebar Restore button: Add missing only never overwrites shared data. It only adds records that are not there yet.' },
      { type: 'change', text: 'Sidebar Restore button: Replace asks for a second confirmation that lists what will be removed.' },
      { type: 'fix', text: 'Sidebar Restore button: keys the server cannot read are skipped and listed in the result, instead of stopping the restore.' }
    ]
  },
  { v: 'v2026.10.01.59', date: '2026-10-01', title: 'Audit Estimate: Workbook pricing switch',
    items: [
      { type: 'feature', text: 'Audit Estimate: new "Workbook | Hourly $170" switch. Workbook pricing is now the default. Prices may change on existing estimates. Choose Hourly to keep the old method.' },
      { type: 'feature', text: 'Audit Estimate: new Export to Excel button downloads the estimate as a workbook.' }
    ]
  },
  { v: 'v2026.10.01.58', date: '2026-10-01', title: 'Cost Estimate: Estimate type menu',
    items: [
      { type: 'feature', text: 'Cost Estimate: new Estimate type menu (BAS Audit, Full Facility Audit, Retrofit). Only the selected type is shown. The choice is saved per project. Projects without retrofit pricing open on BAS Audit.' }
    ]
  },
  { v: 'v2026.10.01.57', date: '2026-10-01', title: 'Cost Estimate: audit sample picked by matching controls',
    items: [
      { type: 'change', text: 'Cost Estimate - Audit Estimate: units to sample are now picked by matching control features from the Equipment Matrix (economizer, fan speed, heating and cooling type, CO2), one per group, instead of a fixed percentage.' },
      { type: 'feature', text: 'Hours Each per equipment type can be changed per project or saved as the company default.' },
      { type: 'feature', text: 'The proposal lists the sampled units.' }
    ]
  },
  { v: 'v2026.10.01.56', date: '2026-10-01', title: 'Cost Estimate: one-page scrolling and aligned audit tables',
    items: [
      { type: 'fix', text: 'Cost Estimate: the whole tab now scrolls as one page (no more stuck scrolling or empty gap), and the Audit Estimate tables are aligned with the rest of the page and sized to their contents.' }
    ]
  },
  { v: 'v2026.10.01.55', date: '2026-10-01', title: 'Cost Estimate: Cost by Building',
    items: [
      { type: 'feature', text: 'Cost Estimate: Audit Estimate now has a Cost by Building table under the BAS and Full Facility audits (hours and cost per building, plus a Project-wide row for review and report).' },
      { type: 'fix', text: 'Cost Estimate: the Audit Estimate section no longer scrolls inside a small box.' }
    ]
  },
  { v: 'v2026.10.01.54', date: '2026-10-01', title: 'Cost Estimate: smaller audit sample, optional Hardware & Installation',
    items: [
      { type: 'change', text: 'Cost Estimate: Audit Estimate now samples about the square root of each equipment count (for example 19 AHUs gives 5, 236 VAVs gives 16). Change it with Sample factor in Edit Assumptions.' },
      { type: 'change', text: 'Cost Estimate: Hardware & Installation is now hidden until you click the Hardware & Install button. The choice is remembered for each project.' }
    ]
  },
  {
    v: 'v2026.09.30.53',
    date: '2026-09-30',
    title: 'Cost Estimate audit hours now sample equipment',
    items: [
      { type: 'change', text: "Cost Estimate: the audit labor tables now sample equipment. The hours cover one unit from each group of units that have the same Equipment Matrix points, plus a small follow-up allowance. The review time and the follow-up percentage can be changed." },
      { type: 'change', text: "Cost Estimate: the Building Automation System Audit is a remote review with no site visit." },
      { type: 'change', text: "Proposals: the proposal now shows the equipment sampled for review." },
      { type: 'fix', text: "Cost Estimate: parts that need no new hardware now show '—' instead of $0." }
    ]
  },
  {
    v: 'v2026.09.30.52',
    date: '2026-09-30',
    title: 'ASHRAE 36 Audit Report tables fit the page',
    items: [
      { type: 'change', text: "ASHRAE 36 Audit Report: tables fit on one page where they can and never run past the page footer; values that are the same for every building print once above the table; clearer client wording (for example 'Reprogram to Standard'); 'Devices to Install' lists each device on its own line." },
      { type: 'fix', text: 'Quarterly reports: the unfinished Net Impact Analysis placeholder lines no longer print.' }
    ]
  },
  {
    v: 'v2026.09.30.51',
    date: '2026-09-30',
    title: 'One billing-period day count',
    items: [
      { type: 'fix', text: "Utility Data and reports: billing-period day counts now use one method everywhere and follow each meter's Inclusive/Exclusive setting (January now counts 31 days, not 32). Woodland reports show '-' where a bill has no day count, and leave it out of the total." }
    ]
  },
  {
    v: 'v2026.09.30.50',
    date: '2026-09-30',
    title: 'Projects open faster',
    items: [
      { type: 'change', text: 'Projects: opening a project with many bills is much faster (Louisburg opens in under a second instead of about six seconds). No numbers change.' }
    ]
  },
  {
    v: 'v2026.09.30.49',
    date: '2026-09-30',
    title: 'Duplicate-meter check no longer changes meters',
    items: [
      { type: 'fix', text: 'Utility Data: the duplicate-meter check no longer runs on every page load and never merges or deletes meters by itself. It runs only when new bills are saved, and only flags an exact duplicate bill (same meter, dates, total and usage, or the same PDF page) or a meter with the same meter number, or the same account, address and rate.' }
    ]
  },
  {
    v: 'v2026.09.30.48',
    date: '2026-09-30',
    title: 'Signed-in users sync automatically',
    items: [
      { type: 'feature', text: 'Sync: signed-in users now sync with the shared database automatically; any local edit replaced by a newer shared copy is kept in the conflict history, with an Export button when it grows large.' }
    ]
  },
  {
    v: 'v2026.09.30.47',
    date: '2026-09-30',
    title: 'PDF / OCR: PDF opens beside the extracted values',
    items: [
      { type: 'feature', text: 'PDF / OCR: the PDF now opens beside the extracted values (Side by side toggle) and shows all pages, opening at the selected billing period page.' },
      { type: 'change', text: 'PDF / OCR: on narrow windows the PDF pins above the values.' }
    ]
  },
  {
    v: 'v2026.09.30.46',
    date: '2026-09-30',
    title: 'PDF / OCR: Louisburg gas charge read from the printed line',
    items: [
      { type: 'fix', text: 'PDF / OCR, City of Louisburg bills: the gas charge now comes from the printed GAS line on the bill. It is never replaced by usage times rate.' },
      { type: 'change', text: 'PDF / OCR, City of Louisburg bills: if the printed GAS line and usage times rate disagree, the bill is held for review.' }
    ]
  },
  {
    v: 'v2026.09.30.45',
    date: '2026-09-30',
    title: 'Utility Data: CSV re-import keeps existing values',
    items: [
      { type: 'fix', text: 'Utility Data > Import Bills CSV: a re-import no longer blanks values that a row leaves empty.' },
      { type: 'change', text: 'Utility Data > Import Bills CSV: to erase a stored value, type ERASE in the cell.' },
      { type: 'change', text: 'Utility Data > Import Bills CSV: the preview shows what each row will do.' }
    ]
  },
  {
    v: 'v2026.09.30.44',
    date: '2026-09-30',
    title: 'Internal test tools updated',
    items: [
      { type: 'change', text: 'Internal test tools updated; no change to the site.' }
    ]
  },
  {
    v: 'v2026.09.30.43',
    date: '2026-09-30',
    title: 'Service Proposal and quarterly reports: prices now add up exactly',
    items: [
      { type: 'fix', text: 'Service Proposal and quarterly reports: every itemized line now multiplies exactly (quantity times price equals the line amount).' },
      { type: 'change', text: 'Service Proposal: tier totals round up to the next $100, and the parts add up to the total.' },
      { type: 'change', text: 'Service Proposal: an annual allowance now shows as a monthly amount.' },
      { type: 'fix', text: 'Quarterly reports: the Contract Projection total equals the sum of its rows on new reports. Reports you already presented keep their printed values.' }
    ]
  },
  {
    v: 'v2026.09.30.42',
    date: '2026-09-30',
    title: 'PDF / OCR: bill extraction keeps running in the background',
    items: [
      { type: 'fix', text: 'PDF / OCR page: bill extraction no longer stalls or times out when the CompanyHub tab is in the background, minimized or covered by other windows.' }
    ]
  },
  {
    v: 'v2026.09.30.41',
    date: '2026-09-30',
    title: 'One HVAC split for the Woodland report, BAS Calc and setpoint options',
    items: [
      { type: 'change', text: 'The Woodland report page 4, the BAS Calc and the setpoint options now use one HVAC split (the lowest 3 months are the baseload), so they show the same cooling and gas-heating numbers.' },
      { type: 'change', text: 'Electric heating that this method cannot separate now says so, and asks you for a value or a saved HVAC Load Estimate.' }
    ]
  },
  {
    v: 'v2026.09.30.40',
    date: '2026-09-30',
    title: 'Bill import and CSV import: gas units convert the same way everywhere',
    items: [
      { type: 'fix', text: 'Bill import and CSV import now convert gas units (CCF, MMBtu, Mcf) to therms one way everywhere, so the same gas usage gives the same therms on every page.' },
      { type: 'fix', text: 'CSV import: a gas column labelled Mcf is now converted to therms instead of being read as therms.' },
      { type: 'fix', text: 'Bill import: a meter multiplier is no longer read as a therm factor.' }
    ]
  },
  {
    v: 'v2026.09.29.39',
    date: '2026-09-29',
    title: 'PDF / OCR: held bills and dashed account numbers',
    items: [
      { type: 'fix', text: 'PDF / OCR: a held bill no longer freezes the upload. Its total now shows "—".' },
      { type: 'fix', text: 'PDF / OCR: a failed upload now clears and shows an "Extraction failed" error.' },
      { type: 'fix', text: 'PDF / OCR: city utility account numbers with two dashes (like NN-NNNNNN-NN) match their meters again.' },
    ],
  },
  {
    v: 'v2026.09.29.38',
    date: '2026-09-29',
    title: 'PDF / OCR: long retries can be cancelled',
    items: [
      { type: 'fix', text: 'PDF / OCR: Cancel now stops a long OCR retry right away.' },
      { type: 'feature', text: 'PDF / OCR: the OCR retry now shows page-by-page progress ("page n of N").' },
      { type: 'fix', text: 'PDF / OCR: the OCR retry now stops when it reaches its time limit.' },
      { type: 'fix', text: 'PDF / OCR: a slow Louisburg crop step is skipped after its first timeout, so bills finish faster.' },
    ],
  },
  {
    v: 'v2026.09.29.37',
    date: '2026-09-29',
    title: 'Reports: savings figures match everywhere',
    items: [
      { type: 'fix', text: 'Reports: savings on the report, the performance tables and the dashboard now come from one calculation, so the same period shows the same figure everywhere.' },
      { type: 'fix', text: 'Reports: an updated report of an already-presented period keeps every figure that was printed on the presented report.' },
      { type: 'change', text: 'Presented periods now open the attached report PDF by default; the updated report is the second choice.' },
    ],
  },
  {
    v: 'v2026.09.29.36',
    date: '2026-09-29',
    title: 'Reports: annual period labels',
    items: [
      { type: 'fix', text: 'Reports: annual reports now say Annual / Year instead of Quarterly; quarterly reports unchanged.' },
    ],
  },
  {
    v: 'v2026.09.29.35',
    date: '2026-09-29',
    title: 'Project Settings: Contract Type',
    items: [
      { type: 'feature', text: 'Project Settings: new Contract Type (Shared savings / Fixed project / No contract). CSC share rows show only for shared-savings projects.' },
    ],
  },
  {
    v: 'v2026.09.29.34',
    date: '2026-09-29',
    title: 'Presented savings: lock the figures shown to the client',
    items: [
      { type: 'feature', text: 'Presented savings: you can now lock the savings figures shown to the client for a period, so later data changes do not alter what was presented.' },
      { type: 'feature', text: 'Presented savings: import Q1 and Q2 figures from a CSV file.' },
      { type: 'change', text: 'Energy Graphics units, commodity dollars, and the dashboard quarters now read from the locked presented figures.' }
    ]
  },
  {
    v: 'v2026.09.29.33',
    date: '2026-09-29',
    title: 'Attach bill PDFs to billing periods',
    items: [
      { type: 'feature', text: 'On the Utility Data bill table, the new "Attach bill PDFs" button lets you attach PDF files to billing periods you already have. For each file, choose the period and the meters (for example all gas meters). Nothing is read from the PDF and no bill numbers change.' },
    ],
  },
  {
    v: 'v2026.09.29.32',
    date: '2026-09-29',
    title: 'Estimate missing period matches the bills around it',
    items: [
      { type: 'fix', text: 'On the Utility Data bill table, "Estimate missing period" now keeps the same decimals as the bills around it.' },
      { type: 'fix', text: 'On the Utility Data bill table, "Estimate missing period" now fills the bill total from the next bill\'s "Previously Billed" amount when the bill prints it.' },
    ],
  },
  {
    v: 'v2026.09.29.31',
    date: '2026-09-29',
    title: 'Bill numbers read the same everywhere',
    items: [
      { type: 'fix', text: 'Utility bill amounts with a trailing comma, such as 2.19, or $2.19, now import as 2.19 instead of being dropped.' },
      { type: 'fix', text: 'Bill imports, Utility Data totals, Energy Graphics setpoints, and the savings extractors now read numbers with one shared routine, so parentheses for negatives and thousands commas give the same value on every page.' },
    ],
  },
  {
    v: 'v2026.09.29.30',
    date: '2026-09-29',
    title: 'BAS Calculator matches the savings workbook',
    items: [
      { type: 'fix', text: 'BAS Calculator now follows the savings workbook: cooling runs May to October, heating November to April, and outside air is netted hour by hour. Cooling and heating savings now match the workbook.' },
      { type: 'fix', text: 'BAS Calculator measure rows now show peak kW as a monthly average, and gas volume in MCF converts to therms correctly.' },
      { type: 'fix', text: 'BAS Calculator now uses 55 degrees for the unoccupied setpoint when the heat source is Both, and all three calculator screens use the same average setpoint.' },
    ],
  },
  {
    v: 'v2026.09.29.29',
    date: '2026-09-29',
    title: 'BAS Trends cost and savings fixes',
    items: [
      { type: 'fix', text: 'BAS Trends fault costs now use your electric rate from the project bills. When there are no electric bills, the panel shows rate unavailable instead of using a guessed rate.' },
      { type: 'fix', text: 'BAS Trends gas savings now use the gas rate from your gas bills instead of a fixed price. The panel says so when no priced gas bills exist.' },
      { type: 'fix', text: 'BAS Trends occupied hours, yearly scaling for short data windows, and month lengths are now calculated from the real data.' },
      { type: 'change', text: 'Each BAS Trends savings estimate now states its equipment assumption, for example 4.9 kW per air handler fan, not measured.' },
    ],
  },
  {
    v: 'v2026.09.29.28',
    date: '2026-09-29',
    title: 'Agreement builder fixes',
    items: [
      { type: 'fix', text: 'Monthly Allowance agreements now work out the minimum monthly spend from the project budget. If there is no budget, the builder asks you to enter one instead of printing a wrong amount.' },
      { type: 'fix', text: 'Profit Sharing agreements now use the CSC share set on the project instead of a fixed 60 percent.' },
      { type: 'fix', text: 'Flat Cost and One-Time Cost agreements now ask you to enter the project total instead of printing a placeholder in the agreement.' },
    ],
  },
  {
    v: 'v2026.09.29.27',
    date: '2026-09-29',
    title: 'Dollar amounts show losses with a minus sign',
    items: [
      { type: 'fix', text: 'Quarterly, Annual, Cumulative and Current reports now show a savings loss with a minus sign (for example -$2,059) instead of printing it as a gain.' },
      { type: 'change', text: 'All report pages and the Budget tab now format dollar amounts the same way, so the same figure reads the same everywhere.' },
    ],
  },
  {
    v: 'v2026.09.28.26',
    date: '2026-09-28',
    title: 'Pricing Estimator and Audit Proposal fixes',
    items: [
      { type: 'fix', text: 'Pricing Estimator now finds your electric usage, so the electric figures no longer come up empty.' },
      { type: 'fix', text: 'Pricing Estimator keeps your saved settings. Only the fields you change are saved, so the other settings follow the defaults.' },
      { type: 'fix', text: 'Pricing Estimator and Audit Proposal now use one unit price and one totals calculation, so the same item shows the same price everywhere.' },
      { type: 'fix', text: 'Audit Proposal now prices only the buildings that have auditable equipment.' },
    ],
  },
  {
    v: 'v2026.09.28.25',
    date: '2026-09-28',
    title: 'ECM Calculators savings fixes',
    items: [
      { type: 'fix', text: 'ECM Calculators: the outside-air and energy-recovery savings now count the heat and cooling the wheel recovers, with the correct energy conversion, so the savings are no longer too low.' },
      { type: 'fix', text: 'ECM Calculators: Add as Measure now saves the average kW for every month, so the demand savings show in every month of the measure.' },
      { type: 'change', text: 'ECM Calculators: the electric rate now uses the energy charge only, taken from the newest 12 months of bills.' },
      { type: 'change', text: 'ECM Calculators: each result now shows its assumptions in plain words under the result.' },
    ],
  },
  {
    v: 'v2026.09.28.24',
    date: '2026-09-28',
    title: 'Client Portal savings fixes',
    items: [
      { type: 'fix', text: 'Client Portal now finds your savings when the project has a numeric id, so the portal no longer shows empty savings for those projects.' },
      { type: 'fix', text: 'Client Portal leaves out meters you excluded from the baseline, so the savings totals match the project.' },
      { type: 'change', text: 'Client Portal progress now compares savings with the project savings target. If no target is set, it shows "No savings target set".' },
      { type: 'fix', text: 'Client Portal keeps months with $0 savings in the chart and the export. The energy units now cover the same months as the dollars.' },
    ],
  },
  {
    v: 'v2026.09.28.23',
    date: '2026-09-28',
    title: 'BAS Calc: heating savings now match the Excel total.',
    items: [
      { type: 'fix', text: 'On the BAS Calc page, heating savings no longer show negative gas therms for a month when the new schedule cuts outside air more. The outside-air heating load is now counted the same way as in the Excel workbook, so the heating total matches Excel.' },
      { type: 'change', text: 'The BAS Calc heating calibration to your bills is now solved more reliably, so the annual heating savings stay in line with the existing heating use.' },
    ],
  },
  {
    v: 'v2026.09.28.22',
    date: '2026-09-28',
    title: 'Behind-the-scenes checks updated. No change to any page.',
    items: [
      { type: 'change', text: 'Internal accuracy checks for Energy Savings and the Woodland report now run cleanly. Nothing changes on screen. Your numbers stay the same.' },
    ],
  },
  {
    v: 'v2026.09.28.21',
    date: '2026-09-28',
    title: 'BAS Calc: Existing Heating kWh is filled from your electric bills.',
    items: [
      { type: 'feature', text: 'On the BAS Calc page, Existing Heating kWh is now filled in from the heating share found in the electric bills, when the bills show one.' },
      { type: 'change', text: 'When the bills do not show a heating share, the field now has a plain-words label saying the value was not found, so you can enter it yourself.' },
    ],
  },
  {
    v: 'v2026.09.28.20',
    date: '2026-09-28',
    title: 'Utility Data: Review Bill Corrections re-checks only changed bills.',
    items: [
      { type: 'fix', text: 'On the Utility Data page, Review Bill Corrections now re-checks only the bills you changed or added after a scan has finished, and keeps the results for the other bills.' },
      { type: 'fix', text: 'The Review Bill Corrections window no longer redraws every fraction of a second, so your clicks are no longer lost.' },
    ],
  },
  {
    v: 'v2026.09.28.19',
    date: '2026-09-28',
    title: 'Projects: New Energy Project creates a customer only when you save.',
    items: [
      { type: 'fix', text: 'On the Projects page, the New Energy Project form now creates a new customer only when you click Save. Typing a customer name and then cancelling no longer leaves a stray customer behind.' },
    ],
  },
  {
    v: 'v2026.09.28.18',
    date: '2026-09-28',
    title: 'Utility Data: Estimate missing period now counts days the same way as your bills.',
    items: [
      { type: 'fix', text: 'On the Utility Data page, Estimate missing period now runs from meter read to meter read and uses the Inclusive or Exclusive day setting you chose, so the day count matches the bills on either side.' },
      { type: 'fix', text: 'The estimated amount is now rounded to the same number of decimals as the neighbouring bills.' },
    ],
  },
  {
    v: 'v2026.09.28.17',
    date: '2026-09-28',
    title: 'The Audit Proposal total price now rounds up to the next $100.',
    items: [
      { type: 'change', text: 'The Audit Proposal now shows its Total Price rounded up to the next $100, in whole dollars.' },
      { type: 'feature', text: 'The Audit Estimate breakdown now has a "Proposal price (rounded up to the next $100)" row under the exact total.' },
    ],
  },
  {
    v: 'v2026.09.25.16',
    date: '2026-09-25',
    title: 'Utility Data now stacks the buildings list above the details on phones instead of squeezing them side by side, and the Energy Graphics, Utility Data, ECM Calculator, and Quarterly and Utility Audit reports spell out Site Energy Use Intensity in full.',
    items: [
      { type: 'fix', text: 'Utility Data now stacks the buildings list above the details on phones instead of squeezing them side by side, and the Energy Graphics, Utility Data, ECM Calculator, and Quarterly and Utility Audit reports spell out Site Energy Use Intensity in full.' },
    ],
  },
  {
    v: 'v2026.09.25.15',
    date: '2026-09-25',
    title: 'Utility Data and the Quarterly report now spell out abbreviated labels in full, the Utility Data page no longer clips content on phones, and the ASHRAE 36 cover-scope test moved into the tools folder.',
    items: [
      { type: 'fix', text: 'Utility Data and the Quarterly report now spell out abbreviated labels in full, the Utility Data page no longer clips content on phones, and the ASHRAE 36 cover-scope test moved into the tools folder.' },
    ],
  },
  {
    v: 'v2026.09.25.14',
    date: '2026-09-25',
    title: 'Utility Data - meter Bills - Estimate missing period rows no longer count as flagged, and the gap-day count and the estimate row\'s day count now always agree.',
    items: [
      { type: 'fix', text: 'Utility Data - meter Bills - Estimate missing period rows no longer count as flagged, and the gap-day count and the estimate row\'s day count now always agree.' },
    ],
  },
  {
    v: 'v2026.09.25.13',
    date: '2026-09-25',
    title: 'Cost Estimate: added an Audit Estimate section with hours and cost for a Building Automation System Audit or a Full Facility Audit, computed from the Equipment Matrix, plus buttons to generate a client-facing Audit Proposal document. Equipment Matrix: fixed equipment type detection so exterior lighting relays, a leak sensor, and a glycol feed system show their real equipment type instead of Other. Bill PDF import: WoodRiver Energy site tabs now show (needs review) whenever a bill has a real missing field, no matter which label the tab shows.',
    items: [
      { type: 'feature', text: 'Cost Estimate: added an Audit Estimate section with hours and cost for a Building Automation System Audit or a Full Facility Audit, computed from the Equipment Matrix, plus buttons to generate a client-facing Audit Proposal document. Equipment Matrix: fixed equipment type detection so exterior lighting relays, a leak sensor, and a glycol feed system show their real equipment type instead of Other. Bill PDF import: WoodRiver Energy site tabs now show (needs review) whenever a bill has a real missing field, no matter which label the tab shows.' },
    ],
  },
  {
    v: 'v2026.09.25.12',
    date: '2026-09-25',
    title: 'BAS Calc: the Effective Schedules Import window no longer stays open when you switch to another tab or open BAS Calc. Projects: the New Energy Project form can now copy field values from another project you pick, with the field labeled Project to copy from. Equipment Matrix: the equipment points panel can be dragged wider to show long values, and it stays at that width after you reload the page.',
    items: [
      { type: 'fix', text: 'BAS Calc: the Effective Schedules Import window no longer stays open when you switch to another tab or open BAS Calc. Projects: the New Energy Project form can now copy field values from another project you pick, with the field labeled Project to copy from. Equipment Matrix: the equipment points panel can be dragged wider to show long values, and it stays at that width after you reload the page.' },
    ],
  },
  {
    v: 'v2026.09.25.11',
    date: '2026-09-25',
    title: 'Utility Data: the meter Bills table\'s Facilities kW backfill now runs on every load instead of once, so it fills every eligible bill even on a browser that ran an older version. Its kW and kWh columns now show your bill\'s own decimal precision instead of always padding to 4 digits.',
    items: [
      { type: 'fix', text: 'Utility Data: the meter Bills table\'s Facilities kW backfill now runs on every load instead of once, so it fills every eligible bill even on a browser that ran an older version. Its kW and kWh columns now show your bill\'s own decimal precision instead of always padding to 4 digits.' },
    ],
  },
  {
    v: 'v2026.09.25.10',
    date: '2026-09-25',
    title: 'Utility Data / Review Bill Corrections now checks the whole open project in one pass, keeps its place if you close the window and come back, and shows PDF corrections together with unusual-looking numbers that need a second look.',
    items: [
      { type: 'feature', text: 'Utility Data / Review Bill Corrections now checks the whole open project in one pass, keeps its place if you close the window and come back, and shows PDF corrections together with unusual-looking numbers that need a second look.' },
    ],
  },
  {
    v: 'v2026.09.25.9',
    date: '2026-09-25',
    title: 'Utility Data: click Estimate missing period on a real bill gap (e.g. Spring Hill High Electric) to fill it with a usage-only estimate from the surrounding bills.',
    items: [
      { type: 'feature', text: 'Utility Data: click Estimate missing period on a real bill gap (e.g. Spring Hill High Electric) to fill it with a usage-only estimate from the surrounding bills.' },
    ],
  },
  {
    v: 'v2026.09.25.8',
    date: '2026-09-25',
    title: 'Utility Data / Review Bill Corrections and WoodRiver Energy PDF review: proposed values now show at printed precision instead of raw floats, plain-language wording replaces OCR jargon, missing account/meter numbers are omitted instead of showing a placeholder, WoodRiver customer-number and MMBtu labels display correctly, every WoodRiver site tab now agrees with the panel\'s own field check, and the bill-PDF-not-found message is now plain text.',
    items: [
      { type: 'fix', text: 'Utility Data / Review Bill Corrections and WoodRiver Energy PDF review: proposed values now show at printed precision instead of raw floats, plain-language wording replaces OCR jargon, missing account/meter numbers are omitted instead of showing a placeholder, WoodRiver customer-number and MMBtu labels display correctly, every WoodRiver site tab now agrees with the panel\'s own field check, and the bill-PDF-not-found message is now plain text.' },
    ],
  },
  {
    v: 'v2026.09.25.7',
    date: '2026-09-25',
    title: 'Quarterly/Annual Savings Report PDF export now produces selectable, searchable text instead of a flat image',
    items: [
      { type: 'fix', text: 'Quarterly/Annual Savings Report PDF export now produces selectable, searchable text instead of a flat image' },
    ],
  },
  {
    v: 'v2026.09.25.6',
    date: '2026-09-25',
    title: 'ASHRAE 36 Audit Report: the cover\'s Sequences to Program and Sensors to Install totals now scale to the buildings you select in the report modal, instead of always showing the full portfolio.',
    items: [
      { type: 'fix', text: 'ASHRAE 36 Audit Report: the cover\'s Sequences to Program and Sensors to Install totals now scale to the buildings you select in the report modal, instead of always showing the full portfolio.' },
    ],
  },
  {
    v: 'v2026.09.25.5',
    date: '2026-09-25',
    title: 'BAS Savings Calc heating fix: correct Excel oracle cell (heating setback, not the cooling ton-hours table it was mismatched to), remove an incorrect outside-air add-back, and default Existing Outside Air Shut Off to Yes as an assumption when no data exists.',
    items: [
      { type: 'fix', text: 'BAS Savings Calc heating fix: correct Excel oracle cell (heating setback, not the cooling ton-hours table it was mismatched to), remove an incorrect outside-air add-back, and default Existing Outside Air Shut Off to Yes as an assumption when no data exists.' },
    ],
  },
  {
    v: 'v2026.09.25.4',
    date: '2026-09-25',
    title: 'Estimate the missing Spring Hill High June 2025 electric bill\'s kWh from the surrounding Evergy bills',
    items: [
      { type: 'fix', text: 'Estimate the missing Spring Hill High June 2025 electric bill\'s kWh from the surrounding Evergy bills' },
    ],
  },
  {
    v: 'v2026.09.25.3',
    date: '2026-09-25',
    title: 'Review Bill Corrections now groups results by meter, shows a live progress bar and summary while it scans, and fixes a false-positive on Kansas Gas Service bills.',
    items: [
      { type: 'fix', text: 'Review Bill Corrections now groups results by meter, shows a live progress bar and summary while it scans, and fixes a false-positive on Kansas Gas Service bills.' },
    ],
  },
  {
    v: 'v2026.09.25.2',
    date: '2026-09-25',
    title: 'BAS Savings Calc: fix heating outside-air double count to match Excel, spell out remaining labels, and label Proposed unoccupied setpoints from company standards',
    items: [
      { type: 'fix', text: 'BAS Savings Calc: fix heating outside-air double count to match Excel, spell out remaining labels, and label Proposed unoccupied setpoints from company standards' },
    ],
  },
  {
    v: 'v2026.09.25.1',
    date: '2026-09-25',
    title: 'Rate-unavailable warning now uses one shared check and is hidden for no-contract projects.',
    items: [
      { type: 'fix', text: 'Rate-unavailable warning now uses one shared check and is hidden for no-contract projects.' },
    ],
  },
  {
    v: 'v2026.09.24.20',
    date: '2026-09-24',
    title: 'Utility Data: new Review Bill Corrections button re-checks saved bills against the corrected bill-reading rules and lets you apply the corrections you tick.',
    items: [
      { type: 'feature', text: 'Utility Data: new Review Bill Corrections button re-checks saved bills against the corrected bill-reading rules and lets you apply the corrections you tick.' },
    ],
  },
  {
    v: 'v2026.09.24.19',
    date: '2026-09-24',
    title: 'Quarterly Report: spelled out the Control Service Company Compensation heading, matched the Total Portfolio Savings Percent to the building row for a zero-bill period, and replaced a false On Track status with a plain No Service Agreement on file label for un-contracted buildings',
    items: [
      { type: 'fix', text: 'Quarterly Report: spelled out the Control Service Company Compensation heading, matched the Total Portfolio Savings Percent to the building row for a zero-bill period, and replaced a false On Track status with a plain No Service Agreement on file label for un-contracted buildings' },
    ],
  },
  {
    v: 'v2026.09.24.18',
    date: '2026-09-24',
    title: 'WoodRiver Energy gas bills: Fuel MMBtu amount and the printed rate',
    items: [
      {
        type: 'fix',
        text: 'On WoodRiver Energy gas bills, each Trigger and Index charge line now shows its Fuel MMBtu amount on the bill.',
      },
      {
        type: 'fix',
        text: 'The Trigger and Index rate now shows the rate printed on the invoice, checked against the Fuel MMBtu amount and the charge. A computed rate shows only when the invoice has no printed rate, and it is labeled "computed". Billed usage stays as printed and does not change.',
      },
    ],
  },
  {
    v: 'v2026.09.24.17',
    date: '2026-09-24',
    title: 'Quarterly Report: column headers, full words, and no-bills status fixed',
    items: [
      {
        type: 'fix',
        text: 'On the Quarterly Report, table column headers no longer break in the middle of a word or run off the edge of the column ("PROJECTED COST", "QUARTER", and "SITE ENERGY USE INTENSITY" all print in full, on their own lines).',
      },
      {
        type: 'fix',
        text: 'Short labels now read as full words: "Square Feet" instead of "Sq Ft", "kWh" and "Gallons" instead of "KWH" and "Gal", and "Savings Percent" instead of a bare "%". The CSC Compensation table now reads "Control Service Company" instead of "CSC".',
      },
      {
        type: 'fix',
        text: 'A quarter with no bills for a building now says "No bills for this period" for that building instead of showing "On Track" with every value at $0.',
      },
      {
        type: 'fix',
        text: 'Generate Report now defaults the Quarterly period to the latest quarter that has bills, instead of always the current calendar quarter, and warns before you generate if any building is missing bills for the quarter you picked.',
      },
    ],
  },
  {
    v: 'v2026.09.24.16',
    date: '2026-09-24',
    title: 'Equipment Matrix: short labels now read as full words',
    items: [
      {
        type: 'fix',
        text: 'On the Equipment Matrix, short labels the app writes itself now read as full words: the breakdown tiles ("AHU / RTU", "DOAS", "MAU", "ERV", "VAV / FPB") now say "Air Handling Unit / Rooftop Unit", "Dedicated Outdoor Air System", "Makeup Air Unit", "Energy Recovery Ventilator", and "Variable Air Volume / Fan Powered Box". Column headers like "SAT Reset Sequence" and "VFD Present" now say "Supply Air Temperature Reset Sequence" and "Variable Frequency Drive Present". "BAS Points" and "BAS Data" now say "Building Automation System Points" and "Building Automation System data". The Equipment Type column also spells out subtypes such as "SZ-RTU" as "Single Zone Rooftop Unit".',
      },
      {
        type: 'fix',
        text: 'Values you imported from your own files (point names, equipment names, equipment type text) are never changed — only labels the app writes itself were spelled out.',
      },
    ],
  },
  {
    v: 'v2026.09.24.15',
    date: '2026-09-24',
    title: 'BAS Savings Calc: Existing Conditions schedule now shows where each value comes from',
    items: [
      {
        type: 'fix',
        text: 'On the BAS Savings Calc, the Existing Conditions Saturday, Sunday, and "Outside Air Shut Off When Unoccupied" fields used to show no label at all, even when they were not real building data. They now show "Default value (not from building data)" when no source exists, the same way the other Existing Conditions fields already did.',
      },
      {
        type: 'fix',
        text: 'When a building has an imported Effective Schedules file, the Existing Conditions Saturday and Sunday hours now read as not scheduled (0 occupied hours), matching what that file actually says, instead of always showing 24 hours occupied with no setback.',
      },
    ],
  },
  {
    v: 'v2026.09.24.14',
    date: '2026-09-24',
    title: 'Bill Analysis: two bill-save fixes',
    items: [
      {
        type: 'fix',
        text: 'When a bill\'s total was held for review (the total on the printed bill did not match the sum of its charges) and you clicked "Save Anyway", the demand cost or energy cost saved with the bill could still carry the bad number that caused the hold, even though the total itself was correct. Saving now uses the reviewed total, not the bad number.',
      },
      {
        type: 'fix',
        text: 'A bill could be saved to a meter that no longer existed. Saving now checks that the meter is still there first; if it is not, the bill is held for you to match by hand, the same way an unmatched bill already works.',
      },
    ],
  },
  {
    v: 'v2026.09.24.13',
    date: '2026-09-24',
    title: 'Equipment Matrix: "Show All Point Columns" opens fast, and more labels are spelled out',
    items: [
      {
        type: 'fix',
        text: 'On the Equipment Matrix Raw View, clicking "Show All Point Columns" on a large building portfolio (JOCO\'s 2,721 equipment rows and 8,259 point columns) froze the page for about half a minute. It now opens in about 1 second. Every point column still shows and is reachable — the fix loads rows in smaller waves as you scroll, the same way the page already did for the row count.',
      },
      {
        type: 'fix',
        text: 'On the Equipment Matrix Summary view, the "Zone Htg Setpoint" and "Zone Clg Setpoint" column headers now read "Zone Heating Setpoint" and "Zone Cooling Setpoint". The building detail table\'s "Htg Setpoint", "Clg Setpoint", and "Damper Posn" headers now read "Heating Setpoint", "Cooling Setpoint", and "Damper Position".',
      },
    ],
  },
  {
    v: 'v2026.09.24.12',
    date: '2026-09-24',
    title: 'Utility Data: the missing-rate warning covers Electric bills too',
    items: [
      {
        type: 'fix',
        text: 'Confirmed the missing-rate warning added in v2026.09.24.9 covers Electric bills, not only Gas and Propane. Also fixed a code comment that wrongly said Water, Sewer, and Stormwater bills have no rate by design — they do carry their own rate, but savings dollars are not yet computed for those three; that is a separate, unfixed gap, not part of this change.',
      },
    ],
  },
  {
    v: 'v2026.09.24.11',
    date: '2026-09-24',
    title: 'Utility Data: fixed a wrong Evergy RkVA rate on one bill type',
    items: [
      {
        type: 'fix',
        text: 'On some Evergy electric bills, the bill reader could read a wrong RkVA per-unit rate (a single misread digit, such as $0.883 instead of the printed $0.663) even though it already flagged that the rate did not match the printed charge. It now corrects the stored rate to match the printed charge when this happens, so the wrong rate no longer feeds savings calculations.',
      },
    ],
  },
  {
    v: 'v2026.09.24.10',
    date: '2026-09-24',
    title: 'Project Baseline: the All Buildings freeze status is now correct',
    items: [
      {
        type: 'fix',
        text: 'On the Project Baseline "All Buildings" table, a building could show "Not Frozen" even after every meter that counts toward its savings numbers had been saved and frozen. The cause: a submeter that is excluded from savings (for example a Water or Sewer meter) and was never meant to be saved on its own was still blocking the Frozen label. The label now looks only at the meters that actually count toward the building\'s numbers, matching the building header\'s own "X of Y meters frozen" count.',
      },
    ],
  },
  {
    v: 'v2026.09.24.9',
    date: '2026-09-24',
    title: 'Utility Data: a missing rate now shows a warning, not a false $0.00',
    items: [
      {
        type: 'fix',
        text: 'On the Utility Data page, a month with a real bill but no usable rate showed savings of $0.00, with no way to tell it apart from a month that truly had zero savings. The Meter Performance table, the Building Performance screen, and the Project Performance screen now show a clear warning that names the month and the missing rate, and leave that month out of the total instead of counting a false $0.00.',
      },
      {
        type: 'fix',
        text: 'Printed reports never show this warning text. A month with a missing rate is now left out of the report table and its total, instead of printing a $0.00 that looks like a real zero.',
      },
    ],
  },
  {
    v: 'v2026.09.24.8',
    date: '2026-09-24',
    title: 'BAS Savings Calc: Existing Cooling kWh now fills in on its own',
    items: [
      {
        type: 'fix',
        text: 'On the BAS Savings Calc, the Existing Cooling kWh field showed "0, Default value" for a building nobody had opened HVAC Load Estimate for and saved, even when the building has its own electric bills. It now fills in from the building\'s own electric bills the same way Existing Heating Gas Therms already does, using the same 3-lowest-month method as the HVAC End-Use Estimate.',
      },
      {
        type: 'fix',
        text: 'Spelled out more short labels on the BAS Savings Calc: "(from UA)" now reads "(from Utility Analysis)", "Cool Adj Factor" and "Heat Adj Factor" now read "Cooling Adjustment Factor" and "Heating Adjustment Factor", the Humidity Setpoint unit now reads "pounds of water per pound of dry air", and the Results table columns now read "Existing Cooling kWh", "New Cooling kWh", "Cooling Saved", "Heating kWh Saved", and "Heating Therms Saved".',
      },
    ],
  },
  {
    v: 'v2026.09.24.7',
    date: '2026-09-24',
    title: 'Fixed two bill-reading bugs: Kansas Gas Service cost and Louisburg bill date',
    items: [
      {
        type: 'fix',
        text: 'Some Kansas Gas Service gas bills with a small minimum charge saved at 100 times the true cost (for example, $34.64 saved as $3,464.00). The bill reader now checks the total against the other charges on the same bill and fixes this on its own.',
      },
      {
        type: 'fix',
        text: 'The City of Louisburg bill reader picked up the wrong date as the Bill Date. It now reads the correct printed Bill Date instead of the Penalty Date.',
      },
    ],
  },
  {
    v: 'v2026.09.24.6',
    date: '2026-09-24',
    title: 'Backup now waits for your data to finish loading first',
    items: [
      {
        type: 'fix',
        text: 'If you clicked Backup right after opening the Energy Department page, the downloaded file could come out with the bills and utility data missing, even though nothing was actually lost. Backup now waits for your data to finish loading before it downloads, so the file always has everything you have saved.',
      },
    ],
  },
  {
    v: 'v2026.09.24.5',
    date: '2026-09-24',
    title: 'Projects can now share a customer, with the utility data staying separate from each project',
    items: [
      {
        type: 'feature',
        text: 'A project now belongs to a Customer. You can add more than one project under the same customer -- for example a second project for one school inside a district -- and pick which of that customer\'s buildings and meters belong to each project. The "Client" box on the project form is now a Customer list: pick an existing customer or type a new name to create one.',
      },
      {
        type: 'feature',
        text: 'Buildings, meters, and bills are now shared across every project under the same customer, instead of copied. Add or edit a bill in one project and it shows up right away in any other project that has picked the same building -- the utility data and each project stay separate on purpose.',
      },
      {
        type: 'fix',
        text: 'Every existing project was set up automatically with its own matching customer, keeping the exact same buildings, meters, and bills it already had. Numbers did not change for any current project.',
      },
    ],
  },
  {
    v: 'v2026.09.24.4',
    date: '2026-09-24',
    title: 'More labels spelled out: BAS Savings Calc, project header, and Site Energy Use Intensity columns',
    items: [
      {
        type: 'fix',
        text: 'The BAS Savings Calc still showed some shortened labels after the last update -- for example "Building SqFt", "Cooling Eff (kW/Ton)", "Gas AFUE", "Electric COP", "Max Tons", "Max MBtu/h", "OA CFM", and "Temp CSV". These now read "Building Square Feet", "Cooling Efficiency (kW per Ton)", "Gas Furnace Efficiency (Annual Fuel Utilization Efficiency)", "Electric Heating Efficiency (Coefficient of Performance)", "Maximum Tons", "Maximum Heating (thousand Btu/h)", "Outside Air Cubic Feet per Minute", and "Temperature CSV". The "default -- not from building data" note under a field now reads "Default value (not from building data)".',
      },
      {
        type: 'fix',
        text: 'The project header and user menu also had shortened text: "SA#" now reads "Service Agreement Number", "Site EUI" now reads "Site Energy Use Intensity", and the user menu\'s department line now reads "Energy Department" in full.',
      },
      {
        type: 'fix',
        text: 'The same "Site EUI" and airflow/efficiency abbreviations (CFM, AFUE, COP) are now spelled out everywhere they appear as a column header or field label site-wide, including the ECM calculator, the building-performance dashboard, and report table headers.',
      },
    ],
  },
  {
    v: 'v2026.09.24.3',
    date: '2026-09-24',
    title: 'Equipment Matrix: the type filter now shows every equipment type',
    items: [
      {
        type: 'fix',
        text: 'On the Equipment Matrix page, the "All Types" filter list was missing five equipment types: Elevator, Security, Life Safety, Variable Refrigerant Flow, and Air Conditioning. The list now shows every type the equipment classifier can produce, so these five can be selected and counted like every other type.',
      },
      {
        type: 'fix',
        text: 'On the Equipment Matrix page, five JOCO points named "Enviromental Index" (a misspelling in the source BAS data) were sorted into the Other category instead of Sensor / Weather, because the point name did not match the correct spelling. The match now accepts this misspelling, so these five points sort correctly. No source data was changed.',
      },
    ],
  },
  {
    v: 'v2026.09.24.2',
    date: '2026-09-24',
    title: 'Equipment Matrix: the Raw View and Audit View now open fast, even on large projects',
    items: [
      {
        type: 'fix',
        text: 'On the Equipment Matrix page, the Raw View and Audit View could take over a minute to open on a large project (thousands of rows of equipment). Both views now open in under two seconds, with no change to what data is shown or how it is classified.',
      },
      {
        type: 'fix',
        text: 'On the Equipment Matrix page, the Summary View footer row was labeled "Page Average" even though the page controls were removed earlier. It is now labeled "Filtered Average" to match the "Total Average" row next to it.',
      },
    ],
  },
  {
    v: 'v2026.09.24.1',
    date: '2026-09-24',
    title: 'Plain-English labels on the BAS Savings Calc and other tables',
    items: [
      {
        type: 'change',
        text: 'The BAS Savings Calc, Set Points, Equipment Matrix, Utility Data, and Energy Savings pages now spell out labels that used to be shortened -- for example "Occupied Cooling Setpoint (°F)" instead of "Cool Occ SP", "Outside Air Shut Off When Unoccupied?" instead of "OA Shut Off", and "Monday–Friday Start/Stop" instead of "M-F On/Off". The Utility Data "Normalized Month" column header and the WoodRiver Energy gas-bill charge labels are fully spelled out too.',
      },
    ],
  },
  {
    v: 'v2026.09.23.27',
    date: '2026-09-23',
    title: 'District Calendar text spacing and a new bulk PDF-attach option',
    items: [
      {
        type: 'fix',
        text: 'District Calendar "Import Calendar" no longer breaks up some words with extra spaces (for example "Certified Off Duty" no longer shows as "Certi fi ed O ff Duty"). Event names now read correctly.',
      },
      {
        type: 'feature',
        text: 'The Utility Data page duplicate-bill bulk action now has an "Attach PDFs Only" option, matching the single-bill option already there. It links the PDF to each matching bill and never changes any other field.',
      },
    ],
  },
  {
    v: 'v2026.09.23.26',
    date: '2026-09-23',
    title: 'WoodRiver Energy gas bills: more usage detail, fewer false flags',
    items: [
      {
        type: 'fix',
        text: 'WoodRiver Energy gas bills on the Utility Data page now show the Special Weather Event usage amount (in MMBtu), not just the dollar amount.',
      },
      {
        type: 'fix',
        text: 'A WoodRiver Energy gas bill that has a correct, billed charge amount no longer shows that charge with no review flag when its own usage number could not be read. The bill is now flagged for a manual check either way, so a missing usage number is never silently hidden next to a charge that looks fully confirmed.',
      },
      {
        type: 'change',
        text: 'WoodRiver Energy gas bill usage checks now read the small "Fuel" usage column printed next to the main usage column, so the check that compares usage times rate against the billed charge is more accurate.',
      },
    ],
  },
  {
    v: 'v2026.09.23.25',
    date: '2026-09-23',
    title: 'HVAC Load Estimation and BAS Savings Calc: clearer, more consistent numbers',
    items: [
      {
        type: 'fix',
        text: 'HVAC Load Estimation setpoint savings (Options A/B/C) now use the same heating baseload method as the rest of the site, so the numbers stay consistent with the HVAC End-Use Estimate and the BAS Savings Calc.',
      },
      {
        type: 'change',
        text: 'The BAS Savings Calc now shows a plain warning at the cooling calibration field and in the results if the cooling kWh you entered is lower than the outside air cooling alone.',
      },
    ],
  },
  {
    v: 'v2026.09.23.24',
    date: '2026-09-23',
    title: 'Bills and Set Points now default to newest first',
    items: [
      {
        type: 'change',
        text: 'The Bills table on the Utility Data tab now lists the newest billing period at the top by default. You can still click the "Norm. Month" column header to switch back to oldest first.',
      },
      {
        type: 'change',
        text: 'The Version pills on the Set Points tab now list the most recently saved version first, right after "Current."',
      },
    ],
  },
  {
    v: 'v2026.09.23.23',
    date: '2026-09-23',
    title: 'District Calendar: Import Calendar now reads school calendar PDFs correctly',
    items: [
      {
        type: 'fix',
        text: 'The District Calendar "Import Calendar" function now reads list-style school calendar PDFs correctly, with each event showing its full name and correct dates.',
      },
    ],
  },
  {
    v: 'v2026.09.23.22',
    date: '2026-09-23',
    title: 'ASHRAE 36 Audit Report: unoccupied setpoints and schedules on the Setpoint Programming Review page',
    items: [
      {
        type: 'feature',
        text: 'The Setpoint Programming Review page now shows unoccupied heating and cooling setpoints next to occupied setpoints, with the ASHRAE 36 reference value beside each one.',
      },
      {
        type: 'feature',
        text: 'The page now shows the existing occupied schedule (Monday through Friday, and Saturday and Sunday) alongside the recommended schedule and setpoints, using the same numbers as the Equipment Matrix Setpoint & Schedule export and the BAS Savings Calc.',
      },
      {
        type: 'fix',
        text: 'The "DEADBAND" column header no longer breaks in the middle of the word, and "Avg" and "Occ" are spelled out as "Average" and "Occupied" throughout the table.',
      },
      {
        type: 'fix',
        text: '"Needs Review" is now "Confirm With Engineer" — plain wording that tells you what to do about a setpoint that differs from the ASHRAE 36 default.',
      },
    ],
  },
  {
    v: 'v2026.09.23.21',
    date: '2026-09-23',
    title: 'Set Points tab: delete all zones, pull zones from the Equipment Matrix, and a fixed point-list import',
    items: [
      {
        type: 'feature',
        text: 'The Set Points tab now has a "Delete All" button that removes every zone row for the building you are viewing, after you confirm the count. Nothing is deleted without that confirm.',
      },
      {
        type: 'feature',
        text: 'A new "Pull from Equipment Matrix" button builds one zone row per zone or piece of equipment (not per BAS point) from the Equipment Matrix, using the same numbers as the Equipment Matrix\'s own Setpoint & Schedule export. Pick the building in the small dialog. Any value the Equipment Matrix does not have shows a "?" instead of a guess. If the building already has saved zones, you are asked to confirm before they are replaced.',
      },
      {
        type: 'fix',
        text: 'Uploading a raw BAS Points List (one row per point, such as "Building Static Pressure" or "Outside Air CFM") to the Set Points tab used to create one zone row per point. The Set Points tab now recognizes that file format and points you to the Equipment Matrix tab and the new "Pull from Equipment Matrix" button instead.',
      },
    ],
  },
  {
    v: 'v2026.09.23.20',
    date: '2026-09-23',
    title: 'PDF / OCR: new Attach PDFs Only mode links a PDF without changing any billing data',
    items: [
      {
        type: 'feature',
        text: 'The PDF / OCR page has a new "Attach PDFs Only" action alongside Save All / Overwrite All / Merge All (and Overwrite / Merge on the single-bill duplicate banner). It links the PDF (and its page range, for a consolidated invoice covering several meters) to a billing period only when that period already exists, and it changes nothing else on the record — no field is filled in or overwritten, and no new billing period or meter is created. A billing period that already has a PDF is left alone and reported as "already had a PDF." A summary screen lists which billing periods were attached, which already had a PDF, and which had no matching billing period.',
      },
    ],
  },
  {
    v: 'v2026.09.23.19',
    date: '2026-09-23',
    title:
      'BAS Savings Calc and HVAC Load Estimation: gas heating share now computed from bills, not a fixed percentage',
    items: [
      {
        type: 'fix',
        text: "The BAS Savings Calc's Existing Heating Gas Therms figure and the HVAC Load Estimation page's Space Heating % of Total Gas default now compute the real heating share from a building's own gas bills (the same 3-lowest-month baseload method already used by the HVAC End-Use Estimate card), instead of always applying a fixed 80% (or 15% for all-electric buildings) rule-of-thumb percentage. The field's hint text shows whether the value was computed from bills or is a rule-of-thumb default (used only when a building has under 6 months of gas bill history).",
      },
      {
        type: 'fix',
        text: 'The BAS Savings Calc’s company-standard unoccupied heating setpoint default (55°F gas/hydronic, 60°F electric, 65°F electric+VRF/heat pump) now reads the same single setpoint default table the Equipment Matrix Setpoint & Schedule Export uses, instead of keeping its own separate copy of the same numbers.',
      },
    ],
  },
  {
    v: 'v2026.09.23.18',
    date: '2026-09-23',
    title:
      'Equipment Matrix, HVAC Load Estimation, and BAS Savings Calc: electric unit heaters now count as electric heat',
    items: [
      {
        type: 'fix',
        text: "The Equipment Matrix now reads a standalone electric unit heater's own BAS points (an Amps or Amperage reading) to classify it as electric heat. Before this fix, unit heaters had no heating-type rule at all, so a building with a real electric unit heater could still show 0% electric heating on the HVAC Load Estimation page.",
      },
      {
        type: 'fix',
        text: "On the HVAC Load Estimation page's Rules of Thumb method, a building with a central gas boiler plus a few electric unit heaters now keeps its gas-dominant Existing Heating Gas Therms estimate. Only a building with electric heat and no gas or hot-water heat at all switches to the lower, DHW/kitchen-only gas estimate.",
      },
      {
        type: 'fix',
        text: 'On the BAS Savings Calc, a mixed gas-and-electric building whose heating load is almost entirely gas no longer shows an unrealistic, uncalibrated Heat Therms Saved number — the calibration now matches the gas figure when there is no meaningful electric heating load to calibrate against.',
      },
      {
        type: 'feature',
        text: 'Added a company-standard unoccupied setpoint default (65°F heat / 85°F cool) for standalone electric heat, matching the existing default for VRF and heat pump equipment.',
      },
    ],
  },
  {
    v: 'v2026.09.23.17',
    date: '2026-09-23',
    title: 'Baseline & BAS Savings Report: fixed Annual kWh column overflow for large buildings',
    items: [
      {
        type: 'fix',
        text: "On the Baseline & BAS Savings Report's Building Baseline Data table, a building with a 7-digit or 8-digit annual kWh total (1,000,000 or more) had its Annual kWh number run past its column and overlap the next column. The column now sizes itself to the actual annual total, so it stays inside its own column at any size.",
      },
    ],
  },
  {
    v: 'v2026.09.23.16',
    date: '2026-09-23',
    title: 'Equipment Matrix: no more page limit; new Meters and Lighting types',
    items: [
      {
        type: 'fix',
        text: 'The Equipment Matrix now shows every row in one scrolling list. It no longer splits rows across pages, so you do not need to click Next to see the rest of a large building.',
      },
      {
        type: 'feature',
        text: 'Added a Meters equipment type, with Electric, Gas, and Water as subtypes. Electric, gas, and water meters that used to show as Other or under Power / Gen now show as Meters.',
      },
      {
        type: 'fix',
        text: 'Lighting rows named with the word "Lights" (for example, parking lot lights or exterior lights) now show as Lighting instead of Other.',
      },
      {
        type: 'fix',
        text: 'Room-level BAS points that only monitor a space (a temperature sensor and setpoints, with no fan, damper, or valve) now show as Monitoring instead of Other.',
      },
    ],
  },
  {
    v: 'v2026.09.23.15',
    date: '2026-09-23',
    title: 'Energy Department: BAS Savings Calc heating source and gas calibration fixes',
    items: [
      {
        type: 'fix',
        text: "The Existing Heating Gas — Therms field in Calibration now fills in from the building's own gas bills as soon as the BAS Savings Calc is opened, without needing to open HVAC Load Estimation first.",
      },
      {
        type: 'fix',
        text: "HVAC Load Estimation's \"Heating % of HVAC kWh (electric heat only)\" default, and the BAS Savings Calc's Heating Source default, now both read the Equipment Matrix's own heating-type classification for the building (gas, electric, or both) instead of a project field that was almost never set.",
      },
      {
        type: 'fix',
        text: "The BAS Savings Calc can now calibrate a gas-heat building's Heat Therms Saved estimate against a real utility figure (Existing Heating Gas — Therms/MCF from UA), fixing a case where that estimate had no way to match reality and could come out far too high.",
      },
    ],
  },
  {
    v: 'v2026.09.23.14',
    date: '2026-09-23',
    title: 'Energy Department: BAS Savings Calc auto-fills Existing/Proposed Conditions and Heating Gas Therms',
    items: [
      {
        type: 'feature',
        text: 'On the Energy Department page, the BAS Savings Calc now fills in the Existing Conditions and New (Proposed) Conditions setpoints and schedule every time you open it, not only when you click "Use Equipment Matrix Data." Existing setpoints and schedule come from Set Points or the Equipment Matrix when available. Proposed setpoints and schedule always fall back to our standard values (70°F occupied heat / 74°F occupied cool, unoccupied setpoints by heating type, school-hours schedule) when no project-specific numbers exist yet. Every filled-in field is labeled with where the number came from.',
      },
      {
        type: 'feature',
        text: "The Existing Heating Gas — Therms field in Calibration now fills in from the project's HVAC Load Estimation (the heating share of the project's gas bills) once that tab has been run.",
      },
      {
        type: 'fix',
        text: "A BAS Savings Calc saved before this update, whose Existing/Proposed Conditions still exactly match the old Excel template's placeholder values, is no longer treated as a real edit that blocks the fields from filling in.",
      },
    ],
  },
  {
    v: 'v2026.09.23.13',
    date: '2026-09-23',
    title: 'Utility Data Bills table: Facilities kW and Facilities kW Cost now read from one source',
    items: [
      {
        type: 'fix',
        text: 'On the Utility Data Bills table, Facilities kW Cost was stored under two different field names, and 5 places that display it (Bills table cost rollups, Set Points, the standard report, the Baseline & BAS Savings Report, and the building-level performance summary) each read only one of the two — so a bill saved through the other path showed Facilities kW Cost as blank or $0 and dropped that dollar amount from the total. All 5 now read through one shared lookup, so every surface agrees.',
      },
      {
        type: 'fix',
        text: 'Fixed a short-history case where the Facilities kW quantity, filled in automatically from a CSV import with fewer than 12 months of bills, could under-report the true 12-month peak demand for the earliest months on the meter (an April-June bill period showed 289.8/289.8/333.0 kW instead of the correct 380.16 kW).',
      },
      {
        type: 'fix',
        text: 'A one-time correction pass fills in Facilities kW and syncs Facilities kW Cost on any Electric bill already saved before this fix, so existing bills self-correct without needing to be re-imported.',
      },
    ],
  },
  {
    v: 'v2026.09.23.12',
    date: '2026-09-23',
    title: 'Utility Data: gas $/Therm rate fix now covers every bill save path',
    items: [
      {
        type: 'fix',
        text: 'The v2026.09.23.10 gas-rate fix corrected 1 of 4 places a gas bill can be saved to the Bills table. The other 3 (auto-assign confirm, multi-bill batch save, and auto-match-to-meter) still stored a $/MMBtu number in the $/Therm field for bills reported in MMBtu (Wood River Energy), 6 to 16 times too high. All 4 save paths now compute the rate the same single way.',
      },
      {
        type: 'fix',
        text: 'A second, one-time correction pass recalculates the $/Therm rate on any MMBtu-reported gas bill still showing the old, too-high value from before this fix — including bills saved in the short window after the first gas-rate fix went out. It never changes a rate you corrected by hand.',
      },
    ],
  },
  {
    v: 'v2026.09.23.11',
    date: '2026-09-23',
    title:
      'BAS Savings Calc: heating-source gas split, corrected VRF curve, rebate toggle, company-standard setpoint defaults',
    items: [
      {
        type: 'fix',
        text: 'Heating Source "4 — Both (Electric + Gas)" was routing 100% of the combined heating load into kWh and always showed 0 gas savings for that heating source. A new "Existing Heating Gas — Therms (from UA)" calibration input (Section D, shown only for Heating Source 4) now splits the load between kWh and gas by the share of gas heating, matching the reference workbook.',
      },
      {
        type: 'fix',
        text: "The VRF heat-pump COP curve used a flat, too-low efficiency value through 32.5°F, then jumped 15°F later than the reference workbook — understating VRF efficiency and overstating heating kWh for any building with a VRF percentage set. Corrected to match the workbook's efficiency curve.",
      },
      {
        type: 'fix',
        text: 'The Evergy rebate estimate no longer floors a negative Peak or Non-Peak savings figure at zero before applying the rebate rate, matching the reference workbook — a negative savings month can now show as a negative rebate line, instead of silently overstating the total.',
      },
      {
        type: 'feature',
        text: 'The Evergy rebate estimate is now hidden by default behind a "Show Evergy Rebate estimate" checkbox (Section E) — it is informational only and was never included in savings totals sent to a measure, but now says so and stays out of sight unless someone opts in.',
      },
      {
        type: 'feature',
        text: 'New "Use Equipment Matrix Data" button pulls averaged existing and proposed setpoints from the building\'s Equipment Matrix rows into Section C with one click, separate from the automatic Set Points autofill that already runs on open.',
      },
      {
        type: 'fix',
        text: "Shipped default setpoints (shown only when no building data exists yet) now follow the company standard — 70°F occupied heat / 74°F occupied cool / 85°F unoccupied cool for every heating source, and unoccupied heat by heating source (55°F gas, 60°F electric, 65°F Both/VRF) — instead of the calculator template's own placeholder values.",
      },
    ],
  },
  {
    v: 'v2026.09.23.10',
    date: '2026-09-23',
    title: 'Utility Data: fixed a wrong gas rate on bills reported in MMBtu',
    items: [
      {
        type: 'fix',
        text: 'On the Utility Data Bills table, gas bills reported in MMBtu (instead of Therms) were storing a $/MMBtu number in the same field every other bill uses for $/Therm, making that rate 6 to 16 times too high. Gas rates on every bill, including these, now compute from the same single usage calculation the rest of the site already uses, so the Bills table, Energy Savings, Report Inputs, and the BAS Savings Calc all show the same correct $/Therm rate.',
      },
    ],
  },
  {
    v: 'v2026.09.23.9',
    date: '2026-09-23',
    title: 'Baseline & BAS Savings Report: month, year, and degree days on the Building Baseline Data table',
    items: [
      {
        type: 'feature',
        text: 'Baseline & BAS Savings Report page 3 (Building Baseline Data table): each row now shows the month AND year (e.g. "Jan 2026"), and 2 new columns, Heating Degree Days and Cooling Degree Days, read from the same weather data as the rest of the report, with a count of how many of the 12 baseline months have degree-day coverage. New Baseline Start, Baseline End, and Baseline Length stats above the table.',
      },
      {
        type: 'fix',
        text: 'Table and column headers spelled out in full ("Metered" and "Electric", not "Meter" and "Elec") with no abbreviations, and re-measured column widths so every header fits with zero text overflow at the dense 12px font floor.',
      },
    ],
  },
  {
    v: 'v2026.09.23.8',
    date: '2026-09-23',
    title: 'Utility Data: Facilities kW fix for CSV-imported electric bills',
    items: [
      {
        type: 'fix',
        text: 'CSV bill import for Electric meters (Utility Data tab) now fills in the Facilities kW quantity when a raw bill CSV leaves that column blank — computed from the meter’s own billed-demand history (12-month rolling peak), never a guessed value. Fixes Facilities kW and Facilities kW Cost showing blank or $0 on the Baseline Data table, Meter Data table, and the Baseline & BAS Savings Report after importing bills from CSV.',
      },
      {
        type: 'fix',
        text: 'CSV import now keeps the Facilities Charge dollar value in sync between its two field names (facilitiesCharge and facKWCost) so Facilities kW Cost always shows the real dollar figure regardless of which name the importing code path used, instead of only the minority of readers that check both names.',
      },
    ],
  },
  {
    v: 'v2026.09.23.7',
    date: '2026-09-23',
    title: 'Equipment Matrix: Import Effective Schedules CSV',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix has a new "Import Effective Schedules CSV" toolbar button that reads a WebCTRL Effective Schedules export, matches each control program to its Equipment Matrix row by building and equipment name, and attaches the occupied start/stop time. Shows how many rows matched and lists every unmatched row so none are silently dropped. The imported schedule appears in the Raw View / Export CSV as "Effective Schedule (Imported)" and fills the Existing Occupied Time/Start/Stop/Sat & Sun columns in the Setpoint & Schedule export instead of "?". The import date is stored and shown, since the source file is a one-day snapshot; weekends still fall back to the calendar default (unoccupied).',
      },
    ],
  },
  {
    v: 'v2026.09.23.6',
    date: '2026-09-23',
    title: 'Equipment Matrix: unoccupied and effective setpoint columns',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix Raw View now shows Unoccupied Heating Setpoint, Unoccupied Cooling Setpoint, Effective Heating Setpoint, Effective Cooling Setpoint, and Setpoint Adjustment (range) right next to the occupied setpoint columns, with spelled-out headers, reading the same BAS Points data as the Setpoint & Schedule export. A missing point still shows "?", never a guessed value.',
      },
      {
        type: 'change',
        text: "Setpoint & Schedule export: the heating-type detection used for the Proposed Unoccupied defaults now also checks for a hot water valve point, an electric or gas heat stage point, and the building's Gas meter presence, in addition to the existing VRF/heat pump and hot-water-supply-temp signals — fewer rows fall back to the generic default.",
      },
      {
        type: 'fix',
        text: 'Equipment Matrix toolbar: the Clear All Data, + Add Row, and Export Setpoints & Schedules buttons no longer build their click handler by pasting the project ID into an onclick string.',
      },
    ],
  },
  {
    v: 'v2026.09.23.5',
    date: '2026-09-23',
    title: 'One rate source for Energy Savings, Report Inputs, and BAS Savings Calc',
    items: [
      {
        type: 'fix',
        text: 'Energy Savings tab measure rates, the Baseline + BAS Savings Report Inputs prefill, and BAS Savings Calc / solar "Apply to Measure" now all read the same seasonal $/kWh, $/kW, and $/Therm rates from the same bills. Fixes gas $/Therm showing $0.00 on the Energy Savings tab for CSV-imported bills, and the Report Inputs dialog prefilling different electric rates than the Energy Savings tab for the same building.',
      },
    ],
  },
  {
    v: 'v2026.09.23.4',
    date: '2026-09-23',
    title: 'BAS Savings Calc: real weather data',
    items: [
      {
        type: 'fix',
        text: 'BAS Savings Calc (Energy Savings Measures, Calc Templates): the Location & Weather Data section now uses the same real Temperature Data and Humidity Data from the BAS Savings Calc Excel template that the workbook itself uses, instead of a synthetic weather generator that never reached hot-climate temperatures above 82.5F and produced no humidity data at all. Also fixes a latent-load unit mismatch (humidity data is in grains of moisture, not a ratio) and a calibration-factor double-count in the cooling/heating savings totals.',
      },
    ],
  },
  {
    v: 'v2026.09.23.3',
    date: '2026-09-23',
    title: 'Baseline & BAS Savings Report: Facilities kW cost breakout',
    items: [
      {
        type: 'feature',
        text: "Baseline & BAS Savings Report and its Excel export: Facilities kW (the utility's 12-month rolling-peak demand ratchet) is now its own usage column, separate from Billed kW. The Annual Electric Cost Reconciliation footnote breaks the electric total into Energy + Billed kW + Facilities kW + Other Charges so every dollar in the total is accounted for.",
      },
    ],
  },
  {
    v: 'v2026.09.23.2',
    date: '2026-09-23',
    title: 'Setpoint and schedule export',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix and BAS Savings Calc: new Setpoint & Schedule export button downloads an .xlsx with the existing and proposed heating/cooling setpoints and schedule for every piece of equipment in a building, ready to hand to a BAS technician.',
      },
    ],
  },
  {
    v: 'v2026.09.23.1',
    date: '2026-09-23',
    title: 'HVAC Load Estimate: autocalculate, Save, and exports',
    items: [
      {
        type: 'feature',
        text: 'HVAC Load Estimate: results now calculate automatically as you edit inputs, with a single Save button and a "Last saved" time. Added Excel, Word, and PDF export. The "Create Savings Measure from HVAC Load" card now computes Options A/B/C from the same setpoint engine as the Baseline + BAS Savings Report, instead of a typed percentage.',
      },
    ],
  },
  {
    v: 'v2026.09.22.882',
    date: '2026-09-22',
    title: 'Baseline & BAS Savings Report wording and layout fixes',
    items: [
      {
        type: 'fix',
        text: 'Baseline & BAS Savings Report: clearer labels (energy-only vs blended cost per kWh, billing days vs calendar days), a stated source for every savings assumption, an explanation of why Options B and C save fewer Therms, filled Average-row rates, and tighter page layout.',
      },
    ],
  },
  {
    v: 'v2026.09.22.881',
    date: '2026-09-22',
    title: 'Utility Data meter-select fix',
    items: [
      {
        type: 'fix',
        text: 'Utility Data: fixed "Meter not found" appearing after switching buildings inside a project’s Utility Data tab, which could make every meter after the first look unselectable until the page was reloaded.',
      },
    ],
  },
  {
    v: 'v2026.09.22.880',
    date: '2026-09-22',
    title: 'BAS Savings Calc autofill fix',
    items: [
      {
        type: 'fix',
        text: 'Energy Savings, BAS Savings Calc: Building SqFt, Heating Source, and Existing Conditions setpoints now autofill from that building’s own records every time the calc opens, instead of only on the very first open.',
      },
    ],
  },
  {
    v: 'v2026.09.22.879',
    date: '2026-09-22',
    title: 'Utility Data > Project Baseline: all-buildings table',
    items: [
      {
        type: 'feature',
        text: "Utility Data > Project Baseline: new All Buildings table lists every building's baseline (kWh, kW total, Therms, total cost, EUI), including buildings not included in savings, with an All Buildings total and an Included in Savings total.",
      },
    ],
  },
  {
    v: 'v2026.09.22.878',
    date: '2026-09-22',
    title: 'Gas rate prefill and kW formatting',
    items: [
      {
        type: 'feature',
        text: "Baseline + BAS Savings Report: gas $/Therm input now fills in automatically from the building's gas bills.",
      },
      {
        type: 'change',
        text: 'Baseline + BAS Savings Report: annual kW values now display with thousands separators for readability.',
      },
    ],
  },
  {
    v: 'v2026.09.22.877',
    date: '2026-09-22',
    title: 'Calc template title color fix',
    items: [
      {
        type: 'fix',
        text: 'Energy Savings: calc template titles are readable again.',
      },
    ],
  },
  {
    v: 'v2026.09.22.876',
    date: '2026-09-22',
    title: 'Baseline + BAS Savings report page fit',
    items: [
      {
        type: 'fix',
        text: 'Baseline + BAS Savings Report: page 3 table fits the page with full column names; page 7 shows the total demand kW saved.',
      },
    ],
  },
  {
    v: 'v2026.09.22.875',
    date: '2026-09-22',
    title: 'Baseline & BAS Savings report fixes',
    items: [
      {
        type: 'fix',
        text: 'Baseline + BAS Savings Report: the annual kW is the total of the monthly billed kW, and the page 3 table fits the page.',
      },
    ],
  },
  {
    v: 'v2026.09.22.874',
    date: '2026-09-22',
    title: 'Consistent baseline numbers everywhere',
    items: [
      {
        type: 'fix',
        text: 'Utility Data, Energy Graphics, header, and Baseline report now use the same baseline kWh, Therms, kW, cost, and EUI for a building.',
      },
    ],
  },
  {
    v: 'v2026.09.22.873',
    date: '2026-09-22',
    title: 'Generate Report, ASHRAE 36 Audit Report, and Utility Data Export',
    items: [
      {
        type: 'feature',
        text: 'Generate Report, ASHRAE 36 Audit Report, and Utility Data Export now feature a checkbox tree — choose the buildings and meters to include in your export.',
      },
    ],
  },
  {
    v: 'v2026.09.22.872',
    date: '2026-09-22',
    title: 'Finalized Baseline & BAS Savings report',
    items: [
      {
        type: 'feature',
        text: 'Baseline & BAS Savings report (Energy Department) is finalized — client-voice narration throughout, a peak-demand and raw-billed baseline table, absolute HVAC cooling kWh and heating therms figures, a 12-month BAS savings grid, and 70/30 shared-savings financials.',
      },
    ],
  },
  {
    v: 'v2026.09.22.871',
    date: '2026-09-22',
    title: 'Fixed gas Normalized tab, baseline, and Site EUI reading as 0',
    items: [
      {
        type: 'fix',
        text: 'Energy Department — Normalized tab, baseline usage, and Site EUI for gas meters now use the same therms reading as the Bills table, so meters billed in naturalGasTherms/MMBtu/CCF show real monthly usage, a real Therms/mo baseline, and a real chart instead of all zeros.',
      },
    ],
  },
  {
    v: 'v2026.09.22.870',
    date: '2026-09-22',
    title: 'Fixed blank gas usage display in Utility Data',
    items: [
      {
        type: 'fix',
        text: 'Utility Data — gas usage now displays for meters whose bills store therms in naturalGasTherms or MMBtu; shown in the billed unit.',
      },
    ],
  },
  {
    v: 'v2026.09.22.869',
    date: '2026-09-22',
    title: 'Fixed gas usage reading as 0 for CSV-imported bills',
    items: [
      {
        type: 'fix',
        text: 'Utility Data / Savings: gas usage now reads from the real bill field (naturalGasTherms/naturalGasMMbtu) instead of only the canonical therms field, so CSV-imported gas bills calculate real usage and savings instead of 0. Future CSV imports also write the canonical field directly.',
      },
    ],
  },
  {
    v: 'v2026.09.22.868',
    date: '2026-09-22',
    title: 'New Woodland Spring Middle baseline & savings report',
    items: [
      {
        type: 'feature',
        text: 'Energy Department: new Woodland Spring Middle School 7-page baseline & savings report — raw utility data, baseline + weather normalization, baseline summary, estimated HVAC heat/cool, BAS savings calc, all-options table, and options charts — exports to PDF, Word, and Excel.',
      },
    ],
  },
  {
    v: 'v2026.09.22.867',
    date: '2026-09-22',
    title: 'Calculators unified into one catalog',
    items: [
      {
        type: 'change',
        text: 'Energy Department: calculators unified into one Energy Savings Calc Templates catalog (BAS, Solar, and all 15 ECM calculators); removed the duplicate ECM Calculators sidebar tab.',
      },
      {
        type: 'feature',
        text: 'BAS Savings Calc now auto-fills from the building you have open.',
      },
      {
        type: 'feature',
        text: 'ECM calculators can now be added as savings measures.',
      },
    ],
  },
  {
    v: 'v2026.09.22.866',
    date: '2026-09-22',
    title: 'Equipment Matrix: fixed point columns hiding each other',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix no longer hides Flow Control/Flow Input points behind the Air Flow column on VAV rows — Flow Control Input now gets its own column.',
      },
      {
        type: 'fix',
        text: 'Supply Fan Enable and Exhaust Fan Enable points now get their own columns instead of being mistaken for fan status points.',
      },
      {
        type: 'fix',
        text: 'Setpoint-limit and CFM-source points are no longer miscategorized into unrelated columns.',
      },
    ],
  },
  {
    v: 'v2026.09.22.865',
    date: '2026-09-22',
    title: 'Woodland Spring Middle baseline + savings report',
    items: [
      {
        type: 'feature',
        text: 'Energy Department now has a 7-page Woodland Spring Middle Baseline + BAS Savings report, with PDF, Word, and 7-tab Excel export.',
      },
    ],
  },
  {
    v: 'v2026.09.22.864',
    date: '2026-09-22',
    title: 'Save All bill upload fixes',
    items: [
      {
        type: 'fix',
        text: 'Save All now saves extracted bills to the correct meter instead of dropping them.',
      },
      {
        type: 'fix',
        text: 'Bills from sites that bill several buildings under one consolidated invoice no longer get falsely flagged as duplicates of each other.',
      },
      {
        type: 'change',
        text: 'A bill that cannot be matched to a meter is now held and marked NEEDS METER instead of being silently skipped, and the duplicate count shown after Save All is now accurate.',
      },
    ],
  },
  {
    v: 'v2026.09.21.863',
    date: '2026-09-21',
    title: 'Equipment Matrix labels, gas rate preview, and Quick Start guide fixes',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix setpoint check now says "ASHRAE 36" instead of "GL36", and the column that shows your current setting is now labeled "Current" instead of "Your Setting".',
      },
      {
        type: 'fix',
        text: 'Gas bill extraction preview now shows the correct $/Therm or $/MMBtu rate for bills billed in MMBtu (such as Wood River Energy) instead of a blank or wrong rate.',
      },
      {
        type: 'fix',
        text: 'Estimated/projected savings for a planned measure now display for projects that do not yet have a signed Service Agreement number. Actual bill-based savings still require a signed Service Agreement, as before.',
      },
      {
        type: 'fix',
        text: 'Quick Start guide overlay on Energy Department no longer blocks dropping a file onto the bill upload zone — dragging a file over the guide now closes it and lets the drop go through.',
      },
    ],
  },
  {
    v: 'v2026.09.21.862',
    date: '2026-09-21',
    title: 'Utility bill CSV import: gas component detail, electric rates, and savings display',
    items: [
      {
        type: 'feature',
        text: 'CSV bill import now captures the Wood River Energy gas bill line-item breakdown, so a gas bill imported from a CSV file shows the same charge detail as one entered from a PDF.',
      },
      {
        type: 'fix',
        text: 'Electric bills imported from a CSV file now show correct $/kWh and $/kW rates everywhere rates are displayed (Bills table, Meter Performance, monthly rate charts). Previously these showed $0 for CSV-imported electric bills.',
      },
      {
        type: 'fix',
        text: 'Estimated/projected savings for a planned measure now display for projects that do not yet have a signed Service Agreement number (Spring Hill, JOCO, Baker). Actual bill-based savings still require a signed Service Agreement, as before.',
      },
    ],
  },
  {
    v: 'v2026.09.21.861',
    date: '2026-09-21',
    title: 'Equipment Matrix: setpoint mapping fix',
    items: [
      {
        type: 'fix',
        text: 'Effective Cooling and Heating Setpoints now map to their own separate points instead of colliding with the Occupied Cooling/Heating Setpoints on the same internal point. A false collision warning that showed on Virtual Zone Temperature is also cleared.',
      },
    ],
  },
  {
    v: 'v2026.09.21.860',
    date: '2026-09-21',
    title: 'Utility bill import: Wood River gas OCR retry improvement',
    items: [
      {
        type: 'fix',
        text: "The importer now retries harder on Wood River Energy gas bills when it can't read a usage value the first time, running higher-resolution and cleaned-up scan passes. A recovered value is only accepted after it passes the importer's own math check.",
      },
    ],
  },
  {
    v: 'v2026.09.21.859',
    date: '2026-09-21',
    title: 'Utility bill import: Wood River gas bill fix',
    items: [
      {
        type: 'fix',
        text: "Fixed a bug where Wood River Energy gas bills with a Special Weather Event line were wrongly flagged as bad data, even though the usage on them was correct. The importer now reads that line's usage amount instead of skipping it.",
      },
      {
        type: 'fix',
        text: "Fixed a false 'mismatched usage' warning on Wood River gas bills where OCR dropped a decimal point in one usage number but the bill's own total already showed the correct value.",
      },
    ],
  },
  {
    v: 'v2026.09.20.858',
    date: '2026-09-20',
    title: 'Energy Graphics tab: HVAC End-Use Estimate card',
    items: [
      {
        type: 'feature',
        text: "Energy Graphics tab: new HVAC End-Use Estimate card shows each building's heating Therms %, cooling kWh %, and cooling-attributable demand, calculated from the 3-lowest-month baseload method.",
      },
      {
        type: 'fix',
        text: 'Fixed a bug where buildings with more than one year of billing history could double-count baseload months, skewing the heating/cooling split for those buildings.',
      },
    ],
  },
  {
    v: 'v2026.09.18.857',
    date: '2026-09-18',
    title: 'Energy Department: Energy Graphics tab export',
    items: [
      {
        type: 'feature',
        text: 'Energy Graphics tab: the Export button now downloads a CSV of the KPI cards and the Annual Summary by Year table.',
      },
    ],
  },
  {
    v: 'v2026.09.18.856',
    date: '2026-09-18',
    title: 'Energy Department: Wood River Energy bill import — gas usage accuracy',
    items: [
      {
        type: 'fix',
        text: 'Wood River Energy natural-gas bill import now captures the MMbtu usage reading more reliably, so meter rates calculate correctly.',
      },
      {
        type: 'fix',
        text: "When a Wood River Energy bill's usage reading looks inconsistent with its own dollar charge and rate, the bill import now flags it for manual review instead of silently accepting a wrong number.",
      },
    ],
  },
  {
    v: 'v2026.09.17.855',
    date: '2026-09-17',
    title: 'Energy Department: Wood River Energy address-collision fix',
    items: [
      {
        type: 'fix',
        text: 'When a Wood River Energy multi-site invoice has two buildings sharing the same street number on different streets (e.g. Spring Hill Elementary and Spring Hill Early Learning Academy, both "300"), a bill for one of them no longer gets stuck at "No match — pick destination" when its building name is otherwise unique.',
      },
    ],
  },
  {
    v: 'v2026.09.17.854',
    date: '2026-09-17',
    title: 'Energy Department: Wood River Energy / Spring Hill multi-site bill matching',
    items: [
      {
        type: 'fix',
        text: 'When you upload a Wood River Energy multi-site invoice, each of the 10 sites on the invoice now shows as its own row in the upload queue instead of all sites merging into one row.',
      },
      {
        type: 'fix',
        text: 'A Wood River Energy invoice now only matches buildings in its own district. If the district cannot be read from the invoice, the bill is held for manual review instead of risking a match to the wrong district.',
      },
      {
        type: 'change',
        text: 'Wood River Energy district detection now also reads invoices where the customer-name column runs together with the invoice-number column.',
      },
    ],
  },
  {
    v: 'v2026.09.17.853',
    date: '2026-09-17',
    title: 'Energy Graphics: baseline period label now shows actual months',
    items: [
      {
        type: 'change',
        text: 'On the Energy Graphics tab, the Baseline Monthly Data — Project Level subtitle now shows the real first and last month of your baseline period (e.g. "May 2025 – April 2026") instead of just the years.',
      },
    ],
  },
  {
    v: 'v2026.09.17.852',
    date: '2026-09-17',
    title: 'Energy Graphics: Year over Year charts no longer double-count baseline months',
    items: [
      {
        type: 'fix',
        text: 'On the Energy Graphics tab, Year over Year charts no longer draw a bar for a month that is still inside your baseline period — those months now show only the dashed baseline line, so a baseline period that runs into the current calendar year no longer looks like non-baseline data.',
      },
    ],
  },
  {
    v: 'v2026.09.17.851',
    date: '2026-09-17',
    title: 'Energy Department: multi-meter bill saving, Wood River Energy field placement, Meters CSV export',
    items: [
      {
        type: 'fix',
        text: 'You can now save every meter from a multi-meter utility bill in one step — the Save-All review panel now opens for these bills.',
      },
      {
        type: 'change',
        text: 'In bill extraction, Invoice Number and Number of Days now appear under Billing Period instead of Charges.',
      },
      {
        type: 'change',
        text: "Export Meters CSV: columns reordered and gas now labeled 'Natural Gas'.",
      },
    ],
  },
  {
    v: 'v2026.09.17.850',
    date: '2026-09-17',
    title: 'Energy Department: batch bill upload no longer splits a meter across rows',
    items: [
      {
        type: 'fix',
        text: 'On the batch bill upload queue, bills for the same meter (like consecutive months from Spring Hill or WRE) now group together correctly even when the OCR-read account number comes out slightly different from month to month. Previously those bills could land in separate rows and get skipped.',
      },
    ],
  },
  {
    v: 'v2026.09.16.849',
    date: '2026-09-16',
    title: 'Energy Department: Buildings/Meters CSV export format corrected',
    items: [
      {
        type: 'fix',
        text: 'Export Buildings (CSV) and Export Meters (CSV) on the Energy Department page now use the corrected final column layout — Buildings export combines City/State/ZIP into one Address column, and Meters export includes a readable Meter Description and moves Meter UUID to the last column.',
      },
      {
        type: 'fix',
        text: 'The Active column in the Meters CSV export now only shows "No" when a meter has been explicitly marked inactive, instead of guessing based on recent bill activity.',
      },
    ],
  },
  {
    v: 'v2026.09.16.848',
    date: '2026-09-16',
    title: 'Energy Department: export Buildings and Meters to CSV',
    items: [
      {
        type: 'feature',
        text: 'New Export Buildings (CSV) and Export Meters (CSV) buttons on the Energy Department page — download every building or every meter across all projects as a spreadsheet, including a unique Meter UUID and whether each meter is currently active.',
      },
      {
        type: 'feature',
        text: 'Buildings now support Building Type, City, and State fields on the Add/Edit Building form, in addition to Address and ZIP.',
      },
    ],
  },
  {
    v: 'v2026.09.16.847',
    date: '2026-09-16',
    title: 'Bill routing: garbled OCR account numbers no longer misroute meters',
    items: [
      {
        type: 'fix',
        text: 'Utility bill routing on the Energy Department page now ignores a garbled or unreadable account number captured from a scanned invoice instead of using it to pick a meter — buildings with more than one meter now correctly flag for manual review instead of silently routing to the wrong meter.',
      },
    ],
  },
  {
    v: 'v2026.09.16.846',
    date: '2026-09-16',
    title: 'Wood River Energy: per-site account numbers now captured on garbled invoices',
    items: [
      {
        type: 'fix',
        text: 'Wood River Energy multi-site gas invoices with poor scan quality now capture an account number for every site instead of leaving it blank — this lets those sites route to the correct building during bill review instead of landing in General.',
      },
    ],
  },
  {
    v: 'v2026.09.16.845',
    date: '2026-09-16',
    title: 'Multi-site bill extraction: fixed cross-site data mixing and Wood River missed sites',
    items: [
      {
        type: 'fix',
        text: 'Constellation gas bills covering multiple sites in one PDF no longer mix up account numbers and totals between neighboring sites — each site now correctly shows its own charges and usage.',
      },
      {
        type: 'fix',
        text: 'Wood River Energy gas bills with 10 sites per invoice no longer silently drop sites during extraction — a new check catches missing sites so they can be re-reviewed instead of vanishing.',
      },
    ],
  },
  {
    v: 'v2026.09.16.844',
    date: '2026-09-16',
    title: 'Quarterly Report: Monthly Savings chart fix',
    items: [
      {
        type: 'fix',
        text: "Quarterly Report: the Monthly Savings chart now correctly shows the selected quarter's result — it no longer falls back to the last 12 months when the quarter has no savings data.",
      },
    ],
  },
  {
    v: 'v2026.09.15.843',
    date: '2026-09-15',
    title: 'Savings now require a Service Agreement',
    items: [
      {
        type: 'change',
        text: 'Savings now show $0 for projects without a Service Agreement number — applied across Meter Performance, Building Performance, the Energy Savings Measures editor, project cards, the pipeline savings node, and PDF reports. Projects with a Service Agreement are unchanged. Pre-contract estimation tools (Solar/BAS/ECM calculators, Cost Estimate pricing, BAS Trends) are unaffected.',
      },
    ],
  },
  {
    v: 'v2026.09.15.842',
    date: '2026-09-15',
    title: 'Report Appendix A: weather table now always matches the narrative',
    items: [
      {
        type: 'fix',
        text: "Report Appendix A weather page: the 'Baseline Period Avg' HDD/CDD figure in the table and the heating/cooling degree day narrative paragraph below it now always read the same numbers. Previously the table could show a different total than the narrative for the same report.",
      },
    ],
  },
  {
    v: 'v2026.09.15.841',
    date: '2026-09-15',
    title: 'Energy Department: OCR debug file auto-download restored',
    items: [
      {
        type: 'fix',
        text: "Energy Department, PDF import: the OCR debug file now auto-downloads again. The manual 'Save Debug' button still works everywhere.",
      },
    ],
  },
  {
    v: 'v2026.09.15.840',
    date: '2026-09-15',
    title: 'Energy Department: Wood River Energy invoice charges no longer silently dropped by OCR glitches',
    items: [
      {
        type: 'fix',
        text: "Energy Department, PDF import: Wood River Energy invoices with a scan glitch that misreads the dollar sign are now read correctly instead of silently dropping that site's charge. Sites whose charge line is too garbled to read normally are now recovered when the dollar amount is still legible, and are flagged for manual review if nothing else on the invoice confirms the number.",
      },
    ],
  },
  {
    v: 'v2026.09.15.839',
    date: '2026-09-15',
    title: 'Energy Department: Wood River Energy invoices auto-match buildings by name',
    items: [
      {
        type: 'feature',
        text: 'Energy Department, PDF import: a Wood River Energy multi-site invoice now auto-matches each site to the correct building by reading its service-address building-name tag (for example "High Schl" or "Mid Sch So"), checked only against buildings in that invoice\'s own district so same-named buildings in other districts are never mixed up. If a site\'s address is ambiguous, it is left for you to assign manually instead of being guessed.',
      },
    ],
  },
  {
    v: 'v2026.09.15.838',
    date: '2026-09-15',
    title: 'Energy Department: four PDF extraction-review fixes',
    items: [
      {
        type: 'fix',
        text: "Energy Department, PDF import: a Wood River Energy multi-site invoice no longer drops a site's usage and charges just because its account number could not be read. That site now saves with a warning you can edit, instead of being discarded.",
      },
      {
        type: 'fix',
        text: "Energy Department, PDF import: after an OCR retry recovers a site's real data, the extraction screen no longer keeps showing that site as unreadable.",
      },
      {
        type: 'feature',
        text: 'Energy Department, PDF import: a new "View PDF" button on the extraction screen opens the source page in the PDF viewer so you can check it while reviewing.',
      },
      {
        type: 'fix',
        text: 'Energy Department, PDF import: clicking Clear now fully resets the multi-building review table instead of leaving old rows on screen.',
      },
    ],
  },
  {
    v: 'v2026.09.15.837',
    date: '2026-09-15',
    title: 'Energy Department: three PDF/OCR extraction fixes',
    items: [
      {
        type: 'fix',
        text: 'Energy Department, PDF import: a rotated or sideways scanned bill that failed to extract on your first try after a hard refresh now gets its automatic re-try at the correct orientation, instead of skipping it.',
      },
      {
        type: 'fix',
        text: 'Energy Department, PDF import: the page no longer freezes while a scanned bill is being processed. Large bills that take longer to prepare are now given up to 60 seconds instead of being dropped early.',
      },
      {
        type: 'change',
        text: 'Energy Department, PDF import: the OCR debug file no longer downloads automatically on the live website. The "Save Debug" button still saves it any time you click it.',
      },
    ],
  },
  {
    v: 'v2026.09.15.836',
    date: '2026-09-15',
    title: 'Energy Department: fixed phantom savings from incomplete post-baseline bills',
    items: [
      {
        type: 'fix',
        text: 'Energy Department: a project with only a stub or genuinely short bill after the baseline period no longer shows fake savings. The dashboard, scorecard, reports, and client portal now all agree and show "No post-baseline data yet" with zero savings until a real full bill comes in.',
      },
      {
        type: 'change',
        text: 'Meter Performance tab: water/sewer bills that are complete but simply straddle a calendar-month boundary still show their table and real savings as before. Only bills that are actually too short to be a full billing cycle are excluded.',
      },
    ],
  },
  {
    v: 'v2026.09.15.835',
    date: '2026-09-15',
    title: 'Energy Department: Bill import — "Confirm & Save" and "Overwrite All" now save right away',
    items: [
      {
        type: 'fix',
        text: 'Energy Department, Bill import / review: clicking "Confirm & Save to This Meter" or "Overwrite All" now saves the bill immediately. Before, these buttons could be silently blocked and tell you to click yellow-dot pills that were not actually on screen.',
      },
    ],
  },
  {
    v: 'v2026.09.14.834',
    date: '2026-09-14',
    title: 'Energy Department: Bill review now flags and can auto-fix charge/quantity mismatches',
    items: [
      {
        type: 'feature',
        text: 'Energy Department, Bill import / review: a charge line that does not match its quantity times rate is now flagged right at that line, not just at the bill total.',
      },
      {
        type: 'feature',
        text: 'Energy Department, Bill import / review: when the bill total confirms the same error is on exactly one line, that line is automatically corrected to the computed value. Auto-corrected values are clearly badged and you can change them back at any time. Values you have entered yourself are never overwritten.',
      },
    ],
  },
  {
    v: 'v2026.09.14.833',
    date: '2026-09-14',
    title: 'Quarterly Report: fixed CSC Compensation 3-Year Total',
    items: [
      {
        type: 'fix',
        text: 'Quarterly Report, Financial Summary / CSC Compensation: the 3-Year Total now applies the contract annual escalation, matching the Multi-Year Projection table. Previously it multiplied the annual figure flat, which understated the 3-year total.',
      },
    ],
  },
  {
    v: 'v2026.09.14.832',
    date: '2026-09-14',
    title: 'Energy Department: Bill import + Meters — fewer false warnings, no more duplicate water meters',
    items: [
      {
        type: 'fix',
        text: 'Energy Department, Bill import: fixed false "rate out of range" warnings on electric bills. The check now adds up all energy charges instead of missing some, so valid bills no longer get flagged by mistake.',
      },
      {
        type: 'fix',
        text: 'Energy Department, Bill import: importing a bill with a blank commodity field no longer creates a duplicate meter. It now matches to the correct existing meter.',
      },
      {
        type: 'fix',
        text: 'Energy Department, Meters: automatically merged existing duplicate Sewer/Stormwater meters at Louisburg where the billing periods did not overlap, so bill history now shows under one meter instead of being split across two.',
      },
    ],
  },
  {
    v: 'v2026.09.14.831',
    date: '2026-09-14',
    title: 'Energy Department: Bill import / review — fixed stuck reviews and a multi-building safety gap',
    items: [
      {
        type: 'fix',
        text: 'Energy Department, Bill import / review: correcting values on a flagged bill now saves properly, with a clear "Save Anyway" button when you want to override the warning.',
      },
      {
        type: 'fix',
        text: 'Energy Department, Bill import / review: the review warning now tells you which billing period and which field need attention, instead of a generic message.',
      },
      {
        type: 'fix',
        text: 'Energy Department, Bill import: re-saving over an existing bill now keeps its PDF attached instead of losing it.',
      },
      {
        type: 'fix',
        text: 'Energy Department, Bill import: multi-building imports now flag questionable bills for review instead of silently overwriting them.',
      },
    ],
  },
  {
    v: 'v2026.09.14.830',
    date: '2026-09-14',
    title: 'Energy Department: Bill import — Louisburg Fuel Adjustment fix',
    items: [
      {
        type: 'fix',
        text: 'Energy Department, Bill import (PDF extraction): Louisburg utility bills where the Fuel Adjustment charge was too small to read now extract automatically instead of stopping for manual review.',
      },
    ],
  },
  {
    v: 'v2026.09.14.829',
    date: '2026-09-14',
    title: 'Energy Department: Meters — Sewer and Stormwater fix',
    items: [
      {
        type: 'fix',
        text: 'Energy Department, Meters: Sewer and Stormwater meters could lose their utility type when edited. The meter editor now lists Sewer and Stormwater directly, and past meters that lost their type are repaired automatically.',
      },
    ],
  },
  {
    v: 'v2026.09.14.828',
    date: '2026-09-14',
    title: 'Quarterly Report: Contract Projection page now matches Financial Summary',
    items: [
      {
        type: 'fix',
        text: 'Quarterly Report, Contract Projection page: the Year-1 projection row and the cumulative-savings chart now include prior completed quarters, so both match the Financial Summary page.',
      },
    ],
  },
  {
    v: 'v2026.09.13.827',
    date: '2026-09-13',
    title: 'Scanned bills rotated 90 degrees now read more reliably',
    items: [
      {
        type: 'fix',
        text: 'Scanned bills rotated 90 degrees: the charges column now reads more reliably, and rotated bills no longer fall back to a generic parser.',
      },
    ],
  },
  {
    v: 'v2026.09.13.826',
    date: '2026-09-13',
    title: 'Equipment Matrix: new "Sequence" view generates Sequences of Operation',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix has a new "Sequence" view -- it generates a Sequence of Operation from your equipment\'s points, formatted to match the master document, with Word and PDF export.',
      },
    ],
  },
  {
    v: 'v2026.09.13.825',
    date: '2026-09-13',
    title: 'Saved Bills: new "Resolve Missing Meters from Roster" tool',
    items: [
      {
        type: 'feature',
        text: 'Saved Bills now has a "Resolve Missing Meters from Roster" button -- it creates the missing meters from your roster (with a review step before anything is created) and assigns the matching bills to them. New meters start excluded from baselines.',
      },
    ],
  },
  {
    v: 'v2026.09.13.824',
    date: '2026-09-13',
    title: 'Louisburg gas bills: fuel-adjustment charge no longer silently dropped',
    items: [
      {
        type: 'fix',
        text: "Louisburg gas bill extraction no longer silently records an unreadable fuel-adjustment charge as $0 -- it now works out the correct value when the rest of the bill is clear, or flags the bill for manual review when it can't.",
      },
    ],
  },
  {
    v: 'v2026.09.13.823',
    date: '2026-09-13',
    title: 'Quarterly report: Appendix B now shows only the reporting quarter',
    items: [
      {
        type: 'change',
        text: "The quarterly report's Appendix B now shows only the reporting quarter, with a compact heating/cooling degree-day chart in place of the monthly tables.",
      },
    ],
  },
  {
    v: 'v2026.09.13.822',
    date: '2026-09-13',
    title: 'Quarterly report now exports to Word',
    items: [
      {
        type: 'feature',
        text: 'The quarterly report now exports to Microsoft Word -- it opens cleanly with fully editable text and the charts as images.',
      },
    ],
  },
  {
    v: 'v2026.09.13.821',
    date: '2026-09-13',
    title: 'Energy Department: rotated scanned bills now extract correctly',
    items: [
      {
        type: 'fix',
        text: 'Scanned bills whose pages are rotated sideways now extract correctly instead of returning no data.',
      },
    ],
  },
  {
    v: 'v2026.09.13.820',
    date: '2026-09-13',
    title: 'Energy Department: Bills tab scrollbar fix',
    items: [
      {
        type: 'fix',
        text: 'Energy Department -> Bills tab: the horizontal scrollbar for the utility bills table now shows right away, instead of only appearing after scrolling all the way to the bottom of the table.',
      },
    ],
  },
  {
    v: 'v2026.09.11.819',
    date: '2026-09-11',
    title:
      'Quarterly Report: CSC Compensation Annualized, usage summary, propane savings, and Maintenance Building exclusion',
    items: [
      {
        type: 'fix',
        text: 'Quarterly Report: the CSC Compensation Annualized figure now shows year-to-date actual savings plus projected Q3/Q4, instead of a misleading full-year estimate.',
      },
      {
        type: 'fix',
        text: 'Quarterly Report: the Quarterly Usage Summary table now compares the quarter against the correct baseline period.',
      },
      {
        type: 'fix',
        text: 'Quarterly Report: propane savings now show up for months with no delivery yet, instead of being left blank.',
      },
      {
        type: 'fix',
        text: 'Quarterly Report: the Maintenance Building is now fully excluded from the report everywhere, not just in some tables.',
      },
    ],
  },
  {
    v: 'v2026.09.10.818',
    date: '2026-09-10',
    title: 'Meter Performance: propane now shows every month',
    items: [
      {
        type: 'fix',
        text: 'Meter Performance now shows every month for propane, including months with no delivery yet (shown with no usage), without affecting savings or other charts.',
      },
    ],
  },
  {
    v: 'v2026.09.10.817',
    date: '2026-09-10',
    title: 'Quarterly Report: Executive Summary defaults, excluded buildings, and letterhead overlap',
    items: [
      {
        type: 'change',
        text: 'Quarterly Report: the Executive Summary page is now included by default when generating a report.',
      },
      {
        type: 'fix',
        text: 'Quarterly Report: buildings you already excluded (like the Maintenance Building) no longer show up pre-checked in the building picker.',
      },
      {
        type: 'change',
        text: 'Quarterly Report: BAS Set Points & Schedules now summarizes one row per building instead of listing every individual zone.',
      },
      {
        type: 'fix',
        text: 'Quarterly Report: Baseline Data table gridlines are now dark navy instead of white, so they are visible.',
      },
      {
        type: 'fix',
        text: 'Quarterly Report: title and summary cards on the Executive Summary and Cover pages no longer overlap the letterhead at the top of the page.',
      },
    ],
  },
  {
    v: 'v2026.09.10.816',
    date: '2026-09-10',
    title: 'Quarterly Report fixes: letterhead, excluded meters, and progress figures',
    items: [
      {
        type: 'fix',
        text: 'Quarterly Report: the logo and letterhead now appear only on the first two pages instead of every page.',
      },
      {
        type: 'fix',
        text: 'Quarterly Report: meters you excluded from a building (like ball fields) no longer show up in the Meter Performance table.',
      },
      {
        type: 'fix',
        text: 'Quarterly Report: contract-progress percentage and the savings-vs-target figures on the cover and board summary now agree, and both are corrected.',
      },
    ],
  },
  {
    v: 'v2026.09.10.815',
    date: '2026-09-10',
    title: 'Propane usage no longer estimated after the last delivery',
    items: [
      {
        type: 'fix',
        text: 'Propane usage is no longer estimated for months after the most recent delivery. Only months with a confirmed delivery show usage and cost, so figures reflect actual deliveries instead of a projection.',
      },
    ],
  },
  {
    v: 'v2026.09.10.814',
    date: '2026-09-10',
    title: 'Performance savings now refresh automatically',
    items: [
      {
        type: 'fix',
        text: 'Performance savings figures now refresh automatically after every update, so you always see the corrected numbers on a normal page refresh instead of an old stored amount.',
      },
    ],
  },
  {
    v: 'v2026.09.10.813',
    date: '2026-09-10',
    title: 'Meter Performance — demand (kW) rate fix',
    items: [
      {
        type: 'fix',
        text: 'Meter Performance now shows the demand (kW) rate on every electric month, including months that previously showed a blank rate.',
      },
      {
        type: 'fix',
        text: 'Corrected the kW-savings amount in performance reports so it always uses the right demand rate instead of falling back to a blank or wrong value.',
      },
    ],
  },
  {
    v: 'v2026.09.10.812',
    date: '2026-09-10',
    title: 'Savings dollar amounts — rounding precision fixes',
    items: [
      {
        type: 'fix',
        text: 'Energy Graphics savings chart hover now shows the exact dollar and cent amount instead of a rounded figure.',
      },
      {
        type: 'fix',
        text: 'Client portal savings totals now add up correctly — fixed a rounding order bug that could shift the total by a few cents.',
      },
    ],
  },
  {
    v: 'v2026.09.10.811',
    date: '2026-09-10',
    title: 'Meter Performance — propane rate fix',
    items: [
      {
        type: 'fix',
        text: 'Meter Performance now shows the propane fuel cost rate ($/Gal) on every savings month, including delivery-spread months that previously showed a blank rate.',
      },
    ],
  },
  {
    v: 'v2026.09.09.810',
    date: '2026-09-09',
    title: 'Bill data — CSV imports and $/kW rate fixes',
    items: [
      {
        type: 'fix',
        text: 'Spreadsheet (CSV) bill imports now fill in every field, including gas usage — a blank-field bug affecting some June 2026 imports and the Edit Billing Period screen is fixed.',
      },
      {
        type: 'fix',
        text: 'The demand ($/kW) rate shown on Energy Graphics now matches the rate on the Bills tab, instead of being calculated against the wrong usage number.',
      },
    ],
  },
  {
    v: 'v2026.09.09.809',
    date: '2026-09-09',
    title: 'Utility Data — meter buttons with an unrecognized type no longer disappear when clicked',
    items: [
      {
        type: 'fix',
        text: 'Utility Data — a meter chip with an unrecognized or blank commodity type (e.g. "Unknown Electric") no longer vanishes or moves after you click it. The show/hide filter now always displays meters of an unrecognized type, and the project lookup behind it no longer flips based on how the page called it.',
      },
    ],
  },
  {
    v: 'v2026.09.09.808',
    date: '2026-09-09',
    title: 'Bill OCR: sideways-scanned bills now get a guaranteed orientation fix attempt',
    items: [
      {
        type: 'fix',
        text: 'PDF bill upload — a scanned bill stored sideways in the file (e.g. some Louisburg water/sewer scans) now always gets its automatic straighten-and-retry attempt, even on a bill that needed a lot of OCR time first. Previously that attempt could be skipped, leaving the bill with zero extracted fields.',
      },
    ],
  },
  {
    v: 'v2026.09.08.807',
    date: '2026-09-08',
    title: 'Performance Report and Building Scorecard: energy figures now match across the board',
    items: [
      {
        type: 'fix',
        text: 'Performance report — the kW Baseline column now matches the savings calculation for every meter.',
      },
      {
        type: 'fix',
        text: 'Building scorecard — buildings that use propane now include it in their Energy Use Intensity and score.',
      },
    ],
  },
  {
    v: 'v2026.09.08.806',
    date: '2026-09-08',
    title: 'Performance Report: Energy Use Intensity now consistent across every quarter',
    items: [
      {
        type: 'fix',
        text: "Quarterly/Annual Performance Report, EUI Trend — Energy Use Intensity (EUI) now uses the full annual baseline instead of just the selected quarter's months, so the same building shows the same baseline EUI no matter which quarter you view. Savings and cost figures are unchanged.",
      },
    ],
  },
  {
    v: 'v2026.09.08.805',
    date: '2026-09-08',
    title: 'Bill Analysis: sideways scanned utility bills now read correctly',
    items: [
      {
        type: 'fix',
        text: 'Bill Analysis (utility bill PDF extraction) — scanned utility bills that came in rotated sideways now extract correctly instead of returning blank fields. Fixes Louisburg USD 416 water/sewer scans and any similar rotated scan.',
      },
    ],
  },
  {
    v: 'v2026.09.07.804',
    date: '2026-09-07',
    title: 'Reports: quarterly report now opens on the cover page',
    items: [
      {
        type: 'fix',
        text: 'Quarterly report now opens on the cover page. The Board Executive Summary section is no longer selected by default, so it no longer displaces the cover as page 1 — it can still be added back from the section picker.',
      },
    ],
  },
  {
    v: 'v2026.09.06.803',
    date: '2026-09-06',
    title: 'PDF / OCR: WoodRiver Energy gas bill reading improved',
    items: [
      {
        type: 'fix',
        text: "PDF / OCR — improved WoodRiver Energy gas bill reading: recovers the billing month on lower-quality scans, keeps the service address clean for meter matching, and removes a false 'rate too high' warning.",
      },
    ],
  },
  {
    v: 'v2026.09.06.802',
    date: '2026-09-06',
    title: 'Utility Data: CSV bill import now accepts the full export field set',
    items: [
      {
        type: 'feature',
        text: 'Utility Data — CSV bill import now accepts the full set of bill fields, so a file exported from the app (with meter reads, rates, demand, and on-peak/off-peak values) imports back complete; the simple date/usage/cost columns still work too.',
      },
    ],
  },
  {
    v: 'v2026.09.06.801',
    date: '2026-09-06',
    title: 'Utility Data: new Audit / Energy Use Intensity report',
    items: [
      {
        type: 'feature',
        text: "Utility Data — new Audit / Energy Use Intensity report: shows each building's annual utility spend and Energy Use Intensity with a whole-project total, and prints or exports to PDF and Word.",
      },
    ],
  },
  {
    v: 'v2026.09.05.800',
    date: '2026-09-05',
    title: 'Utility Data: CSV bill import no longer fails silently',
    items: [
      {
        type: 'fix',
        text: "Utility Data — fixed CSV bill import so it now shows the import preview (and a clear message if a file can't be read) instead of silently doing nothing.",
      },
    ],
  },
  {
    v: 'v2026.09.04.799',
    date: '2026-09-04',
    title: 'Utility Data → Bills: horizontal scroll bar fixed on wide bill tables',
    items: [
      {
        type: 'fix',
        text: 'Utility Data → Bills: the horizontal scroll bar now stays visible on wide bill tables (such as gas meters with flagged periods) instead of hiding below all the rows.',
      },
    ],
  },
  {
    v: 'v2026.09.04.798',
    date: '2026-09-04',
    title: 'PDF / OCR (Bill Import): split-period Evergy bills now auto-resolve their total usage',
    items: [
      {
        type: 'fix',
        text: "PDF / OCR (Bill Import): when a utility splits one bill's usage across rate periods (e.g. a seasonal charge printed in two parts), the total usage now fills in automatically from the bill's own charge lines instead of being flagged for manual review.",
      },
    ],
  },
  {
    v: 'v2026.09.04.797',
    date: '2026-09-04',
    title: 'PDF / OCR (Bill Import): Evergy per-unit rates no longer come back blank',
    items: [
      {
        type: 'fix',
        text: "PDF / OCR (Bill Import): some Evergy bills were saving with a blank on-peak or off-peak $/kWh rate even though the dollar charge and usage were read correctly. The rate is now filled in from the charge and usage when the rate text itself couldn't be read.",
      },
    ],
  },
  {
    v: 'v2026.09.03.796',
    date: '2026-09-03',
    title: 'Bill Import: one save bar, and Save All no longer skips bills',
    items: [
      {
        type: 'feature',
        text: 'Bill Import: the save controls are now one bar at the bottom of the review screen, with Save All, Overwrite All, and Merge All in one place instead of scattered per-bill buttons.',
      },
      {
        type: 'fix',
        text: 'Bill Import: Save All and Overwrite All now save every bill in the batch. Previously some bills could be silently skipped without any warning.',
      },
    ],
  },
  {
    v: 'v2026.09.01.795',
    date: '2026-09-01',
    title: "Bill import: never files a bill to the wrong utility's meter",
    items: [
      {
        type: 'fix',
        text: "Bill import: a bill is never filed to the wrong utility's meter anymore. If a building has no meter for that bill's service (say a gas bill but only an electric meter on file), the bill is shown for you to place instead of being mis-attached.",
      },
      {
        type: 'fix',
        text: 'Bill import: bills on a renumbered account also still match the right meter by its previous account number.',
      },
    ],
  },
  {
    v: 'v2026.09.01.794',
    date: '2026-09-01',
    title: 'Bill import: no billing period dropped from multi-building PDFs',
    items: [
      {
        type: 'fix',
        text: "Bill import (multi-building PDFs): no billing period is dropped anymore. A bill for a building that already has a meter now attaches to it even when the utility changed the account number, and any bill we can't place is shown for you to assign — nothing is skipped silently.",
      },
      {
        type: 'fix',
        text: 'Bill import review panel: a bill assigned to a new meter/building now shows the correct "Will create new meter/building" label and its Save button works, instead of being mislabeled as an unconfirmed match with Save disabled.',
      },
    ],
  },
  {
    v: 'v2026.09.01.793',
    date: '2026-09-01',
    title: 'Bill extraction: mismatch notice now names the specific line',
    items: [
      {
        type: 'fix',
        text: "Bill extraction: when a bill's charges don't add up, the mismatch notice now shows which specific line was misread — the expected charge (usage x rate) versus the amount the scanner read — instead of just a total dollar difference.",
      },
    ],
  },
  {
    v: 'v2026.08.31.792',
    date: '2026-08-31',
    title: 'Energy Department: faster OCR on large scanned utility bills',
    items: [
      {
        type: 'change',
        text: 'Energy Department: large scanned utility bills now extract several times faster (multi-page OCR runs in parallel) — a 10-page bill dropped from about 11 minutes to under 3 minutes.',
      },
    ],
  },
  {
    v: 'v2026.08.31.791',
    date: '2026-08-31',
    title: 'Energy Department: fixed OCR skipping pages on large scanned bills',
    items: [
      {
        type: 'fix',
        text: 'Energy Department: multi-page utility bills now read every page during OCR (was skipping pages on large scanned bills).',
      },
    ],
  },
  {
    v: 'v2026.08.31.790',
    date: '2026-08-31',
    title: 'Utility bill review: fixed a shared-account meter mix-up',
    items: [
      {
        type: 'fix',
        text: 'Utility bill review: bills that share one account number across two meters (for example, a High School and its Ball Fields) now route to the correct meter, and no longer get falsely held for review.',
      },
    ],
  },
  {
    v: 'v2026.08.28.789',
    date: '2026-08-28',
    title: 'PDF / OCR: fixed a false review flag on multi-bill scans',
    items: [
      {
        type: 'fix',
        text: 'PDF / OCR: multi-bill scans that also contain a city utility bill no longer flag every correct bill for review.',
      },
    ],
  },
  {
    v: 'v2026.08.28.788',
    date: '2026-08-28',
    title: 'PDF / OCR: fixed a false mismatch on taxed Evergy bills',
    items: [
      {
        type: 'fix',
        text: 'PDF / OCR: bill totals now include sales tax when checking the math, so taxed Evergy bills show a correct match instead of a false mismatch.',
      },
    ],
  },
  {
    v: 'v2026.08.28.787',
    date: '2026-08-28',
    title: 'PDF / OCR: fixed a long hang when reading certain Evergy bills',
    items: [
      {
        type: 'fix',
        text: 'PDF / OCR: fixed a long hang when reading certain Evergy bills that include a comparative-usage table. These bills now process in under a second instead of taking several minutes.',
      },
    ],
  },
  {
    v: 'v2026.08.28.786',
    date: '2026-08-28',
    title: 'PDF / OCR: fixed false "missing" and "outlier" warnings',
    items: [
      {
        type: 'fix',
        text: 'PDF / OCR: correct Evergy bills no longer show false "missing" or "outlier" warnings when they share an account with another meter or appear in a PDF alongside a city utility bill.',
      },
    ],
  },
  {
    v: 'v2026.08.28.785',
    date: '2026-08-28',
    title: 'PDF / OCR: fixed a sales tax display bug on tax-exempt Evergy bills',
    items: [
      {
        type: 'fix',
        text: 'On the PDF / OCR bill review page, some tax-exempt Evergy bills incorrectly showed the sales tax amount equal to the full bill total. Sales tax now shows correctly (or blank when the account is tax-exempt) instead of the merged total.',
      },
    ],
  },
  {
    v: 'v2026.08.27.784',
    date: '2026-08-27',
    title: 'Bill extraction: correct meter for shared-account bills, ground-truth verified',
    items: [
      {
        type: 'fix',
        text: 'On the bill review page, bills on a shared utility account now attach to the correct meter — for example, the High School Ball Fields bills no longer attach to the High School meter.',
      },
    ],
  },
  {
    v: 'v2026.08.27.783',
    date: '2026-08-27',
    title: 'Bill extraction: bill-to-meter matching restored',
    items: [
      {
        type: 'fix',
        text: 'On the bill review page, corrected a matching issue from the previous update where some utility bills could fail to attach to their meter. Bill-to-meter matching is restored to how it worked before.',
      },
    ],
  },
  {
    v: 'v2026.08.27.782',
    date: '2026-08-27',
    title: 'Bill extraction: fewer false warnings, correct meter matching on shared accounts',
    items: [
      {
        type: 'fix',
        text: 'On the bill review page, certain Evergy bills no longer show a false demand-charge warning.',
      },
      {
        type: 'fix',
        text: 'On the bill review page, bills on a shared Evergy account now attach to the correct meter instead of another building.',
      },
    ],
  },
  {
    v: 'v2026.08.27.781',
    date: '2026-08-27',
    title: 'Bill extraction: ECA rate-change second segment now shows quantity and rate',
    items: [
      {
        type: 'fix',
        text: 'On the bill review page, Evergy bills that cross an ECA rate change now show the quantity and rate for the second ECA line, instead of only a dollar amount with the quantity and rate left blank.',
      },
    ],
  },
  {
    v: 'v2026.08.26.780',
    date: '2026-08-26',
    title: 'Bill extraction: On-Peak/Off-Peak kWh misreads now self-correct',
    items: [
      {
        type: 'fix',
        text: "Bill extraction: when a single On-Peak/Off-Peak kWh value is misread, it's now corrected from the bill's own cross-checked charge totals (or flagged for review) instead of being silently accepted.",
      },
    ],
  },
  {
    v: 'v2026.08.26.779',
    date: '2026-08-26',
    title: 'Bill extraction: correct blended rate for mid-cycle rate changes',
    items: [
      {
        type: 'fix',
        text: "Bill extraction: charges that change rate partway through a billing period (like ECA or TDC mid-cycle or seasonal changes) now show the correct blended rate and keep the bill's printed dollar total, instead of collapsing to the first segment.",
      },
    ],
  },
  {
    v: 'v2026.08.26.778',
    date: '2026-08-26',
    title: 'Bill extraction: Evergy sales tax now captured correctly',
    items: [
      {
        type: 'fix',
        text: 'Bill extraction: Evergy sales tax is now captured as its own line item, and an incorrect phantom demand charge no longer appears on small-general-service (2SGSE) bills.',
      },
    ],
  },
  {
    v: 'v2026.08.26.777',
    date: '2026-08-26',
    title: 'Bill extraction review: commodity tabs stay on the right building',
    items: [
      {
        type: 'fix',
        text: 'Bill extraction review: commodity buttons now stay on the building you are viewing and load its values on the first click, instead of sometimes jumping to a different building or requiring a second click.',
      },
      {
        type: 'fix',
        text: 'Bill extraction review: starting a new batch of extractions no longer shows leftover commodity tabs from the previous batch.',
      },
    ],
  },
  {
    v: 'v2026.08.26.776',
    date: '2026-08-26',
    title: 'Utility Bills: batch review flags the specific period, not every bill',
    items: [
      {
        type: 'fix',
        text: 'Energy / Utility Bills: on the PDF bill-extraction batch review, a WARN badge now marks only the specific billing period that needs attention, instead of a warning banner showing on every bill in the batch.',
      },
    ],
  },
  {
    v: 'v2026.08.26.775',
    date: '2026-08-26',
    title: 'Utility Bills: more Evergy rate charges read correctly',
    items: [
      {
        type: 'fix',
        text: 'Energy / Utility Bills: on the Evergy utility-bill extraction, more rate charges now read correctly, including RkVA and TDC rates. A parsing issue had been dropping some rate values when another charge line followed them on the bill.',
      },
    ],
  },
  {
    v: 'v2026.08.26.774',
    date: '2026-08-26',
    title: 'Utility Bills: $0.00 Evergy rate charges now captured',
    items: [
      {
        type: 'fix',
        text: 'Energy / Utility Bills: on the utility-bill extraction, Evergy bills now correctly capture rate charges that are exactly $0.00 (previously read as missing).',
      },
    ],
  },
  {
    v: 'v2026.08.26.773',
    date: '2026-08-26',
    title: 'Utility Bills: more electric meter readings read correctly',
    items: [
      {
        type: 'fix',
        text: 'Energy / Utility Bills: on the utility-bill extraction, a few more electric meter readings (demand and meter reads) now read correctly on Evergy bills where the meter row was garbled.',
      },
    ],
  },
  {
    v: 'v2026.08.25.772',
    date: '2026-08-25',
    title: 'Utility Bills: more Louisburg gas/water bills read correctly',
    items: [
      {
        type: 'fix',
        text: 'Energy / Utility Bills: on the utility-bill extraction, municipal bills (gas, water, sewer) now read their base charge, usage, and meter readings correctly on more Louisburg bills.',
      },
    ],
  },
  {
    v: 'v2026.08.25.771',
    date: '2026-08-25',
    title: 'Utility Bills: more electric bills read correctly',
    items: [
      {
        type: 'fix',
        text: 'Energy / Utility Bills: on the electric utility-bill extraction, more electric bills (Evergy) now read their Off-peak / On-peak usage, demand (RKVA), and read-difference values correctly.',
      },
    ],
  },
  {
    v: 'v2026.08.25.770',
    date: '2026-08-25',
    title: 'Utility Bills: electric meter reads corrected on more bills',
    items: [
      {
        type: 'fix',
        text: 'Energy / Utility Bills: on the electric meter reading fields (Start Read, End Read, Read Difference, Meter Multiplier, kWh), bills where a meter row was misread now read correctly.',
      },
    ],
  },
  {
    v: 'v2026.08.25.769',
    date: '2026-08-25',
    title: 'Utility Bills: more Louisburg extraction fixes',
    items: [
      {
        type: 'fix',
        text: 'Utility Bills / Bill Analysis: improved Louisburg extraction accuracy — corrected gas/water meter reads, fuel-adjustment signs, therms, and stopped a water bill from being dropped.',
      },
    ],
  },
  {
    v: 'v2026.08.25.768',
    date: '2026-08-25',
    title: 'Bill accuracy: Louisburg meter-read, charge, address, and rate fixes',
    items: [
      {
        type: 'fix',
        text: 'Bill accuracy: fixed several Louisburg meter-read, water/gas charge, address, account number, and rate errors on uploaded bills — every fix checked against the printed bill.',
      },
      {
        type: 'fix',
        text: 'Electric bills: corrected a misread on-peak rate digit and a rare case where an already-correct meter read was being changed by mistake.',
      },
      {
        type: 'fix',
        text: 'Water/gas bills: fixed a duplicated charge line, a missing minus sign on credits, and a decimal misread that cut off gas cents.',
      },
    ],
  },
  {
    v: 'v2026.08.24.767',
    date: '2026-08-24',
    title: 'Simplified to the Energy Department',
    items: [
      {
        type: 'change',
        text: 'Sign in now takes you straight to the Energy Department — the separate department picker and Service Department pages are gone.',
      },
    ],
  },
  {
    v: 'v2026.08.24.766',
    date: '2026-08-24',
    title: 'Bill uploading: more accurate reads and safer matching',
    items: [
      {
        type: 'fix',
        text: 'Bill extraction: more accurate meter reads and gas/electric splits when uploading utility bills.',
      },
      {
        type: 'change',
        text: 'Bill uploading: each bill in a batch now saves on its own with a clear destination, instead of all-or-nothing.',
      },
      {
        type: 'change',
        text: 'Bill-to-meter matching: unconfirmed matches are now flagged for your review instead of being auto-saved.',
      },
    ],
  },
  {
    v: 'v2026.08.24.765',
    date: '2026-08-24',
    title: 'Login: sign in with your email and password',
    items: [
      {
        type: 'feature',
        text: 'Login: you can now sign in with your email and password. This replaces the old Microsoft 365 sign-in button.',
      },
    ],
  },
  {
    v: 'v2026.08.19.764',
    date: '2026-08-19',
    title: 'Bill PDF links — auto-repair for a rare multi-building save case',
    items: [
      {
        type: 'fix',
        text: 'Bill PDF links — automatically repairs the rare case where a bill lost its saved PDF link after a multi-building save. The link is restored the next time the page loads.',
      },
    ],
  },
  {
    v: 'v2026.08.19.763',
    date: '2026-08-19',
    title: 'Notification bell — cleared out lingering sample alerts',
    items: [
      {
        type: 'fix',
        text: 'Notifications — cleared out old sample alerts that could linger in the bell. The bell now shows only real notifications.',
      },
    ],
  },
  {
    v: 'v2026.08.19.762',
    date: '2026-08-19',
    title: 'Utility bill extraction — Louisburg gas and water fixes',
    items: [
      {
        type: 'fix',
        text: "Louisburg gas charges no longer misread when the scan drops a decimal, and a water charge is no longer silently dropped when the scan garbles the label; bills that can't be reconciled are flagged for review instead of saving a wrong value.",
      },
    ],
  },
  {
    v: 'v2026.08.19.761',
    date: '2026-08-19',
    title: 'Notification bell no longer shows sample alerts',
    items: [
      {
        type: 'fix',
        text: 'Removed placeholder sample notifications from the notification bell — it now stays empty until there is a real alert.',
      },
    ],
  },
  {
    v: 'v2026.08.19.760',
    date: '2026-08-19',
    title: 'Utility bill extraction fix for combined scans',
    items: [
      {
        type: 'fix',
        text: 'Utility bill extraction — combined scans that mix city-utility and Evergy electric pages now correctly capture the electric bills instead of dropping them to Manual Review.',
      },
    ],
  },
  {
    v: 'v2026.08.19.759',
    date: '2026-08-19',
    title: 'Energy Department: Compact PDF Storage button added',
    gateOverride: true,
    gateOverrideReason:
      "'Storage' is the actual button label ('Compact PDF Storage') shown in the sidebar — needed so the user can find the button by name, not developer jargon.",
    items: [
      {
        type: 'feature',
        text: 'Energy Department page — added the Compact PDF Storage button to the sidebar (previously only on the Dashboard and Service Department pages). It removes duplicate copies of your saved bill PDFs to free up space; your saved bills and the PDF you see are unchanged.',
      },
    ],
  },
  {
    v: 'v2026.08.18.758',
    date: '2026-08-18',
    title: 'Utility Data: meter-merge fix + Compact PDF Storage',
    gateOverride: true,
    gateOverrideReason:
      "'Storage' is the actual button label ('Compact PDF Storage') shown in the sidebar — needed so the user can find the button by name, not developer jargon.",
    items: [
      {
        type: 'fix',
        text: "Utility Data: bill extraction — when one statement lists two different meters that share a utility account, they are no longer merged into a single combined reading; each meter's usage stays separate.",
      },
      {
        type: 'feature',
        text: "Utility Data: new 'Compact PDF Storage' button in the sidebar — removes duplicate copies of your saved bill PDFs to free up space and make backups/exports much faster. It permanently deletes the redundant copies, so use Export PDFs to back up first before running it; your saved bills and the PDF you actually see are unchanged.",
      },
    ],
  },
  {
    v: 'v2026.08.18.757',
    date: '2026-08-18',
    title: 'Utility bill extraction accuracy fix',
    items: [
      {
        type: 'fix',
        text: "Utility Data — bill extraction accuracy: fixed cases where bills that share a utility account but belong to different meters or buildings could borrow each other's numbers — a meter multiplier, a demand charge, or a meter reading bleeding in from a neighboring bill on the same statement. Each bill's values now come only from that bill and its own account, and a meter reading that can't be reconciled is held for your review instead of saved. Your existing saved bills are unchanged; this affects new extractions.",
      },
    ],
  },
  {
    v: 'v2026.08.18.756',
    date: '2026-08-18',
    title: 'Propane bill accuracy fixes',
    items: [
      {
        type: 'fix',
        text: "Utility Data — bill review: propane deliveries now show Gallons Delivered, price per gallon, and delivery date correctly instead of a mislabeled kWh value; a propane bill's Service Address is now captured reliably even when the bill layout varies; and when two bills for the same address disagree with no clear majority, the app now flags them for your review instead of silently changing one. Your saved bills are unchanged.",
      },
    ],
  },
  {
    v: 'v2026.08.17.755',
    date: '2026-08-17',
    title: 'Utility bill PDF storage fix',
    items: [
      {
        type: 'fix',
        text: 'Utility Data — bill PDFs: fixed the same bill PDF being saved many extra times when one bill covers several meters; your saved bills are unchanged, the file just takes up much less space now.',
      },
    ],
  },
  {
    v: 'v2026.08.17.754',
    date: '2026-08-17',
    title: 'Scanned utility bill extraction accuracy fix',
    items: [
      {
        type: 'fix',
        text: 'Utility bill import — scanned bills now extract accurately. Meter readings, multipliers, and charge amounts that were previously misread or dropped on scanned PDFs now read correctly.',
      },
    ],
  },
  {
    v: 'v2026.08.07.753',
    date: '2026-08-07',
    title: 'Labor rate default updated on the Cost Estimate page',
    items: [
      {
        type: 'change',
        text: "The Cost Estimate page's default hourly labor rate (used for both programming and physical install pricing) is now $170/hr for any new project or any project that has never had a custom rate entered. Projects that already have a rate typed into the Hourly Rate field keep their own saved value and are not changed.",
      },
    ],
  },
  {
    v: 'v2026.08.06.752',
    date: '2026-08-06',
    title: 'Evergy bill accuracy fix and JOCO multi-year energy tracking',
    items: [
      {
        type: 'fix',
        text: "Evergy electric bills with an old-format front-summary 'Miscellaneous' charge line now include that charge in the bill's saved total — it was previously silently dropped. This corrects 20 of 22 affected Evergy bills; a small number of bills with a separate page-layout issue are still being worked and will be fixed in a follow-up.",
      },
      {
        type: 'feature',
        text: "Energy Graphics now tracks multiple years of a building's annual electric and gas usage, with a trend chart and year-over-year cards showing whether usage is rising or falling.",
      },
      {
        type: 'change',
        text: "Importing annual usage data now checks each building and each year of data before saving, so a bad row in an import file no longer creates a phantom project or corrupts other buildings' saved history.",
      },
    ],
  },
  {
    v: 'v2026.08.05.751',
    date: '2026-08-05',
    title: 'Gas bill accuracy fixes and a bill-saving data-safety fix',
    items: [
      {
        type: 'fix',
        text: 'Gas bill PDF extraction (Wood River Energy multi-site invoices) no longer merges separate sites into one record or overwrites their addresses when account/meter numbers are missing on one side of a cross-check.',
      },
      {
        type: 'fix',
        text: 'Gas bill PDF extraction now double-checks the MMbtu usage against both the printed rate and the invoice sub-totals, and flags a site for manual review instead of showing a misread digit as fact.',
      },
      {
        type: 'fix',
        text: 'Electric bills with a seasonal On/Off-Peak rate change mid-bill (4-line "changeover" bills) that had one unreadable line no longer silently save a manufactured kWh number — the bill is now flagged for manual review instead.',
      },
      {
        type: 'fix',
        text: "Saving a utility bill (from PDF extraction or manual entry) now writes only to the project it belongs to, instead of risking an overwrite of another project's utility data when two people are using the dashboard at the same time.",
      },
      {
        type: 'change',
        text: 'Bill cost fields (demand, usage, other charges, tax) now save the same way everywhere a bill can be saved from, so cost totals are consistent no matter which screen you saved the bill on.',
      },
    ],
  },
  {
    v: 'v2026.08.04.750',
    date: '2026-08-04',
    title: 'ASHRAE 36 Audit Report readiness score bars now use a color gradient',
    items: [
      {
        type: 'change',
        text: 'ASHRAE 36 Audit Report — the Building Readiness table Score bars now use a continuous color gradient (red for low scores through orange and yellow to green for high scores) instead of three fixed color steps. The cover gauges are unchanged.',
      },
    ],
  },
  {
    v: 'v2026.08.04.749',
    date: '2026-08-04',
    title: 'Service Proposal schedule and Audit Report Word export update',
    items: [
      {
        type: 'change',
        text: 'Service Proposal schedule page now starts the service term by identifying and verifying the control sequences before programming begins, and no longer lists a separate "Future Work" section.',
      },
      {
        type: 'fix',
        text: 'Audit Report readiness score bars now render correctly when the report is exported to Word, matching what you see on screen.',
      },
    ],
  },
  {
    v: 'v2026.08.03.748',
    date: '2026-08-03',
    title: 'Service Proposal monthly schedule now shows work counts',
    items: [
      {
        type: 'feature',
        text: "Service Proposal monthly schedule now shows how many sequences are programmed (and sensors installed, when applicable) in each month, so every month's workload is stated on its own.",
      },
    ],
  },
  {
    v: 'v2026.08.03.747',
    date: '2026-08-03',
    title: 'Audit Report and Service Proposal Word export cleanup',
    items: [
      {
        type: 'fix',
        text: 'Audit Report and Service Proposal covers, the title and subtitle are now properly centered in the Word-exported version (they previously showed left-aligned when opened in Word, even though they looked centered on screen).',
      },
      {
        type: 'feature',
        text: 'Service Proposal cover now leads with "Service Proposal" as the title and the client name as the subtitle, matching the Audit Report cover layout.',
      },
      {
        type: 'fix',
        text: 'Cover gauge circles now show the percentage value baked directly inside the ring in the Word export, instead of the number floating below a blank circle.',
      },
      {
        type: 'change',
        text: 'Executive Summary now reads as one flowing narrative instead of five separate mini-sections, with each topic introduced by a short bold lead-in.',
      },
      {
        type: 'change',
        text: 'Building Readiness table renamed to "ASHRAE 36 Building Readiness" for clarity, and its numeric columns now align correctly in the Word export.',
      },
      {
        type: 'change',
        text: 'Control Sequences table on the Service Proposal now duplicate-checks Occupancy-Based Ventilation entries into a single combined row instead of listing it twice.',
      },
      {
        type: 'fix',
        text: 'Control Sequences and Building Readiness tables now fit their content tighter, cutting several mostly-empty trailing pages from both documents.',
      },
    ],
  },
  {
    v: 'v2026.08.03.746',
    date: '2026-08-03',
    title: 'ASHRAE 36 Audit Report and Service Proposal visual and content overhaul',
    items: [
      {
        type: 'change',
        text: 'ASHRAE 36 Audit Report cover, the summary gauges now use fixed CSC brand colors (blue for Composite Score, green for Sensor Coverage and Sequence Readiness).',
      },
      {
        type: 'feature',
        text: 'ASHRAE 36 Audit Report Building Readiness table, the Score column is now a proportional bar that visibly fills to match the percentage, instead of a plain number.',
      },
      {
        type: 'feature',
        text: 'ASHRAE 36 Audit Report Executive Summary now opens with an introductory paragraph and includes five plain-language paragraphs describing the key sequence categories found across the portfolio.',
      },
      {
        type: 'change',
        text: 'ASHRAE 36 Audit Report and Service Proposal, section headings are now Title Case throughout instead of ALL CAPS.',
      },
      {
        type: 'feature',
        text: 'Service Proposal now includes a month-by-month schedule table (Recommended Services), showing which months each phase of work happens in.',
      },
      {
        type: 'feature',
        text: 'Service Proposal now includes a substantive ASHRAE 36 Compliance section with real portfolio-wide sensor and sequence counts.',
      },
      {
        type: 'fix',
        text: 'Service Proposal, the closing Disclaimer paragraph was removed from the default document.',
      },
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit Report and Service Proposal, spacing and page-break issues on trailing sections were cleaned up so pages read more evenly.',
      },
    ],
  },
  {
    v: 'v2026.08.03.745',
    date: '2026-08-03',
    title: 'Audit Report and Service Proposal formatting pass',
    items: [
      {
        type: 'change',
        text: 'Service Proposal, the month-by-month schedule now reads as plain-language sentences describing what work happens each month, replacing the checkbox-style table.',
      },
      {
        type: 'feature',
        text: 'Audit Report and Service Proposal, every page footer now reads "Page N of M" so you always know how many pages are left.',
      },
      {
        type: 'change',
        text: 'Audit Report cover, the summary gauges were redrawn for a cleaner look, including in the Word-exported version.',
      },
      {
        type: 'change',
        text: 'Audit Report and Service Proposal, section headings now follow a clearer, more consistent hierarchy.',
      },
      {
        type: 'feature',
        text: 'Audit Report Executive Summary, the "Top ASHRAE 36 Sequences" callout now shows a table of the top sequence types across the portfolio instead of a single line of text.',
      },
      {
        type: 'change',
        text: 'Audit Report, the "Score & Readiness Bands" legend now prints once per table instead of repeating on every page.',
      },
      {
        type: 'change',
        text: 'Audit Report Control Sequences table, the Sequence column is wider so sequence names are easier to read.',
      },
      {
        type: 'change',
        text: 'Audit Report and Service Proposal, table column headers are now centered instead of mixed left/right alignment.',
      },
      {
        type: 'fix',
        text: 'Audit Report and Service Proposal, removed the redundant repeated page title that ran along the top of every interior page, so pages now start flush at the top.',
      },
    ],
  },
  {
    v: 'v2026.08.03.744',
    date: '2026-08-03',
    title: 'Service Proposal reads as one clear document',
    items: [
      {
        type: 'change',
        text: 'Service Proposal, the recommendation for energy management services is now made once, on a single page, instead of being repeated on the following page in nearly the same words.',
      },
      {
        type: 'fix',
        text: 'Service Proposal, the monthly service allowance is now stated as a firm figure everywhere it appears. It is no longer called approximate on one page after being stated as a set amount on the page before.',
      },
      {
        type: 'fix',
        text: 'Service Proposal, the disclaimer at the end now describes what the proposal actually contains, instead of referring to figures the proposal does not include.',
      },
      {
        type: 'fix',
        text: 'Service Proposal, the sentence pointing you to the schedule of included improvements now calls that table by its correct name and tells you where in the document to find it.',
      },
      {
        type: 'change',
        text: 'Service Proposal, the compliance section no longer repeats what the opening summary already says. It now explains what that category of work covers and leads into its own list.',
      },
      {
        type: 'change',
        text: 'Service Proposal, the disclaimer now prints last, after the compliance and scope sections, instead of appearing partway through the document with content after it.',
      },
    ],
  },
  {
    v: 'v2026.08.02.743',
    date: '2026-08-02',
    title: 'Printing and Word export fixes across the Audit Report, Service Proposal, and Services Agreement',
    items: [
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit Report and Service Proposal, text no longer runs into the colored band at the bottom of the page when you print or download. Every page now keeps its content clear of the footer.',
      },
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit Report and Service Proposal, all printed text is now 10 point or larger, so nothing comes out too small to read.',
      },
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit Report, the column headings in the Building Readiness table no longer print on top of each other.',
      },
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit Report, the readiness scoring legend is now fully readable on every page it appears on.',
      },
      {
        type: 'fix',
        text: 'Energy Management Services Agreement, the complete building list in the scope section now prints in full, continuing onto another page when there are more buildings than fit on one.',
      },
      {
        type: 'fix',
        text: 'Energy Management Services Agreement, the utility rebate clause is no longer cut off part way through.',
      },
      {
        type: 'fix',
        text: 'Energy Management Services Agreement, internal placeholder notes that were never meant for the client have been removed from the contract text.',
      },
      {
        type: 'fix',
        text: 'Energy Management Services Agreement, the client mailing address is back in the notices section.',
      },
      {
        type: 'fix',
        text: 'Energy Management Services Agreement, a cross reference that pointed at the wrong section number is corrected.',
      },
      {
        type: 'fix',
        text: 'Word downloads, tables no longer break across pages in the wrong place, and the blank page at the end of the document is gone.',
      },
    ],
  },
  {
    v: 'v2026.08.02.742',
    date: '2026-08-02',
    title: 'Word export fixes and sequence counts in the Audit Report',
    items: [
      {
        type: 'fix',
        text: 'Word downloads of the Audit Report and Service Proposal now produce a true Word document instead of a converted web page. This fixes the cover statistics stacking vertically instead of sitting side by side, missing indentation, section headings being the same size as body text, text smaller than 10 point, and the duplicate footer on the last page.',
      },
      {
        type: 'feature',
        text: 'Audit Report, the Building Status column in the building readiness table now shows the sequences count alongside the sensors count.',
      },
    ],
  },
  {
    v: 'v2026.08.02.741',
    date: '2026-08-02',
    title: 'Service Proposal months table now schedules work in every month',
    items: [
      {
        type: 'fix',
        text: 'Service Proposal, every month of the current term now lists the specific work scheduled for that month, instead of the work being packed into the first few months.',
      },
    ],
  },
  {
    v: 'v2026.08.02.740',
    date: '2026-08-02',
    title: 'Service Proposal cost estimate wording fix',
    items: [
      {
        type: 'fix',
        text: 'Service Proposal, the cost estimate pages now name the specific sequences scheduled in the current term, matching the month by month table earlier in the document.',
      },
    ],
  },
  {
    v: 'v2026.08.02.739',
    date: '2026-08-02',
    title: 'Service Proposal wording cleanup',
    items: [
      {
        type: 'fix',
        text: 'Service Proposal, sensor investigation items are now named in plain wording, for example Carbon Dioxide Sensor Investigation.',
      },
    ],
  },
  {
    v: 'v2026.08.02.738',
    date: '2026-08-02',
    title: 'Equipment Matrix and Service Proposal updates',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix now shows the same equipment total everywhere on the page, with a note explaining why it differs from the Audit Report.',
      },
      {
        type: 'feature',
        text: 'Service Proposal now lists the specific work scheduled in each month, instead of a general summary.',
      },
      {
        type: 'change',
        text: 'Boiler and chiller work that previously shared one line in the cost estimate is now listed separately, with the same total cost as before.',
      },
    ],
  },
  {
    v: 'v2026.08.02.737',
    date: '2026-08-02',
    title: 'Audit Report and Service Proposal, clearer wording',
    items: [
      {
        type: 'change',
        text: 'Audit Report and Service Proposal, the wording has been rewritten to read more naturally, and the service is now named consistently with the Energy Management Services Agreement.',
      },
    ],
  },
  {
    v: 'v2026.07.31.736',
    date: '2026-07-31',
    title: 'Reports — larger page numbers and header text',
    items: [
      {
        type: 'fix',
        text: 'Reports — the page numbers and the client name and date line at the top of each page are now large enough to read comfortably in print.',
      },
    ],
  },
  {
    v: 'v2026.07.31.735',
    date: '2026-07-31',
    title: 'Audit Report and Service Proposal — plain-language wording',
    items: [
      {
        type: 'change',
        text: 'Audit Report and Service Proposal — technical abbreviations have been replaced with plain wording throughout, so the documents read clearly without building-automation background.',
      },
    ],
  },
  {
    v: 'v2026.07.31.734',
    date: '2026-07-31',
    title: 'Word exports — deeper indentation for text and bullet points',
    items: [
      {
        type: 'change',
        text: 'Word exports of the Audit Report, Service Proposal, and EMS Agreement — body text is now indented further from the left edge, and bullet points are indented noticeably deeper than the surrounding text so they stand out more clearly.',
      },
    ],
  },
  {
    v: 'v2026.07.31.733',
    date: '2026-07-31',
    title: 'Audit Report Word export — cover numbers now print side by side',
    items: [
      {
        type: 'fix',
        text: 'Audit Report Word export — the cover-page percentages and the four statistics below them now print side by side, the way they look on screen, instead of stacked in a single column.',
      },
      {
        type: 'fix',
        text: 'Audit Report Word export — the two Executive Summary section headings now print noticeably larger than the body text below them.',
      },
    ],
  },
  {
    v: 'v2026.07.31.732',
    date: '2026-07-31',
    title: 'Audit Report cover gauges now weighted by equipment count',
    items: [
      {
        type: 'change',
        text: 'Audit Report — the readiness percentages on the cover (Composite Score, Sensor Coverage, Sequence Readiness) now give larger buildings proportionally more weight, so a building with 500 pieces of equipment counts more than one with 5. Composite Score now reads 60% (was 55%), Sensor Coverage 62% (was 59%), and Sequence Readiness 52% (was 37%). Per-building numbers are unchanged.',
      },
    ],
  },
  {
    v: 'v2026.07.30.731',
    date: '2026-07-30',
    title: 'ASHRAE 36 Audit Report now generates client-ready by default',
    items: [
      {
        type: 'change',
        text: "On the ASHRAE 36 Audit Report, the Per-Building Detail, Setpoint Programming Review, and Point Inventory Completeness sections now start unchecked, so the report generates in its client-ready form right away. All three can still be turned on from the report options whenever they're wanted.",
      },
    ],
  },
  {
    v: 'v2026.07.30.730',
    date: '2026-07-30',
    title: 'Service Proposal months table, sensor coverage accuracy, and Word export fixes',
    items: [
      {
        type: 'feature',
        text: "The Service Proposal's term table now shows one column per month, each listing only the improvements and expected results actually scheduled that month; previously all five months shared one merged cell.",
      },
      {
        type: 'fix',
        text: "The ASHRAE 36 Audit Report no longer counts intentionally-absent sensors (like a closet with no CO2 sensor or a detention cell with no occupancy point) as coverage gaps. Portfolio Sensor Coverage now reads 59% (was 55%) and Composite Score reads 55% (was 52%), which more accurately reflects Johnson County's actual coverage.",
      },
      {
        type: 'fix',
        text: 'In Word exports of any report, the CSC letterhead graphic no longer runs off the right edge of the page.',
      },
      {
        type: 'fix',
        text: "In Word exports of any report, body text, callout boxes, and the EMS Agreement's numbered building list now show their intended indentation and spacing.",
      },
    ],
  },
  {
    v: 'v2026.07.30.729',
    date: '2026-07-30',
    title: 'Cost Estimate tier amounts now add up exactly',
    items: [
      {
        type: 'fix',
        text: "On the Service Proposal's Cost Estimate tiers, the Hardware and Programming amounts now add up exactly to the Estimated Cost shown beside them; previously each was rounded on its own and the parts could total one dollar more than the estimate.",
      },
    ],
  },
  {
    v: 'v2026.07.30.728',
    date: '2026-07-30',
    title: 'Service Proposal now shows the full program, not just the first three phases',
    items: [
      {
        type: 'feature',
        text: 'On the Service Proposal, the Recommended Program section now shows the current five-month term (Aug-Dec 2026) instead of three fixed phases.',
      },
      {
        type: 'feature',
        text: 'A new Future Work section on the Service Proposal lists every remaining improvement category so nothing planned for later goes unnamed. Future Work shows no dollar amounts.',
      },
    ],
  },
  {
    v: 'v2026.07.29.727',
    date: '2026-07-29',
    title: 'Equipment Matrix paging and building drill-down are fixed',
    items: [
      {
        type: 'fix',
        text: 'On the Equipment Matrix, the page navigation now works: the Next and Previous buttons and the rows-per-page selector had no effect, so projects with more than 100 pieces of equipment only ever showed the first 100. Clicking a building name to see its equipment detail also did nothing and now works, as does the Back button returning to the summary.',
      },
    ],
  },
  {
    v: 'v2026.07.29.726',
    date: '2026-07-29',
    title: 'Audit Report counts now match what is priced',
    items: [
      {
        type: 'fix',
        text: 'On the Audit Report, the Per-Building Detail sensor and sequence counts, and the cover page totals, now count only the sensors and sequences that are actually in the cost estimate. Equipment that intentionally has no sensor by design is no longer counted as work to be done.',
      },
    ],
  },
  {
    v: 'v2026.07.29.725',
    date: '2026-07-29',
    title: 'Service Proposal cover names the document; Cost Estimate timeline table fits the page',
    items: [
      {
        type: 'change',
        text: 'The Service Proposal cover page now identifies the document as a Service Proposal, matching the wording used everywhere else in the report.',
      },
      {
        type: 'fix',
        text: 'On the Cost Estimate, the Phased Implementation Sequence table no longer runs off the bottom of the page for larger portfolios. The per-phase building list was removed from this table; it remains available in the interactive Cost Estimate view.',
      },
    ],
  },
  {
    v: 'v2026.07.29.724',
    date: '2026-07-29',
    title: 'Equipment Matrix and Audit Report stop flagging by-design gaps as deficiencies',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix and Audit Report no longer count spaces that do not need a sensor by design — restrooms, corridors, closets, detention cells — as deficiencies, so coverage percentages and cost estimates now reflect only real gaps.',
      },
      {
        type: 'fix',
        text: 'The override checkboxes in the compliance detail panel (including "Mark as intentional" and the "All Points" toggle) now save correctly and persist after a reload.',
      },
    ],
  },
  {
    v: 'v2026.07.29.723',
    date: '2026-07-29',
    title: 'Service Proposal phase table names sequence categories; sidebar version badge fixed',
    items: [
      {
        type: 'change',
        text: 'Service Proposal: the phase table now lists which sequence categories are included in each phase, instead of just a count.',
      },
      {
        type: 'fix',
        text: "Sidebar version badge on the Energy Department, Service Department, and main dashboard pages now always shows the version your browser tab is actually running, instead of occasionally showing the newer version available on the server before you've refreshed.",
      },
    ],
  },
  {
    v: 'v2026.07.29.722',
    date: '2026-07-29',
    title: 'Audit Report renamed to ASHRAE 36, gauges use CSC brand colors, clearer Proposal phase table',
    items: [
      {
        type: 'change',
        text: 'Audit Report: every mention of "ASHRAE Guideline 36" / "Guideline 36" / "GL36" now reads "ASHRAE 36" throughout the report.',
      },
      {
        type: 'change',
        text: 'Audit Report: the Composite/Overall score gauge is now Control Service Company blue, and the Sensor Coverage and Sequence Readiness gauges are now Control Service Company green, matching CSC brand colors.',
      },
      {
        type: 'change',
        text: "Service Proposal: the phase table's Included Improvements and Expected Results now describe each phase in plain language — Phase 1 covers sequences that do not need new sensors plus reporting/alarms setup, Phase 2 expands sensor coverage and its sequences, and Phase 3 finishes the remaining sensors and sequences.",
      },
      {
        type: 'change',
        text: 'Service Proposal: removed the redundant "Facilities Included" row from the phase table since every building is included in the program regardless of phase.',
      },
    ],
  },
  {
    v: 'v2026.07.29.721',
    date: '2026-07-29',
    title: 'ASHRAE 36 Audit Report cover now matches priced scope; Service Proposal pages numbered again',
    items: [
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit Report cover page: the sensor and sequence counts now match the scope actually priced in the report (1,311 sensors / 1,313 sequences) instead of an inflated raw equipment count (previously 4,049 sensors / 1,764 sequences) that overstated what is being proposed.',
      },
      {
        type: 'fix',
        text: 'Service Proposal: every page now shows a page number again ("Page X of Y") in the footer. Numbers had been missing on all pages.',
      },
      {
        type: 'fix',
        text: 'Audit Report and Proposal: multi-page sections (Building ASHRAE 36 Readiness, Setpoint Programming Review, Point Inventory Completeness, Per-Building Detail, and Cost Estimate\'s Itemized Measures / Install & Programming Detail) now show "(1 of N)" on their first page, matching the "(2 of N)" label that already appeared on later pages of the same section.',
      },
    ],
  },
  {
    v: 'v2026.07.29.720',
    date: '2026-07-29',
    title:
      'Cost Estimate tab: no more Grand Total; sensor investigation time now priced; phase schedule runs until everything is scheduled',
    items: [
      {
        type: 'change',
        text: 'Cost Estimate tab: the "Grand Total" line is gone from the footer on every tier. This is a monthly ongoing service program, not a one-time project, so there is no single total to show.',
      },
      {
        type: 'change',
        text: 'Cost Estimate tab, Recommended tier: the phase schedule no longer stops at a fixed 3-phase window. It now keeps adding phases, in priority order, until every recommended item has a place on the schedule.',
      },
      {
        type: 'feature',
        text: 'Cost Estimate tab: suspect or unreliable sensor readings found during the audit are now priced as investigation time (one hour each at the standard labor rate) so the cost of checking them out shows up in the estimate.',
      },
      {
        type: 'change',
        text: 'Cost Estimate tab, Recommended tier: measures that only need programming (no new hardware) are still prioritized toward the front of the schedule, but hardware work is no longer pushed entirely to the back — the highest-value hardware items can now compete for an earlier phase.',
      },
    ],
  },
  {
    v: 'v2026.07.29.719',
    date: '2026-07-29',
    title: 'Service Proposal no longer states a fixed cost total or timeline',
    items: [
      {
        type: 'change',
        text: 'Service Proposal: the Stage 1 / Stage 2 whole-project dollar totals are gone. Assessment Findings and the Recommended Program now describe only the monthly service allowance ($6,250/month) that funds the work.',
      },
      {
        type: 'change',
        text: 'Service Proposal phase tables now show priority order ("First priority", "Second priority", "Third priority") instead of calendar dates, with a note that phases are funded as completed with no fixed end date.',
      },
      {
        type: 'feature',
        text: 'Service Proposal: two new optional sections, "ASHRAE 36 Compliance" and "Full Scope", can be turned on when building a proposal. Each describes the categories of work covered, funded through the monthly allowance.',
      },
      {
        type: 'change',
        text: 'Energy Services Agreement: the contract term and renewal dates are now written relative to the Effective Date (a 12-month initial term with automatic renewal) instead of fixed calendar years.',
      },
      {
        type: 'change',
        text: 'ASHRAE 36 Audit Report cover: the four summary figures (Buildings Assessed, HVAC Systems Audited, Sequences to Program, Sensors to Install) now read in story order, and the vertical divider lines between them are removed.',
      },
    ],
  },
  {
    v: 'v2026.07.29.718',
    date: '2026-07-29',
    title: 'Report text sizing fixed; audit report pagination corrected',
    items: [
      {
        type: 'fix',
        text: 'Energy Department reports (Audit, Proposal, Agreement, Annual): body text now prints at the correct size and font. It had been rendering noticeably smaller than intended when exported to Word; it now matches the CSC letterhead standard of 10.5pt Arial body text.',
      },
      {
        type: 'change',
        text: 'Energy Department reports: all report pages now measure their page breaks from one shared setting, so future page-size adjustments will apply consistently across every report page.',
      },
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit Report: fixed pages that were overflowing past their printed page boundary.',
      },
      {
        type: 'change',
        text: 'Energy Department Cost Estimate: BAS programming labor and hardware installation labor now bill at the same hourly rate.',
      },
      {
        type: 'change',
        text: 'Energy Department Equipment Matrix: the Recommended Measures list now shows units that do not need new hardware ahead of units that still need a sensor installed.',
      },
      {
        type: 'fix',
        text: 'Energy Department Equipment Matrix: point-based equipment verification now checks every classified equipment row, not just some of them.',
      },
    ],
  },
  {
    v: 'v2026.07.28.717',
    date: '2026-07-28',
    title: 'Report pages hold their layout under long content; Cost Estimate catches over-budget months',
    items: [
      {
        type: 'fix',
        text: 'Energy Department reports (Audit, Proposal, Agreement, Annual): the footer and page number no longer drift down the page when a section runs long. Each report page now holds a fixed size so its header/footer stay put no matter how much content is on the page.',
      },
      {
        type: 'change',
        text: 'Energy Department reports: remaining boxed/card-style callouts (KPI boxes, status cards, chart boxes, appendix headings) were converted to plain text and table styling to match the rest of the report.',
      },
      {
        type: 'fix',
        text: 'Energy Department Cost Estimate: the phase budget check now catches a phase going over its allowance from priced measures/parts, not just labor hours — a case that was previously missed.',
      },
      {
        type: 'feature',
        text: 'Energy Department Cost Estimate: added a per-month budget check, so a single month that blows past the monthly allowance is now flagged even when the phase total still looks fine, shown with a highlighted cell and warning tag.',
      },
      {
        type: 'change',
        text: 'Energy Department Cost Estimate: monthly labor-hour figures are now always whole hours, rounded up, for a cleaner and more conservative estimate.',
      },
    ],
  },
  {
    v: 'v2026.07.28.716',
    date: '2026-07-28',
    title: 'Cost Estimate now matches zone sensors to what is already installed',
    items: [
      {
        type: 'change',
        text: "Cost Estimate: zone sensors are now selected based on the features a zone's existing points show it already has, so a replacement is never specified with fewer capabilities than what is already installed.",
      },
    ],
  },
  {
    v: 'v2026.07.28.715',
    date: '2026-07-28',
    title: 'Cost Estimate monthly service hours now fully include bill data entry',
    items: [
      {
        type: 'change',
        text: 'Cost Estimate: monthly service hours now total 16 hours, with utility bill data entry included in that total rather than added on top. This frees more of the monthly allowance for equipment improvements, and more measures are now funded in each phase.',
      },
    ],
  },
  {
    v: 'v2026.07.28.714',
    date: '2026-07-28',
    title: 'Fixed the update notice that stayed on screen',
    items: [
      {
        type: 'fix',
        text: 'Fixed the update notice that kept appearing on every page even when you were already running the newest version.',
      },
      {
        type: 'change',
        text: "The What's New list now also includes the three most recent updates that were previously missing.",
      },
    ],
  },
  {
    v: 'v2026.07.28.713',
    date: '2026-07-28',
    title: 'Energy Services Management Agreement covers all 27 buildings and renews automatically',
    items: [
      {
        type: 'change',
        text: 'The Energy Services Management Agreement now lists all 27 Johnson County buildings in its scope of work.',
      },
      {
        type: 'change',
        text: 'The agreement term now renews automatically each year, with the 4% escalation applying on each January 1 renewal.',
      },
    ],
  },
  {
    v: 'v2026.07.28.712',
    date: '2026-07-28',
    title: 'Energy Services Management Agreement now includes annual escalation language',
    items: [
      {
        type: 'change',
        text: 'The Energy Services Management Agreement now states a 4% annual escalation on both the monthly allowance and the hourly labor rate.',
      },
    ],
  },
  {
    v: 'v2026.07.28.711',
    date: '2026-07-28',
    title: 'Service Proposal, Audit Report, and Cost Estimate improvements',
    items: [
      {
        type: 'change',
        text: 'Service Proposal: removed the Assessment Findings cost table and condensed the report to two pages.',
      },
      {
        type: 'fix',
        text: 'Service Proposal: corrected carbon dioxide sensor pricing.',
      },
      {
        type: 'fix',
        text: 'Audit Report: buildings no longer repeat across phases in the phase table.',
      },
      {
        type: 'change',
        text: 'Cost Estimate: condensed the report from fifteen pages down to eleven.',
      },
      {
        type: 'fix',
        text: 'Report titles now use one consistent color across all pages.',
      },
    ],
  },
  {
    v: 'v2026.07.28.710',
    date: '2026-07-28',
    title: 'Internal settings-sync hardening (no visible change)',
    items: [
      {
        type: 'change',
        text: 'Behind-the-scenes hardening of the per-user settings sync groundwork -- more reliable clearing of stale local data when switching accounts on a shared browser, better protection of raw stored keys, and more reliable detection of which account is active. This feature is not turned on yet, so there is nothing new to see on any page today.',
      },
    ],
  },
  {
    v: 'v2026.07.27.709',
    date: '2026-07-27',
    title: 'Audit Report tables now match the clean, plain style used on the Proposal',
    items: [
      {
        type: 'change',
        text: 'On the Audit Report, table headers and total rows across the building and summary tables no longer have heavy colored fills -- they now use the same plain black-on-white convention as the Service Proposal, so the report looks consistent across both documents.',
      },
      {
        type: 'fix',
        text: 'The equipment category "rtu" now displays as "Rooftop Units" throughout the Audit Report instead of the lowercase abbreviation.',
      },
      {
        type: 'fix',
        text: 'Audit Report pages with only a small amount of content per building no longer leave large empty gaps -- pages are now packed more evenly while keeping the same total page count.',
      },
      {
        type: 'fix',
        text: 'The Phase 2 and Phase 3 improvement descriptions on the Audit Report now start with a capital letter.',
      },
      {
        type: 'fix',
        text: 'Line items that cost nothing extra no longer show as "$0 = $0" on the Audit Report -- they now read "no additional cost".',
      },
    ],
  },
  {
    v: 'v2026.07.27.708',
    date: '2026-07-27',
    title: 'Service Proposal now presents the Recommended option as the ongoing monthly program it is',
    items: [
      {
        type: 'change',
        text: 'On the Service Proposal page, the Recommended option no longer shows a one-time dollar total next to Compliance and Full Scope. It now shows the monthly service program amount (e.g. "Monthly Program - $6,250 per Month"), since Recommended is an ongoing monthly service allowance, not a one-time purchase. Compliance and Full Scope are unchanged -- they are genuine one-time capital options.',
      },
      {
        type: 'change',
        text: 'The phased schedule table on the Service Proposal now shows Phase, Date Range, Included Improvements, and Facilities Included for each period through 2028, with no dollar figures -- it is a plan of what work happens when, not a price breakdown. A footnote clarifies that ongoing Energy Management Services run throughout the program in addition to the listed improvements.',
      },
    ],
  },
  {
    v: 'v2026.07.27.707',
    date: '2026-07-27',
    title: 'Recommended-tier phased program now priced against the real calendar, not a 12-month ceiling',
    items: [
      {
        type: 'fix',
        text: 'On the Cost Estimate tab and in the Service Proposal, each Recommended-tier phase now shows the real service-allowance cost for its own calendar period (Phase 1: Aug-Dec 2026, Phase 2: 2027, Phase 3: 2028), instead of a single 12-month budget being sliced across the whole multi-year program. As a result, the Recommended-tier total is now $137,798 (previously $74,826) -- the old number understated the program because it capped 29 months of work at a 12-month allowance. The Compliance and Full Scope tiers, and the tier ordering, are unchanged.',
      },
      {
        type: 'change',
        text: 'Work in the Recommended-tier phased program is now scheduled best-return-first across the entire portfolio of buildings, rather than one building at a time. This means a single building can now have work split across more than one phase if that produces better overall payback timing.',
      },
      {
        type: 'feature',
        text: 'Added a "Trend Setup & Configuration" line to the monthly service labor breakdown on the Cost Estimate tab, covering the time to configure new equipment trends.',
      },
    ],
  },
  {
    v: 'v2026.07.26.706',
    date: '2026-07-26',
    title: 'Bill PDFs can now be backed up and restored in batches',
    items: [
      {
        type: 'feature',
        text: 'Home, Energy Department, and Service Department pages each have new "Export PDFs" and "Import PDFs" buttons in the sidebar. Export PDFs saves all stored bill PDFs to your computer in a handful of files instead of one giant file, so it no longer freezes or crashes the browser tab on large bill collections. Import PDFs reads those files back in and restores the PDFs to their matching bills.',
      },
      {
        type: 'change',
        text: 'Regular data backup and restore (the existing "Backup" / "Restore" buttons) are unchanged -- they still save your numbers and records without PDFs. Use the new Export/Import PDFs buttons separately when you need the actual bill documents included.',
      },
    ],
  },
  {
    v: 'v2026.07.26.705',
    date: '2026-07-26',
    title: 'Replaced "Total Investment" wording with "Estimated Cost" on client-facing documents',
    items: [
      {
        type: 'change',
        text: 'Service Proposal, Audit Report, and the Cost Estimate tab (all pricing tiers) no longer use the phrase "Total Investment" -- it now reads "Estimated Cost" throughout, including the summary heading (now "Cost Summary") and the cost-per-tier callouts (now "The estimated cost for this scope is $X").',
      },
      {
        type: 'change',
        text: 'Wording about payback and comparisons across the three pricing tiers now says "cost-effectiveness" and "per dollar spent" instead of "return on investment" and "per dollar invested" -- no numbers changed, wording only.',
      },
    ],
  },
  {
    v: 'v2026.07.26.704',
    date: '2026-07-26',
    title: 'Fixed client name and legacy page styling on the Service Proposal',
    items: [
      {
        type: 'fix',
        text: 'Service Proposal: headings and body text now read "Johnson County BAS" and "...the Johnson County building portfolio" instead of spelling out the full legal client name ("Johnson County, Kansas") mid-sentence. The full name is unchanged everywhere else, including the Audit Report.',
      },
      {
        type: 'fix',
        text: 'Service Proposal: the optional detailed Scope and Cost Estimate pages (shown when itemized pricing is included) no longer have filled dark-blue table headers -- they now match the plain heading style used on the rest of the proposal.',
      },
    ],
  },
  {
    v: 'v2026.07.26.703',
    date: '2026-07-26',
    title: 'Renamed the Commissioning project phase and reworded internal AI helper prompts',
    items: [
      {
        type: 'change',
        text: 'Energy Department project Phase dropdown: the "Commissioning" option is now called "Start-Up & Testing" -- CSC doesn\'t perform commissioning as a service, so the phase name now matches the actual work. Any existing project already set to the old "Commissioning" phase carries over automatically to the new label, nothing needs to be re-selected.',
      },
      {
        type: 'change',
        text: 'Energy Department meeting-agenda template: the "commissioning work" line item now reads "new-equipment start-up work."',
      },
      {
        type: 'change',
        text: 'District Calendar AI drawing/spec-review helpers: prompts reworded to drop "commissioning" language (e.g. the Division 25 spec category is now "Start-up and functional testing requirements") -- no change to what the helpers check for, just the wording.',
      },
    ],
  },
  {
    v: 'v2026.07.26.702',
    date: '2026-07-26',
    title: 'Removed commissioning wording from client-facing reports',
    items: [
      {
        type: 'change',
        text: 'Service Proposal, Audit Report, and Cost Estimate no longer mention "commissioning" anywhere in the wording clients see -- CSC doesn\'t perform commissioning as a service, so references to it have been removed or reworded (e.g. "BAS programming and commissioning" now reads "BAS programming").',
      },
    ],
  },
  {
    v: 'v2026.07.26.701',
    date: '2026-07-26',
    title: 'Service Proposal redesign, fixed Word export, and Audit Report sequence table fix',
    items: [
      {
        type: 'feature',
        text: 'Service Proposal now matches the polished 3-page format: a Title/Findings/Recommended Program summary, a Phase Table showing the recommended rollout, and a Long-Term Vision page — replacing the older, longer layout.',
      },
      {
        type: 'fix',
        text: 'Word export now has real letterhead headers and footers that repeat on every page, correctly sized images, consistent fonts throughout, and proper text margins — the previous export had oversized graphics and fonts that reverted to the wrong typeface.',
      },
      {
        type: 'fix',
        text: 'Audit Report: the ASHRAE 36 Sequences reference table was silently coming up empty on some reports; it now always shows the full list along with which sensors/points each sequence requires.',
      },
      {
        type: 'change',
        text: "PDF export from reports is now generated through the browser's native print function, so the text in the downloaded PDF is selectable and searchable instead of being a flattened image.",
      },
    ],
  },
  {
    v: 'v2026.07.22.700',
    date: '2026-07-22',
    title: 'Editable Word export for reports',
    items: [
      {
        type: 'feature',
        text: 'Energy Department reports: added an "Export to Word" button next to Export to PDF on the report toolbar. The PDF export is flattened (an image of each page) -- the new Word export downloads the same report as a real, editable .doc file with actual text and tables you can select and edit, not a picture.',
      },
    ],
  },
  {
    v: 'v2026.07.22.699',
    date: '2026-07-22',
    title: 'Cost Estimate overhaul, Service Proposal redesign & Wood River OCR fix',
    items: [
      {
        type: 'feature',
        text: 'Cost Estimate: the monthly EM service figure now breaks down into a labor table (program/sequence setup, alarm configuration, report setup, utility bill entry, ongoing monitoring) so you can see what the monthly hours actually cover, tapering to steady-state monitoring after month 3.',
      },
      {
        type: 'change',
        text: "Cost Estimate: DCV (demand-control ventilation) now sorts to the top of the Recommended tier's measure list — it's an easy, low-cost install with high-value payoff.",
      },
      {
        type: 'change',
        text: 'Cost Estimate: hardware/programming line items now show quantity x unit price = total instead of a bare total; the combined Temp/Humidity/CO2 zone sensor now has a clear label instead of just "CO2 (Zone)".',
      },
      {
        type: 'feature',
        text: 'Cost Estimate: Compliance and Full Scope tiers now default to a condensed summary grouped by item (with building count), with a one-click toggle back to the full per-building itemization.',
      },
      {
        type: 'feature',
        text: 'Cost Estimate: the Recommended tier now shows a 3-phase rollout timeline (Aug-Dec 2026 / 2027 / 2028) with the cost allocated across phases.',
      },
      {
        type: 'change',
        text: 'Cost Estimate: removed the per-building "Summary" tab and the Proposal\'s "Per-Building Pricing" option — they gave no useful information.',
      },
      {
        type: 'change',
        text: "Service Proposal: the cover page's Investment Summary now shows each tier (Recommended/Compliance/Full Scope) as a plain-text block with real dollar totals and ROI context, instead of side-by-side colored cards.",
      },
      {
        type: 'change',
        text: 'Service Proposal: the scope list now leads with DCV/CO2 sensing, drops the monitoring-only zone setpoint line, and combines multiple damper-actuator points into one scope line.',
      },
      {
        type: 'change',
        text: 'Service Proposal: removed the Expected Outcomes page and the internal cross-reference sentence to the Cost Estimate section.',
      },
      {
        type: 'fix',
        text: 'Fixed a bug affecting OCR accuracy on every scanned bill: image upscaling during text recognition was silently skipping smoothing, which hurt digit accuracy on faint/low-DPI scans. This also fixed several previously-unreadable dollar amounts on Wood River Energy gas bills.',
      },
    ],
  },
  {
    v: 'v2026.07.20.698',
    date: '2026-07-20',
    title: 'Cost Estimate & Service Proposal updates',
    items: [
      {
        type: 'feature',
        text: 'Cost Estimate: added physical install labor to Phase 1 (Hardware & Installation).',
      },
      {
        type: 'feature',
        text: 'Cost Estimate: new Monthly Service Agreement summary showing the monthly figure against your not-to-exceed allowance.',
      },
      {
        type: 'feature',
        text: 'Service Proposal: cover now shows a scope price-comparison summary, tiers have an expandable Install & Programming detail, and a Monthly Energy Management Service Agreement line was added.',
      },
      {
        type: 'change',
        text: 'Service Proposal: removed the redundant "Prepared by" byline from the cover.',
      },
    ],
  },
  {
    v: 'v2026.07.20.697',
    date: '2026-07-20',
    title: 'Behind-the-scenes groundwork',
    items: [
      {
        type: 'change',
        text: 'Behind-the-scenes groundwork for secure multi-user cloud sync. No change to how the app works today.',
      },
    ],
  },
  {
    v: 'v2026.07.20.696',
    date: '2026-07-20',
    title: 'Backup fix',
    items: [
      {
        type: 'fix',
        text: 'Energy Department and Service Department -- Backup/Export: fixed a crash that could hang the page when backing up with many saved bill PDFs. Your backup now saves reliably. (Your PDFs stay safe and will get their own dedicated export.)',
      },
    ],
  },
  {
    v: 'v2026.07.19.695',
    date: '2026-07-19',
    title: 'Backup & Export now includes all bill PDFs',
    items: [
      {
        type: 'fix',
        text: 'Backup & Export -- backups taken from the Energy Department and Service Department pages now include all your bill PDF images (they were previously left out of backups from those pages).',
      },
    ],
  },
  {
    v: 'v2026.07.19.694',
    date: '2026-07-19',
    title: 'Home dashboard and EMS Leads reliability fixes',
    items: [
      {
        type: 'fix',
        text: 'Home dashboard -- the Upcoming Events panel now displays correctly instead of showing blank or stale data.',
      },
      {
        type: 'fix',
        text: 'EMS Leads -- entries now save and reload reliably instead of occasionally failing to persist.',
      },
    ],
  },
  {
    v: 'v2026.07.19.693',
    date: '2026-07-19',
    title: 'ASHRAE 36 Executive Summary score-bar fix',
    items: [
      {
        type: 'fix',
        text: 'ASHRAE 36 Executive Summary report -- the Score column progress bar no longer slightly overflows its cell when a building scores 100%.',
      },
    ],
  },
  {
    v: 'v2026.07.18.692',
    date: '2026-07-18',
    title: 'Backup restore, Equipment Matrix, and Client Portal fixes',
    items: [
      {
        type: 'fix',
        text: 'Backup restore -- settings and login data that store more than plain text (objects, not just strings) now restore correctly instead of getting corrupted.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix -- the Summary view stat pills (building/zone/equipment counts) now refresh immediately when you switch into Summary view instead of showing stale numbers.',
      },
      {
        type: 'fix',
        text: 'Client Portal -- publishing a portal link when the page isn\'t loaded over a normal web address now shows a clear warning instead of a false "success" message and a broken copy-to-clipboard.',
      },
      {
        type: 'change',
        text: 'Service Department -- sample/placeholder text in demo notifications and the customer-name field now uses a generic example name.',
      },
    ],
  },
  {
    v: 'v2026.07.17.691',
    date: '2026-07-17',
    title: 'Audit Report setpoint review clarity',
    items: [
      {
        type: 'change',
        text: 'Audit Report -- the Setpoint Programming Review now notes how many buildings are excluded because their equipment has no zone-level setpoints, so the building count is never ambiguous.',
      },
    ],
  },
  {
    v: 'v2026.07.16.690',
    date: '2026-07-16',
    title: 'Evergy bill extraction fix',
    items: [
      {
        type: 'fix',
        text: "Bill Analysis: Evergy multi-bill statements -- a second building's bill is no longer merged into or dropped from a neighboring account, and account numbers printed with an '=:' separator now read correctly.",
      },
    ],
  },
  {
    v: 'v2026.07.16.689',
    date: '2026-07-16',
    title: 'Service Proposal pricing detail',
    items: [
      {
        type: 'change',
        text: 'Service Proposal -- removed the static contents list from the cover.',
      },
      {
        type: 'feature',
        text: 'Service Proposal -- added optional pricing detail: Hardware vs. Programming subtotals, a per-building pricing table, and an itemized measure summary.',
      },
    ],
  },
  {
    v: 'v2026.07.16.688',
    date: '2026-07-16',
    title: 'Evergy bill extraction fix',
    items: [
      {
        type: 'fix',
        text: "Bill Analysis: Evergy multi-bill PDFs no longer sum a neighboring account's charges into a bill's totals -- each account's bill amount now stays correctly isolated to its own account boundary.",
      },
    ],
  },
  {
    v: 'v2026.07.16.687',
    date: '2026-07-16',
    title: 'Bill analysis safety net and a Reset Data fix',
    items: [
      {
        type: 'fix',
        text: 'Energy Department bill analysis: bills where the summed charge lines add up to far more than the printed total are now flagged for review instead of silently passing through unflagged.',
      },
      {
        type: 'fix',
        text: 'Dashboard sidebar, Service Department, and Energy Department: "Reset Data" now actually deletes stored bill PDFs along with everything else, matching what its confirmation warning has always said it does.',
      },
    ],
  },
  {
    v: 'v2026.07.16.686',
    date: '2026-07-16',
    title: 'ASHRAE 36 Audit Report and Service Proposal fixes',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix (Audit view): clicking "Other BAS Points" or "ASHRAE Points" now opens one panel showing ASHRAE 36 Points next to Other BAS Points.',
      },
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit Report: building count corrected -- rooftop-unit (RTU) equipment is now counted, buildings that were missing now appear, and weather-station entries no longer show up as buildings.',
      },
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit Report: cover text now matches the sections you include (no "building by building" wording when Per-Building Detail is turned off).',
      },
      {
        type: 'feature',
        text: 'ASHRAE 36 Service Proposal: new optional "Cost Estimate (Priced Tiers)" section -- a checkbox, off by default -- showing Recommended, Compliance, and Full Scope pricing.',
      },
    ],
  },
  {
    v: 'v2026.07.16.685',
    date: '2026-07-16',
    title: 'Fixed sign-in, Service Department loading, and a false PDF export error',
    items: [
      {
        type: 'fix',
        text: 'The Microsoft sign-in button on the main Dashboard works again -- it was silently failing to fall back to demo mode when a real login could not complete.',
      },
      {
        type: 'fix',
        text: 'Service Department now loads reliably when you return to it in a tab where you were already signed in. Previously the Personnel table could come up completely blank with no error message.',
      },
      {
        type: 'fix',
        text: 'Fixed a bug where saving a generated report to your report history could throw an error and incorrectly show a "PDF export failed" message even though the PDF itself exported fine.',
      },
    ],
  },
  {
    v: 'v2026.07.15.684',
    date: '2026-07-15',
    title: 'Energy Department: "Skip All" on the bill duplicate screen no longer flags bills for review',
    items: [
      {
        type: 'fix',
        text: 'When you click "Skip All" on the bill duplicate/review screen, none of the skipped bills are saved -- so they no longer get held with an amber "N held for review" notice like a save action would. Skip All now just skips, with no confusing review prompt. "Overwrite All" and other actions that actually save data still hold flagged bills for review exactly as before.',
      },
    ],
  },
  {
    v: 'v2026.07.15.683',
    date: '2026-07-15',
    title: 'Energy Department: batch bill saves no longer block on a single flagged bill',
    items: [
      {
        type: 'fix',
        text: 'When saving a batch of extracted PDF bills, one bill flagged for review (a duplicate, a data mismatch, etc.) used to block the ENTIRE batch from saving -- including bills that had nothing wrong with them. Now the clean bills in the batch save immediately, and only the flagged bills are held back with a clear "N held for review" notice so you can look at them before deciding what to do.',
      },
      {
        type: 'fix',
        text: 'The save summary now shows a distinct amber "held for review" status (with the reason) instead of lumping held bills in with actual save failures, and the summary window stays open until you close it if any bills were held -- so you can no longer accidentally click past the notice.',
      },
    ],
  },
  {
    v: 'v2026.07.14.682',
    date: '2026-07-14',
    title: 'Energy Department: fixed electric bills being mislabeled as gas bills',
    items: [
      {
        type: 'fix',
        text: 'Energy Department bill extraction no longer mislabels some Evergy electric bills as City of Louisburg gas bills. A handful of electric bills were previously showing up with the wrong utility, wrong commodity, and garbage charge amounts after extraction -- those bills now come through correctly, or are left unmatched instead of being filed under the wrong company.',
      },
    ],
  },
  {
    v: 'v2026.07.14.681',
    date: '2026-07-14',
    title: 'Energy Department now tells you when a newer version is available',
    items: [
      {
        type: 'feature',
        text: 'Energy Department: if you leave a tab open and a new version is released while you are away, the page now shows a "Reload to update" banner when you open the page or come back to the tab (checked at most once an hour). Click Reload and it saves your current place before refreshing, so you never end up unknowingly running old code. You can also dismiss the banner if you want to keep working and reload later.',
      },
    ],
  },
  {
    v: 'v2026.07.14.680',
    date: '2026-07-14',
    title: 'ASHRAE 36 Audit Report: building readiness scores recalculated and relabeled',
    items: [
      {
        type: 'change',
        text: 'Energy Department -> ASHRAE 36 Audit Report: the per-building score (previously "Compliance Status") is now calculated by weighting each piece of equipment by how many ASHRAE 36 requirements actually apply to it, instead of a fixed 40/60 split between sensors and sequences. As a result, several buildings now show a different score than before -- most moved up, but at least one building moved down. If you have shared or printed a report recently, re-check the current scores before relying on them.',
      },
      {
        type: 'change',
        text: 'The rating words changed from "Fully/Partially/Not Compliant" to "High/Partial/Low Readiness." ASHRAE Guideline 36 itself does not define a compliance score or pass/fail threshold -- this rating is Control Service Company\'s own readiness assessment, and the report now says so directly.',
      },
    ],
  },
  {
    v: 'v2026.07.14.679',
    date: '2026-07-14',
    title: 'Equipment Matrix now shows all points together',
    items: [
      {
        type: 'feature',
        text: 'Energy Department -> Equipment Matrix: opening the compliance detail for a piece of equipment now shows a new "All Points (ASHRAE + Other)" section, so you can see every point the equipment reports -- the required points and the extra ones -- in one place instead of switching between separate views.',
      },
    ],
  },
  {
    v: 'v2026.07.14.678',
    date: '2026-07-14',
    title: 'Bill extraction now double-checks the numbers it read off the page',
    items: [
      {
        type: 'fix',
        text: "Energy Department bill extraction: fixed a bug where a bill's kWh could come out wrong if the printed usage numbers on the page did not add up. The extraction now cross-checks the usage amount against the charge lines on the bill and trusts whichever number the bill itself backs up.",
      },
      {
        type: 'change',
        text: "If a bill's numbers genuinely do not agree with each other, it is now flagged for you to review instead of being silently guessed at.",
      },
    ],
  },
  {
    v: 'v2026.07.14.677',
    date: '2026-07-14',
    title: 'Fixed: buildings panel button was hidden after collapsing',
    items: [
      {
        type: 'fix',
        text: 'Utility Data: if you collapsed the buildings panel, the small button to bring it back was cut off and hard to see or click. It now shows fully -- click it, or select it and press Enter, to bring your buildings list back.',
      },
    ],
  },
  {
    v: 'v2026.07.14.676',
    date: '2026-07-14',
    title: 'Bill extraction now flags anything it is not sure about',
    items: [
      {
        type: 'feature',
        text: 'PDF and scanned bill extraction now refuses to quietly save a bill it is not confident in. If pages were skipped, fewer bills came out than expected, or a charge total needed a large correction, the bill is flagged with a clear red banner explaining what looked wrong.',
      },
      {
        type: 'change',
        text: 'A flagged bill is left unchecked in the save list, so "Save All" skips it automatically until you open it, review the warning, and confirm it yourself.',
      },
    ],
  },
  {
    v: 'v2026.07.13.671',
    date: '2026-07-13',
    title: 'Backup & Restore now protects your bill PDFs',
    items: [
      {
        type: 'feature',
        text: 'Home page sidebar -> Backup now includes your original bill PDFs, not just the extracted data -- restoring a backup gets everything back, including the source documents.',
      },
      {
        type: 'fix',
        text: 'Backup and Restore now show a clear error message if something goes wrong partway through, instead of a false success message.',
      },
      {
        type: 'change',
        text: 'Restore now checks that the selected file is a real CompanyHub backup before touching anything -- picking the wrong file is rejected with no changes made, instead of silently overwriting your data.',
      },
    ],
  },
  {
    v: 'v2026.07.13.668',
    date: '2026-07-13',
    title: 'Report footer -- full brand wave graphic restored',
    items: [
      {
        type: 'fix',
        text: 'Audit Report, Service Proposal, Quarterly/Annual Report, and Board Summary: the Control Service Company footer ribbon now shows its full blue and green wave bands on every page -- it had been rendering with the green half missing.',
      },
    ],
  },
  {
    v: 'v2026.07.13.667',
    date: '2026-07-13',
    title: 'Service Proposal & Board Summary -- page margins fixed',
    items: [
      {
        type: 'fix',
        text: 'Service Proposal cover page: content was running all the way to the edge of the page -- it now lines up with the margins used on every other page.',
      },
      {
        type: 'fix',
        text: 'Quarterly/Annual Report Board Summary page: same edge-to-edge issue fixed -- content now sits inside the page margins like the rest of the report.',
      },
    ],
  },
  {
    v: 'v2026.07.13.666',
    date: '2026-07-13',
    title: 'ASHRAE 36 Audit Report -- footer fix',
    items: [
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit Report: the footer wave graphic was still being clipped by a hair at the bottom of every exported PDF page -- the footer box now sizes itself exactly to the graphic, so the full green wave shows on every page.',
      },
      {
        type: 'change',
        text: 'ASHRAE 36 Audit Report: removed the date from the report footer -- it was redundant next to the page number and has been dropped.',
      },
    ],
  },
  {
    v: 'v2026.07.12.665',
    date: '2026-07-12',
    title: 'ASHRAE 36 Audit Report -- visual polish pass',
    items: [
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit Report: the footer wave graphic was squished -- it is now cropped and proportioned correctly on every page.',
      },
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit Report: removed stray outline boxes around the Setpoint Review status labels, the CO2 setpoint callout, and the Point Inventory footnote -- these are now plain text, matching the rest of the report, and the footnote text is back to near-black instead of faded grey.',
      },
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit Report: darkened the Executive Summary "Building Compliance Status" table gridlines so they match the deeper borders used in the rest of the report.',
      },
      {
        type: 'change',
        text: 'ASHRAE 36 Audit Report: Per-Building Detail table columns were rebalanced so the Sensors to Install / Sequences to Program cells wrap fewer lines -- no data was removed, the existing text just has more room to breathe.',
      },
    ],
  },
  {
    v: 'v2026.07.11.664',
    date: '2026-07-11',
    title: 'Cost Estimate — cleaner toolbar, clearer budget messaging, merged-row notes',
    items: [
      {
        type: 'change',
        text: 'The Cost Estimate tier toggle no longer shows a redundant "Tier:" label — the highlighted button already makes the active tier obvious.',
      },
      {
        type: 'fix',
        text: 'On the Recommended tier, the "Fit to Budget…" button no longer shows when nothing needs to change — it now reads "Recommended is already budget-fit." instead of offering an action that would do nothing.',
      },
      {
        type: 'fix',
        text: 'Merged rows in Cost Estimate now correctly show a note that was entered on the sequence side, instead of hiding it until the row is unmerged.',
      },
    ],
  },
  {
    v: 'v2026.07.11.663',
    date: '2026-07-11',
    title: 'Saved Bills — "Delete All" now refreshes the panel you\'re actually viewing',
    items: [
      {
        type: 'fix',
        text: 'In a project\'s Saved Bills panel, clicking "Delete All" now correctly clears and refreshes that panel right away. Previously the panel stayed stale (showing the old bill count and buttons) until you reloaded the page, even though the bills were already deleted.',
      },
    ],
  },
  {
    v: 'v2026.07.11.662',
    date: '2026-07-11',
    title: 'Utility Data — deleting a bill no longer breaks the page',
    items: [
      {
        type: 'fix',
        text: 'In the project Utility Data view, deleting a utility bill no longer freezes the panel — you can immediately keep working on other bills without refreshing the page.',
      },
    ],
  },
  {
    v: 'v2026.07.11.661',
    date: '2026-07-11',
    title: 'Light mode — secondary text is now dark and readable',
    items: [
      {
        type: 'fix',
        text: 'Secondary/muted text in Light mode (timestamps, sub-labels, version tags, empty-state messages) was washed-out light grey and hard to read — it now renders in a dark, high-contrast color across the Dashboard, Service Department, and Energy Department pages. Dark mode is unchanged.',
      },
    ],
  },
  {
    v: 'v2026.07.10.660',
    date: '2026-07-10',
    title: 'Equipment Matrix — auto-matched points can now be corrected',
    items: [
      {
        type: 'feature',
        text: 'On the Equipment Matrix "Manage Point Mappings" screen, each row in the Auto-Matched Points section now has an Edit button — click it to change the assigned category if the auto-match got it wrong.',
      },
    ],
  },
  {
    v: 'v2026.07.10.659',
    date: '2026-07-10',
    title: 'Cost Estimate now shows the labor rate right in the table',
    items: [
      {
        type: 'feature',
        text: 'The Cost Estimate tab has a new "Rate" column showing the labor rate used for each pricing row, so you can see it without opening Table Settings.',
      },
      {
        type: 'feature',
        text: 'A "Rate: $X/hr" chip now sits in the Cost Estimate toolbar next to the Budget chip — click it to open and adjust the hourly rate directly.',
      },
    ],
  },
  {
    v: 'v2026.07.10.658',
    date: '2026-07-10',
    title: 'Audit Report no longer shows a false "Fully Compliant" for equipment it never checked',
    items: [
      {
        type: 'fix',
        text: 'The ASHRAE Guideline 36 Audit Report was labeling buildings and equipment categories "Fully Compliant" even when there were no applicable sequences to check at all (furnaces, heaters, zone terminals, and similar equipment types Guideline 36 does not publish sequences for). Those now read "Not Applicable" (building status) and "No Applicable Sequences" (equipment rows) instead of a misleading green pass. Affects 7 of 26 buildings in the report.',
      },
    ],
  },
  {
    v: 'v2026.07.10.657',
    date: '2026-07-10',
    title: 'Bill uploads now double-check the account before overwriting a saved bill',
    items: [
      {
        type: 'fix',
        text: 'Uploading a PDF bill that only loosely matches a building/meter (by address, not by account or meter number) no longer silently overwrites an existing bill on that meter. It now gets sent to Saved Bills for you to review and assign yourself, so the correct bill data is never replaced by mistake.',
      },
      {
        type: 'fix',
        text: 'This protection now applies everywhere a bill gets saved — multi-building uploads, promoting a Saved Bill onto a meter, and auto-creating a new meter — not just the original save queue. Manually picking a destination for a bill yourself ("Change") still works exactly as before.',
      },
    ],
  },
  {
    v: 'v2026.07.10.656',
    date: '2026-07-10',
    title: 'Equipment Matrix Audit view: clearer sensor vs. sequence readiness',
    items: [
      {
        type: 'change',
        text: 'Equipment Matrix Audit view: the "Coverage %" column is now labeled "Sensor Coverage %" for clarity — same numbers as before, just a clearer name.',
      },
      {
        type: 'feature',
        text: 'Equipment Matrix Audit view: added a new "Sequence Readiness %" column next to Sensor Coverage %, showing how many of a piece of equipment\'s applicable control sequences are fully ready. Equipment types with no applicable sequences (like unit heaters or plumbing) show a neutral "N/A" instead of a misleading 0% or 100%.',
      },
    ],
  },
  {
    v: 'v2026.07.10.655',
    date: '2026-07-10',
    title: 'Audit Report visual cleanup',
    items: [
      {
        type: 'fix',
        text: 'Audit Report: the footer no longer repeats the building location a second time under the page footer.',
      },
      {
        type: 'fix',
        text: 'Audit Report: building names now appear as a clear, properly styled heading instead of blending into the surrounding text.',
      },
      {
        type: 'change',
        text: 'Audit Report: tables now use darker, more visible borders and stray rule lines between sections have been cleaned up.',
      },
      {
        type: 'fix',
        text: 'Audit Report: the footer logo graphic no longer stretches or squishes out of proportion.',
      },
    ],
  },
  {
    v: 'v2026.07.10.654',
    date: '2026-07-10',
    title: 'Cost Estimate toolbar cleanup',
    items: [
      {
        type: 'change',
        text: 'Cost Estimate: the Building and Sort filters have moved out of Table Settings and into the main toolbar so they are visible without opening a menu. The Budget is now also an always-visible toolbar control (with its own popover) instead of being hidden inside Table Settings.',
      },
    ],
  },
  {
    v: 'v2026.07.10.653',
    date: '2026-07-10',
    title: 'Fix: Equipment Matrix point counter was showing the wrong split',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix > Audit View: the header counter now shows the correct split of points that count toward ASHRAE 36 scoring vs additional points found that are not scored. It was previously double-counting every scored point and always showing zero for the second group.',
      },
    ],
  },
  {
    v: 'v2026.07.10.652',
    date: '2026-07-10',
    title: 'Fix: OCR higher-scale retry on low-confidence bills now runs',
    items: [
      {
        type: 'fix',
        text: 'Bills: when a scanned utility bill scores low confidence during OCR, the automatic higher-resolution retry (which re-scans the page at a larger scale to try to recover missing fields like billing period or kWh) was silently failing to run due to a code scoping bug -- it now actually executes as intended, giving low-quality scans a better chance to fully extract without manual review.',
      },
    ],
  },
  {
    v: 'v2026.07.10.651',
    date: '2026-07-10',
    title: "Hotfix: What's New panel showing stale version",
    items: [
      {
        type: 'fix',
        text: "The What's New panel showed an out-of-date version number on the Energy Department page. It now always shows the current version.",
      },
    ],
  },
  {
    v: 'v2026.07.09.650',
    date: '2026-07-09',
    title: 'Audit Report: compliance wording + table header fix',
    items: [
      {
        type: 'change',
        text: 'Audit Report (ASHRAE Guideline 36): compliance status wording changed from "Covered" to "Compliant" (e.g. "Fully Compliant", "Partially Compliant") throughout the Building Compliance Status table and status chips, to match ASHRAE Guideline 36 compliance language.',
      },
      {
        type: 'change',
        text: 'Audit Report: the ASHRAE Guideline 36 Sequences reference table no longer shows a per-project Status column -- that table now focuses on explaining what each sequence is; project-level status still appears on the Building Compliance Status table and Per-Building Detail.',
      },
      {
        type: 'fix',
        text: 'Audit Report: Building Compliance Status table column headers ("Equipment", "Sensor Coverage", "Sequence Readiness") no longer clip -- columns were widened and headers now wrap cleanly.',
      },
    ],
  },
  {
    v: 'v2026.07.09.649',
    date: '2026-07-09',
    title: 'BAS Trends import: smarter point matching + auto-fill',
    items: [
      {
        type: 'fix',
        text: 'BAS Trends import: point matching now recognizes more point-name variations from WebCTRL trend exports, so fewer points are skipped as unrecognized during import.',
      },
      {
        type: 'feature',
        text: 'BAS Trends import: Building and Equipment fields now auto-fill from the imported WebCTRL export instead of requiring manual entry.',
      },
    ],
  },
  {
    v: 'v2026.07.09.648',
    date: '2026-07-09',
    title: 'Project tab bar scroll arrows + compact Equipment Matrix stat tiles',
    items: [
      {
        type: 'feature',
        text: 'project tab bar: when a project has too many tabs to fit the window, left/right arrow buttons and an edge fade now appear so you can see and click to scroll to hidden tabs instead of hunting for a thin scrollbar.',
      },
      {
        type: 'change',
        text: 'Equipment Matrix > Raw View: the equipment breakdown stat tiles (Buildings, Equipment, AHU/RTU, VAV/FPB, etc.) are now a compact grid instead of oversized full-width tiles, and can be collapsed to a single "Equipment Breakdown" line via the toggle above the grid.',
      },
    ],
  },

  {
    v: 'v2026.07.09.647',
    date: '2026-07-09',
    title: 'JOCO Audit Report: fuller ASHRAE 36 summary, shorter report',
    items: [
      {
        type: 'feature',
        text: 'Reports > Audit Report: the section formerly called "Gap Details" is now "ASHRAE Guideline 36 Sequences" and lists every applicable sequence for the whole portfolio (not just the ones with problems), each with a plain-language description and a Status column so you can see what\'s fully working alongside what needs attention.',
      },
      {
        type: 'change',
        text: 'Reports > Audit Report: status labels now read "Fully Covered", "Partially Covered", and "Not Covered" instead of "Ready", "Partial", and "Critical" — clearer at a glance for anyone outside the BAS team.',
      },
      {
        type: 'change',
        text: 'Reports > Audit Report: the report is denser and shorter (39 pages down to 26 for a typical portfolio) — smaller footers and smarter page-packing for smaller buildings, with no content cut off.',
      },
    ],
  },

  {
    v: 'v2026.07.09.646',
    date: '2026-07-09',
    title: 'Fixed Baldwin bill display: empty billing periods and dead commodity clicks',
    items: [
      {
        type: 'fix',
        text: 'Utility Bills / PDF extraction: on multi-meter bills (e.g. City of Baldwin electric/water/sewer), clicking a building tab or a commodity tab (Electric/Water/Sewer) could leave the two tabs pointed at different accounts, so the "Monthly Billing Periods" list showed empty and commodity tab clicks appeared to do nothing. Both tabs now stay in sync no matter which one you click, so the periods list and account details always match what\'s selected.',
      },
      {
        type: 'fix',
        text: 'Utility Bills: a bill with no account number on the printed PDF could show a literal "_unknown" as its building tab label instead of a readable name. It now shows "Unassigned (needs review)" or the bill\'s address when available.',
      },
    ],
  },

  {
    v: 'v2026.07.09.645',
    date: '2026-07-09',
    title: 'Fixed WoodRiver gas rate showing 10x too low',
    items: [
      {
        type: 'fix',
        text: 'Utility Bills / Meter Performance: the "Total $/MMBtu Rate" for WoodRiver Energy natural gas meters (Spring Hill / Woodland Spring Middle and other MMBtu-only gas accounts) was showing a value 10 times too low (e.g. $0.52/MMBtu instead of the correct $5.25/MMBtu). This affects the rate shown on bill entries, the Meter Performance table, and any savings/cost calculations that reference the gas rate for these meters. Rates now display and calculate correctly.',
      },
    ],
  },

  {
    v: 'v2026.07.09.644',
    date: '2026-07-09',
    title: 'Equipment Matrix: fixed false "Not Ready" on Zone Temperature for VVT zone terminals',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix / Audit Report: zone terminals on Carrier VVT systems (common across the JOCO portfolio) were showing "Not Ready" for the Zone Temperature Control sequence even though they were actively controlling zone temperature. This was because heat/cool setpoints for these terminals live on the VVT master controller, not the terminal itself, so the terminal could never satisfy the old check. A terminal reporting zone temperature now counts as Ready for this sequence. Missing setpoint sensors are still flagged separately under "Sensors to Install" — this only changes sequence readiness, not sensor coverage. 303 JOCO rows flip from Not Ready to Ready; Sequence Readiness on the cover page moves from 35% to 43%.',
      },
    ],
  },

  {
    v: 'v2026.07.09.643',
    date: '2026-07-09',
    title: 'Equipment Matrix: fixed bad temperature readings on zone setpoint columns',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix: a few rows were showing an obviously-wrong zone setpoint (like "5.7°F") because a raw voltage or signal reading was being displayed as if it were a temperature. Those cells now show blank instead of a bogus value in Summary, Raw, and Audit views. This closes a gap left by an earlier fix that only caught the problem for newly-imported data.',
      },
    ],
  },

  {
    v: 'v2026.07.09.642',
    date: '2026-07-09',
    title: 'Audit Reports: fixed duplicate header on JOCO report pages',
    items: [
      {
        type: 'fix',
        text: "Audit Reports: the ASHRAE compliance report's Building Compliance Status section no longer shows its heading twice on continuation pages (when the table spans more than one page) — it now prints once, matching the rest of the report.",
      },
    ],
  },

  {
    v: 'v2026.07.09.641',
    date: '2026-07-09',
    title: 'Utility Data: PDF bill uploads no longer stall forever',
    items: [
      {
        type: 'fix',
        text: 'Utility Data: a bill PDF that used to get stuck and never finish extracting (spinner runs forever) now gives up after a time budget and flags itself for manual review instead of hanging the upload indefinitely.',
      },
      {
        type: 'change',
        text: 'Utility Data: bills that hit the new time budget are clearly marked as needing manual review, the same way bills with missing fields already are, so you know to check them instead of assuming they extracted cleanly.',
      },
    ],
  },

  {
    v: 'v2026.07.08.640',
    date: '2026-07-08',
    title: 'Utility Data: bills table now fits your screen',
    items: [
      {
        type: 'fix',
        text: 'Utility Data: the bills table no longer forces horizontal scrolling on widescreen monitors — columns now fill the available width correctly instead of overflowing.',
      },
      {
        type: 'fix',
        text: 'Utility Data: resizing the browser window now re-arranges the bills table columns immediately. You no longer need to hard-refresh the page for the layout to fix itself.',
      },
      {
        type: 'change',
        text: 'Energy Department: the project tabs across the top are now evenly sized, instead of varying widths that made the tab bar look uneven.',
      },
    ],
  },

  {
    v: 'v2026.07.08.639',
    date: '2026-07-08',
    title: 'PDF/OCR: batch bill uploads now show where each bill will land',
    items: [
      {
        type: 'feature',
        text: 'PDF/OCR: the batch upload queue now shows a Destination column for every bill. Bills with a verified account/meter match save automatically, just like before.',
      },
      {
        type: 'fix',
        text: 'PDF/OCR: bills that only match by address (not by account/meter number) no longer save automatically to a guessed building. Those rows now wait for you to explicitly pick the Project, Building, and Meter before saving, which fixes bills getting routed to the wrong building when two buildings share an address.',
      },
      {
        type: 'fix',
        text: 'PDF/OCR: bills saved from the batch upload queue now keep their bill PDF attached, so the original bill image is available afterward.',
      },
    ],
  },

  {
    v: 'v2026.07.08.638',
    date: '2026-07-08',
    title: 'PDF/OCR: bill extraction totals now reconcile correctly',
    items: [
      {
        type: 'fix',
        text: 'PDF/OCR: fixed a bug where an itemized charge row (like ECA Charge) could keep showing a stale value even after the bill total was auto-corrected, making the numbers on screen not add up.',
      },
      {
        type: 'fix',
        text: 'PDF/OCR: Evergy electric bills with multi-part charges now keep the rate-derived corrected amount instead of reverting to the raw OCR-read value, fixing recurring Sum Mismatch errors.',
      },
      {
        type: 'fix',
        text: 'PDF/OCR: gas (KGS) bills now sum the gas charge fields for their total-reconciliation check instead of accidentally using the electric bill field list, fixing false Sum Mismatch banners on gas bills.',
      },
      {
        type: 'change',
        text: 'PDF/OCR: two Howard Hall billing periods will now correctly show a small (about $1) genuine mismatch that was previously hidden by the gas-bill bug above — this is a real, separate extraction gap now being tracked as its own item.',
      },
    ],
  },

  {
    v: 'v2026.07.08.637',
    date: '2026-07-08',
    title: 'Cost Estimate: tier names now mean what they say',
    items: [
      {
        type: 'change',
        text: "Cost Estimate: the three tiers are redefined so their names match what they actually contain. Compliance now shows only the work strictly required by the ASHRAE 36 audit. Recommended now shows the best-value measures that fit the client's monthly budget across the chosen term (12/24/36/48 months) - no budget entered means the highest-impact items only. Full Scope now shows the complete catalog, including everything beyond compliance.",
      },
    ],
  },
  {
    v: 'v2026.07.08.636',
    date: '2026-07-08',
    title: 'Dashboard / Utility Data: Louisburg savings figure now cents-exact',
    items: [
      {
        type: 'fix',
        text: 'Dashboard tab: the Louisburg Q1 2026 Actual Savings chip now reads $9,056.01, matching the certified quarterly report to the cent. A stale saved calculation had been showing $9,056.00.',
      },
      {
        type: 'fix',
        text: 'Utility Data tab: baseline savings figures are now protected from ever serving an out-of-date saved calculation after the baseline period, bill list, or overrides change - the dashboard always shows the current numbers.',
      },
      {
        type: 'change',
        text: 'Spring Hill project header now shows 1 building (Woodland Spring Middle) instead of 8 - the other 7 have zero square footage and are fully excluded from baseline calculations, so they no longer inflate the building count shown at the top of the page. The Utility Data tab itself still lists all 8 buildings for data entry.',
      },
    ],
  },
  {
    v: 'v2026.07.08.635',
    date: '2026-07-08',
    title: 'Cost Estimate: buttons stay in the same place on every view',
    items: [
      {
        type: 'fix',
        text: 'Cost Estimate tab toolbar: the Tier buttons (Recommended / Compliance / Full Scope / Compare / Summary) and the Building filter no longer shift position when you switch between views - they now sit at the same spot on screen every time.',
      },
      {
        type: 'change',
        text: 'Cost Estimate tab toolbar: the Building and Sort dropdowns now have a fixed width so the toolbar no longer reflows differently depending on which buildings or sort options are available on a given view.',
      },
    ],
  },
  {
    v: 'v2026.07.08.634',
    date: '2026-07-08',
    title: 'Equipment Matrix: equipment types corrected for life-safety and lighting-panel points',
    items: [
      {
        type: 'fix',
        text: "Equipment Matrix: life-safety shutdown relays (like the Fireman's AHU Shutdown and Emergency Ventilation Shutdown) are no longer counted as air handlers - they now show under a new Life-Safety / Controls category.",
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: lighting control panels (Interview room and GLPP lighting groups, elevator lobby lighting) are no longer counted as air handlers - they now show under Lighting.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: stairwell pressurization fans are no longer counted as air handlers - they now show as Exhaust Fans, matching what they actually are.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: equipment names like "Multizone VAV AHU (DOAS)" now classify correctly as DOAS units instead of falling back to a generic AHU label.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: security elevator equipment tagged with an AC unit number (e.g. "AC-6") now classifies as AC instead of Elevator.',
      },
    ],
  },
  {
    v: 'v2026.07.08.633',
    date: '2026-07-08',
    title: 'Audit Report: clearer Gap Details labels and a cleaner Building Infrastructure section',
    items: [
      {
        type: 'fix',
        text: 'Audit Report, Gap Details table: rows that support an ASHRAE 36 sequence but do not have their own code citation now say "Prerequisite" instead of showing a blank cell.',
      },
      {
        type: 'fix',
        text: "Audit Report: the box outline around the Building Infrastructure section has been removed to match the rest of the report's spacing style.",
      },
      {
        type: 'change',
        text: 'Audit Report: Building Infrastructure notes (not part of ASHRAE 36 scoring) are now an opt-in checkbox in the report modal, unchecked by default, instead of always appearing.',
      },
    ],
  },
  {
    v: 'v2026.07.08.632',
    date: '2026-07-08',
    title: 'Project tab bar: Settings moved to the end, no more truncated labels',
    items: [
      {
        type: 'fix',
        text: 'Project Settings is now always the last tab in the project tab bar instead of sitting in the middle.',
      },
      {
        type: 'fix',
        text: 'Tab bar buttons are now evenly spaced with their full labels visible — no more cut-off tab names at narrower window widths.',
      },
    ],
  },
  {
    v: 'v2026.07.07.631',
    date: '2026-07-07',
    title: 'Cost Estimate tab: Fit to Budget on the Recommended view',
    items: [
      {
        type: 'feature',
        text: 'Cost Estimate tab, Recommended view: new "Fit to Budget" option — when a recurring budget is set, preview exactly which measures fit within it, apply with one click, and undo safely. Your own checkbox choices are always preserved.',
      },
    ],
  },
  {
    v: 'v2026.07.07.630',
    date: '2026-07-07',
    title: 'Cost Estimate tab: see how the total compares to your budget',
    items: [
      {
        type: 'feature',
        text: 'Cost Estimate tab: every pricing view now shows how the total compares to the client budget you entered — green when within budget, with the exact dollars and percent when over.',
      },
    ],
  },
  {
    v: 'v2026.07.07.629',
    date: '2026-07-07',
    title: 'Cost Estimate tab: enter a budget in Table Settings',
    items: [
      {
        type: 'feature',
        text: 'Cost Estimate tab: under Table Settings, you can now enter a client budget — either a one-time project financing amount spread over a chosen term, or a recurring monthly/quarterly/annual amount. The on-screen budget-versus-total comparison arrives in the next update.',
      },
    ],
  },
  {
    v: 'v2026.07.07.628',
    date: '2026-07-07',
    title: 'Cost Estimate tab: merged rows get two editable quantities',
    items: [
      {
        type: 'feature',
        text: 'Cost Estimate tab: combined hardware + labor line items now have two editable quantity boxes, one for each part, instead of fixed ##/## text. This closes out the full Cost Estimate redesign.',
      },
    ],
  },
  {
    v: 'v2026.07.07.627',
    date: '2026-07-07',
    title: 'Cost Estimate tab: sensor-only rows now explain what they enable',
    items: [
      {
        type: 'improvement',
        text: 'Cost Estimate tab: line items for stand-alone $0 sensor/point rows now show "Enables: <sequence name>" in the Impact column, instead of looking like they have no impact at all.',
      },
    ],
  },
  {
    v: 'v2026.07.07.626',
    date: '2026-07-07',
    title: 'Cost Estimate tab: Top ROI panel shows every qualifying measure',
    items: [
      {
        type: 'improvement',
        text: 'Cost Estimate tab: the Top Return-on-Investment panel now shows every qualifying measure in full instead of stopping at the first four with a scrollbar.',
      },
    ],
  },
  {
    v: 'v2026.07.07.625',
    date: '2026-07-07',
    title: 'Cost Estimate tab: legend, stable layout, and a new Summary view',
    items: [
      {
        type: 'feature',
        text: 'Cost Estimate tab: new legend popover explains what each symbol and badge on the table means.',
      },
      {
        type: 'feature',
        text: 'Cost Estimate tab: new Summary sub-tab shows per-building totals at a glance instead of scrolling the full item list.',
      },
      {
        type: 'improvement',
        text: 'Cost Estimate tab: the tier toolbar no longer shifts position when you switch between Recommended and Compare — it stays put.',
      },
      {
        type: 'improvement',
        text: 'Cost Estimate tab: the footer always shows the selected tier and the savings note, even after edits, instead of disappearing.',
      },
      {
        type: 'improvement',
        text: 'Cost Estimate tab: Hours now has its own column instead of sharing space with the parts price, so labor time is easier to read.',
      },
      {
        type: 'improvement',
        text: 'Cost Estimate tab: long building, item, type, and equipment names now clip cleanly instead of stretching the table — hover to see the full name.',
      },
    ],
  },
  {
    v: 'v2026.07.06.624',
    date: '2026-07-06',
    title: 'Cost Estimate: even rows, aligned columns, and sorting',
    items: [
      {
        type: 'fix',
        text: 'Cost Estimate: every table row is now the same height — savings details moved into a compact badge with the full text on hover.',
      },
      {
        type: 'fix',
        text: 'Cost Estimate: columns are now the same width in all three tiers instead of shifting with their contents.',
      },
      {
        type: 'feature',
        text: 'Cost Estimate: new Sort selector — keep the default order, put the best-return building first, or rank every line item by best return across all buildings.',
      },
      {
        type: 'improvement',
        text: 'Cost Estimate: rows that need no new hardware now say "No hardware needed" instead of "IO Only".',
      },
    ],
  },
  {
    v: 'v2026.07.06.623',
    date: '2026-07-06',
    title: 'Bill deletion made reliable',
    items: [
      {
        type: 'fix',
        text: 'Utility Data: deleting a bill now always acts on the meter you are viewing, and if the app ever cannot resolve which meter you mean, it shows a warning message instead of silently doing nothing.',
      },
    ],
  },
  {
    v: 'v2026.07.04.622',
    date: '2026-07-04',
    title: 'Cost Estimate: related items now share one row',
    items: [
      {
        type: 'improvement',
        text: 'Cost Estimate: a sensor and the control sequence it enables now appear together on a single row with a combined price, instead of split across two phase sections.',
      },
      {
        type: 'improvement',
        text: 'Cost Estimate: the Phase 1 Hardware / Phase 2 Programming Labor divider rows are gone — items are grouped by building only, making the table shorter and easier to read.',
      },
    ],
  },
  {
    v: 'v2026.07.04.621',
    date: '2026-07-04',
    title: 'Cost Estimate: table no longer gets squeezed',
    items: [
      {
        type: 'fix',
        text: 'Cost Estimate: the pricing table keeps a usable minimum height even with the Top Return-on-Investment card expanded — no more sliver-thin table on smaller windows.',
      },
      {
        type: 'improvement',
        text: 'Cost Estimate: the Top Return-on-Investment card scrolls within itself when it holds many measures, instead of pushing the table off screen.',
      },
    ],
  },
  {
    v: 'v2026.07.04.620',
    date: '2026-07-04',
    title: 'Cost Estimate tab: simpler toolbar and clearer disclaimer',
    items: [
      {
        type: 'improvement',
        text: 'Cost Estimate: pricing settings (Price Basis, Net multiplier, Contract %, Hourly Rate, Fan energy %) and column visibility now live together under one ⚙ Table Settings button in the toolbar.',
      },
      {
        type: 'fix',
        text: 'Cost Estimate: the Table Settings window now reopens correctly after changing a value.',
      },
      {
        type: 'improvement',
        text: 'Cost Estimate: the measurement & verification disclaimer now appears inside the Top Return-on-Investment summary card instead of the page footer, and always displays even when few measures qualify.',
      },
    ],
  },
  {
    v: 'v2026.07.04.619',
    date: '2026-07-04',
    title: 'Baseline freeze now preserves manual adjustments',
    items: [
      {
        type: 'fix',
        text: 'Utility Data -> Baseline: freezing or re-freezing a baseline no longer erases manually entered monthly baseline values or cost-savings adjustments -- they are preserved exactly.',
      },
    ],
  },
  {
    v: 'v2026.07.03.618',
    date: '2026-07-03',
    title: 'Cost Estimate tab: clearer summaries, smarter sorting, cleaner notes',
    items: [
      {
        type: 'change',
        text: 'Cost Estimate tab: the Top ROI savings summary now starts collapsed and remembers whether you last left it open or closed.',
      },
      {
        type: 'change',
        text: 'Cost Estimate tab: Top ROI summary text now uses clear, plain-language descriptions instead of internal research citations.',
      },
      {
        type: 'feature',
        text: 'Cost Estimate tab: the Recommended tier now lists buildings ordered by best value (highest return) first, instead of a fixed building order.',
      },
      {
        type: 'fix',
        text: 'Cost Estimate tab: the Notes column is now consistent for every row — a single-line note with the full text available on hover, instead of some rows stretching taller to show the whole note.',
      },
    ],
  },
  {
    v: 'v2026.07.03.617',
    date: '2026-07-03',
    title: 'ASHRAE 36 Audit Report: cleaner status labels, plain-language scoring, and consistent styling',
    items: [
      {
        type: 'change',
        text: 'Audit Report: buildings at 100% sensor coverage now show just "Ready" instead of "Ready 12/12 sensors" — the fraction only appears when coverage is below 100%.',
      },
      {
        type: 'feature',
        text: 'Audit Report: a plain-language explanation of the Ready / Partial / Critical scoring now appears under the summary table — Ready means the ASHRAE 36 baseline is met, Partial means some sensors and sequences are in place but more work is needed, Critical means the building lacks what it needs to run the sequences at all.',
      },
      {
        type: 'change',
        text: 'Audit Report: the Recommendations section has been removed — Gap Details already lists the same findings tied to the specific ASHRAE 36 requirement each one is missing, so removing Recommendations eliminates a confusing duplicate section (the Audit Report is now 40 pages).',
      },
      {
        type: 'fix',
        text: 'Audit Report and Service Proposal: vague savings ranges like "10-25% fan energy savings" have been replaced with plain descriptions of what each fix actually does.',
      },
      {
        type: 'change',
        text: "Audit Report and Service Proposal: remaining colored backgrounds and colored section headings have been replaced with plain black text and grey rules, matching the rest of the report's simplified design.",
      },
    ],
  },
  {
    v: 'v2026.07.03.616',
    date: '2026-07-03',
    title: 'Audit Report and Service Proposal: footer page numbers, uniform rows, and copy fixes',
    items: [
      {
        type: 'fix',
        text: 'Audit Report and Service Proposal: page numbers are now visible in the footer of every page (they were being painted over and hidden before).',
      },
      {
        type: 'fix',
        text: 'Audit Report: summary table rows are now a uniform height, so two-line building names no longer make some rows taller than others.',
      },
      {
        type: 'change',
        text: "Audit Report header now reads 'ASHRAE 36 Audit Report' throughout (was missing the word 'Report' in most places).",
      },
      { type: 'fix', text: "Service Proposal: the exported PDF filename no longer includes 'ASHRAE 36'." },
      {
        type: 'change',
        text: 'Service Proposal: the project timeline now starts at installation — the Site Assessment step was removed since the assessment is already complete by the time a proposal exists.',
      },
      {
        type: 'change',
        text: "Audit Report and Service Proposal: the 'What Happens Next' and 'Ready to Move Forward?' closing sections have been removed.",
      },
      {
        type: 'change',
        text: 'Note: the Audit Report is now 41 pages (was 40) because the uniform row heights fit slightly fewer rows per page.',
      },
    ],
  },
  {
    v: 'v2026.07.03.615',
    date: '2026-07-03',
    title: 'Equipment Matrix: control-voltage signals no longer misread as setpoints',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix: control-voltage signals (like a 5.7 V cooling output) are no longer misread as zone temperature setpoints — six affected readings across JOCO now show correctly, and the raw point values remain visible in the point drawer.',
      },
    ],
  },
  {
    v: 'v2026.07.03.614',
    date: '2026-07-03',
    title: 'Cost Estimate tab: clearer table layout',
    items: [
      {
        type: 'change',
        text: 'The Cost Estimate table now shows visible grid lines between rows and columns, making it easier to read across a wide table.',
      },
      {
        type: 'change',
        text: 'Cost Estimate column headers are now single-line and shorter (e.g. "Contract" instead of "Contract (40% List)"), so they no longer take up extra vertical space.',
      },
      {
        type: 'fix',
        text: 'Fixed the frozen Building column on the Cost Estimate tab showing ghosted, overlapping text bleeding through from other columns when scrolling sideways.',
      },
      {
        type: 'feature',
        text: 'The Include column header on the Cost Estimate tab now has a select-all checkbox to quickly check or uncheck every visible row at once.',
      },
    ],
  },
  {
    v: 'v2026.07.03.613',
    date: '2026-07-03',
    title: 'PDF/OCR: cleaner multi-meter utility bill batches',
    items: [
      {
        type: 'fix',
        text: "Multi-meter utility bill uploads now show clean building names on each bill chip — garbled scans get a plain 'needs review' label instead of OCR noise.",
      },
      {
        type: 'fix',
        text: 'Each building chip now shows the real number of billing periods for that account, instead of always showing (0).',
      },
      {
        type: 'fix',
        text: 'A batch of bills with unresolved warnings now shows an accurate amber warning banner instead of a false green all-clear when the newest bill happens to be clean.',
      },
    ],
  },
  {
    v: 'v2026.07.03.612',
    date: '2026-07-03',
    title: 'Utility Data: clearer baseline badges',
    items: [
      {
        type: 'feature',
        text: 'Utility Data baseline badges now show three clear states instead of one confusing warning — frozen (locked in), saved without weather data, or no saved regression yet — with plain-language explanations when you hover over each one.',
      },
      {
        type: 'change',
        text: 'Saving a baseline without weather data now warns you with a clear message instead of showing a plain success message that looked identical to a normal save.',
      },
    ],
  },
  {
    v: 'v2026.07.02.611',
    date: '2026-07-02',
    title: 'Cleaner client reports: Audit Report and Cost Estimate pages',
    items: [
      {
        type: 'fix',
        text: "Audit Report / Cost Estimate proposal pages now show clean client-ready 'Why It Matters' summaries with no internal engineering notes, warning symbols, or priority tags mixed in.",
      },
      {
        type: 'fix',
        text: 'Point Inventory table in the Audit Report now paginates cleanly across pages instead of overflowing and overlapping the footer on projects with many buildings.',
      },
    ],
  },
  {
    v: 'v2026.07.01.610',
    date: '2026-07-01',
    title: 'Manage Point Mappings: fixed already-mapped points',
    items: [
      {
        type: 'fix',
        text: "Manage Point Mappings: points you've already mapped no longer show up as 'needs mapping' \u2014 they now appear in a 'Custom Overrides' section, and the unmatched count is accurate.",
      },
    ],
  },
  {
    v: 'v2026.07.01.609',
    date: '2026-07-01',
    title: 'Equipment Matrix labels + baseline trust indicator',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix: many points now show their specific category name (e.g. "Air Source Minimum") instead of a generic catch-all bucket, making Manage Point Mappings easier to scan.',
      },
      {
        type: 'feature',
        text: 'Utility Data: meters now show a lock or warning badge indicating whether their baseline is frozen or still auto-updating, plus a building-level "X of Y meters frozen" count and a toast when a baseline is auto-copied from a sibling meter.',
      },
    ],
  },
  {
    v: 'v2026.07.01.608',
    date: '2026-07-01',
    title: 'App-wide scroll fix at narrow window sizes',
    items: [
      {
        type: 'fix',
        text: 'Fixed: the dashboard now scrolls correctly at any window size, including half-screen and narrower; Service Department tabs scroll properly.',
      },
    ],
  },
  {
    v: 'v2026.06.30.607',
    date: '2026-06-30',
    title: 'Manage Point Mappings scroll fix',
    items: [
      {
        type: 'fix',
        text: 'Fixed: the Manage Point Mappings window now scrolls properly to reach all points.',
      },
    ],
  },
  {
    v: 'v2026.06.30.606',
    date: '2026-06-30',
    title: 'Evergy bill sum-mismatch fix',
    items: [
      {
        type: 'fix',
        text: 'Fixed: Evergy bills with a "Comparative Usage Information" table on the page could show a Sum Mismatch warning and an incorrect EER charge amount — the extractor no longer gets confused by that table when reading charge amounts.',
      },
    ],
  },
  {
    v: 'v2026.06.30.605',
    date: '2026-06-30',
    title: 'Popup scroll fix and Equipment Matrix auto-mapping',
    items: [
      {
        type: 'fix',
        text: 'Fixed: the What’s New popup no longer blocks scrolling — it closes automatically when you navigate to another view.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix → Manage Point Mappings: removed the ‘review before accepting’ suggestions list; those points now map automatically.',
      },
    ],
  },
  {
    v: 'v2026.06.30.604',
    date: '2026-06-30',
    title: "What's New popup fixed, PDF extraction scroll + batch mismatch fixes",
    items: [
      {
        type: 'fix',
        text: "Fixed: the What's New popup could block scrolling on every tab — it no longer blocks scroll and won't keep reappearing.",
      },
      {
        type: 'fix',
        text: 'Fixed: Energy Department → Bill Extraction — you can now scroll down to see the extracted bill data after running OCR.',
      },
      {
        type: 'feature',
        text: 'New: Energy Department → Bill Extraction — view bills already extracted while the rest of a batch is still processing.',
      },
      {
        type: 'fix',
        text: 'Fixed: batch bill extraction now applies the same charge corrections as single-file mode, removing false Sum Mismatch warnings.',
      },
    ],
  },
  {
    v: 'v2026.06.30.603',
    date: '2026-06-30',
    title: 'Equipment Matrix → Manage Point Mappings: scrollbar visible and mouse-wheel improved',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix → Manage Point Mappings: the scrollbar track is now visually distinct from the modal background so it is clearly visible and easier to grab, and mouse-wheel scrolling now moves the list correctly regardless of mouse or driver settings.',
      },
    ],
  },
  {
    v: 'v2026.06.30.602',
    date: '2026-06-30',
    title: 'Equipment Matrix → Manage Point Mappings: scroll now works over dropdowns',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix → Manage Point Mappings: the list now scrolls with the mouse wheel even when the pointer is over a category dropdown, and the scrollbar is wider and easier to grab.',
      },
    ],
  },
  {
    v: 'v2026.06.30.601',
    date: '2026-06-30',
    title: 'Zoom controls on Saved Bills and Energy Savings tables',
    items: [
      {
        type: 'feature',
        text: 'Energy Department → Utility Data: the Saved Bills and Energy Savings Measures tables now have zoom in/out controls to fit more rows on screen.',
      },
    ],
  },
  {
    v: 'v2026.06.30.600',
    date: '2026-06-30',
    title: 'Utility Data: ECM Calculator button removed from building header',
    items: [
      {
        type: 'change',
        text: 'Energy Department → Utility Data: The ECM Calculator button no longer appears in the building detail header. ECM calculators are still available from the sidebar under “ECM Calculators.”',
      },
    ],
  },
  {
    v: 'v2026.06.30.599',
    date: '2026-06-30',
    title: "What's New popup wider + single scroll; Energy Savings delete fix",
    items: [
      {
        type: 'change',
        text: "Energy Department → What's New popup: now opens wider with the latest version shown full-width and a single smooth scroll for older versions.",
      },
      {
        type: 'fix',
        text: 'Energy Department → Energy Savings Measures table: deleting a measure now removes the row immediately instead of requiring a tab switch to take effect.',
      },
    ],
  },
  {
    v: 'v2026.06.29.598',
    date: '2026-06-29',
    title: 'Equipment Matrix categories overhauled; bill extraction memory buildup fixed',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix → Manage Point Mappings: Every BAS point now lands in a clearly-named category — no more points hidden or dumped in a generic “Other” bucket.',
      },
      {
        type: 'fix',
        text: 'Utility Data bill extraction: Fixed a memory buildup when extracting several PDF bills in a row.',
      },
    ],
  },
  {
    v: 'v2026.06.29.597',
    date: '2026-06-29',
    title: 'ASHRAE 36 Audit Report redesigned Gap Details page; Utility tab scroll fixed',
    items: [
      {
        type: 'change',
        text: 'Audit Report — The "Estimated Cost" page is now called "Gap Details." It shows a 3-column table (gap, ASHRAE section, and why it matters) instead of a cost summary. Status labels changed from colored badges to plain text ("Installed" / "Not found in this export"). Callout headings are now black instead of orange or blue.',
      },
      {
        type: 'change',
        text: 'Audit Report — All gap descriptions (the "Why It Matters" column) have been shortened to a single concise sentence. The previous 2–3 sentence explanations have been replaced with tighter technical summaries.',
      },
      {
        type: 'fix',
        text: 'Energy Department — The Utility tab now scrolls correctly. Previously, short bill lists left a large dark void below the last row, and large bill tables pushed the horizontal scrollbar off-screen. Both are fixed: content is now sized to its rows, and the scroll body is capped to the visible workspace height.',
      },
    ],
  },
  {
    v: 'v2026.06.26.596',
    date: '2026-06-26',
    title: 'Audit Report: Cost Estimate section no longer crashes when no pricing catalog is loaded',
    items: [
      {
        type: 'fix',
        text: 'Audit Report — The Cost Estimate section (Page 3 of the ASHRAE-36 report) no longer crashes with a JavaScript error when a project has no pricing catalog imported. The section now renders correctly even with an empty catalog, showing a blank estimate table instead of a white page.',
      },
    ],
  },
  {
    v: 'v2026.06.25.595',
    date: '2026-06-25',
    title: 'Equipment Matrix: F-# furnace units now classify and score correctly when named with a room prefix',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix — Furnace units named with a room prefix (e.g. "Front Entry - F-4", "Kitchen/Lounge - F-2") now correctly appear in the Furnace category and receive ASHRAE-36 §5.18 scoring. Previously, units imported before v595 would appear as Unrecognized or Other because the classifier only matched bare names like "F-2". The fix applies automatically when the Equipment Matrix loads — no re-import needed.',
      },
    ],
  },
  {
    v: 'v2026.06.25.594',
    date: '2026-06-25',
    title: 'Equipment Matrix: Furnace / single-zone packaged units now scored against ASHRAE-36 §5.18',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix — Audit View now rates Furnace / single-zone packaged units against the ASHRAE-36 §5.18 standard (previously showed N/A). Five core points are required: Supply Air Temp, Supply Fan Status, Zone Temp, Zone Cooling Setpoint, and Zone Heating Setpoint. DX Cooling Stage and Gas Heat Stage count as required when those capabilities are present on the unit (config-gated). OA Damper and zone humidity are optional bonus points.',
      },
    ],
  },
  {
    v: 'v2026.06.25.593',
    date: '2026-06-25',
    title: 'Equipment Matrix: one-click fuzzy point suggestions + alias status management in Manage Mappings',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix — Manage Mappings now shows a "Suggested (N)" section listing BAS points the system thinks it can map automatically. Click Accept to confirm a suggestion (it appears in Coverage immediately) or Dismiss to remove it. Only accepted suggestions count toward Coverage % — pending and dismissed entries are ignored.',
      },
      {
        type: 'feature',
        text: 'Equipment Matrix — alias entries now carry a status (accepted/pending/dismissed). Backward-compatible: existing aliases with no status are treated as accepted.',
      },
    ],
  },
  {
    v: 'v2026.06.25.592',
    date: '2026-06-25',
    title:
      'Equipment Matrix custom aliases now apply in both views; Pricing Estimator Compliance tab Include checkboxes now work',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix — custom point aliases (set in Manage Mappings) now apply correctly in both the Audit table and the ASHRAE-36 Report. Previously, aliases only affected one of the two views.',
      },
      {
        type: 'fix',
        text: 'Pricing Estimator — on the Compliance tab, IO-only rows now show a working Include checkbox instead of a dash. You can now include or exclude those rows from the estimate.',
      },
    ],
  },
  {
    v: 'v2026.06.25.591',
    date: '2026-06-25',
    title: 'Equipment Matrix: more BAS points recognized, new Occupancy Sensor and Return Air Enthalpy audit columns',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix now recognizes more BAS points (exhaust fan status, occupancy sensors, return air enthalpy) and adds Occupancy Sensor + Return Air Enthalpy audit columns (these only count toward Coverage % for units you mark as having them).',
      },
    ],
  },
  {
    v: 'v2026.06.25.590',
    date: '2026-06-25',
    title: 'Equipment Matrix: ASHRAE Points and Other BAS Points counts fixed for WebCTRL-imported equipment',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix Audit view — the "ASHRAE Points" and "Other BAS Points" count cells and their column sorting now display correctly for WebCTRL-imported equipment (previously showed "--" and sorted as zero). Enriched-CSV and JOCO rows are unchanged.',
      },
    ],
  },
  {
    v: 'v2026.06.25.589',
    date: '2026-06-25',
    title: 'Equipment Matrix Summary and ASHRAE-36 Report: Other Points now visible everywhere',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix Summary view now has an "Other Points" column showing the count of BAS points that fall outside ASHRAE-36 categories for each building, with a footer total — so you can see at a glance how many unclassified points exist across your portfolio.',
      },
      {
        type: 'feature',
        text: 'ASHRAE-36 audit reports now include a "Point Inventory" page with 4 summary cards (total ASHRAE points, total other points, buildings, and coverage), a per-building breakdown table, and a footnote clarifying that Other Points are informational only and do not affect your Coverage %.',
      },
    ],
  },
  {
    v: 'v2026.06.25.588',
    date: '2026-06-25',
    title: 'Equipment Matrix: every BAS point is now accounted for in Audit view',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix Audit view now shows an "Other BAS Points" column — any BAS point that falls outside the ASHRAE-36 categories gets an auto-key and is counted here, with a click-to-view detail panel so you can see exactly which points are unmatched. The points counter splits into "N ASHRAE Points + N Other Points" so nothing is hidden.',
      },
      {
        type: 'fix',
        text: 'Auto-keyed "Other" points are firewalled from ASHRAE-36 Coverage % — they can never inflate your compliance score, no matter how many unmatched points exist.',
      },
    ],
  },
  {
    v: 'v2026.06.24.587',
    date: '2026-06-24',
    title: 'Equipment Matrix: Manage Mappings list is cleaner — BAS diagnostic and fault/alarm points hidden',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix Manage Mappings (Audit view) now hides BAS-internal diagnostic, fault, alarm, and coordination points — names like Diagnostic:, latched-failure, VVT coordination, Active Fault/Error, and booster pump ops — so the unmatched list shows only real equipment points that need attention.',
      },
    ],
  },
  {
    v: 'v2026.06.24.586',
    date: '2026-06-24',
    title:
      'Cost Estimate tab restructured: 3-tier Cost Estimate (Recommended / Compliance / Full Scope) plus a Compare view, collapsible Top ROI panel, Include column on every row',
    items: [
      {
        type: 'feature',
        text: 'Cost Estimate now has four tabs — Recommended (best-ROI subset), Compliance (all required items), Full Scope (Compliance plus FDD Reporting), and Compare (side-by-side totals) — so you can instantly see the cost difference between scope options.',
      },
      {
        type: 'feature',
        text: 'The Top ROI Measures panel at the top of the Cost Estimate tab now has a collapse/expand chevron so you can hide it when working on the detailed line-item table below.',
      },
      {
        type: 'feature',
        text: 'Every row in the Cost Estimate table now shows an Include checkbox, giving you full control over which line items are counted in the totals without removing them from the list.',
      },
      {
        type: 'fix',
        text: 'The Notes column in Cost Estimate no longer shows redundant hours and rate text for labor rows — that information is already in the Hours column. Any blocked/partial counts are now shown in the Equipment column where they belong.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix Audit view no longer shows VFD Integration and Supply/Return Duct as equipment rows — these are BAS sub-programs, not real equipment, and were skewing sensor counts and averages.',
      },
    ],
  },
  {
    v: 'v2026.06.24.585',
    date: '2026-06-24',
    title: 'Equipment Matrix: phantom rows removed, plant points mapped',
    items: [
      {
        type: 'fix',
        text: 'VFD Integration and Supply/Return Duct entries no longer appear as equipment rows in the Audit and Summary views — they are BAS sub-programs, not real equipment, and were skewing equipment counts and averages.',
      },
      {
        type: 'feature',
        text: 'Equipment Matrix now recognizes chiller-plant points: chilled water supply and return temperature, condenser water supply and return temperature, chilled water differential pressure and flow, hot water supply and return temperature, cooling tower fan speed, and plant pump-related points. These now map to the correct columns instead of appearing as unmatched.',
      },
    ],
  },
  {
    v: 'v2026.06.23.584',
    date: '2026-06-23',
    title: 'Equipment Matrix: more points recognized, more noise hidden',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix now recognizes occupancy-mode points, energy-recovery ventilator exhaust temperature and wheel speed, air-source heat pump cooling and heating requests, air-source duct static pressure, and outside-air CFM setpoints — these points now map to the correct columns instead of appearing as unmapped.',
      },
      {
        type: 'fix',
        text: 'About 530 additional non-HVAC noise points are now hidden from the Manage Mappings list: compressor/refrigerant circuit points (suction pressure, superheat, subcool), electrical metering channels (kW, kWh, kVAR and per-phase variants), communications-failure alarms, sump points, safety-shutdown and fireman\'s-panel shutdown sequences, and generic "status is on/off" points.',
      },
    ],
  },
  {
    v: 'v2026.06.23.583',
    date: '2026-06-23',
    title: 'Fixed false "changes may not be saved" warning on Energy Department page',
    items: [
      {
        type: 'fix',
        text: 'The browser no longer shows a "changes you made may not be saved" warning when leaving the Energy Department page if you haven\'t actually edited anything. The warning still appears when you have genuine unsaved changes.',
      },
    ],
  },
  {
    v: 'v2026.06.23.582',
    date: '2026-06-23',
    title: 'Equipment Matrix: ~500 more noise points hidden, more setpoint and energy-recovery points recognized',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix now hides ~500 additional non-HVAC BAS points that were cluttering the Manage Mappings list — including variable-frequency drive sub-objects, electrical metering channels (Phase A/B/C current, voltage, power), WebCTRL fault-status mirrors, automatic transfer switches, life-safety sequences, and water softeners.',
      },
      {
        type: 'feature',
        text: 'Lennox RTU occupancy points (e.g. "Lennox Occupied Status") now map to the Scheduled Occupied column in the Equipment Matrix.',
      },
      { type: 'feature', text: 'Active Supply Temperature Setpoint points now map to the SAT Cool Setpoint column.' },
      {
        type: 'feature',
        text: 'Energy Recovery Ventilator (ERV) equipment now contributes to supply air temperature, return air temperature, and exhaust fan speed columns.',
      },
    ],
  },
  {
    v: 'v2026.06.23.581',
    date: '2026-06-23',
    title: 'Multi-building PDF import: assign periods to buildings and save all at once',
    items: [
      {
        type: 'feature',
        text: 'When an imported PDF contains multiple buildings, a review table now lets you assign each billing period to its own building and save them all at once — no more periods silently saving to the wrong building.',
      },
    ],
  },
  {
    v: 'v2026.06.23.580',
    date: '2026-06-23',
    title: 'BAS import building selector fixed; Cost Estimate table layout overhaul',
    items: [
      {
        type: 'fix',
        text: 'Import BAS Trend Data — you can now select a building in Step 1. The dropdown was stuck and empty, preventing any import from starting.',
      },
      {
        type: 'fix',
        text: 'Cost Estimate table: columns now auto-size to content (headers no longer cut off), rows are shorter, price entry cells fill their full column, the Impact column hides automatically when not applicable, and rows without a catalog price can now have a price entered manually.',
      },
    ],
  },
  {
    v: 'v2026.06.23.579',
    date: '2026-06-23',
    title: 'Gas bills in real units, PDF export fixed, faster meter setup',
    items: [
      {
        type: 'fix',
        text: 'Audit Report PDF export no longer cuts off content at the bottom of pages — tall sections now print in full.',
      },
      {
        type: 'fix',
        text: "Gas bills now show usage and rates in the meter's own unit (e.g. MMBtu), using the actual rates printed on the bill rather than derived estimates.",
      },
      {
        type: 'fix',
        text: 'Gas charge now reflects the per-site commodity charge for each location, so multi-site projects show the correct gas cost per site.',
      },
      {
        type: 'feature',
        text: 'Adding a new meter now pre-fills the building address, defaults the unit to match your other meters of that type, and shows the new meter immediately without needing a page refresh.',
      },
      {
        type: 'feature',
        text: "Buildings with no weather ZIP now automatically use the project's ZIP as a fallback, and the building ZIP field auto-fills when you enter the building's address.",
      },
      {
        type: 'fix',
        text: 'Bills table column shading is cleaner — data cells, alternating rows, and header rows now use consistent tones.',
      },
    ],
  },
  {
    v: 'v2026.06.23.578',
    date: '2026-06-23',
    title: 'Cost Estimate scrolls again; BAS CSV import auto-maps outside air columns',
    items: [
      {
        type: 'fix',
        text: 'Cost Estimate table scrolls again both vertically and horizontally, with column headers staying sticky — the table was clipped and unscrollable after the last layout update.',
      },
      {
        type: 'feature',
        text: 'BAS Trend CSV import now auto-maps "Dry Bulb" and "Wet Bulb" outside-air columns to the correct point types, and recognizes time-stamp columns named "Excel Time" (and similar formats) so imports with those column names no longer require manual field mapping.',
      },
    ],
  },
  {
    v: 'v2026.06.22.577',
    date: '2026-06-22',
    title: 'Utility Data: Import via PDF button in Bills tab',
    items: [
      {
        type: 'feature',
        text: 'Bills tab now has an "Import via PDF" button in the sticky header — click it to go straight to the PDF extraction view with the current project pre-selected and the file picker ready to open.',
      },
    ],
  },
  {
    v: 'v2026.06.22.576',
    date: '2026-06-22',
    title: 'Cost Estimate: literature ranges without bills, M&V disclaimer gated, sticky headers, editable cells',
    items: [
      {
        type: 'fix',
        text: 'Cost Estimate now shows literature-based savings percentage ranges (e.g. 5–15%) when no bills have been imported for a project — you can review ECM options before any bill data is available.',
      },
      {
        type: 'fix',
        text: 'The M&V disclaimer at the bottom of Cost Estimate is now hidden until at least one ECM row exists — it no longer appears on an empty estimate.',
      },
      {
        type: 'fix',
        text: 'Top ROI panel in Cost Estimate now populates correctly when the Both (electric + gas) utility tier is selected — it shows the recommended rows ranked by payback.',
      },
      {
        type: 'fix',
        text: 'Column headers in the Cost Estimate table are sticky again — they stay visible as you scroll down a long list of ECMs, and column widths no longer clip text.',
      },
      {
        type: 'feature',
        text: 'Qty, unit price, and Notes cells in the Cost Estimate table are now directly editable — click any cell to change the value in place.',
      },
    ],
  },
  {
    v: 'v2026.06.19.575',
    date: '2026-06-22',
    title: 'Equipment Matrix audit cells now display their value when present',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix audit cells that were highlighted green (point present) but showed no value now correctly display the value — the display lookup now falls back to the normalized points index when a direct match is not found.',
      },
    ],
  },
  {
    v: 'v2026.06.19.574',
    date: '2026-06-22',
    title: 'Baseline projections no longer go negative; frozen-regression status now flagged',
    items: [
      {
        type: 'fix',
        text: 'Projected utility spend on the baseline tab can no longer show a negative dollar amount — it is now clamped to $0 when projected savings exceed the baseline cost.',
      },
      {
        type: 'fix',
        text: 'The baseline model label now shows a warning ("Not frozen — re-save baseline") when a baseline exists but its regression model has not been frozen, instead of silently displaying "Live Model."',
      },
    ],
  },
  {
    v: 'v2026.06.19.573',
    date: '2026-06-22',
    title: 'Wood River bills now show separated charge line items',
    items: [
      {
        type: 'fix',
        text: 'Wood River gas bills now display Trigger-Fixed, Index (FOM), and Special Weather Event charges as separate line items instead of a combined block.',
      },
      {
        type: 'fix',
        text: 'Total Current Charges on gas bills no longer appears twice — the duplicate entry in the Gas section has been removed.',
      },
      {
        type: 'fix',
        text: 'Gas bill detail rows now show only the unit types actually present on the bill (e.g. Therms, Mcf) instead of showing all possible unit rows regardless of data.',
      },
      {
        type: 'fix',
        text: 'All extracted charge fields on gas bills now appear above the Total Current Charges row instead of below it.',
      },
    ],
  },
  {
    v: 'v2026.06.19.572',
    date: '2026-06-22',
    title: 'Gas bills now store usage in Therms — Spring Hill kicking-off values corrected',
    items: [
      {
        type: 'fix',
        text: 'Wood River gas bills (and any bill where usage was stored as MMBtu or CCF instead of Therms) now save the correct Therms value — MMBtu is multiplied by 10 and CCF by 1.037 so the unit is always Therms.',
      },
      {
        type: 'fix',
        text: 'The first time Energy opens after this update, existing Spring Hill gas bills whose usage was stored 10× too low (the MMBtu-as-Therms bug) are corrected automatically. A dry-run count prints to the browser console before any change is made, and a backup-download prompt appears when done.',
      },
      {
        type: 'fix',
        text: 'Gas cost-per-Therm ($/Therm) displayed on bills is now calculated against the correct Therms value, so Spring Hill rates show ~$0.42/Therm instead of ~$4.18/Therm.',
      },
    ],
  },
  {
    v: 'v2026.06.19.571',
    date: '2026-06-22',
    title: 'Bill import: two gas meters at the same building keep their own account & meter numbers',
    items: [
      {
        type: 'fix',
        text: 'When one building has two natural-gas meters (e.g. the two Spring Hill Elementary meters), importing the bill no longer overwrites one meter number with the other just because they share an address — each meter keeps its own account and meter number and matches its own meter.',
      },
    ],
  },
  {
    v: 'v2026.06.19.570',
    date: '2026-06-22',
    title: 'Cost Estimate columns no longer clip; column resize works; Bills charge columns grouped',
    items: [
      {
        type: 'fix',
        text: 'Cost Estimate table now scrolls horizontally when the window is too narrow — columns were being clipped and the scrollbar was hidden.',
      },
      {
        type: 'fix',
        text: 'Dragging a column edge to resize it in the Cost Estimate table now works correctly — column widths now stick as you drag.',
      },
      {
        type: 'fix',
        text: 'In the Bills table, kW demand columns (Facilities kW, Billed kW, TDC kW) are now grouped with the usage data instead of being mixed into the Charges section.',
      },
    ],
  },
  {
    v: 'v2026.06.19.569',
    date: '2026-06-22',
    title:
      'Cost Estimate: sticky tab fix, tab icon/label overlap fix, Recommended-tier notice, hourly-rate labor totals',
    items: [
      {
        type: 'fix',
        text: 'Cost Estimate tab no longer stays visible behind other tabs — it now hides correctly when you switch to a different section.',
      },
      {
        type: 'fix',
        text: 'Tab bar labels and icons no longer overlap when 16 tabs are visible — text is now clipped cleanly on narrower screens.',
      },
      {
        type: 'fix',
        text: 'Recommended tier in Cost Estimate now shows a notice when a measure has no available substitutions (instead of silently showing nothing).',
      },
      {
        type: 'fix',
        text: 'Labor totals in Cost Estimate now render correctly before the parts catalog loads, and update immediately when you change hourly rates.',
      },
    ],
  },
  {
    v: 'v2026.06.19.568',
    date: '2026-06-19',
    title: 'Cost Estimate: estimated annual dollar-savings ranges per measure',
    items: [
      {
        type: 'feature',
        text: "Cost Estimate Recommended tier now shows estimated annual dollar savings ranges per measure (and a portfolio total) once utility bills are imported, based on published energy-savings percentages and your building's energy use; column widths now persist correctly when columns are hidden.",
      },
    ],
  },
  {
    v: 'v2026.06.19.567',
    date: '2026-06-19',
    title:
      'Cost Estimate table polish: sticky headers, visible scrollbar, List/Net/Contract columns, programming quantity clarity',
    items: [
      {
        type: 'fix',
        text: 'Cost Estimate table column headers now stay visible while scrolling and the horizontal scrollbar is always reachable; List, Net, and Contract prices are shown side by side; and programming rows now show how many of each equipment type need a sequence (e.g. "1 of 33") with a blocked/partial breakdown.',
      },
    ],
  },
  {
    v: 'v2026.06.19.566',
    date: '2026-06-19',
    title: 'Cost Estimate: ROI-ranked Recommended tier with savings rationale',
    items: [
      {
        type: 'feature',
        text: 'Cost Estimate Recommended tier now ranks control upgrades by energy-savings impact (highest value first), shows the savings rationale and ASHRAE 36 reference per measure, highlights the top return-on-investment measures, and includes a measurement-and-verification disclaimer; the Audit Report explains the savings basis for each sequence.',
      },
    ],
  },
  {
    v: 'v2026.06.19.565',
    date: '2026-06-19',
    title: 'Cost Estimate label accuracy: equipment count, sensor type, ASHRAE section',
    items: [
      {
        type: 'fix',
        text: 'Cost Estimate now shows how many units of each type actually need a given device (e.g. "1 of 33 fan coil units") instead of the building total, labels zone-temp-only sensors correctly, and cites the right ASHRAE 36 section per equipment type.',
      },
    ],
  },
  {
    v: 'v2026.06.19.564',
    date: '2026-06-19',
    title: 'Cost Estimate accuracy + audit explanations',
    items: [
      {
        type: 'fix',
        text: 'VAV damper commands are now treated as programming (no phantom new-actuator cost -- the actuator is built into the VAV box), removing about $16,600 in list-price items that were never real hardware.',
      },
      {
        type: 'feature',
        text: 'Each line in the Cost Estimate tab now shows why it is needed and its ASHRAE 36 section reference so anyone reviewing the estimate can see the code basis at a glance.',
      },
      {
        type: 'feature',
        text: 'The Audit Report rationale table ("What Each Gap Addresses") now flows across as many pages as needed instead of overflowing a single page.',
      },
    ],
  },
  {
    v: 'v2026.06.19.563',
    date: '2026-06-19',
    title: 'City of Baldwin bill extraction fix',
    items: [
      {
        type: 'fix',
        text: 'City of Baldwin bill extraction: electric, water, and sewer charges are no longer mis-read from the usage number when a scanned bill drops the cents column (the charge is left blank for review instead of showing a wrong amount).',
      },
    ],
  },
  {
    v: 'v2026.06.18.562',
    date: '2026-06-18',
    title: 'Cost Estimate table polish',
    items: [
      {
        type: 'feature',
        text: 'Cost Estimate table polish -- adjustable programming hours per sequence, resizable/sortable/hideable columns that remember your layout, frozen item columns, and a building filter.',
      },
    ],
  },
  {
    v: 'v2026.06.18.561',
    date: '2026-06-18',
    title: 'Cost Estimate shows priced subtotal with pending-item caveat',
    items: [
      {
        type: 'feature',
        text: 'Cost Estimate now shows a running subtotal of priced items with a clear note for any items still pending a price or engineering review, instead of hiding the total until every line is priced.',
      },
    ],
  },
  {
    v: 'v2026.06.18.560',
    date: '2026-06-18',
    title: 'Audit Report now includes a Cost Estimate section',
    items: [
      {
        type: 'feature',
        text: 'Audit Report now includes a Cost Estimate section summarizing estimated hardware, programming, and recommended-package costs from the Cost Estimate tab (shows an import prompt when no pricing has been loaded).',
      },
    ],
  },
  {
    v: 'v2026.06.18.559',
    date: '2026-06-18',
    title: 'Cost Estimate: Recommended tier with auto-selected lowest-cost parts',
    items: [
      {
        type: 'feature',
        text: 'Cost Estimate tab now has a Recommended tier -- it auto-selects the lowest-cost qualifying part for each requirement (leaving sizing-critical valves and controllers on engineering-review defaults), adds optional fault-detection reporting, and lets you compare Compliance vs Recommended side by side.',
      },
    ],
  },
  {
    v: 'v2026.06.18.558',
    date: '2026-06-18',
    title: 'New Cost Estimate tab in ASHRAE 36 Audit',
    items: [
      {
        type: 'feature',
        text: "New Cost Estimate tab — turns the ASHRAE 36 audit's required sensors and control sequences into a priced scope of work. Import a pricing CSV (List, Net, and Contract pricing) and toggle each item on or off to build a live hardware + programming total per building.",
      },
    ],
  },
  {
    v: 'v2026.06.18.557',
    date: '2026-06-18',
    title: 'Audit Report PDF export fixed — clean pages, correct pagination',
    items: [
      {
        type: 'fix',
        text: 'Audit Report PDF export (open any project → Audit Report tab → Export PDF): each report page now exports as its own PDF page — no clipped rows or blank continuation pages.',
      },
      {
        type: 'fix',
        text: 'Executive Summary and Setpoint Review sections now paginate correctly across multiple pages, with the right amount of rows per page and a proper continuation header.',
      },
      {
        type: 'fix',
        text: 'Status-threshold footnote in the Executive Summary now reads Ready / Partial / Critical (≥75%, 50–74%, <50%) — matching the labels used throughout the report.',
      },
    ],
  },
  {
    v: 'v2026.06.18.556',
    date: '2026-06-18',
    title: 'Bill extraction queue: grouped view by account/meter',
    items: [
      {
        type: 'feature',
        text: 'Bill extraction queue (Energy Department → open a project → Bills tab → Extract Bills): when multiple files belong to the same account or meter, results now group into one consolidated row showing each billing period as its own column. Use the flat/grouped toggle to switch between the consolidated view and the original per-file view.',
      },
      {
        type: 'fix',
        text: 'When the same billing period appears more than once in a grouped account (duplicate-period edge case), each row keeps its own independent checkbox so you can choose exactly which bills to save.',
      },
    ],
  },
  {
    v: 'v2026.06.18.555',
    date: '2026-06-18',
    title: 'Equipment Matrix: VRF outdoor units and A/C units now have their own equipment types',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix (Energy Department → open a project → Equipment Matrix tab): VRF outdoor units now classify as “VRF Outdoor Unit” instead of Air Handler, and standalone air conditioners (units named AC-#, found in telecom rooms, elevator machine rooms, and data closets) now classify as “A/C” instead of Other. Both types are excluded from ASHRAE-36 compliance scoring where no sequence applies.',
      },
      {
        type: 'fix',
        text: 'Energy Recovery Units (ERU-# naming) now classify as “Energy Recovery Unit” alongside ERV-# units, instead of Air Handler. Destratification fans and stairwell pressurization fans now classify as Exhaust Fan.',
      },
    ],
  },
  {
    v: 'v2026.06.18.554',
    date: '2026-06-18',
    title: 'Project tabs remember last-used tab per project; fixed corrupted checkmark on bill Confirm & Save',
    items: [
      {
        type: 'fix',
        text: "Project tabs (Energy Department → open a project) now remember the last-used tab per project and no longer carry a tab selection across different projects. Switching from one project to another restores that project's own last-used tab.",
      },
      {
        type: 'fix',
        text: 'The Confirm & Save button on the bill auto-assign panel (Energy Department → Bills tab → assign a bill) now shows a correct checkmark instead of a corrupted character.',
      },
    ],
  },
  {
    v: 'v2026.06.18.553',
    date: '2026-06-18',
    title: 'Equipment Matrix Alarms column now populates for air handlers and rooftop units',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix (Energy Department → open a project → Equipment Matrix tab): the Alarms column now populates for air handlers (AHU), rooftop units (RTU), makeup air units (MAU), energy recovery ventilators (ERV), and dedicated outdoor air systems (DOAS). Alarm-relay and alarm-active status points are now recognized and mapped correctly.',
      },
    ],
  },
  {
    v: 'v2026.06.18.552',
    date: '2026-06-18',
    title: 'Equipment Matrix: furnace units, DOAS air handlers, and weather stations now classify correctly',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix (Energy Department → open a project → Equipment Matrix tab): furnace units named F-# (e.g. F-2, F-4) no longer appear as exhaust fans. They now correctly show as Furnace type. Affected rows at MedAct 51 are corrected.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: dedicated outdoor air systems (labeled "Multizone VAV AHU (DOAS)") now classify as DOAS instead of generic AHU. Three JOCO units (MedAct 1131, MedAct 1159, Courthouse DOAS-1) are corrected.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: weather station control programs (labeled "Weather Station (no HVAC)") now classify as Sensor instead of Other.',
      },
    ],
  },
  {
    v: 'v2026.06.18.551',
    date: '2026-06-18',
    title: 'Equipment Matrix: air temperature and OA damper columns now populate for Rooftop and Makeup Air Units',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix Audit View (Energy Department → open a project → Equipment Matrix tab → Audit View): Supply Air Temperature, Return Air Temperature, Mixed Air Temperature, and Outside Air Damper Position now correctly populate for Rooftop Units (RTU) and Makeup Air Units (MAU). These readings were present in the raw data but were not reaching the Audit View columns — RTU-1/RTU-2 Supply/Return/Mixed Air Temp and OA Damper Position, plus MAU-1 Supply Air Temp and OA Damper Position, now all display. MAU Return/Mixed Air Temp is correctly absent (MAU is a 100% outside-air unit with no return-air path).',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix Audit View: diagnostic fault points (e.g., "Diagnostic: Outdoor Air Damper Not Modulating") no longer leak into data columns. A global filter now prevents any point whose name starts with "diagnostic" from being mapped to a live-sensor column, eliminating false readings and column collisions caused by those fault points.',
      },
    ],
  },
  {
    v: 'v2026.06.18.550',
    date: '2026-06-18',
    title: 'Equipment Matrix Audit View: Zone Setpoint and Alarms columns for Rooftop and Makeup Air Units',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix (Energy Department → open a project → Equipment Matrix tab → Audit View): Rooftop Units and Makeup Air Units now show Zone Cooling Setpoint, Zone Heating Setpoint, Cooling Setpoint Adjust, and Heating Setpoint Adjust columns. These columns were already working for VAVs and AHUs — they now correctly capture the same data from RTU and MAU control programs.',
      },
      {
        type: 'feature',
        text: 'Equipment Matrix Audit View: an Alarms category is now tracked for Rooftop Units. The Alarm Relay point (e.g., "Alarm Relay Active") maps to the new Alarms column when present. The column is informational — absence does not count as a compliance gap.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix Audit View: Outdoor Air Temperature now appears correctly for Rooftop Units and Makeup Air Units. The broadcast OAT point was always being captured during import; the Audit View column was simply not wired to display it for these unit types. Now it does.',
      },
    ],
  },
  {
    v: 'v2026.06.18.549',
    date: '2026-06-18',
    title: 'Equipment Matrix: single-zone RTUs now correctly identified as SZ-RTU',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix (Energy Department → open a project → Equipment Matrix tab): Two single-zone rooftop units (HHW RTU-1 and RTU-2) were incorrectly showing as VAV-RTU. The fix filters out firmware-level diagnostic fault point names that were creating false VFD and airflow signals, and adds a positive single-zone check using the controls system zone-count point. SZ-RTU now displays correctly for these units.',
      },
    ],
  },
  {
    v: 'v2026.06.17.548',
    date: '2026-06-17',
    title: 'Equipment Matrix: rooftop units now appear as their own type',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix (Energy Department → open a project → Equipment Matrix tab): Rooftop units now appear as their own type — RTU, and where the data shows it, SZ-RTU / VAV-RTU / MTZ-RTU — instead of being lumped under ‘AHU / RTU’. Units the controls label as ‘Multizone VAV’ are now correctly identified as VAV-RTU.',
      },
    ],
  },
  {
    v: 'v2026.06.17.547',
    date: '2026-06-17',
    title: 'Scrolling and modal fixes: pinned headers, smoother panels',
    items: [
      {
        type: 'fix',
        text: 'The Settings and Help modal headers now stay pinned at the top as you scroll through long content lists — previously the header scrolled away and you had to scroll back up to close or switch sections.',
      },
      {
        type: 'fix',
        text: 'The "Extraction Output" sticky header in the PDF extraction panel now blends with the panel background instead of appearing darker than the surrounding surface.',
      },
      {
        type: 'fix',
        text: 'The main content area in the Energy page no longer shows a double scrollbar when the detail pane is open. The outer container was scrolling independently of the inner pane — this is resolved.',
      },
      {
        type: 'fix',
        text: 'The content scroll model is now consistent across all pages: each tab panel handles its own scrolling, and the outer content container no longer competes with it.',
      },
    ],
  },
  {
    v: 'v2026.06.17.546',
    date: '2026-06-17',
    title: 'Project tabs: Last Used Tab now works reliably',
    items: [
      {
        type: 'fix',
        text: 'When your default tab is set to "Last Used Tab," opening a project now returns you to the tab you were on last time — including after a full page reload. Previously it always fell back to the Dashboard tab. The correct tab is now remembered separately per project.',
      },
      {
        type: 'fix',
        text: "The tab underline and the tab content panel are now always in sync. Previously, reopening a project could show the wrong tab underlined while a different tab's content was displayed.",
      },
      {
        type: 'fix',
        text: 'Projects with a specific default tab configured (e.g. always open to Budget) continue to honor that setting and are not affected by the Last Used Tab change.',
      },
    ],
  },
  {
    v: 'v2026.06.17.545',
    date: '2026-06-17',
    title: 'Equipment Matrix: column resizing fixed',
    items: [
      {
        type: 'fix',
        text: 'Dragging the resize handle on any Equipment Matrix column now resizes the correct column, does not accidentally trigger a sort, persists your column widths when you return to the page, and shows a visible grab handle at the right edge of each column header — works in both Raw View and Audit View.',
      },
    ],
  },
  {
    v: 'v2026.06.17.544',
    date: '2026-06-17',
    title: 'Utility bills: orphaned-bill cleanup and live-recompute warnings',
    items: [
      {
        type: 'feature',
        text: 'A new "Clean up orphaned" button appears in the Saved Bills header bar. Clicking it finds any saved bills whose assigned project no longer exists and unassigns them — no data is deleted, bills are just returned to the unassigned pool so they can be re-imported or re-assigned.',
      },
      {
        type: 'fix',
        text: 'Bill warning flags (amber dots) in the Utility Data tab now reflect the current data every time the tab renders, not the state when the bill was last saved. Stale warnings that no longer apply disappear automatically; new warnings appear without requiring a re-save.',
      },
    ],
  },
  {
    v: 'v2026.06.17.543',
    date: '2026-06-17',
    title: 'Equipment Matrix: furnace, heater, and DOAS air-temperature points now appear in the matrix',
    items: [
      {
        type: 'fix',
        text: 'Supply air temperature, return air temperature, and mixed air temperature readings from furnace, heater, and DOAS units were silently dropped from the Equipment Matrix after those equipment types were reclassified in a recent update. They now map correctly -- open any project in the Equipment Matrix tab and look for the Supply Air Temp, Return Air Temp, and Mixed Air Temp columns on furnace and DOAS rows.',
      },
    ],
  },
  {
    v: 'v2026.06.17.542',
    date: '2026-06-17',
    title: 'Utility bills: water vs. sewer usage mismatches now flagged as warnings',
    items: [
      {
        type: 'feature',
        text: "CompanyHub now checks each building's water and sewer bills side-by-side each month. If the usage on one side is more than double the other — or if one side shows usage while the other shows zero — an amber warning flag appears on the bill row in the Utility Data tab. The flag is dismissible with a note, just like other bill warnings, and never changes any usage values.",
      },
    ],
  },
  {
    v: 'v2026.06.17.541',
    date: '2026-06-17',
    title: 'Propane: cost now distributes correctly across months when delivery total is blank',
    items: [
      {
        type: 'fix',
        text: 'Propane deliveries where the total cost field is blank no longer show $0 cost. The system now falls back to the subtotal, or calculates cost from unit price times gallons, so propane spending distributes correctly across all months in the baseline and savings calculations.',
      },
    ],
  },
  {
    v: 'v2026.06.17.540',
    date: '2026-06-17',
    title: 'Building List import: Kansas Gas Service buildings with two accounts now import correctly',
    items: [
      {
        type: 'fix',
        text: 'Buildings with two KGS gas accounts (such as Collins House at Baker University, which has accounts at two service addresses) now import as two separate meters instead of being skipped or merged — the slash-separated account and meter numbers in the Building List are split automatically.',
      },
      {
        type: 'feature',
        text: 'The Building List import now reads KGS Service Address, Account #, and Meter # columns from the spreadsheet and creates a gas meter for each account found, with the service address stored as an address alias so future bill imports route to the right meter.',
      },
    ],
  },
  {
    v: 'v2026.06.16.539',
    date: '2026-06-16',
    title: 'Saved Bills: grouped by account/meter with deduped, date-sorted timelines',
    items: [
      {
        type: 'feature',
        text: 'Saved Bills in the project panel and bill detail modal now group by account/meter — all periods for each account roll up into one consolidated, deduplicated, date-sorted timeline instead of a flat list of individual imports.',
      },
      {
        type: 'feature',
        text: 'A "Flat list" toggle lets you switch back to the old view showing every imported bill individually, including duplicates.',
      },
      {
        type: 'feature',
        text: "Each billing period now shows a source-file badge so you can see which import file(s) contributed that period's data.",
      },
    ],
  },
  {
    v: 'v2026.06.16.538',
    date: '2026-06-16',
    title: 'Equipment Matrix Audit view: zone CO2 now shows for fan-powered and dual-duct terminals',
    items: [
      {
        type: 'fix',
        text: 'Fan-Powered Boxes (FPB/FTU) and Dual-Duct Terminals (DDVAV) now show and count zone CO2 sensors in the Equipment Matrix Audit view — they were missing the CO2 category entry that VAV terminals already had.',
      },
    ],
  },
  {
    v: 'v2026.06.16.537',
    date: '2026-06-16',
    title: 'Evergy net-metering bills: generation kWh now captured separately',
    items: [
      {
        type: 'fix',
        text: 'Evergy parallel-generation (net-metering) bills are now extracted correctly. Consumption is read from the delivery meter only (e.g. 112,252 kWh), not summed with the generation meter — fixing an over-count of ~21,000 kWh per bill.',
      },
      {
        type: 'fix',
        text: 'The Parallel Generation Credit (the credit on your bill for power sent to the grid, e.g. −$10,848) is now captured in the Solar Credit field instead of being misidentified as a Bill Offset.',
      },
      {
        type: 'feature',
        text: 'A new Generation kWh field records how many kWh were generated and sent back to the grid each billing period — visible in the bill detail for facilities with on-site solar.',
      },
      {
        type: 'fix',
        text: 'Tax-Exempt Delivery is no longer falsely set on parallel-generation bills where no Tax-Exempt charge appears.',
      },
    ],
  },
  {
    v: 'v2026.06.16.536',
    date: '2026-06-16',
    title: 'Equipment Matrix Raw View: all columns load without freezing',
    items: [
      {
        type: 'feature',
        text: 'The Raw View tab now loads all dynamic-point columns without hitting any cap — previously, large datasets could silently truncate columns to stay under a cell budget. Every point in your import now appears.',
      },
      {
        type: 'fix',
        text: 'Opening the Raw View on a large dataset (hundreds of rows, many dynamic columns) no longer freezes the page. Rows are rendered in small batches so the browser stays responsive, with a loading indicator visible while the table fills in.',
      },
      {
        type: 'fix',
        text: 'Switching filters or tabs rapidly while the Raw View is still rendering no longer causes stale data to overwrite the current view — each render cancels any prior in-progress render automatically.',
      },
      {
        type: 'change',
        text: 'Dynamic-column frequency scan (which columns exist across all equipment) is now cached after the first render — repeated Raw View loads are noticeably faster.',
      },
    ],
  },
  {
    v: 'v2026.06.16.535',
    date: '2026-06-16',
    title: 'Baker/KGS gas bills: franchise fee fix and empty-page warning',
    items: [
      {
        type: 'fix',
        text: 'KGS gas bills with two Franchise Fee lines now capture both correctly — a Tesseract OCR artifact (leading underscore) on the second line was causing it to be silently skipped, leaving the bill total slightly off.',
      },
      {
        type: 'fix',
        text: 'If a PDF page cannot be read during OCR extraction, a warning toast now appears immediately — telling you which page failed and that a billing period may be missing. Previously, a blank page would cause one period to vanish with no indication.',
      },
    ],
  },
  {
    v: 'v2026.06.16.534',
    date: '2026-06-16',
    title: 'Equipment Matrix: single-zone RTUs now show zone temps and setpoints',
    items: [
      {
        type: 'feature',
        text: 'The Equipment Matrix Summary view now includes single-zone rooftop units and air handlers in the zone temperature, heating setpoint, and cooling setpoint columns — buildings with only RTUs (like an 8-RTU office) no longer show N/A for all comfort data.',
      },
      {
        type: 'fix',
        text: 'When a single-zone unit has no dedicated zone temperature sensor, its return-air temperature is used as a proxy (single-zone return air equals space air). CO2 and humidity fallbacks work the same way.',
      },
      {
        type: 'fix',
        text: 'True multizone air handlers (supply-air only, no zone setpoints) are correctly excluded so they do not skew building averages.',
      },
    ],
  },
  {
    v: 'v2026.06.16.533',
    date: '2026-06-16',
    title: 'Audit Report polish: gauges, status chips, and overflow fixes',
    items: [
      {
        type: 'fix',
        text: 'The Building Compliance Status and Setpoint Programming Review tables now paginate correctly across pages — long portfolio reports no longer overflow into the footer.',
      },
      {
        type: 'fix',
        text: "Gauge sweeps on the audit report now start at the bottom (6 o'clock) and sweep clockwise, matching the visual expectation for a progress-style gauge. Each gauge now shows a clear caption below it.",
      },
      {
        type: 'change',
        text: 'Building status is now labeled Ready, Partial, or Critical (was Good / Needs Attention / Significant Gaps), with sensor counts shown directly in the chip — for example "Partial · 349/546 sensors".',
      },
      {
        type: 'feature',
        text: 'Setpoint Programming Review now shows one averaged row per building (heating and cooling averages across all equipment), making it easier to spot buildings that are off from the ASHRAE 36 defaults.',
      },
      {
        type: 'feature',
        text: 'The needed-sensors and needed-sequences breakdown in the audit report now lists the top missing sensor types and sequences per equipment category — so you can see at a glance what to install first.',
      },
    ],
  },
  {
    v: 'v2026.06.16.532',
    date: '2026-06-16',
    title: 'Equipment Matrix: smarter classification for 1,300+ rows',
    items: [
      {
        type: 'fix',
        text: 'About 1,227 rows that showed as "Other" in the Equipment Matrix are now classified correctly — air handlers, fans, and similar equipment appear in their proper categories instead of a catch-all bucket.',
      },
      {
        type: 'fix',
        text: 'Roughly 97 rows that were filed under Hot-Water Plant are now correctly placed: furnaces go under Furnaces, unit heaters go under Heaters, and plumbing pumps (fire pumps, sump pumps, domestic water) go under Plumbing — only true hot-water circulation pumps stay in Hot-Water Plant.',
      },
    ],
  },
  {
    v: 'v2026.06.16.531',
    date: '2026-06-16',
    title: 'ASHRAE Audit Report: equipment model overhaul',
    items: [
      {
        type: 'fix',
        text: 'Equipment counts in the ASHRAE Audit Report are now accurate. Sub-parts of the same unit (supply duct, return duct, zone sensors) are consolidated into one row per physical piece of equipment, so a single air handler no longer inflates counts.',
      },
      {
        type: 'fix',
        text: 'Chiller and boiler plant programs are folded into a single plant controller row per system. Previously each pump and sequence program counted as a separate unit.',
      },
      {
        type: 'fix',
        text: 'Unit heaters that were misfiled under chilled-water plant are now correctly classified as heaters and appear under the Heaters category.',
      },
      {
        type: 'change',
        text: 'Non-HVAC equipment (lighting, electrical panels, utility meters, fire/security) is excluded from the audit equipment list and compliance scoring.',
      },
      {
        type: 'change',
        text: 'The Equipment Summary table is now a flat list by type (AHUs, VAVs, Heaters, etc.) with no tier headers, making it easier to scan totals at a glance.',
      },
    ],
  },
  {
    v: 'v2026.06.15.530',
    date: '2026-06-15',
    title: 'ASHRAE Audit: integration stubs excluded, damper write-back tracked separately',
    items: [
      {
        type: 'fix',
        text: 'ASHRAE Audit report no longer counts WebCTRL "Data Transfer - Requesting" programs as equipment. These are signal-fanout stubs (one per served floor) that were being classified as chiller/boiler plant controllers, inflating counts and producing meaningless compliance scores.',
      },
      {
        type: 'feature',
        text: 'Damper Position Write-back is now tracked as its own sequence in the audit (ASHRAE 36 §5.6.2). Units that do not expose a damper command point in the BAS export are automatically marked N/A so they do not drag down the compliance score.',
      },
      {
        type: 'change',
        text: 'Zone Temperature Control sequence no longer requires a damper command point — that requirement moved to the new Damper Write-back sequence.',
      },
    ],
  },
  {
    v: 'v2026.06.15.529',
    date: '2026-06-15',
    title: 'Audit and Quarterly reports: pages no longer overflow, PDF matches screen',
    items: [
      {
        type: 'fix',
        text: "ASHRAE Audit report pages no longer overflow on dense buildings (e.g. 40 VAV units each missing multiple sensors). A new shared page-height calculator measures each row's actual size before splitting pages, so every page fits within its boundary.",
      },
      {
        type: 'fix',
        text: 'Quarterly report Observations pages use the same height-aware paginator — buildings no longer bleed across page boundaries on dense projects.',
      },
      {
        type: 'fix',
        text: "Exported PDFs now match what you see on screen. Previously, tall report pages were clipped at a fixed 1056 px. The PDF export now captures each page's full height and slices it into correctly-sized strips.",
      },
    ],
  },
  {
    v: 'v2026.06.13.528',
    date: '2026-06-13',
    title: 'KGS bill review: auto-corrects OCR charge errors with mismatch warning',
    items: [
      {
        type: 'fix',
        text: 'Kansas Gas Service bills: when OCR mis-reads a decimal point as a digit (e.g. $2.52 scanned as $2152, then partially corrected to $2.15), the bill review panel now detects the residual and repairs the charge to the correct value. A green correction banner shows the field name, the OCR value, and what it was corrected to.',
      },
      {
        type: 'feature',
        text: 'Kansas Gas Service bills: if a charge error cannot be safely auto-corrected (ambiguous or affects a digit-loss field), a red mismatch banner now appears showing the computed sum vs. the bill total and the reason — so the discrepancy is never silently ignored.',
      },
    ],
  },
  {
    v: 'v2026.06.13.527',
    date: '2026-06-13',
    title: 'BAS Alarms: inline drill-down and Timeline time range filter',
    items: [
      {
        type: 'feature',
        text: 'BAS Alarms: clicking a bar in the By Type, By Building, or Timeline charts now shows the matching alarms in a panel directly below the chart — no tab switch needed. A filter label shows what you are viewing; click the X to clear it and return to the full chart.',
      },
      {
        type: 'feature',
        text: 'BAS Alarms: the Timeline view now has a time range selector (All / 24 hr / 5 d / 7 d / 30 d / 60 d / 90 d / 120 d / 365 d). A data-span label shows the earliest and latest dates in the imported set. Selecting a range narrows the chart without re-importing.',
      },
    ],
  },
  {
    v: 'v2026.06.13.526',
    date: '2026-06-13',
    title: 'Baseline pane now shows correct CDD or HDD by meter type',
    items: [
      {
        type: 'fix',
        text: 'The Baseline tab in Utility Bills now shows Avg CDD (Cooling Degree Days) for Electric meters and Avg HDD (Heating Degree Days) for gas and propane meters. Previously it always showed HDD regardless of meter type.',
      },
    ],
  },
  {
    v: 'v2026.06.12.525',
    date: '2026-06-12',
    title: 'Wood River gas bills + BAS Alarms interactive table',
    items: [
      {
        type: 'feature',
        text: 'Wood River Energy gas bills now import correctly — each consolidated invoice splits into 10 per-building records with correct MMbtu totals and dollar charges. Go to any Spring Hill project, open Utility Bills, and drag in a Wood River PDF.',
      },
      {
        type: 'fix',
        text: 'BAS Alarms: grid lines are now visible between rows in the Alarm Log so the table is easy to scan.',
      },
      {
        type: 'fix',
        text: 'BAS Alarms: hovering over a Description cell in the Alarm Log shows the full text in a popup tooltip. Long descriptions are no longer hidden.',
      },
      {
        type: 'feature',
        text: 'BAS Alarms: drag the edge of any column header to resize the column. Your widths are saved and restored when you come back.',
      },
      {
        type: 'feature',
        text: 'BAS Alarms: click any bar in the By Type, By Building, or Timeline charts to filter the Alarm Log to just those alarms. A label appears showing what is filtered with an X to clear it.',
      },
      {
        type: 'fix',
        text: 'BAS Alarms: the Alarm Log now opens with the newest alarm at the top instead of the oldest.',
      },
    ],
  },
  {
    v: 'v2026.06.12.524',
    date: '2026-06-12',
    title: 'BAS Alarms: cleaner table, consistent colors, better labels',
    items: [
      {
        type: 'fix',
        text: 'Alarm Log rows no longer have a red (or any colored) background. Each row now has a subtle grid line at the bottom so the table is easy to scan.',
      },
      {
        type: 'feature',
        text: 'A Description column now appears in the Alarm Log between Source and State. Long descriptions are truncated with "..." and you can hover any cell to read the full text in a popup.',
      },
      {
        type: 'fix',
        text: 'District-level alarms (BAS email failures, trend manager errors) that had no building now show as "System Wide" everywhere -- in the table, the By Building chart, and the filter dropdown -- instead of the cryptic "(System)" label.',
      },
      {
        type: 'fix',
        text: 'All three BAS Alarms charts (By Type, By Building, Timeline) now use the site teal color consistently instead of a mix of colors.',
      },
      {
        type: 'fix',
        text: 'Filter dropdowns now read "All Buildings", "All Categories", "All States", and "All" instead of showing the field name as the blank option. The Acknowledged dropdown no longer has a duplicate entry.',
      },
      {
        type: 'fix',
        text: 'The Return-to-Normal checkbox labels now read "Include Return-to-Normal events" in full instead of an abbreviated form.',
      },
    ],
  },
  {
    v: 'v2026.06.12.523',
    date: '2026-06-12',
    title: 'BAS import modals: project field no longer shown',
    items: [
      {
        type: 'fix',
        text: 'The Import BAS Alarm Data and Import BAS Trend Data modals no longer show a project field at all when opened from inside a project. The modal now goes straight to the CSV drop zone (Alarms) or Building/Equipment/CSV steps (Trends) with no redundant project context visible.',
      },
    ],
  },
  {
    v: 'v2026.06.12.522',
    date: '2026-06-12',
    title: 'BAS import modals: project auto-selected from active project',
    items: [
      {
        type: 'fix',
        text: 'Opening the Import BAS Alarm Data or Import BAS Trend Data modal from inside a project no longer asks you to pick the project again -- it was the only way to reach those modals anyway. The project is pre-selected automatically and the Building dropdown in the Trends modal is pre-populated.',
      },
    ],
  },
  {
    v: 'v2026.06.11.521',
    date: '2026-06-11',
    title: "Quill styles load from this site; What's New changelog catches up to v520",
    items: [
      {
        type: 'fix',
        text: 'Quill rich-text styles are now served from this site instead of a CDN -- eliminates the repeated Edge Tracking Prevention console warning on every page load.',
      },
      {
        type: 'fix',
        text: "The What's New popup now correctly shows changelog entries back to v518. Older entries were missing from the list before.",
      },
    ],
  },
  {
    v: 'v2026.06.11.520',
    date: '2026-06-11',
    title: 'Fix: project tab content visible again',
    items: [
      {
        type: 'fix',
        text: 'Project tab content is visible again — a hidden panel was always consuming the full page height, leaving every other tab with no room to render. All 15 project tabs are verified working.',
      },
    ],
  },
  {
    v: 'v2026.06.11.519',
    date: '2026-06-11',
    title: 'Hotfix: project tabs render again, Import Alarm Data works, alarm view refreshes after import',
    items: [
      {
        type: 'fix',
        text: 'Project tabs no longer go blank after loading — a type error in the alarm module was silently crashing the tab renderer. All 8 project tabs now display correctly.',
      },
      {
        type: 'fix',
        text: 'Import Alarm Data button in BAS Alarms is active again — the same type error was preventing the Import modal from opening.',
      },
      {
        type: 'fix',
        text: 'After importing a BAS alarm CSV, the Alarm Log view now refreshes immediately to show the imported rows without requiring a manual tab switch.',
      },
    ],
  },
  {
    v: 'v2026.06.11.518',
    date: '2026-06-11',
    title: 'BAS Alarm Log tab, sewer usage backfill, and faster bill duplicate check',
    items: [
      {
        type: 'feature',
        text: 'New Alarm Log tab in every project — import a BAS alarm CSV to see a pivot table by alarm name, a trend chart over time, and a frequency histogram. Use it to identify the top recurring alarms across your buildings.',
      },
      {
        type: 'change',
        text: 'Utility Data: on first load after this update, sewer usage may automatically backfill from water usage for months where only water was recorded. A summary toast appears and a full audit report (en_sewer_backfill_report_v1) is saved to browser storage for review in DevTools.',
      },
      {
        type: 'fix',
        text: 'Bill extraction no longer freezes the browser tab when checking a large batch of bills for duplicates — the check now yields every 5 bills and shows a progress message. Cancel is also responsive during the check.',
      },
    ],
  },
  {
    v: 'v2026.06.11.517',
    date: '2026-06-11',
    title: 'BAS Trends import improvements + KGS gas sum fix',
    items: [
      {
        type: 'fix',
        text: 'BAS Trends tab no longer shows a blank panel when opening a project — the correct project data now loads immediately.',
      },
      {
        type: 'feature',
        text: 'BAS Trends import: column mapping now shows plain-English names (Outside Air Temp, Cooling Valve %, etc.) instead of internal codes.',
      },
      {
        type: 'feature',
        text: 'BAS Trends import: Equipment Tag field now auto-suggests existing tags for the selected project/building. A warning appears if you type a name similar to an existing tag.',
      },
      {
        type: 'change',
        text: 'BAS Trends import: the Occupied Schedule step has been removed — import always uses Mon–Fri 06:00–18:00 as the default schedule.',
      },
      {
        type: 'fix',
        text: 'KGS gas early-warning check now includes Delayed Payment Charge in its sum, matching the reconciliation and bill-detail calculations.',
      },
    ],
  },
  {
    v: 'v2026.06.11.516',
    date: '2026-06-11',
    title: 'KGS gas bill fixes and smarter outlier detection',
    items: [
      {
        type: 'fix',
        text: 'KGS gas bills now correctly extract Customer Name, Service Address, GSRS and Weather Normalization credits (signed negative), Delayed Payment Charge, GasCharge line items, and Normalized Month — previously these fields were blank or wrong.',
      },
      {
        type: 'fix',
        text: 'Utility bill outlier detection now flags only order-of-magnitude errors (using a ratio band and per-day normalization), so valid seasonal swings no longer trigger false warnings.',
      },
    ],
  },
  {
    v: 'v2026.06.11.515',
    date: '2026-06-11',
    title: 'Equipment Matrix: mapping fixes and new sensor columns',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix no longer false-matches Heat Source Supply and Low Outdoor Airflow points — those readings now appear only in the correct columns.',
      },
      {
        type: 'feature',
        text: "Equipment Matrix gains six new columns: Outside Air CFM, Return Air CFM, Coil Leaving Air Temp, Valve Signal (Heating and Cooling), Building Static Pressure, Heat Source Supply, and Cool Source Supply — giving a more complete picture of each unit's airflow and hydronic status.",
      },
    ],
  },
  {
    v: 'v2026.06.11.514',
    date: '2026-06-11',
    title: 'Report: Building Baseline Data table on its own page',
    items: [
      {
        type: 'fix',
        text: 'Building Baseline Data table now prints on its own page so it is no longer clipped by the page footer.',
      },
    ],
  },
  {
    v: 'v2026.06.11.513',
    date: '2026-06-11',
    title: 'Equipment Matrix: Setpoint Adjust columns repositioned',
    items: [
      {
        type: 'change',
        text: 'Equipment Matrix now shows the Cooling Setpoint Adjust column immediately right of Cooling Setpoint, and Heating Setpoint Adjust immediately right of Heating Setpoint — making it easier to compare setpoints and their adjustments side by side.',
      },
    ],
  },
  {
    v: 'v2026.06.11.512',
    date: '2026-06-11',
    title: 'Report layout fixes: duplicate heading, clipped column header, and first-page overflow',
    items: [
      { type: 'fix', text: 'Appendix B no longer shows a duplicate heading at the top of the section.' },
      {
        type: 'fix',
        text: 'The Financial Summary "Savings" column header no longer gets clipped — text now wraps correctly.',
      },
      {
        type: 'fix',
        text: 'Executive Summary first page now fits more comfortably — reduced rows per page prevents the table from overflowing or being cut off.',
      },
    ],
  },
  {
    v: 'v2026.06.11.511',
    date: '2026-06-11',
    title: 'Equipment Matrix point-mapping Phase 1: category fix + expanded patterns + false-positive guards',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix no longer misfiles points into the wrong category when a point name matches more than one pattern — the most specific category now wins.',
      },
      {
        type: 'feature',
        text: 'Outdoor air temperature, heating hot-water supply/return, and chilled-water differential pressure points are now recognized and mapped automatically across more naming conventions.',
      },
      {
        type: 'fix',
        text: 'Hot-water supply/return and chilled-water differential pressure points that are actually setpoints, valve positions, or alarms are no longer misclassified as sensor readings.',
      },
      {
        type: 'fix',
        text: 'Return air humidity points used for diagnostics (e.g., chart or trend names) are no longer pulled in as equipment sensors.',
      },
      {
        type: 'change',
        text: 'Mapping improvements apply automatically at read time — no need to re-import existing equipment data.',
      },
    ],
  },
  {
    v: 'v2026.06.11.510',
    date: '2026-06-11',
    title: 'City of Baldwin bill extraction: account identity, address, and billing-date fixes',
    items: [
      {
        type: 'fix',
        text: 'City of Baldwin utility bills now correctly identify separate accounts (water, sewer, electric) so bills from one account are never merged into another. Address and sewer-charge fallback detection now handles more bill formats, and billing dates are reconstructed when not printed explicitly.',
      },
    ],
  },
  {
    v: 'v2026.06.11.509',
    date: '2026-06-11',
    title: 'Audit Report PDF export no longer fails past page 70',
    items: [
      {
        type: 'fix',
        text: 'Exporting a long Audit Report (90+ pages, such as JOCO) no longer produces blank or failed-to-render pages in the second half of the PDF. Each page canvas is now disposed after it is written to the PDF, preventing GPU memory from accumulating across pages.',
      },
    ],
  },
  {
    v: 'v2026.06.11.508',
    date: '2026-06-11',
    title: 'Equipment Matrix Summary View no longer shows weather stations',
    items: [
      {
        type: 'fix',
        text: 'The Equipment Matrix Summary View building list no longer includes campus-wide weather stations (AccuWeather, NWS, and similar) as pseudo-buildings — only real buildings with actual equipment appear in the list.',
      },
    ],
  },
  {
    v: 'v2026.06.11.507',
    date: '2026-06-11',
    title: 'KGS gas bill extraction and display overhauled',
    items: [
      {
        type: 'feature',
        text: 'KGS gas bills now capture the per-Mcf rate breakdown — WNA/Mcf and Cost of Gas/Mcf are extracted and shown in the bill detail panel so you can see exactly how the commodity rate is built up.',
      },
      {
        type: 'feature',
        text: 'KGS Franchise Fee is now split into two separate line items (Franchise Fee 1 and Franchise Fee 2) matching the actual bill, and both are saved and displayed correctly.',
      },
      { type: 'fix', text: 'KGS bill totals no longer have floating-point rounding errors on the Gas Charge line.' },
      {
        type: 'fix',
        text: 'KGS extraction now runs a per-Mcf validation pass — if the main charge line is missing or misread, the extractor recovers the value from the per-Mcf rate fields instead of leaving it blank.',
      },
      {
        type: 'change',
        text: 'KGS bill detail panel is restructured: Charges group shows individual lines, then the total, then Amount Due below — matching the layout of the actual bill. Balance-forward items no longer feed into the running total.',
      },
      {
        type: 'change',
        text: 'Edit modal for KGS bills in the Import CSV screen now shows Mcf (not CCF) in the usage field label, matching the utility.',
      },
    ],
  },
  {
    v: 'v2026.06.11.505',
    date: '2026-06-11',
    title: 'ASHRAE 36 Audit PDF export no longer clips content past page 1',
    items: [
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit report PDF export now spans as many pages as needed — buildings with many equipment points (such as a large courthouse) generate 20+ pages with clean row breaks instead of clipping everything past the first page.',
      },
    ],
  },
  {
    v: 'v2026.06.10.504',
    date: '2026-06-10',
    title: 'Appendix B regression formula text now wraps',
    items: [
      {
        type: 'fix',
        text: 'Appendix B regression-detail table: formula cells in the Calculation column now wrap instead of overflowing the page width.',
      },
    ],
  },
  {
    v: 'v2026.06.10.503',
    date: '2026-06-10',
    title: 'Contract Projection chart bars no longer too wide',
    items: [
      {
        type: 'fix',
        text: 'Contract Projection chart bars are now capped at 28px wide with a proportional gap, so bars no longer overflow into adjacent slots. Bar positions remain evenly distributed across the chart.',
      },
    ],
  },
  {
    v: 'v2026.06.10.502',
    date: '2026-06-10',
    title: 'Report appendix pages no longer print their title twice',
    items: [
      {
        type: 'fix',
        text: 'All four report appendix pages (A: Normalization, B: Regression, C: Weather, D: Bills) no longer show the appendix title twice. The duplicate heading that appeared below the page header is removed; sub-section headings and all other content are unchanged.',
      },
    ],
  },
  {
    v: 'v2026.06.10.501',
    date: '2026-06-10',
    title: 'Kansas Gas Service bills now split by page so billing periods read correctly',
    items: [
      {
        type: 'fix',
        text: 'Kansas Gas Service bills now split on PDF page boundaries instead of the mid-page Statement Date line. Previously, 10 of 11 bills in a multi-page KGS PDF showed a billing period unreadable error. Re-import any KGS bill PDFs to pick up corrected billing periods.',
      },
    ],
  },
  {
    v: 'v2026.06.10.500',
    date: '2026-06-10',
    title: 'PDF export reverted to stable version; audit cover gauge labels fixed',
    items: [
      {
        type: 'fix',
        text: 'PDF export reverted to the stable pre-v498 version — the experimental multi-page slicer dropped the footer, made page-1 margins inconsistent, and bloated the ASHRAE Audit from 31 to 124 pages (37 MB). The stable single-capture approach is restored; the old clipping-on-very-tall-pages limitation is back and will be redone properly later.',
      },
      {
        type: 'fix',
        text: 'ASHRAE-36 Audit cover gauges (Sensor Coverage, Sequence Coverage, Setpoint Coverage) no longer show a redundant double label. The inner SVG label is now suppressed on the cover page; per-building gauges are unchanged.',
      },
    ],
  },
  {
    v: 'v2026.06.10.499',
    date: '2026-06-10',
    title: 'EMS Leads: arrow and lightning glyphs now display correctly',
    items: [
      {
        type: 'fix',
        text: 'The EMS Leads page no longer shows garbled characters (mojibake) in place of the left-arrow, lightning bolt, and up/down-arrow icons. All four glyphs now render correctly.',
      },
    ],
  },
  {
    v: 'v2026.06.10.498',
    date: '2026-06-10',
    title: 'PDF export: full multi-page reports now captured completely',
    items: [
      {
        type: 'fix',
        text: 'Report PDFs no longer clip content past the first page. All 4 report types (Quarterly, Annual, ASHRAE Audit, Proposal) now capture the full page height, slice it into correct PDF pages, and show per-page progress while exporting. Very tall pages use a lower capture scale to avoid browser memory limits.',
      },
    ],
  },
  {
    v: 'v2026.06.10.497',
    date: '2026-06-10',
    title: 'Report tables: headers and cells now wrap instead of clipping',
    items: [
      {
        type: 'fix',
        text: 'Financial Summary, EUI Benchmarking, and Electric Detail report tables no longer clip long column headers or building names. Text now wraps within each column so all content is visible.',
      },
    ],
  },
  {
    v: 'v2026.06.10.496',
    date: '2026-06-10',
    title: 'Quarterly Report: building names no longer repeat in the savings table',
    items: [
      {
        type: 'fix',
        text: 'In the Quarterly Report Savings Performance / Annual Summary by Building table, each building name now appears once across both rows (baseline and current year) instead of repeating on each row.',
      },
    ],
  },
  {
    v: 'v2026.06.10.495',
    date: '2026-06-10',
    title: 'Equipment Matrix: zone setpoints now display for FCU equipment',
    items: [
      {
        type: 'fix',
        text: 'Heating and cooling setpoints now appear for FCU equipment (fan coil units, PTACs, unit ventilators) in the Equipment Matrix Summary and Detail views. Two view filters were excluding all FCU rows from zone setpoint display. JOCO buildings are predominantly FCUs, so setpoint columns showed blanks even though the values were present in the imported data. No re-import needed.',
      },
    ],
  },

  {
    v: 'v2026.06.10.494',
    date: '2026-06-10',
    title: 'Equipment Matrix: PTAC and Unit Ventilator units now classify correctly',
    items: [
      {
        type: 'fix',
        text: 'PTAC (packaged terminal air conditioner/heat pump) units now classify as FCU in the Equipment Matrix instead of landing in the catch-all Other bucket. Covers labels like PTAC-1, PTH-2, and "Packaged Terminal".',
      },
      {
        type: 'fix',
        text: 'Unit Ventilator units (UV-1, UV-12, "unit ventilator", "unit vent") now classify as FCU. The UV pattern requires a digit suffix so germicidal UV-C / UVGI labels are not accidentally caught.',
      },
      {
        type: 'change',
        text: 'Removed a duplicate internal dictionary entry for Weather Station — no visible change; the sensor classification is unchanged.',
      },
    ],
  },

  {
    v: 'v2026.06.10.493',
    date: '2026-06-10',
    title: 'Equipment Matrix: HVAC equipment now sorts first by default',
    items: [
      {
        type: 'fix',
        text: 'The Equipment Matrix Raw and Audit views now show HVAC equipment (AHUs, VAVs, FCUs, etc.) at the top of the list by default, even for data imported before this fix. Previously, equipment appeared in alphabetical order, burying HVAC rows behind lighting and other equipment. Click any column header to sort manually — the default HVAC-first order restores when you clear the sort.',
      },
    ],
  },

  {
    v: 'v2026.06.10.492',
    date: '2026-06-10',
    title: 'Audit Report cover page: clearer labels for non-technical readers',
    items: [
      {
        type: 'change',
        text: 'The gauge inside the cover page ring now reads Sensors instead of Points — consistent with per-building pages and easier to understand at a glance.',
      },
      {
        type: 'change',
        text: 'The gauge caption now reads Sequence Readiness instead of Sequence Coverage — matches the Executive Summary column header.',
      },
      {
        type: 'change',
        text: 'The stat card now reads HVAC Systems Audited instead of Equipment Units Audited — removes BAS jargon for county decision-makers.',
      },
    ],
  },

  {
    v: 'v2026.06.10.491',
    date: '2026-06-10',
    title: 'Equipment Matrix: Summary view now has CO2 and Humidity columns',
    items: [
      {
        type: 'feature',
        text: 'Summary view now shows CO2 (ppm) and Humidity (%) columns to the right of the zone temperature columns. These columns are always visible and use the same N/A / dash / value logic as zone temperature — N/A when a building has no zone equipment, a dash when equipment exists but no readings were imported, and the average value otherwise.',
      },
    ],
  },

  {
    v: 'v2026.06.10.490',
    date: '2026-06-10',
    title: 'Equipment Matrix: Summary view now shows all buildings',
    items: [
      {
        type: 'fix',
        text: 'Summary view now lists every building in the matrix, including AHU-only and plant-only buildings that were previously missing when a type filter was active.',
      },
      {
        type: 'fix',
        text: 'Zone temperature columns now correctly show 0 as a real reading, display N/A (gray italic) when a building has no zone equipment, and show a dash when a building has zone equipment but no readings in the import.',
      },
      {
        type: 'fix',
        text: 'Selecting a single building in the building filter no longer collapses the Summary to one row — the filter is suppressed in Summary view so all buildings remain visible for comparison.',
      },
      {
        type: 'feature',
        text: 'Zone Temp column now recognizes additional WebCTRL snapshot column-name variants (zone_air_temp, zone_temp, zone_temperature) so readings from recent imports map correctly without re-import.',
      },
    ],
  },

  {
    v: 'v2026.06.10.489',
    date: '2026-06-10',
    title: 'Audit Report: Affected Units count now correct for all gaps',
    items: [
      {
        type: 'fix',
        text: 'The Recommendations page in the ASHRAE-36 Audit Report now correctly counts affected buildings for every gap — gaps that ranked 6th or lower per building were previously missed in the Affected Units tally. The top-5 display cap is unchanged.',
      },
    ],
  },

  {
    v: 'v2026.06.10.488',
    date: '2026-06-10',
    title: 'Equipment Matrix: CSV upload panel now scrolls on large imports',
    items: [
      {
        type: 'fix',
        text: 'The Equipment Matrix CSV upload panel no longer runs off the bottom of the screen after a large import — it now scrolls so the category summary, warnings, and Done button are always reachable.',
      },
    ],
  },

  {
    v: 'v2026.06.10.487',
    date: '2026-06-10',
    title: 'Equipment Matrix: collision rule fix + collision warning in Raw View',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix now correctly resolves collisions where two BAS points map to the same column — a numeric reading always wins over a text value, matching the import-time rule.',
      },
      {
        type: 'feature',
        text: 'Raw View "All BAS Points" drawer now shows an amber warning triangle on any point whose column is shared by more than one BAS point — collisions are no longer silent.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix no longer crashes when data is still loading — shows a Loading message instead.',
      },
    ],
  },

  {
    v: 'v2026.06.10.486',
    date: '2026-06-10',
    title: 'ASHRAE-36 report: fix gauge label overflow',
    items: [
      {
        type: 'fix',
        text: 'ASHRAE-36 Compliance Report gauge labels (Sequences, Overall, Sensors) no longer clip inside the ring — the gauge canvas is now 11% taller so labels appear clearly below the ring arc.',
      },
    ],
  },

  {
    v: 'v2026.06.10.485',
    date: '2026-06-10',
    title: 'Building Summary report: 6 chart and layout fixes',
    items: [
      {
        type: 'fix',
        text: 'Chart labels and axis titles now display correctly — the Y-axis title appears vertically beside the chart, and a Month caption appears below the legend.',
      },
      {
        type: 'fix',
        text: 'December bars no longer get cut off — EUI monthly bars now shrink to fit narrow columns instead of overflowing.',
      },
      {
        type: 'fix',
        text: 'Quarterly reports now show only the 3 months in the reporting period for both baseline and actual data. Annual reports are unaffected.',
      },
      {
        type: 'fix',
        text: 'EUI chart height and bar heights are now consistent — baseline and current bars align correctly on the same scale.',
      },
      {
        type: 'fix',
        text: 'Value labels now appear above both baseline and current bars. A dead hardcoded orange color was removed so the correct theme color is always used.',
      },
      {
        type: 'fix',
        text: 'The baseline data table at the bottom of building summary pages stays together and no longer splits across a page break when printing.',
      },
    ],
  },

  {
    v: 'v2026.06.10.484',
    date: '2026-06-10',
    title: 'Baldwin Electric OCR: three extraction fixes',
    items: [
      {
        type: 'fix',
        text: 'Baldwin Electric bills with a negative fuel adjustment (e.g., −$338.40) now calculate the correct total. Previously, the em-dash used as a minus sign was not recognized, silently inflating the bill total by the fuel-adjustment amount.',
      },
      {
        type: 'fix',
        text: 'Baldwin Electric pages that start with an em-dash prefix (—) are now included in extraction. Previously, page 23 and similar pages were invisible to the charge-line reader and returned no data.',
      },
      {
        type: 'fix',
        text: 'Baldwin Electric account numbers that were garbled by OCR (look-alike letters such as O→0, l→1, S→5) are now auto-corrected and accepted. Pages that previously required Manual Review solely due to a garbled account number will now extract successfully. The UI will flag any OCR-guessed account number for user verification.',
      },
    ],
  },

  {
    v: 'v2026.06.10.483',
    date: '2026-06-10',
    title: 'ASHRAE-36 audit report now groups equipment into 3 tiers',
    items: [
      {
        type: 'feature',
        text: 'ASHRAE-36 Audit Report: equipment tables now use a 3-tier HVAC hierarchy — Tier 1 Plant & Central (chillers, boilers, cooling towers), Tier 2 Primary Air Systems (AHUs, DOAS, furnaces), Tier 3 Zone Terminals (VAVs, fan-powered boxes, FCUs, heaters, exhaust fans). Each building page also shows whether dedicated BAS power-monitoring and outdoor-air sensor programs were found in the export.',
      },
    ],
  },

  {
    v: 'v2026.06.10.482',
    date: '2026-06-10',
    title: 'Constellation multi-building bills: correct dates and no duplicate buildings',
    items: [
      {
        type: 'fix',
        text: "Constellation gas bills for Baker University (and any account with 10+ buildings on one PDF) now show correct billing dates and each building appears only once. Previously, all buildings were inheriting the invoice header address instead of their own address, causing the system to collapse 190 bills into one group and generate bogus labels like Dec 2038 counting down. The extractor now anchors each building's address to its own section of the PDF.",
      },
    ],
  },

  {
    v: 'v2026.06.09.481',
    date: '2026-06-09',
    title: 'Bill extraction no longer leaks browser memory',
    items: [
      {
        type: 'fix',
        text: 'PDF bill imports now release all browser memory after each extraction — PDF documents, page canvases, OCR workers, and queued file bytes are all freed when done or when you clear the import. Previously, extracting many bills in a row could cause the page to slow down or run out of memory.',
      },
    ],
  },

  {
    v: 'v2026.06.09.480',
    date: '2026-06-09',
    title: 'Constellation gas import recovers more bills from difficult OCR scans',
    items: [
      {
        type: 'fix',
        text: 'Constellation gas bills: the import engine now handles wider spacing between the charge label and the usage number, and also catches the OCR artifact "MMBtY" that some scans produce instead of "MMBtu". This recovers bills that were previously skipped entirely — usage now imports correctly instead of showing blank.',
      },
    ],
  },

  {
    v: 'v2026.06.09.479',
    date: '2026-06-09',
    title: 'Project tabs fit equally across the bar; Annual Projected tile no longer clips',
    items: [
      {
        type: 'fix',
        text: 'Project tabs (Energy Department): all 14 tabs now share the full tab bar equally — no scrolling, no overflow. Icons are always visible at every screen width. Text is slightly smaller to fit comfortably.',
      },
      {
        type: 'fix',
        text: 'Dashboard Annual Projected tile: the tile no longer gets clipped or squeezed off-screen when the card is narrow. The dollar value now shows whole dollars (e.g. $39,000/yr) instead of cents, saving space.',
      },
    ],
  },

  {
    v: 'v2026.06.09.478',
    date: '2026-06-09',
    title: 'Constellation gas bill usage now imports correctly',
    items: [
      {
        type: 'fix',
        text: 'Constellation gas bills: usage was being counted three times over — once per MMBtu line in the bill — causing totals like 1,950 or 14,670 therms instead of the correct 650. Bills now import the actual metered quantity once.',
      },
    ],
  },

  {
    v: 'v2026.06.09.477',
    date: '2026-06-09',
    title: 'Quarterly Report shows correct quarter, Equipment Matrix distinguishes blank points',
    items: [
      {
        type: 'fix',
        text: 'Quarterly Report: when you select Q1, Q2, Q3, or Q4 in the report settings, the report now pulls data for that quarter only — previously it always showed Q4 regardless of your selection.',
      },
      {
        type: 'fix',
        text: 'Quarterly Report Executive Summary: buildings with no applicable ASHRAE sequences now show "N/A" instead of a percentage that made no sense, and the section title reads "Building Compliance Status."',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: points that exist in the BAS but have no value (blank/null readings) now show a distinct amber "--" state, separate from points that are truly absent. This makes gap analysis more accurate.',
      },
    ],
  },

  {
    v: 'v2026.06.09.476',
    date: '2026-06-09',
    title: 'City of Baldwin bill import accuracy and speed improved',
    items: [
      {
        type: 'fix',
        text: 'City of Baldwin electric bills: charges were being inflated 100x due to a decimal-comma misread in OCR text — e.g. "1,234" was parsed as 1234 instead of the correct 1.234. Dollar amounts now import correctly.',
      },
      {
        type: 'fix',
        text: 'City of Baldwin bills: franchise fee (EI-prefixed line items) was being skipped and not included in the imported total. It now counts toward the billed amount.',
      },
      {
        type: 'fix',
        text: 'City of Baldwin bills: the meter-read numbers (e.g. previous/current readings) were occasionally being mistaken for charge amounts. A guard now prevents meter-read values from being counted as charges.',
      },
      {
        type: 'fix',
        text: 'City of Baldwin bills: validation was flagging correct imports as mismatches due to the decimal-comma and dropped-fee issues above. Imports that pass the corrected extraction should no longer show false validation warnings.',
      },
      {
        type: 'change',
        text: 'City of Baldwin OCR extraction is now faster — PDF text is processed with an optimized pass that reduces redundant scanning.',
      },
    ],
  },

  {
    v: 'v2026.06.09.475',
    date: '2026-06-09',
    title: 'Contract Projection chart direction glyphs fixed; report sequence labels now fully spelled out',
    items: [
      {
        type: 'fix',
        text: 'Quarterly Report Contract Projection page: the direction indicator next to the target comparison now shows ▲ (ahead of target) or ▼ (behind target) instead of a stray "?" symbol.',
      },
      {
        type: 'fix',
        text: 'Quarterly Report Contract Projection, Observations, and Set Points pages: charts and content now use the full available width — a double-padding bug that squeezed content too narrow has been removed.',
      },
      {
        type: 'change',
        text: 'ASHRAE 36 Audit Report: sequence readiness labels in the "Sequences Not Ready" column are now fully spelled out — e.g. "Demand-Controlled Ventilation (AHU)" instead of "DCV (AHU)", "Supply Air Temperature Reset" instead of "SAT Reset".',
      },
    ],
  },

  {
    v: 'v2026.06.09.474',
    date: '2026-06-09',
    title: 'Report print layout fixed on both report types; Appendix A/B regression values restored',
    items: [
      {
        type: 'fix',
        text: 'Quarterly and ASHRAE reports: footers are now pinned to the bottom of each page instead of floating mid-page.',
      },
      {
        type: 'fix',
        text: 'Reports: page margins are now a consistent 0.5 inch (48px) on both sides — matching the intended layout.',
      },
      {
        type: 'fix',
        text: 'Reports: page content is no longer clipped — overflow is visible so nothing gets cut off.',
      },
      {
        type: 'fix',
        text: 'Quarterly Report Appendix A: R-squared values and regression type now appear for all meters instead of showing dashes.',
      },
      {
        type: 'fix',
        text: 'Quarterly Report Appendix B: regression equations now render for all meters with sufficient baseline data.',
      },
    ],
  },

  {
    v: 'v2026.06.09.473',
    date: '2026-06-09',
    title: 'Equipment Matrix fixes + Baker KGS multi-account parsing fix',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix: clicking Manage Mappings no longer gets stuck on "Building point list..." when your data triggers an error — the error now surfaces as a visible message instead of silently failing.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: clicking Manage Mappings a second time while the modal is loading no longer stacks a duplicate overlay.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: sequence readiness cells in the audit view now show proper labels (e.g. "DCV (VAV)") in their hover tooltips instead of raw internal keys.',
      },
      {
        type: 'fix',
        text: "Baker KGS bills: OCR'd bills that include a payment stub repeating the same account number no longer produce phantom parse-error records.",
      },
    ],
  },

  {
    v: 'v2026.06.09.472',
    date: '2026-06-09',
    title: 'Light mode fix on energy pages + empty state positioning',
    items: [
      {
        type: 'fix',
        text: 'Light mode: stat cards, section headers, and data tables on the Baseline Data and Meter Data tabs now display correctly with proper background and text colors — they no longer stay dark when you switch to light mode.',
      },
      {
        type: 'fix',
        text: 'Energy Savings Measures: the "No measures yet" message now appears centered below the table header, where it is easy to read — it was previously mispositioned inside the table structure.',
      },
    ],
  },

  {
    v: 'v2026.06.08.471',
    date: '2026-06-09',
    title: 'Report EUI benchmark chart legend dedup',
    items: [
      {
        type: 'fix',
        text: 'Energy reports: the EUI benchmark chart legend no longer shows duplicate entries when viewing a report.',
      },
    ],
  },

  {
    v: 'v2026.06.08.470',
    date: '2026-06-09',
    title: 'Energy Savings Measures: permanent delete, savings display, propane rate persistence',
    items: [
      {
        type: 'fix',
        text: 'Energy Savings Measures: clicking the red X now permanently removes a measure — it no longer reappears after refreshing the page.',
      },
      {
        type: 'fix',
        text: 'Energy Savings Measures: savings values now display correctly for all buildings, including those that previously showed blank.',
      },
      {
        type: 'fix',
        text: 'Energy Savings Measures: propane $/gallon rate now saves correctly when you click Save Rates and persists on reload.',
      },
    ],
  },

  {
    v: 'v2026.06.08.469',
    date: '2026-06-08',
    title: 'Equipment Matrix FTU/VFD classification, Zone sensor mapping, project tab order fix',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix: Fan Terminal Units are now correctly classified as fan-powered boxes — they no longer appear in the air-handler category.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: VFD Integration control programs are no longer grouped under air handlers — they are excluded from that category so AHU rows stay clean.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: Zone Humidity, Zone CO2, and Discharge Airflow points on terminal units now map to their correct columns instead of being dropped.',
      },
      {
        type: 'fix',
        text: 'Project tab order corrected: Equipment Matrix now appears after Utility Data and BAS Trends now appears before Project Settings. Tab order also persists correctly after navigating away and back.',
      },
    ],
  },

  {
    v: 'v2026.06.08.468',
    date: '2026-06-08',
    title:
      'Report style cleanup, zero-value baseline months, Equipment Matrix mapping fixes, Constellation per-building bills',
    items: [
      {
        type: 'fix',
        text: 'ASHRAE 36 Audit Report: colored background fills have been removed from status badges and category rows — the report now matches a clean print-ready style.',
      },
      {
        type: 'fix',
        text: 'Quarterly Report: the Baseline Data table now shows months with recorded zero values instead of silently dropping them — no baseline data is hidden.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: points with a blank value no longer block a real value from showing up in the same column for the same piece of equipment.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: dedicated outdoor-air temperature sensors now correctly map their live reading to the Outdoor Air Temp column.',
      },
      {
        type: 'fix',
        text: 'Constellation gas invoices: each building is now identified by its unique Customer ID, full account numbers are captured correctly, and duplicate amendment pages are de-duplicated so bills are not double-counted.',
      },
    ],
  },

  {
    v: 'v2026.06.08.467',
    date: '2026-06-08',
    title: 'ASHRAE 36 Setpoint Programming Review: smarter building roll-up',
    items: [
      {
        type: 'change',
        text: 'Setpoint Programming Review report: when every zone in a building has the same setpoint deviation (e.g., all cooling setpoints are 1 °F high), those individual zone rows are now collapsed into a single building-level finding — making the report shorter and easier to act on.',
      },
      {
        type: 'feature',
        text: 'Setpoint Programming Review report: zones whose setpoints could not be found in the BAS export are now surfaced as a separate finding, so nothing is silently skipped.',
      },
    ],
  },

  {
    v: 'v2026.06.08.466',
    date: '2026-06-08',
    title: 'Quarterly report fixes (6 bugs) and Equipment Matrix ASHRAE 36 setpoint value compliance',
    items: [
      {
        type: 'fix',
        text: 'Environmental Impact report page: duplicate pollutant entries and an unclosed div are fixed — the page now renders correctly.',
      },
      {
        type: 'fix',
        text: 'Observations page: building status arrows now show the correct up/right/down direction instead of a question mark.',
      },
      {
        type: 'fix',
        text: 'Propane report page: buildings are now filtered by whether they have propane monthly data, not by whether a baseline value is set. Buildings with propane deliveries but no set baseline will now appear correctly.',
      },
      {
        type: 'fix',
        text: 'Financial Summary page: the Quarterly Savings vs Baseline sub-table header columns no longer clip — the last column (Actual Savings) now wraps and displays fully.',
      },
      {
        type: 'fix',
        text: 'Observations & Recommendations page: content now paginates across multiple report pages when there are many buildings, instead of overflowing off the bottom.',
      },
      {
        type: 'fix',
        text: 'Savings Performance page: the savings percentage now uses the same usage-based formula as Financial Summary (baseline usage minus actual usage, divided by baseline usage). The pages now agree.',
      },
      {
        type: 'feature',
        text: 'Equipment Matrix Audit View: new Setpoint Values column checks actual zone setpoint values from your BAS export against ASHRAE Guideline 36 defaults (GL36 Section 3.1.1.1 / Table 3.1.1.3). Heating/cooling and CO2 setpoints flagged if they differ from GL36 defaults by more than 1 deg F or 50 ppm. Gray = no setpoint data; green = all match; orange/red = mismatches (hover for detail). Mark intentional overrides in the compliance detail panel.',
      },
    ],
  },

  {
    v: 'v2026.06.08.465',
    date: '2026-06-08',
    title: 'ASHRAE 36 PDF export and Save now work for both Audit Report and Service Proposal',
    items: [
      {
        type: 'fix',
        text: 'Export to PDF and Save Report in the ASHRAE 36 Audit Report and Service Proposal now work correctly — they were silently doing nothing before. Export filenames now also distinguish between the two report types (e.g. "Project - ASHRAE 36 Audit Report 2026.06.08.pdf" vs "...Service Proposal...").',
      },
    ],
  },
  {
    v: 'v2026.06.08.464',
    date: '2026-06-08',
    title: 'Responsive project sub-tabs now load correctly in all browsers',
    items: [
      {
        type: 'fix',
        text: 'The responsive project sub-tabs (icons at wide width, compact when narrow) now load correctly without requiring a hard refresh.',
      },
    ],
  },
  {
    v: 'v2026.06.08.463',
    date: '2026-06-08',
    title: 'Project tabs are now responsive — icons at full width, compact when narrow',
    items: [
      {
        type: 'feature',
        text: 'Project sub-tabs now show emoji icons and full spacing when the window is wide enough, and automatically switch to a compact (icon-free) layout with a thin scrollbar when the window is too narrow to fit them all.',
      },
    ],
  },
  {
    v: 'v2026.06.08.462',
    date: '2026-06-08',
    title: 'Project tabs: icons removed, spacing tightened, thin scrollbar added',
    items: [
      {
        type: 'fix',
        text: 'Project sub-tabs no longer get cut off at narrow window widths — icons are removed, spacing is tightened, and a thin scrollbar appears when tabs overflow so you can scroll to any tab.',
      },
    ],
  },
  {
    v: 'v2026.06.08.461',
    date: '2026-06-08',
    title: 'Report chart fix, letter-grade badge restored, propane/gas pages, anomaly kWh, z-score',
    items: [
      {
        type: 'fix',
        text: 'Savings Performance report: bar chart now shows one bar per metric instead of two stacked bars — the duplicate bars left over from the Jun-5 fix are removed.',
      },
      {
        type: 'fix',
        text: 'Data Quality badge on meter tiles: letter grade (A/B/C/D/F) is restored; Jun-5 inadvertently replaced it with a percentage score.',
      },
      {
        type: 'feature',
        text: 'Propane and natural gas utility data now have dedicated allocation pages in the Pipeline Diagram tab, consistent with electric meters.',
      },
      {
        type: 'change',
        text: 'Anomaly Detection panel: Actual column now shows the real billed kWh from your utility bill instead of the prorated estimate.',
      },
      {
        type: 'change',
        text: 'Anomaly z-score calculation uses leave-one-out averaging, which prevents the flagged month itself from pulling the mean and masking a real spike.',
      },
    ],
  },
  {
    v: 'v2026.06.05.460',
    date: '2026-06-05',
    title: 'Saved Bills panel: delete bills already assigned to a meter',
    items: [
      {
        type: 'fix',
        text: 'Saved Bills panel: bills already assigned to a meter now have a working Delete button, and deleting one removes it from both the saved list and the meter.',
      },
    ],
  },
  {
    v: 'v2026.06.05.459',
    date: '2026-06-05',
    title: 'Saved Bills panel: easier-to-find Delete button per bill',
    items: [
      {
        type: 'change',
        text: "Saved Bills panel: each bill now has a clearly labeled red 'Delete' button so individual bills are easy to remove. The panel also has a new 'Delete' column header and is a bit wider so nothing gets cut off.",
      },
    ],
  },
  {
    v: 'v2026.06.05.458',
    date: '2026-06-05',
    title: 'Project Saved Bills panel no longer clipped by the Buildings rail',
    items: [
      {
        type: 'fix',
        text: 'Saved Bills panel now opens full-width so bills and the delete buttons are no longer cut off in the project Bills view.',
      },
    ],
  },
  {
    v: 'v2026.06.05.457',
    date: '2026-06-05',
    title: 'Saved Bills records open full-window and deletions now stick',
    items: [
      {
        type: 'change',
        text: 'The Saved Bill Records window now opens nearly full-screen instead of a narrow box, so you can see far more bills at once without scrolling a cramped list.',
      },
      {
        type: 'fix',
        text: 'Deleting a saved bill — or clearing all unassigned saved bills — now saves correctly. Previously a deleted bill could reappear after refreshing; deletions are now stored reliably.',
      },
    ],
  },
  {
    v: 'v2026.06.05.456',
    date: '2026-06-05',
    title: 'Energy Savings tab moves left of Energy Graphics; tab scrollbar removed',
    items: [
      {
        type: 'fix',
        text: 'Energy Savings tab now appears immediately to the left of Energy Graphics in the project tab strip. If you had previously reordered your tabs, a one-time migration moves Savings into place while preserving all your other custom ordering.',
      },
      {
        type: 'fix',
        text: 'The project tab strip no longer shows a cosmetic horizontal scrollbar gutter when all tabs fit on screen (a Windows display setting was triggering it). Scrolling and drag-reorder continue to work normally.',
      },
    ],
  },
  {
    v: 'v2026.06.04.455',
    date: '2026-06-04',
    title: 'BAS Set Points version selector honest error message',
    items: [
      {
        type: 'fix',
        text: 'BAS Set Points: clicking Baseline or Current on a project with no setpoints saved was showing a false success message. It now shows a clear message explaining that no setpoints have been saved yet, so you know exactly what to do next.',
      },
    ],
  },
  {
    v: 'v2026.06.04.454',
    date: '2026-06-04',
    title: 'BAS Trends tab renders correctly',
    items: [
      {
        type: 'fix',
        text: 'BAS Trends tab was showing a blank screen when opened on any project. It now correctly shows the empty state ("No BAS trend data imported yet" with an Import button) or your imported trend data when available.',
      },
    ],
  },
  {
    v: 'v2026.06.04.453',
    date: '2026-06-04',
    title: 'Bill anomaly false-flag fix, trend arrows, tab underline, Meter Data Quality R² real-data fix',
    items: [
      {
        type: 'fix',
        text: 'Bill Anomaly Detection: Louisburg High School September was incorrectly flagged as anomalous. The detector now matches bills by calendar month across years and sorts correctly, eliminating false alarms on multi-year utility accounts.',
      },
      {
        type: 'fix',
        text: 'Reports: trend arrows (up/down indicators) were displaying incorrectly due to a broken comparison. Arrows now point the right direction.',
      },
      {
        type: 'fix',
        text: 'Reports: switching tabs no longer resets to the Dashboard tab when re-opening a project. Your last-used tab is remembered correctly.',
      },
      {
        type: 'fix',
        text: 'Tab underline highlight now stays in sync when opening project detail views — the active tab indicator no longer mismatches the visible panel.',
      },
      {
        type: 'fix',
        text: 'Meter Data Quality: R² (correlation) score now calculates correctly on real meter data — was still showing 0/25 meters after the previous fix.',
      },
    ],
  },
  {
    v: 'v2026.06.04.452',
    date: '2026-06-04',
    title: 'Meter Data Quality R² fixed, bill table row numbers, Hours weekly entry/views, Equipment tab removed',
    items: [
      {
        type: 'fix',
        text: 'Meter Data Quality: the R² (correlation) score now calculates correctly — it was showing 0 for all 25 meters. The months label in the chart also no longer shows "undefined".',
      },
      {
        type: 'fix',
        text: 'Bill table: the stray dollar-sign icon that appeared on the Normalized Month column is removed. A row-number column (#) now appears at the left of the table so you can count bills at a glance.',
      },
      {
        type: 'feature',
        text: 'Hours: you can now log hours by week using a weekly entry form, and switch between Weekly and Monthly views to see your time at different levels of detail.',
      },
      {
        type: 'change',
        text: 'The broken Equipment tab under Projects has been removed — it was not functional and caused confusion.',
      },
    ],
  },
  {
    v: 'v2026.06.04.451',
    date: '2026-06-04',
    title: 'Report fixes — no stacking, no duplicate blocks, consistent margins/footers/page numbers',
    items: [
      {
        type: 'fix',
        text: 'Reports no longer stack on top of each other when opened multiple times in a session — each preview is fully cleared before generating a new one.',
      },
      {
        type: 'fix',
        text: 'Report pages no longer show duplicate content blocks (affected 9 block types in the Objective Report). Each block now appears exactly once per page.',
      },
      {
        type: 'change',
        text: 'Every report page now has consistent 0.5-inch margins, a CSC footer, and Page X of Y numbering including the Board Summary page. The CSC letterhead appears on the cover page only — not on interior pages.',
      },
    ],
  },
  {
    v: 'v2026.06.04.450',
    date: '2026-06-04',
    title: 'Savings fix — Louisburg no longer shows phantom Therms and Gallons saved',
    items: [
      {
        type: 'fix',
        text: 'Energy Savings: the Therms Saved and Gallons Saved totals for Louisburg (and any project with missing gas/propane bill data) no longer show wildly inflated numbers. The fix gates unit savings on the same condition as dollar savings, so the two figures stay internally consistent.',
      },
    ],
  },
  {
    v: 'v2026.06.04.449',
    date: '2026-06-04',
    title:
      'Equipment Matrix offline-point display, Summary stale-data callout, audit column reorder; $0 bill fields no longer dropped; provider-aware OCR scoring',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix: offline points (marked with ?) now show the word "offline" instead of a question mark, and still count toward the point totals.',
      },
      {
        type: 'feature',
        text: 'Equipment Matrix Summary table now flags buildings with stale data and shows setpoint tooltips on hover.',
      },
      {
        type: 'change',
        text: 'Equipment Matrix audit column order now leads with zone comfort data (temperature, setpoints) for faster gap analysis.',
      },
      {
        type: 'fix',
        text: 'Bill Analysis: $0 cost and usage fields are no longer blanked out or erased when you save — zero is a valid value and is now preserved correctly across all 11 affected sites.',
      },
      {
        type: 'fix',
        text: 'Bill Analysis OCR scoring now correctly handles all utility providers, not just Evergy — improving extraction accuracy for KGS, Spire, and generic providers.',
      },
    ],
  },
  {
    v: 'v2026.06.04.448',
    date: '2026-06-04',
    title: 'Budget tab security fix — user text is now safely escaped',
    items: [
      {
        type: 'fix',
        text: 'Notes, commodity names, building names, modal scope options, and modal note fields in the Budget tab are now HTML-escaped before display. This closes a security hole where specially crafted text could run as code in the browser.',
      },
    ],
  },
  {
    v: 'v2026.06.03.447',
    date: '2026-06-03',
    title: 'Hours per project tracking — new Hours subtab on every project',
    items: [
      {
        type: 'feature',
        text: 'Each project now has a Hours subtab. Log time entries (0.25–24 h) with a date and optional note. The subtab shows a running log and total hours. Add, edit, or delete entries anytime.',
      },
    ],
  },
  {
    v: 'v2026.06.03.446',
    date: '2026-06-03',
    title: 'CSV condensed-column renders genuine zero as $0.00 instead of dash',
    items: [
      {
        type: 'fix',
        text: 'In the Bill Analysis condensed row view, a 0 value in a currency or usage column now shows as $0.00 (or 0) instead of a dash. Rates that are truly absent still show a dash.',
      },
    ],
  },
  {
    v: 'v2026.06.03.445',
    date: '2026-06-03',
    title:
      'ASHRAE report cover singular phrasing and Service Proposal CO2/DCV scope row; CSV zero-value fix; Equipment Matrix collision priority and key rename',
    items: [
      {
        type: 'fix',
        text: "ASHRAE 36 Audit Report cover stat cards now use singular phrasing (e.g. '1 Sensor' instead of '1 Sensors').",
      },
      {
        type: 'feature',
        text: 'Service Proposal report now includes a CO2/DCV Demand-Controlled Ventilation row in the Scope of Work section.',
      },
      {
        type: 'fix',
        text: 'CSV import no longer treats 0 (zero) as a missing value -- 0 kWh or 0 therms is valid data and is now preserved.',
      },
      {
        type: 'fix',
        text: 'Bill analysis stats and missing-value checks updated to match: a zero reading is counted as data present, not absent.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: when a real sensor and a virtual/calculated point share the same key, the real sensor now wins (collision priority).',
      },
      {
        type: 'fix',
        text: "Equipment Matrix: points stored under a 'Live'-suffix key (e.g. 'Outdoor Air TempLive') are now automatically recognized under the standard key name, so no data re-import is needed.",
      },
    ],
  },
  {
    v: 'v2026.06.03.444',
    date: '2026-06-03',
    title: 'Audit Report overhaul: ASHRAE 36 Audit Report rename, scope-of-work cover, per-building equipment table',
    items: [
      { type: 'change', text: "Report is now called 'ASHRAE 36 Audit Report' (was 'ASHRAE 36 Assessment Report')." },
      {
        type: 'change',
        text: 'Cover page now shows a purpose statement explaining what ASHRAE 36 is, what the report shows, and how to use it.',
      },
      {
        type: 'change',
        text: 'Cover stat cards now show actionable scope-of-work counts: Sensors to Install, Sequences to Program, Equipment Units Audited, and Buildings Assessed -- replacing the internal compliance status counts that were shown before.',
      },
      {
        type: 'feature',
        text: 'Per-building pages are rebuilt as a structured equipment table (Equipment | Type | Sensors Present | Sensors Needed | Sequences Not Ready) so you can see exactly what each unit has and what it needs, grouped by equipment type.',
      },
      {
        type: 'fix',
        text: 'AI-style grey box fills and left-border accents have been removed from all report sections -- prose blocks are now clean and white.',
      },
      {
        type: 'fix',
        text: 'Report date no longer appears twice; the date picker in the Generate Report dialog now controls the date shown in the footer.',
      },
      { type: 'fix', text: 'Page numbers now appear on every page of the report.' },
      {
        type: 'fix',
        text: 'Executive Summary table columns renamed to Sensor Coverage and Sequence Readiness; a legend is added explaining the 40/60 score formula and status thresholds.',
      },
      {
        type: 'fix',
        text: "Raw internal code 'vav_dcv' no longer appears in reports -- it now shows as 'DCV (VAV)'. CO2/DCV items are de-duplicated so they appear as one row instead of three.",
      },
    ],
  },
  {
    v: 'v2026.06.03.443',
    date: '2026-06-03',
    title:
      'Equipment Matrix building-filter scoping and ASHRAE column ordering; Utility Data tab bar scrolls at narrow widths',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix: when you filter by building, optional audit columns with no matching points in that building are now hidden, keeping the view focused on what that building actually has.',
      },
      {
        type: 'feature',
        text: 'Equipment Matrix: audit columns are now ordered by ASHRAE 36 logical groups (Air Temps, Outside Air, Zone/Space, Setpoints, Flow/Damper/Valve, Fan/Status/Commands, Plant/Central) instead of insertion order.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix: required columns are no longer accidentally hidden when a DOAS row appears before an AHU row for the same shared key (e.g. Outdoor Air Temp).',
      },
      {
        type: 'fix',
        text: 'Utility Data: the Saved Bills and meter tab bar now scrolls horizontally at narrow widths instead of clipping off the last tabs.',
      },
    ],
  },
  {
    v: 'v2026.06.03.442',
    date: '2026-06-03',
    title: 'Equipment Matrix: color-only status cells, accurate compliance counting, OA sensor mapping, Has Data label',
    items: [
      {
        type: 'change',
        text: 'Equipment Matrix status cells are now color-only (green/amber/red) -- the old Yes/Fuzzy/No text labels are gone. Hover any cell to see the point name and match confidence.',
      },
      {
        type: 'fix',
        text: 'Compliance counting is now accurate -- points with blank values and points from enriched CSV imports are both recognized, eliminating false red "Not found" cells for points that are actually present.',
      },
      {
        type: 'fix',
        text: 'OAT, zone temperature, and zone setpoint column keys are now credited toward compliance for all equipment types, including standalone sensor programs.',
      },
      {
        type: 'fix',
        text: 'Outside Air temperature points from standalone sensor programs (equipment type "sensor") are now mapped correctly in the Equipment Matrix.',
      },
      {
        type: 'change',
        text: 'The "Live Data" pill in the Equipment Matrix header has been relabeled "Has Data" to more accurately reflect that it counts imported snapshot values, not real-time readings.',
      },
    ],
  },
  {
    v: 'v2026.06.02.441',
    date: '2026-06-02',
    title: 'EM import fix, Summary view, bill parsing fix, and zoom controls on tables',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix: importing a point with a value of 0 now preserves that value instead of treating it as missing.',
      },
      {
        type: 'feature',
        text: 'Equipment Matrix Summary view now shows ALL buildings -- equipment with no zone assignment appears under a "no zone equip" row instead of being silently dropped.',
      },
      {
        type: 'fix',
        text: 'Zones-vs-Setpoints chart now reads from normalized point columns so zone temperatures display correctly for all equipment types.',
      },
      {
        type: 'fix',
        text: 'Manage Mappings panel opens without freezing -- point list is now rendered in chunks to keep the browser responsive.',
      },
      {
        type: 'fix',
        text: 'Zone CO2 now recognizes "AV" in the point name as an alias so more CO2 points are classified correctly.',
      },
      {
        type: 'fix',
        text: 'Toast notifications (action confirmations) are now visible on the Energy Department page.',
      },
      {
        type: 'fix',
        text: 'Energy Department page now scrolls horizontally on mobile so tables are not clipped.',
      },
      {
        type: 'fix',
        text: 'ASHRAE report recommendations are now concise -- each recommendation is a single focused sentence instead of a multi-paragraph block.',
      },
      {
        type: 'fix',
        text: '618 8th St gas bill: billing period dates now parse correctly from this utility format.',
      },
      {
        type: 'feature',
        text: 'Zoom controls added to Meter Performance, Budget, and ECM Calculator tables -- use + / - to adjust text size for easier reading.',
      },
    ],
  },
  {
    v: 'v2026.06.02.440',
    date: '2026-06-02',
    title: 'Equipment Matrix: point-matching quality fix (M1-M8)',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix now correctly classifies ~157 previously mis-mapped points -- outdoor airflow no longer lands in zone discharge-flow columns, water-system flow points no longer appear in airflow columns, building static pressure routes to the right column, and cross-system variants (CHW/DHW/alarm) are blocked from hot-water columns.',
      },
      {
        type: 'feature',
        text: 'ASHRAE 36 compliance scoring now covers DOAS, hot-water pump, chilled-water pump, and broadcast-point equipment types that were previously unscored.',
      },
      {
        type: 'fix',
        text: 'Several column-display and compliance-scoring engines now share the same improved matching logic -- a point that displays in the correct column also scores correctly for gap analysis.',
      },
    ],
  },
  {
    v: 'v2026.06.02.439',
    date: '2026-06-02',
    title:
      'Equipment Matrix Phase 3a: 28 new point categories, regrouped Manage Mappings, OA humidity/dewpoint/enthalpy, reheat valve fix',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix now recognizes 28 additional point types across AHU, VAV, FCU, heater, exhaust fan, zone, and furnace equipment -- preheat temp, coil leaving temps, return CO2/RH, duct static pressure setpoints, ventilation CFM, damper positions, fan amps, and more are now classified instead of falling through to "Other".',
      },
      {
        type: 'feature',
        text: 'The Manage Mappings dropdown is now organized into 10 intuitive subject groups (Temperatures, Airflow, Humidity, CO2/IAQ, Pressures, Valves/Dampers, Fan/Pump Status, Demand/Mode, Setpoints, Other) instead of a flat alphabetical list -- easier to find the right mapping.',
      },
      {
        type: 'feature',
        text: 'Outside Air Relative Humidity, Dewpoint, and Enthalpy columns now appear for AHU and zone-level equipment (VAV, FCU, heater, furnace). Dewpoint is now its own separate category -- no longer aliased from wet bulb.',
      },
      {
        type: 'fix',
        text: 'Reheat valve points are no longer shadowed by the heating valve column -- reheat valve now maps correctly to its own dedicated column.',
      },
    ],
  },
  {
    v: 'v2026.06.02.438',
    date: '2026-06-02',
    title:
      'Equipment Matrix Phase 2: smarter point matching -- fewer junk readings, Virtual points normalized, collision warnings',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix now filters out alarm, limit, setpoint, and capacity points from live-reading columns (SAT, RAT, MAT, supply fan speed, cooling/heating valves, CO2) -- junk readings like "Cooling Valve Capacity GPM" or "Low Mixed Air Temperature" no longer appear in those columns.',
      },
      {
        type: 'fix',
        text: 'WebCTRL "Virtual Zone Temperature" points now map correctly to the Zone Temperature column instead of falling through to unmatched.',
      },
      {
        type: 'fix',
        text: 'Outside Air Wet Bulb and Broadcast Wet Bulb points on AHU and DHU equipment are now recognized (previously only matched cooling towers).',
      },
      {
        type: 'change',
        text: 'When two distinct real-sensor points compete for the same matrix column, a console warning is emitted with both point names so the conflict can be traced and corrected. Virtual points lose silently to real readings -- this is expected behavior.',
      },
    ],
  },
  {
    v: 'v2026.06.02.437',
    date: '2026-06-02',
    title:
      'Equipment Matrix: footer columns now freeze correctly in Raw and Audit views, pagination resets scroll position',
    items: [
      {
        type: 'fix',
        text: 'Footer rows (Totals and Average) in the Equipment Matrix Raw and Audit views now freeze their left columns correctly -- they no longer scroll out of view horizontally when you have many columns.',
      },
      {
        type: 'fix',
        text: 'Navigating to the next or previous page in Equipment Matrix now scrolls the table back to the top-left, so you always start reading from the beginning of the new page.',
      },
    ],
  },
  {
    v: 'v2026.06.02.436',
    date: '2026-06-02',
    title:
      'Equipment Matrix Phase 1 fixes: safer temp ranges, better tooltips, improved point classification, sticky Summary header',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix no longer shows implausible temperature readings -- values outside the valid sensor range are now flagged and excluded.',
      },
      {
        type: 'fix',
        text: 'Snapshot tooltips in Equipment Matrix now show the actual point name instead of a generic label.',
      },
      {
        type: 'fix',
        text: 'Demand and schedule exclusion rules are narrowed so fewer valid points are accidentally filtered out.',
      },
      {
        type: 'fix',
        text: 'Air-source equipment points are no longer excluded; they now appear correctly in the matrix.',
      },
      {
        type: 'fix',
        text: 'Summary table header in Equipment Matrix stays visible while scrolling through long building lists.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix table zoom is now consistent -- all tables scale together when you adjust zoom.',
      },
    ],
  },
  {
    v: 'v2026.06.02.435',
    date: '2026-06-02',
    title: 'City of Baldwin data-quality improvements: bill dates, clean addresses, and invalid meter readings flagged',
    items: [
      {
        type: 'fix',
        text: 'City of Baldwin bills now capture the billing date and period, show a clean service address, and flag meter readings that scan noise inflated to impossible values.',
      },
    ],
  },
  {
    v: 'v2026.06.02.434',
    date: '2026-06-02',
    title: 'City of Baldwin municipal bills now extract correctly from scanned PDFs',
    items: [
      {
        type: 'fix',
        text: 'City of Baldwin municipal bills now extract correctly from the scanned PDFs — account numbers and electric/water/sewer charges and totals are read even on imperfect scans (a prior version dropped every page to manual review).',
      },
    ],
  },
  {
    v: 'v2026.06.01.433',
    date: '2026-06-01',
    title:
      'Equipment Matrix recognizes far more equipment types, CO2 gap lowers coverage score, City of Baldwin water/sewer fixes',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix now recognizes far more equipment — elevators, security and access control, environmental monitoring, and more — so virtually nothing is left as generic "Other," and more BAS points map to named columns in the All Points drawer.',
      },
      {
        type: 'feature',
        text: 'Audit coverage now reflects missing CO2 sensors (demand control ventilation readiness) — units without CO2 sensors show a lower coverage score instead of silently skipping the check.',
      },
      {
        type: 'fix',
        text: 'City of Baldwin municipal bills: water and sewer usage now record correctly, and accounts with two water meters add both meters together.',
      },
    ],
  },
  {
    v: 'v2026.06.01.432',
    date: '2026-06-01',
    title: 'Equipment Matrix captures all BAS points with expandable All Points drawer and smart column filtering',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix now captures every BAS point from the imported file — nothing is dropped. Each equipment row has an expand arrow that opens an "All Points" drawer listing every point and its value.',
      },
      {
        type: 'feature',
        text: "When you filter the matrix to a single building, only the columns that building's equipment actually uses are shown — no more empty columns cluttering the view.",
      },
    ],
  },
  {
    v: 'v2026.06.01.431',
    date: '2026-06-01',
    title: 'Equipment classifier overhaul, Equipment Type column, and Constellation gas bill support',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix now identifies fan coils, heaters, exhaust fans, DOAS units, furnaces, and zone terminals by their actual BAS points — far fewer items appear as "Other." Re-import your CSVs to pick up the new classifications.',
      },
      {
        type: 'fix',
        text: 'Zone terminals (Zone-F3-7 style names) were incorrectly tagged as lighting — they are now classified as zone terminals. Some equipment wrongly tagged as cooling tower has also been corrected.',
      },
      {
        type: 'feature',
        text: 'Equipment Matrix now shows the full control-program name in the Equipment Name column and adds a new Equipment Type column. The Audit and Raw view buttons are always visible, and long building names like "MedAct 51/SS Olathe" no longer get cut off. A phantom equipment row that appeared for some buildings has been removed.',
      },
      {
        type: 'feature',
        text: 'ASHRAE reports now include all the newly recognized equipment types in their equipment counts and summaries.',
      },
      {
        type: 'feature',
        text: 'Gas bills: Constellation NewEnergy consolidated invoices are now supported. Fixed duplicate "parse error" entries that appeared when a bill failed to extract. Multi-account Kansas Gas Service PDFs now read each account’s own usage and cost data correctly.',
      },
    ],
  },
  {
    v: 'v2026.06.01.430',
    date: '2026-06-01',
    title: 'Equipment Matrix humidity sensor support, KGS multi-account extraction, and bill routing improvements',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix now recognizes Zone Humidity sensors — improvements to point recognition apply to your existing data automatically, no re-import needed.',
      },
      {
        type: 'fix',
        text: 'Gas bill reading is more accurate on multi-account PDF statements — each account’s charges and meter data now stay matched to that account.',
      },
      {
        type: 'fix',
        text: 'Bills route more reliably to the correct building when multiple units share the same street address — different door numbers now become separate meters under one building.',
      },
    ],
  },
  {
    v: 'v2026.06.01.429',
    date: '2026-06-01',
    title: 'Equipment Matrix point-display fixes and DCV readiness in ASHRAE reports',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix now shows Zone CO2, Discharge Airflow, and other points from WebCTRL exports that were previously missing or blank — re-import your CSVs to apply.',
      },
      {
        type: 'fix',
        text: 'Zone temperatures now populate in the Summary view.',
      },
      {
        type: 'fix',
        text: 'A value of 0 now displays as "0" instead of blank — on screen and in CSV exports.',
      },
      {
        type: 'fix',
        text: 'Fixed cooling and heating setpoints that were wrongly showing 0 because a "Setpoint Adjust" reading was overwriting the real setpoint.',
      },
      {
        type: 'fix',
        text: 'Fixed the Damper Position column always showing blank.',
      },
      {
        type: 'fix',
        text: 'Fixed the "Manage Mappings" button doing nothing when clicked.',
      },
      {
        type: 'feature',
        text: 'ASHRAE reports are simpler and more concise, and now include a Demand Control Ventilation readiness section showing how many units are missing CO2 sensors.',
      },
    ],
  },
  {
    v: 'v2026.05.30.428',
    date: '2026-05-30',
    title: 'Reset Data now wipes all stored data, with a clearer warning',
    items: [
      {
        type: 'fix',
        text: 'Reset Data now fully erases all stored data on this device — including the Equipment Matrix database — not just project and bill data. The confirmation message now clearly describes what will be deleted.',
      },
      {
        type: 'fix',
        text: 'Fixed the Microsoft sign-in library failing to load (404). Microsoft 365 sign-in and Outlook sync now work correctly.',
      },
    ],
  },
  {
    v: 'v2026.05.30.427',
    date: '2026-05-30',
    title: 'Zone temps, print margins, and gas bill warnings fixed',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix now shows zone temperatures for far more buildings (an alarm status point was overwriting the real reading) — re-import your CSVs to apply.',
      },
      {
        type: 'fix',
        text: 'ASHRAE report print margins fixed to a proper 0.5-inch so content no longer falls in the non-printable zone.',
      },
      {
        type: 'fix',
        text: 'Kansas Gas Service bills no longer show a false “gas total differs” warning.',
      },
    ],
  },
  {
    v: 'v2026.05.30.426',
    date: '2026-05-30',
    title: 'Sidebar version badge now always shows the live release number',
    items: [
      {
        type: 'fix',
        text: 'The version number shown in the sidebar now always matches the live release (it was previously stuck on an old hardcoded value).',
      },
    ],
  },
  {
    v: 'v2026.05.30.425',
    date: '2026-05-30',
    title: 'Equipment Matrix: filter and count Lighting and Other equipment',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix now lets you filter by Lighting and Other equipment types using the Type dropdown. The summary bar also shows Lighting and Other counts when those equipment types are present in your project.',
      },
    ],
  },
  {
    v: 'v2026.05.30.424',
    date: '2026-05-30',
    title: 'Equipment Matrix no longer shows empty after a page refresh',
    items: [
      {
        type: 'fix',
        text: 'Fixed the Equipment Matrix sometimes showing empty after a refresh while your data was still loading. It now shows "Loading…" and fills in automatically once the database finishes loading — your data was never lost.',
      },
    ],
  },
  {
    v: 'v2026.05.30.423',
    date: '2026-05-30',
    title: 'Service Department backup and restore now capture all saved data',
    items: [
      {
        type: 'fix',
        text: 'Service Department backup and restore now include all saved data (service agreements, staff, and dispatch records). Previously these backups were nearly empty and restoring could wipe data.',
      },
    ],
  },
  {
    v: 'v2026.05.30.422',
    date: '2026-05-30',
    title: 'Equipment Matrix data-loss fix — large imports now save reliably',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix imports no longer silently fail on the Energy page. Large projects (2,000+ rows) were hitting a browser storage size limit and losing all imported data on reload. Saves now go to IndexedDB (no size limit) instead of the limited localStorage.',
      },
      {
        type: 'fix',
        text: 'Toast notifications (the green/red status messages) now work correctly on the Energy page. They were silently throwing errors before, so some import feedback was invisible.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix footer now shows real counts per point type in the Page Total and Total rows, instead of dashes.',
      },
      {
        type: 'fix',
        text: 'Backup and Restore on the Energy page now saves/loads from IndexedDB, matching where data is actually stored.',
      },
    ],
  },
  {
    v: 'v2026.05.29.421',
    date: '2026-05-29',
    title: 'Better equipment-type classification; ASHRAE Service Proposal report fixes',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix now correctly classifies more equipment types. HVAC subtypes and lighting controls are recognized by name. The Other catch-all dropped from ~51% to ~17% on a real project import.',
      },
      {
        type: 'fix',
        text: 'ASHRAE Service Proposal reports now populate the Sequences section with all 14 sequence-key descriptions instead of showing a blank table.',
      },
      {
        type: 'fix',
        text: 'ASHRAE report headers now show the real project name instead of object Object.',
      },
    ],
  },
  {
    v: 'v2026.05.29.420',
    date: '2026-05-29',
    title: 'Equipment Matrix preserves notes on re-import; Backup/Restore/Reset buttons fixed in Energy page',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix re-import (Replace mode) now preserves any hand-typed notes you added to rows. If the new CSVs remove a building, a yellow warning lists which buildings were dropped so nothing disappears silently.',
      },
      {
        type: 'fix',
        text: 'Backup Data, Restore Data, and Reset Data buttons in the Energy department sidebar now work correctly — they were throwing an error and doing nothing before this fix.',
      },
    ],
  },
  {
    v: 'v2026.05.29.419',
    date: '2026-05-29',
    title: 'Reset Data warning strengthened; ASHRAE report descriptions added',
    items: [
      {
        type: 'fix',
        text: 'Reset Data button now shows a warning tooltip on hover — hover over it to see the full warning before clicking. The confirmation dialog also uses clearer language reminding you to download a backup first.',
      },
      {
        type: 'fix',
        text: 'ASHRAE 36 gap reports now show plain-language descriptions for chilled water plant, hot water plant, and cooling tower points (e.g. "Primary chilled water pump status feedback") instead of raw key names like pchwpStatus.',
      },
    ],
  },
  {
    v: 'v2026.05.29.410',
    date: '2026-05-29',
    title: 'Equipment Matrix imports survive an immediate page refresh',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix: imported data is now fully written to storage before the success message appears — refreshing the page immediately after an import no longer wipes the data.',
      },
      {
        type: 'fix',
        text: 'A page-unload warning now appears if you try to close or navigate away while an Equipment Matrix save is still in progress.',
      },
    ],
  },
  {
    v: 'v2026.05.28.409',
    date: '2026-05-29',
    title: 'Equipment Matrix import window stays open until you click Done',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix import: the import window no longer closes itself after a few seconds — the import summary stays on screen until you click Done, so you can actually read it.',
      },
    ],
  },
  {
    v: 'v2026.05.28.408',
    date: '2026-05-29',
    title: 'Equipment Matrix: empty state, scrolling fix, Coverage % in totals',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix now shows a clear empty state with an Import button when a project has no data yet — no more blank screen.',
      },
      {
        type: 'fix',
        text: 'Fixed the Equipment Matrix table not scrolling — the table now scrolls correctly within the panel.',
      },
      {
        type: 'feature',
        text: 'The Page Total and Total rows in the Equipment Matrix footer now show average Coverage % in addition to point counts.',
      },
    ],
  },
  {
    v: 'v2026.05.28.407',
    date: '2026-05-28',
    title: 'Equipment Matrix and BAS Trends tabs work again',
    items: [
      {
        type: 'fix',
        text: 'Fixed: the Equipment Matrix project tab opens correctly again — it was erroring and doing nothing. The BAS Trends tab also no longer errors.',
      },
    ],
  },
  {
    v: 'v2026.05.28.406',
    date: '2026-05-28',
    title: 'No more sideways scroll on phones and tablets',
    items: [
      {
        type: 'fix',
        text: 'Phones and tablets no longer scroll sideways — page content now reflows to fit the screen width below 900px.',
      },
    ],
  },
  {
    v: 'v2026.05.28.405',
    date: '2026-05-28',
    title: 'Mobile-responsive layout and live Dashboard Overview tiles',
    items: [
      {
        type: 'feature',
        text: 'CompanyHub now works on phones and tablets — the sidebar collapses into a tap-to-open menu (hamburger) on small screens, layouts reflow to fit, and wide tables scroll within their panels.',
      },
      {
        type: 'fix',
        text: 'The Dashboard Overview tiles (Energy Projects, Service Staff, SA Records) now show live counts from your actual data instead of fixed placeholder numbers.',
      },
    ],
  },
  {
    v: 'v2026.05.28.404',
    date: '2026-05-28',
    title: 'ECM Calculator tooltips + Meter Performance Minimum Hours chart',
    items: [
      {
        type: 'feature',
        text: 'ECM Calculators now show help tooltips — hover any input label for a plain-language explanation of what to enter.',
      },
      {
        type: 'feature',
        text: 'Meter Performance now includes a Minimum Hours chart and an auto-scaling Load Factor axis for clearer demand analysis.',
      },
    ],
  },
  {
    v: 'v2026.05.28.403',
    date: '2026-05-28',
    title: 'Sidebar bottom items always reachable at any window height',
    items: [
      {
        type: 'fix',
        text: 'Sidebar bottom items (Settings, version) no longer get cut off — the navigation now scrolls when the window is short, so everything stays reachable at any window height.',
      },
    ],
  },
  {
    v: 'v2026.05.28.402',
    date: '2026-05-28',
    title: 'Projects and bills now load correctly after a data reset',
    items: [
      {
        type: 'fix',
        text: 'After clearing localStorage (via Clear All Data or a browser reset), projects and utility bills now display immediately on reload — the app reads from its IndexedDB cache when available, so data is never lost between page loads.',
      },
    ],
  },
  {
    v: 'v2026.05.28.401',
    date: '2026-05-28',
    title: 'Window overflow fix — pages no longer stretch beyond screen width',
    items: [
      {
        type: 'fix',
        text: 'Pages and panels no longer expand beyond the window edge — the dashboard, energy department, and all tabs now stay within the visible screen area without horizontal scrolling.',
      },
    ],
  },
  {
    v: 'v2026.05.28.400',
    date: '2026-05-28',
    title: 'Equipment Matrix sort and audit footer improvements',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix now lists HVAC equipment first by default — AHUs, VAVs, and fan-powered boxes appear at the top, followed by pumps, cooling towers, and other equipment types.',
      },
      {
        type: 'feature',
        text: 'Equipment Matrix audit view now shows point totals in the Page Total and Total footer rows instead of dashes — making it easier to see how many BAS points are on the current page and across all equipment.',
      },
    ],
  },
  {
    v: 'v2026.05.28.399',
    date: '2026-05-28',
    title: 'Equipment Matrix project sync, VFD fix, tab handler guard',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix now correctly tracks which project is active — switching projects in the sidebar updates the matrix without requiring a manual reload.',
      },
      {
        type: 'fix',
        text: 'VFD Integration is no longer incorrectly classified as a separate equipment category — it is now recognized as a flag on the equipment it belongs to.',
      },
      {
        type: 'fix',
        text: 'Opening the Equipment Matrix tab from a project no longer causes an error on pages where the matrix is not loaded.',
      },
    ],
  },
  {
    v: 'v2026.05.28.398',
    date: '2026-05-28',
    title: 'Empty-state fixes, error feedback, tab reorder',
    items: [
      {
        type: 'fix',
        text: 'Energy Savings tab no longer shows an empty table when no measures are saved — it now shows a clear "no data" message.',
      },
      {
        type: 'fix',
        text: 'Saving a meter or building now shows a success or error message so you know if it worked.',
      },
      {
        type: 'change',
        text: 'Project tabs reordered: Savings, Budget, and District Calendar tabs now appear after Equipment Matrix and BAS Trends.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix now correctly distinguishes "no data loaded" from "filters excluded all rows" — and includes a Clear All Data button in the toolbar.',
      },
    ],
  },
  {
    v: 'v2026.05.28.397',
    date: '2026-05-28',
    title: 'Equipment Matrix audit cells now scale with zoom',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix Audit View — audit compliance cells now scale correctly when you zoom in or out. Previously, inline font sizes were locking the text at 11px regardless of zoom level.',
      },
    ],
  },
  {
    v: 'v2026.05.28.396',
    date: '2026-05-28',
    title: 'Equipment Matrix tooltips, KGS bill extraction fixes',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix Audit View — hover over any cell to see a tooltip explaining what the audit status means and where the data came from.',
      },
      {
        type: 'fix',
        text: 'Equipment Matrix — zoom no longer overrides the font size set for individual cells; text is now consistently sized when zooming in or out.',
      },
      {
        type: 'fix',
        text: 'KGS gas bills — multi-page PDF reports now correctly show the KGS brand header on every page instead of only the first.',
      },
      {
        type: 'fix',
        text: 'KGS gas bills — sanity check now accounts for Delivery Charge, Gas System Reliability, Weather Normalization, Winter Event Cost, and Franchise Fee so those charges no longer trigger a false-positive mismatch warning.',
      },
    ],
  },
  {
    v: 'v2026.05.27.395',
    date: '2026-05-27',
    title: 'Floor parser improvements',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix now recognizes text floor names — First Floor through Tenth Floor, Ground Floor, Ground Level, Penthouse, Rooftop, Basement, Mezzanine, and Lobby. Previously only numeric floors like 1st Floor were detected.',
      },
    ],
  },
  {
    v: 'v2026.05.27.394',
    date: '2026-05-27',
    title: 'Generate Report improvements',
    items: [
      {
        type: 'fix',
        text: "Generate Report popup — Edit buttons now open a separate window so you don't lose your selections. Previously clicking Edit navigated away from the modal.",
      },
      {
        type: 'feature',
        text: 'Generate Report popup — warnings now show for Contract Projection, Electric, Gas, and Propane sections when data is missing, with Edit buttons to fix them',
      },
    ],
  },
  {
    v: 'v2026.05.27.393',
    date: '2026-05-27',
    title: 'Equipment Matrix scroll fix and legend spacing',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix table can now scroll vertically to show all rows — previously rows were silently cut off',
      },
      {
        type: 'fix',
        text: 'Audit View legend bar (Yes/Fuzzy/No/N/A/--) pills are now properly spaced apart instead of running together',
      },
    ],
  },
  {
    v: 'v2026.05.27.392',
    date: '2026-05-27',
    title: "Equipment Matrix redesign, What's New popup, and 5 fixes",
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix Summary View redesigned as a building table — shows Zone Air Temp, Heating Setpoint, Cooling Setpoint, and Zones vs Setpoints per building. Click any building to drill into its detailed equipment list.',
      },
      {
        type: 'feature',
        text: 'Average and Total Average rows now appear at the bottom of all Equipment Matrix views (Summary, Audit, and Raw)',
      },
      {
        type: 'feature',
        text: "What's New popup redesigned — current version takes up the full screen, scroll down for previous versions. New settings: choose to show every login, only on updates, or never.",
      },
      {
        type: 'feature',
        text: 'Meter Performance tab — Load Factor Trend chart and Minimum Hours chart added for electric meters. Demand chart moved above the data table.',
      },
      {
        type: 'fix',
        text: 'Manage Mappings — custom point mappings now actually affect the audit compliance results. Previously they were saved but had no effect.',
      },
      {
        type: 'fix',
        text: 'Bill extraction no longer freezes the browser during verification — large uploads process smoothly with a responsive cancel button',
      },
      {
        type: 'fix',
        text: 'Energy Graphics now shows Water, Sewer, and Stormwater data for projects that were missing them after the commodity migration',
      },
      { type: 'change', text: 'Sync to Outlook button removed from the top bar across all pages' },
    ],
  },
  {
    v: 'v2026.05.27.391',
    date: '2026-05-27',
    title: "What's New redesign, legend, timestamps, settings toggle",
    items: [
      {
        type: 'feature',
        text: "What's New popup redesigned: current version fills the modal, previous versions scroll below — making it clear you are looking at the latest release.",
      },
      {
        type: 'feature',
        text: 'Symbol legend added: + means New Feature, checkmark means Bug Fix, and bullet means Change.',
      },
      {
        type: 'feature',
        text: 'Timestamps added to each version entry so you can see when each release shipped.',
      },
      {
        type: 'feature',
        text: 'Settings toggle added: choose whether the popup appears on every login, only when a new version ships, or never.',
      },
    ],
  },
  {
    v: 'v2026.05.27.390',
    date: '2026-05-27',
    title:
      'BAS Trends — Phase 4 bill correlation, Phase 5 EM integration, moved to project subtab; tab persistence fix',
    items: [
      {
        type: 'fix',
        text: 'Tab persistence now checks sessionStorage first, then URL params, then localStorage — fixes tabs not restoring correctly after navigation.',
      },
      {
        type: 'fix',
        text: 'sv() null guard added to prevent errors when storage keys return undefined.',
      },
      {
        type: 'feature',
        text: 'BAS Trends Phase 4: bill correlation view — overlays BAS fault periods against utility bill data to quantify energy cost impact.',
      },
      {
        type: 'feature',
        text: 'BAS Trends Phase 5: EM (Energy Manager) integration — BAS Analysis button on utility bill rows launches fault correlation for that billing period.',
      },
      {
        type: 'feature',
        text: 'Equipment Matrix Phase 5: behavior column added to show control strategy per equipment unit.',
      },
      {
        type: 'feature',
        text: 'BAS Trends moved from Energy sidebar to project subtab for better context alongside project data.',
      },
    ],
  },
  {
    v: 'v2026.05.27.388',
    date: '2026-05-27',
    title: 'BAS Trends — CSV import, health score dashboard, fault log, timeline heat map, OAT scatter chart',
    items: [
      {
        type: 'feature',
        text: 'New BAS Trends view in Energy Department: import CSV trend data exported from your BAS. Find the view in the Energy project tab under BAS Trends.',
      },
      {
        type: 'feature',
        text: 'Health Score dashboard grades each equipment unit (EXCELLENT/GOOD/FAIR/POOR) across six fault categories: after-hours runtime, simultaneous heating+cooling, economizer misses, setpoint adherence, sensor health, and override rate.',
      },
      {
        type: 'feature',
        text: 'Fault Log shows detected faults as a filterable, sortable table with energy cost estimates. Faults can be acknowledged or resolved and that status is remembered.',
      },
      {
        type: 'feature',
        text: 'Timeline heat map shows fault density by equipment and month so you can spot seasonal patterns at a glance.',
      },
      {
        type: 'feature',
        text: 'OAT scatter chart plots equipment runtime or setpoint deviation against outdoor air temperature to reveal weather-dependent control problems.',
      },
    ],
  },
  {
    v: 'v2026.05.27.387',
    date: '2026-05-27',
    title: 'BACnet parser left-to-right floor scan, remove per-cell audit tooltips',
    items: [
      {
        type: 'fix',
        text: 'BACnet path floor extraction now scans left-to-right from index 2 instead of always taking the last segment. This correctly identifies floors in 4-segment paths like /Org/Building/First Floor/AHU Zone.',
      },
      {
        type: 'fix',
        text: 'Added plant, station, domestic, exterior, and interior to the BACnet segment rejection list so these equipment category nodes are never stored as floor labels.',
      },
      {
        type: 'fix',
        text: 'Removed per-cell tooltips from the Equipment Matrix audit view data cells. Legend badges and column headers retain their tooltips.',
      },
    ],
  },
  {
    v: 'v2026.05.27.386',
    date: '2026-05-27',
    title: 'Import summary with category breakdown, scrollable file list, fix row count display',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix import modal now shows a category breakdown after import (AHU, VAV, FPB, etc.) with counts and percentages, building count, BAS point count, and floor field coverage.',
      },
      {
        type: 'fix',
        text: 'Import modal row count now correctly shows equipment rows (not raw BAS points). Previously a WebCTRL import of 2,700 units would show 37,800 rows.',
      },
      {
        type: 'feature',
        text: 'File list in the import modal is now scrollable (max 150px) and shows the queued file count.',
      },
      {
        type: 'feature',
        text: 'Import modal stays open 3 seconds (4 seconds if Other rate is high) so users can read the summary before it closes.',
      },
    ],
  },
  {
    v: 'v2026.05.27.385',
    date: '2026-05-27',
    title: 'Tab persistence hotfix, Baldwin City bill extractor, Equipment Matrix Summary View',
    items: [
      {
        type: 'fix',
        text: 'Tab persistence hotfix: users who ran the IDB migration before v383 had their active tab and settings wiped. This is now repaired automatically on every page load.',
      },
      {
        type: 'feature',
        text: 'Baldwin City utility bills (electric, water, sewer) can now be extracted automatically from PDFs.',
      },
      {
        type: 'feature',
        text: 'Equipment Matrix now has a Summary View — a card-based snapshot showing average, min, and max values for each equipment category and building at a glance.',
      },
    ],
  },
  {
    v: 'v2026.05.27.384',
    date: '2026-05-27',
    title: 'Audit View point values, Manage Mappings redesign, data-loss fix',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix Audit View now shows the actual BAS point values from your data instead of just Yes/No — so you can see exactly what is monitored and what is missing.',
      },
      {
        type: 'feature',
        text: 'Manage Point Mappings has been redesigned. It now shows both mapped and unmapped points in one place, grouped by function, making it much easier to see gaps and add missing mappings.',
      },
      {
        type: 'fix',
        text: 'Fixed a data-loss bug in Manage Mappings where saving changes could silently delete custom mappings you had already set up.',
      },
    ],
  },
  {
    v: 'v2026.05.27.383',
    date: '2026-05-27',
    title: "Zoom fix, What's New button, tab persistence, auto-meter creation from bills",
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix zoom in/out now works correctly.',
      },
      {
        type: 'fix',
        text: "What's New button now works on the Energy Department page (was broken).",
      },
      {
        type: 'fix',
        text: 'Your active tab and settings now survive a page refresh — no more reverting to the Utility Data tab every time you reload.',
      },
      {
        type: 'feature',
        text: 'Bills that include an account number now automatically create a meter and match it to the right building — no manual setup needed.',
      },
    ],
  },
  {
    v: 'v2026.05.27.382',
    date: '2026-05-27',
    title: 'CSV import modal, floor column fix, lighting classification, Audit View legend',
    items: [
      {
        type: 'feature',
        text: 'CSV import now opens as a modal overlay with progress feedback so you can see what is happening during import.',
      },
      {
        type: 'fix',
        text: 'Floor column no longer shows equipment category names (like "Lighting" or "Environmental Index") — it only shows actual floor values.',
      },
      {
        type: 'fix',
        text: 'Lighting is now recognized as an equipment type and classified correctly in the Equipment Matrix.',
      },
      {
        type: 'fix',
        text: 'JOCO-style equipment names (e.g. "Cooling Towers - ADC") now parse correctly for non-HVAC equipment types.',
      },
      {
        type: 'fix',
        text: 'Audit View legend now has proper spacing and includes tooltip explanations for each compliance indicator.',
      },
      {
        type: 'fix',
        text: 'Removed the "(slow)" label from the All Rows option in the rows-per-page selector.',
      },
    ],
  },
  {
    v: 'v2026.05.27.381',
    date: '2026-05-27',
    title: 'Cleaner Equipment Matrix — no icons, no building totals, BAS point count',
    items: [
      {
        type: 'fix',
        text: 'Removed all icons and emoji from the Equipment Matrix — everything now uses plain readable text.',
      },
      {
        type: 'fix',
        text: 'Removed building summary and total rows from the Equipment Matrix to reduce clutter.',
      },
      {
        type: 'feature',
        text: 'Header now shows total BAS point count instead of a redundant row count.',
      },
      {
        type: 'fix',
        text: 'Fixed a pagination regression introduced in v380 that caused incorrect page counts.',
      },
    ],
  },
  {
    v: 'v2026.05.27.380',
    date: '2026-05-27',
    title: 'Equipment matrix UX pass 2, ASHRAE report sequence score fix, toISO guard, multi-account KGS splitting',
    items: [
      {
        type: 'fix',
        text: 'Equipment matrix: performance caching for compliance and normalization, collapse-aware pagination, Collapse All / Expand All button, empty cell span removal, search debounce.',
      },
      {
        type: 'fix',
        text: 'ASHRAE 36 report: sequence score always-0% fixed by using emComputeSequenceReadiness; gap descriptions added for ~40 missing point categories; footer blank label fixed; no-auditable-equipment sentinel.',
      },
      {
        type: 'fix',
        text: 'bill-analysis.js: toISO() now guards against double-conversion of already-ISO dates, preventing date corruption on re-import.',
      },
      {
        type: 'fix',
        text: 'energy-savings.js: multi-account KGS consolidated statements now split per account before extraction, preventing wrong meter/charge data from being saved.',
      },
    ],
  },
  {
    v: 'v2026.05.26.379',
    date: '2026-05-26',
    title:
      'Complete IndexedDB migration Batches 3-4: report history, value corrections, weather cache, bill view state, facility map',
    items: [
      {
        type: 'fix',
        text: 'Migrated en_report_history (report-engine.js, 5 call sites) and en_value_corrections + en_report_history read (csv-import.js, 3 call sites) from localStorage to IndexedDB.',
      },
      {
        type: 'fix',
        text: 'Migrated bills_view_state, bills_col_widths, en_wdd weather cache, en_utilityData legacy cleanup (utility-data.js, 7 call sites) from localStorage to IndexedDB.',
      },
      {
        type: 'fix',
        text: 'Migrated en_louisburg_facility_map (energy-savings.js, 1 call site) and en_dc_events clear (district-calendar.js, 1 call site) from localStorage to IndexedDB.',
      },
    ],
  },
  {
    v: 'v2026.05.26.363',
    date: '2026-05-26',
    title:
      'Fix Equipment Matrix frozen columns, scroll sync, scrollbar visibility, equipment name parsing, and column sort order',
    items: [
      {
        type: 'fix',
        text: 'Raised z-index ladder so frozen column headers no longer overlap scrolling content (sticky body cells: 10, all thead: 11, corner intersection: 12).',
      },
      {
        type: 'fix',
        text: 'Removed inline z-index:2 from dynamically written <th> elements so CSS z-index rules are no longer overridden by inline styles.',
      },
      {
        type: 'fix',
        text: 'Changed table border-collapse from collapse to separate+spacing:0 to fix Chrome/Edge sticky-header bug that broke frozen columns.',
      },
      {
        type: 'fix',
        text: 'Removed max-height:70vh from the scroll container so the horizontal scrollbar stays on-screen and the flex layout controls height naturally.',
      },
      {
        type: 'fix',
        text: 'Equipment name parser now auto-detects JOCO-style naming (Equipment Type - Building Abbr) so names like "Cooling Towers - ADC" display correctly.',
      },
      {
        type: 'fix',
        text: 'Dynamic columns are now sorted by point count descending after all safety-cap slicing, so the most common point names always appear leftmost.',
      },
    ],
  },
  {
    v: 'v2026.05.26.362',
    date: '2026-05-26',
    title:
      'Fix KGS startRead/endRead alias, equipment matrix empty-state + cell-budget, bill-analysis commodity filter + gas field mapping',
    items: [
      {
        type: 'fix',
        text: 'KGS bills now correctly populate billing period start/end dates (startRead/endRead). Previously these were blank due to a missing alias in the KGS extraction block.',
      },
      {
        type: 'fix',
        text: 'Equipment matrix empty-state message now appears correctly when no equipment rows are present in the current project.',
      },
      {
        type: 'fix',
        text: 'Equipment matrix cell-budget cap calculation corrected to accurately prevent runaway cell counts on edge-case datasets.',
      },
      {
        type: 'fix',
        text: 'Bill analysis commodity dropdown filter now correctly filters the bill list to show only bills of the selected commodity.',
      },
      {
        type: 'fix',
        text: 'KGS gas field mapping corrected in bill analysis so all charge fields (DeliveryCharge, GasSystemReliability, etc.) display with correct labels.',
      },
    ],
  },
  {
    v: 'v2026.05.26.361',
    date: '2026-05-26',
    title: 'Equipment Matrix render fix: limit dynamic columns to top 20, add safety cell budget',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix now limits dynamic point columns to the top 20 by frequency, preventing browser freeze on BAS imports with 2,700+ rows and hundreds of unique point names.',
      },
      {
        type: 'fix',
        text: 'Safety cell-budget cap further reduces columns if estimated cells per page exceeds 10,000, even after the top-20 limit.',
      },
      {
        type: 'feature',
        text: 'Added "Show All Point Columns" / "Limit to Top 20" toggle in the column-toggles bar so power users can see all columns when needed.',
      },
    ],
  },
  {
    v: 'v2026.05.25.360',
    date: '2026-05-25',
    title: 'Equipment Matrix pagination to handle 2700+ rows without crashing',
    items: [
      {
        type: 'fix',
        text: 'Equipment Matrix no longer crashes with RangeError on large datasets (2,721+ rows). Pagination renders 100 rows at a time by default.',
      },
      {
        type: 'feature',
        text: 'Previous/Next page controls and rows-per-page selector (50/100/250/All) added below the matrix table.',
      },
      { type: 'fix', text: 'Filter and column-toggle changes reset to page 1 automatically.' },
    ],
  },
  {
    v: 'v2026.05.25.359',
    date: '2026-05-25',
    title: 'Fix KGS extraction display: field order, Mcf source unit, date rendering, sum validation',
    items: [
      {
        type: 'fix',
        text: 'KGS bill fields now appear in correct order: account info, billing period/meter, balance forward, charges, totals. Previously charges appeared after totals.',
      },
      {
        type: 'fix',
        text: 'Usage field labeled "Usage (Mcf)" instead of raw unlabeled number. Date fields (BillingPeriodStart, BillingPeriodEnd, StatementDate) now display correctly instead of showing truncated digits.',
      },
      {
        type: 'fix',
        text: 'Charge sum validation now includes all KGS charges (DeliveryCharge, GasSystemReliability, WeatherNormalization, WinterEventCost, FranchiseFee). Removed duplicate FuelAdjustment alias that was inflating sums.',
      },
    ],
  },
  {
    v: 'v2026.05.25.358',
    date: '2026-05-25',
    title: 'Equipment Matrix redesign: sticky headers, edit mode toggle, dynamic columns, floor parsing',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix now shows all imported equipment — no type filtering. Rows for unrecognized control programs are kept instead of dropped.',
      },
      {
        type: 'feature',
        text: 'Matrix is read-only by default. An Edit Mode toggle button enables cell editing, preventing accidental edits during review.',
      },
      {
        type: 'feature',
        text: 'Frozen header row and first 3 columns (sticky CSS) so column/row labels stay visible while scrolling large matrices.',
      },
      { type: 'feature', text: 'Thicker 14px scrollbar with accent-colored thumb for visibility on wide tables.' },
      { type: 'feature', text: 'Floor parsed from BACnet path segment 3 instead of fragile program-name regex.' },
      {
        type: 'feature',
        text: 'Column headers generated dynamically from point names in the imported data. Unused columns are omitted.',
      },
      { type: 'feature', text: 'Category column shows original control program name from BACnet path.' },
    ],
  },
  {
    v: 'v2026.05.25.357',
    date: '2026-05-25',
    title: 'KGS extraction accuracy fixes — 9 regex issues fixed, 276/276 fields correct',
    items: [
      {
        type: 'fix',
        text: 'Fixed 9 KGS regex issues in energy-savings.js: added fixNum() OCR colon-to-period normalizer, expanded char class to [\\d,.:]+, StatementDate garble fallback, RateSchedule Residential match, CustomerName same-line OCR layout, PaymentsReceived plural + CR suffix, TotalCurrentCharges multiline anchor, TotalAmountDue digit-start guard, GasSystemReliability optional CR. All 276 fields across 12 bills now extract correctly.',
      },
    ],
  },
  {
    v: 'v2026.05.25.356',
    date: '2026-05-25',
    title: 'Complete KGS bill extraction rewrite + fix save path date handling and field mappings',
    items: [
      {
        type: 'fix',
        text: 'Complete KGS extraction rewrite in energy-savings.js: dedicated parser extracts all fields — meter reads, multiplier, all charges, statement date, previous balance, payments, franchise fees.',
      },
      {
        type: 'fix',
        text: 'Fixed 5 toISO copies in bill-analysis.js for dash-format dates (MM-DD-YY), added 7 KGS field mappings, service address from filename, account auto-population on first save.',
      },
    ],
  },
  {
    v: 'v2026.05.25.355',
    date: '2026-05-25',
    title: 'Fix toDate crash on undefined input that blocks PDF extraction',
    items: [
      {
        type: 'fix',
        text: 'Added null/undefined guard to inline toDate() arrow function in _postExtractionVerify (bill-analysis.js line ~2518): if (!d) return null. Previously crashed with "Cannot read properties of undefined (reading \'length\')" whenever BillingPeriodStart or BillingPeriodEnd was missing, freezing the UI on "Verifying extraction...".',
      },
      {
        type: 'fix',
        text: 'Wrapped entire _postExtractionVerify function body in try/catch. If any verification step throws, the function logs a console.warn and returns bills unchanged rather than propagating the error to the caller.',
      },
    ],
  },
  {
    v: 'v2026.05.25.354',
    date: '2026-05-25',
    title: 'Fix 23 corrupted emoji icons showing as ? throughout EMS Leads and report engine',
    items: [
      {
        type: 'fix',
        text: 'Replaced 18 corrupted ? icons in energy-department.html: PDF/OCR Clear button (✕), column sort indicators (⇅), Add Lead button (+), Remove field button (✕), overdue/scheduled action icons (⚠/📅), sort direction (▲/▼), clear sort (✕), move up/down client type (▲/▼), delete client type (✕), CSV parse OK (✓), no duplicates (✓), Report History modal close (✕), Back to Energy Graphics (←), Return to Sign In (←), Meter Match Found (✓), CSV mapping arrow (→).',
      },
      {
        type: 'fix',
        text: 'Replaced 8 corrupted ? icons in report-engine.js: kWh Saved icon (⚡), Gal Saved propane icon (🛢), Total Saved icon (💰), delete report history button (✕), contact move up/down buttons (▲/▼), formula popover close (✕), clear notification button (✕).',
      },
    ],
  },
  {
    v: 'v2026.05.25.352',
    date: '2026-05-25',
    title: 'Fix Kansas Gas Service bill extraction (11 regex issues) and reorder Equipment Matrix tab',
    items: [
      {
        type: 'fix',
        text: 'Fixed 9 KGS extraction issues: multi-bill splitter, account number, billing period, Mcf→therms conversion, gas charge, meter number, rate schedule, service address, and customer name.',
      },
      {
        type: 'fix',
        text: 'Fixed 4 toISO() date conversion instances to handle dash-separated dates (MM-DD-YY) used in KGS bills, plus KGS-aware retry bypass to skip unnecessary OCR passes.',
      },
      {
        type: 'fix',
        text: 'Moved Equipment Matrix tab to appear between Utility Data and HVAC Load Est in the project tab bar.',
      },
    ],
  },
  {
    v: 'v2026.05.25.351',
    date: '2026-05-25',
    title: 'Fix page load lag by clearing localStorage after IndexedDB migration',
    items: [
      {
        type: 'fix',
        text: 'Added fast early-exit in migrateFromLocalStorage() when localStorage is empty, eliminating redundant IDB reads on every load after initial migration.',
      },
      {
        type: 'fix',
        text: 'localStorage is now cleared after a successful IndexedDB migration, eliminating the double-read (localStorage + IDB) that caused ~6.4s load times.',
      },
    ],
  },
  {
    v: 'v2026.05.24.350',
    date: '2026-05-24',
    title: 'Add IndexedDB storage layer with auto-migration from localStorage',
    items: [
      {
        type: 'feature',
        text: 'Added IndexedDB storage layer (app/db.js) with synchronous cache, auto-migration from localStorage on first load, and localStorage fallback if IDB is unavailable.',
      },
      {
        type: 'fix',
        text: 'Added dedup guards in init() and saveProject() to prevent and clean up duplicate project entries caused by the prior recursion bug.',
      },
    ],
  },
  {
    v: 'v2026.05.24.349',
    date: '2026-05-24',
    title: 'Fix saveProject recursion bug and remaining corrupted characters',
    items: [
      {
        type: 'fix',
        text: 'Fixed infinite recursion in saveProject/closeProjModal — removed auto-save block from closeProjModal that caused mutual recursion and duplicate project entries on new project creation.',
      },
      {
        type: 'fix',
        text: 'Fixed 22 remaining corrupted ? characters in energy-department.html: modal close buttons (✕), sidebar collapse tab (◀), and export/apply button symbols.',
      },
    ],
  },
  {
    v: 'v2026.05.24.348',
    date: '2026-05-24',
    title: 'Fix corrupted Unicode characters',
    items: [
      {
        type: 'fix',
        text: 'Restored 122 corrupted Unicode characters (U+FFFD) in energy-department.html: em dashes, middle dots, angle quotes, multiplication sign, en dash, and checkmarks.',
      },
    ],
  },
  {
    v: 'v2026.05.24.347',
    date: '2026-05-24',
    title: 'Building list import from Excel/CSV',
    items: [
      {
        type: 'feature',
        text: 'Added Import List button next to Add Building in the project sidebar. Accepts .xlsx or .csv files with Building Name, SQFT, and Address columns. Shows a preview table with checkboxes before importing.',
      },
    ],
  },
  {
    v: 'v2026.05.24.346',
    date: '2026-05-24',
    title: 'Fix corrupted title tag and add inline SVG favicon',
    items: [
      {
        type: 'fix',
        text: 'Fixed corrupted title tag in energy-department.html (? → em dash) and added inline SVG favicon to all 4 HTML pages so the browser tab shows the CompanyHub icon',
      },
    ],
  },
  {
    v: 'v2026.05.22.345',
    date: '2026-05-23',
    title: 'Restore all emoji icons',
    items: [
      {
        type: 'fix',
        text: 'Restored 134+ emoji characters in energy-department.html and app/report-engine.js that were showing as literal ?? — sidebar icons, nav tabs, buttons, and labels now display correctly',
      },
    ],
  },
  {
    v: 'v2026.05.22.343',
    date: '2026-05-22',
    title: 'CSP style-src fix across all HTML files for Quill stylesheet',
    items: [
      {
        type: 'fix',
        text: 'Added cdn.jsdelivr.net to CSP style-src, script-src, font-src, and connect-src in index.html, service-department.html, and ems-leads.html so Quill and other jsdelivr resources load without CSP errors',
      },
    ],
  },
  {
    v: 'v2026.05.22.342',
    date: '2026-05-22',
    title: 'BAS fault detection — simultaneous heating/cooling checks',
    items: [
      {
        type: 'feature',
        text: 'BAS Equipment Snapshot now detects simultaneous heating and cooling (SHC) faults across all zones, showing a color-coded fault table with Severe/Moderate tiers',
      },
      {
        type: 'feature',
        text: 'BAS Health Score badge added to the snapshot card title — 100 = no SHC faults, score drops proportionally with fault count',
      },
      {
        type: 'feature',
        text: 'New Fault Detection tab in the BAS snapshot panel with red count badge when faults are present',
      },
    ],
  },
  {
    v: 'v2026.05.22.341',
    date: '2026-05-22',
    title: 'Client portal and Quill CSP fix',
    items: [
      {
        type: 'fix',
        text: 'CSP fix: added cdn.jsdelivr.net to style-src in energy-department.html so Quill editor stylesheet loads without console errors',
      },
      {
        type: 'feature',
        text: 'Client portal Phase 1: one-click "Publish Portal" button on project detail exports sanitized savings data to a permanent URL clients can bookmark without login',
      },
    ],
  },
  {
    v: 'v2026.05.22.339',
    date: '2026-05-22',
    title: 'Quarterly projected savings breakdown and Node.js weather data script',
    items: [
      {
        type: 'feature',
        text: 'Quarterly savings breakdown: Energy Savings tab now shows Q1–Q4 sub-rows under the annual Projected Savings total, calculated from the existing monthly data',
      },
      {
        type: 'feature',
        text: 'Node.js weather fetch script: replaces Excel VBA macro; fetches HDD/CDD/avgTemp from weatherdatadepot.com and saves as JSON files in the repo; CompanyHub auto-loads the weather data',
      },
    ],
  },
  {
    v: 'v2026.05.22.337',
    date: '2026-05-22',
    title: 'Data quality scores, address aliases, board summary report, rich text editors',
    items: [
      {
        type: 'feature',
        text: 'Data quality score per meter: A–F letter grade and 5-component score (months, R², gaps, field completeness, flags) shown as badge on meter pills and summary card in Meter Data pane',
      },
      {
        type: 'fix',
        text: 'Address alias management: bldg.address bug fixed to bldg.addr in findMeterMatch; Levenshtein fuzzy matching; alias UI in Building Edit modal; saveAddressAlias wired to PDF extraction flow',
      },
      {
        type: 'feature',
        text: 'Executive summary report: single-page board-ready report with savings vs target, contract progress, CO2 equivalents, and monthly bar chart; accessible from Board Summary button in project header',
      },
      {
        type: 'feature',
        text: 'Browser editor Phase 1: Quill rich text wired for ed-notes, mp-notes, and eq-notes fields; new lib/rich-text.js helper',
      },
    ],
  },
  {
    v: 'v2026.05.22.333',
    date: '2026-05-22',
    title: 'Feedback inbox download, sidebar cleanup, value correction mode, bill validation flags',
    items: [
      { type: 'feature', text: 'Feedback inbox: download button exports all captured feedback as a CSV file' },
      { type: 'feature', text: 'Sidebar button removal: cleaned up stale navigation buttons from the sidebar' },
      {
        type: 'feature',
        text: 'Value Correction Mode (VCM): select a bill field and override its value with an audited correction, stored in localStorage',
      },
      {
        type: 'feature',
        text: 'Bill validation flags: automatic per-bill health checks (year-over-year spikes, missing fields, cost outliers) displayed as colored dots in the bills pane with dismissible notes',
      },
      {
        type: 'fix',
        text: 'VCM keydown listener leak: Escape, Cancel, and Save all now clean up the listener; no more listener accumulation across multiple VCM sessions',
      },
      {
        type: 'fix',
        text: 'bill-validation.js script load order corrected: now loads after bill-analysis.js so _analyzeMeterBills is always defined at call time',
      },
      {
        type: 'fix',
        text: 'feedback-widget.js disable() now removes dlBtn from DOM, preventing stale-node reference after a disable/enable cycle',
      },
    ],
  },
  {
    v: 'v2026.05.22.328',
    date: '2026-05-22',
    title: 'Fix all remaining duplicate lines in report-engine.js (P0 complete)',
    items: [
      {
        type: 'fix',
        text: 'Removed 5 additional duplicate lines in report-engine.js: chart builder calls (buildElecBarChart, buildGasBarChart, buildPropBarChart), string concat _barChart calls, and a ternary string duplicate — all left behind by the encoding fix. File is now syntax-error free.',
      },
    ],
  },
  {
    v: 'v2026.05.22.327',
    date: '2026-05-22',
    title: 'Fix duplicate const declarations in report-engine.js causing SyntaxError on live site',
    items: [
      {
        type: 'fix',
        text: 'Removed 3 duplicate const declarations (cardStyle, valColor, blEUI, statusColor) left behind by the encoding fix, which caused a fatal SyntaxError preventing the energy department page from loading',
      },
    ],
  },
  {
    v: 'v2026.05.21.326',
    date: '2026-05-21',
    title: 'Report encoding fix, chart axis alignment, and release notes auto-show',
    items: [
      {
        type: 'fix',
        text: 'Fixed 233 corrupted Unicode characters (em-dashes, multiplication signs, degree signs) in report-engine.js',
      },
      {
        type: 'fix',
        text: 'Report chart Y-axis labels now correctly left-aligned from the SVG edge instead of indented',
      },
      { type: 'feature', text: 'Release Notes modal now auto-shows on first visit after a version update' },
    ],
  },
  {
    v: 'v2026.05.21.304',
    date: '2026-05-21',
    title: 'Fix chart Y-axis label alignment in Contract Projection and Financial reports',
    items: [
      {
        type: 'fix',
        text: 'Report chart Y-axis labels now left-aligned (text-anchor="start", x=4) instead of right-indented in rptPageFinancial and rptPageContractProjection',
      },
    ],
  },
  {
    v: 'v2026.05.21.303',
    date: '2026-05-21',
    title: 'Release Notes, Savings Banner, Data Migrations',
    items: [
      { type: 'feature', text: "Release Notes — What's New modal accessible from the sidebar on all pages" },
      {
        type: 'fix',
        text: 'Project banner Savings field now shows computed value from Energy Savings measures instead of always showing "—"',
      },
      {
        type: 'fix',
        text: 'Energy Savings measures with legacy rate field names (rates.gas, rates.propane) automatically migrated to current schema (rates.thermRate, rates.gallonRate)',
      },
      {
        type: 'fix',
        text: 'Broadmoor Elementary Energy Savings measure restored from May 2026 backup for Louisburg USD #416',
      },
      { type: 'fix', text: 'csv-import.js Unicode characters restored after encoding corruption in previous commit' },
    ],
  },
  {
    v: 'v2026.05.21.302',
    date: '2026-05-21',
    title: 'Equipment Matrix WebCTRL Format Support',
    items: [
      {
        type: 'feature',
        text: 'Equipment Matrix now imports WebCTRL CSV point-list exports (Location / Control Program format)',
      },
      {
        type: 'feature',
        text: 'No-project preview mode — import a CSV without selecting a project to preview results before saving',
      },
      { type: 'fix', text: 'Zero-row import now shows a clear warning toast instead of silently saving empty data' },
      {
        type: 'change',
        text: 'Equipment group key now includes location segment to prevent same-named equipment in different locations from merging',
      },
    ],
  },
  {
    v: 'v2026.05.21.300',
    date: '2026-05-21',
    title: 'Equipment Matrix Expansion + Scorecard Fix',
    items: [
      {
        type: 'feature',
        text: 'JOCO equipment matrix expanded from 19 summary rows to 1,030 individual equipment rows using real program names from audit files',
      },
      {
        type: 'fix',
        text: 'Scorecard Load Factor calculation fixed — was reading wrong field name (kw instead of demandKW)',
      },
      { type: 'fix', text: 'Project tab pane now restores to the previously active tab when reopening a project' },
      {
        type: 'feature',
        text: 'Equipment Matrix phases 4-5: full 45-column table with filtering, sorting, cell editing, CSV export, and add-row',
      },
    ],
  },
  {
    v: 'v2026.05.20.299',
    date: '2026-05-20',
    title: 'Energy Savings Matrix Improvements',
    items: [
      {
        type: 'feature',
        text: 'Per-measure rate editing with expandable detail row — edit kWh/kW/gas rates per measure, reset to building defaults',
      },
      { type: 'feature', text: 'Project Dashboard tab added as default landing tab with savings summary and calendar' },
      { type: 'feature', text: 'District Calendar replaced with upload/parse/edit flow — paste text or upload PDF' },
      { type: 'fix', text: 'Bill line items validation tolerance held at $0.10 — fixes false sum-mismatch warnings' },
      { type: 'feature', text: 'Duplicate bill detection modal now has per-bill overwrite + merge action buttons' },
    ],
  },
  {
    v: 'v2026.05.05.40',
    date: '2026-05-05',
    title: 'Solar Calc PDR Compliance + Electric Bill Line Items',
    items: [
      { type: 'feature', text: 'Solar Calc rewritten to match Excel PDR cell-for-cell across 8 sections (A-H)' },
      { type: 'feature', text: 'Net Metering and Behind the Meter profiles shown separately (Sections F and G)' },
      { type: 'feature', text: 'Solar Calc now uses live auto-calc (Excel-style) — no Calculate button needed' },
      {
        type: 'feature',
        text: 'Electric bill modal expanded with 15 new line-item fields (on-peak/off-peak, riders, franchise fee, solar credit)',
      },
      { type: 'feature', text: 'HVAC Load Estimation rebuilt per-building with Reverse Utility Analysis method' },
      {
        type: 'feature',
        text: 'Energy Savings unified — project tab and sidebar page share the same rendering function',
      },
    ],
  },
  {
    v: 'v2026.04.14',
    date: '2026-04-14',
    title: 'PDF Extraction Engine Overhaul',
    items: [
      { type: 'feature', text: 'Multi-bill PDF support — import a single PDF with 12+ monthly bills at once' },
      { type: 'fix', text: 'Evergy charge extraction regex fixed for multiline end-of-line patterns' },
      {
        type: 'fix',
        text: 'PDF page range anchored to billing period cover page — no more 5-page ranges for 3-page bills',
      },
      { type: 'fix', text: 'Sub-dollar sum mismatch auto-correction added to reduce false validation warnings' },
      { type: 'feature', text: 'Audit log added for bill changes — append-only, max 500 entries' },
    ],
  },
  {
    v: 'v2026.03.27',
    date: '2026-03-27',
    title: 'Solar Calc, Calc Templates, Energy Graphics',
    items: [
      { type: 'feature', text: 'Solar Calculator added — array sizing, tiered Evergy rate math, payback years' },
      { type: 'feature', text: 'Calc Templates launcher added to Energy Savings view' },
      {
        type: 'feature',
        text: 'Energy Graphics tab added to project detail — monthly kWh/gas charts and EUI comparison',
      },
      { type: 'feature', text: 'Number input spinners removed across all 90+ inputs — clean keyboard entry' },
      { type: 'feature', text: 'HVAC Load Estimation tab added to project detail' },
    ],
  },
  {
    v: 'v2026.03.16',
    date: '2026-03-16',
    title: 'Hybrid PDF Extraction Engine',
    items: [
      {
        type: 'feature',
        text: 'Rule-based PDF extraction added for Evergy and Spire/Laclede Gas — eliminates AI API cost for known formats',
      },
      { type: 'feature', text: 'Tesseract.js OCR fallback for scanned/image PDFs' },
      { type: 'feature', text: 'Confidence scoring — counts non-null extracted fields to measure extraction quality' },
      { type: 'change', text: 'AI removed from utility bill extraction — 100% local and offline-capable' },
    ],
  },
];

/* ── buildVersionBlock: builds one version entry as a DOM node (no innerHTML with data) ── */
function buildVersionBlock(rn, isCurrent) {
  var typeMap = {
    feature: { symbol: '+', label: 'New Feature', cls: 'rn-feat' },
    fix: { symbol: '✓', label: 'Bug Fix', cls: 'rn-fix' },
    change: { symbol: '•', label: 'Change', cls: 'rn-chg' },
    // legacy aliases from older entries
    new: { symbol: '+', label: 'New Feature', cls: 'rn-feat' },
  };

  var block = document.createElement('div');
  block.className = 'rn-version-block ' + (isCurrent ? 'rn-version-current' : 'rn-version-past');

  var header = document.createElement('div');
  header.className = 'rn-version-header';

  var vNum = document.createElement('span');
  vNum.className = 'rn-version-num';
  vNum.textContent = rn.v || rn.version || '';

  var vDate = document.createElement('span');
  vDate.className = 'rn-version-date';
  vDate.textContent = rn.date || '';

  header.appendChild(vNum);
  header.appendChild(vDate);
  block.appendChild(header);

  var ul = document.createElement('ul');
  ul.className = 'rn-items';

  var itemList = rn.items || rn.features || [];
  itemList.forEach(function (item) {
    var t = typeMap[item.type] || typeMap.change;

    var li = document.createElement('li');
    li.className = 'rn-item ' + t.cls;

    var sym = document.createElement('span');
    sym.className = 'rn-item-symbol';
    sym.title = t.label;
    sym.textContent = t.symbol;

    var txt = document.createElement('span');
    txt.className = 'rn-item-text';
    txt.textContent = item.text || '';

    li.appendChild(sym);
    li.appendChild(txt);
    ul.appendChild(li);
  });

  block.appendChild(ul);
  return block;
}

function buildReleaseNotesModal() {
  if (document.getElementById('rnOverlay')) return; // already built

  // Step 1: Static structural skeleton only — no data values in this HTML string.
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div class="rn-overlay" id="rnOverlay">' +
      '<div class="rn-modal">' +
      '<div class="rn-header">' +
      '<div class="rn-title-row">' +
      '<span class="rn-title"></span>' +
      '<button class="rn-close" id="rnCloseBtn">&#10005;</button>' +
      '</div>' +
      '<div class="rn-legend">' +
      '<span class="rn-legend-item rn-feat"></span>' +
      '<span class="rn-legend-item rn-fix"></span>' +
      '<span class="rn-legend-item rn-chg"></span>' +
      '</div>' +
      '</div>' +
      '<div class="rn-body">' +
      '<div class="rn-current" id="rnCurrent"></div>' +
      '<div class="rn-history" id="rnHistory">' +
      '<div class="rn-history-label"></div>' +
      '</div>' +
      '</div>' +
      '<div class="rn-footer">' +
      '<button class="rn-dismiss-btn" id="rnDismissBtn"></button>' +
      '</div>' +
      '</div>' +
      '</div>',
  );

  // Step 2: Populate static text via textContent (never parsed as HTML).
  var overlay = document.getElementById('rnOverlay');
  overlay.querySelector('.rn-title').textContent = "📄 What's New";
  overlay.querySelector('.rn-legend .rn-feat').textContent = '+ New Feature';
  overlay.querySelector('.rn-legend .rn-fix').textContent = '✓ Bug Fix';
  overlay.querySelector('.rn-legend .rn-chg').textContent = '• Change';
  overlay.querySelector('.rn-history-label').textContent = 'Previous Versions';
  overlay.querySelector('#rnDismissBtn').textContent = 'Got it';

  // Step 3: Wire event handlers — no inline onclick attributes.
  overlay.addEventListener('click', function (e) {
    if (e.target === overlay) closeReleaseNotes(true);
  });
  document.getElementById('rnCloseBtn').addEventListener('click', function () {
    closeReleaseNotes(true);
  });
  document.getElementById('rnDismissBtn').addEventListener('click', function () {
    closeReleaseNotes(true);
  });

  // Step 4: Populate version data using DOM construction — no innerHTML with data.
  var currentEl = document.getElementById('rnCurrent');
  var historyEl = document.getElementById('rnHistory');
  var labelEl = historyEl.querySelector('.rn-history-label');

  if (RELEASE_NOTES[0]) {
    currentEl.appendChild(buildVersionBlock(RELEASE_NOTES[0], true));
  }
  for (var i = 1; i < RELEASE_NOTES.length; i++) {
    // Append in order — RELEASE_NOTES is already sorted descending (newest first)
    historyEl.appendChild(buildVersionBlock(RELEASE_NOTES[i], false));
  }
}

function openReleaseNotes() {
  if (!document.getElementById('rnOverlay')) buildReleaseNotesModal();
  var overlay = document.getElementById('rnOverlay');
  if (overlay) overlay.classList.add('open');
}

/* markSeen: always pass true — any close path saves ch_seen_version to prevent reopen loop.
   The parameter is kept for backward compat but should always be true. */
function closeReleaseNotes(markSeen) {
  if (markSeen && RELEASE_NOTES[0]) {
    localStorage.setItem('ch_seen_version', RELEASE_NOTES[0].v || RELEASE_NOTES[0].version || '');
  }
  var overlay = document.getElementById('rnOverlay');
  if (overlay) overlay.classList.remove('open');
}

/* openReleaseNotesIfNeeded: respects rnShowMode preference.
   Called on DOMContentLoaded (and delegated from site-ui.js initSiteUI). */
function openReleaseNotesIfNeeded() {
  // This load follows an automatic update (app/report-engine.js sets ch_update_reload): announce the new version
  // with a toast, never with the blocking dialog. The sidebar What's New button still opens the notes.
  var afterUpdate = null;
  try {
    afterUpdate = sessionStorage.getItem('ch_update_reload');
    if (afterUpdate) sessionStorage.removeItem('ch_update_reload');
  } catch (e) {}
  if (afterUpdate) {
    var newest = RELEASE_NOTES[0] && (RELEASE_NOTES[0].v || RELEASE_NOTES[0].version);
    if (newest) localStorage.setItem('ch_seen_version', newest);
    if (typeof showToast === 'function')
      showToast('Updated to ' + (newest || 'the new version') + ". Select What's New in the sidebar to see the changes.", null, 8000);
    return;
  }
  var settings = {};
  try {
    settings = JSON.parse(localStorage.getItem('ch_settings') || '{}');
  } catch (e) {}
  var mode = settings.rnShowMode || 'on-update';
  if (mode === 'never') return;
  if (mode === 'always') {
    if (!document.getElementById('rnOverlay')) buildReleaseNotesModal();
    openReleaseNotes();
    return;
  }
  // mode === 'on-update' (default)
  var seen = localStorage.getItem('ch_seen_version');
  var latest = RELEASE_NOTES[0] && (RELEASE_NOTES[0].v || RELEASE_NOTES[0].version);
  if (seen !== latest) {
    if (!document.getElementById('rnOverlay')) buildReleaseNotesModal();
    openReleaseNotes();
  }
}

/* Expose for backward compat and cross-file delegation */
window.__siteUI = {
  openSettings: siteOpenSettings,
  closeSettings: siteCloseSettings,
  backupData: siteBackup,
  restoreData: siteRestore,
  exportPdfs: sitePdfExport,
  importPdfs: sitePdfImportPick,
  applyAccentColor: siteApplyAccent,
  openReleaseNotes: openReleaseNotes,
  closeReleaseNotes: closeReleaseNotes,
  openReleaseNotesIfNeeded: openReleaseNotesIfNeeded,
  RELEASE_NOTES: RELEASE_NOTES,
};

/* ── ESC KEY — closes any open modal-bg ── */
function _downloadJSON(data, filename) {
  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
function exportCurrentBillJSON() {
  if (!window._pdfMultiBills || !window._pdfMultiBills.length) {
    showToast('No extraction data to export', 'error');
    return;
  }
  const idx = window._pdfMultiIdx || 0;
  const bill = window._pdfMultiBills[idx];
  if (!bill) {
    showToast('No bill selected', 'error');
    return;
  }
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  _downloadJSON(bill, 'bill-extraction-' + ts + '.json');
  showToast('Exported current bill to Downloads');
}
function exportMeterBillsJSON() {
  if (!udActiveMid) {
    showToast('No meter selected', 'error');
    return;
  }
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) {
    showToast('Building not found', 'error');
    return;
  }
  const m = b.meters?.find((mm) => mm.id === udActiveMid);
  if (!m || !m.bills || !m.bills.length) {
    showToast('No bills to export', 'error');
    return;
  }
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const name = (m.provider || m.commodity || 'meter').replace(/[^a-zA-Z0-9]/g, '_');
  _downloadJSON(m.bills, name + '-bills-' + ts + '.json');
  showToast('Exported ' + m.bills.length + ' bills to Downloads');
}
document.addEventListener('keydown', function (e) {
  if (e.ctrlKey && e.shiftKey && e.key === 'D') {
    e.preventDefault();
    exportCurrentBillJSON();
    return;
  }
  if (e.ctrlKey && e.shiftKey && e.key === 'E') {
    e.preventDefault();
    exportMeterBillsJSON();
    return;
  }
});
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;
  // Release Notes popup — close and mark seen so it doesn't reopen
  var rnOverlay = document.getElementById('rnOverlay');
  if (rnOverlay && rnOverlay.classList.contains('open')) {
    closeReleaseNotes(true);
    return;
  }
  // Confirm modal takes priority — resolve false and return
  var confirmModal = document.getElementById('confirmModal');
  if (confirmModal && confirmModal.classList.contains('open')) {
    window._confirmResolve && window._confirmResolve(false);
    return;
  }
  // Report overlay is fullscreen — close it first before anything else
  var overlay = document.getElementById('reportOverlay');
  if (overlay && overlay.style.display !== 'none') {
    closeReportOverlay();
    return;
  }
  // Report history modal (flex = visible)
  var histModal = document.getElementById('reportHistoryModal');
  if (histModal && histModal.style.display === 'flex') {
    histModal.style.display = 'none';
    return;
  }
  var closers = {
    projModal: typeof closeProjModal === 'function' ? closeProjModal : null,
    bldgModal: typeof closeBldgModal === 'function' ? closeBldgModal : null,
    meterModal: typeof closeMeterModal === 'function' ? closeMeterModal : null,
    billModal: typeof closeBillModal === 'function' ? closeBillModal : null,
    taskModal: typeof closeTaskModal === 'function' ? closeTaskModal : null,
  };
  Object.keys(closers).forEach(function (id) {
    var el = document.getElementById(id);
    if (el && el.classList.contains('open') && closers[id]) closers[id]();
  });
});

/* ── TOAST FALLBACK (guarded) ──────────────────────────────────────────────
 * showToast / hideToast are defined in site-ui.js:987 for pages that load
 * site-ui.js (index.html).
 * energy-department.html does NOT load site-ui.js, so they are undefined
 * there — causing ReferenceError on every toast call in equipment-matrix.js.
 * site-functions.js IS loaded on the energy page, so we define them here
 * only when the site-ui.js versions are absent. The `if` guards prevent
 * double-definition on pages that load both files.
 * Signature and behavior are identical to site-ui.js:987–1002.
 * ─────────────────────────────────────────────────────────────────────── */
if (typeof window.showToast !== 'function') {
  window.showToast = function showToast(msg, type, ms) {
    var el = document.getElementById('toast');
    if (!el) return;
    // Set only the text node: replacing the whole toast would remove the X button.
    var msgEl = document.getElementById('toastMsg');
    if (msgEl) msgEl.textContent = msg;
    el.className = 'toast toast-show' + (type ? ' toast-' + type : '');
    clearTimeout(window._toastTimer);
    // ms === 0 keeps the toast until the X is used. A stored duration of 0 or less never makes a toast stick.
    var sticky = ms === 0;
    var stored = parseInt(localStorage.getItem('ch_toast_duration') || '3500', 10);
    var duration = ms > 0 ? ms : stored > 0 ? stored : 3500;
    if (!sticky) {
      window._toastTimer = setTimeout(window.hideToast, duration);
    }
  };
}
if (typeof window.hideToast !== 'function') {
  window.hideToast = function hideToast() {
    var el = document.getElementById('toast');
    if (el) el.className = 'toast';
  };
}

/* ══ SHARED TABLE ZOOM ══
 * setTableZoom(containerId, delta, storageKey, labelId)
 *   containerId — ID of the element wrapping the <table>
 *   delta       — number to add to zoom (e.g. +10, -10, or 0 to reset to 100)
 *   storageKey  — localStorage key used to persist the zoom level
 *   labelId     — ID of the <span> that shows "100%"
 *
 * Zoom is clamped 50–150%. Scales td/th font-size and padding proportionally.
 * Base sizes: td 12px / 4px 8px padding; th 11px / 5px 8px padding.
 * A <style> tag with id = containerId + '-zoom-style' is created/reused.
 *
 * tableZoomControlHTML(containerId, storageKey, labelId)
 *   Returns the button/label HTML for +/− zoom controls. Matches EM zoom style.
 */
function setTableZoom(containerId, delta, storageKey, labelId) {
  var stored = parseInt(localStorage.getItem(storageKey) || '100', 10);
  var level = isNaN(stored) || stored < 50 || stored > 150 ? 100 : stored;
  if (delta === 'reset') {
    level = 100; // 1:1 reset button
  } else if (delta === null || delta === undefined) {
    // re-apply stored level without changing it (used on tab open to restore persisted zoom)
  } else {
    level = Math.min(150, Math.max(50, level + delta));
  }
  // Save only on a user zoom click; a re-apply (delta null) must not write.
  if (delta !== null && delta !== undefined) {
    try {
      localStorage.setItem(storageKey, String(level));
    } catch (e) {}
  }

  var wrap = document.getElementById(containerId);
  if (wrap) {
    var ratio = level / 100;
    var tdFs = Math.round(12 * ratio);
    var thFs = Math.round(11 * ratio);
    var tdPV = Math.round(4 * ratio);
    var tdPH = Math.round(8 * ratio);
    var thPV = Math.round(5 * ratio);
    var thPH = Math.round(8 * ratio);
    var styleId = containerId + '-zoom-style';
    var styleEl = document.getElementById(styleId);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent =
      '#' +
      containerId +
      ' td { font-size:' +
      tdFs +
      'px; padding:' +
      tdPV +
      'px ' +
      tdPH +
      'px; } ' +
      '#' +
      containerId +
      ' th { font-size:' +
      thFs +
      'px; padding:' +
      thPV +
      'px ' +
      thPH +
      'px; }';
  }

  var lbl = labelId ? document.getElementById(labelId) : null;
  if (lbl) lbl.textContent = level + '%';
}

function tableZoomControlHTML(containerId, storageKey, labelId) {
  var stored = parseInt(localStorage.getItem(storageKey) || '100', 10);
  var level = isNaN(stored) || stored < 50 || stored > 150 ? 100 : stored;
  return (
    '<div style="display:inline-flex;align-items:center;gap:2px">' +
    '<button onclick="setTableZoom(\'' +
    containerId +
    "',-10,'" +
    storageKey +
    "','" +
    labelId +
    '\')" ' +
    'style="height:24px;width:22px;font-size:13px;line-height:1;background:var(--s2);border:1px solid var(--border);color:var(--text2);border-radius:4px;cursor:pointer;padding:0" ' +
    'title="Zoom out">−</button>' +
    '<span id="' +
    labelId +
    '" style="font-size:11px;color:var(--text2);min-width:34px;text-align:center;user-select:none">' +
    level +
    '%</span>' +
    '<button onclick="setTableZoom(\'' +
    containerId +
    "',10,'" +
    storageKey +
    "','" +
    labelId +
    '\')" ' +
    'style="height:24px;width:22px;font-size:13px;line-height:1;background:var(--s2);border:1px solid var(--border);color:var(--text2);border-radius:4px;cursor:pointer;padding:0" ' +
    'title="Zoom in">+</button>' +
    '<button onclick="setTableZoom(\'' +
    containerId +
    "','reset','" +
    storageKey +
    "','" +
    labelId +
    '\')" ' +
    'style="height:24px;width:28px;font-size:10px;line-height:1;background:var(--s2);border:1px solid var(--border);color:var(--text3);border-radius:4px;cursor:pointer;padding:0;margin-left:1px" ' +
    'title="Reset zoom">1:1</button>' +
    '</div>'
  );
}
