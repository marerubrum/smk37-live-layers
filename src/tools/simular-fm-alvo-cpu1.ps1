# SPDX-License-Identifier: GPL-3.0-only
# Combine isolated FM host work with an isolated CPU1 emulator boot probe; never install.
param([Parameter(Mandatory=$true)][string]$BootRoot, [Parameter(Mandatory=$true)][string]$FmRoot, [switch]$SerialReference, [switch]$KeepUi, [switch]$NoTestNotes)
$ErrorActionPreference = 'Stop'
$src = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$prefix = (Resolve-Path (Join-Path $src 'build/polyphony-experiments')).Path.TrimEnd('\') + '\'
$boot = (Resolve-Path -LiteralPath $BootRoot).Path
$fmroot = (Resolve-Path -LiteralPath $FmRoot).Path
foreach ($dir in @($boot, $fmroot)) { if (-not $dir.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'Only isolated experiment directories are allowed' } }
foreach ($file in @('lgs_engine_adapter.h','lgs_eng_fm6.h','lgs_eng_org.h','lgs_eng_voc.h')) {
    Copy-Item -LiteralPath (Join-Path $fmroot ('firmware/src/' + $file)) -Destination (Join-Path $boot ('firmware/src/' + $file)) -Force
}
$engine = Join-Path $boot 'firmware/src/obv_engine.h'
$text = [IO.File]::ReadAllText((Join-Path $fmroot 'firmware/src/obv_engine.h'))
$start = $text.IndexOf('#include <pthread.h>')
$end = $text.IndexOf('static void engine_audio(int32_t *out, uint32_t n)', $start)
if ($start -lt 0 -or $end -lt $start) { throw 'Host helper not found' }
$helper = @'
static voice_t experiment_private_voice[NV];
static void experiment_fm_save(unsigned i);
static void experiment_fm_commit(unsigned i);
static void experiment_fm_render(unsigned i, int32_t *out);
static struct { uint8_t selected[NV]; int32_t (*out)[2u * CTL]; } experiment_fm_job __attribute__((section(".pool"), aligned(64)));
static volatile uint32_t experiment_fm_jobs __attribute__((used));
static volatile uint32_t experiment_fm_voices __attribute__((used));
static volatile uint32_t experiment_fm_fallbacks __attribute__((used));
static void experiment_fm_worker(uint32_t unused)
{
    (void)unused;
    for (unsigned i = 0; i < NV; i++) if (experiment_fm_job.selected[i])
        experiment_fm_render(i, experiment_fm_job.out[i]);
}
'@
$text = $text.Substring(0, $start) + $helper + "`n" + $text.Substring($end)
$start = $text.IndexOf('        uint8_t selected[NV] = {0};')
$end = $text.IndexOf('        for (v = 0; v < NV; v++) if (pending[v]) {', $start)
if ($start -lt 0 -or $end -lt $start) { throw 'Host dispatch not found' }
$dispatch = @'
        uint8_t selected[NV] = {0};
        unsigned ordinal = 0, count = 0;
        for (v = 0; v < NV; v++) if (pending[v] && obv_voice_engine[v] == OBV_FM6) {
            if (ordinal++ & 1u) { selected[v] = 1; experiment_fm_save(v); count++; }
        }
        memcpy(experiment_fm_job.selected, selected, sizeof selected);
        experiment_fm_job.out = batch_out;
        int created = count && fm1_mc_run(experiment_fm_worker, 0u);
        if (created) experiment_fm_jobs++;
        for (v = 0; v < NV; v++) if (pending[v] && (!created || !selected[v])) {
            if (obv_engines[obv_voice_engine[v]]->render)
                obv_engines[obv_voice_engine[v]]->render(&vc[v], batch_out[v]);
            else voice_render(&vc[v], batch_out[v]);
        }
        if (created) {
            int failed = fm1_mc_wait();
            if (failed) experiment_fm_fallbacks++;
            for (v = 0; v < NV; v++) if (selected[v]) {
                experiment_fm_voices++;
                if (failed) { memset(batch_out[v], 0, sizeof batch_out[v]); obv_engines[obv_voice_engine[v]]->render(&vc[v], batch_out[v]); }
                else experiment_fm_commit(v);
            }
        }
'@
if ($SerialReference) { $dispatch = $dispatch.Replace('int created = count && fm1_mc_run(experiment_fm_worker, 0u);', 'int created = 0; (void)count;') }
$text = $text.Substring(0, $start) + $dispatch + "`n" + $text.Substring($end)
if ($text.Contains('pthread') -or $text.Contains('getenv(')) { throw 'Host-only code remains' }
[IO.File]::WriteAllText($engine, $text, [Text.UTF8Encoding]::new($false))
$app = Join-Path $boot 'firmware/src/lgs_app.c'
$text = [IO.File]::ReadAllText($app)
$functions = @'
static void experiment_fm_save(unsigned i) { experiment_private_voice[i] = vc[i]; fm6_notes[NV + i] = fm6_notes[i]; }
static void experiment_fm_commit(unsigned i) { vc[i] = experiment_private_voice[i]; fm6_notes[i] = fm6_notes[NV + i]; }
static void experiment_fm_render(unsigned i, int32_t *out) { lgs_voice_render_state(&experiment_private_voice[i], out, i, NV + i); }

'@
$anchor = 'static void app_main(void)'
if (-not $text.Contains($anchor)) { throw 'Application entry anchor not found' }
$text = $text.Replace($anchor, $functions + $anchor)
$setup = @'
    lgs_ui_init();
    fm1_irq_off();
    lgs_live_layers_begin();
    lgs_diagnostic_voices = 1u;
    for (uint32_t p = 0; p < 3u; p++) lgs_live_layer(p, 31u, 1u, 80u, 0, 0, 0);
    smk_controller_active = 0u;
    { int32_t warmup[2u * CTL]; for (uint32_t n = 0; n < 80u; n++) { memset(warmup, 0, sizeof warmup); engine_audio(warmup, CTL); } }
    for (uint32_t p = 0; p < 3u; p++) for (uint32_t k = 0; k < 4u; k++) voice_trigger(p, 60u + k * 2u, 100u);
    fm1_irq_on();
'@
$text = if ($NoTestNotes) { $text } else { $text.Replace('    lgs_ui_init();', $setup.TrimEnd()) }
if (-not $KeepUi) { $text = $text.Replace('        lgs_frame();', '        /* Hold the diagnostic notes in this emulator-only copy. */') }
[IO.File]::WriteAllText($app, $text, [Text.UTF8Encoding]::new($false))
Write-Output "EMULATOR-ONLY FM audio probe; do not install: $boot"
