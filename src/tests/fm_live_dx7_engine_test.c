/* SPDX-License-Identifier: GPL-3.0-only */
#define OBV_HOST 1
#define BOARD_SMK37 1
#define OBV_VOICE_HW 1
#define main host_original_main
#include "../firmware/src/lgs_app.c"
#undef main
#include <assert.h>

int main(void)
{
    sound_t first = {0}, second = {0};
    assert(lgs_user_bank_host_set_voice(0, FM6_DX[0]));
    assert(lgs_user_bank_host_set_voice(1, FM6_DX[1]));
    sound_defaults(&first, LGS_USER_PATCH_BASE);
    sound_defaults(&second, LGS_USER_PATCH_BASE + 1u);
    assert(first.tw[0] == 64 && first.tw[1] == 64 && first.tw[2] == 0 && first.tw[3] == 7);
    part_apply(0, &first, 80); part_apply(1, &second, 80);
    lgs_track_refresh(0, &LGS_ENG_FM6); lgs_track_refresh(1, &LGS_ENG_FM6);
    for (unsigned i = 0; i < 7; i++) {
        assert(lgs_trk[0].p[i] == 0);
        assert(lgs_trk[1].p[i] == 0);
    }
    assert(fm6_user_active[0] && fm6_user_active[1]);
    uint8_t decoded[FP_SIZE + 1u];
    fm6_unpack(FM6_DX[0], decoded); assert(!memcmp(fm6_patch[0], decoded, sizeof decoded));
    fm6_unpack(FM6_DX[1], decoded); assert(!memcmp(fm6_patch[1], decoded, sizeof decoded));
    assert(memcmp(fm6_patch[0], fm6_patch[1], FP_SIZE));
    first.tw[0] = 74; first.tw[1] = 54; first.tw[2] = 12; first.tw[3] = 8;
    part_apply(0, &first, 80); lgs_track_refresh(0, &LGS_ENG_FM6);
    assert(lgs_trk[0].p[2] == 10 && lgs_trk[0].p[4] == -10 && lgs_trk[0].p[6] == 12 && lgs_trk[0].p[1] == 1);
    puts("DX7 user voices: independent layers, neutral defaults and macro mapping OK");
    return 0;
}
