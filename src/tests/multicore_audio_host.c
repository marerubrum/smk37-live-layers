/* SPDX-License-Identifier: GPL-3.0-only */
/* Exercise the production voice dispatch using a pthread-backed CPU1. */
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static pthread_t mc_host_thread;
static void (*mc_host_fn)(uint32_t);
static uint32_t mc_host_arg;
static unsigned mc_host_jobs, mc_host_failures, mc_host_fault_mode, mc_host_fault_current;
static int fm1_mc_on;
static uint32_t fm1_mc_ticks(void) { return 0u; }
static int mc_host_interrupted(void) { return mc_host_fault_current != 0u; }
static void *mc_host_worker(void *unused) { (void)unused; mc_host_fn(mc_host_arg); return 0; }
static int fm1_mc_run(void (*fn)(uint32_t), uint32_t arg)
{
    mc_host_fn = fn; mc_host_arg = arg;
    mc_host_fault_current = mc_host_fault_mode && mc_host_jobs % 19u == 0u;
    if (pthread_create(&mc_host_thread, 0, mc_host_worker, 0)) abort();
    mc_host_jobs++;
    return 1;
}
static int fm1_mc_wait(void)
{
    if (pthread_join(mc_host_thread, 0)) abort();
    if (mc_host_fault_current) { mc_host_failures++; return -1; }
    return 0;
}
#define main lgs_original_host_main
#include "../firmware/src/lgs_app.c"
#undef main

static int voice_limits_test(void)
{
    engine_init();
    lgs_pad_bass_priority = 1u;
    lgs_diagnostic_voices = 0u;
    if (lgs_voice_limit() != 10u) return 20;
    for (unsigned k = 0; k < 9u; k++) {
        unsigned v = voice_alloc(2u);
        if (v >= 10u) return 21;
        vc[v].part = 2u; vc[v].gate = 1u; vc[v].ae.stage = E_SUS;
        vc[v].note = (uint8_t)(48u + k); vc[v].seq = k + 1u;
        unsigned count = 0, bass = 0;
        for (unsigned j = 0; j < NV; j++) if (vc[j].gate && vc[j].part == 2u) { count++; if (vc[j].note == 48u) bass++; }
        if (count > 3u || !bass) return 22;
    }
    unsigned released = NV;
    for (unsigned v = 0; v < NV; v++) if (vc[v].gate && vc[v].part == 2u && vc[v].note != 48u) { released = v; break; }
    if (released == NV) return 25;
    vc[released].gate = 0u; vc[released].ae.stage = E_REL;
    if (voice_alloc(2u) != released) return 26;
    vc[released].gate = 1u; vc[released].ae.stage = E_SUS;
    uint8_t group[3]; group_pick(2u, 3u, group);
    unsigned seen = 0u;
    for (unsigned i = 0; i < 3u; i++) {
        unsigned v = group[i];
        if (v >= 10u || (seen & (1u << v)) || vc[v].part != 2u || !vc[v].gate) return 23;
        seen |= 1u << v;
    }
    lgs_diagnostic_voices = 1u;
    if (lgs_voice_limit() != 10u || !lgs_pad_limit_enabled(2u)) return 24;
    memset(vc, 0, sizeof vc); rr = 0u;
    for (unsigned k = 0; k < 8u; k++) {
        unsigned v = voice_alloc(2u);
        if (v >= 10u) return 27;
        vc[v].part = 2u; vc[v].gate = 1u; vc[v].ae.stage = E_SUS; vc[v].note = (uint8_t)(48u + k); vc[v].seq = k + 1u;
    }
    unsigned count = 0u, bass = 0u;
    for (unsigned v = 0; v < NV; v++) {
        count += vc[v].gate && vc[v].part == 2u;
        bass += vc[v].gate && vc[v].part == 2u && vc[v].note == 48u;
    }
    if (count != 3u || !bass) return 27;
    memset(vc, 0, sizeof vc); rr = 0u;
    for (unsigned k = 0; k < 12u; k++) {
        unsigned v = voice_alloc(0u);
        if (v >= 10u) return 35;
        vc[v].part = 0u; vc[v].gate = 1u; vc[v].ae.stage = E_SUS; vc[v].seq = k + 1u;
    }
    count = 0u; for (unsigned v = 0; v < NV; v++) count += vc[v].gate != 0u;
    if (count != 10u) return 36;
    memset(vc, 0, sizeof vc); rr = 0u; lgs_diagnostic_voices = 0u;
    live_p[0].v[P_O1_WAVE] = W_SUPER;
    if (!super_part(0u)) return 28;
    for (unsigned v = 10; v < 15; v++) { vc[v].part = 0u; vc[v].gate = 1u; vc[v].ae.stage = E_SUS; vc[v].seq = v; }
    if (super_count() != 5u || voice_alloc(0u) >= 10u || super_count() != 4u) return 29;
    engine_init(); lgs_pad_bass_priority = 1u; lgs_priority_main = 1u; lgs_diagnostic_voices = 0u; ctl_mix_off = 4u;
    for (unsigned p = 0; p < 3u; p++) live_p[p].v[P_O1_WAVE] = 0u;
    memset(vc, 0, sizeof vc); rr = 0u;
    for (unsigned v = 0; v < 6; v++) { vc[v].part = 0u; vc[v].gate = 1u; vc[v].ae.stage = E_SUS; vc[v].seq = v + 1u; }
    if (vc[voice_alloc(0u)].gate) return 30; /* unused capacity may be borrowed */
    for (unsigned v = 6; v < 10; v++) { vc[v].part = 1u; vc[v].gate = 1u; vc[v].ae.stage = E_SUS; vc[v].seq = v + 1u; }
    if (vc[voice_alloc(1u)].part != 0u) return 31; /* reclaim a borrowed voice */
    vc[0].part = 1u; /* now 5/5 */
    if (vc[voice_alloc(1u)].part != 1u) return 32; /* protect the other layer at its target */
    vc[1].gate = 0u; vc[1].ae.stage = E_REL;
    if (voice_alloc(1u) != 1u) return 33; /* a released voice is cheaper to replace */
    vc[1].gate = 1u; vc[1].ae.stage = E_SUS; vc[0].part = 0u;
    uint8_t balanced_group[2]; group_pick(1u, 2u, balanced_group);
    if (vc[balanced_group[0]].part != 0u || vc[balanced_group[1]].part != 1u) return 34;
    puts("Voice limits: ten voices and three PAD voices with bass protection in normal and diagnostic modes.");
    return 0;
}

static int diagnostic_counter_test(void)
{
    int32_t audio[2u * HALF_FRAMES];
    fm1_mc_on = 1;
    engine_init(); lgs_midi_bridge_init(); lgs_ui_init(); lgs_live_layers_begin();
    for (unsigned p = 0; p < 3; p++) {
        if (!lgs_live_layer(p, 31, 1, 80, 0, 0, 0)) return 40;
        sound_defaults(&cur.line[p].s, 95u); part_apply(p, &cur.line[p].s, 80u);
        voice_trigger(p, 60u, 100u);
        voice_trigger(p, 64u, 100u);
    }
    for (unsigned i = 0; i < 8u; i++) { voice_trigger(0u, 60u, 100u); voice_trigger(0u, 64u, 100u); memset(audio, 0, sizeof audio); engine_audio(audio, HALF_FRAMES); }
    if (!mc_host_jobs || mc_jobs) return 41;
    /* Held KNOB BANK and latched P16 both use the overlay lifecycle. */
    ov = OV_CHECK; kb_dn = 1u; check_latched = 0u; ov_timers();
    if (!mc_jobs_active || mc_jobs) return 42;
    for (unsigned i = 0; i < 8u; i++) { voice_trigger(0u, 60u, 100u); voice_trigger(0u, 64u, 100u); memset(audio, 0, sizeof audio); engine_audio(audio, HALF_FRAMES); }
    if (!mc_jobs) { fprintf(stderr, "no diagnostic jobs: host=%u gates=%u,%u engines=%u,%u active=%u\n", mc_host_jobs, vc[0].gate, vc[1].gate, obv_voice_engine[0], obv_voice_engine[1], mc_jobs_active); return 43; }
    kb_dn = 0u; ov_timers();
    if (ov != OV_NONE || mc_jobs_active || mc_jobs) return 44;
    for (unsigned i = 0; i < 8u; i++) { voice_trigger(0u, 60u, 100u); voice_trigger(0u, 64u, 100u); memset(audio, 0, sizeof audio); engine_audio(audio, HALF_FRAMES); }
    if (mc_jobs) return 45;
    ov = OV_CHECK; check_latched = 1u; ov_timers();
    for (unsigned i = 0; i < 8u; i++) { voice_trigger(0u, 60u, 100u); voice_trigger(0u, 64u, 100u); memset(audio, 0, sizeof audio); engine_audio(audio, HALF_FRAMES); }
    if (!mc_jobs) return 46;
    ov = OV_NONE; ov_timers();
    if (mc_jobs_active || mc_jobs) return 47;
    puts("CPU2 diagnostic counter: active only in the overlay, reset on both exits.");
    return 0;
}

int main(int argc, char **argv)
{
    static const unsigned scenes[][3] = {{95,31,105}, {31,62,132}, {31,31,31}, {95,31,95}};
    int32_t audio[2u * HALF_FRAMES];
    if (argc == 2 && !strcmp(argv[1], "--limits")) return voice_limits_test();
    if (argc == 2 && !strcmp(argv[1], "--diagnostic-counter")) return diagnostic_counter_test();
    if (argc != 4 && argc != 5) return 2;
    unsigned scene = (unsigned)atoi(argv[2]), mode = (unsigned)atoi(argv[3]);
    if (scene >= 8u || mode > 2u) return 2;
    unsigned stress = scene >= 4u;
    scene %= 4u;
    fm1_mc_on = mode != 0u; mc_host_fault_mode = mode == 2u;
    FILE *out = fopen(argv[1], "wb"); if (!out) return 3;
    engine_init(); lgs_midi_bridge_init(); lgs_ui_init(); lgs_live_layers_begin();
    if (mc_debug_set_split(1u) != 1u || mc_debug_split != 0u) return 10;
    lgs_diagnostic_voices = 1u;
    if (mc_debug_set_split(3u) != 2u || mc_debug_split != 0u) return 11;
    vc[0].gate = 1u;
    if (mc_debug_set_split(1u) != 1u || mc_debug_split != 0u) return 12;
    vc[0].gate = 0u;
    if (argc == 5) { unsigned split = (unsigned)atoi(argv[4]); if (split > 2u || mc_debug_set_split((uint8_t)split)) return 2; }
    for (unsigned p = 0; p < 3; p++) {
        if (!lgs_live_layer(p, 31, 1, 80, 0, 0, 0)) return 4;
        if (scenes[scene][p] != 31) { sound_defaults(&cur.line[p].s, scenes[scene][p]); part_apply(p, &cur.line[p].s, 80); }
        if (!lgs_live_sends(p, 0, 0, 35)) return 4;
    }
    if (scene == 3u) live_p[0].v[P_O1_WAVE] = W_SUPER;
    for (unsigned b = 0; b < 400; b++) {
        if (b == 30) for (unsigned p = 0; p < 3; p++) for (unsigned k = 0; k < 5; k++) voice_trigger(p, 60u + 2u * k, 100);
        if (stress && b == 55) { ctl_bend = 4096; ctl_mod_cut[1] = 36; ctl_mix_pan[1] = 48; }
        if (stress && b == 80 && !lgs_live_sends(0, 0, 0, 70)) return 4;
        if (stress && b == 100) { sound_defaults(&cur.line[1].s, 62); part_apply(1, &cur.line[1].s, 80); }
        if (b == 120) for (unsigned p = 0; p < 3; p++) for (unsigned k = 0; k < 3; k++) voice_release(p, 60u + 2u * k, 0);
        if (b == 125) for (unsigned p = 0; p < 3; p++) for (unsigned k = 0; k < 3; k++) voice_trigger(p, 71u + 2u * k, 75);
        if (stress && b == 155) { sound_defaults(&cur.line[1].s, 132); part_apply(1, &cur.line[1].s, 80); }
        if (stress && b == 180) { ctl_bend = 0; ctl_mod_cut[1] = 0; ctl_mix_pan[1] = 0; }
        if (b == 220) for (unsigned p = 0; p < 3; p++) parts_off(p);
        memset(audio, 0, sizeof audio); engine_audio(audio, HALF_FRAMES);
        if (fwrite(audio, sizeof audio, 1, out) != 1) return 5;
    }
    if (fwrite(vc, sizeof vc, 1, out) != 1 || fwrite(fm6_notes, sizeof fm6_notes[0] * NV, 1, out) != 1 ||
        fwrite(super_state, sizeof super_state, 1, out) != 1 || fwrite(super_plain_state, sizeof super_plain_state, 1, out) != 1 || fclose(out)) return 6;
    if (mode && !mc_host_jobs) return 7;
    if (mode == 2u && !mc_host_failures) return 8;
    fprintf(stderr, "jobs=%u failures=%u fm=%u analog=%u\n", mc_host_jobs, mc_host_failures, mc_fm_voices, mc_analog_voices);
    return 0;
}
