// 商汤 SenseNova (U1.6 Lite) 平台实现：文生图 (/v1/images/generations) 与图生图 (/v1/images/edits)。
// 两者都是同步接口，本 Provider 用 goroutine 后台执行请求并把结果缓存到 snJobs；
// Poll 从缓存读取。这样能自然复用任务队列 (internal/task) 的 Submit+Poll 契约，
// 不需要外部任务 ID。
package client

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

var snAPIBase = "https://token.sensenova.cn/v1"

// snJob 是一次 SenseNova 同步调用的结果缓存；由 Submit 启动的 goroutine 写入，Poll 读取。
type snJob struct {
	urls []string
	err  error
}

var (
	snJobsMu sync.Mutex
	snJobs   = map[string]snJob{}
	// snAbandoned 记录 Poll 已超时放弃的 taskID：snDo 稍后写结果时跳过缓存，
	// 否则该条目永无消费者，长会话频繁放弃任务会让 map 无界增长
	snAbandoned = map[string]bool{}
	snSeq       int64
)

func snGenTaskID() string {
	snJobsMu.Lock()
	snSeq++
	id := snSeq
	snJobsMu.Unlock()
	return fmt.Sprintf("sn-%d-%d", time.Now().UnixMilli(), id)
}

func snStore(taskID string, j snJob) {
	snJobsMu.Lock()
	defer snJobsMu.Unlock()
	if snAbandoned[taskID] {
		return // 已超时放弃：结果丢弃，不再写入缓存
	}
	snJobs[taskID] = j
}

func snTake(taskID string) (snJob, bool) {
	snJobsMu.Lock()
	defer snJobsMu.Unlock()
	j, ok := snJobs[taskID]
	delete(snJobs, taskID)
	delete(snAbandoned, taskID)
	return j, ok
}

func snAbandon(taskID string) {
	snJobsMu.Lock()
	snAbandoned[taskID] = true
	delete(snJobs, taskID) // 清掉放弃前一瞬刚写入的条目（若在锁外竞态中已写入）
	snJobsMu.Unlock()
}

// SenseNova 是商汤 SenseNova 平台的 Provider 实现
type SenseNova struct{}

func init() { RegisterProvider("sensenova", SenseNova{}) }

// snBody 组装 SenseNova 请求体。参数约定（catalog.BuildParams 产出）：
//
//	prompt        string            提示词
//	size          string            尺寸，如 "2048x2048"、"auto"
//	watermark     bool              是否加官方水印
//	prompt_extend bool              是否开启提示词自动润色
func snBody(params map[string]any) (map[string]any, error) {
	prompt := fmt.Sprint(params["prompt"])
	if strings.TrimSpace(prompt) == "" {
		return nil, fmt.Errorf("SenseNova 缺少 prompt")
	}
	size := fmt.Sprint(params["size"])
	if size == "" || size == "<nil>" {
		// 兼容 CLI：config.json 的 params 里习惯用 resolution 字段
		size = fmt.Sprint(params["resolution"])
	}
	if size == "" || size == "<nil>" {
		size = "auto"
	}
	body := map[string]any{
		"model":           "sensenova-u1.6-lite",
		"prompt":          prompt,
		"size":            size,
		"output_format":   "png",
		"response_format": "url",
	}
	if v, ok := params["watermark"]; ok {
		body["watermark"] = fmt.Sprint(v) == "true"
	} else {
		// 默认无水印（官方默认 true，这里按产品口径改为 false）
		body["watermark"] = false
	}
	if v, ok := params["prompt_extend"]; ok {
		body["prompt_extend"] = fmt.Sprint(v) == "true"
	} else {
		body["prompt_extend"] = true
	}
	if v, ok := params["self_correction"]; ok {
		body["self_correction"] = fmt.Sprint(v) == "true"
	} else {
		body["self_correction"] = true
	}
	return body, nil
}

// snImages 从 params["images"] 取出参考图列表，每项须为 data URI 或 http(s) URL；
// SenseNova edits 接口原生接受二者，无需额外上传接口。
// 图生图必填，返回 err；文生图 params 里不带 images 键，返回 nil, nil。
func snImages(params map[string]any) ([]map[string]string, error) {
	raw, ok := params["images"]
	if !ok {
		return nil, nil
	}
	arr, ok := raw.([]any)
	if !ok {
		return nil, fmt.Errorf("images 参数类型错误")
	}
	if len(arr) == 0 {
		return nil, fmt.Errorf("图生图需要至少 1 张参考图")
	}
	out := make([]map[string]string, 0, len(arr))
	for _, v := range arr {
		s := fmt.Sprint(v)
		if s == "" {
			continue
		}
		if !strings.HasPrefix(s, "data:") && !strings.HasPrefix(s, "http://") && !strings.HasPrefix(s, "https://") {
			return nil, fmt.Errorf("参考图必须是 data URI 或 http(s) URL")
		}
		out = append(out, map[string]string{"image_url": s})
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("图生图需要至少 1 张参考图")
	}
	return out, nil
}

func (SenseNova) Submit(hc *http.Client, token, _ string, params map[string]any) (string, error) {
	if token == "" {
		return "", fmt.Errorf("平台 sensenova 未配置 token，请在 config.json 的 platforms.sensenova.token 填入")
	}
	body, err := snBody(params)
	if err != nil {
		return "", err
	}
	images, err := snImages(params)
	if err != nil {
		return "", err
	}
	edits := len(images) > 0
	endpoint := "/images/generations"
	if edits {
		body["images"] = images
		endpoint = "/images/edits"
	}

	b, err := json.Marshal(body)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequest(http.MethodPost, snAPIBase+endpoint, bytes.NewReader(b))
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")

	// 后台 goroutine 执行同步 HTTP 请求；Provider 契约要求 Submit 快速返回，
	// Poll 轮询 snJobs 直到该 taskID 出现结果（由 snDo 写入）
	taskID := snGenTaskID()
	go snDo(hc, req, taskID)
	return taskID, nil
}

// snDo 执行 HTTP 请求并把结果写入 snJobs（成功=urls，失败=err）
func snDo(hc *http.Client, req *http.Request, taskID string) {
	resp, err := hc.Do(req)
	if err != nil {
		snStore(taskID, snJob{err: err})
		return
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		snStore(taskID, snJob{err: fmt.Errorf("读取响应失败: %w", err)})
		return
	}
	if resp.StatusCode != http.StatusOK {
		snStore(taskID, snJob{err: fmt.Errorf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))})
		return
	}
	var out struct {
		Data []struct {
			URL string `json:"url"`
		} `json:"data"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		snStore(taskID, snJob{err: fmt.Errorf("解析响应失败: %v, 原始: %s", err, raw)})
		return
	}
	urls := make([]string, 0, len(out.Data))
	for _, d := range out.Data {
		if d.URL != "" {
			urls = append(urls, d.URL)
		}
	}
	if len(urls) == 0 {
		snStore(taskID, snJob{err: fmt.Errorf("返回中没有结果 URL")})
		return
	}
	snStore(taskID, snJob{urls: urls})
}

// Poll 只从缓存取结果：Submit 已把 HTTP 请求抛到 goroutine，此处等待 snJobs 被写入。
// 用调用方给的 timeoutSec 作为上限（pollSec 为每次轮询间隔）
func (SenseNova) Poll(hc *http.Client, _, taskID string, pollSec, timeoutSec int, _ func(string, int)) ([]string, error) {
	if pollSec <= 0 {
		pollSec = 2
	}
	limit := timeoutSec / pollSec
	if limit <= 0 {
		limit = 60
	}
	for i := 0; i < limit; i++ {
		if j, ok := snTake(taskID); ok {
			if j.err != nil {
				return nil, j.err
			}
			return j.urls, nil
		}
		time.Sleep(time.Duration(pollSec) * time.Second)
	}
	// 标记放弃，使仍在后台执行的 snDo 不再把结果写回缓存（防止 snJobs 无界增长）
	snAbandon(taskID)
	return nil, fmt.Errorf("等待结果超时（taskID=%s）", taskID)
}
