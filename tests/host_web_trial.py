"""Validate a clean local trial. Only the approved no-argument command launches a temporary copy."""
import argparse
from contextlib import closing
import hashlib
import json
import shutil
import sqlite3
import uuid

from host_desktop_lyrics import (Host, ROOT, NULL_OUTPUT, check, isolated_player,
                                make_wav, private_desktop, verify_null_output)
from build_web_trial import trial_folder


def verify(player):
    profile = player / 'profile'
    store = profile / 'smartshuffle'
    web = profile / 'verdant/web'
    assert (player / 'portable_mode_enabled').is_file()
    assert (player / 'foobar2000.exe').read_bytes() == (ROOT / 'test-player/foobar2000.exe').read_bytes()
    assert (store / 'runtime/smartshuffle-analyzer/smartshuffle-analyzer.exe').stat().st_size > 0
    assert not any((profile / path).exists() for path in ('playlists-v2.0', 'library-v2.0', 'metadb.sqlite',
        'smartshuffle/state.json', 'smartshuffle/webview2-cache', 'smartshuffle/personal.json'))
    assert not list(player.rglob('*ssfixture*'))
    dll = (profile / 'user-components-x64/foo_smartshuffle/foo_smartshuffle.dll').read_bytes()
    assert dll == (ROOT / 'build/foo_smartshuffle.dll').read_bytes()
    assert 'capture-fixture'.encode('utf-16le') not in dll
    assert {p.name for p in web.iterdir()} == {'index.html','notices.txt'}
    for name in ('index.html', 'notices.txt'):
        assert (web / name).read_bytes() == (ROOT / 'build/web' / name).read_bytes()
    assert b'capture-fixture' not in (web / 'index.html').read_bytes()
    assert '从第一首歌开始' in (web / 'index.html').read_text(encoding='utf-8')
    entries = (player / 'trial.sha256').read_text(encoding='utf-8').splitlines()
    assert len(entries) == 7
    for line in entries:
        digest, name = line.split('  ', 1)
        path = (player / name).resolve()
        assert path.is_relative_to(player) and hashlib.sha256(path.read_bytes()).hexdigest() == digest, name
    assert not json.loads((store / 'updates.json').read_text())['automatic']
    with closing(sqlite3.connect((profile / 'config.sqlite').as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        assert db.execute('PRAGMA integrity_check').fetchone()==('ok',)
        assert db.execute("SELECT COUNT(*) FROM configStrings WHERE name LIKE 'core.output.%'").fetchone()==(0,)
    check(True, 'portable, fresh profile, default output, production DLL, web document and offline runtime')


def launch(player):
    root = ROOT / 'build'
    with isolated_player(root) as temp, private_desktop() as desktop:
        # The acceptance fixture and silent output are confined to this disposable copy.
        shutil.copytree(player, temp, dirs_exist_ok=True)
        profile = temp / 'profile'
        with closing(sqlite3.connect(profile / 'config.sqlite')) as db, db:
            db.execute("INSERT INTO configStrings VALUES('core.output.mode',?)", ('{'+NULL_OUTPUT+'}',))
        verify_null_output(profile / 'config.sqlite')
        test = profile / 'user-components-x64/foo_ssfixture'
        test.mkdir()
        shutil.copyfile(root / 'foo_ssfixture.dll', test / 'foo_ssfixture.dll')
        sample = temp / ('silent-'+uuid.uuid4().hex+'.wav')
        make_wav(sample)
        host = Host(profile,'full',desktop)
        try:
            host.start()
            check(host.request('outputs')['response']['active_output'].strip('{}').upper()==NULL_OUTPUT,'Null Output')
            state = host.bridge.wait(lambda s: s.get('web_frontend',{}).get('visible') or
                                     s.get('web_frontend',{}).get('error'),timeout=25)
            check(state['web_frontend']['visible'],'opens new frontend without menu or input')
            pi = host.fixture('setup', files=['file://'+str(sample)], name='测试歌单')['playlist']
            track = host.fixture('items',playlist=pi)['items'][0]
            host.request('play',playlist=pi,item=0)
            host.bridge.wait(lambda s: s['now_id']==track and s['web_frontend']['visible'])
            host.request('web_frontend',enabled=False)
            host.bridge.wait(lambda s: not s['web_frontend']['active'] and s['now_id']==track)
            check(True,'silent fixture plays and survives switching back to classic')
        finally:
            host.close()
    check(True,'isolated shutdown')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check-only',action='store_true')
    args = parser.parse_args()
    if not __debug__:
        raise RuntimeError('Assertions required')
    target = trial_folder()
    verify(target)
    if not args.check_only:
        launch(target)
