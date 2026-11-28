package client

import (
	"net/http"
	"testing"
)

func TestParseConfigClampsFloors(t *testing.T) {
	cfg, err := ParseConfig([]byte(`{"token":"t","workflow_id":"w","poll_interval_sec":0,"timeout_sec":0}`))
	if err != nil {
		t.Fatalf("ParseConfig: %v", err)
	}
	if cfg.PollIntervalSec != 2 {
		t.Errorf("PollIntervalSec = %d, want 2", cfg.PollIntervalSec)
	}
	if cfg.TimeoutSec != 3600 {
		t.Errorf("TimeoutSec = %d, want 3600", cfg.TimeoutSec)
	}
}

func TestParseConfigRequiresTokenAndWorkflow(t *testing.T) {
	if _, err := ParseConfig([]byte(`{"workflow_id":"w"}`)); err == nil {
		t.Error("expected error for empty token")
	}
	if _, err := ParseConfig([]byte(`{"token":"t"}`)); err == nil {
		t.Error("expected error for empty workflow_id")
	}
}

func TestParseConfigLooseSkipsTokenAndWorkflow(t *testing.T) {
	cfg, err := ParseConfigLoose([]byte(`{"poll_interval_sec":0,"timeout_sec":0}`))
	if err != nil {
		t.Fatalf("ParseConfigLoose: %v", err)
	}
	if cfg.Token != "" || cfg.WorkflowID != "" {
		t.Errorf("expected empty token/workflow, got token=%q workflow=%q", cfg.Token, cfg.WorkflowID)
	}
	if cfg.PollIntervalSec != 2 || cfg.TimeoutSec != 3600 {
		t.Errorf("clamp failed: poll=%d timeout=%d", cfg.PollIntervalSec, cfg.TimeoutSec)
	}
}

func TestDownloadRejectsNonHTTP(t *testing.T) {
	if _, err := Download(http.DefaultClient, "file:///etc/passwd", "", "x", 0); err == nil {
		t.Error("expected error for file:// scheme")
	}
}
