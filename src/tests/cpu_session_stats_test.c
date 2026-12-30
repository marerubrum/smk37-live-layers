/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include "../firmware/src/lgs_cpu_session.h"

int main(void)
{
    lgs_cpu_stats.group = 3;
    lgs_cpu_sample(100, 1000, 20, 10, 0, 5, 0);
    lgs_cpu_sample(900, 1000, 40, 4, 4, 6, 1);
    lgs_cpu_sample(1000, 1000, 30, 0, 0, 2, 0);
    assert(lgs_cpu_stats.blocks == 3 && lgs_cpu_stats.sum_us == 2000);
    assert(lgs_cpu_stats.peak_us == 1000 && lgs_cpu_stats.over80 == 2);
    assert(lgs_cpu_stats.over90 == 2 && lgs_cpu_stats.over100 == 1);
    assert(lgs_cpu_stats.group_samples == 3 && lgs_cpu_stats.group_sum_us == 90 && lgs_cpu_stats.group_peak_us == 40);
    assert(lgs_cpu_stats.max_voices == 10 && lgs_cpu_stats.max_release == 4);
    assert(lgs_cpu_stats.active_blocks == 2 && lgs_cpu_stats.release_blocks == 1 && lgs_cpu_stats.clearing_blocks == 1);
    assert(lgs_cpu_stats.fx_blocks[0] == 1 && lgs_cpu_stats.fx_blocks[1] == 2 && lgs_cpu_stats.fx_blocks[2] == 2);
    assert(lgs_cpu_add(0x0ffffffeu, 9) == 0x0fffffffu);
    return 0;
}
