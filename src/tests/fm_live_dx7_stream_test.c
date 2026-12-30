/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "../firmware/src/lgs_dx7_usb.h"

static uint32_t frame(uint8_t *out, int packed)
{
    uint32_t size = packed ? 4096u : 155u, sum = 0;
    out[0] = 0xf0; out[1] = 0x43; out[2] = 3;
    out[3] = packed ? 9 : 0; out[4] = packed ? 0x20 : 1; out[5] = packed ? 0 : 0x1b;
    for (uint32_t i = 0; i < size; i++) { out[6 + i] = (uint8_t)((i * 23u + i / 128u) & 127u); sum += out[6 + i]; }
    out[6 + size] = (uint8_t)((0u - sum) & 127u); out[7 + size] = 0xf7;
    return size + 8u;
}
static int feed(lgs_dx7_stream_t *s, const uint8_t *f, uint32_t n)
{
    int completed = 0;
    for (uint32_t i = 0; i < n; i++) {
        if ((i & 31u) == 0) assert(lgs_dx7_stream_byte(s, 0xf8) == 0);
        completed += lgs_dx7_stream_byte(s, f[i]);
    }
    return completed;
}
static int usb_feed(lgs_dx7_stream_t *s, const uint8_t *f, uint32_t n, int final, uint32_t cable)
{
    int done = 0;
    for (uint32_t at = 0; at < n;) {
        uint32_t count = n - at > 3u ? 3u : n - at;
        uint32_t cin = final && at + count == n ? 4u + count : 4u;
        uint32_t packet = (cable << 4) | cin;
        assert(count == 3u || (final && at + count == n));
        for (uint32_t i = 0; i < count; i++) packet |= (uint32_t)f[at + i] << (8u * (i + 1u));
        done += lgs_dx7_usb_packet(s, packet, 0);
        at += count;
    }
    return done;
}
int main(void)
{
    uint8_t f[4104], previous[155]; lgs_dx7_stream_t s = {0};
    assert(!lgs_dx7_stream_reset(&s, 32));
    assert(lgs_dx7_stream_reset(&s, 0));
    uint32_t n = frame(f, 0);
    assert(feed(&s, f, n - 1) == 0 && !s.ready);
    assert(lgs_dx7_stream_byte(&s, f[n - 1]) == 1 && s.ready && !s.packed);
    assert(memcmp(s.voice, f + 6, 155) == 0);
    memcpy(previous, s.voice, 155);
    assert(feed(&s, f, n) == 0 && memcmp(s.voice, previous, 155) == 0);
    assert(lgs_dx7_stream_reset(&s, 0));
    f[n - 2] ^= 1u; assert(feed(&s, f, n) == 0 && !s.ready); f[n - 2] ^= 1u;
    f[20] = 0x80; assert(feed(&s, f, n) == 0 && !s.ready);
    n = frame(f, 0); f[1] = 0x44; assert(feed(&s, f, n) == 0 && !s.ready);
    /* The transport must forward an abort when a channel status interrupts SysEx. */
    n = frame(f, 0); assert(feed(&s, f, n - 1) == 0);
    assert(lgs_dx7_stream_byte(&s, 0x90) == 0);
    assert(lgs_dx7_stream_byte(&s, 0xf7) == 0 && !s.ready);
    n = frame(f, 0); assert(feed(&s, f, 70) == 0); assert(feed(&s, f, n) == 1);
    assert(lgs_dx7_stream_reset(&s, 1)); assert(feed(&s, f, n) == 0 && !s.ready);
    n = frame(f, 1);
    assert(lgs_dx7_stream_reset(&s, 31)); assert(feed(&s, f, n) == 1 && s.ready && s.packed);
    assert(memcmp(s.voice, f + 6 + 31 * 128, 128) == 0);
    assert(lgs_dx7_stream_reset(&s, 16));
    f[6 + 5 * 128] ^= 1u; assert(feed(&s, f, n) == 0 && !s.ready);
    f[6 + 5 * 128] ^= 1u; assert(feed(&s, f, n) == 1);
    assert(memcmp(s.voice, f + 6 + 16 * 128, 128) == 0);
    assert(lgs_dx7_stream_reset(&s, 31));
    assert(usb_feed(&s, f, n, 1, 1) == 0 && !s.ready);
    assert(usb_feed(&s, f, n, 1, 0) == 1 && s.ready);
    assert(memcmp(s.voice, f + 6 + 31 * 128, 128) == 0);
    assert(lgs_dx7_stream_reset(&s, 0)); n = frame(f, 0);
    assert(usb_feed(&s, f, n - 1, 0, 0) == 0);
    assert(lgs_dx7_usb_packet(&s, 0x00643c90u << 8 | 9u, 0) == 0);
    assert(lgs_dx7_usb_packet(&s, 0x0000f705u, 0) == 0 && !s.ready);
    assert(usb_feed(&s, f, n, 1, 0) == 1 && s.ready && !s.packed);
    assert(memcmp(s.voice, f + 6, 155) == 0);
    printf("DX7 stream and USB packets: single, bank, checksum, interruption and realtime OK; state %zu bytes\n", sizeof s);
}
