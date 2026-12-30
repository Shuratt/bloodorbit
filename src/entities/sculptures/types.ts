import * as THREE from 'three';
import { ARENA_COLORS } from '../../board';
import type { TeamId } from '../../types/game';
import { getProceduralTextures } from '../ProceduralTextures';

export interface RigPose {
  pelvisY: number;
  pelvisRotX: number;
  pelvisRotY: number;
  torsoRotX: number;
  torsoRotY: number;
  torsoRotZ: number;
  headRotX: number;
  headRotY: number;
  leftArmRotX: number;
  leftArmRotZ: number;
  rightArmRotX: number;
  rightArmRotZ: number;
  leftElbowRotX: number;
  rightElbowRotX: number;
  leftLegRotX: number;
  leftLegRotZ: number;
  rightLegRotX: number;
  rightLegRotZ: number;
  leftKneeRotX: number;
  rightKneeRotX: number;
}

export interface ArticulatedRig {
  pelvis: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftElbow: THREE.Group;
  rightElbow: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
  dorsalRig: THREE.Group;
  weaponOrRig: THREE.Group;
  basePose: RigPose;
  teamNeonMat: THREE.MeshPhysicalMaterial;
  accentMat: THREE.MeshPhysicalMaterial;
  visorMat: THREE.MeshPhysicalMaterial;
  bladeMat: THREE.MeshPhysicalMaterial;
  ambientUpdaters: Array<(elapsed: number, isMoving: boolean) => void>;
}

export interface AthleteMaterialSet {
  titanium: THREE.MeshPhysicalMaterial;
  polymer: THREE.MeshPhysicalMaterial;
  secondary: THREE.MeshPhysicalMaterial;
  chrome: THREE.MeshPhysicalMaterial;
  fabric: THREE.MeshPhysicalMaterial;
  teamNeon: THREE.MeshPhysicalMaterial;
  accent: THREE.MeshPhysicalMaterial;
  visor: THREE.MeshPhysicalMaterial;
  blade: THREE.MeshPhysicalMaterial;
  holoGlow: THREE.MeshPhysicalMaterial;
}

export interface MaterialPaletteSpec {
  titaniumHex?: number;
  polymerHex?: number;
  fabricHex?: number;
  secondaryHex: number;
  secondaryMetalness?: number;
  secondaryRoughness?: number;
  secondaryClearcoat?: number;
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
  tassetScale?: number;
  pelvisRotX?: number;
  pelvisRotY?: number;
  torsoRotX?: number;
  torsoRotY?: number;
  torsoRotZ?: number;
  headRotX?: number;
  headRotY?: number;
  leftArmRotX?: number;
  leftArmRotZ?: number;
  rightArmRotX?: number;
  rightArmRotZ?: number;
  leftElbowRotX?: number;
  rightElbowRotX?: number;
  leftLegRotX?: number;
  leftLegRotZ?: number;
  rightLegRotX?: number;
  rightLegRotZ?: number;
  leftKneeRotX?: number;
  rightKneeRotX?: number;
}

export function getTeamPalette(team: TeamId): {
  neon: number;
  enemyNeon: number;
  titaniumTint: number;
  fabricTint: number;
} {
  if (team === 'PLAYER') {
    return {
      neon: ARENA_COLORS.playerNeon,
      enemyNeon: ARENA_COLORS.aiNeon,
      titaniumTint: 0x7f97b5,
      fabricTint: 0x1b2b44,
    };
  }
  return {
    neon: ARENA_COLORS.aiNeon,
    enemyNeon: ARENA_COLORS.playerNeon,
    titaniumTint: 0x87829a,
    fabricTint: 0x381d2b,
  };
}

/**
 * Set di materiali MeshPhysicalMaterial con micro-texture PBR procedurali cachate.
 * Le superfici metalliche/ceramiche restano calibrate sotto la soglia bloom (0.85),
 * mentre visori, lame al plasma e nuclei runici brillano tra 1.75 e 2.75.
 */
export function createAthleteMaterials(
  team: TeamId,
  spec: MaterialPaletteSpec,
  mats: THREE.Material[],
): AthleteMaterialSet {
  const teamPal = getTeamPalette(team);
  const tex = getProceduralTextures();

  // Titanio/acciaio spazzolato pannellato con micro-rivetti e graffi
  const titanium = new THREE.MeshPhysicalMaterial({
    color: spec.titaniumHex ?? teamPal.titaniumTint,
    metalness: 0.72,
    roughness: 0.72,
    bumpMap: tex.armorBump,
    bumpScale: 0.018,
    roughnessMap: tex.armorRoughness,
    clearcoat: 0.14,
    clearcoatRoughness: 0.44,
  });

  // Tuta sottostante / articolazioni in carbonio cyber-weave opaco
  const polymer = new THREE.MeshPhysicalMaterial({
    color: spec.polymerHex ?? 0x242d3e,
    map: tex.carbonMap,
    bumpMap: tex.carbonBump,
    bumpScale: 0.016,
    roughnessMap: tex.carbonRoughness,
    metalness: 0.1,
    roughness: 0.96,
    clearcoat: 0.02,
    clearcoatRoughness: 0.9,
  });

  // Corazza secondaria (ceramica balistica laccata o bronzo/oro forgiato)
  const secondary = new THREE.MeshPhysicalMaterial({
    color: spec.secondaryHex,
    metalness: Math.min(spec.secondaryMetalness ?? 0.78, 0.84),
    roughness: Math.max(spec.secondaryRoughness ?? 0.64, 0.62),
    bumpMap: tex.armorBump,
    bumpScale: 0.016,
    roughnessMap: tex.armorRoughness,
    clearcoat: Math.min(spec.secondaryClearcoat ?? 0.28, 0.34),
    clearcoatRoughness: 0.38,
  });

  // Cromo spazzolato satinato: riflessi nitidi senza picchi HDR oltre la soglia bloom
  const chrome = new THREE.MeshPhysicalMaterial({
    color: 0x8f9db2,
    metalness: 0.84,
    roughness: 0.7,
    bumpMap: tex.brushedBump,
    bumpScale: 0.011,
    roughnessMap: tex.brushedRoughness,
    clearcoat: 0.16,
    clearcoatRoughness: 0.42,
  });

  // Tessuto tecnico opaco per mantelli, sciarpe, cappe e vesti
  const fabric = new THREE.MeshPhysicalMaterial({
    color: spec.fabricHex ?? teamPal.fabricTint,
    bumpMap: tex.carbonBump,
    bumpScale: 0.011,
    roughnessMap: tex.carbonRoughness,
    metalness: 0.06,
    roughness: 0.96,
    sheen: 0.42,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color(spec.accentHex).multiplyScalar(0.55),
    side: THREE.DoubleSide,
  });

  // Linee/nuclei energetici di fazione con filigrana runica (sopra soglia bloom)
  const teamNeon = new THREE.MeshPhysicalMaterial({
    color: teamPal.neon,
    emissive: teamPal.neon,
    emissiveMap: tex.arcaneEmissive,
    emissiveIntensity: 2.15,
    bumpMap: tex.arcaneBump,
    bumpScale: 0.008,
    metalness: 0.2,
    roughness: 0.22,
    clearcoat: 0.75,
    clearcoatRoughness: 0.16,
  });

  // Accento energetico secondario dell'atleta
  const accent = new THREE.MeshPhysicalMaterial({
    color: spec.accentHex,
    emissive: spec.accentHex,
    emissiveMap: tex.arcaneEmissive,
    emissiveIntensity: 1.75,
    bumpMap: tex.arcaneBump,
    bumpScale: 0.007,
    metalness: 0.28,
    roughness: 0.24,
    clearcoat: 0.62,
    clearcoatRoughness: 0.2,
  });

  // Visori e ottiche ad altissima luminosità per bloom selettivo nitido
  const visor = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    emissive: teamPal.neon,
    emissiveIntensity: 2.75,
    metalness: 0.1,
    roughness: 0.1,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  });

  // Cristallo/lama al plasma per armi signature
  const blade = new THREE.MeshPhysicalMaterial({
    color: teamPal.neon,
    emissive: teamPal.neon,
    emissiveMap: tex.arcaneEmissive,
    emissiveIntensity: 2.6,
    metalness: 0.15,
    roughness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    side: THREE.DoubleSide,
  });

  // Energia olografica semitrasparente
  const holoGlow = new THREE.MeshPhysicalMaterial({
    color: spec.accentHex,
    emissive: spec.accentHex,
    emissiveMap: tex.arcaneEmissive,
    emissiveIntensity: 1.95,
    transparent: true,
    opacity: 0.72,
    roughness: 0.16,
    clearcoat: 0.4,
    side: THREE.DoubleSide,
  });

  mats.push(
    titanium,
    polymer,
    secondary,
    chrome,
    fabric,
    teamNeon,
    accent,
    visor,
    blade,
    holoGlow,
  );
  return {
    titanium,
    polymer,
    secondary,
    chrome,
    fabric,
    teamNeon,
    accent,
    visor,
    blade,
    holoGlow,
  };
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
  bevelSize = 0.012,
  bevelThickness = 0.012,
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

/** Crea una geometria di rivoluzione tramite LatheGeometry su profilo lineare. */
export function createLathePart(
  profile: ReadonlyArray<readonly [number, number]>,
  segments: number,
  geoms: THREE.BufferGeometry[],
): THREE.LatheGeometry {
  const vecs = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.002, r), y));
  const geo = new THREE.LatheGeometry(vecs, segments);
  geo.computeVertexNormals();
  return trackGeo(geo, geoms);
}

/**
 * Crea un profilo anatomico morbido e rastremato tramite SplineCurve + LatheGeometry.
 * Usato per cosce, schinieri, bicipiti, avambracci, busti a V ed elmi sagomati.
 */
export function createSplineLathePart(
  controlPoints: ReadonlyArray<readonly [number, number]>,
  curveSamples: number,
  radialSegments: number,
  geoms: THREE.BufferGeometry[],
): THREE.LatheGeometry {
  const spline = new THREE.SplineCurve(
    controlPoints.map(([r, y]) => new THREE.Vector2(Math.max(0.002, r), y)),
  );
  const sampled = spline.getPoints(curveSamples).map(
    (pt) => new THREE.Vector2(Math.max(0.002, pt.x), pt.y),
  );
  const geo = new THREE.LatheGeometry(sampled, radialSegments);
  geo.computeVertexNormals();
  return trackGeo(geo, geoms);
}

/** Crea un cavo neurale, tubo o mantello lungo una CatmullRomCurve3. */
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
 * Helper per costruire uno spallaccio stratificato multi-lama (2 piastre sovrapposte + trim).
 */
export function attachLayeredPauldron(
  arm: THREE.Group,
  side: -1 | 1,
  scale: number,
  primaryMat: THREE.Material,
  secondaryMat: THREE.Material,
  trimMat: THREE.Material,
  geoms: THREE.BufferGeometry[],
): void {
  const upperGeo = createBeveledPlate(
    [
      [-0.068 * scale, 0.062 * scale],
      [0.068 * scale, 0.062 * scale],
      [0.108 * scale, 0.008 * scale],
      [0.092 * scale, -0.056 * scale],
      [0.045 * scale, -0.072 * scale],
      [-0.045 * scale, -0.072 * scale],
      [-0.092 * scale, -0.056 * scale],
      [-0.108 * scale, 0.008 * scale],
    ],
    0.105 * scale,
    0.01 * scale,
    0.01 * scale,
    geoms,
  );
  const lowerGeo = createBeveledPlate(
    [
      [-0.062 * scale, 0.032 * scale],
      [0.062 * scale, 0.032 * scale],
      [0.088 * scale, -0.025 * scale],
      [0.052 * scale, -0.052 * scale],
      [-0.052 * scale, -0.052 * scale],
      [-0.088 * scale, -0.025 * scale],
    ],
    0.088 * scale,
    0.007 * scale,
    0.007 * scale,
    geoms,
  );
  const ridgeGeo = trackGeo(
    new THREE.BoxGeometry(0.11 * scale, 0.016 * scale, 0.135 * scale),
    geoms,
  );

  const pauldron = new THREE.Group();
  pauldron.position.set(side * 0.028 * scale, 0.032 * scale, 0);
  pauldron.rotation.z = side * -0.34;

  pauldron.add(new THREE.Mesh(upperGeo, primaryMat));

  const lower = new THREE.Mesh(lowerGeo, secondaryMat);
  lower.position.set(side * 0.02 * scale, -0.055 * scale, 0);
  lower.rotation.z = side * -0.18;
  pauldron.add(lower);

  const ridge = new THREE.Mesh(ridgeGeo, trimMat);
  ridge.position.set(0, 0.046 * scale, 0);
  pauldron.add(ridge);

  arm.add(pauldron);
}

/**
 * Helper per costruire un corno cibernetico segmentato lungo una curva.
 */
export function attachSegmentedHorn(
  parent: THREE.Object3D,
  curvePoints: THREE.Vector3[],
  baseRadius: number,
  segments: number,
  hornMat: THREE.Material,
  ringMat: THREE.Material,
  geoms: THREE.BufferGeometry[],
): void {
  const curve = new THREE.CatmullRomCurve3(curvePoints);
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < segments; i++) {
    const t0 = i / segments;
    const t1 = (i + 1) / segments;
    const p0 = curve.getPoint(t0);
    const p1 = curve.getPoint(t1);
    const mid = p0.clone().lerp(p1, 0.5);
    const len = p0.distanceTo(p1);
    const r0 = baseRadius * (1 - t0 * 0.78);
    const r1 = baseRadius * (1 - t1 * 0.85);

    const segGeo = trackGeo(new THREE.CylinderGeometry(r1, r0, len * 1.12, 8), geoms);
    const seg = new THREE.Mesh(segGeo, i === segments - 1 ? ringMat : hornMat);
    seg.position.copy(mid);
    const dir = p1.clone().sub(p0).normalize();
    seg.quaternion.setFromUnitVectors(up, dir);
    parent.add(seg);

    if (i < segments - 1 && i % 2 === 1) {
      const collarGeo = trackGeo(
        new THREE.TorusGeometry(r1 * 1.08, Math.max(0.004, r1 * 0.2), 6, 10),
        geoms,
      );
      const collar = new THREE.Mesh(collarGeo, ringMat);
      collar.position.copy(p1);
      collar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      parent.add(collar);
    }
  }
}

/**
 * Helper per un elmo scolpito sfaccettato con cresta sopracciliare e visore incassato.
 */
export function buildSculptedHelm(
  head: THREE.Group,
  options: {
    width: number;
    height: number;
    depth: number;
    shellMat: THREE.Material;
    browMat: THREE.Material;
    visorMat: THREE.Material;
  },
  geoms: THREE.BufferGeometry[],
): void {
  const { width, height, depth, shellMat, browMat, visorMat } = options;

  const skullGeo = createSplineLathePart(
    [
      [0.005, -0.015 * height],
      [0.78 * width, 0.02 * height],
      [0.98 * width, 0.28 * height],
      [1.04 * width, 0.56 * height],
      [0.86 * width, 0.84 * height],
      [0.44 * width, 0.98 * height],
      [0.004, 1.02 * height],
    ],
    10,
    12,
    geoms,
  );
  const skull = new THREE.Mesh(skullGeo, shellMat);
  skull.scale.set(1.0, 1.0, depth / Math.max(width, 0.01));
  head.add(skull);

  const browGeo = createBeveledPlate(
    [
      [-0.86 * width, 0.14 * height],
      [0.86 * width, 0.14 * height],
      [0.98 * width, 0.0],
      [0, -0.1 * height],
      [-0.98 * width, 0.0],
    ],
    0.42 * depth,
    0.008,
    0.008,
    geoms,
  );
  const brow = new THREE.Mesh(browGeo, browMat);
  brow.position.set(0, 0.54 * height, 0.72 * depth);
  head.add(brow);

  const visorGeo = createBeveledPlate(
    [
      [-0.78 * width, 0.065 * height],
      [0.78 * width, 0.065 * height],
      [0.64 * width, -0.075 * height],
      [0, -0.11 * height],
      [-0.64 * width, -0.075 * height],
    ],
    0.26 * depth,
    0.004,
    0.004,
    geoms,
  );
  const visor = new THREE.Mesh(visorGeo, visorMat);
  visor.position.set(0, 0.44 * height, 0.78 * depth);
  head.add(visor);

  // Paraguance angolari laterali per definizione hero-scale ravvicinata
  const cheekGeo = createBeveledPlate(
    [
      [-0.2 * width, 0.22 * height],
      [0.16 * width, 0.14 * height],
      [0.24 * width, -0.18 * height],
      [-0.12 * width, -0.22 * height],
    ],
    0.26 * depth,
    0.006,
    0.006,
    geoms,
  );
  for (const side of [-1, 1] as const) {
    const cheek = new THREE.Mesh(cheekGeo, browMat);
    cheek.position.set(side * 0.68 * width, 0.28 * height, 0.54 * depth);
    cheek.rotation.y = side * 0.42;
    head.add(cheek);
  }
}

/**
 * Costruisce lo scheletro hero-scale multi-snodo completo:
 * pelvis -> (leftLeg -> leftKnee, rightLeg -> rightKnee, torso -> head / leftArm->leftElbow / rightArm->rightElbow / dorsalRig)
 */
export function createArticulatedSkeleton(
  props: SkeletonProportions,
  mats: AthleteMaterialSet,
  geoms: THREE.BufferGeometry[],
): ArticulatedRig {
  const pelvis = new THREE.Group();
  pelvis.position.set(0, props.pelvisY, 0);
  pelvis.rotation.x = props.pelvisRotX ?? 0;
  pelvis.rotation.y = props.pelvisRotY ?? 0;

  const hipBlockGeo = createBeveledPlate(
    [
      [-props.torsoRadius * 0.94, 0.045],
      [props.torsoRadius * 0.94, 0.045],
      [props.torsoRadius * 0.78, -0.055],
      [0, -0.085],
      [-props.torsoRadius * 0.78, -0.055],
    ],
    props.torsoRadius * 1.18,
    0.012,
    0.012,
    geoms,
  );
  pelvis.add(new THREE.Mesh(hipBlockGeo, mats.polymer));

  const beltGeo = createSplineLathePart(
    [
      [props.torsoRadius * 0.88, -0.03],
      [props.torsoRadius * 0.98, 0.0],
      [props.torsoRadius * 0.96, 0.048],
      [props.torsoRadius * 0.84, 0.06],
    ],
    6,
    12,
    geoms,
  );
  const belt = new THREE.Mesh(beltGeo, mats.titanium);
  belt.scale.set(1.06, 1, 0.78);
  belt.position.y = 0.018;
  pelvis.add(belt);

  const buckleGeo = createBeveledPlate(
    [
      [-0.036, 0.024],
      [0.036, 0.024],
      [0.026, -0.024],
      [-0.026, -0.024],
    ],
    0.024,
    0.005,
    0.005,
    geoms,
  );
  const buckle = new THREE.Mesh(buckleGeo, mats.teamNeon);
  buckle.position.set(0, 0.032, props.torsoRadius * 0.79);
  pelvis.add(buckle);

  // Falde/tasset laterali corazzate + pannello frontale
  const tScale = props.tassetScale ?? 1.0;
  const tassetGeo = createBeveledPlate(
    [
      [-0.055 * tScale, 0.03],
      [0.055 * tScale, 0.03],
      [0.072 * tScale, -0.105 * tScale],
      [-0.042 * tScale, -0.12 * tScale],
    ],
    0.024,
    0.007,
    0.007,
    geoms,
  );
  for (const side of [-1, 1] as const) {
    const tasset = new THREE.Mesh(tassetGeo, mats.secondary);
    tasset.position.set(side * (props.hipSpread + props.legRadius * 0.45), 0.0, 0.01);
    tasset.rotation.z = side * 0.28;
    tasset.rotation.y = side * -Math.PI * 0.42;
    pelvis.add(tasset);
  }

  const tabardGeo = createBeveledPlate(
    [
      [-0.04 * tScale, 0.02],
      [0.04 * tScale, 0.02],
      [0.03 * tScale, -0.115 * tScale],
      [0, -0.145 * tScale],
      [-0.03 * tScale, -0.115 * tScale],
    ],
    0.018,
    0.005,
    0.005,
    geoms,
  );
  const tabard = new THREE.Mesh(tabardGeo, mats.fabric);
  tabard.position.set(0, -0.01, props.torsoRadius * 0.72);
  tabard.rotation.x = -0.14;
  pelvis.add(tabard);

  // Gambe multi-snodo rastremate (coscia -> ginocchiera -> schiniere -> stivale corazzato)
  const thighLen = props.legLength * 0.47;
  const shinLen = props.legLength * 0.42;
  const bootHeight = Math.max(0.06, props.legLength * 0.14);

  const thighGeo = createSplineLathePart(
    [
      [props.legRadius * 0.76, -thighLen],
      [props.legRadius * 0.88, -thighLen * 0.68],
      [props.legRadius * 1.18, -thighLen * 0.3],
      [props.legRadius * 1.06, -thighLen * 0.04],
      [props.legRadius * 0.55, 0.02],
    ],
    8,
    10,
    geoms,
  );
  const thighPlateGeo = createBeveledPlate(
    [
      [-props.legRadius * 0.66, thighLen * 0.35],
      [props.legRadius * 0.66, thighLen * 0.35],
      [props.legRadius * 0.48, -thighLen * 0.3],
      [-props.legRadius * 0.48, -thighLen * 0.3],
    ],
    props.legRadius * 0.55,
    0.006,
    0.006,
    geoms,
  );

  const kneeGuardGeo = createBeveledPlate(
    [
      [-props.legRadius * 0.72, props.legRadius * 0.88],
      [props.legRadius * 0.72, props.legRadius * 0.88],
      [props.legRadius * 0.86, 0],
      [0, -props.legRadius * 0.96],
      [-props.legRadius * 0.86, 0],
    ],
    props.legRadius * 0.92,
    0.008,
    0.008,
    geoms,
  );

  const shinGeo = createSplineLathePart(
    [
      [props.legRadius * 0.68, -shinLen],
      [props.legRadius * 0.84, -shinLen * 0.68],
      [props.legRadius * 1.08, -shinLen * 0.34],
      [props.legRadius * 0.92, -shinLen * 0.08],
      [props.legRadius * 0.72, 0.01],
    ],
    8,
    10,
    geoms,
  );
  const shinRidgeGeo = createBeveledPlate(
    [
      [-props.legRadius * 0.38, shinLen * 0.34],
      [props.legRadius * 0.38, shinLen * 0.34],
      [props.legRadius * 0.24, -shinLen * 0.38],
      [-props.legRadius * 0.24, -shinLen * 0.38],
    ],
    props.legRadius * 0.65,
    0.006,
    0.006,
    geoms,
  );

  const bootSoleGeo = createBeveledPlate(
    [
      [-props.legRadius * 0.92, -bootHeight * 0.2],
      [props.legRadius * 0.92, -bootHeight * 0.2],
      [props.legRadius * 1.08, bootHeight * 0.14],
      [-props.legRadius * 1.08, bootHeight * 0.14],
    ],
    props.legRadius * 2.95,
    0.007,
    0.007,
    geoms,
  );
  const bootUpperGeo = createBeveledPlate(
    [
      [-props.legRadius * 0.76, -bootHeight * 0.04],
      [props.legRadius * 0.76, -bootHeight * 0.04],
      [props.legRadius * 0.56, bootHeight * 0.52],
      [-props.legRadius * 0.56, bootHeight * 0.52],
    ],
    props.legRadius * 2.15,
    0.008,
    0.008,
    geoms,
  );
  const heelSpurGeo = trackGeo(
    new THREE.BoxGeometry(props.legRadius * 0.9, bootHeight * 0.34, props.legRadius * 0.95),
    geoms,
  );

  const buildLeg = (side: -1 | 1): { leg: THREE.Group; knee: THREE.Group } => {
    const leg = new THREE.Group();
    leg.position.set(side * props.hipSpread, -0.02, 0);

    const thigh = new THREE.Mesh(thighGeo, mats.polymer);
    thigh.scale.set(1.0, 1.0, 1.08);
    leg.add(thigh);

    const thighPlate = new THREE.Mesh(thighPlateGeo, mats.titanium);
    thighPlate.position.set(side * props.legRadius * 0.52, -thighLen * 0.44, 0.014);
    thighPlate.rotation.y = side * -Math.PI * 0.38;
    leg.add(thighPlate);

    const knee = new THREE.Group();
    knee.position.set(0, -thighLen, 0);
    leg.add(knee);

    const kneeJointGeo = trackGeo(
      new THREE.SphereGeometry(props.legRadius * 0.82, 8, 8),
      geoms,
    );
    knee.add(new THREE.Mesh(kneeJointGeo, mats.polymer));

    const kneeGuard = new THREE.Mesh(kneeGuardGeo, mats.secondary);
    kneeGuard.position.set(0, 0.004, props.legRadius * 0.68);
    knee.add(kneeGuard);

    const shin = new THREE.Mesh(shinGeo, mats.titanium);
    shin.scale.set(1.0, 1.0, 1.12);
    knee.add(shin);

    const shinRidge = new THREE.Mesh(shinRidgeGeo, mats.chrome);
    shinRidge.position.set(0, -shinLen * 0.5, props.legRadius * 0.72);
    knee.add(shinRidge);

    const bootGroup = new THREE.Group();
    bootGroup.position.set(0, -shinLen - bootHeight * 0.55, props.legRadius * 0.55);

    const bootSole = new THREE.Mesh(bootSoleGeo, mats.polymer);
    bootSole.position.set(0, -bootHeight * 0.16, 0.01);
    bootGroup.add(bootSole);

    const bootUpper = new THREE.Mesh(bootUpperGeo, mats.secondary);
    bootUpper.position.set(0, bootHeight * 0.06, -0.015);
    bootGroup.add(bootUpper);

    const heelSpur = new THREE.Mesh(heelSpurGeo, mats.chrome);
    heelSpur.position.set(0, bootHeight * 0.08, -props.legRadius * 1.18);
    bootGroup.add(heelSpur);

    knee.add(bootGroup);

    return { leg, knee };
  };

  const leftLegParts = buildLeg(-1);
  const rightLegParts = buildLeg(1);
  leftLegParts.leg.rotation.x = props.leftLegRotX ?? 0;
  leftLegParts.leg.rotation.z = props.leftLegRotZ ?? 0;
  leftLegParts.knee.rotation.x = props.leftKneeRotX ?? 0;
  rightLegParts.leg.rotation.x = props.rightLegRotX ?? 0;
  rightLegParts.leg.rotation.z = props.rightLegRotZ ?? 0;
  rightLegParts.knee.rotation.x = props.rightKneeRotX ?? 0;
  pelvis.add(leftLegParts.leg, rightLegParts.leg);

  // Torso scolpito a V (SplineCurve Lathe ellittica + placche addominali)
  const torso = new THREE.Group();
  torso.position.set(0, 0.045, 0);
  torso.rotation.x = props.torsoRotX ?? 0;
  torso.rotation.y = props.torsoRotY ?? 0;
  torso.rotation.z = props.torsoRotZ ?? 0;
  pelvis.add(torso);

  const coreTorsoGeo = createSplineLathePart(
    [
      [props.torsoRadius * 0.72, 0.0],
      [props.torsoRadius * 0.78, props.torsoHeight * 0.24],
      [props.torsoRadius * 0.96, props.torsoHeight * 0.56],
      [props.torsoRadius * 1.16, props.torsoHeight * 0.84],
      [props.torsoRadius * 0.86, props.torsoHeight * 1.0],
      [props.torsoRadius * 0.42, props.torsoHeight * 1.04],
    ],
    10,
    12,
    geoms,
  );
  const coreBody = new THREE.Mesh(coreTorsoGeo, mats.polymer);
  coreBody.scale.set(1.16, 1.0, 0.78);
  torso.add(coreBody);

  for (let i = 0; i < 3; i++) {
    const w = props.torsoRadius * (0.58 + i * 0.09);
    const abGeo = createBeveledPlate(
      [
        [-w, 0.02],
        [w, 0.02],
        [w * 0.78, -0.022],
        [0, -0.032],
        [-w * 0.78, -0.022],
      ],
      0.04,
      0.005,
      0.005,
      geoms,
    );
    const ab = new THREE.Mesh(abGeo, i % 2 === 0 ? mats.titanium : mats.polymer);
    ab.position.set(0, props.torsoHeight * (0.14 + i * 0.13), props.torsoRadius * 0.72);
    ab.rotation.x = -0.08;
    torso.add(ab);
  }

  const neckGeo = createSplineLathePart(
    [
      [props.torsoRadius * 0.42, -0.02],
      [props.torsoRadius * 0.34, 0.02],
      [props.torsoRadius * 0.31, 0.075],
      [props.torsoRadius * 0.36, 0.09],
    ],
    6,
    10,
    geoms,
  );
  const head = new THREE.Group();
  head.position.set(0, props.headY, 0.015);
  head.rotation.x = props.headRotX ?? 0;
  head.rotation.y = props.headRotY ?? 0;
  torso.add(head);

  const neck = new THREE.Mesh(neckGeo, mats.polymer);
  neck.position.y = -0.07;
  head.add(neck);

  // Braccia multi-snodo rastremate (spalla -> bicipite -> gomitiera -> avambraccio -> guanto/pugno)
  const upperArmLen = props.armLength * 0.46;
  const foreArmLen = props.armLength * 0.46;

  const upperArmGeo = createSplineLathePart(
    [
      [props.armRadius * 0.78, -upperArmLen],
      [props.armRadius * 0.92, -upperArmLen * 0.7],
      [props.armRadius * 1.18, -upperArmLen * 0.32],
      [props.armRadius * 0.98, 0.0],
    ],
    7,
    10,
    geoms,
  );
  const foreArmGeo = createSplineLathePart(
    [
      [props.armRadius * 0.78, -foreArmLen],
      [props.armRadius * 1.02, -foreArmLen * 0.65],
      [props.armRadius * 1.16, -foreArmLen * 0.25],
      [props.armRadius * 0.86, 0.0],
    ],
    7,
    10,
    geoms,
  );
  const shoulderJointGeo = trackGeo(
    new THREE.SphereGeometry(props.armRadius * 1.16, 10, 8),
    geoms,
  );
  const elbowCopGeo = createBeveledPlate(
    [
      [-props.armRadius * 0.7, props.armRadius * 0.7],
      [props.armRadius * 0.7, props.armRadius * 0.7],
      [props.armRadius * 0.85, -props.armRadius * 0.3],
      [0, -props.armRadius * 0.85],
      [-props.armRadius * 0.85, -props.armRadius * 0.3],
    ],
    props.armRadius * 0.78,
    0.006,
    0.006,
    geoms,
  );
  const fistGeo = createBeveledPlate(
    [
      [-props.armRadius * 0.75, props.armRadius * 0.65],
      [props.armRadius * 0.75, props.armRadius * 0.65],
      [props.armRadius * 0.68, -props.armRadius * 0.8],
      [-props.armRadius * 0.68, -props.armRadius * 0.8],
    ],
    props.armRadius * 1.65,
    0.006,
    0.006,
    geoms,
  );

  const buildArm = (side: -1 | 1): { arm: THREE.Group; elbow: THREE.Group } => {
    const arm = new THREE.Group();
    arm.position.set(side * props.shoulderWidth, props.shoulderY, 0);

    arm.add(new THREE.Mesh(shoulderJointGeo, mats.chrome));
    arm.add(new THREE.Mesh(upperArmGeo, mats.polymer));

    const elbow = new THREE.Group();
    elbow.position.set(0, -upperArmLen, 0);
    arm.add(elbow);

    const elbowJointGeo = trackGeo(
      new THREE.SphereGeometry(props.armRadius * 0.88, 8, 8),
      geoms,
    );
    elbow.add(new THREE.Mesh(elbowJointGeo, mats.polymer));

    const elbowCop = new THREE.Mesh(elbowCopGeo, mats.titanium);
    elbowCop.position.set(0, 0, -props.armRadius * 0.65);
    elbow.add(elbowCop);

    elbow.add(new THREE.Mesh(foreArmGeo, mats.titanium));

    const fist = new THREE.Mesh(fistGeo, mats.polymer);
    fist.position.set(0, -foreArmLen - props.armRadius * 0.3, 0.015);
    elbow.add(fist);

    return { arm, elbow };
  };

  const leftArmParts = buildArm(-1);
  leftArmParts.arm.rotation.x = props.leftArmRotX ?? -0.18;
  leftArmParts.arm.rotation.z = props.leftArmRotZ ?? -0.14;
  leftArmParts.elbow.rotation.x = props.leftElbowRotX ?? -0.32;

  const rightArmParts = buildArm(1);
  rightArmParts.arm.rotation.x = props.rightArmRotX ?? -0.24;
  rightArmParts.arm.rotation.z = props.rightArmRotZ ?? 0.14;
  rightArmParts.elbow.rotation.x = props.rightElbowRotX ?? -0.38;

  torso.add(leftArmParts.arm, rightArmParts.arm);

  const dorsalRig = new THREE.Group();
  dorsalRig.position.set(0, props.shoulderY * 0.88, -props.torsoRadius * 0.78);
  torso.add(dorsalRig);

  const weaponOrRig = new THREE.Group();
  weaponOrRig.position.set(0, -foreArmLen * 0.96, 0.03);
  rightArmParts.elbow.add(weaponOrRig);

  const basePose: RigPose = {
    pelvisY: props.pelvisY,
    pelvisRotX: pelvis.rotation.x,
    pelvisRotY: pelvis.rotation.y,
    torsoRotX: torso.rotation.x,
    torsoRotY: torso.rotation.y,
    torsoRotZ: torso.rotation.z,
    headRotX: head.rotation.x,
    headRotY: head.rotation.y,
    leftArmRotX: leftArmParts.arm.rotation.x,
    leftArmRotZ: leftArmParts.arm.rotation.z,
    rightArmRotX: rightArmParts.arm.rotation.x,
    rightArmRotZ: rightArmParts.arm.rotation.z,
    leftElbowRotX: leftArmParts.elbow.rotation.x,
    rightElbowRotX: rightArmParts.elbow.rotation.x,
    leftLegRotX: leftLegParts.leg.rotation.x,
    leftLegRotZ: leftLegParts.leg.rotation.z,
    rightLegRotX: rightLegParts.leg.rotation.x,
    rightLegRotZ: rightLegParts.leg.rotation.z,
    leftKneeRotX: leftLegParts.knee.rotation.x,
    rightKneeRotX: rightLegParts.knee.rotation.x,
  };

  return {
    pelvis,
    torso,
    head,
    leftArm: leftArmParts.arm,
    rightArm: rightArmParts.arm,
    leftElbow: leftArmParts.elbow,
    rightElbow: rightArmParts.elbow,
    leftLeg: leftLegParts.leg,
    rightLeg: rightLegParts.leg,
    leftKnee: leftLegParts.knee,
    rightKnee: rightLegParts.knee,
    dorsalRig,
    weaponOrRig,
    basePose,
    teamNeonMat: mats.teamNeon,
    accentMat: mats.accent,
    visorMat: mats.visor,
    bladeMat: mats.blade,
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
