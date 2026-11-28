// 费用估算：费用 = 时长(秒) × 费率，费率按分辨率和提交时的本地时间判断
package task

import (
	"math"
	"strconv"
	"strings"
	"time"
)

// ratePerSec 返回每秒费率（元）。offPeak 指提交时间小时在 [0,8) 的空闲时段（00:00-08:00），其余为高峰时段。
// H3多图生视频12秒（736p 统一价）：空闲 0.02，高峰 0.03。
// 动作迁移（vidref）：与分辨率无关，空闲 0.03，高峰 0.04。
// 其他工作流（含 zm_u24 升级画质 / zm_u08 高速版两条新版，与老 H3 同价目）：
// 分辨率含 "1080" → 0.10；768p → 高峰 0.03 / 空闲 0.02；480p 及其它 → 高峰 0.02 / 空闲 0.01
func ratePerSec(wfID, kind, resolution string, at time.Time) float64 {
	offPeak := at.Hour() < 8
	if wfID == "minimax_h3_b99_003_12s" {
		if offPeak {
			return 0.02
		}
		return 0.03
	}
	if kind == "vidref" {
		if offPeak {
			return 0.03
		}
		return 0.04
	}
	if strings.Contains(resolution, "1080") {
		return 0.10
	}
	if strings.Contains(resolution, "768") {
		if offPeak {
			return 0.02
		}
		return 0.03
	}
	if offPeak {
		return 0.01
	}
	return 0.02
}

// calcCost 计算任务费用（元），保留 2 位小数。
// vidref 的 durationSec 由前端取参考视频时长（生成视频时长 ≈ 参考视频时长）
// imgtext/imgedit 走按张计价：SenseNova U1.6 Lite 文生图/图生图与时长无关
func calcCost(wfID, kind string, durationSec int, resolution string, at time.Time) float64 {
	switch kind {
	case "imgtext", "imgedit":
		return perImageCost(resolution, at)
	}
	if durationSec < 0 {
		durationSec = 0 // 负时长（前端元数据未就绪等）不产生负费用写进历史
	}
	c := float64(durationSec) * ratePerSec(wfID, kind, resolution, at)
	return math.Round(c*100) / 100
}

// perImageCost 按输出尺寸档位估算单次生图费用（元）：
// 4K（含 4096）0.20；2K 及以上 0.10；auto/其他 0.08。
// resolution 既可能是预设档位名（"2048x2048"），也可能是画布尺寸填的像素宽高，
// 因此按长短边像素判档，避免自定义尺寸被误判成最低价档。
func perImageCost(resolution string, at time.Time) float64 {
	_ = at
	longest, hasDim := longestEdge(resolution)
	if hasDim {
		switch {
		case longest >= 4096:
			return 0.20
		case longest >= 1536:
			return 0.10
		}
	}
	if strings.Contains(resolution, "4096") {
		return 0.20
	}
	if strings.Contains(resolution, "2048") || strings.Contains(resolution, "2720") ||
		strings.Contains(resolution, "1536") || strings.Contains(resolution, "1664") ||
		strings.Contains(resolution, "2496") {
		return 0.10
	}
	return 0.08
}

// longestEdge 解析 "WxH" / "WIDTHxHEIGHT" 形式的尺寸，返回最长边像素；
// 解析不出（如 "auto"、视频档位 "768p竖"）时返回 0, false
func longestEdge(size string) (int, bool) {
	parts := strings.Split(strings.ToLower(size), "x")
	if len(parts) != 2 {
		return 0, false
	}
	a, errA := strconv.Atoi(strings.TrimSpace(parts[0]))
	b, errB := strconv.Atoi(strings.TrimSpace(parts[1]))
	if errA != nil || errB != nil || a <= 0 || b <= 0 {
		return 0, false
	}
	if a < b {
		a, b = b, a
	}
	return a, true
}
