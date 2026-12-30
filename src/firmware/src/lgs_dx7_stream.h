/* SPDX-License-Identifier: GPL-3.0-only */
/* Streaming DX7 SysEx validation. A completed voice remains owned by the caller until reset. */
#pragma once
#include <stdint.h>

typedef struct {
    uint8_t voice[155], state, selection, packed, ready, checksum;
    uint16_t position, size;
} lgs_dx7_stream_t;

static int lgs_dx7_stream_reset(lgs_dx7_stream_t *s, uint32_t selection)
{
    if (selection >= 32u) return 0;
    s->selection = (uint8_t)selection;
    s->state = s->packed = s->ready = s->checksum = 0;
    s->position = s->size = 0;
    return 1;
}

/* Returns 1 only after a complete, valid message; realtime bytes are ignored. */
static int lgs_dx7_stream_byte(lgs_dx7_stream_t *s, uint8_t b)
{
    if (s->ready || b >= 0xf8u) return 0;
    if (b == 0xf0u) { s->state = 1u; s->checksum = 0; s->position = s->size = 0; return 0; }
    if (!s->state) return 0;
    if (s->state == 8u) {
        s->state = 0;
        if (b == 0xf7u) { s->ready = 1u; return 1; }
        return 0;
    }
    if (b >= 0x80u) { s->state = 0; return 0; }
    switch (s->state) {
    case 1: if (b != 0x43u) break; s->state = 2u; return 0;
    case 2: if (b > 15u) break; s->state = 3u; return 0;
    case 3:
        if (b == 0u) { s->packed = 0u; s->size = 155u; }
        else if (b == 9u) { s->packed = 1u; s->size = 4096u; }
        else break;
        s->state = 4u; return 0;
    case 4: if (b != (s->packed ? 0x20u : 1u)) break; s->state = 5u; return 0;
    case 5:
        if (b != (s->packed ? 0u : 0x1bu) || (!s->packed && s->selection)) break;
        s->state = 6u; return 0;
    case 6: {
        uint32_t first = s->packed ? (uint32_t)s->selection * 128u : 0u;
        uint32_t length = s->packed ? 128u : 155u;
        if (s->position >= first && s->position < first + length) s->voice[s->position - first] = b;
        s->checksum = (uint8_t)((s->checksum + b) & 127u);
        if (++s->position == s->size) s->state = 7u;
        return 0;
    }
    case 7:
        if (((s->checksum + b) & 127u) != 0u) break;
        s->state = 8u; return 0;
    }
    s->state = 0;
    return 0;
}
