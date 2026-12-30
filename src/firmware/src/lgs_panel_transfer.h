/* SPDX-License-Identifier: GPL-3.0-only */
#pragma once
typedef struct {
    uint8_t active, ready, tx, slot;
    uint16_t received, crc;
    uint32_t expected;
    uint8_t packed[102];
    perf_t decoded;
    lgs_preset_extra_t extra;
    uint32_t voice_revision[3];
} lgs_panel_transfer_t;
static lgs_panel_transfer_t lgs_panel_transfer;
static uint32_t lgs_panel_deadline;
static volatile uint8_t lgs_preset_live_pending;
static uint32_t lgs_panel_slot_crc(uint32_t slot)
{
    uint8_t record[LGS_PRESET_RECORD_BYTES]; lgs_preset_encode(&db.perf[slot], &db.preset_extra[slot], record);
    return ab_crc32(record, sizeof record);
}
static int lgs_panel_voice_revisions(const perf_t *p, uint32_t revision[3], uint32_t check)
{
    for (uint32_t i = 0; i < 3u; i++) {
        uint32_t slot; lgs_library_voice_t voice;
        if (!lgs_user_patch_slot(p->line[i].s.patch, &slot)) { if (check && revision[i]) return 0; if (!check) revision[i] = 0u; continue; }
        if (lgs_user_bank_voice(slot, &voice) != 1 || (check && revision[i] != voice.revision)) return 0;
        if (!check) revision[i] = voice.revision;
    }
    return 1;
}
static uint32_t lgs_panel_config_frame(uint32_t command, const uint8_t *body, uint32_t length)
{
    uint32_t tx = body && length ? body[0] : 0u, status = 1u;
    if ((lgs_panel_transfer.active || lgs_panel_transfer.ready) && (int32_t)(fm1_ms - lgs_panel_deadline) >= 0)
        memset(&lgs_panel_transfer, 0, sizeof lgs_panel_transfer);
    if (!body || !tx || tx > 127u) return 0u;
    for (uint32_t i = 0; i < length; i++) if (body[i] > 127u) return lgs_midi_profile_ack(command, tx, 1u);
    if (command == 0x60u && length == 2u && body[1] < LGS_NPERF) {
        if (!lgs_store_valid) return lgs_midi_profile_ack(command, tx, 7u);
        if (save_pending) return lgs_midi_profile_ack(command, tx, 3u);
        uint8_t record[LGS_PRESET_RECORD_BYTES], wire[107];
        uint32_t slot = body[1], crc = lgs_panel_slot_crc(slot);
        lgs_preset_encode(&db.perf[slot], &db.preset_extra[slot], record);
        lgs_voice_transfer_u32_7(wire, crc);
        if (ota_pack7(record, sizeof record, wire + 5u) != 102u) return lgs_midi_profile_ack(command, tx, 2u);
        for (uint32_t off = 0; off < sizeof wire; off += 26u) {
            uint32_t n = sizeof wire - off; if (n > 26u) n = 26u;
            uint8_t reply[32] = {(uint8_t)tx, (uint8_t)slot, (uint8_t)(off & 127u), (uint8_t)(off >> 7), (uint8_t)n};
            memcpy(reply + 5u, wire + off, n);
            if (ota_send_msg(0x61u, reply, n + 5u)) return 0u;
        }
        return lgs_midi_profile_ack(command, tx, 0u);
    }
    if (command == 0x62u && length == 25u && body[1] < LGS_NPERF && body[6] <= 15u && body[9] <= 3u && body[14] <= 15u && body[19] <= 15u && body[24] <= 15u) {
        memset(&lgs_panel_transfer, 0, sizeof lgs_panel_transfer);
        lgs_panel_transfer.active = 1u; lgs_panel_transfer.tx = (uint8_t)tx; lgs_panel_transfer.slot = body[1];
        for (uint32_t i = 0; i < 5u; i++) lgs_panel_transfer.expected |= (uint32_t)body[2u + i] << (7u * i);
        lgs_panel_transfer.crc = (uint16_t)(body[7] | (uint32_t)body[8] << 7 | (uint32_t)body[9] << 14);
        for (uint32_t p = 0; p < 3u; p++) for (uint32_t i = 0; i < 5u; i++) lgs_panel_transfer.voice_revision[p] |= (uint32_t)body[10u + p * 5u + i] << (7u * i);
        lgs_panel_deadline = fm1_ms + 30000u; status = 0u;
    } else if (command == 0x63u && length >= 5u) {
        uint32_t off = body[1] | (uint32_t)body[2] << 7, n = body[3];
        if (lgs_panel_transfer.active && tx == lgs_panel_transfer.tx && n == length - 4u && n && n <= 27u && off == lgs_panel_transfer.received && n <= sizeof lgs_panel_transfer.packed - off) {
            memcpy(lgs_panel_transfer.packed + off, body + 4u, n); lgs_panel_transfer.received += (uint16_t)n;
            lgs_panel_deadline = fm1_ms + 30000u; status = 0u;
        } else status = 2u;
    } else if (command == 0x64u && length == 2u) {
        uint8_t record[LGS_PRESET_RECORD_BYTES];
        if (lgs_panel_transfer.active && tx == lgs_panel_transfer.tx && body[1] == lgs_panel_transfer.slot &&
            lgs_panel_transfer.received == sizeof lgs_panel_transfer.packed && lgs_voice_transfer_crc16(lgs_panel_transfer.packed, sizeof lgs_panel_transfer.packed) == lgs_panel_transfer.crc &&
            lgs_scene_unpack7(lgs_panel_transfer.packed, sizeof lgs_panel_transfer.packed, record, sizeof record) == sizeof record &&
            lgs_preset_decode(&lgs_panel_transfer.decoded, &lgs_panel_transfer.extra, record) &&
            !memcmp(lgs_panel_transfer.extra.voice_revision, lgs_panel_transfer.voice_revision, sizeof lgs_panel_transfer.voice_revision) &&
            lgs_panel_voice_revisions(&lgs_panel_transfer.decoded, lgs_panel_transfer.voice_revision, 1u) && lgs_panel_slot_crc(body[1]) == lgs_panel_transfer.expected) {
            lgs_panel_transfer.active = 0u; lgs_panel_transfer.ready = 1u; lgs_panel_deadline = fm1_ms + 30000u; status = 0u;
        } else status = 2u;
    } else if (command == 0x65u && length == 3u) {
        if (!lgs_store_valid) status = 7u;
        else if (lgs_panel_transfer.ready && tx == lgs_panel_transfer.tx && body[1] == lgs_panel_transfer.slot && body[2] <= 1u &&
            lgs_panel_slot_crc(body[1]) == lgs_panel_transfer.expected && lgs_panel_voice_revisions(&lgs_panel_transfer.decoded, lgs_panel_transfer.voice_revision, 1u) && (!perf_filled(&db.perf[body[1]]) || body[2]) && !save_pending) {
            perf_t previous = db.perf[body[1]]; lgs_preset_extra_t previous_extra = db.preset_extra[body[1]];
            db.perf[body[1]] = lgs_panel_transfer.decoded; db.preset_extra[body[1]] = lgs_panel_transfer.extra;
            int rc = lgs_store_commit();
            if (rc != 1) { db.perf[body[1]] = previous; db.preset_extra[body[1]] = previous_extra; }
            else { lgs_panel_transfer.ready = 0u; ui_dirty = 1u; }
            status = rc == 1 ? 0u : rc == 0 ? 3u : 4u;
        } else status = 2u;
    } else if (command == 0x67u && length == 2u) {
        if (lgs_panel_transfer.ready && tx == lgs_panel_transfer.tx && body[1] == lgs_panel_transfer.slot &&
            mode == M_PERF && ov == OV_NONE && !smk_controller_active && engine_quiet() && !fm1_in.notes && !fm1_in.keys &&
            lgs_panel_voice_revisions(&lgs_panel_transfer.decoded, lgs_panel_transfer.voice_revision, 1u)) {
            lgs_preset_live_pending = 1u; return 0u;
        }
        status = 4u;
    } else if (command == 0x66u && length == 1u) {
        if (tx == lgs_panel_transfer.tx) { lgs_preset_live_pending = 0u; memset(&lgs_panel_transfer, 0, sizeof lgs_panel_transfer); }
        return lgs_midi_profile_ack(command, tx, 0u);
    }
    return lgs_midi_profile_ack(command, tx, status);
}
static void lgs_preset_live_service(void)
{
    if (!lgs_preset_live_pending) return;
    uint32_t tx = lgs_panel_transfer.tx, slot = lgs_panel_transfer.slot, status = 4u;
    lgs_preset_live_pending = 0u;
    if (lgs_panel_transfer.ready && mode == M_PERF && ov == OV_NONE && !smk_controller_active && engine_quiet() && !fm1_in.notes && !fm1_in.keys &&
        lgs_panel_voice_revisions(&lgs_panel_transfer.decoded, lgs_panel_transfer.voice_revision, 1u)) {
        preset_apply(&lgs_panel_transfer.decoded, &lgs_panel_transfer.extra, -1);
        lgs_panel_transfer.ready = 0u; status = 0u; say("PC performance applied", COL_GRN, 2500u);
    }
    (void)slot; (void)lgs_midi_profile_ack(0x67u, tx, status);
}
