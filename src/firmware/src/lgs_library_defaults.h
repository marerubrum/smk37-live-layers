/* SPDX-License-Identifier: GPL-3.0-only */
/* Initial three-layer scene; defaults are supplied by the selected build's catalog. */
#pragma once
#include "lgs_library_model.h"
typedef int (*lgs_library_default_tweaks_fn)(void *context, uint32_t patch, uint8_t tweaks[4]);
static int lgs_library_default_scene(lgs_library_scene_t *scene, lgs_library_default_tweaks_fn defaults, void *context)
{
    static const uint16_t patch[3] = {30u, 31u, 105u};
    if (!scene || !defaults) return 0;
    lgs_library_scene_t next = {0};
    next.pad_cutoff = 127u; next.master = 127u;
    for (uint32_t i = 0; i < 3u; i++) {
        lgs_library_layer_t *l = &next.layer[i];
        l->kind = LGS_REF_FACTORY; l->id = patch[i]; l->enabled = i < 2u; l->volume = 80u;
        l->sustain = 1u; l->bend = 1u;
        if (!defaults(context, patch[i], l->tweaks) || !lgs_library_layer_valid(l)) return 0;
    }
    *scene = next; return 1;
}
