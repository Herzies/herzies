import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { painted } from "./parts";

// The ducks' shapes: a white mother and her yellow ducklings, chunky and
// round with big heads, and the ripples they leave. Each sits at the origin
// facing +z, its waterline at y = 0.
//
// What moves of a duck says so in its `limb` attribute (its head, its tail,
// and which side's wing it is), and swings about where its `Joints` are.
// Ducks.tsx moves them.

type Shape = THREE.BufferGeometry;

/** Where a duck's joints are: its neck, how far forward; its tail's root,
 * how far back; and its shoulders, how far out and how high. */
export type Joints = {
  neck: number;
  tail: number;
  shoulder: [out: number, up: number];
};

type Build = Joints & {
  /** Half its body's width, height and length, and how high its middle
   * floats. */
  body: [w: number, h: number, l: number];
  floats: number;
  /** How far its tail turns up. */
  pert: number;
  /** Its head: how big, how high and how far forward. */
  head: [r: number, up: number, on: number];
  /** Its bill, half its width and its length. */
  bill: [w: number, l: number];
  eye: number;
  /** A folded wing: half its thickness, height and length. */
  wing: [t: number, h: number, l: number];
  colors: { body: string; wing: string; bill: string; crown?: string };
};

const MOTHER: Build = {
  body: [0.31, 0.25, 0.5],
  floats: 0.11,
  pert: 0.27,
  head: [0.2, 0.57, 0.31],
  bill: [0.1, 0.21],
  eye: 0.037,
  wing: [0.075, 0.17, 0.33],
  neck: 0.27,
  tail: -0.3,
  shoulder: [0.24, 0.31],
  colors: { body: "#f7f2e6", wing: "#ddd3bf", bill: "#f0892b" },
};

const DUCKLING: Build = {
  body: [0.18, 0.15, 0.24],
  floats: 0.06,
  pert: 0.13,
  head: [0.155, 0.32, 0.12],
  bill: [0.062, 0.11],
  eye: 0.029,
  wing: [0.045, 0.085, 0.14],
  neck: 0.1,
  tail: -0.15,
  shoulder: [0.14, 0.15],
  colors: {
    body: "#ffd84a",
    wing: "#eeb234",
    bill: "#ea7a2a",
    crown: "#eeb234",
  },
};

export const MOTHER_JOINTS: Joints = MOTHER;
export const DUCKLING_JOINTS: Joints = DUCKLING;

/** Marks a part as something that moves (see the top). */
function limb(g: Shape, head: number, tail = 0, wing = 0): Shape {
  const of = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < of.length; i += 3) {
    of[i] = head;
    of[i + 1] = tail;
    of[i + 2] = wing;
  }
  g.setAttribute("limb", new THREE.BufferAttribute(of, 3));
  return g;
}

/** An egg lying along z, fat end forward, its thin end turned up by `up`:
 * a body, or a folded wing. */
function egg(
  [w, h, l]: [number, number, number],
  thin: number,
  up: number,
  round: [number, number],
): Shape {
  const g = new THREE.SphereGeometry(1, ...round).rotateX(Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const back = Math.max(0, -p.getZ(i));
    const slim = 1 - thin * back * back;
    p.setXYZ(
      i,
      p.getX(i) * w * slim,
      p.getY(i) * h * slim + up * back * back,
      p.getZ(i) * l,
    );
  }
  g.computeVertexNormals();
  return g;
}

function duck(b: Build): Shape {
  const { colors } = b;
  const [r, headY, headZ] = b.head;
  const [w, h, l] = b.body;
  const body = limb(
    painted(egg(b.body, 0.7, b.pert, [12, 9]), colors.body),
    0,
  ).translate(0, b.floats, 0);
  // The back of it's its tail: what wags, more toward the tip.
  const at = body.attributes.position;
  const of = body.attributes.limb;
  for (let i = 0; i < at.count; i++) {
    of.setY(
      i,
      THREE.MathUtils.clamp((b.tail - at.getZ(i)) / (l + b.tail), 0, 1),
    );
  }
  const parts = [body];
  // A breast, puffed out, and a neck sunk in it at one end and in the head
  // at the other.
  parts.push(
    limb(
      painted(
        new THREE.SphereGeometry(w * 0.86, 10, 7).scale(1, 0.98, 0.92),
        colors.body,
      ),
      0,
    ).translate(0, b.floats + h * 0.24, l * 0.42),
  );
  const foot = new THREE.Vector3(0, b.floats + h * 0.5, l * 0.42);
  const top = new THREE.Vector3(0, headY, headZ);
  const along = top.clone().sub(foot);
  const neck = new THREE.CylinderGeometry(
    r * 0.74,
    w * 0.62,
    along.length(),
    9,
    1,
    true,
  )
    .rotateX(Math.atan2(along.z, along.y))
    .translate(0, (foot.y + top.y) / 2, (foot.z + top.z) / 2);
  parts.push(limb(painted(neck, colors.body), 0));
  const onHead = (g: Shape, color: string) =>
    parts.push(limb(painted(g.translate(0, headY, headZ), color), 1));
  onHead(new THREE.SphereGeometry(r, 10, 8), colors.body);
  // The bill: broad and flat, a little turned up at its end.
  const [billW, billL] = b.bill;
  onHead(
    egg([billW, billW * 0.42, billL], 0, 0, [8, 6])
      .rotateX(-0.12)
      .translate(0, -r * 0.16, r * 0.82),
    colors.bill,
  );
  for (const side of [-1, 1]) {
    onHead(
      new THREE.SphereGeometry(b.eye, 6, 5).translate(
        side * r * 0.74,
        r * 0.24,
        r * 0.62,
      ),
      "#23242c",
    );
    parts.push(
      limb(
        painted(egg(b.wing, 0.6, b.wing[1] * 0.75, [8, 6]), colors.wing),
        0,
        0,
        side,
      ).translate(side * w * 0.93, b.floats + h * 0.42, -l * 0.12),
    );
  }
  // Its feet, under the water till it's tail up.
  for (const side of [-1, 1]) {
    parts.push(
      limb(
        painted(
          egg([w * 0.27, w * 0.12, w * 0.5], 0.4, 0, [6, 4]),
          colors.bill,
        ),
        0,
      )
        .rotateX(2.3)
        .translate(side * w * 0.42, b.floats - h * 0.98, -l * 0.3),
    );
  }
  if (colors.crown) {
    // A tuft of down that won't lie flat.
    onHead(
      egg([0.034, 0.03, 0.075], 0.5, 0.045, [6, 5]).translate(
        0,
        r * 0.98,
        -0.035,
      ),
      colors.crown,
    );
  }
  return mergeGeometries(parts) as Shape;
}

export const duckGeometry = (): Shape => duck(MOTHER);
export const ducklingGeometry = (): Shape => duck(DUCKLING);

/** How many pieces an arm of the V is drawn in, and the ring round. */
const PIECES = 6;
const ROUND = 20;

/** What a duck leaves on the water, both in one: the V behind it, two arms
 * of pale ripple fading out from its breast, and the ring that goes out from
 * where it's tipped up. The `ring` attribute tells them apart: which way out
 * from the middle a point of the ring is, and whether it's on its inner edge
 * (1) or its outer (2); 0 for the V. */
export function ripplesGeometry(): Shape {
  const position: number[] = [];
  const color: number[] = [];
  const ring: number[] = [];
  const pale = new THREE.Color("#e6f2fa");
  const y = 0.03;
  /** A point on an arm: `t` along it, from its inner edge (0) to its outer
   * (1). */
  const onArm = (side: number, t: number, edge: number) => {
    const wide = 0.07 + t * 0.15;
    position.push(side * (0.1 + t * 0.69 + wide * edge), y, 0.48 - t * 1.8);
    color.push(pale.r, pale.g, pale.b, 0.95 * (1 - t) ** 0.9);
    ring.push(0, 0, 0);
  };
  for (const side of [-1, 1]) {
    for (let i = 0; i < PIECES; i++) {
      const [t0, t1] = [i / PIECES, (i + 1) / PIECES];
      const [a, b] = side > 0 ? [0, 1] : [1, 0];
      onArm(side, t0, a);
      onArm(side, t0, b);
      onArm(side, t1, b);
      onArm(side, t0, a);
      onArm(side, t1, b);
      onArm(side, t1, a);
    }
  }
  const onRing = (i: number, edge: number) => {
    const a = (i / ROUND) * Math.PI * 2;
    position.push(0, y, 0);
    color.push(pale.r, pale.g, pale.b, 0.85);
    ring.push(Math.sin(a), Math.cos(a), edge);
  };
  for (let i = 0; i < ROUND; i++) {
    onRing(i, 1);
    onRing(i, 2);
    onRing(i + 1, 2);
    onRing(i, 1);
    onRing(i + 1, 2);
    onRing(i + 1, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(color, 4));
  g.setAttribute("ring", new THREE.Float32BufferAttribute(ring, 3));
  // Flat on the water: lit as it is.
  const up = new Float32Array(position.length);
  for (let i = 1; i < up.length; i += 3) up[i] = 1;
  g.setAttribute("normal", new THREE.BufferAttribute(up, 3));
  return g;
}
