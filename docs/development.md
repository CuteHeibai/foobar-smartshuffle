# 开发说明

## 结构

| 路径 | 职责 |
| --- | --- |
| `src/core.*` | 无宿主依赖的权重、相似度、轮次与序列化 |
| `src/native.cpp` | foobar SDK 回调、队列、来源歌单、bridge v1 |
| `src/personal_store.hpp` | 播放历史会话、收藏／稍后听、分页和持久化格式 |
| `src/native_dialogs.*` | 独立二维偏好窗口、更新窗口 |
| `src/updater.hpp`、`src/update_policy.hpp` | 后台 HTTPS 检查、版本和安装包选择 |
| `src/scanner.*`、`analyzer/` | foobar 解码、片段抽取、本地声学分析与信息索引 |
| `src/lyrics_host.*` | ESLyric 子面板承载 |
| `src/desktop_lyrics.*`、`src/desktop_lyrics_parser.hpp` | 桌面歌词分层窗口、本地歌词匹配和 LRC 时间轴 |
| `assets/fonts/` | Inter 字体、原始许可和来源校验值 |
| `theme/verdant/` | 完整版 JSplitter 界面，视觉规范见 [界面设计规范](design.md) |
| `web/` | 完整版可选的 React 与 TypeScript 界面、离线预览和构建脚本 |
| `src/web_frontend.cpp`、`src/web_bridge.inl` | WebView2 生命周期、主线程请求、后台曲库快照和封面缩略图 |
| `scripts/install.py` | 两版安装、备份、失败恢复 |
| `scripts/package_public.py` | 公开安装包、许可、校验清单 |
| `tests/` | 核心、主题、安装与宿主接口测试 |

`build/`、`dist/`、`vendor/`、`.venv/` 和 `test-player/` 为本地产物，不提交。根目录 [AGENTS.md](../AGENTS.md) 定义必须保持的行为约束。

## 构建环境

Windows x64，Visual Studio 2022 的 C++ v143 工具集，Windows SDK 10.0.22621.0，Node.js，Python。分析工具使用项目隔离的 Python 3.13 环境；安装／恢复脚本要求 Python 3.10+。

```powershell
.\scripts\fetch-deps.ps1
Push-Location web
npm ci --ignore-scripts --no-audit --no-fund
npm run build
Pop-Location
.\scripts\build.ps1 -TestsOnly
.\scripts\build.ps1
.\scripts\build-analyzer.ps1
```

原生输出为 `build/foo_smartshuffle.dll`。分析运行时输出为 `build/analyzer/smartshuffle-analyzer/`。只改原生代码或主题时，可以复用未变动的分析运行时。

新版界面使用 Node.js 22.18+ 构建。MSBuild 优先使用本机 NuGet 缓存的 WebView2 SDK 1.0.2957.106，缺少时可通过 `fetch-deps.ps1` 获取同版本到 `vendor/webview2`。组件静态链接加载器。只有用户从完整版「视图 → 体验新版播放器」打开界面时才创建 WebView2 控制器，运行时由系统提供。公开版随播放器启动新版界面。

打包脚本从 `build/web/` 选取 `index.html` 和 `notices.txt`。修改前端或 `theme/verdant/core/tokens.js` 后须重建。单独打开 `build/web/SmartShuffle-preview.html` 可预览固定示例，它没有音频输出和宿主连接。WebView 数据目录位于 `profile/smartshuffle/webview2-cache`，安装备份忽略该目录。

## 调度与预览

每个歌单按 GUID 保存偏好、轮次、已尝试集合及剩余顺序。曲目以路径和子曲目编号识别。排序采用两轴加权的不放回抽样，中心均匀随机。生成后保存完整顺序，统计变化不重排当前轮。`store.json` 在常规播放与切歌时按脏标记与 2 秒窗口合并并在后台线程原子写入（崩溃或断电时最多丢失最近 2 秒内的轮次或计数变更）；退出、切换播放模式、恢复默认布局、切换外观及备份恢复等关键路径强制同步落盘（保留 `MOVEFILE_WRITE_THROUGH`）。

频率分数为 `ln(1 + 累计次数) + 2 × ln(1 + 近30天次数)`，再转换为歌单内相对排名。有效收听按实际播放时间累计，门槛为 60 秒和半曲时长的较小值，暂停、跳转不计入时长。

风格轴依照上一首的声学特征及标签逐首计算，片段由宿主解码器按子曲目边界获取。缓存键包含路径、子曲目、大小、修改时间及分析版本。动态风格排序为 O(n² × 特征维度)。

界面操作流程为 `open → preview → apply/cancel`。拖动约 150ms 后生成预览，同次使用固定种子。应用须匹配预览 token 和 Engine revision。主题和独立窗口复用该流程。

## 本地接口

接口版本为 1。`scripts/bridge.py` 提供客户端示例。独立客户端在 `profile/smartshuffle/commands/` 写入唯一 ID 的 JSON 请求，响应从 `replies/` 获取并清理。主题使用自己的握手通道，避免互相覆盖。

常用操作：`state`、`open`、`preview`、`apply`、`cancel`、`restart`、`scan_pause`、`playback_mode`。独立窗口入口为 `native_preferences`；更新操作为 `update_check`、`update_open`、`update_config`。新增命令应由原生层校验参数、曲目身份及过期状态。

更新检查完全在后台进行，结果经 UI 线程的 tick 消费。详见 [更新机制](updates.md)。

### 待播与搜索结果

`queue_add` 默认追加到手动待播队尾。状态带 `queue_insert_next: true` 时可以传入 `position: "next"`，将所选歌曲按传入顺序放在已有待播之前。两种操作均保留当前来源和正在播放的歌曲。原有 `play: true` 仍表示立刻插播，优先于位置参数。未声明能力的组件不显示新增入口。

状态提供 `playlist_queue_modes` 时，歌单页头和右键菜单通过 `queue_add_playlists` 发送 `playlist_guids`。可选字段 `queue_order` 支持 `follow`（跟随当前模式）、`native`（歌单原序）和 `smart`（按当前偏好对本批智能排序）。`position` 支持 `tail` 和 `next`。省略两项时延续 v1 的原序追加行为。成功响应包含实际采用的方式、位置和条目数。智能排序使用后台工作线程，提交前校验歌单内容，保留重复曲目和已有手动队列，不切换来源、播放模式或重开轮次。

状态提供 `queue_preference` 时，完整版随机偏好窗口的 `open` 和 `preview` 均传入 `include_queue: true`，不提供单独的范围开关。旧客户端未指定范围的新会话继续只调整来源。Engine 单独保存待播原始标识序列与排列索引，包含重复项、手动单曲和缓冲区，不把托管接续项当作点歌。待播非空时，`preview.tracks` 展示待播的前 8 项，`preview.queue_count` 给出参与重排的数量。待播为空时显示来源预览。应用前同时校验 token、来源、revision、预览前缀和待播顺序。播放推进或队列变化时丢弃失效的预览，重新计算后需再次确认。

Engine 向宿主提交最多 256 个手动待播条目，后续条目按序补入。状态中的 `queue` 和 `queue_page` 均按完整队列返回，`queue_buffered` 是尚未交给宿主的条目数。使用 `queue_play` 点播手动待播项时，`index` 和 `track_id` 必须与当前队列一致。播放会取走指定位置的条目，并保留其余待播顺序。

`play_match` 直接播放搜索结果时可切换到临时列表。主题用 RawPath 与子曲目标识曲目。存在可用的 `return_source` 时，`return_source` 命令的 `play: false` 允许当前曲继续播放，后续按原来源安排。顺序模式分别保留当前播放曲目与来源位置，状态快照和 `queue_page` 共用该位置。明确加入的重复曲目仍按用户选择播放。

搜索立即显示本地结果，增强搜索等待最多 8 秒。取消、超时和重新输入后依据请求编号忽略迟到的结果。歌词文档读请求与后台找词分别处理，等待满 12 秒时，仅对可读取的歌词文档提供重读入口，尚无文档时保留后台查找提示。播放、编辑等写请求未确认时不能自动重发。

### 桌面歌词

两版共用原生悬浮窗，默认关闭。完整版可用底栏「词」按钮控制显示，右键或 Shift+F10 打开菜单。两版均可用原生「播放 → 随机偏好」菜单和可绑定的 `desktop_lyrics_toggle`、`desktop_lyrics_lock`。锁定时窗口穿透，仍可从菜单和快捷键解锁。拖动主体改变位置，拖动左右边沿改变宽度，拖动中可用 Esc 取消或 Enter 应用。

Bridge v1 的 `desktop_lyrics` 接收 `enabled`、`auto_search_eslyric`、`experimental_lyrics`、`online_lyrics`、`align_lyrics`、`locked`、`mode`（`bilingual`／`double`／`single`）、`karaoke_fill`、`font_bold`、`font_size`（18–56 pt）、`color_preset`、`opacity`（0.3–1）、`offset_ms`（±10,000 毫秒）、`width`（420–1400 逻辑像素）、`x`、`y` 和 `reset_position`。设置写入 `store.json` 的同名对象。应答与快照另外给出 `visible`、`has_lyrics`、`source`、`current_line` 和 `translation_line`。正值时间偏移会让歌词提前显示。

新版 `desktop_lyrics.experimental_lyrics` 是逐字歌词与 AI 对齐的总开关。缺失或非法值按关闭处理。原有子选项、版本锁定和缓存保持不变。关闭时跳过逐字专用文件、版本查询、预取和 AI，增强型 LRC 只向悬浮窗及主题提供逐句数据。缺词时的 ESLyric 补词仍取决于 `auto_search_eslyric`。切换或恢复配置会取消旧任务、清空内存中的预取结果，重新读取当前曲目并使旧文档版本失效。旧组件未返回此字段时，主题保留原界面和行为。

后台按本地音频同目录的 LRC／TXT、内嵌标签、`profile/lyrics/` 的顺序查找。播放远程曲目时可用宿主已缓存的标签和本机歌词目录。当前缺少歌词或正在显示 profile 歌词时，该目录的变化会触发重查，兼容分次写入。换曲会取消旧查找并丢弃过期结果。暂停时歌词时间轴固定，暂停中跳转会立即更新。Windows 客户区动画关闭时直接落位。

完整版在后台解析本地歌词。Bridge v1 快照的 `lyrics_revision` 标记当前文档版本，`lyrics_loading` 表示查找中。主题按需发送 `lyrics_document`，附 `track_id`（RawPath 加子曲目）、`revision` 和从 0 开始的 `offset`。切歌或版本变化时返回 `stale`。响应中的 `lyrics.lines` 以秒表示时间，已折算 LRC 文件偏移，同时间戳的译文紧随原文。存在 `lyrics.next` 时继续分页。主题在播放时叠加用户偏移，丢弃旧请求。右栏和全屏均由主题绘制，旧版子面板仅在迁移时隐藏。保留原生 `lyrics_panel` 接口兼容旧客户端。

完整版的 `auto_search_eslyric` 默认关闭，开启后即使悬浮窗关闭也会补词。本地查找结束并持续约 400 毫秒无有效内容时，主线程调用 ESLyric 的 `RequestLyric` 提交异步搜索。首次调用失败后，若同一曲目仍缺词，至少间隔两秒再试一次。调用成功后即使没有匹配结果，本次播放也不再请求。ESLyric 按自己的策略自动保存，Smart Shuffle 通过配置目录监听加载 LRC。自动补词打开且没有手动锁定时，普通模式也可采用同名的已保存同步 LRC。若已有歌词，至少三个不同原文行须按顺序匹配，两版各至少 75% 的原文行相同，已有时间轴的对应句在计入文件偏移后须相差不超过 1.5 秒。此比较在读取文件的工作线程完成，不会发起额外请求。

开启实验功能后，逐字行可含 `words`，每项依次为 Unicode 码点起点、码点数量、开始秒数、结束秒数。行和词都已叠加文件及单曲偏移。主题仅再叠加全局偏移。普通行不模拟逐字进度。明文 YRC 支持 `[行起点,时长](词起点,时长,标记)文本` 的毫秒时间，同目录 KRC、QRC 交给 `analyzer/lyrics.py` 处理，转换为同一时间格式。KRC 使用相对时间，QRC 使用绝对时间。输入及解压结果各限制为 1 MiB。格式参考 [AMLL 格式说明](https://amll.dev/en/guides/lyric/formats) 和 [LDDC 的容器说明与实现](https://github.com/chenmozhijin/LDDC/tree/main/LDDC/core/decryptor)。二进制兼容性由生成的容器样本验证，未经各厂商版本实测。

完整版 Bridge v1 新增 `lyrics_policy` 和 `lyrics_offset`，两者均要求当前 `track_id`。前者接收 `policy`（auto、instrumental、hide、vocal），后者接收整数 `offset_ms`（±10000）。配置按路径与子曲目保存在 store.json 的 `lyrics_policies`、`lyrics_offsets`，恢复默认时移除该项。纯音乐和隐藏模式均暂停本组件的查找。自动模式优先保留歌曲旁及内嵌歌词。

共享歌词目录按文件名、可用的 ar/ti 标签和时间轴末尾校验。已知歌手时，单曲名文件必须提供吻合的 ar。未知歌手且无 ar 时仍兼容单曲名文件。歌曲旁文件和内嵌标签视为用户关联。RequestLyric 不返回候选列表，无法对第三方插件内部搜索排序。

完整版的 `desktop_lyrics.online_lyrics` 与 `align_lyrics` 默认关闭。在线搜索并行查询网易云音乐、QQ 音乐、[LRCLIB](https://lrclib.net/docs) 和 [AMLL TTML DB](https://github.com/amll-dev/amll-ttml-db)。LRCLIB 按歌名、歌手搜索，时长差不超过 3 秒且分数至少 90 才成为候选。优先解析 [Lyricsfile](https://lrclib.net/lyricsfile) 毫秒词时间，格式异常回退到 LRC。AMLL 公开索引每日刷新，在本机按歌名、歌手和可用的专辑筛选，最多请求两个最近版本。录音编号 ISRC 只在本机比较，同编号允许跨专辑匹配，编号冲突时跳过。多歌手曲目可用曲名补查，再在本地核对完整署名。状态字段 `lyrics_search` 记录搜索阶段和来源结果，`lyrics_quality` 表示使用中的时间轴等级。保留主唱和译文，不把和声当成主唱。新平台通过歌曲目录核对歌名、歌手、版本和时长，再按编号取 YRC 或 QRC。若本机 AMLL 索引能通过专辑或 ISRC 确认唯一 QQ 音乐编号，可直接使用该编号。QRC 的位序和标准 DES 的差异对照 [LDDC 格式实现](https://github.com/chenmozhijin/LDDC/blob/main/LDDC/core/decryptor/tripledes.py) 核对。服务返回异常会进入 lyrics_search，不当成数据库无歌词。ESLyric 的独立搜索仍由插件处理。实验功能和两个联网选项都开启时，已有普通歌词也可请求一次 ESLyric 补词。插件只公开整体请求状态，按落盘格式识别 YRC、QRC，不把未保存解释成平台无结果。逐字覆盖通过 lyrics_coverage 返回 total、timed 和 ai，要求一行至少有两个有效的文本起点，首尾相距至少 80 毫秒，且有正时长的片段覆盖至少 80% 的有效字符。空白和标点不足以构成第二个起点。lyrics_alignment 的 partial 表示仍有行缺少逐词时间。

Bridge v1 的 `lyrics_versions` 给出候选摘要，`lyrics_selected` 表示已采用版本，`lyrics_choice` 表示锁定项。`lyrics_version` 仅在实验功能开启时可用，需提交当前 track_id、revision 及 choice，空串自动、local 限本地、refresh 重新查询，其他值须匹配已缓存候选。按路径、子曲目和录音元数据的哈希缓存最多六版，自动模式七天后复查，锁定项优先保留。自动模式会比较有实际文字的词时间、覆盖范围和译文。质量相当时优先采用核验过的搜索结果，同精度的刷新结果可替换旧版本。保留锁定版本，原有逐字时间优先于估算。短片段只按原文和时间补入完整逐句稿，用户锁定的版本仍然优先。网易云对同一首歌最多取三个已核实的发行编号，QQ 音乐最多取两个。服务出错时停止试探后续编号，保留已经取到的逐句稿。下一句在八秒内时等待句界。预取只读实际队列或原生轮次的首项。切歌或切换策略后丢弃旧请求，AI 还需核对原文档版本。

在本机核对原文时，工作进程只接收最多 512 行、20,000 字节的原文作为 `reference`，在构造任何联网请求前移除此字段。比较时忽略空格、标点和署名，按连续四个字符的重合度判断。足够长且明显冲突的候选需要另一个独立来源印证，单条预取结果也需复核。自动选择且允许联网时，如果本机原文足以排除所有缓存候选，可以提前重查。仍有冲突时写入空的 `.reviewed` 文件，用修改时间限制同曲 24 小时内的自动重查，手动刷新不受影响。多位歌手可先按主要署名补查，再校验完整署名。QQ 音乐没有 QRC 时可读取返回的同步 LRC。

`align_lyrics` 使用本地 Whisper tiny 模型缓存，对带时间轴的歌词按行匹配原文和识别词，保留已有词时间、译文及未匹配行。无时间轴的纯文本仍需全文匹配。双行顺序颠倒时优先把有词时间的行作为原文。主题和桌面歌词播放时显示补偿为提前 70 毫秒，暂停时取消，不写入文件或用户偏移。无歌词时使用 Silero VAD 分段抽样，不据此写入永久分类。音频和歌词仅用于本地处理。模型目录为 HF_HOME 或默认用户 Hugging Face 缓存下的 `hub/models--Systran--faster-whisper-tiny/snapshots/<revision>`。成功对齐的词时间按音频内容与歌词时间轴摘要在本机缓存，不覆盖用户文件。若切歌或策略改变，取消子进程并丢弃旧代结果。打包需使用配套的原生组件、主题和分析器。

逐字对齐只在实验功能和对应子开关启用时运行。非提示识别能与原文互证时可使用中日文读音。对难辨认的句子，先在歌曲里找出至少三个不同的可靠片段，再用同一句原文对比时长相近、唱词不同的其他片段。英语提示保留词首空格，最多额外读取句首之前的 320 毫秒。重复片段只有在原文相同且音频波形分段相关时才能转移已测量的时间。

相似副歌只用于发现冲突。同一时间窗内，只有当另一句在全句和差异字词上都有明显更强的音频证据，才撤销可疑的对齐。完全相同的唱词出现在多处时，要求多词证据同时减弱且整句差距足够大。每曲最多额外比较 96 次，保留无提示识别已完整核对的原文。撤销时同时撤下关联的句首校正，保留逐句文本和用户设置。

当连续多句的时间存在偏差时，在四句或五句的重叠片段里核对中间句的词位置。新补入的句子还需通过单独音频片段的比对。分析器私有结果中的 `boundaries` 保存原始句首和复核后的句首，单位为毫秒。原生端核对原文、原位置、词时间、顺序及相邻偏移，按连续至少三句的片段应用。已具备词时间的行和手动偏移受保护。缓存摘要包含算法版本，时间调整和词时间一起校验。关闭实验功能后仍从原始歌词读取逐句时间。

### 个人记录

完整版通过插件设置的“启用播放历史、收藏和稍后听”复选框启用，默认关闭。开关由独立的 SDK cfg_bool 保存，首选项支持应用、取消和重置；`personal_config {enabled:bool}` 供本地接口控制同一设置，`snapshot.personal.enabled` 供主题统一判断。关闭统计记录会收尾当前历史会话并暂停新增记录，已有数据保留；播放中开启只从当时开始计时。独立插件版不增加这些页面。

个人页面关闭时不得发起页面／标记查询，不保留个人按钮占用的宽度；状态刷新不得反复清空普通列表的选择或拖动。停用时只在功能切换的那次刷新清理个人页面、手势和过期请求。

数据保存在 `profile/smartshuffle/personal.json`，格式版本为 1，曲目标识沿用 RawPath 加子曲目。安装器升级不覆盖此文件，备份／恢复包含其原始内容。不能把该文件打进发行包。

常规状态的 `personal` 只有 revision、三个计数、当前曲目的收藏／稍后听标记、错误信息、历史启用状态及一条当前播放事件。当前事件的 listened 会变化，但不会每次增加 revision。主题合并同 event_id 的进度，不重新请求整页；新增／结束事件和成员变更才使分页与标记缓存失效。

| 命令 | 参数与结果 |
| --- | --- |
| `personal_list` | kind 为 history／favorites／later，offset 默认 0、limit 默认 50，上限 100；返回 response.personal 的 items、total、offset、revision |
| `personal_flags` | tracks 为最多 256 个曲目标识；返回每首的 favorite／later 布尔标记 |
| `personal_set` | kind 为 favorites／later，tracks 为最多 1024 个曲目标识，value 为布尔值；省略 value 只允许单曲并由原生层切换 |

个人页面复用 `queue_add` 和原生上下文菜单，不把 JSON 元数据伪造为 SDK 句柄。浏览不切换来源；列表爱心标记使用有界预取，避免逐行滚动触发跨脚本查询和整页重绘。

历史按播放事件记录，保留 90 天、最多 10,000 条。实际收听时长来自单调时钟的未暂停间隔，不累加 seek 的位置变化；有效收听门槛为 60 秒与半曲时长的较小值。自然结束与手动跳过依据 SDK 回调和启动命令区分，不能用接近总时长推断。重新启动会把未结束会话标记为 interrupted，不计算停机时间。

持久化由单个后台写任务提交，活动会话每 15 秒保存进度；退出前收尾并等待写入。保存失败保留内存数据并延后重试。未知版本或损坏文件向界面报告错误并保留原文件，禁止静默清空或用空数据覆盖。

### 听歌统计

完整版统计页从底部播放模式菜单进入。「记录听歌统计」默认开启，独立于个人页面和收藏开关。旧 `personal.json` 无需迁移，旧的 `skipped` 事件不计入确认切走次数。新事件区分主动切到另一首、重播、正常结束、停止、中断及失败；宿主未另外报告错误原因时，以播放是否已开始判定失败。

`listening_stats` 接受 `from`、`to`（闭区间本地日历日期，YYYY-MM-DD）、`order`（`score`／`plays`／`average`／`switches`）、`ascending`、`offset`、`limit`（1–50）。结果在 `response.stats`。次数升序附带当前媒体库及普通歌单里的零次曲目。当前智能随机进度独立于日期筛选，近 30 天收听分布来自原有频率统计。 `listening_stats_config {enabled:bool}` 为首选项提供同一开关。

## 默认窗口与布局

深浅配色由 `core/tokens.js` 的语义色板提供，切换入口为“视图 → 外观”。`theme_appearance` 命令校验并保存选择，主题收到状态后重建相关缓存，通过 `state.theme_color` 报告实际采用的配色。`theme.appearance` 为保存值，`theme.rendered_appearance` 为当前面板回报值。不要重映射 `RGB`／`RGBA`：封面及透明遮罩的字面黑白必须保持原值。

切换时清理场景、菜单、弹窗、卡片、骨架、圆角及坐标系位图，并更新频谱的轴线和峰值色。原生歌词宿主通过 SDK 颜色回调及通知同步背景、文字和强调色；`ui_color_darkmode` 按 SDK 约定使用黑色表示深色、白色表示浅色。外观操作不修改歌曲、轮次、窗口尺寸、字体或音频输出。独立插件版不提供主题切换命令。

完整版的默认窗口面积为所在显示器工作区的 40%，排除任务栏。原生 `state.display` 提供 `work_left`、`work_top`、`work_width`、`work_height`，由 `MonitorFromWindow` 和 `GetMonitorInfoW` 获取，不依赖主屏幕分辨率。

主题依据屏幕比例选取适合三栏的 1.45–1.85 纵横比；竖屏会进一步调整，以保持目标面积并限制单边不超过工作区的 94%。首次启用该规则及设置页恢复时应用并居中；日常启动、切换显示器和普通状态更新保留用户尺寸。缺少工作区信息时等待有效状态，不写入初始化标记。密度计算中的设计画布尺寸仅用于缩放字体和内容，不是窗口默认尺寸。

底栏歌曲信息区随窗口宽度扩展，不设置固定宽度上限；中部传输控制继续依据左右实际内容保留空间。上部分隔线保持不随密度缩放的单像素宽度，使用不透明、低对比度配色；拖动命中范围独立于线条宽度。

歌单的增删权限与排序权限分开判断：`writable` 供增删操作使用，`reorderable` 按 SDK `filter_reorder` 位判断。允许排序但禁止增删的智能歌单可以拖动，强制排序或锁定顺序的歌单继续遵从宿主限制。指针移动只更新可见行几何和选中块，不遍历完整列表。拖动损伤区域覆盖旧、新浮层与原行，使用同一包围区域提交刷新并恢复基础像素。 歌曲拖动在指针回调中直接提交 `RepaintRect(..., false)`，由宿主合并异步刷新，不再叠加脚本帧计时器。待刷区域保持一个累积包围框，直到实际绘制时消费；不能用最近一次指针位置覆盖尚未恢复的区域。接口语义见 [JSplitter RepaintRect](https://dima-lur.github.io/jsplitter/window.html#RepaintRect)。

栏位缩放开始时保留一份场景快照，拖动帧只计算内容几何并合成分区预览；松开后释放快照，完整绘制精确排版并更新歌词位置。不要在此循环重设原生窗口样式或反复查询音乐库。外层窗口尺寸变化中止当前预览并释放计时器。

列表滚轮默认距离为 72 个设计像素，运行时按界面密度缩放；旧默认 180 只迁移一次，其他自定义值保留。动画按经过时间推进，短间隔请求不等于屏幕实际刷新率。普通歌单、未分组全部歌曲和原生队列可复用最多 64 行不透明位图，按原尺寸与整数位置合成；每帧仍生成当前命中区域和曲目索引。内容、配色、尺寸或非滚动刷新会清理行缓存。仅 playlist/songs 的已裁切视口可省略随滚动重绘底栏，home/search 继续恢复底栏。

## 安装与发行

```powershell
.\scripts\package-public.ps1
```

公开发行只生成完整版。先在 web 目录运行 `npm ci` 和 `npm run build`。准备 Inno Setup 7 及简体中文语言文件，在 `build/python313` 放置 Python 3.13 x64 运行时。可通过 `-Compiler` 指定 ISCC.exe 路径。

脚本从 `src/version.hpp` 读取版本，在 `dist/release-<版本>/` 生成中文 EXE、供播放器内更新的 full ZIP 和 SHA256SUMS.txt。版本号需同步到主题握手、测试和下载链接。先以草稿上传，核对文件名、大小、哈希和上传状态后公开。历史 core 安装继续按原类型识别更新，避免覆盖现有界面。

完整版安装 UI Wizard、主题及本地分析运行时。字体按进程加载，不写系统字体注册表。

发行说明只保留用户能理解的改动。测试命令见 [测试说明](verification.md)；包含用户环境信息的执行报告留在本地 `build/`。


## 交互绘制与界面切换

指针移动只记录小球目标，约每 16ms 合并一次绘制；偏好预览仍独立延迟约 150ms。静态面板与文字缓存为位图，每帧恢复后绘制小球，拖尾按时间插值采样并在 120ms 内消散。帧合并参考 [Motion frame](https://motion.dev/docs/frame) 与 [batcher 源码](https://github.com/motiondivision/motion/blob/main/packages/motion-dom/src/frameloop/batcher.ts)。曲目拖动从静态场景克隆整行作为浮层，原位置保留占位；采用长按激活，超过移动阈值但未到长按时间的手势也会消费释放事件，防止误播放。浮层思路参考 [dnd-kit Drag Overlay](https://dndkit.com/legacy/api-documentation/draggable/drag-overlay/)，不引入这些库。

`play_playlist` 接受歌单 GUID，由原生 Engine 验证非内部歌单及非空内容。智能模式继续剩余集合，手动插队保留；重复点击正在播放的来源不会重开轮次。主题不自行生成顺序。

底部播放按钮、全屏播放按钮和空格键共用 `ssPlayOrPause()`。**播放中或暂停中**（`fb.IsPlaying || fb.IsPaused`）直接调用 `fb.PlayOrPause()` 并立即重绘底栏（此时与原生 `pc->play_or_pause()` 等价，无需智能起播逻辑，可避免跨桥往返延迟）；**停止状态**仍发送原生 `play_pause`，由 Engine 优先播放手动队列或从保存的随机剩余顺序／上次续播位置起播。明确点击某一首歌曲仍按用户选择播放。

`play_library` 直接读取 SDK 音乐库。播放全部歌曲和点播该页面的曲目共用隐藏来源 `__smartshuffle_library__`。停止和重启时保留选中的全部歌曲来源及其轮次。切换播放来源后，清理闲置的隐藏列表。长按由已收到的鼠标按下／松开事件确定，移动事件提供的左键标志用于检测丢失的松开；不以全局按键轮询作为起拖条件。事件参数参见 [JSplitter 鼠标回调](https://dima-lur.github.io/jsplitter/module-Callbacks.html#on_mouse_move)。

完整版的一键原版／新版切换由 `scripts/switch-mode.ps1` 正常退出目标实例，再由 `switch_mode.py` 在离线状态保存当前界面分支并应用另一分支，最后重启。原版基线只从同一目标最早的、安装前组件不存在的有效备份建立；升级不覆盖基线。界面文件与白名单 SQLite 行分支保存，歌单、统计、音频输出不进入分支。原版启动只保留切换入口，不创建 Engine、分析、联网任务或加载私有字体。不要把个人基线打进发行包。

## 软件内更新

`update_install` 是用户确认下载、安装并重启的新命令；保留旧 `update_download` 的浏览器下载语义以兼容 bridge v1。检查、下载分别使用后台任务；状态通过 `update.phase`、`downloaded`、`total` 和 `last_result` 提供，重复动作合并。没有点击安装动作时，不会退出播放器。

下载使用异步 WinHTTP 请求，按流校验 SHA-256 和字节数。取消只通知工作线程，由同一请求所有者在发起 API 返回后关闭句柄，并等待最后的 `HANDLE_CLOSING` 回调，再释放上下文及缓冲区；参见 [WinHTTP 并发要求](https://learn.microsoft.com/windows/win32/winhttp/concurrency-in-winhttp)。

已安装的 `update-helper` 五个文件先复制到任务目录，独立助手从该副本运行，避免安装过程中替换自身。安装包里的脚本不会导入或执行。准备阶段完成路径、类型、哈希和 ZIP 检查后才退出目标；离线阶段重新验证并持有读取锁，再调用本地安装器。安装器备份助手和受影响文件，配置快照排除下载任务目录。更新结果可在重新启动后读取。
