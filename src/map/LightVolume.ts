/**
 * Wypiekane oświetlenie pośrednie: mapa 2D (rzut z góry) z wysokością podłogi, widocznością nieba,
 * cieniem kontaktowym i światłem lamp. Shader mnoży przez nią światło otoczenia, dzięki czemu
 * tunele są ciemniejsze, a obiekty „siedzą” na ziemi — bez kosztu SSAO i dodatkowych świateł.
 */
import { DataTexture, LinearFilter, RGBAFormat, Vector3, type Material, type WebGLProgramParametersWithUniforms } from 'three';
import { SOLID_SIGHT, createTrace } from '../physics/CollisionWorld';
import { MAP_SIZE, type MapDef } from './MapData';

const RES = MAP_SIZE * 2;
const CELL = MAP_SIZE / RES;
export const H_MIN = -1;
export const H_RANGE = 8;

export class LightVolume {
  readonly texture: DataTexture;
  private readonly data = new Uint8Array(RES * RES * 4);

  constructor() {
    this.texture = new DataTexture(this.data, RES, RES, RGBAFormat);
    this.texture.minFilter = this.texture.magFilter = LinearFilter;
  }

  /** Liczy światło mapy. Tekstura zostaje ta sama, więc materiały nie zauważają zmiany mapy. */
  load(map: MapDef): void {
    const n = RES * RES;
    const { data } = this;
    data.fill(0);
    const done = new Uint8Array(n);
    const tr = createTrace();
    const o = new Vector3();
    const e = new Vector3();
    const lamps = map.props.filter((p) => p.kind === 'lamp').map((p) => p.pos);

    const skyDirs: Vector3[] = [];
    for (let ring = 0; ring < 2; ring++) {
      const el = ring === 0 ? 0.55 : 1.0;
      const cnt = ring === 0 ? 8 : 5;
      for (let i = 0; i < cnt; i++) {
        const a = ((i + ring * 0.5) / cnt) * Math.PI * 2;
        skyDirs.push(new Vector3(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)));
      }
    }
    skyDirs.push(new Vector3(0, 1, 0));

    for (let j = 0; j < RES; j++) {
      for (let i = 0; i < RES; i++) {
        const x = map.bounds.x0 + (i + 0.5) * CELL;
        const z = map.bounds.z0 + (j + 0.5) * CELL;
        if (!map.isOpen(x, z)) continue;
        const k = (j * RES + i) * 4;
        const h = map.groundAt(x, z);
        done[j * RES + i] = 1;
        data[k] = encodeHeight(h);

        o.set(x, h + 0.22, z);
        let occ = 0;
        for (let a = 0; a < 8; a++) {
          const ang = (a / 8) * Math.PI * 2;
          e.set(x + Math.cos(ang) * 1.3, o.y, z + Math.sin(ang) * 1.3);
          map.collision.raycast(o, e, SOLID_SIGHT, tr);
          occ += tr.startSolid ? 1 : (1 - tr.fraction) ** 1.5;
        }
        data[k + 2] = 255 * (1 - 0.62 * Math.min(1, occ / 4.5));

        o.y = h + 1.1;
        let sky = 0;
        for (const d of skyDirs) {
          e.copy(o).addScaledVector(d, 15);
          if (map.collision.clear(o, e, SOLID_SIGHT)) sky++;
        }
        data[k + 1] = 255 * Math.min(1, (sky / skyDirs.length) * 1.25);

        let lamp = 0;
        for (const l of lamps) {
          const d2 = o.distanceToSquared(l);
          if (d2 > 110) continue;
          e.copy(l);
          e.y -= 0.25;
          if (map.collision.clear(o, e, SOLID_SIGHT)) lamp += 1 / (1 + d2 * 0.14);
        }
        data[k + 3] = 255 * Math.min(1, lamp);
      }
    }
    // Rozlanie wartości na ściany — filtrowanie liniowe nie ściąga wtedy zer z litych komórek.
    for (let pass = 0; pass < 3; pass++) {
      const prev = done.slice();
      for (let j = 0; j < RES; j++) {
        for (let i = 0; i < RES; i++) {
          const c = j * RES + i;
          if (prev[c]) continue;
          let cnt = 0;
          const acc = [0, 0, 0, 0];
          for (let dz = -1; dz <= 1; dz++)
            for (let dx = -1; dx <= 1; dx++) {
              const x = i + dx;
              const z = j + dz;
              if (x < 0 || z < 0 || x >= RES || z >= RES || !prev[z * RES + x]) continue;
              cnt++;
              for (let q = 0; q < 4; q++) acc[q] += data[(z * RES + x) * 4 + q];
            }
          if (!cnt) continue;
          for (let q = 0; q < 4; q++) data[c * 4 + q] = acc[q] / cnt;
          done[c] = 1;
        }
      }
    }
    for (let c = 0; c < n; c++)
      if (!done[c]) {
        data[c * 4] = encodeHeight(0);
        data[c * 4 + 1] = data[c * 4 + 2] = 255;
      }
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
  }

  /** Światło otoczenia 0..1 i udział lamp w punkcie — dla viewmodelu. */
  sample(x: number, z: number): { sky: number; lamp: number } {
    const i = Math.max(0, Math.min(RES - 1, Math.floor((x + MAP_SIZE / 2) / CELL)));
    const j = Math.max(0, Math.min(RES - 1, Math.floor((z + MAP_SIZE / 2) / CELL)));
    const k = (j * RES + i) * 4;
    return { sky: this.data[k + 1] / 255, lamp: this.data[k + 3] / 255 };
  }

  /** Dokleja próbkowanie mapy do materiału standardowego. */
  patch(mat: Material, dynamic = false): void {
    mat.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
      shader.uniforms.uLightVol = { value: this.texture };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vLvPos;\nvarying vec3 vLvNormal;')
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          vec4 lvPos = vec4(transformed, 1.0);
          vec3 lvN = objectNormal;
          #ifdef USE_INSTANCING
            lvPos = instanceMatrix * lvPos;
            lvN = mat3(instanceMatrix) * lvN;
          #endif
          vLvPos = (modelMatrix * lvPos).xyz;
          vLvNormal = mat3(modelMatrix) * lvN;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform sampler2D uLightVol;\nvarying vec3 vLvPos;\nvarying vec3 vLvNormal;',
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
          {
            vec3 lvN = normalize(vLvNormal);
            vec4 lv = texture2D(uLightVol, (vLvPos.xz + lvN.xz * ${dynamic ? '0.0' : '0.35'}) / ${MAP_SIZE.toFixed(1)} + 0.5);
            float lvH = vLvPos.y - (lv.r * ${H_RANGE.toFixed(1)} + ${H_MIN.toFixed(1)});
            float lvUp = lvN.y < -0.5 ? 0.0 : smoothstep(3.1, 5.0, lvH);
            float lvSky = mix(lv.g, 1.0, lvUp);
            float lvFloor = step(0.6, lvN.y) * (1.0 - smoothstep(0.1, 0.3, lvH));
            float lvAo = mix(mix(${dynamic ? '0.8' : '0.62'}, 1.0, smoothstep(0.0, 1.2, lvH)), lv.b, lvFloor);
            float lvAmb = lvAo * mix(0.3, 1.0, lvSky);
            reflectedLight.indirectDiffuse *= lvAmb;
            reflectedLight.indirectSpecular *= lvAmb;
            reflectedLight.directDiffuse *= mix(1.0, lvAo, 0.4);
            totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.74, 0.45) * lv.a * 0.85 * (1.0 - smoothstep(3.3, 4.2, lvH));
          }`,
        );
    };
    mat.customProgramCacheKey = () => `lv${dynamic ? 1 : 0}`;
  }
}

function encodeHeight(h: number): number {
  return Math.max(0, Math.min(255, ((h - H_MIN) / H_RANGE) * 255));
}
