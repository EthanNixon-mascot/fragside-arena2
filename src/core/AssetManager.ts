import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface PBRMaterialOptions {
  repeatX?: number;
  repeatY?: number;
  tint?: number;
  roughnessScale?: number;
  normalScale?: number;
  metalness?: number;
  envMapIntensity?: number;
}

export class AssetManager {
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly gltfLoader = new GLTFLoader();
  private readonly rgbeLoader = new RGBELoader();

  private readonly gltfCache = new Map<string, Promise<GLTF>>();
  private readonly materialCache = new Map<string, THREE.MeshStandardMaterial>();
  private maxAnisotropy = 4;

  constructor() {
    this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);
  }

  setMaxAnisotropy(value: number): void {
    this.maxAnisotropy = Math.min(8, Math.max(1, value));
  }

  async loadHDRI(url: string, renderer: THREE.WebGLRenderer): Promise<THREE.Texture> {
    const texture = await this.rgbeLoader.loadAsync(url);
    texture.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envRT = pmrem.fromEquirectangular(texture);
    pmrem.dispose();
    return envRT.texture;
  }

  loadPBRMaterial(texName: string, opts: PBRMaterialOptions = {}): THREE.MeshStandardMaterial {
    const key = `${texName}:${JSON.stringify(opts)}`;
    const cached = this.materialCache.get(key);
    if (cached) return cached;

    const repeatX = opts.repeatX ?? 1;
    const repeatY = opts.repeatY ?? 1;
    const basePath = `./assets/textures/${texName}`;

    const configureTex = (tex: THREE.Texture, isColor: boolean): THREE.Texture => {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
      tex.anisotropy = this.maxAnisotropy;
      tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.needsUpdate = true;
      return tex;
    };

    const diff = configureTex(this.textureLoader.load(`${basePath}/diff.jpg`), true);
    const norm = configureTex(this.textureLoader.load(`${basePath}/nor_gl.jpg`), false);
    const arm = configureTex(this.textureLoader.load(`${basePath}/arm.jpg`), false);

    // SOCOM 2 unified matte/grit material tuning: keep surfaces grounded, never plastic
    const mat = new THREE.MeshStandardMaterial({
      map: diff,
      normalMap: norm,
      normalScale: new THREE.Vector2(opts.normalScale ?? 1.15, opts.normalScale ?? 1.15),
      aoMap: arm,
      aoMapIntensity: 0.85,
      roughnessMap: arm,
      roughness: opts.roughnessScale ?? 0.96,
      metalnessMap: arm,
      metalness: opts.metalness ?? 0.12,
      color: new THREE.Color(opts.tint ?? 0xdcd7cb),
      envMapIntensity: opts.envMapIntensity ?? 0.55,
    });

    this.materialCache.set(key, mat);
    return mat;
  }

  async loadGLTF(url: string): Promise<GLTF> {
    let promise = this.gltfCache.get(url);
    if (!promise) {
      promise = this.gltfLoader.loadAsync(url).catch((err) => {
        this.gltfCache.delete(url);
        throw err;
      });
      this.gltfCache.set(url, promise);
    }
    return promise;
  }

  async cloneStaticGLTF(url: string, unifyOptions?: { tint?: string; roughnessFloor?: number }): Promise<THREE.Group> {
    const gltf = await this.loadGLTF(url);
    const clone = gltf.scene.clone(true);
    this.unifyMaterials(clone, unifyOptions?.tint, unifyOptions?.roughnessFloor ?? 0.55);
    return clone;
  }

  async cloneSkinnedGLTF(
    url: string,
    unifyOptions?: { tint?: string; roughnessFloor?: number },
  ): Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }> {
    const gltf = await this.loadGLTF(url);
    const cloned = SkeletonUtils.clone(gltf.scene);
    this.unifyMaterials(cloned, unifyOptions?.tint, unifyOptions?.roughnessFloor ?? 0.62);
    return { scene: cloned, animations: gltf.animations };
  }

  /**
   * Shared SOCOM 2 material unification pass:
   * - Clones materials so per-instance tints never leak across operators/props
   * - Enforces a minimum roughness floor so free models never look glossy/plastic
   * - Applies subtle military palette desaturation & consistent shadow flags
   */
  unifyMaterials(root: THREE.Object3D, tintHex?: string, roughnessFloor = 0.52): void {
    const tintColor = tintHex ? new THREE.Color(tintHex) : null;
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = true;
      obj.receiveShadow = true;
      obj.frustumCulled = false;

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const nextMats = mats.map((m) => {
        if (!(m instanceof THREE.MeshStandardMaterial)) return m;
        const mat = m.clone();
        if (mat.roughness < roughnessFloor) {
          mat.roughness = roughnessFloor;
        }
        mat.envMapIntensity = Math.min(mat.envMapIntensity ?? 1.0, 0.72);
        if (tintColor) {
          mat.color.multiply(tintColor);
        }
        if (mat.map) {
          mat.map.anisotropy = this.maxAnisotropy;
        }
        mat.needsUpdate = true;
        return mat;
      });
      obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
    });
  }
}
