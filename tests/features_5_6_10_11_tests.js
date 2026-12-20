'use strict';
const assert = require('node:assert/strict');
const { createHost, fixtureTrack } = require('./e2e_features_5_11/theme_host');
const track = fixtureTrack();
function section(host, label) {
    host.clickHit('HB_TOP_ACTIONS', /^settings$/);
    host.clickText(label);
}
for (const appearance of ['light', 'dark']) {
    const host = createHost({ track, appearance, dpi: 144, state: {
        resume: { id: track.id, title: track.title, artist: track.artist, seconds: 10, duration: 180 },
        personal: { enabled: true, resume_favorite: true, resume_later: false }
    } });
    for (const modifiers of [[], [17, 16], [17, 18]]) host.key(76, ...modifiers);
    assert.ok(!host.writes.some(r => r.op === 'personal_set'));
    host.key(76, 17);
    const fav = host.request('personal_set');
    assert.deepEqual(fav.tracks, [track.id]);
    assert.equal(fav.value, false);
    host.rawState(JSON.stringify({ version: 2, request_id: fav.id, response: { ok: true } }));
    assert.ok(!host.labelBox(/^已取消收藏$/));
    host.rawState(JSON.stringify({ version: 1, request_id: 'stale', response: { ok: true } }));
    assert.ok(!host.labelBox(/^已取消收藏$/));
    host.reply(fav, { ok: true });
    host.expectText(/^已取消收藏$/);
    host.advance(2400);
    assert.ok(!host.labelBox(/^已取消收藏$/));
    host.clickHit('HB_TOP_ACTIONS', /^mini$/);
    const enter = host.request('mini_player');
    assert.equal(enter.enabled, true);
    host.reply(enter, { ok: true, mini_player: { enabled: true } });
    host.resize(410, 108);
    host.expectText(new RegExp(track.title));
    assert.ok(host.window.MinWidth < 920);
    const bounds = host.context.HB_MINI;
    assert.ok(bounds.some(b=>b.act==='volume'));
    assert.ok(bounds.some(b=>b.act==='seek'&&b.y1-b.y0>=16));
    host.clickHit('HB_MINI',/^volume$/);
    host.expectText(/音量/);
    host.clickHit('HB_MINI',/^volume$/);
    assert.ok(bounds.every(b => b.x0 >= 0 && b.y0 >= 0 && b.x1 <= 410 && b.y1 <= 108));
    host.clickHit('HB_MINI', /^play$/);
    host.reply(host.request('play_pause'));
    for (const pinned of [true, false]) {
        const from = host.writes.length;
        host.clickHit('HB_MINI', /^pin$/);
        const pin = host.request('mini_player', from);
        assert.equal(pin.always_on_top, pinned);
        host.reply(pin, { ok: true, mini_player: { enabled: true, always_on_top: pinned } });
    }
    host.clickHit('HB_MINI', /^restore$/);
    assert.equal(host.writes.at(-1).enabled, false);
}
{
    const host = createHost({ track, playing: true });
    section(host, /^快捷键$/);
    host.clickText(/打开快捷键设置/);
    host.reply(host.request('open_shortcuts'));
    host.publish({ mini_player: { enabled: true } });
    host.expectText(/^设置$/);
    assert.equal(host.context.ssMiniPlayerActive(), false);
    const settingsRestore = host.request('mini_player');
    assert.equal(settingsRestore.enabled, false);
    host.reply(settingsRestore, { ok: true }, { mini_player: { enabled: false } });
    host.key(27);
    host.clickHit('HB_CTRL', /^fullscreen$/);
    host.publish({ mini_player: { enabled: true } });
    assert.equal(host.context.ssMiniPlayerActive(), false);
    const fullscreenRestore = host.request('mini_player', host.writes.indexOf(settingsRestore) + 1);
    assert.equal(fullscreenRestore.enabled, false);
    host.reply(fullscreenRestore, { ok: true }, { mini_player: { enabled: false } });
    host.key(27);
    host.openTrackInfo();
    host.clickText(/^编辑信息$/);
    assert.equal(host.window.DlgCode, 4);
    const from = host.writes.length;
    host.key(76, 17);
    host.chars(' L');
    assert.equal(host.writes.length, from);
    host.key(83, 17);
    assert.ok(host.request('update_tags').tags.TITLE.includes(' L'));
}
{
    const host = createHost({ height: 1400 });
    section(host, /^播放与音频$/);
    const dsp = { crossfade: { available: true, enabled: false, duration_ms: 1000 },
        equalizer: { available: true, enabled: false, preset: 'flat' } };
    host.reply(host.request('dsp_state'), { ok: true, dsp });
    host.clickText(/^短$/);
    const cf = host.request('dsp_update');
    assert.deepEqual(cf.crossfade, { enabled: true, duration_ms: 1000 });
    dsp.crossfade = { ...dsp.crossfade, ...cf.crossfade };
    host.reply(cf, { ok: true, dsp });
    for (const [label, preset] of Object.entries({平坦:'flat',低音增强:'bass_boost',人声清晰:'vocal',流行:'pop','ACG 摇滚':'acg_rock',爵士:'jazz',古典:'classical'})) {
        const from = host.writes.length;
        host.clickText(label==='ACG 摇滚'?/^摇滚$/:new RegExp('^' + label + '$'));
        const eq = host.request('dsp_update', from);
        assert.deepEqual(eq.equalizer, { enabled: true, preset });
        dsp.equalizer = { ...dsp.equalizer, ...eq.equalizer };
        host.reply(eq, { ok: true, dsp });
    }
    host.publish({ shortcuts: [] });
    assert.equal(host.context.ssState.dsp.equalizer.preset, 'classical');
    host.publish({ dsp: { equalizer: { available: false, reason: 'EQ unavailable' } } });
    host.expectText(/EQ unavailable/);
    assert.ok(!host.labelBox(/^爵士$/));
}
{
    const host = createHost();
    section(host, /^个人与统计$/);
    host.clickText(/备份个人数据/);
    const first = host.request('backup_export');
    assert.equal(first.browse, true);
    host.reply(first, { ok: true, created_at: '2026-11-18T05:00:00Z', path: 'P:/Music.ssbak', file_count: 4 });
    host.expectText(/备份成功/);
    host.expectLine(/2026-11-18 05:00:00 UTC/);
    host.expectText(/Music\.ssbak/);
    const fromExport = host.writes.length;
    host.clickText(/备份个人数据/);
    host.reply(host.request('backup_export', fromExport), { ok: true, cancelled: true });
    assert.ok(!host.labelBox(/备份成功/));
    for (const [label, mode] of [['覆盖恢复','overwrite'], ['合并收藏与历史','merge']]) {
        host.clickText(/从备份恢复/);
        const from = host.writes.length;
        host.clickText(new RegExp(label));
        const req = host.request('backup_import', from);
        assert.equal(req.mode, mode);
        assert.equal(req.browse, true);
        host.reply(req, { ok: true, restored_at: '2026-11-19T12:15:00Z', stats: {favorites:2, history:4} });
        host.expectLine(/2026-11-19/);
    }
}
{
    const host = createHost({ track, playing: true });
    host.clickText(/^搜索$/);
    host.chars('needle');
    const from = host.writes.length;
    host.key(76, 17);
    assert.ok(!host.writes.slice(from).some(r => r.op === 'personal_set'));
    host.clickText(/^首页$/);
    host.key(76, 17);
    const fav = host.request('personal_set', from);
    host.reply(fav, { ok: false, error: 'Membership denied' });
    host.expectText(/Membership denied/);
    assert.ok(!host.labelBox(/^已收藏$/));
}
{
    const host = createHost();
    host.key(76, 17);
    assert.ok(!host.writes.some(r => r.op === 'personal_set'));
    host.clickHit('HB_TOP_ACTIONS', /^mini$/);
    const mini = host.request('mini_player');
    // Windows reads the panel minimum before it publishes the compact acknowledgement.
    assert.equal(host.window.MinWidth, 260);
    host.reply(mini, { ok: true, mini_player: { enabled: true } });
    host.resize(260, 72);
    host.clickHit('HB_MINI', /^play$/);
    assert.ok(!host.writes.some(r => r.op === 'play_pause'));
    host.key(9);
    assert.equal(host.context.ssKeyboardFocus, 'mini:prev');
}
const test = require('node:test');

for (const effect of ['crossfade', 'equalizer']) {
    test('disable ' + effect + ' with the native off patch', () => {
        const host = createHost({ height: 1400 });
        section(host, /^播放与音频$/);
        const dsp = {
            crossfade: { available: true, enabled: true, duration_ms: 3000 },
            equalizer: { available: true, enabled: true, preset: 'jazz' }
        };
        host.reply(host.request('dsp_state'), { ok: true, dsp });
        if (effect === 'crossfade') host.clickText(/^关闭$/);
        else host.clickHit('HB_SETTINGS', /^toggle-eq$/);
        const patch = host.request('dsp_update');
        assert.deepEqual(patch[effect], { enabled: false });
        assert.equal(patch[effect === 'crossfade' ? 'equalizer' : 'crossfade'], undefined);
        dsp[effect].enabled = false;
        host.reply(patch, { ok: true, dsp });
        assert.equal(effect === 'crossfade' ? host.context.ssSettingsLiveSegVal('seg-crossfade') :
            host.context.ssSettingsLiveToggleVal('sw-eq'), effect === 'crossfade' ? 0 : false);
    });
}

for (const mode of ['export', 'overwrite', 'merge']) {
    test('cancel ' + mode + ' after a long file picker wait', () => {
        const host = createHost();
        section(host, /^个人与统计$/);
        if (mode === 'export') host.clickText(/备份个人数据/);
        else {
            host.clickText(/从备份恢复/);
            host.clickText(mode === 'merge' ? /合并收藏与历史/ : /覆盖恢复/);
        }
        const req = host.request(mode === 'export' ? 'backup_export' : 'backup_import');
        host.advance(6200);
        assert.ok(!host.labelBox(/组件尚未回应/));
        host.reply(req, { ok: true, cancelled: true });
        assert.ok(!host.labelBox(/组件尚未回应|备份成功|恢复成功/));
        assert.equal(host.writes.filter(item => item.op.startsWith('backup_')).length, 1);
    });
}

test('cover chooser can remain open until cancellation without a timeout warning', () => {
    const host = createHost();
    let cancelled = false;
    host.context.ssSend('update_cover', {track_id: track.id, browse: true}, reply => { cancelled = reply.cancelled; });
    const request = host.request('update_cover');
    host.advance(6200);
    assert.ok(!host.labelBox(/组件尚未回应/));
    host.reply(request, {ok: true, cancelled: true});
    assert.equal(cancelled, true);
});

test('cold mini seek follows the displayed subsong after playlist replacement', () => {
    const saved = fixtureTrack({ subsong: 1, title: 'Saved subsong' });
    const host = createHost({ track, state: {
        resume: { id: saved.id, title: saved.title, duration: 180, seconds: 20, playlist: 'p', item: 0 },
        playlists: [{ guid: 'p', name: 'Fixture List', index: 0 }],
        mini_player: { enabled: true }
    } });
    host.resize(380, 104);
    host.expectText(/^Saved subsong$/);
    assert.equal(host.context.plman.GetPlaylistItems(0)[0].id, track.id);
    host.clickHit('HB_MINI', /^seek$/);
    const seek = host.request('play_match');
    assert.equal(seek.track_id, saved.id);
    assert.deepEqual(seek.tracks, [saved.id]);
    assert.equal(seek.seconds, 90);
    assert.ok(!host.writes.some(req => req.op === 'play'));
});

for (const surface of ['settings', 'fullscreen', 'modal']) {
    test(surface + ' owns the window when mini resize precedes entry acknowledgement', () => {
        const host = createHost({ track, playing: true });
        host.clickHit('HB_TOP_ACTIONS', /^mini$/);
        const enter = host.request('mini_player');
        if (surface === 'settings') host.clickHit('HB_TOP_ACTIONS', /^settings$/);
        else if (surface === 'fullscreen') host.clickHit('HB_CTRL', /^fullscreen$/);
        else host.publish({ ui_open: 1 });
        host.calls.length = 0;
        host.resize(380, 104);
        host.advance(25);
        host.reply(enter, { ok: true, mini_player: { enabled: true, always_on_top: true } });
        const restore = host.request('mini_player', host.writes.indexOf(enter) + 1);
        assert.equal(restore.enabled, false);
        assert.ok(!host.calls.some(call => call[0] === 'set-size'), 'native restore owns placement');
        assert.equal(host.context.W, 380);
        assert.equal(host.context.H, 104);
        if (surface === 'settings') host.expectText(/^设置$/);
        assert.equal(host.context.HB_MINI.length, 0);
        host.resize(1360, 880);
        host.reply(restore, { ok: true, mini_player: { enabled: false, always_on_top: false } });
        if (surface === 'settings') host.expectText(/^设置$/);
        if (surface === 'modal') host.expectText(/^随机偏好$/);
        if (surface === 'fullscreen') {
            host.paint();
            const exit = host.context.HB_CTRL.find(b => b.act === 'fullscreen');
            assert.ok(exit && exit.x0 >= 0 && exit.y0 >= 0 && exit.x1 < 1360 / 2 && exit.y1 < 880 / 2);
            host.move((exit.x0 + exit.x1) / 2, (exit.y0 + exit.y1) / 2);
            host.expectText(/^返回$/);
        }
        host.key(27);
        host.expectText(/^首页$/);
        assert.equal(host.context.ssMiniPlayerActive(), false);
        assert.equal(host.context.ssState.mini_player.always_on_top, false);
        assert.equal(host.writes.filter(r => r.op === 'mini_player').length, 2);
    });
}

test('fullscreen exit, idle wake and view controls survive both appearance modes', () => {
    for (const appearance of ['dark', 'light']) {
        const host = createHost({ track, playing: true });
        const c = host.context;
        c.SS_APPEARANCE = appearance;
        c.COL = c.ssPalette(appearance);
        host.clickHit('HB_CTRL', /^fullscreen$/);
        host.clickHit('HB_FS', /^fs-default$/);
        assert.equal(c.fsView, 'default');
        host.clickHit('HB_FS', /^fs-lyrics$/);
        assert.equal(c.fsView, 'lyrics');
        host.advance(3400);
        host.paint();
        assert.equal(c.HB_CTRL.length, 0);
        host.move(42, 30);
        host.expectText(/^返回$/);
        host.expectText(/^频谱$/);
        host.expectText(/^歌词$/);
        host.clickHit('HB_CTRL', /^fullscreen$/);
        assert.equal(c.fsMode, false);
    }
});

test('native preference opening restores a pinned mini at 200% DPI', () => {
    const host = createHost({ dpi: 192, width: 1900, height: 1080, state: {
        mini_player: { enabled: true, always_on_top: true }
    } });
    host.resize(760, 208);
    host.calls.length = 0;
    host.publish({ ui_open: 1 });
    const restore = host.request('mini_player');
    assert.equal(restore.enabled, false);
    host.resize(1900, 1080);
    host.reply(restore, { ok: true, mini_player: { enabled: false, always_on_top: false } });
    host.expectText(/^随机偏好$/);
    host.key(27);
    host.expectText(/^首页$/);
    assert.equal(host.context.W, 1900);
    assert.equal(host.context.H, 1080);
    assert.equal(host.context.ssState.mini_player.always_on_top, false);
    assert.ok(!host.calls.some(call => call[0] === 'set-size'), 'keep the restored native placement');
});

for (const action of ['footer seek', 'mini seek', 'mini previous']) {
    for (const location of ['original', 'reordered', 'removed']) {
        test(action + ' sends the saved source and exact subsong when ' + location, () => {
            const saved = fixtureTrack({ subsong: 1 });
            const playlist = location === 'original' ? [saved, track] :
                location === 'reordered' ? [track, saved] : [track];
            const host = createHost({ track, playlist, state: {
                resume: { id: saved.id, duration: 180, seconds: 40, playlist: 'p', item: 0 },
                playlists: [{ guid: 'p', index: 0, name: 'Fixture List' }],
                mini_player: { enabled: action.startsWith('mini') }
            } });
            if (action === 'footer seek') {
                host.paint();
                const b = host.context.HB_SEEK;
                host.click(b.x + b.w / 2, (b.y0 + b.y1) / 2);
            } else {
                host.resize(380, 104);
                host.clickHit('HB_MINI', action === 'mini seek' ? /^seek$/ : /^prev$/);
            }
            const seek = host.request('play_match');
            assert.equal(seek.track_id, saved.id);
            assert.deepEqual(seek.tracks, [saved.id]);
            assert.equal(seek.seconds, action === 'mini previous' ? 0 : 90);
            assert.equal(seek.source_guid, 'p');
            assert.equal(seek.source_item, 0);
        });
    }
}

test('the details editor owns a double-click over a playable row until it closes', () => {
    const playlist = Array.from({ length: 25 }, (_, i) => fixtureTrack({ file: 'P:/Music/row' + i + '.flac' }));
    const host = createHost({ playlist });
    const c = host.context;
    host.clickText(/Fixture List/);
    host.paint();
    host.advance(750);
    c.repaintAll();
    host.paint();
    host.openTrackInfo();
    host.clickText(/^编辑信息$/);
    host.paint();
    const field = c.HB_TRACK_INFO.find(b => b.act === 'field' &&
        c.hit(c.HB_TR, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2));
    assert.ok(field, 'a visible editor field overlaps the list below the responsive cover');
    const x = (field.x0 + field.x1) / 2, y = (field.y0 + field.y1) / 2;
    const row = c.hit(c.HB_TR, x, y);
    assert.ok(row, 'editor must cover a live playlist row');
    host.reply(host.request('personal_flags'), { ok: true, flags: {} });
    const writes = host.writes.length, calls = host.calls.length;
    host.click(x, y);
    c.on_mouse_lbtn_dblclk(x, y);
    assert.equal(c.ssTrackInfoEditing(), true);
    assert.deepEqual(host.writes.slice(writes), []);
    assert.deepEqual(host.calls.slice(calls), []);
    host.key(27);
    c.on_mouse_lbtn_dblclk(x, y);
    assert.deepEqual(host.writes.slice(writes), []);
    host.key(27);
    host.paint();
    c.on_mouse_lbtn_dblclk(x, y);
    const play = host.request('queue_add', writes);
    assert.equal(play.play, true);
    assert.deepEqual(play.tracks, [playlist[row.item].id]);
});

test('compact transition denies a drop onto stale playlist geometry until restore', () => {
    const host = createHost();
    const c = host.context;
    host.clickText(/Fixture List/);
    host.paint();
    const x = c.R.main.x + 1, y = c.R.main.y + 1;
    host.clickHit('HB_TOP_ACTIONS', /^mini$/);
    const enter = host.request('mini_player');
    host.resize(380, 104);
    assert.equal(c.ssMiniWaiting, true);
    function dropDenied() {
        for (const callback of [c.on_drag_enter, c.on_drag_over, c.on_drag_drop]) {
            const action = { Effect: 1, IsInternal: false };
            callback(action, x, y, 0);
            assert.equal(action.Effect, 0);
            assert.equal(action.Playlist, undefined);
        }
        assert.ok(!host.calls.some(call => call[0] === 'undo-backup'));
    }
    dropDenied();
    host.reply(enter, { ok: true, mini_player: { enabled: true } });
    dropDenied();
    host.clickHit('HB_MINI', /^restore$/);
    const restore = host.request('mini_player', host.writes.indexOf(enter) + 1);
    host.resize(1360, 880);
    host.reply(restore, { ok: true, mini_player: { enabled: false } });
    for (const callback of [c.on_drag_enter, c.on_drag_over, c.on_drag_drop]) {
        const action = { Effect: 1, IsInternal: false };
        callback(action, x, y, 0);
        assert.equal(action.Effect, 1);
        if (callback === c.on_drag_drop)
            assert.deepEqual([action.Playlist, action.Base, action.ToSelect], [0, 1, true]);
    }
    assert.deepEqual(host.calls.filter(call => call[0] === 'undo-backup'), [['undo-backup', 0]]);
});

for (const [local, global] of [['Alt+F', ''], ['', 'Ctrl+Alt+G'], ['Alt+F', 'Ctrl+Alt+G'], ['', '']]) {
    test('shortcut scopes: local=' + local + ', global=' + global, () => {
        const host = createHost({ state: { shortcuts: [{ id: 12, label: 'Test command',
            local_key: local, global_key: global, key: global || local }] } });
        section(host, /^快捷键$/);
        host.expectText(/^Test command$/);
        // Find both scope labels next to the first command, excluding the other unbound rows.
        const command = host.labelBox(/^Test command$/);
        const fields = host.paint().filter(d => d.kind === 'text' &&
            d.y + d.h / 2 > command.y && d.y + d.h / 2 < command.y + command.h && d.x > command.x);
        const lines = new Map();
        for (const d of fields) lines.set(d.y, (lines.get(d.y) || '') + d.text.trim());
        const values = [...lines.values()].map(value => value.replace(/\s/g, ''));
        assert.ok(values.includes('应用内' + (local || '未绑定')), values.join(' / '));
        assert.ok(values.includes('全局' + (global || '未绑定')), values.join(' / '));
    });
}

test('legacy snapshot shows an unqualified shortcut with unknown scope', () => {
    const host = createHost({ state: { shortcuts: [{ id: 12, label: 'Test command', key: 'Alt+F' }] } });
    section(host, /^快捷键$/);
    host.expectLine(/范围未知\s*Alt\+F/);
});

test('dark mode primary/danger fills and tinted badges maintain WCAG AA contrast', () => {
    const host = createHost({ appearance: 'dark' });
    const col = host.context.COL;
    const lum = c => [0.2126, 0.7152, 0.0722].reduce((sum, w, i) => {
        const ch = ((c >> ((2 - i) * 8)) & 255) / 255;
        return sum + w * (ch <= 0.04045 ? ch / 12.92 : ((ch + 0.055) / 1.055) ** 2.4);
    }, 0);
    const cr = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    assert.equal(col.onAccentFill & 0xffffff, 0xffffff);
    assert.equal(col.onDanger & 0xffffff, 0xffffff);
    assert.ok(cr(col.onAccentFill, col.accentFill) >= 4.5, 'white on dark accentFill >= 4.5');
    assert.ok(cr(col.onAccentFill, col.accentFillHover) >= 4.5, 'white on dark accentFillHover >= 4.5');
    assert.ok(cr(col.onDanger, col.danger) >= 4.5, 'white on dark danger >= 4.5');
    assert.ok(cr(col.onDanger, col.dangerHover) >= 4.5, 'white on dark dangerHover >= 4.5');
    assert.ok(cr(col.accentText, col.elev) >= 7.0, 'accentText readable on dark elev');
    assert.ok(cr(col.accentText, col.accentMuted) >= 6.0, 'accentText readable on dark accentMuted');
    assert.ok(cr(col.textSecondary, col.elev) >= 7.0, 'textSecondary crisp on dark elev');
    assert.ok(cr(col.textMuted, col.elev) >= 5.0, 'textMuted readable on dark elev');
});

test('bottom playback bar exposes non-overlapping mini_player entry and cold seek tags resume', () => {
    const saved = fixtureTrack({ subsong: 1 });
    const host = createHost({ track: saved, state: {
        resume: { id: saved.id, duration: 180, seconds: 30, playlist: 'p', item: 0 },
        personal: { enabled: true, resume_favorite: false, resume_later: false },
        playlists: [{ guid: 'p', index: 0, name: 'Fixture List' }]
    } });
    host.paint();
    const miniBtn = host.context.HB_CTRL.find(b => b.act === 'mini_player');
    const queueBtn = host.context.HB_CTRL.find(b => b.act === 'queue');
    const fsBtn = host.context.HB_CTRL.find(b => b.act === 'fullscreen');
    assert.ok(miniBtn && queueBtn && fsBtn, 'bottom bar exposes queue, mini_player, and fullscreen buttons');
    assert.ok(queueBtn.x1 <= miniBtn.x0 && miniBtn.x1 <= fsBtn.x0, 'mini_player sits cleanly between queue and fullscreen without overlap');

    const b = host.context.HB_SEEK;
    host.click(b.x + b.w / 2, (b.y0 + b.y1) / 2);
    const seek = host.request('play_match');
    assert.equal(seek.resume, true, 'cold-start seek marks resume: true');
    host.reply(seek);
    if (host.context.ssFlight) host.reply(host.context.ssFlight);

    const from = host.writes.length;
    host.clickHit('HB_CTRL', /^mini_player$/);
    const enter = host.request('mini_player', from);
    assert.equal(enter.enabled, true, 'clicking bottom-bar mini_player emits mini_player enabled');
});

test('crossfade and 7 EQ presets animate optimistically on click with multi-widget dirty damage and overlap hint', () => {
    const host = createHost({ height: 1400 });
    section(host, /^播放与音频$/);
    const dsp = {
        crossfade: { available: true, enabled: false, duration_ms: 0 },
        equalizer: { available: true, enabled: true, preset: 'flat' }
    };
    host.reply(host.request('dsp_state'), { ok: true, dsp });
    host.expectText(/末尾提前叠合下首片头/);

    const c = host.context;
    host.paint();
    c.dirtyAll = false;
    const cfHit = c.HB_SETTINGS.find(b => b.act === 'crossfade' && b.val === 3000);
    assert.ok(cfHit, '3s crossfade segment exists');
    host.click((cfHit.x0 + cfHit.x1) / 2, (cfHit.y0 + cfHit.y1) / 2);
    assert.equal(c.ssSettingsLiveSegVal('seg-crossfade'), 3000, 'crossfade updates optimistically before ack');
    assert.ok(c.ssSettingsAnim['seg-crossfade'], 'crossfade starts glide animation immediately on click');
    const cfReq = host.request('dsp_update');
    dsp.crossfade = { available: true, enabled: true, duration_ms: 3000 };
    host.reply(cfReq, { ok: true, dsp });

    const eqFrom = host.writes.length;
    const popHit = c.HB_SETTINGS.find(b => b.act === 'eq-pop');
    assert.ok(popHit, 'pop EQ preset button exists');
    host.click((popHit.x0 + popHit.x1) / 2, (popHit.y0 + popHit.y1) / 2);
    assert.equal(c.ssSettingsLiveEqPreset(), 'pop', 'EQ preset updates optimistically before ack');
    assert.equal(c.ssSettingsLiveBtnPrimary('eq-pop', false), true, 'new EQ preset reports live primary state immediately');
    assert.equal(c.ssSettingsLiveBtnPrimary('eq-flat', true), false, 'previous EQ preset clears live primary state immediately');
    assert.ok(c.ssSettingsAnim['a-eq-flat'] && c.ssSettingsAnim['a-eq-pop'], 'switching EQ presets cross-fades both old and new preset buttons');
    const eqReq = host.request('dsp_update', eqFrom);
    dsp.equalizer = { available: true, enabled: true, preset: 'pop' };
    host.reply(eqReq, { ok: true, dsp });
});

test('mini-player seek progress repaint covers full rail and hover knob at 100%-200% DPI without front-edge clipping', () => {
    for (const [dpi, w, h] of [[96, 380, 104], [144, 570, 156], [192, 760, 208]]) {
        const host = createHost({
            dpi, track, playing: true,
            state: { mini_player: { enabled: true, always_on_top: false }, now_id: track.id }
        });
        const c = host.context;
        host.resize(w, h);
        c.fb.PlaybackLength = 180;
        c.fb.PlaybackTime = 45;
        const draws = host.paint();
        const rects = draws.filter(d => d.kind === 'rect' && d.h > 0 && d.h <= 16 && d.y > h / 2);
        assert.ok(rects.length >= 2, `mini seek draws track and fill at ${dpi} DPI`);
        const railTop = Math.min(...rects.map(r => r.y));
        const railBot = Math.max(...rects.map(r => r.y + r.h));

        const damageRects = [];
        const origRepaintRect = c.window.RepaintRect;
        c.window.RepaintRect = (rx, ry, rw, rh, force) => {
            damageRects.push({ x: rx, y: ry, w: rw, h: rh });
            return origRepaintRect(rx, ry, rw, rh, force);
        };
        c.fb.PlaybackTime = 90;
        c.on_playback_time(90);
        assert.ok(damageRects.length >= 1, `on_playback_time requests RepaintRect at ${dpi} DPI`);
        const dmg = damageRects.at(-1);
        assert.ok(dmg.y <= railTop, `playback tick repaint y=${dmg.y} must cover rail top ${railTop} at ${dpi} DPI`);
        assert.ok(dmg.y + dmg.h >= railBot, `playback tick repaint bottom must cover rail bottom ${railBot} at ${dpi} DPI`);

        // Hover over seek bar: repaint must also cover expanded rail and knob without clipping
        const seekBox = c.HB_MINI.find(b => b.act === 'seek');
        assert.ok(seekBox && seekBox.y0 <= railTop, `seek hitbox y0=${seekBox && seekBox.y0} must cover rail top ${railTop} at ${dpi} DPI`);
        damageRects.length = 0;
        c.ssMiniMove(Math.round(w / 2), Math.round((seekBox.y0 + seekBox.y1) / 2));
        const hoverDraws = host.paint();
        const hoverRails = hoverDraws.filter(d => d.kind === 'rect' && d.h > 0 && d.h <= 18 && d.y > h / 2);
        const hotTop = Math.min(...hoverRails.map(r => r.y));
        assert.ok(damageRects.some(r => r.y <= hotTop && r.y + r.h >= h),
            `hover repaint must cover expanded seek rail top ${hotTop} at ${dpi} DPI`);
    }
});

test('global hotkeys settings UI supports toggle, rebinding to Ctrl+L, clearing, conflict display, and hotkey_notice toast', () => {
    const initialHotkeys = {
        enabled: true,
        bindings: {
            favorite: 'Ctrl+Alt+L',
            later: '',
            play_pause: '',
            next: '',
            previous: '',
            shuffle_strategy: ''
        },
        actions: [
            { id: 'favorite', label: '收藏或取消收藏当前曲', key: 'Ctrl+Alt+L', registered: true, error: '' },
            { id: 'later', label: '加入或移出稍后听', key: '', registered: false, error: '' },
            { id: 'play_pause', label: '播放 / 暂停', key: '', registered: false, error: '' },
            { id: 'next', label: '下一首', key: '', registered: false, error: '' },
            { id: 'previous', label: '上一首', key: '', registered: false, error: '' },
            { id: 'shuffle_strategy', label: '切换整轮 / 自由偏好', key: '', registered: false, error: '' }
        ]
    };
    const host = createHost({
        height: 1500, track, playing: true,
        state: { global_hotkeys: initialHotkeys }
    });
    const c = host.context;
    section(host, /^快捷键$/);
    host.expectText(/^后台全局快捷键$/);
    host.expectText(/^Ctrl\+Alt\+L$/);

    // Click key pill for favorite -> enters capture mode with DLGC_WANTALLKEYS
    const pill = c.HB_SETTINGS.find(b => b.act === 'capture-hotkey:favorite');
    assert.ok(pill, 'favorite global hotkey pill hitbox exists');
    host.click((pill.x0 + pill.x1) / 2, (pill.y0 + pill.y1) / 2);
    assert.equal(c.ssShortcutCapture, 'favorite', 'capture mode targets favorite');
    assert.equal(host.window.DlgCode, 4, 'capture mode requests DLGC_WANTALLKEYS');
    host.expectText(/请按下快捷键/);

    // Press Ctrl+L while capturing -> sends global_hotkeys (NOT foreground personal_set)
    const fromCapture = host.writes.length;
    host.key(76, 17);
    assert.ok(!host.writes.slice(fromCapture).some(r => r.op === 'personal_set'), 'capture intercepts Ctrl+L before foreground favorite');
    const rebind = host.request('global_hotkeys', fromCapture);
    assert.equal(rebind.action, 'favorite');
    assert.equal(rebind.key, 'Ctrl+L');
    assert.equal(c.ssShortcutCapture, '', 'capture mode exits after combo is recorded');

    const conflictHotkeys = JSON.parse(JSON.stringify(initialHotkeys));
    conflictHotkeys.bindings.favorite = 'Ctrl+L';
    conflictHotkeys.actions[0] = { id: 'favorite', label: '收藏或取消收藏当前曲', key: 'Ctrl+L', registered: false, error: '快捷键已被其他程序占用' };
    host.reply(rebind, { ok: true, global_hotkeys: conflictHotkeys });
    host.expectText(/^Ctrl\+L$/);
    host.expectText(/快捷键已被其他程序占用/);

    // Enter capture and press Esc -> cancels capture without leaving settings view
    const pill2 = c.HB_SETTINGS.find(b => b.act === 'capture-hotkey:later');
    assert.ok(pill2, 'later global hotkey pill hitbox exists');
    host.click((pill2.x0 + pill2.x1) / 2, (pill2.y0 + pill2.y1) / 2);
    assert.equal(c.ssShortcutCapture, 'later');
    host.key(27);
    assert.equal(c.ssShortcutCapture, '');
    assert.equal(c.view, 'settings', 'Esc cancels hotkey capture without exiting settings');

    // Clear binding button sends key: ''
    const clearBtn = c.HB_SETTINGS.find(b => b.act === 'clear-hotkey:favorite');
    assert.ok(clearBtn, 'clear hotkey button exists for bound action');
    const fromClear = host.writes.length;
    host.click((clearBtn.x0 + clearBtn.x1) / 2, (clearBtn.y0 + clearBtn.y1) / 2);
    const clearReq = host.request('global_hotkeys', fromClear);
    assert.equal(clearReq.action, 'favorite');
    assert.equal(clearReq.key, '');
    host.reply(clearReq, { ok: true, global_hotkeys: initialHotkeys });

    // Master switch toggles global hotkeys off
    const toggleHit = c.HB_SETTINGS.find(b => b.act === 'toggle-global-hotkeys');
    assert.ok(toggleHit, 'global hotkeys master switch hitbox exists');
    const fromToggle = host.writes.length;
    host.click((toggleHit.x0 + toggleHit.x1) / 2, (toggleHit.y0 + toggleHit.y1) / 2);
    const toggleReq = host.request('global_hotkeys', fromToggle);
    assert.equal(toggleReq.enabled, false);
    host.reply(toggleReq, { ok: true, global_hotkeys: { ...initialHotkeys, enabled: false } });

    // Receiving hotkey_notice triggers a toast once per seq
    host.publish({ hotkey_notice: { seq: 1, action: 'favorite', message: '已收藏', level: 'info' } });
    host.expectText(/^已收藏$/);
    host.advance(2400);
    assert.ok(!host.labelBox(/^已收藏$/));
    // Re-publishing same seq must not re-show the toast
    host.publish({ hotkey_notice: { seq: 1, action: 'favorite', message: '已收藏', level: 'info' } });
    assert.ok(!host.labelBox(/^已收藏$/));
});

test('new playlist and folder actions default to smart folder autoplaylist with long-dialog guard and context conversion', () => {
    const host = createHost({
        track,
        state: {
            playlists: [
                { index: 0, guid: '{AVE-GUID}', name: 'Ave Mujica', writable: true, reorderable: true, autoplaylist: false }
            ]
        }
    });
    const c = host.context;
    host.paint();
    assert.ok(c.HB_ADDPL, 'sidebar new playlist button exists');

    // Clicking 新建歌单 defaults to creating a folder autoplaylist via bridge
    const fromNew = host.writes.length;
    host.click((c.HB_ADDPL.x0 + c.HB_ADDPL.x1) / 2, (c.HB_ADDPL.y0 + c.HB_ADDPL.y1) / 2);
    const req = host.request('autoplaylist_folder', fromNew);
    assert.equal(req.browse, true);
    assert.equal(req.playlist_guid, undefined);

    // Folder picker open for 8s must not trigger bridge timeout error
    host.advance(8000);
    assert.equal(c.ssError, '', 'folder picker dialog must not trigger 6s bridge timeout');

    // Reply switches to playlist view and shows toast
    host.reply(req, { ok: true, playlist: 0, guid: '{AVE-GUID}', name: 'Ave Mujica', count: 8, in_library: true, warning: '' });
    assert.equal(c.view, 'playlist');
    host.expectLine(/已创建智能列表「Ave Mujica」/);

    // Right-click static playlist menu exposes 转为文件夹智能列表…
    const shownMenus = [];
    const origShowPopup = c.ssShowPopup;
    c.ssShowPopup = (items, ...rest) => { shownMenus.push(items); return origShowPopup(items, ...rest); };
    c.openPlaylistMenu(0, 100, 100);
    const convertItem = shownMenus.at(-1).find(it => it && /转为文件夹智能列表/.test(it.label));
    assert.ok(convertItem, 'static playlist context menu includes 转为文件夹智能列表…');

    const fromConvert = host.writes.length;
    convertItem.run();
    const convReq = host.request('autoplaylist_folder', fromConvert);
    assert.equal(convReq.browse, true);
    assert.equal(convReq.playlist_guid, '{AVE-GUID}');
    host.reply(convReq, { ok: true, playlist: 0, guid: '{AVE-GUID}', name: 'Ave Mujica', count: 8, in_library: true, warning: '' });
    host.expectLine(/已设为智能列表「Ave Mujica」/);
});

const lyricsDefaults = {
    enabled: false, locked: false, mode: 'bilingual', karaoke_fill: true,
    font_size: 28, color_preset: 'apple_blue', offset_ms: 0
};
const lyricsColors = [
    ['apple_blue', /清透蓝/], ['apple_white', /简约白/], ['cover', /跟随封面/], ['gold', /金/], ['mint', /绿/], ['netease_red', /红/]
];
const lyricsModes = [['bilingual', /双语/], ['double', /双行/], ['single', /单行/]];

function lyricsHost(overrides = {}, dimensions = {}) {
    return createHost({ height: 1500, ...dimensions, state: {
        pid: 31, desktop_lyrics: { ...lyricsDefaults, ...overrides }
    } });
}
function lyricsPatch(host, action, expected) {
    const from = host.writes.length;
    action();
    const { version, id, op, ...patch } = host.request('desktop_lyrics', from);
    assert.deepEqual(patch, expected);
    const config = { ...host.context.ssState.desktop_lyrics, ...patch };
    delete config.reset_position;
    host.reply({ op, id }, { ok: true, desktop_lyrics: config }, { desktop_lyrics: config });
}

test('desktop lyrics can save the ESLyric search preference while the desktop window is disabled', () => {
    const host = lyricsHost(); // Legacy v1 snapshot omits auto_search_eslyric.
    const c = host.context;
    section(host, /^桌面歌词$/);
    host.expectLine(/用 ESLyric 自动补词/);
    assert.equal(c.ssSettingsLiveToggleVal('sw-dly-auto-search'), false);
    const target = c.ssKeyboardTargets().find(item => item.id === 'settings:toggle-dly-auto-search');
    assert.ok(target, 'the switch is available with desktop lyrics disabled');
    c.ssKeyboardFocus = target.id;
    lyricsPatch(host, () => host.key(13), { auto_search_eslyric: true });
    assert.equal(c.ssSettingsLiveToggleVal('sw-dly-auto-search'), true);
    lyricsPatch(host, () => host.clickHit('HB_SETTINGS', /^toggle-dly-auto-search$/), { auto_search_eslyric: false });
    assert.equal(c.ssSettingsLiveToggleVal('sw-dly-auto-search'), false);
    assert.equal(c.ssState.desktop_lyrics.enabled, false);
    host.resize(920, 580);
    host.scroll(-20);
    host.advance(650);
    lyricsPatch(host, () => host.clickHit('HB_SETTINGS', /^dly-reset-position$/), { reset_position: true });
});

test('desktop lyrics settings apply the switches, all modes and colors, bounded steps and position reset', () => {
    const host = lyricsHost();
    const c = host.context;
    section(host, /^桌面歌词$/);
    const click = (act, patch) => lyricsPatch(host,
        () => host.clickHit('HB_SETTINGS', new RegExp('^' + act + '$')), patch);
    for (const [key, field] of [['enabled', 'enabled'], ['locked', 'locked'], ['karaoke', 'karaoke_fill']]) {
        for (const value of [!lyricsDefaults[field], lyricsDefaults[field]]) {
            click('toggle-dly-' + key, { [field]: value });
            assert.equal(c.ssSettingsLiveToggleVal('sw-dly-' + key), value);
        }
    }
    for (const [mode] of [...lyricsModes.slice(1), lyricsModes[0]]) {
        click('dly-mode:' + mode, { mode });
        assert.equal(c.ssSettingsLiveSegVal('seg-dly-mode'), mode);
    }
    for (const [color] of [...lyricsColors.slice(1), lyricsColors[0]])
        click('dly-color-' + color, { color_preset: color });
    for (const [field, stem, step, max, min] of [
        ['font_size', 'font', 2, 56, 18], ['offset_ms', 'offset', 100, 10000, -10000]
    ]) {
        for (const [initial, direction, result] of [
            [lyricsDefaults[field], 'up', lyricsDefaults[field] + step],
            [lyricsDefaults[field], 'down', lyricsDefaults[field] - step],
            [max - 1, 'up', max], [min + 1, 'down', min]
        ]) {
            host.publish({ desktop_lyrics: { ...lyricsDefaults, [field]: initial } });
            click('dly-' + stem + '-' + direction, { [field]: result });
        }
    }
    click('dly-reset-position', { reset_position: true });
});

test('desktop lyrics fallback shortcut rows append both bindable actions after existing bindings', () => {
    const host = lyricsHost();
    section(host, /^快捷键$/);
    host.paint();
    const ids = Array.from(host.context.HB_SETTINGS, b => b.act)
        .filter(id => id.startsWith('capture-hotkey:')).map(id => id.slice('capture-hotkey:'.length));
    assert.deepEqual(ids, ['favorite', 'later', 'play_pause', 'next', 'previous', 'shuffle_strategy',
        'desktop_lyrics_toggle', 'desktop_lyrics_lock']);
    for (const id of ids.slice(-2)) {
        host.clickHit('HB_SETTINGS', new RegExp('^capture-hotkey:' + id + '$'));
        assert.equal(host.context.ssShortcutCapture, id);
        host.key(27);
    }
});

test('desktop lyrics snapshots and replies repaint footer and settings without whole-window damage', () => {
    const host = lyricsHost();
    const c = host.context;
    host.clickHit('HB_TOP_ACTIONS', /^settings$/);
    host.paint();
    host.advance(600);
    host.paint();
    const calls = [];
    for (const name of ['repaintBar', 'ssSettingsRepaint', 'repaintAll', 'repaintMain', 'repaintQueue', 'repaintNavAll']) {
        const original = c[name];
        c[name] = (...args) => {
            calls.push(name);
            if (name === 'repaintMain') assert.equal(args[0], true, 'settings repaint preserves row rasters');
            return original(...args);
        };
    }
    function damage(action, expected) {
        calls.length = 0;
        action();
        assert.deepEqual([...new Set(calls)].sort(), expected.sort());
    }
    const regions = ['repaintBar', 'ssSettingsRepaint', 'repaintMain'];
    const changed = { ...lyricsDefaults, enabled: true };
    const incoming = { ...c.ssState, desktop_lyrics: changed };
    damage(() => c.ssAcceptState(incoming), regions);
    const omitted = { ...incoming };
    delete omitted.desktop_lyrics;
    damage(() => c.ssAcceptState(omitted), []);
    assert.deepEqual(c.ssState.desktop_lyrics, changed);
    const updated = { ...changed, mode: 'single' };
    c.ssSend('desktop_lyrics', { mode: 'single' });
    damage(() => host.reply(host.request('desktop_lyrics'), { ok: true, desktop_lyrics: updated },
        { desktop_lyrics: undefined }), regions);
    assert.deepEqual(JSON.parse(JSON.stringify(c.ssState.desktop_lyrics)), updated);
    c.ssSend('desktop_lyrics', { mode: 'single' });
    damage(() => host.reply(host.request('desktop_lyrics', host.writes.length - 1),
        { ok: true, desktop_lyrics: updated }), []);
    const playback = { ...updated, visible: true, current_line: '新的一行' };
    damage(() => c.ssAcceptState({ ...c.ssState, desktop_lyrics: playback }), []);
    assert.equal(c.ssState.desktop_lyrics.current_line, '新的一行');
    host.clickText(/^桌面歌词$/);
    const auto = { ...playback, auto_search_eslyric: true };
    c.ssSend('desktop_lyrics', { auto_search_eslyric: true });
    damage(() => host.reply(host.request('desktop_lyrics', host.writes.length - 1),
        { ok: true, desktop_lyrics: auto }, { desktop_lyrics: undefined }), ['ssSettingsRepaint', 'repaintMain']);
    damage(() => c.ssAcceptState({ ...c.ssState, desktop_lyrics: undefined }), []);
    assert.equal(c.ssState.desktop_lyrics.auto_search_eslyric, true);
});

test('a queued desktop lyrics reply cannot replace the current native snapshot', () => {
    const host = lyricsHost({ enabled: true });
    const c = host.context;
    c.ssSend('desktop_lyrics', { locked: true });
    const request = host.request('desktop_lyrics');
    const live = { ...lyricsDefaults, enabled: true, locked: false, current_line: '新的一行' };
    host.reply(request, { ok: true, desktop_lyrics: { ...live, locked: true, current_line: '旧的一行' } },
        { desktop_lyrics: live });
    assert.equal(c.ssState.desktop_lyrics.locked, false);
    assert.equal(c.ssState.desktop_lyrics.current_line, '新的一行');
});

test('desktop lyrics footer renders 词 in its own hitbox and toggles both ways', () => {
    for (const width of [920, 1360]) {
        const host = lyricsHost({}, { width });
        host.resize(width, 880);
        const boxes = host.context.HB_CTRL;
        const button = boxes.find(b => b.act === 'desktop_lyrics');
        assert.ok(button, 'missing desktop_lyrics footer hitbox at ' + width);
        const glyph = host.labelBox(/^词$/);
        assert.ok(glyph && glyph.x < button.x1 && glyph.x + glyph.w > button.x0 &&
            glyph.y < button.y1 && glyph.y + glyph.h > button.y0, 'desktop lyrics glyph inside button');
        assert.ok(button.x0 >= 0 && button.x1 <= width);
        for (const other of boxes.filter(b => b !== button))
            assert.ok(other.x1 <= button.x0 || other.x0 >= button.x1 ||
                other.y1 <= button.y0 || other.y0 >= button.y1, 'overlap with ' + other.act);
        assert.ok(boxes.some(b => b.act === 'lyrics'), 'original panel lyrics button remains available');
        for (const enabled of [true, false])
            lyricsPatch(host, () => host.clickHit('HB_CTRL', /^desktop_lyrics$/), { enabled });
    }
});

test('two desktop lyrics footer clicks queue opposite changes before confirmation', () => {
    const host = lyricsHost();
    const from = host.writes.length;
    host.clickHit('HB_CTRL', /^desktop_lyrics$/);
    host.clickHit('HB_CTRL', /^desktop_lyrics$/);
    assert.equal(host.context.ssState.desktop_lyrics.enabled, false);
    const first = host.request('desktop_lyrics', from);
    assert.equal(first.enabled, true);
    const enabled = { ...lyricsDefaults, enabled: true };
    host.reply(first, { ok: true, desktop_lyrics: enabled }, { desktop_lyrics: enabled });
    assert.equal(host.request('desktop_lyrics', from + 1).enabled, false);
});

test('keyboard opens the desktop lyrics menu and activates its settings tab', () => {
    const host = lyricsHost();
    const c = host.context;
    host.paint();
    const footer = c.ssKeyboardTargets().find(target => target.id === 'control:desktop_lyrics');
    assert.ok(footer);
    c.ssKeyboardFocus = footer.id;
    host.key(121, 16); // Shift+F10
    assert.ok(c.ssPopup);
    host.key(27);
    assert.equal(c.ssPopup, null);
    host.clickHit('HB_TOP_ACTIONS', /^settings$/);
    host.paint();
    const lyrics = c.ssKeyboardTargets().find(target => target.id === 'settings:tab:desktop_lyrics');
    assert.ok(lyrics);
    c.ssKeyboardFocus = lyrics.id;
    host.key(13);
    assert.equal(c.ssSettingsTab, 'desktop_lyrics');
});

test('the empty playlist capsule springs when pressed and released', () => {
    const host = createHost({ playlist: [] });
    const c = host.context;
    c.view = 'playlist';
    c.repaintAll();
    host.paint();
    const { x0, x1, y0, y1 } = c.HB_PLADD_FILES;
    const x = (x0 + x1) / 2, y = (y0 + y1) / 2;
    host.move(x, y);
    host.paint();
    host.advance(400);
    c.on_mouse_lbtn_down(x, y);
    host.paint();
    const pressed = c.ssAnimMap['btn:pill:选择文件'];
    assert.ok(pressed && pressed.mode === 'spring' && pressed.target < 0);
    host.advance(60);
    const lifted = c.ssAnimGet('btn:pill:选择文件', 1);
    c.addFilesToPl = () => {};
    c.on_mouse_lbtn_up(x, y);
    host.paint();
    assert.equal(c.ssAnimGet('btn:pill:选择文件', 1), lifted, 'release continues from the pressed scale');
    assert.equal(c.ssAnimMap['btn:pill:选择文件'].target, 1);
});

test('desktop lyrics right-click menu shows current selections and sends each command', () => {
    const host = lyricsHost();
    const c = host.context;
    function menuItems() {
        host.paint();
        const b = c.HB_CTRL.find(box => box.act === 'desktop_lyrics');
        assert.ok(b, 'missing desktop lyrics context target');
        c.on_mouse_rbtn_up((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
        assert.ok(c.ssPopup, 'right click opens a menu');
        const items = c.ssPopup.levels[0].items;
        return Array.from(items).flatMap(item => item.children ? Array.from(item.children) : [item]);
    }
    function choose(label, expected, checked) {
        const item = menuItems().find(it => label.test(it.label));
        assert.ok(item, 'missing menu action ' + label);
        if (checked !== undefined) assert.equal(!!item.checked, checked, String(label));
        lyricsPatch(host, () => c.ssPopupChoose(item), expected);
    }
    choose(/开启桌面歌词/, { enabled: true }, false);
    choose(/关闭桌面歌词/, { enabled: false }, true);
    choose(/锁定鼠标穿透/, { locked: true }, false);
    choose(/解锁鼠标穿透/, { locked: false }, true);
    for (const [field, entries] of [['mode', lyricsModes], ['color_preset', lyricsColors]]) {
        for (const [value, label] of [...entries.slice(1), entries[0]]) {
            const items = menuItems();
            for (const [key, match] of entries) {
                const item = items.find(it => match.test(it.label));
                assert.ok(item, 'missing menu option ' + match);
                assert.equal(!!item.checked, key === c.ssState.desktop_lyrics[field], String(match));
            }
            lyricsPatch(host, () => c.ssPopupChoose(items.find(it => label.test(it.label))), { [field]: value });
        }
    }
    choose(/字号增大/, { font_size: 30 });
    choose(/字号减小/, { font_size: 28 });
    choose(/重置.*位置/, { reset_position: true });
});
