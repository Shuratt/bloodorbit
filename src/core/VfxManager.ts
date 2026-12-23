import * as THREE from 'three';

interface ParticleItem {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  velocity: THREE.Vector3;
  gravity: number;
  baseScale: number;
  spinY: number;
}

interface RingItem {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  startScale: number;
  endScale: number;
  riseSpeed: number;
}

interface ActiveBurst {
  elapsed: number;
  duration: number;
  particles: ParticleItem[];
  rings: RingItem[];
}

/**
 * Sistema particellare leggero Three.js per impatti, teletrasporti,
 * attivazione abilità, zone speciali e cattura/punto bandiera.
 * Riutilizza geometrie condivise e rilascia i materiali al termine di ogni effetto.
 */
export class VfxManager {
  public readonly root = new THREE.Group();

  private readonly sparkGeo = new THREE.SphereGeometry(0.055, 6, 6);
  private readonly ringGeo = new THREE.RingGeometry(0.22, 0.34, 24).rotateX(-Math.PI / 2);
  private readonly activeBursts: ActiveBurst[] = [];
  private disposed = false;

  constructor() {
    this.root.name = 'bloodorbit-vfx';
  }

  public playImpact(worldPos: THREE.Vector3, colorHex = 0xff4d00): void {
    if (this.disposed) return;
    const burst = this.createBurst(0.45);
    this.spawnRing(burst, worldPos, colorHex, 0.45, 2.5, 0.08);
    this.spawnRadialParticles(burst, worldPos, colorHex, 10, 2.6, 2.4, 7.5, 0.9);
    this.activeBursts.push(burst);
  }

  public playWarp(worldPos: THREE.Vector3, colorHex = 0xb84dff): void {
    if (this.disposed) return;
    const burst = this.createBurst(0.55);
    this.spawnRing(burst, worldPos, colorHex, 0.35, 2.1, 0.45);
    this.spawnColumnParticles(burst, worldPos, colorHex, 12, 0.45, 2.6);
    this.activeBursts.push(burst);
  }

  public playAbility(worldPos: THREE.Vector3, colorHex = 0x00f0ff): void {
    if (this.disposed) return;
    const burst = this.createBurst(0.5);
    this.spawnRing(burst, worldPos, colorHex, 0.35, 2.3, 0.15);
    this.spawnRing(burst, worldPos.clone().add(new THREE.Vector3(0, 0.22, 0)), 0xffffff, 0.25, 1.5, 0.25);
    this.spawnColumnParticles(burst, worldPos, colorHex, 9, 0.52, 1.9);
    this.activeBursts.push(burst);
  }

  public playFlagCapture(worldPos: THREE.Vector3, colorHex = 0xffd54f): void {
    if (this.disposed) return;
    const burst = this.createBurst(0.85);
    this.spawnRing(burst, worldPos, colorHex, 0.4, 3.4, 0.12);
    this.spawnRing(burst, worldPos, 0xffffff, 0.3, 2.5, 0.3);
    this.spawnRadialParticles(burst, worldPos, colorHex, 18, 2.4, 4.6, 5.2, 1.15);
    this.activeBursts.push(burst);
  }

  public playZoneTrigger(worldPos: THREE.Vector3, colorHex = 0x00ffa3): void {
    if (this.disposed) return;
    const burst = this.createBurst(0.4);
    this.spawnRing(burst, worldPos, colorHex, 0.3, 1.85, 0.12);
    this.spawnColumnParticles(burst, worldPos, colorHex, 6, 0.38, 1.6);
    this.activeBursts.push(burst);
  }

  public update(deltaSeconds: number): void {
    if (this.disposed) return;

    for (let i = this.activeBursts.length - 1; i >= 0; i--) {
      const burst = this.activeBursts[i]!;
      burst.elapsed += deltaSeconds;
      const t = Math.min(burst.elapsed / burst.duration, 1);
      const alpha = 1 - t * t;

      for (const p of burst.particles) {
        p.velocity.y -= p.gravity * deltaSeconds;
        p.mesh.position.addScaledVector(p.velocity, deltaSeconds);
        if (p.spinY !== 0) {
          const offsetX = p.mesh.position.x - p.mesh.userData.cx;
          const offsetZ = p.mesh.position.z - p.mesh.userData.cz;
          const angle = p.spinY * deltaSeconds;
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);
          p.mesh.position.x = p.mesh.userData.cx + offsetX * cos - offsetZ * sin;
          p.mesh.position.z = p.mesh.userData.cz + offsetX * sin + offsetZ * cos;
        }
        const scale = Math.max(0.05, p.baseScale * (1 - t * 0.72));
        p.mesh.scale.setScalar(scale);
        p.material.opacity = alpha;
      }

      for (const r of burst.rings) {
        const eased = 1 - Math.pow(1 - t, 2);
        const s = THREE.MathUtils.lerp(r.startScale, r.endScale, eased);
        r.mesh.scale.setScalar(s);
        r.mesh.position.y += r.riseSpeed * deltaSeconds;
        r.material.opacity = 0.88 * (1 - t);
      }

      if (t >= 1) {
        this.cleanupBurst(burst);
        this.activeBursts.splice(i, 1);
      }
    }
  }

  public clear(): void {
    while (this.activeBursts.length > 0) {
      const burst = this.activeBursts.pop()!;
      this.cleanupBurst(burst);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    this.sparkGeo.dispose();
    this.ringGeo.dispose();
  }

  private createBurst(duration: number): ActiveBurst {
    return {
      elapsed: 0,
      duration: Math.max(duration, 0.05),
      particles: [],
      rings: [],
    };
  }

  private spawnRing(
    burst: ActiveBurst,
    origin: THREE.Vector3,
    colorHex: number,
    startScale: number,
    endScale: number,
    riseSpeed: number,
  ): void {
    const material = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.ringGeo, material);
    mesh.position.copy(origin);
    mesh.position.y += 0.06;
    mesh.scale.setScalar(startScale);
    this.root.add(mesh);
    burst.rings.push({
      mesh,
      material,
      startScale,
      endScale,
      riseSpeed,
    });
  }

  private spawnRadialParticles(
    burst: ActiveBurst,
    origin: THREE.Vector3,
    colorHex: number,
    count: number,
    horizSpeed: number,
    vertSpeed: number,
    gravity: number,
    baseScale: number,
  ): void {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const speed = horizSpeed * (0.65 + Math.random() * 0.6);
      const material = new THREE.MeshBasicMaterial({
        color: i % 3 === 0 ? 0xffffff : colorHex,
        transparent: true,
        opacity: 1,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sparkGeo, material);
      mesh.position.copy(origin);
      mesh.position.y += 0.28;
      mesh.userData.cx = origin.x;
      mesh.userData.cz = origin.z;
      this.root.add(mesh);

      burst.particles.push({
        mesh,
        material,
        velocity: new THREE.Vector3(
          Math.cos(angle) * speed,
          vertSpeed * (0.6 + Math.random() * 0.65),
          Math.sin(angle) * speed,
        ),
        gravity,
        baseScale,
        spinY: 0,
      });
    }
  }

  private spawnColumnParticles(
    burst: ActiveBurst,
    origin: THREE.Vector3,
    colorHex: number,
    count: number,
    radius: number,
    riseSpeed: number,
  ): void {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const r = radius * (0.55 + Math.random() * 0.55);
      const material = new THREE.MeshBasicMaterial({
        color: i % 4 === 0 ? 0xffffff : colorHex,
        transparent: true,
        opacity: 1,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sparkGeo, material);
      mesh.position.set(
        origin.x + Math.cos(angle) * r,
        origin.y + 0.08 + (i % 3) * 0.14,
        origin.z + Math.sin(angle) * r,
      );
      mesh.userData.cx = origin.x;
      mesh.userData.cz = origin.z;
      this.root.add(mesh);

      burst.particles.push({
        mesh,
        material,
        velocity: new THREE.Vector3(0, riseSpeed * (0.7 + Math.random() * 0.5), 0),
        gravity: 0,
        baseScale: 0.85,
        spinY: 5.5,
      });
    }
  }

  private cleanupBurst(burst: ActiveBurst): void {
    for (const p of burst.particles) {
      this.root.remove(p.mesh);
      p.material.dispose();
    }
    for (const r of burst.rings) {
      this.root.remove(r.mesh);
      r.material.dispose();
    }
  }
}
