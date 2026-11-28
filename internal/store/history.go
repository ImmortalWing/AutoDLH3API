// 生成历史记录，持久化到配置文件同目录的 history.json
package store

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const maxHistory = 200

type HistoryEntry struct {
	TaskID     string   `json:"task_id"`
	Platform   string   `json:"platform"`
	WorkflowID string   `json:"workflow_id"`
	WfName     string   `json:"wf_name"`
	Prompt     string   `json:"prompt"`
	Duration   int      `json:"duration"`
	Resolution string   `json:"resolution"`
	Images     int      `json:"images"`
	Audios     int      `json:"audios"`
	Videos     int      `json:"videos"`
	Cost       float64  `json:"cost"`   // 费用估算（元）
	Status     string   `json:"status"` // SUCCESS / FAILED
	Files      []string `json:"files"`
	CreatedAt  string   `json:"created_at"`
}

type HistoryStore struct {
	mu      sync.Mutex
	path    string
	Entries []HistoryEntry `json:"entries"`
}

func LoadHistory(dir string) *HistoryStore {
	s := &HistoryStore{path: filepath.Join(dir, "history.json")}
	if b, err := os.ReadFile(s.path); err == nil {
		if err := json.Unmarshal(b, s); err != nil {
			// 文件损坏时不覆盖不删除：改名为 .corrupt-* 保留原始字节待人工恢复，从空列表继续运行
			_ = os.Rename(s.path, s.path+".corrupt-"+time.Now().Format("0102-150405"))
			return s
		}
		if isEmptyJSON(b) {
			// 被截断/清空成 {}、null、空白：与损坏同等对待，避免下一次 Add 静默覆盖
			_ = os.Rename(s.path, s.path+".corrupt-"+time.Now().Format("0102-150405"))
			s.Entries = nil
		}
	}
	return s
}

// Add 新增一条历史（插到最前），超 maxHistory 截断最旧的；返回落盘错误
func (s *HistoryStore) Add(e HistoryEntry) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e.CreatedAt == "" {
		e.CreatedAt = time.Now().Format("2006-01-02 15:04:05")
	}
	s.Entries = append([]HistoryEntry{e}, s.Entries...)
	if len(s.Entries) > maxHistory {
		s.Entries = s.Entries[:maxHistory]
	}
	return s.saveLocked()
}

// Get 按任务 ID 查找历史条目，不存在时 ok=false
func (s *HistoryStore) Get(taskID string) (entry HistoryEntry, ok bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.Entries {
		if e.TaskID == taskID {
			return e, true
		}
	}
	return entry, false
}

// Delete 删除指定任务的历史条目并返回被删条目（供调用方决定是否同时删生成文件），
// 不存在时 ok=false；返回落盘错误
func (s *HistoryStore) Delete(taskID string) (entry HistoryEntry, ok bool, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, e := range s.Entries {
		if e.TaskID == taskID {
			s.Entries = append(s.Entries[:i], s.Entries[i+1:]...)
			return e, true, s.saveLocked()
		}
	}
	return entry, false, nil
}

// Clear 清空全部历史记录（生成文件保留），返回清除条数
func (s *HistoryStore) Clear() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := len(s.Entries)
	if n > 0 {
		s.Entries = nil
		s.saveLocked()
	}
	return n
}

func (s *HistoryStore) JSON() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, _ := json.Marshal(s.Entries)
	return string(b)
}

func (s *HistoryStore) saveLocked() error {
	b, err := json.MarshalIndent(map[string]any{"entries": s.Entries}, "", "  ")
	if err != nil {
		return err
	}
	return WriteFileAtomic(s.path, b, 0o644)
}
