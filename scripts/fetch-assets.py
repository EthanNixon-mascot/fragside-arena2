#!/usr/bin/env python3
"""
Downloads curated CC0 assets from Poly Haven (textures, 3D props, HDRI)
and the CC0 Free Firearms SFX Library mirror on GitHub into public/assets/.
All assets fetched by this script are CC0 1.0 (Public Domain).
"""

import json
import os
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "public", "assets")
UA = {"User-Agent": "FragsideArena2AssetFetcher/1.0"}

TEXTURES = [
    "clay_plaster",
    "concrete_floor_worn_001",
    "asphalt_02",
    "concrete_block_wall_02",
    "rusty_corrugated_iron",
    "brown_planks_03",
    "rusty_metal_04",
]

PROPS = [
    "concrete_road_barrier",
    "concrete_road_barrier_02",
    "old_military_crate",
    "wooden_crate_02",
    "ammo_box",
    "Barrel_01",
    "metal_jerrycan_green",
    "cement_bag",
    "exterior_aircon_unit",
    "utility_box_01",
    "old_tyre",
]

HDRIS = [
    "industrial_sunset_02_puresky",
]

SFX_BASE = "https://raw.githubusercontent.com/buddingmonkey/FreeFirearmsSFXLibrary/main/Prepared%20SFX/"
SFX_MAP = {
    "AR-15/D_32P.wav": "m4_shot.wav",
    "AK-47/C_28P.wav": "ak47_shot.wav",
    "1917/B_24P.wav": "sniper_shot.wav",
    "1911/A_42P.wav": "pistol_shot.wav",
    "AR-15/D_24P.wav": "m4_distant.wav",
    "AK-47/C_31P.wav": "ak47_distant.wav",
}


def fetch_json(url: str):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=25) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download_file(url: str, dest: str):
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return f"cached: {os.path.relpath(dest, ROOT)}"
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=45) as resp:
        data = resp.read()
    tmp = dest + ".part"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, dest)
    return f"ok ({len(data)//1024} KB): {os.path.relpath(dest, ROOT)}"


def collect_jobs():
    jobs = []

    # 1. Poly Haven PBR textures (1k jpg: Diffuse, nor_gl, arm)
    for name in TEXTURES:
        info = fetch_json(f"https://api.polyhaven.com/files/{name}")
        base_dir = os.path.join(ASSETS, "textures", name)
        for key, short in [("Diffuse", "diff"), ("nor_gl", "nor_gl"), ("arm", "arm")]:
            entry = info.get(key, {}).get("1k", {})
            fmt = entry.get("jpg") or entry.get("png")
            if fmt and "url" in fmt:
                ext = "jpg" if "jpg" in entry else "png"
                jobs.append((fmt["url"], os.path.join(base_dir, f"{short}.{ext}")))

    # 2. Poly Haven 3D props (1k gltf + bin + textures)
    for name in PROPS:
        info = fetch_json(f"https://api.polyhaven.com/files/{name}")
        gltf_1k = info.get("gltf", {}).get("1k", {}).get("gltf")
        if not gltf_1k:
            print(f"WARN: no 1k gltf for {name}", file=sys.stderr)
            continue
        base_dir = os.path.join(ASSETS, "models", "props", name)
        jobs.append((gltf_1k["url"], os.path.join(base_dir, f"{name}.gltf")))
        for rel_path, meta in gltf_1k.get("include", {}).items():
            jobs.append((meta["url"], os.path.join(base_dir, rel_path)))

    # 3. Poly Haven HDRI (1k hdr)
    for name in HDRIS:
        info = fetch_json(f"https://api.polyhaven.com/files/{name}")
        hdr = info.get("hdri", {}).get("1k", {}).get("hdr")
        if hdr and "url" in hdr:
            jobs.append((hdr["url"], os.path.join(ASSETS, "hdri", f"{name}_1k.hdr")))

    # 4. CC0 Firearm SFX
    for src, dst in SFX_MAP.items():
        jobs.append((SFX_BASE + src, os.path.join(ASSETS, "audio", dst)))

    return jobs


def main():
    print("Resolving CC0 asset manifests...")
    jobs = collect_jobs()
    print(f"Downloading {len(jobs)} files...")
    errors = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        futs = {pool.submit(download_file, url, dest): (url, dest) for url, dest in jobs}
        for fut in as_completed(futs):
            url, dest = futs[fut]
            try:
                msg = fut.result()
                print(" ", msg)
            except Exception as e:
                errors.append((url, str(e)))
                print(f"  ERROR {url}: {e}", file=sys.stderr)

    if errors:
        print(f"\nCompleted with {len(errors)} errors.", file=sys.stderr)
        sys.exit(1)
    print("\nAll CC0 assets fetched successfully.")


if __name__ == "__main__":
    main()
