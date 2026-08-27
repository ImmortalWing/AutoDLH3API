// h3api-gui - AutoDL 快速 API 桌面客户端 (WebView2)
package main

import (
	"encoding/json"
	"fmt"

	webview "github.com/webview/webview_go"

	"h3api/internal/app"
	"h3api/web"
)

func main() {
	cfg, cfgDir, cfgPath, cfgErr := app.LoadGUIConfig()

	w := webview.New(false)
	defer w.Destroy()
	w.SetTitle("AutoDL快速API客户端")
	w.SetSize(920, 780, webview.HintNone)

	if cfgErr != nil {
		w.Bind("goGetPlatforms", func() string {
			return fmt.Sprintf(`{"error":%s}`, jsString(cfgErr.Error()))
		})
	} else {
		a := app.New(w, cfg, cfgDir)
		a.SetConfigPath(cfgPath)
		a.Bind(w)
	}

	w.SetHtml(web.HTML())
	w.Run()
}

func jsString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}
