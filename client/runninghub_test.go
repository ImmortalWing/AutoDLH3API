// RunningHub Provider 的单元测试：httptest 假服务校验上传/提交/轮询全链路
package client

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// 以 httptest 服务替换 rhAPIBase，恢复函数用 defer 调用
func mockRHServer(t *testing.T, handler http.HandlerFunc) (*httptest.Server, func()) {
	t.Helper()
	srv := httptest.NewServer(handler)
	old := rhAPIBase
	rhAPIBase = srv.URL
	return srv, func() {
		rhAPIBase = old
		srv.Close()
	}
}

const pngDataURI = "data:image/png;base64," + "aGVsbG8=" // base64("hello")

func TestRHNodeInfoUploadsDataURIAndMapsNodes(t *testing.T) {
	restored := rhNodeMap
	rhNodeMap = defaultRHNodeMap
	defer func() { rhNodeMap = restored }()

	var uploadedName, uploadedBody string
	srv, restore := mockRHServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/media/upload/binary" {
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		if got := r.Header.Get("Authorization"); got != "Bearer rh-key" {
			t.Errorf("Authorization = %q", got)
		}
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			t.Fatalf("ParseMultipartForm: %v", err)
		}
		f, hdr, err := r.FormFile("file")
		if err != nil {
			t.Fatalf("FormFile: %v", err)
		}
		defer f.Close()
		buf := make([]byte, 16)
		n, _ := f.Read(buf)
		uploadedName, uploadedBody = hdr.Filename, string(buf[:n])
		fmt.Fprint(w, `{"code":0,"message":"success","data":{"download_url":"https://rh.example/u/ref.png"}}`)
	})
	defer restore()

	nodes, err := rhNodeInfo(srv.Client(), "rh-key", map[string]any{
		"prompt":      "一只猫",
		"ref_image_0": pngDataURI,
		"duration":    5,
		"resolution":  "9:16",
	})
	if err != nil {
		t.Fatalf("rhNodeInfo: %v", err)
	}
	if uploadedName != "ref.png" || uploadedBody != "hello" {
		t.Errorf("upload name/body = %q/%q", uploadedName, uploadedBody)
	}
	got := map[string]string{}
	for _, n := range nodes {
		got[n["fieldName"]] = n["fieldValue"]
	}
	if got["prompt"] != "一只猫" || got["image"] != "https://rh.example/u/ref.png" {
		t.Errorf("mapped nodes = %v", got)
	}
	// duration/resolution 映射到 Target 节点的两个字段
	for _, want := range []string{"duration_seconds", "aspect_ratio"} {
		if got[want] == "" {
			t.Errorf("missing field %s in %v", want, got)
		}
	}
}

func TestRHNodeInfoPassesThroughURL(t *testing.T) {
	restored := rhNodeMap
	rhNodeMap = defaultRHNodeMap
	defer func() { rhNodeMap = restored }()

	// 已是 http(s) URL 的参考文件直接透传，不再上传
	nodes, err := rhNodeInfo(nil, "k", map[string]any{"ref_image_0": "https://cdn.example/a.png"})
	if err != nil {
		t.Fatalf("rhNodeInfo: %v", err)
	}
	if len(nodes) != 1 || nodes[0]["fieldValue"] != "https://cdn.example/a.png" {
		t.Fatalf("nodes = %v", nodes)
	}
}

func TestRHNodeInfoMissingImageMappingFails(t *testing.T) {
	restored := rhNodeMap
	rhNodeMap = defaultRHNodeMap
	defer func() { rhNodeMap = restored }()

	// ref_image_1 没有默认映射：提交多图必须显式报错，而不是静默丢图白跑任务
	_, err := rhNodeInfo(nil, "k", map[string]any{"ref_image_1": "data:image/png;base64,QUJD"})
	if err == nil {
		t.Fatal("expected error for unmapped ref_image_1")
	}
}

func TestRHSubmitAndPoll(t *testing.T) {
	restored := rhNodeMap
	rhNodeMap = defaultRHNodeMap
	defer func() { rhNodeMap = restored }()

	var createBody string
	polls := 0
	srv, restore := mockRHServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/run/workflow/2084117309760823297":
			if got := r.Header.Get("Authorization"); got != "Bearer rh-key" {
				t.Errorf("Authorization = %q", got)
			}
			buf := make([]byte, 4096)
			n, _ := r.Body.Read(buf)
			createBody = string(buf[:n])
			fmt.Fprint(w, `{"taskId":"t1","status":"RUNNING","results":null}`)
		case "/query":
			polls++
			if polls == 1 {
				fmt.Fprint(w, `{"taskId":"t1","status":"QUEUED"}`)
				return
			}
			fmt.Fprint(w, `{"taskId":"t1","status":"SUCCESS","results":[{"url":"https://rh.example/out.mp4","nodeId":"12","outputType":"mp4"}],"usage":{"taskCostTime":"66"}}`)
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
		}
	})
	defer restore()

	p := runningHub{}
	taskID, err := p.Submit(srv.Client(), "rh-key", "2084117309760823297", map[string]any{
		"prompt": "hello", "duration": 5, "resolution": "16:9",
	})
	if err != nil {
		t.Fatalf("Submit: %v", err)
	}
	if taskID != "t1" {
		t.Fatalf("taskID = %q", taskID)
	}
	if !strings.Contains(createBody, `"nodeId":"7"`) || !strings.Contains(createBody, `"fieldValue":"hello"`) {
		t.Errorf("create body = %s", createBody)
	}

	urls, err := p.Poll(srv.Client(), "rh-key", "t1", 1, 10, nil)
	if err != nil {
		t.Fatalf("Poll: %v", err)
	}
	if len(urls) != 1 || urls[0] != "https://rh.example/out.mp4" {
		t.Fatalf("urls = %v", urls)
	}
}

func TestRHPollFailed(t *testing.T) {
	srv, restore := mockRHServer(t, func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"taskId":"t2","status":"FAILED","errorCode":"1501","errorMessage":"内容校验失败","failedReason":{}}`)
	})
	defer restore()

	_, err := runningHub{}.Poll(srv.Client(), "k", "t2", 1, 10, nil)
	if err == nil {
		t.Fatal("expected FAILED error")
	}
	if !strings.Contains(err.Error(), "1501") || !strings.Contains(err.Error(), "内容校验失败") {
		t.Errorf("error = %v", err)
	}
}

// TestRHNodeMapFromConfig 校验 ParseConfig 里的 node_map 覆盖默认映射
func TestRHNodeMapFromConfig(t *testing.T) {
	restored := rhNodeMap
	defer func() { rhNodeMap = restored }()

	cfg, err := ParseConfig([]byte(`{
		"platform": "runninghub",
		"platforms": {"runninghub": {
			"token": "k",
			"node_map": {
				"prompt": {"node_id": "105", "field_name": "prompt"},
				"ref_image_1": {"node_id": "61", "field_name": "image"}
			}
		}},
		"workflow_id": "2084117309760823297"
	}`))
	if err != nil {
		t.Fatalf("ParseConfig: %v", err)
	}
	if cfg.TokenFor("runninghub") != "k" {
		t.Fatalf("token = %q", cfg.TokenFor("runninghub"))
	}
	if got := rhNodeMap["prompt"]; got.NodeID != "105" {
		t.Errorf("prompt node = %+v, want node_id 105", got)
	}
	if got := rhNodeMap["ref_image_1"]; got.NodeID != "61" {
		t.Errorf("ref_image_1 node = %+v, want node_id 61", got)
	}
	// 未覆盖的键保留默认值
	if got := rhNodeMap["duration"]; got.FieldName != "duration_seconds" {
		t.Errorf("duration field = %+v", got)
	}
}
