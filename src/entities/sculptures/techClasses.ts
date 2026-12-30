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
 * 8. Nyx-09 "Loom" Vance (`weaver_nyx_loom`)
 * Technomancer Weaver: postura fluttuante e mistica, tunica tecno-tessile stratificata,
 * cappuccio runico tri-lente, arco di 3 emettitori esagonali + Scettro Telaio giroscopico.
 */
export function buildNyxLoomRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0x8d97b3,
      polymerHex: 0x21213b,
      fabricHex: 0x281e48,
      secondaryHex: 0xcbc7d8,
      secondaryMetalness: 0.22,
      secondaryRoughness: 0.48,
      secondaryClearcoat: 0.65,
      accentHex: 0xb84dff,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.4,
      hipSpread: 0.095,
      legRadius: 0.042,
      legLength: 0.4,
      torsoHeight: 0.36,
      torsoRadius: 0.112,
      shoulderWidth: 0.195,
      shoulderY: 0.31,
      armRadius: 0.035,
      armLength: 0.32,
      headY: 0.42,
      tassetScale: 1.05,
      pelvisRotY: 0.14,
      torsoRotX: -0.04,
      torsoRotY: -0.2,
      headRotX: 0.05,
      headRotY: 0.14,
      leftArmRotX: -0.46,
      leftArmRotZ: -0.32,
      leftElbowRotX: -0.78,
      rightArmRotX: -0.38,
      rightArmRotZ: 0.22,
      rightElbowRotX: -0.66,
      leftLegRotX: -0.1,
      leftLegRotZ: -0.04,
      leftKneeRotX: 0.14,
      rightLegRotX: 0.08,
      rightLegRotZ: 0.04,
      rightKneeRotX: 0.12,
    },
    m,
    geoms,
  );

  const robeGeo = createSplineLathePart(
    [
      [0.2, -0.32],
      [0.165, -0.18],
      [0.132, -0.06],
      [0.11, 0.04],
    ],
    8,
    12,
    geoms,
  );
  const robe = new THREE.Mesh(robeGeo, m.fabric);
  robe.position.set(0, 0.015, 0);
  rig.pelvis.add(robe);

  const chestPlateGeo = createBeveledPlate(
    [
      [-0.145, 0.145],
      [0.145, 0.145],
      [0.092, -0.12],
      [-0.092, -0.12],
    ],
    0.11,
    0.014,
    0.014,
    geoms,
  );
  const chestPlate = new THREE.Mesh(chestPlateGeo, m.secondary);
  chestPlate.position.set(0, 0.22, 0.045);
  rig.torso.add(chestPlate);

  attachLayeredPauldron(rig.leftArm, -1, 0.96, m.secondary, m.titanium, m.accent, geoms);
  attachLayeredPauldron(rig.rightArm, 1, 0.96, m.secondary, m.titanium, m.accent, geoms);

  const hexEmitterGeo = trackGeo(new THREE.CylinderGeometry(0.056, 0.056, 0.032, 6), geoms);
  const hexOffsets: Array<[number, number, number]> = [
    [-0.19, 0.13, -0.05],
    [0, 0.24, -0.07],
    [0.19, 0.13, -0.05],
  ];
  const hexEmitters: THREE.Mesh[] = [];
  for (const [hx, hy, hz] of hexOffsets) {
    const hex = new THREE.Mesh(hexEmitterGeo, m.accent);
    hex.rotation.x = Math.PI / 2;
    hex.position.set(hx, hy, hz);
    rig.dorsalRig.add(hex);
    hexEmitters.push(hex);

    rig.dorsalRig.add(
      new THREE.Mesh(
        createTubePart(
          [
            new THREE.Vector3(0, 0.05, 0.02),
            new THREE.Vector3(hx * 0.62, hy * 0.7, hz * 0.4),
            new THREE.Vector3(hx, hy, hz),
          ],
          0.013,
          8,
          6,
          geoms,
        ),
        m.titanium,
      ),
    );
  }

  const orbitGroup = new THREE.Group();
  orbitGroup.position.set(0, 0.22, 0);
  rig.torso.add(orbitGroup);

  const arcaneCoreGeo = trackGeo(new THREE.IcosahedronGeometry(0.052, 0), geoms);
  for (const angle of [0, Math.PI]) {
    const core = new THREE.Mesh(arcaneCoreGeo, m.blade);
    core.position.set(Math.cos(angle) * 0.29, 0, Math.sin(angle) * 0.29);
    orbitGroup.add(core);
  }

  const staffGeo = createSplineLathePart(
    [
      [0.012, -0.26],
      [0.024, 0.08],
      [0.032, 0.34],
      [0.018, 0.4],
    ],
    8,
    10,
    geoms,
  );
  const staff = new THREE.Mesh(staffGeo, m.titanium);
  staff.position.set(0.02, 0.04, 0.04);
  staff.rotation.x = 0.28;
  rig.weaponOrRig.add(staff);

  const staffGimbal = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.078, 0.012, 8, 16), geoms),
    m.secondary,
  );
  staffGimbal.position.set(0.02, 0.42, 0.16);
  rig.weaponOrRig.add(staffGimbal);

  const staffOrb = new THREE.Mesh(
    trackGeo(new THREE.OctahedronGeometry(0.048, 0), geoms),
    m.blade,
  );
  staffOrb.position.set(0.02, 0.42, 0.16);
  rig.weaponOrRig.add(staffOrb);

  const matrix = new THREE.Mesh(
    trackGeo(new THREE.RingGeometry(0.044, 0.078, 6), geoms),
    m.holoGlow,
  );
  matrix.position.set(-0.02, -0.16, 0.085);
  matrix.rotation.y = -Math.PI / 3;
  rig.leftElbow.add(matrix);

  const hoodGeo = createSplineLathePart(
    [
      [0.098, -0.02],
      [0.125, 0.06],
      [0.12, 0.16],
      [0.082, 0.22],
      [0.008, 0.255],
    ],
    8,
    10,
    geoms,
  );
  const hood = new THREE.Mesh(hoodGeo, m.fabric);
  hood.scale.set(1.04, 1.0, 1.15);
  hood.position.set(0, 0.0, -0.02);
  rig.head.add(hood);

  const facePlateGeo = createBeveledPlate(
    [
      [-0.07, 0.01],
      [0.07, 0.01],
      [0.062, 0.155],
      [0, 0.18],
      [-0.062, 0.155],
    ],
    0.06,
    0.008,
    0.008,
    geoms,
  );
  const facePlate = new THREE.Mesh(facePlateGeo, m.secondary);
  facePlate.position.set(0, 0.01, 0.068);
  rig.head.add(facePlate);

  const triLensGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 8), geoms);
  for (const [lx, ly] of [
    [-0.034, 0.096],
    [0.034, 0.096],
    [0, 0.136],
  ] as const) {
    const lens = new THREE.Mesh(triLensGeo, m.visor);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(lx, ly, 0.095);
    rig.head.add(lens);
  }

  rig.ambientUpdaters.push((elapsed) => {
    orbitGroup.rotation.y = elapsed * 2.0;
    staffGimbal.rotation.y = elapsed * 2.6;
    staffGimbal.rotation.x = Math.sin(elapsed * 1.9) * 0.35;
    staffOrb.rotation.y = -elapsed * 3.1;
    matrix.rotation.z = -elapsed * 1.8;
    hexEmitters.forEach((hex, i) => {
      hex.rotation.y = elapsed * (i % 2 === 0 ? 1.5 : -1.5);
    });
  });

  enableRigShadows(rig.pelvis);
  return rig;
}

/**
 * 9. Zik "Spark" Ratchet (`qb_zik_ratchet`)
 * Synth-Goblin Quarterback: postura carica da lanciatore, zaino doppia bobina dinamo,
 * Mag-Cannon pesante al plasma e visore asimmetrico multi-lente.
 */
export function buildZikSparkRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0x8096b3,
      polymerHex: 0x202a3c,
      secondaryHex: 0xc27a34,
      secondaryMetalness: 0.86,
      secondaryRoughness: 0.54,
      secondaryClearcoat: 0.35,
      accentHex: 0x00ffa3,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.24,
      hipSpread: 0.096,
      legRadius: 0.04,
      legLength: 0.26,
      torsoHeight: 0.28,
      torsoRadius: 0.106,
      shoulderWidth: 0.19,
      shoulderY: 0.24,
      armRadius: 0.034,
      armLength: 0.27,
      headY: 0.34,
      tassetScale: 0.82,
      pelvisRotY: 0.28,
      torsoRotX: 0.14,
      torsoRotY: -0.32,
      headRotX: -0.08,
      headRotY: 0.24,
      leftArmRotX: -0.42,
      leftArmRotZ: -0.22,
      leftElbowRotX: -0.7,
      rightArmRotX: -0.58,
      rightArmRotZ: 0.14,
      rightElbowRotX: -0.74,
      leftLegRotX: -0.22,
      leftLegRotZ: -0.05,
      leftKneeRotX: 0.3,
      rightLegRotX: 0.18,
      rightLegRotZ: 0.06,
      rightKneeRotX: 0.22,
    },
    m,
    geoms,
  );

  const qbPadGeo = createBeveledPlate(
    [
      [-0.145, 0.095],
      [0.145, 0.095],
      [0.112, -0.075],
      [-0.112, -0.075],
    ],
    0.13,
    0.012,
    0.012,
    geoms,
  );
  const qbPad = new THREE.Mesh(qbPadGeo, m.titanium);
  qbPad.position.set(0, 0.18, 0.024);
  rig.torso.add(qbPad);

  attachLayeredPauldron(rig.leftArm, -1, 0.84, m.titanium, m.secondary, m.accent, geoms);
  attachLayeredPauldron(rig.rightArm, 1, 0.9, m.secondary, m.titanium, m.teamNeon, geoms);

  rig.dorsalRig.add(
    new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.18, 0.1), geoms), m.titanium),
  );

  const coilPillarGeo = createSplineLathePart(
    [
      [0.01, 0],
      [0.04, 0.01],
      [0.038, 0.16],
      [0.01, 0.185],
    ],
    7,
    10,
    geoms,
  );
  const coilRingGeo = trackGeo(new THREE.TorusGeometry(0.045, 0.01, 6, 12), geoms);

  for (const side of [-1, 1] as const) {
    const pillar = new THREE.Mesh(coilPillarGeo, m.secondary);
    pillar.position.set(side * 0.068, 0.02, -0.04);
    rig.dorsalRig.add(pillar);

    for (const ry of [0.06, 0.125]) {
      const ring = new THREE.Mesh(coilRingGeo, m.accent);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(side * 0.068, ry, -0.04);
      rig.dorsalRig.add(ring);
    }
  }

  rig.dorsalRig.add(
    new THREE.Mesh(
      createTubePart(
        [
          new THREE.Vector3(0.07, -0.02, -0.04),
          new THREE.Vector3(0.19, -0.04, 0.02),
          new THREE.Vector3(0.21, -0.1, 0.12),
        ],
        0.014,
        10,
        6,
        geoms,
      ),
      m.accent,
    ),
  );

  const barrelGeo = createSplineLathePart(
    [
      [0.022, -0.02],
      [0.064, 0.04],
      [0.052, 0.24],
      [0.078, 0.3],
      [0.048, 0.36],
    ],
    8,
    12,
    geoms,
  );
  const barrel = new THREE.Mesh(barrelGeo, m.chrome);
  barrel.position.set(0.02, 0.02, 0.02);
  barrel.rotation.x = Math.PI / 2;
  rig.weaponOrRig.add(barrel);

  const cannonCoilGeo = trackGeo(new THREE.TorusGeometry(0.07, 0.013, 8, 16), geoms);
  const cannonCoils: THREE.Mesh[] = [];
  for (const [idx, zPos] of [0.15, 0.24, 0.33].entries()) {
    const c = new THREE.Mesh(cannonCoilGeo, idx === 2 ? m.blade : m.accent);
    c.position.set(0.02, 0.02, zPos);
    rig.weaponOrRig.add(c);
    cannonCoils.push(c);
  }

  buildSculptedHelm(
    rig.head,
    {
      width: 0.088,
      height: 0.175,
      depth: 0.098,
      shellMat: m.titanium,
      browMat: m.secondary,
      visorMat: m.polymer,
    },
    geoms,
  );

  const goggleLargeGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 0.042, 12), geoms);
  const goggleSmallGeo = trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 0.042, 10), geoms);
  const gL = new THREE.Mesh(goggleLargeGeo, m.accent);
  gL.rotation.x = Math.PI / 2;
  gL.position.set(-0.038, 0.092, 0.095);
  const gR = new THREE.Mesh(goggleSmallGeo, m.visor);
  gR.rotation.x = Math.PI / 2;
  gR.position.set(0.038, 0.098, 0.095);
  rig.head.add(gL, gR);

  const earGeo = createBeveledPlate(
    [
      [0, 0.02],
      [0.15, 0.065],
      [0.175, 0.028],
      [0, -0.02],
    ],
    0.014,
    0.004,
    0.004,
    geoms,
  );
  for (const side of [-1, 1] as const) {
    const ear = new THREE.Mesh(earGeo, m.secondary);
    ear.position.set(side * 0.082, 0.09, -0.01);
    ear.scale.x = side;
    rig.head.add(ear);
  }

  rig.ambientUpdaters.push((elapsed) => {
    cannonCoils.forEach((c, idx) => {
      c.rotation.z = elapsed * (idx % 2 === 0 ? 3.2 : -3.2);
    });
  });

  enableRigShadows(rig.pelvis);
  return rig;
}

/**
 * 10. Mox "Trickster" Sprocket (`qb_mox_sprocket`)
 * Synth-Goblin Saboteur: postura furba ed elastica inclinata di lato,
 * corna/antenne giullare segmentate, drone Warp orbitante e doppi emettitori di fase.
 */
export function buildMoxTricksterRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0x8e9ab5,
      polymerHex: 0x222038,
      fabricHex: 0x351a4e,
      secondaryHex: 0x8c4ce0,
      secondaryMetalness: 0.62,
      secondaryRoughness: 0.48,
      secondaryClearcoat: 0.56,
      accentHex: 0xd07bff,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.24,
      hipSpread: 0.092,
      legRadius: 0.038,
      legLength: 0.26,
      torsoHeight: 0.29,
      torsoRadius: 0.1,
      shoulderWidth: 0.18,
      shoulderY: 0.25,
      armRadius: 0.032,
      armLength: 0.28,
      headY: 0.35,
      tassetScale: 0.85,
      pelvisRotY: -0.26,
      torsoRotX: 0.18,
      torsoRotY: 0.3,
      torsoRotZ: -0.06,
      headRotX: -0.1,
      headRotY: -0.22,
      leftArmRotX: -0.62,
      leftArmRotZ: -0.32,
      leftElbowRotX: -0.78,
      rightArmRotX: -0.34,
      rightArmRotZ: 0.26,
      rightElbowRotX: -0.82,
      leftLegRotX: -0.26,
      leftLegRotZ: -0.05,
      leftKneeRotX: 0.36,
      rightLegRotX: 0.18,
      rightLegRotZ: 0.06,
      rightKneeRotX: 0.26,
    },
    m,
    geoms,
  );

  const vestGeo = createBeveledPlate(
    [
      [-0.115, 0.125],
      [0.115, 0.125],
      [0.084, -0.105],
      [-0.084, -0.105],
    ],
    0.1,
    0.012,
    0.012,
    geoms,
  );
  const vest = new THREE.Mesh(vestGeo, m.titanium);
  vest.position.set(0, 0.16, 0.032);
  rig.torso.add(vest);

  const bandolier = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.22, 0.032, 0.12), geoms),
    m.secondary,
  );
  bandolier.position.set(0, 0.17, 0.032);
  bandolier.rotation.z = 0.52;
  rig.torso.add(bandolier);

  attachLayeredPauldron(rig.leftArm, -1, 0.78, m.secondary, m.chrome, m.accent, geoms);
  attachLayeredPauldron(rig.rightArm, 1, 0.78, m.secondary, m.chrome, m.accent, geoms);

  const droneGroup = new THREE.Group();
  droneGroup.position.set(0.08, 0.17, -0.14);
  rig.dorsalRig.add(droneGroup);

  const droneCore = new THREE.Mesh(
    trackGeo(new THREE.IcosahedronGeometry(0.065, 0), geoms),
    m.blade,
  );
  droneGroup.add(droneCore);

  const droneRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.098, 0.014, 8, 18), geoms),
    m.chrome,
  );
  droneRing.rotation.x = Math.PI / 3;
  droneGroup.add(droneRing);

  const droneFinGeo = createBeveledPlate(
    [
      [-0.018, 0],
      [0.018, 0],
      [0, 0.078],
    ],
    0.014,
    0.004,
    0.004,
    geoms,
  );
  for (let i = 0; i < 3; i++) {
    const ang = (i / 3) * Math.PI * 2;
    const fin = new THREE.Mesh(droneFinGeo, m.secondary);
    fin.position.set(Math.cos(ang) * 0.1, Math.sin(ang) * 0.1, 0);
    fin.rotation.z = ang - Math.PI / 2;
    droneGroup.add(fin);
  }

  rig.dorsalRig.add(
    new THREE.Mesh(
      createTubePart(
        [
          new THREE.Vector3(0, -0.04, 0.02),
          new THREE.Vector3(0.05, 0.04, -0.06),
          new THREE.Vector3(0.08, 0.13, -0.12),
        ],
        0.012,
        8,
        6,
        geoms,
      ),
      m.polymer,
    ),
  );

  const emitterGeo = createBeveledPlate(
    [
      [-0.032, 0.04],
      [0.032, 0.04],
      [0.026, -0.05],
      [-0.026, -0.05],
    ],
    0.16,
    0.008,
    0.008,
    geoms,
  );
  for (const elbow of [rig.leftElbow, rig.rightElbow]) {
    const em = new THREE.Mesh(emitterGeo, m.secondary);
    em.position.set(0, -0.11, 0.04);
    elbow.add(em);
  }

  const warpPrism = new THREE.Mesh(
    trackGeo(new THREE.OctahedronGeometry(0.045, 0), geoms),
    m.blade,
  );
  warpPrism.position.set(0.02, -0.02, 0.16);
  rig.weaponOrRig.add(warpPrism);

  const headGeo = createSplineLathePart(
    [
      [0.005, -0.02],
      [0.084, 0.01],
      [0.092, 0.085],
      [0.07, 0.155],
      [0.004, 0.175],
    ],
    7,
    10,
    geoms,
  );
  rig.head.add(new THREE.Mesh(headGeo, m.fabric));

  const monocle = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.039, 0.039, 0.038, 12), geoms),
    m.visor,
  );
  monocle.rotation.x = Math.PI / 2;
  monocle.position.set(0.022, 0.095, 0.086);
  rig.head.add(monocle);

  const grin = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.105, 0.02, 0.03), geoms),
    m.accent,
  );
  grin.position.set(0, 0.035, 0.084);
  rig.head.add(grin);

  for (const side of [-1, 1] as const) {
    attachSegmentedHorn(
      rig.head,
      [
        new THREE.Vector3(side * 0.05, 0.135, 0),
        new THREE.Vector3(side * 0.125, 0.22, -0.04),
        new THREE.Vector3(side * 0.18, 0.165, -0.12),
      ],
      0.024,
      5,
      m.secondary,
      m.accent,
      geoms,
    );
  }

  rig.ambientUpdaters.push((elapsed) => {
    droneGroup.position.y = 0.17 + Math.sin(elapsed * 3.8) * 0.038;
    droneCore.rotation.y = elapsed * 2.8;
    droneRing.rotation.z = -elapsed * 2.2;
    warpPrism.rotation.y = elapsed * 4.2;
    warpPrism.rotation.x = elapsed * 2.1;
  });

  enableRigShadows(rig.pelvis);
  return rig;
}
