/* SPDX-License-Identifier: GPL-3.0-only */
/* USB-MIDI event decoder; caller owns stream synchronization and cable selection. */
#pragma once
#include "lgs_dx7_stream.h"

static int lgs_dx7_usb_packet(lgs_dx7_stream_t *s, uint32_t packet, uint32_t cable)
{
    uint32_t cin = packet & 15u, count;
    if (cable > 15u || ((packet >> 4) & 15u) != cable) return 0;
    if (cin >= 4u && cin <= 7u) {
        count = cin == 4u || cin == 7u ? 3u : cin == 6u ? 2u : 1u;
        for (uint32_t i = 0; i < count; i++)
            if (lgs_dx7_stream_byte(s, (uint8_t)(packet >> (8u * (i + 1u))))) return 1;
    } else if (cin == 15u || cin == 2u || cin == 3u || (cin >= 8u && cin <= 14u)) {
        (void)lgs_dx7_stream_byte(s, (uint8_t)(packet >> 8));
    }
    return 0;
}
