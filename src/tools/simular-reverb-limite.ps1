# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'reverb-limite')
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
$fxOrig=[System.IO.File]::ReadAllText($fx);$engineOrig=[System.IO.File]::ReadAllText($engine);$simOrig=[System.IO.File]::ReadAllText($sim)
$release='const uint32_t max_frames = FS / 2u, fade_frames = FS * 30u / 1000u;'
$timer='rev_active = 24u * FS;';$branch='        if (do_rev) {';$left='l += (rv_yl * rm) >> 8;';$right='r += (rv_yr * rm) >> 8;';$anchor='EXPORT uint32_t sim_vnote('
foreach($pair in @(@($engineOrig,$release),@($fxOrig,$timer),@($fxOrig,$branch),@($fxOrig,$left),@($fxOrig,$right),@($simOrig,$anchor))){if(-not $pair[0].Contains($pair[1])){throw 'Source no longer matches experiment assumptions'}}
[System.IO.File]::WriteAllText($engine,$engineOrig.Replace($release,'const uint32_t max_frames = FS * 150u / 1000u, fade_frames = FS * 30u / 1000u;'),[System.Text.UTF8Encoding]::new($false))
$probe='EXPORT uint32_t sim_experimental_reverb_active(void) { return rev_active; }' + "`n" + 'EXPORT void sim_experimental_reverb_parameters(uint32_t size, uint32_t damp, uint32_t pre) { if (size < 128u && damp < 128u && pre < 128u) { fx_g[P_REV_SIZE-P_CHO_RATE] = live_p[0].v[P_REV_SIZE] = (uint8_t)size; fx_g[P_REV_DAMP-P_CHO_RATE] = live_p[0].v[P_REV_DAMP] = (uint8_t)damp; fx_g[P_REV_PRE-P_CHO_RATE] = live_p[0].v[P_REV_PRE] = (uint8_t)pre; } }' + "`n" + $anchor
[System.IO.File]::WriteAllText($sim,$simOrig.Replace($anchor,$probe),[System.Text.UTF8Encoding]::new($false))
$zig=Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe';$wasmopt=Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
foreach($seconds in @(24,2,4,8)){
 $text=$fxOrig
 if($seconds -ne 24){
  $text=$text.Replace($timer,"rev_active = ${seconds}u * FS;")
  $fade='        if (do_rev) { uint32_t rem = rev_active > i ? rev_active - i : 0u; int32_t rg = rem >= FS / 10u ? 32768 : (int32_t)(rem * 32768u / (FS / 10u));'
  $text=$text.Replace($branch,$fade).Replace($left,'l += (int32_t)(((int64_t)((rv_yl * rm) >> 8) * rg) >> 15);').Replace($right,'r += (int32_t)(((int64_t)((rv_yr * rm) >> 8) * rg) >> 15);')
 }
 [System.IO.File]::WriteAllText($fx,$text,[System.Text.UTF8Encoding]::new($false))
 & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $out 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
 if($LASTEXITCODE -ne 0){throw "WASM build failed for timeout $seconds"}
 Copy-Item -LiteralPath (Join-Path $out 'build/sim-site/lgs.wasm') -Destination (Join-Path $out "timeout-$seconds.wasm")
}
Write-Output "Experimental reverb timeouts: $out"
