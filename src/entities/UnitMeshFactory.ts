import * as THREE from 'three';
import { ARENA_COLORS, getTileSurfaceY, gridToWorld } from '../board';
import type { PathStep } from '../board';
import type { ClassId, FlagStatus, GridCoord, TeamId, TileData } from '../types/game';

export interface UnitVisualOptions {
  coord?: GridCoord;
  elevation?: TileData['elevation'];
  hasFlag?: boolean;
  isKnockedDown?: boolean;
  isKO?: boolean;
}

interface ActiveTween {
  elapsed: number;
  duration: number;
  onUpdate: (t: number) => void;
  onComplete?: () => void;
}

interface MoveSegment {
  from: THREE.Vector3;
  to: THREE.Vector3;
  duration: number;
  arcHeight: number;
  isWarp: boolean;
}

export type UnitActionStatus = 'READY' | 'PARTIAL' | 'EXHAUSTED';

/**
 * Controller procedurale di un modello 3D atleta (mesh + tweening leggero).
 */
export interface UnitVisualHandle {
  readonly root: THREE.Group;
  readonly classId: ClassId;
  readonly team: TeamId;
  setGridPosition: (coord: GridCoord, elevation: TileData['elevation']) => void;
  setFacingDirection: (dx: number, dz: number) => void;
  setSelected: (selected: boolean) => void;
  setHasFlag: (hasFlag: boolean) => void;
  setKnockedDown: (knockedDown: boolean, immediate?: boolean) => void;
  setActionStatus: (status: UnitActionStatus) => void;
  setExhausted: (exhausted: boolean) => void;
  setKO: (isKO: boolean) => void;
  playMovePath: (
    origin: GridCoord,
    originElevation: TileData['elevation'],
    steps: PathStep[],
    onComplete?: () => void,
  ) => void;
  playLeapTo: (
    fromWorld: THREE.Vector3,
    toWorld: THREE.Vector3,
    arcHeight?: number,
    duration?: number,
    onComplete?: () => void,
  ) => void;
  playStrike: (targetWorldPos: THREE.Vector3, onComplete?: () => void) => void;
  playHitKnockback: (
    toWorldPos: THREE.Vector3,
    fallArc?: number,
    onComplete?: () => void,
  ) => void;
  update: (deltaSeconds: number, elapsedSeconds: number) => void;
  dispose: () => void;
}

/** Controller procedurale di una Bandiera Energetica 3D. */
export interface FlagVisualHandle {
  readonly root: THREE.Group;
  readonly ownerTeam: TeamId;
  setWorldPosition: (pos: THREE.Vector3) => void;
  setStatus: (status: FlagStatus) => void;
  update: (elapsedSeconds: number) => void;
  dispose: () => void;
}

/** Controller procedurale per un Ologramma Esca (Mirage Decoy). */
export interface DecoyVisualHandle {
  readonly root: THREE.Group;
  setGridPosition: (coord: GridCoord, elevation: TileData['elevation']) => void;
  update: (elapsedSeconds: number) => void;
  dispose: () => void;
}

interface ClassRigRefs {
  torsoGroup: THREE.Group;
  ambientParts: Array<{ object: THREE.Object3D; update: (elapsed: number) => void }>;
}

function getTeamColors(team: TeamId): {
  neon: number;
  armorDark: number;
  armorTrim: number;
  enemyNeon: number;
} {
  if (team === 'PLAYER') {
    return {
      neon: ARENA_COLORS.playerNeon,
      armorDark: 0x16263d,
      armorTrim: 0x2a4b73,
      enemyNeon: ARENA_COLORS.aiNeon,
    };
  }
  return {
    neon: ARENA_COLORS.aiNeon,
    armorDark: 0x2a1421,
    armorTrim: 0x5c2238,
    enemyNeon: ARENA_COLORS.playerNeon,
  };
}

function createMaterials(
  team: TeamId,
  classAccent: number,
  ownedMaterials: THREE.Material[],
) {
  const palette = getTeamColors(team);

  const armorMat = new THREE.MeshStandardMaterial({
    color: palette.armorDark,
    metalness: 0.68,
    roughness: 0.34,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: palette.armorTrim,
    metalness: 0.78,
    roughness: 0.26,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x7b8ea8,
    metalness: 0.86,
    roughness: 0.22,
  });
  const teamNeonMat = new THREE.MeshStandardMaterial({
    color: palette.neon,
    emissive: palette.neon,
    emissiveIntensity: 1.55,
    metalness: 0.3,
    roughness: 0.2,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: classAccent,
    emissive: classAccent,
    emissiveIntensity: 1.25,
    metalness: 0.35,
    roughness: 0.25,
  });

  ownedMaterials.push(armorMat, trimMat, metalMat, teamNeonMat, accentMat);
  return { armorMat, trimMat, metalMat, teamNeonMat, accentMat, palette };
}

function enableShadows(group: THREE.Object3D): void {
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

function buildCyberOrcEnforcer(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ClassRigRefs {
  const { armorMat, trimMat, metalMat, teamNeonMat, accentMat } = createMaterials(
    team,
    0xff6b35,
    mats,
  );
  const torsoGroup = new THREE.Group();
  const ambientParts: ClassRigRefs['ambientParts'] = [];

  // Gambe larghe corazzate
  const legGeo = new THREE.BoxGeometry(0.16, 0.26, 0.18);
  const bootGeo = new THREE.BoxGeometry(0.19, 0.08, 0.24);
  geoms.push(legGeo, bootGeo);
  for (const sx of [-0.14, 0.14]) {
    const leg = new THREE.Mesh(legGeo, armorMat);
    leg.position.set(sx, 0.15, 0);
    torsoGroup.add(leg);

    const boot = new THREE.Mesh(bootGeo, metalMat);
    boot.position.set(sx, 0.04, 0.02);
    torsoGroup.add(boot);
  }

  // Torace massiccio e piastra pettorale
  const chestGeo = new THREE.BoxGeometry(0.46, 0.34, 0.32);
  const chestCoreGeo = new THREE.BoxGeometry(0.18, 0.12, 0.05);
  geoms.push(chestGeo, chestCoreGeo);
  const chest = new THREE.Mesh(chestGeo, armorMat);
  chest.position.set(0, 0.44, 0);
  torsoGroup.add(chest);

  const chestCore = new THREE.Mesh(chestCoreGeo, teamNeonMat);
  chestCore.position.set(0, 0.46, 0.16);
  torsoGroup.add(chestCore);

  // Spallacci idraulici sovradimensionati con pistoni luminosi
  const pauldronGeo = new THREE.BoxGeometry(0.22, 0.22, 0.26);
  const pistonGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.24, 8);
  geoms.push(pauldronGeo, pistonGeo);
  for (const sx of [-0.31, 0.31]) {
    const pauldron = new THREE.Mesh(pauldronGeo, trimMat);
    pauldron.position.set(sx, 0.56, 0);
    pauldron.rotation.z = sx < 0 ? 0.2 : -0.2;
    torsoGroup.add(pauldron);

    const piston = new THREE.Mesh(pistonGeo, accentMat);
    piston.position.set(sx * 0.92, 0.64, -0.06);
    torsoGroup.add(piston);
  }

  // Guanti idraulici pesanti
  const armGeo = new THREE.BoxGeometry(0.16, 0.26, 0.18);
  geoms.push(armGeo);
  for (const sx of [-0.32, 0.32]) {
    const arm = new THREE.Mesh(armGeo, metalMat);
    arm.position.set(sx, 0.33, 0.08);
    torsoGroup.add(arm);
  }

  // Elmo con visiera e corna cybernetiche
  const headGeo = new THREE.BoxGeometry(0.22, 0.2, 0.22);
  const visorGeo = new THREE.BoxGeometry(0.18, 0.05, 0.04);
  const hornGeo = new THREE.ConeGeometry(0.04, 0.14, 6);
  geoms.push(headGeo, visorGeo, hornGeo);
  const head = new THREE.Mesh(headGeo, armorMat);
  head.position.set(0, 0.69, 0.04);
  torsoGroup.add(head);

  const visor = new THREE.Mesh(visorGeo, teamNeonMat);
  visor.position.set(0, 0.7, 0.15);
  torsoGroup.add(visor);

  for (const sx of [-0.09, 0.09]) {
    const horn = new THREE.Mesh(hornGeo, metalMat);
    horn.position.set(sx, 0.82, 0.06);
    horn.rotation.z = sx < 0 ? 0.35 : -0.35;
    horn.rotation.x = 0.25;
    torsoGroup.add(horn);
  }

  ambientParts.push({
    object: chestCore,
    update: (elapsed) => {
      teamNeonMat.emissiveIntensity = 1.3 + Math.sin(elapsed * 3.2) * 0.3;
    },
  });

  enableShadows(torsoGroup);
  return { torsoGroup, ambientParts };
}

function buildNeonElfStriker(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ClassRigRefs {
  const { armorMat, trimMat, teamNeonMat, accentMat } = createMaterials(
    team,
    0x00ffa3,
    mats,
  );
  const torsoGroup = new THREE.Group();
  const ambientParts: ClassRigRefs['ambientParts'] = [];

  // Pattini olografici slanciati
  const skateGeo = new THREE.BoxGeometry(0.09, 0.06, 0.28);
  const legGeo = new THREE.CylinderGeometry(0.045, 0.05, 0.34, 8);
  geoms.push(skateGeo, legGeo);
  for (const sx of [-0.09, 0.09]) {
    const skate = new THREE.Mesh(skateGeo, teamNeonMat);
    skate.position.set(sx, 0.03, 0.02);
    torsoGroup.add(skate);

    const leg = new THREE.Mesh(legGeo, armorMat);
    leg.position.set(sx, 0.22, -0.02);
    leg.rotation.x = 0.12;
    torsoGroup.add(leg);
  }

  // Busto snello inclinato in avanti
  const bodyGeo = new THREE.CylinderGeometry(0.11, 0.08, 0.36, 8);
  geoms.push(bodyGeo);
  const body = new THREE.Mesh(bodyGeo, armorMat);
  body.position.set(0, 0.52, 0.02);
  body.rotation.x = 0.18;
  torsoGroup.add(body);

  // Scia / mantello olografico posteriore
  const scarfGeo = new THREE.BoxGeometry(0.18, 0.03, 0.42);
  geoms.push(scarfGeo);
  const scarf = new THREE.Mesh(scarfGeo, accentMat);
  scarf.position.set(0, 0.62, -0.2);
  scarf.rotation.x = -0.35;
  torsoGroup.add(scarf);

  // Testa con creste auricolari slanciate indietro
  const headGeo = new THREE.OctahedronGeometry(0.11, 1);
  const earGeo = new THREE.ConeGeometry(0.03, 0.2, 5);
  const visorGeo = new THREE.BoxGeometry(0.14, 0.04, 0.08);
  geoms.push(headGeo, earGeo, visorGeo);
  const head = new THREE.Mesh(headGeo, trimMat);
  head.position.set(0, 0.77, 0.06);
  torsoGroup.add(head);

  const visor = new THREE.Mesh(visorGeo, teamNeonMat);
  visor.position.set(0, 0.78, 0.13);
  torsoGroup.add(visor);

  for (const sx of [-0.08, 0.08]) {
    const ear = new THREE.Mesh(earGeo, teamNeonMat);
    ear.position.set(sx, 0.83, -0.04);
    ear.rotation.x = -1.05;
    ear.rotation.z = sx < 0 ? 0.25 : -0.25;
    torsoGroup.add(ear);
  }

  ambientParts.push({
    object: scarf,
    update: (elapsed) => {
      scarf.rotation.x = -0.35 + Math.sin(elapsed * 6.0) * 0.12;
      scarf.rotation.z = Math.cos(elapsed * 4.5) * 0.08;
    },
  });

  enableShadows(torsoGroup);
  return { torsoGroup, ambientParts };
}

function buildTechnomancerWeaver(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ClassRigRefs {
  const { armorMat, trimMat, teamNeonMat, accentMat } = createMaterials(
    team,
    ARENA_COLORS.arcaneViolet,
    mats,
  );
  const torsoGroup = new THREE.Group();
  const ambientParts: ClassRigRefs['ambientParts'] = [];

  // Veste cyber-mistica fluttuante
  const robeGeo = new THREE.ConeGeometry(0.22, 0.56, 6);
  const chestGeo = new THREE.CylinderGeometry(0.12, 0.14, 0.26, 6);
  geoms.push(robeGeo, chestGeo);

  const robe = new THREE.Mesh(robeGeo, armorMat);
  robe.position.set(0, 0.34, 0);
  torsoGroup.add(robe);

  const chest = new THREE.Mesh(chestGeo, trimMat);
  chest.position.set(0, 0.56, 0);
  torsoGroup.add(chest);

  // Alone olografico dorsale
  const haloGeo = new THREE.TorusGeometry(0.24, 0.022, 8, 6);
  geoms.push(haloGeo);
  const halo = new THREE.Mesh(haloGeo, accentMat);
  halo.position.set(0, 0.66, -0.14);
  torsoGroup.add(halo);

  // Scettro/emettitore tecnomante
  const staffGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.72, 6);
  const orbGeo = new THREE.OctahedronGeometry(0.075, 0);
  geoms.push(staffGeo, orbGeo);
  const staff = new THREE.Mesh(staffGeo, trimMat);
  staff.position.set(0.23, 0.44, 0.08);
  staff.rotation.x = 0.14;
  torsoGroup.add(staff);

  const staffOrb = new THREE.Mesh(orbGeo, teamNeonMat);
  staffOrb.position.set(0.23, 0.83, 0.13);
  torsoGroup.add(staffOrb);

  // Testa con cappuccio tech
  const headGeo = new THREE.OctahedronGeometry(0.11, 0);
  geoms.push(headGeo);
  const head = new THREE.Mesh(headGeo, armorMat);
  head.position.set(0, 0.77, 0.02);
  torsoGroup.add(head);

  const eyeSlitGeo = new THREE.BoxGeometry(0.13, 0.035, 0.05);
  geoms.push(eyeSlitGeo);
  const eyeSlit = new THREE.Mesh(eyeSlitGeo, teamNeonMat);
  eyeSlit.position.set(0, 0.77, 0.1);
  torsoGroup.add(eyeSlit);

  // 2 nano-cubi orbitanti
  const cubeGeo = new THREE.BoxGeometry(0.065, 0.065, 0.065);
  geoms.push(cubeGeo);
  const orbitGroup = new THREE.Group();
  orbitGroup.position.set(0, 0.56, 0);
  for (const angle of [0, Math.PI]) {
    const cube = new THREE.Mesh(cubeGeo, accentMat);
    cube.position.set(Math.cos(angle) * 0.3, 0, Math.sin(angle) * 0.3);
    orbitGroup.add(cube);
  }
  torsoGroup.add(orbitGroup);

  ambientParts.push({
    object: halo,
    update: (elapsed) => {
      halo.rotation.z = elapsed * 1.1;
      orbitGroup.rotation.y = elapsed * 2.2;
      staffOrb.rotation.y = -elapsed * 2.5;
      staffOrb.position.y = 0.83 + Math.sin(elapsed * 3.4) * 0.035;
    },
  });

  enableShadows(torsoGroup);
  return { torsoGroup, ambientParts };
}

function buildChromeDwarfWarden(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ClassRigRefs {
  const { armorMat, trimMat, metalMat, teamNeonMat, accentMat } = createMaterials(
    team,
    0xffb300,
    mats,
  );
  const torsoGroup = new THREE.Group();
  const ambientParts: ClassRigRefs['ambientParts'] = [];

  // Stivali magnetici compatti
  const bootGeo = new THREE.BoxGeometry(0.17, 0.14, 0.22);
  geoms.push(bootGeo);
  for (const sx of [-0.13, 0.13]) {
    const boot = new THREE.Mesh(bootGeo, metalMat);
    boot.position.set(sx, 0.07, 0);
    torsoGroup.add(boot);
  }

  // Corpo largo e basso da ancora difensiva
  const bodyGeo = new THREE.CylinderGeometry(0.24, 0.22, 0.34, 8);
  geoms.push(bodyGeo);
  const body = new THREE.Mesh(bodyGeo, armorMat);
  body.position.set(0, 0.3, 0);
  torsoGroup.add(body);

  // Scudo torre esagonale frontale
  const shieldGeo = new THREE.BoxGeometry(0.32, 0.44, 0.06);
  const shieldCoreGeo = new THREE.BoxGeometry(0.16, 0.26, 0.025);
  geoms.push(shieldGeo, shieldCoreGeo);
  const shieldGroup = new THREE.Group();
  shieldGroup.position.set(-0.22, 0.33, 0.18);
  shieldGroup.rotation.y = 0.35;

  const shieldPlate = new THREE.Mesh(shieldGeo, trimMat);
  const shieldCore = new THREE.Mesh(shieldCoreGeo, teamNeonMat);
  shieldCore.position.z = 0.035;
  shieldGroup.add(shieldPlate, shieldCore);
  torsoGroup.add(shieldGroup);

  // Elmo pesante con griglia barba cromata
  const helmGeo = new THREE.CylinderGeometry(0.14, 0.16, 0.18, 8);
  const beardGeo = new THREE.BoxGeometry(0.18, 0.14, 0.09);
  const visorGeo = new THREE.BoxGeometry(0.16, 0.045, 0.05);
  geoms.push(helmGeo, beardGeo, visorGeo);

  const helm = new THREE.Mesh(helmGeo, metalMat);
  helm.position.set(0, 0.54, 0);
  torsoGroup.add(helm);

  const beard = new THREE.Mesh(beardGeo, accentMat);
  beard.position.set(0, 0.45, 0.13);
  torsoGroup.add(beard);

  const visor = new THREE.Mesh(visorGeo, teamNeonMat);
  visor.position.set(0, 0.55, 0.14);
  torsoGroup.add(visor);

  ambientParts.push({
    object: shieldGroup,
    update: (elapsed) => {
      accentMat.emissiveIntensity = 1.0 + Math.sin(elapsed * 2.5) * 0.25;
    },
  });

  enableShadows(torsoGroup);
  return { torsoGroup, ambientParts };
}

function buildValkyrieJetBlitzer(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ClassRigRefs {
  const { armorMat, trimMat, metalMat, teamNeonMat, accentMat } = createMaterials(
    team,
    0xff3d7f,
    mats,
  );
  const torsoGroup = new THREE.Group();
  const ambientParts: ClassRigRefs['ambientParts'] = [];

  // Stance aerea sollevata con gambe slanciate
  const legGeo = new THREE.CylinderGeometry(0.05, 0.04, 0.34, 8);
  geoms.push(legGeo);
  for (const sx of [-0.09, 0.09]) {
    const leg = new THREE.Mesh(legGeo, armorMat);
    leg.position.set(sx, 0.24, 0);
    torsoGroup.add(leg);
  }

  const chestGeo = new THREE.CylinderGeometry(0.14, 0.1, 0.32, 8);
  geoms.push(chestGeo);
  const chest = new THREE.Mesh(chestGeo, trimMat);
  chest.position.set(0, 0.55, 0.02);
  torsoGroup.add(chest);

  // Jetpack con doppie ali a V e ugelli luminosi
  const wingGeo = new THREE.BoxGeometry(0.36, 0.08, 0.05);
  const thrusterGeo = new THREE.ConeGeometry(0.055, 0.15, 8);
  geoms.push(wingGeo, thrusterGeo);
  const wingsGroup = new THREE.Group();
  wingsGroup.position.set(0, 0.62, -0.14);

  for (const sx of [-1, 1]) {
    const wing = new THREE.Mesh(wingGeo, armorMat);
    wing.position.set(sx * 0.22, 0.08, 0);
    wing.rotation.z = sx * 0.42;
    wing.rotation.y = sx * -0.25;
    wingsGroup.add(wing);

    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.04, 0.04), teamNeonMat);
    tip.position.set(sx * 0.36, 0.15, -0.03);
    tip.rotation.z = sx * 0.42;
    wingsGroup.add(tip);
    geoms.push(tip.geometry);

    const thruster = new THREE.Mesh(thrusterGeo, accentMat);
    thruster.position.set(sx * 0.09, -0.06, -0.02);
    thruster.rotation.x = Math.PI;
    wingsGroup.add(thruster);
  }
  torsoGroup.add(wingsGroup);

  // Lancia d'intercettazione sul braccio destro
  const lanceGeo = new THREE.ConeGeometry(0.045, 0.52, 6);
  geoms.push(lanceGeo);
  const lance = new THREE.Mesh(lanceGeo, metalMat);
  lance.position.set(0.22, 0.52, 0.18);
  lance.rotation.x = Math.PI / 2 - 0.15;
  torsoGroup.add(lance);

  // Elmo alato Valkyrie
  const headGeo = new THREE.SphereGeometry(0.11, 10, 10);
  const crestGeo = new THREE.BoxGeometry(0.04, 0.14, 0.18);
  geoms.push(headGeo, crestGeo);
  const head = new THREE.Mesh(headGeo, armorMat);
  head.position.set(0, 0.8, 0.03);
  torsoGroup.add(head);

  const crest = new THREE.Mesh(crestGeo, teamNeonMat);
  crest.position.set(0, 0.9, 0.01);
  torsoGroup.add(crest);

  ambientParts.push({
    object: wingsGroup,
    update: (elapsed) => {
      wingsGroup.position.y = 0.62 + Math.sin(elapsed * 5.0) * 0.025;
      accentMat.emissiveIntensity = 1.25 + Math.sin(elapsed * 8.0) * 0.45;
    },
  });

  enableShadows(torsoGroup);
  return { torsoGroup, ambientParts };
}

function buildSynthGoblinQB(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ClassRigRefs {
  const { armorMat, trimMat, metalMat, teamNeonMat, accentMat } = createMaterials(
    team,
    0x00ffa3,
    mats,
  );
  const torsoGroup = new THREE.Group();
  const ambientParts: ClassRigRefs['ambientParts'] = [];

  // Stature minuta e agile
  const legGeo = new THREE.BoxGeometry(0.09, 0.2, 0.11);
  geoms.push(legGeo);
  for (const sx of [-0.08, 0.08]) {
    const leg = new THREE.Mesh(legGeo, armorMat);
    leg.position.set(sx, 0.1, 0);
    torsoGroup.add(leg);
  }

  const bodyGeo = new THREE.BoxGeometry(0.24, 0.24, 0.18);
  const packGeo = new THREE.BoxGeometry(0.18, 0.2, 0.12);
  geoms.push(bodyGeo, packGeo);
  const body = new THREE.Mesh(bodyGeo, trimMat);
  body.position.set(0, 0.31, 0);
  torsoGroup.add(body);

  const pack = new THREE.Mesh(packGeo, metalMat);
  pack.position.set(0, 0.34, -0.14);
  torsoGroup.add(pack);

  // Mag-Cannon asimmetrico sul braccio destro con anelli energetici
  const cannonGroup = new THREE.Group();
  cannonGroup.position.set(0.2, 0.34, 0.12);
  const barrelGeo = new THREE.CylinderGeometry(0.06, 0.07, 0.36, 8);
  const coilGeo = new THREE.TorusGeometry(0.072, 0.015, 6, 14);
  geoms.push(barrelGeo, coilGeo);

  const barrel = new THREE.Mesh(barrelGeo, metalMat);
  barrel.rotation.x = Math.PI / 2;
  cannonGroup.add(barrel);

  const coilA = new THREE.Mesh(coilGeo, accentMat);
  coilA.position.z = 0.06;
  const coilB = new THREE.Mesh(coilGeo, teamNeonMat);
  coilB.position.z = 0.14;
  cannonGroup.add(coilA, coilB);
  torsoGroup.add(cannonGroup);

  // Testa goblin con visore multi-lente e orecchie/antenne lunghe
  const headGeo = new THREE.BoxGeometry(0.18, 0.16, 0.17);
  const earGeo = new THREE.ConeGeometry(0.032, 0.18, 5);
  const goggleGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.05, 8);
  geoms.push(headGeo, earGeo, goggleGeo);

  const head = new THREE.Mesh(headGeo, armorMat);
  head.position.set(0, 0.51, 0.03);
  torsoGroup.add(head);

  for (const sx of [-0.14, 0.14]) {
    const ear = new THREE.Mesh(earGeo, trimMat);
    ear.position.set(sx, 0.54, -0.02);
    ear.rotation.z = sx < 0 ? 1.15 : -1.15;
    torsoGroup.add(ear);
  }

  for (const sx of [-0.048, 0.048]) {
    const goggle = new THREE.Mesh(goggleGeo, accentMat);
    goggle.position.set(sx, 0.53, 0.12);
    goggle.rotation.x = Math.PI / 2;
    torsoGroup.add(goggle);
  }

  ambientParts.push({
    object: cannonGroup,
    update: (elapsed) => {
      accentMat.emissiveIntensity = 1.2 + Math.sin(elapsed * 6.5) * 0.45;
    },
  });

  enableShadows(torsoGroup);
  return { torsoGroup, ambientParts };
}

function buildClassRig(
  classId: ClassId,
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ClassRigRefs {
  switch (classId) {
    case 'CYBER_ORC_ENFORCER':
      return buildCyberOrcEnforcer(team, geoms, mats);
    case 'NEON_ELF_STRIKER':
      return buildNeonElfStriker(team, geoms, mats);
    case 'TECHNOMANCER_WEAVER':
      return buildTechnomancerWeaver(team, geoms, mats);
    case 'CHROME_DWARF_WARDEN':
      return buildChromeDwarfWarden(team, geoms, mats);
    case 'VALKYRIE_JET_BLITZER':
      return buildValkyrieJetBlitzer(team, geoms, mats);
    case 'SYNTH_GOBLIN_QB':
      return buildSynthGoblinQB(team, geoms, mats);
  }
}

/**
 * Crea la mesh 3D procedurale di una Bandiera Energetica (Ciano per PLAYER, Cremisi per AI).
 */
export function createFlagMesh(ownerTeam: TeamId): FlagVisualHandle {
  const root = new THREE.Group();
  root.name = `flag-${ownerTeam.toLowerCase()}`;

  const color = ownerTeam === 'PLAYER' ? ARENA_COLORS.playerNeon : ARENA_COLORS.aiNeon;
  const geoms: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const emitterGeo = new THREE.CylinderGeometry(0.14, 0.18, 0.08, 8);
  const poleGeo = new THREE.CylinderGeometry(0.025, 0.032, 1.12, 8);
  const bannerGeo = new THREE.PlaneGeometry(0.54, 0.34, 6, 2);
  const gemGeo = new THREE.OctahedronGeometry(0.1, 0);
  const ringGeo = new THREE.RingGeometry(0.24, 0.3, 24).rotateX(-Math.PI / 2);
  geoms.push(emitterGeo, poleGeo, bannerGeo, gemGeo, ringGeo);

  const emitterMat = new THREE.MeshStandardMaterial({
    color: 0x162238,
    metalness: 0.8,
    roughness: 0.25,
  });
  const poleMat = new THREE.MeshStandardMaterial({
    color: 0xa6bdd8,
    metalness: 0.88,
    roughness: 0.18,
  });
  const bannerMat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 1.55,
    transparent: true,
    opacity: 0.86,
    side: THREE.DoubleSide,
  });
  const gemMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: color,
    emissiveIntensity: 2.2,
  });
  const ringMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  mats.push(emitterMat, poleMat, bannerMat, gemMat, ringMat);

  const floatingGroup = new THREE.Group();
  root.add(floatingGroup);

  const emitter = new THREE.Mesh(emitterGeo, emitterMat);
  emitter.position.y = 0.04;
  emitter.castShadow = true;
  floatingGroup.add(emitter);

  const pole = new THREE.Mesh(poleGeo, poleMat);
  pole.position.y = 0.6;
  pole.castShadow = true;
  floatingGroup.add(pole);

  const banner = new THREE.Mesh(bannerGeo, bannerMat);
  banner.position.set(0.28, 0.92, 0);
  floatingGroup.add(banner);

  const gem = new THREE.Mesh(gemGeo, gemMat);
  gem.position.y = 1.24;
  floatingGroup.add(gem);

  const auraRing = new THREE.Mesh(ringGeo, ringMat);
  auraRing.position.y = 0.025;
  root.add(auraRing);

  const rawPosAttr = bannerGeo.getAttribute('position');
  const posAttr =
    rawPosAttr instanceof THREE.BufferAttribute ? rawPosAttr : null;
  const basePositions = posAttr ? Float32Array.from(posAttr.array) : new Float32Array(0);
  let status: FlagStatus = 'AT_BASE';

  return {
    root,
    ownerTeam,
    setWorldPosition: (pos) => {
      root.position.copy(pos);
    },
    setStatus: (nextStatus) => {
      status = nextStatus;
      // Quando trasportata da un atleta viene nascosta la copia a terra (il portatore mostra lo stendardo olografico)
      root.visible = nextStatus !== 'CARRIED';
      ringMat.opacity = nextStatus === 'DROPPED' ? 0.8 : 0.45;
    },
    update: (elapsed) => {
      if (!root.visible) return;
      floatingGroup.position.y =
        status === 'DROPPED' ? 0.08 + Math.sin(elapsed * 4.2) * 0.05 : Math.sin(elapsed * 2.4) * 0.03;
      floatingGroup.rotation.z = status === 'DROPPED' ? 0.14 : 0;
      gem.rotation.y = elapsed * 2.2;
      auraRing.scale.setScalar(1 + Math.sin(elapsed * 3.8) * 0.08);

      // Onda olografica sul drappo
      if (posAttr) {
        for (let i = 0; i < posAttr.count; i++) {
          const bx = basePositions[i * 3] ?? 0;
          const wave = Math.sin(elapsed * 6.5 - bx * 7.5) * 0.045 * (bx + 0.27);
          posAttr.setZ(i, wave);
        }
        posAttr.needsUpdate = true;
      }
    },
    dispose: () => {
      for (const g of geoms) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}

/**
 * Costruisce il modello 3D procedurale e il controller animazioni per un atleta di una delle 6 classi.
 */
export function createUnitMesh(
  classId: ClassId,
  team: TeamId,
  options: UnitVisualOptions = {},
): UnitVisualHandle {
  const root = new THREE.Group();
  root.name = `unit-${team.toLowerCase()}-${classId.toLowerCase()}`;

  const rig = new THREE.Group();
  root.add(rig);

  const geoms: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const { palette } = createMaterials(team, ARENA_COLORS.playerNeon, mats);
  const rigRefs = buildClassRig(classId, team, geoms, mats);
  rig.add(rigRefs.torsoGroup);

  // Anello base di squadra + chevron di orientamento
  const baseRingGeo = new THREE.RingGeometry(0.31, 0.37, 24).rotateX(-Math.PI / 2);
  const selectionRingGeo = new THREE.RingGeometry(0.39, 0.45, 24).rotateX(-Math.PI / 2);
  const facingChevronGeo = new THREE.ConeGeometry(0.06, 0.1, 3).rotateX(Math.PI / 2);
  geoms.push(baseRingGeo, selectionRingGeo, facingChevronGeo);

  const baseRingMat = new THREE.MeshBasicMaterial({
    color: palette.neon,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const selectionRingMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const facingMat = new THREE.MeshBasicMaterial({
    color: palette.neon,
  });
  mats.push(baseRingMat, selectionRingMat, facingMat);

  const baseRing = new THREE.Mesh(baseRingGeo, baseRingMat);
  baseRing.position.y = 0.014;
  root.add(baseRing);

  const selectionRing = new THREE.Mesh(selectionRingGeo, selectionRingMat);
  selectionRing.position.y = 0.018;
  selectionRing.visible = false;
  root.add(selectionRing);

  const facingChevron = new THREE.Mesh(facingChevronGeo, facingMat);
  facingChevron.position.set(0, 0.02, 0.38);
  rig.add(facingChevron);

  // Stendardo e aura olografica per Portatore di Bandiera (usa il colore della bandiera nemica catturata!)
  const flagMount = new THREE.Group();
  flagMount.visible = false;
  rig.add(flagMount);

  const holoPoleGeo = new THREE.CylinderGeometry(0.018, 0.022, 0.72, 6);
  const holoBannerGeo = new THREE.PlaneGeometry(0.42, 0.25);
  const holoAuraGeo = new THREE.RingGeometry(0.38, 0.46, 24).rotateX(-Math.PI / 2);
  geoms.push(holoPoleGeo, holoBannerGeo, holoAuraGeo);

  const holoBannerMat = new THREE.MeshStandardMaterial({
    color: palette.enemyNeon,
    emissive: palette.enemyNeon,
    emissiveIntensity: 2.0,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
  });
  const holoAuraMat = new THREE.MeshBasicMaterial({
    color: palette.enemyNeon,
    transparent: true,
    opacity: 0.7,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  mats.push(holoBannerMat, holoAuraMat);

  const holoPole = new THREE.Mesh(holoPoleGeo, holoBannerMat);
  holoPole.position.set(-0.12, 0.88, -0.18);
  flagMount.add(holoPole);

  const holoBanner = new THREE.Mesh(holoBannerGeo, holoBannerMat);
  holoBanner.position.set(0.1, 1.09, -0.18);
  flagMount.add(holoBanner);

  const holoAura = new THREE.Mesh(holoAuraGeo, holoAuraMat);
  holoAura.position.y = 0.022;
  root.add(holoAura);
  holoAura.visible = false;

  // Indicatore di stato attivazione IGOUGO (READY = attivo, PARTIAL = 1 azione rimasta, EXHAUSTED = agito)
  const readyPipGeo = new THREE.OctahedronGeometry(0.065, 0);
  geoms.push(readyPipGeo);
  const readyPipMat = new THREE.MeshStandardMaterial({
    color: palette.neon,
    emissive: palette.neon,
    emissiveIntensity: 1.9,
    roughness: 0.2,
  });
  mats.push(readyPipMat);
  const readyPip = new THREE.Mesh(readyPipGeo, readyPipMat);
  readyPip.position.set(0, 1.18, 0);
  root.add(readyPip);

  // Stato di animazione
  let isSelected = false;
  let isKnockedDown = Boolean(options.isKnockedDown);
  let actionStatus: UnitActionStatus = 'READY';
  let isExhausted = false;
  let isKO = Boolean(options.isKO);
  let hasFlag = Boolean(options.hasFlag);

  const activeTweens: ActiveTween[] = [];
  const moveQueue: MoveSegment[] = [];
  let currentMoveSegment: { segment: MoveSegment; elapsed: number } | null = null;
  let moveCompleteCallback: (() => void) | undefined;

  const syncFlagVisibility = (): void => {
    const show = hasFlag && !isKO;
    flagMount.visible = show;
    holoAura.visible = show;
  };

  const syncReadyIndicator = (): void => {
    if (isKO || isKnockedDown || actionStatus === 'EXHAUSTED') {
      readyPip.visible = false;
    } else {
      readyPip.visible = true;
      const pipColor = actionStatus === 'PARTIAL' ? ARENA_COLORS.amberWarn : palette.neon;
      readyPipMat.color.setHex(pipColor);
      readyPipMat.emissive.setHex(pipColor);
    }
    baseRingMat.color.setHex(
      actionStatus === 'EXHAUSTED' ? 0x4b5c78 : actionStatus === 'PARTIAL' ? ARENA_COLORS.amberWarn : palette.neon,
    );
    baseRingMat.opacity = actionStatus === 'EXHAUSTED' ? 0.28 : 0.85;
  };

  const applyImmediateKnockdownPose = (down: boolean): void => {
    rig.rotation.x = down ? -Math.PI * 0.44 : 0;
    rig.position.y = down ? 0.14 : 0;
  };

  const setGridPosition = (coord: GridCoord, elevation: TileData['elevation']): void => {
    const world = gridToWorld(coord, elevation, 0);
    root.position.copy(world);
    root.userData.coord = { x: coord.x, z: coord.z };
  };

  const setFacingDirection = (dx: number, dz: number): void => {
    if (dx === 0 && dz === 0) return;
    rig.rotation.y = Math.atan2(dx, dz);
  };

  // Stato iniziale
  if (options.coord) {
    setGridPosition(options.coord, options.elevation ?? 0);
  }
  setFacingDirection(team === 'PLAYER' ? 1 : -1, 0);
  syncFlagVisibility();
  syncReadyIndicator();
  applyImmediateKnockdownPose(isKnockedDown);
  root.visible = !isKO;

  const pushTween = (
    duration: number,
    onUpdate: (t: number) => void,
    onComplete?: () => void,
  ): void => {
    activeTweens.push({
      elapsed: 0,
      duration: Math.max(duration, 0.01),
      onUpdate,
      onComplete,
    });
  };

  return {
    root,
    classId,
    team,
    setGridPosition,
    setFacingDirection,
    setSelected: (selected) => {
      isSelected = selected;
      selectionRing.visible = selected && !isKO;
    },
    setHasFlag: (carrying) => {
      hasFlag = carrying;
      syncFlagVisibility();
    },
    setKnockedDown: (down, immediate = false) => {
      if (isKnockedDown === down && !immediate) return;
      isKnockedDown = down;
      syncReadyIndicator();
      if (immediate) {
        applyImmediateKnockdownPose(down);
        return;
      }
      const startRotX = rig.rotation.x;
      const endRotX = down ? -Math.PI * 0.44 : 0;
      const startY = rig.position.y;
      const endY = down ? 0.14 : 0;

      pushTween(0.26, (rawT) => {
        const t = 1 - Math.pow(1 - rawT, 3);
        rig.rotation.x = THREE.MathUtils.lerp(startRotX, endRotX, t);
        rig.position.y = THREE.MathUtils.lerp(startY, endY, t);
      });
    },
    setActionStatus: (status) => {
      actionStatus = status;
      isExhausted = status === 'EXHAUSTED';
      syncReadyIndicator();
    },
    setExhausted: (exhausted) => {
      actionStatus = exhausted ? 'EXHAUSTED' : 'READY';
      isExhausted = exhausted;
      syncReadyIndicator();
    },
    setKO: (ko) => {
      isKO = ko;
      root.visible = !ko;
      selectionRing.visible = isSelected && !ko;
      syncFlagVisibility();
      syncReadyIndicator();
    },
    playMovePath: (origin, originElevation, steps, onComplete) => {
      moveQueue.length = 0;
      currentMoveSegment = null;
      moveCompleteCallback = onComplete;

      if (steps.length === 0) {
        onComplete?.();
        return;
      }

      let prevPos = gridToWorld(origin, originElevation, 0);
      let prevElev = originElevation;

      for (const step of steps) {
        const nextPos = gridToWorld(step.coord, step.elevation, 0);
        const elevDelta = Math.abs(step.elevation - prevElev);
        const isWarp = step.moveKind === 'WARP_CONDUIT';
        const isJump = step.moveKind === 'JUMP_PAD';
        const arcHeight = isJump
          ? 1.05 + elevDelta * 0.2
          : isWarp
            ? 0
            : elevDelta > 0
              ? 0.32 + elevDelta * 0.16
              : 0.08;
        const duration = isJump ? 0.34 : isWarp ? 0.2 : 0.18 + elevDelta * 0.04;

        moveQueue.push({
          from: prevPos,
          to: nextPos,
          duration,
          arcHeight,
          isWarp,
        });
        prevPos = nextPos;
        prevElev = step.elevation;
      }
    },
    playLeapTo: (fromWorld, toWorld, arcHeight = 1.05, duration = 0.34, onComplete) => {
      root.position.copy(fromWorld);
      setFacingDirection(toWorld.x - fromWorld.x, toWorld.z - fromWorld.z);
      pushTween(
        duration,
        (rawT) => {
          const t = rawT;
          root.position.lerpVectors(fromWorld, toWorld, t);
          root.position.y += Math.sin(t * Math.PI) * arcHeight;
        },
        onComplete,
      );
    },
    playStrike: (targetWorldPos, onComplete) => {
      const originPos = root.position.clone();
      const dx = targetWorldPos.x - originPos.x;
      const dz = targetWorldPos.z - originPos.z;
      setFacingDirection(dx, dz);

      const dir = new THREE.Vector3(dx, 0, dz);
      if (dir.lengthSq() > 1e-5) {
        dir.normalize().multiplyScalar(0.32);
      }

      pushTween(
        0.26,
        (t) => {
          const punch = t < 0.45 ? t / 0.45 : 1 - (t - 0.45) / 0.55;
          rigRefs.torsoGroup.position.set(dir.x * punch, 0, dir.z * punch);
          rigRefs.torsoGroup.rotation.x = punch * 0.22;
        },
        () => {
          rigRefs.torsoGroup.position.set(0, 0, 0);
          rigRefs.torsoGroup.rotation.x = 0;
          onComplete?.();
        },
      );
    },
    playHitKnockback: (toWorldPos, fallArc = 0.22, onComplete) => {
      const fromPos = root.position.clone();
      pushTween(
        0.28,
        (rawT) => {
          const eased = 1 - Math.pow(1 - rawT, 2);
          root.position.lerpVectors(fromPos, toWorldPos, eased);
          root.position.y += Math.sin(rawT * Math.PI) * fallArc;
          rigRefs.torsoGroup.rotation.z = Math.sin(rawT * Math.PI * 3) * 0.12;
        },
        () => {
          rigRefs.torsoGroup.rotation.z = 0;
          onComplete?.();
        },
      );
    },
    update: (deltaSeconds, elapsedSeconds) => {
      if (isKO) return;

      // 1. Avanzamento percorso passo-passo con parabola sui dislivelli/salti
      if (!currentMoveSegment && moveQueue.length > 0) {
        const nextSeg = moveQueue.shift()!;
        currentMoveSegment = { segment: nextSeg, elapsed: 0 };
        setFacingDirection(
          nextSeg.to.x - nextSeg.from.x,
          nextSeg.to.z - nextSeg.from.z,
        );
      }

      if (currentMoveSegment) {
        currentMoveSegment.elapsed += deltaSeconds;
        const { segment } = currentMoveSegment;
        const rawT = Math.min(currentMoveSegment.elapsed / segment.duration, 1);

        if (segment.isWarp) {
          if (rawT < 0.5) {
            root.position.copy(segment.from);
            rig.scale.setScalar(Math.max(0.05, 1 - rawT * 2));
          } else {
            root.position.copy(segment.to);
            rig.scale.setScalar(Math.max(0.05, (rawT - 0.5) * 2));
          }
        } else {
          root.position.lerpVectors(segment.from, segment.to, rawT);
          root.position.y += Math.sin(rawT * Math.PI) * segment.arcHeight;
        }

        if (rawT >= 1) {
          root.position.copy(segment.to);
          rig.scale.setScalar(1);
          currentMoveSegment = null;
          if (moveQueue.length === 0) {
            const cb = moveCompleteCallback;
            moveCompleteCallback = undefined;
            cb?.();
          }
        }
      }

      // 2. Tween attivi (knockdown, lunge, spinta, balzi)
      for (let i = activeTweens.length - 1; i >= 0; i--) {
        const tween = activeTweens[i]!;
        tween.elapsed += deltaSeconds;
        const t = Math.min(tween.elapsed / tween.duration, 1);
        tween.onUpdate(t);
        if (t >= 1) {
          activeTweens.splice(i, 1);
          tween.onComplete?.();
        }
      }

      // 3. Respirazione idle + dettagli ambientali di classe
      if (!isKnockedDown) {
        const breathSpeed = isExhausted ? 1.5 : 2.8;
        const breathAmp = isExhausted ? 0.012 : 0.025;
        const breath = Math.sin(elapsedSeconds * breathSpeed);
        rigRefs.torsoGroup.position.y = breath * breathAmp;
        rigRefs.torsoGroup.scale.y = 1 + breath * 0.018;

        for (const part of rigRefs.ambientParts) {
          part.update(elapsedSeconds);
        }
      }

      // 4. Aura selezione, readiness pip & stendardo Portatore di Bandiera
      if (readyPip.visible) {
        readyPip.rotation.y = elapsedSeconds * 2.6;
        readyPip.position.y = 1.18 + Math.sin(elapsedSeconds * 4.0) * 0.04;
      }
      if (isSelected) {
        selectionRing.scale.setScalar(1 + Math.sin(elapsedSeconds * 5.2) * 0.06);
      }
      if (hasFlag) {
        holoAura.scale.setScalar(1 + Math.sin(elapsedSeconds * 4.5) * 0.08);
        holoBanner.rotation.y = Math.sin(elapsedSeconds * 4.2) * 0.16;
      }
    },
    dispose: () => {
      for (const g of geoms) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}

export function getUnitWorldSurfaceY(elevation: TileData['elevation']): number {
  return getTileSurfaceY(elevation);
}

/**
 * Crea la silhouette olografica semitrasparente per l'abilità Mirage Decoy.
 */
export function createMirageDecoyMesh(team: TeamId): DecoyVisualHandle {
  const root = new THREE.Group();
  root.name = `mirage-decoy-${team.toLowerCase()}`;
  const color = team === 'PLAYER' ? ARENA_COLORS.playerNeon : ARENA_COLORS.aiNeon;

  const geoms: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const ringGeo = new THREE.RingGeometry(0.3, 0.39, 24).rotateX(-Math.PI / 2);
  const bodyGeo = new THREE.CylinderGeometry(0.14, 0.24, 0.72, 8);
  const headGeo = new THREE.OctahedronGeometry(0.16, 0);
  const bladeGeo = new THREE.BoxGeometry(0.06, 0.42, 0.12);
  geoms.push(ringGeo, bodyGeo, headGeo, bladeGeo);

  const ringMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.68,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const holoMat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 1.85,
    transparent: true,
    opacity: 0.46,
    wireframe: false,
    roughness: 0.2,
  });
  const wireMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.32,
    wireframe: true,
  });
  mats.push(ringMat, holoMat, wireMat);

  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.02;
  root.add(ring);

  const figure = new THREE.Group();
  root.add(figure);

  const body = new THREE.Mesh(bodyGeo, holoMat);
  body.position.y = 0.4;
  figure.add(body);

  const bodyWire = new THREE.Mesh(bodyGeo, wireMat);
  bodyWire.position.y = 0.4;
  bodyWire.scale.setScalar(1.03);
  figure.add(bodyWire);

  const head = new THREE.Mesh(headGeo, holoMat);
  head.position.y = 0.92;
  figure.add(head);

  const finL = new THREE.Mesh(bladeGeo, holoMat);
  finL.position.set(-0.22, 0.56, 0);
  finL.rotation.z = 0.22;
  figure.add(finL);

  const finR = new THREE.Mesh(bladeGeo, holoMat);
  finR.position.set(0.22, 0.56, 0);
  finR.rotation.z = -0.22;
  figure.add(finR);

  return {
    root,
    setGridPosition: (coord, elevation) => {
      root.position.copy(gridToWorld(coord, elevation, 0));
      root.userData.coord = { x: coord.x, z: coord.z };
    },
    update: (elapsed) => {
      const flicker = 0.38 + Math.sin(elapsed * 11) * 0.09 + Math.sin(elapsed * 23) * 0.05;
      holoMat.opacity = flicker;
      figure.position.y = Math.sin(elapsed * 3.5) * 0.04;
      figure.rotation.y = elapsed * 0.9;
      ring.scale.setScalar(1 + Math.sin(elapsed * 4.5) * 0.06);
    },
    dispose: () => {
      for (const g of geoms) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}
