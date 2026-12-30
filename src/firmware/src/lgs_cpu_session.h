/* SPDX-License-Identifier: GPL-3.0-only */
/* Optional audio-deadline profiling. All writes happen on the audio core. */
typedef struct {
    uint32_t blocks, sum_us, peak_us, over80, over90, over100;
    uint32_t group_sum_us, group_peak_us, group_samples;
    uint32_t active_blocks, release_blocks, fx_blocks[4], clearing_blocks;
    uint32_t worker_jobs, fallbacks;
    uint32_t worker_peak_us, wait_peak_us;
    uint32_t irq_blocks, irq_sum_us, irq_peak_us, irq_over100;
    uint8_t group, fx_state, max_voices, max_release;
} lgs_cpu_stats_t;

static volatile uint8_t lgs_cpu_active, lgs_cpu_group;
static lgs_cpu_stats_t lgs_cpu_stats;
static uint32_t lgs_cpu_started_ms;
static uint32_t lgs_cpu_group_ticks;
static uint8_t lgs_cpu_fx_state;

static uint32_t lgs_cpu_add(uint32_t a, uint32_t b)
{
    return a > 0x0fffffffu - b ? 0x0fffffffu : a + b;
}

static void lgs_cpu_sample(uint32_t us, uint32_t budget, uint32_t group_us,
                           uint32_t voices, uint32_t release, uint8_t fx, uint8_t clearing)
{
    lgs_cpu_stats_t *s = &lgs_cpu_stats;
    s->blocks = lgs_cpu_add(s->blocks, 1u); s->sum_us = lgs_cpu_add(s->sum_us, us);
    if (us > s->peak_us) s->peak_us = us;
    if (us * 100u >= budget * 80u) s->over80 = lgs_cpu_add(s->over80, 1u);
    if (us * 100u >= budget * 90u) s->over90 = lgs_cpu_add(s->over90, 1u);
    if (us >= budget) s->over100 = lgs_cpu_add(s->over100, 1u);
    if (s->group) {
        s->group_samples = lgs_cpu_add(s->group_samples, 1u);
        s->group_sum_us = lgs_cpu_add(s->group_sum_us, group_us);
        if (group_us > s->group_peak_us) s->group_peak_us = group_us;
    }
    if (voices) s->active_blocks = lgs_cpu_add(s->active_blocks, 1u);
    if (release) s->release_blocks = lgs_cpu_add(s->release_blocks, 1u);
    if (voices > s->max_voices) s->max_voices = (uint8_t)voices;
    if (release > s->max_release) s->max_release = (uint8_t)release;
    s->fx_state = fx;
    for (uint32_t i = 0; i < 4u; i++) if (fx & (1u << i)) s->fx_blocks[i] = lgs_cpu_add(s->fx_blocks[i], 1u);
    if (clearing) s->clearing_blocks = lgs_cpu_add(s->clearing_blocks, 1u);
}
