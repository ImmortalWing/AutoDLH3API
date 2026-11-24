// h3api - AutoDL ComfyUI API 命令行客户端
// 用法: h3api [-config config.json] [-prompt "提示词"] [-out output]
package main

import (
	"flag"
	"fmt"
	"net/http"
	"os"
	"time"

	"h3api/client"
)

func main() {
	configPath := flag.String("config", "config.json", "配置文件路径")
	prompt := flag.String("prompt", "", "覆盖配置中的 prompt 参数")
	outDir := flag.String("out", "", "覆盖配置中的输出目录")
	flag.Parse()

	cfg, err := client.LoadConfig(*configPath)
	if err != nil {
		fatal("读取配置失败: %v", err)
	}
	if *prompt != "" {
		cfg.Params["prompt"] = *prompt
	}
	if *outDir != "" {
		cfg.OutDir = *outDir
	}

	// SenseNova 出图约 2 分钟/张，4K 更久，故放宽到 10 分钟
	hc := &http.Client{Timeout: 10 * time.Minute}
	provider, ok := client.ProviderByID(cfg.Platform)
	if !ok {
		fatal("未知平台: %s", cfg.Platform)
	}

	taskID, err := provider.Submit(hc, cfg.TokenFor(cfg.Platform), cfg.WorkflowID, cfg.Params)
	if err != nil {
		fatal("提交任务失败: %v", err)
	}
	fmt.Printf("任务已提交, task_id: %s\n", taskID)

	urls, err := provider.Poll(hc, cfg.TokenFor(cfg.Platform), taskID, cfg.PollIntervalSec, cfg.TimeoutSec, func(status string, duration int) {
		fmt.Printf("\r状态: %-8s 耗时: %ds   ", status, duration)
	})
	fmt.Println()
	if err != nil {
		fatal("任务失败: %v", err)
	}
	fmt.Printf("任务完成, 共 %d 个结果\n", len(urls))

	if err := os.MkdirAll(cfg.OutDir, 0o755); err != nil {
		fatal("创建输出目录失败: %v", err)
	}
	for i, u := range urls {
		file, err := client.Download(hc, u, cfg.OutDir, taskID, i)
		if err != nil {
			fmt.Fprintf(os.Stderr, "下载失败 %s: %v\n", u, err)
			continue
		}
		fmt.Printf("已保存: %s\n", file)
	}
}

func fatal(format string, args ...any) {
	fmt.Fprintf(os.Stderr, format+"\n", args...)
	os.Exit(1)
}
