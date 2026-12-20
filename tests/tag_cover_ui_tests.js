const assert = require('assert').strict;
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..', 'theme', 'verdant');
let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('PASS ' + name);
  } catch (err) {
    failed++;
    console.error('FAIL ' + name + ': ' + (err && err.stack ? err.stack : err));
  }
}

function graphics(clipLog) {
  return new Proxy({
    CalcTextWidth: (s, f) => String(s || '').length * ((f && f.Size) || 13) * 0.6,
    CalcTextHeight: (s, f) => ((f && f.Size) || 13) * 1.35,
    EstimateLineWrap: s => [String(s || '')],
    SetClip: (x, y, w, h) => { if (clipLog) clipLog.push({ x, y, w, h }); },
    ResetClip: () => {}
  }, { get: (t, p) => (p in t ? t[p] : () => {}) });
}

function makeContext(opts = {}) {
  const sent = [];
  const pressed = new Set();
  const timers = new Map();
  let nextTimerId = 0;
  let repaints = 0;
  let keyModeCalls = 0;
  let npUpdates = 0;
  let rowRasterInvalidations = 0;

  const c = {
    console, Date, Math, JSON, Set, Map, Array, Object, Number, String, Boolean, RegExp, Error,
    parseInt, parseFloat, isFinite, isNaN,
    UISCALE: opts.scale || 1,
    W: opts.W || 1280,
    H: opts.H || 800,
    TBH: 36,
    mx: -1,
    my: -1,
    SS_ROOT: 'C:\\profile\\smartshuffle\\',
    ART_MAXPX: 500,
    ART_DOWNSCALE: 1,
    window: {
      ID: 1,
      GetProperty: (k, d) => (k === 'SmartShuffle: appearance' && opts.appearance ? opts.appearance : d),
      SetProperty() {},
      Repaint() { repaints++; },
      RepaintRect() {},
      SetTimeout: () => ++nextTimerId,
      ClearTimeout() {},
      SetInterval: (fn, ms) => { const id = ++nextTimerId; timers.set(id, { fn, ms }); return id; },
      ClearInterval: id => { timers.delete(id); },
      SetCursor() {}
    },
    utils: {
      IsKeyPressed: vk => pressed.has(vk),
      ReadTextFile: () => opts.coversJson || ''
    },
    fb: {
      ProfilePath: 'C:\\profile\\',
      TitleFormat: fmt => ({ EvalWithMetadb: h => (h && fmt in h ? h[fmt] : '') })
    },
    gdi: {
      Font: (Name, Size, Style) => ({ Name, Size, Style: Style || 0, Height: Math.ceil(Size * 1.3) }),
      CreateImage: (Width, Height) => ({ Width, Height, GetGraphics: () => graphics(), ReleaseGraphics() {}, Dispose() {} }),
      LoadSVG: () => null,
      Image: p => ({ Path: p, Width: 200, Height: 200, Resize: (w, h) => ({ Path: p, Width: w, Height: h }) })
    },
    plman: { ActivePlaylist: 0, PlaylistCount: 0, GetPlaybackQueueContents: () => [] },
    ssTrackID: h => (h.RawPath || h.Path || '') + '|' + (h.SubSong || 0),
    ssSend: (op, payload) => {
      const req = { version: 1, id: 'req-' + (sent.length + 1), op, ...payload };
      sent.push(req);
      return req.id;
    },
    repaintAll() { repaints++; },
    applyKeyMode() { keyModeCalls++; },
    updateNP() { npUpdates++; },
    ssInvalidateRowRasters() { rowRasterInvalidations++; },
    hv: () => false,
    hit: (list, x, y) => (list || []).find(b => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1) || null,
    inRect: (x, y, b) => !!b && x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1,
    ssFillContinuousRect() {},
    ssStrokeContinuousRect() {},
    strokeRound() {},
    drawRounded() {},
    ssArtistAutoRequest: '',
    ssArtistAutoQueue: new Set(),
    ssPumpArtistAuto: () => false,
    ssArtistAutoSeen: new Set(),
    artInFlight: 0,
    ssSelectOwner: null,
    ssDragging: false,
    TF: {
      artist: { EvalWithMetadb: h => h['%artist%'] || '' },
      album: { EvalWithMetadb: h => h['%album%'] || '' },
      artistName: { EvalWithMetadb: h => h['%album artist%'] || h['%artist%'] || '' },
      albkey: { EvalWithMetadb: h => (h['%album artist%'] || '') + '|' + (h['%album%'] || '') }
    },
    albKey: h => (h ? (h['%album artist%'] || '') + '|' + (h['%album%'] || '') : ''),
    artCache: {},
    artOrder: [],
    albKeyCache: {},
    thumbCache: {},
    thumbOrder: [],
    cArtCache: {},
    cArtOrder: [],
    artPending: {},
    coverPickCache: {},
    plCardCache: {},
    artCardCache: {},
    artCardN: 0,
    plCoverCache: {},
    mosaicCache: {},
    hueCache: {},
    libCovCache: { cached: true },
    warmed: {},
    qMetaCache: {},
    artWarmRepaint() {}
  };

  vm.createContext(c);
  const load = rel => vm.runInContext(fs.readFileSync(path.join(root, rel), 'utf8'), c, { filename: rel });
  load('core/tokens.js');
  load('core/corners.js');
  if (opts.appearance) c.SS_APPEARANCE = opts.appearance;
  c.ssDensity = opts.density || opts.scale || 1;
  if (!opts.skipCovers) load('data/covers.js');
  if (!opts.skipTrackInfo) load('views/track_info.js');

  return {
    c,
    load,
    sent,
    pressed,
    timers,
    stats: () => ({ repaints, keyModeCalls, npUpdates, rowRasterInvalidations })
  };
}

function sampleHandle(overrides = {}) {
  return Object.assign({
    RawPath: 'file://D:\\Music\\空の箱.flac',
    Path: 'D:\\Music\\空の箱.flac',
    SubSong: 0,
    Length: 215,
    FileSize: 31457280,
    '%title%': '空の箱',
    '%artist%': 'トゲナシトゲアリ',
    '%album%': '棘アリ',
    '%album artist%': 'TOGENASHI TOGEARI',
    '%genre%': 'J-Rock',
    '%date%': '2024',
    '%tracknumber%': '01',
    '%codec%': 'FLAC',
    '%bitrate%': '1024',
    '%samplerate%': '48000',
    '%__bitspersample%': '24',
    '%channels%': 'stereo'
  }, overrides);
}

function clickBox(c, act, pred) {
  const b = c.HB_TRACK_INFO.find(x => x.act === act && (!pred || pred(x)));
  assert.ok(b, 'expected hitbox for act=' + act);
  assert.equal(c.ssTrackInfoClick((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2), true);
  return b;
}

test('reads 7 fields including %album artist% and keeps raw tags separate from display placeholders', () => {
  const { c } = makeContext();
  const h = sampleHandle({
    '%title%': '',
    '%artist%': '?',
    '%album%': '',
    '%album artist%': 'Various Artists'
  });
  c.ssOpenTrackInfo(h, () => {});
  assert.equal(c.ssTrackInfo.title, '未知曲目');
  assert.equal(c.ssTrackInfo.artist, '未知歌手');
  assert.equal(c.ssTrackInfo.album, '未知专辑');
  assert.equal(c.ssTrackInfo.albumArtist, 'Various Artists');
  assert.deepEqual(JSON.parse(JSON.stringify(c.ssTrackInfo.tags)), {
    TITLE: '',
    ARTIST: '',
    ALBUM: '',
    'ALBUM ARTIST': 'Various Artists',
    GENRE: 'J-Rock',
    DATE: '2024',
    TRACKNUMBER: '01'
  });

  c.drawTrackInfo(graphics());
  const acts = c.HB_TRACK_INFO.map(b => b.act);
  assert.ok(acts.includes('native') && acts.includes('cover') && acts.includes('edit') && acts.includes('close'));
});

test('edit mode toggle, cancel discards unsaved draft, and Esc / outside click behave properly', () => {
  const { c, timers, stats } = makeContext();
  c.ssOpenTrackInfo(sampleHandle(), () => {});
  assert.equal(c.ssTrackInfoEditing(), false);
  c.drawTrackInfo(graphics());

  clickBox(c, 'edit');
  assert.equal(c.ssTrackInfoEditing(), true);
  assert.equal(timers.size, 1, 'caret blink interval starts in edit mode');
  assert.ok(stats().keyModeCalls >= 2, 'applyKeyMode called on edit enter');

  // Outside click in edit mode must not discard unsaved edits
  c.ssTrackInfo.draft.TITLE = 'Unsaved Edit';
  assert.equal(c.ssTrackInfoClick(2, 2), true);
  assert.equal(c.ssTrackInfoEditing(), true);
  assert.equal(c.ssTrackInfo.draft.TITLE, 'Unsaved Edit');

  // Cancel discards draft and stops timer
  c.drawTrackInfo(graphics());
  clickBox(c, 'cancel');
  assert.equal(c.ssTrackInfoEditing(), false);
  assert.equal(timers.size, 0, 'caret blink interval stops on cancel');
  assert.equal(c.ssTrackInfo.draft.TITLE, '空の箱');

  // Esc in edit mode cancels edit; Esc in view mode closes modal
  c.drawTrackInfo(graphics());
  clickBox(c, 'edit');
  c.ssTrackInfo.draft.ARTIST = 'Changed';
  assert.equal(c.ssTrackInfoKey(27), true);
  assert.equal(c.ssTrackInfoEditing(), false);
  assert.equal(c.ssTrackInfo.tags.ARTIST, 'トゲナシトゲアリ');
  assert.equal(c.ssTrackInfoKey(27), true);
  assert.equal(c.ssTrackInfo, null);
});

test('text editing supports typing, surrogate Backspace/Delete, Left/Right/Home/End, Ctrl+A, Tab/Shift+Tab, and blocks control char double-fire', () => {
  const { c, pressed } = makeContext();
  c.ssOpenTrackInfo(sampleHandle({ '%title%': 'A🎵' }), () => {});
  c.drawTrackInfo(graphics());
  clickBox(c, 'edit');

  // Caret starts at end of 'A🎵' (length 3)
  assert.equal(c.ssTrackInfo.focusIndex, 0);
  assert.equal(c.ssTrackInfo.caret, 3);

  // Control chars (<32) in ssTrackInfoChar are ignored to prevent Backspace/Enter/Esc double-fire
  assert.equal(c.ssTrackInfoChar(8), true);
  assert.equal(c.ssTrackInfoChar(13), true);
  assert.equal(c.ssTrackInfo.draft.TITLE, 'A🎵');

  // Backspace deletes full surrogate pair '🎵'
  assert.equal(c.ssTrackInfoKey(8), true);
  assert.equal(c.ssTrackInfo.draft.TITLE, 'A');
  assert.equal(c.ssTrackInfo.caret, 1);

  // Type space + CJK
  assert.equal(c.ssTrackInfoChar(32), true);
  assert.equal(c.ssTrackInfoChar('曲'.charCodeAt(0)), true);
  assert.equal(c.ssTrackInfo.draft.TITLE, 'A 曲');

  // Home + Delete removes 'A'
  assert.equal(c.ssTrackInfoKey(36), true);
  assert.equal(c.ssTrackInfo.caret, 0);
  assert.equal(c.ssTrackInfoKey(46), true);
  assert.equal(c.ssTrackInfo.draft.TITLE, ' 曲');

  // End + Left
  assert.equal(c.ssTrackInfoKey(35), true);
  assert.equal(c.ssTrackInfo.caret, 2);
  assert.equal(c.ssTrackInfoKey(37), true);
  assert.equal(c.ssTrackInfo.caret, 1);
  assert.equal(c.ssTrackInfoKey(39), true);
  assert.equal(c.ssTrackInfo.caret, 2);

  // Ctrl+A selects all and next char overwrites; Ctrl chord in ssTrackInfoChar is ignored
  pressed.add(17);
  assert.equal(c.ssTrackInfoKey(65), true);
  assert.equal(c.ssTrackInfoChar('Z'.charCodeAt(0)), true); // ignored while Ctrl held
  assert.equal(c.ssTrackInfo.draft.TITLE, ' 曲');
  pressed.delete(17);
  assert.equal(c.ssTrackInfoChar('新'.charCodeAt(0)), true);
  assert.equal(c.ssTrackInfo.draft.TITLE, '新');

  // Tab cycles forward through all 7 fields and wraps
  for (let expected = 1; expected <= 6; expected++) {
    assert.equal(c.ssTrackInfoKey(9), true);
    assert.equal(c.ssTrackInfo.focusIndex, expected);
  }
  assert.equal(c.ssTrackInfoKey(9), true);
  assert.equal(c.ssTrackInfo.focusIndex, 0);

  // Shift+Tab cycles backward
  pressed.add(16);
  assert.equal(c.ssTrackInfoKey(9), true);
  assert.equal(c.ssTrackInfo.focusIndex, 6);
  pressed.delete(16);
  assert.equal(c.ssTrackInfo.draft.TRACKNUMBER, '01');
});

test('update_tags dispatches 7 fields, prevents duplicate save while pending, retains draft on error, and commits on two-phase/single-phase completion', () => {
  const { c, sent, pressed, stats } = makeContext();
  c.ssOpenTrackInfo(sampleHandle(), () => {});
  c.drawTrackInfo(graphics());
  clickBox(c, 'edit');

  // Move to ALBUM ARTIST (index 3) and replace with 'New AA'
  c.ssTrackInfoKey(9);
  c.ssTrackInfoKey(9);
  c.ssTrackInfoKey(9);
  assert.equal(c.ssTrackInfo.focusIndex, 3);
  pressed.add(17);
  c.ssTrackInfoKey(65);
  pressed.delete(17);
  for (const ch of 'New AA') c.ssTrackInfoChar(ch.charCodeAt(0));

  // Save via Ctrl+S
  pressed.add(17);
  c.ssTrackInfoKey(83);
  pressed.delete(17);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].op, 'update_tags');
  assert.equal(sent[0].track_id, 'file://D:\\Music\\空の箱.flac|0');
  assert.equal(sent[0].tags['ALBUM ARTIST'], 'New AA');
  assert.equal(Object.keys(sent[0].tags).length, 7);
  assert.equal(c.ssTrackInfo.saving, true);

  // Duplicate save / edits blocked while saving
  c.ssTrackInfoSave();
  c.ssTrackInfoKey(13);
  c.ssTrackInfoChar('X'.charCodeAt(0));
  assert.equal(sent.length, 1);
  assert.equal(c.ssTrackInfo.draft['ALBUM ARTIST'], 'New AA');

  // Error response retains edit mode and draft
  c.ssAcceptTrackEdit(sent[0], { response: { ok: false, error: '文件为只读属性，无法保存修改' } });
  assert.equal(c.ssTrackInfo.saving, false);
  assert.equal(c.ssTrackInfoEditing(), true);
  assert.equal(c.ssTrackInfo.error, '文件为只读属性，无法保存修改');
  assert.equal(c.ssTrackInfo.draft['ALBUM ARTIST'], 'New AA');

  // Retry save via Enter -> two-phase pending then async completion via s.tag_edit
  c.ssTrackInfoKey(13);
  assert.equal(sent.length, 2);
  assert.equal(c.ssTrackInfo.saving, true);
  c.ssAcceptTrackEdit(sent[1], {
    response: { ok: true, pending: true, track_id: sent[1].track_id },
    tag_edit: { id: sent[1].id, pending: true }
  });
  assert.equal(c.ssTrackInfo.saving, true, 'stays saving while tag_edit.pending is true');

  const beforeNP = stats().npUpdates;
  c.ssAcceptTrackEdit(null, {
    tag_edit: { id: sent[1].id, pending: false, ok: true, updated_track_id: sent[1].track_id }
  });
  assert.equal(c.ssTrackInfo.saving, false);
  assert.equal(c.ssTrackInfoEditing(), false);
  assert.equal(c.ssTrackInfo.albumArtist, 'New AA');
  assert.equal(c.ssTrackInfo.tags['ALBUM ARTIST'], 'New AA');
  assert.equal(c.ssTrackInfo.feedback, '标签已保存');
  assert.equal(stats().npUpdates, beforeNP + 1);
});

test('update_cover handles cancel, error, and success with full cache invalidation', () => {
  const { c, sent, stats } = makeContext();
  const h = sampleHandle();
  const tid = c.ssTrackID(h);
  const ak = c.albKey(h);

  // Seed all artwork and metadata caches including non-null artCache entry
  c.artCache[ak] = { dummy: true };
  const missingRow = { id: h.Path + '|0' }, batchRow = { id: h.Path + '|0' }, otherRow = { id: 'other|0' };
  c.ssCoverMissing.set('album', [missingRow, otherRow]);
  c.ssCoverBatch.set(batchRow.id, { row: batchRow });
  c.artOrder.push(ak);
  c.albKeyCache[h.Path] = ak;
  c.artPending[ak] = 'demand';
  c.thumbCache[ak + '|48'] = { dummy: true };
  c.thumbOrder.push(ak + '|48');
  c.cArtCache[ak] = { dummy: true };
  c.cArtOrder.push(ak);
  c.coverPickCache['artist'] = 'pick';
  c.plCardCache['pl1'] = { dummy: true };
  c.artCardCache['a1'] = { dummy: true };
  c.artCardN = 5;
  c.plCoverCache['pl1'] = { dummy: true };
  c.mosaicCache['pl1'] = { dummy: true };
  c.hueCache[ak] = 123;
  c.warmed['home'] = 1;
  c.qMetaCache[tid] = { t: 'x', a: 'y' };
  c.ssMediaSeen.add(tid);
  c.ssMediaQueued.add(tid);

  c.ssOpenTrackInfo(h, () => {});
  c.drawTrackInfo(graphics());
  clickBox(c, 'cover');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { version: 1, id: 'req-1', op: 'update_cover', track_id: tid, browse: true });
  assert.equal(c.ssTrackInfo.coverBusy, true);

  // Cancelled browse leaves caches intact and shows no error
  c.ssAcceptTrackEdit(sent[0], { response: { ok: true, cancelled: true } });
  assert.equal(c.ssTrackInfo.coverBusy, false);
  assert.equal(c.ssTrackInfo.error, '');
  assert.ok(ak in c.artCache, 'cancelled cover edit preserves artCache');

  // Error response shows inline error
  c.drawTrackInfo(graphics());
  clickBox(c, 'cover');
  c.ssAcceptTrackEdit(sent[1], { response: { ok: false, error: '封面图片大小不能超过 20 MB' } });
  assert.equal(c.ssTrackInfo.coverBusy, false);
  assert.equal(c.ssTrackInfo.error, '封面图片大小不能超过 20 MB');
  assert.ok(ak in c.artCache);

  // A committed file with failed disk-cache invalidation still requires a UI refresh.
  c.drawTrackInfo(graphics());
  clickBox(c, 'cover');
  c.ssAcceptTrackEdit(sent[2], { response: { ok: false, audio_committed: true, updated_track_id: tid, error: '封面已写入，缓存更新失败' } });
  assert.equal(c.ssTrackInfo.error, '封面已写入，缓存更新失败');
  assert.ok(missingRow.has_artwork && batchRow.has_artwork, 'old lookup batches cannot republish the removed cache entry');
  assert.equal(otherRow.has_artwork, undefined);
  assert.equal(ak in c.artCache, false, 'a committed cover must evict stale artwork');
  c.artCache[ak] = { dummy: true };

  // Success invalidates non-null artCache entry and all derivative caches
  c.drawTrackInfo(graphics());
  clickBox(c, 'cover');
  const beforeRasters = stats().rowRasterInvalidations;
  const beforeNP = stats().npUpdates;
  c.ssAcceptTrackEdit(sent[3], { response: { ok: true, updated_track_id: tid } });

  assert.equal(c.ssTrackInfo.coverBusy, false);
  assert.equal(c.ssTrackInfo.error, '');
  assert.equal(c.ssTrackInfo.feedback, '封面已更新');
  assert.equal(ak in c.artCache, false, 'non-null artCache entry evicted');
  assert.equal(c.artOrder.includes(ak), false);
  assert.equal(h.Path in c.albKeyCache, false);
  assert.equal(Object.keys(c.thumbCache).length, 0);
  assert.equal(Object.keys(c.cArtCache).length, 0);
  assert.equal(Object.keys(c.coverPickCache).length, 0);
  assert.equal(Object.keys(c.plCardCache).length, 0);
  assert.equal(Object.keys(c.artCardCache).length, 0);
  assert.equal(c.artCardN, 0);
  assert.equal(Object.keys(c.plCoverCache).length, 0);
  assert.equal(Object.keys(c.mosaicCache).length, 0);
  assert.equal(Object.keys(c.hueCache).length, 0);
  assert.equal(c.libCovCache, null);
  assert.equal(Object.keys(c.warmed).length, 0);
  assert.equal(Object.keys(c.qMetaCache).length, 0);
  assert.equal(c.ssMediaSeen.has(tid), false);
  assert.equal(c.ssMediaQueued.has(tid), false);
  assert.equal(stats().rowRasterInvalidations, beforeRasters + 1);
  assert.equal(stats().npUpdates, beforeNP + 1);
});

test('committed cover refreshes the original track after its editor closes', () => {
  const { c } = makeContext();
  const h = sampleHandle(), tid = c.ssTrackID(h), ak = c.albKey(h);
  let completion;
  c.ssSend = (op, args, onReply) => { completion = onReply; return 'cover-late'; };
  c.ssOpenTrackInfo(h, () => {});
  c.ssTrackInfoReplaceCover();
  c.ssCloseTrackInfo();
  c.artCache[ak] = { stale: true };
  completion({ ok: true, updated_track_id: tid });
  assert.equal(ak in c.artCache, false);
});

test('standalone ssInvalidateTrackCoverCache executes safely without art.js, cards.js, or app.js globals', () => {
  const c = {
    console, Date, Math, JSON, Set, Map, Array, Object, Number, String, Boolean,
    utils: { ReadTextFile: () => '' },
    SS_ROOT: 'C:\\profile\\smartshuffle\\',
    fb: { TitleFormat: () => ({ EvalWithMetadb: () => '' }) }
  };
  vm.createContext(c);
  vm.runInContext(fs.readFileSync(path.join(root, 'data', 'covers.js'), 'utf8'), c, { filename: 'data/covers.js' });
  c.ssCoverTracks['D:\\x.flac|0'] = { cover: 'old.jpg' };
  c.ssInvalidateTrackCoverCache('file://D:\\x.flac|0', { Path: 'D:\\x.flac', RawPath: 'file://D:\\x.flac', SubSong: 0 });
  assert.equal('D:\\x.flac|0' in c.ssCoverTracks, false);
});

test('light/dark and multi-DPI (1, 1.25, 1.5, 2) layouts keep all hitboxes inside modal without overlap', () => {
  for (const appearance of ['light', 'dark']) {
    for (const scale of [1, 1.25, 1.5, 2]) {
      for (const dims of [{ W: 920, H: 600 }, { W: 1600, H: 1000 }]) {
        const { c } = makeContext({ appearance, scale, density: scale, W: dims.W, H: dims.H });
        c.ssOpenTrackInfo(sampleHandle(), () => {});

        // View mode geometry
        c.drawTrackInfo(graphics());
        const vb = c.ssTrackInfoBox;
        assert.ok(vb && vb.x0 >= 0 && vb.y0 >= 0 && vb.x1 <= dims.W && vb.y1 <= dims.H,
          `view box in bounds ${appearance} ${scale} ${dims.W}x${dims.H}`);
        for (let i = 0; i < c.HB_TRACK_INFO.length; i++) {
          const b = c.HB_TRACK_INFO[i];
          assert.ok(b.x0 >= vb.x0 && b.y0 >= vb.y0 && b.x1 <= vb.x1 && b.y1 <= vb.y1,
            `view hb ${b.act} inside box at ${scale} ${dims.W}x${dims.H}`);
          for (let j = i + 1; j < c.HB_TRACK_INFO.length; j++) {
            const o = c.HB_TRACK_INFO[j];
            const overlap = b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0;
            assert.equal(overlap, false, `view hitboxes ${b.act} & ${o.act} must not overlap at ${scale} ${dims.W}x${dims.H}`);
          }
        }

        // Edit mode geometry
        clickBox(c, 'edit');
        c.drawTrackInfo(graphics());
        const eb = c.ssTrackInfoBox;
        assert.ok(eb && eb.x0 >= 0 && eb.y0 >= 0 && eb.x1 <= dims.W && eb.y1 <= dims.H,
          `edit box in bounds ${appearance} ${scale} ${dims.W}x${dims.H}`);
        for (let i = 0; i < c.HB_TRACK_INFO.length; i++) {
          const b = c.HB_TRACK_INFO[i];
          assert.ok(b.x0 >= eb.x0 && b.y0 >= eb.y0 && b.x1 <= eb.x1 && b.y1 <= eb.y1,
            `edit hb ${b.act} inside box at ${scale} ${dims.W}x${dims.H}`);
          for (let j = i + 1; j < c.HB_TRACK_INFO.length; j++) {
            const o = c.HB_TRACK_INFO[j];
            const overlap = b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0;
            assert.equal(overlap, false, `edit hitboxes ${b.act} & ${o.act} must not overlap at ${scale} ${dims.W}x${dims.H}`);
          }
        }
      }
    }
  }
});

test('short window height enables edit scrolling and ssTrackInfoWheel keeps focused field reachable', () => {
  const { c } = makeContext({ W: 920, H: 360 });
  c.ssOpenTrackInfo(sampleHandle(), () => {});
  c.drawTrackInfo(graphics());
  clickBox(c, 'edit');
  c.drawTrackInfo(graphics());
  assert.ok(c.ssTrackInfo.editScrollMax > 0, 'short window enables scrollMax > 0');
  c.ssTrackInfoWheel(-2);
  assert.ok(c.ssTrackInfo.editScroll > 0, 'wheel down scrolls edit body');
  c.ssTrackInfoFocusField(0, false);
  assert.equal(c.ssTrackInfo.editScroll, 0, 'focusing top field scrolls back to top');
});

test('interleaved unrelated done during pending update_tags still completes via s.tag_edit and rejects done.op mismatch', () => {
  const { c, sent } = makeContext();
  c.ssOpenTrackInfo(sampleHandle(), () => {});
  c.drawTrackInfo(graphics());
  clickBox(c, 'edit');
  c.ssTrackInfo.draft.TITLE = 'Updated Title';
  c.ssTrackInfoSave();
  assert.equal(sent.length, 1);
  assert.equal(c.ssTrackInfo.saving, true);

  // Phase 1: pending response
  c.ssAcceptTrackEdit(sent[0], {
    response: { ok: true, pending: true, track_id: sent[0].track_id },
    tag_edit: { id: sent[0].id, pending: true }
  });
  assert.equal(c.ssTrackInfo.saving, true);

  // Mismatched done.op with matching id must NOT falsely resolve update_tags
  c.ssAcceptTrackEdit({ id: sent[0].id, op: 'personal' }, { response: { ok: true } });
  assert.equal(c.ssTrackInfo.saving, true);

  // Interleaved unrelated done (e.g., personal) arrives in the SAME snapshot where tag_edit finishes
  c.ssAcceptTrackEdit({ id: 'req-999', op: 'personal' }, {
    response: { ok: true },
    tag_edit: { id: sent[0].id, pending: false, ok: true, updated_track_id: sent[0].track_id }
  });
  assert.equal(c.ssTrackInfo.saving, false, 'saving cleared even when unrelated done resolves');
  assert.equal(c.ssTrackInfoEditing(), false);
  assert.equal(c.ssTrackInfo.title, 'Updated Title');
  assert.equal(c.ssTrackInfo.feedback, '标签已保存');
});

test('coverBusy blocks ssTrackInfoSave so concurrent cover + save never strands coverBusy=true', () => {
  const { c, sent } = makeContext();
  c.ssOpenTrackInfo(sampleHandle(), () => {});
  c.drawTrackInfo(graphics());
  clickBox(c, 'edit');

  c.ssTrackInfoReplaceCover();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].op, 'update_cover');
  assert.equal(c.ssTrackInfo.coverBusy, true);

  // Attempting to save while coverBusy must be ignored
  c.ssTrackInfoSave();
  c.ssTrackInfoKey(13);
  assert.equal(sent.length, 1, 'update_tags not sent while coverBusy is true');
  assert.equal(c.ssTrackInfo.saving, false);

  // Completing update_cover cleanly clears coverBusy
  c.ssAcceptTrackEdit(sent[0], { response: { ok: true, updated_track_id: sent[0].track_id } });
  assert.equal(c.ssTrackInfo.coverBusy, false);
  assert.equal(c.ssTrackInfo.feedback, '封面已更新');
});

test('extreme viewport/DPI (W=520, H=400, UISCALE=2, density=1.5/2) avoids view overlap, invalid clips, and reaches all 7 edit fields', () => {
  for (const appearance of ['light', 'dark']) {
    for (const density of [1.5, 2]) {
      const { c } = makeContext({ appearance, scale: 2, density, W: 520, H: 400 });
      c.ssOpenTrackInfo(sampleHandle(), () => {});
      c.ssTrackInfo.error = '测试提示信息';

      // View mode: card/status/footer stay inside modal without overlap
      const viewClips = [];
      c.drawTrackInfo(graphics(viewClips));
      const vb = c.ssTrackInfoBox;
      assert.ok(vb.x0 >= 0 && vb.y0 >= 0 && vb.x1 <= 520 && vb.y1 <= 400, `view box in bounds (${appearance} s=${density})`);
      for (const cl of viewClips) assert.ok(cl.h > 0 && cl.w > 0, 'view clip positive');
      for (let i = 0; i < c.HB_TRACK_INFO.length; i++) {
        const b = c.HB_TRACK_INFO[i];
        assert.ok(b.x0 >= vb.x0 && b.y0 >= vb.y0 && b.x1 <= vb.x1 && b.y1 <= vb.y1, `view hb ${b.act} inside box`);
        for (let j = i + 1; j < c.HB_TRACK_INFO.length; j++) {
          const o = c.HB_TRACK_INFO[j];
          assert.equal(b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0, false, `view hitboxes ${b.act} & ${o.act} no overlap`);
        }
      }

      // Edit mode: bodyH <= bodyBot - bodyY, positive clip height, and all 7 fields reachable
      clickBox(c, 'edit');
      const lay = c.ssTrackInfoEditLayout();
      assert.ok(lay.bodyH > 0, `edit bodyH positive (${appearance} s=${density})`);
      assert.ok(lay.bodyH <= lay.bodyBot - lay.bodyY, `edit bodyH (${lay.bodyH}) <= bodyBot-bodyY (${lay.bodyBot - lay.bodyY})`);

      for (let idx = 0; idx < 7; idx++) {
        c.ssTrackInfoFocusField(idx, false);
        const editClips = [];
        c.drawTrackInfo(graphics(editClips));
        for (const cl of editClips) assert.ok(cl.h > 0 && cl.w > 0, `edit clip positive (${appearance} s=${density})`);
        const fh = c.HB_TRACK_INFO.find(b => b.act === 'field' && b.index === idx);
        assert.ok(fh, `field ${idx} visible when focused (${appearance} s=${density})`);
        assert.ok(fh.y0 >= lay.bodyY && fh.y1 <= lay.bodyBot, `field ${idx} within [bodyY, bodyBot]`);
        assert.ok((fh.y1 - fh.y0) >= lay.rowH - 1, `field ${idx} not clipped to sliver (h=${fh.y1 - fh.y0}, rowH=${lay.rowH})`);
      }
    }
  }
});

test('click-to-caret snaps off UTF-16 surrogate pairs and ssTrackInfoChar(127) rejects DEL', () => {
  const { c } = makeContext();
  c.ssOpenTrackInfo(sampleHandle({ '%title%': '🎵🎶' }), () => {});
  c.drawTrackInfo(graphics());
  clickBox(c, 'edit');
  c.drawTrackInfo(graphics());

  const f0 = c.HB_TRACK_INFO.find(b => b.act === 'field' && b.index === 0);
  assert.ok(f0);
  // Click inside first emoji ('🎵') at ~25% of its rendered width
  const emojiW = f0.stops[1].px;
  assert.equal(c.ssTrackInfoClick(f0.textX + emojiW * 0.25, (f0.y0 + f0.y1) / 2), true);
  assert.ok(c.ssTrackInfo.caret === 0 || c.ssTrackInfo.caret === 2, 'caret must land on valid surrogate boundary, got ' + c.ssTrackInfo.caret);

  c.ssTrackInfoChar('X'.charCodeAt(0));
  const units = Array.from(c.ssTrackInfo.draft.TITLE).map(ch => ch.codePointAt(0));
  assert.ok(!units.some(cp => cp >= 0xD800 && cp <= 0xDFFF), 'no lone surrogates after click + type');

  // Reject DEL (127)
  const before = c.ssTrackInfo.draft.TITLE;
  assert.equal(c.ssTrackInfoChar(127), true);
  assert.equal(c.ssTrackInfo.draft.TITLE, before, 'DEL (127) must not be inserted');
});

test('track info keeps consistent modal width across View/Edit and never invalidates row rasters on caret blink or hover', () => {
  const { c, timers, stats } = makeContext({ W: 1280, H: 800 });
  c.ssSceneImage = { Width: 1280, Height: 800 };
  const rects = [];
  c.window.RepaintRect = (x, y, w, h) => rects.push({ x, y, w, h });
  c.ssOpenTrackInfo(sampleHandle(), () => {});
  c.drawTrackInfo(graphics());
  const viewWidth = c.ssTrackInfoBox.x1 - c.ssTrackInfoBox.x0;
  clickBox(c, 'edit');
  c.drawTrackInfo(graphics());
  const editWidth = c.ssTrackInfoBox.x1 - c.ssTrackInfoBox.x0;
  assert.equal(editWidth, viewWidth, 'View and Edit modes share exact modal width without horizontal jump');

  const beforeRasters = stats().rowRasterInvalidations;
  const beforeRects = rects.length;
  for (const [, t] of timers) t.fn();
  assert.equal(stats().rowRasterInvalidations, beforeRasters, 'caret blink must not invalidate row rasters');
  assert.ok(rects.length > beforeRects, 'caret blink uses localized RepaintRect on modal box');

  // Verify app.js ssPaintFrame includes ssTrackInfo in modal & hover/selection guards
  const appSrc = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(appSrc, /var modal=.*hasTrackInfo/, 'app.js modal guard includes ssTrackInfo so 1 Hz dirtyBar never erases it');
  assert.match(appSrc, /if\(!modal&&!ssPopupRestore&&!fsMode\)\{[\s\S]*?if\(ssHoverDirty&&/, 'app.js hover fast-path skips background rows while ssTrackInfo is open');
});

console.log(`Summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
