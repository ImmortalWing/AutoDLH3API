// Package app webview 装配层：聚合配置与各 Store，向 JS 暴露 goXxx 绑定
package app

import (
	"embed"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	webview "github.com/webview/webview_go"

	"h3api/client"
	"h3api/internal/store"
	"h3api/internal/task"
	"h3api/internal/win"
)

//go:embed *.json
var configFS embed.FS

// embeddedConfigBytes 返回内嵌配置：优先取 config.embedded.json
// （构建脚本 build-dist.bat 从根目录 config.json 生成，含 token 的真实配置），
// 源码直接编译时该文件不存在则回退 default_config.json 模板
func embeddedConfigBytes() ([]byte, error) {
	for _, name := range []string{"config.embedded.json", "default_config.json"} {
		if b, err := configFS.ReadFile(name); err == nil {
			return b, nil
		}
	}
	return nil, fmt.Errorf("缺少内嵌配置文件")
}

// App 聚合 GUI 运行所需的全部状态，取代原先的多参数 bindAPI
type App struct {
	Cfg         *client.Config
	CfgDir      string
	ConfigPath  string // 配置源文件路径（goSaveConfig 写回此处；为空时写 CfgDir/config.json）
	History     *store.HistoryStore
	Settings    *store.SettingsStore
	Presets     *store.PresetStore
	PromptLib   *store.PromptLibStore
	ModPresets  *store.ModPresetStore
	FileBase    string
	PromptsBase string
	PresetsBase string
	Queue       *task.Queue
}

// New 装配 App：加载各 Store、起静态服务、创建任务队列（emit/flash 以闭包注入，task 不依赖 webview）
func New(w webview.WebView, cfg *client.Config, cfgDir string) *App {
	a := &App{Cfg: cfg, CfgDir: cfgDir}
	a.History = store.LoadHistory(cfgDir)
	a.Settings = store.LoadSettings(cfgDir)
	a.Presets = store.LoadPresets(cfgDir)
	a.PromptLib = store.LoadPromptLib(cfgDir)
	a.ModPresets = store.LoadModPresets(cfgDir)
	a.FileBase, a.PromptsBase, a.PresetsBase = serveStaticDirs(cfg.OutDir, a.PromptLib.Dir(), a.Presets.Dir())
	a.Queue = task.New(cfg, a.History,
		func(name string, args ...any) { emit(w, name, args...) },
		func() { win.FlashWindow(w.Window()) })
	return a
}

// SetConfigPath 记录配置源文件路径（供 goSaveConfig 写回原文件）
func (a *App) SetConfigPath(p string) { a.ConfigPath = p }

// Bind 注册全部 goXxx 绑定（按域分散在 bind_config/bind_task/bind_data）
func (a *App) Bind(w webview.WebView) {
	a.bindConfig(w)
	a.bindTask(w)
	a.bindData(w)
}

// serveStaticDirs 在本地回环地址起静态服务：
// /files/ 供历史记录预览已下载的生成结果，/prompts/ 供提示词库展示效果图，
// /presets/ 供生成页展示预设的参考文件（图片/音频/视频）
func serveStaticDirs(outDir, promptsDir, presetsDir string) (fileBase, promptsBase, presetsBase string) {
	_ = os.MkdirAll(outDir, 0o755)
	_ = os.MkdirAll(promptsDir, 0o755)
	_ = os.MkdirAll(presetsDir, 0o755)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", "", ""
	}
	mux := http.NewServeMux()
	mux.Handle("/files/", http.StripPrefix("/files/", noList(http.FileServer(http.Dir(outDir)))))
	mux.Handle("/prompts/", http.StripPrefix("/prompts/", noList(http.FileServer(http.Dir(promptsDir)))))
	mux.Handle("/presets/", http.StripPrefix("/presets/", noList(http.FileServer(http.Dir(presetsDir)))))
	go func() { _ = http.Serve(ln, mux) }()
	base := fmt.Sprintf("http://%s", ln.Addr().String())
	return base + "/files/", base + "/prompts/", base + "/presets/"
}

// noList 禁止目录列表：目录 URL（路径以 / 结尾）一律 404，
// 避免 http.FileServer 把本地目录结构当作页面暴露出去
func noList(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/") {
			http.NotFound(w, r)
			return
		}
		h.ServeHTTP(w, r)
	})
}

// LoadGUIConfig 依次尝试 ① exe 所在目录的 config\config.json（发布形态，配置文件外置）
// ② 当前目录 config.json（开发调试）③ exe 所在目录 config.json（兼容旧形态），
// 都找不到时回退到内嵌的默认配置模板。
// 返回配置、数据目录（历史/设置/预设等写入处）、配置源文件路径（goSaveConfig 写回处）；
// 相对路径的 out_dir 解析为相对数据目录的绝对路径。
func LoadGUIConfig() (*client.Config, string, string, error) {
	exeDir := ""
	if exe, e := os.Executable(); e == nil {
		exeDir = filepath.Dir(exe)
	}
	type cand struct {
		dir      string // 数据目录（store 落盘处）
		cfgPath  string // 配置文件路径
	}
	var cands []cand
	if exeDir != "" {
		cands = append(cands,
			cand{dir: exeDir, cfgPath: filepath.Join(exeDir, "config", "config.json")}, // 发布形态：配置外置于 config\ 子目录
			cand{dir: exeDir, cfgPath: filepath.Join(exeDir, "config.json")},           // 旧形态：配置与 exe 同目录
		)
	}
	cands = append(cands, cand{dir: ".", cfgPath: filepath.Join(".", "config.json")}) // 开发调试：当前目录

	var lastErr error
	for _, c := range cands {
		cfg, err := client.LoadConfig(c.cfgPath)
		if err != nil {
			lastErr = err
			continue
		}
		dir, e := filepath.Abs(c.dir)
		if e == nil {
			c.dir = dir
		}
		if !filepath.IsAbs(cfg.OutDir) {
			cfg.OutDir = filepath.Join(c.dir, cfg.OutDir)
		}
		cfgPath := c.cfgPath
		if abs, e := filepath.Abs(cfgPath); e == nil {
			cfgPath = abs
		}
		return cfg, c.dir, cfgPath, nil
	}
	// 回退：内嵌配置（config.embedded.json 优先，否则 default_config.json 模板），
	// 历史/设置/预设/输出都放到 exe 所在目录
	embeddedCfg, err := embeddedConfigBytes()
	if err != nil {
		return nil, "", "", fmt.Errorf("未找到 config.json（%v），内嵌配置也不可用: %v", lastErr, err)
	}
	cfg, err := client.ParseConfigLoose(embeddedCfg)
	dir := "."
	if exeDir != "" {
		dir = exeDir
	}
	if absDir, e := filepath.Abs(dir); e == nil {
		dir = absDir
	}
	if !filepath.IsAbs(cfg.OutDir) {
		cfg.OutDir = filepath.Join(dir, cfg.OutDir)
	}
	return cfg, dir, "", nil
}

// emit 在 UI 线程调用 JS 回调: window[name](...args)
func emit(w webview.WebView, name string, args ...any) {
	if w == nil {
		return
	}
	b, _ := json.Marshal(args)
	w.Dispatch(func() {
		w.Eval(fmt.Sprintf("window.%s && window.%s.apply(null, %s)", name, name, b))
	})
}

func jsString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}
