/* SPDX-License-Identifier: GPL-3.0-only */
/* Explicit little-endian image for 16 scenes and 48 packed voices. No flash access. */
#pragma once
#include "lgs_library_model.h"
#define LGS_COMPACT_VOICES 48u
#define LGS_COMPACT_VOICE_BYTES 133u
#define LGS_COMPACT_LAYER_BYTES 21u
#define LGS_COMPACT_SCENE_BYTES 69u
#define LGS_COMPACT_SIZE (12u + LGS_COMPACT_VOICES * LGS_COMPACT_VOICE_BYTES + LGS_LIBRARY_SCENES * LGS_COMPACT_SCENE_BYTES + 4u)
#define LGS_COMPACT_MAGIC 0x4c464d53u
#define LGS_COMPACT_VERSION 1u
_Static_assert(LGS_COMPACT_SIZE == 7504u && LGS_COMPACT_SIZE <= 8168u, "compact image does not fit two protected chunks");
static uint32_t lgs_compact_get32(const uint8_t *p)
{ return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24; }
static void lgs_compact_put32(uint8_t *p, uint32_t v)
{ for (uint32_t i = 0; i < 4u; i++) p[i] = (uint8_t)(v >> (8u * i)); }
static uint32_t lgs_compact_crc(const uint8_t *p, uint32_t n)
{
    uint32_t c = 0xffffffffu;
    for (uint32_t i = 0; i < n; i++) { c ^= p[i]; for (uint32_t b = 0; b < 8u; b++) c = c & 1u ? (c >> 1) ^ 0xedb88320u : c >> 1; }
    return ~c;
}
static uint32_t lgs_compact_scene_at(uint32_t scene)
{ return 12u + LGS_COMPACT_VOICES * LGS_COMPACT_VOICE_BYTES + scene * LGS_COMPACT_SCENE_BYTES; }
static void lgs_compact_layer_write(uint8_t *p, const lgs_library_layer_t *l)
{
    p[0] = (uint8_t)l->id; p[1] = (uint8_t)(l->id >> 8);
    p[2] = l->kind; p[3] = l->enabled; p[4] = l->volume; p[5] = l->chorus; p[6] = l->delay; p[7] = l->reverb;
    memcpy(p + 8, l->tweaks, 4u); p[12] = l->sustain; p[13] = l->bend;
    p[14] = (uint8_t)l->pan; p[15] = (uint8_t)l->octave; p[16] = (uint8_t)l->cents;
    lgs_compact_put32(p + 17, l->revision);
}
static void lgs_compact_layer_read(lgs_library_layer_t *l, const uint8_t *p)
{
    l->id = (uint16_t)((uint32_t)p[0] | (uint32_t)p[1] << 8);
    l->kind = p[2]; l->enabled = p[3]; l->volume = p[4]; l->chorus = p[5]; l->delay = p[6]; l->reverb = p[7];
    memcpy(l->tweaks, p + 8, 4u); l->sustain = p[12]; l->bend = p[13];
    l->pan = (int8_t)(p[14] < 128u ? p[14] : (int32_t)p[14] - 256);
    l->octave = (int8_t)(p[15] < 128u ? p[15] : (int32_t)p[15] - 256);
    l->cents = (int8_t)(p[16] < 128u ? p[16] : (int32_t)p[16] - 256);
    l->revision = lgs_compact_get32(p + 17);
}
static int lgs_compact_encode(const lgs_library_t *lib, uint32_t gen, uint8_t *out, uint32_t size)
{
    if (!lib || !out || size != LGS_COMPACT_SIZE) return 0;
    for (uint32_t i = 0; i < LGS_LIBRARY_VOICES; i++) {
        const lgs_library_voice_t *v = &lib->voice[i];
        if (v->used > 1u || (i >= LGS_COMPACT_VOICES && v->used) || (v->used && !v->revision)) return 0;
        if (v->used) for (uint32_t j = 0; j < 128u; j++) if (v->packed[j] > 127u) return 0;
    }
    for (uint32_t i = 0; i < LGS_LIBRARY_SCENES; i++) {
        if (lib->scene_used[i] > 1u) return 0;
        if (!lib->scene_used[i]) continue;
        const lgs_library_scene_t *s = &lib->scene[i];
        if (s->pad_cutoff > 127u || s->master > 127u || s->chorus > 127u || s->delay > 127u || s->reverb > 127u) return 0;
        for (uint32_t j = 0; j < 3u; j++) {
            const lgs_library_layer_t *l = &s->layer[j];
            if (!lgs_library_layer_valid(l) || (l->kind == LGS_REF_EMPTY && (l->enabled || l->id || l->revision)) ||
                (l->kind == LGS_REF_FACTORY && (!l->id || l->revision)) ||
                (l->kind == LGS_REF_USER && (l->id >= LGS_COMPACT_VOICES || !lib->voice[l->id].used || !l->revision))) return 0;
        }
    }
    memset(out, 0, size); lgs_compact_put32(out, LGS_COMPACT_MAGIC); lgs_compact_put32(out + 4, LGS_COMPACT_VERSION); lgs_compact_put32(out + 8, gen);
    for (uint32_t i = 0; i < LGS_COMPACT_VOICES; i++) {
        const lgs_library_voice_t *v = &lib->voice[i]; uint8_t *p = out + 12u + i * LGS_COMPACT_VOICE_BYTES;
        if (v->used) { p[0] = 1; lgs_compact_put32(p + 1, v->revision); memcpy(p + 5, v->packed, 128u); }
    }
    for (uint32_t i = 0; i < LGS_LIBRARY_SCENES; i++) if (lib->scene_used[i]) {
        const lgs_library_scene_t *s = &lib->scene[i]; uint8_t *p = out + lgs_compact_scene_at(i);
        p[0] = 1; p[1] = s->pad_cutoff; p[2] = s->master; p[3] = s->chorus; p[4] = s->delay; p[5] = s->reverb;
        for (uint32_t j = 0; j < 3u; j++) lgs_compact_layer_write(p + 6u + j * LGS_COMPACT_LAYER_BYTES, &s->layer[j]);
    }
    lgs_compact_put32(out + size - 4u, lgs_compact_crc(out, size - 4u)); return 1;
}
/* Two passes keep the destination untouched on invalid images; data and out must not overlap. */
static int lgs_compact_decode(const uint8_t *data, uint32_t size, lgs_library_t *out, uint32_t *gen)
{
    if (!data || !out || !gen || size != LGS_COMPACT_SIZE || lgs_compact_get32(data) != LGS_COMPACT_MAGIC ||
        lgs_compact_get32(data + 4) != LGS_COMPACT_VERSION || lgs_compact_get32(data + size - 4u) != lgs_compact_crc(data, size - 4u)) return 0;
    for (uint32_t i = 0; i < LGS_COMPACT_VOICES; i++) {
        const uint8_t *p = data + 12u + i * LGS_COMPACT_VOICE_BYTES;
        if (p[0] > 1u || (p[0] && !lgs_compact_get32(p + 1))) return 0;
        if (p[0]) { for (uint32_t j = 0; j < 128u; j++) if (p[j + 5u] > 127u) return 0; }
        else { for (uint32_t j = 1; j < LGS_COMPACT_VOICE_BYTES; j++) if (p[j]) return 0; }
    }
    for (uint32_t i = 0; i < LGS_LIBRARY_SCENES; i++) {
        const uint8_t *p = data + lgs_compact_scene_at(i);
        if (p[0] > 1u) return 0;
        if (!p[0]) { for (uint32_t j = 1; j < LGS_COMPACT_SCENE_BYTES; j++) if (p[j]) return 0; continue; }
        for (uint32_t j = 1; j < 6u; j++) if (p[j] > 127u) return 0;
        for (uint32_t j = 0; j < 3u; j++) {
            lgs_library_layer_t l; lgs_compact_layer_read(&l, p + 6u + j * LGS_COMPACT_LAYER_BYTES);
            if (!lgs_library_layer_valid(&l) || (l.kind == LGS_REF_EMPTY && (l.enabled || l.id || l.revision)) ||
                (l.kind == LGS_REF_FACTORY && (!l.id || l.revision)) ||
                (l.kind == LGS_REF_USER && (l.id >= LGS_COMPACT_VOICES || !data[12u + l.id * LGS_COMPACT_VOICE_BYTES] || !l.revision))) return 0;
        }
    }
    memset(out, 0, sizeof *out); *gen = lgs_compact_get32(data + 8);
    for (uint32_t i = 0; i < LGS_COMPACT_VOICES; i++) {
        const uint8_t *p = data + 12u + i * LGS_COMPACT_VOICE_BYTES; lgs_library_voice_t *v = &out->voice[i];
        if (p[0]) { v->used = 1; v->revision = lgs_compact_get32(p + 1); memcpy(v->packed, p + 5, 128u); }
    }
    for (uint32_t i = 0; i < LGS_LIBRARY_SCENES; i++) {
        const uint8_t *p = data + lgs_compact_scene_at(i); if (!p[0]) continue;
        lgs_library_scene_t *s = &out->scene[i]; out->scene_used[i] = 1; s->pad_cutoff = p[1]; s->master = p[2]; s->chorus = p[3]; s->delay = p[4]; s->reverb = p[5];
        for (uint32_t j = 0; j < 3u; j++) lgs_compact_layer_read(&s->layer[j], p + 6u + j * LGS_COMPACT_LAYER_BYTES);
    }
    return 1;
}
