@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [遗迹回响] 未检测到 Node.js。
  echo 请先安装 Node.js 20 或更高版本：https://nodejs.org/
  echo.
  pause
  exit /b 1
)

if not exist "dist\index.html" (
  echo.
  echo [遗迹回响] 尚未构建应用，正在安装依赖并构建，请稍候...
  call npm install
  if errorlevel 1 (
    echo [遗迹回响] 依赖安装失败，请检查网络或 npm 配置。
    pause
    exit /b 1
  )
  call npm run build
  if errorlevel 1 (
    echo [遗迹回响] 构建失败，请查看上面的错误。
    pause
    exit /b 1
  )
)

echo.
echo [遗迹回响] 正在启动本地服务并打开浏览器...
echo 如果浏览器没有自动打开，请手动访问 http://127.0.0.1:4173/
echo 保持此窗口开启；按 Ctrl+C 或关闭窗口即可停止提醒服务。
echo.
node server.mjs --open
if errorlevel 1 pause
