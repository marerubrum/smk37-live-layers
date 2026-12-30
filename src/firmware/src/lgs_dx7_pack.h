/* SPDX-License-Identifier: GPL-3.0-only */
/* Reversible DX7 single-voice to bank-record conversion for valid voices. */
#pragma once
#include <stdint.h>
#if defined(OBV_HOST) || !defined(BOARD_SMK37)
#include <string.h>
#endif
static int lgs_dx7_pack(const uint8_t *voice, uint8_t *packed)
{
    static const uint8_t op_max[21] = {99,99,99,99,99,99,99,99,99,99,99,3,3,7,3,7,99,1,31,99,14};
    static const uint8_t global_max[19] = {99,99,99,99,99,99,99,99,31,7,1,99,99,99,99,1,5,7,48};
    uint8_t out[128];
    for (uint32_t i = 0; i < 155u; i++) {
        if (i < 126u) { if (voice[i] > op_max[i % 21u]) return 0; }
        else if (i < 145u) { if (voice[i] > global_max[i - 126u]) return 0; }
        else if (voice[i] < 32u || voice[i] > 126u) return 0;
    }
    for (uint32_t k = 0; k < 6u; k++) {
        const uint8_t *v = voice + 21u * k; uint8_t *b = out + 17u * k;
        for (uint32_t i = 0; i < 11u; i++) b[i] = v[i];
        b[11] = v[11] | (v[12] << 2); b[12] = v[13] | (v[20] << 3);
        b[13] = v[14] | (v[15] << 2); b[14] = v[16];
        b[15] = v[17] | (v[18] << 1); b[16] = v[19];
    }
    for (uint32_t i = 0; i < 9u; i++) out[102u + i] = voice[126u + i];
    out[111] = voice[135] | (voice[136] << 3);
    for (uint32_t i = 0; i < 4u; i++) out[112u + i] = voice[137u + i];
    out[116] = voice[141] | (voice[142] << 1) | (voice[143] << 4);
    out[117] = voice[144];
    for (uint32_t i = 0; i < 10u; i++) out[118u + i] = voice[145u + i];
    memcpy(packed, out, sizeof out);
    return 1;
}
