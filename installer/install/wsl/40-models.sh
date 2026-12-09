#!/usr/bin/env bash
# 40-models.sh -- download models listed in /root/qiyu-model-list.txt
# The list file is generated on the Windows side in aria2 input format:
#   <url>
#     dir=<remote dir>
#     out=<filename>
set -u

LIST=${1:-/root/qiyu-model-list.txt}
MANIFEST=${2:-/root/qiyu-model-manifest.tsv}
CONCURRENCY=${3:-4}
CONN=${4:-16}

if [ ! -s "$LIST" ]; then
  echo "FAIL model list missing: $LIST"
  exit 1
fi

TOTAL=$(wc -l < "$LIST")
echo "=== aria2 download start: $CONCURRENCY files in parallel, $CONN connections each ==="

aria2c -i "$LIST" \
  -j"$CONCURRENCY" -x"$CONN" -s"$CONN" -k1M \
  --min-split-size=1M --max-connection-per-server="$CONN" \
  --continue=true --allow-overwrite=true --auto-file-renaming=false \
  --file-allocation=none \
  --max-tries=40 --retry-wait=3 --lowest-speed-limit=0 \
  --console-log-level=warn --summary-interval=180 --enable-color=false
RC=$?

echo
echo "=== verify downloaded files ==="
FAIL=0
if [ -f "$MANIFEST" ]; then
  while IFS='|' read -r dest expected name; do
    [ -z "$dest" ] && continue
    f="$dest/$name"
    if [ ! -f "$f" ]; then
      echo "  MISSING  $name"; FAIL=$((FAIL+1)); continue
    fi
    if [ -f "$f.aria2" ]; then
      echo "  PARTIAL  $name"; FAIL=$((FAIL+1)); continue
    fi
    actual=$(du -m "$f" | cut -f1)
    actual_gb=$(awk -v a="$actual" 'BEGIN{printf "%.2f", a/1024}')
    if awk -v a="$actual_gb" -v e="$expected" 'BEGIN{exit !(a > e*0.97)}'; then
      echo "  OK       $name  ${actual_gb}GB"
    else
      echo "  SHORT    $name  ${actual_gb}GB / expect ${expected}GB"
      FAIL=$((FAIL+1))
    fi
  done < "$MANIFEST"
fi

echo
echo "=== disk ==="
df -h /srv/qiyu | tail -1
echo "=== failures: $FAIL ==="
exit $FAIL
