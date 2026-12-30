# SPDX-License-Identifier: GPL-3.0-only
param([string]$ExperimentName = 'isolamento-vozes', [switch]$SplitFmScratch, [switch]$VoiceContext, [switch]$BatchVoices, [switch]$AlternateBatchOrder, [switch]$HostThreads, [switch]$StartBarrier, [switch]$FaultAfterVoice, [switch]$ClearFaultOutput, [switch]$CheckpointFault, [switch]$CompactCheckpoint, [ValidateRange(0,6000)][int]$FaultJob = 800, [ValidateRange(1,8)][int]$FaultVoiceCount = 1)
$ErrorActionPreference = 'Stop'
if ($VoiceContext -and -not $SplitFmScratch) { throw 'VoiceContext requires SplitFmScratch' }
if ($BatchVoices -and -not $VoiceContext) { throw 'BatchVoices requires VoiceContext and SplitFmScratch' }
if ($AlternateBatchOrder -and -not $BatchVoices) { throw 'AlternateBatchOrder requires BatchVoices' }
if ($HostThreads -and (-not $BatchVoices -or $AlternateBatchOrder)) { throw 'HostThreads requires BatchVoices and a fixed group assignment' }
if ($StartBarrier -and -not $HostThreads) { throw 'StartBarrier requires HostThreads' }
if ($FaultAfterVoice -and -not $StartBarrier) { throw 'FaultAfterVoice requires StartBarrier' }
if ($ClearFaultOutput -and -not $FaultAfterVoice) { throw 'ClearFaultOutput requires FaultAfterVoice' }
if ($CheckpointFault -and -not $ClearFaultOutput) { throw 'CheckpointFault requires ClearFaultOutput' }
if ($CompactCheckpoint -and -not $CheckpointFault) { throw 'CompactCheckpoint requires CheckpointFault' }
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
if ($HostThreads) {
    $reference = Join-Path $out 'reference'
    New-Item -ItemType Directory -Force -Path $reference | Out-Null
    tar -xf (Join-Path $out 'source.tar') -C $reference
    if ($LASTEXITCODE -ne 0) { throw 'reference extraction failed' }
    foreach ($base in @($out, $reference)) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'provar-grupos-host.c') -Destination (Join-Path $base 'tools/provar-grupos-host.c')
        $app = Join-Path $base 'firmware/src/lgs_app.c'
        $hostApp = [System.IO.File]::ReadAllText($app)
        $hostApp = $hostApp.Replace('#if !defined(OBV_WASM)', '#if !defined(OBV_WASM) && !defined(OBV_HOST)')
        $hostApp = $hostApp.Replace('#if defined(OBV_WASM)', '#if defined(OBV_WASM) || defined(OBV_HOST)')
        [System.IO.File]::WriteAllText($app, $hostApp, [System.Text.UTF8Encoding]::new($false))
    }
    $hostScript = [System.IO.File]::ReadAllText((Join-Path $PSScriptRoot 'avaliar-threads-host.sh')).Replace("`r`n", "`n")
    [System.IO.File]::WriteAllText((Join-Path $out 'tools/avaliar-threads-host.sh'), $hostScript, [System.Text.UTF8Encoding]::new($false))
    $referenceEngine = Join-Path $reference 'firmware/src/obv_engine.h'
    $r = [System.IO.File]::ReadAllText($referenceEngine)
    $r = $r.Replace('const uint32_t max_frames = FS / 2u, fade_frames = FS * 30u / 1000u;', 'const uint32_t max_frames = FS * 150u / 1000u, fade_frames = FS * 30u / 1000u;')
    [System.IO.File]::WriteAllText($referenceEngine, $r, [System.Text.UTF8Encoding]::new($false))
}
$engine = Join-Path $out 'firmware/src/obv_engine.h'
$original = [System.IO.File]::ReadAllText($engine)
$release = 'const uint32_t max_frames = FS / 2u, fade_frames = FS * 30u / 1000u;'
$currentRelease = 'const uint32_t max_frames = FS * 150u / 1000u, fade_frames = FS * 30u / 1000u;'
if ($original.Contains($currentRelease)) { $release = $currentRelease }
$block = '            voice_block(&vc[v], v);'
$adapted = '                obv_engines[obv_voice_engine[v]]->render(&vc[v], bus[p] + 2u * b);'
$analog = '            else voice_render(&vc[v], bus[p] + 2u * b);'
foreach ($anchor in @($release, $block, $adapted, $analog)) {
    if (-not $original.Contains($anchor)) { throw 'Voice renderer source no longer matches experiment assumptions' }
}
$original = $original.Replace($release, 'const uint32_t max_frames = FS * 150u / 1000u, fade_frames = FS * 30u / 1000u;')
$fm = Join-Path $out 'firmware/src/lgs_eng_fm6.h'
$fmOriginal = [System.IO.File]::ReadAllText($fm)
$fmScratch = 'fm6_note_compute(n, p, bus, fm6_mbus[0],'
if ($SplitFmScratch -and -not $fmOriginal.Contains($fmScratch)) { throw 'FM scratch source no longer matches experiment assumptions' }
$adapter = Join-Path $out 'firmware/src/lgs_engine_adapter.h'
$org = Join-Path $out 'firmware/src/lgs_eng_org.h'
$voc = Join-Path $out 'firmware/src/lgs_eng_voc.h'
$adapterOriginal = [System.IO.File]::ReadAllText($adapter)
$orgOriginal = [System.IO.File]::ReadAllText($org)
$vocOriginal = [System.IO.File]::ReadAllText($voc)
if ($SplitFmScratch) {
    $sim = Join-Path $out 'web/sim/sim.c'
    $simOriginal = [System.IO.File]::ReadAllText($sim)
    $anchor = 'EXPORT uint32_t sim_vnote('
    if (-not $simOriginal.Contains($anchor)) { throw 'Simulator source no longer matches experiment assumptions' }
    $probe = 'EXPORT void sim_experimental_fm6_algorithm(uint32_t p, uint32_t a) { if (p < 3u && a < 32u) live_p[p].v[LGS_E_SLOT[0]] = (uint8_t)(a + 1u); }' + "`n" + 'EXPORT uint32_t sim_experimental_fm6_active_alg(uint32_t p) { return p < 3u ? fm6_eff[p].alg : 255u; }' + "`n" + $anchor
    [System.IO.File]::WriteAllText($sim, $simOriginal.Replace($anchor, $probe), [System.Text.UTF8Encoding]::new($false))
}
$zig = Join-Path $workspace 'ferramentas_smk/web-toolchain/zig-x86_64-windows-0.17.1/zig.exe'
$wasmopt = Join-Path $workspace 'ferramentas_smk/web-toolchain/binaryen-version_133/bin/wasm-opt.exe'
foreach ($variant in @('original', 'isolado')) {
    $text = $original
    if ($variant -eq 'isolado' -and -not $BatchVoices) {
        $text = $text.Replace($block, $block + "`n" + '            int32_t isolate_bus[2u * CTL] = {0};')
        $text = $text.Replace($adapted, '                obv_engines[obv_voice_engine[v]]->render(&vc[v], isolate_bus);')
        $text = $text.Replace($analog, '            else voice_render(&vc[v], isolate_bus);' + "`n" + '            for (uint32_t j = 0; j < 2u * CTL; j++) bus[p][2u * b + j] += isolate_bus[j];')
    }
    if ($variant -eq 'isolado' -and $BatchVoices) {
        $before = '        for (p = 0; p < NPART; p++) { const obv_engine_ops_t *bo = obv_engines[obv_engine_track[p].active]; if (bo->block) bo->block(p); }'
        $at = $text.IndexOf($before)
        if ($at -lt 0) { throw 'Voice batch preamble no longer matches experiment assumptions' }
        $start = $text.IndexOf('        for (v = 0; v < NV; v++) {', $at)
        if ($start -lt 0) { throw 'Voice batch start no longer matches experiment assumptions' }
        $end = $text.IndexOf('        for (p = 0; p < NPART; p++) {', $start)
        if ($end -lt $start) { throw 'Voice batch end no longer matches experiment assumptions' }
        $replacement = @'
        static int32_t batch_out[NV][2u * CTL];
        uint8_t pending[NV] = {0};
        memset(batch_out, 0, sizeof batch_out);
        for (v = 0; v < NV; v++) {
            if (vc[v].ae.stage == E_IDLE && !vc[v].gate) {
                if (ui_vlevel[v]) { ui_vlevel[v] = 0; vc[v].amp0 = vc[v].amp1 = 0; }
                continue;
            }
            pending[v] = 1u;
            used |= 1u << (vc[v].part % NPART);
            voice_block(&vc[v], v);
        }
        for (uint32_t worker = 0; worker < 2u; worker++) for (v = worker; v < NV; v += 2u) if (pending[v]) {
            if (obv_engines[obv_voice_engine[v]]->render)
                obv_engines[obv_voice_engine[v]]->render(&vc[v], batch_out[v]);
            else voice_render(&vc[v], batch_out[v]);
        }
        for (v = 0; v < NV; v++) if (pending[v]) {
            p = vc[v].part % NPART;
            for (uint32_t j = 0; j < 2u * CTL; j++) bus[p][2u * b + j] += batch_out[v][j];
        }
'@
        if ($AlternateBatchOrder) {
            $oldOrder = 'for (uint32_t worker = 0; worker < 2u; worker++) for (v = worker; v < NV; v += 2u)'
            if (-not $replacement.Contains($oldOrder)) { throw 'Voice batch order no longer matches experiment assumptions' }
            $replacement = $replacement.Replace($oldOrder, 'for (uint32_t turn = 0; turn < 2u; turn++) for (v = turn ^ ((eng_t >> 5) & 1u); v < NV; v += 2u)')
        }
        if ($HostThreads) {
            $workerStart = $replacement.IndexOf('        for (uint32_t worker = 0;')
            if ($workerStart -lt 0) { throw 'Voice thread start anchor missing' }
            $mergeStart = $replacement.IndexOf('        for (v = 0; v < NV; v++) if (pending[v]) {', $workerStart)
            if ($mergeStart -lt $workerStart) { throw 'Voice thread merge anchor missing' }
            $parallel = @'
        experiment_job_t job = {pending, batch_out};
        pthread_t thread;
        int created = pthread_create(&thread, 0, experiment_worker, &job) == 0;
        if (created) experiment_thread_jobs++; else experiment_thread_fallbacks++;
        for (v = 0; v < NV; v += 2u) if (pending[v]) {
            experiment_main_voices++;
            if (obv_engines[obv_voice_engine[v]]->render)
                obv_engines[obv_voice_engine[v]]->render(&vc[v], batch_out[v]);
            else voice_render(&vc[v], batch_out[v]);
        }
        if (created) { if (pthread_join(thread, 0)) abort(); }
        else experiment_worker(&job);
'@
            if ($StartBarrier) {
                $parallel = $parallel.Replace('experiment_job_t job = {pending, batch_out};', 'pthread_barrier_t gate; if (pthread_barrier_init(&gate, 0, 2u)) abort(); experiment_job_t job = {pending, batch_out, &gate};')
                $parallel = $parallel.Replace('if (created) experiment_thread_jobs++; else experiment_thread_fallbacks++;', 'if (created) { experiment_thread_jobs++; pthread_barrier_wait(&gate); } else { experiment_thread_fallbacks++; job.gate = 0; }')
                $parallel = $parallel.Replace('else experiment_worker(&job);', 'else experiment_worker(&job);' + "`n" + '        pthread_barrier_destroy(&gate);')
            }
            if ($FaultAfterVoice) {
                $parallel = $parallel.Replace('experiment_job_t job = {pending, batch_out, &gate};', "experiment_job_t job = {pending, batch_out, &gate, experiment_thread_jobs == ${FaultJob}u};")
                $parallel = $parallel.Replace('if (created) { if (pthread_join(thread, 0)) abort(); }', 'if (created) { void *status = 0; if (pthread_join(thread, &status)) abort(); if (status) { job.gate = 0; job.inject = 0; experiment_worker(&job); } }')
                if ($ClearFaultOutput) { $parallel = $parallel.Replace('if (status) { job.gate = 0;', 'if (status) { for (uint32_t j = 1u; j < NV; j += 2u) memset(batch_out[j], 0, sizeof batch_out[j]); job.gate = 0;') }
                if ($CheckpointFault) {
                    $parallel = $parallel.Replace('pthread_t thread;', 'experiment_checkpoint_save(pending); pthread_t thread;')
                    $parallel = $parallel.Replace('job.gate = 0; job.inject = 0; experiment_worker(&job);', 'experiment_checkpoint_restore(pending); experiment_restores++; job.gate = 0; job.inject = 0; experiment_worker(&job);')
                }
            }
            $replacement = $replacement.Substring(0, $workerStart) + $parallel + "`n" + $replacement.Substring($mergeStart)
        }
        $text = $text.Substring(0, $start) + $replacement + "`n" + $text.Substring($end)
        if ($HostThreads) {
            $audioAnchor = 'static void engine_audio(int32_t *out, uint32_t n)'
            if (-not $text.Contains($audioAnchor)) { throw 'Host thread helper anchor missing' }
            $helper = @'
#include <pthread.h>
typedef struct { uint8_t *pending; int32_t (*out)[2u * CTL]; } experiment_job_t;
static unsigned experiment_thread_jobs, experiment_thread_fallbacks, experiment_main_voices, experiment_worker_voices;
static void *experiment_worker(void *raw)
{
    experiment_job_t *job = (experiment_job_t *)raw;
    for (uint32_t i = 1u; i < NV; i += 2u) if (job->pending[i]) {
        experiment_worker_voices++;
        if (obv_engines[obv_voice_engine[i]]->render)
            obv_engines[obv_voice_engine[i]]->render(&vc[i], job->out[i]);
        else voice_render(&vc[i], job->out[i]);
    }
    return 0;
}
'@
            if ($StartBarrier) {
                $helper = $helper.Replace('uint8_t *pending; int32_t (*out)[2u * CTL];', 'uint8_t *pending; int32_t (*out)[2u * CTL]; pthread_barrier_t *gate;')
                $helper = $helper.Replace('experiment_job_t *job = (experiment_job_t *)raw;', 'experiment_job_t *job = (experiment_job_t *)raw;' + "`n" + '    if (job->gate) pthread_barrier_wait(job->gate);')
            }
            if ($FaultAfterVoice) {
                $helper = $helper.Replace('pthread_barrier_t *gate;', 'pthread_barrier_t *gate; int inject;')
                $helper = $helper.Replace('experiment_thread_fallbacks, experiment_main_voices, experiment_worker_voices;', 'experiment_thread_fallbacks, experiment_main_voices, experiment_worker_voices, experiment_injected_failures, experiment_failure_engine_mask, experiment_failure_phase;')
                $helper = $helper.Replace('    for (uint32_t i = 1u; i < NV; i += 2u) if (job->pending[i]) {', '    uint32_t finished = 0u;' + "`n" + '    for (uint32_t i = 1u; i < NV; i += 2u) if (job->pending[i]) {')
                $helper = $helper.Replace('        else voice_render(&vc[i], job->out[i]);', '        else voice_render(&vc[i], job->out[i]);' + "`n" + "        if (job->inject) { experiment_failure_phase = (eng_t >> 4) & 1u; experiment_failure_engine_mask |= 1u << obv_voice_engine[i]; if (++finished >= ${FaultVoiceCount}u) { experiment_injected_failures++; return (void *)1; } }")
            }
            if ($CheckpointFault) {
                $helper = 'static void experiment_checkpoint_save(const uint8_t *pending);' + "`n" + 'static void experiment_checkpoint_restore(const uint8_t *pending);' + "`n" + 'static size_t experiment_checkpoint_size(void);' + "`n" + 'static unsigned experiment_restores;' + "`n" + $helper
            }
            $text = $text.Replace($audioAnchor, $helper + "`n" + $audioAnchor)
        }
    }
    [System.IO.File]::WriteAllText($engine, $text, [System.Text.UTF8Encoding]::new($false))
    $fmText = $fmOriginal
    if ($SplitFmScratch -and $variant -eq 'isolado') { $fmText = $fmText.Replace($fmScratch, 'fm6_note_compute(n, p, bus, fm6_mbus[lgs_cur_vi & 1u],') }
    $adapterText = $adapterOriginal; $orgText = $orgOriginal; $vocText = $vocOriginal
    if ($VoiceContext -and $variant -eq 'isolado') {
        $track = 'typedef struct { int16_t p[8]; } track_t;'
        $voice = 'typedef struct { uint8_t note, vel, gate, active; uint32_t ph[3]; int32_t s[8]; } cvoice_t;'
        $refresh = '    const uint8_t *v = live_p[part].v;'
        $start = '    lgs_cur_part = v->part; lgs_cur_vi = (uint32_t)(v - vc);'
        $render = '        lgs_cur_part = v->part; lgs_cur_vi = vi;'
        foreach ($anchor in @($track, $voice, $refresh, $start, $render)) { if (-not $adapterText.Contains($anchor)) { throw 'Adapter context source no longer matches experiment assumptions' } }
        $adapterText = $adapterText.Replace($track, 'typedef struct { int16_t p[8]; uint32_t part; } track_t;')
        $adapterText = $adapterText.Replace($voice, 'typedef struct { uint8_t note, vel, gate, active; uint32_t vi, ph[3]; int32_t s[8]; } cvoice_t;')
        $adapterText = $adapterText.Replace($refresh, $refresh + "`n" + '    lgs_trk[part].part = part;')
        $adapterText = $adapterText.Replace($start, '    cv.vi = (uint32_t)(v - vc);')
        $adapterText = $adapterText.Replace($render, '        cv.vi = vi;')
        $adapterText = $adapterText.Replace('lgs_cur_part = part; E->block', 'E->block')
        $adapterText = $adapterText.Replace('static uint32_t lgs_cur_part, lgs_cur_vi;       /* the voice being rendered (engines index their own state by them) */', '')
        $fmText = $fmText.Replace('lgs_cur_part', 't->part').Replace('lgs_cur_vi', 'v->vi')
        $orgText = $orgText.Replace('lgs_cur_part', 't->part').Replace('lgs_cur_vi', 'v->vi')
        $vocText = $vocText.Replace('lgs_cur_part', 't->part').Replace('lgs_cur_vi', 'v->vi')
        foreach ($textToCheck in @($adapterText, $fmText, $orgText, $vocText)) { if ($textToCheck.Contains('lgs_cur_part') -or $textToCheck.Contains('lgs_cur_vi')) { throw 'Global voice context remains in experiment' } }
    }
    [System.IO.File]::WriteAllText($fm, $fmText, [System.Text.UTF8Encoding]::new($false))
    [System.IO.File]::WriteAllText($adapter, $adapterText, [System.Text.UTF8Encoding]::new($false))
    [System.IO.File]::WriteAllText($org, $orgText, [System.Text.UTF8Encoding]::new($false))
    [System.IO.File]::WriteAllText($voc, $vocText, [System.Text.UTF8Encoding]::new($false))
    if ($CheckpointFault -and $variant -eq 'isolado') {
        $app = Join-Path $out 'firmware/src/lgs_app.c'
        $hostApp = [System.IO.File]::ReadAllText($app)
        $checkpoint = @'
typedef struct {
    voice_t voice;
    fm6_note_t fm;
    drw_vc_t organ;
    voc_vc_t vocal;
    super_state_t super;
    super_plain_state_t plain;
    uint32_t part;
} experiment_checkpoint_t;
static experiment_checkpoint_t experiment_checkpoint[(NV + 1u) / 2u];
static size_t experiment_checkpoint_size(void) { return sizeof experiment_checkpoint; }
static void experiment_checkpoint_save(const uint8_t *pending)
{
    for (uint32_t i = 1u; i < NV; i += 2u) if (pending[i]) {
        experiment_checkpoint_t *s = &experiment_checkpoint[i / 2u];
        s->part = vc[i].part % NPART; s->voice = vc[i]; s->fm = fm6_notes[i];
        s->organ = drw_v[s->part][i]; s->vocal = voc_v[i];
        s->super = super_state[i]; s->plain = super_plain_state[i];
    }
}
static void experiment_checkpoint_restore(const uint8_t *pending)
{
    for (uint32_t i = 1u; i < NV; i += 2u) if (pending[i]) {
        experiment_checkpoint_t *s = &experiment_checkpoint[i / 2u];
        vc[i] = s->voice; fm6_notes[i] = s->fm; drw_v[s->part][i] = s->organ;
        voc_v[i] = s->vocal; super_state[i] = s->super; super_plain_state[i] = s->plain;
    }
}
'@
        if ($CompactCheckpoint) {
            $checkpoint = @'
typedef struct {
    voice_t voice;
    union {
        fm6_note_t fm;
        drw_vc_t organ;
        voc_vc_t vocal;
        struct { super_state_t super; super_plain_state_t plain; } analog;
    } engine;
    uint32_t part_engine;
} experiment_compact_checkpoint_t;
static experiment_compact_checkpoint_t experiment_checkpoint[(NV + 1u) / 2u];
static size_t experiment_checkpoint_size(void) { return sizeof experiment_checkpoint; }
static void experiment_checkpoint_save(const uint8_t *pending)
{
    for (uint32_t i = 1u; i < NV; i += 2u) if (pending[i]) {
        experiment_compact_checkpoint_t *s = &experiment_checkpoint[i / 2u];
        uint32_t part = vc[i].part % NPART, engine = obv_voice_engine[i];
        s->part_engine = part | (engine << 8); s->voice = vc[i];
        switch (engine) {
        case OBV_ANALOG: s->engine.analog.super = super_state[i]; s->engine.analog.plain = super_plain_state[i]; break;
        case OBV_FM6: s->engine.fm = fm6_notes[i]; break;
        case OBV_ORG: s->engine.organ = drw_v[part][i]; break;
        case OBV_VOC: s->engine.vocal = voc_v[i]; break;
        case OBV_FM2: break;
        default: abort();
        }
    }
}
static void experiment_checkpoint_restore(const uint8_t *pending)
{
    for (uint32_t i = 1u; i < NV; i += 2u) if (pending[i]) {
        experiment_compact_checkpoint_t *s = &experiment_checkpoint[i / 2u];
        uint32_t part = s->part_engine & 255u, engine = s->part_engine >> 8;
        vc[i] = s->voice;
        switch (engine) {
        case OBV_ANALOG: super_state[i] = s->engine.analog.super; super_plain_state[i] = s->engine.analog.plain; break;
        case OBV_FM6: fm6_notes[i] = s->engine.fm; break;
        case OBV_ORG: drw_v[part][i] = s->engine.organ; break;
        case OBV_VOC: voc_v[i] = s->engine.vocal; break;
        case OBV_FM2: break;
        default: abort();
        }
    }
}
'@
        }
        [System.IO.File]::WriteAllText($app, $hostApp + "`n" + $checkpoint, [System.Text.UTF8Encoding]::new($false))
    }
    if (-not $HostThreads) {
        & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $out 'web/sim/build.ps1') -Voices 16 -DebugVoicePool -ZigPath $zig -WasmOptPath $wasmopt
        if ($LASTEXITCODE -ne 0) { throw "WASM build failed for $variant" }
        Copy-Item -LiteralPath (Join-Path $out 'build/sim-site/lgs.wasm') -Destination (Join-Path $out "$variant.wasm")
    }
}
Write-Output "Experimental per-voice source variants: $out"
