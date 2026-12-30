# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'operadores-fm')
$ErrorActionPreference = 'Stop'
$src = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$workspace = (Resolve-Path (Join-Path $src '../../..')).Path
$output = Join-Path $src ("build/polyphony-experiments/" + $ExperimentName)
if (Test-Path -LiteralPath $output) { throw "Experiment already exists: $output" }
New-Item -ItemType Directory -Force -Path $output | Out-Null
Push-Location $src
try {
    git archive --format=tar --output (Join-Path $output 'source.tar') HEAD
    if ($LASTEXITCODE -ne 0) { throw 'git archive failed' }
    tar -xf (Join-Path $output 'source.tar') -C $output
    if ($LASTEXITCODE -ne 0) { throw 'archive extraction failed' }
} finally { Pop-Location }
$fm = Join-Path $output 'firmware/src/lgs_fm6_core.h'
$original = [System.IO.File]::ReadAllText($fm)
$old = '#define FM6_THRESH 1120'
if (-not $original.Contains($old)) { throw 'Source no longer matches experiment assumptions' }
$zig = Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
$wasmopt = Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
foreach ($threshold in @(1120, 4096, 8192, 32768)) {
    [System.IO.File]::WriteAllText($fm, $original.Replace($old, "#define FM6_THRESH $threshold"), [System.Text.UTF8Encoding]::new($false))
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $output 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
    if ($LASTEXITCODE -ne 0) { throw "WASM build failed for threshold $threshold" }
    Copy-Item -LiteralPath (Join-Path $output 'build/sim-site/lgs.wasm') -Destination (Join-Path $output "op-$threshold.wasm")
}
Write-Output "Experimental operator skipping thresholds: $output"
