# Run from PowerShell 7 on Windows. The installed Sonora binary is never replaced.
[CmdletBinding()]
param([string]$OutputDirectory = (Join-Path $env:LOCALAPPDATA 'SonoraNative\Windows'))
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$work = Join-Path $env:TEMP 'sonora-native'
$pythonPath = $env:PYTHONPATH
$previousReader = $env:SONORA_READER
Push-Location (Join-Path $PSScriptRoot '..')
try {
    if (!(Test-Path 'src-tauri/target/audio/ffmpeg.exe')) {
        throw 'Build the Windows decoder with scripts/build-audio.sh first.'
    }
    if (!(Test-Path 'node_modules/.bin/vite.cmd')) { npm ci }
    $env:PYTHONPATH = "$work/fontdeps;$pythonPath"
    node native/assets.mjs
    python native/fonts.py
    node native/vite.mjs
    cargo build --locked --manifest-path src-tauri/Cargo.toml --release --example native_reader --features tauri/custom-protocol,native-reader --target-dir src-tauri/target
    $env:SONORA_READER = (Resolve-Path src-tauri/target/release/examples/native_reader.exe).Path
    cargo build --locked --manifest-path native/Cargo.toml --release --features bundled-reader --target-dir "$work/target"
    New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
    Copy-Item "$work/target/release/sonora.exe" $OutputDirectory -Force
    Write-Host "Launch $OutputDirectory\sonora.exe"
} finally {
    $env:SONORA_READER = $previousReader
    $env:PYTHONPATH = $pythonPath
    Pop-Location
}
