'use strict';

// In-memory controls for assertions that M5 cannot reach yet. These are not tier cases.
const assert = require('node:assert/strict');
const { createHost } = require('./theme_host');
const { togglesFavorite, applyFavorite, playbackRequest, expectNoPlayback, confirmRecycle, checkMergedRecap, overview,
    applyDspChoices, expectDspRetained } = require('./ui_cases');

function rejected(name, action, reason = assert.AssertionError) {
    assert.throws(action, reason, name);
    console.log('REJECTED ' + name);
}

const cold = createHost();
const id = cold.track.id;
const wire = { kind: 'favorites', tracks: [id] };
const server = { ...cold, request: () => wire, reply() {} };
for (const bad of [{ tracks: [{ id }] }, { value: null }, { value: 1 }, { value: false }]) {
    rejected(JSON.stringify(bad), () => togglesFavorite({ ...server, request: () => ({ ...wire, ...bad }) }, false));
}
const members = new Set();
for (let i = 0; i < 20; ++i) {
    if (i % 4 < 2) delete wire.value;
    else wire.value = i % 2 === 0;
    applyFavorite(server, members, i + 2, 0);
    assert.equal(members.has(id), i % 2 === 0);
}
console.log('PASS explicit and omitted boolean controls toggle stored membership for 20 cycles');

checkMergedRecap(overview());
rejected('empty merged overview', () => checkMergedRecap({}), /missing rendered line/);
rejected('wrong merged peak hour', () => checkMergedRecap({ ...overview(), hourly_24: Array(24).fill(0) }), /高峰/);
rejected('wrong top artist', () => checkMergedRecap({ ...overview(), top_artists: [] }), /Unique Recap Artist/);

cold.publish({ resume: { id } });
for (const request of [{ op: 'play_pause' }, { op: 'play_start' }, { op: 'play', playlist: 0 },
    { op: 'play_match', tracks: [id], track_id: id }]) playbackRequest(cold, request, id);
rejected('wrong explicit playlist item', () => playbackRequest(cold, { op: 'play', playlist: 0, item: 1 }, id));
rejected('wrong match target', () => playbackRequest(cold, { op: 'play_match', tracks: [id], track_id: 'other|0' }, id));
cold.publish({ resume: null });
rejected('generic resume with no saved identity', () => playbackRequest(cold, { op: 'play_start' }, id));
for (const op of ['play_pause', 'play_start', 'play', 'play_match']) {
    rejected('empty profile sent ' + op, () => expectNoPlayback({ writes: [{ op }], calls: [] }, 0, 0));
}

const tagged = createHost();
tagged.context.ssSend('update_tags', { track_id: id, tags: { TITLE: 'Edited' } });
const edit = tagged.request('update_tags');
const completion = { id: edit.id, ok: true, pending: false, updated_track_id: id };
tagged.reply(edit, { ok: true, pending: true });
tagged.publish({ tag_edit: completion });
rejected('uncorrelated tag completion', () => tagged.publish({ tag_edit: { ...completion, id: 'stale' } }));
rejected('tag completion missing updated_track_id', () =>
    tagged.publish({ tag_edit: { id: edit.id, ok: true, pending: false } }));
tagged.context.ssSend('backup_import', { mode: 'merge' });
const restore = tagged.request('backup_import');
const stamp = '2026-11-30T12:00:00Z';
rejected('numeric restored_at', () => tagged.reply(restore, { ok: true, restored_at: 1796047200 }));
rejected('numeric last_restore_at', () => tagged.reply(restore, { ok: true, restored_at: stamp },
    { backup: { last_restore_at: 1796047200 } }));

function recycle(fault) {
    const h = createHost();
    const from = h.writes.length;
    h.context.ssRecyclePrepare(h.track.id);
    const req = h.request('recycle_prepare', from);
    if (fault === 'early') h.writes.push({ op: 'recycle_apply' });
    if (fault === 'token') {
        const read = h.request;
        h.request = (op, start) => ({ ...read(op, start), token: 'stale-token' });
    }
    confirmRecycle(h, req, from, h.track.Path);
}
recycle();
rejected('apply before clicking recycle confirmation', () => recycle('early'), /before confirmation/);
rejected('wrong token after clicking the rendered recycle button', () => recycle('token'));

// Deliberately sparse drawing/Bridge boundaries isolate the DSP assertions from unbuilt controls.
const controls = ['短', '爵士'];
const selected = controls.map(label => ({ label, colors: [12, undefined] }));
const audio = {
    move() {}, advance() {}, clickHit() {}, clickText() {}, expectText() {}, acknowledgeHandshake() {},
    labelBox: regex => ({ text: controls.find(label => regex.test(label)), x: 5, y: 6, w: 8, h: 9, color: 12 }),
    paint: () => [], writes: [], reply() {},
    request(op) { assert.equal(op, 'dsp_state', 'dsp_update was omitted'); return { op }; }
};
expectDspRetained(audio, selected);
rejected('omitted DSP write', () => applyDspChoices(audio), /dsp_update was omitted/);
for (const lost of controls) {
    const stale = { ...audio, labelBox(regex) {
        const label = audio.labelBox(regex);
        return { ...label, color: label.text === lost ? 4 : label.color };
    } };
    rejected('lost DSP selection ' + lost, () => expectDspRetained(stale, selected), /lost its selection/);
}
