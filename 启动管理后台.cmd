@echo off
setlocal DisableDelayedExpansion
title Shirone Studio
pushd "%~dp0" || goto :folderError
node -e "const [major,minor]=process.versions.node.split('.').map(Number); process.exit(major>22 || (major===22 && minor>=12) ? 0 : 1)" >nul 2>&1
if errorlevel 1 goto :nodeError

where npm.cmd >nul 2>&1
if errorlevel 1 goto :nodeError
node -e "const fs=require('node:fs'),p=require('./package.json');process.exit(Object.keys({...p.dependencies,...p.devDependencies}).every(n=>fs.existsSync('node_modules/'+n+'/package.json')) ? 0 : 1)"
if errorlevel 1 goto :install
if not exist "node_modules\.bin\vite.cmd" goto :install
if not exist "node_modules\.bin\tsc.cmd" goto :install
goto :checkBuild

:install
echo Installing Shirone Studio dependencies...
call npm.cmd ci --include=dev
if errorlevel 1 goto :installError

:checkBuild
if exist "dist\index.html" goto :launch
echo Building Shirone Studio...
call npm.cmd run build
if errorlevel 1 goto :buildError

:launch
echo Starting Shirone Studio ...
echo Keep this window open while editing. Press Ctrl+C to stop.
call npm.cmd start
if errorlevel 1 goto :serverError
popd
exit /b 0

:nodeError
echo Install Node.js 22.12 or later with npm, then try again.
goto :failed
:installError
echo Dependency installation failed. Check your network and the npm log above.
goto :failed
:buildError
echo Build failed. Review the errors above and try again.
goto :failed
:serverError
echo Server failed. Check the configuration in .env, the content folder and port.
:failed
popd
pause
exit /b 1

:folderError
echo Cannot open the Shirone Studio folder.
pause
exit /b 1
