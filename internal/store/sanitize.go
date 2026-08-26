// Package store 持久化 Store：mutex + JSON 文件，统一 loadXxx(dir)/Save/Delete/JSON/saveLocked 模式
package store

import "strings"

// SanitizeFileName 把 Windows 文件名非法字符替换为下划线，并去掉收尾的空格和点
func SanitizeFileName(s string) string {
	r := strings.NewReplacer(
		`\`, "_", `/`, "_", `:`, "_", `*`, "_", `?`, "_",
		`"`, "_", `<`, "_", `>`, "_", `|`, "_",
	)
	s = strings.Trim(r.Replace(s), " .")
	if s == "" {
		return "preset"
	}
	return s
}
