#!/usr/bin/env bash
set -euo pipefail
cd /home/ubuntu/homelab/08-utilities/sca-studio
umask 077
dir="$PWD/data/guidance-audit-20261213"
mkdir -p "$dir"
opts=(--detach --restart on-failure:5 --name sca-guidance-audit)
if [[ "${1:-}" == --plan ]];then opts=(--rm --network none);fi
docker run "${opts[@]}" --user 1001:1001 --read-only --no-healthcheck --cap-drop ALL --security-opt no-new-privileges --memory 384m --cpus 0.5 \
 -v "$PWD/scripts/guidance:/worker:ro" -v "$PWD/cases:/cases:ro" -v "$PWD/data/custom-cases:/custom:ro" \
 -v "$PWD/data/connection/.studio-key:/data/connection/.studio-key:ro" \
 -v "$PWD/data/connection/api-keys.enc:/data/connection/api-keys.enc:ro" \
 -v "$dir:/audit" sca-studio:local node /worker/scripts/guidance-audit.mjs "$@"

