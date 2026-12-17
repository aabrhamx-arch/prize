@echo off
set "GAME_APP_DIR=%~dp0"
cd /d "%GAME_APP_DIR%"

if not exist ".venv\Scripts\python.exe" py -m venv .venv
if errorlevel 1 goto error

".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto error

".venv\Scripts\python.exe" -m uvicorn app:app --host 127.0.0.1 --port 8000
goto end

:error
echo Could not prepare the Python game server. Check that Python 3.11 or later is installed.
pause

:end
