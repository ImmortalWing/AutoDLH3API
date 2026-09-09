// 资产库：可复用的参考文件（图片/音频/视频），持久化到配置目录 assets.json，
// 文件本体存放在 assets/ 目录（内容 SHA-256 命名，相同内容自动去重，与预设同一套规则）。
// 生成页/模块页导入参考文件时可直接从资产库选取
package store

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	_ "golang.org/x/image/webp"
)

// 资产类型：img 图片 / aud 音频 / vid 视频
const (
	AssetImg = "img"
	AssetAud = "aud"
	AssetVid = "vid"
)

type AssetEntry struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Kind      string `json:"kind"`               // img / aud / vid
	File      string `json:"file"`               // assets/ 目录内的文件名（内容哈希命名）
	Mime      string `json:"mime"`               // 原始 MIME（还原 data_url / 判定类型用）
	W         int    `json:"w,omitempty"`        // 图片宽（像素）；前端按真实比例预留瀑布流卡片高度，避免加载后重排
	H         int    `json:"h,omitempty"`        // 图片高
	CreatedAt string `json:"created_at"`
	DataURL   string `json:"data_url,omitempty"` // 仅保存瞬间存在；落盘前转成 File
}

type AssetStore struct {
	mu     sync.Mutex
	path   string
	dir    string // 资产文件目录 cfgDir/assets
	Assets []AssetEntry `json:"assets"`
}

func LoadAssets(cfgDir string) *AssetStore {
	s := &AssetStore{
		path: filepath.Join(cfgDir, "assets.json"),
		dir:  filepath.Join(cfgDir, "assets"),
	}
	_ = os.MkdirAll(s.dir, 0o755)
	if b, err := os.ReadFile(s.path); err == nil {
		if err := json.Unmarshal(b, s); err != nil {
			// 损坏时保留原文件待人工恢复（改名 .corrupt-*），从空库继续运行
			_ = os.Rename(s.path, s.path+".corrupt-"+time.Now().Format("0102-150405"))
			return s
		}
	}
	s.backfillDims()
	return s
}

// backfillDims 给缺少宽高的历史图片资产补记尺寸（旧版数据没有 w/h），一次性回写
func (s *AssetStore) backfillDims() {
	dirty := false
	for i := range s.Assets {
		e := &s.Assets[i]
		if e.Kind != AssetImg || e.W != 0 || e.H != 0 || e.File == "" {
			continue
		}
		w, h := imageDims(filepath.Join(s.dir, e.File))
		if w > 0 && h > 0 {
			e.W, e.H = w, h
			dirty = true
		}
	}
	if dirty {
		_ = s.saveLocked()
	}
}

// imageDims 读取图片文件的像素尺寸；不支持/损坏的格式返回 0,0（前端回落默认比例）
func imageDims(path string) (int, int) {
	f, err := os.Open(path)
	if err != nil {
		return 0, 0
	}
	defer f.Close()
	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		return 0, 0
	}
	return cfg.Width, cfg.Height
}

// Dir 返回资产文件目录（供本地静态服务挂载）
func (s *AssetStore) Dir() string { return s.dir }

// resultExtMime 生成结果文件扩展名 → MIME（确定性映射，专供 ImportFile；
// 不复用 extToMime：.mp4 在 mimeToExt 里同时对应 audio/mp4 与 video/mp4，map 遍历顺序不定）
var resultExtMime = map[string]string{
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
	".mp3": "audio/mpeg", ".wav": "audio/wav", ".flac": "audio/flac",
	".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/mp4",
}

// ImportFile 把已有文件（通常是输出目录里的生成结果）收进资产库：
// 读内容按哈希命名落盘（相同内容自动去重），已在库（同内容）时直接返回原条目
func (s *AssetStore) ImportFile(srcPath string) (*AssetEntry, error) {
	ext := strings.ToLower(filepath.Ext(srcPath))
	mime := resultExtMime[ext]
	if mime == "" {
		return nil, fmt.Errorf("不支持的文件类型: %s", ext)
	}
	b, err := os.ReadFile(srcPath)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(b)
	e := AssetEntry{
		ID:        fmt.Sprintf("a%x", time.Now().UnixNano()),
		Name:      filepath.Base(srcPath),
		Kind:      kindFromMime(mime),
		File:      fmt.Sprintf("%x%s", sum[:10], ext),
		Mime:      mime,
		CreatedAt: time.Now().Format("2006-01-02 15:04:05"),
	}
	if e.Kind == AssetImg {
		e.W, e.H = imageDims(srcPath)
	}
	fp := filepath.Join(s.dir, e.File)
	if _, err := os.Stat(fp); err != nil {
		if err := os.WriteFile(fp, b, 0o644); err != nil {
			return nil, err
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, old := range s.Assets {
		if old.File == e.File {
			return &old, nil // 同内容已在库，不重复建条目
		}
	}
	s.Assets = append([]AssetEntry{e}, s.Assets...)
	return &e, s.saveLocked()
}

// kindFromMime 按 MIME 归类资产类型
func kindFromMime(mime string) string {
	switch {
	case strings.HasPrefix(mime, "image/"):
		return AssetImg
	case strings.HasPrefix(mime, "audio/"):
		return AssetAud
	case strings.HasPrefix(mime, "video/"):
		return AssetVid
	}
	return ""
}

// Save 新增资产；同 ID 覆盖（改名走 Rename，这里主要是一次性写入）。
// data_url 解码后以内容哈希命名落盘，相同内容只存一份；新条目插到最前
func (s *AssetStore) Save(entryJSON string) error {
	var e AssetEntry
	if err := json.Unmarshal([]byte(entryJSON), &e); err != nil {
		return err
	}
	e.Name = strings.TrimSpace(e.Name)
	if e.Name == "" {
		return fmt.Errorf("资产名称不能为空")
	}
	if e.ID == "" {
		e.ID = fmt.Sprintf("a%x", time.Now().UnixNano())
	}
	if e.File == "" {
		if e.DataURL == "" {
			return fmt.Errorf("缺少文件内容")
		}
		mime, b, err := decodeDataURL(e.DataURL)
		if err != nil {
			return err
		}
		e.Mime = mime
		ext := mimeToExt[mime]
		if ext == "" {
			return fmt.Errorf("不支持的文件类型: %s", mime)
		}
		sum := sha256.Sum256(b)
		e.File = fmt.Sprintf("%x%s", sum[:10], ext)
		e.DataURL = ""
		fp := filepath.Join(s.dir, e.File)
		if _, err := os.Stat(fp); err != nil {
			if err := os.WriteFile(fp, b, 0o644); err != nil {
				return err
			}
		}
	}
	if kindFromMime(e.Mime) == "" {
		return fmt.Errorf("无法识别的资产类型: %s", e.Mime)
	}
	e.Kind = kindFromMime(e.Mime)
	if e.Kind == AssetImg && (e.W == 0 || e.H == 0) {
		e.W, e.H = imageDims(filepath.Join(s.dir, e.File))
	}
	if e.CreatedAt == "" {
		e.CreatedAt = time.Now().Format("2006-01-02 15:04:05")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, old := range s.Assets {
		if old.ID == e.ID {
			s.Assets[i] = e
			return s.saveLocked()
		}
	}
	s.Assets = append([]AssetEntry{e}, s.Assets...)
	return s.saveLocked()
}

// Delete 删除资产条目；其文件在没有其它资产引用时一并删除
func (s *AssetStore) Delete(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, e := range s.Assets {
		if e.ID != id {
			continue
		}
		s.Assets = append(s.Assets[:i], s.Assets[i+1:]...)
		stillUsed := false
		for _, o := range s.Assets {
			if o.File == e.File {
				stillUsed = true
				break
			}
		}
		if !stillUsed && e.File != "" {
			_ = os.Remove(filepath.Join(s.dir, e.File))
		}
		_ = s.saveLocked()
		return true
	}
	return false
}

func (s *AssetStore) Rename(id, name string) bool {
	name = strings.TrimSpace(name)
	if name == "" {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, e := range s.Assets {
		if e.ID == id {
			s.Assets[i].Name = name
			_ = s.saveLocked()
			return true
		}
	}
	return false
}

func (s *AssetStore) JSON() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, _ := json.Marshal(s.Assets)
	return string(b)
}

func (s *AssetStore) saveLocked() error {
	b, _ := json.MarshalIndent(map[string]any{"assets": s.Assets}, "", "  ")
	return WriteFileAtomic(s.path, b, 0o644)
}
