'use strict';
const assert = require('node:assert/strict');
const { createHost } = require('./e2e_features_5_11/theme_host');
const host = createHost();
host.clickHit('HB_TOP_ACTIONS', /^settings$/);
host.clickText(/重复文件体检/);
const item = { track_id: host.track.id, path: host.track.Path, format: 'FLAC', shared_file: true, play_count: 8 };
host.reply(host.request('library_duplicates'), { ok: true, groups: [{
    title: '重复曲测试', artist: 'Example', duration: 130, items: [
        item, { ...item, track_id: host.track.RawPath + '|1' }
    ]
}] });
host.expectText(/重复曲测试/);
host.expectText(/共享|分轨/);
host.clickHit('HB_SETTINGS', /^locate-1$/);
const locate = host.request('open_folder');
assert.equal(locate.track_id, item.track_id);
assert.equal(locate.path, item.path);
assert.ok(!host.writes.some(r => r.op.startsWith('recycle_')));
host.reply(locate);
host.clickHit('HB_SETTINGS', /^recycle-1$/);
const prep = host.request('recycle_prepare');
assert.equal(prep.track_id, item.track_id);
function prepared(token) {
    return { ok: true, recycle: { token, path: item.path, shared_file: false } };
}
host.reply(prep, prepared('cancelled-token'));
host.expectLine(/这些子曲目都会受影响/);
host.clickText(/^取消$/);
host.reply(host.request('recycle_cancel'));
host.clickHit('HB_SETTINGS', /^recycle-1$/);
const retry = host.request('recycle_prepare', host.writes.indexOf(prep) + 1);
assert.equal(retry.track_id, item.track_id);
host.key(13);
assert.ok(!host.writes.some(r => r.op === 'recycle_apply'));
host.reply(retry, prepared('exact-123'));
host.expectLine(/这些子曲目都会受影响/);
host.clickText(/^移到回收站$/);
assert.equal(host.request('recycle_apply').token, 'exact-123');
host.reply(host.request('recycle_apply'));
const refreshed = host.writes.filter(r => r.op === 'library_duplicates').at(-1);
host.reply(refreshed, { ok: true, groups: [] });
host.expectText(/未发现重复文件/);
const from = host.writes.length;
host.clickText(/重新检查/);
host.reply(host.request('library_duplicates', from), { ok: false, error: 'Scan failed' });
host.expectText(/Scan failed/);
assert.ok(!host.labelBox(/移入回收站/));
for (const matching of [true, false]) {
    const slow = createHost();
    slow.clickHit('HB_TOP_ACTIONS', /^settings$/);
    slow.clickText(/重复文件体检/);
    const scan = slow.request('library_duplicates');
    slow.publish({ pending_request_id: matching ? scan.id : 'older-scan' });
    slow.advance(6500);
    assert.equal(Boolean(slow.labelBox(/组件尚未回应/)), !matching);
    assert.equal(slow.context.ssFlight.id, scan.id);
    slow.reply(scan, { ok: true, groups: [] }, { pending_request_id: '' });
    slow.expectText(/未发现重复文件/);
}
{
    // Verify scan callback and locate/recycle clicks immediately trigger visual repaint without scrolling
    const live = createHost();
    live.clickHit('HB_TOP_ACTIONS', /^settings$/);
    live.clickText(/重复文件体检/);
    const req = live.request('library_duplicates');
    let mainRepaints = 0, rectRepaints = 0;
    const origMain = live.context.repaintMain;
    live.context.repaintMain = (...args) => { mainRepaints++; return origMain(...args); };
    const origRect = live.window.RepaintRect;
    live.window.RepaintRect = (...args) => { rectRepaints++; return origRect(...args); };
    live.reply(req, { ok: true, groups: [{
        title: '即时刷新测试', artist: 'Artist', duration: 200, items: [
            { track_id: live.track.id, path: live.track.Path, format: 'FLAC', shared_file: false, play_count: 3 }
        ]
    }] });
    assert.ok(mainRepaints > 0, 'library_duplicates reply immediately triggers settings repaint without scroll');
    live.expectText(/即时刷新测试/);
    const beforeClickRects = rectRepaints, beforeClickMain = mainRepaints;
    live.clickHit('HB_SETTINGS', /^locate-1$/);
    assert.ok(rectRepaints > beforeClickRects || mainRepaints > beforeClickMain, 'locate button click immediately refreshes visual state');
}
console.log('M5 duplicate inspection, locate and confirmed recycle tests passed');
