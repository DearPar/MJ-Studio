#!/usr/bin/env bash
# start-comfyui.sh -- launch ComfyUI inside WSL
set -u

PREFIX=/srv/qiyu
PY=$PREFIX/venv/bin/python
PORT=${COMFY_PORT:-8188}

cd "$PREFIX/ComfyUI" || { echo "ComfyUI not found at $PREFIX/ComfyUI"; exit 1; }

echo "=== ComfyUI starting on 0.0.0.0:$PORT ==="
echo "python : $("$PY" -V 2>&1)"
echo "dir    : $(pwd)"
echo

exec "$PY" main.py --listen 0.0.0.0 --port "$PORT" "$@"
