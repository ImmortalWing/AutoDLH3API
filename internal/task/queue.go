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
	CreatedAt    string   `json:"created_at"`

	input  catalog.SubmitInput
	params map[string]any
}

type Queue struct {
	cfg     *client.Config
	history *store.HistoryStore
	emit    EmitFunc
	flash   func()
	sem     chan struct{} // 并发信号量，容量即并发数

	mu    sync.Mutex
	seq   int
	tasks []*Task
}

// New 创建任务队列；emit 推送状态快照，flash 在任务结束时提醒（可为 nil）
func New(cfg *client.Config, history *store.HistoryStore, emit EmitFunc, flash func()) *Queue {
	n := cfg.Concurrency
	if n <= 0 {
		n = 2
	}
	return &Queue{cfg: cfg, history: history, emit: emit, flash: flash, sem: make(chan struct{}, n)}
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
		Cost:         calcCost(in.Duration, in.Resolution, now),
		CreatedAt:    now.Format("2006-01-02 15:04:05"),
		input:        in,
		params:       params,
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
			Cost:         calcCost(t.input.Duration, t.input.Resolution, now),
			CreatedAt:    now.Format("2006-01-02 15:04:05"),
			input:        t.input,
			params:       t.params,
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

// dispatch 在信号量有余量时把 QUEUED 任务置为 RUNNING 并启动执行
func (q *Queue) dispatch() {
	q.mu.Lock()
	defer q.mu.Unlock()
	for _, t := range q.tasks {
		if t.Status != Queued {
			continue
		}
		select {
		case q.sem <- struct{}{}:
			t.Status = Running
			go q.run(t)
		default:
			return
		}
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
		<-q.sem
		q.dispatch()
		q.push()
	}()

	cfg := q.cfg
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
		Cost:       t.Cost,
		Status:     "FAILED",
	}

	fail := func(msg string, writeHistory bool) {
		if writeHistory {
			q.history.Add(entry)
		}
		q.update(t, func() { t.Status = Failed; t.Err = msg })
		q.notify()
	}

	provider, ok := client.ProviderByID(t.PlatformID)
	if !ok {
		fail("平台未实现: "+t.PlatformID, false)
		return
	}
	token := cfg.TokenFor(t.PlatformID)

	taskID, err := provider.Submit(hc, token, t.WfID, t.params)
	if err != nil {
		fail("提交任务失败: "+err.Error(), false)
		return
	}
	entry.TaskID = taskID
	q.update(t, func() { t.RemoteID = taskID })

	urls, err := provider.Poll(hc, token, taskID, cfg.PollIntervalSec, cfg.TimeoutSec, func(status string, duration int) {
		q.update(t, func() { t.RemoteStatus = status; t.Elapsed = duration })
	})
	if err != nil {
		fail(err.Error(), true)
		return
	}

	files := make([]string, 0, len(urls))
	if err := os.MkdirAll(cfg.OutDir, 0o755); err != nil {
		fail("创建输出目录失败: "+err.Error(), false)
		return
	}
	var failed []string
	name := time.Now().Format("2006-01-02_15-04-05")
	for i, u := range urls {
		f, err := client.Download(hc, u, cfg.OutDir, name, i)
		if err != nil {
			failed = append(failed, fmt.Sprintf("%s: %v", u, err))
			continue
		}
		files = append(files, f)
	}
	entry.Files = files
	entry.Status = "SUCCESS"
	q.history.Add(entry)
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
