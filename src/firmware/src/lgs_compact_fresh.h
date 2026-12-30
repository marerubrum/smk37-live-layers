/* SPDX-License-Identifier: GPL-3.0-only */
/* Explicit fresh-start operation. The caller supplies addresses, verified policy and an immutable snapshot. */
#pragma once
static int lgs_compact_fresh(const ab_io_t *io, uint8_t *buf, uint32_t capacity,
                             ab2_snapshot_read_fn snapshot, void *context)
{
    if (!io || !io->load || !io->save || !buf || !snapshot || io->magic != LGS_COMPACT_MAGIC || io->ver != LGS_COMPACT_VERSION ||
        io->step != 4096u || (io->at[0] & 4095u) || (io->at[1] & 4095u)) return -1;
    uint32_t distance = io->at[0] > io->at[1] ? io->at[0] - io->at[1] : io->at[1] - io->at[0];
    if (distance < 8192u || io->at[0] > UINT32_MAX - 4096u || io->at[1] > UINT32_MAX - 4096u) return -1;
    ab_state_t existing;
    if (ab2_stream_select(io, &existing, buf, capacity, LGS_COMPACT_SIZE)) return -1;
    ab_state_t fresh = {0u, -1};
    return ab2_stream_commit(io, &fresh, buf, capacity, LGS_COMPACT_SIZE, snapshot, context);
}
