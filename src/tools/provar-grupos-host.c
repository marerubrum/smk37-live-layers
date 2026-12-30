/* SPDX-License-Identifier: GPL-3.0-only */
/* Native-only harness for a copied source tree; never built for the device. */
#define main lgs_original_host_main
#include "../firmware/src/lgs_app.c"
#undef main

int main(int argc, char **argv)
{
    static const unsigned scenes[][3] = {{95,31,105}, {7,62,132}, {31,31,31}, {346,31,105}};
    int32_t audio[2u * HALF_FRAMES];
    if (argc != 3) return 2;
    unsigned scene = (unsigned)atoi(argv[2]);
    unsigned nscenes = sizeof scenes / sizeof scenes[0];
    if (scene >= 2u * nscenes + 2u) return 2;
    int organOnly = scene >= 2u * nscenes;
    int stress = organOnly ? scene == 2u * nscenes + 1u : scene >= nscenes;
    scene %= nscenes;
    FILE *out = fopen(argv[1], "wb");
    if (!out) return 3;
    engine_init(); lgs_midi_bridge_init(); lgs_ui_init(); lgs_live_layers_begin();
    for (unsigned p = 0; p < 3; p++) {
        if (!lgs_live_layer(p, 31, 1, 80, 0, 0, 0)) return 4;
        unsigned patch = organOnly ? 62u : scenes[scene][p];
        if (patch != 31) {
            sound_defaults(&cur.line[p].s, patch);
            part_apply(p, &cur.line[p].s, 80);
        }
        if (!lgs_live_sends(p, 0, 0, 35)) return 4;
    }
    for (unsigned b = 0; b < 400; b++) {
        if (b == 30) for (unsigned p = 0; p < 3; p++) for (unsigned k = 0; k < 5; k++) voice_trigger(p, 60u + k * 2u, 100);
        if (stress && b == 55) { ctl_bend = 4096; ctl_mod_cut[1] = 36; ctl_mix_pan[1] = 48; }
        if (stress && b == 80 && !lgs_live_sends(0, 0, 0, 70)) return 4;
        if (stress && b == 100) { sound_defaults(&cur.line[1].s, 62); part_apply(1, &cur.line[1].s, 80); }
        if (b == 120) for (unsigned p = 0; p < 3; p++) for (unsigned k = 0; k < 3; k++) voice_release(p, 60u + k * 2u, 0);
        if (b == 125) for (unsigned p = 0; p < 3; p++) for (unsigned k = 0; k < 3; k++) voice_trigger(p, 71u + k * 2u, 75);
        if (stress && b == 155) { sound_defaults(&cur.line[1].s, 132); part_apply(1, &cur.line[1].s, 80); }
        if (stress && b == 180) { ctl_bend = 0; ctl_mod_cut[1] = 0; ctl_mix_pan[1] = 0; }
        if (b == 220) for (unsigned p = 0; p < 3; p++) parts_off(p);
        memset(audio, 0, sizeof audio);
        engine_audio(audio, HALF_FRAMES);
        if (fwrite(audio, sizeof audio, 1, out) != 1) return 5;
    }
    if (fclose(out)) return 6;
#ifdef LGS_EXPERIMENT_THREADS
    fprintf(stderr, "thread_jobs=%u thread_fallbacks=%u main_voices=%u worker_voices=%u\n", experiment_thread_jobs, experiment_thread_fallbacks, experiment_main_voices, experiment_worker_voices);
    if (!experiment_thread_jobs || experiment_thread_fallbacks || !experiment_main_voices || !experiment_worker_voices) return 7;
#ifdef LGS_EXPERIMENT_FAULT
    fprintf(stderr, "injected_failures=%u affected_engine_mask=0x%x render_phase=%u\n", experiment_injected_failures, experiment_failure_engine_mask, experiment_failure_phase);
    if (experiment_injected_failures != 1u) return 8;
#endif
#ifdef LGS_EXPERIMENT_CHECKPOINT
    fprintf(stderr, "checkpoint_bytes=%zu restores=%u\n", experiment_checkpoint_size(), experiment_restores);
    if (!experiment_checkpoint_size() || experiment_restores != 1u) return 9;
#endif
#endif
    return 0;
}
