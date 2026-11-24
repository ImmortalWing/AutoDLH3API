// AutoDL ComfyUI API 核心逻辑，CLI 与 GUI 共用
package client

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	urlpkg "net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"
)

const baseURL = "https://autodl.art/api/v1/comfyui/comfyui_workflow"

type PlatformCred struct {
	Token   string               `json:"token"`
	NodeMap map[string]NodeField `json:"node_map,omitempty"` // RunningHub 节点参数映射，覆盖内置默认值
}

type Config struct {
	Token           string                  `json:"token"`
	WorkflowID      string                  `json:"workflow_id"`
	Params          map[string]any          `json:"params"`
	PollIntervalSec int                     `json:"poll_interval_sec"`
	TimeoutSec      int                     `json:"timeout_sec"`
	OutDir          string                  `json:"out_dir"`
	Platform        string                  `json:"platform"`
	Platforms       map[string]PlatformCred `json:"platforms"`
	Concurrency     int                     `json:"concurrency"` // GUI 任务队列并发数，<=0 时默认 2
}

// TokenFor 返回指定平台的 Token；兼容旧的顶层 token 字段（视为 autodl）
func (c *Config) TokenFor(platform string) string {
	if c.Platforms != nil {
		if pc, ok := c.Platforms[platform]; ok && pc.Token != "" {
			return pc.Token
		}
	}
	if platform == "" || platform == "autodl" {
		return c.Token
	}
	return ""
}

type apiResponse struct {
	Code string          `json:"code"`
	Msg  string          `json:"msg"`
	Data json.RawMessage `json:"data"`
}

type taskData struct {
	TaskID   string `json:"task_id"`
	Status   string `json:"status"`
	Duration int    `json:"duration"`
	// results 可能是 URL 字符串数组，也可能是带 url 字段的对象数组
	Results []json.RawMessage `json:"results"`
}

func LoadConfig(path string) (*Config, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return ParseConfig(b)
}

// ParseConfig 从 JSON 字节解析配置（供内嵌默认配置等场景使用）
func ParseConfig(b []byte) (*Config, error) {
	cfg := &Config{
		PollIntervalSec: 2,
		TimeoutSec:      3600,
		OutDir:          "output",
		Platform:        "autodl",
	}
	if err := json.Unmarshal(b, cfg); err != nil {
		return nil, err
	}
	if pc, ok := cfg.Platforms["runninghub"]; ok {
		rhApplyNodeMap(pc.NodeMap) // 装载 RunningHub 节点映射覆盖（GUI/CLI 共用）
	}
	if cfg.TokenFor(cfg.Platform) == "" {
		return nil, fmt.Errorf("平台 %s 的 token 为空", cfg.Platform)
	}
	if cfg.WorkflowID == "" {
		return nil, fmt.Errorf("workflow_id 为空")
	}
	sanitize(cfg)
	return cfg, nil
}

// ParseConfigLoose 解析配置但不校验 token/workflow 是否非空。
// 用于首次启动回退到内嵌模板的场景——那里 token 与 workflow 由用户后续在
// 设置页填入，模板本身只是占位；仍保留默认值与并发/轮询/超时钳制。
func ParseConfigLoose(b []byte) (*Config, error) {
	cfg := &Config{
		PollIntervalSec: 2,
		TimeoutSec:      3600,
		OutDir:          "output",
		Platform:        "autodl",
	}
	if err := json.Unmarshal(b, cfg); err != nil {
		return nil, err
	}
	if pc, ok := cfg.Platforms["runninghub"]; ok {
		rhApplyNodeMap(pc.NodeMap) // 装载 RunningHub 节点映射覆盖（GUI/CLI 共用）
	}
	sanitize(cfg)
	return cfg, nil
}

// sanitize 填充并发/轮询/超时的默认值与下界钳制（ParseConfig / ParseConfigLoose 共用）
func sanitize(cfg *Config) {
	if cfg.Concurrency <= 0 {
		cfg.Concurrency = 2
	}
	// 下界钳制：手改 config.json 写 0/负数会让轮询退化为忙轮询（sleep 0）或立刻超时
	if cfg.PollIntervalSec < 1 {
		cfg.PollIntervalSec = 2
	}
	if cfg.TimeoutSec < 1 {
		cfg.TimeoutSec = 3600
	}
}

func submitTask(client *http.Client, base, token, workflowID string, params map[string]any) (string, error) {
	body, err := json.Marshal(params)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequest(http.MethodPost, base+"/"+workflowID, bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	setHeaders(req, token)

	var resp apiResponse
	if err := doJSON(client, req, &resp); err != nil {
		return "", err
	}
	var data taskData
	if err := json.Unmarshal(resp.Data, &data); err != nil {
		return "", err
	}
	if data.TaskID == "" {
		return "", fmt.Errorf("返回中 task_id 为空")
	}
	return data.TaskID, nil
}

// pollTask 轮询任务直到成功/失败，onStatus 回调每次状态（可为 nil）
func pollTask(client *http.Client, base, token, taskID string, pollSec, timeoutSec int, onStatus func(status string, duration int)) ([]string, error) {
	deadline := time.Now().Add(time.Duration(timeoutSec) * time.Second)
	interval := time.Duration(pollSec) * time.Second

	for {
		req, err := http.NewRequest(http.MethodGet, base+"/result/"+taskID, nil)
		if err != nil {
			return nil, err
		}
		setHeaders(req, token)

		var resp apiResponse
		if err := doJSON(client, req, &resp); err != nil {
			return nil, err
		}
		var data taskData
		if err := json.Unmarshal(resp.Data, &data); err != nil {
			return nil, err
		}
		if onStatus != nil {
			onStatus(data.Status, data.Duration)
		}

		switch data.Status {
		case "SUCCESS":
			return extractURLs(data.Results)
		case "FAILED":
			return nil, fmt.Errorf("任务执行失败")
		}

		if time.Now().After(deadline) {
			return nil, fmt.Errorf("轮询超时 (%ds)", timeoutSec)
		}
		time.Sleep(interval)
	}
}

// extractURLs 兼容 ["http://..."] 和 [{"url": "http://..."}] 两种返回
func extractURLs(raw []json.RawMessage) ([]string, error) {
	urls := make([]string, 0, len(raw))
	for _, r := range raw {
		var s string
		if err := json.Unmarshal(r, &s); err == nil {
			urls = append(urls, s)
			continue
		}
		var obj struct {
			URL string `json:"url"`
		}
		if err := json.Unmarshal(r, &obj); err == nil && obj.URL != "" {
			urls = append(urls, obj.URL)
			continue
		}
		return nil, fmt.Errorf("无法解析结果项: %s", r)
	}
	return urls, nil
}

// statusErr 是带 HTTP 状态码的错误，用于判断是否值得重试
type statusErr struct{ code int }

func (e *statusErr) Error() string { return fmt.Sprintf("HTTP %d", e.code) }

// maxAssetBytes 单文件下载体积上限（约 1GB），防上游被劫持后无限写盘
const maxAssetBytes = 1 << 30

// Download 下载结果文件，瞬时网络错误（如 DNS 失败）最多重试 3 次；
// 永久性 4xx 错误（404/403 等，除 408/429）不重试。
// 仅接受 http/https scheme；单文件超 maxAssetBytes 时报错。
// name 仅用于命名输出文件（GUI 传日期时间，CLI 传任务 ID）
func Download(client *http.Client, url, outDir, name string, idx int) (string, error) {
	if u, err := urlpkg.Parse(url); err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return "", fmt.Errorf("非法下载地址（仅支持 http/https）: %s", url)
	}
	var err error
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			// 上一次失败若是永久性客户端错误，重试只会得到同样结果
			if se, ok := err.(*statusErr); ok && se.code >= 400 && se.code < 500 && se.code != http.StatusRequestTimeout && se.code != http.StatusTooManyRequests {
				return "", err
			}
			time.Sleep(time.Duration(1<<attempt) * time.Second)
		}
		var file string
		file, err = downloadOnce(client, url, outDir, name, idx)
		if err == nil {
			return file, nil
		}
	}
	return "", err
}

func downloadOnce(client *http.Client, url, outDir, name string, idx int) (string, error) {
	resp, err := client.Get(url)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", &statusErr{resp.StatusCode}
	}

	ext := path.Ext(strings.SplitN(url, "?", 2)[0])
	if ext == "" || len(ext) > 5 {
		ext = ".bin"
	}

	// 防重名：O_EXCL 创建，已存在时依次追加 -2、-3…（并发任务同秒完成不会互相覆盖）
	var f *os.File
	var file string
	for n := 1; ; n++ {
		suffix := ""
		if n > 1 {
			suffix = fmt.Sprintf("-%d", n)
		}
		file = filepath.Join(outDir, fmt.Sprintf("%s_%d%s%s", name, idx, suffix, ext))
		f, err = os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
		if err == nil {
			break
		}
		if !os.IsExist(err) {
			return "", err
		}
	}
	defer f.Close()
	// 限制单文件体积：超限报错并清理半截文件
	n, err := io.Copy(f, io.LimitReader(resp.Body, maxAssetBytes+1))
	if err != nil {
		f.Close()
		os.Remove(file)
		return "", err
	}
	if n > maxAssetBytes {
		f.Close()
		os.Remove(file)
		return "", fmt.Errorf("文件超过 %d 字节上限", maxAssetBytes)
	}
	return file, nil
}

func setHeaders(req *http.Request, token string) {
	req.Header.Set("Authorization", token)
	req.Header.Set("Content-Type", "application/json")
}

func doJSON(client *http.Client, req *http.Request, out *apiResponse) error {
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d: %s", resp.StatusCode, body)
	}
	if err := json.Unmarshal(body, out); err != nil {
		return fmt.Errorf("解析响应失败: %v, 原始内容: %s", err, body)
	}
	if out.Code != "Success" {
		return fmt.Errorf("API 返回错误 code=%s msg=%s", out.Code, out.Msg)
	}
	return nil
}
