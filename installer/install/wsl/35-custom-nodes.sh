#!/usr/bin/env bash
# 35-custom-nodes.sh -- install optional ComfyUI custom node packs
# Kandinsky SR nodes (workflow 12). Safe to re-run.
set -u

CN=${COMFY_DIR:-/srv/qiyu/ComfyUI}/custom_nodes
PY=/srv/qiyu/venv/bin/python
mkdir -p "$CN"

install_from_zip() {
  local name="$1" branch="$2" dest="$CN/$1"
  if [ -d "$dest" ] && [ -f "$dest/__init__.py" ]; then
    echo "  SKIP  $name (already present)"
    return 0
  fi
  local zip=/root/_cn_$name.zip
  echo "  FETCH $name"
  curl -sL --retry 3 -m 600 -o "$zip" \
    "https://codeload.github.com/$name/zip/refs/heads/$branch"
  if [ ! -s "$zip" ]; then
    echo "  FAIL  $name download"
    return 1
  fi
  rm -rf /root/_cn_ext
  mkdir -p /root/_cn_ext
  python3 -c "import zipfile;zipfile.ZipFile('$zip').extractall('/root/_cn_ext')"
  local inner
  inner=$(find /root/_cn_ext -maxdepth 1 -type d | grep -v '^/root/_cn_ext$' | head -1)
  [ -n "$inner" ] || { echo "  FAIL $name extract"; return 1; }
  rm -rf "$dest"
  mv "$inner" "$dest"
  rm -rf /root/_cn_ext "$zip"
  echo "  OK    $name -> $dest"
  return 0
}

echo "=== custom node packs ==="
install_from_zip "PedroMarinhoDev/ComfyUI-KandinskySR" "main" || \
  install_from_zip "PedroMarinhoDev/ComfyUI-KandinskySR" "master" || echo "  WARN KandinskySR not installed"

echo
echo "=== installed packs ==="
for d in "$CN"/*/; do
  [ -d "$d" ] || continue
  n=$(basename "$d")
  [ "$n" = "__pycache__" ] && continue
  echo "  $n"
done

echo
echo "=== requirements of packs (if any) ==="
for r in "$CN"/*/requirements.txt; do
  [ -f "$r" ] || continue
  echo "  pip install -r $r"
  "$PY" -m pip install -q --progress-bar off \
    -i https://pypi.tuna.tsinghua.edu.cn/simple \
    --trusted-host pypi.tuna.tsinghua.edu.cn \
    --extra-index-url https://pypi.org/simple -r "$r" 2>&1 | tail -3 || true
done

echo "=== DONE ==="
