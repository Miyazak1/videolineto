@echo off
chcp 65001 >nul
"E:\DSH\resources\runtime\primary-runtime\dependencies\node\bin\node.exe" "%~dp0scripts\start-silent-manual-check.mjs" --config-ref "E:\CodexData\build\videoline\daily-harness-chat-20261207-01\chat-config.json"
if errorlevel 1 pause
