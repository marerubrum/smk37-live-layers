# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'releases')
$ErrorActionPreference = 'Stop'
$src = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$workspace = (Resolve-Path (Join-Path $src '../../..')).Path
$output = Join-Path $src ("build/polyphony-experiments/" + $ExperimentName)
if (Test-Path -LiteralPath $output) { throw "Experiment already exists: $output" }
New-Item -ItemType Directory -Force -Path $output | Out-Null
$archive = Join-Path $output 'source.tar'
Push-Location $src
try {
    git archive --format=tar --output $archive HEAD
    if ($LASTEXITCODE -ne 0) { throw 'git archive failed' }
    tar -xf $archive -C $output
    if ($LASTEXITCODE -ne 0) { throw 'archive extraction failed' }
} finally { Pop-Location }
$scratch = $output
$engine = Join-Path $scratch 'firmware/src/obv_engine.h'
$ui = Join-Path $scratch 'firmware/src/lgs_ui.h'
$originalEngine = [System.IO.File]::ReadAllText($engine)
$originalUi = [System.IO.File]::ReadAllText($ui)
$old = 'const uint32_t max_frames = FS / 2u, fade_frames = FS * 30u / 1000u;'
if (-not $originalEngine.Contains($old) -or -not $originalUi.Contains('lgs_short_release = 1u;')) { throw 'Source no longer matches experiment assumptions' }
$zig = Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
$wasmopt = Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
foreach ($variant in @('sem-limite', '250ms', '500ms', '1000ms')) {
    $text = $originalEngine
    if ($variant -eq '250ms') { $text = $text.Replace($old, 'const uint32_t max_frames = FS / 4u, fade_frames = FS * 30u / 1000u;') }
    if ($variant -eq '1000ms') { $text = $text.Replace($old, 'const uint32_t max_frames = FS, fade_frames = FS * 30u / 1000u;') }
    $uiText = if ($variant -eq 'sem-limite') { $originalUi.Replace('lgs_short_release = 1u;', 'lgs_short_release = 0u;') } else { $originalUi }
    [System.IO.File]::WriteAllText($engine, $text, [System.Text.UTF8Encoding]::new($false))
    [System.IO.File]::WriteAllText($ui, $uiText, [System.Text.UTF8Encoding]::new($false))
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $scratch 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
    if ($LASTEXITCODE -ne 0) { throw "WASM build failed for $variant" }
    Copy-Item -LiteralPath (Join-Path $scratch 'build/sim-site/lgs.wasm') -Destination (Join-Path $output "$variant.wasm")
}
Write-Output "Experiment variants: $output"
