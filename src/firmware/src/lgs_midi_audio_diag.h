/* SPDX-License-Identifier: GPL-3.0-only */
#pragma once
#include <stdint.h>

typedef struct {
    uint32_t frames, samples, energy, window_peak;
    volatile uint32_t peak, rms, hold, limit;
} lgs_audio_meter_t;

static volatile uint8_t lgs_midi_audio_diag_active;
static lgs_audio_meter_t lgs_diag_usb, lgs_diag_mix, lgs_diag_out;

static uint32_t lgs_diag_isqrt(uint32_t v)
{
    uint32_t n = 0u, bit = 1u << 15;
    while (bit) { uint32_t x = n | bit; if (x * x <= v) n = x; bit >>= 1; }
    return n;
}

static void lgs_diag_feed(lgs_audio_meter_t *m, int32_t l, int32_t r)
{
    uint32_t a = (uint32_t)(l < 0 ? -l : l), b = (uint32_t)(r < 0 ? -r : r);
    uint32_t peak = a > b ? a : b;
    if (peak > 32768u) peak = 32768u;
    if (peak > m->window_peak) m->window_peak = peak;
    if (peak >= 32767u && m->limit != UINT32_MAX) m->limit++;
    a = (a > 32768u ? 32768u : a) >> 6;
    b = (b > 32768u ? 32768u : b) >> 6;
    m->energy += a * a + b * b;
    m->samples++;
    if (++m->frames >= 8000u) {
        uint32_t rms = lgs_diag_isqrt(m->energy / (m->samples * 2u)) << 6;
        m->peak = m->window_peak; m->rms = rms;
        if (m->window_peak > m->hold) m->hold = m->window_peak;
        m->frames = m->samples = m->energy = m->window_peak = 0u;
    }
}

static void lgs_diag_clear(void)
{
    lgs_diag_usb = (lgs_audio_meter_t){0};
    lgs_diag_mix = (lgs_audio_meter_t){0};
    lgs_diag_out = (lgs_audio_meter_t){0};
}
