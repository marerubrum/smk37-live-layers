/* SPDX-License-Identifier: GPL-3.0-only */
#pragma once

enum { LGS_VEL_BALANCED, LGS_VEL_SOFT, LGS_VEL_RAW, LGS_VEL_BOOST, LGS_VEL_N };
static uint8_t lgs_key_velocity_curve = LGS_VEL_BALANCED;
static uint8_t lgs_pad_velocity_curve = LGS_VEL_BALANCED;

static void lgs_velocity_curves_set(uint32_t key_curve, uint32_t pad_curve)
{
    lgs_key_velocity_curve = (uint8_t)(key_curve < LGS_VEL_N ? key_curve : LGS_VEL_BALANCED);
    lgs_pad_velocity_curve = (uint8_t)(pad_curve < LGS_VEL_N ? pad_curve : LGS_VEL_BALANCED);
}

static uint32_t lgs_velocity_curve_unscaled(uint32_t velocity, uint32_t curve)
{
    uint32_t q, delta;
    if (!velocity) return 0;
    if (velocity > 127u) velocity = 127u;
    if (curve == LGS_VEL_RAW || curve >= LGS_VEL_N) return velocity;
    if (curve == LGS_VEL_SOFT) {
        q = 127u - velocity;
        return 127u - q * q / 127u;
    }
    if (curve == LGS_VEL_BOOST) {
        if (velocity <= 32u) return velocity;
        q = velocity - 32u;
        delta = q * (127u - velocity) / 380u;
        return velocity + delta;
    }
    if (velocity <= 48u) return velocity;
    q = velocity - 48u;
    delta = q * (79u - q) * 32u / 7900u;
    return velocity - delta;
}

/* Preserve note-off zero; map curve outputs 1..127 proportionally to 22..127. */
static uint32_t lgs_velocity_apply_curve(uint32_t velocity, uint32_t curve)
{
    uint32_t value = lgs_velocity_curve_unscaled(velocity, curve);
    return value ? 22u + (value - 1u) * 105u / 126u : 0u;
}

static uint32_t lgs_velocity_key_apply(uint32_t velocity)
{ return lgs_velocity_apply_curve(velocity, lgs_key_velocity_curve); }
static uint32_t lgs_velocity_pad_apply(uint32_t velocity)
{ return lgs_velocity_apply_curve(velocity, lgs_pad_velocity_curve); }
static uint32_t lgs_velocity_apply(uint32_t velocity)
{ return lgs_velocity_key_apply(velocity); }
