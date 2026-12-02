import { type CatHost, type CatState, newCatState, stepCat } from "./cat.js";
import { CatModel, poseCat } from "./catModel.js";
import type { HerzieLighting, SchemeUniforms } from "./herzieMaterial.js";
import { type DogState, newDogState, stepDog } from "./robodog.js";
import { DogModel, poseDog } from "./robodogModel.js";

/** The walking spirits' item ids: they walk (cat.ts) rather than float.
 * Sleptwell, the cat; Megabyte, the robot dog (robodog.ts). */
export const SLEPTWELL_ID = "sleptwell";
export const MEGABYTE_ID = "megabyte";

/** Whether `itemId` is a spirit that walks rather than floats. */
export function isWalkingSpirit(itemId: string): boolean {
  return itemId === SLEPTWELL_ID || itemId === MEGABYTE_ID;
}

/** A spirit that walks after its herzie rather than floating: the cat, or
 * the robot dog, whose getting about is the cat's brain (its `walk`).
 * `pinned`: sat still beside it (a herzie on its own stage). */
export type Walker = { host: CatHost; pinned: boolean } & (
  | { kind: "cat"; model: CatModel; state: CatState }
  | { kind: "dog"; model: DogModel; dog: DogState }
);

/** The walking spirit `itemId` (see isWalkingSpirit), after `host`: its
 * body in the herzies' shading (`scheme`, `lighting`), its brain rolled
 * from `seed`. Its shaded materials are the caller's to dispose (with its
 * model's own: model.dispose). */
export function newWalker(
  itemId: string,
  seed: number,
  host: CatHost,
  pinned: boolean,
  scheme: SchemeUniforms,
  lighting?: HerzieLighting,
): Walker {
  return itemId === MEGABYTE_ID
    ? {
        kind: "dog",
        model: new DogModel(scheme, lighting),
        dog: newDogState(seed),
        host,
        pinned,
      }
    : {
        kind: "cat",
        model: new CatModel(scheme, lighting),
        state: newCatState(seed),
        host,
        pinned,
      };
}

/** A walker's getting about: its brain, or (the dog) the cat's under it. */
export function walking(w: Walker): CatState {
  return w.kind === "dog" ? w.dog.walk : w.state;
}

/** Moves a walker on by `dt` after its herzie, at `speed`. */
export function stepWalker(w: Walker, speed: number, dt: number): void {
  if (w.kind === "dog") stepDog(w.dog, w.host, speed, dt);
  else stepCat(w.state, w.host, speed, dt);
}

/** Poses a walker's body as its brain has it (at size 1: its host's space
 * carries the herzie's scale). */
export function poseWalker(w: Walker): void {
  if (w.kind === "dog") poseDog(w.model, w.dog, 1);
  else poseCat(w.model, w.state, 1);
}
