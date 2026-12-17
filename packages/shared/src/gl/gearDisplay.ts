import * as THREE from "three";
import { getItem } from "../items.js";
import { HerzieModel } from "./HerzieModel.js";

/** A class instrument on its own, to put on display. */
export type GearDisplay = {
  /** It, standing about the origin: its length up, its face to +z, sized
   * to fit the room it was given. */
  object: THREE.Object3D;
  /** Greys it out, 0 (its own colours) to 1. */
  setGrey(grey: number): void;
  dispose(): void;
};

/**
 * The instrument `itemId` (a lute, a cymbal: anything a hand holds) on its
 * own: the very parts a herzie carries, shaded the same (HerzieModel builds
 * them, on a herzie that isn't drawn), stood upright and sized to fit
 * `width` across and `height` up. Null for an item no hand holds.
 */
export function gearDisplay(
  itemId: string,
  width: number,
  height: number,
): GearDisplay | null {
  const slot = getItem(itemId)?.equipSlot;
  if (slot !== "main_hand" && slot !== "off_hand") return null;
  const model = new HerzieModel({
    seed: "gear",
    stage: 3,
    equipped:
      slot === "main_hand" ? { main_hand: itemId } : { off_hand: itemId },
  });
  const box = new THREE.Box3();
  if (!model.displayGear(box)) {
    model.dispose();
    return null;
  }
  const size = box.getSize(new THREE.Vector3());
  const object = new THREE.Group();
  // As it turns, its depth comes round to its width.
  object.scale.setScalar(
    Math.min(width / Math.max(size.x, size.z), height / size.y),
  );
  object.add(model.root);
  return {
    object,
    setGrey: (grey) => model.setTint(grey, 1),
    dispose: () => model.dispose(),
  };
}
