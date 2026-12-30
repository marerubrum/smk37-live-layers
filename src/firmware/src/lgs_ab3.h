/* SPDX-License-Identifier: GPL-3.0-only */
/* Three-chunk A/B logic. Addresses and physical writes are supplied by the caller. */
#pragma once
/* Verify one copy with a single sector-sized caller buffer. */
static int ab3_verify_stream(const ab_io_t *io, uint32_t copy, uint8_t *buf, uint32_t capacity, uint32_t size, uint32_t *generation)
{
    uint32_t part = (size + 2u) / 3u, crc = 0xffffffffu, gen = 0, expected = 0;
    if (copy > 1u || size < 16u || (size & 3u) || part < 12u || part > 4084u || part > capacity ||
        size - 2u * part < 4u || size - 2u * part > part) return 0;
    for (uint32_t i = 0; i < 3u; i++) {
        uint32_t length = i == 2u ? size - 2u * part : part;
        if (io->load(io->at[copy] + i * io->step, buf, length)) return 0;
        if (!i) {
            if (ab_word(buf, 0) != io->magic || ab_word(buf, 1) != io->ver) return 0;
            gen = ab_word(buf, AB_GEN_OFF / 4u);
        }
        uint32_t data_len = i == 2u ? length - 4u : length;
        if (i == 2u) memcpy(&expected, buf + data_len, 4u);
        for (uint32_t j = 0; j < data_len; j++) {
            crc ^= buf[j];
            for (uint32_t bit = 0; bit < 8u; bit++) crc = crc & 1u ? (crc >> 1) ^ 0xedb88320u : crc >> 1;
        }
    }
    if (~crc != expected) return 0;
    *generation = gen; return 1;
}
static int ab3_select_stream(const ab_io_t *io, ab_state_t *st, uint8_t *buf, uint32_t capacity, uint32_t size)
{
    st->cur = -1; st->gen = 0;
    for (uint32_t c = 0; c < 2u; c++) {
        uint32_t gen;
        if (ab3_verify_stream(io, c, buf, capacity, size, &gen) && (st->cur < 0 || gen > st->gen)) {
            st->cur = (int8_t)c; st->gen = gen;
        }
    }
    return st->cur >= 0;
}
typedef int (*ab3_snapshot_read_fn)(void *context, uint32_t offset, uint8_t *buf, uint32_t length);
/* The caller must keep the snapshot stable across both passes and retain the old copy until commit succeeds. */
static int ab3_commit_stream(const ab_io_t *io, ab_state_t *st, uint8_t *buf, uint32_t capacity, uint32_t size,
                             ab3_snapshot_read_fn read_snapshot, void *context)
{
    uint32_t part = (size + 2u) / 3u, crc = 0xffffffffu;
    if (!read_snapshot || size < 16u || (size & 3u) || part < 12u || part > 4084u || part > capacity ||
        size - 2u * part < 4u || size - 2u * part > part || st->gen == UINT32_MAX) return -1;
    uint32_t gen = st->gen + 1u, copy = st->cur == 0 ? 1u : 0u;
    for (uint32_t pass = 0; pass < 2u; pass++) {
        for (uint32_t i = 0; i < 3u; i++) {
            uint32_t length = i == 2u ? size - 2u * part : part;
            if (read_snapshot(context, i * part, buf, length)) return -1;
            if (!i) { memcpy(buf, &io->magic, 4u); memcpy(buf + 4u, &io->ver, 4u); memcpy(buf + AB_GEN_OFF, &gen, 4u); }
            if (!pass) {
                uint32_t data_len = i == 2u ? length - 4u : length;
                for (uint32_t j = 0; j < data_len; j++) {
                    crc ^= buf[j];
                    for (uint32_t bit = 0; bit < 8u; bit++) crc = crc & 1u ? (crc >> 1) ^ 0xedb88320u : crc >> 1;
                }
            } else {
                if (i == 2u) { uint32_t final_crc = ~crc; memcpy(buf + length - 4u, &final_crc, 4u); }
                if (io->save(io->at[copy] + i * io->step, buf, length)) return -1;
            }
        }
    }
    uint32_t verified_gen;
    if (!ab3_verify_stream(io, copy, buf, capacity, size, &verified_gen) || verified_gen != gen) return -1;
    st->gen = gen; st->cur = (int8_t)copy; return 0;
}
static int ab3_read_copy(const ab_io_t *io, uint32_t copy, uint8_t *buf, uint32_t size)
{
    uint32_t part = (size + 2u) / 3u;
    if (size < 16u || (size & 3u) || part > 4084u || size - 2u * part > 4084u) return -1;
    for (uint32_t i = 0; i < 3u; i++) {
        uint32_t length = i == 2u ? size - 2u * part : part;
        if (io->load(io->at[copy] + i * io->step, buf + i * part, length)) return -1;
    }
    return ab_image_ok(io, buf, size) ? 0 : -1;
}
static int ab3_load(const ab_io_t *io, ab_state_t *st, uint8_t *image, uint8_t *scratch, uint32_t size)
{
    st->cur = -1; st->gen = 0;
    for (uint32_t c = 0; c < 2u; c++) if (!ab3_read_copy(io, c, scratch, size)) {
        uint32_t gen = ab_word(scratch, AB_GEN_OFF / 4u);
        if (st->cur < 0 || gen > st->gen) { memcpy(image, scratch, size); st->gen = gen; st->cur = (int8_t)c; }
    }
    return st->cur >= 0;
}
static int ab3_commit(const ab_io_t *io, ab_state_t *st, uint8_t *image, uint32_t size)
{
    uint32_t part = (size + 2u) / 3u, copy = st->cur == 0 ? 1u : 0u;
    if (size < 16u || (size & 3u) || part > 4084u || size - 2u * part > 4084u || st->gen == UINT32_MAX) return -1;
    uint32_t gen = st->gen + 1u;
    ab_seal(io, image, size, gen);
    for (uint32_t i = 0; i < 3u; i++) {
        uint32_t length = i == 2u ? size - 2u * part : part;
        if (io->save(io->at[copy] + i * io->step, image + i * part, length)) return -1;
    }
    st->gen = gen; st->cur = (int8_t)copy;
    return 0;
}
