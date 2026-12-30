/* SPDX-License-Identifier: GPL-3.0-only */
/* Compile-only layout probe; the resulting object is never linked or installed. */
#include "../firmware/src/lgs_app.c"

typedef struct {
    voice_t voice;
    fm6_note_t fm;
    drw_vc_t organ;
    voc_vc_t vocal;
    super_state_t super;
    super_plain_state_t plain;
    uint32_t part;
} layout_checkpoint_t;

typedef struct {
    voice_t voice;
    union {
        fm6_note_t fm;
        drw_vc_t organ;
        voc_vc_t vocal;
        struct { super_state_t super; super_plain_state_t plain; } analog;
    } engine;
    uint32_t part;
} layout_compact_checkpoint_t;

#define LAYOUT(name, bytes) __attribute__((used)) static uint8_t name[(bytes)]
LAYOUT(layout_voice, sizeof(voice_t));
LAYOUT(layout_fm, sizeof(fm6_note_t));
LAYOUT(layout_organ, sizeof(drw_vc_t));
LAYOUT(layout_vocal, sizeof(voc_vc_t));
LAYOUT(layout_super, sizeof(super_state_t));
LAYOUT(layout_plain, sizeof(super_plain_state_t));
LAYOUT(layout_checkpoint_one, sizeof(layout_checkpoint_t));
LAYOUT(layout_checkpoint_group, sizeof(layout_checkpoint_t) * ((NV + 1u) / 2u));
LAYOUT(layout_compact_one, sizeof(layout_compact_checkpoint_t));
LAYOUT(layout_compact_group, sizeof(layout_compact_checkpoint_t) * ((NV + 1u) / 2u));
LAYOUT(layout_batch_output, sizeof(int32_t) * NV * 2u * CTL);
