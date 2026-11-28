// 预设：保存完整输入参数与参考文件，点击即可恢复。
// 参考图片/音频/视频以文件形式存放在 presets/ 目录（内容 SHA-256 命名，相同内容自动去重），
// JSON 中只保留文件名；旧格式遗留的 data_url 在加载时一次性迁移为文件。
// 导出时反向还原为 data_url，保证导出文件跨机器可用
package store

import (
	"crypto/sha256"
	"encoding/base64"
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
	File    string `json:"file,omitempty"`     // presets/ 目录内的资产文件名（内容哈希命名）
	Mime    string `json:"mime,omitempty"`     // 原始 MIME（从 File 还原 data_url 时用）
	Slot    int    `json:"slot,omitempty"`     // 参考图的固定位置槽位号（从 1 开始；0=旧预设未记录）
	DataURL string `json:"data_url,omitempty"` // 仅导入/导出/迁移瞬间存在；落盘前转成 File
}

type Preset struct {
	Name       string       `json:"name"`
	Platform   string       `json:"platform"`
	WorkflowID string       `json:"workflow_id"`
	Prompt     string       `json:"prompt"`
	Duration   int          `json:"duration"`
	Resolution string       `json:"resolution"`
	FixPos     bool         `json:"fix_pos"` // 参考图固定位置开关
	Images     []PresetFile `json:"images"`
	Audios     []PresetFile `json:"audios"`
	Videos     []PresetFile `json:"videos"`
	CreatedAt  string       `json:"created_at"`
}

type PresetStore struct {
	mu      sync.Mutex
	path    string
	dir     string // 参考文件资产目录 cfgDir/presets
	Presets []Preset `json:"presets"`
}

func LoadPresets(cfgDir string) *PresetStore {
	s := &PresetStore{
		path: filepath.Join(cfgDir, "presets.json"),
		dir:  filepath.Join(cfgDir, "presets"),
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
			s.Presets = nil
			return s
		}
		s.migrateLegacy()
	}
	return s
}

// Dir 返回参考文件资产目录（供本地静态服务挂载）
func (s *PresetStore) Dir() string { return s.dir }

// ---------- data_url 与资产文件的互转 ----------

var mimeToExt = map[string]string{
	"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif",
	"audio/mpeg": ".mp3", "audio/wav": ".wav", "audio/flac": ".flac",
	"audio/mp4": ".mp4", "video/mp4": ".mp4",
	"video/webm": ".webm",
}

func extToMime(ext string) string {
	for m, e := range mimeToExt {
		if e == ext {
			return m
		}
	}
	return ""
}

func decodeDataURL(dataURL string) (mime string, b []byte, err error) {
	if !strings.HasPrefix(dataURL, "data:") {
		return "", nil, fmt.Errorf("不是 data_url")
	}
	rest := dataURL[len("data:"):]
	semi := strings.Index(rest, ";")
	comma := strings.Index(rest, ",")
	if semi < 0 || comma < semi {
		return "", nil, fmt.Errorf("data_url 格式错误")
	}
	b, err = base64.StdEncoding.DecodeString(rest[comma+1:])
	if err != nil {
		return "", nil, fmt.Errorf("base64 解码失败: %v", err)
	}
	return rest[:semi], b, nil
}

// storeDataURL 把 data_url 解码写入资产目录。文件名取内容 SHA-256 前 10 字节的十六进制，
// 相同内容（无论出现在哪个预设、哪种字段）只落盘一份
func (s *PresetStore) storeDataURL(dataURL string) (file, mime string, err error) {
	mime, b, err := decodeDataURL(dataURL)
	if err != nil {
		return "", "", err
	}
	ext := mimeToExt[mime]
	if ext == "" {
		ext = ".bin"
	}
	sum := sha256.Sum256(b)
	file = fmt.Sprintf("%x%s", sum[:10], ext)
	fp := filepath.Join(s.dir, file)
	if _, err := os.Stat(fp); err == nil {
		return file, mime, nil // 内容相同的文件已存在，直接复用
	}
	return file, mime, os.WriteFile(fp, b, 0o644)
}

// validPresetFile 校验资产文件引用是否为受控形态（20 位小写 hex + 白名单扩展名）。
// 防止导入/被篡改的 JSON 里 file 字段被构造成 ../../settings.json、绝对路径等，
// 使 hydrated 经 filepath.Join(s.dir, f.File) 越权读取任意文件并打包进导出文件
func validPresetFile(name string) bool {
	if name == "" || filepath.IsAbs(name) || strings.Contains(name, "..") || filepath.Base(name) != name {
		return false
	}
	ext := strings.ToLower(filepath.Ext(name))
	switch ext {
	case ".png", ".jpg", ".webp", ".gif", ".mp3", ".wav", ".flac", ".mp4", ".webm", ".bin":
	default:
		return false
	}
	base := strings.TrimSuffix(name, filepath.Ext(name))
	if len(base) != 20 {
		return false
	}
	for _, c := range base {
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')) {
			return false
		}
	}
	return true
}

// checkPresetFiles 校验一组资产文件的引用名，返回第一个非法名
func checkPresetFiles(files []PresetFile) error {
	for _, f := range files {
		if f.File != "" && !validPresetFile(f.File) {
			return fmt.Errorf("预设包含非法文件引用: %q", f.File)
		}
	}
	return nil
}

// persistFiles 就地把一组条目中仍带 data_url 的转为文件引用。
// 单个转换失败时保留其 data_url 不动（下次保存再试），不影响其它条目。
// 返回转换失败的下标（供调用方决定是否中断落盘，避免静默丢弃参考文件）
func (s *PresetStore) persistFiles(files []PresetFile) []int {
	var failed []int
	for j := range files {
		pf := &files[j]
		if pf.DataURL == "" {
			continue
		}
		if file, mime, err := s.storeDataURL(pf.DataURL); err == nil {
			pf.File = file
			pf.Mime = mime
			pf.DataURL = ""
		} else {
			failed = append(failed, j)
		}
	}
	return failed
}

// persistAll 对预设的三个文件组执行 persistFiles，汇总所有失败下标
func (s *PresetStore) persistAll(p *Preset) int {
	n := 0
	n += len(s.persistFiles(p.Images))
	n += len(s.persistFiles(p.Audios))
	n += len(s.persistFiles(p.Videos))
	return n
}

// migrateLegacy 加载后的一次性迁移：把旧版本内联在 JSON 里的 data_url 全部转为文件并写盘
func (s *PresetStore) migrateLegacy() {
	for i := range s.Presets {
		s.persistFiles(s.Presets[i].Images)
		s.persistFiles(s.Presets[i].Audios)
		s.persistFiles(s.Presets[i].Videos)
	}
	_ = s.saveLocked()
}

// cleanupOrphansLocked 删除未被任何现存预设引用的资产文件
// （按名覆盖、删除、超 maxPresets 截断之后可能留下孤儿）
func (s *PresetStore) cleanupOrphansLocked() {
	used := map[string]bool{}
	var scan func(files []PresetFile)
	scan = func(files []PresetFile) {
		for _, f := range files {
			if f.File != "" {
				used[f.File] = true
			}
		}
	}
	for _, p := range s.Presets {
		scan(p.Images)
		scan(p.Audios)
		scan(p.Videos)
	}
	ents, err := os.ReadDir(s.dir)
	if err != nil {
		return
	}
	for _, e := range ents {
		if !e.IsDir() && !used[e.Name()] {
			_ = os.Remove(filepath.Join(s.dir, e.Name()))
		}
	}
}

// hydrated 返回列表深拷贝并把 File 还原成 data_url（供导出为可移植的外部格式）。
// 文件切片必须整段拷贝：浅拷贝会把还原出的 data_url 写回内存中的预设，
// 污染后续 JSON() 响应与落盘文件（预设 JSON 会内联 base64）
func (s *PresetStore) hydrated(list []Preset) []Preset {
	out := make([]Preset, len(list))
	for i := range list {
		out[i] = list[i]
		out[i].Images = append([]PresetFile(nil), list[i].Images...)
		out[i].Audios = append([]PresetFile(nil), list[i].Audios...)
		out[i].Videos = append([]PresetFile(nil), list[i].Videos...)
	}
	restore := func(files []PresetFile) {
		for i := range files {
			f := &files[i]
			if f.File == "" || f.DataURL != "" {
				continue
			}
			if !validPresetFile(f.File) {
				continue // 非法引用名（越权/逃逸）不读取，避免把任意文件内容打包进导出
			}
			b, err := os.ReadFile(filepath.Join(s.dir, f.File))
			if err != nil {
				continue
			}
			mime := f.Mime
			if mime == "" {
				mime = extToMime(filepath.Ext(f.File))
			}
			if mime == "" {
				mime = "application/octet-stream"
			}
			f.DataURL = fmt.Sprintf("data:%s;base64,%s", mime, base64.StdEncoding.EncodeToString(b))
		}
	}
	for i := range out {
		restore(out[i].Images)
		restore(out[i].Audios)
		restore(out[i].Videos)
	}
	return out
}

// Save 新增或按名覆盖预设；保存（含覆盖更新）的预设排到列表最前
func (s *PresetStore) Save(presetJSON string) error {
	var p Preset
	if err := json.Unmarshal([]byte(presetJSON), &p); err != nil {
		return err
	}
	p.Name = strings.TrimSpace(p.Name)
	if p.Name == "" {
		return fmt.Errorf("预设名称不能为空")
	}
	if err := checkPresetFiles(p.Images); err != nil {
		return err
	}
	if err := checkPresetFiles(p.Audios); err != nil {
		return err
	}
	if err := checkPresetFiles(p.Videos); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if n := s.persistAll(&p); n > 0 {
		return fmt.Errorf("%d 个参考文件写入失败，未保存预设", n)
	}
	if p.CreatedAt == "" {
		p.CreatedAt = time.Now().Format("2006-01-02 15:04:05")
	}
	for i, e := range s.Presets {
		if e.Name == p.Name {
			// 覆盖保存同样置顶：先移除原位置再插到最前
			s.Presets = append(s.Presets[:i], s.Presets[i+1:]...)
			break
		}
	}
	s.Presets = append([]Preset{p}, s.Presets...)
	if len(s.Presets) > maxPresets {
		s.Presets = s.Presets[:maxPresets]
	}
	if err := s.saveLocked(); err != nil {
		return err
	}
	// 落盘成功后再清孤儿：若先删资产而写盘失败，JSON 会引用已删除的文件且无法恢复
	s.cleanupOrphansLocked()
	return nil
}

// Delete 删除预设；落盘成功后清理孤儿资产文件。返回是否删除成功与落盘错误
func (s *PresetStore) Delete(name string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, e := range s.Presets {
		if e.Name == name {
			s.Presets = append(s.Presets[:i], s.Presets[i+1:]...)
			if err := s.saveLocked(); err != nil {
				return false, err
			}
			s.cleanupOrphansLocked()
			return true, nil
		}
	}
	return false, nil
}

// List 返回当前预设列表的拷贝（供提示词库导入用，只用得到 Prompt 字段）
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

// Export 返回与旧版 presets.json 相同的 {"presets":[...]} + data_url 格式，用于导出到文件
func (s *PresetStore) Export() []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, _ := json.MarshalIndent(map[string]any{"presets": s.hydrated(s.Presets)}, "", "  ")
	return b
}

// ExportOne 导出单个预设（同样的包装格式，可直接再导入）；不存在返回 false
func (s *PresetStore) ExportOne(name string) ([]byte, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, p := range s.Presets {
		if p.Name == name {
			b, _ := json.MarshalIndent(map[string]any{"presets": s.hydrated([]Preset{p})}, "", "  ")
			return b, true
		}
	}
	return nil, false
}

// Import 解析预设文件并合并进现有预设，兼容 {"presets":[...]} 与纯数组两种格式；
// data_url 条目转为文件存储。逐条校验 name 非空，按名覆盖合并，
// 总数超 maxPresets 时截断（保留最新的）。返回导入条数与合并后总条数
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
	failedFiles := 0
	for i := len(list) - 1; i >= 0; i-- {
		p := list[i]
		if err := checkPresetFiles(p.Images); err != nil {
			return 0, 0, err
		}
		if err := checkPresetFiles(p.Audios); err != nil {
			return 0, 0, err
		}
		if err := checkPresetFiles(p.Videos); err != nil {
			return 0, 0, err
		}
		failedFiles += s.persistAll(&p)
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
	if failedFiles > 0 {
		return 0, 0, fmt.Errorf("%d 个参考文件写入失败，导入中止", failedFiles)
	}
	if len(s.Presets) > maxPresets {
		s.Presets = s.Presets[:maxPresets]
	}
	if err := s.saveLocked(); err != nil {
		return 0, 0, err
	}
	s.cleanupOrphansLocked()
	return len(list), len(s.Presets), nil
}

func (s *PresetStore) saveLocked() error {
	b, err := json.MarshalIndent(map[string]any{"presets": s.Presets}, "", "  ")
	if err != nil {
		return err
	}
	return WriteFileAtomic(s.path, b, 0o644)
}
