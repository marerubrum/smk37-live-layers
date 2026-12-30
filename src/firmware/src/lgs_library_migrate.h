/* SPDX-License-Identifier: GPL-3.0-only */
/* Conservative legacy conversion: reject configurations requiring an explicit mapping. */
#pragma once
#include "lgs_library_model.h"
typedef struct { uint16_t patch; uint8_t tw[4], snd[4]; } lgs_legacy_sound_t;
typedef struct { lgs_legacy_sound_t sound; uint8_t origin, lo, hi, volume, flags; } lgs_legacy_line_t;
typedef struct { lgs_legacy_line_t line[4]; } lgs_legacy_scene_t;
_Static_assert(sizeof(lgs_legacy_sound_t) == 10u && sizeof(lgs_legacy_line_t) == 16u && sizeof(lgs_legacy_scene_t) == 64u, "unexpected legacy layout");
typedef int (*lgs_library_factory_check_fn)(void *context, uint32_t id);
/* Only ordinary two-layer scenes with no solos, splits, distortion, or custom modulation migrate automatically. */
static int lgs_library_migrate_legacy(lgs_library_t *lib, uint32_t dst, const lgs_legacy_scene_t *old,
                                      uint32_t overwrite, lgs_library_factory_check_fn check, void *context)
{
    if (!lib || !old || !check || old->line[2].sound.patch || old->line[3].sound.patch) return 0;
    lgs_library_scene_t next = {0};
    next.pad_cutoff = 127u; next.master = 127u;
    for (uint32_t i = 0; i < 2u; i++) {
        const lgs_legacy_line_t *src = &old->line[i]; lgs_library_layer_t *dst_layer = &next.layer[i];
        if (!src->sound.patch) continue;
        int32_t oct = (src->flags >> 5) & 7u; if (oct > 3) oct -= 8;
        if (!check(context, src->sound.patch) || src->lo != 1u || src->hi != 7u || src->volume > 99u ||
            (src->flags & 0x1cu) || oct < -2 || oct > 2 || src->sound.snd[2]) return 0;
        dst_layer->kind = LGS_REF_FACTORY; dst_layer->id = src->sound.patch; dst_layer->enabled = 1u;
        dst_layer->volume = src->volume; dst_layer->octave = (int8_t)oct;
        dst_layer->sustain = (src->flags & 1u) != 0u; dst_layer->bend = (src->flags & 2u) != 0u;
        dst_layer->chorus = src->sound.snd[0]; dst_layer->delay = src->sound.snd[1]; dst_layer->reverb = src->sound.snd[3];
        memcpy(dst_layer->tweaks, src->sound.tw, 4u);
    }
    return lgs_library_save_scene(lib, dst, &next, overwrite);
}
