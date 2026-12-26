@echo off
chcp 65001 >nul
title ST-LagFix Bug Hunter - San Bug Thuc Te Tren SillyTavern
pushd "%~dp0"
if /i not "%ST_LAGFIX_KEEP_QUICKEDIT%"=="1" powershell -NoProfile -NonInteractive -Command "try{$a=[AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName 'Q'),[Reflection.Emit.AssemblyBuilderAccess]::Run).DefineDynamicModule('M').DefineType('K',[Reflection.TypeAttributes]::Public);$f=[Reflection.MethodAttributes]'Public,Static,PinvokeImpl';$cc=[Reflection.CallingConventions]::Standard;$nc=[Runtime.InteropServices.CallingConvention]::Winapi;$cs=[Runtime.InteropServices.CharSet]::Auto;[void]$a.DefinePInvokeMethod('GetStdHandle','kernel32.dll',$f,$cc,[IntPtr],@([int]),$nc,$cs);[void]$a.DefinePInvokeMethod('GetConsoleMode','kernel32.dll',$f,$cc,[bool],@([IntPtr],[uint32].MakeByRefType()),$nc,$cs);[void]$a.DefinePInvokeMethod('SetConsoleMode','kernel32.dll',$f,$cc,[bool],@([IntPtr],[uint32]),$nc,$cs);$t=$a.CreateType();$h=$t::GetStdHandle(-10);[uint32]$m=0;if($t::GetConsoleMode($h,[ref]$m)){[void]$t::SetConsoleMode($h, (($m -band -bnot 64) -bor 128))}}catch{}" >nul 2>&1
if /i not "%ST_LAGFIX_KEEP_QUICKEDIT%"=="1" set "ST_LAGFIX_QUICKEDIT_DISABLED=1"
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
