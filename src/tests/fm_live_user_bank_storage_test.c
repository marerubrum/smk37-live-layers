/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#define OBV_USER_BANK_TEST 1
#define LGS_PRESET_VOICE_MASK(slot) ((slot) == 0u ? 1u : 0u)
#define SLOTS_AT 0x00058000u
#define VOICE_PATTERN_COUNT 16u
static int sector_load(uint32_t at, void *p, uint32_t n);
static int sector_save(uint32_t at, const void *p, uint32_t n);
#include "../firmware/src/lgs_ab.h"
#include "../firmware/src/lgs_user_bank_storage.h"

static uint8_t flash_slots[VOICE_PATTERN_COUNT * 4u * 4096u];
static uint32_t writes;

static int sector_load(uint32_t at, void *p, uint32_t n)
{
    if (at < SLOTS_AT || (at & 4095u) || n > 4084u || at - SLOTS_AT > sizeof flash_slots - 4096u) return -1;
    uint32_t h[3]; memcpy(h, flash_slots + (at - SLOTS_AT), sizeof h);
    if (h[0] != 0x59474e44u || h[1] != n || h[2] != ab_crc32(flash_slots + (at - SLOTS_AT) + 12u, n)) return -1;
    memcpy(p, flash_slots + (at - SLOTS_AT) + 12u, n); return 0;
}

static int sector_save(uint32_t at, const void *p, uint32_t n)
{
    if (at < SLOTS_AT || (at & 4095u) || n > 4084u || at - SLOTS_AT > sizeof flash_slots - 4096u) return -1;
    uint8_t *sector = flash_slots + (at - SLOTS_AT); uint32_t h[3] = {0x59474e44u, n, ab_crc32(p, n)};
    memset(sector, 0xff, 4096u); memcpy(sector + 12u, p, n); memcpy(sector, h, sizeof h); writes++; return 0;
}

static int snapshot(void *context, uint32_t off, uint8_t *out, uint32_t n)
{
    const uint8_t *image = context;
    if (off > LGS_COMPACT_SIZE || n > LGS_COMPACT_SIZE - off) return -1;
    memcpy(out, image + off, n); return 0;
}
static int factory_valid(void *context, uint32_t id) { (void)context; return id == 30u || id == 31u || id == 105u; }

int main(void)
{
    memset(flash_slots, 0xff, sizeof flash_slots);
    assert(lgs_user_bank_io.at[0] == 0x00090000u && lgs_user_bank_io.at[1] == 0x00094000u);
    assert(!lgs_user_bank_init() && writes == 0u); /* absent bank must not format itself */

    uint8_t fresh_voice[128] = {0}; fresh_voice[2] = 7u;
    assert(lgs_user_bank_store_voice(fresh_voice) == 0 && writes == 2u); /* first explicit import provisions one A/B generation */
    lgs_library_voice_t fresh_loaded = {0};
    assert(lgs_user_bank_init() && lgs_user_bank_voice(0u, &fresh_loaded) == 1 && fresh_loaded.packed[2] == 7u);
    memset(flash_slots, 0xff, sizeof flash_slots); writes = 0u;
    assert(!lgs_user_bank_init());

    lgs_library_t library = {0}; uint8_t packed[128] = {0}, image[LGS_COMPACT_SIZE];
    assert(lgs_library_put(&library, 0u, packed, 0u));
    lgs_library_scene_t scene = {0}; scene.layer[0].kind = LGS_REF_USER; scene.layer[0].enabled = 1u; scene.layer[0].volume = 80u;
    assert(lgs_library_save_scene(&library, 0u, &scene, 0u));
    assert(lgs_compact_encode(&library, 0u, image, sizeof image));

    uint8_t scratch[4084]; ab_state_t state = {0u, -1};
    assert(!ab2_stream_commit(&lgs_user_bank_io, &state, scratch, sizeof scratch, LGS_COMPACT_SIZE, snapshot, image));
    uint32_t saved_writes = writes;
    assert(saved_writes == 2u && state.cur == 0 && state.gen == 1u);
    assert(lgs_user_bank_init());
    lgs_library_voice_t voice = {0};
    assert(lgs_user_bank_voice(0u, &voice) == 1 && voice.used && voice.packed[0] == 0u);
    assert(lgs_user_bank_voice_matches(0u, 1u));
    assert(!lgs_user_bank_voice_matches(0u, 2u));
    assert(!lgs_user_bank_voice_matches(47u, 1u));
    assert(writes == saved_writes); /* boot is read-only */

    uint8_t second[128] = {0}; second[0] = 1u;
    assert(lgs_user_bank_store_voice(second) == 1); /* no overwrite: the first empty user slot is selected */
    assert(writes == saved_writes + 2u);
    assert(lgs_user_bank_init());
    assert(lgs_user_bank_voice(0u, &voice) == 1 && voice.packed[0] == 0u);
    assert(lgs_user_bank_voice(1u, &voice) == 1 && voice.packed[0] == 1u);

    uint32_t used = 0u, revision = 0u, scenes = 0u;
    assert(lgs_user_bank_inspect(0u, &used, &revision, &scenes) && used && revision == 1u && scenes == 1u);
    uint8_t replacement[128] = {0}; replacement[0] = 2u;
    assert(lgs_user_bank_store_voice_at(replacement, 0u, 0u) == -3 && writes == saved_writes + 2u);
    assert(lgs_user_bank_store_voice_at(replacement, 0u, 1u) == 0 && writes == saved_writes + 4u);
    assert(lgs_user_bank_init());
    assert(lgs_user_bank_voice(0u, &voice) == 1 && voice.packed[0] == 2u && voice.revision == 2u);
    assert(!lgs_user_bank_voice_matches(0u, 1u) && lgs_user_bank_voice_matches(0u, 2u));
    assert(lgs_user_bank_inspect(0u, &used, &revision, &scenes) && used && revision == 2u && scenes == 1u);
    saved_writes += 4u;

    flash_slots[(lgs_user_bank_io.at[0] + 4096u - SLOTS_AT) + 20u] ^= 1u;
    assert(lgs_user_bank_init()); /* a torn/corrupt newest copy falls back to the intact previous generation */
    assert(lgs_user_bank_voice(1u, &voice) == 1 && voice.packed[0] == 1u && writes == saved_writes);
    flash_slots[(lgs_user_bank_io.at[1] + 4096u - SLOTS_AT) + 20u] ^= 1u;
    assert(!lgs_user_bank_init() && writes == saved_writes); /* both invalid copies are refused without repair/write */
    puts("FM6 storage: old bank read, unified preset references, voice protection and A/B fallback OK");
    return 0;
}
