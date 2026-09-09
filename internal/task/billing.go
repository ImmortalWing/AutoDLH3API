// 费用估算：费用 = 时长(秒) × 费率，费率按分辨率和提交时的本地时间判断
package task

import (
	"math"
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
func calcCost(wfID, kind string, durationSec int, resolution string, at time.Time) float64 {
	c := float64(durationSec) * ratePerSec(wfID, kind, resolution, at)
	return math.Round(c*100) / 100
}
