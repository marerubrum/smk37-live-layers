/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
static uint8_t diag_active;
#define LGS_AUDIO_DIAG_ACTIVE diag_active
#define LGS_AUDIO_DIAG_USB(l,r) do { (void)(l); (void)(r); } while (0)
#define LGS_AUDIO_DIAG_MIX(l,r) do { (void)(l); (void)(r); } while (0)
#include "../firmware/src/lgs_usb_playback.h"

static void packet(lgs_usb_playback_t *p)
{
    uint8_t data[4 * 48];
    for (unsigned i=0; i<48; i++) {
        int16_t l=10000, r=-8000;
        data[4*i]=(uint8_t)l; data[4*i+1]=(uint8_t)((uint16_t)l>>8);
        data[4*i+2]=(uint8_t)r; data[4*i+3]=(uint8_t)((uint16_t)r>>8);
    }
    assert(lgs_usb_playback_push(p,data,sizeof data));
}

int main(void)
{
    lgs_usb_playback_t p={0};
    int32_t out[512];
    lgs_usb_playback_stream(&p,1);
    p.diag_min_fill=UINT32_MAX;
    for (unsigned i=0; i<8; i++) packet(&p);
    memset(out,0,sizeof out);
    lgs_usb_playback_mix(&p,out,256);
    assert(out[0]==0 && out[1]==0);
    assert(out[510]>9900 && out[511]<-7900);
    assert(p.diag_min_fill==UINT32_MAX);
    diag_active=1;
    for (unsigned i=0; i<256; i++) {out[2*i]=100; out[2*i+1]=-100;}
    lgs_usb_playback_mix(&p,out,256);
    assert(p.underruns==1 && p.diag_last_shortage>0);
    assert(p.diag_min_fill<384);
    assert(out[0]>9900 && out[1]<-7900);
    assert(out[2*87]==100 && out[2*87+1]==-100);
    assert(out[2*255]==100 && out[2*255+1]==-100);
    for (unsigned i=0; i<8; i++) packet(&p);
    memset(out,0,sizeof out);
    lgs_usb_playback_mix(&p,out,256);
    assert(out[0]==0 && out[1]==0);
    assert(out[510]>9900 && out[511]<-7900);
    assert(p.underruns==1);
    puts("USB fade on underflow and recovery, preserved mix, diagnostic guard: OK");
    return 0;
}
