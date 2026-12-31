// tools/test-equipment-check-page.js - the "Equipment Check" sidebar page (app/equipment-check-page.js), part 1: the page opens on a project with an
// Equipment Matrix, the tree, the filters, the Problems tab, a point list report import, the folds ("Not tested yet" counts every unit), the Graph tab,
// a page that writes nothing when it is only opened, no sideways scroll, and a click that shows a change within 100 ms.
// Real headless Chromium, the real site files, SYNTHETIC matrix rows and reports made at run time (made-up building and box names).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-equipment-check-page.js
'use strict';
const fs = require('fs');
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, PID } = c;
const TMP = require('./tmp-root.js');
const F = require('./vav-check-fixture.js');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const P = (S) => S.page;

const PROGRAMS = ['R1 - VAV-1', 'R2 - VAV-2', 'R3 - VAV-3', 'R4 - VAV-4', 'R5 - VAV-5'];
function matrix() {
  const rows = PROGRAMS.map((p) => ({ id: 'Test Building||' + p, building: 'Test Building', equipName: p, category: 'vav', bacnetLocation: F.LOC_A }));
  rows.push({ id: 'Test Building||AHU-1', building: 'Test Building', equipName: 'AHU-1', category: 'ahu', bacnetLocation: '/Test District/Test Building/Roof' });
  rows.push({ id: 'Annex||R9 - VAV-9', building: 'Annex', equipName: 'R9 - VAV-9', category: 'vav', bacnetLocation: '/Test District/Annex/Wing C' });
  return { rows, importedAt: '2026-12-01T00:00:00.000Z', buildings: ['Test Building', 'Annex'] };
}
function reportText() {
  const rows = [];
  PROGRAMS.forEach((p) => rows.push(...F.boxRows(F.LOC_A, p, p === 'R5 - VAV-5' ? { 'Network Point Read Error|BALM': 'Active' } : undefined)));
  return F.csvText(rows);
}

async function main(srv) {
  const dir = TMP.mkTmpDir('equipment-check-page-');
  const file = path.join(dir, 'report1700000000000.csv');
  fs.writeFileSync(file, reportText());
  const backup = seed.buildBackup();
  backup['en_eqmatrix_' + PID] = matrix();
  backup['en_bas_airsource_' + PID] = { links: { 'Test Building||R5 - VAV-5': { source: 'AHU-1', basis: 'confirmed' } } }; // the air handler of the box with the problem
  const S = await lib.openApp('equipment-check-page', REPO, srv.base);
  try {
    P(S).setDefaultTimeout(15000);
    await S.restore(backup);
    await c.enter(S);
    const cdp = await S.ctx.newCDPSession(P(S));
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
    await P(S).setViewportSize({ width: 1366, height: 768 });

    console.log('[sidebar and empty page]');
    check(await P(S).evaluate(() => !!document.querySelector('[data-sidebar-id="equipcheck"]')), 'the sidebar has Equipment Check');
    const before = await P(S).evaluate(() => (window.DB && DB.getQueueDepth ? DB.getQueueDepth() : 0));
    await S.takeWrites(); // the load steps of the site are not this page
    await P(S).click('[data-sidebar-id="equipcheck"]');
    await P(S).waitForSelector('#ec-count');
    await sleep(800);
    const writes = await S.takeWrites();
    check(writes.data.length === 0, 'opening the page writes no client data (' + writes.data.map((w) => w.k).join(',') + ')');
    check((await P(S).evaluate(() => (window.DB && DB.getQueueDepth ? DB.getQueueDepth() : 0))) === before, 'the sync queue did not grow');
    check(/No unit needs a look/.test(await P(S).innerText('#ec-count')), 'before any report: no unit is listed');
    check((await P(S).evaluate(() => document.querySelectorAll('.bt-row[aria-expanded="true"]').length)) === 0, 'the tree is closed on open');
    const nt0 = await P(S).evaluate(() => document.getElementById('ec-notested').querySelector('summary').innerText);
    check(/\(7 units\)/.test(nt0), 'every unit of the matrix is counted as not tested yet: ' + nt0);
    check((await P(S).evaluate(() => document.querySelectorAll('.bt-row, .bastree-row, #ec-tree [data-id]').length)) > 0, 'the tree lists the units');

    console.log('[import a point list report]');
    await P(S).setInputFiles('#ec-file-points', file);
    await P(S).waitForFunction(() => /^[1-9]\d* units? needs?/.test(document.getElementById('ec-count').innerText), null, { timeout: 15000 });
    check(/^1 unit needs a look, in 1 building/.test(await P(S).innerText('#ec-count')), 'the first view says what to do: ' + (await P(S).innerText('#ec-count')));
    check((await P(S).locator('#ec-table tbody tr').count()) === 1 && /Test Building/.test(await P(S).innerText('#ec-table')), 'one row for the one building with a unit to check');
    check((await P(S).locator('#ec-type').count()) === 0, 'no filter on the first view');
    await P(S).click('#ec-table tbody tr');
    check(/R5 - VAV-5/.test(await P(S).innerText('#ec-table')) && !/FAULT|LOOK AT/.test(await P(S).innerText('#ec-problems')), 'a building: one row for each unit, no level tag');
    await P(S).click('#ec-table tbody tr');
    const block = await P(S).innerText('#ec-table');
    check(/network/i.test(block) && /Measured/.test(block) && /It should be/.test(block) && (await P(S).locator('[data-ec-act="open-graph-tab"]').count()) === 1, 'a unit: the problems with measured and should be, and Show the graph');
    check(/Checked so far: 1 of 2 buildings/.test(await P(S).innerText('#ec-status')), 'checked so far: 1 of 2 buildings, in the line at the bottom');
    await P(S).click('#ec-crumb [data-ec-act="clear"]');
    const ntAfter = await P(S).innerText('#ec-notested summary');
    check(/\(6 units\)/.test(ntAfter), 'every unit without a problem stays counted as not tested (7 units - 1 with a problem): ' + ntAfter);

    console.log('[a building with no tested unit]');
    const other = await P(S).evaluate(() => { const b = [...document.getElementById('ec-bld').options].map((o) => o.value).find((v) => v && v !== 'Test Building'); ecSetSelection({ building: b }); return b; });
    check(/^Not checked yet/.test(await P(S).innerText('#ec-count')) && (await P(S).locator('#ec-type').count()) === 0, 'it says not checked yet, never "no problem found": ' + other);
    check(/\(1 unit\)/.test(await P(S).innerText('#ec-notested summary')), 'the list below counts only the units of this building: ' + (await P(S).innerText('#ec-notested summary')));

    console.log('[air handler filter]');
    await P(S).evaluate(() => ecSetSelection({ building: 'Test Building' }));
    check((await P(S).locator('#ec-air').count()) === 1, 'a box has an air handler: the filter "Air handler" is shown next to "Kind of problem"');
    const airOptions = await P(S).evaluate(() => [...document.getElementById('ec-air').options].map((o) => o.textContent));
    check(airOptions.join(',') === 'All,AHU-1,Not known', 'the filter lists the air handlers and Not known: ' + airOptions.join(','));
    await P(S).selectOption('#ec-air', 'AHU-1');
    check(/^1 unit to check/.test(await P(S).innerText('#ec-count')), 'the air handler AHU-1 keeps the box it feeds');
    await P(S).selectOption('#ec-air', '__none');
    check(/No unit matches these filters/.test(await P(S).innerText('#ec-count')), 'Not known drops the box that has an air handler');
    await P(S).selectOption('#ec-air', 'All');

    console.log('[filters]');
    await P(S).evaluate(() => ecSetSelection({ building: 'Annex' }));
    check(/^Not checked yet/.test(await P(S).innerText('#ec-count')) && /Annex/.test(await P(S).innerText('#ec-crumb')), 'the building Annex has no tested unit and the page says what is shown');
    await P(S).click('#ec-crumb [data-ec-act="clear"]');
    check(/1 unit needs/.test(await P(S).innerText('#ec-count')), 'All buildings goes back to the first view');
    await P(S).evaluate(() => ecSetSelection({ building: 'Test Building' }));
    await P(S).selectOption('#ec-type', { label: 'Air Handler' }).catch(() => {});
    const typeOptions = await P(S).evaluate(() => [...document.getElementById('ec-type').options].map((o) => o.value));
    check(typeOptions.length >= 2 && typeOptions[0] === 'All', 'the type filter lists the types that have a problem: ' + typeOptions.join(','));

    console.log('[Graph tab]');
    await P(S).click('#ec-table tbody tr');
    await P(S).click('[data-ec-act="open-graph-tab"]');
    await sleep(200);
    check(await P(S).evaluate(() => document.getElementById('ec-tab-graph').getAttribute('aria-selected') === 'true'), 'Show the graph opens the Graph tab');
    check(/no trend file/.test(await P(S).innerText('#ec-graph')) || (await P(S).locator('#ec-open-graph').count()) === 1, 'the Graph tab says there is no trend file, or offers Open graph');
    await P(S).click('#ec-tab-problems');

    console.log('[clicks show a change within 100 ms]');
    const ms = await P(S).evaluate(() => {
      const time = (fn) => new Promise((res) => { const t0 = performance.now(); fn(); requestAnimationFrame(() => requestAnimationFrame(() => res(Math.round(performance.now() - t0)))); });
      return Promise.all([]).then(async () => ({
        unit: await time(() => ecSetSelection({ building: 'Test Building', area: 'Wing A' })),
        tab: await time(() => document.getElementById('ec-tab-graph').click()),
        tab2: await time(() => document.getElementById('ec-tab-problems').click()),
      }));
    });
    check(ms.unit < 100 && ms.tab < 100 && ms.tab2 < 100, 'click times: ' + JSON.stringify(ms));

    console.log('[layout]');
    for (const [w, h] of [[1920, 930], [1366, 768]]) {
      await P(S).setViewportSize({ width: w, height: h });
      await sleep(250);
      const side = await P(S).evaluate(() => document.documentElement.scrollWidth - innerWidth);
      check(side <= 0, w + 'x' + h + ': no sideways scroll');
      check(!(await P(S).innerText('#view-equipcheck')).includes('Program updated'), w + 'x' + h + ': no "Program updated" text');
    }
    console.log('[the old pages are gone, their names still work]');
    const gone = await P(S).evaluate(() => {
      const ids = () => [...document.querySelectorAll('#sidebarSortable [data-sidebar-id]')].map((x) => x.getAttribute('data-sidebar-id'));
      const before = ids();
      localStorage.setItem('ch_sidebarOrder', JSON.stringify(['trendgraphs', 'vavcheck'].concat(before.slice().reverse()))); // an order saved before part 2 names the old items
      let error = '';
      try { _applySidebarOrder(); } catch (e) { error = String(e); }
      const after = ids();
      localStorage.removeItem('ch_sidebarOrder');
      _applySidebarOrder();
      const open = (id) => { sv(id); const v = document.getElementById('view-equipcheck'); return !!v && v.classList.contains('active'); };
      return { before, after, error, oldViews: !!document.getElementById('view-trendgraphs') || !!document.getElementById('view-vavcheck'), oldItems: before.filter((x) => x === 'trendgraphs' || x === 'vavcheck'), viaTrend: open('trendgraphs'), viaVav: open('vavcheck') };
    });
    check(!gone.error && gone.after.length === gone.before.length, 'a sidebar order saved before part 2 (it names the old items) is read without an error: ' + (gone.error || 'ok'));
    check(gone.oldItems.length === 0 && !gone.oldViews, 'the sidebar has no Trend Graphs and no VAV Check item, and the page has no view of them');
    check(gone.viaTrend && gone.viaVav, 'sv("trendgraphs") and sv("vavcheck") open Equipment Check');
    const errs = S.errors.concat(S.pageErrors);
    check(errs.length === 0, 'no console or page error (' + errs.slice(0, 2).join(' | ') + ')');
  } finally {
    await S.close();
    TMP.rmTmp(dir);
  }
  console.log('[equipment check page] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
}

lib.startServer(REPO).then((srv) => main(srv).catch((e) => { console.log('ERR', e); process.exit(1); }).finally(() => srv.close()));
