@echo off
rem Run this file as administrator once. No key is copied or printed.
"E:\DSH\resources\runtime\primary-runtime\dependencies\node\bin\node.exe" "%~dp0scripts\configure-default-desktop-env.mjs" "E:\CodexData\build\videoline\default-desktop-env-20261208-02"
if errorlevel 1 pause
