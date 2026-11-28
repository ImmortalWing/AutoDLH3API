// 平台/目录/界面配置 相关绑定
package app

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"

	webview "github.com/webview/webview_go"

	"h3api/client"
	"h3api/internal/catalog"
	"h3api/internal/store"
	"h3api/internal/win"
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
			"presets_base": a.PresetsBase,
			"assets_base":  a.AssetsBase,
			"out_dir":      cfg.OutDir,
			"has_token":    cfg.TokenFor(platformID) != "",
			"settings":     a.Settings.Get(),
		})
		return string(b)
	})

	// 设置面板：读取当前配置。platformID 为 UI 当前选中的平台（旧前端不传时用 config 的平台）
	w.Bind("goGetConfig", func(platformID string) string {
		if catalog.FindPlatform(platformID) == nil {
			platformID = cfg.Platform
		}
		b, _ := json.Marshal(map[string]any{
			"platform":    platformID,
			"token":       cfg.TokenFor(platformID),
			"concurrency": cfg.Concurrency,
			"timeout_sec": cfg.TimeoutSec,
			"out_dir":     cfg.OutDir,
		})
		return string(b)
	})

	// 设置面板：保存配置。Token / 超时对新任务立即生效（run 每次从 cfg 读）；
	// 并发数同步到任务队列立即生效（SetConcurrency）。未知额外字段丢失可接受。
	// Token 写入对应平台的 platforms 条目；顶层 token 仅在 autodl 平台时同步（旧字段兼容）
	w.Bind("goSaveConfig", func(cfgJSON string) string {
		var in struct {
			Platform    string `json:"platform"`
			Token       string `json:"token"`
			Concurrency int    `json:"concurrency"`
			TimeoutSec  int    `json:"timeout_sec"`
		}
		if err := json.Unmarshal([]byte(cfgJSON), &in); err != nil {
			return "参数格式错误: " + err.Error()
		}
		platform := in.Platform
		if platform == "" || catalog.FindPlatform(platform) == nil {
			platform = cfg.Platform
		}
		if in.Token != "" {
			if cfg.Platforms == nil {
				cfg.Platforms = map[string]client.PlatformCred{}
			}
			pc := cfg.Platforms[platform]
			pc.Token = in.Token
			cfg.Platforms[platform] = pc
			if platform == "autodl" {
				cfg.Token = in.Token // 顶层 token 兼容字段同步，保证 TokenFor 取到新值
			}
		}
		if in.Concurrency > 0 {
			cfg.Concurrency = in.Concurrency
			a.Queue.SetConcurrency(in.Concurrency)
		}
		if in.TimeoutSec > 0 {
			cfg.TimeoutSec = in.TimeoutSec
		}
		// 保存前把位于数据目录下的 out_dir 归一化为相对路径，
		// 避免把运行机绝对路径写死进配置文件（发布形态换机器后仍可用）
		if rel, err := filepath.Rel(a.CfgDir, cfg.OutDir); err == nil && !strings.HasPrefix(rel, "..") {
			cfg.OutDir = rel
		}
		b, err := json.MarshalIndent(cfg, "", "  ")
		if err != nil {
			return err.Error()
		}
		// 写回配置源文件（发布形态为 exe旁\config\config.json）；源未知时落盘 CfgDir
		savePath := filepath.Join(a.CfgDir, "config.json")
		if a.ConfigPath != "" {
			savePath = a.ConfigPath
		}
		if err := store.WriteFileAtomic(savePath, b, 0o644); err != nil {
			return err.Error()
		}
		return ""
	})

	// 窗口尺寸记忆：前端 resize 防抖后触发，实际尺寸由 Go 侧用 Win32 量（进程内坐标与恢复用的
	// SetWindowSize 同单位，不受 WebView2 物理像素与宿主虚拟化坐标不一致的影响），写进 settings.json
	w.Bind("goSaveWindowSize", func(string) string {
		ww, hh, ok := win.WindowSize(w.Window())
		if !ok {
			return "" // 最大化中：保留上次窗口化尺寸
		}
		if ww < 480 || ww > 3840 || hh < 320 || hh > 2160 {
			return "" // 越界值直接忽略
		}
		b, _ := json.Marshal(map[string]int{"win_w": ww, "win_h": hh})
		if err := a.Settings.Update(string(b)); err != nil {
			return err.Error()
		}
		return ""
	})
}
