import { LAMP_FIELD_GLSL, LampField } from "@herzies/shared/gl";
import * as THREE from "three";
import { replaceExactly } from "./shadows";

// The Town's lamps, all of them, as everything there is lit by them (see
// LampField). three knows nothing of the field, so reading it is patched
// into its shader source once, before anything compiles, for every lit
// material there is. (Herzies read it in a shader of their own.)

/** The lamps where you are: NightLights lays them out and lights them. */
export const townLamps = new LampField();

const NEXT = "#if ( NUM_SUN_LIGHTS > 0 ) && defined( RE_Direct )";

/** The field's lamps, after three's own point and spot lights: each worked
 * out just as one of those would be, so a lamp can be handed from one to the
 * other without a flicker (see NightLights). */
export function lampsChunk(chunk: string): string {
  return replaceExactly(
    chunk,
    NEXT,
    `#if defined( RE_Direct )
	{
		vec3 at = transpose( mat3( viewMatrix ) ) * ( geometryPosition - viewMatrix[ 3 ].xyz );
		ivec2 lamps = lampsBy( at );
		for ( int i = lamps.x; i < lamps.x + lamps.y; i ++ ) {
			int lamp = lampListed( i );
			vec4 from = lampNumbered( lamp, LAMP_AT );
			vec3 to = from.xyz - at;
			float away = length( to );
			if ( away >= from.w ) continue;
			vec4 light = lampNumbered( lamp, LAMP_LIGHT );
			if ( light.w <= 0.0 ) continue;
			to /= away;
			vec4 cone = lampNumbered( lamp, LAMP_CONE );
			float fades = lampNumbered( lamp, LAMP_HERZIES_FROM ).w;
			directLight.direction = mat3( viewMatrix ) * to;
			directLight.color = lampSpan.w * light.rgb * getDistanceAttenuation( away, from.w, 2.0 ) * getSpotAttenuation( cone.w, fades, dot( to, cone.xyz ) );
			directLight.visible = true;
			RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		}
	}
#endif

${NEXT}`,
    1,
  );
}

const MARK = "// town: lamps\n";
const chunks = THREE.ShaderChunk as Record<string, string>;
// Once (a hot reload runs this again).
if (!chunks.lights_fragment_begin.includes(MARK)) {
  chunks.lights_pars_begin += LAMP_FIELD_GLSL;
  chunks.lights_fragment_begin =
    MARK + lampsChunk(chunks.lights_fragment_begin);
}
for (const { uniforms } of Object.values(THREE.ShaderLib))
  Object.assign(uniforms, townLamps.uniforms);
