package task

import (
	"testing"
	"time"
)

func TestPerImageCostDimensions(t *testing.T) {
	at := time.Now()
	cases := []struct {
		res  string
		want float64
	}{
		{"auto", 0.08},
		{"2048x2048", 0.10},
		{"2720x1536", 0.10},
		{"4096x4096", 0.20},
		// 自定义画布尺寸按最长边判档
		{"1024x1024", 0.08},
		{"2000x1000", 0.10},
		{"4095x3000", 0.10},  // 最长边 4095 < 4096 → 2K 档
		{"4096x3000", 0.20},  // 最长边 4096 → 4K 档
		// 视频档位名不被误判成尺寸
		{"768p竖", 0.08},
	}
	for _, c := range cases {
		if got := perImageCost(c.res, at); got != c.want {
			t.Errorf("perImageCost(%q) = %v, want %v", c.res, got, c.want)
		}
	}
}

func TestLongestEdge(t *testing.T) {
	if n, ok := longestEdge("2048x2048"); !ok || n != 2048 {
		t.Errorf("longestEdge(2048x2048) = %v,%v", n, ok)
	}
	if n, ok := longestEdge("1536x2720"); !ok || n != 2720 {
		t.Errorf("longestEdge(1536x2720) = %v,%v", n, ok)
	}
	if _, ok := longestEdge("auto"); ok {
		t.Errorf("longestEdge(auto) should not parse")
	}
	if _, ok := longestEdge("768p竖"); ok {
		t.Errorf("longestEdge(768p竖) should not parse")
	}
}
