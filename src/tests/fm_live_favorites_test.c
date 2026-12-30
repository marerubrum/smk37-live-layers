/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "../firmware/src/lgs_ab.h"
#include "../firmware/src/lgs_favorites.h"
int main(void)
{
    uint16_t fav[128] = {0}; fav[0]=30u; fav[127]=31u;
    uint32_t crc=ab_crc32(fav,sizeof fav);
    assert(!lgs_favorites_edit(fav,128,127,0,0,53,crc^1u));
    assert(fav[127]==31u);
    assert(lgs_favorites_edit(fav,128,127,1,0,0,crc));
    assert(fav[0]==31u && fav[127]==30u);
    crc=ab_crc32(fav,sizeof fav);
    assert(lgs_favorites_edit(fav,128,127,0,0,0x8001u,crc));
    assert(fav[127]==0x8001u);
    assert(!lgs_favorites_edit(fav,128,128,0,0,30,ab_crc32(fav,sizeof fav)));
    puts("Favorites: 128 reference slots, swap and stale CRC OK");
    return 0;
}
