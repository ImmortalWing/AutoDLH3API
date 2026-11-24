package catalog

import "testing"

func TestSizeOfAndNormalize(t *testing.T) {
	wf := &Workflow{DefRes: "auto"}
	in := &SubmitInput{Resolution: "2048x2048", CanvasW: 0, CanvasH: 0}
	if got := sizeOf(wf, in); got != "2048x2048" {
		t.Fatalf("sizeOf preset = %q, want 2048x2048", got)
	}
	// 画布尺寸未填时 NormalizeSize 不改 resolution
	in.NormalizeSize()
	if in.Resolution != "2048x2048" {
		t.Fatalf("NormalizeSize with empty canvas changed resolution to %q", in.Resolution)
	}
	// 画布尺寸填了 → 归一化成 WxH
	in2 := &SubmitInput{Resolution: "auto", CanvasW: 1024, CanvasH: 768}
	in2.NormalizeSize()
	if in2.Resolution != "1024x768" {
		t.Fatalf("NormalizeSize canvas = %q, want 1024x768", in2.Resolution)
	}
	// 只填一边不生效
	in3 := &SubmitInput{Resolution: "auto", CanvasW: 1024, CanvasH: 0}
	in3.NormalizeSize()
	if in3.Resolution != "auto" {
		t.Fatalf("half canvas changed resolution to %q", in3.Resolution)
	}
}

func TestImageOptions(t *testing.T) {
	// 未设置：水印关、润色开、自修正开
	wm, pe, sc := imageOptions(&SubmitInput{})
	if wm || !pe || !sc {
		t.Fatalf("defaults = watermark:%v promptExtend:%v selfCorrection:%v, want false,true,true", wm, pe, sc)
	}
	// 显式 false 的润色/自修正
	f := false
	wm, pe, sc = imageOptions(&SubmitInput{Watermark: &f, PromptExtend: &f, SelfCorrection: &f})
	if wm || pe || sc {
		t.Fatalf("explicit false = %v,%v,%v, want false,false,false", wm, pe, sc)
	}
}
