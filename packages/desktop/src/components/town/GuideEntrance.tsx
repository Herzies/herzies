import type { HerzieModel } from "@herzies/shared/gl";
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { guideArrived, useTutorial } from "../../lib/tutorial";
import { GUIDE_RIM, guideHoleAt, guideHoleAtHome } from "./GuideExit";
import { hatchLandedAt, useHatch } from "./hatch";
import { useTownRuntime } from "./runtime";
import { sfxRiftClose, sfxRiftEject, sfxRiftOpen } from "./sfx";
import { RIFT, type Rift, RiftView, riftEndsAt } from "./vfx/Rifts";

/** How long its herzie stands there alone, once it's landed, before the
 * guide's hole opens. */
const AFTER_MS = 2_600;
/** The hole's open a while (RIFT.smallOpenMs) before the guide comes out of
 * it (it gets there unseen meanwhile), which takes this long, growing from
 * nothing; the hole shuts behind it. */
const OUT_MS = 300;

const SHUT = Number.POSITIVE_INFINITY;

/**
 * How the tutorial's guide comes to a herzie that's just hatched (the
 * tutorial's `arriving`, see town/hatch): a few seconds after it's landed,
 * one of the little black holes things drop out of (vfx/Rifts) opens
 * beside it, the guide comes out and floats to its place, and the hole
 * shuts. The tutorial is told once it's there (guideArrived), and starts.
 *
 * The guide is in the herzie's model from the hatching on (TownWorld), so
 * its shaders are compiled before it shows: until its hole lets it out it's
 * drawn at no size. The mirror of GuideExit.
 */
export function GuideEntrance() {
  const rt = useTownRuntime();
  const arriving = useTutorial().arriving;
  const hatch = useHatch();
  /** A herzie's hatching here, or has and its guide's due: not seen yet. */
  const due =
    arriving || (hatch.phase !== "none" && !hatch.preview && !hatch.another);
  const rift = useMemo<Rift>(
    () => ({
      key: "guide-in",
      at: new THREE.Vector3(),
      tier: 0,
      radius: RIFT.small,
      color: new THREE.Color(GUIDE_RIM),
      openAt: SHUT,
      ejectAt: SHUT,
      closeAt: SHUT,
      // No working, no flicker: it knows what it's bringing.
      vanish: true,
    }),
    [],
  );
  /** Its hole is open (or shutting). */
  const [open, setOpen] = useState(false);
  const entrance = useRef({
    /** The spirit is held at no size. */
    hidden: false,
    /** The herzie whose spirit was sent to the hole. */
    sent: null as HerzieModel | null,
    out: false,
    shut: false,
  });

  useFrame(() => {
    const e = entrance.current;
    const herzie = rt.playerHerzie;
    const spirit = herzie?.companionNode ?? null;
    if (!open) {
      if (!due) {
        // Not coming by a hole after all (a skip, nothing to draw it):
        // there as it is.
        if (e.hidden) spirit?.scale.setScalar(1);
        e.hidden = false;
        return;
      }
      spirit?.scale.setScalar(0);
      e.hidden = true;
      const now = performance.now();
      if (
        !arriving ||
        hatch.phase !== "none" ||
        now < (hatchLandedAt() ?? 0) + AFTER_MS
      )
        return;
      if (!herzie || !spirit || herzie.frame) {
        // Nothing to come out, or nowhere for a hole: it's simply there.
        guideArrived();
        return;
      }
      guideHoleAt(herzie, spirit, rift.at);
      rift.openAt = now;
      rift.ejectAt = now + RIFT.smallOpenMs;
      rift.closeAt = SHUT;
      e.sent = null;
      e.out = e.shut = false;
      sfxRiftOpen();
      setOpen(true);
      return;
    }
    const now = performance.now();
    const t = now - rift.ejectAt;
    if (t < 0) {
      // To the hole, unseen. Again for a herzie redrawn meanwhile.
      spirit?.scale.setScalar(0);
      if (herzie && e.sent !== herzie) {
        e.sent = herzie;
        herzie.fetch(rift.at);
      }
      return;
    }
    if (!e.out) {
      e.out = true;
      rift.closeAt = rift.ejectAt + OUT_MS;
      // Back to its place, at its herzie's side.
      herzie?.fetch(null);
      sfxRiftEject(rift.tier);
    }
    const u = Math.min(1, t / OUT_MS);
    spirit?.scale.setScalar(1 - (1 - u) * (1 - u));
    if (!e.shut && now >= rift.closeAt) {
      e.shut = true;
      sfxRiftClose();
    }
    if (now < riftEndsAt(rift)) return;
    rift.openAt = rift.ejectAt = rift.closeAt = SHUT;
    e.hidden = false;
    setOpen(false);
    guideArrived();
  });

  // Its hole is there (shut) while it's due, compiled before it opens.
  return due || open ? (
    <RiftView rift={rift} onGroup={guideHoleAtHome} />
  ) : null;
}
