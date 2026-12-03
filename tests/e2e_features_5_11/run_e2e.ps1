[CmdletBinding()]
param([ValidateSet('1', '2', '3', '4', 'All')][string]$Tier = 'All')

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$failed = $false
$moduleStats = [System.Collections.Generic.List[object]]::new()

function Invoke-Capture {
    param([scriptblock]$Command)
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $out = @()
    try {
        & $Command 2>&1 | ForEach-Object {
            $line = if ($_ -is [System.Management.Automation.ErrorRecord]) {
                $_.Exception.Message
            } else {
                "$_"
            }
            Write-Host $line
            $out += $line
        }
    } finally {
        $ErrorActionPreference = $prev
    }
    return ,$out
}

function Add-ModuleStat {
    param([string]$Name, [int]$Passed, [int]$Failed)
    $script:moduleStats.Add([PSCustomObject]@{
        Name = $Name
        Passed = $Passed
        Failed = $Failed
    }) | Out-Null
    if ($Failed -gt 0) { $script:failed = $true }
}

$scripts = @(Get-ChildItem -LiteralPath (Join-Path $repo 'theme/verdant') -Recurse -File -Filter '*.js')
$badBom = @($scripts | Where-Object {
    $bytes = [IO.File]::ReadAllBytes($_.FullName)
    $bytes.Length -lt 3 -or $bytes[0] -ne 0xef -or $bytes[1] -ne 0xbb -or $bytes[2] -ne 0xbf
})
if (-not $scripts.Count -or $badBom.Count) {
    Write-Host 'FAIL UTF-8 BOM audit'
    foreach ($script in $badBom) { Write-Host "  $($script.FullName)" }
    Add-ModuleStat -Name 'utf8_bom' -Passed ([Math]::Max(0, $scripts.Count - $badBom.Count)) -Failed ([Math]::Max(1, $badBom.Count))
} else {
    Write-Host "PASS UTF-8 BOM ($($scripts.Count) Verdant scripts)"
    Add-ModuleStat -Name 'utf8_bom' -Passed $scripts.Count -Failed 0
}

$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
    $contractScript = Join-Path $PSScriptRoot 'native_contract.js'
    $contractLines = Invoke-Capture { & $node.Source $contractScript $Tier }
    $contractExit = $LASTEXITCODE
    $cMatch = [regex]::Match(($contractLines -join "`n"), 'CONTRACT SUMMARY (\d+) passed, (\d+) failed')
    if ($cMatch.Success) {
        Add-ModuleStat -Name 'native_contract.js' -Passed ([int]$cMatch.Groups[1].Value) -Failed ([int]$cMatch.Groups[2].Value)
    } else {
        Add-ModuleStat -Name 'native_contract.js' -Passed 0 -Failed 1
    }
    if ($contractExit -ne 0) { $failed = $true }

} else {
    Write-Host 'FAIL Node.js is required for native_contract.js and ui_cases.js'
    Add-ModuleStat -Name 'native_contract.js' -Passed 0 -Failed 1
    Add-ModuleStat -Name 'ui_cases.js' -Passed 0 -Failed 1
}

function Invoke-ThemeCases([string[]]$fixtureArgs) {
    $uiScript = Join-Path $PSScriptRoot 'ui_cases.js'
    $uiLines = Invoke-Capture { & $node.Source $uiScript $Tier @fixtureArgs }
    $uiExit = $LASTEXITCODE
    $uMatch = [regex]::Match(($uiLines -join "`n"), 'THEME SUMMARY (\d+) passed, (\d+) failed')
    if ($uMatch.Success) {
        Add-ModuleStat -Name 'ui_cases.js' -Passed ([int]$uMatch.Groups[1].Value) -Failed ([int]$uMatch.Groups[2].Value)
    } else {
        Add-ModuleStat -Name 'ui_cases.js' -Passed 0 -Failed 1
    }
    if ($uiExit -ne 0) { $script:failed = $true }
}

$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$vs = if (Test-Path -LiteralPath $vswhere) {
    & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
}
if (-not $vs) {
    if ($node) { Invoke-ThemeCases }
    Write-Host 'FAIL native tests require Visual Studio MSVC x64 tools'
    exit 1
}

$vcvars = Join-Path $vs 'VC/Auxiliary/Build/vcvars64.bat'
$modules = @(
    @{ File = 'analytics'; Headers = @('stats_analytics.hpp', 'listening_stats.hpp', 'personal_store.hpp', 'tag_cover_editor.hpp') },
    @{ File = 'tags'; Headers = @('tag_cover_editor.hpp') },
    @{ File = 'dsp'; Headers = @('dsp_panel.hpp') },
    @{ File = 'backup'; Headers = @('backup_manager.hpp', 'personal_store.hpp', 'listening_stats.hpp', 'stats_analytics.hpp', 'tag_cover_editor.hpp') },
    @{ File = 'mini'; Headers = @() }
)

$build = Join-Path $repo 'build/e2e_features_5_11'
if ($Tier -in @('3','All')) {
    $modules += @{ File = 'bridge'; Headers = @('stats_analytics.hpp', 'tag_cover_editor.hpp') }
}

$run = Join-Path $build ([Guid]::NewGuid().ToString('N'))
New-Item -Path $run -ItemType Directory -Force | Out-Null
$batch = Join-Path $run 'compile.cmd'
@'
@echo off
call "%~1" >nul
if errorlevel 1 exit /b 1
cl /nologo /std:c++20 /EHsc /MD /O2 /utf-8 /DNOMINMAX /I "%~2\vendor" /I "%~2\src" /I "%CD%" "%~3" /Fe:"%~4.exe" /Fo:"%~4.obj" user32.lib bcrypt.lib
exit /b %errorlevel%
'@ | Set-Content -LiteralPath $batch -Encoding ascii

Push-Location -LiteralPath $run
try {
    foreach ($module in $modules) {
        $source = Join-Path $PSScriptRoot ($module.File + '.cpp')
        $missing = @($module.Headers | Where-Object {
            -not (Test-Path -LiteralPath (Join-Path $repo "src/$_") -PathType Leaf)
        })
        if ($missing.Count -or -not (Test-Path -LiteralPath $source -PathType Leaf)) {
            $why = if ($missing.Count) { 'missing production headers ' + ($missing -join ', ') }
                else { 'native test binding requires a published SDK-free API' }
            Write-Host "FAIL native $($module.File) ($why)"
            Add-ModuleStat -Name "$($module.File).cpp" -Passed 0 -Failed 1
            $failed = $true
            continue
        }
        $binary = Join-Path $run $module.File
        if ($module.File -in @('bridge','backup')) {
            $action = if ($module.File -eq 'backup') { 'generate-backup' } else { 'generate' }
            & $node.Source (Join-Path $PSScriptRoot 'bridge_fixture.js') $action $run
            if ($LASTEXITCODE -ne 0) { Add-ModuleStat "$($module.File) fixture generation" 0 1; continue }
        }
        & cmd.exe /d /c $batch $vcvars $repo $source $binary
        if ($LASTEXITCODE -ne 0) {
            Write-Host "FAIL native $($module.File) compilation"
            Add-ModuleStat -Name "$($module.File).cpp" -Passed 0 -Failed 1
            $failed = $true
            continue
        }
        $nativeArgs = @($Tier)
        if ($module.File -eq 'backup' -and $Tier -in @('All','3')) { $nativeArgs += '--write-favorite-replay' }
        $nativeLines = Invoke-Capture { & "$binary.exe" @nativeArgs }
        $nativeExit = $LASTEXITCODE
        $nMatch = [regex]::Match(($nativeLines -join "`n"), 'NATIVE SUMMARY (\d+) passed, (\d+) failed')
        if ($nMatch.Success) {
            Add-ModuleStat -Name "$($module.File).cpp" -Passed ([int]$nMatch.Groups[1].Value) -Failed ([int]$nMatch.Groups[2].Value)
        } else {
            Add-ModuleStat -Name "$($module.File).cpp" -Passed 0 -Failed 1
        }
        if ($nativeExit -ne 0) { $failed = $true }
        if ($module.File -eq 'bridge' -and $nativeExit -eq 0) {
            & $node.Source (Join-Path $PSScriptRoot 'bridge_fixture.js') replay $run
            if ($LASTEXITCODE -eq 0) { Add-ModuleStat 'Verdant cover replay' 8 0 }
            else { Add-ModuleStat 'Verdant cover replay' 0 1 }
        }
    }
} finally {
    Pop-Location
    try {
        if ($node -and $Tier -in @('All','3')) { Invoke-ThemeCases @((Join-Path $run 'favorite-restore.json')) }
        elseif ($node) { Invoke-ThemeCases }
    } finally {
        $owned = (Resolve-Path -LiteralPath $run).Path
        if ((Split-Path -Parent $owned) -eq (Resolve-Path -LiteralPath $build).Path -and (Split-Path -Leaf $owned) -match '^[0-9a-f]{32}$') {
            Remove-Item -LiteralPath $owned -Recurse -Force
        }
    }
}

Write-Host ''
Write-Host "=== E2E MODULE SUMMARY (Tier $Tier) ==="
$totalPassed = 0
$totalFailed = 0
foreach ($stat in $moduleStats) {
    Write-Host ("  {0,-20} {1,4} passed, {2,4} failed" -f $stat.Name, $stat.Passed, $stat.Failed)
    if ($stat.Name -ne 'utf8_bom') {
        $totalPassed += $stat.Passed
        $totalFailed += $stat.Failed
    }
}
Write-Host ("E2E SUMMARY (Tier {0}): {1} passed, {2} failed" -f $Tier, $totalPassed, $totalFailed)

if ($failed -or $totalFailed -gt 0) { exit 1 }
exit 0
