// Package web 前端资源：embed ui.html 与各 JS 模块，HTML() 按固定顺序注入
package web

import (
	"embed"
	"strings"
)

//go:embed ui.html player.js js vendor
var assets embed.FS

// jsOrder JS 模块注入顺序：vendor 是第三方库（LeaferUI 全局），util 提供公共函数，
// player 是独立播放器模块，main 含初始化入口必须最后；跨模块调用都发生在运行时（init 之后）。
// 节点画布按角色分文件：nc-core 基础设施 → nc-nodes 节点定义 → nc-node-api API 节点 →
// nc-drawer 右侧抽屉 → ncanvas 主入口；nc-nodes 的顶层常量（NC_TYPES/NC_LIB_GROUPS）被
// nc-drawer 顶层求值引用，顺序不能颠倒（唯一硬约束）。
var jsOrder = []string{
	"vendor/leafer.min.js",
	"player.js",
	"js/util.js",
	"js/components.js",
	"js/gen.js",
	"js/prompts.js",
	"js/history.js",
	"js/settings.js",
	"js/nc-core.js",
	"js/nc-nodes.js",
	"js/nc-node-api.js",
	"js/nc-drawer.js",
	"js/ncanvas.js",
	"js/assets.js",
	"js/main.js",
}

// HTML 返回注入全部 JS 模块后的完整页面
func HTML() string {
	ui, err := assets.ReadFile("ui.html")
	if err != nil {
		return "ui.html missing: " + err.Error()
	}
	var sb strings.Builder
	for _, f := range jsOrder {
		b, err := assets.ReadFile(f)
		if err != nil {
			return "js module missing: " + f
		}
		sb.WriteString("<script>\n")
		sb.Write(b)
		sb.WriteString("\n</script>\n")
	}
	out := strings.Replace(string(ui), "<!--APP_JS-->", sb.String(), 1)
	if strings.Contains(out, "<!--APP_JS-->") {
		// 占位符未被替换：ui.html 缺失注入锚点，页面将没有脚本且很难排查，
		// 尽早返回错误串让装配层暴露问题（HTML 的签名决定了只能以文本报错）
		return "ui.html missing <!--APP_JS--> anchor"
	}
	return out
}
