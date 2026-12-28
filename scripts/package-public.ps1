param([string]$Compiler="$env:LOCALAPPDATA\Programs\Inno Setup 7\ISCC.exe")
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent $PSScriptRoot
$python=Join-Path $repo '.venv/Scripts/python.exe'
if(-not (Test-Path -LiteralPath $python)){throw 'Build the analyzer first with scripts/build-analyzer.ps1'}
& $python (Join-Path $PSScriptRoot 'package_public.py')
if($LASTEXITCODE){throw 'Public packaging failed'}
$versionHeader=Get-Content -LiteralPath (Join-Path $repo 'src/version.hpp') -Raw
if($versionHeader -notmatch '#define SS_VERSION "([0-9.]+)"'){throw 'Missing version'}
$version=$Matches[1]
$out=Join-Path $repo "dist/release-$version"
& $Compiler /Q "/DVersion=$version" (Join-Path $PSScriptRoot 'full-installer.iss')
if($LASTEXITCODE){throw 'Installer compilation failed'}
$entries=foreach($extension in 'exe','zip'){
    $name="foobar-smartshuffle-full-$version.$extension"
    $digest=(Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $out $name)).Hash.ToLowerInvariant()
    "$digest  $name"
}
Set-Content -LiteralPath (Join-Path $out 'SHA256SUMS.txt') -Value $entries -Encoding ascii
$entries
