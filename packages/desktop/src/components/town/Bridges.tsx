import { mulberry32 } from "@herzies/shared";
import { useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { inSeason } from "./ambient";
import { type Bridge, bridgesOf, type TownMap } from "./map";

// Footbridges: a plank deck on two stringers, a rail down each side, and
// piles into the water. Built along x about the middle of the deck, then
// turned to lie the way the bridge does (see Bridge).

/** The deck's top stands just above the ground, so you walk onto it. */
const DECK_TOP = 0.05;
const PLANKS_PER_UNIT = 4;
const PLANK_THICKNESS = 0.08;
const RAIL_HEIGHT = 0.7;
const POST_SPACING = 1.1;
const PILE_SPACING = 2.2;
const PLANK = new THREE.Color("#8a6a48");
const TIMBER = new THREE.Color("#5a4030");
const PILE = new THREE.Color("#3f2d20");

/** A box, painted one colour, in the shape mergeGeometries wants. */
function timber(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: THREE.Color,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();
  g.deleteAttribute("uv");
  const n = g.attributes.position.count;
  g.setAttribute(
    "color",
    new THREE.Float32BufferAttribute(
      Array.from(
        { length: n * 3 },
        (_, i) => [color.r, color.g, color.b][i % 3],
      ),
      3,
    ),
  );
  return g;
}

/** One bridge's parts, merged and placed in the world. */
export function bridgeGeometry(b: Bridge): THREE.BufferGeometry {
  const rand = mulberry32(b.seed ^ 0x51ed);
  const { length: L, width: W } = b;
  const parts: THREE.BufferGeometry[] = [];
  const top = b.y + DECK_TOP;
  const planks = Math.max(1, Math.round(L * PLANKS_PER_UNIT));
  const pitch = L / planks;
  const tint = new THREE.Color();
  for (let i = 0; i < planks; i++) {
    tint.copy(PLANK).offsetHSL(0, 0, (rand() - 0.5) * 0.06);
    parts.push(
      timber(
        pitch - 0.03,
        PLANK_THICKNESS,
        W,
        -L / 2 + (i + 0.5) * pitch,
        top - PLANK_THICKNESS / 2,
        0,
        tint,
      ),
    );
  }
  const edge = Math.max(0.1, W / 2 - 0.06);
  for (const side of [-1, 1]) {
    // A stringer under the deck, a rail along the side, posts holding it.
    parts.push(
      timber(
        L,
        0.12,
        0.14,
        0,
        top - PLANK_THICKNESS - 0.06,
        side * edge,
        TIMBER,
      ),
      timber(L + 0.1, 0.09, 0.09, 0, top + RAIL_HEIGHT, side * edge, TIMBER),
    );
    const posts = Math.max(2, Math.round(L / POST_SPACING) + 1);
    for (let i = 0; i < posts; i++) {
      const x = -L / 2 + 0.08 + (i / (posts - 1)) * (L - 0.16);
      parts.push(
        timber(
          0.1,
          RAIL_HEIGHT,
          0.1,
          x,
          top + RAIL_HEIGHT / 2,
          side * edge,
          TIMBER,
        ),
      );
    }
    // Piles down into the water.
    const piles = Math.max(2, Math.round(L / PILE_SPACING) + 1);
    for (let i = 0; i < piles; i++) {
      const x = -L / 2 + 0.2 + (i / (piles - 1)) * (L - 0.4);
      parts.push(
        timber(0.2, 1.4, 0.2, x, top - 0.75, side * (edge - 0.02), PILE),
      );
    }
  }
  const g = mergeGeometries(parts) as THREE.BufferGeometry;
  for (const p of parts) p.dispose();
  // Along x as built; along z it's a quarter turn, and then the bridge's
  // own turn (as `turned`: a yaw added to every direction).
  g.rotateY(b.turn + (b.along === "z" ? -Math.PI / 2 : 0));
  return g.translate(b.pivot[0], 0, b.pivot[1]);
}

const material = inSeason(
  new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
);

/** Every footbridge on the map, as one merged mesh. */
export function Bridges({ map }: { map: TownMap }) {
  const geometry = useMemo(() => {
    const bridges = bridgesOf(map);
    if (bridges.length === 0) return null;
    return mergeGeometries(bridges.map(bridgeGeometry)) as THREE.BufferGeometry;
  }, [map]);
  useLayoutEffect(() => () => geometry?.dispose(), [geometry]);
  if (!geometry) return null;
  return (
    <mesh geometry={geometry} material={material} castShadow receiveShadow />
  );
}
