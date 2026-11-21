@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在同步到 GitHub...
git add -A
for /f "delims=" %%a in ('wmic os get localdatetime ^| find "."') do set dt=%%a
set stamp=%dt:~0,4%-%dt:~4,2%-%dt:~6,2%_%dt:~8,2%:%dt:~10,2%
git commit -m "sync %stamp%"
git push https://github.com/kush111/liubuliu-miniprogram.git HEAD:main
echo.
echo 同步结束，按任意键关闭。
pause >nul
