import { useBeforePhysicsStep, useRapier } from "@react-three/rapier";
import { useEffect, useMemo, useRef } from "react";
import { standY } from "./airship/boarding";
import { FRESH_ROOM, freeFrom, openAt, putBack, STAND_ROOM } from "./lastPlace";
import type { TownMap } from "./map";
import { townLive, townSave, useTownRuntime } from "./runtime";

/** Steps before it's looked at: what's solid is only found once the
 * physics has been round. */
const SETTLE_STEPS = 2;
/** The height looked at over the ground, and half how tall: a herzie's
 * chest. */
const CHEST = 0.9;
const HALF_HEIGHT = 0.3;
/** Further than this from where it was put back, it's walked off. */
const MOVED = 0.05;
const UPRIGHT = { x: 0, y: 0, z: 0, w: 1 };

/**
 * A herzie put back where it was left (see lastPlace) may find something
 * there that wasn't: a tree, a bench, a visitor. Till it's walked off the
 * spot, it's moved to the nearest one that's free. `visitors` is whoever's
 * in town: looked at again as they turn up.
 */
export function Footing({
  map,
  visitors,
}: {
  map: TownMap;
  visitors: readonly unknown[];
}) {
  const { world, rapier } = useRapier();
  const rt = useTownRuntime();
  const wait = useRef(SETTLE_STEPS);
  const bodies = useMemo(
    () => ({
      stand: new rapier.Capsule(HALF_HEIGHT, STAND_ROOM),
      fresh: new rapier.Capsule(HALF_HEIGHT, FRESH_ROOM),
    }),
    [rapier],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: looked at again for each
  useEffect(() => {
    wait.current = SETTLE_STEPS;
  }, [visitors]);

  useBeforePhysicsStep(() => {
    const at = putBack.at;
    if (!at || at.map !== map.id || !rt.playerRigidBody) return;
    if (
      townSave.map !== map.id ||
      townLive.seat ||
      Math.hypot(townSave.x - at.x, townSave.z - at.z) > MOVED
    ) {
      putBack.at = null;
      return;
    }
    if (wait.current < 0 || wait.current-- > 0) return;
    const clear = (x: number, z: number, body: "stand" | "fresh") =>
      !world.intersectionWithShape(
        { x, y: standY(map, x, z) + CHEST, z },
        UPRIGHT,
        bodies[body],
        rapier.QueryFilterFlags.EXCLUDE_SENSORS,
        undefined,
        undefined,
        rt.playerRigidBody ?? undefined,
      );
    if (clear(at.x, at.z, "stand")) return;
    const { x, z, heading } = freeFrom(
      map,
      { x: at.x, z: at.z, heading: townSave.heading },
      (nx, nz) => openAt(map, nx, nz, FRESH_ROOM) && clear(nx, nz, "fresh"),
    );
    Object.assign(townSave, { x, z, heading });
    townLive.teleport = { x, z, heading };
    putBack.at = { map: map.id, x, z };
  });
  return null;
}
