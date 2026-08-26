// 平台/目录/界面配置 相关绑定
package app

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"

	webview "github.com/webview/webview_go"

	"h3api/client"
	"h3api/internal/catalog"
)

func (a *App) bindConfig(w webview.WebView) {
	cfg := a.Cfg

	w.Bind("goGetPlatforms", func() string {
		list := make([]map[string]string, 0, len(catalog.Platforms))
		for _, p := range catalog.Platforms {
			list = append(list, map[string]string{"id": p.ID, "name": p.Name})
		}
		b, _ := json.Marshal(map[string]any{"platforms": list, "default": cfg.Platform})
		return string(b)
	})

	w.Bind("goGetCatalog", func(platformID string) string {
		p := catalog.FindPlatform(platformID)
		if p == nil {
			return fmt.Sprintf(`{"error":%s}`, jsString("未知平台: "+platformID))
		}
		b, _ := json.Marshal(map[string]any{
			"workflows":    p.Catalog,
			"default_wf":   cfg.WorkflowID,
			"params":       cfg.Params,
			"file_base":    a.FileBase,
			"prompts_base": a.PromptsBase,
			"out_dir":      cfg.OutDir,
			"has_token":    cfg.TokenFor(platformID) != "",
			"settings":     a.Settings.Get(),
		})
		return string(b)
	})

	// 设置面板：读取当前配置
	w.Bind("goGetConfig", func() string {
		b, _ := json.Marshal(map[string]any{
			"token":       cfg.TokenFor(cfg.Platform),
			"concurrency": cfg.Concurrency,
			"timeout_sec": cfg.TimeoutSec,
			"out_dir":     cfg.OutDir,
		})
		return string(b)
	})

	// 设置面板：保存配置。Token / 超时对新任务立即生效（run 每次从 cfg 读）；
	// 并发数只写文件，不重建信号量（重启生效）。未知额外字段丢失可接受
	w.Bind("goSaveConfig", func(cfgJSON string) string {
		var in struct {
			Token       string `json:"token"`
			Concurrency int    `json:"concurrency"`
			TimeoutSec  int    `json:"timeout_sec"`
		}
		if err := json.Unmarshal([]byte(cfgJSON), &in); err != nil {
			return "参数格式错误: " + err.Error()
		}
		if in.Token != "" {
			if cfg.Platforms == nil {
				cfg.Platforms = map[string]client.PlatformCred{}
			}
			pc := cfg.Platforms[cfg.Platform]
			pc.Token = in.Token
			cfg.Platforms[cfg.Platform] = pc
			cfg.Token = in.Token // 顶层 token 兼容字段同步，保证 TokenFor 取到新值
		}
		if in.Concurrency > 0 {
			cfg.Concurrency = in.Concurrency
		}
		if in.TimeoutSec > 0 {
			cfg.TimeoutSec = in.TimeoutSec
		}
		b, err := json.MarshalIndent(cfg, "", "  ")
		if err != nil {
			return err.Error()
		}
		if err := os.WriteFile(filepath.Join(a.CfgDir, "config.json"), b, 0o644); err != nil {
			return err.Error()
		}
		return ""
	})
}
