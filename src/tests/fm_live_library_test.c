/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "../firmware/src/lgs_library_model.h"
#include "../firmware/src/lgs_library_defaults.h"
static lgs_library_t lib;
static int catalog_defaults(void *ctx, uint32_t patch, uint8_t tweaks[4])
{
    (void)ctx; if (patch != 30u && patch != 31u && patch != 105u) return 0;
    for (uint32_t i = 0; i < 4u; i++) tweaks[i] = (uint8_t)((patch + i) & 127u);
    return 1;
}
static int missing_defaults(void *ctx, uint32_t patch, uint8_t tweaks[4])
{ (void)ctx; (void)patch; (void)tweaks; return 0; }
int main(void)
{
    lgs_library_scene_t initial = {0}, unchanged;
    assert(lgs_library_default_scene(&initial, catalog_defaults, 0));
    assert(initial.layer[0].id == 30 && initial.layer[1].id == 31 && initial.layer[2].id == 105);
    assert(initial.layer[0].enabled && initial.layer[1].enabled && !initial.layer[2].enabled);
    assert(initial.layer[0].volume == 80 && initial.layer[2].tweaks[0] == 105 && initial.pad_cutoff == 127);
    unchanged = initial; assert(!lgs_library_default_scene(&initial, missing_defaults, 0));
    assert(!memcmp(&initial, &unchanged, sizeof initial));
    uint8_t voice[128] = {0}, altered[128] = {0}, invalid[128] = {0};
    altered[7] = 1; invalid[42] = 128;
    for (uint32_t i = 0; i < 64u; i++) { voice[0] = (uint8_t)i; assert(lgs_library_put(&lib, i, voice, 0)); }
    assert(!lgs_library_put(&lib, 64, voice, 0));
    assert(!lgs_library_put(&lib, 0, invalid, 0));
    lgs_library_scene_t scene = {0};
    scene.pad_cutoff = 127; scene.master = 100;
    for (uint32_t i = 0; i < 3u; i++) {
        scene.layer[i].kind = LGS_REF_USER; scene.layer[i].id = (uint16_t)i;
        scene.layer[i].enabled = 1; scene.layer[i].volume = 80;
    }
    for (uint32_t i = 0; i < 16u; i++) { assert(lgs_library_save_scene(&lib, i, &scene, 0)); assert(lgs_library_scene_ready(&lib, i) == 1); }
    assert(!lgs_library_save_scene(&lib, 16, &scene, 0));
    assert(!lgs_library_save_scene(&lib, 0, &scene, 0));
    assert(lgs_library_save_scene(&lib, 0, &scene, 1));
    assert(!lgs_library_put(&lib, 0, altered, 0));
    assert(lgs_library_scene_ready(&lib, 0) == 1);
    assert(lgs_library_put(&lib, 0, altered, 1));
    for (uint32_t i = 0; i < 16u; i++) assert(lgs_library_scene_ready(&lib, i) == 0);
    assert(lgs_library_save_scene(&lib, 0, &scene, 1));
    assert(lgs_library_scene_ready(&lib, 0) == 1 && lgs_library_scene_ready(&lib, 1) == 0);
    assert(lgs_library_put(&lib, 0, altered, 0));
    assert(lgs_library_scene_ready(&lib, 0) == 1);
    scene.layer[1].id = 64; assert(!lgs_library_save_scene(&lib, 0, &scene, 1));
    assert(lgs_library_scene_ready(&lib, 0) == 1);
    scene.layer[1].id = 1; scene.layer[1].volume = 100;
    assert(!lgs_library_save_scene(&lib, 0, &scene, 1));
    scene.layer[1].volume = 80; scene.layer[2].kind = LGS_REF_EMPTY; scene.layer[2].enabled = 1;
    assert(!lgs_library_save_scene(&lib, 0, &scene, 1));
    scene.layer[2].enabled = 0; assert(lgs_library_save_scene(&lib, 0, &scene, 1));
    scene.layer[2].kind = LGS_REF_FACTORY; scene.layer[2].id = 30; scene.layer[2].enabled = 1;
    assert(lgs_library_save_scene(&lib, 0, &scene, 1));
    lib.scene[0].layer[2].kind = 9; assert(lgs_library_scene_ready(&lib, 0) == 0);
    lib.scene[0].layer[2].kind = LGS_REF_FACTORY;
    lib.scene[0].layer[2].tweaks[0] = 128; assert(lgs_library_scene_ready(&lib, 0) == 0);
    lib.scene[0].layer[2].tweaks[0] = 0; assert(lgs_library_scene_ready(&lib, 0) == 1);
    lib.scene_used[0] = 2; assert(lgs_library_scene_ready(&lib, 0) == 0); lib.scene_used[0] = 1;
    lib.voice[1].revision = UINT32_MAX;
    assert(!lgs_library_put(&lib, 1, altered, 1));
    printf("Library: 64 voices, 16 scenes, explicit replacement and stale references OK; state %zu bytes\n", sizeof lib);
}
