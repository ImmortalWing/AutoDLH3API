// 任务提交与队列管理 相关绑定
package app

import (
	"encoding/json"
	"fmt"
	"os/exec"

	webview "github.com/webview/webview_go"

	"h3api/internal/catalog"
)

func (a *App) bindTask(w webview.WebView) {
	cfg := a.Cfg
	queue := a.Queue

	// 校验通过后入队立即返回空串，否则返回错误信息
	w.Bind("goSubmit", func(inputJSON string) string {
		var in catalog.SubmitInput
		if err := json.Unmarshal([]byte(inputJSON), &in); err != nil {
			return "参数格式错误: " + err.Error()
		}
		// 画布尺寸归并进 Resolution：计费、历史记录、API 参数口径一致
		in.NormalizeSize()
		p := catalog.FindPlatform(in.Platform)
		if p == nil {
			return "未知平台: " + in.Platform
		}
		if cfg.TokenFor(p.ID) == "" {
			return fmt.Sprintf("平台 %s 未配置 Token（请在 config.json 的 platforms 中填写）", p.Name)
		}
		wf := catalog.FindWorkflowIn(p, in.WorkflowID)
		if wf == nil {
			return "未知工作流: " + in.WorkflowID
		}
		params, err := catalog.BuildParams(wf, &in)
		if err != nil {
			return err.Error()
		}
		// 生成数量：SenseNova 单次请求只出 1 张，count>1 按张数拆成多个任务入队
		n := in.Count
		if n < 1 {
			n = 1
		}
		if n > 9 {
			n = 9
		}
		for i := 0; i < n; i++ {
			queue.Enqueue(p, wf, in, params)
		}
		return ""
	})

	// 取消排队中的任务（仅 QUEUED 状态）
	w.Bind("goCancelTask", func(localID string) string {
		if err := queue.Cancel(localID); err != nil {
			return err.Error()
		}
		return ""
	})

	// 从队列删除任务（任意状态；RUNNING 仅从列表移除，后台仍执行完）
	w.Bind("goDeleteTask", func(localID string) string {
		if queue.Remove(localID) {
			return ""
		}
		return "任务不存在"
	})

	// 清除已结束的任务，返回移除条数
	w.Bind("goClearFinishedTasks", func() int {
		return queue.ClearFinished()
	})

	// 清空队列（运行中的任务保留），返回移除条数和仍在运行的条数
	w.Bind("goClearAllTasks", func() string {
		removed, running := queue.ClearAll()
		b, _ := json.Marshal(map[string]int{"removed": removed, "running": running})
		return string(b)
	})

	// 重试已结束的任务（用入队快照新建任务并入队），成功返回空串
	w.Bind("goRetryTask", func(localID string) string {
		if _, err := queue.Retry(localID); err != nil {
			return err.Error()
		}
		return ""
	})

	// 打开输出目录；explorer 返回码非 0 也算打开成功，故只 Start 不 Wait
	w.Bind("goOpenOutputDir", func() string {
		if err := exec.Command("explorer", cfg.OutDir).Start(); err != nil {
			return err.Error()
		}
		return ""
	})
}
