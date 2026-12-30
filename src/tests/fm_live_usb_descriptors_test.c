/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#define BOARD_SMK37 1
#define FELUCCA_CDC 0
#define FELUCCA_UAC 1
#define FELUCCA_UAC_48K 1
#define FELUCCA_UAC_OUT 1
#define FELUCCA_OTA 0
#define FELUCCA_UART 0
#define HALF_FRAMES 256u
#define RING_PUBLISH() ((void)0)
/* Only descriptor construction is exercised; target-only barriers are irrelevant in this host TU. */
#define __asm__
#define volatile(...) ((void)0)
static void fm1_irq_off(void) {}
static void fm1_irq_on(void) {}
static void fm1_delay_ms(uint32_t ms) { (void)ms; }
#include "../firmware/src/usb.c"

static void dx7_usb_handoff_test(void)
{
    uint8_t frame[163] = {0xF0u, 0x43u, 3u, 0u, 1u, 0x1Bu};
    uint8_t voice[155], packed = 1u; uint32_t sum = 0u, n = 163u;
    static const uint8_t name[10] = {'T','E','S','T',' ','V','O','I','C','E'};
    for (uint32_t i = 0; i < sizeof name; i++) frame[6u + 145u + i] = name[i];
    for (uint32_t i = 0; i < 155u; i++) sum += frame[6u + i];
    frame[161] = (uint8_t)((0u - sum) & 127u); frame[162] = 0xF7u;
    for (uint32_t at = 0; at < n;) {
        uint32_t count = n - at > 3u ? 3u : n - at;
        uint32_t cin = at + count == n ? 4u + count : 4u;
        uint32_t packet = cin;
        for (uint32_t i = 0; i < count; i++) packet |= (uint32_t)frame[at + i] << (8u * (i + 1u));
        midi_in_event(packet); at += count;
    }
    assert(usb_dx7_pending && usb_dx7_take(voice, &packed) && !packed);
    assert(!memcmp(voice, frame + 6u, 155u) && !usb_dx7_pending);
    assert(!usb_dx7_take(voice, &packed));
}

int main(void)
{
    const uint8_t *d;
    uint16_t n, i;
    uint8_t iface = 0xFF, alt = 0;
    uint32_t interfaces = 0, out_alt = 0, out_format = 0, out_ep = 0, terminal_in = 0, terminal_out = 0;
    dx7_usb_handoff_test();
    assert(get_desc(0x0200, &d, &n));
    assert(n == CFG_LEN && d[0] == 9 && d[1] == 2);
    assert((uint16_t)(d[2] | d[3] << 8) == n && d[4] == 4);
    for (i = 0; i < n;) {
        const uint8_t *p = d + i;
        assert(p[0] >= 2u && (uint32_t)i + p[0] <= n);
        if (p[1] == 4u) {
            iface = p[2];
            alt = p[3];
            interfaces |= 1u << iface;
            if (iface == UAC_ASO_IF && alt == 1u) {
                assert(p[4] == 1u && p[5] == 1u && p[6] == 2u);
                out_alt++;
            }
        } else if (p[1] == 0x24u && p[2] == 1u && iface == 0u) {
            assert(p[0] == 11u && (uint16_t)(p[5] | p[6] << 8) == 53u);
            assert(p[7] == 3u && p[8] == 1u && p[9] == UAC_AS_IF && p[10] == UAC_ASO_IF);
        } else if (p[1] == 0x24u && p[2] == 2u && iface == UAC_ASO_IF) {
            assert(alt == 1u && p[0] == 11u && p[3] == 1u && p[4] == 2u);
            assert(p[5] == 2u && p[6] == 16u && p[7] == 1u);
            assert(p[8] == 0x80u && p[9] == 0xBBu && p[10] == 0u);
            out_format++;
        } else if (p[1] == 0x24u && p[2] == 2u && p[3] == 3u) {
            assert(p[4] == 1u && p[5] == 1u && p[7] == 2u);
            terminal_in++;
        } else if (p[1] == 0x24u && p[2] == 3u && p[3] == 4u) {
            assert(p[4] == 1u && p[5] == 3u && p[7] == 3u);
            terminal_out++;
        } else if (p[1] == 5u && p[2] == 0x04u) {
            assert(iface == UAC_ASO_IF && alt == 1u && p[3] == 0x09u);
            assert((uint16_t)(p[4] | p[5] << 8) == 196u && p[6] == 1u);
            out_ep++;
        }
        i = (uint16_t)(i + p[0]);
    }
    assert(interfaces == 0x0Fu && out_alt == 1u && out_format == 1u);
    assert(out_ep == 1u && terminal_in == 1u && terminal_out == 1u);
    uac.alt = 1u;
    assert(!usb_audio_save_begin());
    uac.alt = 0u;
    uac_playback.active = 1u;
    assert(!usb_audio_save_begin());
    uac_playback.active = 0u;
    assert(usb_audio_save_begin());
    assert(!usb_audio_save_allow_alt(UAC_AS_IF, 1u));
    assert(!usb_audio_save_allow_alt(UAC_ASO_IF, 1u));
    assert(usb_audio_save_allow_alt(UAC_AS_IF, 0u));
    usb_audio_save_end();
    assert(usb_audio_save_allow_alt(UAC_ASO_IF, 1u));
    puts("UAC1 descriptors: MIDI, capture, fixed 48 kHz stereo playback on EP4 OUT: OK");
    puts("USB save gate: wait for both audio streams, hold alt 1 until save completes: OK");
    return 0;
}
