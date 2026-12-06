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

test('page transition composites offscreen bitmaps with 240ms slide+fade without re-running views', () => {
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
  h.step(200); // past 240ms
  draws.length = 0;
  h.c.ssDrawTransitions(gr);
  assert.strictEqual(h.c.ssTransImg, null, 'transition cleans up after 240ms');
  assert.strictEqual(h.activeIntervals, 0);
  assert.strictEqual(rowInvalidations, 0, 'transition never invalidates row rasters');
});

console.log(`${passed} animation layer checks passed`);
