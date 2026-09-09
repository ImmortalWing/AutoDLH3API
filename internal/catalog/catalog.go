// Package catalog 工作流目录与参数构建（数据来自 AutoDL 各工作流的 input_rules）
package catalog

import (
	"fmt"
	"strings"
)

type Workflow struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Kind        string   `json:"kind"` // text | firstlast | multi | multiaudio | lipsync | tts | vidref
	Resolutions []string `json:"resolutions"`
	DefRes      string   `json:"def_res"`
	DurMin      int      `json:"dur_min"`
	DurMax      int      `json:"dur_max"`
	DurDef      int      `json:"dur_def"`
	DurLabel    string   `json:"dur_label"`
	MinImages   int      `json:"min_images"`
	MaxImages   int      `json:"max_images"`
	MinAudio    int      `json:"min_audio"`
	MaxAudio    int      `json:"max_audio"`
	MinVideo    int      `json:"min_video"`
	MaxVideo    int      `json:"max_video"`
	AcceptImg   []string `json:"accept_img"`
	AcceptAudio []string `json:"accept_audio"`
	AcceptVideo []string `json:"accept_video"`
}

var imgTypes = []string{"image/jpeg", "image/png", "image/webp"}
// x-m4a/x-wav 是 Chromium 对 .m4a/.wav 的报法，兼容旧预设里可能存下的 MIME
var audTypes = []string{"audio/mpeg", "audio/wav", "audio/x-wav", "audio/mp4", "audio/x-m4a", "audio/flac"}
var vidTypes = []string{"video/mp4", "video/webm"}

var autodlWorkflows = []Workflow{
	{
		ID: "minimax_h3_lightx2v_no_pic", Name: "H3文生视频", Kind: "text",
		Resolutions: []string{"480p竖", "768p竖", "480p横", "768p横", "480p(1:1)", "768p(1:1)"},
		DefRes: "768p竖", DurMin: 1, DurMax: 15, DurDef: 5, DurLabel: "时长（秒）",
		AcceptImg: imgTypes, AcceptAudio: audTypes,
	},
	{
		ID: "minimax_h3_lightx2v", Name: "H3首尾帧生成视频", Kind: "firstlast",
		Resolutions: []string{"480p竖", "768p竖", "480p横", "768p横"},
		DefRes: "768p竖", DurMin: 1, DurMax: 15, DurDef: 5, DurLabel: "时长（秒）",
		MinImages: 2, MaxImages: 2, AcceptImg: imgTypes, AcceptAudio: audTypes,
	},
	{
		ID: "minimax_h3_lightx2v_v5", Name: "H3多图参考生视频", Kind: "multi",
		Resolutions: []string{"480p竖", "768p竖", "1080p竖", "480p横", "768p横", "1080p横", "480p(1:1)", "768p(1:1)", "1080p(1:1)"},
		DefRes: "768p竖", DurMin: 1, DurMax: 10, DurDef: 5, DurLabel: "时长（秒）",
		MinImages: 1, MaxImages: 9, AcceptImg: imgTypes, AcceptAudio: audTypes,
	},
	{
		ID: "minimax_h3_lightx2v_v5_15s", Name: "H3多图生视频15秒", Kind: "multi",
		Resolutions: []string{"480p竖", "768p竖", "480p横", "768p横", "480p(1:1)", "768p(1:1)"},
		DefRes: "768p竖", DurMin: 1, DurMax: 15, DurDef: 5, DurLabel: "时长（秒）",
		MinImages: 1, MaxImages: 9, AcceptImg: imgTypes, AcceptAudio: audTypes,
	},
	{
		// H3 多图生视频（12秒，b99_003 版）：ref_image_0..8 + prompt + duration + resolution + 选填 seed
		ID: "minimax_h3_b99_003_12s", Name: "H3多图生视频12秒", Kind: "multi",
		Resolutions: []string{"736p竖", "736p横", "736p(1:1)"},
		DefRes: "736p竖", DurMin: 1, DurMax: 12, DurDef: 5, DurLabel: "时长（秒）",
		MinImages: 1, MaxImages: 9, AcceptImg: imgTypes, AcceptAudio: audTypes,
	},
	{
		ID: "minimax_h3_image_audio_to_video_v2", Name: "H3多图多音频生视频", Kind: "multiaudio",
		Resolutions: []string{"480p竖", "768p竖", "1080p竖", "480p横", "768p横", "1080p横"},
		DefRes: "768p竖", DurMin: 1, DurMax: 10, DurDef: 5, DurLabel: "时长（秒）",
		MaxImages: 9, MaxAudio: 3, AcceptImg: imgTypes, AcceptAudio: audTypes,
	},
	{
		ID: "minimax_h3_image_audio_to_video_v2_15s", Name: "H3多图多音频生视频15秒", Kind: "multiaudio",
		Resolutions: []string{"480p竖", "768p竖", "480p横", "768p横"},
		DefRes: "768p竖", DurMin: 1, DurMax: 15, DurDef: 5, DurLabel: "时长（秒）",
		MaxImages: 9, MaxAudio: 3, AcceptImg: imgTypes, AcceptAudio: audTypes,
	},
	{
		// H3 多图多音频生视频（升级画质，zm_u24 版）：ref_image_0 必填 + ref_image_1..8 选填 + ref_audio_0..2 选填
		// + prompt + duration + resolution + 选填 seed
		ID: "minimax_h3_zm_u24", Name: "H3多图多音频生视频(升级画质)", Kind: "multiaudio",
		Resolutions: []string{"480p竖", "768p竖", "480p横", "768p横", "480p(1:1)", "768p(1:1)"},
		DefRes: "768p竖", DurMin: 1, DurMax: 15, DurDef: 5, DurLabel: "时长（秒）",
		MinImages: 1, MaxImages: 9, MaxAudio: 3, AcceptImg: imgTypes, AcceptAudio: audTypes,
	},
	{
		// H3 多图多音频生视频（高速版，zm_u08 版）：参数结构与 zm_u24 相同
		ID: "minimax_h3_zm_u08", Name: "H3多图多音频生视频(高速版)", Kind: "multiaudio",
		Resolutions: []string{"480p竖", "768p竖", "480p横", "768p横", "480p(1:1)", "768p(1:1)"},
		DefRes: "768p竖", DurMin: 1, DurMax: 15, DurDef: 5, DurLabel: "时长（秒）",
		MinImages: 1, MaxImages: 9, MaxAudio: 3, AcceptImg: imgTypes, AcceptAudio: audTypes,
	},
	{
		ID: "minimax_h3_image_audio_to_video", Name: "H3图生视频-音频同步(自动对口型)", Kind: "lipsync",
		Resolutions: []string{"480p竖", "768p竖", "1080p竖", "480p横", "768p横", "1080p横"},
		DefRes: "768p竖", DurMin: 1, DurMax: 15, DurDef: 5, DurLabel: "音频截取时长（秒）",
		MinImages: 1, MaxImages: 1, MinAudio: 1, MaxAudio: 1,
		AcceptImg: imgTypes, AcceptAudio: audTypes,
	},
	{
		ID: "indextts2-v1", Name: "indextts2 语音合成", Kind: "tts",
		MinAudio: 1, MaxAudio: 1,
		AcceptImg: imgTypes, AcceptAudio: []string{"audio/mpeg", "audio/wav"},
	},
	{
		ID: "wan2.2animate-v4-motion_retargeting", Name: "动作迁移wan2.2", Kind: "vidref",
		MinImages: 1, MaxImages: 1, MinVideo: 1, MaxVideo: 1,
		AcceptImg: imgTypes, AcceptAudio: audTypes, AcceptVideo: vidTypes,
	},
}

// FindWorkflow 按 ID 查找 AutoDL 工作流
func FindWorkflow(id string) *Workflow {
	for i := range autodlWorkflows {
		if autodlWorkflows[i].ID == id {
			return &autodlWorkflows[i]
		}
	}
	return nil
}

// SubmitInput 是 GUI 提交上来的统一输入
type SubmitInput struct {
	Platform   string   `json:"platform"`
	WorkflowID string   `json:"workflow_id"`
	Prompt     string   `json:"prompt"`
	Duration   int      `json:"duration"`
	Resolution string   `json:"resolution"`
	Images     []string `json:"images"` // data URI
	Audios     []string `json:"audios"` // data URI
	Videos     []string `json:"videos"` // data URI
	Seed       *int     `json:"seed"`   // 选填，nil 表示不指定
	Src        string   `json:"src,omitempty"` // 来源标记：画布 API 节点 id（生成页提交为空），随任务快照回传给前端
}

// BuildParams 按工作流类型把统一输入映射为 API 请求参数
func BuildParams(wf *Workflow, in *SubmitInput) (map[string]any, error) {
	// 固定位置模式下 Images 可能含空串占位（删除图片后原槽位留空），统计实际张数
	nImg := 0
	for _, img := range in.Images {
		if img != "" {
			nImg++
		}
	}
	if nImg < wf.MinImages || nImg > wf.MaxImages {
		return nil, fmt.Errorf("%s 需要 %d~%d 张参考图片，当前 %d 张", wf.Name, wf.MinImages, wf.MaxImages, nImg)
	}
	if len(in.Audios) < wf.MinAudio || len(in.Audios) > wf.MaxAudio {
		return nil, fmt.Errorf("%s 需要 %d~%d 段参考音频，当前 %d 段", wf.Name, wf.MinAudio, wf.MaxAudio, len(in.Audios))
	}
	if len(in.Videos) < wf.MinVideo || len(in.Videos) > wf.MaxVideo {
		return nil, fmt.Errorf("%s 需要 %d~%d 个参考视频，当前 %d 个", wf.Name, wf.MinVideo, wf.MaxVideo, len(in.Videos))
	}
	if err := checkMIME(in.Images, wf.AcceptImg, "图片"); err != nil {
		return nil, err
	}
	if err := checkMIME(in.Audios, wf.AcceptAudio, "音频"); err != nil {
		return nil, err
	}
	if err := checkMIME(in.Videos, wf.AcceptVideo, "视频"); err != nil {
		return nil, err
	}

	p := map[string]any{}
	switch wf.Kind {
	case "tts":
		if in.Prompt == "" {
			return nil, fmt.Errorf("请输入合成文本")
		}
		p["prompt_text"] = in.Prompt
		p["prompt_simple"] = in.Audios[0]
		p["emo_control_method"] = "与音色参考音频相同"
		return p, nil

	case "lipsync":
		p["ref_image_0"] = in.Images[0]
		p["ref_audio_0"] = in.Audios[0]
		p["audio_duration"] = clampDur(wf, in.Duration)
		p["resolution"] = in.Resolution
		return p, nil

	case "vidref":
		p["ref_image"] = in.Images[0]
		p["ref_video"] = in.Videos[0]
		if in.Seed != nil {
			p["seed"] = *in.Seed
		}
		return p, nil
	}

	if in.Prompt == "" {
		return nil, fmt.Errorf("请输入提示词")
	}
	p["prompt"] = in.Prompt
	p["duration"] = clampDur(wf, in.Duration)
	p["resolution"] = in.Resolution

	switch wf.Kind {
	case "firstlast":
		p["first_frame"] = in.Images[0]
		p["last_frame"] = in.Images[1]
	case "multi", "multiaudio":
		// 空串是固定位置模式留下的空洞：跳过但保留下标，使 ref_image_N 的 N 与界面上的位置编号一致
		for i, img := range in.Images {
			if img == "" {
				continue
			}
			p[fmt.Sprintf("ref_image_%d", i)] = img
		}
		if wf.Kind == "multiaudio" {
			for i, aud := range in.Audios {
				p[fmt.Sprintf("ref_audio_%d", i)] = aud
			}
		}
		if in.Seed != nil {
			p["seed"] = *in.Seed
		}
	}
	return p, nil
}

func clampDur(wf *Workflow, d int) int {
	if d < wf.DurMin {
		return wf.DurDef
	}
	if d > wf.DurMax {
		return wf.DurMax
	}
	return d
}

// checkMIME 校验 data URI 的 MIME 类型是否被工作流接受；http(s) URL 直接放行
func checkMIME(files []string, accept []string, what string) error {
	for _, f := range files {
		if !strings.HasPrefix(f, "data:") {
			continue
		}
		mime := ""
		if i := strings.Index(f, ";"); i > 5 {
			mime = f[5:i]
		}
		ok := false
		for _, a := range accept {
			if a == mime {
				ok = true
				break
			}
		}
		if !ok {
			return fmt.Errorf("%s类型 %q 不被该工作流支持（支持: %s）", what, mime, strings.Join(accept, ", "))
		}
	}
	return nil
}
