/* SPDX-License-Identifier: GPL-3.0-only */
#include <stdint.h>
#include <assert.h>
#include <stdio.h>
static uint32_t lgs_velocity_key_apply(uint32_t v) { return v; }
static uint32_t lgs_velocity_pad_apply(uint32_t v) { return v; }
#include "../firmware/src/lgs_controller.h"
#include "../firmware/src/lgs_midi_bridge.h"

typedef struct { uint32_t events[128], count, link, expected; int ready; } sink_t;
static int send_usb(void *p, uint32_t e)
{
    sink_t *s = p;
    if (!s->ready || s->link != s->expected) return 0;
    assert(s->count < 128); s->events[s->count++] = lgs_bridge_usb_packet(e); return 1;
}
static uint32_t msg(uint32_t s, uint32_t a, uint32_t b) { return s | (a << 8) | (b << 16); }

int main(void)
{
    lgs_midi_bridge_t b;
    lgs_controller_t wheel = {0};
    lgs_ctl_transport(&wheel, 1); lgs_ctl_mode(&wheel, 1);
    lgs_ctl_wheel(&wheel, 0, 0); assert(lgs_ctl_next(&wheel) == msg(0xe0, 0, 0));
    lgs_ctl_wheel(&wheel, 0, 512); assert(lgs_ctl_next(&wheel) == msg(0xe0, 0, 64));
    lgs_ctl_wheel(&wheel, 0, 1022); assert(lgs_ctl_next(&wheel) == msg(0xe0, 109, 127));
    lgs_ctl_wheel(&wheel, 0, 1023); assert(lgs_ctl_next(&wheel) == msg(0xe0, 127, 127));
    lgs_ctl_wheel(&wheel, 0, 1023); assert(lgs_ctl_next(&wheel) == 0);
    lgs_ctl_wheel(&wheel, 1, 485); assert(lgs_ctl_next(&wheel) == msg(0xb0, 1, 127));
    lgs_ctl_wheel(&wheel, 1, 620); assert(lgs_ctl_next(&wheel) == msg(0xb0, 1, 0));
    lgs_controller_t idlewheel = {0};
    lgs_ctl_transport(&idlewheel, 1); lgs_ctl_mode(&idlewheel, 1);
    lgs_ctl_wheel(&idlewheel, 0, 515); assert(lgs_ctl_next(&idlewheel) == msg(0xe0, 0, 64));
    for (uint32_t raw = 516; raw <= 518; raw++) lgs_ctl_wheel(&idlewheel, 0, raw);
    assert(lgs_ctl_next(&idlewheel) == 0);                    /* rest noise inside the center deadband */
    lgs_ctl_wheel(&idlewheel, 0, 521); lgs_ctl_wheel(&idlewheel, 0, 522); assert(lgs_ctl_next(&idlewheel) == 0);
    lgs_ctl_wheel(&idlewheel, 0, 523); assert(lgs_ctl_next(&idlewheel) == msg(0xe0, 48, 64));
    lgs_ctl_wheel(&idlewheel, 0, 522); lgs_ctl_wheel(&idlewheel, 0, 524); assert(lgs_ctl_next(&idlewheel) == 0);
    lgs_ctl_wheel(&idlewheel, 0, 512); assert(lgs_ctl_next(&idlewheel) == msg(0xe0, 0, 64));
    lgs_ctl_wheel(&idlewheel, 0, 700); assert(lgs_ctl_next(&idlewheel) != 0);
    lgs_ctl_wheel(&idlewheel, 0, 699); lgs_ctl_wheel(&idlewheel, 0, 701); assert(lgs_ctl_next(&idlewheel) == 0);
    lgs_ctl_wheel(&idlewheel, 0, 703); assert(lgs_ctl_next(&idlewheel) != 0);
    lgs_ctl_wheel(&idlewheel, 0, 300); assert(lgs_ctl_next(&idlewheel) != 0);
    lgs_ctl_wheel(&idlewheel, 0, 299); lgs_ctl_wheel(&idlewheel, 0, 301); assert(lgs_ctl_next(&idlewheel) == 0);
    lgs_ctl_wheel(&idlewheel, 0, 0); assert(lgs_ctl_next(&idlewheel) == msg(0xe0, 0, 0));
    lgs_ctl_wheel(&idlewheel, 0, 1023); assert(lgs_ctl_next(&idlewheel) == msg(0xe0, 127, 127));
    lgs_ctl_wheel(&idlewheel, 1, 620); assert(lgs_ctl_next(&idlewheel) == msg(0xb0, 1, 0));
    lgs_ctl_wheel(&idlewheel, 1, 619); assert(lgs_ctl_next(&idlewheel) == 0);  /* same CC value */
    lgs_ctl_wheel(&idlewheel, 1, 618); assert(lgs_ctl_next(&idlewheel) == 0);
    lgs_ctl_wheel(&idlewheel, 1, 617); assert(lgs_ctl_next(&idlewheel) == msg(0xb0, 1, 2));
    lgs_ctl_wheel(&idlewheel, 1, 618); lgs_ctl_wheel(&idlewheel, 1, 617); assert(lgs_ctl_next(&idlewheel) == 0);
    lgs_ctl_wheel(&idlewheel, 1, 620); assert(lgs_ctl_next(&idlewheel) == msg(0xb0, 1, 0));
    assert(lgs_ctl_key_rebase(&idlewheel, 60));
    assert(idlewheel.profile.key_base == 48);
    assert(lgs_ctl_key_rebase(&idlewheel, 72));
    assert(idlewheel.profile.key_base == 48 && lgs_ctl_key_base(&idlewheel) == 72);
    lgs_controller_t mapped = {0};
    lgs_ctl_transport(&mapped, 1); lgs_ctl_mode(&mapped, 1);
    for (uint32_t i = 0; i < 4u; i++) mapped.fader_cc[i] = (uint8_t)(20u + i);
    lgs_ctl_enc(&mapped, 0, 5); assert(lgs_ctl_next(&mapped) == msg(0xB0, 70, 5));
    lgs_ctl_knob_bank(&mapped, 1);
    lgs_ctl_enc(&mapped, 0, 5); assert(lgs_ctl_next(&mapped) == msg(0xB0, 102, 5));
    lgs_ctl_fader(&mapped, 0, 80); assert(lgs_ctl_next(&mapped) == msg(0xB0, 20, 80));
    lgs_ctl_fader_bank(&mapped, 1);
    lgs_ctl_fader(&mapped, 0, 81); assert(lgs_ctl_next(&mapped) == msg(0xB0, 24, 81));
    lgs_ctl_master(&mapped, 1023); assert(lgs_ctl_next(&mapped) == msg(0xB0, 7, 127));
    lgs_ctl_master(&mapped, 1023); assert(lgs_ctl_next(&mapped) == 0);
    assert(mapped.last_cc_known && mapped.last_cc == 7 && mapped.last_cc_value == 127 && mapped.last_cc_channel == 1);
    lgs_controller_t custom = {0};
    lgs_midi_profile_t profile;
    lgs_ctl_transport(&custom, 1); lgs_ctl_mode(&custom, 1);
    lgs_midi_profile_default(&profile);
    profile.key_channel = 9; profile.key_base = 55;
    profile.pads[0] = (lgs_midi_assignment_t){LGS_MP_CC_MOMENTARY, 10, 3};
    profile.pads[1] = (lgs_midi_assignment_t){LGS_MP_CC_TOGGLE, 11, 4};
    profile.pads[2] = (lgs_midi_assignment_t){LGS_MP_DISABLED, 36, 10};
    profile.pads[3] = (lgs_midi_assignment_t){LGS_MP_NOTE, 60, 5};
    profile.knobs[0] = (lgs_midi_assignment_t){LGS_MP_CC_RELATIVE, 22, 2};
    profile.knobs[1] = (lgs_midi_assignment_t){LGS_MP_CC_ABSOLUTE, 23, 3};
    profile.knobs[7] = (lgs_midi_assignment_t){LGS_MP_CC_RELATIVE, 105, 2};
    profile.faders[0] = (lgs_midi_assignment_t){LGS_MP_DISABLED, 20, 1};
    profile.faders[1] = (lgs_midi_assignment_t){LGS_MP_CC_ABSOLUTE, 25, 4};
    profile.master = (lgs_midi_assignment_t){LGS_MP_CC_ABSOLUTE, 26, 5};
    profile.pedal = (lgs_midi_assignment_t){LGS_MP_CC_MOMENTARY, 27, 6};
    profile.mod = (lgs_midi_assignment_t){LGS_MP_CC_ABSOLUTE, 28, 7};
    profile.pitch_channel = 8;
    assert(lgs_midi_profile_valid(&profile));
    lgs_ctl_profile_set(&custom, &profile);
    lgs_ctl_pad(&custom, 0, 90); assert(lgs_ctl_next(&custom) == msg(0xb2,10,127));
    lgs_ctl_pad(&custom, 0, 0); assert(lgs_ctl_next(&custom) == msg(0xb2,10,0));
    lgs_ctl_pad(&custom, 1, 90); assert(lgs_ctl_next(&custom) == msg(0xb3,11,127));
    lgs_ctl_pad(&custom, 1, 0); assert(lgs_ctl_next(&custom) == 0);
    lgs_ctl_pad(&custom, 1, 90); assert(lgs_ctl_next(&custom) == msg(0xb3,11,0));
    lgs_ctl_pad(&custom, 1, 0); assert(lgs_ctl_next(&custom) == 0);
    lgs_ctl_transport(&custom, 0);
    lgs_ctl_pad(&custom, 1, 90);
    assert(custom.pad_toggle[1] == 0u); /* an unavailable output must not latch the LED */
    lgs_ctl_pad(&custom, 1, 0);
    lgs_ctl_transport(&custom, 1);
    while (lgs_ctl_next(&custom)) {}
    lgs_ctl_pad(&custom, 2, 90); assert(lgs_ctl_next(&custom) == 0);
    lgs_ctl_pad(&custom, 2, 0); assert(lgs_ctl_next(&custom) == 0);
    lgs_ctl_pad(&custom, 3, 90); assert(lgs_ctl_next(&custom) == msg(0x94,60,90));
    lgs_ctl_pad(&custom, 3, 0); assert(lgs_ctl_next(&custom) == msg(0x84,60,0));
    lgs_ctl_enc(&custom, 0, 3); assert(lgs_ctl_next(&custom) == msg(0xb1,22,67));
    lgs_ctl_knob_bank(&custom, 1);
    lgs_ctl_enc(&custom, 0, -2); assert(lgs_ctl_next(&custom) == msg(0xb1,105,62));
    lgs_ctl_fader(&custom, 0, 99); assert(lgs_ctl_next(&custom) == 0);
    lgs_ctl_fader(&custom, 1, 99); assert(lgs_ctl_next(&custom) == msg(0xb3,25,99));
    lgs_ctl_master(&custom, 1023); assert(lgs_ctl_next(&custom) == msg(0xb4,26,127));
    lgs_ctl_pedal(&custom, 1); assert(lgs_ctl_next(&custom) == msg(0xb5,27,127));
    lgs_ctl_wheel(&custom, 1, 0); assert(lgs_ctl_next(&custom) == msg(0xb6,28,127));
    lgs_ctl_wheel(&custom, 0, 512); assert(lgs_ctl_next(&custom) == msg(0xe7,0,64));
    lgs_ctl_key(&custom, 0, 77); assert(lgs_ctl_next(&custom) == msg(0x98,55,77));
    lgs_ctl_key(&custom, 0, 0); assert(lgs_ctl_next(&custom) == msg(0x88,55,0));
    lgs_controller_t touch = {0}; uint8_t pressure[16] = {0};
    lgs_midi_profile_default(&profile);
    profile.pads[1].channel = 10; profile.pads[2].channel = 5;
    profile.pads[3] = (lgs_midi_assignment_t){LGS_MP_CC_MOMENTARY, 20, 10};
    lgs_ctl_transport(&touch, 1); lgs_ctl_mode(&touch, 1); lgs_ctl_profile_set(&touch, &profile);
    lgs_ctl_pad(&touch, 0, 90); assert(lgs_ctl_next(&touch) == msg(0x99,36,90));
    pressure[0] = 40; lgs_ctl_pad_pressures(&touch, pressure); assert(lgs_ctl_next(&touch) == msg(0xd9,40,0));
    pressure[0] = 41; lgs_ctl_pad_pressures(&touch, pressure); assert(lgs_ctl_next(&touch) == 0);
    lgs_ctl_pad(&touch, 1, 70); assert(lgs_ctl_next(&touch) == msg(0x99,37,70));
    pressure[1] = 80; lgs_ctl_pad_pressures(&touch, pressure); assert(lgs_ctl_next(&touch) == msg(0xd9,80,0));
    lgs_ctl_pad(&touch, 2, 70); assert(lgs_ctl_next(&touch) == msg(0x94,38,70));
    pressure[2] = 55; lgs_ctl_pad_pressures(&touch, pressure); assert(lgs_ctl_next(&touch) == msg(0xd4,55,0));
    lgs_ctl_pad(&touch, 3, 70); assert(lgs_ctl_next(&touch) == msg(0xb9,20,127));
    pressure[3] = 127; lgs_ctl_pad_pressures(&touch, pressure); assert(lgs_ctl_next(&touch) == 0);
    lgs_ctl_pad(&touch, 1, 0); assert(lgs_ctl_next(&touch) == msg(0x89,37,0));
    lgs_ctl_pad_pressures(&touch, pressure); assert(lgs_ctl_next(&touch) == msg(0xd9,41,0));
    lgs_ctl_pad(&touch, 0, 0); assert(lgs_ctl_next(&touch) == msg(0x89,36,0));
    lgs_ctl_pad_pressures(&touch, pressure); assert(lgs_ctl_next(&touch) == msg(0xd9,0,0));
    lgs_ctl_mode(&touch, 0); assert(lgs_ctl_next(&touch) == msg(0x84,38,0));
    assert(lgs_ctl_next(&touch) == msg(0xb9,20,0)); assert(lgs_ctl_next(&touch) == msg(0xd4,0,0));
    assert(lgs_bridge_usb_packet(msg(0xd9,100,0)) == 0x0064d90du);
    lgs_controller_t touch_link = {0};
    lgs_ctl_transport(&touch_link, 1); lgs_ctl_mode(&touch_link, 1);
    lgs_ctl_pad(&touch_link, 0, 99); assert(lgs_ctl_next(&touch_link) == msg(0x99,36,99));
    pressure[0] = 127; lgs_ctl_pad_pressures(&touch_link, pressure); assert(lgs_ctl_next(&touch_link) == msg(0xd9,127,0));
    lgs_ctl_transport(&touch_link, 0); lgs_ctl_transport(&touch_link, 1);
    assert(lgs_ctl_next(&touch_link) == msg(0xb0,64,0)); assert(lgs_ctl_next(&touch_link) == msg(0xb0,123,0)); assert(lgs_ctl_next(&touch_link) == msg(0xb0,120,0));
    assert(lgs_ctl_next(&touch_link) == msg(0xd9,0,0));
    assert(lgs_ctl_next(&touch_link) == msg(0xb9,64,0)); assert(lgs_ctl_next(&touch_link) == msg(0xb9,123,0)); assert(lgs_ctl_next(&touch_link) == msg(0xb9,120,0));
    lgs_ctl_pad_pressures(&touch_link, pressure); assert(lgs_ctl_next(&touch_link) == 0);
    lgs_ctl_pad(&touch_link, 0, 0); assert(lgs_ctl_next(&touch_link) == 0);
    lgs_controller_t touch_stale = {0};
    lgs_ctl_transport(&touch_stale, 1); lgs_ctl_mode(&touch_stale, 1);
    lgs_ctl_pad(&touch_stale, 0, 90); assert(lgs_ctl_next(&touch_stale) == msg(0x99,36,90));
    pressure[0] = 55; lgs_ctl_pad_pressures(&touch_stale, pressure); assert(lgs_ctl_next(&touch_stale) == msg(0xd9,55,0));
    lgs_ctl_key(&touch_stale, 0, 90); /* undelivered attack forces queue recovery */
    lgs_ctl_mode(&touch_stale, 0);
    assert(lgs_ctl_next(&touch_stale) == msg(0xb0,64,0)); assert(lgs_ctl_next(&touch_stale) == msg(0xb0,123,0)); assert(lgs_ctl_next(&touch_stale) == msg(0xb0,120,0));
    assert(lgs_ctl_next(&touch_stale) == msg(0xd9,0,0));
    assert(lgs_ctl_next(&touch_stale) == msg(0xb9,64,0)); assert(lgs_ctl_next(&touch_stale) == msg(0xb9,123,0)); assert(lgs_ctl_next(&touch_stale) == msg(0xb9,120,0));
    lgs_controller_t recover = {0};
    lgs_midi_profile_default(&profile);
    profile.pads[0] = (lgs_midi_assignment_t){LGS_MP_CC_TOGGLE, 40, 3};
    profile.pads[1] = (lgs_midi_assignment_t){LGS_MP_CC_TOGGLE, 41, 7};
    lgs_ctl_transport(&recover, 1); lgs_ctl_mode(&recover, 1); lgs_ctl_profile_set(&recover, &profile);
    lgs_ctl_pad(&recover, 0, 100); assert(lgs_ctl_next(&recover) == msg(0xb2, 40, 127));
    lgs_ctl_pad(&recover, 0, 0); assert(lgs_ctl_next(&recover) == 0);
    lgs_ctl_pad(&recover, 1, 100); assert(lgs_ctl_next(&recover) == msg(0xb6, 41, 127));
    lgs_ctl_pad(&recover, 1, 0); assert(lgs_ctl_next(&recover) == 0);
    lgs_ctl_transport(&recover, 0); lgs_ctl_transport(&recover, 1);
    assert(lgs_ctl_next(&recover) == msg(0xb2, 40, 0));
    assert(lgs_ctl_next(&recover) == msg(0xb6, 41, 0));
    const uint32_t recovery_channels[] = {0u, 2u, 6u, 9u};
    for (uint32_t ch = 0; ch < 4u; ch++) {
        assert(lgs_ctl_next(&recover) == msg(0xb0u | recovery_channels[ch], 64, 0));
        assert(lgs_ctl_next(&recover) == msg(0xb0u | recovery_channels[ch], 123, 0));
        assert(lgs_ctl_next(&recover) == msg(0xb0u | recovery_channels[ch], 120, 0));
    }
    assert(lgs_ctl_next(&recover) == 0);
    lgs_ctl_key(&mapped, 0, 90); assert(lgs_ctl_next(&mapped) == msg(0x90, 48, 90));
    lgs_ctl_key(&mapped, 0, 0); assert(lgs_ctl_next(&mapped) == msg(0x80, 48, 0));
    lgs_ctl_key(&mapped, 4, 90); assert(lgs_ctl_next(&mapped) == msg(0x90, 52, 90));
    lgs_ctl_key(&mapped, 4, 0); assert(lgs_ctl_next(&mapped) == msg(0x80, 52, 0));
    lgs_ctl_key(&mapped, 5, 90); assert(lgs_ctl_next(&mapped) == msg(0x90, 53, 90));
    lgs_ctl_key(&mapped, 5, 0); assert(lgs_ctl_next(&mapped) == msg(0x80, 53, 0));
    lgs_ctl_key(&mapped, 31, 90); assert(lgs_ctl_next(&mapped) == msg(0x90, 79, 90));
    lgs_ctl_key(&mapped, 31, 0); assert(lgs_ctl_next(&mapped) == msg(0x80, 79, 0));
    lgs_ctl_key(&mapped, 32, 90); assert(lgs_ctl_next(&mapped) == msg(0x90, 80, 90));
    lgs_ctl_key(&mapped, 32, 0); assert(lgs_ctl_next(&mapped) == msg(0x80, 80, 0));
    lgs_ctl_key(&mapped, 36, 90); assert(lgs_ctl_next(&mapped) == msg(0x90, 84, 90));
    assert(lgs_ctl_key_rebase(&mapped, 60));
    assert(lgs_ctl_next(&mapped) == msg(0x80, 84, 0));
    assert(lgs_ctl_next(&mapped) == msg(0x90, 96, 90));
    lgs_ctl_key(&mapped, 36, 0); assert(lgs_ctl_next(&mapped) == msg(0x80, 96, 0));
    assert(!lgs_ctl_key_rebase(&mapped, 92));
    assert(!lgs_bridge_init(&b, 92));
    assert(lgs_bridge_init(&b, 53));
    assert(lgs_bridge_usb_packet(msg(0x90, 60, 100)) == 0x643c9009u);
    assert(lgs_bridge_usb_packet(msg(0xb2, 64, 127)) == 0x7f40b20bu);
    assert(lgs_bridge_usb_packet(msg(0xf8, 0, 0)) == 0);
    sink_t usb = {.ready=0, .link=1, .expected=1};
    lgs_bridge_usb_state(&b, 1, 1);
    lgs_ctl_mode(&b.controller, 1);
    lgs_ctl_key(&b.controller, 0, 100);
    lgs_bridge_pump(&b, send_usb, &usb, 8);
    assert(usb.count == 0 && lgs_ctl_peek(&b.controller) == msg(0x90,53,100));
    /* The host reconfigured between snapshot and enqueue, without an observed disconnect. */
    usb.ready=1; usb.link=2;
    lgs_bridge_pump(&b, send_usb, &usb, 8);
    assert(usb.count == 0 && lgs_ctl_peek(&b.controller) == msg(0x90,53,100));
    lgs_bridge_usb_state(&b, 1, 2); usb.expected=2;
    lgs_bridge_pump(&b, send_usb, &usb, 8);
    assert(usb.count == 6 && usb.events[0] == lgs_bridge_usb_packet(msg(0xb0,64,0)));
    lgs_ctl_key(&b.controller, 1, 100);
    lgs_ctl_key(&b.controller, 0, 0);
    lgs_ctl_key(&b.controller, 1, 0);
    lgs_bridge_pump(&b, send_usb, &usb, 8);
    assert(usb.count == 6);
    lgs_ctl_key(&b.controller, 2, 90); lgs_ctl_key(&b.controller, 2, 0);
    lgs_bridge_pump(&b, send_usb, &usb, 8);
    assert(usb.count == 8 && usb.events[6] == lgs_bridge_usb_packet(msg(0x90,55,90)));
    assert(usb.events[7] == lgs_bridge_usb_packet(msg(0x80,55,0)));
    lgs_bridge_usb_state(&b, 0, 2); lgs_bridge_usb_state(&b, 0, 2);
    assert(!b.usb_ready && !b.controller.connected);
    lgs_bridge_usb_state(&b, 1, 3); usb.expected=usb.link=3;
    lgs_bridge_pump(&b, send_usb, &usb, 16);
    assert(usb.count == 14);
    lgs_ctl_pedal(&b.controller, 1);
    lgs_bridge_pump(&b, send_usb, &usb, 8);
    assert(usb.events[14] == lgs_bridge_usb_packet(msg(0xb0,64,127)));
    lgs_bridge_usb_state(&b, 1, 4); usb.expected=usb.link=4;
    lgs_bridge_pump(&b, send_usb, &usb, 8);
    assert(usb.events[15] == lgs_bridge_usb_packet(msg(0xb0,64,0)));
    lgs_ctl_key(&b.controller, 4, 100); lgs_ctl_key(&b.controller, 4, 0);
    lgs_ctl_pedal(&b.controller, 0);
    lgs_ctl_key(&b.controller, 5, 100); lgs_ctl_key(&b.controller, 5, 0);
    lgs_bridge_pump(&b, send_usb, &usb, 16);
    assert(usb.count == 23 && usb.events[21] == lgs_bridge_usb_packet(msg(0x90,58,100)));
    assert(usb.events[22] == lgs_bridge_usb_packet(msg(0x80,58,0)));
    puts("MIDI bridge: USB link changes, backpressure and safe releases OK");
}
