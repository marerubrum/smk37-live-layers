/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "../firmware/src/lgs_midi_profile.h"

int main(void)
{
    lgs_midi_profile_t p, decoded;
    lgs_midi_profile_stage_t stage = {0};
    uint8_t wire[LGS_MIDI_PROFILE_BYTES];
    static const uint8_t text[] = "123456789";
    lgs_midi_profile_default(&p);
    assert(lgs_midi_profile_valid(&p));
    assert(lgs_midi_profile_encode(&p, 0u, wire, sizeof wire) == sizeof wire);
    assert(wire[0] == 1u && wire[1] == 0u && wire[2] == 1u && wire[3] == 48u);
    assert(wire[6] == 1u && wire[7] == 36u && wire[8] == 10u);
    assert(wire[54] == 1u && wire[55] == 70u && wire[56] == 1u);
    assert(wire[75] == 1u && wire[76] == 102u && wire[77] == 1u);
    assert(wire[96] == 1u && wire[97] == 20u && wire[120] == 1u && wire[121] == 7u);
    assert(wire[123] == 2u && wire[124] == 64u && wire[126] == 1u && wire[127] == 1u && wire[129] == 1u);
    assert(lgs_midi_profile_crc16(text, 9u) == 0x31C3u);
    assert(lgs_midi_profile_decode(&decoded, 0u, wire, sizeof wire));
    assert(!memcmp(&p, &decoded, sizeof p));

    p.pads[0] = (lgs_midi_assignment_t){LGS_MP_CC_TOGGLE, 119u, 3u};
    p.knobs[0] = (lgs_midi_assignment_t){LGS_MP_CC_RELATIVE, 118u, 2u};
    p.faders[0] = (lgs_midi_assignment_t){LGS_MP_DISABLED, 120u, 16u};
    assert(lgs_midi_profile_encode(&p, 3u, wire, sizeof wire) == sizeof wire);
    assert(wire[1] == 3u && wire[6] == 3u && wire[7] == 119u && wire[54] == 2u && wire[96] == 0u);
    assert(lgs_midi_profile_decode(&decoded, 3u, wire, sizeof wire));
    assert(decoded.pads[0].behavior == LGS_MP_CC_TOGGLE && decoded.pads[0].number == 119u && decoded.pads[0].channel == 3u);
    assert(decoded.knobs[0].behavior == LGS_MP_CC_RELATIVE && decoded.knobs[0].number == 118u && decoded.knobs[0].channel == 2u);
    assert(decoded.faders[0].behavior == LGS_MP_DISABLED && decoded.faders[0].channel == 16u);
    assert(!lgs_midi_profile_decode(&decoded, 0u, wire, sizeof wire));

    p.knobs[0].number = 120u;
    assert(!lgs_midi_profile_valid(&p));
    p.knobs[0].number = 118u; p.pad_curve = 4u;
    assert(!lgs_midi_profile_valid(&p));
    p.pad_curve = 0u;
    assert(!lgs_midi_profile_encode(&p, 4u, wire, sizeof wire));
    wire[54] = 3u;
    assert(!lgs_midi_profile_decode(&decoded, 3u, wire, sizeof wire));

    lgs_midi_profile_default(&p);
    assert(lgs_midi_profile_encode(&p, 2u, wire, sizeof wire) == sizeof wire);
    uint16_t crc = lgs_midi_profile_crc16(wire, sizeof wire);
    assert(!lgs_midi_profile_begin(&stage, 0u, 2u, sizeof wire, crc));
    assert(lgs_midi_profile_begin(&stage, 12u, 2u, sizeof wire, crc));
    assert(!lgs_midi_profile_data(&stage, 12u, 1u, wire, 20u));
    assert(!lgs_midi_profile_data(&stage, 11u, 0u, wire, 20u));
    for (uint32_t offset = 0u; offset < sizeof wire; offset += 28u) {
        uint32_t n = sizeof wire - offset;
        if (n > 28u) n = 28u;
        assert(lgs_midi_profile_data(&stage, 12u, offset, wire + offset, n));
    }
    assert(!lgs_midi_profile_finish(&stage, 12u, 1u));
    assert(!stage.active);

    uint8_t colored[LGS_MIDI_PROFILE_COLOR_BYTES];
    lgs_midi_profile_default(&p);
    assert(lgs_midi_profile_encode(&p, 1u, colored, sizeof colored) == LGS_MIDI_PROFILE_BYTES);
    colored[0] = LGS_MIDI_PROFILE_COLOR_SCHEMA;
    for (uint32_t i = LGS_MIDI_PROFILE_BYTES; i < sizeof colored; i++) colored[i] = (uint8_t)(i & 127u);
    uint16_t color_crc = lgs_midi_profile_crc16(colored, sizeof colored);
    assert(lgs_midi_profile_begin(&stage, 15u, 1u, sizeof colored, color_crc));
    for (uint32_t offset = 0; offset < sizeof colored; offset += 28u) {
        uint32_t n = sizeof colored - offset; if (n > 28u) n = 28u;
        assert(lgs_midi_profile_data(&stage, 15u, offset, colored + offset, n));
    }
    assert(lgs_midi_profile_finish(&stage, 15u, 1u));
    assert(!memcmp(stage.bytes + LGS_MIDI_PROFILE_BYTES, colored + LGS_MIDI_PROFILE_BYTES, 48));
    assert(!memcmp(&stage.decoded, &p, sizeof p));
    assert(lgs_midi_profile_begin(&stage, 13u, 2u, sizeof wire, crc));
    for (uint32_t offset = 0u; offset < sizeof wire; offset += 28u) {
        uint32_t n = sizeof wire - offset;
        if (n > 28u) n = 28u;
        assert(lgs_midi_profile_data(&stage, 13u, offset, wire + offset, n));
    }
    assert(lgs_midi_profile_finish(&stage, 13u, 2u));
    assert(!memcmp(&stage.decoded, &p, sizeof p));

    assert(lgs_midi_profile_begin(&stage, 14u, 2u, sizeof wire, (uint16_t)(crc ^ 1u)));
    wire[0] ^= 1u;
    for (uint32_t offset = 0u; offset < sizeof wire; offset += 28u) {
        uint32_t n = sizeof wire - offset;
        if (n > 28u) n = 28u;
        assert(lgs_midi_profile_data(&stage, 14u, offset, wire + offset, n));
    }
    assert(!lgs_midi_profile_finish(&stage, 14u, 2u));
    assert(!stage.active);

    puts("MIDI profile C codec: defaults, wire layout, type mapping, validation and CRC OK");
    return 0;
}
