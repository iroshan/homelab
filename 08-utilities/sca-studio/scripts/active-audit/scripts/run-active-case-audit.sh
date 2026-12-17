#!/usr/bin/env bash
set -euo pipefail
cd /home/ubuntu/homelab/08-utilities/sca-studio
umask 077

dir="$PWD/data/active-case-audit"
if [[ "${1:-}" == --plan ]]; then dir="$PWD/data/active-case-plan"; fi
mkdir -p "$dir"

opts=(--detach --restart=no --name sca-active-case-audit)
if [[ "${1:-}" == --plan ]]; then
  opts=(--rm --network none)
else
  [[ "${1:-}" == --propose ]] || { echo "Use --plan or explicitly --propose --max-usd AMOUNT"; exit 2; }
  if [[ -f "$dir/PAUSE" ]]; then echo "Audit paused" >&2; exit 1; fi
  if docker ps -a --format '{{.Names}}' | grep -qx 'sca-active-case-audit'; then
    if docker ps --format '{{.Names}}' | grep -qx 'sca-active-case-audit'; then
      echo "sca-active-case-audit is already running." >&2
      exit 1
    fi
    docker rm sca-active-case-audit >/dev/null
  fi
fi

docker run "${opts[@]}" \
  --user 1001:1001 \
  --read-only \
  --no-healthcheck \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --memory 512m \
  --cpus 0.5 \
  -v "$PWD/scripts/active-audit:/worker:ro" \
  -v "$PWD/cases:/cases:ro" \
  -v "$PWD/data/custom-cases:/custom:ro" \
  -v "$PWD/data/persona-overlays:/persona-overlays:ro" \
  -v "$PWD/data/connection/.studio-key:/data/connection/.studio-key:ro" \
  -v "$PWD/data/connection/api-keys.enc:/data/connection/api-keys.enc:ro" \
  -v "$dir:/audit" \
  sca-studio:local \
  node /worker/scripts/active-case-audit.mjs "$@"
