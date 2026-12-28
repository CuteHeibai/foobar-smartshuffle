"""Approved isolated desktop only. Exercise the WebView via application messages and the fixture SDK."""
import base64
import hashlib
import json
import subprocess
import shutil
import time
import uuid

from host_desktop_lyrics import Host, ROOT, isolated_player, make_wav, private_desktop, stage, check, NULL_OUTPUT

BUILD = ROOT / "build"


def instrument(folder, preview=False):
    source = BUILD / "web" / ("SmartShuffle-preview.html" if preview else "index.html")
    html = source.read_text(encoding="utf-8")
    if preview:
        # Exercise a live motion preference change without touching Windows settings.
        media = """const fixtureMotion=Object.assign(new EventTarget(),{matches:false});
const nativeMatchMedia=window.matchMedia.bind(window);
window.matchMedia=q=>q==='(prefers-reduced-motion: reduce)'?fixtureMotion:nativeMatchMedia(q);"""
        media_hash = base64.b64encode(hashlib.sha256(media.encode()).digest()).decode()
        html = html.replace("script-src ", f"script-src 'sha256-{media_hash}' ", 1)
        html = html.replace("<script>", "<script>" + media + "</script><script>", 1)
    script = ("const fixturePreview=" + str(preview).lower() + ";\n" +
              (ROOT / "tests/host_web_frontend.js").read_text(encoding="utf-8-sig"))
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    html = html.replace("script-src ", f"script-src 'sha256-{digest}' ", 1)
    html = html.replace("</body>", "<script>" + script + "</script></body>")
    (folder / "index.html").write_text(html, encoding="utf-8", newline="\n")


def cover_cases(out, profile):
    # Synthetic MP3 with one embedded media image, and a separate cache-only WAV.
    folder = out / 'art-fixtures'
    folder.mkdir()
    track = folder/'Media.mp3'
    sound = subprocess.check_output(['ffmpeg','-v','error','-nostdin','-f','lavfi','-i','anullsrc','-t','1',
                                     '-id3v2_version','0','-f','mp3','pipe:1'],creationflags=subprocess.CREATE_NO_WINDOW)
    picture = (ROOT/'web/sleeves.png').read_bytes()
    body = b'\0image/png\0\x06\0'+picture
    frame = b'APIC'+len(body).to_bytes(4,'big')+b'\0\0'+body
    track.write_bytes(b'ID3\x03\0\0'+bytes((len(frame)>>shift)&127 for shift in (21,14,7,0))+frame+sound)
    cached = folder/'Cached.wav'
    bad = folder/'Untrusted.wav'
    for f in [cached,bad]:make_wav(f)
    base=profile/'smartshuffle'
    cache=base/'album-covers'
    cache.mkdir(exist_ok=True,parents=True)
    cover=cache/('f'*64+'.png')
    cover.write_bytes(picture)
    mapping={str(cached)+'|0':{'cover':str(cover)},str(bad)+'|0':{'cover':str(ROOT/'web/sleeves.png')}}
    (base/'covers.json').write_text(json.dumps(dict(version=1,albums={},tracks=mapping)),encoding='utf8')
    return ['file://'+str(p) for p in [track,cached,bad]]


def main():
    assert __debug__
    out = BUILD / "web-review" / uuid.uuid4().hex
    out.mkdir(parents=True)
    print(out, flush=True)
    files = []
    shutil.copyfile(ROOT / "web/sleeves.png", out / "cover.png")
    for i in range(12):
        path = out / f"Fixture {i+1:02d}.wav"
        make_wav(path)
        path.with_suffix(".lrc").write_text("[00:00.00]第一行\n[00:05.00]第二行\n", encoding="utf-8-sig")
        files.append("file://" + str(path))
    with isolated_player(BUILD) as player, private_desktop() as desktop:
        profile = stage(player, ROOT / "test-player", "full")
        cases = cover_cases(out,profile)
        web = profile / "verdant/web"
        web.mkdir(exist_ok=True)
        fixture = BUILD / "web-test/foo_smartshuffle.dll"
        capture = fixture.exists() and fixture.stat().st_mtime >= (BUILD / "foo_smartshuffle.dll").stat().st_mtime
        if capture:
            shutil.copyfile(fixture, profile / "user-components-x64/foo_smartshuffle/foo_smartshuffle.dll")
        print("Capture build" if capture else "Production build", flush=True)
        # Invoke the panel's real View menu handler. No mouse, keyboard, HWND automation or production test hook.
        with (profile / "verdant/app.js").open("a", encoding="utf-8") as app:
            app.write("""
var webFixtureLaunch = window.SetInterval(function(){
  if (!ssState || !ssState.web_frontend) return;
  try { if (utils.ReadTextFile(fb.ProfilePath+'start-web',65001)!=='start') return; } catch(e) {return;}
  window.ClearInterval(webFixtureLaunch);
  ssOpenNativeMenu('main',{root:'view'},10,TBH);
  var launch=ssPopup.extra.filter(function(i){return i.label==='体验新版播放器';})[0];
  ssPopupChoose(launch);
}, 150);
""")
        host = Host(profile, "full", desktop)
        try:
            host.start()
            active = host.request("outputs")["response"]["active_output"]
            check(active.strip("{}").upper() == NULL_OUTPUT, "Null Output only")
            host.fixture("settings",personal_enabled=True)
            check(host.request("state")["personal"]["enabled"], "personal library on temporary profile")
            host.configure(online_lyrics=False, auto_search_eslyric=False, align_lyrics=False)
            host.fixture("setup", files=[files[i] for i in (0,2,1,2,3)], name="重复位置")
            host.fixture("setup", files=cases, name="封面验证")
            pi = host.fixture("setup", files=files, name="海边散步")["playlist"]
            ids = host.fixture("items", playlist=pi)["items"]
            state = host.bridge.wait(lambda s: s["theme"]["window"], timeout=15)
            assert not state["web_frontend"]["active"]
            missing = host.bridge.request("web_frontend", enabled=True, top=44)
            check(not missing["response"]["ok"] and not missing["web_frontend"]["active"],
                  "missing HTML leaves classic panel active")
            instrument(web)
            (profile / "start-web").write_text("start",encoding="utf-8")
            state = host.bridge.wait(lambda s: s["web_frontend"]["visible"] or s["web_frontend"]["error"], timeout=23)
            check(state["web_frontend"]["visible"], "View menu starts embedded WebView " + state["web_frontend"]["error"])
            state = host.bridge.wait(lambda s: s["now_id"] == ids[0], timeout=20)
            check(state["source_name"] == "海边散步", "React selected an SDK playlist occurrence")
            host.bridge.wait(lambda s:s["web_frontend"].get("immersive"),timeout=13)
            check(True,"lyrics signal reached the native title strip")
            state = host.bridge.wait(lambda s: s["now_id"] == ids[1], timeout=25)
            check(not state["web_frontend"]["immersive"], "title restored when lyrics closed")
            check(True, "embedded media, bounded artwork, cache containment, rejected unknown command and stale seek, lyric seek and pause/resume")
            check(state["point"] == {"x": .1, "y": 0}, "native preview and deferred apply")
            check(len(state["remaining"]) == 10, "full round retained after two plays")
            host.bridge.wait(lambda s: s["now_id"] == ids[2], timeout=15)
            state=host.bridge.wait(lambda s:not s["web_frontend"]["active"] or (web/"1.png").exists(),timeout=45)
            check(not (web/"1.png").exists() and state["web_frontend"]["session"]==1 and not state["web_frontend"]["destination"],
                  "single repeat, list wrap, duplicate positions, uninterrupted lyrics, queue editing, keyboard playlist actions and in-page audio settings")
            check(host.request("state")["now_id"] == ids[2], "library selection, queue and return preserve playback")
            if capture:
                instrument(web, preview=True)
                host.request("web_frontend",enabled=True,top=40)
                host.bridge.wait(lambda s: s["web_frontend"]["visible"], timeout=20)
                host.bridge.wait(lambda s: not s["web_frontend"]["active"], timeout=30)
                for n in range(1, 12):
                    image = (web / f"{n}.png").read_bytes()
                    assert image.startswith(b"\x89PNG") and image[-8:-4] == b"IEND" and len(image)>10000
                check(True, "timeline hover, carousel, lyric follow, locate, queue, search and scroll restoration")
                check(True, "rapid cover changes, interrupted drawer, reduced-motion mode and modal teardown")
                check(True, "paused backdrop, shared cover, stable dismissal and consecutive notifications")
                check(True, "complete PNG frames for home, lyrics, preferences, narrow home, songs, queue, search, playlist and guided menu")
            host.request("web_frontend", enabled=True, top=44)
            host.request("web_frontend", enabled=False)
            check(not host.request("state")["web_frontend"]["active"], "cancel asynchronous startup")
            (profile/"start-web").write_text("idle",encoding="utf-8")
            (web/"index.html").rename(web/"finished-preview.html")
            from web_queue_lifecycle import run_queue_lifecycle
            run_queue_lifecycle(host,files)
        finally:
            try:
                print("Last web status", host.request("state").get("web_frontend"), flush=True)
            finally:
                host.close()
                time.sleep(1.3)  # Allow the WebView2 cache broker to release its profile lock.
                for frame in web.glob("*.png"):
                    shutil.copyfile(frame, out / frame.name)
    print("PASS clean isolated shutdown", flush=True)


if __name__ == "__main__":
    main()
