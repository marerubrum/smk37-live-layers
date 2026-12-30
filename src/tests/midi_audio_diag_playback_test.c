/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include "../firmware/src/lgs_midi_audio_diag.h"
#define LGS_AUDIO_DIAG_ACTIVE lgs_midi_audio_diag_active
#define LGS_AUDIO_DIAG_USB(l,r) lgs_diag_feed(&lgs_diag_usb,(l),(r))
#define LGS_AUDIO_DIAG_MIX(l,r) lgs_diag_feed(&lgs_diag_mix,(l),(r))
#include "../firmware/src/lgs_usb_playback.h"
int main(void)
{
    static lgs_usb_playback_t a,b;
    uint8_t packet[48u*4u];
    int32_t x[88],y[88];
    lgs_usb_playback_stream(&a,1u);lgs_usb_playback_stream(&b,1u);
    for(unsigned i=0;i<48u;i++){packet[4*i]=0;packet[4*i+1]=0x40;packet[4*i+2]=0;packet[4*i+3]=0;}
    for(unsigned ms=0;ms<800u;ms++){
        lgs_midi_audio_diag_active=0u;assert(lgs_usb_playback_push(&a,packet,sizeof packet));
        lgs_midi_audio_diag_active=1u;assert(lgs_usb_playback_push(&b,packet,sizeof packet));
        for(unsigned i=0;i<88u;i++)x[i]=y[i]=0;
        lgs_midi_audio_diag_active=0u;lgs_usb_playback_mix_mode(&a,x,44u,1u);
        lgs_midi_audio_diag_active=1u;lgs_usb_playback_mix_mode(&b,y,44u,1u);
        for(unsigned i=0;i<88u;i++)assert(x[i]==y[i]);
    }
    assert(lgs_diag_usb.peak==16384u);
    assert(lgs_diag_mix.peak>=8190u && lgs_diag_mix.peak<=8194u);
    uint32_t count=lgs_diag_usb.frames, hold=lgs_diag_usb.hold, mix=lgs_diag_mix.hold;
    lgs_midi_audio_diag_active=0u;
    assert(lgs_usb_playback_push(&b,packet,sizeof packet));
    lgs_usb_playback_mix_mode(&b,y,44u,1u);
    assert(lgs_diag_usb.frames==count && lgs_diag_usb.hold==hold && lgs_diag_mix.hold==mix);
    puts("MIDI audio diagnostic: USB samples, mono mix, audio identity and inactive meters OK");
    return 0;
}
