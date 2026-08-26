// 预设：保存完整输入参数与参考文件，点击即可恢复
package store

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const maxPresets = 50

type PresetFile struct {
	Name    string `json:"name"`
	DataURL string `json:"data_url"`
}

type Preset struct {
	Name       string       `json:"name"`
	Platform   string       `json:"platform"`
	WorkflowID string       `json:"workflow_id"`
	Prompt     string       `json:"prompt"`
	Duration   int          `json:"duration"`
	Resolution string       `json:"resolution"`
	Images     []PresetFile `json:"images"`
	Audios     []PresetFile `json:"audios"`
	CreatedAt  string       `json:"created_at"`
}

type PresetStore struct {
	mu      sync.Mutex
	path    string
	Presets []Preset `json:"presets"`
}

func LoadPresets(dir string) *PresetStore {
	s := &PresetStore{path: filepath.Join(dir, "presets.json")}
	if b, err := os.ReadFile(s.path); err == nil {
		_ = json.Unmarshal(b, s)
	}
	return s
}

// Save 新增或按名覆盖预设；新保存的预设排到列表最前
func (s *PresetStore) Save(presetJSON string) error {
	var p Preset
	if err := json.Unmarshal([]byte(presetJSON), &p); err != nil {
		return err
	}
	if p.Name == "" {
		return fmt.Errorf("预设名称不能为空")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if p.CreatedAt == "" {
		p.CreatedAt = time.Now().Format("2006-01-02 15:04:05")
	}
	for i, e := range s.Presets {
		if e.Name == p.Name {
			s.Presets = append(s.Presets[:i], s.Presets[i+1:]...)
			s.Presets = append([]Preset{p}, s.Presets...)
			return s.saveLocked()
		}
	}
	s.Presets = append([]Preset{p}, s.Presets...)
	if len(s.Presets) > maxPresets {
		s.Presets = s.Presets[:maxPresets]
	}
	return s.saveLocked()
}

func (s *PresetStore) Delete(name string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, e := range s.Presets {
		if e.Name == name {
			s.Presets = append(s.Presets[:i], s.Presets[i+1:]...)
			_ = s.saveLocked()
			return true
		}
	}
	return false
}

// List 返回当前预设列表的拷贝（供提示词库导入用）
func (s *PresetStore) List() []Preset {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Preset, len(s.Presets))
	copy(out, s.Presets)
	return out
}

func (s *PresetStore) JSON() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, _ := json.Marshal(s.Presets)
	return string(b)
}

// Export 返回与 presets.json 相同的 {"presets":[...]} 格式 JSON 字节，用于导出到文件
func (s *PresetStore) Export() []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, _ := json.MarshalIndent(map[string]any{"presets": s.Presets}, "", "  ")
	return b
}

// ExportOne 导出单个预设（同样的 {"presets":[...]} 包装格式，可直接再导入）；不存在返回 false
func (s *PresetStore) ExportOne(name string) ([]byte, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, p := range s.Presets {
		if p.Name == name {
			b, _ := json.MarshalIndent(map[string]any{"presets": []Preset{p}}, "", "  ")
			return b, true
		}
	}
	return nil, false
}

// Import 解析预设文件并合并进现有预设，兼容 {"presets":[...]} 与纯数组两种格式；
// 逐条校验 name 非空，按名覆盖合并，总数超 maxPresets 时截断（保留最新的），写盘。
// 返回导入条数与合并后总条数。
func (s *PresetStore) Import(b []byte) (int, int, error) {
	var list []Preset
	var wrapper struct {
		Presets []Preset `json:"presets"`
	}
	if err := json.Unmarshal(b, &wrapper); err == nil && wrapper.Presets != nil {
		list = wrapper.Presets
	} else if err := json.Unmarshal(b, &list); err != nil {
		return 0, 0, fmt.Errorf("无法解析预设文件: %v", err)
	}
	for _, p := range list {
		if strings.TrimSpace(p.Name) == "" {
			return 0, 0, fmt.Errorf("文件中存在名称为空的预设")
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().Format("2006-01-02 15:04:05")
	// 逆序逐条前插，使文件内的排列顺序保留在列表顶部
	for i := len(list) - 1; i >= 0; i-- {
		p := list[i]
		if p.CreatedAt == "" {
			p.CreatedAt = now
		}
		replaced := false
		for j, e := range s.Presets {
			if e.Name == p.Name {
				s.Presets[j] = p
				replaced = true
				break
			}
		}
		if !replaced {
			s.Presets = append([]Preset{p}, s.Presets...)
		}
	}
	if len(s.Presets) > maxPresets {
		s.Presets = s.Presets[:maxPresets]
	}
	if err := s.saveLocked(); err != nil {
		return 0, 0, err
	}
	return len(list), len(s.Presets), nil
}

func (s *PresetStore) saveLocked() error {
	b, err := json.MarshalIndent(map[string]any{"presets": s.Presets}, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(s.path, b, 0o644)
}
