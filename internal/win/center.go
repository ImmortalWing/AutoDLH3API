// 窗口位置：启动时把主窗口移动到主显示器工作区中央（user32 SetWindowPos）
package win

import (
	"unsafe"
)

type rect struct {
	left, top, right, bottom int32
}

var (
	procGetWindowRect        = user32.NewProc("GetWindowRect")
	procSystemParametersInfo = user32.NewProc("SystemParametersInfoW")
	procSetWindowPos         = user32.NewProc("SetWindowPos")
)

const (
	spiGetWorkArea = 0x0030
	swpNoSize      = 0x0001 // 只改位置，尺寸仍由 webview SetSize 决定
	swpNoMove      = 0x0002 // 只改大小
	swpNoZOrder    = 0x0004
	swpNoActivate  = 0x0010 // 居中/调尺寸不是抢焦点
)

// workArea 返回主显示器工作区（屏幕去掉任务栏；本进程坐标系）
func workArea() (rect, bool) {
	var wa rect
	if r, _, _ := procSystemParametersInfo.Call(spiGetWorkArea, 0, uintptr(unsafe.Pointer(&wa)), 0); r == 0 {
		return rect{}, false
	}
	return wa, true
}

// CenterWindow 把窗口移到主显示器工作区（不含任务栏）的中央；hwnd 为 webview 的窗口句柄
func CenterWindow(hwnd unsafe.Pointer) {
	if hwnd == nil {
		return
	}
	var wr rect
	if r, _, _ := procGetWindowRect.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&wr))); r == 0 {
		return
	}
	wa, ok := workArea()
	if !ok {
		return
	}
	ww, wh := wr.right-wr.left, wr.bottom-wr.top
	x := wa.left + (wa.right-wa.left-ww)/2
	y := wa.top + (wa.bottom-wa.top-wh)/2
	// 窗口比工作区还大时至少保证左上角在屏幕内（标题栏不飞出屏幕）
	if x < wa.left {
		x = wa.left
	}
	if y < wa.top {
		y = wa.top
	}
	procSetWindowPos.Call(uintptr(hwnd), 0, uintptr(x), uintptr(y), 0, 0, swpNoSize|swpNoZOrder|swpNoActivate)
}

var procIsZoomed = user32.NewProc("IsZoomed")

// WindowSize 量窗口尺寸用于下次启动恢复。
// 进程是 DPI 不感知的，本进程内的 Win32 坐标都被系统虚拟化成逻辑像素——
// 这里量出的尺寸与 SetWindowSize/SetSize 的入参同单位，往返一致，不需要任何 DPI 换算。
// 最大化时 ok=false（不记录最大化尺寸，保留上次窗口化尺寸）
func WindowSize(hwnd unsafe.Pointer) (w, h int, ok bool) {
	if hwnd == nil {
		return 0, 0, false
	}
	if r, _, _ := procIsZoomed.Call(uintptr(hwnd)); r != 0 {
		return 0, 0, false
	}
	var wr rect
	if r, _, _ := procGetWindowRect.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&wr))); r == 0 {
		return 0, 0, false
	}
	return int(wr.right - wr.left), int(wr.bottom - wr.top), true
}

// SetWindowSize 只改窗口大小（不改位置、不抢焦点），单位与 WindowSize 一致；
// 超过工作区的尺寸收敛到工作区（比如从大屏换到小屏后恢复）
func SetWindowSize(hwnd unsafe.Pointer, w, h int) {
	if hwnd == nil || w <= 0 || h <= 0 {
		return
	}
	if wa, ok := workArea(); ok {
		if aw := int(wa.right - wa.left); w > aw {
			w = aw
		}
		if ah := int(wa.bottom - wa.top); h > ah {
			h = ah
		}
	}
	procSetWindowPos.Call(uintptr(hwnd), 0, 0, 0, uintptr(w), uintptr(h), swpNoMove|swpNoZOrder|swpNoActivate)
}
