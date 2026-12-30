/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
enum { FP_LC=11, FP_RC, FP_RS, FP_AMS, FP_KVS, FP_OL, FP_MODE, FP_FC, FP_FF, FP_DET, FP_OP=21,
       FP_PR1=126, FP_ALG=134, FP_FB, FP_OKS, FP_LFS, FP_LFD, FP_LPMD, FP_LAMD, FP_LKS, FP_LFW,
       FP_LPMS, FP_TRNSP, FP_NAME, FP_SIZE=155 };
#include "../firmware/src/lgs_fm6_patch.h"
#include "../firmware/src/lgs_dx7_pack.h"
int main(void)
{
    uint8_t original[156], packed[128], unpacked[156], before[128];
    uint32_t rng = 1;
    for (uint32_t trial=0; trial<5000u; trial++) {
        for (uint32_t i=0; i<155u; i++) {
            rng = rng * 1664525u + 1013904223u;
            original[i] = i >= 145u ? (uint8_t)(32u + (rng >> 8) % 95u) : (uint8_t)((rng >> 8) % (fm6_max(i) + 1u));
        }
        original[155] = 0;
        assert(lgs_dx7_pack(original, packed));
        fm6_unpack(packed, unpacked);
        assert(memcmp(original, unpacked, sizeof original) == 0);
    }
    memset(packed, 0xa5, sizeof packed); memcpy(before, packed, sizeof packed);
    original[0] = 100; assert(!lgs_dx7_pack(original, packed)); assert(memcmp(before, packed, sizeof packed) == 0);
    original[0] = 99; original[145] = 31; assert(!lgs_dx7_pack(original, packed)); assert(memcmp(before, packed, sizeof packed) == 0);
    puts("DX7 packing: 5000 voices round trip exactly; invalid input leaves output unchanged");
}
