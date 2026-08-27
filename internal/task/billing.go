// 费用估算：费用 = 时长(秒) × 费率，费率按分辨率和提交时的本地时间判断
package task

import (
	"math"
	"strings"
	"time"
)

// ratePerSec 返回每秒费率（元）。
// 动作迁移（vidref）：与分辨率无关，00:00-08:00 空闲时段 0.03，08:00-24:00 高峰时段 0.04。
// 其他工作流：分辨率含 "1080" → 0.10；提交时间小时在 [0,8) → 0.01；否则 → 0.02
func ratePerSec(kind, resolution string, at time.Time) float64 {
	offPeak := at.Hour() < 8
	if kind == "vidref" {
		if offPeak {
			return 0.03
		}
		return 0.04
	}
	if strings.Contains(resolution, "1080") {
		return 0.10
	}
	if offPeak {
		return 0.01
	}
	return 0.02
}

// calcCost 计算任务费用（元），保留 2 位小数。
// vidref 的 durationSec 由前端取参考视频时长（生成视频时长 ≈ 参考视频时长）
func calcCost(kind string, durationSec int, resolution string, at time.Time) float64 {
	c := float64(durationSec) * ratePerSec(kind, resolution, at)
	return math.Round(c*100) / 100
}
