# 灵绘台

**灵绘台** 是 AutoDL ComfyUI API 的 Windows 桌面生成工作站，当前支持 **AutoDL**、**RunningHub**、**SenseNova** 三个平台，用于提交图/文/音频生视频与文生图/图生图任务。提供 **GUI**（WebView2）与 **CLI** 两种形态，共用同一套核心包。

## 功能特性

### 生成（GUI 主页面）
- **多工作流支持**：文生视频、首尾帧、多图、多图多音频、对口型、语音合成、动作迁移；支持按已上传的参考文件一键自动匹配工作流
- **参考文件管理**：拖放或点击添加参考图（最多 9 张）、参考音频（最多 3 段）、参考视频；MP4 视频拖入音频位会自动抽取音轨转 WAV
- **拖放覆盖替换**：把图片/视频文件直接拖到某张缩略图上即可覆盖该位置的参考文件，也可在放大预览中拖入替换
- **固定位置模式**：参考图按 图1、图2… 锁定槽位，删除后原位留空、可点空位或拖图补齐，方便提示词按编号对应图片
- **放大预览**：参考图/视频可放大查看，支持滚轮缩放（以光标为锚点）、拖动平移、双击 1:1、←/→ 切张
- **任务队列**：排队/运行/完成状态实时推送，失败可重试，完成提示音 + 任务栏闪烁，费用与耗时预估
- **无限画布**：节点式编排（提示词/参数/参考媒体/输出），拖线连接自动组装提交；支持撤销重做、分组、预设拖拽实例化、右侧队列抽屉
- **资产库**：生成结果与参考文件入库，缩略图预览，可直接拖入画布或参考文件位复用
- **多平台**：AutoDL（MiniMax H3 系列工作流）、RunningHub（上传换 URL + nodeInfoList 改参）、SenseNova（文生图/图生图，含水印/润色/自修正开关与按张计价）
- **预设系统**：把当前工作流、提示词、参考文件整体保存为预设，一键加载/覆盖更新，支持搜索、导入导出
- **提示词库**：本地提示词卡片库，支持搜索、编辑、效果图、从预设/历史导入
- **历史记录**：瀑布流展示历史生成结果，本地文件直接预览
- 其它：深色/浅色主题（可按时段自动切换）、参数记忆、Token/并发数/超时在线修改

### CLI
一条命令提交任务并轮询下载结果：

```bash
h3api.exe [-config config.json] [-prompt "提示词"] [-out output]
```

## 构建与运行

环境要求：**Go 1.26+**（GUI 运行需系统已装 WebView2，Win10/11 一般自带）。

```bash
# GUI（无控制台窗口）
go build -ldflags "-H windowsgui" -o h3api-gui.exe ./cmd/h3api-gui
# 或直接运行 build-gui.bat

# CLI
go build -o h3api.exe ./cmd/h3api-cli

# 全部编译 + 检查 + 测试
go build ./... && go vet ./... && go test ./...

# 前端画布组装逻辑的单元测试（Node 无头，无需依赖）
node --test tests/ncanvas.test.mjs
```

## 快速开始

1. 构建后在 exe 同目录准备 `config.json`（不存在时程序会用内嵌模板生成，token 为空）：
   ```json
   {
    "platform": "autodl",
    "platforms": {
      "autodl": { "token": "你的 AutoDL API Token" },
      "runninghub": { "token": "你的 RunningHub API Key" }
    },
     "workflow_id": "minimax_h3_lightx2v",
     "params": { "duration": 5, "resolution": "768p竖" },
     "poll_interval_sec": 2,
     "timeout_sec": 3600,
     "out_dir": "output",
     "concurrency": 2
   }
   ```
   也可以直接在 GUI 设置页填写 Token，保存立即生效。
2. 运行 `h3api-gui.exe`，拖入参考图/音频（或直接写提示词），点「生成」。
3. 生成结果保存在 `out_dir`（默认 `output/`），可在历史记录页直接预览。

## RunningHub 平台

生成页左上角可切换平台。RunningHub 已收录 [H3多图参考生视频（FL2VA开源版）](https://www.runninghub.cn/call-api/api-detail/2084117309760823297?apiType=5)：

1. 在 [RunningHub 控制台](https://www.runninghub.cn/call-api/bill-task) 获取 32 位 API Key，切到 RunningHub 平台后在设置页填入（或写进 `config.json` 的 `platforms.runninghub.token`）
2. 提交时参考图会先经 RunningHub 上传接口换取临时 URL，再以 `nodeInfoList` 动态改参的方式提交工作流，完成后自动轮询下载

**节点映射（node_map）**：RunningHub 靠 `nodeInfoList`（节点 ID + 输入名）改参，节点 ID 因工作流副本而异。程序内置了按官方示例布局的默认映射（提示词→`7`、参考图→`4`、时长/画幅→`6`、seed→`9`）。若实际运行报缺参数或参数不生效，请登录 RunningHub 打开该工作流记下各节点 ID，写进 `config.json` 覆盖（与默认值按键合并，只需覆盖不同的项）：

```json
"runninghub": {
  "token": "你的 API Key",
  "node_map": {
    "prompt":      { "node_id": "7", "field_name": "prompt" },
    "ref_image_0": { "node_id": "4", "field_name": "image" },
    "ref_image_1": { "node_id": "61", "field_name": "image" },
    "duration":    { "node_id": "6", "field_name": "duration_seconds" },
    "resolution":  { "node_id": "6", "field_name": "aspect_ratio" },
    "seed":        { "node_id": "9", "field_name": "seed" }
  }
}
```

说明：画幅取值 `9:16`/`16:9`/`1:1`；时长范围 4~15 秒；`ref_image_0..8` 对应界面上 图1~图9 的位置，用到第几张就配到第几张（未配置映射的图位会直接报错而不是静默丢图）；改完 `node_map` 需重启程序生效；结果 URL 24 小时失效，程序会在任务完成时立即下载到本地。

## 目录结构

```
cmd/h3api-gui/   GUI 入口（WebView2）
cmd/h3api-cli/   CLI 入口
client/          核心包：配置解析、平台抽象（Provider）、提交/轮询/下载
internal/
  app/           应用组装与 JS 绑定（webview.Bind 分发）
  catalog/       工作流目录与平台注册表
  store/         持久化（history / presets / promptlib / settings）
  task/          任务队列与费用估算
  win/           Win32 封装（文件对话框、任务栏闪烁）
web/             前端资源（无框架原生 HTML/CSS/JS，经 go:embed 打进 exe）
```

## 说明

- 仅支持 Windows；唯一第三方依赖 `github.com/webview/webview_go`
- `config.json` 含 API Token，已在 `.gitignore` 中排除，请勿提交或外发
- 历史记录、预设、提示词库等数据以 JSON 形式存放在 `config.json` 同目录
- 集成测试需设 `H3API_IT=1` 且会产生真实计费任务，默认不跑
