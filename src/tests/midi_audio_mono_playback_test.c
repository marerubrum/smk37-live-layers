/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include "../firmware/src/lgs_usb_playback.h"
int main(void)
{
    static lgs_usb_playback_t stereo, mono;
    uint8_t packet[48u * 4u];
    int32_t a[88], b[88];
    unsigned verified = 0, rendered = 0;
    lgs_usb_playback_stream(&stereo, 1u);
    lgs_usb_playback_stream(&mono, 1u);
    for (unsigned ms = 0; ms < 500u; ms++) {
        int16_t l = ms < 250u ? 16000 : -12000;
        int16_t r = ms < 250u ? 4000 : 12000;
        for (unsigned i = 0; i < 48u; i++) {
            packet[4u*i] = (uint8_t)l; packet[4u*i+1u] = (uint8_t)((uint16_t)l >> 8);
            packet[4u*i+2u] = (uint8_t)r; packet[4u*i+3u] = (uint8_t)((uint16_t)r >> 8);
        }
        assert(lgs_usb_playback_push(&stereo, packet, sizeof packet));
        assert(lgs_usb_playback_push(&mono, packet, sizeof packet));
        for (unsigned i = 0; i < 88u; i++) a[i] = b[i] = 0;
        lgs_usb_playback_mix(&stereo, a, 44u);
        lgs_usb_playback_mix_mode(&mono, b, 44u, 1u);
        for (unsigned i = 0; i < 44u; i++) {
            int32_t expected = (a[2u*i] + a[2u*i+1u]) / 2;
            /* During the initial fade, rounding before/after mono averaging
             * can differ by one sample unit. Normal playback remains exact. */
            int32_t error = b[2u*i] - expected;
            assert(b[2u*i] == b[2u*i+1u]);
            if (stereo.primed && rendered++ < LGS_USB_FADE_FRAMES)
                assert(error >= -1 && error <= 1);
            else assert(error == 0);
            if (a[2u*i] || a[2u*i+1u]) verified++;
        }
    }
    assert(verified > 1000u);
    assert(!stereo.underruns && !mono.underruns && !stereo.overruns && !mono.overruns);
    puts("USB playback mono: real resampler, dual channels, phase cancellation and queues OK");
    return 0;
}
