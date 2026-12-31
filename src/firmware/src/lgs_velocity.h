/* SPDX-License-Identifier: GPL-3.0-only */
#pragma once

/* Keep the stored IDs: balanced remains the default, old linear becomes hard,
   and old boost becomes fixed. The display order is handled separately. */
enum { LGS_VEL_BALANCED, LGS_VEL_SOFT, LGS_VEL_HARD, LGS_VEL_FIXED, LGS_VEL_N };
static uint8_t lgs_key_velocity_curve = LGS_VEL_BALANCED;
static uint8_t lgs_pad_velocity_curve = LGS_VEL_BALANCED;

static void lgs_velocity_curves_set(uint32_t key_curve, uint32_t pad_curve)
{
    lgs_key_velocity_curve = (uint8_t)(key_curve < LGS_VEL_N ? key_curve : LGS_VEL_BALANCED);
    lgs_pad_velocity_curve = (uint8_t)(pad_curve < LGS_VEL_N ? pad_curve : LGS_VEL_BALANCED);
}

/* Zero remains note-off; the dynamic range starts at 25. Percentages apply to
   the range above the floor, so even the lightest note stays at 25. */
static uint32_t lgs_velocity_apply_curve(uint32_t velocity, uint32_t curve)
{
    if (!velocity) return 0;
    if (velocity > 127u) velocity = 127u;
    if (curve == LGS_VEL_FIXED) return 110u;
    uint32_t raw = velocity;
    if (velocity > 48u)
        raw -= (velocity - 48u) * (127u - velocity) * 32u / 7900u;
    uint32_t range = (raw - 1u) * 102u / 126u;
    range = (range * 105u + 50u) / 100u;
    if (range > 102u) range = 102u;
    if (curve == LGS_VEL_HARD) {
        uint32_t linear = (velocity - 1u) * 102u / 126u;
        /* More resistant through the middle; preserve both endpoints. */
        range -= range * (102u - range) / 255u;
        if (linear < range) range = linear;
    }
    if (curve == LGS_VEL_SOFT) range = (range * 125u + 50u) / 100u;
    return range >= 102u ? 127u : 25u + range;
}

static uint32_t lgs_velocity_key_apply(uint32_t velocity)
{ return lgs_velocity_apply_curve(velocity, lgs_key_velocity_curve); }
static uint32_t lgs_velocity_pad_apply(uint32_t velocity)
{ return lgs_velocity_apply_curve(velocity, lgs_pad_velocity_curve); }
static uint32_t lgs_velocity_apply(uint32_t velocity)
{ return lgs_velocity_key_apply(velocity); }

/* HARD, BALANCED, SOFT, FIXED while retaining the on-disk IDs above. */
static uint8_t lgs_velocity_step(uint8_t curve, int32_t delta)
{
    static const uint8_t order[LGS_VEL_N] = { LGS_VEL_HARD, LGS_VEL_BALANCED, LGS_VEL_SOFT, LGS_VEL_FIXED };
    uint32_t pos = 0;
    for (uint32_t i = 0; i < LGS_VEL_N; i++) if (order[i] == curve) { pos = i; break; }
    int32_t next = ((int32_t)pos + delta) % LGS_VEL_N;
    if (next < 0) next += LGS_VEL_N;
    return order[next];
}
