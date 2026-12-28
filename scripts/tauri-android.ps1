# Builds the Tauri app for the servers on this computer and opens it in an emulator. Never on a phone: it would replace the real app.
#   npm.cmd run tauri:android
#   npm.cmd run tauri:android -- -SkipBuild            opens the last build again
#   npm.cmd run tauri:android -- -Avd Pixel_8          another emulator
param([string]$Avd = 'Medium_Phone_API_36.0', [switch]$SkipBuild)

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)

function Assert-Done([string]$What) { if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)" } }

$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$env:ANDROID_HOME = $sdk
$env:NDK_HOME = (Get-ChildItem "$sdk\ndk" -Directory | Sort-Object { [version]$_.Name } | Select-Object -Last 1).FullName
$jdk = Get-ChildItem 'C:\Program Files\Eclipse Adoptium' -Directory -Filter 'jdk-17*' -ErrorAction SilentlyContinue | Select-Object -Last 1
$env:JAVA_HOME = if ($jdk) { $jdk.FullName } else { 'C:\Program Files\Android\Android Studio\jbr' }
if (-not $env:CARGO_BUILD_JOBS) { $env:CARGO_BUILD_JOBS = '2' } # more can fill the memory

$adb = "$sdk\platform-tools\adb.exe"
$apk = 'src-tauri\gen\android\app\build\outputs\apk\universal\debug\app-universal-debug.apk'
$manifest = "$PWD\src-tauri\gen\android\app\src\main\AndroidManifest.xml"

if (-not $SkipBuild) {
    # The build writes the local bluvy:// link there: the one in git is for the real app.
    $before = [IO.File]::ReadAllBytes($manifest)
    try {
        # Its build writes bluvy:// in the manifest, put back below: without this, cargo skips it the next time.
        cargo clean --manifest-path src-tauri/Cargo.toml --target x86_64-linux-android -p tauri-plugin-deep-link
        Assert-Done 'The cleaning'
        npx.cmd tauri android build --debug --apk --target x86_64 --config src-tauri/tauri.local.conf.json --config src-tauri/tauri.local.android.conf.json
        Assert-Done 'The build'
    } finally {
        [IO.File]::WriteAllBytes($manifest, $before)
    }
}

function Get-Device { & $adb devices | Select-String '^(emulator-\d+)\s+device$' | ForEach-Object { $_.Matches[0].Groups[1].Value } | Select-Object -First 1 }

& $adb start-server
$device = Get-Device
if (-not $device) {
    Write-Host "Starting $Avd..."
    Start-Process "$sdk\emulator\emulator.exe" -ArgumentList '-avd', $Avd
}
$limit = (Get-Date).AddMinutes(5)
while (-not $device -or "$(& $adb -s $device shell getprop sys.boot_completed)".Trim() -ne '1') {
    if ((Get-Date) -gt $limit) { throw 'The emulator did not start within 5 minutes' }
    Start-Sleep 3
    $device = Get-Device
}

# The site and the realtime server of this computer, at the same addresses in the emulator.
foreach ($port in 8018, 3018) { & $adb -s $device reverse "tcp:$port" "tcp:$port"; Assert-Done "Port $port" }
& $adb -s $device install -r $apk
Assert-Done 'The installation'
if (-not (& $adb -s $device shell dumpsys package bluvy.application.official | Select-String 'Scheme: "bluvy"')) { throw 'The app does not open bluvy:// links: signing in could not return to it.' }
& $adb -s $device shell am start -n bluvy.application.official/.MainActivity
Assert-Done 'Opening the app'
Write-Host "Bluvy Messenger is open on $device. Its console: edge://inspect"
