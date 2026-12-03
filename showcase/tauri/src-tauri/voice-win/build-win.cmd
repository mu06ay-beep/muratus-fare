@echo off
rem Muratus Fare: builds jarvis-voice with whisper.cpp (Vulkan) on Windows. MSBuild's file tracker breaks on whisper.cpp's
rem deep Vulkan shader folders (260-character paths), so CMake uses Ninja inside the MSVC environment.
rem Needs: VS Build Tools 2022 (C++), CMake, LLVM (libclang) and the Vulkan SDK.  Usage: build-win.cmd <target-dir>
setlocal
set "VS=C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools"
call "%VS%\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
set "PATH=%VS%\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;%PATH%"
for /d %%d in ("%LOCALAPPDATA%\Microsoft\WinGet\Packages\Kitware.CMake_*") do for /d %%e in ("%%d\cmake-*") do set "PATH=%%e\bin;%PATH%"
if not defined LIBCLANG_PATH set "LIBCLANG_PATH=C:\Program Files\LLVM\bin"
if not defined VULKAN_SDK for /d %%d in ("C:\VulkanSDK\*") do set "VULKAN_SDK=%%d"
set "PATH=%VULKAN_SDK%\Bin;%USERPROFILE%\.cargo\bin;%PATH%"
set "CMAKE_GENERATOR=Ninja"
set "CARGO_TARGET_DIR=%~1"
if not defined CARGO_TARGET_DIR set "CARGO_TARGET_DIR=C:\mfb\voice"
cargo build --release --locked --manifest-path "%~dp0Cargo.toml" --target x86_64-pc-windows-msvc
