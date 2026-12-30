/* SPDX-License-Identifier: GPL-3.0-only */
#pragma once
#define LGS_PRESET_RECORD_BYTES 89u
/* Version 3 keeps the 89-byte transfer: layer reserved bytes carry BPM and drive amount;
 * the first reserved byte carries OFF flags, drive type and the high tone bit, while
 * the unused high six bits of the master-volume word carry the low tone bits.
 * Version 2 remains readable and supplies defaults for the formerly unsaved fields. */
static void lgs_preset_encode(const perf_t *p, const lgs_preset_extra_t *extra, uint8_t out[LGS_PRESET_RECORD_BYTES])
{
    out[0] = 3u;
    for (uint32_t i = 0; i < 3u; i++) {
        const lgline_t *l = &p->line[i]; uint8_t *d = out + 1u + i * 21u;
        d[0] = (uint8_t)l->s.patch; d[1] = (uint8_t)(l->s.patch >> 8);
        memcpy(d + 2, l->s.tw, 4u); memcpy(d + 6, l->s.snd, 4u);
        d[10] = l->origin; d[11] = l->lo; d[12] = l->hi; d[13] = l->vol;
        d[14] = l->flags; d[15] = l->enabled; d[16] = (uint8_t)l->pan;
        d[17] = (uint8_t)l->cents; d[18] = (uint8_t)((uint16_t)l->cents >> 8);
        d[19] = l->cutoff;
        d[20] = i == 0u ? (uint8_t)((extra->reserved & 15u) | (extra->drive_type << 4) | ((extra->drive_tone & 64u) ? 64u : 0u)) : i == 1u ? extra->bpm : extra->drive_amount;
    }
    memcpy(out + 64u, extra->fx, LGS_NFX);
    out[75] = (uint8_t)extra->master; out[76] = (uint8_t)((extra->master >> 8) | ((extra->drive_tone & 63u) << 2));
    for (uint32_t pidx = 0; pidx < 3u; pidx++) for (uint32_t j = 0; j < 4u; j++) out[77u + pidx * 4u + j] = (uint8_t)(extra->voice_revision[pidx] >> (8u * j));
}
static int lgs_preset_decode(perf_t *p, lgs_preset_extra_t *extra, const uint8_t in[LGS_PRESET_RECORD_BYTES])
{
    perf_t next; lgs_preset_extra_t ex; memset(&next, 0, sizeof next); memset(&ex, 0, sizeof ex);
    uint8_t version = in[0];
    if (version != 2u && version != 3u) return 0;
    ex.bpm = 120u; ex.drive_type = 0u; ex.drive_amount = 60u; ex.drive_tone = 90u;
    for (uint32_t i = 0; i < 3u; i++) {
        lgline_t *l = &next.line[i]; const uint8_t *d = in + 1u + i * 21u;
        uint32_t slot, patch = d[0] | (uint32_t)d[1] << 8;
        int32_t pan = d[16] < 128u ? d[16] : (int32_t)d[16] - 256;
        uint32_t raw_cents = d[17] | (uint32_t)d[18] << 8;
        int32_t cents = raw_cents < 32768u ? (int32_t)raw_cents : (int32_t)raw_cents - 65536;
        int32_t oct = d[14] >> LF_OCT_SHIFT & 7u; if (oct > 3) oct -= 8;
        if ((version == 2u ? (i == 0u ? d[20] > 15u : d[20] != 0u) : (i == 0u ? d[20] > 127u : i == 1u ? (d[20] < 40u || d[20] > 240u) : d[20] > 127u)) || d[10] > LGS_NFAV || d[11] > 10u || d[12] > 10u || d[11] > d[12] || d[13] > 127u || d[15] > 1u ||
            pan < -64 || pan > 63 || cents < -100 || cents > 100 || d[19] > 127u ||
            (d[14] >> LF_MOD_SHIFT & 7u) >= MOD_N || oct < -2 || oct > 2) return 0;
        for (uint32_t j = 2u; j < 10u; j++) if (d[j] > 127u) return 0;
        if (patch && !pat_by_id(patch)) {
            lgs_library_voice_t voice;
            if (!lgs_user_patch_slot(patch, &slot) || lgs_user_bank_voice(slot, &voice) != 1) return 0;
        }
        l->s.patch = (uint16_t)patch; memcpy(l->s.tw, d + 2, 4u); memcpy(l->s.snd, d + 6, 4u);
        l->origin = d[10]; l->lo = d[11]; l->hi = d[12]; l->vol = d[13]; l->flags = d[14];
        l->enabled = d[15]; l->pan = (int8_t)pan; l->cents = (int16_t)cents; l->cutoff = d[19];
        if (i == 0u) { ex.reserved = d[20] & 15u; if (version == 3u) ex.drive_type = d[20] >> 4 & 3u; }
        else if (version == 3u && i == 1u) ex.bpm = d[20];
        else if (version == 3u) ex.drive_amount = d[20];
    }
    for (uint32_t i = 0; i < LGS_NFX; i++) { if (in[64u + i] > PDEF[P_CHO_RATE + i].max) return 0; ex.fx[i] = in[64u + i]; }
    ex.master = (uint16_t)(in[75] | (uint32_t)(version == 3u ? in[76] & 3u : in[76]) << 8); if (ex.master > 1023u) return 0;
    if (version == 3u) ex.drive_tone = (uint8_t)((in[76] >> 2) | ((in[21] & 64u) ? 64u : 0u));
    for (uint32_t i = 0; i < 3u; i++) {
        for (uint32_t j = 0; j < 4u; j++) ex.voice_revision[i] |= (uint32_t)in[77u + i * 4u + j] << (8u * j);
        if (lgs_user_patch_slot(next.line[i].s.patch, 0) ? !ex.voice_revision[i] : ex.voice_revision[i] != 0u) return 0;
    }
    *p = next; *extra = ex; return 1;
}
