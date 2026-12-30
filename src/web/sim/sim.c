/* SPDX-License-Identifier: GPL-3.0-only */
/* LiveGomezSynth in a browser: the firmware's own application shell (firmware/src/lgs_app.c) on the host harness's fake
 * SMK-37 (tests/host.c: screen, buttons, pads, LEDs, MIDI queue), compiled to WebAssembly by web/sim/build.sh (zig cc,
 * wasm32-freestanding). The pattern is that of SMKSYNTH's/Makkuro37's/winampFM's simulators (GPL-3.0): the page's
 * AudioWorklet calls sim_render(n) and the device's clock runs with the audio.
 *
 * app_main() never returns (for (;;) { platform_poll(); ... }), so it runs as a coroutine with Binaryen's Asyncify
 * (wasm-opt --asyncify): platform_poll() parks the loop and the next millisecond resumes it there. The ISR is
 * app_audio(256 frames) as on the device; sim_render serves the worklet's 128-frame quanta out of it. */
#define BOARD_SMK37 1
#ifndef APP_VER
#define APP_VER "sim"
#endif
#define OBV_HOST 1
#define OBV_WASM 1
#include <stdint.h>
#include <stddef.h>

#define EXPORT __attribute__((used, visibility("default")))

void *memset(void *d, int c, size_t n) { return __builtin_memset(d, c, n); }
void *memcpy(void *d, const void *s, size_t n) { return __builtin_memcpy(d, s, n); }
void *memmove(void *d, const void *s, size_t n) { return __builtin_memmove(d, s, n); }
int memcmp(const void *a, const void *b, size_t n)
{
    const unsigned char *p = a, *q = b;
    for (; n; n--, p++, q++)
        if (*p != *q) return *p - *q;
    return 0;
}
#define printf(...) ((void)0)
static char *getenv(const char *n) { (void)n; return 0; }
static uint8_t lgs_three_layers;

#include "../../firmware/src/lgs_app.c"
#include "../../firmware/src/lgs_midi_fanout.h"

/* ---- Asyncify: the main loop as a coroutine */
__attribute__((import_module("asyncify"), import_name("start_unwind"))) void asyncify_start_unwind(void *p);
__attribute__((import_module("asyncify"), import_name("stop_unwind"))) void asyncify_stop_unwind(void);
__attribute__((import_module("asyncify"), import_name("start_rewind"))) void asyncify_start_rewind(void *p);
__attribute__((import_module("asyncify"), import_name("stop_rewind"))) void asyncify_stop_rewind(void);
static struct { void *pos, *end; } aco;
static uint8_t aco_stack[16384] __attribute__((aligned(8)));
static volatile uint32_t parked, booted;

__attribute__((noinline)) static void platform_poll(void)
{
    if (!parked) {
        parked = 1;
        asyncify_start_unwind(&aco);
    } else {
        parked = 0;
        asyncify_stop_rewind();
    }
}
static void sim_app(void) { app_main(); }
static void (*volatile sim_app_p)(void) = sim_app;   /* (a pointer: app_main never returns) */
__attribute__((noinline)) static void sim_pass(void)
{
    if (!booted) {
        booted = 1;
        aco.pos = aco_stack;
        aco.end = aco_stack + sizeof aco_stack;
    } else
        asyncify_start_rewind(&aco);
    sim_app_p();
    asyncify_stop_unwind();
}

/* ---- the clock: audio in the ISR's 256-frame blocks, the main loop every millisecond */
#define SIM_MAXN 1024u
static float out_l[SIM_MAXN], out_r[SIM_MAXN];
static int32_t blk[2u * HALF_FRAMES];
static uint32_t blk_pos, ms_acc;
static int32_t master_q12 = 4096;               /* K8 MASTER (platform.c: (k10 * k10) >> 8) */
static int32_t peak;
static lgs_midi_fanout_t sim_fanout;
static uint8_t sim_midi_profile_bytes[LGS_MIDI_PROFILE_BYTES];
EXPORT uint8_t *sim_midi_profile_stage(void) { return sim_midi_profile_bytes; }
EXPORT int sim_midi_profile_apply(uint32_t slot)
{
    lgs_midi_profile_t profile;
    if (!lgs_midi_profile_decode(&profile, slot, sim_midi_profile_bytes, sizeof sim_midi_profile_bytes)) return 0;
    for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) lgs_ctl_profile_set(&sim_fanout.port[p], &profile);
    lgs_velocity_curves_set(profile.key_curve, profile.pad_curve);
    return 1;
}
static uint8_t sim_virtual_pad_pressure[16];
#define controller (sim_fanout.port[0])
static int32_t sim_return_l, sim_return_r;
static uint8_t sim_dx7_input[155], sim_dx7_pending[3][156], sim_dx7_waiting[3];
EXPORT uint8_t *sim_dx7_stage(void) { return sim_dx7_input; }
EXPORT const uint8_t *sim_dx7_current(uint32_t p) { return p < 3u ? fm6_patch[p] : 0; }
EXPORT const uint8_t *sim_dx7_factory(void) { return FM6_FACTORY[0]; }
EXPORT int sim_dx7_import(uint32_t p, uint32_t packed)
{
    if (p >= 3u || packed > 1u || mode != M_PERF) return 0;
    for (uint32_t i = 0; i < (packed ? 128u : 155u); i++) if (sim_dx7_input[i] > 127u) return 0;
    if (packed) fm6_unpack(sim_dx7_input, sim_dx7_pending[p]);
    else { memcpy(sim_dx7_pending[p], sim_dx7_input, 155u); fm6_sanitize(sim_dx7_pending[p]); }
    sim_dx7_waiting[p] = 1;
    fm1_irq_off(); lgs_part_release_request |= 1u << p; fm1_irq_on();
    return 1;
}
static void sim_dx7_apply(void)
{
    for (uint32_t p = 0; p < 3u; p++) if (sim_dx7_waiting[p] && obv_engine_track[p].active == OBV_FM6) {
        for (uint32_t i = 0; i < 7u; i++) live_p[p].v[LGS_E_SLOT[i]] = (uint8_t)(-LGS_ENG_FM6.ed[i].min);
        for (uint32_t i = 0; i < 4u; i++) cur.line[p].s.tw[i] = live_p[p].v[knob_desc(OBV_FM6, i).slot];
        lgs_track_refresh(p, &LGS_ENG_FM6);
        fm6_sync(&lgs_trk[p], p);
        memcpy(fm6_patch[p], sim_dx7_pending[p], FP_SIZE + 1u);
        fm6_gen[p]++; fm6_eff[p].ok = 0;
        sim_dx7_waiting[p] = 0;
    }
}
#define virtual_midi_mode controller.midi
EXPORT uint32_t sim_output_next(void)
{
    return lgs_ctl_next(&controller);
}
EXPORT uint32_t sim_output_overflow(void) { return controller.overflow; }
EXPORT uint32_t sim_output_peek(void) { return lgs_ctl_peek(&controller); }
EXPORT uint32_t sim_output_ticket(void) { return controller.read; }
EXPORT void sim_output_ack(uint32_t ticket) { lgs_ctl_ack(&controller, ticket); }
EXPORT void sim_port_transport(uint32_t p, uint32_t connected) { lgs_fanout_transport(&sim_fanout,p,connected); }
EXPORT uint32_t sim_port_peek(uint32_t p) { return lgs_fanout_peek(&sim_fanout,p); }
EXPORT uint32_t sim_port_ticket(uint32_t p) { return lgs_fanout_ticket(&sim_fanout,p); }
EXPORT void sim_port_ack(uint32_t p,uint32_t ticket) { lgs_fanout_ack(&sim_fanout,p,ticket); }
EXPORT int sim_midi_map(uint32_t keys,uint32_t pads,uint32_t c0,uint32_t c1,uint32_t c2,uint32_t c3)
{ const uint32_t cc[4]={c0,c1,c2,c3}; return lgs_fanout_map(&sim_fanout,keys,pads,cc); }
/* Synthetic PCM is a test source, not a USB endpoint. */
EXPORT void sim_return_set(int32_t l, int32_t r)
{
    sim_return_l = l < -32767 ? -32767 : l > 32767 ? 32767 : l;
    sim_return_r = r < -32767 ? -32767 : r > 32767 ? 32767 : r;
}
EXPORT int32_t sim_mix_probe(int32_t synth, int32_t playback) { return lgs_output_sum(synth, playback); }

EXPORT int sim_init(uint32_t rate)
{
    if (rate != FS || booted) return booted ? 0 : -1;
    lgs_fanout_init(&sim_fanout); lgs_fanout_transport(&sim_fanout, 0, 1);
    fm1_in.wheel[0] = 512;                      /* the wheels rest: pitch centre, mod at its upper raw end */
    fm1_in.wheel[1] = 620;
    sim_pass();
    master_q12 = (smk_master * smk_master) >> 8;
    return 0;
}
EXPORT uint32_t sim_rate(void) { return FS; }
/* The browser starts on the synth performance without changing hardware boot defaults. */
EXPORT void sim_start_synth(void) { controller_mode_set(0u, 0u); }
EXPORT int sim_pad_filter(uint32_t cutoff) { if (cutoff > 127u) return 0; ctl_pad_cutoff = cutoff; return 1; }
EXPORT float *sim_out_l(void) { return out_l; }
EXPORT void sim_transport(uint32_t connected) { lgs_ctl_transport(&controller, connected); }
EXPORT float *sim_out_r(void) { return out_r; }
EXPORT void sim_render(uint32_t n)
{
    uint32_t i, j;
    if (!booted) return;
    for (i = 0; i < n && i < SIM_MAXN; i++) {
        if (blk_pos >= HALF_FRAMES) {
            master_q12 = (smk_master * smk_master) >> 8;
            memset(blk, 0, sizeof blk);
            app_audio(blk, HALF_FRAMES);
            sim_dx7_apply();
            if (virtual_midi_mode) memset(blk, 0, sizeof blk);
            for (j = 0; j < 2u * HALF_FRAMES; j++) {
                int32_t v = (blk[j] * master_q12) >> 12;
                blk[j] = v > 32767 ? 32767 : v < -32767 ? -32767 : v;
                if (blk[j] > peak) peak = blk[j];
                else if (-blk[j] > peak) peak = -blk[j];
            }
            blk_pos = 0;
        }
        int32_t ret_l = sim_return_l, ret_r = sim_return_r;
        if (lgs_midi_audio_diag_active) lgs_diag_feed(&lgs_diag_usb, ret_l, ret_r);
        if (smk_controller_active && smk_midi_audio_mono) ret_l = ret_r = (ret_l + ret_r) / 2;
        if (lgs_midi_audio_diag_active) lgs_diag_feed(&lgs_diag_mix, ret_l, ret_r);
        int32_t sample_l, sample_r;
        if (smk_controller_active) {
            sample_l = ret_l; sample_r = ret_r;
            lgs_midi_gain_frame(&lgs_midi_gain, &sample_l, &sample_r, master_q12, smk_midi_audio_mono);
        } else {
            lgs_midi_gain_reset(&lgs_midi_gain);
            sample_l = lgs_output_sum(blk[2u * blk_pos], (ret_l * master_q12) >> 12);
            sample_r = lgs_output_sum(blk[2u * blk_pos + 1u], (ret_r * master_q12) >> 12);
        }
        if (lgs_midi_audio_diag_active) lgs_diag_feed(&lgs_diag_out, sample_l, sample_r);
        out_l[i] = (float)sample_l * (1.0f / 32768.0f);
        out_r[i] = (float)sample_r * (1.0f / 32768.0f);
        blk_pos++;
        if ((ms_acc += 1000u) >= FS) {
            ms_acc -= FS;
            fm1_ms++;
            fm1_in.frames++;
            sim_pass();
        }
    }
}
EXPORT uint32_t sim_ms(void) { return fm1_ms; }
EXPORT uint32_t sim_midi_diag_active(void) { return lgs_midi_audio_diag_active; }
EXPORT int32_t sim_peak(void) { int32_t p = peak; peak = 0; return p; }
EXPORT uint32_t sim_layer_meter(uint32_t layer) { return layer < LGS_NLINE ? line_meter[layer] : 0u; }
EXPORT void sim_master(uint32_t k10)            /* K8 MASTER, 0..1023 (the device's curve) */
{
    smk_master = k10 > 1023u ? 1023 : (int32_t)k10;
    master_q12 = (int32_t)(((uint32_t)smk_master * (uint32_t)smk_master) >> 8);
}
EXPORT int32_t sim_master_current(void) { return smk_master; }

/* ---- the panel */
static uint32_t key_velocity = 100u;
EXPORT void sim_key(uint32_t k, uint32_t down)  /* keybed key 0..36; keys 5..31 are the firmware's 27 note keys */
{
    if (k >= 37u) return;
    if (virtual_midi_mode) {
        lgs_fanout_key(&sim_fanout, k, down ? key_velocity : 0u);
        return;
    }
    fm1_in.key_vel[k] = (uint8_t)key_velocity;
    if (down) fm1_in.keys |= (uint64_t)1 << k; else fm1_in.keys &= ~((uint64_t)1 << k);
    if (k >= 5u && k <= 31u) { if (down) fm1_in.notes |= 1u << (k - 5u); else fm1_in.notes &= ~(1u << (k - 5u)); }
    else host_qput(1, (int32_t)(k << 8 | (down ? key_velocity : 0u)));
}
EXPORT void sim_velocity(uint32_t v) { key_velocity = v < 1u ? 1u : v > 127u ? 127u : v; }
EXPORT void sim_velocity_curve(uint32_t mode) { lgs_velocity_curves_set(mode, mode); }
EXPORT void sim_velocity_curves(uint32_t key_curve, uint32_t pad_curve) { lgs_velocity_curves_set(key_curve, pad_curve); }
EXPORT uint32_t sim_velocity_map(uint32_t velocity) { return lgs_velocity_key_apply(velocity); }
EXPORT uint32_t sim_pad_velocity_map(uint32_t velocity) { return lgs_velocity_pad_apply(velocity); }
EXPORT uint32_t sim_velocity_key_curve(void) { return lgs_key_velocity_curve; }
EXPORT uint32_t sim_velocity_pad_curve(void) { return lgs_pad_velocity_curve; }
EXPORT uint32_t sim_note_velocity(uint32_t note)
{
    for (uint32_t i = 0; i < NV; i++) if (vc[i].gate && vc[i].note == note) return vc[i].vel;
    return 0;
}
EXPORT void sim_pad(uint32_t p, uint32_t velocity) {
    if (p >= 16u) return;
    if (virtual_midi_mode) {
        lgs_fanout_pad(&sim_fanout, p, velocity);
        if (!velocity) { sim_virtual_pad_pressure[p] = 0u; lgs_fanout_pad_pressures(&sim_fanout, sim_virtual_pad_pressure); }
        return;
    }
    fm1_in.pad_st[p] = velocity ? 128 : 0;
    if (!velocity) fm1_in.pad_press[p] = 0;
    host_qput(0, (int32_t)(p << 8 | (velocity & 127u)));
}
EXPORT void sim_pad_pressure(uint32_t p, uint32_t pressure)
{
    if (p >= 16u) return;
    pressure = pressure > 127u ? 127u : pressure;
    if (virtual_midi_mode) { sim_virtual_pad_pressure[p] = (uint8_t)pressure; lgs_fanout_pad_pressures(&sim_fanout, sim_virtual_pad_pressure); }
    else fm1_in.pad_press[p] = (uint8_t)pressure;
}
EXPORT uint32_t sim_sent_midi_count(void) { return host_midi_count; }
#undef controller
EXPORT void sim_test_temporary_key_channel(uint32_t channel)
{
    lgs_midi_profile_t p = lgs_midi_bridge.controller.profile;
    if (channel < 1u || channel > 16u) return;
    p.key_channel = (uint8_t)channel;
    lgs_ctl_profile_set(&lgs_midi_bridge.controller, &p);
}
EXPORT uint32_t sim_test_key_channel(void) { return lgs_midi_bridge.controller.profile.key_channel; }
EXPORT int sim_test_pad_toggle(uint32_t pad, uint32_t cc, uint32_t channel)
{
    lgs_midi_profile_t p = lgs_midi_bridge.controller.profile;
    if (pad >= 16u || cc >= 120u || channel < 1u || channel > 16u) return 0;
    p.pads[pad] = (lgs_midi_assignment_t){LGS_MP_CC_TOGGLE, (uint8_t)cc, (uint8_t)channel};
    lgs_ctl_profile_set(&lgs_midi_bridge.controller, &p);
    return 1;
}
#define controller (sim_fanout.port[0])
EXPORT void sim_usb_connected(uint32_t connected)
{ usb.config = (uint8_t)(connected != 0u); host_usb_link++; }
EXPORT uint32_t sim_sent_midi_byte(uint32_t event, uint32_t byte)
{ return event < host_midi_count && host_midi_count - event <= 256u && byte < 3u ? host_midi_sent[event % 256u][byte] : 256u; }
EXPORT void sim_battery_raw(uint32_t raw) { fm1_in.batt = (uint16_t)(raw > 1023u ? 1023u : raw); }
EXPORT void sim_fader(uint32_t f, uint32_t v) { if (f < 4u) { if (virtual_midi_mode) lgs_fanout_fader(&sim_fanout, f, v); else fm1_in.fader[f] = (uint8_t)(v & 127u); } }
EXPORT void sim_pedal(uint32_t v) {
    if (virtual_midi_mode) lgs_fanout_pedal(&sim_fanout, v >= 512u);
    else fm1_in.pedal = (uint16_t)(v > 1023u ? 1023u : v);
}
EXPORT void sim_wheel(uint32_t w, uint32_t v) {
    if (w >= 2u) return;
    if (!virtual_midi_mode) { fm1_in.wheel[w] = (uint16_t)v; return; }
    lgs_fanout_wheel(&sim_fanout, w, v);
}
EXPORT void sim_mode(uint32_t midi)
{
    midi = midi != 0;
    if (midi == virtual_midi_mode) return;
    if (virtual_midi_mode) {
        lgs_fanout_mode(&sim_fanout, 0);
    } else {
        for (uint32_t k = 0; k < 37u; k++) sim_key(k, 0);
        for (uint32_t p = 0; p < 16u; p++) sim_pad(p, 0);
        keys_release_all();
        fm1_in.pedal = 0;
    }
    mq_r = mq_w;
    midi_sus = midi_mod = pedal_down = 0;
    ctl_panic = 2;
    memset(fx_mem, 0, sizeof fx_mem);
    dly_lpl = dly_lpr = rv_lp_in = rv_lpl = rv_lpr = rv_yl = rv_yr = 0;
    dly_active = rev_active = cho_on = 0;
    memset(blk, 0, sizeof blk);
    blk_pos = HALF_FRAMES;
    lgs_fanout_mode(&sim_fanout, midi);
    memset(sim_virtual_pad_pressure, 0, sizeof sim_virtual_pad_pressure);
}
EXPORT void sim_splash_set(uint32_t ms) { splash_ms = ms; }   /* before sim_init: how long the start-up splash shows (0 = none) */
EXPORT uint32_t sim_pad_rgb(uint32_t p) { return p < 16u ? padled_rgb[p] : 0u; }
EXPORT void sim_button(uint32_t b, uint32_t down)   /* BTN_* (platform.c): 0 KNOB BANK 1 FADER BANK 2 LEFT 3 RIGHT 4 OCT- 5 OCT+ 6 ARP 7 LFO 8 SEL 9 ENV
                                                       10 GLO 11 SAVE 12 HOME 13 EDIT 14 FX 15 SEQ 16 PLAY 17 REC */
{
    if (b >= 18u) return;
    if (down) {
        fm1_in.buttons |= 1u << b;
        host_edges |= 1u << b;
    } else {
        fm1_in.buttons &= ~(1u << b);
        if (host_edges >> b & 1u) host_rel_next |= 1u << b;
        else host_rel |= 1u << b;
    }
}
EXPORT void sim_enc(uint32_t e, int32_t steps)  /* K1..K8 = 0..7, + = clockwise; K8 is the master pot */
{
    if (virtual_midi_mode && e < 7u) {
        lgs_fanout_enc(&sim_fanout, e, steps);
        return;
    }
    if (e == LGS_K8 && smk_controller_active && !virtual_midi_mode) { host_enc[e] += steps; host_enc_pos[e] += steps; }
    else if (e == LGS_K8) { smk_master = clampi(smk_master + steps * 24, 0, 1023); master_q12 = (smk_master * smk_master) >> 8; }
    else if (e < (uint32_t)HOST_NENC) { host_enc[e] += steps; host_enc_pos[e] += steps; }
}
EXPORT void sim_midi(uint32_t st, uint32_t d1, uint32_t d2)
{
    if (virtual_midi_mode) return;
    if (st < 0x80u || st == 0xF0u || st == 0xF7u || st == 0xFEu || mq_w - mq_r >= 64u) return;
    mq[mq_w % 64u][0] = (uint8_t)st; mq[mq_w % 64u][1] = (uint8_t)(d1 & 0x7Fu); mq[mq_w % 64u][2] = (uint8_t)(d2 & 0x7Fu);
    mq_w++;
}
EXPORT void sim_panic(void)
{
    for (uint32_t k = 0; k < 37u; k++) sim_key(k, 0);
    if (virtual_midi_mode) {
        lgs_fanout_pedal(&sim_fanout, 0);
        for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) lgs_ctl_emit(&sim_fanout.port[p], 0xb0u | sim_fanout.port[p].key_ch, 123u, 0);
    }
    for (uint32_t p = 0; p < 16u; p++) sim_pad(p, 0);
    for (uint32_t b = 0; b < 18u; b++) { fm1_in.buttons &= ~(1u << b); host_rel |= 1u << b; }
    for (uint32_t ch = 0; ch < 16u; ch++) sim_midi(0xb0u | ch, 123u, 0);
}

/* ---- what the panel shows */
EXPORT uint16_t *sim_fb(void) { return fb; }
EXPORT uint32_t sim_fb_hash(void)
{
    uint32_t h = 2166136261u, i;
    const uint32_t *p = (const uint32_t *)fb;
    for (i = 0; i < 240u * 240u / 2u; i++) h = (h ^ p[i]) * 16777619u;
    return h;
}
EXPORT uint32_t sim_leds_buttons(void) { return (uint32_t)host_leds; }

/* ---- a few state probes for the developer panel and tests */
EXPORT uint32_t sim_prog(void) { return pat.patch; }
/* UI state for tests and the developer panel (lgs_ui.h) */
EXPORT int32_t sim_ui(uint32_t i)
{
    switch (i) {
    case 0: return mode;
    case 1: return ov;
    case 2: return 0; /* reserved legacy probe; solo state was removed */
    case 3: return kb_bank;
    case 4: return fb_bank;
    case 5: return cur_slot;
    case 6: return active_line;
    case 7: return edit_line;
    case 8: return pat.patch;
    case 9: return pat_cat;
    case 10: return pat_idx;
    case 11: return ps_slot;
    case 12: return 0; /* reserved legacy probe */
    case 13: return oct_shift;
    case 14: return (int32_t)ctl_tempo;
    case 15: return drum_pads;
    case 16: return ui_trk_peak[0];
    case 17: return mq_on;
    case 18: return scene_pad_bank;
    case 19: return global_mute_active;
    case 20: return fx_focus;
    case 21: return page_btn;
    case 22: return (int32_t)lgs_voice_limit();
    default: return -1;
    }
}
EXPORT int32_t sim_part(uint32_t p, uint32_t i)      /* i: 0 lvl 1 cho 2 dly 3 rev 4 drv 5 voices gating 6 cutoff */
{
    uint32_t v, n = 0;
    if (p >= NPART) return -1;
    switch (i) {
    case 0: return ctl_mix_lvl[p];
    case 1: return ctl_mix_cho[p];
    case 2: return ctl_mix_dly[p];
    case 3: return ctl_mix_rev[p];
    case 4: return ctl_mix_drv[p];
    case 5: for (v = 0; v < NV; v++) if (vc[v].gate && vc[v].part == p) n++; return (int32_t)n;
    case 6: return live_p[p].v[P_CUTOFF];
    case 7: return ctl_hold >> p & 1u;
    case 8: return ctl_bend_off >> p & 1u;
    case 9: return ctl_mod_cut[p];
    case 14: return ctl_mix_pan[p];
    case 15: return lgs_part_fine[p];
    case 16: return p == 2u ? ctl_pad_cutoff : 127u;
    case 13: { uint32_t k, h = 0; for (k = 0; k < NPARAM; k++) h = h * 31u + live_p[p].v[k]; return (int32_t)(h & 0x7FFFFFFF); }   /* a fingerprint of the sound in the part */
    case 10: return ctl_vib_off >> p & 1u;
    case 11: return obv_engine_track[p].active;
    case 12: return drums_busy(p);
    default: return -1;
    }
}
EXPORT int32_t sim_line(uint32_t l, uint32_t i)      /* the working performance: 0 patch 1 lo 2 hi 3 vol 4 flags 5 origin */
{
    const lgline_t *x;
    if (l >= LGS_NLINE) return -1;
    x = &cur.line[l];
    switch (i) { case 0: return x->s.patch; case 1: return x->lo; case 2: return x->hi; case 3: return x->vol; case 4: return x->flags; case 5: return x->origin;
                 case 6: return x->pan; case 7: return x->cents; case 8: return x->cutoff; case 9: return x->enabled;
                 case 10: return x->s.snd[0]; case 11: return x->s.snd[1]; case 12: return x->s.snd[3]; case 13: return x->s.snd[2]; default: return -1; }
}
EXPORT int32_t sim_saved_line(uint32_t s, uint32_t l, uint32_t i)
{
    const lgline_t *x;
    if (s >= LGS_NPERF || l >= LGS_NLINE) return -1;
    x = &db.perf[s].line[l];
    switch (i) { case 0: return x->pan; case 1: return x->cents; case 2: return x->cutoff; default: return -1; }
}
EXPORT uint32_t sim_vinc(uint32_t i) { return i < NV ? vc[i].inc1 : 0u; }
EXPORT uint32_t sim_vnote(uint32_t i) { return i < NV ? (vc[i].gate ? vc[i].note : 0u) : 0u; }
EXPORT uint32_t sim_vpart(uint32_t i) { return i < NV && vc[i].gate ? vc[i].part : UINT32_MAX; }
EXPORT uint32_t sim_audio_deadline_pct(uint32_t us, uint32_t budget) { return audio_deadline_pct(us, budget); }
EXPORT uint8_t *sim_debug_snapshot(void) { static uint8_t out[31]; lgs_debug_snapshot(out, 1u); return out; }
EXPORT uint32_t sim_patch_n(void) { return LGS_NPATCH; }
EXPORT uint32_t sim_patch_id(uint32_t i) { return i < LGS_NPATCH ? LGS_PATCH[i].id : 0u; }
EXPORT uint32_t sim_patch_engine(uint32_t i) { return i < LGS_NPATCH ? LGS_PATCH[i].engine : 0u; }
EXPORT int32_t sim_layer_fine(uint32_t p) { return p < NPART ? lgs_part_fine[p] : 0; }
EXPORT const char *sim_patch_name(uint32_t i) { return i < LGS_NPATCH ? LGS_PATCH[i].name : ""; }
EXPORT uint32_t sim_patch_default_tweak(uint32_t id, uint32_t index)
{
    sound_t sound = {0};
    if (index >= 4u || !pat_by_id(id)) return 0u;
    sound_defaults(&sound, id);
    return sound.tw[index];
}
/* Experimental layer controls use the existing performance and engine paths. */
EXPORT void sim_fm_layers_begin(void)
{
    sim_dx7_waiting[0] = sim_dx7_waiting[1] = sim_dx7_waiting[2] = 0;
    controller_mode_set(0u, 0u);
    lgs_live_layers_begin();
}
EXPORT int sim_fm_sends(uint32_t p, uint32_t chorus, uint32_t delay, uint32_t reverb)
{
    return lgs_live_sends(p, chorus, delay, reverb);
}
EXPORT int sim_fm_chorus(uint32_t rate, uint32_t depth, uint32_t mix)
{
    if (rate > 127u || depth > 127u || mix > 127u) return 0;
    fx_g[P_CHO_RATE - P_CHO_RATE] = live_p[0].v[P_CHO_RATE] = (uint8_t)rate;
    fx_g[P_CHO_DEPTH - P_CHO_RATE] = live_p[0].v[P_CHO_DEPTH] = (uint8_t)depth;
    fx_g[P_CHO_MIX - P_CHO_RATE] = live_p[0].v[P_CHO_MIX] = (uint8_t)mix;
    return 1;
}
EXPORT int sim_fm_layer(uint32_t p, uint32_t patch, uint32_t enabled, uint32_t volume, int32_t pan, int32_t octave, int32_t cents)
{
    int changed = p < 3u && cur.line[p].s.patch != patch;
    int ok = lgs_live_layer(p, patch, enabled, volume, pan, octave, cents);
    if (ok && changed) sim_dx7_waiting[p] = 0;
    return ok;
}
EXPORT void sim_load_patch(uint32_t id)         /* test hook: the PATCH mode sound becomes this catalog patch */
{
    sound_t s;
    memset(&s, 0, sizeof s);
    sound_defaults(&s, id);
    if (smk_controller_active) controller_mode_set(0u, 0u);
    mode = M_PATCH; ov = OV_NONE; lgs_three_layers = 0u; lgs_layer_disabled = 0u;
    ctl_mix_off &= ~7u;
    pat_load(&s);
}
EXPORT void sim_redraw_full(void) { scr_full = 1; ui_dirty = 1; }     /* test hook: send every row again */
EXPORT void sim_line_load(uint32_t l, uint32_t id, uint32_t lo, uint32_t hi)   /* test hook: a line of the working performance */
{
    if (l >= LGS_NLINE) return;
    sound_defaults(&cur.line[l].s, id);
    cur.line[l].lo = (uint8_t)lo; cur.line[l].hi = (uint8_t)hi; cur.line[l].vol = 99; cur.line[l].flags = LF_SUSTAIN | LF_BEND;
    if (mode != M_PATCH) part_apply(l, &cur.line[l].s, 99);
}
EXPORT int32_t sim_fav(uint32_t i) { return i < LGS_NFAV ? db.fav[i] : -1; }
static uint8_t sim_panel_buffer[LGS_PRESET_RECORD_BYTES];
EXPORT uint8_t *sim_panel_buffer_ptr(void) { return sim_panel_buffer; }
EXPORT void sim_panel_encode_current(void) { lgs_preset_extra_t e; preset_extra_defaults(&e, &cur); lgs_preset_encode(&cur, &e, sim_panel_buffer); }
EXPORT int sim_panel_decode_current(void) { perf_t p; lgs_preset_extra_t e; if (!lgs_preset_decode(&p, &e, sim_panel_buffer)) return 0; preset_apply(&p, &e, -1); return 1; }
EXPORT int sim_panel_decode_slot(uint32_t slot) { perf_t p; lgs_preset_extra_t e; if (slot >= LGS_NPERF || !lgs_preset_decode(&p, &e, sim_panel_buffer)) return 0; db.perf[slot] = p; db.preset_extra[slot] = e; return 1; }
EXPORT int sim_panel_encode_slot(uint32_t slot) { if (slot >= LGS_NPERF) return 0; lgs_preset_encode(&db.perf[slot], &db.preset_extra[slot], sim_panel_buffer); return 1; }
EXPORT uint32_t sim_preset_fx(uint32_t index) { return index < LGS_NFX ? fx_g[index] : 0u; }
EXPORT uint32_t sim_fx_debug(uint32_t index) {
    if (index == 0u) return ctl_fx_disabled;
    if (index == 1u) return fx_wanted;
    if (index == 2u) return fx_clearing;
    if (index == 3u) return dly_active;
    if (index == 4u) return rev_active;
    if (index >= 5u && index < 9u) return fx_gate[index - 5u];
    return 0u;
}
EXPORT uint32_t sim_tempo_debug(uint32_t index) { return index == 0u ? quarter_len() : index == 1u ? ctl_ext_quarter : ctl_arp_restart; }
EXPORT uint32_t sim_delay_samples(void) { return (uint32_t)(dly_time >> 16); }
EXPORT int32_t sim_catalog(uint32_t i)
{
    switch (i) { case 0: return catalog_layer; case 1: return catalog_cat; case 2: return catalog_idx;
        case 3: return (int32_t)catalog_id(catalog_idx); case 4: return catalog_preview_active;
        case 5: return (int32_t)catalog_count(); default: return -1; }
}
EXPORT int sim_catalog_seed_dx7(uint32_t slot) { return lgs_user_bank_host_set_voice(slot, sim_dx7_input); }
EXPORT uint32_t sim_user_bank_reads(void) { return lgs_user_bank_host_reads; }
EXPORT const char *sim_performance_name(uint32_t p) { return p < 3u ? performance_name(p) : ""; }
EXPORT void sim_performance_patch(uint32_t p, uint32_t id) { if (p < 3u) cur.line[p].s.patch = (uint16_t)id; }
EXPORT int32_t sim_perf(uint32_t i, uint32_t l) { return i < LGS_NPERF && l < LGS_NLINE ? db.perf[i].line[l].s.patch : -1; }
EXPORT const char *sim_row(uint32_t r) { return r < ROWS ? row_t[r] : ""; }
EXPORT const char *sim_msg(void) { return msg; }
EXPORT const char *sim_bar(void) { return bar; }
EXPORT void *sim_db_export(void) { db_seal(); return &db; }   /* the sealed image the page stores */
EXPORT uint32_t sim_db_size(void) { return sizeof db; }
EXPORT uint32_t sim_legacy_db_size(uint32_t v) { return v == 10u ? sizeof(lgs_db_v10_t) : v == 9u ? sizeof(lgs_db_v9_t) : v == 8u ? sizeof(lgs_db_v8_t) : v == 7u ? sizeof(lgs_db_v7_t) : v == 6u ? sizeof(lgs_db_v6_t) : v == 5u ? sizeof(lgs_db_v5_t) : 0u; }
EXPORT uint32_t sim_preset_extra_offset(void) { return __builtin_offsetof(__typeof__(db), preset_extra); }
EXPORT uint32_t sim_preset_extra_size(uint32_t legacy) { return legacy ? sizeof(lgs_preset_extra_v10_t) : sizeof(lgs_preset_extra_t); }
EXPORT uint32_t sim_drive_debug(uint32_t index) { return index == 0u ? ctl_dv_type : index == 1u ? ctl_dv_amt : ctl_dv_tone; }
EXPORT uint32_t sim_v9_db_offset(uint32_t field) { switch (field) { case 0: return __builtin_offsetof(lgs_db_v9_t, fav); case 1: return __builtin_offsetof(lgs_db_v9_t, perf); case 2: return __builtin_offsetof(lgs_db_v9_t, midi_profile_selected); case 3: return __builtin_offsetof(lgs_db_v9_t, midi_global); case 4: return __builtin_offsetof(lgs_db_v9_t, pad_colors); default: return 0u; } }
EXPORT uint32_t sim_db_offset(uint32_t field) { switch (field) { case 0: return __builtin_offsetof(__typeof__(db), fav); case 1: return __builtin_offsetof(__typeof__(db), perf); case 2: return __builtin_offsetof(__typeof__(db), midi_profile_selected); case 3: return __builtin_offsetof(__typeof__(db), midi_global); case 4: return __builtin_offsetof(__typeof__(db), pad_colors); default: return 0u; } }
EXPORT uint32_t sim_legacy_db_offset(uint32_t field) { switch (field) { case 0: return __builtin_offsetof(lgs_db_v8_t, fav); case 1: return __builtin_offsetof(lgs_db_v8_t, perf); case 2: return __builtin_offsetof(lgs_db_v8_t, midi_profile_selected); case 3: return __builtin_offsetof(lgs_db_v8_t, midi_global); case 4: return __builtin_offsetof(lgs_db_v8_t, pad_colors); case 5: return __builtin_offsetof(lgs_db_v8_t, patch_bank); default: return 0u; } }
EXPORT void *sim_stage(void) { return store_stage; }            /* the page writes a stored image here before the first frame */
EXPORT void sim_stage_set(uint32_t n) { store_stage_len = n <= sizeof store_stage ? n : 0u; }
EXPORT uint32_t sim_db_dirty(void) { uint32_t d = db_dirty; db_dirty = 0; return d; }
EXPORT void sim_store_set_result(int32_t result) { sim_store_result = result < 0 ? -1 : result > 0 ? 1 : 0; }
EXPORT uint32_t sim_param(uint32_t p) { return p < NPARAM ? live_p[0].v[p] : 0; }
EXPORT uint32_t sim_voices(void) { uint32_t n = 0; for (unsigned i = 0; i < NV; i++) n += vc[i].gate ? 1u : 0u; return n; }
