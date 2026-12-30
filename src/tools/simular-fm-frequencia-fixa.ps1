# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'fm-frequencia-fixa')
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
$fm = Join-Path $out 'firmware/src/lgs_fm6_core.h'
$sim = Join-Path $out 'web/sim/sim.c'
$original = [System.IO.File]::ReadAllText($fm)
$simText = [System.IO.File]::ReadAllText($sim)
$init = '        n->fixed |= (uint8_t)((op[FP_MODE] & 1u) << k);'
$compute = '        n->op[k].freq = fm6_freq((n->fixed >> k) & 1u ? n->base[k] : logfreq + n->base[k] + pitch_mod + dt[k]);'
$anchor = 'EXPORT uint32_t sim_vnote('
foreach ($pair in @(@($original,$init),@($original,$compute),@($simText,$anchor))) { if (-not $pair[0].Contains($pair[1])) { throw 'Source no longer matches experiment assumptions' } }
$probe = 'EXPORT void sim_experimental_fm6_algorithm(uint32_t p, uint32_t a) { if (p < 3u && a < 32u) live_p[p].v[LGS_E_SLOT[0]] = (uint8_t)(a + 1u); }' + "`n" + 'EXPORT uint32_t sim_experimental_fm6_active_alg(uint32_t p) { return p < 3u ? fm6_eff[p].alg : 255u; }' + "`n" + 'EXPORT void sim_experimental_fm6_fixed(uint32_t p, uint32_t mask) { if (p < 3u) { for (uint32_t k = 0; k < 6u; k++) fm6_patch[p][k * FP_OP + FP_MODE] = (uint8_t)((mask >> k) & 1u); fm6_gen[p]++; } }' + "`n" + 'EXPORT uint32_t sim_experimental_fm6_voice_fixed(uint32_t p) { for (uint32_t i = 0; i < NV; i++) if (vc[i].part == p && vc[i].gate) return fm6_notes[i].fixed; return 255u; }' + "`n" + $anchor
[System.IO.File]::WriteAllText($sim,$simText.Replace($anchor,$probe),[System.Text.UTF8Encoding]::new($false))
$zig = Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
$wasmopt = Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
foreach ($variant in @('original','cache-fixo')) {
    $text = $original
    if ($variant -eq 'cache-fixo') {
        $text = $text.Replace($init,$init + "`n" + '        if ((n->fixed >> k) & 1u) n->op[k].freq = fm6_freq(n->base[k]);')
        $text = $text.Replace($compute,'        if (!((n->fixed >> k) & 1u)) n->op[k].freq = fm6_freq(logfreq + n->base[k] + pitch_mod + dt[k]);')
    }
    [System.IO.File]::WriteAllText($fm,$text,[System.Text.UTF8Encoding]::new($false))
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $out 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
    if ($LASTEXITCODE -ne 0) { throw "WASM build failed for $variant" }
    Copy-Item -LiteralPath (Join-Path $out 'build/sim-site/lgs.wasm') -Destination (Join-Path $out "$variant.wasm")
}
Write-Output "Experimental fixed-frequency cache: $out"
