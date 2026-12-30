# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'reverb-taxa')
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
$fx = Join-Path $out 'firmware/src/obv_fx.h'
$engine = Join-Path $out 'firmware/src/obv_engine.h'
$sim = Join-Path $out 'web/sim/sim.c'
$fxOrig = [System.IO.File]::ReadAllText($fx)
$engineOrig = [System.IO.File]::ReadAllText($engine)
$simOrig = [System.IO.File]::ReadAllText($sim)
$rate = '#define REV_DIV 1u'
$release = 'const uint32_t max_frames = FS / 2u, fade_frames = FS * 30u / 1000u;'
$anchor = 'EXPORT uint32_t sim_vnote('
foreach ($pair in @(@($fxOrig,$rate),@($engineOrig,$release),@($simOrig,$anchor))) { if (-not $pair[0].Contains($pair[1])) { throw 'Source no longer matches experiment assumptions' } }
[System.IO.File]::WriteAllText($engine,$engineOrig.Replace($release,'const uint32_t max_frames = FS * 150u / 1000u, fade_frames = FS * 30u / 1000u;'),[System.Text.UTF8Encoding]::new($false))
$probe = 'EXPORT void sim_policy_priority(uint32_t enabled) { lgs_priority_main = enabled != 0u; }' + "`n" + $anchor
[System.IO.File]::WriteAllText($sim,$simOrig.Replace($anchor,$probe),[System.Text.UTF8Encoding]::new($false))
$zig = Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
$wasmopt = Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
foreach ($div in @(1,2)) {
    [System.IO.File]::WriteAllText($fx,$fxOrig.Replace($rate,"#define REV_DIV ${div}u"),[System.Text.UTF8Encoding]::new($false))
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $out 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
    if ($LASTEXITCODE -ne 0) { throw "WASM build failed for REV_DIV $div" }
    Copy-Item -LiteralPath (Join-Path $out 'build/sim-site/lgs.wasm') -Destination (Join-Path $out "reverb-$div.wasm")
}
Write-Output "Experimental reverb rates: $out"
