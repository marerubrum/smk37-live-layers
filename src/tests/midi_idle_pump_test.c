#include <stdint.h>
#include <assert.h>
#include <stdio.h>
static uint32_t lgs_velocity_key_apply(uint32_t v) { return v; }
static uint32_t lgs_velocity_pad_apply(uint32_t v) { return v; }
#include "../firmware/src/lgs_controller.h"
#include "../firmware/src/lgs_midi_bridge.h"
typedef struct { lgs_midi_bridge_t *b; uint32_t events[8], count; int ready, recurse; } sink_t;
static int send_event(void *v, uint32_t e) {
 sink_t *s=v; if (!s->ready) return 0;
 assert(s->count<8); s->events[s->count++]=e;
 if(s->recurse) {s->recurse=0; lgs_bridge_pump(s->b,send_event,s,12);}
 return 1;
}
int main(void){
 lgs_midi_bridge_t b; assert(lgs_bridge_init(&b,48)); lgs_bridge_usb_state(&b,1,5); lgs_ctl_mode(&b.controller,1);
 sink_t s={.b=&b,.ready=0,.recurse=1}; lgs_ctl_key(&b.controller,0,70); lgs_ctl_key(&b.controller,1,80);
 lgs_bridge_pump(&b,send_event,&s,12); assert(!s.count && b.controller.write-b.controller.read==2 && !b.pumping);
 s.ready=1; lgs_bridge_pump(&b,send_event,&s,12); assert(s.count==2 && ((s.events[0]>>8)&127)==48 && ((s.events[1]>>8)&127)==49);
 assert(!b.pumping && b.controller.read==b.controller.write);
 lgs_bridge_usb_state(&b,0,5); lgs_ctl_key(&b.controller,0,0); lgs_bridge_pump(&b,send_event,&s,12); assert(s.count==2);
 lgs_bridge_usb_state(&b,1,6); lgs_bridge_pump(&b,send_event,&s,1); assert(s.count==3);
 puts("MIDI bridge: reentrant pump, backpressure and reconnect OK"); return 0;
}
