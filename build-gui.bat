@echo off
rem 构建 GUI（-H windowsgui：运行时不附带控制台窗口）
go build -ldflags "-H windowsgui" -o h3api-gui.exe ./cmd/h3api-gui
