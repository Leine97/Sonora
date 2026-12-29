# Run from PowerShell 7 on Windows after building the universal release APK.
param(
    [string]$SigningDirectory = "$env:USERPROFILE\.android\sonora-signing",
    [string]$Apk = "$PSScriptRoot\src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release-unsigned.apk",
    [string]$OutputDirectory = "$PSScriptRoot\src-tauri\target\release\bundle\android"
)
$ErrorActionPreference = 'Stop'
$tools = Join-Path $env:ANDROID_HOME 'build-tools\37.0.0'
$dir = $OutputDirectory
$version = (Get-Content "$PSScriptRoot\package.json" -Raw | ConvertFrom-Json).version
$output = "$dir\Sonora_$($version)_android.apk"
New-Item $dir -ItemType Directory -Force | Out-Null
& "$tools\zipalign.exe" -c -P 16 4 $apk
if ($LASTEXITCODE) { throw 'APK alignment check failed' }
try {
    $password = ConvertTo-SecureString (Get-Content "$SigningDirectory\password.dpapi" -Raw)
    $env:SONORA_SIGN_PASSWORD = [Net.NetworkCredential]::new('', $password).Password
    & "$tools\apksigner.bat" sign --ks "$SigningDirectory\sonora.p12" --ks-pass env:SONORA_SIGN_PASSWORD --ks-key-alias sonora --out $output $apk
    if ($LASTEXITCODE) { throw 'APK signing failed' }
} finally {
    Remove-Item Env:\SONORA_SIGN_PASSWORD -ErrorAction SilentlyContinue
}
& "$tools\apksigner.bat" verify --verbose $output
if ($LASTEXITCODE) { throw 'APK signature verification failed' }
Write-Output $output
