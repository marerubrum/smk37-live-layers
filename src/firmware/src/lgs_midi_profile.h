/* SPDX-License-Identifier: GPL-3.0-only */
#pragma once
#include <stdint.h>

#define LGS_MIDI_PROFILE_SCHEMA 1u
#define LGS_MIDI_PROFILE_COUNT 4u
#define LGS_MIDI_PROFILE_BYTES 130u
#define LGS_MIDI_PROFILE_COLOR_BYTES 178u
#define LGS_MIDI_PROFILE_COLOR_SCHEMA 2u
#define LGS_MIDI_PAD_COUNT 16u
#define LGS_MIDI_KNOB_COUNT 14u
#define LGS_MIDI_FADER_COUNT 8u

enum { LGS_MP_DISABLED, LGS_MP_NOTE, LGS_MP_CC_MOMENTARY, LGS_MP_CC_TOGGLE, LGS_MP_CC_ABSOLUTE, LGS_MP_CC_RELATIVE };

typedef struct { uint8_t behavior, number, channel; } lgs_midi_assignment_t;
typedef struct {
    uint8_t key_channel, key_base, key_curve, pad_curve;
    lgs_midi_assignment_t pads[LGS_MIDI_PAD_COUNT];
    lgs_midi_assignment_t knobs[LGS_MIDI_KNOB_COUNT];
    lgs_midi_assignment_t faders[LGS_MIDI_FADER_COUNT];
    lgs_midi_assignment_t master, pedal, mod;
    uint8_t pitch_channel;
} lgs_midi_profile_t;

static int lgs_midi_profile_valid(const lgs_midi_profile_t *p)
{
    if (!p || p->key_channel < 1u || p->key_channel > 16u || p->key_base > 91u || p->key_curve > 3u || p->pad_curve > 3u ||
        p->pitch_channel < 1u || p->pitch_channel > 16u) return 0;
    for (uint32_t i = 0; i < LGS_MIDI_PAD_COUNT; i++) {
        const lgs_midi_assignment_t *a = &p->pads[i];
        if (a->channel < 1u || a->channel > 16u || a->behavior > LGS_MP_CC_TOGGLE ||
            (a->behavior == LGS_MP_NOTE && a->number > 127u) ||
            ((a->behavior == LGS_MP_CC_MOMENTARY || a->behavior == LGS_MP_CC_TOGGLE) && a->number > 119u) ||
            (a->behavior == LGS_MP_DISABLED && a->number > 127u)) return 0;
    }
    for (uint32_t i = 0; i < LGS_MIDI_KNOB_COUNT; i++) {
        const lgs_midi_assignment_t *a = &p->knobs[i];
        if (a->channel < 1u || a->channel > 16u || (a->behavior != LGS_MP_DISABLED && a->behavior != LGS_MP_CC_ABSOLUTE && a->behavior != LGS_MP_CC_RELATIVE) ||
            (a->behavior != LGS_MP_DISABLED && a->number > 119u) || (a->behavior == LGS_MP_DISABLED && a->number > 127u)) return 0;
    }
    for (uint32_t i = 0; i < LGS_MIDI_FADER_COUNT; i++) {
        const lgs_midi_assignment_t *a = &p->faders[i];
        if (a->channel < 1u || a->channel > 16u || (a->behavior != LGS_MP_DISABLED && a->behavior != LGS_MP_CC_ABSOLUTE) ||
            (a->behavior != LGS_MP_DISABLED && a->number > 119u) || (a->behavior == LGS_MP_DISABLED && a->number > 127u)) return 0;
    }
    const lgs_midi_assignment_t *global[] = {&p->master, &p->pedal, &p->mod};
    const uint8_t behavior[] = {LGS_MP_CC_ABSOLUTE, LGS_MP_CC_MOMENTARY, LGS_MP_CC_ABSOLUTE};
    for (uint32_t i = 0; i < 3u; i++) {
        const lgs_midi_assignment_t *a = global[i];
        if (a->channel < 1u || a->channel > 16u || (a->behavior != LGS_MP_DISABLED && a->behavior != behavior[i]) ||
            (a->behavior == LGS_MP_DISABLED ? a->number > 127u : a->number > 119u)) return 0;
    }
    return 1;
}

static void lgs_midi_profile_default(lgs_midi_profile_t *p)
{
    if (!p) return;
    p->key_channel = 1u; p->key_base = 48u; p->key_curve = 0u; p->pad_curve = 0u;
    for (uint32_t i = 0; i < LGS_MIDI_PAD_COUNT; i++) p->pads[i] = (lgs_midi_assignment_t){LGS_MP_NOTE, (uint8_t)(36u + i), 10u};
    for (uint32_t i = 0; i < LGS_MIDI_KNOB_COUNT; i++) p->knobs[i] = (lgs_midi_assignment_t){LGS_MP_CC_ABSOLUTE, (uint8_t)(i < 7u ? 70u + i : 102u + i - 7u), 1u};
    for (uint32_t i = 0; i < LGS_MIDI_FADER_COUNT; i++) p->faders[i] = (lgs_midi_assignment_t){LGS_MP_CC_ABSOLUTE, (uint8_t)(20u + i), 1u};
    p->master = (lgs_midi_assignment_t){LGS_MP_CC_ABSOLUTE, 7u, 1u};
    p->pedal = (lgs_midi_assignment_t){LGS_MP_CC_MOMENTARY, 64u, 1u};
    p->mod = (lgs_midi_assignment_t){LGS_MP_CC_ABSOLUTE, 1u, 1u};
    p->pitch_channel = 1u;
}

static uint32_t lgs_midi_profile_encode(const lgs_midi_profile_t *p, uint32_t slot, uint8_t *out, uint32_t cap)
{
    uint32_t n = 0;
    if (!out || cap < LGS_MIDI_PROFILE_BYTES || slot >= LGS_MIDI_PROFILE_COUNT || !lgs_midi_profile_valid(p)) return 0u;
    out[n++] = LGS_MIDI_PROFILE_SCHEMA; out[n++] = (uint8_t)slot; out[n++] = p->key_channel; out[n++] = p->key_base;
    out[n++] = p->key_curve; out[n++] = p->pad_curve;
    for (uint32_t i = 0; i < LGS_MIDI_PAD_COUNT; i++) { out[n++] = p->pads[i].behavior; out[n++] = p->pads[i].number; out[n++] = p->pads[i].channel; }
    for (uint32_t i = 0; i < LGS_MIDI_KNOB_COUNT; i++) {
        uint8_t behavior = p->knobs[i].behavior == LGS_MP_CC_ABSOLUTE ? 1u : p->knobs[i].behavior == LGS_MP_CC_RELATIVE ? 2u : 0u;
        out[n++] = behavior; out[n++] = p->knobs[i].number; out[n++] = p->knobs[i].channel;
    }
    for (uint32_t i = 0; i < LGS_MIDI_FADER_COUNT; i++) { out[n++] = p->faders[i].behavior == LGS_MP_DISABLED ? 0u : 1u; out[n++] = p->faders[i].number; out[n++] = p->faders[i].channel; }
    const lgs_midi_assignment_t *global[] = {&p->master, &p->pedal, &p->mod};
    const uint8_t type[] = {1u, 2u, 1u};
    for (uint32_t i = 0; i < 3u; i++) { out[n++] = global[i]->behavior == LGS_MP_DISABLED ? 0u : type[i]; out[n++] = global[i]->number; out[n++] = global[i]->channel; }
    out[n++] = p->pitch_channel;
    return n == LGS_MIDI_PROFILE_BYTES ? n : 0u;
}

static int lgs_midi_profile_decode(lgs_midi_profile_t *p, uint32_t expected_slot, const uint8_t *in, uint32_t n)
{
    uint32_t i = 6u;
    if (!p || !in || n != LGS_MIDI_PROFILE_BYTES || (in[0] != LGS_MIDI_PROFILE_SCHEMA && in[0] != LGS_MIDI_PROFILE_COLOR_SCHEMA) || in[1] != expected_slot || expected_slot >= LGS_MIDI_PROFILE_COUNT) return 0;
    p->key_channel = in[2]; p->key_base = in[3]; p->key_curve = in[4]; p->pad_curve = in[5];
    for (uint32_t j = 0; j < LGS_MIDI_PAD_COUNT; j++) { p->pads[j] = (lgs_midi_assignment_t){in[i], in[i + 1u], in[i + 2u]}; i += 3u; }
    for (uint32_t j = 0; j < LGS_MIDI_KNOB_COUNT; j++) {
        uint8_t behavior = in[i] == 1u ? LGS_MP_CC_ABSOLUTE : in[i] == 2u ? LGS_MP_CC_RELATIVE : LGS_MP_DISABLED;
        if (in[i] > 2u) return 0;
        p->knobs[j] = (lgs_midi_assignment_t){behavior, in[i + 1u], in[i + 2u]}; i += 3u;
    }
    for (uint32_t j = 0; j < LGS_MIDI_FADER_COUNT; j++) {
        if (in[i] > 1u) return 0;
        p->faders[j] = (lgs_midi_assignment_t){in[i] ? LGS_MP_CC_ABSOLUTE : LGS_MP_DISABLED, in[i + 1u], in[i + 2u]}; i += 3u;
    }
    const uint8_t wire_type[] = {1u, 2u, 1u};
    const uint8_t behavior[] = {LGS_MP_CC_ABSOLUTE, LGS_MP_CC_MOMENTARY, LGS_MP_CC_ABSOLUTE};
    lgs_midi_assignment_t *global[] = {&p->master, &p->pedal, &p->mod};
    for (uint32_t j = 0; j < 3u; j++) {
        if (in[i] != 0u && in[i] != wire_type[j]) return 0;
        global[j]->behavior = in[i] ? behavior[j] : LGS_MP_DISABLED; global[j]->number = in[i + 1u]; global[j]->channel = in[i + 2u]; i += 3u;
    }
    p->pitch_channel = in[i++];
    return i == n && lgs_midi_profile_valid(p);
}

static uint16_t lgs_midi_profile_crc16(const uint8_t *bytes, uint32_t n)
{
    uint32_t crc = 0u;
    while (n--) {
        crc ^= (uint32_t)*bytes++ << 8;
        for (uint32_t i = 0; i < 8u; i++) crc = (crc & 0x8000u) ? ((crc << 1) ^ 0x1021u) & 0xffffu : (crc << 1) & 0xffffu;
    }
    return (uint16_t)crc;
}

typedef struct {
    uint8_t active, transaction, slot;
    uint16_t length, expected_crc, received;
    uint8_t bytes[LGS_MIDI_PROFILE_COLOR_BYTES];
    lgs_midi_profile_t decoded;
} lgs_midi_profile_stage_t;

static void lgs_midi_profile_abort(lgs_midi_profile_stage_t *s, uint32_t transaction)
{
    if (s && s->active && s->transaction == transaction) s->active = 0u;
}

static int lgs_midi_profile_begin(lgs_midi_profile_stage_t *s, uint32_t transaction, uint32_t slot,
                                  uint32_t length, uint32_t crc)
{
    if (!s || transaction < 1u || transaction > 127u || slot >= LGS_MIDI_PROFILE_COUNT ||
        (length != LGS_MIDI_PROFILE_BYTES && length != LGS_MIDI_PROFILE_COLOR_BYTES) || crc > 0xffffu) return 0;
    s->active = 1u; s->transaction = (uint8_t)transaction; s->slot = (uint8_t)slot;
    s->length = (uint16_t)length; s->expected_crc = (uint16_t)crc; s->received = 0u;
    return 1;
}

static int lgs_midi_profile_data(lgs_midi_profile_stage_t *s, uint32_t transaction, uint32_t offset,
                                 const uint8_t *bytes, uint32_t n)
{
    if (!s || !s->active || s->transaction != transaction || !bytes || !n || n > 28u || s->received > s->length || offset != s->received ||
        n > s->length - s->received) return 0;
    for (uint32_t i = 0; i < n; i++) if (bytes[i] > 127u) return 0;
    for (uint32_t i = 0; i < n; i++) s->bytes[s->received + i] = bytes[i];
    s->received = (uint16_t)(s->received + n);
    return 1;
}

static int lgs_midi_profile_finish(lgs_midi_profile_stage_t *s, uint32_t transaction, uint32_t slot)
{
    lgs_midi_profile_t decoded;
    if (!s || !s->active || s->transaction != transaction || s->slot != slot || s->received != s->length ||
        lgs_midi_profile_crc16(s->bytes, s->length) != s->expected_crc ||
        (s->length == LGS_MIDI_PROFILE_BYTES ? s->bytes[0] != LGS_MIDI_PROFILE_SCHEMA : s->bytes[0] != LGS_MIDI_PROFILE_COLOR_SCHEMA) ||
        !lgs_midi_profile_decode(&decoded, slot, s->bytes, LGS_MIDI_PROFILE_BYTES)) {
        if (s) s->active = 0u;
        return 0;
    }
    s->decoded = decoded;
    s->active = 0u;
    return 1;
}
