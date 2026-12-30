/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdio.h>
#include "../firmware/src/lgs_midi_audio_diag.h"
int main(void)
{
    lgs_diag_clear();
    for (unsigned i=0; i<8000u; i++) lgs_diag_feed(&lgs_diag_usb, 16384, -16384);
    assert(lgs_diag_usb.peak == 16384u && lgs_diag_usb.rms == 16384u && lgs_diag_usb.hold == 16384u);
    assert(lgs_diag_usb.limit == 0u);
    for (unsigned i=0; i<8000u; i++) lgs_diag_feed(&lgs_diag_usb, 0, 0);
    assert(lgs_diag_usb.peak == 0u && lgs_diag_usb.rms == 0u && lgs_diag_usb.hold == 16384u);
    for (unsigned i=0; i<8000u; i++) lgs_diag_feed(&lgs_diag_out, 32767, -32768);
    assert(lgs_diag_out.peak == 32768u && lgs_diag_out.rms >= 32704u);
    assert(lgs_diag_out.limit == 8000u && lgs_diag_out.hold == 32768u);
    lgs_diag_clear();
    assert(!lgs_diag_usb.hold && !lgs_diag_out.limit);
    puts("MIDI audio meters: peak, RMS, hold, full scale and reset OK");
    return 0;
}
