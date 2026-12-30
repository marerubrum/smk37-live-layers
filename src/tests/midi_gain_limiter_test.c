/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdio.h>
#include "../firmware/src/lgs_midi_gain.h"
int main(void)
{
    lgs_midi_gain_t s; int32_t l,r;
    lgs_midi_gain_reset(&s);
    l=1000;r=-500;lgs_midi_gain_frame(&s,&l,&r,4096,0);
    assert(l>0 && r<0);
    for(unsigned i=0;i<1000;i++){l=1000;r=-500;lgs_midi_gain_frame(&s,&l,&r,4096,0);}
    assert(l>=1994 && l<=1996 && r>=-999 && r<=-997 && !s.limiting);
    for(unsigned i=0;i<1000;i++){l=1000;r=1000;lgs_midi_gain_frame(&s,&l,&r,4096,1);}
    assert(l>=2817 && l<=2819 && l==r && !s.limiting);
    for(unsigned i=0;i<5000;i++){
        l=(i&1)?32767:-32767;r=l/2;
        lgs_midi_gain_frame(&s,&l,&r,4096,1);
        assert(l<=LGS_MIDI_LIMIT && l>=-LGS_MIDI_LIMIT);
        assert(r<=LGS_MIDI_LIMIT && r>=-LGS_MIDI_LIMIT);
    }
    assert(s.limiting);
    for(unsigned i=0;i<40000;i++){l=100;r=100;lgs_midi_gain_frame(&s,&l,&r,4096,0);}
    assert(s.envelope_q15==32768 && !s.limiting);
    lgs_midi_gain_reset(&s);assert(s.envelope_q15==32768 && s.boost_q12==4096);
    puts("MIDI gain and limiter: gain, mono, immediate protection, release and reset OK");
    return 0;
}
