import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { ambient, banded, seasonNow } from "./ambient";
import {
  DUCKLING_JOINTS,
  duckGeometry,
  ducklingGeometry,
  type Joints,
  MOTHER_JOINTS,
  ripplesGeometry,
} from "./duckGeometry";
import { duckFamilies } from "./duckPlan";
import { duckFlock, type Family, type Pose, poseOf, swimOn } from "./duckSwim";
import { homeMode } from "./homeMode";
import { elevation, hasHills, type TownMap } from "./map";
import { SURFACE } from "./Water";
import { afloat } from "./waterProps";

// The ducks: every family on the map, out on its water (duckSwim says how
// they go about it, duckPlan where). Three draw calls for all of them: the
// mothers, the ducklings, and the ripples they leave.

/** How far from the ducks you still see them swim: further off, across
 * the island, they keep still. */
const SWIM_WITHIN = 45;
/** How far round a duck there's anything of it: itself, and its ripples. */
const REACH = 2;
/** How big a duckling's ripples are, its mother's being 1. */
const LITTLE_RIPPLES = 0.55;

const vec = (v: number) => v.toFixed(3);

/** Lets a duck move: its head turns (`move`'s x) and is held up (y), its
 * tail wags (z), its wings come up and beat (w). Goes round `afloat`. */
function lively<M extends THREE.Material>(material: M, at: Joints): M {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
attribute vec3 limb;
attribute vec4 move;
mat2 swing( float a ) {
  return mat2( cos( a ), sin( a ), -sin( a ), cos( a ) );
}`,
      )
      .replace(
        "#include <beginnormal_vertex>",
        /* glsl */ `#include <beginnormal_vertex>
objectNormal.xz = swing( -move.x * limb.x ) * objectNormal.xz;
objectNormal.xy = swing( move.w * limb.z * 1.9 ) * objectNormal.xy;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
{
  vec2 neck = vec2( 0.0, ${vec(at.neck)} );
  transformed.xz = neck + swing( -move.x * limb.x ) * ( transformed.xz - neck );
  transformed.yz += vec2( 0.07, 0.02 ) * move.y * limb.x;
  vec2 tail = vec2( 0.0, ${vec(at.tail)} );
  transformed.xz = tail + swing( move.z * limb.y * 0.6 ) * ( transformed.xz - tail );
  vec2 shoulder = vec2( ${vec(at.shoulder[0])} * limb.z, ${vec(at.shoulder[1])} );
  float up = move.w * abs( limb.z );
  transformed.xy = shoulder + swing( move.w * limb.z * 1.9 ) * ( transformed.xy - shoulder ) * ( 1.0 + up * 0.7 );
}`,
      );
  };
  material.customProgramCacheKey = () => `${key()}:lively:${at.neck}`;
  return material;
}

/** Draws a duck's ripples as strong as `ripple` says: x how much of a V it
 * leaves, y how far out its ring's got (1: gone). Goes round `afloat`. */
function rippling<M extends THREE.Material>(material: M): M {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
attribute vec3 ring;
attribute vec2 ripple;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
if ( ring.z > 0.0 ) {
  // Out quickly, then slower, thinner and paler as it goes.
  float far = 0.35 + 0.65 * ( 1.0 - ( 1.0 - ripple.y ) * ( 1.0 - ripple.y ) );
  transformed.xz = ring.xy * ( far + ( ring.z - 1.0 ) * mix( 0.1, 0.045, ripple.y ) );
  vColor.a *= 0.8 * ( 1.0 - ripple.y );
} else {
  // The faster, the longer: from nothing, at its breast.
  transformed.z = 0.48 + ( transformed.z - 0.48 ) * ( 0.35 + 0.65 * ripple.x );
  vColor.a *= ripple.x;
}`,
      );
  };
  material.customProgramCacheKey = () => `${key()}:rippling`;
  return material;
}

/** What they're drawn with: the same for every map. */
const duckMaterial = (at: Joints) =>
  lively(
    banded(afloat(new THREE.MeshLambertMaterial({ vertexColors: true }), {})),
    at,
  );
const motherMaterial = duckMaterial(MOTHER_JOINTS);
const ducklingMaterial = duckMaterial(DUCKLING_JOINTS);
const ripplesMaterial = rippling(
  afloat(
    new THREE.MeshLambertMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
    }),
    { bends: true },
  ),
);

/** A shape to draw `count` of, with `size` numbers of its own for each. */
function shapeFor(
  g: THREE.BufferGeometry,
  name: string,
  size: number,
  count: number,
) {
  const each = new THREE.InstancedBufferAttribute(
    new Float32Array(count * size),
    size,
  );
  each.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute(name, each);
  return { g, each };
}

/** How far bill down something afloat at (x, z), heading that way, lies on
 * water that runs downhill. */
function leanAt(map: TownMap, x: number, z: number, heading: number): number {
  const half = 0.4;
  const dx = Math.sin(heading) * half;
  const dz = Math.cos(heading) * half;
  const drop = elevation(map, x - dx, z - dz) - elevation(map, x + dx, z + dz);
  return Math.atan2(drop, half * 2);
}

/** The ducks on a map. (Gone while the ponds are frozen: see Props.) */
export function Ducks({ map }: { map: TownMap }) {
  const families = useMemo(
    // Off somewhere else every time you come.
    () => duckFamilies(map, Math.floor(Math.random() * 1e6)),
    [map],
  );
  if (families.length === 0) return null;
  return <Paddling map={map} families={families} />;
}

function Paddling({ map, families }: { map: TownMap; families: Family[] }) {
  const flock = useMemo(() => duckFlock(families), [families]);
  const little = flock.ducks.length - families.length;
  const shapes = useMemo(
    () => ({
      mother: shapeFor(duckGeometry(), "move", 4, families.length),
      duckling: shapeFor(ducklingGeometry(), "move", 4, Math.max(1, little)),
      ripples: shapeFor(ripplesGeometry(), "ripple", 2, flock.ducks.length),
    }),
    [families, flock, little],
  );
  useLayoutEffect(
    () => () => {
      for (const { g } of Object.values(shapes)) g.dispose();
    },
    [shapes],
  );
  const hills = useMemo(() => hasHills(map), [map]);
  const mothers = useRef<THREE.InstancedMesh>(null);
  const ducklings = useRef<THREE.InstancedMesh>(null);
  const ripples = useRef<THREE.InstancedMesh>(null);
  /** Round all of them, wherever they've got to: what's off screen isn't
   * drawn. */
  const bounds = useMemo(() => new THREE.Sphere(), []);
  const scratch = useMemo(
    () => ({
      pose: { ...flock.ducks[0].is } as Pose,
      at: new THREE.Vector3(),
      turn: new THREE.Quaternion(),
      euler: new THREE.Euler(0, 0, 0, "YXZ"),
      size: new THREE.Vector3(),
      matrix: new THREE.Matrix4(),
      box: new THREE.Box3(),
    }),
    [flock],
  );
  const drawn = useRef<typeof flock>(null);

  useFrame((_, dt) => {
    if (homeMode.full || seasonNow.look.ice > 0.5) return;
    const mother = mothers.current;
    const small = ducklings.current;
    const ripple = ripples.current;
    if (!mother || !ripple) return;
    const you = ambient.uPlayer.value;
    let nearby = drawn.current !== flock;
    for (const { mother: m } of families) {
      nearby ||= Math.hypot(m.x - you.x, m.z - you.z) < SWIM_WITHIN;
    }
    if (!nearby) return;
    drawn.current = flock;
    swimOn(flock, dt, you);

    const { pose, at, turn, euler, size, matrix, box } = scratch;
    box.makeEmpty();
    let [i, j, k] = [0, 0, 0];
    for (const d of flock.ducks) {
      poseOf(flock, d, pose);
      const { x, z, heading } = pose;
      const y = elevation(map, x, z) + SURFACE;
      // Down a stream, it lies as the water does.
      const lean = hills ? leanAt(map, x, z, heading) : 0;
      at.set(x, y + pose.lift, z);
      box.expandByPoint(at);
      turn.setFromEuler(euler.set(pose.pitch + lean, heading, pose.roll));
      matrix.compose(at, turn, size.setScalar(1));
      const move = d.little ? shapes.duckling.each : shapes.mother.each;
      const n = d.little ? j++ : i++;
      (d.little ? small : mother)?.setMatrixAt(n, matrix);
      move.setXYZW(n, pose.look, pose.neck, pose.wag, pose.flap);
      at.y = y;
      turn.setFromEuler(euler.set(lean, heading, 0));
      size.setScalar(d.little ? LITTLE_RIPPLES : 1);
      ripple.setMatrixAt(k, matrix.compose(at, turn, size));
      shapes.ripples.each.setXY(k++, pose.wake, pose.ring);
    }
    box.expandByScalar(REACH).getBoundingSphere(bounds);
    mother.instanceMatrix.needsUpdate = true;
    ripple.instanceMatrix.needsUpdate = true;
    if (small) small.instanceMatrix.needsUpdate = true;
    shapes.mother.each.needsUpdate = true;
    shapes.duckling.each.needsUpdate = true;
    shapes.ripples.each.needsUpdate = true;
  });

  return (
    <>
      <instancedMesh
        ref={mothers}
        args={[shapes.mother.g, motherMaterial, families.length]}
        boundingSphere={bounds}
        receiveShadow
      />
      {little > 0 && (
        <instancedMesh
          ref={ducklings}
          args={[shapes.duckling.g, ducklingMaterial, little]}
          boundingSphere={bounds}
          receiveShadow
        />
      )}
      <instancedMesh
        ref={ripples}
        args={[shapes.ripples.g, ripplesMaterial, flock.ducks.length]}
        boundingSphere={bounds}
      />
    </>
  );
}
