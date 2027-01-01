param([Parameter(Mandatory)][ValidateSet("windows", "android")][string]$Platform)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
$prior = $env:RUSTFLAGS
try {
    if ("$HOME$PWD" -match '\s') {
        throw 'Use build and profile paths without spaces for RUSTFLAGS path remapping.'
    }
    $env:RUSTFLAGS = "$prior --remap-path-prefix=$HOME=/build/home --remap-path-prefix=$PWD=/build/sonora".Trim()
    if ($Platform -eq 'android') {
        npx tauri android build --ci --apk --target aarch64 armv7 i686 x86_64
    } else {
        ./native/build.ps1 -OutputDirectory (Join-Path $PWD 'src-tauri/target/release')
        npx tauri bundle --bundles nsis
    }
    if ($LASTEXITCODE) { throw "Sonora build failed ($LASTEXITCODE)" }
} finally {
    $env:RUSTFLAGS = $prior
    Pop-Location
}
