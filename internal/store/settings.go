// 界面设置记忆，持久化到配置文件同目录的 settings.json
package store

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
)

type UISettings struct {
	Platform   string `json:"platform"`
	WorkflowID string `json:"workflow_id"`
	Prompt     string `json:"prompt"`
	Duration   int    `json:"duration"`
	Resolution string `json:"resolution"`
	Theme      string `json:"theme"` // "dark"/"light"；空=按时间自动（8:00-24:00 深色，其余浅色）
}

type SettingsStore struct {
	mu   sync.Mutex
	path string
	S    UISettings
}

func LoadSettings(dir string) *SettingsStore {
	s := &SettingsStore{path: filepath.Join(dir, "settings.json")}
	if b, err := os.ReadFile(s.path); err == nil {
		_ = json.Unmarshal(b, &s.S)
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
	return os.WriteFile(s.path, b, 0o644)
}

func (s *SettingsStore) Get() UISettings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.S
}
