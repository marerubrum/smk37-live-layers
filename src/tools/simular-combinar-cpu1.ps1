# SPDX-License-Identifier: GPL-3.0-only
# Extend an isolated FM CPU1 probe with private analog/SUPER state; never install.
param([Parameter(Mandatory=$true)][string]$ExperimentRoot, [switch]$NoTestNotes)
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
$engine = Join-Path $out 'firmware/src/obv_engine.h'
$text = [IO.File]::ReadAllText($engine).Replace("`r`n", "`n")
$text = Replace-Once $text 'static void voice_render(voice_t *v, int32_t *out)' 'static void voice_render_state(voice_t *v, int32_t *out, super_state_t *ss, super_plain_state_t *ps)'
$text = Replace-Once $text '    super_state_t *ss = &super_state[v - vc];' ''
$text = Replace-Once $text '    super_plain_state_t *ps = &super_plain_state[v - vc];' ''
$wrapper = @'
static void voice_render(voice_t *v, int32_t *out)
{
    uint32_t i = (uint32_t)(v - vc);
    voice_render_state(v, out, &super_state[i], &super_plain_state[i]);
}

'@
$text = Replace-Once $text '#include "obv_drums.h"' ($wrapper + '#include "obv_drums.h"')
$text = Replace-Once $text 'static voice_t experiment_private_voice[NV];' @'
static voice_t experiment_private_voice[NV] __attribute__((section(".pool"), aligned(64)));
static super_state_t experiment_private_super[NV] __attribute__((section(".pool"), aligned(64)));
static super_plain_state_t experiment_private_plain[NV] __attribute__((section(".pool"), aligned(64)));
'@
$text = Replace-Once $text 'static volatile uint32_t experiment_fm_fallbacks __attribute__((used));' @'
static volatile uint32_t experiment_fm_fallbacks __attribute__((used));
static volatile uint32_t experiment_combined_fm __attribute__((used));
static volatile uint32_t experiment_combined_analog __attribute__((used));
'@
$text = Replace-Once $text 'if (pending[v] && obv_voice_engine[v] == OBV_FM6)' 'if (pending[v] && (obv_voice_engine[v] == OBV_FM6 || obv_voice_engine[v] == OBV_ANALOG))'
$text = Replace-Once $text '                experiment_fm_voices++;' @'
                experiment_fm_voices++;
                if (obv_voice_engine[v] == OBV_FM6) experiment_combined_fm++; else experiment_combined_analog++;
'@
$text = Replace-Once $text 'if (failed) { memset(batch_out[v], 0, sizeof batch_out[v]); obv_engines[obv_voice_engine[v]]->render(&vc[v], batch_out[v]); }' 'if (failed) { memset(batch_out[v], 0, sizeof batch_out[v]); if (obv_engines[obv_voice_engine[v]]->render) obv_engines[obv_voice_engine[v]]->render(&vc[v], batch_out[v]); else voice_render(&vc[v], batch_out[v]); }'
[IO.File]::WriteAllText($engine, $text, [Text.UTF8Encoding]::new($false))
$fm = Join-Path $out 'firmware/src/lgs_eng_fm6.h'
$text = [IO.File]::ReadAllText($fm)
$text = Replace-Once $text 'static fm6_note_t fm6_notes[2u * NV];' 'static fm6_note_t fm6_notes[2u * NV] __attribute__((section(".pool"), aligned(64)));'
[IO.File]::WriteAllText($fm, $text, [Text.UTF8Encoding]::new($false))
$app = Join-Path $out 'firmware/src/lgs_app.c'
$text = [IO.File]::ReadAllText($app)
$old = @'
static void experiment_fm_save(unsigned i) { experiment_private_voice[i] = vc[i]; fm6_notes[NV + i] = fm6_notes[i]; }
static void experiment_fm_commit(unsigned i) { vc[i] = experiment_private_voice[i]; fm6_notes[i] = fm6_notes[NV + i]; }
static void experiment_fm_render(unsigned i, int32_t *out) { lgs_voice_render_state(&experiment_private_voice[i], out, i, NV + i); }
'@
$new = @'
static void experiment_fm_save(unsigned i)
{
    experiment_private_voice[i] = vc[i];
    if (obv_voice_engine[i] == OBV_FM6) fm6_notes[NV + i] = fm6_notes[i];
    else { experiment_private_super[i] = super_state[i]; experiment_private_plain[i] = super_plain_state[i]; }
}
static void experiment_fm_commit(unsigned i)
{
    vc[i] = experiment_private_voice[i];
    if (obv_voice_engine[i] == OBV_FM6) fm6_notes[i] = fm6_notes[NV + i];
    else { super_state[i] = experiment_private_super[i]; super_plain_state[i] = experiment_private_plain[i]; }
}
static void experiment_fm_render(unsigned i, int32_t *out)
{
    if (obv_voice_engine[i] == OBV_FM6) lgs_voice_render_state(&experiment_private_voice[i], out, i, NV + i);
    else voice_render_state(&experiment_private_voice[i], out, &experiment_private_super[i], &experiment_private_plain[i]);
}
'@
$text = Replace-Once $text $old $new
$anchor = '    smk_controller_active = 0u;'
if (-not $NoTestNotes) { $text = Replace-Once $text $anchor ("    sound_defaults(&cur.line[0].s, 95u); part_apply(0u, &cur.line[0].s, 80u);`n" + $anchor) }
[IO.File]::WriteAllText($app, $text, [Text.UTF8Encoding]::new($false))
Write-Output "EMULATOR-ONLY analog/FM CPU1 probe; do not install: $out"
