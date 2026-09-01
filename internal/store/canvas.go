// 节点画布：画布平移/缩放、节点与连线持久化到配置目录 canvas.json。
// 内容是自由 JSON（节点结构由前端定义演进），Go 侧只做合法性校验与原子写盘
package store

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

type CanvasStore struct {
	mu   sync.Mutex
	path string
	data json.RawMessage
}

func LoadCanvas(cfgDir string) *CanvasStore {
	s := &CanvasStore{path: filepath.Join(cfgDir, "canvas.json")}
	if b, err := os.ReadFile(s.path); err == nil {
		if json.Valid(b) {
			s.data = b
		} else {
			// 损坏时保留原文件待人工恢复（改名 .corrupt-*），从空画布继续运行
			_ = os.Rename(s.path, s.path+".corrupt-"+time.Now().Format("0102-150405"))
		}
	}
	return s
}

// Get 返回画布 JSON（空库返回空串，前端按空画布处理）
func (s *CanvasStore) Get() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return string(s.data)
}

// Save 校验合法 JSON 后原子写盘
func (s *CanvasStore) Save(raw string) error {
	if !json.Valid([]byte(raw)) {
		return fmt.Errorf("画布数据不是合法 JSON")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.data = json.RawMessage(raw)
	return WriteFileAtomic(s.path, []byte(raw), 0o644)
}
