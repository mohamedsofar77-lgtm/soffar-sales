@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Soffar Attendance Agent
:loop
node --use-system-ca --dns-result-order=ipv4first soffar-att-agent.js
echo البرنامج وقف، هيشتغل تاني بعد 10 ثواني...
timeout /t 10 /nobreak >nul
goto loop
