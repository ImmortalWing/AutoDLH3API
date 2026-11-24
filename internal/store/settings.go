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

// Update 用 JS 提交的完整设置覆盖并保存
func (s *SettingsStore) Update(settingsJSON string) error {
	var st UISettings
	if err := json.Unmarshal([]byte(settingsJSON), &st); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.S = st
	b, _ := json.MarshalIndent(st, "", "  ")
	return WriteFileAtomic(s.path, b, 0o644)
}

func (s *SettingsStore) Get() UISettings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.S
}
