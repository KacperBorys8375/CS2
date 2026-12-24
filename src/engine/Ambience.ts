/** Życie w powietrzu: drobiny kurzu świecące w słońcu i przy lampach oraz ptaki wysoko nad dachami. Ruch liczy wyłącznie karta graficzna. */
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, GLSL3, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, type Scene,
} from 'three';
import { MAP_SIZE } from '../map/MapData';
import type { WorldUniforms } from '../map/WorldMaterial';
import { FOG_COLOR, FOG_GLSL, SUN_COLOR, SUN_DIR } from './Atmosphere';
import type { Quality } from './Renderer';
import { Rng } from './math';

const MOTES: Record<Quality, number> = { low: 0, medium: 260, high: 620 };
const BIRDS = 11;

/** Drobiny wypełniają pudełko wokół kamery i zawijają się na jego ściankach, więc jest ich zawsze tyle samo. */
const MOTE_VERT = /* glsl */ `
in vec4 aSeed;
uniform float uTime;
uniform mat4 uSunMat;
uniform highp sampler2DShadow uSunMap;
uniform sampler2D uVol;
uniform vec3 uSunCol, uSunDir;
out vec2 vC;
out vec3 vCol;
void main() {
  const vec3 BOX = vec3(15.0, 6.0, 15.0);
  float a = aSeed.w * 40.0;
  vec3 p = aSeed.xyz * BOX + uTime * vec3(0.11, -0.012, 0.06) + 0.22 * vec3(sin(uTime * 0.31 + a), sin(uTime * 0.23 + a * 1.7), cos(uTime * 0.27 + a * 0.6));
  p = mod(p - cameraPosition + BOX * 0.5, BOX) - BOX * 0.5 + cameraPosition;
  vec3 v = p - cameraPosition;
  float d = length(v), lit = texture(uSunMap, (uSunMat * vec4(p, 1.0)).xyz);
  vec4 vol = texture(uVol, p.xz / ${MAP_SIZE.toFixed(1)} + 0.5);
  /* Pod światło kurz świeci najmocniej. W otwartym słońcu prawie go nie widać, w snopie wpadającym do cienia — wyraźnie. */
  float phase = 0.25 + 1.6 * pow(max(dot(v / d, uSunDir), 0.0), 3.0);
  vCol = uSunCol * lit * phase * mix(0.3, 0.09, vol.g) + vec3(1.0, 0.72, 0.42) * vol.a * 0.16;
  float r = 0.0016 + 0.0028 * fract(aSeed.w * 7.3);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  /* Drobina nie jest cieńsza niż piksel: zamiast maleć, blednie. */
  float px = max(1.0, 0.0011 * d / r);
  vCol *= smoothstep(0.35, 1.0, d) * (1.0 - smoothstep(5.0, 7.3, d)) * (0.5 + 0.5 * sin(uTime * 0.9 + a * 3.0)) / (px * px);
  vC = position.xy;
  mv.xy += position.xy * r * px;
  gl_Position = projectionMatrix * mv;
}`;

const MOTE_FRAG = /* glsl */ `
in vec2 vC;
in vec3 vCol;
out highp vec4 o;
void main() { float k = max(0.0, 1.0 - dot(vC, vC)); o = vec4(vCol * k * k, 1.0); }`;

/** Ptak krąży po własnym okręgu; bije skrzydłami seriami, a między nimi szybuje. */
const BIRD_VERT = /* glsl */ `
in vec4 aOrbit, aFlight;
uniform float uTime;
out float vFog;
${FOG_GLSL}
void main() {
  float a = aFlight.x + uTime * aFlight.y, dir = sign(aFlight.y);
  vec3 c = vec3(aOrbit.x + aOrbit.w * cos(a), aOrbit.y + 1.6 * sin(uTime * 0.27 + aFlight.x * 3.0), aOrbit.z + aOrbit.w * 0.7 * sin(a));
  vec2 fw = normalize(vec2(-sin(a), 0.7 * cos(a)) * dir);
  float beat = smoothstep(-0.2, 0.5, sin(uTime * 0.6 + aFlight.x * 5.0));
  vec3 p = position * aFlight.w;
  p.y += abs(position.x) * aFlight.w * mix(0.16, 0.75 * sin(uTime * aFlight.z + aFlight.x * 9.0), beat);
  /* Przechył do środka zakrętu. */
  p.y -= p.x * 0.3 * dir;
  p = vec3(p.x * -fw.y + p.z * fw.x, p.y, p.x * fw.x + p.z * fw.y) + c;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vFog = fogAt(-mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const BIRD_FRAG = /* glsl */ `
in float vFog;
uniform vec3 uFogCol;
out highp vec4 o;
void main() { o = vec4(mix(vec3(0.045, 0.042, 0.045), uFogCol, vFog), 1.0); }`;

export class Ambience {
  private readonly motes: Mesh<InstancedBufferGeometry, ShaderMaterial>;

  constructor(scene: Scene, u: WorldUniforms) {
    const rng = new Rng(404);
    const quad = new InstancedBufferGeometry();
    quad.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    quad.setAttribute('aSeed', new InstancedBufferAttribute(new Float32Array(MOTES.high * 4).map(() => rng.next()), 4));
    this.motes = new Mesh(quad, new ShaderMaterial({
      glslVersion: GLSL3, vertexShader: MOTE_VERT, fragmentShader: MOTE_FRAG, transparent: true, depthWrite: false, blending: AdditiveBlending,
      uniforms: { uTime: u.uTime, uSunMat: u.uSunMat, uSunMap: u.uSunMap, uVol: u.uVol, uSunCol: { value: SUN_COLOR }, uSunDir: { value: SUN_DIR } },
    }));
    this.motes.renderOrder = 9;

    const bird = new InstancedBufferGeometry().copy(birdShape() as InstancedBufferGeometry);
    bird.instanceCount = BIRDS;
    const orbit: number[] = [], flight: number[] = [];
    for (let i = 0; i < BIRDS; i++) {
      // Dwa stadka i jeden samotnik; wszystkie wysoko, więc nie mylą się z niczym na ziemi.
      const flock = i < 5 ? 0 : i < 10 ? 1 : 2;
      orbit.push([-14, 20, 0][flock] + rng.range(-5, 5), [34, 41, 52][flock] + rng.range(-3, 3), [-10, 16, 0][flock] + rng.range(-5, 5), [30, 38, 24][flock] + rng.range(-3, 3));
      flight.push(flock * 2 + rng.range(-0.22, 0.22), [0.21, -0.17, 0.12][flock], rng.range(15, 19), rng.range(0.34, 0.42) * (flock === 2 ? 2 : 1));
    }
    bird.setAttribute('aOrbit', new InstancedBufferAttribute(new Float32Array(orbit), 4));
    bird.setAttribute('aFlight', new InstancedBufferAttribute(new Float32Array(flight), 4));
    const birds = new Mesh(bird, new ShaderMaterial({
      glslVersion: GLSL3, vertexShader: BIRD_VERT, fragmentShader: BIRD_FRAG, side: DoubleSide, uniforms: { uTime: u.uTime, uFogCol: { value: FOG_COLOR } },
    }));
    for (const m of [this.motes, birds]) {
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      scene.add(m);
    }
    this.setQuality('high');
  }

  setQuality(q: Quality): void {
    this.motes.geometry.instanceCount = MOTES[q];
    this.motes.visible = MOTES[q] > 0;
  }
}

/** Sylwetka z lotu: tułów z ogonem i dwa dwuczęściowe skrzydła o rozpiętości 2. Przód w stronę +Z. */
function birdShape(): BufferGeometry {
  const g = new BufferGeometry();
  const v = [
    [0, 0, 0.55], [0.09, 0, 0.2], [0, 0, -0.62], [-0.09, 0, 0.2], [0.13, 0, -0.75], [-0.13, 0, -0.75], // tułów i ogon
    [0.06, 0, 0.26], [0.06, 0, -0.1], [0.5, 0, 0.3], [0.48, 0, -0.02], [1, 0, -0.02], // prawe skrzydło
  ];
  for (const [x, y, z] of v.slice(6)) v.push([-x, y, z]);
  g.setAttribute('position', new BufferAttribute(new Float32Array(v.flat()), 3));
  g.setIndex([0, 1, 3, 1, 2, 3, 2, 4, 5, 6, 8, 7, 7, 8, 9, 8, 10, 9, 11, 13, 12, 12, 13, 14, 13, 15, 14]);
  return g;
}
