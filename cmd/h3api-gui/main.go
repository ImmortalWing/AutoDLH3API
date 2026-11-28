// h3api-gui - 灵绘台：AutoDL ComfyUI 生成工作站桌面客户端 (WebView2)
package main

import (
	"encoding/json"
	"fmt"

	webview "github.com/webview/webview_go"

	"h3api/internal/app"
	"h3api/internal/store"
	"h3api/internal/win"
	"h3api/web"
)

func main() {
	cfg, cfgDir, cfgPath, cfgErr := app.LoadGUIConfig()

	w := webview.New(false)
	defer w.Destroy()
	w.SetTitle("灵绘台 · AI 视频图片生成")
	// 恢复上次关闭时的窗口大小（记录在 settings.json，Win32 虚拟化逻辑像素、含边框），没有记录则用默认
	restored := false
	if cfgErr == nil {
		if st := store.LoadSettings(cfgDir).Get(); st.WinW >= 480 && st.WinH >= 320 {
			win.SetWindowSize(w.Window(), st.WinW, st.WinH)
			restored = true
		}
	}
	if !restored {
		w.SetSize(920, 780, webview.HintNone)
	}
	win.CenterWindow(w.Window()) // 启动即窗口化居中（主显示器工作区中央）

	if cfgErr != nil {
		w.Bind("goGetPlatforms", func() string {
			return fmt.Sprintf(`{"error":%s}`, jsString(cfgErr.Error()))
		})
		w.SetHtml(web.HTML())
	} else {
		a := app.New(w, cfg, cfgDir)
		a.SetConfigPath(cfgPath)
		a.Bind(w)
		if a.UIBase != "" {
			w.Navigate(a.UIBase) // 本地回环 HTTP 下发 UI：加载快、主题已注入、真实 http 源
		} else {
			w.SetHtml(web.HTML()) // 回退：静态服务起不来时直接内嵌
		}
	}

	w.Run()
}

func jsString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}
