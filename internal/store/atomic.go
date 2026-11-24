package store

import "os"

// WriteFileAtomic 原子写文件：先写同名 .tmp 再替换目标。
// 直接 os.WriteFile 覆盖原文件时，写一半崩溃/断电会留下截断的 JSON，
// 临时文件方案保证目标文件要么是完整的旧内容、要么是完整的新内容。
// Go 的 os.Rename 在 Windows 上等价于 MoveFileEx(REPLACE_EXISTING)，可直接替换已存在文件。
func WriteFileAtomic(path string, data []byte, perm os.FileMode) error {
	tmp := path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, perm)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		// 目标被杀软/其他进程锁定时 rename 失败，清理残留 .tmp 避免下次写入复用陈旧文件
		os.Remove(tmp)
		return err
	}
	return nil
}
