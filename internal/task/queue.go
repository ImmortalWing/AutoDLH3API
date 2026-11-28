// Package task 任务队列：多任务按并发数并行执行，状态变化通过注入的回调推送到 UI。
// 不依赖 webview —— emit/flash 由装配层（internal/app）以闭包注入。
package task

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"h3api/client"
	"h3api/internal/catalog"
	"h3api/internal/store"
)

// 任务状态
const (
	Queued   = "QUEUED"
	Running  = "RUNNING"
	Success  = "SUCCESS"
	Failed   = "FAILED"
	Canceled = "CANCELED"
)

// EmitFunc 向 UI 推送事件（如队列快照）；由装配层注入
type EmitFunc func(name string, args ...any)

// Task 队列中的任务项；input/params 为入队时的快照，执行期间不可修改
type Task struct {
	ID           string   `json:"id"`
	PlatformID   string   `json:"platform"`
	PlatformName string   `json:"platform_name"`
	WfID         string   `json:"workflow_id"`
	WfName       string   `json:"wf_name"`
	Prompt       string   `json:"prompt"`
	Status       string   `json:"status"`
	RemoteID     string   `json:"remote_id"`
	RemoteStatus string   `json:"remote_status"`
	Err          string   `json:"error"`
	Elapsed      int      `json:"elapsed"`
	Cost         float64  `json:"cost"`
	Files        []string `json:"files"`
	Src          string   `json:"src,omitempty"` // 提交来源标记（画布 API 节点 id，生成页提交为空）
	CreatedAt    string   `json:"created_at"`

	input  catalog.SubmitInput
	params map[string]any
	kind   string // 工作流类型快照（计费费率按类型区分）

	// 配置快照：Enqueue/Retry 在 webview 线程（与 goSaveConfig 串行）拷贝，
	// run 全程只读快照，避免与设置页并发改写 cfg（尤其 cfg.Platforms map）触发
	// "concurrent map read and map write" 导致整个 GUI 进程不可恢复地崩溃
	token      string
	pollSec    int
	timeoutSec int
	outDir     string
}

type Queue struct {
	cfg     *client.Config
	history *store.HistoryStore
	emit    EmitFunc
	flash   func()

	mu      sync.Mutex
	maxConc int // 最大并发数，可经 SetConcurrency 动态调整
	running int // 正在运行的任务数
	seq     int
	tasks   []*Task
}

// New 创建任务队列；emit 推送状态快照，flash 在任务结束时提醒（可为 nil）
func New(cfg *client.Config, history *store.HistoryStore, emit EmitFunc, flash func()) *Queue {
	n := cfg.Concurrency
	if n <= 0 {
		n = 2
	}
	return &Queue{cfg: cfg, history: history, emit: emit, flash: flash, maxConc: n}
}

// SetConcurrency 动态调整最大并发数（设置面板保存后立即生效）；
// 调大时立刻补位调度排队任务，调小时不中断运行中的任务，只停止新任务启动
func (q *Queue) SetConcurrency(n int) {
	if n <= 0 {
		n = 2
	}
	q.mu.Lock()
	q.maxConc = n
	q.startQueuedLocked()
	q.mu.Unlock()
}

// Enqueue 入队（校验已在 goSubmit 完成），返回本地任务 ID
func (q *Queue) Enqueue(p *catalog.Platform, wf *catalog.Workflow, in catalog.SubmitInput, params map[string]any) string {
	q.mu.Lock()
	q.seq++
	now := time.Now()
	t := &Task{
		ID:           fmt.Sprintf("q%d", q.seq),
		PlatformID:   p.ID,
		PlatformName: p.Name,
		WfID:         wf.ID,
		WfName:       wf.Name,
		Prompt:       in.Prompt,
		Status:       Queued,
		Cost:         calcCost(wf.ID, wf.Kind, in.Duration, in.Resolution, now),
		Src:          in.Src,
		CreatedAt:    now.Format("2006-01-02 15:04:05"),
		input:        in,
		params:       params,
		kind:         wf.Kind,
		token:        q.cfg.TokenFor(p.ID),
		pollSec:      q.cfg.PollIntervalSec,
		timeoutSec:   q.cfg.TimeoutSec,
		outDir:       q.cfg.OutDir,
	}
	q.tasks = append(q.tasks, t)
	q.mu.Unlock()
	q.dispatch()
	q.push()
	return t.ID
}

// Cancel 取消排队中的任务；仅 QUEUED 状态可取消
func (q *Queue) Cancel(id string) error {
	q.mu.Lock()
	for _, t := range q.tasks {
		if t.ID == id {
			if t.Status != Queued {
				q.mu.Unlock()
				return fmt.Errorf("任务 %s 正在执行或已结束，不可取消", id)
			}
			t.Status = Canceled
			q.mu.Unlock()
			q.push()
			return nil
		}
	}
	q.mu.Unlock()
	return fmt.Errorf("任务不存在: %s", id)
}

// Retry 重试已结束的任务（成功/失败/取消均可）：用入队时的 input/params 快照
// 创建一个新任务（新自增 ID、QUEUED）并立即调度，返回新任务 ID；未结束的任务报错
func (q *Queue) Retry(id string) (string, error) {
	q.mu.Lock()
	for _, t := range q.tasks {
		if t.ID != id {
			continue
		}
		switch t.Status {
		case Success, Failed, Canceled:
		default:
			q.mu.Unlock()
			return "", fmt.Errorf("任务 %s 尚未结束，不可重试", id)
		}
		q.seq++
		now := time.Now()
		nt := &Task{
			ID:           fmt.Sprintf("q%d", q.seq),
			PlatformID:   t.PlatformID,
			PlatformName: t.PlatformName,
			WfID:         t.WfID,
			WfName:       t.WfName,
			Prompt:       t.Prompt,
			Status:       Queued,
			Cost:         calcCost(t.WfID, t.kind, t.input.Duration, t.input.Resolution, now),
			Src:          t.Src, // 保留来源标记，画布 API 节点重试后结果仍能回传到原节点
			CreatedAt:    now.Format("2006-01-02 15:04:05"),
			input:        t.input,
			params:       t.params,
			kind:         t.kind,
			token:        q.cfg.TokenFor(t.PlatformID),
			pollSec:      q.cfg.PollIntervalSec,
			timeoutSec:   q.cfg.TimeoutSec,
			outDir:       q.cfg.OutDir,
		}
		q.tasks = append(q.tasks, nt)
		newID := nt.ID
		q.mu.Unlock()
		q.dispatch()
		q.push()
		return newID, nil
	}
	q.mu.Unlock()
	return "", fmt.Errorf("任务不存在: %s", id)
}

// Remove 从队列移除任意状态的任务。QUEUED 未启动直接丢弃；
// RUNNING 仅从列表移除（本地无法中断，后台仍会执行完成并写入历史）
func (q *Queue) Remove(id string) bool {
	q.mu.Lock()
	for i, t := range q.tasks {
		if t.ID == id {
			q.tasks = append(q.tasks[:i], q.tasks[i+1:]...)
			q.mu.Unlock()
			q.push()
			return true
		}
	}
	q.mu.Unlock()
	return false
}

// ClearFinished 移除所有已结束（成功/失败/取消）的任务，返回移除条数
func (q *Queue) ClearFinished() int {
	q.mu.Lock()
	kept := q.tasks[:0]
	removed := 0
	for _, t := range q.tasks {
		if t.Status == Queued || t.Status == Running {
			kept = append(kept, t)
		} else {
			removed++
		}
	}
	q.tasks = kept
	q.mu.Unlock()
	q.push()
	return removed
}

// ClearAll 清空队列：排队中和已结束的任务直接移除；运行中的任务无法中断，保留。
// 返回移除条数与仍在运行的条数
func (q *Queue) ClearAll() (removed, running int) {
	q.mu.Lock()
	kept := q.tasks[:0]
	for _, t := range q.tasks {
		if t.Status == Running {
			kept = append(kept, t)
			running++
		} else {
			removed++
		}
	}
	q.tasks = kept
	q.mu.Unlock()
	q.push()
	return removed, running
}

// dispatch 把排队任务按并发余量逐个启动为 RUNNING
func (q *Queue) dispatch() {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.startQueuedLocked()
}

// startQueuedLocked 从队首找 QUEUED 任务，在并发上限内启动；须持有 q.mu
func (q *Queue) startQueuedLocked() {
	for _, t := range q.tasks {
		if t.Status != Queued {
			continue
		}
		if q.running >= q.maxConc {
			return
		}
		t.Status = Running
		q.running++
		go q.run(t)
	}
}

// push 向 UI 推送完整队列快照
func (q *Queue) push() {
	q.mu.Lock()
	b, _ := json.Marshal(q.tasks)
	q.mu.Unlock()
	if q.emit != nil {
		q.emit("onTasks", json.RawMessage(b))
	}
}

// update 在锁内修改任务字段并推送快照
func (q *Queue) update(t *Task, f func()) {
	q.mu.Lock()
	f()
	q.mu.Unlock()
	q.push()
}

// run 执行单个任务：Submit → Poll → Download → 写历史
func (q *Queue) run(t *Task) {
	defer func() {
		q.mu.Lock()
		q.running--
		q.startQueuedLocked()
		q.mu.Unlock()
		q.push()
	}()

	hc := &http.Client{Timeout: 120 * time.Second}

	entry := store.HistoryEntry{
		Platform:   t.PlatformID,
		WorkflowID: t.WfID,
		WfName:     t.WfName,
		Prompt:     t.input.Prompt,
		Duration:   t.input.Duration,
		Resolution: t.input.Resolution,
		Images:     len(t.input.Images),
		Audios:     len(t.input.Audios),
		Videos:     len(t.input.Videos),
		Cost:       t.Cost,
		Status:     "FAILED",
	}

	fail := func(msg string, writeHistory bool) {
		if writeHistory {
			if err := q.history.Add(entry); err != nil {
				msg += "（历史写入失败: " + err.Error() + "）"
			}
		}
		q.update(t, func() { t.Status = Failed; t.Err = msg })
		q.notify()
	}

	provider, ok := client.ProviderByID(t.PlatformID)
	if !ok {
		fail("平台未实现: "+t.PlatformID, false)
		return
	}
	taskID, err := provider.Submit(hc, t.token, t.WfID, t.params)
	if err != nil {
		fail("提交任务失败: "+err.Error(), false)
		return
	}
	entry.TaskID = taskID
	q.update(t, func() { t.RemoteID = taskID })

	urls, err := provider.Poll(hc, t.token, taskID, t.pollSec, t.timeoutSec, func(status string, duration int) {
		q.update(t, func() { t.RemoteStatus = status; t.Elapsed = duration })
	})
	if err != nil {
		fail(err.Error(), true)
		return
	}

	files := make([]string, 0, len(urls))
	if err := os.MkdirAll(t.outDir, 0o755); err != nil {
		fail("创建输出目录失败: "+err.Error(), false)
		return
	}
	var failed []string
	name := time.Now().Format("2006-01-02_15-04-05")
	for i, u := range urls {
		f, err := client.Download(hc, u, t.outDir, name, i)
		if err != nil {
			failed = append(failed, fmt.Sprintf("%s: %v", u, err))
			continue
		}
		files = append(files, f)
	}
	entry.Files = files
	entry.Status = "SUCCESS"
	if err := q.history.Add(entry); err != nil {
		fail("历史写入失败: "+err.Error(), false)
		return
	}
	q.update(t, func() {
		t.Status = Success
		t.Files = files
		if len(failed) > 0 {
			t.Err = fmt.Sprintf("%d 个文件下载失败: %s", len(failed), strings.Join(failed, "; "))
		}
	})
	q.notify()
}

// notify 任务结束时提醒（闪烁任务栏），回调可空
func (q *Queue) notify() {
	if q.flash != nil {
		q.flash()
	}
}
