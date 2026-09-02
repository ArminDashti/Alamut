@echo off
call "D:\VSBuildTools\Common7\Tools\VsDevCmd.bat" -arch=amd64
cd /d C:\Users\<user>\GitHub\netvan-api
echo LIB=%LIB%
cargo build -p netvan-api
