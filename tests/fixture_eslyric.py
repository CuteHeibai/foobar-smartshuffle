"""Stage one synthetic lyrics provider in a disposable ESLyric 1.0.6.7 profile."""
from hashlib import sha256
import json
from pathlib import Path

BUILD = Path(__file__).resolve().parents[1] / "build"
DLL_SHA256 = {
    "ac2e2c8fa2a481c8c217ce53d57f2bd8582c771bf75deab888207e43af43c583",
    "b3b5c5cbe93d0c515a15c4cdb44915bb729d76682a405d86095bed0e31df46df",
}


def provider_script(titles):
    title_list = json.dumps(list(titles), ensure_ascii=False)
    return "const fixtureTitles = " + title_list + ";\n" + """
export function getConfig(cfg) {
    cfg.name = "Smart Shuffle Offline Fixture";
    cfg.author = "Smart Shuffle";
    cfg.version = "1.0";
    cfg.useRawMeta = true;
}

export function getLyrics(meta, man) {
    console.log("Smart Shuffle offline fixture invoked: " + meta.title);
    if (fixtureTitles.indexOf(meta.title) < 0) return;
    const result = man.createLyric();
    result.title = meta.title;
    result.artist = meta.artist;
    result.fileType = "lrc";
    result.confidence = 100;
    result.lyricText = "[00:00.00]Offline fixture " + meta.title + "\\n[00:05.00]Second fixture line\\n";
    man.addLyric(result);
}
"""


def stage_offline_eslyric(profile, seed, titles):
    profile = profile.resolve(strict=True)
    if (
        profile.name != "profile"
        or profile.parent.parent != BUILD
        or profile.parent.name != "isolated-acceptance-player"
        or not (profile.parent / "portable_mode_enabled").is_file()
        or not (profile / "smartshuffle" / "installation.json").is_file()
    ):
        raise ValueError("Expected the profile of a freshly staged desktop-lyrics host under build")
    dll = seed / "profile/user-components-x64/foo_uie_eslyric/foo_uie_eslyric.dll"
    dll_bytes = dll.read_bytes()
    if sha256(dll_bytes).hexdigest() not in DLL_SHA256:
        raise ValueError("Fixture configuration requires the examined ESLyric 1.0.6.7 image")

    component = profile / "user-components-x64" / "foo_uie_eslyric"
    data = profile / "eslyric-data"
    for path in (component, data):
        if path.exists() or not path.is_relative_to(profile) or not path.resolve().is_relative_to(profile):
            raise ValueError("ESLyric fixture must be staged once into the disposable profile")
    component.mkdir(parents=True)
    (component / "foo_uie_eslyric.dll").write_bytes(dll_bytes)
    # Existing installations can still have the legacy script-control marker.
    (component / "enable_script_control").touch()

    searchers = data / "scripts" / "searcher"
    searchers.mkdir(parents=True)
    source = searchers / "smart_shuffle_offline.js"
    source.write_text(provider_script(titles), encoding="utf-8")
    # Mark the built-in ZIP as initialized. Only the synthetic provider is enabled.
    (data / ".rec").write_text('{"hashes":{"__builtin__":"D832B1236AAD39A8995B38D53EAE6B01"}}',
                               encoding="utf-8-sig")
