#!/usr/bin/env bash
set -euo pipefail

# Idempotent VPS deploy script for arena2.fragside.com
# Run on your VPS inside /var/www/arena2.fragside.com:
#   ./deploy/deploy.sh

echo "==> Pulling latest main..."
git pull --ff-only origin main

echo "==> Installing dependencies..."
npm ci

echo "==> Building production bundle (dist/)..."
npm run build

echo "==> Reloading Nginx (if installed)..."
if command -v nginx >/dev/null 2>&1; then
  sudo nginx -t && sudo systemctl reload nginx
fi

echo "==> Deployed cleanly to arena2.fragside.com!"
