/* SPDX-License-Identifier: GPL-3.0-only */
/* USB host audio return: fixed 48 kHz stereo PCM16 into the final Q15 mix. */
#pragma once
#include <stdint.h>
#include "lgs_output_mix.h"
#ifndef UAC_FIR_L
#include "uac_fir.h"
#endif

#define LGS_USB_PLAYBACK_RING_FRAMES 1024u
#define LGS_USB_PLAYBACK_PACKET_FRAMES 49u
#define LGS_USB_PLAYBACK_PRIME_FRAMES 384u
/* Two milliseconds at the device rate, only at a discontinuity. */
#define LGS_USB_FADE_FRAMES 88u

#ifndef LGS_AUDIO_DIAG_ACTIVE
#define LGS_AUDIO_DIAG_ACTIVE 0u
#define LGS_AUDIO_DIAG_USB(l,r) do { (void)(l); (void)(r); } while (0)
#define LGS_AUDIO_DIAG_MIX(l,r) do { (void)(l); (void)(r); } while (0)
#endif

typedef struct {
    uint32_t ring[LGS_USB_PLAYBACK_RING_FRAMES];
    volatile uint32_t write_frames, read_frames;
    volatile uint32_t generation;
    volatile uint8_t active;
    uint8_t primed;
    uint32_t fraction_q16;
    int32_t fill_error_q8;
    uint32_t packets, frames, underruns, overruns;
    int32_t last_l, last_r;
    uint32_t fade_in;
    uint32_t diag_min_fill, diag_last_shortage;
} lgs_usb_playback_t;

#define LGS_USB_PLAYBACK_PUBLISH() __asm__ volatile ("" ::: "memory")

static void lgs_usb_playback_stream(lgs_usb_playback_t *p, uint8_t active)
{
    p->active = 0u;
    p->generation++;
    LGS_USB_PLAYBACK_PUBLISH();
    p->write_frames = 0u;
    p->read_frames = 0u;
    p->fraction_q16 = 0u;
    p->fill_error_q8 = 0;
    p->primed = 0u;
    p->last_l = p->last_r = 0;
    p->fade_in = 0u;
    LGS_USB_PLAYBACK_PUBLISH();
    p->active = active != 0u;
}

static int lgs_usb_playback_push(lgs_usb_playback_t *p, const uint8_t *data, uint32_t bytes)
{
    uint32_t n, w, fill, i;
    if (!p->active)
        return 0;
    if (!data || !bytes || (bytes & 3u))
        return 0;
    n = bytes / 4u;
    if (n > LGS_USB_PLAYBACK_PACKET_FRAMES)
        return 0;
    w = p->write_frames;
    fill = w - p->read_frames;
    if (LGS_USB_PLAYBACK_RING_FRAMES - fill < n) {
        p->overruns++;
        return 0;
    }
    for (i = 0; i < n; i++) {
        uint32_t at = (w + i) & (LGS_USB_PLAYBACK_RING_FRAMES - 1u);
        uint32_t l = (uint16_t)(data[4u * i] | (uint16_t)data[4u * i + 1u] << 8);
        uint32_t r = (uint16_t)(data[4u * i + 2u] | (uint16_t)data[4u * i + 3u] << 8);
        p->ring[at] = l | (r << 16);
    }
    if (LGS_AUDIO_DIAG_ACTIVE) for (i = 0; i < n; i++) {
        uint32_t packed = p->ring[(w + i) & (LGS_USB_PLAYBACK_RING_FRAMES - 1u)];
        LGS_AUDIO_DIAG_USB((int16_t)packed, (int16_t)(packed >> 16));
    }
    LGS_USB_PLAYBACK_PUBLISH();
    p->write_frames = w + n;
    p->packets++;
    p->frames += n;
    return 1;
}

static void lgs_usb_playback_mix_mode(lgs_usb_playback_t *p, int32_t *stereo_q15, uint32_t frames, uint8_t mono)
{
    uint32_t r, fill, i, pos, step, generation, required;
    int32_t adjust, last_l = 0, last_r = 0;
    if (!p->active || !frames)
        return;
    generation = p->generation;
    r = p->read_frames;
    fill = p->write_frames - r;
    pos = p->fraction_q16;
    if (!p->primed) {
        if (fill < LGS_USB_PLAYBACK_PRIME_FRAMES)
            return;
        r = p->write_frames - LGS_USB_PLAYBACK_PRIME_FRAMES;
        for (i = 0; i < 5u; i++)
            p->ring[(r - 5u + i) & (LGS_USB_PLAYBACK_RING_FRAMES - 1u)] = 0u;
        pos = 0u;
        p->fill_error_q8 = 0;
        p->primed = 1u;
        p->fade_in = LGS_USB_FADE_FRAMES;
        fill = LGS_USB_PLAYBACK_PRIME_FRAMES;
    }
    p->fill_error_q8 += (((int32_t)fill - (int32_t)LGS_USB_PLAYBACK_PRIME_FRAMES) * 256 - p->fill_error_q8) / 20;
    adjust = p->fill_error_q8 / 128;
    if (adjust > 400) adjust = 400;
    if (adjust < -400) adjust = -400;
    /* 65536 * 48000 / 44117.647: 48 kHz host to the SMK I2S clock. */
    step = (uint32_t)(71303 + adjust);
    required = (uint32_t)(((uint64_t)frames * step + pos) >> 16) + UAC_FIR_N;
    if (LGS_AUDIO_DIAG_ACTIVE && fill < p->diag_min_fill)
        p->diag_min_fill = fill;
    if (fill < required) {
        p->underruns++;
        if (LGS_AUDIO_DIAG_ACTIVE) p->diag_last_shortage = required - fill;
        if (p->generation != generation)
            return;
        /* The last USB sample is continued briefly toward zero. This is added
         * to the USB lane only; other audio in the output block is preserved. */
        for (i = 0; i < frames && i < LGS_USB_FADE_FRAMES; i++) {
            int32_t scale = (int32_t)(LGS_USB_FADE_FRAMES - 1u - i);
            stereo_q15[2u*i] = lgs_output_sum(stereo_q15[2u*i], p->last_l * scale / (int32_t)LGS_USB_FADE_FRAMES);
            stereo_q15[2u*i+1u] = lgs_output_sum(stereo_q15[2u*i+1u], p->last_r * scale / (int32_t)LGS_USB_FADE_FRAMES);
        }
        p->last_l = p->last_r = 0;
        p->primed = 0u;
        LGS_USB_PLAYBACK_PUBLISH();
        p->read_frames = p->write_frames;
        p->fraction_q16 = 0u;
        return;
    }
    LGS_USB_PLAYBACK_PUBLISH();
    for (i = 0; i < frames; i++) {
        uint32_t k = pos >> 16, phase = ((pos & 0xFFFFu) * UAC_FIR_L + 32768u) >> 16;
        uint32_t center = r + 5u + k, phase_carry = phase == UAC_FIR_L;
        const int16_t *c;
        int64_t l = 1 << (UAC_FIR_Q - 1), rr = 1 << (UAC_FIR_Q - 1);
        uint32_t j;
        if (phase_carry) {
            phase = 0u;
            center++;
        }
        if (phase < UAC_FIR_L / 2u)
            c = UAC_FIR[phase];
        else
            c = &UAC_FIR[UAC_FIR_L - 1u - phase][UAC_FIR_N - 1u];
        for (j = 0; j < UAC_FIR_N; j++) {
            uint32_t packed = p->ring[(center - 5u + j) & (LGS_USB_PLAYBACK_RING_FRAMES - 1u)];
            int32_t coefficient;
            if (phase < UAC_FIR_L / 2u)
                coefficient = c[j];
            else
                coefficient = c[-(int32_t)j];
            l += (int32_t)(int16_t)packed * coefficient;
            rr += (int32_t)(int16_t)(packed >> 16) * coefficient;
        }
        l >>= UAC_FIR_Q;
        rr >>= UAC_FIR_Q;
        if (l > 32767) l = 32767;
        if (l < -32768) l = -32768;
        if (rr > 32767) rr = 32767;
        if (rr < -32768) rr = -32768;
        if (mono) { int32_t m = ((int32_t)l + (int32_t)rr) / 2; l = m; rr = m; }
        if (p->fade_in) {
            uint32_t scale = LGS_USB_FADE_FRAMES - p->fade_in;
            l = l * scale / LGS_USB_FADE_FRAMES;
            rr = rr * scale / LGS_USB_FADE_FRAMES;
            p->fade_in--;
        }
        last_l = (int32_t)l;
        last_r = (int32_t)rr;
        stereo_q15[2u * i] = lgs_output_sum(stereo_q15[2u * i], (int32_t)l);
        stereo_q15[2u * i + 1u] = lgs_output_sum(stereo_q15[2u * i + 1u], (int32_t)rr);
        pos += step;
    }
    if (LGS_AUDIO_DIAG_ACTIVE) for (i = 0; i < frames; i++)
        LGS_AUDIO_DIAG_MIX(stereo_q15[2u*i], stereo_q15[2u*i+1u]);
    LGS_USB_PLAYBACK_PUBLISH();
    if (p->generation != generation)
        return;
    p->last_l = last_l;
    p->last_r = last_r;
    p->read_frames = r + (pos >> 16);
    p->fraction_q16 = pos & 0xFFFFu;
}

static void lgs_usb_playback_mix(lgs_usb_playback_t *p, int32_t *stereo_q15, uint32_t frames)
{
    lgs_usb_playback_mix_mode(p, stereo_q15, frames, 0u);
}
