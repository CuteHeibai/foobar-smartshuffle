const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const THEME = path.resolve(__dirname, '../theme/verdant');

function createHarness(initialView = 'playlist') {
  const counts = {
    repaintAll: 0,
    repaintMain: 0,
    repaintMainScrollOnly: 0,
    repaintBar: 0,
    repaintQueue: 0,
    repaintNav: 0,
    repaintPanes: 0,
    settingsRepaint: 0,
    prefRepaint: 0,
    invalidateAll: 0,
    invalidateQueue: 0,
    invalidateOther: 0
  };
  const props = new Map();
  const sandbox = {
    console, Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Error, Set, Map, WeakMap, isFinite,
    window: {
      ID: 1, Width: 1400, Height: 900,
      GetProperty: (k, d) => (props.has(k) ? props.get(k) : d),
      SetProperty: (k, v) => { props.set(k, v); },
      SetInterval: () => 1, ClearInterval: () => {},
      SetTimeout: () => 1, ClearTimeout: () => {},
      Repaint: () => {}, RepaintRect: () => {}
    },
    fb: {
      ProfilePath: 'D:\\mock\\',
      IsPlaying: true, IsPaused: false,
      GetNowPlaying: () => ({ RawPath: 'file://a.flac', Path: 'file://a.flac', SubSong: 0 })
    },
    utils: { WriteTextFile: () => true, ReadTextFile: () => '' },
    view: initialView,
    fsMode: false,
    pbShuffle: true,
    confirmDel: null, ssPopup: null, ssTrackInfo: null, ssResizing: null,
    ssTrackID: h => (h.RawPath || h.Path) + '|' + (h.SubSong || 0),
    ssIsPersonal: k => k === 'history' || k === 'favorites' || k === 'later',
    applyKeyMode: () => {},
    ssInvalidateRowRasters: (prefix) => {
      if (!prefix) counts.invalidateAll++;
      else if (prefix === 'queue:') counts.invalidateQueue++;
      else counts.invalidateOther++;
    },
    repaintAll: () => { counts.repaintAll++; counts.invalidateAll++; },
    repaintMain: (scrollOnly) => {
      counts.repaintMain++;
      if (scrollOnly) counts.repaintMainScrollOnly++;
      else counts.invalidateAll++;
    },
    repaintBar: () => { counts.repaintBar++; },
    repaintQueue: (scrollOnly) => {
      counts.repaintQueue++;
      if (!scrollOnly) counts.invalidateQueue++;
    },
    repaintNav: () => { counts.repaintNav++; },
    repaintNavAll: () => { counts.repaintNav++; },
    repaintPanes: () => { counts.repaintPanes++; },
    ssSettingsRepaint: () => { counts.settingsRepaint++; },
    ssRepaintPreference: () => { counts.prefRepaint++; }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const code = fs.readFileSync(path.join(THEME, 'data/smartshuffle.js'), 'utf8').replace(/^\uFEFF/, '');
  vm.runInContext(code, sandbox, { filename: 'data/smartshuffle.js' });
  function resetCounts() {
    for (const k of Object.keys(counts)) counts[k] = 0;
  }
  return { c: sandbox, counts, resetCounts };
}

function makeState(overrides) {
  return Object.assign({
    version: 1, pid: 1001, revision: 5, enabled: true, shuffle_strategy: 'round',
    source: '{pl-1}', source_name: 'My Playlist',
    point: { x: 0, y: 0 }, round: 1,
    remaining_count: 5000, remaining_truncated: true,
    remaining: [{ id: 'file://b.flac|0', title: 'B', artist: 'Art', duration: 200, analyzed: true }],
    queue: [], native_next: [], native_order: 0, order_name: 'Default',
    playlists: [{ index: 0, guid: '{pl-1}', name: 'My Playlist', writable: true, reorderable: true }],
    now_id: 'file://a.flac|0',
    scan: { paused: false, completed: 100, failed: 0, total: 5000, pending: 4900, revision: 10 },
    personal: {
      enabled: true, history_enabled: true, revision: 3,
      now_favorite: false, now_later: false,
      current: { event_id: 42, id: 'file://a.flac|0', listened: 10.0, qualified: false }
    },
    theme: { appearance: 'light' },
    update: { phase: 'idle', available: false },
    metadata: {},
    response: { ok: true }
  }, overrides || {});
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('PASS', name);
}

test('scan progress in playlist view triggers zero repaintAll and zero row raster invalidations', () => {
  const { c, counts, resetCounts } = createHarness('playlist');
  c.ssAcceptState(makeState());
  assert.strictEqual(counts.repaintAll, 1, 'initial state paints once');
  resetCounts();
  for (let i = 1; i <= 50; i++) {
    c.ssAcceptState(makeState({
      scan: { paused: false, completed: 100 + i, failed: 0, total: 5000, pending: 4900 - i, revision: 10 + i }
    }));
  }
  assert.strictEqual(counts.repaintAll, 0, 'scan progress must not repaintAll');
  assert.strictEqual(counts.repaintMain, 0, 'scan progress must not repaint playlist main view');
  assert.strictEqual(counts.invalidateAll, 0, 'scan progress must not invalidate row rasters');
});

test('personal.current.listened progress in playlist view triggers zero repaints and zero invalidations', () => {
  const { c, counts, resetCounts } = createHarness('playlist');
  c.ssAcceptState(makeState());
  resetCounts();
  for (let i = 1; i <= 30; i++) {
    c.ssAcceptState(makeState({
      personal: {
        enabled: true, history_enabled: true, revision: 3,
        now_favorite: false, now_later: false,
        current: { event_id: 42, id: 'file://a.flac|0', listened: 10 + i * 2, qualified: i >= 25 }
      }
    }));
  }
  assert.strictEqual(counts.repaintAll, 0);
  assert.strictEqual(counts.repaintMain, 0);
  assert.strictEqual(counts.invalidateAll, 0);
});

test('personal.current.listened in history view repaints main without full raster invalidation', () => {
  const { c, counts, resetCounts } = createHarness('history');
  c.ssAcceptState(makeState());
  resetCounts();
  c.ssAcceptState(makeState({
    personal: {
      enabled: true, history_enabled: true, revision: 3,
      now_favorite: false, now_later: false,
      current: { event_id: 42, id: 'file://a.flac|0', listened: 22, qualified: false }
    }
  }));
  assert.strictEqual(counts.repaintAll, 0);
  assert.strictEqual(counts.invalidateAll, 0);
  assert.strictEqual(counts.repaintMain, 1);
  assert.strictEqual(counts.repaintMainScrollOnly, 1);
});

test('background scan progress leaves settings untouched because it displays no scanner counters', () => {
  const { c, counts, resetCounts } = createHarness('settings');
  c.ssAcceptState(makeState());
  resetCounts();
  c.ssAcceptState(makeState({
    scan: { paused: false, completed: 101, failed: 0, total: 5000, pending: 4899, revision: 11 }
  }));
  assert.strictEqual(counts.repaintAll, 0);
  assert.strictEqual(counts.invalidateAll, 0);
  assert.strictEqual(counts.settingsRepaint, 0);
  assert.strictEqual(c.ssState.scan.completed,101);
});

test('signal and stats acknowledgements update switches without repainting the page', () => {
  const { c, counts, resetCounts } = createHarness('settings');
  c.ssAcceptState(makeState());
  resetCounts();
  const keys=[];
  c.ssSettingsQueueWidgets=items=>{keys.push(...items);return true;};
  c.ssSettingsTab='playback';
  c.ssFlight={op:'preference_signals',id:'a',favorites:false};
  c.ssAcceptState(makeState({request_id:'a',response:{ok:true},preference_signals:{favorites:false,listening:true}}));
  c.ssSettingsTab='personal';
  c.ssFlight={op:'listening_stats_config',id:'b',enabled:false};
  c.ssAcceptState({...c.ssState,request_id:'b',response:{ok:true},listening_stats:false});
  assert.ok(keys.includes('sw-sig-fav')&&keys.includes('sw-stats'));
  assert.strictEqual(counts.settingsRepaint,0);
});

test('queue/remaining update repaints queue and bar without invalidating main row rasters', () => {
  const { c, counts, resetCounts } = createHarness('playlist');
  c.ssAcceptState(makeState());
  resetCounts();
  c.ssAcceptState(makeState({
    remaining_count: 4999,
    remaining: [{ id: 'file://c.flac|0', title: 'C', artist: 'Art', duration: 210, analyzed: true }]
  }));
  assert.strictEqual(counts.repaintAll, 0);
  assert.strictEqual(counts.invalidateAll, 0);
  assert.strictEqual(counts.repaintQueue, 1);
  assert.strictEqual(counts.repaintBar, 1);
});

test('playlist list change repaints nav without repaintAll when viewing songs', () => {
  const { c, counts, resetCounts } = createHarness('songs');
  c.ssAcceptState(makeState());
  resetCounts();
  c.ssAcceptState(makeState({
    playlists: [
      { index: 0, guid: '{pl-1}', name: 'My Playlist', writable: true, reorderable: true },
      { index: 1, guid: '{pl-2}', name: 'Second', writable: true, reorderable: true }
    ]
  }));
  assert.strictEqual(counts.repaintAll, 0);
  assert.strictEqual(counts.repaintNav, 1);
  assert.strictEqual(counts.repaintMain, 0);
});

console.log(`${passed} state repaint checks passed`);
