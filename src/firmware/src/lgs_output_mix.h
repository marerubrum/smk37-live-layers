/* SPDX-License-Identifier: GPL-3.0-only */
/* Final Q15 output sum. Playback is mixed after the synth effects. */
#pragma once
static inline int32_t lgs_output_sum(int32_t synth, int32_t playback)
{
    int64_t sum = (int64_t)synth + playback;
    return sum > 32767 ? 32767 : sum < -32767 ? -32767 : (int32_t)sum;
}
/* The reference USB playback produces signed 24-bit samples in int32_t. */
static inline int32_t lgs_output_from_q23(int32_t sample)
{
    int32_t q15 = sample / 256;
    return q15 > 32767 ? 32767 : q15 < -32767 ? -32767 : q15;
}
