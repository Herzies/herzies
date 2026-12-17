import * as THREE from "three";
import type { HaloProp } from "../creature-renderer.js";

/**
 * Eivind's Halo: a ring of light over the head that isn't worn at all. It's
 * alive, it hovers there of its own accord, and it would rather be
 * elsewhere:
 *
 *  - Hovering, it's a plain ring: it drifts and rocks a little, as
 *    something holding its place in the air does.
 *  - It follows the head late, on a spring: a run leaves it trailing and
 *    leaning into the pace, a stop lets it swing past and settle.
 *  - A hop pushes it up ahead of the head, tosses it on at the top and
 *    leaves it behind on the way down.
 *  - When the herzie sits, it comes down to rest on the head, a little
 *    askew.
 *  - Now and then it has a look: a pair of eyes pops out of the ring, wide,
 *    blinks, rolls down to peer at the herzie under it, head on one side,
 *    and goes back in.
 *  - And every other time, having looked, it tries to leave. A little wing
 *    unfurls either side, and it glances at each; it turns the whole of
 *    itself one way, then the other, then looks up; frowns, dips, and goes
 *    for it, beating hard. It gets a head's height or so and strains there
 *    for a second, eyes screwed up, tugging, tiring. Then it gives up: its
 *    wings hang, its eyes go heavy and sad, it sinks back to where it
 *    hovers and looks down at the herzie again. The wings go back in, and
 *    then the eyes.
 *
 * Built in creature space (y down, the front facing −z, the back +z) about
 * the ring's middle. The ring is two shells, the light and a wider one seen
 * only round its edge; each wing is one mesh, its feathers rewritten each
 * frame it's out; each eye is a ball, a pupil, and a lid above and below.
 */

type V3 = [number, number, number];

/** Feathers a wing, and rows of vertices down each. */
const FEATHERS = 6;
const ROWS = 5;

/** How quickly it follows the head up and down, and across (rad/s); and how
 * far each is damped (1 wouldn't bounce at all). */
const FOLLOW_UP = 13;
const DAMP_UP = 0.42;
const FOLLOW_ACROSS = 9;
const DAMP_ACROSS = 0.4;
/** How far behind a moving head it flies, in seconds of the head's travel;
 * and the most that comes to, in head radii. */
const TRAIL = 0.1;
const MAX_TRAIL = 0.55;
/** How far over the head it can get, in head radii: what a hop can leave
 * it, and all the leash an escape has. */
const MAX_LIFT = 1.3;
/** Creature units a second at which a walker counts as running flat out. */
const RUN_SPEED = 3.2;

/** How quickly its eyes pop out and its wings flick open (rad/s): sprung,
 * so each overshoots a little. */
const POP_EYES = 16;
const POP_WINGS = 14;
/** Where its eyes sit on the ring: this far round from the front, either
 * side (radians); and how big they are, in head radii. */
const EYE_AT = 0.46;
const EYE_SIZE = 0.16;
/** A pupil: how far out of the eye it sits, as a share of the eye's radius
 * (with its size, under the lids), and how far round the eye a full look
 * takes it (the tangent of the angle). */
const PUPIL_OUT = 0.8;
const PUPIL_REACH = 1.1;
/** A lid, as a share of the eye's radius: just over it. */
const LID_SIZE = 1.1;

/** How its eyes are set, for each mood: how far its upper and lower lids
 * are drawn over the eye (radians round it: 0 clear of it, π shut), how
 * they slant (radians: positive drops the outer corners, sad; negative the
 * inner ones, a frown), and its pupils' size (a share of the eye's). */
type Eyes = readonly [
  upper: number,
  lower: number,
  slant: number,
  pupil: number,
];
const WIDE: Eyes = [0.15, 0, 0, 0.24];
const OPEN: Eyes = [0.5, 0, 0, 0.26];
const PEERING: Eyes = [0.8, 0, 0, 0.27];
const SET: Eyes = [0.85, 0.35, -0.3, 0.24];
const STRAINING: Eyes = [1.2, 0.95, -0.38, 0.2];
const RESIGNED: Eyes = [1.4, 0.3, 0.45, 0.28];
/** A lid shut. */
const SHUT = 3;

/** Beats a second, and a wing's swing either side of level (radians):
 * trying its wings, and flat out. They lie flat, straight out from the
 * ring, as a bird's do, so a beat takes their tips up and down. */
const BEAT_TRYING = 4.2;
const BEAT_FLAT_OUT = 9;
const SWING_TRYING = 0.35;
const SWING_FLAT_OUT = 0.8;

/** Either act, in seconds from its start: when it looks down at the
 * herzie (its eyes are out by then, and have blinked). */
const LOOK_DOWN_AT = 0.9;
/** A look and no more: when it looks up again, when its eyes go back in,
 * and when it's over. */
const PEEK_UP_AT = 2.2;
const PEEK_EYES_IN_AT = 2.5;
const PEEK_OVER_AT = 2.85;
/** An escape attempt: when its wings come out, when it turns to look one
 * way, the other, and up, when it dips, when it goes, when it gives up,
 * when its wings go back in, when its eyes do, and when it's over. */
const WINGS_AT = 1.8;
const LOOK_AT = 2.3;
const LOOK_BACK_AT = 2.95;
const LOOK_UP_AT = 3.6;
const DIP_AT = 4.1;
const GO_AT = 4.35;
const GIVE_UP_AT = 5.7;
const WINGS_IN_AT = 6.6;
const EYES_IN_AT = 7.3;
const OVER_AT = 7.6;
/** How high it gets, in head radii, and how much of that it's lost by the
 * time it gives up. */
const ESCAPE_LIFT = 0.85;
const ESCAPE_SAG = 0.3;
/** Seconds between one act and the next, give or take. */
const ACT_EVERY = 10;

export interface HaloInput {
  /** Where the pose has the ring's resting place now, in creature space. */
  anchor: V3;
  /** The herzie's velocity in creature space (y down). */
  velocity: V3;
  /** How high the herzie is above the ground, in creature units. */
  jump: number;
  /** 0 standing to 1 sat. */
  sit: number;
}

/** What the halo is painted with: its light, the deeper gold seen round its
 * edge (drawn from inside: back faces), its feathers' cloth, and its eyes:
 * the herzie's own white and pupil, and lids of a darker gold. */
export interface HaloMaterials {
  light: THREE.Material;
  rim: THREE.Material;
  feather: THREE.Material;
  eye: THREE.Material;
  pupil: THREE.Material;
  lid: THREE.Material;
}

interface Feather {
  /** 0 the leading feather to 1 the last. */
  rank: number;
  /** Which way it points in the wing's plane with the wing open, from
   * straight out (radians): positive is back. */
  angle: number;
  length: number;
  width: number;
}

const smooth = (t: number) => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};
const clamp = (x: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, x));
/** Easing toward a value at `rate` a second, over `dt`. */
const ease = (rate: number, dt: number) => 1 - Math.exp(-dt * rate);
/** Whether `t` is within `long` seconds after `at`. */
const during = (t: number, at: number, long: number) =>
  t >= at && t < at + long;

/** A wing's stroke at `phase`: down a little faster than up. */
const stroke = (phase: number) =>
  Math.sin(phase) + 0.22 * Math.sin(phase * 2 + 0.6);

/** A feather's outline: width at `t` along it, 0 to 1 — round shouldered,
 * coming to a point. */
function outline(t: number): number {
  return Math.sin(Math.PI * (0.12 + 0.88 * t) ** 0.8);
}

/** Which way a wing's feathers all point before it opens (see
 * Feather.angle). */
const FAN_SHUT = 0.5;

/** A wing's feathers, laid flat and fanned: from straight out, a touch
 * forward (the longest, its leading edge), round to back. */
function layOut(wing: number): Feather[] {
  const out: Feather[] = [];
  for (let i = 0; i < FEATHERS; i++) {
    const rank = i / (FEATHERS - 1);
    out.push({
      rank,
      angle: -0.15 + 1.25 * rank,
      length: wing * (1 - 0.5 * rank ** 1.2),
      width: wing * 0.32,
    });
  }
  return out;
}

/** An eye's ball and its pupil; and a lid, half a ball, the back half as
 * built (so clear of the eye from the front) until it's turned over it.
 * One of each, shared by every halo. */
const BALL = new THREE.SphereGeometry(1, 20, 14);
const LID = new THREE.SphereGeometry(
  1,
  20,
  8,
  0,
  Math.PI * 2,
  0,
  Math.PI / 2,
).rotateX(Math.PI / 2);

/** How far the halo can get from where it rests: a sphere this big round
 * `prop.center` holds it, wings and all, wherever a hop or an escape
 * leaves it. */
export function haloReach(prop: HaloProp): number {
  return prop.radius + prop.wing + prop.size * MAX_LIFT;
}

export class Halo {
  /** Add this to the creature. */
  readonly group = new THREE.Group();

  private readonly prop: HaloProp;
  /** Tipped, rolled and turned about the ring's middle. */
  private readonly ring = new THREE.Group();
  private readonly feathers: Feather[];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly wings: THREE.Mesh[] = [];
  private readonly positions: Float32Array[] = [];
  private readonly normals: Float32Array[] = [];
  /** Each eye (the right, then the left): the whole of it, its pupil, and
   * its lids. */
  private readonly eyeBalls: THREE.Group[] = [];
  private readonly pupils: THREE.Mesh[] = [];
  private readonly upperLids: THREE.Mesh[] = [];
  private readonly lowerLids: THREE.Mesh[] = [];

  private time = 0;
  /** Its real height (the herzie's above the ground, and its own over
   * that) and how fast that's changing, up being positive; unset until it's
   * first moved. */
  private height: number | undefined;
  private rise = 0;
  /** Where the ring's resting place was, as high, a frame ago. */
  private lastUp = 0;
  /** How far across (x, z) it is from over the head, and how fast. */
  private readonly across: [number, number] = [0, 0];
  private readonly drift: [number, number] = [0, 0];
  /** 0 flying to 1 landed on the head. */
  private fold = 0;
  private pitch = 0;
  private roll = 0;
  /** Turned to look about: positive looks toward −x. */
  private yaw = 0;
  /** How far its wings are swept back with its speed, 0 to 1. */
  private sweep = 0;

  /** What it's up to (a look, or an escape attempt) and for how long so
   * far (s); null when it's only hovering. */
  private act: "peek" | "leave" | null = null;
  private actTime = 0;
  /** Seconds until its next act, and whether that's an escape attempt:
   * every other one is. */
  private nextAct: number;
  private leaving = false;
  /** How far out its eyes are (0 in, 1 out) and its wings, each with how
   * fast: sprung. */
  private eyes = 0;
  private eyesRate = 0;
  private out = 0;
  private outRate = 0;
  /** Where its pupils look: across (toward +x) and down, −1 to 1. */
  private readonly gaze: [number, number] = [0, 0];
  /** How its eyes are set (see Eyes), eased. */
  private readonly lids: [number, number, number, number] = [...OPEN];
  /** The beat: where in a stroke it is, and how far the wings swing. */
  private phase = 0;
  private swing = 0;
  /** How its wings are held: −1 raised, 0 as they beat, 1 hanging. */
  private hang = 0;
  /** 0 to 1: straining at the end of its leash. */
  private strain = 0;
  /** A plain ring, hovering: nothing else going on. */
  private quiet = false;

  constructor(prop: HaloProp, materials: HaloMaterials, seed = 0) {
    this.prop = prop;
    this.feathers = layOut(prop.wing);
    // A seed can be negative (a hash).
    const own = Math.abs(seed);
    this.nextAct = ACT_EVERY * (0.4 + ((own % 7) / 7) * 0.6);
    this.ring.rotation.order = "XZY";
    // The ring lies flat (three's torus stands up): the light, and round it
    // a wider shell drawn from inside, which only shows as its edge.
    for (const [tube, material] of [
      [prop.tube, materials.light],
      [prop.tube * 1.45, materials.rim],
    ] as const) {
      const geometry = new THREE.TorusGeometry(prop.radius, tube, 10, 48);
      geometry.rotateX(Math.PI / 2);
      this.geometries.push(geometry);
      this.ring.add(new THREE.Mesh(geometry, material));
    }
    for (const side of [1, -1]) {
      const geometry = this.buildWing(side);
      this.geometries.push(geometry);
      const mesh = new THREE.Mesh(geometry, materials.feather);
      mesh.name = "wing";
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.wings.push(mesh);
      this.ring.add(mesh);
      // An eye: on top of the ring's front, a little way round to this
      // side.
      const eye = new THREE.Group();
      eye.name = "eye";
      eye.position.set(
        side * prop.radius * Math.sin(EYE_AT),
        -prop.size * 0.09,
        -prop.radius * Math.cos(EYE_AT) - prop.size * 0.02,
      );
      const pupil = new THREE.Mesh(BALL, materials.pupil);
      const upper = new THREE.Mesh(LID, materials.lid);
      const lower = new THREE.Mesh(LID, materials.lid);
      for (const lid of [upper, lower]) {
        lid.scale.setScalar(LID_SIZE);
        // Drawn over the eye, then slanted as seen from the front.
        lid.rotation.order = "ZXY";
      }
      eye.add(new THREE.Mesh(BALL, materials.eye), pupil, upper, lower);
      eye.visible = false;
      this.eyeBalls.push(eye);
      this.pupils.push(pupil);
      this.upperLids.push(upper);
      this.lowerLids.push(lower);
      this.ring.add(eye);
    }
    this.group.add(this.ring);
    this.group.position.set(...prop.center);
  }

  private buildWing(side: number): THREE.BufferGeometry {
    const perFeather = ROWS * 2;
    const count = FEATHERS * perFeather;
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);
    const index: number[] = [];
    for (let f = 0; f < FEATHERS; f++) {
      const base = f * perFeather;
      for (let r = 0; r < ROWS; r++) {
        for (let s = 0; s < 2; s++) {
          const v = base + r * 2 + s;
          uvs[v * 2] = s;
          // Along the feather: its tip is the cloth's hem (the blue).
          uvs[v * 2 + 1] = r / (ROWS - 1);
        }
        if (r === ROWS - 1) continue;
        const a = base + r * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        // Wound so the front of the feather is its top; a mirrored wing is
        // wound the other way.
        if (side > 0) index.push(a, c, b, b, c, d);
        else index.push(a, b, c, b, d, c);
      }
    }
    const geometry = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(positions, 3);
    position.setUsage(THREE.DynamicDrawUsage);
    const normal = new THREE.BufferAttribute(normals, 3);
    normal.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("position", position);
    geometry.setAttribute("normal", normal);
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(index);
    this.positions.push(positions);
    this.normals.push(normals);
    return geometry;
  }

  /** Whether it's only hovering (or landed), a plain ring: nothing for a
   * still view to redraw. */
  get settled(): boolean {
    return this.quiet;
  }

  /** Flies it on by `dt` seconds. */
  update(dt: number, input: HaloInput) {
    const { size, drop } = this.prop;
    const [ax, ay, az] = input.anchor;
    // Its resting place's real height: a hop lifts the whole herzie.
    const up = input.jump - ay;
    if (this.height === undefined) {
      this.height = up;
      this.lastUp = up;
    }
    if (dt > 0) {
      this.time += dt;
      const time = this.time;
      const v = input.velocity;
      const run = Math.min(1, Math.hypot(v[0], v[2]) / RUN_SPEED);
      const climb = (up - this.lastUp) / dt;
      this.lastUp = up;
      const airborne = input.jump > 0.04;
      const sitting = input.sit >= 0.2;

      // Sat down, it lands.
      const sat = smooth(input.sit);
      this.fold += (sat - this.fold) * ease(5, dt);
      if (Math.abs(sat - this.fold) < 1e-3) this.fold = sat;
      const open = 1 - this.fold;

      // Now and then it has a look, and every other time tries to leave:
      // not from the head it's landed on, and sitting down under it cuts
      // either short.
      if (!this.act) {
        if (!sitting && !airborne) {
          this.nextAct -= dt;
          if (this.nextAct <= 0) {
            this.act = this.leaving ? "leave" : "peek";
            this.actTime = 0;
            this.leaving = !this.leaving;
          }
        }
      } else {
        this.actTime += dt;
        const over = this.act === "leave" ? OVER_AT : PEEK_OVER_AT;
        if (this.actTime >= over || sitting) {
          this.act = null;
          this.nextAct =
            ACT_EVERY * (0.75 + 0.5 * Math.abs(Math.sin(time * 1.7)));
        }
      }
      // What that has it doing now: nothing at all, when it's only
      // hovering.
      const t = this.actTime;
      let eyes = 0;
      let wings = 0;
      let mood = OPEN;
      let blink = false;
      let yaw = 0;
      let nod = 0;
      let tilt = 0;
      let gazeX = 0;
      let gazeY = 0;
      let lift = 0;
      let beat = 0;
      let rate = BEAT_TRYING;
      let hang = 0;
      let strain = 0;
      if (this.act) {
        // Either way it starts the same: its eyes pop out, wide; it blinks;
        // and they roll down to the herzie under it.
        blink = during(t, 0.45, 0.11);
        if (t < 0.45) mood = WIDE;
        else if (t >= LOOK_DOWN_AT) {
          mood = PEERING;
          nod = 0.24;
          gazeY = 1;
        }
      }
      if (this.act === "peek") {
        eyes = t < PEEK_EYES_IN_AT ? 1 : 0;
        blink ||= during(t, 1.6, 0.11);
        // Head on one side, peering; then up again, and away.
        if (t >= LOOK_DOWN_AT) tilt = 0.16;
        if (t >= PEEK_UP_AT) {
          mood = OPEN;
          nod = 0;
          tilt = 0;
          gazeY = 0;
        }
      } else if (this.act === "leave") {
        eyes = t < EYES_IN_AT ? 1 : 0;
        wings = t >= WINGS_AT && t < WINGS_IN_AT ? 1 : 0;
        blink ||= during(t, 0.66, 0.11);
        if (t < WINGS_AT) {
          // Still looking down: is it watching?
        } else if (t < LOOK_AT) {
          // Its wings come out, and it glances at each as it tries them.
          mood = OPEN;
          nod = 0;
          gazeY = 0;
          gazeX = t < (WINGS_AT + LOOK_AT) / 2 ? -1 : 1;
          beat = SWING_TRYING;
        } else if (t < LOOK_UP_AT) {
          // It turns the whole of itself one way, then the other, its eyes
          // a little ahead.
          const way = t < LOOK_BACK_AT ? 1 : -1;
          mood = OPEN;
          nod = 0;
          gazeY = 0;
          yaw = 0.95 * way;
          gazeX = -0.45 * way;
          beat = SWING_TRYING;
        } else if (t < DIP_AT) {
          // And up, where it means to go.
          mood = WIDE;
          nod = -0.3;
          gazeY = -0.8;
          beat = SWING_TRYING;
        } else if (t < GO_AT) {
          // It sets its face, and dips, wings raised.
          mood = SET;
          nod = -0.15;
          gazeY = -0.8;
          lift = -0.14;
          hang = -0.7;
        } else if (t < GIVE_UP_AT) {
          // It goes: up to the end of its leash, where it strains, eyes
          // screwed up, tugging, tiring.
          const u = (t - GO_AT) / (GIVE_UP_AT - GO_AT);
          strain = smooth((t - GO_AT - 0.3) / 0.2);
          mood = strain > 0.5 ? STRAINING : SET;
          nod = -0.12;
          // Its eyes come down from where it's going to the effort of it:
          // what shows of them between its lids.
          gazeY = -0.7 + 0.5 * strain;
          lift =
            ESCAPE_LIFT -
            ESCAPE_SAG * u +
            0.07 * strain * Math.sin((t - GO_AT) * Math.PI * 2 * 1.5);
          beat = SWING_FLAT_OUT;
          rate = BEAT_FLAT_OUT;
        } else {
          // It gives up: its wings hang, its eyes go heavy, it sinks back,
          // and it looks down at the herzie again. A slow blink.
          mood = RESIGNED;
          nod = 0.2;
          gazeY = t < GIVE_UP_AT + 0.5 ? 0.5 : 1;
          hang = 1;
          blink = during(t, GIVE_UP_AT + 0.9, 0.24);
        }
      }
      // Out they pop, and back in: sprung, never past shut.
      this.eyesRate +=
        (POP_EYES ** 2 * (eyes - this.eyes) -
          2 * 0.4 * POP_EYES * this.eyesRate) *
        dt;
      this.eyes += this.eyesRate * dt;
      if (this.eyes < 0.01 && eyes === 0 && this.eyesRate <= 0) {
        this.eyes = 0;
        this.eyesRate = 0;
      }
      this.outRate +=
        (POP_WINGS ** 2 * (wings - this.out) -
          2 * 0.5 * POP_WINGS * this.outRate) *
        dt;
      this.out += this.outRate * dt;
      if (this.out < 0.01 && wings === 0 && this.outRate <= 0) {
        this.out = 0;
        this.outRate = 0;
      }
      // Its eyes roll; its lids are quicker, and quickest to blink.
      this.gaze[0] += (gazeX - this.gaze[0]) * ease(10, dt);
      this.gaze[1] += (gazeY - this.gaze[1]) * ease(10, dt);
      const upper = blink ? SHUT : mood[0];
      this.lids[0] += (upper - this.lids[0]) * ease(blink ? 45 : 18, dt);
      for (let i = 1; i < 4; i++) {
        this.lids[i] += (mood[i] - this.lids[i]) * ease(14, dt);
      }
      this.swing += (beat - this.swing) * ease(9, dt);
      this.hang += (hang - this.hang) * ease(9, dt);
      this.strain += (strain - this.strain) * ease(12, dt);
      this.phase += dt * rate * Math.PI * 2;

      // Where it means to be, from its resting place: drifting as it
      // hovers, behind a head on the move, as far up as an attempt gets
      // it, down on the head when landed.
      const wantUp =
        open * size * (0.035 * Math.sin(time * 0.9) + lift) - this.fold * drop;
      let wantX =
        open * (size * 0.045 * Math.sin(time * 0.7 + 1) - v[0] * TRAIL);
      let wantZ = open * (size * 0.03 * Math.sin(time * 0.53) - v[2] * TRAIL);
      const far = Math.hypot(wantX, wantZ) / (size * MAX_TRAIL);
      if (far > 1) {
        wantX /= far;
        wantZ /= far;
      }

      // Up and down, by its real height: sprung to its place, so a head
      // that hops away takes a moment to be caught.
      this.rise +=
        (FOLLOW_UP ** 2 * (up + wantUp - this.height) -
          2 * DAMP_UP * FOLLOW_UP * this.rise) *
        dt;
      this.height += this.rise * dt;
      // The head pushes it up rather than passing through it, and it's
      // never left (or let) out of reach.
      const floor = up - drop * (0.55 + 0.45 * this.fold);
      const ceiling = up + size * MAX_LIFT;
      if (this.height < floor) {
        this.height = floor;
        this.rise = Math.max(this.rise, climb);
      } else if (this.height > ceiling) {
        this.height = ceiling;
        this.rise = Math.min(this.rise, climb);
      }
      // Across, the same way.
      const want = [wantX, wantZ];
      for (let i = 0; i < 2; i++) {
        this.drift[i] +=
          (FOLLOW_ACROSS ** 2 * (want[i] - this.across[i]) -
            2 * DAMP_ACROSS * FOLLOW_ACROSS * this.drift[i]) *
          dt;
        this.across[i] += this.drift[i] * dt;
      }

      // Level, rocking a little as it hovers; tipped forward into a run and
      // rolled into a sidestep; nodding, tilting and turning to look;
      // landed, a little askew.
      const pitch =
        open *
        (0.32 * clamp(-v[2] / RUN_SPEED, -1, 1) +
          0.06 * Math.sin(time * 1.3) +
          nod);
      const roll =
        open *
          (0.3 * clamp(v[0] / RUN_SPEED, -1, 1) +
            0.06 * Math.sin(time * 1.1 + 2) +
            tilt) +
        0.1 * this.fold;
      this.sweep += (run - this.sweep) * ease(6, dt);
      this.pitch += (pitch - this.pitch) * ease(7, dt);
      this.roll += (roll - this.roll) * ease(7, dt);
      this.yaw += (yaw - this.yaw) * ease(8, dt);

      this.quiet =
        !this.act &&
        !airborne &&
        run < 0.05 &&
        this.fold === sat &&
        this.eyes === 0 &&
        this.out === 0 &&
        this.sweep < 0.02 &&
        Math.abs(this.yaw) < 0.01 &&
        Math.abs(this.rise) < size * 0.1 &&
        Math.hypot(this.drift[0], this.drift[1]) < size * 0.1;
    }
    // Each stroke lifts it a little: highest as the wings come back up.
    const bob = -size * 0.055 * this.swing * Math.cos(this.phase);
    // Straining, it quivers: a little, the effort shows in its eyes.
    const turn = this.time * Math.PI * 2;
    // Creature space is y down.
    this.group.position.set(
      ax + this.across[0] + size * 0.01 * this.strain * Math.sin(turn * 9),
      ay - (this.height - up) - bob,
      az + this.across[1],
    );
    this.ring.rotation.set(
      this.pitch,
      this.yaw,
      this.roll + 0.04 * this.strain * Math.sin(turn * 4.5),
    );
    this.pose(turn);
  }

  /** Shows its eyes and wings as far out as they are. `turn` is its time,
   * in turns (for what quivers). */
  private pose(turn: number) {
    const eyed = this.eyes > 0.02;
    const across = this.eyes * this.prop.size * EYE_SIZE;
    const [upper, lower, slant, pupil] = this.lids;
    // Its pupils sit out on the front of its eyes, toward where it looks;
    // straining, they tremble, and so do its lids.
    const gx =
      (this.gaze[0] + 0.1 * this.strain * Math.sin(turn * 13)) * PUPIL_REACH;
    const gy = this.gaze[1] * PUPIL_REACH;
    const out = PUPIL_OUT / Math.hypot(gx, gy, 1);
    const quiver = 0.07 * this.strain * Math.sin(turn * 10);
    for (let i = 0; i < 2; i++) {
      const eye = this.eyeBalls[i];
      eye.visible = eyed;
      if (!eyed) continue;
      // The right eye, then the left: a slant is mirrored.
      const side = i === 0 ? 1 : -1;
      eye.scale.setScalar(across);
      this.pupils[i].scale.setScalar(pupil);
      this.pupils[i].position.set(gx * out, gy * out, -out);
      this.upperLids[i].rotation.set(upper + quiver, 0, side * slant);
      this.lowerLids[i].rotation.set(-lower - quiver, 0, 0);
    }
    const winged = this.out > 0.02;
    for (const wing of this.wings) wing.visible = winged;
    if (winged) this.rewrite();
  }

  /** Rewrites both wings' feathers for where in the stroke they are, and
   * how far out. */
  private rewrite() {
    const { radius, size } = this.prop;
    // Coming out, they grow from the ring and their fan opens.
    const grown = Math.min(this.out, 1.12);
    const fan = 0.25 + 0.75 * Math.min(this.out, 1);
    // Held a touch above level; given up, they hang well down.
    const base = (this.hang > 0 ? 1.4 : 1) * this.hang - 0.1;
    for (let w = 0; w < 2; w++) {
      const side = w === 0 ? 1 : -1;
      const pos = this.positions[w];
      const nor = this.normals[w];
      let o = 0;
      this.feathers.forEach((f, i) => {
        // Where it points in the wing's plane, which lies flat: out from
        // the ring (x) and back (z), further back at speed.
        const b = FAN_SHUT + (f.angle - FAN_SHUT) * fan + 0.3 * this.sweep;
        const outward = Math.cos(b);
        const back = Math.sin(b);
        // Later feathers lie under the ones before.
        const under = size * 0.006 * i;
        for (let r = 0; r < ROWS; r++) {
          const u = r / (ROWS - 1);
          // The whole wing swings up and down about its root, where it
          // meets the ring; each feather a little after the one before it,
          // and its tip after its root, so it bends against the stroke.
          const a =
            base + this.swing * stroke(this.phase - 0.2 * f.rank - 0.5 * u);
          const cos = Math.cos(a);
          const sin = Math.sin(a);
          const along = f.length * u * grown;
          const half = outline(u) * f.width * 0.5 * Math.min(this.out, 1);
          for (let e = 0; e < 2; e++) {
            const edge = e === 0 ? -half : half;
            const x = outward * along - back * edge;
            // The left wing is the right's mirror image.
            pos[o] = side * (radius + x * cos - under * sin);
            pos[o + 1] = x * sin + under * cos;
            pos[o + 2] = back * along + outward * edge;
            // Its top, swung with it.
            nor[o] = side * sin;
            nor[o + 1] = -cos;
            nor[o + 2] = 0;
            o += 3;
          }
        }
      });
      const g = this.wings[w].geometry;
      g.attributes.position.needsUpdate = true;
      g.attributes.normal.needsUpdate = true;
    }
  }

  dispose() {
    for (const g of this.geometries) g.dispose();
    this.group.removeFromParent();
  }
}
