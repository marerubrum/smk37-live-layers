/* SPDX-License-Identifier: GPL-3.0-only */
/* Host model of the MPL-2.0 Felucca reference, not a target USB driver. */
#define main felucca_reference_main
#include "../../../../ferramentas_smk/referencia-felucca-bsp/tests/uac_test.c"
#undef main
#include "../firmware/src/lgs_output_mix.h"

int main(void)
{
    static int32_t playback[2u * HALF_FRAMES];
    uint32_t t=0, acc=0, played=0, different=0;
    assert(lgs_output_from_q23(8388352)==32767);
    assert(lgs_output_from_q23(-8388608)==-32767);
    assert(lgs_output_sum(30000,lgs_output_from_q23(2560000))==32767);
    assert(lgs_output_sum(-30000,lgs_output_from_q23(-2560000))==-32767);
    usb_start(); setup(0x00,9,1,0); setup(0x01,11,1,UAC_ASO_IF); host_play_start();
    for(uint32_t ms=0;ms<2000u;ms++) {
        host_out(host_play_n(ms,0),&t); usb_poll(); usb_poll();
        for(acc+=441176u;acc>=HALF_FRAMES*10000u;acc-=HALF_FRAMES*10000u) {
            if(!uac_play_take(playback,HALF_FRAMES)) continue;
            played++;
            for(uint32_t i=0;i<HALF_FRAMES;i++) {
                int32_t l=lgs_output_from_q23(playback[2u*i]);
                int32_t r=lgs_output_from_q23(playback[2u*i+1u]);
                assert(lgs_output_sum(0,l)==l); assert(lgs_output_sum(0,r)==r);
                if(l!=r)different++;
                assert(lgs_output_sum(1000,l)>=-32767 && lgs_output_sum(1000,l)<=32767);
            }
        }
    }
    assert(played>300 && different>1000);
    /* Starvation must become silence and re-prime once host packets return. */
    for(uint32_t i=0;i<20u;i++) uac_play_take(playback,HALF_FRAMES);
    assert(!uac_play_take(playback,HALF_FRAMES));
    for(uint32_t i=0;i<2u*HALF_FRAMES;i++)assert(playback[i]==0);
    uint32_t resumed=0;
    acc=0;
    for(uint32_t ms=0;ms<400u;ms++) {
        host_out(host_play_n(ms,0),&t); usb_poll(); usb_poll();
        for(acc+=441176u;acc>=HALF_FRAMES*10000u;acc-=HALF_FRAMES*10000u)
            resumed += !!uac_play_take(playback,HALF_FRAMES);
    }
    assert(resumed>50u);
    setup(0x01,11,0,UAC_ASO_IF);
    assert(!uac_play_take(playback,HALF_FRAMES));
    for(uint32_t i=0;i<2u*HALF_FRAMES;i++)assert(playback[i]==0);
    printf("USB reference bridge: Q23/Q15, stereo, saturation, starvation, recovery and stop OK (%u + %u blocks)\n",played,resumed);
}
