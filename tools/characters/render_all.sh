#!/bin/bash
# Renders all four role characters (≈45–70 min on 6 CPU threads). Output: $OUT/<role>/*.png
set -e
B=${BLENDER:-/workspace/mysteryscapes-2d-tools/blender-4.5.17-linux-x64/blender}
OUT=${OUT:-/workspace/mysteryscapes-2d-tools/sprites-raw}
HERE=$(cd "$(dirname "$0")" && pwd)
for r in ${ROLES:-detective engineer navigator medium}; do
  rm -rf "$OUT/$r"
  "$B" -b -noaudio --python-exit-code 1 --python "$HERE/render_sprites.py" -- "$r" "$OUT/$r" 2>&1 | grep -E "ANIM|RENDERED|DONE|Error|Traceback" || true
done
echo ALL_DONE
