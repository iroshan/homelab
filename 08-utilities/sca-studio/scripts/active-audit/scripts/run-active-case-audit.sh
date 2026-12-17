#!/usr/bin/env bash
set -euo pipefail
cd /home/ubuntu/homelab/08-utilities/sca-studio
umask 077

dir="$PWD/data/active-case-audit"
mkdir -p "$dir"

opts=(--detach --restart on-failure:5 --name sca-active-case-audit)
if [[ "${1:-}" == --plan ]]; then
  opts=(--rm --network none)
else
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
  -v "$PWD/cases:/cases" \
  -v "$PWD/data/custom-cases:/custom" \
  -v "$PWD/data/persona-overlays:/persona-overlays" \
  -v "$PWD/data/connection/.studio-key:/data/connection/.studio-key:ro" \
  -v "$PWD/data/connection/api-keys.enc:/data/connection/api-keys.enc:ro" \
  -v "$dir:/audit" \
  sca-studio:local \
  node /worker/scripts/active-case-audit.mjs "$@"
