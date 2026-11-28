@echo off
rem Build GUI exe (-H windowsgui: no console window at runtime)
go build -ldflags "-H windowsgui" -o h3api-gui.exe ./cmd/h3api-gui
