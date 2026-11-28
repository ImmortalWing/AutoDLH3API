// 历史 / 预设 / 提示词库 / 界面设置 相关绑定
package app

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	webview "github.com/webview/webview_go"

	"h3api/internal/store"
	"h3api/internal/win"
)

func (a *App) bindData(w webview.WebView) {
	history, settings, presets, promptLib, modPresets := a.History, a.Settings, a.Presets, a.PromptLib, a.ModPresets
	assets := a.Assets

	// 保存界面设置（提示词、时长、分辨率、工作流、平台）
	w.Bind("goSaveSettings", func(settingsJSON string) string {
		if err := settings.Update(settingsJSON); err != nil {
			return err.Error()
		}
		return ""
	})

	// 读取界面设置（模块页恢复模块内容用；与 goSaveSettings 合并式写入配套）
	w.Bind("goGetSettings", func() string {
		b, _ := json.Marshal(settings.Get())
		return string(b)
	})

	w.Bind("goGetHistory", func() string {
		return history.JSON()
	})

	// 清空全部历史记录（生成文件保留），返回清除条数
	w.Bind("goClearHistory", func() int {
		return history.Clear()
	})

	// 把输出目录里的生成结果文件收进资产库（历史卡片"存为资产"）。
	// 只接受文件名（取 Base 后拼到输出目录），杜绝路径穿越到输出目录之外
	w.Bind("goSaveAssetFile", func(name string) string {
		base := filepath.Base(strings.TrimSpace(name))
		if base == "." || base == string(filepath.Separator) || base == "" {
			return "!文件名不能为空"
		}
		fp := filepath.Join(a.Cfg.OutDir, base)
		if _, err := assets.ImportFile(fp); err != nil {
			return "!" + err.Error()
		}
		return ""
	})

	// 删除历史条目；delFiles 为真时同时删除其生成文件。
	// 仅允许删除位于输出目录内的文件，防止伪造的历史记录删到任意路径。
	// 先删文件再删记录：文件删除失败时记录保留，用户可重试，避免文件变孤儿
	w.Bind("goDeleteHistory", func(taskID string, delFiles bool) string {
		entry, ok := history.Get(taskID)
		if !ok {
			return "记录不存在"
		}
		if delFiles && len(entry.Files) > 0 {
			base, err := filepath.Abs(a.Cfg.OutDir)
			if err != nil {
				return "!" + err.Error()
			}
			for _, f := range entry.Files {
				fp, err := filepath.Abs(f)
				if err != nil || !strings.HasPrefix(fp, base+string(filepath.Separator)) {
					continue
				}
				if err := os.Remove(fp); err != nil && !os.IsNotExist(err) {
					return "!删除文件失败: " + fp + ": " + err.Error()
				}
			}
		}
		if _, _, err := history.Delete(taskID); err != nil {
			return "!删除历史记录失败: " + err.Error()
		}
		return ""
	})

	// 打开历史条目所在的输出目录并选中其第一个生成文件；
	// 文件已被移走时退化为直接打开输出目录。
	// 仅允许处理位于输出目录内的文件，防止伪造的历史记录打开任意路径
	w.Bind("goOpenHistoryDir", func(taskID string) string {
		entry, ok := history.Get(taskID)
		if !ok {
			return "记录不存在"
		}
		base, err := filepath.Abs(a.Cfg.OutDir)
		if err != nil {
			return "!" + err.Error()
		}
		for _, f := range entry.Files {
			fp, err := filepath.Abs(f)
			if err != nil || !strings.HasPrefix(fp, base+string(filepath.Separator)) {
				continue
			}
			if _, err := os.Stat(fp); err == nil {
				// explorer /select, 需要绝对路径；返回码非 0 也算打开成功，故只 Start 不 Wait
				if err := exec.Command("explorer", "/select,", fp).Start(); err != nil {
					return "!" + err.Error()
				}
				return ""
			}
		}
		if err := exec.Command("explorer", base).Start(); err != nil {
			return "!" + err.Error()
		}
		return ""
	})

	// 预设
	w.Bind("goGetPresets", func() string {
		return presets.JSON()
	})
	w.Bind("goSavePreset", func(presetJSON string) string {
		if err := presets.Save(presetJSON); err != nil {
			return err.Error()
		}
		return ""
	})
	w.Bind("goDeletePreset", func(name string) string {
		ok, err := presets.Delete(name)
		if err != nil {
			return "!" + err.Error()
		}
		if !ok {
			return "预设不存在"
		}
		return ""
	})

	// 预设导出/导入：约定返回 空串=用户取消，"!"开头=错误，其余=成功提示
	// name 非空且存在同名预设时只导出该条，默认文件名取预设名；否则导出全部
	w.Bind("goExportPresets", func(name string) string {
		data := presets.Export()
		defName := "presets.json"
		if name != "" {
			if single, ok := presets.ExportOne(name); ok {
				data = single
				defName = store.SanitizeFileName(name) + ".json"
			}
		}
		path, canceled, err := win.FileDialog(w.Window(), true, "导出预设", defName, "JSON 文件|*.json", "json")
		if err != nil {
			return "!" + err.Error()
		}
		if canceled {
			return ""
		}
		if err := os.WriteFile(path, data, 0o644); err != nil {
			return "!" + err.Error()
		}
		return "已导出预设"
	})
	w.Bind("goImportPresets", func() string {
		path, canceled, err := win.FileDialog(w.Window(), false, "导入预设", "", "JSON 文件|*.json", "json")
		if err != nil {
			return "!" + err.Error()
		}
		if canceled {
			return ""
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return "!" + err.Error()
		}
		n, total, err := presets.Import(b)
		if err != nil {
			return "!" + err.Error()
		}
		return fmt.Sprintf("已导入 %d 条预设，共 %d 条", n, total)
	})

	// 提示词库
	w.Bind("goGetPrompts", func() string {
		return promptLib.JSON()
	})
	w.Bind("goSavePrompt", func(entryJSON string) string {
		if err := promptLib.Save(entryJSON); err != nil {
			return err.Error()
		}
		return ""
	})
	w.Bind("goDeletePrompt", func(id string) string {
		ok, err := promptLib.Delete(id)
		if err != nil {
			return "!" + err.Error()
		}
		if !ok {
			return "提示词不存在"
		}
		return ""
	})

	// 上传效果图：返回 空串=用户取消，"!"开头=错误，其余=prompts/ 目录内文件名
	w.Bind("goPickPromptImage", func(id string) string {
		if id == "" {
			return "!缺少条目 ID"
		}
		path, canceled, err := win.FileDialog(w.Window(), false, "选择效果图", "", "图片文件|*.png;*.jpg;*.jpeg;*.webp;*.gif", "")
		if err != nil {
			return "!" + err.Error()
		}
		if canceled {
			return ""
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return "!" + err.Error()
		}
		name, err := promptLib.SaveImage(id, data, filepath.Ext(path))
		if err != nil {
			return "!" + err.Error()
		}
		return name
	})

	// 模块预设（模块化生成页：按 模块名+预设名 存取内容片段）
	w.Bind("goGetModPresets", func() string {
		return modPresets.JSON()
	})
	w.Bind("goSaveModPreset", func(entryJSON string) string {
		if err := modPresets.Save(entryJSON); err != nil {
			return err.Error()
		}
		return ""
	})
	w.Bind("goDeleteModPreset", func(module, name string) string {
		ok, err := modPresets.Delete(module, name)
		if err != nil {
			return "!" + err.Error()
		}
		if !ok {
			return "预设不存在"
		}
		return ""
	})

	// 模块预设导出/导入：约定与预设一致（空串=取消，"!"开头=错误，其余=成功提示）
	w.Bind("goExportModPresets", func() string {
		path, canceled, err := win.FileDialog(w.Window(), true, "导出模块预设", "modpresets.json", "JSON 文件|*.json", "json")
		if err != nil {
			return "!" + err.Error()
		}
		if canceled {
			return ""
		}
		if err := os.WriteFile(path, modPresets.Export(), 0o644); err != nil {
			return "!" + err.Error()
		}
		return "已导出模块预设"
	})
	w.Bind("goImportModPresets", func() string {
		path, canceled, err := win.FileDialog(w.Window(), false, "导入模块预设", "", "JSON 文件|*.json", "json")
		if err != nil {
			return "!" + err.Error()
		}
		if canceled {
			return ""
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return "!" + err.Error()
		}
		n, total, err := modPresets.Import(b)
		if err != nil {
			return "!" + err.Error()
		}
		return fmt.Sprintf("已导入 %d 条模块预设，共 %d 条", n, total)
	})

	// 资产库（可复用参考文件：图片/音频/视频）
	w.Bind("goGetAssets", func() string {
		return assets.JSON()
	})
	w.Bind("goSaveAsset", func(entryJSON string) string {
		if err := assets.Save(entryJSON); err != nil {
			return err.Error()
		}
		return ""
	})
	w.Bind("goDeleteAsset", func(id string) string {
		if assets.Delete(id) {
			return ""
		}
		return "资产不存在"
	})
	w.Bind("goRenameAsset", func(id, name string) string {
		if assets.Rename(id, name) {
			return ""
		}
		return "资产不存在或名称为空"
	})

	// 节点画布（LeaferJS 无限画布）：自由 JSON 整体读写
	w.Bind("goGetCanvas", func() string {
		return a.Canvas.Get()
	})
	w.Bind("goSaveCanvas", func(raw string) string {
		if err := a.Canvas.Save(raw); err != nil {
			return err.Error()
		}
		return ""
	})
	// 画布导出/导入：与预设同约定（空串=取消，"!"开头=错误）；导入返回文件内容交前端校验加载
	w.Bind("goExportCanvas", func(raw string) string {
		path, canceled, err := win.FileDialog(w.Window(), true, "导出画布", "canvas.json", "JSON 文件|*.json", "json")
		if err != nil {
			return "!" + err.Error()
		}
		if canceled {
			return ""
		}
		if err := os.WriteFile(path, []byte(raw), 0o644); err != nil {
			return "!" + err.Error()
		}
		return "已导出画布"
	})
	w.Bind("goImportCanvas", func() string {
		path, canceled, err := win.FileDialog(w.Window(), false, "导入画布", "", "JSON 文件|*.json", "json")
		if err != nil {
			return "!" + err.Error()
		}
		if canceled {
			return ""
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return "!" + err.Error()
		}
		if !json.Valid(b) {
			return "!画布文件不是合法 JSON"
		}
		return string(b)
	})

	// 从预设导入提示词：name 为空时导入全部；跳过提示词为空的预设，返回成功提示
	w.Bind("goImportPresetPrompts", func(name string) string {
		imported := 0
		for i, p := range presets.List() {
			if name != "" && p.Name != name {
				continue
			}
			if strings.TrimSpace(p.Prompt) == "" {
				continue
			}
			e := store.PromptEntry{
				ID:      fmt.Sprintf("pp%x-%d", time.Now().UnixNano(), i),
				Name:    p.Name,
				Content: p.Prompt,
			}
			b, _ := json.Marshal(e)
			if err := promptLib.Save(string(b)); err != nil {
				return "!" + err.Error()
			}
			imported++
		}
		if imported == 0 {
			return "!没有可导入的预设（预设不存在或提示词为空）"
		}
		return fmt.Sprintf("已导入 %d 条提示词", imported)
	})
}
