/* SPDX-License-Identifier: GPL-3.0-only */
/* Independent event ownership per output; all calls are serialized by the caller. */
#pragma once
#define LGS_MIDI_PORTS 2u
typedef struct { lgs_controller_t port[LGS_MIDI_PORTS]; } lgs_midi_fanout_t;
static void lgs_fanout_init(lgs_midi_fanout_t *f)
{
    static const lgs_controller_t empty = {
        .events = {0}, .fader_cc = {0}, .keys = {0}, .pads = {0}, .knobs = {0}, .wheel_sent = {0}
    };
    for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) {
        f->port[p] = empty;
        f->port[p].blocked = 1;
        f->port[p].pad_ch = 9u;
        for (uint32_t i = 0; i < 4u; i++) f->port[p].fader_cc[i] = (uint8_t)(20u + i);
    }
}
static int lgs_fanout_map(lgs_midi_fanout_t *f, uint32_t key_ch, uint32_t pad_ch, const uint32_t cc[4])
{
    if (key_ch > 15u || pad_ch > 15u) return 0;
    for (uint32_t i = 0; i < 4u; i++) if (cc[i] >= 120u || cc[i] == 64u) return 0;
    for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) if (f->port[p].midi) return 0;
    for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) {
        f->port[p].key_ch = (uint8_t)key_ch; f->port[p].pad_ch = (uint8_t)pad_ch;
        if (f->port[p].profile_ready) {
            f->port[p].profile.key_channel = (uint8_t)(key_ch + 1u);
            for (uint32_t i = 0; i < LGS_MIDI_PAD_COUNT; i++) f->port[p].profile.pads[i].channel = (uint8_t)(pad_ch + 1u);
        }
        for (uint32_t i = 0; i < 4u; i++) f->port[p].fader_cc[i] = (uint8_t)cc[i];
        if (f->port[p].profile_ready) for (uint32_t i = 0; i < 4u; i++) f->port[p].profile.faders[i].number = (uint8_t)cc[i];
    }
    return 1;
}
/* Change only while outside MIDI mode; queued releases retain their original notes. */
static int lgs_fanout_key_base(lgs_midi_fanout_t *f, uint32_t first)
{
    if (first > 91u) return 0;
    for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) if (f->port[p].midi) return 0;
    for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) {
        f->port[p].key_base_plus_one = (uint8_t)(first + 1u);
        if (f->port[p].profile_ready) f->port[p].profile.key_base = (uint8_t)first;
    }
    return 1;
}
static void lgs_fanout_transport(lgs_midi_fanout_t *f, uint32_t port, uint32_t connected)
{ if (port < LGS_MIDI_PORTS) lgs_ctl_transport(&f->port[port], connected); }
static void lgs_fanout_mode(lgs_midi_fanout_t *f, uint32_t midi)
{ for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) lgs_ctl_mode(&f->port[p], midi); }
static void lgs_fanout_key(lgs_midi_fanout_t *f, uint32_t key, uint32_t velocity)
{ for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) lgs_ctl_key(&f->port[p], key, velocity); }
static void lgs_fanout_pad(lgs_midi_fanout_t *f, uint32_t pad, uint32_t velocity)
{ for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) lgs_ctl_pad(&f->port[p], pad, velocity); }
static void lgs_fanout_pad_pressures(lgs_midi_fanout_t *f, const uint8_t *pressure)
{ for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) lgs_ctl_pad_pressures(&f->port[p], pressure); }
static void lgs_fanout_pedal(lgs_midi_fanout_t *f, uint32_t down)
{ for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) lgs_ctl_pedal(&f->port[p], down); }
static void lgs_fanout_fader(lgs_midi_fanout_t *f, uint32_t index, uint32_t value)
{ for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) lgs_ctl_fader(&f->port[p], index, value); }
static void lgs_fanout_wheel(lgs_midi_fanout_t *f, uint32_t index, uint32_t value)
{ for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) lgs_ctl_wheel(&f->port[p], index, value); }
static void lgs_fanout_enc(lgs_midi_fanout_t *f, uint32_t index, int32_t steps)
{ for (uint32_t p = 0; p < LGS_MIDI_PORTS; p++) lgs_ctl_enc(&f->port[p], index, steps); }
static uint32_t lgs_fanout_peek(const lgs_midi_fanout_t *f, uint32_t port)
{ return port < LGS_MIDI_PORTS ? lgs_ctl_peek(&f->port[port]) : 0u; }
static uint32_t lgs_fanout_ticket(const lgs_midi_fanout_t *f, uint32_t port)
{ return port < LGS_MIDI_PORTS ? f->port[port].read : 0u; }
static void lgs_fanout_ack(lgs_midi_fanout_t *f, uint32_t port, uint32_t ticket)
{ if (port < LGS_MIDI_PORTS) lgs_ctl_ack(&f->port[port], ticket); }
typedef int (*lgs_midi_send_fn)(void *context, uint32_t event);
/* A sender returns 1 only after accepting the complete event. Never waits. */
static uint32_t lgs_fanout_pump(lgs_midi_fanout_t *f, uint32_t port, lgs_midi_send_fn send, void *context, uint32_t limit)
{
    uint32_t sent = 0;
    if (port >= LGS_MIDI_PORTS || !send) return 0;
    if (limit > 32u) limit = 32u;
    while (sent < limit) {
        uint32_t event = lgs_fanout_peek(f, port), ticket = lgs_fanout_ticket(f, port);
        if (!event || !send(context, event)) break;
        lgs_fanout_ack(f, port, ticket);
        sent++;
    }
    return sent;
}
