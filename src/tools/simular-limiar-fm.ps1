# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'limiar-fm')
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
$ui = Join-Path $output 'firmware/src/lgs_ui.h'
$original = [System.IO.File]::ReadAllText($fm)
$uiText = [System.IO.File]::ReadAllText($ui)
$old = 'if (n->op[k].gain_out >= FM6_THRESH)'
if (-not $original.Contains($old) -or -not $uiText.Contains('lgs_short_release = 1u;')) { throw 'Source no longer matches experiment assumptions' }
[System.IO.File]::WriteAllText($ui, $uiText.Replace('lgs_short_release = 1u;', 'lgs_short_release = 0u;'), [System.Text.UTF8Encoding]::new($false))
$zig = Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
$wasmopt = Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
foreach ($threshold in @(1120, 4096, 8192, 32768)) {
    $replacement = "if (n->op[k].gain_out >= (n->down ? FM6_THRESH : ${threshold}))"
    [System.IO.File]::WriteAllText($fm, $original.Replace($old, $replacement), [System.Text.UTF8Encoding]::new($false))
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $output 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
    if ($LASTEXITCODE -ne 0) { throw "WASM build failed for threshold $threshold" }
    Copy-Item -LiteralPath (Join-Path $output 'build/sim-site/lgs.wasm') -Destination (Join-Path $output "limiar-$threshold.wasm")
}
Write-Output "Experimental carrier thresholds: $output"
