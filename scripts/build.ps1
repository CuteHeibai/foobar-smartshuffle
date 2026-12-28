[CmdletBinding()]
param([switch]$TestsOnly,[switch]$Windowless,[switch]$WebFrontendTests)
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent $PSScriptRoot
$vs=& "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if(-not $vs){throw 'Visual Studio C++ tools are required'}
if($TestsOnly){
    $envBat=Join-Path $vs 'VC\Auxiliary\Build\vcvars64.bat'
    Push-Location $repo
    try {
        & cmd.exe /d /c "`"$envBat`" >nul && cl /nologo /std:c++20 /EHsc /MD /O2 /utf-8 /I vendor /I src tests\core_tests.cpp src\core.cpp /Fe:build\core_tests.exe /Fo:build\ && build\core_tests.exe"
        if($LASTEXITCODE){throw "Core tests failed ($LASTEXITCODE)"}
        & cmd.exe /d /c "`"$envBat`" >nul && cl /nologo /std:c++20 /EHsc /MD /O2 /utf-8 /I src tests\wheel_guard_tests.cpp user32.lib /Fe:build\wheel_guard_tests.exe /Fo:build\wheel-guard.obj && build\wheel_guard_tests.exe"
        if($LASTEXITCODE){throw "Wheel guard tests failed ($LASTEXITCODE)"}
        if(-not $Windowless){
            & cmd.exe /d /c "`"$envBat`" >nul && cl /nologo /std:c++20 /EHsc /MD /O2 /utf-8 /I src tests\focus_policy_tests.cpp user32.lib /Fe:build\focus_policy_tests.exe /Fo:build\focus-policy.obj && build\focus_policy_tests.exe"
            if($LASTEXITCODE){throw "Hover focus tests failed ($LASTEXITCODE)"}
        }
        & cmd.exe /d /c "`"$envBat`" >nul && cl /nologo /std:c++20 /EHsc /MD /O2 /utf-8 /I vendor /I src tests\update_tests.cpp /Fe:build\update_tests.exe /Fo:build\update-policy.obj && build\update_tests.exe"
        if($LASTEXITCODE){throw "Update tests failed ($LASTEXITCODE)"}
        & cmd.exe /d /c "`"$envBat`" >nul && cl /nologo /std:c++20 /EHsc /MD /O2 /utf-8 /I vendor /I src tests\personal_store_tests.cpp /Fe:build\personal_store_tests.exe /Fo:build\personal-store-tests.obj && build\personal_store_tests.exe"
        if($LASTEXITCODE){throw "Personal library tests failed ($LASTEXITCODE)"}
        $desktopLyricsArgs=if($Windowless){''}else{' --window'}
        & cmd.exe /d /c "`"$envBat`" >nul && cl /nologo /std:c++20 /EHsc /MD /O2 /utf-8 /DNOMINMAX /I vendor /I src tests\desktop_lyrics_tests.cpp src\desktop_lyrics.cpp user32.lib gdi32.lib gdiplus.lib normaliz.lib /Fe:build\desktop_lyrics_tests.exe /Fo:build\ && build\desktop_lyrics_tests.exe$desktopLyricsArgs"
        if($LASTEXITCODE){throw "Desktop lyrics tests failed ($LASTEXITCODE)"}
        foreach($suite in 'stats_analytics_tests.cpp','tag_cover_tests.cpp','dsp_backup_tests.cpp','mini_player_tests.cpp','hotkeys_tests.cpp','autoplaylist_folder_tests.cpp'){
            $name=[IO.Path]::GetFileNameWithoutExtension($suite)
            $libs=if($name -eq 'dsp_backup_tests'){'bcrypt.lib'}elseif($name -eq 'hotkeys_tests'){'user32.lib'}elseif($name -eq 'autoplaylist_folder_tests'){'ole32.lib'}else{''}
            $suiteArgs=if($Windowless -and $name -eq 'hotkeys_tests'){' --windowless'}else{''}
            & cmd.exe /d /c "`"$envBat`" >nul && cl /nologo /std:c++20 /EHsc /MD /O2 /utf-8 /DNOMINMAX /I vendor /I src tests\$suite $libs /Fe:build\$name.exe /Fo:build\$name.obj && build\$name.exe$suiteArgs"
            if($LASTEXITCODE){throw "$name failed ($LASTEXITCODE)"}
        }
    }finally{Pop-Location}
}else{
    $capture=if($WebFrontendTests){'true'}else{'false'}
    & (Join-Path $vs 'MSBuild\Current\Bin\MSBuild.exe') (Join-Path $repo 'foo_smartshuffle.vcxproj') /m /p:Configuration=Release /p:Platform=x64 /p:PlatformToolset=v143 /p:WindowsTargetPlatformVersion=10.0.22621.0 /p:WebFrontendTests=$capture /v:minimal /nologo
    if($LASTEXITCODE){throw "Native build failed ($LASTEXITCODE)"}
}
