# Video Note

Video Note 是一款在本机运行的视频学习笔记工具，提供 Windows 桌面端和网页版。可以导入视频与字幕，或在看课时通过悬浮窗截图、提问、写随记。笔记保存在本机，支持导出 Markdown。

[完整使用指南](docs/guide.md) · [实时记录](docs/guide.md#悬浮记录) · [AI 整理](docs/guide.md#ai-整理)

## 快速开始

在 Windows x64 上安装 Git 和 Node.js 24，然后打开 PowerShell。

```powershell
git clone https://github.com/zY-12138-oss/video-note.git
cd video-note
npm.cmd ci
npm.cmd run desktop
```

以后也可以双击根目录的「启动桌面版.cmd」。关闭主窗口会收至托盘，右键托盘图标选择「退出」可完全关闭。

使用网页版时，先退出桌面端，在项目根目录运行 `npm.cmd start`，打开 [本机页面](http://127.0.0.1:4317)。请避免两个实例同时写入同一数据目录。

第一次使用，可以导入本地 MP4 和 SRT 字幕，点击字幕定位视频，添加章节后导出笔记。这个流程无需配置 AI 或下载识别模型。

## 可选功能

按需在项目根目录运行对应的 PowerShell 命令，完成后重启应用。Paraformer 和增强 OCR 需要 Python 3.11。

| 功能 | 安装命令 |
| --- | --- |
| Whisper 离线转写 | `./scripts/setup/setup-whisper.ps1` |
| Paraformer 中文实时转写 | `./scripts/setup/setup-paraformer.ps1` |
| 增强字幕 OCR | `./scripts/setup/setup-ocr.ps1` |
| 平台视频处理工具 yt-dlp | `./scripts/setup/setup-platform.ps1` |

要只共享一个浏览器标签页，请按[扩展安装与配对说明](docs/guide.md#只共享一个浏览器标签页)加载 `extension/`。

## 数据与隐私

源码版默认将笔记、媒体、登录信息和设置保存到 `data/`。API 密钥以明文存储在 `data/settings.json`。请勿提交或公开分享数据目录。

AI 功能可选。配置接口后，新导入的项目可能自动向该接口发送标题、时间戳与字幕。实时记录在选择 AI 整理或随记答疑时才会发送相关材料。请先核对内容与接口费用。

## 开发与测试

| 目录或文件 | 用途 |
| --- | --- |
| `server.js` | 本机 HTTP 服务入口和路由 |
| `src/platform/` | 平台解析与登录 |
| `src/media/` | 音视频处理、语音转写和 OCR |
| `src/database/` | SQLite 项目库与笔记迁移 |
| `src/services/` | 实时记录历史与悬浮窗 |
| `src/ai/` | 学习笔记整理 |
| `public/`、`desktop/`、`extension/` | 前端、Electron 桌面端和浏览器扩展 |
| `scripts/` | 环境安装、Python 和 Windows 运行脚本、界面检查 |
| `tests/` | Node.js 自动化测试 |
| `docs/` | 使用指南 |

- `npm.cmd test` 运行自动化测试，使用模拟服务和本地生成的媒体。
- `npm.cmd run test:desktop` 使用临时数据检查桌面端与悬浮窗，运行前请从托盘退出应用。
- `npm.cmd run dist` 构建 Windows x64 安装包。需要随包提供的可选工具和模型应先安装到项目目录。
