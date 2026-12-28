"""Check the local daily build. Only the explicitly approved command may launch the isolated hosts."""
import argparse
import base64
from contextlib import closing
import hashlib
import json
from pathlib import Path
import shutil
import sqlite3
import time
import uuid

from host_desktop_lyrics import (Host, ROOT, NULL_OUTPUT, check, isolated_player, make_wav,
                                 private_desktop, verify_null_output, write_json)

DAILY = Path(r'C:\Program Files\foobar2000')
BUILD = ROOT / 'build'
DLL = Path('user-components-x64/foo_smartshuffle/foo_smartshuffle.dll')
WEB = Path('verdant/web')
CAPTURE = BUILD / 'web-test/foo_smartshuffle.dll'
TEST_NAME = '静音验收'
AUTO = b"\nif(!ssWebOnly){ssWebOnly=true;ssSend('web_frontend',{enabled:true,top:ssWebTitleHeight(),reduce:!ssAnimEnabled()});}\n"


def digest(path):
    with path.open('rb') as src:
        return hashlib.file_digest(src,'sha256').hexdigest()


def verify():
    p = DAILY/'profile'
    assert DAILY.resolve()==DAILY and p.resolve()==p and (DAILY/'portable_mode_enabled').is_file()
    assert (p/'smartshuffle/installation.json').is_file()
    assert not (p/'user-components-x64/foo_ssfixture').exists()
    assert digest(p/DLL)==digest(BUILD/'foo_smartshuffle.dll')
    assert 'capture-fixture'.encode('utf-16le') not in (p/DLL).read_bytes()
    assert 'capture-fixture'.encode('utf-16le') in CAPTURE.read_bytes()
    assert CAPTURE.stat().st_mtime >= (BUILD/'foo_smartshuffle.dll').stat().st_mtime
    for file in ('index.html','notices.txt'):
        assert digest(p/WEB/file)==digest(BUILD/'web'/file)
    html = (p/WEB/'index.html').read_text('utf-8')
    for text in ('capture-fixture','fixtureMotion','resize-fixture','windowLights','包含优先待播'):
        assert text not in html
    script = html.split('<script>',1)[1].split('</script>',1)[0]
    assert 'sha256-'+base64.b64encode(hashlib.sha256(script.encode()).digest()).decode() in html
    assert html.count('data:font/woff2;base64,')==3
    for src in (ROOT/'theme/verdant').rglob('*'):
        if not src.is_file():
            continue
        dst = p/'verdant'/src.relative_to(ROOT/'theme/verdant')
        assert dst.read_bytes()==src.read_bytes()+(AUTO if dst.name=='app.js' else b''),dst.name
    check(True, 'installed production DLL, local fonts, script digest, complete theme and startup command')


def copy_profile(player, visual):
    assert player.resolve()==BUILD/'isolated-acceptance-player' and not any(player.iterdir())
    data = DAILY/'profile'
    for file in [DAILY/'foobar2000.exe', *DAILY.glob('*.dll')]:
        shutil.copyfile(file,player/file.name)
    (player/'portable_mode_enabled').touch()
    for name in ('components','runtime'):
        shutil.copytree(DAILY/name,player/name)
    p = player/'profile'
    (p/'configuration').mkdir(parents=True)
    (p/'lyrics').mkdir()
    for name in ('foo_ui_columns','foo_ui_wizard','foo_uie_jsplitter'):
        relative = Path('user-components-x64')/name
        shutil.copytree(data/relative,p/relative,ignore=shutil.ignore_patterns('*.old','*.bak','*.log'))
        cfg = Path('configuration')/(name+'.dll.cfg')
        shutil.copyfile(data/cfg,p/cfg)
    # Automatic playlists depend on the local library database as well as their own definition.
    for sub in ('playlists-v2.0','library-v2.0','verdant','smartshuffle/fonts'):
        shutil.copytree(data/sub,p/sub)
    for f in ('metadb.sqlite','config.sqlite','configuration/foo_smartshuffle.dll.cfg',
              'smartshuffle/installation.json','smartshuffle/personal.json',
              'smartshuffle/playback-session.json','smartshuffle/features.json'):
        if (data/f).is_file():
            assert not (data/(f+'-wal')).exists()
            shutil.copyfile(data/f,p/f)
    with closing(sqlite3.connect(p/'config.sqlite')) as db,db:
        assert db.execute('PRAGMA integrity_check').fetchone()==('ok',)
        db.execute("INSERT OR REPLACE INTO configStrings VALUES ('core.output.mode',?)", ('{'+NULL_OUTPUT+'}',))
        db.execute("DELETE FROM configStrings WHERE name='core.output.device'")
    verify_null_output(p/'config.sqlite')
    store = json.loads((data/'smartshuffle/store.json').read_text('utf-8-sig'))
    store.pop('backup',None)
    store.update(scanPaused=True,global_hotkeys={'enabled':False,'bindings':{}},
                 desktop_lyrics={'enabled':False,'online_lyrics':False,'align_lyrics':False,
                                 'auto_search_eslyric':False,'experimental_lyrics':False})
    write_json(p/'smartshuffle/store.json',store)
    write_json(p/'smartshuffle/updates.json',{'automatic':False})
    (p/DLL).parent.mkdir()
    shutil.copyfile(CAPTURE if visual else data/DLL,p/DLL)
    if visual:
        test = p/'user-components-x64/foo_ssfixture/foo_ssfixture.dll'
        test.parent.mkdir()
        shutil.copyfile(BUILD/'foo_ssfixture.dll',test)
    assert digest(p/WEB/'index.html')==digest(data/WEB/'index.html')
    assert digest(p/DLL)==digest(CAPTURE if visual else data/DLL)
    check(True,'copied layout, metadata, playlist files and listening data; isolated output and offline settings')
    return p


def instrument(p):
    script='\n'.join((ROOT/'tests'/file).read_text('utf-8-sig') for file in
                     ('host_web_daily_motion.js','host_web_daily.js'))
    digest64=base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    page=p/WEB/'index.html'
    html=page.read_text(encoding='utf-8')
    media="""const fixtureMotion=Object.assign(new EventTarget(),{matches:false});
const originalMatch=window.matchMedia.bind(window);
window.matchMedia=q=>q==='(prefers-reduced-motion: reduce)'?fixtureMotion:originalMatch(q);"""
    media_digest=base64.b64encode(hashlib.sha256(media.encode()).digest()).decode()
    html=html.replace('script-src ',f"script-src 'sha256-{media_digest}' ",1)
    html=html.replace('<script>','<script>'+media+'</script><script>',1)
    html=html.replace('script-src ',f"script-src 'sha256-{digest64}' ",1)
    page.write_text(html.replace('</body>','<script>'+script+'</script></body>'),encoding='utf-8',newline='\n')
    # Render the JSplitter title strip separately, since WebView2 starts below it.
    with (p/'verdant/app.js').open('a',encoding='utf8') as out:
        out.write(r"""
var dailyTitleMode='',dailyTitleTimer=window.SetInterval(function(){
  if(!W||!TBH||!ssWebVisible())return;
  if(!ssState||!ssState.web_frontend||!ssState.web_frontend.visible)return;
  var activeMode=ssState.web_frontend.immersive?'lyrics':SS_APPEARANCE;
  if(dailyTitleMode===activeMode)return;
  dailyTitleMode=activeMode;
  var img=gdi.CreateImage(W,ssWebTitleHeight()),gr=img.GetGraphics();
  try{on_paint(gr);}finally{img.ReleaseGraphics(gr);}
  if(HB_CAP.map(function(c){return c.act;}).join(',')==='close,minimize,maximize' &&
     !HB_TOP_ACTIONS.length&&!HB_MENU.length&&MENU_END===HB_CAP[2].x1&&HB_CAP[2].y1<=ssWebTitleHeight())
    img.SaveAs(fb.ProfilePath+'verdant\\web\\title'+(dailyTitleMode==='light'?'':'-'+dailyTitleMode)+'.png','image/png');
  if(img.Dispose)img.Dispose();
},200);
""")


def open_new(host):
    host.start()
    check(host.request('outputs')['response']['active_output'].strip('{}').upper()==NULL_OUTPUT,'Null Output')
    previous=None
    def startup(s):
        nonlocal previous
        try:
            req=json.loads((host.profile/'smartshuffle/request.json').read_text('utf-8-sig'))
        except (OSError,ValueError):
            req={}
        info=(req.get('op'),(s.get('response') or {}).get('ok'),s['web_frontend'],bool(s.get('theme',{}).get('window')))
        if info!=previous:
            print('startup',info,flush=True)
            previous=info
        return s['web_frontend']['visible'] or s['web_frontend']['error']
    state=host.bridge.wait(startup,timeout=25)
    check(state['web_frontend']['visible'],'automatic WebView2 startup on copied daily layout')
    return state


def validate(only_static):
    if not __debug__:
        raise RuntimeError('Assertions are required')
    verify()
    for visual in (False,True):
        with isolated_player(BUILD) as player:
            p=copy_profile(player,visual)
            if visual:
                instrument(p)
            if only_static:
                continue
            with private_desktop() as desktop:
                host=Host(p,'full',desktop)
                web=p/WEB
                if visual:
                    out=BUILD/'web-daily'/uuid.uuid4().hex
                    out.mkdir(parents=True)
                    print('Frames',out,flush=True)
                try:
                    initial=open_new(host)
                    if not visual:
                        assert not initial['now_id']
                        assert not (p/'user-components-x64/foo_ssfixture').exists()
                        host.request('web_frontend',enabled=False)
                        host.bridge.wait(lambda s:not s['web_frontend']['active'])
                        host.request('web_frontend',enabled=True,top=44)
                        host.bridge.wait(lambda s:s['web_frontend']['visible'],timeout=22)
                        check(True,'production DLL and unmodified page, WebView shutdown and re-entry')
                        continue
                    print('playlist sizes',[a['count'] for a in host.fixture('status')['names']], 'personal',initial['personal']['enabled'],flush=True)
                    until=time.monotonic()+145
                    while not (web/'93.png').exists():
                        # The bridge replaces the state file as the panel publishes. Retry a transient miss.
                        state=host.bridge.wait(lambda s:'web_frontend' in s,timeout=3)
                        if not state['web_frontend']['active'] or time.monotonic()>until:
                            raise AssertionError('daily visual pass incomplete, frames='+str(len(list(web.glob('[0-9]*.png')))))
                        time.sleep(.25)
                    check(not host.fixture('status')['playing'],'browsing real playlists did not start playback')
                    fixtures=player/'silent-samples'
                    fixtures.mkdir()
                    shutil.copyfile(ROOT/'web/sleeves.png',fixtures/'cover.png')
                    paths=[]
                    for i in range(12):
                        sample=fixtures/f'UI-Silent-{i+1:02d}.wav'
                        make_wav(sample)
                        sample.with_suffix('.lrc').write_text('[00:00.00]静音测试\n[00:12.00]歌词定位\n',encoding='utf-8-sig')
                        paths.append('file://'+str(sample))
                    pi=host.fixture('setup',name=TEST_NAME,files=paths)['playlist']
                    ids=host.fixture('items',playlist=pi)['items']
                    state=host.bridge.wait(lambda s:not s['web_frontend']['active'],timeout=60)
                    for key in ('title','title-dark','title-lyrics',*range(1,104)):
                        buf=(web/f'{key}.png').read_bytes()
                        assert buf[:8]==b'\x89PNG\r\n\x1a\n' and buf[-8:-4]==b'IEND'
                    assert not (web/'104.png').exists()
                    check(True,'103 web captures, three native title strips, tools in wide and compact layouts, nine eight-frame motion samples')
                    check(state['now_id']==ids[0] and state['source_name']==TEST_NAME,'playback and previous track after WebView shutdown')
                    check(state['point']=={'x':.1,'y':0},'native preference applies the preview including priority queue')
                    check(host.fixture('status')['playing'],'silent playback still active')
                    check(True,'title strip, library, albums, songs, search, playlists, favorites and history')
                    check(True,'play, pause, lyric seek, volume, favorite, queue, cancel/apply, next/previous and appearance')
                finally:
                    try:
                        host.close()
                    finally:
                        # WebView2's cache broker can outlive the SDK process briefly.
                        time.sleep(1.2)
                        if visual:
                            for png in web.glob('*.png'):
                                shutil.copyfile(png,out/png.name)
    verify()
    check(True,'windowless staging' if only_static else 'isolated shutdown and installed build recheck')


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--check-only',action='store_true')
    validate(parser.parse_args().check_only)
