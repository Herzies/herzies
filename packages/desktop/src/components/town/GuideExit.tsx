import type { HerzieModel } from "@herzies/shared/gl";
import { useFrame } from "@react-three/fiber";
import { useReducer, useRef } from "react";
import * as THREE from "three";
import { guideLeft, useTutorial } from "../../lib/tutorial";
import { keepAtHome } from "./HomeLayer";
import { useTownRuntime } from "./runtime";
import { sfxRiftClose, sfxRiftOpen } from "./sfx";
import { RIFT, type Rift, RiftView, riftEndsAt } from "./vfx/Rifts";

/** Its hole's rim: the guide's own lavender. */
export const GUIDE_RIM = "#9b86f0";
/** Where the hole opens from where the guide floats: this far on from the
 * herzie's side of it, and this far up (near enough to stay in Home's
 * small window, the guide being at its herzie's right there). */
const OUT = 0.4;
const UP = 0.9;
/** It's at the hole once it's this near its middle, or has had this long to
 * get there; it's then drawn in, shrinking, over PULL_MS. */
const NEAR = 0.2;
const REACH_MS = 1_400;
const PULL_MS = 260;

type Exit = {
  rift: Rift;
  herzie: HerzieModel;
  spirit: THREE.Object3D;
  /** When it reached the hole (performance.now() ms); null: on its way. */
  inAt: number | null;
  /** It's through, and the hole is closing. */
  gone: boolean;
};

const scratch = new THREE.Vector3();
const scratchHerzie = new THREE.Vector3();
/** A hole of the guide's is on Home's layer, like the ones drops fall
 * from: it comes and goes at Home too. */
export const guideHoleAtHome = (group: THREE.Group | null) => {
  if (group) keepAtHome(group);
};

/** Where the guide's hole opens (into `out`): out from the herzie, past
 * where its `spirit` floats, and up. */
export function guideHoleAt(
  herzie: HerzieModel,
  spirit: THREE.Object3D,
  out: THREE.Vector3,
): THREE.Vector3 {
  spirit.getWorldPosition(out);
  herzie.root.getWorldPosition(scratchHerzie);
  scratch.subVectors(out, scratchHerzie).setY(0);
  if (scratch.lengthSq() < 1e-6) scratch.set(1, 0, 0);
  return out.addScaledVector(scratch.normalize(), OUT).setY(out.y + UP);
}

/**
 * How the tutorial's guide goes, once it's said goodbye (lib/tutorial's
 * `leaving`): one of the little black holes things drop out of (vfx/Rifts)
 * opens beside it, it flies in, and the hole closes on it. The tutorial is
 * told once it's through (guideLeft), and takes it off the herzie.
 *
 * At Home too: the hole is on Home's layer, like the ones drops fall from.
 * Aboard a sky ship there's no hole (the guide's on the deck, the hole
 * would be in the sky): it's simply gone.
 */
export function GuideExit() {
  const rt = useTownRuntime();
  const leaving = useTutorial().leaving;
  const exit = useRef<Exit | null>(null);
  const count = useRef(0);
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  useFrame(() => {
    const now = performance.now();
    let e = exit.current;
    if (leaving && !e) {
      const herzie = rt.playerHerzie;
      const spirit = herzie?.companionNode;
      if (!herzie || !spirit || herzie.frame) {
        guideLeft();
        return;
      }
      const at = guideHoleAt(herzie, spirit, new THREE.Vector3());
      e = exit.current = {
        rift: {
          key: `guide:${count.current++}`,
          at,
          tier: 0,
          radius: RIFT.small,
          color: new THREE.Color(GUIDE_RIM),
          openAt: now,
          // Held open until it's in.
          ejectAt: Number.POSITIVE_INFINITY,
          closeAt: Number.POSITIVE_INFINITY,
          vanish: true,
        },
        herzie,
        spirit,
        inAt: null,
        gone: false,
      };
      herzie.fetch(at);
      sfxRiftOpen();
      rerender();
    }
    if (!e) return;
    const { rift, herzie, spirit } = e;
    if (e.gone) {
      if (now < riftEndsAt(rift)) return;
      // Still the same herzie, guide and all (the tutorial had more for it
      // to say): it's back as it was.
      if (rt.playerHerzie === herzie) spirit.scale.setScalar(1);
      exit.current = null;
      rerender();
      return;
    }
    const open = now - rift.openAt;
    const at = herzie.companionPosition(scratch);
    if (
      e.inAt === null &&
      open >= RIFT.vanishOpenMs &&
      (open >= REACH_MS || !at || at.distanceTo(rift.at) < NEAR)
    )
      e.inAt = now;
    const pulled = e.inAt === null ? 0 : (now - e.inAt) / PULL_MS;
    spirit.scale.setScalar(Math.max(0, 1 - pulled * pulled));
    // In; or taken off some other way meanwhile (a skip, the herzie
    // redrawn): the hole closes either way.
    if (pulled < 1 && leaving && rt.playerHerzie === herzie) return;
    e.gone = true;
    rift.ejectAt = rift.closeAt = now;
    herzie.fetch(null);
    sfxRiftClose();
    guideLeft();
  });

  const rift = exit.current?.rift;
  return rift ? (
    <RiftView key={rift.key} rift={rift} onGroup={guideHoleAtHome} />
  ) : null;
}
