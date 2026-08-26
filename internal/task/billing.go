// 费用估算：费用 = 时长(秒) × 费率，费率按分辨率和提交时的本地时间判断
package task

import (
	"math"
	"strings"
	"time"
)

// ratePerSec 返回每秒费率（元）：
// 分辨率含 "1080" → 0.10；提交时间小时在 [0,8) → 0.01；否则 → 0.02
func ratePerSec(resolution string, at time.Time) float64 {
	if strings.Contains(resolution, "1080") {
		return 0.10
	}
	if h := at.Hour(); h >= 0 && h < 8 {
		return 0.01
	}
	return 0.02
}

// calcCost 计算任务费用（元），保留 2 位小数
func calcCost(durationSec int, resolution string, at time.Time) float64 {
	c := float64(durationSec) * ratePerSec(resolution, at)
	return math.Round(c*100) / 100
}
