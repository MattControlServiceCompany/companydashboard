// tools/test-a36-detailed-report.js - the Detailed style of the ASHRAE 36 Audit Report. SYNTHETIC project, headless bundled Chromium.
// Run: CH_TMP_ROOT=<scratch> node tools/test-a36-detailed-report.js
// Optional: A36_SIMPLE_DUMP=<file> writes the Simple report HTML of the synthetic project (to compare before and after a change);
//   A36_SIMPLE_BASE=<file> fails the run when the Simple HTML differs from that dump.
//   1. Picture list CSV import: columns found by name, rows whose disposition starts "Not used" skipped, a byte order mark is ignored.
//   2. The Report Style radio is in the audit modal (not the proposal modal); Detailed shows the picture folder picker.
//   3. Detailed adds Cover, Executive Summary, Sequences, one chapter per library, Appendix A (Point Inventory) and B (Set Point Review); Per-Building Detail pages are gone.
//   4. A chapter has System Overview, System Descriptions (prose, graphic under its own description) and numbered Findings
//      (Observed with the Guideline 36 section / Impact / Recommendation); a Opportunities Summary precedes the chapters; there is no Issues Log,
//      no per-chapter Recommended Work table, no Issue line, no "This system has N units" sentence (round 3).
//   5. Figures: numbers run 1..N in page order, the pictures are JPEG data: URLs at most 1200 px wide, the caption names the equipment;
//      _a36DetPaneRect finds the equipment graphic pane of a WebCTRL capture (synthetic layout here).
//   6. No price and no hours text in the Detailed chapters.
//   7. Every Detailed page fits the page (no body taller than its box); no table runs past its page.
//   8. No picture folder: the report is complete and has no figures.
//   9. Word: the figure pictures and captions are in the translated document.
//  10. Simple style: no Detailed page and no figure; same HTML as before (see A36_SIMPLE_DUMP).
//  12. Round 4 (2026-11-11): System Overview is one paragraph (no table); description sentences in an engineering voice; the Appendix A sentence once per chapter; "(Figure N)" in the sentence;
//      figure crop (_a36DetCropGraphic), graphic ranks before cited pages, full-width figures, unreadable-size drawings left out; carbon dioxide counts (air handlers = ahu + rtu, zones without monitoring-only units); infrastructure wording.
//  11. D4: a heating hot water plant and a chilled water plant print in Detailed (overview, description, findings, no schedule finding); domestic hot water does not; Simple keeps the stored categories.
'use strict';
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};

(async () => {
  const ctx = await launchBrowser('a36-detailed');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof generateASHRAE36AuditHTML === 'function' && typeof faParsePictureList === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    // ---- synthetic project: two libraries, fake names ----
    const seed = await page.evaluate(async () => {
      const PID = 900001;
      const pts = (extra) => Object.assign({}, extra);
      const ahu = (id, b, name, p) => ({ id, building: b, category: 'ahu', equipName: name, location: '', controllerType: 'Sample Controller', points: p });
      const vav = (id, b, name, p) => ({ id, building: b, category: 'vav', equipName: name, location: '', controllerType: 'Sample Controller', points: p });
      const full = { 'Supply Air Temp': '55.2 °F', 'Return Air Temp': '72.1 °F', 'Duct Static Pressure': '1.1 in H2O', 'Outside Air Temp': '61 °F' };
      const noRat = { 'Supply Air Temp': '56.0 °F', 'Duct Static Pressure': '1.0 in H2O' };
      const zone = { 'Zone Temp': '72.4 °F', 'Zone Cooling Setpoint': '74', 'Zone Heating Setpoint': '70' };
      const rows = [
        ahu('r1', 'Alpha Library', 'AHU-1', pts(Object.assign({}, full, { 'Demand Level': '0.0', 'Heat Source Supply': '167.0' }))),
        ahu('r2', 'Alpha Library', 'AHU-2', pts(noRat)),
        vav('r3', 'Alpha Library', 'VAV-101', pts(zone)),
        vav('r4', 'Alpha Library', 'VAV-102', pts(zone)),
        vav('r5', 'Alpha Library', 'VAV-103', pts({ 'Zone Temp': '71.9 °F' })),
        { id: 'r6', building: 'Alpha Library', category: 'ef', equipName: 'EF-1', location: '', points: { 'Fan Status': 'On' } },
        ahu('r7', 'Beta Library', 'AHU-3', pts(full)),
        vav('r8', 'Beta Library', 'VAV-201', pts(zone)),
      ];
      const occ = (a, b, sm, em) => ({ startMin: sm, stopMin: em, startStr: '', stopStr: '', rawText: 'Unoccupied from 12:00 AM to ' + a + '\nOccupied from ' + a + ' to ' + b + '\nUnoccupied from ' + b + ' to 12:00 AM' });
      rows[2].existingSchedule = occ('6:00 AM', '9:00 PM', 360, 1260);
      rows[3].existingSchedule = occ('7:00 AM', '6:00 PM', 420, 1080);
      rows[7].existingSchedule = { startMin: 0, stopMin: 0, startStr: '0:00', stopStr: '0:00', rawText: 'Occupied from 12:00 AM to 12:00 AM' }; // BAS all-day schedule: start 0, stop 0
      rows[4].existingSchedule = { rawText: 'Unoccupied from 12:00 AM to 12:00 AM' }; // no occupied period: not counted
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: ['Alpha Library', 'Beta Library'] });
      await sset('en_audit_' + PID, {
        findings: [
          { id: 'u1', rowId: 'r1', building: 'Alpha Library', equipment: 'AHU-1', type: 'AHU', issueType: 'Deficiency', issue: 'Fan runs at night', change: 'Add an occupancy schedule', how: '', picture: '', pictureLink: '', notes: '', needsMod: '', measureId: null, hours: 4, cost: 900, status: 'Open', deficiency: true, cscList: false },
        ],
        edits: {},
        evidence: {},
      });
      return PID;
    });

    // ---- 1. picture list CSV ----
    const csv =
      '﻿file,time,library,equipment_or_program,page_shown,cited_in_audit,disposition\n' +
      'syn-1.png,1,Alpha Library,AHU-1,graphic (air handler),Y,Cited in audit\n' +
      'syn-2.png,2,Alpha Library,AHU-1,properties: economizer logic,N,Not cited: control program\n' +
      'syn-3.png,3,Alpha Library,VAV-101,graphic,Y,Cited in audit\n' +
      'syn-4.png,4,Beta Library,AHU-3,graphic,N,Not cited: supporting\n' +
      'syn-5.png,5,Beta Library,AHU-3,graphic,N,Not used: not a library\n';
    const parsed = await page.evaluate((t) => faParsePictureList(t), csv);
    ok(parsed.map && parsed.map.length === 4, 'picture list: 4 rows kept, the "Not used" row skipped (' + (parsed.map ? parsed.map.length : parsed.error) + ')');
    ok(parsed.map && parsed.map[0].file === 'syn-1.png' && parsed.map[0].building === 'Alpha Library' && parsed.map[0].equipName === 'AHU-1' && parsed.map[0].cited === true && parsed.map[1].cited === false, 'picture list: file, building, equipName, cited fields set');
    const bad = await page.evaluate(() => faParsePictureList('a,b\n1,2\n'));
    ok(!!bad.error, 'picture list without the needed columns gives an error');
    await page.evaluate(async ({ PID, map }) => {
      const d = faLoad(PID);
      d.pictureMap = map;
      await faSave(PID, d);
    }, { PID: seed, map: parsed.map });
    ok((await page.evaluate((PID) => faLoad(PID).pictureMap.length, seed)) === 4, 'picture list is stored in en_audit_<pid>.pictureMap');

    // ---- Simple report (also the "unchanged" evidence) ----
    const simple = await page.evaluate((PID) => {
      const data = collectASHRAE36Data(PID, '2026-11-10', null);
      return { html: generateASHRAE36AuditHTML(data, { cover: true, executive: true, costEstimate: true, building: true, setpointReview: true, pointInventory: true }) };
    }, seed);
    if (process.env.A36_SIMPLE_DUMP) fs.writeFileSync(process.env.A36_SIMPLE_DUMP, simple.html);
    if (process.env.A36_SIMPLE_BASE) ok(simple.html === fs.readFileSync(process.env.A36_SIMPLE_BASE, 'utf8'), 'Simple style: the report HTML is byte-identical to the base dump (' + simple.html.length + ' characters)');
    ok(simple.html.length > 1000 && !/data-section="detailedLibrary"/.test(simple.html) && !/Figure \d/.test(simple.html), 'Simple style: no Detailed page, no figure');
    ok(/12:00 AM–12:00 AM/.test(simple.html.replace(/<[^>]+>/g, '')) && !/24 hours/.test(simple.html), 'Simple style: the Setpoint Programming Review keeps its clock times (the 24 hours wording is Detailed only)');

    // ---- 2. modal ----
    const modal = await page.evaluate((PID) => {
      openASHRAE36ReportModal(PID, 'audit');
      const a = { radio: !!document.querySelector('input[name="a36Style"][value="detailed"]'), simpleChecked: document.querySelector('input[name="a36Style"][value="simple"]').checked, boxShown: document.getElementById('a36PictureBox').style.display !== 'none' };
      document.getElementById('ashrae36ReportModal').classList.remove('open');
      openASHRAE36ReportModal(PID, 'proposal');
      a.proposalRadio = !!document.querySelector('input[name="a36Style"]');
      document.getElementById('ashrae36ReportModal').classList.remove('open');
      return a;
    }, seed);
    ok(modal.radio && modal.simpleChecked && !modal.boxShown, 'audit modal: Report Style radio, Simple is the default, picture picker hidden');
    ok(!modal.proposalRadio, 'proposal modal: no Report Style radio');

    // ---- 2b. picture panel: visible only for Detailed; status text for an empty list, the list, and a chosen folder ----
    const panel = await page.evaluate(async (PID) => {
      const q = (id) => document.getElementById(id);
      const vis = () => q('a36PictureBox').style.display !== 'none';
      const pick = (names) => { const dt = new DataTransfer(); names.forEach((n) => dt.items.add(new File(['x'], n, { type: 'image/png' }))); q('a36PictureDir').files = dt.files; q('a36PictureDir').dispatchEvent(new Event('change')); };
      const radio = (v) => { document.querySelector('input[name="a36Style"][value="' + v + '"]').checked = true; _a36StyleChanged(); };
      const out = {};
      const saved = faLoad(PID).pictureMap;
      let d = faLoad(PID); d.pictureMap = []; await faSave(PID, d);
      openASHRAE36ReportModal(PID, 'audit');
      out.simpleHidden = !vis();
      radio('detailed');
      out.shownForDetailed = vis();
      out.title = q('a36PictureBox').textContent.indexOf('Add pictures to the report') >= 0;
      out.btn = q('a36PictureBtn').tagName === 'BUTTON' && q('a36PictureBtn').textContent === 'Choose picture folder' && q('a36PictureDir').type === 'file' && q('a36PictureDir').hasAttribute('webkitdirectory');
      out.emptyNote = q('a36PictureNoList').style.display !== 'none' && q('a36PictureNoList').textContent.indexOf('No picture list yet.') >= 0 && q('a36PictureCsvBtn').textContent === 'Import picture list (CSV)';
      // import the list from the panel, modal stays open
      const csv = 'file,library,equipment_or_program,page_shown,cited_in_audit,disposition\nsyn-1.png,Alpha Library,AHU-1,graphic,Y,Cited\nsyn-2.png,Alpha Library,AHU-1,graphic,N,Not cited\nsyn-3.png,Alpha Library,VAV-101,graphic,Y,Cited\nsyn-4.png,Beta Library,AHU-3,graphic,N,Not cited\n';
      const dt = new DataTransfer(); dt.items.add(new File([csv], 'list.csv', { type: 'text/csv' }));
      q('a36PictureCsv').files = dt.files;
      q('a36PictureCsv').dispatchEvent(new Event('change'));
      // The import MERGES (backlog 1637eac4): a summary opens first, "Add 4 pictures" saves; each new picture waits for a look and stays out of the report.
      for (let i = 0; i < 50 && !document.getElementById('fa-pic-import'); i++) await new Promise((r) => setTimeout(r, 100));
      out.summary = document.getElementById('fa-pic-import') ? document.getElementById('fa-pic-import').innerText.replace(/\s+/g, ' ') : '';
      document.querySelector('#fa-pic-import [data-fa-import-add]').click();
      for (let i = 0; i < 50 && q('a36PictureStatus').textContent === ''; i++) await new Promise((r) => setTimeout(r, 100));
      out.waitingStatus = q('a36PictureStatus').textContent;
      out.reportListWhileWaiting = faReportPictureMap(PID).map.length;
      // A person looks at them: the check mark goes (what the Checklist "Right" button does).
      await faUpdate(PID, (rec) => { rec.pictureMap = rec.pictureMap.map((e) => { const c = Object.assign({}, e); delete c.check; return c; }); });
      _a36PictureStatus();
      out.afterImport = q('a36PictureStatus').textContent;
      out.noteGone = q('a36PictureNoList').style.display === 'none';
      out.modalOpen = document.getElementById('ashrae36ReportModal').classList.contains('open');
      pick(['syn-1.png', 'syn-3.png', 'other.png']);
      out.found = q('a36PictureStatus').textContent;
      pick(['other.png']);
      out.none = q('a36PictureStatus').textContent;
      radio('simple');
      out.hiddenAgain = !vis();
      document.getElementById('ashrae36ReportModal').classList.remove('open');
      d = faLoad(PID); d.pictureMap = saved; await faSave(PID, d);
      return out;
    }, seed);
    ok(panel.simpleHidden && panel.shownForDetailed && panel.hiddenAgain, 'picture panel: hidden for Simple, shown for Detailed, hidden again for Simple');
    ok(panel.title && panel.btn, 'picture panel: titled "Add pictures to the report", real button "Choose picture folder" for the folder input');
    ok(panel.emptyNote, 'empty list: panel says "No picture list yet." with an Import picture list (CSV) button');
    ok(/New: 4\./.test(panel.summary) && /Add 4 pictures/.test(panel.summary), 'import from the panel: a summary first (' + panel.summary.slice(0, 120) + ')');
    ok(/4 pictures wait for your look and are left out of the report/.test(panel.waitingStatus) && panel.reportListWhileWaiting === 0, 'import from the panel: the 4 new pictures wait for a look and are not in the report list (' + panel.waitingStatus + ')');
    ok(panel.afterImport === '4 pictures in the picture list' && panel.noteGone && panel.modalOpen, 'import from the panel: status "' + panel.afterImport + '", modal still open');
    ok(panel.found === '2 of 4 pictures found in the folder', 'folder chosen: "' + panel.found + '"');
    ok(panel.none === 'No listed pictures found in this folder', 'no match: "' + panel.none + '"');

    // ---- make Detailed through the modal, with a picture folder ----
    async function makeDetailed(withFolder) {
      // The saved pictures of an earlier run (app/picture-folder.js, IndexedDB) must not leak into a run with no folder.
      await page.evaluate(
        () =>
          new Promise((res) => {
            _pictureFolderState = {};
            const q = indexedDB.deleteDatabase('ch-picture-folder');
            q.onsuccess = q.onerror = q.onblocked = () => res();
          }),
      );
      return page.evaluate(
        async ({ PID, withFolder }) => {
          openASHRAE36ReportModal(PID, 'audit');
          const det = document.querySelector('input[name="a36Style"][value="detailed"]');
          det.checked = true;
          _a36StyleChanged();
          const shown = document.getElementById('a36PictureBox').style.display !== 'none';
          if (withFolder) {
            const dt = new DataTransfer();
            const mk = (name, w, h, color) => {
              const cv = document.createElement('canvas');
              cv.width = w;
              cv.height = h;
              const c = cv.getContext('2d');
              c.fillStyle = color;
              c.fillRect(0, 0, w, h);
              c.fillStyle = '#fff';
              c.font = '80px sans-serif';
              c.fillText(name, 40, h / 2);
              // readout text all over the graphic (a graphic with almost no lit area is not printed)
              c.font = '16px sans-serif';
              for (let yy = 20; yy < h; yy += 30) for (let xx = 20; xx < w - 100; xx += 90) c.fillText('Value ' + ((xx + yy) % 97), xx, yy);
              return new Promise((res) => cv.toBlob((b) => res(new File([b], name, { type: 'image/png' })), 'image/png'));
            };
            dt.items.add(await mk('syn-1.png', 1000, 560, '#123'));
            dt.items.add(await mk('syn-2.png', 700, 480, '#231'));
            dt.items.add(await mk('syn-3.png', 800, 600, '#312'));
            dt.items.add(await mk('syn-4.png', 800, 600, '#222'));
            dt.items.add(await mk('syn-5.png', 800, 600, '#888'));
            // item 7: a synthetic front photo of Alpha Library (wider than the slot, so it is cropped from the centre)
            const photoCanvas = document.createElement('canvas');
            photoCanvas.width = 1600;
            photoCanvas.height = 900;
            const photoCx = photoCanvas.getContext('2d');
            photoCx.fillStyle = '#4a7';
            photoCx.fillRect(0, 0, 1600, 900);
            photoCx.fillStyle = '#c33';
            photoCx.fillRect(700, 300, 200, 300);
            const photoBlob = await new Promise((res) => photoCanvas.toBlob(res, 'image/jpeg', 0.9));
            dt.items.add(new File([photoBlob], 'alpha library - FRONT.JPG', { type: 'image/jpeg' }));
            document.getElementById('a36PictureDir').files = dt.files;
          }
          generateASHRAE36Preview();
          for (let i = 0; i < 100 && !document.querySelector('#reportPages .rpt-page'); i++) await new Promise((r) => setTimeout(r, 100));
          await new Promise((r) => setTimeout(r, 300));
          const pages = Array.from(document.querySelectorAll('#reportPages .rpt-page'));
          const sections = pages.map((p) => p.getAttribute('data-section'));
          const imgs = Array.from(document.querySelectorAll('#reportPages .rpt-page[data-section="detailedLibrary"] img[alt^="Figure"]'));
          const figs = imgs.map((im) => im.parentElement.textContent.trim());
          const imgInfo = await Promise.all(imgs.map((im) => new Promise((res) => { const t = new Image(); t.onload = () => res({ src: im.src.slice(0, 22), w: t.naturalWidth }); t.onerror = () => res({ src: 'err', w: 0 }); t.src = im.src; })));
          const photos = Array.from(document.querySelectorAll('#reportPages img[alt^="Photo of"]')).map((im) => {
            const r = im.getBoundingClientRect();
            const body = im.closest('.rpt-body');
            const firstEl = body && body.children[0];
            const next = im.parentElement && im.parentElement.previousElementSibling;
            return { alt: im.alt, w: Math.round(r.width), h: Math.round(r.height), afterTitle: !!next && next.tagName === 'H1', firstIsTitle: !!firstEl && firstEl.tagName === 'H1' };
          });
          const libText = pages.filter((p) => p.getAttribute('data-section') === 'detailedLibrary').map((p) => p.textContent).join('\n');
          const fit = pages.filter((p) => p.querySelector('.rpt-body')).map((p, i) => {
            const body = p.querySelector('.rpt-body');
            const foot = p.querySelector('.rpt-pg-footer');
            const bb = body.getBoundingClientRect();
            let maxBottom = 0;
            body.querySelectorAll('*').forEach((e) => { const b = e.getBoundingClientRect(); if (b.height > 0) maxBottom = Math.max(maxBottom, b.bottom); });
            return { i: i + 1, section: p.getAttribute('data-section'), over: Math.round(maxBottom - bb.bottom), scrollOver: body.scrollHeight - body.clientHeight, footGap: foot ? Math.round(foot.getBoundingClientRect().top - maxBottom) : null };
          });
          const order = [];
          let mark = '';
          pages.filter((p) => p.getAttribute('data-section') === 'detailedLibrary').forEach((p) => {
            p.querySelectorAll('p, div, img').forEach((e) => {
              if (e.tagName === 'IMG') {
                if (e.alt && /^Figure/.test(e.alt)) order.push(mark);
                return;
              }
              if (e.querySelector('p, div, img')) return;
              const tx = e.textContent.trim();
              let m = /Figure (\d+) shows /.exec(tx);
              if (m) mark = 'desc:' + m[1];
              m = /^\d+\. (.*)$/.exec(tx);
              if (m) mark = 'find:' + (/economizer/i.test(m[1]) ? 'Economizer' : m[1]);
            });
          });
          let inOverview = false;
          let tableInOverview = false;
          pages.filter((p) => p.getAttribute('data-section') === 'detailedLibrary').forEach((p) => {
            p.querySelectorAll('h2, table').forEach((e) => {
              if (e.tagName === 'H2') inOverview = /System Overview/.test(e.textContent);
              else if (inOverview) tableInOverview = true;
            });
          });
          const joins = [];
          pages.filter((p) => p.getAttribute('data-section') === 'detailedLibrary').forEach((p) => {
            p.querySelectorAll('p').forEach((e) => {
              if (/[a-z0-9°%)]\.[A-Z]/.test(e.textContent)) joins.push(e.textContent.slice(0, 80));
            });
          });
          const overviewNoTable = !tableInOverview && /System Overview/.test(pages.map((p) => p.textContent).join('\n'));
          const text = pages.map((p) => p.textContent).join('\n');
          const hasOverlay = document.getElementById('reportOverlay').style.display;
          return { shown, photos, order, joins, overviewNoTable, sections, imgInfo, figs, libText, fit, text, hasOverlay, html: document.getElementById('reportPages').innerHTML.length };
        },
        { PID: seed, withFolder },
      );
    }

    const det = await makeDetailed(true);
    if (process.env.A36_DET_DUMP) fs.writeFileSync(process.env.A36_DET_DUMP, det.text + '\n=====LIB=====\n' + det.libText + '\n' + JSON.stringify(det.figs, null, 1));
    ok(det.shown, 'choosing Detailed shows the picture folder picker');
    const s = det.sections.filter((k) => k !== 'toc'); // the contents page (page 2, backlog 70ecb5c4) is no section of the report
    const firstLib = s.indexOf('detailedLibrary');
    // Matt 2026-11-18: the Building Readiness table (section key costEstimate) is the first page after the Executive Summary, before the library chapters; the scores and the Control Sequences stay at the back
    const lastExec = s.lastIndexOf('executive');
    ok(s[0] === 'cover' && s.indexOf('executive') === 1 && s[lastExec + 1] === 'costEstimate' && firstLib > lastExec + 1 && s.indexOf('detailedSummary') > s.lastIndexOf('detailedLibrary') && s.indexOf('costEstimate', s.lastIndexOf('detailedSummary')) > s.lastIndexOf('detailedSummary'), 'item 1 order: cover, executive summary, readiness, library chapters, then the control sequences (' + s.join(',') + ')');
    ok(s.indexOf('building') < 0, 'Detailed has no Per-Building Detail pages');
    ok(s.filter((x) => x === 'detailedLibrary').length >= 2, 'at least one chapter page per library (' + s.filter((x) => x === 'detailedLibrary').length + ' chapter pages)');
    ok(s.indexOf('detailedSummary') > s.lastIndexOf('detailedLibrary'), 'the Opportunities Summary comes after the chapters (Matt, 2026-11-11)');
    ok(s.indexOf('pointInventory') < 0 && s.indexOf('detailedAppendixA') < 0 && !/Point Inventory|Points by Equipment Type|Glossary|Appendix B/.test(det.text), 'the Detailed report has no Point Inventory, no Points by Equipment Type, no Glossary and no Appendix B');
    ok(/Fan runs at night/.test(det.text), 'the deficiency of the Facility Audit tab is a finding');
    ok(!/Issues Log|Appendix A: Deficiency List|Appendix B|Appendix C/.test(det.text), 'N2: no Issues Log, no Appendix B, no Appendix C');
    ok(s.indexOf('setpointReview') > s.lastIndexOf('detailedLibrary') && /Appendix A\. Setpoint Programming Review/.test(det.text), 'Appendix A (the setpoint review) prints last when zone setpoint data exists (Detailed turns the review on by itself)');
    const t = det.libText;
    [/\d+\. Alpha Library/.exec(t) && /\d+\. Alpha Library/.exec(t)[0], /\d+\.1 System Overview/.exec(t) && /\d+\.1 System Overview/.exec(t)[0], /\d+\.2 System Descriptions/.exec(t) && /\d+\.2 System Descriptions/.exec(t)[0], /\d+\.3 Opportunities/.exec(t) && /\d+\.3 Opportunities/.exec(t)[0]].forEach((x) => ok(t.indexOf(x) >= 0, 'chapters contain "' + x + '"'));
    ok(/\.3 Opportunities\s*1\. [A-Z]/.test(t) && !/\d+\.\d+\.\d+ [A-Z]/.test(t) && !/Missing:/.test(t), 'chapter findings are numbered 1. 2. 3. under the N.3 heading, with no repeating Missing line (Matt 2026-11-18)');
    ok(!/Recommended Work/.test(t), 'cut 1: no per-chapter Recommended Work table');
    ok(!/\bIssue\./.test(t) && !/\bObserved\b|\bRecommendation\b|is not fully in place/.test(t) && !/ASHRAE 36, Section/.test(t), 'cut 2: no Issue line, no Observed or Recommendation label; no ASHRAE 36 section citation in the base report');
    // Round 1 (2026-11-14): wording rules of the Detailed report, on the final text. SYNTHETIC project.
    ok(!/Guideline 36|outside air|set point|§|Cfm/.test(t), 'round 1: no "Guideline 36", "outside air", "set point", section sign or "Cfm" in the Detailed text');
    ok(!/Report date/.test(det.text) && !/Glossary|Share Mapped|Points by Equipment Type/.test(det.text) && !/ASHRAE Coverage|none are discarded|prioritized list/.test(det.text), 'cover has no Report date line; no Glossary page, no Share Mapped column; the old promise and wording are gone');
    ok(!/This system has/.test(t), 'cut 3: no "This system has N units" sentence (the System Overview table lists the units)');
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(/The BAS of Alpha Library includes [^.]*two AHUs \(AHU‑1, AHU‑2\)/.test(t) && !/The BAS of Alpha Library controls/.test(t) && !/is served by/.test(t), 'System Overview (a paragraph): names and counts the 2 AHUs the BAS of Alpha Library includes (Matt 2026-11-18: the audit sees the system, not the building)');
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(/The BAS of Beta Library includes one AHU \(AHU‑3\)/.test(t) && !/The BAS of Beta Library controls/.test(t) && /three VAV terminal units/.test(t) && !/Total\s*6/.test(t), 'System Overview: one unit is named, more than 3 are counted only, no Total line');
    ok(det.overviewNoTable === true, 'item 1: the System Overview has no <table> (the Opportunities Summary keeps its table)');
    ok(/Building automation controller: Sample Controller \(five of six units\)/.test(t), 'BAS controller line from the rows (five of six units, words for one to nine in Alpha Library: the exhaust fan row has none)');
    ok(!/\bmonitors\b|by command|by an enable command|positioned by|set by a speed command|showed:|55\.2°F/.test(t), 'a: System Descriptions: no "monitors" list, no "by command", no reading (55.2°F), no "showed:" list');
    // no description holds a reading of the audit time, a time stamp, or a note about the data source
    const descs = await page.evaluate((PID) => {
      const d = collectASHRAE36Data(PID, '2026-11-10', null);
      const ctx = _a36DetContext(d);
      const out = [];
      ctx.model.libs.forEach((m) =>
        m.groups.forEach((g) => {
          const vals = [];
          g.units.forEach((eq) => {
            const rd = _a36DetUnitReadings(eq, ctx.rowsById);
            Object.keys(rd).forEach((k) => {
              if (A36_DET_PARAM_KEYS.indexOf(k) < 0 && !/sp$/i.test(k)) vals.push(rd[k]);
            });
          });
          out.push({ label: g.label, text: _a36DetDescriptionParas(g, ctx, 1).join(' '), vals });
        }),
      );
      return out;
    }, seed);
    const dtext = descs.map((x) => x.text).join(' ');
    ok(descs.length > 0 && !/at the time of the audit|\bread\b|point export|graphics were saved|\(Normal\)|readings below|can differ/i.test(dtext), 'a: no description says "at the time of the audit", "read", "point export", "graphics were saved" or "(Normal)": ' + dtext.slice(0, 300));
    ok(descs.every((x) => x.vals.every((v) => x.text.indexOf(v) === -1)) && descs.some((x) => x.vals.length > 0), 'a: no reading value of a unit appears in its group description (' + descs.reduce((n, x) => n + x.vals.length, 0) + ' readings checked)');
    ok(!/The point readings in this chapter|graphics were saved/.test(t), 'a: the chapter has no time or provenance paragraph');
    ok(!/provides [^.]*, [^.]*, /.test(t), 'a: no "the building automation system provides A, B, C" inventory sentence');
    ok(!/Every point of this equipment/.test(t) && !/Appendix A lists every building automation point reviewed for each system\./.test(t), 'item 3: no "Every point of this equipment" sentence; the Appendix A sentence is not repeated in the chapters (2026-11-11: report length)');
    ok(det.joins.length === 0, 'item 2: no missing space after a full stop inside a paragraph of the chapters: ' + det.joins.join(' | '));
    ok(!/\d ?F\b/.test(t.replace(/°F/g, '')), 'D2: no temperature prints as "<n> F" (every temperature has °F)');
    ok(!/\d{1,2}:\d{2}\s?[AP]M/.test(dtext) && !/The occupied schedule is/.test(t), 'System Descriptions: no schedule time and no "The occupied schedule is" sentence in any description (Matt, 2026-11-17: a schedule is a setting of one day)');
    ok(!/Rather than|instead of the automatic adjustment|is not fixed:|rather than keeping|share the operating hours|which is how|use less energy|so that the pumps|locked out, which means|which is the boiler|relative humidity, which|freeze stat, which|which is the air pressure|which is the pressure difference|which is called/.test(dtext), 'no description uses a banned phrase (contrast framing, a reason for a standard practice, a definition of a common term)');
    ok(!/occupied schedule \((?!Figure)/.test(dtext) && !/occupied schedule is/i.test(dtext), 'no description prints an occupied schedule time or bracket (a unit follows the schedule; the times are settings of one day)');
    ok(!/24 hours|12:00 AM-12:00 AM/.test(dtext), 'D8: an all-day schedule prints no time and no "24 hours" in a description');
    ok(/Beta Library[\s\S]{0,40}24 hours/.test(det.text.slice(det.text.indexOf('Appendix A. Setpoint Programming Review'))), 'D8: Appendix A prints the all-day schedule of Beta Library as "24 hours" (no weekday label over a one-day file)');
    ok(!/Demand Level|Air Source Mode|Outdoor Air Dewpoint/.test(t), 'a: points with no control meaning (Demand Level, Air Source Mode, Dewpoint) are not named in the body');
    const rv = await page.evaluate(() => ['Supply Air Temperature|55.2', 'Airflow Setpoint|580.0', 'Air Source Mode|2.0', 'Duct Static Pressure|1.1 in H2O', 'Fan Status|On', 'Zone Status|?'].map((x) => String(_a36DetReadingValue(x.split('|')[0], x.split('|')[1]))));
    ok(rv.join(' / ') === '55.2°F / null / null / 1.1 in. w.c. / On / null', 'reading rule: temperature gets °F; bare airflow set point and mode codes dropped; units and words kept (' + rv.join(' / ') + ')');
    const u = await page.evaluate(() => ({
      rd: [['Mixed Air Temperature', '72.3 F'], ['Zone Air Temperature', '69.7 °F'], ['Outdoor Air Temperature', '64.5°F'], ['Heating Valve', '0.0 %'], ['CO2', '574.8 ppm'], ['Zone Temp', '70']].map((x) => _a36DetReadingValue(x[0], x[1])),
      names: ['Adult Area | VAV-1-21', 'Meeting Room 009| VRF-02', 'VRF Condenser| HP-1', 'AHU-1 - EAST', '| X', ''].map(_a36DetEquipName),
      norm: _a36DetNorm('Hot Water System -  EAST') === _a36DetNorm(' hot water system - east '),
      cap: [_a36DetCaptionPage('properties: control program tab, top (control program ata29_ddzs_ds_east)'), _a36DetCaptionPage('schedules: view all'), _a36DetCaptionPage('graphic (VAV box)')],
      sched: [_a36DetScheduleBlock('12:00 AM-12:00 AM'), _a36DetScheduleBlock('6:00 AM-9:00 PM')],
    }));
    ok(u.rd.join(' / ') === '72.3°F / 69.7°F / 64.5°F / 0.0% / 575 ppm / 70°F', 'D2: one reading formatter: ' + u.rd.join(' / '));
    ok(u.names.join(' / ') === 'VAV-1-21 (Adult Area) / VRF-02 (Meeting Room 009) / HP-1 (VRF Condenser) / AHU-1 - EAST / | X / ', 'D3: "Room | TAG" prints as "TAG (Room)": ' + u.names.join(' / '));
    ok(u.norm, 'D5: picture names match with case and runs of spaces ignored');
    ok(u.cap.join(' / ') === 'Properties / Schedules / Graphic', 'D11: a caption prints only the page type word (no description of the picture), first letter capital: ' + u.cap.join(' / '));
    ok(u.sched.join(' / ') === '24 hours / 6:00 AM-9:00 PM', 'D8: schedule block helper');
    const n2 = await page.evaluate(() => [['Supply Air Temperature', '117.5625 F'], ['Fan Current', '0.0625 A'], ['Damper', '49.375%'], ['CO2', '513.1875 ppm'], ['Humidity', '60.9375 %rh'], ['Zone Temp', '68.4375'], ['Count', '12 units'], ['Building Static Pressure', '-0.004 in H2O'], ['Valve', '0.0 %'], ['Duct Static', '1.1 in H2O']].map((x) => _a36DetReadingValue(x[0], x[1])));
    ok(n2.join(' / ') === '117.6°F / 0.06 A / 49.4% / 513 ppm / 60.9% / 68.4°F / 12 units / 0.00 in. w.c. / 0.0% / 1.1 in. w.c.', 'N2/N4: 1 decimal from 1 up, 2 below 1, never more than the source, no negative zero; %rh prints "%": ' + n2.join(' / '));
    ok(!/\)s\b|Airs\b|Resets\b/.test(t) && !/\| ?(VAV|AHU|FPB|VRF)/.test(t), 'D1/D3: no double plural ("(Zone Terminals)s"), no raw "Room | TAG" name in the chapters');
    ok(!/\$|\bhours?\b|\bprice\b|\bcosts?\b/i.test(t.replace(/24 hours/g, '')), 'no price, no hours, no cost text in the Detailed chapters');
    ok(!/metered kW|Next Steps/i.test(t), 'no "metered kW", no Next Steps');

    // figures
    const nums = (det.figs.join('\n').match(/Figure (\d+):/g) || []).map((x) => parseInt(x.replace(/\D/g, ''), 10));
    ok(nums.length === 4 && nums.every((v, i) => v === i + 1), 'figure numbers run 1..N in page order (' + nums.join(',') + ')');
    ok(det.imgInfo.length === 4 && det.imgInfo.every((i) => i.src === 'data:image/jpeg;base64,'.slice(0, 22) && i.w > 0 && i.w <= 1200), 'figures are JPEG data: URLs at most 1200 px wide (' + det.imgInfo.map((i) => i.w).join(',') + ')');
    ok(det.figs.some((f) => /Figure \d+: Alpha Library, AHU‑1, Graphic$/.test(f)), 'caption names the building, the equipment and the page type (Matt 2026-11-18)');
    ok(!/syn-5/.test(det.text) && det.figs.length === 4, 'the skipped "Not used" picture is not used');
    // the graphic of a unit sits directly under its own description; a finding figure sits directly under its own finding
    ok(det.order.join('|') === 'desc:1|desc:2|find:Economizer|desc:4', 'every figure is directly under its own description or finding: ' + det.order.join('|'));
    ok(/Figure 3: Economizer: Alpha Library, AHU\u20111, Properties(\n|$)/.test(det.figs.join('\n')), 'the finding figure caption names the condition: ' + det.figs.join(' / '));
    ok(/Figure 1 shows the BAS graphic of AHU‑1\./.test(t) && !/\(Figure \d+\)/.test(t), 'the text introduces the figure with a sentence that says what it shows (Matt 2026-11-18), no bracket citation');
    ok(!/Pictures?: Figure/.test(t), 'no "Pictures: Figure" list under the findings');
    ok(!/\(1 of 1 unit\)/.test(t) && !/\((\d+) of \1 units\)/.test(t.replace(/Building automation controller[^\n]*/g, '')), 'D6: no "(N of N units)" noise in the text');

    // Findings: numbered across the report, each from the same data as Simple; Impact from the one sequence text
    const fm = await page.evaluate((PID) => {
      const d = collectASHRAE36Data(PID, '2026-11-10', null);
      const m = _a36DetContext(d).model;
      const seqFind = m.findings.filter((f) => f.kind === 'seq');
      return {
        n: m.findings.map((f) => f.n).join(','),
        noImpactSeq: seqFind.filter((f) => f.impact).map((f) => f.key),
        sameImpact: seqFind.every((f) => !f.impact),
        attrs: Array.from(new Set(m.findings.map((f) => f.effect))).sort().join(','),
        count: m.findings.length,
        scoped: _a36ScopedCatalogRows(d).filter((r) => (r.phase === 1 && !r.ioOnly) || (r.phase === 2 && r.seqKey)).length,
      };
    }, seed);
    ok(fm.count >= 10 && fm.n.split(',').every((x) => /^\d+$/.test(x) && +x >= 1) && (function (ns) { const u = Array.from(new Set(ns)).sort((a, b) => a - b); return u.every((v, i) => v === i + 1); })(fm.n.split(',').map(Number)), 'findings carry their opportunity type number 1..N with no gap (' + fm.count + ' findings): ' + fm.n);
    ok(fm.sameImpact && fm.noImpactSeq.length === 0, 'a sequence finding has no Impact line (what a sequence does is printed once, in Control Sequences); sequences that still have one: ' + (fm.noImpactSeq.join(',') || 'none'));
    const planText = await page.evaluate(() => Object.keys(ASHRAE36_SEQUENCE_PLAIN).map((k) => ASHRAE36_SEQUENCE_PLAIN[k]));
    const sumText = await page.evaluate(() => Array.from(document.querySelectorAll('#reportPages .rpt-page[data-section="detailedSummary"]')).map((p) => p.textContent).join('\n'));
    ok(planText.every((x) => sumText.indexOf(x) === -1), 'report length: the Opportunities Summary holds no sequence description (the text of Control Sequences is not copied into it)');
    ok(planText.every((x) => det.libText.indexOf(x) === -1), 'report length: no chapter holds a sequence description either (Impact lines of sequence findings are gone)');
    ok(!/What each sequence does is described|Control Sequences\./.test(sumText), 'the Opportunities Summary has no note above the table about where the sequences are described');
    ok(fm.attrs.length > 0 && !/Energy use|Equipment control/.test(fm.attrs), 'item 2: Effect is the short phrase of how the fix helps, never "Energy use" or "Equipment control" (Matt 2026-11-22 3f54bb50) (' + fm.attrs + ')');
    const sum = await page.evaluate(() => Array.from(document.querySelectorAll('#reportPages .rpt-page[data-section="detailedSummary"] table')).map((tb) => Array.from(tb.querySelectorAll('th')).map((x) => x.textContent.trim()).join('|') + '#' + tb.querySelectorAll('tbody tr, tr').length));
    ok(sum.length >= 1 && /^No\.\|Library\|System\|Opportunity\|Type#/.test(sum[0]), 'item 2: Opportunities Summary table: No. | Library | System | Opportunity | Type (' + sum[0] + ')');
    ok(!/Next Steps/i.test(det.text), 'chapters carry no Next Steps text');
    const pr = await page.evaluate(() => {
      const w = 1728, h = 874;
      const px = (x, y) => {
        if (y >= h - 40) return 0; // taskbar
        if (y < 47) return 30; // dark header
        if (x < 290) return 255; // logo panel, tree, splitter
        if (x === w - 14) return 180; // scroll bar border
        if (x > w - 14) return 255; // scroll bar
        if (y >= h - 52 && y < h - 40) return 255; // horizontal scroll bar run
        return 128; // pane
      };
      return { r: _a36DetPaneRect(w, h, px), none: _a36DetPaneRect(w, h, () => 128) };
    });
    ok(pr.r && pr.r.y === 47 && pr.r.x >= 290 && pr.r.x < 320 && pr.r.x + pr.r.w === 1728 - 14 && pr.r.y + pr.r.h === 820 && pr.none === null, '_a36DetPaneRect: finds the pane of a WebCTRL layout (' + JSON.stringify(pr.r) + ') and returns null for a picture that is not one');

    // fit
    const bad2 = det.fit.filter((f) => f.over > 1 || f.scrollOver > 1);
    ok(bad2.length === 0, 'every page body fits its box' + (bad2.length ? ': ' + JSON.stringify(bad2) : ''));
    const near = det.fit.filter((f) => f.footGap !== null && f.footGap < 0 && (f.section === 'detailedLibrary' || f.section === 'detailedAppendixA'));
    ok(near.length === 0, 'chapter and appendix text stays above the footer' + (near.length ? ': ' + JSON.stringify(near) : ''));
    const appB = det.fit.filter((f) => f.section === 'setpointReview');
    ok(appB.every((f) => f.over <= 1 && f.scrollOver <= 1), 'Appendix A pages fit with the added heading' + JSON.stringify(appB));

    // ---- 8b. Layout round (2026-11-11): items 1 to 8 ----
    const lay = await page.evaluate(() => {
      const pages = Array.from(document.querySelectorAll('#reportPages .rpt-page'));
      const h1s = [];
      pages.forEach((p, pi) => {
        const body = p.querySelector('.rpt-body');
        if (!body) return;
        body.querySelectorAll('h1').forEach((h) => h1s.push({ page: pi, text: h.textContent.trim(), first: body.children[0] === h || (!!body.children[0] && body.children[0].firstElementChild === h), size: parseFloat(getComputedStyle(h).fontSize) }));
      });
      const sumRows = Array.from(document.querySelectorAll('#reportPages .rpt-page[data-section="detailedSummary"] tbody tr')).map((tr) => Array.from(tr.children).map((c) => c.textContent.trim()));
      const execBold = Array.from(document.querySelectorAll('#reportPages .rpt-page[data-section="executive"] div, #reportPages .rpt-page[data-section="executive"] p')).filter((e) => !e.querySelector('div, p') && /^(600|700)$/.test(getComputedStyle(e).fontWeight)).map((e) => e.textContent.trim());
      const execPage = pages.find((p) => p.getAttribute('data-section') === 'executive' && /Executive Summary/.test(p.textContent));
      const appA = pages.filter((p) => p.getAttribute('data-section') === 'detailedAppendixA');
      const pointHeads = appA.flatMap((p) => Array.from(p.querySelectorAll('table')).map((tb) => Array.from(tb.querySelectorAll('th')).map((x) => x.textContent.trim()).join('|')));
      const spText = pages.filter((p) => p.getAttribute('data-section') === 'setpointReview').map((p) => p.textContent).join('\n');
      const fill = execPage ? (() => { const b = execPage.querySelector('.rpt-body'); let mb = 0; b.querySelectorAll('*').forEach((e) => { const r = e.getBoundingClientRect(); if (r.height > 0) mb = Math.max(mb, r.bottom); }); return (mb - b.getBoundingClientRect().top) / b.getBoundingClientRect().height; })() : null;
      const fl = (names) => names.map((n) => ({ name: n }));
      const pick = (names, lib, all) => { const r = _a36DetLibraryPhotoFile(fl(names), lib, all || [lib]); return r ? r.name : null; };
      return {
        h1s, sumRows, execBold, execPageFill: fill, pointHeads, spText,
        cite: { g: _a36DetFigureSentence(2, 'EF-1', 'Graphic'), p: _a36DetFigureSentence(3, 'AHU-1', 'Properties') },
        photoNames: [
          pick(['Alpha Library - Front.jpg'], 'Alpha Library'),
          pick(['alpha library - front.JPEG'], 'Alpha Library'),
          pick(['Alpha Library - front view.png'], 'Alpha Library'),
          pick(['Alpha Library Frontier.jpg'], 'Alpha Library'),
          pick(['Alpha Library - Back.jpg'], 'Alpha Library'),
          pick(['Alpha Library - Front.gif'], 'Alpha Library'),
          pick(['Alpha Libraryx - Front.jpg'], 'Alpha Library'),
          pick(['Alpha Library 2 - Front.jpg', 'Alpha Library - Front.jpg'], 'Alpha Library'),
          pick(['Alpha Library East - Front.jpg'], 'Alpha Library', ['Alpha Library', 'Alpha Library East']),
          pick(['Alpha Library East - Front.jpg'], 'Alpha Library East', ['Alpha Library', 'Alpha Library East']),
        ],
      };
    });
    const titles = lay.h1s.map((x) => x.text);
    const numbered = lay.h1s.filter((x) => /^\d+\. /.test(x.text));
    const numbers = numbered.map((x) => parseInt(x.text, 10));
    ok(numbers[0] === 1 && numbers.every((v, i) => i === 0 || v >= numbers[i - 1]), 'item 1: top-level sections are numbered 1.. in order (' + titles.join(' / ') + ')');
    ok(/^1\. Executive Summary/.test(titles[0]) && /^2\. (Building|Library) Readiness/.test(titles[1]) && /^3\. Alpha Library/.test(titles[2]), 'item 1: "1. Executive Summary" comes first, then "2. Building Readiness", then the library chapters (' + titles.slice(0, 3).join(' / ') + ')');
    ok(titles.filter((x) => /(Building|Library) Readiness/.test(x)).length === 1, 'item 1: the Building Readiness table prints once, at the front (' + titles.filter((x) => /(Building|Library) Readiness/.test(x)).join(' / ') + ')');
    const libTitles = titles.filter((x) => /^\d+\. (Alpha|Beta) Library$/.test(x));
    ok(libTitles.length === 2 && parseInt(libTitles[0], 10) === 3 && parseInt(libTitles[1], 10) === 4, 'item 1: each library is one numbered section starting at 3, after the Building Readiness (' + libTitles.join(' / ') + ')');
    const seqIdx = titles.findIndex((x) => /Control Sequences/.test(x));
    const sumIdx = titles.findIndex((x) => /Opportunities Summary/.test(x));
    ok(sumIdx > titles.indexOf(libTitles[1]) && /^5\. Opportunities Summary/.test(titles[sumIdx]) && seqIdx > sumIdx && /^6\. Control Sequences/.test(titles[seqIdx]) && !titles.some((x) => /ASHRAE 36 Readiness/.test(x)), 'item 1: the Opportunities Summary (5) follows the library sections; Control Sequences (6) follows it; no ASHRAE 36 Readiness page (Matt 2026-11-18) ('+ titles[sumIdx] + ' / ' + titles[seqIdx] + ')');
    ok(titles.some((x) => /^Appendix A\. Setpoint Programming Review/.test(x)) && !titles.some((x) => /^Appendix [B-Z]|Glossary|Points by Equipment Type|Point Inventory/.test(x)), 'item 1: the setpoint review is Appendix A with a large title; no Glossary, no other appendix (' + titles.filter((x) => /^Appendix/.test(x)).join(' / ') + ')');
    ok(lay.h1s.every((x) => x.first && x.size >= 21 && x.size <= 22), 'item 1: every section title, each library chapter included, is the first element of its page (Matt 2026-11-11) and 16 pt (21.34 px) (' + lay.h1s.filter((x) => !x.first || x.size < 21 || x.size > 22).map((x) => x.text + ' ' + x.size).join(', ') + ')');
    ok((t.match(/\d+\.1 System Overview/g) || []).length === 2 && (t.match(/\d+\.2 System Descriptions/g) || []).length === 2 && (t.match(/\d+\.3 Opportunities/g) || []).length === 2, 'item 1: every library has the same three sub-headings N.1 System Overview, N.2 System Descriptions, N.3 Opportunities');
    ok(lay.sumRows.length > 0 && lay.sumRows.every((r) => r.length === 5 && /^\d+$/.test(r[0]) && r[4] && !/^(Energy use|Equipment control)$/.test(r[4])), 'item 2: every Opportunities Summary row has No. (the item number of its library section, Matt 2026-11-18), Library, System, Issue, Effect; Effect is a short phrase, not Energy use or Equipment control (Matt 2026-11-22 3f54bb50)');
    ok(lay.sumRows.length > 0 && lay.sumRows.every((r) => !/Affects|Missing point/.test(r[3])), 'item 2: the Issue cell has no scope text (Matt 2026-11-18: one line per row; units and points are in the library sections)');
    ok(lay.sumRows.length > 0 && lay.sumRows.every((r) => !/sequence not fully in place|ASHRAE|Guideline/.test(r[3]) && !/ Library$/.test(r[1])), 'item 2: the Issue cell is the short issue name (no "sequence not fully in place", no standard citation); the Library cell has no word "Library": ' + (lay.sumRows[0] || []).join(' | '));
    ok(lay.pointHeads.length === 0, 'item 4: no Points by Equipment Type tables (' + lay.pointHeads.length + ' tables)');
    const ptText = '';
    ok(!/Alpha Library: Air Handling Unit \(2 units\)/.test(det.text), 'item 4: no per-library equipment-type point tables');
    ok(/\d+\.\d°F heating \/ \d+\.\d°F cooling/.test(lay.spText) && !/°F \/ \d/.test(lay.spText), 'item 5: every temperature pair of Appendix A reads "70.0°F heating / 74.0°F cooling"');
    // r4 trace 2026-12-09: ASHRAE 36 is named only inside its own section, so the Detailed Appendix A calls the line "Default setpoints".
    ok(/Default setpoints: occupied 70°F heating \/ 75°F cooling/.test(lay.spText) && !/Industry/i.test(lay.spText) && !/ASHRAE 36/.test(lay.spText), 'item 5: Appendix A has the default setpoints reference line without the standard name (r4 trace 2026-12-09)');
    ok(!/Occupied setpoints are the temperatures held|Unoccupied setpoints are the temperatures held|The deadband is the gap|building averages across|no weekend times|did not report any readings|Share Mapped/.test(lay.spText), 'item 5: Appendix A has no definitions, no data caveats and no method notes');
    ok(!/recommend/i.test(lay.spText) && /Control Service Company standard: occupied 70°F heating \/ 74°F cooling; unoccupied, by heating source: 55°F heating \/ 85°F cooling for [^]*?; occupied during each (?:building|library)’s open hours, unoccupied when closed/.test(lay.spText), 'item 5: the standard setpoints and schedule are printed once in a box; no recommendation wording');
    ok(/All 2 zones match the standard defaults/.test(lay.spText), 'item 5: one-line status per building');
    ok(!/no zone-level set ?points/i.test(lay.spText), 'item 5: the wrong "no zone-level setpoints" reason is not printed');
    ok(['Scope and Method', 'Overall Result', 'Principal Opportunities'].every((h) => lay.execBold.includes(h)) && lay.execPageFill > 0.35, 'item 6: Executive Summary has the bold subheadings Scope and Method, Overall Result and Principal Opportunities (' + lay.execBold.length + ' bold lines) and the page is filled (' + Math.round(lay.execPageFill * 100) + '%)');
    ok(lay.cite.g === 'Figure 2 shows the building automation system graphic of EF-1.' && lay.cite.p === 'Figure 3 shows the building automation system properties page of AHU-1.', 'item 8a: the figure sentence says what the figure shows: ' + JSON.stringify(lay.cite));
    ok(!/\) \(Figure \d+\)/.test(t), 'item 8a: no "(...) (Figure N)" in the chapters');
    ok(lay.photoNames.map((x) => x || 'none').join('|') === 'Alpha Library - Front.jpg|alpha library - front.JPEG|Alpha Library - front view.png|none|none|none|none|Alpha Library - Front.jpg|none|Alpha Library East - Front.jpg', 'item 7: the photo file name match (' + lay.photoNames.join(' | ') + ')');
    ok(det.photos.length === 1 && /Alpha Library/.test(det.photos[0].alt) && det.photos[0].w === 624 && det.photos[0].h === 336 && det.photos[0].afterTitle, 'item 7: Alpha Library has one photo, 624 x 336 px (6.5 x 3.5 in) directly under its title: ' + JSON.stringify(det.photos));

    // ---- 9. Word ----
    const word = await page.evaluate(() => {
      const pages = Array.from(document.querySelectorAll('#reportPages .rpt-page[data-section="detailedLibrary"]'));
      const clones = pages.map((p) => {
        const c = p.cloneNode(true);
        if (typeof _docxStampLiveStyles === 'function') _docxStampLiveStyles(p, c);
        ['.rpt-footer', '.rpt-footer-label', '.rpt-pg-footer-pagenum'].forEach((sel) => c.querySelectorAll(sel).forEach((el) => el.remove()));
        return c;
      });
      const r = _docxTranslatePages(clones);
      return { images: r.images.length, figs: (r.xml.match(/Figure \d+:/g) || []).length, drawings: (r.xml.match(/<w:drawing>/g) || []).length };
    });
    ok(word.images === 5 && word.drawings === 5 && word.figs === 4, 'Word translation carries the 4 figures with captions and the library photo (images ' + word.images + ', drawings ' + word.drawings + ', captions ' + word.figs + ')');

    // ---- 8. no folder ----
    await page.evaluate(() => { document.getElementById('reportOverlay').style.display = 'none'; document.getElementById('reportPages').innerHTML = ''; });
    const none = await makeDetailed(false);
    ok(none.sections.indexOf('detailedLibrary') > 0 && none.figs.length === 0 && none.imgInfo.length === 0, 'no picture folder: chapters complete, no figures');
    ok(none.photos.length === 0, 'item 7: no picture folder: no photo box');
    ok(none.fit.every((f) => f.over <= 1 && f.scrollOver <= 1), 'no picture folder: every page fits');

    // ---- 4b. Findings model: one finding per sequence per group (e), counts are units (f), summary = body = Recommended Work (l) ----
    const mdl = await page.evaluate((PID) => {
      const d = collectASHRAE36Data(PID, '2026-11-10', null);
      const ctx = _a36DetContext(d);
      const all = ctx.model.findings;
      const dupKey = {};
      let dups = 0;
      all.forEach((f) => { const k = f.lib + '|' + f.groupLabel + '|' + f.kind + '|' + f.key + '|' + f.label; if (dupKey[k]) dups++; dupKey[k] = true; });
      // f: the count of a finding is units: the Observed and Recommendation text carry the same fraction of the group (units, not points)
      const bad = [];
      all.forEach((f) => {
        if (f.kind === 'deficiency') return;
        const frac = _a36DetFraction(f.units, f.groupTotal && f.dcvNarrow ? f.groupTotal : f.total, f.fracNoun, '');
        const inText = !f.total || f.observed.indexOf(frac) >= 0;
        if (!inText || f.units < 1 || (f.total && f.units > f.total) || /that need a CO2/.test(f.observed)) bad.push(f.n + ': ' + f.observed + ' units ' + f.units + ' of ' + f.total);
      });
      // m: no finding carries a Solution (the audit states facts only, 2026-11-17)
      const mbad = all.filter((f) => 'recommendation' in f).map((f) => f.n);
      // a sequence listed twice for one group (two catalog rows) is one finding with the summed units
      const real = _a36ScopedCatalogRows;
      let split = null;
      try {
        const rows = real(d);
        const r = rows.find((x) => x.phase === 2 && x.seqKey);
        const clone = Object.assign({}, r, { qty: 1 });
        window._a36ScopedCatalogRows = () => rows.concat([clone]);
        const m2 = _a36DetModel(d, ctx.rowsById, [], null);
        split = { key: r.seqKey, now: m2.findings.filter((f) => f.kind === 'seq' && f.key === r.seqKey).length, base: all.filter((f) => f.kind === 'seq' && f.key === r.seqKey).length, total: m2.findings.length, baseTotal: all.length };
      } finally { window._a36ScopedCatalogRows = real; }
      // rendered: Opportunities Summary numbers, body headings
      const sum = [];
      document.querySelectorAll('#reportPages .rpt-page[data-section="detailedSummary"] table tr').forEach((tr) => {
        const c = tr.querySelectorAll('td');
        const m = c.length === 5 && /^(\d+)$/.exec(c[0].textContent.trim());
        if (m) sum.push(m[1]);
      });
      const body = [];
      let sec = '';
      let secNo = '';
      document.querySelectorAll('#reportPages .rpt-page[data-section="detailedLibrary"] div, #reportPages .rpt-page[data-section="detailedLibrary"] h2, #reportPages .rpt-page[data-section="detailedLibrary"] tr').forEach((el) => {
        if (el.tagName === 'H2') { const h = /^(\d+\.\d+) (.*)$/.exec(el.textContent.trim()); secNo = h[1]; sec = h[2]; return; }
        if (el.tagName === 'DIV' && sec === 'Opportunities') {
          const m = /^(\d+)\. /.exec(el.textContent.trim());
          if (m && el.querySelectorAll(':scope > :not(.a36-star)').length === 0) body.push(m[1]); // a heading may hold only the * span
        }
      });
      return { total: all.length, dups, bad, mbad, split, sum, body, pointSeqOverlap: all.filter((f) => f.kind === 'sensor').filter((f) => all.some((s) => s.kind === 'seq' && s.lib === f.lib && s.groupLabel === f.groupLabel && s.missing.indexOf(f.label) >= 0)).map((f) => f.n) };
    }, seed);
    const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    ok(mdl.total > 0 && mdl.dups === 0, 'e: no two findings share library, group and sequence (' + mdl.total + ' findings)');
    ok(mdl.split && mdl.split.now === mdl.split.base && mdl.split.total === mdl.split.baseTotal, 'e: a sequence that comes from two catalog rows of one group is ONE finding (' + JSON.stringify(mdl.split) + ')');
    ok(mdl.bad.length === 0, 'f: the count of every finding is units: Observed and Recommendation carry the same fraction of the group' + (mdl.bad.length ? ': ' + JSON.stringify(mdl.bad) : ''));
    ok(mdl.sum.length === mdl.total && mdl.sum.every((x, k) => k === 0 || +x >= +mdl.sum[k - 1]) && sameList(mdl.sum, mdl.body.slice().sort((a, b) => a - b)), 'l: Opportunities Summary rows run by type number (ascending) and the body headings carry the same numbers (Final 12.10.2026): ' + mdl.total + ' (summary ' + mdl.sum.length + ', body ' + mdl.body.length + ')');
    ok(mdl.pointSeqOverlap.length === 0, 'N1: no stand-alone point finding repeats a point that a sequence finding of the same group already lists (' + mdl.pointSeqOverlap.join(',') + ')');
    ok(mdl.mbad.length === 0, 'm: a recommendation says "sensor" only for a sensor, "point" for a valve or actuator' + (mdl.mbad.length ? ': ' + mdl.mbad.join(',') : ''));
    // n: a sequence finding counts the same units as the priced quantity (monitoring-only zone units are left out), and a point
    // that only some affected units miss carries its own count. Synthetic: the first sequence finding's group gets one
    // monitoring-only unit that misses an extra point, and one priced unit that misses a point the others have.
    const uneven = await page.evaluate((PID) => {
      const d = collectASHRAE36Data(PID, '2026-11-10', null);
      const ctx = _a36DetContext(d);
      const target = ctx.model.findings.find((f) => f.kind === 'seq' && f.affected.length >= 2);
      if (!target) return null;
      const building = d.buildings.find((b) => _a36DisplayName(b) === target.lib);
      const group = ctx.model.libs.find((m) => m.b === building).groups.find((g) => g.label === target.groupLabel);
      const failing = group.units.filter((eq) => { const sr = (eq.seqReadiness || {})[target.key]; return sr && (sr.status === 'blocked' || sr.status === 'partial') && !_pricingIsMonitoringOnlyZoneUnit(eq); });
      const monitoringUnit = failing[0];
      const unevenUnit = failing[1];
      const saved = [monitoringUnit.compliance, monitoringUnit.seqReadiness[target.key], unevenUnit.seqReadiness[target.key]];
      try {
        const findTarget = () => _a36DetModel(d, ctx.rowsById, [], null).findings.find((f) => f.lib === target.lib && f.groupLabel === target.groupLabel && f.key === target.key);
        // case 1: one priced unit misses an extra point
        unevenUnit.seqReadiness[target.key] = Object.assign({}, saved[2], { missingCats: (saved[2].missingCats || []).concat(['zzUnevenPoint']) });
        const unevenFinding = findTarget();
        unevenUnit.seqReadiness[target.key] = saved[2];
        // case 2: one unit becomes monitoring-only and misses an extra point
        monitoringUnit.compliance = Object.assign({}, monitoringUnit.compliance, { missingPoints: [{ categoryKey: 'coolSP' }, { categoryKey: 'htgSP' }] });
        monitoringUnit.seqReadiness[target.key] = Object.assign({}, saved[1], { missingCats: (saved[1].missingCats || []).concat(['zzMonitorOnlyPoint']) });
        const monitorFinding = findTarget();
        return { before: target.affected.length, after: monitorFinding.affected.length, observed: monitorFinding.observed, unevenObserved: unevenFinding.observed, missing: unevenFinding.missing };
      } finally {
        monitoringUnit.compliance = saved[0];
        monitoringUnit.seqReadiness[target.key] = saved[1];
        unevenUnit.seqReadiness[target.key] = saved[2];
      }
    }, seed);
    ok(uneven && uneven.after === uneven.before - 1 && !/zzMonitorOnlyPoint/.test(uneven.observed), 'n: a monitoring-only zone unit is in no opportunity: it leaves the sequence finding and its extra point is not named there (Matt 2026-12-18; it stays in the unit inventory and the building page counts it) (' + JSON.stringify(uneven && { before: uneven.before, after: uneven.after }) + ')');
    ok(uneven && /zzUnevenPoint \(on 1 unit\)/.test(uneven.unevenObserved) && uneven.missing.indexOf('zzUnevenPoint') >= 0, 'n: a point only some affected units miss reads "(on 1 unit)"; the plain label stays in missing (' + (uneven && uneven.unevenObserved) + ')');
    const names = await page.evaluate(() => ({
      dash: ['Adult 04 - DDZD-10', 'Admin 128 - VBR-128*', 'Vestibule 1Q02 - CUH-2', 'AHU-1 - EAST', 'Hot Water System - Central', 'Meeting Room | VAV-1-1'].map(_a36DetEquipName),
      sensor: ['Cooling Coil Valve', 'Supply Air Temperature', 'Damper Position Control (Outdoor Air Actuator)'].map((x) => x + '=' + _a36DetIsSensorLabel(x)),
    }));
    ok(names.dash.join(' / ') === 'DDZD-10 (Adult 04) / VBR-128* (Admin 128) / CUH-2 (Vestibule 1Q02) / AHU-1 - EAST / Hot Water System - Central / VAV-1-1 (Meeting Room)', 'c: dash names read "TAG (Room)" like pipe names; "AHU-1 - EAST" stays (' + names.dash.join(' / ') + ')');
    ok(names.sensor.join(' / ') === 'Cooling Coil Valve=false / Supply Air Temperature=true / Damper Position Control (Outdoor Air Actuator)=false', 'm: a valve or actuator is not a sensor (' + names.sensor.join(' / ') + ')');

    // ---- 4c. figures: bad pictures dropped (d), top text line cut (j), figure unit = reading unit (b) ----
    const figs = await page.evaluate(() => {
      function mk(w, h, fn) {
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const g = c.getContext('2d');
        fn(g, w, h);
        const data = g.getImageData(0, 0, w, h).data;
        const rgb = (x, y) => [data[(y * w + x) * 4], data[(y * w + x) * 4 + 1], data[(y * w + x) * 4 + 2]];
        rgb.gray = (x, y) => Math.round((data[(y * w + x) * 4] + data[(y * w + x) * 4 + 1] + data[(y * w + x) * 4 + 2]) / 3);
        return rgb;
      }
      const dark = (g, w, h) => { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); };
      const out = {};
      out.empty = _a36DetPictureProblem(400, 300, mk(400, 300, dark));
      out.errorIcon = _a36DetPictureProblem(400, 300, mk(400, 300, (g, w, h) => { dark(g, w, h); for (let i = 0; i < 6; i++) { g.fillStyle = '#e02020'; g.beginPath(); g.arc(100 + i * 40, 150, 14, 0, 7); g.fill(); g.fillStyle = '#fff'; g.fillRect(90 + i * 40, 148, 20, 4); } g.fillStyle = '#0f0'; for (let i = 0; i < 40; i++) g.fillRect(20 + (i % 10) * 35, 20 + Math.floor(i / 10) * 20, 20, 3); }));
      out.good = _a36DetPictureProblem(400, 300, mk(400, 300, (g, w, h) => { dark(g, w, h); g.fillStyle = '#0f0'; for (let i = 0; i < 60; i++) g.fillRect(20 + (i % 10) * 35, 20 + Math.floor(i / 10) * 20, 20, 3); g.fillStyle = '#8cf'; g.fillRect(20, 200, 300, 40); }));
      // a light pane whose first rows hold the lower half of a text line
      const px = mk(300, 200, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#000'; g.fillRect(10, 0, 200, 3); g.fillRect(10, 40, 200, 8); g.fillRect(10, 90, 200, 8); });
      out.trim = _a36DetTrimTop(300, 200, px.gray);
      return out;
    });
    ok(figs.empty === 'empty' && figs.errorIcon === 'error icon' && figs.good === '', 'd: picture check names an empty graphic, an error icon, and passes a graphic with values (' + JSON.stringify(figs) + ')');
    ok(typeof figs.trim === 'number' && figs.trim >= 3 && figs.trim < 40, 'j: the cut text line at the top of a light pane is trimmed (' + figs.trim + ' px)');
    const rep = await page.evaluate((PID) => {
      const d = collectASHRAE36Data(PID, '2026-11-10', null);
      const rb = _a36DetRowsById(PID);
      const out = [];
      d.buildings.forEach((b) => {
        _a36DetGroups(b, rb).forEach((g) => {
          if (g.names.length < 2) return;
          // graphics are listed for the 2nd and 3rd unit only; the one of the 2nd unit is a bad figure: the figure unit is the 3rd unit
          const picMap = g.names.slice(1, 3).map((n, i) => ({ file: 'f' + i + '.png', building: b.name, equipName: n, page: 'Graphic', cited: false }));
          const loaded = { 'f0.png': { url: 'x', w: 100, h: 100, bad: 'empty' }, 'f1.png': { url: 'x', w: 100, h: 100, bad: '' } };
          const m = _a36DetModel(d, rb, picMap, loaded);
          const lib = m.libs.find((l) => l.b === b);
          const gi = lib.groups.findIndex((x) => x.label === g.label);
          const pic = lib.descPics[gi][0];
          out.push({ group: g.label, picUnit: pic ? pic.equipName : null, repName: lib.rep[gi] >= 0 ? lib.groups[gi].names[lib.rep[gi]] : null, want: g.names[2] || null });
        });
      });
      return out;
    }, seed);
    ok(rep.length > 0 && rep.every((r) => r.picUnit === r.repName && (r.want === null || r.picUnit === r.want)), 'b: the representative unit (readings) is the unit of the figure; a bad figure is skipped (' + JSON.stringify(rep) + ')');

    // ---- 4c2. graphic kind (Matt, 2026-11-17): a table or plan page never fills a unit figure; among unit graphics the latest capture day wins, then its earliest capture; "cited" is no tie-break ----
    const gk = await page.evaluate((PID) => {
      const d = collectASHRAE36Data(PID, '2026-11-10', null);
      const rb = _a36DetRowsById(PID);
      const out = { kinds: {}, cases: [] };
      ['(building air handler / VAV summary table)', '(zone table page 2)', '(Penthouse floor plan, AHU-1 labels)', '(air handler)', '(VAV box)', 'graphic', '(air handler with zone controls)'].forEach((t) => { out.kinds[t] = _a36DetGraphicKind(t); });
      const b = d.buildings.find((x) => _a36DetGroups(x, rb).length > 0);
      const groups = _a36DetGroups(b, rb);
      const figFiles = (picMap) => {
        const loaded = {};
        picMap.forEach((p) => { loaded[p.file] = { url: 'x', w: 100, h: 100, bad: '' }; });
        const m = _a36DetModel(d, rb, picMap, loaded);
        const lib = m.libs.find((l) => l.b === b);
        return lib.descPics.map((list) => (list[0] ? list[0].file : null));
      };
      const row = (file, pg, cited, n) => ({ file, page: pg, cited, building: b.name, equipName: n });
      const n0 = groups[0].names[0];
      // (a) unit graphic captured first, not cited; zone table captured second, cited
      out.a = figFiles([row('a.png', 'graphic (air handler)', false, n0), row('b.png', 'graphic (zone table)', true, n0)])[0];
      // (b) two bare graphic rows: the earlier file is not cited, the later file is cited; the later row is listed first
      out.b = figFiles([row('d.png', 'graphic', true, n0), row('c.png', 'graphic', false, n0)])[0];
      // (f) capture days: a later visit replaces older captures; in that day the earliest capture wins; plus a system summary is a unit graphic
      out.f = figFiles([row('Screenshot 2026-10-23 113602.png', 'graphic (air handler)', false, n0), row('Screenshot 2026-10-28 115742.png', 'graphic', true, n0), row('Screenshot 2026-10-28 115721.png', 'graphic', false, n0)])[0];
      out.kinds['(system summary)'] = _a36DetGraphicKind('(system summary)');
      // (d) one bare graphic row
      out.d = figFiles([row('e.png', 'graphic', false, n0)])[0];
      // a plan page only: no figure
      out.plan = figFiles([row('f.png', 'graphic (Penthouse floor plan)', true, n0)])[0];
      // (e) figure numbers: with a table page ahead in the list, every group of the library keeps one figure and the numbers run 1..N
      const map = [];
      groups.forEach((g, i) => {
        map.push(row('t' + i + '.png', 'graphic (zone table)', true, g.names[0]));
        map.push(row('u' + i + '.png', 'graphic (unit)', false, g.names[0]));
      });
      out.eFiles = figFiles(map);
      out.eWant = groups.map((g, i) => 'u' + i + '.png');
      return out;
    }, seed);
    ok(gk.kinds['(building air handler / VAV summary table)'] === 'list' && gk.kinds['(zone table page 2)'] === 'list', 'graphic kind: a summary table and a zone table page are "list": ' + JSON.stringify(gk.kinds));
    ok(gk.kinds['(Penthouse floor plan, AHU-1 labels)'] === 'plan', 'graphic kind: a floor plan page is "plan"');
    ok(['(air handler)', '(VAV box)', 'graphic', '(air handler with zone controls)'].every((t) => gk.kinds[t] === 'unit'), 'graphic kind: unit graphics are "unit"');
    ok(gk.a === 'a.png', 'graphic pick (a): the unit graphic captured first wins over a cited zone table page: ' + gk.a);
    ok(gk.b === 'c.png', 'graphic pick (b): of two bare graphic rows the earlier file wins, not the cited one: ' + gk.b);
    // group figure = a typical unit (Matt, 2026-11-17): the unit with the most common configuration of its group is the figure unit, even when an atypical unit was captured earlier
    const typ = await page.evaluate((PID) => {
      const d = collectASHRAE36Data(PID, '2026-11-10', null);
      const rb = _a36DetRowsById(PID);
      const out = { cases: [] };
      d.buildings.forEach((b) => {
        _a36DetGroups(b, rb).forEach((g) => {
          if (g.names.length < 3 || !g.units.every((u) => rb[u.id] && (rb[u.id].pointsRaw || rb[u.id].points))) return;
          const keyOf = (u) => { const r = rb[u.id]; return (r.pointsRaw || r.points); };
          // make unit 0 atypical: the other units keep their points; unit 0 gets an extra enable point that changes its configuration only for terminals
          if (!A36_DET_TERMINALS[g.category]) return;
          const saved = {};
          g.units.forEach((u) => { const r = rb[u.id]; saved[u.id] = r.pointsRaw; });
          const r0 = rb[g.units[0].id];
          r0.pointsRaw = Object.assign({}, keyOf(g.units[0]), { 'Baseboard Heat Enable': 'Off' });
          g.units.slice(1).forEach((u) => { const r = rb[u.id]; const p = Object.assign({}, keyOf(u)); delete p['Baseboard Heat Enable']; r.pointsRaw = p; });
          const picMap = [0, 1].map((i) => ({ file: 'Screenshot 2026-10-2' + (3 + i) + ' 111111.png', building: b.name, equipName: g.names[i], page: 'Graphic', cited: false }));
          const loaded = { [picMap[0].file]: { url: 'x', w: 100, h: 100, bad: '' }, [picMap[1].file]: { url: 'x', w: 100, h: 100, bad: '' } };
          // unit 0 is captured a day earlier than unit 1 but later day wins in capture rule: make unit 0 the capture-rule winner
          picMap[0].file = 'Screenshot 2026-10-28 111111.png'; picMap[1].file = 'Screenshot 2026-10-23 111111.png';
          const l2 = { [picMap[0].file]: loaded[Object.keys(loaded)[0]], [picMap[1].file]: loaded[Object.keys(loaded)[1]] };
          const m = _a36DetModel(d, rb, picMap, l2);
          const lib = m.libs.find((l) => l.b === b);
          const gi = lib.groups.findIndex((x) => x.label === g.label);
          const pic = lib.descPics[gi][0];
          out.cases.push({ group: g.label, pic: pic ? pic.equipName : null, rep: lib.rep[gi] >= 0 ? lib.groups[gi].names[lib.rep[gi]] : null, typical: g.names[1], atypical: g.names[0] });
          // only the atypical unit has a graphic: it is still the figure
          const m2 = _a36DetModel(d, rb, [picMap[0]], l2);
          const lib2 = m2.libs.find((l) => l.b === b);
          const pic2 = lib2.descPics[lib2.groups.findIndex((x) => x.label === g.label)][0];
          out.cases[out.cases.length - 1].only = pic2 ? pic2.equipName : null;
          g.units.forEach((u) => { rb[u.id].pointsRaw = saved[u.id]; });
        });
      });
      return out;
    }, seed);
    ok(typ.cases.length > 0 && typ.cases.every((c) => c.pic === c.typical && c.rep === c.typical && c.only === c.atypical), 'group figure: the typical unit is the figure unit over an atypical unit with the winning capture; the atypical unit is used when it is the only one with a graphic (' + JSON.stringify(typ.cases) + ')');
    // 2026-12-10 (Shawnee Figure 49): the figure shows a unit the sequence text covers. Only unit 0 has a known sequence (en_auditseq row); units 1.. have another
    // point list and are the typical units with a graphic. The figure unit is unit 0, never a typical unit the sequence does not cover.
    const cov = await page.evaluate(async (PID) => {
      const d = collectASHRAE36Data(PID, '2026-11-10', null);
      const rb = _a36DetRowsById(PID);
      const prev = sget('en_auditseq_' + PID, null);
      const out = { cases: [] };
      try {
        for (const b of d.buildings) {
          for (const g of _a36DetGroups(b, rb)) {
            if (g.names.length < 3 || !A36_DET_TERMINALS[g.category] || !g.units.every((u) => rb[u.id] && (rb[u.id].pointsRaw || rb[u.id].points))) continue;
            const keyOf = (u) => { const r = rb[u.id]; return (r.pointsRaw || r.points); };
            const saved = {};
            g.units.forEach((u) => { saved[u.id] = rb[u.id].pointsRaw; });
            rb[g.units[0].id].pointsRaw = Object.assign({}, keyOf(g.units[0]), { 'Baseboard Heat Enable': 'Off' });
            g.units.slice(1).forEach((u) => { const p = Object.assign({}, keyOf(u)); delete p['Baseboard Heat Enable']; rb[u.id].pointsRaw = p; });
            await sset('en_auditseq_' + PID, { rows: [{ library: _a36DisplayName(b), equipName: g.names[0], id: 'econ_disabled', status: 'enabled', source: 'x.png' }], updated: 'x' });
            const picMap = [0, 1].map((i) => ({ file: 'Screenshot 2026-10-28 11111' + i + '.png', building: b.name, equipName: g.names[i], page: 'Graphic', cited: false }));
            const loaded = {};
            picMap.forEach((p) => { loaded[p.file] = { url: 'x', w: 100, h: 100, bad: '' }; });
            const m = _a36DetModel(d, rb, picMap, loaded);
            const lib = m.libs.find((l) => l.b === b);
            const gi = lib.groups.findIndex((x) => x.label === g.label);
            const pic = lib.descPics[gi][0];
            out.cases.push({ group: g.label, pic: pic ? pic.equipName : null, rep: lib.rep[gi] >= 0 ? lib.groups[gi].names[lib.rep[gi]] : null, covered: g.names[0] });
            g.units.forEach((u) => { rb[u.id].pointsRaw = saved[u.id]; });
          }
        }
      } finally {
        await sset('en_auditseq_' + PID, prev);
      }
      return out;
    }, seed);
    ok(cov.cases.length > 0 && cov.cases.every((c) => c.pic === c.covered && c.rep === c.covered), 'group figure: the figure unit is a unit the sequence text covers, not a typical unit with another point list (' + JSON.stringify(cov.cases) + ')');
    ok(gk.f === 'Screenshot 2026-10-28 115721.png', 'graphic pick (f): the latest capture day wins, then its earliest capture: ' + gk.f);
    ok(gk.kinds['(system summary)'] === 'unit', 'graphic kind: a plant system summary is "unit"');
    ok(gk.d === 'e.png', 'graphic pick (d): one bare graphic row is used: ' + gk.d);
    ok(gk.plan === null, 'graphic pick: a plan page alone does not fill a unit figure: ' + gk.plan);
    ok(JSON.stringify(gk.eFiles) === JSON.stringify(gk.eWant), 'graphic pick (e): every group keeps its unit graphic, table pages are not placed (figure numbers run on count): ' + JSON.stringify(gk.eFiles));

    // ---- 4d. round 3: empty clauses (1), 0.0 adjustment (2), header fit (3), figure rule (4), heading with paragraph (5), one paragraph per function (6), airflow reset proof (7), fan speed wording (A) ----
    const r3 = await page.evaluate(() => {
      const run = (cat, label, keys, rd, proof, n) => {
        const g = { category: cat, label, units: new Array(n || 2).fill(0) };
        const by = {};
        keys.forEach((k) => { by[k] = { label: k, names: new Array(n || 2).fill('u') }; });
        return _a36DetControlSentences(g, { covered: { by } }, rd, proof);
      };
      const out = {};
      // 1. a DOAS whose set point points and outdoor air temperature have no reading
      out.doas = run('doas', 'Dedicated Outdoor Air System', ['sat', 'satCoolSp', 'satHtgSp', 'oat', 'rat', 'co2'], { satCoolSp: '55°F' }, null, 1).map((s) => s.text);
      out.hw = run('hwp', 'Hot Water Plant', ['hwst', 'hwrt'], {}, null, 1).map((s) => s.text);
      // a plant description holds set points and limits, never a status word or a temperature read at the audit time
      out.chwSp = run('chwp', 'Chilled Water Plant', ['chwst', 'chwSetpoint'], { chwSetpoint: '44°F' }, null, 1).map((s) => s.text);
      // a hot water plant with an outdoor air lockout set point (enable limit) gives an enable sentence with that set point
      out.hwLockout = run('hwp', 'Hot Water Plant', ['boilerEnable', 'hwst', 'hwSetpoint', 'oaEnable'], { oaEnable: '55°F', hwSetpoint: '120°F' }, null, 1).map((s) => s.text);
      out.hwLockoutStatus = run('hwp', 'Hot Water Plant', ['boilerEnable', 'hwst'], {}, { plantLockout: 'outdoor air temperature lockout' }, 1).map((s) => s.text);
      // zone set points: the "70°F heating / 75°F cooling" form
      out.vavSp = run('vav', 'Variable Air Volume Terminal', ['discFlow', 'dampCmd', 'zoneTemp', 'htgSP', 'coolSP'], { zone: { n: 4, unit: false, occHeat: [70, 70, 70, 70], occCool: [75, 75, 75, 75], unoccHeat: [], unoccCool: [] } }, null, 4).map((s) => s.text);
      // most zones agree: the common value is printed, the odd zone is never the end of a range
      out.vavMost = run('vav', 'Variable Air Volume Terminal', ['discFlow', 'dampCmd', 'zoneTemp', 'htgSP', 'coolSP'], { zone: { n: 5, unit: false, occHeat: [70, 70, 70, 70, 66], occCool: [74, 74, 74, 74, 80], unoccHeat: [60, 60], unoccCool: [84, 84] } }, { appendixRef: ' (Appendix A)' }, 5).map((s) => s.text);
      // no value reaches half of the zones: no value is printed
      out.vavVary = run('vav', 'Variable Air Volume Terminal', ['discFlow', 'dampCmd', 'zoneTemp', 'htgSP', 'coolSP'], { zone: { n: 4, unit: false, occHeat: [66, 68, 70, 72], occCool: [74, 74, 74, 74], unoccHeat: [], unoccCool: [] } }, { appendixRef: ' (Appendix A)' }, 4).map((s) => s.text);
      out.vavNoAppendix = run('vav', 'Variable Air Volume Terminal', ['discFlow', 'dampCmd', 'zoneTemp', 'htgSP', 'coolSP'], { zone: { n: 5, unit: false, occHeat: [70, 70, 70, 70, 66], occCool: [74, 74, 74, 74, 80], unoccHeat: [], unoccCool: [] } }, null, 5).map((s) => s.text);
      out.vavSched = run('vav', 'Variable Air Volume Terminal', ['discFlow', 'dampCmd'], {}, { sched: '6:00 AM-9:00 PM on 2 units and 7:00 AM-6:00 PM on 1 unit' }, 3).map((s) => s.text);
      out.ahuSched = run('ahu', 'Variable Air Volume Air Handling Unit', ['sfEnable', 'rfEnable', 'htgValve', 'clgValve', 'sat', 'sfSpeedCmd', 'dsp', 'oaDampCmd', 'oaFlow', 'freezeStat'], { satCoolSp: '55°F', dspSp: '1.1 in. w.c.' }, { sched: '5:00 AM-9:00 PM' }, 1);
      // the type count line: singular for one unit
      out.counts = [['ahu', 1], ['ahu', 2], ['heater', 1], ['ef', 1], ['doas', 1], ['vav', 21], ['hwp', 1]].map((x) => _a36CatCountLabel(x[0], x[1]));
      // 2. adjustment 0.0 is not printed
      const termKeys = ['discFlow', 'dampCmd', 'zoneTemp', 'htgSP', 'coolSP', 'htgAdj', 'coolAdj'];
      out.adjZero = run('vav', 'Variable Air Volume Terminal', termKeys, { zoneTemp: '71.0°F', htgSP: '68.0°F', coolSP: '73.0°F', htgAdj: '0.0°F', coolAdj: '0.0°F' }, null, 4).map((s) => s.text);
      out.adjSome = run('vav', 'Variable Air Volume Terminal', termKeys, { htgAdj: '1.5°F', coolAdj: '0.0°F' }, null, 4).map((s) => s.text);
      out.vavNoSp = run('vav', 'Variable Air Volume Terminal', termKeys, {}, null, 4).map((s) => s.text);
      // 7. the airflow reset sentence needs the stored minimum and maximum airflow set points
      out.noProof = run('vav', 'Variable Air Volume Terminal', termKeys, { zoneTemp: '71.0°F' }, { flowReset: false }, 4).map((s) => s.text);
      out.proof = run('vav', 'Variable Air Volume Terminal', termKeys, { zoneTemp: '71.0°F' }, { flowReset: true }, 4).map((s) => s.text);
      const rows = {
        a: { pointsRaw: { 'Minimum Airflow Setpoint': '100 cfm', 'Maximum Airflow Setpoint': '400 cfm', 'Zone Temp': '71' } },
        b: { pointsRaw: { 'Air Source Minimum': '100', 'Airflow Setpoint': '400 cfm' } },
        c: { pointsRaw: { 'Cooling Maximum Flow': '400 cfm', 'Cooling Minimum Flow': '100 cfm' } },
      };
      out.proofRows = ['a', 'b', 'c'].map((k) => _a36DetAirflowResetProof({ units: [{ id: k }] }, rows));
      // A. fan speed: a speed reading alone is not a variable speed command
      const ahuKeys = ['sfEnable', 'sfStatus', 'sfSpeed', 'dsp', 'htgValve', 'sat', 'oaDampCmd', 'mat', 'oat', 'oaFlow', 'freezeStat'];
      out.fanReading = run('ahu', 'Variable Air Volume Air Handling Unit', ahuKeys, {}, null, 1);
      out.fanCmd = run('ahu', 'Variable Air Volume Air Handling Unit', ahuKeys.concat(['sfSpeedCmd']), { dspSp: '1.1 in. w.c.' }, null, 1);
      // 3. header fit: every header cell of the Opportunities Summary holds its text
      const th = Array.from(document.querySelectorAll('#reportPages .rpt-page[data-section="detailedSummary"] thead th'));
      out.th = th.map((x) => ({ t: x.textContent.trim(), over: x.scrollWidth - x.clientWidth, inside: x.getBoundingClientRect().right <= x.closest('table').getBoundingClientRect().right + 0.5 }));
      // 4. figure rule
      function mk(w, h, fn) {
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const g = c.getContext('2d');
        fn(g, w, h);
        const data = g.getImageData(0, 0, w, h).data;
        const rgb = (x, y) => [data[(y * w + x) * 4], data[(y * w + x) * 4 + 1], data[(y * w + x) * 4 + 2]];
        rgb.gray = (x, y) => data[(y * w + x) * 4];
        return rgb;
      }
      const dark = (g, w, h) => { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); };
      const busy = (g, w, h, wid) => { dark(g, w, h); g.fillStyle = '#ddd'; for (let yy = 10; yy < h - 6; yy += 14) for (let xx = 10; xx < (wid || w) - 70; xx += 80) g.fillRect(xx, yy, 60, 4); };
      out.heater = _a36DetPictureProblem(1200, 660, mk(1200, 660, (g, w, h) => { dark(g, w, h); g.fillStyle = '#ddd'; g.fillRect(100, 10, 200, 10); g.fillRect(560, 10, 80, 10); g.fillRect(540, 300, 140, 60); g.fillRect(260, 600, 400, 40); }));
      out.light = _a36DetPictureProblem(1200, 660, mk(1200, 660, (g, w, h) => { g.fillStyle = '#c8c8c8'; g.fillRect(0, 0, w, h); g.fillStyle = '#333'; for (let yy = 10; yy < h; yy += 14) g.fillRect(10, yy, 500, 3); }));
      out.busy = _a36DetPictureProblem(1200, 660, mk(1200, 660, (g, w, h) => busy(g, w, h)));
      out.trimHalf = _a36DetTrimDark(1200, 660, mk(1200, 660, (g, w, h) => busy(g, w, h, 500)).gray);
      out.trimFull = _a36DetTrimDark(1200, 660, mk(1200, 660, (g, w, h) => busy(g, w, h)).gray);
      out.trimLight = _a36DetTrimDark(300, 200, mk(300, 200, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#000'; g.fillRect(10, 10, 100, 10); }).gray);
      // 5. a heading stays with the first paragraph after it
      const tk = (estH, keepNext) => ({ type: 'block', html: '', estH, keepNext: !!keepNext });
      const chunks = _a36DetPaginate([tk(900), tk(30, true), tk(120)], 1000);
      out.keep = chunks.map((c) => c.map((t) => t.estH).join('+'));
      return out;
    });
    const allText = (a) => a.join(' ');
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(!/ \./.test(allText(r3.doas)) && /The building automation system holds a supply air temperature setpoint\./.test(allText(r3.doas)) && !/holds the supply air temperature at its setpoint/.test(allText(r3.doas)) && !/\d°F|monitors/.test(allText(r3.doas)),
      '1: a DOAS with a supply air setpoint says the system holds it, no inferred logic, no empty clause and no number: ' + allText(r3.doas));
    ok(!/Normal|monitors|setpoint|44/.test(allText(r3.chwSp)), 'a chilled water plant with only a supply sensor and a setpoint point makes no setpoint claim and prints no value, no status word (' + allText(r3.chwSp) + ')');
    ok(!/\d|monitors/.test(allText(r3.hw)) && /^The plant has hot water supply and return temperature sensors\.$/.test(allText(r3.hw)), '1: a plant with no setpoint and no enable prints its sensors only, no "monitors" list (' + allText(r3.hw) + ')');
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(/The building automation system sends each boiler an on\/off command\./.test(allText(r3.hwLockout)) && !/starts and stops/.test(allText(r3.hwLockout)) && !/\d|setpoint|hold/.test(allText(r3.hwLockout)), 'b: a hot water plant with an outdoor air lockout setpoint point and a water setpoint point lists an enable point, no inferred start and stop sentence, no value and no setpoint claim (' + allText(r3.hwLockout) + ')');
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(/The building automation system shows the status of an outdoor air temperature lockout\./.test(allText(r3.hwLockoutStatus)) && !/keeps it from being enabled/.test(allText(r3.hwLockoutStatus)) && !/Lockout|was off|At the time|\d/.test(allText(r3.hwLockoutStatus)), 'b: a plant with a lockout status point lists the lockout status point, no inferred lockout logic, not that it was off (' + allText(r3.hwLockoutStatus) + ')');
    ok(!/between a heating setpoint and a cooling setpoint/.test(allText(r3.vavSp)) && !/\d|ons an?d|monitors|by command/.test(allText(r3.vavSp)), 'c: a VAV group has no obvious zone setpoint sentence and no number (' + allText(r3.vavSp) + ')');
    ok(!/Separate setpoints apply/.test(allText(r3.vavMost)) && /listed in Appendix A\./.test(allText(r3.vavMost)) && !/\d/.test(allText(r3.vavMost)), 'c: no obvious unoccupied setpoint sentence, the values point to Appendix A, no number is printed (' + allText(r3.vavMost) + ')');
    ok(/listed in Appendix A\./.test(allText(r3.vavVary)) && !/\d/.test(allText(r3.vavVary)), 'c: the zone setpoint values are never printed in the description (' + allText(r3.vavVary) + ')');
    ok(!/Appendix A/.test(allText(r3.vavNoAppendix)), 'c: the Appendix A reference prints only when Appendix A is in the report (' + allText(r3.vavNoAppendix) + ')');
    ok(!/6:00 AM|occupied schedule is/.test(allText(r3.vavSched)), 'c: a terminal group prints no schedule time and no "The occupied schedule is" sentence (' + allText(r3.vavSched) + ')');
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(!/start and stop on the occupied schedule|enables the supply fan/.test(allText(r3.ahuSched.map((s) => s.text))) && /The building automation system commands the heating coil valve and the cooling coil valve\./.test(allText(r3.ahuSched.map((s) => s.text))) && /The building automation system commands the supply fan speed and measures the duct static pressure\./.test(allText(r3.ahuSched.map((s) => s.text))) && !/modulate in sequence|holds the duct static pressure/.test(allText(r3.ahuSched.map((s) => s.text))) && !/monitors|by command|positioned|1\.1|55°F|5:00 AM/.test(allText(r3.ahuSched.map((s) => s.text))), 'c: an air handler is a point list, no obvious start and stop sentence, no control sentence, each loop without its setpoint value, no "monitors" list and no "by command" (' + allText(r3.ahuSched.map((s) => s.text)) + ')');
    ok(!/\d/.test(allText(r3.vavNoSp)) && !/held between/.test(allText(r3.vavNoSp)), 'c: no setpoint value, no number printed (' + allText(r3.vavNoSp) + ')');
    ok(r3.counts.join(' / ') === 'Air Handler / Air Handlers / Heater / Exhaust Fan / Dedicated Outdoor Air System Unit / Variable Air Volume Terminal Units / Hot Water Plant', 'd: the type count line is singular for one unit (' + r3.counts.join(' / ') + ')');
    ok(!/adjust|0\.0/.test(allText(r3.adjZero)), '2: no adjustment sentence and no adjustment value is printed: ' + allText(r3.adjZero));
    ok(!/adjust|1\.5/.test(allText(r3.adjSome)), '2: a stored adjustment is a reading, not printed: ' + allText(r3.adjSome));
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(!/resets between/.test(allText(r3.noProof)) && /The building automation system holds a minimum and a maximum airflow setpoint for each terminal unit\./.test(allText(r3.proof)) && !/resets between/.test(allText(r3.proof)) && !/maximum airflow setpoint/.test(allText(r3.noProof)), '7: the minimum and maximum airflow setpoints are stated (no "resets between" sentence) only with the stored minimum and maximum airflow setpoints');
    ok(r3.proofRows.join(',') === 'true,false,true', '7: proof = a minimum and a maximum airflow point of the unit; the Air Source Minimum point does not count (' + r3.proofRows.join(',') + ')');
    ok(!/monitors|speed command|by command|varied/.test(allText(r3.fanReading.map((s) => s.text))) && !/enables the supply fan/.test(allText(r3.fanReading.map((s) => s.text))), 'A: a supply fan with no speed command point has no speed sentence and no "monitors" list: ' + r3.fanReading.map((s) => s.text).filter((x) => /fan/.test(x)).join(' '));
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(/The building automation system commands the supply fan speed and measures the duct static pressure\./.test(allText(r3.fanCmd.map((s) => s.text))) && !/holds the duct static pressure|varies|1\.1/.test(allText(r3.fanCmd.map((s) => s.text))), 'A: with a speed command point the supply fan speed command and duct static pressure points are listed, no control sentence, no value');
    const fns = r3.fanReading.map((s) => s.fn);
    const FN_ORDER = ['config', 'start', 'air', 'temp', 'oa', 'zone', 'requests', 'safety', 'sensors'];
    ok(fns.join(',') === fns.slice().sort((a, b) => FN_ORDER.indexOf(a) - FN_ORDER.indexOf(b)).join(',') && new Set(fns).size >= 4, '6: air handler sentences are in operating order (start and stop, temperature, airflow and static pressure, outdoor air, zone, safety): ' + fns.join(','));
    ok(r3.th.length >= 5 && r3.th.length % 5 === 0 && r3.th.every((x) => x.over <= 1 && x.inside), '3: every Opportunities Summary header cell holds its text (ATTRIBUTE inside the table): ' + JSON.stringify(r3.th));
    ok(r3.heater === 'sparse' && r3.light === 'light page' && r3.busy === '', '4: figure rule: a sparse graphic (a heater tile) and a light property page are not printed, a graphic with many readouts is: ' + [r3.heater, r3.light, r3.busy].join(' / '));
    ok(r3.trimHalf.w < 700 && r3.trimHalf.w > 500 && r3.trimHalf.h === 660 && r3.trimFull.w === 1200 && r3.trimFull.h === 660 && r3.trimLight.w === 300 && r3.trimLight.h === 200, '4: a dark crop with a wide empty black margin is cut to its content; others are not: ' + JSON.stringify([r3.trimHalf, r3.trimFull, r3.trimLight]));
    ok(r3.keep.join('|') === '900|30+120', '5: a heading goes to the next page together with its first paragraph: ' + r3.keep.join('|'));

    // ---- 4e. 2026-11-17: group labels come from the points (dual duct), descriptions have no ASHRAE word ----
    const dd = await page.evaluate(() => {
      const rows = {
        t1: { id: 't1', pointsRaw: { 'Hot Deck Flow Control': '1', 'Cold Deck Flow Control': '2', 'Zone Temp': '70' } },
        t2: { id: 't2', pointsRaw: { 'Flow Control': '1', 'Air Source Hot Deck': '1', 'Air Source Cold Deck': '2', 'Zone Temp': '70' } },
        t3: { id: 't3', pointsRaw: { 'Flow Control': '1', 'Zone Temp': '70' } },
        a1: { id: 'a1', subtype: 'mtz', pointsRaw: { 'HD Supply Air Temp': '90', 'CD Supply Air Temp': '55', 'Supply Fan Status': 'On' } },
        a2: { id: 'a2', pointsRaw: { 'Supply Air Temp': '55', 'Supply Fan Status': 'On' } },
      };
      const eq = (id, category, label) => ({ id, name: id, unitCount: 1, category, categoryLabel: label, compliance: { coveredPoints: [], missingPoints: [] } });
      const b = { name: 'Test Library', equipResults: [eq('t1', 'vav', 'Variable Air Volume Terminal Unit'), eq('t2', 'vav', 'Variable Air Volume Terminal Unit'), eq('t3', 'vav', 'Variable Air Volume Terminal Unit'), eq('a1', 'ahu', 'Air Handling Unit'), eq('a2', 'ahu', 'Air Handling Unit')] };
      const groups = _a36DetGroups(b, rows);
      const texts = groups.map((g) => _a36DetDescriptionParas(g, { rowsById: rows, setpointAppendix: false, libGroups: groups }, 0).join(' ')).join(' ');
      return { labels: groups.map((g) => g.label + ':' + g.category + ':' + g.units.length), texts };
    });
    ok(dd.labels.some((l) => /^Dual-Duct Terminal Unit:ddvav:1$/.test(l)) && dd.labels.some((l) => /^Variable Air Volume Terminal Unit:vav:2$/.test(l)), 'dual-duct terminals: own hot and cold deck flow controls are dual duct; a single Flow Control with only Air Source Hot/Cold Deck copies is not (rule 6b, 2026-11-17)' + dd.labels.join(' | '));
    ok(dd.labels.some((l) => /^Dual-Duct .*Air Handling Unit:ahu:1$/.test(l)) && !dd.labels.some((l) => /Multi-Zone.*:ahu:1/.test(l) && /Dual/.test(l)), 'an air handler whose points show a hot deck and a cold deck is labeled dual-duct, not multi-zone: ' + dd.labels.join(' | '));
    ok(!/ASHRAE/.test(dd.texts) && !/\d\s?(°F|%|in\.)/.test(dd.texts), 'the descriptions hold no ASHRAE word and no digits followed by °F, % or in.: ' + dd.texts.slice(0, 300));

    // ---- 4f. 2026-11-17: the sequence record en_auditseq_<pid> reaches the descriptions through _a36DetSequenceIds (the one input) ----
    const sq = await page.evaluate(async () => {
      const PID = 900099;
      await sset('en_auditseq_' + PID, { rows: [{ library: 'Test Library', equipName: '  A2 ', id: 'econ_disabled', status: 'enabled', source: 'x.png' }, { library: 'Other Library', equipName: 'a2', id: 'econ_dry_bulb', status: 'enabled', source: 'y.png' }], updated: 'x' });
      const rows = { a2: { id: 'a2', pointsRaw: { 'Supply Air Temp': '55', 'Supply Fan Status': 'On' } } };
      const eq = { id: 'a2', name: 'A2', category: 'ahu', categoryLabel: 'Variable Air Volume Air Handling Unit', compliance: { coveredPoints: [], missingPoints: [] } };
      const g = { category: 'ahu', label: 'Variable Air Volume Air Handling Unit', units: [eq], names: ['A2'], shown: ['A2'] };
      const text = (ctx) => _a36DetDescriptionParas(g, Object.assign({ rowsById: rows, setpointAppendix: false }, ctx), 0).join(' ');
      return {
        mine: _a36DetSequenceIds('a2', 'test  library', PID),
        other: _a36DetSequenceIds('a2', 'Other Library', PID),
        wrongPid: _a36DetSequenceIds('a2', 'Test Library', 1),
        noPid: _a36DetSequenceIds('a2', 'Test Library'),
        withRows: text({ projId: PID, libName: 'Test Library' }),
        without: text({ projId: 1, libName: 'Test Library' }),
        synced: typeof SyncClassification !== 'undefined' ? SyncClassification.classify('en_auditseq_' + PID) : null,
      };
    });
    ok(sq.mine.length === 1 && sq.mine[0].id === 'econ_disabled' && sq.mine[0].status === 'enabled' && sq.other.length === 1 && sq.other[0].id === 'econ_dry_bulb' && sq.wrongPid.length === 0 && sq.noPid.length === 0, 'the sequence reader matches the library and the unit name (case and spaces do not matter) and nothing else: ' + JSON.stringify([sq.mine, sq.other]));
    ok(/The economizer sequence is not enabled in the program\./.test(sq.withRows) && !/economizer/.test(sq.without), 'a record row of the unit adds its sentence to the description; no record adds nothing: ' + sq.withRows);
    ok(sq.synced === 'synced', 'en_auditseq_<pid> is classified synced (app/sync-classification.js)');
    ok(!/\d\s?(°F|%|in\.|AM|PM)\b/.test(sq.withRows) && !/which is called/.test(sq.withRows), 'a description with sequences has no digit with °F, %, in., AM or PM and no "which is called"');

    // ---- 7b. a large project: many libraries, long tables, long deficiency list; every page still fits ----
    const big = await page.evaluate(async () => {
      const PID = 900002;
      const rows = [];
      const findings = [];
      for (let b = 1; b <= 14; b++) {
        const lib = 'Library ' + String.fromCharCode(64 + b);
        rows.push({ id: 'a' + b, building: lib, category: 'ahu', equipName: 'AHU-' + b, location: '', controllerType: 'Sample Controller', points: { 'Supply Air Temp': '55 °F', 'Duct Static Pressure': '1.1 in H2O' } });
        for (let v = 1; v <= 12 + b; v++) {
          rows.push({ id: 'v' + b + '-' + v, building: lib, category: 'vav', equipName: 'VAV-' + b + '0' + v, location: '', controllerType: 'Sample Controller', points: { 'Zone Temp': 70 + (v % 5) + ' °F', 'Zone Cooling Setpoint': '74', 'Zone Heating Setpoint': '70' } });
        }
        for (let k = 1; k <= 4; k++) {
          findings.push({ id: 'u' + b + '-' + k, rowId: null, building: lib, equipment: 'AHU-' + b, type: 'AHU', issueType: 'Deficiency', issue: 'Synthetic issue number ' + k + ' on this unit that has a long description so that the cell wraps over several lines in the table', change: 'Synthetic change ' + k, how: '', status: 'Open', deficiency: true, cscList: false });
        }
      }
      projects.push({ id: PID, name: 'Synthetic Large District', client: 'Synthetic Large District', type: 'K-12', start: '2025-01-01' });
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: [] });
      await sset('en_audit_' + PID, { findings: findings, edits: {}, evidence: {} });
      const data = collectASHRAE36Data(PID, '2026-11-10', null);
      const html = generateASHRAE36AuditHTML(data, { cover: true, executive: true, costEstimate: true, setpointReview: true, pointInventory: true, detailed: true });
      showReportOverlay(html, 'Large');
      await new Promise((r) => setTimeout(r, 400));
      const pages = Array.from(document.querySelectorAll('#reportPages .rpt-page')).filter((p) => p.querySelector('.rpt-body'));
      const fit = pages.map((p, i) => {
        const body = p.querySelector('.rpt-body');
        const foot = p.querySelector('.rpt-pg-footer');
        let maxBottom = 0;
        body.querySelectorAll('*').forEach((e) => { const bb = e.getBoundingClientRect(); if (bb.height > 0) maxBottom = Math.max(maxBottom, bb.bottom); });
        // last block of the page: a heading is an h2, or a bold line (group heading, In place, Missing against ASHRAE 36)
        const last = Array.from(body.children).filter((e) => e.getBoundingClientRect().height > 0).pop();
        const lastHead = !!last && (last.tagName === 'H2' || (last.tagName === 'DIV' && !last.querySelector('img') && /^(600|700)$/.test(getComputedStyle(last).fontWeight)));
        return { section: p.getAttribute('data-section'), libStart: !!body.querySelector('h1'), head: body.textContent.slice(0, 70), tail: body.textContent.slice(-70), gap: Math.round(foot.getBoundingClientRect().top - maxBottom), scrollOver: body.scrollHeight - body.clientHeight, lastHead: lastHead, fill: (maxBottom - body.getBoundingClientRect().top) / body.getBoundingClientRect().height };
      });
      const sp = pages.filter((p) => p.getAttribute('data-section') === 'setpointReview');
      const multi = {};
      ['detailedSummary', 'costEstimate', 'setpointReview'].forEach((sec) => {
        multi[sec] = pages.filter((p) => p.getAttribute('data-section') === sec).map((p) => {
          const h = p.querySelector('.rpt-body h1');
          return { title: h ? h.textContent.trim().replace(/\u00a0/g, ' ') : '', th: p.querySelectorAll('.rpt-body table th').length, rows: p.querySelectorAll('.rpt-body table tbody tr').length, span: !!(h && h.querySelector('span[style*="70%"]')) };
        });
      });
      return { multi: multi, fit: fit, count: pages.length, sections: pages.map((p) => p.getAttribute('data-section')), spPages: sp.length, spHead: sp.length ? sp[0].textContent.indexOf('Appendix A. Setpoint Programming Review') >= 0 : null };
    });
    const bigBad = big.fit.filter((f) => f.gap < 0 || f.scrollOver > 1);
    ok(big.count > 35 && bigBad.length === 0, 'large project (' + big.count + ' pages): every page fits above the footer' + (bigBad.length ? ': ' + JSON.stringify(bigBad) : ''));
    console.log('INFO Appendix A pages in the large project: ' + big.spPages);
    ['detailedSummary', 'costEstimate', 'setpointReview'].forEach((sec) => {
      const list = big.multi[sec].filter((x) => sec !== 'costEstimate' || x.th > 0);
      ok(list.length >= 1 && list.every((x, i) => (list.length === 1 || sec === 'costEstimate' || x.title.indexOf('(' + (i + 1) + ' of ' + list.length + ')') > 0) && x.title.length > 5 && x.th >= 3), 'item 3: the table of ' + sec + ' repeats its title with "(N of M)" and its column headers on every one of its ' + list.length + ' pages (one page: no suffix) (' + list.map((x) => x.title + ' th=' + x.th).join(' / ') + ')');
    });
    ['detailedSummary'].forEach((sec) => {
      const list = big.multi[sec];
      if (list.length < 2) return;
      ok(list.every((x) => x.span), 'the "(N of M)" suffix of ' + sec + ' is in a span at 70% size on every part (' + list.map((x) => x.span).join(',') + ')');
      ok(list[list.length - 1].rows >= 3, 'orphan rows: the last part of ' + sec + ' holds at least 3 rows (' + list.map((x) => x.rows).join(',') + ')');
    });
    const bigLib = big.fit.filter((f) => f.section === 'detailedLibrary');
    ok(bigLib.length > 10 && bigLib.every((f) => !f.lastHead), 'D7: no chapter page ends with a heading (' + bigLib.length + ' chapter pages)' + JSON.stringify(bigLib.filter((f) => f.lastHead)));
    const sparse = bigLib.filter((f, i) => i < bigLib.length - 1 && !bigLib[i + 1].libStart && f.fill < 0.35);
    ok(sparse.length === 0, 'D7: no chapter page except the last of each library is less than 35 percent full: ' + bigLib.map((f) => Math.round(f.fill * 100)).join(','));
    ok(big.spPages === 0 || big.spHead === true, 'Appendix A, when printed, starts with its heading');
    ok(big.sections.filter((x) => x === 'detailedSummary').length >= 2, 'a long Opportunities Summary runs over more than one page');

    // ---- 10. Simple through the modal ----
    await page.evaluate(() => { document.getElementById('reportOverlay').style.display = 'none'; document.getElementById('reportPages').innerHTML = ''; });
    const simpleModal = await page.evaluate(async (PID) => {
      openASHRAE36ReportModal(PID, 'audit', true);
      generateASHRAE36Preview();
      await new Promise((r) => setTimeout(r, 400));
      return Array.from(document.querySelectorAll('#reportPages .rpt-page')).map((p) => p.getAttribute('data-section'));
    }, seed);
    ok(simpleModal.length > 2 && simpleModal.indexOf('detailedLibrary') < 0 && simpleModal.indexOf('detailedAppendixA') < 0, 'Simple style through the modal prints no Detailed page (' + simpleModal.join(',') + ')');
    // ---- 11. D4: heating and chilled water plants print in Detailed only; domestic hot water never prints ----
    const PID2 = await page.evaluate(async () => {
      const PID = 900002;
      const pl = (id, name, cat, p) => ({ id, building: 'Gamma Library', category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p });
      const rows = [
        pl('g1', 'AHU-1', 'ahu', { 'Supply Air Temp': '55.2 °F', 'Return Air Temp': '72.1 °F', 'Duct Static Pressure': '1.1 in H2O', 'Outside Air Temp': '61 °F' }),
        pl('g2', 'Hot Water System - Gamma', 'plumbing', { 'Hot Water Supply Temperature': '150.2 °F', 'Hot Water Return Temperature': '130.0 °F', 'Hot Water Set Point': '160', 'Boiler 1 Status': 'On', 'Hot Water Pump 1 Enable': 'On', 'Heat Request 1': '1' }),
        pl('g3', 'Chilled Water System - Gamma', 'controls', { 'Chilled Water Supply Temperature': '44.1 °F', 'Chilled Water Return Temperature': '54.0 °F', 'Chilled Water Setpoint': '44', 'Chiller 1 Enable': 'On', 'Chilled Water Pump 1 Enable': 'On', 'Cool Request 1': '1' }),
        pl('g4', 'Domestic Hot Water', 'plumbing', { 'Domestic Hot Water Temperature': '120.0 °F', 'Recirculation Pump Status': 'On' }),
        pl('g5', 'Hot Water Loop Bypass Valve', 'plumbing', { 'Bypass Valve Position': '20 %' }),
      ];
      projects.push({ id: PID, name: 'Synthetic Plant District', client: 'Synthetic Plant District', type: 'K-12', start: '2025-01-01' });
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: ['Gamma Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      return PID;
    });
    const rule = await page.evaluate(() => {
      const hwPts = { 'Boiler 1 Status': 'On', 'Hot Water Pump 1 Enable': 'On', 'Hot Water Supply Temperature': '150 F' };
      const chwPts = { 'Chiller 1 Enable': 'On', 'Chilled Water Pump 1 Enable': 'On', 'Chilled Water Supply Temperature': '44 F' };
      return [
        ['Hot Water System -  EAST', 'plumbing', hwPts], ['Hot Water - West CCL', 'other', hwPts], ['Chilled Water System - Central', 'controls', chwPts], ['Heating Water System - Central', 'plumbing', hwPts],
        ['Domestic Hot Water System - ADC', 'plumbing', { 'Domestic Hot Water Temperature': '120 F' }], ['Domestic Hot Water', 'plumbing', { 'Recirculation Pump Status': 'On' }], ['Hot Water Loop Bypass Valve', 'plumbing', { 'Bypass Valve Position': '20 %' }], ['Hot Water System Differential Pressure', 'plumbing', { 'Differential Pressure': '5 psi' }],
        ['Hot Water System BTU Meter', 'plumbing', { 'Energy': '5' }], ['Hot Water Makeup Water Meter', 'meter', hwPts], ['Chiller Integration', 'controls', {}], ['Hot Water System - HS', 'ahu', hwPts],
        ['Hot Water System - Name Only', 'plumbing', { 'Status': 'On' }],
      ].map((x) => emPlantCategory({ equipName: x[0], category: x[1], points: x[2] }));
    });
    ok(rule.join(',') === 'hwp,hwp,chwp,hwp,dhw,dhw,plumbing,plumbing,plumbing,meter,controls,ahu,plumbing', 'D4: the plant rule (the POINTS decide): boilers + pumps + hot water temperature = hot water plant; chillers + pumps + chilled water temperature = chilled plant; domestic points = Domestic Hot Water (dhw); bypass valve, pressure, BTU meter, makeup meter, integration stub and a plant NAME with no plant points are not (' + rule.join(',') + ')');
    const simplePlants = await page.evaluate((PID) => {
      const d = collectASHRAE36Data(PID, '2026-11-10', null);
      const html = generateASHRAE36AuditHTML(d, { cover: true, executive: true, costEstimate: true, building: true, setpointReview: true, pointInventory: true });
      return { cats: d.buildings[0].equipResults.map((e) => e.category).sort().join(','), flag: d.plantsByName, plantText: /Hot Water Plant|Chilled Water Plant/.test(html) };
    }, PID2);
    ok(simplePlants.cats === 'ahu,chwp,dhw,hwp' && simplePlants.flag === undefined, 'D4: one classification for every caller (was: Simple kept the stored categories, only the air handler): the Simple data also audits the two plants (' + simplePlants.cats + ')');
    // One plant classification: the priced catalog (Cost Estimate, tiers) treats a plant stored as plumbing / controls as a plant, same as the reports.
    const priced = await page.evaluate((PID) => {
      const rows = buildCatalogRows(PID) || [];
      return { n: rows.length, labels: rows.map((r) => (r.equipLabel || '') + '|' + (r.label || '') + '|' + (r.seqKey || '') + '|' + (r.phase || '')), keys: rows.map((r) => r.seqKey || r._pointKey).filter(Boolean) };
    }, PID2);
    ok(priced.keys.indexOf('hwdp') > -1 && priced.keys.some((k) => /^hwp_/.test(k)), 'D4: buildCatalogRows prices the hot water plant stored as plumbing (no option): the differential pressure device and a hot water plant sequence are rows (' + priced.keys.join(',') + ')');
    await page.evaluate(() => { document.getElementById('reportOverlay').style.display = 'none'; document.getElementById('reportPages').innerHTML = ''; });
    const plants = await page.evaluate(async (PID) => {
      openASHRAE36ReportModal(PID, 'audit');
      document.querySelector('input[name="a36Style"][value="detailed"]').checked = true;
      _a36StyleChanged();
      generateASHRAE36Preview();
      for (let i = 0; i < 100 && !document.querySelector('#reportPages .rpt-page'); i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 300));
      const text = Array.from(document.querySelectorAll('#reportPages .rpt-page[data-section="detailedLibrary"]')).map((p) => p.textContent).join('\n');
      return { text, cats: window._currentReportData.buildings[0].equipResults.map((e) => e.category).sort().join(',') };
    }, PID2);
    const pt = plants.text;
    ok(plants.cats === 'ahu,chwp,dhw,hwp', 'D4: Detailed audits the air handler and the two plants: ' + plants.cats);
    ok(/one chilled water plant/.test(pt) && /one hot water plant/.test(pt) && /one AHU \(AHU\u20111\)/.test(pt) && !/Water System - Gamma|Water System/.test(pt.slice(0, pt.indexOf('System Descriptions'))), 'D4: System Overview counts one hot water plant and one chilled water plant, without the BAS name of the plant');
    ok(!/ - Gamma/.test(pt) && /Hot Water Plant/.test(pt) && /Chilled Water Plant/.test(pt), 'D4: the plants print with their type name, never with the library tag of the BAS name ("- Gamma")');
    ok(!/Loop Bypass/.test(pt) && !/Plumbing/.test(pt), 'D4: the bypass valve does not print (domestic hot water is now audited and prints, 2026-12-03)');
    const fStart = pt.indexOf('Opportunities');
    const fEnd = pt.length;
    const findAll = pt.slice(fStart, fEnd);
    const findPlants = findAll.slice(0, findAll.search(/The air handling unit|The AHU /));
    ok(fStart > 0 && fEnd > fStart && /chilled water plant/.test(findPlants) && /hot water plant/.test(findPlants), 'D4: Findings has findings for the chilled water plant and for the hot water plant');
    ok(!/schedul/i.test(findPlants) && !/Occupied schedule/.test(pt), 'D4: plants get no schedule finding and no schedule line');
    ok(/Chilled Water Supply Temperature Reset/i.test(findPlants) && /Hot Water Supply Temperature Reset/i.test(findPlants), 'D4: plant findings include the supply temperature reset sequence of each plant (same treatment as the plants Detailed already printed)');
    // Matt 2026-12-09 #1 principle: point list, no inferred logic
    ok(/The hot water plant has one boiler and one hot water pump\./.test(pt) && /The (building automation system|BAS) sends the pump an on\/off command\./.test(pt) && !/consists of|starts and stops|enables the hot water pump/.test(pt) && !/At the time of the audit|150\.2|130\.0|by an enable command|primary hot water pump|holds the hot water supply temperature at its setpoint/.test(pt), 'item 2 (2026-11-17): a plant description is a point list (one boiler, one pump), no inferred control sentence, no setpoint claim without a proving point, no reading');
    // Matt 2026-12-09 #1 principle: "monitors" stays banned; Matt 2026-12-10: only the sentence of a domestic hot water pump ("sends the pump an on/off command and monitors the rest of this equipment") may use it ("The BAS only monitors this equipment" for monitoring-only equipment).
    ok(!/primary hot water pump (has|has a)|(?<!only )monitors(?! the rest of this equipment)/.test(pt.slice(0, fStart)), 'item 2: no "has an enable command" or "monitors" wording');

    // ---- 12. Round 4 (2026-11-11): figure crop, picture rank, carbon dioxide counts, power meter wording ----
    const round4 = await page.evaluate(async () => {
      const out = {};
      function mk(w, h, fn) {
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        const g = cv.getContext('2d');
        g.fillStyle = '#000';
        g.fillRect(0, 0, w, h);
        fn(g, w, h);
        const data = g.getImageData(0, 0, w, h).data;
        return (x, y) => data[(y * w + x) * 4];
      }
      // a dark graphic: header strip (small text across the width), a thin lit line on the left edge, the drawing centered
      const drawing = { x: 400, y: 220, w: 400, h: 300 };
      const fig = mk(1200, 700, (g) => {
        g.fillStyle = '#ddd';
        for (let line = 0; line < 3; line++) for (let xx = 100; xx < 1100; xx += 40) g.fillRect(xx, 8 + line * 12, 28, 5); // header text lines
        g.fillRect(0, 0, 2, 700); // a thin lit line along the left edge
        g.fillRect(drawing.x, drawing.y, drawing.w, 6);
        g.fillRect(drawing.x, drawing.y + drawing.h - 6, drawing.w, 6);
        for (let yy = drawing.y; yy < drawing.y + drawing.h; yy += 20) g.fillRect(drawing.x + 40, yy, 300, 8);
        g.fillRect(drawing.x, drawing.y, 6, drawing.h);
        g.fillRect(drawing.x + drawing.w - 6, drawing.y, 6, drawing.h);
      });
      out.crop = _a36DetCropGraphic(1200, 700, fig);
      out.drawing = drawing;
      const noHeader = mk(1200, 700, (g) => {
        g.fillStyle = '#ddd';
        g.fillRect(300, 100, 600, 6);
        for (let yy = 100; yy < 500; yy += 20) g.fillRect(320, yy, 500, 8);
      });
      out.cropNoHeader = _a36DetCropGraphic(1200, 700, noHeader);
      out.cropLight = _a36DetCropGraphic(300, 200, mk(300, 200, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#000'; g.fillRect(10, 10, 100, 10); }));
      // rank: a graphic page of the unit comes before a cited logic page
      const picMap = [
        { file: 'logic.png', page: 'logic (defaults)', cited: true, building: 'Zeta Library', equipName: 'AHU-1' },
        { file: 'graphic.png', page: 'graphic', cited: false, building: 'Zeta Library', equipName: 'AHU-1' },
        { file: 'props.png', page: 'properties', cited: true, building: 'Zeta Library', equipName: 'AHU-1' },
      ];
      out.rank = _a36DetPickPictures(picMap, ['Zeta Library'], ['AHU-1'], null, { limit: 3 }).map((p) => p.file);
      // the print size: a drawing printed under the readable scale is left out; every figure prints at the text width (624 px) at most 432 px tall
      async function file(w, h) {
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        const g = cv.getContext('2d');
        g.fillStyle = '#000';
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#ddd';
        for (let yy = 20; yy < h - 20; yy += 14) for (let xx = 20; xx < w - 80; xx += 80) g.fillRect(xx, yy, 60, 4);
        const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
        return new File([blob], 'x.png', { type: 'image/png' });
      }
      const wide = await _a36DetScalePicture(await file(2400, 1300));
      const narrow = await _a36DetScalePicture(await file(1000, 600));
      out.wideBad = wide && wide.bad;
      out.narrowBad = narrow && narrow.bad;
      const narrowPage = await _a36DetScalePicture(await file(1000, 600), A36_DET_FIG_MIN_PRINT_SCALE_PAGE);
      out.narrowPageBad = narrowPage && narrowPage.bad;
      const headerGap = mk(1200, 700, (g) => {
        g.fillStyle = '#ddd';
        for (let yy = 8; yy < 38; yy++) for (let xx = 60; xx < 1140; xx += 40) g.fillRect(xx, yy, 28, 1);
        g.fillRect(300, 48, 600, 6);
        for (let yy = 48; yy < 500; yy += 20) g.fillRect(320, yy, 500, 8);
      });
      out.cropHeaderGap = _a36DetCropGraphic(1200, 700, headerGap);
      out.figW = A36_DET_FIG_SHOW_W;
      out.figH = A36_DET_FIG_SHOW_H;
      return out;
    });
    const cr = round4.crop;
    const dr = round4.drawing;
    ok(cr.x <= dr.x && cr.x >= dr.x - 60 && cr.x + cr.w >= dr.x + dr.w && cr.x + cr.w <= dr.x + dr.w + 60 && cr.y <= dr.y && cr.y >= dr.y - 60 && cr.y + cr.h >= dr.y + dr.h && cr.y + cr.h <= dr.y + dr.h + 60, 'item 5: the crop is the drawing plus a margin on all four sides (header strip and edge line left out): ' + JSON.stringify(cr));
    ok(round4.cropHeaderGap.y >= 38 && round4.cropHeaderGap.y <= 48, 'item 8b: a header strip that ends only 10 rows above the drawing is cut off: ' + JSON.stringify(round4.cropHeaderGap));
    ok(round4.narrowBad === '' && round4.narrowPageBad === 'too small to read', 'item 8c: a 1000 px wide page prints at 0.62 of its size: kept for a graphic (0.45 limit), left out for a logic or properties page (0.8 limit): ' + round4.narrowBad + ' / ' + round4.narrowPageBad);
    ok(round4.cropNoHeader.y >= 100 - 25 && round4.cropNoHeader.y <= 100 && round4.cropNoHeader.x >= 300 - 40 && round4.cropNoHeader.x <= 300, 'item 5: a graphic with no header strip is cropped to its drawing on all sides: ' + JSON.stringify(round4.cropNoHeader));
    ok(round4.cropLight.w === 300 && round4.cropLight.h === 200, 'item 5: a light page is not cropped');
    ok(round4.rank.join(',') === 'graphic.png,logic.png,props.png', 'item 5: a graphic page ranks before a cited logic or properties page, cited first inside each kind: ' + round4.rank.join(','));
    ok(round4.wideBad === 'too small to read' && round4.narrowBad === '', 'item 5: a drawing that would print under the readable scale (2400 px wide for 6.5 in) is left out; a 1000 px drawing is kept: ' + round4.wideBad + ' / ' + round4.narrowBad);
    ok(round4.figW === 624 && round4.figH === 432, 'item 5: figures print 6.5 in wide, at most 4.5 in tall');

    // item 7: carbon dioxide counts through the one owner (collectASHRAE36Data), item 6: the building infrastructure wording
    const PID3 = await page.evaluate(async () => {
      const PID = 900003;
      const row = (id, name, cat, p) => ({ id, building: 'Delta Library', category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p });
      const zone = { 'Zone Temp': '72.4 °F', 'Zone Cooling Setpoint': '74', 'Zone Heating Setpoint': '70' };
      const rows = [
        row('d1', 'AHU-1', 'ahu', { 'Supply Air Temp': '55.2 °F' }),
        row('d2', 'RTU-1', 'rtu', { 'Supply Air Temp': '56.0 °F' }),
        row('d3', 'RTU-2', 'rtu', { 'Supply Air Temp': '56.0 °F', 'Return Air CO2': '600 ppm' }),
        row('d4', 'VAV-1', 'vav', Object.assign({}, zone)),
        row('d5', 'VAV-2', 'vav', { 'Zone Temp': '71.0 °F' }), // monitors only: no cooling and no heating set point
        row('d6', 'VAV-3', 'vav', Object.assign({}, zone, { 'Zone CO2': '500 ppm' })),
      ];
      projects.push({ id: PID, name: 'Synthetic Delta District', client: 'Synthetic Delta District', type: 'K-12', start: '2025-01-01' });
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: ['Delta Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      return PID;
    });
    const co2 = await page.evaluate((PID) => {
      const d = collectASHRAE36Data(PID, '2026-11-10', null);
      const html = generateASHRAE36AuditHTML(d, { cover: true, executive: true, costEstimate: true, building: true, buildingInfra: true, setpointReview: true, pointInventory: true });
      const text = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html').body.textContent;
      return { dcv: d.portfolio.dcv, text, cats: d.buildings[0].equipResults.map((e) => e.category).sort().join(',') };
    }, PID3);
    ok(co2.cats === 'ahu,rtu,rtu,vav,vav,vav', 'item 7 setup: the project has 1 air handling unit, 2 rooftop units, 3 variable air volume zones (' + co2.cats + ')');
    ok(co2.dcv.totalAHU === 3 && co2.dcv.ahuMissingCO2 === 2, 'item 7: air handlers count air handling units and rooftop units: ' + JSON.stringify(co2.dcv));
    ok(co2.dcv.totalZones === 3 && co2.dcv.zonesMissingCO2 === 2, 'item 7: zones count every terminal, with no hidden exclusion (rule 3, 2026-12-03): ' + JSON.stringify(co2.dcv));
    ok(/2 of 3 air handlers and 2 of 3 zones need a carbon dioxide sensor and do not have one/.test(co2.text), 'item 7: the Executive Summary sentence uses those counts (the units that need a sensor and have none)');
    ok(/Building power meter\s*(Not installed|Installed)/.test(co2.text) && /Outdoor air sensors\s*(Not installed|Installed)/.test(co2.text) && !/Installation recommended/.test(co2.text) && !/None in the reviewed points/.test(co2.text), 'item 6: the building page cards state Installed or Not installed for the meter and the outdoor air sensors (no recommendation)');

    // ---- report length (2026-11-11): Min OA + CO2 merged into one finding per unit; Appendix B lists the single-zone-only libraries ----
    const PID4 = await page.evaluate(async () => {
      const PID = 900004;
      const sp = (h, c, uh, uc) => ({ 'Setpoint / Heating Occupied Setpoint': String(h), 'Setpoint / Cooling Occupied Setpoint': String(c), 'Setpoint / Heating Unoccupied Setpoint': String(uh), 'Setpoint / Cooling Unoccupied Setpoint': String(uc) });
      const row = (id, name, cat, p) => ({ id, building: 'Epsilon Library', category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p });
      const rows = [
        row('e1', 'Room 1 | AHU-B', 'ahu', Object.assign({ 'Supply Air Temp': '55.2 °F' }, sp(66, 71, 60, 79))),
        row('e2', 'Room 2 | AHU-A', 'ahu', Object.assign({ 'Supply Air Temp': '55.2 °F' }, sp(66, 71, 60, 79))),
        row('e3', 'Entry | CUH-1', 'heater', sp(60, 78, 60, 84)),
        row('e4', 'EF-1', 'ef', { 'Fan Status': 'On' }),
        { id: 'z1', building: 'Zeta Library', category: 'vav', equipName: 'VAV-1', location: '', controllerType: 'Sample Controller', points: { 'Zone Temp': '72.4 °F', 'Zone Cooling Setpoint': '74', 'Zone Heating Setpoint': '70' } },
      ];
      projects.push({ id: PID, name: 'Synthetic Epsilon District', client: 'Synthetic Epsilon District', type: 'K-12', start: '2025-01-01' });
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: ['Epsilon Library', 'Zeta Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      emSaveEquipConfigFlags(PID, 'e1', { hasCO2: true });
      emSaveEquipConfigFlags(PID, 'e2', { hasCO2: true });
      return PID;
    });
    const eps = await page.evaluate((PID) => {
      const d = collectASHRAE36Data(PID, '2026-11-10', null);
      const m = _a36DetContext(d).model;
      const html = generateASHRAE36AuditHTML(d, { cover: true, executive: true, costEstimate: true, setpointReview: true, pointInventory: true, detailed: true });
      const doc = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html');
      const secText = (k) => Array.from(doc.querySelectorAll('.rpt-page[data-section="' + k + '"]')).map((p) => p.textContent.replace(/\s+/g, ' ')).join(' ');
      const simple = generateASHRAE36AuditHTML(d, { cover: true, executive: true, costEstimate: true, building: true, setpointReview: true, pointInventory: true });
      const simpleSp = Array.from(new DOMParser().parseFromString('<div>' + simple + '</div>', 'text/html').querySelectorAll('.rpt-page[data-section="setpointReview"]')).map((p) => p.textContent.replace(/\s+/g, ' ')).join(' ');
      return {
        keys: m.findings.map((f) => f.key),
        stacked: m.findings.filter((f) => f.keys && f.keys.length > 1).length,
        two: ['ahu_min_oa', 'demandCtrl'].map((k) => m.findings.filter((f) => f.key === k).map((f) => ({ key: f.key, label: f.label, affected: f.affected, missing: f.missing, observed: f.observed, section: f.section }))),
        summary: secText('detailedSummary'),
        lib: secText('detailedLibrary'),
        sp: secText('setpointReview'),
        simpleSp,
        seqNo: (/(\d+)\. Control Sequences/.exec(secText('costEstimate')) || [])[1],
        noteNo: (/described in Section (\d+)/.exec(secText('detailedSummary')) || [])[1],
      };
    }, PID4);
    ok(eps.stacked === 0 && eps.two[0].length === 1 && eps.two[1].length === 1 && !eps.keys.some((k) => /\+/.test(k)), 'report length: Minimum Outside Air and Occupancy-Based Ventilation of the same units are TWO findings, one each (1 opportunity = 1 line) (' + eps.keys.join(' / ') + ')');
    const [epsOa, epsDcv] = [eps.two[0][0] || {}, eps.two[1][0] || {}];
    ok(/Minimum Outdoor Air/.test(epsOa.label) && !/ASHRAE/.test(epsOa.observed) && /Outdoor Air Damper Actuator/.test(epsOa.observed) && epsOa.affected && epsOa.affected.length === 2, 'report length: the Minimum Outdoor Air finding names no standard, its damper actuator and the 2 units: ' + epsOa.observed);
    ok(/Occupancy-Based Ventilation/.test(epsDcv.label) && !/ASHRAE/.test(epsDcv.observed) && /Carbon Dioxide Sensor/.test(epsDcv.observed) && epsDcv.affected && epsDcv.affected.length === 2, 'report length: the Occupancy-Based Ventilation finding names no standard, its carbon dioxide sensor and the 2 units: ' + epsDcv.observed);
    ok((eps.summary.match(/Minimum Outdoor Air(?! \()/g) || []).length === 1 && (eps.summary.match(/Occupancy-Based Ventilation \(Air Handling Units\)/g) || []).length === 1, 'report length: the Opportunities Summary has one row for each of the two sequences');
    ok(eps.seqNo && !eps.noteNo, 'report length: Control Sequences has its section number and the Opportunities Summary has no note about it (' + eps.seqNo + ' / ' + eps.noteNo + ')');
    ok(/Epsilon Library\s*AHU-A and AHU-B\s*66\.0°F heating \/ 71\.0°F cooling\s*60\.0°F heating \/ 79\.0°F cooling[\s\S]*2 of 2 units differ from the standard setpoints/.test(eps.sp), 'report length: Appendix A lists the single-zone-only library with its current setpoints (AHU-A and AHU-B: 66/71 occupied, 60/79 unoccupied) and "2 of 2 units differ from the standard setpoints": ' + eps.sp.slice(0, 700));
    ok(/Epsilon Library\s*CUH\u20111\s*60\.0°F heating \/ No cooling\s*60\.0°F heating \/ No cooling\s*(—\s*)?No cooling\s*The unit differs from the standard setpoints/.test(eps.sp), 'report length: a second set of setpoints in the same library is a second row (CUH-1; a heater prints "No cooling" and Deadband "No cooling")');
    const epsRows = eps.sp.slice(eps.sp.indexOf('Epsilon Library'), eps.sp.indexOf('Carbon Dioxide Setpoints'));
    ok(epsRows.length > 100 && !/Reprogram|Recommended|undefined|null|NaN/.test(epsRows) && /The zone has no setpoints that differ from the standard\. All three single-zone units have setpoints that differ from the standard\./.test(eps.sp) && /The zone matches the standard defaults/.test(eps.sp), 'report length: single-zone rows carry no recommendation and no Reprogram status; the count line names them');
    ok(/1 with single-zone units only \(current setpoints shown\)/.test(eps.simpleSp) && /2 of 2 units differ from the standard setpoints/.test(eps.simpleSp), 'report length: the Simple style prints the same rows in its Setpoint Programming Review');

    // emComputeSetpointCompliance: opts.anyCategory reads a single-zone unit as a zone row; the default is unchanged (no result for an air handler)
    const anyCat = await page.evaluate((pid) => {
      const rows = (emLoadMatrix(pid) || {}).rows || [];
      const ahus = rows.filter((r) => r.category === 'ahu');
      const withOpt = ahus.map((r) => emComputeSetpointCompliance(r, {}, {}, { anyCategory: true })).filter((x) => x.hasAnyData);
      const without = ahus.map((r) => emComputeSetpointCompliance(r, {}, {})).filter((x) => x.hasAnyData);
      const zone = rows.filter((r) => r.category === 'vav')[0];
      const a = zone ? JSON.stringify(emComputeSetpointCompliance(zone, {}, {})) : '';
      const b = zone ? JSON.stringify(emComputeSetpointCompliance(zone, {}, {}, { anyCategory: true })) : '';
      return { ahus: ahus.length, withOpt: withOpt.length, without: without.length, zoneSame: a === b };
    }, PID4);
    ok(anyCat.ahus > 0 && anyCat.withOpt > 0 && anyCat.without === 0 && anyCat.zoneSame, 'emComputeSetpointCompliance: opts.anyCategory reads an air handler as a zone row, the default does not, a zone row is unchanged: ' + JSON.stringify(anyCat));
    ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs[0] : ''));
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error('ERR', e);
  process.exit(1);
});
