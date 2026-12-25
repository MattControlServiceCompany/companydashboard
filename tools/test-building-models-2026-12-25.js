// tools/test-building-models-2026-12-25.js - the list of the building models of a project (app/building-model.js, backlog 9e86fb1a). No browser.
// 1 the functions of the list   2 the record is shared with every user and merged by model id   3 the frame of a model has no access to the site
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const BuildingModel = require(path.join(ROOT, 'app', 'building-model.js'));
const read = (...names) => fs.readFileSync(path.join(ROOT, ...names), 'utf8');
let failed = 0;
function check(ok, message) {
  if (!ok) failed++;
  console.log((ok ? '  ok ' : '  FAIL ') + message);
}

console.log('[1 the list]');
const page = '<!DOCTYPE html>\n<html lang="en"><head><title> Test Building 1,\n version 3 </title></head><body></body></html>';
check(BuildingModel.modelName(page, 'model.html') === 'Test Building 1, version 3', 'the name of a model is the title of its page');
check(BuildingModel.modelName('<html></html>', 'model one.HTML') === 'model one', 'a page with no title gets its file name without the ending');
check(BuildingModel.fileProblem('model.html', page.length, page) === '', 'an HTML page is a model');
check(/HTML file/.test(BuildingModel.fileProblem('model.xlsx', 10, page)), 'another file type is refused with the reason');
check(/not an HTML page/.test(BuildingModel.fileProblem('model.html', 10, 'a,b,c')), 'a file with another content is refused with the reason');
check(/larger than 60 MB/.test(BuildingModel.fileProblem('model.html', 61 * 1048576, page)), 'a file over the limit is refused with the reason');
const first = { name: 'Version 1', building: 'Test Building 2', addedAt: '2026-12-01T10:00:00.000Z' };
const second = { name: 'Version 2', building: 'Test Building 2', addedAt: '2026-12-05T10:00:00.000Z' };
const other = { name: 'Version 1', building: 'Test Building 1', addedAt: '2026-12-03T10:00:00.000Z' };
const start = { a1: first };
const record = BuildingModel.withModel(BuildingModel.withModel(start, 'b2', second), 'c3', other);
check(Object.keys(start).length === 1, 'adding a model does not change the record that the page holds');
check(BuildingModel.modelList(record).map((model) => model.id).join() === 'c3,b2,a1', 'the list is by building, the newest model first');
check(Object.keys(BuildingModel.withoutModel(record, 'b2')).join() === 'a1,c3' && record.b2 === second, 'removing a model takes only that one out');
check(BuildingModel.modelList(null).length === 0, 'a project with no record has an empty list');

console.log('[2 shared with every user]');
const mergedKeys = /const _valueMapKeys = (\/.*\/);/.exec(read('app', 'db.js'));
check(!!mergedKeys && eval(mergedKeys[1]).test(BuildingModel.KEY_PREFIX + '999000'), 'the record is merged by model id, so two users can add a model at the same time');
check(read('app', 'sync-classification.js').includes("pattern: '" + BuildingModel.KEY_PREFIX + "'"), 'the record is on the list of the shared data');
check(read('app', 'restore-merge.js').includes(BuildingModel.KEY_PREFIX), 'the restore window has a name for it');
check(/<script src="app\/building-model\.js\?v=/.test(read('energy-department.html')), 'the page loads the file');
check(/data-bm-window=/.test(read('app', 'equipment-matrix.js')), 'the button is on the toolbar of the Equipment Matrix');

console.log('[3 the frame]');
const source = read('app', 'building-model.js');
const frame = /<iframe [^>]*/.exec(source.replace(/^\s*\/\/.*$/gm, ''));
check(!!frame && frame[0].includes('sandbox="allow-scripts"') && !/<iframe[^>]*allow-same-origin/.test(source), 'the frame runs the page with no access to the site data');

console.log('[building models] ' + (failed ? failed + ' failed' : 'all passed'));
process.exit(failed ? 1 : 0);
