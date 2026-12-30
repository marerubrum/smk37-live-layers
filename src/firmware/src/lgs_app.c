/* SPDX-License-Identifier: GPL-3.0-only */
#include <stdint.h>
/* LiveGomezSynth application shell (walking skeleton, T0.7a).
 * Replaces obervave.c as the application unit: the voice/DSP modules of the OberVave code base are reused, the
 * panel/screen/storage glue is new. Contract with platform.c: app_audio() (audio ISR) and app_main() (never returns).
 * No step sequencer (D-50): its five hooks are stubbed in lgs_seq_stub.h. */
static volatile unsigned smk_controller_active;
static volatile uint8_t smk_midi_audio_mono;
#include "lgs_midi_gain.h"
static lgs_midi_gain_t lgs_midi_gain = {4096, 32768, 0u};
#define LGS_USB_PLAYBACK_MONO (smk_controller_active && smk_midi_audio_mono)
#include "lgs_midi_audio_diag.h"
#define LGS_AUDIO_DIAG_ACTIVE lgs_midi_audio_diag_active
#define LGS_AUDIO_DIAG_USB(l,r) lgs_diag_feed(&lgs_diag_usb, (l), (r))
#define LGS_AUDIO_DIAG_MIX(l,r) lgs_diag_feed(&lgs_diag_mix, (l), (r))
#define SMK_CONTROLLER_ACTIVE smk_controller_active
static void app_idle(void);
static void lgs_keys_service(void);
static int lgs_midi_bridge_poll(void);
static void lgs_midi_idle_pump(void);
static void lgs_scene_apply_service(void);
static uint32_t lgs_preset_voice_mask(uint32_t slot);
#define LGS_PRESET_VOICE_MASK(slot) lgs_preset_voice_mask(slot)
#if !defined(OBV_WASM) && !defined(OBV_HOST)
#define LGS_APP_MIDI_CONFIG 1
static int lgs_app_midi_config_frame(uint32_t command, const uint8_t *body, uint32_t length);
static uint32_t lgs_user_voice_config_frame(uint32_t command, const uint8_t *body, uint32_t length);
static uint32_t lgs_panel_config_frame(uint32_t command, const uint8_t *body, uint32_t length);
static uint32_t lgs_debug_config_frame(const uint8_t *body, uint32_t length);
static uint32_t lgs_cpu_debug_config_frame(const uint8_t *body, uint32_t length);
static uint32_t lgs_cpu_split_config_frame(const uint8_t *body, uint32_t length);
static uint32_t lgs_cpu_session_frame(const uint8_t *body, uint32_t length);
static uint32_t lgs_favorite_config_frame(uint32_t command, const uint8_t *body, uint32_t length);
#endif
#define LCD_IDLE() app_idle()
#if !defined(OBV_HOST) && !defined(OBV_WASM)
#include "lgs_cpu_session.h"
static void lgs_cpu_irq_finish(uint32_t started);
#endif
#include "platform.c"
#include "obv_dsp.h"
#include "smk_wheel.h"
#include "obv_params.h"
#include "obv_fx.h"
#include "smk_midi_routes.h"
#include "obv_engine.h"
#include "lgs_seq_stub.h"
#include "obv_patches.h"

static void fmt_u(char *s, uint32_t v)          /* decimal, no leading zeros */
{
    char b[12];
    uint32_t i = 0, j = 0;
    do { b[i++] = (char)('0' + v % 10u); v /= 10u; } while (v);
    while (i) s[j++] = b[--i];
    s[j] = 0;
}
static uint32_t slen(const char *s) { uint32_t n = 0; while (s[n]) n++; return n; }
static void scat(char *d, const char *s) { d += slen(d); while ((*d++ = *s++)) ; }

static void app_audio(int32_t *out, uint32_t n)
{
#ifndef OBV_HOST
    uint32_t t0 = fm1_ticks();
#endif
#if OBV_VOICE_HW && !defined(OBV_HOST)
    if (b2_latched) { memset(out, 0, n * 2u * sizeof *out); return; }
#endif
    engine_audio(out, n);
#ifndef OBV_HOST
    uac_playback_mix(out, n);       /* host return is a final mixer lane, after synth effects */
#endif
#ifndef OBV_HOST
    ui_render_us = (fm1_ticks() - t0) / FM1_TICKS_PER_US;
    ui_render_budget_us = n * 1000000u / FS;
    if (ui_render_us > ui_render_peak_us) ui_render_peak_us = ui_render_us;
    if (ui_render_us > ui_render_budget_us) ui_render_overruns++;
#if !defined(OBV_WASM)
    if (lgs_cpu_active) {
        uint32_t voices = 0, release = 0;
        for (uint32_t v = 0; v < NV; v++) if (vc[v].gate || vc[v].ae.stage != E_IDLE) {
            voices++; if (!vc[v].gate) release++;
        }
        lgs_cpu_sample(ui_render_us, ui_render_budget_us, lgs_cpu_group_ticks / FM1_TICKS_PER_US,
                       voices, release, lgs_cpu_fx_state, fx_clearing);
        if ((uint32_t)(fm1_ms - lgs_cpu_started_ms) >= 120000u) lgs_cpu_active = 0u;
    }
#endif
#endif
}

#if !defined(OBV_HOST) && !defined(OBV_WASM)
static void lgs_cpu_irq_finish(uint32_t started)
{
    uint32_t us = (fm1_ticks() - started) / FM1_TICKS_PER_US;
    lgs_cpu_stats.irq_blocks = lgs_cpu_add(lgs_cpu_stats.irq_blocks, 1u);
    lgs_cpu_stats.irq_sum_us = lgs_cpu_add(lgs_cpu_stats.irq_sum_us, us);
    if (us > lgs_cpu_stats.irq_peak_us) lgs_cpu_stats.irq_peak_us = us;
    if (us >= HALF_FRAMES * 1000000u / FS) lgs_cpu_stats.irq_over100 = lgs_cpu_add(lgs_cpu_stats.irq_over100, 1u);
}
#endif

static void app_idle(void) { lgs_keys_service(); lgs_midi_idle_pump(); }   /* the keys are served while a screen transfer goes out (lcd.c) */
#ifdef OBV_HOST
static void host_dump(void) {}                  /* (tests/host.c: the script's DUMP event) */
#endif

/* The SMKSYNTH bank backup/restore session (smk_backup.h) never starts in this build: it belongs to the old data layout. */
static int b1_can_begin(void) { return 0; }

#define KEY0 53u                                /* keybed key 0 = F3 */
#define KEY_VEL(k) fm1_in.key_vel[SMK_KEY_F3 + (k)]
#include "lgs_velocity.h"
#include "lgs_controller.h"
#include "lgs_midi_bridge.h"
#include "lgs_output_mix.h"
#include "lgs_input.h"

#include "lgs_ab.h"
#include "lgs_user_bank_storage.h"

static smk_pw_t smk_pitch_calibration;

#include "lgs_flavors.h"
#include "lgs_engine_adapter.h"
#include "lgs_eng_fm2.h"
#include "lgs_eng_org.h"
#include "lgs_eng_fm6.h"
#include "lgs_eng_voc.h"

static lgs_midi_bridge_t lgs_midi_bridge;
static uint8_t lgs_midi_bridge_ready;

static int lgs_midi_usb_send(void *context, uint32_t event)
{
    uint32_t link = *(const uint32_t *)context;
    return midi_out_try_link(lgs_bridge_usb_packet(event), link);
}

static void lgs_midi_bridge_init(void)
{
    lgs_midi_bridge_ready = (uint8_t)lgs_bridge_init(&lgs_midi_bridge, 48u);
}

static int lgs_midi_bridge_poll(void)
{
    static uint32_t previous_link = UINT32_MAX;
    static int previous_ready = -1;
    uint32_t link, ready;
    int changed;
    if (!lgs_midi_bridge_ready) return 0;
    link = midi_out_link_id();
    ready = usb.config && !usb.suspended;
    changed = link != previous_link || (int)ready != previous_ready;
    previous_link = link;
    previous_ready = (int)ready;
    lgs_bridge_usb_state(&lgs_midi_bridge, ready, link);
    lgs_bridge_pump(&lgs_midi_bridge, lgs_midi_usb_send, &link, 12u);
    return changed;
}

/* Preserve normal link-change handling; enqueue checks the link again atomically. */
static void lgs_midi_idle_pump(void)
{
    lgs_midi_bridge_t *b = &lgs_midi_bridge;
    uint32_t link;
    if (!smk_controller_active || !lgs_midi_bridge_ready || !b->usb_ready || !b->controller.connected ||
        b->controller.read == b->controller.write || !usb.config || usb.suspended) return;
    link = midi_out_link_id();
    if (link != b->usb_link) return;
    lgs_bridge_pump(b, lgs_midi_usb_send, &link, 12u);
}

#include "lgs_ui.h"
#include "lgs_live_layers.h"

#if !defined(OBV_WASM) && !defined(OBV_HOST)
#include "lgs_favorites.h"
static uint32_t lgs_debug_config_frame(const uint8_t *body, uint32_t length)
{
    uint8_t response[31];
    if (!body || length != 1u || !body[0] || body[0] > 127u) return 0u;
    lgs_debug_snapshot(response, body[0]);
    return ota_send_msg(0x54u, response, sizeof response) == 0;
}

static void lgs_debug_u28(uint8_t *out, uint32_t value)
{
    if (value > 0x0fffffffu) value = 0x0fffffffu;
    for (uint32_t i = 0; i < 4u; i++) out[i] = (uint8_t)((value >> (7u * i)) & 127u);
}

/* Request: transaction, operation (0 read, 1 start, 2 stop), page/group. */
static uint32_t lgs_cpu_session_frame(const uint8_t *body, uint32_t length)
{
    uint8_t response[31] = {0};
    lgs_cpu_stats_t s;
    uint32_t values[6] = {0};
    uint8_t active, op, page;
    if (!body || length != 3u || !body[0] || body[0] > 127u) return 0u;
    op = body[1]; page = body[2];
    if (op > 2u || (op == 1u && page > 4u) || (op == 0u && page > 4u)) return 0u;
    fm1_irq_off();
    if (op == 1u) {
        lgs_cpu_active = 0u;
        memset(&lgs_cpu_stats, 0, sizeof lgs_cpu_stats);
        lgs_cpu_group = page; lgs_cpu_stats.group = page;
        lgs_cpu_started_ms = fm1_ms; lgs_cpu_active = 1u;
    } else if (op == 2u) lgs_cpu_active = 0u;
    s = lgs_cpu_stats; active = lgs_cpu_active;
    fm1_irq_on();
    response[0] = body[0]; response[1] = 1u; response[2] = active; response[3] = s.group;
    response[4] = op == 0u ? page : 0u;
    if (response[4] == 0u) {
        values[0]=s.blocks; values[1]=s.sum_us; values[2]=s.peak_us;
        values[3]=s.over80; values[4]=s.over90; values[5]=s.over100;
    } else if (response[4] == 1u) {
        values[0]=s.group_samples; values[1]=s.group_sum_us; values[2]=s.group_peak_us;
        values[3]=s.active_blocks; values[4]=s.release_blocks; values[5]=s.clearing_blocks;
    } else if (response[4] == 2u) {
        for (uint32_t i=0; i<4u; i++) values[i]=s.fx_blocks[i];
        values[4]=s.worker_jobs; values[5]=s.fallbacks;
    } else if (response[4] == 3u) {
        values[0]=s.max_voices; values[1]=s.max_release; values[2]=s.fx_state;
        values[3]=HALF_FRAMES * 1000000u / FS;
        values[4]=s.worker_peak_us; values[5]=s.wait_peak_us;
    } else {
        values[0]=s.irq_blocks; values[1]=s.irq_sum_us; values[2]=s.irq_peak_us; values[3]=s.irq_over100;
    }
    for (uint32_t i=0; i<6u; i++) lgs_debug_u28(response + 5u + 4u*i, values[i]);
    return ota_send_msg(0x5Au, response, 29u) == 0;
}

static uint32_t lgs_cpu_debug_config_frame(const uint8_t *body, uint32_t length)
{
    uint8_t response[30] = {0};
    if (!body || length != 1u || !body[0] || body[0] > 127u) return 0u;
    response[0] = body[0]; response[1] = 1u;
    response[2] = fm1_mc_on != 0u; response[3] = fm1_mc_lost; response[4] = fm1_mc_barred() != 0;
    lgs_debug_u28(response + 5u, mc_jobs); lgs_debug_u28(response + 9u, mc_fallbacks);
    lgs_debug_u28(response + 13u, mc_fm_voices); lgs_debug_u28(response + 17u, mc_analog_voices);
    lgs_debug_u21(response + 21u, mc_worker_peak_ticks / FM1_TICKS_PER_US);
    lgs_debug_u21(response + 24u, fm1_mc_max_ticks / FM1_TICKS_PER_US);
    lgs_debug_u21(response + 27u, fm1_core1_fault.count);
    return ota_send_msg(0x56u, response, sizeof response) == 0;
}

static uint32_t lgs_cpu_split_config_frame(const uint8_t *body, uint32_t length)
{
    uint8_t response[5] = {0, 1u, 0, 0, 0};
    if (!body || length != 3u || !body[0] || body[0] > 127u) return 0u;
    response[0] = body[0];
    if (body[1] > 1u) response[2] = 2u;
    else if (body[1] == 1u) response[2] = mc_debug_set_split(body[2]);
    response[3] = lgs_diagnostic_voices ? mc_debug_split : 0u;
    response[4] = lgs_diagnostic_voices != 0u;
    return ota_send_msg(0x58u, response, sizeof response) == 0;
}

static lgs_midi_profile_stage_t lgs_midi_profile_stage;
static uint8_t lgs_midi_profile_staged, lgs_midi_profile_staged_slot, lgs_midi_profile_staged_tx;
static uint32_t lgs_midi_profile_stage_deadline;
static int lgs_midi_profile_ack(uint32_t command, uint32_t transaction, uint32_t status);
typedef struct {
    uint8_t active, ready, transaction, slot, confirmed_used;
    uint32_t confirmed_revision, confirmed_scenes;
    uint16_t received, crc;
    uint8_t packed[128];
} lgs_voice_transfer_t;
static lgs_voice_transfer_t lgs_voice_transfer;
static uint32_t lgs_voice_transfer_deadline;


static uint16_t lgs_voice_transfer_crc16(const uint8_t *bytes, uint32_t n)
{
    uint32_t crc = 0u;
    while (n--) {
        crc ^= (uint32_t)*bytes++ << 8;
        for (uint32_t i = 0; i < 8u; i++) crc = (crc & 0x8000u) ? ((crc << 1) ^ 0x1021u) & 0xffffu : (crc << 1) & 0xffffu;
    }
    return (uint16_t)crc;
}

static void lgs_voice_transfer_u32_7(uint8_t *out, uint32_t value)
{ for (uint32_t i = 0; i < 5u; i++) out[i] = (uint8_t)(value >> (7u * i)) & 0x7fu; }

static int lgs_voice_transfer_inspect(uint32_t transaction, uint32_t slot)
{
    uint32_t used, revision, scenes;
    uint8_t body[10];
    if (transaction < 1u || transaction > 127u || slot >= LGS_COMPACT_VOICES ||
        !lgs_user_bank_inspect(slot, &used, &revision, &scenes)) return 0;
    body[0] = (uint8_t)transaction; body[1] = (uint8_t)slot; body[2] = (uint8_t)used;
    lgs_voice_transfer_u32_7(body + 3u, revision);
    body[8] = scenes & 127u; body[9] = (scenes >> 7) & 127u;
    return ota_send_msg(0x43u, body, sizeof body) == 0;
}

static int lgs_voice_transfer_read(uint32_t transaction, uint32_t slot)
{
    lgs_library_voice_t voice;
    if (transaction < 1u || transaction > 127u || slot >= LGS_COMPACT_VOICES || lgs_user_bank_voice(slot, &voice) != 1)
        return lgs_midi_profile_ack(0x49u, transaction, 1u);
    for (uint32_t offset = 0; offset < sizeof voice.packed; offset += 27u) {
        uint32_t count = sizeof voice.packed - offset;
        if (count > 27u) count = 27u;
        uint8_t body[32] = {(uint8_t)transaction, (uint8_t)slot, offset & 127u, (offset >> 7) & 127u, (uint8_t)count};
        memcpy(body + 5u, voice.packed + offset, count);
        if (ota_send_msg(0x4Au, body, count + 5u)) return 0;
    }
    return lgs_midi_profile_ack(0x49u, transaction, 0u);
}

static uint32_t lgs_user_voice_config_frame(uint32_t command, const uint8_t *body, uint32_t length)
{
    uint32_t transaction = length ? body[0] : 0u, status = 1u;
    if ((lgs_voice_transfer.active || lgs_voice_transfer.ready) && (int32_t)(fm1_ms - lgs_voice_transfer_deadline) >= 0)
        memset(&lgs_voice_transfer, 0, sizeof lgs_voice_transfer);
    if (command == 0x40u && !length) {
        const uint8_t caps[10] = {0x46u,0x4du,0x4cu,1u,1u,LGS_COMPACT_VOICES,LGS_LIBRARY_SCENES,128u,1u,lgs_user_bank_valid};
        return ota_send_msg(0x41u, caps, sizeof caps) == 0;
    }
    if (!body && length) return 0u;
    if (command == 0x42u && length == 2u) return lgs_voice_transfer_inspect(body[0], body[1]);
    if (command == 0x49u && length == 2u) return lgs_voice_transfer_read(body[0], body[1]);
    if (command == 0x44u && length == 7u) {
        uint32_t size = body[2] | (uint32_t)body[3] << 7;
        uint32_t crc = body[4] | (uint32_t)body[5] << 7 | (uint32_t)body[6] << 14;
        if (transaction >= 1u && transaction <= 127u && body[1] < LGS_COMPACT_VOICES && size == 128u && crc <= 0xffffu) {
            memset(&lgs_voice_transfer, 0, sizeof lgs_voice_transfer);
            lgs_voice_transfer.active = 1u; lgs_voice_transfer.transaction = (uint8_t)transaction;
            lgs_voice_transfer.slot = body[1]; lgs_voice_transfer.crc = (uint16_t)crc; lgs_voice_transfer_deadline = fm1_ms + 30000u; status = 0u;
        }
    } else if (command == 0x45u && length >= 5u) {
        uint32_t offset = body[1] | (uint32_t)body[2] << 7, count = body[3];
        if (lgs_voice_transfer.active && transaction == lgs_voice_transfer.transaction && count == length - 4u &&
            count && count <= 27u && offset == lgs_voice_transfer.received && count <= 128u - offset) {
            uint32_t valid = 1u;
            for (uint32_t i = 0; i < count; i++) if (body[4u + i] > 127u) valid = 0u;
            if (valid) { memcpy(lgs_voice_transfer.packed + offset, body + 4u, count); lgs_voice_transfer.received += (uint16_t)count; lgs_voice_transfer_deadline = fm1_ms + 30000u; status = 0u; }
            else status = 2u;
        } else status = 2u;
    } else if (command == 0x46u && length == 2u) {
        uint8_t unpacked[156], repacked[128];
            uint32_t used = 0u;
            if (lgs_voice_transfer.active && transaction == lgs_voice_transfer.transaction && body[1] == lgs_voice_transfer.slot &&
            lgs_voice_transfer.received == 128u && lgs_voice_transfer_crc16(lgs_voice_transfer.packed, 128u) == lgs_voice_transfer.crc) {
            fm6_unpack(lgs_voice_transfer.packed, unpacked);
            if (lgs_dx7_pack(unpacked, repacked) && !memcmp(repacked, lgs_voice_transfer.packed, 128u) &&
                lgs_user_bank_inspect(lgs_voice_transfer.slot, &used, &lgs_voice_transfer.confirmed_revision, &lgs_voice_transfer.confirmed_scenes)) {
                lgs_voice_transfer.confirmed_used = (uint8_t)used; lgs_voice_transfer.ready = 1u; lgs_voice_transfer.active = 0u; lgs_voice_transfer_deadline = fm1_ms + 30000u; status = 0u;
            } else status = 3u;
        } else status = 3u;
    } else if (command == 0x47u && length == 3u) {
        uint32_t used, revision, scenes;
        if (lgs_voice_transfer.ready && transaction == lgs_voice_transfer.transaction && body[1] == lgs_voice_transfer.slot && body[2] <= 1u &&
            lgs_user_bank_inspect(body[1], &used, &revision, &scenes) && used == lgs_voice_transfer.confirmed_used &&
            revision == lgs_voice_transfer.confirmed_revision && scenes == lgs_voice_transfer.confirmed_scenes &&
            (!used || body[2]) && flash_ok && engine_quiet() && !fm1_in.notes && !fm1_in.keys && usb_audio_save_begin()) {
            fm1_wdt_feed();
            int rc = lgs_user_bank_store_voice_at(lgs_voice_transfer.packed, body[1], body[2]);
            usb_audio_save_end();
            status = rc >= 0 ? 0u : ((rc == -2 || rc == -3) ? 5u : 6u);
            if (!status) lgs_voice_transfer.ready = 0u;
        } else status = 4u;
    } else if (command == 0x48u && length == 1u) {
        if (transaction == lgs_voice_transfer.transaction) memset(&lgs_voice_transfer, 0, sizeof lgs_voice_transfer);
        return lgs_midi_profile_ack(command, transaction, 0u);
    }
    return lgs_midi_profile_ack(command, transaction, status);
}

static uint32_t lgs_scene_unpack7(const uint8_t *in, uint32_t n, uint8_t *out, uint32_t cap)
{
    uint32_t acc = 0u, bits = 0u, count = 0u;
    for (uint32_t i = 0; i < n; i++) {
        if (in[i] > 127u) return UINT32_MAX;
        acc |= (uint32_t)in[i] << bits; bits += 7u;
        if (bits >= 8u) { if (count >= cap) return UINT32_MAX; out[count++] = (uint8_t)acc; acc >>= 8u; bits -= 8u; }
    }
    return bits && acc ? UINT32_MAX : count;
}

static int lgs_midi_profile_ack(uint32_t command, uint32_t transaction, uint32_t status)
{
    uint8_t body[3] = {(uint8_t)command, (uint8_t)transaction, (uint8_t)status};
    return ota_send_msg(0x27u, body, sizeof body) == 0;
}

#include "lgs_panel_transfer.h"
static void lgs_scene_apply_service(void) { lgs_preset_live_service(); }

static uint32_t lgs_favorite_config_frame(uint32_t command, const uint8_t *body, uint32_t length)
{
    if (!body || length < 2u || !body[0] || body[0] > 127u || body[1] >= 128u) return 0u;
    uint32_t tx = body[0], slot = body[1];
    if (command == 0x5cu && length == 2u) {
        uint32_t patch = db.fav[slot], crc = ab_crc32(db.fav, sizeof db.fav);
        uint8_t reply[11] = {(uint8_t)tx, (uint8_t)slot, patch & 127u, (patch >> 7) & 127u, (patch >> 14) & 127u};
        for (uint32_t i = 0; i < 5u; i++) reply[5u + i] = (uint8_t)((crc >> (7u * i)) & 127u);
        reply[10] = 1u;
        return ota_send_msg(0x5du, reply, sizeof reply) == 0;
    }
    if (command == 0x5eu && (length == 12u || length == 13u)) {
        uint32_t op = body[2], other = body[3], patch = body[4] | (uint32_t)body[5] << 7 | (uint32_t)body[6] << 14, expected = 0u;
        if (body[11] > 15u || (length == 13u && body[12] != 1u)) return lgs_midi_profile_ack(command, tx, 1u);
        for (uint32_t i = 0; i < 5u; i++) expected |= (uint32_t)body[7u + i] << (7u * i);
        if (expected != ab_crc32(db.fav, sizeof db.fav)) return lgs_midi_profile_ack(command, tx, 2u);
        if (save_pending) return lgs_midi_profile_ack(command, tx, 3u);
        if (!lgs_store_valid && length != 13u) return lgs_midi_profile_ack(command, tx, 7u);
        if (op > 1u || (op == 1u && other >= 128u) || patch > 65535u) return lgs_midi_profile_ack(command, tx, 1u);
        if (!op && patch && !pat_by_id(patch)) {
            uint32_t user_slot; lgs_library_voice_t voice;
            if (!lgs_user_patch_slot(patch, &user_slot) || lgs_user_bank_voice(user_slot, &voice) != 1) return lgs_midi_profile_ack(command, tx, 1u);
        }
        uint16_t previous = db.fav[slot], previous_other = db.fav[other];
        if (!lgs_favorites_edit(db.fav, LGS_NFAV, slot, op, other, patch, expected)) return lgs_midi_profile_ack(command, tx, 2u);
        int rc = lgs_store_commit();
        if (rc != 1) { db.fav[slot] = previous; db.fav[other] = previous_other; }
        else ui_dirty = 1u;
        return lgs_midi_profile_ack(command, tx, rc == 1 ? 0u : rc == 0 ? 3u : 4u);
    }
    return lgs_midi_profile_ack(command, tx, 1u);
}

static void lgs_midi_profile_apply(uint32_t slot)
{
    lgs_midi_profile_t *p = &lgs_midi_profile_stage.decoded;
    lgs_ctl_profile_set(&lgs_midi_bridge.controller, p);
    if (lgs_midi_profile_stage.length == LGS_MIDI_PROFILE_COLOR_BYTES)
        memcpy(midi_active_colors, lgs_midi_profile_stage.bytes + LGS_MIDI_PROFILE_BYTES, sizeof midi_active_colors);
    else
        memcpy(midi_active_colors, db.pad_colors[slot], sizeof midi_active_colors);
    midi_profile_active_slot = (uint8_t)slot;
    midi_vel_key = p->key_curve;
    midi_vel_pad = p->pad_curve;
    midi_rpn_pending = 1u;
    lgs_velocity_curves_set(midi_vel_key, midi_vel_pad);
    oct_shift = 0;
    ui_dirty = 1u;
}

static int lgs_app_midi_config_frame(uint32_t command, const uint8_t *body, uint32_t length)
{
    uint32_t transaction = length ? body[0] : 0u;
    uint32_t status = 1u;
    if (!body && length) return 0;
    if (lgs_midi_profile_stage.active && (int32_t)(fm1_ms - lgs_midi_profile_stage_deadline) >= 0) {
        lgs_midi_profile_stage.active = 0u;
        lgs_midi_profile_staged = 0u;
    }
    if (command == 0x20u && length == 0u) {
        const uint8_t caps[8] = {0x46u, 0x4Du, 0x4Cu, 1u, LGS_MIDI_PROFILE_COLOR_SCHEMA, LGS_MIDI_PROFILE_COUNT,
                                 LGS_MIDI_PROFILE_COLOR_BYTES & 127u, LGS_MIDI_PROFILE_COLOR_BYTES >> 7};
        return ota_send_msg(0x21u, caps, sizeof caps) == 0;
    }
    if (command == 0x29u && length == 2u) {
        uint8_t bytes[LGS_MIDI_PROFILE_COLOR_BYTES];
        uint32_t slot = body[1];
        if (transaction < 1u || slot >= LGS_MIDI_PROFILE_COUNT ||
            !lgs_midi_profile_encode(&db.midi_profiles[slot], slot, bytes, sizeof bytes)) return lgs_midi_profile_ack(command, transaction, 1u);
        bytes[0] = LGS_MIDI_PROFILE_COLOR_SCHEMA;
        memcpy(bytes + LGS_MIDI_PROFILE_BYTES, db.pad_colors[slot], sizeof db.pad_colors[slot]);
        for (uint32_t offset = 0; offset < sizeof bytes; offset += 27u) {
            uint32_t count = sizeof bytes - offset;
            if (count > 27u) count = 27u;
            uint8_t response[32] = {(uint8_t)transaction, (uint8_t)slot, offset & 127u, (offset >> 7) & 127u, (uint8_t)count};
            for (uint32_t i = 0; i < count; i++) response[5u + i] = bytes[offset + i];
            if (ota_send_msg(0x2Au, response, count + 5u)) return 0;
        }
        return lgs_midi_profile_ack(command, transaction, 0u);
    } else if (command == 0x22u && length == 7u) {
        uint32_t size = body[2] | (uint32_t)body[3] << 7;
        uint32_t crc = body[4] | (uint32_t)body[5] << 7 | (uint32_t)body[6] << 14;
        status = lgs_midi_profile_begin(&lgs_midi_profile_stage, body[0], body[1], size, crc) ? 0u : 1u;
        if (!status) { lgs_midi_profile_staged = 0u; lgs_midi_profile_stage_deadline = fm1_ms + 5000u; }
    } else if (command == 0x23u && length >= 5u) {
        uint32_t offset = body[1] | (uint32_t)body[2] << 7;
        uint32_t count = body[3];
        status = count == length - 4u && lgs_midi_profile_data(&lgs_midi_profile_stage, body[0], offset, body + 4u, count) ? 0u : 2u;
        if (!status) lgs_midi_profile_stage_deadline = fm1_ms + 5000u;
    } else if (command == 0x24u && length == 2u) {
        status = lgs_midi_profile_finish(&lgs_midi_profile_stage, body[0], body[1]) ? 0u : 3u;
        if (!status) {
            lgs_midi_profile_staged = 1u;
            lgs_midi_profile_staged_slot = body[1];
            lgs_midi_profile_staged_tx = body[0];
        }
    } else if (command == 0x25u && length == 2u) {
        status = midi_vel_config ? 5u : lgs_midi_profile_staged && body[0] == lgs_midi_profile_staged_tx && body[1] == lgs_midi_profile_staged_slot ? 0u : 4u;
        if (!status) lgs_midi_profile_apply(body[1]);
    } else if (command == 0x26u && length == 2u) {
        if (midi_vel_config) status = 5u;
        else if (!lgs_midi_profile_staged || body[0] != lgs_midi_profile_staged_tx || body[1] != lgs_midi_profile_staged_slot) status = 4u;
        else {
            lgs_midi_profile_t previous = db.midi_profiles[body[1]];
            uint8_t previous_colors[16][3];
            memcpy(previous_colors, db.pad_colors[body[1]], sizeof previous_colors);
            uint8_t previous_slot = db.midi_profile_selected;
            uint8_t previous_dirty = db_dirty, previous_pending = save_pending;
            db.midi_profiles[body[1]] = lgs_midi_profile_stage.decoded;
            if (lgs_midi_profile_stage.length == LGS_MIDI_PROFILE_COLOR_BYTES)
                memcpy(db.pad_colors[body[1]], lgs_midi_profile_stage.bytes + LGS_MIDI_PROFILE_BYTES, sizeof previous_colors);
            db.midi_profile_selected = body[1];
            save_request();
            int rc = lgs_store_commit();
            if (rc == 1) {
                save_pending = 0u;
                lgs_midi_profile_apply(body[1]);
                status = 0u;
            } else {
                db.midi_profiles[body[1]] = previous;
                memcpy(db.pad_colors[body[1]], previous_colors, sizeof previous_colors);
                db.midi_profile_selected = previous_slot;
                db_dirty = previous_dirty;
                save_pending = previous_pending;
                status = rc == 0 ? 5u : 6u;
            }
        }
    } else if (command == 0x28u && length == 1u) {
        lgs_midi_profile_abort(&lgs_midi_profile_stage, transaction);
        if (lgs_midi_profile_staged && lgs_midi_profile_staged_tx == transaction) lgs_midi_profile_staged = 0u;
        return lgs_midi_profile_ack(command, transaction, 0u);
    }
    return lgs_midi_profile_ack(command, transaction, status);
}
#endif

#if defined(OBV_WASM) || defined(OBV_HOST)
static void lgs_scene_apply_service(void) {}
#endif

#ifdef OBV_HOST
static void host_custom_voice(uint32_t part, uint32_t slot)
{
    if (part < 3u && slot < FM6_NDX && lgs_user_bank_host_set_voice(slot, FM6_DX[slot])) {
        sound_t sound; memset(&sound, 0, sizeof sound);
        sound_defaults(&sound, LGS_USER_PATCH_BASE + slot);
        part_apply(part, &sound, 99u);
        printf("USERVOICE part=%u slot=%u ok=1\n", part, slot);
    } else printf("USERVOICE part=%u slot=%u ok=0\n", part, slot);
}
#endif

#if !defined(OBV_HOST) || defined(LGS_MC_HOST_TEST)
static void mc_save_voice(unsigned i)
{
    mc_private_voice[i] = vc[i];
    if (obv_voice_engine[i] == OBV_FM6) fm6_notes[NV + i] = fm6_notes[i];
    else if (pt[vc[i].part].w1 == W_SUPER) { mc_private_super[i] = super_state[i]; mc_private_plain[i] = super_plain_state[i]; }
}
static void mc_commit_voice(unsigned i)
{
    vc[i] = mc_private_voice[i];
    if (obv_voice_engine[i] == OBV_FM6) fm6_notes[i] = fm6_notes[NV + i];
    else if (pt[vc[i].part].w1 == W_SUPER) { super_state[i] = mc_private_super[i]; super_plain_state[i] = mc_private_plain[i]; }
    else super_state[i].active = 0;
}
static void mc_render_voice(unsigned i, int32_t *out)
{
    if (obv_voice_engine[i] == OBV_FM6) lgs_voice_render_state(&mc_private_voice[i], out, i, NV + i);
    else voice_render_state(&mc_private_voice[i], out, &mc_private_super[i], &mc_private_plain[i]);
}
#endif
static void app_main(void)
{
    engine_init();
    lgs_midi_bridge_init();
    lgs_ui_init();
    for (;;) {
        platform_poll();
        lgs_frame();
    }
}
