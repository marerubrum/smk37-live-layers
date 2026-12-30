#include <stdint.h>
#include <assert.h>
#include <stdio.h>
static uint32_t lgs_velocity_key_apply(uint32_t v){return v;}
static uint32_t lgs_velocity_pad_apply(uint32_t v){return v;}
#include "../firmware/src/lgs_controller.h"
static uint32_t m(uint32_t s,uint32_t n,uint32_t v){return s|(n<<8)|(v<<16);}
int main(void){
 lgs_controller_t c={0}; lgs_ctl_transport(&c,1); lgs_ctl_mode(&c,1); lgs_ctl_octave_double_set(&c,3);
 lgs_ctl_key(&c,0,80); assert(lgs_ctl_next(&c)==m(0x90,48,80)); assert(lgs_ctl_next(&c)==m(0x90,36,80));
 lgs_ctl_pedal(&c,1); assert(lgs_ctl_next(&c)==m(0xb0,64,127)); lgs_ctl_key(&c,0,0); assert(lgs_ctl_next(&c)==m(0x80,48,0)); assert(!lgs_ctl_next(&c));
 lgs_ctl_key(&c,0,90); assert(lgs_ctl_next(&c)==m(0x90,48,90)); assert(lgs_ctl_next(&c)==m(0x80,36,0)); assert(lgs_ctl_next(&c)==m(0x90,36,90)); assert(!lgs_ctl_next(&c));
 lgs_ctl_key(&c,0,0); assert(lgs_ctl_next(&c)==m(0x80,48,0)); lgs_ctl_pedal(&c,0); assert(lgs_ctl_next(&c)==m(0x80,36,0)); assert(lgs_ctl_next(&c)==m(0xb0,64,0)); assert(!lgs_ctl_next(&c));
 lgs_ctl_key(&c,0,70); lgs_ctl_next(&c); lgs_ctl_next(&c); lgs_ctl_octave_double_set(&c,0); assert(lgs_ctl_next(&c)==m(0x80,48,0)); assert(lgs_ctl_next(&c)==m(0x80,36,0)); assert(lgs_ctl_next(&c)==m(0x90,48,70)); lgs_ctl_key(&c,0,0); assert(lgs_ctl_next(&c)==m(0x80,48,0)); assert(!lgs_ctl_next(&c));
 puts("bass sustain retrigger and live mode tests passed"); return 0;
}
