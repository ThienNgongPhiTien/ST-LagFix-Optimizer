@echo off
chcp 65001 >nul
title ST-LagFix Optimizer - Tac gia: Thien Ngong Phi Tien
pushd "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto :no_node

echo ==============================================================
echo   ST-LagFix Optimizer - Toi uu toan dien SillyTavern
echo   Tac gia: Thiên Ngỗng Phi Tiên
echo ==============================================================
echo [MEO] Tren Windows: dung Start-Fast-Node.bat (Node v26.14.0+, on dinh 100%%)
echo       hoac Start-Bun.bat (mo server/cache hang ngay rat nhanh) deu duoc!
echo Dang khoi dong ST-LagFix Optimizer...
echo Trinh duyet se tu dong mo trong giay lat. Khong dong cua so nay khi dang dung.
echo.
node app.mjs %*
if errorlevel 1 goto :run_error
popd
exit /b 0

:no_node
echo ==============================================================
echo [LOI] Khong tim thay Node.js tren may tinh nay!
echo SillyTavern va cong cu nay can Node.js - khuyen nghi ban 24/26 LTS.
echo Tai Node.js tai: https://nodejs.org/
echo ==============================================================
pause
popd
exit /b 1

:run_error
echo.
echo Cong cu da dung voi ma loi. Hay kiem tra file log trong thu muc logs.
pause
popd
exit /b 1
