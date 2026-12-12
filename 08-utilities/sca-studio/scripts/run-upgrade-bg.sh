#!/usr/bin/env bash
set -eu
cd /home/ubuntu/homelab/08-utilities/sca-studio
# Each Studio worker refreshes the case bank when the next station is opened.
docker run --rm --name sca-case-upgrader --user 1001:1001 \
  --health-cmd 'test -n "$(find /data/case-upgrade.log -mmin -12 -print -quit)"' \
  --health-interval 60s --health-timeout 5s --health-retries 2 \
  -v "$PWD/cases:/cases" \
  -v "$PWD/data:/data" \
  -v "$PWD/scripts:/scripts:ro" \
  sca-studio:local \
  node /scripts/upgrade-cases.mjs --concurrency 1 "$@" >> data/case-upgrade-runner.log 2>&1
