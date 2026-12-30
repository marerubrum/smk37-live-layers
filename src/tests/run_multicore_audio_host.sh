#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
set -eu
cd "$(dirname "$0")/.."
mkdir -p build/multicore-audio-host
${CC:-cc} -O1 -g -Wno-unused-function -DOBV_HOST -DBOARD_SMK37=1 -DOBV_VOICE_HW=1 \
  -DLGS_MC_HOST_TEST -DLGS_VOICE_COUNT=16 -DLGS_DEBUG_VOICE_POOL=1 -pthread \
  -Ifirmware/src -Ifirmware/gen -Ifirmware/hal tests/multicore_audio_host.c -o build/multicore-audio-host/test
build/multicore-audio-host/test --limits
build/multicore-audio-host/test --diagnostic-counter
for scene in 0 1 2 3 4 5 6 7; do
  build/multicore-audio-host/test "build/multicore-audio-host/serial-$scene.raw" "$scene" 0
  for mode in 1 2; do
    build/multicore-audio-host/test "build/multicore-audio-host/worker-$scene-$mode.raw" "$scene" "$mode"
    cmp "build/multicore-audio-host/serial-$scene.raw" "build/multicore-audio-host/worker-$scene-$mode.raw"
  done
done
for split in 1 2; do
  for mode in 1 2; do
    build/multicore-audio-host/test "build/multicore-audio-host/split-$split-$mode.raw" 2 "$mode" "$split"
    cmp build/multicore-audio-host/serial-2.raw "build/multicore-audio-host/split-$split-$mode.raw"
  done
done
echo 'Production multicore path: audio and final voice/FM/SUPER states match with concurrency and partial failures.'
