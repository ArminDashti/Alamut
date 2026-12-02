@echo off
rem Alamut CLI wrapper (batch, no PowerShell scripts).
setlocal EnableExtensions
set "ROOT=%~dp0"
if not defined ALAMUT_HOME set "DEST=%LOCALAPPDATA%\Alamut"
if defined ALAMUT_HOME set "DEST=%ALAMUT_HOME%"
set "API=%ROOT%target\release\alamut-api.exe"
if not exist "%API%" set "API=%DEST%\alamut-api.exe"
set "CLI=%ROOT%target\release\alamut-cli.exe"
if not exist "%CLI%" set "CLI=%DEST%\alamut-cli.exe"
set "HWMON=%ROOT%tools\alamut-hwmon\bin\Release\net8.0-windows\win-x64"

if "%~1"=="" goto help
if /I "%~1"=="help" goto help
if /I "%~1"=="--help" goto help
if /I "%~1"=="-h" goto help
if /I "%~1"=="status" goto status
if /I "%~1"=="run" goto start
if /I "%~1"=="start" goto start
if /I "%~1"=="stop" goto stop
if /I "%~1"=="restart" goto restart
if /I "%~1"=="install" goto install
if /I "%~1"=="reinstall" goto reinstall
if /I "%~1"=="update" goto update
if /I "%~1"=="rebuild" goto update
if /I "%~1"=="defender" goto defender
if /I "%~1"=="remove" goto remove
if /I "%~1"=="version" goto version
if /I "%~1"=="webui" goto webui
goto cli

:help
echo * ALAMUT CLI - API service + WebUI lifecycle + headless stats
echo.
echo Usage: alamut ^<command^> [args]
echo.
echo Lifecycle:
echo   status            Service state
echo   start ^| run       Start the API service (elevated)
echo   stop              Stop the API service (elevated)
echo   restart           Restart the API service (elevated)
echo   install           Copy binaries + dashboard and install the service (elevated)
echo   reinstall         Stop, replace files, reinstall, start (elevated)
echo   update            Build release binaries + dashboard, then reinstall (elevated)
echo   defender [--remove]  Allow/undo the thermal helper in Defender Controlled Folder Access (elevated)
echo   remove [--purge]  Stop and uninstall; --purge also deletes history (elevated)
echo   version           Print API and CLI versions
echo   webui             Open the dashboard
echo   help              Show this help
echo.
echo Stats (one-shot, add --json for automation):
echo   overview ^| cpu ^| memory ^| disk ^| network ^| os ^| machine ^| live ^| tui
exit /b 0

:status
"%API%" status
exit /b %ERRORLEVEL%

:start
call :need_admin || exit /b 1
"%API%" start
exit /b %ERRORLEVEL%

:stop
call :need_admin || exit /b 1
"%API%" stop
exit /b %ERRORLEVEL%

:restart
call :need_admin || exit /b 1
"%API%" stop
"%API%" start
exit /b %ERRORLEVEL%

:install
call :need_admin || exit /b 1
goto copy_and_install

:reinstall
call :need_admin || exit /b 1
if exist "%DEST%\alamut-api.exe" "%DEST%\alamut-api.exe" stop >nul 2>&1
if exist "%DEST%\alamut-api.exe" "%DEST%\alamut-api.exe" uninstall >nul 2>&1
goto copy_and_install

:copy_and_install
if not exist "%API%" (
 echo Error: alamut-api.exe not built. From the repo root: cargo build --release -p alamut-api -p alamut-cli
 exit /b 1
)
if not exist "%DEST%" mkdir "%DEST%"
echo ==^> Copying binaries to %DEST%
copy /Y "%API%" "%DEST%\alamut-api.exe" >nul || goto copyfail
if exist "%CLI%" copy /Y "%CLI%" "%DEST%\alamut-cli.exe" >nul
if exist "%ROOT%dist\index.html" (
 robocopy "%ROOT%dist" "%DEST%\webui" /MIR /NFL /NDL /NJH /NJS /NP >nul
 if errorlevel 8 goto copyfail
)
if exist "%HWMON%\alamut-hwmon.exe" (
 robocopy "%HWMON%" "%DEST%\alamut-hwmon" /MIR /NFL /NDL /NJH /NJS /NP >nul
 if errorlevel 8 goto copyfail
)
if exist "%ROOT%speedtest" (
 robocopy "%ROOT%speedtest" "%DEST%\speedtest" /MIR /NFL /NDL /NJH /NJS /NP >nul
 if errorlevel 8 goto copyfail
)
echo ==^> Installing the Alamut service
"%DEST%\alamut-api.exe" install || exit /b 1
"%DEST%\alamut-api.exe" start
"%DEST%\alamut-api.exe" status
exit /b %ERRORLEVEL%

:update
call :need_admin || exit /b 1
pushd "%ROOT%"
cargo build --release -p alamut-api -p alamut-cli || goto buildfail
call npm run build || goto buildfail
popd
goto reinstall

:defender
call :need_admin || exit /b 1
set "HELPER=%DEST%\alamut-hwmon\alamut-hwmon.exe"
if not exist "%HELPER%" (
 echo Error: %HELPER% not found. Run: alamut install
 exit /b 4
)
if /I "%~2"=="--remove" (
 powershell -NoProfile -Command "Remove-MpPreference -ControlledFolderAccessAllowedApplications '%HELPER%'"
) else (
 powershell -NoProfile -Command "Add-MpPreference -ControlledFolderAccessAllowedApplications '%HELPER%'"
)
exit /b %ERRORLEVEL%

:remove
call :need_admin || exit /b 1
if exist "%DEST%\alamut-api.exe" "%DEST%\alamut-api.exe" stop >nul 2>&1
if exist "%DEST%\alamut-api.exe" "%DEST%\alamut-api.exe" uninstall
if /I "%~2"=="--purge" (
 choice /C YN /N /M "Delete all Alamut data in %DEST%\data? [Y/N] "
 if not errorlevel 2 (
  if exist "%DEST%\data" rmdir /S /Q "%DEST%\data"
  echo Data deleted.
 )
)
exit /b 0

:version
"%API%" version
if exist "%CLI%" "%CLI%" --version
exit /b 0

:webui
start "" "http://127.0.0.1:28437/"
exit /b 0

:cli
if not exist "%CLI%" (
 echo Error: alamut-cli.exe not found. From the repo root: cargo build --release -p alamut-cli
 exit /b 1
)
"%CLI%" %*
exit /b %ERRORLEVEL%

:need_admin
net session >nul 2>&1
if errorlevel 1 (
 echo Error: this command needs an elevated ^(Administrator^) prompt.
 exit /b 1
)
exit /b 0

:buildfail
popd
exit /b 1

:copyfail
echo Error: copying files failed.
exit /b 1
