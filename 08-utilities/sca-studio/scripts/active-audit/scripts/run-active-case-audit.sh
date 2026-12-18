#!/usr/bin/env bash
set -euo pipefail
cd /home/ubuntu/homelab/08-utilities/sca-studio
umask 077

dir="$PWD/data/active-case-audit"
if [[ "${1:-}" == --plan ]]; then dir="$PWD/data/active-case-plan"; fi
mkdir -p "$dir"

opts=(--detach --restart=no --name sca-active-case-audit)
plan_mounts=()
plan_args=()
cred_mounts=()
if [[ "${1:-}" == --plan ]]; then
  opts=(--rm --network none)
  # Preview the exact retry set against the existing checkpoint, read-only.
  # The plan output still goes to data/active-case-plan; nothing is overwritten.
  audit_dir="$PWD/data/active-case-audit"
  if [[ -f "$audit_dir/state.json" ]]; then
    plan_mounts=(-v "$audit_dir:/previous-audit:ro")
    plan_args=(--state /previous-audit/state.json)
  fi
else
  [[ "${1:-}" == --propose ]] || { echo "Use --plan or explicitly --propose --max-usd AMOUNT"; exit 2; }
  # Only the paid path receives the encrypted provider credentials.
  cred_mounts=(
    -v "$PWD/data/connection/.studio-key:/data/connection/.studio-key:ro"
    -v "$PWD/data/connection/api-keys.enc:/data/connection/api-keys.enc:ro"
  )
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
  "${cred_mounts[@]}" \
  "${plan_mounts[@]}" \
  -v "$dir:/audit" \
  sca-studio:local \
  node /worker/scripts/active-case-audit.mjs "$@" "${plan_args[@]}"
