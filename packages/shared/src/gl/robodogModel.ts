import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { type ColorTriplet, primitiveShading } from "../creature-renderer.js";
import { CAT_TIMING, pounceCrouch, pounceLift } from "./cat.js";
import {
  type HerzieLighting,
  herzieMaterial,
  ledMaterial,
  type SchemeUniforms,
} from "./herzieMaterial.js";
import {
  type DogState,
  dogGlitch,
  dogHum,
  dogPounce,
  LED_RAINBOW,
} from "./robodog.js";

/*
 * Megabyte's body: a late-90s toy robot dog. Hard plastic in champagne over
 * a gunmetal chassis, rigid pieces with gaps between them (nothing bends but
 * its joints): a boxy head with a black glossy visor and LED eyes behind
 * it, hinged flat ears on pins, servo hubs at the shoulders and hips,
 * pistons behind the hind knees, a segmented antenna of a tail with a light
 * on the end, and a whip antenna on its head. Shaded with the herzies' own
 * material (their bands, sun and lamps; glossy), so it sits in the Town as
 * one of them; its LEDs are lights of their own.
 *
 * Modelled in world units at size 1, facing +z, feet on y = 0.
 */

const CHAMPAGNE = "#CFC3A6";
const GUNMETAL = "#3A3D44";
const VISOR = "#0B0D12";
/** Its LEDs' colours (by LED_*), and its two indicators'. */
const LED_COLORS = [
  new THREE.Color("#3CF0FF"),
  new THREE.Color("#7CFF6B"),
  new THREE.Color("#FFB020"),
  new THREE.Color("#FFFFFF"),
];
const POWER_GREEN = new THREE.Color("#5CFF8A");
const POWER_AMBER = new THREE.Color("#FFB020");
const ANTENNA_RED = new THREE.Color("#FF3B3B");

/** Its middle, standing (the torso's centre). */
const BODY_Y = 0.42;
/** Shoulders and hips along the body (z, body space). */
const FORE_Z = 0.19;
const HIND_Z = -0.19;
/** Where the head turns: the top of its neck post (body space). */
const NECK_TILT = 0.45;
const NECK_LENGTH = 0.1;
const NECK_BASE: [number, number, number] = [0, 0.11, 0.21];
const NECK_TOP: [number, number, number] = [
  0,
  NECK_BASE[1] + NECK_LENGTH * Math.cos(NECK_TILT),
  NECK_BASE[2] + NECK_LENGTH * Math.sin(NECK_TILT),
];
/** Where its tail comes out (body space), and its links. */
const TAIL_ROOT: [number, number, number] = [0, 0.07, -0.29];
const TAIL_LINK = 0.065;
const TAIL_LINKS = 3;
/** The flip turns about its middle. */
const SPIN_Y = BODY_Y;
/** Its paws' centre height, on the ground. */
const PAW_Y = 0.02;

type LegSpec = {
  /** Where it hangs from, body space. */
  mount: [number, number, number];
  fore: boolean;
  /** +1 its left (+x), −1 its right. */
  side: number;
  upper: number;
  lower: number;
  /** +1: the knee bends forward (hind legs), −1: back (forelegs). */
  knee: number;
  /** Its offset in the gait (a crawl walking, a trot), of the cycle. */
  walk: number;
  trot: number;
};
const LEGS: LegSpec[] = [
  // Fore left, fore right, hind left, hind right. Walking it crawls, one
  // foot at a time (LF, RH, RF, LH); trotting, diagonal pairs.
  {
    mount: [0.13, -0.045, FORE_Z],
    fore: true,
    side: 1,
    upper: 0.18,
    lower: 0.18,
    knee: -1,
    walk: 0,
    trot: 0,
  },
  {
    mount: [-0.13, -0.045, FORE_Z],
    fore: true,
    side: -1,
    upper: 0.18,
    lower: 0.18,
    knee: -1,
    walk: 0.5,
    trot: 0.5,
  },
  {
    mount: [0.13, -0.03, HIND_Z],
    fore: false,
    side: 1,
    upper: 0.19,
    lower: 0.19,
    knee: 1,
    walk: 0.75,
    trot: 0.5,
  },
  {
    mount: [-0.13, -0.03, HIND_Z],
    fore: false,
    side: -1,
    upper: 0.19,
    lower: 0.19,
    knee: 1,
    walk: 0.25,
    trot: 0,
  },
];
/** The leg that gives its paw: fore right. */
const PAW_LEG = 1;

/** What its eyes show, by EYE_*: one bar of the two (x, y, turn, half
 * width, half height); the other mirrors it. */
const GLYPHS: [number, number, number, number, number][] = [
  [0, 0, 0, 0.021, 0.021],
  [0.011, -0.003, 0.7, 0.017, 0.0065],
  [0.009, -0.006, 0, 0.018, 0.0055],
  [0, -0.006, 0, 0.021, 0.011],
  [0, 0, 0, 0.013, 0.025],
];

// --- Geometry (built once, shared by every dog) ------------------------------

/** A piece of a part: `g` placed by `at`, wholly gunmetal (coat 1) or
 * champagne (0). Leaves it non-indexed, so pieces merge. */
function piece(
  g: THREE.BufferGeometry,
  coat: number,
  at: THREE.Matrix4 = new THREE.Matrix4(),
): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  out.applyMatrix4(at);
  out.deleteAttribute("uv");
  const n = out.getAttribute("position").count;
  out.setAttribute(
    "coat",
    new THREE.Float32BufferAttribute(new Float32Array(n).fill(coat), 1),
  );
  return out;
}

const place = (
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.Matrix4 =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(1, 1, 1),
  );

const box = (w: number, h: number, d: number, r: number, segments = 2) =>
  new RoundedBoxGeometry(w, h, d, segments, r);
/** A disc, its face across x (a hub on the body's side). */
const hub = (r: number, depth: number) =>
  new THREE.CylinderGeometry(r, r, depth, 20, 1).rotateZ(Math.PI / 2);

function merged(pieces: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(pieces);
  if (!g) throw new Error("robodog: parts don't merge");
  g.computeBoundingSphere();
  return g;
}

type Parts = {
  torso: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  visor: THREE.BufferGeometry;
  jaw: THREE.BufferGeometry;
  ear: THREE.BufferGeometry;
  antenna: THREE.BufferGeometry;
  tailLink: THREE.BufferGeometry;
  led: THREE.BufferGeometry;
  thigh: THREE.BufferGeometry[];
  shin: THREE.BufferGeometry[];
  paw: THREE.BufferGeometry;
  sleeve: THREE.BufferGeometry;
  rod: THREE.BufferGeometry;
};
let parts: Parts | null = null;

/** Its parts, each in its own space: the torso about its middle, the head
 * about where it turns, a leg's pieces along −y from where they hang. */
function dogParts(): Parts {
  if (parts) return parts;
  const torso: THREE.BufferGeometry[] = [
    // The shell over a narrower chassis: the gap between them is the
    // seam all round it.
    piece(box(0.3, 0.15, 0.56, 0.06, 3), 0, place(0, 0.035, 0)),
    piece(box(0.25, 0.1, 0.5, 0.04), 1, place(0, -0.055, 0)),
    // A hatch on its back, in a dark frame.
    piece(box(0.19, 0.02, 0.3, 0.01), 1, place(0, 0.112, -0.03)),
    piece(box(0.17, 0.024, 0.28, 0.01), 0, place(0, 0.116, -0.03)),
    // A sensor lens in its chest.
    piece(
      new THREE.CylinderGeometry(0.032, 0.036, 0.02, 20),
      1,
      place(0, -0.005, 0.28, Math.PI / 2),
    ),
    // The neck post, a collar at its foot.
    piece(
      new THREE.CylinderGeometry(0.06, 0.065, 0.03, 20),
      1,
      place(...NECK_BASE),
    ),
    piece(
      new THREE.CylinderGeometry(0.034, 0.038, NECK_LENGTH, 16),
      1,
      new THREE.Matrix4()
        .makeTranslation(...NECK_BASE)
        .multiply(new THREE.Matrix4().makeRotationX(NECK_TILT))
        .multiply(new THREE.Matrix4().makeTranslation(0, NECK_LENGTH / 2, 0)),
    ),
    // Where the tail goes in.
    piece(new THREE.SphereGeometry(0.032, 14, 10), 1, place(...TAIL_ROOT)),
  ];
  // Servo hubs at each shoulder and hip, a cap on each.
  for (const leg of LEGS) {
    const [x, y, z] = leg.mount;
    torso.push(
      piece(hub(0.062, 0.03), 1, place(x + leg.side * 0.025, y + 0.01, z)),
      piece(hub(0.03, 0.014), 0, place(x + leg.side * 0.044, y + 0.01, z)),
    );
  }

  // The head: a rounded box, a muzzle, pins for its ears, a socket for its
  // antenna, and the hub it turns on.
  const head = merged([
    piece(box(0.25, 0.2, 0.23, 0.065, 3), 0, place(0, 0.075, 0.05)),
    piece(box(0.14, 0.07, 0.1, 0.03), 0, place(0, 0.005, 0.17)),
    piece(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 18), 1),
    piece(hub(0.022, 0.03), 1, place(0.128, 0.13, 0.03)),
    piece(hub(0.022, 0.03), 1, place(-0.128, 0.13, 0.03)),
    piece(
      new THREE.CylinderGeometry(0.016, 0.02, 0.02, 12),
      1,
      place(0.07, 0.178, -0.03),
    ),
  ]);
  // The visor across its face, and its nose.
  const visor = merged([
    piece(box(0.225, 0.095, 0.05, 0.022, 3), 0, place(0, 0.09, 0.152)),
    piece(box(0.05, 0.03, 0.025, 0.01), 0, place(0, 0.025, 0.222)),
  ]);
  const jaw = merged([
    piece(box(0.12, 0.024, 0.09, 0.01), 1, place(0, -0.012, 0.045)),
  ]);
  // An ear: a flat panel hanging from its pin, wider at the bottom.
  const earBox = new THREE.BoxGeometry(0.014, 0.13, 0.08, 1, 2, 1);
  earBox.translate(0.007, -0.065, 0);
  {
    const p = earBox.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      p.setZ(i, p.getZ(i) * (1 + 0.4 * (-y / 0.13)));
    }
    earBox.computeVertexNormals();
  }
  const ear = merged([piece(earBox, 1)]);
  const antenna = merged([
    piece(
      new THREE.CylinderGeometry(0.005, 0.007, 0.15, 8),
      1,
      place(0, 0.075, 0),
    ),
  ]);
  // A tail link along −z from its joint, a collar at the joint.
  const tailLink = merged([
    piece(
      new THREE.CylinderGeometry(0.016, 0.019, TAIL_LINK, 12),
      0,
      place(0, 0, -TAIL_LINK / 2, Math.PI / 2),
    ),
    piece(new THREE.SphereGeometry(0.021, 12, 8), 1),
  ]);
  const led = merged([piece(new THREE.SphereGeometry(1, 14, 10), 0)]);
  // Legs: each piece along −y from where it hangs (see span), a hub at the
  // knee, a ring at the ankle.
  const thigh = LEGS.map((l) =>
    merged([
      piece(box(0.07, l.upper, 0.08, 0.028), 0, place(0, -l.upper / 2, 0)),
      piece(hub(0.034, 0.088), 1, place(0, -l.upper, 0)),
    ]),
  );
  const shin = LEGS.map((l) =>
    merged([
      piece(box(0.052, l.lower, 0.062, 0.022), 0, place(0, -l.lower / 2, 0)),
      piece(
        new THREE.CylinderGeometry(0.03, 0.03, 0.026, 14),
        1,
        place(0, -l.lower + 0.02, 0),
      ),
    ]),
  );
  // A paw: a puck on a dark rubber sole.
  const paw = merged([
    piece(
      new THREE.CylinderGeometry(0.04, 0.046, 0.03, 18),
      0,
      place(0, 0.006, 0.008),
    ),
    piece(
      new THREE.CylinderGeometry(0.048, 0.048, 0.012, 18),
      1,
      place(0, -0.014, 0.008),
    ),
  ]);
  const sleeve = merged([
    piece(
      new THREE.CylinderGeometry(0.012, 0.012, 0.09, 10),
      1,
      place(0, -0.045, 0),
    ),
  ]);
  const rod = merged([
    piece(
      new THREE.CylinderGeometry(0.0065, 0.0065, 0.11, 8),
      1,
      place(0, -0.055, 0),
    ),
  ]);
  parts = {
    torso: merged(torso),
    head,
    visor,
    jaw,
    ear,
    antenna,
    tailLink,
    led,
    thigh,
    shin,
    paw,
    sleeve,
    rod,
  };
  return parts;
}

// --- The model ----------------------------------------------------------------

type Leg = {
  spec: LegSpec;
  thigh: THREE.Mesh;
  shin: THREE.Mesh;
  paw: THREE.Mesh;
  /** Hind legs: the piston behind the knee. */
  sleeve: THREE.Mesh | null;
  rod: THREE.Mesh | null;
};

/** One bar of an eye's LEDs. */
type Bar = { mesh: THREE.Mesh; mirror: number };

const NO_COLORS: ColorTriplet = { dim: "#000", base: "#000", bright: "#000" };
function gloss(hex: string) {
  return primitiveShading(
    { zone: "wearable", color: hex, finish: "gloss" },
    NO_COLORS,
  );
}

export class DogModel {
  /** In the world at its feet, turned to its heading. */
  readonly group = new THREE.Group();
  /** Tilted to the ground under it and leaning into turns. */
  private readonly tilt = new THREE.Group();
  /** Off the ground (a pounce, a trick). */
  private readonly lift = new THREE.Group();
  /** Turned about its middle (a flip, a spin). */
  private readonly spin = new THREE.Group();
  /** Its body's own space, feet on y = 0 standing: what the spin turns. */
  private readonly frame = new THREE.Group();
  /** The torso, about its hips (it sits back on them), and its parts. */
  private readonly torso = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly jaw = new THREE.Group();
  private readonly ears: THREE.Group[] = [];
  private readonly antenna = new THREE.Group();
  private readonly tail: THREE.Group[] = [];
  private readonly eyes: Bar[][] = [];
  private readonly legs: Leg[] = [];
  /** The point an item it carries sits at (in its head's space). */
  private readonly mouth = new THREE.Object3D();
  /** Its LEDs: eyes and tail light; power light; antenna light. */
  private readonly eyeLight: THREE.ShaderMaterial;
  private readonly powerLight: THREE.ShaderMaterial;
  private readonly antennaLight: THREE.ShaderMaterial;
  readonly materials: THREE.Material[] = [];

  constructor(scheme: SchemeUniforms, lighting?: HerzieLighting) {
    const p = dogParts();
    const shell = herzieMaterial(
      gloss(CHAMPAGNE),
      0,
      null,
      scheme,
      lighting,
      1,
      undefined,
      gloss(GUNMETAL).shades,
    );
    const visor = herzieMaterial(gloss(VISOR), 0, null, scheme, lighting);
    this.eyeLight = ledMaterial(scheme, lighting);
    this.powerLight = ledMaterial(scheme, lighting);
    this.antennaLight = ledMaterial(scheme, lighting);
    this.materials.push(
      shell,
      visor,
      this.eyeLight,
      this.powerLight,
      this.antennaLight,
    );
    const mesh = (
      g: THREE.BufferGeometry,
      m: THREE.Material = shell,
      shadow = true,
    ): THREE.Mesh => {
      const out = new THREE.Mesh(g, m);
      out.castShadow = shadow;
      out.receiveShadow = true;
      return out;
    };
    const light = (
      m: THREE.Material,
      x: number,
      y: number,
      z: number,
      r: number,
      depth = r,
    ) => {
      const out = mesh(p.led, m, false);
      out.position.set(x, y, z);
      out.scale.set(r, r, depth);
      return out;
    };

    this.group.add(this.tilt);
    this.tilt.add(this.lift);
    this.lift.add(this.spin);
    this.spin.position.y = SPIN_Y;
    this.spin.add(this.frame);
    this.frame.position.y = -SPIN_Y;

    // The torso turns about its hips: the body hangs from there.
    this.frame.add(this.torso);
    this.torso.add(this.body);
    this.body.position.set(0, -LEGS[2].mount[1], -HIND_Z);
    this.body.add(mesh(p.torso));
    this.body.add(light(this.powerLight, 0.07, 0.045, 0.28, 0.011, 0.005));

    // The head, on its post.
    this.head.position.set(...NECK_TOP);
    this.body.add(this.head);
    this.head.add(mesh(p.head));
    this.head.add(mesh(p.visor, visor));
    this.jaw.position.set(0, -0.03, 0.13);
    this.jaw.add(mesh(p.jaw));
    this.head.add(this.jaw);
    for (const side of [1, -1]) {
      // Eyes: two bars each, behind the visor's glass.
      const eye = new THREE.Group();
      eye.position.set(side * 0.052, 0.092, 0.178);
      const bars: Bar[] = [1, -1].map((mirror) => {
        const bar = light(this.eyeLight, 0, 0, 0, 1);
        eye.add(bar);
        return { mesh: bar, mirror };
      });
      this.eyes.push(bars);
      this.head.add(eye);
      // Ears: flat panels on their pins, hanging out to the side.
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.143, 0.13, 0.03);
      const panel = mesh(p.ear);
      panel.scale.x = side;
      pivot.add(panel);
      this.head.add(pivot);
      this.ears.push(pivot);
    }
    this.antenna.position.set(0.07, 0.188, -0.03);
    this.antenna.add(mesh(p.antenna));
    this.antenna.add(light(this.antennaLight, 0, 0.155, 0, 0.016));
    this.head.add(this.antenna);
    this.mouth.position.set(0, -0.04, 0.23);
    this.head.add(this.mouth);

    // Tail: links off its rump, a light at the end.
    let parent: THREE.Object3D = this.body;
    for (let i = 0; i < TAIL_LINKS; i++) {
      const link = new THREE.Group();
      if (i === 0) link.position.set(...TAIL_ROOT);
      else link.position.set(0, 0, -TAIL_LINK);
      link.add(mesh(p.tailLink));
      parent.add(link);
      this.tail.push(link);
      parent = link;
    }
    parent.add(light(this.eyeLight, 0, 0, -TAIL_LINK - 0.012, 0.022));

    // Legs: placed each frame from where they hang to where the feet go,
    // in the body's own space.
    LEGS.forEach((spec, i) => {
      const leg: Leg = {
        spec,
        thigh: mesh(p.thigh[i]),
        shin: mesh(p.shin[i]),
        paw: mesh(p.paw),
        sleeve: spec.fore ? null : mesh(p.sleeve),
        rod: spec.fore ? null : mesh(p.rod),
      };
      this.frame.add(leg.thigh, leg.shin, leg.paw);
      if (leg.sleeve && leg.rod) this.frame.add(leg.sleeve, leg.rod);
      this.legs.push(leg);
    });
  }

  /** Where an item it carries goes (world space). */
  mouthPosition(out: THREE.Vector3): THREE.Vector3 {
    this.group.updateWorldMatrix(true, true);
    return this.mouth.getWorldPosition(out);
  }

  /** Shows it posed as `state` says, at `scale`. */
  pose(state: DogState, scale: number): void {
    poseDog(this, state, scale);
  }

  /** Its materials that aren't the herzies' own shading (a host disposes
   * those with the herzie's). */
  dispose(): void {
    for (const m of this.materials)
      if (!(m instanceof THREE.ShaderMaterial)) m.dispose();
  }

  /** @internal Parts for posing (see poseDog). */
  get rig() {
    return {
      tilt: this.tilt,
      lift: this.lift,
      spin: this.spin,
      frame: this.frame,
      torso: this.torso,
      body: this.body,
      head: this.head,
      jaw: this.jaw,
      ears: this.ears,
      antenna: this.antenna,
      tail: this.tail,
      eyes: this.eyes,
      legs: this.legs,
      eyeLight: this.eyeLight,
      powerLight: this.powerLight,
      antennaLight: this.antennaLight,
    };
  }
}

// --- Posing --------------------------------------------------------------------

const lerp = THREE.MathUtils.lerp;
const clamp = THREE.MathUtils.clamp;
const ramp = THREE.MathUtils.smoothstep;
const DOWN = new THREE.Vector3(0, -1, 0);
const hip = new THREE.Vector3();
const foot = new THREE.Vector3();
const knee = new THREE.Vector3();
const dir = new THREE.Vector3();
const pole = new THREE.Vector3();
const scratch = new THREE.Vector3();
const anchorA = new THREE.Vector3();
const anchorB = new THREE.Vector3();
const back = new THREE.Vector3();
const X = new THREE.Vector3(1, 0, 0);
const toBody = new THREE.Matrix4();
const toFrame = new THREE.Matrix4();
const toGround = new THREE.Matrix4();
const level = new THREE.Quaternion();
const lit = new THREE.Color();

/** Puts a piece built along −y from `a` (see dogParts) so it runs to `b`. */
function span(m: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) {
  m.position.copy(a);
  dir.subVectors(b, a);
  const l = dir.length();
  if (l > 1e-6)
    m.quaternion.setFromUnitVectors(DOWN, dir.multiplyScalar(1 / l));
}

/**
 * Two-bone reach from `h` to `f` with lengths `a` and `b`, the knee bent
 * toward `toward`: writes the knee into `knee`, and pulls `f` in if it's out
 * of reach (as catModel's).
 */
function reach(
  h: THREE.Vector3,
  f: THREE.Vector3,
  a: number,
  b: number,
  toward: THREE.Vector3,
) {
  dir.subVectors(f, h);
  let d = dir.length();
  if (d < 1e-6) {
    dir.set(0, -1, 0);
    d = 1e-6;
  } else dir.multiplyScalar(1 / d);
  const most = (a + b) * 0.999;
  const least = Math.abs(a - b) + 0.04;
  if (d > most) {
    d = most;
    f.copy(h).addScaledVector(dir, d);
  } else if (d < least) {
    d = least;
    f.copy(h).addScaledVector(dir, d);
  }
  const cosA = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
  const along = a * cosA;
  const out = a * Math.sqrt(1 - cosA * cosA);
  pole.copy(toward).addScaledVector(dir, -toward.dot(dir));
  if (pole.lengthSq() < 1e-8) pole.set(0, 0, 1);
  pole.normalize();
  knee.copy(h).addScaledVector(dir, along).addScaledVector(pole, out);
}

/** A servo's whine: a fast, tiny shake, by the clock. */
function shake(t: number): number {
  return Math.sin(t * 157) * 0.6 + Math.sin(t * 263 + 1.3) * 0.4;
}

/** Writes `state` onto `model`'s joints and lights, at the herzie's size
 * `scale`. Allocation-free. */
export function poseDog(model: DogModel, state: DogState, scale: number) {
  const r = model.rig;
  const w = state.walk;
  const t = w.clock;
  const k = scale;
  const p = state.posture.x;
  const sit = clamp(p, 0, 1);
  const lie = clamp(p - 1, 0, 1);
  const sleep = clamp(p - 2, 0, 1);
  const moving = w.moving;
  const trot = w.trot;
  const cycle = state.phase * Math.PI * 2;
  // A play bow getting up (the cat's stretch), quick in and out.
  const stretchLength = CAT_TIMING.STRETCH_SECONDS;
  const stretch =
    w.stretch < 0
      ? 0
      : ramp(w.stretch, 0, 0.25) *
        (1 - ramp(w.stretch, stretchLength - 0.3, stretchLength));
  // Giving its paw (the cat's grooming): up, a shake or two, down.
  const groomLength = CAT_TIMING.GROOM_SECONDS;
  const give =
    w.groom < 0
      ? 0
      : ramp(w.groom, 0, 0.3) *
        (1 - ramp(w.groom, groomLength - 0.35, groomLength));
  const paw = Math.max(state.paw, give);
  const pounce = dogPounce(state);
  const crouch = Math.max(pounceCrouch(pounce), state.crouch);
  const hum = dogHum(state) * shake(t);
  const shiver = state.shiver * shake(t * 1.3);

  // Where it stands, which way, tilted to the ground and into turns.
  model.group.position.copy(w.position);
  model.group.rotation.set(0, w.heading, 0);
  model.group.scale.setScalar(k);
  r.tilt.rotation.set(-w.slopePitch, 0, w.slopeRoll + w.lean, "YXZ");
  r.lift.position.y = (pounce >= 0 ? pounceLift(pounce) : 0) + state.trickLift;
  r.spin.rotation.set(-state.trickPitch, state.trickYaw, 0, "YXZ");

  // The torso, about its hips: lowered and pitched by its posture. It sits
  // back on its haunches (nose up), lies down level; a play bow puts its
  // front down; a crouch drops it. Walking, it ticks down on each footfall
  // and rocks side to side.
  const footfall = (1 - Math.abs(Math.sin(cycle * 2))) ** 3;
  const bob = -moving * lerp(0.006, 0.014, trot) * footfall;
  const hipsY =
    lerp(lerp(lerp(BODY_Y - 0.03, 0.2, sit), 0.13, lie), 0.115, sleep) -
    crouch * 0.12 +
    state.extend * 0.025 +
    stretch * 0.03 +
    bob +
    state.bounce.x +
    shiver * 0.5;
  const pitch =
    sit * (1 - lie) * 0.5 -
    stretch * 0.38 +
    crouch * 0.1 -
    trot * moving * 0.05 +
    paw * 0.06;
  const roll = moving * 0.04 * Math.sin(cycle) + shiver;
  r.torso.position.set(0, hipsY, HIND_Z);
  r.torso.rotation.set(-pitch, 0, roll, "YXZ");

  // Head: kept near level whatever the torso does, turned to what it
  // looks at (in steps, by servo), down powered down.
  const yaw = lerp(state.headYaw.x, 0, sleep) + hum;
  const headPitch =
    lerp(state.headPitch.x, -0.55, sleep) -
    pitch * 0.85 -
    lie * (1 - sleep) * 0.08 +
    hum * 0.7;
  const headRoll =
    lerp(state.headRoll.x, 0.12, sleep) + 0.14 * dogGlitch(state, 2) - roll;
  r.head.rotation.set(-headPitch, yaw, headRoll, "YXZ");
  r.jaw.rotation.x = state.jaw.x * 0.45;

  // Ears on their pins: out at rest, flopping with every bump.
  r.ears.forEach((ear, i) => {
    const side = i === 0 ? 1 : -1;
    const flap =
      (side > 0 ? state.earLeft.x : state.earRight.x) +
      (i === 0 ? 0.3 * dogGlitch(state, 0) : 0);
    ear.rotation.set(0, side * 0.12, side * (0.35 + flap), "YXZ");
  });
  r.antenna.rotation.set(
    -0.25 + state.antennaPitch.x,
    0,
    state.antennaSide.x,
    "YXZ",
  );

  // Tail: up from its rump, wagging; each link a little after the last.
  {
    const pan = state.tailPan.x + 0.3 * dogGlitch(state, 1);
    const lag = state.tailTip.x - state.tailPan.x;
    r.tail[0].rotation.set(state.tailLift.x + pitch * 0.4, pan, 0, "YXZ");
    r.tail[1].rotation.set(0.12, -lag * 0.5, 0, "YXZ");
    r.tail[2].rotation.set(0.1, -lag, 0, "YXZ");
  }

  // Lights.
  {
    const bright = state.eyeLevel;
    if (state.eyeColor === LED_RAINBOW) lit.setHSL((t * 1.6) % 1, 1, 0.55);
    else lit.copy(LED_COLORS[state.eyeColor]);
    setLight(r.eyeLight, lit, bright);
    const glyph = GLYPHS[state.eyeGlyph];
    const look = state.eyeLook * 0.012;
    for (const bars of r.eyes) {
      for (const bar of bars) {
        const m = bar.mesh;
        m.position.set(glyph[0] * bar.mirror + look, glyph[1], 0);
        // The two bars mirror each other: a ^ leans in to a point.
        m.rotation.z = -glyph[2] * bar.mirror;
        m.scale.set(glyph[3], glyph[4], 0.004);
      }
    }
    // Power light: a steady heartbeat, a slow amber pulse powered down.
    const asleep = sleep > 0.9;
    const beat = asleep
      ? 0.2 + 0.15 * (0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 0.2))
      : 0.65 + 0.35 * Math.max(0, Math.sin(t * Math.PI * 2 * 0.8)) ** 8;
    setLight(r.powerLight, asleep ? POWER_AMBER : POWER_GREEN, beat);
    // Antenna light: a blip now and then; quicker when it's excited.
    const every = state.happy > 0 ? 0.35 : asleep ? 3 : 1.2;
    const blip = t % every < 0.07;
    setLight(r.antennaLight, ANTENNA_RED, blip ? 1 : asleep ? 0.06 : 0.18);
  }

  // Legs: where each hangs from (on the torso), and where its paw goes —
  // on the ground (laid out in the ground's space), or tucked in (in its
  // own). Placed in the body's own space.
  r.torso.updateMatrix();
  r.body.updateMatrix();
  toBody.multiplyMatrices(r.torso.matrix, r.body.matrix);
  r.lift.updateMatrix();
  r.spin.updateMatrix();
  r.frame.updateMatrix();
  toGround
    .multiplyMatrices(r.lift.matrix, r.spin.matrix)
    .multiply(r.frame.matrix);
  toFrame.copy(toGround).invert();
  // Which way is level, in the body's own space (for the paws).
  level.copy(r.spin.quaternion).invert();
  const duty = lerp(0.72, 0.42, trot);
  const dash = ramp(w.speed / k, 5.5, 8);
  const stride = lerp(0.5, 0.95, trot) * (1 + 0.3 * dash);
  const sweep = stride * duty;
  const high = lerp(0.085, 0.12, trot);
  const tuck = state.tuck;
  for (let i = 0; i < r.legs.length; i++) {
    const leg = r.legs[i];
    const { spec } = leg;
    const side = spec.side;
    hip.set(...spec.mount).applyMatrix4(toBody);
    // In the ground's space from here.
    scratch.copy(hip).applyMatrix4(toGround);
    foot.set(scratch.x * 0.97, PAW_Y, scratch.z + (spec.fore ? 0.01 : -0.01));
    // Walking: stance sweeps back at the ground's pace; the swing comes
    // through high and boxy, eased up and set down.
    if (moving > 1e-3) {
      const offset = lerp(spec.walk, spec.trot, trot);
      const u0 = (state.phase + offset) % 1;
      let dz: number;
      let dy = 0;
      if (u0 < duty) dz = sweep * (0.5 - u0 / duty);
      else {
        const u = (u0 - duty) / (1 - duty);
        dz = sweep * (-0.5 + u * u * (3 - 2 * u));
        dy = high * Math.sin(u * Math.PI) ** 0.6;
      }
      foot.z += dz * moving;
      foot.y += dy * moving;
    }
    // Sitting: forepaws planted under its chest, hind legs folded forward
    // beside its haunches.
    if (sit > 0) {
      const fx = spec.fore ? scratch.x * 0.95 : side * 0.13;
      const fz = spec.fore ? scratch.z + 0.03 : scratch.z + 0.13;
      foot.x = lerp(foot.x, fx, sit);
      foot.y = lerp(foot.y, PAW_Y, sit);
      foot.z = lerp(foot.z, fz, sit);
    }
    // Lying: forepaws out in front, hind legs tucked under.
    if (lie > 0) {
      const fx = spec.fore ? side * 0.085 : side * 0.15;
      const fz = spec.fore ? scratch.z + 0.2 : scratch.z + 0.1;
      foot.x = lerp(foot.x, fx, lie);
      foot.y = lerp(foot.y, PAW_Y, lie);
      foot.z = lerp(foot.z, fz, lie);
    }
    // A play bow: forepaws far out.
    if (stretch > 0 && spec.fore) foot.z += stretch * 0.2;
    foot.applyMatrix4(toFrame);
    // Its paw up: out in front, at chest height, shaking a little.
    if (i === PAW_LEG && paw > 0) {
      const wave =
        give > 0.5 ? 0.02 * Math.tanh(4 * Math.sin(t * Math.PI * 4.4)) : 0;
      foot.x = lerp(foot.x, hip.x + 0.02, paw);
      foot.y = lerp(foot.y, hip.y - 0.06 + wave, paw);
      foot.z = lerp(foot.z, hip.z + 0.2, paw);
    }
    // In the air: tucked up under it.
    if (tuck > 0) {
      foot.x = lerp(foot.x, hip.x * 0.9, tuck);
      foot.y = lerp(foot.y, hip.y - 0.17, tuck);
      foot.z = lerp(foot.z, hip.z + (spec.fore ? 0.07 : -0.02), tuck);
    }
    // Knees: hind legs forward, forelegs back (and out a little).
    scratch.set(side * 0.12, 0, spec.knee);
    reach(hip, foot, spec.upper, spec.lower, scratch);
    span(leg.thigh, hip, knee);
    span(leg.shin, knee, foot);
    leg.paw.position.copy(foot);
    leg.paw.quaternion
      .copy(level)
      .slerp(
        leg.shin.quaternion,
        Math.max(tuck, i === PAW_LEG ? paw * 0.8 : 0),
      );
    // The piston behind the hind knee: a sleeve off the thigh, a rod off
    // the shin, sliding in each other.
    if (leg.sleeve && leg.rod) {
      dir.subVectors(knee, hip).normalize();
      back.crossVectors(X, dir).normalize();
      anchorA.copy(hip).addScaledVector(dir, 0.05).addScaledVector(back, 0.045);
      dir.subVectors(foot, knee).normalize();
      back.crossVectors(X, dir).normalize();
      anchorB
        .copy(knee)
        .addScaledVector(dir, 0.07)
        .addScaledVector(back, 0.035);
      span(leg.sleeve, anchorA, anchorB);
      leg.rod.position.copy(anchorB);
      leg.rod.quaternion.copy(leg.sleeve.quaternion);
      dir.subVectors(anchorA, anchorB);
      leg.rod.position.addScaledVector(
        dir,
        0.11 / Math.max(dir.length(), 0.11),
      );
    }
  }
}

/** An LED's colour, `c` at `level` (0 off .. 1 full). */
function setLight(m: THREE.ShaderMaterial, c: THREE.Color, level: number) {
  const shades = m.uniforms.uShades.value as THREE.Color[];
  for (const s of shades) s.copy(c).multiplyScalar(level);
}
