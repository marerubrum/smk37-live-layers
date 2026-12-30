/* SPDX-License-Identifier: GPL-3.0-only */
/* Main-loop bridge. The USB sender must atomically verify the expected link and enqueue. */
#pragma once

typedef struct {
    lgs_controller_t controller;
    uint32_t usb_link;
    uint8_t usb_ready, pumping;
} lgs_midi_bridge_t;

static int lgs_bridge_init(lgs_midi_bridge_t *b, uint32_t key_base)
{
    static const lgs_controller_t empty = {
        .events = {0}, .fader_cc = {0}, .keys = {0}, .pads = {0}, .knobs = {0}, .wheel_sent = {0}
    };
    if (key_base > 91u) return 0;
    b->usb_link = 0;
    b->usb_ready = 0;
    b->pumping = 0u;
    b->controller = empty;
    b->controller.blocked = 1;
    lgs_midi_profile_t profile;
    lgs_midi_profile_default(&profile);
    profile.key_base = (uint8_t)key_base;
    lgs_ctl_profile_set(&b->controller, &profile);
    return 1;
}

/* A new link is a disconnect even when the application never observed the gap. */
static void lgs_bridge_usb_state(lgs_midi_bridge_t *b, uint32_t ready, uint32_t link)
{
    ready = ready != 0;
    if (b->usb_ready && (!ready || b->usb_link != link)) {
        lgs_ctl_transport(&b->controller, 0);
        b->usb_ready = 0;
    }
    b->usb_link = link;
    if (ready && !b->usb_ready) {
        lgs_ctl_transport(&b->controller, 1);
        b->usb_ready = 1;
    }
}

/* All controller-generated messages are MIDI 1.0 channel voice messages. */
typedef int (*lgs_midi_send_fn)(void *context, uint32_t event);
static uint32_t lgs_bridge_usb_packet(uint32_t event)
{
    uint32_t status = event & 255u;
    if (status < 0x80u || status >= 0xf0u) return 0;
    return (status >> 4) | (status << 8) | ((event & 0xffff00u) << 8);
}

static void lgs_bridge_pump(lgs_midi_bridge_t *b, lgs_midi_send_fn usb_send, void *usb_ctx,
                            uint32_t limit)
{
    uint32_t sent = 0;
    if (!usb_send || b->pumping) return;
    b->pumping = 1u;
    if (limit > 32u) limit = 32u;
    while (sent < limit) {
        uint32_t event = lgs_ctl_peek(&b->controller);
        uint32_t ticket = b->controller.read;
        if (!event || !usb_send(usb_ctx, event)) break;
        lgs_ctl_ack(&b->controller, ticket);
        sent++;
    }
    b->pumping = 0u;
}
