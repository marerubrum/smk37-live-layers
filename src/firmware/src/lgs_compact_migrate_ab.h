/* SPDX-License-Identifier: GPL-3.0-only */
/* Migrate only when both legacy copies are valid; overwrite the older copy, never the newest. */
#pragma once
/* The caller validates and freezes the converted snapshot, and must preserve a separate backup. */
static int lgs_compact_migrate_ab(const ab_io_t *legacy, const ab_io_t *current, uint32_t legacy_size,
                                  uint8_t *buf, uint32_t capacity, ab2_snapshot_read_fn snapshot, void *context)
{
    if (!legacy || !current || !buf || !snapshot || legacy->at[0] != current->at[0] || legacy->at[1] != current->at[1] ||
        legacy->step != 4096u || current->step != 4096u || (legacy->at[0] & 4095u) || (legacy->at[1] & 4095u)) return -1;
    uint32_t distance = legacy->at[0] > legacy->at[1] ? legacy->at[0] - legacy->at[1] : legacy->at[1] - legacy->at[0];
    if (distance < 8192u || legacy->at[0] > UINT32_MAX - 4096u || legacy->at[1] > UINT32_MAX - 4096u) return -1;
    ab_state_t existing;
    if (ab2_stream_select(current, &existing, buf, capacity, LGS_COMPACT_SIZE)) return -1;
    uint32_t generation0, generation1;
    if (!ab2_stream_verify(legacy, 0u, buf, capacity, legacy_size, &generation0) ||
        !ab2_stream_verify(legacy, 1u, buf, capacity, legacy_size, &generation1)) return -1;
    if (generation0 == generation1) return -1;
    ab_state_t target = {0u, generation1 > generation0 ? 1 : 0};
    return ab2_stream_commit(current, &target, buf, capacity, LGS_COMPACT_SIZE, snapshot, context);
}
