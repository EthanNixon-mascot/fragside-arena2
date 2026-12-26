import * as THREE from 'three';
import { AssetManager } from '../core/AssetManager';
import type { SurfaceType } from '../core/AudioEngine';
import type { CollisionWorld } from '../physics/CollisionWorld';

export interface CoverNode {
  id: string;
  position: THREE.Vector3;
  peekOffset: THREE.Vector3;
  lane: 'left' | 'mid' | 'right';
  crouchCover: boolean;
}

export interface SpawnPoint {
  position: THREE.Vector3;
  yaw: number;
}

export interface ArenaData {
  root: THREE.Group;
  shootableMeshes: THREE.Object3D[];
  sealSpawn: SpawnPoint;
  opforSpawn: SpawnPoint;
  botCoverNodes: CoverNode[];
  botWaypoints: THREE.Vector3[];
  arenaBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

interface PropPlacement {
  model: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
  scale?: number;
  surface: SurfaceType;
  collider?: { hx: number; hy: number; hz: number; oy?: number };
  tint?: string;
}

export async function buildArenaCrossroads(
  scene: THREE.Scene,
  assets: AssetManager,
  collisionWorld: CollisionWorld,
): Promise<ArenaData> {
  const root = new THREE.Group();
  root.name = 'ArenaCrossroads';
  scene.add(root);

  const shootableMeshes: THREE.Object3D[] = [];

  const registerBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
    surface: SurfaceType,
    solid = true,
    rotY = 0,
  ): THREE.Mesh => {
    const geo = new THREE.BoxGeometry(w, h, d);
    // Add uv2 for ambient occlusion map support
    geo.setAttribute('uv2', geo.attributes.uv);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotY;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.surface = surface;
    root.add(mesh);
    shootableMeshes.push(mesh);

    if (solid) {
      collisionWorld.addBox(x, y, z, w * 0.5, h * 0.5, d * 0.5, rotY);
    }
    return mesh;
  };

  // --- SOCOM 2 Curated PBR Materials (Poly Haven 1K CC0) ---
  const matCourtyard = assets.loadPBRMaterial('concrete_floor_worn_001', {
    repeatX: 11,
    repeatY: 18,
    tint: 0xcbc2b0,
    roughnessScale: 0.96,
  });
  const matAsphaltLane = assets.loadPBRMaterial('asphalt_02', {
    repeatX: 3,
    repeatY: 16,
    tint: 0x9c9890,
    roughnessScale: 0.94,
  });
  const matStuccoWall = assets.loadPBRMaterial('clay_plaster', {
    repeatX: 8,
    repeatY: 2.2,
    tint: 0xc9b99c,
    roughnessScale: 0.97,
    normalScale: 1.25,
  });
  const matStuccoUpper = assets.loadPBRMaterial('clay_plaster', {
    repeatX: 5,
    repeatY: 1.8,
    tint: 0xbaa889,
    roughnessScale: 0.98,
  });
  const matCinderBlock = assets.loadPBRMaterial('concrete_block_wall_02', {
    repeatX: 10,
    repeatY: 1.2,
    tint: 0xb7b1a5,
    roughnessScale: 0.96,
  });
  const matPillar = assets.loadPBRMaterial('concrete_block_wall_02', {
    repeatX: 1.4,
    repeatY: 2.4,
    tint: 0xc0b5a2,
    roughnessScale: 0.96,
  });
  const matCorrugated = assets.loadPBRMaterial('rusty_corrugated_iron', {
    repeatX: 3,
    repeatY: 2,
    tint: 0xada79d,
    roughnessScale: 0.78,
    metalness: 0.55,
  });
  const matWoodDeck = assets.loadPBRMaterial('brown_planks_03', {
    repeatX: 2.5,
    repeatY: 1.5,
    tint: 0xb8a58c,
    roughnessScale: 0.92,
  });
  const matSteel = assets.loadPBRMaterial('rusty_metal_04', {
    repeatX: 1,
    repeatY: 2,
    tint: 0x7d7a74,
    roughnessScale: 0.65,
    metalness: 0.72,
  });
  const matWindowDark = new THREE.MeshStandardMaterial({
    color: 0x171819,
    roughness: 0.85,
    metalness: 0.1,
  });

  // --- 1. Floor & Ground Plane (46m x 28m playable compound) ---
  const floorGeo = new THREE.PlaneGeometry(34, 52);
  floorGeo.rotateX(-Math.PI / 2);
  floorGeo.setAttribute('uv2', floorGeo.attributes.uv);
  const floorMesh = new THREE.Mesh(floorGeo, matCourtyard);
  floorMesh.receiveShadow = true;
  floorMesh.userData.surface = 'concrete';
  root.add(floorMesh);
  shootableMeshes.push(floorMesh);

  // Flanking weathered asphalt walkways for clear visual lane reading
  for (const side of [-1, 1]) {
    const laneGeo = new THREE.PlaneGeometry(5.6, 44);
    laneGeo.rotateX(-Math.PI / 2);
    laneGeo.setAttribute('uv2', laneGeo.attributes.uv);
    const lane = new THREE.Mesh(laneGeo, matAsphaltLane);
    lane.position.set(side * 9.5, 0.008, 0);
    lane.receiveShadow = true;
    lane.userData.surface = 'concrete';
    root.add(lane);
  }

  // Subtle center mid-line curb strips
  registerBox(14, 0.06, 0.28, 0, 0.03, 0, matCinderBlock, 'concrete', false);

  // Outer desert skirt plane so distant vista stays grounded
  const outerGeo = new THREE.PlaneGeometry(240, 240);
  outerGeo.rotateX(-Math.PI / 2);
  const outerMat = new THREE.MeshStandardMaterial({
    color: 0x877b66,
    roughness: 0.99,
    metalness: 0,
  });
  const outerGround = new THREE.Mesh(outerGeo, outerMat);
  outerGround.position.y = -0.05;
  root.add(outerGround);

  // --- 2. SOCOM 2 Perimeter Compound Architecture (26m wide x 44m long) ---
  // North & South End Compound Walls (z = ±22.5)
  for (const dir of [-1, 1]) {
    const zWall = dir * 22.5;
    // Lower cinderblock base
    registerBox(27, 1.9, 1.0, 0, 0.95, zWall, matCinderBlock, 'concrete', true);
    // Upper clay plaster facade
    registerBox(27, 4.6, 0.9, 0, 4.2, zWall, matStuccoWall, 'concrete', true);
    // Rooftop parapet trim
    registerBox(27.4, 0.4, 1.15, 0, 6.65, zWall, matCinderBlock, 'concrete', false);

    // Architectural second-story backdrop silhouettes (SOCOM 2 Crossroads townhouses)
    registerBox(10.5, 4.2, 4.5, -7.2, 8.5, zWall + dir * 2.5, matStuccoUpper, 'concrete', false);
    registerBox(8.5, 5.2, 4.5, 6.8, 9.0, zWall + dir * 2.5, matStuccoWall, 'concrete', false);

    // Recessed shuttered windows (purely atmospheric above combat sightlines)
    for (const wx of [-9.5, -5.0, 5.2, 9.0]) {
      registerBox(1.5, 1.8, 0.2, wx, 4.4, zWall - dir * 0.42, matWindowDark, 'wood', false);
      registerBox(1.8, 0.16, 0.35, wx, 3.45, zWall - dir * 0.48, matCinderBlock, 'concrete', false);
    }

    // === SPAWN PROTECTION BLAST BUNKER (ZERO SPAWN-TO-SPAWN INSTANT KILLS!) ===
    // Solid full-height central blast wall right in front of each spawn (z = ±14.2, w = 8.4m, h = 2.65m)
    registerBox(8.4, 1.35, 0.9, 0, 0.675, dir * 14.2, matCinderBlock, 'concrete', true);
    registerBox(8.4, 1.30, 0.85, 0, 2.0, dir * 14.2, matStuccoWall, 'concrete', true);
    registerBox(8.6, 0.16, 1.0, 0, 2.72, dir * 14.2, matCinderBlock, 'concrete', false);

    // Flank spawn cover screens (blocks long flank spawn snipes while opening tactical peek doors)
    for (const px of [-8.2, 8.2]) {
      registerBox(3.4, 1.25, 0.85, px, 0.625, dir * 15.0, matCinderBlock, 'concrete', true);
      registerBox(3.4, 1.15, 0.80, px, 1.825, dir * 15.0, matStuccoWall, 'concrete', true);
    }

    // Spawn tactical pillars & corrugated steel canopy overhead
    for (const px of [-4.6, 4.6]) {
      registerBox(1.1, 3.3, 1.1, px, 1.65, dir * 16.4, matPillar, 'concrete', true);
    }
    registerBox(11.6, 0.14, 4.2, 0, 3.35, dir * 15.8, matCorrugated, 'metal', false);
    for (const sx of [-5.2, 5.2]) {
      registerBox(0.14, 3.3, 0.14, sx, 1.65, dir * 17.6, matSteel, 'metal', false);
    }
  }

  // East & West Side Perimeter Walls (x = ±13.2)
  for (const side of [-1, 1]) {
    const xWall = side * 13.2;
    registerBox(1.0, 1.8, 46, xWall, 0.9, 0, matCinderBlock, 'concrete', true);
    registerBox(0.9, 4.2, 46, xWall, 3.9, 0, matStuccoWall, 'concrete', true);
    registerBox(1.2, 0.38, 46.4, xWall, 6.15, 0, matCinderBlock, 'concrete', false);

    // Side compound rooftop blocks for skyline depth
    registerBox(5.5, 3.8, 12.0, xWall + side * 3.0, 7.8, -11, matStuccoUpper, 'concrete', false);
    registerBox(5.5, 4.6, 14.0, xWall + side * 3.0, 8.2, 10, matStuccoWall, 'concrete', false);

    // Overhanging corrugated flank awning near mid
    registerBox(3.6, 0.12, 9.5, xWall - side * 2.0, 3.3, 0, matCorrugated, 'metal', false);
    for (const az of [-4.2, 4.2]) {
      registerBox(0.14, 3.3, 0.14, xWall - side * 3.6, 1.65, az, matSteel, 'metal', true);
    }

    // Raised wooden firing step on flank (classic aim_map off-angle elevation)
    registerBox(2.4, 0.42, 4.6, side * 11.4, 0.21, 0, matWoodDeck, 'wood', true);
    // Low concrete parapet at step edge (crouch/head-glitch duel cover)
    registerBox(0.48, 1.18, 4.2, side * 10.0, 0.59, 0, matCinderBlock, 'concrete', true);

    // Flank alleyway cross-cover walls (z = ±9.6) so flanks have layered cover-to-cover advances
    for (const zDir of [-1, 1]) {
      registerBox(2.8, 1.25, 0.65, side * 10.6, 0.625, zDir * 9.6, matCinderBlock, 'concrete', true);
      registerBox(1.4, 1.10, 0.60, side * 11.3, 1.80, zDir * 9.6, matStuccoWall, 'concrete', true);
    }
  }

  // === DENSE SYMMETRICAL MID-ARENA TACTICAL ARCHITECTURE (CS aim_map + SOCOM Crossroads) ===
  // 1. Central Mid Pillbox (x = 0, z = 0) — tall core + waist-high firing wings
  registerBox(3.4, 1.3, 2.4, 0, 0.65, 0, matCinderBlock, 'concrete', true);
  registerBox(3.4, 1.15, 2.3, 0, 1.875, 0, matStuccoWall, 'concrete', true);
  registerBox(3.6, 0.15, 2.5, 0, 2.52, 0, matCinderBlock, 'concrete', false);
  // Low concrete head-glitch wings extending left/right from central pillbox
  registerBox(2.0, 1.12, 0.65, -2.7, 0.56, 0.25, matCinderBlock, 'concrete', true);
  registerBox(2.0, 1.12, 0.65, 2.7, 0.56, -0.25, matCinderBlock, 'concrete', true);

  // 2. Four Symmetrical Inner Courtyard L-Bunkers (x = ±5.2, z = ±7.2)
  for (const dir of [-1, 1]) {
    for (const side of [-1, 1]) {
      const bx = side * 5.2;
      const bz = dir * 7.4;
      // Standing-height main wall (allows crisp shoulder-peeking!)
      registerBox(2.6, 1.2, 0.7, bx, 0.6, bz, matCinderBlock, 'concrete', true);
      registerBox(2.6, 0.95, 0.65, bx, 1.675, bz, matStuccoWall, 'concrete', true);
      // Perpendicular waist-high return wing (protects flank while holding mid!)
      registerBox(0.65, 1.12, 2.2, bx - side * 1.1, 0.56, bz + dir * 1.35, matCinderBlock, 'concrete', true);
    }
  }

  // 3. Low Mid-Lane Chest-High Cover Walls (x = 0, z = ±8.6) for tight center-lane peeks
  for (const dir of [-1, 1]) {
    registerBox(3.6, 1.14, 0.65, 0, 0.57, dir * 8.6, matCinderBlock, 'concrete', true);
  }

  // --- 3. Recoil / Spray Wall on East Spawn Side (labeled target panel) ---
  const sprayPanelMat = createSprayTargetMaterial();
  const sprayWall = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 2.6), sprayPanelMat);
  sprayWall.position.set(12.68, 1.65, 13.5);
  sprayWall.rotation.y = -Math.PI / 2;
  sprayWall.userData.surface = 'concrete';
  root.add(sprayWall);
  shootableMeshes.push(sprayWall);

  // --- 4. Symmetrical Tactical Cover Props (Real Poly Haven CC0 3D Props — ZERO hardware bags!) ---
  const propPlacements: PropPlacement[] = [
    // Angled concrete Jersey barriers framing mid & inner lanes
    { model: 'concrete_road_barrier', x: -3.8, y: 0, z: 3.6, rotY: 0.25, scale: 1.08, surface: 'concrete', collider: { hx: 1.18, hy: 0.58, hz: 0.44, oy: 0.58 } },
    { model: 'concrete_road_barrier', x: 3.8, y: 0, z: -3.6, rotY: Math.PI + 0.25, scale: 1.08, surface: 'concrete', collider: { hx: 1.18, hy: 0.58, hz: 0.44, oy: 0.58 } },
    { model: 'concrete_road_barrier_02', x: 3.8, y: 0, z: 3.8, rotY: -0.22, scale: 1.08, surface: 'concrete', collider: { hx: 1.18, hy: 0.58, hz: 0.44, oy: 0.58 } },
    { model: 'concrete_road_barrier_02', x: -3.8, y: 0, z: -3.8, rotY: Math.PI - 0.22, scale: 1.08, surface: 'concrete', collider: { hx: 1.18, hy: 0.58, hz: 0.44, oy: 0.58 } },

    // Spawn-exit flanking Jersey barriers (extra cover stepping out from spawn blast wall)
    { model: 'concrete_road_barrier_02', x: -5.8, y: 0, z: 12.2, rotY: 0.4, scale: 1.0, surface: 'concrete', collider: { hx: 1.1, hy: 0.54, hz: 0.4, oy: 0.54 } },
    { model: 'concrete_road_barrier_02', x: 5.8, y: 0, z: -12.2, rotY: Math.PI + 0.4, scale: 1.0, surface: 'concrete', collider: { hx: 1.1, hy: 0.54, hz: 0.4, oy: 0.54 } },
    { model: 'concrete_road_barrier', x: 5.8, y: 0, z: 12.2, rotY: -0.4, scale: 1.0, surface: 'concrete', collider: { hx: 1.1, hy: 0.54, hz: 0.4, oy: 0.54 } },
    { model: 'concrete_road_barrier', x: -5.8, y: 0, z: -12.2, rotY: Math.PI - 0.4, scale: 1.0, surface: 'concrete', collider: { hx: 1.1, hy: 0.54, hz: 0.4, oy: 0.54 } },

    // Military supply crates & stacked footlockers tucked tightly beside cover walls
    { model: 'old_military_crate', x: -2.4, y: 0, z: 11.4, rotY: 0.08, scale: 1.4, surface: 'wood', collider: { hx: 0.98, hy: 0.58, hz: 0.62, oy: 0.58 } },
    { model: 'old_military_crate', x: 2.4, y: 0, z: -11.4, rotY: Math.PI + 0.08, scale: 1.4, surface: 'wood', collider: { hx: 0.98, hy: 0.58, hz: 0.62, oy: 0.58 } },
    { model: 'wooden_crate_02', x: 2.5, y: 0, z: 11.4, rotY: -0.1, scale: 1.25, surface: 'wood', collider: { hx: 0.72, hy: 0.55, hz: 0.72, oy: 0.55 } },
    { model: 'wooden_crate_02', x: 2.5, y: 0.58, z: 11.4, rotY: 0.16, scale: 1.05, surface: 'wood', collider: { hx: 0.62, hy: 0.35, hz: 0.62, oy: 0.35 } },
    { model: 'wooden_crate_02', x: -2.5, y: 0, z: -11.4, rotY: Math.PI - 0.1, scale: 1.25, surface: 'wood', collider: { hx: 0.72, hy: 0.55, hz: 0.72, oy: 0.55 } },
    { model: 'wooden_crate_02', x: -2.5, y: 0.58, z: -11.4, rotY: -0.16, scale: 1.05, surface: 'wood', collider: { hx: 0.62, hy: 0.35, hz: 0.62, oy: 0.35 } },

    // Ammo boxes on crates & beside bunkers
    { model: 'ammo_box', x: -2.2, y: 0.55, z: 11.4, rotY: 0.45, scale: 1.45, surface: 'metal' },
    { model: 'ammo_box', x: 2.2, y: 0.55, z: -11.4, rotY: -2.6, scale: 1.45, surface: 'metal' },
    { model: 'ammo_box', x: -1.1, y: 0, z: 1.6, rotY: 0.3, scale: 1.5, surface: 'metal' },
    { model: 'ammo_box', x: 1.1, y: 0, z: -1.6, rotY: -2.8, scale: 1.5, surface: 'metal' },

    // Rusted oil drums & military jerrycans along outer mid flank lanes
    { model: 'Barrel_01', x: -7.2, y: 0, z: 0.7, rotY: 0.4, scale: 1.08, surface: 'metal', collider: { hx: 0.38, hy: 0.5, hz: 0.38, oy: 0.5 } },
    { model: 'Barrel_01', x: -7.7, y: 0, z: -0.2, rotY: 1.8, scale: 1.08, surface: 'metal', collider: { hx: 0.38, hy: 0.5, hz: 0.38, oy: 0.5 } },
    { model: 'Barrel_01', x: 7.2, y: 0, z: -0.7, rotY: 2.1, scale: 1.08, surface: 'metal', collider: { hx: 0.38, hy: 0.5, hz: 0.38, oy: 0.5 } },
    { model: 'Barrel_01', x: 7.7, y: 0, z: 0.2, rotY: 0.9, scale: 1.08, surface: 'metal', collider: { hx: 0.38, hy: 0.5, hz: 0.38, oy: 0.5 } },
    { model: 'Barrel_01', x: -8.6, y: 0, z: 5.2, rotY: 1.2, scale: 1.05, surface: 'metal', collider: { hx: 0.36, hy: 0.48, hz: 0.36, oy: 0.48 } },
    { model: 'Barrel_01', x: 8.6, y: 0, z: -5.2, rotY: 2.4, scale: 1.05, surface: 'metal', collider: { hx: 0.36, hy: 0.48, hz: 0.36, oy: 0.48 } },
    { model: 'metal_jerrycan_green', x: -6.7, y: 0, z: 1.25, rotY: 0.7, scale: 1.2, surface: 'metal' },
    { model: 'metal_jerrycan_green', x: 6.7, y: 0, z: -1.25, rotY: -2.4, scale: 1.2, surface: 'metal' },

    // Compound architectural detailing: mounted AC units, utility boxes & battlefield tyres
    { model: 'exterior_aircon_unit', x: -12.45, y: 2.9, z: 9.5, rotY: Math.PI / 2, scale: 1.15, surface: 'metal' },
    { model: 'exterior_aircon_unit', x: 12.45, y: 2.9, z: -9.5, rotY: -Math.PI / 2, scale: 1.15, surface: 'metal' },
    { model: 'utility_box_01', x: -12.6, y: 1.45, z: -12.5, rotY: Math.PI / 2, scale: 1.25, surface: 'metal' },
    { model: 'utility_box_01', x: 12.6, y: 1.45, z: 12.5, rotY: -Math.PI / 2, scale: 1.25, surface: 'metal' },
    { model: 'old_tyre', x: -11.4, y: 0, z: 14.5, rotY: 0.3, scale: 1.15, surface: 'dirt' },
    { model: 'old_tyre', x: 11.4, y: 0, z: -14.5, rotY: 1.1, scale: 1.15, surface: 'dirt' },
  ];

  // Load all unique prop GLTFs in parallel
  const uniqueModels = [...new Set(propPlacements.map((p) => p.model))];
  await Promise.all(
    uniqueModels.map((m) => assets.loadGLTF(`./assets/models/props/${m}/${m}.gltf`).catch(() => null)),
  );

  for (const p of propPlacements) {
    try {
      const meshGroup = await assets.cloneStaticGLTF(`./assets/models/props/${p.model}/${p.model}.gltf`, {
        tint: p.tint ?? '#e3dfd5',
        roughnessFloor: 0.56,
      });
      if (p.scale) meshGroup.scale.setScalar(p.scale);

      // Measure exact unrotated local bounds BEFORE rotating/positioning so OBB matches visual mesh tightly!
      let localCenter: THREE.Vector3 | null = null;
      let localHalf: THREE.Vector3 | null = null;
      if (p.collider) {
        meshGroup.updateMatrixWorld(true);
        const propBox = new THREE.Box3().setFromObject(meshGroup);
        localCenter = new THREE.Vector3();
        localHalf = new THREE.Vector3();
        propBox.getCenter(localCenter);
        propBox.getSize(localHalf).multiplyScalar(0.5);
      }

      meshGroup.position.set(p.x, p.y, p.z);
      meshGroup.rotation.y = p.rotY;
      meshGroup.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.userData.surface = p.surface;
          shootableMeshes.push(child);
        }
      });
      root.add(meshGroup);

      if (p.collider && localCenter && localHalf) {
        // Transform local Box3 center by rotY into world space & apply a subtle 4% XZ bevel inset for smooth gliding
        const cos = Math.cos(p.rotY);
        const sin = Math.sin(p.rotY);
        const wcx = p.x + localCenter.x * cos + localCenter.z * sin;
        const wcy = p.y + localCenter.y;
        const wcz = p.z - localCenter.x * sin + localCenter.z * cos;
        collisionWorld.addBox(
          wcx,
          wcy,
          wcz,
          Math.max(0.14, localHalf.x * 0.96),
          Math.max(0.14, localHalf.y),
          Math.max(0.14, localHalf.z * 0.96),
          p.rotY,
        );
      }
    } catch {
      // Skip if an optional prop fails to load
    }
  }

  // --- 5. Tactical Cover Nodes & Open-Floor Waypoint Graph for 1v1 Duel Bot ---
  const botCoverNodes: CoverNode[] = [
    { id: 'opfor_spawn_l', position: new THREE.Vector3(-4.8, 0, -15.4), peekOffset: new THREE.Vector3(-5.4, 0, -12.8), lane: 'left', crouchCover: false },
    { id: 'opfor_spawn_r', position: new THREE.Vector3(4.8, 0, -15.4), peekOffset: new THREE.Vector3(5.4, 0, -12.8), lane: 'right', crouchCover: false },
    { id: 'opfor_bunker_l', position: new THREE.Vector3(-5.2, 0, -9.0), peekOffset: new THREE.Vector3(-2.8, 0, -6.8), lane: 'left', crouchCover: false },
    { id: 'opfor_bunker_r', position: new THREE.Vector3(5.2, 0, -9.0), peekOffset: new THREE.Vector3(2.8, 0, -6.8), lane: 'right', crouchCover: false },
    { id: 'opfor_mid_wall', position: new THREE.Vector3(0.0, 0, -9.8), peekOffset: new THREE.Vector3(-2.3, 0, -8.2), lane: 'mid', crouchCover: true },
    { id: 'mid_pillbox_l', position: new THREE.Vector3(-1.4, 0, -2.4), peekOffset: new THREE.Vector3(-3.2, 0, -2.0), lane: 'mid', crouchCover: true },
    { id: 'mid_pillbox_r', position: new THREE.Vector3(1.4, 0, -2.4), peekOffset: new THREE.Vector3(3.2, 0, -2.0), lane: 'mid', crouchCover: true },
    { id: 'flank_l_wall', position: new THREE.Vector3(-8.4, 0, -10.8), peekOffset: new THREE.Vector3(-7.6, 0, -6.6), lane: 'left', crouchCover: false },
    { id: 'flank_r_wall', position: new THREE.Vector3(8.4, 0, -10.8), peekOffset: new THREE.Vector3(7.6, 0, -6.6), lane: 'right', crouchCover: false },
  ];

  // Clean open-floor navigation waypoints (auto-connected via CollisionWorld raycast in DuelBot)
  const botWaypoints: THREE.Vector3[] = [
    // OPFOR Spawn & both doorway exits around Spawn Blast Bunker (z = -14.2, x in [-4.2, 4.2])
    new THREE.Vector3(0.0, 0, -18.6),
    new THREE.Vector3(-3.2, 0, -18.2),
    new THREE.Vector3(3.2, 0, -18.2),
    new THREE.Vector3(-5.4, 0, -17.4),
    new THREE.Vector3(5.4, 0, -17.4),
    new THREE.Vector3(-5.4, 0, -14.4),
    new THREE.Vector3(5.4, 0, -14.4),
    new THREE.Vector3(-11.0, 0, -17.0),
    new THREE.Vector3(11.0, 0, -17.0),
    new THREE.Vector3(-11.0, 0, -13.4),
    new THREE.Vector3(11.0, 0, -13.4),
    // North courtyard connectors (clear of crates at (±2.4, -11.4) & L-bunkers at (±5.2, -7.4))
    new THREE.Vector3(-4.6, 0, -12.4),
    new THREE.Vector3(4.6, 0, -12.4),
    new THREE.Vector3(0.0, 0, -12.2),
    new THREE.Vector3(-7.8, 0, -11.4),
    new THREE.Vector3(7.8, 0, -11.4),
    new THREE.Vector3(-2.4, 0, -9.8),
    new THREE.Vector3(2.4, 0, -9.8),
    new THREE.Vector3(0.0, 0, -9.8),
    new THREE.Vector3(-7.6, 0, -7.2),
    new THREE.Vector3(7.6, 0, -7.2),
    new THREE.Vector3(-2.6, 0, -6.4),
    new THREE.Vector3(2.6, 0, -6.4),
    // Mid-arena lanes & flanks
    new THREE.Vector3(-6.2, 0, -3.6),
    new THREE.Vector3(6.2, 0, -3.6),
    new THREE.Vector3(-1.8, 0, -3.2),
    new THREE.Vector3(1.8, 0, -3.2),
    new THREE.Vector3(-5.6, 0, -0.4),
    new THREE.Vector3(5.6, 0, -0.4),
    new THREE.Vector3(-8.4, 0, -3.0),
    new THREE.Vector3(8.4, 0, -3.0),
  ];

  return {
    root,
    shootableMeshes,
    sealSpawn: { position: new THREE.Vector3(0, 0, 18.8), yaw: 0 },
    opforSpawn: { position: new THREE.Vector3(0, 0, -18.8), yaw: Math.PI },
    botCoverNodes,
    botWaypoints,
    arenaBounds: { minX: -12.2, maxX: 12.2, minZ: -21.2, maxZ: 21.2 },
  };
}

function createSprayTargetMaterial(): THREE.MeshStandardMaterial {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 320;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#c5bfb0';
  ctx.fillRect(0, 0, 512, 320);

  // Subtle grime border
  ctx.strokeStyle = '#3f3d37';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 502, 310);

  // Range grid lines
  ctx.strokeStyle = 'rgba(55, 52, 46, 0.24)';
  ctx.lineWidth = 2;
  for (let x = 64; x < 512; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 20);
    ctx.lineTo(x, 300);
    ctx.stroke();
  }
  for (let y = 64; y < 320; y += 64) {
    ctx.beginPath();
    ctx.moveTo(20, y);
    ctx.lineTo(492, y);
    ctx.stroke();
  }

  // Military silhouette bullseye
  ctx.strokeStyle = '#2d3328';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(256, 168, 72, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(256, 168, 36, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#8b2e22';
  ctx.beginPath();
  ctx.arc(256, 168, 10, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#2c2b26';
  ctx.font = 'bold 20px monospace';
  ctx.fillText('SPRAY PATTERN CALIBRATION WALL // 15M', 32, 40);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.94,
    metalness: 0.04,
  });
}
