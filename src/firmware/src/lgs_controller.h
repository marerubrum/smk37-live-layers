/* SPDX-License-Identifier: GPL-3.0-only */
/* Shared controller event routing. Transport and synth transition are supplied by the caller. */
#pragma once

#include "lgs_midi_profile.h"

#define LGS_CTL_QUEUE 256u
typedef struct {
    uint32_t events[LGS_CTL_QUEUE], read, write, overflow;
    uint32_t bass_clock_ms, bass_sustain_since_ms;
    lgs_midi_profile_t profile;
    uint8_t midi, blocked, connected, profile_ready, key_ch, pad_ch, key_base_plus_one, fader_cc[4], keys[37], key_velocity[37], pads[16], pad_toggle[16], knobs[14], pedal, wheel_known;
    uint8_t knob_bank, fader_bank, master_sent, master_known, last_cc, last_cc_value, last_cc_channel, last_cc_known;
    uint8_t bass_sustain_note_plus_one, bass_sustain_velocity, bass_no_latch, bass_active_note_plus_one;
    uint8_t octave_double; /* 0 off, 1 below, 2 above, 3 lowest below */
    uint8_t pressure_sent[16];
    uint16_t pressure_active;
    uint16_t wheel_sent[2];
} lgs_controller_t;

static void lgs_ctl_push_unchecked(lgs_controller_t *c, uint32_t st, uint32_t a, uint32_t b)
{
    c->events[c->write++ % LGS_CTL_QUEUE] = st | (a << 8) | (b << 16);
}
static void lgs_ctl_recover(lgs_controller_t *c)
{
    uint8_t used[16] = {0};
    c->read = c->write;
    c->bass_sustain_note_plus_one = c->bass_active_note_plus_one = 0u;
    if (c->profile_ready) {
        const lgs_midi_profile_t *p = &c->profile;
        used[p->key_channel - 1u] = 1u;
        if (p->pitch_channel >= 1u && p->pitch_channel <= 16u) used[p->pitch_channel - 1u] = 1u;
        for (uint32_t i = 0; i < LGS_MIDI_PAD_COUNT; i++) {
            const lgs_midi_assignment_t *a = &p->pads[i];
            if (a->behavior != LGS_MP_DISABLED && a->channel >= 1u && a->channel <= 16u) used[a->channel - 1u] = 1u;
            if (c->pad_toggle[i]) {
                lgs_ctl_push_unchecked(c, 0xb0u | (a->channel - 1u), a->number, 0u);
                c->pad_toggle[i] = 0u;
            }
        }
        for (uint32_t i = 0; i < LGS_MIDI_KNOB_COUNT; i++) if (p->knobs[i].behavior != LGS_MP_DISABLED) used[p->knobs[i].channel - 1u] = 1u;
        for (uint32_t i = 0; i < LGS_MIDI_FADER_COUNT; i++) if (p->faders[i].behavior != LGS_MP_DISABLED) used[p->faders[i].channel - 1u] = 1u;
        if (p->master.behavior != LGS_MP_DISABLED) used[p->master.channel - 1u] = 1u;
        if (p->pedal.behavior != LGS_MP_DISABLED) used[p->pedal.channel - 1u] = 1u;
        if (p->mod.behavior != LGS_MP_DISABLED) used[p->mod.channel - 1u] = 1u;
    } else {
        used[c->key_ch & 15u] = 1u;
        used[c->pad_ch & 15u] = 1u;
    }
    for (uint32_t ch = 0; ch < 16u; ch++) if (used[ch]) {
        if (c->pressure_active & (1u << ch)) lgs_ctl_push_unchecked(c, 0xd0u | ch, 0u, 0u);
        c->pressure_sent[ch] = 0u;
        lgs_ctl_push_unchecked(c, 0xb0u | ch, 64u, 0u);
        lgs_ctl_push_unchecked(c, 0xb0u | ch, 123u, 0u);
        lgs_ctl_push_unchecked(c, 0xb0u | ch, 120u, 0u);
    }
    c->blocked = 1;
}
static void lgs_ctl_unblock(lgs_controller_t *c);
static void lgs_ctl_release(lgs_controller_t *c);
static void lgs_ctl_profile_set(lgs_controller_t *c, const lgs_midi_profile_t *profile)
{
    if (!c || !lgs_midi_profile_valid(profile)) return;
    if (c->midi) lgs_ctl_release(c);
    c->profile = *profile;
    c->profile_ready = 1u;
    c->key_ch = (uint8_t)(profile->key_channel - 1u);
    c->pad_ch = (uint8_t)(profile->pads[0].channel - 1u);
    c->key_base_plus_one = (uint8_t)(profile->key_base + 1u);
    c->master_known = c->wheel_known = 0u;
    c->knob_bank = c->fader_bank = 0u;
    for (uint32_t i = 0; i < 14u; i++) c->knobs[i] = 0u;
    for (uint32_t i = 0; i < 16u; i++) c->pad_toggle[i] = 0u;
    for (uint32_t i = 0; i < 4u; i++) c->fader_cc[i] = profile->faders[i].number;
}
static int lgs_ctl_emit(lgs_controller_t *c, uint32_t st, uint32_t a, uint32_t b)
{
    if (c->blocked) return 0;
    if (c->write - c->read >= LGS_CTL_QUEUE) { c->overflow++; lgs_ctl_recover(c); lgs_ctl_unblock(c); return 0; }
    lgs_ctl_push_unchecked(c, st, a, b);
    if ((st & 0xF0u) == 0xB0u) {
        c->last_cc = (uint8_t)a; c->last_cc_value = (uint8_t)b;
        c->last_cc_channel = (uint8_t)((st & 15u) + 1u); c->last_cc_known = 1u;
    }
    return 1;
}
static void lgs_ctl_unblock(lgs_controller_t *c)
{
    if (!c->blocked || !c->connected || c->pedal) return;
    for (uint32_t i = 0; i < 37; i++) if (c->keys[i]) return;
    for (uint32_t i = 0; i < 16; i++) if (c->pads[i]) return;
    c->blocked = 0;
}
static uint32_t lgs_ctl_peek(const lgs_controller_t *c)
{
    return !c->connected || c->read == c->write ? 0u : c->events[c->read % LGS_CTL_QUEUE];
}
/* Peek, send and acknowledge must be serialized with producers by the transport. */
static void lgs_ctl_ack(lgs_controller_t *c, uint32_t ticket)
{
    if (c->connected && c->read == ticket && c->read != c->write) {
        uint32_t event = c->events[c->read % LGS_CTL_QUEUE];
        if ((event & 0xf0u) == 0xd0u) {
            uint16_t bit = (uint16_t)(1u << (event & 15u));
            if (event & 0x7f00u) c->pressure_active |= bit;
            else c->pressure_active &= (uint16_t)~bit;
        }
        c->read++;
    }
}
static void lgs_ctl_transport(lgs_controller_t *c, uint32_t connected)
{
    connected = connected != 0;
    if (connected == c->connected) return;
    c->connected = (uint8_t)connected;
    if (!connected) lgs_ctl_recover(c);
    else { c->wheel_known = 0; c->master_known = 0; lgs_ctl_unblock(c); }
}
static uint32_t lgs_ctl_next(lgs_controller_t *c)
{
    uint32_t event = lgs_ctl_peek(c);
    if (event) lgs_ctl_ack(c, c->read);
    return event;
}
static uint32_t lgs_ctl_key_base(const lgs_controller_t *c)
{ return c->key_base_plus_one ? (uint32_t)c->key_base_plus_one - 1u : 48u; }
static void lgs_ctl_key(lgs_controller_t *c, uint32_t k, uint32_t velocity);
static void lgs_ctl_bass_forget(lgs_controller_t *c);
static int lgs_ctl_key_rebase(lgs_controller_t *c, uint32_t first)
{
    uint8_t held[37];
    if (first > 91u) return 0;
    for (uint32_t k = 0; k < 37u; k++) held[k] = c->keys[k] ? c->key_velocity[k] : 0u;
    if (first == lgs_ctl_key_base(c)) return 1;
    c->bass_no_latch = 1u;
    for (uint32_t k = 0; k < 37u; k++) if (held[k]) lgs_ctl_key(c, k, 0u);
    lgs_ctl_bass_forget(c); c->bass_no_latch = 0u;
    c->key_base_plus_one = (uint8_t)(first + 1u);
    for (uint32_t k = 0; k < 37u; k++) if (held[k]) lgs_ctl_key(c, k, held[k]);
    return 1;
}
static int lgs_ctl_pad_owns(const lgs_controller_t *c, uint32_t note)
{
    for (uint32_t i = 0; i < 16u; i++) {
        const lgs_midi_assignment_t *a = &c->profile.pads[i];
        if (c->profile_ready && a->behavior == LGS_MP_NOTE && a->channel - 1u == c->key_ch && a->number == note && c->pads[i]) return 1;
    }
    return 0;
}
/* Lowest physically held or sustained key, used only when a new key is pressed. */
/* Expiry only releases the selection lock; it never creates a new note. */
static void lgs_ctl_bass_time(lgs_controller_t *c, uint32_t now_ms)
{
    c->bass_clock_ms = now_ms;
    if (c->bass_sustain_note_plus_one && now_ms - c->bass_sustain_since_ms >= 1000u)
        c->bass_sustain_note_plus_one = 0u;
}
static int32_t lgs_ctl_lowest_note(const lgs_controller_t *c)
{
    int32_t low = c->bass_sustain_note_plus_one ? (int32_t)c->bass_sustain_note_plus_one - 1 : 128;
    int32_t base = (int32_t)lgs_ctl_key_base(c);
    for (int32_t k = 0; k < 37; k++) if (c->keys[k]) { if (base + k < low) low = base + k; break; }
    return low < 128 ? low : -1;
}
static int lgs_ctl_key_owns(const lgs_controller_t *c, uint32_t note)
{
    int32_t k = (int32_t)note - (int32_t)lgs_ctl_key_base(c);
    if (k >= 0 && k < 37 && c->keys[k]) return 1;
    if (c->octave_double == 3u)
        return c->bass_active_note_plus_one > 12u && note == (uint32_t)c->bass_active_note_plus_one - 13u;
    k += c->octave_double == 1u ? 12 : c->octave_double == 2u ? -12 : 128;
    return k >= 0 && k < 37 && c->keys[k];
}
/* Forget the bass before changing the key base or doubling mode. */
static void lgs_ctl_bass_forget(lgs_controller_t *c)
{
    int32_t note = (int32_t)c->bass_active_note_plus_one - 13;
    uint32_t before = c->octave_double == 3u && note >= 0 && lgs_ctl_key_owns(c, (uint32_t)note);
    c->bass_sustain_note_plus_one = c->bass_active_note_plus_one = 0u;
    if (before && !lgs_ctl_key_owns(c, (uint32_t)note) && !lgs_ctl_pad_owns(c, (uint32_t)note))
        lgs_ctl_emit(c, 0x80u | c->key_ch, (uint32_t)note, 0u);
}
/* Only a newly pressed lowest note can start the duplicate; releases never promote a held key. */
static void lgs_ctl_lowest_key_event(lgs_controller_t *c, uint32_t k, uint32_t velocity)
{
    int32_t note = (int32_t)lgs_ctl_key_base(c) + (int32_t)k, low = lgs_ctl_lowest_note(c);
    uint8_t old_active = c->bass_active_note_plus_one, new_active = old_active;
    int32_t candidates[3]; uint8_t before[3], after[3];
    uint32_t repeat_bass = velocity && c->pedal && old_active == note + 1;
    if (velocity && (low < 0 || note <= low)) new_active = (uint8_t)(note + 1);
    else if (!velocity && old_active == note + 1 && (!c->pedal || c->bass_no_latch)) new_active = 0u;
    candidates[0] = note;
    candidates[1] = old_active ? (int32_t)old_active - 13 : -1;
    candidates[2] = new_active ? (int32_t)new_active - 13 : -1;
    for (uint32_t i = 0; i < 3u; i++) {
        int32_t n = candidates[i];
        if (n < 0 || n > 127 || (i && n == candidates[0]) || (i == 2u && n == candidates[1])) { candidates[i] = -1; before[i] = after[i] = 0; continue; }
        before[i] = (uint8_t)(lgs_ctl_key_owns(c, (uint32_t)n) || lgs_ctl_pad_owns(c, (uint32_t)n));
    }
    if (!velocity && c->pedal && !c->bass_no_latch && (!c->bass_sustain_note_plus_one || note <= (int32_t)c->bass_sustain_note_plus_one - 1)) {
        c->bass_sustain_note_plus_one = (uint8_t)(note + 1); c->bass_sustain_velocity = c->key_velocity[k];
        c->bass_sustain_since_ms = c->bass_clock_ms;
    }
    c->keys[k] = velocity != 0u; c->key_velocity[k] = (uint8_t)velocity; c->bass_active_note_plus_one = new_active;
    for (uint32_t i = 0; i < 3u; i++) if (candidates[i] >= 0)
        after[i] = (uint8_t)(lgs_ctl_key_owns(c, (uint32_t)candidates[i]) || lgs_ctl_pad_owns(c, (uint32_t)candidates[i]));
    for (uint32_t i = 0; i < 3u; i++) if (candidates[i] >= 0 && before[i] && !after[i])
        lgs_ctl_emit(c, 0x80u | c->key_ch, (uint32_t)candidates[i], 0);
    for (uint32_t i = 0; i < 3u; i++) if (candidates[i] >= 0 && !before[i] && after[i])
        lgs_ctl_emit(c, 0x90u | c->key_ch, (uint32_t)candidates[i], lgs_velocity_key_apply(velocity));
    /* Retrigger the sustained duplicate when its original key is played again.
     * Do not interrupt a physical key or pad sharing that MIDI note. */
    if (repeat_bass && note >= 12) {
        int32_t duplicate = note - 12, key = duplicate - (int32_t)lgs_ctl_key_base(c);
        if (!(key >= 0 && key < 37 && c->keys[key]) && !lgs_ctl_pad_owns(c, (uint32_t)duplicate)) {
            lgs_ctl_emit(c, 0x80u | c->key_ch, (uint32_t)duplicate, 0u);
            lgs_ctl_emit(c, 0x90u | c->key_ch, (uint32_t)duplicate, lgs_velocity_key_apply(velocity));
        }
    }
    if (!velocity) lgs_ctl_unblock(c);
}
static void lgs_ctl_key(lgs_controller_t *c, uint32_t k, uint32_t velocity)
{
    uint32_t note; int32_t other;
    if (!c->midi || k >= 37u || (!!velocity == !!c->keys[k])) return;
    if (c->octave_double == 3u) { lgs_ctl_lowest_key_event(c, k, velocity); return; }
    note = lgs_ctl_key_base(c) + k;
    other = (int32_t)note + (c->octave_double == 1u ? -12 : c->octave_double == 2u ? 12 : 128);
    if (velocity) {
        uint32_t original_owned = lgs_ctl_key_owns(c, note) || lgs_ctl_pad_owns(c, note);
        uint32_t other_owned = other >= 0 && other <= 127 && (lgs_ctl_key_owns(c, (uint32_t)other) || lgs_ctl_pad_owns(c, (uint32_t)other));
        c->keys[k] = 1u; c->key_velocity[k] = (uint8_t)velocity;
        if (!original_owned) lgs_ctl_emit(c, 0x90u | c->key_ch, note, lgs_velocity_key_apply(velocity));
        if (other >= 0 && other <= 127 && !other_owned) lgs_ctl_emit(c, 0x90u | c->key_ch, (uint32_t)other, lgs_velocity_key_apply(velocity));
    } else {
        c->keys[k] = 0u; c->key_velocity[k] = 0u;
        if (!lgs_ctl_key_owns(c, note) && !lgs_ctl_pad_owns(c, note)) lgs_ctl_emit(c, 0x80u | c->key_ch, note, 0);
        if (other >= 0 && other <= 127 && !lgs_ctl_key_owns(c, (uint32_t)other) && !lgs_ctl_pad_owns(c, (uint32_t)other)) lgs_ctl_emit(c, 0x80u | c->key_ch, (uint32_t)other, 0);
        lgs_ctl_unblock(c);
    }
}
static void lgs_ctl_octave_double_set(lgs_controller_t *c, uint32_t mode)
{
    uint8_t held[37];
    if (mode > 3u) mode = 0u;
    if (c->octave_double == mode) return;
    for (uint32_t k = 0; k < 37u; k++) held[k] = c->keys[k] ? c->key_velocity[k] : 0u;
    c->bass_no_latch = 1u;
    for (uint32_t k = 0; k < 37u; k++) if (held[k]) lgs_ctl_key(c, k, 0u);
    lgs_ctl_bass_forget(c); c->bass_no_latch = 0u;
    c->octave_double = (uint8_t)mode;
    for (uint32_t k = 0; k < 37u; k++) if (held[k]) lgs_ctl_key(c, k, held[k]);
}
static void lgs_ctl_pad(lgs_controller_t *c, uint32_t p, uint32_t velocity)
{
    const lgs_midi_assignment_t *a;
    uint32_t ch;
    if (!c->midi || p >= 16u) return;
    a = &c->profile.pads[p];
    ch = a->channel ? (uint32_t)a->channel - 1u : c->pad_ch;
    if (velocity && !c->pads[p]) {
        c->pads[p] = 1;
        if (a->behavior == LGS_MP_NOTE) {
            if (!(ch == c->key_ch && lgs_ctl_key_owns(c, a->number))) lgs_ctl_emit(c, 0x90u | ch, a->number, lgs_velocity_pad_apply(velocity));
        } else if (a->behavior == LGS_MP_CC_MOMENTARY) lgs_ctl_emit(c, 0xB0u | ch, a->number, 127u);
        else if (a->behavior == LGS_MP_CC_TOGGLE) {
            uint8_t next = (uint8_t)!c->pad_toggle[p];
            if (lgs_ctl_emit(c, 0xB0u | ch, a->number, next ? 127u : 0u)) c->pad_toggle[p] = next;
        }
    } else if (!velocity && c->pads[p]) {
        c->pads[p] = 0;
        if (a->behavior == LGS_MP_NOTE) {
            if (!(ch == c->key_ch && lgs_ctl_key_owns(c, a->number))) lgs_ctl_emit(c, 0x80u | ch, a->number, 0);
        } else if (a->behavior == LGS_MP_CC_MOMENTARY) lgs_ctl_emit(c, 0xB0u | ch, a->number, 0u);
        lgs_ctl_unblock(c);
    }
}
static void lgs_ctl_pedal(lgs_controller_t *c, uint32_t down)
{
    if (!c->midi) return;
    down = down != 0;
    if (down != c->pedal) {
        if (!down && c->octave_double == 3u) {
            int32_t bass = (int32_t)c->bass_active_note_plus_one - 1;
            int32_t k = bass - (int32_t)lgs_ctl_key_base(c), duplicate = bass - 12;
            uint32_t before = bass >= 0 && duplicate >= 0 && lgs_ctl_key_owns(c, (uint32_t)duplicate);
            c->bass_sustain_note_plus_one = 0u;
            if (bass >= 0 && !(k >= 0 && k < 37 && c->keys[k])) c->bass_active_note_plus_one = 0u;
            if (before && !lgs_ctl_key_owns(c, (uint32_t)duplicate) && !lgs_ctl_pad_owns(c, (uint32_t)duplicate))
                lgs_ctl_emit(c, 0x80u | c->key_ch, (uint32_t)duplicate, 0u);
        } else if (!down) c->bass_sustain_note_plus_one = 0u;
        c->pedal = (uint8_t)down;
        const lgs_midi_assignment_t *a = &c->profile.pedal;
        if (a->behavior == LGS_MP_CC_MOMENTARY) lgs_ctl_emit(c, 0xb0u | (a->channel - 1u), a->number, down ? 127u : 0u);
        lgs_ctl_unblock(c);
    }
}
/* Channel pressure follows the strongest held note pad on each channel. */
static void lgs_ctl_pad_pressures(lgs_controller_t *c, const uint8_t *pressure)
{
    uint8_t max_pressure[16] = {0};
    if (!c->midi || c->blocked) return;
    if (pressure) for (uint32_t p = 0; p < 16u; p++) {
        const lgs_midi_assignment_t *a = &c->profile.pads[p];
        if (c->pads[p] && a->behavior == LGS_MP_NOTE && a->channel >= 1u && a->channel <= 16u) {
            uint32_t ch = a->channel - 1u, v = pressure[p] > 127u ? 127u : pressure[p];
            if (v > max_pressure[ch]) max_pressure[ch] = (uint8_t)v;
        }
    }
    for (uint32_t ch = 0; ch < 16u; ch++) {
        uint32_t v = max_pressure[ch], prev = c->pressure_sent[ch];
        if (v == prev || (v && v != 127u && v + 1u >= prev && v <= prev + 1u)) continue;
        if (v && c->write - c->read >= LGS_CTL_QUEUE - 32u) continue;
        if (lgs_ctl_emit(c, 0xd0u | ch, v, 0u)) {
            c->pressure_sent[ch] = (uint8_t)v;
            if (v) c->pressure_active |= (uint16_t)(1u << ch);
        }
        if (c->blocked) return;
    }
}
static void lgs_ctl_release(lgs_controller_t *c)
{
    for (uint32_t k = 0; k < 37u; k++) lgs_ctl_key(c, k, 0);
    for (uint32_t p = 0; p < 16u; p++) {
        lgs_ctl_pad(c, p, 0);
        if (c->pad_toggle[p]) {
            const lgs_midi_assignment_t *a = &c->profile.pads[p];
            lgs_ctl_emit(c, 0xb0u | (a->channel - 1u), a->number, 0u);
            c->pad_toggle[p] = 0u;
        }
    }
    lgs_ctl_pad_pressures(c, 0);
    lgs_ctl_pedal(c, 0);
}
static void lgs_ctl_mode(lgs_controller_t *c, uint32_t midi)
{
    midi = midi != 0;
    if (c->midi == midi) return;
    if (midi && !c->profile_ready) {
        lgs_midi_profile_t p;
        lgs_midi_profile_default(&p);
        p.key_base = (uint8_t)lgs_ctl_key_base(c);
        if (c->key_ch) p.key_channel = (uint8_t)(c->key_ch + 1u);
        if (c->pad_ch) for (uint32_t i = 0; i < LGS_MIDI_PAD_COUNT; i++) p.pads[i].channel = (uint8_t)(c->pad_ch + 1u);
        for (uint32_t i = 0; i < 4u; i++) if (c->fader_cc[i]) p.faders[i].number = c->fader_cc[i];
        lgs_ctl_profile_set(c, &p);
    }
    if (c->midi) {
        uint32_t stale_attack = 0;
        for (uint32_t i = c->read; i != c->write; i++) {
            uint32_t e = c->events[i % LGS_CTL_QUEUE];
            if ((e & 0xf0u) == 0x90u && ((e >> 16) & 127u)) { stale_attack = 1; break; }
        }
        lgs_ctl_release(c);
        if (stale_attack) { lgs_ctl_recover(c); lgs_ctl_unblock(c); }
    } else c->wheel_known = 0;
    c->midi = (uint8_t)midi;
}
static void lgs_ctl_fader(lgs_controller_t *c, uint32_t f, uint32_t v)
{
    uint32_t i = (uint32_t)c->fader_bank * 4u + f;
    if (c->midi && f < 4u && c->profile.faders[i].behavior == LGS_MP_CC_ABSOLUTE)
        lgs_ctl_emit(c, 0xb0u | (c->profile.faders[i].channel - 1u), c->profile.faders[i].number, v > 127u ? 127u : v);
}
static void lgs_ctl_knob_bank(lgs_controller_t *c, uint32_t bank)
{ c->knob_bank = (uint8_t)(bank != 0u); }
static void lgs_ctl_fader_bank(lgs_controller_t *c, uint32_t bank)
{
    c->fader_bank = (uint8_t)(bank != 0u);
    for (uint32_t i = 0; i < 4u; i++) c->fader_cc[i] = c->profile.faders[4u * c->fader_bank + i].number;
}
static void lgs_ctl_master(lgs_controller_t *c, uint32_t v)
{
    const lgs_midi_assignment_t *a = &c->profile.master;
    uint8_t value = (uint8_t)((v > 1023u ? 1023u : v) * 127u / 1023u);
    if (!c->midi || a->behavior != LGS_MP_CC_ABSOLUTE || (c->master_known && c->master_sent == value)) return;
    if (lgs_ctl_emit(c, 0xB0u | (a->channel - 1u), a->number, value)) { c->master_sent = value; c->master_known = 1u; }
}
static void lgs_ctl_pitch14(lgs_controller_t *c, uint32_t value, uint32_t hysteresis)
{
    uint32_t previous = c->wheel_sent[0];
    if (!c->midi) return;
    if (value > 16383u) value = 16383u;
    if (c->wheel_known & 1u) {
        if (value == previous) return;
        if (value != 0u && value != 8192u && value != 16383u &&
            value + hysteresis >= previous && value <= previous + hysteresis) return;
    }
    if (!lgs_ctl_emit(c, 0xe0u | (c->profile.pitch_channel - 1u), value & 127u, value >> 7)) return;
    c->wheel_known |= 1u;
    c->wheel_sent[0] = (uint16_t)value;
}
static void lgs_ctl_wheel(lgs_controller_t *c, uint32_t w, uint32_t v)
{
    uint32_t known, value;
    if (!c->midi || w >= 2u) return;
    if (!w) {
        uint32_t b, delta;
        if (v >= 1023u) b = 16383u;
        else if (v <= 512u) b = v * 16u;
        else {
            delta = v - 512u;
            b = 8192u + delta * 16u + delta * 15u / 511u;
        }
        if (b > 8192u) {
            delta = b - 8192u;
            b = delta <= 128u ? 8192u : 8192u + (delta - 128u) * 8191u / 8063u;
        } else if (b < 8192u) {
            delta = 8192u - b;
            b = delta <= 128u ? 8192u : 8192u - (delta - 128u) * 8192u / 8064u;
        }
        lgs_ctl_pitch14(c, b, 32u);
        return;
    } else {
        value = v >= 620u ? 0u : v <= 485u ? 127u : (620u - v) * 127u / 135u;
        known = 2u;
        if ((c->wheel_known & known) && value != 0u && value != 127u) {
            uint32_t previous = c->wheel_sent[1];
            if (value + 1u >= previous && value <= previous + 1u) return;
        }
    }
    const lgs_midi_assignment_t *a = w ? &c->profile.mod : &c->profile.master;
    uint32_t channel = w ? (a->channel - 1u) : (uint32_t)c->profile.pitch_channel - 1u;
    if (w && a->behavior != LGS_MP_CC_ABSOLUTE) return;
    if ((c->wheel_known & known) && c->wheel_sent[w] == value) return;
    if (!lgs_ctl_emit(c, w ? 0xb0u | channel : 0xe0u | channel,
                      w ? a->number : value & 127u, w ? value : value >> 7)) return;
    c->wheel_known |= (uint8_t)known;
    c->wheel_sent[w] = (uint16_t)value;
}
static void lgs_ctl_enc(lgs_controller_t *c, uint32_t e, int32_t steps)
{
    uint32_t i = (uint32_t)c->knob_bank * 7u + e;
    if (!c->midi || e >= 7u) return;
    const lgs_midi_assignment_t *a = &c->profile.knobs[i];
    if (a->behavior == LGS_MP_CC_RELATIVE) {
        int32_t delta = steps > 63 ? 63 : steps < -63 ? -63 : steps;
        lgs_ctl_emit(c, 0xb0u | (a->channel - 1u), a->number, (uint32_t)(64 + delta));
    } else if (a->behavior == LGS_MP_CC_ABSOLUTE) {
        int32_t v = (int32_t)c->knobs[i] + (steps > 127 ? 127 : steps < -127 ? -127 : steps);
        c->knobs[i] = (uint8_t)(v < 0 ? 0 : v > 127 ? 127 : v);
        lgs_ctl_emit(c, 0xb0u | (a->channel - 1u), a->number, c->knobs[i]);
    }
}
