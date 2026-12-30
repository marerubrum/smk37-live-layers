# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'portadoras-fm')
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
$table = [regex]::Match($original, '(?s)static const uint8_t FM6_ALG\[32\]\[6\] = \{.*?\n(.*?)\};')
if (-not $table.Success) { throw 'Algorithm table not found' }
$rows = [regex]::Matches($table.Groups[1].Value, '\{([^{}]+)\}')
if ($rows.Count -ne 32) { throw 'Expected 32 algorithms' }
$values = foreach ($row in $rows) {
    $ops = [regex]::Matches($row.Groups[1].Value, '0x[0-9a-fA-F]+')
    if ($ops.Count -ne 6) { throw 'Expected six operators per algorithm' }
    $mask = 0
    for ($k=0; $k -lt 6; $k++) { if (([Convert]::ToInt32($ops[$k].Value,16) -band 3) -eq 0) { $mask = $mask -bor (1 -shl $k) } }
    $mask.ToString() + 'u'
}
$function = '(?s)static uint32_t fm6_carriers\(uint32_t a\)\s*\{.*?\n\}'
if ([regex]::Matches($original,$function).Count -ne 1 -or -not $simText.Contains('EXPORT uint32_t sim_vnote(')) { throw 'Source no longer matches experiment assumptions' }
$replacement = 'static uint32_t fm6_carriers(uint32_t a) { static const uint8_t carriers[32] = { ' + ($values -join ', ') + ' }; return carriers[a & 31u]; }'
$probe = 'EXPORT uint32_t sim_experimental_fm6_carriers(uint32_t a) { return fm6_carriers(a); }' + "`n" + 'EXPORT void sim_experimental_fm6_algorithm(uint32_t p, uint32_t a) { if (p < 3u && a < 32u) live_p[p].v[LGS_E_SLOT[0]] = (uint8_t)(a + 1u); }' + "`n" + 'EXPORT uint32_t sim_experimental_fm6_active_alg(uint32_t p) { return p < 3u ? fm6_eff[p].alg : 255u; }' + "`n" + 'EXPORT uint32_t sim_vnote('
[System.IO.File]::WriteAllText($sim,$simText.Replace('EXPORT uint32_t sim_vnote(',$probe),[System.Text.UTF8Encoding]::new($false))
$zig = Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
$wasmopt = Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
foreach ($variant in @('original','tabela')) {
    $text = if ($variant -eq 'tabela') { [regex]::Replace($original,$function,$replacement) } else { $original }
    [System.IO.File]::WriteAllText($fm,$text,[System.Text.UTF8Encoding]::new($false))
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $out 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
    if ($LASTEXITCODE -ne 0) { throw "WASM build failed for $variant" }
    Copy-Item -LiteralPath (Join-Path $out 'build/sim-site/lgs.wasm') -Destination (Join-Path $out "$variant.wasm")
}
Write-Output "Experimental FM carrier variants: $out"
