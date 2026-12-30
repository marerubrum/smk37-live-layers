# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'pad-max', [switch]$Release150)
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
$engine = Join-Path $output 'firmware/src/obv_engine.h'
$sim = Join-Path $output 'web/sim/sim.c'
$original = [System.IO.File]::ReadAllText($engine)
if ($Release150) {
    $oldRelease = 'const uint32_t max_frames = FS / 2u, fade_frames = FS * 30u / 1000u;'
    if (-not $original.Contains($oldRelease)) { throw 'Release source no longer matches experiment assumptions' }
    $original = $original.Replace($oldRelease, 'const uint32_t max_frames = FS * 150u / 1000u, fade_frames = FS * 30u / 1000u;')
}
$simText = [System.IO.File]::ReadAllText($sim)
$anchor = 'uint32_t i, v, limit = lgs_voice_limit(), bass = NV, pick = 0xFFFFFFFFu, best = 0xFFFFFFFFu;'
if (-not $original.Contains($anchor) -or -not $simText.Contains('EXPORT uint32_t sim_vnote(')) { throw 'Source no longer matches experiment assumptions' }
$probe = 'EXPORT void sim_policy_priority(uint32_t enabled) { lgs_priority_main = enabled != 0u; }' + "`n" + 'EXPORT uint32_t sim_probe_part_note(uint32_t part, uint32_t note) { uint32_t n = 0; for (uint32_t i = 0; i < NV; i++) if (vc[i].part == part && vc[i].note == note && vc[i].gate) n++; return n; }' + "`n" + 'EXPORT uint32_t sim_vnote('
[System.IO.File]::WriteAllText($sim, $simText.Replace('EXPORT uint32_t sim_vnote(', $probe), [System.Text.UTF8Encoding]::new($false))
$zig = Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
$wasmopt = Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
foreach ($cap in @(0, 2, 3, 6)) {
    $text = $original
    if ($cap) {
        $policy = @'
    if (part == 2u && lgs_pad_bass_priority) {
        uint32_t pad_count = 0u, low = NV, victim = NV;
        for (v = 0; v < limit; v++) if (vc[v].part == 2u && (vc[v].gate || vc[v].ae.stage != E_IDLE)) {
            pad_count++;
            if (vc[v].gate && (low == NV || vc[v].note < vc[low].note)) low = v;
        }
        if (pad_count >= CAP_VALUE) {
            for (v = 0; v < limit; v++) if (vc[v].part == 2u && (vc[v].gate || vc[v].ae.stage != E_IDLE) && v != low) {
                if (victim == NV || (!vc[v].gate && vc[victim].gate) || (vc[v].gate == vc[victim].gate && vc[v].seq < vc[victim].seq)) victim = v;
            }
            if (victim != NV) { rr = victim + 1u; return victim; }
        }
    }
'@
        $policy = $policy.Replace('CAP_VALUE', $cap.ToString() + 'u')
        $text = $text.Replace($anchor, $anchor + "`n" + $policy)
    }
    [System.IO.File]::WriteAllText($engine, $text, [System.Text.UTF8Encoding]::new($false))
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $output 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
    if ($LASTEXITCODE -ne 0) { throw "WASM build failed for PAD cap $cap" }
    Copy-Item -LiteralPath (Join-Path $output 'build/sim-site/lgs.wasm') -Destination (Join-Path $output "pad-$cap.wasm")
}
Write-Output "Experimental PAD allocation policies: $output"
