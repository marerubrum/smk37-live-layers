# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'reverb-cauda')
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
$engine = Join-Path $out 'firmware/src/obv_engine.h'
$sim = Join-Path $out 'web/sim/sim.c'
$engineOrig = [System.IO.File]::ReadAllText($engine)
$simOrig = [System.IO.File]::ReadAllText($sim)
$release = 'const uint32_t max_frames = FS / 2u, fade_frames = FS * 30u / 1000u;'
$anchor = 'EXPORT uint32_t sim_vnote('
if (-not $engineOrig.Contains($release) -or -not $simOrig.Contains($anchor)) { throw 'Source no longer matches experiment assumptions' }
[System.IO.File]::WriteAllText($engine,$engineOrig.Replace($release,'const uint32_t max_frames = FS * 150u / 1000u, fade_frames = FS * 30u / 1000u;'),[System.Text.UTF8Encoding]::new($false))
$probe = 'EXPORT uint32_t sim_experimental_reverb_active(void) { return rev_active; }' + "`n" + 'EXPORT void sim_experimental_reverb_stop(void) { rev_active = 0u; }' + "`n" + 'EXPORT uint32_t sim_experimental_reverb_nonzero(void) { uint32_t n = 0; for (uint32_t i = CHO_N + 2u * DLY_MAX; i < FX_MEM_N; i++) n += fx_mem[i] != 0; return n; }' + "`n" + 'EXPORT uint32_t sim_experimental_reverb_maxabs(void) { uint32_t m = 0; for (uint32_t i = CHO_N + 2u * DLY_MAX; i < FX_MEM_N; i++) { int32_t x = fx_mem[i]; uint32_t a = x < 0 ? (uint32_t)-x : (uint32_t)x; if (a > m) m = a; } return m; }' + "`n" + 'EXPORT uint32_t sim_experimental_reverb_scalar_nonzero(void) { return (rv_lp_in != 0) + (rv_lpl != 0) + (rv_lpr != 0) + (rv_yl != 0) + (rv_yr != 0); }' + "`n" + 'EXPORT void sim_experimental_reverb_clear(void) { memset(fx_mem + CHO_N + 2u * DLY_MAX, 0, REV_N * sizeof(int16_t)); rv_lp_in = rv_lpl = rv_lpr = rv_yl = rv_yr = 0; }' + "`n" + 'EXPORT void sim_experimental_reverb_parameters(uint32_t size, uint32_t damp, uint32_t pre) { if (size < 128u && damp < 128u && pre < 128u) { fx_g[P_REV_SIZE-P_CHO_RATE] = live_p[0].v[P_REV_SIZE] = (uint8_t)size; fx_g[P_REV_DAMP-P_CHO_RATE] = live_p[0].v[P_REV_DAMP] = (uint8_t)damp; fx_g[P_REV_PRE-P_CHO_RATE] = live_p[0].v[P_REV_PRE] = (uint8_t)pre; } }' + "`n" + $anchor
[System.IO.File]::WriteAllText($sim,$simOrig.Replace($anchor,$probe),[System.Text.UTF8Encoding]::new($false))
$zig = Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
$wasmopt = Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $out 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
if ($LASTEXITCODE -ne 0) { throw 'WASM build failed' }
Copy-Item -LiteralPath (Join-Path $out 'build/sim-site/lgs.wasm') -Destination (Join-Path $out 'cauda.wasm')
Write-Output "Experimental reverb tail probes: $out"
