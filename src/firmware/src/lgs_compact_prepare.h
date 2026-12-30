/* SPDX-License-Identifier: GPL-3.0-only */
/* Caller owns staging and serializes the view, flash access, and publication. */
#pragma once
#include "lgs_compact_view.h"
typedef struct {
    lgs_library_scene_t scene;
    lgs_library_voice_t voice[LGS_LIBRARY_LAYERS];
    uint8_t ready;
} lgs_compact_prepared_t;
typedef int (*lgs_compact_factory_valid_fn)(void *context, uint32_t id);

/* Returns 1 ready, 0 empty, 2 stale, -1 invalid or unavailable. */
static int lgs_compact_prepare_scene(lgs_compact_view_t *view, uint32_t slot,
                                     lgs_compact_prepared_t *staging,
                                     lgs_compact_factory_valid_fn factory_valid, void *context)
{
    if (!staging) return -1;
    staging->ready = 0u;
    int rc = lgs_compact_view_scene(view, slot, &staging->scene);
    if (rc != 1) return rc;
    for (uint32_t p = 0; p < LGS_LIBRARY_LAYERS; p++) {
        lgs_library_layer_t *layer = &staging->scene.layer[p];
        memset(&staging->voice[p], 0, sizeof staging->voice[p]);
        if (layer->kind == LGS_REF_FACTORY) {
            if (!factory_valid || !factory_valid(context, layer->id)) return -1;
        } else if (layer->kind == LGS_REF_USER) {
            if (lgs_compact_view_voice(view, layer->id, &staging->voice[p]) != 1) return -1;
            if (staging->voice[p].revision != layer->revision) return 2;
        }
    }
    staging->ready = 1u;
    return 1;
}
