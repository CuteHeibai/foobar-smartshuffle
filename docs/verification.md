# 测试说明

## 完整版发布后的播放与界面回归

以下检查针对 v1.0.33 发布后的开发分支。

- `scripts\build.ps1` 和 `scripts\build.ps1 -WebFrontendTests` 均编译通过。使用 `scripts\build.ps1 -TestsOnly -Windowless` 中的滚轮单测命令单独编译并运行 `wheel_guard_tests.cpp`，有效目标、失效句柄、未映射回调、消息窥视和无关消息均符合预期。该测试使用模拟消息，不能确认实际崩溃原因。
- 在 `web` 目录执行 `npm run build` 和 `npm test`，18 项通过。根目录执行 `node --test tests/web_queue_entry.test.mjs tests/web_tool_pages.test.mjs tests/player_recovery.test.mjs`，12 项通过。`node tests/theme_tests.js` 的 28 项和 `node tests/e2e_features_5_11/native_contract.js 2` 的 11 项通过。
- `.\.venv\Scripts\python.exe -B tests\host_web_frontend.py` 在隔离播放器的正式构建与截图构建均通过。使用重复曲目测试临时来源关闭、重启、续播和自然换曲。检查全屏歌词与顶栏状态、桌面歌词开关、穿透锁定、不透明度和原值恢复。正式构建额外检查逐曲扫描命令、当前歌曲与全库扫描确认的取消。测试切换回放增益并还原，无标签写入。使用 Null Output，未测真实扬声器响度或显示器色差。

## WebView2 界面

先按 [开发说明](development.md) 编译前端与原生组件。执行 `node --experimental-strip-types --test tests/web_frontend.test.mjs` 校验曲目身份、排序、歌词时轴和偏好状态。执行 `node tests/menu_recovery_tests.js` 检查旧接口隐藏入口、标题栏高度和减少动效的传递。

隔离宿主命令为 `.\.venv\Scripts\python.exe -B tests\host_web_frontend.py`。按仓库约定确认后运行。测试使用独立桌面、临时便携副本、Null Output 和静音 WAV。先验证资源缺失时回退，再通过主题菜单启动，验证本地封面、歌词定位、播放暂停、完整顺序应用、曲库选曲、待播、退出与取消加载。宿主不会连接日常播放器。

宿主测试还会确认 Inter 的三个字重加载成功、进度条两端时间等宽。可选的 `.\scripts\build.ps1 -WebFrontendTests` 将具备截图能力的组件编入 `build/web-test/`。测试脚本在这份组件不早于常规组件时使用它，并额外用预览数据检查桌面与窄窗口的文字裁切、混排长标题的列表省略和播放条滚动复位。打包脚本仅取常规组件。

截图测试还检查了切换精选、悬停预览时间、恢复歌词跟随、定位当前歌曲、队列开关、搜索和返回时的浏览位置。通过临时页面内的 DOM 事件调用这些操作，保持日常播放器与系统输入不变。八张画面按首页、歌词、偏好、深色窄屏首页、歌曲、队列、搜索、歌单的顺序保存在 `build/web-review/`。

动效回归在临时预览中快速切换精选、在队列关闭途中重新打开、模拟系统减少动态效果的变化，检查暂停时的歌词背景、偏好退出时的预览行和连续相同提示的可见性。模拟仅限测试文档，不更改系统设置。异常时具备截图能力的组件会额外保存一张断言信息图。

本机便携测试版按 [前端说明](../web/README.md) 生成。首次打开前，运行 `.\.venv\Scripts\python.exe -B tests\host_web_trial.py --check-only` 校验最新目录的关键文件 SHA-256、常规组件、前端内容、默认输出和空白配置。经用户确认后运行 `.\.venv\Scripts\python.exe -B tests\host_web_trial.py`，只在隔离桌面的临时副本内加入测试组件和静音输出，验证首次进入新版、播放静音夹具、切回经典界面和正常退出。真实设备听感及显示器上的动效仍需人工体验。

## 本机日常版验收

新版标题栏只绘制原生窗口按钮。执行 `node tests/apple_ui_refactor_tests.js`、`node tests/theme_color_tests.js` 与 `node tests/menu_recovery_tests.js`，检查各缩放下的按钮边界、可拖动区域和菜单启动时传递的实际高度。隔离宿主还检查标题栏无多余点击区域、窄窗口播放键居中、多选操作不覆盖行内容及首页按 Esc 返回经典界面。

在日常播放器退出后，`.\.venv\Scripts\python.exe -B tests\host_web_daily.py --check-only` 校验安装文件和离线资源，在临时目录验证复制的歌单、界面配置和静音输出。只在本机使用，资料不进入仓库或发行包。

经用户确认 `.\.venv\Scripts\python.exe -B tests\host_web_daily.py` 后，在独立桌面运行两轮。第一轮用安装版原始组件和网页检查冷启动与经典界面切换。第二轮在临时副本中使用测试组件，另存标题栏和 WebView2 画面，浏览真实歌单，播放和编辑操作仅针对生成的静音夹具。两轮都关闭自动更新、联网歌词和全局快捷键。日常播放器及系统输入不参与自动操作。

第二轮保存 21 张本机资料界面、8 张静音夹具操作画面和 72 张过渡帧。检查首页大封面与待播分栏、曲库顶部播放条、歌单封面网格、窄窗几何边界及快速多选。检查齿轮中的常用、设置和菜单，在窄窗深色模式复查常用和设置，用静音夹具验证加入及移出稍后听。应用偏好后立即检查待播顺序与预览相符，再验证下一首与上一首。

`tests/host_web_frontend.py` 还会切换四种播放模式，核对列表循环和单曲循环图标，模拟页面内的 Ctrl＋逗号打开「播放与音频」，确认原设置页和返回按钮绘制后回到新版，验证播放连续性。`node tests/apple_ui_refactor_tests.js` 对照全部设置分区，检查重复状态通知不会二次打开页面，打开软件更新页不主动检查更新。

动效脚本对精选、专辑进入与返回、队列开关、偏好开关、歌词展开与收起共 9 段过渡分别取 8 帧。它暂停 WebView2 内的动画，按时间轴取样并检查进度、时长和最终状态。悬停与按压通过测试页内的临时选择器检查。另测暂停和恢复歌词背景、动画中断、页面隐藏和减少动效。分帧结果不能用于估算实际屏幕帧率。

## 快速检查

在仓库根目录运行：

```powershell
.\scripts\build.ps1 -TestsOnly -Windowless
node tests/theme_tests.js
node tests/theme_regressions.js
node tests/theme_color_tests.js
node tests/ui_geometry_regressions.js
node tests/selection_regressions.js
node tests/playlist_play_tests.js
node tests/all_songs_play_tests.js
node tests/footer_marquee_tests.js
node tests/scroll_preferences_tests.js
node tests/personal_ui_tests.js
.\.venv\Scripts\python.exe -m unittest discover -s tests -p 'test*install.py' -v
python -m unittest discover -s tests -p test_switch_mode.py
python -m unittest discover -s tests -p test_update_apply.py
```

原生测试覆盖轮次完整性、去重、偏好方向、持久化、焦点策略和更新包选择。主题测试覆盖坐标、草稿、布局、滚动、多选及菜单行为。安装测试检查界面保留、备份、回滚及路径范围。

`-Windowless` 跳过需要 HWND 的焦点策略、全局热键注册和桌面歌词窗口用例，仍运行歌词配置、解析和来源匹配用例。需要窗口验证时，先按仓库约束确认启动命令，再运行 `build\desktop_lyrics_tests.exe --window`，或运行完整的 `scripts\build.ps1 -TestsOnly`。

`build.ps1 -TestsOnly` 同时运行个人记录模型测试，覆盖独立播放事件、实际时长、分页、去重、保留期限、事务式加载和未知版本保护。`personal_ui_tests.js` 检查页面请求、过期响应、当前进度合并、跨来源入队、成员标记预取与整数像素布局。安装测试验证个人记录升级保留及备份恢复。

网络和音频检查分别运行：

```powershell
.\build\update_tests.exe --online
.\.venv\Scripts\python.exe -m unittest discover -s tests -p test_analyzer.py -v
.\.venv\Scripts\python.exe -m unittest discover -s tests -p test_metadata.py -v
```

## 宿主测试

`fixture.vcxproj` 生成仅供独立播放器副本使用的 `foo_ssfixture.dll`。`tests/host_*.py` 经 SDK 接口检查播放、插队、CUE、失败停止、窗口状态、设置和临时列表清理。`tests/host_ui_render.py` 使用 JSplitter 离屏位图检查字体与绘制边界。`tests/host_updates.py` 检查启动更新和独立偏好窗口。

`tests/host_theme_appearance.py` 自行启停测试副本，检查深浅切换、主题与歌词颜色确认、保存及重启恢复，并保留原有轮次和窗口尺寸；运行前先退出测试副本。浅色菜单、圆角和坐标系的实际位图包含在 `host_ui_render.py` 中。

这些脚本只应针对项目的 `test-player/` 运行。完成后执行 `tests/host_cleanup.py` 并正常退出副本，不把测试组件带入日常安装。

`host_all_songs_play.py` 在已运行、使用空输出的副本内检查 SDK 音乐库播放、歌手／搜索结果来源隔离、暂停续播、插队和临时列表清理。可通过 `SS_LIBRARY_PROFILE` 选择项目的 `build/core-player/profile` 检查空库拒绝路径。`host_ui_render.py` 还检查长标题位图裁切、分隔线的实际单像素覆盖和 2560×1440 栏位缩放帧的绘制次数与耗时。

`host_pointer_hold.py` 自行启停测试副本，通过完整脚本鼠标回调、真实 JS 定时器、普通及允许排序的智能歌单与 GDI 浮层检查长按和原生排序指令；只临时创建测试歌单，不模拟鼠标输入，也不修改音频文件。

`host_update_bootstrap.py` 要求先在测试副本放入基于旧版源码的更新补丁、旧版主题和本地助手，检查只新增内置更新入口、下载进度与取消退出。`host_in_app_update.py --target-version <已发布版本>` 会实际从 GitHub 下载、正常退出、备份、安装并重新打开测试副本，再核对播放状态和输出。两者都会自行启停副本，运行前先退出副本并选择空输出；不针对日常播放器运行。

`python -B .\\tests\\host_playlist_queue.py` 需按仓库约定确认后执行。使用隔离桌面、独立播放器和生成的静音音轨，检查歌单页头与右键的入队顺序、来源接续、重复条目、锁定歌单、超过宿主队列容量的补入、移除、换序和点播。另用 81 项待播和 16 首来源余曲，从页头加入队尾，经底栏打开随机偏好、拖动并应用，比对前 8 项预览、右栏可见顺序、SDK 队列与连续切歌结果。检查宽窄窗口均无待播复选框，拖动和预设均包含待播，取消时保留原顺序。另验 512 项跨缓冲区重排、失效预览、自由偏好和待播结束后的来源接续。主题交互和布局另用 `node tests/theme_tests.js`、`node tests/playlist_play_tests.js` 及 `node tests/ui_geometry_regressions.js` 核对。

播放检查先将测试副本设为空输出，避免占用日常使用的音频设备。`host_playlist_play.py` 要求副本已经运行，使用生成的 WAV 检查整张歌单播放、暂停续播、重复点击、插队接回及原生模式。`host_integration_switch.py --original-backup <安装前备份目录>` 自行启停副本，经原生菜单执行两次切换，检查原版后台停用、新版布局恢复以及当前歌单、轮次、音频输出保留。它只读取输入备份，将必要界面内容复制到测试副本。

`host_drag_frames.py` 自行启停独立副本，在 2560×1440 离屏位图上测量歌曲浮层帧耗时、刷新请求派发延迟和整页重建次数。它直接调用脚本鼠标回调，不发送系统鼠标输入；测量结果保留在本地 `build/drag-frames-acceptance.json`。

`host_scroll_frames.py` 在独立副本内检查每格滚轮距离、可见行边界和真实 `on_paint` 回调耗时；等待启动与封面预热后再测，不在计时回调中额外绘制第二帧。它不模拟系统鼠标输入，数据保存在本地 `build/scroll-frames-acceptance.json`。

`host_random_start.py` 自行启停空输出副本，调用真实底栏播放及空格键脚本回调，检查从随机剩余队列首项起播、暂停续播、手动插队优先及原生模式。使用生成的 WAV，结束后还原原有个人记录、调度存储和测试脚本。

`host_personal.py` 自行启停空输出副本，使用项目生成的 WAV 检查历史、暂停与 seek、自然结束与手动切歌、重复播放、保存失败恢复、重启持久化和未知版本文件保护。同时通过 SDK 首选项实例检查开关默认关闭、应用与取消，以及关闭后停止记录、运行中启用和数据保留。`host_personal_ui.py` 通过完整 JSplitter 回调与真实 SDK 句柄检查三个页面、分页、收藏／稍后听、跨来源入队与不同窗口尺寸的裁切。两者完成后关闭功能并还原原有个人数据和调度存储，不更改音频文件。

桌面歌词使用 `python -B tests/host_desktop_lyrics.py --edition full` 和 `--edition core` 分别验收。两个命令从便携测试副本准备空输出宿主，在独立 Win32 桌面上启动，并使用生成的 WAV、FLAC 和 LRC。宿主用例覆盖来源优先级、播放和暂停时的跳转、切歌后热加载及追加写入、窗口样式、锁定热键、自然结束和重启配置恢复。加 `--stage-only` 可先核对便携副本与输出设备配置。

为完整版加 `--eslyric` 可使用测试副本的 ESLyric 1.0.6.7 和离线歌词源，验证一次搜索、切歌、保存 LRC、空文件及只有时间戳的歌词补全。测试保留旧版 `enable_script_control` 标记，覆盖这类安装中的自动搜索。测试还使用含 `LYRICS=None` 的生成曲目，验证播放中读取手动关联保存的 LRC，以及缺词时触发搜索并保存。测试用 SDK 首选项实例设置自动保存和来源，以上改动均针对临时测试配置。沿用启动命令的确认要求。

逐字歌词可用 `.venv\Scripts\python.exe -B -m unittest discover -s tests -p "test_lyric*.py"` 检查多歌手、歌曲编号冲突、逐句回退、原文互证、时间窗口和计数逻辑。在 VS x64 开发环境运行 `python -B tests/windowless_session.py` 检查原生解析、逐字片段合并、句首校正、派发与预取。`--eslyric` 宿主用例还检查同精度优先使用搜索版、用本机原文排除冲突、手动切回本地以及普通模式读取匹配的保存版。

实际播放验收须先确认启动命令、歌曲范围和联网范围。以下命令共用独立副本、空输出与隔离桌面，依次运行。

- `python -B tests/host_lyrics_live.py` 使用两首公开样曲的元数据和生成的静音音轨，验证联网、暂停、回拖、版本切换与离线缓存。
- `python -B tests/host_lyrics_live.py --local` 只读检查指定的 1 至 12 首本地对照曲。按顺序将事先核对的曲目标识 UTF-8 SHA-256 写入 `build/lyrics-live/allowlist.json` 数组。首次播放时同时启用在线查询和本地对齐，记录逐字时间首次就绪的耗时及真实绘制。随后关闭对齐复查在线与缓存来源，再离线复测未命中和仅补齐部分行的版本，检查重启后的词时间与缓存。用平台片段补充已有全文时，核对本地逐行原文、时间和插入的逐字起点。分阶段复测不计入首播比例。
- `python -B tests/host_lyrics_live.py --coverage` 按已有授权读取 `build/lyrics-live/coverage-allowlist.json`。文件包含 `control`、`sample` 两个互斥的摘要数组，分别最多 12 和 100 首。独立抽样时应先确定曲库范围、去重方法和随机种子，锁定名单，再开始播放，同时启用实验功能、联网和本地对齐。对照曲与独立样本分开报告。不得用通过的歌曲替换失败项，未授权时不创建名单。验收结束后关闭临时名单，保留忽略目录内的统计结果。

独立抽样可调用 `tests/lyric_coverage.py` 的 `independent_sample(eligible, controls, seed)`。函数只接受预先筛选好范围的元数据，每行提供 `token`（曲目标识摘要）、`artist` 和 `title`。先确定非空种子，再抽样。歌名与歌手按 NFKC、大小写和空白归一，去重并排除同名同歌手的对照曲。缺标签时用曲目标识摘要保留独立样本。相同输入和种子得到固定的 100 个摘要，与播放次数和传入顺序无关。不根据歌词状态筛选。函数不读取曲库或写入名单。

单曲达标要求有至少两行非空原文，至少 80% 的原文行有多个可见词起点，并在正常播放时观察到实际绘制的高亮向前移动。若来源合并分行，按本地原文和时间定位各行已经显示的词，不能用一小段逐字预览代替整曲。译文、空白和无时长的片段不算词时间。随机样本的目标是全部入选曲目中至少 90% 达标。无结果、超时和纯音乐仍保留在分母，纯音乐另计。移动和覆盖检查不衡量每个字与人声的实际听感。两首公开控制曲或定向样本的比例不能代表整个曲库。

桌面歌词与全部歌曲重启测试共用固定路径 `build/isolated-acceptance-player/foobar2000.exe`，使 Windows 防火墙可以复用该路径的决定。两种测试串行执行，每个场景创建全新配置，退出后清理自己的副本。目录已存在时拒绝覆盖。可运行 `python -B tests/test_isolated_host.py` 做无窗口目录检查。

`python -B tests/host_all_songs_resume.py` 会多次启动隔离播放器，须先确认。它按主题点歌流程构建生成曲目的全部歌曲来源，验证智能随机、原生顺序、普通歌单和跨歌单排队后重启续播。对比来源、曲目标识、播放进度、轮次和手动队列，随后清除夹具待播项，检查来源中的下一首。

使用 `node --test tests/scene_consistency_tests.js` 检查页切换、弹层合成、对比度、跨曲目歌词和动画。经启动确认后可运行 `python -B tests/host_record_room.py --monitor-pages --background --isolated`，在独立桌面和固定路径副本上用生成的 WAV、双语 LRC 和测试专辑标签做离屏 GDI 验收。播放中检查主题歌词、打开偏好、连续拖动、返回歌词及侧栏。拖动计时覆盖模拟鼠标移动和直接绘制，不代表显示器帧率。

- 长标题放在横幅、选中行或彩色卡片时，检查末尾淡出区域是否保留原底色。浅色和深色都需检查播放按钮的字形。按钮按最终绘制字形测量，核对首页、歌曲列表、智能合集和设置中的中文标签没有缺字。
- 在小窗口手动打开歌词栏，切换到最大化再恢复，检查右栏及主内容区的位置和字体。隔离脚本在 1920 像素及以上宽度模拟两轮尺寸变化，检查六组标签的字体测量和两种尺寸的布局一致性。
- 浅色音乐库播放时进入全屏，确认控件、菜单和随机偏好使用深色配色，退出后恢复浅色。侧栏仅有歌词和队列两个标签，不显示 ESLyric 原生面板。
- 在播放过程中反复展开和关闭二级菜单，同时让播放进度、跑马灯和列表高亮刷新。检查菜单外沿和两次刷新之间的区域。
- 按住偏好小球停顿超过 150 毫秒后继续拖动，期间不得发出新的预览请求。松手只提交最终坐标一次，旧预览不可应用。
- 从普通窗口进入全屏，检查最大化后不会再次播放封面飞入动画。切换封面与歌词视图时复用目标尺寸的圆角遮罩。

## 发布检查

- 两版均能加载原生组件，启动更新不阻塞播放；离线、无更新和发现更新三种状态行为正确。
- 独立版在没有界面依赖的副本内打开二维窗口；拖动只改草稿，取消保留顺序，应用与预览一致。
- 完整版保留歌词默认显示、原生菜单和音频输出。大窗口、小窗口与高 DPI 下文字和图像留在各自区域内。
- 安装、升级和恢复保留应保留的设置；独立版不改字体和界面。
- 安装包不包含个人缓存、路径、测试组件或无分发许可的第三方文件；校验值与上传资源一致。

鼠标手感、设备输出及显示器上的视觉效果在对应环境中检查。单元测试和离屏绘制各自覆盖其测试目标。
