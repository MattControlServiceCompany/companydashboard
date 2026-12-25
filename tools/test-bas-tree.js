'use strict';
// Tests for the navigation tree (app/bas-tree.js). Synthetic names only (made-up site, buildings, areas and units).
// Part 1: pure build and html in Node. Part 2: one short headless Chromium run (click, keyboard, focus kept, speed).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-bas-tree.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const Tree = require(path.join(ROOT, 'app', 'bas-tree.js'));
const Diff = require(path.join(ROOT, 'app', 'bas-diff.js'));

let pass = 0;
let fail = 0;
function t(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(
      () => {
        pass++;
        console.log('PASS ' + name);
      },
      (e) => {
        fail++;
        console.log('FAIL ' + name + ' -> ' + (e && e.message));
      },
    );
}

const SITE = '/Test County';
function unit(location, program, status) {
  return { key: location + '|' + program, location, program, status };
}
const UNITS = [
  unit(SITE + '/Alpha Office/Wing B', 'Room 20 - VAV-20', 'attention'),
  unit(SITE + '/Alpha Office/Wing B', 'Room 3 - VAV-3', 'pass'),
  unit(SITE + '/Alpha Office/Wing A/Floor 2', 'Room 10 - VAV-10', 'partial'),
  unit(SITE + '/Alpha Office', 'AHU-1', 'attention'),
  unit(SITE + '/Alpha Office/Wing A', 'Room 1 - VAV-1', ''),
  unit(SITE + '/Beta Hall/Wing A', 'Room 5 - VAV-5', 'pass'),
  unit('', 'Orphan unit', 'pass'),
  unit(SITE, 'Site boiler', ''),
];
function flat(nodes, out) {
  out = out || [];
  nodes.forEach((n) => {
    out.push(n);
    flat(n.children, out);
  });
  return out;
}
function find(nodes, label) {
  return flat(nodes).find((n) => n.label === label);
}

async function main() {
  // --- the one path reader ----------------------------------------------------------------
  await t('BasDiff.pathParts cuts a path; buildingOf and areaOf still agree with it', () => {
    assert.deepStrictEqual(Diff.pathParts(' /Test County/Alpha Office//Wing A/ '), ['Test County', 'Alpha Office', 'Wing A']);
    assert.deepStrictEqual(Diff.pathParts(''), []);
    assert.strictEqual(Diff.buildingOf('/Test County/Alpha Office/Wing A'), 'Alpha Office');
    assert.strictEqual(Diff.areaOf('/Test County/Alpha Office/Floor 2/Wing A'), 'Floor 2 / Wing A');
    assert.strictEqual(Diff.areaOf('/Test County/Alpha Office'), '');
    assert.strictEqual(Diff.buildingOf(''), 'Unknown building');
  });

  // --- build ------------------------------------------------------------------------------
  await t('build: every unit appears exactly once, none dropped', () => {
    const nodes = Tree.build(UNITS);
    const leaves = flat(nodes).filter((n) => n.kind === 'unit');
    assert.strictEqual(leaves.length, UNITS.length);
    assert.deepStrictEqual(leaves.map((n) => n.unitKey).sort(), UNITS.map((u) => u.key).sort());
  });
  await t('build: a unit with an empty location is under "No WebCTRL location"', () => {
    const nodes = Tree.build(UNITS);
    const orphanParent = nodes.find((n) => n.label === 'No WebCTRL location');
    assert(orphanParent, 'no parent node');
    assert.deepStrictEqual(orphanParent.children.map((n) => n.label), ['Orphan unit']);
  });
  await t('build: kinds, nesting of several area levels and unchanged names', () => {
    const nodes = Tree.build(UNITS);
    assert.strictEqual(find(nodes, 'Test County').kind, 'site');
    assert.strictEqual(find(nodes, 'Alpha Office').kind, 'building');
    const floor = find(nodes, 'Floor 2');
    assert.strictEqual(floor.kind, 'area');
    assert.strictEqual(floor.path, 'Test County / Alpha Office / Wing A / Floor 2');
    const wingA = find(nodes, 'Wing A');
    assert(wingA.children.some((n) => n.label === 'Floor 2'), 'Floor 2 is in the first Wing A');
    assert.strictEqual(find(nodes, 'Room 10 - VAV-10').kind, 'unit');
  });
  await t('build: firstLevel building: the first name is a building (no site level), the next names are areas; the default is unchanged', () => {
    const units = [
      { key: 'a', parts: ['North Hall', 'Wing 1', 'Room 2'], program: 'VAV-2' },
      { key: 'b', parts: ['North Hall'], program: 'EF-1' },
    ];
    const nodes = Tree.build(units, { firstLevel: 'building' });
    assert.strictEqual(nodes.length, 1);
    assert.strictEqual(nodes[0].kind, 'building');
    assert.strictEqual(find(nodes, 'Wing 1').kind, 'area');
    assert.strictEqual(find(nodes, 'Room 2').kind, 'area');
    assert.strictEqual(find(nodes, 'EF-1').kind, 'unit');
    assert.strictEqual(find(nodes, 'North Hall').path, 'North Hall');
    assert.strictEqual(Tree.build(units)[0].kind, 'site'); // no option: the same as before
  });
  await t('build: counts of a parent are the sum of its units', () => {
    const nodes = Tree.build(UNITS);
    const alpha = find(nodes, 'Alpha Office').counts;
    assert.deepStrictEqual(alpha, { attention: 2, partial: 1, pass: 1, none: 1 });
    const site = find(nodes, 'Test County').counts;
    assert.strictEqual(site.attention + site.partial + site.pass + site.none, UNITS.length - 1); // the orphan is not under the site
    assert.deepStrictEqual(find(nodes, 'Room 3 - VAV-3').counts, { attention: 0, partial: 0, pass: 1, none: 0 });
  });
  await t('build: given order = first seen; areas before units of the same parent', () => {
    const nodes = Tree.build(UNITS, { order: 'given' });
    const alpha = find(nodes, 'Alpha Office');
    assert.deepStrictEqual(alpha.children.map((n) => n.label), ['Wing B', 'Wing A', 'AHU-1']);
    assert.deepStrictEqual(find(nodes, 'Wing B').children.map((n) => n.label), ['Room 20 - VAV-20', 'Room 3 - VAV-3']);
  });
  await t('build: natural order sorts names with numbers in number order', () => {
    const nodes = Tree.build(UNITS, { order: 'natural' });
    assert.deepStrictEqual(find(nodes, 'Alpha Office').children.map((n) => n.label), ['Wing A', 'Wing B', 'AHU-1']);
    assert.deepStrictEqual(find(nodes, 'Wing B').children.map((n) => n.label), ['Room 3 - VAV-3', 'Room 20 - VAV-20']);
  });
  await t('build: two units with one key both stay', () => {
    const nodes = Tree.build([unit(SITE + '/B', 'U1', ''), unit(SITE + '/B', 'U1', '')]);
    const ids = flat(nodes).filter((n) => n.kind === 'unit').map((n) => n.id);
    assert.strictEqual(new Set(ids).size, 2);
  });

  // --- html -------------------------------------------------------------------------------
  const nodes = Tree.build(UNITS);
  await t('html: closed branches are not in the HTML; tree roles and levels are set', () => {
    const h = Tree.html(nodes, { open: {}, selected: '' });
    assert(h.includes('role="tree"'));
    assert(h.includes('role="treeitem"'));
    assert(h.includes('aria-expanded="false"'));
    assert(h.includes('aria-level="1"'));
    assert(!h.includes('Alpha Office'), 'closed site shows no building');
    assert(!h.includes('Room 1 - VAV-1'));
  });
  await t('html: an open branch shows its children one level deeper; selected row is marked', () => {
    const open = { 'p:Test County': true, 'p:Test County/Alpha Office': true };
    const h = Tree.html(nodes, { open, selected: 'p:Test County/Alpha Office' });
    assert(h.includes('Wing B') && h.includes('AHU-1'));
    assert(!h.includes('Room 3 - VAV-3'), 'Wing B is closed');
    assert(/aria-selected="true"[^>]*aria-expanded="true"|data-id="p:Test County\/Alpha Office"[^>]*aria-selected="true"/.test(h));
    assert(h.includes('aria-level="3"'));
  });
  await t('html: unit marks carry a title text; a parent shows its attention count only above 0', () => {
    const open = { 'p:Test County': true, 'p:Test County/Alpha Office': true, 'p:Test County/Alpha Office/Wing B': true, 'p:Test County/Beta Hall': true };
    const h = Tree.html(nodes, { open, selected: '', showStatus: true });
    assert(h.includes('title="Needs attention"') && h.includes('title="Passed"'));
    assert(h.includes('title="2 units need attention"'));
    assert(!h.includes('0 units need attention'));
    const off = Tree.html(nodes, { open, selected: '', showStatus: false });
    assert(!off.includes('Needs attention') && !off.includes('need attention'));
  });
  await t('html: names are escaped', () => {
    const h = Tree.html(Tree.build([unit(SITE + '/B', '<b>x</b> & "y"', '')]), { open: { 'p:Test County': true, 'p:Test County/B': true } });
    assert(!h.includes('<b>x'));
    assert(h.includes('&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;'));
  });
  await t('html: the style uses no hard-coded colours', () => {
    assert(!/#[0-9a-fA-F]{3,8}\b/.test(Tree.STYLE), Tree.STYLE.match(/#[0-9a-fA-F]{3,8}\b/));
  });

  // --- parts: a caller that has the levels already ----------------------------------------------
  const PART_UNITS = [
    { key: 'p1|b1|AHU-1', parts: ['Project One', 'Station 5/West', 'Wing A'], program: 'Unit 1' },
    { key: 'p1|b1|AHU-2', parts: ['Project One', 'Station 5/West'], program: 'Unit 2' },
    { key: 'p1|b2|AHU-3', parts: ['Project One', 'Beta Hall', 'Wing A', 'Floor 2'], program: 'Unit 3' },
  ];
  await t('build: parts replace location; a slash in a name makes no level', () => {
    const nodes = Tree.build(PART_UNITS, { order: 'natural' });
    assert.deepStrictEqual(nodes.map((n) => n.label), ['Project One']);
    assert.strictEqual(nodes[0].kind, 'site');
    assert.deepStrictEqual(nodes[0].children.map((n) => n.label), ['Beta Hall', 'Station 5/West']);
    const west = find(nodes, 'Station 5/West');
    assert.strictEqual(west.kind, 'building');
    assert.deepStrictEqual(west.children.map((n) => n.label), ['Wing A', 'Unit 2']);
    assert.strictEqual(find(nodes, 'Floor 2').kind, 'area');
    assert.strictEqual(find(nodes, 'Unit 3').unitKey, 'p1|b2|AHU-3');
  });
  await t('build: a unit with parts and no area sits directly under its building', () => {
    const nodes = Tree.build(PART_UNITS);
    const west = find(nodes, 'Station 5/West');
    assert(west.children.some((n) => n.kind === 'unit' && n.label === 'Unit 2'));
    assert.strictEqual(flat(nodes).filter((n) => n.kind === 'unit').length, 3);
  });
  await t('BasDiff.areaParts gives the levels that areaOf joins', () => {
    assert.deepStrictEqual(Diff.areaParts('/Test County/Alpha Office/Floor 2/Wing A'), ['Floor 2', 'Wing A']);
    assert.deepStrictEqual(Diff.areaParts('/Test County/Alpha Office'), []);
    assert.deepStrictEqual(Diff.areaParts(''), []);
  });
  await t('shown and toggleShown: the width decides until the user chooses', () => {
    const store = {};
    global.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => (store[k] = String(v)) };
    global.window = { innerWidth: 1366 };
    assert.strictEqual(Tree.shown('k'), false);
    assert.strictEqual(Tree.shown('k', 1100), true); // a page that needs less width gives its own
    global.window.innerWidth = 1500;
    assert.strictEqual(Tree.shown('k'), true);
    Tree.toggleShown('k');
    assert.strictEqual(store.k, 'hidden');
    assert.strictEqual(Tree.shown('k'), false);
    Tree.toggleShown('k');
    assert.strictEqual(store.k, 'shown');
    delete global.localStorage;
    delete global.window;
  });

  // --- headless Chromium ------------------------------------------------------------------
  const TMP = require('./tmp-root.js');
  const { launchBrowser } = require('./launch-browser.js');
  const pageFile = path.join(TMP.tmpRoot(), 'bas-tree-test-page-' + Date.now() + '.html');
  fs.mkdirSync(path.dirname(pageFile), { recursive: true });
  fs.writeFileSync(
    pageFile,
    '<!doctype html><html><head><style>:root{--s1:#0c0f1a;--s2:#181d2e;--s3:#1e2438;--border:#2a3555;--accent:#3b82f6;--danger:#f43f5e;--danger-dim:rgba(244,63,94,.1);--warn:#f59e0b;--green:#22c55e;--em2:#38bdf8;--teal:#14b8a6;--text:#fff;--text2:#fff;--ink:#fff}body{background:#060810;margin:0;font-family:sans-serif}#host{width:320px;height:500px;margin:10px}</style></head><body><input id="other"><div id="host"></div>' +
      '<script src="file:///' + path.join(ROOT, 'lib', 'formatting.js').replace(/\\/g, '/') + '"></script>' +
      '<script src="file:///' + path.join(ROOT, 'app', 'bas-diff.js').replace(/\\/g, '/') + '"></script>' +
      '<script src="file:///' + path.join(ROOT, 'app', 'bas-tree.js').replace(/\\/g, '/') + '"></script></body></html>',
  );
  const ctx = await launchBrowser('bas-tree');
  try {
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('file:///' + pageFile.replace(/\\/g, '/'));
    await page.evaluate((units) => {
      window.picked = [];
      window.tree = BasTree.mount(document.getElementById('host'), { units, storageKey: 'bt-test', onSelect: (n) => window.picked.push(n) });
    }, UNITS);
    const labels = () => page.$$eval('[role=treeitem] .bt-label', (els) => els.map((e) => e.textContent));
    await t('browser: first draw opens site and buildings, so the areas show closed', async () => {
      assert.deepStrictEqual(await labels(), ['Test County', 'Alpha Office', 'Wing B', 'Wing A', 'AHU-1', 'Beta Hall', 'Wing A', 'Site boiler', 'No WebCTRL location']);
    });
    await t('browser: a click on the arrow opens the branch and does not select', async () => {
      await page.click('[data-id="p:Test County/Alpha Office/Wing B"] .bt-arrow');
      assert((await labels()).includes('Room 3 - VAV-3'));
      assert.strictEqual(await page.evaluate(() => window.picked.length), 0);
    });
    await t('browser: a click on the name selects and calls onSelect', async () => {
      await page.click('[data-id="p:Test County/Alpha Office/Wing B"] .bt-label');
      const picked = await page.evaluate(() => window.picked);
      assert.strictEqual(picked.length, 1);
      assert.strictEqual(picked[0].label, 'Wing B');
      assert.strictEqual(await page.getAttribute('[data-id="p:Test County/Alpha Office/Wing B"]', 'aria-selected'), 'true');
    });
    await t('browser: keyboard Right opens, Down moves, Left goes to parent, Home and End', async () => {
      await page.focus('[data-id="p:Test County/Alpha Office/Wing B"]');
      await page.keyboard.press('ArrowLeft'); // close it first
      assert(!(await labels()).includes('Room 3 - VAV-3'));
      await page.keyboard.press('ArrowRight');
      assert((await labels()).includes('Room 3 - VAV-3'));
      await page.keyboard.press('ArrowRight'); // open: go to the first child
      assert.strictEqual(await page.evaluate(() => document.activeElement.querySelector('.bt-label').textContent), 'Room 20 - VAV-20');
      await page.keyboard.press('ArrowDown');
      assert.strictEqual(await page.evaluate(() => document.activeElement.querySelector('.bt-label').textContent), 'Room 3 - VAV-3');
      await page.keyboard.press('ArrowLeft'); // a unit: go to the parent
      assert.strictEqual(await page.evaluate(() => document.activeElement.querySelector('.bt-label').textContent), 'Wing B');
      await page.keyboard.press('ArrowLeft'); // an open branch: close
      assert(!(await labels()).includes('Room 3 - VAV-3'));
      await page.keyboard.press('End');
      assert.strictEqual(await page.evaluate(() => document.activeElement.querySelector('.bt-label').textContent), 'No WebCTRL location');
      await page.keyboard.press('Home');
      assert.strictEqual(await page.evaluate(() => document.activeElement.querySelector('.bt-label').textContent), 'Test County');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      const picked = await page.evaluate(() => window.picked);
      assert.strictEqual(picked[picked.length - 1].label, 'Alpha Office');
    });
    await t('browser: update keeps open nodes, selection, scroll and focus', async () => {
      await page.click('[data-id="p:Test County/Alpha Office/Wing B"] .bt-arrow');
      await page.focus('[data-id="p:Test County/Alpha Office/Wing B"]');
      const more = UNITS.concat([unit(SITE + '/Alpha Office/Wing B', 'Room 30 - VAV-30', 'pass')]);
      await page.evaluate((units) => window.tree.update(units), more);
      assert((await labels()).includes('Room 30 - VAV-30'));
      assert((await labels()).includes('Room 3 - VAV-3'));
      assert.strictEqual(await page.evaluate(() => document.activeElement.getAttribute('data-id')), 'p:Test County/Alpha Office/Wing B');
      assert.strictEqual(await page.getAttribute('[data-id="p:Test County/Alpha Office"]', 'aria-selected'), 'true');
    });
    await t('browser: a long list keeps its scroll place at an update, also right after reveal, and a draw does not read the page layout', async () => {
      const place = await page.evaluate(async () => {
        const box = document.createElement('div');
        box.style.height = '300px';
        document.body.appendChild(box);
        const units = Array.from({ length: 400 }, (_, i) => ({ key: 'k' + i, parts: ['Hall'], program: 'VAV-' + i, status: '' }));
        const tree = BasTree.mount(box, { units, firstLevel: 'building', order: 'natural' });
        const list = box.querySelector('.bt-scroll');
        const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        list.scrollTop = 1200;
        await frame();
        let reads = 0;
        const native = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
        Object.defineProperty(list, 'scrollTop', { configurable: true, get() { reads++; return native.get.call(this); }, set(v) { native.set.call(this, v); } });
        tree.update(units.slice());
        const readsInDraw = reads;
        delete list.scrollTop;
        const afterUpdate = list.scrollTop;
        tree.reveal('u:k300');
        const afterReveal = list.scrollTop;
        tree.update(units.slice()); // before the scroll event of reveal
        const out = { afterUpdate, readsInDraw, afterReveal, afterRevealUpdate: list.scrollTop };
        tree.destroy();
        box.remove();
        return out;
      });
      assert.strictEqual(place.afterUpdate, 1200);
      assert.strictEqual(place.readsInDraw, 0);
      assert(place.afterReveal > 5000, 'reveal goes to unit 300: ' + place.afterReveal);
      assert.strictEqual(place.afterRevealUpdate, place.afterReveal);
    });
    await t('browser: open nodes are kept in this browser under the storage key', async () => {
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('bt-test')));
      assert(saved.includes('p:Test County/Alpha Office/Wing B'));
      await page.evaluate((units) => {
        window.tree.destroy();
        window.tree = BasTree.mount(document.getElementById('host'), { units, storageKey: 'bt-test' });
      }, UNITS);
      assert((await labels()).includes('Room 3 - VAV-3'), 'Wing B is open again after a new mount');
    });
    await t('browser: the search shows matching units and their parents', async () => {
      await page.fill('.bt-search', 'vav-5');
      assert.deepStrictEqual(await labels(), ['Test County', 'Beta Hall', 'Wing A', 'Room 5 - VAV-5']);
      await page.fill('.bt-search', 'zzzz');
      assert((await page.textContent('.bt-scroll')).includes('No unit matches.'));
      await page.fill('.bt-search', '');
      assert(!(await labels()).includes('Room 5 - VAV-5'));
    });
    await t('browser: the search also finds a unit given with parts', async () => {
      await page.evaluate((units) => {
        window.tree.destroy();
        window.tree = BasTree.mount(document.getElementById('host'), { units, storageKey: 'bt-test-parts', order: 'natural' });
      }, PART_UNITS);
      await page.fill('.bt-search', 'station 5/west');
      assert.deepStrictEqual(await labels(), ['Project One', 'Station 5/West', 'Wing A', 'Unit 1', 'Unit 2']);
      await page.fill('.bt-search', 'floor 2');
      assert.deepStrictEqual(await labels(), ['Project One', 'Beta Hall', 'Wing A', 'Floor 2', 'Unit 3']);
      await page.fill('.bt-search', '');
    });
    await t('browser: 1000 units draw in under 200 ms', async () => {
      const ms = await page.evaluate(() => {
        const many = [];
        for (let i = 0; i < 1000; i++) many.push({ key: 'k' + i, location: '/Test County/Big Office/Area ' + (i % 20), program: 'Room ' + i + ' - VAV-' + i, status: i % 7 ? 'pass' : 'attention' });
        const host = document.createElement('div');
        host.style.cssText = 'width:320px;height:300px';
        document.body.appendChild(host);
        const start = performance.now();
        const big = BasTree.mount(host, { units: many });
        const drawn = performance.now() - start;
        big.destroy();
        return drawn;
      });
      assert(ms < 200, ms + ' ms');
    });
    await t('browser: no page error', () => assert.deepStrictEqual(errors, []));
  } finally {
    await ctx.close();
    TMP.rmTmp(pageFile);
  }
  console.log('bas-tree: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
}
main().catch((e) => {
  console.log('FAIL (crash) ' + (e && e.stack));
  process.exit(1);
});
