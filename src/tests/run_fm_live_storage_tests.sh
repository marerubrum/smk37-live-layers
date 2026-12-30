#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
set -eu
cd "$(dirname "$0")/.."
SMK_TEST_DIR=$(mktemp -d "${TMPDIR:-/tmp}/smk-fm-tests.XXXXXXXX")
trap 'rm -rf -- "$SMK_TEST_DIR"' EXIT HUP INT TERM
SMK_HOST_CC=${SMK_HOST_CC:-cc}
for SMK_TEST in fm_live_save_gate_test fm_live_compact_store_test fm_live_library_test fm_live_user_bank_storage_test fm_live_dx7_pack_test \
    fm_live_fanout_test fm_live_midi_bridge_test fm_live_midi_profile_test; do
    "$SMK_HOST_CC" -std=c11 -Wall -Wextra -Werror -Wno-unused-function -fsanitize=undefined \
        -fno-sanitize-recover=all "tests/$SMK_TEST.c" -o "$SMK_TEST_DIR/$SMK_TEST"
    "$SMK_TEST_DIR/$SMK_TEST"
done
"$SMK_HOST_CC" -std=c11 -Wall -Wextra -Werror -Wno-unused-function -fsanitize=undefined \
    -fno-sanitize-recover=all tests/fm_live_usb_playback_test.c -lm -o "$SMK_TEST_DIR/fm_live_usb_playback_test"
"$SMK_TEST_DIR/fm_live_usb_playback_test"
"$SMK_HOST_CC" -std=c11 -Wall -Wextra -Werror -Wno-unused-function -Wno-int-to-pointer-cast \
    -ffunction-sections -fdata-sections -fsanitize=undefined -fno-sanitize-recover=all \
    tests/fm_live_usb_descriptors_test.c -Wl,--gc-sections -o "$SMK_TEST_DIR/fm_live_usb_descriptors_test"
"$SMK_TEST_DIR/fm_live_usb_descriptors_test"
