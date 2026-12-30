/* SPDX-License-Identifier: GPL-3.0-only */
/* In-memory library policy. Storage, synchronization, and catalog validation belong to the caller. */
#pragma once
#include <stdint.h>
#if defined(OBV_HOST) || !defined(BOARD_SMK37)
#include <string.h>
#endif
#define LGS_LIBRARY_VOICES 64u
#define LGS_LIBRARY_SCENES 16u
#define LGS_LIBRARY_LAYERS 3u
enum { LGS_REF_EMPTY, LGS_REF_FACTORY, LGS_REF_USER };
typedef struct {
    uint16_t id;
    uint8_t kind, enabled, volume, chorus, delay, reverb, tweaks[4], sustain, bend;
    int8_t pan, octave, cents;
    uint32_t revision;
} lgs_library_layer_t;
typedef struct {
    lgs_library_layer_t layer[LGS_LIBRARY_LAYERS];
    uint8_t pad_cutoff, master, chorus, delay, reverb;
} lgs_library_scene_t;
typedef struct {
    uint8_t packed[128], used;
    uint32_t revision;
} lgs_library_voice_t;
typedef struct {
    lgs_library_voice_t voice[LGS_LIBRARY_VOICES];
    lgs_library_scene_t scene[LGS_LIBRARY_SCENES];
    uint8_t scene_used[LGS_LIBRARY_SCENES];
} lgs_library_t;

static int lgs_library_layer_valid(const lgs_library_layer_t *l)
{
    if (l->kind > LGS_REF_USER || l->enabled > 1u || l->sustain > 1u || l->bend > 1u || l->volume > 99u ||
        l->pan < -64 || l->pan > 63 || l->octave < -2 || l->octave > 2 || l->cents < -50 || l->cents > 50 ||
        l->chorus > 127u || l->delay > 127u || l->reverb > 127u) return 0;
    for (uint32_t i = 0; i < 4u; i++) if (l->tweaks[i] > 127u) return 0;
    return 1;
}
static int lgs_library_referenced(const lgs_library_t *lib, uint32_t slot)
{
    for (uint32_t s = 0; s < LGS_LIBRARY_SCENES; s++) if (lib->scene_used[s])
        for (uint32_t p = 0; p < LGS_LIBRARY_LAYERS; p++)
            if (lib->scene[s].layer[p].kind == LGS_REF_USER && lib->scene[s].layer[p].id == slot) return 1;
    return 0;
}
/* Replacement of a referenced timbre needs explicit confirmation; its scenes then become stale. */
static int lgs_library_put(lgs_library_t *lib, uint32_t slot, const uint8_t packed[128], uint32_t confirmed)
{
    if (slot >= LGS_LIBRARY_VOICES || !packed || confirmed > 1u) return 0;
    for (uint32_t i = 0; i < 128u; i++) if (packed[i] > 127u) return 0;
    lgs_library_voice_t *v = &lib->voice[slot];
    if (v->used && !memcmp(v->packed, packed, 128u)) return 1;
    if (v->revision == UINT32_MAX || (v->used && lgs_library_referenced(lib, slot) && !confirmed)) return 0;
    memcpy(v->packed, packed, 128u); v->revision++; v->used = 1u;
    return 1;
}
static int lgs_library_save_scene(lgs_library_t *lib, uint32_t slot, const lgs_library_scene_t *scene, uint32_t confirmed)
{
    if (slot >= LGS_LIBRARY_SCENES || !scene || confirmed > 1u || (lib->scene_used[slot] && !confirmed)) return 0;
    if (scene->pad_cutoff > 127u || scene->master > 127u || scene->chorus > 127u || scene->delay > 127u || scene->reverb > 127u) return 0;
    lgs_library_scene_t next = *scene;
    for (uint32_t p = 0; p < LGS_LIBRARY_LAYERS; p++) {
        lgs_library_layer_t *l = &next.layer[p];
        if (!lgs_library_layer_valid(l)) return 0;
        if (l->kind == LGS_REF_EMPTY) { if (l->enabled) return 0; l->id = 0; l->revision = 0; }
        else if (l->kind == LGS_REF_USER) {
            if (l->id >= LGS_LIBRARY_VOICES || !lib->voice[l->id].used) return 0;
            l->revision = lib->voice[l->id].revision;
        } else { if (!l->id) return 0; l->revision = 0; }
    }
    lib->scene[slot] = next; lib->scene_used[slot] = 1u;
    return 1;
}
/* Returns -1 for absent scenes, 0 for stale references, 1 when all references match. */
static int lgs_library_scene_ready(const lgs_library_t *lib, uint32_t slot)
{
    if (slot >= LGS_LIBRARY_SCENES || !lib->scene_used[slot]) return -1;
    if (lib->scene_used[slot] != 1u || lib->scene[slot].pad_cutoff > 127u || lib->scene[slot].master > 127u ||
        lib->scene[slot].chorus > 127u || lib->scene[slot].delay > 127u || lib->scene[slot].reverb > 127u) return 0;
    for (uint32_t p = 0; p < LGS_LIBRARY_LAYERS; p++) {
        const lgs_library_layer_t *l = &lib->scene[slot].layer[p];
        if (!lgs_library_layer_valid(l) || (l->kind == LGS_REF_EMPTY && (l->enabled || l->id || l->revision)) ||
            (l->kind == LGS_REF_FACTORY && (!l->id || l->revision)) ||
            (l->kind == LGS_REF_USER && (l->id >= LGS_LIBRARY_VOICES || lib->voice[l->id].used != 1u ||
                                         !l->revision || l->revision != lib->voice[l->id].revision))) return 0;
    }
    return 1;
}
