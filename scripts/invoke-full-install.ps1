param([Parameter(Mandatory)][string]$Target,[Parameter(Mandatory)][string]$LogPath)
$ErrorActionPreference = 'Stop'
$env:Path = (Join-Path $PSScriptRoot 'python') + ';' + $env:Path
$env:PYTHONHOME = Join-Path $PSScriptRoot 'python'
$env:PYTHONPATH = ''
$env:PYTHONNOUSERSITE = '1'
$env:PYTHONDONTWRITEBYTECODE = '1'
try {
    & (Join-Path $PSScriptRoot 'scripts/install-public.ps1') -FoobarRoot $Target -Edition full -NoLaunch *> $LogPath
    exit 0
} catch {
    $_ | Out-File -LiteralPath $LogPath -Append
    exit 1
}
