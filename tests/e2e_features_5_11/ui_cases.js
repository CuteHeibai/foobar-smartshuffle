'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHost, fixtureTrack } = require('./theme_host');

const cases = [];
const test = (tier, feature, name, run) => cases.push({ tier, feature, name, run });

function settings(host, section) {
    host.clickHit('HB_TOP_ACTIONS', /^settings$/);
    host.expectText(/^设置$/);
    if (section) host.clickText(section);
}

function settingsControl(host, label) {
    settings(host);
    for (const section of [null, /^高级$/, /^个人与统计$/, /^播放与音频$/, /^快捷键$/]) {
        if (section && !host.labelBox(section)) continue;
        if (section) host.clickText(section);
        for (let page = 0; page < 5; ++page) {
            if (host.labelBox(label)) return host.clickText(label);
            host.scroll(-2);
        }
    }
    assert.fail('settings does not expose ' + label);
}

function favorite(host, from = 0) {
    const request = host.request('personal_set', from);
    assert.equal(request.kind, 'favorites');
    assert.ok(Array.isArray(request.tracks), 'tracks must be a string array');
    assert.deepEqual(request.tracks, [host.track.id]);
    assert.ok(!('value' in request) || typeof request.value === 'boolean', 'value must be boolean when present');
    return request;
}

function togglesFavorite(host, prior, from = 0) {
    const request = favorite(host, from);
    if ('value' in request) assert.equal(request.value, !prior);
    return request;
}

function applyFavorite(host, members, revision, from) {
    const prior = members.has(host.track.id);
    const request = togglesFavorite(host, prior, from);
    const id = request.tracks[0];
    const value = 'value' in request ? request.value : !members.has(id);
    if (value) members.add(id);
    else members.delete(id);
    assert.equal(members.has(host.track.id), !prior);
    host.reply(request, { ok: true }, { personal: { ...host.context.ssState.personal,
        revision, now_favorite: members.has(host.track.id), favorites_count: members.size } });
    return request;
}

function resumed({ favored = false, ...options } = {}) {
    const track = options.track || fixtureTrack();
    return createHost({
        ...options, track, state: {
            resume: { id: track.id, title: track.title, artist: track.artist, duration: 180,
                seconds: 42, playlist: '{5fe7b060-8e60-4a98-ad58-112233445566}', item: 0 },
            personal: { enabled: true, history_enabled: true, revision: 3, favorites_count: favored ? 1 : 0,
                later_count: 0, resume_favorite: favored, resume_later: false }, ...options.state
        }
    });
}

function active(options = {}) {
    const track = options.track || fixtureTrack();
    return createHost({
        ...options, track, playing: true, state: {
            now_id: track.id, personal: { enabled: true, history_enabled: true, revision: 1,
                favorites_count: 0, later_count: 0, now_favorite: false, now_later: false },
            ...options.state
        }
    });
}

function openEditor(host) {
    host.openTrackInfo();
    host.clickText(/^编辑信息$/);
    host.expectText(/^保存$/);
}

function openStats(host) {
    host.clickText(/^聆听统计$/);
    return host.request('listening_stats');
}

function enterMini(host) {
    const from = host.writes.length;
    host.paint();
    for (const surface of ['HB_CTRL', 'HB_TOP_ACTIONS']) {
        if (!host.context[surface]?.some(hit => /mini/i.test(hit.act || hit.id || ''))) continue;
        host.clickHit(surface, /mini/i);
        return host.request('mini_player', from);
    }
    if (host.labelBox(/迷你播放器/)) {
        host.clickText(/迷你播放器/);
        return host.request('mini_player', from);
    }
    host.clickText(/^视图$/);
    host.clickText(/迷你播放器/);
    return host.request('mini_player', from);
}

function miniHost(options = {}) {
    const host = resumed({ ...options, state: {
        mini_player: { enabled: true, always_on_top: false }, ...options.state
    } });
    host.resize(options.miniWidth || 340, options.miniHeight || 120);
    return host;
}

function miniAction(host, regex) {
    host.paint();
    for (const surface of ['HB_MINI', 'HB_MINI_CTRL', 'HB_CTRL', 'HB_TOP_ACTIONS']) {
        if (!host.context[surface]?.some(hit => regex.test(hit.act || hit.id || ''))) continue;
        return host.clickHit(surface, regex);
    }
    assert.fail('compact frame has no clickable ' + regex);
}

function confirmMini(host, request) {
    const mini_player = { enabled: request.enabled, always_on_top: request.always_on_top ?? false };
    host.reply(request, { ok: true, mini_player }, { mini_player });
    host.resize(...(request.enabled ? [520, 160] : [1360, 880]));
}

function playbackRequest(host, request, expectedId) {
    if (request.op === 'play_match') {
        assert.equal(request.track_id, expectedId);
        assert.ok(Array.isArray(request.tracks) && request.tracks.every(id => typeof id === 'string') &&
            request.tracks.includes(expectedId), 'play_match must contain the selected track');
    } else if (request.op === 'play') {
        assert.ok(Number.isInteger(request.playlist) && request.playlist >= 0 && request.playlist < host.context.plman.PlaylistCount);
        const items = host.context.plman.GetPlaylistItems(request.playlist);
        const item = 'item' in request ? request.item : 0;
        assert.ok(Number.isInteger(item) && items[item]);
        assert.equal(items[item].RawPath + '|' + items[item].SubSong, expectedId);
    } else {
        assert.ok(['play_pause', 'play_start'].includes(request.op));
        // For generic transport, native selects lastTrack via resume_session() on cold start.
        assert.equal(host.fb.GetNowPlaying()?.id || host.context.ssState.resume?.id, expectedId);
    }
}

const playOps = ['play_pause', 'play_start', 'play', 'play_match'];
function expectNoPlayback(host, from, calls) {
    assert.ok(!host.writes.slice(from).some(item => /^play(?:_|$)|^next$/.test(item.op)));
    assert.ok(!host.calls.slice(calls).some(([kind]) => ['play', 'play-pause', 'play-item', 'next'].includes(kind)));
}
function playCompact(host) {
    const from = host.writes.length, callStart = host.calls.length;
    const activeTrack = host.fb.IsPlaying || host.fb.IsPaused;
    miniAction(host, /^play$/);
    host.acknowledgeHandshake();
    const requests = host.writes.slice(from).filter(item => playOps.includes(item.op));
    const direct = host.calls.slice(callStart).filter(([action]) => ['play-pause','play','play-item','next'].includes(action));
    if (activeTrack) {
        assert.equal(host.fb.GetNowPlaying()?.id, host.track.id);
        assert.deepEqual(direct, [['play-pause']], 'resume the existing track exactly once');
        assert.equal(requests.length, 0, 'do not start the active song again through the bridge');
        return;
    }
    assert.deepEqual(direct, []);
    assert.equal(requests.length, 1, 'compact cold start must issue one transport request');
    const [request] = requests;
    playbackRequest(host, request, host.track.id);
    host.reply(request);
}

test(1, 5, 'Ctrl+L at playback sends a favorite update for the exact RawPath', () => {
    const host = active();
    host.key(76, 17);
    togglesFavorite(host, false);
});

test(1, 5, 'cold Ctrl+L uses resumed track before foobar has a now-playing handle', () => {
    const host = resumed();
    assert.equal(host.fb.GetNowPlaying(), null);
    host.key(76, 17);
    togglesFavorite(host, false);
});

test(1, 5, 'cold Ctrl+L removes a favorite already indicated by the Bridge', () => {
    const host = resumed({ favored: true });
    host.key(76, 17);
    togglesFavorite(host, true);
});

test(1, 5, 'shortcut settings exposes both Ctrl+L and native keyboard preferences', () => {
    const host = active();
    settingsControl(host, /(?:打开|配置|管理).*(?:快捷键|键盘)/);
    host.expectText(/Ctrl\s*[+＋]\s*L/i);
    host.request('open_shortcuts');
});

test(1, 5, 'successful favorite update gives lightweight visible confirmation', () => {
    const host = active();
    host.key(76, 17);
    const request = favorite(host);
    host.reply(request, { ok: true }, { personal: { enabled: true, now_favorite: true, revision: 2 } });
    host.expectText(/(?:已收藏|加入收藏|已添加到收藏)/);
});

test(2, 5, 'bare L never toggles favorite while the modified key still works', () => {
    const host = active();
    const from = host.writes.length;
    host.key(76);
    assert.equal(host.writes.length, from);
    host.key(76, 17);
    favorite(host, from);
});

test(2, 5, 'no current or resume track does not create a favorite request', () => {
    const host = createHost();
    const from = host.writes.length;
    host.key(76, 17);
    assert.equal(host.writes.length, from);
    host.publish({ resume: { id: host.track.id, title: host.track.title, artist: host.track.artist,
        duration: 180, seconds: 12, playlist: 0, item: 0 } });
    host.key(76, 17);
    favorite(host, from);
});

test(2, 5, 'Ctrl+L is suppressed by a focused search input', () => {
    const host = active();
    host.clickText(/^搜索$/);
    host.chars('needle');
    host.expectText(/needle/);
    const from = host.writes.length;
    host.key(76, 17);
    assert.equal(host.writes.length, from);
    host.key(27);
    host.clickText(/^首页$/);
    host.key(76, 17);
    favorite(host, from);
});

test(2, 5, 'favorite failure shows an error without a false success toast', () => {
    const host = active();
    host.key(76, 17);
    host.reply(favorite(host), { ok: false, error: 'Fixture favorite rejected' });
    host.expectText(/Fixture favorite rejected/);
    assert.ok(!host.labels().some(text => /^(?:已收藏|已添加到收藏)$/.test(text)));
});

test(2, 5, 'wrong Bridge version or request ID cannot confirm a queued favorite', () => {
    const host = active();
    host.key(76, 17);
    const request = favorite(host);
    host.rawState(JSON.stringify({ version: 2, request_id: request.id, response: { ok: true } }));
    host.rawState(JSON.stringify({ version: 1, request_id: 'different-request', response: { ok: true } }));
    assert.ok(!host.labels().some(text => /^(?:已收藏|已添加到收藏)$/.test(text)));
    host.reply(request, { ok: true }, { personal: { enabled: true, now_favorite: true, revision: 2 } });
    host.expectText(/(?:已收藏|加入收藏|已添加到收藏)/);
});

test(3, [5, 6], 'cold-start favorite can be toggled from within mini player', () => {
    const host = miniHost();
    host.expectText(/Echoes under glass/);
    assert.ok(host.labelBox(/Echoes under glass/), 'resume title must be in the compact viewport');
    miniAction(host, /favorite/);
    const request = togglesFavorite(host, false);
    host.reply(request, { ok: true }, { personal: { enabled: true, history_enabled: true,
        revision: 4, favorites_count: 1, resume_favorite: true, resume_later: false } });
    host.expectText(/(?:已收藏|加入收藏|已添加到收藏)/);
});

test(4, 5, '20 acknowledged favorite toggles keep value and track identity in order', () => {
    const host = active();
    const unique = new Set();
    const members = new Set();
    for (let i = 0; i < 20; ++i) {
        const from = host.writes.length;
        host.key(76, 17);
        const request = applyFavorite(host, members, i + 2, from);
        assert.ok(!unique.has(request.id));
        unique.add(request.id);
        assert.equal(members.has(host.track.id), i % 2 === 0);
    }
    assert.equal(unique.size, 20);
});

test(1, 6, 'visible mini-player entry emits enabled Bridge command', () => {
    const host = active();
    assert.equal(enterMini(host).enabled, true);
});

test(1, 6, 'compact resize paints resumed title and artist in its actual viewport', () => {
    const host = miniHost();
    host.expectText(/Echoes under glass/);
    const title = host.labelBox(/Echoes under glass/);
    const artist = host.labelBox(/Quartet North/);
    assert.ok(title && artist && title.y < 120 && artist.y < 120);
    assert.ok(!host.labels().some(label => /^首页$/.test(label)));
});

test(1, 6, 'compact pin keeps mini active and asks Bridge for topmost', () => {
    const host = miniHost();
    miniAction(host, /pin|topmost/);
    const request = host.request('mini_player');
    assert.equal(request.enabled, true);
    assert.equal(request.always_on_top, true);
});

test(1, 6, 'restore sends disabled and normal draw returns after state confirmation', () => {
    const host = miniHost();
    miniAction(host, /restore|exit/);
    const request = host.request('mini_player');
    assert.equal(request.enabled, false);
    host.reply(request, { ok: true, mini_player: { enabled: false, always_on_top: false } },
        { mini_player: { enabled: false, always_on_top: false } });
    host.resize(1360, 880);
    host.expectText(/^首页$/);
});

test(1, 6, 'compact cold-start play resumes the saved track', () => {
    const host = miniHost();
    assert.equal(host.fb.GetNowPlaying(), null);
    host.expectText(/^Echoes under glass$/);
    playCompact(host);
});

test(2, 6, 'compact size below the normal minimum does not request a forced upscale', () => {
    const host = miniHost({ miniWidth: 260, miniHeight: 72 });
    host.calls.length = 0;
    const draws = host.resize(280, 86);
    host.advance(20);
    assert.ok(!host.calls.some(([kind, w, h]) => kind === 'set-size' && (w >= 920 || h >= 600)));
    assert.ok(draws.some(draw => draw.kind === 'text' && draw.y < 86 && /Echoes/.test(draw.text)));
});

test(2, 6, 'settings remains active when a mini acknowledgement arrives while settings is open', () => {
    const host = active();
    settings(host);
    host.publish({ mini_player: { enabled: true, always_on_top: false } });
    host.expectText(/^设置$/);
    host.key(27);
    host.publish({ mini_player: { enabled: true, always_on_top: true } });
    host.resize(340, 120);
    assert.ok(host.labelBox(/Echoes under glass/), 'compact viewport becomes active after leaving settings');
});

test(2, 6, 'fullscreen never competes with the compact footer controls', () => {
    const host = active();
    host.clickHit('HB_CTRL', /^fullscreen$/);
    host.publish({ mini_player: { enabled: true, always_on_top: false } });
    for (const surface of ['HB_MINI', 'HB_MINI_CTRL', 'HB_CTRL', 'HB_TOP_ACTIONS']) {
        host.paint();
        assert.ok(!host.context[surface]?.some(hit => /pin|topmost/i.test(hit.act || hit.id || '')));
    }
    host.key(27);
    host.publish({ mini_player: { enabled: true, always_on_top: true } });
    host.resize(340, 120);
    assert.ok(host.labelBox(/Echoes under glass/), 'compact viewport becomes active after leaving fullscreen');
});

test(2, 6, 'compact transport does not fabricate a resume request for an empty profile', () => {
    const host = createHost({ state: { mini_player: { enabled: true, always_on_top: false } } });
    host.resize(340, 120);
    miniAction(host, /pin|topmost/);
    const pin = host.request('mini_player');
    host.reply(pin, { ok: true, mini_player: { enabled: true, always_on_top: true } },
        { mini_player: { enabled: true, always_on_top: true } });
    const from = host.writes.length, calls = host.calls.length;
    miniAction(host, /^play$/);
    host.acknowledgeHandshake();
    expectNoPlayback(host, from, calls);
});

test(2, 6, 'pin can be cleared on a previously pinned compact window', () => {
    const host = miniHost({ state: { mini_player: { enabled: true, always_on_top: true } } });
    miniAction(host, /pin|topmost/);
    const request = host.request('mini_player');
    assert.equal(request.enabled, true);
    assert.equal(request.always_on_top, false);
});

test(3, 6, 'same compact resume item remains visible at 150% DPI in light and dark palettes', () => {
    const draws = ['light', 'dark'].map(appearance => {
        const host = miniHost({ dpi: 144, miniWidth: 520, miniHeight: 160, appearance });
        const title = host.labelBox(/Echoes under glass/);
        assert.ok(title && title.y < 160);
        return title;
    });
    assert.notEqual(draws[0].color, draws[1].color);
});

test(4, 6, 'repeated compact enter/pin/restore cycles preserve the normal shell', () => {
    const host = resumed();
    for (let cycle = 0; cycle < 3; ++cycle) {
        const request = enterMini(host);
        const mini_player = { enabled: true, always_on_top: false };
        host.reply(request, { ok: true, mini_player }, { mini_player });
        host.resize(340, 120);
        const from = host.writes.length;
        miniAction(host, /pin|topmost/);
        const pin = host.request('mini_player', from);
        assert.equal(pin.always_on_top, true);
        const pinned = { enabled: true, always_on_top: true };
        host.reply(pin, { ok: true, mini_player: pinned }, { mini_player: pinned });
        const fromRestore = host.writes.length;
        miniAction(host, /restore|exit/);
        const restore = host.request('mini_player', fromRestore);
        assert.equal(restore.enabled, false);
        const normal = { enabled: false, always_on_top: false };
        host.reply(restore, { ok: true, mini_player: normal }, { mini_player: normal });
        host.resize(1360, 880);
        host.expectText(/^首页$/);
    }
});

test(1, 7, 'interactive merge switch refreshes the stats request and resets its page', () => {
    const host = createHost();
    const first = openStats(host);
    assert.equal(first.merge_by_track, false);
    host.reply(first, { ok: true, stats: { total: 0, rows: [], overview: {} } });
    const from = host.writes.length;
    host.clickText(/^合并同名曲目$/);
    host.advance(300);
    host.acknowledgeHandshake();
    const second = host.request('listening_stats', from);
    assert.equal(second.merge_by_track, true);
    assert.equal(second.offset, 0);
    assert.equal(second.from, first.from);
    assert.equal(second.to, first.to);
});

test(3, 7, 'duplicate scan renders track files and delete gates apply on fresh token', () => {
    const host = active();
    settingsControl(host, /重复文件体检/);
    const scan = host.request('library_duplicates');
    const first = { track_id: host.track.id, path: host.track.Path, format: 'FLAC',
        duration: 180, play_count: 9, shared_file: false };
    const other = { track_id: 'file://P:\\Music\\second.mp3|0', path: 'P:\\Music\\second.mp3',
        format: 'MP3', duration: 182, play_count: 2, shared_file: false };
    host.reply(scan, { ok: true, groups: [{ key: 'song', title: 'Fixture duplicates',
        artist: 'Quartet North', duration: 180, items: [first, other] }], total_groups: 1, total_duplicates: 1 });
    host.expectText(/Fixture duplicates/);
    host.expectText(/second\.mp3/);
    const from = host.writes.length;
    host.clickText(/(?:移到|移入|移至).*回收站/);
    const prepare = host.request('recycle_prepare', from);
    assert.ok([first.track_id, other.track_id].includes(prepare.track_id));
    assert.ok(!host.writes.slice(from).some(item => item.op === 'recycle_apply'));
    confirmRecycle(host, prepare, from, secondPath(prepare.track_id));

    function secondPath(id) { return id === first.track_id ? first.path : other.path; }
});

function confirmRecycle(host, prepare, from, file) {
    const token = 'fixture-confirm-' + prepare.id;
    host.reply(prepare, { ok: true, recycle: { token, path: file,
        bytes: 4096, shared_file: false, playing: false } });
    const prepared = host.writes.length;
    assert.ok(!host.writes.slice(from).some(item => item.op === 'recycle_apply'), 'recycled before confirmation');
    host.clickText(/^移到回收站$/);
    assert.equal(host.request('recycle_apply', prepared).token, token);
}

test(1, 7, 'duplicate catalog can locate a copy without posting a recycle operation', () => {
    const host = active();
    settingsControl(host, /重复文件体检/);
    const query = host.request('library_duplicates');
    const item = { track_id: host.track.id, path: host.track.Path, format: 'FLAC',
        duration: 180, play_count: 7, shared_file: false };
    const copy = { track_id: 'file://P:\\Music\\neighbor.mp3|0', path: 'P:\\Music\\neighbor.mp3',
        format: 'MP3', duration: 182, play_count: 2, shared_file: false };
    host.reply(query, { ok: true, groups: [{ key: 'fixture-group', title: 'Fixture songs',
        artist: 'Fixture Artist', duration: 180, items: [item, copy] }], total_groups: 1, total_duplicates: 1 });
    host.expectText(/FLAC/);
    host.expectText(/MP3/);
    const from = host.writes.length;
    host.clickText(/定位(?:文件)?|打开所在(?:文件夹|目录)/);
    host.acknowledgeHandshake();
    const locate = host.writes.slice(from).find(entry => /^(?:reveal_track|open_folder)$/.test(entry.op));
    assert.ok(locate, 'locate action did not reach Bridge');
    assert.ok([item.track_id, copy.track_id].includes(locate.track_id) || [item.path, copy.path].includes(locate.path));
    assert.ok(!host.writes.slice(from).some(entry => entry.op.startsWith('recycle_')));
});

function overview() {
    const end = Date.UTC(2026, 10, 30, 12);
    const heatmap = Array.from({ length: 90 }, (_, index) => ({
        date: new Date(end - (89 - index) * 86400000).toISOString().slice(0, 10),
        seconds: index === 89 ? 270 : 0, tracks: index === 89 ? 3 : 0
    }));
    return { seconds: 270, plays: 3, unique: 3, daily: { '2026-11-30': 270 },
        artists: [], albums: [], total_seconds: 270, daily_avg_seconds: 3, active_days: 1,
        heatmap_90d: heatmap, hourly_24: Array.from({ length: 24 }, (_, i) => i === 11 ? 270 : 0),
        hourly_24_tracks: Array.from({ length: 24 }, (_, i) => i === 11 ? 3 : 0),
        top_artists: [{ artist: 'Unique Recap Artist', seconds: 270, share: 1 }] };
}

function checkMergedRecap(mergedOverview) {
    const host = createHost({ width: 850, height: 1040, appearance: 'dark' });
    const initial = openStats(host);
    host.reply(initial, { ok: true, stats: { total: 0, rows: [], overview: {} } });
    const fromMerge = host.writes.length;
    host.clickText(/^合并同名曲目$/);
    host.advance(300);
    const merged = host.request('listening_stats', fromMerge);
    assert.equal(merged.merge_by_track, true);
    assert.notEqual(merged.id, initial.id);
    host.reply(merged, { ok: true, stats: { total: 0, rows: [], overview: mergedOverview } });
    host.clickText(/^听歌概览$/);
    host.expectLine(/活跃 1 天 · 共 4 分 30 秒/);
    host.expectLine(/高峰 11:00 · 4 分 30 秒/);
    host.expectLine(/Unique Recap Artist.*100% · 4 分 30 秒/);
}

test(3, [7, 8], 'merge query still draws recap data in a narrow dark window', () => checkMergedRecap(overview()));

test(1, 8, 'overview paints the returned top artist and actual activity sections', () => {
    const host = createHost({ height: 1400, state: { display: { work_width: 1920, work_height: 1440 } } });
    const request = openStats(host);
    host.reply(request, { ok: true, stats: { total: 0, rows: [], overview: overview() } });
    host.clickText(/^听歌概览$/);
    host.expectText(/热力图/);
    host.expectText(/时段/);
    host.expectText(/Unique Recap Artist/);
});

test(1, 9, 'track info opens editor and sends cover browse for exact track', () => {
    const host = active();
    openEditor(host);
    host.clickHit('HB_TRACK_INFO', /^field$/);
    for (const text of ['标题', '歌手', '专辑', '专辑歌手', '流派', '日期', '音轨号'])
        host.expectText(new RegExp('^' + text + '$'));
    host.clickText(/更换封面/);
    const request = host.request('update_cover');
    assert.equal(request.track_id, host.track.id);
    assert.equal(request.browse, true);
});

test(3, [5, 9], 'focused editor keeps Space as text and blocks favorite shortcut before tag save', () => {
    const host = active();
    const members = new Set();
    const before = host.writes.length;
    host.key(76, 17);
    applyFavorite(host, members, 2, before);
    openEditor(host);
    host.clickHit('HB_TRACK_INFO', /^field$/);
    const focused = host.writes.length;
    host.key(35);
    host.key(32);
    host.chars(' Local');
    host.key(76, 17);
    assert.ok(!host.calls.some(([kind]) => kind === 'play-pause'));
    assert.ok(!host.writes.some(request => request.op === 'play_pause'));
    assert.ok(!host.writes.slice(focused).some(request => request.op === 'personal_set'));
    host.expectText(/Echoes under glass Local/);
    host.clickText(/^保存$/);
    const request = host.request('update_tags');
    assert.equal(request.track_id, host.track.id);
    assert.equal(request.tags.TITLE, 'Echoes under glass Local');
    host.reply(request, { ok: true, updated_track_id: request.track_id, tags: request.tags });
    host.expectText(/标签已保存/);
    host.key(27);
    assert.ok(!host.labelBox(/^编辑信息$/));
    const closed = host.writes.length;
    host.key(76, 17);
    applyFavorite(host, members, 3, closed);
    assert.equal(members.size, 0);
});

test(4, [9, 6], 'saved tag and replacement cover are redrawn together on entering mini player', async () => {
    function art(kind, Width = 80, Height = 80) {
        return { kind, Width, Height, ApplyMask() {}, Dispose() {},
            Resize: (width, height) => art(kind, width, height) };
    }
    let embedded = art('fixture-old-cover');
    const artReads = [];
    const host = active({ albumArt(handle) {
        artReads.push({ id: handle?.id, kind: embedded.kind });
        return { image: embedded };
    } });
    const hasArt = (frame, kind) => frame.some(draw => draw.kind === 'image' && draw.source === kind);
    const settleArt = async () => {
        host.paint();
        await new Promise(setImmediate);
        host.advance(80);
        return host.paint();
    };
    assert.ok(hasArt(await settleArt(), embedded.kind), 'original cover did not render');

    openEditor(host);
    host.clickHit('HB_TRACK_INFO', /^field$/);
    host.key(65, 17);
    host.chars('New fixture title');
    host.clickText(/^保存$/);
    const edit = host.request('update_tags');
    assert.equal(edit.track_id, host.track.id);
    assert.equal(edit.tags.TITLE, 'New fixture title');
    host.reply(edit, { ok: true, pending: true });
    host.expectText(/保存中/);

    // The SDK updates the handle before publishing the asynchronous completion.
    host.track.tags['%title%'] = edit.tags.TITLE;
    host.track.title = edit.tags.TITLE;
    host.publish({ tag_edit: { id: edit.id, updated_track_id: edit.track_id, pending: false, ok: true, tags: edit.tags } });
    host.expectText(/标签已保存/);
    host.expectText(/^New fixture title$/);
    const fromCover = host.writes.length;
    host.clickText(/更换封面/);
    const cover = host.request('update_cover', fromCover);
    assert.equal(cover.track_id, edit.track_id);
    assert.equal(cover.browse, true);
    const beforeReload = artReads.length;
    embedded = art('fixture-renewed-cover');
    host.reply(cover, { ok: true, updated_track_id: cover.track_id });
    host.expectText(/封面已更新/);
    host.key(27);

    const mini = enterMini(host);
    assert.equal(mini.enabled, true);
    confirmMini(host, mini);
    const frame = await settleArt();
    assert.ok(artReads.slice(beforeReload).some(read => read.id === edit.track_id && read.kind === embedded.kind));
    assert.ok(hasArt(frame, embedded.kind), 'mini frame did not draw the refreshed cover');
    assert.ok(!hasArt(frame, 'fixture-old-cover'), 'mini frame drew stale artwork');
    host.expectText(/^New fixture title$/);
});

test(2, 9, 'Cancel dismisses the editor and never sends a tag update', () => {
    const host = active();
    openEditor(host);
    host.clickText(/^取消$/);
    host.expectText(/^编辑信息$/);
    assert.ok(!host.labelBox(/^保存$/));
    assert.ok(!host.writes.some(request => request.op === 'update_tags'));
});

function dspFixture(options = {}) {
    return {
        crossfade: { available: true, enabled: false, duration_ms: 1000 },
        equalizer: { available: true, enabled: false, preset: 'flat',
            presets: ['flat', 'bass_boost', 'vocal', 'pop', 'acg_rock', 'jazz', 'classical'] },
        ...options
    };
}

function audioSettings(host, dsp) {
    settings(host, /^播放与音频$/);
    host.advance(100);
    host.acknowledgeHandshake();
    const state = host.request('dsp_state');
    host.reply(state, { ok: true, dsp });
    for (let page = 0; page < 5 && !host.labelBox(/淡入淡出/); ++page) host.scroll(-2);
    host.expectText(/淡入淡出/);
    host.expectText(/均衡器|EQ/);
}

test(1, 10, 'playback and audio settings draw Crossfader and EQ from the Bridge reply', () => {
    audioSettings(active({ appearance: 'dark' }), dspFixture());
});

test(2, 10, 'unavailable DSP reasons remain visible and controls issue no update', () => {
    const host = active();
    const dsp = dspFixture({
        crossfade: { available: false, enabled: false, duration_ms: 0, reason: 'Fixture Crossfader is missing' },
        equalizer: { available: false, enabled: false, preset: 'flat', presets: [],
            reason: 'Fixture Equalizer is missing' }
    });
    audioSettings(host, dsp);
    assert.ok(host.labels().some(text => /不可用|未安装|missing/.test(text)));
    const target = host.labelBox(/淡入淡出/);
    host.click(target.x + 10, target.y + 10);
    assert.ok(!host.writes.some(item => item.op === 'dsp_update'));
});

const shortCrossfade = /^(?:短|短淡入淡出|2 ?秒)$/;
const jazzPreset = /^(?:爵士|Jazz)$/i;

function selectionColors(host, control) {
    host.move(1, 1);
    host.advance(300);
    // A hover-only paint contains just the changed region. Measure a complete settings frame.
    host.context.repaintAll();
    const label = host.labelBox(control);
    assert.ok(label, 'missing DSP control ' + control);
    const x = label.x + label.w / 2, y = label.y + label.h / 2;
    const background = host.paint().filter(draw => draw.kind === 'rect' &&
        x >= draw.x && x < draw.x + draw.w && y >= draw.y && y < draw.y + draw.h).at(-1);
    return [label.color, background?.color];
}

function applyDspChoices(host) {
    const dsp = dspFixture();
    audioSettings(host, dsp);
    const selected = [];
    for (const [key, control] of [['crossfade', shortCrossfade], ['equalizer', jazzPreset]]) {
        const before = selectionColors(host, control);
        const label = host.labelBox(control).text;
        const from = host.writes.length;
        host.clickText(control);
        const update = host.request('dsp_update', from);
        const patch = update[key];
        assert.ok(patch && (!('enabled' in patch) || patch.enabled === true));
        if (key === 'crossfade') {
            assert.ok(Number.isInteger(patch.duration_ms) && patch.duration_ms >= 10 && patch.duration_ms <= 60000);
            if (/^\d/.test(label)) assert.equal(patch.duration_ms, parseInt(label, 10) * 1000);
        } else {
            assert.equal(patch.preset, 'jazz');
        }
        dsp[key] = { ...dsp[key], ...patch, enabled: true };
        // Only this correlated reply supplies the applied choice. Later snapshots omit DSP.
        host.reply(update, { ok: true, dsp });
        const colors = selectionColors(host, control);
        assert.notDeepEqual(colors, before, label + ' did not become selected');
        selected.push({ label, colors });
    }
    return selected;
}

function compactPlaybackRoundTrip(host) {
    host.key(27);
    const mini = enterMini(host);
    assert.equal(mini.enabled, true);
    confirmMini(host, mini);
    host.expectText(/Echoes under glass/);
    playCompact(host);
    // The SDK reports playback resumed after the compact transport request.
    host.fb.IsPaused = false;
    host.context.on_playback_pause(false);
    assert.equal(host.context.ssState.mini_player.enabled, true);
    host.expectText(/Echoes under glass/);
    const fromRestore = host.writes.length;
    miniAction(host, /restore|exit/);
    const restore = host.request('mini_player', fromRestore);
    assert.equal(restore.enabled, false);
    confirmMini(host, restore);
    host.expectText(/^首页$/);
}

function expectDspRetained(host, selected) {
    settings(host, /^播放与音频$/);
    for (const { label, colors } of selected) {
        const exact = new RegExp('^' + label + '$');
        for (let page = 0; page < 5 && !host.labelBox(exact); ++page) host.scroll(-2);
        assert.deepEqual(selectionColors(host, exact), colors, label + ' lost its selection');
    }
}

test(3, [6, 10], 'Crossfade and EQ choices survive compact playback and return to audio settings', () => {
    const host = active({ paused: true });
    const selected = applyDspChoices(host);
    compactPlaybackRoundTrip(host);
    expectDspRetained(host, selected);
});

test(4, [10, 6, 5], 'DSP choices survive compact playback, shortcut rebinding and Ctrl+L', () => {
    const binding = { id: 13, label: '稍后听', key: 'Ctrl+Alt+J' };
    const host = active({ paused: true, state: { shortcuts: [binding] } });
    const selected = applyDspChoices(host);
    compactPlaybackRoundTrip(host);
    const fromShortcuts = host.writes.length;
    settingsControl(host, /(?:打开|配置|管理).*(?:快捷键|键盘)/);
    const shortcuts = host.request('open_shortcuts', fromShortcuts);
    host.expectText(/Ctrl\s*\+\s*Alt\s*\+\s*J/i);
    // Repaint the binding reported by the native preferences boundary after a user edit.
    host.reply(shortcuts, { ok: true }, { shortcuts: [{ ...binding, key: 'Ctrl+Alt+K' }] });
    host.expectText(/Ctrl\s*\+\s*Alt\s*\+\s*K/i);
    assert.ok(!host.labelBox(/Ctrl\s*\+\s*Alt\s*\+\s*J/i));
    host.expectText(/Ctrl\s*[+＋]\s*L/i);
    host.key(27);
    const from = host.writes.length;
    host.key(76, 17);
    applyFavorite(host, new Set(), 2, from);
    host.expectText(/(?:已收藏|加入收藏|已添加到收藏)/);
    expectDspRetained(host, selected);
});

test(1, 11, 'export row opens native Save picker and acknowledges last backup', () => {
    const host = active();
    settingsControl(host, /备份个人数据/);
    const request = host.request('backup_export');
    assert.equal(request.browse, true);
    const path = 'P:\\Fixture\\portable.ssbak';
    const created_at = '2026-11-30T08:00:00Z';
    host.reply(request, { ok: true, file_count: 4, path, created_at, sha256: 'a'.repeat(64) },
        { backup: { last_backup_at: created_at, last_backup_path: path } });
    host.expectText(/备份成功|已备份|备份已保存|2026[-/年]11[-/月]30|portable\.ssbak/);
});

test(2, 11, 'cancelling native export does not claim success or request restore', () => {
    const host = active();
    settingsControl(host, /备份个人数据/);
    const request = host.request('backup_export');
    host.reply(request, { ok: true, cancelled: true });
    assert.ok(!host.labels().some(text => /备份成功|已备份/.test(text)));
    assert.ok(!host.writes.some(item => item.op === 'backup_import'));
});

function requestMergeRestore(host) {
    const from = host.writes.length;
    settingsControl(host, /从备份恢复/);
    host.clickText(/合并收藏与历史|合并恢复/);
    const restore = host.request('backup_import', from);
    assert.equal(restore.mode, 'merge');
    assert.equal(restore.browse, true);
    return restore;
}

test(3, 11, 'restore merge sends explicit mode and displays the acknowledged result', () => {
    const host = active();
    const restore = requestMergeRestore(host);
    const restored_at = '2026-11-19T12:00:00Z';
    host.reply(restore, { ok: true, mode: 'merge', restored_at,
        backup_dir: 'P:\\Fixture\\backup', stats: { favorites: 3, later: 2, history: 5 } },
        { backup: { last_restore_at: restored_at } });
    host.expectText(/恢复成功|已恢复|上次恢复/);
    host.expectLine(/2026[-/年]11[-/月]19/);
});

function restoreReplay() {
    // The full runner supplies the live native import. Node alone replays its captured wire data.
    const file = process.argv[3] || path.join(__dirname, 'favorite-restore.json');
    const replay = JSON.parse(fs.readFileSync(file, 'utf8'));
    const source = replay.track;
    const track = fixtureTrack({ file: source.id.slice(7, source.id.lastIndexOf('|')),
        subsong: Number(source.id.split('|').at(-1)), title: source.title, artist: source.artist });
    assert.equal(track.id, source.id);
    const members = new Set(replay.members);
    assert.equal(replay.before.now_favorite, false);
    assert.ok(replay.personal.now_favorite && members.has(track.id));
    assert.equal(replay.response.stats.favorites, members.size);
    const host = active({ track, state: { personal: { enabled: true, history_enabled: true, ...replay.before } } });
    return { host, replay, members };
}

test(3, [5, 11], 'restored membership lights the current-track heart and its action removes the exact member', () => {
    const { host, replay, members } = restoreReplay();
    function heart() {
        host.move(1, 1);
        const frame = host.paint();
        const hit = host.context.HB_CTRL.find(item => item.act === 'favorite');
        assert.ok(hit, 'missing current-track favorite control');
        const icon = frame.findLast(draw => draw.svg && draw.x >= hit.x0 && draw.x + draw.w <= hit.x1 &&
            draw.y >= hit.y0 && draw.y + draw.h <= hit.y1);
        assert.ok(icon, 'missing rendered heart icon');
        return icon.svg;
    }
    const off = heart();
    host.publish({ personal: { enabled: true, history_enabled: true, ...replay.personal } });
    assert.notEqual(heart(), off, 'import did not change the rendered heart');
    const from = host.writes.length;
    host.clickHit('HB_CTRL', /^favorite$/);
    applyFavorite(host, members, replay.personal.revision + 1, from);
    assert.ok(!members.has(host.track.id));
    assert.equal(heart(), off, 'removal did not restore the unselected heart');
});

test(3, [5, 11], 'Ctrl+L removes the current track from the just-restored favorite membership', () => {
    const { host, replay, members } = restoreReplay();
    const restore = requestMergeRestore(host);
    host.reply(restore, replay.response, { backup: { last_restore_at: replay.response.restored_at },
        personal: { enabled: true, history_enabled: true, ...replay.personal } });
    host.key(27);
    const from = host.writes.length;
    host.key(76, 17);
    applyFavorite(host, members, replay.personal.revision + 1, from);
    assert.equal(members.size, replay.response.stats.favorites - 1);
    assert.ok(!members.has(host.track.id));
    host.expectText(/取消收藏|移出收藏|已从收藏移除/);
});

// ============================================================================
// Extended Coverage: F5-F11 Tier 1/2 Edge Cases & Tier 4 Multi-Feature Workflows
// ============================================================================

test(2, 5, 'Ctrl+L is suppressed under preference modal, inline rename, and delete confirmation', () => {
    const host = active();
    let from = host.writes.length;

    host.context.ssOpen();
    host.reply(host.request('open'));
    assert.equal(host.context.ssModal, true);
    host.key(76, 17);
    assert.equal(host.writes.slice(from).filter(w => w.op === 'personal_set').length, 0);
    host.key(27);
    host.reply(host.request('cancel'));
    host.acknowledgeHandshake();
    from = host.writes.length;

    host.context.startRename(0);
    assert.ok(host.context.renameEdit);
    host.key(76, 17);
    assert.equal(host.writes.slice(from).filter(w => w.op === 'personal_set').length, 0);
    host.key(27);
    if (host.context.renameEdit) host.context.cancelRename();
    from = host.writes.length;

    host.context.confirmDel = { pl: 0, name: 'Fixture List' };
    host.context.applyKeyMode();
    host.key(76, 17);
    assert.equal(host.writes.slice(from).filter(w => w.op === 'personal_set').length, 0);
    host.context.confirmDel = null;
    host.context.applyKeyMode();

    host.key(76, 17);
    favorite(host, from);
});

test(2, 5, 'shortcut settings renders snapshot global shortcuts and toast auto-dismisses on timer', () => {
    const host = active({ state: {
        shortcuts: [{ id: 12, label: '智能随机：收藏当前曲', key: 'Ctrl+Alt+L' }]
    } });
    host.key(76, 17);
    const req = favorite(host);
    host.reply(req, { ok: true }, { personal: { enabled: true, now_favorite: true, revision: 2 } });
    host.expectText(/(?:已收藏|加入收藏|已添加到收藏)/);
    host.advance(3500);
    assert.ok(!host.labels().some(t => /(?:已收藏|加入收藏|已添加到收藏)/.test(t)),
        'favorite toast must auto-dismiss after 3000ms');

    settings(host, /^快捷键$/);
    host.expectText(/Ctrl\s*[+＋]\s*L/i);
    host.expectText(/Ctrl\s*\+\s*Alt\s*\+\s*L/i);
});

test(2, 6, 'on_playback_time updates compact mini-player seek bar progress', () => {
    const host = miniHost({ playing: true, state: { resume: null, now_id: fixtureTrack().id } });
    host.expectText(/Echoes under glass/);
    host.fb.PlaybackLength = 180;
    host.fb.PlaybackTime = 18;
    host.context.on_playback_time(18);
    const sumThinWidth = draws => draws
        .filter(d => d.kind === 'rect' && d.h > 0 && d.h <= 14 && d.w > 0)
        .reduce((acc, d) => acc + d.w, 0);
    const w18 = sumThinWidth(host.paint());

    host.fb.PlaybackTime = 120;
    host.context.on_playback_time(120);
    const frame120 = host.paint();
    const w120 = sumThinWidth(frame120);
    const hasUpdatedTime = frame120.some(d => d.kind === 'text' && /2:00/.test(d.text));
    assert.ok(hasUpdatedTime || w120 > w18,
        'on_playback_time must advance compact seek progress');
});

test(2, 6, 'ssTrackInfo remains exclusive when mini_player enabled arrives', () => {
    const host = active();
    host.openTrackInfo();
    host.expectText(/^编辑信息$/);
    host.publish({ mini_player: { enabled: true, always_on_top: false } });
    host.expectText(/^编辑信息$/);
    for (const surface of ['HB_MINI', 'HB_MINI_CTRL']) {
        host.paint();
        assert.ok(!(host.context[surface] || []).some(hit => /pin|topmost|restore/i.test(hit.act || hit.id || '')));
    }
    host.key(27);
    host.resize(340, 120);
    assert.ok(host.labelBox(/Echoes under glass/), 'compact viewport activates after closing ssTrackInfo');
});

test(2, 7, 'empty library_duplicates scan renders clean zero state without errors', () => {
    const host = active();
    settingsControl(host, /重复文件体检/);
    const scan = host.request('library_duplicates');
    host.reply(scan, { ok: true, groups: [], total_groups: 0, total_duplicates: 0 });
    host.expectText(/未发现重复|没有重复|暂无重复|无重复/);
    assert.ok(!host.labels().some(t => /NaN|undefined/.test(t)));
});

test(2, 7, 'library_duplicates error reply displays failure without fabricating groups', () => {
    const host = active();
    settingsControl(host, /重复文件体检/);
    const scan = host.request('library_duplicates');
    host.reply(scan, { ok: false, error: 'Fixture duplicate scan error' });
    host.expectText(/Fixture duplicate scan error|失败/);
    assert.ok(!host.writes.some(w => w.op.startsWith('recycle_')));
});

test(2, 7, 'duplicate recycle cancel and prepare error never emit recycle_apply', () => {
    const host = active();
    settingsControl(host, /重复文件体检/);
    const scan = host.request('library_duplicates');
    const first = { track_id: host.track.id, path: host.track.Path, format: 'FLAC',
        duration: 180, play_count: 5, shared_file: false };
    const second = { track_id: 'file://P:\\Music\\dup.mp3|0', path: 'P:\\Music\\dup.mp3',
        format: 'MP3', duration: 181, play_count: 1, shared_file: false };
    host.reply(scan, { ok: true, groups: [{ key: 'dup', title: 'Fixture dup', artist: 'Quartet North',
        duration: 180, items: [first, second] }], total_groups: 1, total_duplicates: 1 });

    const fromPrepare = host.writes.length;
    host.clickText(/(?:移到|移入|移至).*回收站/);
    const prepare = host.request('recycle_prepare', fromPrepare);
    host.reply(prepare, { ok: true, recycle: { token: 'cancel-tok', path: second.path,
        bytes: 4096, shared_file: false, playing: false } });
    host.clickText(/^取消$/);
    host.reply(host.request('recycle_cancel', fromPrepare));
    assert.ok(!host.writes.slice(fromPrepare).some(w => w.op === 'recycle_apply'),
        'cancelling recycle dialog must not send recycle_apply');

    const fromFail = host.writes.length;
    host.clickText(/(?:移到|移入|移至).*回收站/);
    const prepareFail = host.request('recycle_prepare', fromFail);
    host.reply(prepareFail, { ok: false, message: 'Fixture recycle denied' });
    host.expectText(/Fixture recycle denied|失败/);
    assert.ok(!host.writes.slice(fromFail).some(w => w.op === 'recycle_apply'));
});

test(2, 7, 'duplicate scan displays shared_file badge on CUE subsong items', () => {
    const host = active();
    settingsControl(host, /重复文件体检/);
    const scan = host.request('library_duplicates');
    const cue1 = { track_id: 'file://P:\\Music\\album.flac|1', path: 'P:\\Music\\album.flac',
        format: 'FLAC', duration: 180, play_count: 4, shared_file: true };
    const cue2 = { track_id: 'file://P:\\Music\\single.mp3|0', path: 'P:\\Music\\single.mp3',
        format: 'MP3', duration: 180, play_count: 2, shared_file: false };
    host.reply(scan, { ok: true, groups: [{ key: 'cue-dup', title: 'Shared Track', artist: 'Artist',
        duration: 180, items: [cue1, cue2] }], total_groups: 1, total_duplicates: 1 });
    host.expectText(/同文件|分轨|CUE|共享/);
});

test(2, 8, 'empty overview with zeroed 90-day heatmap renders without NaN', () => {
    const end = Date.UTC(2026, 10, 30, 12);
    const emptyOverview = {
        seconds: 0, plays: 0, unique: 0, daily: {}, artists: [], albums: [],
        total_seconds: 0, daily_avg_seconds: 0, active_days: 0,
        heatmap_90d: Array.from({ length: 90 }, (_, index) => ({
            date: new Date(end - (89 - index) * 86400000).toISOString().slice(0, 10),
            seconds: 0, tracks: 0
        })),
        hourly_24: Array.from({ length: 24 }, () => 0),
        hourly_24_tracks: Array.from({ length: 24 }, () => 0),
        top_artists: []
    };
    const host = createHost({ height: 1400, state: { display: { work_width: 1920, work_height: 1440 } } });
    const req = openStats(host);
    host.reply(req, { ok: true, stats: { total: 0, rows: [], overview: emptyOverview } });
    host.clickText(/^听歌概览$/);
    host.expectText(/热力图/);
    host.expectText(/暂无时段数据/);
    host.expectText(/暂无歌手收听记录/);
    assert.ok(!host.labels().some(t => /NaN|undefined/.test(t)));
});

test(2, 8, 'narrow 480px overview stacks heatmap, hourly bars, and top artists within viewport', () => {
    const host = createHost({ width: 480, height: 1400,
        state: { display: { work_width: 480, work_height: 1440 } } });
    const req = openStats(host);
    host.reply(req, { ok: true, stats: { total: 0, rows: [], overview: overview() } });
    host.clickText(/^听歌概览$/);
    host.expectText(/热力图/);
    host.expectText(/时段/);
    host.expectText(/Unique Recap Artist/);
    const draws = host.paint().filter(d => d.kind === 'text');
    assert.ok(draws.every(d => d.x >= 0 && d.x + d.w <= 480 + 2),
        'narrow overview text must remain within 480px viewport');
    assert.ok(!host.labels().some(t => /NaN|undefined/.test(t)));
});

test(1, 9, 'editing all seven fields with non-ASCII text sends canonical payload', () => {
    const host = active();
    openEditor(host);
    const values = ['夜曲 · 终章', '周杰伦', '十一月的萧邦', '杰威尔音乐', '流行', '2005', '01'];
    host.clickHit('HB_TRACK_INFO', /^field$/);
    for (let i = 0; i < values.length; ++i) {
        host.key(65, 17);
        host.chars(values[i]);
        if (i + 1 < values.length) host.key(9);
    }
    host.clickText(/^保存$/);
    const req = host.request('update_tags');
    assert.equal(req.track_id, host.track.id);
    assert.deepEqual(req.tags, {
        TITLE: '夜曲 · 终章',
        ARTIST: '周杰伦',
        ALBUM: '十一月的萧邦',
        'ALBUM ARTIST': '杰威尔音乐',
        GENRE: '流行',
        DATE: '2005',
        TRACKNUMBER: '01'
    });
});

test(2, 9, 'update_tags error reply retains edit mode and displays error message', () => {
    const host = active();
    openEditor(host);
    host.clickHit('HB_TRACK_INFO', /^field$/);
    host.key(65, 17);
    host.chars('Rejected Title');
    host.clickText(/^保存$/);
    const req = host.request('update_tags');
    host.reply(req, { ok: false, error: 'Fixture tag write denied' });
    host.expectText(/Fixture tag write denied/);
    host.expectText(/^保存$/);
    host.expectText(/^取消$/);
});

test(2, 9, 'update_cover cancellation clears busy state while error shows failure', () => {
    const host = active();
    host.openTrackInfo();
    const fromCancel = host.writes.length;
    host.clickText(/^更换封面/);
    const cancelReq = host.request('update_cover', fromCancel);
    host.reply(cancelReq, { ok: true, cancelled: true });
    assert.ok(!host.labels().some(t => /封面已更新|失败|更换中|正在更换/.test(t)),
        'cancelled update_cover must clear busy state without error or success');

    const fromErr = host.writes.length;
    host.clickText(/^更换封面/);
    const errReq = host.request('update_cover', fromErr);
    host.reply(errReq, { ok: false, error: 'Fixture unsupported cover' });
    host.expectText(/Fixture unsupported cover/);
});

test(1, 10, 'selecting EQ preset bass_boost sends dsp_update with equalizer preset', () => {
    const host = active();
    audioSettings(host, dspFixture());
    const from = host.writes.length;
    host.clickText(/^(?:低音增强|Bass\s*Boost)$/i);
    const update = host.request('dsp_update', from);
    assert.equal(update.equalizer.preset, 'bass_boost');
    assert.ok(!('enabled' in update.equalizer) || update.equalizer.enabled === true);
});

test(2, 10, 'dsp_update failure reply shows error without falsely applying state', () => {
    const host = active();
    const dsp = dspFixture();
    audioSettings(host, dsp);
    const before = selectionColors(host, jazzPreset);
    const from = host.writes.length;
    host.clickText(jazzPreset);
    const update = host.request('dsp_update', from);
    host.reply(update, { ok: false, error: 'Fixture DSP rejected' }, { dsp });
    host.expectText(/Fixture DSP rejected|失败/);
    assert.deepEqual(selectionColors(host, jazzPreset), before);
});

test(1, 11, 'overwrite restore mode sends mode overwrite and displays last_backup_at', () => {
    const host = active({ state: {
        backup: { last_backup_at: '2026-11-30T08:00:00Z', last_backup_path: 'P:\\Fixture\\prev.json' }
    } });
    settings(host, /^个人与统计$/);
    for (let page = 0; page < 5 && !host.labelBox(/从备份恢复/); ++page) host.scroll(-2);
    host.expectText(/2026[-/年]11[-/月]30|prev\.json/);
    host.clickText(/从备份恢复/);
    host.clickText(/覆盖恢复/);
    const restore = host.request('backup_import');
    assert.equal(restore.mode, 'overwrite');
    assert.equal(restore.browse, true);
});

test(2, 11, 'backup_export and backup_import error replies display failure without false success', () => {
    const host = active();
    settingsControl(host, /备份个人数据/);
    const expReq = host.request('backup_export');
    host.reply(expReq, { ok: false, error: 'Fixture backup write failed' });
    host.expectText(/Fixture backup write failed|失败/);
    assert.ok(!host.labels().some(t => /备份成功|已备份/.test(t)));

    const fromImp = host.writes.length;
    host.clickText(/从备份恢复/);
    host.clickText(/合并收藏与历史|合并恢复/);
    const impReq = host.request('backup_import', fromImp);
    host.reply(impReq, { ok: false, error: 'Fixture checksum mismatch' });
    host.expectText(/Fixture checksum mismatch|失败/);
    assert.ok(!host.labels().some(t => /恢复成功|已恢复/.test(t)));
});

test(4, [7, 8, 11], 'backup merge restore refreshes stats, merge_by_track overview, and duplicate scan', () => {
    const host = active({ height: 1400, state: { display: { work_width: 1920, work_height: 1440 } } });
    settingsControl(host, /从备份恢复/);
    host.clickText(/合并收藏与历史|合并恢复/);
    const restore = host.request('backup_import');
    assert.equal(restore.mode, 'merge');
    const restored_at = '2026-11-30T12:00:00Z';
    host.reply(restore, { ok: true, mode: 'merge', restored_at,
        backup_dir: 'P:\\Fixture\\backup', stats: { favorites: 4, later: 2, history: 9 } },
        { backup: { last_restore_at: restored_at } });
    host.expectText(/恢复成功|已恢复|上次恢复/);
    host.key(27);

    const fromStats = host.writes.length;
    host.clickText(/^聆听统计$/);
    const stats1 = host.request('listening_stats', fromStats);
    assert.equal(stats1.merge_by_track, false);
    host.reply(stats1, { ok: true, stats: {
        total: 2, rows: [
            { id: host.track.id, title: 'Echoes under glass', artist: 'Quartet North', plays: 3, switches: 0, samples: 3, score: 88, average: 180 },
            { id: 'file://P:\\Music\\dup.mp3|0', title: 'Echoes under glass', artist: 'Quartet North', plays: 2, switches: 0, samples: 2, score: 70, average: 180 }
        ], overview: overview(), recording: true
    } });

    const fromMerge = host.writes.length;
    host.clickText(/^合并同名曲目$/);
    host.advance(300);
    const stats2 = host.request('listening_stats', fromMerge);
    assert.equal(stats2.merge_by_track, true);
    host.reply(stats2, { ok: true, stats: {
        total: 1, rows: [
            { id: host.track.id, title: 'Echoes under glass', artist: 'Quartet North', plays: 5, switches: 0, samples: 5, score: 92, average: 180 }
        ], overview: overview(), recording: true
    } });
    host.clickText(/^听歌概览$/);
    host.expectText(/热力图/);
    host.expectText(/Unique Recap Artist/);

    const fromDup = host.writes.length;
    settingsControl(host, /重复文件体检/);
    const scan = host.request('library_duplicates', fromDup);
    host.reply(scan, { ok: true, groups: [{ key: 'echoes', title: 'Echoes under glass', artist: 'Quartet North',
        duration: 180, items: [
            { track_id: host.track.id, path: host.track.Path, format: 'FLAC', duration: 180, play_count: 3, shared_file: false },
            { track_id: 'file://P:\\Music\\dup.mp3|0', path: 'P:\\Music\\dup.mp3', format: 'MP3', duration: 181, play_count: 2, shared_file: false }
        ] }], total_groups: 1, total_duplicates: 1 });
    host.expectText(/Echoes under glass/);
    host.expectText(/dup\.mp3/);
});

test(4, [5, 7, 9], 'track info tag edit guards Ctrl+L while typing, then Ctrl+L favorites track before duplicate inspect', () => {
    const host = active();
    openEditor(host);
    host.clickHit('HB_TRACK_INFO', /^field$/);
    const whileEditing = host.writes.length;
    host.key(35);
    host.chars(' Remaster');
    host.key(76, 17);
    assert.equal(host.writes.slice(whileEditing).filter(w => w.op === 'personal_set').length, 0,
        'Ctrl+L must not fire while editing Track Info');
    host.clickText(/^保存$/);
    const edit = host.request('update_tags', whileEditing);
    assert.equal(edit.tags.TITLE, 'Echoes under glass Remaster');
    host.reply(edit, { ok: true, pending: true });
    host.track.tags['%title%'] = edit.tags.TITLE;
    host.track.title = edit.tags.TITLE;
    host.publish({ tag_edit: { id: edit.id, updated_track_id: edit.track_id, pending: false, ok: true, tags: edit.tags } });
    host.expectText(/标签已保存/);
    host.key(27);

    const afterModal = host.writes.length;
    host.key(76, 17);
    const fav = togglesFavorite(host, false, afterModal);
    host.reply(fav, { ok: true }, { personal: { enabled: true, now_favorite: true, revision: 2 } });
    host.expectText(/(?:已收藏|加入收藏|已添加到收藏)/);

    const fromDup = host.writes.length;
    settingsControl(host, /重复文件体检/);
    const scan = host.request('library_duplicates', fromDup);
    host.reply(scan, { ok: true, groups: [{ key: 'remaster', title: 'Echoes under glass Remaster',
        artist: 'Quartet North', duration: 180, items: [
            { track_id: host.track.id, path: host.track.Path, format: 'FLAC', duration: 180, play_count: 5, shared_file: false },
            { track_id: 'file://P:\\Music\\remaster.mp3|0', path: 'P:\\Music\\remaster.mp3', format: 'MP3', duration: 181, play_count: 1, shared_file: false }
        ] }], total_groups: 1, total_duplicates: 1 });
    host.expectText(/Echoes under glass Remaster/);
    host.expectText(/remaster\.mp3/);
});

async function run(tier) {
    assert.ok(['All', '1', '2', '3', '4'].includes(tier), 'expected tier 1, 2, 3, 4 or All');
    let failed = 0, passed = 0;
    for (const entry of cases) {
        if (tier !== 'All' && tier !== String(entry.tier)) continue;
        const features = [].concat(entry.feature).map(feature => 'F' + feature).join('+');
        const name = features + ' ' + entry.name;
        try {
            await entry.run();
            console.log('PASS ' + name);
            ++passed;
        } catch (error) {
            console.error('FAIL ' + name + ' | ' + error.message);
            ++failed;
        }
    }
    console.log('THEME SUMMARY ' + passed + ' passed, ' + failed + ' failed');
    process.exitCode = failed ? 1 : 0;
}

if (require.main === module) {
    run(process.argv[2] || 'All').catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
}

module.exports = { cases, togglesFavorite, applyFavorite, playbackRequest, expectNoPlayback, confirmRecycle,
    checkMergedRecap, overview, applyDspChoices, expectDspRetained };
