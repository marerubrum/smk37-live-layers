/* SPDX-License-Identifier: GPL-3.0-only */
#include <stdint.h>
#include <assert.h>
#include <stdio.h>
static uint32_t lgs_velocity_key_apply(uint32_t v) { return v; }
static uint32_t lgs_velocity_pad_apply(uint32_t v) { return v; }
#include "../firmware/src/lgs_controller.h"
#include "../firmware/src/lgs_midi_fanout.h"
static uint32_t pop(lgs_midi_fanout_t *f, uint32_t p) {
    uint32_t e = lgs_fanout_peek(f,p), t = lgs_fanout_ticket(f,p);
    if (e) lgs_fanout_ack(f,p,t);
    return e;
}
static uint32_t msg(uint32_t s,uint32_t a,uint32_t b) { return s | a<<8 | b<<16; }
typedef struct { int ready; uint32_t events[64], count; } fake_sink_t;
static int fake_send(void *context, uint32_t event) {
    fake_sink_t *s=context; if (!s->ready) return 0;
    assert(s->count < 64); s->events[s->count++]=event; return 1;
}
int main(void) {
    lgs_midi_fanout_t f = {0};
    lgs_fanout_init(&f);
    lgs_fanout_transport(&f,0,1); lgs_fanout_transport(&f,1,1); lgs_fanout_mode(&f,1);
    lgs_fanout_key(&f,12,100);
    assert(pop(&f,0)==msg(0x90,60,100)); assert(pop(&f,1)==msg(0x90,60,100));
    lgs_fanout_pedal(&f,1); assert(pop(&f,0)==msg(0xb0,64,127)); assert(pop(&f,1)==msg(0xb0,64,127));
    lgs_fanout_transport(&f,0,0);
    lgs_fanout_key(&f,12,0); lgs_fanout_pedal(&f,0);
    assert(pop(&f,0)==0); assert(pop(&f,1)==msg(0x80,60,0)); assert(pop(&f,1)==msg(0xb0,64,0));
    lgs_fanout_key(&f,16,100); assert(pop(&f,1)==msg(0x90,64,100)); assert(pop(&f,0)==0);
    lgs_fanout_transport(&f,0,1);
    const uint32_t recovery[] = {0xb0u|(64u<<8),0xb0u|(123u<<8),0xb0u|(120u<<8),0xb9u|(64u<<8),0xb9u|(123u<<8),0xb9u|(120u<<8)};
    for (unsigned i=0;i<6;i++) assert(pop(&f,0)==recovery[i]);
    lgs_fanout_key(&f,17,100); assert(pop(&f,0)==0); assert(pop(&f,1)==msg(0x90,65,100));
    lgs_fanout_key(&f,16,0); lgs_fanout_key(&f,17,0);
    assert(pop(&f,1)==msg(0x80,64,0)); assert(pop(&f,1)==msg(0x80,65,0));
    lgs_fanout_key(&f,18,100); assert(pop(&f,0)==msg(0x90,66,100)); assert(pop(&f,1)==msg(0x90,66,100));
    lgs_fanout_key(&f,18,0); pop(&f,0); pop(&f,1);
    lgs_fanout_key(&f,19,100);
    uint32_t stale = lgs_fanout_ticket(&f,0);
    assert(lgs_fanout_peek(&f,0)==msg(0x90,67,100));
    assert(pop(&f,1)==msg(0x90,67,100));
    lgs_fanout_transport(&f,0,0); lgs_fanout_ack(&f,0,stale);
    lgs_fanout_key(&f,19,0); assert(pop(&f,1)==msg(0x80,67,0));
    lgs_fanout_transport(&f,0,1); lgs_fanout_ack(&f,0,stale);
    for (unsigned i=0;i<6;i++) assert(pop(&f,0)==recovery[i]);
    for (unsigned i=0;i<256;i++) { lgs_fanout_fader(&f,0,i&127); assert(pop(&f,1)!=0); }
    lgs_fanout_fader(&f,0,0); assert(f.port[0].overflow==1); assert(f.port[1].overflow==0); assert(pop(&f,1)!=0);
    for (unsigned i=0;i<6;i++) assert(pop(&f,0)==recovery[i]);
    assert(lgs_fanout_peek(&f,2)==0);
    lgs_fanout_init(&f); lgs_fanout_mode(&f,1);
    lgs_fanout_key(&f,12,100); lgs_fanout_transport(&f,0,1);
    assert(pop(&f,0)==0);
    lgs_fanout_key(&f,12,0); lgs_fanout_key(&f,16,100);
    assert(pop(&f,0)==msg(0x90,64,100)); assert(pop(&f,1)==0);
    lgs_fanout_transport(&f,1,1);
    lgs_fanout_key(&f,16,0); assert(pop(&f,0)==msg(0x80,64,0)); assert(pop(&f,1)==0);
    lgs_fanout_key(&f,20,100); lgs_fanout_pedal(&f,1);
    assert(pop(&f,0)==msg(0x90,68,100)); assert(pop(&f,1)==msg(0x90,68,100));
    assert(pop(&f,0)==msg(0xb0,64,127)); assert(pop(&f,1)==msg(0xb0,64,127));
    lgs_fanout_mode(&f,0);
    assert(pop(&f,0)==msg(0x80,68,0)); assert(pop(&f,1)==msg(0x80,68,0));
    assert(pop(&f,0)==msg(0xb0,64,0)); assert(pop(&f,1)==msg(0xb0,64,0));
    lgs_fanout_mode(&f,1); lgs_fanout_key(&f,21,100);
    fake_sink_t usb={0},trs={.ready=1};
    assert(lgs_fanout_pump(&f,0,fake_send,&usb,8)==0);
    assert(lgs_fanout_pump(&f,1,fake_send,&trs,8)==1);
    assert(trs.events[0]==msg(0x90,69,100));
    assert(lgs_fanout_peek(&f,0)==msg(0x90,69,100));
    usb.ready=1; assert(lgs_fanout_pump(&f,0,fake_send,&usb,8)==1);
    assert(usb.events[0]==trs.events[0]);
    lgs_fanout_key(&f,21,0);
    assert(lgs_fanout_pump(&f,0,fake_send,&usb,0)==0);
    assert(lgs_fanout_pump(&f,0,fake_send,&usb,100)==1);
    assert(usb.events[1]==msg(0x80,69,0));
    lgs_fanout_init(&f);
    assert(lgs_ctl_key_base(&f.port[0])==48u);
    assert(!lgs_fanout_key_base(&f,92u));
    assert(lgs_fanout_key_base(&f,53u));
    lgs_fanout_transport(&f,0,1); lgs_fanout_transport(&f,1,1); lgs_fanout_mode(&f,1);
    assert(!lgs_fanout_key_base(&f,48u));
    lgs_fanout_key(&f,0,90); lgs_fanout_key(&f,36,100);
    for(unsigned p=0;p<2;p++) { assert(pop(&f,p)==msg(0x90,53,90)); assert(pop(&f,p)==msg(0x90,89,100)); }
    lgs_fanout_mode(&f,0);
    for(unsigned p=0;p<2;p++) { assert(pop(&f,p)==msg(0x80,53,0)); assert(pop(&f,p)==msg(0x80,89,0)); }
    const uint32_t cc[4]={20,21,22,23};
    assert(lgs_fanout_key_base(&f,40u)); assert(lgs_fanout_map(&f,0,0,cc));
    lgs_fanout_mode(&f,1);
    lgs_fanout_key(&f,8,100); lgs_fanout_pad(&f,12,100);
    for(unsigned p=0;p<2;p++) { assert(pop(&f,p)==msg(0x90,48,100)); assert(pop(&f,p)==0); }
    lgs_fanout_key(&f,8,0);
    for(unsigned p=0;p<2;p++) assert(pop(&f,p)==0);
    lgs_fanout_pad(&f,12,0);
    for(unsigned p=0;p<2;p++) assert(pop(&f,p)==msg(0x80,48,0));
    lgs_fanout_mode(&f,0);
    assert(lgs_fanout_key_base(&f,0u));
    lgs_fanout_mode(&f,1); lgs_fanout_key(&f,0,64);
    for(unsigned p=0;p<2;p++) assert(pop(&f,p)==msg(0x90,0,64));
    lgs_fanout_mode(&f,0);
    for(unsigned p=0;p<2;p++) assert(pop(&f,p)==msg(0x80,0,0));
    assert(lgs_fanout_key_base(&f,91u));
    lgs_fanout_mode(&f,1); lgs_fanout_key(&f,36,127);
    for(unsigned p=0;p<2;p++) assert(pop(&f,p)==msg(0x90,127,127));
    /* A congested port must not emit an old attack after leaving MIDI mode. */
    lgs_fanout_init(&f);
    lgs_fanout_transport(&f,0,1); lgs_fanout_transport(&f,1,1); lgs_fanout_mode(&f,1);
    lgs_fanout_key(&f,12,100); lgs_fanout_pedal(&f,1);
    assert(pop(&f,1)==msg(0x90,60,100)); assert(pop(&f,1)==msg(0xb0,64,127));
    lgs_fanout_mode(&f,0);
    for(unsigned i=0;i<6;i++) assert(pop(&f,0)==recovery[i]);
    assert(pop(&f,0)==0);
    assert(pop(&f,1)==msg(0x80,60,0)); assert(pop(&f,1)==msg(0xb0,64,0));
    assert(pop(&f,1)==0);
    lgs_fanout_mode(&f,1); lgs_fanout_key(&f,12,90); lgs_fanout_key(&f,12,0);
    for(unsigned p=0;p<2;p++) { assert(pop(&f,p)==msg(0x90,60,90)); assert(pop(&f,p)==msg(0x80,60,0)); }
    printf("MIDI fanout: independent queues, reconnect and overflow recovery OK; state %zu bytes\n",sizeof f);
}
