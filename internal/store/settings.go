// 界面设置记忆，持久化到配置文件同目录的 settings.json
package store

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"time"
)

type UISettings struct {
	Platform   string `json:"platform"`
	WorkflowID string `json:"workflow_id"`
	Prompt     string `json:"prompt"`
	Duration   int    `json:"duration"`
	Resolution string `json:"resolution"`
	// SenseNova 三个开关的界面记忆：水印默认关，润色与自修正默认开。
	// 用 *bool 区分「用户没保存过（nil→取默认）」与「显式 false」
	Watermark      *bool  `json:"watermark"`
	PromptExtend   *bool  `json:"prompt_extend"`
	SelfCorrection *bool  `json:"self_correction"`
	GenCount       int    `json:"gen_count"` // 一次生成几张（拆成多个任务入队）
	Theme          string `json:"theme"`     // "dark"/"light"；空=按时间自动（8:00-24:00 深色，其余浅色）
	FixPos         bool   `json:"fix_pos"`   // 参考图固定位置：开启后不可拖动调序
	WinW           int    `json:"win_w"`    // 上次关闭时的窗口视口尺寸（CSS 像素），启动时恢复；0=用默认 920x780
	WinH           int    `json:"win_h"`
	// 模块化生成页跨启动记忆：模块内容与各预设名称框
	ModModules map[string]string `json:"mod_modules"`
	ModNames   map[string]string `json:"mod_names"`
	// 画布 UI 状态键值袋（节点库/抽屉开合、标签页、分组折叠；前端整袋读写，
	// 合并式 Update 对 map 字段是整袋替换，前端以内存态 CV_STATE 为权威）
	Cv map[string]string `json:"cv,omitempty"`
}

type SettingsStore struct {
	mu   sync.Mutex
	path string
	S    UISettings
}

func LoadSettings(dir string) *SettingsStore {
	s := &SettingsStore{path: filepath.Join(dir, "settings.json")}
	if b, err := os.ReadFile(s.path); err == nil {
		if err := json.Unmarshal(b, &s.S); err != nil {
			// 损坏时保留原文件待人工恢复（改名 .corrupt-*），回到默认设置
			_ = os.Rename(s.path, s.path+".corrupt-"+time.Now().Format("0102-150405"))
			return s
		}
	}
	return s
}

// Update 合并式更新：JSON 未携带的字段保留原值，
// 生成页与模块页各自保存互不覆盖
func (s *SettingsStore) Update(settingsJSON string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	merged := s.S
	if err := json.Unmarshal([]byte(settingsJSON), &merged); err != nil {
		return err
	}
	s.S = merged
	b, _ := json.MarshalIndent(s.S, "", "  ")
	return WriteFileAtomic(s.path, b, 0o644)
}

func (s *SettingsStore) Get() UISettings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.S
}
