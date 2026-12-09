#!/usr/bin/env bash
# 20-torch.sh -- create venv and install PyTorch with CUDA (aarch64)
set -u

PREFIX=/srv/qiyu
VENV=$PREFIX/venv
TORCH_INDEX=${1:-https://download.pytorch.org/whl/cu134}

if [ ! -x "$VENV/bin/python" ]; then
  echo "=== create venv ==="
  python3 -m venv "$VENV" || { echo "FAIL venv"; exit 1; }
else
  echo "=== venv exists, reuse ==="
fi

PY=$VENV/bin/python
"$PY" -m pip install --upgrade pip wheel setuptools -q
echo "pip: $("$PY" -m pip --version)"

echo "=== install torch from $TORCH_INDEX ==="
"$PY" -m pip install --progress-bar off \
  torch torchvision torchaudio \
  --index-url "$TORCH_INDEX"
RC=$?
if [ $RC -ne 0 ]; then
  echo "FAIL torch install rc=$RC"
  exit $RC
fi

echo "=== verify ==="
"$PY" - <<'PY'
import torch
print("torch      :", torch.__version__)
print("cuda build :", torch.version.cuda)
print("available  :", torch.cuda.is_available())
if torch.cuda.is_available():
    print("device     :", torch.cuda.get_device_name(0))
    p = torch.cuda.get_device_properties(0)
    print("capability : %d.%d" % (p.major, p.minor))
    print("vram_gb    : %.1f" % (p.total_memory / 1024**3))
    x = torch.randn(1024, 1024, device="cuda", dtype=torch.float16)
    y = (x @ x).float().mean().item()
    print("matmul_ok  :", abs(y) >= 0)
else:
    raise SystemExit("CUDA_NOT_AVAILABLE")
PY
exit $?
