// 模块预设：模块化生成页各模块（主体定义/创作目标/保留分析…）的内容片段，
// 持久化到配置目录 modpresets.json，按 模块名+预设名 唯一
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

type ModPresetEntry struct {
	Module    string `json:"module"` // 模块键名，如 subject_definitions
	Name      string `json:"name"`
	Content   string `json:"content"`
	CreatedAt string `json:"created_at"`
}

type ModPresetStore struct {
	mu      sync.Mutex
	path    string
	Entries []ModPresetEntry `json:"entries"`
}

func LoadModPresets(cfgDir string) *ModPresetStore {
	s := &ModPresetStore{
		path: filepath.Join(cfgDir, "modpresets.json"),
	}
	if b, err := os.ReadFile(s.path); err == nil {
		if err := json.Unmarshal(b, s); err != nil {
			// 损坏时保留原文件待人工恢复（改名 .corrupt-*），从空库继续运行
			_ = os.Rename(s.path, s.path+".corrupt-"+time.Now().Format("0102-150405"))
			return s
		}
		if isEmptyJSON(b) {
			_ = os.Rename(s.path, s.path+".corrupt-"+time.Now().Format("0102-150405"))
			s.Entries = nil
		}
	}
	return s
}

// Save 新增或按 模块+名称 覆盖；新条目插到最前，保持列表按时间倒序
func (s *ModPresetStore) Save(entryJSON string) error {
	var e ModPresetEntry
	if err := json.Unmarshal([]byte(entryJSON), &e); err != nil {
		return err
	}
	e.Module = strings.TrimSpace(e.Module)
	e.Name = strings.TrimSpace(e.Name)
	if e.Module == "" {
		return fmt.Errorf("模块名不能为空")
	}
	if e.Name == "" {
		return fmt.Errorf("预设名称不能为空")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if e.CreatedAt == "" {
		e.CreatedAt = time.Now().Format("2006-01-02 15:04:05")
	}
	for i, old := range s.Entries {
		if old.Module == e.Module && old.Name == e.Name {
			s.Entries[i] = e
			return s.saveLocked()
		}
	}
	s.Entries = append([]ModPresetEntry{e}, s.Entries...)
	return s.saveLocked()
}

func (s *ModPresetStore) Delete(module, name string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, e := range s.Entries {
		if e.Module == module && e.Name == name {
			s.Entries = append(s.Entries[:i], s.Entries[i+1:]...)
			return true, s.saveLocked()
		}
	}
	return false, nil
}

func (s *ModPresetStore) JSON() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, _ := json.Marshal(s.Entries)
	return string(b)
}

func (s *ModPresetStore) saveLocked() error {
	b, _ := json.MarshalIndent(map[string]any{"entries": s.Entries}, "", "  ")
	return WriteFileAtomic(s.path, b, 0o644)
}
