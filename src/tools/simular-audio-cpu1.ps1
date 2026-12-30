# SPDX-License-Identifier: GPL-3.0-only
# Extend an isolated CPU1 boot probe for emulator-only audio experiments.
param([Parameter(Mandatory=$true)][string]$BootRoot, [Parameter(Mandatory=$true)][string]$AnalogRoot, [switch]$SerialReference, [switch]$Mixed)
$ErrorActionPreference = 'Stop'
$src = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$experiments = (Resolve-Path (Join-Path $src 'build/polyphony-experiments')).Path.TrimEnd('\') + '\'
$boot = (Resolve-Path -LiteralPath $BootRoot).Path
$analog = (Resolve-Path -LiteralPath $AnalogRoot).Path
foreach ($dir in @($boot, $analog)) { if (-not $dir.StartsWith($experiments, [StringComparison]::OrdinalIgnoreCase)) { throw 'Only isolated experiment directories are allowed' } }
$engine = Join-Path $boot 'firmware/src/obv_engine.h'
$text = [IO.File]::ReadAllText((Join-Path $analog 'firmware/src/obv_engine.h'))
$start = $text.IndexOf('#include <pthread.h>')
$end = $text.IndexOf('static void engine_audio(int32_t *out, uint32_t n)', $start)
if ($start -lt 0 -or $end -lt $start) { throw 'Host helper not found' }
$helper = @'
typedef struct {
    uint8_t selected[NV];
    voice_t voice[NV];
    super_state_t super[NV];
    super_plain_state_t plain[NV];
    int32_t out[NV][2u * CTL];
} experiment_private_job_t;
static experiment_private_job_t experiment_cpu1_job_data __attribute__((section(".pool"), aligned(64)));
static volatile uint32_t experiment_cpu1_audio_jobs __attribute__((used));
static volatile uint32_t experiment_cpu1_audio_voices __attribute__((used));
static volatile uint32_t experiment_cpu1_audio_fallbacks __attribute__((used));
static void experiment_cpu1_audio_worker(uint32_t unused)
{
    experiment_private_job_t *job = &experiment_cpu1_job_data;
    (void)unused;
    for (unsigned i = 0; i < NV; i++) if (job->selected[i])
        voice_render_state(&job->voice[i], job->out[i], &job->super[i], &job->plain[i]);
}
'@
$text = $text.Substring(0, $start) + $helper + "`n" + $text.Substring($end)
$text = $text.Replace('        static experiment_private_job_t job;', '        experiment_private_job_t *jobp = &experiment_cpu1_job_data;' + "`n" + '        #define job (*jobp)')
$start = $text.IndexOf('        pthread_t worker;')
$end = $text.IndexOf('        for (v = 0; v < NV; v++) if (active[v]) {', $start)
if ($start -lt 0 -or $end -lt $start) { throw 'Host dispatch not found' }
$dispatch = @'
        int created = selected && fm1_mc_run(experiment_cpu1_audio_worker, 0u);
        if (created) experiment_cpu1_audio_jobs++;
        for (v = 0; v < NV; v++) if (active[v] && (!created || !job.selected[v])) {
            if (obv_engines[obv_voice_engine[v]]->render)
                obv_engines[obv_voice_engine[v]]->render(&vc[v], local_out[v]);
            else voice_render(&vc[v], local_out[v]);
        }
        if (created) {
            int failed = fm1_mc_wait();
            if (failed) experiment_cpu1_audio_fallbacks++;
            for (v = 0; v < NV; v++) if (job.selected[v]) {
                experiment_cpu1_audio_voices++;
                if (failed) voice_render(&vc[v], local_out[v]);
                else { vc[v] = job.voice[v]; super_state[v] = job.super[v]; super_plain_state[v] = job.plain[v]; memcpy(local_out[v], job.out[v], sizeof local_out[v]); }
            }
        }
'@
$text = $text.Substring(0, $start) + $dispatch + "`n" + $text.Substring($end)
if ($SerialReference) { $text = $text.Replace('int created = selected && fm1_mc_run(experiment_cpu1_audio_worker, 0u);', 'int created = 0; (void)selected;') }
$merge = '            for (uint32_t j = 0; j < 2u * CTL; j++) bus[p][2u * b + j] += local_out[v][j];'
if (-not $text.Contains($merge)) { throw 'Voice output merge not found' }
$text = $text.Replace($merge, $merge + "`n" + '            #undef job')
if ($text.Contains('pthread') -or $text.Contains('experiment_thread_') -or $text.Contains('getenv(')) { throw 'Host-only code remains in target experiment' }
[IO.File]::WriteAllText($engine, $text, [Text.UTF8Encoding]::new($false))
$app = Join-Path $boot 'firmware/src/lgs_app.c'
$text = [IO.File]::ReadAllText($app)
$anchor = '    lgs_ui_init();'
if (-not $text.Contains($anchor)) { throw 'Application startup anchor not found' }
$setup = @'
    lgs_ui_init();
    fm1_irq_off();
    lgs_live_layers_begin();
    for (uint32_t p = 0; p < 3u; p++) {
        lgs_live_layer(p, 31u, 1u, 80u, 0, 0, 0);
        sound_defaults(&cur.line[p].s, 95u); part_apply(p, &cur.line[p].s, 80u);
    }
    smk_controller_active = 0u;
    { int32_t warmup[2u * CTL]; for (uint32_t n = 0; n < 80u; n++) { memset(warmup, 0, sizeof warmup); engine_audio(warmup, CTL); } }
    for (uint32_t k = 0; k < 4u; k++) voice_trigger(0u, 60u + k * 2u, 100u);
    fm1_irq_on();
'@
if ($Mixed) {
    $setup = $setup.Replace('sound_defaults(&cur.line[p].s, 95u);', 'sound_defaults(&cur.line[p].s, p == 0u ? 95u : p == 1u ? 31u : 132u);')
    $setup = $setup.Replace('for (uint32_t k = 0; k < 4u; k++) voice_trigger(0u, 60u + k * 2u, 100u);', 'for (uint32_t p = 0; p < 3u; p++) for (uint32_t k = 0; k < 4u; k++) voice_trigger(p, 60u + k * 2u, 100u);')
}
$text = $text.Replace($anchor, $setup.TrimEnd())
$text = $text.Replace('        lgs_frame();', '        /* Hold the diagnostic notes in this emulator-only copy. */')
[IO.File]::WriteAllText($app, $text, [Text.UTF8Encoding]::new($false))
Write-Output "EMULATOR-ONLY analog audio probe; do not install: $boot"
