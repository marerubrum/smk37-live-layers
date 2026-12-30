/* SPDX-License-Identifier: GPL-3.0-only */
/* Caller serializes capture, commit and every other writer to the source copy. */
#pragma once
#include "lgs_compact_prepare.h"

typedef struct {
    ab_io_t io;
    ab_state_t source;
    uint32_t slot;
    uint32_t source_crc[2];
    uint8_t record[LGS_COMPACT_SCENE_BYTES];
} lgs_compact_scene_snapshot_t;

static int lgs_compact_scene_io_safe(const ab_io_t *io)
{
    if (!io || !io->load || !io->save || io->step != 4096u || ((io->at[0] | io->at[1]) & 4095u) ||
        io->at[0] > UINT32_MAX - 8191u || io->at[1] > UINT32_MAX - 8191u ||
        io->magic != LGS_COMPACT_MAGIC || io->ver != LGS_COMPACT_VERSION) return 0;
    uint32_t low = io->at[0] < io->at[1] ? io->at[0] : io->at[1];
    uint32_t high = io->at[0] < io->at[1] ? io->at[1] : io->at[0];
    return high - low >= 8192u;
}

static int lgs_compact_scene_capture(lgs_compact_view_t *view, uint32_t slot,
                                     const lgs_library_scene_t *scene,
                                     lgs_compact_factory_valid_fn factory_valid, void *context,
                                     lgs_compact_scene_snapshot_t *snapshot)
{
    if (!view || !lgs_compact_scene_io_safe(view->io) || !scene || !snapshot || slot >= LGS_LIBRARY_SCENES ||
        view->state.cur < 0 || view->state.cur > 1) return 0;
    lgs_library_scene_t copy = *scene;
    const uint32_t part = (LGS_COMPACT_SIZE + 1u) / 2u;
    uint32_t verified_generation;
    if (!view->buf || view->capacity < part ||
        !ab2_stream_verify(view->io, (uint32_t)view->state.cur, view->buf, view->capacity, LGS_COMPACT_SIZE, &verified_generation) ||
        verified_generation != view->state.gen) return 0;
    if (copy.pad_cutoff > 127u || copy.master > 127u || copy.chorus > 127u || copy.delay > 127u || copy.reverb > 127u) return 0;
    for (uint32_t i = 0; i < LGS_LIBRARY_LAYERS; i++) {
        const lgs_library_layer_t *l = &copy.layer[i];
        if (!lgs_library_layer_valid(l) || (l->kind == LGS_REF_EMPTY && (l->enabled || l->id || l->revision)) ||
            (l->kind == LGS_REF_FACTORY && (!l->id || l->revision))) return 0;
        if (l->kind == LGS_REF_FACTORY && (!factory_valid || !factory_valid(context, l->id))) return 0;
        if (l->kind == LGS_REF_USER) {
            lgs_library_voice_t voice;
            if (!l->revision || lgs_compact_view_voice(view, l->id, &voice) != 1 || voice.revision != l->revision) return 0;
        }
    }
    uint8_t record[LGS_COMPACT_SCENE_BYTES] = {0};
    record[0] = 1u; record[1] = copy.pad_cutoff; record[2] = copy.master;
    record[3] = copy.chorus; record[4] = copy.delay; record[5] = copy.reverb;
    for (uint32_t i = 0; i < LGS_LIBRARY_LAYERS; i++) lgs_compact_layer_write(record + 6u + i * LGS_COMPACT_LAYER_BYTES, &copy.layer[i]);
    uint32_t source_crc[2];
    for (uint32_t i = 0; i < 2u; i++) {
        uint32_t length = i ? LGS_COMPACT_SIZE - part : part;
        if (view->io->load(view->io->at[(uint32_t)view->state.cur] + i * view->io->step, view->buf, length)) return 0;
        if (!i && (ab_word(view->buf, 0) != view->io->magic || ab_word(view->buf, 1) != view->io->ver ||
                   ab_word(view->buf, AB_GEN_OFF / 4u) != view->state.gen)) return 0;
        source_crc[i] = ab_crc32(view->buf, length);
    }
    snapshot->io = *view->io; snapshot->source = view->state; snapshot->slot = slot;
    snapshot->source_crc[0] = source_crc[0]; snapshot->source_crc[1] = source_crc[1];
    memcpy(snapshot->record, record, sizeof record);
    return 1;
}

/* Only the two aligned chunks requested by ab2_stream_commit are supported. */
static int lgs_compact_scene_snapshot_read(void *context, uint32_t off, uint8_t *out, uint32_t n)
{
    const lgs_compact_scene_snapshot_t *s = context;
    const uint32_t part = (LGS_COMPACT_SIZE + 1u) / 2u;
    if (!s || !out || s->source.cur < 0 || s->source.cur > 1 || s->slot >= LGS_LIBRARY_SCENES ||
        (off != 0u && off != part) || n != (off ? LGS_COMPACT_SIZE - part : part)) return -1;
    uint32_t index = off ? 1u : 0u;
    if (s->io.load(s->io.at[(uint32_t)s->source.cur] + index * s->io.step, out, n)) return -1;
    if (ab_crc32(out, n) != s->source_crc[index]) return -1;
    uint32_t at = lgs_compact_scene_at(s->slot), start = off > at ? off : at;
    uint32_t end = off + n < at + sizeof s->record ? off + n : at + (uint32_t)sizeof s->record;
    if (start < end) memcpy(out + start - off, s->record + start - at, end - start);
    return 0;
}

static int lgs_compact_scene_commit(const lgs_compact_scene_snapshot_t *snapshot, ab_state_t *state,
                                    uint8_t *buffer, uint32_t capacity)
{
    if (!snapshot || !state || !lgs_compact_scene_io_safe(&snapshot->io) || snapshot->source.cur < 0 || snapshot->source.cur > 1 ||
        snapshot->slot >= LGS_LIBRARY_SCENES || snapshot->source.cur != state->cur || snapshot->source.gen != state->gen) return -1;
    return ab2_stream_commit(&snapshot->io, state, buffer, capacity, LGS_COMPACT_SIZE,
                             lgs_compact_scene_snapshot_read, (void *)snapshot);
}
