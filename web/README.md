# SmartShuffle 新版播放器

在仓库的 `web` 目录执行下列无窗口命令（Node.js 22.18 或更高版本）。

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run build
```

- `../build/web/SmartShuffle-preview.html` 是可以离线打开的单文件预览。曲目、歌单、时间轴和偏好顺序均使用固定的演示数据。预览不播放声音，不读写播放器资料。
- 预览左上角的红点暂停并关闭演示，黄点收起演示，两者都能点击还原或按 Esc 返回。绿点切换浏览器全屏。嵌入播放器时沿用原生标题栏的关闭、最小化和最大化按钮。
- `../build/web/index.html` 和 `notices.txt` 供完整版打包使用。启动后直接打开新版。标题栏只保留三个窗口按钮，其余区域可拖动。首页 Esc 保持在播放器内。
- 悬停或用 Tab 聚焦可查看操作提示。菜单内用上下方向键选择，Home 和 End 跳至首尾，Esc 关闭并返回原按钮。歌词行可提示跳转时间。
- 按 Ctrl＋K 搜索歌曲、歌手或专辑。清除搜索或从专辑详情返回时会回到上次浏览的位置。Esc 优先关闭当前浮层或返回上一页。
- 点击右上角齿轮打开「常用」，可切换播放模式和随机策略，控制桌面歌词，打开迷你播放器、聆听统计、稍后听、智能合集或当前歌曲菜单。播放栏图标和待播列表标题随播放模式变化。右键播放模式图标，或聚焦后按上下方向键，可直接选择智能随机、顺序播放、列表循环和单曲循环。
- 按 Ctrl＋逗号直接打开「设置」，可进入外观、播放与音频、桌面歌词、快捷键、个人与统计、重复文件体检、高级和软件更新。「菜单」里有文件、编辑、视图、播放、音乐库、帮助和新建歌单。
- 设置、工具和菜单在新版内展开。右键歌曲或点「待播与更多」，可直接下一首播放或加入队尾。单曲的「更多播放方式」里可替换优先插播或播放相似歌曲，多选时可直接替换优先插播。「加入歌单」可在同一页选择目标或新建歌单。在可编辑歌单内还可切换到移动模式。左右方向键可进入和返回子菜单。重复加入会保留每个位置，先播插播项，再回到原列表。右键或点省略号调整顺序，也可拖动序号、Alt＋上下箭头移动、Delete 移出。点队列行的省略号可直接输入目标位置，队列中的 Ctrl＋Z 可撤销最近一次编辑。
- 「文件与标签」及原生工具按来源分组。搜索框可按分组名或命令名称筛选，按 Esc 清除筛选。删除、移除和清空仍需确认。
- 「现在就听」将大封面、曲目信息和控制键放在一起。右侧可切换「接下来」和「精选」。精选中的圆点与箭头只切换推荐内容。
- 首页可直接新建歌单（Ctrl＋N）。点旁边的「更多」可将当前歌曲加入歌单、整单待播或查看稍后听。首次打开后，旁边的文字提示会收起。歌单页的「更多」提供整单待播和智能合集。整单待播可多选，按勾选顺序或智能随机加入队首、队尾，保留重复曲目。从歌单封面右上角或「管理歌单」可直接添加文件、添加文件夹、设置文件夹同步或设置续播来源。
- 从顶部导航进入歌曲、专辑、歌单、收藏或最近播放时，播放控制收至导航下方。歌单页按封面排列，声波标记表示播放来源。点「定位当前播放」可在列表中找到当前歌曲。双击歌曲播放，Ctrl＋左键多选，长按调整普通歌单顺序。
- 悬停进度条可预览时间，松开滑块后才跳转。点首页大封面或顶部播放条的封面打开歌词，手动浏览后可点「回到当前歌词」，也可等待五秒恢复跟随。队列顶部显示当前曲目和播放状态。
- 方向键可微调偏好点，Enter 应用，Esc 取消。有优先待播歌曲时，偏好预览默认包含待播队列，取消会保留原顺序。首页「接下来」可直接管理优先插播，支持上下移动、移除、清空和撤销。Alt＋方向键调整顺序，Delete 移除当前待播项。
- 封面优先读取播放器正面图。MP3 只有内嵌碟面图时会使用它。缺少本地封面时，新版读取同一首歌的联网匹配缓存，并在后台匹配完成后刷新缺图，不改写音乐文件。
- 运行时不需要 Node.js 或本地 HTTP 服务。WebView2 只映射播放器配置下的 `verdant/web` 目录。构建时从经典界面的 `core/tokens.js` 读取颜色、字体和圆角，从已锁定的前端依赖收集许可。
- WebView 消息由版本号、请求编号、操作名和参数组成。只在主线程处理已知操作。曲目身份沿用 RawPath 加子曲目，歌单按 GUID 定位。预览归属和应用校验由 Engine 管理。客户端没有调度算法。

## 本机便携测试

准备好仓库内的便携测试副本、常规完整版组件、分析运行时和前端后，在仓库根目录运行 `.\.venv\Scripts\python.exe -B scripts\build_web_trial.py`。每次在 `build` 下创建带时间戳的新目录，保留整个目录并双击其中的 `foobar2000.exe` 即可试用。目录含本机已有的第三方程序，仅供本机测试。

这个副本默认打开新版界面，使用独立的空白配置。点击「前往添加音乐」从文件菜单添加歌曲或文件夹。歌单和设置留在测试目录的 `profile` 下。

## 动效

精选切换时保留上一张封面，直到新封面淡入。队列滑出途中可再次点击按钮反向打开。点击封面切换歌词页时，支持视图过渡的 WebView2 会在两个位置之间缩放同一张封面。暂停播放时歌词背景停止移动。

开启系统或播放器的减少动态效果选项后，页面、队列、偏好和歌词会直接切换。切到后台也会停用动画。切换系统选项无需重启。

## 字体与排版

英文与数字采用仓库 `assets/fonts/` 中的 Inter Regular、Medium 和 SemiBold。构建时按 `source.json` 校验原文件，用 `wawoff2` 压缩后内嵌到两个 HTML，并附带字体许可。中文沿用微软雅黑 UI，日文假名优先使用本机 Yu Gothic UI。页面不联网取字，也不向系统注册字体。

字体和字号定义在 `theme/verdant/core/tokens.js`。播放时间使用等宽数字，列表长标题在列内省略。当前歌曲标题根据字宽和可用空间计算滚动距离与时长，开启减少动态效果时改用省略号。

嵌入版只在自己的 WebView2 环境内使用灰度文字抗锯齿，减少细小中文笔画的彩色边缘。小图标使用不随图形尺寸缩放的描边。系统字体和 Windows 的文字显示设置保持原样。

## 预览封面

`sleeves.png` 是用内置 imagegen 生成的预览图集，以 CSS 选取各封面。仅预览引用，无用户图片或商业唱片素材。生成提示词如下。

```text
Create ONE editorial photography contact sheet as an album artwork atlas. Wide canvas 3:2 ratio, exact 3 columns and 2 rows of 6 different perfectly square full-bleed art photos / illustrations touching edge to edge. No margins or borders or gaps. No type, lettering, text, symbols, logos, record mockups or discs. Each square is an independent, modern, iconic album cover that looks amazing at small sizes. Large bold compositions and diverse colors.
Top left: indie summer pop, a striking analog photograph of a tiny lone figure in bright red on a rolling grass-green hill beneath a huge billowing ivory white cumulus cloud in deep cobalt blue sky.
Top middle: bright orange red poppies with delicate dark stems against a warm pale cream background, an editorial macro photograph with soft motion blur, striking composition.
Top right: atmospheric photo from a train of electric blue Tokyo at night with warm lights, blurry horizontal light trails, large dark silhouettes, rich cinematic grain.
Bottom left: a minimalist graphic art print of a soaring huge vermilion sun cut by layers of deep wine colored angular rolling dunes, on a pale pink sky. rough paper grain.
Bottom middle: black and white 35mm photograph of layered hazy alpine mountains and three small birds in flight, bold high contrast.
Bottom right: atmospheric fine grain analog photograph of a coral orange and peach coastal sunset on a deep midnight teal ocean, headland jutting out from the right edge, a small golden sun on right third reflected in the waves, a few tiny seabirds above the water.
Make a perfect aligned 3 by 2 full bleed grid with no gutters.
```
