@echo off
chcp 65001 >nul
title ST-LagFix Bug Hunter - San Bug Thuc Te Tren SillyTavern
pushd "%~dp0"
if "%~1"=="" goto :WEBUI
if /i "%~1"=="--ui" goto :WEBUI
if /i "%~1"=="--web" goto :WEBUI

echo ========================================================================
echo   ST-LagFix Bug Hunter (CLI) - Dang chay kiem tra loi thuc te...
echo   (An toan: chay tren thu muc --dataRoot cach ly, KHONG dung Save that)
echo ========================================================================
node bug-hunter/run.mjs %*
set "EXIT_CODE=%ERRORLEVEL%"
echo.
if "%EXIT_CODE%"=="0" (
    echo [XONG] Khong phat hien loi nao trong cac kich ban da kiem tra.
) else (
    echo [CANH BAO] Phat hien bug! Hay xem chi tiet [FAIL] o tren.
)
popd
exit /b %EXIT_CODE%

:WEBUI
echo ========================================================================
echo   ST-LagFix Bug Hunter Web UI - Dang mo giao dien tren trinh duyet...
echo   (An toan: chay tren thu muc --dataRoot cach ly, KHONG dung Save that)
echo ========================================================================
node bug-hunter/web-server.mjs
popd
exit /b %ERRORLEVEL%
