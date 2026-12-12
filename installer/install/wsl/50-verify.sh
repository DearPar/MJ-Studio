#!/usr/bin/env bash
# 50-verify.sh -- post-install self check (offline parts)
set -u

PREFIX=/srv/qiyu
VENV=$PREFIX/venv
DIR=$PREFIX/ComfyUI
PY=$VENV/bin/python

FAIL=0
chk() { if [ "$2" = "1" ]; then echo "  OK   $1"; else echo "  FAIL $1"; FAIL=$((FAIL+1)); fi; }

echo "=== arch ==="
MACHINE=$(uname -m)
case "$MACHINE" in
  aarch64|x86_64) chk "arch $MACHINE" 1 ;;
  *)              chk "arch $MACHINE（不支持）" 0 ;;
esac

echo "=== python ==="
[ -x "$PY" ] && chk "venv python" 1 || chk "venv python" 0

echo "=== torch ==="
"$PY" - <<'PY'
import sys
try:
    import torch
    ok = torch.cuda.is_available()
    print("  torch:", torch.__version__, "| cuda:", torch.version.cuda, "| available:", ok)
    if ok:
        p = torch.cuda.get_device_properties(0)
        print("  gpu:", torch.cuda.get_device_name(0))
        print("  vram_gb: %.1f" % (p.total_memory/1024**3))
    sys.exit(0 if ok else 1)
except Exception as e:
    print("  torch import failed:", e)
    sys.exit(1)
PY
chk "torch cuda" "$([ $? -eq 0 ] && echo 1 || echo 0)"

echo "=== comfyui source ==="
chk "main.py" "$([ -f "$DIR/main.py" ] && echo 1 || echo 0)"
for kw in MiniMaxH3ReferenceToVideo MiniMaxH3ImageToVideo BlockSparseAttention; do
  if grep -rq "$kw" "$DIR/comfy" "$DIR/comfy_extras" "$DIR/nodes.py" 2>/dev/null; then
    chk "node $kw" 1
  else
    chk "node $kw" 0
  fi
done

echo "=== optional custom nodes (Kandinsky SR, workflow 12) ==="
KS="$DIR/custom_nodes/ComfyUI-KandinskySR"
if [ -d "$KS" ]; then
  for kw in KandinskyImageSRLoader KandinskyImageSRUpscale KandinskyVideoSRLoader KandinskyVideoSRUpscale; do
    if grep -rq "$kw" "$KS" 2>/dev/null; then
      echo "  OK   $kw"
    else
      echo "  WARN $kw not found in node pack"
    fi
  done
else
  echo "  WARN ComfyUI-KandinskySR not installed (workflow 12 unavailable, others unaffected)"
fi

echo "=== models ==="
for f in \
  "models/diffusion_models/MiniMax-H3/minimax_h3_fl2va_pruned_int8_convrot.safetensors" \
  "models/text_encoders/MiniMax-H3/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors" \
  "models/vae/MiniMax-H3/minimax_h3_video_vae_int8_convrot.safetensors" \
  "models/vae/MiniMax-H3/minimax_h3_audio_vae_fp32.safetensors" \
  "models/loras/MiniMax-H3/minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors"; do
  chk "$(basename "$f")" "$([ -f "$DIR/$f" ] && echo 1 || echo 0)"
done

echo
echo "=== result: $FAIL failures ==="
df -h "$PREFIX" | tail -1
exit $FAIL
