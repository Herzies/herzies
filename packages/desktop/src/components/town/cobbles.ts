/** How far across a cobble is: chunky enough to read at the Town's big
 * pixels. */
const COBBLE_SIZE = 0.42;

/**
 * Cobbles, for a fragment shader: `cobbled( color, at )` is `color` laid
 * as round stones packed in staggered rows, each its own shade and domed,
 * in dark joints. `at`: where on the ground, so the same stones run on
 * from whatever's cobbled to whatever's cobbled beside it (the ground's
 * cobblestone, a brick bridge's roadway).
 */
export const COBBLES_GLSL = /* glsl */ `
float cobbleHash( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}
vec3 cobbled( vec3 color, vec2 at ) {
  // Each point of a staggered, shaken grid is a stone; the joint runs
  // where the two nearest are as near as each other.
  vec2 p = at / ${COBBLE_SIZE.toFixed(3)};
  float px = max( fwidth( p.x ), fwidth( p.y ) );
  vec2 cell = floor( p );
  vec2 stone = cell;
  float first = 8.0;
  float second = 8.0;
  for ( int j = -1; j <= 1; j ++ ) {
    for ( int i = -1; i <= 1; i ++ ) {
      vec2 c = cell + vec2( float( i ), float( j ) );
      vec2 middle = c + vec2( 0.5 * mod( c.y, 2.0 ), 0.0 ) + 0.3
        + 0.4 * vec2( cobbleHash( c ), cobbleHash( c + 31.7 ) );
      float d = distance( p, middle );
      if ( d < first ) {
        second = first;
        first = d;
        stone = c;
      } else if ( d < second ) {
        second = d;
      }
    }
  }
  float gap = second - first;
  float joint = 1.0 - smoothstep( 0.07, 0.07 + px, gap );
  float tone = 0.8 + 0.3 * cobbleHash( stone + 5.3 );
  // Domed: darker down toward its joint.
  float dome = mix( 0.84, 1.04, smoothstep( 0.0, 0.45, gap ) );
  vec3 stones = mix( color * tone * dome, color * 0.4, joint );
  // Far off, a stone's smaller than a pixel: the pattern would only alias
  // and swim as the camera moves, so it gives way to its average.
  return mix( stones, color * 0.86, smoothstep( 0.3, 0.7, px ) );
}`;
