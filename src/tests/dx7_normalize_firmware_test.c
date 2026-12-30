/* SPDX-License-Identifier: GPL-3.0-only */
#include <stdint.h>
#include <stdio.h>
#ifdef _WIN32
#include <io.h>
#endif
enum { FP_R1=0, FP_L1=4, FP_BP=8, FP_LD, FP_RD, FP_LC, FP_RC, FP_RS, FP_AMS, FP_KVS, FP_OL, FP_MODE, FP_FC, FP_FF,
       FP_DET, FP_OP=21, FP_PR1=126, FP_PL1=130, FP_ALG=134, FP_FB, FP_OKS, FP_LFS, FP_LFD, FP_LPMD, FP_LAMD, FP_LKS, FP_LFW,
       FP_LPMS, FP_TRNSP, FP_NAME, FP_SIZE=155 };
#include "../firmware/src/lgs_fm6_patch.h"
#include "../firmware/src/lgs_dx7_pack.h"
int main(void) {
    uint8_t input[128], unpacked[156], output[128];
#ifdef _WIN32
    _setmode(_fileno(stdin), 0x8000); _setmode(_fileno(stdout), 0x8000);
#endif
    while (fread(input, 1, sizeof input, stdin) == sizeof input) {
        fm6_unpack(input, unpacked);
        if (!lgs_dx7_pack(unpacked, output) || fwrite(output, 1, sizeof output, stdout) != sizeof output) return 1;
    }
    return 0;
}
