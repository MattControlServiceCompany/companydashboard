'use strict';
// Two servers copied from one system have the same first name in info.txt. The backup reader must name each by its own system folder.
const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');

const PROBE = `
import importlib.util, io, json, sys, zipfile
spec = importlib.util.spec_from_file_location('pack', sys.argv[1])
pack = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pack)
INFO = 'New system "first_system" created. Core connect string: x\\nVersion: 10.0'
def name(members, file_name):
    data = io.BytesIO()
    with zipfile.ZipFile(data, 'w') as z:
        for member, text in members.items():
            z.writestr(member, text)
    z = zipfile.ZipFile(data)
    z.filename = file_name
    return pack.system_name(z, INFO)
def run_file(system):
    return {'webapp_public/trendexport/exportartifacts/Group_RUNPARAMETERS.json':
            json.dumps({'artifactFileName': 'C:\\\\WebCTRL\\\\programdata\\\\systems\\\\' + system + '\\\\webapp_public\\\\x.zip'})}
print(json.dumps([
    name(run_file('server_one'), 'renamed.zip'),
    name(run_file('server_two'), 'C:/x/other_20260101_0500_full.zip'),
    name({'a.txt': ''}, 'C:/x/server_three_20260101_0500_full.zip'),
    name({'a.txt': ''}, 'backup.zip'),
]))
`;
const run = spawnSync('python', ['-I', '-B', '-c', PROBE, path.join(__dirname, 'webctrl-backup-pack.py')], { encoding: 'utf8' });
assert.strictEqual(run.status, 0, run.stderr);
assert.deepStrictEqual(JSON.parse(run.stdout), ['server_one', 'server_two', 'server_three', 'first_system']);
console.log('PASS: the server name of a backup comes from its system folder, then the file name, then info.txt');
