'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { extractBlock, dispatchSignature } = require('./native_contract');
const { createHost } = require('./theme_host');

function openCover() {
    const host = createHost({ playing: true });
    host.context.ssSession = 'bridge-regression';
    host.openTrackInfo();
    host.clickText(/^更换封面/);
    return { host, request: host.request('update_cover') };
}

// Compile the shipping pump, workers, completion handlers and snapshot correlation
// against windowless SDK doubles, as in the auditor's client-reply and overlap probes.
function generate(dir) {
    const src = name => fs.readFileSync(path.join(__dirname, '../../src', name), 'utf8');
    const native = src('native.cpp');
    const editor = src('tag_cover_editor.hpp');
    const block = (source, signature) => extractBlock(source, new RegExp(signature));
    const methods = names => names.map(name => block(native, '    (?:void|bool|auto) ' + name + '\\(')).join('\n');
    const write = (name, data) => fs.writeFileSync(path.join(dir, name), data);
    write('bridge_io.inc', ['bool created_during_this_process', 'void writejson'].map(
        signature => block(native, signature + '\\(')).join('\n'));
    write('tag_writer.inc', [
        block(editor, 'inline void prepare_tag_target_async\\('),
        block(editor, 'class TagEditFilter : public file_info_filter') + ';',
        block(editor, 'inline void begin_update_tags_async\\(')
    ].join('\n'));
    const dispatch = extractBlock(native, dispatchSignature);
    write('bridge_engine.inc', [
        block(native, 'struct ReplyTarget') + ';',
        methods(['publish', 'pending_reply', 'flush_command_replies', 'pump_clients', 'finish_deferred',
            'library_sources', 'start_library_duplicates', 'poll_library_duplicates',
            'start_cover_edit', 'pump_cover_edit', 'finish_tag_edit', 'edit_track']),
        block(native, '    json bridge_snapshot\\('),
        'json snapshot(){ auto j=bridge_snapshot(); j["tag_edit"]=tagEdit; return j; }',
        block(native, '    json dispatch\\(const json& req\\)'),
        methods(['dispatch_theme']),
        block(native, 'struct DialogGuard') + ';',
        dispatch.slice(0, dispatch.indexOf('        if(req.contains("theme_version")')),
        block(dispatch, 'if\\(op=="library_duplicates"\\)'),
        'else ' + block(dispatch, 'if\\(op=="update_tags"\\|\\|op=="update_cover"\\)'),
        'else if(op!="state") throw std::runtime_error("unexpected operation"); }'
    ].join('\n'));
    write('cover-request.json', JSON.stringify(openCover().request));
}

function replay(dir) {
    const cases = JSON.parse(fs.readFileSync(path.join(dir, 'cover-replay.json'), 'utf8'));
    assert.equal(cases.length, 8);
    for (const row of cases) {
        const { host, request } = openCover();
        assert.equal(request.id, row.id);
        for (const state of row.states) {
            host.publish(state);
            const labels = host.labels();
            const success = labels.some(text => text.includes('封面已更新'));
            assert.equal(success, state.request_id === request.id && row.coverOK);
            if (!row.coverOK && state.request_id === request.id) host.expectText(/fixture cover failed/);
        }
    }
    console.log('PASS 8 native cover transcripts replayed through the Verdant editor');
}

function generateBackupDispatch(dir) {
    const native = fs.readFileSync(path.join(__dirname, '../../src/native.cpp'), 'utf8');
    const branch = extractBlock(native, /if\(op=="backup_export"\|\|op=="backup_import"\)/);
    fs.writeFileSync(path.join(dir, 'backup_dispatch.inc'), [
        extractBlock(native, /struct DialogGuard/) + ';',
        extractBlock(native, /void require_readable_profile\(/),
        extractBlock(native, /void flush_profile_for_export\(/),
        'void dispatch(const json& req){ const auto op=req.at("op");',
        branch, '}'
    ].join('\n'));
}

if (process.argv[2] === 'generate-backup') generateBackupDispatch(process.argv[3]);
else if (process.argv[2] === 'generate') generate(process.argv[3]);
else replay(process.argv[3]);
