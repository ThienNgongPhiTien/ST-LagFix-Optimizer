@echo off
chcp 65001 >nul
title ST-LagFix Optimizer - Tac gia: Thien Ngong Phi Tien
pushd "%~dp0"
if /i not "%ST_LAGFIX_KEEP_QUICKEDIT%"=="1" powershell -NoProfile -NonInteractive -Command "try{$a=[AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName 'Q'),[Reflection.Emit.AssemblyBuilderAccess]::Run).DefineDynamicModule('M').DefineType('K',[Reflection.TypeAttributes]::Public);$f=[Reflection.MethodAttributes]'Public,Static,PinvokeImpl';$cc=[Reflection.CallingConventions]::Standard;$nc=[Runtime.InteropServices.CallingConvention]::Winapi;$cs=[Runtime.InteropServices.CharSet]::Auto;$ps=[Reflection.MethodImplAttributes]::PreserveSig;$m1=$a.DefinePInvokeMethod('GetStdHandle','kernel32.dll',$f,$cc,[IntPtr],[type[]]@([int]),$nc,$cs);$m1.SetImplementationFlags($m1.GetMethodImplementationFlags() -bor $ps);$m2=$a.DefinePInvokeMethod('GetConsoleMode','kernel32.dll',$f,$cc,[bool],[type[]]@([IntPtr],[uint32].MakeByRefType()),$nc,$cs);$m2.SetImplementationFlags($m2.GetMethodImplementationFlags() -bor $ps);$m3=$a.DefinePInvokeMethod('SetConsoleMode','kernel32.dll',$f,$cc,[bool],[type[]]@([IntPtr],[uint32]),$nc,$cs);$m3.SetImplementationFlags($m3.GetMethodImplementationFlags() -bor $ps);$t=$a.CreateType();$h=$t::GetStdHandle(-10);[uint32]$m=0;if($t::GetConsoleMode($h,[ref]$m)){[void]$t::SetConsoleMode($h,[uint32](($m -band -bnot 64) -bor 128))}}catch{}" >nul 2>&1

where node >nul 2>nul
if errorlevel 1 goto :no_node

node -e "const m=parseInt(String(process.versions.node||'').split('.')[0],10)||0;process.exit(m>=26?0:1)"
if errorlevel 1 goto :node_too_old

echo ==============================================================
echo   ST-LagFix Optimizer - Toi uu toan dien SillyTavern
echo   Tac gia: Thiên Ngỗng Phi Tiên
echo ==============================================================
echo [MEO] Tren Windows: dung Start-Fast-Node.bat (Node ^>= 26.0.0, khuyen ^>= 26.15.1)
echo       hoac Start-Bun.bat (mo server/cache hang ngay rat nhanh) deu duoc!
echo Dang khoi dong ST-LagFix Optimizer...
echo Trinh duyet se tu dong mo trong giay lat. Khong dong cua so nay khi dang dung.
echo.
node app.mjs %*
if errorlevel 1 goto :run_error
popd
exit /b 0

:node_too_old
for /f "delims=" %%v in ('node -v 2^>nul') do set "NODE_CUR_VER=%%v"
echo ==============================================================
echo [LOI] ST-LagFix Optimizer v14 yeu cau Node.js ^>= 26.0.0 (hien tai: %NODE_CUR_VER%)!
echo   - Windows / macOS: Tai Node.js 26 LTS (^>= 26.15.1) tai https://nodejs.org/
echo   - Android Termux:  pkg upgrade nodejs-lts
echo   - Neu can giu Node 22/24 cu, hay o lai ST-LagFix Optimizer v13.1.1.
echo ==============================================================
pause
popd
exit /b 1

:no_node
echo ==============================================================
echo [LOI] Khong tim thay Node.js tren may tinh nay!
echo ST-LagFix Optimizer v14 yeu cau Node.js ^>= 26.0.0 (khuyen nghi ^>= 26.15.1).
echo Tai Node.js tai: https://nodejs.org/ (Termux: pkg upgrade nodejs-lts)
echo Neu can giu Node 22/24 cu, hay o lai ban v13.1.1.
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
