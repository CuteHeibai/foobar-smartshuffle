"""Capture actual JSplitter GDI frames using only the disposable test-player."""
import argparse
import ctypes
import json
import sqlite3
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
PLAYER = ROOT / 'test-player'
PROFILE = PLAYER / 'profile'
OUT = ROOT / 'build/record-room'
APP = PROFILE / 'verdant/app.js'
SCRIPT = APP.with_name('record-room-host-check.js')
BACKUP = OUT / 'app.original'
RESULT = OUT / 'acceptance.json'


def physical_monitor_size():
    user32 = ctypes.windll.user32
    user32.SetThreadDpiAwarenessContext.argtypes = [ctypes.c_void_p]
    user32.SetThreadDpiAwarenessContext.restype = ctypes.c_void_p
    previous = user32.SetThreadDpiAwarenessContext(-4)
    if not previous:
        raise ctypes.WinError()
    try:
        return {'width': user32.GetSystemMetrics(0), 'height': user32.GetSystemMetrics(1)}
    finally:
        user32.SetThreadDpiAwarenessContext(previous)


def prepare(monitor=None, monitor_pages=False, background=False):
    if BACKUP.exists():
        raise RuntimeError('Previous capture needs --restore before preparation')
    (OUT / 'screens').mkdir(parents=True, exist_ok=True)
    BACKUP.write_bytes(APP.read_bytes())
    RESULT.unlink(missing_ok=True)
    config = 'var RR_OUTPUT=' + json.dumps(str(OUT) + '\\') + ';\n'
    config += 'var RR_ISOLATED=' + json.dumps(OUT.name.startswith('isolated-')) + ';\n'
    config += 'var RR_MONITOR=' + json.dumps(monitor) + ';\n'
    config += 'var RR_MONITOR_PAGES=' + json.dumps(monitor_pages) + ';\n'
    config += 'var RR_BACKGROUND=' + json.dumps(background) + ';\n'
    SCRIPT.write_text(config + (ROOT / 'tests/host_record_room.js').read_text(encoding='utf-8-sig'), encoding='utf-8-sig')
    APP.write_text(BACKUP.read_bytes().decode('utf-8-sig') + "\ninclude('record-room-host-check.js');\n", encoding='utf-8-sig')


def collect(timeout):
    until = time.monotonic() + timeout
    while not RESULT.exists() and time.monotonic() < until:
        time.sleep(.1)
    result = json.loads(RESULT.read_text(encoding='utf-8-sig'))
    assert result['ok'], result
    for capture in result['captures']:
        path = OUT / 'screens' / capture['file']
        assert path.exists() and path.stat().st_size > 1000, path
    if OUT.name.startswith("isolated-"):
        from PIL import Image, ImageChops
        for mode in ("light","dark"):
            frames=[Image.open(OUT/f"{mode}-word-{i}.png").convert("RGB") for i in range(4)]
            first,pause,second=[ImageChops.difference(a,b).getbbox() for a,b in zip(frames,frames[1:])]
            assert first and not pause and second and first[2]<=second[0], (mode,first,pause,second)
            print("PASS",mode,"separate word highlights and unchanged rest",first,second)
    print('PASS', len(result['checks']), 'checks;', len(result['captures']), 'real GDI screenshots:', OUT)


def restore():
    if BACKUP.exists():
        APP.write_bytes(BACKUP.read_bytes())
        BACKUP.unlink()
    SCRIPT.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--isolated', action='store_true')
    parser.add_argument('--prepare-only', action='store_true')
    parser.add_argument('--collect-only', action='store_true')
    parser.add_argument('--restore', action='store_true')
    monitor_mode = parser.add_mutually_exclusive_group()
    monitor_mode.add_argument('--monitor-fullscreen', action='store_true')
    parser.add_argument('--size', help='Override isolated background bitmap dimensions, e.g. 1554x960')
    monitor_mode.add_argument('--monitor-pages', action='store_true')
    parser.add_argument('--background', action='store_true', help='Render at the monitor dimensions in hidden test bitmaps')
    parser.add_argument('--timeout', type=float, default=150)
    args = parser.parse_args()
    global OUT, BACKUP, RESULT, APP, SCRIPT
    monitor = None
    if args.background and not (args.monitor_fullscreen or args.monitor_pages):
        parser.error('--background requires --monitor-fullscreen or --monitor-pages')
    if args.monitor_fullscreen or args.monitor_pages:
        name = 'monitor-pages' if args.monitor_pages else 'monitor-fullscreen'
        OUT = OUT / (name + '-background' if args.background else name)
        BACKUP = OUT / 'app.original'
        RESULT = OUT / 'acceptance.json'
        monitor = physical_monitor_size()
    if args.size:
        if not (args.isolated and args.background and args.monitor_pages):
            parser.error('--size requires --isolated --background --monitor-pages')
        try:
            width, height = map(int, args.size.lower().split('x'))
        except ValueError:
            parser.error('Expected WIDTHxHEIGHT')
        if not (800 <= width <= 4096 and 540 <= height <= 2160):
            parser.error('Unsupported bitmap dimensions')
        monitor = dict(width=width, height=height)
    if args.isolated:
        if not args.background or args.restore or args.collect_only or args.prepare_only:
            parser.error('--isolated is for complete background captures')
        from host_desktop_lyrics import Host, isolated_player, private_desktop, stage, make_wav
        from uuid import uuid4
        build = ROOT / 'build'
        OUT = OUT / ('isolated-' + uuid4().hex)
        BACKUP, RESULT = OUT / 'app.original', OUT / 'acceptance.json'
        print(OUT, flush=True)
        with isolated_player(build) as player, private_desktop() as desktop:
            profile = stage(player, PLAYER, 'full')
            APP = profile / 'verdant/app.js'
            SCRIPT = APP.with_name('record-room-host-check.js')
            prepare(monitor, args.monitor_pages, True)
            media = build / 'fixture-media' / OUT.name
            if media.resolve() != media:
                raise RuntimeError('Unsafe media path')
            media.mkdir(parents=True)
            files = []
            for i in range(24):
                path = media / f'晚风与星光 · 第 {i+1:02} 乐章.wav'
                make_wav(path)
                path.with_suffix('.lrc').write_text('[00:00]<00:00>Across <00:00.50><00:02>the <00:03>water<00:05>\n[00:00]隔着湖面\n[00:08]Lights on the shore\n[00:08]岸边的灯火\n[00:16]Under the moon\n[00:16]月光下', encoding='utf-8')
                files.append('file://' + str(path))
            host = Host(profile, 'full', desktop)
            try:
                host.start()
                host.configure(experimental_lyrics=True)
                host.fixture('setup', files=files, name='Mode acceptance 春日音乐会 · 现场录音与返场曲目')
                counts = host.request('listening_stats', **{'from': '2000-01-01', 'to': '2099-12-31',
                                    'order': 'plays', 'ascending': True, 'limit': 50})['response']['stats']
                assert counts['total'] >= len(files), counts['total']
                (OUT / 'ready').touch()
                collect(args.timeout)
            finally:
                host.close()
        return
    if args.restore:
        restore()
        return
    if args.collect_only:
        collect(args.timeout)
        return
    # Refuse to attach to an already running instance, including the everyday player.
    running = subprocess.check_output(['powershell', '-NoProfile', '-Command', "Get-Process foobar2000 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id; exit 0"], text=True)
    if running.strip():
        raise RuntimeError('Close existing foobar processes before isolated capture: ' + running.strip())
    with sqlite3.connect((PROFILE / 'config.sqlite').resolve().as_uri() + '?mode=ro', uri=True) as database:
        output = database.execute("SELECT value FROM configStrings WHERE name='core.output.mode'").fetchone()
        assert output and output[0].strip('{}').upper() == 'EEEB07DE-C2C8-44C2-985C-C85856D96DA1', 'Disposable null output required'
    prepare(monitor, args.monitor_pages, args.background)
    if args.prepare_only:
        print('Prepared', SCRIPT)
        return
    process = None
    try:
        startup = subprocess.STARTUPINFO()
        startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        startup.wShowWindow = 0
        process = subprocess.Popen([str(PLAYER / 'foobar2000.exe')], startupinfo=startup)
        sys.path.insert(0, str(ROOT / 'scripts'))
        from bridge import Bridge
        bridge = Bridge(PROFILE)
        bridge.wait(lambda state: state.get('pid') == process.pid)
        reply = bridge.request('listening_stats', **{'from': '2000-01-01', 'to': '2099-12-31', 'offset': 0, 'limit': 20})
        assert reply.get('response', {}).get('stats') is not None, reply
        (OUT / 'native-stats.json').write_text(json.dumps(reply, ensure_ascii=False, indent=2), encoding='utf-8')
        collect(args.timeout)
    finally:
        if process is not None and process.poll() is None:
            subprocess.run([str(PLAYER / 'foobar2000.exe'), '/exit'], check=True)
            process.wait(timeout=20)
        restore()


if __name__ == '__main__':
    main()
