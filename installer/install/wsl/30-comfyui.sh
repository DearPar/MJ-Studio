#!/usr/bin/env bash
# 30-comfyui.sh -- fetch ComfyUI source and install requirements
set -u

PREFIX=/srv/qiyu
VENV=$PREFIX/venv
DIR=$PREFIX/ComfyUI
PY=$VENV/bin/python
ZIP=$PREFIX/comfyui-src.zip
URL=https://codeload.github.com/comfyanonymous/ComfyUI/zip/refs/heads/master
MIRROR=https://pypi.tuna.tsinghua.edu.cn/simple
UPSTREAM=https://pypi.org/simple

if [ ! -f "$DIR/main.py" ]; then
  echo "=== download ComfyUI source ==="
  rm -rf "$PREFIX/_extract"
  curl -# -L --retry 3 --retry-delay 2 -m 900 -o "$ZIP" "$URL" || {
    echo "  codeload failed, trying git clone"
    rm -rf "$DIR"
    git clone --depth 1 https://github.com/comfyanonymous/ComfyUI.git "$DIR" || { echo "FAIL source"; exit 1; }
  }
  if [ -f "$ZIP" ]; then
    mkdir -p "$PREFIX/_extract"
    python3 -c "
import zipfile
zipfile.ZipFile('$ZIP').extractall('$PREFIX/_extract')
"
    INNER=$(find "$PREFIX/_extract" -maxdepth 1 -type d -name "ComfyUI-*" | head -1)
    [ -n "$INNER" ] || { echo "FAIL extract"; exit 1; }
    rm -rf "$DIR"
    mv "$INNER" "$DIR"
    rm -rf "$PREFIX/_extract" "$ZIP"
  fi
else
  echo "=== ComfyUI source exists, skip download ==="
fi

cd "$DIR" || exit 1
echo "version: $(tail -1 comfyui_version.py 2>/dev/null)"

echo "=== install requirements (mirror + upstream fallback) ==="
"$PY" -m pip install --progress-bar off --timeout 90 --retries 3 \
  -i "$MIRROR" --trusted-host pypi.tuna.tsinghua.edu.cn \
  --extra-index-url "$UPSTREAM" \
  -r requirements.txt
RC=$?
if [ $RC -ne 0 ]; then
  echo "FAIL requirements rc=$RC"
  exit $RC
fi

echo "=== verify key modules ==="
"$PY" - <<'PY'
import importlib
mods = ["torch","torchvision","numpy","einops","transformers","tokenizers","sentencepiece",
        "safetensors","aiohttp","yarl","yaml","PIL","scipy","tqdm","psutil","alembic",
        "sqlalchemy","filelock","av","requests","simpleeval","blake3","kornia","spandrel",
        "pydantic","OpenGL"]
bad = []
for m in mods:
    try:
        importlib.import_module(m); print("  OK   " + m)
    except Exception:
        bad.append(m); print("  FAIL " + m)
import torch
print("cuda:", torch.cuda.is_available())
if bad:
    print("MISSING:", ",".join(bad))
    raise SystemExit(2)
PY
exit $?
