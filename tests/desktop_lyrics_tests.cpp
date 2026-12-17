#include "desktop_lyrics_parser.hpp"
#ifndef SS_LYRICS_PARSER_ONLY
#include "desktop_lyrics.hpp"
#endif
#include <cassert>
#include <cmath>
#include <iostream>

namespace dl = native_ss::desktop_lyrics;
namespace fs = std::filesystem;
using nlohmann::json;

static void config_tests() {
    auto c = dl::load_config(json::object());
    assert(!c.enabled && !c.locked && c.font_bold && c.karaoke_fill);
    assert(dl::save_config(c).value("auto_search_eslyric", true) == false);
    assert(c.mode == "bilingual" && c.color_preset == "apple_blue" && c.font_size == 28);
    assert(c.width == 760 && c.opacity == .95 && !c.x && !c.y);
    dl::apply_patch(c, {{"mode","single"},{"font_size",90},{"offset_ms",-20000},{"opacity",0.1},
                        {"width",2000},{"x",-80},{"y",17},{"enabled",true}});
    assert(c.font_size == 56 && c.offset_ms == -10000 && c.opacity == .3 && c.width == 1400);
    dl::apply_patch(c, {{"auto_search_eslyric", true},{"color_preset","cover"}});
    dl::apply_patch(c, {{"online_lyrics",true},{"align_lyrics",true}});
    auto saved = dl::save_config(c);
    assert(saved.value("online_lyrics",false)&&saved.value("align_lyrics",false));
    auto legacy=saved;
    legacy.erase("experimental_lyrics");
    auto upgraded=dl::load_config(legacy);
    auto migrated=dl::save_config(upgraded);
    if(migrated.value("experimental_lyrics",true))throw std::runtime_error("Legacy profiles must start with line lyrics");
    migrated.erase("experimental_lyrics");
    assert(migrated==legacy);
    dl::apply_patch(upgraded,{{"experimental_lyrics",true}});
    auto reopened=dl::load_config(dl::save_config(upgraded));
    assert(dl::save_config(reopened).value("experimental_lyrics",false));
    dl::apply_patch(reopened,{{"experimental_lyrics",false}});
    assert(dl::save_config(reopened)==saved);
    auto doc=dl::parse_lrc("[00:01]<00:01>One <00:02>Two<00:03>\n[00:01]Translation");
    assert(doc.coverage().timed==1);
    doc.lines.front().ai_timed=true;
    doc.use_line_timing();
    const auto& line=doc.lines.front();
    assert(doc.synced&&line.start_ms==1000&&line.text=="One Two"&&line.translation=="Translation");
    assert(!line.ai_timed&&line.words.empty()&&!doc.coverage().timed);
    assert(saved.value("color_preset", "") == "cover");
    assert(saved.value("auto_search_eslyric", false));
    assert(dl::save_config(dl::load_config(saved)) == saved);
    const auto restored = dl::load_config({{"enabled",true},{"mode","invalid"},{"width",600},
                                           {"opacity",nullptr},{"future_option",17}});
    assert(restored.enabled && restored.mode == "bilingual" && restored.width == 600 && restored.opacity == .95);
    for (const auto& bad : {json{{"enabled",false},{"mode","unknown"}}, json{{"font_bold",1}},json{{"experimental_lyrics",1}},
                            json{{"font_size",12.3}},json{{"color_preset",false}},
                            json{{"opacity",NAN}},json{{"x",false}},json{{"reset_position",0}},
                            json{{"enabled",false},{"auto_search_eslyric",1}},json::array()}) {
        bool rejected = false;
        try { dl::apply_patch(c,bad); } catch (const std::invalid_argument&) { rejected = true; }
        assert(rejected && dl::save_config(c) == saved);
    }
    dl::apply_patch(c, {{"width",UINT64_MAX},{"font_size",INT64_MIN},{"x",nullptr},{"future_option",true}});
    assert(c.width == 1400 && c.font_size == 18 && !c.x && c.y == 17);
    dl::apply_patch(c, {{"reset_position",true}});
    assert(!c.x && !c.y);
}

static void parser_tests() {
    assert(dl::decode_text_bytes("\xef\xbb\xbf日") == "日");
    assert(dl::decode_text_bytes(std::string("\xff\xfe\xe5\x65\x3c\xd8\xb5\xdf",8)) == "日🎵");
    assert(dl::decode_text_bytes(std::string("\xfe\xff\x65\xe5",4)) == "日");
    assert(dl::decode_text_bytes("\xd6\xd0\xce\xc4",936) == "中文");
    auto doc = dl::parse_lrc("[ar:A]\r\n[offset:+100]\n[00:01.00][00:06.5]A\n"
                             "[00:01.000]译文\n[00:03.0]<00:03.0>🎵<00:04.50>日本<00:05.0>\n",8000);
    assert(doc.synced && doc.has_translation && doc.lrc_offset_ms == 100 && doc.lines.size() == 3);
    assert(doc.lines[0].end_ms == 3000 && doc.lines[1].text == "🎵日本" && doc.lines[2].text == "A");
    auto& words = doc.lines[1].words;
    assert(words.size() == 2 && words[0].char_count == 1 && words[1].char_start == 1);
    assert(words[1].char_count == 2 && words[1].end_ms == 5000);
    assert(dl::evaluate_at(doc,899).active_index == -1);
    auto frame = dl::evaluate_at(doc,900);
    assert(frame.active_index == 0 && frame.translation_line == "译文" && frame.next_line == "🎵日本");
    assert(std::abs(dl::evaluate_at(doc,1900).progress - .5) < 1e-8);
    assert(std::abs(dl::evaluate_at(doc,4400,250).progress - 2./3.) < 1e-8);
    assert(dl::evaluate_at(doc,9000).progress == 1.);
    auto timed=dl::parse_lrc("[1000,3000](1000,300,0)月(3000,800,0)光");
    assert(timed.synced && timed.lines.front().text=="月光");
    assert(dl::evaluate_at(timed,2000).progress==.5);
    assert(dl::evaluate_at(timed,3400).progress==.75);
    // A time marker without text terminates a phrase in some YRC recordings.
    auto tail=dl::parse_lrc("[1000,3000](1000,300,0)月(3000,800,0)光(3800,200,0)\n"
                            "[4000,2000](4000,500,0)星(5300,700,0)空(6000,0,0)\n"
                            "[6000,2000](6000,500,0)A(7000,500,0)B");
    if(tail.coverage().timed!=3||tail.lines.size()!=3||tail.lines[0].text!="月光"||
       tail.lines[0].words.size()!=2||tail.lines[0].words.back().end_ms!=3800||
       dl::evaluate_at(tail,4100).current_line!="星空")
        throw std::runtime_error("YRC trailing empty timing discarded valid lyrics");
    assert(!dl::detail::yrc_line("[1000,1000](1000,500,0)"));
    assert(!dl::detail::yrc_line("[1000,1000](1000,500,0)A(800,0,0)"));
    auto fake=dl::parse_lrc("[0,900](0,500,0)phrase(500,300,0)！\n"
                            "[1000,900](1000,500,0)phrase(1500,300,0)　\n"
                            "[2000,900](2000,20,0)字(2020,500,0)字\n"
                            "[3000,900](3000,800,0)one chunk\n"
                            "[4000,900](4000,0,0)never timed(4200,200,0)A(4500,250,0)B");
    if(fake.coverage().timed||fake.coverage().total!=5||
       std::any_of(fake.lines.begin(),fake.lines.end(),[](const auto& l){return !l.words.empty();}))
        throw std::runtime_error("A rest or a single sweep was published as timed lyrics");
    auto reversed=dl::parse_lrc("[00:01]译文\n[00:01]<00:01>A<00:02>B<00:03>");
    assert(reversed.lines.front().words.size()==2 && reversed.lines.front().translation=="译文");
    auto plain = dl::parse_lrc("第一行\r\n第二行");
    assert(!plain.synced && dl::evaluate_at(plain,70000).current_line == "第一行");
    assert(dl::evaluate_at(plain,70000).progress == 0.);
    assert(dl::parse_lrc("[ar: A]\n[offset:-100]\n\t").lines.empty());
    assert(dl::parse_lrc("[ar: A]\n[00:00] \t\n[00:03]　\n[00:07] \n").lines.empty());
    assert(dl::parse_lrc("　[00:00]\n [00:03]　[00:07]\n").lines.empty());
    assert(dl::parse_lrc(" [ar:Fixture]　\n[ti:Fixture] \n").lines.empty());
    const auto padded = dl::parse_lrc("　[00:03]　歌詞\n[00:07]終わり\n");
    assert(padded.synced && padded.lines[0].text == "　歌詞");
    const auto repeated = dl::parse_lrc("[00:01][00:12]<00:01>A<00:02>B<00:03>\r[00:04]\r"
                                        "[00:08.005]Back\r[00:01]AB\r[00:01]译\r");
    assert(repeated.has_translation && repeated.lines.size() == 4);
    assert(repeated.lines[0].translation == "译" && repeated.lines[2].start_ms == 8005);
    assert(repeated.lines[3].words[1].start_ms == 13000 && repeated.lines[3].words[1].end_ms == 14000);
    assert(dl::evaluate_at(repeated,4500).current_line.empty());
    assert(dl::evaluate_at(repeated,13500).progress == .75);
    const auto shifted = dl::parse_lrc("[offset:-250]\n[00:02]First\n[00:06]Last", 7000);
    assert(dl::evaluate_at(shifted,2249).active_index == -1);
    assert(dl::evaluate_at(shifted,2250).current_line == "First");
    assert(dl::evaluate_at(shifted,6750).progress == .5);
    const auto long_phrase = dl::parse_lrc("[00:01]<00:01>甲<00:11>乙");
    assert(dl::evaluate_at(long_phrase,6000).progress == .25);
    assert(dl::evaluate_at(long_phrase,13000).progress == .75);
}

static void alignment_tests() {
    const auto original=dl::parse_lrc("[offset:250]\n[00:00.1]Lead\n[00:02.1]One two\n[00:02.1]译文\n"
                                      "[00:04.1]Three four\n[00:06.1]Five six\n[00:10.1]Other",13000);
    const auto result=dl::parse_lrc("[2900,1900](2900,450,0)One (4000,800,0)two\n"
                                    "[5000,1900](5000,410,0)Three (6000,900,0)four\n"
                                    "[6900,1900](6900,800,0)Five (8100,700,0)six",13000);
    const std::vector<std::pair<int64_t,int64_t>> moves={{2000,2900},{4000,5000},{6000,6900}};
    auto merged=original;
    if(!dl::apply_alignment(merged,result,moves,150)||merged.coverage().ai!=3||
       merged.lines[1].translation!="译文"||merged.lrc_offset_ms!=250||
       merged.lines[1].start_ms!=3000||merged.lines[1].end_ms!=5100||
       merged.lines[0].end_ms!=3000||merged.lines[2].words[1].end_ms!=7000||
       dl::evaluate_at(merged,4500).current_line!="One two"||
       dl::evaluate_at(merged,4900).current_line!="Three four")
        throw std::runtime_error("Native host clipped corrected words at stale LRC boundaries");
    for(int mode=0;mode<6;++mode){
        auto copy=original;
        auto proposed=moves;
        auto incoming=result;
        if(!mode)proposed.resize(2);
        if(mode==1)proposed[1].second=5900;
        if(mode==2)proposed[2].second=16000;
        if(mode==3)incoming.lines[1].text="Other lyric";
        if(mode==4)copy.lines[2].words={{0,5,4100,4600,5},{5,5,4800,5200,4}};
        if(mode==5)proposed.push_back(proposed.back());
        dl::apply_alignment(copy,incoming,proposed,150);
        if(copy.lines[1].start_ms!=2100||copy.lines[2].start_ms!=4100||copy.lines[3].start_ms!=6100||
           (mode==4&&copy.lines[2].words[1].end_ms!=5200))
            throw std::runtime_error("Unverified boundaries or existing word stamps were replaced");
    }
    auto section=dl::parse_lrc("[00:02]One two\n[00:04]Three four\n[00:06]Five six\n[00:10]Break\n"
                               "[00:12]North end\n[00:14]East end\n[00:16]South end",20000);
    auto partial=result;
    // The last section was clipped by a subsequent line. The first section is independent.
    auto trailing=dl::parse_lrc("[12800,1400](12800,500,0)North (13400,520,0)end\n"
                                "[14800,1400](14800,500,0)East (15400,520,0)end\n[00:16.8]South end",20000);
    partial.lines.insert(partial.lines.end(),trailing.lines.begin(),trailing.lines.end());
    auto two=moves;
    two.insert(two.end(),{{12000,12800},{14000,14800},{16000,16800}});
    dl::apply_alignment(section,partial,two,0);
    if(section.lines[1].start_ms!=5000||section.lines[4].start_ms!=12000||section.lines[6].start_ms!=16000)
        throw std::runtime_error("One clipped line erased an independent correction");
    auto plain=original;
    auto regular=dl::parse_lrc("[2200,1000](2200,420,0)One (2900,310,0)two",13000);
    if(!dl::apply_alignment(plain,regular,{},150)||plain.coverage().ai!=1||
       plain.lines[1].start_ms!=2100||plain.lines[1].words.front().start_ms!=2300)
        throw std::runtime_error("Regular per-line alignment or manual offset regressed");
}

static void resolver_tests() {
    auto base = fs::temp_directory_path() / ("ss-lyrics-" + std::to_string(GetCurrentProcessId()) +
                                             "-" + std::to_string(GetTickCount64()));
    assert(fs::create_directory(base));
    auto dir = base / L"lyrics";
    fs::create_directory(dir);
    const auto association = dir / L"Artist - Fixture.lrc";
    auto lookup = [&] { return dl::resolve_local_lyrics({}, dir, "Artist", "Fixture", {"None"}); };
    assert(lookup().lines.empty());
    std::ofstream(association).close();
    assert(lookup().lines.empty());
    std::ofstream(association) << "[00:00]\n[00:03]  \n";
    assert(lookup().lines.empty());
    std::ofstream(association) << "[00:00]Manual association\n[00:03]Second line\n";
    auto saved = lookup();
    assert(saved.source == "profile_lyrics" && saved.lines.size() == 2);
    assert(dl::evaluate_at(saved, 3500).current_line == "Second line");
    assert(dl::resolve_local_lyrics({}, dir, "Artist", "Next", {"None"}).lines.empty());
    std::ofstream(dir / L"Next.lrc") << "[00:01]Wrong singer";
    assert(dl::resolve_local_lyrics({},dir,"Artist","Next",{}).lines.empty());
    std::ofstream(dir / L"Next.lrc") << "[ar:Artist]\n[ti:Next]\n[00:01]Verified";
    assert(!dl::resolve_local_lyrics({},dir,"Artist","Next",{}).lines.empty());
    std::ofstream(dir / L"Artist - Next.lrc") << "[ar:Other]\n[00:01]Wrong";
    assert(dl::resolve_local_lyrics({},dir,"Artist","Next",{}).lines.front().text=="Verified");
    std::ofstream(dir / L"Artist - Solo (Instrumental).lrc") << "[00:01]Wrong vocal";
    assert(dl::resolve_local_lyrics({},dir,"Artist","Solo (Instrumental)",{}).lines.empty());
    std::ofstream(base / L"timed.yrc") << "[1000,3000](1000,300,0)A(3000,800,0)B";
    assert(dl::resolve_local_lyrics(base/L"timed.wav",dir,"Artist","Timed",{}).source=="sidecar_yrc");
    auto parens=dl::parse_lrc("[200,2500](200,400,0)One ((2000,700,0)two)");
    assert(parens.coverage().timed==1&&parens.lines.front().text=="One (two)");
    const auto jsonFile=dir/L"Artist - Upgrade.yrcjson";
    std::ofstream(jsonFile)<<R"json({"yrc":{"lyric":"[1000,3000](1000,300,0)One (3000,800,0)Two"},"ytlrc":{"lyric":"[00:01]Translation"}})json";
    auto upgrade=dl::resolve_local_lyrics({},dir,"Artist","Upgrade",{"[00:01]One Two"},5000);
    if(upgrade.source!="netease_yrc"||upgrade.lines.size()!=1||upgrade.lines.front().words.size()!=2||
       upgrade.lines.front().translation!="Translation")throw std::runtime_error("YRCJSON upgrade failed");
    assert(dl::evaluate_at(upgrade,2000).progress>0.5&&dl::evaluate_at(upgrade,2000).progress<0.6);
    assert(dl::resolve_local_lyrics({},dir,"Artist","Upgrade",{},500).lines.empty());
    std::ofstream(jsonFile)<<"{bad";
    assert(dl::resolve_local_lyrics({},dir,"Artist","Upgrade",{}).lines.empty());
    std::ofstream(dir/L"Artist - Upgrade.lrc")<<"[00:01]<00:01>A<00:02>B<00:03>";
    assert(dl::resolve_local_lyrics({},dir,"Artist","Upgrade",{"[00:01]AB"}).lines.at(0).words.size()==2);
    std::ofstream(dir/L"Artist - Legacy.yrcjson")<<R"json({"yrc":{"lyric":""},"klyric":{"lyric":"[1000,3000](1000,300,0)One (3000,800,0)Two"}})json";
    if(dl::resolve_local_lyrics({},dir,"Artist","Legacy",{},5000).coverage().timed!=1)
        throw std::runtime_error("Legacy karaoke timestamps were discarded");
    const std::string full="[offset:100]\n[00:01.100]One two\n[00:01.100]译文\n[00:05.100]Three four\n"
                           "[00:08.100]Five six\n[00:11.100]Seven eight\n[00:16.100]Nine ten";
    // A saved search can upgrade the ordinary line display independently
    // of the word-timing experiment. Preserve the local text on weak evidence.
    auto saved_search=[&](const std::string& lrc,bool prefer=true,bool words=false){
        std::ofstream(dir/L"Artist - Saved.lrc")<<lrc;
        return dl::resolve_local_lyrics({},dir,"Artist","Saved",{full},20000,{}, {},false,words,{},words,prefer);
    };
    const std::string found="[00:01.20]One two\n[00:05.1]Three four\n[00:08.1]Five six\n"
                            "[00:11.2]Seven eight\n[00:16.1]Nine ten";
    auto verified=saved_search(found);
    if(verified.source!="profile_lyrics"||verified.lines.at(0).start_ms!=1200||
       verified.lines[0].translation!="译文"||verified.coverage().timed||saved_search(found,true,true).source!="profile_lyrics")
        throw std::runtime_error("Verified saved search lost the tie against embedded line timing");
    if(saved_search(found,false).source!="embedded"||saved_search("[ar:Imposter]\n"+found).source!="embedded"||
       saved_search(found.substr(0,found.find("[00:11"))).source!="embedded"||
       saved_search("[00:01]Wrong song\n[00:05]Unrelated\n[00:08]Text\n[00:11]Wrong\n[00:16]Title").source!="embedded"||
       saved_search("[00:05]One two\n[00:09]Three four\n[00:12]Five six\n[00:15]Seven eight\n[00:19]Nine ten").source!="embedded")
        throw std::runtime_error("Saved search overrode local mode, identity, length or timeline evidence");
    const auto bilingual=dir/L"Artist - Inline.yrc";
    std::ofstream(bilingual)<<"[2100,1600](2100,600,0)One (3000,500,0)two\n"
                            "[4000,1700](4000,500,0)Three (4800,580,0)four\n"
                            "[6100,1200](6100,460,0)FIVE (6800,490,0)SIX\n"
                            "[8300,1400](8300,580,0)Last (9100,370,0)words";
    const std::string dual="[00:02.3]One, two 一二\n[00:04.3]Three four 三四\n[00:06.4]Five six 五六\n[00:08.6]Different lyric 另一个版本";
    auto upgrade_inline=dl::resolve_local_lyrics({},dir,"Artist","Inline",{dual},12000);
    if(!upgrade_inline.has_translation||upgrade_inline.lines[0].translation!="一二"||
       upgrade_inline.lines[2].translation!="五六"||!upgrade_inline.lines[3].translation.empty()||
       upgrade_inline.coverage().timed!=4)
        throw std::runtime_error("A matching timed upgrade dropped inline translations");
    auto mixed=dl::resolve_local_lyrics({},dir,"Artist","Inline",{"[00:02]One two 你好\n[00:04]Another line"},12000);
    if(mixed.has_translation)throw std::runtime_error("One bilingual phrase is not a translation pattern");
    auto multiple=dl::resolve_local_lyrics({},dir,"Artist","Tags",{"unrelated plain tag","[00:01]<00:01>One <00:02>Two<00:03>"},5000);
    if(!multiple.coverage().timed)throw std::runtime_error("A plain tag hid embedded timed lyrics");
    const auto excerpt=dir/L"Artist - Excerpt.yrc";
    std::ofstream(excerpt)<<"[1000,3700](1000,350,0)One (3000,800,0)two";
    auto combined=dl::resolve_local_lyrics({},dir,"Artist","Excerpt",{full},20000);
    if(combined.coverage().total!=5||combined.coverage().timed!=1||combined.lrc_offset_ms!=100||
       combined.lines.front().translation!="译文"||combined.lines.front().words.back().start_ms!=3100||
       combined.lines.back().text!="Nine ten")
        throw std::runtime_error("Timed excerpt must enrich, not truncate, full lyrics");
    std::ofstream(excerpt)<<"[1000,3700](1000,350,0)Wrong (3000,800,0)line";
    auto unrelated=dl::resolve_local_lyrics({},dir,"Artist","Excerpt",{full},20000);
    if(unrelated.coverage().total!=5||unrelated.coverage().timed)
        throw std::runtime_error("An unrelated short excerpt replaced the entire song");
    std::ofstream(excerpt)<<"[5000,2500](5000,350,0)Three (6200,700,0)four";
    auto partial=dl::resolve_local_lyrics({},dir,"Artist","Excerpt",{"[offset:100]\n[00:01.100]<00:01.100>One <00:02.500>two<00:04.100>\n"+full.substr(full.find("[00:05"))},20000);
    if(partial.coverage().total!=5||partial.coverage().timed!=2||partial.lines[0].words[1].start_ms!=2500||
       partial.lines[1].words[1].start_ms!=6300)
        throw std::runtime_error("Complementary word timings did not merge");
    auto audio = base / L"music.wav";
    std::string artist = "歌手", title = "でも";
    std::ofstream(dir / L"歌手 - て\u3099も.lrc") << "profile";
    auto resolve = [&](std::vector<std::string> embedded) {
        return dl::resolve_local_lyrics(audio, dir, artist, title, embedded);
    };
    std::ofstream(dir / L"でも.lrc") << "lower priority exact profile filename";
    assert(resolve({}).source == "profile_lyrics" && resolve({}).lines.at(0).text == "profile");
    std::ofstream(dir / L"歌手 - 尾声....lrc") << "[00:00]ESLyric association";
    std::ofstream(dir / L"歌手 - 尾声.lrc") << "[00:00]Different track";
    const auto dotted_title = dl::resolve_local_lyrics(audio, dir, "歌手", "尾声...", {});
    assert(dotted_title.source == "profile_lyrics" && dotted_title.lines.at(0).text == "ESLyric association");
    std::ofstream(dir / L"歌手. - 尾声.lrc") << "[00:00]Artist with a period";
    const auto dotted_artist = dl::resolve_local_lyrics(audio, dir, "歌手.", "尾声", {});
    assert(dotted_artist.source == "profile_lyrics" && dotted_artist.lines.at(0).text == "Artist with a period");
    auto tagged = resolve({"[ar:No words]", "tag"});
    assert(tagged.source == "embedded" && tagged.lines.at(0).text == "tag");
    assert(resolve({"None"}).source == "profile_lyrics");
    assert(dl::resolve_local_lyrics({}, dir, artist, "Missing", {" \tNone\r\n"}).lines.empty());
    assert(resolve({"None", "Real lyrics"}).lines.at(0).text == "Real lyrics");
    assert(resolve({"[00:00]None"}).source == "embedded");
    int metadata_reads=0;
    auto load_tags = [&]{
        ++metadata_reads;
        return std::vector<std::string>{"Full metadata"};
    };
    auto read_after_cache = [&](std::vector<std::string> embedded){
        return dl::resolve_local_lyrics(audio, dir, artist, title, embedded, 0, load_tags);
    };
    assert(read_after_cache({"Cached metadata"}).lines.at(0).text == "Cached metadata");
    assert(metadata_reads == 0);
    assert(read_after_cache({}).lines.at(0).text == "Full metadata");
    assert(metadata_reads == 1);
    assert(dl::resolve_local_lyrics(audio, dir, artist, title, {}, 0, load_tags, []{return true;}).lines.empty());
    assert(metadata_reads == 1);
    std::ofstream(base / L"music.txt") << "txt";
    assert(resolve({"tag"}).source == "sidecar_txt" && resolve({"tag"}).lines.at(0).text == "txt");
    assert(read_after_cache({}).source == "sidecar_txt" && metadata_reads == 1);
    std::ofstream(base / L"music.lrc") << "lrc";
    assert(resolve({"tag"}).source == "sidecar_lrc" && resolve({"tag"}).lines.at(0).text == "lrc");
    fs::resize_file(base / L"music.lrc", 2 * 1024 * 1024);
    assert(resolve({"tag"}).source == "sidecar_txt");
    auto subdir = dir / L"て\u3099も";
    assert(fs::create_directory(subdir));
    std::ofstream(subdir / L"新曲.lrc") << "nested";
    assert(dl::resolve_local_lyrics({},dir,"でも","新曲",{}).lines.at(0).text == "nested");
    assert(dl::resolve_local_lyrics({},dir,"でも.","新曲",{}).lines.empty());
    std::ofstream(base / L"outside.lrc") << "Outside the lyrics folder";
    const auto unsafe = dl::resolve_local_lyrics({}, dir, ".. ", "outside", {});
    assert(unsafe.lines.empty() && unsafe.source.empty());
    auto unavailable_dir = dl::resolve_local_lyrics({}, base / L"music.lrc", artist, title, {});
    assert(unavailable_dir.lines.empty() && unavailable_dir.source.empty());
    fs::remove_all(base); // This process exclusively created the test directory and every file in it.
}

#ifndef SS_LYRICS_PARSER_ONLY
static void window_tests() {
    DWORD warmed_gdi_objects=0;
    for (int i = 0; i < 3; ++i) {
        dl::DesktopLyricsWindow window;
        auto c = dl::default_config();
        window.set_document(dl::parse_lrc("[00:00]原文\n[00:00]译文\n[00:04]下一行"));
        window.set_playback(true,true,1000);
        c.enabled = true;
        const HWND previously_active = GetActiveWindow();
        window.apply_config(c);
        HWND hwnd = window.hwnd();
        assert(IsWindowVisible(hwnd) && window.snapshot().at("translation_line") == "译文");
        window.set_playback(true,true,4500);
        assert(window.snapshot().at("current_line") == "原文");
        assert(GetActiveWindow() == previously_active);
        const LONG_PTR required = WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED | WS_EX_TOPMOST;
        assert((GetWindowLongPtrW(hwnd,GWL_EXSTYLE) & required) == required);
        assert(SendMessageW(hwnd,WM_MOUSEACTIVATE,0,0) == MA_NOACTIVATE);
        assert(SendMessageW(hwnd,WM_NCHITTEST,0,0) == HTCLIENT);
        c.locked = true;
        window.apply_config(c);
        assert(GetWindowLongPtrW(hwnd,GWL_EXSTYLE) & WS_EX_TRANSPARENT);
        assert(SendMessageW(hwnd,WM_NCHITTEST,0,0) == HTTRANSPARENT);
        c.locked = false;
        c.width = 420;
        c.x = 100000;
        c.y = 100000;
        window.apply_config(c);
        assert(!(GetWindowLongPtrW(hwnd,GWL_EXSTYLE) & WS_EX_TRANSPARENT));
        RECT bounds{};
        GetWindowRect(hwnd,&bounds);
        MONITORINFO mon{sizeof(mon)};
        assert(GetMonitorInfoW(MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST),&mon));
        assert(bounds.left >= mon.rcWork.left && bounds.top >= mon.rcWork.top &&
               bounds.right <= mon.rcWork.right && bounds.bottom <= mon.rcWork.bottom);
        window.set_playback(false,false,0);
        assert(!IsWindowVisible(hwnd));
        window.set_playback(true,true,4500,true);
        assert(IsWindowVisible(hwnd) && window.snapshot().at("current_line") == "下一行");
        wchar_t class_name[128]{};
        assert(GetClassNameW(hwnd,class_name,128) != 0);
        const auto module = reinterpret_cast<HINSTANCE>(GetClassLongPtrW(hwnd,GCLP_HMODULE));
        window.shutdown();
        assert(!IsWindow(hwnd));
        WNDCLASSEXW window_class{sizeof(window_class)};
        assert(!GetClassInfoExW(module,class_name,&window_class));
        const DWORD gdi_objects = GetGuiResources(GetCurrentProcess(),GR_GDIOBJECTS);
        if(i==0)warmed_gdi_objects=gdi_objects;
        else assert(gdi_objects<=warmed_gdi_objects);
    }
    std::cout << "Desktop lyrics Win32 lifecycle checks passed\n";
}
#endif

#ifdef SS_LYRICS_PARSER_ONLY
int main() {
#else
int main(int argc,char** argv) {
#endif
    try {
        config_tests();
        parser_tests();
        alignment_tests();
        resolver_tests();
    } catch(const std::exception& e) {
        std::cerr<<e.what()<<"\n";
        return 1;
    }
#ifndef SS_LYRICS_PARSER_ONLY
    // Single-pixel 24-bit BMP. Normalizing a dark red must yield a readable warm tint.
    unsigned char bmp[58] = {'B','M',58,0,0,0,0,0,0,0,54,0,0,0,40,0,0,0,1,0,0,0,1,0,0,0,1,0,24};
    bmp[56] = 96;
    auto tint = dl::cover_accent(bmp, sizeof bmp);
    assert((tint >> 16 & 255) >= 220 && (tint & 255) < 180);
    bmp[54] = bmp[55] = 96;
    assert(dl::cover_accent(bmp, sizeof bmp) == 0);
    assert(dl::cover_accent(bmp, 3) == 0);
    if (argc == 2 && std::string_view(argv[1]) == "--window") window_tests();
#endif
    std::cout << "Desktop lyrics tests passed\n";
}
