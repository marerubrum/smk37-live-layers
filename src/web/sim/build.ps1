# SPDX-License-Identifier: GPL-3.0-only
# Windows counterpart to build.sh. Keeps Zig's caches and the freestanding string header under build/.
[CmdletBinding()]
param(
    [string]$ZigPath = $env:ZIG,
    [string]$WasmOptPath = $env:WASM_OPT,
    [ValidateSet(8, 16, 24)]
    [int]$Voices = 24,
    [switch]$DebugVoicePool
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if (-not $ZigPath) {
    $ZigPath = Join-Path $PSScriptRoot '../../../../../ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
}
if (-not $WasmOptPath) {
    $WasmOptPath = Join-Path $PSScriptRoot '../../../../../ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
}
if (-not (Test-Path -LiteralPath $ZigPath -PathType Leaf)) { throw "Zig not found: $ZigPath" }
if (-not (Test-Path -LiteralPath $WasmOptPath -PathType Leaf)) { throw "wasm-opt not found: $WasmOptPath" }

$build = Join-Path $repo 'build'
$env:ZIG_GLOBAL_CACHE_DIR = Join-Path $build 'zig-global-cache'
$env:ZIG_LOCAL_CACHE_DIR = Join-Path $build 'zig-local-cache'
$shim = Join-Path $build 'wasm-include'
$site = Join-Path $build 'sim-site'
New-Item -ItemType Directory -Force -Path $build, $env:ZIG_GLOBAL_CACHE_DIR, $env:ZIG_LOCAL_CACHE_DIR, $shim, $site | Out-Null

# The firmware supplies these routines in sim.c; wasm32-freestanding has no libc string.h.
@(
    '#pragma once'
    '#include <stddef.h>'
    'void *memcpy(void *dest, const void *src, size_t n);'
    'void *memmove(void *dest, const void *src, size_t n);'
    'void *memset(void *dest, int value, size_t n);'
    'int memcmp(const void *a, const void *b, size_t n);'
) | Set-Content -Encoding ascii (Join-Path $shim 'string.h')
@(
    '#define OBV_VOICE_HW 1'
    "#define LGS_VOICE_COUNT ${Voices}u"
    $(if ($DebugVoicePool) { '#define LGS_DEBUG_VOICE_POOL 1' })
    '#define OBV_DATA_FAMILY "LIVEGMZ"'
    ('#define APP_VER "' + (Get-Content -Raw (Join-Path $repo 'VERSION')).Trim() + '"')
) | Set-Content -Encoding ascii (Join-Path $build 'wasm-build-defs.h')

$compileArgs = @(
    'cc', '--target=wasm32-freestanding', '-mcpu=generic+bulk_memory', '-O2', '-fno-builtin',
    '-ffreestanding', '-nostdlib', '-Wall', '-Wno-unused-function', '-Wno-unused-variable',
    '-Wno-unused-but-set-variable', '-Ifirmware/src', '-Ifirmware/gen', '-Ifirmware/hal', "-I$shim",
    '-include', (Join-Path $build 'wasm-build-defs.h'), '-Wl,--no-entry', '-Wl,--export-memory',
    '-Wl,--export-dynamic', '-Wl,-z,stack-size=262144', '-o', (Join-Path $build 'sim/raw.wasm'),
    'web/sim/sim.c'
)
New-Item -ItemType Directory -Force -Path (Join-Path $build 'sim') | Out-Null
Push-Location $repo
try {
    & $ZigPath @compileArgs
    if ($LASTEXITCODE -ne 0) { throw "zig cc failed with exit code $LASTEXITCODE" }
    & $WasmOptPath (Join-Path $build 'sim/raw.wasm') '--enable-bulk-memory' '--asyncify' '-O2' '--strip-debug' '--strip-producers' '-o' (Join-Path $site 'lgs.wasm')
    if ($LASTEXITCODE -ne 0) { throw "wasm-opt failed with exit code $LASTEXITCODE" }
    Copy-Item web/sim/index.html, web/sim/sim.js, web/sim/midi-profile.js, web/sim/midi-protocol.js, web/sim/midi-editor.js, web/sim/midi-device.js, web/sim/dx7.js, web/sim/voice-library.js, web/sim/library-backup.js, web/sim/performance.js, web/sim/scene-transfer.js, web/sim/sim.css, web/sim/worklet.js -Destination $site -Force
} finally {
    Pop-Location
}
Write-Output "sim: $((Join-Path $site 'lgs.wasm')) ($((Get-Item (Join-Path $site 'lgs.wasm')).Length) B wasm; $Voices voices)"
