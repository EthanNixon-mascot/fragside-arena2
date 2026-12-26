# FRAGSIDE // ARENA 2

Browser-based 1v1 tactical arena shooter built with **Vite + TypeScript + Three.js** and a deterministic 64-tick Source-style collision & gunplay engine—targeting **CS:S / CS:GO** aim-first mechanics with a **SOCOM 2** visual aesthetic.

## Features (Phase 1 Vertical Slice)
- **64-Tick Fixed Simulation & Source-Style Movement**:
  - Ground acceleration, friction, air-strafing, silent Shift-walk, Ctrl/C crouch, Source `ClipVelocity` surface-normal wall-sliding, `0.46 m` auto-step, and a live HUD counter-strafe velocity gauge (`< 52 u/s = PINPOINT`).
- **Deterministic CS Gunplay (Aim Over RNG)**:
  - `[1] M4A1-SD` (RMB suppressor toggle, 30-shot learnable spray pattern)
  - `[2] AK-47` (1-tap headshot rifle, classic CS 30-shot spray curve)
  - `[3] AWM / M24 .338` (RMB 2.5× / 6× Mil-Dot sniper scope, bolt-cycle, pinpoint when counter-strafed)
  - `[4] SIG P226` (high-precision 1-tap headshot sidearm)
  - Persistent bullet-hole decals + dedicated **15m Spray Pattern Calibration Wall** on the East compound wall.
- **SOCOM 2 `ARENA_CROSSROADS` Map**:
  - Full-height **Spawn Protection Blast Bunkers** (`z = ±14.2`) + flanking spawn screens eliminating instant spawn-to-spawn kills.
  - Symmetrical central **Mid Pillbox** with head-glitch wings, four **Inner L-Bunkers**, flank alley cover walls, concrete Jersey barriers, stacked crates, ammo boxes, and oil drums.
  - Real CC0 1K PBR textures & HDRI sky (Poly Haven) + live-recorded CC0 firearm audio.
- **CS-Style Operator Selector (`[M]`) & Drop-In Custom `.glb` Models**:
  - Built-in SEAL (`SPECTER` / DanlyVostok tactical armor) and OPFOR (`KESTREL` / BAMEN combat soldier) operators with 50 tactical animations and live interactive 3D turntable preview.
  - Upload any humanoid `.glb` in-browser to preview, fight against, or equip immediately—and copy the generated `manifest.json` entry.
- **Controls**:
  - `W A S D`: Move & counter-strafe · `Shift`: Silent walk · `Ctrl / C`: Crouch · `Space`: Jump
  - `Mouse`: Native raw Pointer Lock 360° aiming · `LMB`: Fire · `RMB`: Suppressor / Sniper Scope
  - `1 – 4` / Scroll: Switch weapons · `R`: Reload · `F`: Inspect · `Tab`: Scoreboard
  - `Esc` / `P` / `☰ MENU`: Main Menu & Pause · `M`: Operator Selector

## Local Development

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # outputs static production bundle to dist/
```

## Single-Command Docker Deploy (`arena2.fragside.com`)

Run this single command on your VPS (installs or updates cleanly, builds & starts the `fragside-arena2` Docker container on port `8082`, and automatically configures Nginx + Certbot HTTPS if Nginx is installed):

```bash
curl -fsSL https://raw.githubusercontent.com/EthanNixon-mascot/fragside-arena2/main/deploy/setup.sh | bash
```

Optional overrides (if you want a different port or domain):
```bash
PORT=8085 DOMAIN=arena2.fragside.com curl -fsSL https://raw.githubusercontent.com/EthanNixon-mascot/fragside-arena2/main/deploy/setup.sh | bash
```

Or run directly with Docker Compose:
```bash
git clone https://github.com/EthanNixon-mascot/fragside-arena2.git && cd fragside-arena2 && docker compose up -d --build
```

## Manual Deploy (Without Docker)

1. **Clone and build on your VPS** (requires Node.js 20+):
   ```bash
   sudo mkdir -p /var/www/arena2.fragside.com
   sudo chown -R $USER:$USER /var/www/arena2.fragside.com
   git clone https://github.com/EthanNixon-mascot/fragside-arena2.git /var/www/arena2.fragside.com
   cd /var/www/arena2.fragside.com
   npm ci
   npm run build
   ```
2. **Install the included Nginx site config** ([deploy/nginx-arena2.fragside.com.conf](./deploy/nginx-arena2.fragside.com.conf)):
   ```bash
   sudo cp deploy/nginx-arena2.fragside.com.conf /etc/nginx/sites-available/arena2.fragside.com
   sudo ln -s /etc/nginx/sites-available/arena2.fragside.com /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```
3. **Enable HTTPS via Certbot**:
   ```bash
   sudo certbot --nginx -d arena2.fragside.com
   ```

## Adding New Operator Models (`.glb`) Permanently

1. Drop your `.glb` file into `public/assets/models/operators/` (e.g., `my_seal.glb`).
2. Add an entry to `public/assets/models/operators/manifest.json` (or copy the snippet shown after testing it with **UPLOAD .GLB MODEL** in-game).
3. Run `npm run build` and redeploy. Models are automatically scaled to `targetHeight`, grounded at `y = 0`, mapped to Mixamo/humanoid animation clips if present, and bound to Head/Chest/Stomach/Limb hitboxes.

See [CREDITS.md](./CREDITS.md) for all CC0 and CC BY 4.0 asset licenses.
