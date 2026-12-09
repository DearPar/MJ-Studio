#!/usr/bin/env bash
# 10-bootstrap.sh -- base system packages + directory layout
# All output ASCII only.
set -u

PREFIX=/srv/qiyu

echo "=== [bootstrap] apt update ==="
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq 2>&1 | tail -3

echo "=== [bootstrap] install packages ==="
PKGS="python3-venv python3-dev python3-pip ffmpeg libgl1 libglib2.0-0 build-essential aria2 ca-certificates unzip curl"
apt-get install -y -qq $PKGS >/dev/null 2>&1
RC=$?
for b in python3 ffmpeg aria2c curl; do
  if command -v $b >/dev/null 2>&1; then echo "  OK   $b"; else echo "  FAIL $b"; fi
done

echo "=== [bootstrap] directories ==="
mkdir -p "$PREFIX/ComfyUI/models" "$PREFIX/logs"
echo "  $PREFIX ready"

echo "=== [bootstrap] arch ==="
uname -m
python3 --version

exit $RC
