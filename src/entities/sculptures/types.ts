import * as THREE from 'three';
import { ARENA_COLORS } from '../../board';
import type { TeamId } from '../../types/game';

export interface RigPose {
  pelvisY: number;
  pelvisRotX: number;
  torsoRotX: number;
  torsoRotY: number;
  headRotX: number;
  leftArmRotX: number;
  leftArmRotZ: number;
  rightArmRotX: number;
  rightArmRotZ: number;
  leftLegRotX: number;
  rightLegRotX: number;
}

export interface ArticulatedRig {
  pelvis: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  dorsalRig: THREE.Group;
  weaponOrRig: THREE.Group;
  basePose: RigPose;
  teamNeonMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
  ambientUpdaters: Array<(elapsed: number, isMoving: boolean) => void>;
}

export interface AthleteMaterialSet {
  titanium: THREE.MeshStandardMaterial;
  polymer: THREE.MeshStandardMaterial;
  secondary: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  teamNeon: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  holoGlow: THREE.MeshStandardMaterial;
}

export interface MaterialPaletteSpec {
  titaniumHex?: number;
  polymerHex?: number;
  secondaryHex: number;
  secondaryMetalness?: number;
  secondaryRoughness?: number;
  accentHex: number;
}

export interface SkeletonProportions {
  pelvisY: number;
  hipSpread: number;
  legRadius: number;
  legLength: number;
  torsoHeight: number;
  torsoRadius: number;
  shoulderWidth: number;
  shoulderY: number;
  armRadius: number;
  armLength: number;
  headY: number;
  pelvisRotX?: number;
  torsoRotX?: number;
  leftArmRotX?: number;
  leftArmRotZ?: number;
  rightArmRotX?: number;
  rightArmRotZ?: number;
}

export function getTeamPalette(team: TeamId): {
  neon: number;
  enemyNeon: number;
  titaniumTint: number;
} {
  if (team === 'PLAYER') {
    return {
      neon: ARENA_COLORS.playerNeon,
      enemyNeon: ARENA_COLORS.aiNeon,
      titaniumTint: 0x9eb6d4,
    };
  }
  return {
    neon: ARENA_COLORS.aiNeon,
    enemyNeon: ARENA_COLORS.playerNeon,
    titaniumTint: 0xa29eb8,
  };
}

export function createAthleteMaterials(
  team: TeamId,
  spec: MaterialPaletteSpec,
  mats: THREE.Material[],
): AthleteMaterialSet {
  const teamPal = getTeamPalette(team);

  const titanium = new THREE.MeshStandardMaterial({
    color: spec.titaniumHex ?? teamPal.titaniumTint,
    metalness: 0.72,
    roughness: 0.28,
  });

  const polymer = new THREE.MeshStandardMaterial({
    color: spec.polymerHex ?? 0x2a3548,
    metalness: 0.18,
    roughness: 0.74,
  });

  const secondary = new THREE.MeshStandardMaterial({
    color: spec.secondaryHex,
    metalness: spec.secondaryMetalness ?? 0.78,
    roughness: spec.secondaryRoughness ?? 0.24,
  });

  const chrome = new THREE.MeshStandardMaterial({
    color: 0xdce7f5,
    metalness: 0.92,
    roughness: 0.14,
  });

  const teamNeon = new THREE.MeshStandardMaterial({
    color: teamPal.neon,
    emissive: teamPal.neon,
    emissiveIntensity: 1.85,
    metalness: 0.25,
    roughness: 0.2,
  });

  const accent = new THREE.MeshStandardMaterial({
    color: spec.accentHex,
    emissive: spec.accentHex,
    emissiveIntensity: 1.35,
    metalness: 0.32,
    roughness: 0.24,
  });

  const holoGlow = new THREE.MeshStandardMaterial({
    color: spec.accentHex,
    emissive: spec.accentHex,
    emissiveIntensity: 1.45,
    transparent: true,
    opacity: 0.72,
    roughness: 0.15,
    side: THREE.DoubleSide,
  });

  mats.push(titanium, polymer, secondary, chrome, teamNeon, accent, holoGlow);
  return { titanium, polymer, secondary, chrome, teamNeon, accent, holoGlow };
}

export function trackGeo<T extends THREE.BufferGeometry>(
  geo: T,
  geoms: THREE.BufferGeometry[],
): T {
  geoms.push(geo);
  return geo;
}

/** Crea una piastra corazzata smussata tramite ExtrudeGeometry centrata su Z. */
export function createBeveledPlate(
  points: ReadonlyArray<readonly [number, number]>,
  depth: number,
  bevelSize = 0.014,
  bevelThickness = 0.014,
  geoms: THREE.BufferGeometry[],
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const first = points[0]!;
  shape.moveTo(first[0], first[1]);
  for (let i = 1; i < points.length; i++) {
    const pt = points[i]!;
    shape.lineTo(pt[0], pt[1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize,
    bevelThickness,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return trackGeo(geo, geoms);
}

/** Crea una geometria di rivoluzione smussata tramite LatheGeometry. */
export function createLathePart(
  profile: ReadonlyArray<readonly [number, number]>,
  segments: number,
  geoms: THREE.BufferGeometry[],
): THREE.LatheGeometry {
  const vecs = profile.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(vecs, segments);
  geo.computeVertexNormals();
  return trackGeo(geo, geoms);
}

/** Crea un cavo neurale o fascio tubolare tramite TubeGeometry. */
export function createTubePart(
  points: THREE.Vector3[],
  radius: number,
  tubularSegments: number,
  radialSegments: number,
  geoms: THREE.BufferGeometry[],
): THREE.TubeGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const geo = new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false);
  return trackGeo(geo, geoms);
}

/**
 * Costruisce lo scheletro articolato gerarchico completo:
 * pelvis -> torso -> (head, leftArm, rightArm, dorsalRig) + leftLeg / rightLeg.
 */
export function createArticulatedSkeleton(
  props: SkeletonProportions,
  mats: AthleteMaterialSet,
  geoms: THREE.BufferGeometry[],
): ArticulatedRig {
  const pelvis = new THREE.Group();
  pelvis.position.set(0, props.pelvisY, 0);
  pelvis.rotation.x = props.pelvisRotX ?? 0;

  // Cintura/bacino tattico
  const pelvisGeo = trackGeo(
    new THREE.CapsuleGeometry(props.torsoRadius * 0.86, props.torsoRadius * 0.35, 6, 12),
    geoms,
  );
  const pelvisMesh = new THREE.Mesh(pelvisGeo, mats.polymer);
  pelvisMesh.rotation.z = Math.PI / 2;
  pelvis.add(pelvisMesh);

  // Gambe articolate figlie del bacino (pivot all'anca)
  const thighLen = props.legLength * 0.46;
  const shinLen = props.legLength * 0.46;
  const thighGeo = trackGeo(
    new THREE.CapsuleGeometry(props.legRadius, thighLen, 6, 10),
    geoms,
  );
  const shinGeo = trackGeo(
    new THREE.CapsuleGeometry(props.legRadius * 0.92, shinLen, 6, 10),
    geoms,
  );
  const kneeGeo = trackGeo(new THREE.SphereGeometry(props.legRadius * 1.05, 10, 8), geoms);
  const bootGeo = createBeveledPlate(
    [
      [-props.legRadius * 1.1, -0.03],
      [props.legRadius * 1.1, -0.03],
      [props.legRadius * 0.95, 0.04],
      [-props.legRadius * 0.95, 0.04],
    ],
    props.legRadius * 2.5,
    0.01,
    0.01,
    geoms,
  );

  const buildLeg = (side: -1 | 1): THREE.Group => {
    const leg = new THREE.Group();
    leg.position.set(side * props.hipSpread, -0.02, 0);

    const thigh = new THREE.Mesh(thighGeo, mats.polymer);
    thigh.position.y = -thighLen * 0.52;
    leg.add(thigh);

    const knee = new THREE.Mesh(kneeGeo, mats.titanium);
    knee.position.set(0, -thighLen * 1.04, 0.015);
    leg.add(knee);

    const shin = new THREE.Mesh(shinGeo, mats.titanium);
    shin.position.y = -thighLen - shinLen * 0.58;
    leg.add(shin);

    const boot = new THREE.Mesh(bootGeo, mats.polymer);
    boot.position.set(0, -props.legLength + 0.035, 0.04);
    leg.add(boot);

    return leg;
  };

  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);
  pelvis.add(leftLeg, rightLeg);

  // Torso articolato
  const torso = new THREE.Group();
  torso.position.set(0, 0.04, 0);
  torso.rotation.x = props.torsoRotX ?? 0;
  pelvis.add(torso);

  const coreBodyGeo = trackGeo(
    new THREE.CapsuleGeometry(props.torsoRadius, props.torsoHeight * 0.55, 8, 12),
    geoms,
  );
  const coreBody = new THREE.Mesh(coreBodyGeo, mats.polymer);
  coreBody.position.y = props.torsoHeight * 0.52;
  torso.add(coreBody);

  // Testa (pivot al collo)
  const head = new THREE.Group();
  head.position.set(0, props.headY, 0.015);
  torso.add(head);

  const neckGeo = trackGeo(
    new THREE.CylinderGeometry(props.torsoRadius * 0.34, props.torsoRadius * 0.4, 0.08, 10),
    geoms,
  );
  const neck = new THREE.Mesh(neckGeo, mats.polymer);
  neck.position.y = -0.03;
  head.add(neck);

  // Braccia articolate (pivot alle spalle)
  const upperArmLen = props.armLength * 0.46;
  const foreArmLen = props.armLength * 0.46;
  const upperArmGeo = trackGeo(
    new THREE.CapsuleGeometry(props.armRadius, upperArmLen, 6, 10),
    geoms,
  );
  const foreArmGeo = trackGeo(
    new THREE.CapsuleGeometry(props.armRadius * 0.94, foreArmLen, 6, 10),
    geoms,
  );
  const elbowGeo = trackGeo(new THREE.SphereGeometry(props.armRadius * 1.08, 10, 8), geoms);

  const buildArm = (side: -1 | 1): THREE.Group => {
    const arm = new THREE.Group();
    arm.position.set(side * props.shoulderWidth, props.shoulderY, 0);

    const shoulderJoint = new THREE.Mesh(elbowGeo, mats.chrome);
    arm.add(shoulderJoint);

    const upper = new THREE.Mesh(upperArmGeo, mats.polymer);
    upper.position.y = -upperArmLen * 0.56;
    arm.add(upper);

    const elbow = new THREE.Mesh(elbowGeo, mats.titanium);
    elbow.position.y = -upperArmLen * 1.08;
    arm.add(elbow);

    const forearm = new THREE.Mesh(foreArmGeo, mats.titanium);
    forearm.position.set(0, -upperArmLen - foreArmLen * 0.58, 0.02);
    forearm.rotation.x = -0.18;
    arm.add(forearm);

    return arm;
  };

  const leftArm = buildArm(-1);
  leftArm.rotation.x = props.leftArmRotX ?? -0.15;
  leftArm.rotation.z = props.leftArmRotZ ?? -0.12;

  const rightArm = buildArm(1);
  rightArm.rotation.x = props.rightArmRotX ?? -0.22;
  rightArm.rotation.z = props.rightArmRotZ ?? 0.12;

  torso.add(leftArm, rightArm);

  const dorsalRig = new THREE.Group();
  dorsalRig.position.set(0, props.shoulderY * 0.88, -props.torsoRadius * 0.9);
  torso.add(dorsalRig);

  const weaponOrRig = new THREE.Group();
  rightArm.add(weaponOrRig);

  const basePose: RigPose = {
    pelvisY: props.pelvisY,
    pelvisRotX: props.pelvisRotX ?? 0,
    torsoRotX: props.torsoRotX ?? 0,
    torsoRotY: 0,
    headRotX: 0,
    leftArmRotX: leftArm.rotation.x,
    leftArmRotZ: leftArm.rotation.z,
    rightArmRotX: rightArm.rotation.x,
    rightArmRotZ: rightArm.rotation.z,
    leftLegRotX: 0,
    rightLegRotX: 0,
  };

  return {
    pelvis,
    torso,
    head,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    dorsalRig,
    weaponOrRig,
    basePose,
    teamNeonMat: mats.teamNeon,
    accentMat: mats.accent,
    ambientUpdaters: [],
  };
}

export function enableRigShadows(root: THREE.Object3D): void {
  root.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}
