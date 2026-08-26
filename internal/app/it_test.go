package app

import (
	"encoding/base64"
	"net/http"
	"os"
	"testing"
	"time"

	"h3api/client"
	"h3api/internal/catalog"
)

// 集成测试：验证 base64 参考图提交链路（需设置 H3API_IT=1，会产生一次真实计费任务）
func TestIntegrationMultiImage(t *testing.T) {
	if os.Getenv("H3API_IT") == "" {
		t.Skip("integration test disabled")
	}
	cfg, err := client.LoadConfig("../../config.json")
	if err != nil {
		t.Fatal(err)
	}
	png, err := os.ReadFile("../../testdata/blank.png")
	if err != nil {
		t.Fatal(err)
	}
	dataURI := "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)

	in := &catalog.SubmitInput{
		WorkflowID: "minimax_h3_lightx2v_v5",
		Prompt:     "一只小猫咪在云端漫步",
		Duration:   1,
		Resolution: "480p竖",
		Images:     []string{dataURI},
	}
	wf := catalog.FindWorkflow(in.WorkflowID)
	params, err := catalog.BuildParams(wf, in)
	if err != nil {
		t.Fatal(err)
	}

	hc := &http.Client{Timeout: 120 * time.Second}
	provider, ok := client.ProviderByID("autodl")
	if !ok {
		t.Fatal("autodl provider not registered")
	}
	id, err := provider.Submit(hc, cfg.TokenFor("autodl"), wf.ID, params)
	if err != nil {
		t.Fatal(err)
	}
	t.Log("task_id:", id)

	urls, err := provider.Poll(hc, cfg.TokenFor("autodl"), id, cfg.PollIntervalSec, cfg.TimeoutSec, func(s string, d int) { t.Log(s, d) })
	if err != nil {
		t.Fatal(err)
	}
	if len(urls) == 0 {
		t.Fatal("no results")
	}
	t.Log("results:", urls)
}
