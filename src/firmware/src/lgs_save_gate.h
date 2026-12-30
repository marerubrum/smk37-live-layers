/* SPDX-License-Identifier: GPL-3.0-only */
/* Caller serializes every operation against USB interface changes. */
#pragma once
#include <stdint.h>
typedef struct { volatile uint8_t pending, reserved, fault; } lgs_save_gate_t;

static void lgs_save_gate_request(lgs_save_gate_t *gate) { gate->pending = 1u; }

/* A reservation covers the entire commit, including verification. */
static int lgs_save_gate_begin(lgs_save_gate_t *gate, uint32_t usb_out_active, uint32_t other_busy)
{
    if (!gate->pending || gate->reserved || gate->fault || usb_out_active || other_busy) return 0;
    gate->pending = 0u; gate->reserved = 1u; return 1;
}

/* A nonzero alternate setting must wait until the reservation is released. */
static int lgs_save_gate_allow_usb(const lgs_save_gate_t *gate, uint32_t alternate)
{ return !alternate || !gate->reserved; }

/* Failed saves remain pending but require an explicit retry. */
static void lgs_save_gate_end(lgs_save_gate_t *gate, uint32_t success)
{
    if (!gate->reserved) return;
    if (!success) { gate->pending = 1u; gate->fault = 1u; }
    gate->reserved = 0u;
}
static int lgs_save_gate_retry(lgs_save_gate_t *gate)
{
    if (gate->reserved || !gate->fault) return 0;
    gate->fault = 0u; return 1;
}
