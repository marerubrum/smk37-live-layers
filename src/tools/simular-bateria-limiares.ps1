# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'bateria-limiares', [switch]$RngProbe)
$ErrorActionPreference = 'Stop'
$src = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$workspace = (Resolve-Path (Join-Path $src '../../..')).Path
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
$core = Join-Path $out 'firmware/src/obv_drumx_core.h'
$original = [System.IO.File]::ReadAllText($core)
$old = 'if (v->ea < (1 << 19) && v->en < (1 << 19))'
if (-not $original.Contains($old)) { throw 'Drum envelope source no longer matches experiment assumptions' }
if ($RngProbe) {
    $sim = Join-Path $out 'web/sim/sim.c'
    $text = [System.IO.File]::ReadAllText($sim)
    $anchor = 'EXPORT uint32_t sim_vnote('
    if (-not $text.Contains($anchor)) { throw 'Simulator probe source no longer matches experiment assumptions' }
    $probe = 'EXPORT int32_t sim_experimental_drum_rng(uint32_t part, uint32_t lane) { return part < NPART && lane < 8u ? drum_hit[part][lane].core.rng : 0; }' + "`n" + 'EXPORT void sim_experimental_drum_rng_set(uint32_t part, uint32_t lane, int32_t rng) { if (part < NPART && lane < 8u) drum_hit[part][lane].core.rng = rng; }' + "`n" + $anchor
    [System.IO.File]::WriteAllText($sim, $text.Replace($anchor, $probe), [System.Text.UTF8Encoding]::new($false))
}
$zig = Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
$wasmopt = Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
foreach ($shift in @(19, 20, 21)) {
    $new = "if (v->ea < (1 << $shift) && v->en < (1 << $shift))"
    [System.IO.File]::WriteAllText($core, $original.Replace($old, $new), [System.Text.UTF8Encoding]::new($false))
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $out 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
    if ($LASTEXITCODE -ne 0) { throw "WASM build failed for shift $shift" }
    Copy-Item -LiteralPath (Join-Path $out 'build/sim-site/lgs.wasm') -Destination (Join-Path $out "limiar-$shift.wasm")
}
Write-Output "Experimental drum-envelope variants: $out"
