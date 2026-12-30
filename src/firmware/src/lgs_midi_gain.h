/* SPDX-License-Identifier: GPL-3.0-only */
#pragma once
#include <stdint.h>
#define LGS_MIDI_LIMIT 29204
typedef struct { int32_t boost_q12, envelope_q15; uint8_t limiting; } lgs_midi_gain_t;
static void lgs_midi_gain_reset(lgs_midi_gain_t *s)
{
    s->boost_q12 = 4096; s->envelope_q15 = 32768; s->limiting = 0u;
}
static void lgs_midi_gain_frame(lgs_midi_gain_t *s, int32_t *left, int32_t *right, int32_t master, uint8_t mono)
{
    int32_t target = mono ? 11543 : 8173;
    int32_t d = target - s->boost_q12;
    if (d > 17) d = 17; else if (d < -17) d = -17;
    s->boost_q12 += d;
    int32_t l = (int32_t)(((int64_t)*left * master * s->boost_q12) >> 24);
    int32_t r = (int32_t)(((int64_t)*right * master * s->boost_q12) >> 24);
    int32_t al = l < 0 ? -l : l, ar = r < 0 ? -r : r, peak = al > ar ? al : ar;
    int32_t limit = peak > LGS_MIDI_LIMIT ? (LGS_MIDI_LIMIT * 32768) / peak : 32768;
    if (limit < s->envelope_q15) s->envelope_q15 = limit;
    else if (s->envelope_q15 < 32768) s->envelope_q15 += (32768 - s->envelope_q15 + 4095) / 4096;
    if (s->envelope_q15 > limit) s->envelope_q15 = limit;
    s->limiting = s->envelope_q15 < 32760;
    *left = (int32_t)(((int64_t)l * s->envelope_q15) >> 15);
    *right = (int32_t)(((int64_t)r * s->envelope_q15) >> 15);
    if (*left > LGS_MIDI_LIMIT) *left = LGS_MIDI_LIMIT;
    if (*left < -LGS_MIDI_LIMIT) *left = -LGS_MIDI_LIMIT;
    if (*right > LGS_MIDI_LIMIT) *right = LGS_MIDI_LIMIT;
    if (*right < -LGS_MIDI_LIMIT) *right = -LGS_MIDI_LIMIT;
}
