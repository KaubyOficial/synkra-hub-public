@echo off
REM Synkra Hub — start de um comando (sync-watch + write-back API + Vite)
cd /d "%~dp0"
if not exist node_modules (
  echo Instalando dependencias...
  call npm install
)
start "" http://localhost:5273
call npm run hub
