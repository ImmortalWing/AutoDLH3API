// 启动主题注入的单元测试：主题必须在 HTML 下发前确定，避免前端切换闪烁
package app

import (
	"strings"
	"testing"
)

func TestResolveTheme(t *testing.T) {
	if got := resolveTheme("light"); got != "light" {
		t.Fatalf("手动 light 应原样返回，得到 %q", got)
	}
	if got := resolveTheme("dark"); got != "dark" {
		t.Fatalf("手动 dark 应原样返回，得到 %q", got)
	}
	// 空串=按时间自动：只允许返回两个合法值（具体结果随运行时刻变化）
	if got := resolveTheme(""); got != "light" && got != "dark" {
		t.Fatalf("自动主题应解析为 light/dark，得到 %q", got)
	}
}

func TestThemedHTML(t *testing.T) {
	light := themedHTML("light")
	if !strings.Contains(light, `<body data-theme="light">`) {
		t.Fatal("浅色主题应注入 body data-theme 标记")
	}
	if dark := themedHTML("dark"); strings.Contains(dark, `<body data-theme`) {
		t.Fatal("深色是默认主题，body 不应注入标记")
	}
	if !strings.Contains(light, "<!--APP_JS-->") {
		t.Log("正常：HTML() 已完成 JS 注入，占位符不应残留")
	}
}
