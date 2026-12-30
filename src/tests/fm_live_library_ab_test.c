/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "../firmware/src/lgs_library_model.h"
#include "../firmware/src/lgs_ab.h"
#include "../firmware/src/lgs_ab3.h"
typedef struct { uint32_t magic, version, generation; lgs_library_t library; uint32_t crc; } image_t;
_Static_assert(sizeof(image_t) % 4u == 0 && sizeof(image_t) > 8168u && sizeof(image_t) <= 12252u, "image requires three sectors");
static uint8_t flash[6][4096], saved[6][4096];
static uint8_t sector_scratch[4084];
static image_t image, scratch, out;
static int cut = -1, operations;
static int snapshot_reads, snapshot_fail_at = -1, snapshot_mutate;
static int read_snapshot(void *ctx, uint32_t at, uint8_t *buf, uint32_t n)
{
    int call = snapshot_reads++;
    if (snapshot_fail_at >= 0 && call == snapshot_fail_at) return -1;
    if (at > sizeof(image_t) || n > sizeof(image_t) - at) return -1;
    memcpy(buf, (const uint8_t *)ctx + at, n);
    if (snapshot_mutate && call == 3 && n > 20u) buf[20] ^= 1u;
    return 0;
}
static int step(void) { return cut >= 0 && operations++ >= cut; }
static int save(uint32_t at, const void *p, uint32_t n)
{
    if ((at % 4096u) || at / 4096u >= 6u || n > 4084u) return -1;
    uint8_t *s = flash[at / 4096u]; uint32_t h[3] = {0x59474e44u,n,ab_crc32(p,n)};
    if (step()) { memset(s, 0xff, 2048); return -1; } memset(s, 0xff, 4096);
    if (step()) { memcpy(s + 12, p, n / 2u); return -1; } memcpy(s + 12, p, n);
    if (step()) { memcpy(s, h, sizeof h / 2u); return -1; } memcpy(s, h, sizeof h);
    return 0;
}
static int load(uint32_t at, void *p, uint32_t n)
{
    if ((at % 4096u) || at / 4096u >= 6u || n > 4084u) return -1;
    const uint8_t *s = flash[at / 4096u]; uint32_t h[3]; memcpy(h, s, sizeof h);
    if (h[0] != 0x59474e44u || h[1] != n || h[2] != ab_crc32(s + 12, n)) return -1;
    memcpy(p, s + 12, n); return 0;
}
static const ab_io_t io = {load,save,{0,3u*4096u},4096u,0x534d4b4cu,1u};
int main(void)
{
    uint8_t voice[128] = {0}; ab_state_t st;
    memset(flash, 0xff, sizeof flash);
    assert(!ab3_load(&io, &st, (uint8_t *)&out, (uint8_t *)&scratch, sizeof out));
    assert(lgs_library_put(&image.library, 0, voice, 0));
    lgs_library_scene_t scene = {0}; scene.layer[0].kind = LGS_REF_USER; scene.layer[0].enabled = 1; scene.layer[0].volume = 80; scene.pad_cutoff = 127;
    assert(lgs_library_save_scene(&image.library, 0, &scene, 0));
    assert(!ab3_commit(&io, &st, (uint8_t *)&image, sizeof image));
    assert(ab3_load(&io, &st, (uint8_t *)&out, (uint8_t *)&scratch, sizeof out));
    assert(out.library.voice[0].packed[10] == 0 && lgs_library_scene_ready(&out.library, 0) == 1);
    memcpy(saved, flash, sizeof saved);
    for (int i = 0; i < 9; i++) {
        memcpy(flash, saved, sizeof flash); cut = -1;
        assert(ab3_load(&io, &st, (uint8_t *)&image, (uint8_t *)&scratch, sizeof image));
        image.library.voice[0].packed[10] = 55;
        cut = i; operations = 0;
        assert(ab3_commit_stream(&io, &st, sector_scratch, sizeof sector_scratch, sizeof image, read_snapshot, &image) != 0);
        cut = -1;
        assert(ab3_load(&io, &st, (uint8_t *)&out, (uint8_t *)&scratch, sizeof out));
        assert(out.library.voice[0].packed[10] == 0 && lgs_library_scene_ready(&out.library, 0) == 1);
        ab_state_t streamed;
        assert(ab3_select_stream(&io, &streamed, sector_scratch, sizeof sector_scratch, sizeof out));
        assert(streamed.cur == st.cur && streamed.gen == st.gen);
    }
    memcpy(flash, saved, sizeof flash);
    assert(ab3_load(&io, &st, (uint8_t *)&image, (uint8_t *)&scratch, sizeof image));
    image.library.voice[0].packed[10] = 55;
    assert(!ab3_commit_stream(&io, &st, sector_scratch, sizeof sector_scratch, sizeof image, read_snapshot, &image));
    assert(ab3_load(&io, &st, (uint8_t *)&out, (uint8_t *)&scratch, sizeof out) && out.library.voice[0].packed[10] == 55);
    ab_state_t streamed;
    assert(ab3_select_stream(&io, &streamed, sector_scratch, sizeof sector_scratch, sizeof out));
    assert(streamed.cur == st.cur && streamed.gen == st.gen);
    flash[5][30] ^= 1;
    assert(ab3_load(&io, &st, (uint8_t *)&out, (uint8_t *)&scratch, sizeof out) && out.library.voice[0].packed[10] == 0);
    assert(ab3_select_stream(&io, &streamed, sector_scratch, sizeof sector_scratch, sizeof out));
    assert(streamed.cur == st.cur && streamed.gen == st.gen);
    assert(!ab3_select_stream(&io, &streamed, sector_scratch, 100u, sizeof out));
    for (int i = 0; i < 6; i++) {
        memcpy(flash, saved, sizeof flash);
        assert(ab3_load(&io, &st, (uint8_t *)&image, (uint8_t *)&scratch, sizeof image));
        image.library.voice[0].packed[10] = 55; snapshot_reads = 0; snapshot_fail_at = i;
        assert(ab3_commit_stream(&io, &st, sector_scratch, sizeof sector_scratch, sizeof image, read_snapshot, &image) != 0);
        snapshot_fail_at = -1;
        assert(ab3_load(&io, &st, (uint8_t *)&out, (uint8_t *)&scratch, sizeof out) && out.library.voice[0].packed[10] == 0);
    }
    memcpy(flash, saved, sizeof flash);
    assert(ab3_load(&io, &st, (uint8_t *)&image, (uint8_t *)&scratch, sizeof image));
    image.library.voice[0].packed[10] = 55; snapshot_reads = 0; snapshot_mutate = 1;
    assert(ab3_commit_stream(&io, &st, sector_scratch, sizeof sector_scratch, sizeof image, read_snapshot, &image) != 0);
    snapshot_mutate = 0;
    assert(ab3_load(&io, &st, (uint8_t *)&out, (uint8_t *)&scratch, sizeof out) && out.library.voice[0].packed[10] == 0);
    st.gen = UINT32_MAX; assert(ab3_commit(&io, &st, (uint8_t *)&image, sizeof image) != 0);
    printf("Library A/B: %zu-byte image, streaming read/write, nine power cuts and six read failures OK\n", sizeof image);
}
