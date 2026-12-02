import * as THREE from "three";
import {
  type ColorTriplet,
  type FloatingSpiritSpheres,
  floatingSpiritSpheres,
  primitiveShading,
} from "../creature-renderer.js";
import { MODEL_SCALE } from "./HerzieModel.js";
import {
  type HerzieLighting,
  herzieMaterial,
  plainScheme,
} from "./herzieMaterial.js";

/** Its parts' own colours: none of a herzie's. */
const NO_COLORS: ColorTriplet = { dim: "#000", base: "#000", bright: "#000" };
const SPHERE = new THREE.SphereGeometry(1, 20, 14);

/**
 * A floating spirit on its own (the Greedy Spirit, the ghost: see
 * floatingSpiritSpheres), drawn as a herzie draws it beside itself: its
 * parts in the herzies' shading, at their size. Upright, its middle at the
 * group's origin and facing +z; its host moves it about.
 */
export class SpiritModel {
  readonly group = new THREE.Group();
  /** How high its middle hovers over the ground beside a herzie (world
   * units). */
  readonly hover: number;
  /** Its parts' shared uniforms. */
  private readonly scheme = plainScheme();
  private readonly materials: THREE.ShaderMaterial[] = [];

  /** Null for an item that isn't a floating spirit. */
  static of(itemId: string, lighting?: HerzieLighting): SpiritModel | null {
    const built = floatingSpiritSpheres(itemId);
    return built ? new SpiritModel(built, lighting) : null;
  }

  private constructor(built: FloatingSpiritSpheres, lighting?: HerzieLighting) {
    this.hover = built.hover * MODEL_SCALE;
    // Creature space: y down, its face toward −z; turned upright, facing +z.
    const parts = new THREE.Group();
    parts.rotation.x = Math.PI;
    parts.scale.setScalar(MODEL_SCALE);
    const byShading = new Map<string, THREE.ShaderMaterial>();
    for (const s of built.spheres) {
      const shading = primitiveShading(s, NO_COLORS);
      const key = JSON.stringify(shading);
      let material = byShading.get(key);
      if (!material) {
        material = herzieMaterial(shading, 0, null, this.scheme, lighting);
        byShading.set(key, material);
        this.materials.push(material);
      }
      const mesh = new THREE.Mesh(SPHERE, material);
      mesh.scale.setScalar(s.radius);
      mesh.position.set(...s.center);
      mesh.castShadow = true;
      parts.add(mesh);
    }
    this.group.add(parts);
  }

  dispose(): void {
    for (const m of this.materials) m.dispose();
  }
}
