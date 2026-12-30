# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'origens-midi')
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
$ui = Join-Path $out 'firmware/src/lgs_ui.h'
$model = Join-Path $out 'firmware/src/lgs_model.h'
$sim = Join-Path $out 'web/sim/sim.c'
$uiOrig = [System.IO.File]::ReadAllText($ui)
$modelOrig = [System.IO.File]::ReadAllText($model)
$simOrig = [System.IO.File]::ReadAllText($sim)
$decl = 'static uint8_t held_mask[128], held_note[128][NPART];'
$reset = '    uint32_t k, p;'
$on = '    if (on && !vel) on = 0;'
$probeAt = 'EXPORT uint32_t sim_vnote('
foreach ($pair in @(@($uiOrig,$on),@($modelOrig,$decl),@($modelOrig,$reset),@($simOrig,$probeAt))) {
    if (-not $pair[0].Contains($pair[1])) { throw 'Source no longer matches experiment assumptions' }
}
$probe = 'EXPORT void sim_policy_priority(uint32_t enabled) { lgs_priority_main = enabled != 0u; }' + "`n" + 'EXPORT uint32_t sim_probe_part_note(uint32_t part, uint32_t note) { uint32_t n = 0; for (uint32_t i = 0; i < NV; i++) if (vc[i].part == part && vc[i].note == note && (vc[i].gate || vc[i].ae.stage != E_IDLE)) n++; return n; }' + "`n" + $probeAt
[System.IO.File]::WriteAllText($sim, $simOrig.Replace($probeAt,$probe), [System.Text.UTF8Encoding]::new($false))
$zig = Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
$wasmopt = Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
foreach ($variant in @('mais-antiga','origens-separadas')) {
    $uiText = $uiOrig; $modelText = $modelOrig
    if ($variant -eq 'origens-separadas') {
        $modelText = $modelText.Replace($decl, $decl + ' static uint8_t sim_sources[128];')
        $modelText = $modelText.Replace($reset, $reset + ' memset(sim_sources, 0, sizeof sim_sources);')
        $guard = '    { uint8_t bit = kb_ext ? 2u : 1u, was = sim_sources[key]; if (on) { if (was & bit) return; sim_sources[key] = was | bit; if (was) return; } else { if (!(was & bit)) return; sim_sources[key] = was & (uint8_t)~bit; if (sim_sources[key]) return; } }'
        $uiText = $uiText.Replace($on, $on + "`n" + $guard)
    }
    [System.IO.File]::WriteAllText($ui,$uiText,[System.Text.UTF8Encoding]::new($false))
    [System.IO.File]::WriteAllText($model,$modelText,[System.Text.UTF8Encoding]::new($false))
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $out 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
    if ($LASTEXITCODE -ne 0) { throw "WASM build failed for $variant" }
    Copy-Item -LiteralPath (Join-Path $out 'build/sim-site/lgs.wasm') -Destination (Join-Path $out "$variant.wasm")
}
Write-Output "Experimental input source variants: $out"
