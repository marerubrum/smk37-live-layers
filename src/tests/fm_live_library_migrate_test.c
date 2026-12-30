/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "../firmware/src/lgs_library_migrate.h"
static lgs_library_t lib;
static int catalog(void *ctx, uint32_t id) { (void)ctx; return id == 30u || id == 31u; }
int main(void)
{
    lgs_legacy_scene_t old = {0}, saved;
    for (uint32_t i = 0; i < 2u; i++) {
        old.line[i].sound.patch = (uint16_t)(30u + i); old.line[i].lo = 1; old.line[i].hi = 7;
        old.line[i].volume = (uint8_t)(80u + i); old.line[i].flags = 3;
        old.line[i].sound.tw[0] = (uint8_t)(20u + i); old.line[i].sound.snd[0] = 45; old.line[i].sound.snd[3] = 27;
    }
    saved = old;
    assert(lgs_library_migrate_legacy(&lib, 0, &old, 0, catalog, 0));
    assert(memcmp(&old, &saved, sizeof old) == 0);
    assert(lib.scene[0].layer[0].id == 30 && lib.scene[0].layer[1].id == 31);
    assert(lib.scene[0].layer[0].tweaks[0] == 20 && lib.scene[0].layer[0].chorus == 45 && lib.scene[0].layer[0].reverb == 27);
    assert(lib.scene[0].layer[0].sustain && lib.scene[0].layer[0].bend && lib.scene[0].pad_cutoff == 127);
    assert(lib.scene[0].layer[2].kind == LGS_REF_EMPTY);
    assert(!lgs_library_migrate_legacy(&lib, 0, &old, 0, catalog, 0));
    lgs_library_scene_t previous = lib.scene[0];
    old.line[3].sound.patch = 30; assert(!lgs_library_migrate_legacy(&lib, 0, &old, 1, catalog, 0)); old = saved;
    old.line[2].sound.patch = 30; assert(!lgs_library_migrate_legacy(&lib, 0, &old, 1, catalog, 0)); old = saved;
    old.line[0].lo = 2; assert(!lgs_library_migrate_legacy(&lib, 0, &old, 1, catalog, 0)); old = saved;
    old.line[0].sound.snd[2] = 1; assert(!lgs_library_migrate_legacy(&lib, 0, &old, 1, catalog, 0)); old = saved;
    old.line[0].flags |= 4; assert(!lgs_library_migrate_legacy(&lib, 0, &old, 1, catalog, 0)); old = saved;
    old.line[0].sound.patch = 42; assert(!lgs_library_migrate_legacy(&lib, 0, &old, 1, catalog, 0)); old = saved;
    assert(memcmp(&lib.scene[0], &previous, sizeof previous) == 0);
    old.line[0].flags = 3u | (7u << 5); assert(lgs_library_migrate_legacy(&lib, 1, &old, 0, catalog, 0));
    assert(lib.scene[1].layer[0].octave == -1);
    puts("Legacy migration: supported scenes preserved; solos, splits and unsupported settings refused");
}
