# SPDX-License-Identifier: GPL-3.0-only
# Host-only transaction experiment; never changes firmware sources or accesses hardware.
param([string]$ExperimentName = 'cpu1-analog')
$ErrorActionPreference = 'Stop'
$src = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$out = Join-Path $src ('build/polyphony-experiments/' + $ExperimentName)
if (Test-Path -LiteralPath $out) { throw "Experiment already exists: $out" }
New-Item -ItemType Directory -Path $out | Out-Null
Push-Location $src
try {
    git archive --format=tar --output (Join-Path $out 'source.tar') HEAD
    if ($LASTEXITCODE -ne 0) { throw 'git archive failed' }
    foreach ($dir in @($out, (Join-Path $out 'reference'))) {
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
        tar -xf (Join-Path $out 'source.tar') -C $dir
        if ($LASTEXITCODE -ne 0) { throw 'archive extraction failed' }
        $app = Join-Path $dir 'firmware/src/lgs_app.c'
        $text = [IO.File]::ReadAllText($app).Replace('#if !defined(OBV_WASM)', '#if !defined(OBV_WASM) && !defined(OBV_HOST)').Replace('#if defined(OBV_WASM)', '#if defined(OBV_WASM) || defined(OBV_HOST)')
        [IO.File]::WriteAllText($app, $text, [Text.UTF8Encoding]::new($false))
        $test = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'provar-grupos-host.c'))
        $test = $test.Replace('{{95,31,105}, {7,62,132}, {31,31,31}, {346,31,105}}', '{{95,31,105}, {95,95,95}, {95,62,132}, {95,31,95}}')
        $test = $test.Replace('    for (unsigned b = 0; b < 400; b++) {', '    if (scene == 3u) live_p[0].v[P_O1_WAVE] = W_SUPER;' + "`n" + '    for (unsigned b = 0; b < 400; b++) {')
        $test = $test.Replace('    if (fclose(out)) return 6;', '    if (fwrite(vc, sizeof vc, 1, out) != 1 || fwrite(super_state, sizeof super_state, 1, out) != 1 || fwrite(super_plain_state, sizeof super_plain_state, 1, out) != 1) return 5;' + "`n" + '    if (fclose(out)) return 6;')
        $test = $test.Replace('    if (!experiment_thread_jobs || experiment_thread_fallbacks || !experiment_main_voices || !experiment_worker_voices) return 7;', '    if (!experiment_thread_jobs || !experiment_main_voices || !experiment_worker_voices) return 7;')
        $test = $test.Replace('    fprintf(stderr, "thread_jobs=%u thread_fallbacks=%u main_voices=%u worker_voices=%u\n", experiment_thread_jobs, experiment_thread_fallbacks, experiment_main_voices, experiment_worker_voices);', '    fprintf(stderr, "thread_jobs=%u thread_fallbacks=%u main_voices=%u worker_voices=%u worker_super=%u\n", experiment_thread_jobs, experiment_thread_fallbacks, experiment_main_voices, experiment_worker_voices, experiment_worker_super);')
        [IO.File]::WriteAllText((Join-Path $dir 'tools/provar-grupos-host.c'), $test, [Text.UTF8Encoding]::new($false))
    }
} finally { Pop-Location }
$engine = Join-Path $out 'firmware/src/obv_engine.h'
$text = [IO.File]::ReadAllText($engine)
$old = 'static void voice_render(voice_t *v, int32_t *out)'
$state = 'static void voice_render_state(voice_t *v, int32_t *out, super_state_t *ss, super_plain_state_t *ps)'
$end = '#include "obv_drums.h"'
foreach ($anchor in @($old, $end, '    super_state_t *ss = &super_state[v - vc];', '    super_plain_state_t *ps = &super_plain_state[v - vc];')) { if (-not $text.Contains($anchor)) { throw "Missing renderer anchor: $anchor" } }
$text = $text.Replace($old, $state).Replace('    super_state_t *ss = &super_state[v - vc];', '').Replace('    super_plain_state_t *ps = &super_plain_state[v - vc];', '')
$wrapper = @'
static void voice_render(voice_t *v, int32_t *out)
{
    uint32_t i = (uint32_t)(v - vc);
    voice_render_state(v, out, &super_state[i], &super_plain_state[i]);
}

'@
$text = $text.Replace($end, $wrapper + $end)
$anchor = 'static void engine_audio(int32_t *out, uint32_t n)'
$helper = @'
#include <pthread.h>
#include <stdlib.h>
static unsigned experiment_thread_jobs, experiment_thread_fallbacks, experiment_main_voices, experiment_worker_voices, experiment_worker_super;
typedef struct {
    uint8_t selected[NV];
    voice_t voice[NV];
    super_state_t super[NV];
    super_plain_state_t plain[NV];
    int32_t out[NV][2u * CTL];
    unsigned inject;
} experiment_private_job_t;
static void *experiment_private_worker(void *raw)
{
    experiment_private_job_t *job = raw;
    unsigned done = 0;
    for (unsigned i = 0; i < NV; i++) if (job->selected[i]) {
        if (pt[job->voice[i].part].w1 == W_SUPER) experiment_worker_super++;
        voice_render_state(&job->voice[i], job->out[i], &job->super[i], &job->plain[i]);
        if (job->inject && ++done == job->inject) return (void *)1;
    }
    return 0;
}
'@
if (-not $text.Contains($anchor)) { throw 'Missing engine_audio anchor' }
$text = $text.Replace($anchor, $helper + "`n" + $anchor)
$preamble = '        for (p = 0; p < NPART; p++) { const obv_engine_ops_t *bo = obv_engines[obv_engine_track[p].active]; if (bo->block) bo->block(p); }'
$at = $text.IndexOf($preamble)
$start = $text.IndexOf('        for (v = 0; v < NV; v++) {', $at)
$finish = $text.IndexOf('        for (p = 0; p < NPART; p++) {', $start)
if ($at -lt 0 -or $start -lt $at -or $finish -lt $start) { throw 'Missing voice loop anchors' }
$parallel = @'
        static experiment_private_job_t job;
        static int32_t local_out[NV][2u * CTL];
        uint8_t active[NV] = {0};
        unsigned analog_count = 0, ordinal = 0, selected = 0;
        memset(&job, 0, sizeof job); memset(local_out, 0, sizeof local_out);
        for (v = 0; v < NV; v++) {
            if (vc[v].ae.stage == E_IDLE && !vc[v].gate) {
                if (ui_vlevel[v]) { ui_vlevel[v] = 0; vc[v].amp0 = vc[v].amp1 = 0; }
                continue;
            }
            active[v] = 1; used |= 1u << (vc[v].part % NPART);
            voice_block(&vc[v], v);
            if (!obv_engines[obv_voice_engine[v]]->render) analog_count++;
        }
        for (v = 0; v < NV; v++) if (active[v] && !obv_engines[obv_voice_engine[v]]->render) {
            if ((ordinal++ & 1u) && analog_count >= 2u) {
                job.selected[v] = 1; selected++;
                job.voice[v] = vc[v]; job.super[v] = super_state[v]; job.plain[v] = super_plain_state[v];
            }
        }
        pthread_t worker;
        int created = 0;
        if (selected) {
            const char *fault = getenv("LGS_ANALOG_FAULT");
            if (fault && experiment_thread_jobs % 19u == 0u) job.inject = (unsigned)atoi(fault);
            created = pthread_create(&worker, 0, experiment_private_worker, &job) == 0;
            if (created) experiment_thread_jobs++; else experiment_thread_fallbacks++;
        }
        for (v = 0; v < NV; v++) if (active[v] && (!created || !job.selected[v])) {
            experiment_main_voices++;
            if (obv_engines[obv_voice_engine[v]]->render)
                obv_engines[obv_voice_engine[v]]->render(&vc[v], local_out[v]);
            else voice_render(&vc[v], local_out[v]);
        }
        if (created) {
            void *result = 0;
            if (pthread_join(worker, &result)) abort();
            for (v = 0; v < NV; v++) if (job.selected[v]) {
                experiment_worker_voices++;
                if (result) voice_render(&vc[v], local_out[v]);
                else { vc[v] = job.voice[v]; super_state[v] = job.super[v]; super_plain_state[v] = job.plain[v]; memcpy(local_out[v], job.out[v], sizeof local_out[v]); }
            }
            if (result) experiment_thread_fallbacks++;
        }
        for (v = 0; v < NV; v++) if (active[v]) {
            p = vc[v].part % NPART;
            for (uint32_t j = 0; j < 2u * CTL; j++) bus[p][2u * b + j] += local_out[v][j];
        }
'@
$text = $text.Substring(0, $start) + $parallel + "`n" + $text.Substring($finish)
[IO.File]::WriteAllText($engine, $text, [Text.UTF8Encoding]::new($false))
$script = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'avaliar-cpu1-analog.sh')).Replace("`r`n", "`n")
[IO.File]::WriteAllText((Join-Path $out 'tools/avaliar-cpu1-analog.sh'), $script, [Text.UTF8Encoding]::new($false))
Write-Output "Host-only private analog experiment: $out"
