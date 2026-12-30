# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'reverb-adaptativo', [ValidateSet(8,32,64,128)][int]$FadeStep = 8, [switch]$OnlyAdaptive, [switch]$RawPeak, [switch]$WakeOnChange)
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
$fx=Join-Path $out 'firmware/src/obv_fx.h';$engine=Join-Path $out 'firmware/src/obv_engine.h';$sim=Join-Path $out 'web/sim/sim.c'
$fxOrig=[System.IO.File]::ReadAllText($fx);$engineOrig=[System.IO.File]::ReadAllText($engine);$simOrig=[System.IO.File]::ReadAllText($sim)
$release='const uint32_t max_frames = FS / 2u, fade_frames = FS * 30u / 1000u;'
$block='static void fx_block(const patch_t *p, uint32_t quarter, uint32_t in)';$timer='    if (rev_mix && (in & 4u)) rev_active = 24u * FS; else if (rev_active > HALF_FRAMES) rev_active -= HALF_FRAMES; else rev_active = 0;'
$vars='    uint32_t i, do_dly = dly_active != 0, do_rev = rev_active != 0;';$tick='            rev_tick(rs[i]);';$left='            l += (rv_yl * rm) >> 8;';$right='            r += (rv_yr * rm) >> 8;';$last='        out[2u * i + 1u] = sat16(r);';$anchor='EXPORT uint32_t sim_vnote('
foreach($pair in @(@($engineOrig,$release),@($fxOrig,$block),@($fxOrig,$timer),@($fxOrig,$vars),@($fxOrig,$tick),@($fxOrig,$left),@($fxOrig,$right),@($fxOrig,$last),@($simOrig,$anchor))){if(-not $pair[0].Contains($pair[1])){throw 'Source no longer matches experiment assumptions'}}
[System.IO.File]::WriteAllText($engine,$engineOrig.Replace($release,'const uint32_t max_frames = FS * 150u / 1000u, fade_frames = FS * 30u / 1000u;'),[System.Text.UTF8Encoding]::new($false))
$decl='static uint32_t sim_rev_input, sim_rev_idle, sim_rev_quiet, sim_rev_peak, sim_rev_gain = 32768u, sim_rev_fading, sim_rev_stops;'
if($WakeOnChange){$decl+=' static uint32_t sim_rev_seen, sim_rev_previous;'}
$decl+="`n" + $block
$probe='EXPORT uint32_t sim_experimental_reverb_active(void) { return rev_active; }' + "`n" + 'EXPORT uint32_t sim_experimental_reverb_stops(void) { return sim_rev_stops; }' + "`n" + 'EXPORT uint32_t sim_experimental_reverb_gain(void) { return sim_rev_gain; }' + "`n" + 'EXPORT void sim_experimental_reverb_return(uint32_t value) { if (value < 128u) fx_g[P_REV_MIX-P_CHO_RATE] = live_p[0].v[P_REV_MIX] = (uint8_t)value; }' + "`n" + 'EXPORT void sim_experimental_reverb_parameters(uint32_t size, uint32_t damp, uint32_t pre) { if (size < 128u && damp < 128u && pre < 128u) { fx_g[P_REV_SIZE-P_CHO_RATE] = live_p[0].v[P_REV_SIZE] = (uint8_t)size; fx_g[P_REV_DAMP-P_CHO_RATE] = live_p[0].v[P_REV_DAMP] = (uint8_t)damp; fx_g[P_REV_PRE-P_CHO_RATE] = live_p[0].v[P_REV_PRE] = (uint8_t)pre; } }' + "`n" + $anchor
$zig=Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe';$wasmopt=Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
$variants=if($OnlyAdaptive){@('adaptativo')}else{@('original','adaptativo')}
foreach($variant in $variants){
 $text=$fxOrig.Replace($block,$decl)
 if($variant -eq 'adaptativo'){
  $control=' sim_rev_input = (in & 4u) != 0u; if (sim_rev_input) { sim_rev_idle = sim_rev_quiet = 0u; sim_rev_fading = 0u; }'
  if($WakeOnChange){$control+=' { uint32_t now = p->v[P_REV_SIZE] | ((uint32_t)p->v[P_REV_DAMP] << 8) | ((uint32_t)p->v[P_REV_PRE] << 16) | ((uint32_t)p->v[P_REV_MIX] << 24); if (sim_rev_seen && now != sim_rev_previous) { if (!rev_active && !sim_rev_gain && sim_rev_stops) rev_active = 24u * FS; sim_rev_idle = sim_rev_quiet = sim_rev_fading = 0u; } sim_rev_previous = now; sim_rev_seen = 1u; }'}
  $text=$text.Replace($timer,$timer + $control)
  $text=$text.Replace($vars,$vars + ' sim_rev_peak = 0u;')
  $meter='            { int32_t vl = (rv_yl * rm) >> 8, vr = (rv_yr * rm) >> 8; uint32_t al = vl < 0 ? (uint32_t)-vl : (uint32_t)vl, ar = vr < 0 ? (uint32_t)-vr : (uint32_t)vr; if (al > sim_rev_peak) sim_rev_peak = al; if (ar > sim_rev_peak) sim_rev_peak = ar; if (sim_rev_fading && sim_rev_gain) sim_rev_gain -= 8u; else if (sim_rev_input && sim_rev_gain < 32768u) sim_rev_gain += 8u; }'
  if ($RawPeak) { $meter = $meter.Replace('int32_t vl = (rv_yl * rm) >> 8, vr = (rv_yr * rm) >> 8;', 'int32_t vl = rv_yl, vr = rv_yr;') }
  if ($WakeOnChange) { $meter = $meter.Replace('else if (sim_rev_input && sim_rev_gain < 32768u)', 'else if (!sim_rev_fading && sim_rev_gain < 32768u)') }
  $meter=$meter.Replace('sim_rev_gain -= 8u;', "sim_rev_gain -= ${FadeStep}u;" ).Replace('sim_rev_gain += 8u;', "sim_rev_gain += ${FadeStep}u;" )
  $text=$text.Replace($tick,$tick + "`n" + $meter).Replace($left,'            l += (int32_t)(((int64_t)((rv_yl * rm) >> 8) * sim_rev_gain) >> 15);').Replace($right,'            r += (int32_t)(((int64_t)((rv_yr * rm) >> 8) * sim_rev_gain) >> 15);')
  $end='        if (i + 1u == n && do_rev && !sim_rev_input) { if (sim_rev_idle < 24u * FS) sim_rev_idle += n; if (sim_rev_peak <= 2u) sim_rev_quiet += n; else sim_rev_quiet = 0u; if (sim_rev_idle >= FS && sim_rev_quiet >= FS / 2u) sim_rev_fading = 1u; if (sim_rev_fading && !sim_rev_gain) { rev_active = 0u; sim_rev_stops++; } }'
  $text=$text.Replace($last,$last + "`n" + $end)
 }
 [System.IO.File]::WriteAllText($fx,$text,[System.Text.UTF8Encoding]::new($false))
 [System.IO.File]::WriteAllText($sim,$simOrig.Replace($anchor,$probe),[System.Text.UTF8Encoding]::new($false))
 & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $out 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
 if($LASTEXITCODE -ne 0){throw "WASM build failed for $variant"}
 Copy-Item -LiteralPath (Join-Path $out 'build/sim-site/lgs.wasm') -Destination (Join-Path $out "$variant.wasm")
}
Write-Output "Experimental adaptive reverb variants: $out"
