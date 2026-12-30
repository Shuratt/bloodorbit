import * as THREE from 'three';
import { getProceduralTextures } from '../entities/ProceduralTextures';
import { ARENA_COLORS, BOARD_HEIGHT, BOARD_WIDTH } from './constants';

/**
 * Cornice architettonica "Stadio Orbitale" cyber-fantasy non cliccabile dal raycaster.
 * Usa `THREE.InstancedMesh` per ridurre drasticamente le draw call su:
 * - 12 tralicci metallici inclinati sotto la scocca
 * - 24 blocchi gradinata e 24 strisce luminose (3 bucket emissivi HDR)
 * - 12 collari dei piloni riflettori e 10 montanti delle barriere olografiche
 * - 28 detriti architettonici orbitali (4 bucket per profondità/materiale)
 */
export class StadiumFrame {
  public readonly root = new THREE.Group();

  private readonly updaters: Array<(elapsed: number) => void> = [];
  private readonly ownedGeometries = new Set<THREE.BufferGeometry>();
  private readonly ownedMaterials = new Set<THREE.Material>();
  private readonly instancedMeshes: THREE.InstancedMesh[] = [];
  private disposed = false;

  constructor() {
    this.root.name = 'orbital-stadium-backdrop';
    this.build();
  }

  public update(elapsedSeconds: number): void {
    if (this.disposed) return;
    for (const fn of this.updaters) {
      fn(elapsedSeconds);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.updaters.length = 0;

    for (const im of this.instancedMeshes) {
      im.dispose();
    }
    this.instancedMeshes.length = 0;

    this.root.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh ||
        obj instanceof THREE.Line ||
        obj instanceof THREE.LineSegments ||
        obj instanceof THREE.Points
      ) {
        if (obj.geometry && !this.ownedGeometries.has(obj.geometry)) {
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && !this.ownedMaterials.has(m)) {
            m.dispose();
          }
        }
      }
    });

    for (const geo of this.ownedGeometries) {
      geo.dispose();
    }
    for (const mat of this.ownedMaterials) {
      mat.dispose();
    }
    this.ownedGeometries.clear();
    this.ownedMaterials.clear();
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.ownedGeometries.add(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.ownedMaterials.add(mat);
    return mat;
  }

  private createInstanced(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[],
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      mesh.setMatrixAt(i, matrices[i]!);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    this.instancedMeshes.push(mesh);
    return mesh;
  }

  private build(): void {
    const tex = getProceduralTextures();
    const halfW = BOARD_WIDTH / 2;
    const halfH = BOARD_HEIGHT / 2;

    const steelMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x162236,
        metalness: 0.84,
        roughness: 0.56,
        bumpMap: tex.brushedBump,
        bumpScale: 0.012,
        roughnessMap: tex.brushedRoughness,
        clearcoat: 0.22,
      }),
    );
    const darkHullMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x0b1222,
        metalness: 0.78,
        roughness: 0.62,
        bumpMap: tex.armorBump,
        bumpScale: 0.018,
        roughnessMap: tex.armorRoughness,
      }),
    );
    const cyanEmissiveMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.playerNeon,
        emissive: ARENA_COLORS.playerNeon,
        emissiveMap: tex.arcaneEmissive,
        emissiveIntensity: 2.1,
      }),
    );
    const crimsonEmissiveMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.aiNeon,
        emissive: ARENA_COLORS.aiNeon,
        emissiveMap: tex.arcaneEmissive,
        emissiveIntensity: 2.1,
      }),
    );
    const violetEmissiveMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.arcaneViolet,
        emissive: ARENA_COLORS.arcaneViolet,
        emissiveIntensity: 1.9,
      }),
    );

    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3(0, 1, 0);

    // 1. Tralicci metallici inclinati sotto la scocca (12 -> 1 InstancedMesh) + anello culla
    const strutGeo = this.trackGeo(new THREE.BoxGeometry(0.32, 4.4, 0.36));
    const strutAnchors: Array<[number, number]> = [
      [-6.8, -4.7], [-2.4, -4.7], [2.4, -4.7], [6.8, -4.7],
      [-6.8, 4.7], [-2.4, 4.7], [2.4, 4.7], [6.8, 4.7],
      [-7.9, -2.1], [-7.9, 2.1], [7.9, -2.1], [7.9, 2.1],
    ];
    const strutMatrices: THREE.Matrix4[] = [];
    for (const [ax, az] of strutAnchors) {
      const topPt = new THREE.Vector3(ax, -0.58, az);
      const radialLen = Math.hypot(ax, az);
      const botPt = new THREE.Vector3(
        (ax / radialLen) * 5.1,
        -3.55,
        (az / radialLen) * 3.8,
      );
      dummy.position.copy(topPt).lerp(botPt, 0.5);
      const dir = topPt.clone().sub(botPt);
      dummy.scale.set(1, dir.length() / 4.4, 1);
      dummy.quaternion.setFromUnitVectors(up, dir.normalize());
      dummy.updateMatrix();
      strutMatrices.push(dummy.matrix.clone());
    }
    this.root.add(this.createInstanced(strutGeo, steelMat, strutMatrices));

    const cradleRingGeo = this.trackGeo(new THREE.TorusGeometry(6.1, 0.32, 10, 48));
    cradleRingGeo.rotateX(Math.PI / 2);
    const cradleRing = new THREE.Mesh(cradleRingGeo, darkHullMat);
    cradleRing.scale.set(1.16, 1, 0.86);
    cradleRing.position.y = -3.55;
    this.root.add(cradleRing);

    // 2. Reattore / Anello Energetico pulsante sotto il campo
    const reactorOuterMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2ec8ff,
        emissive: 0x00bfff,
        emissiveIntensity: 2.25,
      }),
    );
    const reactorInnerMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb84dff,
        emissive: 0xb84dff,
        emissiveMap: tex.arcaneEmissive,
        emissiveIntensity: 2.45,
      }),
    );
    const reactorOuter = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(5.55, 0.14, 10, 64).rotateX(Math.PI / 2)),
      reactorOuterMat,
    );
    reactorOuter.scale.set(1.14, 1, 0.84);
    reactorOuter.position.y = -2.65;
    this.root.add(reactorOuter);

    const reactorInner = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(3.3, 0.18, 12, 32).rotateX(Math.PI / 2)),
      reactorInnerMat,
    );
    reactorInner.position.y = -3.25;
    this.root.add(reactorInner);

    const reactorCore = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(2.15, 1.4, 1.05, 8)),
      steelMat,
    );
    reactorCore.position.y = -3.45;
    this.root.add(reactorCore);

    const reactorOrb = new THREE.Mesh(
      this.trackGeo(new THREE.IcosahedronGeometry(1.1, 1)),
      reactorOuterMat,
    );
    reactorOrb.position.y = -3.05;
    this.root.add(reactorOrb);

    // 3. Gradinate / Anello Colosseo Orbitale (24 -> 1 InstancedMesh blocchi + 3 bucket luci)
    const apronSegGeo = this.trackGeo(new THREE.BoxGeometry(3.8, 0.9, 2.2));
    const tierLightGeo = this.trackGeo(new THREE.BoxGeometry(3.4, 0.08, 0.14));

    const apronMatrices: THREE.Matrix4[] = [];
    const cyanStripMatrices: THREE.Matrix4[] = [];
    const crimsonStripMatrices: THREE.Matrix4[] = [];
    const violetStripMatrices: THREE.Matrix4[] = [];

    const tierCount = 24;
    for (let i = 0; i < tierCount; i++) {
      const ang = (i / tierCount) * Math.PI * 2;
      const rx = 13.8;
      const rz = 10.6;
      const px = Math.cos(ang) * rx;
      const pz = Math.sin(ang) * rz;

      dummy.scale.set(1, 1, 1);
      dummy.position.set(px, -1.65, pz);
      dummy.lookAt(0, -0.4, 0);
      dummy.rotateX(0.35);
      dummy.updateMatrix();
      apronMatrices.push(dummy.matrix.clone());

      dummy.position.set(px * 0.92, -1.12, pz * 0.92);
      dummy.lookAt(0, -0.4, 0);
      dummy.updateMatrix();

      if (Math.abs(px) <= 0.5) {
        violetStripMatrices.push(dummy.matrix.clone());
      } else if (px < -0.5) {
        cyanStripMatrices.push(dummy.matrix.clone());
      } else {
        crimsonStripMatrices.push(dummy.matrix.clone());
      }
    }

    this.root.add(this.createInstanced(apronSegGeo, darkHullMat, apronMatrices));
    if (cyanStripMatrices.length > 0) {
      this.root.add(this.createInstanced(tierLightGeo, cyanEmissiveMat, cyanStripMatrices));
    }
    if (crimsonStripMatrices.length > 0) {
      this.root.add(this.createInstanced(tierLightGeo, crimsonEmissiveMat, crimsonStripMatrices));
    }
    if (violetStripMatrices.length > 0) {
      this.root.add(this.createInstanced(tierLightGeo, violetEmissiveMat, violetStripMatrices));
    }

    // Due grandi archi energetici alle spalle delle Endzone
    const archGeo = this.trackGeo(new THREE.TorusGeometry(6.8, 0.28, 10, 40, Math.PI));
    const archGlowGeo = this.trackGeo(new THREE.TorusGeometry(6.48, 0.09, 8, 40, Math.PI));
    for (const [side, glowMat] of [
      [-1, cyanEmissiveMat],
      [1, crimsonEmissiveMat],
    ] as const) {
      const arch = new THREE.Mesh(archGeo, steelMat);
      arch.rotation.y = Math.PI / 2;
      arch.position.set(side * (halfW + 4.8), -1.8, 0);
      this.root.add(arch);

      const archGlow = new THREE.Mesh(archGlowGeo, glowMat);
      archGlow.rotation.y = Math.PI / 2;
      archGlow.position.set(side * (halfW + 4.72), -1.8, 0);
      this.root.add(archGlow);
    }

    // 4. 4 Piloni Riflettori Angolari con Fasci Volumetrici Simulati
    const pylonPlinthGeo = this.trackGeo(new THREE.CylinderGeometry(0.62, 0.8, 0.8, 6));
    const pylonBodyGeo = this.trackGeo(new THREE.CylinderGeometry(0.24, 0.42, 7.6, 6));
    const pylonCollarGeo = this.trackGeo(new THREE.CylinderGeometry(0.46, 0.46, 0.22, 6));
    const pylonHeadGeo = this.trackGeo(new THREE.BoxGeometry(0.95, 0.44, 0.56));
    const pylonLensGeo = this.trackGeo(new THREE.PlaneGeometry(0.76, 0.28));
    const beamConeGeo = this.trackGeo(new THREE.ConeGeometry(3.2, 11.5, 20, 1, true));
    beamConeGeo.translate(0, -5.75, 0);

    const volumetricBeams: THREE.MeshBasicMaterial[] = [];
    const cyanCollarMatrices: THREE.Matrix4[] = [];
    const crimsonCollarMatrices: THREE.Matrix4[] = [];

    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const pylonGroup = new THREE.Group();
        const px = sx * (halfW + 1.95);
        const pz = sz * (halfH + 1.85);
        pylonGroup.position.set(px, 0, pz);

        const accentMat = sx < 0 ? cyanEmissiveMat : crimsonEmissiveMat;
        const beamColor = sx < 0 ? 0x62e8ff : 0xff5a7a;

        const basePlinth = new THREE.Mesh(pylonPlinthGeo, darkHullMat);
        basePlinth.position.y = -0.5;
        pylonGroup.add(basePlinth);

        const tower = new THREE.Mesh(pylonBodyGeo, steelMat);
        tower.position.set(0, 3.1, 0);
        tower.rotation.z = sx * 0.08;
        tower.rotation.x = sz * -0.06;
        pylonGroup.add(tower);

        for (const cy of [1.6, 3.8, 6.0]) {
          dummy.scale.set(1, 1, 1);
          dummy.rotation.set(0, 0, 0);
          dummy.position.set(px - sx * (cy * 0.075), cy, pz - sz * (cy * 0.055));
          dummy.updateMatrix();
          if (sx < 0) cyanCollarMatrices.push(dummy.matrix.clone());
          else crimsonCollarMatrices.push(dummy.matrix.clone());
        }

        const headPos = new THREE.Vector3(-sx * 0.56, 6.95, -sz * 0.42);
        const targetPos = new THREE.Vector3(sx * 1.4, 0, sz * 0.5);
        const headGroup = new THREE.Group();
        headGroup.position.copy(headPos);
        headGroup.lookAt(targetPos);

        const lampBox = new THREE.Mesh(pylonHeadGeo, steelMat);
        headGroup.add(lampBox);

        const lens = new THREE.Mesh(pylonLensGeo, accentMat);
        lens.position.z = 0.29;
        headGroup.add(lens);

        const beamMat = this.trackMat(
          new THREE.MeshBasicMaterial({
            color: beamColor,
            alphaMap: tex.beamGradient,
            transparent: true,
            opacity: 0.085,
            side: THREE.DoubleSide,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          }),
        );
        volumetricBeams.push(beamMat);
        const beam = new THREE.Mesh(beamConeGeo, beamMat);
        beam.rotation.x = -Math.PI / 2;
        headGroup.add(beam);

        pylonGroup.add(headGroup);
        this.root.add(pylonGroup);
      }
    }

    this.root.add(this.createInstanced(pylonCollarGeo, cyanEmissiveMat, cyanCollarMatrices));
    this.root.add(this.createInstanced(pylonCollarGeo, crimsonEmissiveMat, crimsonCollarMatrices));

    // 5. Barriere Perimetrali Olografiche Basse + 10 montanti instanziati
    const holoPostGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.48, 0.08));
    const makeHoloFence = (
      x: number,
      z: number,
      length: number,
      rotY: number,
      colorHex: number,
    ): void => {
      const fMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: colorHex,
          emissive: colorHex,
          emissiveMap: tex.arcaneEmissive,
          emissiveIntensity: 1.55,
          transparent: true,
          opacity: 0.26,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      const panel = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(length, 0.36)), fMat);
      panel.position.set(x, 0.22, z);
      panel.rotation.y = rotY;
      this.root.add(panel);
    };

    makeHoloFence(-halfW - 0.42, 0, BOARD_HEIGHT + 0.64, Math.PI / 2, ARENA_COLORS.playerNeon);
    makeHoloFence(halfW + 0.42, 0, BOARD_HEIGHT + 0.64, Math.PI / 2, ARENA_COLORS.aiNeon);

    const postMatrices: THREE.Matrix4[] = [];
    for (const zEdge of [-halfH - 0.42, halfH + 0.42]) {
      makeHoloFence(-halfW / 2 - 0.16, zEdge, halfW + 0.24, 0, ARENA_COLORS.playerNeon);
      makeHoloFence(halfW / 2 + 0.16, zEdge, halfW + 0.24, 0, ARENA_COLORS.aiNeon);

      for (const px of [-halfW - 0.36, -halfW * 0.5, 0, halfW * 0.5, halfW + 0.36]) {
        dummy.scale.set(1, 1, 1);
        dummy.rotation.set(0, 0, 0);
        dummy.position.set(px, 0.2, zEdge);
        dummy.updateMatrix();
        postMatrices.push(dummy.matrix.clone());
      }
    }
    this.root.add(this.createInstanced(holoPostGeo, steelMat, postMatrices));

    // 6. Detriti Architettonici Orbitali (28 -> 4 InstancedMesh)
    const debrisNearGroup = new THREE.Group();
    const debrisFarGroup = new THREE.Group();
    const shardGeo = this.trackGeo(new THREE.OctahedronGeometry(1, 0));

    const nearSteelMatrices: THREE.Matrix4[] = [];
    const nearDarkMatrices: THREE.Matrix4[] = [];
    const farSteelMatrices: THREE.Matrix4[] = [];
    const farDarkMatrices: THREE.Matrix4[] = [];

    for (let i = 0; i < 28; i++) {
      const far = i >= 12;
      const angle = (i / (far ? 16 : 12)) * Math.PI * 2 + (far ? 0.3 : 0);
      const radius = far ? 22 + (i % 5) * 2.8 : 15.6 + (i % 3) * 1.4;
      const y = far ? -5.5 + ((i * 7) % 14) : -4.2 + ((i * 5) % 8);

      dummy.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
      dummy.scale.set(
        0.35 + (i % 4) * 0.28,
        0.22 + (i % 3) * 0.2,
        0.4 + ((i + 1) % 4) * 0.26,
      );
      dummy.rotation.set(i * 0.4, i * 0.9, i * 0.25);
      dummy.updateMatrix();

      const isSteel = i % 4 === 0;
      if (far) {
        if (isSteel) farSteelMatrices.push(dummy.matrix.clone());
        else farDarkMatrices.push(dummy.matrix.clone());
      } else {
        if (isSteel) nearSteelMatrices.push(dummy.matrix.clone());
        else nearDarkMatrices.push(dummy.matrix.clone());
      }
    }

    if (nearSteelMatrices.length > 0) {
      debrisNearGroup.add(this.createInstanced(shardGeo, steelMat, nearSteelMatrices));
    }
    if (nearDarkMatrices.length > 0) {
      debrisNearGroup.add(this.createInstanced(shardGeo, darkHullMat, nearDarkMatrices));
    }
    if (farSteelMatrices.length > 0) {
      debrisFarGroup.add(this.createInstanced(shardGeo, steelMat, farSteelMatrices));
    }
    if (farDarkMatrices.length > 0) {
      debrisFarGroup.add(this.createInstanced(shardGeo, darkHullMat, farDarkMatrices));
    }
    this.root.add(debrisNearGroup, debrisFarGroup);

    // Particelle orbitali su 2 fasce di profondità (atmosfera stadio)
    const dustCount = 320;
    const dustPos = new Float32Array(dustCount * 3);
    const dustCol = new Float32Array(dustCount * 3);
    const cCyan = new THREE.Color(0x00e5ff);
    const cCrimson = new THREE.Color(0xff2c55);
    const cViolet = new THREE.Color(0x9b5cff);
    for (let i = 0; i < dustCount; i++) {
      const layerFar = i % 2 === 0;
      const r = layerFar ? 18 + (i % 19) * 0.9 : 11 + (i % 13) * 0.7;
      const ang = (i * 2.39996) % (Math.PI * 2);
      dustPos[i * 3] = Math.cos(ang) * r;
      dustPos[i * 3 + 1] = layerFar ? -6 + ((i * 3) % 15) : -2.2 + ((i * 5) % 9);
      dustPos[i * 3 + 2] = Math.sin(ang) * r;

      const pick = i % 3 === 0 ? cCyan : i % 3 === 1 ? cCrimson : cViolet;
      dustCol[i * 3] = pick.r;
      dustCol[i * 3 + 1] = pick.g;
      dustCol[i * 3 + 2] = pick.b;
    }
    const dustGeo = this.trackGeo(new THREE.BufferGeometry());
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    dustGeo.setAttribute('color', new THREE.BufferAttribute(dustCol, 3));
    const dustMat = this.trackMat(
      new THREE.PointsMaterial({
        size: 0.24,
        map: tex.particleGlow,
        alphaTest: 0.01,
        vertexColors: true,
        transparent: true,
        opacity: 0.7,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    const dustField = new THREE.Points(dustGeo, dustMat);
    this.root.add(dustField);

    this.updaters.push((elapsed) => {
      reactorOuter.rotation.z = elapsed * 0.18;
      reactorInner.rotation.z = -elapsed * 0.42;
      reactorOrb.rotation.y = elapsed * 0.55;
      reactorOrb.rotation.x = Math.sin(elapsed * 0.4) * 0.25;
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.3);
      reactorOuterMat.emissiveIntensity = 1.65 + pulse * 1.15;
      reactorInnerMat.emissiveIntensity = 1.8 + (1 - pulse) * 1.1;

      debrisNearGroup.rotation.y = elapsed * 0.035;
      debrisFarGroup.rotation.y = -elapsed * 0.018;
      dustField.rotation.y = elapsed * 0.012;

      volumetricBeams.forEach((bMat, idx) => {
        bMat.opacity = 0.068 + 0.025 * Math.sin(elapsed * 1.15 + idx * 1.57);
      });
    });
  }
}
