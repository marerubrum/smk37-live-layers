#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
set -eu
root=${1:?experiment directory required}
flags='-O1 -g -Wno-unused-function -DOBV_HOST -DBOARD_SMK37=1 -DOBV_VOICE_HW=1 -pthread'
case "${LGS_HOST_VOICES:-8}" in
    8) ;;
    16) flags="$flags -DLGS_VOICE_COUNT=16 -DLGS_DEBUG_VOICE_POOL=1" ;;
    *) echo 'LGS_HOST_VOICES must be 8 or 16' >&2; exit 2 ;;
esac
gcc $flags -I"$root/reference/firmware/src" -I"$root/reference/firmware/gen" -I"$root/reference/firmware/hal" -o "$root/fm-original" "$root/reference/tools/provar-grupos-host.c"
gcc $flags -DLGS_EXPERIMENT_THREADS -I"$root/firmware/src" -I"$root/firmware/gen" -I"$root/firmware/hal" -o "$root/fm-private" "$root/tools/provar-grupos-host.c"
for scene in 0 1 2 3 4 5 6 7; do
    "$root/fm-original" "$root/fm-original-$scene.raw" "$scene"
    for fault in 0 1; do
        if [ "$fault" = 0 ]; then
            "$root/fm-private" "$root/fm-private-$scene-$fault.raw" "$scene" 2>"$root/fm-private-$scene-$fault.log"
        else
            LGS_FM_FAULT=1 "$root/fm-private" "$root/fm-private-$scene-$fault.raw" "$scene" 2>"$root/fm-private-$scene-$fault.log"
        fi
        cmp "$root/fm-original-$scene.raw" "$root/fm-private-$scene-$fault.raw"
        cat "$root/fm-private-$scene-$fault.log"
    done
done
echo 'Private FM6 transaction: PCM, final voices and FM states match, with and without partial failures.'
