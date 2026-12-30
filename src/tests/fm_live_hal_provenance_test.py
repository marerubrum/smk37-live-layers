# SPDX-License-Identifier: GPL-3.0-only
"""Verify that the approved EP4 HAL exception is still pinned byte for byte."""
from pathlib import Path
import shutil
import subprocess
import tempfile

root = Path(__file__).resolve().parent.parent
with tempfile.TemporaryDirectory() as temp:
    copy = Path(temp)
    (copy / 'tools').mkdir()
    shutil.copy2(root / 'tools/check_provenance.py', copy / 'tools')
    shutil.copy2(root / 'provenance-hashes.txt', copy)
    for line in (root / 'provenance-hashes.txt').read_text().splitlines():
        _, name = line.split(maxsplit=1)
        path = copy / 'firmware' / name
        path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(root / 'firmware' / name, path)
    cmd = ['python3', str(copy / 'tools/check_provenance.py')]
    subprocess.run(cmd, check=True, capture_output=True)
    with (copy / 'firmware/hal/fm1_usb.h').open('a') as f:
        f.write('\n/* unapproved change */\n')
    assert subprocess.run(cmd, capture_output=True).returncode != 0
print('HAL provenance: approved hash accepted; further modification rejected')
