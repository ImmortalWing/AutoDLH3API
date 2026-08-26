// 平台抽象：新增平台时实现 Provider 并在 init 中注册即可
package client

import "net/http"

// Provider 是一个生成平台的任务提交/轮询接口
type Provider interface {
	Submit(hc *http.Client, token, workflowID string, params map[string]any) (taskID string, err error)
	Poll(hc *http.Client, token, taskID string, pollSec, timeoutSec int, onStatus func(status string, duration int)) (urls []string, err error)
}

var providers = map[string]Provider{}

// RegisterProvider 注册平台，id 如 "autodl"
func RegisterProvider(id string, p Provider) { providers[id] = p }

// ProviderByID 按 id 取平台实现
func ProviderByID(id string) (Provider, bool) {
	p, ok := providers[id]
	return p, ok
}

func init() {
	RegisterProvider("autodl", autoDL{})
}

// autoDL 是 AutoDL ComfyUI API 的实现
type autoDL struct{}

func (autoDL) Submit(hc *http.Client, token, workflowID string, params map[string]any) (string, error) {
	return submitTask(hc, baseURL, token, workflowID, params)
}

func (autoDL) Poll(hc *http.Client, token, taskID string, pollSec, timeoutSec int, onStatus func(string, int)) ([]string, error) {
	return pollTask(hc, baseURL, token, taskID, pollSec, timeoutSec, onStatus)
}
