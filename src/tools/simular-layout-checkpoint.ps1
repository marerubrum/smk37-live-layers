# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'layout-checkpoint')
$ErrorActionPreference = 'Stop'
$src = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$workspace = (Resolve-Path (Join-Path $src '../../..')).Path
$archive = Join-Path $workspace 'ferramentas_smk/jieli-linux-toolchains-20260730.1.tar.xz'
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne 'A1545CDDBC451A06BAC43EB5CD96D831470C42A97C5C0B1F98879A20FC7647BD') { throw 'Toolchain archive hash mismatch' }
$out = Join-Path $src ('build/polyphony-experiments/' + $ExperimentName)
if (Test-Path -LiteralPath $out) { throw "Experiment already exists: $out" }
New-Item -ItemType Directory -Force -Path $out | Out-Null
Push-Location $src
try {
    git archive --format=tar --output (Join-Path $out 'source.tar') HEAD
    if ($LASTEXITCODE -ne 0) { throw 'git archive failed' }
    tar -xf (Join-Path $out 'source.tar') -C $out
    if ($LASTEXITCODE -ne 0) { throw 'archive extraction failed' }
} finally { Pop-Location }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'provar-layout-checkpoint.c') -Destination (Join-Path $out 'tools/provar-layout-checkpoint.c')
$script = [System.IO.File]::ReadAllText((Join-Path $PSScriptRoot 'avaliar-layout-checkpoint.sh')).Replace("`r`n", "`n")
[System.IO.File]::WriteAllText((Join-Path $out 'tools/avaliar-layout-checkpoint.sh'), $script, [System.Text.UTF8Encoding]::new($false))
Write-Output "Compile-only checkpoint layout source: $out"
