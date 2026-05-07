@echo off
title Fix Claude Desktop Sessions
echo.
echo ==========================================
echo   Fix Claude Desktop Sessions (v4)
echo   EXDEV workaround — copia .json.tmp a .json
echo ==========================================
echo.
echo Esto cierra Claude Desktop, arregla sesiones,
echo y luego puedes reabrirlo.
echo.
pause
node "C:\Users\luis\fix-claude-sessions.js"
echo.
pause
