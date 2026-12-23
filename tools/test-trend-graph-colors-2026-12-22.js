// tools/test-trend-graph-colors-2026-12-22.js - Trend Graph colors (backlog 586afa23): no two lines of one pane share a color
// (on/off panes up to 12 lanes, analog panes keep the 3 colorblind-safe colors), colors follow the point, the chart background
// var resolves, both themes. Real headless Chromium, the real site files. The input is MADE AT RUN TIME (a generated CSV, deleted at the end).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-trend-graph-colors-2026-12-22.js
// Optional: TG_SHOT_DIR=<dir> saves screenshots (1920 and 1366 wide, dark and light).
'use strict';
const fs = require('fs');
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, PID } = c;
const TMP = require('./tmp-root.js');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const P = (S) => S.page;
const SHOT_DIR = process.env.TG_SHOT_DIR || '';
const START = Date.UTC(2026, 10, 20, 12, 0);
const STEP = 15 * 60000;
const ROWS = 300;
const SEP = '_—_';
const LANES = ['Supply_Fan_Status', 'Supply_Fan_Enable', 'Gas_Heating_Stage_1', 'Gas_Heating_Stage_2', 'Exhaust_Fan_Status', 'Pump_1_Status', 'Pump_2_Status', 'Damper_Open_Status', 'Heat_Wheel_Status', 'Boiler_Enable', 'Chiller_Enable', 'Economizer_Enable'];
const ANALOG = ['Supply_Air_Temperature', 'Return_Air_Temperature', 'Mixed_Air_Temperature', 'Outside_Air_Temperature'];
const mdy = (ms) => new Date(ms).toLocaleDateString('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' });

function genCsv(unit) {
  const cols = LANES.map((n, j) => [n, (i) => (Math.floor((i + j * 7) / (10 + j)) % 2)]).concat(ANALOG.map((n, j) => [n, (i) => 55 + 5 * Math.sin(i / (8 + j)) + j * 4]));
  const lines = [['timestamp_utc', 'timestamp_local', 'epoch_ms'].concat(cols.map((k) => unit + SEP + k[0])).join(',')];
  for (let i = 0; i < ROWS; i++) {
    const t = START + i * STEP;
    const iso = new Date(t).toISOString();
    lines.push([iso, iso.slice(0, 19).replace('T', ' '), t].concat(cols.map((k) => String(Math.round(k[1](i) * 100) / 100))).join(','));
  }
  return lines.join('\n') + '\n';
}

async function main(srv) {
  const dir = TMP.mkTmpDir('trend-graph-colors-');
  const file = path.join(dir, '2026-12-22-generated-colors.csv');
  fs.writeFileSync(file, genCsv('AHU-1'));
  const S = await lib.openApp('trend-graph-colors', REPO, srv.base);
  try {
    P(S).setDefaultTimeout(15000);
    await S.restore(seed.buildBackup());
    await c.enter(S);
    const cdp = await S.ctx.newCDPSession(P(S));
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
    await P(S).setViewportSize({ width: 1920, height: 1080 });
    await c.openProject(S, PID);
    await c.gotoSection(S, 'bas-trends');
    await P(S).locator('#ptab-bas-trends button:has-text("Import Trend Data")').filter({ visible: true }).click();
    await P(S).waitForSelector('#bt-modal');
    await P(S).setInputFiles('#bt-file-input', file);
    await P(S).waitForSelector('#bt-col-tbody tr', { timeout: 30000 });
    const bldgs = await P(S).evaluate(() => [...document.getElementById('bt-bldg-sel').options].filter((o) => o.value).map((o) => o.value));
    await P(S).selectOption('#bt-bldg-sel', bldgs[0]);
    await sleep(200);
    await P(S).click('#bt-import-btn');
    await P(S).waitForSelector('#bt-import-result div', { timeout: 30000 });
    await P(S).click('#bt-modal .modal-ftr button:has-text("Done")');
    await sleep(500);
    await P(S).waitForSelector('#tg-charts canvas.tg-cv', { timeout: 20000 });

    const select = (n) => P(S).evaluate((k) => {
      _btG.selected = {};
      const lanes = _btG.points.filter((p) => p.kind.binary);
      const analog = _btG.points.filter((p) => !p.kind.binary);
      lanes.slice(0, k.lanes).forEach((p) => (_btG.selected[p.key] = true));
      analog.slice(0, k.analog).forEach((p) => (_btG.selected[p.key] = true));
      btGraphResetWindow();
      btGraphBuildCharts();
      return btGraphState();
    }, n);

    console.log('[distinct colors]');
    let s = await select({ lanes: 12, analog: 4 });
    const onoff = s.panes.filter((p) => p.kind === 'onoff');
    check(onoff.length === 1 && onoff[0].series.length === 12, 'all 12 on/off lanes sit in one pane (' + (onoff[0] ? onoff[0].series.length : 0) + ')');
    check(new Set(onoff[0].series.map((x) => x.color)).size === 12, 'the 12 on/off lanes have 12 different colors: ' + onoff[0].series.map((x) => x.color).join(' '));
    for (const k of [4, 5, 8, 12]) {
      s = await select({ lanes: k, analog: 0 });
      const p = s.panes.find((q) => q.kind === 'onoff');
      check(p.series.length === k && new Set(p.series.map((x) => x.color)).size === k, k + ' on/off lanes: ' + k + ' different colors');
    }
    s = await select({ lanes: 4, analog: 4 });
    check(s.panes.every((p) => new Set(p.series.map((x) => x.color)).size === p.series.length), 'no color twice in any pane (' + s.panes.map((p) => p.kind + ' ' + p.series.length).join(', ') + ')');
    const analogPanes = s.panes.filter((p) => p.kind !== 'onoff');
    check(analogPanes.length === 2 && analogPanes.every((p) => new Set(p.series.map((x) => x.color + '|' + x.dash)).size === p.series.length), 'analog panes: no color + line style twice (' + analogPanes.map((p) => p.series.length).join(',') + ')');

    console.log('[colors follow the point, analog unchanged]');
    const theme = await P(S).evaluate(() => ({ lane: _btG.theme.lanePalette, bg: _btG.theme.bg }));
    const first3 = analogPanes.find((p) => p.series.length === 3).series.map((x) => x.color); // the pane of 3 lines (the three other air temperatures); the supply air temperature has its own pane
    check(first3.join() === theme.lane.slice(0, 3).join(), 'an analog pane takes the first colors of the 12 in order: ' + first3.join(' '));
    check(theme.lane.length === 12 && new Set(theme.lane).size === 12, 'the line palette = the 3 series colors + 9 more, 12 different colors');
    const colorOf = (st2, key) => { for (const p of st2.panes) for (const x of p.series) if (x.key === key) return x.color; return null; };
    const lane3 = s.panes.find((p) => p.kind === 'onoff').series[3].key;
    const before = colorOf(s, lane3);
    await P(S).evaluate((k) => { delete _btG.selected[_btG.points.filter((p) => p.kind.binary)[0].key]; btGraphBuildCharts(); }, {});
    s = await P(S).evaluate(() => btGraphState());
    check(colorOf(s, lane3) === before, 'a lane keeps its color when another lane is removed (' + before + ')');

    console.log('[chart background]');
    for (const th of ['dark', 'light']) {
      await P(S).evaluate((t) => { if (t === 'light') document.documentElement.setAttribute('data-theme', 'light'); else document.documentElement.setAttribute('data-theme', 'dark'); }, th);
      await P(S).evaluate(() => btGraphBuildCharts());
      const r = await P(S).evaluate(() => {
        const rgb = (v) => { const d = document.createElement('span'); d.style.color = v; document.body.appendChild(d); const o = getComputedStyle(d).color; d.remove(); return o; };
        const card = getComputedStyle(document.querySelector('.tg-card')).backgroundColor;
        const cv = document.querySelector('#tg-charts canvas.tg-cv');
        const px = cv.getContext('2d').getImageData(2, 2, 1, 1).data;
        return { varBg: rgb('var(--tg-plot-bg)'), s3: rgb('var(--s3)'), card, themeBg: _btG.theme.bg, px: 'rgb(' + px[0] + ', ' + px[1] + ', ' + px[2] + ')' };
      });
      check(/^rgb\(/.test(r.varBg) && r.varBg === r.themeBg && r.card === r.varBg && r.px === r.varBg, th + ': --tg-plot-bg resolves (' + r.varBg + '), the card and the plot use it; --s3 is ' + r.s3);
      if (th === 'dark') check(r.varBg !== r.s3, 'dark: the chart background is lighter than --s3');
      else check(r.varBg === r.s3, 'light: the chart background equals --s3 (unchanged)');
      const lum = (rgb) => { const m = rgb.match(/\d+/g).map(Number).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; };
      const cols = await P(S).evaluate(() => _btG.theme.lanePalette);
      const lb = lum(r.varBg);
      const ratios = cols.map((x) => { const l = lum(x); return (Math.max(l, lb) + 0.05) / (Math.min(l, lb) + 0.05); });
      console.log('   ' + th + ' contrast of the 12 colors on ' + r.varBg + ': ' + ratios.map((x) => x.toFixed(2)).join(' '));
      check(ratios.slice(3).every((x) => x >= 2.9), th + ': each of the 9 added lane colors has contrast >= 2.9 on the chart background (min ' + Math.min.apply(null, ratios.slice(3)).toFixed(2) + ')');
      if (SHOT_DIR) {
        await select({ lanes: 4, analog: 3 });
        for (const w of [1920, 1366]) {
          await P(S).setViewportSize({ width: w, height: w === 1920 ? 1080 : 768 });
          await sleep(700);
          const legend = await P(S).evaluate(() => [...document.querySelectorAll('.tg-legend svg line')].map((l) => l.getAttribute('stroke')));
          const lanes = await P(S).evaluate(() => _btG.panes.flatMap((p) => p.points.map((q) => q.color)));
          check(legend.join() === lanes.join(), th + ' ' + w + ': legend swatches match line colors');
          await P(S).screenshot({ path: path.join(SHOT_DIR, '2026-12-22-trend-graph-colors-' + th + '-' + w + '.png') });
        }
        await P(S).setViewportSize({ width: 1920, height: 1080 });
      }
    }
    check(S.pageErrors.length === 0 && S.errors.length === 0, 'no console or page error (' + S.pageErrors.concat(S.errors).slice(0, 3).join(' | ') + ')');
  } finally {
    await S.close();
    TMP.rmTmp(dir);
  }
}

(async () => {
  const srv = await lib.startServer(REPO);
  try {
    await main(srv);
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
  }
  console.log('[trend graph colors] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
