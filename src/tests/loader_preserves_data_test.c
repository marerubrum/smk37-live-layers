/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#define BOARD_SMK37 1
#define OBV_VOICE_HW 1
#define OBV_DATA_FAMILY "LIVEGMZ"
#define FLASH_SIZE 0x100000u
static uint8_t flash[FLASH_SIZE], image[0x9d000u], expected[0x46000u];
static uint32_t writes_in_bank;
static void ota_jl_enc(uint8_t *p,uint32_t n) { (void)p; (void)n; }
static uint32_t ota_crc16(const uint8_t *p,uint32_t n,uint32_t c) { (void)p;(void)n;(void)c;return 0; }
static uint32_t ota_rd16(const uint8_t *p) { return p[0] | (uint32_t)p[1]<<8; }
static uint32_t ota_rd32(const uint8_t *p) { return ota_rd16(p) | ota_rd16(p+2)<<16; }
static int ota_memeq(const uint8_t *a,const uint8_t *b,uint32_t n) { return !memcmp(a,b,n); }
static int ota_ufw(uint8_t *h,uint32_t *a,uint32_t *b,uint32_t *c,uint32_t *d,uint32_t *e)
{ (void)h;*a=1u;*b=sizeof image;*c=*d=*e=0u;return 0; }
static int ota_read(uint32_t off,void *p,uint32_t n)
{ if(off==0xf0000000u){memset(p,0,n);return 0;} if(!off || off-1u>sizeof image || n>sizeof image-(off-1u))return -1;memcpy(p,image+off-1u,n);return 0; }
static int ldr_fread(uint32_t off,void *p,uint32_t n)
{ if(off>sizeof flash || n>sizeof flash-off)return -1;memcpy(p,flash+off,n);return 0; }
static int ldr_erase(uint32_t off)
{ if(off>=0x57000u && off<0x9d000u)writes_in_bank++;if(off>sizeof flash-4096u)return -1;memset(flash+off,0xff,4096);return 0; }
static int ldr_prog(uint32_t off,const void *p,uint32_t n)
{ if(off>=0x57000u && off<0x9d000u)writes_in_bank++;if(off>sizeof flash || n>sizeof flash-off)return -1;memcpy(flash+off,p,n);return 0; }
static void ldr_record_clear(void) {}
static int ldr_flash_known(void) { return 1; }
static void ldr_progress(uint32_t done,uint32_t total) { (void)done;(void)total; }
#include "../firmware/loader/ldr_core.c"
int main(void)
{
    memset(flash,0xff,sizeof flash);memset(image,0xff,sizeof image);
    memset(flash+32u,0,32u);flash[36]=0;flash[37]=0x10;
    memcpy(flash+48u,"isd_config.ini",15u);memset(flash+0x1000u,0,34u);
    memcpy(flash+0x57000u,"SMK37DATALIVEGMZ",16u);
    for(uint32_t i=16u;i<sizeof expected;i++)flash[0x57000u+i]=(uint8_t)(i*17u+9u);
    memcpy(expected,flash+0x57000u,sizeof expected);
    memset(image+0x4000u,0,32u);ldr_sfc(image+0x4000u,32u,0u,0xffffu);
    assert(ldr_pass()==0);
    assert(!writes_in_bank);
    assert(!memcmp(expected,flash+0x57000u,sizeof expected));
    puts("Update loader: existing LIVEGMZ data bank preserved byte-for-byte");
    return 0;
}
