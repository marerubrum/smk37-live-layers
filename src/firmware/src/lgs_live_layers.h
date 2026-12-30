/* SPDX-License-Identifier: GPL-3.0-only */
/* Shared three-layer performance operations; UI and storage are supplied by the caller. */
#pragma once

static void lgs_live_layers_begin(void)
{
    lgs_keys_service();
    enter_perf();
    fx_sends4 = 1;
    lgs_three_layers = 1;
    lgs_layer_disabled = 4u;
    lgs_priority_main = 1;
    scene_pad_bank = 0u;
    global_mute_active = global_mute_snapshot = 0u;
    fx_focus = -1;
    ctl_mix_off = (ctl_mix_off & ~7u) | 4u;
    for (uint32_t p = 0; p < 3u; p++) {
        sound_defaults(&cur.line[p].s, p == 0u ? 30u : p == 1u ? 31u : 105u);
        memset(cur.line[p].s.snd, 0, sizeof cur.line[p].s.snd);
        cur.line[p].lo = 0; cur.line[p].hi = 10;
        cur.line[p].vol = 80; cur.line[p].flags = LF_SUSTAIN | LF_BEND;
        cur.line[p].pan = 0; cur.line[p].cents = 0; cur.line[p].cutoff = 127u;
        cur.line[p].enabled = p < 2u;
        ctl_mix_pan[p] = 0;
        lgs_part_fine[p] = 0;
        part_apply(p, &cur.line[p].s, cur.line[p].vol);
    }
    fm1_irq_off(); lgs_scene_release_boundary = nq_w; lgs_scene_release_request = 1u; fm1_irq_on();
    ui_dirty = 1;
}

static int lgs_live_sends(uint32_t p, uint32_t chorus, uint32_t delay, uint32_t reverb)
{
    if (p >= 3u || chorus > 127u || delay > 127u || reverb > 127u) return 0;
    cur.line[p].s.snd[0] = (uint8_t)chorus;
    cur.line[p].s.snd[1] = (uint8_t)delay;
    cur.line[p].s.snd[3] = (uint8_t)reverb;
    part_levels(p, &cur.line[p].s, cur.line[p].vol);
    return 1;
}

static int lgs_live_enabled(uint32_t p, uint32_t enabled)
{
    if (p >= 3u) return 0;
    if (!enabled && !(lgs_layer_disabled >> p & 1u)) {
        for (uint32_t k = 0; k < 128u; k++) if (held_mask[k] >> p & 1u) {
            note_event_p(p, 0, held_note[k][p], 0);
            held_mask[k] &= (uint8_t)~(1u << p);
        }
        fm1_irq_off(); lgs_part_release_request |= 1u << p; fm1_irq_on();
    }
    cur.line[p].enabled = (uint8_t)enabled;
    if (enabled) { lgs_layer_disabled &= (uint8_t)~(1u << p); ctl_mix_off &= ~(1u << p); }
    else { lgs_layer_disabled |= (uint8_t)(1u << p); ctl_mix_off |= 1u << p; }
    return 1;
}

static int lgs_live_layer(uint32_t p, uint32_t patch, uint32_t enabled, uint32_t volume, int32_t pan, int32_t octave, int32_t cents)
{
    const lgs_patch_t *cp = pat_by_id(patch);
    if (p >= 3u || !cp || volume > 99u || pan < -64 || pan > 64 || octave < -2 || octave > 2 || cents < -50 || cents > 50) return 0;
    lgs_live_enabled(p, enabled);
    cur.line[p].vol = (uint8_t)volume;
    ctl_mix_pan[p] = (int8_t)pan;
    lgs_part_fine[p] = (int16_t)(cents * 13981 / 5909);
    line_oct_set(&cur.line[p], octave);
    if (cur.line[p].s.patch != patch) {
        sound_defaults(&cur.line[p].s, patch);
        memset(cur.line[p].s.snd, 0, sizeof cur.line[p].s.snd);
        part_apply(p, &cur.line[p].s, volume);
    } else part_levels(p, &cur.line[p].s, volume);
    ui_dirty = 1;
    return 1;
}
