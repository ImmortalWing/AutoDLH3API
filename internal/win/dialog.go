// Package win 原生 Windows 对话框与通知（comdlg32/user32），无第三方依赖。
// 当前锁定的 webview_go 版本（v0.0.0-20240831120633）尚无 Dialog API，
// 因此直接调用 GetOpenFileNameW / GetSaveFileNameW。
package win

import (
	"fmt"
	"strings"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

type openFileNameW struct {
	lStructSize       uint32
	hwndOwner         uintptr
	hInstance         uintptr
	lpstrFilter       *uint16
	lpstrCustomFilter *uint16
	nMaxCustFilter    uint32
	nFilterIndex      uint32
	lpstrFile         *uint16
	nMaxFile          uint32
	lpstrFileTitle    *uint16
	nMaxFileTitle     uint32
	lpstrInitialDir   *uint16
	lpstrTitle        *uint16
	flags             uint32
	nFileOffset       uint16
	nFileExtension    uint16
	lpstrDefExt       *uint16
	lCustData         uintptr
	lpfnHook          uintptr
	lpTemplateName    *uint16
	pvReserved        uintptr
	dwReserved        uint32
	flagsEx           uint32
}

var (
	comdlg32                 = syscall.NewLazyDLL("comdlg32.dll")
	procGetOpenFileNameW     = comdlg32.NewProc("GetOpenFileNameW")
	procGetSaveFileNameW     = comdlg32.NewProc("GetSaveFileNameW")
	procCommDlgExtendedError = comdlg32.NewProc("CommDlgExtendedError")
)

const (
	ofnOverwritePrompt = 0x00000002
	ofnNoChangeDir     = 0x00000008
	ofnPathMustExist   = 0x00000800
	ofnFileMustExist   = 0x00001000
	ofnExplorer        = 0x00080000
)

// FileDialog 弹出系统打开/保存文件对话框。
// filter 形如 "JSON 文件|*.json"（| 分隔描述与模式，可多组）；defExt 不带点。
// 用户取消返回 canceled=true（err 为 nil）。
func FileDialog(owner unsafe.Pointer, save bool, title, defName, filter, defExt string) (path string, canceled bool, err error) {
	var filterBuf []uint16
	for _, part := range strings.Split(filter, "|") {
		filterBuf = append(filterBuf, utf16.Encode([]rune(part))...)
		filterBuf = append(filterBuf, 0)
	}
	filterBuf = append(filterBuf, 0)

	fileBuf := make([]uint16, 4096)
	if defName != "" {
		copy(fileBuf, utf16.Encode([]rune(defName)))
	}
	titlePtr, _ := syscall.UTF16PtrFromString(title)
	defExtPtr, _ := syscall.UTF16PtrFromString(defExt)

	ofn := openFileNameW{
		hwndOwner:   uintptr(owner),
		lpstrFilter: &filterBuf[0],
		lpstrFile:   &fileBuf[0],
		nMaxFile:    uint32(len(fileBuf)),
		lpstrTitle:  titlePtr,
		lpstrDefExt: defExtPtr,
		flags:       ofnExplorer | ofnNoChangeDir | ofnPathMustExist,
	}
	ofn.lStructSize = uint32(unsafe.Sizeof(ofn))

	proc := procGetOpenFileNameW
	if save {
		proc = procGetSaveFileNameW
		ofn.flags |= ofnOverwritePrompt
	} else {
		ofn.flags |= ofnFileMustExist
	}

	r, _, _ := proc.Call(uintptr(unsafe.Pointer(&ofn)))
	if r == 0 {
		code, _, _ := procCommDlgExtendedError.Call()
		if code == 0 {
			return "", true, nil // 用户取消
		}
		return "", false, fmt.Errorf("系统对话框错误 (0x%x)", code)
	}
	return syscall.UTF16ToString(fileBuf), false, nil
}
