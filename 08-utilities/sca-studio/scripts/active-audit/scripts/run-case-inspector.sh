#!/usr/bin/env bash
# Disposable offline scanner. No credentials, no writable sources, no automatic publishing.
set -euo pipefail
umask 077
cd /home/ubuntu/homelab/08-utilities/sca-studio
mkdir -p data/case-inspection
mounts=()
if [[ -f data/active-case-audit/state.json ]]; then mounts+=(-v "$PWD/data/active-case-audit/state.json:/previous/state.json:ro"); fi
for mapping in "$PWD/data/custom-cases:/custom" "$PWD/data/published/cases:/shared" "$HOME/sca-studio-rollbacks/audit-quarantine-20261217/cases:/quarantine/cases"; do
  if [[ -d "${mapping%:*}" ]]; then mounts+=(-v "$mapping:ro"); fi
done
docker run --rm --network none --read-only --no-healthcheck --cap-drop ALL \
  --security-opt no-new-privileges --user 1001:1001 --memory 512m --cpus 0.5 \
  -v "$PWD/scripts/active-audit:/worker:ro" -v "$PWD/cases:/cases:ro" \
  -v "$PWD/data/persona-overlays:/persona-overlays:ro" -v "$PWD/data/case-inspection:/results" \
  "${mounts[@]}" --entrypoint node sca-studio:local /worker/scripts/case-inspector.mjs
