/**
 * picture-folder.js - the ONE owner of the site-pictures folder choice for the Detailed
 * ASHRAE 36 Audit Report (picture panel in the audit modal, openASHRAE36ReportModal in
 * report-engine.js).
 *
 * Why: a plain <input webkitdirectory> forgets its folder each time the modal is built, and on
 * every reload. With window.showDirectoryPicker the page can keep the folder handle and ask the
 * user only once.
 *
 * Where it is stored: the FileSystemDirectoryHandle goes in this browser's own IndexedDB
 * (database "ch-picture-folder", store "handles", key = project id, plus '__last-chosen' = the folder
 * chosen most recently, used by a project that has no folder of its own). NEVER in the kv database,
 * Supabase, localStorage sync keys or the repo. It stays on this PC, in this browser profile.
 *
 * Permission flow: after a reload the browser asks for permission again. A stored handle with
 * permission 'granted' is used with no prompt. With 'prompt' the panel shows ONE button
 * "Allow access to <folder>" that calls requestPermission in the click (user activation).
 * A new folder picker opens only when the user clicks "Choose picture folder" / "Change folder".
 *
 * Fallback: when window.showDirectoryPicker is missing (Firefox, Safari) the existing hidden
 * <input id="a36PictureDir" webkitdirectory> is used. Files set on that input WIN over the stored
 * handle (pictureFolderFiles).
 *
 * Saved pictures (any browser; the only memory in Firefox and Safari): a file input forgets its folder, so the report keeps the
 * picture files it needs in this browser's IndexedDB: database "ch-picture-folder", store "pictures", key = project id,
 * value { files: File[], savedAt }. Only the needed files are kept (the files named in the project picture list that the report
 * places, and the "<Library> - Front" photos), never the whole folder. The report saves them after it read a folder
 * (pictureFolderRemember); files read again replace the saved files of the same name. With no folder chosen and no granted handle,
 * pictureFolderFiles returns the saved set, so the report builds with no prompt. NEVER in the kv database, Supabase,
 * localStorage sync keys or the repo.
 *
 * Callers (report-engine.js): _a36PictureOpen, _a36PictureAllow, _a36PictureRestore,
 * _a36PictureStatus, generateASHRAE36Preview. The result is File[] (all files below the folder,
 * subfolders included, as webkitdirectory gives; or the saved set) for _a36DetLoadPictures.
 */

var PICTURE_FOLDER_DB = 'ch-picture-folder';
var PICTURE_FOLDER_STORE = 'handles';
var PICTURE_FOLDER_SAVED_STORE = 'pictures'; // saved picture files of a project, key = project id
var PICTURE_FOLDER_PICKER_ID = 'ch-site-pictures';
var PICTURE_FOLDER_LAST_KEY = '__last-chosen'; // the folder chosen most recently, for a project that has none of its own

// In-memory state per project id: { handle, name, permission, files, saved } (saved: File[] of the saved set, null until read).
var _pictureFolderState = {};

function pictureFolderPickerSupported() {
  return typeof window.showDirectoryPicker === 'function';
}

function _pictureFolderOpenDb() {
  return new Promise(function (resolve, reject) {
    if (!window.indexedDB) {
      reject(new Error('IndexedDB is not available in this browser.'));
      return;
    }
    var request = window.indexedDB.open(PICTURE_FOLDER_DB, 3);
    request.onupgradeneeded = function () {
      var db = request.result;
      if (!db.objectStoreNames.contains(PICTURE_FOLDER_STORE)) db.createObjectStore(PICTURE_FOLDER_STORE);
      if (!db.objectStoreNames.contains(PICTURE_FOLDER_SAVED_STORE)) db.createObjectStore(PICTURE_FOLDER_SAVED_STORE);
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs'); // the site picture store cache (PICTURE_STORE_CACHE)
    };
    request.onsuccess = function () {
      request.result.onversionchange = function () {
        request.result.close(); // a newer version (another frame or tab) needs the database: let it open
      };
      resolve(request.result);
    };
    request.onerror = function () {
      reject(request.error);
    };
  });
}

function _pictureFolderStoreRun(mode, action, storeName) {
  var name = storeName || PICTURE_FOLDER_STORE;
  return _pictureFolderOpenDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      var transaction = db.transaction(name, mode);
      var request = action(transaction.objectStore(name));
      transaction.oncomplete = function () {
        db.close();
        resolve(request.result);
      };
      transaction.onerror = function () {
        db.close();
        reject(transaction.error);
      };
    });
  });
}

function _pictureFolderStoredGet(projectKey) {
  return _pictureFolderStoreRun('readonly', function (store) {
    return store.get(String(projectKey));
  });
}

function _pictureFolderStoredPut(projectKey, handle) {
  return _pictureFolderStoreRun('readwrite', function (store) {
    return store.put(handle, String(projectKey));
  });
}

function _pictureFolderSavedGet(projectKey) {
  return _pictureFolderStoreRun(
    'readonly',
    function (store) {
      return store.get(String(projectKey));
    },
    PICTURE_FOLDER_SAVED_STORE,
  );
}

function _pictureFolderSavedPut(projectKey, record) {
  return _pictureFolderStoreRun(
    'readwrite',
    function (store) {
      return store.put(record, String(projectKey));
    },
    PICTURE_FOLDER_SAVED_STORE,
  );
}

function _pictureFolderStateFor(projectKey) {
  var key = String(projectKey);
  if (!_pictureFolderState[key]) _pictureFolderState[key] = { handle: null, name: '', permission: 'none', files: null, saved: null };
  return _pictureFolderState[key];
}

// All files below a directory handle, subfolders included (the same list webkitdirectory gives).
async function _pictureFolderCollectFiles(directoryHandle) {
  var files = [];
  for await (var entry of directoryHandle.values()) {
    if (entry.kind === 'file') {
      files.push(await entry.getFile());
    } else if (entry.kind === 'directory') {
      var inner = await _pictureFolderCollectFiles(entry);
      for (var i = 0; i < inner.length; i++) files.push(inner[i]);
    }
  }
  return files;
}

// Reads the files of a granted handle into the state (so the panel status can count them without waiting).
async function _pictureFolderLoadFiles(state) {
  state.files = await _pictureFolderCollectFiles(state.handle);
  return state.files;
}

/**
 * pictureFolderRestore - loads the stored handle of a project, asks the browser for its read
 * permission (no prompt is shown) and, when granted, reads the file list.
 * Resolves the state { handle, name, permission: 'none'|'granted'|'prompt'|'denied', files }.
 */
async function pictureFolderRestore(projectKey) {
  var state = _pictureFolderStateFor(projectKey);
  if (state.saved === null) {
    var record = await _pictureFolderSavedGet(projectKey);
    state.saved = record && Array.isArray(record.files) ? record.files : [];
  }
  if (!pictureFolderPickerSupported()) return state;
  if (!state.handle) {
    // A project with no folder of its own uses the last folder chosen for any project (one pictures folder serves all
    // projects; Matt, 2026-11-11: "I shouldn't have to select the pictures folder more than 1 time").
    var stored = (await _pictureFolderStoredGet(projectKey)) || (await _pictureFolderStoredGet(PICTURE_FOLDER_LAST_KEY));
    if (!stored) return state;
    state.handle = stored;
    state.name = stored.name || '';
  }
  state.permission = await state.handle.queryPermission({ mode: 'read' });
  if (state.permission === 'granted' && !state.files) await _pictureFolderLoadFiles(state);
  return state;
}

/**
 * pictureFolderPick - opens the folder picker. Call it directly in the click handler: showDirectoryPicker
 * needs the user activation of that click, so nothing may be awaited before it.
 * Resolves the new state, or null when the user cancels the picker.
 */
function pictureFolderPick(projectKey) {
  var picked = window.showDirectoryPicker({ id: PICTURE_FOLDER_PICKER_ID, mode: 'read', startIn: 'pictures' });
  return picked.then(
    async function (handle) {
      var state = _pictureFolderStateFor(projectKey);
      state.handle = handle;
      state.name = handle.name || '';
      state.permission = 'granted';
      state.files = null;
      await _pictureFolderStoredPut(projectKey, handle);
      await _pictureFolderStoredPut(PICTURE_FOLDER_LAST_KEY, handle);
      await _pictureFolderLoadFiles(state);
      return state;
    },
    function (err) {
      if (err && err.name === 'AbortError') return null; // the user closed the picker: not an error
      throw err;
    }
  );
}

/**
 * pictureFolderRequestAccess - asks the browser for read permission on the stored handle. Call it
 * directly in a click handler (user activation). Resolves the state.
 */
function pictureFolderRequestAccess(projectKey) {
  var state = _pictureFolderStateFor(projectKey);
  return state.handle.requestPermission({ mode: 'read' }).then(async function (permission) {
    state.permission = permission;
    if (permission === 'granted') await _pictureFolderLoadFiles(state);
    return state;
  });
}

// The remembered folder of a project as the panel needs it, without any waiting: { name, permission, files }.
function pictureFolderCurrent(projectKey) {
  var state = _pictureFolderStateFor(projectKey);
  return { name: state.name, permission: state.permission, files: state.files || [], saved: state.saved || [] };
}

/**
 * pictureFolderHasChoice - true when the report can read pictures: the file input holds files
 * (they win), a stored handle has permission granted, or the project has a saved picture set.
 */
function pictureFolderHasChoice(projectKey, inputEl) {
  if (inputEl && inputEl.files && inputEl.files.length) return true;
  var state = _pictureFolderStateFor(projectKey);
  if (state.handle && state.permission === 'granted') return true;
  if (state.saved && state.saved.length) return true;
  return pictureStoreHasPictures(projectKey); // the site store holds pictures of this project: no folder needed
}

/**
 * pictureFolderFiles - the File[] the report reads pictures from. Files set on the input WIN over
 * the stored handle; a granted handle wins over the saved set. Resolves the saved set (the same array as state.saved) when no
 * folder can be read, [] when nothing is chosen or saved.
 */
async function pictureFolderFiles(projectKey, inputEl) {
  if (inputEl && inputEl.files && inputEl.files.length) return Array.prototype.slice.call(inputEl.files);
  var state = await pictureFolderRestore(projectKey);
  if (state.permission !== 'granted') return state.saved || [];
  return _pictureFolderLoadFiles(state); // read again: the folder may hold new pictures since it was chosen
}

/**
 * pictureFolderSelectToSave - the files worth saving from a folder read: every file whose name is in neededNames, plus the
 * library front photo of each library name (photoFileFn(files, libraryName, libraryNames) returns the File or null; the report
 * passes _a36DetLibraryPhotoFile, the owner of the photo name rule). Each file once, in folder order.
 */
function pictureFolderSelectToSave(files, neededNames, libraryNames, photoFileFn) {
  var want = {};
  (neededNames || []).forEach(function (n) {
    want[n] = true;
  });
  var keep = [];
  function add(f) {
    if (f && keep.indexOf(f) < 0) keep.push(f);
  }
  Array.prototype.forEach.call(files || [], function (f) {
    if (want[f.name]) add(f);
  });
  if (photoFileFn) {
    (libraryNames || []).forEach(function (name) {
      add(photoFileFn(files, name, libraryNames));
    });
  }
  return keep;
}

/**
 * pictureFolderRemember - saves keepFiles as the project's saved set, when files came from a folder the user chose (the input or
 * a handle). When files ARE the saved set already, or keepFiles is empty (the folder holds none of the needed pictures), the
 * saved set stays as it is. The new files merge into the saved set by file name (a file read again replaces the old copy). Resolves the number of files saved.
 */
async function pictureFolderRemember(projectKey, files, keepFiles) {
  var state = _pictureFolderStateFor(projectKey);
  if (files === state.saved || !keepFiles || !keepFiles.length) return 0;
  // Merge by file name: a file read now replaces the saved file of the same name; saved files this report did not need stay
  // (a report on one library must not drop the pictures of the others).
  var byName = {};
  var merged = [];
  (state.saved || []).concat(keepFiles).forEach(function (f) {
    if (byName[f.name] === undefined) {
      byName[f.name] = merged.length;
      merged.push(f);
    } else {
      merged[byName[f.name]] = f;
    }
  });
  await _pictureFolderSavedPut(projectKey, { files: merged, savedAt: Date.now() });
  state.saved = merged;
  return keepFiles.length;
}

/**
 * SITE PICTURE STORE (Matt, 2026-11-17: "Why would I have to reselect a folder if it's already selected? ... what if I add more
 * pictures later???"). Firefox cannot read a folder without a pick, so the pictures of a project live in the site's own file store
 * (the pdf_blobs bucket through netlify/functions/pdf-sync.js, the same store and the same client code as the bill PDFs: core.js
 * _pdfUploadCommit / _pdfDownload). This module is the ONE owner of that store for pictures.
 *
 *  - Blob: one per distinct picture content, key "pictures/<project id>/<sha256>" (immutable, same content = no-op on the server).
 *  - Index: one kv record per project, key "en_auditpics_<project id>" = { files: { "<file name>": { key, sha256, size, mtime } },
 *    updated } (synced, app/sync-classification.js). Separate from en_audit_<pid> so it cannot clash with audit edits.
 *  - Read (report): pictureStoreMerge gives the report one list: a lazy item per indexed file (the blob is downloaded only when
 *    the report shows that picture; cached in this browser's IndexedDB, store "blobs", by sha256, so a second report downloads
 *    nothing) plus the folder files the index does not hold. The store wins; a picture whose download fails falls back to the folder
 *    file of the same name.
 *  - Write: pictureStoreUpload, started when the user picks a folder (never awaited by Generate). The same job runs on a PC with
 *    _context/tools/2026-11-17-sync-audit-pictures.py (same key rule, same index) so new pictures reach the report with no pick.
 * Works only with the backend on (signed in on the production or local netlify dev host); otherwise the folder and the saved set
 * are used as before.
 */
var PICTURE_STORE_INDEX_PREFIX = 'en_auditpics_';
var PICTURE_STORE_CACHE = 'blobs'; // IndexedDB store (database "ch-picture-folder"): key = sha256, value = Blob
var PICTURE_STORE_IMAGE_RE = /\.(png|jpe?g)$/i; // the picture types the report reads (_a36DetPhotoRest and the picture list)
var PICTURE_STORE_PARALLEL = 3;
var PICTURE_STORE_SAVE_EVERY = 25; // the index is saved after this many new entries, and at the end
var _pictureStoreUploads = {}; // project id -> { total, done, uploaded, unchanged, failed, running, promise }

function pictureStoreAvailable() {
  return (
    typeof _pdfDownload === 'function' &&
    typeof _pdfUploadCommit === 'function' &&
    !!window.CH_AUTH &&
    typeof window.CH_AUTH.backendMode === 'function' &&
    window.CH_AUTH.backendMode() === 'on'
  );
}

// The index of a project: { files, updated }. Empty when the project has none.
function pictureStoreIndex(projectKey) {
  var v = typeof sget === 'function' ? sget(PICTURE_STORE_INDEX_PREFIX + projectKey, null) : null;
  return v && v.files && typeof v.files === 'object' ? v : { files: {}, updated: null };
}

// The file names the store holds for a project.
function pictureStoreNames(projectKey) {
  return Object.keys(pictureStoreIndex(projectKey).files);
}

function pictureStoreHasPictures(projectKey) {
  return pictureStoreAvailable() && pictureStoreNames(projectKey).length > 0;
}

function _pictureStoreMime(name) {
  return /\.png$/i.test(name) ? 'image/png' : 'image/jpeg';
}

// A pool of `limit` workers over items; resolves when all are done. worker(item) returns a promise.
function _pictureStoreRunPool(items, limit, worker) {
  var next = 0;
  function lane() {
    if (next >= items.length) return Promise.resolve();
    var item = items[next++];
    return worker(item).then(lane);
  }
  var lanes = [];
  for (var i = 0; i < Math.min(limit, items.length); i++) lanes.push(lane());
  return Promise.all(lanes);
}

// One picture of the store as a File: from the IndexedDB cache by sha256, else downloaded (pdf-sync GET) and cached.
// Resolves null when the store cannot give it (the caller then uses the folder file of the same name).
async function _pictureStoreOpenEntry(name, entry) {
  var blob = null;
  try {
    blob = await _pictureFolderStoreRun(
      'readonly',
      function (store) {
        return store.get(entry.sha256);
      },
      PICTURE_STORE_CACHE
    );
  } catch (err) {
    blob = null; // no cache in this browser (private mode): download each time
  }
  if (!blob) {
    var base64 = await _pdfDownload(entry.key);
    if (!base64) return null;
    var bytes = _pdfBase64ToBytes(base64);
    if ((await _pdfSha256HexFromBytes(bytes)) !== entry.sha256) return null; // not the content the index names
    blob = new Blob([bytes], { type: _pictureStoreMime(name) });
    try {
      await _pictureFolderStoreRun(
        'readwrite',
        function (store) {
          return store.put(blob, entry.sha256);
        },
        PICTURE_STORE_CACHE
      );
    } catch (err) {
      /* the cache is an optimisation only */
    }
  }
  var file = new File([blob], name, { type: _pictureStoreMime(name), lastModified: entry.mtime || 0 });
  file.chStoreSha = entry.sha256; // the bytes are the store content named by the index (pictureScaledPictureKey keys the scaled result by it)
  return file;
}

/**
 * pictureFileOpen(item) - resolves the real File of a list item: a File is itself; a store item (it has openFile) downloads its
 * blob now. Resolves null when no file can be read. The report calls this for each picture it reads.
 */
function pictureFileOpen(item) {
  if (!item) return Promise.resolve(null);
  if (typeof item.openFile !== 'function') return Promise.resolve(item);
  return item.openFile().then(null, function () {
    return null;
  });
}

/**
 * Scaled-picture cache (Detailed audit report speed, Matt 2026-11-17). The report scales each picture with pixel work (crop, JPEG)
 * and used to read each store picture one download after the other. pictureScaledRun is the ONE reader for both:
 *  - the files of a list are opened (store download or cache read) in a bounded parallel pool (_pictureStoreRunPool,
 *    PICTURE_SCALED_PARALLEL at a time), all started before the first scale;
 *  - the pixel work runs one picture at a time, in list order (memory: one full-size picture at once);
 *  - the result of a scale is kept in memory (one scale per picture per page life) and in this browser's IndexedDB, store "blobs"
 *    (database "ch-picture-folder"), key "scaled|<kind>|<tag>|<variant>|<picture>". <picture> = "sha|<sha256>" for a store picture
 *    (no download is needed when the result is cached) or "file|<path>|<size>|<lastModified>" for a folder file. <tag> is made by the
 *    caller from the code and constants of the scaling, so a change in the scaling gives other keys; keys of the same kind with
 *    another tag are deleted once per page load (the cache does not grow with each release).
 * With no IndexedDB (private mode) or a failing store the cache is only the memory one and the result is the same.
 */
var PICTURE_SCALED_PARALLEL = 5;
var _pictureScaledMemo = {}; // key -> the object the scale function returned
var _pictureScaledPruned = {}; // kind -> true after the stale keys of that kind were deleted

// A short hash of a string (FNV-1a, 32 bit, hex): for the code tag of a scaling.
function pictureScaledHash(text) {
  var h = 2166136261;
  for (var i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return ('00000000' + h.toString(16)).slice(-8);
}

// The key part that names the picture: the sha256 of a store item or of a file opened from the store; else name, size, time.
function pictureScaledPictureKey(item) {
  var sha = item && (item.chStoreSha || item.sha256);
  if (sha) return 'sha|' + sha;
  return 'file|' + (item.webkitRelativePath || item.name) + '|' + item.size + '|' + (item.lastModified || 0);
}

function _pictureScaledCopy(o) {
  var c = {};
  Object.keys(o).forEach(function (k) {
    c[k] = o[k];
  });
  return c;
}

// Resolves a copy of the cached result, or null. Never rejects.
function pictureScaledGet(key) {
  if (Object.prototype.hasOwnProperty.call(_pictureScaledMemo, key)) return Promise.resolve(_pictureScaledCopy(_pictureScaledMemo[key]));
  return _pictureFolderStoreRun(
    'readonly',
    function (store) {
      return store.get(key);
    },
    PICTURE_STORE_CACHE
  ).then(
    function (v) {
      if (!v || typeof v !== 'object') return null;
      _pictureScaledMemo[key] = v;
      return _pictureScaledCopy(v);
    },
    function () {
      return null;
    }
  );
}

// Keeps a result: in memory now, in IndexedDB when it can. Never rejects.
function pictureScaledPut(key, result) {
  _pictureScaledMemo[key] = _pictureScaledCopy(result);
  return _pictureFolderStoreRun(
    'readwrite',
    function (store) {
      return store.put(_pictureScaledCopy(result), key);
    },
    PICTURE_STORE_CACHE
  ).then(null, function () {
    /* the cache is an optimisation only */
  });
}

// Deletes the keys "scaled|<kind>|..." that do not start with prefix (the keys of the current tag). Never rejects.
function _pictureScaledPrune(kind, prefix) {
  if (_pictureScaledPruned[kind]) return Promise.resolve();
  _pictureScaledPruned[kind] = true;
  var from = 'scaled|' + kind + '|';
  return _pictureFolderStoreRun(
    'readwrite',
    function (store) {
      var request = store.openKeyCursor(IDBKeyRange.bound(from, from + '￿'));
      request.onsuccess = function () {
        var cursor = request.result;
        if (!cursor) return;
        if (String(cursor.key).indexOf(prefix) !== 0) store.delete(cursor.key);
        cursor.continue();
      };
      return request;
    },
    PICTURE_STORE_CACHE
  ).then(null, function () {
    /* nothing to prune, or no cache */
  });
}

/**
 * pictureScaledRun(items, kind, tag, variantOf, scale) - items: Files or store items (pictureStoreMerge). scale(file, item) returns a
 * promise of the result object or null. Resolves an array, one result (or null) per item, in the order of items. variantOf(item) is
 * the part of the key that the scale depends on besides the picture (for example a limit); '' when none.
 */
function pictureScaledRun(items, kind, tag, variantOf, scale) {
  var prefix = 'scaled|' + kind + '|' + tag + '|';
  function keyOf(item, picture) {
    return prefix + variantOf(item) + '|' + picture;
  }
  var results = new Array(items.length);
  var slots = items.map(function () {
    var slot = {};
    slot.promise = new Promise(function (resolve) {
      slot.resolve = resolve;
    });
    return slot;
  });
  var order = items.map(function (item, i) {
    return i;
  });
  var opens = _pictureScaledPrune(kind, prefix).then(function () {
    return _pictureStoreRunPool(order, PICTURE_SCALED_PARALLEL, function (i) {
      var item = items[i];
      return pictureScaledGet(keyOf(item, pictureScaledPictureKey(item)))
        .then(function (hit) {
          if (hit) return { hit: hit };
          return pictureFileOpen(item).then(function (file) {
            return { file: file };
          });
        })
        .then(null, function () {
          return { file: null };
        })
        .then(slots[i].resolve);
    });
  });
  var chain = Promise.resolve();
  order.forEach(function (i) {
    chain = chain.then(function () {
      return slots[i].promise.then(function (r) {
        if (r.hit) {
          results[i] = r.hit;
          return null;
        }
        if (!r.file) {
          results[i] = null;
          return null;
        }
        var key = keyOf(items[i], pictureScaledPictureKey(r.file));
        // An earlier item of this run may have scaled the same picture: its result is in memory now.
        return pictureScaledGet(key).then(function (again) {
          if (again) {
            results[i] = again;
            return null;
          }
          return scale(r.file, items[i]).then(function (res) {
            results[i] = res || null;
            if (res) pictureScaledPut(key, res); // not awaited: the report does not wait for the IndexedDB write
            return null;
          });
        });
      });
    });
  });
  return Promise.all([opens, chain]).then(function () {
    return results;
  });
}

/**
 * pictureStoreMerge - the list the report reads pictures from: one lazy item per file of the store index ({ name, size,
 * lastModified, openFile }) plus the folder files whose name the index does not hold. With the store off or empty it is folderFiles.
 */
function pictureStoreMerge(projectKey, folderFiles) {
  var folder = Array.prototype.slice.call(folderFiles || []);
  if (!pictureStoreHasPictures(projectKey)) return folder;
  var files = pictureStoreIndex(projectKey).files;
  var byName = {};
  folder.forEach(function (f) {
    byName[f.name] = f;
  });
  var out = Object.keys(files).map(function (name) {
    var entry = files[name];
    return {
      name: name,
      size: entry.size,
      lastModified: entry.mtime || 0,
      sha256: entry.sha256,
      openFile: function () {
        return _pictureStoreOpenEntry(name, entry).then(function (file) {
          return file || byName[name] || null;
        });
      },
    };
  });
  folder.forEach(function (f) {
    if (!files[f.name]) out.push(f);
  });
  return out;
}

// The panel text for an upload in progress or just finished ('' when none ran).
function pictureStoreProgress(projectKey) {
  var u = _pictureStoreUploads[String(projectKey)];
  if (!u) return '';
  if (u.running) return ' Uploading to the site store: ' + u.done + ' of ' + u.total + '.';
  var text = u.uploaded ? ' ' + u.uploaded + (u.uploaded === 1 ? ' picture' : ' pictures') + ' uploaded to the site store.' : '';
  if (u.failed) text += ' ' + u.failed + (u.failed === 1 ? ' picture' : ' pictures') + ' did not upload. They upload at the next folder pick or by the automatic sync.';
  return text;
}

// Saves new entries into the index: the latest saved index plus mine. Writes are chained (one at a time).
function _pictureStoreSaveIndex(projectKey, mine, chain) {
  return chain.then(function () {
    var latest = pictureStoreIndex(projectKey);
    var files = Object.assign({}, latest.files, mine);
    return sset(PICTURE_STORE_INDEX_PREFIX + projectKey, { files: files, updated: new Date().toISOString() }, 'auto: pictures sent to the site store');
  });
}

/**
 * pictureStoreUpload - sends every picture file of a folder read (File[]) that the index does not hold, or holds with another
 * sha256, to the store, then updates the index. A file with the same name, size and time as its index entry is skipped with no
 * read. Runs in the background: Generate never waits for it. onProgress() is called after each file. Resolves { uploaded,
 * unchanged, failed }. A second call for the same project while one runs returns the running one.
 */
function pictureStoreUpload(projectKey, files, onProgress) {
  var pid = String(projectKey);
  if (_pictureStoreUploads[pid] && _pictureStoreUploads[pid].running) return _pictureStoreUploads[pid].promise;
  if (!pictureStoreAvailable()) return Promise.resolve({ uploaded: 0, unchanged: 0, failed: 0 });
  var known = pictureStoreIndex(pid).files;
  var seen = {};
  var todo = Array.prototype.filter.call(files || [], function (f) {
    if (!PICTURE_STORE_IMAGE_RE.test(f.name) || seen[f.name]) return false;
    seen[f.name] = true;
    var e = known[f.name];
    return !(e && e.size === f.size && e.mtime === f.lastModified);
  });
  var u = { total: todo.length, done: 0, uploaded: 0, unchanged: 0, failed: 0, running: true, promise: null };
  _pictureStoreUploads[pid] = u;
  var mine = {};
  var pending = 0;
  var chain = Promise.resolve();
  function flush(force) {
    if (!pending || (!force && pending < PICTURE_STORE_SAVE_EVERY)) return;
    var batch = mine;
    mine = {};
    pending = 0;
    chain = _pictureStoreSaveIndex(pid, batch, chain);
  }
  function finish() {
    u.running = false;
    if (typeof onProgress === 'function') onProgress();
  }
  u.promise = _pictureStoreRunPool(todo, PICTURE_STORE_PARALLEL, async function (f) {
    try {
      var bytes = new Uint8Array(await f.arrayBuffer());
      var sha = await _pdfSha256HexFromBytes(bytes);
      var key = 'pictures/' + pid + '/' + sha;
      var old = known[f.name];
      if (!old || old.sha256 !== sha) {
        var res = await _pdfWithAuthRetry(function () {
          return _pdfUploadCommit(key, _pdfBytesToBase64(bytes));
        });
        if (!res || res.status !== 'ok') throw new Error('upload ' + (res && res.status));
        u.uploaded++;
      } else {
        u.unchanged++;
      }
      mine[f.name] = { key: key, sha256: sha, size: bytes.length, mtime: f.lastModified || 0 };
      pending++;
      flush(false);
    } catch (err) {
      u.failed++;
      console.warn('[pictureStore] upload failed:', f.name, err && err.message);
    }
    u.done++;
    if (typeof onProgress === 'function') onProgress();
  })
    .then(function () {
      flush(true);
      return chain;
    })
    .then(
      function () {
        finish();
        return { uploaded: u.uploaded, unchanged: u.unchanged, failed: u.failed };
      },
      function (err) {
        finish();
        throw err;
      }
    );
  return u.promise;
}

/**
 * pictureStorePlanName - what the store does with one chosen picture, so that no picture replaces another one (backlog 1637eac4, part 2).
 * The index key is the file name; the blob key is the content hash. pictureStoreUpload points a name that the index holds with other content
 * at the new content (the old blob stays in the store but no name reaches it). So a chosen file is planned first:
 *   files = the index files so far ({ name: { sha256 } }, the plan adds each planned name); name, sha256 = the chosen file.
 *   'known'   the index holds this name with this content: nothing to send.
 *   'same'    the index holds this content under another name: use that name, no second copy.
 *   'new'     the name is free: send it as it is.
 *   'renamed' the name holds other content: send it as "<name> (2)" (the first free number).
 * Returns { name, action, was }. It changes nothing of the index.
 */
function pictureStorePlanName(files, name, sha256) {
  var held = Object.keys(files).filter(function (heldName) {
    return files[heldName].sha256 === sha256;
  });
  if (held.indexOf(name) !== -1) return { name: name, action: 'known', was: name };
  if (held.length) return { name: held[0], action: 'same', was: name };
  if (!files[name]) {
    files[name] = { sha256: sha256 };
    return { name: name, action: 'new', was: name };
  }
  var dot = name.lastIndexOf('.');
  var stem = dot > 0 ? name.slice(0, dot) : name;
  var extension = dot > 0 ? name.slice(dot) : '';
  var number = 2;
  while (files[stem + ' (' + number + ')' + extension]) number++;
  var renamed = stem + ' (' + number + ')' + extension;
  files[renamed] = { sha256: sha256 };
  return { name: renamed, action: 'renamed', was: name };
}

// pictureStoreUpload returns the running upload when one runs, and the files of a second call are then not sent. This waits for the running one first.
function pictureStoreUploadWhenFree(projectKey, files, onProgress) {
  var running = _pictureStoreUploads[String(projectKey)];
  var wait = running && running.running ? running.promise.then(null, function () {}) : Promise.resolve();
  return wait.then(function () {
    return pictureStoreUpload(projectKey, files, onProgress);
  });
}

window.pictureFolderPickerSupported = pictureFolderPickerSupported;
window.pictureFolderRestore = pictureFolderRestore;
window.pictureFolderPick = pictureFolderPick;
window.pictureFolderRequestAccess = pictureFolderRequestAccess;
window.pictureFolderCurrent = pictureFolderCurrent;
window.pictureFolderHasChoice = pictureFolderHasChoice;
window.pictureFolderFiles = pictureFolderFiles;
window.pictureFolderSelectToSave = pictureFolderSelectToSave;
window.pictureFolderRemember = pictureFolderRemember;
window.pictureStoreAvailable = pictureStoreAvailable;
window.pictureStoreIndex = pictureStoreIndex;
window.pictureStoreNames = pictureStoreNames;
window.pictureStoreHasPictures = pictureStoreHasPictures;
window.pictureStoreMerge = pictureStoreMerge;
window.pictureStoreProgress = pictureStoreProgress;
window.pictureStoreUpload = pictureStoreUpload;
window.pictureStoreUploadWhenFree = pictureStoreUploadWhenFree;
window.pictureStorePlanName = pictureStorePlanName;
window.pictureFileOpen = pictureFileOpen;
