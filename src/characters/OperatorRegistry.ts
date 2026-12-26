export type Faction = 'SEAL' | 'OPFOR' | 'CUSTOM';

export interface OperatorEntry {
  id: string;
  name: string;
  unit: string;
  faction: Faction;
  slot: number;
  bio: string;
  glbUrl: string;
  targetHeight: number;
  rotationY: number;
  tint?: string;
  accent?: string;
  isCustomUpload?: boolean;
  fileName?: string;
}

interface ManifestFile {
  version: number;
  operators: OperatorEntry[];
}

export class OperatorRegistry {
  private operators: OperatorEntry[] = [];
  private customCounter = 1;

  async loadManifest(url = './assets/models/operators/manifest.json'): Promise<OperatorEntry[]> {
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as ManifestFile;
      this.operators = data.operators ?? [];
    } catch {
      this.operators = [
        {
          id: 'seal_specter',
          name: 'SPECTER',
          unit: 'SEAL Team 6',
          faction: 'SEAL',
          slot: 1,
          bio: 'Default tactical operator.',
          glbUrl: './assets/models/operators/bamen_soldier.glb',
          targetHeight: 1.82,
          rotationY: 0,
        },
      ];
    }
    return this.operators;
  }

  getAll(): OperatorEntry[] {
    return this.operators;
  }

  getByFaction(faction: Faction): OperatorEntry[] {
    return this.operators.filter((o) => o.faction === faction);
  }

  getById(id: string): OperatorEntry {
    return this.operators.find((o) => o.id === id) ?? this.operators[0];
  }

  /**
   * Registers a user-uploaded .glb file at runtime via Object URL so the user can
   * immediately preview, fight against, or play as any custom Sketchfab/itch.io/Mixamo model.
   */
  registerCustomUpload(
    file: File,
    opts?: { name?: string; faction?: Faction; targetHeight?: number; rotationY?: number },
  ): OperatorEntry {
    const objectUrl = URL.createObjectURL(file);
    const cleanName = (opts?.name || file.name.replace(/\.(glb|gltf)$/i, ''))
      .replace(/[_-]+/g, ' ')
      .toUpperCase()
      .slice(0, 18);
    const slug = file.name.replace(/\.(glb|gltf)$/i, '').replace(/[^a-z0-9]+/gi, '_').toLowerCase();
    const entry: OperatorEntry = {
      id: `custom_${slug}_${this.customCounter++}`,
      name: cleanName || `CUSTOM ${this.customCounter}`,
      unit: `Uploaded GLB (${Math.max(1, Math.round(file.size / 1024))} KB)`,
      faction: opts?.faction ?? 'CUSTOM',
      slot: this.operators.filter((o) => o.faction === (opts?.faction ?? 'CUSTOM')).length + 1,
      bio: `Runtime-uploaded custom model "${file.name}". Export its manifest snippet below to add it permanently to public/assets/models/operators/ on your VPS.`,
      glbUrl: objectUrl,
      targetHeight: opts?.targetHeight ?? 1.8,
      rotationY: opts?.rotationY ?? 0,
      isCustomUpload: true,
      fileName: file.name,
    };
    this.operators.push(entry);
    return entry;
  }

  /** Generates a ready-to-paste manifest.json entry for permanent VPS deployment */
  exportManifestSnippet(entry: OperatorEntry): string {
    const fileName = entry.fileName || `${entry.id}.glb`;
    return JSON.stringify(
      {
        id: entry.id,
        name: entry.name,
        unit: entry.unit.startsWith('Uploaded') ? 'Custom Operator' : entry.unit,
        faction: entry.faction === 'CUSTOM' ? 'SEAL' : entry.faction,
        slot: entry.slot,
        bio: 'Custom operator model added to Fragside Arena 2.',
        glbUrl: `./assets/models/operators/${fileName}`,
        targetHeight: entry.targetHeight,
        rotationY: entry.rotationY,
      },
      null,
      2,
    );
  }
}
