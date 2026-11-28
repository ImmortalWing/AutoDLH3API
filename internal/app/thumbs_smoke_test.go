package app

import (
	"image"
	_ "image/png"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestThumbSmoke(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "big.png")
	data, err := os.ReadFile("../../assets/0bbcee22bd6b2bb74bd6.png")
	if err != nil {
		t.Skip("no sample asset:", err)
	}
	if err := os.WriteFile(src, data, 0o644); err != nil {
		t.Skip("no sample asset:", err)
	}
	h := thumbHandler(dir)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/assets/thumb/big.png", nil)
	h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatal("status", rec.Code)
	}
	img, format, err := image.Decode(rec.Body)
	if err != nil {
		t.Fatal("decode:", err)
	}
	b := img.Bounds()
	if b.Dx() > thumbMaxPx && b.Dy() > thumbMaxPx {
		t.Fatal("not downscaled:", b)
	}
	t.Logf("format=%s size=%dx%d bytes=%d (orig %d)", format, b.Dx(), b.Dy(), rec.Body.Len(), len(data))
	// 第二次请求应命中缓存
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, req)
	if rec2.Code != 200 {
		t.Fatal("cached status", rec2.Code)
	}
	// 不存在的文件应 404
	rec3 := httptest.NewRecorder()
	h.ServeHTTP(rec3, httptest.NewRequest("GET", "/assets/thumb/none.png", nil))
	if rec3.Code != 404 {
		t.Fatal("missing status", rec3.Code)
	}
}
