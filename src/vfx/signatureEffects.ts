import * as THREE from 'three';
import type { TectonicMode } from '../rules';
import {
  type ActiveEffect,
  type PointLightPool,
  type ShakeCallback,
  type VfxGeometryBank,
  createAdditiveMat,
  createAdditivePointsCloud,
  createElectricArcLine,
  easeInOutQuad,
  easeOutCubic,
  easeOutExpo,
  easeOutQuart,
} from './vfxPrimitives';

export interface SignatureAbilityVfxParams {
  abilityId: string;
  from: THREE.Vector3;
  to: THREE.Vector3;
  landingPos?: THREE.Vector3;
  pushedTo?: THREE.Vector3;
  tectonicMode?: TectonicMode;
  isAllyTarget?: boolean;
  teamColorHex: number;
  onImpact?: () => void;
}

export interface SignatureVfxContext {
  root: THREE.Group;
  geo: VfxGeometryBank;
  lights: PointLightPool;
  shake: ShakeCallback;
}

export function buildSignatureAbilityEffect(
  ctx: SignatureVfxContext,
  params: SignatureAbilityVfxParams,
  resolve: () => void,
): ActiveEffect | null {
  switch (params.abilityId) {
    case 'hydraulic_slam':
      return createHydraulicSlamVfx(ctx, params, resolve);
    case 'seismic_stomp':
      return createSeismicStompVfx(ctx, params, resolve);
    case 'blink_skate':
      return createBlinkSkateVfx(ctx, params, resolve);
    case 'mirage_decoy':
      return createMirageDecoyVfx(ctx, params, resolve);
    case 'tectonic_holo_block':
      return createTectonicHoloBlockVfx(ctx, params, resolve);
    case 'gravity_grapple':
      return createGravityGrappleVfx(ctx, params, resolve);
    case 'sky_dive_tackle':
      return createSkyDiveTackleVfx(ctx, params, resolve);
    case 'photon_lance':
      return createPhotonLanceVfx(ctx, params, resolve);
    case 'mag_cannon_pass':
      return createMagCannonPassVfx(ctx, params, resolve);
    case 'phase_swap':
      return createPhaseSwapVfx(ctx, params, resolve);
    default:
      return null;
  }
}

// ============================================================================
// 1. HYDRAULIC SLAM (Krag "Piston" Ironjaw)
// Pistoni incandescenti + frattura sismica lineare lungo le 2 caselle di spinta
// ============================================================================
function createHydraulicSlamVfx(
  ctx: SignatureVfxContext,
  params: SignatureAbilityVfxParams,
  resolve: () => void,
): ActiveEffect {
  const group = new THREE.Group();
  ctx.root.add(group);
  const mats: THREE.Material[] = [];

  const target = params.to.clone();
  const dir = new THREE.Vector3().subVectors(params.to, params.from);
  dir.y = 0;
  if (dir.lengthSq() < 1e-4) dir.set(1, 0, 0);
  dir.normalize();
  const perp = new THREE.Vector3(-dir.z, 0, dir.x);
  const yaw = Math.atan2(dir.x, dir.z);

  // Due pistoni incandescenti che calano con violenza sul bersaglio
  const pistonMat = createAdditiveMat(0xff6b2b, 0.95);
  const coreMat = createAdditiveMat(0xfff0b0, 0.95);
  mats.push(pistonMat, coreMat);

  const pistons: THREE.Mesh[] = [];
  for (const side of [-0.26, 0.26]) {
    const p = new THREE.Mesh(ctx.geo.unitCylinderGeo, pistonMat);
    p.position.set(target.x + perp.x * side, target.y + 2.4, target.z + perp.z * side);
    p.scale.set(1.35, 1.55, 1.35);
    group.add(p);
    pistons.push(p);

    const core = new THREE.Mesh(ctx.geo.unitCylinderGeo, coreMat);
    core.scale.set(0.55, 1.05, 0.55);
    p.add(core);
  }

  // Frattura sismica lineare lunga 2 caselle (2.4 unità mondo)
  const fractureGroup = new THREE.Group();
  fractureGroup.position.set(target.x, target.y + 0.055, target.z);
  fractureGroup.rotation.y = yaw;
  group.add(fractureGroup);

  const crackMat = createAdditiveMat(0xff3d00, 0);
  const crackCoreMat = createAdditiveMat(0xffd54f, 0);
  mats.push(crackMat, crackCoreMat);

  const crackLen = params.pushedTo
    ? Math.max(2.3, params.pushedTo.distanceTo(target) + 0.65)
    : 2.35;
  const crackMain = new THREE.Mesh(ctx.geo.lineQuadGeo, crackMat);
  crackMain.position.set(0, 0, crackLen * 0.45);
  crackMain.scale.set(4.2, 1, crackLen);
  fractureGroup.add(crackMain);

  const crackHot = new THREE.Mesh(ctx.geo.lineQuadGeo, crackCoreMat);
  crackHot.position.set(0, 0.01, crackLen * 0.45);
  crackHot.scale.set(1.6, 1, crackLen * 0.92);
  fractureGroup.add(crackHot);

  // Ramificazioni laterali della spaccatura
  const branches: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const b = new THREE.Mesh(ctx.geo.lineQuadGeo, crackMat);
    const side = i % 2 === 0 ? 1 : -1;
    b.position.set(side * 0.24, 0.005, 0.4 + i * (crackLen * 0.2));
    b.rotation.y = side * 0.65;
    b.scale.set(1.2, 1, 0.65);
    fractureGroup.add(b);
    branches.push(b);
  }

  // Anello d'urto direzionale
  const ringMat = createAdditiveMat(0xff8c2b, 0);
  mats.push(ringMat);
  const ring = new THREE.Mesh(ctx.geo.ringGeo, ringMat);
  ring.position.set(target.x, target.y + 0.08, target.z);
  group.add(ring);

  // Scintille incandescenti
  const sparks = createAdditivePointsCloud(
    group,
    ctx.geo.glowTexture,
    38,
    0xff8a30,
    0.22,
    target.clone().add(new THREE.Vector3(0, 0.16, 0)),
    (_i, pos, vel) => {
      const along = Math.random() * 1.4;
      const spread = (Math.random() - 0.5) * 0.7;
      pos[0] = dir.x * along * 0.25 + perp.x * spread * 0.4;
      pos[1] = 0.05;
      pos[2] = dir.z * along * 0.25 + perp.z * spread * 0.4;
      const fwd = 2.2 + Math.random() * 3.8;
      vel[0] = dir.x * fwd + perp.x * (Math.random() - 0.5) * 2.4;
      vel[1] = 2.6 + Math.random() * 3.4;
      vel[2] = dir.z * fwd + perp.z * (Math.random() - 0.5) * 2.4;
    },
  );
  sparks.points.visible = false;

  let shook = false;
  return {
    elapsed: 0,
    duration: 0.78,
    blocking: true,
    impactRatio: 0.22,
    resolve,
    onImpact: () => {
      params.onImpact?.();
      if (!shook) {
        shook = true;
        ctx.lights.flash(target, 0xff5a1f, 30, 11, 0.42);
        ctx.shake(0.36, 0.34);
        sparks.points.visible = true;
      }
    },
    update: (dt, t) => {
      if (t < 0.22) {
        const dropT = Math.pow(t / 0.22, 2.2);
        const py = THREE.MathUtils.lerp(2.4, 0.65, dropT);
        for (const p of pistons) p.position.y = target.y + py;
        pistonMat.opacity = 0.95;
        coreMat.opacity = 0.95;
      } else {
        const post = (t - 0.22) / 0.78;
        const fade = Math.max(0, 1 - Math.pow(post, 1.35));
        for (const p of pistons) {
          p.position.y = target.y + 0.65 + easeOutCubic(post) * 0.3;
          p.scale.set(1.35 * (1 + post * 0.25), 1.55 * (1 - post * 0.45), 1.35 * (1 + post * 0.25));
        }
        pistonMat.opacity = fade * 0.8;
        coreMat.opacity = fade * 0.9;

        const crackGrow = easeOutExpo(Math.min(1, post * 3.2));
        crackMain.scale.z = crackLen * crackGrow;
        crackMain.position.z = crackLen * crackGrow * 0.45;
        crackHot.scale.z = crackLen * 0.92 * crackGrow;
        crackHot.position.z = crackLen * 0.92 * crackGrow * 0.45;
        crackMat.opacity = fade * 0.95;
        crackCoreMat.opacity = fade * 1.0;

        for (const b of branches) {
          b.scale.z = 0.65 * crackGrow;
        }

        const ringScale = 0.5 + easeOutQuart(post) * 4.4;
        ring.scale.setScalar(ringScale);
        ringMat.opacity = fade * 0.88;

        sparks.step(dt, 9.2, 1.6);
        sparks.material.opacity = fade;
      }
    },
    cleanup: () => {
      sparks.dispose(group);
      for (const m of mats) m.dispose();
      ctx.root.remove(group);
    },
  };
}

// ============================================================================
// 2. SEISMIC STOMP (Vexx "Bulldozer" Gore)
// Doppia onda d'urto circolare concentrica a 360° con detriti energetici sollevati
// ============================================================================
function createSeismicStompVfx(
  ctx: SignatureVfxContext,
  params: SignatureAbilityVfxParams,
  resolve: () => void,
): ActiveEffect {
  const group = new THREE.Group();
  ctx.root.add(group);
  const mats: THREE.Material[] = [];
  const center = params.from.clone();

  const innerRingMat = createAdditiveMat(0xffaa33, 0.95);
  const outerRingMat = createAdditiveMat(0xff3d2e, 0.9);
  const domeMat = createAdditiveMat(0xff6b35, 0.35);
  mats.push(innerRingMat, outerRingMat, domeMat);

  const innerRing = new THREE.Mesh(ctx.geo.ringGeo, innerRingMat);
  innerRing.position.set(center.x, center.y + 0.08, center.z);
  group.add(innerRing);

  const outerRing = new THREE.Mesh(ctx.geo.ringGeo, outerRingMat);
  outerRing.position.set(center.x, center.y + 0.12, center.z);
  group.add(outerRing);

  const dome = new THREE.Mesh(ctx.geo.domeGeo, domeMat);
  dome.position.set(center.x, center.y + 0.02, center.z);
  group.add(dome);

  // Detriti energetici 3D (icosaedri) sollevati attorno a 360°
  const debrisMat = createAdditiveMat(0xff944d, 0.95);
  mats.push(debrisMat);
  const debris: Array<{
    mesh: THREE.Mesh;
    vel: THREE.Vector3;
    rot: THREE.Vector3;
  }> = [];
  const debrisCount = 14;
  for (let i = 0; i < debrisCount; i++) {
    const ang = (i / debrisCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.28;
    const rad = 0.55 + Math.random() * 0.65;
    const m = new THREE.Mesh(ctx.geo.icosaGeo, debrisMat);
    m.position.set(center.x + Math.cos(ang) * rad, center.y + 0.1, center.z + Math.sin(ang) * rad);
    m.scale.setScalar(0.55 + Math.random() * 0.65);
    group.add(m);
    debris.push({
      mesh: m,
      vel: new THREE.Vector3(
        Math.cos(ang) * (1.2 + Math.random() * 1.4),
        3.2 + Math.random() * 2.4,
        Math.sin(ang) * (1.2 + Math.random() * 1.4),
      ),
      rot: new THREE.Vector3(
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 9,
      ),
    });
  }

  const dust = createAdditivePointsCloud(
    group,
    ctx.geo.glowTexture,
    40,
    0xffb347,
    0.26,
    center.clone().add(new THREE.Vector3(0, 0.15, 0)),
    (i, pos, vel) => {
      const ang = (i / 40) * Math.PI * 2;
      pos[0] = Math.cos(ang) * 0.35;
      pos[1] = 0.05;
      pos[2] = Math.sin(ang) * 0.35;
      const spd = 2.6 + Math.random() * 2.2;
      vel[0] = Math.cos(ang) * spd;
      vel[1] = 1.6 + Math.random() * 2.2;
      vel[2] = Math.sin(ang) * spd;
    },
  );

  ctx.lights.flash(center, 0xff6b2b, 32, 12, 0.48);
  ctx.shake(0.38, 0.36);

  return {
    elapsed: 0,
    duration: 0.72,
    blocking: true,
    impactRatio: 0.15,
    onImpact: params.onImpact,
    resolve,
    update: (dt, t) => {
      const fade = 1 - Math.pow(t, 1.3);
      const r1 = 0.5 + easeOutQuart(t) * 5.8;
      innerRing.scale.setScalar(r1);
      innerRingMat.opacity = fade * 0.95;

      const t2 = Math.max(0, (t - 0.16) / 0.84);
      const r2 = 0.4 + easeOutCubic(t2) * 7.1;
      outerRing.scale.setScalar(r2);
      outerRingMat.opacity = (1 - t2) * 0.92;

      dome.scale.setScalar(0.5 + easeOutExpo(t) * 3.8);
      domeMat.opacity = Math.max(0, (1 - t * 1.45) * 0.38);

      for (const d of debris) {
        d.vel.y -= 9.5 * dt;
        d.mesh.position.addScaledVector(d.vel, dt);
        d.mesh.rotation.x += d.rot.x * dt;
        d.mesh.rotation.y += d.rot.y * dt;
        d.mesh.rotation.z += d.rot.z * dt;
        d.mesh.scale.multiplyScalar(Math.max(0.92, 1 - dt * 0.6));
      }
      debrisMat.opacity = fade;

      dust.step(dt, 4.5, 1.8);
      dust.material.opacity = fade * 0.9;
    },
    cleanup: () => {
      dust.dispose(group);
      for (const m of mats) m.dispose();
      ctx.root.remove(group);
    },
  };
}

// ============================================================================
// 3. BLINK-SKATE (Kaelen "Volt" Syr)
// Dissoluzione glitch voxel ciano/magenta alla partenza + ricomposizione lampo
// ============================================================================
function createBlinkSkateVfx(
  ctx: SignatureVfxContext,
  params: SignatureAbilityVfxParams,
  resolve: () => void,
): ActiveEffect {
  const group = new THREE.Group();
  ctx.root.add(group);
  const mats: THREE.Material[] = [];

  const from = params.from.clone();
  const to = (params.landingPos ?? params.to).clone();

  const cyanMat = createAdditiveMat(0x00f0ff, 0.95);
  const magMat = createAdditiveMat(0xff2bd6, 0.95);
  const flashMat = createAdditiveMat(0xffffff, 0);
  const streakMat = createAdditiveMat(0x00f0ff, 0.85);
  mats.push(cyanMat, magMat, flashMat, streakMat);

  interface VoxelItem {
    mesh: THREE.Mesh;
    startOffset: THREE.Vector3;
    scatterOffset: THREE.Vector3;
  }

  const outVoxels: VoxelItem[] = [];
  const inVoxels: VoxelItem[] = [];

  for (let i = 0; i < 18; i++) {
    const m = i % 2 === 0 ? cyanMat : magMat;
    const base = new THREE.Vector3(
      (Math.random() - 0.5) * 0.52,
      0.15 + Math.random() * 0.95,
      (Math.random() - 0.5) * 0.52,
    );
    const scatter = new THREE.Vector3(
      (Math.random() - 0.5) * 1.1,
      0.2 + Math.random() * 0.9,
      (Math.random() - 0.5) * 1.1,
    );
    const outMesh = new THREE.Mesh(ctx.geo.voxelGeo, m);
    outMesh.position.copy(from).add(base);
    group.add(outMesh);
    outVoxels.push({ mesh: outMesh, startOffset: base, scatterOffset: scatter });

    const inMesh = new THREE.Mesh(ctx.geo.voxelGeo, m);
    inMesh.position.copy(to).add(base).add(scatter);
    inMesh.visible = false;
    group.add(inMesh);
    inVoxels.push({ mesh: inMesh, startOffset: base, scatterOffset: scatter });
  }

  // Scia olografica di collegamento
  const dir = new THREE.Vector3().subVectors(to, from);
  const dist = Math.max(0.2, dir.length());
  const streak = new THREE.Mesh(ctx.geo.unitCylinderGeo, streakMat);
  streak.position.lerpVectors(from, to, 0.5);
  streak.position.y += 0.55;
  streak.scale.set(0.32, dist, 0.32);
  streak.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  group.add(streak);

  const arriveRing = new THREE.Mesh(ctx.geo.hexRingGeo, cyanMat);
  arriveRing.position.set(to.x, to.y + 0.08, to.z);
  arriveRing.visible = false;
  group.add(arriveRing);

  const arriveFlash = new THREE.Mesh(ctx.geo.sphereGeo, flashMat);
  arriveFlash.position.set(to.x, to.y + 0.58, to.z);
  arriveFlash.visible = false;
  group.add(arriveFlash);

  const arrivePoints = createAdditivePointsCloud(
    group,
    ctx.geo.glowTexture,
    24,
    0x00f0ff,
    0.2,
    to.clone().add(new THREE.Vector3(0, 0.55, 0)),
    (_i, pos, vel) => {
      const a = Math.random() * Math.PI * 2;
      pos[0] = Math.cos(a) * 0.15;
      pos[1] = (Math.random() - 0.5) * 0.5;
      pos[2] = Math.sin(a) * 0.15;
      vel[0] = Math.cos(a) * (1.8 + Math.random() * 1.8);
      vel[1] = (Math.random() - 0.2) * 2.2;
      vel[2] = Math.sin(a) * (1.8 + Math.random() * 1.8);
    },
  );
  arrivePoints.points.visible = false;

  ctx.lights.flash(from, 0xff2bd6, 18, 7, 0.26);
  let arrivalFlashed = false;

  return {
    elapsed: 0,
    duration: 0.56,
    blocking: true,
    impactRatio: 0.45,
    onImpact: () => {
      params.onImpact?.();
      if (!arrivalFlashed) {
        arrivalFlashed = true;
        ctx.lights.flash(to, 0x00f0ff, 26, 9, 0.34);
        arrivePoints.points.visible = true;
      }
    },
    resolve,
    update: (dt, t) => {
      // Dissoluzione partenza
      const outT = Math.min(1, t / 0.5);
      const glitchJit = Math.sin(t * 90) * 0.08;
      for (const v of outVoxels) {
        v.mesh.position.copy(from).add(v.startOffset).addScaledVector(v.scatterOffset, easeOutCubic(outT));
        v.mesh.position.x += glitchJit;
        v.mesh.scale.setScalar(Math.max(0.05, 1 - outT * 0.85));
        v.mesh.rotation.y += dt * 7;
      }
      cyanMat.opacity = t < 0.72 ? 0.95 : (1 - (t - 0.72) / 0.28) * 0.95;
      magMat.opacity = t < 0.65 ? 0.9 : (1 - (t - 0.65) / 0.35) * 0.9;

      // Scia intermedia
      streakMat.opacity = Math.sin(Math.min(1, t / 0.62) * Math.PI) * 0.8;
      streak.scale.x = 0.45 * (1 - t * 0.75);
      streak.scale.z = streak.scale.x;

      // Ricomposizione arrivo
      if (t >= 0.28) {
        const inT = Math.min(1, (t - 0.28) / 0.55);
        const eased = easeOutQuart(inT);
        for (const v of inVoxels) {
          v.mesh.visible = true;
          v.mesh.position
            .copy(to)
            .add(v.startOffset)
            .addScaledVector(v.scatterOffset, 1 - eased);
          v.mesh.scale.setScalar(Math.max(0.05, 1 - Math.max(0, inT - 0.65) * 2.5));
        }

        arriveRing.visible = true;
        arriveRing.scale.setScalar(0.5 + eased * 3.1);
        arriveRing.rotation.y = t * 4;

        arriveFlash.visible = true;
        arriveFlash.scale.setScalar(0.6 + easeOutExpo(inT) * 2.4);
        flashMat.opacity = Math.max(0, (1 - inT * 1.4) * 0.85);

        arrivePoints.step(dt, 0.5, 2.5);
        arrivePoints.material.opacity = Math.max(0, 1 - inT * 1.1);
      }
    },
    cleanup: () => {
      arrivePoints.dispose(group);
      for (const m of mats) m.dispose();
      ctx.root.remove(group);
    },
  };
}

// ============================================================================
// 4. MIRAGE DECOY (Lyra "Glitch" Vane)
// Distorsione ottica attorno all'atleta + materializzazione clone wireframe con scanlines
// ============================================================================
function createMirageDecoyVfx(
  ctx: SignatureVfxContext,
  params: SignatureAbilityVfxParams,
  resolve: () => void,
): ActiveEffect {
  const group = new THREE.Group();
  ctx.root.add(group);
  const mats: THREE.Material[] = [];

  const pos = params.from.clone();

  // Sfera di distorsione ottica
  const rippleMat = createAdditiveMat(0x00f0ff, 0.45, { wireframe: true });
  const scanMat = createAdditiveMat(0x90f7ff, 0.72, { map: ctx.geo.scanlineTexture });
  const cloneWireMat = createAdditiveMat(0xff3de5, 0.9, { wireframe: true });
  const ringMat = createAdditiveMat(0x00f0ff, 0.9);
  mats.push(rippleMat, scanMat, cloneWireMat, ringMat);

  const distortionSphere = new THREE.Mesh(ctx.geo.hexShieldGeo, rippleMat);
  distortionSphere.position.set(pos.x, pos.y + 0.62, pos.z);
  group.add(distortionSphere);

  const scanCylinder = new THREE.Mesh(ctx.geo.cylinderGeo, scanMat);
  scanCylinder.position.set(pos.x, pos.y + 0.65, pos.z);
  scanCylinder.scale.set(1.08, 1.35, 1.08);
  group.add(scanCylinder);

  // Clone olografico wireframe scintillante in materializzazione
  const cloneGroup = new THREE.Group();
  cloneGroup.position.set(pos.x, pos.y, pos.z);
  group.add(cloneGroup);

  const cloneBody = new THREE.Mesh(ctx.geo.unitCylinderGeo, cloneWireMat);
  cloneBody.position.y = 0.48;
  cloneBody.scale.set(1.45, 0.72, 1.45);
  cloneGroup.add(cloneBody);

  const cloneHead = new THREE.Mesh(ctx.geo.icosaGeo, cloneWireMat);
  cloneHead.position.y = 0.98;
  cloneHead.scale.setScalar(1.2);
  cloneGroup.add(cloneHead);

  const baseHex = new THREE.Mesh(ctx.geo.hexRingGeo, ringMat);
  baseHex.position.set(pos.x, pos.y + 0.06, pos.z);
  group.add(baseHex);

  const scanParticles = createAdditivePointsCloud(
    group,
    ctx.geo.glowTexture,
    26,
    0x78f6ff,
    0.15,
    pos.clone().add(new THREE.Vector3(0, 0.1, 0)),
    (i, p, v) => {
      const a = (i / 26) * Math.PI * 2;
      p[0] = Math.cos(a) * 0.44;
      p[1] = Math.random() * 0.85;
      p[2] = Math.sin(a) * 0.44;
      v[0] = 0;
      v[1] = 0.9 + Math.random() * 1.1;
      v[2] = 0;
    },
  );

  ctx.lights.flash(pos, 0x00f0ff, 22, 8, 0.45);

  return {
    elapsed: 0,
    duration: 0.72,
    blocking: false,
    impactRatio: 0.35,
    onImpact: params.onImpact,
    resolve,
    update: (dt, t) => {
      const fade = 1 - Math.pow(t, 1.45);
      const pulse = Math.sin(t * 26) * 0.08;
      distortionSphere.scale.setScalar(0.6 + easeOutCubic(t) * 2.1 + pulse);
      distortionSphere.rotation.y += dt * 3.8;
      rippleMat.opacity = fade * 0.55;

      // Scorrimento scanline verticale
      ctx.geo.scanlineTexture.offset.y = -t * 3.5;
      scanCylinder.position.y = pos.y + 0.15 + easeInOutQuad(t) * 1.0;
      scanMat.opacity = Math.sin(t * Math.PI) * 0.8;

      cloneGroup.rotation.y = t * 6.2;
      cloneGroup.position.x = pos.x + Math.sin(t * 48) * 0.04 * fade;
      cloneWireMat.opacity = fade * (0.65 + Math.sin(t * 38) * 0.25);

      baseHex.scale.setScalar(0.6 + easeOutQuart(t) * 2.6);
      ringMat.opacity = fade * 0.85;

      scanParticles.step(dt, 0, 0.5, pos, 4.5);
      scanParticles.material.opacity = fade * 0.9;
    },
    cleanup: () => {
      scanParticles.dispose(group);
      for (const m of mats) m.dispose();
      ctx.root.remove(group);
    },
  };
}

// ============================================================================
// 5. TECTONIC HOLO-BLOCK (Nyx-09 "Loom" Vance)
// Matrice laser esagonale che scansiona la casella dal basso verso l'alto
// ============================================================================
function createTectonicHoloBlockVfx(
  ctx: SignatureVfxContext,
  params: SignatureAbilityVfxParams,
  resolve: () => void,
): ActiveEffect {
  const group = new THREE.Group();
  ctx.root.add(group);
  const mats: THREE.Material[] = [];

  const target = params.to.clone();
  const isBarrier = params.tectonicMode === 'BARRIER';
  const color = isBarrier ? 0xb84dff : params.tectonicMode === 'LOWER' ? 0x00d9ff : 0xd06bff;

  const laserMat = createAdditiveMat(color, 0.92);
  const wireBoxMat = createAdditiveMat(0xe5b8ff, 0.72, { wireframe: true });
  const discMat = createAdditiveMat(color, 0.36);
  mats.push(laserMat, wireBoxMat, discMat);

  // Raggio di connessione dal Weaver alla casella
  const beamArc = createElectricArcLine(
    group,
    params.from.clone().add(new THREE.Vector3(0, 0.75, 0)),
    target.clone().add(new THREE.Vector3(0, 0.35, 0)),
    color,
    8,
    0.08,
  );

  // Tre anelli esagonali laser che scansionano dal basso verso l'alto
  const scanRings: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const r = new THREE.Mesh(ctx.geo.hexRingGeo, laserMat);
    r.position.set(target.x, target.y - 0.1 + i * 0.25, target.z);
    r.scale.setScalar(1.42);
    group.add(r);
    scanRings.push(r);
  }

  const holoDisc = new THREE.Mesh(ctx.geo.hexDiscGeo, discMat);
  holoDisc.position.set(target.x, target.y + 0.05, target.z);
  holoDisc.scale.setScalar(1.32);
  group.add(holoDisc);

  const boxHeight = isBarrier ? 1.55 : 0.75;
  const hardLightBox = new THREE.Mesh(ctx.geo.voxelGeo, wireBoxMat);
  hardLightBox.position.set(target.x, target.y + boxHeight * 0.5, target.z);
  hardLightBox.scale.set(9.2, boxHeight * 9, 9.2);
  group.add(hardLightBox);

  const particles = createAdditivePointsCloud(
    group,
    ctx.geo.glowTexture,
    30,
    0xd799ff,
    0.16,
    target.clone(),
    (i, p, v) => {
      const a = (i / 30) * Math.PI * 2;
      const rad = 0.5 + (i % 3) * 0.08;
      p[0] = Math.cos(a) * rad;
      p[1] = 0.05;
      p[2] = Math.sin(a) * rad;
      v[0] = 0;
      v[1] = 1.4 + Math.random() * 1.4;
      v[2] = 0;
    },
  );

  ctx.lights.flash(target, color, 24, 9, 0.5);

  return {
    elapsed: 0,
    duration: 0.76,
    blocking: true,
    impactRatio: 0.55,
    onImpact: params.onImpact,
    resolve,
    update: (dt, t) => {
      const fade = 1 - Math.pow(t, 1.55);
      const scanDir = params.tectonicMode === 'LOWER' ? 1 - t : t;

      scanRings.forEach((r, idx) => {
        const localT = THREE.MathUtils.clamp((scanDir * 1.35) - idx * 0.16, 0, 1);
        r.position.y = target.y + 0.04 + easeInOutQuad(localT) * boxHeight;
        r.rotation.y = t * 2.2 * (idx % 2 === 0 ? 1 : -1);
      });

      holoDisc.position.y = target.y + 0.04 + easeInOutQuad(scanDir) * boxHeight;
      discMat.opacity = Math.sin(t * Math.PI) * 0.42;
      laserMat.opacity = fade * 0.95;

      const emerge = easeOutBackSafe(Math.min(1, t * 1.5));
      hardLightBox.scale.y = Math.max(0.2, boxHeight * 9 * emerge);
      hardLightBox.position.y = target.y + (boxHeight * emerge) * 0.5;
      wireBoxMat.opacity = fade * 0.75;

      beamArc.reseed(
        params.from.clone().add(new THREE.Vector3(0, 0.75, 0)),
        target.clone().add(new THREE.Vector3(0, 0.2 + easeInOutQuad(scanDir) * boxHeight * 0.6, 0)),
        0.06,
      );
      beamArc.material.opacity = fade * 0.78;

      particles.step(dt, -0.35, 0.4);
      particles.material.opacity = fade;
    },
    cleanup: () => {
      particles.dispose(group);
      group.remove(beamArc.line);
      beamArc.geometry.dispose();
      beamArc.material.dispose();
      for (const m of mats) m.dispose();
      ctx.root.remove(group);
    },
  };
}

function easeOutBackSafe(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(clamped - 1, 3) + c1 * Math.pow(clamped - 1, 2);
}

// ============================================================================
// 6. GRAVITY GRAPPLE (Bram "Anvil" Thorek)
// Raggio traente magnetico teso con anelli gravitazionali che collassano nel pull
// ============================================================================
function createGravityGrappleVfx(
  ctx: SignatureVfxContext,
  params: SignatureAbilityVfxParams,
  resolve: () => void,
): ActiveEffect {
  const group = new THREE.Group();
  ctx.root.add(group);
  const mats: THREE.Material[] = [];

  const from = params.from.clone().add(new THREE.Vector3(0, 0.55, 0));
  const to = params.to.clone().add(new THREE.Vector3(0, 0.55, 0));
  const beamVec = new THREE.Vector3().subVectors(to, from);
  const beamLen = Math.max(0.25, beamVec.length());
  const beamDir = beamVec.clone().normalize();
  const beamQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), beamDir);
  const ringQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), beamDir);

  const beamMat = createAdditiveMat(0xffb300, 0.85);
  const coreMat = createAdditiveMat(0xfff1a8, 0.95);
  const ringMat = createAdditiveMat(0xffa000, 0.95);
  mats.push(beamMat, coreMat, ringMat);

  const beam = new THREE.Mesh(ctx.geo.unitCylinderGeo, beamMat);
  beam.position.lerpVectors(from, to, 0.5);
  beam.quaternion.copy(beamQuat);
  beam.scale.set(0.6, beamLen, 0.6);
  group.add(beam);

  const beamCore = new THREE.Mesh(ctx.geo.unitCylinderGeo, coreMat);
  beamCore.position.lerpVectors(from, to, 0.5);
  beamCore.quaternion.copy(beamQuat);
  beamCore.scale.set(0.22, beamLen, 0.22);
  group.add(beamCore);

  // Anelli gravitazionali che scorrono dal bersaglio verso il Warden e collassano
  const rings: THREE.Mesh[] = [];
  const ringCount = 5;
  for (let i = 0; i < ringCount; i++) {
    const r = new THREE.Mesh(ctx.geo.torusGeo, ringMat);
    r.quaternion.copy(ringQuat);
    group.add(r);
    rings.push(r);
  }

  const arc = createElectricArcLine(group, from, to, 0xffe066, 12, 0.14);

  const clampFlash = createAdditivePointsCloud(
    group,
    ctx.geo.glowTexture,
    24,
    0xffca28,
    0.2,
    to,
    (_i, p, v) => {
      const a = Math.random() * Math.PI * 2;
      p[0] = Math.cos(a) * 0.6;
      p[1] = (Math.random() - 0.5) * 0.5;
      p[2] = Math.sin(a) * 0.6;
      v[0] = -p[0] * 2.2;
      v[1] = -p[1] * 1.4;
      v[2] = -p[2] * 2.2;
    },
  );

  ctx.lights.flash(to, 0xffb300, 22, 8.5, 0.35);

  return {
    elapsed: 0,
    duration: 0.66,
    blocking: true,
    impactRatio: 0.34,
    onImpact: () => {
      params.onImpact?.();
      ctx.lights.flash(from, 0xffaa00, 20, 8, 0.28);
      ctx.shake(0.18, 0.2);
    },
    resolve,
    update: (dt, t) => {
      const fade = 1 - Math.pow(t, 1.5);
      const shrink = t < 0.25 ? easeOutCubic(t / 0.25) : 1 - Math.max(0, t - 0.25) / 0.75 * 0.85;
      const curLen = Math.max(0.25, beamLen * (t < 0.25 ? 1 : 1 - (t - 0.25) * 0.62));
      const curEnd = from.clone().addScaledVector(beamDir, curLen);

      beam.position.lerpVectors(from, curEnd, 0.5);
      beam.scale.set(0.65 * Math.max(0.2, shrink), curLen, 0.65 * Math.max(0.2, shrink));
      beamCore.position.copy(beam.position);
      beamCore.scale.set(0.22, curLen, 0.22);

      beamMat.opacity = fade * 0.78;
      coreMat.opacity = fade * 0.95;
      ringMat.opacity = fade * 0.92;

      rings.forEach((r, idx) => {
        const phase = (t * 2.1 + idx / ringCount) % 1;
        // Gli anelli collassano dal bersaglio (1) verso il Warden (0)
        const along = 1 - phase;
        r.position.lerpVectors(from, curEnd, along);
        const s = 1.45 - phase * 0.95;
        r.scale.setScalar(Math.max(0.2, s));
      });

      arc.reseed(from, curEnd, 0.14 * fade);
      arc.material.opacity = fade * 0.9;

      clampFlash.step(dt, 0, 2.2);
      clampFlash.material.opacity = fade;
    },
    cleanup: () => {
      clampFlash.dispose(group);
      group.remove(arc.line);
      arc.geometry.dispose();
      arc.material.dispose();
      for (const m of mats) m.dispose();
      ctx.root.remove(group);
    },
  };
}

// ============================================================================
// 7. SKY-DIVE TACKLE (Freya "Apex" Wing)
// Scia postbruciatori in parabola aerea + cratere di luce e piume fotoniche
// ============================================================================
function createSkyDiveTackleVfx(
  ctx: SignatureVfxContext,
  params: SignatureAbilityVfxParams,
  resolve: () => void,
): ActiveEffect {
  const group = new THREE.Group();
  ctx.root.add(group);
  const mats: THREE.Material[] = [];

  const from = params.from.clone();
  const impactPos = params.to.clone();
  const arcPeak = 2.6;

  // Piume fotoniche (pre-allocate, visibili all'impatto)
  const featherMat = createAdditiveMat(0xff6ba8, 0);
  const featherWhiteMat = createAdditiveMat(0xfff0f6, 0);
  mats.push(featherMat, featherWhiteMat);

  const feathers: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3; spin: THREE.Vector3 }> = [];
  for (let i = 0; i < 16; i++) {
    const f = new THREE.Mesh(ctx.geo.featherGeo, i % 3 === 0 ? featherWhiteMat : featherMat);
    f.position.set(impactPos.x, impactPos.y + 0.28, impactPos.z);
    f.scale.setScalar(0.95 + Math.random() * 0.65);
    f.visible = false;
    group.add(f);
    const ang = (i / 16) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
    const spd = 2.4 + Math.random() * 2.8;
    feathers.push({
      mesh: f,
      vel: new THREE.Vector3(Math.cos(ang) * spd, 2.2 + Math.random() * 2.6, Math.sin(ang) * spd),
      spin: new THREE.Vector3((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10),
    });
  }

  // Scia postbruciatori lungo la parabola
  const trailMat = createAdditiveMat(0xff3d7f, 0.9);
  const craterMat = createAdditiveMat(0xffd0e5, 0);
  const ringMat = createAdditiveMat(0xff3d7f, 0);
  mats.push(trailMat, craterMat, ringMat);

  const trailNodes: THREE.Mesh[] = [];
  for (let i = 0; i < 10; i++) {
    const node = new THREE.Mesh(ctx.geo.sphereGeo, trailMat);
    node.scale.setScalar(0.32);
    node.visible = false;
    group.add(node);
    trailNodes.push(node);
  }

  const crater = new THREE.Mesh(ctx.geo.hexDiscGeo, craterMat);
  crater.position.set(impactPos.x, impactPos.y + 0.055, impactPos.z);
  group.add(crater);

  const shockRing = new THREE.Mesh(ctx.geo.ringGeo, ringMat);
  shockRing.position.set(impactPos.x, impactPos.y + 0.09, impactPos.z);
  group.add(shockRing);

  const diveBurst = createAdditivePointsCloud(
    group,
    ctx.geo.glowTexture,
    34,
    0xff4e91,
    0.24,
    impactPos.clone().add(new THREE.Vector3(0, 0.22, 0)),
    (_i, p, v) => {
      const a = Math.random() * Math.PI * 2;
      p[0] = Math.cos(a) * 0.15;
      p[1] = 0.05;
      p[2] = Math.sin(a) * 0.15;
      const spd = 2.8 + Math.random() * 3.5;
      v[0] = Math.cos(a) * spd;
      v[1] = 2.5 + Math.random() * 3.2;
      v[2] = Math.sin(a) * spd;
    },
  );
  diveBurst.points.visible = false;

  let impacted = false;
  return {
    elapsed: 0,
    duration: 0.82,
    blocking: true,
    impactRatio: 0.42,
    onImpact: () => {
      params.onImpact?.();
      if (!impacted) {
        impacted = true;
        ctx.lights.flash(impactPos, 0xff3d7f, 34, 12, 0.46);
        ctx.shake(0.34, 0.32);
        diveBurst.points.visible = true;
        for (const f of feathers) f.mesh.visible = true;
      }
    },
    resolve,
    update: (dt, t) => {
      // Scia postbruciatore aerea
      const trailHeadT = Math.min(1, t / 0.42);
      trailNodes.forEach((node, idx) => {
        const sampleT = trailHeadT - idx * 0.065;
        if (sampleT < 0 || sampleT > 1) {
          node.visible = false;
          return;
        }
        node.visible = true;
        node.position.lerpVectors(from, impactPos, sampleT);
        node.position.y += 0.45 + Math.sin(sampleT * Math.PI) * arcPeak;
        const lifeFade = Math.max(0, 1 - (t - sampleT * 0.42) * 2.2);
        node.scale.setScalar((0.2 + (1 - idx / trailNodes.length) * 0.34) * (0.4 + lifeFade * 0.6));
      });
      trailMat.opacity = t < 0.72 ? 0.85 : Math.max(0, (1 - (t - 0.72) / 0.28) * 0.85);

      if (t >= 0.42) {
        const post = (t - 0.42) / 0.58;
        const fade = 1 - Math.pow(post, 1.35);

        crater.scale.setScalar(0.8 + easeOutExpo(post) * 3.8);
        craterMat.opacity = fade * 0.7;

        shockRing.scale.setScalar(0.5 + easeOutQuart(post) * 5.2);
        ringMat.opacity = fade * 0.95;

        featherMat.opacity = fade;
        featherWhiteMat.opacity = fade;
        for (const f of feathers) {
          f.vel.y -= 4.2 * dt;
          f.vel.multiplyScalar(Math.max(0.92, 1 - dt * 1.4));
          f.mesh.position.addScaledVector(f.vel, dt);
          f.mesh.rotation.x += f.spin.x * dt;
          f.mesh.rotation.y += f.spin.y * dt;
          f.mesh.rotation.z += f.spin.z * dt;
        }

        diveBurst.step(dt, 6.2, 1.6);
        diveBurst.material.opacity = fade;
      }
    },
    cleanup: () => {
      diveBurst.dispose(group);
      for (const m of mats) m.dispose();
      ctx.root.remove(group);
    },
  };
}

// ============================================================================
// 8. PHOTON LANCE (Astrid "Nova" Kestrel)
// Proiettile-lancia solare ad alta velocità + scia dorata/neon rettilinea + burst radiale
// ============================================================================
function createPhotonLanceVfx(
  ctx: SignatureVfxContext,
  params: SignatureAbilityVfxParams,
  resolve: () => void,
): ActiveEffect {
  const group = new THREE.Group();
  ctx.root.add(group);
  const mats: THREE.Material[] = [];

  const from = params.from.clone().add(new THREE.Vector3(0, 0.72, 0));
  const to = params.to.clone().add(new THREE.Vector3(0, 0.65, 0));
  const dir = new THREE.Vector3().subVectors(to, from);
  const dist = Math.max(0.3, dir.length());
  dir.normalize();

  const goldMat = createAdditiveMat(0xffd54f, 0.98);
  const coreMat = createAdditiveMat(0xffffff, 1.0);
  const trailMat = createAdditiveMat(0xffa726, 0.85);
  const ringMat = createAdditiveMat(0xffe066, 0);
  mats.push(goldMat, coreMat, trailMat, ringMat);

  // Lancia solare
  const lance = new THREE.Mesh(ctx.geo.spearGeo, goldMat);
  lance.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
  lance.position.copy(from);
  group.add(lance);

  const lanceCore = new THREE.Mesh(ctx.geo.spearGeo, coreMat);
  lanceCore.scale.set(0.55, 0.55, 1.05);
  lance.add(lanceCore);

  // Scia rettilinea dorata lungo l'intera traiettoria
  const beam = new THREE.Mesh(ctx.geo.unitCylinderGeo, trailMat);
  beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  beam.position.copy(from);
  beam.scale.set(0.55, 0.05, 0.55);
  group.add(beam);

  const impactRing = new THREE.Mesh(ctx.geo.ringGeo, ringMat);
  impactRing.position.set(to.x, to.y - 0.56, to.z);
  group.add(impactRing);

  const flare = new THREE.Mesh(ctx.geo.sphereGeo, coreMat);
  flare.position.copy(to);
  flare.visible = false;
  group.add(flare);

  const solarSparks = createAdditivePointsCloud(
    group,
    ctx.geo.glowTexture,
    40,
    0xffd54f,
    0.22,
    to,
    (_i, p, v) => {
      const a = Math.random() * Math.PI * 2;
      const el = (Math.random() - 0.35) * Math.PI * 0.6;
      const spd = 3.0 + Math.random() * 3.8;
      p[0] = 0;
      p[1] = 0;
      p[2] = 0;
      v[0] = Math.cos(a) * Math.cos(el) * spd;
      v[1] = Math.sin(el) * spd + 0.8;
      v[2] = Math.sin(a) * Math.cos(el) * spd;
    },
  );
  solarSparks.points.visible = false;

  ctx.lights.flash(from, 0xffe066, 20, 7, 0.22);
  let impacted = false;

  return {
    elapsed: 0,
    duration: 0.68,
    blocking: true,
    impactRatio: 0.34,
    onImpact: () => {
      params.onImpact?.();
      if (!impacted) {
        impacted = true;
        flare.visible = true;
        solarSparks.points.visible = true;
        ctx.lights.flash(to, 0xffd54f, 34, 11.5, 0.38);
        ctx.shake(0.24, 0.24);
      }
    },
    resolve,
    update: (dt, t) => {
      if (t < 0.34) {
        const flight = easeOutCubic(t / 0.34);
        lance.position.lerpVectors(from, to, flight);
        const curLen = Math.max(0.1, dist * flight);
        beam.position.lerpVectors(from, lance.position, 0.5);
        beam.scale.set(0.62, curLen, 0.62);
      } else {
        lance.visible = false;
        const post = (t - 0.34) / 0.66;
        const fade = 1 - Math.pow(post, 1.35);

        beam.position.lerpVectors(from, to, 0.5);
        beam.scale.set(Math.max(0.05, 0.68 * fade), dist, Math.max(0.05, 0.68 * fade));
        trailMat.opacity = fade * 0.88;

        flare.scale.setScalar(0.7 + easeOutExpo(post) * 3.1);
        coreMat.opacity = Math.max(0, 1 - post * 1.9);

        impactRing.scale.setScalar(0.45 + easeOutQuart(post) * 4.8);
        ringMat.opacity = fade * 0.94;

        solarSparks.step(dt, 4.0, 2.2);
        solarSparks.material.opacity = fade;
      }
    },
    cleanup: () => {
      solarSparks.dispose(group);
      for (const m of mats) m.dispose();
      ctx.root.remove(group);
    },
  };
}

// ============================================================================
// 9. MAG-CANNON PASS (Zik "Spark" Ratchet)
// Anelli da railgun elettromagnetico che accelerano la bandiera con scia ionizzata
// ============================================================================
function createMagCannonPassVfx(
  ctx: SignatureVfxContext,
  params: SignatureAbilityVfxParams,
  resolve: () => void,
): ActiveEffect {
  const group = new THREE.Group();
  ctx.root.add(group);
  const mats: THREE.Material[] = [];

  const from = params.from.clone().add(new THREE.Vector3(0, 0.72, 0));
  const to = params.to.clone().add(new THREE.Vector3(0, 0.72, 0));
  const dir = new THREE.Vector3().subVectors(to, from);
  dir.y = 0;
  if (dir.lengthSq() < 1e-4) dir.set(1, 0, 0);
  dir.normalize();

  const railQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);

  const ionMat = createAdditiveMat(0x00ffa3, 0.95);
  const cyanMat = createAdditiveMat(0x00f0ff, 0.88);
  const coreMat = createAdditiveMat(0xffffff, 0.98);
  mats.push(ionMat, cyanMat, coreMat);

  // 4 anelli elettromagnetici da railgun che si aprono davanti al lanciatore
  const railRings: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const r = new THREE.Mesh(ctx.geo.thinTorusGeo, i % 2 === 0 ? ionMat : cyanMat);
    r.quaternion.copy(railQuat);
    r.position.copy(from).addScaledVector(dir, 0.45 + i * 0.42);
    group.add(r);
    railRings.push(r);
  }

  // Proiettile bandiera ionizzato
  const orb = new THREE.Mesh(ctx.geo.sphereGeo, coreMat);
  orb.scale.setScalar(0.45);
  group.add(orb);

  // Scia parabolica ionizzata (nodi luminosi)
  const trailNodes: THREE.Mesh[] = [];
  for (let i = 0; i < 12; i++) {
    const node = new THREE.Mesh(ctx.geo.sphereGeo, i % 2 === 0 ? ionMat : cyanMat);
    node.scale.setScalar(0.22);
    node.visible = false;
    group.add(node);
    trailNodes.push(node);
  }

  const catchRing = new THREE.Mesh(ctx.geo.ringGeo, ionMat);
  catchRing.position.set(to.x, params.to.y + 0.08, to.z);
  catchRing.visible = false;
  group.add(catchRing);

  const ionBurst = createAdditivePointsCloud(
    group,
    ctx.geo.glowTexture,
    30,
    0x00ffa3,
    0.18,
    to,
    (_i, p, v) => {
      const a = Math.random() * Math.PI * 2;
      p[0] = Math.cos(a) * 0.12;
      p[1] = 0;
      p[2] = Math.sin(a) * 0.12;
      const spd = 2.0 + Math.random() * 2.5;
      v[0] = Math.cos(a) * spd;
      v[1] = 1.2 + Math.random() * 2.2;
      v[2] = Math.sin(a) * spd;
    },
  );
  ionBurst.points.visible = false;

  ctx.lights.flash(from, 0x00ffa3, 24, 9, 0.3);

  return {
    elapsed: 0,
    duration: 0.68,
    blocking: true,
    impactRatio: 0.56,
    onImpact: () => {
      params.onImpact?.();
      catchRing.visible = true;
      ionBurst.points.visible = true;
      ctx.lights.flash(to, 0x00ffa3, 24, 9, 0.32);
    },
    resolve,
    update: (dt, t) => {
      const arcHeight = 1.15;
      const flightT = Math.min(1, t / 0.56);
      const easedFlight = easeInOutQuad(flightT);

      // Apertura sequenziale anelli railgun
      railRings.forEach((r, idx) => {
        const openT = THREE.MathUtils.clamp((t - idx * 0.05) / 0.42, 0, 1);
        r.scale.setScalar(0.6 + easeOutQuart(openT) * 1.45);
        r.rotation.z = t * 5 * (idx % 2 === 0 ? 1 : -1);
      });
      cyanMat.opacity = Math.max(0, 1 - t * 1.35);

      if (t < 0.56) {
        orb.visible = true;
        orb.position.lerpVectors(from, to, easedFlight);
        orb.position.y += Math.sin(easedFlight * Math.PI) * arcHeight;
      } else {
        orb.visible = false;
      }

      trailNodes.forEach((node, idx) => {
        const s = flightT - idx * 0.052;
        if (s < 0 || s > 1) {
          node.visible = false;
          return;
        }
        node.visible = true;
        const es = easeInOutQuad(s);
        node.position.lerpVectors(from, to, es);
        node.position.y += Math.sin(es * Math.PI) * arcHeight;
        node.scale.setScalar(0.28 * (1 - idx / trailNodes.length) * Math.max(0.25, 1 - (t - 0.5) * 1.6));
      });

      if (t >= 0.56) {
        const post = (t - 0.56) / 0.44;
        catchRing.scale.setScalar(0.5 + easeOutQuart(post) * 3.2);
        ionMat.opacity = Math.max(0, 1 - post * 1.25);
        ionBurst.step(dt, 3.0, 2.0);
        ionBurst.material.opacity = Math.max(0, 1 - post * 1.1);
      }
    },
    cleanup: () => {
      ionBurst.dispose(group);
      for (const m of mats) m.dispose();
      ctx.root.remove(group);
    },
  };
}

// ============================================================================
// 10. PHASE SWAP (Mox "Trickster" Sprocket)
// Doppio vortice spazio-temporale + arco elettrico istantaneo + bolla-scudo esagonale su alleato
// ============================================================================
function createPhaseSwapVfx(
  ctx: SignatureVfxContext,
  params: SignatureAbilityVfxParams,
  resolve: () => void,
): ActiveEffect {
  const group = new THREE.Group();
  ctx.root.add(group);
  const mats: THREE.Material[] = [];

  const posA = params.from.clone();
  const posB = params.to.clone();

  const vortexAMat = createAdditiveMat(0x00ffa3, 0.92);
  const vortexBMat = createAdditiveMat(0xb84dff, 0.92);
  const shieldMat = createAdditiveMat(0x00f0ff, 0, { wireframe: true });
  const shieldFillMat = createAdditiveMat(0x00f0ff, 0);
  mats.push(vortexAMat, vortexBMat, shieldMat, shieldFillMat);

  const buildVortex = (origin: THREE.Vector3, mat: THREE.MeshBasicMaterial): THREE.Group => {
    const v = new THREE.Group();
    v.position.set(origin.x, origin.y + 0.08, origin.z);
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(ctx.geo.hexRingGeo, mat);
      ring.position.y = i * 0.34;
      ring.scale.setScalar(1.25 + i * 0.25);
      v.add(ring);
    }
    group.add(v);
    return v;
  };

  const vortexA = buildVortex(posA, vortexAMat);
  const vortexB = buildVortex(posB, vortexBMat);

  const arc1 = createElectricArcLine(
    group,
    posA.clone().add(new THREE.Vector3(0, 0.65, 0)),
    posB.clone().add(new THREE.Vector3(0, 0.65, 0)),
    0x78fff0,
    14,
    0.26,
  );
  const arc2 = createElectricArcLine(
    group,
    posA.clone().add(new THREE.Vector3(0, 0.45, 0)),
    posB.clone().add(new THREE.Vector3(0, 0.85, 0)),
    0xd18cff,
    12,
    0.32,
  );

  // Bolla-scudo esagonale sull'alleato (che dopo lo swap si trova in posA!)
  const shieldPos = params.isAllyTarget ? posA : posB;
  const shieldWire = new THREE.Mesh(ctx.geo.hexShieldGeo, shieldMat);
  shieldWire.position.set(shieldPos.x, shieldPos.y + 0.6, shieldPos.z);
  shieldWire.visible = Boolean(params.isAllyTarget);
  group.add(shieldWire);

  const shieldFill = new THREE.Mesh(ctx.geo.hexShieldGeo, shieldFillMat);
  shieldFill.scale.setScalar(0.96);
  shieldWire.add(shieldFill);

  const swirlA = createAdditivePointsCloud(
    group,
    ctx.geo.glowTexture,
    22,
    0x00ffa3,
    0.16,
    posA.clone().add(new THREE.Vector3(0, 0.15, 0)),
    (i, p, v) => {
      const a = (i / 22) * Math.PI * 2;
      p[0] = Math.cos(a) * 0.55;
      p[1] = Math.random() * 0.8;
      p[2] = Math.sin(a) * 0.55;
      v[0] = 0;
      v[1] = 1.6;
      v[2] = 0;
    },
  );
  const swirlB = createAdditivePointsCloud(
    group,
    ctx.geo.glowTexture,
    22,
    0xb84dff,
    0.16,
    posB.clone().add(new THREE.Vector3(0, 0.15, 0)),
    (i, p, v) => {
      const a = (i / 22) * Math.PI * 2;
      p[0] = Math.cos(a) * 0.55;
      p[1] = Math.random() * 0.8;
      p[2] = Math.sin(a) * 0.55;
      v[0] = 0;
      v[1] = 1.6;
      v[2] = 0;
    },
  );

  ctx.lights.flash(posA, 0x00ffa3, 24, 9, 0.36);
  ctx.lights.flash(posB, 0xb84dff, 24, 9, 0.36);
  ctx.shake(0.14, 0.2);

  return {
    elapsed: 0,
    duration: 0.78,
    blocking: true,
    impactRatio: 0.35,
    onImpact: params.onImpact,
    resolve,
    update: (dt, t) => {
      const fade = 1 - Math.pow(t, 1.4);

      vortexA.rotation.y = t * 9.5;
      vortexB.rotation.y = -t * 9.5;
      const vScale = t < 0.35 ? 0.5 + easeOutCubic(t / 0.35) * 1.15 : 1.65 * (1 - (t - 0.35) * 0.9);
      vortexA.scale.setScalar(Math.max(0.1, vScale));
      vortexB.scale.setScalar(Math.max(0.1, vScale));
      vortexAMat.opacity = fade * 0.95;
      vortexBMat.opacity = fade * 0.95;

      const arcFade = Math.max(0, 1 - t * 1.8);
      arc1.reseed(
        posA.clone().add(new THREE.Vector3(0, 0.62, 0)),
        posB.clone().add(new THREE.Vector3(0, 0.62, 0)),
        0.24 * arcFade + 0.04,
      );
      arc2.reseed(
        posA.clone().add(new THREE.Vector3(0, 0.45, 0)),
        posB.clone().add(new THREE.Vector3(0, 0.85, 0)),
        0.3 * arcFade + 0.06,
      );
      arc1.material.opacity = arcFade;
      arc2.material.opacity = arcFade * 0.85;

      if (params.isAllyTarget && t >= 0.25) {
        const st = Math.min(1, (t - 0.25) / 0.75);
        const sPop = st < 0.25 ? easeOutBackSafe(st / 0.25) : 1.0 + st * 0.14;
        shieldWire.scale.setScalar(sPop * 1.18);
        shieldWire.rotation.y += dt * 1.6;
        const sf = st < 0.7 ? 1 : (1 - st) / 0.3;
        shieldMat.opacity = sf * 0.92;
        shieldFillMat.opacity = sf * 0.18;
      }

      swirlA.step(dt, -0.4, 0.6, posA, 7.5);
      swirlB.step(dt, -0.4, 0.6, posB, -7.5);
      swirlA.material.opacity = fade;
      swirlB.material.opacity = fade;
    },
    cleanup: () => {
      swirlA.dispose(group);
      swirlB.dispose(group);
      group.remove(arc1.line);
      group.remove(arc2.line);
      arc1.geometry.dispose();
      arc1.material.dispose();
      arc2.geometry.dispose();
      arc2.material.dispose();
      for (const m of mats) m.dispose();
      ctx.root.remove(group);
    },
  };
}
