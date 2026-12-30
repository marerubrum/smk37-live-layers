# SPDX-License-Identifier: GPL-3.0-only
# Restore the host audio path in an isolated full-UI multicore candidate.
param([Parameter(Mandatory=$true)][string]$ExperimentRoot)
$ErrorActionPreference = 'Stop'
$src = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$prefix = (Resolve-Path (Join-Path $src 'build/polyphony-experiments')).Path.TrimEnd('\') + '\'
$out = (Resolve-Path -LiteralPath $ExperimentRoot).Path
if (-not $out.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'Only isolated experiment directories are allowed' }
function Replace-Once([string]$text, [string]$old, [string]$new) {
    $at = $text.IndexOf($old)
    if ($at -lt 0 -or $text.IndexOf($old, $at + $old.Length) -ge 0) { throw "Missing or ambiguous anchor: $old" }
    return $text.Substring(0, $at) + $new + $text.Substring($at + $old.Length)
}
$platform = Join-Path $out 'firmware/src/platform.c'
$text = [IO.File]::ReadAllText($platform).Replace("`r`n", "`n")
$text = Replace-Once $text ("#define OBV_DUAL_CORE 1`n#define FELUCCA_DUAL_CORE 1`n#ifdef OBV_HOST") ("#ifndef OBV_HOST`n#define OBV_DUAL_CORE 1`n#define FELUCCA_DUAL_CORE 1`n#endif`n#ifdef OBV_HOST")
[IO.File]::WriteAllText($platform, $text, [Text.UTF8Encoding]::new($false))
$engine = Join-Path $out 'firmware/src/obv_engine.h'
$text = [IO.File]::ReadAllText($engine).Replace("`r`n", "`n")
$begin = $text.IndexOf('static voice_t experiment_private_voice[NV]')
$end = $text.IndexOf('static void engine_audio(int32_t *out, uint32_t n)', $begin)
if ($begin -lt 0 -or $end -lt $begin) { throw 'Private job helper not found' }
$text = $text.Substring(0, $begin) + "#ifndef OBV_HOST`n" + $text.Substring($begin, $end - $begin) + "#endif`n" + $text.Substring($end)
$preamble = '        for (p = 0; p < NPART; p++) { const obv_engine_ops_t *bo = obv_engines[obv_engine_track[p].active]; if (bo->block) bo->block(p); }'
$at = $text.IndexOf($preamble)
$begin = $text.IndexOf('        static int32_t batch_out[NV][2u * CTL];', $at)
$end = $text.IndexOf('        for (p = 0; p < NPART; p++) {', $begin)
if ($at -lt 0 -or $begin -lt $at -or $end -lt $begin) { throw 'Target voice loop not found' }
$original = [IO.File]::ReadAllText((Join-Path $src 'firmware/src/obv_engine.h')).Replace("`r`n", "`n")
$originalAt = $original.IndexOf($preamble)
$originalStart = $original.IndexOf('        for (v = 0; v < NV; v++) {', $originalAt)
$originalEnd = $original.IndexOf('        for (p = 0; p < NPART; p++) {', $originalStart)
if ($originalAt -lt 0 -or $originalStart -lt $originalAt -or $originalEnd -lt $originalStart) { throw 'Original host loop not found' }
$hostLoop = $original.Substring($originalStart, $originalEnd - $originalStart)
$text = $text.Substring(0, $begin) + "#ifndef OBV_HOST`n" + $text.Substring($begin, $end - $begin) + "#else`n" + $hostLoop + "#endif`n" + $text.Substring($end)
[IO.File]::WriteAllText($engine, $text, [Text.UTF8Encoding]::new($false))
$app = Join-Path $out 'firmware/src/lgs_app.c'
$text = [IO.File]::ReadAllText($app).Replace("`r`n", "`n")
$begin = $text.IndexOf('static void experiment_fm_save(unsigned i)')
$end = $text.IndexOf('static void app_main(void)', $begin)
if ($begin -lt 0 -or $end -lt $begin) { throw 'Private state functions not found' }
$text = $text.Substring(0, $begin) + "#ifndef OBV_HOST`n" + $text.Substring($begin, $end - $begin) + "#endif`n" + $text.Substring($end)
[IO.File]::WriteAllText($app, $text, [Text.UTF8Encoding]::new($false))
Write-Output "EMULATOR-ONLY full-UI multicore integration; do not install: $out"
