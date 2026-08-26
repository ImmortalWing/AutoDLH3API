// Package app webview 装配层：聚合配置与各 Store，向 JS 暴露 goXxx 绑定
package app

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"

	webview "github.com/webview/webview_go"

	"h3api/client"
	"h3api/internal/store"
	"h3api/internal/task"
	"h3api/internal/win"
)

//go:embed default_config.json
var embeddedConfig []byte

// App 聚合 GUI 运行所需的全部状态，取代原先的多参数 bindAPI
type App struct {
	Cfg         *client.Config
	CfgDir      string
	History     *store.HistoryStore
	Settings    *store.SettingsStore
	Presets     *store.PresetStore
	PromptLib   *store.PromptLibStore
	FileBase    string
	PromptsBase string
	Queue       *task.Queue
}

// New 装配 App：加载各 Store、起静态服务、创建任务队列（emit/flash 以闭包注入，task 不依赖 webview）
func New(w webview.WebView, cfg *client.Config, cfgDir string) *App {
	a := &App{Cfg: cfg, CfgDir: cfgDir}
	a.History = store.LoadHistory(cfgDir)
	a.Settings = store.LoadSettings(cfgDir)
	a.Presets = store.LoadPresets(cfgDir)
	a.PromptLib = store.LoadPromptLib(cfgDir)
	a.FileBase, a.PromptsBase = serveStaticDirs(cfg.OutDir, a.PromptLib.Dir())
	a.Queue = task.New(cfg, a.History,
		func(name string, args ...any) { emit(w, name, args...) },
		func() { win.FlashWindow(w.Window()) })
	return a
}

// Bind 注册全部 goXxx 绑定（按域分散在 bind_config/bind_task/bind_data）
func (a *App) Bind(w webview.WebView) {
	a.bindConfig(w)
	a.bindTask(w)
	a.bindData(w)
}

// serveStaticDirs 在本地回环地址起静态服务：
// /files/ 供历史记录预览已下载的生成结果，/prompts/ 供提示词库展示效果图
func serveStaticDirs(outDir, promptsDir string) (fileBase, promptsBase string) {
	_ = os.MkdirAll(outDir, 0o755)
	_ = os.MkdirAll(promptsDir, 0o755)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", ""
	}
	mux := http.NewServeMux()
	mux.Handle("/files/", http.StripPrefix("/files/", http.FileServer(http.Dir(outDir))))
	mux.Handle("/prompts/", http.StripPrefix("/prompts/", http.FileServer(http.Dir(promptsDir))))
	go func() { _ = http.Serve(ln, mux) }()
	base := fmt.Sprintf("http://%s", ln.Addr().String())
	return base + "/files/", base + "/prompts/"
}

// LoadGUIConfig 依次尝试 当前目录、exe 所在目录 下的 config.json，
// 都找不到时回退到内嵌的默认配置模板（数据目录取 exe 所在目录），
// 返回配置、配置/数据所在目录；相对路径的 out_dir 解析为相对该目录的绝对路径
func LoadGUIConfig() (*client.Config, string, error) {
	dirs := []string{"."}
	if exe, e := os.Executable(); e == nil {
		dirs = append(dirs, filepath.Dir(exe))
	}
	var lastErr error
	for _, dir := range dirs {
		cfg, err := client.LoadConfig(filepath.Join(dir, "config.json"))
		if err != nil {
			lastErr = err
			continue
		}
		absDir, e := filepath.Abs(dir)
		if e == nil {
			dir = absDir
		}
		if !filepath.IsAbs(cfg.OutDir) {
			cfg.OutDir = filepath.Join(dir, cfg.OutDir)
		}
		return cfg, dir, nil
	}
	// 回退：内嵌默认配置模板，历史/设置/预设/输出都放到 exe 所在目录
	cfg, err := client.ParseConfig(embeddedConfig)
	if err != nil {
		return nil, "", fmt.Errorf("未找到 config.json（%v），内嵌配置也不可用: %v", lastErr, err)
	}
	dir := "."
	if exe, e := os.Executable(); e == nil {
		dir = filepath.Dir(exe)
	}
	if absDir, e := filepath.Abs(dir); e == nil {
		dir = absDir
	}
	if !filepath.IsAbs(cfg.OutDir) {
		cfg.OutDir = filepath.Join(dir, cfg.OutDir)
	}
	return cfg, dir, nil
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
