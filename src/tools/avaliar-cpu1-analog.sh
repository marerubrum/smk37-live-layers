#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
set -eu
root=${1:?experiment directory required}
flags='-O1 -g -Wno-unused-function -DOBV_HOST -DBOARD_SMK37=1 -DOBV_VOICE_HW=1 -pthread'
gcc $flags -I"$root/reference/firmware/src" -I"$root/reference/firmware/gen" -I"$root/reference/firmware/hal" -o "$root/analog-original" "$root/reference/tools/provar-grupos-host.c"
gcc $flags -DLGS_EXPERIMENT_THREADS -I"$root/firmware/src" -I"$root/firmware/gen" -I"$root/firmware/hal" -o "$root/analog-private" "$root/tools/provar-grupos-host.c"
for scene in 0 1 2 3 4 5 6 7; do
    "$root/analog-original" "$root/analog-original-$scene.raw" "$scene"
    for fault in 0 1; do
        if [ "$fault" = 0 ]; then
            "$root/analog-private" "$root/analog-private-$scene-$fault.raw" "$scene" 2>"$root/analog-private-$scene-$fault.log"
        else
            LGS_ANALOG_FAULT=1 "$root/analog-private" "$root/analog-private-$scene-$fault.raw" "$scene" 2>"$root/analog-private-$scene-$fault.log"
        fi
        cmp "$root/analog-original-$scene.raw" "$root/analog-private-$scene-$fault.raw"
        if [ "$fault" = 1 ]; then
            grep -Eq 'thread_fallbacks=[1-9][0-9]*' "$root/analog-private-$scene-$fault.log"
        fi
        if [ "$scene" = 3 ] || [ "$scene" = 7 ]; then
            grep -Eq 'worker_super=[1-9][0-9]*' "$root/analog-private-$scene-$fault.log"
        fi
        cat "$root/analog-private-$scene-$fault.log"
    done
done
for scene in 1 5; do
    LGS_ANALOG_FAULT=3 "$root/analog-private" "$root/analog-private-$scene-3.raw" "$scene" 2>"$root/analog-private-$scene-3.log"
    cmp "$root/analog-original-$scene.raw" "$root/analog-private-$scene-3.raw"
    grep -Eq 'thread_fallbacks=[1-9][0-9]*' "$root/analog-private-$scene-3.log"
    cat "$root/analog-private-$scene-3.log"
done
echo 'Private analog transaction: PCM and final voice/SUPER states match for 8 scenes, with and without partial failures.'
