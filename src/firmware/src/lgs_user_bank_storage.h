/* SPDX-License-Identifier: GPL-3.0-only */
/* Read-only-at-boot A/B view for the compact FM6 voice/scene bank.
 * The last two 16-KiB private user slots are reserved for this image; each A/B copy uses two sectors. */
#pragma once
#include "lgs_compact_store.h"
#include "lgs_ab2_stream.h"
#ifndef LGS_PRESET_VOICE_MASK
#define LGS_PRESET_VOICE_MASK(slot) 0u
#endif
/* Invalidates cached display names after a successful bank update. */
static uint32_t lgs_user_bank_generation;

#if defined(OBV_USER_BANK_TEST) || (BOARD_SMK37 && !defined(OBV_HOST) && !defined(OBV_WASM))
#include "lgs_compact_view.h"
#include "lgs_compact_fresh.h"

#ifndef SLOTS_AT
#error "SMK user slot base is required"
#endif
#ifndef VOICE_PATTERN_COUNT
#error "SMK private slot count is required"
#endif

#define LGS_USER_BANK_SLOT_BYTES (4u * 4096u)
#define LGS_USER_BANK_SLOT_A (SLOTS_AT + (VOICE_PATTERN_COUNT - 2u) * LGS_USER_BANK_SLOT_BYTES)
#define LGS_USER_BANK_SLOT_B (SLOTS_AT + (VOICE_PATTERN_COUNT - 1u) * LGS_USER_BANK_SLOT_BYTES)
#define LGS_USER_BANK_LAST (SLOTS_AT + VOICE_PATTERN_COUNT * LGS_USER_BANK_SLOT_BYTES)

_Static_assert(VOICE_PATTERN_COUNT >= 2u, "FM6 user bank needs two reserved slots");
_Static_assert(LGS_USER_BANK_SLOT_A + LGS_USER_BANK_SLOT_BYTES == LGS_USER_BANK_SLOT_B, "FM6 bank slots are not adjacent");
_Static_assert(LGS_USER_BANK_SLOT_B + LGS_USER_BANK_SLOT_BYTES == LGS_USER_BANK_LAST, "FM6 bank is outside the private slot area");
_Static_assert((LGS_USER_BANK_SLOT_A & 4095u) == 0u && (LGS_USER_BANK_SLOT_B & 4095u) == 0u, "FM6 bank slots must be sector aligned");
_Static_assert(LGS_COMPACT_SIZE <= 8168u, "FM6 user bank exceeds A/B capacity");
#if defined(STORE_COPY_A)
_Static_assert(LGS_USER_BANK_LAST <= STORE_COPY_A, "FM6 user bank overlaps the main scene database");
#endif

static const ab_io_t lgs_user_bank_io = {
    sector_load, sector_save,
    {LGS_USER_BANK_SLOT_A, LGS_USER_BANK_SLOT_B},
    4096u, LGS_COMPACT_MAGIC, LGS_COMPACT_VERSION
};
static lgs_compact_view_t lgs_user_bank_view;
static uint8_t lgs_user_bank_scratch[4084u]
#if !defined(OBV_USER_BANK_TEST)
    __attribute__((section(".pool"), aligned(4)))
#endif
    ;
static uint8_t lgs_user_bank_valid;

typedef struct {
    ab_io_t io;
    ab_state_t source;
    uint32_t crc[2], slot;
    uint8_t record[LGS_COMPACT_VOICE_BYTES];
} lgs_user_bank_voice_snapshot_t;

static int lgs_user_bank_voice_snapshot_read(void *context, uint32_t off, uint8_t *out, uint32_t n)
{
    const lgs_user_bank_voice_snapshot_t *s = context;
    const uint32_t part = (LGS_COMPACT_SIZE + 1u) / 2u;
    uint32_t index, at, start, end;
    if (!s || !out || s->source.cur < 0 || s->source.cur > 1 || s->slot >= LGS_COMPACT_VOICES ||
        (off != 0u && off != part) || n != (off ? LGS_COMPACT_SIZE - part : part)) return -1;
    index = off ? 1u : 0u;
    if (s->io.load(s->io.at[(uint32_t)s->source.cur] + index * s->io.step, out, n) || lgs_compact_crc(out, n) != s->crc[index]) return -1;
    at = 12u + s->slot * LGS_COMPACT_VOICE_BYTES;
    start = off > at ? off : at;
    end = off + n < at + sizeof s->record ? off + n : at + (uint32_t)sizeof s->record;
    if (start < end) memcpy(out + start - off, s->record + start - at, end - start);
    /* The old compact preset region is retired. Clear it only as part of an explicit voice write. */
    at = lgs_compact_scene_at(0u); start = off > at ? off : at;
    end = off + n < LGS_COMPACT_SIZE - 4u ? off + n : LGS_COMPACT_SIZE - 4u;
    if (start < end) memset(out + start - off, 0, end - start);
    return 0;
}

typedef struct { uint32_t slot; uint8_t record[LGS_COMPACT_VOICE_BYTES]; } lgs_user_bank_fresh_t;
static int lgs_user_bank_fresh_read(void *context, uint32_t off, uint8_t *out, uint32_t n)
{
    const lgs_user_bank_fresh_t *s = context;
    uint8_t header[12] = {0}; uint32_t at, start, end;
    if (!s || !out || off > LGS_COMPACT_SIZE || n > LGS_COMPACT_SIZE - off || s->slot >= LGS_COMPACT_VOICES) return -1;
    memset(out, 0, n);
    lgs_compact_put32(header, LGS_COMPACT_MAGIC); lgs_compact_put32(header + 4, LGS_COMPACT_VERSION);
    start = off; end = off + n < sizeof header ? off + n : (uint32_t)sizeof header;
    if (start < end) memcpy(out, header + start, end - start);
    at = 12u + s->slot * LGS_COMPACT_VOICE_BYTES;
    start = off > at ? off : at;
    end = off + n < at + sizeof s->record ? off + n : at + (uint32_t)sizeof s->record;
    if (start < end) memcpy(out + start - off, s->record + start - at, end - start);
    return 0;
}

/* Opening only reads/verifies both A/B copies. Missing or invalid data stays untouched. */
static int lgs_user_bank_init(void)
{
    lgs_user_bank_valid = (uint8_t)lgs_compact_view_open(&lgs_user_bank_view, &lgs_user_bank_io,
                                                        lgs_user_bank_scratch, sizeof lgs_user_bank_scratch);
    return lgs_user_bank_valid;
}

static int lgs_user_bank_voice(uint32_t slot, lgs_library_voice_t *out)
{
    if (!lgs_user_bank_valid) return 0;
    return lgs_compact_view_voice(&lgs_user_bank_view, slot, out);
}

/* Return occupancy and the 16-scene reference mask without changing storage. */
static int lgs_user_bank_inspect(uint32_t slot, uint32_t *used, uint32_t *revision, uint32_t *scenes)
{
    lgs_library_voice_t voice;
    uint32_t mask = 0u;
    int rc;
    if (slot >= LGS_COMPACT_VOICES || !used || !revision || !scenes) return 0;
    *used = 0u; *revision = 0u; *scenes = 0u;
    if (lgs_user_bank_valid) {
        rc = lgs_user_bank_voice(slot, &voice);
        if (rc < 0) return 0;
        if (rc) { *used = 1u; *revision = voice.revision; }
        mask = LGS_PRESET_VOICE_MASK(slot);
    }
    *scenes = mask;
    return 1;
}

/* Store a new voice in the first free slot. Existing voices are preserved; obsolete compact preset bytes are cleared. */
static int lgs_user_bank_store_voice_at(const uint8_t packed[128], uint32_t slot, uint32_t confirmed)
{
    uint32_t part = (LGS_COMPACT_SIZE + 1u) / 2u, used, revision, scenes;
    uint8_t record[LGS_COMPACT_VOICE_BYTES] = {0};
    if (!packed || slot >= LGS_COMPACT_VOICES || confirmed > 1u) return -1;
    for (uint32_t i = 0; i < 128u; i++) if (packed[i] > 127u) return -1;
    if (!lgs_user_bank_inspect(slot, &used, &revision, &scenes)) return -1;
    if (used && scenes && !confirmed) return -3;
    if (used && !confirmed) return -2;
    if (used && revision == UINT32_MAX) return -1;
    record[0] = 1u; lgs_compact_put32(record + 1u, used ? revision + 1u : 1u); memcpy(record + 5u, packed, 128u);
    if (lgs_user_bank_valid) {
        lgs_user_bank_voice_snapshot_t snapshot; uint32_t generation;
        if (lgs_user_bank_view.state.cur < 0 || lgs_user_bank_view.state.cur > 1 ||
            !ab2_stream_verify(lgs_user_bank_view.io, (uint32_t)lgs_user_bank_view.state.cur,
                               lgs_user_bank_scratch, sizeof lgs_user_bank_scratch, LGS_COMPACT_SIZE, &generation) ||
            generation != lgs_user_bank_view.state.gen) return -1;
        for (uint32_t i = 0; i < 2u; i++) {
            uint32_t n = i ? LGS_COMPACT_SIZE - part : part;
            if (lgs_user_bank_view.io->load(lgs_user_bank_view.io->at[(uint32_t)lgs_user_bank_view.state.cur] + i * lgs_user_bank_view.io->step,
                                            lgs_user_bank_scratch, n)) return -1;
            snapshot.crc[i] = lgs_compact_crc(lgs_user_bank_scratch, n);
        }
        snapshot.io = *lgs_user_bank_view.io; snapshot.source = lgs_user_bank_view.state;
        snapshot.slot = slot; memcpy(snapshot.record, record, sizeof record);
        if (ab2_stream_commit(&snapshot.io, &lgs_user_bank_view.state, lgs_user_bank_scratch,
                              sizeof lgs_user_bank_scratch, LGS_COMPACT_SIZE,
                              lgs_user_bank_voice_snapshot_read, &snapshot)) return -1;
    } else {
        lgs_user_bank_fresh_t fresh; fresh.slot = slot; memcpy(fresh.record, record, sizeof record);
        ab_state_t state = {0u, -1};
        if (lgs_compact_fresh(&lgs_user_bank_io, lgs_user_bank_scratch, sizeof lgs_user_bank_scratch,
                              lgs_user_bank_fresh_read, &fresh)) return -1;
        if (!ab2_stream_select(&lgs_user_bank_io, &state, lgs_user_bank_scratch,
                               sizeof lgs_user_bank_scratch, LGS_COMPACT_SIZE)) return -1;
        lgs_user_bank_view.io = &lgs_user_bank_io; lgs_user_bank_view.state = state;
        lgs_user_bank_view.buf = lgs_user_bank_scratch; lgs_user_bank_view.capacity = sizeof lgs_user_bank_scratch;
    }
    lgs_user_bank_valid = 1u;
    lgs_user_bank_generation++;
    return (int)slot;
}
/* Preserve the legacy first-free import behavior for incoming standard DX7 SysEx. */
static int lgs_user_bank_store_voice(const uint8_t packed[128])
{
    if (!packed) return -1;
    for (uint32_t slot = 0; slot < LGS_COMPACT_VOICES; slot++) {
        uint32_t used, revision, scenes;
        if (!lgs_user_bank_inspect(slot, &used, &revision, &scenes)) return -1;
        (void)revision; (void)scenes;
        if (!used) return lgs_user_bank_store_voice_at(packed, slot, 0u);
    }
    return -2;
}

#elif defined(OBV_HOST)
static lgs_library_voice_t lgs_user_bank_host_voice[LGS_COMPACT_VOICES];
static uint32_t lgs_user_bank_host_reads;
static int lgs_user_bank_host_set_voice(uint32_t slot, const uint8_t packed[128])
{
    if (slot >= LGS_COMPACT_VOICES || !packed) return 0;
    for (uint32_t i = 0; i < 128u; i++) if (packed[i] > 127u) return 0;
    memcpy(lgs_user_bank_host_voice[slot].packed, packed, 128u);
    lgs_user_bank_host_voice[slot].revision = 1u;
    lgs_user_bank_host_voice[slot].used = 1u;
    lgs_user_bank_generation++;
    return 1;
}
static int lgs_user_bank_init(void) { return 1; }
static int lgs_user_bank_voice(uint32_t slot, lgs_library_voice_t *out)
{
    lgs_user_bank_host_reads++;
    if (slot >= LGS_COMPACT_VOICES || !out) return -1;
    if (!lgs_user_bank_host_voice[slot].used) return 0;
    *out = lgs_user_bank_host_voice[slot]; return 1;
}
static int lgs_user_bank_inspect(uint32_t slot, uint32_t *used, uint32_t *revision, uint32_t *scenes)
{
    lgs_library_voice_t voice;
    if (!used || !revision || !scenes || slot >= LGS_COMPACT_VOICES) return 0;
    int rc = lgs_user_bank_voice(slot, &voice);
    if (rc < 0) return 0;
    *used = (uint32_t)(rc == 1); *revision = rc ? voice.revision : 0u; *scenes = LGS_PRESET_VOICE_MASK(slot);
    return 1;
}
static int lgs_user_bank_store_voice_at(const uint8_t packed[128], uint32_t slot, uint32_t confirmed)
{ (void)packed; (void)slot; (void)confirmed; return -1; }
static int lgs_user_bank_store_voice(const uint8_t packed[128]) { (void)packed; return -1; }
#else
static int lgs_user_bank_init(void) { return 0; }
static int lgs_user_bank_voice(uint32_t slot, lgs_library_voice_t *out) { (void)slot; (void)out; return 0; }
static int lgs_user_bank_inspect(uint32_t slot, uint32_t *used, uint32_t *revision, uint32_t *scenes)
{ (void)slot; (void)used; (void)revision; (void)scenes; return 0; }
static int lgs_user_bank_store_voice_at(const uint8_t packed[128], uint32_t slot, uint32_t confirmed)
{ (void)packed; (void)slot; (void)confirmed; return -1; }
static int lgs_user_bank_store_voice(const uint8_t packed[128]) { (void)packed; return -1; }
#endif
static int lgs_user_bank_voice_matches(uint32_t slot, uint32_t revision)
{
    lgs_library_voice_t voice;
    return revision && lgs_user_bank_voice(slot, &voice) == 1 && voice.revision == revision;
}
