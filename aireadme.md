# aireadme — AI Agent 快速上手指南

> 面向 AI 编码助手的项目说明。读完本文件即可开始改代码，无需全量扫描。

## 项目是什么

「灵绘台」：AutoDL ComfyUI API 的桌面客户端（Windows），用于提交图/文/音频生视频任务。
两种形态：**GUI**（`cmd/h3api-gui`，WebView2）和 **CLI**（`cmd/h3api-cli`），共用 `client/` 核心包。

- 语言：Go 1.26，唯一第三方依赖 `github.com/webview/webview_go`
- 前端：`web/ui.html`（HTML+CSS，无框架）+ `web/js/*.js`（按域拆分的原生 JS 模块）+ `web/player.js`（独立视频播放器模块），均经 `//go:embed` 打进 exe
- 平台：仅 Windows（`internal/win` 直接调 Win32 API）

## 构建与测试

```bash
go build -ldflags "-H windowsgui" -o h3api-gui.exe ./cmd/h3api-gui   # 构建 GUI（-H windowsgui 去控制台窗口；或直接运行 build-gui.bat）
go build ./...                     # 编译全部（含 CLI）
go vet ./...
go test ./...                      # 单元测试；集成测试需 H3API_IT=1（会产生真实计费任务，慎用）
node --test tests/ncanvas.test.mjs # 前端画布组装逻辑的 Node 无头测试（vm 沙箱加载 ncanvas.js，无需依赖）
```

GUI 运行需要同目录（或 exe 目录）有 `config.json`；找不到时回退到 `internal/app/default_config.json` 内嵌模板（**token 为空，exe 不烘焙真实 token**，首启需在设置页填写）。

**发布打包（`build-dist.bat` → `build-dist.ps1`）**：单文件 exe 打进 `dist\`，并在桌面创建「h3api 生图」快捷方式（指向 `dist\一键生图.bat` 启动器，无控制台窗口）。依赖 Go + PowerShell + 一套 MinGW-w64 gcc 工具链（`winget install -e --id BrechtSanders.WinLibs.POSIX.UCRT` 可装）。**不能用 MSVC 的 `cl.exe` 作 C 编译器**：Go 自己的 `runtime/cgo/cgo.go` 里硬编码了 gcc 风格参数（`-Wall -Werror -std=gnu90`），`cl` 会直接报 D8021 拒绝。所以 `build-dist.ps1` 用 gcc 编 C、g++ 编 `webview.cc`，仅把 MSVC 的头文件/库目录挂进 `INCLUDE`/`LIB`。注意 `CGO_ENABLED=0` 会把 `webview_go` 的所有源文件按构建约束全部排除，直接报 "build constraints exclude all Go files"，构建 GUI 必须开 cgo。`.ps1` 需带 UTF-8 BOM（否则 PowerShell 5.1 按 ANSI 读中文，解析直接断在反引号处）；生成的 `.bat` 必须是 ASCII + CRLF（`Set-Content -Encoding UTF8` 会加 BOM 且只用 LF，cmd 解析 LF 的 `.bat` 会冒出莫名其妙的命令错误）。

## 目录布局

```
cmd/h3api-gui/   GUI 入口（main.go + rsrc 图标资源 syso，syso 必须与 main 包同目录）
cmd/h3api-cli/   CLI 入口
client/          核心包：Config、LoadConfig/ParseConfig、提交/轮询/下载；
                 provider.go 平台抽象（新平台实现 Provider + RegisterProvider）
internal/
  app/           应用组装：App 结构体聚合所有依赖，New(w, cfg, cfgDir)、
                 Bind(w) 分发三个 bind 文件（bind_config/bind_task/bind_data）、
                 serveStaticDirs、emit、LoadGUIConfig、embed default_config.json
  catalog/       工作流目录（Workflow、autodlWorkflows、SubmitInput、BuildParams）+ 平台注册表
  store/         持久化 Store：history / presets / promptlib / settings / modpresets / assets + SanitizeFileName
  task/          任务队列 Queue（不依赖 webview，EmitFunc/flash 回调注入）+ calcCost 费用估算
  win/           Win32 封装：FileDialog（打开/保存对话框）、FlashWindow（任务栏闪烁）
web/
  web.go         embed 前端资源，HTML() 按 jsOrder 顺序替换 ui.html 的 <!--APP_JS--> 占位符
  ui.html        界面骨架：CSS 主题变量 + 6 个标签页（生成/模块生成/提示词/资产库/历史/设置）
  player.js      独立视频播放器模块（IIFE，自注入 CSS），只暴露 window.VPlayer.create(src)
  js/            前端 JS 模块，按 jsOrder 注入：player → util → components → gen → prompts → history → settings → modgen → assets → main
```

## 架构一图流

```
web/js (JS)  ──window.goXxx()──▶  internal/app bind_*.go  ──▶  store / task / client / catalog
           ◀──window.onTasks()──  task.Queue emit 回调（Go→JS 唯一推送通道）
```

- JS 调 Go：`webview.Bind` 注册的 `goXxx` 函数，**JS 侧一律 `await window.goXxx(...)`**
- Go 推 JS：只有 `emit(w, "onTasks", tasks)` 一个通道，由 `task.New` 时注入的 EmitFunc 回调发出，队列状态变化时推送完整快照
- 本地媒体预览与 UI 下发：`serveStaticDirs` 在 `127.0.0.1:随机端口` 起静态服务，`/` → 完整 UI 页面（启动主题在服务端注入，避免闪烁；main.go 用 `Navigate` 加载，比 SetHtml 的巨型 data URL 快；`SetHtml` 仅作配置加载失败的回退）、`/files/` → 输出目录、`/prompts/` → 提示词效果图目录、`/presets/` → 预设参考文件目录、`/assets/` → 资产库目录；基址经 `goGetCatalog` 的 `file_base` / `prompts_base` / `presets_base` / `assets_base` 下发
- 依赖方向：`cmd → internal/app → {catalog, store, task, win, client, web}`；`internal/task` 不知道 webview 的存在（回调注入解耦）

## 前端 JS 模块（web/js/）

| 文件 | 职责 |
|---|---|
| `util.js` | 公共工具：`$`、`esc`、`setStatus`、`promptEl`/autoGrow/`setPrompt`、`beep`、`makeMediaEl`、`fileName`、瀑布流布局、放大预览（pvOpen/pvOpenList） |
| `components.js` | 可复用 UI 组件工厂：`el`/`mkBtn`/`cardFoot` 按钮、`createPromptBox`/`bindPromptBox` 提示词文本框（标签+自适应高度+字数统计）、`wireModal` 弹层、`dlgAlert`/`dlgConfirm`/`dlgPrompt` 通用对话框（Promise 风格，替代原生 confirm/alert，danger 红按钮） |
| `gen.js` | 生成页全部逻辑 + 全局状态变量（CATALOG/PLATFORM/FILE_BASE/PROMPTS_BASE/images/audios/videos）：平台/工作流/参考文件/提交/任务列表/预设 |
| `prompts.js` | 提示词库页：列表/搜索/新建/编辑/效果图上传/从预设与历史导入 |
| `history.js` | 历史记录页：瀑布流渲染、播放器挂载 |
| `settings.js` | 设置页：主题切换（applyTheme/autoTheme）、Token/并发/超时/输出目录保存 |
| `modgen.js` | 模块化生成页：按 MiniMax H3 官方结构分模块（主体定义/创作目标/保留分析/细节/镜头动作/声音/其他），另有快捷变量卡（var_hairstyle/var_outfit/var_scene，组装时并入对应官方段落，样式用虚线暖色卡片区分）；每模块独立预设 + 组合预设（module="combo" 整套快照），预览区下方按指南规则实时 lint，「生成」用组装提示词走 submit()（参数共用生成页状态） |
| `assets.js` | 资产库页（assets.json + assets/ 目录，内容哈希去重）：图片/音频/视频资产的添加（选文件/拖放）/搜索/重命名/删除；`openAssetPicker(kind)` 选择弹层供生成页/模块页"资产库"按钮直接插入参考文件（经 `gen.js` 的 `addRef` 进入共用参考列表） |
| `main.js` | 入口：标签页切换、初始化加载 |

跨模块引用都是运行时函数调用，无顶层依赖，按 jsOrder 顺序注入即可。

## 出图尺寸与生成选项（SenseNova 文生图/图生图）

- **出图尺寸**（`#resolution`）：官方 7 档预设（auto / 2048x2048 / 2720x1536 / 1536x2720 / 1664x2496 / 2496x1664 / 4096x4096），选项文案由 `Workflow.ResLabels`（`catalog.go` 的 `senseNovaResLabels`）拼成 "2048×2048（1:1 · 2K）"。图生图默认 `auto`＝按主图尺寸自动适配。
- **生成选项**（`#optBox`）：仅图片类工作流（imgtext/imgedit）显示。三个开关 → `SubmitInput.Watermark/PromptExtend/SelfCorrection`（`*bool`，未保存过为 nil＝取默认）；默认水印**关**、润色**开**、自修正**开**。`snBody` 未显式传时也按同口径（水印 false）。
- **生成数量**（`#genCount`）：SenseNova 单次请求只支持 `n=1`，故 `count>1` 时 `goSubmit` 按张数拆成多个任务入队（各自计费）。
- 尺寸归并：`goSubmit` 先 `in.NormalizeSize()` 把 `CanvasW/CanvasH`（CLI/未来自定义尺寸用）归并进 `Resolution`，使计费、历史、API 口径一致。

## 关键约定（改代码必须遵守）

1. **Store 模式**：持久化一律 `mutex + JSON 文件`（参考 `internal/store/presets.go`）：`LoadXxx(dir)`、`Save/Delete/JSON()`、`saveLocked()`，文件写在配置目录 `cfgDir`。
2. **Bind 返回值约定**：普通操作返回错误串、空串=成功；带文件对话框的（导入/导出/选图）返回 `""`=用户取消、`"!"` 前缀=错误、其余=成功提示/结果。新增 Bind 按域加到 `bind_config.go` / `bind_task.go` / `bind_data.go`，无需动 `App.Bind`（它只分发）。
3. **前端无构建步骤**：改 `web/` 下任何文件后重新 `go build` 即生效。JS 调 Bind 前确保名字与 Go 侧完全一致。新 JS 文件要加进 `web/web.go` 的 `jsOrder`。播放器改动只动 `player.js`（各容器尺寸约束选择器 `#preview .vpl`/`.hist-media .vpl`/`#plibImgPreview .vpl` 留在 ui.html）。
4. **主题**：CSS 颜色一律用 `var(--xxx)` 变量（`:root` 深色 / `body[data-theme="light"]` 浅色，定义在 `ui.html` `<style>` 顶部），不要写死 hex；遮罩/媒体黑底等少数场景除外。JS 内联样式也用 `var()`。`settings.json` 的 `theme` 为 `"dark"/"light"`，空串=按时间自动（8:00-24:00 深色，0:00-8:00 浅色），逻辑在 `web/js/settings.js`。
5. **数据文件**（都在 cfgDir，即 config.json 所在目录）：`config.json`（含 token，勿提交勿外发，.gitignore 已含）、`history.json`、`presets.json`、`modpresets.json`、`assets.json`、`prompts.json`、`settings.json`、`prompts/`（效果图）、`presets/`（预设参考文件）、`assets/`（资产库文件）。
6. 代码注释用中文，每个 Go 文件顶部有一行职责注释。

## 常用修改菜谱

- **加一个新的 goXxx 绑定**：按域在 `internal/app/bind_*.go` 里 `w.Bind(...)` → 对应 `web/js/*.js` 里 `await window.goXxx()`。
- **加持久化数据**：仿 `internal/store/promptlib.go` 新建 Store 文件 → `app.New` 里 Load 并存为 App 字段 → 在 bind 文件里使用。
- **加工作流**：改 `internal/catalog/catalog.go` 的 `autodlWorkflows` 列表（`Workflow` 结构含 kind/dur/resolutions 等约束，前端按 kind 显隐表单；kind 目前取值 text/firstlast/multi/multiaudio/lipsync/tts/vidref，vidref=图片+参考视频+可选 seed，新增 kind 需同步 `web/js/gen.js` 的 KIND_NAMES 与 renderForm 显隐逻辑）。
- **加平台**：`client/` 实现 `Provider` + init 注册；`internal/catalog/platforms.go` 加注册表项。
- **加前端标签页**：`ui.html` 加标签按钮和页容器 → `web/js/` 新建模块 → 加进 `jsOrder` → `main.js` 注册切换。

## 验证方式

无 GUI 自动化测试。改动后：`go build ./... && go vet ./... && go test ./...`，然后构建 exe 人工冒烟。
仓库里 `h3api-gui.exe~` 是上一版备份，可能被用户开着跑任务——**不要 kill 它**。
