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
| `scripts/install.py` | 两版安装、备份、失败恢复 |
| `scripts/package_public.py` | 公开安装包、许可、校验清单 |
| `tests/` | 核心、主题、安装与宿主接口测试 |

`build/`、`dist/`、`vendor/`、`.venv/` 和 `test-player/` 为本地产物，不提交。根目录 [AGENTS.md](../AGENTS.md) 定义必须保持的行为约束。

## 构建环境

Windows x64，Visual Studio 2022 的 C++ v143 工具集，Windows SDK 10.0.22621.0，Node.js，Python。分析工具使用项目隔离的 Python 3.13 环境；安装／恢复脚本要求 Python 3.10+。

```powershell
.\scripts\fetch-deps.ps1
.\scripts\build.ps1 -TestsOnly
.\scripts\build.ps1
.\scripts\build-analyzer.ps1
```

原生输出为 `build/foo_smartshuffle.dll`。分析运行时输出为 `build/analyzer/smartshuffle-analyzer/`。只改原生代码或主题时，可以复用未变动的分析运行时。

## 调度与预览

每个歌单按 GUID 保存偏好、轮次、已尝试集合及剩余顺序。曲目以路径和子曲目编号识别。排序采用两轴加权的不放回抽样，中心均匀随机。生成后保存完整顺序，统计变化不重排当前轮。`store.json` 在常规播放与切歌时按脏标记与 2 秒窗口合并并在后台线程原子写入（崩溃或断电时最多丢失最近 2 秒内的轮次或计数变更）；退出、切换播放模式、恢复默认布局、切换外观及备份恢复等关键路径强制同步落盘（保留 `MOVEFILE_WRITE_THROUGH`）。

频率分数为 `ln(1 + 累计次数) + 2 × ln(1 + 近30天次数)`，再转换为歌单内相对排名。有效收听按实际播放时间累计，门槛为 60 秒和半曲时长的较小值，暂停、跳转不计入时长。

风格轴依照上一首的声学特征及标签逐首计算，片段由宿主解码器按子曲目边界获取。缓存键包含路径、子曲目、大小、修改时间及分析版本。动态风格排序为 O(n² × 特征维度)。

界面操作流程为 `open → preview → apply/cancel`。拖动约 150ms 后生成预览，同次使用固定种子。应用须匹配预览 token 和 Engine revision。主题和独立窗口复用该流程。

## 本地接口

接口版本为 1。`scripts/bridge.py` 提供客户端示例。独立客户端在 `profile/smartshuffle/commands/` 写入唯一 ID 的 JSON 请求，响应从 `replies/` 获取并清理。主题使用自己的握手通道，避免互相覆盖。

常用操作：`state`、`open`、`preview`、`apply`、`cancel`、`restart`、`scan_pause`、`playback_mode`。独立窗口入口为 `native_preferences`；更新操作为 `update_check`、`update_open`、`update_config`。新增命令应由原生层校验参数、曲目身份及过期状态。

更新检查完全在后台进行，结果经 UI 线程的 tick 消费。详见 [更新机制](updates.md)。

### 桌面歌词

两版共用原生悬浮窗，默认关闭。完整版可用底栏「词」按钮控制显示，右键或 Shift+F10 打开菜单。两版均可用原生「播放 → 随机偏好」菜单和可绑定的 `desktop_lyrics_toggle`、`desktop_lyrics_lock`。锁定时窗口穿透，仍可从菜单和快捷键解锁。拖动主体改变位置，拖动左右边沿改变宽度，拖动中可用 Esc 取消或 Enter 应用。

Bridge v1 的 `desktop_lyrics` 接收 `enabled`、`locked`、`mode`（`bilingual`／`double`／`single`）、`karaoke_fill`、`font_bold`、`font_size`（18–56 pt）、`color_preset`、`opacity`（0.3–1）、`offset_ms`（±10,000 毫秒）、`width`（420–1400 逻辑像素）、`x`、`y` 和 `reset_position`。设置写入 `store.json` 的同名对象。应答与快照另外给出 `visible`、`has_lyrics`、`source`、`current_line` 和 `translation_line`。正值时间偏移会让歌词提前显示。

后台按本地音频同目录的 LRC／TXT、内嵌标签、`profile/lyrics/` 的顺序查找。播放远程曲目时可用宿主已缓存的标签和本机歌词目录。当前缺少歌词或正在显示 profile 歌词时，该目录的变化会触发重查，兼容分次写入。换曲会取消旧查找并丢弃过期结果。暂停时歌词时间轴固定，暂停中跳转会立即更新。Windows 客户区动画关闭时直接落位。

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

在 `dist/public-release/` 生成 `full`、`core` ZIP、原生组件包和 `SHA256SUMS.txt`。两个 ZIP 在根目录带 `edition.json`，安装后将类型记录到 `profile/smartshuffle/installation.json`，供更新选择使用。

字体在 `before_config_read` 阶段通过 `AddFontResourceExW(FR_PRIVATE)` 加载，使 GDI 与主题在初始化时可使用 Inter。字体文件位于个人配置的 `smartshuffle/fonts/`，单独组件包也提供组件内的备用字体目录。不写系统字体注册表。

`full` 安装主题、UI Wizard 及完整运行时，并将支持的字体配置迁移为微软雅黑 UI。`core` 只安装原生组件、运行时、项目窗口字体及类型标记。单独的组件包使用原生偏好窗口，分析运行时另装。

版本号集中于 `src/version.hpp`；主题握手及测试期望需同步调整。包脚本读取原生版本，README 和发行说明写对应版本。发布使用草稿上传全部资源，确认两版上传完成后再公开，避免启动检查获取半成品。

发行说明只保留用户能理解的改动。测试命令见 [测试说明](verification.md)；包含用户环境信息的执行报告留在本地 `build/`。


## 交互绘制与界面切换

指针移动只记录小球目标，约每 16ms 合并一次绘制；偏好预览仍独立延迟约 150ms。静态面板与文字缓存为位图，每帧恢复后绘制小球，拖尾按时间插值采样并在 120ms 内消散。帧合并参考 [Motion frame](https://motion.dev/docs/frame) 与 [batcher 源码](https://github.com/motiondivision/motion/blob/main/packages/motion-dom/src/frameloop/batcher.ts)。曲目拖动从静态场景克隆整行作为浮层，原位置保留占位；采用长按激活，超过移动阈值但未到长按时间的手势也会消费释放事件，防止误播放。浮层思路参考 [dnd-kit Drag Overlay](https://dndkit.com/legacy/api-documentation/draggable/drag-overlay/)，不引入这些库。

`play_playlist` 接受歌单 GUID，由原生 Engine 验证非内部歌单及非空内容。智能模式继续剩余集合，手动插队保留；重复点击正在播放的来源不会重开轮次。主题不自行生成顺序。

底部播放按钮、全屏播放按钮和空格键共用 `ssPlayOrPause()`。**播放中或暂停中**（`fb.IsPlaying || fb.IsPaused`）直接调用 `fb.PlayOrPause()` 并立即重绘底栏（此时与原生 `pc->play_or_pause()` 等价，无需智能起播逻辑，可避免跨桥往返延迟）；**停止状态**仍发送原生 `play_pause`，由 Engine 优先播放手动队列或从保存的随机剩余顺序／上次续播位置起播。明确点击某一首歌曲仍按用户选择播放。

`play_library` 直接读取 SDK 音乐库，不通过桥接传输全量曲目，也不合并仅出现在歌单内的文件。使用独立隐藏来源 `__smartshuffle_library__`，与歌手／搜索结果的 `__verdant_np__` 分开轮次；停止后清理临时来源。长按由已收到的鼠标按下／松开事件确定，移动事件提供的左键标志用于检测丢失的松开；不以全局按键轮询作为起拖条件。事件参数参见 [JSplitter 鼠标回调](https://dima-lur.github.io/jsplitter/module-Callbacks.html#on_mouse_move)。

完整版的一键原版／新版切换由 `scripts/switch-mode.ps1` 正常退出目标实例，再由 `switch_mode.py` 在离线状态保存当前界面分支并应用另一分支，最后重启。原版基线只从同一目标最早的、安装前组件不存在的有效备份建立；升级不覆盖基线。界面文件与白名单 SQLite 行分支保存，歌单、统计、音频输出不进入分支。原版启动只保留切换入口，不创建 Engine、分析、联网任务或加载私有字体。不要把个人基线打进发行包。

## 软件内更新

`update_install` 是用户确认下载、安装并重启的新命令；保留旧 `update_download` 的浏览器下载语义以兼容 bridge v1。检查、下载分别使用后台任务；状态通过 `update.phase`、`downloaded`、`total` 和 `last_result` 提供，重复动作合并。没有点击安装动作时，不会退出播放器。

下载使用异步 WinHTTP 请求，按流校验 SHA-256 和字节数。取消只通知工作线程，由同一请求所有者在发起 API 返回后关闭句柄，并等待最后的 `HANDLE_CLOSING` 回调，再释放上下文及缓冲区；参见 [WinHTTP 并发要求](https://learn.microsoft.com/windows/win32/winhttp/concurrency-in-winhttp)。

已安装的 `update-helper` 五个文件先复制到任务目录，独立助手从该副本运行，避免安装过程中替换自身。安装包里的脚本不会导入或执行。准备阶段完成路径、类型、哈希和 ZIP 检查后才退出目标；离线阶段重新验证并持有读取锁，再调用本地安装器。安装器备份助手和受影响文件，配置快照排除下载任务目录。更新结果可在重新启动后读取。
