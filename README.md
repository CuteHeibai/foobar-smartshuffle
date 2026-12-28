# foobar2000 二维随机偏好

用一个二维小球调整本地歌单的播放顺序。

**← 极少听　最常听 →　　↑ 风格跳跃　↓ 风格相似**

两个方向可以组合，中心为均衡随机。偏好只改变先后顺序，每轮仍会覆盖歌单中的全部歌曲，不自动重复已经尝试过的曲目。

[下载 v1.0.33](https://github.com/CuteHeibai/foobar-smartshuffle/releases/tag/v1.0.33) · [反馈问题](https://github.com/CuteHeibai/foobar-smartshuffle/issues) · [开发说明](docs/development.md)

## 安装完整版

[下载 Windows x64 中文安装程序](https://github.com/CuteHeibai/foobar-smartshuffle/releases/download/v1.0.33/foobar-smartshuffle-full-1.0.33.exe) · [核对 SHA-256](https://github.com/CuteHeibai/foobar-smartshuffle/releases/download/v1.0.33/SHA256SUMS.txt)

1. 准备已有的 **foobar2000 2.25.8 x64 便携版**，确认目录中有 `foobar2000.exe` 和 `portable_mode_enabled`。
2. 在该播放器安装 [Columns UI](https://www.foobar2000.org/components/view/foo_ui_columns) 和兼容的 JSplitter，组件说明见 [Verdant](https://github.com/superziper/verdant-foobar2000-theme)。新版界面需要 Microsoft Edge WebView2 运行时。
3. 运行安装程序，选择播放器所在的可写目录。安装程序会正常退出目标播放器并备份配置、歌单和受影响组件。完成后手动打开播放器。

安装程序自带安装所需的 Python、分析运行时、UI Wizard、主题和界面。foobar2000 主程序、Columns UI、JSplitter、ESLyric 需自行提供。本地同步歌词可直接显示。桌面歌词在新版中的设置与操作尚未全部接入。

## 日常使用

- **播放与搜索**　双击歌曲播放，Ctrl＋K 搜索。点击封面进入歌词页，点带时间的歌词行可跳转。Esc 返回上一级。
- **待播顺序**　右键歌曲或点「待播与更多」。选「下一首播放」会把原有插播顺延，选「加入队尾」会排在已有插播之后。重复添加逐次保留，先播插播项，再接回原列表。拖动序号或输入目标位置可以排序，Ctrl＋Z 撤销上一次队列编辑。
- **歌单**　按 Ctrl＋N 新建歌单。首页「更多」可将当前歌曲加入歌单、整单待播或查看稍后听。Ctrl＋单击多选歌曲，长按并拖动可调整可编辑歌单的顺序。
- **智能随机**　点播放栏的偏好按钮，用鼠标或方向键调整小球。预览默认包含优先待播，点「应用」后从下一首生效。取消会保留原顺序。右键播放模式图标可改用顺序播放、列表循环或单曲循环。
- **个人记录**　收藏和稍后听可通过歌曲菜单管理。按 Ctrl＋逗号进入设置，查看「个人与统计」。
- **封面**　优先使用本地正面图。缺图时会尝试 MP3 内嵌碟面图和已匹配的联网封面缓存，无需改写音乐文件。

每个歌单分别保存偏好与轮次。播放开始即计入本轮，手动重播、上一首和单曲循环允许重复。排序、改名或浏览其他歌单不会清空轮次。风格分析在本地完成，未分析的歌曲优先使用流派标签。

## 更新和恢复

从 v1.0.33 起仅发布完整版。手动安装只需下载 EXE。发行页的同版 `full` ZIP 供播放器内更新使用。历史独立版不会自动切换到完整版。要改用新版界面，请先满足上述安装条件并手动安装。

安装备份默认保存在播放器目录的 `smartshuffle-backups` 下。恢复时退出播放器，在对应时间的备份目录运行 `restore.ps1`。单独运行恢复或 ZIP 内的脚本需 Python 3.10 或更高版本。

[界面操作](web/README.md) · [更新机制](docs/updates.md)

## 开发

源码使用 C++20、foobar SDK、JSplitter JavaScript 和隔离的 Python 分析运行时。

```powershell
.\scripts\fetch-deps.ps1
.\scripts\build.ps1 -TestsOnly
.\scripts\build.ps1
.\scripts\build-analyzer.ps1
npm --prefix web ci
npm --prefix web run build
.\scripts\package-public.ps1
```

[开发约束](AGENTS.md) · [目录与构建](docs/development.md) · [测试说明](docs/verification.md)

本地声学相似度不连接网易云推荐服务。主题改编自 [superziper/Verdant](https://github.com/superziper/verdant-foobar2000-theme)，项目与 Spotify、网易云无关联。

自有源码采用 [MIT](LICENSE)。依赖及素材许可见 [第三方声明](THIRD-PARTY-NOTICES.md)。
