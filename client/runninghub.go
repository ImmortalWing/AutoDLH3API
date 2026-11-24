// RunningHub ComfyUI API v2 实现：Bearer 鉴权，提交后轮询 /openapi/v2/query 取结果。
// 参考 https://www.runninghub.cn/call-api/api-detail/2084117309760823297?apiType=5
package client

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

// rhAPIBase 用 var 而非 const，便于单元测试替换为 httptest 服务地址
var rhAPIBase = "https://www.runninghub.cn/openapi/v2"

// NodeField 是 RunningHub nodeInfoList 的一项：把统一参数映射到工作流里某个节点的输入
type NodeField struct {
	NodeID    string `json:"node_id"`
	FieldName string `json:"field_name"`
}

// 默认节点映射按官方示例工作流（ref2va_image.json）的布局：
// 4=LoadImage 参考图、6=Target（时长/画幅）、7=Encode（提示词）、9=Sampler（seed）。
// 节点 ID 因工作流副本而异，实际使用时请在 config.json 的 platforms.runninghub.node_map
// 里按真实节点 ID 覆盖（配置项与默认值合并，只需覆盖不同的项）
var defaultRHNodeMap = map[string]NodeField{
	"prompt":      {NodeID: "7", FieldName: "prompt"},
	"ref_image_0": {NodeID: "4", FieldName: "image"},
	"duration":    {NodeID: "6", FieldName: "duration_seconds"},
	"resolution":  {NodeID: "6", FieldName: "aspect_ratio"},
	"seed":        {NodeID: "9", FieldName: "seed"},
}

var (
	rhNodeMu  sync.RWMutex
	rhNodeMap = defaultRHNodeMap
)

// rhApplyNodeMap 用配置里的 node_map 覆盖默认映射（ParseConfig 装载配置时调用）
func rhApplyNodeMap(m map[string]NodeField) {
	if len(m) == 0 {
		return
	}
	rhNodeMu.Lock()
	defer rhNodeMu.Unlock()
	merged := make(map[string]NodeField, len(defaultRHNodeMap)+len(m))
	for k, v := range defaultRHNodeMap {
		merged[k] = v
	}
	for k, v := range m {
		merged[k] = v
	}
	rhNodeMap = merged
}

func init() { RegisterProvider("runninghub", runningHub{}) }

// runningHub 是 RunningHub 平台的实现
type runningHub struct{}

func (runningHub) Submit(hc *http.Client, token, workflowID string, params map[string]any) (string, error) {
	nodeInfo, err := rhNodeInfo(hc, token, params)
	if err != nil {
		return "", err
	}
	body, err := json.Marshal(map[string]any{"nodeInfoList": nodeInfo})
	if err != nil {
		return "", err
	}
	req, err := http.NewRequest(http.MethodPost, rhAPIBase+"/run/workflow/"+workflowID, bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")

	var resp rhResponse
	if err := rhDoJSON(hc, req, &resp); err != nil {
		return "", err
	}
	if resp.TaskID == "" {
		return "", fmt.Errorf("未返回 taskId: %s", rhErrText(resp))
	}
	return resp.TaskID, nil
}

func (runningHub) Poll(hc *http.Client, token, taskID string, pollSec, timeoutSec int, onStatus func(string, int)) ([]string, error) {
	deadline := time.Now().Add(time.Duration(timeoutSec) * time.Second)
	interval := time.Duration(pollSec) * time.Second
	started := time.Now()

	for {
		body, err := json.Marshal(map[string]string{"taskId": taskID})
		if err != nil {
			return nil, err
		}
		req, err := http.NewRequest(http.MethodPost, rhAPIBase+"/query", bytes.NewReader(body))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")

		var resp rhResponse
		if err := rhDoJSON(hc, req, &resp); err != nil {
			return nil, err
		}
		if onStatus != nil {
			// taskCostTime 只在结束时返回，运行中用本地计时
			onStatus(resp.Status, int(time.Since(started).Seconds()))
		}

		switch resp.Status {
		case "SUCCESS":
			urls := make([]string, 0, len(resp.Results))
			for _, r := range resp.Results {
				if r.URL != "" {
					urls = append(urls, r.URL)
				}
			}
			if len(urls) == 0 {
				return nil, fmt.Errorf("任务成功但未返回结果 URL")
			}
			return urls, nil
		case "FAILED":
			return nil, fmt.Errorf("任务失败: %s", rhErrText(resp))
		}

		if time.Now().After(deadline) {
			return nil, fmt.Errorf("轮询超时 (%ds)", timeoutSec)
		}
		time.Sleep(interval)
	}
}

// rhNodeInfo 把统一参数（prompt/duration/resolution/ref_image_N/seed）映射为 nodeInfoList。
// data URI 的参考文件先上传换 URL，已是 http(s) 的直接透传
func rhNodeInfo(hc *http.Client, token string, params map[string]any) ([]map[string]string, error) {
	rhNodeMu.RLock()
	nm := rhNodeMap
	rhNodeMu.RUnlock()

	keys := make([]string, 0, len(params))
	for k := range params {
		keys = append(keys, k)
	}
	sort.Strings(keys) // 输出顺序稳定，便于对照工作流排查

	out := make([]map[string]string, 0, len(keys))
	for _, k := range keys {
		v := params[k]
		if v == nil {
			continue
		}
		s := fmt.Sprint(v)
		if s == "" {
			continue
		}
		nf, ok := nm[k]
		if !ok || nf.NodeID == "" || nf.FieldName == "" {
			// seed 等选填参数未配置映射时跳过；其余参数缺映射必须报错，避免静默丢参白跑任务
			if k == "seed" {
				continue
			}
			return nil, fmt.Errorf("参数 %s 没有节点映射，请在 config.json 的 platforms.runninghub.node_map 中配置", k)
		}
		if strings.HasPrefix(s, "data:") {
			u, err := rhUpload(hc, token, s)
			if err != nil {
				return nil, fmt.Errorf("上传参考文件（%s）失败: %w", k, err)
			}
			s = u
		}
		out = append(out, map[string]string{"nodeId": nf.NodeID, "fieldName": nf.FieldName, "fieldValue": s})
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("没有可提交的参数")
	}
	return out, nil
}

// rhUpload 把 data URI 解码后传到 RunningHub 媒体接口，换取可引用的下载 URL（1 天有效）
func rhUpload(hc *http.Client, token, dataURI string) (string, error) {
	rest := strings.TrimPrefix(dataURI, "data:")
	semi := strings.Index(rest, ";base64,")
	if semi <= 0 {
		return "", fmt.Errorf("无法识别的 data URI 格式")
	}
	mimeType := rest[:semi]
	raw, err := base64.StdEncoding.DecodeString(rest[semi+len(";base64,"):])
	if err != nil {
		return "", fmt.Errorf("base64 解码失败: %w", err)
	}

	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	fw, err := w.CreateFormFile("file", rhUploadName(mimeType))
	if err != nil {
		return "", err
	}
	if _, err := fw.Write(raw); err != nil {
		return "", err
	}
	if err := w.Close(); err != nil {
		return "", err
	}

	req, err := http.NewRequest(http.MethodPost, rhAPIBase+"/media/upload/binary", &buf)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", w.FormDataContentType())

	b, err := rhDo(hc, req)
	if err != nil {
		return "", err
	}
	var resp struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
		Data    struct {
			DownloadURL string `json:"download_url"`
		} `json:"data"`
	}
	if err := json.Unmarshal(b, &resp); err != nil {
		return "", fmt.Errorf("解析上传响应失败: %v, 原始内容: %s", err, b)
	}
	if resp.Code != 0 {
		return "", fmt.Errorf("code=%d %s", resp.Code, resp.Message)
	}
	if resp.Data.DownloadURL == "" {
		return "", fmt.Errorf("返回中没有 download_url")
	}
	return resp.Data.DownloadURL, nil
}

// rhUploadName 按 MIME 给上传文件一个带正确扩展名的名字（仅用于命名，内容以实际上传为准）
func rhUploadName(mimeType string) string {
	switch mimeType {
	case "image/jpeg":
		return "ref.jpg"
	case "image/png":
		return "ref.png"
	case "image/webp":
		return "ref.webp"
	case "audio/mpeg":
		return "ref.mp3"
	case "audio/wav":
		return "ref.wav"
	case "audio/mp4":
		return "ref.m4a"
	case "audio/flac":
		return "ref.flac"
	case "video/mp4":
		return "ref.mp4"
	case "video/webm":
		return "ref.webm"
	default:
		return "ref.bin"
	}
}

// rhResponse 是 RunningHub v2 提交/查询接口的扁平响应（无 code/data 包装）
type rhResponse struct {
	TaskID       string          `json:"taskId"`
	Status       string          `json:"status"` // QUEUED / RUNNING / SUCCESS / FAILED
	ErrorCode    string          `json:"errorCode"`
	ErrorMessage string          `json:"errorMessage"`
	Results      []rhResult      `json:"results"`
	FailedReason json.RawMessage `json:"failedReason"`
}

type rhResult struct {
	URL        string `json:"url"`
	NodeID     string `json:"nodeId"`
	OutputType string `json:"outputType"`
}

// rhErrText 汇总失败原因（errorCode/errorMessage/failedReason 尽量都带上）
func rhErrText(resp rhResponse) string {
	parts := make([]string, 0, 3)
	if resp.ErrorCode != "" {
		parts = append(parts, "["+resp.ErrorCode+"]")
	}
	if resp.ErrorMessage != "" {
		parts = append(parts, resp.ErrorMessage)
	}
	if len(resp.FailedReason) > 2 { // 非 null/{} 才展示
		parts = append(parts, "failedReason: "+string(resp.FailedReason))
	}
	if len(parts) == 0 {
		parts = append(parts, "无错误详情")
	}
	return strings.Join(parts, " ")
}

// rhDoJSON 执行请求并解析为扁平 JSON 响应
func rhDoJSON(hc *http.Client, req *http.Request, out any) error {
	b, err := rhDo(hc, req)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(b, out); err != nil {
		return fmt.Errorf("解析响应失败: %v, 原始内容: %s", err, b)
	}
	return nil
}

// rhDo 执行请求并返回响应体；非 200 视为错误
func rhDo(hc *http.Client, req *http.Request) ([]byte, error) {
	resp, err := hc.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d: %s", resp.StatusCode, b)
	}
	return b, nil
}
