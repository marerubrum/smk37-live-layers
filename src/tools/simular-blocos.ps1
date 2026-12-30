# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'blocos')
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
$platform = Join-Path $output 'firmware/src/platform.c'
$hostFile = Join-Path $output 'tests/host.c'
$usb = Join-Path $output 'firmware/src/usb.c'
$texts = @{}
foreach ($f in @($platform, $hostFile, $usb)) { $texts[$f] = [System.IO.File]::ReadAllText($f) }
if (-not $texts[$platform].Contains('#define HALF_FRAMES 256u') -or -not $texts[$hostFile].Contains('#define HALF_FRAMES 256u') -or -not $texts[$usb].Contains('#define UA_N 1024u')) { throw 'Source no longer matches experiment assumptions' }
$zig = Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
$wasmopt = Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
foreach ($frames in @(256, 320, 384, 448)) {
    foreach ($f in @($platform, $hostFile)) {
        $s = $texts[$f].Replace('#define HALF_FRAMES 256u', "#define HALF_FRAMES ${frames}u")
        [System.IO.File]::WriteAllText($f, $s, [System.Text.UTF8Encoding]::new($false))
    }
    $s = if ($frames -eq 448) { $texts[$usb].Replace('#define UA_N 1024u', '#define UA_N 2048u') } else { $texts[$usb] }
    [System.IO.File]::WriteAllText($usb, $s, [System.Text.UTF8Encoding]::new($false))
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $output 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
    if ($LASTEXITCODE -ne 0) { throw "WASM build failed for $frames frames" }
    Copy-Item -LiteralPath (Join-Path $output 'build/sim-site/lgs.wasm') -Destination (Join-Path $output "bloco-$frames.wasm")
}
Write-Output "Experimental global block-size source remains in: $output"
