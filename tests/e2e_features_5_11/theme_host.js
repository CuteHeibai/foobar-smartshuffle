'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '../../theme/verdant');
const profile = 'P:\\Fixture\\';
const bridge = profile + 'smartshuffle\\';
const stamp = Date.UTC(2026, 10, 30, 14);

function fixtureTrack({ title = 'Echoes under glass', artist = 'Quartet North', subsong = 0,
    file = 'P:\\Music\\fixture.flac' } = {}) {
    const raw = 'file://' + file;
    const tags = {
        '%title%': title, '%artist%': artist, '%album%': 'Fixture Album',
        '%album artist%': artist, '%genre%': 'Jazz', '%date%': '2024',
        '%tracknumber%': '4', '%length_seconds%': '180', '%length%': '3:00'
    };
    return {
        RawPath: raw, Path: file, SubSong: subsong,
        Length: 180, FileSize: 4096, title, artist, album: 'Fixture Album',
        id: raw + '|' + subsong, tags,
        GetFileInfo: () => ({
            MetaFind: name => Object.keys(tags).indexOf('%' + name.toLowerCase() + '%'),
            MetaValue: index => Object.values(tags)[index],
            InfoFind: () => -1
        }),
        Compare(other) { return this.RawPath === other.RawPath && this.SubSong === other.SubSong; }
    };
}

function graphics() {
    const draws = [];
    let clip = null;
    const withClip = entry => (clip ? { ...entry, clip: { ...clip } } : entry);
    const text = (value, font, color, x, y, w, h) =>
        draws.push(withClip({ kind: 'text', text: String(value), color, x, y, w, h }));
    const rect = (x, y, w, h, color) => draws.push(withClip({ kind: 'rect', x, y, w, h, color }));
    const image = (source, x, y, w, h, sx, sy, sw, sh) => {
        draws.push(withClip({ kind: 'image', source: source?.kind, svg: source?.svg, x, y, w, h }));
        if (!source?.draws || !sw || !sh) return;
        for (const draw of source.draws) {
            if (draw.x >= sx + sw || draw.y >= sy + sh || draw.x + draw.w <= sx || draw.y + draw.h <= sy) continue;
            draws.push(withClip({
                ...draw, x: x + (draw.x - sx) * w / sw, y: y + (draw.y - sy) * h / sh,
                w: draw.w * w / sw, h: draw.h * h / sh
            }));
        }
    };
    const width = (value, font) => Array.from(String(value)).length * (font?.Size || 12) * 0.6;
    const height = (value, font) => font?.Height || 15;
    const setClip = (x, y, w, h) => { clip = { x: Number(x) || 0, y: Number(y) || 0, w: Number(w) || 0, h: Number(h) || 0 }; };
    return {
        draws, GdiDrawText: text, DrawString: text, DrawImage: image,
        FillSolidRect: rect, FillGradRect: rect, FillRect: rect, FillEllipse: rect,
        DrawRect: (x, y, w, h, line, color) => rect(x, y, w, h, color),
        DrawLine: (x1, y1, x2, y2, line, color) => rect(x1, y1, x2 - x1, y2 - y1, color),
        CalcTextWidth: width, CalcTextHeight: height,
        MeasureString: (value, font) => ({ Width: width(value, font), Height: height(value, font) }),
        EstimateLineWrap: value => [value, 0],
        SetTextRenderingHint() {}, SetSmoothingMode() {}, SetInterpolationMode() {},
        SetClip: setClip, SetClipRect: setClip, ResetClip() { clip = null; },
        FillPolygon() {}, DrawPolygon() {}, DrawEllipse() {},
        DrawRoundRect() {}, FillRoundRect: (x, y, w, h, rx, ry, color) => rect(x, y, w, h, color), SetTransform() {}, ResetTransform() {}
    };
}

function handleList(items = []) {
    const list = [...items];
    Object.defineProperty(list, 'Count', { get: () => list.length });
    list.Add = item => list.push(item);
    list.Clone = () => handleList(list);
    list.Dispose = () => {};
    return list;
}

function createHost({ dpi = 96, width = 1360, height = 880, appearance = 'light',
    playing = false, paused = false, track = fixtureTrack(), playlist = [track], state = {}, albumArt } = {}) {
    let time = stamp;
    let serial = 0;
    let clipboard = '';
    const timers = new Map(), files = new Map(), writes = [], calls = [], damage = [], pressed = new Set();
    const acknowledged = new Set();
    const props = new Map();
    const timer = (fn, ms, interval) => {
        const id = ++serial;
        timers.set(id, { fn, at: time + Math.max(ms, 1), interval: interval ? Math.max(ms, 1) : 0 });
        return id;
    };
    function advance(ms) {
        const end = time + ms;
        for (;;) {
            const due = [...timers.entries()].filter(([, item]) => item.at <= end)
                .sort(([, a], [, b]) => a.at - b.at)[0];
            if (!due) break;
            const [id, item] = due;
            time = item.at;
            if (item.interval) item.at += item.interval;
            else timers.delete(id);
            item.fn();
        }
        time = end;
    }
    const read = name => {
        if (files.has(name)) return files.get(name);
        const asset = String(name).replaceAll('\\', '/').match(/(?:^|\/)((?:assets|locale)\/.+)$/);
        if (asset) return fs.readFileSync(path.join(root, asset[1]), 'utf8');
        throw new Error('Fixture file missing: ' + name);
    };
    const wizard = {
        WindowState: 0, SetCaptionAreaSize() {}, SetFrameStyle() {},
        SetWindowSize: (...args) => calls.push(['set-size', ...args]),
        SetWindowPosition: (...args) => calls.push(['set-position', ...args]),
        ExitMaximize: () => calls.push(['restore-window']),
        ToggleMaximize: () => calls.push(['maximize-window']),
        WindowMinimize: () => calls.push(['minimize-window'])
    };
    const window = {
        ID: 111, Width: width, Height: height, DPI: dpi, DefineScript() {},
        GetProperty: (key, value) => props.has(key) ? props.get(key) : value,
        SetProperty: (key, value) => props.set(key, value),
        SetTimeout: (fn, ms) => timer(fn, ms, false), ClearTimeout: id => timers.delete(id),
        SetInterval: (fn, ms) => timer(fn, ms, true), ClearInterval: id => timers.delete(id),
        Repaint: () => damage.push({ full: true }),
        RepaintRect: (x, y, w, h) => damage.push({ x, y, w, h }),
        GetPanel: () => null, SetCursor() {}, IsVisible: true,
        JsMemoryStats: { MemoryUsage: 0, TotalMemoryUsage: 0, TotalMemoryLimit: 2e9 }
    };
    const gdi = {
        Font: (Name, Size, Style) => ({ Name, Size, Style, Height: Math.ceil(Size * 1.25) }),
        CreateImage: (Width, Height) => {
            const gr = graphics();
            const fill = gr.FillSolidRect;
            gr.FillSolidRect = (x, y, w, h, color) => {
                if (x === 0 && y === 0 && w >= Width && h >= Height) gr.draws.length = 0;
                fill(x, y, w, h, color);
            };
            return {
                Width, Height, draws: gr.draws, GetGraphics: () => gr, ReleaseGraphics() {},
                Dispose() {}, ApplyMask() {}, Clone() { return this; }
            };
        },
        Image: () => null, LoadSVG: (svg, size) => ({ kind: 'svg', svg, Width: size, Height: size })
    };
    const fb = {
        ProfilePath: profile, IsPlaying: playing, IsPaused: paused, PlaybackLength: track.Length,
        PlaybackTime: 12, Volume: -10, ReplaygainMode: 0,
        TitleFormat: expression => {
            const evaluate = handle => handle?.tags?.[expression] || expression
                .replace(/\[(%[^%]+%)\]/g, (_, field) => handle?.tags?.[field] || '')
                .replace(/%[^%]+%/g, field => handle?.tags?.[field] || '').replace(/\$[a-z]+\([^)]*\)/gi, '');
            return { Eval: () => evaluate(track), EvalWithMetadb: evaluate,
                EvalWithMetadbs: list => Array.from(list, evaluate) };
        },
        GetNowPlaying: () => fb.IsPlaying || fb.IsPaused ? track : null,
        GetLibraryItems: () => handleList([track]), CreateHandleList: () => handleList(),
        GetOutputDevices: () => '[]', GetDSPPresets: () => '[]',
        EnumerateMainMenuCommands: () => '[]', IsMainMenuCommandChecked: () => false,
        RunMainMenuCommand: command => calls.push(['main-menu', command]),
        PlayOrPause: () => calls.push(['play-pause']), Play: () => calls.push(['play']),
        Pause: () => calls.push(['pause']), Stop: () => calls.push(['stop']),
        Next: () => calls.push(['next']), Prev: () => calls.push(['prev'])
    };
    const plman = {
        PlaylistCount: 1, ActivePlaylist: 0, PlaybackOrder: 0, PlayingPlaylist: 0,
        GetPlaylistName: () => 'Fixture List', PlaylistItemCount: () => playlist.length,
        GetPlaylistItems: () => handleList(playlist), GetPlaylistFocusItemIndex: () => 0,
        UndoBackup: index => calls.push(['undo-backup', index]),
        GetPlayingItemLocation: () => ({ IsValid: false }),
        IsPlaylistLocked: () => false, IsAutoPlaylist: () => false, GetPlaybackQueueContents: () => [],
        ExecutePlaylistDefaultAction: (...args) => calls.push(['play-item', ...args])
    };
    const utils = {
        ReadTextFile: read, ReadUTF8: read,
        WriteTextFile(name, serialized, bom) {
            files.set(name, serialized);
            if (name !== bridge + 'request.json') return;
            assert.equal(bom, false, 'bridge JSON must be written without BOM');
            const wire = JSON.parse(serialized);
            assert.equal(wire.version, 1);
            assert.ok(typeof wire.id === 'string' && wire.id.length, 'bridge request must have an ID');
            writes.push(wire);
        },
        IsKeyPressed: key => pressed.has(key),
        SetClipboardText: text => { clipboard = String(text ?? ''); },
        GetClipboardText: () => clipboard,
        GetAlbumArtAsyncV2: (windowId, handle) => Promise.resolve(albumArt?.(handle) || null),
        GetAlbumArtV2: () => null,
        FileExists: name => files.has(name), IsFile: name => files.has(name)
    };
    class ClockDate extends Date {
        constructor(...args) { super(...(args.length ? args : [time])); }
        static now() { return time; }
    }
    const context = vm.createContext({
        console: { log() {}, warn: console.warn, error: console.error },
        window, gdi, fb, plman, utils, Date: ClockDate,
        ActiveXObject: function (name) {
            if (name === 'UIWizard') return wizard;
            throw new Error('Unsupported external control: ' + name);
        },
        include: file => load(file)
    });
    function load(file) {
        const full = path.join(root, file);
        const bytes = fs.readFileSync(full);
        assert.ok(bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF,
            'Verdant JS file missing UTF-8 BOM: ' + file);
        vm.runInContext(bytes.subarray(3).toString('utf8'), context, { filename: file });
    }
    let snapshot = {
        version: 1, enabled: false, shuffle_strategy: 'round',
        display: { work_width: 1920, work_height: 1080 },
        personal: { enabled: true, history_enabled: true, revision: 1, favorites_count: 0, later_count: 0 },
        theme: { appearance }, ...state
    };
    files.set(bridge + 'state.json', JSON.stringify(snapshot));
    load('main.js');
    let lastPaint = [];
    const clipAllows = draw => {
        if (!draw.clip) return true;
        const c = draw.clip;
        return c.w > 0 && c.h > 0 &&
            draw.x < c.x + c.w && draw.x + draw.w > c.x &&
            draw.y < c.y + c.h && draw.y + draw.h > c.y;
    };
    const visibleText = draw => draw.kind === 'text' && draw.x >= 0 && draw.x < window.Width &&
        draw.y >= 0 && draw.y < window.Height && draw.w > 0 && draw.h > 0 && clipAllows(draw);
    const host = {
        context, fb, window, track, writes, calls, damage, advance,
        rawState(text) {
            files.set(bridge + 'state.json', text);
            advance(50);
        },
        publish(fields) {
            const edit = fields.tag_edit;
            if (edit?.ok && edit.pending === false) {
                const request = writes.find(item => item.op === 'update_tags' && item.id === edit.id);
                assert.ok(request, 'tag completion must match an update_tags request');
                assert.equal(edit.updated_track_id, request.track_id, 'tag completion must identify the edited track');
            }
            snapshot = { ...snapshot, ...fields };
            host.rawState(JSON.stringify(snapshot));
        },
        reply(request = writes.at(-1), response = { ok: true }, fields = {}) {
            assert.ok(request, 'there is no pending bridge request to acknowledge');
            if (request.op === 'backup_import' && response.ok && !response.cancelled) {
                assert.match(response.restored_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, 'restore must return UTC text');
                if (fields.backup) assert.equal(fields.backup.last_restore_at, response.restored_at);
            }
            acknowledged.add(request.id);
            host.publish({ ...fields, request_id: request.id, response });
        },
        acknowledgeHandshake() {
            for (let round = 0; round < 12; round++) {
                const pending = writes.find(request => !acknowledged.has(request.id));
                if (pending?.op !== 'state') return;
                host.reply(pending);
            }
            assert.fail('theme did not finish its Bridge state handshake');
        },
        request(op, from = 0) {
            if (op !== 'state') host.acknowledgeHandshake();
            const request = writes.slice(from).find(item => item.op === op);
            assert.ok(request, 'expected Bridge op ' + op + ', got ' + writes.slice(from).map(item => item.op).join(', '));
            return request;
        },
        paint() {
            const frame = graphics();
            context.on_paint(frame);
            lastPaint = frame.draws;
            return frame.draws;
        },
        labels() { return [...new Set(host.paint().filter(visibleText).map(draw => draw.text))]; },
        expectText(pattern) {
            const labels = host.labels();
            assert.ok(labels.some(label => pattern.test(label)), 'missing visible ' + pattern + ' in ' +
                labels.slice(-24).join(' | '));
        },
        expectLine(pattern) {
            // Verdant can draw Latin digits and CJK glyphs in separate font runs on one line.
            const rows = new Map();
            for (const draw of host.paint().filter(visibleText)) {
                if (!rows.has(draw.y)) rows.set(draw.y, []);
                rows.get(draw.y).push(draw);
            }
            const lines = Array.from(rows.values(), row =>
                row.sort((a, b) => a.x - b.x).map(draw => draw.text).join(''));
            assert.ok(lines.some(line => pattern.test(line)), 'missing rendered line ' + pattern);
        },
        move(x, y) {
            context.on_mouse_move(x, y, 0);
        },
        click(x, y) {
            host.move(x, y);
            context.on_mouse_lbtn_down(x, y);
            context.on_mouse_lbtn_up(x, y);
        },
        labelBox(pattern) {
            host.paint();
            const runs = lastPaint.filter(visibleText);
            const single = runs.findLast(draw => pattern.test(draw.text));
            if (single) return single;
            // Mixed-font labels are adjacent draws. Keep the hit box within the painted label.
            for (let start = 0; start < runs.length; ++start) {
                const first = runs[start];
                let text = first.text, right = first.x + first.w;
                for (const next of runs.slice(start + 1)) {
                    if (next.y !== first.y || next.h !== first.h || next.color !== first.color ||
                        Math.abs(next.x - right) > 4) break;
                    text += next.text;
                    right = next.x + next.w;
                    if (pattern.test(text)) return { ...first, text, w: right - first.x };
                }
            }
        },
        clickText(pattern) {
            const label = host.labelBox(pattern);
            assert.ok(label, 'no clickable label ' + pattern);
            host.click(label.x + Math.min(label.w / 2, 12), label.y + Math.min(label.h / 2, 11));
        },
        clickHit(registry, action) {
            host.paint();
            const item = context[registry]?.find(hit => action.test(hit.act || hit.id || hit.action || ''));
            assert.ok(item, 'missing ' + registry + ' hit target ' + action);
            const x = item.x ?? item.x0 ?? item.l;
            const y = item.y ?? item.y0 ?? item.t;
            host.click(x + (item.w ?? ((item.x1 ?? item.r) - x)) / 2,
                y + (item.h ?? ((item.y1 ?? item.b) - y)) / 2);
        },
        key(vk, ...modifiers) {
            for (const key of modifiers) pressed.add(key);
            try { context.on_key_down(vk); } finally { pressed.clear(); }
        },
        chars(string) { for (const char of string) context.on_char(char.codePointAt(0)); },
        scroll(step) {
            context.on_mouse_move(Math.round(window.Width * 0.72), Math.round(window.Height * 0.6), 0);
            context.on_mouse_wheel(step);
            advance(180);
        },
        resize(w, h) {
            window.Width = w;
            window.Height = h;
            context.on_size(w, h);
            return host.paint();
        },
        openTrackInfo() { context.ssOpenTrackInfo(track, () => calls.push(['native-properties'])); }
    };
    // Report startup's actual wire output before clearing the single-flight queue.
    host.acknowledgeHandshake();
    return host;
}

module.exports = { createHost, fixtureTrack };
