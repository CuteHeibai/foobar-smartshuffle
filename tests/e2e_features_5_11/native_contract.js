'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const repo = path.resolve(__dirname, '../..');
const srcDir = path.join(repo, 'src');
const dllPath = path.join(repo, 'build/foo_smartshuffle.dll');
const nativeCppPath = path.join(srcDir, 'native.cpp');
const buildPs1Path = path.join(repo, 'scripts/build.ps1');
const vcxprojPath = path.join(repo, 'foo_smartshuffle.vcxproj');
const verdantRoot = path.join(repo, 'theme/verdant');

const dispatchSignature = /void dispatch\(const json& req,const fs::path& replyFile,json& response\)/;
const cases = [];
const test = (tier, feature, name, run) => cases.push({ tier, feature, name, run });

function readUtf8(file) {
    assert.ok(fs.existsSync(file), 'missing file: ' + path.relative(repo, file));
    return fs.readFileSync(file, 'utf8');
}

function readDllBuffer() {
    assert.ok(fs.existsSync(dllPath), 'missing compiled DLL: build/foo_smartshuffle.dll');
    return fs.readFileSync(dllPath);
}

function dllContains(buf, marker) {
    return buf.includes(Buffer.from(marker, 'ascii'));
}

function extractBlock(source, startRegex) {
    const match = startRegex.exec(source);
    assert.ok(match, 'cannot locate block matching ' + startRegex);
    let idx = source.indexOf('{', match.index);
    assert.ok(idx >= 0, 'expected opening brace for ' + startRegex);
    let depth = 0;
    let inStr = false;
    let quote = '';
    let escape = false;
    let inLineComment = false;
    let inBlockComment = false;
    for (let i = idx; i < source.length; ++i) {
        const ch = source[i];
        const next = source[i + 1] || '';
        if (inLineComment) {
            if (ch === '\n') inLineComment = false;
            continue;
        }
        if (inBlockComment) {
            if (ch === '*' && next === '/') { inBlockComment = false; ++i; }
            continue;
        }
        if (inStr) {
            if (escape) { escape = false; continue; }
            if (ch === '\\') { escape = true; continue; }
            if (ch === quote) inStr = false;
            continue;
        }
        if (ch === '/' && next === '/') { inLineComment = true; ++i; continue; }
        if (ch === '/' && next === '*') { inBlockComment = true; ++i; continue; }
        if (ch === '"' || ch === "'") { inStr = true; quote = ch; continue; }
        if (ch === '{') ++depth;
        else if (ch === '}') {
            --depth;
            if (depth === 0) return source.slice(match.index, i + 1);
        }
    }
    assert.fail('unterminated block for ' + startRegex);
}

function listFilesRecursive(dir, ext) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...listFilesRecursive(full, ext));
        else if (!ext || entry.name.endsWith(ext)) out.push(full);
    }
    return out;
}

// ============================================================================
// Tier 1: M4 DLL markers, Bridge op routing, Menu 12..14, and build alignment
// ============================================================================

test(1, 5, 'native Menu preserves 0..11 and adds global commands 12..14 (fav, later, strategy)', () => {
    const native = readUtf8(nativeCppPath);
    const menu = extractBlock(native, /class\s+Menu\s*:\s*public\s+mainmenu_commands/);
    const countMatch = /get_command_count\s*\(\)\s*override\s*\{\s*return\s*(\d+)\s*;/.exec(menu);
    assert.ok(countMatch, 'Menu::get_command_count() not found');
    const count = Number(countMatch[1]);
    assert.ok(count >= 15, 'expected Menu::get_command_count() >= 15 (0..14), got ' + count);
    assert.match(menu, /0x35f6ca00\s*\+\s*i/, 'Menu::get_command must preserve 0x35f6ca00+i GUID mapping');
    assert.match(menu, /favorites/, 'Menu 12..14 must wire favorites toggle');
    assert.match(menu, /later/, 'Menu 12..14 must wire listen-later toggle');
    assert.match(menu, /shuffleStrategy|shuffle_strategy/, 'Menu 12..14 must wire shuffle strategy toggle');
});

test(1, 5, 'native dispatch routes open_shortcuts to guid_keyboard_shortcuts and DLL embeds marker', () => {
    const native = readUtf8(nativeCppPath);
    const dispatch = extractBlock(native, dispatchSignature);
    assert.match(dispatch, /["']open_shortcuts["']/, 'dispatch() must handle op=="open_shortcuts"');
    assert.match(dispatch, /guid_keyboard_shortcuts/, 'open_shortcuts must open preferences_page::guid_keyboard_shortcuts');
    assert.match(dispatch, /show_preferences/, 'open_shortcuts must call ui_control::get()->show_preferences');
    const dll = readDllBuffer();
    assert.ok(dllContains(dll, 'open_shortcuts'), 'build/foo_smartshuffle.dll missing "open_shortcuts"');
});

test(1, 6, 'src/mini_player.hpp exists, native dispatches mini_player, and DLL embeds marker', () => {
    const miniHeader = path.join(srcDir, 'mini_player.hpp');
    assert.ok(fs.existsSync(miniHeader), 'missing src/mini_player.hpp');
    const native = readUtf8(nativeCppPath);
    assert.match(native, /#include\s+"mini_player\.hpp"/, 'src/native.cpp must include mini_player.hpp');
    const dispatch = extractBlock(native, dispatchSignature);
    assert.match(dispatch, /["']mini_player["']/, 'dispatch() must handle op=="mini_player"');
    const snapshot = extractBlock(native, /json\s+snapshot\s*\(\s*\)/);
    assert.match(snapshot, /["']mini_player["']/, 'snapshot() must expose mini_player state');
    const dll = readDllBuffer();
    assert.ok(dllContains(dll, 'mini_player'), 'build/foo_smartshuffle.dll missing "mini_player"');
});

test(1, 7, 'native dispatches library_duplicates and DLL embeds merge_by_track & library_duplicates', () => {
    const native = readUtf8(nativeCppPath);
    assert.match(native, /#include\s+"stats_analytics\.hpp"/, 'src/native.cpp must include stats_analytics.hpp');
    const dispatch = extractBlock(native, dispatchSignature);
    assert.match(dispatch, /["']library_duplicates["']/, 'dispatch() must handle op=="library_duplicates"');
    assert.match(native, /find_duplicate_groups/, 'library_duplicates must invoke ss::find_duplicate_groups');
    assert.match(native, /duplicate_report_json/, 'library_duplicates must serialize with ss::duplicate_report_json');
    const dll = readDllBuffer();
    assert.ok(dllContains(dll, 'merge_by_track'), 'build/foo_smartshuffle.dll missing "merge_by_track"');
    assert.ok(dllContains(dll, 'library_duplicates'), 'build/foo_smartshuffle.dll missing "library_duplicates"');
});

test(1, 9, 'native wires update_tags & update_cover and DLL embeds both op markers', () => {
    const native = readUtf8(nativeCppPath);
    assert.match(native, /#include\s+"tag_cover_editor\.hpp"/, 'src/native.cpp must include tag_cover_editor.hpp');
    const dispatch = extractBlock(native, dispatchSignature);
    assert.match(dispatch, /["']update_tags["']/, 'dispatch() must handle op=="update_tags"');
    assert.match(dispatch, /["']update_cover["']/, 'dispatch() must handle op=="update_cover"');
    assert.match(native, /begin_update_tags_async/, 'update_tags must invoke begin_update_tags_async');
    const start = extractBlock(native, /void start_cover_edit\(/);
    const worker = start.slice(start.indexOf('metadata->enqueue_cover_edit'));
    assert.match(worker, /validate_sdk_editable_track[\s\S]+validate_and_read_cover_image[\s\S]+write_embedded_cover/);
    assert.doesNotMatch(start, /quiesce_metadata|load_info_async|dispatch_refresh/);
    const finish = extractBlock(native, /void pump_cover_edit\(/);
    assert.match(finish, /future_status::ready[\s\S]+refresh_cover_metadata[\s\S]+finish_deferred/);
    const dll = readDllBuffer();
    assert.ok(dllContains(dll, 'update_tags'), 'build/foo_smartshuffle.dll missing "update_tags"');
    assert.ok(dllContains(dll, 'update_cover'), 'build/foo_smartshuffle.dll missing "update_cover"');
});

test(2, 9, 'uncached tag submission leaves file reads and metadata mutation to the SDK writer', () => {
    const editor = readUtf8(path.join(srcDir, 'tag_cover_editor.hpp'));
    const submit = extractBlock(editor, /inline void begin_update_tags_async\(/);
    assert.doesNotMatch(submit, /get_(?:full_)?info(?:_ref)?\s*\(|file_info_impl|update_info_async_simple/);
    assert.match(submit, /update_info_async\(/);
    const filter = extractBlock(editor, /class TagEditFilter\s*:\s*public file_info_filter/);
    assert.match(filter, /apply_filter[\s\S]+meta_remove_field[\s\S]+meta_set[\s\S]+return true/);
});

test(1, 10, 'native wires dsp_state & dsp_update, exposes snapshot dsp, and DLL embeds markers', () => {
    const native = readUtf8(nativeCppPath);
    assert.match(native, /#include\s+"dsp_panel\.hpp"/, 'src/native.cpp must include dsp_panel.hpp');
    const dispatch = extractBlock(native, dispatchSignature);
    assert.match(dispatch, /["']dsp_state["']/, 'dispatch() must handle op=="dsp_state"');
    assert.match(dispatch, /["']dsp_update["']/, 'dispatch() must handle op=="dsp_update"');
    assert.match(native, /query_state/, 'dsp_state must invoke dsp_panel::query_state');
    assert.match(native, /apply_update/, 'dsp_update must invoke dsp_panel::apply_update');
    const snapshot = extractBlock(native, /json\s+snapshot\s*\(\s*\)/);
    assert.match(snapshot, /["']dsp["']/, 'snapshot() must expose dsp state');
    const dll = readDllBuffer();
    assert.ok(dllContains(dll, 'dsp_state'), 'build/foo_smartshuffle.dll missing "dsp_state"');
    assert.ok(dllContains(dll, 'dsp_update'), 'build/foo_smartshuffle.dll missing "dsp_update"');
});

test(1, 11, 'native wires backup_export & backup_import, exposes snapshot backup, and DLL embeds markers', () => {
    const native = readUtf8(nativeCppPath);
    assert.match(native, /#include\s+"backup_manager\.hpp"/, 'src/native.cpp must include backup_manager.hpp');
    const dispatch = extractBlock(native, dispatchSignature);
    assert.match(dispatch, /["']backup_export["']/, 'dispatch() must handle op=="backup_export"');
    assert.match(dispatch, /["']backup_import["']/, 'dispatch() must handle op=="backup_import"');
    assert.match(native, /export_backup/, 'backup_export must invoke backup::export_backup');
    assert.match(native, /import_backup/, 'backup_import must invoke backup::import_backup');
    const snapshot = extractBlock(native, /json\s+snapshot\s*\(\s*\)/);
    assert.match(snapshot, /["']backup["']/, 'snapshot() must expose backup metadata');
    const dll = readDllBuffer();
    assert.ok(dllContains(dll, 'backup_export'), 'build/foo_smartshuffle.dll missing "backup_export"');
    assert.ok(dllContains(dll, 'backup_import'), 'build/foo_smartshuffle.dll missing "backup_import"');
});

test(1, [5, 6, 7, 8, 9, 10, 11], 'scripts/build.ps1 -TestsOnly registers M1-M4 C++ unit test targets', () => {
    const buildPs1 = readUtf8(buildPs1Path);
    for (const target of ['stats_analytics_tests.cpp', 'tag_cover_tests.cpp', 'dsp_backup_tests.cpp', 'mini_player_tests.cpp']) {
        assert.ok(buildPs1.includes(target), 'scripts/build.ps1 missing -TestsOnly target ' + target);
        assert.ok(fs.existsSync(path.join(repo, 'tests', target)), 'missing test file tests/' + target);
    }
});

// ============================================================================
// Tier 2: Error-branch, cancellation, safety & graceful degradation wiring
// ============================================================================

test(2, 5, 'native Menu 12..14 & open_shortcuts guard missing engine/target and ui_control', () => {
    const native = readUtf8(nativeCppPath);
    const menu = extractBlock(native, /class\s+Menu\s*:\s*public\s+mainmenu_commands/);
    assert.match(menu, /get_display[\s\S]*flag_disabled/, 'Menu::get_display must disable unavailable commands');
    assert.match(menu, /resumeReady|lastTrack|nowId/, 'Menu 12..13 must handle cold-start resume target safely');
    const dispatch = extractBlock(native, dispatchSignature);
    assert.match(dispatch, /open_shortcuts[\s\S]{0,600}ui_control/, 'open_shortcuts must access ui_control safely');
});

test(2, 9, 'native update_tags & update_cover validate track/image and handle browse cancellation', () => {
    const native = readUtf8(nativeCppPath);
    assert.match(native, /validate_sdk_editable_track/, 'update_tags/update_cover must call validate_sdk_editable_track');
    assert.match(native, /validate_and_normalize_tags/, 'update_tags must call validate_and_normalize_tags');
    assert.match(native, /browse_cover_image_dialog/, 'update_cover must call browse_cover_image_dialog');
    assert.match(native, /validate_and_read_cover_image/, 'update_cover must call validate_and_read_cover_image');
    assert.match(native, /["']cancelled["']/, 'update_cover must report { ok: true, cancelled: true } on dialog cancel');
});

test(2, 10, 'native dsp_state & snapshot()["dsp"] gracefully degrade when DSP manager unavailable', () => {
    const native = readUtf8(nativeCppPath);
    const snapshot = extractBlock(native, /json\s+snapshot\s*\(\s*\)/);
    assert.match(snapshot, /dsp/, 'snapshot() must populate dsp status');
    assert.match(native, /query_state\s*\(\s*\)/, 'native.cpp must query dsp_panel::query_state()');
    const dispatch = extractBlock(native, dispatchSignature);
    assert.match(dispatch, /dsp_update[\s\S]{0,600}apply_update/, 'dispatch() must route dsp_update through apply_update');
});

test(2, 11, 'native backup wiring flushes before export, handles cancel, and runs crash recovery on init', () => {
    const native = readUtf8(nativeCppPath);
    assert.match(native, /recover_interrupted_restore/, 'Engine init must call backup::recover_interrupted_restore before loading profile');
    assert.match(native, /save_personal\s*\(\s*true\s*\)/, 'backup_export must force-flush personal.json before export');
    const backup = extractBlock(native, /else if\s*\(op=="backup_export"\|\|op=="backup_import"\)/);
    assert.match(backup, /exporting\s*=\s*op\s*==\s*"backup_export"/);
    assert.match(backup, /backup_dialog\(exporting\)/);
    const picker = extractBlock(native, /backup_dialog\(bool exporting\)/);
    assert.match(picker, /exporting\s*\?\s*GetSaveFileNameW\([^)]*\)\s*:\s*GetOpenFileNameW\(/);
    assert.match(backup, /!selected\)\s*\{\s*response\["cancelled"\]\s*=\s*true;\s*return/);
    assert.match(native, /catch\s*\(const std::exception& e\)\s*\{\s*storeReady\s*=\s*false/, 'failed startup store load must protect the original');
    const save = extractBlock(native, /void\s+save\(bool strict=false\)/);
    assert.match(save, /if\(profileBlocked\|\|!storeReady\)\s*return;[\s\S]*writejson/, 'every normal store save must honor its startup read failure');
    const exporting = extractBlock(backup, /if\(exporting\)/);
    assert.match(exporting, /flush_profile_for_export\(\);[\s\S]*export_profile_backup/);
    const flush = extractBlock(native, /void flush_profile_for_export\(\)/);
    const guard = extractBlock(native, /void require_readable_profile\(\)/);
    assert.match(guard, /if\(profileBlocked\|\|!storeReady\|\|!personalReady\)throw/);
    assert.match(flush, /require_readable_profile\(\);[\s\S]*save_personal\(true\);[\s\S]*save\(true\)/,
        'export must flush both readable documents');
    const prepare = extractBlock(backup, /\[&\]\s*\{/);
    assert.match(prepare, /finish_personal_write\(true\);\s*if\(mode=="overwrite"\)return json::object\(\);\s*require_readable_profile\(\);/,
        'drain existing writers in both modes and allow only overwrite to bypass damaged documents');
    assert.match(prepare, /accrue\(false\);[\s\S]*personal\.dump\(\)[\s\S]*store_document\(\)/,
        'merge must capture pending personal data and settings');
    assert.doesNotMatch(prepare, /\b(?:save|save_personal|writejson|flush_profile_for_export)\(/);
    assert.match(backup, /personal\.load[\s\S]*load_store[\s\S]*personalReady\s*=\s*true[\s\S]*storeReady\s*=\s*true[\s\S]*reload_after_restore\(\)[\s\S]*profileBlocked\s*=\s*false/);
});

// ============================================================================
// Tier 3: Pairwise / cross-feature native wiring contracts
// ============================================================================

test(3, [5, 6], 'snapshot() exposes cold-start resume_favorite/resume_later alongside mini_player state', () => {
    const native = readUtf8(nativeCppPath);
    const snapshot = extractBlock(native, /json\s+snapshot\s*\(\s*\)/);
    assert.match(snapshot, /resume_favorite/, 'snapshot() must include resume_favorite for cold-start track');
    assert.match(snapshot, /resume_later/, 'snapshot() must include resume_later for cold-start track');
    assert.match(snapshot, /mini_player/, 'snapshot() must include mini_player state');
});

test(3, [7, 8], 'stats_query forwards merge_by_track to ss::listening_stats', () => {
    const native = readUtf8(nativeCppPath);
    const statsQuery = extractBlock(native, /json\s+stats_query\s*\(\s*const\s+json\s*&\s*\w+\s*\)/);
    assert.match(statsQuery, /merge_by_track/, 'stats_query must read req["merge_by_track"]');
    assert.match(statsQuery, /listening_stats\s*\([\s\S]*merge_by_track|mergeByTrack/,
        'stats_query must pass merge_by_track into ss::listening_stats');
});

test(3, [9, 5, 6], 'update_tags & update_cover refresh Engine track/lastTrack state and publish()', () => {
    const native = readUtf8(nativeCppPath);
    assert.match(native, /updated_track_id/, 'update_tags/update_cover must emit updated_track_id');
    assert.match(native, /lastTrack/, 'tag/cover completion must refresh lastTrack for bar/mini UI');
    assert.match(native, /publish\s*\(\s*\)/, 'tag/cover completion must publish state.json');
});

test(3, [11, 5, 8], 'backup_import reloads in-memory Engine personal/store state and publishes snapshot', () => {
    const native = readUtf8(nativeCppPath);
    const dispatch = extractBlock(native, dispatchSignature);
    const backup = extractBlock(dispatch, /else if\(op=="backup_export"\|\|op=="backup_import"\)/);
    assert.match(backup, /response=native_ss::backup::import_backup[\s\S]*personal\.load\(document,epoch\(\)\);[\s\S]*load_store\(readjson\(root\/L"store\.json",true\),false\);/,
        'backup_import must reload both committed documents in memory');
    assert.match(backup, /reload_after_restore\(\);[\s\S]*lastRestoreAt=response\.at\("restored_at"\);[\s\S]*save\(true\);publish\(\);/,
        'backup_import must persist the restore status and publish after reloading');
});

// ============================================================================
// Tier 4: Full-component DLL freshness & Verdant packaging gate
// ============================================================================

test(4, [5, 6, 7, 8, 9, 10, 11], 'build/foo_smartshuffle.dll is newer than all src/*.cpp|hpp and vcxproj is aligned', () => {
    assert.ok(fs.existsSync(dllPath), 'missing build/foo_smartshuffle.dll');
    const dllMtime = fs.statSync(dllPath).mtimeMs;
    const srcFiles = listFilesRecursive(srcDir).filter(f => /\.(cpp|hpp|h)$/i.test(f));
    const stale = srcFiles
        .filter(f => fs.statSync(f).mtimeMs > dllMtime + 500)
        .map(f => path.relative(repo, f));
    assert.equal(stale.length, 0, 'DLL is stale compared to: ' + stale.join(', '));
    const vcxproj = readUtf8(vcxprojPath);
    assert.match(vcxproj, /native\.cpp/, 'foo_smartshuffle.vcxproj missing native.cpp');
});

test(4, [5, 6, 7, 8, 9, 10, 11], 'theme/verdant/main.js includes toast.js & mini_player.js before app.js and all JS parse cleanly', () => {
    const mainJs = readUtf8(path.join(verdantRoot, 'main.js'));
    const toastIdx = mainJs.indexOf("include('ui/toast.js')");
    const miniIdx = mainJs.indexOf("include('views/mini_player.js')");
    const appIdx = mainJs.indexOf("include('app.js')");
    assert.ok(toastIdx >= 0, "theme/verdant/main.js missing include('ui/toast.js')");
    assert.ok(miniIdx >= 0, "theme/verdant/main.js missing include('views/mini_player.js')");
    assert.ok(appIdx > toastIdx && appIdx > miniIdx, 'app.js must be included after toast.js and mini_player.js');
    for (const file of ['ui/toast.js', 'views/mini_player.js']) {
        const full = path.join(verdantRoot, file);
        assert.ok(fs.existsSync(full), 'missing theme/verdant/' + file);
    }
    const allJs = listFilesRecursive(verdantRoot, '.js');
    for (const file of allJs) {
        const bytes = fs.readFileSync(file);
        assert.ok(bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF,
            'missing UTF-8 BOM: ' + path.relative(repo, file));
        new vm.Script(bytes.subarray(3).toString('utf8'), { filename: path.relative(repo, file) });
    }
});

test(2, 5, 'v1 optional scoring signals default independently of appearance and layout', () => {
    const body = extractBlock(readUtf8(nativeCppPath), /void load_store\(/);
    assert.match(body, /!signals->is_object\(\)\)return true/);
    assert.match(body, /signal_enabled\("favorites"\)/);
    assert.match(body, /signal_enabled\("listening"\)/);
    assert.match(body, /themeAppearance=j.value\("appearance"/);
    assert.match(body, /uiLayoutReset=j.value\("layout_reset"/);
});

test(2, 5, 'a favorite mutation invalidates both rendered and in-flight preview orders', () => {
    const native = readUtf8(nativeCppPath);
    const set = extractBlock(native, /else if\(op=="personal_set"\)/);
    assert.match(set, /if\(kind=="favorites"\)\s*\{\s*refresh_track_signals\(\);\s*invalidate\(\);/);
    const invalidate = extractBlock(native, /void invalidate\(\)/);
    assert.match(invalidate, /\+\+revision/);
    assert.match(invalidate, /preview->token.clear\(\);previewDirty=true/);
    assert.match(extractBlock(native, /void pump_preview\(\)/), /result.revision==revision/);
});

test(2, 5, 'shortcut discovery queries both scopes independently and preserves the v1 key', () => {
    const body = extractBlock(readUtf8(nativeCppPath), /json shortcut_list\(\)\s*\{/);
    assert.match(body, /global_key/);
    assert.match(body, /local_key/);
    assert.match(body, /"key"/);
    assert.doesNotMatch(body, /if\s*\(\s*!manager->get_key_description_for_action/);
});

test(2, 6, 'play_match tries the saved playlist and exact subsong before building the fallback', () => {
    const body = extractBlock(readUtf8(nativeCppPath), /else if\(op=="play_match"\)/);
    const helper = extractBlock(readUtf8(nativeCppPath), /void play_matched_list\(/);
    assert.ok(helper.includes('find_or_create_playlist("__verdant_np__")'));
    const fallback = body.indexOf('play_matched_list(list,');
    assert.ok(fallback >= 0);
    const beforeFallback = body.slice(0, fallback);
    assert.match(beforeFallback, /"source_guid"/);
    assert.match(beforeFallback, /playlist_find_item/);
    assert.match(beforeFallback, /"seek_seconds"/);
});

test(2, 6, 'idle cleanup retains the selected All Songs playlist and its round', () => {
    const body = extractBlock(readUtf8(nativeCppPath), /void cleanup_temporary_playlists\(\)/);
    const beforeRemoval = body.slice(0, body.indexOf('pm->remove_playlist(i)'));
    assert.match(beforeRemoval, /if\s*\(\s*route\s*&&\s*guid\s*==\s*source\s*\)\s*continue;/);
});

test(2, 7, 'duplicate metadata lookup, grouping and report creation execute on a worker', () => {
    const native = readUtf8(nativeCppPath);
    const scan = extractBlock(native, /(?:json|void) (?:start_)?library_duplicates\(/);
    assert.match(scan, /std::launch::async[\s\S]+get_info_ref[\s\S]+duplicate_report_json\(ss::find_duplicate_groups/);
    const worker = scan.slice(scan.indexOf('std::launch::async'));
    assert.doesNotMatch(worker, /playlist_manager|playback_control|library_manager|personal\.history/);
});

function run(tier) {
    assert.ok(['All', '1', '2', '3', '4'].includes(tier), 'expected tier 1, 2, 3, 4 or All');
    let passed = 0;
    let failed = 0;
    for (const entry of cases) {
        if (tier !== 'All' && tier !== String(entry.tier)) continue;
        const features = [].concat(entry.feature).map(f => 'F' + f).join('+');
        const name = features + ' [contract] ' + entry.name;
        try {
            entry.run();
            console.log('PASS ' + name);
            ++passed;
        } catch (error) {
            console.error('FAIL ' + name + ' | ' + error.message);
            ++failed;
        }
    }
    console.log('CONTRACT SUMMARY ' + passed + ' passed, ' + failed + ' failed');
    process.exitCode = failed ? 1 : 0;
}

if (require.main === module) run(process.argv[2] || 'All');
module.exports = { extractBlock, dispatchSignature };
