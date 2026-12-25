// app/building-model.js - the energy models of the buildings of a project (backlog 9e86fb1a).
// Owner of the button "Building models" of the Equipment Matrix, its window, and the page that shows one model.
//
// A model is ONE HTML file that needs no other file and no network (made by the building model tools). The site keeps it in the shared file store, so
// every signed-in user on any computer can open it:
//   - the record en_building_models_<pid> = { "<model id>": { name, buildingId, building, fileName, key, sha256, size, addedAt, addedBy } }
//     (merged by model id, app/db.js _valueMapKeys; model id = the first 16 characters of the sha256 of the page, so the
//     same page twice is one model; the field sha256 is of the packed file, the check of a download).
//   - the file, packed with gzip, at the key models/<pid>/<sha256> (the store never changes a key; equal content = one file).
// The file is a page that a person chose, so it opens in a frame with no access to the site: sandbox="allow-scripts" without allow-same-origin.
//
// Uses: getUDBldgs (buildings of the project), _pdfUploadCommit and _pictureStoreOpenEntry (shared file store, cache of this browser), btShareStreamBytes
// (gzip), _ecAirDialogHtml and _ecAirShow (window), confirmAsync, showToast, currentUserName, BasDiff.dateText.
(function (root) {
  'use strict';
  var KEY_PREFIX = 'en_building_models_';
  var FILE_PREFIX = 'models/';
  var DIALOG_ID = 'building-models-dialog';
  var PAGE_ID = 'building-model-page';
  var MAX_FILE_BYTES = 60 * 1048576;
  var TEXT_SIGN_IN = 'Sign in first. The models are in the shared file store of the site.';
  var _open = { pid: null, busy: '', problem: '', address: null };

  function recordOf(pid) {
    var record = sget(KEY_PREFIX + pid, null);
    return record && typeof record === 'object' ? record : {};
  }
  /** The models of a project as a list, by building and then the newest first. */
  function modelList(record) {
    return Object.keys(record || {})
      .map(function (id) { return Object.assign({ id: id }, record[id]); })
      .sort(function (modelA, modelB) {
        return String(modelA.building).localeCompare(String(modelB.building)) || String(modelB.addedAt).localeCompare(String(modelA.addedAt));
      });
  }
  /** The name of a model: the title of its page, else its file name without the ending. */
  function modelName(pageText, fileName) {
    var title = /<title[^>]*>([^<]*)<\/title>/i.exec(String(pageText || '').slice(0, 20000));
    var name = title ? title[1].replace(/\s+/g, ' ').trim() : '';
    return name || String(fileName || '').replace(/\.html?$/i, '');
  }
  /** Why a chosen file is not a model page, or ''. */
  function fileProblem(fileName, size, pageText) {
    if (!/\.html?$/i.test(String(fileName || ''))) return 'Choose the HTML file of the model.';
    if (size > MAX_FILE_BYTES) return 'The file is larger than ' + MAX_FILE_BYTES / 1048576 + ' MB.';
    if (!/<html[\s>]/i.test(String(pageText || '').slice(0, 20000))) return 'This file is not an HTML page.';
    return '';
  }
  function withModel(record, id, model) {
    var next = Object.assign({}, record);
    next[id] = model;
    return next;
  }
  function withoutModel(record, id) {
    var next = Object.assign({}, record);
    delete next[id];
    return next;
  }

  function storeAvailable() {
    return typeof pictureStoreAvailable === 'function' && pictureStoreAvailable() && typeof DecompressionStream === 'function';
  }

  /* -- the window -- */

  function tableHtml(models) {
    if (!models.length) return '<p style="margin:0 0 12px">This project has no building model yet.</p>';
    var head = 'text-align:left;padding:4px 12px 4px 0;font-weight:600;border-bottom:1px solid var(--border)';
    var cell = 'padding:6px 12px 6px 0;border-bottom:1px solid var(--border);vertical-align:top';
    return (
      '<table style="width:100%;border-collapse:collapse;margin:0 0 12px"><thead><tr>' +
      ['Building', 'Model', 'Added', 'Added by', ''].map(function (name) { return '<th style="' + head + '">' + name + '</th>'; }).join('') +
      '</tr></thead><tbody>' +
      models
        .map(function (model) {
          var id = _escHtml(model.id);
          return (
            '<tr><td style="' + cell + '">' + _escHtml(model.building) + '</td><td style="' + cell + '">' + _escHtml(model.name) + '</td><td style="' + cell + '">' +
            _escHtml(BasDiff.dateText(String(model.addedAt || '').slice(0, 10))) + '</td><td style="' + cell + '">' + _escHtml(model.addedBy || '—') +
            '</td><td style="' + cell + ';white-space:nowrap;text-align:right"><button type="button" class="btn btn-sm" data-bm-open="' + id + '"' + (_open.busy ? ' disabled' : '') +
            '>Open</button> <button type="button" class="btn btn-ghost btn-sm" data-bm-remove="' + id + '"' + (_open.busy ? ' disabled' : '') + '>Remove</button></td></tr>'
          );
        })
        .join('') +
      '</tbody></table>'
    );
  }
  function addHtml(buildings) {
    if (!buildings.length) return '<p style="margin:0">Add a building to the project first. A model belongs to one building.</p>';
    return (
      '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><label for="bm-building" style="font-weight:600">Add a model for</label><select id="bm-building" class="form-control" style="width:auto;max-width:340px">' +
      (buildings.length > 1 ? '<option value="">Choose the building</option>' : '') +
      buildings.map(function (building) { return '<option value="' + _escHtml(String(building.id)) + '">' + _escHtml(building.name) + '</option>'; }).join('') +
      '</select><button type="button" class="btn btn-sm" data-bm-add' + (_open.busy ? ' disabled' : '') + '>Choose the model file</button>' +
      '<input id="bm-file" type="file" accept=".html,.htm" style="display:none"></div>'
    );
  }
  function render() {
    var chosen = document.getElementById('bm-building');
    var chosenId = chosen ? chosen.value : '';
    var body =
      '<p style="margin:0 0 12px">A building model calculates the energy use of one building for one year. Each user of this project can open the models in this list.</p>' +
      tableHtml(modelList(recordOf(_open.pid))) +
      (storeAvailable() ? addHtml(getUDBldgs(_open.pid)) : '<p style="margin:0;color:var(--amber);font-weight:600">' + TEXT_SIGN_IN + '</p>') +
      '<p id="bm-line" role="status" style="margin:10px 0 0;font-weight:600;color:' + (_open.problem ? 'var(--amber)' : 'var(--text)') + '">' + _escHtml(_open.problem || _open.busy) + '</p>';
    _ecAirShow(DIALOG_ID, _ecAirDialogHtml(DIALOG_ID, 'Building models', body, '<button type="button" class="btn btn-ghost btn-sm" data-bm-close>Close</button>', 820));
    if (chosenId && document.getElementById('bm-building')) document.getElementById('bm-building').value = chosenId;
  }
  function say(busy, problem) {
    _open.busy = busy || '';
    _open.problem = problem || '';
    if (document.getElementById(DIALOG_ID)) render();
  }
  function openWindow(pid) {
    _open.pid = pid;
    _open.busy = '';
    _open.problem = '';
    render();
  }
  function closeWindow() {
    var box = document.getElementById(DIALOG_ID);
    if (box) box.remove();
  }

  /* -- add, open, remove -- */

  function addFile(file, buildingId) {
    var pid = _open.pid;
    var building = getUDBldgs(pid).find(function (item) { return String(item.id) === String(buildingId); });
    if (!building) return Promise.resolve(say('', 'Choose the building first.'));
    say('The model is on its way to the shared file store…');
    return file
      .arrayBuffer()
      .then(function (buffer) {
        var bytes = new Uint8Array(buffer);
        var pageText = new TextDecoder().decode(bytes);
        var problem = fileProblem(file.name, bytes.length, pageText);
        if (problem) return say('', problem);
        return btShareStreamBytes(bytes, new CompressionStream('gzip')).then(function (packed) {
          return Promise.all([_pdfSha256HexFromBytes(bytes), _pdfSha256HexFromBytes(packed)]).then(function (sums) {
            var id = sums[0].slice(0, 16);
            var sha256 = sums[1];
            var key = FILE_PREFIX + pid + '/' + sha256;
            return _pdfWithAuthRetry(function () { return _pdfUploadCommit(key, _pdfBytesToBase64(packed)); }).then(function (answer) {
              if (!answer || answer.status !== 'ok') throw new Error('the shared file store answered ' + ((answer && (answer.httpStatus || answer.status)) || 'nothing'));
              var model = {
                name: modelName(pageText, file.name),
                buildingId: building.id,
                building: building.name,
                fileName: file.name,
                key: key,
                sha256: sha256,
                size: packed.length,
                addedAt: new Date().toISOString(),
                addedBy: currentUserName(),
              };
              return Promise.resolve(sset(KEY_PREFIX + pid, withModel(recordOf(pid), id, model))).then(function () {
                say('');
                showToast('Model added: ' + model.name, 'success');
              });
            });
          });
        });
      })
      .catch(function (error) { say('', 'The model was not added: ' + ((error && error.message) || error)); });
  }

  function openModel(id) {
    var model = recordOf(_open.pid)[id];
    if (!model) return Promise.resolve();
    if (!storeAvailable()) return Promise.resolve(say('', TEXT_SIGN_IN));
    say('The model opens…');
    return _pictureStoreOpenEntry(model.fileName + '.gz', { key: model.key, sha256: model.sha256, mtime: 0 })
      .then(function (file) {
        if (!file) throw new Error('the shared file store does not give the file');
        return file.arrayBuffer();
      })
      .then(function (buffer) { return btShareStreamBytes(new Uint8Array(buffer), new DecompressionStream('gzip')); })
      .then(function (bytes) {
        say('');
        showPage(model, bytes);
      })
      .catch(function (error) { say('', 'The model did not open: ' + ((error && error.message) || error)); });
  }
  function showPage(model, bytes) {
    closePage();
    _open.address = URL.createObjectURL(new Blob([bytes], { type: 'text/html;charset=utf-8' }));
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div id="' + PAGE_ID + '" role="dialog" aria-modal="true" aria-label="Building model" style="position:fixed;inset:0;z-index:1300;background:var(--bg);display:flex;flex-direction:column">' +
        '<div style="display:flex;align-items:center;gap:12px;padding:8px 16px;border-bottom:1px solid var(--border);background:var(--s1)"><b style="flex:1;min-width:0">' +
        _escHtml(model.building) + ': ' + _escHtml(model.name) + '</b><button type="button" class="btn btn-sm" data-bm-page-close>Close</button></div>' +
        '<iframe sandbox="allow-scripts" title="' + _escHtml(model.name) + '" src="' + _escHtml(_open.address) + '" style="flex:1;border:0;width:100%;background:#fff"></iframe></div>'
    );
  }
  function closePage() {
    var page = document.getElementById(PAGE_ID);
    if (page) page.remove();
    if (_open.address) URL.revokeObjectURL(_open.address);
    _open.address = null;
  }

  function removeModel(id) {
    var pid = _open.pid;
    var model = recordOf(pid)[id];
    if (!model) return Promise.resolve();
    return confirmAsync('Remove the model "' + model.name + '" of ' + model.building + ' from the list of this project? This is for every user.').then(function (yes) {
      if (!yes) return undefined;
      return Promise.resolve(sset(KEY_PREFIX + pid, withoutModel(recordOf(pid), id))).then(function () {
        say('');
        showToast('Model removed from the list: ' + model.name, 'success');
      });
    });
  }

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('click', function (event) {
      var target = event.target && event.target.closest ? event.target : null;
      if (!target) return;
      var button = target.closest('[data-bm-window],[data-bm-close],[data-bm-page-close],[data-bm-open],[data-bm-remove],[data-bm-add]');
      if (!button) return;
      if (button.hasAttribute('data-bm-window')) openWindow(button.getAttribute('data-bm-window'));
      else if (button.hasAttribute('data-bm-close')) closeWindow();
      else if (button.hasAttribute('data-bm-page-close')) closePage();
      else if (button.hasAttribute('data-bm-open')) openModel(button.getAttribute('data-bm-open'));
      else if (button.hasAttribute('data-bm-remove')) removeModel(button.getAttribute('data-bm-remove'));
      else if (!document.getElementById('bm-building').value) say('', 'Choose the building first.');
      else document.getElementById('bm-file').click();
    });
    document.addEventListener('change', function (event) {
      if (!event.target || event.target.id !== 'bm-file' || !event.target.files || !event.target.files[0]) return;
      addFile(event.target.files[0], document.getElementById('bm-building').value);
    });
  }

  var api = { KEY_PREFIX: KEY_PREFIX, modelList: modelList, modelName: modelName, fileProblem: fileProblem, withModel: withModel, withoutModel: withoutModel, openWindow: openWindow };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BuildingModel = api;
})(typeof window !== 'undefined' ? window : this);
