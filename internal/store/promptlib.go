// 提示词库：名称 + 内容 + 效果图，持久化到配置目录 prompts.json，效果图文件存 prompts/ 子目录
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
type PromptEntry struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Content   string `json:"content"`
	Image     string `json:"image"`      // prompts/ 目录内图片文件名（上传的效果图），可空
	MediaFile string `json:"media_file"` // 输出目录内文件名（历史导入的生成结果），可空
	CreatedAt string `json:"created_at"`
}

type PromptLibStore struct {
	mu      sync.Mutex
	path    string
	dir     string
	Entries []PromptEntry `json:"entries"`
}

func LoadPromptLib(cfgDir string) *PromptLibStore {
	s := &PromptLibStore{
		path: filepath.Join(cfgDir, "prompts.json"),
		dir:  filepath.Join(cfgDir, "prompts"),
	}
	_ = os.MkdirAll(s.dir, 0o755)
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

// Dir 返回效果图存储目录（供本地静态服务挂载）
func (s *PromptLibStore) Dir() string { return s.dir }

// Save 新增或按 ID 覆盖；效果图文件名变化时删除旧图片文件
func (s *PromptLibStore) Save(entryJSON string) error {
	var e PromptEntry
	if err := json.Unmarshal([]byte(entryJSON), &e); err != nil {
		return err
	}
	if strings.TrimSpace(e.Name) == "" {
		return fmt.Errorf("名称不能为空")
	}
	if e.ID == "" {
		return fmt.Errorf("缺少条目 ID")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if e.CreatedAt == "" {
		e.CreatedAt = time.Now().Format("2006-01-02 15:04:05")
	}
	oldImage := ""
	for i, old := range s.Entries {
		if old.ID == e.ID {
			oldImage = old.Image
			s.Entries[i] = e
			if err := s.saveLocked(); err != nil {
				return err
			}
			// 落盘成功后再删旧效果图：若先删图而写盘失败，JSON 会引用不存在的文件
			if oldImage != "" && oldImage != e.Image {
				_ = os.Remove(filepath.Join(s.dir, oldImage))
			}
			return nil
		}
	}
	s.Entries = append([]PromptEntry{e}, s.Entries...)
	return s.saveLocked()
}

func (s *PromptLibStore) Delete(id string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, e := range s.Entries {
		if e.ID == id {
			s.Entries = append(s.Entries[:i], s.Entries[i+1:]...)
			if err := s.saveLocked(); err != nil {
				return false, err
			}
			if e.Image != "" {
				_ = os.Remove(filepath.Join(s.dir, e.Image))
			}
			return true, nil
		}
	}
	return false, nil
}

// SaveImage 把效果图写入 prompts/ 目录，文件名取 <条目ID><扩展名>，返回文件名
func (s *PromptLibStore) SaveImage(id string, data []byte, ext string) (string, error) {
	switch strings.ToLower(ext) {
	case ".png", ".jpg", ".jpeg", ".webp", ".gif":
	default:
		return "", fmt.Errorf("不支持的图片格式: %s", ext)
	}
	name := SanitizeFileName(id) + strings.ToLower(ext)
	// 与 Save/Delete 保持同步：效果图文件名固定为 <ID><ext>，并发保存会互相覆盖/删除
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.WriteFile(filepath.Join(s.dir, name), data, 0o644); err != nil {
		return "", err
	}
	return name, nil
}

func (s *PromptLibStore) JSON() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, _ := json.Marshal(s.Entries)
	return string(b)
}

func (s *PromptLibStore) saveLocked() error {
	b, _ := json.MarshalIndent(map[string]any{"entries": s.Entries}, "", "  ")
	return WriteFileAtomic(s.path, b, 0o644)
}
