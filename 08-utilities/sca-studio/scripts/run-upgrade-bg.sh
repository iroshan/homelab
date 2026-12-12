#!/usr/bin/env bash
set -uo pipefail
cd /home/ubuntu/homelab/08-utilities/sca-studio
docker run --rm --name sca-case-upgrader --user 1001:1001 \
  -v "$PWD/cases:/cases" \
  -v "$PWD/data:/data" \
  -v "$PWD/scripts:/scripts:ro" \
  sca-studio:local \
  node /scripts/upgrade-cases.mjs --concurrency 4 >> data/case-upgrade-runner.log 2>&1
RC=$?
echo "[$(date -Iseconds)] Batch exited rc=$RC" >> data/case-upgrade-runner.log
# Wait up to 30 min if user happens to be in a live consult, then restart sca-studio to reload upgraded cases
for _ in $(seq 1 30); do
  LIVE=$(curl -s -X POST http://127.0.0.1:3080/api/studio -H 'Content-Type: application/json' -d '{"op":"state"}' | python3 -c "import sys,json; j=json.load(sys.stdin); print((j.get('value') or {}).get('current',{}).get('stage',''))" 2>/dev/null || echo "")
  if [ "$LIVE" != "live" ]; then break; fi
  sleep 60
done
docker restart sca-studio >> data/case-upgrade-runner.log 2>&1 || true
echo "[$(date -Iseconds)] Reloaded sca-studio container" >> data/case-upgrade-runner.log
