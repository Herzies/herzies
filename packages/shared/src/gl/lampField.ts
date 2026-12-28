import * as THREE from "three";

// Little lights, as many as there are, all alight at once: a town's lamp
// posts and lit windows. three works out every light it has for everything it
// draws, so it can only have a few. Here each square of ground knows which
// lamps reach it, and what stands there is lit by those and no others: it
// costs what shines on a spot, however many there are and however far off
// you're looking from. The lamps and the squares are both textures, so how
// many there are is no part of any shader.

/** How far from a lamp herzies are lit by it. */
export const LAMP_REACH = 7;

type Point = readonly [x: number, y: number, z: number];

/** A lamp, as it's laid out. */
export type FieldLamp = {
  /** Where it is, and how far its light reaches. */
  at: Point;
  reach: number;
  color: THREE.Color;
  /** Its light is a cone, not all round: what it's aimed at, how wide it is
   * and how soft its edge, as a THREE.SpotLight has them. */
  cone?: { target: Point; angle: number; penumbra: number };
  /** Where it lights herzies from: they're shaded their own way (see
   * herzieMaterial), as far as LAMP_REACH. */
  herziesFrom: Point;
};

/** How big a square of ground is (world units). */
const SQUARE = 4;

/** A lamp's numbers, row by row. */
const ROW = {
  /** Where it is; its reach. */
  at: 0,
  /** Its cone: the way back up it; the cosine of its edge. */
  cone: 1,
  /** Where it lights herzies from; the cosine of where its cone starts to
   * fade. */
  herziesFrom: 2,
  /** Its light right now. */
  light: 3,
  /** Its light on herzies right now; how strong that is. */
  herzies: 4,
} as const;
const ROWS = 5;

/**
 * Finding the lamps that reach a point, for any shader with the field's
 * uniforms (LampField.uniforms):
 *
 *     ivec2 lamps = lampsBy( at );
 *     for ( int i = lamps.x; i < lamps.x + lamps.y; i ++ ) {
 *       int lamp = lampListed( i );
 *       vec4 from = lampNumbered( lamp, LAMP_AT );
 *
 * Guarded: a shader may come by it twice.
 */
export const LAMP_FIELD_GLSL = /* glsl */ `
#ifndef LAMP_FIELD
#define LAMP_FIELD
#define LAMP_AT ${ROW.at}
#define LAMP_CONE ${ROW.cone}
#define LAMP_HERZIES_FROM ${ROW.herziesFrom}
#define LAMP_LIGHT ${ROW.light}
#define LAMP_HERZIES ${ROW.herzies}
// A lamp a column, its numbers down it.
uniform highp sampler2D lampNumbers;
// A square of ground each: where its lamps start in the list, and how many
// they are. The list itself is in the rows below them.
uniform highp sampler2D lampSquares;
// The squares' corner (x, z), how many there are down, how strongly it all
// shines.
uniform highp vec4 lampSpan;
ivec2 lampsBy( vec3 at ) {
	if ( lampSpan.w <= 0.0 ) return ivec2( 0 );
	ivec2 square = ivec2( floor( ( at.xz - lampSpan.xy ) / ${SQUARE.toFixed(1)} ) );
	ivec2 squares = ivec2( textureSize( lampSquares, 0 ).x, int( lampSpan.z ) );
	if ( any( lessThan( square, ivec2( 0 ) ) ) || any( greaterThanEqual( square, squares ) ) ) return ivec2( 0 );
	return ivec2( texelFetch( lampSquares, square, 0 ).rg );
}
int lampListed( int i ) {
	int wide = textureSize( lampSquares, 0 ).x;
	return int( texelFetch( lampSquares, ivec2( i % wide, int( lampSpan.z ) + i / wide ), 0 ).r );
}
vec4 lampNumbered( int lamp, int row ) {
	return texelFetch( lampNumbers, ivec2( lamp, row ), 0 );
}
#endif`;

/** A texture of plain numbers. three copies the uniforms of each material
 * it makes, textures and all: this one is its own copy, so they all read the
 * one there is. */
function numberTexture(format: THREE.PixelFormat): THREE.DataTexture {
  const texture = new THREE.DataTexture(null, 1, 1, format, THREE.FloatType);
  texture.clone = (() => texture) as typeof texture.clone;
  return texture;
}

/** Fills one again, at another size or the same. */
function refill(
  texture: THREE.DataTexture,
  data: Float32Array<ArrayBuffer>,
  width: number,
  height: number,
): void {
  texture.dispose();
  texture.image = { data, width, height };
  texture.needsUpdate = true;
}

/** The ground a lamp lights: a circle of the world, another of herzies. */
const circlesOf = (l: FieldLamp) => [
  { x: l.at[0], z: l.at[2], r: l.reach },
  { x: l.herziesFrom[0], z: l.herziesFrom[2], r: LAMP_REACH },
];

/** The lamps of a place, laid out over its ground. */
export class LampField {
  private readonly numbers = numberTexture(THREE.RGBAFormat);
  private readonly squares = numberTexture(THREE.RGFormat);
  /** A plain object: three hands those on by reference too. */
  private readonly span = { x: 0, y: 0, z: 1, w: 0 };
  private lamps: readonly FieldLamp[] = [];
  private data = new Float32Array(0);

  /** How strongly all of it shines, on top of how lit each lamp is. */
  strength = 0;

  /** What a shader reads it by (LAMP_FIELD_GLSL): the same for all. */
  readonly uniforms = {
    lampNumbers: { value: this.numbers },
    lampSquares: { value: this.squares },
    lampSpan: { value: this.span },
  };

  constructor() {
    this.lay([]);
  }

  /** Lays these lamps out, and no others: dark, till they're lit. */
  lay(lamps: readonly FieldLamp[]): void {
    this.lamps = lamps;
    const columns = Math.max(1, lamps.length);
    this.data = new Float32Array(columns * ROWS * 4);
    const back = new THREE.Vector3();
    lamps.forEach(({ at, reach, cone, herziesFrom }, i) => {
      // All round: every way is well inside its cone.
      let edge = -3;
      let fades = -2;
      back.set(0, 0, 0);
      if (cone) {
        edge = Math.cos(cone.angle);
        fades = Math.cos(cone.angle * (1 - cone.penumbra));
        back.set(...at).sub(new THREE.Vector3(...cone.target));
        back.normalize();
      }
      this.write(i, ROW.at, at[0], at[1], at[2], reach);
      this.write(i, ROW.cone, back.x, back.y, back.z, edge);
      const [x, y, z] = herziesFrom;
      this.write(i, ROW.herziesFrom, x, y, z, fades);
    });
    refill(this.numbers, this.data, columns, ROWS);
    this.laySquares();
  }

  /** Works out which lamps reach each square of ground. */
  private laySquares(): void {
    const ground = new THREE.Box2();
    const corner = new THREE.Vector2();
    for (const { x, z, r } of this.lamps.flatMap(circlesOf)) {
      ground.expandByPoint(corner.set(x - r, z - r));
      ground.expandByPoint(corner.set(x + r, z + r));
    }
    if (ground.isEmpty()) ground.expandByPoint(corner.set(0, 0));
    const { x: x0, y: z0 } = ground.min;
    const columns = Math.floor((ground.max.x - x0) / SQUARE) + 1;
    const rows = Math.floor((ground.max.y - z0) / SQUARE) + 1;

    const lists: number[][] = Array.from({ length: columns * rows }, () => []);
    this.lamps.forEach((lamp, i) => {
      for (const { x, z, r } of circlesOf(lamp)) {
        const right = Math.floor((x + r - x0) / SQUARE);
        const bottom = Math.floor((z + r - z0) / SQUARE);
        for (let row = Math.floor((z - r - z0) / SQUARE); row <= bottom; row++)
          for (
            let col = Math.floor((x - r - x0) / SQUARE);
            col <= right;
            col++
          ) {
            // How far off the square is, at its nearest.
            const left = x0 + col * SQUARE;
            const top = z0 + row * SQUARE;
            const dx = Math.max(left - x, 0, x - left - SQUARE);
            const dz = Math.max(top - z, 0, z - top - SQUARE);
            const list = lists[row * columns + col];
            if (Math.hypot(dx, dz) <= r && list.at(-1) !== i) list.push(i);
          }
      }
    });

    const list = lists.flat();
    const height = rows + Math.ceil(list.length / columns);
    const data = new Float32Array(columns * height * 2);
    let next = 0;
    lists.forEach(({ length }, i) => {
      data[i * 2] = next;
      data[i * 2 + 1] = length;
      next += length;
    });
    list.forEach((lamp, i) => {
      data[(columns * rows + i) * 2] = lamp;
    });
    refill(this.squares, data, columns, height);
    this.span.x = x0;
    this.span.y = z0;
    this.span.z = rows;
  }

  private write(
    lamp: number,
    row: number,
    x: number,
    y: number,
    z: number,
    w: number,
  ): void {
    const at = (row * this.lamps.length + lamp) * 4;
    this.data[at] = x;
    this.data[at + 1] = y;
    this.data[at + 2] = z;
    this.data[at + 3] = w;
  }

  /** How bright lamp `i` is right now, on the world and on herzies: seen
   * once it's sent. */
  light(i: number, world: number, herzies: number): void {
    const { r, g, b } = this.lamps[i].color;
    this.write(i, ROW.light, r * world, g * world, b * world, world);
    this.write(i, ROW.herzies, r * herzies, g * herzies, b * herzies, herzies);
  }

  /** Sends the lamps' light to the GPU, before a frame is drawn: left to
   * come by it half way through one, it has to stop and start again. */
  send(renderer: THREE.WebGLRenderer): void {
    this.numbers.needsUpdate = true;
    renderer.initTexture(this.numbers);
  }

  /** Shines on what's drawn in `scene`, and nothing drawn in any other: the
   * field's uniforms are in every material there is. Returns how to stop. */
  shineIn(scene: THREE.Scene): () => void {
    scene.onBeforeRender = () => {
      this.span.w = this.strength;
    };
    scene.onAfterRender = () => {
      this.span.w = 0;
    };
    return () => {
      this.span.w = 0;
      scene.onBeforeRender = THREE.Object3D.prototype.onBeforeRender;
      scene.onAfterRender = THREE.Object3D.prototype.onAfterRender;
    };
  }
}
