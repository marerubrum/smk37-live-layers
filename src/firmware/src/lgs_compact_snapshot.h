/* SPDX-License-Identifier: GPL-3.0-only */
/* Bounded-memory compact-image producer. The caller freezes source data across both passes. */
#pragma once
#include "lgs_compact_store.h"
typedef struct {
    void *context;
    int (*voice)(void *context, uint32_t slot, lgs_library_voice_t *out);
    int (*scene)(void *context, uint32_t slot, uint8_t *used, lgs_library_scene_t *out);
    int (*fits)(void *context); /* must reject any data that would be omitted */
} lgs_compact_source_t;
static void lgs_compact_copy_overlap(uint8_t *out, uint32_t off, uint32_t n, uint32_t record_off, const uint8_t *record, uint32_t record_n)
{
    uint32_t start = off > record_off ? off : record_off;
    uint32_t end = off + n < record_off + record_n ? off + n : record_off + record_n;
    if (start < end) memcpy(out + start - off, record + start - record_off, end - start);
}
static int lgs_compact_snapshot_read(void *context, uint32_t off, uint8_t *out, uint32_t n)
{
    lgs_compact_source_t *s = context;
    if (!s || !s->voice || !s->scene || !s->fits || !s->fits(s->context) || !out || off > LGS_COMPACT_SIZE || n > LGS_COMPACT_SIZE - off) return -1;
    memset(out, 0, n);
    uint8_t header[12] = {0}; lgs_compact_put32(header, LGS_COMPACT_MAGIC); lgs_compact_put32(header + 4, LGS_COMPACT_VERSION);
    lgs_compact_copy_overlap(out, off, n, 0u, header, sizeof header);
    for (uint32_t i = 0; i < LGS_COMPACT_VOICES; i++) {
        uint32_t at = 12u + i * LGS_COMPACT_VOICE_BYTES;
        if (at >= off + n || at + LGS_COMPACT_VOICE_BYTES <= off) continue;
        lgs_library_voice_t v; uint8_t record[LGS_COMPACT_VOICE_BYTES] = {0};
        if (!s->voice(s->context, i, &v) || v.used > 1u || (v.used && !v.revision)) return -1;
        if (v.used) {
            for (uint32_t j = 0; j < 128u; j++) if (v.packed[j] > 127u) return -1;
            record[0] = 1; lgs_compact_put32(record + 1, v.revision); memcpy(record + 5, v.packed, 128u);
        }
        lgs_compact_copy_overlap(out, off, n, at, record, sizeof record);
    }
    for (uint32_t i = 0; i < LGS_LIBRARY_SCENES; i++) {
        uint32_t at = lgs_compact_scene_at(i);
        if (at >= off + n || at + LGS_COMPACT_SCENE_BYTES <= off) continue;
        lgs_library_scene_t scene; uint8_t used, record[LGS_COMPACT_SCENE_BYTES] = {0};
        if (!s->scene(s->context, i, &used, &scene) || used > 1u) return -1;
        if (used) {
            if (scene.pad_cutoff > 127u || scene.master > 127u || scene.chorus > 127u || scene.delay > 127u || scene.reverb > 127u) return -1;
            record[0] = 1; record[1] = scene.pad_cutoff; record[2] = scene.master; record[3] = scene.chorus; record[4] = scene.delay; record[5] = scene.reverb;
            for (uint32_t j = 0; j < 3u; j++) {
                const lgs_library_layer_t *l = &scene.layer[j];
                if (!lgs_library_layer_valid(l) || (l->kind == LGS_REF_EMPTY && (l->enabled || l->id || l->revision)) ||
                    (l->kind == LGS_REF_FACTORY && (!l->id || l->revision))) return -1;
                if (l->kind == LGS_REF_USER) {
                    lgs_library_voice_t v;
                    if (l->id >= LGS_COMPACT_VOICES || !l->revision || !s->voice(s->context, l->id, &v) || v.used != 1u || !v.revision) return -1;
                }
                lgs_compact_layer_write(record + 6u + j * LGS_COMPACT_LAYER_BYTES, l);
            }
        }
        lgs_compact_copy_overlap(out, off, n, at, record, sizeof record);
    }
    return 0;
}
