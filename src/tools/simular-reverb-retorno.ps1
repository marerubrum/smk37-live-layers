# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'reverb-retorno')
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
$fx=Join-Path $out 'firmware/src/obv_fx.h';$sim=Join-Path $out 'web/sim/sim.c'
$fxOrig=[System.IO.File]::ReadAllText($fx);$simOrig=[System.IO.File]::ReadAllText($sim)
$function='static void fx_process(int32_t *out, const int32_t *cs, const int32_t *ds, const int32_t *rs, uint32_t n)'
$vars='    uint32_t i, do_dly = dly_active != 0, do_rev = rev_active != 0;'
$tick='            rev_tick(rs[i]);';$anchor='EXPORT uint32_t sim_vnote('
foreach($pair in @(@($fxOrig,$function),@($fxOrig,$vars),@($fxOrig,$tick),@($simOrig,$anchor))){if(-not $pair[0].Contains($pair[1])){throw 'Source no longer matches experiment assumptions'}}
$meter='            { int32_t vl = (rv_yl * rm) >> 8, vr = (rv_yr * rm) >> 8; uint32_t al = vl < 0 ? (uint32_t)-vl : (uint32_t)vl, ar = vr < 0 ? (uint32_t)-vr : (uint32_t)vr; if (al > sim_rev_peak) sim_rev_peak = al; if (ar > sim_rev_peak) sim_rev_peak = ar; }'
$fxText=$fxOrig.Replace($function,'static uint32_t sim_rev_peak;' + "`n" + $function).Replace($vars,$vars + ' sim_rev_peak = 0u;').Replace($tick,$tick + "`n" + $meter)
[System.IO.File]::WriteAllText($fx,$fxText,[System.Text.UTF8Encoding]::new($false))
$probe='EXPORT uint32_t sim_experimental_reverb_peak(void) { return sim_rev_peak; }' + "`n" + 'EXPORT uint32_t sim_experimental_reverb_active(void) { return rev_active; }' + "`n" + 'EXPORT void sim_experimental_reverb_stop(void) { rev_active = 0u; }' + "`n" + 'EXPORT void sim_experimental_reverb_parameters(uint32_t size, uint32_t damp, uint32_t pre) { if (size < 128u && damp < 128u && pre < 128u) { fx_g[P_REV_SIZE-P_CHO_RATE] = live_p[0].v[P_REV_SIZE] = (uint8_t)size; fx_g[P_REV_DAMP-P_CHO_RATE] = live_p[0].v[P_REV_DAMP] = (uint8_t)damp; fx_g[P_REV_PRE-P_CHO_RATE] = live_p[0].v[P_REV_PRE] = (uint8_t)pre; } }' + "`n" + $anchor
[System.IO.File]::WriteAllText($sim,$simOrig.Replace($anchor,$probe),[System.Text.UTF8Encoding]::new($false))
$zig=Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe';$wasmopt=Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $out 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
if($LASTEXITCODE -ne 0){throw 'WASM build failed'}
Copy-Item -LiteralPath (Join-Path $out 'build/sim-site/lgs.wasm') -Destination (Join-Path $out 'retorno.wasm')
Write-Output "Experimental wet-return meter: $out"
