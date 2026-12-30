import * as THREE from 'three';
import {
  type SignatureAbilityVfxParams,
  buildSignatureAbilityEffect,
} from './signatureEffects';
import {
  type ActiveEffect,
  FloatingCombatTextLayer,
  type FloatingTextOptions,
  PointLightPool,
  type ShakeCallback,
  VfxGeometryBank,
  createAdditiveMat,
  createAdditivePointsCloud,
  createElectricArcLine,
  easeInOutQuad,
  easeOutCubic,
  easeOutExpo,
  easeOutQuart,
} from './vfxPrimitives';

export interface VFXManagerOptions {
  /** Container DOM su cui montare il layer Floating Combat Text (opzionale). */
  overlayContainer?: HTMLElement;
  /** Callback per micro camera-shake smorzato su impatti pesanti o cadute h >= 2. */
  onCameraShake?: ShakeCallback;
}

export interface BlockImpactOptions {
  from?: THREE.Vector3;
  targetPos: THREE.Vector3;
  colorHex?: number;
  isHeavy?: boolean;
  fallDistance?: number;
  knockedDown?: boolean;
  plasmaHit?: boolean;
  onImpact?: () => void;
}

export interface FlagPassVfxOptions {
  from: THREE.Vector3;
  to: THREE.Vector3;
  colorHex?: number;
  caught?: boolean;
  isIntercept?: boolean;
  onImpact?: () => void;
}

export interface MoveStepVfxOptions {
  positions: THREE.Vector3[];
  elevations: number[];
  colorHex: number;
  isSprint?: boolean;
}

/**
 * Gestore centrale VFX 3D di BloodOrbit (Fase 9).
 * Coordina mesh procedurali additive, sistemi particellari `THREE.Points`,
 * onde d'urto con easing, pool dinamico di `PointLight` senza spike shader
 * e Floating Combat Text proiettati nello spazio 3D.
 */
export class VFXManager {
  public readonly root = new THREE.Group();

  private readonly geo = new VfxGeometryBank();
  private readonly lights: PointLightPool;
  private readonly activeEffects: ActiveEffect[] = [];
  private readonly idleWaiters: Array<() => void> = [];
  private floatingText: FloatingCombatTextLayer | null = null;
  private onCameraShake: ShakeCallback = () => {};
  private elapsedTotal = 0;
  private disposed = false;

  constructor(options: VFXManagerOptions = {}) {
    this.root.name = 'bloodorbit-vfx';
    this.lights = new PointLightPool(this.root, 6);
    if (options.onCameraShake) {
      this.onCameraShake = options.onCameraShake;
    }
    if (options.overlayContainer) {
      this.floatingText = new FloatingCombatTextLayer(options.overlayContainer);
    }
  }

  public setCameraShakeCallback(cb: ShakeCallback): void {
    this.onCameraShake = cb;
  }

  public attachOverlayContainer(container: HTMLElement): void {
    if (this.floatingText) return;
    this.floatingText = new FloatingCombatTextLayer(container);
  }

  public hasActiveBlockingEffects(): boolean {
    return this.activeEffects.some((e) => e.blocking);
  }

  /**
   * Risolve quando tutti gli effetti VFX bloccanti attualmente in corso sono terminati
   * (con timeout di sicurezza per non congelare mai il loop di gioco).
   */
  public whenIdle(maxWaitMs = 1500): Promise<void> {
    if (this.disposed || !this.hasActiveBlockingEffects()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let done = false;
      let timerId: number | null = null;
      const finish = () => {
        if (done) return;
        done = true;
        if (timerId !== null) {
          window.clearTimeout(timerId);
          timerId = null;
        }
        const idx = this.idleWaiters.indexOf(finish);
        if (idx !== -1) {
          this.idleWaiters.splice(idx, 1);
        }
        resolve();
      };
      this.idleWaiters.push(finish);
      timerId = window.setTimeout(finish, maxWaitMs);
    });
  }

  public spawnFloatingText(
    worldPos: THREE.Vector3,
    text: string,
    options?: FloatingTextOptions,
  ): void {
    if (this.disposed || !this.floatingText) return;
    this.floatingText.spawn(worldPos, text, options);
  }

  // ===========================================================================
  // CORE ACTIONS VFX
  // ===========================================================================

  /**
   * 1. Muovi (+ scintille d'atterraggio quando si scende di quota).
   * 2. Scatto (+2 MOV): burst propulsori, speed-lines al neon e 2 afterimage/scie fantasma.
   */
  public playMoveTrajectory(options: MoveStepVfxOptions): Promise<void> {
    if (this.disposed || options.positions.length === 0) {
      return Promise.resolve();
    }

    const { positions, elevations, colorHex, isSprint = false } = options;
    const promises: Array<Promise<void>> = [];

    if (isSprint && positions.length >= 2) {
      promises.push(this.playSprintBurst(positions, colorHex));
    }

    // Increspature cyber-esagonali scaglionate sui passi + scintille di atterraggio
    for (let i = 0; i < positions.length; i++) {
      const pos = positions[i]!;
      const prevElev = i > 0 ? elevations[i - 1]! : elevations[i]!;
      const curElev = elevations[i]!;
      const drop = prevElev - curElev;
      const delay = i * 0.085;

      this.spawnHexFootRipple(pos, colorHex, delay, isSprint ? 1.32 : 1.0);
      if (drop > 0) {
        this.spawnLandingSparks(pos, colorHex, drop, delay);
        if (drop >= 2) {
          this.onCameraShake(0.24, 0.24);
        }
      }
    }

    // Scia leggera tra i punti del percorso
    if (positions.length >= 2) {
      this.spawnPathRibbon(positions, colorHex, isSprint ? 0.58 : 0.36);
    }

    return promises.length > 0 ? Promise.all(promises).then(() => undefined) : Promise.resolve();
  }

  private playSprintBurst(positions: THREE.Vector3[], colorHex: number): Promise<void> {
    return new Promise((resolve) => {
      const group = new THREE.Group();
      this.root.add(group);
      const mats: THREE.Material[] = [];

      const start = positions[0]!.clone();
      const end = positions[positions.length - 1]!.clone();
      const mid1 = positions[Math.min(positions.length - 1, Math.floor(positions.length * 0.35))]!.clone();
      const mid2 = positions[Math.min(positions.length - 1, Math.floor(positions.length * 0.7))]!.clone();

      // Burst propulsori alla partenza
      const boostMat = createAdditiveMat(colorHex, 0.92);
      const ringMat = createAdditiveMat(0xffffff, 0.85);
      mats.push(boostMat, ringMat);

      const startRing = new THREE.Mesh(this.geo.hexRingGeo, ringMat);
      startRing.position.set(start.x, start.y + 0.07, start.z);
      group.add(startRing);

      const thruster = createAdditivePointsCloud(
        group,
        this.geo.glowTexture,
        24,
        colorHex,
        0.22,
        start.clone().add(new THREE.Vector3(0, 0.38, 0)),
        (_i, p, v) => {
          const dir = new THREE.Vector3().subVectors(start, end);
          dir.y = 0;
          if (dir.lengthSq() < 1e-4) dir.set(-1, 0, 0);
          dir.normalize();
          p[0] = (Math.random() - 0.5) * 0.25;
          p[1] = (Math.random() - 0.5) * 0.25;
          p[2] = (Math.random() - 0.5) * 0.25;
          const spd = 2.0 + Math.random() * 2.4;
          v[0] = dir.x * spd + (Math.random() - 0.5) * 1.1;
          v[1] = 0.5 + Math.random() * 1.1;
          v[2] = dir.z * spd + (Math.random() - 0.5) * 1.1;
        },
      );

      // Speed-lines al neon lungo il segmento
      const dirVec = new THREE.Vector3().subVectors(end, start);
      const dist = Math.max(0.4, dirVec.length());
      dirVec.normalize();
      const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirVec);
      const speedLines: THREE.Mesh[] = [];
      for (let i = 0; i < 4; i++) {
        const line = new THREE.Mesh(this.geo.unitCylinderGeo, boostMat);
        line.quaternion.copy(quat);
        line.position.lerpVectors(start, end, 0.5);
        line.position.y += 0.25 + (i % 3) * 0.22;
        line.position.x += (i - 1.5) * 0.14;
        line.scale.set(0.12, dist * 0.88, 0.12);
        group.add(line);
        speedLines.push(line);
      }

      // 2 Afterimage / scie fantasma semitrasparenti lungo il tragitto
      const ghostMat1 = createAdditiveMat(colorHex, 0.52);
      const ghostMat2 = createAdditiveMat(colorHex, 0.36);
      mats.push(ghostMat1, ghostMat2);

      const makeGhost = (pos: THREE.Vector3, mat: THREE.MeshBasicMaterial): THREE.Group => {
        const g = new THREE.Group();
        g.position.set(pos.x, pos.y, pos.z);
        const body = new THREE.Mesh(this.geo.unitCylinderGeo, mat);
        body.position.y = 0.48;
        body.scale.set(1.5, 0.68, 1.5);
        const head = new THREE.Mesh(this.geo.icosaGeo, mat);
        head.position.y = 0.96;
        head.scale.setScalar(1.05);
        g.add(body, head);
        group.add(g);
        return g;
      };

      const ghost1 = makeGhost(mid1, ghostMat1);
      const ghost2 = makeGhost(mid2, ghostMat2);
      this.lights.flash(start, colorHex, 20, 8, 0.28);

      this.pushEffect({
        elapsed: 0,
        duration: 0.58,
        blocking: false,
        resolve,
        update: (dt, t) => {
          const fade = 1 - Math.pow(t, 1.35);
          startRing.scale.setScalar(0.55 + easeOutQuart(t) * 3.1);
          ringMat.opacity = fade * 0.85;
          boostMat.opacity = fade * 0.72;
          for (const sl of speedLines) {
            sl.scale.x = 0.14 * fade;
            sl.scale.z = 0.14 * fade;
          }
          ghostMat1.opacity = Math.max(0, 0.52 * (1 - t * 1.15));
          ghostMat2.opacity = Math.max(0, 0.38 * (1 - Math.max(0, t - 0.12) * 1.25));
          ghost1.scale.setScalar(1 + t * 0.12);
          ghost2.scale.setScalar(1 + t * 0.18);
          thruster.step(dt, 1.2, 2.2);
          thruster.material.opacity = fade;
        },
        cleanup: () => {
          thruster.dispose(group);
          for (const m of mats) m.dispose();
          this.root.remove(group);
        },
      });
    });
  }

  private spawnHexFootRipple(
    pos: THREE.Vector3,
    colorHex: number,
    delay: number,
    scaleMul: number,
  ): void {
    const group = new THREE.Group();
    this.root.add(group);
    const mat = createAdditiveMat(colorHex, 0);
    const mesh = new THREE.Mesh(this.geo.hexRingGeo, mat);
    mesh.position.set(pos.x, pos.y + 0.055, pos.z);
    group.add(mesh);

    this.pushEffect({
      elapsed: -delay,
      duration: 0.42,
      blocking: false,
      update: (_dt, t) => {
        if (t <= 0) {
          mesh.visible = false;
          return;
        }
        mesh.visible = true;
        mesh.scale.setScalar((0.35 + easeOutCubic(t) * 1.45) * scaleMul);
        mesh.rotation.y = t * 1.1;
        mat.opacity = (1 - t) * 0.72;
      },
      cleanup: () => {
        mat.dispose();
        this.root.remove(group);
      },
    });
  }

  private spawnLandingSparks(
    pos: THREE.Vector3,
    colorHex: number,
    drop: number,
    delay: number,
  ): void {
    const group = new THREE.Group();
    this.root.add(group);
    const count = drop >= 2 ? 22 : 12;
    const sparks = createAdditivePointsCloud(
      group,
      this.geo.glowTexture,
      count,
      drop >= 2 ? 0xffb347 : colorHex,
      drop >= 2 ? 0.2 : 0.14,
      pos.clone().add(new THREE.Vector3(0, 0.08, 0)),
      (i, p, v) => {
        const a = (i / count) * Math.PI * 2 + Math.random() * 0.3;
        const spd = (drop >= 2 ? 2.6 : 1.4) * (0.7 + Math.random() * 0.6);
        p[0] = Math.cos(a) * 0.15;
        p[1] = 0.04;
        p[2] = Math.sin(a) * 0.15;
        v[0] = Math.cos(a) * spd;
        v[1] = drop >= 2 ? 2.5 + Math.random() * 1.8 : 1.2 + Math.random() * 1.0;
        v[2] = Math.sin(a) * spd;
      },
    );
    sparks.points.visible = false;

    this.pushEffect({
      elapsed: -delay,
      duration: drop >= 2 ? 0.48 : 0.34,
      blocking: false,
      update: (dt, t) => {
        if (t <= 0) return;
        sparks.points.visible = true;
        sparks.step(dt, 8.2, 1.5);
        sparks.material.opacity = 1 - Math.pow(t, 1.3);
      },
      cleanup: () => {
        sparks.dispose(group);
        this.root.remove(group);
      },
    });
  }

  private spawnPathRibbon(
    positions: THREE.Vector3[],
    colorHex: number,
    opacity: number,
  ): void {
    const pts = positions.map((p) => p.clone().add(new THREE.Vector3(0, 0.16, 0)));
    const geometry = new THREE.BufferGeometry().setFromPoints(pts);
    const material = new THREE.LineBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const line = new THREE.Line(geometry, material);
    this.root.add(line);

    this.pushEffect({
      elapsed: 0,
      duration: 0.46,
      blocking: false,
      update: (_dt, t) => {
        material.opacity = opacity * (1 - t);
      },
      cleanup: () => {
        this.root.remove(line);
        geometry.dispose();
        material.dispose();
      },
    });
  }

  /**
   * 3. Placca & Knockback: anello d'urto direzionale, scintille cinetiche,
   * micro camera-shake sugli impatti pesanti / cadute h >= 2, nube elettrica su Plasma/Knockdown.
   */
  public playBlockImpact(options: BlockImpactOptions): Promise<void> {
    if (this.disposed) {
      options.onImpact?.();
      return Promise.resolve();
    }

    const color = options.colorHex ?? 0xff5a1f;
    const isHeavy = Boolean(options.isHeavy || (options.fallDistance ?? 0) >= 2 || options.knockedDown);
    const target = options.targetPos.clone();

    const dir = new THREE.Vector3(1, 0, 0);
    if (options.from) {
      dir.subVectors(target, options.from);
      dir.y = 0;
      if (dir.lengthSq() > 1e-4) dir.normalize();
    }

    if (options.plasmaHit || options.knockedDown) {
      this.playElectricCloud(target, options.plasmaHit ? 0xff4d00 : 0x00f0ff);
    }

    return new Promise((resolve) => {
      const group = new THREE.Group();
      this.root.add(group);
      const mats: THREE.Material[] = [];

      // Anello d'urto direzionale inclinato verso il vettore di placcaggio
      const dirRingMat = createAdditiveMat(color, 0.96);
      const flatRingMat = createAdditiveMat(0xffffff, 0.85);
      mats.push(dirRingMat, flatRingMat);

      const dirRing = new THREE.Mesh(this.geo.torusGeo, dirRingMat);
      dirRing.position.set(target.x, target.y + 0.52, target.z);
      dirRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      group.add(dirRing);

      const flatRing = new THREE.Mesh(this.geo.ringGeo, flatRingMat);
      flatRing.position.set(target.x, target.y + 0.08, target.z);
      group.add(flatRing);

      const sparkCount = isHeavy ? 34 : 20;
      const sparks = createAdditivePointsCloud(
        group,
        this.geo.glowTexture,
        sparkCount,
        isHeavy ? 0xffb347 : color,
        isHeavy ? 0.24 : 0.18,
        target.clone().add(new THREE.Vector3(0, 0.45, 0)),
        (_i, p, v) => {
          p[0] = 0;
          p[1] = 0;
          p[2] = 0;
          const ang = Math.random() * Math.PI * 2;
          const spread = isHeavy ? 3.8 : 2.6;
          v[0] = dir.x * (1.8 + Math.random() * 2.4) + Math.cos(ang) * spread * 0.65;
          v[1] = 1.6 + Math.random() * (isHeavy ? 3.4 : 2.2);
          v[2] = dir.z * (1.8 + Math.random() * 2.4) + Math.sin(ang) * spread * 0.65;
        },
      );

      this.lights.flash(target, color, isHeavy ? 28 : 18, isHeavy ? 10 : 7.5, isHeavy ? 0.38 : 0.28);
      if (isHeavy) {
        this.onCameraShake((options.fallDistance ?? 0) >= 2 ? 0.34 : 0.22, 0.26);
      }

      this.pushEffect({
        elapsed: 0,
        duration: isHeavy ? 0.52 : 0.4,
        blocking: isHeavy,
        impactRatio: 0.05,
        onImpact: options.onImpact,
        resolve,
        update: (dt, t) => {
          const fade = 1 - Math.pow(t, 1.35);
          dirRing.scale.setScalar(0.35 + easeOutQuart(t) * (isHeavy ? 2.6 : 1.9));
          dirRing.position.addScaledVector(dir, dt * 1.1);
          dirRingMat.opacity = fade;

          flatRing.scale.setScalar(0.4 + easeOutCubic(t) * (isHeavy ? 3.6 : 2.4));
          flatRingMat.opacity = fade * 0.85;

          sparks.step(dt, 9.0, 1.8);
          sparks.material.opacity = fade;
        },
        cleanup: () => {
          sparks.dispose(group);
          for (const m of mats) m.dispose();
          this.root.remove(group);
        },
      });
    });
  }

  public playElectricCloud(worldPos: THREE.Vector3, colorHex = 0x00f0ff): void {
    if (this.disposed) return;
    const group = new THREE.Group();
    this.root.add(group);
    const origin = worldPos.clone().add(new THREE.Vector3(0, 0.42, 0));

    const arcs = [
      createElectricArcLine(
        group,
        origin.clone().add(new THREE.Vector3(-0.45, 0.1, -0.2)),
        origin.clone().add(new THREE.Vector3(0.45, 0.25, 0.2)),
        colorHex,
        8,
        0.24,
      ),
      createElectricArcLine(
        group,
        origin.clone().add(new THREE.Vector3(0.2, 0.45, -0.4)),
        origin.clone().add(new THREE.Vector3(-0.2, -0.1, 0.4)),
        0xffffff,
        8,
        0.22,
      ),
    ];

    const cloud = createAdditivePointsCloud(
      group,
      this.geo.glowTexture,
      18,
      colorHex,
      0.24,
      origin,
      (_i, p, v) => {
        const a = Math.random() * Math.PI * 2;
        p[0] = Math.cos(a) * 0.3;
        p[1] = (Math.random() - 0.5) * 0.35;
        p[2] = Math.sin(a) * 0.3;
        v[0] = (Math.random() - 0.5) * 1.2;
        v[1] = 0.5 + Math.random() * 0.9;
        v[2] = (Math.random() - 0.5) * 1.2;
      },
    );

    this.lights.flash(worldPos, colorHex, 18, 7.5, 0.34);

    this.pushEffect({
      elapsed: 0,
      duration: 0.56,
      blocking: false,
      update: (dt, t) => {
        const fade = 1 - Math.pow(t, 1.4);
        arcs[0]!.reseed(
          origin.clone().add(new THREE.Vector3(-0.48, 0.05, -0.22)),
          origin.clone().add(new THREE.Vector3(0.48, 0.28, 0.22)),
          0.26 * fade,
        );
        arcs[1]!.reseed(
          origin.clone().add(new THREE.Vector3(0.22, 0.46, -0.42)),
          origin.clone().add(new THREE.Vector3(-0.22, -0.08, 0.42)),
          0.24 * fade,
        );
        arcs[0]!.material.opacity = fade;
        arcs[1]!.material.opacity = fade * 0.9;
        cloud.step(dt, -0.2, 1.8);
        cloud.material.opacity = fade * 0.82;
      },
      cleanup: () => {
        cloud.dispose(group);
        for (const a of arcs) {
          group.remove(a.line);
          a.geometry.dispose();
          a.material.dispose();
        }
        this.root.remove(group);
      },
    });
  }

  /**
   * 4a. Passaggio Bandiera: scia parabolica luminosa con anelli guida durante il volo.
   */
  public playFlagPass(options: FlagPassVfxOptions): Promise<void> {
    if (this.disposed) {
      options.onImpact?.();
      return Promise.resolve();
    }

    const color = options.colorHex ?? 0xffd54f;
    const from = options.from.clone().add(new THREE.Vector3(0, 0.72, 0));
    const to = options.to.clone().add(new THREE.Vector3(0, 0.72, 0));
    const dist = Math.max(0.4, from.distanceTo(to));
    const arcHeight = Math.min(2.2, 0.7 + dist * 0.22);

    return new Promise((resolve) => {
      const group = new THREE.Group();
      this.root.add(group);
      const mats: THREE.Material[] = [];

      const trailMat = createAdditiveMat(color, 0.92);
      const ringMat = createAdditiveMat(0xffffff, 0.8);
      mats.push(trailMat, ringMat);

      // 3 anelli guida lungo la parabola
      const guideRings: THREE.Mesh[] = [];
      for (let i = 0; i < 3; i++) {
        const frac = (i + 1) / 4;
        const p = new THREE.Vector3().lerpVectors(from, to, frac);
        p.y += Math.sin(frac * Math.PI) * arcHeight;
        const pNext = new THREE.Vector3().lerpVectors(from, to, Math.min(1, frac + 0.04));
        pNext.y += Math.sin(Math.min(1, frac + 0.04) * Math.PI) * arcHeight;
        const tangent = pNext.sub(p).normalize();

        const r = new THREE.Mesh(this.geo.thinTorusGeo, ringMat);
        r.position.copy(p);
        r.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);
        r.scale.setScalar(0.55);
        group.add(r);
        guideRings.push(r);
      }

      const orb = new THREE.Mesh(this.geo.sphereGeo, trailMat);
      orb.scale.setScalar(0.38);
      group.add(orb);

      const trailNodes: THREE.Mesh[] = [];
      for (let i = 0; i < 10; i++) {
        const n = new THREE.Mesh(this.geo.sphereGeo, trailMat);
        n.scale.setScalar(0.2);
        n.visible = false;
        group.add(n);
        trailNodes.push(n);
      }

      const burst = createAdditivePointsCloud(
        group,
        this.geo.glowTexture,
        22,
        options.caught ? color : 0xff9100,
        0.18,
        to,
        (_i, p, v) => {
          const a = Math.random() * Math.PI * 2;
          p[0] = Math.cos(a) * 0.1;
          p[1] = 0;
          p[2] = Math.sin(a) * 0.1;
          v[0] = Math.cos(a) * (1.5 + Math.random() * 1.8);
          v[1] = 1.0 + Math.random() * 1.6;
          v[2] = Math.sin(a) * (1.5 + Math.random() * 1.8);
        },
      );
      burst.points.visible = false;

      this.pushEffect({
        elapsed: 0,
        duration: 0.62,
        blocking: true,
        impactRatio: 0.62,
        onImpact: () => {
          options.onImpact?.();
          burst.points.visible = true;
          this.lights.flash(to, color, 20, 8, 0.3);
        },
        resolve,
        update: (dt, t) => {
          const flightT = Math.min(1, t / 0.62);
          const ef = easeInOutQuad(flightT);

          if (t < 0.62) {
            orb.visible = true;
            orb.position.lerpVectors(from, to, ef);
            orb.position.y += Math.sin(ef * Math.PI) * arcHeight;
          } else {
            orb.visible = false;
          }

          trailNodes.forEach((n, idx) => {
            const s = flightT - idx * 0.055;
            if (s < 0 || s > 1) {
              n.visible = false;
              return;
            }
            n.visible = true;
            const es = easeInOutQuad(s);
            n.position.lerpVectors(from, to, es);
            n.position.y += Math.sin(es * Math.PI) * arcHeight;
            n.scale.setScalar(0.24 * (1 - idx / trailNodes.length));
          });

          const fade = 1 - Math.pow(t, 1.4);
          trailMat.opacity = fade * 0.92;
          ringMat.opacity = Math.max(0, (1 - t * 1.2) * 0.72);
          guideRings.forEach((r, idx) => {
            r.scale.setScalar(0.55 + Math.sin(Math.min(1, t * 1.5 - idx * 0.12) * Math.PI) * 0.35);
          });

          if (t >= 0.62) {
            const post = (t - 0.62) / 0.38;
            burst.step(dt, 3.2, 2.0);
            burst.material.opacity = 1 - post;
          }
        },
        cleanup: () => {
          burst.dispose(group);
          for (const m of mats) m.dispose();
          this.root.remove(group);
        },
      });
    });
  }

  /**
   * 4b. Raccolta Bandiera: colonna olografica ascendente.
   */
  public playFlagPickup(worldPos: THREE.Vector3, colorHex = 0x00f0ff): void {
    if (this.disposed) return;
    const group = new THREE.Group();
    this.root.add(group);
    const mats: THREE.Material[] = [];

    const colMat = createAdditiveMat(colorHex, 0.56);
    const ringMat = createAdditiveMat(0xffffff, 0.9);
    mats.push(colMat, ringMat);

    const col = new THREE.Mesh(this.geo.cylinderGeo, colMat);
    col.position.set(worldPos.x, worldPos.y + 1.8, worldPos.z);
    col.scale.set(0.95, 3.6, 0.95);
    group.add(col);

    const ring = new THREE.Mesh(this.geo.hexRingGeo, ringMat);
    ring.position.set(worldPos.x, worldPos.y + 0.08, worldPos.z);
    group.add(ring);

    const riseParticles = createAdditivePointsCloud(
      group,
      this.geo.glowTexture,
      26,
      colorHex,
      0.2,
      worldPos.clone(),
      (i, p, v) => {
        const a = (i / 26) * Math.PI * 2;
        p[0] = Math.cos(a) * 0.42;
        p[1] = 0.08;
        p[2] = Math.sin(a) * 0.42;
        v[0] = 0;
        v[1] = 2.6 + Math.random() * 2.2;
        v[2] = 0;
      },
    );

    this.lights.flash(worldPos, colorHex, 26, 10, 0.44);

    this.pushEffect({
      elapsed: 0,
      duration: 0.72,
      blocking: false,
      update: (dt, t) => {
        const fade = 1 - Math.pow(t, 1.3);
        col.scale.set(0.95 * (1 - t * 0.6), 3.6 + t * 2.4, 0.95 * (1 - t * 0.6));
        col.position.y = worldPos.y + col.scale.y * 0.5;
        colMat.opacity = fade * 0.52;

        ring.scale.setScalar(0.5 + easeOutQuart(t) * 3.4);
        ring.position.y = worldPos.y + 0.08 + t * 1.4;
        ringMat.opacity = fade * 0.9;

        riseParticles.step(dt, -0.8, 0.4, worldPos, 4.5);
        riseParticles.material.opacity = fade;
      },
      cleanup: () => {
        riseParticles.dispose(group);
        for (const m of mats) m.dispose();
        this.root.remove(group);
      },
    });
  }

  /**
   * 4c. Punto Bandiera: onda d'energia da stadio sul Piedistallo Base.
   */
  public playScoreWave(worldPos: THREE.Vector3, colorHex = 0xffd54f): Promise<void> {
    if (this.disposed) return Promise.resolve();
    return new Promise((resolve) => {
      const group = new THREE.Group();
      this.root.add(group);
      const mats: THREE.Material[] = [];

      const waveMat1 = createAdditiveMat(colorHex, 0.98);
      const waveMat2 = createAdditiveMat(0xffffff, 0.92);
      const pillarMat = createAdditiveMat(colorHex, 0.62);
      mats.push(waveMat1, waveMat2, pillarMat);

      const wave1 = new THREE.Mesh(this.geo.ringGeo, waveMat1);
      wave1.position.set(worldPos.x, worldPos.y + 0.1, worldPos.z);
      group.add(wave1);

      const wave2 = new THREE.Mesh(this.geo.hexRingGeo, waveMat2);
      wave2.position.set(worldPos.x, worldPos.y + 0.18, worldPos.z);
      group.add(wave2);

      const pillar = new THREE.Mesh(this.geo.cylinderGeo, pillarMat);
      pillar.position.set(worldPos.x, worldPos.y + 4.5, worldPos.z);
      pillar.scale.set(1.5, 9.0, 1.5);
      group.add(pillar);

      const fireworks = createAdditivePointsCloud(
        group,
        this.geo.glowTexture,
        56,
        colorHex,
        0.28,
        worldPos.clone().add(new THREE.Vector3(0, 0.45, 0)),
        (_i, p, v) => {
          const a = Math.random() * Math.PI * 2;
          const spd = 2.6 + Math.random() * 5.2;
          p[0] = Math.cos(a) * 0.25;
          p[1] = Math.random() * 0.8;
          p[2] = Math.sin(a) * 0.25;
          v[0] = Math.cos(a) * spd;
          v[1] = 3.6 + Math.random() * 5.2;
          v[2] = Math.sin(a) * spd;
        },
      );

      this.lights.flash(worldPos, colorHex, 42, 18, 0.85);
      this.onCameraShake(0.32, 0.45);

      this.pushEffect({
        elapsed: 0,
        duration: 1.15,
        blocking: true,
        resolve,
        update: (dt, t) => {
          const fade = 1 - Math.pow(t, 1.25);
          wave1.scale.setScalar(0.8 + easeOutQuart(t) * 18.0);
          waveMat1.opacity = fade * 0.95;

          const t2 = Math.max(0, (t - 0.14) / 0.86);
          wave2.scale.setScalar(0.6 + easeOutCubic(t2) * 14.0);
          wave2.rotation.y = t * 1.4;
          waveMat2.opacity = (1 - t2) * 0.9;

          pillar.scale.x = 1.5 * (1 - t * 0.65);
          pillar.scale.z = 1.5 * (1 - t * 0.65);
          pillarMat.opacity = Math.max(0, (1 - t * 1.15) * 0.65);

          fireworks.step(dt, 5.8, 1.2);
          fireworks.material.opacity = fade;
        },
        cleanup: () => {
          fireworks.dispose(group);
          for (const m of mats) m.dispose();
          this.root.remove(group);
        },
      });
    });
  }

  // ===========================================================================
  // 10 SIGNATURE ABILITY VFX
  // ===========================================================================

  public playSignatureAbility(params: SignatureAbilityVfxParams): Promise<void> {
    if (this.disposed) {
      params.onImpact?.();
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      const effect = buildSignatureAbilityEffect(
        {
          root: this.root,
          geo: this.geo,
          lights: this.lights,
          shake: this.onCameraShake,
        },
        params,
        resolve,
      );

      if (effect) {
        this.pushEffect(effect);
      } else {
        this.playAbility(params.from, params.teamColorHex);
        params.onImpact?.();
        resolve();
      }
    });
  }

  // ===========================================================================
  // LEGACY / ZONE HELPERS (compatibilità completa con Fase 6)
  // ===========================================================================

  public playImpact(worldPos: THREE.Vector3, colorHex = 0xff4d00): void {
    void this.playBlockImpact({ targetPos: worldPos, colorHex, isHeavy: false });
  }

  public playWarp(worldPos: THREE.Vector3, colorHex = 0xb84dff): void {
    if (this.disposed) return;
    const group = new THREE.Group();
    this.root.add(group);
    const mats: THREE.Material[] = [];
    const ringMat = createAdditiveMat(colorHex, 0.9);
    mats.push(ringMat);

    const ring = new THREE.Mesh(this.geo.hexRingGeo, ringMat);
    ring.position.set(worldPos.x, worldPos.y + 0.08, worldPos.z);
    group.add(ring);

    const cloud = createAdditivePointsCloud(
      group,
      this.geo.glowTexture,
      20,
      colorHex,
      0.18,
      worldPos.clone(),
      (i, p, v) => {
        const a = (i / 20) * Math.PI * 2;
        p[0] = Math.cos(a) * 0.45;
        p[1] = 0.08;
        p[2] = Math.sin(a) * 0.45;
        v[0] = 0;
        v[1] = 2.4;
        v[2] = 0;
      },
    );

    this.lights.flash(worldPos, colorHex, 20, 8, 0.34);

    this.pushEffect({
      elapsed: 0,
      duration: 0.56,
      blocking: false,
      update: (dt, t) => {
        const fade = 1 - Math.pow(t, 1.35);
        ring.scale.setScalar(0.45 + easeOutQuart(t) * 2.5);
        ring.position.y = worldPos.y + 0.08 + t * 0.65;
        ring.rotation.y = t * 4.5;
        ringMat.opacity = fade * 0.9;
        cloud.step(dt, 0, 0.5, worldPos, 6.0);
        cloud.material.opacity = fade;
      },
      cleanup: () => {
        cloud.dispose(group);
        for (const m of mats) m.dispose();
        this.root.remove(group);
      },
    });
  }

  public playAbility(worldPos: THREE.Vector3, colorHex = 0x00f0ff): void {
    if (this.disposed) return;
    const group = new THREE.Group();
    this.root.add(group);
    const mat = createAdditiveMat(colorHex, 0.9);
    const ring = new THREE.Mesh(this.geo.ringGeo, mat);
    ring.position.set(worldPos.x, worldPos.y + 0.1, worldPos.z);
    group.add(ring);
    this.lights.flash(worldPos, colorHex, 18, 7.5, 0.32);

    this.pushEffect({
      elapsed: 0,
      duration: 0.48,
      blocking: false,
      update: (_dt, t) => {
        ring.scale.setScalar(0.4 + easeOutExpo(t) * 2.6);
        mat.opacity = 1 - t;
      },
      cleanup: () => {
        mat.dispose();
        this.root.remove(group);
      },
    });
  }

  public playFlagCapture(worldPos: THREE.Vector3, colorHex = 0xffd54f): void {
    this.playFlagPickup(worldPos, colorHex);
  }

  public playZoneTrigger(worldPos: THREE.Vector3, colorHex = 0x00ffa3): void {
    if (this.disposed) return;
    const group = new THREE.Group();
    this.root.add(group);
    const mat = createAdditiveMat(colorHex, 0.88);
    const ring = new THREE.Mesh(this.geo.hexRingGeo, mat);
    ring.position.set(worldPos.x, worldPos.y + 0.08, worldPos.z);
    group.add(ring);
    this.lights.flash(worldPos, colorHex, 16, 7, 0.28);

    this.pushEffect({
      elapsed: 0,
      duration: 0.42,
      blocking: false,
      update: (_dt, t) => {
        ring.scale.setScalar(0.4 + easeOutCubic(t) * 2.1);
        ring.position.y = worldPos.y + 0.08 + t * 0.25;
        mat.opacity = 1 - t;
      },
      cleanup: () => {
        mat.dispose();
        this.root.remove(group);
      },
    });
  }

  // ===========================================================================
  // UPDATE / CLEANUP / DISPOSE
  // ===========================================================================

  public update(deltaSeconds: number, camera?: THREE.PerspectiveCamera): void {
    if (this.disposed) return;
    this.elapsedTotal += deltaSeconds;
    this.lights.update(deltaSeconds);

    for (let i = this.activeEffects.length - 1; i >= 0; i--) {
      const fx = this.activeEffects[i]!;
      fx.elapsed += deltaSeconds;
      if (fx.elapsed < 0) continue;

      const t = Math.min(fx.elapsed / Math.max(fx.duration, 0.01), 1);
      if (
        fx.impactRatio !== undefined &&
        !fx.impactFired &&
        t >= fx.impactRatio
      ) {
        fx.impactFired = true;
        fx.onImpact?.();
      }

      fx.update(deltaSeconds, t, this.elapsedTotal);

      if (t >= 1) {
        if (!fx.impactFired && fx.onImpact) {
          fx.impactFired = true;
          fx.onImpact();
        }
        fx.cleanup();
        fx.resolve?.();
        this.activeEffects.splice(i, 1);
      }
    }

    if (this.floatingText && camera) {
      this.floatingText.update(deltaSeconds, camera);
    }

    if (!this.hasActiveBlockingEffects() && this.idleWaiters.length > 0) {
      const waiters = this.idleWaiters.splice(0, this.idleWaiters.length);
      for (const w of waiters) w();
    }
  }

  public clear(): void {
    while (this.activeEffects.length > 0) {
      const fx = this.activeEffects.pop()!;
      fx.cleanup();
      fx.resolve?.();
    }
    this.lights.clear();
    this.floatingText?.clear();
    if (this.idleWaiters.length > 0) {
      const waiters = this.idleWaiters.splice(0, this.idleWaiters.length);
      for (const w of waiters) w();
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    this.lights.dispose();
    this.geo.dispose();
    this.floatingText?.dispose();
    this.floatingText = null;
  }

  private pushEffect(effect: ActiveEffect): void {
    this.activeEffects.push(effect);
  }
}

/** Alias di compatibilità per import esistenti da `src/core`. */
export const VfxManager = VFXManager;
