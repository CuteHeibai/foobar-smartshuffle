const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const THEME = path.resolve(__dirname, '../theme/verdant');

function makeHarness(animProp = 1, reducedMotion = false) {
  let now = 1000;
  let intervalId = 0;
  let activeIntervals = 0;
  let intervalFn = null;
  let intervalMs = 0;
  const repaints = { main: 0, mainScroll: 0, nav: 0, queue: 0, bar: 0, all: 0, rects: [], invalidations: 0 };
  const props = new Map([['Display: animations', animProp]]);
  const sandbox = {
    console, Math, Object, Array, Number, String, Boolean, isFinite,
    Date: { now: () => now },
    ssReducedMotion: reducedMotion,
    W: 1400, H: 900, fsMode: false,
    window: {
      GetProperty: (k, d) => (props.has(k) ? props.get(k) : d),
      SetProperty: (k, v) => props.set(k, v),
      SetInterval: (fn, ms) => { activeIntervals++; intervalFn = fn; intervalMs = ms; return ++intervalId; },
      ClearInterval: () => { activeIntervals = Math.max(0, activeIntervals - 1); intervalFn = null; },
      RepaintRect: (x, y, w, h) => { repaints.rects.push({ x, y, w, h }); }
    },
    ssInvalidateRowRasters: () => { repaints.invalidations++; },
    repaintMain: (scrollOnly) => { repaints.main++; if (scrollOnly) repaints.mainScroll++; else repaints.invalidations++; },
    repaintNav: () => { repaints.nav++; },
    repaintQueue: (scrollOnly) => { repaints.queue++; if (!scrollOnly) repaints.invalidations++; },
    repaintBar: () => { repaints.bar++; },
    repaintAll: () => { repaints.all++; repaints.invalidations++; }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const code = fs.readFileSync(path.join(THEME, 'ui/anim.js'), 'utf8').replace(/^\uFEFF/, '');
  vm.runInContext(code, sandbox, { filename: 'ui/anim.js' });
  return {
    c: sandbox,
    repaints,
    get activeIntervals() { return activeIntervals; },
    get intervalMs() { return intervalMs; },
    step(ms) { now += ms; if (intervalFn) intervalFn(); }
  };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('PASS', name);
}

test('single 16ms timer drives multiple animations and auto-stops when settled', () => {
  const h = makeHarness();
  let lastA = 0, lastB = 0, doneA = false;
  h.c.ssAnimEase('a', 1, 100, { from: 0, zone: 'bar', onUpdate: v => { lastA = v; }, onDone: () => { doneA = true; } });
  h.c.ssAnimSpring('b', 100, { from: 0, zone: 'queue', omega: 24, epsilon: 0.2, onUpdate: v => { lastB = v; } });
  assert.strictEqual(h.activeIntervals, 1, 'exactly one shared timer');
  assert.ok(h.intervalMs > 0 && h.intervalMs <= 16, 'timer interval within one 16ms frame quantum');
  for (let i = 0; i < 40; i++) h.step(16);
  assert.strictEqual(doneA, true);
  assert.strictEqual(lastA, 1);
  assert.strictEqual(lastB, 100);
  assert.strictEqual(h.activeIntervals, 0, 'timer stops once all animations settle');
  assert.strictEqual(h.repaints.invalidations, 0, 'animations must not invalidate row rasters');
  assert.strictEqual(h.repaints.all, 0, 'zone-scoped animations must not repaintAll');
  assert.ok(h.repaints.bar > 0 && h.repaints.queue > 0 && h.repaints.nav === 0, 'only target zones repainted');
});

test('critically damped spring is framerate-independent and preserves velocity on retarget', () => {
  const h1 = makeHarness(), h2 = makeHarness();
  h1.c.ssAnimSpring('s', 100, { from: 0, omega: 18, epsilon: 0.01 });
  h2.c.ssAnimSpring('s', 100, { from: 0, omega: 18, epsilon: 0.01 });
  h1.step(16); h1.step(16); // two 16ms frames = 32ms
  h2.step(32);              // one 32ms frame = 32ms
  const v1 = h1.c.ssAnimGet('s', 0), v2 = h2.c.ssAnimGet('s', 0);
  assert.ok(Math.abs(v1 - v2) < 1e-6, `analytical spring must be dt-independent (${v1} vs ${v2})`);
  // Retarget mid-flight: velocity stays continuous (non-zero)
  const beforeVel = h1.c.ssAnimMap['s'].velocity;
  assert.ok(beforeVel > 100, 'spring has positive velocity mid-flight');
  h1.c.ssAnimSpring('s', 200, { omega: 18, epsilon: 0.01 });
  assert.strictEqual(h1.c.ssAnimMap['s'].velocity, beforeVel, 'retargeting preserves continuous velocity');
});

test('underdamped springs overshoot once visibly, settle exactly, and retain velocity on reversal', () => {
  const h = makeHarness();
  const samples = [];
  const opts = { from: 0, omega: 28, damping: 0.8, epsilon: 0.0001, onUpdate: v => samples.push(v) };
  h.c.ssAnimSpring('s', 1, opts);
  for (let i = 0; i < 100; i++) h.step(8);
  const peak = Math.max(...samples);
  assert.ok(peak > 1.014 && peak < 1.016, 'peak matches the analytical damping ratio');
  assert.strictEqual(samples.at(-1), 1);
  assert.strictEqual(h.activeIntervals, 0);
  h.c.ssAnimSpring('s', 1, opts);
  h.step(40);
  const {value, velocity} = h.c.ssAnimMap.s;
  h.c.ssAnimSpring('s', 0, opts);
  assert.strictEqual(h.c.ssAnimMap.s.value, value);
  assert.strictEqual(h.c.ssAnimMap.s.velocity, velocity);
  h.c.ssReducedMotion = true;
  h.step(16);
  assert.strictEqual(samples.at(-1), 0);
  assert.strictEqual(h.activeIntervals, 0);
});

test('analytical spring uses elapsed time even after a delayed frame', () => {
  for (const damping of [0.8, 1]) {
    const a = makeHarness(), b = makeHarness();
    const opts = { from: 0, omega: 20, damping, epsilon: 1e-8 };
    for (const h of [a, b]) h.c.ssAnimSpring('s', 1, opts);
    a.step(128);
    for (let n = 0; n < 8; n++) b.step(16);
    assert.ok(Math.abs(a.c.ssAnimMap.s.value - b.c.ssAnimMap.s.value) < 1e-10);
    assert.ok(Math.abs(a.c.ssAnimMap.s.velocity - b.c.ssAnimMap.s.velocity) < 1e-10);
    if (damping === 1) {
      for (let n = 0; n < 120; n++) {
        assert.ok(b.c.ssAnimGet('s', 1) <= 1);
        b.step(16);
      }
    }
  }
});

test('settings switches, segments and tabs share the localized spring clock', () => {
  const h = makeHarness();
  vm.runInContext(fs.readFileSync(path.join(THEME, 'views/settings.js'), 'utf8'), h.c);
  h.c.view = 'settings';
  const keys = ['sw-auto', 'seg-crossfade', 'tab'];
  const damaged = new Set();
  h.c.ssSettingsQueueWidgets = ids => { ids.forEach(id => damaged.add(id)); return true; };
  for (const key of keys) h.c.ssSettingsAnimStart(key, 0, 1, 175);
  const entries = Object.values(h.c.ssAnimMap);
  assert.strictEqual(entries.length, 3);
  assert.ok(entries.every(e => e.mode === 'spring' && e.omega === 26 && e.damping === 0.82));
  h.step(48);
  for (const key of keys) {
    const val = h.c.ssSettingsAnimVal(key, 1);
    assert.ok(val > 0 && val < 1);
    assert.ok(damaged.has(key));
  }
  assert.strictEqual(h.activeIntervals, 1);
  assert.strictEqual(h.repaints.invalidations, 0);
});

test('settings controls honor both motion switches immediately', () => {
  for (const h of [makeHarness(0, false), makeHarness(1, true)]) {
    vm.runInContext(fs.readFileSync(path.join(THEME, 'views/settings.js'), 'utf8'), h.c);
    h.c.view = 'settings';
    h.c.ssSettingsAnimStart('seg-crossfade', 0, 2, 175);
    assert.strictEqual(h.c.ssSettingsAnimVal('seg-crossfade', 2), 2);
    assert.strictEqual(h.activeIntervals, 0);
  }
});

test('cubic-bezier(0.25,0.1,0.25,1) is smooth and monotonic on [0,1]', () => {
  const h = makeHarness();
  assert.strictEqual(h.c.ssAnimEaseCurve(0), 0);
  assert.strictEqual(h.c.ssAnimEaseCurve(1), 1);
  let prev = 0;
  for (let i = 1; i <= 20; i++) {
    const cur = h.c.ssAnimEaseCurve(i / 20);
    assert.ok(cur >= prev && cur <= 1, `monotonic at ${i / 20}`);
    prev = cur;
  }
  // Ease starts faster than linear and decelerates cleanly
  assert.ok(h.c.ssAnimEaseCurve(0.5) > 0.75);
});

test('reduced motion and Display: animations=0 snap directly to target without starting timer', () => {
  for (const h of [makeHarness(0, false), makeHarness(1, true)]) {
    let val = -1, done = false;
    const ret = h.c.ssAnimSpring('k', 42, { from: 0, zone: 'bar', onUpdate: v => { val = v; }, onDone: () => { done = true; } });
    assert.strictEqual(ret, 42);
    assert.strictEqual(val, 42);
    assert.strictEqual(done, true);
    assert.strictEqual(h.activeIntervals, 0);
  }
});

test('rect-scoped animation repaints only its exact rectangle', () => {
  const h = makeHarness();
  h.c.ssAnimEase('pill', 1, 80, { from: 0, zone: 'rect', rect: { x: 10, y: 20, w: 60, h: 30 } });
  h.step(16);
  assert.strictEqual(h.repaints.rects.length, 1);
  assert.deepStrictEqual(h.repaints.rects[0], { x: 10, y: 20, w: 60, h: 30 });
  assert.strictEqual(h.repaints.main, 0);
  assert.strictEqual(h.repaints.bar, 0);
});

test('fs_lyrics zone repaints only fullscreen lyrics rect instead of repaintAll', () => {
  const h = makeHarness();
  let fsLyricRepaints = 0;
  h.c.fsMode = true;
  h.c.ssRepaintFsLyrics = () => { fsLyricRepaints++; return true; };
  h.c.ssAnimEase('lyrics:highlight', 1, 180, { from: 0, zone: 'fs_lyrics' });
  h.step(16);
  assert.strictEqual(fsLyricRepaints, 1);
  assert.strictEqual(h.repaints.all, 0);
});

test('page transition composites offscreen bitmaps with spring slide+fade without re-running views', () => {
  const h = makeHarness();
  const motionSrc = fs.readFileSync(path.join(THEME, 'ui/motion.js'), 'utf8');
  vm.runInContext(motionSrc, h.c, { filename: 'motion.js' });
  let rowInvalidations = 0;
  h.c.ssInvalidateRowRasters = () => { rowInvalidations++; };
  h.c.W = 1200; h.c.H = 800; h.c.fsMode = false; h.c.view = 'home'; h.c.rightTab = 'queue';
  h.c.viewArtist = ''; h.c.ssRightOpen = true; h.c.R = { main: { x: 240, y: 44, w: 600, h: 660 }, queue: { x: 840, y: 44, w: 340, h: 660 } };
  h.c.plman = { ActivePlaylist: 0 };
  h.c.dirtyAll = false; h.c.anyDirty = () => false; h.c.ssModal = false; h.c.ssPopup = null;
  h.c.renameEdit = null; h.c.confirmDel = null; h.c.dupPrompt = null; h.c.rgPrompt = null;
  h.c.sgMenuOpen = false; h.c.plSortMenuOpen = false;
  h.c.gdi = { CreateImage: (w, h) => ({ Width: w, Height: h, Dispose() {} }) };
  const oldSnap = { tag: 'old', Dispose() {} };
  const sceneImg = { tag: 'scene', Width: 1200, Height: 800, Clone: () => oldSnap, Dispose() {} };
  h.c.ssSceneImage = sceneImg; h.c.ssSceneW = 1200; h.c.ssSceneH = 800;
  h.c.ssSceneKey = h.c.ssSceneTransitionKey();
  h.c.view = 'playlist';
  h.c.ssCaptureTransition();
  assert.strictEqual(h.c.ssTransImg, oldSnap);
  assert.strictEqual(rowInvalidations, 0);
  const draws = [];
  const gr = { DrawImage(img, dx, dy, dw, dh, sx, sy, sw, sh, angle, alpha) { draws.push({ tag: img.tag, dx, dy, dw, dh, sy, sh, alpha }); } };
  h.step(60); // advance 60ms into 240ms transition
  h.c.ssDrawTransitions(gr);
  const sceneSlide = draws.find(d => d.tag === 'scene' && d.dx === 240);
  assert.ok(sceneSlide && sceneSlide.dy > 44 && sceneSlide.dy <= 54, 'new view slides up by <=10px inside main rect');
  assert.ok(sceneSlide.alpha > 0 && sceneSlide.alpha < 255, 'new view fades in smoothly');
  assert.strictEqual(h.activeIntervals, 1, 'uses unified ssAnim manager');
  h.step(600); // settled
  assert.strictEqual(h.activeIntervals, 0, 'settled transition releases the clock even if its final paint is delayed');
  draws.length = 0;
  h.c.ssDrawTransitions(gr);
  assert.strictEqual(h.c.ssTransImg, null, 'transition cleans up after settling');
  assert.strictEqual(h.activeIntervals, 0);
  assert.strictEqual(rowInvalidations, 0, 'transition never invalidates row rasters');
});

test('an interrupted page transition starts from the last painted composite', () => {
  const h = makeHarness();
  const c = h.c;
  vm.runInContext(fs.readFileSync(path.join(THEME, 'ui/motion.js'), 'utf8'), c, { filename: 'motion.js' });
  const main = { x: 240, y: 44, w: 600, h: 660 };
  Object.assign(c, { view: 'home', viewArtist: '', rightTab: 'queue', ssRightOpen: true,
    R: { main }, plman: { ActivePlaylist: 0 }, gdi: { CreateImage() {} } });
  function graphics(layers) {
    return { SetInterpolationMode() {}, DrawImage(image, x, y, ...rest) {
      assert.equal(image.disposed, undefined, 'all sources must stay alive through compositing');
      layers.push([image.tag, x, y, ...rest]);
    } };
  }
  const scene = { tag: 'A', Clone(x, y, w, ht) {
    assert.deepStrictEqual([x, y, w, ht], [main.x, main.y, main.w, main.h]);
    const layers = [['base', this.tag]];
    return { tag: this.tag, layers, GetGraphics: () => graphics(layers), ReleaseGraphics() {},
      Dispose() { assert.equal(this.disposed, undefined); this.disposed = true; } };
  } };
  c.ssSceneImage = scene; c.ssSceneW = c.W; c.ssSceneH = c.H;
  c.ssSceneKey = c.ssSceneTransitionKey();
  c.view = 'playlist';
  c.ssCaptureTransition();
  const first = c.ssTransImg;
  scene.tag = 'B';
  h.step(60);
  const painted = [];
  c.ssDrawTransitions(graphics(painted));
  assert.deepStrictEqual(painted.map(layer => layer[0]), ['A', 'B']);
  h.step(20); // The next repaint is pending. The monitor still shows the last sampled pixels.

  c.view = 'settings';
  c.ssCaptureTransition();
  const replacement = c.ssTransImg;
  const layers = painted.map(([tag, x, y, ...rest]) => [tag, x-main.x, y-main.y, ...rest]);
  assert.deepStrictEqual(replacement.layers, [['base', 'B'], ...layers], 'the new source reproduces the screen with the same slide and alpha');
  assert.strictEqual(first.disposed, true);
  scene.tag = 'C';
  const start = [];
  c.ssDrawTransitions(graphics(start));
  assert.deepStrictEqual(start.map(layer => layer[0]), [replacement.tag], 'the first frame displays the composite source at full opacity');
  h.step(400);
  c.ssDrawTransitions(graphics([]));
  assert.strictEqual(replacement.disposed, true);
  assert.strictEqual(h.activeIntervals, 0);
  assert.strictEqual(h.repaints.invalidations, 0);
});

test('popup spring open, hover (80ms local rect, 0 repaintAll), and close (80ms) animate via ssAnim', () => {
  const h = makeHarness();
  vm.runInContext(fs.readFileSync(path.join(THEME, 'ui/menus.js'), 'utf8'), h.c, { filename: 'menus.js' });
  h.c.W = 1200; h.c.H = 800; h.c.TBH = 40; h.c.UISCALE = 1; h.c.mx = -1; h.c.my = -1;
  h.c.R = { barY: 720, libraryScales: { nav: 1 } };
  h.c.FONT = { pl: { Size: 13 }, plSub: { Size: 11 }, card: { Size: 14 } };
  h.c.COL = {
    popup: 0xFF202020, line: 0xFF333333, shadow: 0x40000000, text: 0xFFFFFFFF, text2: 0xFFCCCCCC,
    text3: 0xFF777777, green: 0xFF0A84FF, rowHover: 0x28FFFFFF, rowActive: 0x380A84FF, dangerHover: 0xFFFF453A
  };
  h.c.ssAlpha = (c, a) => ((a & 255) << 24) | (c & 0xFFFFFF);
  h.c.ssMeasureText = (g, s) => String(s).length * 8;
  h.c.ssFillContinuousRect = () => {};
  h.c.ssStrokeContinuousRect = () => {};
  h.c.tL = () => {}; h.c.tC = () => {}; h.c.drawIcon = () => {};
  h.c.applyKeyMode = () => {}; h.c.ssDropPopupImage = () => {};
  h.c.inRect = (x, y, b) => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1;
  h.c.hit = (arr, x, y) => arr.find(b => h.c.inRect(x, y, b)) || null;
  const imgGraphics = () => ({
    SetSmoothingMode() {}, FillSolidRect() {}, DrawLine() {}, DrawImage() {}
  });
  let disposed = 0;
  h.c.gdi = {
    CreateImage: (w, ht) => ({ Width: w, Height: ht, GetGraphics: imgGraphics, ReleaseGraphics() {}, Dispose() { disposed++; } })
  };
  h.c.ssSceneImage = { Width: 1200, Height: 800 };
  const items = [{ label: '播放' }, { label: '收藏' }, { label: '属性' }];
  h.c.ssShowPopup(items, 200, 160, '', false, 'context');
  assert.strictEqual(h.c.ssPopupOpenT, 0, 'open starts at t=0');
  const draws = [];
  const gr = { SetSmoothingMode() {}, FillSolidRect() {}, DrawLine() {}, DrawImage(img, dx, dy, dw, dh, sx, sy, sw, sh, ang, alpha) { draws.push({ dx, dy, dw, dh, sw, sh, alpha }); } };
  h.c.ssDrawPopup(gr);
  h.step(60); // halfway through 120ms open
  assert.ok(h.c.ssPopupOpenT > 0.2 && h.c.ssPopupOpenT < 0.99, 'open eases over 120ms');
  draws.length = 0;
  h.c.ssDrawPopup(gr);
  assert.ok(draws.length === 1 && draws[0].dw < draws[0].sw && draws[0].alpha > 0 && draws[0].alpha < 255, 'open scales 0.96->1 and fades 0->255');
  h.step(140); // first overshoot
  assert.ok(h.c.ssPopupOpenT > 1);
  draws.length = 0;
  h.c.ssDrawPopup(gr);
  assert.ok(draws.length === 1 && draws[0].alpha === 255);
  h.step(500);
  assert.strictEqual(h.c.ssPopupOpenT, 1);
  // Hover move within same level must NOT trigger repaintAll()
  h.repaints.all = 0;
  h.repaints.rects.length = 0;
  const row1 = h.c.SS_MENU_HB[1];
  h.c.ssPopupMove(row1.x0 + 10, row1.y0 + 10);
  assert.strictEqual(h.repaints.all, 0, 'popup hover never calls repaintAll');
  h.step(40);
  assert.ok(h.repaints.rects.length > 0, 'popup hover uses localized RepaintRect');
  assert.strictEqual(h.repaints.all, 0);
  h.step(40); h.step(20);
  // Close runs 80ms animation and disposes snapshot
  h.repaints.all = 0;
  const disposedBefore = disposed;
  h.c.ssClosePopup();
  assert.strictEqual(h.c.ssPopup, null, 'ssPopup clears immediately on close');
  assert.ok(h.c.ssPopupClosing !== null, 'closing snapshot captured');
  h.step(40);
  assert.ok(h.c.ssPopupClosing && h.c.ssPopupClosing.t > 0 && h.c.ssPopupClosing.t < 1, 'close animates over 80ms');
  h.step(40); h.step(20);
  assert.strictEqual(h.c.ssPopupClosing, null, 'closing snapshot cleared after 80ms');
  assert.ok(disposed > disposedBefore, 'closing snapshot bitmap disposed');
});

test('track rail (seek/vol) smoothly animates thickness and thumb over 140ms using local control damage', () => {
  const h = makeHarness();
  h.c.UISCALE = 1; h.c.ssDensity = 1; h.c.fsMode = false; h.c.mx = -1; h.c.my = -1; h.c.drag = null;
  h.c.ssPopup = null; h.c.ssModal = false; h.c.renameEdit = null; h.c.confirmDel = null;
  h.c.rgPrompt = null; h.c.dupPrompt = null; h.c.plSortMenuOpen = false; h.c.sgMenuOpen = false;
  h.c.hv = (x0, y0, x1, y1) => h.c.mx >= x0 && h.c.mx < x1 && h.c.my >= y0 && h.c.my < y1;
  h.c.COL = { seekbg: 0x33FFFFFF, green: 0xFF0A84FF, text: 0xFFFFFFFF, base: 0xFF141414 };
  h.c.ssAlpha = (c, a) => ((a & 255) << 24) | (c & 0xFFFFFF);
  h.c.ssSceneImage = { Width: 1400, Height: 900 };
  vm.runInContext(fs.readFileSync(path.join(THEME, 'ui/chrome.js'), 'utf8'), h.c, { filename: 'chrome.js' });
  vm.runInContext(fs.readFileSync(path.join(THEME, 'views/bar.js'), 'utf8'), h.c, { filename: 'bar.js' });
  const heights = [], thumbs = [];
  const gr = {
    SetSmoothingMode() {},
    FillSolidRect(x, y, w, ht) { heights.push(ht); },
    FillRoundRect(x, y, w, ht) { heights.push(ht); },
    FillEllipse(x, y, w, ht, col) { thumbs.push({ r: w / 2, a: (col >>> 24) & 255 }); }
  };
  h.c.HB_VOL = null;
  h.c.HB_SEEK = h.c.drawTrackBar(gr, 100, 700, 300, 6, h.c.COL.seekbg, 0.5, h.c.COL.green, h.c.COL.base, 'seek');
  const idleH = heights[0];
  assert.strictEqual(idleH, 3, 'idle rail is 3px capsule');
  assert.strictEqual(thumbs.length, 0, 'idle rail has no thumb');
  // Hover enter -> 140ms smooth expand
  h.c.mx = 200; h.c.my = 703;
  h.c.ssUpdateControlHover();
  h.step(50);
  heights.length = 0; thumbs.length = 0;
  h.c.ssPaintTrackRail(gr, h.c.HB_SEEK, true);
  assert.ok(heights[0] > idleH && heights[0] <= 6, 'mid-animation thickness smoothly grows');
  assert.ok(thumbs.length === 1 && thumbs[0].a > 0 && thumbs[0].a < 255, 'thumb fades in smoothly');
  assert.strictEqual(h.repaints.all, 0);
  assert.strictEqual(h.repaints.bar, 0, 'uses localized RepaintRect instead of repaintBar');
  h.step(50); h.step(50);
  heights.length = 0; thumbs.length = 0;
  h.c.ssPaintTrackRail(gr, h.c.HB_SEEK, true);
  assert.strictEqual(heights[0], 6, 'settled hot rail reaches full 6px thickness');
  assert.strictEqual(thumbs[0].a, 255, 'settled thumb reaches full opacity');
});

test('floating overlay scrollbar widens smoothly on hover and fades out 1s after scroll stops without invalidating row rasters', () => {
  const h = makeHarness();
  let timeouts = [];
  h.c.window.SetTimeout = (fn, ms) => { const id = timeouts.length + 1; timeouts.push({ id, fn, ms, cleared: false }); return id; };
  h.c.window.ClearTimeout = id => { const t = timeouts.find(x => x.id === id); if (t) t.cleared = true; };
  h.c.UISCALE = 1; h.c.ssDensity = 1; h.c.fsMode = false; h.c.mx = -1; h.c.my = -1; h.c.drag = null;
  h.c.ssPopup = null; h.c.ssModal = false; h.c.renameEdit = null; h.c.confirmDel = null;
  h.c.rgPrompt = null; h.c.dupPrompt = null; h.c.plSortMenuOpen = false; h.c.sgMenuOpen = false;
  h.c.HB_SEEK = null; h.c.HB_VOL = null; h.c.SB = null;
  h.c.hv = (x0, y0, x1, y1) => h.c.mx >= x0 && h.c.mx < x1 && h.c.my >= y0 && h.c.my < y1;
  h.c.ssInk = a => ((a & 255) << 24) | 0xFFFFFF;
  h.c.ssSceneImage = { Width: 1400, Height: 900 };
  h.c.ssQuietRows = true;
  vm.runInContext(fs.readFileSync(path.join(THEME, 'ui/chrome.js'), 'utf8'), h.c, { filename: 'chrome.js' });
  const rects = [];
  const gr = { FillRoundRect(x, y, w, ht, rx, ry, col) { rects.push({ w, a: (col >>> 24) & 255 }); }, FillSolidRect(x, y, w, ht, col) { rects.push({ w, a: (col >>> 24) & 255 }); } };
  h.c.drawScrollbar(gr, 800, 50, 400, 100, 1000, 400, 1400, [100, 50, 820, 450]);
  h.c.ssQuietRows = false;
  // Scroll triggers overlay visibility + 1000ms auto-fade timeout
  h.c.ssTouchScrollBar('scroll');
  assert.strictEqual(h.c.ssScrollFade.scroll, 1);
  assert.ok(timeouts.some(t => !t.cleared && t.ms === 1000), 'schedules 1000ms idle fade-out');
  rects.length = 0;
  h.c.ssPaintScrollRail(gr, h.c.ssScrollGeometry.scroll, 1);
  assert.strictEqual(rects[0].w, 3, 'idle floating scrollbar is 3px wide');
  // Fire 1000ms timeout -> fades out smoothly over 200ms without invalidating row rasters
  const fadeTimer = timeouts.find(t => !t.cleared && t.ms === 1000);
  fadeTimer.fn();
  h.step(50); h.step(50);
  assert.ok(h.c.ssScrollFade.scroll > 0 && h.c.ssScrollFade.scroll < 1, 'fades smoothly after 1s');
  h.step(50); h.step(50); h.step(50);
  assert.strictEqual(h.c.ssScrollFade.scroll, 0, 'completely hidden after fade');
  assert.strictEqual(h.repaints.invalidations, 0, 'never invalidates row rasters');
  assert.strictEqual(h.repaints.main, 0, 'only repaints scrollbar strip');
});

test('play button smoothly eases hover scale (1.0->1.06) and press scale (0.96) with a spring', () => {
  const h = makeHarness();
  assert.strictEqual(h.c.ssBtnAnim('play', 1.0, 120, 'bar'), 1.0);
  // Hover -> 1.06
  h.c.ssBtnAnim('play', 1.06, 120, 'bar');
  h.step(50);
  const midHover = h.c.ssBtnAnim('play', 1.06, 120, 'bar');
  assert.ok(midHover > 1.005 && midHover < 1.059, 'hover eases smoothly between 1.0 and 1.06');
  h.step(460);
  assert.strictEqual(h.c.ssBtnAnim('play', 1.06, 120, 'bar'), 1.06);
  // Press -> 0.96
  h.c.ssBtnAnim('play', 0.96, 120, 'bar');
  h.step(50);
  const midPress = h.c.ssBtnAnim('play', 0.96, 120, 'bar');
  assert.ok(midPress < 1.05 && midPress > 0.96, 'press eases smoothly toward 0.96');
  h.step(460);
  assert.strictEqual(h.c.ssBtnAnim('play', 0.96, 120, 'bar'), 0.96);
  assert.strictEqual(h.repaints.all, 0, 'button easing uses zone repaint instead of repaintAll');
  assert.strictEqual(h.activeIntervals, 0, 'timer stops once settled');
});

test('cover arrival fades in over 200ms, bypasses row raster cache during fade, and enters cache at alpha=255', () => {
  const h = makeHarness();
  h.c.ART_CAP = 50; h.c.artOrder = []; h.c.capPut = (m, o, cap, k, v) => { m[k] = v; };
  h.c.TF = { albkey: { EvalWithMetadb: handle => handle.Path } };
  h.c.COL = { base: 0xFF141414 };
  h.c.coverCol = () => 0xFF2A2A2A;
  h.c.ssFillContinuousRect = () => {};
  h.c.ssQuietRows = true; h.c.ssResizing = null;
  let created = 0, disposed = 0;
  h.c.gdi = {
    CreateImage: (w, ht) => {
      created++;
      return {
        Width: w, Height: ht,
        GetGraphics: () => ({ SetSmoothingMode() {}, SetInterpolationMode() {}, FillSolidRect() {}, DrawImage() {} }),
        ReleaseGraphics() {},
        Dispose() { disposed++; }
      };
    }
  };
  vm.runInContext(fs.readFileSync(path.join(THEME, 'ui/viewport.js'), 'utf8'), h.c, { filename: 'viewport.js' });
  vm.runInContext(fs.readFileSync(path.join(THEME, 'data/art.js'), 'utf8'), h.c, { filename: 'art.js' });
  const coverImg = { Width: 40, Height: 40 };
  h.c.getThumb = (handle, key) => h.c.artCache[key] || null;
  const handle = { Path: 'album-1' };
  const alphas = [];
  const parent = { DrawImage() {} };
  h.c.artInFlight = 1;
  h.c.artDone('album-1', coverImg);
  // First paint starts 200ms fade -> must NOT be stored in ssRowRasters
  h.c.ssDrawCachedRow(parent, 'pl:0', 0, 0, 400, 48, g => {
    const origDraw = g.DrawImage;
    g.DrawImage = (img, x, y, w, ht, sx, sy, sw, sh, ang, a) => { alphas.push(a); origDraw(img, x, y, w, ht, sx, sy, sw, sh, ang, a); };
    h.c.drawCover(g, 8, 4, 40, 4, handle, 's', 'album-1');
  });
  assert.strictEqual(h.c.ssRowRasterCount, 0, 'fading row is never cached');
  assert.strictEqual(disposed, 1, 'temporary fading row bitmap is disposed');
  assert.strictEqual(h.activeIntervals, 1, 'cover fade runs on unified ssAnim timer');
  // Mid-fade (100ms)
  h.step(50); h.step(50);
  alphas.length = 0;
  h.c.ssDrawCachedRow(parent, 'pl:0', 0, 0, 400, 48, g => {
    g.DrawImage = (img, x, y, w, ht, sx, sy, sw, sh, ang, a) => { alphas.push(a); };
    h.c.drawCover(g, 8, 4, 40, 4, handle, 's', 'album-1');
  });
  assert.ok(alphas[0] > 0 && alphas[0] < 255, 'cover alpha fades smoothly mid-way (got ' + alphas[0] + ')');
  assert.strictEqual(h.c.ssRowRasterCount, 0, 'still uncached while fading');
  // Past 200ms -> alpha 255, enters cache, timer stops
  h.step(50); h.step(50); h.step(20);
  alphas.length = 0;
  h.c.ssDrawCachedRow(parent, 'pl:0', 0, 0, 400, 48, g => {
    g.DrawImage = (img, x, y, w, ht, sx, sy, sw, sh, ang, a) => { alphas.push(a); };
    h.c.drawCover(g, 8, 4, 40, 4, handle, 's', 'album-1');
  });
  assert.strictEqual(alphas[0], 255, 'cover reaches full opacity at 200ms');
  assert.strictEqual(h.c.ssRowRasterCount, 1, 'settled row enters ssRowRasters cache');
  assert.strictEqual(h.activeIntervals, 0, 'cover fade timer auto-stops');
});

test('skeleton shimmer repaints only skeleton bounding rect via ssAnim without repaintMain', () => {
  const h = makeHarness();
  h.c.ART_CAP = 50; h.c.scrollTimer = null; h.c.ssQuietRows = true; h.c.ssSceneImage = { Width: 1400, Height: 900 };
  h.c.dirtyAll = false; h.c.anyDirty = () => false; h.c.ssModal = false; h.c.ssPopup = null;
  h.c.ssInk = a => ((a & 255) << 24) | 0xFFFFFF;
  vm.runInContext(fs.readFileSync(path.join(THEME, 'ui/skeleton.js'), 'utf8'), h.c, { filename: 'skeleton.js' });
  const grads = [], restores = [];
  const gr = {
    FillGradRectV2(x, y, w, ht) { grads.push({ x, y, w, ht }); },
    DrawImage(img, x, y, w, ht) { restores.push({ x, y, w, h: ht }); }
  };
  h.c.shimCount = 0; h.c.shimRects = [];
  h.c.shimmer(gr, 260, 120, 480, 220);
  assert.strictEqual(grads.length, 0, 'scene render skips baking shimmer band');
  h.c.shimSettle();
  assert.strictEqual(h.activeIntervals, 1, 'shimmer registers on unified ssAnim timer');
  h.step(30); h.step(30); // >=50ms cadence
  assert.strictEqual(h.repaints.main, 0, 'shimmer never calls repaintMain');
  assert.strictEqual(h.repaints.rects.length, 1);
  assert.deepStrictEqual(h.repaints.rects[0], { x: 260, y: 120, w: 480, h: 220 });
  assert.strictEqual(h.c.ssPaintShimDamage(gr), true, 'fast-path services localized shimmer damage');
  assert.deepStrictEqual(restores[0], { x: 260, y: 120, w: 480, h: 220 });
  h.c.shimCount = 0; h.c.shimRects = []; h.c.shimSettle();
  assert.strictEqual(h.activeIntervals, 0, 'shimmer stops cleanly once skeleton clears');
});

test('footer title marquee repaints only title rect via ssAnim and renders 16-24px edge fade masks', () => {
  const h = makeHarness();
  h.c.UISCALE = 1; h.c.ssDensity = 1; h.c.fsMode = false; h.c.NP = { RawPath: 'file://long.flac', SubSong: 0 };
  h.c.fb = { IsPlaying: true, IsPaused: false };
  h.c.COL = { black: 0xFF141414, text: 0xFFFFFFFF };
  h.c.ssAlpha = (c, a) => ((a & 255) << 24) | (c & 0xFFFFFF);
  h.c.ssMeasureText = (g, s) => String(s).length * 10;
  h.c.ssText = () => {}; h.c.tL = () => {};
  h.c.ssSceneImage = { Width: 1400, Height: 900 };
  h.c.dirtyAll = false; h.c.anyDirty = () => false;
  h.c.gdi = { CreateImage: (w, ht) => ({ Width: w, Height: ht, GetGraphics: () => ({ FillSolidRect() {} }), ReleaseGraphics() {}, Dispose() {} }) };
  vm.runInContext(fs.readFileSync(path.join(THEME, 'views/bar.js'), 'utf8'), h.c, { filename: 'bar.js' });
  const fades = [];
  const gr = {
    DrawImage() {},
    FillGradRect(x, y, w, ht, ang, c1, c2) { fades.push({ x, y, w, h: ht, a1: (c1 >>> 24) & 255, a2: (c2 >>> 24) & 255 }); }
  };
  h.c.ssDrawFooterTitle(gr, 'A very long song title that needs smooth horizontal marquee scrolling', { Size: 14 }, h.c.COL.text, 94, 706, 180, 20);
  // At offset=0, only right edge fade (16-24px) is drawn
  assert.strictEqual(fades.length, 1, 'only right fade at start');
  assert.ok(fades[0].w >= 16 && fades[0].w <= 24, 'fade width is 16-24px (got ' + fades[0].w + ')');
  assert.strictEqual(h.activeIntervals, 1, 'marquee runs on unified ssAnim timer');
  // Advance past 900ms reading pause
  for (let i = 0; i < 30; i++) h.step(40);
  assert.strictEqual(h.repaints.bar, 0, 'marquee never calls repaintBar when ssSceneImage+RepaintRect exist');
  assert.ok(h.repaints.rects.length > 0);
  assert.deepStrictEqual(h.repaints.rects.at(-1), { x: 94, y: 706, w: 180, h: 20 });
  fades.length = 0;
  assert.strictEqual(h.c.ssPaintMarqueeDamage(gr), true, 'fast-path repaints only title rect');
  assert.strictEqual(fades.length, 2, 'mid-scroll draws both left and right edge fades');
  h.c.ssStopFooterMarquee();
  assert.strictEqual(h.activeIntervals, 0);
});

test('drag reorder lifts overlay to 1.03x with soft shadow and spring-shifts displaced rows instead of insertion line', () => {
  const h = makeHarness();
  h.c.W = 1200; h.c.H = 800; h.c.TBH = 40; h.c.ssDensity = 1; h.c.mx = 200; h.c.my = 100;
  h.c.view = 'playlist'; h.c.R = { main: { x: 100, y: 50, w: 600, h: 500 }, navLib: { x: 0, y: 50, w: 90, h: 500 }, queue: { x: 720, y: 50, w: 300, h: 500 } };
  h.c.plman = { ActivePlaylist: 0 };
  h.c.COL = { base: 0xFF141414, elev: 0xFF202020, shadow: 0x80000000, line: 0xFF333333, green: 0xFF0A84FF, text: 0xFFFFFFFF };
  h.c.ssAlpha = (c, a) => ((a & 255) << 24) | (c & 0xFFFFFF);
  h.c.ssAccent = a => ((a & 255) << 24) | 0x0A84FF;
  h.c.ssFillContinuousRect = () => {};
  h.c.ssStrokeContinuousRect = () => {};
  h.c.ssPixelRect = r => r;
  h.c.ssQueueInteractionDamage = () => {};
  h.c.ssInteractionPainted = []; h.c.ssInteractionDamage = [];
  h.c.ssState = { playlists: [{ index: 0, guid: 'pl0', writable: true }] };
  h.c.getPlOrder = () => [0, 1, 2];
  h.c.getItems = () => Object.assign([0, 1, 2].map(i => ({ RawPath: 'file://t' + i, SubSong: 0 })), { Count: 3 });
  h.c.HB_TR = [0, 1, 2].map(i => ({ pl: 0, item: i, x0: 100, y0: 60 + i * 50, x1: 700, y1: 110 + i * 50 }));
  h.c.HB_Q = []; h.c.HB_PL = [];
  h.c.ssSceneImage = { Clone: (x, y, w, ht) => ({ Width: w, Height: ht, Dispose() {} }) };
  vm.runInContext(fs.readFileSync(path.join(THEME, 'ui/selection.js'), 'utf8'), h.c, { filename: 'selection.js' });
  vm.runInContext(fs.readFileSync(path.join(THEME, 'data/selection_host.js'), 'utf8'), h.c, { filename: 'selection_host.js' });
  h.c.ssMainSelectionContext();
  h.c.ssSelectOwner = h.c.ssMainSelect;
  h.c.ssMainSelect.start({ index: 0, x: 200, y: 80 });
  // Advance past 160ms hold delay and drag row 0 below row 2 (insertIndex=3)
  h.step(200);
  h.c.ssMainSelect.move(200, 195);
  const draws = [], lines = [];
  const gr = {
    FillSolidRect() {}, DrawRect() {}, FillEllipse() {},
    DrawLine(...a) { lines.push(a); },
    DrawImage(im, dx, dy, dw, dh, sx, sy, sw, sh) { draws.push({ im, dx, dy, dw, dh, sy }); }
  };
  h.c.ssDrawSelection(gr);
  // Step spring animations to lift overlay to 1.03x and displace rows 1 and 2 up by -50px
  for (let i = 0; i < 20; i++) h.step(16);
  draws.length = 0; lines.length = 0;
  h.c.ssDrawSelection(gr);
  assert.strictEqual(lines.length, 0, 'displaced gap replaces harsh 2px green insertion line');
  assert.ok(h.c.ssDragLiftScale > 1.025 && h.c.ssDragLiftScale <= 1.03, 'overlay lifts to 1.03x');
  assert.ok(h.c.ssDragRowOffsets[1] < -40 && h.c.ssDragRowOffsets[2] < -40, 'displaced rows spring-shift upward into vacated slot');
  const overlayDraw = draws.at(-1);
  assert.ok(overlayDraw.dw > 600, 'lifted overlay draws wider than base 600px width');
  h.c.ssDropDragOverlay();
  assert.strictEqual(h.c.ssDragLiftScale, 1);
  assert.strictEqual(h.activeIntervals, 0);
});

test('fullscreen enter sequences ToggleMaximize before 350ms shared-element cover spring', () => {
  const h = makeHarness();
  let timeouts = [];
  h.c.window.SetTimeout = (fn, ms) => { const id = timeouts.length + 1; timeouts.push({ id, fn, ms, cleared: false }); return id; };
  h.c.window.ClearTimeout = id => { const t = timeouts.find(x => x.id === id); if (t) t.cleared = true; };
  h.c.W = 1200; h.c.H = 800; h.c.fsMode = false; h.c.fsView = 'default';
  h.c.COL = { green: 0xFF0A84FF, text: 0xFFFFFFFF, base: 0xFF141414 };
  h.c.blend = a => a;
  h.c.ssInk = a => ((a & 255) << 24) | 0xFFFFFF;
  h.c.Float64Array = Float64Array;
  h.c.Map = Map;
  h.c.ssBarCoverRect = { x: 16, y: 720, size: 64, w: 1200, h: 800 };
  let maxCalled = 0;
  h.c.UIWizard = { WindowState: 0, WindowX: 100, WindowY: 100, WindowWidth: 1200, WindowHeight: 800, ToggleMaximize() { maxCalled++; this.WindowState = 1; } };
  h.c.ssAbortResize = () => {}; h.c.ssHideLyrics = () => {}; h.c.applyCaption = () => {}; h.c.applyKeyMode = () => {};
  h.c.startViz = () => {}; h.c.stopViz = () => {};
  vm.runInContext(fs.readFileSync(path.join(THEME, 'views/fullscreen.js'), 'utf8'), h.c, { filename: 'fullscreen.js' });
  h.c.enterFullscreen();
  assert.strictEqual(maxCalled, 1, 'ToggleMaximize invoked first');
  assert.ok(h.c.ssFsTransPending !== null, 'waits for maximized size before launching spring');
  assert.strictEqual(h.activeIntervals, 0, 'spring does not run prematurely before resize');
  // Host delivers maximized on_size (1920x1080)
  h.c.W = 1920; h.c.H = 1080;
  h.c.ssOnFsSizeChanged();
  assert.strictEqual(h.c.ssFsTransPending, null);
  assert.strictEqual(h.c.ssFsTransT, 0);
  assert.strictEqual(h.activeIntervals, 1, '350ms shared-element spring starts after maximize');
  for (let i = 0; i < 10; i++) h.step(16); // ~160ms
  assert.ok(h.c.ssFsTransT > 0.4 && h.c.ssFsTransT < 0.99, 'cover smoothly springs mid-way (got ' + h.c.ssFsTransT + ')');
  for (let i = 0; i < 30; i++) h.step(16); // settle
  assert.strictEqual(h.c.ssFsTransT, 1);
  assert.strictEqual(h.c.ssFsTransFrom, null);
  assert.strictEqual(h.activeIntervals, 0, 'spring stops cleanly when settled');
});

test('preference modal pops in over 250ms and glass ball springs without delaying ssDraft', () => {
  const h = makeHarness();
  h.c.W = 1200; h.c.H = 800; h.c.fsMode = false; h.c.ssModal = true; h.c.ssDragging = false;
  h.c.COL = { modalScrim: 0x99000000 };
  h.c.ssAlpha = (c, a) => ((a & 255) << 24) | (c & 0xFFFFFF);
  h.c.ssDraft = { x: 0, y: 0 };
  let draftCalls = 0, prefRepaints = 0;
  h.c.ssSetDraft = (x, y) => { draftCalls++; h.c.ssDraft = { x, y }; };
  h.c.window.SetTimeout = (fn) => { prefRepaints++; fn(); return 1; };
  h.c.window.ClearTimeout = () => {};
  h.c.gdi = { CreateImage: (w, ht) => ({ Width: w, Height: ht, GetGraphics: () => ({ SetSmoothingMode() {}, SetInterpolationMode() {}, FillSolidRect() {}, DrawImage() {} }), ReleaseGraphics() {}, Dispose() {} }) };
  vm.runInContext(fs.readFileSync(path.join(THEME, 'ui/motion.js'), 'utf8'), h.c, { filename: 'motion.js' });
  vm.runInContext(fs.readFileSync(path.join(THEME, 'views/preference.js'), 'utf8'), h.c, { filename: 'preference.js' });
  h.c.ssSceneImage = { Width: 1200, Height: 800 }; h.c.ssSceneW = 1200; h.c.ssSceneH = 800;
  h.c.ssPreferenceLabel = () => '平衡';
  h.c.ssReady = () => true;
  h.c.ssState = {}; h.c.ssApplyId = ''; h.c.ssError = ''; h.c.ssMessage = '';
  h.c.drawPreference = () => {};
  h.c.ssGeometry = () => ({ x: 300, y: 150, w: 600, h: 500, grid: { x: 340, y: 200, size: 260 } });
  const draws = [];
  const gr = { FillSolidRect() {}, DrawImage(im, dx, dy, dw, dh, sx, sy, sw, sh, ang, alpha) { draws.push({ dx, dy, dw, dh, sw, sh, alpha }); } };
  h.c.ssPaintModal(gr, false);
  assert.strictEqual(h.c.ssModalOpenT, 0, 'modal open starts at 0');
  for (let i = 0; i < 6; i++) h.step(20); // 120ms into 250ms pop-in
  draws.length = 0;
  h.c.ssPaintModal(gr, false);
  const panelDraw = draws.find(d => d.sw === 600);
  assert.ok(panelDraw && panelDraw.dw < 600 && panelDraw.alpha > 0 && panelDraw.alpha < 255, 'modal panel pops in with scale and alpha');
  for (let i = 0; i < 25; i++) h.step(20); // settled
  assert.strictEqual(h.c.ssModalOpenT, 1);
  // Glass ball spring on click/keyboard updates ssDraft IMMEDIATELY while animating visually
  h.c.ssGlideDraftTo(0.8, -0.6);
  assert.strictEqual(draftCalls, 1, 'ssSetDraft runs immediately (0 delay to preview debounce)');
  assert.deepStrictEqual(h.c.ssDraft, { x: 0.8, y: -0.6 });
  assert.ok(h.c.ssBallVis && h.c.ssBallVis.active && h.c.ssBallVis.x === 0, 'visual ball starts from previous coordinate');
  for (let i = 0; i < 5; i++) h.step(16);
  assert.ok(h.c.ssBallVis.x > 0.2 && h.c.ssBallVis.x < 0.79, 'visual ball springs smoothly toward target');
  for (let i = 0; i < 30; i++) h.step(16);
  assert.strictEqual(h.c.ssBallVis.active, false);
  assert.strictEqual(h.c.ssBallVis.x, 0.8);
  assert.strictEqual(h.c.ssBallVis.y, -0.6);
  assert.strictEqual(h.activeIntervals, 0);
});

console.log(`${passed} animation layer checks passed`);
