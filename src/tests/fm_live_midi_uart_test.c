/* SPDX-License-Identifier: GPL-3.0-only */
#include <stdint.h>
#include <assert.h>
#include <stdio.h>
#define RING_PUBLISH() ((void)0)
static uint8_t sent[4096];
static uint32_t sent_count, uart_done = 1;
static int smk_uart1_tx_done(void) { return uart_done; }
static void smk_uart1_tx_put(uint32_t b) { assert(sent_count < sizeof sent); sent[sent_count++] = (uint8_t)b; }
#include "../firmware/src/smk_midi_transport.h"

int main(void)
{
    for (uint32_t i = 0; i < 170; i++) {
        assert(smk_tx_ready()); smk_tx_message(0x90, i & 127u, 100);
    }
    assert(!smk_tx_ready());
    { uint32_t w = smk_tx_w; assert(!smk_tx_try_message(0x90, 1, 2)); assert(smk_tx_w == w); }
    smk_tx_poll();
    assert(sent_count == 1 && sent[0] == 0x90);
    uart_done = 0;
    for (uint32_t i = 0; i < 20; i++) smk_tx_poll();
    assert(sent_count == 1);
    uart_done = 1;
    for (uint32_t i = 1; i < 510; i++) smk_tx_poll();
    assert(sent_count == 510 && smk_tx_ready());
    for (uint32_t i = 0; i < 170; i++) {
        assert(sent[3*i] == 0x90 && sent[3*i+1] == (i & 127u) && sent[3*i+2] == 100);
    }
    assert(smk_tx_try_message(0xc0, 77, 99));
    smk_tx_poll(); smk_tx_poll();
    assert(sent_count == 512 && sent[510] == 0xc0 && sent[511] == 77);
    for (uint32_t i = 0; i < 500; i++) {
        assert(smk_tx_ready()); assert(smk_tx_try_message(0x80, i & 127u, 0));
        smk_tx_poll(); smk_tx_poll(); smk_tx_poll();
        assert(sent[512 + 3*i] == 0x80 && sent[513 + 3*i] == (i & 127u) && sent[514 + 3*i] == 0);
    }
    assert(smk_tx_r == smk_tx_w);
    puts("MIDI UART: bounded capacity, busy handling, channel lengths and ring wrap OK");
}
