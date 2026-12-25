// app/bas-tree.js
//
// The ONE navigation tree that looks and works like the WebCTRL geographic tree: site > building > area (one or more
// levels) > unit. Names are the WebCTRL names unchanged. A click on the arrow opens or closes a branch, a click on the name
// selects it and opens a closed branch. One component for every page that needs to pick a room or a unit (VAV Check, Trend Graphs, Equipment Matrix).
// It is a different thing from app/scope-tree.js: that one is the checkbox tree for report pickers (choose many, no status).
//
//   BasTree.build(units, { order, firstLevel }) -> nested nodes (pure). firstLevel 'building': the first name is a building (no site level); the Equipment Matrix tree.
//   BasTree.html(nodes, state)           -> the tree as an HTML string (pure)
//   BasTree.mount(host, { units, state, onSelect, storageKey, showStatus, order, firstLevel, startClosed }) -> { update(units, selectedId), reveal(id), select(id), destroy() }
//   BasTree.shown(key, minWidth) / BasTree.toggleShown(key, minWidth): the Hide tree / Show tree choice of a page, kept in localStorage[key] (shown from minWidth px, MIN_WIDTH when not given).
//
// units: [{ key, location, parts, program, status }] in the caller's order. location = the WebCTRL path "/Site/Building/Area/...";
// the path is cut by BasDiff.pathParts (the one reader of a WebCTRL path). A caller that has the levels already (a name with a slash
// in it must not make two levels) gives parts, a list of names, and no location. program = the unit name as WebCTRL shows it.
// status: 'attention' | 'partial' | 'pass' or empty (no status).
// note, hint (both optional): note = a short text at the right of a unit row (for example the date of its last sample); hint = a line added to the row title (hover).
// node: { id, label, kind: 'site'|'building'|'area'|'unit', path, unitKey, counts: { attention, partial, pass, none }, children }
// state: { open: { <node id>: true }, selected: <node id>, showStatus: true }
// Order of the children: 'given' = the order the units come in (the order of the WebCTRL point list report, which is also the
// order the WebCTRL tree shows); 'natural' = sorted by name with numbers in number order. In both, areas come before the units
// of the same parent (as in the WebCTRL tree).
// Works as a browser script and as a CommonJS module.
(function (root) {
  'use strict';

  var isNode = typeof module !== 'undefined' && module.exports;
  var Diff = isNode ? require('./bas-diff.js') : root.BasDiff;
  var esc = isNode ? require('../lib/formatting.js')._escHtml : root._escHtml; // the one HTML escape of the site
  var NO_LOCATION = 'No WebCTRL location';
  var STATUS_TEXT = { attention: 'Needs attention', partial: 'Not fully tested', pass: 'Passed' };
  var STYLE_ID = 'bas-tree-style';

  // One shared compare: a compare by localeCompare with options builds its rules again for each pair (3,000 names: 128 ms against 4 ms).
  var NAME_ORDER = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

  function emptyCounts() {
    return { attention: 0, partial: 0, pass: 0, none: 0 };
  }

  // --- build -----------------------------------------------------------------------------------
  function build(units, options) {
    var order = (options && options.order) || 'given';
    var buildingFirst = !!options && options.firstLevel === 'building';
    var roots = [];
    var byId = {};
    function folderIn(list, id, label, kind, path) {
      if (!byId[id]) {
        byId[id] = { id: id, label: label, kind: kind, path: path, unitKey: '', counts: emptyCounts(), children: [] };
        list.push(byId[id]);
      }
      return byId[id];
    }
    (units || []).forEach(function (unit) {
      var parts = unit.parts || Diff.pathParts(unit.location);
      var list = roots;
      var names = [];
      var folderNames = parts.length ? parts : [NO_LOCATION];
      var folders = [];
      folderNames.forEach(function (name, depth) {
        names.push(name);
        var kind = !parts.length ? 'area' : buildingFirst ? (depth === 0 ? 'building' : 'area') : depth === 0 ? 'site' : depth === 1 ? 'building' : 'area';
        var folder = folderIn(list, 'p:' + names.join('/'), name, kind, names.join(' / '));
        folders.push(folder);
        list = folder.children;
      });
      var id = 'u:' + unit.key;
      var copy = 2;
      while (byId[id]) id = 'u:' + unit.key + ' #' + copy++; // two units with one key: both stay
      var status = STATUS_TEXT[unit.status] ? unit.status : 'none';
      var node = { id: id, label: unit.program, kind: 'unit', path: names.concat(unit.program).join(' / '), unitKey: unit.key, status: status, note: unit.note || '', hint: unit.hint || '', counts: emptyCounts(), children: [] };
      node.counts[status] = 1;
      byId[id] = node;
      list.push(node);
      folders.forEach(function (folder) {
        folder.counts[status]++;
      });
    });
    function arrange(list) {
      var folders = list.filter(function (node) {
        return node.kind !== 'unit';
      });
      var leaves = list.filter(function (node) {
        return node.kind === 'unit';
      });
      if (order === 'natural') {
        var byName = function (a, b) {
          return NAME_ORDER.compare(a.label, b.label);
        };
        folders.sort(byName);
        leaves.sort(byName);
      }
      folders.forEach(function (node) {
        node.children = arrange(node.children);
      });
      return folders.concat(leaves);
    }
    return arrange(roots);
  }

  // --- html ------------------------------------------------------------------------------------
  var ICON = {
    site: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2 8h12M8 2c2.2 2 2.2 10 0 12M8 2c-2.2 2-2.2 10 0 12" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>',
    building: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="3" y="2" width="10" height="12" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6 5h1.5M9 5h1.5M6 8h1.5M9 8h1.5M7 14v-3h2v3" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
    area: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="2" y="2" width="5" height="5" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="9" y="2" width="5" height="5" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="2" y="9" width="5" height="5" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="9" y="9" width="5" height="5" fill="currentColor" opacity="0.45" stroke="currentColor" stroke-width="1.4"/></svg>',
    unit: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="2" y="4" width="12" height="8" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5 7h6M5 9.5h3" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  };
  var ARROW = '<svg viewBox="0 0 8 8" width="8" height="8" aria-hidden="true"><path d="M2 1l4 3-4 3z" fill="currentColor"/></svg>';
  // A mark has a shape and a title, never colour alone.
  var MARK = {
    attention: '<svg viewBox="0 0 12 12" width="12" height="12"><path d="M6 1l5 10H1z" fill="var(--danger)"/><path d="M6 4.5v3M6 9v.1" stroke="var(--s1)" stroke-width="1.3"/></svg>',
    partial: '<svg viewBox="0 0 12 12" width="12" height="12"><circle cx="6" cy="6" r="4.5" fill="none" stroke="var(--text2)" stroke-width="1.5"/><path d="M6 1.5a4.5 4.5 0 0 1 0 9z" fill="var(--text2)"/></svg>',
    pass: '<svg viewBox="0 0 12 12" width="12" height="12"><circle cx="6" cy="6" r="5" fill="var(--green)"/><path d="M3.3 6.2l1.9 1.9 3.5-3.8" fill="none" stroke="var(--s1)" stroke-width="1.5"/></svg>',
  };

  function html(nodes, state) {
    var open = (state && state.open) || {};
    var selected = state && state.selected;
    var showStatus = !state || state.showStatus !== false;
    var out = '';
    var firstRow = true;
    function row(node, level, size, position) {
      var branch = node.kind !== 'unit';
      var isOpen = branch && !!open[node.id];
      var attrs =
        ' role="treeitem" class="bt-row bt-' + node.kind + (node.id === selected ? ' bt-selected' : '') + '"' +
        ' data-id="' + esc(node.id) + '" aria-level="' + level + '" aria-setsize="' + size + '" aria-posinset="' + position + '"' +
        ' aria-selected="' + (node.id === selected ? 'true' : 'false') + '"' +
        (branch ? ' aria-expanded="' + isOpen + '"' : '') +
        ' tabindex="' + (firstRow ? '0' : '-1') + '" title="' + esc(node.hint ? node.path + '\n' + node.hint : node.path) + '"' +
        ' style="padding-left:' + (4 + (level - 1) * 16) + 'px"';
      firstRow = false;
      var tail = !branch && node.note ? '<span class="bt-note">' + esc(node.note) + '</span>' : '';
      if (branch && node.counts.attention > 0 && showStatus) {
        tail += '<span class="bt-count" title="' + node.counts.attention + (node.counts.attention === 1 ? ' unit needs attention' : ' units need attention') + '">' + node.counts.attention + '</span>';
      } else if (!branch && showStatus && MARK[node.status]) {
        tail += '<span class="bt-mark bt-mark-' + node.status + '" title="' + STATUS_TEXT[node.status] + '">' + MARK[node.status] + '</span>';
      }
      out +=
        '<div' + attrs + '>' +
        (branch ? '<span class="bt-arrow' + (isOpen ? ' bt-arrow-open' : '') + '" data-act="toggle">' + ARROW + '</span>' : '<span class="bt-arrow bt-arrow-none"></span>') +
        '<span class="bt-icon">' + ICON[node.kind] + '</span>' +
        '<span class="bt-label">' + esc(node.label) + '</span>' + tail + '</div>';
      if (isOpen) walk(node.children, level + 1);
    }
    function walk(list, level) {
      list.forEach(function (node, index) {
        row(node, level, list.length, index + 1);
      });
    }
    walk(nodes || [], 1);
    return '<div role="tree" class="bt-tree" aria-label="Locations and units">' + out + '</div>';
  }

  // --- style (tokens only) ---------------------------------------------------------------------
  var STYLE =
    '.bt-wrap{display:flex;flex-direction:column;height:100%;min-height:0;font-size:13px;color:var(--text)}' +
    '.bt-search{flex:none;margin:0 0 6px;padding:5px 8px;font:inherit;font-size:13px;color:var(--text);background:var(--s2);border:1px solid var(--border);border-radius:4px}' +
    '.bt-search:focus{outline:2px solid var(--em2);outline-offset:-1px}' +
    '.bt-scroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;background:var(--s1);border:1px solid var(--border);border-radius:4px}' +
    '.bt-row{display:flex;align-items:center;gap:4px;height:24px;padding-right:6px;cursor:pointer;white-space:nowrap;user-select:none}' +
    '.bt-row:hover{background:var(--s3)}' +
    '.bt-row:focus{outline:2px solid var(--em2);outline-offset:-2px}' +
    '.bt-selected,.bt-selected:hover{background:var(--accent);color:var(--ink)}' +
    '.bt-arrow{flex:none;width:14px;height:14px;display:inline-flex;align-items:center;justify-content:center;color:var(--text2)}' +
    '.bt-arrow svg{transition:transform .1s}' +
    '.bt-arrow-open svg{transform:rotate(90deg)}' +
    '.bt-icon{flex:none;display:inline-flex;color:var(--em2)}' +
    '.bt-unit .bt-icon{color:var(--teal)}' +
    '.bt-selected .bt-icon{color:var(--ink)}' +
    '.bt-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}' +
    '.bt-note{flex:none;font-size:12px;color:var(--text)}' +
    '.bt-selected .bt-note{color:var(--ink)}' +
    '.bt-count{flex:none;min-width:18px;padding:0 5px;text-align:center;font-size:12px;line-height:16px;border-radius:8px;background:var(--danger-dim);border:1px solid var(--danger);color:var(--text)}' +
    '.bt-mark{flex:none;display:inline-flex;padding:1px;border-radius:3px}' +
    '.bt-mark-partial{opacity:.55}' +
    '.bt-selected .bt-mark,.bt-selected .bt-count{background:var(--s1);opacity:1}' +
    '.bt-empty{padding:8px;color:var(--text2)}';

  // --- mount -----------------------------------------------------------------------------------
  function mount(host, options) {
    var opts = options || {};
    var units = opts.units || [];
    var state = { open: {}, selected: (opts.state && opts.state.selected) || '', showStatus: !opts.state || opts.state.showStatus !== false };
    var query = '';
    var nodes = [];
    var byId = {};
    var storageKey = opts.storageKey || '';
    var restored = false;
    var scrollPlace = 0; // kept from the scroll event: a read of scrollTop in draw() makes the browser lay out the whole page first (a 3,000-row table: 0.3 s)

    if (opts.state && opts.state.open) state.open = Object.assign({}, opts.state.open);
    else if (storageKey) {
      try {
        var saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
        if (Array.isArray(saved)) {
          saved.forEach(function (id) {
            state.open[id] = true;
          });
          restored = true;
        }
      } catch (e) {
        restored = false;
      }
    }
    if (!document.getElementById(STYLE_ID)) {
      var styleEl = document.createElement('style');
      styleEl.id = STYLE_ID;
      styleEl.textContent = STYLE;
      document.head.appendChild(styleEl);
    }
    host.innerHTML = '<div class="bt-wrap"><input class="bt-search" type="search" placeholder="Find a room or unit" aria-label="Find a room or unit"><div class="bt-scroll"></div></div>';
    var searchEl = host.querySelector('.bt-search');
    var scrollEl = host.querySelector('.bt-scroll');

    function index(list) {
      list.forEach(function (node) {
        byId[node.id] = node;
        index(node.children);
      });
    }
    function matches(unit) {
      var where = unit.parts ? unit.parts.join(' / ') : String(unit.location || '');
      return (String(unit.program) + ' ' + where).toLowerCase().indexOf(query) >= 0;
    }
    function save() {
      if (!storageKey) return;
      try {
        localStorage.setItem(storageKey, JSON.stringify(Object.keys(state.open).filter(function (id) { return state.open[id]; })));
      } catch (e) {
        /* This browser cannot keep the open nodes: the tree still works. */
      }
    }
    // Before any saved choice: the site and the buildings are open, so the areas show, closed.
    function openTop(list) {
      list.forEach(function (node) {
        if (node.kind === 'site' || node.kind === 'building') {
          state.open[node.id] = true;
          openTop(node.children);
        }
      });
    }
    function openAll(list, target) {
      list.forEach(function (node) {
        if (node.kind !== 'unit') target[node.id] = true;
        openAll(node.children, target);
      });
    }
    function draw() {
      var shown = query ? units.filter(matches) : units;
      nodes = build(shown, { order: opts.order, firstLevel: opts.firstLevel });
      byId = {};
      index(nodes);
      if (!restored && !opts.state) {
        restored = true;
        if (!opts.startClosed) openTop(nodes); // startClosed: only the top rows show (a long list of units stays out of the page)
      }
      var focusedId = scrollEl.contains(document.activeElement) && document.activeElement.getAttribute ? document.activeElement.getAttribute('data-id') : null;
      var top = scrollPlace;
      var drawState = { open: state.open, selected: state.selected, showStatus: state.showStatus };
      if (query) {
        drawState.open = {};
        openAll(nodes, drawState.open);
      }
      scrollEl.innerHTML = nodes.length ? html(nodes, drawState) : '<div class="bt-empty">' + (query ? 'No unit matches.' : 'No units.') + '</div>';
      if (top) scrollEl.scrollTop = top; // zero is the place of new content already
      if (focusedId) {
        var again = rowEl(focusedId);
        if (again) {
          setTabStop(again);
          again.focus({ preventScroll: true });
        }
      }
    }
    function rowEl(id) {
      var found = null;
      scrollEl.querySelectorAll('[role=treeitem]').forEach(function (el) {
        if (el.getAttribute('data-id') === id) found = el;
      });
      return found;
    }
    function rows() {
      return Array.prototype.slice.call(scrollEl.querySelectorAll('[role=treeitem]'));
    }
    function setTabStop(el) {
      rows().forEach(function (other) {
        other.setAttribute('tabindex', other === el ? '0' : '-1');
      });
    }
    function toggle(id, wanted) {
      var node = byId[id];
      if (!node || node.kind === 'unit' || query) return;
      state.open[id] = wanted == null ? !state.open[id] : wanted;
      save();
      draw();
    }
    function select(id) {
      state.selected = id;
      draw();
      var node = byId[id];
      if (node && typeof opts.onSelect === 'function') opts.onSelect({ id: id, kind: node.kind, label: node.label, path: node.path, unitKey: node.unitKey });
    }
    function parentRow(el) {
      var level = Number(el.getAttribute('aria-level'));
      for (var prev = el.previousElementSibling; prev; prev = prev.previousElementSibling) {
        if (Number(prev.getAttribute('aria-level')) < level) return prev;
      }
      return null;
    }
    function focusRow(el) {
      if (!el) return;
      setTabStop(el);
      el.focus();
    }

    function onClick(event) {
      var rowTarget = event.target.closest('[role=treeitem]');
      if (!rowTarget) return;
      var id = rowTarget.getAttribute('data-id');
      if (event.target.closest('[data-act=toggle]')) toggle(id);
      else {
        if (byId[id].kind !== 'unit' && !query && !state.open[id]) {
          state.open[id] = true; // a click on the name of a closed branch also opens it
          save();
        }
        select(id);
        focusRow(rowEl(id));
      }
    }
    function onKey(event) {
      var current = event.target.closest && event.target.closest('[role=treeitem]');
      if (!current) return;
      var list = rows();
      var at = list.indexOf(current);
      var id = current.getAttribute('data-id');
      var branch = current.hasAttribute('aria-expanded');
      var isOpen = current.getAttribute('aria-expanded') === 'true';
      var handled = true;
      if (event.key === 'ArrowDown') focusRow(list[Math.min(at + 1, list.length - 1)]);
      else if (event.key === 'ArrowUp') focusRow(list[Math.max(at - 1, 0)]);
      else if (event.key === 'Home') focusRow(list[0]);
      else if (event.key === 'End') focusRow(list[list.length - 1]);
      else if (event.key === 'ArrowRight') {
        if (branch && !isOpen) {
          toggle(id, true);
          focusRow(rowEl(id));
        } else if (branch && isOpen) focusRow(list[at + 1]);
      } else if (event.key === 'ArrowLeft') {
        if (branch && isOpen && !query) {
          toggle(id, false);
          focusRow(rowEl(id));
        } else focusRow(parentRow(current));
      } else if (event.key === 'Enter' || event.key === ' ') {
        select(id);
        focusRow(rowEl(id));
      } else handled = false;
      if (handled) event.preventDefault();
    }
    function onScroll() {
      scrollPlace = scrollEl.scrollTop;
    }
    function onSearch() {
      query = searchEl.value.trim().toLowerCase();
      draw();
    }

    scrollEl.addEventListener('click', onClick);
    scrollEl.addEventListener('keydown', onKey);
    searchEl.addEventListener('input', onSearch);
    scrollEl.addEventListener('scroll', onScroll);
    draw();

    return {
      // selectedId (optional): the row to show as selected. onSelect is not called.
      update: function (nextUnits, selectedId) {
        units = nextUnits || [];
        if (selectedId !== undefined) state.selected = selectedId;
        draw();
      },
      // Opens the branches above a row and scrolls the tree to it. The open branches are not saved: the user did not open them.
      reveal: function (id) {
        (function openAbove(list) {
          return list.some(function (node) {
            var holds = node.id === id || openAbove(node.children || []);
            if (holds && node.id !== id) state.open[node.id] = true;
            return holds;
          });
        })(nodes);
        draw();
        var row = rowEl(id);
        if (row) {
          scrollEl.scrollTop = Math.max(0, row.offsetTop - scrollEl.clientHeight / 2);
          onScroll(); // the scroll event comes later than a next draw can
        }
      },
      select: select,
      destroy: function () {
        scrollEl.removeEventListener('click', onClick);
        scrollEl.removeEventListener('keydown', onKey);
        searchEl.removeEventListener('input', onSearch);
        scrollEl.removeEventListener('scroll', onScroll);
        host.innerHTML = '';
      },
    };
  }

  // The Hide tree / Show tree choice. Until the user chooses, the tree is shown on a window minWidth px wide or wider (MIN_WIDTH when the page
  // gives none: a table of many columns needs that width; a graph fits beside the tree on a smaller window).
  var MIN_WIDTH = 1500;
  function shown(key, minWidth) {
    var saved = localStorage.getItem(key);
    return saved ? saved === 'shown' : window.innerWidth >= (minWidth || MIN_WIDTH);
  }
  function toggleShown(key, minWidth) {
    localStorage.setItem(key, shown(key, minWidth) ? 'hidden' : 'shown');
  }

  var api = { build: build, html: html, mount: mount, shown: shown, toggleShown: toggleShown, STYLE: STYLE, NO_LOCATION: NO_LOCATION };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BasTree = api;
})(typeof window !== 'undefined' ? window : this);
