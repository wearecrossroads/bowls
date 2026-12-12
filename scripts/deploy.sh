#!/usr/bin/env bash
# Run on the server by the GitHub Action's deploy key (pinned in authorized_keys).
set -euo pipefail
cd "$HOME/bowl-pickem"
git pull --ff-only
npm ci --omit=dev
pm2 restart bowl-pickem --update-env
sleep 8
curl -sf localhost:3101/healthz && echo " deployed $(git rev-parse --short HEAD)"
