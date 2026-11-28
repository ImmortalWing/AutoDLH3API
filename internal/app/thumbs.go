// 资产缩略图：/assets/thumb/<file> 把 assetsDir 里的原图等比缩放到最长边 thumbMaxPx 的 JPEG，
// 缓存到 assetsDir/thumbs/ 同名 .jpg，后续请求直接命中缓存；生成失败回退原图，前端不留空白
package app

import (
	"fmt"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"golang.org/x/image/draw"
)

const thumbMaxPx = 360

// 缩略图生成串行化：批量首次打开选择弹层时避免同时解码多张原图占满内存
var thumbGenMu sync.Mutex

func thumbHandler(assetsDir string) http.Handler {
	thumbsDir := filepath.Join(assetsDir, "thumbs")
	_ = os.MkdirAll(thumbsDir, 0o755)
	fresh := func(tp string, fi os.FileInfo) bool {
		ti, err := os.Stat(tp)
		return err == nil && !ti.ModTime().Before(fi.ModTime())
	}
	return http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		name := filepath.Base(r.URL.Path)
		src := filepath.Join(assetsDir, name)
		fi, err := os.Stat(src)
		if err != nil || fi.IsDir() {
			http.NotFound(rw, r)
			return
		}
		tp := filepath.Join(thumbsDir, strings.TrimSuffix(name, filepath.Ext(name))+".jpg")
		if fresh(tp, fi) {
			http.ServeFile(rw, r, tp)
			return
		}
		thumbGenMu.Lock()
		defer thumbGenMu.Unlock()
		if fresh(tp, fi) { // 排队期间已被其它请求生成
			http.ServeFile(rw, r, tp)
			return
		}
		if err := genThumb(src, tp); err != nil {
			http.ServeFile(rw, r, src) // 解码不了（如 webp）就回退原图
			return
		}
		http.ServeFile(rw, r, tp)
	})
}

func genThumb(src, dst string) error {
	f, err := os.Open(src)
	if err != nil {
		return err
	}
	defer f.Close()
	img, _, err := image.Decode(f)
	if err != nil {
		return err
	}
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	if w <= 0 || h <= 0 {
		return fmt.Errorf("空图片")
	}
	scale := float64(thumbMaxPx) / float64(max(w, h))
	if scale > 1 {
		scale = 1
	}
	nw, nh := max(1, int(float64(w)*scale+0.5)), max(1, int(float64(h)*scale+0.5))
	// 白底合成：带透明通道的 PNG 转 JPEG 不会出黑底
	out := image.NewRGBA(image.Rect(0, 0, nw, nh))
	draw.Draw(out, out.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	draw.CatmullRom.Scale(out, out.Bounds(), img, b, draw.Over, nil)
	tmp, err := os.CreateTemp(filepath.Dir(dst), ".thumb-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if err := jpeg.Encode(tmp, out, &jpeg.Options{Quality: 82}); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), dst)
}
