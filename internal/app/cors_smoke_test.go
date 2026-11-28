package app

import (
	"net/http/httptest"
	"testing"
)

func TestCorsAll(t *testing.T) {
	h := corsAll(thumbHandler(t.TempDir()))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/assets/thumb/x.png", nil))
	if rec.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatal("missing ACAO header")
	}
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, httptest.NewRequest("OPTIONS", "/assets/x.png", nil))
	if rec2.Code != 204 {
		t.Fatal("OPTIONS not short-circuited:", rec2.Code)
	}
}
