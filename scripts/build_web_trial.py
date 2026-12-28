"""Prepare a private, local-only portable player from the repository's test seed. Never launch or publish it."""
from contextlib import closing
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
import shutil
import sqlite3

from install import select_interface

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / 'build'
SEED = ROOT / 'test-player'
VERSION = re.search(r'#define SS_VERSION "([0-9.]+)"', (ROOT / 'src/version.hpp').read_text()).group(1)
PREFIX = 'SmartShuffle-' + VERSION + '-UI-Test-'


def trial_folder():
    candidates = sorted(path for path in BUILD.glob(PREFIX+'*') if
                        re.fullmatch(re.escape(PREFIX)+r'\d{8}-\d{6}', path.name) and
                        path == path.resolve() and (path / 'trial.sha256').is_file())
    if not candidates:
        raise FileNotFoundError('Build a fresh trial first')
    return candidates[-1]


def new_profile(profile):
    # Only bootstrap the portable host's schema. No audio devices, libraries or user paths are imported.
    database = profile / 'config.sqlite'
    with closing(sqlite3.connect(database)) as db, db:
        for table, kind in (('config','INTEGER'),('configInts','INTEGER'),('configStrings','TEXT'),
                            ('configBlobs','BLOB'),('configReals','REAL')):
            db.execute(f'CREATE TABLE {table} (name TEXT UNIQUE PRIMARY KEY NOT NULL, value {kind})')
        db.executemany('INSERT INTO config VALUES(?,?)',[('version',1),('version2',3)])
        db.execute("INSERT INTO configInts VALUES('core.configVersion',2000)")
    select_interface(database)
    store = profile / 'smartshuffle'
    store.mkdir()
    for name, value in {
        'installation': {'edition':'full'}, 'updates': {'automatic':False},
        'store': {'version':1,'enabled':True,'appearance':'light',
                  'global_hotkeys':{'enabled':False,'bindings':{}},
                  'desktop_lyrics':{'online_lyrics':False,'auto_search_eslyric':False,'align_lyrics':False}}
    }.items():
        (store / (name+'.json')).write_text(json.dumps(value),encoding='utf-8')


def create():
    runtime = BUILD / 'web-trial-tools/runtime/smartshuffle-analyzer'
    if not (runtime / 'smartshuffle-analyzer.exe').is_file():
        runtime = BUILD / 'analyzer/smartshuffle-analyzer'
    if not (SEED / 'portable_mode_enabled').is_file() or not (runtime / 'smartshuffle-analyzer.exe').is_file():
        raise FileNotFoundError('Portable test-player and built analyzer required')
    for item in ('foo_smartshuffle.dll','web/index.html','web/notices.txt'):
        if not (BUILD / item).is_file():
            raise FileNotFoundError(item)
    if 'capture-fixture'.encode('utf-16le') in (BUILD / 'foo_smartshuffle.dll').read_bytes():
        raise ValueError('A production build is required')
    player = BUILD / (PREFIX + datetime.now().strftime('%Y%m%d-%H%M%S'))
    if player != player.resolve():
        raise ValueError('Unexpected trial location')
    player.mkdir()
    print(player, flush=True)
    profile = player / 'profile'
    config = profile / 'configuration'
    config.mkdir(parents=True)
    (profile / 'lyrics').mkdir()
    new_profile(profile)
    (player / 'portable_mode_enabled').touch()
    for file in [SEED / 'foobar2000.exe', *SEED.glob('*.dll')]:
        shutil.copyfile(file,player / file.name)
    for name in ('components','runtime','doc','icons','themes','Equalizer Presets'):
        if (SEED / name).is_dir():
            shutil.copytree(SEED / name,player / name)
    components = profile / 'user-components-x64'
    for name in ('foo_ui_columns','foo_ui_wizard','foo_uie_jsplitter'):
        shutil.copytree(SEED / 'profile/user-components-x64' / name,components / name,
                        ignore=shutil.ignore_patterns('*.old','*.log','*.bak'))
    shutil.copyfile(ROOT / 'theme/columns-ui-layout.cfg',config / 'foo_ui_columns.dll.cfg')
    (components / 'foo_smartshuffle').mkdir()
    shutil.copyfile(BUILD / 'foo_smartshuffle.dll',components / 'foo_smartshuffle/foo_smartshuffle.dll')
    store = profile / 'smartshuffle'
    shutil.copytree(ROOT / 'assets/fonts',store / 'fonts')
    shutil.copytree(runtime,store / 'runtime/smartshuffle-analyzer')
    theme = profile / 'verdant'
    shutil.copytree(ROOT / 'theme/verdant',theme)
    web = theme / 'web'
    web.mkdir()
    for name in ('index.html','notices.txt'):
        shutil.copyfile(BUILD / 'web' / name,web / name)
    # Retain startup on hosts without utils.IsFile.
    app = theme / 'app.js'
    with app.open('a',encoding='utf-8',newline='\n') as out:
        out.write("\nif(!ssWebOnly){ssWebOnly=true;ssSend('web_frontend',{enabled:true,top:ssWebTitleHeight(),reduce:!ssAnimEnabled()});}\n")
    shutil.copytree(ROOT / 'licenses',player / 'licenses')
    for name in ('LICENSE','THIRD-PARTY-NOTICES.md'):
        shutil.copyfile(ROOT / name,player / name)
    (player / '使用说明.txt').write_text(
        f'SmartShuffle {VERSION} · 新界面本机测试版\n\n'
        '双击本目录下的 foobar2000.exe，启动独立便携副本。请保留整个目录。\n'
        '首次打开没有歌曲。点「前往添加音乐」，在「文件」菜单添加歌曲或文件夹。\n'
        'Ctrl＋K 搜索，双击歌曲播放。点首页大封面或顶部播放条的封面打开歌词。首页「接下来」和曲库「待播队列」都能查看后续曲目。\n'
        '歌单和设置保存在本目录的 profile 内。使用播放器默认输出，自动更新和全局快捷键默认关闭。\n'
        '本副本使用本机已有的 foobar2000 和第三方组件，仅供本机试用，请勿分发。\n',encoding='utf-8-sig')
    files = [player / 'foobar2000.exe',components / 'foo_smartshuffle/foo_smartshuffle.dll',
             config / 'foo_ui_columns.dll.cfg', app, web / 'index.html', web / 'notices.txt',
             store / 'runtime/smartshuffle-analyzer/smartshuffle-analyzer.exe']
    (player / 'trial.sha256').write_text(''.join(
        hashlib.sha256(file.read_bytes()).hexdigest()+'  '+file.relative_to(player).as_posix()+'\n'
        for file in files), encoding='utf-8')


if __name__ == '__main__':
    create()
