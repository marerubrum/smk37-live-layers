#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Compile-only target layout probe; no linking, packaging or device access.
set -eu
tar -xJf /toolchain.tar.xz -C /tmp
tc=/tmp/jieli-linux-toolchains-20260730.1
mkdir -p /work/build/layout
cd /work
"$tc/pi32v2/bin/clang" -target pi32v2 -Os -ffunction-sections -fno-builtin -Wall -Wno-unused-function \
    -DBOARD_SMK37=1 -DOBV_VOICE_HW=1 -DLGS_VOICE_COUNT=16 -DLGS_DEBUG_VOICE_POOL=1 \
    -Ifirmware/hal -Ifirmware/src -Ifirmware/gen \
    '-DFELUCCA_ID="SMK-37 Pro_20000"' '-DAPP_VER="layout"' '-DOBV_DATA_FAMILY="LIVEGMZ"' \
    -c tools/provar-layout-checkpoint.c -o build/layout/checkpoint-layout.o
"$tc/common/bin/objdump" -t build/layout/checkpoint-layout.o > build/layout/symbols.txt
python3 - <<'PY'
import json, pathlib, re
root = pathlib.Path('/work/build/layout')
symbols = {}
for line in (root / 'symbols.txt').read_text().splitlines():
    match = re.search(r'\b([0-9a-fA-F]+)\s+(layout_\w+)\s*$', line)
    if match:
        symbols[match.group(2)] = int(match.group(1), 16)
names = ['voice', 'fm', 'organ', 'vocal', 'super', 'plain', 'checkpoint_one', 'checkpoint_group', 'compact_one', 'compact_group', 'batch_output']
assert all('layout_' + name in symbols for name in names), symbols
assert symbols['layout_checkpoint_group'] == symbols['layout_checkpoint_one'] * 8, symbols
assert symbols['layout_compact_group'] == symbols['layout_compact_one'] * 8, symbols
assert symbols['layout_compact_group'] < symbols['layout_checkpoint_group'], symbols
assert symbols['layout_batch_output'] == 16 * 32 * 4, symbols
report = {'scope': 'Compile-only pi32v2 object with the Pro 16-voice profile; layout of diagnostic types only. Object is not linked, packaged or installed. No total RAM, stack, CPU, timing or safety claim.',
          'symbolsBytes': {name: symbols['layout_' + name] for name in names}}
(root / 'resultado.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps(report, indent=2))
PY
