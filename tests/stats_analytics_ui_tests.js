'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '../theme/verdant');
let passed = 0;

function test(name, fn) {
  try {
    fn();
    console.log('PASS ' + name);
    passed++;
  } catch (e) {
    console.error('FAIL ' + name + ': ' + e.stack);
    process.exitCode = 1;
  }
}

function rectsOverlap(a, b) {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

function createHarness(opts = {}) {
  const sent = [];
  const draws = { texts: [], rects: [], polygons: [], ellipses: [] };
  const appearance = opts.appearance || 'light';
  const density = opts.density || 1;
  const width = opts.width || 980;
  const height = opts.height || 760;

  const gdiFont = (name, size, style) => ({ Name: name, Size: size, Style: style || 0, Height: Math.ceil(size * 1.3) });
  const c = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    isFinite,
    UISCALE: density,
    W: width,
    H: height,
    mx: -1,
    my: -1,
    view: 'home',
    fsMode: !!opts.fsMode,
    fsView: opts.fsView || 'default',
    ssModal: false,
    ssPopup: null,
    HB_FS: [],
    HB_TR: [],
    HB_Q: [],
    HB_PL: [],
    ssState: { personal: { revision: 1, enabled: true, history_enabled: true }, revision: 1, enabled: true },
    window: {
      GetProperty: (k, def) => (k === 'SmartShuffle: appearance' ? appearance : def),
      SetInterval: () => 1,
      ClearInterval: () => {}
    },
    gdi: {
      Font: gdiFont,
      CreateImage: () => ({ GetGraphics: () => makeGr(), ReleaseGraphics() {}, Dispose() {} })
    },
    utils: { CheckFont: () => false },
    repaintAll() {},
    repaintMain() {},
    applyKeyMode() {},
    drawIcon() {},
    drawScrollbar() {},
    strokeRound(gr, x, y, w, h, r, lw, col) {
      draws.rects.push({ kind: 'strokeRound', x, y, w, h, col });
    },
    ssFsScale: (w, h) => Math.max(1, Math.min(w / 1280, h / 800)),
    setFsView(v) { c.fsView = v; },
    isHiddenPl: () => false,
    ssSend(op, args) {
      const req = Object.assign({ op, id: 'r' + (sent.length + 1) }, args || {});
      sent.push(req);
      return req.id;
    },
    hv: (x0, y0, x1, y1) => c.mx >= x0 && c.mx < x1 && c.my >= y0 && c.my < y1,
    ssBeginViewport: (key, gr, x, y, w, h) => ({ gr, finish() {} })
  };

  function makeGr() {
    return {
      SetTextRenderingHint() {},
      SetSmoothingMode() {},
      SetInterpolationMode() {},
      CalcTextHeight: (s, f) => Math.ceil((f && f.Size ? f.Size : 14) * 1.25),
      CalcTextWidth: (s, f) => String(s).length * ((f && f.Size ? f.Size : 14) * 0.55),
      MeasureString: (s, f) => ({ Width: String(s).length * ((f && f.Size ? f.Size : 14) * 0.55) }),
      DrawString(s, f, col, x, y, w, h) {
        draws.texts.push({ s: String(s), col, x, y, w, h });
      },
      FillSolidRect(x, y, w, h, col) {
        draws.rects.push({ kind: 'solid', x, y, w, h, col });
      },
      FillPolygon(col, mode, pts) {
        draws.polygons.push({ col, pts });
      },
      DrawPolygon(col, width, pts) {
        draws.polygons.push({ col, width, pts, stroke: true });
      },
      FillEllipse(x, y, w, h, col) {
        draws.ellipses.push({ x, y, w, h, col });
      },
      DrawLine() {}
    };
  }

  vm.createContext(c);
  for (const file of ['core/tokens.js', 'core/util.js', 'core/corners.js', 'data/stats.js', 'views/cards.js', 'views/stats.js']) {
    const code = fs.readFileSync(path.join(root, file), 'utf8');
    vm.runInContext(code, c, { filename: file });
  }
  c.ssDensity = density;

  // Load app.js hoverSig function verbatim into the VM so we test real hoverSig behavior without modifying app.js
  const appSrc = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const m = appSrc.match(/function hoverSig\(x,y\)\{[\s\S]*?\n\}/);
  assert.ok(m, 'hoverSig must exist in app.js');
  vm.runInContext(m[0], c, { filename: 'app_hoverSig.js' });
  vm.runInContext(appSrc.match(/function ssKeyboardTargets\(\)\{[\s\S]*?\n\}/)[0], c);
  Object.assign(c, {
    HB_MENU: [], HB_CAP: [], R: { queue: { w: 0 } }, HB_PERSONAL_ACTIONS: [],
    fb: { PlaybackLength: 0 }, HB_VOL: null,
    HB_ARTISTS_NAV: null, HB_STATS_NAV: null, HB_SMART_NAV: null,
    HB_ARTIST_PLAY: null, HB_SONGS_PLAY: null, HB_PLAYLIST_PLAY: null, HB_PLPLAY: [],
    HB_VIZ: null, HB_CTRL: [], HB_TRACK_INFO: [], dupPrompt: false, renameEdit: false,
    rgPrompt: false, confirmDel: false, sgMenuOpen: false, plSortMenuOpen: false,
    HB_DOTS: [], TBH: 0, HB_SETTINGS: [], SS_QUEUE_SB: null, SBH: null, SBN: null,
    HB_ADDPL: null, HB_PLADD_FILES: null, HB_PLADD_FOLDER: null, HB_ALLSONGS: null,
    HB_ALBUMS: null, HB_ALBUM_BACK: null, HB_PERSONAL: [], SS_ARTIST_HB: null,
    HB_SG: null, HB_RGNORM: null, HB_PLSORT: null, HB_PLSORTDIR: null,
    HB_SMART_ACTIONS: [], SB: null, HB_TABS: [], rightTab: 'queue',
    HB_HOME: null, HB_SEARCH: null, HB_CARD: [], HB_QUEUE_HDR: []
  });

  const gr = makeGr();
  return {
    c,
    sent,
    draws,
    gr,
    draw(rect = { x: 0, y: 0, w: width, h: height }) {
      draws.texts.length = 0;
      draws.rects.length = 0;
      draws.polygons.length = 0;
      draws.ellipses.length = 0;
      c.HB_FS = [];
      c.drawStats(gr, rect);
    },
    drawFs(bottom = height - 80) {
      draws.texts.length = 0;
      draws.rects.length = 0;
      draws.polygons.length = 0;
      draws.ellipses.length = 0;
      c.HB_FS = [];
      c.drawFsStats(gr, bottom);
    },
    click(box) {
      assert.ok(box, 'expected hitbox');
      const cx = Math.floor((box.x0 + box.x1) / 2);
      const cy = Math.floor((box.y0 + box.y1) / 2);
      assert.equal(c.ssStatsPointerDown(cx, cy), true);
      assert.equal(c.ssStatsPointerUp(cx, cy), true);
    }
  };
}

function makeAnalyticsStats(days = 90) {
  const hm = [];
  const base = new Date(2026, 5, 15, 12, 0, 0);
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i, 12);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const sec = i % 3 === 0 ? 0 : ((i % 4) + 1) * 300;
    hm.push({ date: `${yyyy}-${mm}-${dd}`, seconds: sec, tracks: sec ? (i % 5) + 1 : 0 });
  }
  const h24 = new Array(24).fill(0);
  const h24t = new Array(24).fill(0);
  h24[9] = 1800; h24t[9] = 6;
  h24[14] = 4200; h24t[14] = 12;
  h24[21] = 3600; h24t[21] = 9;
  return {
    rows: [{ id: 'a1', title: 'Track 1', artist: 'Artist A', album: 'Album 1', samples: 3, plays: 3, switches: 0, average: 210, score: 92.5 }],
    total: 1,
    first: hm[0].date,
    last: hm[hm.length - 1].date,
    recording: true,
    smart: false,
    progress: null,
    overview: {
      seconds: 9600,
      plays: 27,
      unique: 14,
      daily: { [hm[hm.length - 1].date]: 1200, [hm[hm.length - 2].date]: 900 },
      artists: [{ name: 'Artist A', artist: '', plays: 10, seconds: 4200 }],
      albums: [{ name: 'Album 1', artist: 'Artist A', plays: 10, seconds: 4200 }],
      total_seconds: 9600,
      daily_avg_seconds: 9600 / 90,
      active_days: 60,
      heatmap_90d: hm,
      hourly_24: h24,
      hourly_24_tracks: h24t,
      top_artists: [
        { artist: 'Artist A', seconds: 4200, share: 0.4375 },
        { artist: 'Artist B', seconds: 2400, share: 0.25 },
        { artist: 'Artist C', seconds: 1500, share: 0.15625 },
        { artist: 'Artist D', seconds: 900, share: 0.09375 },
        { artist: 'Artist E', seconds: 600, share: 0.0625 }
      ]
    }
  };
}

test('mergeByTrack defaults false, toggles query parameter, rejects stale filter keys, and re-queries dirty state', () => {
  const h = createHarness();
  const { c, sent } = h;
  assert.equal(c.ssStats.mergeByTrack, false);

  c.ssStatsOpen();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].op, 'listening_stats');
  assert.equal(sent[0].merge_by_track, false);
  const firstReq = sent[0];

  // Accept initial response
  c.ssAcceptStats(firstReq, { personal: c.ssState.personal, response: { stats: makeAnalyticsStats() } });
  h.draw();

  // Toggle mergeByTrack on via UI pill
  const toggleBox = c.HB_STATS.find(b => b.mergeToggle);
  assert.ok(toggleBox, 'merge toggle pill must exist');
  assert.equal(toggleBox.active, false);
  c.ssStats.offset = 20; // verify offset resets to 0 on toggle
  h.click(toggleBox);

  assert.equal(c.ssStats.mergeByTrack, true);
  assert.equal(c.ssStats.offset, 0);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].merge_by_track, true);
  const inFlightReq = sent[1];

  // Toggle again while request is in flight -> sets dirty, rejects stale reply, and immediately re-queries
  c.ssStatsActivate({ mergeToggle: true });
  assert.equal(c.ssStats.mergeByTrack, false);
  assert.equal(c.ssStats.dirty, true);
  assert.equal(sent.length, 2, 'must not send concurrent request while in flight');

  // Stale response for merge_by_track=true arrives
  c.ssAcceptStats(inFlightReq, { personal: c.ssState.personal, response: { stats: makeAnalyticsStats() } });
  assert.equal(c.ssStats.data, null, 'stale response matching old filter key must be discarded');
  assert.equal(sent.length, 3, 'dirty state must re-query immediately after in-flight finishes');
  assert.equal(sent[2].merge_by_track, false);
});

test('header geometry preserves HB_STATS[0] === rank and avoids collisions at wide (980px) and narrow (380px)', () => {
  for (const width of [980, 380]) {
    const h = createHarness({ width, height: 700 });
    const { c } = h;
    c.ssStatsOpen();
    c.ssAcceptStats(h.sent[0], { personal: c.ssState.personal, response: { stats: makeAnalyticsStats() } });
    h.draw({ x: 0, y: 0, w: width, h: 700 });

    assert.equal(c.HB_STATS[0].tab, 'rank', `HB_STATS[0] must remain rank tab at width ${width}`);
    const tabs = c.HB_STATS.filter(b => b.tab);
    const merge = c.HB_STATS.find(b => b.mergeToggle);
    const presets = c.HB_STATS.filter(b => b.days);
    const fields = c.HB_STATS.filter(b => b.field);
    assert.equal(tabs.length, 3);
    assert.ok(merge);
    assert.ok(presets.length === 3 && fields.length === 2);

    // Bounds & non-overlap checks
    for (const box of [merge, ...tabs, ...presets, ...fields]) {
      assert.ok(box.x0 >= 0 && box.x1 <= width, `box within horizontal bounds at width ${width}`);
      assert.ok(box.y1 > box.y0 && box.x1 > box.x0);
    }
    for (const tb of tabs) assert.ok(!rectsOverlap(merge, tb), `merge toggle must not overlap tab at width ${width}`);
    for (const pb of presets) assert.ok(!rectsOverlap(merge, pb), `merge toggle must not overlap preset at width ${width}`);
    for (const fb of fields) assert.ok(!rectsOverlap(merge, fb), `merge toggle must not overlap date field at width ${width}`);

    if (width === 980) {
      assert.equal(merge.y0, tabs[0].y0, 'wide header places merge toggle on same row as tabs');
    } else {
      assert.ok(merge.y0 >= tabs[0].y1, 'narrow header wraps merge toggle below tabs');
      assert.ok(merge.y1 <= presets[0].y0, 'narrow header places wrapped merge toggle above date presets');
    }
  }
});

test('ssStatsNormalizeOverview handles full M1 payload and legacy overview fallback', () => {
  const h = createHarness();
  const { c } = h;
  const full = makeAnalyticsStats().overview;
  const normFull = c.ssStatsNormalizeOverview(full);
  assert.equal(normFull.total_seconds, 9600);
  assert.equal(normFull.active_days, 60);
  assert.equal(normFull.heatmap_90d.length, 90);
  assert.equal(normFull.hourly_24.length, 24);
  assert.equal(normFull.hourly_24_tracks.length, 24);
  assert.equal(normFull.top_artists.length, 5);

  // Legacy payload missing all new analytics fields
  const todayStr = c.ssStatsDate(new Date());
  const legacy = {
    seconds: 3600,
    plays: 12,
    unique: 8,
    daily: { [todayStr]: 1800 },
    artists: [{ name: 'Legacy Artist', plays: 6, seconds: 1800 }],
    albums: [{ name: 'Legacy Album', artist: 'Legacy Artist', plays: 6, seconds: 1800 }]
  };
  const normLegacy = c.ssStatsNormalizeOverview(legacy);
  assert.equal(normLegacy.total_seconds, 3600);
  assert.equal(normLegacy.daily_avg_seconds, 3600 / 90);
  assert.equal(normLegacy.heatmap_90d.length, 90);
  assert.equal(normLegacy.heatmap_90d[89].date, todayStr);
  assert.equal(normLegacy.heatmap_90d[89].seconds, 1800);
  assert.equal(normLegacy.active_days, 1);
  assert.equal(normLegacy.hourly_24.length, 24);
  assert.equal(normLegacy.hourly_24_tracks.length, 24);
  assert.equal(normLegacy.top_artists.length, 1);
  assert.equal(normLegacy.top_artists[0].artist, 'Legacy Artist');
  assert.equal(normLegacy.top_artists[0].share, 0.5);
});

function renderedLines(draws) {
  const byY = new Map();
  for (const t of draws.texts) {
    const key = Math.round(t.y);
    if (!byY.has(key)) byY.set(key, []);
    byY.get(key).push(t);
  }
  const lines = [];
  for (const row of byY.values()) {
    row.sort((a, b) => a.x - b.x);
    lines.push(row.map(r => r.s).join(''));
  }
  return lines;
}

test('an explicitly empty 90-day artist ranking stays empty', () => {
  const { c } = createHarness();
  const overview = makeAnalyticsStats().overview;
  Object.assign(overview, { total_seconds: 0, top_artists: [], artists: [{ name: 'Earlier', seconds: 120 }] });
  assert.equal(c.ssStatsNormalizeOverview(overview).top_artists.length, 0);
});

test('the selected range is visible instead of repeating unrelated history bounds', () => {
  const h=createHarness({height:2000});
  const stats=makeAnalyticsStats();
  h.c.ssStatsOpen();
  const {from,to}=h.c.ssStats;
  Object.assign(stats,{first:'2020-01-01',last:'2020-02-01'});
  stats.overview.period={from,to,top_artists:[],hourly_24:[],daily_tracks:{}};
  h.c.ssAcceptStats(h.sent[0],{response:{stats}});
  h.c.ssStatsActivate({tab:'overview'});
  h.draw();
  const lines=renderedLines(h.draws);
  assert.ok(lines.some(t=>t.includes(from)&&t.includes(to)));
  assert.ok(lines.some(t=>t.includes('所选 30 天听歌热力图')));
  assert.ok(!lines.some(t=>t.includes('近 90 天听歌热力图')||t.includes(stats.first)));
});

test('a selected week uses one horizontal strip with a distinct day target per cell',()=>{
 const h=createHarness({height:1700});
 const stats=makeAnalyticsStats();
 h.c.ssStatsOpen();
 const [from,to]=h.c.ssStatsRange(7);
 h.c.ssStats.from=from;h.c.ssStats.to=to;
 stats.overview.period={from,to,daily_tracks:{}};
 h.c.ssStats.data=stats;h.c.ssStats.tab='overview';h.draw();
 const days=h.c.HB_STATS.filter(b=>b.heatmapCell);
 assert.equal(days.length,7);
 assert.equal(new Set(days.map(d=>d.y0)).size,1);
 assert.ok(days.every((d,i)=>!i||d.x0>days[i-1].x1));
});
test('selected-period plays and unique tracks are labeled separately from the 90-day recap', () => {
  const h = createHarness({ height: 2000 });
  const stats = makeAnalyticsStats();
  Object.assign(stats.overview, { plays: 997, unique: 537 });
  h.c.ssStatsOpen();
  h.c.ssAcceptStats(h.sent[0], { response: { stats } });
  h.c.ssStatsActivate({ tab: 'overview' });
  h.draw();
  const lines = renderedLines(h.draws);
  assert.ok(lines.some(line => line.includes('所选日期') && line.includes('997') && line.includes('537')));
  assert.ok(!lines.some(line => line.includes('近 90 天') && line.includes('997')));
});

test('real normal and fullscreen Tab targets skip passive heatmap and hourly hints', () => {
  for (const fsMode of [false, true]) {
    const h = createHarness({ fsMode, fsView: 'stats', height: 1600 });
    h.c.ssStatsOpen();
    h.c.ssAcceptStats(h.sent[0], { response: { stats: makeAnalyticsStats() } });
    h.c.ssStatsActivate({ tab: 'overview' });
    if (fsMode) h.drawFs(); else h.draw();
    const statsTargets = h.c.ssKeyboardTargets().filter(target => target.kind === 'stat');
    assert.ok(statsTargets.some(target => target.box.mergeToggle));
    assert.equal(statsTargets.filter(target => target.box.hoverOnly).length, 0);
  }
});

test('overview renders 90d heatmap, 24h distribution, top 5 artists, hoverSig tooltips, and ignores hoverOnly clicks', () => {
  const h = createHarness({ width: 980, height: 1100 });
  const { c, draws } = h;
  c.ssStatsOpen();
  c.ssAcceptStats(h.sent[0], { personal: c.ssState.personal, response: { stats: makeAnalyticsStats() } });
  c.ssStatsActivate({ tab: 'overview' });
  h.draw();

  const hmCells = c.HB_STATS.filter(b => b.heatmapCell);
  const hrBars = c.HB_STATS.filter(b => b.hourBucket !== undefined);
  assert.equal(hmCells.length, 90, '90 heatmap cells must be registered in HB_STATS');
  assert.equal(hrBars.length, 24, '24 hour distribution bars must be registered in HB_STATS');
  assert.ok(hmCells.every(b => b.hoverOnly === !(b.heatmapCell.seconds > 0) && b.x1 <= 980 && b.x0 >= 0));
  assert.ok(hrBars.every(b => b.hoverOnly === true && b.x1 <= 980 && b.x0 >= 0));

  // Verify ticks & top 5 artists labels (joining multi-script runs on the same y line)
  const lines = renderedLines(draws);
  const allText = lines.join('\n');
  assert.ok(allText.includes('总收听时长') && allText.includes('日均收听') && allText.includes('活跃天数'));
  assert.ok(allText.includes('近 90 天听歌热力图'));
  assert.ok(allText.includes('24 小时听歌时段分布'));
  assert.ok(allText.includes('Top 5 歌手占比'));
  for (const tick of ['00', '06', '12', '18', '23']) assert.ok(draws.texts.some(t => t.s === tick), `tick ${tick} drawn`);
  for (const art of ['Artist A', 'Artist B', 'Artist C', 'Artist D', 'Artist E']) assert.ok(allText.includes(art), `${art} drawn`);

  // Hovering a non-zero heatmap cell triggers real app.js hoverSig and draws tooltip
  const activeCell = hmCells.find(b => b.heatmapCell.seconds > 0);
  assert.ok(activeCell);
  c.mx = Math.floor((activeCell.x0 + activeCell.x1) / 2);
  c.my = Math.floor((activeCell.y0 + activeCell.y1) / 2);
  const sigCell = c.hoverSig(c.mx, c.my);
  assert.ok(sigCell.startsWith('stats-'), 'app.js hoverSig detects hovered heatmap cell');
  h.draw();
  const expectedHmTip = activeCell.heatmapCell.date + ' · ' + c.ssStatsTime(activeCell.heatmapCell.seconds) + ' · ' + activeCell.heatmapCell.tracks + ' 首';
  assert.ok(renderedLines(draws).some(line => line.includes(expectedHmTip)), 'heatmap hover tooltip renders date, duration, and tracks');

  const sentBefore = h.sent.length;

  // Hovering hour 14 bar triggers hoverSig and draws hour tooltip
  const hour14 = hrBars.find(b => b.hourBucket === 14);
  assert.ok(hour14);
  c.mx = Math.floor((hour14.x0 + hour14.x1) / 2);
  c.my = Math.floor((hour14.y0 + hour14.y1) / 2);
  const sigHour = c.hoverSig(c.mx, c.my);
  assert.ok(sigHour.startsWith('stats-'), 'app.js hoverSig detects hovered hour bar');
  h.draw();
  assert.ok(renderedLines(draws).some(line => line.includes('14:00') && line.includes('12 首')), '24h hover tooltip renders hour details');
  h.click(hour14);
  assert.equal(h.sent.length, sentBefore, 'clicking hoverOnly hour bar must not reload stats');
  const period=[c.ssStats.from,c.ssStats.to];
  h.click(activeCell);
  assert.equal(c.ssStats.tab,'rank');
  assert.equal(c.ssStats.from,activeCell.heatmapCell.date);
  assert.equal(c.ssStats.to,c.ssStats.from);
  c.ssStatsActivate({tab:'overview'});
  assert.deepEqual([c.ssStats.from,c.ssStats.to],period);
});

test('overview adapts to light/dark themes, high DPI (1.5x), fullscreen drawFsStats, and scroll clipping', () => {
  // Light vs Dark color differentiation
  const hLight = createHarness({ appearance: 'light', density: 1.5, width: 1200, height: 900 });
  const hDark = createHarness({ appearance: 'dark', density: 1.5, width: 1200, height: 900 });
  for (const h of [hLight, hDark]) {
    h.c.ssStatsOpen();
    h.c.ssAcceptStats(h.sent[0], { personal: h.c.ssState.personal, response: { stats: makeAnalyticsStats() } });
    h.c.ssStatsActivate({ tab: 'overview' });
    h.draw();
    assert.equal(h.c.HB_STATS.filter(b => b.heatmapCell).length, 90);
    assert.equal(h.c.HB_STATS.filter(b => b.hourBucket !== undefined).length, 24);
  }
  assert.notEqual(hLight.c.COL.elev, hDark.c.COL.elev, 'light and dark themes use distinct card colors');
  assert.notEqual(hLight.c.COL.green, hDark.c.COL.green, 'light and dark themes use distinct accent colors');

  // Fullscreen drawFsStats + hoverSig
  const hFs = createHarness({ fsMode: true, fsView: 'stats', width: 1280, height: 800 });
  hFs.c.ssStatsOpen();
  hFs.c.ssAcceptStats(hFs.sent[0], { personal: hFs.c.ssState.personal, response: { stats: makeAnalyticsStats() } });
  hFs.c.ssStatsActivate({ tab: 'overview' });
  hFs.drawFs(720);
  const fsCells = hFs.c.HB_STATS.filter(b => b.heatmapCell);
  assert.ok(fsCells.length > 0 && hFs.c.HB_FS.some(b => b.act === 'stats-back'));
  hFs.c.mx = Math.floor((fsCells[0].x0 + fsCells[0].x1) / 2);
  hFs.c.my = Math.floor((fsCells[0].y0 + fsCells[0].y1) / 2);
  assert.ok(hFs.c.hoverSig(hFs.c.mx, hFs.c.my).startsWith('stats'), 'fullscreen hoverSig detects heatmap cell');

  // Scroll clipping: short viewport height (460px) scrolled down clamps HB_STATS hitboxes inside [top, end]
  const hScroll = createHarness({ width: 900, height: 460 });
  hScroll.c.ssStatsOpen();
  hScroll.c.ssAcceptStats(hScroll.sent[0], { personal: hScroll.c.ssState.personal, response: { stats: makeAnalyticsStats() } });
  hScroll.c.ssStatsActivate({ tab: 'overview' });
  hScroll.c.ssStatsScroll = 140;
  hScroll.c.ssStatsScrollT = 140;
  hScroll.draw({ x: 0, y: 0, w: 900, h: 460 });
  const dateField = hScroll.c.HB_STATS.find(b => b.field === 'from');
  assert.ok(dateField);
  const hoverBoxes = hScroll.c.HB_STATS.filter(b => b.hoverOnly);
  assert.ok(hoverBoxes.every(b => b.y0 >= dateField.y1 && b.y1 <= 460), 'scroll clamps hoverOnly hitboxes inside viewport');
});

test('responsive geometry across [250, 260, 360, 420, 1400] x dpi [1.0, 1.5, 2.0] x [light, dark] has zero overflows, collapses, or overlaps', () => {
  function assertLayoutInBounds(c, draws, width, height, ctxTag) {
    for (const t of draws.texts) {
      assert.ok(Number.isFinite(t.x) && Number.isFinite(t.y) && Number.isFinite(t.w) && Number.isFinite(t.h), `finite text coords (${ctxTag}): ${t.s}`);
      assert.ok(t.w > 0 && t.h > 0, `positive text box (${ctxTag}): ${t.s}`);
      assert.ok(t.x >= 0 && t.x + t.w <= width, `text "${t.s}" [${t.x}..${t.x + t.w}] <= ${width} (${ctxTag})`);
    }
    for (const rc of draws.rects) {
      assert.ok(Number.isFinite(rc.x) && Number.isFinite(rc.y) && Number.isFinite(rc.w) && Number.isFinite(rc.h), `finite rect (${ctxTag})`);
      assert.ok(rc.w > 0 && rc.h > 0, `positive rect (${ctxTag}): ${JSON.stringify(rc)}`);
      assert.ok(rc.x >= 0 && rc.x + rc.w <= width, `rect [${rc.x}..${rc.x + rc.w}] <= ${width} (${ctxTag})`);
      assert.ok(rc.y >= 0 && rc.y + rc.h <= height, `rect y [${rc.y}..${rc.y + rc.h}] <= ${height} (${ctxTag})`);
    }
    const interactive = c.HB_STATS.filter(b => !b.hoverOnly);
    for (let i = 0; i < interactive.length; i++) {
      const a = interactive[i];
      assert.ok(a.x0 >= 0 && a.x1 <= width && a.y0 >= 0 && a.y1 <= height, `HB_STATS in bounds (${ctxTag}): ${JSON.stringify(a)}`);
      assert.ok(a.x1 > a.x0 && a.y1 > a.y0, `HB_STATS non-empty (${ctxTag})`);
      for (let j = i + 1; j < interactive.length; j++) {
        assert.ok(!rectsOverlap(a, interactive[j]), `HB_STATS overlap between ${JSON.stringify(a)} and ${JSON.stringify(interactive[j])} (${ctxTag})`);
      }
    }
  }

  for (const appearance of ['light', 'dark']) {
    for (const density of [1.0, 1.5, 2.0]) {
      for (const width of [250, 260, 360, 420, 1400]) {
        const height = 1600;
        const h = createHarness({ appearance, density, width, height });
        const { c, draws } = h;
        c.ssStatsOpen();
        const stats = makeAnalyticsStats();
        stats.progress = {
          strategy: 'round',
          source: 'Main Library',
          attempted: 42,
          total: 100,
          remaining: 58,
          point: { x: 0.55, y: 0.62 },
          first: [3, 2, 3],
          distribution: [58, 25, 17]
        };
        c.ssAcceptStats(h.sent[0], { personal: c.ssState.personal, response: { stats } });

        for (const tab of ['rank', 'overview', 'progress']) {
          const tabHeight = tab === 'overview' ? 3600 : height;
          c.H = tabHeight;
          c.ssStatsActivate({ tab });
          c.mx = -1;
          c.my = -1;
          h.draw({ x: 0, y: 0, w: width, h: tabHeight });

          const ctxTag = `${appearance} dpi=${density} w=${width} tab=${tab}`;
          assertLayoutInBounds(c, draws, width, tabHeight, ctxTag);

          // Date inputs never collapse below 24px
          const fields = c.HB_STATS.filter(b => b.field);
          assert.equal(fields.length, 2, `2 date fields (${ctxTag})`);
          for (const f of fields) {
            assert.ok(f.x1 - f.x0 >= 24, `date field width ${f.x1 - f.x0} >= 24 (${ctxTag})`);
          }

          // Heatmap gridW <= hmAvailW (cells fit inside card horizontal padding)
          if (tab === 'overview') {
            const hmCells = c.HB_STATS.filter(b => b.heatmapCell);
            assert.equal(hmCells.length, 90, `90 heatmap cells (${ctxTag})`);
            const padX = c.M && c.M.cpad ? c.M.cpad : Math.round(24 * density);
            const cardInnerW = Math.max(120, width - padX * 2);
            const hmCp = Math.min(Math.round(16 * density), Math.max(6, Math.floor(cardInnerW * 0.08)));
            const hmMinX = Math.min(...hmCells.map(b => b.x0));
            const hmMaxX = Math.max(...hmCells.map(b => b.x1));
            assert.ok(hmMinX >= padX + hmCp, `hmMinX ${hmMinX} >= ${padX + hmCp} (${ctxTag})`);
            assert.ok(hmMaxX <= padX + cardInnerW - hmCp, `hmMaxX ${hmMaxX} <= ${padX + cardInnerW - hmCp} (${ctxTag})`);

            // Also probe hover tooltip on first active heatmap cell and hour 14 bar at narrow high-DPI
            const firstActive = hmCells.find(b => b.heatmapCell.seconds > 0);
            if (firstActive) {
              c.mx = Math.floor((firstActive.x0 + firstActive.x1) / 2);
              c.my = Math.floor((firstActive.y0 + firstActive.y1) / 2);
              h.draw({ x: 0, y: 0, w: width, h: tabHeight });
              for (const t of draws.texts) {
                assert.ok(t.x >= 0 && t.x + t.w <= width, `hovered hm text "${t.s}" [${t.x}..${t.x + t.w}] <= ${width} (${ctxTag})`);
              }
            }
          }
        }
        c.H = height;

        // Multi-page rank pager (total: 45, limit: 20 => 3 pages) on page 1 and page 2
        c.ssStatsActivate({ tab: 'rank' });
        c.mx = -1;
        c.my = -1;
        for (const offset of [0, 20]) {
          c.ssStats.offset = offset;
          c.ssStats.data = Object.assign({}, stats, { total: 45 });
          h.draw({ x: 0, y: 0, w: width, h: height });
          const pagerTag = `${appearance} dpi=${density} w=${width} rank-pager offset=${offset}`;
          assertLayoutInBounds(c, draws, width, height, pagerTag);
          const pageBoxes = c.HB_STATS.filter(b => b.page !== undefined);
          assert.equal(pageBoxes.length, offset === 0 ? 1 : 2, `expected active pager buttons (${pagerTag})`);
        }
        c.ssStats.offset = 0;

        // emptyRank cases: recording=false (pausedEmpty & non-paused) and recording=true
        for (const scenario of [
          { name: 'empty-paused', recording: false, first: '', last: '' },
          { name: 'empty-rec-off-with-dates', recording: false, first: '2026-06-01', last: '2026-06-15' },
          { name: 'empty-rec-on', recording: true, first: '2026-06-01', last: '2026-06-15' }
        ]) {
          c.ssStats.data = Object.assign({}, stats, {
            rows: [],
            total: 0,
            recording: scenario.recording,
            first: scenario.first,
            last: scenario.last
          });
          h.draw({ x: 0, y: 0, w: width, h: height });
          const emptyTag = `${appearance} dpi=${density} w=${width} ${scenario.name}`;
          assertLayoutInBounds(c, draws, width, height, emptyTag);
          const settingsBtn = c.HB_STATS.find(b => b.settings);
          if (!scenario.recording) {
            assert.ok(settingsBtn, `settings button rendered when recording=false (${emptyTag})`);
          } else {
            assert.equal(settingsBtn, undefined, `no settings button when recording=true (${emptyTag})`);
          }
        }
      }
    }
  }
});

test('small-window overview and progress stack card headers onto a second line so right-side text never clips', () => {
  const h = createHarness({ width: 420, height: 1800, appearance: 'dark' });
  const { c, draws } = h;
  c.ssStatsOpen();
  const stats = makeAnalyticsStats();
  stats.progress = {
    strategy: 'round',
    source: 'Main Library',
    attempted: 42,
    total: 100,
    remaining: 58,
    point: { x: 0.55, y: 0.62 },
    first: [3, 2, 3],
    distribution: [58, 25, 17]
  };
  c.ssAcceptStats(h.sent[0], { personal: c.ssState.personal, response: { stats } });

  c.ssStatsActivate({ tab: 'overview' });
  h.draw({ x: 0, y: 0, w: 420, h: 1800 });
  const hmTitle = draws.texts.find(t => t.s.includes('听歌热力图'));
  const hmSummary = draws.texts.find(t => t.s.includes('活跃 ') && t.y >= hmTitle.y);
  assert.ok(hmTitle && hmSummary, 'heatmap title and summary both render');
  assert.ok(hmSummary.y > hmTitle.y, 'small-window heatmap stacks summary underneath title');
  assert.ok(hmSummary.x + hmSummary.w <= 420, 'stacked heatmap summary stays within small viewport');

  const hrTitle = draws.texts.find(t => t.s.includes('听歌时段分布'));
  const hrPeak = draws.texts.find(t => t.s.includes('高峰'));
  assert.ok(hrTitle && hrPeak, 'hourly title and peak summary both render');
  assert.ok(hrPeak.y > hrTitle.y, 'small-window hourly card stacks peak summary underneath title');

  c.ssStatsActivate({ tab: 'progress' });
  h.draw({ x: 0, y: 0, w: 420, h: 1000 });
  const covTitle = draws.texts.find(t => t.s.includes('本轮覆盖'));
  const covDetail = draws.texts.find(t => t.s.includes('已尝试'));
  assert.ok(covTitle && covDetail, 'progress coverage title and detail both render');
  assert.ok(covDetail.y > covTitle.y, 'small-window progress card stacks coverage detail below headline');
  assert.ok(covDetail.x + covDetail.w <= 420, 'stacked progress detail stays inside viewport');
});

console.log(`${passed} stats analytics UI checks passed`);
