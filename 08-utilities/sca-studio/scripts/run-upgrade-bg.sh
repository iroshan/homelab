#!/usr/bin/env bash
set -eu
cd /home/ubuntu/homelab/08-utilities/sca-studio
# Each Studio worker refreshes the case bank when the next station is opened.
docker run --rm --name sca-case-upgrader --user 1001:1001 --no-healthcheck \
  -v "$PWD/cases:/cases" \
  -v "$PWD/data:/data" \
  -v "$PWD/scripts:/scripts:ro" \
  sca-studio:local \
  node /scripts/upgrade-cases.mjs --concurrency 2 >> data/case-upgrade-runner.log 2>&1
