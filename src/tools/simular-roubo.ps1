# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'roubo', [switch]$Release150, [switch]$OnlyBaseline, [switch]$MeasureSynth, [switch]$PeakOnly, [switch]$FallbackUnmeasured)
$ErrorActionPreference = 'Stop'
if ($FallbackUnmeasured -and -not $MeasureSynth) { throw 'FallbackUnmeasured requires MeasureSynth' }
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
$adapter = Join-Path $output 'firmware/src/lgs_engine_adapter.h'
$sim = Join-Path $output 'web/sim/sim.c'
$origEngine = [System.IO.File]::ReadAllText($engine)
if ($Release150) {
    $releaseOld = 'const uint32_t max_frames = FS / 2u, fade_frames = FS * 30u / 1000u;'
    if (-not $origEngine.Contains($releaseOld)) { throw 'Release source no longer matches experiment assumptions' }
    $origEngine = $origEngine.Replace($releaseOld, 'const uint32_t max_frames = FS * 150u / 1000u, fade_frames = FS * 30u / 1000u;')
}
$origAdapter = [System.IO.File]::ReadAllText($adapter)
$origSim = [System.IO.File]::ReadAllText($sim)
$oldPick = 'if (!KEPT(v) && !vc[v].gate && vc[v].seq < best) { best = vc[v].seq; pick = v; }'
$oldEmit = 'out[2u * i] += (s * gl) >> 12;'
$oldLast = 'v->guard_l = (last * gl) >> 12;'
foreach ($pair in @(@($origEngine, $oldPick), @($origAdapter, $oldEmit), @($origAdapter, $oldLast), @($origSim, 'EXPORT uint32_t sim_vnote('))) {
    if (-not $pair[0].Contains($pair[1])) { throw 'Source no longer matches experiment assumptions' }
}
$probe = 'EXPORT void sim_policy_priority(uint32_t enabled) { lgs_priority_main = enabled != 0u; }' + "`n" + 'EXPORT uint32_t sim_probe_part_note(uint32_t part, uint32_t note) { uint32_t n = 0; for (uint32_t i = 0; i < NV; i++) if (vc[i].part == part && vc[i].note == note && (vc[i].gate || vc[i].ae.stage != E_IDLE)) n++; return n; }' + "`n" + 'EXPORT uint32_t sim_probe_note(uint32_t note) { uint32_t n = 0; for (uint32_t i = 0; i < NV; i++) if (vc[i].note == note && (vc[i].gate || vc[i].ae.stage != E_IDLE)) n++; return n; }' + "`n" + 'EXPORT uint32_t sim_vnote('
[System.IO.File]::WriteAllText($sim, $origSim.Replace('EXPORT uint32_t sim_vnote(', $probe), [System.Text.UTF8Encoding]::new($false))
$zig = Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
$wasmopt = Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
$variants = if ($OnlyBaseline) { @('mais-antiga') } elseif ($PeakOnly) { @('mais-antiga', 'menor-pico', 'pico-ponderado') } else { @('mais-antiga', 'menor-pico', 'pico-ponderado', 'prioriza-tecla', 'repetida-primeiro') }
foreach ($variant in $variants) {
    $engineText = $origEngine; $adapterText = $origAdapter
    $variantProbe = $probe
    if ($FallbackUnmeasured) {
        $inject = if ($variant -eq 'menor-pico' -or $variant -eq 'pico-ponderado') { 'EXPORT uint32_t sim_invalidate_release_peak(uint32_t part) { uint32_t count=0; for (uint32_t i=0;i<NV;i++) if (vc[i].part==part && !vc[i].gate && vc[i].ae.stage!=E_IDLE) { vc[i].steal_valid=0u; count++; } return count; }' } else { 'EXPORT uint32_t sim_invalidate_release_peak(uint32_t part) { uint32_t count=0; for (uint32_t i=0;i<NV;i++) if (vc[i].part==part && !vc[i].gate && vc[i].ae.stage!=E_IDLE) count++; return count; }' }
        $variantProbe = $inject + "`n" + $probe
    }
    if ($variant -eq 'menor-pico' -or $variant -eq 'pico-ponderado') {
        $engineText = $engineText.Replace('uint32_t release_frames;', 'uint32_t release_frames, steal_level;')
        $engineText = $engineText.Replace('v->seq = ++vseq;', 'v->seq = ++vseq; v->steal_level = 0u;')
        $engineText = $engineText.Replace($oldPick, 'if (!KEPT(v) && !vc[v].gate && (pick == 0xFFFFFFFFu || vc[v].steal_level < vc[pick].steal_level || (vc[v].steal_level == vc[pick].steal_level && vc[v].seq < best))) { best = vc[v].seq; pick = v; }')
        if ($variant -eq 'pico-ponderado') {
            $engineText = $engineText.Replace('vc[v].steal_level < vc[pick].steal_level', '((uint64_t)vc[v].steal_level * ctl_mix_lvl[vc[v].part] * ctl_mix_lvl[vc[v].part] * ctl_mix_trim[vc[v].part]) < ((uint64_t)vc[pick].steal_level * ctl_mix_lvl[vc[pick].part] * ctl_mix_lvl[vc[pick].part] * ctl_mix_trim[vc[pick].part])')
            $engineText = $engineText.Replace('vc[v].steal_level == vc[pick].steal_level', '((uint64_t)vc[v].steal_level * ctl_mix_lvl[vc[v].part] * ctl_mix_lvl[vc[v].part] * ctl_mix_trim[vc[v].part]) == ((uint64_t)vc[pick].steal_level * ctl_mix_lvl[vc[pick].part] * ctl_mix_lvl[vc[pick].part] * ctl_mix_trim[vc[pick].part])')
        }
        $adapterText = $adapterText.Replace('int32_t gl = v->gl, gr = v->gr, last = 0;', 'int32_t gl = v->gl, gr = v->gr, last = 0; uint32_t voicePeak = 0;')
        $adapterText = $adapterText.Replace($oldEmit, 'uint32_t mag = s < 0 ? (uint32_t)(-(int64_t)s) : (uint32_t)s; if (mag > voicePeak) voicePeak = mag; ' + $oldEmit)
        $adapterText = $adapterText.Replace($oldLast, 'v->steal_level = v->steal_level - (v->steal_level >> 4); if (voicePeak > v->steal_level) v->steal_level = voicePeak; ' + $oldLast)
        if ($MeasureSynth) {
            $synStart = '    if(buffered2)super_plain_call(ps,&v->o2,inc2,l2?super_buf[1]:0,CTL);'
            $synSample = '        v->guard_l=(y*gl)>>12;v->guard_r=(y*gr)>>12;'
            $synEnd = '    (void)o2n;'
            foreach ($anchor in @($synStart, $synSample, $synEnd)) { if (-not $engineText.Contains($anchor)) { throw 'SYN peak source no longer matches experiment assumptions' } }
            $engineText = $engineText.Replace($synStart, $synStart + "`n" + '    uint32_t voicePeak = 0u;')
            $engineText = $engineText.Replace($synSample, '        { uint32_t mag = y < 0 ? (uint32_t)(-(int64_t)y) : (uint32_t)y; if (mag > voicePeak) voicePeak = mag; }' + "`n" + $synSample)
            $engineText = $engineText.Replace($synEnd, '    v->steal_level = v->steal_level - (v->steal_level >> 4); if (voicePeak > v->steal_level) v->steal_level = voicePeak;' + "`n" + $synEnd)
        }
        if ($FallbackUnmeasured) {
            $engineText = $engineText.Replace('uint32_t release_frames, steal_level;', 'uint32_t release_frames, steal_level, steal_valid;')
            $engineText = $engineText.Replace('v->seq = ++vseq; v->steal_level = 0u;', 'v->seq = ++vseq; v->steal_level = v->steal_valid = 0u;')
            $lineEnd = if ($engineText.Contains("`r`n")) { "`r`n" } else { "`n" }
            $anchor = '    for (v = 0; v < limit; v++)' + $lineEnd + '        if (!KEPT(v) && !vc[v].gate && (pick =='
            if (-not $engineText.Contains($anchor)) { throw 'Release selection source no longer matches experiment assumptions' }
            $engineText = $engineText.Replace($anchor, '    uint32_t peak_unmeasured = 0u; for (v = 0; v < limit; v++) if (!KEPT(v) && !vc[v].gate && !vc[v].steal_valid) peak_unmeasured = 1u;' + $lineEnd + '    for (v = 0; v < limit; v++)' + $lineEnd + '        if (!KEPT(v) && !vc[v].gate && (peak_unmeasured ? vc[v].seq < best : (pick ==')
            $engineText = $engineText.Replace('&& vc[v].seq < best))) { best = vc[v].seq; pick = v; }', '&& vc[v].seq < best)))) { best = vc[v].seq; pick = v; }')
            $engineText = $engineText.Replace('if (voicePeak > v->steal_level) v->steal_level = voicePeak;', 'if (voicePeak > v->steal_level) v->steal_level = voicePeak; v->steal_valid = 1u;')
            $adapterText = $adapterText.Replace('if (voicePeak > v->steal_level) v->steal_level = voicePeak;', 'if (voicePeak > v->steal_level) v->steal_level = voicePeak; v->steal_valid = 1u;')
        }
    }
    if ($variant -eq 'prioriza-tecla' -or $variant -eq 'repetida-primeiro') {
        $fallback = '    if (best == 0xFFFFFFFFu)'
        if (-not $engineText.Contains($fallback)) { throw 'Voice fallback source no longer matches experiment assumptions' }
        $preferred = '    if (best == 0xFFFFFFFFu) for (v = 0; v < limit; v++) if (!KEPT(v) && vc[v].gate && !vc[v].seq_owned) { uint32_t p = vc[v].part; for (uint32_t h = 0; h < nheld[p]; h++) if (held[p][h].note == vc[v].note && !held[p][h].phys && vc[v].seq < best) { best = vc[v].seq; pick = v; } }' + "`n" + $fallback
        if ($variant -eq 'repetida-primeiro') {
            $duplicate = '    if (best == 0xFFFFFFFFu) for (v = 0; v < limit; v++) if (!KEPT(v) && vc[v].gate && !vc[v].grp && !vc[v].seq_owned) { uint32_t p = vc[v].part, physical = 0u; for (uint32_t h = 0; h < nheld[p]; h++) if (held[p][h].note == vc[v].note && held[p][h].phys) physical = 1u; if (physical) for (uint32_t w = 0; w < limit; w++) if (w != v && vc[w].gate && !vc[w].grp && !vc[w].seq_owned && vc[w].part == p && vc[w].note == vc[v].note && vc[w].seq > vc[v].seq && vc[v].seq < best) { best = vc[v].seq; pick = v; } }' + "`n"
            $preferred = $duplicate + $preferred
        }
        $engineText = $engineText.Replace($fallback, $preferred)
    }
    [System.IO.File]::WriteAllText($engine, $engineText, [System.Text.UTF8Encoding]::new($false))
    [System.IO.File]::WriteAllText($adapter, $adapterText, [System.Text.UTF8Encoding]::new($false))
    [System.IO.File]::WriteAllText($sim, $origSim.Replace('EXPORT uint32_t sim_vnote(', $variantProbe), [System.Text.UTF8Encoding]::new($false))
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $output 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
    if ($LASTEXITCODE -ne 0) { throw "WASM build failed for $variant" }
    Copy-Item -LiteralPath (Join-Path $output 'build/sim-site/lgs.wasm') -Destination (Join-Path $output "$variant.wasm")
}
Write-Output "Experimental quiet-release selection source remains in: $output"
