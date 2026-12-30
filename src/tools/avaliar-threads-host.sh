#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Run only inside a local Linux container against an isolated experiment tree.
set -eu
root=${1:?experiment root required}
common='-O1 -g -Wall -Wno-unused-function -DOBV_HOST -DBOARD_SMK37=1 -DOBV_VOICE_HW=1 -pthread'
if [ "${2:-}" = fault ] || [ "${2:-}" = fault-clear ] || [ "${2:-}" = fault-checkpoint ] || [ "${2:-}" = fault-compact ]; then
    extra=''
    scenes='0 1 2 3'
    if [ "$2" = fault-checkpoint ] || [ "$2" = fault-compact ]; then
        grep -Fq 'experiment_checkpoint_restore(pending)' "$root/firmware/src/obv_engine.h"
        extra='-DLGS_EXPERIMENT_CHECKPOINT'
        scenes='0 1 2 3 4 5 6 7'
        if [ "$2" = fault-compact ]; then
            grep -Fq 'experiment_compact_checkpoint_t' "$root/firmware/src/lgs_app.c"
            scenes='0 1 2 3 4 5 6 7 8 9'
        elif grep -Fq 'experiment_compact_checkpoint_t' "$root/firmware/src/lgs_app.c"; then
            echo 'checkpoint mode does not match generated source' >&2; exit 2
        fi
    elif grep -Fq 'experiment_checkpoint_restore(pending)' "$root/firmware/src/obv_engine.h"; then
        echo 'fault mode does not match generated source' >&2; exit 2
    fi
    if [ "$2" = fault-clear ] || [ "$2" = fault-checkpoint ] || [ "$2" = fault-compact ]; then
        grep -Fq 'memset(batch_out[j], 0, sizeof batch_out[j])' "$root/firmware/src/obv_engine.h"
    elif grep -Fq 'memset(batch_out[j], 0, sizeof batch_out[j])' "$root/firmware/src/obv_engine.h"; then
        echo 'fault mode does not match generated source' >&2; exit 2
    fi
    gcc $common -I"$root/reference/firmware/src" -I"$root/reference/firmware/gen" -I"$root/reference/firmware/hal" -o "$root/fault-original" "$root/reference/tools/provar-grupos-host.c"
    gcc $common -DLGS_EXPERIMENT_THREADS -DLGS_EXPERIMENT_FAULT $extra -I"$root/firmware/src" -I"$root/firmware/gen" -I"$root/firmware/hal" -o "$root/fault-candidate" "$root/tools/provar-grupos-host.c"
    for scene in $scenes; do
        "$root/fault-original" "$root/fault-original-$scene.raw" "$scene"
        "$root/fault-candidate" "$root/fault-candidate-$scene.raw" "$scene" 2>"$root/fault-candidate-$scene.log"
        cat "$root/fault-candidate-$scene.log" >&2
    done
    python3 - "$root" "$2" <<'PY'
import array, json, pathlib, re, sys
root = pathlib.Path(sys.argv[1])
cases = []
for scene in range(10 if sys.argv[2] == 'fault-compact' else 8 if sys.argv[2] == 'fault-checkpoint' else 4):
    a, b = array.array('i'), array.array('i')
    a.frombytes((root / f'fault-original-{scene}.raw').read_bytes())
    b.frombytes((root / f'fault-candidate-{scene}.raw').read_bytes())
    assert len(a) == len(b) and any(a)
    differences = [(i, abs(x-y)) for i, (x,y) in enumerate(zip(a,b)) if x != y]
    log = (root / f'fault-candidate-{scene}.log').read_text()
    mask = re.search(r'affected_engine_mask=0x([0-9a-f]+)', log)
    assert mask, f'missing engine mask for scene {scene}'
    phase = re.search(r'render_phase=(\d+)', log)
    assert phase, f'missing render phase for scene {scene}'
    checkpoint = re.search(r'checkpoint_bytes=(\d+)', log)
    cases.append({'scene': scene, 'differentSamples': len(differences), 'firstDifferentFrame': differences[0][0] // 2 if differences else None,
                  'maxIntegerDifference': max((d for _, d in differences), default=0),
                  'affectedEngineMask': int(mask.group(1), 16), 'renderPhase': int(phase.group(1)), 'checkpointBytes': int(checkpoint.group(1)) if checkpoint else None})
if sys.argv[2] in ('fault-checkpoint', 'fault-compact'):
    assert all(not case['differentSamples'] for case in cases), 'checkpoint retry differs from reference'
    source = (root / 'firmware/src/obv_engine.h').read_text()
    fault_count = re.search(r'\+\+finished >= (\d+)u', source)
    assert fault_count, 'missing injected fault position'
    if sys.argv[2] == 'fault-compact' and int(fault_count.group(1)) >= 3:
        from functools import reduce
        assert reduce(int.__or__, (case['affectedEngineMask'] for case in cases), 0) & 0xd9 == 0xd9, 'not all melodic engines were hit by fault injection'
else:
    assert any(case['differentSamples'] for case in cases), 'fault experiment did not expose any difference'
report = {'scope': 'Host diagnostic: worker reports failure after processing one or more voices, then the group is retried. The checkpoint mode restores selected state only after the worker ends. Not a device fallback.', 'mode': sys.argv[2], 'cases': cases}
(root / 'resultados-falha-parcial.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps(report, indent=2))
PY
    exit 0
fi
if [ "${2:-}" = repeat ]; then
    for round in 1 2 3; do
        for scene in 0 1 2 3 4 5 6 7; do
            "$root/threads-candidate" "$root/threads-repeat-$scene.raw" "$scene"
            cmp "$root/threads-original-$scene.raw" "$root/threads-repeat-$scene.raw"
        done
    done
    echo 'native thread repeated audio comparisons passed'
    exit 0
fi
if [ "${2:-}" = tsan ]; then
    gcc $common -fsanitize=thread -DLGS_EXPERIMENT_THREADS -I"$root/firmware/src" -I"$root/firmware/gen" -I"$root/firmware/hal" -o "$root/threads-tsan" "$root/tools/provar-grupos-host.c"
    TSAN_OPTIONS=halt_on_error=1 "$root/threads-tsan" "$root/threads-tsan.raw" 1
    exit 0
fi
gcc $common -I"$root/reference/firmware/src" -I"$root/reference/firmware/gen" -I"$root/reference/firmware/hal" -o "$root/threads-original" "$root/reference/tools/provar-grupos-host.c"
gcc $common -DLGS_EXPERIMENT_THREADS -I"$root/firmware/src" -I"$root/firmware/gen" -I"$root/firmware/hal" -o "$root/threads-candidate" "$root/tools/provar-grupos-host.c"
for scene in 0 1 2 3 4 5 6 7; do
    "$root/threads-original" "$root/threads-original-$scene.raw" "$scene"
    "$root/threads-candidate" "$root/threads-candidate-$scene.raw" "$scene"
    cmp "$root/threads-original-$scene.raw" "$root/threads-candidate-$scene.raw"
    python3 -c 'import pathlib,sys; b=pathlib.Path(sys.argv[1]).read_bytes(); assert len(b)>0 and any(b)' "$root/threads-original-$scene.raw"
    sha256sum "$root/threads-original-$scene.raw"
done
echo 'native thread audio comparisons passed'
