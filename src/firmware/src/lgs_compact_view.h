/* SPDX-License-Identifier: GPL-3.0-only */
/* Read a validated image by record with one caller buffer. Caller serializes flash access. */
#pragma once
#include "lgs_compact_store.h"
typedef struct { const ab_io_t *io; ab_state_t state; uint8_t *buf; uint32_t capacity; } lgs_compact_view_t;
static int lgs_compact_view_open(lgs_compact_view_t *view, const ab_io_t *io, uint8_t *buf, uint32_t capacity)
{
    if (!view || !io || !buf) return 0;
    view->io = io; view->buf = buf; view->capacity = capacity;
    return ab2_stream_select(io, &view->state, buf, capacity, LGS_COMPACT_SIZE);
}
static int lgs_compact_view_read(lgs_compact_view_t *view, uint32_t off, uint8_t *out, uint32_t n)
{
    const uint32_t part = (LGS_COMPACT_SIZE + 1u) / 2u;
    if (!view || view->state.cur < 0 || view->state.cur > 1 || !out || off > LGS_COMPACT_SIZE || n > LGS_COMPACT_SIZE - off || view->capacity < part) return 0;
    while (n) {
        uint32_t index = off / part, inside = off % part;
        if (index > 1u) return 0;
        uint32_t len = index ? LGS_COMPACT_SIZE - part : part, take = len - inside;
        if (take > n) take = n;
        if (view->io->load(view->io->at[(uint32_t)view->state.cur] + index * view->io->step, view->buf, len)) return 0;
        memcpy(out, view->buf + inside, take); out += take; off += take; n -= take;
    }
    return 1;
}
/* Return 1 for a loaded voice, 0 for an empty slot, -1 for invalid data. */
static int lgs_compact_view_voice(lgs_compact_view_t *view, uint32_t slot, lgs_library_voice_t *out)
{
    uint8_t b[LGS_COMPACT_VOICE_BYTES]; lgs_library_voice_t v; memset(&v, 0, sizeof v);
    if (slot >= LGS_COMPACT_VOICES || !out || !lgs_compact_view_read(view, 12u + slot * LGS_COMPACT_VOICE_BYTES, b, sizeof b) || b[0] > 1u) return -1;
    if (!b[0]) { for (uint32_t i = 1; i < sizeof b; i++) if (b[i]) return -1; return 0; }
    v.used = 1u; v.revision = lgs_compact_get32(b + 1); if (!v.revision) return -1;
    for (uint32_t i = 0; i < 128u; i++) if (b[5u + i] > 127u) return -1;
    memcpy(v.packed, b + 5, 128u); *out = v; return 1;
}
/* Return 2 for a stale scene, 1 for a usable scene, 0 for empty, -1 for invalid data. */
static int lgs_compact_view_scene(lgs_compact_view_t *view, uint32_t slot, lgs_library_scene_t *out)
{
    uint8_t b[LGS_COMPACT_SCENE_BYTES]; lgs_library_scene_t s; memset(&s, 0, sizeof s); int stale = 0;
    if (slot >= LGS_LIBRARY_SCENES || !out || !lgs_compact_view_read(view, lgs_compact_scene_at(slot), b, sizeof b) || b[0] > 1u) return -1;
    if (!b[0]) { for (uint32_t i = 1; i < sizeof b; i++) if (b[i]) return -1; return 0; }
    for (uint32_t i = 1; i < 6u; i++) if (b[i] > 127u) return -1;
    s.pad_cutoff = b[1]; s.master = b[2]; s.chorus = b[3]; s.delay = b[4]; s.reverb = b[5];
    for (uint32_t i = 0; i < 3u; i++) {
        lgs_library_layer_t *l = &s.layer[i]; lgs_compact_layer_read(l, b + 6u + i * LGS_COMPACT_LAYER_BYTES);
        if (!lgs_library_layer_valid(l) || (l->kind == LGS_REF_EMPTY && (l->enabled || l->id || l->revision)) ||
            (l->kind == LGS_REF_FACTORY && (!l->id || l->revision))) return -1;
        if (l->kind == LGS_REF_USER) {
            lgs_library_voice_t voice;
            if (!l->revision || lgs_compact_view_voice(view, l->id, &voice) != 1) return -1;
            if (l->revision != voice.revision) stale = 1;
        }
    }
    *out = s; return stale ? 2 : 1;
}
