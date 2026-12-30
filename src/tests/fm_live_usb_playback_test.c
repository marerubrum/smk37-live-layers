/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "../firmware/src/lgs_usb_playback.h"

#define DEVICE_RATE 44117.6470588
#define TEST_SECONDS 10u
#define RECORD_FRAMES 48000u
#define AUDIO_BLOCK_FRAMES 256u

static int16_t recorded[2u * RECORD_FRAMES];
static uint32_t record_pos, record_count;
static uint8_t packet[4u * LGS_USB_PLAYBACK_PACKET_FRAMES];
static double tone_l = 440.0, tone_r = 660.0;

static double tone_amplitude(uint32_t channel, double hz)
{
    double re = 0.0, im = 0.0;
    uint32_t i;
    for (i = 0; i < record_count; i++) {
        uint32_t at = (record_pos + i) % RECORD_FRAMES;
        double v = recorded[2u * at + channel];
        double a = 2.0 * 3.14159265358979323846 * hz * i / DEVICE_RATE;
        re += v * cos(a);
        im -= v * sin(a);
    }
    return 2.0 * hypot(re, im) / record_count;
}

static double tone_residual_db(uint32_t channel, double hz)
{
    double re = 0.0, im = 0.0, fit_energy, error = 0.0;
    uint32_t i;
    for (i = 0; i < record_count; i++) {
        uint32_t at = (record_pos + i) % RECORD_FRAMES;
        double a = 2.0 * 3.14159265358979323846 * hz * i / DEVICE_RATE;
        re += recorded[2u * at + channel] * cos(a);
        im += recorded[2u * at + channel] * sin(a);
    }
    fit_energy = 2.0 * (re * re + im * im) / record_count;
    for (i = 0; i < record_count; i++) {
        uint32_t at = (record_pos + i) % RECORD_FRAMES;
        double a = 2.0 * 3.14159265358979323846 * hz * i / DEVICE_RATE;
        double fit = 2.0 * (re * cos(a) + im * sin(a)) / record_count;
        double residual = recorded[2u * at + channel] - fit;
        error += residual * residual;
    }
    return 10.0 * log10(fit_energy / (error / record_count));
}

static uint32_t make_packet(uint32_t frames, uint32_t *sample)
{
    uint32_t i;
    for (i = 0; i < frames; i++, (*sample)++) {
        double t = (double)*sample / 48000.0;
        int16_t l = (int16_t)lrint(9000.0 * sin(2.0 * 3.14159265358979323846 * tone_l * t));
        int16_t r = (int16_t)lrint(7000.0 * sin(2.0 * 3.14159265358979323846 * tone_r * t));
        packet[4u * i] = (uint8_t)l;
        packet[4u * i + 1u] = (uint8_t)((uint16_t)l >> 8);
        packet[4u * i + 2u] = (uint8_t)r;
        packet[4u * i + 3u] = (uint8_t)((uint16_t)r >> 8);
    }
    return 4u * frames;
}

static void render(lgs_usb_playback_t *p)
{
    int32_t out[2u * AUDIO_BLOCK_FRAMES] = {0};
    uint32_t i;
    lgs_usb_playback_mix(p, out, AUDIO_BLOCK_FRAMES);
    for (i = 0; i < AUDIO_BLOCK_FRAMES; i++) {
        recorded[2u * record_pos] = (int16_t)out[2u * i];
        recorded[2u * record_pos + 1u] = (int16_t)out[2u * i + 1u];
        record_pos = (record_pos + 1u) % RECORD_FRAMES;
        if (record_count < RECORD_FRAMES) record_count++;
    }
}

int main(void)
{
    static lgs_usb_playback_t playback, high_frequency, overflow;
    uint32_t sample = 0u, ms, render_clock = 0u, underruns;
    double left440, left660, right440, right660;

    lgs_usb_playback_mix(&playback, (int32_t[2]){123, -456}, 1u);
    assert(!playback.active && !playback.packets);
    assert(lgs_output_sum(30000, 10000) == 32767);
    assert(lgs_output_sum(-30000, -10000) == -32767);

    lgs_usb_playback_stream(&playback, 1u);
    for (ms = 0; ms < TEST_SECONDS * 1000u; ms++) {
        uint32_t frames = make_packet(48u, &sample);
        assert(lgs_usb_playback_push(&playback, packet, frames));
        render_clock += 44117647u;
        while (render_clock >= AUDIO_BLOCK_FRAMES * 1000000u) {
            render(&playback);
            render_clock -= AUDIO_BLOCK_FRAMES * 1000000u;
        }
    }
    assert(playback.packets == TEST_SECONDS * 1000u);
    assert(playback.frames == TEST_SECONDS * 48000u);
    assert(playback.underruns == 0u && playback.overruns == 0u);
    assert(record_count == RECORD_FRAMES);
    left440 = tone_amplitude(0u, 440.0);
    left660 = tone_amplitude(0u, 660.0);
    right440 = tone_amplitude(1u, 440.0);
    right660 = tone_amplitude(1u, 660.0);
    assert(left440 > 7000.0 && right660 > 5000.0);
    assert(left440 > left660 * 10.0 && right660 > right440 * 10.0);
    printf("48 kHz stereo playback: %u s, %u packets, no underruns/overruns; L 440 Hz %.1f, R 660 Hz %.1f: OK\n",
           TEST_SECONDS, playback.packets, left440, right660);

    tone_l = tone_r = 10000.0;
    sample = render_clock = record_pos = record_count = 0u;
    lgs_usb_playback_stream(&high_frequency, 1u);
    for (ms = 0; ms < TEST_SECONDS * 1000u; ms++) {
        uint32_t bytes = make_packet(48u, &sample);
        assert(lgs_usb_playback_push(&high_frequency, packet, bytes));
        render_clock += 44117647u;
        while (render_clock >= AUDIO_BLOCK_FRAMES * 1000000u) {
            render(&high_frequency);
            render_clock -= AUDIO_BLOCK_FRAMES * 1000000u;
        }
    }
    left440 = tone_residual_db(0u, 10000.0);
    right440 = tone_residual_db(1u, 10000.0);
    assert(high_frequency.underruns == 0u && high_frequency.overruns == 0u);
    assert(left440 > 42.0 && right440 > 42.0);
    printf("48 kHz playback FIR response at 10 kHz: L residual %.1f dB, R %.1f dB: OK\n", left440, right440);
    tone_l = 440.0; tone_r = 660.0;

    underruns = playback.underruns;
    for (ms = 0; ms < 40u; ms++) {
        render_clock += 44117647u;
        while (render_clock >= AUDIO_BLOCK_FRAMES * 1000000u) {
            render(&playback);
            render_clock -= AUDIO_BLOCK_FRAMES * 1000000u;
        }
    }
    assert(playback.underruns > underruns);
    for (ms = 0; ms < 20u; ms++) {
        uint32_t frames = make_packet(48u, &sample);
        assert(lgs_usb_playback_push(&playback, packet, frames));
        render_clock += 44117647u;
        while (render_clock >= AUDIO_BLOCK_FRAMES * 1000000u) {
            render(&playback);
            render_clock -= AUDIO_BLOCK_FRAMES * 1000000u;
        }
    }
    printf("48 kHz playback starvation and recovery: %u underruns observed, stream re-primed: OK\n", playback.underruns);

    lgs_usb_playback_stream(&overflow, 1u);
    for (ms = 0; ms < 20u; ms++)
        assert(lgs_usb_playback_push(&overflow, packet, sizeof packet));
    assert(!lgs_usb_playback_push(&overflow, packet, sizeof packet));
    assert(overflow.overruns == 1u);
    lgs_usb_playback_stream(&overflow, 0u);
    assert(!lgs_usb_playback_push(&overflow, packet, 192u));
    puts("48 kHz playback overflow, inactive stream, and clean restart: OK");
    return 0;
}
