/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdio.h>
#include "../firmware/src/lgs_save_gate.h"

static unsigned paths;
static void explore(lgs_save_gate_t gate, unsigned stream, unsigned depth)
{
    assert(!(gate.reserved && stream));
    if (!depth) { paths++; return; }
    for (unsigned event = 0; event < 7; event++) {
        lgs_save_gate_t next = gate; unsigned next_stream = stream;
        switch (event) {
        case 0: lgs_save_gate_request(&next); break;
        case 1: (void)lgs_save_gate_begin(&next, stream, 0); break;
        case 2: if (lgs_save_gate_allow_usb(&next, 1)) next_stream = 1; break;
        case 3: next_stream = 0; break;
        case 4: lgs_save_gate_end(&next, 1); break;
        case 5: lgs_save_gate_end(&next, 0); break;
        case 6: (void)lgs_save_gate_retry(&next); break;
        }
        explore(next, next_stream, depth - 1);
    }
}

int main(void)
{
    lgs_save_gate_t g = {0};
    assert(!lgs_save_gate_begin(&g, 0, 0));
    lgs_save_gate_request(&g);
    assert(!lgs_save_gate_begin(&g, 1, 0) && g.pending);
    assert(!lgs_save_gate_begin(&g, 0, 1) && g.pending);
    assert(lgs_save_gate_begin(&g, 0, 0) && g.reserved && !g.pending);
    assert(!lgs_save_gate_allow_usb(&g, 1) && lgs_save_gate_allow_usb(&g, 0));
    assert(!lgs_save_gate_begin(&g, 0, 0));
    lgs_save_gate_request(&g);
    lgs_save_gate_end(&g, 1);
    assert(g.pending && !g.reserved && lgs_save_gate_allow_usb(&g, 1));
    assert(!lgs_save_gate_begin(&g, 1, 0) && g.pending);
    assert(lgs_save_gate_begin(&g, 0, 0));
    lgs_save_gate_end(&g, 0);
    assert(g.pending && !g.reserved && g.fault);
    lgs_save_gate_end(&g, 1);
    assert(g.pending && !lgs_save_gate_begin(&g, 0, 0));
    assert(lgs_save_gate_retry(&g) && !lgs_save_gate_retry(&g));
    assert(lgs_save_gate_begin(&g, 0, 0));
    lgs_save_gate_end(&g, 1);
    assert(!g.pending && !g.reserved);
    explore(g, 0, 7);
    printf("Save gate: %u event sequences; active stream waits, retry and newer request preserved\n", paths);
}
