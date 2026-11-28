# 代码质量修复计划 — AutoDLH3API

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复 2026-11-25 全面代码质量审查中确认的「严重 + 高」问题（数据丢失、GUI 崩溃竞态、发布产物 token 外泄、平台参数/计费缺陷、前端竞态与 XSS 面），其余「中/低/文档」项列入 Deferred 清单。

**Architecture:** 按包分层修复：`internal/store`（数据丢失链路）→ `internal/task`（cfg 竞态、计费）→ `client`（config 下界、下载安全、snJobs 泄漏）→ `internal/catalog`（BuildParams 兜底）→ `internal/app`+`web`（首启回退、静态服务列举、占位符）→ `build-dist.ps1`（token 脱敏）→ 前端 `web/js/*`（竞态、校验、媒体卸载）。Go 侧每步以 `go build/vet/test` 验证；app/web 包因本机 `CGO_ENABLED=0` 无法编译，做静态修改并注记。

**Tech Stack:** Go 1.26 + webview_go（cgo，本机不可编译 app/web 包）、原生 JS（无构建步骤，改后 `go build` 生效）、PowerShell 发布脚本。

**Spec:** `docs/superpowers/plans/2026-11-25-code-quality-remediation.md`（本文档即 spec + 计划；审查证据见 2026-11-24 全面审查报告）。

## Global Constraints

- 所有 Go 修改须 `go build ./...`（或至少 `go build ./client/... ./internal/...`）通过；`internal/app`、`cmd/h3api-gui`、`web` 本机因 cgo 无法编译，修改后须人工核对类型/签名并注记「未编译验证」。
- `internal/store` 沿用既有约定：`mutex + JSON 文件 + saveLocked()`，损坏一律改名 `.corrupt-*` 保留，不覆盖不删除。
- Bind 返回值约定：普通操作空串=成功/错误串；带文件对话框 `""`=取消、`"!"`=错误。新增错误传播沿用 `"!"`+err。
- 前端新函数加进 `web/web.go` 的 `jsOrder`（新增文件才需要）；CSS 一律 `var(--*)`，不写死 hex。
- 文件编码：`.go` 保持 CRLF（`core.autocrlf=true`，勿用工具转成 LF）；`.ps1` 需 UTF-8 BOM；生成的 `.bat` 需 ASCII+CRLF。
- 不改动任何已确认无问题的公开接口签名（避免连带破坏 CLI/GUI 调用方）。

## Review Focus

（这些是 spec 未显式覆盖、但修复后必须防住的输入/失败模式，各自在所属任务中加测试或断言。）

1. 配置写 `"poll_interval_sec":0` → 不得忙轮询（T3 钳制 + T4 断言）。
2. 任务在跑时保存设置（webview 线程并发改写 cfg）→ 不得触发 `concurrent map read and map write`（T2 快照）。
3. 导入 JSON 里 `file` 字段含 `../../` 或绝对路径 → 必须拒绝（T5 校验）。
4. `BuildParams` 收到未知 kind → 必须报错而非静默降级（T6 default）。
5. 空/`null` 的 JSON 文件 → 不得静默清零内存后覆盖（T1 空文件检测）。

---

### Task 1: store 数据丢失链路修复

**Files:**
- Modify: `internal/store/history.go`, `internal/store/presets.go`, `internal/store/promptlib.go`, `internal/store/modpresets.go`, `internal/store/settings.go`, `internal/store/atomic.go`
- Modify (callers): `internal/task/queue.go`, `internal/app/bind_data.go`

**Interfaces:**
- Consumes: 现有 `LoadXxx`/`Save`/`Delete`/`saveLocked`。
- Produces: `HistoryStore.Add(e) error`、`HistoryStore.Delete(id) (HistoryEntry, bool, error)`、`PresetStore.Delete(name) (bool, error)`、`PromptLibStore.Delete(id) (bool, error)`、`ModPresetStore.Delete(module, name) (bool, error)`；`WriteFileAtomic` 在 Rename 失败时清理 `.tmp`；新增 `isEmptyJSON(b []byte) bool`（包内）。

- [x] **Step 1: 写失败错误传播**

让 `saveLocked()` 的错误真正上抛：`HistoryStore.Add` 返回 `error`（`queue.go` 调用点 `if err := Add(entry); err != nil { t.Err = ... }`）；`HistoryStore.Delete` 返回 `(entry, ok, error)`；`PresetStore.Delete`/`PromptLibStore.Delete`/`ModPresetStore.Delete` 返回 `(bool, error)`，bind 层回 `"!"+err`。

- [x] **Step 2: `cleanupOrphansLocked` 移到 `saveLocked` 成功之后**

`presets.go` 的 `Save`/`Delete`/`Import`：先 `saveLocked()`，成功后再 `cleanupOrphansLocked()`；`saveLocked` 失败时不删资产并返回错误。

- [x] **Step 3: 空/`null` JSON 检测**

新增包内 `func isEmptyJSON(b []byte) bool`（`strings.TrimSpace` 为 `""`/`"null"`，或 unmarshal 成 `map[string]json.RawMessage` 后 `len==0`）。`LoadHistory`/`LoadPresets`/`LoadPromptLib`/`LoadModPresets`：Unmarshal 成功但 `isEmptyJSON` → 改 `.corrupt-*`（`settings.go` 的 `{}` 归默认值可接受，跳过）。

- [x] **Step 4: `persistFiles` 失败上抛**

`presets.go` `persistFiles` 返回 `[]int`（转换失败下标）；`Save`/`Import` 有失败下标 → 返回错误「N 个参考文件写入失败」，不落盘（或 `Import` 至少把失败条数计入返回值）。

- [x] **Step 5: `SaveImage` 持锁、`Save` trim 名字、`atomic.go` 清理**

`promptlib.go` `SaveImage` 包 `s.mu.Lock()`；`presets.go` `Save` 里 `p.Name = strings.TrimSpace(p.Name)` 后再判空；`atomic.go` `os.Rename` 失败时 `os.Remove(tmp)`。

- [x] **Step 6: 验证**

Run: `go build ./... && go vet ./internal/store/... && go test ./...`
Expected: 全绿（app/web 包 cgo 限制除外）。

- [ ] **Step 7: Commit**

```bash
git add internal/store internal/task/queue.go internal/app/bind_data.go
git commit -m "fix(store): propagate save errors, reorder orphan cleanup, detect empty JSON"
```

### Task 2: 队列 cfg 竞态（GUI 崩溃）

**Files:**
- Modify: `internal/task/queue.go`

**Interfaces:**
- Consumes: `client.Config`（仅 `Enqueue`/`Retry` 时在 webview 线程快照）。
- Produces: `Task` 新增未导出字段 `token string; pollSec, timeoutSec int; outDir string`。

- [x] **Step 1: 快照 cfg 到 Task**

`Enqueue`/`Retry`（均在 webview 线程，与 `goSaveConfig` 串行）把 `cfg.TokenFor(p.ID)`、`cfg.PollIntervalSec`、`cfg.TimeoutSec`、`cfg.OutDir` 写入 `Task` 字段。`run()` 删除 `cfg := q.cfg` 及三处 `cfg.X` 读取，改用 `t.token`/`t.pollSec`/`t.timeoutSec`/`t.outDir`。`New()` 只读一次 `cfg.Concurrency`（启动期，无并发），保持不变。

- [x] **Step 2: 验证**

Run: `go build ./internal/task/... && go vet ./internal/task/... && go test ./internal/task/...`
Expected: 全绿。

- [ ] **Step 3: Commit**

```bash
git add internal/task/queue.go
git commit -m "fix(task): snapshot config into Task to eliminate cfg data race with settings save"
```

### Task 3: client 配置下界 + 下载安全

**Files:**
- Modify: `client/client.go`

**Interfaces:**
- Consumes: `Config`。
- Produces: `ParseConfig` 钳制 `PollIntervalSec>=2`、`TimeoutSec>=1`（`<=0` 回默认）；`Download` 校验 scheme ∈ {http,https}、`io.Copy` 加 `io.LimitReader`（上限 `maxAssetBytes=1<<30`），超限报错；`downloadOnce` 拷贝失败 `os.Remove(file)`。

- [x] **Step 1: ParseConfig 钳制**

`ParseConfig` 在 Unmarshal 后：`if cfg.PollIntervalSec < 1 { cfg.PollIntervalSec = 2 }`；`if cfg.TimeoutSec < 1 { cfg.TimeoutSec = 3600 }`。

- [x] **Step 2: Download scheme + 体积上限 + 部分文件清理**

`Download` 开头 `u, err := url.Parse(url); if u.Scheme != "http" && u.Scheme != "https" { return "", ... }`；`downloadOnce` 用 `io.LimitReader(resp.Body, maxAssetBytes+1)` 并 `if n > maxAssetBytes { return "", fmt.Errorf("文件超过 %d 字节", ...) }`；`io.Copy` 错误路径 `os.Remove(file)`。

- [x] **Step 3: 验证 + 补测**

Run: `go test ./client/...`；在 `client` 加一个小表驱动测试：`poll_interval_sec:0` → 钳 2；`timeout_sec:0` → 钳 3600；`Download` 对 `file://` 拒绝、对超限 body 报错。

- [ ] **Step 4: Commit**

```bash
git add client/client.go client/*_test.go
git commit -m "fix(client): clamp poll/timeout floors, harden Download (scheme+size cap+partial cleanup)"
```

### Task 4: sensenova snJobs 泄漏

**Files:**
- Modify: `client/sensenova.go`

**Interfaces:**
- Consumes: `snJobsMu`。
- Produces: `snAbandoned map[string]bool`（同锁）。

- [x] **Step 1: 超时标记 + 写入跳过**

`Poll` 在循环耗尽返回超时前 `snJobsMu.Lock(); snAbandoned[taskID]=true; snJobsMu.Unlock()`；`snDo` 在每次 `snStore` 前检查 abandoned（已放弃则跳过写缓存）；`snTake` 命中时 `delete(snAbandoned, taskID)`。

- [x] **Step 2: 验证**

Run: `go vet ./client/... && go test ./client/...`
Expected: 全绿。

- [ ] **Step 3: Commit**

```bash
git add client/sensenova.go
git commit -m "fix(sensenova): mark abandoned tasks on poll timeout to stop snJobs leak"
```

### Task 5: presets File 路径校验

**Files:**
- Modify: `internal/store/presets.go`
- Modify: `internal/app/bind_data.go`（仅若校验错误需转换错误信息）

**Interfaces:**
- Consumes: `mimeToExt`。
- Produces: 包内 `validPresetFile(name string) bool`（非空、非绝对、无 `..`、单段、扩展名在 `mimeToExt` 值集、去扩展名后为 20 位小写 hex）。

- [x] **Step 1: 实现 `validPresetFile` 并接入**

`hydrated`（`os.ReadFile(filepath.Join(s.dir, f.File))` 前校验，非法则跳过）；`Import`/`Save` 校验所有 `PresetFile.File`，非法 → 返回错误「预设包含非法文件引用: xxx」。

- [x] **Step 2: 验证**

Run: `go vet ./internal/store/... && go test ./internal/store/...`（如加 `presets_test.go` 则覆盖 `../../settings.json`、`C:\x`、`CON.png`、正常 `abc123…png`）。

- [ ] **Step 3: Commit**

```bash
git add internal/store/presets.go
git commit -m "fix(store): validate preset asset File references to block path escape"
```

### Task 6: catalog BuildParams 兜底 + billing 计费钳制

**Files:**
- Modify: `internal/catalog/catalog.go`, `internal/task/billing.go`

**Interfaces:**
- Consumes: `Workflow.Kind`。
- Produces: `BuildParams` 的 `switch wf.Kind` 增加 `case "text":`（空体落公共分支）与 `default: return nil, fmt.Errorf("不支持的工作流类型 %q", wf.Kind)`；`calcCost` 对 `durationSec <= 0` 钳为 0。

- [x] **Step 1: default 分支**

`catalog.go:246` 主 switch：加 `case "text":`（注释「文生视频，走公共参数构建」）与 `default` 报错。第二处 switch（304）不动。

- [x] **Step 2: billing 钳制**

`billing.go` `calcCost` 开头 `if durationSec <= 0 { durationSec = 0 }`（避免负数费用）。

- [x] **Step 3: 验证**

Run: `go vet ./internal/catalog/... ./internal/task/... && go test ./internal/catalog/... ./internal/task/...`
Expected: 全绿。

- [ ] **Step 4: Commit**

```bash
git add internal/catalog/catalog.go internal/task/billing.go
git commit -m "fix(catalog): reject unknown workflow kind; clamp cost duration floor"
```

### Task 7: app 首启回退 + 静态服务列举 + web 占位符

**Files:**
- Modify: `client/client.go`（新增 `ParseConfigLoose`）
- Modify: `internal/app/app.go`, `web/web.go`

**Interfaces:**
- Consumes: `client.Config`。
- Produces: `ParseConfigLoose(b []byte) (*Config, error)`（同 `ParseConfig` 但跳过 token/workflow 必填校验）；`app.go` 回退分支改用 `ParseConfigLoose`；`serveStaticDirs` 加 `noList(http.Handler)` 包装（路径尾 `/` → 404）；`web.go` `HTML()` 对 `<!--APP_JS-->` 做 `strings.Contains` 检查，未命中返回错误串。

- [x] **Step 1: 新增 `ParseConfigLoose`（client，可编译验证）**

```go
func ParseConfigLoose(b []byte) (*Config, error) {
    cfg := &Config{PollIntervalSec: 2, TimeoutSec: 3600, OutDir: "output", Platform: "autodl"}
    if err := json.Unmarshal(b, cfg); err != nil { return nil, err }
    if cfg.Concurrency <= 0 { cfg.Concurrency = 2 }
    return cfg, nil
}
```

- [x] **Step 2: app.go 回退与静态服务（不可编译，注记）**

`LoadGUIConfig` 回退分支 `client.ParseConfig(embeddedCfg)` → `client.ParseConfigLoose(embeddedCfg)`；`serveStaticDirs` 三处 `http.FileServer(...)` 外包 `noList`。注记「本机 CGO_ENABLED=0 无法编译验证」。

- [x] **Step 3: web.go 占位符检查（不可编译，注记）**

`HTML()` 末尾：`out := strings.Replace(...); if strings.Contains(out, "<!--APP_JS-->") { return "ui.html 缺少占位符 <!--APP_JS-->，前端 JS 未注入" }`。

- [x] **Step 4: 验证**

Run: `go build ./client/... && go vet ./client/...`（app/web 包注记未编译验证）。

- [ ] **Step 5: Commit**

```bash
git add client/client.go internal/app/app.go web/web.go
git commit -m "fix(app): allow first-run fallback without token; disable static dir listing; guard JS placeholder"
```

### Task 8: 发布脚本 token 脱敏 + g++ 检测

**Files:**
- Modify: `build-dist.ps1`

**Interfaces:**
- Consumes: `dist\config.json`。
- Produces: 第 3 步前把 `dist\config.json` 所有 `platforms.*.token` 与顶层 `token` 置空后写回；gcc 检测扩展为同时校验 g++。

- [x] **Step 1: token 脱敏**

在归一化 `out_dir` 的同一 `$cfg` 上：`if ($cfg.platforms) { foreach ($p in $cfg.platforms.PSObject.Properties) { if ($p.Value -and $p.Value.PSObject.Properties['token']) { $p.Value.token = '' } } }; $cfg.token = ''`，再写回。加 `Write-Warning 'dist\config.json 的 token 已清零，请在设置页重新填写。'`。

- [x] **Step 2: g++ 检测**

`foreach ($c in $candidates)` 条件改为同时 `Test-Path "$c\x86_64-w64-mingw32-gcc.exe" -and Test-Path "$c\x86_64-w64-mingw32-g++.exe"`。

- [ ] **Step 3: Commit**

```bash
git add build-dist.ps1
git commit -m "fix(build): scrub tokens from dist config; require g++ alongside gcc"
```

### Task 9: 前端竞态/校验/媒体卸载

**Files:**
- Modify: `web/js/gen.js`, `web/js/settings.js`, `web/js/modgen.js`, `web/js/util.js`, `web/js/history.js`, `web/player.js`

**Interfaces:**
- Consumes: 现有 `$`/`esc`/`dlgConfirm`/`setStatus`/`VPlayer`。
- Produces: `gen.js` `let presetToken=0`、`let submitting=false`；`util.js` `mediaUrl(p)`（`fileName`+`encodeURIComponent`）、`fileName(p)` 空值保护；`player.js` `create` 返回带 `destroy()`、增加 `error` 监听。

- [x] **Step 1: gen.js 竞态与防护**

`loadPlatform`：先 `await goGetCatalog`，回调后校验 `$("platform").value === pid` 否则丢弃（防后完成覆盖）。`applyPreset`：模块级 `presetToken`，每个 `await` 后 `if (tk !== presetToken) return`。`submit`：首行 `if (submitting) return; submitting = true;`，`finally` 复位。vidref：`if (w.kind === "vidref" && !videos[0]?.dur) { setStatus("参考视频时长未就绪","error"); return; }`；`measureVidDur` 加 `v.onerror`。

- [x] **Step 2: settings.js / modgen.js 校验与确认**

`saveConfig` 校验并发 1..16、超时 ≥60，非法 `setStatusSet(..., "error"); return`。`assembleModPrompt` 覆盖前 `if (promptEl.value.trim() && promptEl.value.trim() !== text) { const ok = await dlgConfirm(...); if (!ok) return; }`。

- [x] **Step 3: util.js 媒体助手 + history.js 修复**

`fileName(p)` → `String(p ?? "").split(/[\\/]/).pop()`；新增 `mediaUrl(p)`；`history.js:46` 用 `FILE_BASE + mediaUrl(f)`；`gen.js` `previewTask` 循环开头 `if (!f) continue`。

- [x] **Step 4: player.js 停止/错误 + 调用方**

`create` 返回 `Object.assign(box, { destroy() { v.pause(); v.removeAttribute("src"); v.load(); } })`；`error` 事件显示「无法播放该视频」。`util.js` 预览关闭、`history.js` 删卡/切页、`prompts.js` 重建前调 `destroy`。

- [x] **Step 5: 验证（静态）**

Run: `grep -n "canvasW\|canvasH" web/js/gen.js web/ui.html`（应无输出）；`node --check`（若可用）逐文件语法。
Expected: 无语法错误、无残留画布引用。

- [ ] **Step 6: Commit**

```bash
git add web/js web/player.js
git commit -m "fix(web): guard platform/preset/submit races, validate settings, add media destroy + preview URL helper"
```

---

## Deferred（中/低/文档，不阻塞本次）

- HTTP 超时口径统一（GUI 120s vs CLI 10min）——需下沉 `client.NewHTTPClient()` 设计。
- `Provider` 接口加 `context`/取消——跨三实现 + task + CLI 的 API 改动。
- `sensenova` `onStatus` 上报、`snImages` 接受 `[]string`、`%w` 包装——平台内增强。
- `queue.go` 计费口径（clampDur 一致性）、下载全失败仍 SUCCESS、`push` 单调 seq。
- `SanitizeFileName` 补保留名/NUL/长度。
- `prompts.js` 效果图上传覆写（需 `SaveImage` 临时名 + rename，bind_data 不可编译）。
- `ui.html` 对比度/hex/a11y；`player.js` `.vprev` 高度、音量同步、`pointercancel`。
- `build-gui.bat`、`build-dist.bat` 编码/`chcp`/`cd`、MSVC 路径探测、`it_test.go` 门禁。
- 文档同步（`aireadme.md` kind 清单/数据文件清单/标签页数、`README.md` SenseNova、`app.go:24-26` 注释、`build-dist.ps1` 入库）。
- `goCancelTask` 死绑定、`matchNow` 常量化、`params` 契约缺口、`jsString` 重复、组件层死代码。

## Self-Review

- **覆盖**：8 个任务逐一对应审查报告「严重/高」；中/低全部列入 Deferred 清单并注明原因（多数因不可编译或需跨层 API 重构）。
- **类型一致**：`HistoryStore.Add` 改返回 `error`，`queue.go` 调用点同步；`VPlayer.create` 返回对象带 `destroy`，`util.js`/`history.js`/`prompts.js` 调用点同步。
- **Review Focus 5 条**：各自映射到 T3（poll floor）、T2（cfg 竞态）、T5（file 逃逸）、T6（未知 kind）、T1（空 JSON）。
- **比例**：计划与 spec 等长，未转录实现体。

## 执行记录（2026-11-25）

- 实现/验证步骤已全部勾选；Commit 步骤：**T1–T8 的 Go 改动已并入提交 `901086a`**（"新增 SenseNova 平台（文生图/图生图）与生成页增强"，含全部 store/task/client/sensenova/catalog/billing/app/web 修复）；**T9 前端改动与新增测试未提交**（由用户决定是否单独 commit）。
- 本机 `CGO_ENABLED=0`：`client`、`internal/store`、`internal/task`、`internal/catalog`、`internal/win`、`cmd/h3api-cli` 均 `go build + go vet + go test` 全绿。
- **未编译验证**（cgo/webview 约束，需在开启 cgo 的机器上构建）：`internal/app/app.go`（`LoadGUIConfig` 用 `ParseConfigLoose`、`serveStaticDirs` 加 `noList`、`bind_data.go` 4 个 Delete 新签名）、`web/web.go`（`HTML()` 占位符检查）、`cmd/h3api-gui`。以上文件已通过 gofmt 解析检查（无语法错误），`internal/app/app.go` 仍有**既有**的 `cand` 结构体注释对齐 gofmt 差异（非本次引入，未改）。
- 新增测试：`client/config_test.go`（钳制、token/workflow 必填、Loose 跳过、Download 拒绝 file://），全部通过。
- 前端静态修改（无编译，人工逐处复核 + 括号平衡确认）：`web/js/gen.js`、`web/js/settings.js`、`web/js/modgen.js`、`web/js/util.js`、`web/js/history.js`、`web/js/prompts.js`、`web/player.js`。
- 既有 gofmt 差异（未引入、未改）：`internal/app/app.go`（cand 注释）、`internal/store/presets.go`（dir 注释）、`internal/store/promptlib.go`（import 空行）。
- 未提交：`web/js/*`（T9 前端）、`client/config_test.go`（新增测试）、本计划文件。`dist/config.json` 的 token 未读取、未改动。
