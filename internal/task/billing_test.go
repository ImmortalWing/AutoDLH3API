package task

import (
	"testing"
	"time"
)

// 高峰 12:00 / 空闲 03:00
var (
	peak    = time.Date(2026, 9, 9, 12, 0, 0, 0, time.Local)
	offPeak = time.Date(2026, 9, 9, 3, 0, 0, 0, time.Local)
)

func TestRatePerSec(t *testing.T) {
	cases := []struct {
		wfID, kind, res string
		at              time.Time
		want            float64
	}{
		// 新价目（zm_u24/zm_u08 与老 H3 一致）：480p 0.02/0.01，768p 0.03/0.02
		{"minimax_h3_zm_u24", "multiaudio", "480p竖", peak, 0.02},
		{"minimax_h3_zm_u24", "multiaudio", "480p竖", offPeak, 0.01},
		{"minimax_h3_zm_u24", "multiaudio", "768p竖", peak, 0.03},
		{"minimax_h3_zm_u24", "multiaudio", "768p(1:1)", offPeak, 0.02},
		{"minimax_h3_zm_u08", "multiaudio", "768p横", peak, 0.03},
		// 老工作流同价目
		{"minimax_h3_lightx2v_v5", "multi", "768p竖", peak, 0.03},
		{"minimax_h3_lightx2v", "firstlast", "480p横", offPeak, 0.01},
		// 1080p 统一价
		{"minimax_h3_lightx2v_v5", "multi", "1080p竖", peak, 0.10},
		{"minimax_h3_lightx2v_v5", "multi", "1080p横", offPeak, 0.10},
		// 特例：b99_003 736p 统一价（不能被 768 分支截胡）
		{"minimax_h3_b99_003_12s", "multi", "736p竖", peak, 0.03},
		{"minimax_h3_b99_003_12s", "multi", "736p竖", offPeak, 0.02},
		// 特例：vidref 与分辨率无关
		{"wan2.2animate-v4-motion_retargeting", "vidref", "768p竖", peak, 0.04},
		{"wan2.2animate-v4-motion_retargeting", "vidref", "", offPeak, 0.03},
	}
	for _, c := range cases {
		if got := ratePerSec(c.wfID, c.kind, c.res, c.at); got != c.want {
			t.Errorf("ratePerSec(%s, %s, %s, peak=%v) = %v, want %v", c.wfID, c.kind, c.res, c.at == peak, got, c.want)
		}
	}
}

func TestCalcCost(t *testing.T) {
	// 768p 高峰 5 秒：5 × 0.03 = 0.15
	if got := calcCost("minimax_h3_zm_u24", "multiaudio", 5, "768p竖", peak); got != 0.15 {
		t.Errorf("calcCost = %v, want 0.15", got)
	}
	// 结果保留两位小数：3 × 0.03 = 0.09，不出现浮点尾巴
	if got := calcCost("minimax_h3_zm_u08", "multiaudio", 3, "768p竖", peak); got != 0.09 {
		t.Errorf("calcCost = %v, want 0.09", got)
	}
	// 按张计价的生图（与时长无关）：2K 档 0.10，4K 档 0.20，auto 0.08
	if got := calcCost("sensenova_u16_t2i", "imgtext", 0, "2048x2048", peak); got != 0.10 {
		t.Errorf("calcCost imgtext 2K = %v, want 0.10", got)
	}
	if got := calcCost("sensenova_u16_t2i", "imgtext", 0, "4096x4096", offPeak); got != 0.20 {
		t.Errorf("calcCost imgtext 4K = %v, want 0.20", got)
	}
}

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