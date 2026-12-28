import * as THREE from "three";
import { ambient } from "./ambient";
import { box, painted, TOWN_HALL_IRON } from "./Buildings";
import { CREAM, type V3 } from "./joinery";

// The signs that hang outside the Town's shops (Medea's flask on her potion
// stall, Boboku's instruments over his door): a cream board in a dark frame,
// on two iron straps, the same on both faces, swinging a little in the wind.
// What's pictured on one is up to whose sign it is.

/** How far a strap runs on into what's above and below it. */
const STRAP_IN = 0.02;
/** How thick a board's frame is, and the cream in it, standing proud of it
 * on both faces. */
const FRAME_THICK = 0.07;
export const FACE_THICK = 0.1;
/** Enough sides for a round board to look round. */
const ROUND_SIDES = 28;

export type Board = {
  /** How wide and how high, frame and all: an oval, if it's round. */
  w: number;
  h: number;
  round?: boolean;
  /** How wide its frame is. */
  border: number;
  /** How far its top hangs below what it's hung from. */
  drop: number;
  /** Its two straps: how far either side of its middle, and how thick. */
  strap: { x: number; thick: number };
};

/** The height of a board's middle, hung from 0. */
export const boardMiddle = ({ drop, h }: Board) => -drop - h / 2;

/** An empty board, hung from (0, 0, 0) and facing +z: its straps, its frame
 * and its cream. */
export function hangingBoard(board: Board, frame: string) {
  const { w, h, round, border, drop, strap } = board;
  const y = boardMiddle(board);
  const plate = (across: number, high: number, thick: number) =>
    round
      ? new THREE.CylinderGeometry(0.5, 0.5, thick, ROUND_SIDES)
          .rotateX(Math.PI / 2)
          .scale(across, high, 1)
          .translate(0, y, 0)
      : box(across, high, thick, 0, y, 0);
  // A round board's edge falls away from under its straps.
  const lower = round
    ? (h / 2) * (1 - Math.sqrt(1 - (strap.x / w) ** 2 * 4))
    : 0;
  const long = STRAP_IN + drop + lower + STRAP_IN;
  return [
    ...[-strap.x, strap.x].map((x) =>
      painted(
        box(strap.thick, long, strap.thick, x, STRAP_IN - long / 2, 0),
        TOWN_HALL_IRON,
      ),
    ),
    painted(plate(w, h, FRAME_THICK), frame),
    painted(plate(w - border * 2, h - border * 2, FACE_THICK), CREAM),
  ];
}

/** Something swinging a little in the wind, from a point: how far (radians).
 * 0: it doesn't. */
export function hung(
  g: THREE.BufferGeometry,
  [x, y, z]: V3,
  swing: number,
): THREE.BufferGeometry {
  const n = g.attributes.position.count;
  const hang = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) hang.set([x, y, z, swing], i * 4);
  g.setAttribute("hang", new THREE.BufferAttribute(hang, 4));
  return g;
}

/** How quickly what's hung swings. */
const SWING_SPEED = 1.7;

/** Swings what's hung up (the `hang` attribute: from where, and how far) to
 * and fro in the wind, each thing in its own time. */
export function swinging<M extends THREE.Material>(material: M): M {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms.uTime = ambient.uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
attribute vec4 hang;
uniform float uTime;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
{
  float gust = 0.6 + 0.4 * sin( uTime * 0.45 + hang.x );
  float swing = hang.w * gust * sin( uTime * ${SWING_SPEED.toFixed(2)} + hang.x * 4.0 );
  float c = cos( swing );
  float s = sin( swing );
  vec2 from = transformed.yz - hang.yz;
  transformed.yz = hang.yz + vec2( from.x * c - from.y * s, from.x * s + from.y * c );
}`,
      );
  };
  material.customProgramCacheKey = () => `${key()}:swinging`;
  return material;
}
