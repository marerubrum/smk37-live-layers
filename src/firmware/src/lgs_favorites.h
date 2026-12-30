/* SPDX-License-Identifier: GPL-3.0-only */
#pragma once
static int lgs_favorites_edit(uint16_t *items, uint32_t count, uint32_t slot, uint32_t op, uint32_t other, uint32_t patch, uint32_t expected)
{
    if (!items || slot >= count || op > 1u || other >= count || patch > 65535u || expected != ab_crc32(items, count * sizeof *items)) return 0;
    if (op) { uint16_t value = items[slot]; items[slot] = items[other]; items[other] = value; }
    else items[slot] = (uint16_t)patch;
    return 1;
}
