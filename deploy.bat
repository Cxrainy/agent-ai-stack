@echo off
rem ============================================================
rem  AI Dev Console -- Deploy / Ops Script
rem ============================================================
rem  Usage:
rem    deploy.bat              Smart deploy (fast if running, full rebuild otherwise)
rem    deploy.bat fast         Force fast hot-reload (requires running container)
rem    deploy.bat rebuild      Force full rebuild (pulls @latest CLI versions)
rem    deploy.bat up           Just docker compose up -d (no build)
rem    deploy.bat down         Stop and remove containers
rem    deploy.bat restart      Restart dashboard + ttyd inside ai-stack
rem    deploy.bat status       Show container status
rem    deploy.bat logs [svc]   Tail logs (default: ai-stack)
rem    deploy.bat shell        Open bash inside ai-stack
rem    deploy.bat help         Show this help
rem ============================================================
setlocal EnableDelayedExpansion
cd /d "%~dp0"

set "CMD=%~1"
if /I "%CMD%"=="-r"      set "CMD=rebuild"
if /I "%CMD%"=="--help"  set "CMD=help"
if /I "%CMD%"=="-h"      set "CMD=help"
if /I "%CMD%"=="/?"      set "CMD=help"

if /I "%CMD%"==""        goto :smart
if /I "%CMD%"=="fast"    goto :fast
if /I "%CMD%"=="rebuild" goto :rebuild
if /I "%CMD%"=="up"      goto :up
if /I "%CMD%"=="down"    goto :down
if /I "%CMD%"=="restart" goto :restart
if /I "%CMD%"=="status"  goto :status
if /I "%CMD%"=="logs"    goto :logs
if /I "%CMD%"=="shell"   goto :shell
if /I "%CMD%"=="help"    goto :help

echo Unknown command: %CMD%
echo.
goto :help

rem ------------------------------------------------------------
:smart
call :banner "Smart Deploy"
call :is_running
if "%RUNNING%"=="1" (
    echo Container is running -- using FAST MODE
    goto :fast
) else (
    echo Container not running -- using FULL REBUILD
    goto :rebuild
)

rem ------------------------------------------------------------
:fast
call :banner "Fast Hot-Reload"
call :is_running
if not "%RUNNING%"=="1" (
    echo ERROR: ai-stack container is not running. Use deploy.bat rebuild first.
    pause
    exit /b 1
)

echo [1/4] Hot-copying updated files into container...
docker cp dashboard\index.html          ai-stack:/app/dashboard/index.html || goto :fail
docker cp dashboard\server.js           ai-stack:/app/dashboard/server.js  || goto :fail
docker cp entrypoint.sh                 ai-stack:/app/entrypoint.sh        || goto :fail
docker cp dashboard\patch-cli-ccswitch.sh ai-stack:/tmp/patch-cli-ccswitch.sh  || goto :fail

echo [2/4] Re-applying CLI to CC Switch proxy wiring...
docker exec ai-stack sh /tmp/patch-cli-ccswitch.sh >nul 2>&1

echo [3/4] Restarting ttyd (new cwd = /home/node/workspace)...
docker exec ai-stack sh -c "mkdir -p /home/node/workspace && chmod 777 /home/node/workspace; ln -sfn /home/node/workspace /workspace 2>/dev/null; pkill -f ttyd 2>/dev/null; sleep 1; (cd /home/node/workspace && ttyd -p 7681 -W bash -c 'cd /home/node/workspace && exec bash --login' >/app/logs/ttyd.log 2>&1 &)"

echo [4/4] Restarting dashboard process...
docker exec ai-stack sh -c "pkill -f 'node server.js' 2>/dev/null; sleep 1; (cd /app/dashboard && node server.js >/app/logs/dashboard.log 2>&1 &)"

timeout /t 3 /nobreak >nul
goto :done

rem ------------------------------------------------------------
:rebuild
call :banner "Full Rebuild"
call :make_cache_bust
echo CACHE_BUST=%CACHE_BUST%
echo.

echo [1/4] Stopping old containers...
docker compose down
if %errorlevel% neq 0 goto :fail

echo [2/4] Rebuilding image (pulling latest CLI versions)...
set "DOCKER_BUILDKIT=1"
docker compose build --pull --build-arg CACHE_BUST=%CACHE_BUST%
if %errorlevel% neq 0 goto :fail

echo [3/4] Starting containers...
docker compose up -d
if %errorlevel% neq 0 goto :fail

echo [4/4] Waiting 15s for services to come up...
timeout /t 15 /nobreak >nul
goto :done

rem ------------------------------------------------------------
:up
call :banner "Start Containers"
docker compose up -d
if %errorlevel% neq 0 goto :fail
timeout /t 5 /nobreak >nul
goto :done

rem ------------------------------------------------------------
:down
call :banner "Stop Containers"
docker compose down
goto :end

rem ------------------------------------------------------------
:restart
call :banner "Restart In-Container Services"
call :is_running
if not "%RUNNING%"=="1" (
    echo ERROR: ai-stack is not running.
    pause
    exit /b 1
)
echo Restarting dashboard + ttyd + CC Switch proxy...
docker exec ai-stack sh -c "pkill -f 'node server.js' 2>/dev/null; pkill -f ttyd 2>/dev/null; sleep 2; sh /app/entrypoint.sh >/app/logs/entrypoint-restart.log 2>&1 &"
timeout /t 5 /nobreak >nul
goto :done

rem ------------------------------------------------------------
:status
call :banner "Container Status"
docker compose ps
echo.
echo Port bindings:
echo   Dashboard:    http://localhost:8080
echo   OpenClaw:     http://localhost:18789
echo   CC Switch:    http://localhost:15721
echo   Terminal:     http://localhost:7681
echo   FileBrowser:  http://localhost:8082
echo   n8n:          http://localhost:5678
goto :end

rem ------------------------------------------------------------
:logs
set "SVC=%~2"
if "%SVC%"=="" set "SVC=ai-stack"
call :banner "Tail Logs: %SVC%"
docker logs -f --tail 100 %SVC%
goto :end

rem ------------------------------------------------------------
:shell
call :banner "Shell in ai-stack"
docker exec -it ai-stack bash --login
goto :end

rem ------------------------------------------------------------
:help
echo.
echo  AI Dev Console -- deploy.bat
echo.
echo  Usage:
echo    deploy.bat              Smart deploy (fast if running, full rebuild otherwise)
echo    deploy.bat fast         Force fast hot-reload
echo    deploy.bat rebuild      Force full rebuild (pulls @latest CLI versions)
echo    deploy.bat up           Just docker compose up -d
echo    deploy.bat down         Stop and remove containers
echo    deploy.bat restart      Restart dashboard/ttyd/CC Switch proxy inside ai-stack
echo    deploy.bat status       Show container status + port map
echo    deploy.bat logs [svc]   Tail logs (default: ai-stack)
echo    deploy.bat shell        Open bash inside ai-stack
echo    deploy.bat help         Show this help
echo.
goto :end

rem ------------------------------------------------------------
:done
echo.
call :banner "Deployment Complete"
docker compose ps
echo.
echo   Dashboard:    http://localhost:8080
echo   OpenClaw:     http://localhost:18789
echo   CC Switch:    http://localhost:15721
echo   Terminal:     http://localhost:7681
echo   FileBrowser:  http://localhost:8082
echo   n8n:          http://localhost:5678
echo.
start http://localhost:8080
goto :end

rem ------------------------------------------------------------
:fail
echo.
echo  ##############################################
echo  #  ERROR: Command failed (exit %errorlevel%).
echo  ##############################################
pause
exit /b 1

rem ------------------------------------------------------------
:end
endlocal
exit /b 0

rem ============================================================
rem  Subroutines
rem ============================================================

:banner
echo.
echo  =========================================
echo   AI Dev Console  --  %~1
echo  =========================================
echo.
exit /b 0

:is_running
set "RUNNING=0"
for /f "delims=" %%R in ('docker inspect ai-stack --format "{{.State.Running}}" 2^>nul') do (
    if /I "%%R"=="true" set "RUNNING=1"
)
exit /b 0

:make_cache_bust
set "CACHE_BUST="
for /f "tokens=2 delims==" %%I in ('wmic os get localdatetime /value 2^>nul ^| find "="') do set "CACHE_BUST=%%I"
if not defined CACHE_BUST (
    for /f %%I in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMddHHmmss" 2^>nul') do set "CACHE_BUST=%%I"
)
if not defined CACHE_BUST set "CACHE_BUST=20260424000000"
exit /b 0
