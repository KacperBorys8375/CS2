/** Płomienie po granacie zapalającym: jeden instancjonowany draw call na wszystkie ogniska, kształt liczony w shaderze. */
import {
  CustomBlending, AddEquation, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry,
  ShaderMaterial, type Data3DTexture, type Scene,
} from 'three';
import type { Fire } from '../weapons/Fire';
import { FIRE_CELL } from '../weapons/Fire';
import { clamp } from './math';

const CAP = 640;
const FADE_OUT = 0.5;

/** Stała losowa wartość 0..1 dla komórki ognia. */
export function cellHash(x: number, z: number, k: number): number {
  let h = Math.imul(Math.round(x * 4) + k * 57, 374761393) ^ Math.imul(Math.round(z * 4) - k * 131, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export class FireRenderer {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly pos: InstancedBufferAttribute;
  private readonly info: InstancedBufferAttribute;
  /** Zgaszone ogniska dogasają jeszcze chwilę na ekranie. */
  private readonly dying: { fire: Fire; at: number }[] = [];
  private n = 0;
  private warm = true;

  constructor(scene: Scene, noise: Data3DTexture) {
    const quad = new PlaneGeometry(1, 1);
    const geo = new InstancedBufferGeometry();
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    this.pos = new InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
    this.info = new InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
    this.pos.setUsage(DynamicDrawUsage);
    this.info.setUsage(DynamicDrawUsage);
    geo.setAttribute('iPos', this.pos);
    geo.setAttribute('iInfo', this.info);
    geo.instanceCount = 0;
    const mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      // Kolor przemnożony przez alfę: płomień świeci, ale na jasnym tynku nie znika.
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      uniforms: { uNoise: { value: noise }, uTime: { value: 0 } },
      vertexShader: `
        attribute vec4 iPos; attribute vec4 iInfo;
        varying vec2 vUv; varying vec4 vInfo; varying float vKind; varying float vNear;
        void main() {
          vUv = position.xy + 0.5;
          vInfo = iInfo;
          vec3 w = iPos.xyz;
          vKind = iPos.w < 0.0 ? 1.0 : 0.0;
          float size = abs(iPos.w);
          if (vKind > 0.5) w += vec3(position.x, 0.02, -position.y) * size;
          else {
            vec3 d = cameraPosition - w;
            vec2 side = normalize(vec2(d.z, -d.x) + 1e-5);
            w += vec3(side.x, 0.0, side.y) * position.x * size * 0.95 + vec3(0.0, vUv.y * size * iInfo.y - 0.05, 0.0);
          }
          vec4 mv = viewMatrix * vec4(w, 1.0);
          vNear = smoothstep(0.15, 0.9, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        precision highp sampler3D;
        uniform sampler3D uNoise; uniform float uTime;
        varying vec2 vUv; varying vec4 vInfo; varying float vKind; varying float vNear;
        void main() {
          float seed = vInfo.x, power = vInfo.z;
          vec3 col; float a;
          if (vKind > 0.5) {
            // Rozżarzona plama na podłodze.
            vec2 c = vUv * 2.0 - 1.0;
            float r = dot(c, c);
            vec4 n = texture(uNoise, vec3(vUv * 0.55 + seed * 7.0, uTime * 0.35 + seed));
            float v = clamp((1.0 - r) * 1.35 - n.a * 1.05, 0.0, 1.0) * power;
            col = vec3(1.0, 0.24, 0.03) * v * 0.75 + vec3(1.0, 0.6, 0.16) * v * v * v * 1.2;
            a = v * 0.75;
          } else {
            float y = vUv.y;
            float t = uTime * (1.5 + seed * 0.5);
            vec4 n = texture(uNoise, vec3(vUv.x * 0.42 + seed * 5.0, y * 0.5 - t * 0.62, uTime * 0.2 + seed * 3.0));
            vec4 m = texture(uNoise, vec3(vUv.x * 0.95 + seed * 2.0, y * 1.05 - t * 1.25, uTime * 0.3 + seed));
            float x = (vUv.x - 0.5) * 2.0 + (n.r - 0.5) * (0.5 + 1.9 * y) + (m.g - 0.5) * (0.35 + 0.6 * y);
            float w = mix(1.0, 0.2, pow(y, 0.8));
            float body = 1.0 - abs(x) / max(w, 0.01);
            float v = body * 1.1 + 0.42 - y * 1.0 - n.a * 0.95 - m.a * 0.45;
            v = clamp(v * 1.5, 0.0, 1.0) * power * vNear * smoothstep(0.0, 0.16, y);
            float hot = v * (1.15 - y * 0.75);
            col = mix(vec3(0.6, 0.045, 0.006), vec3(1.0, 0.27, 0.03), smoothstep(0.05, 0.45, hot));
            col = mix(col, vec3(1.0, 0.62, 0.17), smoothstep(0.45, 1.05, hot));
            col *= v * (0.95 + 1.7 * hot * hot);
            a = v * 0.8;
          }
          col *= vInfo.w;
          a *= vInfo.w;
          if (a < 0.004) discard;
          gl_FragColor = vec4(col, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
  }

  /** Ogień zgaszony przed czasem — płomienie opadają zamiast zniknąć. */
  smother(f: Fire, now: number): void {
    this.dying.push({ fire: f, at: now });
  }

  update(dt: number, fires: readonly Fire[], now: number, haze: ((x: number, y: number, z: number) => number) | null): void {
    this.mesh.material.uniforms.uTime.value += dt;
    this.n = 0;
    for (const f of fires) this.write(f, now, clamp((f.end - now) / 0.9, 0, 1), haze);
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const d = this.dying[i];
      const k = 1 - (now - d.at) / FADE_OUT;
      if (k <= 0) this.dying.splice(i, 1);
      else this.write(d.fire, now, k * 0.8, haze);
    }
    const geo = this.mesh.geometry;
    geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0 || this.warm;
    this.warm = false;
    if (!this.n) return;
    for (const a of [this.pos, this.info]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * 4);
      a.needsUpdate = true;
    }
  }

  private write(f: Fire, now: number, life: number, haze: ((x: number, y: number, z: number) => number) | null): void {
    // Najpierw żar na ziemi, potem płomienie — taka kolejność nakładania wygląda naturalnie.
    for (let pass = 0; pass < 2; pass++) {
      for (const c of f.cells) {
        const h = cellHash(c.x, c.z, 1);
        if (pass === 0 ? h > 0.85 : h > 0.72) continue;
        if (this.n >= CAP) return;
        const h2 = cellHash(c.x, c.z, 2);
        const grow = clamp((now - c.born) / 0.35, 0, 1);
        const i = this.n++;
        const x = c.x + (h2 - 0.5) * FIRE_CELL;
        const z = c.z + (cellHash(c.x, c.z, 3) - 0.5) * FIRE_CELL;
        const t = haze ? haze(x, c.y + 0.4, z) : 1;
        if (pass === 0) {
          this.pos.setXYZW(i, x, c.y + 0.01 + h2 * 0.01, z, -(1.05 + h2 * 0.6));
          this.info.setXYZW(i, h2, 1, grow * life, t);
        } else {
          // Ku środkowi płomienie są wyższe.
          const mid = 1 - clamp(Math.hypot(c.x - f.pos.x, c.z - f.pos.z) / 3.8, 0, 1);
          const size = (0.72 + 0.5 * h2 + 0.42 * mid) * (0.4 + 0.6 * grow) * (0.45 + 0.55 * life);
          this.pos.setXYZW(i, x, c.y, z, size);
          this.info.setXYZW(i, h2 + h, 1.25 + 0.5 * cellHash(c.x, c.z, 4), grow * (0.4 + 0.6 * life), t);
        }
      }
    }
  }

  clear(): void {
    this.dying.length = 0;
    this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }
}
