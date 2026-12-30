/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "../firmware/src/lgs_compact_snapshot.h"
#include "../firmware/src/lgs_library_migrate.h"
#include "../firmware/src/lgs_ab.h"
#include "../firmware/src/lgs_ab2_stream.h"
#include "../firmware/src/lgs_compact_view.h"
#include "../firmware/src/lgs_compact_prepare.h"
#include "../firmware/src/lgs_compact_scene_snapshot.h"
#include "../firmware/src/lgs_compact_migrate_ab.h"
#include "../firmware/src/lgs_compact_fresh.h"
static lgs_library_t library, restored, before;
static lgs_library_t migrated;
static uint8_t image[LGS_COMPACT_SIZE], broken[LGS_COMPACT_SIZE], scratch[LGS_COMPACT_SIZE], loaded[LGS_COMPACT_SIZE];
static uint8_t streamed_image[LGS_COMPACT_SIZE];
static uint8_t flash[4][4096], saved[4][4096];
static uint8_t chunk[3914]; /* largest legacy half; compact image halves require 3752 */
static uint8_t legacy_image[7828];
static int cut = -1, ops;
static int load_fail = -1, load_calls;
static lgs_library_scene_t *mutate_on_save;
static int snap_count, snap_fail = -1, snap_mutate;
static int snapshot(void *ctx, uint32_t at, uint8_t *buf, uint32_t n)
{
    int index = snap_count++;
    if (index == snap_fail || at > LGS_COMPACT_SIZE || n > LGS_COMPACT_SIZE - at) return -1;
    memcpy(buf, (const uint8_t *)ctx + at, n);
    if (snap_mutate && index == 2 && n > 20u) buf[20] ^= 1u;
    return 0;
}
static int source_voice(void *ctx, uint32_t slot, lgs_library_voice_t *out)
{ if (slot >= 48u) return 0; *out = ((lgs_library_t *)ctx)->voice[slot]; return 1; }
static int source_scene(void *ctx, uint32_t slot, uint8_t *used, lgs_library_scene_t *out)
{ if (slot >= 16u) return 0; lgs_library_t *lib = ctx; *used = lib->scene_used[slot]; *out = lib->scene[slot]; return 1; }
static int source_fits(void *ctx)
{ lgs_library_t *lib = ctx; for (uint32_t i = 48u; i < 64u; i++) if (lib->voice[i].used) return 0; return 1; }
static int step(void) { return cut >= 0 && ops++ >= cut; }
static int save(uint32_t at, const void *p, uint32_t n)
{
    if ((at % 4096u) || at / 4096u >= 4u || n > 4084u) return -1;
    if (mutate_on_save) { mutate_on_save->pad_cutoff = 31u; mutate_on_save = 0; }
    uint8_t *s = flash[at / 4096u]; uint32_t h[3] = {0x59474e44u,n,ab_crc32(p,n)};
    if (step()) { memset(s, 0xff, 2048); return -1; } memset(s, 0xff, 4096);
    if (step()) { memcpy(s + 12, p, n / 2u); return -1; } memcpy(s + 12, p, n);
    if (step()) { memcpy(s, h, sizeof h / 2u); return -1; } memcpy(s, h, sizeof h);
    return 0;
}
static int load(uint32_t at, void *p, uint32_t n)
{
    if (load_calls++ == load_fail) return -1;
    if ((at % 4096u) || at / 4096u >= 4u || n > 4084u) return -1;
    const uint8_t *s = flash[at / 4096u]; uint32_t h[3]; memcpy(h, s, sizeof h);
    if (h[0] != 0x59474e44u || h[1] != n || h[2] != ab_crc32(s + 12, n)) return -1;
    memcpy(p, s + 12, n); return 0;
}
static const ab_io_t io = {load,save,{0,8192u},4096u,LGS_COMPACT_MAGIC,LGS_COMPACT_VERSION};
static void reseal(uint8_t *p) { lgs_compact_put32(p + LGS_COMPACT_SIZE - 4u, lgs_compact_crc(p, LGS_COMPACT_SIZE - 4u)); }
static int known_factory(void *ctx, uint32_t id) { (void)ctx; return id == 30u || id == 31u; }
int main(void)
{
    uint8_t voice[128] = {0}; lgs_library_scene_t scene = {0}; uint32_t gen;
    for (uint32_t i = 0; i < 48u; i++) { voice[0] = (uint8_t)i; assert(lgs_library_put(&library, i, voice, 0)); }
    scene.pad_cutoff = 67; scene.master = 120;
    for (uint32_t i = 0; i < 3u; i++) {
        scene.layer[i].kind = LGS_REF_USER; scene.layer[i].id = (uint16_t)(i == 2 ? 47 : i);
        scene.layer[i].enabled = 1; scene.layer[i].volume = 80; scene.layer[i].pan = (int8_t)(-20 + 20 * (int)i);
        scene.layer[i].octave = (int8_t)((int)i - 1); scene.layer[i].cents = -23; scene.layer[i].tweaks[2] = 41;
    }
    for (uint32_t i = 0; i < 16u; i++) assert(lgs_library_save_scene(&library, i, &scene, 0));
    lgs_compact_source_t source = {&library, source_voice, source_scene, source_fits};
    assert(lgs_compact_encode(&library, 0, broken, sizeof broken));
    for (uint32_t pos = 0; pos < LGS_COMPACT_SIZE; pos += 53u) {
        uint32_t n = LGS_COMPACT_SIZE - pos > 53u ? 53u : LGS_COMPACT_SIZE - pos;
        assert(!lgs_compact_snapshot_read(&source, pos, streamed_image + pos, n));
    }
    assert(!memcmp(broken, streamed_image, LGS_COMPACT_SIZE - 4u));
    assert(lgs_compact_encode(&library, 0x01020304u, image, sizeof image));
    assert(image[8] == 4 && image[9] == 3 && image[10] == 2 && image[11] == 1);
    assert(lgs_compact_decode(image, sizeof image, &restored, &gen) && gen == 0x01020304u);
    assert(restored.scene[15].layer[2].id == 47 && restored.scene[15].layer[0].pan == -20);
    assert(restored.scene[15].layer[2].octave == 1 && restored.scene[15].layer[1].cents == -23);
    assert(restored.scene[15].layer[2].tweaks[2] == 41 && restored.scene[15].pad_cutoff == 67);
    for (uint32_t i = 0; i < 48u; i++) assert(!memcmp(library.voice[i].packed, restored.voice[i].packed, 128));
    assert(lgs_library_scene_ready(&restored, 15) == 1);
    before = restored; memcpy(broken, image, sizeof image); broken[200] ^= 1;
    assert(!lgs_compact_decode(broken, sizeof broken, &restored, &gen)); assert(!memcmp(&before, &restored, sizeof before));
    memcpy(broken, image, sizeof image); broken[lgs_compact_scene_at(0) + 8] = 9; reseal(broken);
    assert(!lgs_compact_decode(broken, sizeof broken, &restored, &gen)); assert(!memcmp(&before, &restored, sizeof before));
    memcpy(broken, image, sizeof image); lgs_compact_put32(broken + 4, 2); reseal(broken);
    assert(!lgs_compact_decode(broken, sizeof broken, &restored, &gen)); assert(!memcmp(&before, &restored, sizeof before));
    voice[0] = 49; assert(lgs_library_put(&library, 49, voice, 0));
    memset(broken, 0x5a, sizeof broken); assert(!lgs_compact_encode(&library, 6, broken, sizeof broken));
    for (uint32_t i = 0; i < sizeof broken; i++) assert(broken[i] == 0x5a);
    assert(lgs_compact_snapshot_read(&source, 0, chunk, sizeof chunk) != 0);
    library = before;
    voice[0] = 101; assert(lgs_library_put(&library, 0, voice, 1));
    assert(lgs_compact_encode(&library, 6, broken, sizeof broken));
    assert(lgs_compact_decode(broken, sizeof broken, &restored, &gen));
    assert(lgs_library_scene_ready(&restored, 0) == 0);
    library = before;
    memset(flash, 0xff, sizeof flash); ab_state_t st;
    assert(!ab_load(&io, &st, loaded, scratch, sizeof image));
    assert(!ab_commit(&io, &st, image, sizeof image));
    memcpy(saved, flash, sizeof saved);
    lgs_compact_view_t capture_view; lgs_compact_scene_snapshot_t frozen;
    assert(lgs_compact_view_open(&capture_view, &io, chunk, sizeof chunk));
    scene = library.scene[0]; scene.pad_cutoff = 80;
    assert(lgs_compact_scene_capture(&capture_view, 0, &scene, known_factory, 0, &frozen));
    lgs_compact_scene_snapshot_t unchanged; memcpy(&unchanged, &frozen, sizeof frozen);
    ab_io_t overlaps = io; overlaps.at[1] = 4096u;
    capture_view.io = &overlaps;
    assert(!lgs_compact_scene_capture(&capture_view, 0, &scene, known_factory, 0, &frozen));
    capture_view.io = &io;
    assert(!memcmp(&frozen, &unchanged, sizeof frozen));
    flash[0][20] ^= 1u;
    uint32_t sector_crc = ab_crc32(flash[0] + 12u, LGS_COMPACT_SIZE / 2u);
    memcpy(flash[0] + 8u, &sector_crc, sizeof sector_crc);
    assert(!lgs_compact_scene_capture(&capture_view, 0, &scene, known_factory, 0, &frozen));
    assert(!memcmp(&frozen, &unchanged, sizeof frozen));
    memcpy(flash, saved, sizeof flash);
    scene.layer[0].revision++;
    assert(!lgs_compact_scene_capture(&capture_view, 0, &scene, known_factory, 0, &frozen));
    assert(!memcmp(&frozen, &unchanged, sizeof frozen));
    scene.layer[0].revision--;
    scene.pad_cutoff = 20; scene.layer[0].volume = 1;
    for (int i = 0; i < 6; i++) {
        memcpy(flash, saved, sizeof flash); assert(ab_load(&io, &st, loaded, scratch, sizeof image));
        cut = i; ops = 0;
        assert(lgs_compact_scene_commit(&frozen, &st, chunk, sizeof chunk) != 0); cut = -1;
        assert(ab_load(&io, &st, loaded, scratch, sizeof image));
        assert(lgs_compact_decode(loaded, sizeof loaded, &restored, &gen) && gen == 1 && restored.scene[0].pad_cutoff == 67);
    }
    memcpy(flash, saved, sizeof flash); assert(ab_load(&io, &st, loaded, scratch, sizeof image));
    mutate_on_save = &scene;
    assert(!lgs_compact_scene_commit(&frozen, &st, chunk, sizeof chunk));
    assert(!mutate_on_save && scene.pad_cutoff == 31u);
    assert(ab_load(&io, &st, loaded, scratch, sizeof image));
    assert(lgs_compact_decode(loaded, sizeof loaded, &restored, &gen) && gen == 2);
    assert(restored.scene[0].pad_cutoff == 80 && restored.scene[0].layer[0].volume == library.scene[0].layer[0].volume);
    assert(!memcmp(restored.voice[0].packed, library.voice[0].packed, 128));
    assert(lgs_compact_scene_commit(&frozen, &st, chunk, sizeof chunk) != 0);
    memcpy(flash, saved, sizeof flash);
    assert(ab_load(&io, &st, loaded, scratch, sizeof image));
    flash[0][20] ^= 1u;
    assert(lgs_compact_scene_commit(&frozen, &st, chunk, sizeof chunk) != 0);
    assert(!memcmp(flash[2], saved[2], sizeof flash[2]) && !memcmp(flash[3], saved[3], sizeof flash[3]));
    memcpy(flash, saved, sizeof flash);
    assert(ab_load(&io, &st, loaded, scratch, sizeof image));
    memcpy(broken, loaded, sizeof broken); broken[100] ^= 1u; reseal(broken);
    assert(!save(0, broken, LGS_COMPACT_SIZE / 2u));
    assert(!save(4096u, broken + LGS_COMPACT_SIZE / 2u, LGS_COMPACT_SIZE / 2u));
    assert(lgs_compact_scene_commit(&frozen, &st, chunk, sizeof chunk) != 0);
    assert(!memcmp(flash[2], saved[2], sizeof flash[2]) && !memcmp(flash[3], saved[3], sizeof flash[3]));
    memcpy(flash, saved, sizeof flash);
    for (int i = 0; i < 6; i++) {
        memcpy(flash, saved, sizeof flash); cut = -1; assert(ab_load(&io, &st, loaded, scratch, sizeof image));
        assert(lgs_compact_encode(&library, 0, broken, sizeof broken)); broken[100] ^= 1; reseal(broken);
        cut = i; ops = 0; snap_count = 0;
        assert(ab2_stream_commit(&io, &st, chunk, sizeof chunk, sizeof broken, snapshot, broken) != 0); cut = -1;
        assert(ab_load(&io, &st, loaded, scratch, sizeof image));
        assert(lgs_compact_decode(loaded, sizeof loaded, &restored, &gen) && gen == 1 && restored.voice[0].packed[83] == 0);
        ab_state_t streamed; assert(ab2_stream_select(&io, &streamed, chunk, sizeof chunk, sizeof image));
        assert(streamed.cur == st.cur && streamed.gen == st.gen);
    }
    for (int i = 0; i < 4; i++) {
        memcpy(flash, saved, sizeof flash); assert(ab_load(&io, &st, loaded, scratch, sizeof image));
        snap_count = 0; snap_fail = i;
        assert(ab2_stream_commit(&io, &st, chunk, sizeof chunk, sizeof image, snapshot, image) != 0);
        snap_fail = -1; assert(ab_load(&io, &st, loaded, scratch, sizeof image));
        assert(lgs_compact_decode(loaded, sizeof loaded, &restored, &gen) && gen == 1);
    }
    memcpy(flash, saved, sizeof flash); assert(ab_load(&io, &st, loaded, scratch, sizeof image));
    snap_count = 0; snap_mutate = 1;
    assert(ab2_stream_commit(&io, &st, chunk, sizeof chunk, sizeof image, snapshot, image) != 0);
    snap_mutate = 0; assert(ab_load(&io, &st, loaded, scratch, sizeof image));
    assert(lgs_compact_decode(loaded, sizeof loaded, &restored, &gen) && gen == 1);
    memcpy(flash, saved, sizeof flash); assert(ab_load(&io, &st, loaded, scratch, sizeof image));
    snap_count = 0; assert(!ab2_stream_commit(&io, &st, chunk, sizeof chunk, sizeof image, snapshot, image));
    ab_state_t streamed; assert(ab2_stream_select(&io, &streamed, chunk, sizeof chunk, sizeof image));
    assert(streamed.gen == 2 && streamed.cur == 1);
    assert(ab_load(&io, &st, loaded, scratch, sizeof image));
    assert(lgs_compact_decode(loaded, sizeof loaded, &restored, &gen) && gen == 2);
    memcpy(flash, saved, sizeof flash); assert(ab_load(&io, &st, loaded, scratch, sizeof image));
    assert(!ab2_stream_commit(&io, &st, chunk, sizeof chunk, sizeof image, lgs_compact_snapshot_read, &source));
    assert(ab_load(&io, &st, loaded, scratch, sizeof image));
    assert(lgs_compact_decode(loaded, sizeof loaded, &restored, &gen) && gen == 2);
    assert(restored.scene[15].layer[2].id == 47 && restored.scene[15].layer[1].cents == -23);
    lgs_compact_view_t view; lgs_library_voice_t v, layers[3]; lgs_library_scene_t selected;
    lgs_compact_prepared_t prepared;
    assert(lgs_compact_view_open(&view, &io, chunk, sizeof chunk));
    assert(lgs_compact_view_voice(&view, 0, &v) == 1 && v.packed[0] == 0);
    assert(lgs_compact_view_voice(&view, 28, &v) == 1 && v.packed[0] == 28);
    assert(lgs_compact_view_voice(&view, 47, &v) == 1 && v.packed[0] == 47);
    assert(lgs_compact_view_voice(&view, 48, &v) == -1);
    assert(lgs_compact_view_scene(&view, 15, &selected) == 1);
    assert(selected.layer[0].id == 0 && selected.layer[1].id == 1 && selected.layer[2].id == 47);
    assert(selected.pad_cutoff == 67 && selected.layer[1].cents == -23);
    for (uint32_t i = 0; i < 3u; i++) assert(lgs_compact_view_voice(&view, selected.layer[i].id, &layers[i]) == 1);
    assert(layers[0].packed[0] == 0 && layers[1].packed[0] == 1 && layers[2].packed[0] == 47);
    load_calls = 0; assert(lgs_compact_prepare_scene(&view, 15, &prepared, known_factory, 0) == 1);
    assert(prepared.ready && prepared.scene.pad_cutoff == 67);
    assert(prepared.voice[0].packed[0] == 0 && prepared.voice[1].packed[0] == 1 && prepared.voice[2].packed[0] == 47);
    int preparation_loads = load_calls;
    for (int i = 0; i < preparation_loads; i++) {
        prepared.ready = 1; load_calls = 0; load_fail = i;
        assert(lgs_compact_prepare_scene(&view, 15, &prepared, known_factory, 0) == -1);
        assert(!prepared.ready);
    }
    load_fail = -1;
    prepared.ready = 1; assert(lgs_compact_prepare_scene(&view, 16, &prepared, known_factory, 0) == -1 && !prepared.ready);
    flash[3][30] ^= 1;
    assert(lgs_compact_view_scene(&view, 15, &selected) == -1);
    flash[3][30] ^= 1;
    voice[0] = 101; assert(lgs_library_put(&library, 0, voice, 1));
    assert(!ab2_stream_commit(&io, &st, chunk, sizeof chunk, sizeof image, lgs_compact_snapshot_read, &source));
    assert(lgs_compact_view_open(&view, &io, chunk, sizeof chunk));
    assert(lgs_compact_view_scene(&view, 15, &selected) == 2);
    prepared.ready = 1;
    assert(lgs_compact_prepare_scene(&view, 15, &prepared, known_factory, 0) == 2 && !prepared.ready);
    library = before;
    scene = library.scene[15]; scene.layer[2].kind = LGS_REF_FACTORY; scene.layer[2].id = 30;
    assert(lgs_library_save_scene(&library, 15, &scene, 1));
    assert(!ab2_stream_commit(&io, &st, chunk, sizeof chunk, sizeof image, lgs_compact_snapshot_read, &source));
    assert(lgs_compact_view_open(&view, &io, chunk, sizeof chunk));
    assert(lgs_compact_prepare_scene(&view, 15, &prepared, known_factory, 0) == 1 && prepared.ready);
    assert(!prepared.voice[2].used && prepared.scene.layer[2].id == 30);
    assert(lgs_compact_prepare_scene(&view, 15, &prepared, 0, 0) == -1 && !prepared.ready);
    scene.layer[2].id = 120; assert(lgs_library_save_scene(&library, 15, &scene, 1));
    library.scene_used[14] = 0; memset(&library.scene[14], 0, sizeof library.scene[14]);
    assert(!ab2_stream_commit(&io, &st, chunk, sizeof chunk, sizeof image, lgs_compact_snapshot_read, &source));
    assert(lgs_compact_view_open(&view, &io, chunk, sizeof chunk));
    assert(lgs_compact_prepare_scene(&view, 15, &prepared, known_factory, 0) == -1 && !prepared.ready);
    assert(lgs_compact_prepare_scene(&view, 14, &prepared, known_factory, 0) == 0 && !prepared.ready);
    library = before;
    const ab_io_t legacy = {load,save,{0,8192u},4096u,0x4c47530au,2u};
    lgs_legacy_scene_t old_scene = {0};
    for (uint32_t i = 0; i < 2u; i++) {
        old_scene.line[i].sound.patch = (uint16_t)(30u + i); old_scene.line[i].lo = 1; old_scene.line[i].hi = 7;
        old_scene.line[i].volume = 80; old_scene.line[i].flags = 3; old_scene.line[i].sound.tw[0] = 42;
    }
    assert(lgs_library_migrate_legacy(&migrated, 0, &old_scene, 0, known_factory, 0));
    assert(lgs_compact_encode(&migrated, 0, image, sizeof image));
    for (uint32_t old_copy = 0; old_copy < 2u; old_copy++) {
        memset(flash, 0xff, sizeof flash); memset(legacy_image, 0, sizeof legacy_image);
        memcpy(legacy_image + 16u + 64u * 10u, &old_scene, sizeof old_scene);
        ab_state_t legacy_state = {0u, old_copy ? -1 : 0};
        assert(!ab_commit(&legacy, &legacy_state, legacy_image, sizeof legacy_image));
        memcpy(saved, flash, sizeof saved); snap_count = 0;
        assert(lgs_compact_migrate_ab(&legacy, &io, sizeof legacy_image, chunk, sizeof chunk, snapshot, image) != 0);
        assert(!memcmp(flash, saved, sizeof flash));
        assert(!ab_commit(&legacy, &legacy_state, legacy_image, sizeof legacy_image));
        assert(legacy_state.cur == (int8_t)old_copy); memcpy(saved, flash, sizeof saved);
        for (int i = 0; i < 6; i++) {
            memcpy(flash, saved, sizeof flash); snap_count = 0; cut = i; ops = 0;
            assert(lgs_compact_migrate_ab(&legacy, &io, sizeof legacy_image, chunk, sizeof chunk, snapshot, image) != 0);
            cut = -1; assert(ab2_stream_select(&legacy, &legacy_state, chunk, sizeof chunk, sizeof legacy_image));
            assert(legacy_state.cur == (int8_t)old_copy && legacy_state.gen == 2);
        }
        memcpy(flash, saved, sizeof flash); snap_count = 0;
        ab_io_t overlapping = io; overlapping.at[1] = overlapping.at[0];
        assert(lgs_compact_migrate_ab(&legacy, &overlapping, sizeof legacy_image, chunk, sizeof chunk, snapshot, image) != 0);
        assert(!memcmp(flash, saved, sizeof flash));
        assert(!lgs_compact_migrate_ab(&legacy, &io, sizeof legacy_image, chunk, sizeof chunk, snapshot, image));
        assert(ab2_stream_select(&legacy, &legacy_state, chunk, sizeof chunk, sizeof legacy_image) && legacy_state.cur == (int8_t)old_copy);
        assert(ab_load(&io, &st, loaded, scratch, sizeof loaded));
        assert(lgs_compact_decode(loaded, sizeof loaded, &restored, &gen) && gen == 1);
        assert(restored.scene[0].layer[0].id == 30 && restored.scene[0].layer[1].id == 31);
        assert(restored.scene[0].layer[0].tweaks[0] == 42 && restored.scene[0].layer[2].enabled == 0);
        assert(lgs_compact_migrate_ab(&legacy, &io, sizeof legacy_image, chunk, sizeof chunk, snapshot, image) != 0);
    }
    /* A fresh start discards test data only in the chosen copy; it is never called at startup. */
    memset(saved, 0x37, sizeof saved);
    for (int i = 0; i < 6; i++) {
        memcpy(flash, saved, sizeof flash); cut = i; ops = 0;
        assert(lgs_compact_fresh(&io, chunk, sizeof chunk, lgs_compact_snapshot_read, &source) != 0);
        cut = -1; assert(!memcmp(flash[2], saved[2], sizeof flash[2]) && !memcmp(flash[3], saved[3], sizeof flash[3]));
        assert(!lgs_compact_fresh(&io, chunk, sizeof chunk, lgs_compact_snapshot_read, &source));
        assert(ab2_stream_select(&io, &st, chunk, sizeof chunk, LGS_COMPACT_SIZE) && st.gen == 1);
        assert(lgs_compact_fresh(&io, chunk, sizeof chunk, lgs_compact_snapshot_read, &source) != 0);
    }
    ab_io_t bad_io = io; bad_io.at[1] = 4096u;
    assert(lgs_compact_fresh(&bad_io, chunk, sizeof chunk, lgs_compact_snapshot_read, &source) != 0);
    printf("Compact storage: %u bytes, 48 voices, 16 scenes, frozen scene, source changes and power cuts OK\n", (unsigned)LGS_COMPACT_SIZE);
}
