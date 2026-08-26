// 任务完成提醒：窗口不在前台时闪烁任务栏图标（user32 FlashWindowEx）
package win

import (
	"syscall"
	"unsafe"
)

type flashWInfo struct {
	cbSize    uint32
	hwnd      uintptr
	dwFlags   uint32
	uCount    uint32
	dwTimeout uint32
}

const (
	flashwAll       = 3  // 同时闪烁标题栏与任务栏按钮
	flashwTimerNoFG = 12 // 持续闪烁直到窗口获得焦点
)

var (
	user32                  = syscall.NewLazyDLL("user32.dll")
	procFlashWindowEx       = user32.NewProc("FlashWindowEx")
	procGetForegroundWindow = user32.NewProc("GetForegroundWindow")
)

// FlashWindow 仅当本窗口不是前台窗口时闪烁任务栏图标；hwnd 为 webview 的窗口句柄
func FlashWindow(hwnd unsafe.Pointer) {
	if hwnd == nil {
		return
	}
	fg, _, _ := procGetForegroundWindow.Call()
	if fg == uintptr(hwnd) {
		return
	}
	info := flashWInfo{
		cbSize:  uint32(unsafe.Sizeof(flashWInfo{})),
		hwnd:    uintptr(hwnd),
		dwFlags: flashwAll | flashwTimerNoFG,
		uCount:  5,
	}
	procFlashWindowEx.Call(uintptr(unsafe.Pointer(&info)))
}
