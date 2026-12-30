# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'release-suave', [switch]$MultiEngine)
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
$ui = Join-Path $output 'firmware/src/lgs_ui.h'
$sim = Join-Path $output 'web/sim/sim.c'
$originalEngine = [System.IO.File]::ReadAllText($engine)
$originalUi = [System.IO.File]::ReadAllText($ui)
$old = 'const uint32_t max_frames = FS / 2u, fade_frames = FS * 30u / 1000u;'
if (-not $originalEngine.Contains($old) -or -not $originalUi.Contains('lgs_short_release = 1u;')) { throw 'Source no longer matches experiment assumptions' }
if ($MultiEngine) {
    $simText = [System.IO.File]::ReadAllText($sim)
    $anchor = 'EXPORT uint32_t sim_vnote('
    if (-not $simText.Contains($anchor)) { throw 'Simulator no longer matches experiment assumptions' }
    $probe = 'EXPORT int sim_experimental_layer_patch(uint32_t part, uint32_t patch) { if (part >= 3u || !pat_by_id(patch)) return 0; edit_set_patch(part, patch); memset(cur.line[part].s.snd, 0, sizeof cur.line[part].s.snd); part_levels(part, &cur.line[part].s, cur.line[part].vol); return 1; }' + "`n" + $anchor
    [System.IO.File]::WriteAllText($sim, $simText.Replace($anchor, $probe), [System.Text.UTF8Encoding]::new($false))
}
$zig = Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
$wasmopt = Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
$variants = @(
    @{ Name = 'sem-limite'; Limit = 500; Fade = 30 },
    @{ Name = '100ms-fade30'; Limit = 100; Fade = 30 },
    @{ Name = '150ms-fade30'; Limit = 150; Fade = 30 },
    @{ Name = '250ms-fade30'; Limit = 250; Fade = 30 },
    @{ Name = '250ms-fade60'; Limit = 250; Fade = 60 },
    @{ Name = '250ms-fade90'; Limit = 250; Fade = 90 },
    @{ Name = '500ms-fade30'; Limit = 500; Fade = 30 }
)
foreach ($v in $variants) {
    $replacement = 'const uint32_t max_frames = FS * ' + $v.Limit + 'u / 1000u, fade_frames = FS * ' + $v.Fade + 'u / 1000u;'
    $uiText = if ($v.Name -eq 'sem-limite') { $originalUi.Replace('lgs_short_release = 1u;', 'lgs_short_release = 0u;') } else { $originalUi }
    [System.IO.File]::WriteAllText($engine, $originalEngine.Replace($old, $replacement), [System.Text.UTF8Encoding]::new($false))
    [System.IO.File]::WriteAllText($ui, $uiText, [System.Text.UTF8Encoding]::new($false))
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $output 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
    if ($LASTEXITCODE -ne 0) { throw "WASM build failed for $($v.Name)" }
    Copy-Item -LiteralPath (Join-Path $output 'build/sim-site/lgs.wasm') -Destination (Join-Path $output ($v.Name + '.wasm'))
}
Write-Output "Experimental short-release variants: $output"
