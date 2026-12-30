/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#define LGS_NFAV 128u
#define LGS_NPERF 16u
#define LF_MOD_SHIFT 2u
#define LF_OCT_SHIFT 5u
#define MOD_N 6u
#define LGS_NFX 11u
#define P_CHO_RATE 0u
#define M_PERF 1u
#define OV_NONE 0u
#define COL_GRN 0u
typedef struct { uint16_t patch; uint8_t tw[4],snd[4]; } sound_t;
typedef struct { sound_t s; uint8_t origin,lo,hi,vol,flags,enabled; int8_t pan; int16_t cents; uint8_t cutoff; } lgline_t;
typedef struct { lgline_t line[3]; } perf_t;
typedef struct { uint32_t revision; } lgs_library_voice_t;
typedef struct { uint8_t fx[11], reserved; uint16_t master; uint32_t voice_revision[3]; uint8_t bpm, drive_type, drive_amount, drive_tone; } lgs_preset_extra_t;
static struct { perf_t perf[16]; lgs_preset_extra_t preset_extra[16]; } db;
static struct { uint8_t max; } PDEF[11]={{127},{127},{127},{6},{127},{127},{127},{127},{127},{127},{127}};
static unsigned mode=M_PERF, ov=OV_NONE, smk_controller_active; static struct { unsigned notes,keys; } fm1_in;
static int engine_quiet(void) { return 1; }
static void preset_apply(const perf_t *p,const lgs_preset_extra_t *e,int slot) {(void)p;(void)e;(void)slot;}
static void say(const char *s,unsigned c,unsigned t) {(void)s;(void)c;(void)t;}
static uint32_t fm1_ms, voice_revision=5u;
static uint8_t lgs_store_valid=1, save_pending, ui_dirty;
static int commit_result=1, last_ack=-1;
static uint8_t reply_wire[107];
static int pat_by_id(uint32_t id) { return id == 30u || id == 31u; }
static int lgs_user_patch_slot(uint32_t id,uint32_t *slot) { if(id<0x8000u||id>=0x8030u)return 0; if(slot)*slot=id-0x8000u; return 1; }
static int lgs_user_bank_voice(uint32_t slot,lgs_library_voice_t *v) { if(slot!=2u)return 0; v->revision=voice_revision;return 1; }
static int perf_filled(const perf_t *p) { for(unsigned i=0;i<3;i++)if(p->line[i].s.patch)return 1;return 0; }
static uint32_t ab_crc32(const void *data,uint32_t n) { const uint8_t *b=data;uint32_t c=0xffffffffu;while(n--){c^=*b++;for(int i=0;i<8;i++)c=(c>>1)^(0xedb88320u&-(c&1u));}return ~c; }
static uint16_t lgs_voice_transfer_crc16(const uint8_t *b,uint32_t n) { uint32_t c=0;while(n--){c^=(uint32_t)*b++<<8;for(int i=0;i<8;i++)c=(c&0x8000u)?((c<<1)^0x1021u)&0xffffu:(c<<1)&0xffffu;}return (uint16_t)c; }
static void lgs_voice_transfer_u32_7(uint8_t *out,uint32_t n) { for(unsigned i=0;i<5;i++)out[i]=(n>>(7*i))&127u; }
static uint32_t ota_pack7(const uint8_t *in,uint32_t n,uint8_t *out) { uint32_t acc=0,bits=0,k=0;while(n--){acc|=(uint32_t)*in++<<bits;bits+=8;while(bits>=7){out[k++]=acc&127;acc>>=7;bits-=7;}}if(bits)out[k++]=acc&127;return k; }
static uint32_t lgs_scene_unpack7(const uint8_t *in,uint32_t n,uint8_t *out,uint32_t cap) { uint32_t acc=0,bits=0,k=0;while(n--){acc|=(uint32_t)*in++<<bits;bits+=7;if(bits>=8){if(k>=cap)return 0;out[k++]=acc&255;acc>>=8;bits-=8;}}return bits&&acc?0:k; }
static int ota_send_msg(uint32_t cmd,const uint8_t *b,uint32_t n) { if(cmd==0x61u){unsigned off=b[2]|b[3]<<7;assert(n==5u+b[4]);memcpy(reply_wire+off,b+5,b[4]);}return 0; }
static int lgs_midi_profile_ack(uint32_t cmd,uint32_t tx,uint32_t status) { (void)cmd;(void)tx;last_ack=(int)status;return 1; }
static int lgs_store_commit(void) { return commit_result; }
#include "../firmware/src/lgs_panel_performance.h"
#include "../firmware/src/lgs_panel_transfer.h"
static void begin_record(uint8_t tx,uint8_t slot,const perf_t *src,uint32_t expected,uint32_t rev) {
    uint8_t record[89],packed[102],begin[25]={0},data[31],finish[2]={tx,slot};
    lgs_preset_extra_t extra={0}; extra.bpm=175; extra.drive_type=3; extra.drive_amount=100; extra.drive_tone=127; extra.reserved=9; extra.voice_revision[0]=rev; lgs_preset_encode(src,&extra,record);assert(ota_pack7(record,89,packed)==102);
    begin[0]=tx;begin[1]=slot;lgs_voice_transfer_u32_7(begin+2,expected);
    uint16_t crc=lgs_voice_transfer_crc16(packed,102);begin[7]=crc&127;begin[8]=(crc>>7)&127;begin[9]=crc>>14;
    lgs_voice_transfer_u32_7(begin+10,rev);
    lgs_panel_config_frame(0x62,begin,25);assert(last_ack==0);
    for(unsigned off=0;off<102;off+=27){unsigned n=102-off;if(n>27)n=27;data[0]=tx;data[1]=off&127;data[2]=off>>7;data[3]=n;memcpy(data+4,packed+off,n);lgs_panel_config_frame(0x63,data,n+4);assert(last_ack==0);}
    lgs_panel_config_frame(0x64,finish,2);
}
int main(void) {
    perf_t source={0};source.line[0].s.patch=30;source.line[0].hi=10;source.line[0].vol=127;source.line[0].enabled=1;source.line[0].cents=-100;source.line[0].cutoff=42;
    db.perf[4].line[0].s.patch=31; uint8_t read[2]={1,4};
    save_pending=1;lgs_panel_config_frame(0x60,read,2);assert(last_ack==3);save_pending=0;
    lgs_panel_config_frame(0x60,read,2);assert(last_ack==0);
    uint8_t decoded[89];assert(lgs_scene_unpack7(reply_wire+5,102,decoded,89)==89);uint8_t expected[89];lgs_preset_encode(&db.perf[4],&db.preset_extra[4],expected);assert(!memcmp(decoded,expected,89));
    uint32_t crc=lgs_panel_slot_crc(4);begin_record(2,4,&source,crc,0);assert(last_ack==0);
    uint8_t commit[3]={2,4,0};lgs_panel_config_frame(0x65,commit,3);assert(last_ack==2);assert(db.perf[4].line[0].s.patch==31);
    commit[2]=1;commit_result=0;lgs_panel_config_frame(0x65,commit,3);assert(last_ack==3);assert(db.perf[4].line[0].s.patch==31);
    commit_result=1;lgs_panel_config_frame(0x65,commit,3);assert(last_ack==0);assert(db.perf[4].line[0].s.patch==30);assert(db.perf[4].line[0].cents==-100);
    assert(db.preset_extra[4].bpm==175 && db.preset_extra[4].drive_type==3 && db.preset_extra[4].drive_amount==100 && db.preset_extra[4].drive_tone==127 && db.preset_extra[4].reserved==9);
    crc=lgs_panel_slot_crc(4);begin_record(3,4,&source,crc,0);assert(last_ack==0);db.perf[4].line[0].vol=40;commit[0]=3;lgs_panel_config_frame(0x65,commit,3);assert(last_ack==2);assert(db.perf[4].line[0].vol==40);
    source.line[0].s.patch=0x8002;crc=lgs_panel_slot_crc(4);begin_record(4,4,&source,crc,5);assert(last_ack==0);voice_revision=6;commit[0]=4;lgs_panel_config_frame(0x65,commit,3);assert(last_ack==2);assert(db.perf[4].line[0].s.patch==30);
    lgs_store_valid=0;lgs_panel_config_frame(0x60,read,2);assert(last_ack==7);commit[0]=4;lgs_panel_config_frame(0x65,commit,3);assert(last_ack==7);
    puts("Panel transfer: CRC, conflicts, rollback, DX7 revisions and invalid store OK");return 0;
}
