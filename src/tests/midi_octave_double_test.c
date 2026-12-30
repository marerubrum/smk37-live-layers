#include <stdint.h>
#include <assert.h>
#include <stdio.h>
static uint32_t lgs_velocity_key_apply(uint32_t v) { return v; }
static uint32_t lgs_velocity_pad_apply(uint32_t v) { return v; }
#include "../firmware/src/lgs_controller.h"
static uint32_t msg(uint32_t s, uint32_t a, uint32_t b) { return s | a << 8 | b << 16; }
int main(void) {
 lgs_controller_t c = {0}; lgs_ctl_transport(&c,1); lgs_ctl_mode(&c,1);
 lgs_ctl_octave_double_set(&c,1); lgs_ctl_key(&c,12,90);
 assert(lgs_ctl_next(&c)==msg(0x90,60,90)); assert(lgs_ctl_next(&c)==msg(0x90,48,90));
 lgs_ctl_key(&c,0,80); assert(lgs_ctl_next(&c)==msg(0x90,36,80)); assert(!lgs_ctl_next(&c));
 lgs_ctl_key(&c,12,0); assert(lgs_ctl_next(&c)==msg(0x80,60,0)); assert(!lgs_ctl_next(&c));
 lgs_ctl_key(&c,0,0); assert(lgs_ctl_next(&c)==msg(0x80,48,0)); assert(lgs_ctl_next(&c)==msg(0x80,36,0));
 lgs_ctl_key(&c,0,77); assert(lgs_ctl_next(&c)==msg(0x90,48,77)); assert(lgs_ctl_next(&c)==msg(0x90,36,77));
 lgs_ctl_octave_double_set(&c,2); assert(lgs_ctl_next(&c)==msg(0x80,48,0)); assert(lgs_ctl_next(&c)==msg(0x80,36,0)); assert(lgs_ctl_next(&c)==msg(0x90,48,77)); assert(lgs_ctl_next(&c)==msg(0x90,60,77));
 assert(lgs_ctl_key_rebase(&c,0)); assert(lgs_ctl_next(&c)==msg(0x80,48,0)); assert(lgs_ctl_next(&c)==msg(0x80,60,0)); assert(lgs_ctl_next(&c)==msg(0x90,0,77)); assert(lgs_ctl_next(&c)==msg(0x90,12,77));
 lgs_ctl_key(&c,0,0); lgs_ctl_next(&c); lgs_ctl_next(&c);
 lgs_ctl_octave_double_set(&c,1); lgs_ctl_key(&c,0,90); assert(lgs_ctl_next(&c)==msg(0x90,0,90)); assert(!lgs_ctl_next(&c)); lgs_ctl_key(&c,0,0); assert(lgs_ctl_next(&c)==msg(0x80,0,0));
 assert(lgs_ctl_key_rebase(&c,91)); lgs_ctl_octave_double_set(&c,2); lgs_ctl_key(&c,36,70); assert(lgs_ctl_next(&c)==msg(0x90,127,70)); assert(!lgs_ctl_next(&c)); lgs_ctl_key(&c,36,0); assert(lgs_ctl_next(&c)==msg(0x80,127,0));
 assert(lgs_ctl_key_rebase(&c,48)); lgs_ctl_octave_double_set(&c,1); c.profile.pads[0].behavior=LGS_MP_NOTE; c.profile.pads[0].channel=1; c.profile.pads[0].number=48;
 lgs_ctl_pad(&c,0,100); assert(lgs_ctl_next(&c)==msg(0x90,48,100)); lgs_ctl_key(&c,12,90); assert(lgs_ctl_next(&c)==msg(0x90,60,90)); assert(!lgs_ctl_next(&c));
 lgs_ctl_pad(&c,0,0); assert(!lgs_ctl_next(&c)); lgs_ctl_key(&c,12,0); assert(lgs_ctl_next(&c)==msg(0x80,60,0)); assert(lgs_ctl_next(&c)==msg(0x80,48,0));
 lgs_ctl_key(&c,12,90); lgs_ctl_next(&c); lgs_ctl_next(&c); lgs_ctl_mode(&c,0); assert(lgs_ctl_next(&c)==msg(0x80,60,0)); assert(lgs_ctl_next(&c)==msg(0x80,48,0));
 puts("octave doubling tests passed"); return 0;
}
