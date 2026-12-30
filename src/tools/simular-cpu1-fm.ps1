# SPDX-License-Identifier: GPL-3.0-only
# Turn the isolated context experiment into a private-state FM6 host prototype.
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
$fm = Join-Path $out 'firmware/src/lgs_eng_fm6.h'
$text = [IO.File]::ReadAllText($fm)
$text = Replace-Once $text 'static fm6_note_t fm6_notes[NV];' 'static fm6_note_t fm6_notes[2u * NV];'
$text = Replace-Once $text 'fm6_mbus[v->vi & 1u]' 'fm6_mbus[v->vi >= NV ? 1u : 0u]'
[IO.File]::WriteAllText($fm, $text, [Text.UTF8Encoding]::new($false))
$adapter = Join-Path $out 'firmware/src/lgs_engine_adapter.h'
$text = [IO.File]::ReadAllText($adapter).Replace("`r`n", "`n")
$text = Replace-Once $text ("static void lgs_voice_render(voice_t *v, int32_t *out)`n{`n    uint32_t vi = (uint32_t)(v - vc);") ("static void lgs_voice_render_state(voice_t *v, int32_t *out, uint32_t vi, uint32_t engine_vi)`n{")
$text = Replace-Once $text '        cv.vi = vi;' '        cv.vi = engine_vi;'
$wrapper = @'
static void lgs_voice_render(voice_t *v, int32_t *out)
{
    uint32_t vi = (uint32_t)(v - vc);
    lgs_voice_render_state(v, out, vi, vi);
}

'@
$text = Replace-Once $text 'static void lgs_engine_reset(uint32_t part)' ($wrapper + 'static void lgs_engine_reset(uint32_t part)')
[IO.File]::WriteAllText($adapter, $text, [Text.UTF8Encoding]::new($false))
$engine = Join-Path $out 'firmware/src/obv_engine.h'
$text = [IO.File]::ReadAllText($engine)
$start = $text.IndexOf('#include <pthread.h>')
$end = $text.IndexOf('static void engine_audio(int32_t *out, uint32_t n)', $start)
if ($start -lt 0 -or $end -lt $start) { throw 'Host thread helper not found' }
$helper = @'
#include <pthread.h>
#include <stdlib.h>
static unsigned experiment_thread_jobs, experiment_thread_fallbacks, experiment_main_voices, experiment_worker_voices;
static voice_t experiment_private_voice[NV];
static void experiment_fm_save(unsigned i);
static void experiment_fm_commit(unsigned i);
static void experiment_fm_render(unsigned i, int32_t *out);
typedef struct { uint8_t *selected; int32_t (*out)[2u * CTL]; pthread_barrier_t *gate; unsigned inject; } experiment_job_t;
static void *experiment_worker(void *raw)
{
    experiment_job_t *job = raw;
    unsigned done = 0;
    if (job->gate) pthread_barrier_wait(job->gate);
    for (unsigned i = 0; i < NV; i++) if (job->selected[i]) {
        experiment_worker_voices++;
        experiment_fm_render(i, job->out[i]);
        if (job->inject && ++done >= job->inject) return (void *)1;
    }
    return 0;
}
'@
$text = $text.Substring(0, $start) + $helper + "`n" + $text.Substring($end)
$start = $text.IndexOf('        pthread_barrier_t gate;')
$end = $text.IndexOf('        for (v = 0; v < NV; v++) if (pending[v]) {', $start)
if ($start -lt 0 -or $end -lt $start) { throw 'Host dispatch not found' }
$dispatch = @'
        uint8_t selected[NV] = {0};
        unsigned ordinal = 0, count = 0;
        for (v = 0; v < NV; v++) if (pending[v] && obv_voice_engine[v] == OBV_FM6) {
            if (ordinal++ & 1u) { selected[v] = 1; experiment_fm_save(v); count++; }
        }
        pthread_barrier_t gate; if (pthread_barrier_init(&gate, 0, 2u)) abort();
        const char *failure = getenv("LGS_FM_FAULT");
        experiment_job_t job = {selected, batch_out, &gate, failure && experiment_thread_jobs % 19u == 0u ? 1u : 0u};
        pthread_t thread; int created = count && pthread_create(&thread, 0, experiment_worker, &job) == 0;
        if (created) { experiment_thread_jobs++; pthread_barrier_wait(&gate); }
        else job.gate = 0;
        for (v = 0; v < NV; v++) if (pending[v] && (!created || !selected[v])) {
            experiment_main_voices++;
            if (obv_engines[obv_voice_engine[v]]->render)
                obv_engines[obv_voice_engine[v]]->render(&vc[v], batch_out[v]);
            else voice_render(&vc[v], batch_out[v]);
        }
        if (created) {
            void *result = 0; if (pthread_join(thread, &result)) abort();
            if (result) experiment_thread_fallbacks++;
            for (v = 0; v < NV; v++) if (selected[v]) {
                if (result) { memset(batch_out[v], 0, sizeof batch_out[v]); obv_engines[obv_voice_engine[v]]->render(&vc[v], batch_out[v]); }
                else experiment_fm_commit(v);
            }
        }
        pthread_barrier_destroy(&gate);
'@
$text = $text.Substring(0, $start) + $dispatch + "`n" + $text.Substring($end)
[IO.File]::WriteAllText($engine, $text, [Text.UTF8Encoding]::new($false))
$app = Join-Path $out 'firmware/src/lgs_app.c'
$text = [IO.File]::ReadAllText($app)
$functions = @'
static void experiment_fm_save(unsigned i) { experiment_private_voice[i] = vc[i]; fm6_notes[NV + i] = fm6_notes[i]; }
static void experiment_fm_commit(unsigned i) { vc[i] = experiment_private_voice[i]; fm6_notes[i] = fm6_notes[NV + i]; }
static void experiment_fm_render(unsigned i, int32_t *out) { lgs_voice_render_state(&experiment_private_voice[i], out, i, NV + i); }

'@
$text = Replace-Once $text 'static void app_main(void)' ($functions + 'static void app_main(void)')
[IO.File]::WriteAllText($app, $text, [Text.UTF8Encoding]::new($false))
foreach ($dir in @($out, (Join-Path $out 'reference'))) {
    $test = Join-Path $dir 'tools/provar-grupos-host.c'
    $text = [IO.File]::ReadAllText($test)
    $text = Replace-Once $text '{7,62,132}' '{31,62,132}'
    $text = Replace-Once $text '    for (unsigned b = 0; b < 400; b++) {' ("#if defined(LGS_DEBUG_VOICE_POOL)`n    lgs_diagnostic_voices = 1u;`n#endif`n    for (unsigned b = 0; b < 400; b++) {")
    $text = Replace-Once $text '    if (fclose(out)) return 6;' ("    if (fwrite(vc, sizeof vc, 1, out) != 1 || fwrite(fm6_notes, sizeof fm6_notes[0] * NV, 1, out) != 1) return 5;`n    if (fclose(out)) return 6;")
    $text = Replace-Once $text '    if (!experiment_thread_jobs || experiment_thread_fallbacks || !experiment_main_voices || !experiment_worker_voices) return 7;' '    if (!experiment_thread_jobs || !experiment_main_voices || !experiment_worker_voices || (getenv("LGS_FM_FAULT") && !experiment_thread_fallbacks)) return 7;'
    [IO.File]::WriteAllText($test, $text, [Text.UTF8Encoding]::new($false))
}
$script = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'avaliar-cpu1-fm.sh')).Replace("`r`n", "`n")
[IO.File]::WriteAllText((Join-Path $out 'tools/avaliar-cpu1-fm.sh'), $script, [Text.UTF8Encoding]::new($false))
Write-Output "Host-only private FM6 experiment: $out"
