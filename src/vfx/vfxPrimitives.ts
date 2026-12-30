import * as THREE from 'three';
import { getProceduralTextures } from '../entities/ProceduralTextures';

// ============================================================================
// EASING HELPERS
// ============================================================================

export function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

export function easeOutQuart(t: number): number {
  return 1 - Math.pow(1 - t, 4);
}

export function easeOutExpo(t: number): number {
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

export function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

export function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

// ============================================================================
// ACTIVE EFFECT CONTRACT
// ============================================================================

export interface ActiveEffect {
  elapsed: number;
  duration: number;
  blocking: boolean;
  impactRatio?: number;
  impactFired?: boolean;
  onImpact?: () => void;
  resolve?: () => void;
  update: (dt: number, t: number, elapsedTotal: number) => void;
  cleanup: () => void;
}

export type ShakeCallback = (intensity: number, duration: number) => void;

export type FloatingTextVariant =
  | 'damage'
  | 'crit'
  | 'dodge'
  | 'knockdown'
  | 'buff'
  | 'sprint'
  | 'intercept'
  | 'flag'
  | 'ko'
  | 'plasma'
  | 'ability'
  | 'heal';

export interface FloatingTextOptions {
  variant?: FloatingTextVariant;
  offsetY?: number;
  duration?: number;
  scale?: number;
}

// ============================================================================
// SHARED PROCEDURAL GEOMETRY & TEXTURE POOL
// ============================================================================

export class VfxGeometryBank {
  public readonly ringGeo: THREE.BufferGeometry;
  public readonly hexRingGeo: THREE.BufferGeometry;
  public readonly hexDiscGeo: THREE.BufferGeometry;
  public readonly torusGeo: THREE.BufferGeometry;
  public readonly thinTorusGeo: THREE.BufferGeometry;
  public readonly cylinderGeo: THREE.BufferGeometry;
  public readonly unitCylinderGeo: THREE.BufferGeometry;
  public readonly coneGeo: THREE.BufferGeometry;
  public readonly spearGeo: THREE.BufferGeometry;
  public readonly voxelGeo: THREE.BufferGeometry;
  public readonly icosaGeo: THREE.BufferGeometry;
  public readonly hexShieldGeo: THREE.BufferGeometry;
  public readonly domeGeo: THREE.BufferGeometry;
  public readonly sphereGeo: THREE.BufferGeometry;
  public readonly featherGeo: THREE.BufferGeometry;
  public readonly lineQuadGeo: THREE.BufferGeometry;
  public readonly glowTexture: THREE.CanvasTexture;
  public readonly scanlineTexture: THREE.CanvasTexture;

  constructor() {
    this.ringGeo = new THREE.RingGeometry(0.26, 0.36, 32).rotateX(-Math.PI / 2);
    this.hexRingGeo = new THREE.RingGeometry(0.32, 0.41, 6).rotateX(-Math.PI / 2);
    this.hexDiscGeo = new THREE.CircleGeometry(0.42, 6).rotateX(-Math.PI / 2);
    this.torusGeo = new THREE.TorusGeometry(0.4, 0.045, 8, 28);
    this.thinTorusGeo = new THREE.TorusGeometry(0.4, 0.02, 6, 32);
    this.cylinderGeo = new THREE.CylinderGeometry(0.42, 0.42, 1, 16, 1, true);
    this.unitCylinderGeo = new THREE.CylinderGeometry(0.11, 0.14, 1, 10);
    this.coneGeo = new THREE.ConeGeometry(0.16, 0.55, 8).rotateX(Math.PI / 2);
    this.spearGeo = new THREE.ConeGeometry(0.085, 1.35, 6).rotateX(Math.PI / 2);
    this.voxelGeo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
    this.icosaGeo = new THREE.IcosahedronGeometry(0.12, 0);
    this.hexShieldGeo = new THREE.IcosahedronGeometry(0.62, 1);
    this.domeGeo = new THREE.SphereGeometry(0.55, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55);
    this.sphereGeo = new THREE.SphereGeometry(0.32, 14, 12);
    this.featherGeo = this.createFeatherGeometry();
    this.lineQuadGeo = new THREE.PlaneGeometry(0.12, 1).rotateX(-Math.PI / 2);
    this.glowTexture = getProceduralTextures().particleGlow;
    this.scanlineTexture = this.createScanlineTexture();
  }

  private createFeatherGeometry(): THREE.BufferGeometry {
    const shape = new THREE.Shape();
    shape.moveTo(0, -0.18);
    shape.quadraticCurveTo(0.075, -0.02, 0, 0.22);
    shape.quadraticCurveTo(-0.075, -0.02, 0, -0.18);
    const geo = new THREE.ShapeGeometry(shape, 4);
    geo.computeVertexNormals();
    return geo;
  }

  private createScanlineTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 16, 64);
      for (let y = 0; y < 64; y += 4) {
        ctx.fillStyle = y % 8 === 0 ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.22)';
        ctx.fillRect(0, y, 16, 2);
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 3);
    tex.needsUpdate = true;
    return tex;
  }

  public dispose(): void {
    this.ringGeo.dispose();
    this.hexRingGeo.dispose();
    this.hexDiscGeo.dispose();
    this.torusGeo.dispose();
    this.thinTorusGeo.dispose();
    this.cylinderGeo.dispose();
    this.unitCylinderGeo.dispose();
    this.coneGeo.dispose();
    this.spearGeo.dispose();
    this.voxelGeo.dispose();
    this.icosaGeo.dispose();
    this.hexShieldGeo.dispose();
    this.domeGeo.dispose();
    this.sphereGeo.dispose();
    this.featherGeo.dispose();
    this.lineQuadGeo.dispose();
    this.scanlineTexture.dispose();
  }
}

// ============================================================================
// DYNAMIC POOLED POINT LIGHTS (zero shader recompilation spikes)
// ============================================================================

interface PooledLightSlot {
  light: THREE.PointLight;
  elapsed: number;
  duration: number;
  peakIntensity: number;
  active: boolean;
}

export class PointLightPool {
  private readonly slots: PooledLightSlot[] = [];

  constructor(parent: THREE.Group, poolSize = 6) {
    for (let i = 0; i < poolSize; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 9, 1.8);
      light.castShadow = false;
      parent.add(light);
      this.slots.push({
        light,
        elapsed: 0,
        duration: 0.3,
        peakIntensity: 0,
        active: false,
      });
    }
  }

  public flash(
    position: THREE.Vector3,
    colorHex: number,
    intensity = 18,
    distance = 8.5,
    duration = 0.36,
  ): void {
    // Trova lo slot libero oppure quello più vicino a spegnersi
    let slot = this.slots.find((s) => !s.active);
    if (!slot) {
      slot = this.slots.reduce((oldest, curr) => {
        const oldestRem = oldest.duration - oldest.elapsed;
        const currRem = curr.duration - curr.elapsed;
        return currRem < oldestRem ? curr : oldest;
      }, this.slots[0]!);
    }

    slot.light.position.copy(position);
    slot.light.position.y += 0.55;
    slot.light.color.setHex(colorHex);
    slot.light.distance = distance;
    slot.light.intensity = intensity;
    slot.peakIntensity = intensity;
    slot.duration = Math.max(0.08, duration);
    slot.elapsed = 0;
    slot.active = true;
  }

  public update(dt: number): void {
    for (const slot of this.slots) {
      if (!slot.active) continue;
      slot.elapsed += dt;
      const t = Math.min(slot.elapsed / slot.duration, 1);
      // Rapida salita e decay quadratico pulito
      const curve = t < 0.12 ? t / 0.12 : Math.pow(1 - (t - 0.12) / 0.88, 2.2);
      slot.light.intensity = slot.peakIntensity * Math.max(0, curve);
      if (t >= 1) {
        slot.light.intensity = 0;
        slot.active = false;
      }
    }
  }

  public clear(): void {
    for (const slot of this.slots) {
      slot.light.intensity = 0;
      slot.active = false;
    }
  }

  public dispose(): void {
    this.clear();
    for (const slot of this.slots) {
      slot.light.parent?.remove(slot.light);
    }
  }
}

// ============================================================================
// PARTICLE CLOUD BUILDER (THREE.Points with AdditiveBlending)
// ============================================================================

export interface PointsCloudHandle {
  readonly points: THREE.Points;
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.PointsMaterial;
  readonly velocities: Float32Array;
  readonly basePositions: Float32Array;
  readonly count: number;
  step: (dt: number, gravity: number, drag?: number, spinOrigin?: THREE.Vector3, spinRate?: number) => void;
  dispose: (parent: THREE.Object3D) => void;
}

export function createAdditivePointsCloud(
  parent: THREE.Object3D,
  texture: THREE.CanvasTexture,
  count: number,
  colorHex: number,
  size: number,
  origin: THREE.Vector3,
  initializer: (idx: number, posOut: [number, number, number], velOut: [number, number, number]) => void,
): PointsCloudHandle {
  const positions = new Float32Array(count * 3);
  const basePositions = new Float32Array(count * 3);
  const velocities = new Float32Array(count * 3);
  const p: [number, number, number] = [0, 0, 0];
  const v: [number, number, number] = [0, 0, 0];

  for (let i = 0; i < count; i++) {
    initializer(i, p, v);
    const k = i * 3;
    positions[k] = origin.x + p[0];
    positions[k + 1] = origin.y + p[1];
    positions[k + 2] = origin.z + p[2];
    basePositions[k] = positions[k]!;
    basePositions[k + 1] = positions[k + 1]!;
    basePositions[k + 2] = positions[k + 2]!;
    velocities[k] = v[0];
    velocities[k + 1] = v[1];
    velocities[k + 2] = v[2];
  }

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  geometry.setAttribute('position', posAttr);

  const material = new THREE.PointsMaterial({
    map: texture,
    color: colorHex,
    size,
    transparent: true,
    opacity: 1,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  parent.add(points);

  return {
    points,
    geometry,
    material,
    velocities,
    basePositions,
    count,
    step: (dt, gravity, drag = 0, spinOrigin, spinRate = 0) => {
      const arr = posAttr.array as Float32Array;
      const damp = drag > 0 ? Math.max(0, 1 - drag * dt) : 1;
      const cos = spinRate !== 0 ? Math.cos(spinRate * dt) : 1;
      const sin = spinRate !== 0 ? Math.sin(spinRate * dt) : 0;

      for (let i = 0; i < count; i++) {
        const k = i * 3;
        velocities[k + 1] = (velocities[k + 1] ?? 0) - gravity * dt;
        if (damp !== 1) {
          velocities[k] = (velocities[k] ?? 0) * damp;
          velocities[k + 2] = (velocities[k + 2] ?? 0) * damp;
        }
        let px = (arr[k] ?? 0) + (velocities[k] ?? 0) * dt;
        const py = (arr[k + 1] ?? 0) + (velocities[k + 1] ?? 0) * dt;
        let pz = (arr[k + 2] ?? 0) + (velocities[k + 2] ?? 0) * dt;

        if (spinOrigin && spinRate !== 0) {
          const ox = px - spinOrigin.x;
          const oz = pz - spinOrigin.z;
          px = spinOrigin.x + ox * cos - oz * sin;
          pz = spinOrigin.z + ox * sin + oz * cos;
        }

        arr[k] = px;
        arr[k + 1] = py;
        arr[k + 2] = pz;
      }
      posAttr.needsUpdate = true;
    },
    dispose: (owner) => {
      owner.remove(points);
      geometry.dispose();
      material.dispose();
    },
  };
}

export function createAdditiveMat(
  colorHex: number,
  opacity = 0.9,
  extra: Partial<THREE.MeshBasicMaterialParameters> = {},
): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    ...extra,
  });
}

export function createElectricArcLine(
  parent: THREE.Object3D,
  from: THREE.Vector3,
  to: THREE.Vector3,
  colorHex: number,
  segments = 10,
  jitter = 0.22,
): { line: THREE.Line; geometry: THREE.BufferGeometry; material: THREE.LineBasicMaterial; reseed: (a: THREE.Vector3, b: THREE.Vector3, amount?: number) => void } {
  const positions = new Float32Array((segments + 1) * 3);
  const geometry = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(positions, 3);
  geometry.setAttribute('position', attr);

  const material = new THREE.LineBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 1,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const line = new THREE.Line(geometry, material);
  line.frustumCulled = false;
  parent.add(line);

  const reseed = (a: THREE.Vector3, b: THREE.Vector3, amount = jitter): void => {
    const arr = attr.array as Float32Array;
    for (let i = 0; i <= segments; i++) {
      const f = i / segments;
      const env = Math.sin(f * Math.PI);
      const k = i * 3;
      arr[k] = THREE.MathUtils.lerp(a.x, b.x, f) + (Math.random() - 0.5) * 2 * amount * env;
      arr[k + 1] = THREE.MathUtils.lerp(a.y, b.y, f) + (Math.random() - 0.5) * 2 * amount * env;
      arr[k + 2] = THREE.MathUtils.lerp(a.z, b.z, f) + (Math.random() - 0.5) * 2 * amount * env;
    }
    attr.needsUpdate = true;
  };

  reseed(from, to, jitter);
  return { line, geometry, material, reseed };
}

// ============================================================================
// FLOATING COMBAT TEXT (3D-projected HTML overlay)
// ============================================================================

interface ActiveFloatingText {
  el: HTMLElement;
  worldPos: THREE.Vector3;
  elapsed: number;
  duration: number;
  riseHeight: number;
  driftX: number;
  baseScale: number;
}

const MAX_FCT_POOL_SIZE = 48;

export class FloatingCombatTextLayer {
  private readonly layer: HTMLElement;
  private readonly items: ActiveFloatingText[] = [];
  private readonly pool: HTMLElement[] = [];
  private readonly projVec = new THREE.Vector3();
  private readonly resizeObserver: ResizeObserver | null;
  private viewportWidth: number;
  private viewportHeight: number;

  constructor(container: HTMLElement) {
    this.layer = document.createElement('div');
    this.layer.className = 'vfx-floating-text-layer';
    container.appendChild(this.layer);

    this.viewportWidth = container.clientWidth || window.innerWidth;
    this.viewportHeight = container.clientHeight || window.innerHeight;

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const w = entry.contentRect.width;
        const h = entry.contentRect.height;
        if (w > 0 && h > 0) {
          this.viewportWidth = w;
          this.viewportHeight = h;
        }
      });
      this.resizeObserver.observe(container);
    } else {
      this.resizeObserver = null;
    }
  }

  private acquireElement(variant: FloatingTextVariant, text: string): HTMLElement {
    let el = this.pool.pop();
    if (!el) {
      el = document.createElement('div');
      this.layer.appendChild(el);
    }
    el.className = `vfx-fct vfx-fct--${variant}`;
    el.textContent = text;
    el.style.display = 'block';
    el.style.opacity = '1';
    return el;
  }

  private releaseElement(el: HTMLElement): void {
    el.style.display = 'none';
    el.style.opacity = '0';
    if (this.pool.length < MAX_FCT_POOL_SIZE) {
      this.pool.push(el);
    } else {
      el.remove();
    }
  }

  public spawn(
    worldPos: THREE.Vector3,
    text: string,
    options: FloatingTextOptions = {},
  ): void {
    const variant = options.variant ?? 'damage';
    const el = this.acquireElement(variant, text);

    const startPos = worldPos.clone();
    startPos.y += options.offsetY ?? 1.48;

    this.items.push({
      el,
      worldPos: startPos,
      elapsed: 0,
      duration: options.duration ?? 1.05,
      riseHeight: variant === 'crit' || variant === 'ko' || variant === 'flag' ? 1.15 : 0.85,
      driftX: (Math.random() - 0.5) * 28,
      baseScale: options.scale ?? 1,
    });
  }

  public update(dt: number, camera: THREE.PerspectiveCamera): void {
    if (this.items.length === 0) return;
    const width = this.viewportWidth || window.innerWidth;
    const height = this.viewportHeight || window.innerHeight;

    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i]!;
      item.elapsed += dt;
      const t = Math.min(item.elapsed / item.duration, 1);

      if (t >= 1) {
        this.releaseElement(item.el);
        this.items.splice(i, 1);
        continue;
      }

      this.projVec.copy(item.worldPos);
      this.projVec.y += easeOutCubic(t) * item.riseHeight;
      this.projVec.project(camera);

      if (this.projVec.z < -1 || this.projVec.z > 1) {
        item.el.style.opacity = '0';
        continue;
      }

      const sx = (this.projVec.x * 0.5 + 0.5) * width + item.driftX * t;
      const sy = (-this.projVec.y * 0.5 + 0.5) * height;
      const pop = t < 0.16 ? 0.65 + easeOutBack(t / 0.16) * 0.55 : 1.08 - (t - 0.16) * 0.18;
      const opacity = t < 0.68 ? 1 : 1 - (t - 0.68) / 0.32;

      item.el.style.opacity = opacity.toFixed(3);
      item.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${(pop * item.baseScale).toFixed(3)})`;
    }
  }

  public clear(): void {
    for (const item of this.items) {
      this.releaseElement(item.el);
    }
    this.items.length = 0;
  }

  public dispose(): void {
    this.resizeObserver?.disconnect();
    for (const item of this.items) {
      item.el.remove();
    }
    this.items.length = 0;
    for (const el of this.pool) {
      el.remove();
    }
    this.pool.length = 0;
    this.layer.remove();
  }
}
