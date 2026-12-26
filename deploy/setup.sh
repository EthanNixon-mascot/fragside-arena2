#!/usr/bin/env bash
set -euo pipefail

# Single-command Docker installer & updater for Fragside Arena 2 (arena2.fragside.com)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/EthanNixon-mascot/fragside-arena2/main/deploy/setup.sh | bash
#
# Optional environment overrides:
#   DOMAIN=arena2.fragside.com PORT=8082 INSTALL_DIR=/opt/fragside-arena2

REPO_URL="${REPO_URL:-https://github.com/EthanNixon-mascot/fragside-arena2.git}"
INSTALL_DIR="${INSTALL_DIR:-/opt/fragside-arena2}"
DOMAIN="${DOMAIN:-arena2.fragside.com}"
PORT="${PORT:-8082}"

SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: Docker is not installed. Install Docker first: curl -fsSL https://get.docker.com | sh"
  exit 1
fi

echo "==> [1/3] Fetching Fragside Arena 2 into ${INSTALL_DIR}..."
if [ -d "${INSTALL_DIR}/.git" ]; then
  git -C "${INSTALL_DIR}" fetch origin main
  git -C "${INSTALL_DIR}" reset --hard origin/main
else
  ${SUDO} mkdir -p "$(dirname "${INSTALL_DIR}")"
  if [ -n "${SUDO}" ]; then
    ${SUDO} git clone --depth 1 "${REPO_URL}" "${INSTALL_DIR}"
    ${SUDO} chown -R "$(id -u):$(id -g)" "${INSTALL_DIR}"
  else
    git clone --depth 1 "${REPO_URL}" "${INSTALL_DIR}"
  fi
fi

DOCKER="docker"
if ! docker info >/dev/null 2>&1; then
  DOCKER="${SUDO} docker"
fi

echo "==> [2/3] Building & starting Docker container on port ${PORT}..."
cd "${INSTALL_DIR}"
PORT="${PORT}" ${DOCKER} compose up -d --build --remove-orphans

echo "==> [3/3] Checking reverse proxy for ${DOMAIN}..."
if ${DOCKER} network inspect fragside_fragside >/dev/null 2>&1; then
  echo "    Connecting fragside-arena2 to Docker network 'fragside_fragside'..."
  ${DOCKER} network connect fragside_fragside fragside-arena2 2>/dev/null || true
  if ${DOCKER} ps --format '{{.Names}}' | grep -qx 'fragside-caddy'; then
    echo "    Detected fragside-caddy! Reloading Caddy..."
    ${DOCKER} exec fragside-caddy caddy reload --config /etc/caddy/Caddyfile 2>/dev/null || true
  fi
elif command -v nginx >/dev/null 2>&1 && [ -d /etc/nginx/sites-available ]; then
  NGINX_CONF="/etc/nginx/sites-available/${DOMAIN}"
  if [ ! -f "${NGINX_CONF}" ]; then
    echo "    Writing Nginx reverse proxy config to ${NGINX_CONF} -> 127.0.0.1:${PORT}..."
    ${SUDO} tee "${NGINX_CONF}" >/dev/null <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};

    location / {
        proxy_pass http://127.0.0.1:${PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
EOF
    ${SUDO} ln -sf "${NGINX_CONF}" "/etc/nginx/sites-enabled/${DOMAIN}"
    ${SUDO} nginx -t && ${SUDO} systemctl reload nginx
    if command -v certbot >/dev/null 2>&1; then
      echo "    Attempting HTTPS setup via Certbot for ${DOMAIN}..."
      ${SUDO} certbot --nginx -d "${DOMAIN}" --non-interactive --agree-tos --register-unsafely-without-email || \
        echo "    (Run 'sudo certbot --nginx -d ${DOMAIN}' manually once DNS propagates.)"
    fi
  else
    echo "    Existing Nginx config found at ${NGINX_CONF} (left untouched)."
  fi
else
  echo "    Host Nginx not detected — point your reverse proxy (Caddy/Traefik/NPM) for ${DOMAIN} to http://127.0.0.1:${PORT}"
fi

echo ""
echo "============================================================"
echo " FRAGSIDE // ARENA 2 is running via Docker!"
echo "   Container: fragside-arena2  (http://127.0.0.1:${PORT})"
echo "   Domain:    https://${DOMAIN}"
echo "   Update:    Re-run this exact same command anytime!"
echo "============================================================"
