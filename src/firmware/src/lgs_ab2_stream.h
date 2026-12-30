/* SPDX-License-Identifier: GPL-3.0-only */
/* Two-sector A/B with one caller buffer. Snapshot and physical addresses belong to the caller. */
#pragma once
typedef int (*ab2_snapshot_read_fn)(void *context, uint32_t offset, uint8_t *buf, uint32_t length);
static int ab2_stream_verify(const ab_io_t *io, uint32_t copy, uint8_t *buf, uint32_t capacity, uint32_t size, uint32_t *generation)
{
    uint32_t part = (size + 1u) / 2u, crc = 0xffffffffu, gen = 0, expected = 0;
    if (copy > 1u || size < 24u || (size & 3u) || part > 4084u || part > capacity || size - part < 4u || size - part > part) return 0;
    for (uint32_t i = 0; i < 2u; i++) {
        uint32_t length = i ? size - part : part;
        if (io->load(io->at[copy] + i * io->step, buf, length)) return 0;
        if (!i) { if (ab_word(buf, 0) != io->magic || ab_word(buf, 1) != io->ver) return 0; gen = ab_word(buf, AB_GEN_OFF / 4u); }
        uint32_t data_len = i ? length - 4u : length;
        if (i) memcpy(&expected, buf + data_len, 4u);
        for (uint32_t j = 0; j < data_len; j++) {
            crc ^= buf[j]; for (uint32_t bit = 0; bit < 8u; bit++) crc = crc & 1u ? (crc >> 1) ^ 0xedb88320u : crc >> 1;
        }
    }
    if (~crc != expected) return 0;
    *generation = gen; return 1;
}
static int ab2_stream_select(const ab_io_t *io, ab_state_t *st, uint8_t *buf, uint32_t capacity, uint32_t size)
{
    st->cur = -1; st->gen = 0;
    for (uint32_t c = 0; c < 2u; c++) {
        uint32_t gen;
        if (ab2_stream_verify(io, c, buf, capacity, size, &gen) && (st->cur < 0 || gen > st->gen)) { st->cur = (int8_t)c; st->gen = gen; }
    }
    return st->cur >= 0;
}
/* Snapshot must remain immutable across both passes; previous copy must remain readable. */
static int ab2_stream_commit(const ab_io_t *io, ab_state_t *st, uint8_t *buf, uint32_t capacity, uint32_t size,
                             ab2_snapshot_read_fn read_snapshot, void *context)
{
    uint32_t part = (size + 1u) / 2u, crc = 0xffffffffu;
    if (!read_snapshot || size < 24u || (size & 3u) || part > 4084u || part > capacity ||
        size - part < 4u || size - part > part || st->gen == UINT32_MAX) return -1;
    uint32_t gen = st->gen + 1u, copy = st->cur == 0 ? 1u : 0u;
    for (uint32_t pass = 0; pass < 2u; pass++) for (uint32_t i = 0; i < 2u; i++) {
        uint32_t length = i ? size - part : part;
        if (read_snapshot(context, i * part, buf, length)) return -1;
        if (!i) { memcpy(buf, &io->magic, 4u); memcpy(buf + 4u, &io->ver, 4u); memcpy(buf + AB_GEN_OFF, &gen, 4u); }
        if (!pass) {
            uint32_t data_len = i ? length - 4u : length;
            for (uint32_t j = 0; j < data_len; j++) {
                crc ^= buf[j]; for (uint32_t bit = 0; bit < 8u; bit++) crc = crc & 1u ? (crc >> 1) ^ 0xedb88320u : crc >> 1;
            }
        } else {
            if (i) { uint32_t final_crc = ~crc; memcpy(buf + length - 4u, &final_crc, 4u); }
            if (io->save(io->at[copy] + i * io->step, buf, length)) return -1;
        }
    }
    uint32_t verified_gen;
    if (!ab2_stream_verify(io, copy, buf, capacity, size, &verified_gen) || verified_gen != gen) return -1;
    st->gen = gen; st->cur = (int8_t)copy; return 0;
}
