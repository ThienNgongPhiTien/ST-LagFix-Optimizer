@echo off
chcp 65001 >nul
title ST-LagFix Bug Hunter - San Bug Thuc Te Tren SillyTavern
pushd "%~dp0"
if /i not "%ST_LAGFIX_KEEP_QUICKEDIT%"=="1" powershell -NoProfile -NonInteractive -Command "try{$a=[AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName 'Q'),[Reflection.Emit.AssemblyBuilderAccess]::Run).DefineDynamicModule('M').DefineType('K',[Reflection.TypeAttributes]::Public);$f=[Reflection.MethodAttributes]'Public,Static,PinvokeImpl';$cc=[Reflection.CallingConventions]::Standard;$nc=[Runtime.InteropServices.CallingConvention]::Winapi;$cs=[Runtime.InteropServices.CharSet]::Auto;$ps=[Reflection.MethodImplAttributes]::PreserveSig;$m1=$a.DefinePInvokeMethod('GetStdHandle','kernel32.dll',$f,$cc,[IntPtr],[type[]]@([int]),$nc,$cs);$m1.SetImplementationFlags($m1.GetMethodImplementationFlags() -bor $ps);$m2=$a.DefinePInvokeMethod('GetConsoleMode','kernel32.dll',$f,$cc,[bool],[type[]]@([IntPtr],[uint32].MakeByRefType()),$nc,$cs);$m2.SetImplementationFlags($m2.GetMethodImplementationFlags() -bor $ps);$m3=$a.DefinePInvokeMethod('SetConsoleMode','kernel32.dll',$f,$cc,[bool],[type[]]@([IntPtr],[uint32]),$nc,$cs);$m3.SetImplementationFlags($m3.GetMethodImplementationFlags() -bor $ps);$t=$a.CreateType();$h=$t::GetStdHandle(-10);[uint32]$m=0;if($t::GetConsoleMode($h,[ref]$m)){[void]$t::SetConsoleMode($h,[uint32](($m -band -bnot 64) -bor 128))}}catch{}" >nul 2>&1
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
