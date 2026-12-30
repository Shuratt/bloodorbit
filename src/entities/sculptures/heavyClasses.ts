import * as THREE from 'three';
import type { TeamId } from '../../types/game';
import {
  type ArticulatedRig,
  attachLayeredPauldron,
  attachSegmentedHorn,
  buildSculptedHelm,
  createArticulatedSkeleton,
  createAthleteMaterials,
  createBeveledPlate,
  createSplineLathePart,
  createTubePart,
  enableRigShadows,
  trackGeo,
} from './types';

/**
 * 1. Krag "Piston" Ironjaw (`enforcer_krag_piston`)
 * Cyber-Orc Enforcer: postura da pugile corazzato, busto a V massiccio con pistoni dorsali,
 * guanti pneumatici oversize, zanne cromate e visore incassato ad alta intensità.
 */
export function buildKragPistonRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0x7a8fa8,
      polymerHex: 0x222c3c,
      secondaryHex: 0xb86f3b,
      secondaryMetalness: 0.86,
      secondaryRoughness: 0.56,
      secondaryClearcoat: 0.36,
      accentHex: 0xff7a29,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.33,
      hipSpread: 0.148,
      legRadius: 0.068,
      legLength: 0.36,
      torsoHeight: 0.36,
      torsoRadius: 0.168,
      shoulderWidth: 0.27,
      shoulderY: 0.3,
      armRadius: 0.056,
      armLength: 0.34,
      headY: 0.4,
      tassetScale: 1.22,
      pelvisRotY: -0.22,
      torsoRotX: 0.16,
      torsoRotY: 0.26,
      headRotX: -0.1,
      headRotY: -0.14,
      leftArmRotX: -0.58,
      leftArmRotZ: -0.24,
      leftElbowRotX: -0.92,
      rightArmRotX: -0.34,
      rightArmRotZ: 0.26,
      rightElbowRotX: -0.78,
      leftLegRotX: -0.26,
      leftLegRotZ: -0.06,
      leftKneeRotX: 0.34,
      rightLegRotX: 0.16,
      rightLegRotZ: 0.08,
      rightKneeRotX: 0.24,
    },
    m,
    geoms,
  );

  const chestPlateGeo = createBeveledPlate(
    [
      [-0.21, 0.16],
      [0.21, 0.16],
      [0.16, -0.11],
      [0, -0.165],
      [-0.16, -0.11],
    ],
    0.15,
    0.016,
    0.016,
    geoms,
  );
  const chestPlate = new THREE.Mesh(chestPlateGeo, m.titanium);
  chestPlate.position.set(0, 0.22, 0.075);
  rig.torso.add(chestPlate);

  const chestRibGeo = createBeveledPlate(
    [
      [-0.16, 0.06],
      [0.16, 0.06],
      [0.11, -0.035],
      [-0.11, -0.035],
    ],
    0.055,
    0.01,
    0.01,
    geoms,
  );
  const chestRib = new THREE.Mesh(chestRibGeo, m.secondary);
  chestRib.position.set(0, 0.28, 0.155);
  rig.torso.add(chestRib);

  const coreHousingGeo = trackGeo(new THREE.TorusGeometry(0.062, 0.018, 8, 12), geoms);
  const coreHousing = new THREE.Mesh(coreHousingGeo, m.chrome);
  coreHousing.position.set(0, 0.21, 0.168);
  rig.torso.add(coreHousing);

  const coreGemGeo = trackGeo(new THREE.CylinderGeometry(0.044, 0.044, 0.025, 10), geoms);
  const coreGem = new THREE.Mesh(coreGemGeo, m.teamNeon);
  coreGem.rotation.x = Math.PI / 2;
  coreGem.position.set(0, 0.21, 0.168);
  rig.torso.add(coreGem);

  for (const [side, arm, elbow] of [
    [-1, rig.leftArm, rig.leftElbow],
    [1, rig.rightArm, rig.rightElbow],
  ] as const) {
    attachLayeredPauldron(arm, side, 1.32, m.secondary, m.titanium, m.chrome, geoms);

    const gauntletGeo = createBeveledPlate(
      [
        [-0.062, 0.09],
        [0.062, 0.09],
        [0.086, 0.036],
        [0.074, -0.066],
        [0.044, -0.09],
        [-0.044, -0.09],
        [-0.074, -0.066],
        [-0.086, 0.036],
      ],
      0.118,
      0.012,
      0.012,
      geoms,
    );
    const gauntlet = new THREE.Mesh(gauntletGeo, m.secondary);
    gauntlet.position.set(0, -0.145, 0.028);
    elbow.add(gauntlet);

    const knuckleGeo = trackGeo(new THREE.BoxGeometry(0.118, 0.028, 0.036), geoms);
    const knuckle = new THREE.Mesh(knuckleGeo, m.blade);
    knuckle.position.set(0, -0.19, 0.105);
    elbow.add(knuckle);
  }

  const housingGeo = createSplineLathePart(
    [
      [0.008, 0],
      [0.058, 0.01],
      [0.056, 0.2],
      [0.042, 0.24],
      [0.008, 0.25],
    ],
    7,
    10,
    geoms,
  );
  const rodGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.22, 8), geoms);
  const pistons: THREE.Mesh[] = [];

  for (const side of [-1, 1] as const) {
    const housing = new THREE.Mesh(housingGeo, m.secondary);
    housing.position.set(side * 0.125, -0.04, -0.055);
    housing.rotation.z = side * -0.15;
    rig.dorsalRig.add(housing);

    const rod = new THREE.Mesh(rodGeo, m.accent);
    rod.position.set(side * 0.16, 0.19, -0.055);
    rod.rotation.z = side * -0.15;
    rig.dorsalRig.add(rod);
    pistons.push(rod);

    const hoseGeo = createTubePart(
      [
        new THREE.Vector3(side * 0.125, 0.12, -0.06),
        new THREE.Vector3(side * 0.23, 0.15, -0.01),
        new THREE.Vector3(side * 0.25, 0.01, 0.07),
      ],
      0.018,
      10,
      6,
      geoms,
    );
    rig.dorsalRig.add(new THREE.Mesh(hoseGeo, m.polymer));
  }

  buildSculptedHelm(
    rig.head,
    {
      width: 0.115,
      height: 0.195,
      depth: 0.125,
      shellMat: m.titanium,
      browMat: m.secondary,
      visorMat: m.visor,
    },
    geoms,
  );

  const jawGeo = createBeveledPlate(
    [
      [-0.095, 0.042],
      [0.095, 0.042],
      [0.078, -0.044],
      [-0.078, -0.044],
    ],
    0.095,
    0.012,
    0.012,
    geoms,
  );
  const jaw = new THREE.Mesh(jawGeo, m.secondary);
  jaw.position.set(0, 0.015, 0.088);
  rig.head.add(jaw);

  const tuskGeo = createSplineLathePart(
    [
      [0.022, 0],
      [0.018, 0.04],
      [0.01, 0.08],
      [0.002, 0.105],
    ],
    6,
    8,
    geoms,
  );
  for (const side of [-1, 1] as const) {
    const tusk = new THREE.Mesh(tuskGeo, m.chrome);
    tusk.position.set(side * 0.068, 0.032, 0.125);
    tusk.rotation.x = 0.36;
    tusk.rotation.z = side * -0.24;
    rig.head.add(tusk);
  }

  rig.ambientUpdaters.push((elapsed, isMoving) => {
    const speed = isMoving ? 10 : 3.2;
    const amp = isMoving ? 0.045 : 0.026;
    pistons[0]!.position.y = 0.19 + Math.sin(elapsed * speed) * amp;
    pistons[1]!.position.y = 0.19 + Math.sin(elapsed * speed + Math.PI) * amp;
  });

  enableRigShadows(rig.pelvis);
  return rig;
}

/**
 * 2. Vexx "Bulldozer" Gore (`enforcer_vexx_gore`)
 * Juggernaut / Bruiser: stance pesante ad ariete, corna taurine segmentate,
 * scudo-ariete sinistro e colossale Maglio Sismico runico sulla mano destra.
 */
export function buildVexxBulldozerRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0x8792a8,
      polymerHex: 0x1e2536,
      secondaryHex: 0xc25d38,
      secondaryMetalness: 0.86,
      secondaryRoughness: 0.52,
      secondaryClearcoat: 0.4,
      accentHex: 0xff3b5c,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.34,
      hipSpread: 0.168,
      legRadius: 0.074,
      legLength: 0.38,
      torsoHeight: 0.4,
      torsoRadius: 0.188,
      shoulderWidth: 0.305,
      shoulderY: 0.33,
      armRadius: 0.06,
      armLength: 0.36,
      headY: 0.44,
      tassetScale: 1.35,
      pelvisRotY: 0.18,
      torsoRotX: 0.13,
      torsoRotY: -0.22,
      headRotX: -0.08,
      headRotY: 0.16,
      leftArmRotX: -0.46,
      leftArmRotZ: -0.22,
      leftElbowRotX: -0.58,
      rightArmRotX: -0.28,
      rightArmRotZ: 0.32,
      rightElbowRotX: -0.62,
      leftLegRotX: -0.24,
      leftLegRotZ: -0.08,
      leftKneeRotX: 0.32,
      rightLegRotX: 0.18,
      rightLegRotZ: 0.09,
      rightKneeRotX: 0.24,
    },
    m,
    geoms,
  );

  const plowGeo = createBeveledPlate(
    [
      [-0.25, 0.19],
      [0.25, 0.19],
      [0.19, -0.13],
      [0, -0.21],
      [-0.19, -0.13],
    ],
    0.17,
    0.018,
    0.018,
    geoms,
  );
  const plow = new THREE.Mesh(plowGeo, m.chrome);
  plow.position.set(0, 0.23, 0.088);
  plow.rotation.x = -0.08;
  rig.torso.add(plow);

  const finGeo = createBeveledPlate(
    [
      [0, 0.075],
      [0.115, 0.04],
      [0.092, -0.06],
      [0, -0.04],
    ],
    0.032,
    0.008,
    0.008,
    geoms,
  );
  for (const side of [-1, 1] as const) {
    const fin = new THREE.Mesh(finGeo, m.secondary);
    fin.position.set(side * 0.155, 0.25, 0.175);
    fin.rotation.y = side * -0.45;
    rig.torso.add(fin);

    attachLayeredPauldron(
      side < 0 ? rig.leftArm : rig.rightArm,
      side,
      1.44,
      m.chrome,
      m.secondary,
      m.teamNeon,
      geoms,
    );
  }

  const spikeGeo = createBeveledPlate(
    [
      [-0.036, 0],
      [0.036, 0],
      [0, 0.145],
    ],
    0.038,
    0.008,
    0.008,
    geoms,
  );
  for (let i = 0; i < 4; i++) {
    const spike = new THREE.Mesh(spikeGeo, m.secondary);
    spike.position.set(0, 0.2 - i * 0.095, -0.065 - i * 0.012);
    spike.rotation.x = -0.88 - i * 0.12;
    rig.dorsalRig.add(spike);
  }

  const seismicCore = new THREE.Mesh(
    trackGeo(new THREE.OctahedronGeometry(0.085, 0), geoms),
    m.teamNeon,
  );
  seismicCore.position.set(0, 0.02, -0.14);
  rig.dorsalRig.add(seismicCore);

  const shaftGeo = createSplineLathePart(
    [
      [0.018, -0.14],
      [0.026, 0.05],
      [0.022, 0.28],
      [0.032, 0.42],
    ],
    7,
    8,
    geoms,
  );
  const shaft = new THREE.Mesh(shaftGeo, m.chrome);
  shaft.position.set(0, 0, 0.05);
  shaft.rotation.x = Math.PI / 2 - 0.18;
  rig.weaponOrRig.add(shaft);

  const hammerHeadGeo = createBeveledPlate(
    [
      [-0.105, 0.102],
      [0.105, 0.102],
      [0.168, 0.042],
      [0.168, -0.042],
      [0.105, -0.102],
      [-0.105, -0.102],
      [-0.168, -0.042],
      [-0.168, 0.042],
    ],
    0.145,
    0.015,
    0.015,
    geoms,
  );
  const hammerHead = new THREE.Mesh(hammerHeadGeo, m.secondary);
  hammerHead.position.set(0, 0.08, 0.44);
  hammerHead.rotation.x = -0.18;
  rig.weaponOrRig.add(hammerHead);

  const shockRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.115, 0.017, 8, 16), geoms),
    m.blade,
  );
  shockRing.position.set(0, 0.08, 0.44);
  shockRing.rotation.y = Math.PI / 2;
  rig.weaponOrRig.add(shockRing);

  const bucklerGeo = createBeveledPlate(
    [
      [-0.11, 0.15],
      [0.11, 0.15],
      [0.14, 0],
      [0, -0.18],
      [-0.14, 0],
    ],
    0.052,
    0.014,
    0.014,
    geoms,
  );
  const buckler = new THREE.Mesh(bucklerGeo, m.titanium);
  buckler.position.set(-0.075, -0.08, 0.085);
  buckler.rotation.y = -0.62;
  rig.leftElbow.add(buckler);

  const bucklerCore = new THREE.Mesh(
    trackGeo(new THREE.OctahedronGeometry(0.045, 0), geoms),
    m.teamNeon,
  );
  bucklerCore.position.set(-0.098, -0.08, 0.115);
  rig.leftElbow.add(bucklerCore);

  buildSculptedHelm(
    rig.head,
    {
      width: 0.118,
      height: 0.2,
      depth: 0.128,
      shellMat: m.chrome,
      browMat: m.secondary,
      visorMat: m.visor,
    },
    geoms,
  );

  for (const side of [-1, 1] as const) {
    attachSegmentedHorn(
      rig.head,
      [
        new THREE.Vector3(side * 0.095, 0.13, 0.02),
        new THREE.Vector3(side * 0.21, 0.19, 0.06),
        new THREE.Vector3(side * 0.23, 0.29, 0.13),
      ],
      0.032,
      5,
      m.secondary,
      m.chrome,
      geoms,
    );
  }

  rig.ambientUpdaters.push((elapsed) => {
    seismicCore.rotation.y = elapsed * 2.1;
    seismicCore.rotation.x = elapsed * 1.3;
    shockRing.rotation.x = elapsed * 1.5;
  });

  enableRigShadows(rig.pelvis);
  return rig;
}

/**
 * 3. Bram "Anvil" Thorek (`warden_bram_anvil`)
 * Chrome-Dwarf Warden: postura incrollabile con scudo-torre runico in avanti,
 * barba forgiata a piastre sovrapposte e arpione gravitazionale tri-artiglio.
 */
export function buildBramAnvilRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0x9aaec7,
      polymerHex: 0x222e42,
      secondaryHex: 0xd19f3e,
      secondaryMetalness: 0.88,
      secondaryRoughness: 0.5,
      secondaryClearcoat: 0.42,
      accentHex: 0xffb82e,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.25,
      hipSpread: 0.15,
      legRadius: 0.066,
      legLength: 0.28,
      torsoHeight: 0.32,
      torsoRadius: 0.178,
      shoulderWidth: 0.26,
      shoulderY: 0.26,
      armRadius: 0.052,
      armLength: 0.29,
      headY: 0.34,
      tassetScale: 1.18,
      pelvisRotY: -0.26,
      torsoRotX: 0.08,
      torsoRotY: 0.28,
      headRotX: -0.04,
      headRotY: -0.18,
      leftArmRotX: -0.52,
      leftArmRotZ: -0.12,
      leftElbowRotX: -0.78,
      rightArmRotX: -0.22,
      rightArmRotZ: 0.22,
      rightElbowRotX: -0.7,
      leftLegRotX: -0.2,
      leftLegRotZ: -0.06,
      leftKneeRotX: 0.28,
      rightLegRotX: 0.14,
      rightLegRotZ: 0.07,
      rightKneeRotX: 0.2,
    },
    m,
    geoms,
  );

  const bastionGeo = createBeveledPlate(
    [
      [-0.19, 0.14],
      [0.19, 0.14],
      [0.215, 0],
      [0.145, -0.14],
      [-0.145, -0.14],
      [-0.215, 0],
    ],
    0.165,
    0.016,
    0.016,
    geoms,
  );
  const bastion = new THREE.Mesh(bastionGeo, m.chrome);
  bastion.position.set(0, 0.18, 0.065);
  rig.torso.add(bastion);

  for (const [side, arm] of [
    [-1, rig.leftArm],
    [1, rig.rightArm],
  ] as const) {
    attachLayeredPauldron(arm, side, 1.24, m.chrome, m.secondary, m.teamNeon, geoms);
  }

  const shieldFrameGeo = createBeveledPlate(
    [
      [-0.16, 0.25],
      [0.16, 0.25],
      [0.2, 0.04],
      [0.125, -0.25],
      [-0.125, -0.25],
      [-0.2, 0.04],
    ],
    0.052,
    0.014,
    0.014,
    geoms,
  );
  const shieldGroup = new THREE.Group();
  shieldGroup.position.set(-0.08, 0.02, 0.11);
  shieldGroup.rotation.y = -0.32;
  shieldGroup.rotation.x = 0.52;

  const shieldFrame = new THREE.Mesh(shieldFrameGeo, m.chrome);
  const shieldRimGeo = createBeveledPlate(
    [
      [-0.12, 0.2],
      [0.12, 0.2],
      [0.15, 0.04],
      [0.095, -0.2],
      [-0.095, -0.2],
      [-0.15, 0.04],
    ],
    0.03,
    0.009,
    0.009,
    geoms,
  );
  const shieldRim = new THREE.Mesh(shieldRimGeo, m.secondary);
  shieldRim.position.z = 0.022;

  const shieldCoreGeo = createBeveledPlate(
    [
      [-0.068, 0.135],
      [0.068, 0.135],
      [0.088, 0],
      [0.052, -0.135],
      [-0.052, -0.135],
      [-0.088, 0],
    ],
    0.022,
    0.006,
    0.006,
    geoms,
  );
  const shieldCore = new THREE.Mesh(shieldCoreGeo, m.blade);
  shieldCore.position.z = 0.045;
  shieldGroup.add(shieldFrame, shieldRim, shieldCore);
  rig.leftElbow.add(shieldGroup);

  const barrelGeo = createSplineLathePart(
    [
      [0.018, -0.02],
      [0.058, 0.04],
      [0.046, 0.24],
      [0.072, 0.3],
      [0.022, 0.34],
    ],
    8,
    10,
    geoms,
  );
  const barrel = new THREE.Mesh(barrelGeo, m.secondary);
  barrel.position.set(0.02, 0.02, 0.02);
  barrel.rotation.x = Math.PI / 2 - 0.1;
  rig.weaponOrRig.add(barrel);

  const clawGeo = trackGeo(new THREE.ConeGeometry(0.02, 0.12, 5), geoms);
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2;
    const claw = new THREE.Mesh(clawGeo, m.blade);
    claw.position.set(
      0.02 + Math.cos(angle) * 0.05,
      0.05 + Math.sin(angle) * 0.05,
      0.34,
    );
    claw.rotation.x = Math.PI / 2;
    rig.weaponOrRig.add(claw);
  }

  const pack = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.14, 0.165, 0.22, 6), geoms),
    m.secondary,
  );
  pack.position.set(0, 0, -0.055);
  rig.dorsalRig.add(pack);

  const stasisRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.145, 0.022, 8, 18), geoms),
    m.teamNeon,
  );
  stasisRing.position.set(0, 0.02, -0.14);
  rig.dorsalRig.add(stasisRing);

  buildSculptedHelm(
    rig.head,
    {
      width: 0.122,
      height: 0.19,
      depth: 0.132,
      shellMat: m.chrome,
      browMat: m.secondary,
      visorMat: m.visor,
    },
    geoms,
  );

  const crestGeo = createBeveledPlate(
    [
      [-0.022, 0],
      [0.026, 0.02],
      [0.024, 0.12],
      [-0.04, 0.095],
      [-0.025, 0],
    ],
    0.16,
    0.008,
    0.008,
    geoms,
  );
  const crest = new THREE.Mesh(crestGeo, m.secondary);
  crest.position.set(0, 0.16, 0);
  crest.rotation.y = Math.PI / 2;
  rig.head.add(crest);

  for (let i = 0; i < 3; i++) {
    const bw = 0.092 - i * 0.018;
    const plateGeo = createBeveledPlate(
      [
        [-bw, 0.024],
        [bw, 0.024],
        [bw * 0.72, -0.032],
        [0, -0.046],
        [-bw * 0.72, -0.032],
      ],
      0.046,
      0.007,
      0.007,
      geoms,
    );
    const plate = new THREE.Mesh(plateGeo, i === 1 ? m.chrome : m.secondary);
    plate.position.set(0, 0.02 - i * 0.044, 0.12 - i * 0.008);
    plate.rotation.x = 0.12;
    rig.head.add(plate);
  }

  rig.ambientUpdaters.push((elapsed) => {
    stasisRing.rotation.z = elapsed * 1.4;
  });

  enableRigShadows(rig.pelvis);
  return rig;
}
